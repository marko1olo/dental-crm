import React, { useId } from "react";
import "./uiPrimitives.css";

export type DenteRingGaugeTone = "primary" | "positive" | "warning" | "negative" | "auto";

export interface DenteRingGaugeProps {
	/** Percentage value. Arc and aria-valuenow clamp to [0, 100]. */
	readonly valuePct: number;
	readonly sizePx?: number | undefined;
	readonly strokeWidth?: number | undefined;
	readonly tone?: DenteRingGaugeTone | undefined;
	/** Optional clinical norm corridor (e.g. [65, 85]) rendered as a subtle track arc. */
	readonly targetRange?: readonly [number, number] | undefined;
	readonly displayValue?: string | undefined;
	readonly centerSubLabel?: string | undefined;
	readonly label?: string | undefined;
	readonly ariaLabel?: string | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

const STROKE_COLORS: Readonly<Record<Exclude<DenteRingGaugeTone, "auto">, string>> = {
	primary: "var(--primary)",
	positive: "var(--chart-positive, var(--ok-fg))",
	warning: "var(--warn-fg)",
	negative: "var(--chart-negative, var(--bad-fg))",
};

function clampGaugePct(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(100, value));
}

function buildNormArcPath(
	center: number,
	radius: number,
	startPct: number,
	endPct: number,
): string | null {
	const spanPct = endPct - startPct;
	if (spanPct <= 0) return null;
	const startDeg = -90 + (startPct / 100) * 360;
	const endDeg = -90 + (Math.min(endPct, startPct + 99.9) / 100) * 360;
	const startRad = (startDeg * Math.PI) / 180;
	const endRad = (endDeg * Math.PI) / 180;
	const x1 = center + radius * Math.cos(startRad);
	const y1 = center + radius * Math.sin(startRad);
	const x2 = center + radius * Math.cos(endRad);
	const y2 = center + radius * Math.sin(endRad);
	const largeArc = endDeg - startDeg > 180 ? 1 : 0;
	return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius.toFixed(2)} ${radius.toFixed(2)} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function resolveGaugeTone(
	clampedPct: number,
	tone: DenteRingGaugeTone,
	targetRange: readonly [number, number] | undefined,
): Exclude<DenteRingGaugeTone, "auto"> {
	if (tone !== "auto") return tone;
	if (targetRange && Number.isFinite(targetRange[0]) && Number.isFinite(targetRange[1])) {
		const minPct = Math.min(targetRange[0], targetRange[1]);
		const maxPct = Math.max(targetRange[0], targetRange[1]);
		if (clampedPct < minPct) return "warning";
		if (clampedPct > maxPct) return "negative";
		return "positive";
	}
	if (clampedPct >= 85) return "positive";
	return "primary";
}

/**
 * Lightweight inline SVG radial gauge (< 3 KB, zero Recharts dependency, zero inline `style=`).
 * Isolates SVG IDs via `useId()` and disables transitions on `.low-spec-mode` & reduced motion.
 */
export const DenteRingGauge: React.FC<DenteRingGaugeProps> = ({
	valuePct,
	sizePx = 64,
	strokeWidth = 6,
	tone = "auto",
	targetRange,
	displayValue,
	centerSubLabel,
	label,
	ariaLabel,
	testId,
	className = "",
}) => {
	const rawUid = useId();
	const uid = rawUid.replace(/:/g, "");
	const titleId = `dente-ring-title-${uid}`;

	const safeSize = Math.max(36, Math.round(Number.isFinite(sizePx) ? sizePx : 64));
	const safeStroke = Math.max(3, Math.min(safeSize / 4, Number.isFinite(strokeWidth) ? strokeWidth : 6));
	const clampedPct = clampGaugePct(valuePct);
	const roundedPct = Math.round(clampedPct);
	const resolvedTone = resolveGaugeTone(clampedPct, tone, targetRange);
	const strokeColor = STROKE_COLORS[resolvedTone];

	const center = safeSize / 2;
	const radius = (safeSize - safeStroke) / 2;
	const circumference = 2 * Math.PI * radius;
	const dashOffset = circumference * (1 - clampedPct / 100);

	const normRange =
		targetRange && Number.isFinite(targetRange[0]) && Number.isFinite(targetRange[1])
			? ([
					Math.min(clampGaugePct(targetRange[0]), clampGaugePct(targetRange[1])),
					Math.max(clampGaugePct(targetRange[0]), clampGaugePct(targetRange[1])),
				] as const)
			: undefined;

	const normArcPath = normRange
		? buildNormArcPath(center, radius, normRange[0], normRange[1])
		: null;
	const normStrokeWidth = Math.max(1.5, Math.min(2.5, safeStroke * 0.35));

	const centerText = displayValue ?? `${roundedPct}%`;
	const resolvedAriaLabel = ariaLabel ?? (label ? `${label}: ${centerText}` : `Показатель: ${centerText}`);
	const fontSizeClass = safeSize >= 80 ? "text-base" : safeSize >= 56 ? "text-xs" : "text-[11px]";

	return (
		<div
			data-testid={testId}
			data-ring-tone={resolvedTone}
			className={`inline-flex flex-col items-center gap-1 shrink-0 ${className}`.trim()}
		>
			<div
				role="progressbar"
				aria-valuenow={roundedPct}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-label={resolvedAriaLabel}
				aria-labelledby={titleId}
				className="relative inline-flex items-center justify-center shrink-0"
			>
				<svg
					width={safeSize}
					height={safeSize}
					viewBox={`0 0 ${safeSize} ${safeSize}`}
					className="dente-chart-svg block overflow-visible"
				>
					<title id={titleId}>{resolvedAriaLabel}</title>
					<circle
						cx={center}
						cy={center}
						r={radius}
						fill="none"
						stroke="var(--line)"
						strokeOpacity={0.75}
						strokeWidth={safeStroke}
					/>
					{normRange && normArcPath ? (
						<path
							d={normArcPath}
							fill="none"
							stroke="var(--chart-positive, var(--ok-fg))"
							strokeOpacity={clampedPct === 0 ? 0.15 : 0.32}
							strokeWidth={normStrokeWidth}
							strokeDasharray="2.5 2.5"
							strokeLinecap="round"
							data-ring-norm-zone={`${Math.round(normRange[0])}-${Math.round(normRange[1])}`}
						/>
					) : null}
					{clampedPct > 0 ? (
						<circle
							cx={center}
							cy={center}
							r={radius}
							fill="none"
							stroke={strokeColor}
							strokeWidth={safeStroke}
							strokeLinecap="round"
							strokeDasharray={circumference.toFixed(2)}
							strokeDashoffset={dashOffset.toFixed(2)}
							transform={`rotate(-90 ${center} ${center})`}
							className="dente-ring-gauge-arc"
						/>
					) : null}
				</svg>

				<div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center leading-none">
					<span
						className={`font-mono tabular-nums font-bold text-[var(--ink)] ${fontSizeClass}`}
					>
						{centerText}
					</span>
					{centerSubLabel ? (
						<span className="mt-0.5 text-[11px] leading-none text-[var(--ink-muted)] truncate max-w-[85%]">
							{centerSubLabel}
						</span>
					) : null}
				</div>
			</div>

			{label ? (
				<span className="text-[11px] leading-4 text-[var(--ink-muted)] text-center truncate max-w-full">
					{label}
				</span>
			) : null}
		</div>
	);
};
