import React, { useId, useMemo, useState } from "react";
import {
	Bar,
	type BarShapeProps,
	CartesianGrid,
	ComposedChart,
	LabelList,
	Line,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { DenteRechartsTooltipAdapter } from "./DenteChartTooltip";
import { resolveSeriesColor } from "./chartFormatting";
import {
	type ChartDataRow,
	type ChartSeriesSpec,
	type WaterfallConnectorSegment,
	computeSeriesAverage,
	DoubleRingActiveDot,
	formatBarValueLabel,
	formatTickByMode,
	mapTooltipPayload,
	readRowFromBarShapeProps,
	resolveMutableData,
	resolveStandardBarRadii,
	resolveWaterfallBarRadii,
	RoundedGradientBarShape,
	toHiddenSet,
} from "./rechartsShared";
import "./chartsTokens.css";

export interface DenteComposedPnlChartProps {
	readonly data: readonly ChartDataRow[];
	readonly xKey: string;
	readonly bars: readonly ChartSeriesSpec[];
	readonly lines?: readonly ChartSeriesSpec[] | undefined;
	readonly height?: number | undefined;
	readonly valueMode?: "kopecks" | "number" | "percent" | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly showZeroLine?: boolean | undefined;
	readonly hideZeroTooltipItems?: boolean | undefined;
	readonly targetValue?: number | undefined;
	readonly showAverageLine?: boolean | undefined;
	readonly averageLabel?: string | undefined;
	readonly comparisonKey?: string | undefined;
	readonly comparisonLabel?: string | undefined;
	readonly highlightedSeriesKey?: string | null | undefined;
	readonly onPointClick?: ((datum: ChartDataRow, index: number) => void) | undefined;
	readonly showValueLabels?: boolean | undefined;
	readonly isWaterfall?: boolean | undefined;
	readonly waterfallConnectors?: readonly WaterfallConnectorSegment[] | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly className?: string | undefined;
}

export const DenteComposedPnlChartInner: React.FC<DenteComposedPnlChartProps> = ({
	data,
	xKey,
	bars,
	lines = [],
	height = 250,
	valueMode = "kopecks",
	showKopecks = false,
	showZeroLine = true,
	hideZeroTooltipItems = false,
	targetValue,
	showAverageLine = false,
	averageLabel,
	comparisonKey,
	comparisonLabel,
	highlightedSeriesKey = null,
	onPointClick,
	showValueLabels = false,
	isWaterfall = false,
	waterfallConnectors,
	disableAnimation = false,
	hiddenKeys,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const [hoveredBarIndex, setHoveredBarIndex] = useState<number | null>(null);
	const hidden = toHiddenSet(hiddenKeys);
	const chartData = resolveMutableData(data);
	const compactCategories = chartData.length <= 8;
	const isNarrowViewport = useIsMobile(520);
	const maxLabelLen = chartData.reduce((max, row) => {
		const len = String(row[xKey] ?? "").length;
		return len > max ? len : max;
	}, 0);
	const angleNarrow = compactCategories && isNarrowViewport && maxLabelLen > 8;
	const visibleBars = bars.filter((b) => !hidden.has(b.dataKey) && b.color !== "transparent");
	const labelAxisDomain: [(dataMin: number) => number, (dataMax: number) => number] = [
		(dataMin) => (dataMin < 0 ? Math.floor(dataMin * 1.18) : 0),
		(dataMax) => (dataMax > 0 ? Math.ceil(dataMax * 1.15) : 1),
	];

	const primarySeriesKey = visibleBars[0]?.dataKey ?? lines[0]?.dataKey;
	const averageValue = useMemo(
		() => (showAverageLine ? computeSeriesAverage(chartData, primarySeriesKey) : null),
		[chartData, primarySeriesKey, showAverageLine],
	);

	return (
		<div
			style={{ height }}
			className={`w-full min-w-0 ${className}`}
			onMouseLeave={() => setHoveredBarIndex(null)}
		>
			<ResponsiveContainer
				width="100%"
				height={height}
				minWidth={0}
				initialDimension={{ width: 480, height }}
			>
				<ComposedChart
					data={chartData}
					barCategoryGap="22%"
					margin={{
						top: showValueLabels ? 24 : 14,
						right: compactCategories ? 8 : 12,
						left: 0,
						bottom: angleNarrow ? 12 : 4,
					}}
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
						{bars.map((s, idx) => {
							if (s.color === "transparent") return null;
							const color = resolveSeriesColor(idx, s.color);
							return (
								<linearGradient
									key={s.dataKey}
									id={`${uid}-pnl-${idx}`}
									x1="0"
									y1="0"
									x2="0"
									y2="1"
								>
									<stop offset="0%" stopColor={color} stopOpacity={0.96} />
									<stop offset="100%" stopColor={color} stopOpacity={0.74} />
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
						height={angleNarrow ? 40 : 28}
						padding={compactCategories ? { left: 4, right: 4 } : { left: 0, right: 0 }}
						minTickGap={compactCategories ? 2 : 20}
						interval={compactCategories ? 0 : "preserveStartEnd"}
						angle={angleNarrow ? -22 : 0}
						textAnchor={angleNarrow ? "end" : "middle"}
						tick={{ fill: "var(--chart-axis)", fontSize: isNarrowViewport ? 10 : 11 }}
					/>
					<YAxis
						axisLine={false}
						tickLine={false}
						tickMargin={6}
						width={compactCategories ? 48 : 60}
						{...(showValueLabels ? { domain: labelAxisDomain } : {})}
						tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
						tickFormatter={(val) => formatTickByMode(val, valueMode)}
					/>
					<Tooltip
						isAnimationActive={!disableAnimation}
						animationDuration={140}
						cursor={{ fill: "var(--paper-soft)", opacity: 0.5 }}
						content={(props) => (
							<DenteRechartsTooltipAdapter
								active={props.active}
								label={props.label}
								payload={mapTooltipPayload(props.payload)}
								valueMode={valueMode}
								showKopecks={showKopecks}
								hideZeroItems={hideZeroTooltipItems}
								primaryKey={primarySeriesKey}
								comparisonKey={comparisonKey}
								comparisonLabel={comparisonLabel}
							/>
						)}
					/>
					{showZeroLine ? (
						<ReferenceLine y={0} stroke="var(--line-strong)" />
					) : null}
					{targetValue !== undefined ? (
						<ReferenceLine
							y={targetValue}
							stroke="var(--chart-series-3)"
							strokeDasharray="4 4"
						/>
					) : null}
					{averageValue !== null ? (
						<ReferenceLine
							y={averageValue}
							stroke="var(--chart-axis)"
							strokeOpacity={0.65}
							strokeDasharray="3 4"
							label={{
								value: averageLabel ?? `Среднее: ${formatTickByMode(averageValue, valueMode)}`,
								position: "insideTopRight",
								fill: "var(--chart-axis)",
								fontSize: 10,
							}}
						/>
					) : null}
					{waterfallConnectors?.map((conn, cIdx) => (
						<ReferenceLine
							key={`wf-conn-${cIdx}`}
							zIndex={100}
							segment={[
								{ x: conn.fromX, y: conn.y },
								{ x: conn.toX, y: conn.y },
							]}
							stroke="var(--chart-connector)"
							strokeDasharray="3 3"
							strokeWidth={1.25}
						/>
					))}
					{bars.map((s, idx) => {
						if (hidden.has(s.dataKey)) return null;
						const isTransparentSpacer = s.color === "transparent";
						const color = resolveSeriesColor(idx, s.color);
						const gradUrl = `url(#${uid}-pnl-${idx})`;
						const showLabelOnThisBar =
							showValueLabels &&
							!isTransparentSpacer &&
							(isWaterfall || visibleBars.length === 1 || s.dataKey === visibleBars[0]?.dataKey);
						const isSeriesDimmed =
							!isTransparentSpacer &&
							highlightedSeriesKey !== null &&
							highlightedSeriesKey !== undefined &&
							highlightedSeriesKey !== s.dataKey;

						return (
							<Bar
								key={s.dataKey}
								dataKey={s.dataKey}
								name={s.label}
								{...(s.stackId !== undefined ? { stackId: s.stackId } : {})}
								{...(isTransparentSpacer ? { tooltipType: "none" as const } : {})}
								fill={color}
								zIndex={300}
								maxBarSize={isNarrowViewport ? 26 : 36}
								isAnimationActive={isTransparentSpacer ? false : !disableAnimation}
								animationDuration={350}
								{...(isTransparentSpacer
									? {}
									: {
											shape: (barProps: BarShapeProps) => {
												const barIdx = typeof barProps.index === "number" ? barProps.index : 0;
												const row = readRowFromBarShapeProps(barProps) ?? chartData[barIdx];
												const radii = isWaterfall
													? resolveWaterfallBarRadii(row, s.dataKey)
													: resolveStandardBarRadii(
															row ? row[s.dataKey] : barProps.value,
															"horizontal",
														);
												const isDimmedByHover =
													isSeriesDimmed ||
													(hoveredBarIndex !== null && hoveredBarIndex !== barIdx);
												return (
													<RoundedGradientBarShape
														barProps={barProps}
														fillUrl={gradUrl}
														strokeColor={color}
														radii={radii}
														dimmed={isDimmedByHover}
														emphasized={hoveredBarIndex === barIdx}
														clickable={Boolean(onPointClick && row)}
														onBarMouseEnter={() => setHoveredBarIndex(barIdx)}
														onBarMouseLeave={() => setHoveredBarIndex(null)}
														onBarActivate={
															onPointClick && row
																? () => onPointClick(row, barIdx)
																: undefined
														}
													/>
												);
											},
										})}
							>
								{showLabelOnThisBar ? (
									<LabelList
										dataKey={s.dataKey}
										content={(labelProps) => {
											const xPos = Number(labelProps.x ?? 0);
											const yPos = Number(labelProps.y ?? 0);
											const w = Number(labelProps.width ?? 0);
											const h = Number(labelProps.height ?? 0);
											const rawVal = labelProps.value;
											const numVal = typeof rawVal === "number" ? rawVal : Number(rawVal ?? 0);
											if (!Number.isFinite(numVal) || numVal === 0 || w < 4) return null;
											const signedNum =
												isWaterfall &&
												(s.dataKey === "outflowKopecks" || s.dataKey === "deficitKopecks")
													? -Math.abs(numVal)
													: numVal;
											const txt = formatBarValueLabel(signedNum, valueMode);
											if (!txt) return null;
											const isNegLabel = signedNum < 0;
											const textX = xPos + w / 2;
											const textY = isNegLabel
												? Math.max(yPos, yPos + h) + 12
												: Math.min(yPos, yPos + h) - 6;
											return (
												<text
													x={textX}
													y={textY}
													textAnchor="middle"
													fill={isNegLabel ? "var(--chart-negative)" : "var(--ink-2)"}
													fontSize={isNarrowViewport ? 10 : 11}
													fontFamily="var(--font-mono, ui-monospace, monospace)"
													style={{ fontVariantNumeric: "tabular-nums" }}
												>
													{txt}
												</text>
											);
										}}
									/>
								) : null}
							</Bar>
						);
					})}
					{lines.map((s, idx) => {
						if (hidden.has(s.dataKey)) return null;
						const color = resolveSeriesColor(bars.length + idx, s.color);
						const isDimmed =
							highlightedSeriesKey !== null &&
							highlightedSeriesKey !== undefined &&
							highlightedSeriesKey !== s.dataKey;
						return (
							<Line
								key={s.dataKey}
								type="monotone"
								dataKey={s.dataKey}
								name={s.label}
								stroke={color}
								strokeOpacity={isDimmed ? 0.28 : 1}
								strokeWidth={highlightedSeriesKey === s.dataKey ? 2.5 : 2}
								zIndex={450}
								{...(s.dashed ? { strokeDasharray: "5 4" } : {})}
								dot={false}
								activeDot={(dotProps: {
									readonly cx?: number | undefined;
									readonly cy?: number | undefined;
								}) => (
									<DoubleRingActiveDot cx={dotProps.cx} cy={dotProps.cy} color={color} />
								)}
								isAnimationActive={!disableAnimation}
								animationDuration={350}
							/>
						);
					})}
				</ComposedChart>
			</ResponsiveContainer>
		</div>
	);
};
