/**
 * abonementService.ts — Thin facade for prepaid abonement lifecycle, unit redemption,
 * ст. 32 ЗоЗПП refunds, and visit-cancel reversals.
 */

export {
	AbonementDomainError,
	type AbonementRow,
	type AbonementStatusFilter,
	type AbonementUsageReversalParams,
	type AbonementUsageRow,
	type CashBoxRow,
	type DbPaymentMethod,
	type ListPatientAbonementsFilters,
	type RedeemPatientAbonementResult,
	type RefundPatientAbonementResult,
} from "./abonementModules/abonement.types.js";

export {
	createPatientAbonement,
	listPatientAbonements,
	redeemPatientAbonementUnit,
} from "./abonementModules/abonementPurchaseAndRedeemService.js";

export {
	refundPatientAbonementZoZpp,
	reverseAbonementUsageOnVisitCancel,
} from "./abonementModules/abonementRefundAndReversalService.js";
