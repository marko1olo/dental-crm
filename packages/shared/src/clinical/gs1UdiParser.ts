import {
	isValidGtinChecksum,
	normalizeDataMatrixSeparators,
	parseMdlpExpirationDate,
} from "../mdlp/parser.js";
import {
	DEFAULT_CLINIC_TIMEZONE,
	resolveClinicTimeZone,
} from "../time/clinicTime.js";

export type ImplantBoneDensity = "D1" | "D2" | "D3" | "D4";

export interface ParsedGs1UdiResult {
	valid: boolean;
	rawNormalized: string;
	gtin: string | null;
	gtinValidChecksum: boolean;
	expiryDateRaw: string | null;
	expiryDateIso: string | null;
	isExpired: boolean;
	lotNumber: string | null;
	serialNumber: string | null;
	catalogArticle: string | null;
	errors: string[];
}

const FIXED_LENGTH_AIS: Readonly<Record<string, number>> = {
	"01": 14,
	"02": 14,
	"11": 6,
	"12": 6,
	"13": 6,
	"15": 6,
	"16": 6,
	"17": 6,
	"20": 2,
};

const KNOWN_3_DIGIT_VARIABLE_AIS = [
	"240",
	"241",
	"242",
	"243",
	"250",
	"251",
	"253",
	"254",
	"255",
] as const;

const KNOWN_2_DIGIT_VARIABLE_AIS = [
	"10",
	"21",
	"22",
	"30",
	"37",
	"90",
	"91",
	"92",
	"93",
	"94",
	"95",
	"96",
	"97",
	"98",
	"99",
] as const;

function stripSymbologyPrefix(raw: string): string {
	let cleaned = raw.trim();
	if (
		cleaned.startsWith("]d2") ||
		cleaned.startsWith("]C1") ||
		cleaned.startsWith("]Q3")
	) {
		cleaned = cleaned.slice(3);
	}
	if (cleaned.startsWith("\u001d")) {
		cleaned = cleaned.slice(1);
	}
	return cleaned;
}

