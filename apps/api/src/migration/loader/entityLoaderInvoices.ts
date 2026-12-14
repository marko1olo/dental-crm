/**
 * Топологический загрузчик [90] Счетов и актов (`patient_invoices.total_price_kopecks BIGINT` + `invoice_items`).
 * Layer 2: Invoices Entity Loader (`<= 250` batch + `sp` savepoints + Delta Cutover).
 */

import type { MigrationSyncMode } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	invoiceItems,
	migrationStagingRecords,
	patientInvoices,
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
	readString,
	recordRowIssue,
	sourceEntityIdOf,
} from "./valueAccessors.js";

function mapInvoiceStatus(raw: string | null): string {
	if (!raw) return "unpaid";
	const lower = raw.trim().toLowerCase();
	if (/оплач|paid|закрыт/.test(lower)) return "paid";
	if (/частич|part/.test(lower)) return "partially_paid";
	if (/возврат|refund/.test(lower)) return "refunded";
	if (/аннул|отмен|void/.test(lower)) return "voided";
	if (/чернов|draft/.test(lower)) return "draft";
	return "unpaid";
}

/** [90] Загрузчик счетов пациентов (`patient_invoices`, строго `*Kopecks BIGINT`). */
export async function loadInvoices(input: {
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
		"счёт",
	);

	interface PreparedInvoice {
		row: StagedRow;
		sourceEntityId: string;
		rawExternalId: string;
		patientId: string;
		visitId: string | null;
		treatmentPlanId: string | null;
		totalPriceKopecks: number;
		status: string;
		issuedAt: Date | null;
		paidAt: Date | null;
		serviceId: string | null;
		serviceName: string | null;
		serviceCode: string | null;
		toothCode: string | null;
	}

	const prepared: PreparedInvoice[] = [];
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
					? `Счёт ссылается на пациента «${patientRef}», которого нет среди перенесённых.`
					: "В строке счёта нет ссылки на пациента.",
				suggestedFix: "Перенесите таблицу пациентов перед загрузкой счетов.",
			});
			unlinkedIds.push(row.stagingId);
			continue;
		}

		const rawExtId = sourceEntityIdOf(row);
		const totalPriceKopecks = Math.max(
			0,
			parseKopecksField(v, "totalPriceKopecks", "totalAmountRub") ?? 0,
		);
		const status = mapInvoiceStatus(readString(v, "status"));
		const issuedRaw = readString(v, "issuedAt", "date");
		const issuedAt = issuedRaw
			? storedDateTimeToUtc(issuedRaw, timeZone, PAYMENT_DEFAULT_MINUTES)
			: null;
		const visitId = resolver.resolveVisitId({
			ref: readString(v, "visitRef"),
		});
		const treatmentPlanId = resolver.resolveTreatmentPlanId({
			ref: readString(v, "treatmentPlanRef"),
			patientId: patientMatch.id,
		});
		const serviceName = readString(v, "serviceName", "title");
		const serviceCode = readString(v, "serviceCode", "code");
		const serviceId = resolver.resolveServiceId({
			ref: serviceCode,
			code: serviceCode,
			title: serviceName,
		});

		prepared.push({
			row,
			sourceEntityId: prefixedLinkKey("invoice", rawExtId),
			rawExternalId: rawExtId,
			patientId: patientMatch.id,
			visitId,
			treatmentPlanId,
			totalPriceKopecks,
			status,
			issuedAt,
			paidAt: status === "paid" ? (issuedAt ?? new Date()) : null,
			serviceId,
			serviceName,
			serviceCode,
			toothCode: readString(v, "toothCode"),
		});
	}

	if (unlinkedIds.length > 0 && !input.dryRun) {
		await withTenantWriteCtx(input.organizationId, async (tx) => {
			await markStagingBatchStatus(tx, unlinkedIds, "quarantined");
		});
	}

	let processed = 0;
	for (const batch of chunkRows(prepared)) {
		const byStaging = new Map(batch.map((item) => [item.row.stagingId, item]));
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "unknown",
			targetTable: "patient_invoices",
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
					message: `[delta_conflict] Счёт изменён и в источнике, и в DENTE.`,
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

		const insertSingleInvoice = async (
			sp: DbTransaction,
			item: PreparedInvoice,
		): Promise<void> => {
			const [created] = await sp
				.insert(patientInvoices)
				.values({
					organizationId: input.organizationId,
					patientId: item.patientId,
					visitId: item.visitId,
					treatmentPlanId: item.treatmentPlanId,
					totalPriceKopecks: BigInt(item.totalPriceKopecks),
					status: item.status,
					issuedAt: item.issuedAt,
					paidAt: item.paidAt,
				})
				.returning({ id: patientInvoices.id });
			if (!created) {
				throw new Error("Не удалось создать счёт пациента.");
			}

			if (item.serviceName || item.totalPriceKopecks > 0) {
				await sp.insert(invoiceItems).values({
					organizationId: input.organizationId,
					invoiceId: created.id,
					priceListItemId: item.serviceId,
					name: item.serviceName ?? `Услуги по счёту ${item.rawExternalId}`,
					quantity: "1.00",
					unitPriceKopecks: BigInt(item.totalPriceKopecks),
					totalPriceKopecks: BigInt(item.totalPriceKopecks),
					serviceCode: item.serviceCode,
					toothCode: item.toothCode,
				});
			}

			resolver.registerInvoice({
				id: created.id,
				patientId: item.patientId,
				visitId: item.visitId,
				externalId: item.rawExternalId,
			});

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "unknown",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: created.id,
					naturalKey: item.row.naturalKey
						? prefixedLinkKey("invoice", item.row.naturalKey)
						: null,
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
					"счёт",
					async (sp, subRows) => {
						const items: PreparedInvoice[] = [];
						for (const r of subRows) {
							const p = byStaging.get(r.stagingId);
							if (p) items.push(p);
						}
						if (items.length === 0) return;

						const inserted = await sp
							.insert(patientInvoices)
							.values(
								items.map((item) => ({
									organizationId: input.organizationId,
									patientId: item.patientId,
									visitId: item.visitId,
									treatmentPlanId: item.treatmentPlanId,
									totalPriceKopecks: BigInt(item.totalPriceKopecks),
									status: item.status,
									issuedAt: item.issuedAt,
									paidAt: item.paidAt,
								})),
							)
							.returning({ id: patientInvoices.id });

						const itemRows: Array<typeof invoiceItems.$inferInsert> = [];
						const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];

						for (let idx = 0; idx < items.length; idx += 1) {
							const item = items[idx];
							const created = inserted[idx];
							if (!item || !created) continue;
							if (item.serviceName || item.totalPriceKopecks > 0) {
								itemRows.push({
									organizationId: input.organizationId,
									invoiceId: created.id,
									priceListItemId: item.serviceId,
									name:
										item.serviceName ?? `Услуги по счёту ${item.rawExternalId}`,
									quantity: "1.00",
									unitPriceKopecks: BigInt(item.totalPriceKopecks),
									totalPriceKopecks: BigInt(item.totalPriceKopecks),
									serviceCode: item.serviceCode,
									toothCode: item.toothCode,
								});
							}
							resolver.registerInvoice({
								id: created.id,
								patientId: item.patientId,
								visitId: item.visitId,
								externalId: item.rawExternalId,
							});
							linksToWrite.push({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "unknown",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: created.id,
								naturalKey: item.row.naturalKey
									? prefixedLinkKey("invoice", item.row.naturalKey)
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

						if (itemRows.length > 0) {
							await sp.insert(invoiceItems).values(itemRows);
						}
						await upsertEntityLinksBatch(sp, linksToWrite);
						outcome.created += inserted.length;
					},
					async (sp, row) => {
						const p = byStaging.get(row.stagingId);
						if (p) await insertSingleInvoice(sp, p);
					},
				);
			}

			if (deltaPlan.updates.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление счёта",
					async (sp) => {
						for (const upd of deltaPlan.updates) {
							const p = byStaging.get(upd.row.stagingId);
							if (!p) continue;
							await sp
								.update(patientInvoices)
								.set({
									totalPriceKopecks: BigInt(p.totalPriceKopecks),
									status: p.status,
									issuedAt: p.issuedAt,
									paidAt: p.paidAt,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(patientInvoices.id, upd.targetEntityId),
										eq(patientInvoices.organizationId, input.organizationId),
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
									? prefixedLinkKey("invoice", upd.row.naturalKey)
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
						const p = byStaging.get(row.stagingId);
						if (!upd || !p) return;
						await sp
							.update(patientInvoices)
							.set({
								totalPriceKopecks: BigInt(p.totalPriceKopecks),
								status: p.status,
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(patientInvoices.id, upd.targetEntityId),
									eq(patientInvoices.organizationId, input.organizationId),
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
