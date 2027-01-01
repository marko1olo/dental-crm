import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { Kopecks } from "@dental/shared";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import { buildClinicHashUrl, resolveClinicRoute } from "../../../router/routeResolver";
import { buildMarketingTabHash } from "../../../MarketingView";
import { useAppStore } from "../../../store/appStore";
import { fetchMarketingAttributionApi } from "../../../services/marketingApi";
import { AnalyticsHeaderBar, resolveAnalyticsHeaderVisibility } from "../../../pages/analyticsDashboard/AnalyticsHeaderBar";
import { MarketingDashboardView } from "../../../pages/MarketingDashboardView";
import { MarketingKpiCardsGrid } from "../../../pages/marketingDashboardModules/MarketingKpiCardsGrid";
import { MarketingRoiAdCard } from "../../../pages/marketingDashboardModules/MarketingRoiAdCard";
import { MarketingChannelAttributionTable } from "../../../pages/marketingDashboardModules/MarketingChannelAttributionTable";
import { fetchClinicAnalyticsSSOT } from "../analyticsCatalogData";
import { OnlineBookingConversionPanel } from "../OnlineBookingConversionPanel";
import type { MarketingMetricsSummary } from "../../leads/funnelTypes/metricTypes";
import { DenteChartCard } from "../../ui/charts/DenteChartCard";
import { ChairOccupancyReport, buildChairOccupancyHeatmapCells } from "../ChairOccupancyReport";
import { CuratorDashboard } from "../CuratorDashboard";
import {
	ExecutiveDashboard,
	resolveExecutiveDashboardVisibility,
} from "../ExecutiveDashboard";
import { ExecutiveFinancialSummary } from "../ExecutiveFinancialSummary";
import { LostPatientCard } from "../LostPatientCard";
import { LostPatientsPanel } from "../LostPatientsPanel";
import { LostPatientsRiskList } from "../lostPatientsModules/LostPatientsRiskList";
import { OnlineBookingKpiCards } from "../onlineBookingModules/OnlineBookingKpiCards";
import {
	deriveRecallCohorts,
	resolveRecallCohortMonthParts,
} from "../lostPatientsModules/useLostPatientsData";
import { MarketingAttributionDashboard } from "../MarketingAttributionDashboard";
import { MarketingPromosList } from "../../marketing/MarketingPromosList";
import { resolveDefaultPromoValidUntil } from "../../marketing/MarketingNewPromoForm";
import { OnlineBookingChannelsTable } from "../OnlineBookingChannelsTable";
import { OnlineBookingKpiCards } from "../onlineBookingModules/OnlineBookingKpiCards";

afterEach(() => {
	setRuntimeDemoMode(null);
});

