import { z } from "zod";

export const DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU =
	"Навигационная подсказка ассистента носит справочный характер. Клиническое решение и планирование лечения принимает врач.";

export const cbctCriticModalitySchema = z.enum([
	"cbct_implant",
	"cbct_endo",
	"cbct_sinus_gbr",
]);

export type CbctCriticModality = z.infer<typeof cbctCriticModalitySchema>;

export const implantCriticGhostCorrectionSchema = z
	.object({
		deltaMesioDistalMm: z.number().min(-10).max(10),
		deltaBuccoLingualMm: z.number().min(-10).max(10),
		deltaCoronoApicalMm: z.number().min(-10).max(10),
		deltaTiltDeg: z.number().min(-45).max(45),
		recommendedDiameterMm: z.number().min(2).max(8).nullable().optional(),
		recommendedLengthMm: z.number().min(4).max(18).nullable().optional(),
	})
	.strict();

export type ImplantCriticGhostCorrection = z.infer<
	typeof implantCriticGhostCorrectionSchema
>;

export const implantCriticRiskLevelSchema = z.enum([
	"safe_zone",
	"caution",
	"critical_proximity",
]);

export type ImplantCriticRiskLevel = z.infer<
	typeof implantCriticRiskLevelSchema
>;

export const implantCriticVerdictSchema = z
	.object({
		modality: cbctCriticModalitySchema,
		toothFdi: z.string().min(2).max(4),
		verdict: implantCriticRiskLevelSchema,
		minDistanceToCanalMm: z.number().min(0).max(50).nullable().optional(),
		buccalPlateThicknessMm: z.number().min(0).max(30).nullable().optional(),
		lingualPlateThicknessMm: z.number().min(0).max(30).nullable().optional(),
		sinusFloorDistanceMm: z.number().min(0).max(50).nullable().optional(),
		estimatedHuMean: z.number().min(-1500).max(4000).nullable().optional(),
		recommendedSleeveHeightMm: z.number().min(0).max(20).nullable().optional(),
		recommendedOffsetMm: z.number().min(0).max(20).nullable().optional(),
		detectedExtraCanalsCount: z.number().int().min(0).max(8).nullable().optional(),
		periapicalLesionMm: z.number().min(0).max(30).nullable().optional(),
		sinusMembraneThickeningMm: z.number().min(0).max(30).nullable().optional(),
		ghostCorrection: implantCriticGhostCorrectionSchema.nullable().optional(),
		summaryRu: z.string().min(1).max(1000),
		cautionPointsRu: z.array(z.string().min(1).max(300)).max(8),
		confidenceScore: z.number().min(0).max(1),
		isAdvisoryOnly: z.literal(true),
		clinicalDisclaimerRu: z.string().min(1).max(400),
	})
	.strict();

export type ImplantCriticVerdict = z.infer<typeof implantCriticVerdictSchema>;

export const cbctImplantCriticRequestSchema = z
	.object({
		studyId: z.string().uuid(),
		patientId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		toothFdi: z.string().min(2).max(4),
		modality: cbctCriticModalitySchema.default("cbct_implant"),
		implantDiameterMm: z.number().min(2).max(8).optional(),
		implantLengthMm: z.number().min(4).max(18).optional(),
		plannedTiltDeg: z.number().min(-45).max(45).optional(),
		measuredBoneWidthMm: z.number().min(0).max(30).optional(),
		measuredBoneHeightMm: z.number().min(0).max(50).optional(),
		measuredDistanceToCanalMm: z.number().min(0).max(50).optional(),
		measuredSinusFloorMm: z.number().min(0).max(50).optional(),
		measuredBuccalPlateMm: z.number().min(0).max(30).optional(),
		measuredLingualPlateMm: z.number().min(0).max(30).optional(),
		estimatedHuMean: z.number().min(-1500).max(4000).optional(),
		sliceCollageBase64: z.string().max(6_000_000).optional(),
		sliceMimeType: z.enum(["image/png", "image/jpeg", "image/webp"]).optional(),
		clinicalQuestion: z.string().max(400).optional(),
	})
	.strict();

export type CbctImplantCriticRequest = z.infer<
	typeof cbctImplantCriticRequestSchema
>;

export const cbctImplantCriticResponseSchema = z
	.object({
		findingId: z.string().uuid().nullable(),
		studyId: z.string().uuid(),
		privacyMode: z.enum(["disabled", "rf_only", "anonymized_cloud"]),
		degradedFallback: z.boolean(),
		degradedReasonRu: z.string().max(300).nullable(),
		verdict: implantCriticVerdictSchema,
	})
	.strict();

