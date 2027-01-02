import React, { useMemo, useRef, useState } from "react";
import { BarChart3, Download, RotateCcw, TrendingDown, TrendingUp } from "lucide-react";
import { DenteButton } from "../DenteButton";
import { DenteCard } from "../DenteCard";
import { DenteEmptyState } from "../DenteEmptyState";
import { DenteMoney } from "../DenteMoney";
import { DenteSegmented, type DenteSegmentedOption } from "../DenteSegmented";
import { DenteSkeleton } from "../DenteSkeleton";
import { formatChartPercent } from "./chartFormatting";
import {
	buildChartCsvContent,
	DenteChartDataTable,
	DenteChartSummaryStrip,
	triggerChartCsvDownload,
	type DenteChartCsvExportConfig,
	type DenteChartSummaryStat,
	type DenteChartTableColumn,
} from "./chartCardDataView";
import type { ChartDataRow } from "./rechartsShared";
import "./chartsTokens.css";

export type ChartPeriod = "day" | "week" | "month" | "quarter" | "year";
export type ChartVisualizationType = "area" | "line" | "bar";
export type ChartDisplayViewMode = "chart" | "table";

export interface ChartDateRange {
	readonly fromDate: string;
	readonly toDate: string;
}

export interface ChartBrushPoint {
	readonly date: string;
	readonly label: string;
}

export function computeChartBrushRange(
	points: readonly ChartBrushPoint[],
	startIndex: number,
	endIndex: number,
): ChartDateRange | null {
	if (points.length === 0) return null;
	const maxIdx = points.length - 1;
	const clampedStart = Math.max(0, Math.min(maxIdx, startIndex));
	const clampedEnd = Math.max(0, Math.min(maxIdx, endIndex));
	const lo = Math.min(clampedStart, clampedEnd);
	const hi = Math.max(clampedStart, clampedEnd);
	const startPoint = points[lo];
	const endPoint = points[hi];
	if (!startPoint || !endPoint) return null;
	return {
		fromDate: startPoint.date,
		toDate: endPoint.date,
	};
}

export function resolveChartBrushSelectionFromDrag({
	brushPoints,
	startClientX,
	currentClientX,
	rectLeft,
	rectWidth,
	didMove,
}: {
	readonly brushPoints: readonly ChartBrushPoint[];
	readonly startClientX: number;
	readonly currentClientX: number;
	readonly rectLeft: number;
	readonly rectWidth: number;
	readonly didMove?: boolean | undefined;
}): ChartDateRange | null {
	if (brushPoints.length < 2) return null;
	const safeWidth = rectWidth > 0 ? rectWidth : 600;
	const toIdx = (clientX: number) => {
		const ratio = Math.max(0, Math.min(0.9999, (clientX - rectLeft) / safeWidth));
		return Math.min(brushPoints.length - 1, Math.floor(ratio * brushPoints.length));
	};
	const startIdx = toIdx(startClientX);
	const endIdx = toIdx(currentClientX);
	if (!(didMove || endIdx !== startIdx || Math.abs(currentClientX - startClientX) >= 4)) {
		return null;
	}
	return computeChartBrushRange(brushPoints, startIdx, endIdx);
}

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
	readonly chartType?: ChartVisualizationType | undefined;
	readonly onChartTypeChange?: ((next: ChartVisualizationType) => void) | undefined;
	readonly chartTypeOptions?: readonly DenteSegmentedOption<ChartVisualizationType>[] | undefined;
	readonly smooth?: boolean | undefined;
	readonly onSmoothChange?: ((smooth: boolean) => void) | undefined;
	readonly brushPoints?: readonly ChartBrushPoint[] | undefined;
	readonly selectedRange?: ChartDateRange | null | undefined;
	readonly onRangeSelect?: ((range: ChartDateRange | null) => void) | undefined;
	readonly legend?: readonly ChartLegendItem[] | undefined;
	readonly hiddenSeriesKeys?: ReadonlySet<string> | readonly string[] | undefined;
	readonly hoveredSeriesKey?: string | null | undefined;
	readonly onLegendHover?: ((key: string | null) => void) | undefined;
	readonly onToggleSeries?: ((key: string) => void) | undefined;
	/** Optional compact Min / Avg / Max / Total summary bar above the chart canvas. */
	readonly summaryStats?: readonly DenteChartSummaryStat[] | undefined;
	/** Optional tabular data enabling the "График | Таблица" view switch. */
	readonly dataTableColumns?: readonly DenteChartTableColumn[] | undefined;
	readonly dataTableRows?: readonly ChartDataRow[] | undefined;
	readonly showDataViewToggle?: boolean | undefined;
	readonly defaultViewMode?: ChartDisplayViewMode | undefined;
	/** Optional safe CSV export (Formula-Injection protected via @dental/shared escapeCsvCell). */
	readonly csvExport?: DenteChartCsvExportConfig | undefined;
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

