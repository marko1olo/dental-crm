import React, { useMemo, useState } from "react";
import { ArrowDownRight } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { DenteMoney } from "../DenteMoney";
import { formatChartNumber, formatChartPercent, resolveSeriesColor } from "./chartFormatting";
import "./chartsTokens.css";

export interface FunnelStageItem {
	readonly key: string;
	readonly label: string;
	readonly count: number;
	readonly amountKopecks?: number | bigint | null | undefined;
	readonly colorVar?: string | undefined;
	/** Optional pre-computed cohort conversion from top of funnel (0..100%). */
	readonly fromEntryPct?: number | undefined;
	/** Optional pre-computed cohort step-to-step conversion (0..100%). */
	readonly stepConversionPct?: number | null | undefined;
	/** Optional pre-computed cohort drop-off count from previous stage. */
	readonly dropOffCount?: number | undefined;
}

export interface DenteFunnelChartProps {
	readonly stages: readonly FunnelStageItem[];
	readonly activeStageKey?: string | null | undefined;
	readonly onStageSelect?: ((stage: FunnelStageItem) => void) | undefined;
	readonly onStageClick?: ((stage: FunnelStageItem) => void) | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly unitLabel?: string | undefined;
	readonly locale?: string | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

function toSafeKopecksBigInt(value: number | bigint | null | undefined): bigint | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "bigint") return value;
	if (!Number.isFinite(value)) return null;
	return BigInt(Math.round(value));
}

/**
 * Zero-dependency interactive conversion funnel for treatment plans and patient pipeline.
 * Displays proportional bar widths, step-to-step conversion ratios (`→ 68%`), exact drop-off counts
 * and lost amounts in BIGINT kopecks, hover emphasis, and click drill-down.
 */
