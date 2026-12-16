/**
 * apps/web/src/components/analytics/ExecutiveFinancialSummary.tsx
 *
 * Сводный финансовый пульт руководителя клиники (SSOT, F9-B).
 * Интегрирует <DenteChartCard> + ленивый <DenteAreaChart> («Выручка vs Прошлый период»)
 * и <DenteProportionBar> по способам оплаты без дублей селекторов и фейков вне демо-режима.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	Banknote,
	FileText,
	Receipt,
	RefreshCw,
	TrendingUp,
	Wallet,
} from "lucide-react";
import { z } from "zod";
import { rublesToKopecks } from "@dental/shared";
import { parseJsonEnvelope } from "../../lib/apiResponseHandler";
import { useIsMobile } from "../../hooks/useIsMobile";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteCard, DenteMoney, DenteSegmented, DenteSelect } from "../ui";
import { DenteVirtualTable } from "../ui/DenteVirtualTable";
import { ANALYTICS_PERIOD_OPTIONS, PAYMENT_METHOD_LABELS } from "./analyticsCatalogData";
import {
	DenteAreaChart,
	DenteBarChart,
	DenteChartCard,
	DenteProportionBar,
	type ChartBrushPoint,
	type ChartDataRow,
	type ChartDateRange,
	type ChartDeltaBadge,
	type ChartScrubPoint,
	type ChartVisualizationType,
	type ProportionSegment,
} from "../ui/charts";

export interface PaymentBreakdownItem {
	readonly method: "cash" | "card" | "sbp" | "deposit";
	readonly label: string;
	readonly amountRub?: number | undefined;
	readonly amountKopecks: number;
	readonly percent: number;
	readonly count: number;
}

export interface FinancialTimeseriesPoint {
	readonly bucketKey: string;
	readonly label: string;
	readonly revenueKopecks: number;
	readonly cashInflowKopecks?: number | undefined;
	readonly depositRealizedKopecks?: number | undefined;
	readonly expensesKopecks?: number | undefined;
	readonly netProfitKopecks?: number | undefined;
	readonly previousPeriodKopecks: number;
	readonly paymentsCount?: number | undefined;
}

export interface FinancialSummaryData {
	readonly totalRevenueRub?: number | undefined;
	readonly totalRevenueKopecks: number;
	readonly cashInflowRub?: number | undefined;
	readonly cashInflowKopecks?: number | undefined;
	readonly depositRealizedRub?: number | undefined;
	readonly depositRealizedKopecks?: number | undefined;
	readonly invoicesCount: number;
	readonly totalInvoicedRub?: number | undefined;
	readonly totalInvoicedKopecks: number;
	readonly averageCheckRub?: number | undefined;
	readonly averageCheckKopecks: number;
	readonly paymentBreakdown: {
		readonly cash: PaymentBreakdownItem;
		readonly card: PaymentBreakdownItem;
		readonly sbp: PaymentBreakdownItem;
		readonly deposit: PaymentBreakdownItem;
	};
	readonly granularity?: "day" | "week" | "month" | undefined;
	readonly timeseries?: readonly FinancialTimeseriesPoint[] | undefined;
	readonly isEmpty: boolean;
}

export interface ExecutiveFinancialSummaryProps {
	readonly period?: string | undefined;
	readonly onPeriodChange?: ((period: string) => void) | undefined;
	readonly onPrint?: (() => void) | undefined;
	readonly hidePeriodSelector?: boolean | undefined;
}

const paymentBreakdownItemSchema = z.object({
	method: z.enum(["cash", "card", "sbp", "deposit"]),
	label: z.string(),
	amountRub: z.number().optional(),
	amountKopecks: z.number(),
	percent: z.number(),
	count: z.number(),
});

const financialTimeseriesPointSchema = z.object({
	bucketKey: z.string(),
	label: z.string(),
	revenueKopecks: z.number(),
	cashInflowKopecks: z.number().optional(),
	depositRealizedKopecks: z.number().optional(),
	expensesKopecks: z.number().optional(),
	netProfitKopecks: z.number().optional(),
	previousPeriodKopecks: z.number(),
	paymentsCount: z.number().optional(),
});

const financialSummarySchema = z.object({
	totalRevenueRub: z.number().optional(),
	totalRevenueKopecks: z.number(),
	cashInflowRub: z.number().optional(),
	cashInflowKopecks: z.number().optional(),
	depositRealizedRub: z.number().optional(),
	depositRealizedKopecks: z.number().optional(),
	invoicesCount: z.number(),
	totalInvoicedRub: z.number().optional(),
	totalInvoicedKopecks: z.number(),
	averageCheckRub: z.number().optional(),
	averageCheckKopecks: z.number(),
	paymentBreakdown: z.object({
		cash: paymentBreakdownItemSchema,
		card: paymentBreakdownItemSchema,
		sbp: paymentBreakdownItemSchema,
		deposit: paymentBreakdownItemSchema,
	}),
	granularity: z.enum(["day", "week", "month"]).optional(),
	timeseries: z.array(financialTimeseriesPointSchema).optional(),
	isEmpty: z.boolean(),
});

function resolveKopecks(kopecks?: number, rubFallback?: number): number {
	// [S31 P3-1] Ноль — валидное значение (касса не работала): фоллбэк на рубли старого контракта только при отсутствии копеек
	if (typeof kopecks === "number" && !Number.isNaN(kopecks)) {
		return Math.round(kopecks);
	}
	if (typeof rubFallback === "number" && !Number.isNaN(rubFallback)) {
		return rublesToKopecks(rubFallback);
	}
	return 0;
}

export const createEmptySummary = (): FinancialSummaryData => ({
	totalRevenueKopecks: 0,
	invoicesCount: 0,
	totalInvoicedKopecks: 0,
	averageCheckKopecks: 0,
	paymentBreakdown: {
		cash: { method: "cash", label: PAYMENT_METHOD_LABELS.cash, amountKopecks: 0, percent: 0, count: 0 },
		card: { method: "card", label: PAYMENT_METHOD_LABELS.card, amountKopecks: 0, percent: 0, count: 0 },
		sbp: { method: "sbp", label: PAYMENT_METHOD_LABELS.sbp, amountKopecks: 0, percent: 0, count: 0 },
		deposit: { method: "deposit", label: PAYMENT_METHOD_LABELS.deposit, amountKopecks: 0, percent: 0, count: 0 },
	},
	timeseries: [],
	isEmpty: true,
});

export interface ExecutiveFinancialChartModel {
	readonly chartRows: readonly ChartDataRow[];
	readonly scrubPoints: readonly ChartScrubPoint[];
	readonly brushPoints: readonly ChartBrushPoint[];
	readonly filteredSeries: readonly FinancialTimeseriesPoint[];
	readonly filteredRevenueKopecks: number;
	readonly delta: ChartDeltaBadge | null;
	readonly hasSeriesData: boolean;
	readonly paymentSegments: readonly ProportionSegment[];
	readonly totalRevenueKopecks: number;
}

export function filterTimeseriesByBrushRange(
	series: readonly FinancialTimeseriesPoint[],
	range: ChartDateRange | null | undefined,
): readonly FinancialTimeseriesPoint[] {
	if (!range || series.length === 0) return series;
	const startIdx = series.findIndex((pt) => (pt.bucketKey || pt.label) === range.fromDate);
	const endIdx = series.findIndex((pt) => (pt.bucketKey || pt.label) === range.toDate);
	if (startIdx >= 0 && endIdx >= 0) {
		const lo = Math.min(startIdx, endIdx);
		const hi = Math.max(startIdx, endIdx);
		return series.slice(lo, hi + 1);
	}
	return series.filter((pt) => {
		const key = pt.bucketKey || pt.label;
		return key >= range.fromDate && key <= range.toDate;
	});
}

/**
 * Pure chart model builder for ExecutiveFinancialSummary (strictly in BIGINT/integer kopecks).
 */
