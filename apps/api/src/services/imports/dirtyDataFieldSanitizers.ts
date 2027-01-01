/**
 * dirtyDataFieldSanitizers.ts — Pure field-level sanitizers and types for the 12-hazard
 * legacy MIS data sanitizer (phones, dates, money in BIGINT kopecks, RTF/HTML, emails, FDI teeth).
 */

import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	escapeCsvCell,
	isValidDateParts,
	normalizePhone,
	normalizePhoneDigits,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	splitLine,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { normalizeDecodedText } from "../../migration/encoding.js";

export const DIRTY_DATA_HAZARD_KINDS = [
	"encoding_corrupted",
	"invalid_phone",
	"secondary_phone_extracted",
	"invalid_birth_date",
	"duplicate_patient_merged",
	"potential_duplicate_review",
	"invalid_money_amount",
	"migrated_advance_tagged",
	"invalid_email",
	"dirty_full_name",
	"dangling_doctor_ref",
	"negative_price",
	"duplicate_price_item",
	"invalid_tooth_number",
	"truncated_notes",
] as const;

export type DirtyDataHazardKind = (typeof DIRTY_DATA_HAZARD_KINDS)[number];

export interface SanitizationWarning {
	rowNumber: number;
	entityKind: "patient" | "visit" | "treatment_plan" | "price_item" | "file";
	field: string;
	kind: DirtyDataHazardKind;
	originalValue: string;
	message: string;
}

export interface SanitizedPhoneResult {
	primaryPhone: string | null;
	secondaryPhone: string | null;
	extension: string | null;
	hadInvalidPhone: boolean;
	rawOriginal: string | null;
}

export interface SanitizedDateResult {
	dateIso: string | null;
	warningReason: string | null;
}

export interface ParsedDirtyMoneyResult {
	ok: boolean;
	kopecks: bigint;
}

const VALID_FDI_TEETH = new Set<string>([
	"11", "12", "13", "14", "15", "16", "17", "18",
	"21", "22", "23", "24", "25", "26", "27", "28",
	"31", "32", "33", "34", "35", "36", "37", "38",
	"41", "42", "43", "44", "45", "46", "47", "48",
	"51", "52", "53", "54", "55",
	"61", "62", "63", "64", "65",
	"71", "72", "73", "74", "75",
	"81", "82", "83", "84", "85",
]);

const MINOR_UNIT_SCALE = 100n;

function normalizeSinglePhoneToken(rawToken: string): string | null {
	const digits = normalizePhoneDigits(rawToken);
	if (!digits) return null;
	if (/^(\d)\1{6,}$/.test(digits)) return null;
	if (digits.length === 10 && /^[3489]/.test(digits)) {
		return `+7${digits}`;
	}
	if (digits.length === 11 && (digits.startsWith("8") || digits.startsWith("7"))) {
		return `+7${digits.slice(1)}`;
	}
	if (digits.length === 10) {
		return `+7${digits}`;
	}
	if (digits.length >= 11 && digits.length <= 15) {
		return `+${digits}`;
	}
	return null;
}

export function sanitizePhoneValue(
	rawValue: string | null | undefined,
): SanitizedPhoneResult {
	if (!rawValue) {
		return {
			primaryPhone: null,
			secondaryPhone: null,
			extension: null,
			hadInvalidPhone: false,
			rawOriginal: null,
		};
	}
	const trimmed = String(rawValue).trim();
	if (!trimmed || /^[-–—.нетnoн/д]+$/i.test(trimmed)) {
		return {
			primaryPhone: null,
			secondaryPhone: null,
			extension: null,
			hadInvalidPhone: trimmed.length > 0 && !/^[-–—.]+$/.test(trimmed),
			rawOriginal: trimmed || null,
		};
	}

	let extension: string | null = null;
	const extMatch = /(?:доб\.?|ext\.?|вн\.?|#)\s*(\d{1,6})/i.exec(trimmed);
	let body = trimmed;
	if (extMatch) {
		extension = extMatch[1] ?? null;
		body = trimmed.slice(0, extMatch.index).trim();
	}

	const parts = body
		.split(/[,;/|\n]|(?<![\p{L}\p{N}_])или(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])or(?![\p{L}\p{N}_])/iu)
		.map((p) => p.trim())
		.filter(Boolean);

	const normalizedList: string[] = [];
	for (const part of parts) {
		const norm = normalizeSinglePhoneToken(part);
		if (norm && !normalizedList.includes(norm)) {
			normalizedList.push(norm);
		}
	}

	if (normalizedList.length === 0) {
		return {
			primaryPhone: null,
			secondaryPhone: null,
			extension,
			hadInvalidPhone: true,
			rawOriginal: trimmed,
		};
	}

	return {
		primaryPhone: normalizedList[0] ?? null,
		secondaryPhone: normalizedList[1] ?? null,
		extension,
		hadInvalidPhone: false,
		rawOriginal: trimmed,
	};
}

