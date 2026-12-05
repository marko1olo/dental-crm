/**
 * Три-путевой дельта-анализатор (D-16): 3-way Delta Cutover.
 * Сравнивает текущий rawHash источника, `migration_entity_links.last_synced_hash`
 * и `target.updated_at <= link.last_synced_at`, не допуская перезатирания ручных правок в DENTE.
 */

import type { MigrationEntityKind } from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../db/rls.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	appointments,
	clinics,
	familyGroups,
	generatedDocuments,
	imagingStudies,
	inventoryItems,
	migrationEntityLinks,
	migrationQuarantineRecords,
	migrationStagingRecords,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	toothStates,
	treatmentPlans,
	users,
	visits,
} from "../db/schema.js";
import { LOAD_BATCH_SIZE } from "./loader/constants.js";
import type { DbTransaction, StagedRow } from "./loader/types.js";

export type ThreeWayDeltaDecision =
	| "insert"
	| "update"
	| "skip_unchanged"
	| "delta_conflict";

export interface DeltaConflictItem {
	row: StagedRow;
	sourceEntityId: string;
	targetEntityId: string;
	targetUpdatedAt: Date | null;
	lastSyncedAt: Date | null;
}

export interface ThreeWayDeltaPlan {
	inserts: Array<{ row: StagedRow; sourceEntityId: string }>;
	updates: Array<{
		row: StagedRow;
		sourceEntityId: string;
		targetEntityId: string;
	}>;
	skipped: Array<{
		row: StagedRow;
		sourceEntityId: string;
		targetEntityId: string;
	}>;
	conflicts: DeltaConflictItem[];
}

export type DeltaTargetTable =
	| "clinics"
	| "users"
	| "service_catalog_items"
	| "family_groups"
	| "patients"
	| "appointments"
	| "visits"
	| "tooth_states"
	| "treatment_plans"
	| "patient_invoices"
	| "payments"
	| "inventory_items"
	| "generated_documents"
	| "imaging_studies";

interface StoredLinkMeta {
	targetEntityId: string;
	lastSyncedHash: string | null;
	lastSyncedAt: Date | null;
}

/** Загружает `updated_at` целевых записей батчами `<= 250` в `withTenantReadCtx`. */
export async function fetchTargetUpdatedAtMap(
	organizationId: string,
	targetTable: DeltaTargetTable,
	targetIds: readonly string[],
	existingTx?: TenantDb | undefined,
): Promise<Map<string, Date>> {
	const result = new Map<string, Date>();
	if (targetIds.length === 0) return result;

	const uniqueIds = Array.from(new Set(targetIds));
	const runQuery = async (tx: TenantDb) => {
		for (let i = 0; i < uniqueIds.length; i += LOAD_BATCH_SIZE) {
			const batch = uniqueIds.slice(i, i + LOAD_BATCH_SIZE);
			const selectRows = async (): Promise<
				Array<{ id: string; updatedAt: Date | null }>
			> => {
				switch (targetTable) {
					case "clinics":
						return tx
							.select({ id: clinics.id, updatedAt: clinics.createdAt })
							.from(clinics)
							.where(
								and(
									eq(clinics.organizationId, organizationId),
									inArray(clinics.id, batch),
								),
							);
					case "users":
						return tx
							.select({ id: users.id, updatedAt: users.createdAt })
							.from(users)
							.where(
								and(
									eq(users.organizationId, organizationId),
									inArray(users.id, batch),
								),
							);
					case "service_catalog_items":
						return [];
					case "family_groups":
						return tx
							.select({
								id: familyGroups.id,
								updatedAt: familyGroups.updatedAt,
							})
							.from(familyGroups)
							.where(
								and(
									eq(familyGroups.organizationId, organizationId),
									inArray(familyGroups.id, batch),
								),
							);
					case "patients":
						return tx
							.select({ id: patients.id, updatedAt: patients.updatedAt })
							.from(patients)
							.where(
								and(
									eq(patients.organizationId, organizationId),
									inArray(patients.id, batch),
								),
							);
					case "appointments":
						return tx
							.select({
								id: appointments.id,
								updatedAt: appointments.updatedAt,
							})
							.from(appointments)
							.where(
								and(
									eq(appointments.organizationId, organizationId),
									inArray(appointments.id, batch),
								),
							);
					case "visits":
						return tx
							.select({ id: visits.id, updatedAt: visits.updatedAt })
							.from(visits)
							.where(
								and(
									eq(visits.organizationId, organizationId),
									inArray(visits.id, batch),
								),
							);
					case "tooth_states":
						return tx
							.select({
								id: toothStates.id,
								updatedAt: toothStates.updatedAt,
							})
							.from(toothStates)
							.where(
								and(
									eq(toothStates.organizationId, organizationId),
									inArray(toothStates.id, batch),
								),
							);
					case "treatment_plans":
						return tx
							.select({
								id: treatmentPlans.id,
								updatedAt: treatmentPlans.updatedAt,
							})
							.from(treatmentPlans)
							.where(
								and(
									eq(treatmentPlans.organizationId, organizationId),
									inArray(treatmentPlans.id, batch),
								),
							);
					case "patient_invoices":
						return tx
							.select({
								id: patientInvoices.id,
								updatedAt: patientInvoices.updatedAt,
							})
							.from(patientInvoices)
							.where(
								and(
									eq(patientInvoices.organizationId, organizationId),
									inArray(patientInvoices.id, batch),
								),
							);
					case "payments":
						return tx
							.select({ id: payments.id, updatedAt: payments.updatedAt })
							.from(payments)
							.where(
								and(
									eq(payments.organizationId, organizationId),
									inArray(payments.id, batch),
								),
							);
					case "inventory_items":
						return tx
							.select({
								id: inventoryItems.id,
								updatedAt: inventoryItems.updatedAt,
							})
							.from(inventoryItems)
							.where(
								and(
									eq(inventoryItems.organizationId, organizationId),
									inArray(inventoryItems.id, batch),
								),
							);
					case "generated_documents":
						return tx
							.select({
								id: generatedDocuments.id,
								updatedAt: generatedDocuments.createdAt,
							})
							.from(generatedDocuments)
							.where(
								and(
									eq(generatedDocuments.organizationId, organizationId),
									inArray(generatedDocuments.id, batch),
								),
							);
					case "imaging_studies":
						return tx
							.select({
								id: imagingStudies.id,
								updatedAt: imagingStudies.createdAt,
							})
							.from(imagingStudies)
							.where(
								and(
									eq(imagingStudies.organizationId, organizationId),
									inArray(imagingStudies.id, batch),
								),
							);
				}
			};
			const found = await selectRows();
			for (const row of found) {
				if (row.updatedAt) result.set(row.id, row.updatedAt);
			}
		}
	};
	if (existingTx) {
		await runQuery(existingTx);
	} else {
		await withTenantReadCtx(organizationId, runQuery);
	}
	return result;
}

