/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CBCT ONE-SHOT INITIAL SCOUT COLLAGE, 4–6 OPG BATCH & BACKGROUND SLICER
 * ═══════════════════════════════════════════════════════════════════════════
 * Shared contracts + Analytics Guard (zero UI dev-jargon, strictly advisory).
 * Supports all 4 CBCT geometries (full_both_jaws, hemi_jaw_left/right,
 * maxilla_only, mandible_only) including completely edentulous arches.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { z } from "zod";
import {
	cbctJawGeometryClassSchema,
	magneticArchControlPointSchema,
	type MagneticArchControlPoint,
} from "./cbctAutoArchV2Contracts.js";

export const DEFAULT_CBCT_SCOUT_DISCLAIMER_RU =
	"Предварительный разбор носит вспомогательный информационный характер. Итоговые границы дуги, статусы зубов и план лечения утверждает лечащий врач.";

export const opgMultimodalViewIdSchema = z.enum([
	"V1_CORE",
	"V2_ANT_PLUS",
	"V3_POST_MINUS",
	"V4_MAXILLA_OPT",
	"V5_MANDIBLE_OPT",
	"V6_SHARP_THIN",
	"V3_OPG_MULTIWINDOW",
	"V3_OPG_BUCC_LING",
	"V3_AXIAL_ZSTACK",
	"V3_CORONAL_STACK",
	"V3_CROSS_SECTIONS",
	"V3_ARCH_MAP",
]);
export type OpgMultimodalViewId = z.infer<typeof opgMultimodalViewIdSchema>;

export const worldPoint3DMmSchema = z.object({
	xMm: z.number(),
	yMm: z.number(),
	zMm: z.number(),
});
export type WorldPoint3DMmDto = z.infer<typeof worldPoint3DMmSchema>;

export const panoSnapConfidenceSchema = z.enum([
	"exact_3d",
	"hu_snapped",
	"ray_only",
]);

export const bboxNormSchema = z.tuple([
	z.number().min(0).max(1000),
	z.number().min(0).max(1000),
	z.number().min(0).max(1000),
	z.number().min(0).max(1000),
]);
export type BboxNorm = z.infer<typeof bboxNormSchema>;

export const panoArchGeometrySchema = z.object({
	splinePointsMm: z.array(z.object({ x: z.number(), y: z.number() })).min(2),
	totalArcLengthMm: z.number().positive(),
	centerZMm: z.number(),
	heightMm: z.number().positive(),
	widthPx: z.number().int().positive().optional(),
	heightPx: z.number().int().positive().optional(),
	occlusalPlaneTilt: z.object({
		centerZMm: z.number(),
		slopeXMmPerMm: z.number(),
		slopeYMmPerMm: z.number(),
		isCorrected: z.boolean(),
	}).optional(),
	tiltPivotMm: z.object({ x: z.number(), y: z.number() }).optional(),
});
export type PanoArchGeometryDto = z.infer<typeof panoArchGeometrySchema>;

export const opgCrossSectionStationRefSchema = z.object({
	idx: z.number().int().min(1).max(32),
	sMm: z.number(),
	toothFdiHint: z.string().max(8).optional(),
	xMm: z.number(),
	yMm: z.number(),
	buccalX: z.number(),
	buccalY: z.number(),
});
export type OpgCrossSectionStationRef = z.infer<typeof opgCrossSectionStationRefSchema>;

export const coordinateGridSpecSchema = z.object({
	xMin: z.literal(0).default(0),
	xMax: z.literal(1000).default(1000),
	yMin: z.literal(0).default(0),
	yMax: z.literal(1000).default(1000),
	cols: z.number().int().min(4).max(20).default(10),
	rows: z.number().int().min(4).max(20).default(6),
});
export type CoordinateGridSpec = z.infer<typeof coordinateGridSpecSchema>;

export const scoutPanelBoundsMmSchema = z.object({
	minXMm: z.number(),
	maxXMm: z.number(),
	minYMm: z.number(),
	maxYMm: z.number(),
	zPlaneMm: z.number(),
});
export type ScoutPanelBoundsMm = z.infer<typeof scoutPanelBoundsMmSchema>;

