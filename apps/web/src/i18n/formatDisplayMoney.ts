import {
	formatMinorMoney,
	getCurrencySpec,
	majorToMinorUnits,
	minorToMajorNumber,
	parseMajorInputToMinorUnits,
	type MinorUnitDigits,
	type WorldCurrencyCode,
} from "@dental/shared";
import { activeStaffUiLocaleState } from "./activeLocaleState.js";

export interface FormatDisplayMoneyOptions {
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
	readonly displayFractionDigits?: MinorUnitDigits | undefined;
	readonly trimWholeFraction?: boolean | undefined;
}

const MAX_SAFE_MAJOR_ABS = 1e15;

function resolveMoneyContext(options?: FormatDisplayMoneyOptions): {
	readonly currencyCode: WorldCurrencyCode;
	readonly locale: string;
} {
	const currencyCode: WorldCurrencyCode =
		options?.currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	const spec = getCurrencySpec(currencyCode);
	const locale =
		options?.locale?.trim() ||
		(currencyCode === activeStaffUiLocaleState.currencyCode
			? activeStaffUiLocaleState.current
			: "") ||
		spec.defaultLocale;
	return { currencyCode, locale };
}

function resolveDisplayFractionDigits(
	minorUnits: bigint,
	currencyCode: WorldCurrencyCode,
	options?: FormatDisplayMoneyOptions,
): MinorUnitDigits {
	if (options?.displayFractionDigits !== undefined) {
		return options.displayFractionDigits;
	}
	const spec = getCurrencySpec(currencyCode);
	if (options?.trimWholeFraction && spec.minorUnitDigits > 0) {
		const divisor = spec.minorUnitDigits === 3 ? 1000n : 100n;
		if (minorUnits % divisor === 0n) {
			return 0;
		}
		return spec.minorUnitDigits;
	}
	return spec.defaultDisplayFractionDigits;
}

/**
 * Formats integer/bigint minor units (kopecks/fils/yen) via shared Intl currency engine.
 * Preserves currency minor digits (0 for JPY, 2 for RUB/USD/EUR, 3 for KWD/BHD/OMR).
 */
export function formatMinorDisplayMoney(
	minorUnits: number | bigint | null | undefined,
	options?: FormatDisplayMoneyOptions,
): string {
	const { currencyCode, locale } = resolveMoneyContext(options);
	const spec = getCurrencySpec(currencyCode);
	let rawBig: bigint;
	if (typeof minorUnits === "bigint") {
		rawBig = minorUnits;
	} else if (typeof minorUnits === "number" && Number.isFinite(minorUnits)) {
		rawBig = BigInt(Math.round(minorUnits));
	} else {
		rawBig = 0n;
	}
	const displayFractionDigits = resolveDisplayFractionDigits(rawBig, currencyCode, options);
	return formatMinorMoney(rawBig, {
		currencyCode,
		locale,
		displayFractionDigits,
		currencyDisplay: spec.symbol === spec.code ? "code" : "symbol",
	});
}

/**
 * Formats integer/bigint minor units cleanly, trimming trailing whole-unit zeros (.00 / .000).
 * Canonical SSOT compact wrapper for multi-currency facades (avoids duplicate formatKopecks* clones).
 */
export function formatCompactMinorDisplayMoney(
	minorUnits: number | bigint | null | undefined,
	options?: FormatDisplayMoneyOptions,
): string {
	return formatMinorDisplayMoney(minorUnits, {
		...options,
		trimWholeFraction: options?.trimWholeFraction ?? true,
	});
}

/**
 * Formats major currency units (number or bigint) strictly through exact BigInt minor units.
 * Avoids IEEE-754 float drift and never leaks hardcoded ruble symbols on non-RUB currencies.
 */
export function formatMajorDisplayMoney(
	majorAmount: number | bigint | null | undefined,
	options?: FormatDisplayMoneyOptions,
): string {
	const { currencyCode, locale } = resolveMoneyContext(options);
	const spec = getCurrencySpec(currencyCode);
	let minorUnits: bigint;
	if (typeof majorAmount === "bigint") {
		const base = spec.minorUnitDigits === 0 ? 1n : spec.minorUnitDigits === 3 ? 1000n : 100n;
		minorUnits = majorAmount * base;
	} else if (
		typeof majorAmount === "number" &&
		Number.isFinite(majorAmount) &&
		Math.abs(majorAmount) <= MAX_SAFE_MAJOR_ABS
	) {
		const fixedStr = majorAmount.toFixed(spec.minorUnitDigits);
		minorUnits = majorToMinorUnits(fixedStr === "-0" || fixedStr === "-0.00" || fixedStr === "-0.000" ? "0" : fixedStr, currencyCode);
	} else {
		minorUnits = 0n;
	}
	return formatMinorDisplayMoney(minorUnits, {
		...options,
		currencyCode,
		locale,
	});
}

