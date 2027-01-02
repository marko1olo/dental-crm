/**
 * apps/web/src/components/analytics/ExecutiveFinancialSummary.tsx
 *
 * Сводный финансовый пульт руководителя клиники (SSOT, F9-B).
 * Интегрирует <DenteChartCard> + ленивый <DenteAreaChart> («Выручка vs Прошлый период»)
 * и <DenteProportionBar> по способам оплаты без дублей селекторов и фейков вне демо-режима.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	AlertCircle,
	Banknote,
	FileText,
	Receipt,
	RefreshCw,
	TrendingUp,
	Wallet,
} from "lucide-react";
import { z } from "zod";
import { calculateKopecksSharePercent, rublesToKopecks } from "@dental/shared";
import { parseJsonEnvelope } from "../../lib/apiResponseHandler";
import { useIsMobile } from "../../hooks/useIsMobile";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { useAppStore } from "../../store/appStore";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { useSettingsStore } from "../../store/settingsStore";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { boundedReportsAllTimeRange, yesterdayRange } from "./periodMapping";
import { ExecutiveDailyRisksStrip } from "./ExecutiveDailyRisksStrip";
import { type FraudAuditAlert } from "../../services/analyticsApi";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteCard, DenteEmptyState, DenteMoney, DenteSegmented, DenteSelect, DenteStatTile } from "../ui";
import { DenteVirtualTable } from "../ui/DenteVirtualTable";
import {
	buildChartSummaryStats,
	DenteAreaChart,
	DenteBarChart,
	DenteChartCard,
	DenteDonutChart,
	formatChartKopecks,
	type ChartBrushPoint,
	type ChartDataRow,
	type ChartDateRange,
	type ChartDeltaBadge,
	type ChartScrubPoint,
	type ChartVisualizationType,
	type DenteChartTableColumn,
	type DenteDonutDatum,
	type DenteSparklinePoint,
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
	readonly workspaceRole?: string | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly onOpenFraudAudit?: (() => void) | undefined;
	readonly initialDailyRiskAlerts?: readonly FraudAuditAlert[] | undefined;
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
	if (typeof kopecks === "number" && !Number.isNaN(kopecks) && kopecks !== 0) {
		return Math.round(kopecks);
	}
	if (typeof rubFallback === "number" && !Number.isNaN(rubFallback)) {
		return rublesToKopecks(rubFallback);
	}
	return Math.round(kopecks ?? 0);
}

export const createEmptySummary = (): FinancialSummaryData => ({
	totalRevenueKopecks: 0,
	invoicesCount: 0,
	totalInvoicedKopecks: 0,
	averageCheckKopecks: 0,
	paymentBreakdown: {
		cash: { method: "cash", label: "Наличные", amountKopecks: 0, percent: 0, count: 0 },
		card: { method: "card", label: "Банковские карты", amountKopecks: 0, percent: 0, count: 0 },
		sbp: { method: "sbp", label: "Оплата по СБП", amountKopecks: 0, percent: 0, count: 0 },
		deposit: { method: "deposit", label: "Авансы и депозиты", amountKopecks: 0, percent: 0, count: 0 },
	},
	timeseries: [],
	isEmpty: true,
});

function buildDemoFinancialSummary(): FinancialSummaryData {
	return {
		totalRevenueKopecks: 124_500_000,
		cashInflowKopecks: 112_000_000,
		depositRealizedKopecks: 12_500_000,
		invoicesCount: 84,
		totalInvoicedKopecks: 132_000_000,
		averageCheckKopecks: 1_482_143,
		paymentBreakdown: {
			cash: { method: "cash", label: "Наличные", amountKopecks: 26_145_000, percent: 21, count: 22 },
			card: { method: "card", label: "Банковские карты", amountKopecks: 57_270_000, percent: 46, count: 38 },
			sbp: { method: "sbp", label: "Оплата по СБП", amountKopecks: 28_585_000, percent: 23, count: 16 },
			deposit: { method: "deposit", label: "Авансы и депозиты", amountKopecks: 12_500_000, percent: 10, count: 8 },
		},
		granularity: "week",
		timeseries: [
			{ bucketKey: "w1", label: "Нед. 1", revenueKopecks: 26_400_000, previousPeriodKopecks: 23_100_000, paymentsCount: 18 },
			{ bucketKey: "w2", label: "Нед. 2", revenueKopecks: 31_200_000, previousPeriodKopecks: 27_800_000, paymentsCount: 21 },
			{ bucketKey: "w3", label: "Нед. 3", revenueKopecks: 29_900_000, previousPeriodKopecks: 28_500_000, paymentsCount: 20 },
			{ bucketKey: "w4", label: "Нед. 4", revenueKopecks: 37_000_000, previousPeriodKopecks: 31_600_000, paymentsCount: 25 },
		],
		isEmpty: false,
	};
}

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
		rawSeries.some(
			(pt) =>
				pt.revenueKopecks !== 0 ||
				pt.previousPeriodKopecks !== 0 ||
				(pt.paymentsCount ?? 0) > 0 ||
				(pt.cashInflowKopecks ?? 0) !== 0 ||
				(pt.depositRealizedKopecks ?? 0) !== 0 ||
				(pt.expensesKopecks ?? 0) !== 0,
		);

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
			label: "Наличные",
			amountKopecks: resolveKopecks(pb?.cash.amountKopecks, pb?.cash.amountRub),
			count: pb?.cash.count ?? 0,
			colorVar: "var(--chart-series-1)",
		},
		{
			key: "card",
			label: "Банковские карты",
			amountKopecks: resolveKopecks(pb?.card.amountKopecks, pb?.card.amountRub),
			count: pb?.card.count ?? 0,
			colorVar: "var(--chart-series-2)",
		},
		{
			key: "sbp",
			label: "Оплата по СБП",
			amountKopecks: resolveKopecks(pb?.sbp.amountKopecks, pb?.sbp.amountRub),
			count: pb?.sbp.count ?? 0,
			colorVar: "var(--chart-series-3)",
		},
		{
			key: "deposit",
			label: "Авансы и депозиты",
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

const PERIOD_LABELS: Readonly<Record<string, string>> = {
	day: "Сегодня",
	week: "Неделя",
	month: "Месяц",
	quarter: "Квартал",
	year: "Год",
};

const PERIOD_OPTIONS = [
	{ value: "day", label: "Сегодня" },
	{ value: "week", label: "Неделя" },
	{ value: "month", label: "Месяц" },
	{ value: "quarter", label: "Квартал" },
	{ value: "year", label: "Год" },
] as const;

const CHART_LEGEND = [
	{ key: "revenueKopecks", label: "Текущий период", colorVar: "var(--chart-series-1)" },
	{ key: "previousPeriodKopecks", label: "Прошлый период", colorVar: "var(--chart-series-2)" },
] as const;

const REVENUE_TABLE_COLUMNS: readonly DenteChartTableColumn[] = [
	{ key: "label", header: "Период", format: "text", align: "left" },
	{ key: "revenueKopecks", header: "Текущий период", format: "kopecks", align: "right" },
	{ key: "previousPeriodKopecks", header: "Прошлый период", format: "kopecks", align: "right" },
];

export const ExecutiveFinancialSummary: React.FC<ExecutiveFinancialSummaryProps> = ({
	period = "month",
	onPeriodChange,
	onPrint,
	hidePeriodSelector = false,
	workspaceRole,
	isSoloDoctor,
	onOpenFraudAudit,
	initialDailyRiskAlerts,
}) => {
	const [activePeriod, setActivePeriod] = useState<string>(period);
	const [loading, setLoading] = useState<boolean>(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [summary, setSummary] = useState<FinancialSummaryData | null>(null);
	const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(() => new Set());
	const [hoveredSeries, setHoveredSeries] = useState<string | null>(null);
	const [selectedMethod, setSelectedMethod] = useState<string | null>(null);
	const [chartType, setChartType] = useState<ChartVisualizationType>("area");
	const [smoothChart, setSmoothChart] = useState<boolean>(false);
	const isMobile = useIsMobile();
	const clinicLocale = useClinicLocale();
	const storeWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveWorkspaceRole = workspaceRole ?? storeWorkspaceRole;
	const effectiveIsSoloDoctor = isSoloDoctor ?? storeClinicMode === "solo_doctor";
	const handleOpenFraudAudit = useCallback(() => {
		if (onOpenFraudAudit) {
			onOpenFraudAudit();
			return;
		}
		navigateClinicHash({ view: "analytics", tab: "insights", subTab: "fraud" });
	}, [onOpenFraudAudit]);
	const clinicTimezone = useEffectiveClinicTimezone();
	const [selectedRange, setSelectedRange] = useState<ChartDateRange | null>(null);
	const fetchAbortRef = useRef<AbortController | null>(null);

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
		fetchAbortRef.current?.abort();
		const controller = new AbortController();
		fetchAbortRef.current = controller;
		setLoading(true);
		setLoadError(null);
		try {
			// HM-01: boundedReportsAllTimeRange (395 дней) исключает 56 пустых лет и потерю точек 2026 года
			const range =
				p === "custom"
					? boundedReportsAllTimeRange(clinicTimezone)
					: p === "yesterday"
						? yesterdayRange(clinicTimezone)
						: null;
			const periodQuery = range
				? `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`
				: `period=${encodeURIComponent(p)}`;
			const res = await fetch(`/api/v1/manager/reports/financial?${periodQuery}`, {
				headers: denteClinicalReadHeaders(),
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;
			if (res.ok) {
				const parsed = await parseJsonEnvelope(
					res,
					financialSummarySchema,
					"Ошибка чтения финансовой сводки",
				);
				if (controller.signal.aborted) return;
				setSummary(parsed);
				setLoadError(null);
				setLoading(false);
				return;
			}
			clientLogger.warn(
				"Failed to fetch executive financial summary",
				{ status: res.status, period: p },
				{ module: "ExecutiveFinancialSummary" },
			);
			if (!isDemoShowcaseMode()) {
				setLoadError(`Не удалось загрузить финансовую сводку (HTTP ${res.status})`);
				showToast("Не удалось загрузить финансовую сводку", "warning");
			}
		} catch (err: unknown) {
			if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
				return;
			}
			clientLogger.warn(
				"Failed to fetch summary, fallback to empty state",
				err,
				{ module: "ExecutiveFinancialSummary" },
			);
			if (!isDemoShowcaseMode()) {
				setLoadError(
					err instanceof Error && err.message
						? err.message
						: "Не удалось загрузить финансовую сводку",
				);
				showToast("Не удалось загрузить финансовую сводку", "warning");
			}
		}

		if (controller.signal.aborted) return;
		setSummary(isDemoShowcaseMode() ? buildDemoFinancialSummary() : createEmptySummary());
		setLoading(false);
	}, [clinicTimezone]);

	useEffect(() => {
		void fetchSummary(activePeriod);
		return () => {
			fetchAbortRef.current?.abort();
		};
	}, [activePeriod, fetchSummary]);

	const data = summary;
	const chartModel = useMemo(
		() => buildExecutiveFinancialChartModel(data, selectedRange),
		[data, selectedRange],
	);

	const revenueSparkPoints = useMemo<readonly DenteSparklinePoint[]>(
		() =>
			chartModel.hasSeriesData
				? chartModel.filteredSeries.map((pt) => ({
						label: pt.label,
						value: Math.round(pt.revenueKopecks),
					}))
				: [],
		[chartModel.filteredSeries, chartModel.hasSeriesData],
	);

	const revenueSummaryStats = useMemo(
		() =>
			chartModel.hasSeriesData
				? buildChartSummaryStats({
						values: chartModel.filteredSeries.map((pt) => Math.round(pt.revenueKopecks)),
						valueMode: "kopecks",
						includeTotal: true,
					})
				: [],
		[chartModel.filteredSeries, chartModel.hasSeriesData],
	);

	const paymentDonutData = useMemo<readonly DenteDonutDatum[]>(
		() =>
			chartModel.paymentSegments.map((seg) => ({
				key: seg.key,
				label: seg.label,
				valueKopecks:
					typeof seg.amountKopecks === "bigint"
						? Number(seg.amountKopecks)
						: Math.round(seg.amountKopecks),
				color: seg.colorVar,
			})),
		[chartModel.paymentSegments],
	);

	const periodGenitive: Readonly<Record<string, string>> = {
		day: "Сегодня",
		week: "Текущая неделя к прошлой",
		month: "Текущий месяц к прошлому",
		quarter: "Текущий квартал к прошлому",
		year: "Текущий год к прошлому",
		custom: "Выбранный период к прошлому",
	};
	const invoiceLabelByPeriod: Readonly<Record<string, string>> = {
		day: "Счетов за день",
		week: "Счетов за неделю",
		month: "Счетов за месяц",
		quarter: "Счетов за квартал",
		year: "Счетов за год",
		custom: "Счетов за период",
	};
	const invoicedKop = resolveKopecks(data?.totalInvoicedKopecks, data?.totalInvoicedRub);
	const averageCheckKop = resolveKopecks(data?.averageCheckKopecks, data?.averageCheckRub);
	const hasCashMovements =
		chartModel.hasSeriesData ||
		(data?.invoicesCount ?? 0) > 0 ||
		invoicedKop > 0 ||
		(data?.cashInflowKopecks ?? 0) > 0 ||
		(data?.depositRealizedKopecks ?? 0) > 0;
	const isRevenueEmpty = !hasCashMovements;
	const hasPaymentData = chartModel.paymentSegments.some(
		(seg) => seg.amountKopecks > 0 || (seg.count ?? 0) > 0,
	);
	const openCashbox = useCallback(() => {
		navigateClinicHash({ view: "finance", preserveParams: true });
	}, []);
	const paidSharePct =
		invoicedKop > 0
			? Math.min(
					100,
					Math.round(
						calculateKopecksSharePercent(
							BigInt(Math.max(0, Math.round(chartModel.totalRevenueKopecks))),
							BigInt(Math.max(1, Math.round(invoicedKop))),
							0,
						),
					),
				)
			: undefined;

	return (
		<div className="space-y-2 sm:space-y-5 max-md:pb-6" data-testid="executive-financial-summary">
			<ExecutiveDailyRisksStrip
				workspaceRole={effectiveWorkspaceRole}
				isSoloDoctor={effectiveIsSoloDoctor}
				onOpenFraudAudit={handleOpenFraudAudit}
				initialAlerts={initialDailyRiskAlerts}
			/>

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

			{loadError && !loading && (
				<div
					className="p-3.5 rounded-xl border border-[var(--danger-line,var(--danger-soft))] bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-between gap-3 text-sm"
					role="alert"
					data-testid="executive-financial-error-banner"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span className="truncate">{loadError}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void fetchSummary(activePeriod)}
						clinicalAutonomy
					>
						Повторить
					</DenteButton>
				</div>
			)}

			<div
				className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-4"
				data-testid="executive-financial-kpi-grid"
			>
				<DenteStatTile
					label="Выручка кассы"
					icon={<Banknote className="w-4 h-4 shrink-0" />}
					accentTone="primary"
					loading={loading}
					className="max-sm:!p-2.5"
					moneyKopecks={loadError ? null : chartModel.filteredRevenueKopecks}
					delta={
						!loadError && chartModel.delta
							? `${chartModel.delta.valuePct > 0 ? "+" : ""}${chartModel.delta.valuePct.toLocaleString(clinicLocale.staffUiLocale)}%`
							: undefined
					}
					deltaTone={
						chartModel.delta
							? chartModel.delta.valuePct >= 0
								? "positive"
								: "negative"
							: "neutral"
					}
					sparklineValues={loadError || isMobile ? undefined : revenueSparkPoints}
					sparklineValueMode="kopecks"
					formulaHint="Сумма всех фактических оплат за период: наличные, карты, СБП и списание авансов."
					hint={
						loadError
							? "Данные не загружены"
							: selectedRange
								? `Интервал: ${selectedRange.fromDate} — ${selectedRange.toDate}`
								: `За ${PERIOD_LABELS[activePeriod]?.toLowerCase() || "период"}`
					}
				/>

				<DenteStatTile
					label={isMobile ? "Счета" : (invoiceLabelByPeriod[activePeriod] ?? "Счетов за период")}
					icon={<FileText className="w-4 h-4 shrink-0" />}
					accentTone="primary"
					loading={loading}
					className="max-sm:!p-2.5"
					value={loadError ? "—" : (data?.invoicesCount || 0).toLocaleString(clinicLocale.staffUiLocale)}
					progressPct={!isMobile && !loadError && data ? paidSharePct : undefined}
					progressLabel={
						isMobile || paidSharePct === undefined ? undefined : `Оплачено ${paidSharePct}%`
					}
					formulaHint="Количество закрытых счетов за выбранный период и доля их оплаты."
					hint={
						loadError
							? "Нет связи с сервером"
							: invoicedKop === 0 && (data?.invoicesCount ?? 0) === 0
								? "Счетов за период нет"
								: `Выставлено: ${formatChartKopecks(invoicedKop)}`
					}
				/>

				<DenteStatTile
					label="Средний чек"
					icon={<TrendingUp className="w-4 h-4 shrink-0" />}
					accentTone="primary"
					loading={loading}
					className="col-span-2 sm:col-span-1 max-sm:!p-2.5"
					moneyKopecks={
						loadError || ((data?.invoicesCount ?? 0) === 0 && averageCheckKop === 0)
							? null
							: averageCheckKop
					}
					formulaHint="Выручка кассы за период, делённая на число завершённых приёмов (при их отсутствии — плативших пациентов или оформленных нарядов)."
					hint={isMobile ? undefined : "Выручка на один завершённый приём"}
				/>
			</div>

			<DenteChartCard
				title="Динамика выручки"
				subtitle={periodGenitive[activePeriod] ?? "Текущий месяц к прошлому"}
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
				hoveredSeriesKey={hoveredSeries}
				onLegendHover={setHoveredSeries}
				onToggleSeries={handleToggleSeries}
				summaryStats={revenueSummaryStats}
				dataTableColumns={REVENUE_TABLE_COLUMNS}
				dataTableRows={chartModel.chartRows}
				scrubPoints={chartModel.scrubPoints}
				loading={loading}
				isEmpty={isRevenueEmpty}
				emptyState={{
					title: "Нет движений по кассе за выбранный период",
					description: "График появится после проведения оплат или возвратов в кассе.",
					actionLabel: "Перейти в кассу",
					onAction: openCashbox,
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
						highlightedSeriesKey={hoveredSeries}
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
						showAverageLine={true}
						comparisonKey="previousPeriodKopecks"
						comparisonLabel="К прошлому периоду"
						highlightedSeriesKey={hoveredSeries}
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
						<span className="text-xs text-[var(--ink-muted)] font-sans tabular-nums">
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
									<span className="font-sans tabular-nums text-[var(--ink-2)]">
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
				<div className="flex flex-wrap items-center justify-between gap-2 mb-3">
					<h3 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2 m-0">
						<Wallet className="w-4 h-4 text-[var(--primary-text)]" />
						<span>Способы оплаты</span>
					</h3>
					{hasPaymentData ? (
						<div className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1">
							<span>Итого:</span>
							<DenteMoney
								kopecks={chartModel.totalRevenueKopecks}
								size="xs"
							/>
						</div>
					) : null}
				</div>

				{!hasPaymentData ? (
					<DenteEmptyState
						variant="plain"
						compact
						icon={<Wallet className="w-9 h-9" strokeWidth={1.5} />}
						title="Оплат за этот период нет"
						description="Распределение по наличным, картам, СБП и авансам появится после первой оплаты."
						actionLabel="Перейти в кассу"
						onAction={openCashbox}
						testId="payment-breakdown-empty-state"
					/>
				) : (
					<>
						<DenteDonutChart
							data={paymentDonutData}
							centerLabel="Итого"
							centerKopecks={chartModel.totalRevenueKopecks}
							activeKey={selectedMethod}
							onSliceClick={(slice) =>
								setSelectedMethod((prev) => (prev === slice.key ? null : slice.key))
							}
							legendPosition="side"
							height={196}
						/>

						<div className="mt-3 pt-2.5 border-t border-[var(--line)] flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ink-muted)]">
							<span>Наличные: <strong className="font-sans tabular-nums text-[var(--ink)]">{data?.paymentBreakdown.cash.count ?? 0}</strong></span>
							<span>Карты: <strong className="font-sans tabular-nums text-[var(--ink)]">{data?.paymentBreakdown.card.count ?? 0}</strong></span>
							<span>СБП: <strong className="font-sans tabular-nums text-[var(--ink)]">{data?.paymentBreakdown.sbp.count ?? 0}</strong></span>
							<span>Авансы: <strong className="font-sans tabular-nums text-[var(--ink)]">{data?.paymentBreakdown.deposit.count ?? 0}</strong></span>
						</div>
					</>
				)}
			</DenteCard>
		</div>
	);
};