const DEFAULT_CHART_TYPE_OPTIONS: readonly DenteSegmentedOption<ChartVisualizationType>[] = [
	{ value: "area", label: "Область" },
	{ value: "line", label: "Линия" },
	{ value: "bar", label: "Столбцы" },
];

const DATA_VIEW_OPTIONS: readonly DenteSegmentedOption<ChartDisplayViewMode>[] = [
	{ value: "chart", label: "График" },
	{ value: "table", label: "Таблица" },
];

/**
 * Stripe-grade analytical container card for DENTE Chart System 2.0.
 * Features compact KPI + delta badge, neutral DenteSegmented period & "График | Таблица" switch,
 * Min/Avg/Max summary strip, legend hover highlighting, formula-safe CSV export, and mobile Touch Scrubber.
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
	chartType,
	onChartTypeChange,
	chartTypeOptions = DEFAULT_CHART_TYPE_OPTIONS,
	smooth,
	onSmoothChange,
	brushPoints,
	selectedRange = null,
	onRangeSelect,
	legend,
	hiddenSeriesKeys,
	hoveredSeriesKey,
	onLegendHover,
	onToggleSeries,
	summaryStats,
	dataTableColumns,
	dataTableRows,
	showDataViewToggle,
	defaultViewMode = "chart",
	csvExport,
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
	const [viewMode, setViewMode] = useState<ChartDisplayViewMode>(defaultViewMode);
	const [localHoveredSeries, setLocalHoveredSeries] = useState<string | null>(null);
	const dragStartRef = useRef<{ index: number; clientX: number; moved: boolean } | null>(null);
	const [dragSelection, setDragSelection] = useState<{ start: number; end: number } | null>(null);

	const effectiveHoveredSeries = hoveredSeriesKey ?? localHoveredSeries;

	const hiddenSet = useMemo(() => {
		if (!hiddenSeriesKeys) return new Set<string>();
		return hiddenSeriesKeys instanceof Set ? hiddenSeriesKeys : new Set(hiddenSeriesKeys);
	}, [hiddenSeriesKeys]);

	const hasDataTable = Boolean(
		dataTableColumns && dataTableColumns.length > 0 && dataTableRows && dataTableRows.length > 0,
	);
	const canToggleDataView = Boolean((showDataViewToggle ?? hasDataTable) && hasDataTable);
	const resolvedCsvColumns = csvExport?.columns ?? dataTableColumns;
	const resolvedCsvRows = csvExport?.rows ?? dataTableRows;
	const canExportCsv = Boolean(
		csvExport &&
			resolvedCsvColumns &&
			resolvedCsvColumns.length > 0 &&
			resolvedCsvRows &&
			resolvedCsvRows.length > 0,
	);

	const handleLegendHoverChange = (key: string | null) => {
		setLocalHoveredSeries(key);
		onLegendHover?.(key);
	};

	const handleCsvDownload = () => {
		if (!canExportCsv || !csvExport || !resolvedCsvColumns || !resolvedCsvRows) return;
		const csv = buildChartCsvContent(resolvedCsvColumns, resolvedCsvRows, { showKopecks });
		triggerChartCsvDownload(csv, csvExport.filename);
	};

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

	const canBrushSelect =
		viewMode === "chart" && Boolean(onRangeSelect && brushPoints && brushPoints.length >= 2);

	const resolveBrushIndexFromClientX = (clientX: number): number => {
		if (!brushPoints || brushPoints.length === 0 || !canvasRef.current) return 0;
		const rect = canvasRef.current.getBoundingClientRect();
		const width = rect.width > 0 ? rect.width : canvasRef.current.clientWidth || 600;
		const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / width));
		return Math.min(brushPoints.length - 1, Math.floor(ratio * brushPoints.length));
	};

	const handleBrushMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
		if (!canBrushSelect || e.button !== 0) return;
		const startIdx = resolveBrushIndexFromClientX(e.clientX);
		dragStartRef.current = { index: startIdx, clientX: e.clientX, moved: false };
		setDragSelection({ start: startIdx, end: startIdx });
	};

	const handleBrushMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
		const active = dragStartRef.current;
		if (!active || !canBrushSelect) return;
		const nextIdx = resolveBrushIndexFromClientX(e.clientX);
		if (Math.abs(e.clientX - active.clientX) >= 4 || nextIdx !== active.index) {
			active.moved = true;
		}
		setDragSelection({ start: active.index, end: nextIdx });
	};

	const commitBrushSelection = (e: React.MouseEvent<HTMLDivElement>) => {
		const active = dragStartRef.current;
		dragStartRef.current = null;
		if (!active || !canBrushSelect || !brushPoints || !onRangeSelect || !canvasRef.current) {
			setDragSelection(null);
			return;
		}
		const rect = canvasRef.current.getBoundingClientRect();
		const width = rect.width > 0 ? rect.width : canvasRef.current.clientWidth || 600;
		const nextRange = resolveChartBrushSelectionFromDrag({
			brushPoints,
			startClientX: active.clientX,
			currentClientX: e.clientX,
			rectLeft: rect.left,
			rectWidth: width,
			didMove: active.moved,
		});
		setDragSelection(null);
		if (nextRange) {
			onRangeSelect(nextRange);
		}
	};

	const cancelBrushSelection = () => {
		dragStartRef.current = null;
		setDragSelection(null);
	};

	const brushOverlayStyle = useMemo(() => {
		if (!brushPoints || brushPoints.length === 0) return null;
		const total = brushPoints.length;
		if (dragSelection) {
			const lo = Math.min(dragSelection.start, dragSelection.end);
			const hi = Math.max(dragSelection.start, dragSelection.end);
			const leftPct = (lo / total) * 100;
			const widthPct = Math.max(((hi - lo + 1) / total) * 100, 4);
			return { left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` };
		}
		if (selectedRange) {
			const startIdx = brushPoints.findIndex((p) => p.date >= selectedRange.fromDate);
			let endIdx = -1;
			for (let i = brushPoints.length - 1; i >= 0; i -= 1) {
				const pt = brushPoints[i];
				if (pt && pt.date <= selectedRange.toDate) {
					endIdx = i;
					break;
				}
			}
			if (startIdx !== -1 && endIdx !== -1 && endIdx >= startIdx) {
				const leftPct = (startIdx / total) * 100;
				const widthPct = Math.max(((endIdx - startIdx + 1) / total) * 100, 4);
				return { left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` };
			}
		}
		return null;
	}, [dragSelection, selectedRange, brushPoints]);

	const isPositiveDelta = delta ? (delta.invertPolarity ? delta.valuePct <= 0 : delta.valuePct >= 0) : true;
	const deltaSignPrefix = delta && delta.valuePct > 0 ? "+" : "";

	const isEmptyView = isEmpty;
	const hasTypeControl = !isEmptyView && viewMode === "chart" && chartType !== undefined && onChartTypeChange !== undefined;
	const hasSmoothControl =
		!isEmptyView &&
		viewMode === "chart" &&
		smooth !== undefined &&
		onSmoothChange !== undefined &&
		(chartType === undefined || chartType !== "bar");
	const showToggleControl = !isEmptyView && canToggleDataView;
	const showCsvControl = !isEmptyView && canExportCsv;
	const headerControls =
		headerRightSlot ||
		hasTypeControl ||
		hasSmoothControl ||
		showToggleControl ||
		showCsvControl ||
		(period !== undefined && onPeriodChange) ||
		(selectedRange && onRangeSelect) ? (
			<div className="flex flex-row flex-wrap items-center justify-start sm:justify-end gap-1 sm:gap-2 max-w-full min-w-0">
				{selectedRange && onRangeSelect ? (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onRangeSelect(null)}
						leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
						data-testid="dente-chart-reset-range"
					>
						<span>Сбросить период</span>
					</DenteButton>
				) : null}
				{showToggleControl ? (
					<DenteSegmented
						size="sm"
						ariaLabel={`Режим отображения: ${title}`}
						options={DATA_VIEW_OPTIONS}
						value={viewMode}
						onChange={setViewMode}
					/>
				) : null}
				{hasTypeControl ? (
					<DenteSegmented
						size="sm"
						ariaLabel={`Вид графика: ${title}`}
						options={chartTypeOptions}
						value={chartType}
						onChange={onChartTypeChange}
						className="max-md:[&_[role='tab']]:min-w-[44px] max-md:[&_[role='tab']]:min-h-[44px]"
					/>
				) : null}
				{hasSmoothControl ? (
					<DenteButton
						variant="secondary"
						size="sm"
						role="switch"
						aria-checked={smooth}
						onClick={() => onSmoothChange(!smooth)}
						leftIcon={
							<span
								aria-hidden="true"
								className={`inline-flex items-center w-7 h-4 rounded-full p-0.5 transition-colors shrink-0 ${
									smooth ? "bg-[var(--primary)] justify-end" : "bg-[var(--line)] justify-start"
								}`}
							>
								<span className="w-3 h-3 rounded-full bg-[var(--paper-strong)] shadow-xs" />
							</span>
						}
						className={`hidden sm:inline-flex gap-2 ${
							smooth
								? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold"
								: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
					>
						<span>Сгладить</span>
					</DenteButton>
				) : null}
				{showCsvControl ? (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleCsvDownload}
						data-testid="dente-chart-export-csv"
						title="Скачать данные графика в CSV"
						aria-label={`Скачать данные графика «${title}» в CSV`}
						leftIcon={<Download className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>CSV</span>
					</DenteButton>
				) : null}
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
		!isEmptyView &&
		(displayKopecks !== undefined ||
			displayFormatted !== undefined ||
			delta !== undefined ||
			Boolean(legend && legend.length > 0));

	return (
		<DenteCard className={`max-w-full overflow-hidden min-w-0 max-sm:!p-3 ${className}`}>
			<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-2 mb-1.5 sm:mb-3 min-w-0">
				<div className="min-w-0 flex-1">
					<h2 className="m-0 text-sm sm:text-base font-semibold leading-snug text-[var(--ink)] break-words">
						{title}
					</h2>
					{activeScrubPoint || selectedRange || (!isEmptyView && subtitle) ? (
						<p
							className={[
								"m-0 mt-0.5 text-xs leading-relaxed text-[var(--ink-muted)] break-words",
								!activeScrubPoint && !selectedRange ? "hidden sm:block" : "",
							]
								.filter(Boolean)
								.join(" ")}
						>
							{activeScrubPoint
								? `Выбрано: ${activeScrubPoint.label}`
								: selectedRange
									? `Выбран интервал: ${selectedRange.fromDate} — ${selectedRange.toDate}`
									: subtitle}
						</p>
					) : null}
				</div>
				{headerControls ? (
					<div className="shrink-0 max-w-full min-w-0">{headerControls}</div>
				) : null}
			</div>

			{showKpiRow ? (
				<div className="flex flex-wrap items-baseline justify-between gap-1.5 sm:gap-2 pb-1.5 mb-1.5 sm:pb-3 sm:mb-3 border-b border-[var(--line)] min-w-0">
					<div className="flex flex-wrap items-baseline gap-2.5 min-w-0">
						{displayFormatted !== undefined ? (
							<span
								data-testid="dente-chart-kpi"
								className="dente-chart-kpi text-2xl leading-[30px] font-semibold tracking-[-0.02em] font-sans tabular-nums text-[var(--ink)]"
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
									className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-xs font-sans tabular-nums font-medium"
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
						<div
							className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full"
							onMouseLeave={() => handleLegendHoverChange(null)}
						>
							{legend.map((item) => {
								const isHidden = hiddenSet.has(item.key);
								const isDimmedByLegend =
									effectiveHoveredSeries !== null &&
									effectiveHoveredSeries !== undefined &&
									effectiveHoveredSeries !== item.key;

								if (onToggleSeries) {
									return (
										<button
											key={item.key}
											type="button"
											aria-pressed={!isHidden}
											onMouseEnter={() => handleLegendHoverChange(item.key)}
											onFocus={() => handleLegendHoverChange(item.key)}
											onBlur={() => handleLegendHoverChange(null)}
											onClick={() => onToggleSeries(item.key)}
											className={[
												"dente-ui-control appearance-none inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-[var(--line)] bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] text-xs font-medium text-[var(--ink-2)] cursor-pointer transition-opacity max-md:min-h-[44px] max-md:h-11",
												isHidden
													? "opacity-45 line-through"
													: isDimmedByLegend
														? "opacity-50"
														: "opacity-100",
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
										onMouseEnter={() => handleLegendHoverChange(item.key)}
										className={[
											"inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--paper-soft)]/70 border border-[var(--line)] text-xs font-medium text-[var(--ink-2)] transition-opacity",
											isDimmedByLegend ? "opacity-50" : "opacity-100",
										].join(" ")}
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

			{!loading && !isEmpty && summaryStats && summaryStats.length > 0 ? (
				<DenteChartSummaryStrip stats={summaryStats} showKopecks={showKopecks} />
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
					variant="plain"
					compact={heightDesktopPx <= 180}
					icon={<BarChart3 className="w-10 h-10" strokeWidth={1.75} />}
					title={emptyState?.title ?? "Недостаточно данных для графика"}
					description={
						emptyState?.description ??
						"График появится после накопления показателей за выбранный период."
					}
					actionLabel={emptyState?.actionLabel}
					onAction={emptyState?.onAction}
				/>
			) : viewMode === "table" && hasDataTable && dataTableColumns && dataTableRows ? (
				<DenteChartDataTable
					columns={dataTableColumns}
					rows={dataTableRows}
					showKopecks={showKopecks}
					caption={title}
				/>
			) : (
				<div
					ref={canvasRef}
					data-testid="dente-chart-canvas"
					onMouseDown={canBrushSelect ? handleBrushMouseDown : undefined}
					onMouseMove={canBrushSelect ? handleBrushMouseMove : undefined}
					onMouseUp={canBrushSelect ? commitBrushSelection : undefined}
					onMouseLeave={canBrushSelect ? cancelBrushSelection : undefined}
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
					className={[
						"relative w-full min-w-0 max-w-full overflow-hidden",
						canBrushSelect ? "select-none cursor-crosshair" : "",
					]
						.filter(Boolean)
						.join(" ")}
				>
					{brushOverlayStyle ? (
						<div
							data-testid="dente-chart-brush-overlay"
							aria-hidden="true"
							style={brushOverlayStyle}
							className={
								dragSelection
									? "pointer-events-none absolute top-2 bottom-7 z-10 rounded-md bg-[var(--teal-surface)] border-x border-[var(--primary)]/50"
									: "pointer-events-none absolute top-0 h-[3px] z-10 rounded-full bg-[var(--primary)]/85"
							}
						/>
					) : null}
					{children}
				</div>
			)}
		</DenteCard>
	);
};
