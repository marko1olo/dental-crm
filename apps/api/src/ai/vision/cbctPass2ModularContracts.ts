/**
 * cbctPass2ModularContracts.ts — Schemas, pure mappers, coordinate-frame checks,
 * material-stack slot helpers, and P0->P3 Pass 2 prompt builder.
 * Pure, zero I/O, zero singletons, zero hardcoded model/brand/price values.
 */

import { z } from "zod";
import {
	CBCT_MODULAR_SCHEMA_VERSION,
	cbctAugmentationConsiderationSchema,
	cbctCoordRefFrameSchema,
	cbctModularAnalysisBundleSchema,
	cbctModuleIdSchema,
	cbctPass2OptionalModuleIdSchema,
	cbctScenarioBranchSchema,
	cbctServiceIntentCodeSchema,
	cbctSiteQualitySchema,
	cbctTierHintSchema,
	cbctTreatmentStageOrderSchema,
	formatCompactPathwayRulebookForPrompt,
	resolveEffectiveMaterialStack,
	type AdjacentImplantRefMm,
	type CbctCoordRefFrame,
	type CbctJawSide,
	type CbctOdontogramDraftStatus,
	type CbctPass2OptionalModuleId,
	type CbctServiceIntentCode,
	type CbctToothPresenceStatus,
	type ClinicMaterialStack,
	type DoctorStyleMaterialInput,
	type EffectiveClinicMaterialStack,
	type ImplantSiteLocalBasis,
	type OpgMultimodalBatchRequestV1,
	type OpgMultimodalViewId,
	type Point3Mm,
	type ScoutDetectedTooth,
	type VoxelGridVolume3D,
} from "@dental/shared";
import { resolveDefaultCoordRefFrame } from "./opgPassAPromptAndSanity.js";

export const PASS2_OPTIONAL_MODULE_IDS: readonly CbctPass2OptionalModuleId[] = Object.freeze([
	"odontogram_draft",
	"implant_planning_draft",
	"endo_perio_review",
	"treatment_plan_draft",
]);

export const cbctClinicalReviewPrioritySchema = z.enum(["P0", "P1", "P2", "P3"]);
export type CbctClinicalReviewPriority = z.infer<typeof cbctClinicalReviewPrioritySchema>;

export const CBCT_PRIORITY_LABELS_RU: Readonly<Record<CbctClinicalReviewPriority, string>> =
	Object.freeze({
		P0: "Кость, наличие и счёт зубов, дефекты ряда, реставрации, ретенция, осколки корней, ориентация",
		P1: "Кариес, периапикальные очаги, пародонт и убыль кости, параметры зоны имплантации по 3D",
		P2: "Анатомические ориентиры и поэтапный черновик плана лечения",
		P3: "Побочные находки в пазухах и очаги склероза (кратко, без перекоса от основных зон)",
	});

const ZOOM_COORD_FRAMES: ReadonlySet<CbctCoordRefFrame> = new Set([
	"jaw_zoom_maxilla",
	"jaw_zoom_mandible",
	"regional_tile_right_posterior",
	"regional_tile_anterior",
	"regional_tile_left_posterior",
]);

const AXIAL_COORD_FRAMES: ReadonlySet<CbctCoordRefFrame> = new Set([
	"axial_maxilla",
	"axial_mandible",
	"crestal_bone_axial",
]);

export interface CbctPass2SiteGeometryInput {
	readonly jaw: CbctJawSide;
	readonly siteCenterMm: Point3Mm;
	readonly basis: ImplantSiteLocalBasis;
	readonly iacOrSinusBoundaryMm?: Point3Mm | readonly Point3Mm[] | null | undefined;
	readonly adjacentRootPointsMm?: readonly Point3Mm[] | undefined;
	readonly adjacentRootRadiusMm?: number | undefined;
	readonly adjacentImplantsMm?: readonly AdjacentImplantRefMm[] | undefined;
	readonly antagonistTargetMm?: Point3Mm | null | undefined;
	readonly plannedImplantDiameterMm?: number | undefined;
	readonly supportingCrossSections?: readonly string[] | undefined;
}

export interface CbctPass2EdentulousZoneInput {
	readonly zoneFdiRange: string;
	readonly fdiCodes: readonly number[];
	readonly jaw: CbctJawSide;
	readonly viewId?: OpgMultimodalViewId | undefined;
	readonly panelId?: string | undefined;
	readonly xNorm?: number | undefined;
	readonly yNorm?: number | undefined;
	readonly coordRefFrame?: CbctCoordRefFrame | undefined;
}

