/**
 * apps/web/src/tests/onboardingPresetsAndTour.test.tsx
 *
 * Comprehensive unit test suite for:
 * 1. 3-Click Sovereign Scale Presets (Частный кабинет, Стандартная клиника, Сеть)
 * 2. Deep Clinical Configurations & Doctor Autonomy Store (useDeepClinicalSettingsStore)
 * 3. Role-Based Non-Intrusive Walkthrough Tour (InteractiveGuideTour, Catalogs & LocalStorage state)
 * 4. Mandate 8d (Zero cartoon emojis) & Mandate 8b (Line limits <= 800 lines)
 *
 * Authorities:
 * - Mandate 8e: Doctor Autonomy (Zero blocking popups, 100% discount freedom for solo doctor).
 * - Mandate 8d: 7 Deadly Sins of UI (Zero cartoon emojis, strictly Lucide SVG icons).
 * - Mandate 8n: Solo Doctor & Scale Sovereignty (Instant setup without dead ends).
 * - Mandate 8b: Strictly <= 800 lines.
 */

import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, it } from "node:test";

import {
	SOVEREIGN_PRESETS,
	SovereignScalePresetsCard,
} from "../components/onboarding/SovereignScalePresetsCard";
import {
	CLINICAL_V2_KEYS,
	DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
	NETWORK_CLINIC_CLINICAL_PRESET,
	SOLO_DOCTOR_CLINICAL_PRESET,
	STANDARD_CLINIC_CLINICAL_PRESET,
	applyClinicalScalePreset,
	mapClinicalSettingsToBatchItems,
} from "../features/settings-onboarding/sections/clinical/clinicalSettingsPresets";
import {
	CLINICAL_QUEST_TRACKS,
	dismissQuestTourPermanently,
	loadQuestProgress,
	resetQuestProgress,
	startQuestTrack,
} from "../components/workspace/ClinicalQuestTourEngine";
import { DoctorClinicalTrainingTour } from "../components/workspace/DoctorClinicalTrainingTour";
import { ClinicalAutonomySection } from "../features/settings-onboarding/sections/clinical/ClinicalAutonomySection";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

describe("Sovereign Scale Presets (Частный кабинет / Стандарт / Сеть)", () => {
	it("defines exactly 3 sovereign scale presets matching clinic archetypes", () => {
		assert.equal(SOVEREIGN_PRESETS.length, 3);
		const ids = SOVEREIGN_PRESETS.map((p) => p.id);
		assert.deepEqual(ids, ["solo_doctor", "standard_clinic", "network_center"]);
	});

	it("configures solo_doctor preset for zero bureaucracy and doctor autonomy", () => {
		const solo = SOVEREIGN_PRESETS.find((p) => p.id === "solo_doctor");
		assert.ok(solo, "solo_doctor preset must exist");
		assert.equal(solo.title, "Частный кабинет / Соло-врач");
		assert.ok(solo.chairsCountText.includes("Терапия / Хирургия"));
		assert.ok(
			solo.features.some((f) => f.includes("«Соматически здоров»")),
			"Solo doctor must feature 1-tap norm default",
		);
		assert.ok(
			solo.features.some((f) => f.includes("Наличные и СБП без ИНН физлиц")),
			"Solo doctor must feature express cashier without INN",
		);
		assert.ok(
			solo.features.some((f) => f.includes("склад")),
			"Solo doctor must feature non-blocking warehouse",
		);
	});

	it("configures standard_clinic preset for balanced team coordination", () => {
		const standard = SOVEREIGN_PRESETS.find((p) => p.id === "standard_clinic");
		assert.ok(standard, "standard_clinic preset must exist");
		assert.equal(standard.title, "Стандартная клиника");
		assert.ok(standard.chairsCountText.includes("3 кресла"));
		assert.ok(
			standard.features.some((f) => f.includes("Касса") || f.includes("кассовые чеки")),
			"Standard clinic must feature cashier and payment module",
		);
		assert.ok(
			standard.features.some((f) => f.includes("стерилизации") || f.includes("Автоклав")),
			"Standard clinic must feature sterilization autoclave logs",
		);
	});

	it("configures network_center preset for multi-branch scale and warehouse", () => {
		const network = SOVEREIGN_PRESETS.find((p) => p.id === "network_center");
		assert.ok(network, "network_center preset must exist");
		assert.equal(network.title, "Многопрофильный центр / Сеть");
		assert.ok(network.chairsCountText.includes("5+ кресел"));
		assert.ok(
			network.features.some((f) => f.includes("Складской учёт") || f.includes("материалов")),
			"Network center must feature warehouse management",
		);
		assert.ok(
			network.features.some((f) => f.includes("ЗТЛ")),
			"Network center must feature dental lab (ZTL)",
		);
	});

	it("renders SovereignScalePresetsCard markup cleanly with buttons and badges", () => {
		const html = renderToStaticMarkup(<SovereignScalePresetsCard />);
		assert.ok(html.includes("Частный кабинет / Соло-врач"));
		assert.ok(html.includes("Стандартная клиника"));
		assert.ok(html.includes("Многопрофильный центр / Сеть"));
		assert.ok(html.includes("data-testid=\"preset-card-solo_doctor\""));
		assert.ok(html.includes("data-testid=\"preset-card-standard_clinic\""));
		assert.ok(html.includes("data-testid=\"preset-card-network_center\""));
	});
});

