/**
 * packages/shared/src/clinical/somaticCatalog.test.ts
 *
 * Exhaustive Unit Tests for Canonical SSOT Somatic & Allergen Catalog.
 * Mandates: 8e (Doctor Autonomy), 8i (Ambulatory dental context), 8s (Anti-bloat SSOT), 8d.7 (Zero cartoon emojis).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	ALLERGY_REACTIONS,
	CANONICAL_FORM043_SOMATIC_NORM,
	CANONICAL_SOMATIC_HEALTHY_NORM_TEXT,
	CANONICAL_SOMATIC_NORM_SHORT,
	DEFAULT_CANONICAL_HEALTHY_SOMATIC_PROFILE,
	DENTAL_ALLERGEN_CATALOG,
	DENTAL_ALLERGEN_MAP,
	DENTAL_SOMATIC_STOP_FACTOR_CATALOG,
	DENTAL_SOMATIC_STOP_FACTOR_MAP,
	SOMATIC_QUICK_CHIPS,
	isNegativeAllergyOrSomaticStatement,
	isSomaticTextPhysiologicalNorm,
} from "./somaticCatalog.js";

const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

function hasCartoonEmojis(text: string): boolean {
	return CARTOON_EMOJI_REGEX.test(text);
}

describe("Canonical Somatic & Allergen SSOT Catalog (somaticCatalog)", () => {
	// =========================================================================================================
	// 1. DENTAL ALLERGENS CATALOG SSOT
	// =========================================================================================================
	describe("1. Dental Allergens Catalog SSOT", () => {
		it("should contain all critical ambulatory dental allergens", () => {
			const expectedAllergenIds = [
				"articaine",
				"lidocaine",
				"mepivacaine",
				"novocaine",
				"penicillin",
				"macrolides",
				"lincosamides",
				"latex",
				"metals",
				"iodine",
				"nsaid",
				"sulfites",
			];

			for (const id of expectedAllergenIds) {
				const allergen = DENTAL_ALLERGEN_MAP[id];
				assert.ok(
					allergen,
					`Allergen with id '${id}' must be present in DENTAL_ALLERGEN_MAP`,
				);
				assert.strictEqual(allergen.id, id);
				assert.ok(allergen.name.length > 0);
				assert.ok(allergen.icd10Codes.length > 0);
				assert.strictEqual(
					isNegativeAllergyOrSomaticStatement(`Аллергия на ${allergen.name}`),
					false,
				);
			}
		});

		it("should correctly mark critical vs warning allergens", () => {
			const articaine = DENTAL_ALLERGEN_MAP.articaine;
			const lidocaine = DENTAL_ALLERGEN_MAP.lidocaine;
			const penicillin = DENTAL_ALLERGEN_MAP.penicillin;
			const nsaid = DENTAL_ALLERGEN_MAP.nsaid;
			const sulfites = DENTAL_ALLERGEN_MAP.sulfites;
			const mepivacaine = DENTAL_ALLERGEN_MAP.mepivacaine;
			const latex = DENTAL_ALLERGEN_MAP.latex;
			const iodine = DENTAL_ALLERGEN_MAP.iodine;

			assert.ok(articaine && lidocaine && penicillin && nsaid && sulfites);
			assert.ok(mepivacaine && latex && iodine);

			// Critical: Articaine, Lidocaine, Penicillins, NSAIDs, Sulfites
			assert.strictEqual(articaine.isCritical, true);
			assert.strictEqual(articaine.riskLevel, "critical");

			assert.strictEqual(lidocaine.isCritical, true);
			assert.strictEqual(lidocaine.riskLevel, "critical");

			assert.strictEqual(penicillin.isCritical, true);
			assert.strictEqual(penicillin.riskLevel, "critical");

			assert.strictEqual(nsaid.isCritical, true);
			assert.strictEqual(nsaid.riskLevel, "critical");

			assert.strictEqual(sulfites.isCritical, true);
			assert.strictEqual(sulfites.riskLevel, "critical");

			// Warning / Non-critical: Mepivacaine, Latex, Metals, Iodine
			assert.strictEqual(mepivacaine.isCritical, false);
			assert.strictEqual(latex.isCritical, false);
			assert.strictEqual(iodine.isCritical, false);
		});

		it("should specify clear clinical alternatives and prohibitions for every allergen", () => {
			for (const allergen of DENTAL_ALLERGEN_CATALOG) {
				assert.ok(
					allergen.alternatives.length > 0,
					`Allergen ${allergen.id} must define clinical alternatives`,
				);
				assert.ok(
					allergen.prohibitions.length > 0,
					`Allergen ${allergen.id} must define prohibitions`,
				);
				assert.ok(
					allergen.icd10Codes.length > 0,
					`Allergen ${allergen.id} must have ICD-10 codes`,
				);
			}

			const penicillin = DENTAL_ALLERGEN_MAP.penicillin;
			const sulfites = DENTAL_ALLERGEN_MAP.sulfites;
			assert.ok(penicillin && sulfites);

			// Penicillin must offer clindamycin / macrolide alternative
			assert.ok(
				penicillin.alternatives.includes("Клиндамицин") ||
					penicillin.alternatives.includes("Азитромицин"),
			);
			assert.ok(
				penicillin.antibioticAlternative?.includes("Клиндамицин"),
			);

			// Sulfite allergy must strictly ban adrenaline solutions
			assert.ok(
				sulfites.prohibitions[0]?.includes("вазоконстриктором"),
			);
		});
	});

	// =========================================================================================================
	// 2. DENTAL SOMATIC STOP-FACTORS CATALOG SSOT
	// =========================================================================================================
	describe("2. Dental Somatic Stop-Factors Catalog SSOT", () => {
		it("should contain all critical ambulatory dental stop-factors", () => {
			const expectedStopIds = [
				"infarction_recent",
				"hypertension_crisis",
				"pacemaker_exs",
				"anticoagulants",
				"bisphosphonates",
				"diabetes_decompensated",
				"pregnancy_trimester_1",
				"pregnancy_trimester_2",
				"pregnancy_trimester_3",
				"lactation",
				"asthma",
				"epilepsy",
				"infections_chronic",
			];

			for (const id of expectedStopIds) {
				const stop = DENTAL_SOMATIC_STOP_FACTOR_MAP[id];
				assert.ok(
					stop,
					`Stop-factor '${id}' must be present in DENTAL_SOMATIC_STOP_FACTOR_MAP`,
				);
				assert.strictEqual(stop.id, id);
				assert.ok(stop.anesthesiaGuidance.length > 0);
				assert.ok(stop.icd10Codes.length > 0);
			}
			assert.strictEqual(isSomaticTextPhysiologicalNorm("Соматически здоров. Кардиостимулятор ЭКС"), false);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("Инфаркт миокарда в анамнезе"), false);
		});

		it("should contain explicit local anesthesia and surgery guidance for all stop factors", () => {
			for (const stop of DENTAL_SOMATIC_STOP_FACTOR_CATALOG) {
				assert.ok(
					stop.anesthesiaGuidance.length > 0,
					`Stop factor ${stop.id} must define anesthesia guidance`,
				);
				assert.ok(
					stop.shortBadge.length > 0,
					`Stop factor ${stop.id} must define shortBadge`,
				);
				assert.ok(
					stop.recommendations.length > 0,
					`Stop factor ${stop.id} must define recommendations`,
				);
			}

			const pacemaker = DENTAL_SOMATIC_STOP_FACTOR_MAP.pacemaker_exs;
			const bisphosphonates = DENTAL_SOMATIC_STOP_FACTOR_MAP.bisphosphonates;
			const anticoagulants = DENTAL_SOMATIC_STOP_FACTOR_MAP.anticoagulants;
			assert.ok(pacemaker && bisphosphonates && anticoagulants);

			// Pacemaker must ban ultrasonic scalers
			assert.ok(
				pacemaker.prohibitions.some((p) =>
					p.toLowerCase().includes("ультразвук"),
				),
			);

			// Bisphosphonates must warn of MRONJ osteonecrosis and ban elective extractions
			assert.ok(
				bisphosphonates.prohibitions.some((p) =>
					p.toLowerCase().includes("остеонекроз") || p.toLowerCase().includes("удаление"),
				),
			);

			// Anticoagulants must provide local hemostasis guidance
			assert.ok(
				anticoagulants.recommendations.some((r) =>
					r.toLowerCase().includes("гемостаз") || r.toLowerCase().includes("губка"),
				),
			);
		});
	});

	// =========================================================================================================
	// 3. PHYSIOLOGICAL NORM INTEGRITY
	// =========================================================================================================
	describe("3. Physiological Norm Integrity", () => {
		it("matches canonical outpatient medical card norm formulation exactly", () => {
			assert.strictEqual(
				CANONICAL_SOMATIC_HEALTHY_NORM_TEXT,
				"Соматически здоров. Аллергоанамнез не отягощен. Перенесенные инфекционные заболевания со слов отрицает. Физиологическая норма.",
			);
			assert.strictEqual(
				CANONICAL_SOMATIC_NORM_SHORT,
				"Соматически здоров / норма",
			);
		});

		it("default healthy somatic profile has isSomaticNormConfirmed=true and zero allergies", () => {
			assert.strictEqual(DEFAULT_CANONICAL_HEALTHY_SOMATIC_PROFILE.isSomaticNormConfirmed, true);
			assert.strictEqual(DEFAULT_CANONICAL_HEALTHY_SOMATIC_PROFILE.hasArticaineAllergy, false);
			assert.strictEqual(DEFAULT_CANONICAL_HEALTHY_SOMATIC_PROFILE.hasLidocaineAllergy, false);
			assert.strictEqual(DEFAULT_CANONICAL_HEALTHY_SOMATIC_PROFILE.takesAnticoagulants, false);
			assert.strictEqual(DEFAULT_CANONICAL_HEALTHY_SOMATIC_PROFILE.takesBisphosphonates, false);
			assert.strictEqual(DEFAULT_CANONICAL_HEALTHY_SOMATIC_PROFILE.hasPacemakerExs, false);
		});

		it("provides full canonical medical card somatic norm preset with all non-blocking fields", () => {
			assert.ok(CANONICAL_FORM043_SOMATIC_NORM.allergologicalHistory.includes("не отягощен"));
			assert.ok(CANONICAL_FORM043_SOMATIC_NORM.concomitantDiseases.includes("Соматически здоров"));
			assert.strictEqual(CANONICAL_FORM043_SOMATIC_NORM.biteType, "orthognathic");
			assert.strictEqual("hasRecentInfarction" in DEFAULT_CANONICAL_HEALTHY_SOMATIC_PROFILE, false);
		});
	});

	// =========================================================================================================
	// 4. SANCTITY OF MEDICAL RECORDS (MANDATE 8d.7: ZERO CARTOON EMOJIS)
	// =========================================================================================================
	describe("4. Sanctity of Medical Records (Mandate 8d.7: Zero Cartoon Emojis)", () => {
		it("guarantees zero cartoon emojis across all allergen names, hints, and prohibitions", () => {
			for (const allergen of DENTAL_ALLERGEN_CATALOG) {
				assert.strictEqual(hasCartoonEmojis(allergen.name), false);
				assert.strictEqual(hasCartoonEmojis(allergen.tradeNamesHint), false);
				assert.strictEqual(hasCartoonEmojis(allergen.alternatives), false);
				for (const p of allergen.prohibitions) {
					assert.strictEqual(hasCartoonEmojis(p), false);
				}
			}
		});

		it("guarantees zero cartoon emojis across all somatic stop-factors", () => {
			for (const stop of DENTAL_SOMATIC_STOP_FACTOR_CATALOG) {
				assert.strictEqual(hasCartoonEmojis(stop.label), false);
				assert.strictEqual(hasCartoonEmojis(stop.shortBadge), false);
				assert.strictEqual(hasCartoonEmojis(stop.hint), false);
				assert.strictEqual(hasCartoonEmojis(stop.fullDescription), false);
				assert.strictEqual(hasCartoonEmojis(stop.anesthesiaGuidance), false);
				for (const p of stop.prohibitions) {
					assert.strictEqual(hasCartoonEmojis(p), false);
				}
				for (const r of stop.recommendations) {
					assert.strictEqual(hasCartoonEmojis(r), false);
				}
			}
		});

		it("guarantees zero cartoon emojis and zero commercial brands in visible medical card copy", () => {
			assert.strictEqual(hasCartoonEmojis(CANONICAL_SOMATIC_HEALTHY_NORM_TEXT), false);
			assert.strictEqual(hasCartoonEmojis(CANONICAL_SOMATIC_NORM_SHORT), false);
			assert.strictEqual(hasCartoonEmojis(CANONICAL_FORM043_SOMATIC_NORM.concomitantDiseases), false);
			assert.strictEqual(hasCartoonEmojis(CANONICAL_FORM043_SOMATIC_NORM.allergologicalHistory), false);

			const bannedBrandPattern =
				/(ультракаин|септанест|убистезин|брилокаин|ксилокаин|версатис|динексан|скандонест|мепивастезин|карбокаин|анестезин|дикаин|амоксиклав|аугментин|флемоксин|солютаб|сумамед|клацид|вильпрафен|далацин|sanctuary|nic\s*tone|e\.max|альвожил|метапекс|бетадин|каласепт|ультракал|(?<![а-яё])кеторол(?![а-яё])|нимесил|ксарелто|эликвис|прадакса|плавикс|тромбо\s*асс|зомета|акласта|фосамакс|бонвива|пролиа|эксджива|беродуал|gracey|043\/у|043\/u)/i;

			for (const allergen of DENTAL_ALLERGEN_CATALOG) {
				assert.doesNotMatch(allergen.name, bannedBrandPattern, `allergen.name: ${allergen.id}`);
				assert.doesNotMatch(allergen.tradeNamesHint, bannedBrandPattern, `allergen.tradeNamesHint: ${allergen.id}`);
				assert.doesNotMatch(allergen.alternatives, bannedBrandPattern, `allergen.alternatives: ${allergen.id}`);
				if (allergen.antibioticAlternative) {
					assert.doesNotMatch(allergen.antibioticAlternative, bannedBrandPattern, `allergen.antibioticAlternative: ${allergen.id}`);
				}
				for (const p of allergen.prohibitions) {
					assert.doesNotMatch(p, bannedBrandPattern, `allergen.prohibitions: ${allergen.id}`);
				}
			}

			for (const stop of DENTAL_SOMATIC_STOP_FACTOR_CATALOG) {
				assert.doesNotMatch(stop.label, bannedBrandPattern, `stop.label: ${stop.id}`);
				assert.doesNotMatch(stop.shortBadge, bannedBrandPattern, `stop.shortBadge: ${stop.id}`);
				assert.doesNotMatch(stop.hint, bannedBrandPattern, `stop.hint: ${stop.id}`);
				assert.doesNotMatch(stop.fullDescription, bannedBrandPattern, `stop.fullDescription: ${stop.id}`);
				assert.doesNotMatch(stop.anesthesiaGuidance, bannedBrandPattern, `stop.anesthesiaGuidance: ${stop.id}`);
				for (const p of stop.prohibitions) {
					assert.doesNotMatch(p, bannedBrandPattern, `stop.prohibitions: ${stop.id}`);
				}
				for (const r of stop.recommendations) {
					assert.doesNotMatch(r, bannedBrandPattern, `stop.recommendations: ${stop.id}`);
				}
			}

			for (const chip of SOMATIC_QUICK_CHIPS) {
				assert.doesNotMatch(chip.label, bannedBrandPattern, `chip.label: ${chip.id}`);
			}
		});
	});

	// =========================================================================================================
	// 5. NEGATION & PHYSIOLOGICAL NORM DETECTION
	// =========================================================================================================
	describe("5. Negation & Physiological Norm Detection", () => {
		it("accurately detects negation in varied clinical formats", () => {
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("нет"), true);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("аллергий нет"), true);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("аллергии отрицает"), true);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("аллергоанамнез не отягощен"), true);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("—"), true);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement(null), true);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement(""), true);
		});

		it("does NOT mark positive mentions of allergens as negated", () => {
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("аллергия на артикаин"), false);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("отек квинке на лидокаин"), false);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("прием варфарина"), false);
			assert.strictEqual(isNegativeAllergyOrSomaticStatement("кардиостимулятор ЭКС"), false);
		});

		it("evaluates somatic text physiological norm accurately", () => {
			assert.strictEqual(
				isSomaticTextPhysiologicalNorm("Соматически здоров. Физиологическая норма."),
				true,
			);
			assert.strictEqual(
				isSomaticTextPhysiologicalNorm("Кардиостимулятор ЭКС"),
				false,
			);
			assert.strictEqual(
				isSomaticTextPhysiologicalNorm("Аллергия на пенициллин"),
				false,
			);
		});
	});
});
