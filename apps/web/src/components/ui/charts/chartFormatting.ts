import { useEffect, useState } from "react";
import {
	findCurrencySpec,
	formatKopecksRu,
	formatKopecksToRub,
	formatMinorMoney,
	RU_MONEY_MINUS,
	RU_MONEY_NBSP,
	toExactKopecks,
	type WorldCurrencyCode,
} from "@dental/shared";
import { activeStaffUiLocaleState } from "../../../i18n/activeLocaleState";
import type { SupportedUiLocale } from "../../../i18n/types";
import {
	isLowSpecDevice,
	onCtActiveChange,
	onHardwareProfileChange,
	onPerfStateChange,
} from "../../../lib/hardwareCapabilities";
import { prefersReducedMotion } from "../../../motionPreference";

export interface ChartMoneyFormatOptions {
	readonly showKopecks?: boolean | undefined;
	readonly showSign?: boolean | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: SupportedUiLocale | string | undefined;
}

const PREFIX_SYMBOL_CURRENCIES: ReadonlySet<WorldCurrencyCode> = new Set([
	"USD",
	"GBP",
	"JPY",
	"KRW",
	"CAD",
	"ILS",
]);

function resolveActiveChartLocaleAndCurrency(options?: {
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: SupportedUiLocale | string | undefined;
}): {
	readonly locale: string;
	readonly currencyCode: WorldCurrencyCode;
	readonly isDefaultRuRub: boolean;
} {
	const locale = options?.locale?.trim() || activeStaffUiLocaleState.current || "ru-RU";
	const currencyCode = options?.currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	return {
		locale,
		currencyCode,
		isDefaultRuRub: locale === "ru-RU" && currencyCode === "RUB",
	};
}

function usesCommaDecimal(locale: string): boolean {
	const lower = locale.toLowerCase();
	return (
		lower.startsWith("ru") ||
		lower.startsWith("kk") ||
		lower.startsWith("de") ||
		lower.startsWith("es") ||
		lower.startsWith("uz")
	);
}

function usesCyrillicCompactSuffix(locale: string): boolean {
	const lower = locale.toLowerCase();
	return lower.startsWith("ru") || lower.startsWith("kk");
}

function attachCompactCurrencySymbol(
	signedNumberWithSuffix: string,
	currencyCode: WorldCurrencyCode,
	locale: string,
): string {
	const spec = findCurrencySpec(currencyCode);
	const symbol = spec?.symbol ?? "₽";
	const isNegative = signedNumberWithSuffix.startsWith(RU_MONEY_MINUS);
	const unsigned = isNegative
		? signedNumberWithSuffix.slice(RU_MONEY_MINUS.length)
		: signedNumberWithSuffix;
	const sign = isNegative ? RU_MONEY_MINUS : "";

	if (PREFIX_SYMBOL_CURRENCIES.has(currencyCode) && locale.toLowerCase().startsWith("en")) {
		return `${sign}${symbol}${unsigned}`;
	}
	return `${sign}${unsigned}${RU_MONEY_NBSP}${symbol}`;
}

function resolveAverageUnitWords(locale: string): {
	readonly thousand: string;
	readonly million: string;
	readonly compactAttached: boolean;
} {
	const lower = locale.toLowerCase();
	if (lower.startsWith("kk")) {
		return { thousand: "мың", million: "млн", compactAttached: false };
	}
	if (lower.startsWith("uz")) {
		return { thousand: "ming", million: "mln", compactAttached: false };
	}
	if (lower.startsWith("de")) {
		return { thousand: "Tsd.", million: "Mio.", compactAttached: false };
	}
	if (lower.startsWith("es")) {
		return { thousand: "mil", million: "mill.", compactAttached: false };
	}
	if (lower.startsWith("ar")) {
		return { thousand: "ألف", million: "مليون", compactAttached: false };
	}
	if (lower.startsWith("en")) {
		return { thousand: "K", million: "M", compactAttached: true };
	}
	return { thousand: "тыс.", million: "млн", compactAttached: false };
}

function minorDivisorForCurrency(currencyCode: WorldCurrencyCode): bigint {
	const digits = findCurrencySpec(currencyCode)?.minorUnitDigits ?? 2;
	if (digits === 0) return 1n;
	if (digits === 3) return 1_000n;
	return 100n;
}

export const CHART_SERIES_VARS: readonly string[] = [
	"var(--chart-series-1)",
	"var(--chart-series-2)",
	"var(--chart-series-3)",
	"var(--chart-series-4)",
	"var(--chart-series-5)",
];

