/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CBCT MODULAR ANALYSIS CONTRACTS (Pass 1 Core + Pass 2 Pluggable Modules)
 * ═══════════════════════════════════════════════════════════════════════════
 * Pure Zod `.strict()` contracts for modular "piggyback" analysis over a
 * single grounded CBCT Pass 1 coordinate readout (CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md §3, §10):
 *  1. `core_anatomy_grounding` (orientation, teeth with panel-local 0..1000 anchors,
 *     edentulous zones, anatomical landmarks — zero mm measurements)
 *  2. `odontogram_draft` (preliminary statuses & MODBL surfaces tied to evidencePanels)
 *  3. `implant_planning_draft` (strict fail-closed rule: numerical mm height/width/tilt
 *     FORBIDDEN unless measurementSource === "deterministic_3d_dicom_only" AND
 *     requiresDoctor3dMeasurement === true; zero commercial brands!)
 *  4. `endo_perio_review` (endodontic & periodontal signals with mandatory artifactRisk)
 *  5. `treatment_plan_draft` (stages 1..4 & serviceIntents — zero prices, zero brands!)
 *
 * Also provides deterministic Russian badge/label resolvers keyed strictly by
 * TypeScript enums so free-form text from lightweight VLMs never reaches primary UI labels.
 * Strictly advisory (MINE-10). Zero DOM/I/O/Node dependencies.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { z } from "zod";
import {
	bboxNormSchema,
	opgMultimodalViewIdSchema,
	worldPoint3DMmSchema,
} from "./cbctInitialScoutContracts.js";
import { isValidFdiToothNumber } from "../clinical/dentalFormulaFdi.js";

export const CBCT_MODULAR_SCHEMA_VERSION = "1.0.0" as const;

export const cbctModuleIdSchema = z.enum([
	"core_anatomy_grounding",
	"odontogram_draft",
	"implant_planning_draft",
	"endo_perio_review",
	"treatment_plan_draft",
]);
export type CbctModuleId = z.infer<typeof cbctModuleIdSchema>;

export const cbctModuleHeaderSchema = z
	.object({
		moduleId: cbctModuleIdSchema,
		schemaVersion: z.literal(CBCT_MODULAR_SCHEMA_VERSION),
		requiresDoctor3dMeasurement: z.literal(true),
		advisoryOnly: z.literal(true),
	})
	.strict();
export type CbctModuleHeader = z.infer<typeof cbctModuleHeaderSchema>;

// ── Shared Strict Primitives ────────────────────────────────────────────────

export const cbctJawSideSchema = z.enum(["maxilla", "mandible"]);
export type CbctJawSide = z.infer<typeof cbctJawSideSchema>;

export const cbctCoordSpaceSchema = z.literal("panel_local_0_1000");

export const cbctPanelAnchorSchema = z
	.object({
		viewId: opgMultimodalViewIdSchema,
		panelId: z.string().min(1).max(64),
		coordSpace: cbctCoordSpaceSchema,
		xNorm: z.number().min(0).max(1000),
		yNorm: z.number().min(0).max(1000),
		bboxNorm: bboxNormSchema.optional(),
		normalOffsetMm: z.number().min(-25).max(25).optional(),
	})
	.strict();
export type CbctPanelAnchor = z.infer<typeof cbctPanelAnchorSchema>;

export const cbctToothSurfaceCodeSchema = z.enum(["M", "O", "D", "B", "L"]);
export type CbctToothSurfaceCode = z.infer<typeof cbctToothSurfaceCodeSchema>;

export const cbctMeasurementSourceSchema = z.enum([
	"deterministic_3d_dicom_only",
	"unmeasured",
]);
export type CbctMeasurementSource = z.infer<typeof cbctMeasurementSourceSchema>;

export const cbctAugmentationConsiderationSchema = z.enum([
	"none",
	"closed_sinus",
	"open_sinus",
	"gbr",
	"ridge_split",
]);
export type CbctAugmentationConsideration = z.infer<typeof cbctAugmentationConsiderationSchema>;

