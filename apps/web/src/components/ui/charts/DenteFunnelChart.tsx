import React, { useMemo } from "react";
import { ArrowDownRight } from "lucide-react";
import { DenteMoney } from "../DenteMoney";
import { formatChartPercent, resolveSeriesColor } from "./chartFormatting";
import "./chartsTokens.css";

export interface FunnelStageItem {
	readonly key: string;
	readonly label: string;
	readonly count: number;
	readonly amountKopecks?: number | bigint | null | undefined;
	readonly colorVar?: string | undefined;
}

export interface DenteFunnelChartProps {
	readonly stages: readonly FunnelStageItem[];
	readonly activeStageKey?: string | null | undefined;
	readonly onStageSelect?: ((stage: FunnelStageItem) => void) | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

/**
 * Zero-dependency conversion funnel for treatment plans and patient pipeline.
 * Displays proportional bar widths, step-to-step conversion ratios, bottleneck callout,
 * and exact BIGINT kopeck amounts without horizontal clipping on 390x844 viewports.
 */
export const DenteFunnelChart: React.FC<DenteFunnelChartProps> = ({
	stages,
	activeStageKey = null,
	onStageSelect,
	showKopecks = false,
	ariaLabel = "Воронка этапов",
	className = "",
}) => {
	const computed = useMemo(() => {
		const safeCounts = stages.map((s) => (Number.isFinite(s.count) ? Math.max(0, s.count) : 0));
		const maxCount = safeCounts.length > 0 ? Math.max(...safeCounts) : 0;
		const entryCount = safeCounts[0] ?? 0;

		return stages.map((stage, idx) => {
			const count = safeCounts[idx] ?? 0;
			const prevCount = idx > 0 ? (safeCounts[idx - 1] ?? 0) : count;
			const widthPct =
				maxCount > 0 && count > 0
					? Math.max(8, Math.round((count / maxCount) * 100))
					: 0;
			const fromEntryPct = entryCount > 0 ? (count / entryCount) * 100 : 0;
			const stepConversionPct =
				idx > 0 && prevCount > 0 ? (count / prevCount) * 100 : null;
			const isBottleneck =
				stepConversionPct !== null && stepConversionPct < 50 && prevCount > 0;

			return {
				stage,
				count,
				widthPct,
				fromEntryPct,
				stepConversionPct,
				isBottleneck,
				color: resolveSeriesColor(idx, stage.colorVar),
			};
		});
	}, [stages]);

	return (
		<div
			role="list"
			aria-label={ariaLabel}
			className={`space-y-2.5 min-w-0 max-w-full ${className}`}
		>
			{computed.map((item, idx) => {
				const isActive = activeStageKey === item.stage.key;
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
								<span className="text-xs font-mono tabular-nums font-semibold text-[var(--ink)]">
									{item.count.toLocaleString("ru-RU")}
								</span>
								{item.stage.amountKopecks !== undefined ? (
									<DenteMoney
										kopecks={item.stage.amountKopecks}
										showKopecks={showKopecks}
										size="xs"
										emphasize="muted"
									/>
								) : null}
								<span className="text-xs font-mono tabular-nums text-[var(--ink-muted)] min-w-[40px] text-right">
									{formatChartPercent(item.fromEntryPct)}
								</span>
							</div>
						</div>

						<div className="w-full h-2.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)]/60 overflow-hidden">
							<div
								style={{
									width: `${item.widthPct}%`,
									background: `linear-gradient(90deg, ${item.color}, color-mix(in srgb, ${item.color} 78%, var(--ink) 22%))`,
								}}
								className="h-full rounded-full transition-[width] duration-200"
							/>
						</div>

						{item.stepConversionPct !== null ? (
							<div className="flex items-center justify-between gap-2 text-xs leading-4 min-w-0">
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
											{formatChartPercent(item.stepConversionPct)}
										</strong>
									</span>
								</span>
								{item.isBottleneck ? (
									<span
										className="text-xs font-medium"
										style={{ color: "var(--chart-negative)" }}
									>
										Зона потерь
									</span>
								) : null}
							</div>
						) : null}
					</div>
				);

				if (onStageSelect) {
					return (
						<button
							key={item.stage.key}
							type="button"
							role="listitem"
							aria-pressed={isActive}
							onClick={() => onStageSelect(item.stage)}
							className={[
								"dente-ui-control appearance-none text-left w-full min-w-0 p-3 rounded-xl border transition-colors cursor-pointer",
								"min-h-[44px]",
								isActive
									? "bg-[var(--paper-soft)] border-[var(--line-strong)]"
									: "bg-[var(--paper)] border-[var(--line)] hover:bg-[var(--paper-soft)]/70",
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
						className="w-full min-w-0 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)]"
					>
						{inner}
					</div>
				);
			})}
		</div>
	);
};
