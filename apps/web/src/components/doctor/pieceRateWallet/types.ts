/**
 * types.ts — Типы данных и утилиты сдельной оплаты труда врача («Тайный блокнот врача»).
 * Mandate 8b: строго <= 120 строк на файл.
 */

export { pluralizeRu } from "./pluralizeRu.js";
export type {
	DoctorPayrollStornoLineItem,
	DoctorRefundDeductionItem,
	NdflRateBreakdownKop,
} from "@dental/shared";
import type {
	DoctorPayrollStornoLineItem,
	DoctorRefundDeductionItem,
	NdflRateBreakdownKop,
} from "@dental/shared";

export interface ReconciliationBridgeState {
	readonly isOpen: boolean;
	readonly selectedDate: string;
	readonly data: EarningsDataState | null;
}

export interface ReconciliationBridgeActions {
	close: () => void;
	confirm: () => void;
}

export interface DoctorPieceRateWalletViewProps {
	readonly doctorId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly doctorSpecialty?: string | undefined;
	readonly shiftDateIso?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly embeddedInModal?: boolean | undefined;
	readonly footerHost?: HTMLElement | null | undefined;
	readonly reconcileBridgeRef?:
		| { current: ReconciliationBridgeActions | null }
		| undefined;
	readonly onReconciliationOpenChange?: ((open: boolean) => void) | undefined;
	readonly onReconciliationStateChange?:
		| ((state: ReconciliationBridgeState) => void)
		| undefined;
	readonly onClose?: (() => void) | undefined;
	readonly onPrintPayslip?: (() => void) | undefined;
}

export interface DoctorEarningsServiceItem {
	readonly id: string;
	readonly nameRu: string;
	readonly category: string;
	readonly categoryRu: string;
	readonly priceRub: number;
	readonly priceKop: number;
	readonly labCostRub: number;
	readonly labCostKop: number;
	readonly materialCostRub: number;
	readonly materialCostKop: number;
	readonly commissionPercent: number;
	readonly earnedRub: number;
	readonly earnedKop: number;
	readonly isPaid: boolean;
}

export interface DoctorEarningsLabOrderItem {
	readonly id: string;
	readonly toothFdi: string | null;
	readonly material: string | null;
	readonly status: string;
	readonly statusRu: string;
	readonly costRub: number;
	readonly costKop: number;
	readonly dueDate: string | null;
}

export interface DoctorEarningsAppointmentItem {
	readonly appointmentId: string;
	readonly visitId: string | null;
	readonly patientId: string;
	readonly patientFullName: string;
	readonly cardNumber: string;
	readonly startsAtIso: string;
	readonly endsAtIso: string;
	readonly status: string;
	readonly paymentStatus: "paid" | "partial" | "unpaid";
	readonly grossRevenueRub: number;
	readonly grossRevenueKop: number;
	readonly labCostRub: number;
	readonly labCostKop: number;
	readonly materialsCostRub: number;
	readonly materialsCostKop: number;
	readonly netBaseRub: number;
	readonly netBaseKop: number;
	readonly doctorEarnedRub: number;
	readonly doctorEarnedKop: number;
	readonly services: readonly DoctorEarningsServiceItem[];
	readonly labOrders: readonly DoctorEarningsLabOrderItem[];
}

export interface DoctorEarningsCategoryBreakdown {
	readonly category: string;
	readonly categoryRu: string;
	readonly commissionPercent: number;
	readonly grossRevenueRub: number;
	readonly labDeductionsRub: number;
	readonly netBaseRub: number;
	readonly doctorEarnedRub: number;
	readonly servicesCount: number;
}

export interface EarningsDataState {
	readonly doctorId: string;
	readonly doctorName: string;
	readonly doctorSpecialty: string;
	readonly period: {
		readonly from: string;
		readonly to: string;
		readonly date?: string | undefined;
	};
	readonly summary: {
		readonly totalGrossRevenueRub: number;
		readonly totalGrossRevenueKop: number;
		readonly totalLabDeductionsRub: number;
		readonly totalLabDeductionsKop: number;
		readonly totalMaterialDeductionsRub: number;
		readonly totalMaterialDeductionsKop: number;
		readonly netBaseRevenueRub: number;
		readonly netBaseRevenueKop: number;
		readonly totalDoctorEarnedRub: number;
		readonly totalDoctorEarnedKop: number;
		readonly averageCommissionPercent: number;
		readonly completedAppointmentsCount: number;
		readonly inChairAppointmentsCount: number;
		readonly totalAppointmentsCount: number;
		readonly totalServicesCount: number;
		readonly paidAmountRub: number;
		readonly paidAmountKop?: number | undefined;
		readonly unpaidAmountRub: number;
		readonly unpaidAmountKop?: number | undefined;
		readonly unpaidOrdersCount?: number | undefined;
		readonly paymentReconciliationStatus:
			| "fully_reconciled"
			| "discrepancy_found"
			| "pending_cashier";
		readonly payoutModel?: "percentage" | "chair_rental" | undefined;
		readonly chairRentalKop?: number | undefined;
		readonly taxRegime?: "employee" | "self_employed" | undefined;
		readonly identSalaryModel?: string | undefined;
		readonly cashAdvancePolicy?: string | undefined;
		readonly priorDebtCarryOverKop?: number | undefined;
		readonly priorDebtDeductedKop?: number | undefined;
		readonly negativeCarryOverKop?: number | undefined;
		readonly netPayoutToDoctorKop?: number | undefined;
		readonly totalRefundDeductionsKop?: number | undefined;
		readonly totalRefundClawbackKop?: number | undefined;
		readonly unmatchedRefundGrossKop?: number | undefined;
		readonly unmatchedRefundClawbackKop?: number | undefined;
		readonly refundDeductionsCount?: number | undefined;
		readonly pendingClawbackKop?: number | undefined;
		readonly cumulativeYtdGrossKop?: number | undefined;
		readonly ndflBase13TaxKop?: number | undefined;
		readonly ndflProgressiveTaxKop?: number | undefined;
		readonly ndflTaxKop?: number | undefined;
		readonly ndflBreakdownByRateKop?: NdflRateBreakdownKop | undefined;
		readonly isProgressiveTaxApplied?: boolean | undefined;
	};
	readonly specialtyBreakdown: readonly DoctorEarningsCategoryBreakdown[];
	readonly appointments: readonly DoctorEarningsAppointmentItem[];
	readonly stornoItems?: readonly DoctorPayrollStornoLineItem[] | undefined;
	readonly refundDeductions?: readonly DoctorRefundDeductionItem[] | undefined;
	readonly ndflBreakdownByRateKop?: NdflRateBreakdownKop | undefined;
	readonly formulaExplanationRu: string;
}