export const cbctCoordRefFrameSchema = z.enum([
	"full_opg",
	"jaw_zoom_maxilla",
	"jaw_zoom_mandible",
	"axial_maxilla",
	"axial_mandible",
	"aligned_stack_strip",
	"regional_tile_right_posterior",
	"regional_tile_anterior",
	"regional_tile_left_posterior",
	"crestal_bone_axial",
]);
export type CbctCoordRefFrame = z.infer<typeof cbctCoordRefFrameSchema>;

export const opgMultimodalFrameSchema = z.object({
	viewId: opgMultimodalViewIdSchema,
	labelRu: z.string().min(1).max(120),
	jawFocus: z.enum(["both", "maxilla", "mandible"]),
	troughThicknessMm: z.number().min(2).max(30),
	centerZMm: z.number().min(-300).max(300),
	offsetMm: z.number().min(-25).max(25),
	widthPx: z.number().int().min(48).max(4096),
	heightPx: z.number().int().min(48).max(2048),
	mmPerPx: z.number().positive().max(5),
	gridSpec: coordinateGridSpecSchema,
	imageBase64: z.string().min(32),
	boundsMm: scoutPanelBoundsMmSchema.optional(),
	coordRefFrame: cbctCoordRefFrameSchema.optional(),
});
export type OpgMultimodalFrameV1 = z.infer<typeof opgMultimodalFrameSchema>;

export const cbctPass2OptionalModuleIdSchema = z.enum([
	"odontogram_draft",
	"implant_planning_draft",
	"endo_perio_review",
	"treatment_plan_draft",
]);
export type CbctPass2OptionalModuleId = z.infer<typeof cbctPass2OptionalModuleIdSchema>;

export const opgMultimodalBatchRequestSchema = z.object({
	studyId: z.string().uuid().optional(),
	patientId: z.string().uuid().optional(),
	clinicId: z.string().uuid().optional(),
	patientAgeYears: z.number().int().min(0).max(130).optional(),
	frames: z.array(opgMultimodalFrameSchema).min(4).max(6),
	jawTopologyHint: cbctJawGeometryClassSchema.default("full_both_jaws"),
	isEdentulousHint: z.boolean().default(false),
	pixelSpacingMm: z.number().positive().max(3).default(0.25),
	axialLevelsMm: z.array(z.number()).max(16).optional(),
	coronalLevelsMm: z.array(z.number()).max(16).optional(),
	crossSectionStations: z.array(opgCrossSectionStationRefSchema).max(32).optional(),
	archGeometry: panoArchGeometrySchema.optional(),
	coordRefFrame: cbctCoordRefFrameSchema.optional(),
	includePass2ModularDraft: z.boolean().optional(),
	pass2Modules: z.array(cbctPass2OptionalModuleIdSchema).max(4).optional(),
});
export type OpgMultimodalBatchRequestV1 = z.infer<typeof opgMultimodalBatchRequestSchema>;

export const normalizedArchPoint5Schema = z.object({
	index: z.number().int().min(0).max(4),
	role: z.enum([
		"right_molar",
		"right_canine",
		"incisal_midline",
		"left_canine",
		"left_molar",
	]),
	xNorm: z.number().min(0).max(1000),
	yNorm: z.number().min(0).max(1000),
	confidence: z.number().min(0).max(1).default(0.85),
});
export type NormalizedArchPoint5 = z.infer<typeof normalizedArchPoint5Schema>;

export const cbctOneShotScoutCollageRequestSchema = z.object({
	studyId: z.string().uuid().optional(),
	patientId: z.string().uuid().optional(),
	collageImageBase64: z.string().min(64),
	collageWidthPx: z.number().int().min(512).max(4096).default(2048),
	collageHeightPx: z.number().int().min(384).max(4096).default(1536),
	mmPerPxAxial: z.number().positive().max(5).default(0.25),
	mmPerPxOpg: z.number().positive().max(5).default(0.25),
	fovMm: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
	maxillaBoundsMm: scoutPanelBoundsMmSchema,
	mandibleBoundsMm: scoutPanelBoundsMmSchema,
	analyticsDraft: z.object({
		jawTopology: cbctJawGeometryClassSchema,
		isEdentulousMaxilla: z.boolean(),
		isEdentulousMandible: z.boolean(),
		archPointsMaxilla5Norm: z.array(normalizedArchPoint5Schema).length(5),
		archPointsMandible5Norm: z.array(normalizedArchPoint5Schema).length(5),
		maxillaArchMm: z.array(magneticArchControlPointSchema).length(5),
		mandibleArchMm: z.array(magneticArchControlPointSchema).length(5),
	}),
	optionalOpgBatchFrames: z.array(opgMultimodalFrameSchema).max(6).optional(),
});
export type CbctOneShotScoutCollageRequestV1 = z.infer<typeof cbctOneShotScoutCollageRequestSchema>;

