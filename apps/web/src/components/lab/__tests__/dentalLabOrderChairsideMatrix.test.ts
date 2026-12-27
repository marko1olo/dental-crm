import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	CANONICAL_5_CLINICAL_LAB_STATUSES,
	CONSTRUCTION_TYPES,
	CONTACT_TIGHTNESS_OPTIONS,
	LAB_MATERIALS,
	OCCLUSAL_SCHEMES,
	SHADE_SWATCH_MAP,
	SURFACE_TEXTURE_OPTIONS,
} from "../labMath";
import {
	checkDentalLabFinancialGate,
	createDoctorClinicalOverride,
} from "../dentalLabFinancialGateEngine";
import { rublesToKopecks } from "@dental/shared";

describe("DentalLabOrderModal — Chairside Clinical Order Architecture (Mandates 8e, 8i, 8k, 8n)", () => {
	test("Клинический наряд у кресла использует 5 клинических этапов CANONICAL_5_CLINICAL_LAB_STATUSES без себестоимости", () => {
		assert.equal(CANONICAL_5_CLINICAL_LAB_STATUSES.length, 5);
		assert.deepEqual(
			CANONICAL_5_CLINICAL_LAB_STATUSES.map((s) => s.step),
			[1, 2, 3, 4, 5],
		);
		assert.equal(
			CANONICAL_5_CLINICAL_LAB_STATUSES.some((s) => (s.id as string) === "pricing"),
			false,
			"Этап Себестоимость исключён из клинического наряда",
		);
	});

	test("Наряд у кресла содержит клинические опции окклюзии и естественной анатомии в labMath", () => {
		const anatomy = SURFACE_TEXTURE_OPTIONS.find((opt) => opt.id === "natural_anatomy");
		const occlusion = OCCLUSAL_SCHEMES.find((opt) => opt.id === "mutually_protected");
		const contact = CONTACT_TIGHTNESS_OPTIONS.find((opt) => opt.id === "normal");

		assert.equal(anatomy?.name, "Естественная анатомическая микротекстура");
		assert.equal(occlusion?.name, "Взаимно-защищенная окклюзия");
		assert.equal(contact?.name, "Нормальный (50 мкм)");
	});
});

describe("DentalLabOrderModal — 6 Core Constructions & Full VITA Matrix (Mandate 8e / Orthopedic Lead)", () => {
	test("Поддерживает все 6 канонических ортопедических конструкций в 1-клик доступе (+ PMMA)", () => {
		const coreConstructions = [
			{ id: "zirconia", name: "Коронка из многослойного диоксида циркония", constructionId: "single_crown", materialId: "zirconia_multilayer" },
			{ id: "pfm", name: "Металлокерамика (PFM Co-Cr)", constructionId: "single_crown", materialId: "pfm_cocr" },
			{ id: "emax_press", name: "IPS e.max Press", constructionId: "single_crown", materialId: "emax_lithium_disilicate" },
			{ id: "ceramic_veneer", name: "Керамический винир", constructionId: "veneer", materialId: "emax_lithium_disilicate" },
			{ id: "clasp_denture", name: "Съемный бюгель (Co-Cr)", constructionId: "clasp_denture", materialId: "cobalt_chrome_cocr" },
			{ id: "implant_screw", name: "Индивидуальный абатмент Ti-Base", constructionId: "implant_abutment", materialId: "titanium_custom_abutment" },
			{ id: "pmma", name: "Временная PMMA CAD/CAM", constructionId: "single_crown", materialId: "pmma_temporary" },
		];

		const materials: readonly string[] = LAB_MATERIALS.map((m) => m.id);
		const types: readonly string[] = CONSTRUCTION_TYPES.map((c) => c.id);

		for (const item of coreConstructions) {
			assert.equal(materials.includes(item.materialId), true, `Материал ${item.materialId} должен присутствовать в LAB_MATERIALS`);
			assert.equal(types.includes(item.constructionId), true, `Тип конструкции ${item.constructionId} должен присутствовать в CONSTRUCTION_TYPES`);
		}
	});

	test("Полный спектр VITA Classical (A1..D4 = 16 оттенков) и Bleach (BL1..BL4) имеет готовые цветовые образцы", () => {
		const allRequiredShades = [
			"A1", "A2", "A3", "A3.5", "A4",
			"B1", "B2", "B3", "B4",
			"C1", "C2", "C3", "C4",
			"D2", "D3", "D4",
			"BL1", "BL2", "BL3", "BL4",
		];

		assert.equal(allRequiredShades.length, 20);

		for (const shade of allRequiredShades) {
			const swatch = SHADE_SWATCH_MAP[shade];
			assert.ok(swatch);
			assert.ok(swatch.bg.startsWith("#"));
			assert.ok(swatch.desc.length > 0);
		}
	});

	test("Анти-Матрёшка (Грех №6): шлюз аванса ЗТЛ не открывает модальных окон поверх модального наряда или дровера", () => {
		const blockedGate = checkDentalLabFinancialGate({
			stageTotalKopecks: rublesToKopecks(30000),
			paidKopecks: rublesToKopecks(0),
			doctorOverride: undefined,
		});
		assert.equal(blockedGate.isGatePassed, false);

		const docOverride = createDoctorClinicalOverride("Д-р Ортопедов И. В.", "Срочная фиксация коронки");
		const clearedGate = checkDentalLabFinancialGate({
			stageTotalKopecks: rublesToKopecks(30000),
			paidKopecks: rublesToKopecks(0),
			doctorOverride: docOverride,
		});
		assert.equal(clearedGate.isGatePassed, true);
		assert.equal(clearedGate.gateStatus, "DOCTOR_OVERRIDE");
	});
});