export function resolveSeriesColor(index: number, explicitColor?: string | undefined): string {
	if (explicitColor) return explicitColor;
	return CHART_SERIES_VARS[Math.abs(index) % CHART_SERIES_VARS.length] ?? "var(--chart-series-1)";
}

/**
 * Formats integer/bigint minor units strictly via @dental/shared money engine.
 * Respects active clinic currency & UI locale from `activeStaffUiLocaleState`
 * (100% identical to Russian ruble formatting for default `ru-RU + RUB`).
 * Preserves fractional digits when non-zero or `showKopecks` is true;
 * renders "—" for null/undefined/NaN.
 */
export function formatChartKopecks(
	kopecks: number | bigint | null | undefined,
	options: ChartMoneyFormatOptions = {},
): string {
	const { showKopecks = false, showSign = false } = options;
	if (kopecks === null || kopecks === undefined) return "—";
	if (typeof kopecks === "number" && (!Number.isFinite(kopecks) || Number.isNaN(kopecks))) {
		return "—";
	}

	const { locale, currencyCode, isDefaultRuRub } = resolveActiveChartLocaleAndCurrency(options);
	const isPositive = typeof kopecks === "bigint" ? kopecks > 0n : kopecks > 0;
	const exact = typeof kopecks === "bigint" ? kopecks : toExactKopecks(Math.round(kopecks));

	if (!isDefaultRuRub) {
		const spec = findCurrencySpec(currencyCode);
		if (spec) {
			const minorBig = typeof exact === "bigint" ? exact : BigInt(Math.round(exact));
			let displayFractionDigits = spec.defaultDisplayFractionDigits;
			if (showKopecks) {
				displayFractionDigits = spec.minorUnitDigits;
			} else if (spec.minorUnitDigits === 0) {
				displayFractionDigits = 0;
			} else {
				const divisor = spec.minorUnitDigits === 3 ? 1_000n : 100n;
				if (minorBig % divisor === 0n) {
					displayFractionDigits = 0;
				} else {
					displayFractionDigits = spec.minorUnitDigits;
				}
			}
			const formattedIntl = formatMinorMoney(minorBig, {
				currencyCode: spec.code,
				locale,
				displayFractionDigits,
				currencyDisplay: spec.symbol === spec.code ? "code" : "symbol",
			});
			if (
				showSign &&
				isPositive &&
				!formattedIntl.startsWith("+") &&
				!formattedIntl.startsWith(RU_MONEY_MINUS) &&
				!formattedIntl.startsWith("-")
			) {
				return `+${formattedIntl}`;
			}
			return formattedIntl;
		}
	}

	const formatted =
		typeof exact === "bigint" ? formatKopecksToRub(exact) : formatKopecksRu(exact);

	const normalized = showKopecks
		? formatted
		: formatted.replace(/,00(?=\u00a0?₽)/, "");

	if (showSign && isPositive && !normalized.startsWith(RU_MONEY_MINUS)) {
		return `+${normalized}`;
	}
	return normalized;
}

/**
 * Compact axis formatter from BIGINT/integer minor units ("0", "250К ₽", "1,5М ₽", "$250K", "250К ₸")
 * using exact integer division without IEEE-754 float `/ 100`.
 */
export function formatAxisKopecks(
	kopecks: number | bigint,
	options?: {
		readonly currencyCode?: WorldCurrencyCode | undefined;
		readonly locale?: SupportedUiLocale | string | undefined;
	},
): string {
	if (typeof kopecks === "number" && !Number.isFinite(kopecks)) return "0";
	const bigMinor =
		typeof kopecks === "bigint" ? kopecks : BigInt(Math.round(kopecks));
	if (bigMinor === 0n) return "0";

	const { locale, currencyCode } = resolveActiveChartLocaleAndCurrency(options);
	const isNegative = bigMinor < 0n;
	const absMinor = isNegative ? -bigMinor : bigMinor;
	const sign = isNegative ? RU_MONEY_MINUS : "";
	const wholeMajor = absMinor / minorDivisorForCurrency(currencyCode);
	const decSep = usesCommaDecimal(locale) ? "," : ".";
	const isRuRub = locale.toLowerCase().startsWith("ru") && currencyCode === "RUB";
	const kSuffix = isRuRub ? `${RU_MONEY_NBSP}тыс.` : usesCyrillicCompactSuffix(locale) ? "К" : "K";
	const mSuffix = isRuRub ? `${RU_MONEY_NBSP}млн` : usesCyrillicCompactSuffix(locale) ? "М" : "M";

	if (wholeMajor >= 1_000_000n) {
		const tenthsM = (wholeMajor * 10n) / 1_000_000n;
		const intPart = tenthsM / 10n;
		const decPart = tenthsM % 10n;
		const body =
			decPart === 0n
				? `${sign}${intPart}${mSuffix}`
				: `${sign}${intPart}${decSep}${decPart}${mSuffix}`;
		return attachCompactCurrencySymbol(body, currencyCode, locale);
	}
	if (wholeMajor >= 1_000n) {
		const wholeK = wholeMajor / 1_000n;
		return attachCompactCurrencySymbol(`${sign}${wholeK}${kSuffix}`, currencyCode, locale);
	}
	return attachCompactCurrencySymbol(`${sign}${wholeMajor}`, currencyCode, locale);
}

