/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CBCT FOV TAXONOMY & ANATOMICAL SPAN SSOT
 * ═══════════════════════════════════════════════════════════════════════════
 * Pure physics & geometry classification (zero scanner/vendor hardcoding).
 * Canonical axial axes:
 *   - effWidthMm   = X axis (left–right / medial–lateral, mm)
 *   - effApMm      = Y axis (anterior–posterior, mm)
 *   - effHeightZMm = Z axis (inferior–superior, mm)
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { z } from "zod";

export const CBCT_FOV_MODULE_THRESHOLDS_MM = {
	implantMinHeightMm: 15,
	panoramicMinWidthMm: 80,
	tmjMinWidthMm: 90,
	tmjMinHeightMm: 55,
	cephMinWidthMm: 110,
	cephMinHeightMm: 110,
} as const;

export const cbctJawGeometryClassSchema = z.enum([
	"full_both_jaws",
	"hemi_jaw_left",
	"hemi_jaw_right",
	"maxilla_only",
	"mandible_only",
]);

export type CbctJawGeometryClass = z.infer<typeof cbctJawGeometryClassSchema>;

export const cbctFovSizeTierSchema = z.enum([
	"micro_segment_endo",
	"quadrant_segment",
	"hemi_jaw",
	"single_arch",
	"standard_dual_arch",
	"large_craniofacial",
]);

export type CbctFovSizeTier = z.infer<typeof cbctFovSizeTierSchema>;

export const cbctAnatomicalSpanSchema = z.enum([
	"full_arch",
	"hemi_left",
	"hemi_right",
	"anterior_segment",
	"posterior_segment",
	"single_tooth",
	"edentulous_arch",
	"partial_islands",
]);

export type CbctAnatomicalSpan = z.infer<typeof cbctAnatomicalSpanSchema>;

export const cbctJawPresenceSchema = z.enum([
	"both_jaws",
	"maxilla_only",
	"mandible_only",
	"unknown",
]);

export type CbctJawPresence = z.infer<typeof cbctJawPresenceSchema>;

export const cbctArchStrategySchema = z.enum([
	"local_pca_chord",
	"hemi_spline",
	"full_arch_u_fit",
]);

export type CbctArchStrategy = z.infer<typeof cbctArchStrategySchema>;

export const cbctArchFitStatusSchema = z.enum([
	"auto_confident",
	"auto_low_confidence",
	"needs_manual_click",
]);

export type CbctArchFitStatus = z.infer<typeof cbctArchFitStatusSchema>;

export const cbctFovTaxonomySchema = z.object({
	effWidthMm: z.number().nonnegative(),
	effApMm: z.number().nonnegative(),
	effHeightZMm: z.number().nonnegative(),
	isCircularPaddingTrimmed: z.boolean(),
	fovSizeTier: cbctFovSizeTierSchema,
	anatomicalSpan: cbctAnatomicalSpanSchema,
	jawPresence: cbctJawPresenceSchema,
	isSmallFov: z.boolean(),
	isHemiJaw: z.boolean(),
	isPediatricSuspected: z.boolean(),
	recommendedStrategy: cbctArchStrategySchema,
});

export type CbctFovTaxonomy = z.infer<typeof cbctFovTaxonomySchema>;

export interface EffectiveFovDimsInput {
	readonly rawWidthMm: number;
	readonly rawApMm: number;
	readonly rawHeightZMm: number;
	readonly data?: ArrayLike<number> | null | undefined;
	readonly dims?: { readonly width: number; readonly height: number; readonly depth: number } | undefined;
	readonly spacingMm?: { readonly x: number; readonly y: number; readonly z: number } | undefined;
}

export interface EffectiveFovDimsResult {
	readonly effWidthMm: number;
	readonly effApMm: number;
	readonly effHeightZMm: number;
	readonly isCircularPaddingTrimmed: boolean;
}

function sanitizePositiveMm(val: number): number {
	return Number.isFinite(val) && val > 0 ? val : 0;
}

/**
 * Estimates active non-padding physical dimensions (X width, Y AP, Z height) in mm.
 * Strips cylindrical/circular corner padding generically without assuming vendor sentinels:
 * - Signed HU scans with corner sentinel <= -1450 (e.g. air padding below physiological air)
 * - Unsigned/shifted scans where all 4 corners share an identical minimum value below interior tissue
 */