function excelSerialToIsoDate(serial: number): string | null {
	if (!Number.isFinite(serial) || serial < 1 || serial > 100_000) {
		return null;
	}
	const wholeDays = Math.trunc(serial);
	const adjustedDays = wholeDays > 59 ? wholeDays - 1 : wholeDays;
	const epochUtcMs = Date.UTC(1899, 11, 31);
	const dt = new Date(epochUtcMs + adjustedDays * 86_400_000);
	const year = dt.getUTCFullYear();
	const month = dt.getUTCMonth() + 1;
	const day = dt.getUTCDate();
	if (!isValidDateParts(year, month, day)) return null;
	return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function expandTwoDigitYear(yy: number, currentYear: number): number {
	const currentTwoDigit = currentYear % 100;
	const currentCentury = Math.floor(currentYear / 100) * 100;
	return yy <= currentTwoDigit ? currentCentury + yy : currentCentury - 100 + yy;
}

export function sanitizeDateValue(
	rawValue: string | number | null | undefined,
	options: {
		clinicTimezone?: string | undefined;
		rejectFuture?: boolean | undefined;
		minYear?: number | undefined;
	} = {},
): SanitizedDateResult {
	if (rawValue === null || rawValue === undefined) {
		return { dateIso: null, warningReason: null };
	}

	const clinicTz = resolveValidIanaTimeZone(options.clinicTimezone);
	const todayIso = todayDateKeyInTimeZone(clinicTz);
	const currentYear =
		Number.parseInt(todayIso.slice(0, 4), 10) ||
		getClinicWallClockParts(new Date(), clinicTz).year;
	const minYear = options.minYear ?? 1905;

	if (typeof rawValue === "number") {
		const iso = excelSerialToIsoDate(rawValue);
		if (!iso) {
			return { dateIso: null, warningReason: `Некорректный Excel serial даты: ${rawValue}` };
		}
		if (options.rejectFuture && iso > todayIso) {
			return { dateIso: null, warningReason: `Будущая дата рождения (${iso}) отклонена` };
		}
		return { dateIso: iso, warningReason: null };
	}

	const trimmed = String(rawValue).trim();
	if (!trimmed || /^0{1,2}[./-]0{1,2}[./-]0{2,4}$/.test(trimmed) || trimmed === "0000-00-00") {
		return { dateIso: null, warningReason: trimmed ? `Пустая/нулевая дата "${trimmed}"` : null };
	}

	if (/^\d{4,5}(?:[.,]\d+)?$/.test(trimmed)) {
		const num = Number.parseFloat(trimmed.replace(",", "."));
		const iso = excelSerialToIsoDate(num);
		if (!iso) {
			return { dateIso: null, warningReason: `Некорректный числовой код даты "${trimmed}"` };
		}
		if (options.rejectFuture && iso > todayIso) {
			return { dateIso: null, warningReason: `Будущая дата рождения (${iso}) отклонена` };
		}
		return { dateIso: iso, warningReason: null };
	}

	let year = 0;
	let month = 0;
	let day = 0;

	const isoMatch = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?:[T\s].*)?$/.exec(trimmed);
	const ru4Match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:\s.*)?$/.exec(trimmed);
	const ru2Match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2})(?:\s.*)?$/.exec(trimmed);

	if (isoMatch) {
		year = Number.parseInt(isoMatch[1] ?? "0", 10);
		month = Number.parseInt(isoMatch[2] ?? "0", 10);
		day = Number.parseInt(isoMatch[3] ?? "0", 10);
	} else if (ru4Match) {
		day = Number.parseInt(ru4Match[1] ?? "0", 10);
		month = Number.parseInt(ru4Match[2] ?? "0", 10);
		year = Number.parseInt(ru4Match[3] ?? "0", 10);
	} else if (ru2Match) {
		day = Number.parseInt(ru2Match[1] ?? "0", 10);
		month = Number.parseInt(ru2Match[2] ?? "0", 10);
		const yy = Number.parseInt(ru2Match[3] ?? "0", 10);
		year = expandTwoDigitYear(yy, currentYear);
	} else {
		return { dateIso: null, warningReason: `Нераспознанный формат даты "${trimmed}"` };
	}

	if (!isValidDateParts(year, month, day)) {
		return { dateIso: null, warningReason: `Несуществующая календарная дата "${trimmed}"` };
	}

	if (year < minYear || (year === 1900 && month === 1 && day === 1)) {
		return { dateIso: null, warningReason: `Фиктивная дата-заглушка "${trimmed}"` };
	}

	const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
	if (options.rejectFuture && iso > todayIso) {
		return { dateIso: null, warningReason: `Будущая дата рождения (${iso}) отклонена` };
	}

	return { dateIso: iso, warningReason: null };
}

