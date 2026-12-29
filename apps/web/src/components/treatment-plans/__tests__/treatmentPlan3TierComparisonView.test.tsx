/**
 * treatmentPlan3TierComparisonView.test.tsx — отображение 3-уровневого сравнения (Apple HIG, Segmented Control).
 * (Мандат 8b: строго <= 120 строк).
 */

import React from "react";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToString } from "react-dom/server";
import { ThreeTierComparisonPanel, formatVisitsDurationRu, normalizeThreeTierComparisonInput } from "../threeTier";
import { generate3TierPlanComparison } from "../treatmentPlanStagesEngine";
import { sampleTiers3Tier } from "./helpers/threeTierTestHelpers";

import type { TreatmentPlanTierId } from "../types";

const baseProps = {
	tiers: sampleTiers3Tier,
	selectedTierId: "optimum" as TreatmentPlanTierId,
	onSelectTier: () => {},
	onApproveAndSign: () => {},
	onPrintContract: () => {},
	onCopyMessenger: () => {},
};

describe("ThreeTierComparisonPanel — Unified SSOT View & Mobile Segmented Control", () => {
	it("renders 3-tier side-by-side comparison with sticky bottom approval actions", () => {
		const html = renderToString(<ThreeTierComparisonPanel {...baseProps} />);

		assert.ok(html.includes("Рассрочка"));
		assert.ok(html.includes("Этапами"));
		assert.ok(html.includes("Этапы лечения"));
		assert.ok(html.includes("Утвердить план"));
		assert.ok(html.includes("sticky bottom-0"));
		assert.ok(html.includes("tier-card-optimum"));
		assert.ok(html.includes("tier-card-premium"));
		assert.ok(html.includes("tier-card-economy"));
	});

	it("renders Apple HIG native Segmented Control on mobile screens (< 768px)", () => {
		const html = renderToString(<ThreeTierComparisonPanel {...baseProps} />);

		assert.ok(html.includes("treatment-3tier-segmented-control"));
		assert.ok(html.includes("lg:hidden"));
		assert.ok(html.includes("segmented-tab-optimum"));
		assert.ok(html.includes("segmented-tab-premium"));
		assert.ok(html.includes("segmented-tab-economy"));
		assert.ok(html.includes("tier-card-mobile-optimum"));
	});

	it("renders 3-tier materials headline, proper Russian warranty declension, mobile payment controls, and messenger copy button", () => {
		const html = renderToString(<ThreeTierComparisonPanel {...baseProps} selectedTierId={"premium" as TreatmentPlanTierId} />);

		assert.ok(html.includes("Эконом"));
		assert.ok(html.includes("Оптимум"));
		assert.ok(html.includes("Премиум"));
		assert.ok(html.includes("Гарантия 1 год"));
		assert.ok(html.includes("Гарантия 3 года"));
		assert.ok(html.includes("Гарантия: 10 лет / по договору на имплантаты"));
		assert.equal(/пожизнен/i.test(html), false);
		assert.equal(html.includes("10 г."), false, "Warranty must NOT render abbreviated '10 г.' (looks like grams)");
		assert.ok(html.includes("treatment-3tier-mobile-payment-controls"), "Mobile payment controls must be rendered below 1024px");
		assert.ok(html.includes("12 мес."), "Installment select must match '12 мес.' formatting");
		assert.ok(html.includes("data-testid=\"top-copy-messenger-btn\""));

		const numericWarranty = normalizeThreeTierComparisonInput({
			tiers: [1, 3, 10, 11, 21].map((years, idx) => ({
				tierId: idx === 0 ? "economy" : idx === 1 ? "optimum" : "premium",
				title: `Вариант ${years}`,
				totalRub: 10000,
				totalKopecks: 1000000,
				warrantyYears: years,
				stages: [],
			})),
		});
		assert.deepEqual(
			numericWarranty.map((t) => t.warrantyLabelRu),
			["Гарантия 1 год", "Гарантия 3 года", "Гарантия 10 лет", "Гарантия 11 лет", "Гарантия 21 год"],
		);
	});

	it("renders honest Empty State with 0 hardcoded totals when patient has no charted pathology in prod mode", () => {
		const emptyTiers = generate3TierPlanComparison([], undefined, 0, 0, { isDemoMode: false });
		assert.equal(emptyTiers.length, 3);
		assert.equal(emptyTiers[0]?.totalKopecks, 0);
		assert.equal(emptyTiers[1]?.totalKopecks, 0);
		assert.equal(emptyTiers[2]?.totalKopecks, 0);

		const html = renderToString(
			<ThreeTierComparisonPanel
				{...baseProps}
				tiers={emptyTiers}
				onOpenCatalogPicker={() => {}}
			/>,
		);
		assert.ok(html.includes('data-testid="treatment-plan-empty-state"'));
		assert.ok(html.includes("Подобрать из прейскуранта"));
		assert.equal(html.includes("85 500"), false);
		assert.equal(html.includes("132 300"), false);
		assert.equal(html.includes("205 000"), false);
	});

	it("eliminates button landfill in 3-tier toolbar: clean segmented controls and parameters dropdown", () => {
		const html = renderToString(<ThreeTierComparisonPanel {...baseProps} onOpenComparatorStudio={() => {}} />);
		assert.ok(html.includes("data-testid=\"tp-3tier-params-btn\""));
		assert.ok(html.includes("Параметры сметы"));
		assert.ok(html.includes("Вычет 13% НДФЛ"));
	});

	it("formats visit counts with Russian CLDR plural forms for 0, 1, 2, 4, 5, 11, 12, 21, 24, and negatives", () => {
		assert.equal(formatVisitsDurationRu(0, "1 нед."), "0 визитов · 1 нед.");
		assert.equal(formatVisitsDurationRu(1, "1 нед."), "1 визит · 1 нед.");
		assert.equal(formatVisitsDurationRu(2, "2 нед."), "2 визита · 2 нед.");
		assert.equal(formatVisitsDurationRu(3, "2 нед."), "3 визита · 2 нед.");
		assert.equal(formatVisitsDurationRu(4, "3 нед."), "4 визита · 3 нед.");
		assert.equal(formatVisitsDurationRu(5, "4 нед."), "5 визитов · 4 нед.");
		assert.equal(formatVisitsDurationRu(11, "6 нед."), "11 визитов · 6 нед.");
		assert.equal(formatVisitsDurationRu(12, "6 нед."), "12 визитов · 6 нед.");
		assert.equal(formatVisitsDurationRu(21, "8 нед."), "21 визит · 8 нед.");
		assert.equal(formatVisitsDurationRu(24, "9 нед."), "24 визита · 9 нед.");
		assert.equal(formatVisitsDurationRu(-3, "1 нед."), "0 визитов · 1 нед.");
		assert.equal(formatVisitsDurationRu(3, ""), "3 визита");
		assert.equal(formatVisitsDurationRu(3, "по плану"), "3 визита");
	});
});