export interface CbctPass2ToothRefFrameEntry {
	readonly fdiCode: number;
	readonly panelId: string;
	readonly coordRefFrame: CbctCoordRefFrame;
}

export interface CbctPass2Pass1Input {
	readonly detectedTeeth: readonly ScoutDetectedTooth[];
	readonly edentulousZonesRu?: readonly string[] | undefined;
	readonly clinicalSummaryRu?: string | undefined;
	readonly needsDoctorReview?: boolean | undefined;
	readonly coordRefFrameByViewId?: Readonly<Record<string, CbctCoordRefFrame>> | undefined;
	readonly coordRefFrameWarningsRu?: readonly string[] | undefined;
	readonly hasCoordRefFrameMismatch?: boolean | undefined;
	readonly coordRefFramesByTooth?: readonly CbctPass2ToothRefFrameEntry[] | undefined;
	readonly edentulousZonesStructured?: readonly CbctPass2EdentulousZoneInput[] | undefined;
}

export interface CbctPass2OrchestratorInput {
	readonly pass1: CbctPass2Pass1Input;
	readonly request: OpgMultimodalBatchRequestV1;
	readonly enabledModules?: readonly CbctPass2OptionalModuleId[] | undefined;
	readonly patientAgeYears?: number | undefined;
	readonly volume3D?: VoxelGridVolume3D | undefined;
	readonly implantSiteGeometries?: Readonly<Partial<Record<number, CbctPass2SiteGeometryInput>>> | undefined;
	readonly materialStack?: ClinicMaterialStack | null | undefined;
	readonly branchMaterialStack?: ClinicMaterialStack | null | undefined;
	readonly doctorStyle?: DoctorStyleMaterialInput | null | undefined;
	readonly effectiveMaterialStack?: EffectiveClinicMaterialStack | null | undefined;
	readonly rawPass2Modules?: unknown | undefined;
}

export const cbctPass2ImplantSiteEvaluationSchema = z.object({
	targetFdi: z.number().int().min(11).max(85),
	siteQuality: cbctSiteQualitySchema,
	measurementSource: z.enum(["deterministic_3d_dicom_only", "unmeasured"]),
	availableHeightMm: z.number().nullable(),
	availableBuccolingualWidthMm: z.number().nullable(),
	rawHeightToBoundaryMm: z.number().nullable(),
	rawBuccolingualWidthMm: z.number().nullable(),
	mesiodistalClearanceMm: z.number().nullable(),
	minRootClearanceMm: z.number().nullable(),
	minInterImplantClearanceMm: z.number().nullable(),
	measuredMeanHu: z.number().nullable(),
	corticalThicknessMm: z.number().nullable(),
	proposedTiltDeg: z.number().nullable(),
	augmentationConsideration: cbctAugmentationConsiderationSchema,
	unmeasurableReasons: z.array(z.string()),
	warningsRu: z.array(z.string()),
	advisoryOnly: z.literal(true),
	requiresDoctorConfirmation: z.literal(true),
}).strict();
export type CbctPass2ImplantSiteEvaluation = z.infer<typeof cbctPass2ImplantSiteEvaluationSchema>;

export const cbctPass2ServiceIntentDraftSchema = z.object({
	stageOrder: cbctTreatmentStageOrderSchema,
	stageLabelRu: z.string().min(1),
	intentCode: cbctServiceIntentCodeSchema,
	intentLabelRu: z.string().min(1),
	targetFdi: z.array(z.number().int().min(11).max(85)),
	tierHint: cbctTierHintSchema,
	scenarioBranch: cbctScenarioBranchSchema,
	priceKopecks: z.null(),
	clinicalCheckBeforeTreatmentRu: z.string().min(1),
	clinicMaterialSlotHint: z.string().nullable(),
}).strict();
export type CbctPass2ServiceIntentDraft = z.infer<typeof cbctPass2ServiceIntentDraftSchema>;

export const cbctPass2DraftCareStepSchema = z.object({
	stepOrder: z.number().int().min(1),
	reviewPriority: cbctClinicalReviewPrioritySchema,
	stageOrder: cbctTreatmentStageOrderSchema,
	intentCode: cbctServiceIntentCodeSchema,
	intentLabelRu: z.string().min(1),
	targetFdi: z.array(z.number().int().min(11).max(85)),
	scenarioBranch: cbctScenarioBranchSchema,
	requiresDoctor3dMeasurement: z.literal(true),
	priceKopecks: z.null(),
}).strict();
export type CbctPass2DraftCareStep = z.infer<typeof cbctPass2DraftCareStepSchema>;

