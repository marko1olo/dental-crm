import React, { Suspense } from "react";
import { lazyWithRetry } from "../../../lib/lazyWithRetry";
import { DenteSkeleton } from "../DenteSkeleton";
import { useChartLowSpecMode } from "./chartFormatting";
import type {
	DenteAreaChartProps,
	DenteBarChartProps,
	DenteComposedPnlChartProps,
	DenteDonutChartProps,
} from "./DenteRechartsImpl";

export type {
	ChartDataRow,
	ChartDatumValue,
	ChartSeriesSpec,
	DenteAreaChartProps,
	DenteBarChartProps,
	DenteComposedPnlChartProps,
	DenteDonutChartProps,
	DenteDonutDatum,
	WaterfallConnectorSegment,
} from "./DenteRechartsImpl";

const LazyAreaChart = lazyWithRetry(() =>
	import("./DenteRechartsImpl").then((m) => ({ default: m.DenteAreaChartInner })),
);

const LazyBarChart = lazyWithRetry(() =>
	import("./DenteRechartsImpl").then((m) => ({ default: m.DenteBarChartInner })),
);

const LazyComposedPnlChart = lazyWithRetry(() =>
	import("./DenteRechartsImpl").then((m) => ({ default: m.DenteComposedPnlChartInner })),
);

const LazyDonutChart = lazyWithRetry(() =>
	import("./DenteRechartsImpl").then((m) => ({ default: m.DenteDonutChartInner })),
);

const ChartSuspenseFallback: React.FC<{ readonly height?: number | undefined }> = ({
	height = 240,
}) => (
	<div style={{ minHeight: height }} className="w-full py-2">
		<DenteSkeleton variant="card" />
	</div>
);

/**
 * Lazy-loaded Recharts AreaChart wrapper (`chunk-analytics-charts`).
 * Automatically disables SVG path animations on `.low-spec-mode` / 4GB RAM devices.
 */
export const DenteAreaChart: React.FC<DenteAreaChartProps> = ({
	disableAnimation,
	height = 240,
	...props
}) => {
	const isLowSpec = useChartLowSpecMode();
	return (
		<Suspense fallback={<ChartSuspenseFallback height={height} />}>
			<LazyAreaChart
				{...props}
				height={height}
				disableAnimation={disableAnimation ?? isLowSpec}
			/>
		</Suspense>
	);
};

/**
 * Lazy-loaded Recharts BarChart wrapper (`chunk-analytics-charts`).
 */
export const DenteBarChart: React.FC<DenteBarChartProps> = ({
	disableAnimation,
	height = 240,
	...props
}) => {
	const isLowSpec = useChartLowSpecMode();
	return (
		<Suspense fallback={<ChartSuspenseFallback height={height} />}>
			<LazyBarChart
				{...props}
				height={height}
				disableAnimation={disableAnimation ?? isLowSpec}
			/>
		</Suspense>
	);
};

/**
 * Lazy-loaded Recharts ComposedChart wrapper for Revenue/Plan-Fact/P&L/Doctor Earnings.
 */
export const DenteComposedPnlChart: React.FC<DenteComposedPnlChartProps> = ({
	disableAnimation,
	height = 250,
	...props
}) => {
	const isLowSpec = useChartLowSpecMode();
	return (
		<Suspense fallback={<ChartSuspenseFallback height={height} />}>
			<LazyComposedPnlChart
				{...props}
				height={height}
				disableAnimation={disableAnimation ?? isLowSpec}
			/>
		</Suspense>
	);
};

/**
 * Lazy-loaded Recharts DonutChart wrapper (`chunk-analytics-charts`).
 */
export const DenteDonutChart: React.FC<DenteDonutChartProps> = ({
	disableAnimation,
	height = 220,
	...props
}) => {
	const isLowSpec = useChartLowSpecMode();
	return (
		<Suspense fallback={<ChartSuspenseFallback height={height} />}>
			<LazyDonutChart
				{...props}
				height={height}
				disableAnimation={disableAnimation ?? isLowSpec}
			/>
		</Suspense>
	);
};
