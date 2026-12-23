/**
 * Compact barrel facade for lazy-loaded Recharts chart implementations (`chunk-analytics-charts`).
 * Preserves 100% of historical public exports while keeping each chart module 220–360 lines (08U W84).
 */
export {
	buildRoundedBarSvgPath,
	computeBarChartAxisDomain,
	computeSeriesAverage,
	formatBarValueLabel,
	resolveBarCellFill,
	resolveBarChartCategoryTickConfig,
	resolveStandardBarRadii,
	resolveWaterfallBarRadii,
	type BarCornerRadii,
	type ChartDataRow,
	type ChartDatumValue,
	type ChartSeriesSpec,
	type WaterfallConnectorSegment,
} from "./rechartsShared";

export {
	DenteAreaChartInner,
	type DenteAreaChartProps,
} from "./DenteAreaChartImpl";

export {
	DenteBarChartInner,
	resolveCorridorTooltipBadge,
	type DenteBarChartProps,
} from "./DenteBarChartImpl";

export {
	DenteComposedPnlChartInner,
	type DenteComposedPnlChartProps,
} from "./DenteComposedPnlChartImpl";

export {
	DenteDonutChartInner,
	resolveDonutCenterState,
	type DenteDonutChartProps,
	type DenteDonutDatum,
} from "./DenteDonutChartImpl";
