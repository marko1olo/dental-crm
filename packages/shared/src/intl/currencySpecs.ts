/**
 * packages/shared/src/intl/currencySpecs.ts
 *
 * Global multi-currency specifications and exact BigInt/integer minor-unit engine
 * for 0-decimal (JPY, KRW), 2-decimal (RUB, USD, EUR, KZT, UZS, ...), and
 * 3-decimal (KWD, BHD, OMR) currencies without IEEE-754 floating-point drift.
 */

import {
	CURRENCY_SPECS,
	type CurrencySpec,
	type MinorUnitDigits,
	minorUnitDigitsSchema,
	WORLD_CURRENCY_CODES,
	type WorldCurrencyCode,
	worldCurrencyCodeSchema,
} from "./currencySpecsData.js";

export {
	CURRENCY_SPECS,
	minorUnitDigitsSchema,
	WORLD_CURRENCY_CODES,
	worldCurrencyCodeSchema,
	type CurrencySpec,
	type MinorUnitDigits,
	type WorldCurrencyCode,
};

const WORLD_CURRENCY_SET: ReadonlySet<string> = new Set(WORLD_CURRENCY_CODES);

export const ISO_4217_CURRENCY_REGEX = /^[A-Z]{3}$/;

export function isIsoCurrencyCode(code: unknown): code is string {
	return typeof code === "string" && ISO_4217_CURRENCY_REGEX.test(code);
}

export function isSupportedCurrencyCode(code: string): code is WorldCurrencyCode {
	return WORLD_CURRENCY_SET.has(code.trim().toUpperCase());
}

export function findCurrencySpec(code: string | null | undefined): CurrencySpec | null {
	if (!code) return null;
	const normalized = code.trim().toUpperCase();
	const parsed = worldCurrencyCodeSchema.safeParse(normalized);
	return parsed.success ? CURRENCY_SPECS[parsed.data] : null;
}

export function getCurrencySpec(code: string): CurrencySpec {
	const spec = findCurrencySpec(code);
	if (!spec) {
		throw new Error(`Неподдерживаемый код валюты ISO 4217: "${code}".`);
	}
	return spec;
}

function pow10BigInt(digits: MinorUnitDigits): bigint {
	if (digits === 0) return 1n;
	if (digits === 2) return 100n;
	return 1000n;
}

function pow10Number(digits: MinorUnitDigits): number {
	if (digits === 0) return 1;
	if (digits === 2) return 100;
	return 1000;
}

function isValidGroupedNumber(parts: readonly string[]): boolean {
	if (parts.length < 2) return false;
	const first = parts[0];
	if (!first || !/^\d{1,3}$/.test(first)) return false;
	for (let i = 1; i < parts.length; i += 1) {
		const part = parts[i];
		if (!part || !/^\d{3}$/.test(part)) return false;
	}
	return true;
}

