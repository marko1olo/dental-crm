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
import { ChairOccupancyReport } from "../ChairOccupancyReport";
import { CuratorDashboard } from "../CuratorDashboard";
import {
	ExecutiveDashboard,
	resolveExecutiveDashboardVisibility,
} from "../ExecutiveDashboard";
import { ExecutiveFinancialSummary } from "../ExecutiveFinancialSummary";
import { LostPatientCard } from "../LostPatientCard";
import { LostPatientsPanel } from "../LostPatientsPanel";
import { deriveRecallCohorts } from "../lostPatientsModules/useLostPatientsData";
import { MarketingAttributionDashboard } from "../MarketingAttributionDashboard";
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
		assert.ok(summaryHtml.includes("Выручка на один завершённый наряд"));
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
		assert.equal(buildMarketingTabHash("promos"), "#marketing");
		assert.deepEqual(resolveClinicRoute("", romiHash), {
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
});
