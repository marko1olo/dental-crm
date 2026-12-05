/**
 * Топологический загрузчик [70] Зубной формулы (`tooth_states` + хронологическая `tooth_state_history`).
 * Layer 2: Odontogram Entity Loader (`<= 250` batch + `sp` savepoints + `ON CONFLICT DO UPDATE`).
 */

import type { MigrationSyncMode } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	migrationStagingRecords,
	toothStateHistory,
	toothStates,
} from "../../db/schema.js";
import {
	evaluateThreeWayDeltaPlan,
	recordDeltaConflicts,
} from "../deltaCutover.js";
import { storedDateTimeToUtc } from "../valueNormalize.js";
import {
	commitHeartbeatOutsideTx,
	executeOptimisticBatch,
	markStagingBatchStatus,
	upsertEntityLinksBatch,
} from "./batchPipeline.js";
import { PAYMENT_DEFAULT_MINUTES } from "./constants.js";
import { MigrationLinkResolver } from "./linkResolver.js";
import { migrationTimeZone } from "./timezonePolicy.js";
import type { LoadOutcome, StagedRow } from "./types.js";
import {
	chunkRows,
	readString,
	recordRowIssue,
	sourceEntityIdOf,
} from "./valueAccessors.js";

function parseFdiToothNumber(raw: string | null): number | null {
	if (!raw) return null;
	const match = raw.trim().match(/\d{2}/);
	if (!match) return null;
	const num = Number.parseInt(match[0], 10);
	const isAdult =
		(num >= 11 && num <= 18) ||
		(num >= 21 && num <= 28) ||
		(num >= 31 && num <= 38) ||
		(num >= 41 && num <= 48);
	const isPrimary =
		(num >= 51 && num <= 55) ||
		(num >= 61 && num <= 65) ||
		(num >= 71 && num <= 75) ||
		(num >= 81 && num <= 85);
	return isAdult || isPrimary ? num : null;
}

function mapToothStateCode(raw: string | null): string {
	if (!raw) return "healthy";
	const lower = raw.trim().toLowerCase();
	if (/кариес|caries/.test(lower)) return "caries";
	if (/пломб|fill|restor/.test(lower)) return "filling";
	if (/пульп|pulp/.test(lower)) return "pulpitis";
	if (/периодонт|periodont/.test(lower)) return "periodontitis";
	if (/корон|crown/.test(lower)) return "crown";
	if (/имплант|implant/.test(lower)) return "implant";
	if (/удален|отсут|missing|extract/.test(lower)) return "missing";
	if (/корень|root/.test(lower)) return "root";
	if (/эндо|канал|endo/.test(lower)) return "endodontics";
	if (/здоров|интакт|норма|healthy/.test(lower)) return "healthy";
	return lower.slice(0, 64);
}

