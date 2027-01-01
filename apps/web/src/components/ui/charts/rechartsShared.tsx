import React from "react";
import type { BarShapeProps } from "recharts";
import type { RechartsTooltipPayloadEntry } from "./DenteChartTooltip";
import type { ChartHatchPatternKind } from "./chartHatchPatterns";
import {
	formatAxisKopecks,
	formatChartNumber,
	formatChartPercent,
	formatCompactBarKopecks,
} from "./chartFormatting";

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

export interface WaterfallConnectorSegment {
	readonly fromX: string;
	readonly toX: string;
	readonly y: number;
}

export type BarCornerRadii = readonly [number, number, number, number];

export function toHiddenSet(
	hiddenKeys?: ReadonlySet<string> | readonly string[],
): ReadonlySet<string> {
	if (!hiddenKeys) return new Set();
	return hiddenKeys instanceof Set ? hiddenKeys : new Set(hiddenKeys);
}

export function formatTickByMode(
	rawValue: string | number,
	valueMode: "kopecks" | "number" | "percent",
	locale?: string | undefined,
): string {
	const num = typeof rawValue === "number" ? rawValue : Number(rawValue);
	if (!Number.isFinite(num)) return String(rawValue);
	if (valueMode === "kopecks") return formatAxisKopecks(num, { locale });
	if (valueMode === "percent") return formatChartPercent(num, locale);
	return formatChartNumber(num, { locale });
}

export function resolveMutableData(data: readonly ChartDataRow[]): ChartDataRow[] {
	return [...data];
}

export function computeSeriesAverage(
	data: readonly ChartDataRow[],
	dataKey: string | undefined,
): number | null {
	if (!dataKey || data.length === 0) return null;
	let sum = 0;
	let count = 0;
	for (const row of data) {
		const raw = row[dataKey];
		if (raw === null || raw === undefined || raw === "") continue;
		const num = typeof raw === "number" ? raw : Number(raw);
		if (!Number.isFinite(num)) continue;
		sum += num;
		count += 1;
	}
	if (count === 0) return null;
	return Math.round(sum / count);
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
		tr > 0
			? `A ${tr.toFixed(2)} ${tr.toFixed(2)} 0 0 1 ${(x + w).toFixed(2)} ${(y + tr).toFixed(2)}`
			: `L ${(x + w).toFixed(2)} ${y.toFixed(2)}`,
		`V ${(y + h - br).toFixed(2)}`,
		br > 0
			? `A ${br.toFixed(2)} ${br.toFixed(2)} 0 0 1 ${(x + w - br).toFixed(2)} ${(y + h).toFixed(2)}`
			: `L ${(x + w).toFixed(2)} ${(y + h).toFixed(2)}`,
		`H ${(x + bl).toFixed(2)}`,
		bl > 0
			? `A ${bl.toFixed(2)} ${bl.toFixed(2)} 0 0 1 ${x.toFixed(2)} ${(y + h - bl).toFixed(2)}`
			: `L ${x.toFixed(2)} ${(y + h).toFixed(2)}`,
		`V ${(y + tl).toFixed(2)}`,
		tl > 0
			? `A ${tl.toFixed(2)} ${tl.toFixed(2)} 0 0 1 ${(x + tl).toFixed(2)} ${y.toFixed(2)}`
			: `L ${x.toFixed(2)} ${y.toFixed(2)}`,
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
	locale?: string | undefined,
): string {
	if (rawValue === null || rawValue === undefined || rawValue === "") return "";
	const num = typeof rawValue === "number" ? rawValue : Number(rawValue);
	if (!Number.isFinite(num) || num === 0) return "";
	if (valueMode === "kopecks") return formatCompactBarKopecks(num, { locale });
	if (valueMode === "percent") return formatChartPercent(num, locale);
	return formatChartNumber(num, { locale });
}

export function resolveBarCellFill(rawValue: ChartDatumValue, defaultColor: string): string {
	const num = typeof rawValue === "number" ? rawValue : Number(rawValue ?? 0);
	return Number.isFinite(num) && num < 0 ? "var(--chart-negative)" : defaultColor;
}

