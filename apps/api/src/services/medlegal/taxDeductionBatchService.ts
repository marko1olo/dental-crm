/**
 * Canonical backward-compatible facade for 3-NDFL tax deduction batch processing
 * (FNS KND 1151156 / 1184043, Order EA-7-11/824@).
 * Modular DAG implementation lives in ./taxDeductionModules/
 */

export type {
	BuiltValidatedTaxXml,
	ClinicProfileSnapshot,
	PreparedTaxBatchResult,
	TaxAllocationEntry,
	TaxChildRefundRecord,
	TaxPayerResolutionResult,
	TaxRefundInput,
	TaxRefundOutcome,
	TaxSplitResult,
	TaxSubmissionLinkInput,
	TaxTksExportResult,
} from "./taxDeductionModules/index.js";

export {
	allocateRefundDeductionsPure,
	buildFnsPayloadForSubmission,
	buildTksZipManifestBuffer,
	buildValidatedTaxXml,
	computeNetPaidAfterRefundsKopecks,
	exportTaxSubmissionTksZipOffTx,
	getCalendarYearInTimezone,
	inferKinshipCodeFromRelationship,
	isReturnOrRefundedReceipt,
	issueTaxCorrectionInTx,
	listTaxDeductionSubmissionsInTx,
	onPaymentRefundedForTaxInTx,
	packZipBuffers,
	parseIdentityDocString,
	prepareTaxDeductionBatchInTx,
	resolveFinancingKind,
	resolvePayerAndKinshipPure,
	splitPaymentDeductionKopecks,
} from "./taxDeductionModules/index.js";