export const scoutDetectedToothSchema = z.object({
	fdiCode: z.number().int().min(11).max(85),
	jaw: z.enum(["maxilla", "mandible"]),
	presenceStatus: z.enum([
		"present",
		"missing",
		"impacted",
		"implant",
		"root_remnant",
	]),
	confidence: z.number().min(0).max(1),
	xNorm: z.number().min(0).max(1000),
	yNorm: z.number().min(0).max(1000),
	viewId: opgMultimodalViewIdSchema.optional(),
	bboxNorm: bboxNormSchema.optional(),
	normalOffsetMm: z.number().min(-25).max(25).optional(),
	worldPointMm: worldPoint3DMmSchema.optional(),
	snapConfidence: panoSnapConfidenceSchema.optional(),
	findingsRu: z.array(z.string().min(1)).max(8).default([]),
	needsHighResSlicer: z.boolean().default(false),
});
export type ScoutDetectedTooth = z.infer<typeof scoutDetectedToothSchema>;

export const backgroundSlicerSliceCountSchema = z.union([
	z.literal(4),
	z.literal(6),
	z.literal(9),
	z.literal(12),
	z.literal(16),
]);
export type BackgroundSlicerSliceCount = z.infer<typeof backgroundSlicerSliceCountSchema>;

export const backgroundSlicerStepMmSchema = z.union([
	z.literal(1),
	z.literal(1.5),
	z.literal(2),
]);
export type BackgroundSlicerStepMm = z.infer<typeof backgroundSlicerStepMmSchema>;

export const backgroundSlicerTargetSchema = z.object({
	fdiCode: z.number().int().min(11).max(85),
	jaw: z.enum(["maxilla", "mandible"]),
	xNorm: z.number().min(0).max(1000),
	yNorm: z.number().min(0).max(1000),
	sliceCount: backgroundSlicerSliceCountSchema.default(9),
	stepMm: backgroundSlicerStepMmSchema.default(1.5),
	reasonRu: z.string().min(1).max(200),
});
export type BackgroundSlicerTarget = z.infer<typeof backgroundSlicerTargetSchema>;

export const draftTreatmentPlanCandidateSchema = z.object({
	fdiCode: z.number().int().min(11).max(85).nullable(),
	category: z.enum([
		"implant",
		"endo",
		"restoration",
		"extraction",
		"sinus_gbr",
		"observation",
	]),
	titleRu: z.string().min(1).max(180),
	rationaleRu: z.string().min(1).max(320),
	priority: z.enum(["high", "medium", "low"]).default("medium"),
});
export type DraftTreatmentPlanCandidate = z.infer<typeof draftTreatmentPlanCandidateSchema>;

export const analyticsGuardAuditSchema = z.object({
	acceptedMaxillaCount: z.number().int().min(0).max(5),
	rejectedMaxillaCount: z.number().int().min(0).max(5),
	acceptedMandibleCount: z.number().int().min(0).max(5),
	rejectedMandibleCount: z.number().int().min(0).max(5),
	usedAnalyticsFallback: z.boolean(),
	guardNotesRu: z.array(z.string()).default([]),
});
export type AnalyticsGuardAudit = z.infer<typeof analyticsGuardAuditSchema>;

export const cbctScoutVerificationStatusSchema = z.enum([
	"unverified_2d_vlm",
	"deterministic_analytics_draft",
	"client_hu_snapped",
]);
export type CbctScoutVerificationStatus = z.infer<typeof cbctScoutVerificationStatusSchema>;

