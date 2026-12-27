/**
 * studioPlanCode804nHydration.test.tsx — Регрессионный тест стыка PG18 -> Студия планов:
 * UUID priceId не должен затирать code804n/serviceCode и скрывать аккордеон материалов (0px).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildStagesFromRemotePlan,
	parseRemotePlanItem,
} from "../studioModules/useStudioPlanLifecycle";
import { hydrateRawPlanItem } from "../persistence/rawItemHydrator";
import { StudioTiersAndStagesTab } from "../studioTabs/StudioTiersAndStagesTab";
import type { TreatmentPlanTier } from "../treatmentPlanTypes";

const UUID_PRICE_ID = "01945000-0000-7000-8000-000000000abc";
const PLAN_ID = "22222222-2222-4222-8222-222222222222";

const zeroStockInventory = [
	{
		id: "inv-comp-1",
		name: "Светоотверждаемый нанокомпозит",
		stockQuantity: 0,
		criticalThreshold: 2,
		unitCostKopecks: 250000,
	},
] as const;

describe("Studio plan code804n hydration (PG18 UUID priceId regression)", () => {
	it("parseRemotePlanItem preserves trimmed code804n and serviceCode alongside UUID priceId", () => {
		const parsed = parseRemotePlanItem({
			id: "item-uuid-1",
			phase: 1,
			toothNumber: 16,
			priceId: UUID_PRICE_ID,
			serviceCode: "  SRV-FILL-10  ",
			code804n: "  A16.07.002.010  ",
			name: "Восстановление зуба пломбой",
			price: 6500,
			quantity: 1,
		});
		assert.ok(parsed);
		assert.equal(parsed.priceId, UUID_PRICE_ID);
		assert.equal(parsed.serviceCode, "SRV-FILL-10");
		assert.equal(parsed.code804n, "A16.07.002.010");

		const blankCodes = parseRemotePlanItem({
			id: "item-blank-1",
			priceId: UUID_PRICE_ID,
			serviceCode: "   ",
			code804n: "   ",
		});
		assert.ok(blankCodes);
		assert.equal("serviceCode" in blankCodes, false);
		assert.equal("code804n" in blankCodes, false);

		assert.equal(parseRemotePlanItem(null), null);
		assert.equal(parseRemotePlanItem("bad"), null);
	});

	it("buildStagesFromRemotePlan resolves code804n before serviceCode and UUID priceId", () => {
		const parsedItem = parseRemotePlanItem({
			id: "item-uuid-1",
			phase: 1,
			toothNumber: 16,
			priceId: UUID_PRICE_ID,
			serviceCode: "SRV-FILL-10",
			code804n: "A16.07.002.010",
			name: "Восстановление зуба пломбой",
			price: 6500,
			quantity: 1,
		});
		assert.ok(parsedItem);

		const stages = buildStagesFromRemotePlan({
			id: PLAN_ID,
			status: "Approved",
			stages: [{ id: "st-1", stageName: "Терапия", stageOrder: 1, completionPercentage: 0 }],
			items: [parsedItem],
		});
		assert.equal(stages.length, 1);
		const item = stages[0]?.items[0];
		assert.ok(item);
		assert.equal(item.priceId, UUID_PRICE_ID);
		assert.equal(item.code804n, "A16.07.002.010");
		assert.equal(item.serviceCode, "SRV-FILL-10");

		const fallbackToServiceCode = buildStagesFromRemotePlan({
			id: PLAN_ID,
			items: [
				{
					id: "item-2",
					phase: 1,
					priceId: UUID_PRICE_ID,
					serviceCode: "A16.07.002.010",
					code804n: "   ",
					name: "Пломба",
					price: 5000,
					quantity: 1,
				},
			],
		});
		assert.equal(fallbackToServiceCode[0]?.items[0]?.code804n, "A16.07.002.010");

		const legacyCodeInPriceId = buildStagesFromRemotePlan({
			id: PLAN_ID,
			items: [
				{
					id: "item-3",
					phase: 1,
					priceId: "A16.07.002.001",
					name: "Пломба (устаревший формат)",
					price: 4500,
					quantity: 1,
				},
			],
		});
		assert.equal(legacyCodeInPriceId[0]?.items[0]?.code804n, "A16.07.002.001");
		assert.equal(legacyCodeInPriceId[0]?.items[0]?.serviceCode, "A16.07.002.001");
	});

	it("StudioTiersAndStagesTab renders materials accordion for hydrated UUID priceId item and respects RBAC", () => {
		const parsedItem = parseRemotePlanItem({
			id: "item-uuid-render",
			phase: 1,
			toothNumber: 16,
			priceId: UUID_PRICE_ID,
			serviceCode: "SRV-FILL-10",
			code804n: "A16.07.002.010",
			name: "Восстановление зуба пломбой",
			price: 6500,
			quantity: 1,
		});
		assert.ok(parsedItem);

		const stages = buildStagesFromRemotePlan({
			id: PLAN_ID,
			status: "Approved",
			stages: [{ id: "st-1", stageName: "Терапия", stageOrder: 1, completionPercentage: 0 }],
			items: [parsedItem],
		});
		const tier: TreatmentPlanTier = {
			tierId: "optimum",
			title: "Оптимум",
			subtitle: "Рекомендуемый план",
			isRecommended: true,
			totalRub: 6500,
			totalKopecks: 650000,
			warrantyYears: 3,
			stages,
		};

		const ownerHtml = renderToStaticMarkup(
			React.createElement(StudioTiersAndStagesTab, {
				computedTiers: [tier],
				activeTier: tier,
				selectedTierId: "optimum",
				onSelectTierId: () => {},
				expandedStageId: "st-1",
				onToggleExpandStage: () => {},
				onSelectDiagnosisPreset: () => {},
				onResetToCanonical: () => {},
				isExpressMode: false,
				treatmentPlanId: PLAN_ID,
				userRole: "owner",
				clinicMode: "small_clinic",
				inventoryItems: zeroStockInventory,
				initialMaterialsExpanded: true,
			}),
		);
		assert.ok(ownerHtml.includes("stage-materials-economics-1"));
		assert.ok(ownerHtml.includes("Расход материалов и себестоимость"));
		assert.ok(ownerHtml.includes("Нет на складе (0 г)"));

		const doctorHtml = renderToStaticMarkup(
			React.createElement(StudioTiersAndStagesTab, {
				computedTiers: [tier],
				activeTier: tier,
				selectedTierId: "optimum",
				onSelectTierId: () => {},
				expandedStageId: "st-1",
				onToggleExpandStage: () => {},
				onSelectDiagnosisPreset: () => {},
				onResetToCanonical: () => {},
				isExpressMode: false,
				treatmentPlanId: PLAN_ID,
				userRole: "doctor",
				clinicMode: "small_clinic",
				inventoryItems: zeroStockInventory,
				initialMaterialsExpanded: true,
			}),
		);
		assert.equal(doctorHtml.includes("stage-materials-economics-1"), false);

		// Negative edge: UUID with no serviceCode/code804n renders 0px materials section cleanly
		const unmappedStages = buildStagesFromRemotePlan({
			id: PLAN_ID,
			status: "Draft",
			stages: [{ id: "st-u", stageName: "Индивидуально", stageOrder: 1, completionPercentage: 0 }],
			items: [{ id: "it-u", phase: 1, priceId: UUID_PRICE_ID, name: "Индивидуальная услуга", price: 3000, quantity: 1 }],
		});
		const unmappedTier: TreatmentPlanTier = { ...tier, stages: unmappedStages, totalRub: 3000, totalKopecks: 300000 };
		const unmappedHtml = renderToStaticMarkup(
			React.createElement(StudioTiersAndStagesTab, {
				computedTiers: [unmappedTier],
				activeTier: unmappedTier,
				selectedTierId: "optimum",
				onSelectTierId: () => {},
				expandedStageId: "st-u",
				onToggleExpandStage: () => {},
				onSelectDiagnosisPreset: () => {},
				onResetToCanonical: () => {},
				isExpressMode: false,
				treatmentPlanId: PLAN_ID,
				userRole: "owner",
				clinicMode: "small_clinic",
				inventoryItems: zeroStockInventory,
				initialMaterialsExpanded: true,
			}),
		);
		assert.equal(unmappedHtml.includes("stage-materials-economics-1"), false);
	});

	it("hydrateRawPlanItem prioritizes code804n and serviceCode over UUID priceId", () => {
		const hydrated = hydrateRawPlanItem(
			{
				id: "raw-1",
				toothNumber: 16,
				priceId: UUID_PRICE_ID,
				serviceCode: "SRV-FILL-10",
				code804n: "A16.07.002.010",
				name: "Восстановление зуба пломбой",
				price: 6500,
				quantity: 1,
				phase: 1,
			},
			0,
			1,
		);
		assert.equal(hydrated.priceId, UUID_PRICE_ID);
		assert.equal(hydrated.serviceCode, "SRV-FILL-10");
		assert.equal(hydrated.code804n, "A16.07.002.010");

		const codeOnly = hydrateRawPlanItem(
			{
				id: "raw-2",
				priceId: UUID_PRICE_ID,
				code804n: "A16.07.002.010",
				name: "Пломба",
				price: 6000,
				phase: 1,
			},
			0,
			1,
		);
		assert.equal(codeOnly.code804n, "A16.07.002.010");
		assert.equal(codeOnly.serviceCode, "A16.07.002.010");
		assert.equal(codeOnly.priceId, UUID_PRICE_ID);

		const legacy = hydrateRawPlanItem(
			{
				id: "raw-3",
				priceId: "A16.07.002.001::Лечение кариеса",
				price: 5000,
				phase: 1,
			},
			0,
			1,
		);
		assert.equal(legacy.code804n, "A16.07.002.001");
		assert.equal(legacy.serviceCode, "A16.07.002.001");
		assert.equal(legacy.name, "Лечение кариеса");

		const uncoded = hydrateRawPlanItem(
			{
				id: "raw-4",
				name: "Консультация",
				price: 1500,
				phase: 1,
			},
			0,
			1,
		);
		assert.equal(uncoded.code804n, "");
		assert.equal(uncoded.serviceCode, "");
		assert.equal(uncoded.category, "Терапия");
	});
});
