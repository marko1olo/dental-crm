/**
 * formatters.ts — Canonical Dental Formatting Engine (Single Source of Truth).
 *
 * Consolidates all UI formatters across DENTE Dental CRM:
 * 1. Currency & Money (exact kopecks, ruble formatting, unknown label defense);
 * 2. Date & Time (GOST DD.MM.YYYY, Russian locales, ISO converters, calendar exports);
 * 3. Phone & Requisites (delegated to inputSanitation.ts SSOT).
 *
 * Fully compliant with Mandate 8b (exact kopeck money), Mandate 8c (density),
 * Mandate 8s (single source of truth), and 152-FZ.
 */

import {
	formatDateRu as formatDateRuShared,
	formatDateTimeRu as formatDateTimeRuShared,
	formatIsoDate as formatIsoDateShared,
	sha256Hex,
} from "@dental/shared";
import {
	formatCurrencyRu as formatCurrencyRuShared,
	formatRublesExactRu as formatRublesExactRuShared,
	kopecksToRubles as kopecksToRublesShared,
	rublesToKopecks as rublesToKopecksShared,
	safeParseKopecks,
} from "@dental/shared/money";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";

import {
	formatDateTime,
	formatShortDate,
	formatTime,
	isoDateLabel,
	minutesLabel,
} from "./dateTimeUtils.js";

// Re-export all phone and document input sanitizers from inputSanitation.ts
export * from "./inputSanitation.js";

// ============================================================================
// 1. CURRENCY & MONEY FORMATTING (МАНДАТ 8B: ТОЧНЫЕ РУБЛИ И КОПЕЙКИ)
// ============================================================================

export const moneyUnknownLabel = "не определено";

/**
 * Неразрывный пробел (U+00A0) для разрядов и знака рубля.
 */
export const RU_MONEY_NBSP = " ";

/**
 * Сумма для показа человеку в интерфейсе.
 *
 * Копейки печатаются, только если они есть, и всегда двумя знаками.
 * Круглые суммы не обрастают лишними «,00».
 *
 * Защита от дефекта подмены неизвестного нулём:
 * null, undefined, нечитаемая строка, пустая строка, NaN, Infinity -> "не определено".
 * Настоящий ноль (0) законно печатается как "0 ₽".
 *
 * Поддерживает числа и строки от драйвера PostgreSQL numeric.
 */
export function money(value: number | string | null | undefined): string {
	const amount =
		typeof value === "string"
			? value.trim() === ""
				? Number.NaN
				: Number(value)
			: value;

	if (typeof amount !== "number" || !Number.isFinite(amount) || Number.isNaN(amount)) {
		return moneyUnknownLabel;
	}

	const maxSafeRub = Math.floor(kopecksToRublesShared(Number.MAX_SAFE_INTEGER));
	const parsedKopecks = Math.abs(amount) <= maxSafeRub ? safeParseKopecks(amount) : null;
	const hasCents = parsedKopecks !== null ? parsedKopecks % 100 !== 0 : false;
	const fractionDigits = hasCents ? 2 : 0;
	const safeAmount = Object.is(amount, -0) || parsedKopecks === 0 ? 0 : amount;

	return `${safeAmount.toLocaleString("ru-RU", {
		minimumFractionDigits: fractionDigits,
		maximumFractionDigits: fractionDigits,
	})} ₽`;
}

/**
 * Алиас для money()
 */
export const formatCurrency = money;

/**
 * Форматирует рублевую сумму для отображения. Если значение отсутствует,
 * возвращает безопасный fallback (по умолчанию "0 ₽").
 */
export function formatRubles(
	value: number | string | null | undefined,
	fallback = "0 ₽",
): string {
	const formatted = money(value);
	return formatted === moneyUnknownLabel ? fallback : formatted;
}

/**
 * Форматирует сумму в рублях с копейками строго в стандарте валюты: 1 500,00 ₽.
 * Используется в финансовых актах, реестрах страховых и фискальных чеках.
 */
export const formatCurrencyRu = formatCurrencyRuShared;

/**
 * Форматирует сумму из целочисленных копеек в рубли: 150050 -> "1 500,50 ₽" (SSOT @dental/shared)
 * и в строку рублей с двумя знаками: 150050 -> "1500.50".
 */
