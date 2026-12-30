/**
 * @dental/shared/fiscal — Core 54-FZ (FFD 1.2 / ФФД 1.2) Fiscal & Marking Engine,
 * FNS 824@ Tax Deduction & SBP dynamic QR engine.
 */

export * from "./ffd12Types.js";
export * from "./fiscalReceiptSchemas.js";
export * from "./markingValidation.js";
export * from "./kopecksArithmetic.js";
export * from "./tenderTypes.js";
export * from "./fiscalValidation.js";
export * from "./fiscalReconciliationStatement.js";
export * from "./offlineFiscalBatchReconciler.js";
export * from "../messaging/sbpPaymentEngine.js";
export * from "./familyFiscalBillingEngine.js";
export * from "./qrGenerator.js";
export * from "./fnsTaxDeductionEngine.js";
export * from "./barcodeGenerator.js";
export * from "./familyTaxBatchEngine.js";
export * from "./idempotency.js";
export * from "./sberPosTypes.js";
export * from "./mixedFiscalReceipt.js";
export * from "./fiscalBridgeV2Contracts.js";
export * from "./mixedVatContracts.js";
export {
	type TenderRowBigInt,
	type HamiltonItemInputBigInt,
	type AllocateMixedReceiptBigIntInput,
	type AllocateMixedReceiptBigIntResult,
	type ExistingLineAllocationForRefund,
	type MonotonicItemRefundLineResult,
	type KndAllocationProjection,
	roundHalfUpBigInt,
	computeExactVatBigInt,
	allocateHamiltonBigInt,
	allocateTenderMatrixBigInt,
	allocateMixedReceiptBigInt,
	allocateMonotonicRefundByItemsBigInt,
	normalizeTaxDeductionCode,
	computeKnd1151156MedicalBaseFromAllocations,
} from "../finance/hamiltonFiscalAdapter.js";
export * from "./resourceGovernorContracts.js";
