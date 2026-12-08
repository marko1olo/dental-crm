import React, { useMemo } from "react";
import {
	DenteComposedPnlChart,
	type ChartDataRow,
	type ChartSeriesSpec,
	type WaterfallConnectorSegment,
} from "./DenteLazyRecharts";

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
	readonly showValueLabels?: boolean | undefined;
	readonly showConnectors?: boolean | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly className?: string | undefined;
}

export interface WaterfallChartModel {
	readonly rows: readonly ChartDataRow[];
	readonly bars: readonly ChartSeriesSpec[];
	readonly connectors: readonly WaterfallConnectorSegment[];
	readonly hasData: boolean;
}

/**
 * Pure waterfall model builder in integer kopecks (Mandate 8bm).
 * Handles profitable, break-even, and negative-crossing P&L transitions
 * using stacked base offsets without float arithmetic, plus step connectors.
 */
export function buildWaterfallChartModel(
	steps: readonly DenteWaterfallStep[],
): WaterfallChartModel {
	let runningKop = 0;
	const runningEnds: number[] = [];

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
				wfOffsetKopecks = 0;
				deficitKopecks = start;
				inflowKopecks = end;
			}
		} else {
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
				wfOffsetKopecks = 0;
				outflowKopecks = start;
				deficitKopecks = end;
			}
		}

		runningEnds.push(runningKop);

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

	const connectors: WaterfallConnectorSegment[] = [];
	for (let i = 0; i < steps.length - 1; i++) {
		const curr = steps[i];
		const next = steps[i + 1];
		const level = runningEnds[i];
		if (curr && next && level !== undefined) {
			connectors.push({
				fromX: curr.label,
				toX: next.label,
				y: level,
			});
		}
	}

	const bars: readonly ChartSeriesSpec[] = [
		{ dataKey: "wfOffsetKopecks", label: "", color: "transparent", stackId: "waterfall" },
		{ dataKey: "inflowKopecks", label: "Выручка", color: "var(--chart-series-1)", stackId: "waterfall" },
		{ dataKey: "outflowKopecks", label: "Расходы и налоги", color: "var(--chart-negative)", stackId: "waterfall" },
		{ dataKey: "subtotalKopecks", label: "Промежуточный итог", color: "var(--chart-series-2)", stackId: "waterfall" },
		{ dataKey: "resultPositiveKopecks", label: "Чистая прибыль", color: "var(--chart-positive)", stackId: "waterfall" },
		{ dataKey: "deficitKopecks", label: "Убыток", color: "var(--chart-negative)", stackId: "waterfall" },
	];

	const hasData = steps.some((step) => Number.isFinite(step.valueKopecks) && Math.round(step.valueKopecks) !== 0);

	return { rows, bars, connectors, hasData };
}

/**
 * Canonical P&L Waterfall chart for DENTE Chart System 2.0.
 * Delegates rendering to lazy-loaded `<DenteComposedPnlChart>` (`chunk-analytics-charts`).
 */
export const DenteWaterfallChart: React.FC<DenteWaterfallChartProps> = ({
	steps,
	height = 250,
	showKopecks = false,
	showValueLabels = true,
	showConnectors = true,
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
			showValueLabels={showValueLabels}
			isWaterfall={true}
			waterfallConnectors={showConnectors ? model.connectors : undefined}
			disableAnimation={disableAnimation}
			hiddenKeys={hiddenKeys}
			className={className}
		/>
	);
};