export const cbctSiteQualitySchema = z.enum([
	"sufficient",
	"borderline",
	"deficient",
	"unmeasurable",
]);
export type CbctSiteQuality = z.infer<typeof cbctSiteQualitySchema>;

export const cbctArtifactRiskSchema = z.enum(["low", "medium", "high"]);
export type CbctArtifactRisk = z.infer<typeof cbctArtifactRiskSchema>;

export const cbctArtifactFlagSchema = z.enum([
	"metal_scatter",
	"beam_hardening",
	"partial_volume",
	"motion_blur",
	"cropped",
]);
export type CbctArtifactFlag = z.infer<typeof cbctArtifactFlagSchema>;

export const cbctToothPresenceStatusSchema = z.enum([
	"present",
	"root_fragment",
	"implant",
	"impacted",
	"pontic",
	"missing",
	"uncertain",
]);
export type CbctToothPresenceStatus = z.infer<typeof cbctToothPresenceStatusSchema>;

export const cbctRestorationTypeSchema = z.enum([
	"none",
	"filling",
	"crown",
	"endo_fill",
	"post_and_core",
	"bridge_abutment",
	"unknown",
]);
export type CbctRestorationType = z.infer<typeof cbctRestorationTypeSchema>;

export const cbctUncertaintyReasonSchema = z.enum([
	"none",
	"metal_obscured",
	"out_of_trough",
	"low_contrast",
	"border_cropped",
	"needs_3d_cross_section",
]);
export type CbctUncertaintyReason = z.infer<typeof cbctUncertaintyReasonSchema>;

export const cbctProximityLevelSchema = z.enum([
	"clear",
	"close",
	"overlapping",
	"unmeasurable",
]);
export type CbctProximityLevel = z.infer<typeof cbctProximityLevelSchema>;

export const cbctLandmarkKindSchema = z.enum([
	"left_sinus",
	"right_sinus",
	"left_mental_foramen",
	"right_mental_foramen",
	"nasopalatine_canal",
	"left_iac",
	"right_iac",
]);
export type CbctLandmarkKind = z.infer<typeof cbctLandmarkKindSchema>;

export const cbctOdontogramDraftStatusSchema = z.enum([
	"healthy",
	"caries_suspected",
	"pulpitis_suspected",
	"apical_periodontitis_suspected",
	"restoration_present",
	"endo_treated",
	"crown_present",
	"root_remnant",
	"impacted",
	"implant",
	"missing",
	"uncertain",
]);
export type CbctOdontogramDraftStatus = z.infer<typeof cbctOdontogramDraftStatusSchema>;

export const cbctEndodonticSignalKindSchema = z.enum([
	"apical_radiolucency",
	"suspected_unfilled_or_missed_canal",
	"short_or_overextended_fill",
	"post_in_canal",
	"root_resorption",
]);
export type CbctEndodonticSignalKind = z.infer<typeof cbctEndodonticSignalKindSchema>;

export const cbctPeriodontalSignalKindSchema = z.enum([
	"horizontal_bone_loss",
	"vertical_defect",
	"furcation_involvement",
	"calculus_deposit",
]);
export type CbctPeriodontalSignalKind = z.infer<typeof cbctPeriodontalSignalKindSchema>;

export const cbctTreatmentStageOrderSchema = z.union([
	z.literal(1),
	z.literal(2),
	z.literal(3),
	z.literal(4),
]);
export type CbctTreatmentStageOrder = z.infer<typeof cbctTreatmentStageOrderSchema>;

export const cbctTreatmentStageCodeSchema = z.enum([
	"urgent_sanation",
	"endo_and_surgery",
	"healing_or_osseointegration",
	"prosthetics_and_maintenance",
]);
export type CbctTreatmentStageCode = z.infer<typeof cbctTreatmentStageCodeSchema>;

