import React, { useId, useMemo } from "react";
import { formatChartPercent } from "./chartFormatting";
import {
	resolveChartTargetZone,
	useClinicKpiTargetCorridor,
	type ClinicKpiSettingsOverrides,
	type ClinicKpiTargetPresetKey,
} from "./clinicKpiTargetPreset";
import "./chartsTokens.css";

export type BulletBarMode = "corridor" | "at_least";
export type BulletBarStatus = "optimal" | "below" | "overload" | "empty";

export interface ResolveBulletBarModelOptions {
	readonly valuePct: number;
	readonly targetPreset?: ClinicKpiTargetPresetKey | undefined;
	readonly targetRange?: readonly [number, number] | undefined;
	readonly targetPct?: number | undefined;
	readonly mode?: BulletBarMode | undefined;
	readonly kpiOverrides?: ClinicKpiSettingsOverrides | undefined;
}

export interface ResolvedBulletBarModel {
	readonly isMissing: boolean;
	readonly actualPct: number;
	readonly barWidthPct: number;
	readonly displayValue: string;
	readonly corridor: readonly [number, number] | undefined;
	readonly targetMarkerPct: number | undefined;
	readonly status: BulletBarStatus;
	readonly statusLabel: string;
	readonly barColorVar: string;
	readonly targetLegendText: string | undefined;
}

export interface DenteBulletBarProps extends ResolveBulletBarModelOptions {
	readonly label?: string | undefined;
	readonly sublabel?: string | undefined;
	readonly showStatusBadge?: boolean | undefined;
	readonly showTargetLegend?: boolean | undefined;
	readonly compact?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

function clamp0to100(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(100, value));
}

/**
 * Pure Stephen Few Bullet Graph model solver backed by `resolveChartTargetZone`.
 * Clamps visual fill strictly to 0..100% while preserving the honest actual percentage in text.
 */
export function resolveBulletBarModel(
	options: ResolveBulletBarModelOptions,
): ResolvedBulletBarModel {
	const resolvedZone = resolveChartTargetZone({
		targetPreset: options.targetPreset,
		targetRange: options.targetRange,
		kpiOverrides: options.kpiOverrides,
	});
	const corridor = resolvedZone.range;
	const mode: BulletBarMode = options.mode ?? "corridor";

	const explicitTarget =
		options.targetPct !== undefined && Number.isFinite(options.targetPct)
			? clamp0to100(options.targetPct)
			: undefined;

	const targetMarkerPct =
		explicitTarget ??
		(corridor
			? mode === "at_least"
				? clamp0to100(corridor[0])
				: clamp0to100(Math.round((corridor[0] + corridor[1]) / 2))
			: undefined);

	const targetLegendText = (() => {
		if (corridor && explicitTarget !== undefined) {
			return `Норма ${corridor[0]}–${corridor[1]}% · Цель ${formatChartPercent(explicitTarget)}`;
		}
		if (corridor) {
			return resolvedZone.shortLabel ?? `Норма ${corridor[0]}–${corridor[1]}%`;
		}
		if (targetMarkerPct !== undefined) {
			return `Цель ${formatChartPercent(targetMarkerPct)}`;
		}
		return undefined;
	})();

	if (!Number.isFinite(options.valuePct)) {
		return {
			isMissing: true,
			actualPct: 0,
			barWidthPct: 0,
			displayValue: "—",
			corridor,
			targetMarkerPct,
			status: "empty",
			statusLabel: "Без оценки",
			barColorVar: "var(--ink-muted)",
			targetLegendText,
		};
	}

	const actualPct = options.valuePct;
	const barWidthPct = clamp0to100(actualPct);
	const displayValue = formatChartPercent(actualPct);

	let status: BulletBarStatus = "optimal";
	if (mode === "at_least") {
		const threshold = targetMarkerPct ?? corridor?.[0] ?? 70;
		status = actualPct >= threshold ? "optimal" : "below";
	} else if (corridor) {
		const [minPct, maxPct] = corridor;
		if (actualPct < minPct) {
			status = "below";
		} else if (actualPct > maxPct) {
			status = "overload";
		} else {
			status = "optimal";
		}
	} else if (targetMarkerPct !== undefined) {
		status = actualPct >= targetMarkerPct ? "optimal" : "below";
	}

	const statusLabel =
		status === "optimal"
			? "В норме"
			: status === "below"
				? "Ниже нормы"
				: "Выше нормы";

	const barColorVar =
		status === "optimal"
			? "var(--primary)"
			: status === "below"
				? "var(--chart-warning, var(--warn-fg))"
				: "var(--chart-negative)";

	return {
		isMissing: false,
		actualPct,
		barWidthPct,
		displayValue,
		corridor,
		targetMarkerPct,
		status,
		statusLabel,
		barColorVar,
		targetLegendText,
	};
}

const BADGE_CLASS_BY_STATUS: Readonly<Record<BulletBarStatus, string>> = {
	optimal: "bg-[var(--ok-bg)] text-[var(--ok-fg)]",
	below: "bg-[var(--warn-bg)] text-[var(--warn-fg)]",
	overload: "bg-[var(--bad-bg)] text-[var(--bad-fg)]",
	empty: "bg-[var(--paper-soft)] text-[var(--ink-muted)]",
};

/**
 * Compact Stephen Few Bullet Graph for clinic KPIs (rebooking, chair occupancy, plan execution).
 * Reuses `useClinicKpiTargetCorridor` / `resolveChartTargetZone` for unified SettingsV2 norm corridors.
 */
