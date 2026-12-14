/**
 * Топологический загрузчик [80] Планов лечения (`treatment_plans` + `treatment_plan_stages` + `treatment_plan_items_new` + `treatment_items`).
 * Layer 2: Treatment Plans Entity Loader (`<= 250` batch + `sp` savepoints + Delta Cutover).
 */

import type { MigrationSyncMode } from "@dental/shared";
import { kopecksToNumericString } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	migrationStagingRecords,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
} from "../../db/schema.js";
import {
	evaluateThreeWayDeltaPlan,
	recordDeltaConflicts,
} from "../deltaCutover.js";
import {
	commitHeartbeatOutsideTx,
	executeOptimisticBatch,
	markStagingBatchStatus,
	markStagingLoadedPairs,
	upsertEntityLinksBatch,
} from "./batchPipeline.js";
import { MigrationLinkResolver } from "./linkResolver.js";
import type { DbTransaction, LoadOutcome, StagedRow } from "./types.js";
import {
	chunkRows,
	parseKopecksField,
	readString,
	recordRowIssue,
	sourceEntityIdOf,
} from "./valueAccessors.js";

type TreatmentPlanStatus = NonNullable<
	typeof treatmentPlans.$inferInsert.status
>;
type TreatmentPlanItemStatus = NonNullable<
	typeof treatmentItems.$inferInsert.status
>;

function mapPlanStatus(raw: string | null): TreatmentPlanStatus {
	if (!raw) return "Active";
	const lower = raw.trim().toLowerCase();
	if (/заверш|выполн|complet|done/.test(lower)) return "Completed";
	if (/соглас|утвержд|approv/.test(lower)) return "Approved";
	if (/откл|отказ|отмен|reject|declin/.test(lower)) return "Rejected";
	if (/чернов|draft/.test(lower)) return "Draft";
	return "Active";
}

function mapItemStatus(planStatus: TreatmentPlanStatus): TreatmentPlanItemStatus {
	switch (planStatus) {
		case "Completed":
			return "completed";
		case "Approved":
			return "approved";
		case "Rejected":
			return "cancelled";
		case "Active":
			return "in_progress";
		default:
			return "proposed";
	}
}

function parseToothNumber(raw: string | null): number | null {
	if (!raw) return null;
	const match = raw.trim().match(/\d{2}/);
	if (!match) return null;
	const num = Number.parseInt(match[0], 10);
	return num >= 11 && num <= 85 ? num : null;
}

