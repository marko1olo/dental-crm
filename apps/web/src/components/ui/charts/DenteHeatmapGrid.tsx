import React, { useMemo, useRef, useState } from "react";
import { DentePortalChartTooltip } from "./DenteChartTooltip";
import { formatChartPercent } from "./chartFormatting";
import {
	CLINIC_KPI_DEFAULT_NORM_RANGE,
	type ClinicKpiSettingsOverrides,
	type ClinicKpiTargetPresetKey,
	useClinicKpiTargetCorridor,
} from "./clinicKpiTargetPreset";
import "./chartsTokens.css";

export interface HeatmapCellDatum {
	readonly dayIndex: number;
	readonly hour: number;
	readonly valuePct: number;
	readonly occupiedCount?: number | undefined;
	readonly capacityCount?: number | undefined;
	readonly label?: string | undefined;
}

export interface DenteHeatmapGridProps {
	readonly cells: readonly HeatmapCellDatum[];
	readonly dayLabels?: readonly string[] | undefined;
	readonly hours?: readonly number[] | undefined;
	readonly onCellSelect?: ((cell: HeatmapCellDatum) => void) | undefined;
	readonly mode?: "occupancy" | "noshow" | undefined;
	readonly targetPreset?: ClinicKpiTargetPresetKey | undefined;
	readonly targetRange?: readonly [number, number] | undefined;
	readonly normRange?: readonly [number, number] | undefined;
	readonly targetRangeLabel?: string | undefined;
	readonly kpiOverrides?: ClinicKpiSettingsOverrides | undefined;
	readonly showCellValues?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

const DEFAULT_DAYS: readonly string[] = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const DEFAULT_HOURS: readonly number[] = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

interface HeatCellPalette {
	readonly bg: string;
	readonly fg: string;
}

function resolveHeatColors(
	valuePct: number,
	mode: "occupancy" | "noshow",
	corridorRange: readonly [number, number] = CLINIC_KPI_DEFAULT_NORM_RANGE,
): HeatCellPalette {
	const clamped = Math.max(0, Math.min(100, Number.isFinite(valuePct) ? valuePct : 0));
	if (mode === "noshow") {
		if (clamped === 0) return { bg: "var(--chart-heat-0)", fg: "var(--chart-heat-fg-0)" };
		if (clamped < 15) return { bg: "var(--chart-noshow-1)", fg: "var(--chart-noshow-fg-low)" };
		if (clamped < 30) return { bg: "var(--chart-noshow-2)", fg: "var(--chart-noshow-fg-low)" };
		if (clamped < 50) return { bg: "var(--chart-noshow-3)", fg: "var(--chart-noshow-fg-high)" };
		return { bg: "var(--chart-noshow-4)", fg: "var(--chart-noshow-fg-high)" };
	}
	const [minPct, maxPct] = corridorRange;
	const lowThreshold = minPct === 65 ? 40 : Math.max(1, Math.round(minPct * 0.6));
	const highThreshold = maxPct === 85 ? 95 : Math.min(99, maxPct + 10);
	if (clamped === 0) return { bg: "var(--chart-heat-0)", fg: "var(--chart-heat-fg-0)" };
	if (clamped < lowThreshold) return { bg: "var(--chart-heat-1)", fg: "var(--chart-heat-fg-1)" };
	if (clamped < minPct) return { bg: "var(--chart-heat-2)", fg: "var(--chart-heat-fg-2)" };
	if (clamped <= maxPct) return { bg: "var(--chart-heat-3)", fg: "var(--chart-heat-fg-3)" };
	if (clamped <= highThreshold) return { bg: "var(--chart-heat-4)", fg: "var(--chart-heat-fg-4)" };
	return { bg: "var(--chart-heat-overload)", fg: "var(--chart-heat-fg-overload)" };
}

function resolveHeatColor(
	valuePct: number,
	mode: "occupancy" | "noshow",
	corridorRange: readonly [number, number] = CLINIC_KPI_DEFAULT_NORM_RANGE,
): string {
	return resolveHeatColors(valuePct, mode, corridorRange).bg;
}

const OCCUPANCY_LEGEND_VARS: readonly string[] = [
	"var(--chart-heat-1)",
	"var(--chart-heat-2)",
	"var(--chart-heat-3)",
	"var(--chart-heat-4)",
];

const NOSHOW_LEGEND_VARS: readonly string[] = [
	"var(--chart-noshow-1)",
	"var(--chart-noshow-2)",
	"var(--chart-noshow-3)",
	"var(--chart-noshow-4)",
];

/**
 * 7x12 CSS Grid heatmap for chair occupancy and no-show concentration.
 * Keyboard accessible (WAI-ARIA grid with arrow-key navigation) and viewport-clamped portal tooltip.
 */
export const DenteHeatmapGrid: React.FC<DenteHeatmapGridProps> = ({
	cells,
	dayLabels = DEFAULT_DAYS,
	hours = DEFAULT_HOURS,
	onCellSelect,
	mode = "occupancy",
	targetPreset,
	targetRange,
	normRange,
	targetRangeLabel,
	kpiOverrides,
	showCellValues,
	ariaLabel = "Теплокарта загрузки по дням и часам",
	className = "",
}) => {
	const resolvedZone = useClinicKpiTargetCorridor({
		targetPreset: mode === "occupancy" ? (targetPreset ?? "chair_occupancy") : targetPreset,
		targetRange,
		normRange,
		targetRangeLabel,
		kpiOverrides,
	});
	const activeCorridorRange: readonly [number, number] =
		resolvedZone.range ?? CLINIC_KPI_DEFAULT_NORM_RANGE;
	const corridorMaxLabel = `${activeCorridorRange[1]}%+`;
	const occupancyLegendText =
		targetRangeLabel ??
		`Загрузка кресел: норма ${activeCorridorRange[0]}–${activeCorridorRange[1]}%`;
	const cellMap = useMemo(() => {
		const map = new Map<string, HeatmapCellDatum>();
		for (const cell of cells) {
			map.set(`${cell.dayIndex}:${cell.hour}`, cell);
		}
		return map;
	}, [cells]);

	const gridRefs = useRef<Map<string, HTMLDivElement | null>>(new Map());
	const [hovered, setHovered] = useState<{
		readonly cell: HeatmapCellDatum;
		readonly dayLabel: string;
		readonly x: number;
		readonly y: number;
	} | null>(null);

	const showTooltipForElement = (el: HTMLElement, cell: HeatmapCellDatum, dayLabel: string) => {
		const rect = el.getBoundingClientRect();
		setHovered({
			cell,
			dayLabel,
			x: rect.left + rect.width / 2,
			y: rect.top,
		});
	};

	const handleCellKeyDown = (
		event: React.KeyboardEvent<HTMLDivElement>,
		dayIdx: number,
		hourIdx: number,
		cell: HeatmapCellDatum,
	) => {
		let nextDay = dayIdx;
		let nextHourIdx = hourIdx;

		if (event.key === "ArrowRight") nextHourIdx = Math.min(hours.length - 1, hourIdx + 1);
		else if (event.key === "ArrowLeft") nextHourIdx = Math.max(0, hourIdx - 1);
		else if (event.key === "ArrowDown") nextDay = Math.min(dayLabels.length - 1, dayIdx + 1);
		else if (event.key === "ArrowUp") nextDay = Math.max(0, dayIdx - 1);
		else if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			onCellSelect?.(cell);
			return;
		} else {
			return;
		}

		event.preventDefault();
		const targetHour = hours[nextHourIdx];
		if (targetHour === undefined) return;
		const key = `${nextDay}:${targetHour}`;
		const nextEl = gridRefs.current.get(key);
		nextEl?.focus();
	};

