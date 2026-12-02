/**
 * clinicalSafetyPhr01Phr02End02.test.ts
 *
 * Dedicated Red Team Inquisitor Test Suite for Clinical Safety Defects:
 * - [PHR-01] & [PHR-02]: Patient Drug Allergy Detection & Anesthesia Safety Matrix (Lidocaine, Articaine)
 * - [END-02]: Anti-Falsification in Endodontic Protocols (Chronic Periodontitis vs Acute Pulpitis AH Plus obturation)
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
	evaluateSomaticAndAllergyRisks,
} from "@dental/shared";
import {
	calculateDeterministicAnesthesia,
} from "@dental/shared/ai";
import {
	calculateAnesthesiaSafety,
} from "../components/anesthesia/anesthesiaEngine";
import {
	generateSoapEndoProtocol,
} from "../components/endo/ChairsideEndoQuickBar";

describe("Clinical Safety & Protocol Inquisition: [PHR-01], [PHR-02], [END-02]", () => {
	// ─────────────────────────────────────────────────────────────────────────
	// 1. [PHR-01] & [PHR-02]: SOMATIC RISKS, ALLERGY MATRIX & ANESTHESIA LIMITS
	// ─────────────────────────────────────────────────────────────────────────
	describe("1. [PHR-01] & [PHR-02] Anesthesia Safety Matrix & Somatic Risk Evaluator", () => {
		it("detects sulfite/asthma and ester-anesthetic allergies in evaluateSomaticAndAllergyRisks with safe alternatives", () => {
			const sulfiteEval = evaluateSomaticAndAllergyRisks({
				knownAllergies: ["Сульфиты (метабисульфит натрия)"],
				proposedMedications: ["Артикаин 4% с эпинефрином 1:100 000"],
			});

			assert.equal(sulfiteEval.blockedPrescriptions.has("Артикаин 4% с эпинефрином 1:100 000"), true);
			assert.equal(sulfiteEval.allergyWarnings.length, 1);
			assert.equal(sulfiteEval.allergyWarnings[0]?.severity, "critical");
			assert.equal(
				sulfiteEval.allergyWarnings[0]?.allergenGroup.includes("Сульфиты"),
				true,
			);
			assert.equal(
				sulfiteEval.safeAlternativeRecommendations.some((r) =>
					r.recommendedAlternatives.some((alt) => alt.includes("Мепивакаин") || alt.includes("Скандонест")),
				),
				true,
			);

			const esterEval = evaluateSomaticAndAllergyRisks({
				knownAllergies: ["Новокаин (прокаин)"],
				proposedMedications: ["Новокаин 0.5%"],
			});
			assert.equal(esterEval.blockedPrescriptions.has("Новокаин 0.5%"), true);
			assert.equal(esterEval.allergyWarnings[0]?.severity, "critical");
			assert.equal(
				esterEval.safeAlternativeRecommendations.some((r) =>
					r.recommendedAlternatives.some((alt) => alt.includes("Артикаин") || alt.includes("Скандонест")),
				),
				true,
			);
		});

		it("detects penicillin and NSAID allergies in evaluateSomaticAndAllergyRisks", () => {
			const penicillinEval = evaluateSomaticAndAllergyRisks({
				knownAllergies: ["Пенициллин"],
				proposedMedications: ["Амоксиклав 875/125"],
			});
			assert.equal(penicillinEval.blockedPrescriptions.has("Амоксиклав 875/125"), true);
			assert.equal(penicillinEval.allergyWarnings[0]?.severity, "critical");
			assert.equal(
				penicillinEval.safeAlternativeRecommendations.some((r) =>
					r.recommendedAlternatives.some((alt) => alt.includes("Азитромицин") || alt.includes("Клиндамицин")),
				),
				true,
			);

			const cleanEval = evaluateSomaticAndAllergyRisks({
				knownAllergies: [],
				proposedMedications: ["Амоксиклав 875/125"],
			});
			assert.equal(cleanEval.blockedPrescriptions.size, 0);
			assert.equal(cleanEval.allergyWarnings.length, 0);
		});

		it("blocks Articaine to 0 carpules for pediatric patients under 4 years / 15 kg in calculateDeterministicAnesthesia", () => {
			const result = calculateDeterministicAnesthesia({
				patient: {
					weightKg: 13,
					ageYears: 3,
				},
				formulationKey: "articaine_4_epi_100k",
			});

			assert.strictEqual(result.safeCarpulesMax, 0);
			assert.strictEqual(result.isContraindicated, true);
			assert.strictEqual(
				Boolean(result.contraindicationReasonRu?.includes("Артикаин")),
				true,
			);
		});

		it("caps epinephrine carpules for cardiovascular risk and flags sulfite asthma risk in calculateDeterministicAnesthesia", () => {
			const cardioResult = calculateDeterministicAnesthesia({
				patient: {
					weightKg: 80,
					ageYears: 58,
					somaticConditions: {
						hasHypertension: true,
						hasBronchialAsthma: true,
					},
				},
				formulationKey: "articaine_4_epi_100k",
			});

			assert.strictEqual(cardioResult.isContraindicated, false);
			assert.strictEqual(cardioResult.safeCarpulesMax, 2);
			assert.strictEqual(
				cardioResult.safetyWarningsRu.some((w) => w.includes("0.04 мг")),
				true,
			);
			assert.strictEqual(
				cardioResult.safetyWarningsRu.some((w) => w.includes("СУЛЬФИТ")),
				true,
			);

			const crisisResult = calculateDeterministicAnesthesia({
				patient: {
					weightKg: 75,
					ageYears: 62,
					somaticConditions: { bloodPressureSystolic: 190 },
				},
				formulationKey: "articaine_4_epi_200k",
			});
			assert.strictEqual(crisisResult.isContraindicated, true);
		});

		it("flags sulfite contraindication and epinephrine/active overdose_danger in web calculateAnesthesiaSafety", () => {
			const sulfiteSafety = calculateAnesthesiaSafety({
				drugId: "articaine_1_100k",
				carpulesCount: 1,
				patientWeightKg: 70,
				hasSulfiteAllergy: true,
			});

			assert.strictEqual(sulfiteSafety.isSomaticallyHealthy, false);
			assert.strictEqual(
				sulfiteSafety.contraindicationsTriggered.some((c) => c.includes("СУЛЬФИТЫ")),
				true,
			);

			const cardioOverdose = calculateAnesthesiaSafety({
				drugId: "articaine_1_100k",
				carpulesCount: 3,
				patientWeightKg: 75,
				hasHypertension: true,
			});
			assert.strictEqual(cardioOverdose.isCardioRisk, true);
			assert.strictEqual(cardioOverdose.isEpinephrineOverdose, true);
			assert.strictEqual(cardioOverdose.safetyZone, "overdose_danger");

			const plainSafe = calculateAnesthesiaSafety({
				drugId: "mepivacaine_plain",
				carpulesCount: 2,
				patientWeightKg: 75,
				hasSulfiteAllergy: true,
				hasHypertension: true,
			});
			assert.strictEqual(plainSafe.contraindicationsTriggered.length, 0);
			assert.strictEqual(plainSafe.isEpinephrineOverdose, false);
			assert.strictEqual(plainSafe.safetyZone, "safe");
		});
	});

	// ─────────────────────────────────────────────────────────────────────────
	// 2. [END-02]: ENDODONTIC PROTOCOL INTEGRITY (CHRONIC PERIODONTITIS VS PULPITIS)
	// ─────────────────────────────────────────────────────────────────────────
	describe("2. [END-02] Endodontic Protocol Integrity (AH Plus Obturation)", () => {
		it("generates Chronic Periodontitis Stage 2 protocol without acute pulpitis falsification", () => {
			const protocol = generateSoapEndoProtocol({
				activeTooth: 46,
				toothAnatomicalName: "Нижний правый первый моляр",
				toothState: "Периодонтит",
			});

			// Must NOT generate acute pulpitis
			assert.ok(
				!protocol.includes("Острый пульпит (K04.0)"),
				"Must NEVER generate acute pulpitis diagnosis for periodontitis tooth",
			);
			assert.ok(
				!protocol.toLowerCase().includes("экстирпация пульпы"),
				"Must NEVER generate pulp extirpation for necrotic periodontitis tooth",
			);

			// Must generate periodontitis obturation
			assert.ok(
				protocol.includes("ПЕРИОДОНТИТ 2-Й ВИЗИТ") || protocol.includes("Хронический апикальный периодонтит"),
				"Must state periodontitis diagnosis in protocol",
			);
			assert.ok(
				protocol.includes("эпоксид") || protocol.includes("силер"),
				"Must specify epoxy sealer in protocol",
			);
			assert.ok(
				protocol.includes("обтурация корневых каналов") || protocol.includes("Обтурация"),
				"Must specify root canal obturation",
			);
		});

		it("generates Acute Pulpitis protocol correctly when diagnosis is pulpitis", () => {
			const protocol = generateSoapEndoProtocol({
				activeTooth: 16,
				toothAnatomicalName: "Верхний правый первый моляр",
				toothState: "Пульпит",
			});

			assert.ok(
				protocol.includes("ПУЛЬПИТ В 1 ВИЗИТ"),
				"Must specify acute pulpitis for pulpitis cases",
			);
			assert.ok(
				protocol.toLowerCase().includes("экстирпация пульпы"),
				"Must specify pulp extirpation for vital pulpitis cases",
			);
		});
	});
});
