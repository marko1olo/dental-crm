import React, { useMemo, useRef, useState } from "react";
import { BarChart3, TrendingDown, TrendingUp } from "lucide-react";
import { DenteCard } from "../DenteCard";
import { DenteEmptyState } from "../DenteEmptyState";
import { DenteMoney } from "../DenteMoney";
import { DenteSegmented, type DenteSegmentedOption } from "../DenteSegmented";
import { DenteSkeleton } from "../DenteSkeleton";
import { formatChartPercent } from "./chartFormatting";
import "./chartsTokens.css";

export type ChartPeriod = "day" | "week" | "month" | "quarter" | "year";

export interface ChartDeltaBadge {
	readonly valuePct: number;
	readonly comparisonLabel: string;
	readonly invertPolarity?: boolean | undefined;
}

export interface ChartLegendItem {
	readonly key: string;
	readonly label: string;
	readonly colorVar: string;
}

export interface ChartScrubPoint {
	readonly label: string;
	readonly valueKopecks?: number | bigint | null | undefined;
	readonly valueFormatted?: string | undefined;
}

export interface DenteChartEmptyConfig {
	readonly title: string;
	readonly description: string;
	readonly actionLabel?: string | undefined;
	readonly onAction?: (() => void) | undefined;
}

export interface DenteChartCardProps {
	readonly title: string;
	readonly subtitle?: string | undefined;
	/** Primary KPI in header strictly in BIGINT/integer kopecks (no *Rub floats). */
	readonly primaryMetricKopecks?: number | bigint | null | undefined;
	readonly primaryMetricFormatted?: string | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly delta?: ChartDeltaBadge | null | undefined;
	readonly period?: ChartPeriod | undefined;
	readonly onPeriodChange?: ((period: ChartPeriod) => void) | undefined;
	readonly periodOptions?: readonly DenteSegmentedOption<ChartPeriod>[] | undefined;
	readonly legend?: readonly ChartLegendItem[] | undefined;
	readonly hiddenSeriesKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly onToggleSeries?: ((key: string) => void) | undefined;
	readonly loading?: boolean | undefined;
	readonly emptyState?: DenteChartEmptyConfig | undefined;
	readonly isEmpty?: boolean | undefined;
	readonly heightDesktopPx?: number | undefined;
	readonly heightMobilePx?: number | undefined;
	readonly headerRightSlot?: React.ReactNode | undefined;
	readonly scrubPoints?: readonly ChartScrubPoint[] | undefined;
	readonly onScrubIndexChange?: ((index: number | null) => void) | undefined;
	readonly className?: string | undefined;
	readonly children: React.ReactNode;
}

const DEFAULT_PERIOD_OPTIONS: readonly DenteSegmentedOption<ChartPeriod>[] = [
	{ value: "week", label: "Неделя" },
	{ value: "month", label: "Месяц" },
	{ value: "quarter", label: "Квартал" },
	{ value: "year", label: "Год" },
];

/**
 * Stripe-grade analytical container card for DENTE Chart System 1.0.
 * Features compact KPI + delta badge, neutral DenteSegmented period selector,
 * interactive series legend, skeleton/empty states, and mobile Touch Scrubber.
 */