export const cbctOneShotScoutVerdictSchema = z.object({
	jawTopologyDetected: cbctJawGeometryClassSchema,
	isEdentulousMaxilla: z.boolean(),
	isEdentulousMandible: z.boolean(),
	archPointsMaxilla5: z.array(normalizedArchPoint5Schema).length(5),
	archPointsMandible5: z.array(normalizedArchPoint5Schema).length(5),
	zCorrectionMaxillaMm: z.number().min(-12).max(12).default(0),
	zCorrectionMandibleMm: z.number().min(-12).max(12).default(0),
	teeth: z.array(scoutDetectedToothSchema).max(40).default([]),
	edentulousSegments: z.object({
		maxillaZones: z.array(z.string()).default([]),
		mandibleZones: z.array(z.string()).default([]),
		implantTargetsFdi: z.array(z.number().int().min(11).max(48)).default([]),
	}),
	backgroundSlicerTargets: z.array(backgroundSlicerTargetSchema).max(8).default([]),
	draftTreatmentPlanCandidates: z.array(draftTreatmentPlanCandidateSchema).max(16).default([]),
	uncertainQuestionsRu: z.array(z.string()).max(12).default([]),
	clinicalSummaryRu: z.string().min(1).max(1200),
	analyticsGuardAudit: analyticsGuardAuditSchema.optional(),
	verificationStatus: cbctScoutVerificationStatusSchema.optional(),
	requiresClientHuSnap: z.boolean().optional(),
	isAdvisoryOnly: z.literal(true).default(true),
	clinicalDisclaimerRu: z.string().default(DEFAULT_CBCT_SCOUT_DISCLAIMER_RU),
});
export type CbctOneShotScoutVerdictV1 = z.infer<typeof cbctOneShotScoutVerdictSchema>;

export const backgroundSlicerSliceItemSchema = z.object({
	sliceIndex: z.number().int().nonnegative(),
	distanceAlongArchMm: z.number(),
	offsetFromCenterMm: z.number(),
	nearestToothFdi: z.string().nullable(),
	widthPx: z.number().int().positive(),
	heightPx: z.number().int().positive(),
	widthMm: z.number().positive(),
	heightMm: z.number().positive(),
	buccalSideLabel: z.literal("B").default("B"),
	lingualSideLabel: z.literal("L").default("L"),
	ridgeWidthW2Mm: z.number().nullable(),
	ridgeWidthW4Mm: z.number().nullable(),
	ridgeWidthW6Mm: z.number().nullable(),
	availableHeightMm: z.number().nullable(),
	meanBoneHu: z.number().nullable(),
});
export type BackgroundSlicerSliceItem = z.infer<typeof backgroundSlicerSliceItemSchema>;

export const implantSlicerCollageRequestSchema = z.object({
	studyId: z.string().uuid().optional(),
	toothFdi: z.number().int().min(11).max(48),
	jaw: z.enum(["maxilla", "mandible"]),
	sliceCount: backgroundSlicerSliceCountSchema,
	stepMm: backgroundSlicerStepMmSchema,
	collageImageBase64: z.string().min(64),
	slices: z.array(backgroundSlicerSliceItemSchema).min(4).max(16),
});
export type ImplantSlicerCollageRequestV2 = z.infer<typeof implantSlicerCollageRequestSchema>;

export const implantSlicerProposalSchema = z.object({
	toothFdi: z.number().int().min(11).max(48),
	recommendedDiameterMm: z.number().min(2.8).max(6.5),
	recommendedLengthMm: z.number().min(6).max(16),
	buccoLingualOffsetMm: z.number().min(-4).max(4),
	buccoLingualTiltDeg: z.number().min(-35).max(35),
	estimatedBoneClass: z.enum(["D1", "D2", "D3", "D4"]),
	requiresAugmentation: z.boolean(),
	clinicalRationaleRu: z.string().min(1).max(500),
	confidence: z.number().min(0).max(1),
	isAdvisoryOnly: z.literal(true).default(true),
});
export type ImplantSlicerProposalV1 = z.infer<typeof implantSlicerProposalSchema>;

/** Converts normalized 0..1000 coordinates within a scout panel back into physical world mm. */
export function scoutNormToWorldMm(
	xNorm: number,
	yNorm: number,
	bounds: ScoutPanelBoundsMm,
): { xMm: number; yMm: number } {
	const nx = Math.max(0, Math.min(1000, xNorm)) / 1000;
	const ny = Math.max(0, Math.min(1000, yNorm)) / 1000;
	return {
		xMm: Number((bounds.minXMm + nx * (bounds.maxXMm - bounds.minXMm)).toFixed(2)),
		yMm: Number((bounds.minYMm + ny * (bounds.maxYMm - bounds.minYMm)).toFixed(2)),
	};
}