const pathwayValidationIssueSchema = z.object({
	code: z.enum([
		"INVALID_FDI_CODE",
		"DECIDUOUS_TOOTH_IN_ADULT",
		"MUTUAL_EXCLUSION_CONFLICT",
		"CROWN_WITHOUT_IMPLANT_OR_BRIDGE",
		"IMPLANT_THIN_BONE_NO_AUGMENTATION",
		"IMPLANT_HEIGHT_UNMEASURED",
		"STAGE_ORDER_MISMATCH",
		"MISSING_PREREQUISITE_MEASUREMENT",
		"CROSS_BRANCH_NOTICE",
	]),
	severity: z.enum(["error", "warning"]),
	fdiCode: z.number().nullable(),
	scenarioBranch: cbctScenarioBranchSchema,
	messageRu: z.string(),
}).strict();

export const cbctPass2ModularDraftSchema = z.object({
	schemaVersion: z.literal(CBCT_MODULAR_SCHEMA_VERSION),
	advisoryOnly: z.literal(true),
	requiresDoctor3dMeasurement: z.literal(true),
	needsDoctorReview: z.boolean(),
	hasDeterministic3dVolume: z.boolean(),
	enabledModules: z.array(cbctPass2OptionalModuleIdSchema),
	clinicalPriorityHierarchy: z.array(z.object({
		level: cbctClinicalReviewPrioritySchema,
		scopeRu: z.string().min(1),
		itemCount: z.number().int().min(0),
	}).strict()).length(4),
	safetyReservesMm: z.object({
		apicalReserveMm: z.number(),
		corticalWallReserveMm: z.number(),
		rootClearanceMm: z.number(),
		interImplantClearanceMm: z.number(),
	}).strict(),
	coordRefFrameByViewId: z.record(z.string(), cbctCoordRefFrameSchema),
	coordRefFrameWarningsRu: z.array(z.string()),
	bundle: cbctModularAnalysisBundleSchema,
	implantSiteEvaluations: z.array(cbctPass2ImplantSiteEvaluationSchema),
	pathwayValidation: z.object({
		valid: z.boolean(),
		issues: z.array(pathwayValidationIssueSchema),
		sanitizedStageCount: z.number().int().min(0).max(4),
	}).strict(),
	serviceIntentDrafts: z.array(cbctPass2ServiceIntentDraftSchema),
	draftCareSteps: z.array(cbctPass2DraftCareStepSchema),
	uiLabelsRu: z.object({
		modules: z.record(cbctModuleIdSchema, z.string()),
		presenceByFdi: z.record(z.string(), z.string()),
		odontogramStatusByFdi: z.record(z.string(), z.string()),
		siteQualityByFdi: z.record(z.string(), z.string()),
		augmentationByFdi: z.record(z.string(), z.string()),
	}).strict(),
	materialStackContext: z.object({
		hasConfiguredStack: z.boolean(),
		primarySource: z.enum(["doctor", "branch", "org"]).nullable(),
		configuredCategories: z.array(z.string()),
		noteRu: z.string().nullable(),
	}).strict(),
	reviewNotesRu: z.array(z.string()),
}).strict();
export type CbctPass2ModularDraft = z.infer<typeof cbctPass2ModularDraftSchema>;

export const rawPass2EnvelopeSchema = z.object({
	coreAnatomyGrounding: z.unknown().optional(),
	odontogramDraft: z.unknown().optional(),
	implantPlanningDraft: z.unknown().optional(),
	endoPerioReview: z.unknown().optional(),
	treatmentPlanDraft: z.unknown().optional(),
}).strict();

export function inferJawFromFdi(fdiCode: number): CbctJawSide {
	const q = Math.floor(fdiCode / 10);
	return q === 1 || q === 2 || q === 5 || q === 6 ? "maxilla" : "mandible";
}

export function mapScoutPresenceToCore(
	status: ScoutDetectedTooth["presenceStatus"],
): CbctToothPresenceStatus {
	return status === "root_remnant" ? "root_fragment" : status;
}

export function mapScoutPresenceToOdontogram(
	status: ScoutDetectedTooth["presenceStatus"],
	needsHighResSlicer: boolean,
): CbctOdontogramDraftStatus {
	if (status === "missing") return "missing";
	if (status === "impacted") return "impacted";
	if (status === "implant") return "implant";
	if (status === "root_remnant") return "root_remnant";
	return needsHighResSlicer ? "uncertain" : "healthy";
}