export const DenteBulletBar: React.FC<DenteBulletBarProps> = ({
	valuePct,
	targetPreset,
	targetRange,
	targetPct,
	mode = "corridor",
	kpiOverrides,
	label,
	sublabel,
	showStatusBadge = true,
	showTargetLegend = false,
	compact = false,
	ariaLabel,
	testId = "dente-bullet-bar",
	className = "",
}) => {
	const bulletUid = useId().replace(/:/g, "");
	const labelElementId = label ? `${bulletUid}-bullet-label` : undefined;
	const resolvedZone = useClinicKpiTargetCorridor({
		targetPreset,
		targetRange,
		kpiOverrides,
	});

	const model = useMemo(
		() =>
			resolveBulletBarModel({
				valuePct,
				targetPreset,
				targetRange: resolvedZone.range,
				targetPct,
				mode,
				kpiOverrides,
			}),
		[valuePct, targetPreset, resolvedZone.range, targetPct, mode, kpiOverrides],
	);

	const corridorMin = model.corridor?.[0];
	const corridorMax = model.corridor?.[1];
	const trackHeightClass = compact ? "h-2.5" : "h-3.5";
	const innerBarHeightClass = compact ? "h-1.5" : "h-2";
	const resolvedAriaLabel =
		ariaLabel ??
		(label
			? `${label}: ${model.displayValue}${model.targetLegendText ? `, ${model.targetLegendText}` : ""}`
			: `Показатель: ${model.displayValue}`);

	return (
		<div
			data-testid={testId}
			data-bullet-status={model.status}
			data-bullet-corridor={
				corridorMin !== undefined && corridorMax !== undefined
					? `${corridorMin}-${corridorMax}`
					: undefined
			}
			className={`w-full min-w-0 max-w-full space-y-1 ${className}`.trim()}
		>
			{label || sublabel || (showTargetLegend && model.targetLegendText) ? (
				<div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0 text-[11px] leading-4">
					<div className="flex items-baseline gap-1.5 min-w-0">
						{label ? (
							<span
								id={labelElementId}
								className="font-medium text-[var(--ink-muted)] truncate"
							>
								{label}
							</span>
						) : null}
						{sublabel ? (
							<span className="text-[var(--ink-muted)] truncate">{sublabel}</span>
						) : null}
					</div>
					{showTargetLegend && model.targetLegendText ? (
						<span className="font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
							{model.targetLegendText}
						</span>
					) : null}
				</div>
			) : null}

			<div className="flex items-center gap-2.5 min-w-0 w-full">
				{/* Qualitative bands + centered performance bar + vertical target tick */}
				<div
					role="meter"
					aria-label={ariaLabel ?? (labelElementId ? undefined : resolvedAriaLabel)}
					aria-labelledby={!ariaLabel ? labelElementId : undefined}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={Math.round(model.barWidthPct)}
					aria-valuetext={`${model.displayValue} (${model.statusLabel})`}
					className={`relative flex-1 min-w-0 rounded-[4px] bg-[var(--chart-bullet-track,var(--paper-soft))] border border-[var(--line)] ${trackHeightClass}`}
				>
					{/* Lower reserve qualitative band [0 .. corridorMin] */}
					{corridorMin !== undefined && corridorMin > 0 ? (
						<div
							aria-hidden="true"
							className="absolute inset-y-0 left-0 rounded-l-[3px] bg-[var(--line)]/25"
							style={{ width: `${corridorMin}%` }}
						/>
					) : null}

					{/* Clinical target norm corridor [corridorMin .. corridorMax] */}
					{corridorMin !== undefined && corridorMax !== undefined ? (
						<div
							aria-hidden="true"
							data-testid={`${testId}-corridor`}
							className="absolute inset-y-0 bg-[var(--chart-target-zone)] border-x border-[var(--chart-positive)]/35"
							style={{
								left: `${corridorMin}%`,
								width: `${Math.max(1, corridorMax - corridorMin)}%`,
							}}
						/>
					) : null}

					{/* Centered actual value bar (shows a crisp 3px tick at real 0% so measured 0% is distinct from missing data) */}
					{!model.isMissing ? (
						<div
							aria-hidden="true"
							data-testid={`${testId}-fill`}
							className={`absolute top-1/2 -translate-y-1/2 left-0 rounded-[2px] transition-[width] duration-200 ${innerBarHeightClass} ${model.barWidthPct === 0 ? "min-w-[3px]" : ""}`}
							style={{
								width: `${model.barWidthPct}%`,
								backgroundColor: model.barColorVar,
							}}
						/>
					) : null}

					{/* Stephen Few crisp perpendicular target line */}
					{model.targetMarkerPct !== undefined ? (
						<div
							aria-hidden="true"
							data-testid={`${testId}-target-marker`}
							data-target-pct={model.targetMarkerPct}
							title={model.targetLegendText}
							className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-[2px] rounded-full bg-[var(--ink)]"
							style={{ left: `calc(${model.targetMarkerPct}% - 1px)` }}
						/>
					) : null}
				</div>

				{/* Right-aligned tabular metric + calm status pill */}
				<div className="inline-flex items-center justify-end gap-1.5 shrink-0">
					<span
						data-testid={`${testId}-value`}
						className="dente-money font-sans tabular-nums text-right text-xs font-semibold text-[var(--ink)] min-w-[40px]"
					>
						{model.displayValue}
					</span>
					{showStatusBadge ? (
						<span
							data-testid={`${testId}-status`}
							className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium leading-4 whitespace-nowrap ${BADGE_CLASS_BY_STATUS[model.status]}`}
						>
							{model.statusLabel}
						</span>
					) : null}
				</div>
			</div>
		</div>
	);
};
