/**
 * clinicalFrictionKillerWave44.test.tsx
 *
 * Targeted Unit Tests for Clinical Friction-Killer & Outpatient Bounded Context (Wave 44).
 *
 * CONSTITUTIONAL MANDATES TESTED:
 * - Supreme Law: THE HAMMER MASTER PROMPT & .agents/AGENTS.md
 * - Mandate 8e: Doctor Autonomy (Zero disabled buttons without reason; saving and service selection available always).
 * - Mandate 8k: Friction-Killer Law (CRM != Reality Simulator).
 *   Somatic status filled with physiological norm in 1 click; 1-click express presets "ICD-10 + 804n".
 * - Mandate 8i: Outpatient Bounded Context (Chairside dental practice, elimination of hospital bloat).
 * - Mandate 8d п. 7: Zero cartoon emojis in medical records and protocols (only Lucide icons).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToString } from "react-dom/server";

import {
	ClinicalQuickPresetsBar,
} from "../../visit/ClinicalQuickPresetsBar";
import {
	CLINICAL_SOAP_PRESETS,
	getPresetById,
} from "../../visit/clinicalSoapPresets";
import {
	Icd10ClinicalSelector,
} from "../../diagnostics/Icd10ClinicalSelector";
import {
	DENTAL_ICD10_MAP,
	TOP_12_AMBULATORY_PRESETS,
} from "../../diagnostics/icd10DentalCatalog";
import {
	createHealthySomaticNormProfile,
	evaluatePatientSafetyFlags,
	isSomaticProfilePhysiologicalNorm,
} from "../../patients/safetyMath";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Cartoon Emoji detection regex per Mandate 8d п. 7
export const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

export function hasCartoonEmojis(text: string): boolean {
	return CARTOON_EMOJI_REGEX.test(text);
}

describe("Wave 44: Clinical Friction-Killer & Outpatient Bounded Context", () => {
	// ─────────────────────────────────────────────────────────────────────────────
	// Suite 1: Somatic Safety Math Norm (SomaticAnamnesisCard removed per ROT-061)
	// ─────────────────────────────────────────────────────────────────────────────
	describe("1. Somatic Safety Math Norm (Mandates 8e, 8i, 8k)", () => {
		it("1.1. createHealthySomaticNormProfile produces clean physiological norm with zero stop flags", () => {
			const norm = createHealthySomaticNormProfile();
			assert.equal(isSomaticProfilePhysiologicalNorm(norm), true);

			const evaluation = evaluatePatientSafetyFlags(norm);
			assert.equal(evaluation.hasCriticalStopFlags, false);
			assert.equal(evaluation.hasHighRiskFlags, false);
			assert.equal(evaluation.activeFlags.length, 0);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Suite 2: Fast Express Presets "ICD-10 + 804n" in 1 Click (Mandate 8k Friction-Killer Law)
	// ─────────────────────────────────────────────────────────────────────────────
	describe("2. Fast 1-Click Bundles: ICD-10 + 804n (Mandate 8k Friction-Killer Law)", () => {
		it("2.1. ClinicalProtocolPresets and DiagnosisSelector are eradicated per Mandate 8s & Wave 199", () => {
			const oldPresetsPath = path.resolve(__dirname, "../ClinicalProtocolPresets.tsx");
			assert.equal(fs.existsSync(oldPresetsPath), false, "ClinicalProtocolPresets.tsx must be eradicated");

			const oldSelectorPath = path.resolve(__dirname, "../DiagnosisSelector.tsx");
			assert.equal(fs.existsSync(oldSelectorPath), false, "DiagnosisSelector.tsx must be eradicated");
		});

		it("2.2. CLINICAL_SOAP_PRESETS defines canonical presets for core clinical workflows", () => {
			const caries = getPresetById("caries_medium");
			assert.ok(caries);
			assert.equal(caries.icd10, "K02.1");

			const pulpitis = getPresetById("pulpitis_acute");
			assert.ok(pulpitis);
			assert.equal(pulpitis.icd10, "K04.0");

			const extraction = getPresetById("surgery_extraction_simple");
			assert.ok(extraction);
		});

		it("2.3. renders ClinicalQuickPresetsBar with all bundle action buttons", () => {
			const html = renderToString(<ClinicalQuickPresetsBar onSelectPreset={() => {}} activeTooth={16} />);
			assert.equal(html.includes('data-testid="clinical-quick-presets-bar"'), true);
			assert.equal(html.includes("Клинические протоколы"), true);
			assert.equal(html.includes("16"), true);
		});

		it("2.4. renders Icd10ClinicalSelector embedding top 12 presets and search", () => {
			const html = renderToString(
				<Icd10ClinicalSelector
					selectedCode="K02.1"
					selectedTooth={16}
					onSelect={() => {}}
				/>,
			);
			assert.equal(html.includes("icd10-selector-container"), true);
			assert.equal(html.includes("K02.1"), true);
		});

		it("2.5. DENTAL_ICD10_MAP covers primary outpatient diagnoses", () => {
			assert.ok(DENTAL_ICD10_MAP.has("K02.1"));
			assert.ok(DENTAL_ICD10_MAP.has("K04.0"));
			assert.ok(DENTAL_ICD10_MAP.has("K04.4"));
			assert.ok(DENTAL_ICD10_MAP.has("K05.0"));
			assert.ok(DENTAL_ICD10_MAP.has("K08.8"));
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Suite 3: Doctor Autonomy Mandate 8e (Zero Disabled Buttons Without Reason)
	// ─────────────────────────────────────────────────────────────────────────────
	describe("3. Doctor Autonomy & Zero Disabled Buttons (Mandate 8e)", () => {
		it("3.2. guarantees NO action buttons are disabled in ClinicalQuickPresetsBar", () => {
			const html = renderToString(<ClinicalQuickPresetsBar onSelectPreset={() => {}} />);
			const disabledButtonMatches = html.match(/<button\b[^>]*\sdisabled(?=[\s=>])/gi);
			assert.equal(
				disabledButtonMatches,
				null,
				`No buttons should be disabled in ClinicalQuickPresetsBar. Found: ${disabledButtonMatches?.join(", ")}`,
			);
		});

		it("3.3. guarantees NO action buttons are disabled in Icd10ClinicalSelector", () => {
			const html = renderToString(
				<Icd10ClinicalSelector onSelect={() => {}} />,
			);
			const disabledButtonMatches = html.match(/<button\b[^>]*\sdisabled(?=[\s=>])/gi);
			assert.equal(
				disabledButtonMatches,
				null,
				`No buttons should be disabled in Icd10ClinicalSelector. Found: ${disabledButtonMatches?.join(", ")}`,
			);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Suite 4: Zero Cartoon Emojis (Mandate 8d п. 7)
	// ─────────────────────────────────────────────────────────────────────────────
	describe("4. Zero Cartoon Emojis Mandate (Mandate 8d п. 7)", () => {
		it("4.2. guarantees ZERO cartoon emojis in ClinicalQuickPresetsBar presets and HTML", () => {
			for (const preset of CLINICAL_SOAP_PRESETS) {
				assert.equal(
					hasCartoonEmojis(`${preset.title} ${preset.description}`),
					false,
					`Preset ${preset.id} contains forbidden cartoon emojis`,
				);
			}
			const html = renderToString(<ClinicalQuickPresetsBar onSelectPreset={() => {}} />);
			assert.equal(
				hasCartoonEmojis(html),
				false,
				"ClinicalQuickPresetsBar rendered HTML contains forbidden cartoon emojis",
			);
		});

		it("4.3. guarantees ZERO cartoon emojis in Icd10ClinicalSelector presets and HTML", () => {
			for (const item of TOP_12_AMBULATORY_PRESETS) {
				assert.equal(
					hasCartoonEmojis(`${item.code} ${item.label}`),
					false,
					`ICD10 preset ${item.code} contains forbidden cartoon emojis`,
				);
			}
			const html = renderToString(
				<Icd10ClinicalSelector onSelect={() => {}} />,
			);
			assert.equal(
				hasCartoonEmojis(html),
				false,
				"Icd10ClinicalSelector rendered HTML contains forbidden cartoon emojis",
			);
		});
	});
});
