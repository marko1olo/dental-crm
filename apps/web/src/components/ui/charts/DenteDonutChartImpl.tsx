import React, { useId, useMemo, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Sector, Tooltip } from "recharts";
import { calculateKopecksSharePercent } from "@dental/shared";
import { DenteMoney } from "../DenteMoney";
import { DenteRechartsTooltipAdapter } from "./DenteChartTooltip";
import {
	buildChartHatchPatternId,
	ChartHatchPatterns,
	type ChartHatchPatternKind,
	resolveHatchPatternKind,
} from "./chartHatchPatterns";
import { formatChartPercent, resolveSeriesColor } from "./chartFormatting";
import { mapTooltipPayload } from "./rechartsShared";
import "./chartsTokens.css";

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
	readonly activeKey?: string | null | undefined;
	readonly onSliceClick?: ((datum: DenteDonutDatum) => void) | undefined;
	readonly showLegend?: boolean | undefined;
	readonly legendPosition?: "bottom" | "side" | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly showHatchPatterns?: boolean | undefined;
	readonly height?: number | undefined;
	readonly disableAnimation?: boolean | undefined;
	readonly className?: string | undefined;
}

interface EnrichedDonutSlice extends DenteDonutDatum {
	readonly resolvedColor: string;
	readonly resolvedHatch: ChartHatchPatternKind;
	readonly sharePct: number;
	readonly fillValue: string;
}

interface ActiveDonutCenterState {
	readonly label: string;
	readonly kopecks: number | bigint | null;
	readonly sharePct: number | null;
	readonly activeSliceKey: string | null;
}

/**
 * Pure helper computing dynamic ring center display state (used by DenteDonutChartInner & 6G tests).
 * Computes exact share % strictly via @dental/shared BIGINT `calculateKopecksSharePercent` (0 float `/ 100`).
 */
export function resolveDonutCenterState(params: {
	readonly data: readonly DenteDonutDatum[];
	readonly activeKey?: string | null | undefined;
	readonly hoveredKey?: string | null | undefined;
	readonly centerLabel?: string | undefined;
	readonly centerKopecks?: number | bigint | null | undefined;
}): ActiveDonutCenterState {
	const {
		data,
		activeKey = null,
		hoveredKey = null,
		centerLabel = "Итого",
		centerKopecks,
	} = params;

	const totalKopBig = data.reduce((acc, item) => {
		const val = Number.isFinite(item.valueKopecks) ? Math.max(0, Math.round(item.valueKopecks)) : 0;
		return acc + BigInt(val);
	}, 0n);

	const focusedKey = hoveredKey ?? activeKey;
	if (focusedKey) {
		const matched = data.find((d) => d.key === focusedKey);
		if (matched) {
			const valKop = Number.isFinite(matched.valueKopecks)
				? Math.max(0, Math.round(matched.valueKopecks))
				: 0;
			const sharePct =
				totalKopBig > 0n
					? calculateKopecksSharePercent(BigInt(valKop), totalKopBig, 1)
					: 0;
			return {
				label: matched.label,
				kopecks: valKop,
				sharePct,
				activeSliceKey: matched.key,
			};
		}
	}

	const fallbackTotal =
		centerKopecks !== undefined ? centerKopecks : Number(totalKopBig);
	return {
		label: centerLabel,
		kopecks: fallbackTotal,
		sharePct: null,
		activeSliceKey: null,
	};
}

interface PieSectorShapeInput {
	readonly cx?: number | undefined;
	readonly cy?: number | undefined;
	readonly innerRadius?: number | undefined;
	readonly outerRadius?: number | undefined;
	readonly startAngle?: number | undefined;
	readonly endAngle?: number | undefined;
	readonly fill?: string | undefined;
	readonly index?: number | undefined;
}