export const cbctServiceIntentCodeSchema = z.enum([
	"professional_hygiene",
	"caries_restoration",
	"endodontic_treatment",
	"endodontic_retreatment",
	"tooth_extraction",
	"complex_impaction_extraction",
	"sinus_lift_closed",
	"sinus_lift_open",
	"gbr_bone_augmentation",
	"ridge_split_augmentation",
	"implant_placement",
	"healing_abutment",
	"prosthetic_crown",
	"bridge_prosthesis",
	"observation_and_recall",
	"cs3d_targeted_measurement",
]);
export type CbctServiceIntentCode = z.infer<typeof cbctServiceIntentCodeSchema>;

export const cbctTierHintSchema = z.enum(["economy", "optimum", "premium", "all"]);
export type CbctTierHint = z.infer<typeof cbctTierHintSchema>;

export const cbctScenarioBranchSchema = z.enum([
	"default",
	"tooth_preservation",
	"extraction_and_implant",
	"bridge_alternative",
]);
export type CbctScenarioBranch = z.infer<typeof cbctScenarioBranchSchema>;

export const cbctClinicalFindingCodeSchema = z.enum([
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
]);
export type CbctClinicalFindingCode = z.infer<typeof cbctClinicalFindingCodeSchema>;

// ── Anti-Brand & Anti-Price Text Guard (Class B Redline, Verbatim 6) ────────

const FORBIDDEN_COMMERCIAL_BRAND_RE =
	/(?<![\p{L}\p{N}_])(?:straumann|nobel\s*biocare|osstem|dentium|mis(?![\p{L}\p{N}_])|ankylos|xive|astra\s*tech|zimmer|biohorizon|megagen|neodent|bicon|alpha[\s-]*bio|sirona|vatech|planmeca|carestream|romexis|sidexis|melag|euronda|estelite|filtek|charisma|gradia|ceram[\s.-]*x|ips\s*e[\s.-]*max|e[\s.-]*max|emax|prettau|katana|bio[\s-]*oss|bio[\s-]*gide|prolene|vicryl|variolink|protemp|air[\s-]*flow|invisalign|spark\s*aligners|ormco|damon)(?![\p{L}\p{N}_])/iu;

const FORBIDDEN_PRICE_OR_CURRENCY_RE =
	/(?:₽|руб\.?|(?<![\p{L}\p{N}_])р\.?(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:RUB|USD|EUR|KZT|UZS)(?![\p{L}\p{N}_])|\$|€|\b\d{1,3}(?:[\s\u00a0]\d{3})+\s*(?:₽|руб|р(?![\p{L}\p{N}_]))?|(?<![\p{L}\p{N}_])цена\s*:?\s*\d|(?<![\p{L}\p{N}_])стоимость\s*:?\s*\d)/iu;

const validFdiCodeSchema = z
	.number()
	.int()
	.refine((code) => isValidFdiToothNumber(code), {
		message: "Недопустимый номер зуба по стандарту FDI (ожидается 11–48 или 51–85).",
	});

/** Checks whether text contains forbidden commercial brand names. */
export function containsForbiddenCommercialBrand(text: string): boolean {
	return FORBIDDEN_COMMERCIAL_BRAND_RE.test(text);
}

/** Checks whether text contains forbidden currency/price literals inside draft modules. */
export function containsForbiddenPriceLiteral(text: string): boolean {
	return FORBIDDEN_PRICE_OR_CURRENCY_RE.test(text);
}

const brandAndPriceFreeTextSchema = (maxLen: number) =>
	z
		.string()
		.min(1)
		.max(maxLen)
		.superRefine((val, ctx) => {
			if (containsForbiddenCommercialBrand(val)) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: "В черновике анализа КЛКТ запрещены коммерческие бренды материалов и систем.",
				});
			}
			if (containsForbiddenPriceLiteral(val)) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: "В черновике анализа КЛКТ запрещены цены и валютные суммы — расчёт выполняется по прейскуранту клиники.",
				});
			}
		});

// ── Module 1: core_anatomy_grounding ────────────────────────────────────────

