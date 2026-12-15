import { withTenantWriteCtx } from "../../db/rls.js";
import type { RollbackOutcome } from "./types.js";
import {
	formatRollbackResultMessage,
	groupLinksForRollback,
	summaryFrom,
} from "./historyModules/historyMappers.pure.js";
import {
	listQuarantine,
	listRuns,
	loadRunForRollback,
	loadRunLinksForRollback,
} from "./historyModules/historyQueries.js";
import type {
	RollbackRunInput,
	RollbackRunResult,
} from "./historyModules/historyTypes.js";
import { rollbackArtifactsAndBilling } from "./historyModules/rollbackArtifactsAndBilling.js";
import {
	finalizeRunRollbackInTx,
	rollbackCatalogDoctorsAndClinics,
} from "./historyModules/rollbackCatalogDoctorsClinics.js";
import { rollbackVisitsAndPatients } from "./historyModules/rollbackVisitsAndPatients.js";

export { listQuarantine, listRuns, summaryFrom };

/**
 * Полный обратный откат прогона (110 -> 10) под FORCE RLS:
 * удаляет ТОЛЬКО созданные прогоном сущности, сохраняя карточки и записи,
 * на которые уже сослалась пост-миграционная работа клиники.
 */
export async function rollbackRun(
	input: RollbackRunInput,
): Promise<RollbackRunResult> {
	const run = await loadRunForRollback(input.organizationId, input.runId);

	if (!run) throw new Error("Прогон переноса не найден в этой организации.");
	if (run.status === "rolled_back") {
		throw new Error("Этот прогон уже откачен.");
	}
	if (run.dryRun) {
		throw new Error("Сухой прогон ничего не записывал — откатывать нечего.");
	}

	const links = await loadRunLinksForRollback(
		input.organizationId,
		input.runId,
	);
	const { byKind, unknownGroups } = groupLinksForRollback(links);

	const outcomes: RollbackOutcome[] = [];
	let retainedPatientsCount = 0;

	await withTenantWriteCtx(input.organizationId, async (tx) => {
		const orgId = input.organizationId;

		const upperOutcomes = await rollbackArtifactsAndBilling(
			tx,
			orgId,
			byKind,
			unknownGroups,
		);
		outcomes.push(...upperOutcomes);

		const clinicalResult = await rollbackVisitsAndPatients(tx, orgId, byKind);
		outcomes.push(...clinicalResult.outcomes);
		retainedPatientsCount = clinicalResult.retainedPatientsCount;

		const lowerOutcomes = await rollbackCatalogDoctorsAndClinics(
			tx,
			orgId,
			byKind,
			unknownGroups,
		);
		outcomes.push(...lowerOutcomes);

		await finalizeRunRollbackInTx(tx, {
			organizationId: orgId,
			runId: input.runId,
			sourceName: run.sourceName,
			actorUserId: input.actorUserId ?? null,
			outcomes,
		});
	});

	return {
		outcomes,
		status: "rolled_back",
		retainedPatientsCount,
		message: formatRollbackResultMessage(outcomes),
	};
}