export function buildExecutiveFinancialChartModel(
	data: FinancialSummaryData | null,
	selectedRange?: ChartDateRange | null | undefined,
): ExecutiveFinancialChartModel {
	const totalRevenueKopecks = resolveKopecks(data?.totalRevenueKopecks, data?.totalRevenueRub);
	const rawSeries = data?.timeseries ?? [];
	const filteredSeries = filterTimeseriesByBrushRange(rawSeries, selectedRange);

	const chartRows: ChartDataRow[] = rawSeries.map((pt) => ({
		label: pt.label,
		bucketKey: pt.bucketKey,
		revenueKopecks: Math.round(pt.revenueKopecks),
		previousPeriodKopecks: Math.round(pt.previousPeriodKopecks),
	}));

	const scrubPoints: ChartScrubPoint[] = rawSeries.map((pt) => ({
		label: pt.label,
		valueKopecks: Math.round(pt.revenueKopecks),
	}));

	const brushPoints: ChartBrushPoint[] = rawSeries.map((pt) => ({
		date: pt.bucketKey || pt.label,
		label: pt.label,
	}));

	const hasSeriesData =
		rawSeries.length > 0 &&
		rawSeries.some((pt) => pt.revenueKopecks !== 0 || pt.previousPeriodKopecks !== 0);

	const activeSeries = selectedRange ? filteredSeries : rawSeries;
	const currSum = activeSeries.reduce((sum, pt) => sum + Math.round(pt.revenueKopecks), 0);
	const prevSum = activeSeries.reduce((sum, pt) => sum + Math.round(pt.previousPeriodKopecks), 0);
	const filteredRevenueKopecks = selectedRange ? currSum : totalRevenueKopecks;
	const delta: ChartDeltaBadge | null =
		hasSeriesData && prevSum > 0
			? {
					valuePct: Number((((currSum - prevSum) / prevSum) * 100).toFixed(1)),
					comparisonLabel: "к прошлому периоду",
				}
			: null;

	const pb = data?.paymentBreakdown;
	const paymentSegments: ProportionSegment[] = [
		{
			key: "cash",
			label: PAYMENT_METHOD_LABELS.cash,
			amountKopecks: resolveKopecks(pb?.cash.amountKopecks, pb?.cash.amountRub),
			count: pb?.cash.count ?? 0,
			colorVar: "var(--chart-series-1)",
		},
		{
			key: "card",
			label: PAYMENT_METHOD_LABELS.card,
			amountKopecks: resolveKopecks(pb?.card.amountKopecks, pb?.card.amountRub),
			count: pb?.card.count ?? 0,
			colorVar: "var(--chart-series-2)",
		},
		{
			key: "sbp",
			label: PAYMENT_METHOD_LABELS.sbp,
			amountKopecks: resolveKopecks(pb?.sbp.amountKopecks, pb?.sbp.amountRub),
			count: pb?.sbp.count ?? 0,
			colorVar: "var(--chart-series-3)",
		},
		{
			key: "deposit",
			label: PAYMENT_METHOD_LABELS.deposit,
			amountKopecks: resolveKopecks(pb?.deposit.amountKopecks, pb?.deposit.amountRub),
			count: pb?.deposit.count ?? 0,
			colorVar: "var(--chart-series-4)",
		},
	];

	return {
		chartRows,
		scrubPoints,
		brushPoints,
		filteredSeries,
		filteredRevenueKopecks,
		delta,
		hasSeriesData,
		paymentSegments,
		totalRevenueKopecks,
	};
}

