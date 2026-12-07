/**
 * packages/shared/src/intl/dateAndLocaleFormatters.ts
 *
 * Timezone-safe, locale-aware date/time formatting, week start resolution,
 * and RTL/LTR text direction helpers.
 */

import { resolveValidIanaTimeZone } from "../datetime/index.js";
import type { DateFormatStyle, TextDirection, TimeFormatStyle } from "./countryCompliancePacks.js";

const RTL_LANGUAGE_SUBTAGS: ReadonlySet<string> = new Set([
	"ar",
	"he",
	"iw",
	"fa",
	"ur",
	"ps",
	"sd",
	"ug",
	"yi",
]);

const SUNDAY_FIRST_REGIONS: ReadonlySet<string> = new Set([
	"US",
	"CA",
	"IL",
	"JP",
	"SA",
	"BR",
	"MX",
	"KR",
	"TW",
	"PH",
]);

const SATURDAY_FIRST_REGIONS: ReadonlySet<string> = new Set([
	"EG",
	"IQ",
	"JO",
	"KW",
	"LY",
	"OM",
	"QA",
	"SD",
	"SY",
	"YE",
	"BH",
	"AF",
	"IR",
]);

function extractPrimaryLanguage(locale: string): string {
	const normalized = locale.trim().toLowerCase().replace(/_/g, "-");
	const firstPart = normalized.split("-")[0] ?? "";
	return firstPart;
}

function extractRegionSubtag(locale: string): string | null {
	const normalized = locale.trim().replace(/_/g, "-");
	const parts = normalized.split("-");
	for (let i = 1; i < parts.length; i += 1) {
		const part = parts[i];
		if (part && /^[A-Za-z]{2}$/.test(part)) {
			return part.toUpperCase();
		}
	}
	return null;
}

export function isRtlLocale(locale: string | null | undefined): boolean {
	if (!locale) return false;
	const lang = extractPrimaryLanguage(locale);
	return RTL_LANGUAGE_SUBTAGS.has(lang);
}

export function getLocaleDirection(locale: string | null | undefined): TextDirection {
	return isRtlLocale(locale) ? "rtl" : "ltr";
}

/**
 * Returns week start day (0 = Sunday, 1 = Monday, 6 = Saturday) for a BCP-47 locale,
 * preferring Intl.Locale.getWeekInfo() when available in runtime.
 */
export function getLocaleWeekStartDay(locale: string = "ru-RU"): 0 | 1 | 6 {
	const trimmed = locale.trim() || "ru-RU";
	try {
		const loc = new Intl.Locale(trimmed);
		if ("getWeekInfo" in loc && typeof loc.getWeekInfo === "function") {
			const info = loc.getWeekInfo();
			if (info && typeof info === "object" && "firstDay" in info) {
				const firstDay = info.firstDay;
				if (firstDay === 7) return 0;
				if (firstDay === 6) return 6;
				if (firstDay === 1) return 1;
			}
		}
	} catch (err: unknown) {
		console.warn(
			`[intl/dateAndLocaleFormatters] Invalid locale "${trimmed}" in getLocaleWeekStartDay:`,
			err instanceof Error ? err.message : String(err),
		);
	}

	const region = extractRegionSubtag(trimmed);
	if (region && SATURDAY_FIRST_REGIONS.has(region)) return 6;
	if (region && SUNDAY_FIRST_REGIONS.has(region)) return 0;
	return 1;
}