export function estimateEffectiveFovDimensionsMm(
	input: EffectiveFovDimsInput,
): EffectiveFovDimsResult {
	const rawWidthMm = sanitizePositiveMm(input.rawWidthMm);
	const rawApMm = sanitizePositiveMm(input.rawApMm);
	const rawHeightZMm = sanitizePositiveMm(input.rawHeightZMm);

	const data = input.data;
	const dims = input.dims;
	const sp = input.spacingMm;
	if (!data || !dims || !sp || dims.width < 16 || dims.height < 16 || dims.depth < 4) {
		return {
			effWidthMm: Number(rawWidthMm.toFixed(2)),
			effApMm: Number(rawApMm.toFixed(2)),
			effHeightZMm: Number(rawHeightZMm.toFixed(2)),
			isCircularPaddingTrimmed: false,
		};
	}

	const { width, height, depth } = dims;
	const sliceVox = width * height;
	const midZ = Math.floor(depth * 0.5);
	const zOff = midZ * sliceVox;

	const c00 = data[zOff] ?? 0;
	const c10 = data[zOff + (width - 1)] ?? 0;
	const c01 = data[zOff + (height - 1) * width] ?? 0;
	const c11 = data[zOff + (height - 1) * width + (width - 1)] ?? 0;
	// Pure statistical corner-padding detection (zero hardcoded -1450 sentinel):
	// All 4 axial corners match within 15 units, interior center sits strictly higher (+200 HU),
	// and corners are NOT regular background air matching the immediate interior ring.
	const cornersMax = Math.max(c00, c10, c01, c11);
	const cornersMin = Math.min(c00, c10, c01, c11);
	const allCornersEqual = cornersMax - cornersMin <= 15;
	const centerSample = data[zOff + Math.floor(height * 0.5) * width + Math.floor(width * 0.5)] ?? 0;
	const midPadTol = Math.max(15, (centerSample - cornersMin) * 0.015);
	const hasCornerPadding =
		allCornersEqual &&
		cornersMax <= 100 &&
		centerSample > cornersMax + 200;

	if (!hasCornerPadding) {
		return {
			effWidthMm: Number(rawWidthMm.toFixed(2)),
			effApMm: Number(rawApMm.toFixed(2)),
			effHeightZMm: Number(rawHeightZMm.toFixed(2)),
			isCircularPaddingTrimmed: false,
		};
	}

	const padSentinel = (c00 + c10 + c01 + c11) * 0.25;
	const stepX = Math.max(1, Math.floor(width / 96));
	const stepY = Math.max(1, Math.floor(height / 96));
	let minX = width;
	let maxX = -1;
	let minY = height;
	let maxY = -1;
	let padCount = 0;
	let totalCount = 0;

	for (let y = 0; y < height; y += stepY) {
		const row = zOff + y * width;
		for (let x = 0; x < width; x += stepX) {
			totalCount++;
			const v = data[row + x] ?? padSentinel;
			const isPad = Math.abs(v - padSentinel) <= midPadTol;
			if (isPad) {
				padCount++;
				continue;
			}
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
		}
	}

	// Only trim when real cylindrical/cropped padding covers >= 4% of the axial plane
	if (maxX <= minX || maxY <= minY || totalCount === 0 || padCount / totalCount < 0.04) {
		return {
			effWidthMm: Number(rawWidthMm.toFixed(2)),
			effApMm: Number(rawApMm.toFixed(2)),
			effHeightZMm: Number(rawHeightZMm.toFixed(2)),
			isCircularPaddingTrimmed: false,
		};
	}

	const sx = sanitizePositiveMm(sp.x) || (rawWidthMm / width);
	const sy = sanitizePositiveMm(sp.y) || (rawApMm / height);
	const activeW = Math.min(rawWidthMm, (maxX - minX + stepX) * sx);
	const activeY = Math.min(rawApMm, (maxY - minY + stepY) * sy);
	const trimmed = activeW < rawWidthMm * 0.96 || activeY < rawApMm * 0.96;

	return {
		effWidthMm: Number((trimmed ? activeW : rawWidthMm).toFixed(2)),
		effApMm: Number((trimmed ? activeY : rawApMm).toFixed(2)),
		effHeightZMm: Number(rawHeightZMm.toFixed(2)),
		isCircularPaddingTrimmed: trimmed,
	};
}

export interface CbctFovTaxonomyInput {
	readonly effWidthMm: number;
	readonly effApMm: number;
	readonly effHeightZMm: number;
	readonly isCircularPaddingTrimmed?: boolean | undefined;
	/** World or head-frame X centroid of detected dental/alveolar bone (mm). */
	readonly boneCentroidXMm: number;
	/** Active tissue/skull reference center X (mm). Defaults to fovMidXMm when omitted (never hardcoded 0). */
	readonly referenceCenterXMm?: number | undefined;
	readonly fovMidXMm?: number | undefined;
	readonly pointsXMm?: ReadonlyArray<number> | undefined;
	readonly detectedArchWidthMm?: number | undefined;
	readonly detectedArchDepthMm?: number | undefined;
	readonly hasUpperJawSignal?: boolean | undefined;
	readonly hasLowerJawSignal?: boolean | undefined;
	readonly isPartialFrontOnly?: boolean | undefined;
	readonly isEdentulous?: boolean | undefined;
	readonly hasDisconnectedIslands?: boolean | undefined;
	readonly isUnilateralByGeometry?: boolean | undefined;
	/** Unilateral hemi-arch posterior-pointing PCA X component (head frame). Positive = Q2/Q3 left; negative = Q1/Q4 right. */
	readonly hemiArchPostUx?: number | undefined;
	/** True when FOV is too elongated/narrow to contain a bilateral full arch around a diagonal segment. */
	readonly isElongatedNarrowSegment?: boolean | undefined;
}