export function parseDirtyMoneyToKopecks(
	value: string | number | bigint | null | undefined,
): ParsedDirtyMoneyResult {
	if (value === null || value === undefined) {
		return { ok: true, kopecks: 0n };
	}
	if (typeof value === "bigint") {
		return { ok: true, kopecks: value };
	}
	if (typeof value === "number") {
		if (!Number.isFinite(value) || Number.isNaN(value)) {
			return { ok: false, kopecks: 0n };
		}
		return { ok: true, kopecks: BigInt(rublesToKopecks(value)) };
	}

	const raw = String(value).trim();
	if (!raw) return { ok: true, kopecks: 0n };

	const isParenthesesNegative = /^\(.*\)$/.test(raw);
	let cleaned = raw
		.replace(/^\((.*)\)$/, "$1")
		.replace(/(?:руб\.?|rub\.?|kzt|uzs|byn|[₽рР]\.?)/gi, "")
		.replace(/[\s\u00A0\u202F]/g, "")
		.replace("−", "-")
		.trim();

	if (!cleaned) return { ok: false, kopecks: 0n };

	const lastComma = cleaned.lastIndexOf(",");
	const lastDot = cleaned.lastIndexOf(".");
	if (lastComma >= 0 && lastDot >= 0) {
		if (lastComma > lastDot) {
			cleaned = cleaned.replace(/\./g, "").replace(",", ".");
		} else {
			cleaned = cleaned.replace(/,/g, "");
		}
	} else if (lastComma >= 0) {
		cleaned = cleaned.replace(",", ".");
	}

	const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(cleaned);
	if (!match) {
		return { ok: false, kopecks: 0n };
	}

	const signChar = match[1];
	const wholePart = match[2] ?? "0";
	const fracRaw = match[3] ?? "";
	const fracTwoDigits = fracRaw.slice(0, 2).padEnd(2, "0");
	const roundDigit = fracRaw.length > 2 ? Number.parseInt(fracRaw[2] ?? "0", 10) : 0;

	let parsedMinor = BigInt(wholePart) * MINOR_UNIT_SCALE + BigInt(fracTwoDigits);
	if (roundDigit >= 5) {
		parsedMinor += 1n;
	}
	const negative = signChar === "-" || isParenthesesNegative;
	return { ok: true, kopecks: negative ? -parsedMinor : parsedMinor };
}

export function stripRtfAndHtml(raw: string): string {
	let text = raw;
	if (/^\s*\{\\rtf/i.test(text)) {
		text = text
			.replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/gi, " ")
			.replace(/\\par\b/gi, "\n")
			.replace(/\\line\b/gi, "\n")
			.replace(/\\tab\b/gi, " ")
			.replace(/\\'([0-9a-f]{2})/gi, (_, hex: string) => {
				const code = Number.parseInt(hex, 16);
				return new TextDecoder("windows-1251").decode(Uint8Array.of(code));
			})
			.replace(/\\[a-z]+-?\d*\s?/gi, "")
			.replace(/[{}]/g, "");
	}
	text = text.replace(/<[^>]{1,120}>/g, " ");
	return normalizeDecodedText(text)
		.replace(/[ \t]+/g, " ")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

