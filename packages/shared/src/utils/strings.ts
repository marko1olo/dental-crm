import { isValidSnils } from "./snils.js";
import { validateRussianInn } from "../finance/taxDeduction.js";
import { sanitizePrintImageUrl } from "./htmlSanitizer.js";

export function splitLine(line: string, delimiter: string) {
	const values: string[] = [];
	let current = "";
	let inQuotes = false;
	for (let index = 0; index < line.length; index += 1) {
		const char = line[index];
		if (char === '"') {
			inQuotes = !inQuotes;
			continue;
		}
		if (char === delimiter && !inQuotes) {
			values.push(current.trim());
			current = "";
			continue;
		}
		current += char;
	}
	values.push(current.trim());
	return values;
}

export function isValidRussianSnils(
	snilsRaw: string | null | undefined,
): boolean {
	if (!snilsRaw) return true;
	return isValidSnils(snilsRaw);
}

export function isValidRussianInn(innRaw: string | null | undefined): boolean {
	if (!innRaw) return true;
	return validateRussianInn(innRaw).isValid;
}

export function isValidRussianPassport(
	passportRaw: string | null | undefined,
): boolean {
	if (!passportRaw) return true;
	const digits = passportRaw.replace(/\D/g, "");
	return digits.length === 10;
}

export {
	isValidRussianPhone,
	formatPhoneNumber,
	formatRussianPhone,
	formatPhoneRu,
	normalizePhoneToNational,
	normalizePhoneToE164,
	sanitizeTelHref,
	formatPhoneDisplay,
} from "../telephony/formatters.js";


