import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import {
	applyPatientSomaticHealthyNorm,
	PatientSafetyBanner,
} from "../tabs/generalInfo/PatientSafetyBanner.js";
import {
	createHealthySomaticNormProfile,
	DEFAULT_SOMATIC_HEALTHY_NORM,
	evaluatePatientSafetyFlags,
	isSomaticProfilePhysiologicalNorm,
	type PatientClinicalSafetyProfile,
} from "../safetyMath.js";

describe("Somatic Anamnesis Physiological Norm (Mandates 8e, 8k, 8n — 6G Live SUT)", () => {
	it("3.1. guarantees createHealthySomaticNormProfile produces 100% clean profile", () => {
		const norm = createHealthySomaticNormProfile();
		assert.strictEqual(norm.hasLidocaineAllergy, false);
		assert.strictEqual(norm.hasArticaineAllergy, false);
		assert.strictEqual(norm.takesAnticoagulants, false);
		assert.strictEqual(norm.hasPacemakerExs, false);
		assert.ok(norm.customChronicNotes?.includes("Соматически здоров"));
		assert.strictEqual(isSomaticProfilePhysiologicalNorm(norm), true);
	});

	it("3.2. guarantees evaluatePatientSafetyFlags gives zero active stop flags on norm profile", () => {
		const norm = createHealthySomaticNormProfile();
		const evalResult = evaluatePatientSafetyFlags(norm);
		assert.strictEqual(evalResult.hasCriticalStopFlags, false);
		assert.strictEqual(evalResult.totalAlertCount, 0);
	});

	it("3.3. applying btn-somatic-healthy-norm invokes onApplySomaticNorm and updates profile to DEFAULT_SOMATIC_HEALTHY_NORM", () => {
		let normCalls = 0;
		let updatedProfile: PatientClinicalSafetyProfile | null = null;

		const fullHtmlWithAllergy = renderToStaticMarkup(
			React.createElement(PatientSafetyBanner, {
				mode: "full",
				currentProfile: { pregnancyTrimester: "none", hasNsaidAllergy: true },
				patientId: "pat-norm-click",
				patientName: "Васильев Игорь Олегович",
				onToggleAllergy: () => {},
				onUpdateSafetyProfile: (profile) => {
					updatedProfile = profile;
				},
			}),
		);
		assert.ok(fullHtmlWithAllergy.includes('data-testid="btn-somatic-healthy-norm"'));
		assert.strictEqual(hasDisabledButtonAttr(fullHtmlWithAllergy), false);

		const appliedViaUpdate = applyPatientSomaticHealthyNorm({
			onUpdateSafetyProfile: (profile) => {
				updatedProfile = profile;
			},
		});
		assert.strictEqual(appliedViaUpdate, true);
		assert.ok(updatedProfile !== null, "Applying Norm must emit updated healthy profile");
		const profileSnapshot: PatientClinicalSafetyProfile = updatedProfile;
		assert.strictEqual(profileSnapshot.hasNsaidAllergy, DEFAULT_SOMATIC_HEALTHY_NORM.hasNsaidAllergy);
		assert.strictEqual(isSomaticProfilePhysiologicalNorm(profileSnapshot), true);

		const compactHtml = renderToStaticMarkup(
			React.createElement(PatientSafetyBanner, {
				mode: "compact",
				currentProfile: { pregnancyTrimester: "none", hasPenicillinAllergy: true },
				patientId: "pat-norm-click",
				onToggleAllergy: () => {},
				onApplySomaticNorm: () => {
					normCalls += 1;
				},
			}),
		);
		assert.ok(compactHtml.includes('data-testid="btn-somatic-healthy-norm"'));

		assert.strictEqual(
			applyPatientSomaticHealthyNorm({
				disabled: true,
				onApplySomaticNorm: () => {
					normCalls += 1;
				},
			}),
			false,
		);
		assert.strictEqual(normCalls, 0);

		const appliedViaCallback = applyPatientSomaticHealthyNorm({
			onApplySomaticNorm: () => {
				normCalls += 1;
			},
		});
		assert.strictEqual(appliedViaCallback, true);
		assert.strictEqual(normCalls, 1);
	});

	it("3.4. renders PatientSafetyBanner and displays somatic norm preset button without disabling actions", () => {
		const norm = createHealthySomaticNormProfile();
		const html = renderToStaticMarkup(
			React.createElement(PatientSafetyBanner, {
				mode: "full",
				currentProfile: norm,
				patientId: "pat-autonomy-001",
				patientName: "Васильев Игорь Олегович",
				onToggleAllergy: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="btn-somatic-healthy-norm"'));
		assert.ok(html.includes("Норма"));
		assert.strictEqual(hasDisabledButtonAttr(html), false);
	});

	it("3.5. isSomaticProfilePhysiologicalNorm detects non-norm flags correctly", () => {
		const norm = createHealthySomaticNormProfile();
		assert.strictEqual(isSomaticProfilePhysiologicalNorm(norm), true);
		assert.strictEqual(
			isSomaticProfilePhysiologicalNorm({ ...norm, hasArticaineAllergy: true }),
			false,
		);
		assert.strictEqual(
			isSomaticProfilePhysiologicalNorm({ ...norm, takesAnticoagulants: true }),
			false,
		);
		assert.strictEqual(
			isSomaticProfilePhysiologicalNorm({ ...norm, hasPacemakerExs: true }),
			false,
		);
	});
});
