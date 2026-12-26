/**
 * packages/shared/src/aesthetic/cephCollageContracts.ts
 *
 * Cephalometric analysis & strict MINE-10 advisory-only Collage Critic contracts
 * + S-N superposition rigid transform and ruler-calibrated metric normalization.
 */

import { z } from "zod";

export const cephMethodSchema = z.enum(["steiner", "ricketts", "bjork", "mcnamara"]);
export type CephMethod = z.infer<typeof cephMethodSchema>;

export const cephStageSchema = z.enum([
	"diagnostic",
	"mid_treatment",
	"retention",
	"post_treatment",
]);
export type CephStage = z.infer<typeof cephStageSchema>;

export const cephLandmarkCoordSchema = z.object({
	xRatio: z.number().min(0).max(1),
	yRatio: z.number().min(0).max(1),
});
export type CephLandmarkCoord = z.infer<typeof cephLandmarkCoordSchema>;

export const cephAttentionRegionSchema = z.object({
	landmarkKey: z.string().trim().min(1).max(64),
	regionLabelRu: z.string().trim().min(1).max(140),
	reasonRu: z.string().trim().min(1).max(400),
});
export type CephAttentionRegion = z.infer<typeof cephAttentionRegionSchema>;

export const cephCriticAdvisorySchema = z.object({
	landmarkQualityNotes: z.array(z.string().trim().min(1).max(400)).max(24),
	attentionRegions: z.array(cephAttentionRegionSchema).max(24),
	measurementSummaryDraftRu: z.string().trim().min(1).max(1500),
	requiresDoctorVerification: z.literal(true),
	advisoryOnlyNoticeRu: z.string().trim().min(1).max(400),
});
export type CephCriticAdvisory = z.infer<typeof cephCriticAdvisorySchema>;

export interface CephSuperpositionTransform {
	readonly translateXRatio: number;
	readonly translateYRatio: number;
	readonly rotateDeg: number;
	readonly snBaselineMm: number | null;
	readonly snFollowUpMm: number | null;
	readonly scaleCorrectionFactor: number;
}

/**
 * Computes rigid 2D superposition aligning Sella (S) and the S-N cranial base line
 * between a baseline diagnostic tracing and a follow-up cephalogram.
 */
export function computeSnSuperpositionTransform(
	baselineLandmarks: Readonly<Record<string, CephLandmarkCoord>>,
	followUpLandmarks: Readonly<Record<string, CephLandmarkCoord>>,
	imageWidthPx = 1000,
	imageHeightPx = 1000,
	baselineMmPerPx?: number | null,
	followUpMmPerPx?: number | null,
): CephSuperpositionTransform {
	const baseS = baselineLandmarks.S;
	const baseN = baselineLandmarks.N;
	const nextS = followUpLandmarks.S;
	const nextN = followUpLandmarks.N;

	if (!baseS || !baseN || !nextS || !nextN) {
		return {
			translateXRatio: 0,
			translateYRatio: 0,
			rotateDeg: 0,
			snBaselineMm: null,
			snFollowUpMm: null,
			scaleCorrectionFactor: 1,
		};
	}

	const baseAngle = Math.atan2(
		(baseN.yRatio - baseS.yRatio) * imageHeightPx,
		(baseN.xRatio - baseS.xRatio) * imageWidthPx,
	);
	const nextAngle = Math.atan2(
		(nextN.yRatio - nextS.yRatio) * imageHeightPx,
		(nextN.xRatio - nextS.xRatio) * imageWidthPx,
	);
	const rawRotateDeg = Number((((baseAngle - nextAngle) * 180) / Math.PI).toFixed(2));
	const rotateDeg = rawRotateDeg === 0 ? 0 : rawRotateDeg;

	const basePx = Math.hypot(
		(baseN.xRatio - baseS.xRatio) * imageWidthPx,
		(baseN.yRatio - baseS.yRatio) * imageHeightPx,
	);
	const nextPx = Math.hypot(
		(nextN.xRatio - nextS.xRatio) * imageWidthPx,
		(nextN.yRatio - nextS.yRatio) * imageHeightPx,
	);

	const snBaselineMm =
		baselineMmPerPx && baselineMmPerPx > 0
			? Number((basePx * baselineMmPerPx).toFixed(1))
			: null;
	const snFollowUpMm =
		followUpMmPerPx && followUpMmPerPx > 0
			? Number((nextPx * followUpMmPerPx).toFixed(1))
			: null;

	const scaleCorrectionFactor =
		basePx > 1 && nextPx > 1
			? Number(Math.max(0.7, Math.min(1.4, basePx / nextPx)).toFixed(4))
			: 1;

	return {
		translateXRatio: Number((baseS.xRatio - nextS.xRatio).toFixed(5)),
		translateYRatio: Number((baseS.yRatio - nextS.yRatio).toFixed(5)),
		rotateDeg,
		snBaselineMm,
		snFollowUpMm,
		scaleCorrectionFactor,
	};
}

export const saveCephAnalysisSchema = z
	.object({
		id: z.string().uuid().optional(),
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable().optional(),
		studyId: z.string().uuid().nullable().optional(),
		method: cephMethodSchema.default("steiner"),
		stage: cephStageSchema.default("diagnostic"),
		rulerMmPerPx: z.number().positive().max(2).nullable().optional(),
		landmarksJson: z.record(z.string(), cephLandmarkCoordSchema).default({}),
		measurementsJson: z.record(z.string(), z.unknown()).default({}),
		superpositionBaselineId: z.string().uuid().nullable().optional(),
		notes: z.string().trim().max(2000).nullable().optional(),
		verifyNow: z.boolean().optional(),
	})
	.strict();
export type SaveCephAnalysisInput = z.infer<typeof saveCephAnalysisSchema>;

export const cephCollageCriticRequestSchema = z
	.object({
		analysisId: z.string().uuid().optional(),
		studyId: z.string().uuid().nullable().optional(),
		method: cephMethodSchema.default("steiner"),
		rulerMmPerPx: z.number().positive().max(2).nullable().optional(),
		collageImageBase64: z.string().min(32).max(8_000_000).optional(),
		landmarksJson: z.record(z.string(), cephLandmarkCoordSchema).default({}),
		measurementsJson: z.record(z.string(), z.unknown()).default({}),
	})
	.strict();
export type CephCollageCriticRequest = z.infer<typeof cephCollageCriticRequestSchema>;

/**
 * Strips any accidental diagnostic/prescription phrasing from model text
 * to enforce the strict MINE-10 advisory boundary.
 */
export function sanitizeCephAdvisoryNote(rawText: string): string {
	return rawText
		.replace(/(?<![\p{L}\p{N}_])(диагноз|рекомендована\s+операция|удалить\s+зубы|назначить)(?![\p{L}\p{N}_])/giu, "требует врачебной оценки")
		.trim();
}
