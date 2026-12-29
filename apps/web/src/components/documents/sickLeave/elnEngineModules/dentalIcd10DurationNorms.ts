/**
 * STATUTORY SICK LEAVE DURATION NORMS, LIMITS & DATE CALCULATIONS
 * Conforming to Ministry of Health of the Russian Federation Order № 1089н
 *
 * Domain: Statutory Electronic Sick Leave (ЭЛН) & Medical Commission (ВК)
 */

import { formatDateRu as formatDateRuShared } from "@dental/shared";

export const SINGLE_DOCTOR_MAX_DAYS = 15;
export const FELDSHER_MAX_DAYS = 10;
export const DEFAULT_CLINIC_OGRN = "";
export const DEFAULT_CLINIC_NAME = "";
export const DEFAULT_CLINIC_ADDRESS = "";
export const DEFAULT_CLINIC_LICENCE = "";

const YMD_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseStrictUtcCalendarDay(dateStr: string): Date | null {
	if (!dateStr) return null;
	const trimmed = dateStr.trim();
	const match = YMD_DATE_RE.exec(trimmed);
	if (match) {
		const year = Number(match[1]);
		const month = Number(match[2]);
		const day = Number(match[3]);
		const utc = new Date(Date.UTC(year, month - 1, day));
		if (
			utc.getUTCFullYear() !== year ||
			utc.getUTCMonth() !== month - 1 ||
			utc.getUTCDate() !== day
		) {
			return null;
		}
		return utc;
	}
	const fallback = new Date(trimmed);
	if (Number.isNaN(fallback.getTime())) return null;
	return new Date(
		Date.UTC(
			fallback.getUTCFullYear(),
			fallback.getUTCMonth(),
			fallback.getUTCDate(),
		),
	);
}

/**
 * Calculates inclusive calendar days between two YYYY-MM-DD dates (inclusive of both start and end date)
 */
export function calculateDaysBetween(from: string, to: string): number {
	const dFrom = parseStrictUtcCalendarDay(from);
	const dTo = parseStrictUtcCalendarDay(to);
	if (!dFrom || !dTo) return 0;
	const diffMs = dTo.getTime() - dFrom.getTime();
	if (diffMs < 0) return 0;
	return Math.round(diffMs / 86_400_000) + 1;
}

/**
 * Formats YYYY-MM-DD to Russian DD.MM.YYYY via canonical @dental/shared SSOT
 */
export function formatDateRu(dateStr: string | null | undefined): string {
	if (!dateStr) return "";
	return formatDateRuShared(dateStr);
}

/**
 * Adds N calendar days to YYYY-MM-DD string using TZ-independent UTC calendar math
 */
export function addDays(dateStr: string, days: number): string {
	if (!dateStr) return "";
	const utc = parseStrictUtcCalendarDay(dateStr);
	if (!utc || !Number.isFinite(days)) return dateStr;
	utc.setUTCDate(utc.getUTCDate() + Math.trunc(days));
	const y = String(utc.getUTCFullYear()).padStart(4, "0");
	const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
	const day = String(utc.getUTCDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

/**
 * Calculates standard date sequence for sick leave
 */
export function calculateSickLeaveDates(startDate: string, durationDays: number) {
	const validDays = Math.max(1, Math.round(durationDays || 1));
	const dateFrom = startDate;
	const dateTo = addDays(startDate, validDays - 1);
	const workResumeDate = addDays(dateTo, 1);
	const nextAppointmentDate = dateTo;

	return {
		dateFrom,
		dateTo,
		totalDays: validDays,
		workResumeDate,
		nextAppointmentDate
	};
}
