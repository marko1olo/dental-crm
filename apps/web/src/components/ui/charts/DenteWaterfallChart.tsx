import React, { useMemo } from "react";
import { DenteComposedPnlChart, type ChartDataRow, type ChartSeriesSpec } from "./DenteLazyRecharts";

export type WaterfallStepKind = "inflow" | "outflow" | "subtotal" | "result";

export interface DenteWaterfallStep {
	readonly key: string;
	readonly label: string;
	readonly kind: WaterfallStepKind;
	/** Exact integer kopecks. Outflow magnitudes are subtracted from the running balance. */
	readonly valueKopecks: number;
	readonly description?: string | undefined;
}

export interface DenteWaterfallChartProps {
	readonly steps: readonly DenteWaterfallStep[];
	readonly height?: number | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly className?: string | undefined;
}

export interface WaterfallChartModel {
	readonly rows: readonly ChartDataRow[];
	readonly bars: readonly ChartSeriesSpec[];
	readonly hasData: boolean;
}

/**
 * Pure waterfall model builder in integer kopecks (Mandate 8bm).
 * Handles profitable, break-even, and negative-crossing P&L transitions
 * using stacked base offsets without float arithmetic.
 */
export function buildWaterfallChartModel(
	steps: readonly DenteWaterfallStep[],
): WaterfallChartModel {
	let runningKop = 0;

	const rows: ChartDataRow[] = steps.map((step) => {
		const rawKop = Number.isFinite(step.valueKopecks) ? Math.round(step.valueKopecks) : 0;

		let wfOffsetKopecks = 0;
		let inflowKopecks = 0;
		let outflowKopecks = 0;
		let subtotalKopecks = 0;
		let resultPositiveKopecks = 0;
		let deficitKopecks = 0;

		if (step.kind === "subtotal" || step.kind === "result") {
			runningKop = rawKop;
			if (rawKop >= 0) {
				if (step.kind === "result") {
					resultPositiveKopecks = rawKop;
				} else {
					subtotalKopecks = rawKop;
				}
			} else {
				deficitKopecks = rawKop;
			}
		} else if (step.kind === "inflow") {
			const delta = Math.abs(rawKop);
			const start = runningKop;
			const end = start + delta;
			runningKop = end;
			if (start >= 0 && end >= 0) {
				wfOffsetKopecks = start;
				inflowKopecks = delta;
			} else if (start < 0 && end <= 0) {
				wfOffsetKopecks = end;
				inflowKopecks = -delta;
			} else {
				// Crosses 0 upward
				wfOffsetKopecks = 0;
				deficitKopecks = start;
				inflowKopecks = end;
			}
		} else {
			// outflow
			const delta = Math.abs(rawKop);
			const start = runningKop;
			const end = start - delta;
			runningKop = end;
			if (start >= 0 && end >= 0) {
				wfOffsetKopecks = end;
				outflowKopecks = delta;
			} else if (start <= 0 && end <= 0) {
				wfOffsetKopecks = start;
				deficitKopecks = -delta;
			} else {
				// Crosses 0 downward: part above 0 + part below 0
				wfOffsetKopecks = 0;
				outflowKopecks = start;
				deficitKopecks = end;
			}
		}

		return {
			label: step.label,
			wfOffsetKopecks,
			inflowKopecks,
			outflowKopecks,
			subtotalKopecks,
			resultPositiveKopecks,
			deficitKopecks,
		};
	});

	const bars: readonly ChartSeriesSpec[] = [
		{ dataKey: "wfOffsetKopecks", label: "", color: "transparent", stackId: "waterfall" },
		{ dataKey: "inflowKopecks", label: "Выручка", color: "var(--chart-series-1)", stackId: "waterfall" },
		{ dataKey: "outflowKopecks", label: "Расходы и налоги", color: "var(--chart-negative)", stackId: "waterfall" },
		{ dataKey: "subtotalKopecks", label: "Промежуточный итог", color: "var(--chart-series-2)", stackId: "waterfall" },
		{ dataKey: "resultPositiveKopecks", label: "Чистая прибыль", color: "var(--chart-positive)", stackId: "waterfall" },
		{ dataKey: "deficitKopecks", label: "Убыток", color: "var(--chart-negative)", stackId: "waterfall" },
	];

	const hasData = steps.some((step) => Number.isFinite(step.valueKopecks) && Math.round(step.valueKopecks) !== 0);

	return { rows, bars, hasData };
}

/**
 * Canonical P&L Waterfall chart for DENTE Chart System 1.0.
 * Delegates rendering to lazy-loaded `<DenteComposedPnlChart>` (`chunk-analytics-charts`).
 */
export const DenteWaterfallChart: React.FC<DenteWaterfallChartProps> = ({
	steps,
	height = 250,
	showKopecks = false,
	disableAnimation,
	hiddenKeys,
	className = "",
}) => {
	const model = useMemo(() => buildWaterfallChartModel(steps), [steps]);

	return (
		<DenteComposedPnlChart
			data={model.rows}
			xKey="label"
			bars={model.bars}
			height={height}
			valueMode="kopecks"
			showKopecks={showKopecks}
			showZeroLine={true}
			hideZeroTooltipItems={true}
			disableAnimation={disableAnimation}
			hiddenKeys={hiddenKeys}
			className={className}
		/>
	);
};
