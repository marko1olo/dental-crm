import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { ChairsideSurgeryHubModal } from "../ChairsideSurgeryHubModal.js";
import { buildImplantBatchPayload, submitSurgeryToApi } from "../surgeryHubApi.js";
import { calculateSurgeryFinancials, SURGERY_SCENARIOS } from "../surgeryCatalogData.js";
import { useSurgeryHubState } from "../useSurgeryHubState.js";
import { setRuntimeDemoMode } from "../../../lib/demoMode.js";

describe("Surgery Hub Inline & Clinical Contracts (Zero-Bloat, Graft/Price Honesty)", () => {
	let origFetch: typeof globalThis.fetch;

	beforeEach(() => {
		origFetch = globalThis.fetch;
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
	});

	it("1. ChairsideSurgeryHubModal renders implant workstation cleanly with unlocked Primary CTA", () => {
		assert.equal(Object.keys(SURGERY_SCENARIOS).length, 4);
		const html = renderToString(
			React.createElement(ChairsideSurgeryHubModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "11111111-1111-4111-8111-111111111111",
				patientName: "Тестовый Пациент",
				initialScenario: "implant",
				initialTooth: 46,
			}),
		);
		assert.ok(html.includes("Хирургический хаб"), "Must render Surgery Hub heading");
		assert.ok(html.includes("Паспорт имплантации"), "Must render Implant Passport subtitle");
		assert.ok(html.includes("Тестовый Пациент"), "Must render patient name");
		assert.ok(!html.includes('disabled=""'), "Primary CTA must remain unlocked");
	});

	it("2. Default implant state leaves boneGraft, membrane & suture empty ('') and batch payload never multiplies op-level consumables", () => {
		let latestState: ReturnType<typeof useSurgeryHubState> | null = null;
		function Harness() {
			latestState = useSurgeryHubState({
				isOpen: true,
				onClose: () => {},
				patientId: "11111111-1111-4111-8111-111111111111",
				patientName: "Пациент Имплант",
				initialScenario: "implant",
				initialTooth: 46,
			});
			return React.createElement("div", null, latestState.activeScenario);
		}

		renderToString(React.createElement(Harness));
		assert.ok(latestState !== null, "Hook state must initialize during SSR probe");

		assert.equal(latestState.selectedGraft, "", "Implant scenario must NOT preselect bone graft by default");
		assert.equal(latestState.selectedMembrane, "", "Implant scenario must NOT preselect membrane by default");
		assert.equal(latestState.selectedSuture, "", "Implant scenario must NOT preselect suture by default");

		const batchPayload = buildImplantBatchPayload({
			patientId: "11111111-1111-4111-8111-111111111111",
			teethToProcess: [36, 46, 47],
			getToothSpec: latestState.getToothSpec,
			implantBrand: "Osstem",
			inventoryItemId: undefined,
			boneDensity: "D2",
			isGuidedSurgery: false,
			guidedSleeveDiameterMm: 5,
			guidedSleeveOffsetMm: 2,
			surgicalGuideTemplateId: "",
			selectedGraft: "",
			selectedMembrane: "",
			selectedSuture: "",
			diaryText: "Протокол",
			idempotencyKey: "22222222-2222-4222-8222-222222222222",
			dateIso: "2026-05-01T10:00:00.000Z",
		});

		assert.equal(batchPayload.boneGraftMaterial, null);
		assert.equal(batchPayload.membraneUsed, null);
		assert.equal(batchPayload.sutureMaterial, null);
		assert.equal(batchPayload.installations.length, 3);
		for (const item of batchPayload.installations) {
			assert.equal("boneGraftMaterial" in item, false, "Batch items must not blindly clone root consumables");
			assert.equal("membraneUsed" in item, false);
		}
	});

	it("3. calculateSurgeryFinancials prioritizes live pricelist price over hardcoded default and ignores empty suture/graft", () => {
		setRuntimeDemoMode(true);
		try {
			const fin = calculateSurgeryFinancials({
				scenario: "implant",
				implantBrand: "Osstem",
				graftName: "",
				membraneName: "",
				sutureName: "",
				overrideOperationPriceRub: 61500,
			});
			assert.equal(fin.operationPriceRub, 61500);
			assert.equal(fin.operationPriceKopecks, 6150000);
			assert.equal(fin.consumablesCostRub, 1550, "Unselected suture/graft/membrane must add 0 ₽ beyond base sterile kit");
			assert.equal(fin.implantCostRub, 12500);
			assert.equal(fin.implantCostKopecks, 1250000);
			assert.equal(fin.doctorGrossMarginKopecks, 6150000 - 1250000 - 155000);
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("4. Mandate 8bi: calculateSurgeryFinancials leaks zero fabricated costs/prices/margins in production mode", () => {
		setRuntimeDemoMode(false);
		try {
			const finImplantDefault = calculateSurgeryFinancials({
				scenario: "implant",
				implantBrand: "Osstem",
				sutureName: "ПГА 4-0",
				graftName: "Ксеногенный гранулят 0.5 см³",
				membraneName: "Резорбируемая коллагеновая мембрана 16×22 мм",
			});
			assert.equal(finImplantDefault.operationPriceRub, 0);
			assert.equal(finImplantDefault.operationPriceKopecks, 0);
			assert.equal(finImplantDefault.implantCostRub, 0);
			assert.equal(finImplantDefault.implantCostKopecks, 0);
			assert.equal(finImplantDefault.consumablesCostRub, 0);
			assert.equal(finImplantDefault.consumablesCostKopecks, 0);
			assert.equal(finImplantDefault.doctorGrossMarginRub, 0);
			assert.equal(finImplantDefault.doctorGrossMarginKopecks, 0);

			const finImplantLivePrice = calculateSurgeryFinancials({
				scenario: "implant",
				implantBrand: "Osstem",
				overrideOperationPriceRub: 61500,
			});
			assert.equal(finImplantLivePrice.operationPriceRub, 61500);
			assert.equal(finImplantLivePrice.operationPriceKopecks, 6150000);
			assert.equal(finImplantLivePrice.implantCostKopecks, 0);
			assert.equal(finImplantLivePrice.consumablesCostKopecks, 0);
			assert.equal(finImplantLivePrice.doctorGrossMarginKopecks, 0);

			const finSinus = calculateSurgeryFinancials({ scenario: "sinus_gbr" });
			assert.equal(finSinus.operationPriceKopecks, 0);
			assert.equal(finSinus.consumablesCostKopecks, 0);
			assert.equal(finSinus.doctorGrossMarginKopecks, 0);

			const finExtraction = calculateSurgeryFinancials({ scenario: "extraction" });
			assert.equal(finExtraction.operationPriceKopecks, 0);
			assert.equal(finExtraction.consumablesCostKopecks, 0);
			assert.equal(finExtraction.doctorGrossMarginKopecks, 0);
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("5. Batch33: submitSurgeryToApi omits defaultPriceRub in prod and parses unresolvedServices/messageRu", async () => {
		const capturedBodies: Array<Record<string, unknown>> = [];
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			const parsed = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
			capturedBodies.push(parsed);
			return new Response(
				JSON.stringify({
					success: true,
					unresolvedServices: [{ code: SURGERY_SCENARIOS.extraction.serviceCode, nameRu: "Удаление" }],
					messageRu: "Протокол операции сохранён. Для выставления счёта укажите цены в прайсе или в счёте вручную.",
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const emptySpec = () => ({
			diameterMm: 0,
			lengthMm: 0,
			torqueNcm: 0,
			isqValue: 0,
			capType: "" as const,
			lotNumber: "",
			serialNumber: "",
			catalogArticle: "",
		});

		setRuntimeDemoMode(false);
		try {
			const resProd = await submitSurgeryToApi({
				targetId: "11111111-1111-4111-8111-111111111111",
				activeScenario: "extraction",
				scenarioConfig: SURGERY_SCENARIOS.extraction,
				toothFdi: 36,
				teethToProcess: [36],
				getToothSpec: emptySpec,
				implantBrandId: "",
				effectiveInventoryItemId: undefined,
				isGuidedSurgery: false,
				guidedSleeveDiameterMm: 5,
				guidedSleeveOffsetMm: 2,
				surgicalGuideTemplateId: "",
				selectedGraft: "",
				selectedMembrane: "",
				selectedSuture: "",
				diaryText: "Протокол удаления на Дне 1 без прайса.",
				baseLot: "",
				dateIso: "2026-05-01T10:00:00.000Z",
				inventoryOverdraftActive: false,
			});
			assert.equal(resProd.ok, true);
			assert.equal(resProd.unresolvedServicesCount, 1);
			assert.ok(resProd.messageRu?.includes("Протокол операции сохранён"));
			const prodServices = capturedBodies[0]?.services as Array<{ priceRub?: number }>;
			assert.equal(prodServices[0]?.priceRub, 0, "Prod must NOT send defaultPriceRub");
			assert.notEqual(prodServices[0]?.priceRub, SURGERY_SCENARIOS.extraction.defaultPriceRub);
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const resDemo = await submitSurgeryToApi({
				targetId: "11111111-1111-4111-8111-111111111111",
				activeScenario: "extraction",
				scenarioConfig: SURGERY_SCENARIOS.extraction,
				toothFdi: 36,
				teethToProcess: [36],
				getToothSpec: emptySpec,
				implantBrandId: "",
				effectiveInventoryItemId: undefined,
				isGuidedSurgery: false,
				guidedSleeveDiameterMm: 5,
				guidedSleeveOffsetMm: 2,
				surgicalGuideTemplateId: "",
				selectedGraft: "",
				selectedMembrane: "",
				selectedSuture: "",
				diaryText: "Демо-протокол удаления.",
				baseLot: "",
				dateIso: "2026-05-01T10:00:00.000Z",
				inventoryOverdraftActive: false,
			});
			assert.equal(resDemo.ok, true);
			const demoServices = capturedBodies[1]?.services as Array<{ priceRub?: number }>;
			assert.equal(demoServices[0]?.priceRub, SURGERY_SCENARIOS.extraction.defaultPriceRub);
		} finally {
			setRuntimeDemoMode(null);
		}
	});
});
