import {
	addCalendarMonthsYmd,
	formatDateKeyInTimeZone,
	normalizeDateOnlyString,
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

const YMD_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function toClinicYmd(input: Date | string, clinicTimezone: string): string | null {
	if (typeof input === "string") {
		const trimmed = input.trim();
		if (YMD_ONLY_RE.test(trimmed)) {
			return normalizeDateOnlyString(trimmed);
		}
	}
	const parsed = typeof input === "string" ? new Date(input) : new Date(input.getTime());
	if (Number.isNaN(parsed.getTime())) return null;
	return formatDateKeyInTimeZone(parsed, clinicTimezone);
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
	const dueYmd = toClinicYmd(dueDateStr, tz);
	const refYmd = toClinicYmd(referenceDate, tz);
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
}): {
	readonly dueDate: Date;
	readonly formattedDueDate: string;
	readonly daysOverdue: number;
	readonly urgencyStatus: RecallUrgencyStatus;
	readonly intervalDescription: string;
	readonly intervalMonths: number;
} {
	const refDate = params.referenceDate ?? new Date();
	const cycleDef = RECALL_CYCLE_CATALOG[params.cycleType];
	const rawCustom = params.customIntervalValue ?? params.customIntervalMonths;
	let dueDate: Date;
	let intervalDescription: string;
	let intervalMonths: number;

	if (params.cycleType === "orthodontic_braces") {
		const weeks = rawCustom && rawCustom > 0 ? rawCustom : 4;
		dueDate = addWeeksSafe(params.lastVisitDate, weeks);
		intervalDescription = `${weeks} нед.`;
		intervalMonths = Math.max(1, Math.round((weeks * 7) / 30));
	} else if (params.cycleType === "orthodontic_aligners") {
		const weeks = rawCustom && rawCustom > 0 ? rawCustom : 6;
		dueDate = addWeeksSafe(params.lastVisitDate, weeks);
		intervalDescription = `${weeks} нед.`;
		intervalMonths = Math.max(1, Math.round((weeks * 7) / 30));
	} else if (params.cycleType === "implant_monitoring" && params.implantSurgeryDate) {
		const implantCalc = calculateImplantRecallMilestones(params.implantSurgeryDate, refDate);
		dueDate = implantCalc.nextDueDate;
		intervalDescription = `${implantCalc.nextMilestoneMonth} мес. с операции`;
		intervalMonths = implantCalc.nextMilestoneMonth;
	} else {
		const months = rawCustom && rawCustom > 0 ? rawCustom : (cycleDef?.defaultIntervalMonths ?? cycleDef?.defaultIntervalValue ?? 6);
		dueDate = addCalendarMonthsSafe(params.lastVisitDate, months);
		intervalDescription = `${months} мес.`;
		intervalMonths = months;
	}

	return {
		dueDate,
		formattedDueDate: formatIsoDateOnly(dueDate),
		daysOverdue: calculateDaysOverdue(dueDate, refDate),
		urgencyStatus: resolveUrgencyStatus(dueDate, refDate, params.isCompleted),
		intervalDescription,
		intervalMonths,
	};
}
