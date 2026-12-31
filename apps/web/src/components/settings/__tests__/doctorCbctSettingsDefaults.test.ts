/**
 * apps/web/src/components/settings/__tests__/doctorCbctSettingsDefaults.test.ts (6G Live SUT)
 */

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import {
	CANONICAL_CBCT_SETTINGS,
	CLINICAL_RADIOLOGY_PRESETS,
	DOCTOR_CBCT_SETTINGS_STORAGE_KEY,
	loadDoctorCbctSettings,
	resetDoctorCbctSettings,
	saveDoctorCbctSettings,
} from "../../radiology/cbctLutMath";
import { DoctorCbctPreferencesCard } from "../DoctorCbctPreferencesCard";
import { DoctorCbctSettingsModal } from "../DoctorCbctSettingsModal";
import { DoctorClinicalPreferencesSection } from "../DoctorClinicalPreferencesSection";
import { CBCT_QUICK_TISSUE_PRESETS } from "../cbct/cbctPreferencesTypes";
import { DoctorCbctModalFooter } from "../cbct/DoctorCbctModalFooter";
import { DoctorCbctWindowSliders } from "../cbct/DoctorCbctWindowSliders";

test("Doctor CBCT Defaults — canonical fallback when storage empty or malformed JSON", () => {
	const storage = new Map<string, string>();
	const prevWindow = (globalThis as { window?: unknown }).window;
	(globalThis as { window?: unknown }).window = {
		localStorage: {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => storage.set(k, v),
			removeItem: (k: string) => storage.delete(k),
		},
		dispatchEvent: () => true,
	};

	try {
		const defaults = loadDoctorCbctSettings();
		const teethPreset = CLINICAL_RADIOLOGY_PRESETS.find((preset) => preset.id === "teeth");
		assert.ok(teethPreset, "Canonical 'teeth' preset must exist in CLINICAL_RADIOLOGY_PRESETS");
		assert.strictEqual(defaults.defaultPreset, "teeth", "Canonical default preset must be teeth");
		assert.strictEqual(defaults.windowWidth, 2600, "Canonical Window Width must be 2600 HU (teeth preset)");
		assert.strictEqual(defaults.windowLevel, 720, "Canonical Window Level must be 720 HU (teeth preset)");
		assert.strictEqual(defaults.gamma, 1.05, "Canonical Gamma must be 1.05");
		assert.strictEqual(defaults.airCutoffHU, -500, "Canonical Air Cutoff must be -500 HU");
		assert.strictEqual(defaults.mprThicknessMm, 0.5, "Canonical MPR Thickness must be 0.5 mm");
		assert.strictEqual(defaults.panoThicknessMm, 6.5, "Canonical Pano Thickness must be 6.5 mm");
		assert.strictEqual(defaults.windowWidth, teethPreset.windowWidth);
		assert.strictEqual(defaults.windowLevel, teethPreset.windowLevel);
		assert.strictEqual(defaults.mprThicknessMm, teethPreset.slabThicknessMm);
		assert.strictEqual(defaults.panoThicknessMm, teethPreset.panoThicknessMm);
		assert.strictEqual(defaults.interpolationMethod, "catmull_rom", "Canonical Interpolation Method must be catmull_rom");
		assert.strictEqual(defaults.preferredImplantBrand, undefined, "Canonical defaults must not hardcode a commercial implant brand");

		storage.set(DOCTOR_CBCT_SETTINGS_STORAGE_KEY, "{not-valid-json");
		const corruptedFallback = loadDoctorCbctSettings();
		assert.strictEqual(corruptedFallback.windowWidth, CANONICAL_CBCT_SETTINGS.windowWidth);
	} finally {
		(globalThis as { window?: unknown }).window = prevWindow;
	}
});