export function escapeHtml(value: unknown): string {
	if (value === null || value === undefined) return "";
	return String(value)
		.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

export {
	isDangerousPrintUri,
	sanitizePrintCssText,
	sanitizePrintHtml,
	sanitizePrintImageUrl,
	sanitizeSignatureSvg,
	type SanitizePrintImageUrlOptions,
} from "./htmlSanitizer.js";

/**
 * Валидация и HTML-атрибутное экранирование логотипа клиники для <img>.
 * Делегирует проверку `sanitizePrintImageUrl(..., { allowBlob: false })`
 * (блокирует `blob:`, `javascript:`, `vbscript:`, `data:text/html`,
 * `data:image/svg+xml`, HTML-сущности, управляющие символы, кавычки, пробелы,
 * угловые скобки, `\` и protocol-relative `//`) и экранирует результат через `escapeHtml`.
 */
export function sanitizeClinicLogoUrl(rawUrl: string | null | undefined): string {
	const safe = sanitizePrintImageUrl(rawUrl, { allowBlob: false });
	return safe ? escapeHtml(safe) : "";
}

/**
 * Валидация и экранирование src для <img> подписи (data:image/png|jpeg|webp|svg+xml или безопасный https:/относительный путь).
 */
export function sanitizeImageDataUrl(rawUrl: string): string {
	const trimmed = String(rawUrl ?? "").trim();
	if (!trimmed) return "";
	if (/^data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
		return escapeHtml(trimmed);
	}
	if (/^https:\/\/[^\s"'<>]+$/i.test(trimmed) || /^\/[^/\s"'<>][^\s"'<>]*$/.test(trimmed)) {
		return escapeHtml(trimmed);
	}
	return "";
}

export interface PassportStringPayload {
	readonly passportSeries?: string | null | undefined;
	readonly passportNumber?: string | null | undefined;
	readonly passportIssuedBy?: string | null | undefined;
	readonly passportIssuedDate?: string | null | undefined;
	readonly passportDepartmentCode?: string | null | undefined;
	readonly passportRaw?: string | null | undefined;
}

export function formatPassportString(p?: PassportStringPayload | null | undefined): string {
	if (!p) return "серия ______ № __________, выдан ____________________________________________________, дата «___» _________ _____ г., код подразделения: _________";
	if (p.passportSeries && p.passportNumber) {
		const issuedBy = p.passportIssuedBy ? `, выдан ${p.passportIssuedBy}` : "";
		const date = p.passportIssuedDate ? `, дата: ${p.passportIssuedDate}` : "";
		const code = p.passportDepartmentCode ? `, код подразделения: ${p.passportDepartmentCode}` : "";
		return `серия ${p.passportSeries} № ${p.passportNumber}${issuedBy}${date}${code}`;
	}
	if (p.passportRaw && p.passportRaw.trim()) return p.passportRaw.trim();
	return "серия ______ № __________, выдан ____________________________________________________, дата «___» _________ _____ г., код подразделения: _________";
}

const CITY_MARKER_RE = /(?:^|[,;\s])(?:г\.\s*|(?:г|город)\s+)([^,;]+)/i;
const REGION_OR_COUNTRY_SEGMENT_RE =
	/(?:^|[\s.,;-])(?:россия|рф|российская\s+федерация|область|обл|край|республика|респ|р-н|район|автономный\s+округ|ао)(?=$|[\s.,;-])/i;
const STREET_OR_BUILDING_SEGMENT_RE =
	/(?:^|[\s.,;-])(?:ул|улица|пр-?кт|пр|проспект|пер|переулок|бул|б-р|бульвар|пл|площадь|ш|шоссе|наб|набережная|проезд|туп|тупик|аллея|линия|микрорайон|мкр|д|дом|к|корп|корпус|стр|строение|кв|оф|офис|пом|помещение|эт|этаж|литера|лит)(?=$|[\s.,;-])/i;

/**
 * Extracts a bare city/locality name from a free-form Russian/CIS address string
 * without inventing placeholders or prepending "г. " (returns "" for empty,
 * bracket placeholders like "[Заполнить]", postal-only, region-only, or street-only inputs).
 */
export function extractCityFromAddress(address?: string | null): string {
	if (typeof address !== "string") return "";
	const trimmed = address.trim();
	if (!trimmed || trimmed.startsWith("[")) return "";

	const markerMatch = CITY_MARKER_RE.exec(trimmed);
	if (markerMatch?.[1]) {
		const candidate = markerMatch[1].trim();
		if (
			candidate &&
			!candidate.startsWith("[") &&
			!REGION_OR_COUNTRY_SEGMENT_RE.test(candidate) &&
			!STREET_OR_BUILDING_SEGMENT_RE.test(candidate) &&
			/^[\p{L}]/u.test(candidate)
		) {
			return candidate;
		}
		return "";
	}

	const parts = trimmed.split(/[,;]+/);
	for (const rawPart of parts) {
		const part = rawPart.trim();
		if (!part || part.startsWith("[")) continue;
		if (/\d/.test(part) || REGION_OR_COUNTRY_SEGMENT_RE.test(part)) continue;
		if (STREET_OR_BUILDING_SEGMENT_RE.test(part)) return "";
		if (!/^[\p{L}]/u.test(part)) continue;
		return part;
	}
	return "";
}

export function formatAddressString(addr?: string | null): string {
	if (addr && addr.trim()) return addr.trim();
	return "____________________________________________________________________________________";
}

export function formatPhoneString(phone?: string | null): string {
	if (phone && phone.trim()) return phone.trim();
	return "+7 (____) ___-__-__";
}

export function formatSnilsString(snils?: string | null): string {
	if (snils && snils.trim()) return snils.trim();
	return "___-___-___ __";
}

export function formatPolicyString(polis?: string | null): string {
	if (polis && polis.trim()) return polis.trim();
	return "____________________________________";
}

export function formatDateString(date?: string | null): string {
	if (date && date.trim()) return date.trim();
	return "«___» _________ 20__ г.";
}

export function formatSignatoryString(name?: string | null): string {
	if (name && name.trim()) return name.trim();
	return "____________________________________";
}

export const NEUTRAL_CLINIC_DISPLAY_NAME = "Стоматологическая клиника";

const CYRILLIC_TO_LATIN_MAP: Readonly<Record<string, string>> = {
	а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
	и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
	с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh",
	щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

/**
 * Transliterates Cyrillic text into ASCII Latin (shared SSOT for search and PII scrubbing).
 */
export function transliterateRuToLatin(text: string): string {
	let out = "";
	for (const ch of text) {
		const lower = ch.toLowerCase();
		const mapped = CYRILLIC_TO_LATIN_MAP[lower];
		out += mapped !== undefined ? mapped : ch;
	}
	return out;
}

export interface ResolveClinicDisplayNameOptions {
	readonly fallback?: string | undefined;
	readonly demoFallback?: string | undefined;
	readonly isDemo?: boolean | undefined;
}

/**
 * Resolves a clinic display name without fabricating phantom brand/legal entities in production.
 * Returns trimmed `clinicName` when provided, `demoFallback` only when `isDemo === true`,
 * otherwise `options.fallback` (defaults to neutral "Стоматологическая клиника").
 */
export function resolveClinicDisplayName(
	clinicName: string | null | undefined,
	options?: ResolveClinicDisplayNameOptions,
): string {
	const trimmed = typeof clinicName === "string" ? clinicName.trim() : "";
	if (trimmed) return trimmed;
	if (options?.isDemo && typeof options.demoFallback === "string") {
		const demoTrimmed = options.demoFallback.trim();
		if (demoTrimmed) return demoTrimmed;
	}
	return options?.fallback !== undefined ? options.fallback : NEUTRAL_CLINIC_DISPLAY_NAME;
}

const MOBILE_SHORT_LEGAL_PREFIX_RE = /^(?:ооо|ип|зао|оао|ао|пао)\s+/i;
const MOBILE_SHORT_CLINIC_PREFIX_RE =
	/^(?:стоматологическая\s+клиника|клиника\s+стоматологии|стоматологический\s+центр|центр\s+стоматологии|стоматология|клиника)\s+/i;
const MOBILE_SHORT_TRAILING_JUNK_RE = /[\s,.;:!?–—\-(\[«"']+$/;

/**
 * Derives a human-readable PWA / mobile home-screen short name (<= 16 chars)
 * on a word boundary without cutting Russian words in half.
 */
export function buildSmartMobileShortName(
	appName: string,
	rawShortName?: string | null,
): string {
	const cleanName = appName.replace(/\s+/g, " ").trim();
	const cleanShort = (rawShortName ?? "").replace(/\s+/g, " ").trim();
	const isMidWordSlice =
		cleanShort.length > 0 &&
		cleanName.length > cleanShort.length &&
		cleanName.startsWith(cleanShort) &&
		!/\s/.test(cleanName.charAt(cleanShort.length));

	if (cleanShort && !isMidWordSlice) {
		return cleanShort.slice(0, 16).replace(MOBILE_SHORT_TRAILING_JUNK_RE, "").trim();
	}
	if (!cleanName) return "";

	let stripped = cleanName
		.replace(MOBILE_SHORT_LEGAL_PREFIX_RE, "")
		.replace(/[«»"']/g, "")
		.trim();
	const withoutClinicPrefix = stripped
		.replace(MOBILE_SHORT_CLINIC_PREFIX_RE, "")
		.trim();
	if (withoutClinicPrefix.length >= 2) {
		stripped = withoutClinicPrefix;
	}
	const candidate = stripped.length >= 2 ? stripped : cleanName.replace(/[«»"']/g, "").trim();
	if (!candidate) return "";
	if (candidate.length <= 16) {
		return candidate.replace(MOBILE_SHORT_TRAILING_JUNK_RE, "").trim();
	}

	const slice16 = candidate.slice(0, 16);
	if (/\s/.test(candidate.charAt(16))) {
		return slice16.replace(MOBILE_SHORT_TRAILING_JUNK_RE, "").trim();
	}
	const lastSpace = slice16.lastIndexOf(" ");
	if (lastSpace >= 3) {
		return slice16.slice(0, lastSpace).replace(MOBILE_SHORT_TRAILING_JUNK_RE, "").trim();
	}
	return slice16.replace(MOBILE_SHORT_TRAILING_JUNK_RE, "").trim();
}
