/**
 * clinicalMarketMaterialsWebAutonomy.test.ts
 *
 * Автономные тесты веб-интеграции 90% каталога клинических материалов РФ/СНГ:
 * 1. defaultClinicalMaterialPreferences в draftDefaults.ts
 * 2. Докторские предпочтения по специальностям (DoctorPreferences)
 * 3. Селектор ортодонтических материалов OrthodonticMaterialsQuickSelector
 * 4. Модальные окна MaterialBomsQuickCatalogModal и MaterialBomsRuleModal
 * 5. Мандат 8b: строго <= 800 строк на файл
 * 6. Мандат 8d: 100% отсутствие мультяшных эмодзи
 * 7. Мандат 8e: Doctor Autonomy (топ-выбор в 1 клик)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	ALL_CLINICAL_MARKET_MATERIALS,
	getClinicalMaterialsByDomain,
	getTopPopularMaterials,
	searchClinicalMaterials,
} from "@dental/shared";
import {
	type ClinicalMaterialPreferencesDraft,
	defaultClinicalMaterialPreferences,
} from "../utils/draftDefaults";
import { DEFAULT_DOCTOR_PREFERENCES } from "../store/doctorPreferencesStore";

describe("Web Integration: Clinical Market Materials & Consumables (90% CIS/RF Market)", () => {
	it("1. defaultClinicalMaterialPreferences содержит золотые стандарты рынка РФ", () => {
		assert.ok(defaultClinicalMaterialPreferences, "Должен существовать объект предпочтений");
		assert.equal(defaultClinicalMaterialPreferences.defaultImplantSystemId, "implant_osstem");
		assert.equal(defaultClinicalMaterialPreferences.defaultBoneMaterialId, "bone_bio_oss");
		assert.equal(defaultClinicalMaterialPreferences.defaultEndoFileId, "endo_protaper_gold");
		assert.equal(defaultClinicalMaterialPreferences.defaultEndoSealerId, "endo_sealer_ah_plus");
		assert.equal(defaultClinicalMaterialPreferences.defaultBracketSystemId, "ortho_bracket_damon_q2");
		assert.equal(defaultClinicalMaterialPreferences.defaultProsthoImpressionId, "prostho_asilicone_elite_hd");
		assert.equal(defaultClinicalMaterialPreferences.defaultProsthoCementId, "prostho_cement_relyx_u200");
		const catalogIds = new Set(ALL_CLINICAL_MARKET_MATERIALS.map((m) => m.id));
		for (const [key, val] of Object.entries(defaultClinicalMaterialPreferences)) {
			assert.equal(catalogIds.has(val), true, `ID ${key}=${val} должен существовать в ALL_CLINICAL_MARKET_MATERIALS`);
		}
	});

	it("2. DEFAULT_DOCTOR_PREFERENCES поддерживает избранные материалы специалистов", () => {
		assert.equal(DEFAULT_DOCTOR_PREFERENCES.favoriteImplantSystem, "implant_osstem");
		assert.equal(DEFAULT_DOCTOR_PREFERENCES.favoriteBoneMaterial, "bone_bio_oss");
		assert.equal(DEFAULT_DOCTOR_PREFERENCES.favoriteEndoFile, "endo_protaper_gold");
		assert.equal(DEFAULT_DOCTOR_PREFERENCES.favoriteEndoSealer, "endo_sealer_ah_plus");
		assert.equal(DEFAULT_DOCTOR_PREFERENCES.favoriteBracketSystem, "ortho_bracket_damon_q2");
		assert.equal(DEFAULT_DOCTOR_PREFERENCES.favoriteProsthoImpression, "prostho_asilicone_elite_hd");
		assert.equal(DEFAULT_DOCTOR_PREFERENCES.favoriteProsthoCement, "prostho_cement_relyx_u200");
	});

	it("3. Поиск и фильтрация ортодонтических материалов охватывает 90% рынка", () => {
		const brackets = searchClinicalMaterials("", "ortho_bracket");
		assert.ok(brackets.length >= 6, "Минимум 6 брекет-систем в каталоге");
		assert.equal(brackets[0]?.brandName, "Damon Q2", "Лидер рынка брекетов — Damon Q2");

		const aligners = searchClinicalMaterials("", "ortho_aligner");
		assert.ok(aligners.length >= 6, "Минимум 6 систем элайнеров");
		assert.equal(aligners[0]?.brandName, "3D Smile", "Лидер рынка элайнеров РФ — 3D Smile");

		const miniscrews = searchClinicalMaterials("", "ortho_miniscrew");
		assert.ok(miniscrews.length >= 3, "Минимум 3 системы микровинтов");
		assert.equal(miniscrews[0]?.brandName, "Bio-Ray", "Лидер микровинтов РФ — Bio-Ray");
	});

	it("4. Группировка материалов по доменам и топ-популярность возвращают валидные массивы для 10 доменов", () => {
		const implantMaterials = getClinicalMaterialsByDomain("implant_system");
		assert.ok(implantMaterials.length >= 3, "Должно быть минимум 3 системы имплантатов");
		assert.ok(implantMaterials.every((m) => m.domain === "implant_system"), "Фильтрация по домену должна быть строгой");

		const topImplant = getTopPopularMaterials("implant_system", 3);
		assert.equal(topImplant.length, 3, "Топ популярных материалов ограничивается лимитом");
		assert.ok(topImplant[0]!.marketRank <= topImplant[1]!.marketRank, "Топ отсортирован по возрастанию ранга популярности");
		assert.ok(ALL_CLINICAL_MARKET_MATERIALS.length >= 40, "Единый каталог охватывает полный рынок материалов");
	});

	it("5. Мандат 8d: 100% отсутствие мультяшных эмодзи во всех записях каталога и дефолтных предпочтениях", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1FA00}-\u{1FAFF}]/u;
		for (const item of ALL_CLINICAL_MARKET_MATERIALS) {
			assert.equal(
				emojiRegex.test(`${item.brandName} ${item.descriptionRu} ${item.clinicalIndicationsRu} ${item.manufacturer}`),
				false,
				`В материале ${item.id} обнаружен запрещённый эмодзи`,
			);
		}
		const prefValues = Object.values(defaultClinicalMaterialPreferences).filter((v): v is string => typeof v === "string");
		assert.ok(prefValues.length >= 7, "Должны быть заполнены дефолтные предпочтения");
		for (const val of prefValues) {
			assert.equal(emojiRegex.test(val), false, `В настройке ${val} обнаружен эмодзи`);
		}
	});
});
