/**
 * Топологический загрузчик [30] Прейскуранта услуг (строго `*Kopecks BIGINT`, 0 `*_rub`, номенклатура медицинских услуг).
 * Layer 2: Service Catalog Loader (`<= 250` batch + `sp` savepoints + Delta Cutover).
 */

import type { MigrationSyncMode } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import { serviceCatalogItems } from "../../db/schema.js";
import { matchOrder804nNomenclature } from "../../services/ai/pricelistIngest/matcherModules/matchCoordinator.js";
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
	readBoolean,
	readInt,
	readString,
	recordRowIssue,
	sourceEntityIdOf,
} from "./valueAccessors.js";

const VALID_CATEGORIES = [
	"consultation",
	"therapy",
	"surgery",
	"prosthetics",
	"orthodontics",
	"periodontology",
	"hygiene",
	"imaging",
	"documents",
	"other",
] as const;

type ServiceCategory = (typeof VALID_CATEGORIES)[number];

const VALID_SPECIALTIES = [
	"therapist",
	"orthopedist",
	"surgeon",
	"orthodontist",
	"periodontist",
	"hygienist",
	"pediatric",
	"implantologist",
	"radiologist",
	"universal",
] as const;

type DentalSpecialty = (typeof VALID_SPECIALTIES)[number];

function normalizeCategory(raw: string | null): ServiceCategory {
	if (!raw) return "other";
	const lower = raw.trim().toLowerCase();
	for (const c of VALID_CATEGORIES) {
		if (lower === c) return c;
	}
	if (/консульт|осмотр|диагн/.test(lower)) return "consultation";
	if (/терап|пломб|кариес|эндо|пульп/.test(lower)) return "therapy";
	if (/хирург|удален|имплант/.test(lower)) return "surgery";
	if (/ортопед|корон|протез|винир/.test(lower)) return "prosthetics";
	if (/ортодонт|брекет|элайн/.test(lower)) return "orthodontics";
	if (/пародонт|десн/.test(lower)) return "periodontology";
	if (/гигиен|чистк|отбел/.test(lower)) return "hygiene";
	if (/рентген|снимок|кт|ортопанто/.test(lower)) return "imaging";
	if (/справк|документ/.test(lower)) return "documents";
	return "other";
}

function normalizeSpecialty(raw: string | null): DentalSpecialty {
	if (!raw) return "universal";
	const lower = raw.trim().toLowerCase();
	for (const s of VALID_SPECIALTIES) {
		if (lower === s) return s;
	}
	if (/ортопед|протез/.test(lower)) return "orthopedist";
	if (/хирург/.test(lower)) return "surgeon";
	if (/имплант/.test(lower)) return "implantologist";
	if (/ортодонт/.test(lower)) return "orthodontist";
	if (/пародонт/.test(lower)) return "periodontist";
	if (/гигиен/.test(lower)) return "hygienist";
	if (/детск/.test(lower)) return "pediatric";
	if (/рентген|кт/.test(lower)) return "radiologist";
	if (/терап/.test(lower)) return "therapist";
	return "universal";
}