/** [70] Загрузчик статусов зубов и клинической истории одонтограммы. */
export async function loadToothStates(input: {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	rows: StagedRow[];
	dryRun: boolean;
	syncMode?: MigrationSyncMode | undefined;
	resolver?: MigrationLinkResolver | undefined;
	onHeartbeat?: ((processedInPhase: number) => Promise<void>) | undefined;
}): Promise<LoadOutcome> {
	const outcome: LoadOutcome = {
		created: 0,
		updated: 0,
		duplicates: 0,
		failed: 0,
		issuesByStagingId: new Map(),
	};

	const resolver =
		input.resolver ??
		(await MigrationLinkResolver.create(input.organizationId, input.sourceSystem));
	const { readingZone: timeZone } = await migrationTimeZone(
		input.organizationId,
		"зубная формула",
	);

	interface PreparedTooth {
		row: StagedRow;
		sourceEntityId: string;
		patientId: string;
		toothNumber: number;
		state: string;
		surfaces: Record<string, string> | null;
		notes: string | null;
		visitId: string | null;
		doctorId: string | null;
		changedAt: Date;
	}

	const prepared: PreparedTooth[] = [];
	const unlinkedIds: string[] = [];

	for (const row of input.rows) {
		if (row.issues.some((i) => i.blocking)) continue;
		const v = row.transformed.values;
		const patientRef = readString(v, "patientRef");
		const patientMatch = resolver.resolvePatient({
			ref: patientRef,
			phone: readString(v, "patientPhone"),
			fullName: readString(v, "patientFullName"),
			birthDate: readString(v, "patientBirthDate"),
		});
		if (!patientMatch) {
			recordRowIssue(outcome, row, {
				reason: "broken_reference",
				blocking: true,
				fieldPath: "patientRef",
				message: patientRef
					? `Запись одонтограммы ссылается на пациента «${patientRef}», которого нет среди перенесённых.`
					: "В записи одонтограммы нет ссылки на пациента.",
				suggestedFix: "Перенесите пациентов перед загрузкой зубной формулы.",
			});
			unlinkedIds.push(row.stagingId);
			continue;
		}

		const toothNumber = parseFdiToothNumber(readString(v, "toothCode"));
		if (toothNumber === null) {
			recordRowIssue(outcome, row, {
				reason: "validation_failed",
				blocking: true,
				fieldPath: "toothCode",
				message: `Строка ${row.sourceRowNumber}: некорректный код зуба по FDI.`,
				suggestedFix: "Укажите номер зуба по FDI (11–48 или 51–85).",
			});
			unlinkedIds.push(row.stagingId);
			continue;
		}

		const rawSurface = readString(v, "surface");
		const surfaces = rawSurface ? { surface: rawSurface } : null;
		const recordedRaw = readString(v, "recordedAt");
		const changedAt =
			(recordedRaw
				? storedDateTimeToUtc(recordedRaw, timeZone, PAYMENT_DEFAULT_MINUTES)
				: null) ?? new Date(row.sourceRowNumber * 1000);

		const visitId = resolver.resolveVisitId({
			ref: readString(v, "visitRef"),
		});
		const doctorMatch = resolver.resolveDoctor({
			ref: readString(v, "doctorRef"),
		});

		prepared.push({
			row,
			sourceEntityId: sourceEntityIdOf(row),
			patientId: patientMatch.id,
			toothNumber,
			state: mapToothStateCode(readString(v, "state")),
			surfaces,
			notes: readString(v, "notes"),
			visitId,
			doctorId: doctorMatch?.id ?? null,
			changedAt,
		});
	}

	if (unlinkedIds.length > 0 && !input.dryRun) {
		await withTenantWriteCtx(input.organizationId, async (tx) => {
			await markStagingBatchStatus(tx, unlinkedIds, "quarantined");
		});
	}

	// Хронологическая сортировка гарантирует, что актуальный снимок `tooth_states` останется последним по времени.
	prepared.sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime());

	let processed = 0;
	for (const batch of chunkRows(prepared)) {
		const byStaging = new Map(batch.map((item) => [item.row.stagingId, item]));
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "tooth_state",
			targetTable: "tooth_states",
			items: batch.map((p) => ({
				row: p.row,
				sourceEntityId: p.sourceEntityId,
			})),
		});

		if (deltaPlan.skipped.length > 0) {
			outcome.duplicates += deltaPlan.skipped.length;
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					for (const skip of deltaPlan.skipped) {
						await tx
							.update(migrationStagingRecords)
							.set({
								status: "duplicate",
								targetEntityId: skip.targetEntityId,
								updatedAt: new Date(),
							})
							.where(eq(migrationStagingRecords.id, skip.row.stagingId));
					}
				});
			}
		}

		if (deltaPlan.conflicts.length > 0) {
			for (const c of deltaPlan.conflicts) {
				recordRowIssue(outcome, c.row, {
					reason: "duplicate_conflict",
					blocking: true,
					fieldPath: "delta_conflict",
					message: `[delta_conflict] Статус зуба изменён и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите конфликт зубной формулы вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "tooth_state",
						conflicts: deltaPlan.conflicts,
					});
				});
			}
		}

		if (input.dryRun) {
			outcome.created += deltaPlan.inserts.length;
			outcome.updated += deltaPlan.updates.length;
			processed += batch.length;
			await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
			continue;
		}

		const itemsToApply: PreparedTooth[] = [];
		for (const ins of deltaPlan.inserts) {
			const p = byStaging.get(ins.row.stagingId);
			if (p) itemsToApply.push(p);
		}
		for (const upd of deltaPlan.updates) {
			const p = byStaging.get(upd.row.stagingId);
			if (p) itemsToApply.push(p);
		}

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			if (itemsToApply.length > 0) {
				await executeOptimisticBatch(
					tx,
					itemsToApply.map((i) => i.row),
					outcome,
					"зубная формула",
					async (sp, subRows) => {
						const subItems: PreparedTooth[] = [];
						for (const r of subRows) {
							const p = byStaging.get(r.stagingId);
							if (p) subItems.push(p);
						}
						if (subItems.length === 0) return;

						// 1) Хронологическая история — пишем все строки.
						await sp.insert(toothStateHistory).values(
							subItems.map((item) => ({
								organizationId: input.organizationId,
								patientId: item.patientId,
								toothNumber: item.toothNumber,
								previousState: null,
								newState: item.state,
								previousSurfaces: null,
								newSurfaces: item.surfaces,
								clinicalData: {
									migratedFrom: input.sourceName,
									sourceEntityId: item.sourceEntityId,
								},
								changedByUserId: item.doctorId,
								visitId: item.visitId,
								reason: item.notes ?? `Перенесено из «${input.sourceName}»`,
								changedAt: item.changedAt,
							})),
						);

						// 2) В `tooth_states` уникален `(organization_id, patient_id, tooth_number)`:
						// дедуплицируем внутри батча, оставляя самый поздний статус (предотвращает PG SQLSTATE 21000).
						const latestByTooth = new Map<string, PreparedTooth>();
						for (const item of subItems) {
							const key = `${item.patientId}|${item.toothNumber}`;
							latestByTooth.set(key, item);
						}
						const snapshotList = Array.from(latestByTooth.values());
						const upsertedSnapshots = await sp
							.insert(toothStates)
							.values(
								snapshotList.map((item) => ({
									organizationId: input.organizationId,
									patientId: item.patientId,
									toothNumber: item.toothNumber,
									state: item.state,
									surfaces: item.surfaces,
									notes: item.notes,
									clinicalData: {
										migratedFrom: input.sourceName,
										sourceEntityId: item.sourceEntityId,
									},
									updatedAt: new Date(),
								})),
							)
							.onConflictDoUpdate({
								target: [
									toothStates.organizationId,
									toothStates.patientId,
									toothStates.toothNumber,
								],
								set: {
									state: sql`excluded.state`,
									surfaces: sql`coalesce(excluded.surfaces, ${toothStates.surfaces})`,
									notes: sql`coalesce(excluded.notes, ${toothStates.notes})`,
									clinicalData: sql`coalesce(excluded.clinical_data, ${toothStates.clinicalData})`,
									updatedAt: new Date(),
								},
							})
							.returning({
								id: toothStates.id,
								patientId: toothStates.patientId,
								toothNumber: toothStates.toothNumber,
							});

						const targetIdByTooth = new Map(
							upsertedSnapshots.map((row) => [
								`${row.patientId}|${row.toothNumber}`,
								row.id,
							]),
						);

						const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
						for (const item of subItems) {
							const targetId = targetIdByTooth.get(
								`${item.patientId}|${item.toothNumber}`,
							);
							if (!targetId) continue;
							linksToWrite.push({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "tooth_state",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: targetId,
								naturalKey: item.row.naturalKey,
								lastSyncedHash: item.row.rawHash,
							});
							await sp
								.update(migrationStagingRecords)
								.set({
									status: "loaded",
									targetEntityId: targetId,
									updatedAt: new Date(),
								})
								.where(eq(migrationStagingRecords.id, item.row.stagingId));
						}
						await upsertEntityLinksBatch(sp, linksToWrite);
						outcome.created += deltaPlan.inserts.length;
						outcome.updated += deltaPlan.updates.length;
					},
					async (sp, row) => {
						const item = byStaging.get(row.stagingId);
						if (!item) return;
						await sp.insert(toothStateHistory).values({
							organizationId: input.organizationId,
							patientId: item.patientId,
							toothNumber: item.toothNumber,
							previousState: null,
							newState: item.state,
							previousSurfaces: null,
							newSurfaces: item.surfaces,
							clinicalData: {
								migratedFrom: input.sourceName,
								sourceEntityId: item.sourceEntityId,
							},
							changedByUserId: item.doctorId,
							visitId: item.visitId,
							reason: item.notes ?? `Перенесено из «${input.sourceName}»`,
							changedAt: item.changedAt,
						});
						const [upserted] = await sp
							.insert(toothStates)
							.values({
								organizationId: input.organizationId,
								patientId: item.patientId,
								toothNumber: item.toothNumber,
								state: item.state,
								surfaces: item.surfaces,
								notes: item.notes,
								updatedAt: new Date(),
							})
							.onConflictDoUpdate({
								target: [
									toothStates.organizationId,
									toothStates.patientId,
									toothStates.toothNumber,
								],
								set: {
									state: sql`excluded.state`,
									surfaces: sql`coalesce(excluded.surfaces, ${toothStates.surfaces})`,
									notes: sql`coalesce(excluded.notes, ${toothStates.notes})`,
									updatedAt: new Date(),
								},
							})
							.returning({ id: toothStates.id });
						if (!upserted) {
							throw new Error("Не удалось сохранить статус зуба.");
						}
						await upsertEntityLinksBatch(sp, [
							{
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "tooth_state",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: upserted.id,
								naturalKey: item.row.naturalKey,
								lastSyncedHash: item.row.rawHash,
							},
						]);
						await sp
							.update(migrationStagingRecords)
							.set({
								status: "loaded",
								targetEntityId: upserted.id,
								updatedAt: new Date(),
							})
							.where(eq(migrationStagingRecords.id, item.row.stagingId));
						outcome.created += 1;
					},
				);
			}
		});

		processed += batch.length;
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}
