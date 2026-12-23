import React from "react";
import "./uiPrimitives.css";

export type DenteProgressBarTone = "primary" | "positive" | "warning" | "negative" | "neutral";

export interface DenteProgressBarProps {
	/** Percentage value; clamped to [0, 100] for bar fill and aria-valuenow. */
	readonly valuePct: number;
	/** Optional vertical marker for a target/norm threshold (0..100). */
	readonly targetMarkerPct?: number | undefined;
	/** Optional norm corridor highlighted on the track (e.g. [65, 85]). */
	readonly targetRange?: readonly [number, number] | undefined;
	readonly tone?: DenteProgressBarTone | undefined;
	readonly size?: "sm" | "md" | undefined;
	readonly label?: string | undefined;
	readonly valueLabel?: string | undefined;
	readonly showValue?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

const FILL_COLOR_VARS: Readonly<Record<DenteProgressBarTone, string>> = {
	primary: "var(--primary)",
	positive: "var(--chart-positive, var(--ok-fg))",
	warning: "var(--warn-fg)",
	negative: "var(--chart-negative, var(--bad-fg))",
	neutral: "var(--ink-muted)",
};

function clampPct(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(100, value));
}

function resolveAutoTone(
	valuePct: number,
	explicitTone: DenteProgressBarTone | undefined,
	targetRange: readonly [number, number] | undefined,
): DenteProgressBarTone {
	if (explicitTone) return explicitTone;
	if (targetRange) {
		const [minPct, maxPct] = targetRange;
		if (valuePct < minPct) return "warning";
		if (valuePct > maxPct) return "negative";
		return "positive";
	}
	return "primary";
}

/**
 * Single tokenized linear progress bar with optional target marker & norm corridor.
 * Eliminates ad-hoc `div style={{ width }}` progress bars across analytics and portals.
 */
export const DenteProgressBar: React.FC<DenteProgressBarProps> = ({
	valuePct,
	targetMarkerPct,
	targetRange,
	tone,
	size = "md",
	label,
	valueLabel,
	showValue = false,
	ariaLabel,
	testId,
	className = "",
}) => {
	const clampedValue = clampPct(valuePct);
	const roundedValue = Math.round(clampedValue);
	const resolvedTone = resolveAutoTone(clampedValue, tone, targetRange);
	const fillColor = FILL_COLOR_VARS[resolvedTone];

	const clampedMarker =
		targetMarkerPct !== undefined && Number.isFinite(targetMarkerPct)
			? clampPct(targetMarkerPct)
			: undefined;

	const clampedRange =
		targetRange && Number.isFinite(targetRange[0]) && Number.isFinite(targetRange[1])
			? ([
					Math.min(clampPct(targetRange[0]), clampPct(targetRange[1])),
					Math.max(clampPct(targetRange[0]), clampPct(targetRange[1])),
				] as const)
			: undefined;

	const trackHeightClass = size === "sm" ? "h-1.5" : "h-2.5";
	const displayText = valueLabel ?? `${roundedValue}%`;

	return (
		<div
			data-testid={testId}
			data-progress-tone={resolvedTone}
			className={`w-full min-w-0 flex flex-col gap-1 ${className}`.trim()}
		>
			{label || showValue || valueLabel !== undefined ? (
				<div className="flex items-center justify-between gap-2 min-w-0 text-xs leading-4">
					{label ? (
						<span className="text-[var(--ink-muted)] font-medium truncate">
							{label}
						</span>
					) : (
						<span />
					)}
					{showValue || valueLabel !== undefined ? (
						<span className="font-mono tabular-nums font-semibold text-[var(--ink)] shrink-0">
							{displayText}
						</span>
					) : null}
				</div>
			) : null}

			<div
				role="progressbar"
				aria-valuenow={roundedValue}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-label={ariaLabel ?? label ?? "Выполнение показателя"}
				className={`relative w-full rounded-full bg-[var(--paper-soft)] border border-[var(--line)]/70 overflow-hidden ${trackHeightClass}`}
			>
				{clampedRange ? (
					<div
						aria-hidden="true"
						data-progress-norm-zone={`${Math.round(clampedRange[0])}-${Math.round(clampedRange[1])}`}
						className="absolute inset-y-0 bg-[var(--ok-bg)]/80 border-x border-[var(--ok-fg)]/40"
						style={{
							left: `${clampedRange[0]}%`,
							width: `${Math.max(1, clampedRange[1] - clampedRange[0])}%`,
						}}
					/>
				) : null}

				<div
					className="dente-progress-fill relative h-full rounded-full"
					style={{
						width: `${clampedValue}%`,
						backgroundColor: fillColor,
					}}
				/>

				{clampedMarker !== undefined ? (
					<div
						aria-hidden="true"
						data-progress-target-marker={Math.round(clampedMarker)}
						className="pointer-events-none absolute inset-y-0 w-0.5 bg-[var(--ink)]/75"
						style={{ left: `calc(${clampedMarker}% - 1px)` }}
					/>
				) : null}
			</div>
		</div>
	);
};