/**
 * Классифицирует строки батча на 3 ветки (insert / update / skip_unchanged / delta_conflict).
 */
export async function evaluateThreeWayDeltaPlan(input: {
	organizationId: string;
	sourceSystem: string;
	entityKind: MigrationEntityKind;
	targetTable: DeltaTargetTable;
	items: ReadonlyArray<{ row: StagedRow; sourceEntityId: string }>;
	existingTx?: TenantDb | undefined;
	skipDbLookupIfNoLinksIn?: { hasAnyEntityLink: (kind: MigrationEntityKind, ids: readonly string[]) => boolean } | undefined;
}): Promise<ThreeWayDeltaPlan> {
	const plan: ThreeWayDeltaPlan = {
		inserts: [],
		updates: [],
		skipped: [],
		conflicts: [],
	};
	if (input.items.length === 0) return plan;

	if (
		input.skipDbLookupIfNoLinksIn &&
		!input.skipDbLookupIfNoLinksIn.hasAnyEntityLink(
			input.entityKind,
			input.items.map((item) => item.sourceEntityId),
		)
	) {
		plan.inserts.push(...input.items);
		return plan;
	}

	const linkMap = new Map<string, StoredLinkMeta>();
	const loadLinks = async (tx: TenantDb) => {
		for (let i = 0; i < input.items.length; i += LOAD_BATCH_SIZE) {
			const batchIds = input.items
				.slice(i, i + LOAD_BATCH_SIZE)
				.map((item) => item.sourceEntityId);
			const rows = await tx
				.select({
					sourceEntityId: migrationEntityLinks.sourceEntityId,
					targetEntityId: migrationEntityLinks.targetEntityId,
					lastSyncedHash: migrationEntityLinks.lastSyncedHash,
					lastSyncedAt: migrationEntityLinks.lastSyncedAt,
				})
				.from(migrationEntityLinks)
				.where(
					and(
						eq(migrationEntityLinks.organizationId, input.organizationId),
						eq(migrationEntityLinks.entityKind, input.entityKind),
						eq(migrationEntityLinks.sourceSystem, input.sourceSystem),
						inArray(migrationEntityLinks.sourceEntityId, batchIds),
					),
				);
			for (const row of rows) {
				linkMap.set(row.sourceEntityId, {
					targetEntityId: row.targetEntityId,
					lastSyncedHash: row.lastSyncedHash,
					lastSyncedAt: row.lastSyncedAt,
				});
			}
		}
	};
	if (input.existingTx) {
		await loadLinks(input.existingTx);
	} else {
		await withTenantReadCtx(input.organizationId, loadLinks);
	}

	const candidateUpdateTargetIds: string[] = [];
	for (const item of input.items) {
		const meta = linkMap.get(item.sourceEntityId);
		if (meta && meta.lastSyncedHash !== item.row.rawHash) {
			candidateUpdateTargetIds.push(meta.targetEntityId);
		}
	}

	const targetUpdatedAtMap = await fetchTargetUpdatedAtMap(
		input.organizationId,
		input.targetTable,
		candidateUpdateTargetIds,
		input.existingTx,
	);

	// 1 секунда допуска против микросекундной разницы между insert/link timestamps.
	const DRIFT_TOLERANCE_MS = 1000;

	for (const item of input.items) {
		const meta = linkMap.get(item.sourceEntityId);
		if (!meta) {
			plan.inserts.push(item);
			continue;
		}
		if (meta.lastSyncedHash === item.row.rawHash) {
			plan.skipped.push({
				row: item.row,
				sourceEntityId: item.sourceEntityId,
				targetEntityId: meta.targetEntityId,
			});
			continue;
		}

		const targetUpdatedAt =
			targetUpdatedAtMap.get(meta.targetEntityId) ?? null;
		const modifiedInDente =
			meta.lastSyncedAt !== null &&
			targetUpdatedAt !== null &&
			targetUpdatedAt.getTime() >
				meta.lastSyncedAt.getTime() + DRIFT_TOLERANCE_MS;

		if (modifiedInDente) {
			plan.conflicts.push({
				row: item.row,
				sourceEntityId: item.sourceEntityId,
				targetEntityId: meta.targetEntityId,
				targetUpdatedAt,
				lastSyncedAt: meta.lastSyncedAt,
			});
			continue;
		}

		plan.updates.push({
			row: item.row,
			sourceEntityId: item.sourceEntityId,
			targetEntityId: meta.targetEntityId,
		});
	}

	return plan;
}

