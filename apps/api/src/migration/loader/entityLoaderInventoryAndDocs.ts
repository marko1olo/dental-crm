/**
 * Топологические загрузчики [110]: Склад (`inventory_items`, мягкий пропуск если не ведётся)
 * и Документы/Вложения (`generated_documents` + `attachments`).
 * Layer 2: Inventory & Documents Entity Loaders (`<= 250` batch + `sp` savepoints + Delta Cutover).
 */

import { createHash } from "node:crypto";
import type { MigrationSyncMode } from "@dental/shared";
import { kopecksToNumericString } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	attachments,
	generatedDocuments,
	inventoryItems,
	migrationStagingRecords,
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
	markStagingLoadedPairs,
	prefixedLinkKey,
	upsertEntityLinksBatch,
} from "./batchPipeline.js";
import { PAYMENT_DEFAULT_MINUTES } from "./constants.js";
import { MigrationLinkResolver } from "./linkResolver.js";
import { migrationTimeZone } from "./timezonePolicy.js";
import type { DbTransaction, LoadOutcome, StagedRow } from "./types.js";
import {
	chunkRows,
	parseKopecksField,
	readNumber,
	readString,
	recordRowIssue,
	sourceEntityIdOf,
} from "./valueAccessors.js";

type DocumentKind = NonNullable<
	typeof generatedDocuments.$inferInsert.kind
>;

function mapDocumentKind(raw: string | null): DocumentKind {
	if (!raw) return "medical_record_extract";
	const lower = raw.trim().toLowerCase();
	if (/договор|contract/.test(lower)) return "paid_medical_services_contract";
	if (/акт|выполн|act/.test(lower)) return "completed_works_act";
	if (/идс|соглас.*вмешат|consent/.test(lower)) return "informed_consent";
	if (/пдн|персональн/.test(lower)) return "personal_data_processing_consent";
	if (/план.*леч|treatment/.test(lower)) return "treatment_plan";
	if (/вычет|ндфл|tax/.test(lower)) return "tax_deduction_certificate";
	if (/043/.test(lower)) return "dental_medical_card_043u";
	if (/счет|квитанц|invoice/.test(lower)) return "payment_invoice";
	if (/рентген|направ/.test(lower)) return "xray_cbct_referral";
	return "medical_record_extract";
}