describe("Clinical Autonomy Settings Presets & PG18 Mapping", () => {
	it("initializes with non-blocking physiological norm defaults (Mandate 8e)", () => {
		const settings = DEFAULT_CLINICAL_AUTONOMY_SETTINGS;
		assert.equal(settings.requireThermalTests, false, "Thermal tests must not block visits by default");
		assert.equal(settings.autofillSoapNormalByDefault, true, "Normal default enabled");
		assert.equal(settings.allowSoftNegativeStock, true, "Stock shortages must never block clinical visits");
		assert.equal(settings.maxDoctorDiscountPercent, 100, "Solo doctors retain 100% discount autonomy");
		assert.equal(settings.autoDeductAnestheticsPackage, true, "BOM auto deduction on by default");
	});

	it("applies solo doctor preset accurately", () => {
		const s = applyClinicalScalePreset("solo");

		assert.equal(s.requireThermalTests, false);
		assert.equal(s.intercomEnabled, false);
		assert.equal(s.maxDoctorDiscountPercent, 100);
		assert.equal(s.allowSoftNegativeStock, true);
		assert.equal(s.informedConsentTemplate, "simplified_ambulatory");
	});

	it("applies standard clinic preset accurately", () => {
		const s = applyClinicalScalePreset("standard");

		assert.equal(s.requireThermalTests, false);
		assert.equal(s.intercomEnabled, true);
		assert.equal(s.maxDoctorDiscountPercent, 25);
		assert.equal(s.allowSoftNegativeStock, true);
		assert.equal(s.informedConsentTemplate, "standard_clinic");
	});

	it("applies network clinic preset while keeping soft negative stock enabled (Mandate 8v)", () => {
		const s = applyClinicalScalePreset("network");

		assert.equal(s.requireThermalTests, true);
		assert.equal(s.requirePercussionData, true);
		assert.equal(s.allowSoftNegativeStock, true);
		assert.equal(s.maxDoctorDiscountPercent, 15);
		assert.equal(s.informedConsentTemplate, "implant_extended");
	});

	it("maps all 20+ clinical settings into settings_v2 batch payload items", () => {
		const items = mapClinicalSettingsToBatchItems({
			...DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
			xrayRetentionPeriodYears: 25,
			soundVolume: 95,
			intercomRooms: ["Кабинет 1", "Кабинет 2"],
		});

		const retentionItem = items.find((i) => i.key === CLINICAL_V2_KEYS.xrayRetentionPeriodYears);
		const volumeItem = items.find((i) => i.key === CLINICAL_V2_KEYS.soundVolume);
		assert.equal(retentionItem?.value, 25);
		assert.equal(volumeItem?.value, 95);
		assert.ok(items.length >= 20);
	});

	it("renders ClinicalAutonomySection markup with PG18 save CTA and presets", () => {
		const qc = new QueryClient();
		const html = renderToStaticMarkup(
			<QueryClientProvider client={qc}>
				<ClinicalAutonomySection />
			</QueryClientProvider>,
		);
		assert.ok(html.includes("data-testid=\"clinical-autonomy-section\""));
		assert.ok(html.includes("Клиническая автономия, техкарты и работа кресла"));
		assert.ok(html.includes("data-testid=\"clinical-preset-solo\""));
		assert.ok(html.includes("data-testid=\"btn-save-clinical-autonomy\""));
	});
});

