import React, { useId, useState } from "react";
import {
	Bar,
	BarChart,
	type BarShapeProps,
	CartesianGrid,
	Cell,
	LabelList,
	ReferenceArea,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { useIsMobile } from "../../../hooks/useIsMobile";
import {
	DenteRechartsTooltipAdapter,
	type DenteChartTooltipBadge,
} from "./DenteChartTooltip";
import {
	buildChartHatchPatternId,
	ChartHatchPatterns,
} from "./chartHatchPatterns";
import { resolveSeriesColor } from "./chartFormatting";
import {
	classifyClinicKpiStatus,
	type ClinicKpiSettingsOverrides,
	type ClinicKpiTargetPresetKey,
	useClinicKpiTargetCorridor,
} from "./clinicKpiTargetPreset";
import {
	type ChartDataRow,
	type ChartSeriesSpec,
	computeBarChartAxisDomain,
	formatTickByMode,
	mapTooltipPayload,
	readRowFromBarShapeProps,
	renderBarValueLabel,
	resolveBarCellFill,
	resolveBarChartCategoryTickConfig,
	resolveMutableData,
	resolveStandardBarRadii,
	RoundedGradientBarShape,
	toHiddenSet,
} from "./rechartsShared";
import "./chartsTokens.css";

export interface DenteBarChartProps {
	readonly data: readonly ChartDataRow[];
	readonly xKey: string;
	readonly series: readonly ChartSeriesSpec[];
	readonly layout?: "horizontal" | "vertical" | undefined;
	readonly height?: number | undefined;
	readonly valueMode?: "kopecks" | "number" | "percent" | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly referenceValue?: number | undefined;
	readonly referenceLabel?: string | undefined;
	readonly targetPreset?: ClinicKpiTargetPresetKey | undefined;
	readonly targetRange?: readonly [number, number] | undefined;
	readonly normRange?: readonly [number, number] | undefined;
	readonly targetRangeLabel?: string | undefined;
	readonly kpiOverrides?: ClinicKpiSettingsOverrides | undefined;
	readonly showValueLabels?: boolean | undefined;
	readonly highlightedSeriesKey?: string | null | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly onBarClick?: ((datum: ChartDataRow, index: number) => void) | undefined;
	readonly isBarClickable?: ((datum: ChartDataRow, index: number) => boolean) | undefined;
	readonly underCorridorTooltipHint?: string | undefined;
	readonly className?: string | undefined;
}

export function resolveCorridorTooltipBadge(
	value: number,
	targetRange: readonly [number, number],
): DenteChartTooltipBadge {
	const status = classifyClinicKpiStatus(value, {
		minPct: targetRange[0],
		maxPct: targetRange[1],
		range: [targetRange[0], targetRange[1]],
		labelRu: "",
		shortLabelRu: "",
	});
	if (status === "within_norm") return { label: "В норме", tone: "positive" };
	if (status === "above_norm") return { label: "Перегрузка", tone: "negative" };
	return { label: "Ниже нормы", tone: "warning" };
}

export const DenteBarChartInner: React.FC<DenteBarChartProps> = ({
	data,
	xKey,
	series,
	layout = "horizontal",
	height = 240,
	valueMode = "kopecks",
	showKopecks = false,
	referenceValue,
	referenceLabel,
	targetPreset,
	targetRange,
	normRange,
	targetRangeLabel,
	kpiOverrides,
	showValueLabels,
	highlightedSeriesKey = null,
	disableAnimation = false,
	hiddenKeys,
	onBarClick,
	isBarClickable,
	underCorridorTooltipHint,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const isNarrowViewport = useIsMobile(520);
	const [hoveredBarIndex, setHoveredBarIndex] = useState<number | null>(null);

	const hidden = toHiddenSet(hiddenKeys);
	const chartData = resolveMutableData(data);
	const isVerticalBars = layout === "vertical";
	const resolvedZone = useClinicKpiTargetCorridor({
		targetPreset,
		targetRange,
		normRange,
		targetRangeLabel,
		kpiOverrides,
	});
	const effectiveTargetRange = resolvedZone.range;
	const effectiveTargetRangeLabel = resolvedZone.label;
	const [domainMin, domainMax] = computeBarChartAxisDomain({
		data: chartData,
		series,
		hiddenKeys: hidden,
		referenceValue,
		targetRange: effectiveTargetRange,
		valueMode,
	});
	const hasNegativeValues = domainMin < 0;
	const categoryTickConfig = resolveBarChartCategoryTickConfig(chartData.length);
	const visibleSeriesCount = series.filter((s) => !hidden.has(s.dataKey)).length;
	const effectiveShowLabels =
		(showValueLabels ?? (chartData.length <= 10 && visibleSeriesCount === 1)) &&
		!(isNarrowViewport && visibleSeriesCount > 1 && !isVerticalBars);
	const negGradId = `${uid}-bar-neg`;
	const plotHeight = effectiveTargetRangeLabel ? Math.max(92, height - 22) : height;

	return (
		<div
			style={{ minHeight: height }}
			className={`w-full min-w-0 flex flex-col ${className}`}
			data-kpi-preset={targetPreset}
			data-kpi-norm-range={
				effectiveTargetRange ? `${effectiveTargetRange[0]}-${effectiveTargetRange[1]}` : undefined
			}
			data-kpi-norm-label={effectiveTargetRangeLabel}
			onMouseLeave={() => setHoveredBarIndex(null)}
		>
			{effectiveTargetRange && effectiveTargetRangeLabel ? (
				<div className="flex items-center justify-end gap-1.5 pb-1 text-[11px] leading-4 font-medium text-[var(--chart-delta-pos-fg)]">
					<span
						aria-hidden="true"
						className="inline-block w-2.5 h-2.5 rounded-xs border border-[var(--chart-positive)]/50 bg-[var(--chart-positive)]/15 shrink-0"
					/>
					<span>{effectiveTargetRangeLabel}</span>
				</div>
			) : null}
			<div style={{ height: plotHeight }} className="w-full min-w-0">
				<ResponsiveContainer
					width="100%"
					height={plotHeight}
					minWidth={0}
					initialDimension={{ width: 480, height: plotHeight }}
				>
					<BarChart
						data={chartData}
						layout={layout}
						barCategoryGap="22%"
						margin={{
							top: height <= 125 ? 12 : 20,
							right: isVerticalBars ? 42 : 12,
							left: isVerticalBars ? 8 : 0,
							bottom: height <= 125 ? 2 : 4,
						}}
					>
						<defs>
							<ChartHatchPatterns
								uid={uid}
								items={series.map((s, idx) => ({
									idSuffix: `bar-${idx}`,
									color: resolveSeriesColor(idx, s.color),
									pattern: s.hatchPattern ?? "solid",
								}))}
							/>
							{series.map((s, idx) => {
								const color = resolveSeriesColor(idx, s.color);
								return (
									<linearGradient
										key={s.dataKey}
										id={`${uid}-bar-${idx}`}
										x1="0"
										y1="0"
										x2={isVerticalBars ? "1" : "0"}
										y2={isVerticalBars ? "0" : "1"}
									>
										<stop offset="0%" stopColor={color} stopOpacity={isVerticalBars ? 0.74 : 0.96} />
										<stop offset="100%" stopColor={color} stopOpacity={isVerticalBars ? 0.96 : 0.74} />
									</linearGradient>
								);
							})}
							<linearGradient
								id={negGradId}
								x1="0"
								y1="0"
								x2={isVerticalBars ? "1" : "0"}
								y2={isVerticalBars ? "0" : "1"}
							>
								<stop offset="0%" stopColor="var(--chart-negative)" stopOpacity={0.76} />
								<stop offset="100%" stopColor="var(--chart-negative)" stopOpacity={0.96} />
							</linearGradient>
						</defs>
						<CartesianGrid
							horizontal={!isVerticalBars}
							vertical={isVerticalBars}
							stroke="var(--chart-grid)"
							strokeDasharray="3 3"
						/>
						{isVerticalBars ? (
							<>
								<XAxis
									type="number"
									domain={[domainMin, domainMax]}
									axisLine={false}
									tickLine={false}
									tickMargin={6}
									tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
									tickFormatter={(val) => formatTickByMode(val, valueMode)}
								/>
								<YAxis
									type="category"
									dataKey={xKey}
									axisLine={false}
									tickLine={false}
									width={90}
									tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
								/>
							</>
						) : (
							<>
								<XAxis
									dataKey={xKey}
									axisLine={false}
									tickLine={false}
									tickMargin={6}
									padding={chartData.length <= 6 ? { left: 8, right: 8 } : { left: 0, right: 0 }}
									minTickGap={categoryTickConfig.minTickGap}
									interval={categoryTickConfig.interval}
									tick={{ fill: "var(--chart-axis)", fontSize: categoryTickConfig.fontSize }}
								/>
								<YAxis
									domain={[domainMin, domainMax]}
									axisLine={false}
									tickLine={false}
									tickMargin={6}
									width={valueMode === "percent" ? 48 : 60}
									tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
									tickFormatter={(val) => formatTickByMode(val, valueMode)}
								/>
							</>
						)}
						<Tooltip
							isAnimationActive={!disableAnimation}
							animationDuration={140}
							cursor={{ fill: "var(--paper-soft)", opacity: 0.6 }}
							content={(props) => (
								<DenteRechartsTooltipAdapter
									active={props.active}
									label={props.label}
									payload={mapTooltipPayload(props.payload)}
									valueMode={valueMode}
									showKopecks={showKopecks}
									resolveBadge={
										effectiveTargetRange
											? (entries) => {
													const firstEntry = entries[0];
													if (!firstEntry) return undefined;
													const rawVal = Array.isArray(firstEntry.value)
														? firstEntry.value[0]
														: firstEntry.value;
													const numVal =
														typeof rawVal === "number"
															? rawVal
															: Number(rawVal ?? Number.NaN);
													if (!Number.isFinite(numVal)) return undefined;
													return resolveCorridorTooltipBadge(numVal, effectiveTargetRange);
												}
											: undefined
									}
									resolveFooter={
										underCorridorTooltipHint && effectiveTargetRange
											? (entries) => {
													const firstEntry = entries[0];
													if (!firstEntry) return null;
													const rawVal = Array.isArray(firstEntry.value)
														? firstEntry.value[0]
														: firstEntry.value;
													const numVal =
														typeof rawVal === "number"
															? rawVal
															: Number(rawVal ?? Number.NaN);
													if (
														!Number.isFinite(numVal) ||
														numVal >= effectiveTargetRange[0]
													) {
														return null;
													}
													return (
														<span className="font-medium text-[var(--primary)]">
															{underCorridorTooltipHint}
														</span>
													);
												}
											: undefined
									}
								/>
							)}
						/>
						{effectiveTargetRange ? (
							<ReferenceArea
								{...(isVerticalBars
									? { x1: effectiveTargetRange[0], x2: effectiveTargetRange[1] }
									: { y1: effectiveTargetRange[0], y2: effectiveTargetRange[1] })}
								zIndex={50}
								fill="var(--chart-target-zone)"
								fillOpacity={1}
								stroke="var(--chart-positive)"
								strokeOpacity={0.42}
								strokeDasharray="3 3"
							/>
						) : null}
						{hasNegativeValues ? (
							<ReferenceLine
								{...(isVerticalBars ? { x: 0 } : { y: 0 })}
								stroke="var(--line-strong)"
							/>
						) : null}
						{referenceValue !== undefined ? (
							<ReferenceLine
								{...(isVerticalBars ? { x: referenceValue } : { y: referenceValue })}
								stroke="var(--chart-positive)"
								strokeDasharray="4 4"
								{...(referenceLabel
									? {
											label: {
												value: referenceLabel,
												position: isVerticalBars ? "top" : "insideTopRight",
												dy: isVerticalBars ? 0 : -14,
												fill: "var(--chart-positive)",
												fontSize: 11,
											},
										}
									: {})}
							/>
						) : null}
						{series.map((s, idx) => {
							if (hidden.has(s.dataKey)) return null;
							const color = resolveSeriesColor(idx, s.color);
							const hasHatch = Boolean(s.hatchPattern && s.hatchPattern !== "solid");
							const posGradUrl = hasHatch
								? `url(#${buildChartHatchPatternId(uid, `bar-${idx}`)})`
								: `url(#${uid}-bar-${idx})`;
							const negGradUrl = `url(#${negGradId})`;
							const isSeriesDimmed =
								highlightedSeriesKey !== null &&
								highlightedSeriesKey !== undefined &&
								highlightedSeriesKey !== s.dataKey;

							return (
								<Bar
									key={s.dataKey}
									dataKey={s.dataKey}
									name={s.label}
									{...(s.stackId !== undefined ? { stackId: s.stackId } : {})}
									fill={color}
									zIndex={300}
									maxBarSize={isNarrowViewport ? 26 : 36}
									isAnimationActive={!disableAnimation}
									animationDuration={350}
									shape={(barProps: BarShapeProps) => {
										const barIdx = typeof barProps.index === "number" ? barProps.index : 0;
										const row = readRowFromBarShapeProps(barProps) ?? chartData[barIdx];
										const rawVal = row ? row[s.dataKey] : barProps.value;
										const numVal = typeof rawVal === "number" ? rawVal : Number(rawVal ?? 0);
										const isNegative = Number.isFinite(numVal) && numVal < 0;
										const isUnderCorridor =
											effectiveTargetRange !== undefined &&
											Number.isFinite(numVal) &&
											numVal < effectiveTargetRange[0];
										const clickable =
											Boolean(onBarClick) &&
											row !== undefined &&
											(isBarClickable ? isBarClickable(row, barIdx) : true);
										const categoryLabel = row?.[xKey];
										const ariaLabel =
											clickable && categoryLabel !== undefined && categoryLabel !== null
												? String(categoryLabel)
												: undefined;
										const isDimmedByHover =
											isSeriesDimmed ||
											(hoveredBarIndex !== null && hoveredBarIndex !== barIdx);
										const isEmphasized = hoveredBarIndex === barIdx;

										return (
											<RoundedGradientBarShape
												barProps={barProps}
												fillUrl={isNegative ? negGradUrl : posGradUrl}
												strokeColor={isNegative ? "var(--chart-negative)" : color}
												radii={resolveStandardBarRadii(rawVal, layout)}
												clickable={clickable}
												dimmed={isDimmedByHover}
												emphasized={isEmphasized}
												underCorridor={isUnderCorridor}
												ariaLabel={ariaLabel}
												onBarMouseEnter={() => setHoveredBarIndex(barIdx)}
												onBarMouseLeave={() => setHoveredBarIndex(null)}
												onBarActivate={
													clickable && row && onBarClick
														? () => onBarClick(row, barIdx)
														: undefined
												}
											/>
										);
									}}
								>
									{chartData.map((row, rowIdx) => (
										<Cell
											key={`${s.dataKey}-${rowIdx}`}
											fill={resolveBarCellFill(row[s.dataKey], color)}
										/>
									))}
									{effectiveShowLabels ? (
										<LabelList
											dataKey={s.dataKey}
											position={isVerticalBars ? "right" : "top"}
											content={(labelProps) =>
												renderBarValueLabel(
													labelProps,
													isVerticalBars,
													valueMode,
													isNarrowViewport ? 10 : 11,
												)
											}
										/>
									) : null}
								</Bar>
							);
						})}
					</BarChart>
				</ResponsiveContainer>
			</div>
		</div>
	);
};