function sha256Text(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

/** [110a] Загрузчик складских позиций (`inventory_items`) — с мягким пропуском при пустом/неактивном учёте. */
export async function loadInventoryItems(input: {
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

	if (input.rows.length === 0) {
		return outcome;
	}

	const validItems: Array<{ row: StagedRow; sourceEntityId: string }> = [];
	for (const row of input.rows) {
		if (row.issues.some((i) => i.blocking)) continue;
		const name = readString(row.transformed.values, "name");
		if (!name) {
			// Мягкий пропуск пустой складской строки без падения прогона.
			outcome.duplicates += 1;
			continue;
		}
		validItems.push({
			row,
			sourceEntityId: prefixedLinkKey("inventory_item", sourceEntityIdOf(row)),
		});
	}

	const buildInventoryValues = (row: StagedRow) => {
		const v = row.transformed.values;
		const name = readString(v, "name") ?? `Материал #${row.sourceRowNumber}`;
		const qty = Math.max(0, readNumber(v, "quantity") ?? 0);
		const qtyStr = qty.toFixed(3);
		const minQty = Math.max(0, readNumber(v, "minQty") ?? 0).toFixed(3);
		const priceKop = Math.max(
			0,
			parseKopecksField(v, "priceKopecks", "priceRub") ?? 0,
		);
		return {
			name,
			category: readString(v, "category") ?? "material",
			unit: readString(v, "unit") ?? "шт",
			currentQty: qtyStr,
			stockQuantity: qtyStr,
			minQty,
			criticalThreshold: minQty,
			pricePerUnit: kopecksToNumericString(priceKop),
			pricePerUnitKopecks: BigInt(priceKop),
			unitCostKopecks: BigInt(priceKop),
			sku: readString(v, "sku"),
			barcode: readString(v, "barcode"),
			notes: `Перенесено из «${input.sourceName}».`,
		};
	};

	let processed = 0;
	for (const batch of chunkRows(validItems)) {
		const byStaging = new Map(batch.map((i) => [i.row.stagingId, i]));
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "unknown",
			targetTable: "inventory_items",
			items: batch,
		});

		if (deltaPlan.skipped.length > 0) {
			outcome.duplicates += deltaPlan.skipped.length;
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await markStagingBatchStatus(
						tx,
						deltaPlan.skipped.map((s) => s.row.stagingId),
						"skipped",
					);
				});
			}
		}

		if (deltaPlan.conflicts.length > 0) {
			for (const c of deltaPlan.conflicts) {
				recordRowIssue(outcome, c.row, {
					reason: "duplicate_conflict",
					blocking: true,
					fieldPath: "delta_conflict",
					message: `[delta_conflict] Позиция склада изменена и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите дельта-конфликт вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "unknown",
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

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			if (deltaPlan.inserts.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"склад",
					async (sp, subRows) => {
						const subItems = subRows
							.map((r) => byStaging.get(r.stagingId))
							.filter((x): x is { row: StagedRow; sourceEntityId: string } =>
								Boolean(x),
							);
						if (subItems.length === 0) return;
						const inserted = await sp
							.insert(inventoryItems)
							.values(
								subItems.map((i) => ({
									organizationId: input.organizationId,
									...buildInventoryValues(i.row),
								})),
							)
							.returning({ id: inventoryItems.id });

						const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
						for (let idx = 0; idx < subItems.length; idx += 1) {
							const item = subItems[idx];
							const created = inserted[idx];
							if (!item || !created) continue;
							linksToWrite.push({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "unknown",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: created.id,
								naturalKey: item.row.naturalKey
									? prefixedLinkKey("inventory_item", item.row.naturalKey)
									: null,
								lastSyncedHash: item.row.rawHash,
							});
							await sp
								.update(migrationStagingRecords)
								.set({
									status: "loaded",
									targetEntityId: created.id,
									updatedAt: new Date(),
								})
								.where(eq(migrationStagingRecords.id, item.row.stagingId));
						}
						await upsertEntityLinksBatch(sp, linksToWrite);
						outcome.created += inserted.length;
					},
					async (sp, row) => {
						const item = byStaging.get(row.stagingId);
						if (!item) return;
						const [created] = await sp
							.insert(inventoryItems)
							.values({
								organizationId: input.organizationId,
								...buildInventoryValues(row),
							})
							.returning({ id: inventoryItems.id });
						if (!created) {
							throw new Error("Не удалось добавить позицию склада.");
						}
						await upsertEntityLinksBatch(sp, [
							{
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "unknown",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: created.id,
								naturalKey: row.naturalKey
									? prefixedLinkKey("inventory_item", row.naturalKey)
									: null,
								lastSyncedHash: row.rawHash,
							},
						]);
						await markStagingLoadedPairs(
							sp,
							[{ stagingId: row.stagingId, targetEntityId: created.id }],
							"loaded",
						);
						outcome.created += 1;
					},
				);
			}

			if (deltaPlan.updates.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление склада",
					async (sp) => {
						for (const upd of deltaPlan.updates) {
							await sp
								.update(inventoryItems)
								.set({
									...buildInventoryValues(upd.row),
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(inventoryItems.id, upd.targetEntityId),
										eq(inventoryItems.organizationId, input.organizationId),
									),
								);
						}
						await upsertEntityLinksBatch(
							sp,
							deltaPlan.updates.map((upd) => ({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "unknown",
								sourceEntityId: upd.sourceEntityId,
								targetEntityId: upd.targetEntityId,
								naturalKey: upd.row.naturalKey
									? prefixedLinkKey("inventory_item", upd.row.naturalKey)
									: null,
								lastSyncedHash: upd.row.rawHash,
							})),
						);
						await markStagingLoadedPairs(
							sp,
							deltaPlan.updates.map((u) => ({
								stagingId: u.row.stagingId,
								targetEntityId: u.targetEntityId,
							})),
							"updated",
						);
						outcome.updated += deltaPlan.updates.length;
					},
					async (sp, row) => {
						const upd = deltaPlan.updates.find(
							(u) => u.row.stagingId === row.stagingId,
						);
						if (!upd) return;
						await sp
							.update(inventoryItems)
							.set({ ...buildInventoryValues(row), updatedAt: new Date() })
							.where(
								and(
									eq(inventoryItems.id, upd.targetEntityId),
									eq(inventoryItems.organizationId, input.organizationId),
								),
							);
						await markStagingLoadedPairs(
							sp,
							[{ stagingId: row.stagingId, targetEntityId: upd.targetEntityId }],
							"updated",
						);
						outcome.updated += 1;
					},
				);
			}
		});

		processed += batch.length;
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}

/** [110b] Загрузчик документов и вложений (`generated_documents` + `attachments`). */
export async function loadDocuments(input: {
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
		"документ",
	);

	interface PreparedDoc {
		row: StagedRow;
		sourceEntityId: string;
		patientId: string;
		visitId: string | null;
		kind: DocumentKind;
		title: string;
		storagePath: string | null;
		issuedAt: Date | null;
		payloadJson: string | null;
	}

	const prepared: PreparedDoc[] = [];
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
					? `Документ ссылается на пациента «${patientRef}», которого нет среди перенесённых.`
					: "В строке документа нет ссылки на пациента.",
				suggestedFix: "Перенесите таблицу пациентов перед загрузкой документов.",
			});
			unlinkedIds.push(row.stagingId);
			continue;
		}

		const visitId = resolver.resolveVisitId({
			ref: readString(v, "visitRef"),
		});
		const title =
			readString(v, "title") ??
			`Документ (${input.sourceName} #${row.sourceRowNumber})`;
		const issuedRaw = readString(v, "issuedAt", "date");
		const issuedAt = issuedRaw
			? storedDateTimeToUtc(issuedRaw, timeZone, PAYMENT_DEFAULT_MINUTES)
			: null;
		const content = readString(v, "content");

		prepared.push({
			row,
			sourceEntityId: sourceEntityIdOf(row),
			patientId: patientMatch.id,
			visitId,
			kind: mapDocumentKind(readString(v, "kind")),
			title,
			storagePath: readString(v, "fileUrl", "storagePath"),
			issuedAt,
			payloadJson: content
				? JSON.stringify({ migratedContent: content, source: input.sourceName })
				: null,
		});
	}

	if (unlinkedIds.length > 0 && !input.dryRun) {
		await withTenantWriteCtx(input.organizationId, async (tx) => {
			await markStagingBatchStatus(tx, unlinkedIds, "quarantined");
		});
	}

	let processed = 0;
	for (const batch of chunkRows(prepared)) {
		const byStaging = new Map(batch.map((p) => [p.row.stagingId, p]));
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "document",
			targetTable: "generated_documents",
			items: batch.map((p) => ({
				row: p.row,
				sourceEntityId: p.sourceEntityId,
			})),
		});

		if (deltaPlan.skipped.length > 0) {
			outcome.duplicates += deltaPlan.skipped.length;
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await markStagingBatchStatus(
						tx,
						deltaPlan.skipped.map((s) => s.row.stagingId),
						"duplicate",
					);
				});
			}
		}

		if (deltaPlan.conflicts.length > 0) {
			for (const c of deltaPlan.conflicts) {
				recordRowIssue(outcome, c.row, {
					reason: "duplicate_conflict",
					blocking: true,
					fieldPath: "delta_conflict",
					message: `[delta_conflict] Документ изменён и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите дельта-конфликт вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "document",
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

		const insertSingleDoc = async (
			sp: DbTransaction,
			item: PreparedDoc,
		): Promise<void> => {
			const [created] = await sp
				.insert(generatedDocuments)
				.values({
					organizationId: input.organizationId,
					patientId: item.patientId,
					visitId: item.visitId,
					kind: item.kind,
					status: "issued",
					title: item.title,
					storagePath: item.storagePath,
					issuedAt: item.issuedAt,
					payloadJson: item.payloadJson,
				})
				.returning({ id: generatedDocuments.id });
			if (!created) {
				throw new Error("Не удалось сохранить документ.");
			}

			if (item.storagePath) {
				await sp.insert(attachments).values({
					organizationId: input.organizationId,
					patientId: item.patientId,
					visitId: item.visitId,
					fileName: item.title,
					mimeType: "application/octet-stream",
					storagePath: item.storagePath,
					sha256: sha256Text(item.storagePath),
				});
			}

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "document",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: created.id,
					naturalKey: item.row.naturalKey,
					lastSyncedHash: item.row.rawHash,
				},
			]);

			await sp
				.update(migrationStagingRecords)
				.set({
					status: "loaded",
					targetEntityId: created.id,
					updatedAt: new Date(),
				})
				.where(eq(migrationStagingRecords.id, item.row.stagingId));
			outcome.created += 1;
		};

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			if (deltaPlan.inserts.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"документ",
					async (sp, subRows) => {
						const subItems = subRows
							.map((r) => byStaging.get(r.stagingId))
							.filter((x): x is PreparedDoc => Boolean(x));
						if (subItems.length === 0) return;

						const inserted = await sp
							.insert(generatedDocuments)
							.values(
								subItems.map((item) => ({
									organizationId: input.organizationId,
									patientId: item.patientId,
									visitId: item.visitId,
									kind: item.kind,
									status: "issued" as const,
									title: item.title,
									storagePath: item.storagePath,
									issuedAt: item.issuedAt,
									payloadJson: item.payloadJson,
								})),
							)
							.returning({ id: generatedDocuments.id });

						const attachmentRows: Array<typeof attachments.$inferInsert> = [];
						const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];

						for (let idx = 0; idx < subItems.length; idx += 1) {
							const item = subItems[idx];
							const created = inserted[idx];
							if (!item || !created) continue;
							if (item.storagePath) {
								attachmentRows.push({
									organizationId: input.organizationId,
									patientId: item.patientId,
									visitId: item.visitId,
									fileName: item.title,
									mimeType: "application/octet-stream",
									storagePath: item.storagePath,
									sha256: sha256Text(item.storagePath),
								});
							}
							linksToWrite.push({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "document",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: created.id,
								naturalKey: item.row.naturalKey,
								lastSyncedHash: item.row.rawHash,
							});
							await sp
								.update(migrationStagingRecords)
								.set({
									status: "loaded",
									targetEntityId: created.id,
									updatedAt: new Date(),
								})
								.where(eq(migrationStagingRecords.id, item.row.stagingId));
						}

						if (attachmentRows.length > 0) {
							await sp.insert(attachments).values(attachmentRows);
						}
						await upsertEntityLinksBatch(sp, linksToWrite);
						outcome.created += inserted.length;
					},
					async (sp, row) => {
						const item = byStaging.get(row.stagingId);
						if (item) await insertSingleDoc(sp, item);
					},
				);
			}
		});

		processed += batch.length;
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}