export {
	formatKopecksRuSafe as formatKopecksRu,
	formatKopecksToRubles,
} from "@dental/shared/money";

/**
 * Преобразует сумму в рублях в строку с 2 десятичными знаками и знаком рубля: "1 500,50 ₽".
 */
export const formatRublesExactRu = formatRublesExactRuShared;

/**
 * Перевод рублей в целые копейки с защитой от погрешности IEEE-754.
 */
export function rublesToKopecks(rubles: number): number {
	return rublesToKopecksShared(rubles);
}

/**
 * Перевод копеек в число рублей с плавающей точкой (округление до 2 знаков).
 */
export function kopecksToRubles(kopecks: number): number {
	return kopecksToRublesShared(kopecks);
}

export const rubToKopecks = rublesToKopecks;
export const kopecksToRub = kopecksToRubles;

// ============================================================================
// 2. DATE & TIME FORMATTING (ГОСТ И КЛИНИЧЕСКИЙ РУССКИЙ ФОРМАТ)
// ============================================================================

/**
 * Форматирует дату в ГОСТ формат РФ: ДД.ММ.ГГГГ (например, "24.05.2026").
 * Принимает ISO-строку, Date или таймштамп.
 */
/**
 * Форматирует дату в ГОСТ формат РФ: ДД.ММ.ГГГГ (например, "24.05.2026").
 * Каноническая реализация в @dental/shared (Мандат 8s).
 */
export const formatDateRu = formatDateRuShared;
export const formatRussianDateGost = formatDateRuShared;
export const formatDateTimeRu = formatDateTimeRuShared;
export const formatIsoDate = formatIsoDateShared;

/**
 * Форматирует дату с названием месяца на русском языке: "24 мая 2026 г." или "понедельник, 24 мая 2026 г.".
 */
export function formatRussianDate(
	value: string | Date | number | null | undefined,
	options?: Intl.DateTimeFormatOptions,
): string {
	if (!value) return "—";
	const defaultOptions: Intl.DateTimeFormatOptions = {
		day: "numeric",
		month: "long",
		year: "numeric",
	};

	let dateObj: Date;
	if (typeof value === "string") {
		const trimmed = value.trim();
		const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
		if (match) {
			const y = Number(match[1]);
			const m = Number(match[2]);
			const d = Number(match[3]);
			dateObj = new Date(y, m - 1, d);
		} else {
			dateObj = new Date(trimmed);
		}
	} else if (value instanceof Date) {
		dateObj = value;
	} else {
		dateObj = new Date(value);
	}

	if (Number.isNaN(dateObj.getTime())) {
		return typeof value === "string" ? value : "—";
	}

	try {
		return dateObj.toLocaleDateString("ru-RU", options ?? defaultOptions);
	} catch {
		return formatRussianDateGost(dateObj);
	}
}

/**
 * Преобразует объект Date в строку формата «ГГГГ-ММ-ДД».
 * При переданном IANA `timeZone` форматирует строго в поясе клиники;
 * без `timeZone` сохраняет календарные поля переданного `Date` (для `new Date(y, m, d)`).
 */
export function localDateString(
	date: Date = new Date(),
	timeZone?: string | null,
): string {
	const candidateTz = timeZone?.trim();
	if (candidateTz && isValidIanaTimeZone(candidateTz)) {
		return formatDateIsoInTimeZone(date, candidateTz);
	}
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

/**
 * Форматирует дату и время в стандартный вид: ДД.ММ.ГГГГ ЧЧ:ММ (например, "24.05.2026 14:30").
 */
export function formatRussianDateTime(
	value: string | Date | number | null | undefined,
	timeZone: string | null = DEFAULT_CLINIC_TIMEZONE,
): string {
	if (!value) return "—";
	const d = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(d.getTime())) return "—";

	const candidateTz = timeZone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;

	try {
		const parts = new Intl.DateTimeFormat("ru-RU", {
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			timeZone: resolvedTz,
		}).formatToParts(d);

		const day = parts.find((p) => p.type === "day")?.value ?? "01";
		const month = parts.find((p) => p.type === "month")?.value ?? "01";
		const year =
			parts.find((p) => p.type === "year")?.value ??
			String(getClinicWallClockParts(d, DEFAULT_CLINIC_TIMEZONE).year);
		const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
		const minute = parts.find((p) => p.type === "minute")?.value ?? "00";

		return `${day}.${month}.${year} ${hour}:${minute}`;
	} catch {
		const fallbackParts = getClinicWallClockParts(d, DEFAULT_CLINIC_TIMEZONE);
		const day = String(fallbackParts.day).padStart(2, "0");
		const month = String(fallbackParts.month).padStart(2, "0");
		const year = fallbackParts.year;
		const hour = String(fallbackParts.hour).padStart(2, "0");
		const min = String(fallbackParts.minute).padStart(2, "0");
		return `${day}.${month}.${year} ${hour}:${min}`;
	}
}

