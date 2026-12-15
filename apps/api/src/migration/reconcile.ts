import type {
	BundleReconciliationResponse,
	MigrationReconciliationReport,
} from "@dental/shared";
import type { TenantDb } from "../db/rls.js";
import { aggregateBundleReconciliations } from "./reconcileModules/reconcileBundleAgg.pure.js";
import {
	buildRunReconciliationChecks,
	summarizeEntityBreakdown,
} from "./reconcileModules/reconcileChecks.pure.js";
import {
	buildBundleReconciliationHtml,
	reconciliationReportCsv,
	rublesFromKopecks,
} from "./reconcileModules/reconcileFormatters.pure.js";
import { computeMoneyAndBalanceTotals } from "./reconcileModules/reconcileMoneyQueries.js";
import {
	countBadPatientIdentities,
	countBlockingQuarantineDistinct,
	countImagingStudiesByBinding,
	countOrphanLoadedRows,
	insertReconciliationRecord,
	loadBundleReportRows,
	loadBundleSourceRunIds,
	tallyByStatus,
} from "./reconcileModules/reconcileQueries.js";
import type { ReconcileInput } from "./reconcileModules/reconcileTypes.js";

export type { ReconcileInput } from "./reconcileModules/reconcileTypes.js";
export {
	buildBundleReconciliationHtml,
	reconciliationReportCsv,
} from "./reconcileModules/reconcileFormatters.pure.js";

/**
 * Сверка переноса v2 (D-04): 8 обязательных инвариантов по живым данным PG18.
 */
export async function reconcileRun(
	input: ReconcileInput,
): Promise<MigrationReconciliationReport> {
	const byEntity = await tallyByStatus(input.runId, input.organizationId);
	const { totals, entityBreakdown } = summarizeEntityBreakdown(byEntity);

	const orphanCount = await countOrphanLoadedRows(
		input.runId,
		input.organizationId,
	);
	const money = await computeMoneyAndBalanceTotals(
		input.runId,
		input.organizationId,
		input.dryRun,
	);

	const patientTally = byEntity.get("patient");
	const badIdentityCount =
		patientTally && patientTally.loaded + patientTally.updated > 0 && !input.dryRun
			? await countBadPatientIdentities(input.runId, input.organizationId)
			: null;

	const imaging = input.dryRun
		? {
				discoveredStudiesCount: 0,
				linkedStudiesCount: 0,
				unassignedStudiesCount: 0,
			}
		: await countImagingStudiesByBinding(input.runId, input.organizationId);

	const quarantineDistinct = await countBlockingQuarantineDistinct(
		input.runId,
		input.organizationId,
	);

	const checks = buildRunReconciliationChecks({
		input,
		byEntity,
		totals,
		orphanCount,
		money,
		badIdentityCount,
		imaging,
		quarantineDistinct,
	});

	const balanced = checks.every((check) => check.passed);
	const paymentTally = byEntity.get("payment");
	const hasPayments = Boolean(paymentTally && paymentTally.total > 0);

	const report: MigrationReconciliationReport = {
		runId: input.runId,
		generatedAt: new Date().toISOString(),
		balanced,
		checks,
		entityBreakdown,
		sourceMoneyTotalRub:
			input.sourceMoneyTotalKopecks === null ||
			input.sourceMoneyTotalKopecks === undefined
				? null
				: rublesFromKopecks(input.sourceMoneyTotalKopecks),
		loadedMoneyTotalRub: hasPayments
			? rublesFromKopecks(money.loadedKopecks)
			: null,
		quarantinedMoneyTotalRub: hasPayments
			? rublesFromKopecks(money.quarantinedKopecks)
			: null,
		...(hasPayments
			? {
					loadedAdvancesKopecks: money.actualDbAdvancesKopecks.toString(),
					loadedDebtsKopecks: money.actualDbDebtsKopecks.toString(),
					sourceRefundsKopecks: money.loadedRefundsAbsKopecks.toString(),
					actualDbPaymentsSumKopecks:
						money.actualDbPaymentsSumKopecks.toString(),
				}
			: {}),
		...(imaging.discoveredStudiesCount > 0
			? {
					discoveredStudiesCount: imaging.discoveredStudiesCount,
					linkedStudiesCount: imaging.linkedStudiesCount,
					unassignedStudiesCount: imaging.unassignedStudiesCount,
				}
			: {}),
	};

	await insertReconciliationRecord({
		runId: input.runId,
		organizationId: input.organizationId,
		balanced,
		checks,
		entityBreakdown,
		sourceMoneyTotalKopecks:
			input.sourceMoneyTotalKopecks === null ||
			input.sourceMoneyTotalKopecks === undefined
				? null
				: BigInt(Math.round(input.sourceMoneyTotalKopecks)),
		loadedMoneyTotalKopecks: hasPayments
			? money.actualDbPaymentsSumKopecks
			: null,
		quarantinedMoneyTotalKopecks: hasPayments ? money.quarantinedKopecks : null,
	});

	return report;
}

/** Агрегирует сверку по всем дочерним прогонам пакета миграции. */
export async function reconcileBundle(input: {
	bundleId: string;
	organizationId: string;
	tx?: TenantDb | undefined;
}): Promise<BundleReconciliationResponse> {
	const runIds = await loadBundleSourceRunIds(
		input.bundleId,
		input.organizationId,
		input.tx,
	);
	if (runIds.length === 0) {
		return {
			bundleId: input.bundleId,
			balanced: true,
			sourceMoneyTotalKopecks: "0",
			loadedMoneyTotalKopecks: "0",
			quarantinedMoneyTotalKopecks: "0",
			sourceAdvancesKopecks: "0",
			sourceDebtsKopecks: "0",
			loadedAdvancesKopecks: "0",
			loadedDebtsKopecks: "0",
			runReports: [],
		};
	}

	const { rows, runMoneyRows, stagedPaymentRows } = await loadBundleReportRows(
		input.organizationId,
		runIds,
		input.tx,
	);

	return aggregateBundleReconciliations({
		bundleId: input.bundleId,
		rows,
		runMoneyRows,
		stagedPaymentRows,
	});
}
