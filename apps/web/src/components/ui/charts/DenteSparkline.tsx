import React, { useId, useMemo, useState } from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatChartKopecks, formatChartNumber, formatChartPercent } from "./chartFormatting";
import "./chartsTokens.css";

export interface DenteSparklinePoint {
	readonly label?: string | undefined;
	readonly value: number;
}

export interface DenteSparklineHoverPoint {
	readonly index: number;
	readonly value: number;
	readonly label?: string | undefined;
	readonly formattedValue: string;
}

export interface DenteSparklineProps {
	readonly values: readonly (number | DenteSparklinePoint)[];
	readonly variant?: "line" | "bars" | undefined;
	readonly width?: number | undefined;
	readonly height?: number | undefined;
	readonly color?: string | undefined;
	readonly strokeWidth?: number | undefined;
	readonly showArea?: boolean | undefined;
	readonly showEndDot?: boolean | undefined;
	readonly interactive?: boolean | undefined;
	readonly valueMode?: "kopecks" | "number" | "percent" | undefined;
	readonly locale?: string | undefined;
	readonly referenceValue?: number | undefined;
	readonly onHoverPoint?: ((point: DenteSparklineHoverPoint | null) => void) | undefined;
	readonly showInlineTooltip?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

interface NormalizedSparkPoint {
	readonly value: number;
	readonly label?: string | undefined;
}

interface Point2D {
	readonly x: number;
	readonly y: number;
}

function formatSparkValue(
	value: number,
	valueMode: "kopecks" | "number" | "percent",
	locale?: string | undefined,
): string {
	if (!Number.isFinite(value)) return "—";
	if (valueMode === "kopecks") return formatChartKopecks(Math.round(value), { locale });
	if (valueMode === "percent") return formatChartPercent(value, locale);
	return formatChartNumber(value, { locale });
}

function buildSmoothSvgPath(points: readonly Point2D[]): string {
	if (points.length === 0) return "";
	const first = points[0];
	if (!first) return "";
	if (points.length === 1) return `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`;

	let d = `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`;
	for (let i = 0; i < points.length - 1; i++) {
		const p0 = points[Math.max(0, i - 1)] ?? first;
		const p1 = points[i] ?? first;
		const p2 = points[i + 1] ?? p1;
		const p3 = points[Math.min(points.length - 1, i + 2)] ?? p2;

		const minSegY = Math.min(p1.y, p2.y);
		const maxSegY = Math.max(p1.y, p2.y);
		const cp1x = p1.x + (p2.x - p0.x) / 6;
		const cp1y = Math.min(maxSegY, Math.max(minSegY, p1.y + (p2.y - p0.y) / 6));
		const cp2x = p2.x - (p3.x - p1.x) / 6;
		const cp2y = Math.min(maxSegY, Math.max(minSegY, p2.y - (p3.y - p1.y) / 6));

		d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
	}
	return d;
}

/**
 * Zero-dependency inline SVG sparkline (< 5 KB, 60 FPS on 4GB RAM / Celeron).
 * Isolates `<linearGradient>` via `useId()` (Mandate 8ar), supports interactive hover/keyboard scrubbing
 * and reference threshold line, and degrades gracefully on 0–1 point without inline `style=` bloat.
 */
export const DenteSparkline: React.FC<DenteSparklineProps> = ({
	values,
	variant = "line",
	width = 84,
	height = 28,
	color = "var(--chart-series-1)",
	strokeWidth = 1.75,
	showArea = true,
	showEndDot = true,
	interactive,
	valueMode = "number",
	locale,
	referenceValue,
	onHoverPoint,
	showInlineTooltip = false,
	ariaLabel = "Тренд показателя",
	className = "",
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveLocale = locale?.trim() || clinicLocale.staffUiLocale;
	const uid = useId().replace(/:/g, "");
	const gradientId = `${uid}-spark-fill`;
	const [activeIndex, setActiveIndex] = useState<number | null>(null);

	const normalizedPoints = useMemo<readonly NormalizedSparkPoint[]>(() => {
		const out: NormalizedSparkPoint[] = [];
		for (const item of values) {
			if (typeof item === "number") {
				if (Number.isFinite(item)) {
					out.push({ value: item });
				}
			} else if (Number.isFinite(item.value)) {
				out.push({ value: item.value, label: item.label });
			}
		}
		return out;
	}, [values]);

	const numericValues = useMemo(
		() => normalizedPoints.map((pt) => pt.value),
		[normalizedPoints],
	);

	const isInteractive = Boolean(interactive ?? onHoverPoint !== undefined);

	const safeW = Math.max(24, Math.round(width));
	const safeH = Math.max(16, Math.round(height));
	const padX = 3;
	const padY = 4;
	const innerW = safeW - padX * 2;
	const innerH = safeH - padY * 2;

	const { coords, minVal, maxVal, referenceY } = useMemo(() => {
		if (numericValues.length === 0) {
			return { coords: [] as readonly Point2D[], minVal: 0, maxVal: 0, referenceY: null as number | null };
		}
		if (numericValues.length === 1) {
			return {
				coords: [{ x: safeW / 2, y: safeH / 2 }] as readonly Point2D[],
				minVal: numericValues[0] ?? 0,
				maxVal: numericValues[0] ?? 0,
				referenceY: null as number | null,
			};
		}
		let min = Math.min(...numericValues);
		let max = Math.max(...numericValues);
		if (referenceValue !== undefined && Number.isFinite(referenceValue)) {
			if (referenceValue < min) min = referenceValue;
			if (referenceValue > max) max = referenceValue;
		}
		const range = max - min;
		const mapped = numericValues.map((val, idx) => {
			const x = padX + (idx / (numericValues.length - 1)) * innerW;
			const normalizedY = range === 0 ? 0.5 : (val - min) / range;
			const y = padY + (1 - normalizedY) * innerH;
			return { x, y };
		});
		const refY =
			referenceValue !== undefined && Number.isFinite(referenceValue)
				? padY + (1 - (range === 0 ? 0.5 : (referenceValue - min) / range)) * innerH
				: null;
		return { coords: mapped, minVal: min, maxVal: max, referenceY: refY };
	}, [innerH, innerW, numericValues, referenceValue, safeH, safeW]);

	const emitHover = (nextIndex: number | null) => {
		setActiveIndex(nextIndex);
		if (!onHoverPoint) return;
		if (nextIndex === null) {
			onHoverPoint(null);
			return;
		}
		const pt = normalizedPoints[nextIndex];
		if (!pt) {
			onHoverPoint(null);
			return;
		}
		onHoverPoint({
			index: nextIndex,
			value: pt.value,
			label: pt.label,
			formattedValue: formatSparkValue(pt.value, valueMode, effectiveLocale),
		});
	};

	const handlePointerScrub = (clientX: number, rect: DOMRect) => {
		if (!isInteractive || normalizedPoints.length === 0 || rect.width <= 0) return;
		const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
		const nextIdx =
			normalizedPoints.length === 1
				? 0
				: Math.min(
						normalizedPoints.length - 1,
						Math.round(ratio * (normalizedPoints.length - 1)),
					);
		emitHover(nextIdx);
	};

	const handleKeyDown = (event: React.KeyboardEvent<SVGSVGElement>) => {
		if (!isInteractive || normalizedPoints.length === 0) return;
		if (event.key === "ArrowRight") {
			event.preventDefault();
			const next =
				activeIndex === null ? 0 : Math.min(normalizedPoints.length - 1, activeIndex + 1);
			emitHover(next);
		} else if (event.key === "ArrowLeft") {
			event.preventDefault();
			const next =
				activeIndex === null
					? normalizedPoints.length - 1
					: Math.max(0, activeIndex - 1);
			emitHover(next);
		} else if (event.key === "Escape") {
			emitHover(null);
		}
	};

	if (numericValues.length === 0) {
		return (
			<svg
				width={safeW}
				height={safeH}
				viewBox={`0 0 ${safeW} ${safeH}`}
				role="img"
				aria-label={`${ariaLabel}: нет данных`}
				className={`dente-chart-svg shrink-0 overflow-visible ${className}`}
			>
				<line
					x1={padX}
					y1={safeH / 2}
					x2={safeW - padX}
					y2={safeH / 2}
					stroke="var(--chart-axis)"
					strokeWidth={1}
					strokeDasharray="3 3"
					opacity={0.45}
				/>
			</svg>
		);
	}

	if (numericValues.length === 1) {
		const pt = coords[0] ?? { x: safeW / 2, y: safeH / 2 };
		return (
			<svg
				width={safeW}
				height={safeH}
				viewBox={`0 0 ${safeW} ${safeH}`}
				role="img"
				aria-label={ariaLabel}
				data-sparkline-interactive={isInteractive ? "true" : undefined}
				className={`dente-chart-svg shrink-0 overflow-visible ${className}`}
			>
				<line
					x1={padX}
					y1={pt.y}
					x2={safeW - padX}
					y2={pt.y}
					stroke="var(--chart-grid)"
					strokeWidth={1}
					strokeDasharray="3 3"
				/>
				<circle cx={pt.x} cy={pt.y} r={3} fill={color} />
			</svg>
		);
	}

	const interactiveHandlers = isInteractive
		? {
				tabIndex: 0,
				onMouseMove: (e: React.MouseEvent<SVGSVGElement>) => {
					handlePointerScrub(e.clientX, e.currentTarget.getBoundingClientRect());
				},
				onMouseLeave: () => emitHover(null),
				onTouchStart: (e: React.TouchEvent<SVGSVGElement>) => {
					const touch = e.touches[0];
					if (touch) {
						handlePointerScrub(touch.clientX, e.currentTarget.getBoundingClientRect());
					}
				},
				onTouchMove: (e: React.TouchEvent<SVGSVGElement>) => {
					const touch = e.touches[0];
					if (touch) {
						handlePointerScrub(touch.clientX, e.currentTarget.getBoundingClientRect());
					}
				},
				onTouchEnd: () => emitHover(null),
				onTouchCancel: () => emitHover(null),
				onFocus: () => {
					if (activeIndex === null) {
						emitHover(normalizedPoints.length - 1);
					}
				},
				onBlur: () => emitHover(null),
				onKeyDown: handleKeyDown,
			}
		: {};

	const activeDatum =
		activeIndex !== null && normalizedPoints[activeIndex]
			? normalizedPoints[activeIndex]
			: null;

	if (variant === "bars") {
		const barMinVal = Math.min(0, minVal);
		const positiveSpan = Math.max(1, maxVal - barMinVal);
		const count = numericValues.length;
		const gap = count > 18 ? 1.5 : 2.5;
		const barWidth = Math.max(2, (innerW - gap * Math.max(0, count - 1)) / count);
		const baseLineY = safeH - padY;

		const svgNode = (
			<svg
				width={safeW}
				height={safeH}
				viewBox={`0 0 ${safeW} ${safeH}`}
				role="img"
				aria-label={ariaLabel}
				data-sparkline-variant="bars"
				data-sparkline-interactive={isInteractive ? "true" : undefined}
				className={`dente-chart-svg shrink-0 overflow-visible ${isInteractive ? "cursor-crosshair focus-visible:outline-2 focus-visible:outline-[var(--primary)] rounded-sm" : ""} ${className}`.trim()}
				{...interactiveHandlers}
			>
				<defs>
					<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
						<stop offset="0%" stopColor={color} stopOpacity={0.96} />
						<stop offset="100%" stopColor={color} stopOpacity={0.68} />
					</linearGradient>
				</defs>
				<line
					x1={padX}
					y1={baseLineY}
					x2={safeW - padX}
					y2={baseLineY}
					stroke="var(--chart-grid)"
					strokeWidth={1}
				/>
				{referenceY !== null ? (
					<line
						data-sparkline-reference="true"
						x1={padX}
						y1={referenceY}
						x2={safeW - padX}
						y2={referenceY}
						stroke="var(--chart-axis)"
						strokeWidth={1}
						strokeDasharray="2 2"
						opacity={0.65}
					/>
				) : null}
				{numericValues.map((val, idx) => {
					const x = padX + idx * (barWidth + gap);
					const isZero = val === 0;
					const barH = isZero
						? 2.5
						: Math.max(4, ((Math.max(0, val) - Math.max(0, barMinVal)) / positiveSpan) * innerH);
					const y = baseLineY - barH;
					const isHighlighted = activeIndex === idx;
					const isDimmed = activeIndex !== null && !isHighlighted;
					const isLastActive = idx === count - 1 && !isZero;
					return (
						<rect
							key={idx}
							x={x}
							y={y}
							width={barWidth}
							height={barH}
							rx={Math.min(2, barWidth / 2)}
							fill={isZero ? "var(--line-strong)" : `url(#${gradientId})`}
							opacity={
								isHighlighted
									? 1
									: isDimmed
										? 0.35
										: isZero
											? 0.55
											: isLastActive
												? 1
												: 0.88
							}
						/>
					);
				})}
			</svg>
		);

		if (showInlineTooltip && activeDatum) {
			return (
				<span className="relative inline-flex flex-col items-end">
					{svgNode}
					<span
						role="status"
						data-testid="dente-sparkline-tooltip"
						className="mt-1 px-1.5 py-0.5 rounded-md border border-[var(--line)] bg-[var(--paper-strong)] text-[11px] leading-3.5 font-mono tabular-nums text-[var(--ink)] whitespace-nowrap"
					>
						{activeDatum.label ? `${activeDatum.label}: ` : ""}
						{formatSparkValue(activeDatum.value, valueMode, effectiveLocale)}
					</span>
				</span>
			);
		}
		return svgNode;
	}

	const nonZeroIndices = numericValues
		.map((val, idx) => (val !== 0 ? idx : -1))
		.filter((idx) => idx >= 0);
	const isSparseSeries =
		nonZeroIndices.length > 0 && nonZeroIndices.length <= 3 && numericValues.length >= 4;

	const linePath = buildSmoothSvgPath(coords);
	const firstPt = coords[0];
	const lastPt = coords[coords.length - 1];
	const activeCoord = activeIndex !== null ? coords[activeIndex] : undefined;
	const areaPath =
		firstPt && lastPt
			? `${linePath} L ${lastPt.x.toFixed(2)} ${(safeH - padY).toFixed(2)} L ${firstPt.x.toFixed(2)} ${(safeH - padY).toFixed(2)} Z`
			: "";

	const lineSvg = (
		<svg
			width={safeW}
			height={safeH}
			viewBox={`0 0 ${safeW} ${safeH}`}
			role="img"
			aria-label={ariaLabel}
			data-sparkline-variant="line"
			data-sparkline-interactive={isInteractive ? "true" : undefined}
			className={`dente-chart-svg shrink-0 overflow-visible ${isInteractive ? "cursor-crosshair focus-visible:outline-2 focus-visible:outline-[var(--primary)] rounded-sm" : ""} ${className}`.trim()}
			{...interactiveHandlers}
		>
			{showArea ? (
				<defs>
					<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
						<stop offset="0%" stopColor={color} stopOpacity={0.26} />
						<stop offset="65%" stopColor={color} stopOpacity={0.07} />
						<stop offset="100%" stopColor={color} stopOpacity={0} />
					</linearGradient>
				</defs>
			) : null}
			<line
				x1={padX}
				y1={safeH - padY}
				x2={safeW - padX}
				y2={safeH - padY}
				stroke="var(--chart-grid)"
				strokeWidth={1}
				strokeDasharray="2 3"
			/>
			{referenceY !== null ? (
				<line
					data-sparkline-reference="true"
					x1={padX}
					y1={referenceY}
					x2={safeW - padX}
					y2={referenceY}
					stroke="var(--chart-axis)"
					strokeWidth={1}
					strokeDasharray="2 2"
					opacity={0.65}
				/>
			) : null}
			{showArea && areaPath ? (
				<path d={areaPath} fill={`url(#${gradientId})`} />
			) : null}
			<path
				d={linePath}
				fill="none"
				stroke={color}
				strokeWidth={strokeWidth}
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			{isSparseSeries && activeCoord === undefined
				? nonZeroIndices.map((idx) => {
						const pt = coords[idx];
						if (!pt) return null;
						return (
							<circle
								key={`sparse-dot-${idx}`}
								cx={pt.x}
								cy={pt.y}
								r={2.5}
								fill={color}
								stroke="var(--paper)"
								strokeWidth={1.25}
							/>
						);
					})
				: null}
			{showEndDot &&
			lastPt &&
			activeCoord === undefined &&
			(!isSparseSeries || !nonZeroIndices.includes(coords.length - 1)) ? (
				<circle
					cx={lastPt.x}
					cy={lastPt.y}
					r={2.5}
					fill={color}
					stroke="var(--paper)"
					strokeWidth={1.25}
				/>
			) : null}
			{activeCoord ? (
				<g data-sparkline-crosshair="true">
					<line
						x1={activeCoord.x}
						y1={padY}
						x2={activeCoord.x}
						y2={safeH - padY}
						stroke="var(--line-strong)"
						strokeWidth={1}
						strokeDasharray="2 2"
					/>
					<circle cx={activeCoord.x} cy={activeCoord.y} r={5.5} fill={color} opacity={0.22} />
					<circle
						cx={activeCoord.x}
						cy={activeCoord.y}
						r={3}
						fill={color}
						stroke="var(--paper)"
						strokeWidth={1.5}
					/>
				</g>
			) : null}
		</svg>
	);

	if (showInlineTooltip && activeDatum) {
		return (
			<span className="relative inline-flex flex-col items-end">
				{lineSvg}
				<span
					role="status"
					data-testid="dente-sparkline-tooltip"
					className="mt-1 px-1.5 py-0.5 rounded-md border border-[var(--line)] bg-[var(--paper-strong)] text-[11px] leading-3.5 font-mono tabular-nums text-[var(--ink)] whitespace-nowrap"
				>
					{activeDatum.label ? `${activeDatum.label}: ` : ""}
					{formatSparkValue(activeDatum.value, valueMode, effectiveLocale)}
				</span>
			</span>
		);
	}

	return lineSvg;
};
