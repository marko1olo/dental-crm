import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { hasDisabledAttrOnTag } from "./helpers/htmlButtonAssertions.js";

import {
	calculateActivePatientCriticalBadges,
	type PatientForCriticalBadges,
} from "../components/visit/view/visitCriticalBadges";
import {
	buildConsolidatedAllergyChip,
} from "../components/visit/view/viewStateModules/visitCriticalChipsBuilder";
import {
	PatientAvatarAndInfoSection,
} from "../components/visit/view/visitHeaderModules/PatientAvatarAndInfoSection";
import {
	parseSafetyProfileFromText,
	evaluatePatientSafetyFlags,
	formatSafetyProfileToDiaryText,
	type PatientClinicalSafetyProfile,
} from "../components/patients/safetyMath";
import {
	EMERGENCY_SCENARIOS,
} from "../components/emergency/emergencyRescuePresets";
import { EmergencyRescueModal } from "../components/emergency/EmergencyRescueModal";

function hasDisabledHtmlAttribute(tag: string): boolean {
	if (/^<button\b/i.test(tag)) {
		return hasDisabledAttrOnTag(tag);
	}
	const withoutAttrValues = tag.replace(/=\s*(?:"[^"]*"|'[^']*')/g, "");
	return /\sdisabled(?:\s|>|\/|$)/i.test(withoutAttrValues);
}

describe("Red Team: Patient Allergy Guard & Medical Safety Inquisitor Suite", () => {
	describe("1. Patient Card Critical Allergies & Somatic Risk Parsing", () => {
		it("detects Lidocaine, Novocaine, Articaine, Penicillins, and Latex from free text notes", () => {
			const text = "Аллергия на лидокаин, новокаин, ультракаин (артикаин), амоксициллин (пенициллины), латексные перчатки";
			const profile = parseSafetyProfileFromText(text);

			assert.equal(profile.hasLidocaineAllergy, true, "Lidocaine allergy must be detected");
			assert.equal(profile.hasEsterAnestheticsAllergy, true, "Novocaine (ester) allergy must be detected");
			assert.equal(profile.hasArticaineAllergy, true, "Articaine allergy must be detected");
			assert.equal(profile.hasPenicillinAllergy, true, "Penicillin allergy must be detected");
			assert.equal(profile.hasLatexAllergy, true, "Latex allergy must be detected");
		});

		it("detects somatic risks: Pacemaker/EXS, Pregnancy, Hypertension/Cardio, Diabetes, Bisphosphonates", () => {
			const text = "Пациент с ЭКС (кардиостимулятор), ИБС, гипертония, сахарный диабет 2 типа, принимает акласту (бисфосфонаты), беременность 2 триместр";
			const profile = parseSafetyProfileFromText(text);

			assert.equal(profile.hasPacemakerExs, true, "Pacemaker must be detected");
			assert.equal(profile.hasCardiovascularDisease, true, "Cardiovascular disease must be detected");
			assert.equal(profile.hasDiabetesMellitus, true, "Diabetes must be detected");
			assert.equal(profile.takesBisphosphonates, true, "Bisphosphonates must be detected");
			assert.equal(profile.pregnancyTrimester, "trimester_2", "Pregnancy trimester 2 must be detected");
		});

		it("evaluates critical stop flags accurately with forbidden procedures", () => {
			const profile: PatientClinicalSafetyProfile = {
				hasPacemakerExs: true,
				hasLidocaineAllergy: true,
				takesBisphosphonates: true,
				pregnancyTrimester: "none",
			};
			const evaluation = evaluatePatientSafetyFlags(profile);

			assert.equal(evaluation.hasCriticalStopFlags, true, "Must have critical stop flags");
			assert.ok(evaluation.activeFlags.some((f) => f.id.includes("pacemaker")), "Pacemaker flag must be active");
			assert.ok(evaluation.activeFlags.some((f) => f.id.includes("bisphosphonate")), "Bisphosphonate flag must be active");
			assert.ok(evaluation.activeFlags.some((f) => f.id.includes("lidocaine")), "Lidocaine flag must be active");

			// Pacemaker forbidden procedures must include ultrasound scaler
			const pacemakerFlag = evaluation.activeFlags.find((f) => f.id.includes("pacemaker"));
			assert.ok(
				pacemakerFlag?.forbiddenProcedures.some((p) => p.toLowerCase().includes("ультразвук")),
				"Ultrasonic scaling must be forbidden for pacemaker patient",
			);
		});
	});

	describe("2. Active Visit Cockpit / TopBar Allergy Badges", () => {
		it("generates Lidocaine alert badge when patient has lidocaine allergy in allergies property", () => {
			const patient: PatientForCriticalBadges = {
				allergies: "Лидокаин",
			};
			const badges = calculateActivePatientCriticalBadges(patient);

			const lidoBadge = badges.find((b) => b.id === "lidocaine");
			assert.ok(lidoBadge, "Lidocaine badge must be present");
			assert.equal(lidoBadge.testId, "visit-focus-lidocaine-alert");
			assert.equal(lidoBadge.shortLabel, "ЛИДОКАИН");
			assert.ok(lidoBadge.fullLabel.includes("Лидокаин"));
			assert.equal(/Ультракаин|Септанест|Убистезин|Скандонест/i.test(JSON.stringify(badges)), false, "Critical badges must use INN, not commercial brands");
		});

		it("generates Lidocaine alert badge when allergy is in structured clinicalSafetyProfile or administrativeProfile", () => {
			const patientWithCSP: PatientForCriticalBadges = {
				clinicalSafetyProfile: {
					hasLidocaineAllergy: true,
					pregnancyTrimester: "none",
				},
			};
			const badges = calculateActivePatientCriticalBadges(patientWithCSP);
			const lidoBadge = badges.find((b) => b.id === "lidocaine");
			assert.ok(lidoBadge, "Lidocaine badge must be extracted from structured clinicalSafetyProfile");

			const patientWithAdminProfile: PatientForCriticalBadges = {
				administrativeProfile: {
					clinicalSafetyProfile: {
						hasLidocaineAllergy: true,
					},
				},
			};
			const adminBadges = calculateActivePatientCriticalBadges(patientWithAdminProfile);
			assert.ok(adminBadges.some((b) => b.id === "lidocaine"), "Lidocaine badge must be extracted from administrativeProfile");
		});

		it("buildConsolidatedAllergyChip consolidates allergies into a single readable string", () => {
			const activePatient = { allergies: "Лидокаин" };
			const badges = calculateActivePatientCriticalBadges(activePatient);
			const chip = buildConsolidatedAllergyChip(activePatient, [...badges]);

			assert.ok(chip, "Chip text must exist");
			assert.equal(chip, "Аллергия: Лидокаин");
		});

		it("PatientAvatarAndInfoSection renders prominent allergy badge when badges are active", () => {
			const activePatient = { id: "p1", fullName: "Иванов И.И.", allergies: "Лидокаин" };
			const badges = calculateActivePatientCriticalBadges(activePatient);
			const html = renderToString(
				React.createElement(PatientAvatarAndInfoSection, {
					activePatient,
					patientAge: "35 лет",
					activePeers: [],
					summaryText: null,
					activePatientCriticalBadges: [...badges],
					consolidatedAllergyChip: "Аллергия: Лидокаин",
				}),
			);

			assert.ok(html.includes("visit-focus-allergy-alert"), "Must render visit-focus-allergy-alert");
			assert.ok(html.includes("Лидокаин"), "Must render Lidocaine in the badge text");
			assert.ok(html.includes("bg-amber-500/10"), "Must have calm amber background (Mandate 8y)");
		});

		it("PatientAvatarAndInfoSection renders clean badge when patient has no allergies", () => {
			const cleanPatient = { id: "p2", fullName: "Петров П.П.", allergies: "" };
			const badges = calculateActivePatientCriticalBadges(cleanPatient);
			const html = renderToString(
				React.createElement(PatientAvatarAndInfoSection, {
					activePatient: cleanPatient,
					patientAge: "35 лет",
					activePeers: [],
					summaryText: null,
					activePatientCriticalBadges: [...badges],
					consolidatedAllergyChip: null,
				}),
			);

			assert.ok(html.includes("visit-focus-allergy-clean"), "Must render visit-focus-allergy-clean");
			assert.ok(html.includes("Аллергии не выявлены"), "Must show allergies not detected");
		});
	});

	describe("4. Emergency Honest Reference & Ambulance Handover Modal", () => {
		it("EMERGENCY_SCENARIOS provides calm Anaphylactic Shock and LAST memos without dose calculators", () => {
			const anaph = EMERGENCY_SCENARIOS.anaphylactic_shock;
			assert.ok(anaph, "Anaphylactic shock scenario must be registered");
			assert.equal(anaph.icd10Code, "T78.2");
			assert.ok(anaph.actionSteps.length >= 4, "Must have calm emergency steps");
			assert.ok(anaph.stopWarningRu.length > 0);
			assert.ok(anaph.callWhenRu.length > 0);

			// LAST scenario
			const last = EMERGENCY_SCENARIOS.local_anesthetic_toxicity;
			assert.ok(last, "LAST scenario must be registered");
			assert.ok(last.icd10Code.startsWith("T88"), "LAST must use T88 ICD10 code");
		});

		it("EmergencyRescueModal renders successfully with zero disabled buttons and zero invented doses", () => {
			const prevDoc = (globalThis as { document?: unknown }).document;
			(globalThis as { document?: unknown }).document = undefined;
			try {
				const html = renderToString(
					React.createElement(EmergencyRescueModal, {
						isOpen: true,
						onClose: () => {},
						initialPatientName: "Иванов Иван",
						defaultScenarioId: "anaphylactic_shock",
					}),
				);

				assert.ok(html.includes("Анафилактический шок"), "Must display Anaphylactic Shock title");
				assert.ok(html.includes("103 / 112"), "Must display emergency dispatch call instructions");
				assert.equal(html.includes("Адреналин 0.5"), false, "Must not fabricate administered doses");
				const interactiveTags = html.match(/<(?:button|input|select|textarea)\b[^>]*>/gi) ?? [];
				assert.ok(interactiveTags.length > 0, "EmergencyRescueModal must render interactive controls");
				const disabledControls = interactiveTags.filter(hasDisabledHtmlAttribute);
				assert.equal(
					disabledControls.length,
					0,
					`No disabled controls allowed in emergency modal, found: ${disabledControls.join(", ")}`,
				);
			} finally {
				(globalThis as { document?: unknown }).document = prevDoc;
			}
		});
	});

	describe("5. End-to-End Clinical Safety Persistence Format", () => {
		it("formatSafetyProfileToDiaryText produces statutory Form 043/u snippet with clear contraindications", () => {
			const profile: PatientClinicalSafetyProfile = {
				hasLidocaineAllergy: true,
				hasPenicillinAllergy: true,
				hasPacemakerExs: true,
				pregnancyTrimester: "none",
			};
			const snippet = formatSafetyProfileToDiaryText(profile);

			assert.ok(snippet.includes("Лидокаин"), "Must document Lidocaine allergy");
			assert.ok(snippet.includes("Пенициллины"), "Must document Penicillin allergy");
			assert.ok(snippet.includes("ЭКС") || snippet.includes("кардиостимулятор"), "Must document Pacemaker");
			assert.ok(snippet.includes("ультразвуковой") || snippet.includes("УЗ"), "Must state ultrasound prohibition");
		});
	});
});