/**
 * Фиксирует `delta_conflict` в `migration_quarantine_records` (без перезатирания DENTE)
 * и переводит строки стейджинга в `quarantined`.
 */
export async function recordDeltaConflicts(
	txOrSp: TenantDb | DbTransaction,
	input: {
		runId: string;
		organizationId: string;
		entityKind: MigrationEntityKind;
		conflicts: readonly DeltaConflictItem[];
	},
): Promise<void> {
	if (input.conflicts.length === 0) return;

	await txOrSp.insert(migrationQuarantineRecords).values(
		input.conflicts.map((conflict) => ({
			runId: input.runId,
			organizationId: input.organizationId,
			stagingRecordId: conflict.row.stagingId,
			entityKind: input.entityKind,
			reason: "duplicate_conflict" as const,
			blocking: true,
			fieldPath: "delta_conflict",
			message: `[delta_conflict] Строка ${conflict.row.sourceRowNumber} изменена и в источнике, и в DENTE (${conflict.targetUpdatedAt?.toISOString() ?? "после синхронизации"} > ${conflict.lastSyncedAt?.toISOString() ?? "нет метки"}) — запись DENTE сохранена нетронутой.`,
			suggestedFix:
				"Проверьте изменения в DENTE и в источнике; подтвердите ручное разрешение конфликта (оставить DENTE или принять источник).",
		})),
	);

	await txOrSp
		.update(migrationStagingRecords)
		.set({ status: "quarantined", updatedAt: new Date() })
		.where(
			inArray(
				migrationStagingRecords.id,
				input.conflicts.map((c) => c.row.stagingId),
			),
		);
}

/** Ручное разрешение `delta_conflict`: продвигает watermark ссылки без перезаписи или помечает конфликт закрытым. */
export async function resolveDeltaConflict(input: {
	organizationId: string;
	runId: string;
	quarantineId: string;
	resolvedByUserId?: string | null | undefined;
	resolution: "keep_dente" | "accept_source";
	sourceSystem: string;
	entityKind: MigrationEntityKind;
	sourceEntityId: string;
	newRawHash?: string | null | undefined;
}): Promise<{ resolved: boolean }> {
	return withTenantWriteCtx(input.organizationId, async (tx) => {
		const now = new Date();
		const updated = await tx
			.update(migrationQuarantineRecords)
			.set({
				resolution:
					input.resolution === "keep_dente"
						? "discarded"
						: "resolved_imported",
				resolvedAt: now,
				resolvedByUserId: input.resolvedByUserId ?? null,
			})
			.where(
				and(
					eq(migrationQuarantineRecords.id, input.quarantineId),
					eq(migrationQuarantineRecords.organizationId, input.organizationId),
				),
			)
			.returning({ id: migrationQuarantineRecords.id });

		if (updated.length === 0) return { resolved: false };

		if (input.resolution === "keep_dente") {
			await tx
				.update(migrationEntityLinks)
				.set({
					lastSyncedAt: now,
					...(input.newRawHash ? { lastSyncedHash: input.newRawHash } : {}),
					lastUpdatedByRunId: input.runId,
					updatedAt: now,
				})
				.where(
					and(
						eq(migrationEntityLinks.organizationId, input.organizationId),
						eq(migrationEntityLinks.entityKind, input.entityKind),
						eq(migrationEntityLinks.sourceSystem, input.sourceSystem),
						eq(migrationEntityLinks.sourceEntityId, input.sourceEntityId),
					),
				);
		}

		return { resolved: true };
	});
}