describe("H-71B Analytics & Marketing Polish (08K / ZG-NEON-07)", () => {
	test("CuratorDashboard, LostPatientsPanel, and ChairOccupancyReport render cleanly without AppLogicProvider (Zustand-only)", () => {
		const curatorHtml = renderToString(React.createElement(CuratorDashboard));
		assert.ok(curatorHtml.includes("curator-dashboard-container"));

		const lostHtml = renderToString(React.createElement(LostPatientsPanel));
		assert.ok(lostHtml.includes('data-testid="lost-patients-panel"'));

		const chairsHtml = renderToString(React.createElement(ChairOccupancyReport, { period: "month", hidePeriodSelector: true }));
		assert.ok(chairsHtml.includes('data-testid="chair-occupancy-report"'));
	});

	test("AnalyticsHeaderBar enforces analytics.pnl RBAC (hides for registrar, administrator, curator) and avoids ROMI jargon", () => {
		for (const role of ["registrar", "administrator", "senior_admin", "curator"] as const) {
			const vis = resolveAnalyticsHeaderVisibility({
				clinicMode: "small_clinic",
				selectedWorkspaceRole: role,
				hasLeadsKanban: true,
				hasMarketingModule: true,
				hasMultipleChairs: true,
			});
			assert.equal(vis.showPnl, false, `Role ${role} must not see P&L analytics`);
		}

		const ownerVis = resolveAnalyticsHeaderVisibility({
			clinicMode: "small_clinic",
			selectedWorkspaceRole: "owner",
			hasLeadsKanban: true,
			hasMarketingModule: true,
			hasMultipleChairs: true,
		});
		assert.equal(ownerVis.showPnl, true);

		const headerHtml = renderToStaticMarkup(
			React.createElement(AnalyticsHeaderBar, {
				updatedAt: null,
				dateRange: "month",
				setDateRange: () => {},
				branchFilter: "all",
				setBranchFilter: () => {},
				analyticsSection: "marketing",
				setAnalyticsSection: () => {},
				loading: false,
				onExportCsv: () => {},
				onRetry: () => {},
				onOpenFinancialAnalytics: () => {},
			}),
		);
		assert.equal(headerHtml.includes("ROMI"), false);
	});

	test("Marketing attribution, KPI cards, and MarketingDashboardView contain zero ROMI jargon and render funnel drilldowns", () => {
		const kpiHtml = renderToStaticMarkup(
			React.createElement(OnlineBookingKpiCards, {
				onlineSummary: {
					totalViews: 100,
					totalSlotSelected: 40,
					totalBookings: 20,
					totalAttended: 18,
					totalNoShow: 2,
					totalPaid: 15,
					totalRevenueKopecks: 1_500_000 as Kopecks,
					totalSpentKopecks: 300_000 as Kopecks,
					conversionRatePercent: 20,
					attendanceRatePercent: 90,
					noShowRatePercent: 10,
					avgCheckKopecks: 100_000 as Kopecks,
					romiPercent: 400,
					channelsCount: 1,
				},
				comparison: {
					onlineBookings: 20,
					adminBookings: 10,
					grandTotalBookings: 30,
					onlineSharePercent: 67,
					adminSharePercent: 33,
					onlineAttendancePercent: 90,
					adminAttendancePercent: 80,
					savedHours: 1.3,
				},
			}),
		);
		assert.ok(kpiHtml.includes("Окупаемость:"));
		assert.equal(kpiHtml.includes("ROMI"), false);

		const tableHtml = renderToStaticMarkup(
			React.createElement(OnlineBookingChannelsTable, {
				channels: [
					{
						key: "yandex_maps",
						nameRu: "Яндекс Карты",
						categoryRu: "Гео-сервисы",
						iconType: "yandex",
						viewsCount: 50,
						slotSelectedCount: 20,
						bookingsCount: 10,
						attendedCount: 9,
						noShowCount: 1,
						paidPatientsCount: 8,
						revenueKopecks: 800_000 as Kopecks,
						spentKopecks: 200_000 as Kopecks,
					},
				],
				selectedChannelKey: "all",
				onSelectChannelKey: () => {},
				onOpenChannelFunnel: () => {},
				savedHours: 1,
				onlineSummary: {
					totalViews: 50,
					totalSlotSelected: 20,
					totalBookings: 10,
					totalAttended: 9,
					totalNoShow: 1,
					totalPaid: 8,
					totalRevenueKopecks: 800_000 as Kopecks,
					totalSpentKopecks: 200_000 as Kopecks,
					conversionRatePercent: 20,
					attendanceRatePercent: 90,
					noShowRatePercent: 10,
					avgCheckKopecks: 100_000 as Kopecks,
					romiPercent: 300,
					channelsCount: 1,
				},
			}),
		);
		assert.ok(tableHtml.includes("Окупаемость"));
		assert.ok(tableHtml.includes("Открыть воронку канала"));
		assert.equal(tableHtml.includes("ROMI"), false);

		const attrHtml = renderToString(React.createElement(MarketingAttributionDashboard));
		assert.equal(attrHtml.includes("ROMI"), false);

		const mktDashHtml = renderToString(React.createElement(MarketingDashboardView, { embedded: true }));
		assert.equal(mktDashHtml.includes("ROMI"), false);
		assert.equal(mktDashHtml.includes("Стоматология ДЕНТЕ Премиум"), false);

		const channelRowHtml = renderToStaticMarkup(
			React.createElement(MarketingChannelAttributionTable, {
				channels: [
					{
						channelKey: "gis_2",
						channelLabel: "2ГИС",
						color: "var(--primary)",
						leadsCount: 12,
						showUpCount: 9,
						showUpRatePercent: 75,
						spendRub: 10000,
						cacRub: 1111,
						revenueRub: 90000,
						romiPercent: 800,
					},
				],
				selectedChannelKey: "gis_2",
				onSelectChannel: () => {},
			}),
		);
		assert.ok(channelRowHtml.includes("<button"));
		assert.ok(channelRowHtml.includes("dente-ui-btn"));
		assert.ok(channelRowHtml.includes("Открыть воронку канала"));
	});

	test("DenteChartCard renders explicit switch role for Сгладить and ExecutiveFinancialSummary renders Средний чек card cleanly", () => {
		const chartHtml = renderToStaticMarkup(
			React.createElement(DenteChartCard, {
				title: "Динамика выручки",
				chartType: "area",
				onChartTypeChange: () => {},
				smooth: true,
				onSmoothChange: () => {},
			}, React.createElement("div", null, "chart")),
		);
		assert.ok(chartHtml.includes('role="switch"'));
		assert.ok(chartHtml.includes('aria-checked="true"'));
		assert.ok(chartHtml.includes("Сгладить"));

		const summaryHtml = renderToStaticMarkup(React.createElement(ExecutiveFinancialSummary, { period: "month" }));
		assert.ok(summaryHtml.includes("Средний чек"));
		assert.ok(summaryHtml.includes("Выручка на один завершённый приём"));
	});

	test("deriveRecallCohorts returns zero estimated revenue outside demo showcase mode and LostPatientCard renders clickable patient card button", () => {
		setRuntimeDemoMode(false);
		const cohorts = deriveRecallCohorts([
			{
				id: "pat-1",
				organizationId: "org-1",
				patientName: "Иванов А. Б.",
				phone: "+79001112233",
				daysSinceLastVisit: 120,
				hasFutureAppointment: false,
				createdAt: "2026-01-01T00:00:00.000Z",
				lastTreatmentCategory: "implantation",
			},
		]);
		const impl = cohorts.find((c) => c.category === "implantation");
		assert.ok(impl);
		assert.equal(impl.recallRevenueKopecks, 0);

		const cardHtml = renderToStaticMarkup(
			React.createElement(LostPatientCard, {
				patient: {
					id: "pat-1",
					organizationId: "org-1",
					patientName: "Иванов А. Б.",
					phone: "+79001112233",
					daysSinceLastVisit: 120,
					hasFutureAppointment: false,
					createdAt: "2026-01-01T00:00:00.000Z",
					lastTreatmentCategory: "implantation",
				},
				isOpenMenu: false,
				onToggleMenu: () => {},
				onOpenCard: () => {},
				onGenerateOffer: () => {},
			}),
		);
		assert.ok(cardHtml.includes("dente-ui-btn"));
		assert.ok(cardHtml.includes("Открыть медицинскую карту пациента"));
		assert.ok(cardHtml.includes("Иванов А. Б."));
	});

	test("ExecutiveDashboard isolates financial/PnL views for registrar, administrator, and curator roles (Mandate 8n)", () => {
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		try {
			for (const role of ["administrator", "registrar", "curator"] as const) {
				useAppStore.setState({ selectedWorkspaceRole: role });
				const vis = resolveExecutiveDashboardVisibility({
					clinicMode: "clinic",
					selectedWorkspaceRole: role,
					hasPayrollModule: true,
					hasMultipleChairs: true,
				});
				assert.equal(vis.showFinancialTab, false, `Role ${role} must not have financial tab`);
				assert.equal(vis.showPayrollTab, false, `Role ${role} must not have payroll tab`);
				assert.equal(vis.showPnlButton, false, `Role ${role} must not have PnL button`);

				const html = renderToStaticMarkup(
					React.createElement(ExecutiveDashboard, { period: "month", workspaceRole: role }),
				);
				assert.equal(html.includes('data-testid="executive-tab-financial"'), false, `Role ${role} must not see Финансы tab`);
				assert.equal(html.includes('data-testid="executive-tab-receivables"'), false, `Role ${role} must not see Дебиторка tab`);
				assert.equal(html.includes('data-testid="executive-financial-summary"'), false, `Role ${role} must not mount ExecutiveFinancialSummary`);
				assert.equal(html.includes("Отчёт о прибыли"), false, `Role ${role} must not see PnL CTA`);
			}
		} finally {
			useAppStore.setState({ selectedWorkspaceRole: prevRole });
		}
	});

	test("Marketing and Analytics hash codecs preserve distinct views and subTabs without collisions", () => {
		const romiHash = buildMarketingTabHash("romi");
		const analyticsHash = buildMarketingTabHash("analytics");
		assert.equal(romiHash, "#marketing?subTab=romi");
		assert.equal(analyticsHash, "#marketing?subTab=analytics");
		assert.deepEqual(resolveClinicRoute("", romiHash), {
			view: "analytics",
			subTab: "marketing:romi",
			entityId: undefined,
			studio: null,
		});
		assert.deepEqual(resolveClinicRoute("", analyticsHash), {
			view: "analytics",
			subTab: "marketing:analytics",
			entityId: undefined,
			studio: null,
		});
		assert.equal(buildMarketingTabHash("promos"), "#marketing");
		assert.deepEqual(resolveClinicRoute("", "#marketing"), {
			view: "analytics",
			subTab: "marketing_view",
			entityId: undefined,
			studio: null,
		});
		assert.equal(buildClinicHashUrl({ view: "analytics", subTab: "reports" }), "#analytics?subTab=reports");
		assert.deepEqual(resolveClinicRoute("", "#analytics?subTab=reports"), {
			view: "analytics",
			subTab: "reports",
			entityId: undefined,
			studio: null,
		});
	});

	test("OnlineBookingConversionPanel hides Администраторы tab in solo_doctor mode (Mandate 8n)", () => {
		const soloHtml = renderToStaticMarkup(
			React.createElement(OnlineBookingConversionPanel, { period: "30d", clinicMode: "solo_doctor" }),
		);
		assert.equal(soloHtml.includes("Администраторы"), false);

		const clinicHtml = renderToStaticMarkup(
			React.createElement(OnlineBookingConversionPanel, { period: "30d", clinicMode: "small_clinic" }),
		);
		assert.ok(clinicHtml.includes("Администраторы"));
	});

	test("MarketingKpiCardsGrid and MarketingRoiAdCard render honest dash instead of 0% when spend and revenue are zero (Mandate 8bi)", () => {
		const zeroSummary: MarketingMetricsSummary = {
			totalLeads: 0,
			contactedLeads: 0,
			bookedLeads: 0,
			showUpLeads: 0,
			agreedPlanLeads: 0,
			paidLeads: 0,
			showUpRatePercent: 0,
			bookingRatePercent: 0,
			planAcceptanceRatePercent: 0,
			overallConversionPercent: 0,
			totalMarketingSpendRub: 0,
			totalRevenueRub: 0,
			totalRevenueKopecks: 0,
			avgBillRub: 0,
			netMarketingProfitRub: 0,
			cplRub: 0,
			cpsRub: 0,
			cacRub: 0,
			romiPercent: 0,
			ltvEstimatedRub: 0,
			ltvToCacRatio: 0,
		};
		const kpiHtml = renderToStaticMarkup(React.createElement(MarketingKpiCardsGrid, { summary: zeroSummary }));
		const roiHtml = renderToStaticMarkup(React.createElement(MarketingRoiAdCard, { summary: zeroSummary, topChannel: null }));
		assert.ok(kpiHtml.includes("Окупаемость рекламы"));
		assert.equal(kpiHtml.includes(">0%<"), false);
		assert.ok(kpiHtml.includes("—"));
		assert.equal(roiHtml.includes("0%"), false);
		assert.ok(roiHtml.includes("—"));
	});

	test("fetchMarketingAttributionApi and fetchClinicAnalyticsSSOT reject on HTTP 401/500 outside demo mode (Mandate 8bi)", async () => {
		const originalFetch = globalThis.fetch;
		setRuntimeDemoMode(false);
		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ message: "Unauthorized" }), {
					status: 401,
					statusText: "Unauthorized",
					headers: { "Content-Type": "application/json" },
				});
			await assert.rejects(() => fetchMarketingAttributionApi("30d"), /Unauthorized|HTTP 401/);

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ message: "Internal Server Error" }), {
					status: 500,
					statusText: "Internal Server Error",
					headers: { "Content-Type": "application/json" },
				});
			await assert.rejects(() => fetchClinicAnalyticsSSOT("month"), /AnalyticsApiError: 500/);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("New Year midnight 2026-12-31T21:30:00Z respects clinicTimezone in recall cohorts, chair occupancy heatmap, and promo form defaults", () => {
		setRuntimeDemoMode(false);
		const newYearEveUtc = new Date("2026-12-31T21:30:00.000Z");

		// 21:30 UTC: в Москве (UTC+3) и Владивостоке (UTC+10) уже 2027-01-01, в UTC ещё 2026-12-31
		assert.equal(resolveDefaultPromoValidUntil("UTC", newYearEveUtc), "31.12.2026");
		assert.equal(resolveDefaultPromoValidUntil("Europe/Moscow", newYearEveUtc), "31.12.2027");
		assert.equal(resolveDefaultPromoValidUntil("Asia/Vladivostok", newYearEveUtc), "31.12.2027");

		// Когорты Recall (-6 месяцев): из января 2027 → июль 2026; из декабря 2026 → июнь 2026
		assert.equal(resolveRecallCohortMonthParts(newYearEveUtc, "UTC").ym, "2026-06");
		assert.equal(resolveRecallCohortMonthParts(newYearEveUtc, "Europe/Moscow").ym, "2026-07");
		assert.equal(resolveRecallCohortMonthParts(newYearEveUtc, "Asia/Vladivostok").ym, "2026-07");

		const cohortsMsk = deriveRecallCohorts([], {
			now: newYearEveUtc,
			clinicTimezone: "Europe/Moscow",
		});
		assert.ok(cohortsMsk[0]?.cohortKey.startsWith("2026-07-"));

		// Загрузка кресел: 2026-12-31T21:30:00Z — это 2027-01-01 00:30 MSK, для дня "2027-01-01" (MSK) попадает,
		// а 10:00 MSK = 07:00 UTC на 2027-01-01 в UTC относится к следующему дню, а во Владивостоке уже 17:00.
		const apptMskMorning = new Date("2027-01-01T07:00:00.000Z"); // 10:00 MSK (Пт, dayIndex=4), 17:00 VLAT
		const mskDayNow = new Date("2027-01-01T15:00:00.000Z").getTime();
		const mskCells = buildChairOccupancyHeatmapCells(
			[
				{
					startsAt: apptMskMorning,
					endsAt: new Date(apptMskMorning.getTime() + 60 * 60_000),
					status: "scheduled",
					chairId: "chair-1",
				},
			],
			1,
			"day",
			mskDayNow,
			"Europe/Moscow",
		);
		const mskHour10 = mskCells.find((c) => c.dayIndex === 4 && c.hour === 10);
		assert.ok(mskHour10 && mskHour10.valuePct === 100);

		const vlatDayNow = new Date("2027-01-01T12:00:00.000Z").getTime(); // 22:00 VLAT 2027-01-01
		const vlatCells = buildChairOccupancyHeatmapCells(
			[
				{
					startsAt: apptMskMorning,
					endsAt: new Date(apptMskMorning.getTime() + 60 * 60_000),
					status: "scheduled",
					chairId: "chair-1",
				},
			],
			1,
			"day",
			vlatDayNow,
			"Asia/Vladivostok",
		);
		const vlatHour17 = vlatCells.find((c) => c.dayIndex === 4 && c.hour === 17);
		assert.ok(vlatHour17 && vlatHour17.valuePct === 100);

		// В 15:00 UTC во Владивостоке (UTC+10) уже 2027-01-02 01:00, поэтому приём от 2027-01-01T07:00Z не должен попадать в "Сегодня"
		const vlatNextDayCells = buildChairOccupancyHeatmapCells(
			[
				{
					startsAt: apptMskMorning,
					endsAt: new Date(apptMskMorning.getTime() + 60 * 60_000),
					status: "scheduled",
					chairId: "chair-1",
				},
			],
			1,
			"day",
			mskDayNow,
			"Asia/Vladivostok",
		);
		assert.equal(vlatNextDayCells.length, 0);
	});

	test("Error states render honest retry banners and avoid fake 0%/0₽ metrics in OnlineBookingKpiCards, LostPatientsRiskList, and MarketingPromosList", () => {
		const kpiErrHtml = renderToStaticMarkup(
			React.createElement(OnlineBookingKpiCards, {
				onlineSummary: {
					totalViews: 0,
					totalSlotSelected: 0,
					totalBookings: 0,
					totalAttended: 0,
					totalNoShow: 0,
					totalPaid: 0,
					totalRevenueKopecks: 0 as never,
					totalSpentKopecks: 0 as never,
					conversionRatePercent: 0,
					attendanceRatePercent: 0,
					noShowRatePercent: 0,
					avgCheckKopecks: 0 as never,
					romiPercent: null,
				},
				comparison: {
					onlineBookings: 0,
					adminPhoneBookings: 0,
					grandTotalBookings: 0,
					onlineSharePercent: 0,
					onlineAttended: 0,
					adminAttended: 0,
					onlineNoShowRatePercent: 0,
					adminNoShowRatePercent: 0,
					onlineRevenueKopecks: 0 as never,
					adminRevenueKopecks: 0 as never,
					savedAdminMinutes: 0,
					savedHours: 0,
				},
				hasError: true,
			}),
		);
		assert.ok(kpiErrHtml.includes("Данные не загружены"));
		assert.equal(kpiErrHtml.includes(">0%<"), false);

		const lostErrHtml = renderToStaticMarkup(
			React.createElement(LostPatientsRiskList, {
				loading: false,
				error: "Ошибка загрузки (500)",
				onRetry: () => {},
				filteredPatients: [],
				openMenuPatientId: null,
				onToggleMenu: () => {},
				onOpenCard: () => {},
				onGenerateOffer: () => {},
			}),
		);
		assert.ok(lostErrHtml.includes('data-testid="lost-patients-error-banner"'));
		assert.ok(lostErrHtml.includes("Повторить"));

		const promosErrHtml = renderToStaticMarkup(
			React.createElement(MarketingPromosList, {
				promos: [],
				selectedPromoId: null,
				loadError: "Сервер акций недоступен",
				onRetryLoad: () => {},
				onSelectPromo: () => {},
				onOpenNewPromoModal: () => {},
			}),
		);
		assert.ok(promosErrHtml.includes("Не удалось загрузить акции"));
		assert.ok(promosErrHtml.includes("Повторить"));
	});

	test("Batch464: one_chair is fail-closed for hired doctor in ExecutiveDashboard and yesterday period option exists", () => {
		const oneChairDoctor = resolveExecutiveDashboardVisibility({
			clinicMode: "one_chair",
			selectedWorkspaceRole: "doctor",
			hasPayrollModule: true,
			hasMultipleChairs: false,
		});
		assert.equal(oneChairDoctor.showFinancialTab, false, "one_chair must NOT grant financial tab to hired doctor");
		assert.equal(oneChairDoctor.showChairsTab, false, "one_chair must NOT grant chairs tab to hired doctor");
		assert.equal(oneChairDoctor.showRebookingTab, false, "one_chair must NOT grant rebooking tab to hired doctor");
		assert.equal(oneChairDoctor.showPnlButton, false, "one_chair must NOT grant PnL button to hired doctor");

		const soloDoctor = resolveExecutiveDashboardVisibility({
			clinicMode: "solo_doctor",
			selectedWorkspaceRole: "doctor",
			hasPayrollModule: true,
			hasMultipleChairs: false,
		});
		assert.equal(soloDoctor.showFinancialTab, true);
		assert.equal(soloDoctor.showPnlButton, true);

		const html = renderToStaticMarkup(
			React.createElement(ExecutiveDashboard, { period: "yesterday", workspaceRole: "owner" }),
		);
		const yesterdayCount = (html.match(/Вчера/g) ?? []).length;
		assert.ok(yesterdayCount >= 2, `Expected 'Вчера' in both mobile and desktop selects, found ${yesterdayCount}`);
	});
});