export function resolveBarChartCategoryTickConfig(
	categoryCount: number,
): {
	readonly interval: 0 | "preserveStartEnd";
	readonly minTickGap: number;
	readonly fontSize: number;
} {
	if (categoryCount <= 6) {
		return { interval: 0, minTickGap: 6, fontSize: 10 };
	}
	return { interval: "preserveStartEnd", minTickGap: 16, fontSize: 11 };
}

export function mapTooltipPayload(
	payload:
		| readonly {
				readonly dataKey?: unknown;
				readonly name?: string | number | undefined;
				readonly value?: number | string | readonly (number | string)[] | undefined;
				readonly color?: string | undefined;
				readonly payload?: unknown;
		  }[]
		| undefined,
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

export function readRowFromBarShapeProps(props: BarShapeProps): ChartDataRow | undefined {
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

export interface RoundedGradientBarProps {
	readonly barProps: BarShapeProps;
	readonly fillUrl: string;
	readonly strokeColor: string;
	readonly radii: BarCornerRadii;
	readonly clickable?: boolean | undefined;
	readonly dimmed?: boolean | undefined;
	readonly emphasized?: boolean | undefined;
	readonly underCorridor?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
	readonly onBarActivate?: (() => void) | undefined;
	readonly onBarMouseEnter?: (() => void) | undefined;
	readonly onBarMouseLeave?: (() => void) | undefined;
}

export const RoundedGradientBarShape: React.FC<RoundedGradientBarProps> = ({
	barProps,
	fillUrl,
	strokeColor,
	radii,
	clickable = false,
	dimmed = false,
	emphasized = false,
	underCorridor = false,
	ariaLabel,
	onBarActivate,
	onBarMouseEnter,
	onBarMouseLeave,
}) => {
	const rawX = Number(barProps.x);
	const rawY = Number(barProps.y);
	const rawW = Number(barProps.width);
	const rawH = Number(barProps.height);
	if (
		!Number.isFinite(rawX) ||
		!Number.isFinite(rawY) ||
		!Number.isFinite(rawW) ||
		!Number.isFinite(rawH)
	) {
		return null;
	}
	const x = rawW < 0 ? rawX + rawW : rawX;
	const y = rawH < 0 ? rawY + rawH : rawY;
	const w = Math.abs(rawW);
	const h = Math.abs(rawH);
	if (w < 0.5 || h < 0.5) return null;

	const pathD = buildRoundedBarSvgPath(x, y, w, h, radii);
	if (!pathD) return null;

	const isActive = Boolean(barProps.isActive || emphasized);

	return (
		<g
			role={clickable ? "button" : undefined}
			tabIndex={clickable ? 0 : undefined}
			aria-label={clickable ? ariaLabel : undefined}
			data-bar-clickable={clickable ? "true" : undefined}
			data-under-corridor={underCorridor ? "true" : undefined}
			opacity={dimmed ? 0.36 : 1}
			style={clickable ? { cursor: "pointer" } : undefined}
			onMouseEnter={onBarMouseEnter}
			onMouseLeave={onBarMouseLeave}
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
				strokeOpacity={isActive ? 0.85 : 0.24}
				strokeWidth={isActive ? 1.5 : 0.75}
			/>
		</g>
	);
};

export function renderBarValueLabel(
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
	if (
		!Number.isFinite(rawX) ||
		!Number.isFinite(rawY) ||
		!Number.isFinite(rawW) ||
		!Number.isFinite(rawH)
	) {
		return null;
	}
	const w = Math.abs(rawW);
	const h = Math.abs(rawH);
	if (w <= 0 || h <= 0) return null;
	const text = formatBarValueLabel(props.value, valueMode);
	if (!text) return null;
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

export interface DoubleRingActiveDotProps {
	readonly cx?: number | undefined;
	readonly cy?: number | undefined;
	readonly color: string;
	readonly onClick?: (() => void) | undefined;
}

export const DoubleRingActiveDot: React.FC<DoubleRingActiveDotProps> = ({
	cx,
	cy,
	color,
	onClick,
}) => {
	if (typeof cx !== "number" || typeof cy !== "number" || !Number.isFinite(cx) || !Number.isFinite(cy)) {
		return null;
	}
	return (
		<g
			onClick={onClick}
			style={onClick ? { cursor: "pointer" } : undefined}
		>
			<circle cx={cx} cy={cy} r={8} fill={color} fillOpacity={0.2} />
			<circle
				cx={cx}
				cy={cy}
				r={4.25}
				fill={color}
				stroke="var(--paper)"
				strokeWidth={2}
			/>
		</g>
	);
};

export interface ReferencePillLabelViewBox {
	readonly x?: number | undefined;
	readonly y?: number | undefined;
	readonly width?: number | undefined;
	readonly height?: number | undefined;
}

export type ReferencePillTone = "neutral" | "positive" | "negative" | "warning" | "accent";

export interface ReferencePillLabelProps {
	readonly viewBox?: ReferencePillLabelViewBox | undefined;
	readonly text: string;
	readonly tone?: ReferencePillTone | undefined;
	readonly align?: "left" | "right" | undefined;
	/** Places the pill cleanly in the right chart gutter outside plotted curves. */
	readonly outsideRight?: boolean | undefined;
}

const REFERENCE_PILL_TONE_COLORS: Record<
	ReferencePillTone,
	{ readonly stroke: string; readonly fg: string }
> = {
	neutral: { stroke: "var(--line-strong)", fg: "var(--chart-axis)" },
	positive: { stroke: "var(--chart-positive)", fg: "var(--chart-delta-pos-fg, var(--chart-positive))" },
	negative: { stroke: "var(--chart-negative)", fg: "var(--chart-negative)" },
	warning: { stroke: "var(--warn-fg)", fg: "var(--warn-fg)" },
	accent: { stroke: "var(--primary)", fg: "var(--primary)" },
};

export const ReferencePillLabel: React.FC<ReferencePillLabelProps> = ({
	viewBox,
	text,
	tone = "neutral",
	align = "right",
	outsideRight = false,
}) => {
	const trimmed = text.trim();
	if (!trimmed) return null;

	const vbX = Number.isFinite(viewBox?.x) ? (viewBox?.x ?? 0) : 0;
	const vbY = Number.isFinite(viewBox?.y) ? (viewBox?.y ?? 0) : 0;
	const vbW = Number.isFinite(viewBox?.width) ? Math.max(0, viewBox?.width ?? 0) : 0;
	const vbH = Number.isFinite(viewBox?.height) ? Math.max(0, viewBox?.height ?? 0) : 0;

	const padX = 8;
	const pillH = 20;
	const estTextW = Math.ceil(trimmed.length * 6.2);
	const rawPillW = estTextW + padX * 2;
	const pillW =
		!outsideRight && vbW > 0 ? Math.min(rawPillW, Math.max(24, vbW - 8)) : rawPillW;

	const rawX = outsideRight
		? vbX + vbW + 6
		: align === "left"
			? vbX + 4
			: vbW > 0
				? vbX + vbW - pillW - 4
				: vbX + 4;
	const maxClampedX = vbW > 0 ? Math.max(vbX, vbX + vbW - pillW) : rawX;
	const clampedX = outsideRight ? rawX : Math.min(Math.max(rawX, vbX), maxClampedX);

	const rawY = vbY - pillH / 2;
	const maxClampedY = vbH > 0 ? Math.max(vbY, vbY + vbH - pillH) : rawY;
	const clampedY = outsideRight ? rawY : Math.min(Math.max(rawY, vbY), maxClampedY);

	const palette = REFERENCE_PILL_TONE_COLORS[tone];

	return (
		<g data-testid="chart-reference-pill" style={{ pointerEvents: "none" }}>
			<rect
				x={clampedX}
				y={clampedY}
				width={pillW}
				height={pillH}
				rx={pillH / 2}
				fill="var(--paper)"
				stroke={palette.stroke}
				strokeWidth={1}
			/>
			<text
				x={clampedX + pillW / 2}
				y={clampedY + pillH / 2 + 3.5}
				textAnchor="middle"
				fill={palette.fg}
				fontSize={10.5}
				fontWeight={600}
				style={{ fontVariantNumeric: "tabular-nums" }}
			>
				{trimmed}
			</text>
		</g>
	);
};