export const DenteChartCard: React.FC<DenteChartCardProps> = ({
	title,
	subtitle,
	primaryMetricKopecks,
	primaryMetricFormatted,
	showKopecks = false,
	delta,
	period,
	onPeriodChange,
	periodOptions = DEFAULT_PERIOD_OPTIONS,
	legend,
	hiddenSeriesKeys,
	onToggleSeries,
	loading = false,
	emptyState,
	isEmpty = false,
	heightDesktopPx = 260,
	heightMobilePx = 200,
	headerRightSlot,
	scrubPoints,
	onScrubIndexChange,
	className = "",
	children,
}) => {
	const canvasRef = useRef<HTMLDivElement | null>(null);
	const [scrubIndex, setScrubIndex] = useState<number | null>(null);

	const hiddenSet = useMemo(() => {
		if (!hiddenSeriesKeys) return new Set<string>();
		return hiddenSeriesKeys instanceof Set ? hiddenSeriesKeys : new Set(hiddenSeriesKeys);
	}, [hiddenSeriesKeys]);

	const activeScrubPoint =
		scrubIndex !== null && scrubPoints && scrubPoints[scrubIndex]
			? scrubPoints[scrubIndex]
			: null;

	const updateScrubFromClientX = (clientX: number) => {
		if (!scrubPoints || scrubPoints.length === 0 || !canvasRef.current) return;
		const rect = canvasRef.current.getBoundingClientRect();
		if (rect.width <= 0) return;
		const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
		const nextIdx = Math.min(scrubPoints.length - 1, Math.floor(ratio * scrubPoints.length));
		setScrubIndex(nextIdx);
		onScrubIndexChange?.(nextIdx);
	};

	const clearScrub = () => {
		if (scrubIndex !== null) {
			setScrubIndex(null);
			onScrubIndexChange?.(null);
		}
	};

	const isPositiveDelta = delta ? (delta.invertPolarity ? delta.valuePct <= 0 : delta.valuePct >= 0) : true;
	const deltaSignPrefix = delta && delta.valuePct > 0 ? "+" : "";

	const headerControls =
		headerRightSlot || (period !== undefined && onPeriodChange) ? (
			<div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 max-w-full min-w-0">
				{headerRightSlot}
				{period !== undefined && onPeriodChange ? (
					<DenteSegmented
						size="sm"
						ariaLabel={`Период: ${title}`}
						options={periodOptions}
						value={period}
						onChange={onPeriodChange}
						className="max-md:[&_[role='tab']]:min-w-[44px]"
					/>
				) : null}
			</div>
		) : undefined;

	const displayKopecks = activeScrubPoint ? activeScrubPoint.valueKopecks : primaryMetricKopecks;
	const displayFormatted = activeScrubPoint ? activeScrubPoint.valueFormatted : primaryMetricFormatted;
	const showKpiRow =
		displayKopecks !== undefined || displayFormatted !== undefined || delta !== undefined;

	return (
		<DenteCard
			className={`max-w-full overflow-hidden min-w-0 ${className}`}
		>
			<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5 mb-3 min-w-0">
				<div className="min-w-0 flex-1">
					<h2 className="m-0 text-sm sm:text-base font-semibold leading-snug text-[var(--ink)] break-words">
						{title}
					</h2>
					{activeScrubPoint || subtitle ? (
						<p className="m-0 mt-0.5 text-xs leading-relaxed text-[var(--ink-muted)] break-words">
							{activeScrubPoint ? `Выбрано: ${activeScrubPoint.label}` : subtitle}
						</p>
					) : null}
				</div>
				{headerControls ? (
					<div className="shrink-0 max-w-full min-w-0">{headerControls}</div>
				) : null}
			</div>
			{showKpiRow ? (
				<div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 mb-3 border-b border-[var(--line)] min-w-0">
					<div className="flex flex-wrap items-baseline gap-2.5 min-w-0">
						{displayFormatted !== undefined ? (
							<span
								data-testid="dente-chart-kpi"
								className="dente-chart-kpi text-2xl leading-[30px] font-semibold tracking-[-0.02em] font-mono tabular-nums text-[var(--ink)]"
							>
								{displayFormatted}
							</span>
						) : displayKopecks !== undefined ? (
							<DenteMoney
								kopecks={displayKopecks}
								showKopecks={showKopecks}
								align="left"
								className="dente-chart-kpi !text-2xl !leading-[30px] !font-semibold tracking-[-0.02em]"
							/>
						) : null}

						{!activeScrubPoint && delta ? (
							<span className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
								<span
									className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-xs font-mono tabular-nums font-medium"
									style={{
										backgroundColor: isPositiveDelta
											? "var(--chart-delta-pos-bg)"
											: "var(--chart-delta-neg-bg)",
										color: isPositiveDelta
											? "var(--chart-delta-pos-fg)"
											: "var(--chart-delta-neg-fg)",
									}}
								>
									{delta.valuePct >= 0 ? (
										<TrendingUp className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
									) : (
										<TrendingDown className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
									)}
									<span>
										{deltaSignPrefix}
										{formatChartPercent(delta.valuePct)}
									</span>
								</span>
								<span className="text-xs text-[var(--ink-muted)]">
									{delta.comparisonLabel}
								</span>
							</span>
						) : null}
					</div>

					{legend && legend.length > 0 ? (
						<div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
							{legend.map((item) => {
								const isHidden = hiddenSet.has(item.key);
								if (onToggleSeries) {
									return (
										<button
											key={item.key}
											type="button"
											aria-pressed={!isHidden}
											onClick={() => onToggleSeries(item.key)}
											className={[
												"dente-ui-control appearance-none inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-[var(--line)] bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] text-xs font-medium text-[var(--ink-2)] cursor-pointer transition-opacity max-md:min-h-[44px] max-md:h-11",
												isHidden ? "opacity-45 line-through" : "",
											]
												.filter(Boolean)
												.join(" ")}
										>
											<span
												aria-hidden="true"
												className="w-2 h-2 rounded-full shrink-0"
												style={{ backgroundColor: item.colorVar }}
											/>
											<span className="truncate">{item.label}</span>
										</button>
									);
								}
								return (
									<span
										key={item.key}
										className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--paper-soft)]/70 border border-[var(--line)] text-xs font-medium text-[var(--ink-2)]"
									>
										<span
											aria-hidden="true"
											className="w-2 h-2 rounded-full shrink-0"
											style={{ backgroundColor: item.colorVar }}
										/>
										<span className="truncate">{item.label}</span>
									</span>
								);
							})}
						</div>
					) : null}
				</div>
			) : null}

			{loading ? (
				<div
					style={{ minHeight: heightMobilePx }}
					className="flex flex-col justify-between gap-3 py-2"
				>
					<DenteSkeleton variant="line" lines={4} heightClass="h-8" />
					<DenteSkeleton variant="line" lines={1} heightClass="h-4" />
				</div>
			) : isEmpty ? (
				<DenteEmptyState
					icon={<BarChart3 className="w-10 h-10" strokeWidth={1.75} />}
					title={emptyState?.title ?? "Недостаточно данных для графика"}
					description={
						emptyState?.description ??
						"Визуализация появится после накопления показателей за выбранный период."
					}
					actionLabel={emptyState?.actionLabel}
					onAction={emptyState?.onAction}
				/>
			) : (
				<div
					ref={canvasRef}
					onTouchStart={
						scrubPoints && scrubPoints.length > 0
							? (e) => {
									const touch = e.touches[0];
									if (touch) updateScrubFromClientX(touch.clientX);
								}
							: undefined
					}
					onTouchMove={
						scrubPoints && scrubPoints.length > 0
							? (e) => {
									const touch = e.touches[0];
									if (touch) updateScrubFromClientX(touch.clientX);
								}
							: undefined
					}
					onTouchEnd={scrubPoints && scrubPoints.length > 0 ? clearScrub : undefined}
					onTouchCancel={scrubPoints && scrubPoints.length > 0 ? clearScrub : undefined}
					style={{
						minHeight: `clamp(${heightMobilePx}px, 24vw, ${heightDesktopPx}px)`,
					}}
					className="relative w-full min-w-0 max-w-full overflow-hidden"
				>
					{children}
				</div>
			)}
		</DenteCard>
	);
};