const NUMERIC_AMOUNT_CANDIDATE_RE = /^[+\-\u2212]?[\d\s\u00a0\u202f'_.,]+$/;

/**
 * Formats a pre-formatted numeric string (e.g. "1 200", "1,200.50", "12.345") in the active currency.
 * Preserves non-numeric strings for RUB, and strips stray "₽" markers on non-RUB currencies.
 */
export function formatMajorStringDisplayMoney(
	rawValue: string,
	options?: FormatDisplayMoneyOptions,
): string {
	const { currencyCode, locale } = resolveMoneyContext(options);
	const trimmed = rawValue.trim();
	const stripped = trimmed.replace(/₽/g, "").trim();
	if (stripped.length > 0 && NUMERIC_AMOUNT_CANDIDATE_RE.test(stripped) && /\d/.test(stripped)) {
		const isSimpleDecimal =
			/^[+\-\u2212]?(?:\d+(?:[\s\u00a0\u202f'_]\d{3})*|\d+)(?:[.,]\d+)?$/.test(stripped) &&
			!(stripped.includes(".") && stripped.includes(","));
		const spec = getCurrencySpec(currencyCode);
		const fracDigits = /[.,](\d+)$/.exec(stripped)?.[1]?.length ?? 0;
		if (fracDigits <= spec.minorUnitDigits || !isSimpleDecimal) {
			const minorUnits = parseMajorInputToMinorUnits(stripped, currencyCode);
			return formatMinorDisplayMoney(minorUnits, {
				...options,
				currencyCode,
				locale,
			});
		}
		const normalized = Number(
			stripped.replace(/[\s\u00a0\u202f'_]+/g, "").replace(/\u2212/g, "-").replace(",", "."),
		);
		if (Number.isFinite(normalized)) {
			return formatMajorDisplayMoney(normalized, {
				...options,
				currencyCode,
				locale,
			});
		}
	}
	if (currencyCode === "RUB") {
		return trimmed.includes("₽") ? trimmed : `${trimmed} ₽`;
	}
	return stripped;
}

export interface CurrencyInputMeta {
	readonly currencyCode: WorldCurrencyCode;
	readonly symbol: string;
	readonly minorUnitDigits: MinorUnitDigits;
	readonly displayFractionDigits: MinorUnitDigits;
	readonly step: "1" | "0.01" | "0.001";
	readonly placeholder: "0" | "0.00" | "0.000";
	readonly example: string;
	readonly inputMode: "numeric" | "decimal";
}

/**
 * Returns HTML input step/placeholder/symbol metadata for the active currency.
 * Uses defaultDisplayFractionDigits for UX ergonomics (JPY/KRW/UZS/AMD = 0, KWD/BHD/OMR = 3, RUB/EUR/USD = 2)
 * while retaining decimal inputMode whenever storage minorUnitDigits > 0.
 */
export function getCurrencyInputMeta(
	currencyCode?: WorldCurrencyCode | undefined,
): CurrencyInputMeta {
	const resolvedCurrency: WorldCurrencyCode =
		currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	const spec = getCurrencySpec(resolvedCurrency);
	const displayDigits = spec.defaultDisplayFractionDigits;
	const inputDigits = spec.minorUnitDigits;
	const step: CurrencyInputMeta["step"] =
		inputDigits === 0 ? "1" : inputDigits === 3 ? "0.001" : "0.01";
	const placeholder: CurrencyInputMeta["placeholder"] =
		displayDigits === 0 ? "0" : displayDigits === 3 ? "0.000" : "0.00";
	const example =
		displayDigits === 0
			? "1 500"
			: displayDigits === 3
				? "12.345"
				: "1 250,50";
	return {
		currencyCode: spec.code,
		symbol: spec.symbol,
		minorUnitDigits: spec.minorUnitDigits,
		displayFractionDigits: displayDigits,
		step,
		placeholder,
		example,
		inputMode: inputDigits === 0 ? "numeric" : "decimal",
	};
}

export type NonNegativeMajorDraftResult =
	| { readonly kind: "empty" }
	| { readonly kind: "valid"; readonly minorUnits: bigint; readonly majorAmount: number }
	| { readonly kind: "invalid" };

/**
 * Strictly parses a non-negative major-unit input draft using exact BigInt minor units
 * and currency minorUnitDigits (0 for JPY/KRW, 2 for RUB/EUR/USD/UZS, 3 for KWD/BHD/OMR).
 */
export function parseNonNegativeMajorDraft(
	raw: string,
	currencyCode?: WorldCurrencyCode | undefined,
): NonNegativeMajorDraftResult {
	if (raw.trim() === "") return { kind: "empty" };
	const resolvedCurrency: WorldCurrencyCode =
		currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	try {
		const minorUnits = parseMajorInputToMinorUnits(raw, resolvedCurrency);
		if (minorUnits < 0n || minorUnits > BigInt(Number.MAX_SAFE_INTEGER)) {
			return { kind: "invalid" };
		}
		return {
			kind: "valid",
			minorUnits,
			majorAmount: minorToMajorNumber(minorUnits, resolvedCurrency),
		};
	} catch {
		return { kind: "invalid" };
	}
}