export function resolveCoordRefFrameMap(
	req: OpgMultimodalBatchRequestV1,
	pass1Frames: Readonly<Record<string, CbctCoordRefFrame>> | undefined,
): Record<string, CbctCoordRefFrame> {
	const result: Record<string, CbctCoordRefFrame> = {};
	for (const frame of req.frames) {
		result[frame.viewId] =
			frame.coordRefFrame ??
			req.coordRefFrame ??
			pass1Frames?.[frame.viewId] ??
			resolveDefaultCoordRefFrame(frame.viewId, frame.jawFocus);
	}
	return result;
}

export function detectMixedCoordRefFrames(
	entries: readonly CbctPass2ToothRefFrameEntry[],
	zones: readonly CbctPass2EdentulousZoneInput[],
): string[] {
	const warnings: string[] = [];
	const byPanel = new Map<string, Set<CbctCoordRefFrame>>();
	const push = (panelId: string, ref: CbctCoordRefFrame | undefined) => {
		if (!ref) return;
		const set = byPanel.get(panelId) ?? new Set<CbctCoordRefFrame>();
		set.add(ref);
		byPanel.set(panelId, set);
	};
	for (const item of entries) push(item.panelId, item.coordRefFrame);
	for (const zone of zones) {
		if (zone.panelId) push(zone.panelId, zone.coordRefFrame);
	}
	for (const [panelId, refs] of byPanel.entries()) {
		if (refs.size <= 1) continue;
		const arr = Array.from(refs);
		const hasFullOpg = arr.includes("full_opg");
		const hasZoom = arr.some((r) => ZOOM_COORD_FRAMES.has(r));
		const hasTwoAxials = arr.filter((r) => AXIAL_COORD_FRAMES.has(r)).length > 1;
		if (hasFullOpg && hasZoom) {
			warnings.push(
				`Панель ${panelId} смешивает координаты общего и увеличенного кадра или регионального тайла — вертикальная шкала требует проверки врачом.`,
			);
		} else if (hasTwoAxials) {
			warnings.push(
				`Панель ${panelId} смешивает аксиальные системы координат — проверьте привязку вручную.`,
			);
		} else {
			warnings.push(
				`Панель ${panelId} содержит несколько систем координат (${arr.join(", ")}) — сверьте разметку вручную.`,
			);
		}
	}
	return warnings;
}

export function buildEffectiveMaterialStackContext(input: CbctPass2OrchestratorInput): {
	readonly configuredCategories: string[];
	readonly primarySource: "doctor" | "branch" | "org" | null;
	readonly hasConfiguredStack: boolean;
	readonly noteRu: string | null;
} {
	const effective =
		input.effectiveMaterialStack ??
		resolveEffectiveMaterialStack({
			doctorStyle: input.doctorStyle,
			branchStack: input.branchMaterialStack,
			orgStack: input.materialStack,
		});
	if (!effective.hasAnyValue) {
		return { configuredCategories: [], primarySource: null, hasConfiguredStack: false, noteRu: null };
	}
	const configured: string[] = [];
	if (effective.implants.economy) configured.push("implants_economy");
	if (effective.implants.optimum) configured.push("implants_optimum");
	if (effective.implants.premium) configured.push("implants_premium");
	if (effective.implants.catalogSkuIds.length > 0) configured.push("implants_catalog_skus");
	for (const key of Object.keys(effective.fieldSources)) configured.push(key);
	return {
		configuredCategories: configured,
		primarySource: effective.primarySource,
		hasConfiguredStack: true,
		noteRu:
			"Подключён рабочий стек материалов клиники. Названия позиций и цены подбираются по прайсу клиники отдельно от черновика снимка.",
	};
}

export function resolveMaterialSlotHint(
	intentCode: CbctServiceIntentCode,
	configuredCategories: readonly string[],
): string | null {
	const has = (name: string) => configuredCategories.includes(name);
	if (intentCode === "implant_placement" || intentCode === "healing_abutment") {
		return has("implants_economy") ||
			has("implants_optimum") ||
			has("implants_premium") ||
			has("implants_catalog_skus")
			? "implants"
			: null;
	}
	if (
		intentCode === "gbr_bone_augmentation" ||
		intentCode === "sinus_lift_closed" ||
		intentCode === "sinus_lift_open" ||
		intentCode === "ridge_split_augmentation"
	) {
		return has("boneGraft") ? "boneGraft" : has("barrierMembrane") ? "barrierMembrane" : null;
	}
	if (intentCode === "prosthetic_crown" || intentCode === "bridge_prosthesis") {
		return has("ceramicsLab") ? "ceramicsLab" : null;
	}
	if (intentCode === "caries_restoration") {
		return has("composite") ? "composite" : has("adhesive") ? "adhesive" : null;
	}
	if (intentCode === "endodontic_treatment" || intentCode === "endodontic_retreatment") {
		return has("endoFilesAndSealer") ? "endoFilesAndSealer" : null;
	}
	if (intentCode === "professional_hygiene") {
		return has("hygieneMethod") ? "hygieneMethod" : null;
	}
	if (intentCode === "tooth_extraction" || intentCode === "complex_impaction_extraction") {
		return has("sutures") ? "sutures" : null;
	}
	return null;
}

