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
} from "./taxDeductionTypes.js";
export {
	allocateRefundDeductionsPure,
	computeNetPaidAfterRefundsKopecks,
	getCalendarYearInTimezone,
	isReturnOrRefundedReceipt,
	resolveFinancingKind,
	splitPaymentDeductionKopecks,
	TERMINAL_RETIRED_TAX_STATUSES,
} from "./taxDeductionCalculator.pure.js";
export {
	inferKinshipCodeFromRelationship,
	parseIdentityDocString,
	resolvePayerAndKinshipPure,
} from "./taxDeductionPayer.pure.js";
export {
	buildFnsPayloadForSubmission,
	buildTksZipManifestBuffer,
	buildValidatedTaxXml,
	packZipBuffers,
} from "./taxDeductionXmlBuilder.pure.js";
export { listTaxDeductionSubmissionsInTx } from "./taxDeductionRepo.js";
export { prepareTaxDeductionBatchInTx } from "./taxDeductionPrepareService.js";
export {
	issueTaxCorrectionInTx,
	onPaymentRefundedForTaxInTx,
} from "./taxDeductionCorrectionService.js";
export { exportTaxSubmissionTksZipOffTx } from "./taxDeductionTksExportService.js";
