import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toExactKopecks } from "@dental/shared";
import {
	TreatmentPlanStageMaterialsAccordion,
	renderOptionalMoneyLabel,
	renderOptionalPercentLabel,
} from "../TreatmentPlanStageMaterialsAccordion";
import type { PlanStageMaterialRequirement, StageMaterialCostSummary } from "../types";
import { getOptimumSurgeryItems } from "../tierStages/presets/optimumSurgeryItems";
import { getPremiumPresetStages } from "../tierStages/presets/premiumPreset";
import { getStandardOrthoItems } from "../tierStages/presets/standardOrthoItems";
import { getStandardPresetStages } from "../tierStages/presets/standardPreset";
import { IMPLANT_PLACEMENT_TECH_MAP } from "../../inventory/techMaps/implantPlacementTechMap";
import { HYGIENE_TECH_MAP, SURGERY_EXTRACTION_TECH_MAP } from "../../inventory/techMaps/surgeryAndHygieneTechMaps";

const FORBIDDEN_BRAND_RE =
	/Formlabs|Straumann|Roxolid|SLActive|Osstem|Dentium|Bio-Oss|Bio-Gide|Geistlich|Cerabone|Botiss|Ivoclar|Variolink|RelyX|Parasorb|Air-Flow|EMS Plus|Clinpro|Cleanic|Detartrine|OptraGate|Swann-Morton|Альвостаз|Пролен|Vicryl|Curasept|Метрогил|Prettau|Zirkonzahn|Medentika|Ti-Base|Carl Zeiss|Zeiss|PROergo|TotalFill|IPS e\.max|e\.max|Katana|Tooth Mousse|iTero|Leica|Green X|Freecorder|\b3M\b|\bSPA\b/i;

function makeRequirement(
	overrides: Partial<PlanStageMaterialRequirement> & Pick<PlanStageMaterialRequirement, "id" | "materialName">,
): PlanStageMaterialRequirement {
	return {
		order804nCode: "A16.07.002.010",
		procedureName: "Восстановление зуба пломбой",
		quantityRequired: 1,
		unitOfMeasure: "шт.",
		unitCostRub: 999,
		unitCostKopecks: toExactKopecks(0),
		totalCostRub: 999,
		totalCostKopecks: toExactKopecks(0),
		isDeficit: false,
		deficitQuantity: 0,
		...overrides,
	};
}

function makeSummary(
	items: readonly PlanStageMaterialRequirement[],
	overrides?: Partial<StageMaterialCostSummary>,
): StageMaterialCostSummary {
	return {
		stageNumber: 1,
		stageTitle: "Терапия",
		items,
		totalMaterialsCostKopecks: toExactKopecks(0),
		totalMaterialsCostRub: 999,
		serviceRevenueKopecks: toExactKopecks(0),
		serviceRevenueRub: 999,
		grossMarginKopecks: toExactKopecks(0),
		grossMarginRub: 999,
		marginPercent: 0,
		hasDeficit: false,
		deficitCount: 0,
		...overrides,
	};
}

