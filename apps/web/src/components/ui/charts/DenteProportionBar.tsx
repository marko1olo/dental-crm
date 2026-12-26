import React, { useMemo } from "react";
import { calculateKopecksSharePercent } from "@dental/shared";
import { DenteMoney } from "../DenteMoney";
import { type ChartHatchPatternKind, resolveHatchPatternKind } from "./chartHatchPatterns";
import { formatChartPercent, resolveSeriesColor } from "./chartFormatting";
import "./chartsTokens.css";

export interface ProportionSegment {
	readonly key: string;
	readonly label: string;
	readonly amountKopecks: number | bigint;
	readonly count?: number | undefined;
	readonly colorVar?: string | undefined;
	readonly hatchPattern?: ChartHatchPatternKind | undefined;
}

export interface DenteProportionBarProps {
	readonly segments: readonly ProportionSegment[];
	readonly activeKey?: string | null | undefined;
	readonly onSelectSegment?: ((segment: ProportionSegment | null) => void) | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly showHatchPatterns?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

function buildCssHatchOverlay(pattern: ChartHatchPatternKind): string | undefined {
	switch (pattern) {
		case "diagonal":
			return "repeating-linear-gradient(45deg, rgba(255,255,255,0.22) 0 2px, transparent 2px 6px)";
		case "reverseDiagonal":
			return "repeating-linear-gradient(-45deg, rgba(255,255,255,0.22) 0 2px, transparent 2px 6px)";
		case "dots":
			return "radial-gradient(rgba(255,255,255,0.32) 1px, transparent 1px)";
		case "horizontal":
			return "repeating-linear-gradient(0deg, rgba(255,255,255,0.22) 0 1px, transparent 1px 4px)";
		case "vertical":
			return "repeating-linear-gradient(90deg, rgba(255,255,255,0.22) 0 2px, transparent 2px 6px)";
		case "crosshatch":
			return "repeating-linear-gradient(45deg, rgba(255,255,255,0.18) 0 1px, transparent 1px 5px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.18) 0 1px, transparent 1px 5px)";
		default:
			return undefined;
	}
}

function toBigIntKopecks(value: number | bigint): bigint {
	if (typeof value === "bigint") return value > 0n ? value : 0n;
	if (!Number.isFinite(value) || value <= 0) return 0n;
	return BigInt(Math.round(value));
}

/**
 * Zero-dependency segmented proportion bar (e.g. Card / SBP / Cash / Deposit).
 * Computes exact percentages from BIGINT kopecks via @dental/shared and handles 0-value categories cleanly.
 */
export const DenteProportionBar: React.FC<DenteProportionBarProps> = ({
	segments,
	activeKey = null,
	onSelectSegment,
	showKopecks = false,
	showHatchPatterns = true,
	ariaLabel = "Структура долей",
	className = "",
}) => {
	const computed = useMemo(() => {
		const totalKop = segments.reduce(
			(sum, seg) => sum + toBigIntKopecks(seg.amountKopecks),
			0n,
		);
		return {
			totalKop,
			items: segments.map((seg, idx) => {
				const positiveKop = toBigIntKopecks(seg.amountKopecks);
				const sharePct =
					totalKop > 0n
						? calculateKopecksSharePercent(positiveKop, totalKop, 1)
						: 0;
				const patternKind = resolveHatchPatternKind(idx, seg.hatchPattern);
				return {
					seg,
					positiveKop,
					sharePct,
					color: resolveSeriesColor(idx, seg.colorVar),
					hatchOverlay: showHatchPatterns ? buildCssHatchOverlay(patternKind) : undefined,
				};
			}),
		};
	}, [segments, showHatchPatterns]);

	const positiveItems = computed.items.filter((item) => item.positiveKop > 0n);

	return (
		<div className={`space-y-3 min-w-0 max-w-full ${className}`}>
			<div
				role="img"
				aria-label={ariaLabel}
				className="w-full h-3 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] overflow-hidden flex items-stretch gap-0.5 p-0.5"
			>
				{positiveItems.length === 0 ? (
					<div className="w-full h-full rounded-full bg-[var(--line)]/50" />
				) : (
					positiveItems.map((item) => {
						const isDimmed =
							activeKey !== null && activeKey !== undefined && activeKey !== item.seg.key;
						return (
							<div
								key={item.seg.key}
								title={`${item.seg.label}: ${formatChartPercent(item.sharePct)}`}
								style={{
									width: `${Math.max(item.sharePct, 2)}%`,
									backgroundColor: item.color,
									...(item.hatchOverlay
										? {
												backgroundImage: item.hatchOverlay,
												backgroundSize: "6px 6px",
											}
										: {}),
								}}
								className={[
									"h-full rounded-full transition-opacity duration-150",
									isDimmed ? "opacity-35" : "opacity-100",
								].join(" ")}
							/>
						);
					})
				)}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
				{computed.items.map((item) => {
					const isSelected = activeKey === item.seg.key;
					const isZero = item.positiveKop === 0n;
					const content = (
						<div className="flex items-center justify-between gap-2 w-full min-w-0">
							<span className="inline-flex items-center gap-2 min-w-0">
								<span
									aria-hidden="true"
									className="w-2.5 h-2.5 rounded-full shrink-0"
									style={{
										backgroundColor: item.color,
										...(item.hatchOverlay
											? {
													backgroundImage: item.hatchOverlay,
													backgroundSize: "5px 5px",
												}
											: {}),
									}}
								/>
								<span className="text-[13px] leading-[18px] font-medium text-[var(--ink)] truncate">
									{item.seg.label}
								</span>
							</span>
							<span className="inline-flex items-baseline gap-2 shrink-0">
								<DenteMoney
									kopecks={item.seg.amountKopecks}
									showKopecks={showKopecks}
									size="xs"
									emphasize={isZero ? "muted" : "default"}
								/>
								<span className="text-xs font-mono tabular-nums text-[var(--ink-muted)] min-w-[38px] text-right">
									{formatChartPercent(item.sharePct)}
								</span>
							</span>
						</div>
					);

					if (onSelectSegment) {
						return (
							<button
								key={item.seg.key}
								type="button"
								aria-pressed={isSelected}
								onClick={() => onSelectSegment(isSelected ? null : item.seg)}
								className={[
									"dente-ui-control appearance-none flex flex-col items-stretch justify-center text-left w-full min-w-0 px-3 py-2 rounded-lg border transition-colors cursor-pointer",
									"min-h-[36px] max-md:min-h-[44px]",
									isSelected
										? "bg-[var(--paper-soft)] border-[var(--line-strong)]"
										: "bg-[var(--paper)] border-[var(--line)] hover:bg-[var(--paper-soft)]",
									isZero ? "opacity-65" : "",
								]
									.filter(Boolean)
									.join(" ")}
							>
								{content}
							</button>
						);
					}

					return (
						<div
							key={item.seg.key}
							className={[
								"w-full min-w-0 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--paper)]",
								isZero ? "opacity-65" : "",
							]
								.filter(Boolean)
								.join(" ")}
						>
							{content}
						</div>
					);
				})}
			</div>
		</div>
	);
};