/** [30] Загрузчик прейскуранта услуг (`service_catalog_items`, строго `*Kopecks BIGINT`). */
export async function loadServices(input: {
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

	const validItems: Array<{ row: StagedRow; sourceEntityId: string }> = [];
	for (const row of input.rows) {
		const title = readString(row.transformed.values, "name");
		if (!title) {
			recordRowIssue(outcome, row, {
				reason: "missing_required_field",
				blocking: true,
				fieldPath: "name",
				message: `Строка ${row.sourceRowNumber} (услуга): не указано наименование услуги.`,
				suggestedFix: "Сопоставьте колонку с названием услуги.",
			});
			continue;
		}
		validItems.push({
			row,
			sourceEntityId: sourceEntityIdOf(row),
		});
	}

	const buildServicePayload = (
		item: { row: StagedRow; sourceEntityId: string },
	) => {
		const v = item.row.transformed.values;
		const title = readString(v, "name") ?? `Услуга #${item.row.sourceRowNumber}`;
		const rawCode = readString(v, "code");
		const explicit804n = readString(v, "code804n");
		const matched804n = matchOrder804nNomenclature(
			explicit804n ?? rawCode ?? title,
			title,
		);
		const order804nCode = explicit804n ?? matched804n.code804n ?? null;
		const code = rawCode ?? order804nCode ?? `MIG-${item.row.sourceRowNumber}`;
		const priceKopecks = Math.max(
			0,
			parseKopecksField(v, "priceKopecks", "priceRub") ?? 0,
		);
		const salaryPriceKopecks = parseKopecksField(v, "salaryPriceKopecks");
		const category = normalizeCategory(
			readString(v, "category") ?? matched804n.category ?? null,
		);
		const specialty = normalizeSpecialty(
			readString(v, "specialty") ?? matched804n.specialty ?? null,
		);
		const durationMinutes = Math.max(
			5,
			Math.min(480, readInt(v, "durationMinutes") ?? 30),
		);
		const isActive = readBoolean(v, "isActive") ?? true;

		return {
			code,
			title,
			category,
			specialty,
			priceKopecks: BigInt(priceKopecks),
			basePriceKopecks: BigInt(priceKopecks),
			salaryPriceKopecks:
				salaryPriceKopecks !== null && salaryPriceKopecks >= 0
					? BigInt(salaryPriceKopecks)
					: null,
			order804nCode,
			durationMinutes,
			isActive,
		};
	};

	let processed = 0;
	for (const batch of chunkRows(validItems)) {
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "service",
			targetTable: "service_catalog_items",
			items: batch,
		});

		if (deltaPlan.skipped.length > 0 && !input.dryRun) {
			await withTenantWriteCtx(input.organizationId, async (tx) => {
				await markStagingBatchStatus(
					tx,
					deltaPlan.skipped.map((s) => s.row.stagingId),
					"skipped",
				);
			});
		}

		if (deltaPlan.conflicts.length > 0) {
			for (const c of deltaPlan.conflicts) {
				recordRowIssue(outcome, c.row, {
					reason: "duplicate_conflict",
					blocking: true,
					fieldPath: "delta_conflict",
					message: `Строка ${c.row.sourceRowNumber} (услуга): изменена и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите дельта-конфликт вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "service",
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

		const insertOrUpdateSingle = async (
			sp: DbTransaction,
			item: { row: StagedRow; sourceEntityId: string },
		): Promise<void> => {
			const payload = buildServicePayload(item);
			const existingId = resolver.resolveServiceId({
				ref: item.sourceEntityId,
				code: payload.code,
				code804n: payload.order804nCode,
				title: payload.title,
			});

			let targetId: string;
			if (existingId) {
				await sp
					.update(serviceCatalogItems)
					.set(payload)
					.where(
						and(
							eq(serviceCatalogItems.id, existingId),
							eq(serviceCatalogItems.organizationId, input.organizationId),
						),
					);
				targetId = existingId;
				outcome.updated += 1;
				await markStagingLoadedPairs(
					sp,
					[{ stagingId: item.row.stagingId, targetEntityId: targetId }],
					"updated",
				);
			} else {
				const [inserted] = await sp
					.insert(serviceCatalogItems)
					.values({
						organizationId: input.organizationId,
						...payload,
					})
					.returning({ id: serviceCatalogItems.id });
				if (!inserted) {
					throw new Error("Не удалось добавить услугу в прейскурант.");
				}
				targetId = inserted.id;
				outcome.created += 1;
				await markStagingLoadedPairs(
					sp,
					[{ stagingId: item.row.stagingId, targetEntityId: targetId }],
					"loaded",
				);
			}

			resolver.registerService({
				id: targetId,
				title: payload.title,
				code: payload.code,
				order804nCode: payload.order804nCode,
				externalId: item.sourceEntityId,
				naturalKey: item.row.naturalKey,
			});

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "service",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: targetId,
					naturalKey: item.row.naturalKey,
					lastSyncedHash: item.row.rawHash,
				},
			]);
		};

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			if (deltaPlan.inserts.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"услуга",
					async (sp, subRows) => {
						const byStaging = new Map(
							deltaPlan.inserts.map((i) => [i.row.stagingId, i]),
						);
						const brandNew: Array<{
							item: (typeof deltaPlan.inserts)[number];
							payload: ReturnType<typeof buildServicePayload>;
						}> = [];

						for (const r of subRows) {
							const item = byStaging.get(r.stagingId);
							if (!item) continue;
							const payload = buildServicePayload(item);
							const existingId = resolver.resolveServiceId({
								ref: item.sourceEntityId,
								code: payload.code,
								code804n: payload.order804nCode,
								title: payload.title,
							});
							if (existingId) {
								await insertOrUpdateSingle(sp, item);
							} else {
								brandNew.push({ item, payload });
							}
						}

						if (brandNew.length > 0) {
							const createdRows = await sp
								.insert(serviceCatalogItems)
								.values(
									brandNew.map((b) => ({
										organizationId: input.organizationId,
										...b.payload,
									})),
								)
								.returning({ id: serviceCatalogItems.id });

							const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
							const loadedPairs: Array<{ stagingId: string; targetEntityId: string }> = [];
							for (let idx = 0; idx < brandNew.length; idx += 1) {
								const b = brandNew[idx];
								const created = createdRows[idx];
								if (!b || !created) continue;
								resolver.registerService({
									id: created.id,
									title: b.payload.title,
									code: b.payload.code,
									order804nCode: b.payload.order804nCode,
									externalId: b.item.sourceEntityId,
									naturalKey: b.item.row.naturalKey,
								});
								loadedPairs.push({
									stagingId: b.item.row.stagingId,
									targetEntityId: created.id,
								});
								linksToWrite.push({
									organizationId: input.organizationId,
									runId: input.runId,
									sourceSystem: input.sourceSystem,
									entityKind: "service",
									sourceEntityId: b.item.sourceEntityId,
									targetEntityId: created.id,
									naturalKey: b.item.row.naturalKey,
									lastSyncedHash: b.item.row.rawHash,
								});
							}
							await upsertEntityLinksBatch(sp, linksToWrite);
							await markStagingLoadedPairs(sp, loadedPairs, "loaded");
							outcome.created += brandNew.length;
						}
					},
					async (sp, row) => {
						const item = deltaPlan.inserts.find((i) => i.row.stagingId === row.stagingId);
						if (item) await insertOrUpdateSingle(sp, item);
					},
				);
			}

			if (deltaPlan.updates.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление услуги",
					async (sp) => {
						for (const upd of deltaPlan.updates) {
							const payload = buildServicePayload({
								row: upd.row,
								sourceEntityId: upd.sourceEntityId,
							});
							await sp
								.update(serviceCatalogItems)
								.set(payload)
								.where(
									and(
										eq(serviceCatalogItems.id, upd.targetEntityId),
										eq(serviceCatalogItems.organizationId, input.organizationId),
									),
								);
						}
						await upsertEntityLinksBatch(
							sp,
							deltaPlan.updates.map((upd) => ({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "service",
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
						const upd = deltaPlan.updates.find((u) => u.row.stagingId === row.stagingId);
						if (!upd) return;
						const payload = buildServicePayload({
							row: upd.row,
							sourceEntityId: upd.sourceEntityId,
						});
						await sp
							.update(serviceCatalogItems)
							.set(payload)
							.where(
								and(
									eq(serviceCatalogItems.id, upd.targetEntityId),
									eq(serviceCatalogItems.organizationId, input.organizationId),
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
