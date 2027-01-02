/**
 * apps/web/src/components/analytics/__tests__/f9bAnalyticsCharts.test.tsx
 *
 * Честные 6G unit- и SSR-тесты пакета F9-B:
 * 1. Парсинг NoShowHeatmapData и маппинг в 7×12 HeatmapCellDatum[]
 * 2. Выручка vs Прошлый период (ExecutiveFinancialSummary + buildExecutiveFinancialChartModel) в копейках и изоляция демо-режима
 * 3. Загрузка кресел (buildChairOccupancyHeatmapCells + buildChairComparisonBarData + ChairOccupancyReport)
 * 4. Воронка куратора (mapCuratorMetricsToFunnelStages + CuratorConversionFunnel)
 * 5. Удаление дубля MarketingDashboardView из AnalyticsSubDashboards
 * 6. Lazy boundary DenteLazyRecharts (нет синхронной утечки SVG Recharts в initial SSR)
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { CuratorConversionMetrics } from "@dental/shared";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import {
	mapNoShowHeatmapToGridCells,
	parseNoShowHeatmapData,
} from "../../../pages/analyticsDoctorPayloadParser";
import { AnalyticsSubDashboards } from "../../../pages/analyticsDashboard/AnalyticsSubDashboards";
import {
	DenteAreaChart,
	DenteBarChart,
	DenteComposedPnlChart,
	DenteDonutChart,
} from "../../ui/charts";
import {
	ChairOccupancyReport,
	buildChairComparisonBarData,
	buildChairOccupancyHeatmapCells,
	type ChairLoadItem,
} from "../ChairOccupancyReport";
import { CuratorQueueCard } from "../CuratorQueueCard";
import { CuratorQueueFiltersBar } from "../curatorModules/CuratorQueueFiltersBar";
import { ExecutiveDashboard } from "../ExecutiveDashboard";
import {
	CuratorConversionFunnel,
	mapCuratorMetricsToFunnelStages,
} from "../CuratorConversionFunnel";
import {
	ExecutiveFinancialSummary,
	buildExecutiveFinancialChartModel,
	createEmptySummary,
	filterTimeseriesByBrushRange,
	type FinancialSummaryData,
} from "../ExecutiveFinancialSummary";

afterEach(() => {
	setRuntimeDemoMode(null);
});

describe("F9-B Analytics Charts (6G Verification)", () => {
	test("parseNoShowHeatmapData и mapNoShowHeatmapToGridCells корректно строят 7×12 теплокарту и санитайзят мусор", () => {
		assert.equal(parseNoShowHeatmapData(null), undefined);
		assert.equal(parseNoShowHeatmapData("bad-payload"), undefined);

		const malformedObj = parseNoShowHeatmapData({ totalCancelled: "bad", cells: ["bad-cell"] });
		assert.ok(malformedObj);
		assert.equal(malformedObj.totalCancelled, 0);
		assert.equal(malformedObj.cells.length, 0);
		assert.equal(mapNoShowHeatmapToGridCells(malformedObj, 2).length, 0);

		const parsed = parseNoShowHeatmapData({
			totalCancelled: 6,
			totalNoShow: 4,
			peakDay: "Четверг",
			peakHour: 14,
			cells: [
				{ dayOfWeek: 4, hour: 14, cancelledCount: 2, noShowCount: 3, totalLost: 5 },
				{ dayOfWeek: 1, hour: 9, cancelledCount: 1, noShowCount: 0, totalLost: 1 },
				{ dayOfWeek: 7, hour: 21, cancelledCount: 0, noShowCount: 1, totalLost: 1 },
			],
		});

		assert.ok(parsed, "Валидный payload NoShowHeatmapData должен распарситься");
		assert.equal(parsed.totalNoShow, 4);
		assert.equal(parsed.peakDay, "Четверг");
		assert.equal(parsed.cells.length, 3);

		const grid = mapNoShowHeatmapToGridCells(parsed, 2);
		assert.equal(grid.length, 7 * 12, "Матрица теплокарты строго 7 дней × 12 часов (09:00–20:00)");

		// dayOfWeek=4 (Четверг) -> dayIndex=3, hour=14
		const peakCell = grid.find((cell) => cell.dayIndex === 3 && cell.hour === 14);
		assert.ok(peakCell);
		assert.equal(peakCell.valuePct, 100);
		assert.ok(peakCell.label?.includes("неявки: 3"), "Лейбл отражает точное число неявок");
		assert.ok(peakCell.label?.includes("Отмены: 2"), "Лейбл отражает точное число отмен");

		const emptyGrid = mapNoShowHeatmapToGridCells(undefined, 1);
		assert.equal(emptyGrid.length, 0);
	});

	test("buildExecutiveFinancialChartModel считает суммы в копейках без float-дрейфа и изолирует пустое состояние", () => {
		setRuntimeDemoMode(false);
		const empty = createEmptySummary();
		const emptyModel = buildExecutiveFinancialChartModel(empty);
		assert.equal(emptyModel.hasSeriesData, false);
		assert.equal(emptyModel.totalRevenueKopecks, 0);
		assert.equal(emptyModel.delta, null);

		const summary: FinancialSummaryData = {
			...empty,
			totalRevenueKopecks: 125_000_00,
			invoicesCount: 14,
			totalInvoicedKopecks: 130_000_00,
			averageCheckKopecks: 8_928_57,
			paymentBreakdown: {
				cash: { method: "cash", label: "Наличные", amountKopecks: 35_000_00, percent: 28, count: 4 },
				card: { method: "card", label: "Банковские карты", amountKopecks: 60_000_00, percent: 48, count: 7 },
				sbp: { method: "sbp", label: "Оплата по СБП", amountKopecks: 20_000_00, percent: 16, count: 2 },
				deposit: { method: "deposit", label: "Авансы и депозиты", amountKopecks: 10_000_00, percent: 8, count: 1 },
			},
			granularity: "day",
			timeseries: [
				{ bucketKey: "2026-11-01", label: "01 ноя", revenueKopecks: 50_000_00, previousPeriodKopecks: 40_000_00 },
				{ bucketKey: "2026-11-02", label: "02 ноя", revenueKopecks: 75_000_00, previousPeriodKopecks: 60_000_00 },
			],
			isEmpty: false,
		};

		const model = buildExecutiveFinancialChartModel(summary);
		assert.equal(model.hasSeriesData, true);
		assert.equal(model.chartRows.length, 2);
		assert.equal(model.chartRows[0]?.revenueKopecks, 5_000_000);
		assert.equal(model.chartRows[1]?.previousPeriodKopecks, 6_000_000);
		assert.equal(model.scrubPoints.length, 2);
		assert.ok(model.delta, "При ненулевом прошлом периоде считается дельта");
		assert.equal(model.delta.valuePct, 25);
		assert.equal(model.delta.comparisonLabel, "к прошлому периоду");
		assert.equal(model.paymentSegments.length, 4);
		assert.equal(
			model.paymentSegments.reduce((acc, s) => acc + s.amountKopecks, 0),
			125_000_00,
			"Сумма сегментов DenteProportionBar строго равна тоталу в копейках",
		);
	});

	test("ExecutiveFinancialSummary в боевом режиме не подставляет выдуманные цифры и рендерит DenteChartCard + DenteProportionBar", () => {
		setRuntimeDemoMode(false);
		const html = renderToString(<ExecutiveFinancialSummary period="month" />);
		assert.ok(html.includes("executive-financial-summary"));
		assert.ok(html.includes("Динамика выручки"), "Рендерит карточку графика выручки");
		assert.ok(html.includes("Способы оплаты"), "Рендерит заголовок способов оплаты");
		assert.ok(!html.includes("284"), "Нет фейковых сумм вне демо-режима");
		assert.ok(!(/\sdisabled(?==|[\s>])/.test(html)), "CTA не disabled");
	});

	test("buildChairOccupancyHeatmapCells и buildChairComparisonBarData строят реальные данные без демо-подмен", () => {
		setRuntimeDemoMode(false);
		const emptyCells = buildChairOccupancyHeatmapCells([], 2, "week");
		assert.equal(emptyCells.length, 0, "Без записей вне демо-режима возвращается пустой массив для честного EmptyState");

		// Понедельник 2026-11-30 10:00..11:00 по времени клиники (Europe/Moscow = UTC+3)
		const monday10 = new Date("2026-11-30T07:00:00.000Z");
		const monday11 = new Date("2026-11-30T08:00:00.000Z");
		const cells = buildChairOccupancyHeatmapCells(
			[
				{
					startsAt: monday10,
					endsAt: monday11,
					status: "scheduled",
					chairId: "chair-1",
				},
			],
			2,
			"week",
			monday10.getTime(),
			"Europe/Moscow",
		);
		assert.equal(cells.length, 7 * 12, "При наличии приёмов строится полная 7×12 сетка");
		const mon10Cell = cells.find((c) => c.dayIndex === 0 && c.hour === 10);
		assert.ok(mon10Cell);
		assert.equal(mon10Cell.valuePct, 50, "1 час на 1 из 2 кресел в недельном окне даёт 50%");

		const chairs: ChairLoadItem[] = [
			{
				chairId: "c1",
				chairName: "Кабинет 1 (Терапия и имплантация)",
				appointments: 12,
				bookedMinutes: 480,
				utilization: 75,
				plannedHours: 40,
				workedHours: 30,
				freeHours: 10,
				utilizationPercent: 75,
				status: "optimal",
			},
		];
		const barRows = buildChairComparisonBarData(chairs);
		assert.equal(barRows.length, 1);
		assert.equal(barRows[0]?.chairName, "Кабинет 1 (Терапия и имплантация)");
		assert.equal(barRows[0]?.utilizationPercent, 75);

		const html = renderToString(<ChairOccupancyReport period="week" />);
		assert.ok(html.includes("Загрузка кресел"), "Содержит таб Загрузка кресел в DenteSegmented");
		assert.ok(html.includes("Неявки"), "Содержит таб Неявки в DenteSegmented");
		assert.ok(html.includes("Тепловая карта по дням и часам (7×12)"), "Содержит DenteHeatmapGrid карточку");
		assert.ok(html.includes("Сравнение загрузки кресел"));
		assert.ok(html.includes("65–85%"));
	});

	test("mapCuratorMetricsToFunnelStages и CuratorConversionFunnel рендерят DenteFunnelChart в копейках", () => {
		const metrics: CuratorConversionMetrics = {
			curatorId: "cur-1",
			curatorFullName: "Анна Куратор",
			totalAssignedPatients: 18,
			totalPlansCount: 15,
			totalPlansSumRub: 750000,
			totalPlansSumKopecks: 75_000_000,
			totalCollectedRevenueRub: 320000,
			totalCollectedRevenueKopecks: 32_000_000,
			overallConversionPercent: 42.5,
			effectiveCommissionRatePercent: 3.0,
			commissionEarnedRub: 9600,
			commissionEarnedKopecks: 960_000,
			commissionTierLabel: "Стандартная ставка",
			activePipelinePatientsCount: 9,
			completedPlansCount: 5,
			rejectedPlansCount: 1,
			stagesBreakdown: [
				{
					stage: "consultation",
					title: "Первичная консультация",
					count: 15,
					totalRub: 750000,
					totalKopecks: 75_000_000,
					conversionFromPreviousPercent: 100,
					conversionFromTopPercent: 100,
					dropOffCount: 0,
					avgDaysInStage: 2,
				},
				{
					stage: "in_treatment",
					title: "В лечении",
					count: 8,
					totalRub: 480000,
					totalKopecks: 48_000_000,
					conversionFromPreviousPercent: 53.3,
					conversionFromTopPercent: 53.3,
					dropOffCount: 7,
					avgDaysInStage: 5,
				},
			],
		};

		const stages = mapCuratorMetricsToFunnelStages(metrics);
		assert.equal(stages.length, 2);
		assert.equal(stages[0]?.amountKopecks, 75_000_000);
		assert.equal(stages[1]?.count, 8);

		const html = renderToStaticMarkup(
			<CuratorConversionFunnel
				metrics={metrics}
				selectedStage="in_treatment"
			/>,
		);
		assert.ok(html.includes("curator-conversion-funnel"));
		assert.ok(html.includes('role="list"'), "Использует DenteFunnelChart");
		assert.ok(html.includes("Сбросить фильтр"), "Показывает кнопку сброса при активном фильтре этапа");
	});

	test("AnalyticsSubDashboards не рендерит дубль модалки MarketingDashboardView", () => {
		const html = renderToStaticMarkup(
			<AnalyticsSubDashboards
				analyticsSection="marketing"
				setAnalyticsSection={() => {}}
				dateRange="month"
				setDateRange={() => {}}
				isFinancialAnalyticsOpen={false}
				setIsFinancialAnalyticsOpen={() => {}}
				isMarketingRoiOpen={true}
				setIsMarketingRoiOpen={() => {}}
			/>,
		);
		assert.ok(!html.includes("marketing-roi-modal-overlay"), "Дубль модалки MarketingDashboardView удалён");
		assert.ok(!html.includes("marketing-roi-modal-close"), "Кнопка-клон закрытия модалки отсутствует");
	});

	test("DenteLazyRecharts держит Recharts за lazy Suspense boundary без синхронного SVG в initial render", () => {
		const areaHtml = renderToString(
			<DenteAreaChart
				data={[{ label: "01", revenueKopecks: 100000 }]}
				xKey="label"
				series={[{ dataKey: "revenueKopecks", label: "Выручка", color: "var(--primary)" }]}
			/>,
		);
		const barHtml = renderToString(
			<DenteBarChart
				data={[{ channel: "Яндекс", romiPercent: 240 }]}
				xKey="channel"
				series={[{ dataKey: "romiPercent", label: "ROMI", color: "var(--primary)" }]}
				referenceValue={100}
			/>,
		);
		const composedHtml = renderToString(
			<DenteComposedPnlChart
				data={[{ label: "Янв", rev: 100000, exp: 40000, margin: 60 }]}
				xKey="label"
				revenueKey="rev"
				expenseKey="exp"
				marginKey="margin"
			/>,
		);
		const donutHtml = renderToString(
			<DenteDonutChart
				data={[{ name: "Карта", value: 100000, color: "var(--primary)" }]}
			/>,
		);

		for (const html of [areaHtml, barHtml, composedHtml, donutHtml]) {
			assert.ok(
				html.includes("dente-skeleton"),
				"Initial SSR/render показывает лёгкий DenteSkeleton fallback вместо тяжёлого Recharts SVG",
			);
			assert.ok(!html.includes("recharts-wrapper"), "Recharts не должен встраиваться синхронно в initial bundle/SSR");
		}
	});

	test("ExecutiveDashboard не дублирует кнопку печати и объединяет экспорт в единое меню Экспорт; Curator фильтры и карточка не клиппят", () => {
		const finDashHtml = renderToStaticMarkup(
			<ExecutiveDashboard period="month" initialTab="financial" />,
		);
		assert.equal((finDashHtml.match(/Распечатать сводку/g) ?? []).length, 0, "На financial нет второй кнопки печати");
		assert.equal((finDashHtml.match(/data-testid="executive-export-menu-btn"/g) ?? []).length, 1, "В десктопной шапке ровно одно меню Экспорт");
		assert.equal((finDashHtml.match(/data-testid="dente-chart-export-csv"/g) ?? []).length, 0, "В карточке графика нет дубля CSV");

		const chairsDashHtml = renderToStaticMarkup(
			<ExecutiveDashboard period="month" initialTab="chairs" />,
		);
		assert.equal((chairsDashHtml.match(/Печать отчёта/g) ?? []).length, 0, "На chairs нет второй кнопки печати");
		assert.equal((chairsDashHtml.match(/data-testid="executive-export-menu-btn"/g) ?? []).length, 1, "На chairs ровно одно меню Экспорт");

		const filtersHtml = renderToStaticMarkup(
			<CuratorQueueFiltersBar
				searchQuery=""
				onSearchChange={() => {}}
				selectedPriceRange="all"
				onSelectPriceRange={() => {}}
				onlyAttentionFlags={false}
				onToggleAttentionFlags={() => {}}
				sortBy="priority"
				onSortChange={() => {}}
			/>,
		);
		assert.ok(filtersHtml.includes('placeholder="Поиск по ФИО или телефону…"'), "Короткий плейсхолдер не обрезается");
		assert.ok(filtersHtml.includes('aria-pressed="false"'));
		assert.equal(filtersHtml.includes("bg-[var(--primary)]"), false, "Неактивный фильтр не должен быть primary CTA");

		const activeFiltersHtml = renderToStaticMarkup(
			<CuratorQueueFiltersBar
				searchQuery=""
				onSearchChange={() => {}}
				selectedPriceRange="all"
				onSelectPriceRange={() => {}}
				onlyAttentionFlags={true}
				onToggleAttentionFlags={() => {}}
				sortBy="priority"
				onSortChange={() => {}}
			/>,
		);
		assert.ok(activeFiltersHtml.includes('aria-pressed="true"'));
		assert.equal(
			activeFiltersHtml.includes("bg-[var(--primary)]"),
			false,
			"Активный фильтр onlyAttentionFlags обязан оставаться secondary/chip (без pCTA = 2)",
		);
		assert.ok(activeFiltersHtml.includes("border-[var(--primary)]"), "Активный фильтр визуально выделен спокойным акцентом");

		const cardHtml = renderToStaticMarkup(
			<CuratorQueueCard
				item={{
					patientId: "p1",
					patientFullName: "Соколов Дмитрий Игоревич",
					patientPhone: "+79265102231",
					doctorFullName: "Орлов А. В.",
					curatorId: "c1",
					curatorFullName: "Орлов Алексей Викторович",
					treatmentPlanId: "plan-1",
					treatmentPlanTitle: "Эндодонтическое лечение",
					funnelStage: "consultation",
					planTotalPriceRub: 18500,
					paidAmountRub: 0,
					remainingAmountRub: 18500,
					daysInStage: 0,
					priorityScore: 80,
					attentionFlags: [],
				}}
				isOpenMenu={false}
				onToggleMenu={() => {}}
				onCloseMenu={() => {}}
				onAdvanceStage={() => {}}
				onAssignCurator={() => {}}
			/>,
		);
		assert.ok(cardHtml.includes("curator-stage-action-btn"), "Кнопка этапа использует curator-stage-action-btn для переноса на мобильных без клиппинга");
		assert.ok(cardHtml.includes("col-span-2"), "Название плана лечения занимает полную ширину сетки на мобильных");
	});

	test("H-33: filterTimeseriesByBrushRange и buildExecutiveFinancialChartModel пересчитывают выручку за выбранный интервал", () => {
		const summary: FinancialSummaryData = {
			...createEmptySummary(),
			totalRevenueKopecks: 600_000,
			timeseries: [
				{ bucketKey: "2026-12-01", label: "01.12", revenueKopecks: 100_000, previousPeriodKopecks: 80_000, paymentsCount: 2 },
				{ bucketKey: "2026-12-02", label: "02.12", revenueKopecks: 200_000, previousPeriodKopecks: 150_000, paymentsCount: 3 },
				{ bucketKey: "2026-12-03", label: "03.12", revenueKopecks: 300_000, previousPeriodKopecks: 250_000, paymentsCount: 5 },
			],
			isEmpty: false,
		};
		const filtered = filterTimeseriesByBrushRange(summary.timeseries ?? [], {
			fromDate: "2026-12-02",
			toDate: "2026-12-03",
		});
		assert.equal(filtered.length, 2);
		const model = buildExecutiveFinancialChartModel(summary, {
			fromDate: "2026-12-02",
			toDate: "2026-12-03",
		});
		assert.equal(model.filteredRevenueKopecks, 500_000);
		assert.equal(model.brushPoints.length, 3);
	});

	test("Red-Team Attack #1: buildExecutiveFinancialChartModel delta math on curr=0/prev>0 (-100%) and curr>0/prev=0 (null, no Infinity/NaN)", () => {
		const dropToZero: FinancialSummaryData = {
			...createEmptySummary(),
			totalRevenueKopecks: 0,
			timeseries: [
				{ bucketKey: "2026-12-01", label: "01.12", revenueKopecks: 0, previousPeriodKopecks: 250_000, paymentsCount: 0 },
				{ bucketKey: "2026-12-02", label: "02.12", revenueKopecks: 0, previousPeriodKopecks: 250_000, paymentsCount: 0 },
			],
			isEmpty: false,
		};
		const dropModel = buildExecutiveFinancialChartModel(dropToZero);
		assert.ok(dropModel.delta !== null, "curr=0 with prev>0 must yield explicit -100% delta");
		assert.equal(dropModel.delta.valuePct, -100);
		assert.ok(Number.isFinite(dropModel.delta.valuePct));

		const fromZeroPrev: FinancialSummaryData = {
			...createEmptySummary(),
			totalRevenueKopecks: 500_000,
			timeseries: [
				{ bucketKey: "2026-12-01", label: "01.12", revenueKopecks: 500_000, previousPeriodKopecks: 0, paymentsCount: 2 },
			],
			isEmpty: false,
		};
		const zeroPrevModel = buildExecutiveFinancialChartModel(fromZeroPrev);
		assert.equal(zeroPrevModel.delta, null, "curr>0 with prev=0 must return null instead of Infinity/NaN");
	});
});