	const colCount = Math.max(1, hours.length);

	return (
		<div className={`space-y-2 md:space-y-3 min-w-0 max-w-full ${className}`}>
			<div
				role="grid"
				aria-label={ariaLabel}
				onMouseLeave={() => setHovered(null)}
				className="w-full min-w-0 max-w-full space-y-1 md:space-y-1.5"
			>
				{/* Hour Axis Header */}
				<div
					style={{
						gridTemplateColumns: `32px repeat(${colCount}, minmax(0, 1fr))`,
					}}
					className="grid items-center gap-1"
				>
					<div aria-hidden="true" />
					{hours.map((hour, hIdx) => {
						const hourStr = String(hour).padStart(2, "0");
						const showOnMobile = hours.length <= 6 || hIdx % 2 === 0;
						return (
							<div
								key={hour}
								className={[
									"text-center text-[11px] leading-4 font-mono tabular-nums text-[var(--chart-axis)] select-none",
									showOnMobile ? "" : "max-md:opacity-0",
								].join(" ")}
							>
								{hourStr}
							</div>
						);
					})}
				</div>

				{/* 7 Day Rows */}
				{dayLabels.map((dayLabel, dayIdx) => (
					<div
						key={`${dayLabel}-${dayIdx}`}
						role="row"
						style={{
							gridTemplateColumns: `32px repeat(${colCount}, minmax(0, 1fr))`,
						}}
						className="grid items-center gap-1"
					>
						<div
							role="rowheader"
							className="text-xs leading-4 font-medium text-[var(--ink-muted)] select-none pr-1"
						>
							{dayLabel}
						</div>
						{hours.map((hour, hourIdx) => {
							const cellKey = `${dayIdx}:${hour}`;
							const cell: HeatmapCellDatum = cellMap.get(cellKey) ?? {
								dayIndex: dayIdx,
								hour,
								valuePct: 0,
							};
							const cellPalette = resolveHeatColors(cell.valuePct, mode, activeCorridorRange);
							const hourTitle = `${String(hour).padStart(2, "0")}:00–${String(hour + 1).padStart(2, "0")}:00`;
							const cellSummary =
								cell.label ??
								(mode === "noshow"
									? `${dayLabel} ${hourTitle} · неявки ${formatChartPercent(cell.valuePct)}`
									: `${dayLabel} ${hourTitle} · загрузка ${formatChartPercent(cell.valuePct)}`);
							const renderValue =
								showCellValues ?? (hours.length <= 8 || cell.valuePct > 0);
							const valueTextClass =
								hours.length <= 8
									? "text-[11px]"
									: "hidden sm:inline text-[10px]";

							return (
								<div
									key={cellKey}
									ref={(el) => {
										gridRefs.current.set(cellKey, el);
									}}
									role="gridcell"
									tabIndex={dayIdx === 0 && hourIdx === 0 ? 0 : -1}
									aria-label={cellSummary}
									style={{ backgroundColor: cellPalette.bg, color: cellPalette.fg }}
									onMouseEnter={(e) => showTooltipForElement(e.currentTarget, cell, dayLabel)}
									onFocus={(e) => showTooltipForElement(e.currentTarget, cell, dayLabel)}
									onBlur={() => setHovered(null)}
									onClick={(e) => {
										showTooltipForElement(e.currentTarget, cell, dayLabel);
										onCellSelect?.(cell);
									}}
									onKeyDown={(e) => handleCellKeyDown(e, dayIdx, hourIdx, cell)}
									className={[
										"dente-chart-grid-cell h-6 md:h-7 rounded-[5px] border border-[var(--line)]/60 flex items-center justify-center select-none font-mono tabular-nums font-semibold",
										onCellSelect ? "cursor-pointer hover:scale-[1.04]" : "cursor-default",
									].join(" ")}
								>
									{renderValue ? (
										<span className={valueTextClass}>
											{formatChartPercent(cell.valuePct)}
										</span>
									) : null}
								</div>
							);
						})}
					</div>
				))}
			</div>

			{/* Calm Heatmap Intensity Legend */}
			<div className="flex flex-wrap items-center justify-between gap-1.5 md:gap-2 pt-0.5 md:pt-1 text-[11px] sm:text-xs leading-4 text-[var(--ink-muted)]">
				<span className="whitespace-nowrap">
					{mode === "noshow" ? "Концентрация неявок по часам" : occupancyLegendText}
				</span>
				<div className="inline-flex items-center gap-1 md:gap-1.5 shrink-0" data-testid={`heatmap-legend-${mode}`}>
					<span>0%</span>
					<span className="w-3 h-3 md:w-3.5 md:h-3.5 rounded-sm border border-[var(--line)]" style={{ backgroundColor: "var(--chart-heat-0)" }} />
					{(mode === "noshow" ? NOSHOW_LEGEND_VARS : OCCUPANCY_LEGEND_VARS).map((colorVar, idx) => (
						<span
							key={idx}
							className="w-3 h-3 md:w-3.5 md:h-3.5 rounded-sm"
							style={{ backgroundColor: colorVar }}
						/>
					))}
					<span>{mode === "noshow" ? "50%+" : corridorMaxLabel}</span>
				</div>
			</div>

			<DentePortalChartTooltip
				open={Boolean(hovered)}
				anchorX={hovered?.x ?? 0}
				anchorY={hovered?.y ?? 0}
				title={
					hovered
						? `${hovered.dayLabel}, ${String(hovered.cell.hour).padStart(2, "0")}:00–${String(hovered.cell.hour + 1).padStart(2, "0")}:00`
						: undefined
				}
				items={
					hovered
						? [
								{
									key: "heat",
									label: mode === "noshow" ? "Доля неявок" : "Загрузка",
									color: resolveHeatColor(hovered.cell.valuePct, mode, activeCorridorRange),
									valueFormatted: formatChartPercent(hovered.cell.valuePct),
								},
								...(hovered.cell.occupiedCount !== undefined &&
								hovered.cell.capacityCount !== undefined
									? [
											{
												key: "slots",
												label: "Кресла",
												color: "var(--chart-series-5)",
												valueFormatted: `${hovered.cell.occupiedCount} из ${hovered.cell.capacityCount}`,
											},
										]
									: []),
							]
						: []
				}
				footer={hovered?.cell.label}
			/>
		</div>
	);
};
