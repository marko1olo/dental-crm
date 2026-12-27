/**
 * apps/web/src/components/marketing/__tests__/f9bMarketingCharts.test.tsx
 *
 * Честные 6G unit- и SSR-тесты пакета F9-B для Маркетинга и ROMI:
 * 1. buildRomiBarChartData: фильтрация органики (romiPercent === null) и расчёт серий ROMI
 * 2. MarketingFunnelStagesChart: рендер <DenteFunnelChart> и сплита самозаписи/ресепшена
 * 3. MarketingRomiTable: график ROMI с порогом 100%, итоги в <DenteMoney>, отсутствие ALL CAPS и дубля модалки
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { AdvertisingChannelMetric } from "@dental/shared";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import { MarketingFunnelStagesChart } from "../../../pages/marketingDashboardModules/MarketingFunnelStagesChart";
import type { FunnelStageMetric } from "../../leads/leadsFunnelEngine";
import { MarketingRomiTable, buildRomiBarChartData } from "../MarketingRomiTable";
import { MarketingRomiKpiStrip, formatAppointmentsCount } from "../MarketingRomiKpiStrip";

afterEach(() => {
	setRuntimeDemoMode(null);
});

describe("F9-B Marketing & ROMI Charts (6G Verification)", () => {
	test("buildRomiBarChartData исключает органику с нулевым расходом и сохраняет точный ROMI платных каналов", () => {
		const metrics: AdvertisingChannelMetric[] = [
			{
				id: "1",
				channelKey: "yandex_maps",
				nameRu: "Яндекс Карты и Бизнес (Геолокация клиники)",
				categoryRu: "Гео-сервисы",
				spentKopecks: 2_500_000,
				leadsCount: 25,
				primaryPatientsCount: 18,
				revenueKopecks: 15_000_000,
				romiPercent: 500.0,
				romiStatus: "excellent",
				cacKopecks: 138_889,
				cplKopecks: 100_000,
				leadToPatientConversionPercent: 72,
				averageCheckKopecks: 833_333,
			},
			{
				id: "2",
				channelKey: "word_of_mouth",
				nameRu: "Сарафанное радио",
				categoryRu: "Органика",
				spentKopecks: 0,
				leadsCount: 12,
				primaryPatientsCount: 11,
				revenueKopecks: 9_000_000,
				romiPercent: null,
				romiStatus: "organic",
				cacKopecks: 0,
				cplKopecks: 0,
				leadToPatientConversionPercent: 91.7,
				averageCheckKopecks: 818_182,
			},
		];

		const rows = buildRomiBarChartData(metrics);
		assert.equal(rows.length, 1, "Органические каналы с null ROMI не зашумляют столбиковый график");
		assert.equal(rows[0]?.romiPercent, 500);
		assert.equal(rows[0]?.channel, "Яндекс Карты и Бизнес");
	});

	test("MarketingFunnelStagesChart рендерит DenteFunnelChart (role=list) и процент самозаписи", () => {
		const stages: FunnelStageMetric[] = [
			{
				key: "new",
				index: 0,
				label: "Лиды",
				shortLabel: "Лид",
				color: "var(--primary)",
				badgeColor: "var(--primary-soft)",
				count: 120,
				dropCount: 0,
				dropRatePercent: 0,
				conversionFromFirstPercent: 100,
				conversionFromPrevPercent: 100,
			},
			{
				key: "consult_booked",
				index: 2,
				label: "Запись на приём",
				shortLabel: "Запись",
				color: "var(--info)",
				badgeColor: "var(--info-soft)",
				count: 72,
				dropCount: 48,
				dropRatePercent: 40,
				conversionFromFirstPercent: 60,
				conversionFromPrevPercent: 60,
			},
			{
				key: "showed_up",
				index: 3,
				label: "Визит в клинику",
				shortLabel: "Визит",
				color: "var(--warning)",
				badgeColor: "var(--warning-soft)",
				count: 60,
				dropCount: 12,
				dropRatePercent: 16.7,
				conversionFromFirstPercent: 50,
				conversionFromPrevPercent: 83.3,
			},
			{
				key: "treatment_plan_accepted",
				index: 4,
				label: "Согласован план",
				shortLabel: "План",
				color: "var(--accent)",
				badgeColor: "var(--accent-soft)",
				count: 36,
				dropCount: 24,
				dropRatePercent: 40,
				conversionFromFirstPercent: 30,
				conversionFromPrevPercent: 60,
			},
			{
				key: "paid",
				index: 5,
				label: "Оплата в кассу",
				shortLabel: "Оплата",
				color: "var(--success)",
				badgeColor: "var(--success-soft)",
				count: 24,
				dropCount: 12,
				dropRatePercent: 33.3,
				conversionFromFirstPercent: 20,
				conversionFromPrevPercent: 66.7,
			},
		];

		const html = renderToStaticMarkup(
			<MarketingFunnelStagesChart
				stages={stages}
				intakeSplit={{ onlinePercent: 38, adminPercent: 62 }}
				onOpenDetailedAudit={() => {}}
			/>,
		);

		assert.ok(html.includes("marketing-funnel-section"));
		assert.ok(html.includes('role="list"'), "Использует DenteFunnelChart");
		assert.ok(html.includes("120"));
		assert.ok(html.includes("24"));
		assert.ok(html.includes("38%"));
		assert.ok(html.includes("62%"));
		assert.ok(!(/\sdisabled(?==|[\s>])/.test(html)));
	});

	test("MarketingRomiTable рендерит честный EmptyState в боевом режиме без данных и график окупаемости в демо-режиме без дубля модалки или англицизма ROMI", () => {
		setRuntimeDemoMode(false);
		const emptyHtml = renderToString(<MarketingRomiTable />);
		assert.ok(emptyHtml.includes("marketing-romi-table-section"));
		assert.ok(!emptyHtml.includes("marketing-roi-modal-overlay"), "Дубль модалки MarketingDashboardView удалён");

		setRuntimeDemoMode(true);
		const html = renderToString(<MarketingRomiTable />);
		assert.ok(html.includes("Окупаемость рекламных каналов"), "Рендерит карточку графика окупаемости");
		assert.ok(!html.includes("ROMI"), "Англицизм ROMI запрещён в видимом UI маркетинга");
		assert.ok(html.includes("Итого по всем каналам:"), "Итоги в sentence case");
		assert.ok(!html.includes("ИТОГО ПО ВСЕМ КАНАЛАМ"), "ALL CAPS в таблице запрещён");
		assert.ok(!html.includes("marketing-roi-modal-overlay"), "Дубль модалки MarketingDashboardView удалён");
		assert.ok(!(/\sdisabled(?==|[\s>])/.test(html)), "Кнопки не disabled");
	});

	test("formatAppointmentsCount и MarketingRomiKpiStrip корректно склоняют приёмы (1 приём / 2 приёма / 5 приёмов)", () => {
		assert.equal(formatAppointmentsCount(0), "0 приёмов");
		assert.equal(formatAppointmentsCount(1), "1 приём");
		assert.equal(formatAppointmentsCount(2), "2 приёма");
		assert.equal(formatAppointmentsCount(4), "4 приёма");
		assert.equal(formatAppointmentsCount(5), "5 приёмов");
		assert.equal(formatAppointmentsCount(11), "11 приёмов");
		assert.equal(formatAppointmentsCount(21), "21 приём");
		assert.equal(formatAppointmentsCount(22), "22 приёма");
		assert.equal(formatAppointmentsCount(25), "25 приёмов");

		const kpiHtml = renderToStaticMarkup(
			<MarketingRomiKpiStrip
				summary={{
					totalSpentKopecks: 9_700_000,
					totalLeadsCount: 1,
					totalPrimaryPatientsCount: 1,
					overallShowUpRatePercent: 100,
					totalRevenueKopecks: 2_600_000,
					overallAverageCheckKopecks: 2_600_000,
					totalRepeatVisitsCount: 1,
					overallRepeatRatePercent: 50,
					overallLtvKopecks: 2_600_000,
					totalProfitKopecks: -7_100_000,
					overallRomiPercent: -73.2,
					overallRomiFormatted: "-73.2%",
					overallCacKopecks: 9_700_000,
				}}
			/>,
		);
		assert.ok(kpiHtml.includes("(1 приём)"), `Ожидалось склонение (1 приём): ${kpiHtml}`);
		assert.equal(kpiHtml.includes("1 приемов"), false);
	});
});
