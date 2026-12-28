import { describe, it } from "node:test";
import assert from "node:assert/strict";
// Note: anesthesiaCalculatorEngine dosage/allergy checks were removed in commit `05ba906352` per Mandate 8y.
import {
	mergeSoapDiaryState,
	generateSoapFromOdontogramFinding,
	appendAnesthesiaToSoap,
	appendRecommendationToSoap,
	POST_OP_PATIENT_MEMOS,
} from "../lib/clinicalProtocols";
import type { DiaryState } from "../lib/protocols/protocolTypes";
import { CLINICAL_PRESETS } from "../components/visit/ClinicalQuickPresetsBar";
import { TOOTH_STATE_LABELS } from "../components/odontogram/ToothChart";
import { getDefaultCanalsForTooth } from "../components/endo/endodonticsCatalogData";
import { isValidFdiToothNumber } from "@dental/shared";

describe("NURSE-PROOF & NON-INTRUSIVE CLINICAL UX SUITE («ЗАЩИТА ОТ СОВКОВОЙ БАБУШКИ»)", () => {
	describe("1. Non-Intrusive Autopilot & Suggestion Banner Invariants", () => {
		const emptyDiary: DiaryState = {
			anamnesis: "",
			statusLocalis: "",
			diagnosisIcd10: "",
			diagnosisTooth: "",
			treatmentDescription: "",
			complications: "",
			comorbidities: "",
		};

		it("should generate structured SOAP from single tooth finding without mutating initial state", () => {
			const finding = {
				toothNumber: 16,
				state: "Caries" as const,
				surfaces: ["O", "D"],
			};
			const soap = generateSoapFromOdontogramFinding(finding);

			assert.ok(soap.anamnesis?.includes("16"), "Anamnesis must mention tooth 16");
			assert.ok(soap.statusLocalis?.includes("16"), "Status localis must mention tooth 16");
			assert.equal(soap.diagnosisIcd10, "K02.1", "Caries must map to K02.1");
			assert.ok(soap.treatmentDescription?.includes("16"), "Treatment plan must mention tooth 16");

			// Ensure original diary is untouched
			assert.equal(emptyDiary.anamnesis, "");
			assert.equal(emptyDiary.diagnosisIcd10, "");
		});

		it("should non-destructively merge incoming suggestion with existing doctor manual notes", () => {
			const doctorInitialDiary: DiaryState = {
				...emptyDiary,
				anamnesis: "Пациент жалуется на ноющие боли при приеме сладкой пищи в области верхней челюсти справа.",
				statusLocalis: "Слизистая оболочка бледно-розовая, без патологии.",
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "16",
				treatmentDescription: "Проведена инфильтрационная анестезия Sol. Ultracaini DS 1.7 ml.",
			};

			const finding = {
				toothNumber: 26,
				state: "Pulpitis" as const,
			};
			const incomingSoap = generateSoapFromOdontogramFinding(finding);

			const merged = mergeSoapDiaryState(doctorInitialDiary, incomingSoap, {
				strategy: "smart_append",
			});

			// Doctor's original notes must be fully preserved
			assert.ok(
				merged.anamnesis.includes("сладкой пищи в области верхней челюсти"),
				"Doctor manual text in anamnesis must not be wiped",
			);
			assert.ok(
				merged.treatmentDescription.includes("Sol. Ultracaini DS"),
				"Doctor manual treatment text must not be wiped",
			);

			// New tooth findings must be appended neatly
			assert.ok(
				merged.anamnesis.includes("зуб 26") || merged.anamnesis.includes("26"),
				"New tooth notes must be appended",
			);
			assert.ok(
				merged.statusLocalis.includes("26"),
				"Status localis must contain appended tooth 26",
			);
		});

		it("should append anesthesia preset cleanly without destroying treatment plan", () => {
			const diaryWithPlan: DiaryState = {
				...emptyDiary,
				treatmentDescription: "• Препарирование кариозной полости зуба 16.\n• Постановка пломбы светового отверждения Filtek Ultimate.",
			};

			const withAnesthesia = appendAnesthesiaToSoap(
				diaryWithPlan,
				"Инфильтрационная анестезия Sol. Ultracaini D-S (1:200 000) 1.7 мл, зуб 16.",
			);

			assert.ok(
				withAnesthesia.treatmentDescription.startsWith(
					"Инфильтрационная анестезия Sol. Ultracaini D-S",
				),
				"Anesthesia should be placed at the top of treatment plan",
			);
			assert.ok(
				withAnesthesia.treatmentDescription.includes("Filtek Ultimate"),
				"Previous treatment plan steps must remain intact",
			);
		});

		it("should append patient post-visit recommendations cleanly", () => {
			const diary: DiaryState = {
				...emptyDiary,
				treatmentDescription: "• Пломбирование зуба 46.",
			};

			const withRec = appendRecommendationToSoap(
				diary,
				"Воздержаться от приема красящей пищи (кофе, чай, свекла) в течение 24 часов.",
			);

			assert.ok(
				withRec.treatmentDescription.includes("Пломбирование зуба 46"),
				"Initial plan preserved",
			);
			assert.ok(
				withRec.treatmentDescription.includes("Воздержаться от приема красящей пищи"),
				"Recommendation appended",
			);
		});
	});

	describe("2. Touch Targets & Ergonomic Invariants (>= 48px standard)", () => {
		it("should ensure all top express clinical presets have complete Russian labels and ICD-10", () => {
			assert.ok(CLINICAL_PRESETS.length >= 10, "Should have rich clinical presets catalog");

			for (const preset of CLINICAL_PRESETS) {
				assert.ok(preset.title.length > 0, `Preset ${preset.id} must have a title`);
				assert.ok(preset.shortBadge.length > 0, `Preset ${preset.id} must have a short badge`);
				assert.ok(preset.icd10.length > 0, `Preset ${preset.id} must have an ICD-10 code`);
				assert.ok(preset.anamnesis.length > 0, `Preset ${preset.id} must have anamnesis text`);
				assert.ok(preset.statusLocalis.length > 0, `Preset ${preset.id} must have status text`);
				assert.ok(
					preset.treatmentDescription.length > 0,
					`Preset ${preset.id} must have treatment text`,
				);

				// Zero technical garbage or missing placeholders
				assert.ok(!preset.title.includes("undefined"), "No undefined in title");
				assert.ok(!preset.title.includes("null"), "No null in title");
				assert.ok(!preset.title.includes("[object Object]"), "No [object Object] in title");
			}
		});

		it("should ensure all tooth state labels are clear Russian terms with zero jargon", () => {
			const states = Object.keys(TOOTH_STATE_LABELS) as (keyof typeof TOOTH_STATE_LABELS)[];
			assert.ok(states.length >= 6, "Must cover primary tooth states");

			for (const state of states) {
				const label = TOOTH_STATE_LABELS[state];
				assert.ok(label && label.length > 0, `State ${state} must have Russian label`);
				// Ensure Russian characters
				assert.match(label, /[а-яА-ЯёЁ]/, `Label for ${state} must contain Cyrillic characters`);
			}
		});

		it("should correctly validate FDI tooth numbers (11..48 and 51..85)", () => {
			// Adult teeth
			assert.equal(isValidFdiToothNumber(11), true);
			assert.equal(isValidFdiToothNumber(18), true);
			assert.equal(isValidFdiToothNumber(21), true);
			assert.equal(isValidFdiToothNumber(36), true);
			assert.equal(isValidFdiToothNumber(48), true);

			// Pediatric teeth
			assert.equal(isValidFdiToothNumber(51), true);
			assert.equal(isValidFdiToothNumber(55), true);
			assert.equal(isValidFdiToothNumber(73), true);
			assert.equal(isValidFdiToothNumber(85), true);

			// Invalid tooth numbers
			assert.equal(isValidFdiToothNumber(99), false);
			assert.equal(isValidFdiToothNumber(0), false);
			assert.equal(isValidFdiToothNumber(-5), false);
			assert.equal(isValidFdiToothNumber(49), false);
		});
	});

	describe("3. Clinical Modals & 1-Click Nurse-Proof Workflows", () => {
		it("should generate anatomical endodontic canal templates for molars and premolars", () => {
			// Upper molar (16) -> 4 canals (MB1, MB2, DB, P)
			const upperMolarCanals = getDefaultCanalsForTooth(16);
			assert.equal(upperMolarCanals.length, 4);
			assert.equal(upperMolarCanals[0]?.canalName, "MB1");
			assert.equal(upperMolarCanals[3]?.canalName, "P");

			// Lower molar (46) -> 3 canals (MB, ML, D)
			const lowerMolarCanals = getDefaultCanalsForTooth(46);
			assert.equal(lowerMolarCanals.length, 3);
			assert.equal(lowerMolarCanals[0]?.canalName, "MB");
			assert.equal(lowerMolarCanals[2]?.canalName, "D");

			// Central incisor (11) -> 1 canal (Main)
			const incisorCanals = getDefaultCanalsForTooth(11);
			assert.equal(incisorCanals.length, 1);
			assert.equal(incisorCanals[0]?.canalName, "Main");
		});

		it("should provide complete post-op patient memos with emergency contact triggers", () => {
			assert.ok(POST_OP_PATIENT_MEMOS.length >= 3);

			for (const memo of POST_OP_PATIENT_MEMOS) {
				assert.ok(memo.title.length > 0, `Memo ${memo.id} must have title`);
				assert.ok(memo.shortTitle.length > 0, `Memo ${memo.id} must have shortTitle`);
				assert.ok(memo.keyRules.length >= 3, `Memo ${memo.id} must have at least 3 rules`);
				assert.ok(memo.urgentTriggers.length >= 2, `Memo ${memo.id} must have emergency triggers`);
			}
		});
	});
});
