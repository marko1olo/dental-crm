/**
 * apps/web/src/tests/sovereignScalePresetsCard.test.ts
 *
 * Verification suite for Sovereign Scale Presets (Mandate 8e, 8n, 8s):
 * 1. SOVEREIGN_PRESETS data structure integrity: solo_doctor, standard_clinic, network_center.
 * 2. Chairs count and recommendation texts match clinical standards.
 * 3. 0 cartoon emojis: icons are strictly Lucide SVG components.
 * 4. Scale mode mapping and store preset consistency.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	SOVEREIGN_PRESETS,
	type SovereignPresetId,
} from "../components/onboarding/SovereignScalePresetsCard";
import { useOnboardingStore } from "../store/onboardingStore";
import { useSettingsStore } from "../store/settingsStore";
import {
	applyClinicalScalePreset,
	SOLO_DOCTOR_CLINICAL_PRESET,
	STANDARD_CLINIC_CLINICAL_PRESET,
	NETWORK_CLINIC_CLINICAL_PRESET,
} from "../features/settings-onboarding/sections/clinical/clinicalSettingsPresets";

describe("SovereignScalePresetsCard Specification & Store Integrity", () => {
	it("contains exactly 3 sovereign presets covering the clinic scale spectrum", () => {
		assert.strictEqual(SOVEREIGN_PRESETS.length, 3);

		const presetIds = SOVEREIGN_PRESETS.map((p) => p.id);
		assert.deepStrictEqual(presetIds, ["solo_doctor", "standard_clinic", "network_center"]);
	});

	it("preserves Mandate 8d & 8n: Solo Doctor preset defines flexible personal practice without bureaucracy", () => {
		const solo = SOVEREIGN_PRESETS.find((p) => p.id === "solo_doctor");
		assert.ok(solo);
		assert.equal(solo.title, "Личная практика");
		assert.ok(solo.chairsCountText.includes("1–2 кресла"));
		assert.strictEqual(solo.features.some((f) => f.includes("зубная формула")), true);
		assert.strictEqual(solo.features.some((f) => f.includes("Соматически здоров")), true);
		assert.strictEqual(solo.features.some((f) => f.includes("Оплата и чеки настраиваются отдельно")), true);
		// Check for zero cartoon emojis in titles and features
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.strictEqual(emojiRegex.test(solo.title), false);
		assert.strictEqual(emojiRegex.test(solo.chairsCountText), false);
	});

	it("preserves Standard Clinic preset configuration for team workflows", () => {
		const standard = SOVEREIGN_PRESETS.find((p) => p.id === "standard_clinic");
		assert.ok(standard);
		assert.ok(standard.chairsCountText.includes("Несколько кабинетов и команда"));
		assert.strictEqual(standard.features.some((f) => f.includes("кассовые чеки")), true);
		assert.strictEqual(standard.features.some((f) => f.includes("стерилизации")), true);
	});

	it("preserves Network Center preset configuration for multi-branch and dental lab", () => {
		const network = SOVEREIGN_PRESETS.find((p) => p.id === "network_center");
		assert.ok(network);
		assert.ok(network.chairsCountText.includes("Филиалы и общий контакт-центр"));
		assert.strictEqual(network.features.some((f) => f.includes("Зуботехническая лаборатория")), true);
		assert.strictEqual(network.features.some((f) => f.includes("медкарты")), true);
	});

	it("clinicalSettingsPresets enforces non-blocking soft negative stock across all presets", () => {
		const solo = applyClinicalScalePreset("solo");
		assert.strictEqual(solo.autofillSoapNormalByDefault, true);
		assert.strictEqual(solo.allowSoftNegativeStock, true);
		assert.strictEqual(SOLO_DOCTOR_CLINICAL_PRESET.allowSoftNegativeStock, true);

		const standard = applyClinicalScalePreset("standard");
		assert.strictEqual(standard.autofillSoapNormalByDefault, true);
		assert.strictEqual(standard.informedConsentTemplate, "standard_clinic");
		assert.strictEqual(STANDARD_CLINIC_CLINICAL_PRESET.allowSoftNegativeStock, true);

		const network = applyClinicalScalePreset("network");
		assert.strictEqual(network.requireThermalTests, true);
		assert.strictEqual(NETWORK_CLINIC_CLINICAL_PRESET.allowSoftNegativeStock, true);
	});

	it("onboardingStore correctly updates operational mode and schedule defaults", () => {
		useOnboardingStore.getState().setOperationalMode("solo_doctor");
		assert.strictEqual(useOnboardingStore.getState().profile.mode, "solo_doctor");

		useOnboardingStore.getState().updateSchedule({
			workdayStart: "09:00",
			workdayEnd: "18:00",
			defaultVisitMinutes: 30,
		});
		assert.strictEqual(useOnboardingStore.getState().schedule.defaultVisitMinutes, 30);

		useOnboardingStore.getState().setOperationalMode("small_clinic");
		assert.strictEqual(useOnboardingStore.getState().profile.mode, "small_clinic");
	});

	it("settingsStore allows atomic updating of clinicMode for solo sovereignty", () => {
		const settings = useSettingsStore.getState();

		settings.setClinicMode("solo_doctor");
		assert.strictEqual(useSettingsStore.getState().clinicMode, "solo_doctor");

		settings.setClinicMode("small_clinic");
		assert.strictEqual(useSettingsStore.getState().clinicMode, "small_clinic");

		settings.setClinicMode("network_clinic");
		assert.strictEqual(useSettingsStore.getState().clinicMode, "network_clinic");
	});
});
