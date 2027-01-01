import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	EXPRESS_PRESET_ZIRCONIA_CROWN,
	EXPRESS_PRESET_PMMA_TEMPORARY,
	EXPRESS_PRESET_PFM_DUCERAM,
	EXPRESS_PRESET_IMPLANT_SCREW_RETAINED,
	CANONICAL_EXPRESS_LAB_PRESETS,
	EXPRESS_LAB_PRESETS,
	CANONICAL_MATERIALS_LIST,
} from "../labMath";
import { CANONICAL_DEMO_LAB_ORDERS } from "../ordersView/canonicalDemoLabOrders";
import {
	checkDentalLabFinancialGate,
	createDoctorClinicalOverride,
} from "../dentalLabFinancialGateEngine";
import { rublesToKopecks } from "@dental/shared";
describe("DentalLabOrderModal — 4 Canonical Express Prosthetics Presets (Mandates 8e, 8k, Day-1 zero phantom prices)", () => {
	test("Пресет 1: «Циркониевая коронка на свой зуб — стандарт» (5 дней, без фантомной цены на Дне 1)", () => {
		const p = EXPRESS_PRESET_ZIRCONIA_CROWN;
		assert.equal(p.materialId, "zirconia_multilayer");
		assert.equal(p.constructionType, "single_crown");
		assert.equal(p.colorVita, "A2");
		assert.equal(p.cementGapMicrons, 30);
		assert.equal(p.contactTightness, "normal");
		assert.equal(p.occlusalScheme, "mutually_protected");
		assert.equal(p.surfaceTexture, "natural_anatomy");
		assert.equal(p.impressionType, "a_silicone");
		assert.equal(p.workingDays, 5);
		assert.equal(p.priceRub, null);
		assert.equal(p.labCostRub, null);
		assert.equal(p.patientPriceKopecks, null);
		assert.equal(p.labCostKopecks, null);
	});
	test("Пресет 2: «Временная фрезерованная коронка PMMA» (2 дня, без фантомной цены на Дне 1)", () => {
		const p = EXPRESS_PRESET_PMMA_TEMPORARY;
		assert.equal(p.materialId, "pmma_temporary");
		assert.equal(p.constructionType, "single_crown");
		assert.equal(p.colorVita, "A2");
		assert.equal(p.cementGapMicrons, 40);
		assert.equal(p.contactTightness, "normal");
		assert.equal(p.workingDays, 2);
		assert.equal(p.priceRub, null);
		assert.equal(p.labCostRub, null);
		assert.equal(p.patientPriceKopecks, null);
		assert.equal(p.labCostKopecks, null);
	});
	test("Пресет 3: «Металлокерамическая коронка — классика» (7 дней, без фантомной цены на Дне 1)", () => {
		const p = EXPRESS_PRESET_PFM_DUCERAM;
		assert.equal(p.materialId, "pfm_cocr");
		assert.equal(p.constructionType, "single_crown");
		assert.equal(p.colorVita, "A2");
		assert.equal(p.cementGapMicrons, 40);
		assert.equal(p.contactTightness, "normal");
		assert.equal(p.workingDays, 7);
		assert.equal(p.priceRub, null);
		assert.equal(p.labCostRub, null);
		assert.equal(p.patientPriceKopecks, null);
		assert.equal(p.labCostKopecks, null);
	});
	test("Пресет 4: «Коронка на имплантате с винтовой фиксацией (Multi-unit / титановое основание)» (7 дней, без фантомной цены на Дне 1)", () => {
		const p = EXPRESS_PRESET_IMPLANT_SCREW_RETAINED;
		assert.equal(p.materialId, "titanium_custom_abutment");
		assert.equal(p.constructionType, "implant_abutment");
		assert.equal(p.cementGapMicrons, 30);
		assert.equal(p.workingDays, 7);
		assert.equal(p.priceRub, null);
		assert.equal(p.labCostRub, null);
		assert.equal(p.patientPriceKopecks, null);
		assert.equal(p.labCostKopecks, null);
		assert.ok(p.abutmentType?.includes("Ti-Base"));
	});
	test("CANONICAL_EXPRESS_LAB_PRESETS и EXPRESS_LAB_PRESETS содержат все 4 пресета первыми в списке", () => {
		const canonicalIds = CANONICAL_EXPRESS_LAB_PRESETS.map((p) => p.id);
		assert.equal(canonicalIds[0], "zirconia_crown_express");
		assert.equal(canonicalIds[1], "pmma_temporary_express");
		assert.equal(canonicalIds[2], "pfm_duceram_express");
		assert.equal(canonicalIds[3], "implant_screw_retained_express");
		const expressIds = EXPRESS_LAB_PRESETS.map((p) => p.id);
		assert.ok(expressIds.includes("zirconia_crown_express"));
		assert.ok(expressIds.includes("pmma_temporary_express"));
		assert.ok(expressIds.includes("pfm_duceram_express"));
		assert.ok(expressIds.includes("implant_screw_retained_express"));
	});
	test("Пресеты, каталог материалов и демо-наряды ЗТЛ не содержат торговых марок, ZrO2/ZrO₂ и Press в видимых полях", () => {
		const brandPattern = /Katana|Prettau|Duceram|Osstem|Acry-Free|Квадротти|Quattro Ti|IPS e\.max|E\.max|ZrO2|ZrO₂|\bPress\b/i;
		for (const preset of EXPRESS_LAB_PRESETS) {
			assert.equal(brandPattern.test(preset.title), false, `Brand/jargon leak in title of ${preset.id}: ${preset.title}`);
			assert.equal(brandPattern.test(preset.shortDesc), false, `Brand/jargon leak in shortDesc of ${preset.id}: ${preset.shortDesc}`);
			assert.equal(brandPattern.test(preset.badge), false, `Brand/jargon leak in badge of ${preset.id}: ${preset.badge}`);
			if (preset.implantSystem) {
				assert.equal(brandPattern.test(preset.implantSystem), false, `Brand/jargon leak in implantSystem of ${preset.id}: ${preset.implantSystem}`);
			}
		}
		for (const mat of CANONICAL_MATERIALS_LIST) {
			assert.equal(brandPattern.test(mat.name), false, `Brand/jargon leak in material name of ${mat.id}: ${mat.name}`);
			assert.equal(brandPattern.test(mat.desc), false, `Brand/jargon leak in material desc of ${mat.id}: ${mat.desc}`);
		}
		for (const ord of CANONICAL_DEMO_LAB_ORDERS) {
			assert.equal(brandPattern.test(ord.material ?? ""), false, `Brand/jargon leak in demo order material ${ord.id}: ${ord.material}`);
			assert.equal(brandPattern.test(ord.clinicalNotes ?? ""), false, `Brand/jargon leak in demo order notes ${ord.id}: ${ord.clinicalNotes}`);
		}
	});
});
describe("DentalLabOrderModal — Doctor Autonomy & Mandates 8e, 8n (No Block on 30-Day Expired Plans)", () => {
	test("Мандат 8e п. 7: Истечение 30 дней плана лечения НЕ БЛОКИРУЕТ создание и отправку нарядов ЗТЛ", () => {
		const resExpired = checkDentalLabFinancialGate({
			stageTotalKopecks: rublesToKopecks(24000),
			paidKopecks: rublesToKopecks(24000),
			treatmentPlanAgeDays: 45,
			isPlanExpired: true,
		});
		assert.equal(resExpired.isGatePassed, true);
		assert.ok(resExpired.isPlanExpiredNotice);
		assert.ok(resExpired.isPlanExpiredNotice.includes("НЕ БЛОКИРУЕТ"));
	});
	test("Мандат 8e & 8n: Лечащий врач вправе отправить наряд под свою клиническую ответственность без мастер-паролей начмеда", () => {
		const blockedRes = checkDentalLabFinancialGate({
			stageTotalKopecks: rublesToKopecks(38000),
			paidKopecks: rublesToKopecks(0),
		});
		assert.equal(blockedRes.isGatePassed, false);
		const doctorOverride = createDoctorClinicalOverride(
			"Др. Сидоров А. П.",
			"Срочное изготовление временного моста перед командировкой пациента",
		);
		assert.equal(doctorOverride.authorized, true);
		assert.equal(doctorOverride.doctorName, "Др. Сидоров А. П.");
		const clearedWithOverride = checkDentalLabFinancialGate({
			stageTotalKopecks: rublesToKopecks(38000),
			paidKopecks: rublesToKopecks(0),
			doctorOverride,
		});
		assert.equal(clearedWithOverride.isGatePassed, true);
		assert.equal(clearedWithOverride.gateStatus, "DOCTOR_OVERRIDE");
		assert.equal(clearedWithOverride.overrideMeta?.doctorName, "Др. Сидоров А. П.");
	});
});