/** Converts physical world mm into normalized 0..1000 panel coordinates. */
export function worldMmToScoutNorm(
	xMm: number,
	yMm: number,
	bounds: ScoutPanelBoundsMm,
): { xNorm: number; yNorm: number } {
	const spanX = Math.max(1e-3, bounds.maxXMm - bounds.minXMm);
	const spanY = Math.max(1e-3, bounds.maxYMm - bounds.minYMm);
	return {
		xNorm: Number(Math.max(0, Math.min(1000, ((xMm - bounds.minXMm) / spanX) * 1000)).toFixed(1)),
		yNorm: Number(Math.max(0, Math.min(1000, ((yMm - bounds.minYMm) / spanY) * 1000)).toFixed(1)),
	};
}

export interface AnalyticsGuardSampleContext {
	readonly bounds: ScoutPanelBoundsMm;
	readonly boneFloorHu: number;
	/** Returns local peak HU within radiusMm around (xMm, yMm), plus the snapped coordinates of highest alveolar ridge HU. */
	readonly sampleRidgePeakNearWorldMm: (
		xMm: number,
		yMm: number,
		searchRadiusMm: number,
	) => { peakHu: number; snappedXMm: number; snappedYMm: number };
}

/**
 * Validates VLM-proposed 5 magnetic control points against actual HU voxel physics:
 * - Rejects points with confidence < 0.65 or landing in air (< boneFloorHu)
 * - Snaps accepted points up to ±3.0 mm onto the cortical/alveolar ridge crest
 * - Falls back cleanly to deterministic 0-ML analytics points on any rejected handle.
 */
export function applyAnalyticsGuardToMagneticPoints(params: {
	readonly vlmPoints: readonly NormalizedArchPoint5[];
	readonly analyticsPoints: readonly MagneticArchControlPoint[];
	readonly context: AnalyticsGuardSampleContext;
	readonly minConfidence?: number;
	readonly snapRadiusMm?: number;
}): {
	readonly pointsMm: MagneticArchControlPoint[];
	readonly acceptedCount: number;
	readonly rejectedCount: number;
	readonly notesRu: string[];
} {
	const minConf = params.minConfidence ?? 0.65;
	const snapRadiusMm = params.snapRadiusMm ?? 3.0;
	let acceptedCount = 0;
	let rejectedCount = 0;
	const notesRu: string[] = [];

	const pointsMm = params.analyticsPoints.map((basePt, idx) => {
		const cand = params.vlmPoints.find((p) => p.index === idx) ?? params.vlmPoints[idx];
		if (!cand || cand.confidence < minConf) {
			rejectedCount++;
			notesRu.push(`Опора ${basePt.label}: оставлен расчёт по плотности кости (низкая уверенность).`);
			return basePt;
		}
		const rawWorld = scoutNormToWorldMm(cand.xNorm, cand.yNorm, params.context.bounds);
		const probe = params.context.sampleRidgePeakNearWorldMm(
			rawWorld.xMm,
			rawWorld.yMm,
			snapRadiusMm,
		);
		if (probe.peakHu < params.context.boneFloorHu) {
			rejectedCount++;
			notesRu.push(`Опора ${basePt.label}: точка вне костной ткани (${Math.round(probe.peakHu)} HU) заменена на костный ориентир.`);
			return basePt;
		}
		// Ensure VLM refinement stays within anatomically plausible distance (<= 18mm) of analytics draft unless analytics itself was weak
		const baseProbe = params.context.sampleRidgePeakNearWorldMm(basePt.xMm, basePt.yMm, 2.0);
		const shiftDist = Math.hypot(probe.snappedXMm - basePt.xMm, probe.snappedYMm - basePt.yMm);
		if (baseProbe.peakHu >= params.context.boneFloorHu && shiftDist > 18.0) {
			rejectedCount++;
			notesRu.push(`Опора ${basePt.label}: чрезмерное смещение (${shiftDist.toFixed(1)} мм), сохранён локальный ориентир.`);
			return basePt;
		}
		acceptedCount++;
		return {
			...basePt,
			xMm: Number(probe.snappedXMm.toFixed(2)),
			yMm: Number(probe.snappedYMm.toFixed(2)),
		};
	});

	return {
		pointsMm,
		acceptedCount,
		rejectedCount,
		notesRu,
	};
}
