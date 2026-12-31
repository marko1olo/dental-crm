import {
	addCalendarMonthsYmd,
	resolveClinicTimeZone,
} from "@dental/shared";
import type { RecallCycleType, RecallPeriodFilter, RecallUrgencyStatus } from "./recallCycleTypes";
import { RECALL_CYCLE_CATALOG } from "./recallsCatalogData";
import {
	addCalendarMonthsSafe,
	addWeeksSafe,
	calculateDaysOverdue,
	calculateImplantRecallMilestones,
	formatIsoDateOnly,
	resolveUrgencyStatus,
	toRecallCalendarYmd,
} from "./recallDateMath";

export * from "./recallCycleSuggestion";

export function isPatientEligibleForRecall(candidate: {
	readonly isArchived?: boolean | undefined;
	readonly isDeceased?: boolean | undefined;
	readonly patientStatus?: string | undefined;
}): boolean {
	if (candidate.isArchived === true || candidate.isDeceased === true) return false;
	if (candidate.patientStatus === "archived" || candidate.patientStatus === "deceased" || candidate.patientStatus === "inactive") {
		return false;
	}
	return true;
}

function ymdToUtcDayMs(ymd: string): number {
	const [y = 0, m = 1, d = 1] = ymd.split("-").map(Number);
	return Date.UTC(y, m - 1, d);
}

export function isDateInPeriod(
	dueDateStr: string,
	period: RecallPeriodFilter,
	referenceDate: Date | string = new Date(),
	clinicTimezone?: string | null,
): boolean {
	if (period === "all") return true;
	const tz = resolveClinicTimeZone(clinicTimezone);
	const dueYmd = toRecallCalendarYmd(dueDateStr, tz);
	const refYmd = toRecallCalendarYmd(referenceDate, tz);
	if (!dueYmd || !refYmd) return true;
	const diffDays = Math.floor((ymdToUtcDayMs(refYmd) - ymdToUtcDayMs(dueYmd)) / 86_400_000);

	if (period === "overdue") return diffDays > 0;
	if (period === "this_month") return dueYmd.slice(0, 7) === refYmd.slice(0, 7);
	if (period === "next_month") {
		const nextMonthYmd = addCalendarMonthsYmd(`${refYmd.slice(0, 7)}-01`, 1);
		return dueYmd.slice(0, 7) === nextMonthYmd.slice(0, 7);
	}
	if (period === "next_30_days") return diffDays <= 0 && diffDays >= -30;
	return true;
}

export function calculateRecallProfile(params: {
	readonly lastVisitDate: Date | string;
	readonly cycleType: RecallCycleType;
	readonly customIntervalValue?: number | undefined;
	readonly customIntervalMonths?: number | undefined;
	readonly referenceDate?: (Date | string) | undefined;
	readonly isCompleted?: boolean | undefined;
	readonly implantSurgeryDate?: (Date | string) | undefined;
	readonly clinicTimezone?: string | null | undefined;
}): {
	readonly dueDate: Date;
	readonly formattedDueDate: string;
	readonly daysOverdue: number;
	readonly urgencyStatus: RecallUrgencyStatus;
	readonly intervalDescription: string;
	readonly intervalMonths: number;
} {
	const tz = params.clinicTimezone;
	const refDate = params.referenceDate ?? new Date();
	const cycleDef = RECALL_CYCLE_CATALOG[params.cycleType];
	const rawCustom = params.customIntervalValue ?? params.customIntervalMonths;
	let dueDate: Date;
	let intervalDescription: string;
	let intervalMonths: number;

	if (params.cycleType === "orthodontic_braces") {
		const weeks = rawCustom && rawCustom > 0 ? rawCustom : 4;
		dueDate = addWeeksSafe(params.lastVisitDate, weeks, tz);
		intervalDescription = `${weeks} нед.`;
		intervalMonths = Math.max(1, Math.round((weeks * 7) / 30));
	} else if (params.cycleType === "orthodontic_aligners") {
		const weeks = rawCustom && rawCustom > 0 ? rawCustom : 6;
		dueDate = addWeeksSafe(params.lastVisitDate, weeks, tz);
		intervalDescription = `${weeks} нед.`;
		intervalMonths = Math.max(1, Math.round((weeks * 7) / 30));
	} else if (params.cycleType === "implant_monitoring" && params.implantSurgeryDate) {
		const implantCalc = calculateImplantRecallMilestones(params.implantSurgeryDate, refDate, tz);
		dueDate = implantCalc.nextDueDate;
		intervalDescription = `${implantCalc.nextMilestoneMonth} мес. с операции`;
		intervalMonths = implantCalc.nextMilestoneMonth;
	} else {
		const months = rawCustom && rawCustom > 0 ? rawCustom : (cycleDef?.defaultIntervalMonths ?? cycleDef?.defaultIntervalValue ?? 6);
		dueDate = addCalendarMonthsSafe(params.lastVisitDate, months, tz);
		intervalDescription = `${months} мес.`;
		intervalMonths = months;
	}

	return {
		dueDate,
		formattedDueDate: formatIsoDateOnly(dueDate, tz),
		daysOverdue: calculateDaysOverdue(dueDate, refDate, tz),
		urgencyStatus: resolveUrgencyStatus(dueDate, refDate, params.isCompleted, tz),
		intervalDescription,
		intervalMonths,
	};
}
