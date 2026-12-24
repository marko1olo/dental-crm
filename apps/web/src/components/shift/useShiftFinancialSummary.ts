import { useMemo } from "react";
import type { DoctorCompletedServiceItem } from "@dental/shared/payroll";
import { kopecksToRubles, rublesToKopecks, percentageOfKopecks, basisPointsFromPercent } from "@dental/shared";
import { clientLogger } from "../../services/logging/clientLogger";
import { parseStrictRublesToKopecks } from "../../utils/strictNumberParsing";
import {
	buildShiftCompletedServices,
	type ShiftCompletedAppointment,
	type ShiftCompletedPatient,
	type ShiftCompletedStaff,
} from "./buildShiftCompletedServices";

export interface ShiftPaymentItem {
	readonly id?: string | undefined;
	readonly status?: string | null | undefined;
	readonly paidAt?: string | null | undefined;
	readonly createdAt?: string | null | undefined;
	readonly amountRub?: number | string | undefined;
	readonly paymentMethod?: string | null | undefined;
	readonly method?: string | null | undefined;
}

export interface UseShiftFinancialSummaryOptions {
	readonly todayAppointments: readonly ShiftCompletedAppointment[];
	readonly payments?: readonly ShiftPaymentItem[] | undefined;
	readonly staffById: ReadonlyMap<string, ShiftCompletedStaff>;
	readonly patientsById: ReadonlyMap<string, ShiftCompletedPatient>;
	readonly currentPatient?: ShiftCompletedPatient | null | undefined;
	readonly shiftActiveDoctorId?: string | undefined;
	readonly todayIso: string;
	readonly doctorCommissionPct?: number | null | undefined;
}

export interface ShiftFinancialSummary {
	readonly totalRevenueRub: number;
	readonly plannedRevenueRub: number;
	readonly doctorCommissionPct: number | null;
	readonly estimatedDoctorPayoutRub: number;
	readonly directPaymentsRub: number;
	readonly appointmentBilledRub: number;
	readonly shiftCompletedServices: readonly DoctorCompletedServiceItem[];
	readonly totalLabCostRub: number;
	readonly totalMaterialCostRub: number;
	readonly netRevenueAfterDeductionsRub: number;
	readonly cashBreakdown: { readonly cashRub: number; readonly cardRub: number; readonly sbpRub: number; readonly depositRub: number };
}

function parseShiftAmountKopecks(
	raw: number | string | null | undefined,
	context: { readonly entityId: string; readonly field: string },
): number {
	if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
		return 0;
	}
	const parsedKop = parseStrictRublesToKopecks(raw);
	if (parsedKop === null) {
		clientLogger.warn("[useShiftFinancialSummary] Invalid monetary value in shift summary", {
			...context,
			rawValue: raw,
		});
		return 0;
	}
	return parsedKop;
}

function parseShiftAppointmentAmountKopecks(app: ShiftCompletedAppointment): number {
	const candidates = [app.priceRub, app.costRub, app.totalRub, app.amountRub];
	const present = candidates.find(
		(val) => val !== undefined && val !== null && (typeof val !== "string" || val.trim() !== ""),
	);
	return parseShiftAmountKopecks(present, {
		entityId: String(app.id),
		field: "appointmentAmountRub",
	});
}

