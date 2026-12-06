import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { clickNode, findNodeByTestId, setupMockDom } from "../../schedule/__tests__/scheduleMockDomHarness.js";
import { PatientSafetyBanner } from "../tabs/generalInfo/PatientSafetyBanner.js";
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

	it("3.3. clicking btn-somatic-healthy-norm invokes onApplySomaticNorm and updates profile to DEFAULT_SOMATIC_HEALTHY_NORM", async () => {
		const prevDoc = Reflect.get(globalThis, "document");
		const prevWin = Reflect.get(globalThis, "window");
		const { doc } = setupMockDom();
		const container = doc.createElement("div");
		doc.body.appendChild(container);

		let normCalls = 0;
		let updatedProfile: PatientClinicalSafetyProfile | null = null;
		let root: Root | null = null;

		try {
			root = createRoot(container);
			await act(async () => {
				root?.render(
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
			});

			const btn = findNodeByTestId(container, "btn-somatic-healthy-norm");
			assert.ok(btn, "Norm button must be mounted in DOM");
			await clickNode(btn);

			assert.ok(updatedProfile !== null, "Clicking Norm must emit updated healthy profile");
			const profileSnapshot: PatientClinicalSafetyProfile = updatedProfile;
			assert.strictEqual(profileSnapshot.hasNsaidAllergy, DEFAULT_SOMATIC_HEALTHY_NORM.hasNsaidAllergy);
			assert.strictEqual(isSomaticProfilePhysiologicalNorm(profileSnapshot), true);

			await act(async () => {
				root?.render(
					React.createElement(PatientSafetyBanner, {
						mode: "full",
						currentProfile: { pregnancyTrimester: "none", hasPenicillinAllergy: true },
						patientId: "pat-norm-click",
						onToggleAllergy: () => {},
						onApplySomaticNorm: () => {
							normCalls += 1;
						},
					}),
				);
			});
			const btn2 = findNodeByTestId(container, "btn-somatic-healthy-norm");
			assert.ok(btn2);
			await clickNode(btn2);
			assert.strictEqual(normCalls, 1);
		} finally {
			await act(async () => {
				root?.unmount();
			});
			if (prevDoc === undefined) {
				Reflect.deleteProperty(globalThis, "document");
			} else {
				Reflect.set(globalThis, "document", prevDoc);
			}
			if (prevWin === undefined) {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Reflect.set(globalThis, "window", prevWin);
			}
		}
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
		assert.strictEqual(html.includes('disabled=""'), false);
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