function parseNormalizedDecimalParts(
	unsignedRaw: string,
	minorDigits: MinorUnitDigits,
	originalInput: string,
): { readonly whole: string; readonly fraction: string } {
	const withoutSpaces = unsignedRaw.replace(/[\s\u00A0\u202F'_]+/g, "");
	if (!withoutSpaces || !/^[\d.,]+$/.test(withoutSpaces)) {
		throw new Error(`Некорректный формат денежной суммы: "${originalInput}".`);
	}

	const dotCount = (withoutSpaces.match(/\./g) ?? []).length;
	const commaCount = (withoutSpaces.match(/,/g) ?? []).length;

	let whole = "";
	let fraction = "";

	if (dotCount === 0 && commaCount === 0) {
		whole = withoutSpaces;
	} else if (dotCount > 0 && commaCount > 0) {
		const lastDot = withoutSpaces.lastIndexOf(".");
		const lastComma = withoutSpaces.lastIndexOf(",");
		const decimalSep = lastDot > lastComma ? "." : ",";
		const groupSep = decimalSep === "." ? "," : ".";
		const decSplit = withoutSpaces.split(decimalSep);
		if (decSplit.length !== 2) {
			throw new Error(`Некорректный десятичный разделитель в сумме: "${originalInput}".`);
		}
		const intPartRaw = decSplit[0] ?? "";
		const fracPartRaw = decSplit[1] ?? "";
		if (!fracPartRaw || !/^\d+$/.test(fracPartRaw)) {
			throw new Error(`Некорректная дробная часть в сумме: "${originalInput}".`);
		}
		if (intPartRaw.includes(groupSep)) {
			const groupParts = intPartRaw.split(groupSep);
			if (!isValidGroupedNumber(groupParts)) {
				throw new Error(`Некорректная группировка разрядов в сумме: "${originalInput}".`);
			}
			whole = groupParts.join("");
		} else {
			if (!/^\d+$/.test(intPartRaw)) {
				throw new Error(`Некорректная целая часть в сумме: "${originalInput}".`);
			}
			whole = intPartRaw;
		}
		fraction = fracPartRaw;
	} else if (dotCount > 1 || commaCount > 1) {
		const groupSep = dotCount > 1 ? "." : ",";
		const groupParts = withoutSpaces.split(groupSep);
		if (!isValidGroupedNumber(groupParts)) {
			throw new Error(`Некорректная группировка разрядов в сумме: "${originalInput}".`);
		}
		whole = groupParts.join("");
	} else {
		const sep = dotCount === 1 ? "." : ",";
		const parts = withoutSpaces.split(sep);
		const left = parts[0] ?? "";
		const right = parts[1] ?? "";
		if (!left || !right || !/^\d+$/.test(left) || !/^\d+$/.test(right)) {
			throw new Error(`Некорректный формат десятичной суммы: "${originalInput}".`);
		}

		if (minorDigits === 0) {
			if (sep === "," && right.length === 3 && left.length >= 1 && left.length <= 3) {
				whole = `${left}${right}`;
			} else {
				throw new Error(
					`Валюта без дробных единиц (${minorDigits} знаков) не допускает дробную часть: "${originalInput}".`,
				);
			}
		} else if (
			sep === "," &&
			minorDigits === 2 &&
			right.length === 3 &&
			left.length >= 1 &&
			left.length <= 3 &&
			!unsignedRaw.includes(" ") &&
			!unsignedRaw.includes("\u00A0")
		) {
			whole = `${left}${right}`;
		} else {
			whole = left;
			fraction = right;
		}
	}

	if (!/^\d+$/.test(whole)) {
		throw new Error(`Некорректная целая часть суммы: "${originalInput}".`);
	}
	if (fraction.length > minorDigits) {
		throw new Error(
			`Слишком много знаков после запятой (${fraction.length} > ${minorDigits}) в сумме "${originalInput}".`,
		);
	}

	return { whole, fraction };
}

/**
 * Parses a major-unit string (e.g. "1 500,50", "1,500.50", "12.345" for KWD, "1500" for JPY)
 * or finite number into exact BigInt minor units without IEEE-754 float drift.
 */
export function parseMajorInputToMinorUnits(
	raw: string | number,
	currencyCode: WorldCurrencyCode | string,
): bigint {
	const spec = getCurrencySpec(currencyCode);
	const digits = spec.minorUnitDigits;

	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || Number.isNaN(raw)) {
			throw new Error(`Денежная сумма должна быть конечным числом, получено: ${raw}.`);
		}
		const factor = pow10Number(digits);
		if (digits === 0) {
			if (!Number.isInteger(raw)) {
				throw new Error(
					`Валюта ${spec.code} не поддерживает дробные единицы, получено: ${raw}.`,
				);
			}
			return BigInt(raw);
		}
		const scaled = raw * factor;
		const rounded = Math.round(scaled);
		if (Math.abs(scaled - rounded) >= 1e-6) {
			throw new Error(
				`Сумма ${raw} для валюты ${spec.code} превышает точность ${digits} знаков после запятой.`,
			);
		}
		if (!Number.isSafeInteger(rounded)) {
			throw new Error(
				`Числовое значение ${raw} выходит за пределы безопасного диапазона целых чисел; передайте строку.`,
			);
		}
		return BigInt(rounded);
	}

	if (typeof raw !== "string") {
		throw new Error(`Ожидалась строка или число для суммы, получено: ${typeof raw}.`);
	}

	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		throw new Error("Пустая строка не может быть разобрана как денежная сумма.");
	}

	let isNegative = false;
	let unsigned = trimmed;
	if (unsigned.startsWith("-") || unsigned.startsWith("\u2212")) {
		isNegative = true;
		unsigned = unsigned.slice(1).trim();
	} else if (unsigned.startsWith("+")) {
		unsigned = unsigned.slice(1).trim();
	}

	if (!unsigned) {
		throw new Error(`Некорректная денежная сумма: "${raw}".`);
	}

	const { whole, fraction } = parseNormalizedDecimalParts(unsigned, digits, raw);
	const base = pow10BigInt(digits);
	const wholeBig = BigInt(whole);
	const fracBig = digits === 0 ? 0n : BigInt(fraction.padEnd(digits, "0"));
	const absMinor = wholeBig * base + fracBig;
	if (absMinor === 0n) return 0n;
	return isNegative ? -absMinor : absMinor;
}