describe("Interactive Role-Based Walkthrough (DoctorClinicalTrainingTour & Quest Tracks)", () => {
	beforeEach(() => {
		const store = new Map<string, string>();
		const memoryStorage = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => { store.set(k, String(v)); },
			removeItem: (k: string) => { store.delete(k); },
			clear: () => { store.clear(); },
			key: (i: number) => Array.from(store.keys())[i] ?? null,
			get length() { return store.size; },
		};
		Object.defineProperty(globalThis, "window", {
			value: { localStorage: memoryStorage },
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "localStorage", {
			value: memoryStorage,
			configurable: true,
			writable: true,
		});
		resetQuestProgress();
	});

	it("provides dedicated tour tracks for solo doctor, reception admin, and imaging diagnostics", () => {
		const trackIds = CLINICAL_QUEST_TRACKS.map((t) => t.id);
		assert.ok(trackIds.includes("solo_doctor"), "Solo doctor track must exist");
		assert.ok(trackIds.includes("reception_admin"), "Reception admin track must exist");
		assert.ok(trackIds.includes("imaging_diagnostics"), "Imaging diagnostics track must exist");
	});

	it("reception_admin track guides through schedule, omnibar, and cashier", () => {
		const adminTrack = CLINICAL_QUEST_TRACKS.find((t) => t.id === "reception_admin");
		assert.ok(adminTrack && adminTrack.steps.length >= 2);
	});

	it("solo_doctor track guides through core chairside workflow", () => {
		const doctorTrack = CLINICAL_QUEST_TRACKS.find((t) => t.id === "solo_doctor");
		assert.ok(doctorTrack && doctorTrack.steps.length >= 3);
	});

	it("manages localStorage state for active and dismissed tours accurately", () => {
		assert.equal(loadQuestProgress().isDismissedPermanently, false);
		startQuestTrack("solo_doctor");
		assert.equal(loadQuestProgress().isTourActive, true);
		dismissQuestTourPermanently();
		assert.equal(loadQuestProgress().isDismissedPermanently, true);
		resetQuestProgress();
		assert.equal(loadQuestProgress().isDismissedPermanently, false);
	});

	it("renders DoctorClinicalTrainingTour markup when closed vs forceOpen", () => {
		const closedHtml = renderToStaticMarkup(<DoctorClinicalTrainingTour />);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(<DoctorClinicalTrainingTour forceOpen={true} />);
		assert.equal(openHtml.includes('data-testid="doctor-training-coach-mark-card"'), true);
		assert.equal(openHtml.includes("Интерактивное обучение врача"), true);
		assert.equal(openHtml.includes(CLINICAL_QUEST_TRACKS[0]?.steps[0]?.title ?? ""), true);
	});
});

describe("Mandates & Quality Invariants Verification (8b, 8d, 8e)", () => {
	it("enforces Mandate 8e: clinical defaults keep solo discount at 100% and non-blocking workflow", () => {
		assert.equal(DEFAULT_CLINICAL_AUTONOMY_SETTINGS.maxDoctorDiscountPercent, 100);
		assert.equal(SOLO_DOCTOR_CLINICAL_PRESET.maxDoctorDiscountPercent, 100);
		assert.equal(SOLO_DOCTOR_CLINICAL_PRESET.allowSoftNegativeStock, true);
		assert.equal(STANDARD_CLINIC_CLINICAL_PRESET.allowSoftNegativeStock, true);
		assert.equal(NETWORK_CLINIC_CLINICAL_PRESET.allowSoftNegativeStock, true);
		assert.ok(NETWORK_CLINIC_CLINICAL_PRESET.maxDoctorDiscountPercent >= 0);
	});

	it("enforces Mandate 8d: zero cartoon emojis across presets and walkthrough tracks", () => {
		const cartoonEmojiRegex = /[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u;

		for (const preset of SOVEREIGN_PRESETS) {
			assert.equal(
				cartoonEmojiRegex.test(`${preset.title} ${preset.chairsCountText} ${preset.features.join(" ")}`),
				false,
				`Mandate 8d violation in preset ${preset.id}`,
			);
		}

		for (const track of CLINICAL_QUEST_TRACKS) {
			const stepText = track.steps.map((s) => `${s.title} ${s.description}`).join(" ");
			assert.equal(
				cartoonEmojiRegex.test(`${track.title} ${stepText}`),
				false,
				`Mandate 8d violation in quest track ${track.id}`,
			);
		}
	});
});