export const cbctCoreOrientationCheckSchema = z
	.object({
		patientRightIsImageLeft: z.boolean(),
		midlineXNorm: z.number().min(0).max(1000).nullable(),
		occlusalYNorm: z.number().min(0).max(1000).nullable(),
		maxillaPresent: z.boolean(),
		mandiblePresent: z.boolean(),
		isEdentulousUpper: z.boolean(),
		isEdentulousLower: z.boolean(),
	})
	.strict();

export const cbctCoreToothSchema = z
	.object({
		fdiCode: validFdiCodeSchema,
		jaw: cbctJawSideSchema,
		presenceStatus: cbctToothPresenceStatusSchema,
		restorationType: cbctRestorationTypeSchema.default("none"),
		artifactFlags: z.array(cbctArtifactFlagSchema).max(5).default([]),
		anchor: cbctPanelAnchorSchema,
		evidencePanels: z.array(z.string().min(1).max(64)).min(1).max(8),
		confidence: z.number().min(0).max(1),
		uncertaintyReason: cbctUncertaintyReasonSchema.default("none"),
		isSupernumerary: z.boolean().optional(),
	})
	.strict();

export const cbctCoreEdentulousZoneSchema = z
	.object({
		zoneFdiRange: z.string().min(2).max(24),
		jaw: cbctJawSideSchema,
		anchor: cbctPanelAnchorSchema,
		sinusFloorProximity: cbctProximityLevelSchema.default("unmeasurable"),
		canalProximity: cbctProximityLevelSchema.default("unmeasurable"),
		notesRu: brandAndPriceFreeTextSchema(240).optional(),
	})
	.strict();

export const cbctCoreLandmarkSchema = z
	.object({
		landmarkKind: cbctLandmarkKindSchema,
		anchor: cbctPanelAnchorSchema,
		worldPointMm: worldPoint3DMmSchema.optional(),
	})
	.strict();

export const coreAnatomyGroundingSchema = cbctModuleHeaderSchema
	.extend({
		moduleId: z.literal("core_anatomy_grounding"),
		orientationCheck: cbctCoreOrientationCheckSchema,
		teeth: z.array(cbctCoreToothSchema).max(40),
		edentulousZones: z.array(cbctCoreEdentulousZoneSchema).max(16),
		anatomicalLandmarks: z.array(cbctCoreLandmarkSchema).max(16),
	})
	.strict();
export type CoreAnatomyGroundingModule = z.infer<typeof coreAnatomyGroundingSchema>;

// ── Module 2: odontogram_draft ──────────────────────────────────────────────

export const cbctOdontogramDraftToothSchema = z
	.object({
		fdiCode: validFdiCodeSchema,
		preliminaryStatus: cbctOdontogramDraftStatusSchema,
		surfaces: z.array(cbctToothSurfaceCodeSchema).max(5).default([]),
		evidencePanels: z.array(z.string().min(1).max(64)).min(1).max(8),
		artifactRisk: cbctArtifactRiskSchema.default("low"),
		confidence: z.number().min(0).max(1),
		reviewNoteRu: brandAndPriceFreeTextSchema(240).optional(),
	})
	.strict();

export const odontogramDraftModuleSchema = cbctModuleHeaderSchema
	.extend({
		moduleId: z.literal("odontogram_draft"),
		items: z.array(cbctOdontogramDraftToothSchema).max(40),
	})
	.strict();
export type OdontogramDraftModule = z.infer<typeof odontogramDraftModuleSchema>;

// ── Module 3: implant_planning_draft (Fail-Closed 3D Measurement Guard) ─────

