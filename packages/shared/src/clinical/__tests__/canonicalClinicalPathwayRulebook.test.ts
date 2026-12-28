import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CANONICAL_CLINICAL_PATHWAY_RULES,
	formatCompactPathwayRulebookForPrompt,
	validateTreatmentPlanDraftAgainstRulebook,
} from "../canonicalClinicalPathwayRulebook.js";
import {
	CBCT_MODULAR_SCHEMA_VERSION,
	containsForbiddenCommercialBrand,
	containsForbiddenPriceLiteral,
	type TreatmentPlanDraftModule,
} from "../../radiology/cbctModularAnalysisContracts.js";

function makeDraft(stages: TreatmentPlanDraftModule["stages"]): TreatmentPlanDraftModule {
	return {
		moduleId: "treatment_plan_draft",
		schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
		requiresDoctor3dMeasurement: true,
		advisoryOnly: true,
		stages,
	};
}

describe("canonicalClinicalPathwayRulebook — clinical pathway validator & prompt formatter", () => {
	it("covers all 10 canonical findings and formats a compact brand-free/price-free prompt <= 1400 chars", () => {
		const expectedFindings = [
			"caries",
			"pulpitis",
			"apical_periodontitis",
			"root_remnant",
			"impacted_third_molar",
			"intercalated_gap",
			"sinus_mucosal_thickening",
			"bone_loss_vertical",
			"crown_needed",
			"hygiene_calculus",
		] as const;
		for (const key of expectedFindings) {
			assert.equal(CANONICAL_CLINICAL_PATHWAY_RULES[key].findingCode, key);
		}

		const prompt = formatCompactPathwayRulebookForPrompt(1400);
		assert.ok(prompt.length > 100);
		assert.ok(prompt.length <= 1400);
		assert.equal(containsForbiddenCommercialBrand(prompt), false);
		assert.equal(containsForbiddenPriceLiteral(prompt), false);
		assert.equal(/gemini|gpt|claude|deepseek|qwen/i.test(prompt), false);

		const tightPrompt = formatCompactPathwayRulebookForPrompt(500);
		assert.ok(tightPrompt.length <= 500);
	});

	it("catches endo + extraction conflict on the same tooth in the same scenarioBranch", () => {
		const draft = makeDraft([
			{
				stageOrder: 2,
				stageCode: "endo_and_surgery",
				serviceIntents: [
					{
						intentCode: "endodontic_treatment",
						targetFdi: [36],
						tierHint: "all",
						scenarioBranch: "default",
						linkedFindingRefs: ["tooth:36"],
						clinicalCheckBeforeTreatmentRu: "Проверить проходимость каналов.",
					},
					{
						intentCode: "tooth_extraction",
						targetFdi: [36],
						tierHint: "all",
						scenarioBranch: "default",
						linkedFindingRefs: ["tooth:36"],
						clinicalCheckBeforeTreatmentRu: "Оценить прогноз удаления корня.",
					},
				],
			},
		]);

		const res = validateTreatmentPlanDraftAgainstRulebook(draft, [
			{ fdiCode: 36, findingCode: "apical_periodontitis" },
		]);
		assert.equal(res.valid, false);
		assert.ok(res.issues.some((i) => i.code === "MUTUAL_EXCLUSION_CONFLICT" && i.fdiCode === 36));
	});

	it("allows preservation and extraction on the same tooth when separated into distinct scenarioBranches", () => {
		const draft = makeDraft([
			{
				stageOrder: 2,
				stageCode: "endo_and_surgery",
				serviceIntents: [
					{
						intentCode: "endodontic_retreatment",
						targetFdi: [36],
						tierHint: "all",
						scenarioBranch: "tooth_preservation",
						linkedFindingRefs: ["tooth:36"],
						clinicalCheckBeforeTreatmentRu: "Оценить сохранность феррула на очном осмотре.",
					},
					{
						intentCode: "tooth_extraction",
						targetFdi: [36],
						tierHint: "all",
						scenarioBranch: "extraction_and_implant",
						linkedFindingRefs: ["tooth:36"],
						clinicalCheckBeforeTreatmentRu: "Оценить толщину стенок лунки.",
					},
				],
			},
		]);

		const res = validateTreatmentPlanDraftAgainstRulebook(draft, [
			{ fdiCode: 36, findingCode: "apical_periodontitis" },
		]);
		assert.equal(res.valid, true);
		assert.equal(
			res.issues.some((i) => i.code === "MUTUAL_EXCLUSION_CONFLICT"),
			false,
		);
		assert.ok(res.issues.some((i) => i.code === "CROSS_BRANCH_NOTICE" && i.fdiCode === 36));
	});

	it("catches crown on intercalated_gap without implant or bridge_prosthesis, allows bridge_prosthesis", () => {
		const badDraft = makeDraft([
			{
				stageOrder: 4,
				stageCode: "prosthetics_and_maintenance",
				serviceIntents: [
					{
						intentCode: "prosthetic_crown",
						targetFdi: [26],
						tierHint: "optimum",
						scenarioBranch: "default",
						linkedFindingRefs: ["zone:26"],
						clinicalCheckBeforeTreatmentRu: "Проверить прикус и окклюзионную высоту.",
					},
				],
			},
		]);
		const badRes = validateTreatmentPlanDraftAgainstRulebook(badDraft, [
			{ fdiCode: 26, findingCode: "intercalated_gap" },
		]);
		assert.equal(badRes.valid, false);
		assert.ok(
			badRes.issues.some((i) => i.code === "CROWN_WITHOUT_IMPLANT_OR_BRIDGE" && i.fdiCode === 26),
		);

		const bridgeDraft = makeDraft([
			{
				stageOrder: 4,
				stageCode: "prosthetics_and_maintenance",
				serviceIntents: [
					{
						intentCode: "bridge_prosthesis",
						targetFdi: [25, 26, 27],
						tierHint: "economy",
						scenarioBranch: "bridge_alternative",
						linkedFindingRefs: ["zone:26"],
						clinicalCheckBeforeTreatmentRu: "Проверить состояние опорных зубов.",
					},
				],
			},
		]);
		const bridgeRes = validateTreatmentPlanDraftAgainstRulebook(bridgeDraft, [
			{ fdiCode: 26, findingCode: "intercalated_gap" },
		]);
		assert.equal(bridgeRes.valid, true);
	});

	it("rejects implant on thin bone (height 3.5 mm or width 3.8 mm) without augmentation and adds 3D check if unmeasured", () => {
		const implantDraft = makeDraft([
			{
				stageOrder: 2,
				stageCode: "endo_and_surgery",
				serviceIntents: [
					{
						intentCode: "implant_placement",
						targetFdi: [26],
						tierHint: "optimum",
						scenarioBranch: "default",
						linkedFindingRefs: ["zone:26"],
						clinicalCheckBeforeTreatmentRu: "Согласовать хирургический план.",
					},
				],
			},
		]);

		const thinHeight = validateTreatmentPlanDraftAgainstRulebook(
			implantDraft,
			[{ fdiCode: 26, findingCode: "intercalated_gap" }],
			{ 26: { availableHeightMm: 3.5, availableBuccolingualWidthMm: 6.8 } },
		);
		assert.equal(thinHeight.valid, false);
		assert.ok(
			thinHeight.issues.some(
				(i) => i.code === "IMPLANT_THIN_BONE_NO_AUGMENTATION" && i.fdiCode === 26,
			),
		);

		const thinWidth = validateTreatmentPlanDraftAgainstRulebook(
			implantDraft,
			[{ fdiCode: 26, findingCode: "intercalated_gap" }],
			{ 26: { availableHeightMm: 10.0, availableBuccolingualWidthMm: 3.8 } },
		);
		assert.equal(thinWidth.valid, false);
		assert.ok(
			thinWidth.issues.some(
				(i) => i.code === "IMPLANT_THIN_BONE_NO_AUGMENTATION" && i.fdiCode === 26,
			),
		);

		const unmeasured = validateTreatmentPlanDraftAgainstRulebook(
			implantDraft,
			[{ fdiCode: 26, findingCode: "intercalated_gap" }],
			{ 26: { availableHeightMm: null, availableBuccolingualWidthMm: null } },
		);
		assert.equal(unmeasured.valid, true);
		assert.ok(unmeasured.issues.some((i) => i.code === "IMPLANT_HEIGHT_UNMEASURED"));
		const stage1 = unmeasured.sanitizedStages.find((s) => s.stageOrder === 1);
		assert.ok(
			stage1?.serviceIntents.some((intent) => intent.intentCode === "cs3d_targeted_measurement"),
		);

		const withSinus = makeDraft([
			{
				stageOrder: 2,
				stageCode: "endo_and_surgery",
				serviceIntents: [
					{
						intentCode: "sinus_lift_open",
						targetFdi: [26],
						tierHint: "optimum",
						scenarioBranch: "default",
						linkedFindingRefs: ["zone:26"],
						clinicalCheckBeforeTreatmentRu: "Проверить проходимость соустья и толщину мембраны.",
					},
					{
						intentCode: "implant_placement",
						targetFdi: [26],
						tierHint: "optimum",
						scenarioBranch: "default",
						linkedFindingRefs: ["zone:26"],
						clinicalCheckBeforeTreatmentRu: "Определить этапность установки.",
					},
				],
			},
		]);
		const okWithSinus = validateTreatmentPlanDraftAgainstRulebook(
			withSinus,
			[{ fdiCode: 26, findingCode: "intercalated_gap" }],
			{ 26: { availableHeightMm: 3.5, availableBuccolingualWidthMm: 6.8 } },
		);
		assert.equal(okWithSinus.valid, true);
	});

	it("rejects invalid FDI 39, flags deciduous tooth in adult patient, and passes valid mixed-dentition & 4-stage plans", () => {
		const invalidFdiDraft = makeDraft([
			{
				stageOrder: 1,
				stageCode: "urgent_sanation",
				serviceIntents: [
					{
						intentCode: "caries_restoration",
						targetFdi: [16],
						tierHint: "all",
						scenarioBranch: "default",
						linkedFindingRefs: ["tooth:16"],
						clinicalCheckBeforeTreatmentRu: "Осмотр контактов зуба 16.",
					},
				],
			},
		]);
		const badFindingRes = validateTreatmentPlanDraftAgainstRulebook(invalidFdiDraft, [
			{ fdiCode: 39, findingCode: "caries" },
		]);
		assert.equal(badFindingRes.valid, false);
		assert.ok(badFindingRes.issues.some((i) => i.code === "INVALID_FDI_CODE" && i.fdiCode === 39));

		const childPlan = makeDraft([
			{
				stageOrder: 1,
				stageCode: "urgent_sanation",
				serviceIntents: [
					{
						intentCode: "caries_restoration",
						targetFdi: [55],
						tierHint: "all",
						scenarioBranch: "default",
						linkedFindingRefs: ["tooth:55"],
						clinicalCheckBeforeTreatmentRu: "Оценка корней временного зуба.",
					},
				],
			},
		]);
		const childOk = validateTreatmentPlanDraftAgainstRulebook(
			childPlan,
			[{ fdiCode: 55, findingCode: "caries" }],
			undefined,
			{ patientAgeYears: 8 },
		);
		assert.equal(childOk.valid, true);
		assert.equal(childOk.issues.some((i) => i.code === "DECIDUOUS_TOOTH_IN_ADULT"), false);

		const adultDeciduous = validateTreatmentPlanDraftAgainstRulebook(
			childPlan,
			[{ fdiCode: 55, findingCode: "caries" }],
			undefined,
			{ patientAgeYears: 32 },
		);
		assert.equal(adultDeciduous.valid, true);
		assert.ok(adultDeciduous.issues.some((i) => i.code === "DECIDUOUS_TOOTH_IN_ADULT"));

		const fullValid4Stage = makeDraft([
			{
				stageOrder: 1,
				stageCode: "urgent_sanation",
				serviceIntents: [
					{
						intentCode: "professional_hygiene",
						targetFdi: [],
						tierHint: "all",
						scenarioBranch: "default",
						linkedFindingRefs: ["hygiene"],
						clinicalCheckBeforeTreatmentRu: "Осмотр пародонта перед гигиеной.",
					},
					{
						intentCode: "caries_restoration",
						targetFdi: [16],
						tierHint: "optimum",
						scenarioBranch: "default",
						linkedFindingRefs: ["tooth:16"],
						clinicalCheckBeforeTreatmentRu: "Исключить поражение пульпы при препарировании.",
					},
				],
			},
			{
				stageOrder: 2,
				stageCode: "endo_and_surgery",
				serviceIntents: [
					{
						intentCode: "implant_placement",
						targetFdi: [26],
						tierHint: "optimum",
						scenarioBranch: "default",
						linkedFindingRefs: ["zone:26"],
						clinicalCheckBeforeTreatmentRu: "Подтвердить 3D-позицию по срезам.",
					},
				],
			},
			{
				stageOrder: 3,
				stageCode: "healing_or_osseointegration",
				serviceIntents: [
					{
						intentCode: "healing_abutment",
						targetFdi: [26],
						tierHint: "optimum",
						scenarioBranch: "default",
						linkedFindingRefs: ["zone:26"],
						clinicalCheckBeforeTreatmentRu: "Проверить стабильность после приживления.",
					},
				],
			},
			{
				stageOrder: 4,
				stageCode: "prosthetics_and_maintenance",
				serviceIntents: [
					{
						intentCode: "prosthetic_crown",
						targetFdi: [26],
						tierHint: "optimum",
						scenarioBranch: "default",
						linkedFindingRefs: ["zone:26"],
						clinicalCheckBeforeTreatmentRu: "Согласовать оттенок и прикус.",
					},
				],
			},
		]);
		const valid4 = validateTreatmentPlanDraftAgainstRulebook(
			fullValid4Stage,
			[
				{ fdiCode: 16, findingCode: "caries" },
				{ fdiCode: 26, findingCode: "intercalated_gap" },
			],
			{ 26: { availableHeightMm: 10.0, availableBuccolingualWidthMm: 6.5 } },
			{ patientAgeYears: 38 },
		);
		assert.equal(valid4.valid, true);
		assert.equal(valid4.issues.length, 0);
		assert.equal(valid4.sanitizedStages.length, 4);
	});
});
