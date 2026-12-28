import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	orthodonticCard043_1uPayloadSchema,
	type OrthodonticCard043_1uPayload,
} from "@dental/shared";
import {
	OrthodonticPatientCardForm,
	buildOrthodonticCardPayload,
} from "../components/documents/forms/OrthodonticPatientCardForm.js";
import {
	buildCanonicalFallbackBomRules,
	buildCanonicalFallbackWarehouseItems,
} from "../components/inventory/bomModules/materialBomFallbacks.js";
import { printThermalReceipt } from "../lib/hardwarePrinting/thermalReceiptPrinter.js";
import type { FiscalReceiptPrintPayload } from "../services/hardware/hardwareTypes.js";

const BASE_RECEIPT: FiscalReceiptPrintPayload = {
	clinicName: "ООО «Тестовая клиника»",
	cashierFullName: "Иванова Анна Сергеевна",
	operationType: "income",
	items: [
		{
			name: "Гарантийная коррекция пломбы",
			priceRub: 0,
			quantity: 1,
			amountRub: 0,
			vatRate: "vat_none",
			paymentMethod: "full_payment",
			paymentSubject: "service",
		},
	],
	totalRub: 0,
	taxationSystem: "usn_income",
	taxDeductionCategory: "code_1_standard",
};

describe("Truth regressions: Ortho card defaults, BOM stock fallbacks, and thermal receipt fiscal sign", () => {
	const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, "document");

	beforeEach(() => {
		Object.defineProperty(globalThis, "window", {
			value: {
				matchMedia: () => ({ matches: false }),
				location: { hostname: "127.0.0.1", protocol: "http:" },
			},
			configurable: true,
			writable: true,
		});
	});

	afterEach(() => {
		if (originalWindowDesc) {
			Object.defineProperty(globalThis, "window", originalWindowDesc);
		} else {
			delete (globalThis as { window?: unknown }).window;
		}
		if (originalDocumentDesc) {
			Object.defineProperty(globalThis, "document", originalDocumentDesc);
		} else {
			delete (globalThis as { document?: unknown }).document;
		}
	});

	it("OrthodonticPatientCardForm renders empty honest states without fabricated indices, diagnosis, or NaN", () => {
		const html = renderToStaticMarkup(React.createElement(OrthodonticPatientCardForm));
		assert.equal(html.includes("77.2%"), false);
		assert.equal(html.includes("91.3%"), false);
		assert.equal(html.includes("Скученное положение"), false);
		assert.equal(html.includes("K07.2"), false);
		assert.equal(html.includes("соответствует норме"), false);
		assert.equal(html.includes("не рассчитан — введите ширину всех 8 резцов"), true);
		assert.equal(html.includes("NaN"), false);
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false);
	});

	it("OrthodonticPatientCardForm preserves explicit initialPayload values and syncs TRG without fabricating defaults", () => {
		const explicitPayload: Partial<OrthodonticCard043_1uPayload> = {
			orthodonticDiagnosis: "Перекрёстный прикус слева",
			icd10DiagnosisCode: "K07.4",
			anthropometry: {
				facialType: "mesoprosopic",
				profileType: "straight",
				facialSymmetry: "symmetric",
				chinDeviationMm: 0,
				nasolabialAngleDegrees: 98,
				mentolabialSulcus: "normal",
				lipCompetenceAtRest: "competent_closed",
				incisalDisplayAtSmileMm: 2,
				gummySmileMm: 0,
				photoProtocolCompleted: false,
			},
			cephalometry: {
				snaAngle: 81,
				snbAngle: 79,
				anbAngle: 2,
				witsAppraisalMm: 0,
				fmaAngle: 24,
				snGoGnAngle: 31,
				upperIncisorToNaAngle: 21,
				upperIncisorToNaMm: 4,
				lowerIncisorToNbAngle: 24,
				lowerIncisorToNbMm: 4,
				interincisalAngle: 132,
				growthPattern: "normodivergent",
				skeletalClass: "class_1",
			},
			boltonIndexNotes: "",
			korkhausIndexNotes: "",
		};
		const html = renderToStaticMarkup(
			React.createElement(OrthodonticPatientCardForm, { initialPayload: explicitPayload }),
		);
		assert.equal(html.includes("77.2%"), false);
		assert.equal(html.includes("91.3%"), false);
		assert.equal(html.includes("Скученное положение"), false);
		assert.equal(html.includes("NaN"), false);
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false);

		const blankPayload = buildOrthodonticCardPayload({
			initialPayload: {
				patientFullName: "Смирнова Ольга Ивановна",
				orthodontistFullName: "Лебедева Елена Викторовна",
				cardOpenedDate: "2026-08-19",
			},
			resolvedClinicTz: "Europe/Moscow",
			snaAngle: null,
			snbAngle: null,
			anbAngle: null,
			fmaAngle: null,
			profileType: null,
			lipCompetence: null,
			applianceType: null,
			durationMonths: null,
			tonnResult: null,
			pontResult: null,
		});
		assert.equal(blankPayload.orthodonticDiagnosis, "");
		assert.equal(blankPayload.icd10DiagnosisCode, "");
		assert.equal(blankPayload.patientSex, null);
		assert.equal(blankPayload.angleMolarClassRight, null);
		assert.equal(blankPayload.tonnIndexNotes, "");
		assert.equal(blankPayload.pontIndexNotes, "");
		assert.equal(blankPayload.boltonIndexNotes, "");
		assert.equal(blankPayload.korkhausIndexNotes, "");
		assert.equal(blankPayload.anthropometry.photoProtocolCompleted, false);
		assert.equal(blankPayload.anthropometry.nasolabialAngleDegrees, null);
		assert.equal(blankPayload.anthropometry.incisalDisplayAtSmileMm, null);
		assert.equal(blankPayload.anthropometry.profileType, null);
		assert.equal(blankPayload.anthropometry.lipCompetenceAtRest, null);
		assert.equal(blankPayload.cephalometry.snaAngle, null);
		assert.equal(blankPayload.cephalometry.snbAngle, null);
		assert.equal(blankPayload.cephalometry.anbAngle, null);
		assert.equal(blankPayload.cephalometry.fmaAngle, null);
		assert.equal(blankPayload.cephalometry.snGoGnAngle, null);
		assert.equal(blankPayload.cephalometry.upperIncisorToNaAngle, null);
		assert.equal(blankPayload.cephalometry.upperIncisorToNaMm, null);
		assert.equal(blankPayload.cephalometry.lowerIncisorToNbAngle, null);
		assert.equal(blankPayload.cephalometry.lowerIncisorToNbMm, null);
		assert.equal(blankPayload.cephalometry.interincisalAngle, null);
		assert.equal(blankPayload.cephalometry.skeletalClass, null);
		assert.equal(blankPayload.appliancePlan.applianceType, null);
		assert.equal(blankPayload.appliancePlan.estimatedDurationMonths, null);
		assert.deepEqual(blankPayload.appliancePlan.treatmentStages, []);
		assert.equal(blankPayload.appliancePlan.retentionProtocol, "");

		// Empty card payload built by form MUST pass orthodonticCard043_1uPayloadSchema.safeParse
		const blankParsed = orthodonticCard043_1uPayloadSchema.safeParse(blankPayload);
		assert.equal(blankParsed.success, true, `Empty card must pass Zod validation: ${blankParsed.success ? "" : blankParsed.error.message}`);
		if (blankParsed.success) {
			assert.equal(blankParsed.data.cephalometry.snaAngle, null);
			assert.equal(blankParsed.data.anthropometry.photoProtocolCompleted, false);
			assert.equal(blankParsed.data.tonnIndexNotes, "");
			assert.deepEqual(blankParsed.data.appliancePlan.treatmentStages, []);
		}

		// Invalid angles MUST fail schema validation (never accepted silently)
		for (const badPayload of [
			{ ...blankPayload, cephalometry: { ...blankPayload.cephalometry, snaAngle: 0 } },
			{ ...blankPayload, cephalometry: { ...blankPayload.cephalometry, snaAngle: 200 } },
			{ ...blankPayload, anthropometry: { ...blankPayload.anthropometry, nasolabialAngleDegrees: 10 } },
		]) {
			const invalidParsed = orthodonticCard043_1uPayloadSchema.safeParse(badPayload);
			assert.equal(invalidParsed.success, false, "Out-of-range angle must fail Zod schema");
		}

		// Filled card (SNA=84, SNB=78, ANB=6, photoProtocol=true) MUST pass and preserve exact values
		const confirmedPayload = buildOrthodonticCardPayload({
			initialPayload: {
				...explicitPayload,
				patientFullName: "Смирнова Ольга Ивановна",
				orthodontistFullName: "Лебедева Елена Викторовна",
				cardOpenedDate: "2026-08-19",
				anthropometry: {
					...explicitPayload.anthropometry!,
					photoProtocolCompleted: true,
				},
			},
			resolvedClinicTz: "Europe/Moscow",
			snaAngle: 84,
			snbAngle: 78,
			anbAngle: 6,
			fmaAngle: 24,
			profileType: "convex",
			lipCompetence: "competent_closed",
			applianceType: "metal_braces_self_ligating",
			durationMonths: 20,
			tonnResult: null,
			pontResult: null,
		});
		const confirmedParsed = orthodonticCard043_1uPayloadSchema.safeParse(confirmedPayload);
		assert.equal(confirmedParsed.success, true, `Filled card must pass Zod validation: ${confirmedParsed.success ? "" : confirmedParsed.error.message}`);
		assert.equal(confirmedPayload.orthodonticDiagnosis, "Перекрёстный прикус слева");
		assert.equal(confirmedPayload.icd10DiagnosisCode, "K07.4");
		assert.equal(confirmedPayload.cephalometry.snaAngle, 84);
		assert.equal(confirmedPayload.cephalometry.snbAngle, 78);
		assert.equal(confirmedPayload.cephalometry.anbAngle, 6);
		assert.equal(confirmedPayload.cephalometry.skeletalClass, "class_2_sub_1");
		assert.equal(confirmedPayload.anthropometry.photoProtocolCompleted, true);
	});

	it("materialBomFallbacks preserves legitimate zero stock, threshold, and cost without fabricating 25/5/150", () => {
		const defaultRules = buildCanonicalFallbackBomRules();
		assert.ok(defaultRules.length > 0);
		for (const rule of defaultRules) {
			assert.equal(rule.stockQuantity, 0, "Fallback BOM rule must never invent 25 units in stock");
			assert.equal(rule.criticalThreshold, 0, "Fallback BOM rule must never invent critical threshold 5");
		}

		const items = buildCanonicalFallbackWarehouseItems([
			{
				id: "r-zero",
				serviceId: "s-1",
				inventoryItemId: "item-zero",
				itemName: "Композит тестовый",
				unit: "шпр.",
				stockQuantity: 0,
				criticalThreshold: 0,
				unitCostRub: "0",
				quantityToDeduct: 1,
			},
			{
				id: "r-corrupt",
				serviceId: "s-1",
				inventoryItemId: "item-corrupt",
				itemName: "Цемент тестовый",
				unit: "г",
				stockQuantity: "abc",
				criticalThreshold: "-3",
				unitCostRub: "abc",
				quantityToDeduct: 1,
			},
			{
				id: "r-spaced",
				serviceId: "s-1",
				inventoryItemId: "item-spaced",
				itemName: "Анестетик тестовый",
				unit: "карп.",
				stockQuantity: "1 200",
				criticalThreshold: "10",
				unitCostRub: "1 250,50",
				quantityToDeduct: 1,
			},
			{
				id: "r-blank",
				serviceId: "s-1",
				inventoryItemId: "item-blank",
				itemName: "Бонд пустой",
				unit: "фл.",
				stockQuantity: "",
				criticalThreshold: "   ",
				unitCostRub: "",
				quantityToDeduct: 1,
			},
			{
				id: "r-whitespace",
				serviceId: "s-1",
				inventoryItemId: "item-ws",
				itemName: "Маска пробельная",
				unit: "уп.",
				stockQuantity: "   ",
				criticalThreshold: "",
				unitCostRub: "   ",
				quantityToDeduct: 1,
			},
			{
				id: "r-negative",
				serviceId: "s-1",
				inventoryItemId: "item-neg",
				itemName: "Овердрафт минус",
				unit: "шт.",
				stockQuantity: "-2",
				criticalThreshold: "-5",
				unitCostRub: "-150",
				quantityToDeduct: 1,
			},
		]);

		const zeroItem = items.find((i) => i.id === "item-zero");
		assert.ok(zeroItem);
		assert.equal(zeroItem.stockQuantity, 0);
		assert.equal(zeroItem.criticalThreshold, 0);
		assert.equal(zeroItem.unitCostRub, "0");

		const corruptItem = items.find((i) => i.id === "item-corrupt");
		assert.ok(corruptItem);
		assert.equal(corruptItem.stockQuantity, 0);
		assert.equal(corruptItem.criticalThreshold, 0);
		assert.equal(corruptItem.unitCostRub, "0");

		const spacedItem = items.find((i) => i.id === "item-spaced");
		assert.ok(spacedItem);
		assert.equal(spacedItem.stockQuantity, 1200);
		assert.equal(spacedItem.criticalThreshold, 10);
		assert.equal(spacedItem.unitCostRub, "1250.5");

		const blankItem = items.find((i) => i.id === "item-blank");
		assert.ok(blankItem);
		assert.equal(blankItem.stockQuantity, 0);
		assert.equal(blankItem.criticalThreshold, 0);
		assert.equal(blankItem.unitCostRub, "0");

		const wsItem = items.find((i) => i.id === "item-ws");
		assert.ok(wsItem);
		assert.equal(wsItem.stockQuantity, 0);
		assert.equal(wsItem.criticalThreshold, 0);
		assert.equal(wsItem.unitCostRub, "0");

		const negItem = items.find((i) => i.id === "item-neg");
		assert.ok(negItem);
		assert.equal(negItem.stockQuantity, -2, "Soft Negative Stock must be preserved");
		assert.equal(negItem.criticalThreshold, 0, "Negative criticalThreshold must clamp to 0");
		assert.equal(negItem.unitCostRub, "0", "Negative unitCostRub must clamp to 0");
	});

	it("printThermalReceipt rejects negative and NaN totals and omits fake fiscalSign/fiscalDocNum for 0 ₽ warranty", async () => {
		const negRes = await printThermalReceipt({
			...BASE_RECEIPT,
			totalRub: -100,
		});
		assert.equal(negRes.success, false);
		assert.match(negRes.error ?? "", /возврата/i);
		assert.equal(negRes.fiscalSign, undefined);
		assert.equal(negRes.fiscalDocNum, undefined);

		const nanRes = await printThermalReceipt({
			...BASE_RECEIPT,
			totalRub: Number.NaN,
		});
		assert.equal(nanRes.success, false);
		assert.equal(nanRes.fiscalSign, undefined);

		const zeroRes = await printThermalReceipt({
			...BASE_RECEIPT,
			totalRub: 0,
		});
		assert.equal(zeroRes.success, true);
		assert.equal(zeroRes.fiscalSign, undefined);
		assert.equal(zeroRes.fiscalDocNum, undefined);
		assert.notEqual(zeroRes.fiscalSign, "0000000000");
		assert.notEqual(zeroRes.fiscalDocNum, "0");
	});
});