/**
 * Форматирует дату рождения с опциональным расчетом возраста: "15.04.1988 (38 лет)".
 */
export function formatBirthDate(
	value: string | null | undefined,
	includeAge = false,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): string {
	if (!value) return "—";
	const dateGost = formatRussianDateGost(value);
	if (dateGost === "—" || !includeAge) return dateGost;

	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;

	let birthYear: number;
	let birthMonth: number;
	let birthDay: number;
	const trimmed = value.trim();
	const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	const ruDateOnly = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(trimmed);
	if (isoDateOnly) {
		birthYear = Number(isoDateOnly[1]);
		birthMonth = Number(isoDateOnly[2]);
		birthDay = Number(isoDateOnly[3]);
	} else if (ruDateOnly) {
		birthYear = Number(ruDateOnly[3]);
		birthMonth = Number(ruDateOnly[2]);
		birthDay = Number(ruDateOnly[1]);
	} else {
		const d = new Date(trimmed);
		if (Number.isNaN(d.getTime())) return dateGost;
		const birthParts = getClinicWallClockParts(d, resolvedTz);
		birthYear = birthParts.year;
		birthMonth = birthParts.month;
		birthDay = birthParts.day;
	}

	const nowParts = getClinicWallClockParts(referenceDate ?? new Date(), resolvedTz);
	let age = nowParts.year - birthYear;
	const m = nowParts.month - birthMonth;
	if (m < 0 || (m === 0 && nowParts.day < birthDay)) {
		age--;
	}

	if (age < 0 || age > 130) return dateGost;

	const ageWord = declineAgeRussian(age);
	return `${dateGost} (${age} ${ageWord})`;
}

function declineAgeRussian(age: number): string {
	const lastDigit = age % 10;
	const lastTwo = age % 100;
	if (lastTwo >= 11 && lastTwo <= 19) return "лет";
	if (lastDigit === 1) return "год";
	if (lastDigit >= 2 && lastDigit <= 4) return "года";
	return "лет";
}

/**
 * Форматирует дату в компактный формат ISO UTC для iCalendar (.ics).
 * Пример: "20260524T143000Z"
 */
export function formatIcsDate(date: string | Date): string {
	const d = date instanceof Date ? date : new Date(date);
	if (Number.isNaN(d.getTime())) {
		return new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
	}
	return `${d.toISOString().replace(/[-:]/g, "").split(".")[0]}Z`;
}