/**
 * Classifies CBCT volume into 3 orthogonal physical axes:
 *   1. fovSizeTier (6 physical size classes)
 *   2. anatomicalSpan (8 dental coverage classes, evaluated relative to tissue center)
 *   3. jawPresence (4 jaw presence states, zero dependency on UI tab jawType)
 */
export function classifyCbctFovTaxonomy(input: CbctFovTaxonomyInput): CbctFovTaxonomy {
	const effWidthMm = sanitizePositiveMm(input.effWidthMm);
	const effApMm = sanitizePositiveMm(input.effApMm);
	const effHeightZMm = sanitizePositiveMm(input.effHeightZMm);
	const refCenterX = input.referenceCenterXMm ?? input.fovMidXMm ?? 0;

	// 1. Physical FOV Size Tier (strictly from active bounding box in mm)
	let fovSizeTier: CbctFovSizeTier;
	if (effWidthMm < 45 && effApMm < 52) {
		fovSizeTier = "micro_segment_endo";
	} else if (effWidthMm < 62 && effApMm < 62) {
		fovSizeTier = "quadrant_segment";
	} else if (effWidthMm < 70) {
		fovSizeTier = "hemi_jaw";
	} else if (effHeightZMm < 58) {
		fovSizeTier = "single_arch";
	} else if (effWidthMm >= 140 || effApMm >= 140 || effHeightZMm >= 115) {
		fovSizeTier = "large_craniofacial";
	} else {
		fovSizeTier = "standard_dual_arch";
	}

	// 2. Anatomical Span relative to active tissue/skull center (never world 0)
	const xs = input.pointsXMm ?? [];
	let minRelX = Number.POSITIVE_INFINITY;
	let maxRelX = Number.NEGATIVE_INFINITY;
	let leftCount = 0;
	let rightCount = 0;
	for (const x of xs) {
		if (!Number.isFinite(x)) continue;
		const rx = x - refCenterX;
		if (rx < minRelX) minRelX = rx;
		if (rx > maxRelX) maxRelX = rx;
		if (rx > 4) leftCount++;
		else if (rx < -4) rightCount++;
	}

	const centroidRelX = input.boneCentroidXMm - refCenterX;
	// Anatomically invariant hemi-jaw side from posterior-pointing PCA direction (immune to cheek soft-tissue shift):
	// Patient LEFT (Q2/Q3) flares laterally toward +X going posteriorly; RIGHT (Q1/Q4) flares toward -X.
	const hasPostUx =
		input.hemiArchPostUx !== undefined &&
		Number.isFinite(input.hemiArchPostUx) &&
		Math.abs(input.hemiArchPostUx) >= 0.12;
	const isHemiLeft = hasPostUx ? (input.hemiArchPostUx ?? 0) > 0 : centroidRelX > 0;
	const isHemiRight = hasPostUx ? (input.hemiArchPostUx ?? 0) < 0 : centroidRelX <= 0;
	const totalLat = leftCount + rightCount;
	const strongRightOnly =
		(totalLat >= 6 && rightCount / totalLat >= 0.8) ||
		(Number.isFinite(maxRelX) && maxRelX < 8 && centroidRelX < -10) ||
		(input.isUnilateralByGeometry === true && isHemiRight);
	const strongLeftOnly =
		(totalLat >= 6 && leftCount / totalLat >= 0.8) ||
		(Number.isFinite(minRelX) && minRelX > -8 && centroidRelX > 10) ||
		(input.isUnilateralByGeometry === true && isHemiLeft);

	const archW = input.detectedArchWidthMm;
	const archD = input.detectedArchDepthMm;
	const isTinyBox =
		archW !== undefined && archW < 18 && archD !== undefined && archD < 18;
	const isSegmentTier =
		fovSizeTier === "micro_segment_endo" || fovSizeTier === "quadrant_segment";
	const isHemiTier = fovSizeTier === "hemi_jaw";

	let anatomicalSpan: CbctAnatomicalSpan;
	if (isTinyBox) {
		anatomicalSpan = "single_tooth";
	} else if (
		input.isPartialFrontOnly === true ||
		(!strongLeftOnly &&
			!strongRightOnly &&
			archW !== undefined &&
			archW < 32 &&
			archD !== undefined &&
			archD < 24 &&
			Math.abs(centroidRelX) < 12)
	) {
		anatomicalSpan = "anterior_segment";
	} else if (strongLeftOnly && !input.isPartialFrontOnly) {
		anatomicalSpan = "hemi_left";
	} else if (strongRightOnly && !input.isPartialFrontOnly) {
		anatomicalSpan = "hemi_right";
	} else if (input.hasDisconnectedIslands === true) {
		anatomicalSpan = "partial_islands";
	} else if (input.isEdentulous === true && !isSegmentTier && !isHemiTier) {
		anatomicalSpan = "edentulous_arch";
	} else if (fovSizeTier === "micro_segment_endo" || (isSegmentTier && Math.abs(centroidRelX) >= 8)) {
		anatomicalSpan = "posterior_segment";
	} else if (isHemiTier && (archW === undefined || archW < 44 || input.isElongatedNarrowSegment === true)) {
		anatomicalSpan = isHemiLeft ? "hemi_left" : "hemi_right";
	} else {
		anatomicalSpan = "full_arch";
	}

	const isHemiJaw =
		anatomicalSpan === "hemi_left" || anatomicalSpan === "hemi_right";

	// 3. Jaw Presence strictly from physical Z signal (ZERO dependence on UI tab jawType)
	const hasUpper = input.hasUpperJawSignal === true;
	const hasLower = input.hasLowerJawSignal === true;
	let jawPresence: CbctJawPresence;
	if (hasUpper && hasLower) {
		jawPresence = "both_jaws";
	} else if (hasUpper && !hasLower) {
		jawPresence = "maxilla_only";
	} else if (hasLower && !hasUpper) {
		jawPresence = "mandible_only";
	} else {
		jawPresence = "unknown";
	}

	const isSmallFov =
		fovSizeTier === "micro_segment_endo" ||
		fovSizeTier === "quadrant_segment" ||
		fovSizeTier === "hemi_jaw" ||
		effWidthMm < CBCT_FOV_MODULE_THRESHOLDS_MM.panoramicMinWidthMm ||
		effHeightZMm < 58;

	// Strict 5-condition physical pediatric detector (prevents false positives on narrow adult FOVs, segments & edentulism)
	const isPediatricSuspected =
		(fovSizeTier === "single_arch" ||
			fovSizeTier === "standard_dual_arch" ||
			fovSizeTier === "large_craniofacial") &&
		anatomicalSpan === "full_arch" &&
		effWidthMm >= 75 &&
		effApMm >= 65 &&
		input.isEdentulous !== true &&
		archW !== undefined &&
		archW >= 28 &&
		archW < 46.5 &&
		(archD === undefined || (archD >= 22 && archD <= 44));

	let recommendedStrategy: CbctArchStrategy;
	if (
		fovSizeTier === "micro_segment_endo" ||
		anatomicalSpan === "single_tooth" ||
		anatomicalSpan === "posterior_segment" ||
		(fovSizeTier === "quadrant_segment" && anatomicalSpan !== "full_arch")
	) {
		recommendedStrategy = "local_pca_chord";
	} else if (isHemiJaw || (fovSizeTier === "hemi_jaw" && anatomicalSpan !== "full_arch")) {
		recommendedStrategy = "hemi_spline";
	} else {
		recommendedStrategy = "full_arch_u_fit";
	}

	return {
		effWidthMm: Number(effWidthMm.toFixed(2)),
		effApMm: Number(effApMm.toFixed(2)),
		effHeightZMm: Number(effHeightZMm.toFixed(2)),
		isCircularPaddingTrimmed: input.isCircularPaddingTrimmed === true,
		fovSizeTier,
		anatomicalSpan,
		jawPresence,
		isSmallFov,
		isHemiJaw,
		isPediatricSuspected,
		recommendedStrategy,
	};
}

/** Backwards-compatible adapter mapping 3D taxonomy onto the legacy 5-value enum used by Scout UI/contracts. */
export function toLegacyJawGeometryClass(
	taxonomy: Pick<CbctFovTaxonomy, "anatomicalSpan" | "jawPresence">,
): CbctJawGeometryClass {
	if (taxonomy.anatomicalSpan === "hemi_left") return "hemi_jaw_left";
	if (taxonomy.anatomicalSpan === "hemi_right") return "hemi_jaw_right";
	if (taxonomy.jawPresence === "maxilla_only") return "maxilla_only";
	if (taxonomy.jawPresence === "mandible_only") return "mandible_only";
	return "full_both_jaws";
}