export const DenteDonutChartInner: React.FC<DenteDonutChartProps> = ({
	data,
	centerLabel = "Итого",
	centerKopecks,
	activeKey = null,
	onSliceClick,
	showLegend = true,
	legendPosition = "bottom",
	showKopecks = false,
	showHatchPatterns = true,
	height = 220,
	disableAnimation = false,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const [hoveredKey, setHoveredKey] = useState<string | null>(null);

	const focusedKey = hoveredKey ?? activeKey;

	const { allSlices, positiveSlices, hatchItems } = useMemo(() => {
		const totalKopBig = data.reduce((acc, item) => {
			const val = Number.isFinite(item.valueKopecks)
				? Math.max(0, Math.round(item.valueKopecks))
				: 0;
			return acc + BigInt(val);
		}, 0n);

		const enrichedAll: EnrichedDonutSlice[] = data.map((item, idx) => {
			const resolvedColor = resolveSeriesColor(idx, item.color);
			const resolvedHatch = resolveHatchPatternKind(idx, item.hatchPattern);
			const valKop = Number.isFinite(item.valueKopecks)
				? Math.max(0, Math.round(item.valueKopecks))
				: 0;
			const sharePct =
				totalKopBig > 0n
					? calculateKopecksSharePercent(BigInt(valKop), totalKopBig, 1)
					: 0;
			const fillValue =
				showHatchPatterns && resolvedHatch !== "solid"
					? `url(#${buildChartHatchPatternId(uid, item.key)})`
					: resolvedColor;
			return {
				...item,
				resolvedColor,
				resolvedHatch,
				sharePct,
				fillValue,
			};
		});

		const positive = enrichedAll.filter((item) => item.valueKopecks > 0);
		const patterns = positive.map((item) => ({
			idSuffix: item.key,
			color: item.resolvedColor,
			pattern: showHatchPatterns ? item.resolvedHatch : ("solid" as const),
		}));

		return { allSlices: enrichedAll, positiveSlices: positive, hatchItems: patterns };
	}, [data, showHatchPatterns, uid]);

	const centerState = useMemo(
		() =>
			resolveDonutCenterState({
				data,
				activeKey,
				hoveredKey,
				centerLabel,
				centerKopecks,
			}),
		[activeKey, centerKopecks, centerLabel, data, hoveredKey],
	);

	const isSideLegend = showLegend && legendPosition === "side";
	const centerAbsKop =
		typeof centerState.kopecks === "bigint"
			? centerState.kopecks < 0n
				? -centerState.kopecks
				: centerState.kopecks
			: typeof centerState.kopecks === "number" && Number.isFinite(centerState.kopecks)
				? BigInt(Math.abs(Math.round(centerState.kopecks)))
				: 0n;
	const centerMoneySize = centerAbsKop >= 100_000_000n ? "sm" : "md";

	return (
		<div
			data-testid="dente-donut-chart"
			data-active-slice={centerState.activeSliceKey ?? ""}
			className={[
				isSideLegend
					? "grid grid-cols-1 md:grid-cols-[minmax(190px,230px)_minmax(0,1fr)] items-center gap-4"
					: "space-y-3",
				"min-w-0 max-w-full",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<div
				style={{ height }}
				className="relative w-full min-w-0"
				onMouseLeave={() => setHoveredKey(null)}
			>
				<svg
					aria-hidden="true"
					width={0}
					height={0}
					className="absolute pointer-events-none overflow-hidden"
				>
					<defs>
						<ChartHatchPatterns uid={uid} items={hatchItems} />
					</defs>
				</svg>
				<ResponsiveContainer
					width="100%"
					height={height}
					minWidth={0}
					initialDimension={{ width: 280, height }}
				>
					<PieChart>
						{positiveSlices.length === 0 ? (
							<Pie
								data={[{ key: "empty", label: "Без операций", valueKopecks: 1 }]}
								dataKey="valueKopecks"
								nameKey="label"
								cx="50%"
								cy="50%"
								innerRadius="62%"
								outerRadius="85%"
								stroke="none"
								isAnimationActive={false}
							>
								<Cell fill="var(--line)" fillOpacity={0.55} />
							</Pie>
						) : (
							<Pie
								data={positiveSlices}
								dataKey="valueKopecks"
								nameKey="label"
								cx="50%"
								cy="50%"
								innerRadius="62%"
								outerRadius="85%"
								paddingAngle={positiveSlices.length > 1 ? 2 : 0}
								stroke="none"
								isAnimationActive={!disableAnimation}
								animationBegin={0}
								animationDuration={350}
								onMouseEnter={(_, index) => {
									const slice = positiveSlices[index];
									if (slice) setHoveredKey(slice.key);
								}}
								onMouseLeave={() => setHoveredKey(null)}
								onClick={(_, index) => {
									const slice = positiveSlices[index];
									if (slice && onSliceClick) onSliceClick(slice);
								}}
								shape={(rawProps: PieSectorShapeInput) => {
									const idx = typeof rawProps.index === "number" ? rawProps.index : -1;
									const slice = idx >= 0 ? positiveSlices[idx] : undefined;
									const isFocused = Boolean(slice && focusedKey === slice.key);
									const isDimmed = Boolean(focusedKey && !isFocused);
									const baseOuter = rawProps.outerRadius ?? 0;
									const expandedOuter = isFocused ? baseOuter + 5 : baseOuter;
									return (
										<Sector
											cx={rawProps.cx ?? 0}
											cy={rawProps.cy ?? 0}
											innerRadius={rawProps.innerRadius ?? 0}
											outerRadius={expandedOuter}
											startAngle={rawProps.startAngle ?? 0}
											endAngle={rawProps.endAngle ?? 0}
											fill={slice?.fillValue ?? rawProps.fill ?? "var(--chart-series-1)"}
											fillOpacity={isDimmed ? 0.36 : 1}
											stroke={isFocused ? "var(--paper)" : "none"}
											strokeWidth={isFocused ? 1.5 : 0}
											cornerRadius={3}
											style={onSliceClick ? { cursor: "pointer" } : undefined}
										/>
									);
								}}
							>
								{positiveSlices.map((entry) => (
									<Cell key={entry.key} fill={entry.fillValue} />
								))}
							</Pie>
						)}
						{positiveSlices.length > 0 ? (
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
						) : null}
					</PieChart>
				</ResponsiveContainer>

				<div
					data-testid="dente-donut-center"
					className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6"
				>
					<span
						data-testid="dente-donut-center-label"
						className="text-xs leading-4 text-[var(--ink-muted)] max-w-full truncate"
					>
						{centerState.label}
					</span>
					<DenteMoney
						kopecks={centerState.kopecks}
						showKopecks={showKopecks}
						size={centerMoneySize}
						align="right"
						className="mt-0.5 !text-center"
					/>
					{centerState.sharePct !== null ? (
						<span
							data-testid="dente-donut-center-share"
							className="mt-0.5 text-[11px] leading-3.5 font-mono tabular-nums font-semibold text-[var(--primary-text)]"
						>
							{formatChartPercent(centerState.sharePct)}
						</span>
					) : null}
				</div>
			</div>

			{showLegend ? (
				<div
					role="list"
					aria-label="Легенда диаграммы"
					className={
						isSideLegend
							? "space-y-1.5 min-w-0"
							: "grid grid-cols-1 sm:grid-cols-2 gap-1.5 min-w-0"
					}
				>
					{allSlices.map((item) => {
						const isFocused = focusedKey === item.key;
						const isDimmed = Boolean(focusedKey && !isFocused);
						const isClickable = Boolean(onSliceClick);
						const commonClasses = [
							"flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border min-w-0 w-full text-left transition-[opacity,background-color,border-color] duration-150",
							isClickable ? "dente-ui-control appearance-none cursor-pointer max-md:min-h-[44px]" : "",
							isFocused
								? "bg-[var(--paper-soft)] border-[var(--line-strong)]"
								: "bg-[var(--paper-soft)]/60 border-transparent hover:border-[var(--line)]",
							isDimmed ? "opacity-55" : "opacity-100",
						]
							.filter(Boolean)
							.join(" ");

						const rowInner = (
							<>
								<span className="inline-flex items-center gap-2 min-w-0">
									<span
										aria-hidden="true"
										className="w-2.5 h-2.5 rounded-full shrink-0"
										style={{ backgroundColor: item.resolvedColor }}
									/>
									<span className="text-xs font-medium text-[var(--ink-2)] truncate">
										{item.label}
									</span>
								</span>
								<span className="inline-flex items-baseline gap-2 shrink-0">
									<DenteMoney
										kopecks={item.valueKopecks}
										showKopecks={showKopecks}
										size="xs"
									/>
									<span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)] min-w-[34px] text-right">
										{formatChartPercent(item.sharePct)}
									</span>
								</span>
							</>
						);

						if (isClickable && onSliceClick) {
							return (
								<button
									key={item.key}
									type="button"
									role="listitem"
									aria-pressed={activeKey === item.key}
									onMouseEnter={() => setHoveredKey(item.key)}
									onMouseLeave={() => setHoveredKey(null)}
									onFocus={() => setHoveredKey(item.key)}
									onBlur={() => setHoveredKey(null)}
									onClick={() => onSliceClick(item)}
									className={commonClasses}
								>
									{rowInner}
								</button>
							);
						}

						return (
							<div
								key={item.key}
								role="listitem"
								tabIndex={0}
								onMouseEnter={() => setHoveredKey(item.key)}
								onMouseLeave={() => setHoveredKey(null)}
								onFocus={() => setHoveredKey(item.key)}
								onBlur={() => setHoveredKey(null)}
								className={commonClasses}
							>
								{rowInner}
							</div>
						);
					})}
				</div>
			) : null}
		</div>
	);
};
