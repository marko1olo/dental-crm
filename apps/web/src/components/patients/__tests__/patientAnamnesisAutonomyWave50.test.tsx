import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { AllergyChipsGrid } from "../tabs/generalInfo/AllergyChipsGrid.js";
import { PatientSafetyBannerCompact } from "../tabs/generalInfo/PatientSafetyBannerCompact.js";
import { SomaticAnamnesisCard } from "../../clinical/SomaticAnamnesisCard.js";
import { evaluatePatientSafetyFlags, type PatientClinicalSafetyProfile } from "../safetyMath.js";

describe("3. Somatic Anamnesis & Allergy Presets / Toggles (Canonical SSOT)", () => {
	it("3.1. renders all 3 allergy preset buttons with exact testids and min-h-[44px] sm:min-h-[32px]", () => {
		const html = renderToString(
			React.createElement(AllergyChipsGrid, {
				currentProfile: {
					pregnancyTrimester: "none",
					hasNsaidAllergy: false,
					hasPenicillinAllergy: false,
					hasLatexAllergy: false,
				},
				disabled: false,
				onToggleAllergy: () => {},
				variant: "full",
			}),
		);
		assert.equal(html.includes('data-testid="toggle-allergy-penicillin"'), true);
		assert.equal(html.includes('data-testid="toggle-allergy-nsaid"'), true);
		assert.equal(html.includes('data-testid="toggle-allergy-latex"'), true);
		assert.equal(html.includes("min-h-[44px] sm:min-h-[32px]"), true);
	});

	it("3.2. reflects active state for hasNsaidAllergy toggle in AllergyChipsGrid", () => {
		const inactiveHtml = renderToString(
			React.createElement(AllergyChipsGrid, {
				currentProfile: {
					pregnancyTrimester: "none",
					hasNsaidAllergy: false,
					hasPenicillinAllergy: false,
					hasLatexAllergy: false,
				},
				disabled: false,
				onToggleAllergy: () => {},
				variant: "full",
			}),
		);
		const activeHtml = renderToString(
			React.createElement(AllergyChipsGrid, {
				currentProfile: {
					pregnancyTrimester: "none",
					hasNsaidAllergy: true,
					hasPenicillinAllergy: false,
					hasLatexAllergy: false,
				},
				disabled: false,
				onToggleAllergy: () => {},
				variant: "full",
			}),
		);
		assert.equal(activeHtml.includes('data-testid="toggle-allergy-nsaid"'), true);
		assert.equal(activeHtml.includes("НПВП / Аспирин"), true);
		assert.notEqual(activeHtml, inactiveHtml);
	});

	it("3.3. renders AllergyChipsGrid and outputs allergy toggle buttons in HTML", () => {
		const testProfile: PatientClinicalSafetyProfile = {
			pregnancyTrimester: "none",
			hasNsaidAllergy: true,
			hasPenicillinAllergy: false,
			hasLatexAllergy: false,
		};
		const html = renderToString(
			React.createElement(AllergyChipsGrid, {
				currentProfile: testProfile,
				disabled: false,
				onToggleAllergy: () => {},
				variant: "full",
			}),
		);

		assert.ok(html.includes('data-testid="toggle-allergy-penicillin"'));
		assert.ok(html.includes("Пенициллины"));
		assert.ok(html.includes('data-testid="toggle-allergy-nsaid"'));
		assert.ok(html.includes("НПВП / Аспирин"));
		assert.ok(html.includes('data-testid="toggle-allergy-latex"'));
		assert.ok(html.includes("Латекс"));
	});

	it("3.4. renders SomaticAnamnesisCard with canonical testid and physiological norm CTA", () => {
		const html = renderToString(
			React.createElement(SomaticAnamnesisCard, {
				patientId: "test-pat-50",
				patientName: "Смирнова Елена Дмитриевна",
			}),
		);

		assert.ok(html.includes('data-testid="somatic-anamnesis-card"'));
		assert.ok(html.includes('data-testid="mark-somatic-norm-btn"'));
		assert.ok(html.includes("Соматически здоров (норма)"));
	});

	it("3.5. PatientSafetyBannerCompact hides 3 duplicate (Норма) chips when norm is active and expands when allergy exists", () => {
		const normProfile: PatientClinicalSafetyProfile = {
			pregnancyTrimester: "none",
			hasNsaidAllergy: false,
			hasPenicillinAllergy: false,
			hasLatexAllergy: false,
		};
		const normHtml = renderToString(
			React.createElement(PatientSafetyBannerCompact, {
				currentProfile: normProfile,
				safetyEvaluation: evaluatePatientSafetyFlags(normProfile),
				disabled: false,
				handleApplyNormAction: () => {},
				onToggleAllergy: () => {},
			}),
		);
		assert.equal(normHtml.includes('data-testid="toggle-allergy-penicillin"'), false);
		assert.equal(normHtml.includes('data-testid="toggle-allergy-nsaid"'), false);
		assert.equal(normHtml.includes('data-testid="toggle-allergy-latex"'), false);
		assert.equal(normHtml.includes('data-testid="btn-expand-allergy-chips"'), true);

		const allergyProfile: PatientClinicalSafetyProfile = {
			...normProfile,
			hasPenicillinAllergy: true,
		};
		const allergyHtml = renderToString(
			React.createElement(PatientSafetyBannerCompact, {
				currentProfile: allergyProfile,
				safetyEvaluation: evaluatePatientSafetyFlags(allergyProfile),
				disabled: false,
				handleApplyNormAction: () => {},
				onToggleAllergy: () => {},
			}),
		);
		assert.equal(allergyHtml.includes('data-testid="toggle-allergy-penicillin"'), true);
	});
});