export function useShiftFinancialSummary({
	todayAppointments, payments = [], staffById, patientsById, currentPatient,
	shiftActiveDoctorId, todayIso, doctorCommissionPct = null,
}: UseShiftFinancialSummaryOptions): ShiftFinancialSummary {
	const completed = useMemo(
		() => todayAppointments.filter((app: ShiftCompletedAppointment) => ["completed", "done"].includes(String(app.status || "").toLowerCase())),
		[todayAppointments],
	);
	const todayPayments = useMemo(
		() => (payments ?? []).filter((p: ShiftPaymentItem) => (p.status === "paid" || p.status === "completed") && String(p.paidAt || p.createdAt || "").startsWith(todayIso)),
		[payments, todayIso],
	);
	const directPaymentsRub = useMemo(() => {
		const sumKop = todayPayments.reduce(
			(sum: number, p: ShiftPaymentItem) =>
				sum + parseShiftAmountKopecks(p.amountRub, { entityId: String(p.id ?? "payment"), field: "amountRub" }),
			0,
		);
		return kopecksToRubles(sumKop);
	}, [todayPayments]);

	const cashBreakdown = useMemo(() => {
		let cashKop = 0; let cardKop = 0; let sbpKop = 0; let depositKop = 0;
		for (const p of todayPayments) {
			const amtKop = parseShiftAmountKopecks(p.amountRub, { entityId: String(p.id ?? "payment"), field: "amountRub" });
			const m = String(p.paymentMethod || p.method || "").toLowerCase();
			if (["cash", "наличные"].includes(m)) cashKop += amtKop;
			else if (["sbp", "сбп", "qr"].includes(m)) sbpKop += amtKop;
			else if (["deposit", "депозит", "advance", "аванс"].includes(m)) depositKop += amtKop;
			else cardKop += amtKop;
		}
		return {
			cashRub: kopecksToRubles(cashKop),
			cardRub: kopecksToRubles(cardKop),
			sbpRub: kopecksToRubles(sbpKop),
			depositRub: kopecksToRubles(depositKop),
		};
	}, [todayPayments]);

	const appointmentBilledRub = useMemo(() => {
		const sumKop = completed.reduce(
			(sum: number, app: ShiftCompletedAppointment) => sum + parseShiftAppointmentAmountKopecks(app),
			0,
		);
		return kopecksToRubles(sumKop);
	}, [completed]);
	const plannedRevenueRub = useMemo(() => {
		const sumKop = todayAppointments.reduce(
			(sum: number, app: ShiftCompletedAppointment) => sum + parseShiftAppointmentAmountKopecks(app),
			0,
		);
		return kopecksToRubles(sumKop);
	}, [todayAppointments]);
	const totalRevenueRub = useMemo(() => Math.max(0, directPaymentsRub > 0 ? directPaymentsRub : appointmentBilledRub), [directPaymentsRub, appointmentBilledRub]);
	const estimatedDoctorPayoutRub = useMemo(() => {
		if (doctorCommissionPct === null || doctorCommissionPct === undefined || doctorCommissionPct <= 0) {
			return 0;
		}
		const totalKop = rublesToKopecks(totalRevenueRub);
		const basisPoints = basisPointsFromPercent(doctorCommissionPct);
		return kopecksToRubles(percentageOfKopecks(totalKop, basisPoints));
	}, [totalRevenueRub, doctorCommissionPct]);
	const shiftCompletedServices = useMemo(() => buildShiftCompletedServices({ todayAppointments, patientsById, currentPatient, shiftActiveDoctorId, todayIso, staffById }), [todayAppointments, patientsById, currentPatient, shiftActiveDoctorId, todayIso, staffById]);
	const totalLabCostRub = useMemo(() => {
		const sumKop = shiftCompletedServices.reduce((sum, item) => sum + item.labCostKop, 0);
		return kopecksToRubles(sumKop);
	}, [shiftCompletedServices]);
	const totalMaterialCostRub = useMemo(() => {
		const sumKop = shiftCompletedServices.reduce((sum, item) => sum + item.materialCostKop, 0);
		return kopecksToRubles(sumKop);
	}, [shiftCompletedServices]);
	const netRevenueAfterDeductionsRub = useMemo(() => Math.max(0, totalRevenueRub - totalLabCostRub - totalMaterialCostRub), [totalRevenueRub, totalLabCostRub, totalMaterialCostRub]);

	return {
		totalRevenueRub, plannedRevenueRub, doctorCommissionPct, estimatedDoctorPayoutRub,
		directPaymentsRub, appointmentBilledRub, shiftCompletedServices, totalLabCostRub,
		totalMaterialCostRub, netRevenueAfterDeductionsRub, cashBreakdown,
	};
}
