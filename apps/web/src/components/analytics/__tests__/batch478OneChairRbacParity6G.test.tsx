import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveAnalyticsHeaderVisibility } from "../../../pages/analyticsDashboard/AnalyticsHeaderBar";
import { canAccessManagerialPnl } from "../../../components/finance/pnl/dashboardModules/pnlRevenueModel";
import {
	canViewStageMaterialEconomics,
	StageMaterialsSummarySection,
} from "../../../components/treatment-plans/StageMaterialsAccordionSection";
import { toExactKopecks } from "@dental/shared";
import type { TreatmentPlanStage } from "../../../components/treatment-plans/types";

const sampleStage: TreatmentPlanStage = {
	id: "stage-b478-1",
	stageNumber: 1,
	stageKind: "stage_1_therapy",
	title: "Этап 1: Терапия",
	subtitle: "Лечение кариеса",
	clinicalGoal: "Санация",
	totalRub: 6500,
	totalKopecks: toExactKopecks(650_000),
	estimatedVisits: 1,
	estimatedWeeks: 1,
	status: "agreed",
	items: [
		{
			id: "item-b478-1",
			toothNumber: 16,
			serviceCode: "A16.07.002.010",
			code804n: "A16.07.002.010",
			name: "Восстановление зуба пломбой",
			category: "Терапия",
			priceRub: 6500,
			unitPriceRub: 6500,
			discountRub: 0,
			quantity: 1,
			stageKind: "stage_1_therapy",
			isCompleted: false,
		},
	],
};

describe("Batch478: one_chair vs solo_doctor RBAC parity in AnalyticsHeaderBar, PnL & StageMaterials", () => {
	it("AnalyticsHeaderBar hides showPnl for hired doctor in one_chair while preserving solo_doctor and owner", () => {
		const oneChairDoctor = resolveAnalyticsHeaderVisibility({
			clinicMode: "one_chair",
			selectedWorkspaceRole: "doctor",
			hasLeadsKanban: true,
			hasMarketingModule: true,
			hasMultipleChairs: false,
		});
		assert.equal(oneChairDoctor.showPnl, false);

		const soloDoctor = resolveAnalyticsHeaderVisibility({
			clinicMode: "solo_doctor",
			selectedWorkspaceRole: "doctor",
			hasLeadsKanban: true,
			hasMarketingModule: true,
			hasMultipleChairs: false,
		});
		assert.equal(soloDoctor.showPnl, true);

		const oneChairOwner = resolveAnalyticsHeaderVisibility({
			clinicMode: "one_chair",
			selectedWorkspaceRole: "owner",
			hasLeadsKanban: true,
			hasMarketingModule: true,
			hasMultipleChairs: false,
		});
		assert.equal(oneChairOwner.showPnl, true);
	});

	it("canAccessManagerialPnl & StageMaterialsSummarySection block hired doctor in one_chair (0px in DOM)", () => {
		assert.equal(canAccessManagerialPnl("doctor", "one_chair"), false);
		assert.equal(canAccessManagerialPnl("doctor", "solo_doctor"), true);
		assert.equal(canAccessManagerialPnl("owner", "one_chair"), true);
		assert.equal(canViewStageMaterialEconomics("doctor", "one_chair"), false);

		const oneChairDocHtml = renderToStaticMarkup(
			React.createElement(StageMaterialsSummarySection, {
				stages: [sampleStage],
				userRole: "doctor",
				clinicMode: "one_chair",
				inventoryItems: [],
				initialExpanded: true,
			}),
		);
		assert.equal(oneChairDocHtml, "");

		const soloDocHtml = renderToStaticMarkup(
			React.createElement(StageMaterialsSummarySection, {
				stages: [sampleStage],
				userRole: "doctor",
				clinicMode: "solo_doctor",
				inventoryItems: [],
				initialExpanded: true,
			}),
		);
		assert.ok(soloDocHtml.includes("treatment-plan-materials-economics-section"));

		const ownerOneChairHtml = renderToStaticMarkup(
			React.createElement(StageMaterialsSummarySection, {
				stages: [sampleStage],
				userRole: "owner",
				clinicMode: "one_chair",
				inventoryItems: [],
				initialExpanded: true,
			}),
		);
		assert.ok(ownerOneChairHtml.includes("treatment-plan-materials-economics-section"));
	});
});
