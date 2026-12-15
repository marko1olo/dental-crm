import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import {
	evaluateThreeWayDeltaPlan,
	recordDeltaConflicts,
} from "../../deltaCutover.js";
import {
	commitHeartbeatOutsideTx,
	executeOptimisticBatch,
	markStagingBatchStatus,
	markStagingLoadedPairs,
} from "../batchPipeline.js";
import { MigrationLinkResolver } from "../linkResolver.js";
import { migrationTimeZone } from "../timezonePolicy.js";
import type { LoadOutcome } from "../types.js";
import { chunkRows, groupBatches, recordRowIssue } from "../valueAccessors.js";
import { prepareVisitsRows } from "./appointmentsTransform.pure.js";
import type { LoadVisitsInput } from "./appointmentsTypes.js";
import {
	insertSingleVisit,
	insertVisitsBatch,
	updateSingleVisitFallback,
	updateVisitsBatch,
} from "./visitsSqlRepo.js";

/**
 * [60] Загружает клинические приёмы (`visits`), закрытые дневники (`visit_diaries`, `isLocked: true`)
 * и множественные диагнозы МКБ-10 (`egisz_multiple_diagnoses`).
 */
export async function loadVisits(
	input: LoadVisitsInput,
): Promise<LoadOutcome> {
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
	const { readingZone: timeZone } =
		input.timeZone ?? (await migrationTimeZone(input.organizationId, "приём"));

	const { prepared, unlinkedQuarantineIds } = prepareVisitsRows({
		rows: input.rows,
		resolver,
		timeZone,
		sourceName: input.sourceName,
		outcome,
	});

	if (unlinkedQuarantineIds.length > 0 && !input.dryRun) {
		if (input.existingTx) {
			await markStagingBatchStatus(
				input.existingTx,
				unlinkedQuarantineIds,
				"quarantined",
			);
		} else {
			await withTenantWriteCtx(input.organizationId, async (tx) => {
				await markStagingBatchStatus(tx, unlinkedQuarantineIds, "quarantined");
			});
		}
	}

	let processed = 0;
	for (const batchGroup of groupBatches(chunkRows(prepared), 10)) {
		const runVisitGroup = async (tx: TenantDb) => {
			for (const batch of batchGroup) {
				const byStaging = new Map(
					batch.map((item) => [item.row.stagingId, item]),
				);
				const deltaPlan = await evaluateThreeWayDeltaPlan({
					organizationId: input.organizationId,
					sourceSystem: input.sourceSystem,
					entityKind: "visit",
					targetTable: "visits",
					items: batch.map((p) => ({
						row: p.row,
						sourceEntityId: p.sourceEntityId,
					})),
					existingTx: tx,
					skipDbLookupIfNoLinksIn:
						input.syncMode === "delta_cutover" ? undefined : resolver,
				});

				if (deltaPlan.skipped.length > 0) {
					outcome.duplicates += deltaPlan.skipped.length;
					if (!input.dryRun) {
						await markStagingLoadedPairs(
							tx,
							deltaPlan.skipped.map((skip) => ({
								stagingId: skip.row.stagingId,
								targetEntityId: skip.targetEntityId,
							})),
							"duplicate",
						);
					}
				}

				if (deltaPlan.conflicts.length > 0) {
					for (const c of deltaPlan.conflicts) {
						recordRowIssue(outcome, c.row, {
							reason: "duplicate_conflict",
							blocking: true,
							fieldPath: "delta_conflict",
							message: `[delta_conflict] Приём изменён и в источнике, и в DENTE.`,
							suggestedFix: "Разрешите дельта-конфликт вручную.",
						});
					}
					if (!input.dryRun) {
						await recordDeltaConflicts(tx, {
							runId: input.runId,
							organizationId: input.organizationId,
							entityKind: "visit",
							conflicts: deltaPlan.conflicts,
						});
					}
				}

				if (input.dryRun) {
					outcome.created += deltaPlan.inserts.length;
					outcome.updated += deltaPlan.updates.length;
					processed += batch.length;
					continue;
				}

				if (deltaPlan.inserts.length > 0) {
					await executeOptimisticBatch(
						tx,
						deltaPlan.inserts.map((i) => i.row),
						outcome,
						"приём",
						(sp, subRows) =>
							insertVisitsBatch(
								sp,
								input,
								subRows,
								byStaging,
								resolver,
								outcome,
							),
						async (sp, row) => {
							const prep = byStaging.get(row.stagingId);
							if (prep) await insertSingleVisit(sp, input, prep, resolver, outcome);
						},
					);
				}

				if (deltaPlan.updates.length > 0) {
					await executeOptimisticBatch(
						tx,
						deltaPlan.updates.map((u) => u.row),
						outcome,
						"обновление приёма",
						(sp) =>
							updateVisitsBatch(
								sp,
								input,
								deltaPlan.updates,
								byStaging,
								outcome,
							),
						(sp, row) =>
							updateSingleVisitFallback(
								sp,
								input,
								deltaPlan.updates,
								byStaging,
								row,
								outcome,
							),
					);
				}

				processed += batch.length;
			}
		};

		if (input.existingTx) {
			await runVisitGroup(input.existingTx);
		} else {
			await withTenantWriteCtx(input.organizationId, runVisitGroup);
		}
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}
