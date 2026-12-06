import React, { useId } from "react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import {
	Area,
	AreaChart,
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	ComposedChart,
	Line,
	Pie,
	PieChart,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { DenteMoney } from "../DenteMoney";
import {
	DenteRechartsTooltipAdapter,
	type RechartsTooltipPayloadEntry,
} from "./DenteChartTooltip";
import {
	formatAxisKopecks,
	formatChartPercent,
	resolveSeriesColor,
} from "./chartFormatting";
import "./chartsTokens.css";

export type ChartDatumValue = string | number | boolean | null | undefined;
export type ChartDataRow = Readonly<Record<string, ChartDatumValue>>;

export interface ChartSeriesSpec {
	readonly dataKey: string;
	readonly label: string;
	readonly color?: string | undefined;
	readonly dashed?: boolean | undefined;
	readonly stackId?: string | undefined;
}

export interface DenteAreaChartProps {
	readonly data: readonly ChartDataRow[];
	readonly xKey: string;
	readonly series: readonly ChartSeriesSpec[];
	readonly height?: number | undefined;
	readonly valueMode?: "kopecks" | "number" | "percent" | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly targetValue?: number | undefined;
	readonly targetLabel?: string | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly className?: string | undefined;
}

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
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly className?: string | undefined;
}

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
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly className?: string | undefined;
}

export interface DenteDonutDatum {
	readonly key: string;
	readonly label: string;
	readonly valueKopecks: number;
	readonly color?: string | undefined;
}

export interface DenteDonutChartProps {
	readonly data: readonly DenteDonutDatum[];
	readonly centerLabel?: string | undefined;
	readonly centerKopecks?: number | bigint | null | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly height?: number | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly className?: string | undefined;
}

function toHiddenSet(hiddenKeys?: ReadonlySet<string> | readonly string[]): ReadonlySet<string> {
	if (!hiddenKeys) return new Set();
	return hiddenKeys instanceof Set ? hiddenKeys : new Set(hiddenKeys);
}

function formatTickByMode(
	rawValue: string | number,
	valueMode: "kopecks" | "number" | "percent",
): string {
	const num = typeof rawValue === "number" ? rawValue : Number(rawValue);
	if (!Number.isFinite(num)) return String(rawValue);
	if (valueMode === "kopecks") return formatAxisKopecks(num);
	if (valueMode === "percent") return formatChartPercent(num);
	return num.toLocaleString("ru-RU");
}

function resolveMutableData(data: readonly ChartDataRow[]): ChartDataRow[] {
	return [...data];
}

/**
 * Computes numeric axis domain for bar charts, always anchoring 0 and including
 * any reference threshold so negative bars grow downward and target lines remain visible.
 */
export function computeBarChartAxisDomain(params: {
	readonly data: readonly ChartDataRow[];
	readonly series: readonly ChartSeriesSpec[];
	readonly hiddenKeys?: ReadonlySet<string> | undefined;
	readonly referenceValue?: number | undefined;
	readonly valueMode: "kopecks" | "number" | "percent";
}): readonly [number, number] {
	const { data, series, hiddenKeys, referenceValue, valueMode } = params;
	let minVal = 0;
	let maxVal = 0;
	let hasNumeric = false;

	for (const row of data) {
		for (const s of series) {
			if (hiddenKeys?.has(s.dataKey)) continue;
			const raw = row[s.dataKey];
			const num = typeof raw === "number" ? raw : Number(raw);
			if (raw === null || raw === undefined || raw === "" || !Number.isFinite(num)) continue;
			hasNumeric = true;
			if (num < minVal) minVal = num;
			if (num > maxVal) maxVal = num;
		}
	}

	if (referenceValue !== undefined && Number.isFinite(referenceValue)) {
		hasNumeric = true;
		if (referenceValue < minVal) minVal = referenceValue;
		if (referenceValue > maxVal) maxVal = referenceValue;
	}

	if (!hasNumeric) {
		return valueMode === "percent" ? [0, 100] : [0, 1];
	}

	if (valueMode === "percent") {
		const domainMin = minVal < 0 ? Math.floor((minVal - 10) / 20) * 20 : 0;
		const domainMax = maxVal > 0 ? Math.ceil((maxVal + 15) / 20) * 20 : 0;
		return [domainMin, domainMax === domainMin ? domainMin + 20 : domainMax];
	}

	const span = Math.max(1, maxVal - minVal);
	const domainMin = minVal < 0 ? Math.floor(minVal - span * 0.1) : 0;
	const domainMax = maxVal > 0 ? Math.ceil(maxVal + span * 0.1) : 0;
	return [domainMin, domainMax === domainMin ? domainMin + 1 : domainMax];
}

export function resolveBarCellFill(rawValue: ChartDatumValue, defaultColor: string): string {
	const num = typeof rawValue === "number" ? rawValue : Number(rawValue ?? 0);
	return Number.isFinite(num) && num < 0 ? "var(--chart-negative)" : defaultColor;
}