/**
 * Formats integer/bigint minor units in natural localized words
 * ("57 тыс. ₽", "1,5 млн ₽", "57 мың ₸", "$57K", "57 ألف AED") for average/reference pills.
 */
export function formatAverageReferenceKopecks(
	kopecks: number | bigint,
	options?: {
		readonly currencyCode?: WorldCurrencyCode | undefined;
		readonly locale?: SupportedUiLocale | string | undefined;
	},
): string {
	const { locale, currencyCode } = resolveActiveChartLocaleAndCurrency(options);
	if (typeof kopecks === "number" && !Number.isFinite(kopecks)) {
		return attachCompactCurrencySymbol("0", currencyCode, locale);
	}
	const bigMinor =
		typeof kopecks === "bigint" ? kopecks : BigInt(Math.round(kopecks));
	if (bigMinor === 0n) {
		return attachCompactCurrencySymbol("0", currencyCode, locale);
	}

	const isNegative = bigMinor < 0n;
	const absMinor = isNegative ? -bigMinor : bigMinor;
	const sign = isNegative ? RU_MONEY_MINUS : "";
	const wholeMajor = absMinor / minorDivisorForCurrency(currencyCode);
	const decSep = usesCommaDecimal(locale) ? "," : ".";
	const units = resolveAverageUnitWords(locale);

	if (wholeMajor >= 1_000_000n) {
		const tenthsM = (wholeMajor * 10n + 500_000n) / 1_000_000n;
		const intPart = tenthsM / 10n;
		const decPart = tenthsM % 10n;
		const numStr = decPart === 0n ? `${sign}${intPart}` : `${sign}${intPart}${decSep}${decPart}`;
		const withUnit = units.compactAttached
			? `${numStr}${units.million}`
			: `${numStr}${RU_MONEY_NBSP}${units.million}`;
		return attachCompactCurrencySymbol(withUnit, currencyCode, locale);
	}
	if (wholeMajor >= 1_000n) {
		const roundedK = (wholeMajor + 500n) / 1_000n;
		const withUnit = units.compactAttached
			? `${sign}${roundedK}${units.thousand}`
			: `${sign}${roundedK}${RU_MONEY_NBSP}${units.thousand}`;
		return attachCompactCurrencySymbol(withUnit, currencyCode, locale);
	}
	return attachCompactCurrencySymbol(`${sign}${wholeMajor}`, currencyCode, locale);
}

/**
 * Formats a major-unit number in natural localized compact words ("57 тыс. ₽", "1,5 млн ₽").
 */
export function formatCompactRublesRu(rubles: number): string {
	const { locale, currencyCode } = resolveActiveChartLocaleAndCurrency();
	if (!Number.isFinite(rubles)) {
		return attachCompactCurrencySymbol("0", currencyCode, locale);
	}
	const divisor = minorDivisorForCurrency(currencyCode);
	return formatAverageReferenceKopecks(BigInt(Math.round(rubles)) * divisor, {
		currencyCode,
		locale,
	});
}

/**
 * Compact bar value label formatter from BIGINT/integer minor units ("34,4К", "−12,7К", "1,5М", "34.4K").
 * Keeps labels readable above/below narrow bars on both 1440px and 390px viewports.
 */
