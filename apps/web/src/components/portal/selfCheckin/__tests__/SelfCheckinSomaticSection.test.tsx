import "../../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SelfCheckinSomaticSection } from "../SelfCheckinSomaticSection";
import { buildSelfCheckinSomaticProfile } from "../useMobileSelfCheckinState";
import { ToothSomaticStatusBanner } from "../../../diagnostics/toothDrawer/ToothSomaticStatusBanner";

describe("SelfCheckinSomaticSection & ToothSomaticStatusBanner (ROT-061 Wave 1 6G)", () => {
	it("renders exactly 2 calm textareas and physiological norm shortcut with zero disabled buttons", () => {
		const html = renderToStaticMarkup(
			createElement(SelfCheckinSomaticSection, {
				isNormApplied: false,
				allergyDetails: "",
				setAllergyDetails: () => {},
				chronicConditions: "",
				setChronicConditions: () => {},
				onApplyPhysiologicalNorm: () => {},
				onApplyPhysiologicalNormAndFinish: () => {},
				onCompleteCheckin: () => {},
				isSubmitting: false,
			}),
		);

		assert.ok(html.includes('data-testid="selfcheckin-somatic-fields"'));
		assert.ok(html.includes('data-testid="allergy-details-input"'));
		assert.ok(html.includes('data-testid="chronic-conditions-input"'));
		assert.ok(html.includes("Аллергии на лекарства"));
		assert.ok(html.includes("Хронические состояния"));
		assert.ok(html.includes('data-testid="somatic-norm-dominant-btn"'));
		assert.ok(html.includes('data-testid="somatic-complete-checkin-btn"'));
		const textareaCount = (html.match(/<textarea\b/g) ?? []).length;
		assert.equal(textareaCount, 2, "Must render exactly 2 calm health fields");
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false, "Primary CTA must never be disabled");
		assert.equal(html.includes('data-testid="norm-active-pill"'), false);
	});

	it("shows norm badge when norm is applied and reflects filled values", () => {
		const normHtml = renderToStaticMarkup(
			createElement(SelfCheckinSomaticSection, {
				isNormApplied: true,
				allergyDetails: "",
				setAllergyDetails: () => {},
				chronicConditions: "",
				setChronicConditions: () => {},
				onApplyPhysiologicalNorm: () => {},
				onApplyPhysiologicalNormAndFinish: () => {},
				onCompleteCheckin: () => {},
				isSubmitting: false,
			}),
		);
		assert.ok(normHtml.includes('data-testid="norm-active-pill"'));
		assert.ok(normHtml.includes("Норма отмечена"));

		const filledHtml = renderToStaticMarkup(
			createElement(SelfCheckinSomaticSection, {
				isNormApplied: false,
				allergyDetails: "Лидокаин",
				setAllergyDetails: () => {},
				chronicConditions: "Гипертония",
				setChronicConditions: () => {},
				onApplyPhysiologicalNorm: () => {},
				onApplyPhysiologicalNormAndFinish: () => {},
				onCompleteCheckin: () => {},
				isSubmitting: true,
			}),
		);
		assert.ok(filledHtml.includes("Лидокаин"));
		assert.ok(filledHtml.includes("Гипертония"));
		assert.ok(filledHtml.includes("Сохраняем"));
		assert.equal(filledHtml.includes("Сохраняем…"), false);
	});

	it("buildSelfCheckinSomaticProfile trims inputs and disables isNorm whenever either field is non-empty", () => {
		assert.deepEqual(buildSelfCheckinSomaticProfile("   ", "\n", true), {
			allergies: { hasAllergies: false, details: "" },
			chronicConditions: "",
			isNorm: true,
		});
		assert.deepEqual(buildSelfCheckinSomaticProfile(" Пенициллин ", "", true), {
			allergies: { hasAllergies: true, details: "Пенициллин" },
			chronicConditions: "",
			isNorm: false,
		});
		assert.deepEqual(buildSelfCheckinSomaticProfile("", " Диабет 2 типа ", true), {
			allergies: { hasAllergies: false, details: "" },
			chronicConditions: "Диабет 2 типа",
			isNorm: false,
		});
		assert.deepEqual(buildSelfCheckinSomaticProfile("", "", false), {
			allergies: { hasAllergies: false, details: "" },
			chronicConditions: "",
			isNorm: false,
		});
	});

	it("ToothSomaticStatusBanner guarantees 0px (null) for healthy norm and negative allergy text, and shows calm banner on real allergy", () => {
		assert.equal(
			renderToStaticMarkup(createElement(ToothSomaticStatusBanner, { patient: undefined })),
			"",
		);
		assert.equal(
			renderToStaticMarkup(
				createElement(ToothSomaticStatusBanner, {
					patient: {
						id: "pat-healthy",
						fullName: "Здоров И.И.",
						allergies: "Аллергий нет",
						hasCardioRisk: false,
						hasAsthma: false,
						isPregnant: false,
					},
				}),
			),
			"",
			"Healthy norm and explicit negative allergy text must render 0px",
		);

		const alertHtml = renderToStaticMarkup(
			createElement(ToothSomaticStatusBanner, {
				patient: {
					id: "pat-allergy",
					fullName: "Аллергик И.И.",
					allergies: "Лидокаин",
				},
			}),
		);
		assert.ok(alertHtml.includes('data-testid="tooth-somatic-risk-alert"'));
		assert.ok(alertHtml.includes("Аллергоанамнез отягощён"));
		assert.ok(alertHtml.includes("Лидокаин"));
	});
});
