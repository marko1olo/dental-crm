import React, { useEffect, useId, useMemo, useRef, useState } from "react";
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
import {
	formatAverageReferenceKopecks,
	formatChartNumber,
	formatChartPercent,
	resolveSeriesColor,
} from "./chartFormatting";
import {
	type ChartDataRow,
	type ChartSeriesSpec,
	computeSeriesAverage,
	DoubleRingActiveDot,
	formatTickByMode,
	mapTooltipPayload,
	ReferencePillLabel,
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
	readonly locale?: string | undefined;
	readonly className?: string | undefined;
}

export function formatAreaAverageValue(
	value: number,
	valueMode: "kopecks" | "number" | "percent",
	locale?: string | undefined,
): string {
	if (!Number.isFinite(value)) return "0";
	if (valueMode === "kopecks") return formatAverageReferenceKopecks(value, { locale });
	if (valueMode === "percent") return formatChartPercent(value, locale);
	return formatChartNumber(value, { locale });
}

export function shouldInlineAveragePill(plotWidthPx: number): boolean {
	return plotWidthPx > 0 && plotWidthPx < 360;
}

export function resolveAveragePillPlacement(
	data: readonly ChartDataRow[],
	seriesKeys: readonly string[],
	averageValue: number,
): { readonly align: "left" | "center" | "right"; readonly verticalPlacement: "above" | "below" } {
	if (data.length === 0 || seriesKeys.length === 0) {
		return { align: "right", verticalPlacement: "above" };
	}
	const buckets: Array<{ align: "left" | "center" | "right"; maxVal: number }> = [
		{ align: "left", maxVal: -Infinity },
		{ align: "center", maxVal: -Infinity },
		{ align: "right", maxVal: -Infinity },
	];
	for (let i = 0; i < data.length; i++) {
		const row = data[i];
		if (!row) continue;
		const bucketIdx = i < data.length / 3 ? 0 : i < (data.length * 2) / 3 ? 1 : 2;
		const bucket = buckets[bucketIdx];
		if (!bucket) continue;
		for (const key of seriesKeys) {
			const raw = row[key];
			const num = typeof raw === "number" ? raw : Number(raw);
			if (Number.isFinite(num) && num > bucket.maxVal) {
				bucket.maxVal = num;
			}
		}
	}
	const firstBucket = buckets[0];
	if (!firstBucket) {
		return { align: "right", verticalPlacement: "above" };
	}
	const best = buckets.reduce((acc, cur) => (cur.maxVal < acc.maxVal ? cur : acc), firstBucket);
	const verticalPlacement = best.maxVal > averageValue ? "below" : "above";
	return { align: best.align, verticalPlacement };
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
	locale,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const containerRef = useRef<HTMLDivElement | null>(null);
	const [containerWidthPx, setContainerWidthPx] = useState<number>(0);

	useEffect(() => {
		const el = containerRef.current;
		if (!el) return;
		const measure = () => {
			setContainerWidthPx(Math.round(el.getBoundingClientRect().width));
		};
		measure();
		if (typeof ResizeObserver !== "function") return;
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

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

	const avgLabelText =
		averageValue !== null
			? (averageLabel ?? `Ср. ${formatAreaAverageValue(averageValue, valueMode, locale)}`)
			: "";
	const inlineAverage = averageValue !== null && shouldInlineAveragePill(containerWidthPx);
	const rightMarginPx =
		averageValue !== null && !inlineAverage
			? Math.max(96, Math.min(148, Math.ceil(avgLabelText.length * 6.4) + 28))
			: 12;
	const plotHeight = inlineAverage ? Math.max(120, height - 24) : height;

	const ChartContainer = isLineOnly ? ComposedChart : AreaChart;

	return (
		<div
			ref={containerRef}
			style={{ height }}
			data-chart-variant={variant}
			data-chart-smooth={String(smooth)}
			className={`w-full min-w-0 flex flex-col ${className}`}
		>
			{inlineAverage ? (
				<div
					className="flex items-center justify-end h-5 mb-1 shrink-0"
					data-testid="chart-average-inline-pill"
				>
					<span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--paper)] border border-[var(--line-strong,var(--line))] text-[11px] font-semibold text-[var(--chart-axis)] tabular-nums leading-none">
						<span
							aria-hidden="true"
							className="w-3 border-t border-dashed border-[var(--chart-axis)] shrink-0"
						/>
						<span>{avgLabelText}</span>
					</span>
				</div>
			) : null}
			<ResponsiveContainer
				width="100%"
				height={plotHeight}
				minWidth={0}
				initialDimension={{ width: 480, height: plotHeight }}
			>
				<ChartContainer
					data={chartData}
					margin={{ top: 14, right: rightMarginPx, left: 0, bottom: 4 }}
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
						width={74}
						tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
						tickFormatter={(val) => formatTickByMode(val, valueMode, locale)}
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
								locale={locale}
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
							{...(!inlineAverage
								? {
										label: (labelProps: {
											readonly viewBox?: {
												readonly x?: number | undefined;
												readonly y?: number | undefined;
												readonly width?: number | undefined;
												readonly height?: number | undefined;
											} | undefined;
										}) => (
											<ReferencePillLabel
												viewBox={labelProps.viewBox}
												text={avgLabelText}
												tone="neutral"
												outsideRight
											/>
										),
									}
								: {})}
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
