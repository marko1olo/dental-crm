/**
 * financialArmorService.ts — Thin facade for V3-B6 Financial Armor (W23-C).
 *
 * Preserves 100% backward compatibility of all public exports by re-exporting from `./financialArmorModules/*`.
 */

export {
	type NormalizedTerminalTransaction,
	SHIFT_DISCREPANCY_ALERT_THRESHOLD_KOPECKS,
} from "./financialArmorModules/financialArmorTypes.js";
export {
	createAccountingAdjustmentNoteInTx,
	listAccountingAdjustmentNotesInTx,
} from "./financialArmorModules/adjustmentNotesRepo.js";
export { recordShiftHandoverDiscrepancyInTx } from "./financialArmorModules/shiftHandoverDiscrepancyRepo.js";
export { parseAcquiringReconcileInputOutsideTx } from "./financialArmorModules/acquiringParser.pure.js";
export {
	persistAcquiringReconciliationInTx,
	resolveAcquiringReconciliationItemInTx,
} from "./financialArmorModules/acquiringReconciliationRepo.js";
