import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ManagerialPnlReport } from "@dental/shared";
import { ManagerialPnlDashboardModal } from "../ManagerialPnlDashboardModal.js";
import {
	PnlHeader,
	PnlSummaryCards,
	PnlRevenueSection,
	PnlDirectCostsSection,
	PnlIndirectCostsSection,
	PnlChairEconomicsTable,
	PnlMobileCards,
	PnlActionFooter,
	PnlModalContainer,
	ManagerialPnlModalAssembler,
	buildPnlWaterfallSteps,
	canAccessManagerialPnl,
	resolveCashBoxTypeLabel,
} from "../dashboardModules/index.js";

function cleanHtml(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

const SAMPLE_PNL_REPORT: ManagerialPnlReport = {
	period: { from: "2026-11-01", to: "2026-11-30" },
	clinicName: "Стоматология ДЕНТЕ",
	grossRevenueRub: 1200000,
	departmentRevenue: [
		{
			department: "therapy",
			titleRu: "Терапия и эндодонтия",
			revenueRub: 700000,
			sharePct: 58.3,
			servicesCount: 140,
			averageBillRub: 5000,
			directCostsRub: 210000,
			marginRub: 490000,
			marginPct: 70,
		},
		{
			department: "orthopedics",
			titleRu: "Ортопедия",
			revenueRub: 500000,
			sharePct: 41.7,
			servicesCount: 25,
			averageBillRub: 20000,
			directCostsRub: 200000,
			marginRub: 300000,
			marginPct: 60,
		},
	],
	cashBoxRevenue: [
		{
			boxId: "box-main",
			boxName: "Касса стойки №1",
			boxType: "main",
			revenueRub: 450000,
			sharePct: 37.5,
			paymentsCount: 60,
		},
		{
			boxId: "box-cashless",
			boxName: "Терминал и СБП",
			boxType: "cashless",
			revenueRub: 750000,
			sharePct: 62.5,
			paymentsCount: 105,
		},
	],
	directLabCostRub: 140000,
	directMaterialsCostRub: 90000,
	directDoctorPieceRateRub: 180000,
	totalCogsRub: 410000,
	grossProfitRub: 790000,
	grossMarginPct: 65.8,
	adminStaffPayrollRub: 110000,
	statutoryExpenses: [
		{
			reasonId: 1,
			titleRu: "Зарплата врачей и персонала",
			isLocked: true,
			amountRub: 290000,
			shareOfExpensesPct: 37.7,
			costNature: "direct_cogs",
		},
		{
			reasonId: 12,
			titleRu: "Аренда помещения",
			isLocked: false,
			amountRub: 150000,
			shareOfExpensesPct: 19.5,
			costNature: "opex",
		},
	],
	totalOpexRub: 260000,
	ebitdaRub: 530000,
	ebitdaMarginPct: 44.2,
	taxesRub: 72000,
	netProfitRub: 458000,
	netMarginPct: 38.2,
	isProfitable: true,
	totalExpensesRub: 742000,
	breakEven: {
		fixedCostsRub: 332000,
		variableCostsRub: 410000,
		contributionMarginRub: 790000,
		contributionMarginRatio: 0.658,
		breakEvenRevenueRub: 504559,
		breakEvenVisitsCount: 69,
		marginOfSafetyRub: 695441,
		marginOfSafetyPct: 58,
		isBreakEvenReached: true,
	},
	chairEconomics: {
		activeChairsCount: 2,
		totalOperatingHours: 624,
		totalOccupiedHours: 420,
		chairOccupancyRatePct: 67.3,
		costPerAvailableChairHourRub: 1189,
		costPerOccupiedChairHourRub: 1767,
		revenuePerChairRub: 600000,
		profitPerChairRub: 229000,
		chairs: [
			{
				chairId: "ch-1",
				chairName: "Кабинет №1",
				roomName: "Терапия",
				operatingHours: 312,
				occupiedHours: 210,
				occupancyRatePct: 67.3,
				revenueRub: 600000,
				costRub: 371000,
				profitRub: 229000,
			},
		],
	},
};

describe("ManagerialPnlDashboardModal Behavioral & Decomposition Suite", () => {
	it("renders dynamic cashBoxCount & expenseCount in PnlHeader without hardcoded '6 касс · 12 регламентированных статей'", () => {
		const html = renderToStaticMarkup(
			React.createElement(PnlHeader, {
				periodPreset: "current_month",
				onSetPeriodPreset: () => {},
				onRefresh: () => {},
				onClose: () => {},
				loading: false,
				cashBoxCount: 3,
				expenseCount: 5,
			}),
		);
		assert.equal(html.includes("6 касс · 12 регламентированных статей"), false);
		assert.ok(html.includes("3 кассы · 5 статей расходов"));
	});

	it("renders default fallback subtitle when counts are omitted", () => {
		const html = renderToStaticMarkup(
			React.createElement(PnlHeader, {
				periodPreset: "quarter",
				onSetPeriodPreset: () => {},
				onRefresh: () => {},
				onClose: () => {},
				loading: false,
			}),
		);
		assert.ok(html.includes("Управленческий учёт"));
		assert.equal(html.includes("6 касс"), false);
	});

	it("renders ManagerialPnlDashboardModal null when closed and shell when open without disabled buttons", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(ManagerialPnlDashboardModal, { isOpen: false, onClose: () => {} }),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(ManagerialPnlDashboardModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(openHtml.includes("Управленческий отчёт P&amp;L") || openHtml.includes("Управленческий отчёт P&L") || openHtml.includes("Управленческий отчет P&amp;L"));
		assert.equal(/\sdisabled(?==|[\s>])/.test(openHtml), false);
	});

	it("PnlRevenueSection renders Waterfall chart card, DenteMoney in kopecks, and Russian CashBox labels (never raw boxType)", () => {
		const steps = buildPnlWaterfallSteps(SAMPLE_PNL_REPORT);
		assert.equal(steps.length, 7);
		assert.equal(steps[0]?.valueKopecks, 120_000_000);
		assert.equal(steps[1]?.valueKopecks, 41_000_000);
		assert.equal(steps[6]?.valueKopecks, 45_800_000);

		assert.equal(resolveCashBoxTypeLabel("main"), "Основная касса (наличные)");
		assert.equal(resolveCashBoxTypeLabel("cashless"), "Безналичный расчёт");
		assert.equal(resolveCashBoxTypeLabel("dms"), "Расчёты по ДМС");

		const rawHtml = renderToStaticMarkup(
			React.createElement(PnlRevenueSection, { report: SAMPLE_PNL_REPORT }),
		);
		const html = cleanHtml(rawHtml);

		assert.ok(html.includes("Движение выручки к чистой прибыли"), "Must render P&L Waterfall chart card");
		assert.ok(html.includes("Рентабельность 38.2%"), "Must render profitability metric instead of duplicating summary net profit");
		assert.ok(html.includes("1 200 000 ₽"), "Must render gross revenue via DenteMoney");
		assert.ok(html.includes("Основная касса (наличные)"), "Must render localized main cashbox label");
		assert.ok(html.includes("Безналичный расчёт"), "Must render localized cashless cashbox label");
		assert.equal(/\b(?:cashless|dms)\b/.test(html), false, "Must never leak raw boxType enum in UI");
		assert.equal(html.includes("284 500"), false, "Must not render synthetic hardcoded 284 500 ₽");
	});

	it("renders all PNL presentation submodules (Summary, Direct, Indirect, Chair, MobileCards, Footer) cleanly", () => {
		const summaryHtml = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlSummaryCards, { report: SAMPLE_PNL_REPORT })),
		);
		const directHtml = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlDirectCostsSection, { report: SAMPLE_PNL_REPORT })),
		);
		const indirectHtml = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlIndirectCostsSection, { report: SAMPLE_PNL_REPORT })),
		);
		const mobileHtml = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlMobileCards, { report: SAMPLE_PNL_REPORT })),
		);
		const chairHtml = renderToStaticMarkup(
			React.createElement(PnlChairEconomicsTable, {
				chairEconomics: SAMPLE_PNL_REPORT.chairEconomics,
			}),
		);
		const footerHtml = renderToStaticMarkup(
			React.createElement(PnlActionFooter, {
				report: null,
				onOpenQuickExpense: () => {},
				periodLabel: "Ноябрь 2026",
			}),
		);
		const modalContainerClosed = renderToStaticMarkup(
			React.createElement(PnlModalContainer, {
				isOpen: false,
				onClose: () => {},
				header: null,
				loading: false,
				hasReport: false,
			}),
		);

		assert.ok(summaryHtml.includes("1 200 000 ₽"));
		assert.ok(summaryHtml.includes("458 000 ₽"));
		assert.ok(directHtml.includes("742 000 ₽"));
		assert.ok(indirectHtml.includes("Безубыточность достигнута"));
		assert.ok(mobileHtml.includes("Движение выручки к чистой прибыли"), "Mobile cards must include Waterfall chart");
		assert.ok(mobileHtml.includes("Основная касса (наличные)"));
		assert.equal(mobileHtml.includes("cashless"), false);
		assert.equal(chairHtml.includes("Кабинет №1"), true);
		assert.equal(chairHtml.includes("67.3%"), true);
		assert.equal(footerHtml.includes('data-testid="pnl-export-menu-btn"'), true);
		assert.equal(footerHtml.includes("Экспорт"), true);
		assert.equal(footerHtml.includes("Печать"), true);
		assert.equal(footerHtml.includes("Внести расход"), true);
		assert.equal(modalContainerClosed, "");
	});

	it("Mandate 8n RBAC: blocks reception/admin/assistant from P&L while allowing owner and solo_doctor", () => {
		assert.equal(canAccessManagerialPnl("owner", "standard"), true);
		assert.equal(canAccessManagerialPnl("head_doctor", "standard"), true);
		assert.equal(canAccessManagerialPnl("accountant", "standard"), true);
		assert.equal(canAccessManagerialPnl("doctor", "solo_doctor"), true);
		assert.equal(canAccessManagerialPnl("doctor", "one_chair"), false);
		assert.equal(canAccessManagerialPnl("doctor", "standard"), false);
		assert.equal(canAccessManagerialPnl("registrar", "standard"), false);
		assert.equal(canAccessManagerialPnl("administrator", "standard"), false);
		assert.equal(canAccessManagerialPnl("assistant", "standard"), false);

		const registrarHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(ManagerialPnlModalAssembler, {
					isOpen: true,
					onClose: () => {},
					workspaceRole: "registrar",
					clinicMode: "small_clinic",
				}),
			),
		);
		assert.ok(registrarHtml.includes("Раздел закрыт по правам доступа"));
		assert.equal(registrarHtml.includes("Валовая выручка"), false);
	});
});
