/**
 * packages/shared/src/i18n/cisCurrencies.ts
 *
 * Wave W17: 6 CIS currencies (RUB, KZT, UZS, BYN, AMD, KGS) in pure BIGINT minor units
 * with Intl.NumberFormat formatting, country fiscal profiles, and JSONB translation resolver.
 */

import { z } from "zod";
import { roundMinorUnitsHalfUpToDigits, type MinorUnitDigits } from "../intl/currencySpecs.js";

export const CIS_COUNTRY_CODES = ["RU", "KZ", "UZ", "BY", "AM", "KG"] as const;
export const cisCountryCodeSchema = z.enum(CIS_COUNTRY_CODES);
export type CisCountryCode = z.infer<typeof cisCountryCodeSchema>;

export const CIS_SIX_CURRENCY_CODES = [
	"RUB",
	"KZT",
	"UZS",
	"BYN",
	"AMD",
	"KGS",
] as const;
export const cisSixCurrencyCodeSchema = z.enum(CIS_SIX_CURRENCY_CODES);
export type CisSixCurrencyCode = z.infer<typeof cisSixCurrencyCodeSchema>;

export interface CisCountryFiscalProfile {
	readonly countryCode: CisCountryCode;
	readonly countryNameRu: string;
	readonly currencyCode: CisSixCurrencyCode;
	readonly currencySymbol: string;
	readonly currencyNameRu: string;
	readonly minorUnitDigits: MinorUnitDigits;
	readonly displayFractionDigits: MinorUnitDigits;
	/** Rounding step in minor units for cash receipts (e.g. 100 sum = 10000n tiyin in UZS). */
	readonly cashRoundingStepMinor: bigint;
	readonly defaultLocale: string;
	readonly supportedLocales: readonly string[];
	readonly clinicTaxIdLabel: string;
	readonly patientIdentityLabel: string;
	readonly defaultVatRateBps: number;
	readonly supportsKnd1151156: boolean;
	readonly requiresIkpu: boolean;
	readonly requiresBinIin: boolean;
	readonly fiscalProviderHint: string;
}

export const CIS_COUNTRY_FISCAL_PROFILES: Readonly<
	Record<CisCountryCode, CisCountryFiscalProfile>
