/**
 * @dental/web billing components — cash shift closing, reconciliation, encashment
 * and fiscal receipt operations. Dead barrel re-exports were pruned: modules that
 * nobody imports (billingMath duplicate) were deleted, not kept as museum pieces.
 */

export * from "../finance/cashShift/index.js";
export { BankInstallmentQrModal } from "../payments/BankInstallmentQrModal.js";
export type { BankInstallmentQrModalProps } from "../payments/BankInstallmentQrModal.js";
export * from "./InvoicesView.js";
export * from "./installmentsEngine.js";
export * from "./PatientInstallmentsModal.js";
export * from "./sbpQrEngine.js";
export * from "./SbpDynamicQrCard.js";
export * from "./W18FiscalArmorWorkspace.js";
export * from "./w18FiscalClearingApi.js";