function parseParenthesizedGs1(
	normalized: string,
	tokens: Map<string, string>,
): void {
	const regex = /\((\d{2,4})\)([^(\u001d]*)/g;
	let match = regex.exec(normalized);
	while (match !== null) {
		const ai = match[1];
		const value = (match[2] ?? "").replace(/\u001d/g, "").trim();
		if (ai !== undefined && value.length > 0 && !tokens.has(ai)) {
			tokens.set(ai, value);
		}
		match = regex.exec(normalized);
	}
}

function matchNextRawAi(
	stream: string,
	cursor: number,
): { ai: string; fixedLength: number | null } | null {
	const two = stream.slice(cursor, cursor + 2);
	const fixedLen = FIXED_LENGTH_AIS[two];
	if (fixedLen !== undefined) {
		return { ai: two, fixedLength: fixedLen };
	}

	const three = stream.slice(cursor, cursor + 3);
	for (const ai3 of KNOWN_3_DIGIT_VARIABLE_AIS) {
		if (three === ai3) {
			return { ai: ai3, fixedLength: null };
		}
	}

	for (const ai2 of KNOWN_2_DIGIT_VARIABLE_AIS) {
		if (two === ai2) {
			return { ai: ai2, fixedLength: null };
		}
	}

	return null;
}

function parseRawGs1Stream(
	stream: string,
	tokens: Map<string, string>,
	errors: string[],
): void {
	let cursor = 0;
	while (cursor < stream.length) {
		while (stream[cursor] === "\u001d") {
			cursor += 1;
		}
		if (cursor >= stream.length) {
			break;
		}

		const matched = matchNextRawAi(stream, cursor);
		if (!matched) {
			errors.push(
				`Неизвестный GS1 идентификатор применения на позиции ${cursor}: ${stream.slice(cursor, cursor + 6)}`,
			);
			break;
		}

		cursor += matched.ai.length;

		if (matched.fixedLength !== null) {
			const val = stream.slice(cursor, cursor + matched.fixedLength);
			if (val.length < matched.fixedLength || val.includes("\u001d")) {
				errors.push(
					`Неполное значение GS1 AI (${matched.ai}): ожидалось ${matched.fixedLength} символов`,
				);
				break;
			}
			if (!tokens.has(matched.ai)) {
				tokens.set(matched.ai, val);
			}
			cursor += matched.fixedLength;
			continue;
		}

		const gsIdx = stream.indexOf("\u001d", cursor);
		const endIdx = gsIdx === -1 ? stream.length : gsIdx;
		const val = stream.slice(cursor, endIdx).trim();
		if (!tokens.has(matched.ai) && val.length > 0) {
			tokens.set(matched.ai, val);
		}
		cursor = gsIdx === -1 ? stream.length : gsIdx + 1;
	}
}

/**
 * Детерминированный парсер GS1 UDI DataMatrix для дентальных имплантатов и биоматериалов.
 * Извлекает AI (01) GTIN-14, (17) срок годности YYMMDD, (10) LOT, (21) серийный номер, (240) каталожный артикул.
 */
export function parseGs1ImplantUdi(
	rawInput: string,
	now: Date = new Date(),
): ParsedGs1UdiResult {
	const errors: string[] = [];
	const normalized = stripSymbologyPrefix(
		normalizeDataMatrixSeparators(rawInput),
	);

	if (normalized.length === 0) {
		return {
			valid: false,
			rawNormalized: "",
			gtin: null,
			gtinValidChecksum: false,
			expiryDateRaw: null,
			expiryDateIso: null,
			isExpired: false,
			lotNumber: null,
			serialNumber: null,
			catalogArticle: null,
			errors: ["Пустой код маркировки GS1 UDI DataMatrix"],
		};
	}

	const tokens = new Map<string, string>();
	if (normalized.includes("(")) {
		parseParenthesizedGs1(normalized, tokens);
	} else {
		parseRawGs1Stream(normalized, tokens, errors);
	}

	const gtin = tokens.get("01") ?? null;
	let gtinValidChecksum = false;
	if (gtin === null) {
		errors.push("Отсутствует обязательный GS1 AI (01) GTIN-14");
	} else if (!/^\d{14}$/.test(gtin)) {
		errors.push(`Неверный формат AI (01) GTIN: ожидается 14 цифр (${gtin})`);
	} else {
		gtinValidChecksum = isValidGtinChecksum(gtin);
		if (!gtinValidChecksum) {
			errors.push(`Нарушена контрольная сумма Modulo 10 для GTIN ${gtin}`);
		}
	}

	const expiryDateRaw = tokens.get("17") ?? null;
	let expiryDateIso: string | null = null;
	let isExpired = false;
	if (expiryDateRaw !== null) {
		const parsedExpiry = parseMdlpExpirationDate(expiryDateRaw, now);
		if (parsedExpiry.isoDate === null) {
			errors.push(
				parsedExpiry.error ??
					`Некорректный формат срока годности AI (17) YYMMDD: ${expiryDateRaw}`,
			);
		} else {
			expiryDateIso = parsedExpiry.isoDate;
			isExpired = parsedExpiry.isExpired;
		}
	}

	const lotNumber = tokens.get("10") ?? null;
	if (lotNumber === null || lotNumber.length === 0) {
		errors.push("Отсутствует обязательный GS1 AI (10) номер партии (LOT)");
	} else if (lotNumber.length > 20) {
		errors.push("Номер партии AI (10) превышает предел 20 символов GS1");
	}

	const serialNumber = tokens.get("21") ?? null;
	if (serialNumber !== null && serialNumber.length > 20) {
		errors.push("Серийный номер AI (21) превышает предел 20 символов GS1");
	}

	const catalogArticle = tokens.get("240") ?? null;
	if (catalogArticle !== null && catalogArticle.length > 30) {
		errors.push("Каталожный артикул AI (240) превышает предел 30 символов GS1");
	}

	return {
		valid: errors.length === 0 && gtinValidChecksum && lotNumber !== null,
		rawNormalized: normalized,
		gtin,
		gtinValidChecksum,
		expiryDateRaw,
		expiryDateIso,
		isExpired,
		lotNumber,
		serialNumber,
		catalogArticle,
		errors,
	};
}

function formatDateYyyyMmDd(date: Date, timeZone: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(date);
}

export function addDaysToDateKey(
	baseDate: Date,
	days: number,
	timeZone: string = DEFAULT_CLINIC_TIMEZONE,
): string {
	const target = new Date(baseDate.getTime() + days * 86_400_000);
	return formatDateYyyyMmDd(target, resolveClinicTimeZone(timeZone));
}

/**
 * Расчёт ориентировочной даты протезирования по плотности кости (D1-D4), челюсти FDI и синус-лифтингу.
 * Нижняя челюсть / D1-D2: 12 недель (84 дня); Верхняя челюсть / D3-D4: 18 недель (126 дней); +8 недель (56 дней) при синус-лифтинге.
 */
export function calculateExpectedLoadingDate(params: {
	installedAt: Date;
	boneDensityType?: ImplantBoneDensity | null | undefined;
	toothNumber?: number | undefined;
	sinusLiftPerformed?: boolean | undefined;
	timeZone?: string | undefined;
}): string {
	const tz = resolveClinicTimeZone(params.timeZone);
	let integrationDays = 126;

	if (params.boneDensityType === "D1" || params.boneDensityType === "D2") {
		integrationDays = 84;
	} else if (
		params.boneDensityType === "D3" ||
		params.boneDensityType === "D4"
	) {
		integrationDays = 126;
	} else if (params.toothNumber !== undefined) {
		const quadrant = Math.floor(params.toothNumber / 10);
		if (quadrant === 3 || quadrant === 4 || quadrant === 7 || quadrant === 8) {
			integrationDays = 84;
		} else {
			integrationDays = 126;
		}
	}

	if (params.sinusLiftPerformed) {
		integrationDays += 56;
	}

	return addDaysToDateKey(params.installedAt, integrationDays, tz);
}
