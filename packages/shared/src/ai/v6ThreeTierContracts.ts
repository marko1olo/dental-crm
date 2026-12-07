import { z } from "zod";
import { basisPointsFromPercent, percentageOfKopecks, splitKopecks, sumKopecks } from "../money.js";

/**
 * Порог социального налогового вычета по коду 01 (обычное лечение) на 1 год (150 000 ₽ в копейках).
 * Дорогостоящее лечение (код 02, Постановление Правительства № 458) не ограничено лимитом.
 */
export const NDFL_CODE_01_ANNUAL_LIMIT_KOPECKS = 15_000_000;

export const threeTierIdSchema = z.enum(["economy", "optimum", "premium"]);
export type ThreeTierId = z.infer<typeof threeTierIdSchema>;

export const threeTierSynthesizeRequestSchema = z
	.object({
		patientId: z.string().uuid(),
		studyId: z.string().uuid().optional(),
		doctorId: z.string().uuid().optional(),
		voiceSummary: z.string().trim().min(1).max(8_000),
		selectedTeeth: z.array(z.number().int().min(11).max(85)).max(32).optional(),
		installmentMonths: z.number().int().min(1).max(36).optional(),
		includeAiCommentary: z.boolean().optional(),
	})
	.strict();
export type ThreeTierSynthesizeRequest = z.infer<typeof threeTierSynthesizeRequestSchema>;

export const threeTierStageItemSchema = z
	.object({
		serviceCatalogItemId: z.string().uuid(),
		serviceCode: z.string().min(1).max(64),
		title: z.string().min(1).max(240),
		specialty: z.string().min(1).max(64).nullable(),
		toothNumber: z.number().int().min(11).max(85).nullable(),
		surfaces: z.array(z.enum(["M", "O", "D", "B", "L", "I"])).max(5),
		quantity: z.number().int().min(1).max(64),
		unitPriceKopecks: z.number().int().nonnegative(),
		totalKopecks: z.number().int().nonnegative(),
		durationMinutes: z.number().int().nonnegative(),
		taxDeductible: z.boolean(),
		taxDeductionCode: z.enum(["01", "02"]),
		isDecree458Expensive: z.boolean(),
		sourceVisionFindingId: z.string().uuid().nullable(),
		clinicalReasonRu: z.string().min(1).max(400),
	})
	.strict();
export type ThreeTierStageItem = z.infer<typeof threeTierStageItemSchema>;

export const threeTierStageSchema = z
	.object({
		stageOrder: z.number().int().min(1).max(20),
		titleRu: z.string().min(1).max(160),
		specialtyRu: z.string().min(1).max(80),
		visitEstimate: z.number().int().min(1).max(50),
		estimatedDays: z.number().int().nonnegative(),
		subtotalKopecks: z.number().int().nonnegative(),
		items: z.array(threeTierStageItemSchema),
	})
	.strict();
export type ThreeTierStage = z.infer<typeof threeTierStageSchema>;

export const unmatchedClinicalRecommendationSchema = z
	.object({
		toothNumber: z.number().int().min(11).max(85).nullable(),
		intentKey: z.string().min(1).max(80),
		recommendationRu: z.string().min(1).max(240),
		reasonRu: z.string().min(1).max(240),
	})
	.strict();
export type UnmatchedClinicalRecommendation = z.infer<
	typeof unmatchedClinicalRecommendationSchema
>;

export const treatmentPlanTierVariantSchema = z
	.object({
		tierId: threeTierIdSchema,
		labelRu: z.enum(["Эконом", "★ Оптимум", "Премиум"]),
		isRecommended: z.boolean(),
		materialFocusRu: z.string().min(1).max(200),
		warrantyMonths: z.number().int().nonnegative().max(240),
		visitCount: z.number().int().nonnegative().max(100),
		totalDurationDays: z.number().int().nonnegative().max(730),
		totalKopecks: z.number().int().nonnegative(),
		monthlyInstallmentKopecks: z.number().int().nonnegative(),
		installmentMonths: z.number().int().min(1).max(36),
		taxDeductionCode01BaseKopecks: z.number().int().nonnegative(),
		taxDeductionCode02BaseKopecks: z.number().int().nonnegative(),
		ndfl13DeductionKopecks: z.number().int().nonnegative(),
		netAfterNdflKopecks: z.number().int().nonnegative(),
		stages: z.array(threeTierStageSchema),
		highlightedTeeth: z.array(z.number().int().min(11).max(85)),
		referencedVisionFindingIds: z.array(z.string().uuid()),
	})
	.strict();
export type TreatmentPlanTierVariant = z.infer<typeof treatmentPlanTierVariantSchema>;

export const threeTierVisionReferenceSchema = z
	.object({
		findingId: z.string().uuid(),
		toothNumber: z.number().int().min(11).max(85).nullable(),
		findingType: z.string().min(1).max(80),
		findingLabelRu: z.string().min(1).max(160),
		confidence: z.number().min(0).max(1),
		severity: z.enum(["low", "medium", "high"]),
	})
	.strict();
export type ThreeTierVisionReference = z.infer<typeof threeTierVisionReferenceSchema>;