/**
 * Converts major currency units (number or string) to exact BigInt minor units.
 */
export function majorToMinorUnits(
	amount: number | string,
	currencyCode: WorldCurrencyCode | string,
): bigint {
	return parseMajorInputToMinorUnits(amount, currencyCode);
}

/**
 * Converts integer minor units to major unit JS number (divided by 10^minorUnitDigits).
 * Validates integer inputs to catch accidental float contamination.
 */
export function minorToMajorNumber(
	minorUnits: number | bigint,
	currencyCode: WorldCurrencyCode | string,
): number {
	const spec = getCurrencySpec(currencyCode);
	const raw = typeof minorUnits === "bigint" ? Number(minorUnits) : minorUnits;
	if (typeof raw !== "number" || !Number.isFinite(raw) || Number.isNaN(raw)) {
		throw new Error(`Минорные единицы должны быть конечным числом, получено: ${minorUnits}.`);
	}
	if (typeof minorUnits === "number" && !Number.isInteger(minorUnits)) {
		throw new Error(
			`Минорные единицы должны быть целым числом, получено: ${minorUnits}.`,
		);
	}
	const factor = pow10Number(spec.minorUnitDigits);
	if (factor === 1) return raw === 0 ? 0 : raw;
	return raw === 0 ? 0 : raw / factor;
}

export interface FormatMinorMoneyOptions {
	readonly currencyCode?: WorldCurrencyCode | string | undefined;
	readonly locale?: string | undefined;
	readonly displayFractionDigits?: MinorUnitDigits | undefined;
	readonly currencyDisplay?: "symbol" | "narrowSymbol" | "code" | "name" | undefined;
}

const MAX_FORMATTER_CACHE = 256;
const numberFormatterCache = new Map<string, Intl.NumberFormat>();

function getCachedCurrencyFormatter(
	locale: string,
	currency: WorldCurrencyCode,
	fractionDigits: MinorUnitDigits,
	currencyDisplay: "symbol" | "narrowSymbol" | "code" | "name",
): Intl.NumberFormat {
	const cacheKey = `${locale}|${currency}|${fractionDigits}|${currencyDisplay}`;
	const existing = numberFormatterCache.get(cacheKey);
	if (existing) return existing;

	let formatter: Intl.NumberFormat;
	try {
		formatter = new Intl.NumberFormat(locale, {
			style: "currency",
			currency,
			currencyDisplay,
			minimumFractionDigits: fractionDigits,
			maximumFractionDigits: fractionDigits,
		});
	} catch (err: unknown) {
		console.warn(
			`[intl/currencySpecs] Invalid locale "${locale}" for Intl.NumberFormat, falling back to "en-US":`,
			err instanceof Error ? err.message : String(err),
		);
		formatter = new Intl.NumberFormat("en-US", {
			style: "currency",
			currency,
			currencyDisplay,
			minimumFractionDigits: fractionDigits,
			maximumFractionDigits: fractionDigits,
		});
	}

	if (numberFormatterCache.size >= MAX_FORMATTER_CACHE) {
		const oldestKey = numberFormatterCache.keys().next().value;
		if (oldestKey !== undefined) {
			numberFormatterCache.delete(oldestKey);
		}
	}
	numberFormatterCache.set(cacheKey, formatter);
	return formatter;
}