export const DenteFunnelChart: React.FC<DenteFunnelChartProps> = ({
	stages,
	activeStageKey = null,
	onStageSelect,
	onStageClick,
	showKopecks = false,
	unitLabel,
	locale,
	ariaLabel = "Воронка этапов",
	className = "",
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveLocale = locale?.trim() || clinicLocale.staffUiLocale;
	const effectiveUnitLabel =
		unitLabel !== undefined
			? unitLabel
			: effectiveLocale.toLowerCase().startsWith("ru")
				? "шт."
				: "";
	const formatFunnelCount = (count: number) => {
		const formatted = formatChartNumber(count, { locale: effectiveLocale });
		return effectiveUnitLabel ? `${formatted} ${effectiveUnitLabel}` : formatted;
	};
	const [hoveredKey, setHoveredKey] = useState<string | null>(null);
	const handleActivateStage = onStageSelect ?? onStageClick;

	const computed = useMemo(() => {
		const safeCounts = stages.map((s) => (Number.isFinite(s.count) ? Math.max(0, s.count) : 0));
		const maxCount = safeCounts.length > 0 ? Math.max(...safeCounts) : 0;
		const entryCount = safeCounts[0] ?? 0;

		return stages.map((stage, idx) => {
			const count = safeCounts[idx] ?? 0;
			const prevStage = idx > 0 ? stages[idx - 1] : undefined;
			const prevCount = idx > 0 ? (safeCounts[idx - 1] ?? 0) : count;
			const isEmptyStage = count <= 0;
			const hasCohortPct = typeof stage.fromEntryPct === "number" && Number.isFinite(stage.fromEntryPct);
			const fromEntryPct = isEmptyStage
				? 0
				: hasCohortPct
					? Math.max(0, Math.min(100, stage.fromEntryPct ?? 0))
					: entryCount > 0
						? Math.max(0, Math.min(100, (count / entryCount) * 100))
						: 0;
			const widthPct = isEmptyStage
				? 0
				: hasCohortPct
					? fromEntryPct > 0
						? Math.max(8, Math.round(fromEntryPct))
						: 0
					: maxCount > 0
						? Math.max(8, Math.round((count / maxCount) * 100))
						: 0;
			const stepConversionPct =
				isEmptyStage || (idx > 0 && prevCount <= 0)
					? null
					: stage.stepConversionPct !== undefined
						? stage.stepConversionPct === null
							? null
							: Math.max(0, Math.min(100, stage.stepConversionPct))
						: idx > 0 && prevCount > 0
							? Math.max(0, Math.min(100, (count / prevCount) * 100))
							: null;
			const dropOffCount =
				isEmptyStage || (idx > 0 && prevCount <= 0)
					? 0
					: typeof stage.dropOffCount === "number" && Number.isFinite(stage.dropOffCount)
						? Math.max(0, Math.round(stage.dropOffCount))
						: idx > 0 && prevCount > count
							? prevCount - count
							: 0;

			const prevAmt = toSafeKopecksBigInt(prevStage?.amountKopecks);
			const currAmt = toSafeKopecksBigInt(stage.amountKopecks);
			const dropOffKopecks =
				!isEmptyStage && !hasCohortPct && idx > 0 && prevAmt !== null && currAmt !== null && prevAmt > currAmt
					? prevAmt - currAmt
					: null;

			const isBottleneck =
				!isEmptyStage &&
				stepConversionPct !== null &&
				stepConversionPct < 50 &&
				(hasCohortPct ? dropOffCount > 0 : prevCount > 0);

			return {
				stage,
				count,
				isEmptyStage,
				widthPct,
				fromEntryPct,
				stepConversionPct,
				dropOffCount,
				dropOffKopecks,
				isBottleneck,
				color: resolveSeriesColor(idx, stage.colorVar),
			};
		});
	}, [stages]);

	return (
		<div
			role="list"
			aria-label={ariaLabel}
			onMouseLeave={() => setHoveredKey(null)}
			className={`space-y-2.5 min-w-0 max-w-full ${className}`}
		>
			{computed.map((item, idx) => {
				const isActive = activeStageKey === item.stage.key;
				const isHovered = hoveredKey === item.stage.key;
				const isDimmed = hoveredKey !== null && !isHovered && !isActive;

				const inner = (
					<div className="space-y-1.5 w-full min-w-0">
						<div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
							<div className="flex items-center gap-2 min-w-0">
								<span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-mono tabular-nums font-semibold text-[var(--ink-2)] shrink-0">
									{idx + 1}
								</span>
								<span className="text-[13px] leading-[18px] font-medium text-[var(--ink)] break-words">
									{item.stage.label}
								</span>
							</div>
							<div className="flex flex-wrap items-center gap-2 shrink-0">
								<span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] font-mono tabular-nums font-semibold text-[var(--ink)] whitespace-nowrap">
									{formatFunnelCount(item.count)}
								</span>
								{item.stage.amountKopecks !== undefined ? (
									<DenteMoney
										kopecks={item.stage.amountKopecks}
										showKopecks={showKopecks}
										size="xs"
										emphasize="muted"
										className="whitespace-nowrap"
									/>
								) : null}
								<span className="text-xs font-mono tabular-nums text-[var(--ink-muted)] min-w-[40px] text-right whitespace-nowrap">
									{formatChartPercent(item.fromEntryPct, effectiveLocale)}
								</span>
							</div>
						</div>

						<div className="w-full h-2.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)]/60 overflow-hidden">
							<div
								style={{
									width: `${item.widthPct}%`,
									background: `linear-gradient(90deg, ${item.color}, color-mix(in srgb, ${item.color} 78%, var(--ink) 22%))`,
								}}
								className="dente-progress-fill h-full rounded-full"
							/>
						</div>

						{item.isEmptyStage && idx > 0 ? (
							<div className="text-xs leading-4 text-[var(--ink-muted)]">
								Нет планов на этом шаге
							</div>
						) : item.stepConversionPct !== null ? (
							<div className="flex flex-wrap items-center justify-between gap-2 text-xs leading-4 min-w-0">
								<span
									className="inline-flex items-center gap-1"
									style={{
										color: item.isBottleneck
											? "var(--chart-negative)"
											: "var(--ink-muted)",
									}}
								>
									<ArrowDownRight className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
									<span>
										Конверсия шага:{" "}
										<strong className="font-mono tabular-nums font-semibold">
											{formatChartPercent(item.stepConversionPct, effectiveLocale)}
										</strong>
									</span>
								</span>

								<div className="inline-flex flex-wrap items-center gap-2 min-w-0">
									{item.dropOffCount > 0 ? (
										<span
											data-funnel-dropoff={item.dropOffCount}
											className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-[var(--ink-muted)]"
										>
											<span>{`Потери: ${formatFunnelCount(item.dropOffCount)}`}</span>
											{item.dropOffKopecks !== null ? (
												<span className="inline-flex items-center gap-0.5">
													<span>(</span>
													<DenteMoney
														kopecks={item.dropOffKopecks}
														showKopecks={showKopecks}
														size="xs"
														emphasize="muted"
													/>
													<span>)</span>
												</span>
											) : null}
										</span>
									) : null}
									{item.isBottleneck ? (
										<span
											className="text-xs font-medium"
											style={{ color: "var(--chart-negative)" }}
										>
											Зона потерь
										</span>
									) : null}
								</div>
							</div>
						) : null}
					</div>
				);

				if (handleActivateStage) {
					return (
						<button
							key={item.stage.key}
							type="button"
							role="listitem"
							aria-pressed={isActive}
							onMouseEnter={() => setHoveredKey(item.stage.key)}
							onFocus={() => setHoveredKey(item.stage.key)}
							onBlur={() => setHoveredKey(null)}
							onClick={() => handleActivateStage(item.stage)}
							className={[
								"dente-ui-control appearance-none flex flex-col items-stretch justify-center text-left w-full min-w-0 p-3 rounded-xl border transition-[opacity,border-color,background-color] duration-150 cursor-pointer",
								"min-h-[44px]",
								isActive
									? "bg-[var(--paper-soft)] border-[var(--primary)]"
									: isHovered
										? "bg-[var(--paper-soft)]/70 border-[var(--line-strong)]"
										: "bg-[var(--paper)] border-[var(--line)] hover:bg-[var(--paper-soft)]/70",
								isDimmed ? "opacity-60" : "opacity-100",
							].join(" ")}
						>
							{inner}
						</button>
					);
				}

				return (
					<div
						key={item.stage.key}
						role="listitem"
						onMouseEnter={() => setHoveredKey(item.stage.key)}
						className={[
							"w-full min-w-0 p-3 rounded-xl border transition-[opacity,border-color] duration-150",
							isHovered
								? "border-[var(--line-strong)] bg-[var(--paper-soft)]/40"
								: "border-[var(--line)] bg-[var(--paper)]",
							isDimmed ? "opacity-60" : "opacity-100",
						].join(" ")}
					>
						{inner}
					</div>
				);
			})}
		</div>
	);
};
