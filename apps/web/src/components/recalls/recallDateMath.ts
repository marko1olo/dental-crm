import {
	addCalendarMonthsInClinicTz,
	addCalendarMonthsYmd,
	formatDateKeyInTimeZone,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	normalizeDateOnlyString,
	resolveClinicTimeZone,
	shiftCalendarDay,
} from "@dental/shared";
import type { RecallUrgencyStatus } from "./recallCycleTypes";

export * from "./recallImplantMilestones";
export * from "./recallHumanBadge";

const YMD_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

function hasExplicitTimezone(clinicTimezone?: string | null | undefined): boolean {
	return typeof clinicTimezone === "string" && clinicTimezone.trim().length > 0;
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function pad4(n: number): string {
	return String(n).padStart(4, "0");
}

/**
 * Resolves a calendar YYYY-MM-DD key without host OS timezone drift when `clinicTimezone` is supplied.
 * Pure YYYY-MM-DD strings stay pinned to their calendar date (returning null for impossible dates like 2026-02-30).
 */
export function toRecallCalendarYmd(
	input: Date | string,
	clinicTimezone?: string | null | undefined,
): string | null {
	if (typeof input === "string") {
		const trimmed = input.trim();
		if (!trimmed) return null;
		if (YMD_ONLY_RE.test(trimmed)) {
			return normalizeDateOnlyString(trimmed);
		}
	}
	const parsed = typeof input === "string" ? new Date(input) : new Date(input.getTime());
	if (Number.isNaN(parsed.getTime())) return null;
	if (hasExplicitTimezone(clinicTimezone)) {
		return formatDateKeyInTimeZone(parsed, resolveClinicTimeZone(clinicTimezone));
	}
	return formatDateKeyInTimeZone(parsed);
}

function addCalendarDaysSafe(
	fromDate: Date | string,
	days: number,
	clinicTimezone?: string | null | undefined,
): Date {
	if (!Number.isFinite(days)) return new Date();
	const wholeDays = Math.trunc(days);
	const explicitTz = hasExplicitTimezone(clinicTimezone);

	if (typeof fromDate === "string") {
		const trimmed = fromDate.trim();
		if (YMD_ONLY_RE.test(trimmed)) {
			const normalizedYmd = normalizeDateOnlyString(trimmed);
			if (!normalizedYmd) return new Date();
			const targetYmd = shiftCalendarDay(normalizedYmd, wholeDays);
			if (explicitTz) {
				return getClinicDayBoundsUtc(targetYmd, resolveClinicTimeZone(clinicTimezone)).startUtc;
			}
			const [ty, tm, td] = targetYmd.split("-").map(Number);
			return new Date(ty ?? 0, (tm ?? 1) - 1, td ?? 1);
		}
	}

	const parsed = typeof fromDate === "string" ? new Date(fromDate) : new Date(fromDate.getTime());
	if (Number.isNaN(parsed.getTime())) return new Date();

	if (explicitTz) {
		const tz = resolveClinicTimeZone(clinicTimezone);
		const wall = getClinicWallClockParts(parsed, tz);
		const baseYmd = `${pad4(wall.year)}-${pad2(wall.month)}-${pad2(wall.day)}`;
		const targetYmd = shiftCalendarDay(baseYmd, wholeDays);
		const { startUtc, endUtc } = getClinicDayBoundsUtc(targetYmd, tz);
		const wallOffsetMs =
			((wall.hour * 60 + wall.minute) * 60 + wall.second) * 1000 + parsed.getMilliseconds();
		return new Date(Math.min(startUtc.getTime() + wallOffsetMs, endUtc.getTime() - 1));
	}

	const baseYmd = formatDateKeyInTimeZone(parsed);
	const targetYmd = shiftCalendarDay(baseYmd, wholeDays);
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

export function addWeeksSafe(
	fromDate: Date | string,
	weeks: number,
	clinicTimezone?: string | null | undefined,
): Date {
	if (!Number.isFinite(weeks)) return new Date();
	return addCalendarDaysSafe(fromDate, Math.trunc(weeks) * 7, clinicTimezone);
}

export function addDaysSafe(
	fromDate: Date | string,
	days: number,
	clinicTimezone?: string | null | undefined,
): Date {
	return addCalendarDaysSafe(fromDate, days, clinicTimezone);
}

export function formatIsoDateOnly(
	date: Date,
	clinicTimezone?: string | null | undefined,
): string {
	return formatDateKeyInTimeZone(date, clinicTimezone);
}

function ymdToUtcDayMs(ymd: string): number {
	const [y = 0, m = 1, d = 1] = ymd.split("-").map(Number);
	return Date.UTC(y, m - 1, d);
}

export function calculateDaysOverdue(
	dueDate: Date | string,
	referenceDate: Date | string = new Date(),
	clinicTimezone?: string | null | undefined,
): number {
	const dueYmd = toRecallCalendarYmd(dueDate, clinicTimezone);
	const refYmd = toRecallCalendarYmd(referenceDate, clinicTimezone);
	if (!dueYmd || !refYmd) return 0;
	return Math.floor((ymdToUtcDayMs(refYmd) - ymdToUtcDayMs(dueYmd)) / MS_PER_DAY);
}

export function resolveUrgencyStatus(
	dueDate: Date | string,
	referenceDate: Date | string = new Date(),
	isCompleted = false,
	clinicTimezone?: string | null | undefined,
): RecallUrgencyStatus {
	if (isCompleted) return "completed";
	const days = calculateDaysOverdue(dueDate, referenceDate, clinicTimezone);
	if (days < 0) return "upcoming";
	if (days <= 29) return "due_now";
	if (days <= 89) return "overdue_30";
	return "overdue_90";
}

export function postponeDueDateByDays(
	fromDate: Date | string,
	days: number,
	clinicTimezone?: string | null | undefined,
): Date {
	return addDaysSafe(fromDate, days, clinicTimezone);
}

export function postponeDueDateByWeeks(
	fromDate: Date | string,
	weeks: number,
	clinicTimezone?: string | null | undefined,
): Date {
	return addWeeksSafe(fromDate, weeks, clinicTimezone);
}

export function postponeDueDateByMonths(
	fromDate: Date | string,
	months: number,
	clinicTimezone?: string | null,
): Date {
	return addCalendarMonthsSafe(fromDate, months, clinicTimezone);
}