export function resolveCareStepPriority(
	intentCode: CbctServiceIntentCode,
): CbctClinicalReviewPriority {
	if (intentCode === "cs3d_targeted_measurement") return "P0";
	if (
		intentCode === "caries_restoration" ||
		intentCode === "endodontic_treatment" ||
		intentCode === "endodontic_retreatment" ||
		intentCode === "tooth_extraction" ||
		intentCode === "complex_impaction_extraction"
	) {
		return "P1";
	}
	return intentCode === "observation_and_recall" ? "P3" : "P2";
}

/**
 * Builds the vendor-neutral, model-neutral, price-free Pass 2 prompt grounded on
 * Pass 1 anatomy, strict P0->P3 clinical hierarchy, and canonical pathway rules.
 * Zero `"exact"` JSON example values and zero copyable dummy numbers.
 */
export function buildCbctPass2Prompt(input: {
	readonly request: OpgMultimodalBatchRequestV1;
	readonly pass1: CbctPass2Pass1Input;
	readonly enabledModules?: readonly CbctPass2OptionalModuleId[] | undefined;
}): string {
	const modules = input.enabledModules ?? PASS2_OPTIONAL_MODULE_IDS;
	const refMap = resolveCoordRefFrameMap(input.request, input.pass1.coordRefFrameByViewId);
	const frameLegend = input.request.frames
		.map((f) => `${f.viewId}(ref=${refMap[f.viewId] ?? "full_opg"}, jaw=${f.jawFocus})`)
		.join("; ");
	const teethSummary = input.pass1.detectedTeeth
		.map((t) => `${t.fdiCode}:${t.presenceStatus}`)
		.join(", ");
	const zonesSummary = (input.pass1.edentulousZonesStructured ?? [])
		.map((z) => z.zoneFdiRange)
		.join(", ");
	const rulebookText = formatCompactPathwayRulebookForPrompt(1400);

	return [
		"You are preparing a Pass 2 structured advisory dental draft from verified Pass 1 grounding (zero PII, zero prices, zero commercial brands).",
		`Active Pass 2 modules: ${modules.join(", ")}.`,
		`Frame coordinate references (never mix Y values across different refs): ${frameLegend}.`,
		`Verified Pass 1 teeth: ${teethSummary || "none"}.`,
		`Verified edentulous zones: ${zonesSummary || "none"}.`,
		"Clinical review priority (strict P0 -> P1 -> P2 -> P3 order; NEVER let incidental sinus findings overshadow P0/P1):",
		"- P0 (primary anatomy): bone contours, teeth presence and accurate count, edentulous gaps and distal/terminal defects, crowns/bridges/fillings/posts/implants, impacted teeth, root fragments, L/R orientation and FOV topology.",
		"- P1 (core pathology & implant site review): caries (approximal, cervical, secondary), periapical lesions / apical periodontitis, periodontal bone loss (horizontal, vertical, furcation), and bone parameters for implant zones (physical mm and angles strictly from the server 3D engine, requiresDoctor3dMeasurement=true).",
		"- P2 (landmarks & staged plan): anatomical landmarks (mandibular canal, mental foramina, sinus floor) and staged treatment_plan_draft grounded in canonical pathway rules and clinic material stack context.",
		"- P3 (incidental only): incidental sinus mucosal thickening/foreign bodies or bone sclerosis — record briefly without obscuring P0/P1.",
		rulebookText,
		"Hard safety rules:",
		"- In implant_planning_draft, ALWAYS set measurementSource to \"unmeasured\", siteQuality to \"unmeasurable\", and estimatedBoneHeightMm, estimatedBoneWidthMm, safetyMarginToStructureMm, proposedTiltDeg to null. Numerical millimeters and angles come strictly from deterministic 3D voxel math on the server.",
		"- In treatment_plan_draft, emit only stage codes and serviceIntents without currency amounts, prices, or commercial material/implant brand names.",
		"- In endo_perio_review, always assign artifactRisk (low, medium, or high) to every signal.",
		"- Keep requiresDoctor3dMeasurement=true and advisoryOnly=true on every module.",
		"- Write clinicalCheckBeforeTreatmentRu in calm clinical Russian with zero technical or vendor jargon.",
	].join("\n");
}