function parseDateInstant(input: Date | string | number | null | undefined): Date | null {
	if (input === null || input === undefined || input === "") return null;
	if (input instanceof Date) {
		return Number.isNaN(input.getTime()) ? null : input;
	}
	if (typeof input === "number") {
		if (!Number.isFinite(input)) return null;
		const d = new Date(input);
		return Number.isNaN(d.getTime()) ? null : d;
	}
	const trimmed = input.trim();
	if (!trimmed) return null;
	// Avoid UTC midnight date-only shift when an exact YYYY-MM-DD calendar date is passed
	const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (dateOnly) {
		const y = Number(dateOnly[1]);
		const m = Number(dateOnly[2]);
		const day = Number(dateOnly[3]);
		const utcNoon = new Date(Date.UTC(y, m - 1, day, 12, 0, 0));
		return Number.isNaN(utcNoon.getTime()) ? null : utcNoon;
	}
	const parsed = new Date(trimmed);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function extractTimeZoneWallParts(
	date: Date,
	timeZone: string,
): {
	readonly year: string;
	readonly month: string;
	readonly day: string;
	readonly hour24: string;
	readonly minute: string;
} {
	const dtf = new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
	const parts = dtf.formatToParts(date);
	const byType = new Map<string, string>();
	for (const part of parts) {
		if (part.type !== "literal") {
			byType.set(part.type, part.value);
		}
	}
	const rawHour = byType.get("hour") ?? "00";
	const hour24 = rawHour === "24" ? "00" : rawHour.padStart(2, "0");
	return {
		year: (byType.get("year") ?? "1970").padStart(4, "0"),
		month: (byType.get("month") ?? "01").padStart(2, "0"),
		day: (byType.get("day") ?? "01").padStart(2, "0"),
		hour24,
		minute: (byType.get("minute") ?? "00").padStart(2, "0"),
	};
}

export interface FormatClinicDateOptions {
	readonly locale?: string | undefined;
	readonly timeZone?: string | null | undefined;
	readonly dateFormatStyle?: DateFormatStyle | undefined;
	readonly fallback?: string | undefined;
}

export interface FormatClinicTimeOptions {
	readonly locale?: string | undefined;
	readonly timeZone?: string | null | undefined;
	readonly timeFormatStyle?: TimeFormatStyle | undefined;
	readonly fallback?: string | undefined;
}

export interface FormatClinicDateTimeOptions
	extends FormatClinicDateOptions,
		FormatClinicTimeOptions {
	readonly separator?: string | undefined;
}

/**
 * Formats a calendar date in the clinic's IANA timeZone without UTC midnight day-shift.
 */
export function formatClinicDate(
	value: Date | string | number | null | undefined,
	options?: FormatClinicDateOptions,
): string {
	const fallback = options?.fallback ?? "—";
	const instant = parseDateInstant(value);
	if (!instant) return fallback;

	const tz = resolveValidIanaTimeZone(options?.timeZone, "UTC");
	const parts = extractTimeZoneWallParts(instant, tz);
	const style = options?.dateFormatStyle;

	if (style === "dmy_dot") return `${parts.day}.${parts.month}.${parts.year}`;
	if (style === "dmy_slash") return `${parts.day}/${parts.month}/${parts.year}`;
	if (style === "mdy_slash") return `${parts.month}/${parts.day}/${parts.year}`;
	if (style === "ymd_iso") return `${parts.year}-${parts.month}-${parts.day}`;

	const locale = options?.locale?.trim() || "ru-RU";
	try {
		return new Intl.DateTimeFormat(locale, {
			timeZone: tz,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(instant);
	} catch (err: unknown) {
		console.warn(
			`[intl/dateAndLocaleFormatters] Invalid locale "${locale}" in formatClinicDate:`,
			err instanceof Error ? err.message : String(err),
		);
		return `${parts.day}.${parts.month}.${parts.year}`;
	}
}

/**
 * Formats wall-clock time in the clinic's IANA timeZone respecting 24h vs 12h AM/PM style.
 */
export function formatClinicTime(
	value: Date | string | number | null | undefined,
	options?: FormatClinicTimeOptions,
): string {
	const fallback = options?.fallback ?? "—";
	const instant = parseDateInstant(value);
	if (!instant) return fallback;

	const tz = resolveValidIanaTimeZone(options?.timeZone, "UTC");
	const locale = options?.locale?.trim() || "ru-RU";
	const hour12 =
		options?.timeFormatStyle === "12h"
			? true
			: options?.timeFormatStyle === "24h"
				? false
				: undefined;

	try {
		return new Intl.DateTimeFormat(locale, {
			timeZone: tz,
			hour: "2-digit",
			minute: "2-digit",
			...(hour12 !== undefined ? { hour12 } : {}),
		}).format(instant);
	} catch (err: unknown) {
		console.warn(
			`[intl/dateAndLocaleFormatters] Invalid locale "${locale}" in formatClinicTime:`,
			err instanceof Error ? err.message : String(err),
		);
		const parts = extractTimeZoneWallParts(instant, tz);
		return `${parts.hour24}:${parts.minute}`;
	}
}

/**
 * Formats date and time together in the clinic's IANA timeZone and active styles.
 */
export function formatClinicDateTime(
	value: Date | string | number | null | undefined,
	options?: FormatClinicDateTimeOptions,
): string {
	const fallback = options?.fallback ?? "—";
	const instant = parseDateInstant(value);
	if (!instant) return fallback;

	const datePart = formatClinicDate(instant, options);
	const timePart = formatClinicTime(instant, options);
	const sep = options?.separator ?? " ";
	return `${datePart}${sep}${timePart}`;
}
