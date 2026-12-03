/**
 * somaticBloatExterminatorWave55.test.tsx
 *
 * Targeted Unit Tests for Somatic & Anamnesis Bloat Exterminator (Wave 55).
 *
 * CONSTITUTIONAL MANDATES TESTED:
 * - Supreme Law: THE HAMMER MASTER PROMPT & .agents/AGENTS.md
 * - Mandate 8e: Doctor Autonomy (1-click physiological norm by default, 0 disabled buttons due to somatic/anamnesis fields).
 * - Mandate 8i: Ambulatory Dental Context (Strictly chairside dental risks: diabetes, pacemaker, anticoagulants, pregnancy, drug allergies; zero hospital bloat).
 * - Mandate 8k: Friction-Killer Law (CRM != Reality Simulator, 1-click presets and batch filling).
 * - Mandate 8s: Anti-Bloat Law (Single authoritative components, zero redundant parallel questionnaires).
 * - Mandate 8d item 7: Sanctity of Medical Records (Zero cartoon emojis in clinical protocols and anamnesis records).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";

import {
	DEFAULT_SOMATIC_HEALTHY_NORM,
	createHealthySomaticNormProfile,
	evaluatePatientSafetyFlags,
	formatSafetyProfileToDiaryText,
	isSomaticProfilePhysiologicalNorm,
} from "../../patients/safetyMath";
import { SomaticAnamnesisCard } from "../SomaticAnamnesisCard";
import { PatientSafetyBanner } from "../../patients/tabs/generalInfo/PatientSafetyBanner";
import { validatePatientIntakeQuestionnaire } from "../../../documentValidators";
import { requiredDocumentField } from "../../../documentLogic/documentStateHydrator";
import {
	buildConsolidatedAllergyChip,
	buildConsolidatedSomaticChip,
} from "../../visit/view/viewStateModules/visitCriticalChipsBuilder";
import { calculateActivePatientCriticalBadges } from "../../visit/view/visitCriticalBadges";
import {
	DENTAL_ALLERGENS,
	DENTAL_HISTORY_ITEMS,
	PATIENT_COMPLAINTS_LIST,
	SOMATIC_STOP_FACTORS,
} from "../../visit/VisitAnamnesisTab";
import { executeApplySomaticNormAutonomy } from "../../../VisitView";

// Cartoon emoji regex per Mandate 8d item 7
const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

function hasCartoonEmojis(text: string): boolean {
	return CARTOON_EMOJI_REGEX.test(text);
}

describe("Wave 55: Somatic & Anamnesis Bloat Exterminator", () => {
	describe("1. 1-Click Physiological Norm & Explicit Infection Denial (Mandates 8e, 8k)", () => {
		it("DEFAULT_SOMATIC_HEALTHY_NORM contains explicit infectious disease denial in customChronicNotes", () => {
			assert.ok(
				DEFAULT_SOMATIC_HEALTHY_NORM.customChronicNotes?.includes("Соматически здоров"),
				"Default norm must include 'Соматически здоров'",
			);
			assert.ok(
				DEFAULT_SOMATIC_HEALTHY_NORM.customChronicNotes?.includes("Аллергоанамнез не отягощен"),
				"Default norm must include 'Аллергоанамнез не отягощен'",
			);
			assert.ok(
				DEFAULT_SOMATIC_HEALTHY_NORM.customChronicNotes?.includes("гепатит B/C, ВИЧ, сифилис"),
				"Default norm must explicitly deny hepatitis B/C, HIV, syphilis",
			);
		});

		it("createHealthySomaticNormProfile generates clean norm with 0 active stop flags", () => {
			const profile = createHealthySomaticNormProfile();
			const evalResult = evaluatePatientSafetyFlags(profile);

			assert.strictEqual(evalResult.hasCriticalStopFlags, false);
			assert.strictEqual(evalResult.hasHighRiskFlags, false);
			assert.strictEqual(evalResult.totalAlertCount, 0);
			assert.strictEqual(isSomaticProfilePhysiologicalNorm(profile), true);
		});

		it("executeApplySomaticNormAutonomy populates anamnesis with explicit infection denial", () => {
			const diary: Record<string, string> = {};
			const result = executeApplySomaticNormAutonomy({
				updateVisitNoteField: (field, val) => {
					diary[field] = val;
				},
			});

			assert.strictEqual(result.executed, true);
			const anamnesis = diary.anamnesis;
			assert.ok(anamnesis, "diary.anamnesis must be defined");
			assert.ok(anamnesis.includes("Соматически здоров"));
			assert.ok(anamnesis.includes("гепатит B/C, ВИЧ, сифилис"));
			assert.ok(anamnesis.includes("Физиологическая норма"));
		});

		it("formatSafetyProfileToDiaryText defaults to clean norm with infection denial", () => {
			const text = formatSafetyProfileToDiaryText(DEFAULT_SOMATIC_HEALTHY_NORM);
			assert.ok(text.includes("Соматически здоров"));
			assert.ok(text.includes("гепатит B/C, ВИЧ, сифилис"));
		});
	});

	describe("2. isSomaticProfilePhysiologicalNorm Rigorous Verification", () => {
		it("returns true for clean norm profile", () => {
			assert.strictEqual(isSomaticProfilePhysiologicalNorm(DEFAULT_SOMATIC_HEALTHY_NORM), true);
			assert.strictEqual(isSomaticProfilePhysiologicalNorm(null), true);
			assert.strictEqual(isSomaticProfilePhysiologicalNorm(undefined), true);
		});

		it("detects NSAID allergy as non-norm", () => {
			assert.strictEqual(
				isSomaticProfilePhysiologicalNorm({
					...DEFAULT_SOMATIC_HEALTHY_NORM,
					hasNsaidAllergy: true,
				}),
				false,
			);
		});

		it("detects anticoagulant therapy as non-norm", () => {
			assert.strictEqual(
				isSomaticProfilePhysiologicalNorm({
					...DEFAULT_SOMATIC_HEALTHY_NORM,
					hasAnticoagulantTherapy: true,
				}),
				false,
			);
		});

		it("detects bisphosphonate therapy as non-norm", () => {
			assert.strictEqual(
				isSomaticProfilePhysiologicalNorm({
					...DEFAULT_SOMATIC_HEALTHY_NORM,
					hasBisphosphonateTherapy: true,
				}),
				false,
			);
		});

		it("detects sulfite and iodine allergies as non-norm", () => {
			assert.strictEqual(
				isSomaticProfilePhysiologicalNorm({
					...DEFAULT_SOMATIC_HEALTHY_NORM,
					hasSulfitesAllergy: true,
				}),
				false,
			);
			assert.strictEqual(
				isSomaticProfilePhysiologicalNorm({
					...DEFAULT_SOMATIC_HEALTHY_NORM,
					hasIodineAllergy: true,
				}),
				false,
			);
		});
	});

	describe("3. Outpatient Dental Context Only & Zero Hospital Inpatient Bloat (Mandate 8i)", () => {
		it("safetyMath profile & evaluatePatientSafetyFlags focus strictly on outpatient dental risks without hospital bloat", () => {
			const profile = createHealthySomaticNormProfile();
			const keys = Object.keys(profile);

			assert.strictEqual(keys.includes("bloodGroup"), false, "Must not contain bloodGroup (hospital bloat)");
			assert.strictEqual(keys.includes("rhFactor"), false, "Must not contain rhFactor (hospital bloat)");
			assert.strictEqual(keys.includes("transfusionHistory"), false, "Must not contain transfusionHistory (hospital bloat)");
			assert.strictEqual(keys.includes("palliativeCare"), false, "Must not contain palliativeCare (hospital bloat)");
			assert.strictEqual(keys.includes("kellAntigen"), false, "Must not contain kellAntigen (hospital bloat)");

			const highRiskEval = evaluatePatientSafetyFlags({
				...profile,
				hasArticaineAllergy: true,
				hasPacemakerExs: true,
				takesAnticoagulants: true,
				takesBisphosphonates: true,
				hasDiabetesMellitus: true,
				pregnancyTrimester: "trimester_2",
			});
			assert.strictEqual(highRiskEval.hasCriticalStopFlags, true);
			assert.strictEqual(highRiskEval.maxSeverity, "critical");
			assert.ok(highRiskEval.totalAlertCount >= 4);
			assert.ok(highRiskEval.activeFlags.length >= 4);
		});

		it("SomaticAnamnesisCard renders outpatient dental pathologies cleanly via SSR", () => {
			const html = renderToString(React.createElement(SomaticAnamnesisCard, {}));

			assert.ok(html.includes('data-testid="somatic-anamnesis-card"'), "Must render somatic-anamnesis-card");
			assert.ok(html.includes("Артикаин"), "Must include articaine allergy control");
			assert.ok(html.includes("ЭКС") || html.includes("Кардиостимулятор"), "Must include pacemaker check");
			assert.ok(html.includes("Антикоагулянты"), "Must include anticoagulants");
			assert.ok(html.includes("Бисфосфонаты"), "Must include bisphosphonates");
			assert.ok(html.includes("Сахарный диабет") || html.includes("Диабет"), "Must include diabetes");
			assert.ok(html.includes("Беременность"), "Must include pregnancy trimester");

			assert.strictEqual(html.includes("грудь_пальпация"), false);
			assert.strictEqual(html.includes("койко_день"), false);
			assert.strictEqual(html.includes("гемотрансфузия"), false);
		});
	});

	describe("4. Tier 1 Critical Badges & Doctor Autonomy in VisitView (Mandates 8e, 8i)", () => {
		it("visitCriticalChipsBuilder separates allergy vs somatic critical badges cleanly", () => {
			const badges = calculateActivePatientCriticalBadges({
				allergies: "Лидокаин",
				clinicalSafetyProfile: {
					...createHealthySomaticNormProfile(),
					hasArticaineAllergy: true,
					hasPacemakerExs: true,
					takesAnticoagulants: true,
					hasDiabetesMellitus: true,
					pregnancyTrimester: "trimester_1",
					takesBisphosphonates: true,
				},
			});

			const allergyChip = buildConsolidatedAllergyChip({ allergies: "Лидокаин" }, badges);
			const somaticChip = buildConsolidatedSomaticChip(badges);

			assert.ok(allergyChip && allergyChip.includes("Аллергия:"));
			assert.ok(somaticChip && somaticChip.includes("Риск:"));
			assert.strictEqual(allergyChip.includes("ЭКС"), false, "Allergy chip must not absorb somatic pacemaker flag");
			assert.strictEqual(somaticChip.includes("Лидокаин"), false, "Somatic chip must not absorb drug allergy");
		});

		it("PatientSafetyBanner renders 1-click somatic norm button in full mode", () => {
			const html = renderToString(
				React.createElement(PatientSafetyBanner, {
					currentProfile: createHealthySomaticNormProfile(),
					mode: "full",
					onToggleAllergy: () => {},
				}),
			);

			assert.ok(html.includes('data-testid="btn-somatic-healthy-norm"'), "PatientSafetyBanner must render btn-somatic-healthy-norm");
			assert.ok(html.includes('data-testid="somatic-anamnesis-card"'), "Full mode must embed SomaticAnamnesisCard");
		});
	});

	describe("5. Document Validation Autonomy & Zero Disabled Buttons (Mandate 8e)", () => {
		it("validatePatientIntakeQuestionnaire does not block document generation on intakeAccuracyConfirmed", () => {
			const intakeState: Parameters<typeof validatePatientIntakeQuestionnaire>[0] = {
				intakeChiefComplaint: "Первичный осмотр",
				intakeAllergyStatus: "Аллергии отрицает",
				intakeCurrentMedications: "Не принимает",
				intakeChronicConditions: "Хронические заболевания отрицает",
				intakeAnticoagulants: "Не принимает",
				intakeInfectiousRiskNotes: "Инфекционные риски отрицает",
				intakeCardioEndocrineNotes: "Соматически здоров",
				intakeAccuracyConfirmed: false,
				requiredDocumentField,
			};

			const result = validatePatientIntakeQuestionnaire(intakeState);
			assert.strictEqual(
				result,
				null,
				"validatePatientIntakeQuestionnaire must return null (no error) even if intakeAccuracyConfirmed is false",
			);
		});

		it("PatientSafetyBanner and SomaticAnamnesisCard render 0 disabled buttons", () => {
			const bannerHtml = renderToString(
				React.createElement(PatientSafetyBanner, {
					currentProfile: createHealthySomaticNormProfile(),
					mode: "full",
					onToggleAllergy: () => {},
				}),
			);
			const cardHtml = renderToString(React.createElement(SomaticAnamnesisCard, {}));

			assert.strictEqual(
				/disabled\s*=|disabled[\s>]/i.test(bannerHtml),
				false,
				"PatientSafetyBanner must render 0 disabled controls",
			);
			assert.strictEqual(
				/disabled\s*=|disabled[\s>]/i.test(cardHtml),
				false,
				"SomaticAnamnesisCard must render 0 disabled controls",
			);
		});
	});

	describe("6. Sanctity of Medical Records & Zero Cartoon Emojis (Mandate 8d item 7)", () => {
		it("formatSafetyProfileToDiaryText contains zero cartoon emojis", () => {
			const text = formatSafetyProfileToDiaryText(createHealthySomaticNormProfile());
			assert.strictEqual(hasCartoonEmojis(text), false);
			assert.ok(text.includes("Соматически здоров"));
		});

		it("SomaticAnamnesisCard rendered markup contains zero cartoon emojis", () => {
			const html = renderToString(React.createElement(SomaticAnamnesisCard, {}));
			assert.strictEqual(hasCartoonEmojis(html), false);
		});

		it("PatientSafetyBanner rendered markup contains zero cartoon emojis", () => {
			const html = renderToString(
				React.createElement(PatientSafetyBanner, {
					currentProfile: createHealthySomaticNormProfile(),
					mode: "full",
					onToggleAllergy: () => {},
				}),
			);
			assert.strictEqual(hasCartoonEmojis(html), false);
		});

		it("VisitAnamnesisTab clinical dictionaries contain zero cartoon emojis", () => {
			const combined = [
				...DENTAL_ALLERGENS.map((x) => `${x.label} ${x.value}`),
				...SOMATIC_STOP_FACTORS.map((x) => `${x.label} ${x.key}`),
				...DENTAL_HISTORY_ITEMS.map((x) => `${x.label} ${x.key}`),
				...PATIENT_COMPLAINTS_LIST,
			].join(" ");
			assert.ok(DENTAL_ALLERGENS.length > 0 && SOMATIC_STOP_FACTORS.length > 0);
			assert.strictEqual(hasCartoonEmojis(combined), false);
		});
	});
});
