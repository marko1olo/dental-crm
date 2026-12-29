import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEMO_SHOWCASE_ORG_ID, generateUuidV7 } from "@dental/shared";
import { parseOrthoData, extractOrthoRecord, calculateNextDate } from "../routes/orthodontics/helpers.js";
import {
	archwireChangePayloadSchema,
	issueAlignerSetSchema,
	stageAdvanceSchema,
	type OrthodonticProgressRecord,
} from "../routes/orthodontics/types.js";
import { ORTHODONTIC_BOM_LINKS, ORTHODONTIC_QUICK_PRESETS, generateOrthodonticSoapNote } from "@dental/shared";
import { resolveOrthoServicePrice, resolveOrthoMaterialCost } from "../routes/orthodontics/orthoPricelistResolver.js";

describe("Domain 3 Red Team Fixer Surgeon: Orthodontics & Bite Persistence", () => {
	it("1. Парсер и экстрактор орто-прогресса восстанавливают все параметры прикуса (Bite Hydration)", () => {
		const rawProfileData = {
			angleClass: "class_2_div_1",
			verticalBite: "deep",
			overjetMm: 5.5,
			overbitePercent: 60,
			anbAngle: 5.2,
			skeletalClass: "II",
			treatmentPlanId: generateUuidV7(),
			upperArchwire: "CuNiTi 17x25 (ВЧ)",
			lowerArchwire: "CuNiTi 17x25 (НЧ)",
			archwire: "CuNiTi 17x25 (ВЧ) / CuNiTi 17x25 (НЧ)",
			currentStage: 3,
			applianceCategory: "brackets",
			applianceName: "Damon Q2 (Металл, .022)",
		};

		const parsed = parseOrthoData(rawProfileData);
		assert.ok(parsed, "parseOrthoData обязан вернуть объект прогресса");
		assert.equal(parsed.angleClass, "class_2_div_1");
		assert.equal(parsed.verticalBite, "deep");
		assert.equal(parsed.overjetMm, 5.5);
		assert.equal(parsed.overbitePercent, 60);
		assert.equal(parsed.anbAngle, 5.2);
		assert.equal(parsed.skeletalClass, "II");
		assert.equal(parsed.treatmentPlanId, rawProfileData.treatmentPlanId);

		// Проверка алиаса extractOrthoRecord
		const extracted = extractOrthoRecord(rawProfileData);
		assert.deepEqual(extracted, parsed, "extractOrthoRecord обязан быть строго эквивалентен parseOrthoData");
	});

	it("2. Zod-схемы валидируют параметры прикуса и treatmentPlanId", () => {
		const planId = generateUuidV7();

		// archwireChangePayloadSchema
		const validWireChange = archwireChangePayloadSchema.safeParse({
			material: "CuNiTi",
			section: "17x25",
			arch: "both",
			isWireChange: true,
			angleClass: "class_1",
			verticalBite: "normal",
			overjetMm: 2.0,
			overbitePercent: 30,
			anbAngle: 2.5,
			skeletalClass: "I",
			treatmentPlanId: planId,
		});
		assert.ok(validWireChange.success, "Схема смены дуги обязана принимать валидные параметры прикуса");
		assert.equal(validWireChange.data.treatmentPlanId, planId);

		// issueAlignerSetSchema
		const validAlignerSet = issueAlignerSetSchema.safeParse({
			alignerCount: 2,
			wearDaysPerAligner: 14,
			totalAligners: 24,
			angleClass: "class_2_div_2",
			verticalBite: "deep",
			overjetMm: 1.5,
			overbitePercent: 70,
			treatmentPlanId: planId,
		});
		assert.ok(validAlignerSet.success, "Схема выдачи сета элайнеров обязана принимать параметры прикуса");
		assert.equal(validAlignerSet.data.angleClass, "class_2_div_2");

		// stageAdvanceSchema
		const validStageAdvance = stageAdvanceSchema.safeParse({
			nextStage: 4,
			stageTitle: "Рабочий этап торка",
			angleClass: "class_3",
			verticalBite: "cross",
			treatmentPlanId: planId,
		});
		assert.ok(validStageAdvance.success, "Схема перехода этапа обязана принимать параметры прикуса");
		assert.equal(validStageAdvance.data.verticalBite, "cross");
	});

	it("3. Исправление кода Минздрава 804н в технологической карте BOM для Damon Q2", () => {
		const damonBom = ORTHODONTIC_BOM_LINKS.find((b) => b.id === "def-link-ortho-brackets-damon");
		assert.ok(damonBom, "Шаблон BOM def-link-ortho-brackets-damon обязан присутствовать в каталоге");
		assert.equal(
			damonBom.service804nCode,
			"A16.07.048",
			"Код 804н для фиксации брекет-системы Damon Q2 обязан быть A16.07.048 (ортодонтическая коррекция с применением брекет-систем)",
		);
	});

	it("4. Расчет планового перехода и длительности ношения элайнеров (calculateNextDate)", () => {
		const nextDate = calculateNextDate(28);
		assert.ok(nextDate, "Дата следующего визита обязана рассчитываться");
		assert.match(nextDate, /^\d{4}-\d{2}-\d{2}$/, "Формат даты обязан быть YYYY-MM-DD (ISO)");
	});

	it("5. Резолвер цен прейскуранта возвращает null в проде и fallback строго под двойным демо-замком (Мандат 8bm/8bi)", async () => {
		const prevDemo = process.env.DENTE_DEMO_MODE;
		const prevNodeEnv = process.env.NODE_ENV;
		process.env.DENTE_DEMO_MODE = "1";
		process.env.NODE_ENV = "test";
		try {
			// Non-demo org MUST return null/0n even when DENTE_DEMO_MODE=1
			const prodPrice = await resolveOrthoServicePrice({
				organizationId: generateUuidV7(),
				serviceCode: "A16.07.048.001",
				defaultServiceName: "Активация брекет-системы и замена ортодонтических дуг (ВЧ + НЧ)",
				fallbackPriceRub: 4000,
			});
			assert.equal(prodPrice.serviceCode, "A16.07.048.001");
			assert.equal(prodPrice.priceRub, null);
			assert.equal(prodPrice.priceKopecks, null);
			assert.equal(prodPrice.amountKopecks, null);
			assert.equal(prodPrice.isPricelistMatch, false);
			assert.equal(prodPrice.requiresManualPricing, true);

			const prodMaterial = await resolveOrthoMaterialCost({
				organizationId: generateUuidV7(),
				itemNamePattern: "CuNiTi",
				fallbackCostRub: 1200,
			});
			assert.equal(prodMaterial.unitCostRub, 0);
			assert.equal(prodMaterial.unitCostKopecks, 0n);
			assert.equal(prodMaterial.isInventoryMatch, false);

			// Double-locked demo org returns exact BIGINT kopecks fallback when catalog row is absent
			const demoPrice = await resolveOrthoServicePrice({
				organizationId: DEMO_SHOWCASE_ORG_ID,
				serviceCode: "ZZZ.DEMO.ABSENT.001",
				defaultServiceName: "Демо-активация брекет-системы",
				fallbackPriceRub: 4000,
			});
			assert.equal(demoPrice.priceRub, 4000);
			assert.equal(demoPrice.priceKopecks, 400000n, "4000 руб обязаны транслироваться в 400 000 копеек (bigint)");
			assert.equal(demoPrice.isPricelistMatch, false);
			assert.equal(demoPrice.requiresManualPricing, false);

			const demoMaterial = await resolveOrthoMaterialCost({
				organizationId: DEMO_SHOWCASE_ORG_ID,
				itemNamePattern: "ZZZ_DEMO_ABSENT_WIRE",
				fallbackCostRub: 1200,
			});
			assert.equal(demoMaterial.unitCostRub, 1200);
			assert.equal(demoMaterial.unitCostKopecks, 120000n, "1200 руб себестоимости обязаны транслироваться в 120 000 копеек (bigint)");
			assert.equal(demoMaterial.isInventoryMatch, false);
		} finally {
			if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE; else process.env.DENTE_DEMO_MODE = prevDemo;
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
		}
	});

	it("6. Расширенные технологические карты BOM для ретейнера (A16.07.046), дуг SS/TMA, эластиков", () => {
		const retainerLinks = ORTHODONTIC_BOM_LINKS.filter((b) => b.service804nCode === "A16.07.046");
		assert.ok(retainerLinks.length >= 2, "Для ретейнера A16.07.046 обязаны быть карты проволоки и композита");
		assert.ok(retainerLinks.some((l) => l.inventoryItemId === "mat-ortho-retainer-wire"));
		assert.ok(retainerLinks.some((l) => l.inventoryItemId === "mat-composite-flow-ortho"));

		const archwireLinks = ORTHODONTIC_BOM_LINKS.filter((b) => b.service804nCode === "A16.07.048");
		assert.ok(archwireLinks.some((l) => l.inventoryItemId === "mat-archwire-ss-019x025"), "BOM обязан содержать стальную дугу SS");
		assert.ok(archwireLinks.some((l) => l.inventoryItemId === "mat-archwire-tma-017x025"), "BOM обязан содержать дугу TMA");
		assert.ok(archwireLinks.some((l) => l.inventoryItemId === "mat-power-chain"), "BOM обязан содержать Power Chain");
		assert.ok(archwireLinks.some((l) => l.inventoryItemId === "mat-elastics-intermaxillary"), "BOM обязан содержать эластики");
	});

	it("7. Клинические 1-клик пресеты ретейнера и микровинтов TAD соответствуют номенклатуре 804н", () => {
		const debonding = ORTHODONTIC_QUICK_PRESETS.find((p) => p.id === "debonding");
		assert.ok(debonding, "Пресет debonding обязан присутствовать");
		assert.equal(debonding.code804n, "A16.07.046", "Снятие брекетов и ретейнер обязаны ссылаться на A16.07.046");

		const retainerRepair = ORTHODONTIC_QUICK_PRESETS.find((p) => p.id === "retainer_repair");
		assert.ok(retainerRepair, "Пресет retainer_repair обязан присутствовать");
		assert.equal(retainerRepair.code804n, "A16.07.046");
		assert.ok(retainerRepair.label.includes("A16.07.046"));

		const tad = ORTHODONTIC_QUICK_PRESETS.find((p) => p.id === "tad_placement");
		assert.ok(tad, "Пресет tad_placement обязан присутствовать");
		assert.equal(tad.code804n, "A16.07.054");
		assert.notEqual(tad.code804n, "A16.07.093", "A16.07.093 — фиксация внутриканального штифта, не микровинт");
		assert.ok(tad.label.includes("A16.07.054"));
	});

	it("8. Генератор ортодонтического SOAP протокола автоматически выставляет коды A16.07.046 и A16.07.054", () => {
		const retainerSoap = generateOrthodonticSoapNote({
			bracketSystem: "damon_q2",
			selectedActions: ["debonding"],
		});
		assert.ok(retainerSoap.includes("A16.07.046"), "SOAP протокол снятия обязан содержать код A16.07.046");

		const tadSoap = generateOrthodonticSoapNote({
			bracketSystem: "damon_q2",
			selectedActions: ["tad_placement"],
		});
		assert.ok(tadSoap.includes("A16.07.054"), "SOAP протокол микровинтов обязан содержать код A16.07.054");
		assert.equal(tadSoap.includes("A16.07.093"), false, "A16.07.093 не должен подставляться для микровинта");
	});
});