> = {
	RU: {
		countryCode: "RU",
		countryNameRu: "Россия",
		currencyCode: "RUB",
		currencySymbol: "₽",
		currencyNameRu: "Российский рубль",
		minorUnitDigits: 2,
		displayFractionDigits: 2,
		cashRoundingStepMinor: 1n,
		defaultLocale: "ru-RU",
		supportedLocales: ["ru-RU", "en-US"],
		clinicTaxIdLabel: "ИНН / КПП / ОГРН",
		patientIdentityLabel: "Паспорт / СНИЛС (добровольно)",
		defaultVatRateBps: 0,
		supportsKnd1151156: true,
		requiresIkpu: false,
		requiresBinIin: false,
		fiscalProviderHint: "Онлайн-касса (ОФД РФ)",
	},
	KZ: {
		countryCode: "KZ",
		countryNameRu: "Казахстан",
		currencyCode: "KZT",
		currencySymbol: "₸",
		currencyNameRu: "Казахстанский тенге",
		minorUnitDigits: 2,
		displayFractionDigits: 0,
		cashRoundingStepMinor: 100n,
		defaultLocale: "kk-KZ",
		supportedLocales: ["kk-KZ", "ru-RU", "en-US"],
		clinicTaxIdLabel: "БИН",
		patientIdentityLabel: "ИИН (при необходимости)",
		defaultVatRateBps: 0,
		supportsKnd1151156: false,
		requiresIkpu: false,
		requiresBinIin: true,
		fiscalProviderHint: "WebKassa API v2 / ОФД РК",
	},
	UZ: {
		countryCode: "UZ",
		countryNameRu: "Узбекистан",
		currencyCode: "UZS",
		currencySymbol: "сўм",
		currencyNameRu: "Узбекский сум",
		minorUnitDigits: 2,
		displayFractionDigits: 0,
		cashRoundingStepMinor: 10000n,
		defaultLocale: "uz-UZ",
		supportedLocales: ["uz-Latn-UZ", "ru-RU", "en-US"],
		clinicTaxIdLabel: "ИНН / ИКПУ (MXIK)",
		patientIdentityLabel: "ПИНФЛ (при необходимости)",
		defaultVatRateBps: 1200,
		supportsKnd1151156: false,
		requiresIkpu: true,
		requiresBinIin: false,
		fiscalProviderHint: "Soliq / OFD.uz (tasnif.soliq.uz)",
	},
	BY: {
		countryCode: "BY",
		countryNameRu: "Беларусь",
		currencyCode: "BYN",
		currencySymbol: "Br",
		currencyNameRu: "Белорусский рубль",
		minorUnitDigits: 2,
		displayFractionDigits: 2,
		cashRoundingStepMinor: 1n,
		defaultLocale: "be-BY",
		supportedLocales: ["be-BY", "ru-RU", "en-US"],
		clinicTaxIdLabel: "УНП",
		patientIdentityLabel: "Личный номер (при необходимости)",
		defaultVatRateBps: 0,
		supportsKnd1151156: false,
		requiresIkpu: false,
		requiresBinIin: false,
		fiscalProviderHint: "СКНО / СККО РБ",
	},
	AM: {
		countryCode: "AM",
		countryNameRu: "Армения",
		currencyCode: "AMD",
		currencySymbol: "֏",
		currencyNameRu: "Армянский драм",
		minorUnitDigits: 2,
		displayFractionDigits: 0,
		cashRoundingStepMinor: 100n,
		defaultLocale: "hy-AM",
		supportedLocales: ["hy-AM", "ru-RU", "en-US"],
		clinicTaxIdLabel: "УНН (ՀՎՀՀ)",
		patientIdentityLabel: "Паспорт / ID-карта",
		defaultVatRateBps: 0,
		supportsKnd1151156: false,
		requiresIkpu: false,
		requiresBinIin: false,
		fiscalProviderHint: "ККМ КГД РА",
	},
	KG: {
		countryCode: "KG",
		countryNameRu: "Кыргызстан",
		currencyCode: "KGS",
		currencySymbol: "сом",
		currencyNameRu: "Кыргызский сом",
		minorUnitDigits: 2,
		displayFractionDigits: 2,
		cashRoundingStepMinor: 100n,
		defaultLocale: "ky-KG",
		supportedLocales: ["ky-KG", "ru-RU", "en-US"],
		clinicTaxIdLabel: "ИНН (ГНС КР)",
		patientIdentityLabel: "ПИН (при необходимости)",
		defaultVatRateBps: 0,
		supportsKnd1151156: false,
		requiresIkpu: false,
		requiresBinIin: false,
		fiscalProviderHint: "ККМ ГНС КР / ОФД КР",
	},
};

export const CIS_CURRENCY_TO_COUNTRY: Readonly<
	Record<CisSixCurrencyCode, CisCountryCode>
> = {
	RUB: "RU",
	KZT: "KZ",
	UZS: "UZ",
	BYN: "BY",
	AMD: "AM",
	KGS: "KG",
};

export function getCisCountryFiscalProfile(
	countryCode: string | null | undefined,
): CisCountryFiscalProfile {
	const normalized = (countryCode ?? "RU").trim().toUpperCase();
	const parsed = cisCountryCodeSchema.safeParse(normalized);
	return CIS_COUNTRY_FISCAL_PROFILES[parsed.success ? parsed.data : "RU"];
}

export function getCisProfileByCurrency(
	currencyCode: string | null | undefined,
): CisCountryFiscalProfile {
	const normalized = (currencyCode ?? "RUB").trim().toUpperCase();
	const parsed = cisSixCurrencyCodeSchema.safeParse(normalized);
	const country = parsed.success ? CIS_CURRENCY_TO_COUNTRY[parsed.data] : "RU";
	return CIS_COUNTRY_FISCAL_PROFILES[country];
}

