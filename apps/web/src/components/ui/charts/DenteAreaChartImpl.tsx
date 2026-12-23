import React, { useId, useMemo } from "react";
import {
	Area,
	AreaChart,
	CartesianGrid,
	ComposedChart,
	Line,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { DenteRechartsTooltipAdapter } from "./DenteChartTooltip";
import { resolveSeriesColor } from "./chartFormatting";
import {
	type ChartDataRow,
	type ChartSeriesSpec,
	computeSeriesAverage,
	DoubleRingActiveDot,
	formatTickByMode,
	mapTooltipPayload,
	resolveMutableData,
	toHiddenSet,
} from "./rechartsShared";
import "./chartsTokens.css";

export interface DenteAreaChartProps {
	readonly data: readonly ChartDataRow[];
	readonly xKey: string;
	readonly series: readonly ChartSeriesSpec[];
	readonly height?: number | undefined;
	readonly valueMode?: "kopecks" | "number" | "percent" | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly variant?: "area" | "line" | undefined;
	readonly smooth?: boolean | undefined;
	readonly targetValue?: number | undefined;
	readonly targetLabel?: string | undefined;
	readonly showAverageLine?: boolean | undefined;
	readonly averageLabel?: string | undefined;
	/** Optional dataKey of comparison series (e.g. previous period) for automatic delta % in tooltip. */
	readonly comparisonKey?: string | undefined;
	readonly comparisonLabel?: string | undefined;
	/** Series dataKey currently hovered in legend; dims other series to 0.28. */
	readonly highlightedSeriesKey?: string | null | undefined;
	readonly onPointClick?: ((datum: ChartDataRow, index: number) => void) | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly className?: string | undefined;
}

export const DenteAreaChartInner: React.FC<DenteAreaChartProps> = ({
	data,
	xKey,
	series,
	height = 240,
	valueMode = "kopecks",
	showKopecks = false,
	variant = "area",
	smooth = false,
	targetValue,
	targetLabel,
	showAverageLine = false,
	averageLabel,
	comparisonKey,
	comparisonLabel,
	highlightedSeriesKey = null,
	onPointClick,
	disableAnimation = false,
	hiddenKeys,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const hidden = toHiddenSet(hiddenKeys);
	const chartData = resolveMutableData(data);
	const curveType = smooth ? "monotone" : "linear";
	const isLineOnly = variant === "line";

	const primarySeries = series.find((s) => !hidden.has(s.dataKey) && !s.dashed) ?? series[0];
	const resolvedComparisonKey =
		comparisonKey ?? series.find((s) => s.dashed && !hidden.has(s.dataKey))?.dataKey;

	const averageValue = useMemo(
		() => (showAverageLine ? computeSeriesAverage(chartData, primarySeries?.dataKey) : null),
		[chartData, primarySeries?.dataKey, showAverageLine],
	);

	const ChartContainer = isLineOnly ? ComposedChart : AreaChart;

	return (
		<div
			style={{ height }}
			data-chart-variant={variant}
			data-chart-smooth={String(smooth)}
			className={`w-full min-w-0 ${className}`}
		>
			<ResponsiveContainer
				width="100%"
				height={height}
				minWidth={0}
				initialDimension={{ width: 480, height }}
			>
				<ChartContainer
					data={chartData}
					margin={{ top: 14, right: 12, left: 0, bottom: 4 }}
					{...(onPointClick
						? {
								onClick: (state) => {
									const idx =
										typeof state?.activeTooltipIndex === "number"
											? state.activeTooltipIndex
											: -1;
									const row = idx >= 0 ? chartData[idx] : undefined;
									if (row) onPointClick(row, idx);
								},
							}
						: {})}
				>
					<defs>
						{series.map((s, idx) => {
							const color = resolveSeriesColor(idx, s.color);
							return (
								<linearGradient
									key={s.dataKey}
									id={`${uid}-area-${idx}`}
									x1="0"
									y1="0"
									x2="0"
									y2="1"
								>
									<stop offset="0%" stopColor={color} stopOpacity={0.28} />
									<stop offset="55%" stopColor={color} stopOpacity={0.08} />
									<stop offset="100%" stopColor={color} stopOpacity={0} />
								</linearGradient>
							);
						})}
					</defs>
					<CartesianGrid
						vertical={false}
						stroke="var(--chart-grid)"
						strokeDasharray="3 3"
					/>
					<XAxis
						dataKey={xKey}
						axisLine={false}
						tickLine={false}
						tickMargin={6}
						minTickGap={24}
						interval="preserveStartEnd"
						tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
					/>
					<YAxis
						axisLine={false}
						tickLine={false}
						tickMargin={6}
						width={60}
						tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
						tickFormatter={(val) => formatTickByMode(val, valueMode)}
					/>
					<Tooltip
						isAnimationActive={!disableAnimation}
						animationDuration={140}
						cursor={{ stroke: "var(--line-strong)", strokeDasharray: "3 3", strokeWidth: 1.25 }}
						content={(props) => (
							<DenteRechartsTooltipAdapter
								active={props.active}
								label={props.label}
								payload={mapTooltipPayload(props.payload)}
								valueMode={valueMode}
								showKopecks={showKopecks}
								primaryKey={primarySeries?.dataKey}
								comparisonKey={resolvedComparisonKey}
								comparisonLabel={comparisonLabel}
							/>
						)}
					/>
					{targetValue !== undefined ? (
						<ReferenceLine
							y={targetValue}
							stroke="var(--chart-series-3)"
							strokeDasharray="4 4"
							{...(targetLabel
								? {
										label: {
											value: targetLabel,
											position: "insideTopLeft",
											fill: "var(--chart-axis)",
											fontSize: 11,
										},
									}
								: {})}
						/>
					) : null}
					{averageValue !== null ? (
						<ReferenceLine
							y={averageValue}
							stroke="var(--chart-axis)"
							strokeOpacity={0.6}
							strokeDasharray="3 4"
							label={{
								value: averageLabel ?? `Ср. ${formatTickByMode(averageValue, valueMode)}`,
								position: "insideTopLeft",
								dx: 6,
								fill: "var(--chart-axis)",
								fontSize: 11,
							}}
						/>
					) : null}
					{series.map((s, idx) => {
						if (hidden.has(s.dataKey)) return null;
						const color = resolveSeriesColor(idx, s.color);
						const isDimmed =
							highlightedSeriesKey !== null &&
							highlightedSeriesKey !== undefined &&
							highlightedSeriesKey !== s.dataKey;
						const strokeOpacity = isDimmed ? 0.28 : 1;
						const fillOpacity = isDimmed ? 0.25 : 1;

						const activeDotRenderer = (dotProps: {
							readonly cx?: number | undefined;
							readonly cy?: number | undefined;
							readonly index?: number | undefined;
						}) => (
							<DoubleRingActiveDot
								cx={dotProps.cx}
								cy={dotProps.cy}
								color={color}
								onClick={
									onPointClick && typeof dotProps.index === "number"
										? () => {
												const row = chartData[dotProps.index ?? 0];
												if (row) onPointClick(row, dotProps.index ?? 0);
											}
										: undefined
								}
							/>
						);

						if (isLineOnly) {
							return (
								<Line
									key={s.dataKey}
									type={curveType}
									dataKey={s.dataKey}
									name={s.label}
									stroke={color}
									strokeOpacity={strokeOpacity}
									strokeWidth={highlightedSeriesKey === s.dataKey ? 2.5 : 2}
									{...(s.dashed ? { strokeDasharray: "5 4" } : {})}
									isAnimationActive={!disableAnimation}
									animationDuration={350}
									dot={{
										r: 2.5,
										strokeWidth: 1.5,
										fill: color,
										stroke: "var(--paper)",
										fillOpacity: strokeOpacity,
									}}
									activeDot={activeDotRenderer}
								/>
							);
						}
						return (
							<Area
								key={s.dataKey}
								type={curveType}
								dataKey={s.dataKey}
								name={s.label}
								stroke={color}
								strokeOpacity={strokeOpacity}
								strokeWidth={highlightedSeriesKey === s.dataKey ? 2.5 : 2}
								{...(s.dashed ? { strokeDasharray: "5 4" } : {})}
								fill={s.dashed ? "transparent" : `url(#${uid}-area-${idx})`}
								fillOpacity={fillOpacity}
								isAnimationActive={!disableAnimation}
								animationDuration={350}
								dot={false}
								activeDot={activeDotRenderer}
							/>
						);
					})}
				</ChartContainer>
			</ResponsiveContainer>
		</div>
	);
};