export const synthesize3TierPlanResponseSchema = z
	.object({
		ok: z.literal(true),
		patientId: z.string().uuid(),
		studyId: z.string().uuid().nullable(),
		synthesizedAtIso: z.string().min(10).max(64),
		privacyMode: z.enum(["STRICT_152FZ_LOCAL", "ANONYMIZED_PROXY", "BYOK_DIRECT"]),
		doctorStyleApplied: z.boolean(),
		styleNoteRu: z.string().max(200).nullable(),
		extractedTeeth: z.array(z.number().int().min(11).max(85)),
		visionReferences: z.array(threeTierVisionReferenceSchema),
		tiers: z.tuple([
			treatmentPlanTierVariantSchema,
			treatmentPlanTierVariantSchema,
			treatmentPlanTierVariantSchema,
		]),
		unmatchedRecommendations: z.array(unmatchedClinicalRecommendationSchema),
	})
	.strict();
export type Synthesize3TierPlanResponse = z.infer<typeof synthesize3TierPlanResponseSchema>;

export const imagingQualityStatusSchema = z.enum(["good", "warn", "retake_recommended"]);
export type ImagingQualityStatus = z.infer<typeof imagingQualityStatusSchema>;

export const imagingConfidenceActionTierSchema = z.enum([
	"auto_silent",
	"soft_clarify",
	"no_markup",
]);
export type ImagingConfidenceActionTier = z.infer<typeof imagingConfidenceActionTierSchema>;

export const imagingQualityGateResultSchema = z
	.object({
		passed: z.boolean(),
		qualityStatus: imagingQualityStatusSchema,
		confidenceTier: imagingConfidenceActionTierSchema,
		sharpnessLaplacianVar: z.number().nonnegative(),
		darkClipRatio: z.number().min(0).max(1),
		brightClipRatio: z.number().min(0).max(1),
		apexCropped: z.boolean(),
		isMirroredThroughMirror: z.boolean(),
		widthPx: z.number().int().nonnegative(),
		heightPx: z.number().int().nonnegative(),
		reasons: z.array(
			z.enum([
				"LOW_SHARPNESS",
				"UNDEREXPOSED",
				"OVEREXPOSED",
				"APEX_CROPPED",
				"IMAGE_TOO_SMALL",
				"MIRRORED_VIEW",
			]),
		),
		/** 0px визуального шума для 99% нормы: null при qualityStatus === "good" */
		badgeTextRu: z.string().max(240).nullable(),
		recommendationRu: z.string().max(320).nullable(),
	})
	.strict();
export type ImagingQualityGateResult = z.infer<typeof imagingQualityGateResultSchema>;

export const pixelPiiRedactionResultSchema = z
	.object({
		redacted: z.boolean(),
		topStripHeightPx: z.number().int().nonnegative(),
		bottomStripHeightPx: z.number().int().nonnegative(),
		metadataStripped: z.boolean(),
		residualHeaderSignal: z.boolean(),
	})
	.strict();
export type PixelPiiRedactionResult = z.infer<typeof pixelPiiRedactionResultSchema>;

/**
 * Детерминированный расчёт налогового вычета 13% НДФЛ строго в целых копейках:
 * - Код 01 (обычное лечение): база ограничена лимитом 150 000 ₽ в год (15 000 000 коп.)
 * - Код 02 (дорогостоящее лечение, Пост. № 458): без ограничения суммы.
 */
export function computeDeterministicNdfl13Kopecks(
	items: ReadonlyArray<{
		readonly totalKopecks: number;
		readonly taxDeductible: boolean;
		readonly taxDeductionCode: "01" | "02";
		readonly isDecree458Expensive: boolean;
	}>,
): {
	readonly totalKopecks: number;
	readonly taxDeductionCode01BaseKopecks: number;
	readonly taxDeductionCode02BaseKopecks: number;
	readonly ndfl13DeductionKopecks: number;
	readonly netAfterNdflKopecks: number;
} {
	const totalKopecks = sumKopecks(items.map((item) => item.totalKopecks));

	const code01Raw = sumKopecks(
		items
			.filter(
				(item) =>
					item.taxDeductible &&
					!item.isDecree458Expensive &&
					item.taxDeductionCode === "01",
			)
			.map((item) => item.totalKopecks),
	);
	const taxDeductionCode01BaseKopecks = Math.min(
		code01Raw,
		NDFL_CODE_01_ANNUAL_LIMIT_KOPECKS,
	);

	const taxDeductionCode02BaseKopecks = sumKopecks(
		items
			.filter(
				(item) =>
					item.taxDeductible &&
					(item.isDecree458Expensive || item.taxDeductionCode === "02"),
			)
			.map((item) => item.totalKopecks),
	);

	const deductionCode01 = percentageOfKopecks(
		taxDeductionCode01BaseKopecks,
		basisPointsFromPercent(13),
	);
	const deductionCode02 = percentageOfKopecks(
		taxDeductionCode02BaseKopecks,
		basisPointsFromPercent(13),
	);
	const ndfl13DeductionKopecks = Math.min(
		totalKopecks,
		sumKopecks([deductionCode01, deductionCode02]),
	);
	const netAfterNdflKopecks = Math.max(0, totalKopecks - ndfl13DeductionKopecks);

	return {
		totalKopecks,
		taxDeductionCode01BaseKopecks,
		taxDeductionCode02BaseKopecks,
		ndfl13DeductionKopecks,
		netAfterNdflKopecks,
	};
}

/**
 * Детерминированный расчёт ежемесячного платежа рассрочки в целых копейках (без float).
 */
export function computeMonthlyInstallmentKopecks(
	totalKopecks: number,
	months: number,
): number {
	if (totalKopecks <= 0 || months <= 0) {
		return 0;
	}
	const shares = splitKopecks(totalKopecks, months);
	return shares[0] ?? 0;
}
