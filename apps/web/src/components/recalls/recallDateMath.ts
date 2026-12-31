import {
	addCalendarMonthsInClinicTz,
	addCalendarMonthsYmd,
	formatDateKeyInTimeZone,
	getClinicDayBoundsUtc,
	normalizeDateOnlyString,
	resolveClinicTimeZone,
} from "@dental/shared";
import type { RecallUrgencyStatus } from "./recallCycleTypes";

export * from "./recallImplantMilestones";
export * from "./recallHumanBadge";

const YMD_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function addCalendarMonthsSafe(
	fromDate: Date | string,
	months: number,
	clinicTimezone?: string | null,
): Date {
	if (!Number.isFinite(months)) return new Date();
	const wholeMonths = Math.trunc(months);
	const hasExplicitTz = typeof clinicTimezone === "string" && clinicTimezone.trim().length > 0;

	if (typeof fromDate === "string") {
		const trimmed = fromDate.trim();
		if (YMD_ONLY_RE.test(trimmed)) {
			const normalizedYmd = normalizeDateOnlyString(trimmed);
			if (!normalizedYmd) return new Date();
			const targetYmd = addCalendarMonthsYmd(normalizedYmd, wholeMonths);
			if (hasExplicitTz) {
				return getClinicDayBoundsUtc(targetYmd, resolveClinicTimeZone(clinicTimezone)).startUtc;
			}
			const [ty, tm, td] = targetYmd.split("-").map(Number);
			return new Date(ty ?? 0, (tm ?? 1) - 1, td ?? 1);
		}
	}

	const parsed = typeof fromDate === "string" ? new Date(fromDate) : new Date(fromDate.getTime());
	if (Number.isNaN(parsed.getTime())) return new Date();

	if (hasExplicitTz) {
		return addCalendarMonthsInClinicTz(parsed, wholeMonths, resolveClinicTimeZone(clinicTimezone));
	}

	const baseYmd = formatDateKeyInTimeZone(parsed);
	const targetYmd = addCalendarMonthsYmd(baseYmd, wholeMonths);
	const [ty, tm, td] = targetYmd.split("-").map(Number);
	return new Date(
		ty ?? 0,
		(tm ?? 1) - 1,
		td ?? 1,
		parsed.getHours(),
		parsed.getMinutes(),
		parsed.getSeconds(),
		parsed.getMilliseconds(),
	);
}

export function addWeeksSafe(fromDate: Date | string, weeks: number): Date {
	const parsed = typeof fromDate === "string" ? new Date(fromDate) : new Date(fromDate.getTime());
	if (Number.isNaN(parsed.getTime())) return new Date();
	parsed.setDate(parsed.getDate() + weeks * 7);
	return parsed;
}

export function addDaysSafe(fromDate: Date | string, days: number): Date {
	const parsed = typeof fromDate === "string" ? new Date(fromDate) : new Date(fromDate.getTime());
	if (Number.isNaN(parsed.getTime())) return new Date();
	parsed.setDate(parsed.getDate() + days);
	return parsed;
}

export function formatIsoDateOnly(date: Date, clinicTimezone?: string | null): string {
	return formatDateKeyInTimeZone(date, clinicTimezone);
}

export function calculateDaysOverdue(dueDate: Date | string, referenceDate: Date | string = new Date()): number {
	const due = typeof dueDate === "string" ? new Date(dueDate) : dueDate;
	const ref = typeof referenceDate === "string" ? new Date(referenceDate) : referenceDate;
	const dueUtc = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
	const refUtc = Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate());
	return Math.floor((refUtc - dueUtc) / (1000 * 60 * 60 * 24));
}

export function resolveUrgencyStatus(dueDate: Date | string, referenceDate: Date | string = new Date(), isCompleted = false): RecallUrgencyStatus {
	if (isCompleted) return "completed";
	const days = calculateDaysOverdue(dueDate, referenceDate);
	if (days < 0) return "upcoming";
	if (days <= 29) return "due_now";
	if (days <= 89) return "overdue_30";
	return "overdue_90";
}

export function postponeDueDateByDays(fromDate: Date | string, days: number): Date {
	return addDaysSafe(fromDate, days);
}

export function postponeDueDateByWeeks(fromDate: Date | string, weeks: number): Date {
	return addWeeksSafe(fromDate, weeks);
}

export function postponeDueDateByMonths(
	fromDate: Date | string,
	months: number,
	clinicTimezone?: string | null,
): Date {
	return addCalendarMonthsSafe(fromDate, months, clinicTimezone);
}
