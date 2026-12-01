import { useEffect, useState } from "react";
import {
	formatKopecksRu,
	formatKopecksToRub,
	RU_MONEY_MINUS,
	RU_MONEY_NBSP,
	toExactKopecks,
} from "@dental/shared";
import {
	isLowSpecDevice,
	onCtActiveChange,
	onHardwareProfileChange,
	onPerfStateChange,
} from "../../../lib/hardwareCapabilities";
import { prefersReducedMotion } from "../../../motionPreference";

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
 * Formats integer/bigint kopecks strictly via @dental/shared money engine.
 * Preserves ",XX" when fractional kopecks are non-zero or `showKopecks` is true;
 * renders "—" for null/undefined/NaN.
 */
export function formatChartKopecks(
	kopecks: number | bigint | null | undefined,
	options: { readonly showKopecks?: boolean | undefined; readonly showSign?: boolean | undefined } = {},
): string {
	const { showKopecks = false, showSign = false } = options;
	if (kopecks === null || kopecks === undefined) return "—";
	if (typeof kopecks === "number" && (!Number.isFinite(kopecks) || Number.isNaN(kopecks))) {
		return "—";
	}

	const isPositive = typeof kopecks === "bigint" ? kopecks > 0n : kopecks > 0;
	const exact = typeof kopecks === "bigint" ? kopecks : toExactKopecks(Math.round(kopecks));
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
 * Compact axis formatter from BIGINT/integer kopecks ("0", "250К ₽", "1,2М ₽")
 * using exact integer division without IEEE-754 float `/ 100`.
 */
export function formatAxisKopecks(kopecks: number | bigint): string {
	if (typeof kopecks === "number" && !Number.isFinite(kopecks)) return "0";
	const bigKop =
		typeof kopecks === "bigint" ? kopecks : BigInt(Math.round(kopecks));
	if (bigKop === 0n) return "0";

	const isNegative = bigKop < 0n;
	const absKop = isNegative ? -bigKop : bigKop;
	const sign = isNegative ? RU_MONEY_MINUS : "";
	const kopDigits = absKop.toString();
	const wholeRub = kopDigits.length > 2 ? BigInt(kopDigits.slice(0, -2)) : 0n;

	if (wholeRub >= 1_000_000n) {
		const tenthsM = (wholeRub * 10n) / 1_000_000n;
		const intPart = tenthsM / 10n;
		const decPart = tenthsM % 10n;
		return decPart === 0n
			? `${sign}${intPart}М${RU_MONEY_NBSP}₽`
			: `${sign}${intPart},${decPart}М${RU_MONEY_NBSP}₽`;
	}
	if (wholeRub >= 1_000n) {
		const wholeK = wholeRub / 1_000n;
		return `${sign}${wholeK}К${RU_MONEY_NBSP}₽`;
	}
	return `${sign}${wholeRub}${RU_MONEY_NBSP}₽`;
}

export function formatChartPercent(valuePct: number): string {
	if (!Number.isFinite(valuePct)) return "0%";
	const rounded = Math.round(valuePct * 10) / 10;
	const formatted = Number.isInteger(rounded)
		? String(rounded)
		: rounded.toFixed(1).replace(".", ",");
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
