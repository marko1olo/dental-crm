import React, { useId } from "react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import {
	Area,
	AreaChart,
	Bar,
	BarChart,
	type BarShapeProps,
	CartesianGrid,
	Cell,
	ComposedChart,
	LabelList,
	Line,
	Pie,
	PieChart,
	ReferenceArea,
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
	buildChartHatchPatternId,
	ChartHatchPatterns,
	type ChartHatchPatternKind,
	resolveHatchPatternKind,
} from "./chartHatchPatterns";
import {
	formatAxisKopecks,
	formatChartPercent,
	formatCompactBarKopecks,
	resolveSeriesColor,
} from "./chartFormatting";
import {
	type ClinicKpiSettingsOverrides,
	type ClinicKpiTargetPresetKey,
	useClinicKpiTargetCorridor,
} from "./clinicKpiTargetPreset";
import "./chartsTokens.css";

export type ChartDatumValue = string | number | boolean | null | undefined;
export type ChartDataRow = Readonly<Record<string, ChartDatumValue>>;

export interface ChartSeriesSpec {
	readonly dataKey: string;
	readonly label: string;
	readonly color?: string | undefined;
	readonly dashed?: boolean | undefined;
	readonly stackId?: string | undefined;
	readonly hatchPattern?: ChartHatchPatternKind | undefined;
}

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
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly className?: string | undefined;
}

export interface WaterfallConnectorSegment {
	readonly fromX: string;
	readonly toX: string;
	readonly y: number;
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
	readonly targetPreset?: ClinicKpiTargetPresetKey | undefined;
	readonly targetRange?: readonly [number, number] | undefined;
	readonly normRange?: readonly [number, number] | undefined;
	readonly targetRangeLabel?: string | undefined;
	readonly kpiOverrides?: ClinicKpiSettingsOverrides | undefined;
	readonly showValueLabels?: boolean | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly onBarClick?: ((datum: ChartDataRow, index: number) => void) | undefined;
	readonly isBarClickable?: ((datum: ChartDataRow, index: number) => boolean) | undefined;
	readonly underCorridorTooltipHint?: string | undefined;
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
	readonly showValueLabels?: boolean | undefined;
	readonly isWaterfall?: boolean | undefined;
	readonly waterfallConnectors?: readonly WaterfallConnectorSegment[] | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly hiddenKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly className?: string | undefined;
}

export interface DenteDonutDatum {
	readonly key: string;
	readonly label: string;
	readonly valueKopecks: number;
	readonly color?: string | undefined;
	readonly hatchPattern?: ChartHatchPatternKind | undefined;
}

