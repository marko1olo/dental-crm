import { normalizeDateOnlyString } from "@dental/shared";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";

const YMD_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function localCalendarDateString(
	date: Date = new Date(),
	timeZone?: string | null | undefined,
): string {
	return formatDateIsoInTimeZone(date, resolveClinicTimeZone(timeZone));
}

export function calendarDateOfInstant(
	value: unknown,
	timeZone?: string | null | undefined,
): string | null {
	if (typeof value !== "string" || !value) return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	if (YMD_ONLY_RE.test(trimmed)) {
		return normalizeDateOnlyString(trimmed);
	}
	const parsed = new Date(trimmed);
	return Number.isNaN(parsed.getTime()) ? null : localCalendarDateString(parsed, timeZone);
}

export const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export function formatClockTime(
	value: unknown,
	locale = "ru-RU",
	timeZone?: string | undefined,
): string {
	if (typeof value !== "string" || !value) return "";
	const parsed = new Date(value);
	if (Number.isNaN(parsed.getTime())) return "";
	const safeTz = resolveClinicTimeZone(timeZone);
	return new Intl.DateTimeFormat(locale, {
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		timeZone: safeTz,
	}).format(parsed);
}