export const cbctImplantSiteDraftSchema = z
	.object({
		targetFdi: validFdiCodeSchema,
		siteQuality: cbctSiteQualitySchema,
		measurementSource: cbctMeasurementSourceSchema,
		estimatedBoneHeightMm: z.number().positive().max(40).nullable(),
		estimatedBoneWidthMm: z.number().positive().max(25).nullable(),
		safetyMarginToStructureMm: z.number().min(-10).max(30).nullable().default(null),
		proposedTiltDeg: z.number().min(-45).max(45).nullable().default(null),
		augmentationConsideration: cbctAugmentationConsiderationSchema,
		supportingCrossSections: z.array(z.string().min(1).max(32)).max(16).default([]),
		anchor: cbctPanelAnchorSchema.optional(),
		clinicalNoteRu: brandAndPriceFreeTextSchema(240).optional(),
	})
	.strict()
	.superRefine((site, ctx) => {
		const hasNumericMeasurement =
			site.estimatedBoneHeightMm !== null ||
			site.estimatedBoneWidthMm !== null ||
			site.safetyMarginToStructureMm !== null ||
			site.proposedTiltDeg !== null;

		if (site.measurementSource !== "deterministic_3d_dicom_only" && hasNumericMeasurement) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["measurementSource"],
				message:
					"Численные замеры высоты/ширины/угла запрещены без источника deterministic_3d_dicom_only (запрещено снимать миллиметры с JPEG-линейки).",
			});
		}
		if (
			site.measurementSource === "unmeasured" &&
			site.siteQuality !== "unmeasurable"
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["siteQuality"],
				message: "При невыполненном 3D-замере качество позиции обязано быть unmeasurable.",
			});
		}
	});

export const implantPlanningDraftModuleSchema = cbctModuleHeaderSchema
	.extend({
		moduleId: z.literal("implant_planning_draft"),
		sites: z.array(cbctImplantSiteDraftSchema).max(20),
	})
	.strict();
export type ImplantPlanningDraftModule = z.infer<typeof implantPlanningDraftModuleSchema>;

// ── Module 4: endo_perio_review ─────────────────────────────────────────────

export const cbctEndodonticSignalSchema = z
	.object({
		fdiCode: validFdiCodeSchema,
		signalKind: cbctEndodonticSignalKindSchema,
		artifactRisk: cbctArtifactRiskSchema,
		evidencePanels: z.array(z.string().min(1).max(64)).min(1).max(8),
		confidence: z.number().min(0).max(1),
		reviewNoteRu: brandAndPriceFreeTextSchema(240).optional(),
	})
	.strict();

export const cbctPeriodontalSignalSchema = z
	.object({
		fdiCode: validFdiCodeSchema,
		signalKind: cbctPeriodontalSignalKindSchema,
		artifactRisk: cbctArtifactRiskSchema,
		evidencePanels: z.array(z.string().min(1).max(64)).min(1).max(8),
		confidence: z.number().min(0).max(1),
		reviewNoteRu: brandAndPriceFreeTextSchema(240).optional(),
	})
	.strict();

export const endoPerioReviewModuleSchema = cbctModuleHeaderSchema
	.extend({
		moduleId: z.literal("endo_perio_review"),
		endodonticSignals: z.array(cbctEndodonticSignalSchema).max(40),
		periodontalSignals: z.array(cbctPeriodontalSignalSchema).max(40),
	})
	.strict();
export type EndoPerioReviewModule = z.infer<typeof endoPerioReviewModuleSchema>;

// ── Module 5: treatment_plan_draft (Zero Prices, Zero Brands) ───────────────

export const cbctServiceIntentSchema = z
	.object({
		intentCode: cbctServiceIntentCodeSchema,
		targetFdi: z.array(validFdiCodeSchema).max(32),
		tierHint: cbctTierHintSchema.default("all"),
		scenarioBranch: cbctScenarioBranchSchema.default("default"),
		linkedFindingRefs: z.array(z.string().min(1).max(64)).max(12).default([]),
		clinicalCheckBeforeTreatmentRu: brandAndPriceFreeTextSchema(280),
	})
	.strict();
export type CbctServiceIntent = z.infer<typeof cbctServiceIntentSchema>;

export const cbctTreatmentPlanStageSchema = z
	.object({
		stageOrder: cbctTreatmentStageOrderSchema,
		stageCode: cbctTreatmentStageCodeSchema,
		serviceIntents: z.array(cbctServiceIntentSchema).min(1).max(24),
	})
	.strict();
export type CbctTreatmentPlanStage = z.infer<typeof cbctTreatmentPlanStageSchema>;

