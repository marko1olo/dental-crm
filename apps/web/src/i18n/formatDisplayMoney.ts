import {
	formatMinorMoney,
	getCurrencySpec,
	majorToMinorUnits,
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