/** [80] Загрузчик планов лечения. */
export async function loadTreatmentPlans(input: {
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

	interface PreparedPlan {
		row: StagedRow;
		sourceEntityId: string;
		patientId: string;
		doctorId: string | null;
		title: string;
		diagnosisIcd10: string | null;
		status: TreatmentPlanStatus;
		totalPriceKopecks: number;
		stageName: string | null;
		serviceId: string | null;
		serviceName: string | null;
		toothCode: string | null;
	}

	const prepared: PreparedPlan[] = [];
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
					? `План лечения ссылается на пациента «${patientRef}», которого нет среди перенесённых.`
					: "В строке плана лечения нет ссылки на пациента.",
				suggestedFix: "Перенесите пациентов перед загрузкой планов лечения.",
			});
			unlinkedIds.push(row.stagingId);
			continue;
		}

		const doctorMatch = resolver.resolveDoctor({
			ref: readString(v, "doctorRef"),
		});
		const title =
			readString(v, "title", "serviceName") ??
			`План лечения (перенесён #${row.sourceRowNumber})`;
		const totalPriceKopecks = Math.max(
			0,
			parseKopecksField(v, "totalPriceKopecks", "totalPriceRub") ?? 0,
		);
		const serviceRef = readString(v, "serviceRef");
		const serviceName = readString(v, "serviceName");
		const serviceId = resolver.resolveServiceId({
			ref: serviceRef,
			title: serviceName,
		});

		prepared.push({
			row,
			sourceEntityId: sourceEntityIdOf(row),
			patientId: patientMatch.id,
			doctorId: doctorMatch?.id ?? null,
			title,
			diagnosisIcd10: readString(v, "diagnosisIcd10", "icd10Code"),
			status: mapPlanStatus(readString(v, "status")),
			totalPriceKopecks,
			stageName: readString(v, "stageName"),
			serviceId,
			serviceName: serviceName ?? serviceRef,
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
			entityKind: "treatment_plan",
			targetTable: "treatment_plans",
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
					message: `[delta_conflict] План лечения изменён и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите дельта-конфликт вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "treatment_plan",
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

		const insertChildStageAndItems = async (
			sp: DbTransaction,
			planId: string,
			item: PreparedPlan,
		): Promise<void> => {
			if (!item.stageName && !item.serviceName && !item.toothCode) return;
			const [stage] = await sp
				.insert(treatmentPlanStages)
				.values({
					organizationId: input.organizationId,
					planId,
					stageOrder: 1,
					stageName: item.stageName ?? "Основной этап",
				})
				.returning({ id: treatmentPlanStages.id });

			const totalStr = kopecksToNumericString(item.totalPriceKopecks);
			const [planItem] = await sp
				.insert(treatmentPlanItemsNew)
				.values({
					organizationId: input.organizationId,
					planId,
					stageId: stage?.id ?? null,
					toothNumber: parseToothNumber(item.toothCode),
					priceId: item.serviceId ?? `migrated:${item.sourceEntityId}`,
					name: item.serviceName ?? item.title,
					quantity: 1,
					price: totalStr,
					discount: "0.00",
					priceKopecks: BigInt(item.totalPriceKopecks),
					discountKopecks: 0n,
					doctorId: item.doctorId,
				})
				.returning({ id: treatmentPlanItemsNew.id });

			await sp.insert(treatmentItems).values({
				organizationId: input.organizationId,
				patientId: item.patientId,
				treatmentPlanId: planId,
				treatmentPlanItemId: planItem?.id ?? null,
				serviceId: item.serviceId,
				toothCode: item.toothCode,
				title: item.serviceName ?? item.title,
				priceKopecks: BigInt(item.totalPriceKopecks),
				unitPriceKopecks: BigInt(item.totalPriceKopecks),
				discountKopecks: 0n,
				status: mapItemStatus(item.status),
				plannedDoctorUserId: item.doctorId,
			});
		};

		const insertSinglePlan = async (
			sp: DbTransaction,
			item: PreparedPlan,
		): Promise<void> => {
			const [created] = await sp
				.insert(treatmentPlans)
				.values({
					organizationId: input.organizationId,
					patientId: item.patientId,
					doctorId: item.doctorId,
					title: item.title,
					name: item.title,
					diagnosisIcd10: item.diagnosisIcd10,
					status: item.status,
					totalPrice: kopecksToNumericString(item.totalPriceKopecks),
					totalPriceKopecks: BigInt(item.totalPriceKopecks),
				})
				.returning({ id: treatmentPlans.id });
			if (!created) {
				throw new Error("Не удалось создать план лечения.");
			}

			await insertChildStageAndItems(sp, created.id, item);

			resolver.registerTreatmentPlan({
				id: created.id,
				patientId: item.patientId,
				title: item.title,
				externalId: item.sourceEntityId,
				naturalKey: item.row.naturalKey,
			});

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "treatment_plan",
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
					"план лечения",
					async (sp, subRows) => {
						const items: PreparedPlan[] = [];
						for (const r of subRows) {
							const p = byStaging.get(r.stagingId);
							if (p) items.push(p);
						}
						if (items.length === 0) return;

						const inserted = await sp
							.insert(treatmentPlans)
							.values(
								items.map((item) => ({
									organizationId: input.organizationId,
									patientId: item.patientId,
									doctorId: item.doctorId,
									title: item.title,
									name: item.title,
									diagnosisIcd10: item.diagnosisIcd10,
									status: item.status,
									totalPrice: kopecksToNumericString(item.totalPriceKopecks),
									totalPriceKopecks: BigInt(item.totalPriceKopecks),
								})),
							)
							.returning({ id: treatmentPlans.id });

						const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
						for (let idx = 0; idx < items.length; idx += 1) {
							const item = items[idx];
							const created = inserted[idx];
							if (!item || !created) continue;
							await insertChildStageAndItems(sp, created.id, item);
							resolver.registerTreatmentPlan({
								id: created.id,
								patientId: item.patientId,
								title: item.title,
								externalId: item.sourceEntityId,
								naturalKey: item.row.naturalKey,
							});
							linksToWrite.push({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "treatment_plan",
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
						await upsertEntityLinksBatch(sp, linksToWrite);
						outcome.created += inserted.length;
					},
					async (sp, row) => {
						const p = byStaging.get(row.stagingId);
						if (p) await insertSinglePlan(sp, p);
					},
				);
			}

			if (deltaPlan.updates.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление плана лечения",
					async (sp) => {
						for (const upd of deltaPlan.updates) {
							const p = byStaging.get(upd.row.stagingId);
							if (!p) continue;
							await sp
								.update(treatmentPlans)
								.set({
									doctorId: p.doctorId,
									title: p.title,
									name: p.title,
									diagnosisIcd10: p.diagnosisIcd10,
									status: p.status,
									totalPrice: kopecksToNumericString(p.totalPriceKopecks),
									totalPriceKopecks: BigInt(p.totalPriceKopecks),
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(treatmentPlans.id, upd.targetEntityId),
										eq(treatmentPlans.organizationId, input.organizationId),
									),
								);
						}
						await upsertEntityLinksBatch(
							sp,
							deltaPlan.updates.map((upd) => ({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "treatment_plan",
								sourceEntityId: upd.sourceEntityId,
								targetEntityId: upd.targetEntityId,
								naturalKey: upd.row.naturalKey,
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
							.update(treatmentPlans)
							.set({
								title: p.title,
								name: p.title,
								totalPrice: kopecksToNumericString(p.totalPriceKopecks),
								totalPriceKopecks: BigInt(p.totalPriceKopecks),
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(treatmentPlans.id, upd.targetEntityId),
									eq(treatmentPlans.organizationId, input.organizationId),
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