export const treatmentPlanDraftModuleSchema = cbctModuleHeaderSchema
	.extend({
		moduleId: z.literal("treatment_plan_draft"),
		stages: z.array(cbctTreatmentPlanStageSchema).max(4),
	})
	.strict();
export type TreatmentPlanDraftModule = z.infer<typeof treatmentPlanDraftModuleSchema>;

export const cbctModularAnalysisBundleSchema = z
	.object({
		coreAnatomyGrounding: coreAnatomyGroundingSchema,
		odontogramDraft: odontogramDraftModuleSchema.optional(),
		implantPlanningDraft: implantPlanningDraftModuleSchema.optional(),
		endoPerioReview: endoPerioReviewModuleSchema.optional(),
		treatmentPlanDraft: treatmentPlanDraftModuleSchema.optional(),
	})
	.strict();
export type CbctModularAnalysisBundle = z.infer<typeof cbctModularAnalysisBundleSchema>;

// ── Deterministic UI Label Resolvers (Zero Free-Form VLM RU in Primary UI) ──

export const CBCT_MODULE_LABELS_RU: Readonly<Record<CbctModuleId, string>> = Object.freeze({
	core_anatomy_grounding: "Анатомическая разметка",
	odontogram_draft: "Черновик зубной формулы",
	implant_planning_draft: "Предварительная оценка имплантации",
	endo_perio_review: "Обзор каналов и пародонта",
	treatment_plan_draft: "Черновик плана лечения",
});

export const CBCT_TOOTH_PRESENCE_LABELS_RU: Readonly<Record<CbctToothPresenceStatus, string>> =
	Object.freeze({
		present: "Зуб присутствует",
		root_fragment: "Корень зуба",
		implant: "Имплантат",
		impacted: "Ретинирован",
		pontic: "Промежуточная часть моста",
		missing: "Отсутствует",
		uncertain: "Требует проверки",
	});

export const CBCT_ODONTOGRAM_STATUS_LABELS_RU: Readonly<Record<CbctOdontogramDraftStatus, string>> =
	Object.freeze({
		healthy: "Без явных изменений",
		caries_suspected: "Подозрение на кариес",
		pulpitis_suspected: "Подозрение на пульпит",
		apical_periodontitis_suspected: "Периапикальные изменения",
		restoration_present: "Пломба или вкладка",
		endo_treated: "Пролеченные каналы",
		crown_present: "Коронка",
		root_remnant: "Разрушенный корень",
		impacted: "Ретинированный зуб",
		implant: "Имплантат",
		missing: "Отсутствует",
		uncertain: "Нужен очный осмотр",
	});

export const CBCT_SITE_QUALITY_LABELS_RU: Readonly<Record<CbctSiteQuality, string>> =
	Object.freeze({
		sufficient: "Объём кости достаточен",
		borderline: "Пограничный объём кости",
		deficient: "Дефицит объёма кости",
		unmeasurable: "Нужен 3D-замер",
	});

export const CBCT_AUGMENTATION_LABELS_RU: Readonly<Record<CbctAugmentationConsideration, string>> =
	Object.freeze({
		none: "Без костной пластики",
		closed_sinus: "Закрытый синус-лифтинг",
		open_sinus: "Открытый синус-лифтинг",
		gbr: "Направленная костная регенерация",
		ridge_split: "Расщепление гребня",
	});

export const CBCT_ARTIFACT_RISK_LABELS_RU: Readonly<Record<CbctArtifactRisk, string>> =
	Object.freeze({
		low: "Низкий риск артефакта",
		medium: "Средний риск артефакта",
		high: "Высокий риск артефакта",
	});

export const CBCT_ENDO_SIGNAL_LABELS_RU: Readonly<Record<CbctEndodonticSignalKind, string>> =
	Object.freeze({
		apical_radiolucency: "Разрежение у верхушки корня",
		suspected_unfilled_or_missed_canal: "Вероятно пропущенный канал",
		short_or_overextended_fill: "Неполное или выведенное пломбирование",
		post_in_canal: "Внутриканальный штифт",
		root_resorption: "Признаки резорбции корня",
	});