export type CbctImplantCriticResponse = z.infer<
	typeof cbctImplantCriticResponseSchema
>;

export const doctorDiaryToneSchema = z.enum([
	"concise_clinical",
	"detailed_academic",
	"patient_friendly",
]);

export const doctorDiaryBrevitySchema = z.enum([
	"terse",
	"standard",
	"extended",
]);

export const doctorComboTripleSchema = z
	.object({
		diagnosisCode: z.string().min(1).max(32),
		serviceCode: z.string().min(1).max(64),
		serviceTitle: z.string().min(1).max(200),
		usageCount: z.number().int().min(0),
	})
	.strict();

export const doctorPreferredTemplateSchema = z
	.object({
		title: z.string().min(1).max(120),
		category: z.string().min(1).max(64),
		snippet: z.string().min(1).max(1000),
	})
	.strict();

export const doctorClinicalStyleProfileSchema = z
	.object({
		doctorId: z.string().uuid(),
		preferredAnesthesiaCode: z.string().max(64).nullable(),
		preferredCompositeBrand: z.string().max(120).nullable(),
		preferredImplantSystem: z.string().max(120).nullable(),
		diaryTone: doctorDiaryToneSchema,
		diaryBrevity: doctorDiaryBrevitySchema,
		defaultMaterials: z.record(z.string(), z.string()),
		topComboTriples: z.array(doctorComboTripleSchema).max(20),
		preferredTemplates: z.array(doctorPreferredTemplateSchema).max(30),
		learnedSummaryText: z.string().max(2000),
		stylePromptHint: z.string().max(1200),
		sampleVisitsCount: z.number().int().min(0),
		isFrozenByDoctor: z.boolean(),
		lastRecomputedAt: z.string().nullable(),
		updatedAt: z.string(),
	})
	.strict();

export type DoctorClinicalStyleProfileDto = z.infer<
	typeof doctorClinicalStyleProfileSchema
>;

export const updateDoctorClinicalStyleProfileSchema = z
	.object({
		preferredAnesthesiaCode: z.string().max(64).nullable().optional(),
		preferredCompositeBrand: z.string().max(120).nullable().optional(),
		preferredImplantSystem: z.string().max(120).nullable().optional(),
		diaryTone: doctorDiaryToneSchema.optional(),
		diaryBrevity: doctorDiaryBrevitySchema.optional(),
		defaultMaterials: z.record(z.string(), z.string().max(120)).optional(),
		preferredTemplates: z.array(doctorPreferredTemplateSchema).max(30).optional(),
		learnedSummaryText: z.string().max(2000).optional(),
		isFrozenByDoctor: z.boolean().optional(),
	})
	.strict();

export type UpdateDoctorClinicalStyleProfileRequest = z.infer<
	typeof updateDoctorClinicalStyleProfileSchema
>;

export const radiologyAiFeedbackVerdictSchema = z.enum([
	"confirmed",
	"rejected_false_positive",
	"reclassified",
	"missed_by_ai",
]);

export const radiologyCorrectedBboxSchema = z
	.object({
		x: z.number().min(0).max(1),
		y: z.number().min(0).max(1),
		width: z.number().min(0).max(1),
		height: z.number().min(0).max(1),
	})
	.strict();

export const radiologyAiFeedbackCreateSchema = z
	.object({
		studyId: z.string().uuid(),
		findingId: z.string().uuid().nullable().optional(),
		deviceModel: z.string().min(1).max(120).optional(),
		modality: z
			.enum(["radiograph_2d", "cbct_implant", "cbct_endo", "cbct_sinus_gbr"])
			.optional(),
		fdiTooth: z.string().min(2).max(4).nullable().optional(),
		originalClass: z.string().min(1).max(120),
		originalConfidence: z.number().min(0).max(1),
		clinicianVerdict: radiologyAiFeedbackVerdictSchema,
		correctedClass: z.string().min(1).max(120).nullable().optional(),
		correctedBbox: radiologyCorrectedBboxSchema.nullable().optional(),
		clinicalNote: z.string().max(500).nullable().optional(),
	})
	.strict();

export type RadiologyAiFeedbackCreateRequest = z.infer<
	typeof radiologyAiFeedbackCreateSchema
>;

export const radiologyFeedbackCalibrationSchema = z
	.object({
		feedbackId: z.string().uuid(),
		studyId: z.string().uuid(),
		deviceModel: z.string(),
		originalClass: z.string(),
		recommendedConfidenceThreshold: z.number().min(0.25).max(0.95),
		totalFeedbackSamples: z.number().int().min(1),
		falsePositiveRate: z.number().min(0).max(1),
	})
	.strict();

