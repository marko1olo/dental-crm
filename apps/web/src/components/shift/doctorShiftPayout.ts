import {
	calculatePercentDiscountKopecks,
	kopecksSub,
	rublesToKopecks,
	sumKopecks,
	toExactKopecks,
	type Kopecks,
} from "@dental/shared";
import type { DoctorShiftCompensationModel } from "./doctorShiftClose/doctorShiftCloseTypes";

export interface DoctorShiftPayoutCalculationInput {
	readonly compensationModel: DoctorShiftCompensationModel;
	readonly totalRevenueRub: number;
	readonly doctorCommissionPct: number | null;
	readonly estimatedDoctorPayoutRub: number;
	readonly commissionPct: number | null;
	readonly labDeductionsRub: number;
	readonly fixedRentRub: number;
	readonly baseSalaryRub: number;
}

export function resolveConfiguredCommissionPct(raw: number | null | undefined): number | null {
	if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 100) {
		return null;
	}
	return raw;
}

/** Exact integer-kopeck shift payout calculation without intermediate ruble rounding or float subtraction. */
export function calculateDoctorShiftPayoutKopecks(input: DoctorShiftPayoutCalculationInput): Kopecks {
	const revenueKop = rublesToKopecks(input.totalRevenueRub);
	const labDeductionsKop = rublesToKopecks(input.labDeductionsRub);
	if (input.compensationModel === "chair_rental") {
		const fixedRentKop = rublesToKopecks(input.fixedRentRub);
		const afterLabKop = kopecksSub(revenueKop, labDeductionsKop);
		return toExactKopecks(Math.max(0, kopecksSub(afterLabKop, fixedRentKop)));
	}
	const netBaseKop = toExactKopecks(Math.max(0, kopecksSub(revenueKop, labDeductionsKop)));
	const effectiveCommissionPct = resolveConfiguredCommissionPct(input.commissionPct);
	if (input.compensationModel === "salary_plus_bonus") {
		const baseSalaryKop = rublesToKopecks(input.baseSalaryRub);
		if (effectiveCommissionPct === null || effectiveCommissionPct === 0) {
			return baseSalaryKop;
		}
		const commissionKop = toExactKopecks(
			calculatePercentDiscountKopecks(netBaseKop, effectiveCommissionPct),
		);
		return sumKopecks([baseSalaryKop, commissionKop]);
	}
	if (effectiveCommissionPct === null || effectiveCommissionPct === 0) {
		return toExactKopecks(0);
	}
	if (
		labDeductionsKop === 0 &&
		input.doctorCommissionPct !== null &&
		effectiveCommissionPct === input.doctorCommissionPct
	) {
		return rublesToKopecks(input.estimatedDoctorPayoutRub);
	}
	return toExactKopecks(calculatePercentDiscountKopecks(netBaseKop, effectiveCommissionPct));
}
