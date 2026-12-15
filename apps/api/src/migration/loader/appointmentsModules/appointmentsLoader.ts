import { withTenantWriteCtx } from "../../../db/rls.js";
import {
	evaluateThreeWayDeltaPlan,
	recordDeltaConflicts,
} from "../../deltaCutover.js";
import {
	commitHeartbeatOutsideTx,
	executeOptimisticBatch,
	markStagingBatchStatus,
} from "../batchPipeline.js";
import { MigrationLinkResolver } from "../linkResolver.js";
import { migrationTimeZone } from "../timezonePolicy.js";
import type { LoadOutcome } from "../types.js";
import { chunkRows, recordRowIssue } from "../valueAccessors.js";
import {
	insertAppointmentsBatch,
	insertSingleAppointmentStrict,
	markSkippedAppointmentsDuplicates,
	retryHistoricalOverbooking,
	updateAppointmentsBatch,
	updateSingleAppointmentFallback,
} from "./appointmentsSqlRepo.js";
import { prepareAppointmentsRows } from "./appointmentsTransform.pure.js";
import type { LoadAppointmentsInput } from "./appointmentsTypes.js";

/** [50] Загружает записи расписания (`appointments`) с обработкой `23P01` overbooking. */
export async function loadAppointments(
	input: LoadAppointmentsInput,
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
	const { readingZone: timeZone } = await migrationTimeZone(
		input.organizationId,
		"запись расписания",
	);

	const { prepared, unlinkedQuarantineIds } = prepareAppointmentsRows({
		rows: input.rows,
		resolver,
		timeZone,
		nowMs: Date.now(),
		outcome,
	});

	if (unlinkedQuarantineIds.length > 0 && !input.dryRun) {
		await withTenantWriteCtx(input.organizationId, async (tx) => {
			await markStagingBatchStatus(tx, unlinkedQuarantineIds, "quarantined");
		});
	}

	let processed = 0;
	for (const batch of chunkRows(prepared)) {
		const byStaging = new Map(batch.map((item) => [item.row.stagingId, item]));
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "appointment",
			targetTable: "appointments",
			items: batch.map((p) => ({
				row: p.row,
				sourceEntityId: p.sourceEntityId,
			})),
		});

		if (deltaPlan.skipped.length > 0) {
			outcome.duplicates += deltaPlan.skipped.length;
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await markSkippedAppointmentsDuplicates(tx, deltaPlan.skipped);
				});
			}
		}

		if (deltaPlan.conflicts.length > 0) {
			for (const c of deltaPlan.conflicts) {
				recordRowIssue(outcome, c.row, {
					reason: "duplicate_conflict",
					blocking: true,
					fieldPath: "delta_conflict",
					message: `[delta_conflict] Запись расписания изменена и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите дельта-конфликт вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "appointment",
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
					"запись расписания",
					(sp, subRows) =>
						insertAppointmentsBatch(
							sp,
							input,
							subRows,
							byStaging,
							resolver,
							outcome,
						),
					async (sp, row) => {
						const item = byStaging.get(row.stagingId);
						if (!item) return;
						await insertSingleAppointmentStrict(
							sp,
							input,
							item,
							resolver,
							outcome,
						);
					},
				);
				await retryHistoricalOverbooking(
					tx,
					input,
					deltaPlan.inserts,
					byStaging,
					resolver,
					outcome,
				);
			}

			if (deltaPlan.updates.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление расписания",
					(sp) =>
						updateAppointmentsBatch(
							sp,
							input,
							deltaPlan.updates,
							byStaging,
							outcome,
						),
					(sp, row) =>
						updateSingleAppointmentFallback(
							sp,
							input,
							deltaPlan.updates,
							byStaging,
							row,
							outcome,
						),
				);
			}
		});

		processed += batch.length;
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}