test("Doctor CBCT Defaults — saves and reloads personal preferences with DOM dispatch", () => {
	const storage = new Map<string, string>();
	let dispatchedEvent: unknown = null;
	const unsubscribe = onClinicEvent("radiology:cbct-defaults-updated", (payload) => {
		dispatchedEvent = payload;
	});
	const prevWindow = (globalThis as { window?: unknown }).window;
	(globalThis as { window?: unknown }).window = {
		localStorage: {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => storage.set(k, v),
			removeItem: (k: string) => storage.delete(k),
		},
	};

	try {
		const updated = saveDoctorCbctSettings({
			windowWidth: 3200,
			windowLevel: 600,
			gamma: 1.25,
			airCutoffHU: -400,
			mprThicknessMm: 2.0,
			panoThicknessMm: 3.5,
		});

		assert.strictEqual(updated.windowWidth, 3200);
		assert.strictEqual(updated.windowLevel, 600);
		assert.strictEqual(updated.gamma, 1.25);
		assert.strictEqual(updated.airCutoffHU, -400);
		assert.strictEqual(updated.mprThicknessMm, 2.0);
		assert.strictEqual(updated.panoThicknessMm, 3.5);

		const storedRaw = storage.get(DOCTOR_CBCT_SETTINGS_STORAGE_KEY);
		assert.ok(storedRaw, "Settings must be persisted in localStorage");
		const loaded = loadDoctorCbctSettings();
		assert.deepStrictEqual(loaded, updated, "Loaded settings must match saved settings");
		assert.ok(dispatchedEvent, "A clinicEventBus event must be emitted on save");

		const withBrand = saveDoctorCbctSettings({ preferredImplantBrand: "straumann" });
		assert.strictEqual(withBrand.preferredImplantBrand, "straumann");
		assert.strictEqual(loadDoctorCbctSettings().preferredImplantBrand, "straumann");
		const clearedBrand = saveDoctorCbctSettings({ preferredImplantBrand: "" });
		assert.strictEqual(clearedBrand.preferredImplantBrand, undefined);
		assert.strictEqual(loadDoctorCbctSettings().preferredImplantBrand, undefined);
	} finally {
		unsubscribe();
		(globalThis as { window?: unknown }).window = prevWindow;
	}
});

test("Doctor CBCT Defaults — out of bound values sanitize to canonical limits", () => {
	const storage = new Map<string, string>();
	storage.set(
		DOCTOR_CBCT_SETTINGS_STORAGE_KEY,
		JSON.stringify({
			windowWidth: 999999,
			windowLevel: -99999,
			gamma: 15.0,
			airCutoffHU: 500,
			mprThicknessMm: -5.0,
			panoThicknessMm: 100.0,
		}),
	);

	const prevWindow = (globalThis as { window?: unknown }).window;
	(globalThis as { window?: unknown }).window = {
		localStorage: {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => storage.set(k, v),
			removeItem: (k: string) => storage.delete(k),
		},
		dispatchEvent: () => true,
	};

	try {
		const sanitized = loadDoctorCbctSettings();
		assert.strictEqual(sanitized.windowWidth, CANONICAL_CBCT_SETTINGS.windowWidth);
		assert.strictEqual(sanitized.windowLevel, CANONICAL_CBCT_SETTINGS.windowLevel);
		assert.strictEqual(sanitized.gamma, CANONICAL_CBCT_SETTINGS.gamma);
		assert.strictEqual(sanitized.airCutoffHU, CANONICAL_CBCT_SETTINGS.airCutoffHU);
		assert.strictEqual(sanitized.mprThicknessMm, CANONICAL_CBCT_SETTINGS.mprThicknessMm);
		assert.strictEqual(sanitized.panoThicknessMm, CANONICAL_CBCT_SETTINGS.panoThicknessMm);
	} finally {
		(globalThis as { window?: unknown }).window = prevWindow;
	}
});

test("Doctor CBCT Defaults — reset restores canonical standard", () => {
	const storage = new Map<string, string>();
	storage.set(
		DOCTOR_CBCT_SETTINGS_STORAGE_KEY,
		JSON.stringify({ windowWidth: 2000, windowLevel: 800 }),
	);

	const prevWindow = (globalThis as { window?: unknown }).window;
	(globalThis as { window?: unknown }).window = {
		localStorage: {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => storage.set(k, v),
			removeItem: (k: string) => storage.delete(k),
		},
		dispatchEvent: () => true,
	};

	try {
		const canon = resetDoctorCbctSettings();
		assert.strictEqual(canon.windowWidth, 2600);
		assert.strictEqual(canon.windowLevel, 720);
		assert.strictEqual(canon.gamma, 1.05);
		assert.strictEqual(canon.mprThicknessMm, 0.5);
		assert.strictEqual(canon.panoThicknessMm, 6.5);
		assert.strictEqual(storage.has(DOCTOR_CBCT_SETTINGS_STORAGE_KEY), false);
	} finally {
		(globalThis as { window?: unknown }).window = prevWindow;
	}
});