describe("Wave 8 — TreatmentPlanStageMaterialsAccordion kopecks formatting", () => {
	it("renders zero kopecks honestly as 0,00 ₽ and ignores stale unitCostRub", () => {
		const zeroRow = makeRequirement({
			id: "mat-zero",
			materialName: "Композит светоотверждаемый",
			unitCostKopecks: toExactKopecks(0),
			totalCostKopecks: toExactKopecks(0),
			unitCostRub: 999,
			totalCostRub: 999,
		});
		const html = renderToStaticMarkup(
			<TreatmentPlanStageMaterialsAccordion
				showMaterials={true}
				setShowMaterials={() => {}}
				presentationMaterials={[zeroRow]}
				materialSummary={makeSummary([zeroRow], { marginPercent: 0 })}
			/>,
		);

		assert.ok(html.includes("0,00\u00A0₽"), "Expected honest 0,00 ₽ formatting from kopecks");
		assert.ok(html.includes("0%"), "Expected honest 0% margin formatting");
		assert.equal(html.includes("999"), false, "Must never fall back to or display stale *Rub fields");
		assert.equal(html.includes("NaN"), false);
		assert.ok(html.includes("tabular-nums"), "Numeric cells must preserve tabular-nums");
	});

	it("renders exact kopecks including negative gross margin and non-finite fallback", () => {
		const pricedRow = makeRequirement({
			id: "mat-priced",
			materialName: "Имплантат титановый",
			unitCostKopecks: toExactKopecks(123450),
			totalCostKopecks: toExactKopecks(246900),
			unitCostRub: 777,
			totalCostRub: 777,
		});
		const html = renderToStaticMarkup(
			<TreatmentPlanStageMaterialsAccordion
				showMaterials={true}
				setShowMaterials={() => {}}
				presentationMaterials={[pricedRow]}
				materialSummary={makeSummary([pricedRow], {
					totalMaterialsCostKopecks: toExactKopecks(246900),
					serviceRevenueKopecks: toExactKopecks(196900),
					grossMarginKopecks: toExactKopecks(-50000),
					marginPercent: -25.4,
				})}
			/>,
		);

		assert.ok(html.includes("1\u00A0234,50\u00A0₽"), `Expected 1 234,50 ₽, got snippet: ${html.slice(0, 600)}`);
		assert.ok(html.includes("2\u00A0469,00\u00A0₽"));
		assert.ok(html.includes("1\u00A0969,00\u00A0₽"));
		assert.ok(html.includes("−500,00\u00A0₽"), "Expected typographic minus for negative margin");
		assert.ok(html.includes("-25.4%"));
		assert.equal(html.includes("777"), false);
	});

	it("renders 'Цена не указана' instead of silent 0 ₽ for missing or non-finite values and flags incomplete total", () => {
		assert.equal(renderOptionalMoneyLabel(undefined), "Цена не указана");
		assert.equal(renderOptionalMoneyLabel(null), "Цена не указана");
		assert.equal(renderOptionalMoneyLabel(Number.NaN), "Цена не указана");
		assert.equal(renderOptionalMoneyLabel(Number.POSITIVE_INFINITY), "Цена не указана");
		assert.equal(renderOptionalMoneyLabel(0), "0,00\u00A0₽");
		assert.equal(renderOptionalMoneyLabel(0n), "0,00\u00A0₽");
		assert.equal(renderOptionalMoneyLabel(123450n), "1\u00A0234,50\u00A0₽");
		assert.equal(renderOptionalPercentLabel(undefined), "—");
		assert.equal(renderOptionalPercentLabel(null), "—");
		assert.equal(renderOptionalPercentLabel(Number.NaN), "—");
		assert.equal(renderOptionalPercentLabel(0), "0%");
		assert.equal(renderOptionalPercentLabel(72), "72%");

		const unpricedRow = makeRequirement({
			id: "mat-unpriced",
			materialName: "Расходник без закупочной цены",
			unitCostKopecks: Number.NaN,
			totalCostKopecks: Number.NaN,
		});
		const html = renderToStaticMarkup(
			<TreatmentPlanStageMaterialsAccordion
				showMaterials={true}
				setShowMaterials={() => {}}
				presentationMaterials={[unpricedRow]}
				materialSummary={makeSummary([unpricedRow], {
					totalMaterialsCostKopecks: toExactKopecks(0),
					marginPercent: Number.NaN,
				})}
			/>,
		);
		assert.ok(html.includes("Цена не указана"));
		assert.ok(html.includes("не указана закупочная цена у 1 позиции"));
		assert.ok(html.includes("(без цены: 1)"));
		assert.ok(html.includes("Списание в минус разрешено"));
		assert.equal(html.includes("NaN"), false);
		assert.equal(html.includes("999"), false);
	});

	it("renders collapsed header summary from kopecks without opening table", () => {
		const html = renderToStaticMarkup(
			<TreatmentPlanStageMaterialsAccordion
				showMaterials={false}
				setShowMaterials={() => {}}
				presentationMaterials={[makeRequirement({ id: "mat-1", materialName: "Композит" })]}
				materialSummary={makeSummary([], {
					totalMaterialsCostKopecks: toExactKopecks(123450),
					marginPercent: 72,
				})}
			/>,
		);

		assert.ok(html.includes("1\u00A0234,50\u00A0₽"));
		assert.ok(html.includes("72%"));
		assert.equal(html.includes("Валовая маржа:"), false);
	});

	it("uses human-readable stock labels for zero vs positive deficit without 'Дефицит'", () => {
		const emptyRow = makeRequirement({
			id: "mat-empty",
			materialName: "Протравочный гель",
			unitOfMeasure: "мл",
			inStockQuantity: 0,
			isDeficit: true,
			deficitQuantity: 1,
		});
		const lowRow = makeRequirement({
			id: "mat-low",
			materialName: "Аппликатор",
			unitOfMeasure: "шт.",
			inStockQuantity: 1,
			quantityRequired: 3,
			isDeficit: true,
			deficitQuantity: 2,
		});
		const html = renderToStaticMarkup(
			<TreatmentPlanStageMaterialsAccordion
				showMaterials={true}
				setShowMaterials={() => {}}
				presentationMaterials={[emptyRow, lowRow]}
				materialSummary={makeSummary([emptyRow, lowRow], {
					hasDeficit: true,
					deficitCount: 2,
				})}
			/>,
		);

		assert.ok(html.includes("Нет на складе (0 мл)"));
		assert.ok(html.includes("Мало (1 шт.)"));
		assert.ok(
			html.includes(
				"Некоторых материалов не хватает на складе — списание в минус разрешено, приём не блокируется.",
			),
		);
		assert.equal(html.includes("Дефицит"), false);
	});
});

