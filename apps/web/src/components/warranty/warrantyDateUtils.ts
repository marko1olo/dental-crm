/**
 * CLINICAL DENTAL WARRANTY ENGINE — DATE UTILITIES
 * Mandate 8b: strict file length budget <= 120 lines.
 */

import { normalizeDateOnlyString } from "@dental/shared";
import {
	addCalendarMonthsInClinicTz,
	addCalendarMonthsYmd,
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";

const YMD_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Безопасное добавление месяцев к дате с учетом переходов через год, високосных лет и часового пояса клиники
 */
export function addMonthsToDate(
	baseDateInput: string | Date,
	months: number,
	clinicTimezone?: string | null,
): string {
	const tz = resolveClinicTimeZone(clinicTimezone);
	if (!Number.isFinite(months)) {
		return getClinicTodayYmd(tz);
	}
	const wholeMonths = Math.trunc(months);

	if (typeof baseDateInput === "string") {
		const trimmed = baseDateInput.trim();
		if (YMD_ONLY_RE.test(trimmed)) {
			const normalizedYmd = normalizeDateOnlyString(trimmed);
			if (!normalizedYmd) {
				return getClinicTodayYmd(tz);
			}
			return addCalendarMonthsYmd(normalizedYmd, wholeMonths);
		}
	}

	const base =
		typeof baseDateInput === "string"
			? new Date(baseDateInput)
			: new Date(baseDateInput.getTime());
	if (Number.isNaN(base.getTime())) {
		return getClinicTodayYmd(tz);
	}

	const shifted = addCalendarMonthsInClinicTz(base, wholeMonths, tz);
	return getClinicTodayYmd(tz, shifted);
}

/**
 * Форматирование ISO даты в русский текстовый формат (22 августа 2026 г.)
 */
export function formatRussianDate(isoDateString: string): string {
	if (!isoDateString) return "—";
	const parts = isoDateString.split("-");
	if (parts.length !== 3) return isoDateString;

	const year = parts[0];
	const monthNum = parseInt(parts[1] ?? "1", 10);
	const day = parseInt(parts[2] ?? "1", 10);

	const monthsGenitive = [
		"января", "февраля", "марта", "апреля", "мая", "июня",
		"июля", "августа", "сентября", "октября", "ноября", "декабря",
	];

	const monthName = monthsGenitive[monthNum - 1] ?? "";
	return `${day} ${monthName} ${year} г.`;
}

/**
 * Форматирование даты в краткий вид DD.MM.YYYY
 */
export function formatShortDate(isoDateString: string): string {
	if (!isoDateString) return "—";
	const parts = isoDateString.split("-");
	if (parts.length !== 3) return isoDateString;
	return `${parts[2]}.${parts[1]}.${parts[0]}`;
}