export type RadiologyFeedbackCalibrationResponse = z.infer<
	typeof radiologyFeedbackCalibrationSchema
>;

export const aiUndoEntityTypeSchema = z.enum([
	"tooth_states",
	"visits",
	"treatment_items",
	"patient_invoices",
	"appointments",
	"patient_ct_plannings",
	"cbct_implant_plans",
]);

export type AiUndoEntityType = z.infer<typeof aiUndoEntityTypeSchema>;

export const aiUndoStatusSchema = z.enum([
	"applied",
	"reverted",
	"skipped_manual_override",
	"locked_by_sign",
	"locked_by_payment",
]);

export type AiUndoStatus = z.infer<typeof aiUndoStatusSchema>;

export const aiUndoModeSchema = z.enum(["batch_safe", "batch_strict"]);

export type AiUndoMode = z.infer<typeof aiUndoModeSchema>;

export const aiUndoRequestSchema = z
	.object({
		mode: aiUndoModeSchema.optional().default("batch_safe"),
		reason: z.string().max(300).optional(),
	})
	.strict();

export type AiUndoRequest = z.infer<typeof aiUndoRequestSchema>;

export const aiUndoItemOutcomeSchema = z
	.object({
		ledgerItemId: z.string().uuid(),
		entityType: aiUndoEntityTypeSchema,
		entityId: z.string(),
		status: aiUndoStatusSchema,
		messageRu: z.string(),
	})
	.strict();

export type AiUndoItemOutcome = z.infer<typeof aiUndoItemOutcomeSchema>;

export const aiUndoResponseSchema = z
	.object({
		undoBatchId: z.string().uuid(),
		mode: aiUndoModeSchema,
		revertedCount: z.number().int().min(0),
		skippedCount: z.number().int().min(0),
		items: z.array(aiUndoItemOutcomeSchema),
	})
	.strict();

export type AiUndoResponse = z.infer<typeof aiUndoResponseSchema>;

export const aiUndoLedgerItemSummarySchema = z
	.object({
		id: z.string().uuid(),
		undoBatchId: z.string().uuid(),
		toolName: z.string(),
		actionSummaryRu: z.string(),
		entityType: aiUndoEntityTypeSchema,
		entityId: z.string(),
		operationKind: z.enum(["insert", "update", "delete"]),
		status: aiUndoStatusSchema,
		createdAt: z.string(),
		revertedAt: z.string().nullable(),
	})
	.strict();

export type AiUndoLedgerItemSummary = z.infer<
	typeof aiUndoLedgerItemSummarySchema
>;

export const ambientSpeakerRoleSchema = z.enum([
	"doctor",
	"patient",
	"assistant",
]);

export const ambientEvidenceItemInputSchema = z
	.object({
		diaryField: z.string().min(1).max(80),
		targetEntityType: z.string().min(1).max(64).nullable().optional(),
		targetEntityId: z.string().min(1).max(120).nullable().optional(),
		transcriptChunkId: z.string().min(1).max(120),
		speakerRole: ambientSpeakerRoleSchema.default("doctor"),
		quoteText: z.string().min(1).max(1000),
		startMs: z.number().int().min(0),
		endMs: z.number().int().min(0),
		confidence: z.number().min(0).max(1).default(0.9),
	})
	.strict()
	.refine((v) => v.endMs >= v.startMs, {
		message: "endMs must be greater than or equal to startMs",
	});

export type AmbientEvidenceItemInput = z.infer<
	typeof ambientEvidenceItemInputSchema
>;

export const ambientEvidenceCreateBatchSchema = z
	.object({
		visitId: z.string().uuid(),
		items: z.array(ambientEvidenceItemInputSchema).min(1).max(100),
	})
	.strict();

export type AmbientEvidenceCreateBatchRequest = z.infer<
	typeof ambientEvidenceCreateBatchSchema
>;

export const ambientEvidenceItemDtoSchema = z
	.object({
		id: z.string().uuid(),
		visitId: z.string().uuid(),
		diaryField: z.string(),
		targetEntityType: z.string().nullable(),
		targetEntityId: z.string().nullable(),
		transcriptChunkId: z.string(),
		speakerRole: ambientSpeakerRoleSchema,
		quoteText: z.string(),
		startMs: z.number().int().min(0),
		endMs: z.number().int().min(0),
		confidence: z.number().min(0).max(1),
		createdAt: z.string(),
	})
	.strict();

export type AmbientEvidenceItemDto = z.infer<
	typeof ambientEvidenceItemDtoSchema
>;
