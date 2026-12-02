import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
} from "../dashboardModules/index.js";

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
		assert.ok(html.includes("3 касс · 5 статей расходов"));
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
		assert.ok(html.includes("Управленческий учет"));
		assert.equal(html.includes("6 касс"), false);
	});

	it("renders ManagerialPnlDashboardModal null when closed and shell when open", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(ManagerialPnlDashboardModal, { isOpen: false, onClose: () => {} }),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(ManagerialPnlDashboardModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(openHtml.includes("Управленческий отчет P&amp;L") || openHtml.includes("Управленческий отчет P&L"));
		assert.equal(/<button[^>]*\bdisabled\b/i.test(openHtml), false);
	});

	it("renders all PNL dashboard presentation submodules with concrete markup", () => {
		const chairHtml = renderToStaticMarkup(
			React.createElement(PnlChairEconomicsTable, {
				chairEconomics: {
					chairs: [
						{
							chairId: "ch-1",
							chairName: "Кабинет №1",
							roomName: "Терапия",
							operatingHours: 160,
							occupiedHours: 120,
							occupancyRatePct: 75,
							revenueRub: 420000,
							costRub: 180000,
							profitRub: 240000,
						},
					],
					totalOperatingHours: 160,
					totalOccupiedHours: 120,
					averageOccupancyPct: 75,
				},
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
				children: React.createElement("span", null, "Body"),
			}),
		);

		assert.equal(chairHtml.includes("Кабинет №1"), true);
		assert.equal(chairHtml.includes("75%"), true);
		assert.equal(footerHtml.includes("Экспорт CSV"), true);
		assert.equal(footerHtml.includes("+ Внести расход"), true);
		assert.equal(modalContainerClosed, "");
		assert.equal(typeof PnlSummaryCards === "function" && typeof PnlRevenueSection === "function", true);
		assert.equal(typeof PnlDirectCostsSection === "function" && typeof PnlIndirectCostsSection === "function", true);
		assert.equal(typeof PnlMobileCards === "function" && typeof ManagerialPnlModalAssembler === "function", true);
	});
});