export function sanitizeEmailValue(
	raw: string | null | undefined,
): { email: string | null; invalid: boolean } {
	if (!raw) return { email: null, invalid: false };
	const trimmed = String(raw).trim();
	if (!trimmed || /^[-–—.нетnone]+$/i.test(trimmed)) {
		return { email: null, invalid: false };
	}
	const strictEmailRe = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
	if (strictEmailRe.test(trimmed)) {
		return { email: trimmed.toLowerCase(), invalid: false };
	}
	const fixed = trimmed
		.replace(/\s+/g, "")
		.replace(/,{1,}/g, ".")
		.replace(/@{2,}/g, "@")
		.replace(/\.{2,}/g, ".")
		.toLowerCase();
	if (strictEmailRe.test(fixed)) {
		return { email: fixed, invalid: true };
	}
	return { email: null, invalid: true };
}

export function sanitizeFullNameValue(raw: string | null | undefined): {
	fullName: string;
	tags: string[];
	wasDirty: boolean;
	isMissing: boolean;
} {
	if (!raw) {
		return { fullName: "Не указано", tags: [], wasDirty: true, isMissing: true };
	}
	const original = String(raw);
	const tags: string[] = [];
	let text = stripRtfAndHtml(original)
		.replace(/^(?:фио|пациент|клиент|patient)\s*[:=-]\s*/i, "")
		.trim();

	text = text.replace(/\[([^\]]{1,30})\]|\(([^)]{1,30})\)/g, (_, sq: string | undefined, rd: string | undefined) => {
		const tag = (sq ?? rd ?? "").trim();
		if (tag) tags.push(tag);
		return " ";
	});

	text = text
		.replace(/[!@#$%^&*=+~`"№;<>?/\\|_]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();

	if (!text) {
		return { fullName: "Не указано", tags, wasDirty: true, isMissing: true };
	}

	const letters = text.replace(/[^A-Za-zА-Яа-яЁё]/g, "");
	const isAllCaps = letters.length >= 4 && text === text.toUpperCase();
	const normalized = isAllCaps
		? text
				.split(" ")
				.map((word) =>
					word.length > 0
						? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
						: "",
				)
				.join(" ")
		: text;

	const wasDirty = normalized !== original.trim() || tags.length > 0 || isAllCaps;
	return { fullName: normalized, tags, wasDirty, isMissing: false };
}

export function sanitizeToothCode(raw: string | null | undefined): {
	toothCode: string | null;
	invalid: boolean;
} {
	if (!raw) return { toothCode: null, invalid: false };
	const trimmed = String(raw).trim().toUpperCase();
	if (!trimmed) return { toothCode: null, invalid: false };

	if (VALID_FDI_TEETH.has(trimmed)) {
		return { toothCode: trimmed, invalid: false };
	}
	if (trimmed === "JU" || trimmed === "ВЧ" || trimmed === "100") {
		return { toothCode: "upper_jaw", invalid: false };
	}
	if (trimmed === "JL" || trimmed === "НЧ" || trimmed === "101") {
		return { toothCode: "lower_jaw", invalid: false };
	}
	if (trimmed === "C" || trimmed === "ОБ" || trimmed === "102") {
		return { toothCode: "both_jaws", invalid: false };
	}
	const digitsMatch = /(?:^|\D)([1-8][1-8])(?:\D|$)/.exec(trimmed);
	const candidate = digitsMatch?.[1];
	if (candidate && VALID_FDI_TEETH.has(candidate)) {
		return { toothCode: candidate, invalid: false };
	}
	return { toothCode: null, invalid: true };
}

export const PATIENT_HEADER_FIELD_ALIASES: Record<
	string,
	"fullName" | "phone" | "birthDate" | "notes"
> = {
	fio: "fullName",
	"full name": "fullName",
	fullname: "fullName",
	name: "fullName",
	фио: "fullName",
	пациент: "fullName",
	имя: "fullName",
	клиент: "fullName",
	patient: "fullName",
	"patient name": "fullName",
	наименование: "fullName",
	phone: "phone",
	tel: "phone",
	telephone: "phone",
	mobile: "phone",
	cellphone: "phone",
	whatsapp: "phone",
	телефон: "phone",
	номер: "phone",
	моб: "phone",
	мобильный: "phone",
	контакт: "phone",
	birthdate: "birthDate",
	birthday: "birthDate",
	dob: "birthDate",
	born: "birthDate",
	"дата рождения": "birthDate",
	др: "birthDate",
	"д.р.": "birthDate",
	рождение: "birthDate",
	comment: "notes",
	comments: "notes",
	notes: "notes",
	note: "notes",
	memo: "notes",
	примечание: "notes",
	комментарий: "notes",
	заметка: "notes",
	коммент: "notes",
};

export function detectTextDelimiter(headerLine: string): string {
	const candidates = [";", ",", "\t"];
	return (
		candidates
			.map((delimiter) => ({
				delimiter,
				count: headerLine.split(delimiter).length,
			}))
			.sort((left, right) => right.count - left.count)[0]?.delimiter ?? ";"
	);
}

export function normalizeTextHeader(value: string): string {
	return value
		.trim()
		.toLowerCase()
		.replaceAll("_", " ")
		.replaceAll("-", " ")
		.replace(/\s+/g, " ");
}

const SAFE_E164_PHONE_RE = /^\+\d{10,15}$/;

function sanitizeImportCsvField(
	value: string | null,
	options?: { readonly preserveE164Phone?: boolean | undefined },
): string {
	if (!value) return "";
	const clean = value.replace(/\s+/g, " ").trim();
	if (!clean) return "";
	if (options?.preserveE164Phone && SAFE_E164_PHONE_RE.test(clean)) {
		return clean;
	}
	return escapeCsvCell(clean, { delimiter: ";" });
}

function extractNameFromFreeText(
	value: string,
	phone: string | null,
	birthDate: string | null,
): string | null {
	const phoneMatch =
		value.match(/(?:\+7|7|8)[\s(.-]*\d{3}[\s). -]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}/) ??
		value.match(/\b\d{3}[\s). -]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}\b/);
	const dateMatch =
		value.match(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/) ??
		value.match(/\b\d{4}[./-]\d{1,2}[./-]\d{1,2}\b/);
	const commentMatch =
		/комментарий|примечание|жалоба|нужно|надо|боится|первичный|повторный/gi.exec(value);
	const cutAt = [phoneMatch?.index, dateMatch?.index, commentMatch?.index]
		.filter((index): index is number => typeof index === "number" && index > 0)
		.sort((left, right) => left - right)[0];
	let cleaned = (typeof cutAt === "number" ? value.slice(0, cutAt) : value)
		.replace(/фио|пациент|клиент|телефон|номер|дата рождения|др|д\.р\.|комментарий|примечание/gi, " ")
		.replace(/[:=]/g, " ");
	if (phone) cleaned = cleaned.replace(phone, " ");
	const phoneDigits = phone?.replace(/\D/g, "");
	if (phoneDigits) {
		cleaned = cleaned.replace(new RegExp(phoneDigits.split("").join("[\\s().-]*")), " ");
	}
	if (birthDate) cleaned = cleaned.replace(birthDate, " ");
	cleaned = cleaned
		.replace(/(?:\+?\d[\s().-]*){10,16}/g, " ")
		.replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, " ");
	const words = cleaned
		.split(/\s+/)
		.map((part) => part.trim())
		.filter((part) => /^[A-Za-zА-Яа-яЁё-]{2,}$/.test(part));
	return words.slice(0, 4).join(" ") || null;
}