export function roundMinorUnitsHalfUpToDigits(
	absMinor: bigint,
	storageDigits: MinorUnitDigits,
	displayDigits: MinorUnitDigits,
): {
	readonly majorWhole: bigint;
	readonly majorFrac: bigint;
	readonly effectiveDisplayDigits: MinorUnitDigits;
} {
	if (displayDigits >= storageDigits) {
		const base = pow10BigInt(storageDigits);
		const scaleUp = 10n ** BigInt(displayDigits - storageDigits);
		return {
			majorWhole: absMinor / base,
			majorFrac: (absMinor % base) * scaleUp,
			effectiveDisplayDigits: displayDigits,
		};
	}

	const dropFactor = 10n ** BigInt(storageDigits - displayDigits);
	const roundedInDisplayUnits = (absMinor + dropFactor / 2n) / dropFactor;
	const displayBase = pow10BigInt(displayDigits);
	return {
		majorWhole: roundedInDisplayUnits / displayBase,
		majorFrac: roundedInDisplayUnits % displayBase,
		effectiveDisplayDigits: displayDigits,
	};
}

/**
 * Formats integer/bigint minor currency units via Intl.NumberFormat, respecting
 * currency minorUnitDigits (0/2/3), displayFractionDigits, and BCP-47 locale.
 */
export function formatMinorMoney(
	minorUnits: number | bigint,
	options?: FormatMinorMoneyOptions,
): string {
	const spec = getCurrencySpec(options?.currencyCode ?? "RUB");
	const locale = options?.locale?.trim() || spec.defaultLocale;
	const displayDigits = options?.displayFractionDigits ?? spec.defaultDisplayFractionDigits;
	const currencyDisplay = options?.currencyDisplay ?? "symbol";

	let rawBig: bigint;
	if (typeof minorUnits === "bigint") {
		rawBig = minorUnits;
	} else {
		if (!Number.isFinite(minorUnits) || Number.isNaN(minorUnits)) {
			throw new Error(`Минорные единицы должны быть конечным числом, получено: ${minorUnits}.`);
		}
		if (!Number.isInteger(minorUnits)) {
			throw new Error(`Минорные единицы должны быть целым числом, получено: ${minorUnits}.`);
		}
		rawBig = BigInt(minorUnits);
	}

	const isNegative = rawBig < 0n;
	const absMinor = isNegative ? -rawBig : rawBig;
	const { majorWhole, majorFrac, effectiveDisplayDigits } = roundMinorUnitsHalfUpToDigits(
		absMinor,
		spec.minorUnitDigits,
		displayDigits,
	);

	const formatter = getCachedCurrencyFormatter(
		locale,
		spec.code,
		effectiveDisplayDigits,
		currencyDisplay,
	);

	const combinedDisplayUnits =
		majorWhole * pow10BigInt(effectiveDisplayDigits) + majorFrac;

	if (combinedDisplayUnits <= BigInt(Number.MAX_SAFE_INTEGER)) {
		const signedUnits = isNegative ? -combinedDisplayUnits : combinedDisplayUnits;
		const numericMajor =
			effectiveDisplayDigits === 0
				? Number(signedUnits)
				: Number(signedUnits) / pow10Number(effectiveDisplayDigits);
		return formatter.format(numericMajor === 0 ? 0 : numericMajor);
	}

	const signedWhole = isNegative ? -majorWhole : majorWhole;
	const sampleParts = formatter.formatToParts(isNegative ? -1 : 1);
	const intFormatter = new Intl.NumberFormat(locale, { useGrouping: true });
	const formattedWhole = intFormatter.format(signedWhole).replace(/^-/, "");
	const fracPadded =
		effectiveDisplayDigits > 0
			? majorFrac.toString().padStart(effectiveDisplayDigits, "0")
			: "";

	let out = "";
	for (const part of sampleParts) {
		if (part.type === "integer") {
			out += formattedWhole;
		} else if (part.type === "fraction") {
			out += fracPadded;
		} else {
			out += part.value;
		}
	}
	return out;
}
