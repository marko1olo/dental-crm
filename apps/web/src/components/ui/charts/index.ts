import "./chartsTokens.css";

export {
	CHART_SERIES_VARS,
	formatAxisKopecks,
	formatChartKopecks,
	formatChartNumber,
	formatChartPercent,
	formatCompactBarKopecks,
	readIsLowSpecChartMode,
	resolveSeriesColor,
	useChartLowSpecMode,
} from "./chartFormatting";

export {
	classifyClinicKpiStatus,
	CLINIC_KPI_DEFAULT_NORM_RANGE,
	formatClinicKpiCorridorLabel,
	readClinicKpiOverridesFromQueryClient,
	resolveChartTargetZone,
	resolveClinicKpiTargetCorridor,
	useClinicKpiTargetCorridor,
	type ClinicKpiCorridorTuple,
	type ClinicKpiNormCorridor,
	type ClinicKpiSettingsOverrides,
	type ClinicKpiStatus,
	type ClinicKpiTargetPresetKey,
	type ResolvedChartTargetZone,
	type ResolveChartTargetZoneOptions,
} from "./clinicKpiTargetPreset";

export {
	buildChartHatchPatternId,
	ChartHatchPatterns,
	DEFAULT_CHART_HATCH_CYCLE,
	resolveHatchPatternKind,
	type ChartHatchPatternItem,
	type ChartHatchPatternKind,
} from "./chartHatchPatterns";

export {
	buildChartCsvContent,
	buildChartSummaryStats,
	DenteChartDataTable,
	DenteChartSummaryStrip,
	triggerChartCsvDownload,
	type DenteChartCsvExportConfig,
	type DenteChartSummaryStat,
	type DenteChartTableColumn,
	type DenteChartTableFormat,
} from "./chartCardDataView";

export {
	DenteChartCard,
	computeChartBrushRange,
	resolveChartBrushSelectionFromDrag,
	type ChartBrushPoint,
	type ChartDateRange,
	type ChartDeltaBadge,
	type ChartDisplayViewMode,
	type ChartLegendItem,
	type ChartPeriod,
	type ChartScrubPoint,
	type ChartVisualizationType,
	type DenteChartCardProps,
	type DenteChartEmptyConfig,
} from "./DenteChartCard";

export {
	computeTooltipComparisonDeltaPct,
	DenteChartTooltip,
	DentePortalChartTooltip,
	DenteRechartsTooltipAdapter,
	type DenteChartTooltipBadge,
	type DenteChartTooltipProps,
	type DenteChartTooltipSeriesItem,
	type DentePortalChartTooltipProps,
	type DenteRechartsTooltipAdapterProps,
	type RechartsTooltipPayloadEntry,
} from "./DenteChartTooltip";

export {
	DenteSparkline,
	type DenteSparklineHoverPoint,
	type DenteSparklinePoint,
	type DenteSparklineProps,
} from "./DenteSparkline";

export {
	DenteProportionBar,
	type DenteProportionBarProps,
	type ProportionSegment,
} from "./DenteProportionBar";

export {
	DenteFunnelChart,
	type DenteFunnelChartProps,
	type FunnelStageItem,
} from "./DenteFunnelChart";

export {
	DenteHeatmapGrid,
	type DenteHeatmapGridProps,
	type HeatmapCellDatum,
} from "./DenteHeatmapGrid";

export {
	DenteAreaChart,
	DenteBarChart,
	DenteComposedPnlChart,
	DenteDonutChart,
	type ChartDataRow,
	type ChartDatumValue,
	type ChartSeriesSpec,
	type DenteAreaChartProps,
	type DenteBarChartProps,
	type DenteComposedPnlChartProps,
	type DenteDonutChartProps,
	type DenteDonutDatum,
	type WaterfallConnectorSegment,
} from "./DenteLazyRecharts";

export {
	DenteWaterfallChart,
	buildWaterfallChartModel,
	type DenteWaterfallChartProps,
	type DenteWaterfallStep,
	type WaterfallChartModel,
	type WaterfallStepKind,
} from "./DenteWaterfallChart";

export {
	buildSankeyLayout,
	relaxVerticalLabelPositions,
	toPositiveBigIntValue,
	wrapSvgLabelLines,
	type SankeyLayoutLink,
	type SankeyLayoutNode,
	type SankeyLayoutOptions,
	type SankeyLayoutResult,
	type SankeyLinkInput,
	type SankeyNodeInput,
	type SankeyValueUnit,
} from "./sankeyLayout";

export {
	DenteSankeyFlow,
	type DenteSankeyFlowProps,
	type SankeyViewMode,
} from "./DenteSankeyFlow";

export {
	DenteBulletBar,
	resolveBulletBarModel,
	type BulletBarMode,
	type BulletBarStatus,
	type DenteBulletBarProps,
	type ResolveBulletBarModelOptions,
	type ResolvedBulletBarModel,
} from "./DenteBulletBar";