export function coerceMinorUnitsBigInt(
	value: bigint | number | string,
): bigint {
	if (typeof value === "bigint") {
		return value;
	}
	if (typeof value === "number") {
		if (!Number.isFinite(value) || !Number.isInteger(value)) {
			throw new RangeError(
				`Минорные единицы обязаны быть целым числом, получено: ${String(value)}`,
			);
		}
		return BigInt(value);
	}
	const trimmed = value.trim();
	if (!/^-?\d+$/.test(trimmed)) {
		throw new RangeError(
			`Минорные единицы в строковом формате обязаны состоять из цифр, получено: "${value}"`,
		);
	}
	return BigInt(trimmed);
}

/**
 * Half-up rounding of minor units to the country's cash rounding step (pure BigInt).
 */
export function roundCisCashMinorBigInt(
	minorUnits: bigint | number | string,
	currencyCode: CisSixCurrencyCode,
): bigint {
	const raw = coerceMinorUnitsBigInt(minorUnits);
	const profile = getCisProfileByCurrency(currencyCode);
	const step = profile.cashRoundingStepMinor;
	if (step <= 1n || raw === 0n) return raw;
	const isNegative = raw < 0n;
	const absVal = isNegative ? -raw : raw;
	const roundedAbs = ((absVal + step / 2n) / step) * step;
	return isNegative ? -roundedAbs : roundedAbs;
}

export interface FormatCisMoneyOptions {
	readonly locale?: string | undefined;
	readonly minorUnitDigits?: MinorUnitDigits | undefined;
	readonly displayFractionDigits?: MinorUnitDigits | undefined;
	readonly currencyDisplay?: "symbol" | "narrowSymbol" | "code" | undefined;
}

const MAX_FORMATTER_CACHE_SIZE = 128;
const cisFormatterCache = new Map<string, Intl.NumberFormat>();

function getCachedCisFormatter(
	locale: string,
	currencyCode: CisSixCurrencyCode,
	fractionDigits: MinorUnitDigits,
	currencyDisplay: "symbol" | "narrowSymbol" | "code",
): Intl.NumberFormat {
	const key = `${locale}|${currencyCode}|${fractionDigits}|${currencyDisplay}`;
	const cached = cisFormatterCache.get(key);
	if (cached) return cached;

	const safeLocale =
		Intl.NumberFormat.supportedLocalesOf([locale]).length > 0
			? locale
			: "ru-RU";
	const formatter = new Intl.NumberFormat(safeLocale, {
		style: "currency",
		currency: currencyCode,
		currencyDisplay,
		minimumFractionDigits: fractionDigits,
		maximumFractionDigits: fractionDigits,
	});

	if (cisFormatterCache.size >= MAX_FORMATTER_CACHE_SIZE) {
		const oldest = cisFormatterCache.keys().next().value;
		if (oldest !== undefined) {
			cisFormatterCache.delete(oldest);
		}
	}
	cisFormatterCache.set(key, formatter);
	return formatter;
}

/**
 * Formats exact BigInt minor units for all 6 CIS currencies (RUB/KZT/UZS/BYN/AMD/KGS)
 * via Intl.NumberFormat without IEEE-754 float precision loss even above Number.MAX_SAFE_INTEGER.
 */
export function formatCisMoneyBigInt(
	minorUnits: bigint | number | string,
	currencyCode: CisSixCurrencyCode = "RUB",
	options: FormatCisMoneyOptions = {},
): string {
	const parsedCode = cisSixCurrencyCodeSchema.safeParse(
		currencyCode.trim().toUpperCase(),
	);
	if (!parsedCode.success) {
		throw new RangeError(`Неподдерживаемая валюта СНГ: "${currencyCode}"`);
	}
	const code = parsedCode.data;
	const profile = getCisProfileByCurrency(code);
	const raw = coerceMinorUnitsBigInt(minorUnits);
	const locale = options.locale?.trim() || profile.defaultLocale;
	const effectiveMinorUnits = options.minorUnitDigits ?? profile.minorUnitDigits;
	const displayDigits =
		options.displayFractionDigits ?? profile.displayFractionDigits;
	const currencyDisplay = options.currencyDisplay ?? "symbol";

	const isNegative = raw < 0n;
	const absMinor = isNegative ? -raw : raw;
	const { majorWhole, majorFrac, effectiveDisplayDigits } =
		roundMinorUnitsHalfUpToDigits(absMinor, effectiveMinorUnits, displayDigits);
	const effectivelyNegative =
		isNegative && (majorWhole > 0n || majorFrac > 0n);

	const formatter = getCachedCisFormatter(
		locale,
		code,
		effectiveDisplayDigits,
		currencyDisplay,
	);
	const sampleParts = formatter.formatToParts(effectivelyNegative ? -1 : 1);
	const intFormatter = new Intl.NumberFormat(locale, { useGrouping: true });
	const formattedWhole = intFormatter.format(majorWhole);
	const formattedFrac =
		effectiveDisplayDigits > 0
			? majorFrac.toString().padStart(effectiveDisplayDigits, "0")
			: "";

	let output = "";
	for (const part of sampleParts) {
		if (part.type === "integer") {
			output += formattedWhole;
		} else if (part.type === "fraction") {
			output += formattedFrac;
		} else {
			output += part.value;
		}
	}
	return output;
}