describe("Wave 8 — Brand hygiene across W8 presets and tech maps", () => {
	it("optimumSurgeryItems, premiumPreset, standardOrthoItems, and standardPreset stage metadata/s2 contain zero brands", () => {
		const optimumSurgery = getOptimumSurgeryItems();
		const premiumStages = getPremiumPresetStages();
		const standardOrtho = getStandardOrthoItems();
		const [stdStage1, stdStage2, stdStage3] = getStandardPresetStages();

		assert.ok(optimumSurgery.length > 0);
		assert.equal(premiumStages.length, 3);
		assert.ok(standardOrtho.length > 0);

		const stringsToAudit: string[] = [];
		for (const item of [...optimumSurgery, ...standardOrtho, ...stdStage2.items, ...stdStage3.items]) {
			stringsToAudit.push(item.name, item.materials ?? "");
		}
		for (const stage of premiumStages) {
			stringsToAudit.push(stage.title, stage.subtitle ?? "", stage.clinicalGoal ?? "");
			for (const item of stage.items) {
				stringsToAudit.push(item.name, item.materials ?? "");
			}
		}
		for (const stage of [stdStage1, stdStage2, stdStage3]) {
			stringsToAudit.push(stage.title, stage.subtitle ?? "", stage.clinicalGoal ?? "");
		}

		for (const text of stringsToAudit) {
			assert.equal(
				FORBIDDEN_BRAND_RE.test(text),
				false,
				`Forbidden brand leaked in preset output: "${text}"`,
			);
		}
	});

	it("IMPLANT_PLACEMENT_TECH_MAP, HYGIENE_TECH_MAP, and SURGERY_EXTRACTION_TECH_MAP contain zero brands", () => {
		for (const map of [IMPLANT_PLACEMENT_TECH_MAP, HYGIENE_TECH_MAP, SURGERY_EXTRACTION_TECH_MAP]) {
			const texts = [
				map.title,
				map.description ?? "",
				...map.items.flatMap((i) => [i.materialName, i.description ?? ""]),
			];
			for (const text of texts) {
				assert.equal(
					FORBIDDEN_BRAND_RE.test(text),
					false,
					`Forbidden brand leaked in tech map ${map.id}: "${text}"`,
				);
			}
		}
	});
});