function resolveIcsUidDomain(domainOrOrigin?: string | null): string {
	const rawCandidate =
		(domainOrOrigin ?? "").trim() ||
		(typeof globalThis !== "undefined" &&
		"location" in globalThis &&
		globalThis.location &&
		typeof globalThis.location.hostname === "string"
			? globalThis.location.hostname
			: "");
	let host = rawCandidate.trim().toLowerCase();
	if (host.includes("://")) {
		if (typeof URL.canParse === "function") {
			if (URL.canParse(host)) {
				const parsed = new URL(host);
				host =
					parsed.protocol === "http:" || parsed.protocol === "https:"
						? parsed.hostname.toLowerCase()
						: "";
			} else {
				host = "";
			}
		} else {
			const schemeEnd = host.indexOf("://");
			const scheme = host.slice(0, schemeEnd);
			if (scheme === "http" || scheme === "https") {
				const afterScheme = host.slice(schemeEnd + 3);
				const authority = afterScheme.split(/[/?#]/)[0] ?? "";
				const atIdx = authority.lastIndexOf("@");
				const hostPort = atIdx >= 0 ? authority.slice(atIdx + 1) : authority;
				const match = /^([a-z0-9.-]+)(?::\d{1,5})?$/i.exec(hostPort);
				host = match?.[1] ?? "";
			} else {
				host = "";
			}
		}
	}
	host = host.replace(/:\d+$/, "").replace(/[^a-z0-9.-]/g, "").replace(/^\.+|\.+$/g, "");
	const isLoopbackOrIp =
		!host ||
		host === "localhost" ||
		host === "127.0.0.1" ||
		host === "::1" ||
		host.endsWith(".localhost") ||
		/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
		!host.includes(".");
	return isLoopbackOrIp ? "clinic-calendar.invalid" : host;
}

/**
 * Generates a brand-neutral, deterministic RFC 5545 UID for calendar (.ics) exports.
 * Uses the provided domain/origin or current browser hostname when valid, falling back
 * to the RFC 2606 reserved `clinic-calendar.invalid` suffix.
 */
export function buildIcsEventUid(params: {
	seed: string;
	stableId?: string | null | undefined;
	domainOrOrigin?: string | null | undefined;
}): string {
	const domain = resolveIcsUidDomain(params.domainOrOrigin);
	const cleanStableId = (params.stableId ?? "").trim().replace(/[^a-zA-Z0-9._-]/g, "");
	const isFullUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanStableId);
	if (isFullUuid) {
		return `booking-${cleanStableId.toLowerCase()}@${domain}`;
	}
	const combinedSeed = cleanStableId ? `${cleanStableId}|${params.seed}` : params.seed;
	const digest = sha256Hex(combinedSeed).slice(0, 24);
	return `booking-${digest}@${domain}`;
}

/**
 * Форматирует дату для Google Calendar URL.
 */
export const formatGoogleDate = formatIcsDate;

/**
 * Форматирует дату для Yandex Calendar URL.
 */
export function formatYandexDate(date: string | Date): string {
	const d = date instanceof Date ? date : new Date(date);
	if (Number.isNaN(d.getTime())) {
		return new Date().toISOString().replace(/-|:|\.\d\d\d/g, "");
	}
	return d.toISOString().replace(/-|:|\.\d\d\d/g, "");
}

/**
 * Форматирует длительность в секундах в строку таймера: ММ:СС или ЧЧ:ММ:СС.
 */
export function formatDurationTimer(totalSeconds: number): string {
	const sec = Math.max(0, Math.floor(totalSeconds));
	const hours = Math.floor(sec / 3600);
	const minutes = Math.floor((sec % 3600) / 60);
	const remainingSeconds = sec % 60;

	if (hours > 0) {
		return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${remainingSeconds.toString().padStart(2, "0")}`;
	}
	return `${minutes.toString().padStart(2, "0")}:${remainingSeconds.toString().padStart(2, "0")}`;
}

/**
 * Сокращает контрольную сумму/SHA/хэш по середине с типографским многоточием (`…`).
 * Короткие строки (length <= startChars + endChars) возвращаются целиком без обрезки.
 */
export function formatMiddleChecksum(
	hash: string,
	startChars = 8,
	endChars = 8,
): string {
	if (!hash) return "";
	const safeStart = Math.max(0, Math.trunc(startChars));
	const safeEnd = Math.max(0, Math.trunc(endChars));
	if (safeStart === 0 && safeEnd === 0) return "";
	if (hash.length <= safeStart + safeEnd) return hash;
	const tail = safeEnd > 0 ? hash.slice(-safeEnd) : "";
	return `${hash.slice(0, safeStart)}…${tail}`;
}

// Re-export dateTimeUtils components
export {
	formatDateTime,
	formatShortDate,
	formatTime,
	isoDateLabel,
	minutesLabel,
};

// Re-export canonical Russian pluralization SSOT
export {
	countLabel,
	pluralizeRu,
	pluralizeRussian,
} from "../lib/russianPlural.js";