export const CBCT_PERIO_SIGNAL_LABELS_RU: Readonly<Record<CbctPeriodontalSignalKind, string>> =
	Object.freeze({
		horizontal_bone_loss: "Горизонтальная убыль кости",
		vertical_defect: "Вертикальный костный дефект",
		furcation_involvement: "Вовлечение фуркации",
		calculus_deposit: "Зубные отложения",
	});

export const CBCT_STAGE_LABELS_RU: Readonly<Record<CbctTreatmentStageCode, string>> =
	Object.freeze({
		urgent_sanation: "Этап 1. Санация и гигиена",
		endo_and_surgery: "Этап 2. Эндодонтия и хирургия",
		healing_or_osseointegration: "Этап 3. Заживление и остеоинтеграция",
		prosthetics_and_maintenance: "Этап 4. Протезирование и контроль",
	});

export const CBCT_SERVICE_INTENT_LABELS_RU: Readonly<Record<CbctServiceIntentCode, string>> =
	Object.freeze({
		professional_hygiene: "Профессиональная гигиена",
		caries_restoration: "Восстановление при кариесе",
		endodontic_treatment: "Лечение корневых каналов",
		endodontic_retreatment: "Повторное лечение каналов",
		tooth_extraction: "Удаление зуба",
		complex_impaction_extraction: "Удаление ретинированного зуба",
		sinus_lift_closed: "Закрытый синус-лифтинг",
		sinus_lift_open: "Открытый синус-лифтинг",
		gbr_bone_augmentation: "Костная пластика (НКР)",
		ridge_split_augmentation: "Расщепление альвеолярного гребня",
		implant_placement: "Установка имплантата",
		healing_abutment: "Формирователь десны",
		prosthetic_crown: "Ортопедическая коронка",
		bridge_prosthesis: "Мостовидный протез",
		observation_and_recall: "Наблюдение и контроль",
		cs3d_targeted_measurement: "Прицельный 3D-замер срезов",
	});

export const CBCT_SCENARIO_BRANCH_LABELS_RU: Readonly<Record<CbctScenarioBranch, string>> =
	Object.freeze({
		default: "Основной сценарий",
		tooth_preservation: "Сценарий сохранения зуба",
		extraction_and_implant: "Сценарий удаления и имплантации",
		bridge_alternative: "Мостовидная альтернатива",
	});

export const CBCT_LANDMARK_LABELS_RU: Readonly<Record<CbctLandmarkKind, string>> = Object.freeze({
	left_sinus: "Левая верхнечелюстная пазуха",
	right_sinus: "Правая верхнечелюстная пазуха",
	left_mental_foramen: "Левое подбородочное отверстие",
	right_mental_foramen: "Правое подбородочное отверстие",
	nasopalatine_canal: "Резцовый канал",
	left_iac: "Левый нижнечелюстной канал",
	right_iac: "Правый нижнечелюстной канал",
});

export function getCbctModuleLabelRu(moduleId: CbctModuleId): string {
	return CBCT_MODULE_LABELS_RU[moduleId];
}

export function getCbctPresenceLabelRu(status: CbctToothPresenceStatus): string {
	return CBCT_TOOTH_PRESENCE_LABELS_RU[status];
}

export function getCbctOdontogramStatusLabelRu(status: CbctOdontogramDraftStatus): string {
	return CBCT_ODONTOGRAM_STATUS_LABELS_RU[status];
}

export function getCbctSiteQualityLabelRu(quality: CbctSiteQuality): string {
	return CBCT_SITE_QUALITY_LABELS_RU[quality];
}

export function getCbctAugmentationLabelRu(kind: CbctAugmentationConsideration): string {
	return CBCT_AUGMENTATION_LABELS_RU[kind];
}

export function getCbctServiceIntentLabelRu(intent: CbctServiceIntentCode): string {
	return CBCT_SERVICE_INTENT_LABELS_RU[intent];
}

export function getCbctStageLabelRu(stageCode: CbctTreatmentStageCode): string {
	return CBCT_STAGE_LABELS_RU[stageCode];
}