test("DoctorCbctPreferencesCard, DoctorCbctSettingsModal & DoctorClinicalPreferencesSection render cleanly without disabled CTA", () => {
	const cardHtml = renderToStaticMarkup(React.createElement(DoctorCbctPreferencesCard));
	assert.ok(cardHtml.includes('data-testid="doctor-cbct-preferences-card"'));
	assert.strictEqual(hasDisabledButtonAttr(cardHtml), false);
	assert.ok(cardHtml.includes(`${CANONICAL_CBCT_SETTINGS.windowWidth}/${CANONICAL_CBCT_SETTINGS.windowLevel}`), "Card must show canonical WW/WL from SSOT");
	assert.strictEqual(cardHtml.includes("4025"), false, "Card must not display stale 4025 value");
	assert.strictEqual(cardHtml.includes("525"), false, "Card must not display stale 525 value");

	const modalOpenHtml = renderToStaticMarkup(
		React.createElement(DoctorCbctSettingsModal, { isOpen: true, onClose: () => {} }),
	);
	assert.ok(modalOpenHtml.includes('data-testid="doctor-cbct-settings-modal"'));
	assert.ok(modalOpenHtml.includes("Интерактивный тюнер КЛКТ"));
	assert.ok(modalOpenHtml.includes(`${CANONICAL_CBCT_SETTINGS.windowWidth}/${CANONICAL_CBCT_SETTINGS.windowLevel}`));
	assert.strictEqual(modalOpenHtml.includes("4025"), false);
	assert.strictEqual(modalOpenHtml.includes("525"), false);

	const modalFooterHtml = renderToStaticMarkup(
		React.createElement(DoctorCbctModalFooter, { onResetCanonical: () => {}, onClose: () => {}, onSaveDefaults: () => {} }),
	);
	assert.ok(modalFooterHtml.includes(`${CANONICAL_CBCT_SETTINGS.windowWidth}/${CANONICAL_CBCT_SETTINGS.windowLevel}`));
	assert.strictEqual(modalFooterHtml.includes("4025"), false);

	const slidersHtml = renderToStaticMarkup(
		React.createElement(DoctorCbctWindowSliders, {
			windowWidth: CANONICAL_CBCT_SETTINGS.windowWidth,
			onWindowWidthChange: () => {},
			windowLevel: CANONICAL_CBCT_SETTINGS.windowLevel,
			onWindowLevelChange: () => {},
			gamma: CANONICAL_CBCT_SETTINGS.gamma,
			onGammaChange: () => {},
		}),
	);
	assert.ok(slidersHtml.includes(`базово: ${CANONICAL_CBCT_SETTINGS.windowWidth}`));
	assert.ok(slidersHtml.includes(`базово: ${CANONICAL_CBCT_SETTINGS.windowLevel}`));
	assert.ok(slidersHtml.includes(`базово: ${CANONICAL_CBCT_SETTINGS.gamma.toFixed(2)}`));
	assert.strictEqual(slidersHtml.includes("4025"), false);
	assert.strictEqual(slidersHtml.includes("1.50"), false);

	const canonPreset = CBCT_QUICK_TISSUE_PRESETS[0];
	assert.ok(canonPreset);
	assert.strictEqual(canonPreset.ww, CANONICAL_CBCT_SETTINGS.windowWidth);
	assert.strictEqual(canonPreset.wl, CANONICAL_CBCT_SETTINGS.windowLevel);
	assert.strictEqual(canonPreset.gamma, CANONICAL_CBCT_SETTINGS.gamma);
	assert.strictEqual(canonPreset.air, CANONICAL_CBCT_SETTINGS.airCutoffHU);
	assert.ok(canonPreset.subtitle.includes(`${CANONICAL_CBCT_SETTINGS.windowWidth} / ${CANONICAL_CBCT_SETTINGS.windowLevel} HU`));

	const modalClosed = renderToStaticMarkup(
		React.createElement(DoctorCbctSettingsModal, { isOpen: false, onClose: () => {} }),
	);
	assert.strictEqual(modalClosed, "");

	const sectionHtml = renderToStaticMarkup(
		React.createElement(DoctorClinicalPreferencesSection, {}),
	);
	assert.ok(sectionHtml.includes('data-testid="doctor-clinical-preferences-section"'));
	assert.ok(sectionHtml.includes("Клинические настройки врача"));
});