// [S31 P2-3] Периоды пульта руководителя — подмножество единого SSOT-словаря ANALYTICS_PERIOD_OPTIONS (без дублей лейблов)
const EXECUTIVE_PERIOD_KEYS = ["day", "week", "month", "quarter", "year"] as const;

const PERIOD_LABELS: Readonly<Record<string, string>> = Object.freeze(
	Object.fromEntries(
		ANALYTICS_PERIOD_OPTIONS
			.filter((p) => (EXECUTIVE_PERIOD_KEYS as readonly string[]).includes(p.key))
			.map((p) => [p.key, p.label]),
	),
);

const PERIOD_OPTIONS = EXECUTIVE_PERIOD_KEYS.map((key) => ({
	value: key,
	label: PERIOD_LABELS[key] ?? key,
}));

const CHART_LEGEND = [
	{ key: "revenueKopecks", label: "Текущий период", colorVar: "var(--chart-series-1)" },
	{ key: "previousPeriodKopecks", label: "Прошлый период", colorVar: "var(--chart-series-2)" },
] as const;

export const ExecutiveFinancialSummary: React.FC<ExecutiveFinancialSummaryProps> = ({
	period = "month",
	onPeriodChange,
	onPrint,
	hidePeriodSelector = false,
}) => {
	const [activePeriod, setActivePeriod] = useState<string>(period);
	const [loading, setLoading] = useState<boolean>(true);
	const [summary, setSummary] = useState<FinancialSummaryData | null>(null);
	const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(() => new Set());
	const [selectedMethod, setSelectedMethod] = useState<string | null>(null);
	const [chartType, setChartType] = useState<ChartVisualizationType>("area");
	const [smoothChart, setSmoothChart] = useState<boolean>(false);
	const isMobile = useIsMobile();
	const [selectedRange, setSelectedRange] = useState<ChartDateRange | null>(null);

	useEffect(() => {
		setActivePeriod(period);
		setSelectedRange(null);
	}, [period]);

	const handlePeriodSelect = useCallback(
		(p: string) => {
			setActivePeriod(p);
			setSelectedRange(null);
			if (onPeriodChange) onPeriodChange(p);
		},
		[onPeriodChange],
	);

	const handleToggleSeries = useCallback((key: string) => {
		setHiddenSeries((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	}, []);

	const fetchSummary = useCallback(async (p: string) => {
		setLoading(true);
		try {
			const res = await fetch(`/api/v1/manager/reports/financial?period=${encodeURIComponent(p)}`, {
				headers: denteClinicalReadHeaders(),
			});
			if (res.ok) {
				const parsed = await parseJsonEnvelope(
					res,
					financialSummarySchema,
					"Ошибка чтения финансовой сводки",
				);
				setSummary(parsed);
				setLoading(false);
				return;
			}
			clientLogger.warn(
				"Failed to fetch executive financial summary",
				{ status: res.status, period: p },
				{ module: "ExecutiveFinancialSummary" },
			);
			showToast("Не удалось загрузить финансовую сводку", "warning");
		} catch (err: unknown) {
			clientLogger.warn(
				"Failed to fetch summary, fallback to empty state",
				err,
				{ module: "ExecutiveFinancialSummary" },
			);
			showToast("Не удалось загрузить финансовую сводку", "warning");
		}

		// [S31 P1-4] Честный пустой пульт в любом режиме — никаких выдуманных 1,245 млн ₽ при сбое API
		setSummary(createEmptySummary());
		setLoading(false);
	}, []);

	useEffect(() => {
		void fetchSummary(activePeriod);
	}, [activePeriod, fetchSummary]);

	const data = summary;
	const chartModel = useMemo(
		() => buildExecutiveFinancialChartModel(data, selectedRange),
		[data, selectedRange],
	);

	return (
		<div className="space-y-2.5 sm:space-y-5 max-md:pb-24" data-testid="executive-financial-summary">
			{!hidePeriodSelector && (
				<div className="flex items-center justify-between gap-1.5 sm:gap-2 max-w-full">
					<div className="hidden sm:block">
						<DenteSegmented
							options={[...PERIOD_OPTIONS]}
							value={activePeriod}
							onChange={handlePeriodSelect}
							size="sm"
							ariaLabel="Период финансовой сводки"
						/>
					</div>
					<div className="sm:hidden flex-1 min-w-[140px]">
						<DenteSelect
							ariaLabel="Период финансовой сводки"
							value={activePeriod}
							onChange={(val) => {
								const matched = PERIOD_OPTIONS.find((p) => p.value === val);
								if (matched) handlePeriodSelect(matched.value);
							}}
							options={PERIOD_OPTIONS.map((p) => ({ value: p.value, label: p.label }))}
						/>
					</div>

					<div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => void fetchSummary(activePeriod)}
							clinicalAutonomy
							leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />}
							title="Обновить данные"
							aria-label="Обновить данные"
						/>

						{onPrint ? (
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={onPrint}
								clinicalAutonomy
								leftIcon={<Receipt className="w-3.5 h-3.5" />}
							>
								<span>Распечатать сводку</span>
							</DenteButton>
						) : null}
					</div>
				</div>
			)}

			<div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-4">
				<DenteCard padding="sm">
					<div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)] mb-0.5 sm:mb-1">
						<span>Выручка кассы</span>
						<Banknote className="w-4 h-4 text-[var(--primary)] shrink-0" />
					</div>
					<div className="text-lg sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
						{loading ? (
							"..."
						) : (
							<DenteMoney
								kopecks={chartModel.filteredRevenueKopecks}
								size="hero"
								align="left"
							/>
						)}
					</div>
					<div className="hidden sm:block text-xs text-[var(--ink-muted)] mt-0.5 sm:mt-1">
						{selectedRange
							? `Интервал: ${selectedRange.fromDate} — ${selectedRange.toDate}`
							: `За ${PERIOD_LABELS[activePeriod]?.toLowerCase() || "период"}`}
					</div>
				</DenteCard>

				<DenteCard padding="sm">
					<div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)] mb-0.5 sm:mb-1">
						<span>Оформлено нарядов</span>
						<FileText className="w-4 h-4 text-[var(--primary)] shrink-0" />
					</div>
					<div className="text-lg sm:text-3xl font-bold text-[var(--ink)] tracking-tight font-mono tabular-nums">
						{loading ? "..." : (data?.invoicesCount || 0).toLocaleString("ru-RU")}
					</div>
					<div className="hidden sm:flex text-xs text-[var(--ink-muted)] mt-0.5 sm:mt-1 items-center gap-1 flex-wrap">
						<span>На сумму</span>
						<DenteMoney
							kopecks={resolveKopecks(data?.totalInvoicedKopecks, data?.totalInvoicedRub)}
							size="xs"
							align="left"
						/>
					</div>
				</DenteCard>

				<div className="col-span-2 sm:col-span-1">
					<DenteCard padding="sm">
						<div className="flex sm:block items-center justify-between gap-2">
							<div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)] sm:mb-1 gap-1.5">
								<span>Средний чек</span>
								<TrendingUp className="w-4 h-4 text-[var(--primary)] shrink-0" />
							</div>
							<div className="text-base sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
								{loading ? (
									"..."
								) : (
									<DenteMoney
										kopecks={resolveKopecks(data?.averageCheckKopecks, data?.averageCheckRub)}
										size={isMobile ? "md" : "hero"}
										align="left"
									/>
								)}
							</div>
						</div>
						<div className="hidden sm:block text-xs text-[var(--ink-muted)] mt-1">
							Выручка на один завершённый наряд
						</div>
					</DenteCard>
				</div>
			</div>

			<DenteChartCard
				title="Динамика выручки"
				subtitle={`Текущий период (${PERIOD_LABELS[activePeriod]?.toLowerCase() || "месяц"}) против прошлого периода`}
				primaryMetricKopecks={chartModel.filteredRevenueKopecks}
				delta={chartModel.delta}
				chartType={chartType}
				onChartTypeChange={setChartType}
				smooth={smoothChart}
				onSmoothChange={setSmoothChart}
				brushPoints={chartModel.brushPoints}
				selectedRange={selectedRange}
				onRangeSelect={setSelectedRange}
				legend={CHART_LEGEND}
				hiddenSeriesKeys={hiddenSeries}
				onToggleSeries={handleToggleSeries}
				scrubPoints={chartModel.scrubPoints}
				loading={loading}
				isEmpty={!loading && !chartModel.hasSeriesData}
				emptyState={{
					title: "Нет движений по кассе за выбранный период",
					description: "График сравнения с прошлым периодом появится после проведения оплат или возвратов.",
				}}
				heightDesktopPx={250}
				heightMobilePx={170}
			>
				{chartType === "bar" ? (
					<DenteBarChart
						data={chartModel.chartRows}
						xKey="label"
						valueMode="kopecks"
						hiddenKeys={hiddenSeries}
						height={isMobile ? 168 : 240}
						series={[
							{
								dataKey: "revenueKopecks",
								label: "Текущий период",
								color: "var(--chart-series-1)",
								hatchPattern: "diagonal",
							},
							{
								dataKey: "previousPeriodKopecks",
								label: "Прошлый период",
								color: "var(--chart-series-2)",
								hatchPattern: "dots",
							},
						]}
					/>
				) : (
					<DenteAreaChart
						data={chartModel.chartRows}
						xKey="label"
						valueMode="kopecks"
						variant={chartType}
						smooth={smoothChart}
						hiddenKeys={hiddenSeries}
						height={isMobile ? 168 : 240}
						series={[
							{ dataKey: "revenueKopecks", label: "Текущий период", color: "var(--chart-series-1)" },
							{
								dataKey: "previousPeriodKopecks",
								label: "Прошлый период",
								color: "var(--chart-series-2)",
								dashed: true,
							},
						]}
					/>
				)}
			</DenteChartCard>

			{selectedRange && chartModel.filteredSeries.length > 0 ? (
				<DenteCard padding="md" data-testid="financial-summary-range-table">
					<div className="flex flex-wrap items-center justify-between gap-2 mb-3">
						<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
							Выборка за интервал {selectedRange.fromDate} — {selectedRange.toDate}
						</h3>
						<span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
							{chartModel.filteredSeries.length} периодов
						</span>
					</div>
					<DenteVirtualTable
						ariaLabel="Выборка динамики выручки за выбранный интервал"
						rows={chartModel.filteredSeries}
						getRowKey={(pt) => pt.bucketKey || pt.label}
						containerHeightPx={260}
						columns={[
							{
								key: "label",
								header: "Дата и период",
								render: (pt) => <span className="text-[var(--ink)]">{pt.label}</span>,
							},
							{
								key: "revenue",
								header: "Выручка",
								align: "right",
								render: (pt) => <DenteMoney kopecks={Math.round(pt.revenueKopecks)} size="xs" />,
							},
							{
								key: "prev",
								header: "Прошлый период",
								align: "right",
								render: (pt) => (
									<DenteMoney
										kopecks={Math.round(pt.previousPeriodKopecks)}
										size="xs"
										emphasize="muted"
									/>
								),
							},
							{
								key: "count",
								header: "Операций",
								align: "right",
								render: (pt) => (
									<span className="font-mono tabular-nums text-[var(--ink-2)]">
										{pt.paymentsCount ?? 0}
									</span>
								),
							},
						]}
						renderMobileCard={(pt) => (
							<div className="flex items-center justify-between gap-3 py-1">
								<div className="min-w-0">
									<div className="text-sm font-medium text-[var(--ink)]">{pt.label}</div>
									<div className="text-xs text-[var(--ink-muted)]">
										Операций: {pt.paymentsCount ?? 0}
									</div>
								</div>
								<div className="text-right shrink-0">
									<DenteMoney kopecks={Math.round(pt.revenueKopecks)} size="sm" />
									<div>
										<DenteMoney
											kopecks={Math.round(pt.previousPeriodKopecks)}
											size="xs"
											emphasize="muted"
										/>
									</div>
								</div>
							</div>
						)}
					/>
				</DenteCard>
			) : null}

			<DenteCard padding="md">
				<div className="flex flex-wrap items-center justify-between gap-2 mb-4">
					<h3 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2 m-0">
						<Wallet className="w-4 h-4 text-[var(--primary)]" />
						<span>Разбивка оплат по способам расчёта</span>
					</h3>
					<div className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1">
						<span>Итого:</span>
						<DenteMoney
							kopecks={chartModel.totalRevenueKopecks}
							size="xs"
						/>
					</div>
				</div>

				<DenteProportionBar
					segments={chartModel.paymentSegments}
					activeKey={selectedMethod}
					onSelectSegment={(seg) => setSelectedMethod(seg?.key ?? null)}
					ariaLabel="Распределение оплат по способам расчёта"
				/>

				<div className="mt-3 pt-2.5 border-t border-[var(--line)] flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ink-muted)]">
					<span>Чеков (нал.): <strong className="font-mono tabular-nums text-[var(--ink)]">{data?.paymentBreakdown.cash.count ?? 0}</strong></span>
					<span>Операций (карты): <strong className="font-mono tabular-nums text-[var(--ink)]">{data?.paymentBreakdown.card.count ?? 0}</strong></span>
					<span>Транзакций (СБП): <strong className="font-mono tabular-nums text-[var(--ink)]">{data?.paymentBreakdown.sbp.count ?? 0}</strong></span>
					<span>Списаний (авансы): <strong className="font-mono tabular-nums text-[var(--ink)]">{data?.paymentBreakdown.deposit.count ?? 0}</strong></span>
				</div>
			</DenteCard>
		</div>
	);
};