export function normalizePatientImportText(rawText: string): string {
	const lines = rawText
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	if (!lines.length) return rawText;
	const firstLine = lines[0] ?? "";
	const delimiter = detectTextDelimiter(firstLine);
	const hasHeader = splitLine(firstLine, delimiter).some(
		(cell) => PATIENT_HEADER_FIELD_ALIASES[normalizeTextHeader(cell)],
	);
	if (hasHeader) return rawText;

	const rows = lines.map((line) => {
		const phoneCandidate =
			line.match(/(?:\+7|7|8)[\s(.-]*\d{3}[\s). -]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}/)?.[0] ??
			line.match(/\b\d{3}[\s). -]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}\b/)?.[0] ??
			null;
		const phone = sanitizePhoneValue(phoneCandidate).primaryPhone ?? normalizePhone(phoneCandidate);
		const rawDate =
			line.match(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/)?.[0] ??
			line.match(/\b\d{4}[./-]\d{1,2}[./-]\d{1,2}\b/)?.[0] ??
			null;
		const birthDate = sanitizeDateValue(rawDate, { rejectFuture: true }).dateIso;
		const fullName = extractNameFromFreeText(line, phone, rawDate);
		return [
			sanitizeImportCsvField(fullName),
			sanitizeImportCsvField(phone, { preserveE164Phone: true }),
			sanitizeImportCsvField(birthDate),
			sanitizeImportCsvField(line),
		].join(";");
	});

	return ["ФИО;Телефон;Дата рождения;Комментарий", ...rows].join("\n");
}