/**
 * Parses a major currency string/number (e.g. "150 000,50" or "250000") into exact BigInt minor units.
 */
export function parseMajorToCisMinorBigInt(
	raw: string | number,
	currencyCode: CisSixCurrencyCode = "RUB",
): bigint {
	const parsedCode = cisSixCurrencyCodeSchema.safeParse(
		currencyCode.trim().toUpperCase(),
	);
	if (!parsedCode.success) {
		throw new RangeError(`Неподдерживаемая валюта СНГ: "${currencyCode}"`);
	}

	if (typeof raw === "number") {
		if (!Number.isFinite(raw)) {
			throw new RangeError(`Некорректная сумма: ${String(raw)}`);
		}
		const fixed = raw.toFixed(2);
		return parseMajorToCisMinorBigInt(fixed, parsedCode.data);
	}

	const trimmed = raw.trim().replace(/[\s\u00A0\u202F]+/g, "");
	if (!trimmed) {
		throw new RangeError("Пустая строка не может быть разобрана как сумма.");
	}
	const isNegative = trimmed.startsWith("-") || trimmed.startsWith("\u2212");
	const unsigned =
		isNegative || trimmed.startsWith("+") ? trimmed.slice(1) : trimmed;

	const normalized = unsigned.replace(",", ".");
	const parts = normalized.split(".");
	if (parts.length > 2) {
		throw new RangeError(`Некорректный формат денежной суммы: "${raw}"`);
	}
	const wholeStr = parts[0] ?? "";
	const fracStr = parts[1] ?? "";
	if (!/^\d+$/.test(wholeStr) || (fracStr.length > 0 && !/^\d+$/.test(fracStr))) {
		throw new RangeError(`Некорректные символы в денежной сумме: "${raw}"`);
	}
	if (fracStr.length > 2) {
		throw new RangeError(
			`Сумма "${raw}" содержит более 2 знаков после запятой.`,
		);
	}
	const absMinor =
		BigInt(wholeStr) * 100n + BigInt(fracStr.padEnd(2, "0"));
	if (absMinor === 0n) return 0n;
	return isNegative ? -absMinor : absMinor;
}

/**
 * Resolves a localized string from a PostgreSQL JSONB `translations` map with clean fallback.
 */
export function resolveLocalizedJsonbText(
	baseText: string,
	translations: Readonly<Record<string, string>> | null | undefined,
	targetLocale?: string | null,
	fallbackLocale: string = "ru",
): string {
	if (!translations || typeof translations !== "object") {
		return baseText;
	}
	const candidates: string[] = [];
	const pushLocaleCandidates = (loc: string | null | undefined) => {
		const trimmed = loc?.trim();
		if (!trimmed) return;
		candidates.push(trimmed);
		const lower = trimmed.toLowerCase();
		if (lower !== trimmed) candidates.push(lower);
		const langPrefix = lower.split(/[-_]/)[0];
		if (langPrefix && !candidates.includes(langPrefix)) {
			candidates.push(langPrefix);
		}
	};

	pushLocaleCandidates(targetLocale);
	pushLocaleCandidates(fallbackLocale);

	for (const candidate of candidates) {
		const found = translations[candidate];
		if (typeof found === "string" && found.trim().length > 0) {
			return found.trim();
		}
	}

	return baseText;
}