export function formatCompactBarKopecks(
	kopecks: number | bigint,
	options?: {
		readonly currencyCode?: WorldCurrencyCode | undefined;
		readonly locale?: SupportedUiLocale | string | undefined;
	},
): string {
	if (typeof kopecks === "number" && !Number.isFinite(kopecks)) return "0";
	const bigMinor =
		typeof kopecks === "bigint" ? kopecks : BigInt(Math.round(kopecks));
	if (bigMinor === 0n) return "0";

	const { locale, currencyCode } = resolveActiveChartLocaleAndCurrency(options);
	const isNegative = bigMinor < 0n;
	const absMinor = isNegative ? -bigMinor : bigMinor;
	const sign = isNegative ? RU_MONEY_MINUS : "";
	const wholeMajor = absMinor / minorDivisorForCurrency(currencyCode);
	const decSep = usesCommaDecimal(locale) ? "," : ".";
	const kSuffix = usesCyrillicCompactSuffix(locale) ? "К" : "K";
	const mSuffix = usesCyrillicCompactSuffix(locale) ? "М" : "M";

	if (wholeMajor >= 1_000_000n) {
		const tenthsM = (wholeMajor * 10n + 500_000n) / 1_000_000n;
		const intPart = tenthsM / 10n;
		const decPart = tenthsM % 10n;
		return decPart === 0n
			? `${sign}${intPart}${mSuffix}`
			: `${sign}${intPart}${decSep}${decPart}${mSuffix}`;
	}
	if (wholeMajor >= 100_000n) {
		const roundedK = (wholeMajor + 500n) / 1_000n;
		return `${sign}${roundedK}${kSuffix}`;
	}
	if (wholeMajor >= 1_000n) {
		const tenthsK = (wholeMajor * 10n + 500n) / 1_000n;
		const intPart = tenthsK / 10n;
		const decPart = tenthsK % 10n;
		return decPart === 0n
			? `${sign}${intPart}${kSuffix}`
			: `${sign}${intPart}${decSep}${decPart}${kSuffix}`;
	}
	return `${sign}${wholeMajor}`;
}

export function formatChartNumber(
	value: number,
	options?: {
		readonly locale?: string | undefined;
		readonly maximumFractionDigits?: number | undefined;
	},
): string {
	if (!Number.isFinite(value)) return "—";
	const locale = options?.locale?.trim() || activeStaffUiLocaleState.current || "ru-RU";
	if (options?.maximumFractionDigits !== undefined) {
		return value.toLocaleString(locale, {
			maximumFractionDigits: options.maximumFractionDigits,
		});
	}
	return value.toLocaleString(locale);
}

export function formatChartPercent(
	valuePct: number,
	locale?: string | undefined,
): string {
	if (!Number.isFinite(valuePct)) return "0%";
	const rounded = Math.round(valuePct * 10) / 10;
	const resolvedLocale = locale?.trim() || activeStaffUiLocaleState.current || "ru-RU";
	const decSep = usesCommaDecimal(resolvedLocale) ? "," : ".";
	const formatted = Number.isInteger(rounded)
		? String(rounded)
		: rounded.toFixed(1).replace(".", decSep);
	return `${formatted}%`;
}

export function readIsLowSpecChartMode(): boolean {
	if (typeof document !== "undefined" && document.documentElement) {
		const el = document.documentElement;
		if (
			el.classList.contains("low-spec-mode") ||
			el.getAttribute("data-low-spec") === "true"
		) {
			return true;
		}
	}
	return isLowSpecDevice() || prefersReducedMotion();
}

/**
 * Reactive hook tracking `.low-spec-mode`, hardware capability state, and reduced motion.
 * Used to disable Recharts path animations (`isAnimationActive={!isLowSpec}`) on 4GB/Celeron PCs.
 */
export function useChartLowSpecMode(): boolean {
	const [isLowSpec, setIsLowSpec] = useState<boolean>(() => readIsLowSpecChartMode());

	useEffect(() => {
		const sync = () => {
			setIsLowSpec(readIsLowSpecChartMode());
		};
		sync();

		const unsubPerf = onPerfStateChange(sync);
		const unsubCt = onCtActiveChange(sync);
		const unsubProfile = onHardwareProfileChange(sync);

		let observer: MutationObserver | null = null;
		if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
			observer = new MutationObserver(sync);
			observer.observe(document.documentElement, {
				attributes: true,
				attributeFilter: ["class", "data-low-spec", "data-hardware-tier", "data-perf-tier"],
			});
		}

		return () => {
			unsubPerf();
			unsubCt();
			unsubProfile();
			observer?.disconnect();
		};
	}, []);

	return isLowSpec;
}
