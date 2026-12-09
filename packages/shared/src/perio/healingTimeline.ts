/**
 * packages/shared/src/perio/healingTimeline.ts
 *
 * Longitudinal periodontal healing progress delta calculation (BOP%, PI%, pockets >= 5 mm)
 * shared between Fastify API and PerioStudio UI.
 */

import { z } from "zod";

export const perioHealingPointSchema = z.object({
	snapshotId: z.string().uuid(),
	recordedAt: z.string(),
	status: z.enum(["draft", "closed"]),
	captureMode: z.enum(["manual", "voice_stream", "mixed"]),
	bopPercent: z.number().min(0).max(100),
	plaqueIndexPercent: z.number().min(0).max(100),
	piScore: z.number().min(0).max(100).nullable(),
	meanPocketDepthMm: z.number().min(0).max(20),
	maxPocketDepthMm: z.number().int().min(0).max(20),
	pocketGte5Count: z.number().int().nonnegative(),
	recessionGte3Count: z.number().int().nonnegative(),
	mobilityCount: z.number().int().nonnegative(),
	recallRecommendedAt: z.string().nullable(),
	showcasePublished: z.boolean(),
});
export type PerioHealingPoint = z.infer<typeof perioHealingPointSchema>;

export const perioHealingDeltaSummarySchema = z.object({
	baselineDate: z.string().nullable(),
	latestDate: z.string().nullable(),
	bopDeltaPct: z.number(),
	plaqueDeltaPct: z.number(),
	pocketGte5DeltaCount: z.number().int(),
	meanPocketDeltaMm: z.number(),
	recommendedRecallAt: z.string().nullable(),
	sptIntervalMonths: z.number().int().min(1).max(12),
});
export type PerioHealingDeltaSummary = z.infer<typeof perioHealingDeltaSummarySchema>;

export interface PerioHealingTimelineResponse {
	readonly patientId: string;
	readonly points: readonly PerioHealingPoint[];
	readonly deltaSummary: PerioHealingDeltaSummary;
}

export function computePerioHealingDelta(
	points: readonly PerioHealingPoint[],
	sptIntervalMonths = 3,
): PerioHealingDeltaSummary {
	if (points.length === 0) {
		return {
			baselineDate: null,
			latestDate: null,
			bopDeltaPct: 0,
			plaqueDeltaPct: 0,
			pocketGte5DeltaCount: 0,
			meanPocketDeltaMm: 0,
			recommendedRecallAt: null,
			sptIntervalMonths,
		};
	}

	const sorted = [...points].sort(
		(a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime(),
	);
	const first = sorted[0];
	const latest = sorted[sorted.length - 1];
	if (!first || !latest) {
		return {
			baselineDate: null,
			latestDate: null,
			bopDeltaPct: 0,
			plaqueDeltaPct: 0,
			pocketGte5DeltaCount: 0,
			meanPocketDeltaMm: 0,
			recommendedRecallAt: null,
			sptIntervalMonths,
		};
	}

	const round1 = (v: number) => Math.round(v * 10) / 10;
	return {
		baselineDate: first.recordedAt,
		latestDate: latest.recordedAt,
		bopDeltaPct: round1(latest.bopPercent - first.bopPercent),
		plaqueDeltaPct: round1(latest.plaqueIndexPercent - first.plaqueIndexPercent),
		pocketGte5DeltaCount: latest.pocketGte5Count - first.pocketGte5Count,
		meanPocketDeltaMm: round1(latest.meanPocketDepthMm - first.meanPocketDepthMm),
		recommendedRecallAt: latest.recallRecommendedAt,
		sptIntervalMonths,
	};
}
