import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CBCT_MODULAR_SCHEMA_VERSION,
	containsForbiddenCommercialBrand,
	containsForbiddenPriceLiteral,
	coreAnatomyGroundingSchema,
	endoPerioReviewModuleSchema,
	getCbctAugmentationLabelRu,
	getCbctModuleLabelRu,
	getCbctOdontogramStatusLabelRu,
	getCbctPresenceLabelRu,
	getCbctServiceIntentLabelRu,
	getCbctSiteQualityLabelRu,
	getCbctStageLabelRu,
	implantPlanningDraftModuleSchema,
	odontogramDraftModuleSchema,
	treatmentPlanDraftModuleSchema,
} from "../cbctModularAnalysisContracts.js";

describe("cbctModularAnalysisContracts — Pass 2 strict modular schemas", () => {
	it("accepts valid core_anatomy_grounding and rejects extra keys (.strict())", () => {
		const valid = coreAnatomyGroundingSchema.safeParse({
			moduleId: "core_anatomy_grounding",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			orientationCheck: {
				patientRightIsImageLeft: true,
				midlineXNorm: 502,
				occlusalYNorm: 498,
				maxillaPresent: true,
				mandiblePresent: true,
				isEdentulousUpper: false,
				isEdentulousLower: false,
			},
			teeth: [
				{
					fdiCode: 36,
					jaw: "mandible",
					presenceStatus: "present",
					restorationType: "endo_fill",
					artifactFlags: ["beam_hardening"],
					anchor: {
						viewId: "V1_CORE",
						panelId: "V1_CORE",
						coordSpace: "panel_local_0_1000",
						xNorm: 685,
						yNorm: 615,
						bboxNorm: [660, 560, 710, 680],
					},
					evidencePanels: ["V1_CORE", "V3_AXIAL_ZSTACK"],
					confidence: 0.94,
					uncertaintyReason: "none",
				},
			],
			edentulousZones: [
				{
					zoneFdiRange: "26-27",
					jaw: "maxilla",
					anchor: {
						viewId: "V1_CORE",
						panelId: "V1_CORE",
						coordSpace: "panel_local_0_1000",
						xNorm: 740,
						yNorm: 390,
					},
					sinusFloorProximity: "close",
					canalProximity: "unmeasurable",
				},
			],
			anatomicalLandmarks: [
				{
					landmarkKind: "left_sinus",
					anchor: {
						viewId: "V3_CORONAL_STACK",
						panelId: "COR_03",
						coordSpace: "panel_local_0_1000",
						xNorm: 740,
						yNorm: 280,
					},
				},
			],
		});
		assert.equal(valid.success, true);

		const withExtraKey = coreAnatomyGroundingSchema.safeParse({
			...valid.data,
			unexpectedField: "should_fail",
		});
		assert.equal(withExtraKey.success, false);

		const withInvalidFdi = coreAnatomyGroundingSchema.safeParse({
			...valid.data,
			teeth: [
				{
					...(valid.data?.teeth[0] as object),
					fdiCode: 39,
				},
			],
		});
		assert.equal(withInvalidFdi.success, false);
	});

	it("accepts valid odontogram_draft and endo_perio_review modules with mandatory artifactRisk", () => {
		const odonto = odontogramDraftModuleSchema.safeParse({
			moduleId: "odontogram_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			items: [
				{
					fdiCode: 46,
					preliminaryStatus: "restoration_present",
					surfaces: ["M", "O", "D"],
					evidencePanels: ["V1_CORE", "V3_AXIAL_ZSTACK"],
					artifactRisk: "medium",
					confidence: 0.88,
				},
			],
		});
		assert.equal(odonto.success, true);

		const endo = endoPerioReviewModuleSchema.safeParse({
			moduleId: "endo_perio_review",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			endodonticSignals: [
				{
					fdiCode: 22,
					signalKind: "post_in_canal",
					artifactRisk: "high",
					evidencePanels: ["V1_CORE", "V3_CORONAL_STACK"],
					confidence: 0.85,
				},
			],
			periodontalSignals: [
				{
					fdiCode: 36,
					signalKind: "furcation_involvement",
					artifactRisk: "medium",
					evidencePanels: ["V3_AXIAL_ZSTACK"],
					confidence: 0.72,
				},
			],
		});
		assert.equal(endo.success, true);

		const missingArtifactRisk = endoPerioReviewModuleSchema.safeParse({
			moduleId: "endo_perio_review",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			endodonticSignals: [
				{
					fdiCode: 22,
					signalKind: "apical_radiolucency",
					evidencePanels: ["V1_CORE"],
					confidence: 0.8,
				},
			],
			periodontalSignals: [],
		});
		assert.equal(missingArtifactRisk.success, false);
	});

	it("fail-closed rejects numeric mm/tilt in implant_planning_draft when measurementSource is unmeasured", () => {
		const unmeasuredClean = implantPlanningDraftModuleSchema.safeParse({
			moduleId: "implant_planning_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			sites: [
				{
					targetFdi: 26,
					siteQuality: "unmeasurable",
					measurementSource: "unmeasured",
					estimatedBoneHeightMm: null,
					estimatedBoneWidthMm: null,
					safetyMarginToStructureMm: null,
					proposedTiltDeg: null,
					augmentationConsideration: "closed_sinus",
					supportingCrossSections: ["CS#11"],
				},
			],
		});
		assert.equal(unmeasuredClean.success, true);

		const vlmHeightLeak = implantPlanningDraftModuleSchema.safeParse({
			moduleId: "implant_planning_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			sites: [
				{
					targetFdi: 26,
					siteQuality: "unmeasurable",
					measurementSource: "unmeasured",
					estimatedBoneHeightMm: 10.5,
					estimatedBoneWidthMm: null,
					augmentationConsideration: "none",
				},
			],
		});
		assert.equal(vlmHeightLeak.success, false);

		const vlmWidthLeak = implantPlanningDraftModuleSchema.safeParse({
			moduleId: "implant_planning_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			sites: [
				{
					targetFdi: 26,
					siteQuality: "unmeasurable",
					measurementSource: "unmeasured",
					estimatedBoneHeightMm: null,
					estimatedBoneWidthMm: 6.2,
					augmentationConsideration: "none",
				},
			],
		});
		assert.equal(vlmWidthLeak.success, false);

		const vlmTiltLeak = implantPlanningDraftModuleSchema.safeParse({
			moduleId: "implant_planning_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			sites: [
				{
					targetFdi: 26,
					siteQuality: "unmeasurable",
					measurementSource: "unmeasured",
					estimatedBoneHeightMm: null,
					estimatedBoneWidthMm: null,
					proposedTiltDeg: 12,
					augmentationConsideration: "none",
				},
			],
		});
		assert.equal(vlmTiltLeak.success, false);

		const mismatchedQuality = implantPlanningDraftModuleSchema.safeParse({
			moduleId: "implant_planning_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			sites: [
				{
					targetFdi: 26,
					siteQuality: "sufficient",
					measurementSource: "unmeasured",
					estimatedBoneHeightMm: null,
					estimatedBoneWidthMm: null,
					augmentationConsideration: "none",
				},
			],
		});
		assert.equal(mismatchedQuality.success, false);

		const deterministicMeasured = implantPlanningDraftModuleSchema.safeParse({
			moduleId: "implant_planning_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			sites: [
				{
					targetFdi: 26,
					siteQuality: "sufficient",
					measurementSource: "deterministic_3d_dicom_only",
					estimatedBoneHeightMm: 10.2,
					estimatedBoneWidthMm: 6.4,
					safetyMarginToStructureMm: 2.0,
					proposedTiltDeg: 4.5,
					augmentationConsideration: "none",
					supportingCrossSections: ["CS#10", "CS#11"],
				},
			],
		});
		assert.equal(deterministicMeasured.success, true);

		const nonAdvisory = implantPlanningDraftModuleSchema.safeParse({
			moduleId: "implant_planning_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: false,
			advisoryOnly: false,
			sites: [],
		});
		assert.equal(nonAdvisory.success, false);
	});

	it("blocks commercial brands and prices inside treatment_plan_draft notes", () => {
		assert.equal(containsForbiddenCommercialBrand("Система имплантации Straumann BLX"), true);
		assert.equal(containsForbiddenCommercialBrand("Коронка из e.max"), true);
		assert.equal(containsForbiddenCommercialBrand("Аугментация без бренда"), false);
		assert.equal(containsForbiddenPriceLiteral("Стоимость 45 000 ₽"), true);
		assert.equal(containsForbiddenPriceLiteral("цена: 12000 руб."), true);
		assert.equal(containsForbiddenPriceLiteral("Осмотр и проверка контактов"), false);

		const validPlan = treatmentPlanDraftModuleSchema.safeParse({
			moduleId: "treatment_plan_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			stages: [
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
							clinicalCheckBeforeTreatmentRu: "Проверить высоту кости до дна пазухи на 3D-срезах.",
						},
					],
				},
			],
		});
		assert.equal(validPlan.success, true);

		const brandedPlan = treatmentPlanDraftModuleSchema.safeParse({
			moduleId: "treatment_plan_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			stages: [
				{
					stageOrder: 2,
					stageCode: "endo_and_surgery",
					serviceIntents: [
						{
							intentCode: "implant_placement",
							targetFdi: [26],
							tierHint: "premium",
							clinicalCheckBeforeTreatmentRu: "Поставить имплант Osstem с костным порошком Bio-Oss.",
						},
					],
				},
			],
		});
		assert.equal(brandedPlan.success, false);

		const pricedPlan = treatmentPlanDraftModuleSchema.safeParse({
			moduleId: "treatment_plan_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			stages: [
				{
					stageOrder: 4,
					stageCode: "prosthetics_and_maintenance",
					serviceIntents: [
						{
							intentCode: "prosthetic_crown",
							targetFdi: [26],
							tierHint: "economy",
							clinicalCheckBeforeTreatmentRu: "Коронка ориентировочно 25 000 ₽ после заживления.",
						},
					],
				},
			],
		});
		assert.equal(pricedPlan.success, false);
	});

	it("resolves safe Russian UI labels strictly from typed enums", () => {
		assert.equal(getCbctModuleLabelRu("implant_planning_draft"), "Предварительная оценка имплантации");
		assert.equal(getCbctPresenceLabelRu("impacted"), "Ретинирован");
		assert.equal(getCbctOdontogramStatusLabelRu("root_remnant"), "Разрушенный корень");
		assert.equal(getCbctSiteQualityLabelRu("unmeasurable"), "Нужен 3D-замер");
		assert.equal(getCbctAugmentationLabelRu("open_sinus"), "Открытый синус-лифтинг");
		assert.equal(getCbctServiceIntentLabelRu("sinus_lift_closed"), "Закрытый синус-лифтинг");
		assert.equal(getCbctStageLabelRu("endo_and_surgery"), "Этап 2. Эндодонтия и хирургия");
	});
});