export interface DenteDonutChartProps {
	readonly data: readonly DenteDonutDatum[];
	readonly centerLabel?: string | undefined;
	readonly centerKopecks?: number | bigint | null | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly showHatchPatterns?: boolean | undefined;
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
	readonly targetRange?: readonly [number, number] | undefined;
	readonly normRange?: readonly [number, number] | undefined;
	readonly valueMode: "kopecks" | "number" | "percent";
}): readonly [number, number] {
	const { data, series, hiddenKeys, referenceValue, targetRange, normRange, valueMode } = params;
	const effectiveRange = targetRange ?? normRange;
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

	if (effectiveRange) {
		const [rMin, rMax] = effectiveRange;
		if (Number.isFinite(rMin)) {
			hasNumeric = true;
			if (rMin < minVal) minVal = rMin;
			if (rMin > maxVal) maxVal = rMin;
		}
		if (Number.isFinite(rMax)) {
			hasNumeric = true;
			if (rMax < minVal) minVal = rMax;
			if (rMax > maxVal) maxVal = rMax;
		}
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
	const domainMin = minVal < 0 ? Math.floor(minVal - span * 0.14) : 0;
	const domainMax = maxVal > 0 ? Math.ceil(maxVal + span * 0.16) : 0;
	return [domainMin, domainMax === domainMin ? domainMin + 1 : domainMax];
}

export type BarCornerRadii = readonly [number, number, number, number];

export function buildRoundedBarSvgPath(
	x: number,
	y: number,
	width: number,
	height: number,
	radii: BarCornerRadii,
): string {
	const w = Math.max(0, width);
	const h = Math.max(0, height);
	if (w <= 0 || h <= 0) return "";
	const maxR = Math.min(w / 2, h / 2);
	const tl = Math.min(radii[0], maxR);
	const tr = Math.min(radii[1], maxR);
	const br = Math.min(radii[2], maxR);
	const bl = Math.min(radii[3], maxR);

	return [
		`M ${(x + tl).toFixed(2)} ${y.toFixed(2)}`,
		`H ${(x + w - tr).toFixed(2)}`,
		tr > 0 ? `A ${tr.toFixed(2)} ${tr.toFixed(2)} 0 0 1 ${(x + w).toFixed(2)} ${(y + tr).toFixed(2)}` : `L ${(x + w).toFixed(2)} ${y.toFixed(2)}`,
		`V ${(y + h - br).toFixed(2)}`,
		br > 0 ? `A ${br.toFixed(2)} ${br.toFixed(2)} 0 0 1 ${(x + w - br).toFixed(2)} ${(y + h).toFixed(2)}` : `L ${(x + w).toFixed(2)} ${(y + h).toFixed(2)}`,
		`H ${(x + bl).toFixed(2)}`,
		bl > 0 ? `A ${bl.toFixed(2)} ${bl.toFixed(2)} 0 0 1 ${x.toFixed(2)} ${(y + h - bl).toFixed(2)}` : `L ${x.toFixed(2)} ${(y + h).toFixed(2)}`,
		`V ${(y + tl).toFixed(2)}`,
		tl > 0 ? `A ${tl.toFixed(2)} ${tl.toFixed(2)} 0 0 1 ${(x + tl).toFixed(2)} ${y.toFixed(2)}` : `L ${x.toFixed(2)} ${y.toFixed(2)}`,
		"Z",
	].join(" ");
}

export function resolveStandardBarRadii(
	rawValue: ChartDatumValue | readonly number[],
	layout: "horizontal" | "vertical",
): BarCornerRadii {
	const scalar = Array.isArray(rawValue) ? (rawValue[1] ?? 0) - (rawValue[0] ?? 0) : rawValue;
	const num = typeof scalar === "number" ? scalar : Number(scalar ?? 0);
	const isNegative = Number.isFinite(num) && num < 0;
	if (layout === "vertical") {
		return isNegative ? [6, 0, 0, 6] : [0, 6, 6, 0];
	}
	return isNegative ? [0, 0, 6, 6] : [6, 6, 0, 0];
}

export function resolveWaterfallBarRadii(
	row: ChartDataRow | undefined,
	dataKey: string,
): BarCornerRadii {
	const offsetRaw = row?.wfOffsetKopecks;
	const offsetNum = typeof offsetRaw === "number" ? offsetRaw : Number(offsetRaw ?? 0);
	const isAnchoredAtZero = !Number.isFinite(offsetNum) || offsetNum === 0;

	if (dataKey === "subtotalKopecks" || dataKey === "resultPositiveKopecks") {
		return [6, 6, 0, 0];
	}
	if (dataKey === "deficitKopecks") {
		return isAnchoredAtZero ? [0, 0, 6, 6] : [6, 6, 6, 6];
	}
	if (dataKey === "inflowKopecks" || dataKey === "outflowKopecks") {
		return isAnchoredAtZero ? [6, 6, 0, 0] : [6, 6, 6, 6];
	}
	const val = row?.[dataKey];
	return resolveStandardBarRadii(val, "horizontal");
}

export function formatBarValueLabel(
	rawValue: unknown,
	valueMode: "kopecks" | "number" | "percent",
): string {
	if (rawValue === null || rawValue === undefined || rawValue === "") return "";
	const num = typeof rawValue === "number" ? rawValue : Number(rawValue);
	if (!Number.isFinite(num) || num === 0) return "";
	if (valueMode === "kopecks") return formatCompactBarKopecks(num);
	if (valueMode === "percent") return formatChartPercent(num);
	return num.toLocaleString("ru-RU");
}

function readRowFromBarShapeProps(props: BarShapeProps): ChartDataRow | undefined {
	const payloadUnknown: unknown = props.payload;
	if (!payloadUnknown || typeof payloadUnknown !== "object" || Array.isArray(payloadUnknown)) {
		return undefined;
	}
	const out: Record<string, ChartDatumValue> = {};
	for (const [k, v] of Object.entries(payloadUnknown)) {
		if (
			typeof v === "string" ||
			typeof v === "number" ||
			typeof v === "boolean" ||
			v === null ||
			v === undefined
		) {
			out[k] = v;
		}
	}
	return out;
}

interface RoundedGradientBarProps {
	readonly barProps: BarShapeProps;
	readonly fillUrl: string;
	readonly strokeColor: string;
	readonly radii: BarCornerRadii;
	readonly clickable?: boolean | undefined;
	readonly underCorridor?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
	readonly onBarActivate?: (() => void) | undefined;
}

const RoundedGradientBarShape: React.FC<RoundedGradientBarProps> = ({
	barProps,
	fillUrl,
	strokeColor,
	radii,
	clickable = false,
	underCorridor = false,
	ariaLabel,
	onBarActivate,
}) => {
	const rawX = Number(barProps.x);
	const rawY = Number(barProps.y);
	const rawW = Number(barProps.width);
	const rawH = Number(barProps.height);
	if (!Number.isFinite(rawX) || !Number.isFinite(rawY) || !Number.isFinite(rawW) || !Number.isFinite(rawH)) {
		return null;
	}
	const x = rawW < 0 ? rawX + rawW : rawX;
	const y = rawH < 0 ? rawY + rawH : rawY;
	const w = Math.abs(rawW);
	const h = Math.abs(rawH);
	if (w < 0.5 || h < 0.5) return null;

	const pathD = buildRoundedBarSvgPath(x, y, w, h, radii);
	if (!pathD) return null;

	return (
		<g
			role={clickable ? "button" : undefined}
			tabIndex={clickable ? 0 : undefined}
			aria-label={clickable ? ariaLabel : undefined}
			data-bar-clickable={clickable ? "true" : undefined}
			data-under-corridor={underCorridor ? "true" : undefined}
			style={clickable ? { cursor: "pointer" } : undefined}
			onClick={
				clickable && onBarActivate
					? (e) => {
							e.stopPropagation();
							onBarActivate();
						}
					: undefined
			}
			onKeyDown={
				clickable && onBarActivate
					? (e) => {
							if (e.key === "Enter" || e.key === " ") {
								e.preventDefault();
								onBarActivate();
							}
						}
					: undefined
			}
		>
			<path d={pathD} fill="var(--paper)" />
			<path
				d={pathD}
				fill={fillUrl}
				stroke={strokeColor}
				strokeOpacity={barProps.isActive ? 0.72 : 0.24}
				strokeWidth={barProps.isActive ? 1.5 : 0.75}
			/>
		</g>
	);
};

function renderBarValueLabel(
	props: {
		readonly x?: number | string | undefined;
		readonly y?: number | string | undefined;
		readonly width?: number | string | undefined;
		readonly height?: number | string | undefined;
		readonly value?: number | string | boolean | null | undefined;
	},
	isVerticalBars: boolean,
	valueMode: "kopecks" | "number" | "percent",
	fontSize: number,
): React.ReactElement | null {
	const rawX = Number(props.x);
	const rawY = Number(props.y);
	const rawW = Number(props.width);
	const rawH = Number(props.height);
	if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return null;
	const text = formatBarValueLabel(props.value, valueMode);
	if (!text) return null;
	const w = Number.isFinite(rawW) ? Math.abs(rawW) : 0;
	const h = Number.isFinite(rawH) ? Math.abs(rawH) : 0;
	const numVal = typeof props.value === "number" ? props.value : Number(props.value ?? 0);
	const isNeg = Number.isFinite(numVal) && numVal < 0;
	const tx = isVerticalBars ? (isNeg ? rawX - 6 : rawX + w + 6) : rawX + w / 2;
	const fitsInsideBarBase = !isVerticalBars && !isNeg && h >= 19 && w >= 22 && text.length <= 5;
	if (fitsInsideBarBase) {
		const pillW = Math.max(20, Math.min(w - 2, Math.round(text.length * 6.2 + 8)));
		const pillH = 14;
		const pillY = rawY + h - pillH - 4;
		return (
			<g>
				<rect
					x={tx - pillW / 2}
					y={pillY}
					width={pillW}
					height={pillH}
					rx={4}
					fill="var(--paper)"
					fillOpacity={0.94}
				/>
				<text
					x={tx}
					y={pillY + 10.5}
					textAnchor="middle"
					fill="var(--ink)"
					fontSize={fontSize}
					fontWeight={600}
					fontFamily="var(--font-mono, ui-monospace, monospace)"
					style={{ fontVariantNumeric: "tabular-nums" }}
				>
					{text}
				</text>
			</g>
		);
	}
	const ty = isVerticalBars ? rawY + h / 2 + 4 : isNeg ? rawY + h + 13 : rawY - 5;
	return (
		<text
			x={tx}
			y={ty}
			textAnchor={isVerticalBars ? (isNeg ? "end" : "start") : "middle"}
			fill="var(--ink-2)"
			stroke="var(--paper)"
			strokeWidth={5}
			strokeLinejoin="round"
			fontSize={fontSize}
			fontFamily="var(--font-mono, ui-monospace, monospace)"
			style={{ fontVariantNumeric: "tabular-nums", paintOrder: "stroke fill" }}
		>
			{text}
		</text>
	);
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
		readonly payload?: unknown;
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
		payload: entry.payload,
	}));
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
	disableAnimation = false,
	hiddenKeys,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const hidden = toHiddenSet(hiddenKeys);
	const chartData = resolveMutableData(data);
	const curveType = smooth ? "monotone" : "linear";
	const isLineOnly = variant === "line";

	const ChartContainer = isLineOnly ? ComposedChart : AreaChart;

	return (
		<div
			style={{ height }}
			data-chart-variant={variant}
			data-chart-smooth={String(smooth)}
			className={`w-full min-w-0 ${className}`}
		>
			<ResponsiveContainer width="100%" height={height} minWidth={0} initialDimension={{ width: 480, height }}>
				<ChartContainer data={chartData} margin={{ top: 14, right: 12, left: 0, bottom: 4 }}>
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
						if (isLineOnly) {
							return (
								<Line
									key={s.dataKey}
									type={curveType}
									dataKey={s.dataKey}
									name={s.label}
									stroke={color}
									strokeWidth={2}
									{...(s.dashed ? { strokeDasharray: "5 4" } : {})}
									isAnimationActive={!disableAnimation}
									animationDuration={220}
									dot={{ r: 2.5, strokeWidth: 1.5, fill: color, stroke: "var(--paper)" }}
									activeDot={{ r: 4, strokeWidth: 1.5, stroke: "var(--paper)" }}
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
				</ChartContainer>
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
	targetPreset,
	targetRange,
	normRange,
	targetRangeLabel,
	kpiOverrides,
	showValueLabels,
	disableAnimation = false,
	hiddenKeys,
	onBarClick,
	isBarClickable,
	underCorridorTooltipHint,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const isNarrowViewport = useIsMobile(520);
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
			data-kpi-norm-range={effectiveTargetRange ? `${effectiveTargetRange[0]}-${effectiveTargetRange[1]}` : undefined}
			data-kpi-norm-label={effectiveTargetRangeLabel}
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
			<ResponsiveContainer width="100%" height={plotHeight} minWidth={0} initialDimension={{ width: 480, height: plotHeight }}>
				<BarChart
					data={chartData}
					layout={layout}
					barCategoryGap="22%"
					margin={{ top: height <= 125 ? 12 : 20, right: isVerticalBars ? 42 : 12, left: isVerticalBars ? 8 : 0, bottom: height <= 125 ? 2 : 4 }}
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
								animationDuration={220}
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
									return (
										<RoundedGradientBarShape
											barProps={barProps}
											fillUrl={isNegative ? negGradUrl : posGradUrl}
											strokeColor={isNegative ? "var(--chart-negative)" : color}
											radii={resolveStandardBarRadii(rawVal, layout)}
											clickable={clickable}
											underCorridor={isUnderCorridor}
											ariaLabel={ariaLabel}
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
	showValueLabels = false,
	isWaterfall = false,
	waterfallConnectors,
	disableAnimation = false,
	hiddenKeys,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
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

	return (
		<div style={{ height }} className={`w-full min-w-0 ${className}`}>
			<ResponsiveContainer width="100%" height={height} minWidth={0} initialDimension={{ width: 480, height }}>
				<ComposedChart
					data={chartData}
					barCategoryGap="22%"
					margin={{ top: showValueLabels ? 24 : 14, right: compactCategories ? 8 : 12, left: 0, bottom: angleNarrow ? 12 : 4 }}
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
								animationDuration={220}
								{...(isTransparentSpacer
									? {}
									: {
											shape: (barProps: BarShapeProps) => {
												const row = readRowFromBarShapeProps(barProps);
												const radii = isWaterfall
													? resolveWaterfallBarRadii(row, s.dataKey)
													: resolveStandardBarRadii(
															row ? row[s.dataKey] : barProps.value,
															"horizontal",
														);
												return (
													<RoundedGradientBarShape
														barProps={barProps}
														fillUrl={gradUrl}
														strokeColor={color}
														radii={radii}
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
												isWaterfall && (s.dataKey === "outflowKopecks" || s.dataKey === "deficitKopecks")
													? -Math.abs(numVal)
													: numVal;
											const txt = formatBarValueLabel(signedNum, valueMode);
											if (!txt) return null;
											const isNegLabel = signedNum < 0;
											const textX = xPos + w / 2;
											const textY = isNegLabel ? Math.max(yPos, yPos + h) + 12 : Math.min(yPos, yPos + h) - 6;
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
						return (
							<Line
								key={s.dataKey}
								type="monotone"
								dataKey={s.dataKey}
								name={s.label}
								stroke={color}
								strokeWidth={2}
								zIndex={450}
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
	showHatchPatterns = true,
	height = 220,
	disableAnimation = false,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const computedTotal = data.reduce(
		(acc, item) => acc + (Number.isFinite(item.valueKopecks) ? Math.max(0, item.valueKopecks) : 0),
		0,
	);
	const displayCenterKopecks = centerKopecks !== undefined ? centerKopecks : computedTotal;
	const positiveData = data.filter((item) => item.valueKopecks > 0);
	const chartData = positiveData.map((item, idx) => ({
		...item,
		resolvedColor: resolveSeriesColor(idx, item.color),
		resolvedHatch: resolveHatchPatternKind(idx, item.hatchPattern),
	}));
	const hatchItems = chartData.map((item) => ({
		idSuffix: item.key,
		color: item.resolvedColor,
		pattern: showHatchPatterns ? item.resolvedHatch : ("solid" as const),
	}));

	return (
		<div className={`space-y-3 min-w-0 max-w-full ${className}`}>
			<div style={{ height }} className="relative w-full min-w-0">
				<svg aria-hidden="true" width={0} height={0} className="absolute pointer-events-none overflow-hidden">
					<defs>
						<ChartHatchPatterns uid={uid} items={hatchItems} />
					</defs>
				</svg>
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
								<Cell
									key={entry.key}
									fill={
										showHatchPatterns && entry.resolvedHatch !== "solid"
											? `url(#${buildChartHatchPatternId(uid, entry.key)})`
											: entry.resolvedColor
									}
								/>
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