export function resolveBarChartCategoryTickConfig(
	categoryCount: number,
): { readonly interval: 0 | "preserveStartEnd"; readonly minTickGap: number; readonly fontSize: number } {
	if (categoryCount <= 6) {
		return { interval: 0, minTickGap: 6, fontSize: 10 };
	}
	return { interval: "preserveStartEnd", minTickGap: 16, fontSize: 11 };
}

function mapTooltipPayload(
	payload: readonly {
		readonly dataKey?: unknown;
		readonly name?: string | number | undefined;
		readonly value?: number | string | readonly (number | string)[] | undefined;
		readonly color?: string | undefined;
	}[] | undefined,
): readonly RechartsTooltipPayloadEntry[] | undefined {
	if (!payload) return undefined;
	return payload.map((entry) => ({
		dataKey:
			typeof entry.dataKey === "string" || typeof entry.dataKey === "number"
				? entry.dataKey
				: undefined,
		name: entry.name,
		value: entry.value,
		color: entry.color,
	}));
}

export const DenteAreaChartInner: React.FC<DenteAreaChartProps> = ({
	data,
	xKey,
	series,
	height = 240,
	valueMode = "kopecks",
	showKopecks = false,
	targetValue,
	targetLabel,
	disableAnimation = false,
	hiddenKeys,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const hidden = toHiddenSet(hiddenKeys);
	const chartData = resolveMutableData(data);

	return (
		<div style={{ height }} className={`w-full min-w-0 ${className}`}>
			<ResponsiveContainer width="100%" height={height} minWidth={0} initialDimension={{ width: 480, height }}>
				<AreaChart data={chartData} margin={{ top: 14, right: 12, left: 0, bottom: 4 }}>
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
									<stop offset="0%" stopColor={color} stopOpacity={0.22} />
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
						cursor={{ stroke: "var(--line-strong)", strokeDasharray: "3 3" }}
						content={(props) => (
							<DenteRechartsTooltipAdapter
								active={props.active}
								label={props.label}
								payload={mapTooltipPayload(props.payload)}
								valueMode={valueMode}
								showKopecks={showKopecks}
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
					{series.map((s, idx) => {
						if (hidden.has(s.dataKey)) return null;
						const color = resolveSeriesColor(idx, s.color);
						return (
							<Area
								key={s.dataKey}
								type="monotone"
								dataKey={s.dataKey}
								name={s.label}
								stroke={color}
								strokeWidth={2}
								{...(s.dashed ? { strokeDasharray: "5 4" } : {})}
								fill={s.dashed ? "transparent" : `url(#${uid}-area-${idx})`}
								isAnimationActive={!disableAnimation}
								animationDuration={220}
								dot={false}
								activeDot={{ r: 4, strokeWidth: 1.5, stroke: "var(--paper)" }}
							/>
						);
					})}
				</AreaChart>
			</ResponsiveContainer>
		</div>
	);
};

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
	disableAnimation = false,
	hiddenKeys,
	className = "",
}) => {
	const hidden = toHiddenSet(hiddenKeys);
	const chartData = resolveMutableData(data);
	const isVerticalBars = layout === "vertical";
	const [domainMin, domainMax] = computeBarChartAxisDomain({
		data: chartData,
		series,
		hiddenKeys: hidden,
		referenceValue,
		valueMode,
	});
	const hasNegativeValues = domainMin < 0;
	const categoryTickConfig = resolveBarChartCategoryTickConfig(chartData.length);

	return (
		<div style={{ height }} className={`w-full min-w-0 ${className}`}>
			<ResponsiveContainer width="100%" height={height} minWidth={0} initialDimension={{ width: 480, height }}>
				<BarChart
					data={chartData}
					layout={layout}
					margin={{ top: 24, right: isVerticalBars ? 20 : 12, left: isVerticalBars ? 8 : 0, bottom: 4 }}
				>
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
							/>
						)}
					/>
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
						return (
							<Bar
								key={s.dataKey}
								dataKey={s.dataKey}
								name={s.label}
								{...(s.stackId !== undefined ? { stackId: s.stackId } : {})}
								fill={color}
								radius={isVerticalBars ? [0, 4, 4, 0] : hasNegativeValues ? 4 : [4, 4, 0, 0]}
								maxBarSize={28}
								isAnimationActive={!disableAnimation}
								animationDuration={220}
							>
								{chartData.map((row, rowIdx) => (
									<Cell
										key={`${s.dataKey}-${rowIdx}`}
										fill={resolveBarCellFill(row[s.dataKey], color)}
									/>
								))}
							</Bar>
						);
					})}
				</BarChart>
			</ResponsiveContainer>
		</div>
	);
};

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
	disableAnimation = false,
	hiddenKeys,
	className = "",
}) => {
	const hidden = toHiddenSet(hiddenKeys);
	const chartData = resolveMutableData(data);
	const compactCategories = chartData.length <= 8;
	const isNarrowViewport = useIsMobile(520);
	const angleNarrow = compactCategories && isNarrowViewport;

	return (
		<div style={{ height }} className={`w-full min-w-0 ${className}`}>
			<ResponsiveContainer width="100%" height={height} minWidth={0} initialDimension={{ width: 480, height }}>
				<ComposedChart
					data={chartData}
					margin={{ top: 14, right: compactCategories ? 8 : 12, left: 0, bottom: angleNarrow ? 12 : 4 }}
				>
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
						angle={angleNarrow ? -25 : 0}
						textAnchor={angleNarrow ? "end" : "middle"}
						tick={{ fill: "var(--chart-axis)", fontSize: angleNarrow ? 10 : 11 }}
					/>
					<YAxis
						axisLine={false}
						tickLine={false}
						tickMargin={6}
						width={compactCategories ? 48 : 60}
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
					{bars.map((s, idx) => {
						if (hidden.has(s.dataKey)) return null;
						const isTransparentSpacer = s.color === "transparent";
						const color = resolveSeriesColor(idx, s.color);
						return (
							<Bar
								key={s.dataKey}
								dataKey={s.dataKey}
								name={s.label}
								{...(s.stackId !== undefined ? { stackId: s.stackId } : {})}
								{...(isTransparentSpacer ? { tooltipType: "none" as const } : {})}
								fill={color}
								radius={s.stackId && !isTransparentSpacer ? [4, 4, 4, 4] : [4, 4, 0, 0]}
								maxBarSize={28}
								isAnimationActive={isTransparentSpacer ? false : !disableAnimation}
								animationDuration={220}
							/>
						);
					})}
					{lines.map((s, idx) => {
						if (hidden.has(s.dataKey)) return null;
						const color = resolveSeriesColor(bars.length + idx, s.color);
						return (
							<Line
								key={s.dataKey}
								type="monotone"
								dataKey={s.dataKey}
								name={s.label}
								stroke={color}
								strokeWidth={2}
								{...(s.dashed ? { strokeDasharray: "5 4" } : {})}
								dot={false}
								activeDot={{ r: 4, strokeWidth: 1.5, stroke: "var(--paper)" }}
								isAnimationActive={!disableAnimation}
								animationDuration={220}
							/>
						);
					})}
				</ComposedChart>
			</ResponsiveContainer>
		</div>
	);
};

export const DenteDonutChartInner: React.FC<DenteDonutChartProps> = ({
	data,
	centerLabel = "Итого",
	centerKopecks,
	showKopecks = false,
	height = 220,
	disableAnimation = false,
	className = "",
}) => {
	const computedTotal = data.reduce(
		(acc, item) => acc + (Number.isFinite(item.valueKopecks) ? Math.max(0, item.valueKopecks) : 0),
		0,
	);
	const displayCenterKopecks = centerKopecks !== undefined ? centerKopecks : computedTotal;
	const positiveData = data.filter((item) => item.valueKopecks > 0);
	const chartData = positiveData.map((item, idx) => ({
		...item,
		resolvedColor: resolveSeriesColor(idx, item.color),
	}));

	return (
		<div className={`space-y-3 min-w-0 max-w-full ${className}`}>
			<div style={{ height }} className="relative w-full min-w-0">
				<ResponsiveContainer width="100%" height={height} minWidth={0} initialDimension={{ width: 280, height }}>
					<PieChart>
						<Pie
							data={chartData}
							dataKey="valueKopecks"
							nameKey="label"
							cx="50%"
							cy="50%"
							innerRadius="62%"
							outerRadius="88%"
							paddingAngle={chartData.length > 1 ? 2 : 0}
							stroke="none"
							isAnimationActive={!disableAnimation}
							animationBegin={0}
							animationDuration={180}
						>
							{chartData.map((entry) => (
								<Cell key={entry.key} fill={entry.resolvedColor} />
							))}
						</Pie>
						<Tooltip
							isAnimationActive={!disableAnimation}
							content={(props) => (
								<DenteRechartsTooltipAdapter
									active={props.active}
									payload={mapTooltipPayload(props.payload)}
									valueMode="kopecks"
									showKopecks={showKopecks}
								/>
							)}
						/>
					</PieChart>
				</ResponsiveContainer>
				<div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-4">
					<span className="text-xs leading-4 text-[var(--ink-muted)]">{centerLabel}</span>
					<DenteMoney
						kopecks={displayCenterKopecks}
						showKopecks={showKopecks}
						size="md"
						align="right"
						className="mt-0.5 !text-center"
					/>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 min-w-0">
				{data.map((item, idx) => (
					<div
						key={item.key}
						className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--paper-soft)]/70 min-w-0"
					>
						<span className="inline-flex items-center gap-2 min-w-0">
							<span
								aria-hidden="true"
								className="w-2 h-2 rounded-full shrink-0"
								style={{ backgroundColor: resolveSeriesColor(idx, item.color) }}
							/>
							<span className="text-xs font-medium text-[var(--ink-2)] truncate">
								{item.label}
							</span>
						</span>
						<DenteMoney
							kopecks={item.valueKopecks}
							showKopecks={showKopecks}
							size="xs"
						/>
					</div>
				))}
			</div>
		</div>
	);
};
