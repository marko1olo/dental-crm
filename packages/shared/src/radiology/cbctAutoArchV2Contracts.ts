/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CBCT AUTO-ARCH V2 — 0-ML GEOMETRY, CALIBRATION & TILTED OCCLUSAL CONTRACTS
 * ═══════════════════════════════════════════════════════════════════════════
 * Pure deterministic volumetric calibration, jaw geometry classification,
 * tilted occlusal plane weighted RANSAC/PCA alignment, focal trough T_opt
 * estimation, and 5-point magnetic arch manipulation math.
 * Zero DOM/WebGL/ML dependencies, strict TypeScript (no any/!).
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { z } from "zod";
import { vec3Schema, type Vec3 } from "./cbctArchDetectSliceEngine.js";

export const cbctJawGeometryClassSchema = z.enum([
	"full_both_jaws",
	"hemi_jaw_left",
	"hemi_jaw_right",
	"maxilla_only",
	"mandible_only",
]);

export type CbctJawGeometryClass = z.infer<typeof cbctJawGeometryClassSchema>;

export const cbctHuCalibrationResultSchema = z.object({
	airPeakHu: z.number(),
	softTissuePeakHu: z.number(),
	cancellousBoneThresholdHu: z.number(),
	corticalBoneThresholdHu: z.number(),
	enamelThresholdHu: z.number(),
	metalArtifactThresholdHu: z.number(),
	isShiftedRawScale: z.boolean(),
	shiftOffsetHu: z.number(),
	confidence: z.number().min(0).max(1),
});

export type CbctHuCalibrationResult = z.infer<typeof cbctHuCalibrationResultSchema>;

export const cbctOcclusalPlaneTiltSchema = z.object({
	centerZMm: z.number(),
	slopeXMmPerMm: z.number(),
	slopeYMmPerMm: z.number(),
	pitchDeg: z.number(),
	rollDeg: z.number(),
	normal3D: vec3Schema,
	inliersCount: z.number().int().nonnegative(),
	confidence: z.number().min(0).max(1),
	isCorrected: z.boolean(),
});

export type CbctOcclusalPlaneTilt = z.infer<typeof cbctOcclusalPlaneTiltSchema>;

export const magneticArchRoleSchema = z.enum([
	"right_molar",
	"right_canine",
	"incisal_midline",
	"left_canine",
	"left_molar",
]);

export type MagneticArchRole = z.infer<typeof magneticArchRoleSchema>;

export const magneticArchControlPointSchema = z.object({
	index: z.number().int().min(0).max(4),
	role: magneticArchRoleSchema,
	label: z.string(),
	xMm: z.number(),
	yMm: z.number(),
});

export type MagneticArchControlPoint = z.infer<typeof magneticArchControlPointSchema>;

const BIN_MIN_HU = -1500;
const BIN_MAX_HU = 4500;
const BIN_STEP_HU = 50;
const BIN_COUNT = Math.floor((BIN_MAX_HU - BIN_MIN_HU) / BIN_STEP_HU) + 1;

function clamp(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

/**
 * Calibrates voxel intensity peaks directly from the volume histogram.
 * Handles standard calibrated HU (-1000 air, +40 soft, >350 trabecular, >700 cortical,
 * >1700 enamel, >2800 metal) as well as uncalibrated unsigned 12/16-bit CBCT scales
 * where air hovers near 0 instead of -1000.
 */
export function calibrateCbctVolumeHistogram(
	sampledHuValues: ArrayLike<number>,
): CbctHuCalibrationResult {
	const count = sampledHuValues.length;
	if (count === 0) {
		return {
			airPeakHu: -1000,
			softTissuePeakHu: 40,
			cancellousBoneThresholdHu: 320,
			corticalBoneThresholdHu: 650,
			enamelThresholdHu: 1650,
			metalArtifactThresholdHu: 2800,
			isShiftedRawScale: false,
			shiftOffsetHu: 0,
			confidence: 0,
		};
	}

	const bins = new Int32Array(BIN_COUNT);
	let validCount = 0;
	let inFovCount = 0;
	let minVal = Number.POSITIVE_INFINITY;
	let minInFovVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;
	let above2800Count = 0;

	for (let i = 0; i < count; i++) {
		const raw = sampledHuValues[i];
		if (raw === undefined || !Number.isFinite(raw)) continue;
		validCount++;
		if (raw < minVal) minVal = raw;
		if (raw > maxVal) maxVal = raw;
		// Circular CBCT FOV padding often sits at -2047..-1500; track non-padding inside-FOV count separately
		if (raw > -1450) {
			inFovCount++;
			if (raw < minInFovVal) minInFovVal = raw;
		}
		if (raw > 2800) above2800Count++;
		const binIdx = clamp(Math.floor((raw - BIN_MIN_HU) / BIN_STEP_HU), 0, BIN_COUNT - 1);
		bins[binIdx] = (bins[binIdx] ?? 0) + 1;
	}
	const effectiveCount = Math.max(1, inFovCount > validCount * 0.15 ? inFovCount : validCount);

	if (validCount === 0) {
		return {
			airPeakHu: -1000,
			softTissuePeakHu: 40,
			cancellousBoneThresholdHu: 320,
			corticalBoneThresholdHu: 650,
			enamelThresholdHu: 1650,
			metalArtifactThresholdHu: 2800,
			isShiftedRawScale: false,
			shiftOffsetHu: 0,
			confidence: 0,
		};
	}

	// Smooth bins with [1, 2, 1] kernel to avoid single-bin noise spikes
	const smooth = new Float64Array(BIN_COUNT);
	for (let i = 0; i < BIN_COUNT; i++) {
		const left = bins[Math.max(0, i - 1)] ?? 0;
		const mid = bins[i] ?? 0;
		const right = bins[Math.min(BIN_COUNT - 1, i + 1)] ?? 0;
		smooth[i] = (left + 2 * mid + right) / 4;
	}

	// Air peak: strongest peak in [-1300 .. 350]
	const airSearchStart = clamp(Math.floor((-1300 - BIN_MIN_HU) / BIN_STEP_HU), 0, BIN_COUNT - 1);
	const airSearchEnd = clamp(Math.floor((350 - BIN_MIN_HU) / BIN_STEP_HU), 0, BIN_COUNT - 1);
	let airBin = airSearchStart;
	let airPeakCount = -1;
	for (let b = airSearchStart; b <= airSearchEnd; b++) {
		const val = smooth[b] ?? 0;
		if (val > airPeakCount) {
			airPeakCount = val;
			airBin = b;
		}
	}
	const airPeakRaw = BIN_MIN_HU + (airBin + 0.5) * BIN_STEP_HU;

	// Soft-tissue peak: strongest peak around airPeakRaw + [350..1350] (handles both +1040 std and +400..+550 raw CBCT offsets)
	const softMinRaw = airPeakRaw + 350;
	const softMaxRaw = airPeakRaw + 1350;
	const softStart = clamp(Math.floor((softMinRaw - BIN_MIN_HU) / BIN_STEP_HU), 0, BIN_COUNT - 1);
	const softEnd = clamp(Math.floor((softMaxRaw - BIN_MIN_HU) / BIN_STEP_HU), 0, BIN_COUNT - 1);
	let softBin = softStart;
	let softCount = -1;
	for (let b = softStart; b <= softEnd; b++) {
		const val = smooth[b] ?? 0;
		if (val > softCount) {
			softCount = val;
			softBin = b;
		}
	}
	const softWindowCount =
		(bins[Math.max(0, softBin - 1)] ?? 0) +
		(bins[softBin] ?? 0) +
		(bins[Math.min(BIN_COUNT - 1, softBin + 1)] ?? 0);
	const softTissuePeakRaw =
		softCount > 0 ? BIN_MIN_HU + (softBin + 0.5) * BIN_STEP_HU : airPeakRaw + 1040;

	// Detect shifted/uncalibrated CBCT scale even when circular FOV padding sits at -1720..-2047:
	// If inside-FOV air sits near -350..+350 AND soft-tissue sits above +350 (typical raw unsigned offset),
	// normalize soft-tissue peak onto anatomical +40 HU.
	const isShiftedRawScale =
		(minVal >= -150 && airPeakRaw > -350) ||
		(minInFovVal >= -450 && airPeakRaw > -350) ||
		(airPeakRaw > -350 &&
			softWindowCount > effectiveCount * 0.004 &&
			softTissuePeakRaw > 300 &&
			softTissuePeakRaw <= 1450 &&
			softTissuePeakRaw - airPeakRaw >= 350);

	const shiftOffsetHu = isShiftedRawScale
		? softWindowCount > effectiveCount * 0.004
			? Math.round(40 - softTissuePeakRaw)
			: Math.round(-1000 - airPeakRaw)
		: 0;
	const softNormalized = softTissuePeakRaw + shiftOffsetHu;

	// If > 8% of in-FOV voxels exceed 2800 HU (e.g. stretched 14-bit raw CT gain), stretch upper thresholds adaptively
	const highHuFraction = above2800Count / effectiveCount;
	const gainScale = highHuFraction > 0.08 && maxVal > 6000 ? clamp(1.0 + highHuFraction * 2.5, 1.0, 2.2) : 1.0;

	// Adaptive thresholds anchored on calibrated soft tissue (+40 HU nominal)
	const softAnchor = clamp(softNormalized, -80, 180);
	const cancellousBoneThresholdHu = Math.round(softAnchor + 260 * gainScale);
	const corticalBoneThresholdHu = Math.round(softAnchor + 610 * gainScale);
	const enamelThresholdHu = Math.round(softAnchor + 1560 * gainScale);
	const metalArtifactThresholdHu = Math.max(2800, Math.round(softAnchor + 2760 * gainScale));

	const boneAndTeethFraction = (() => {
		let dense = 0;
		for (let i = 0; i < count; i++) {
			const raw = sampledHuValues[i];
			if (raw !== undefined && Number.isFinite(raw) && raw + shiftOffsetHu >= cancellousBoneThresholdHu) {
				dense++;
			}
		}
		return dense / validCount;
	})();

	const confidence = clamp(
		(airPeakCount > validCount * 0.02 ? 0.5 : 0.25) +
			(softCount > validCount * 0.01 ? 0.3 : 0.1) +
			(boneAndTeethFraction > 0.005 ? 0.2 : 0.05),
		0.1,
		1.0,
	);

	return {
		airPeakHu: Math.round(airPeakRaw + shiftOffsetHu),
		softTissuePeakHu: Math.round(softNormalized),
		cancellousBoneThresholdHu,
		corticalBoneThresholdHu,
		enamelThresholdHu,
		metalArtifactThresholdHu,
		isShiftedRawScale,
		shiftOffsetHu: Math.round(shiftOffsetHu),
		confidence: Number(confidence.toFixed(3)),
	};
}

export interface OcclusalSamplePoint {
	xMm: number;
	yMm: number;
	zMm: number;
	weight: number;
}

function solvePlane3x3(
	sxx: number,
	sxy: number,
	sx: number,
	syy: number,
	sy: number,
	sw: number,
	sxz: number,
	syz: number,
	sz: number,
): { ax: number; ay: number; z0: number } | null {
	// Solve [sxx sxy sx; sxy syy sy; sx sy sw] * [ax, ay, z0]^T = [sxz, syz, sz]^T
	const a00 = sxx;
	const a01 = sxy;
	const a02 = sx;
	const a10 = sxy;
	const a11 = syy;
	const a12 = sy;
	const a20 = sx;
	const a21 = sy;
	const a22 = sw;

	const det =
		a00 * (a11 * a22 - a12 * a21) -
		a01 * (a10 * a22 - a12 * a20) +
		a02 * (a10 * a21 - a11 * a20);

	if (Math.abs(det) < 1e-6) return null;

	const detAx =
		sxz * (a11 * a22 - a12 * a21) -
		a01 * (syz * a22 - a12 * sz) +
		a02 * (syz * a21 - a11 * sz);
	const detAy =
		a00 * (syz * a22 - a12 * sz) -
		sxz * (a10 * a22 - a12 * a20) +
		a02 * (a10 * sz - syz * a20);
	const detZ0 =
		a00 * (a11 * sz - syz * a21) -
		a01 * (a10 * sz - syz * a20) +
		sxz * (a10 * a21 - a11 * a20);

	return {
		ax: detAx / det,
		ay: detAy / det,
		z0: detZ0 / det,
	};
}

/**
 * Estimates a tilted occlusal plane z(x, y) = centerZMm + slopeX * x + slopeY * y
 * using deterministic weighted RANSAC + IRLS plane fit, clamped to ±20° Pitch / ±15° Roll.
 */
export function estimateTiltedOcclusalPlane(
	points: ReadonlyArray<OcclusalSamplePoint>,
	fallbackZMm = 0,
	maxPitchDeg = 20,
	maxRollDeg = 15,
): CbctOcclusalPlaneTilt {
	const valid = points.filter(
		(p) => Number.isFinite(p.xMm) && Number.isFinite(p.yMm) && Number.isFinite(p.zMm) && p.weight > 0,
	);

	if (valid.length < 3) {
		let wSum = 0;
		let zSum = 0;
		for (const p of valid) {
			wSum += p.weight;
			zSum += p.zMm * p.weight;
		}
		const centerZMm = wSum > 0 ? zSum / wSum : fallbackZMm;
		return {
			centerZMm,
			slopeXMmPerMm: 0,
			slopeYMmPerMm: 0,
			pitchDeg: 0,
			rollDeg: 0,
			normal3D: [0, 0, 1],
			inliersCount: valid.length,
			confidence: valid.length > 0 ? 0.35 : 0,
			isCorrected: false,
		};
	}

	const maxRollSlope = Math.tan((maxRollDeg * Math.PI) / 180);
	const maxPitchSlope = Math.tan((maxPitchDeg * Math.PI) / 180);

	// Step 1: Deterministic triplet RANSAC over top-weight subset (<= 48 points)
	const sorted = [...valid].sort((a, b) => b.weight - a.weight).slice(0, 48);
	let bestScore = -1;
	let bestPlane = { ax: 0, ay: 0, z0: fallbackZMm };

	const n = sorted.length;
	const stride = Math.max(1, Math.floor(n / 12));
	for (let i = 0; i < n; i += stride) {
		for (let j = i + stride; j < n; j += stride) {
			for (let k = j + stride; k < n; k += stride) {
				const p1 = sorted[i];
				const p2 = sorted[j];
				const p3 = sorted[k];
				if (!p1 || !p2 || !p3) continue;

				const ux = p2.xMm - p1.xMm;
				const uy = p2.yMm - p1.yMm;
				const uz = p2.zMm - p1.zMm;
				const vx = p3.xMm - p1.xMm;
				const vy = p3.yMm - p1.yMm;
				const vz = p3.zMm - p1.zMm;

				const nx = uy * vz - uz * vy;
				const ny = uz * vx - ux * vz;
				const nz = ux * vy - uy * vx;
				if (Math.abs(nz) < 1e-4) continue;

				const ax = clamp(-nx / nz, -maxRollSlope, maxRollSlope);
				const ay = clamp(-ny / nz, -maxPitchSlope, maxPitchSlope);
				const z0 = p1.zMm - ax * p1.xMm - ay * p1.yMm;

				let score = 0;
				for (const pt of valid) {
					const err = Math.abs(pt.zMm - (z0 + ax * pt.xMm + ay * pt.yMm));
					if (err <= 4.5) {
						score += pt.weight * (1 - err / 5.5);
					}
				}
				if (score > bestScore) {
					bestScore = score;
					bestPlane = { ax, ay, z0 };
				}
			}
		}
	}

	// Step 2: Weighted IRLS refinement (3 iterations)
	let cur = { ...bestPlane };
	let inliersCount = 0;
	for (let iter = 0; iter < 3; iter++) {
		let sxx = 0;
		let sxy = 0;
		let sx = 0;
		let syy = 0;
		let sy = 0;
		let sw = 0;
		let sxz = 0;
		let syz = 0;
		let sz = 0;
		inliersCount = 0;

		for (const pt of valid) {
			const pred = cur.z0 + cur.ax * pt.xMm + cur.ay * pt.yMm;
			const resid = Math.abs(pt.zMm - pred);
			if (resid <= 6.0) inliersCount++;
			const huber = resid <= 3.0 ? 1.0 : 3.0 / resid;
			const w = pt.weight * huber;
			sxx += w * pt.xMm * pt.xMm;
			sxy += w * pt.xMm * pt.yMm;
			sx += w * pt.xMm;
			syy += w * pt.yMm * pt.yMm;
			sy += w * pt.yMm;
			sw += w;
			sxz += w * pt.xMm * pt.zMm;
			syz += w * pt.yMm * pt.zMm;
			sz += w * pt.zMm;
		}

		const solved = solvePlane3x3(sxx, sxy, sx, syy, sy, sw, sxz, syz, sz);
		if (!solved) break;
		cur = {
			ax: clamp(solved.ax, -maxRollSlope, maxRollSlope),
			ay: clamp(solved.ay, -maxPitchSlope, maxPitchSlope),
			z0: solved.z0,
		};
	}

	const rollDeg = (Math.atan(cur.ax) * 180) / Math.PI;
	const pitchDeg = (Math.atan(cur.ay) * 180) / Math.PI;
	const nx = -cur.ax;
	const ny = -cur.ay;
	const nz = 1.0;
	const nLen = Math.hypot(nx, ny, nz) || 1;
	const normal3D: Vec3 = [
		Number((nx / nLen).toFixed(5)),
		Number((ny / nLen).toFixed(5)),
		Number((nz / nLen).toFixed(5)),
	];

	const inlierRatio = valid.length > 0 ? inliersCount / valid.length : 0;
	const isCorrected = Math.abs(pitchDeg) > 0.35 || Math.abs(rollDeg) > 0.35;

	return {
		centerZMm: Number(cur.z0.toFixed(3)),
		slopeXMmPerMm: Number(cur.ax.toFixed(5)),
		slopeYMmPerMm: Number(cur.ay.toFixed(5)),
		pitchDeg: Number(pitchDeg.toFixed(2)),
		rollDeg: Number(rollDeg.toFixed(2)),
		normal3D,
		inliersCount,
		confidence: Number(clamp(0.25 + 0.75 * inlierRatio, 0, 1).toFixed(3)),
		isCorrected,
	};
}

export function evaluatePointZOnTiltedPlane(
	plane: CbctOcclusalPlaneTilt,
	xMm: number,
	yMm: number,
): number {
	return plane.centerZMm + plane.slopeXMmPerMm * xMm + plane.slopeYMmPerMm * yMm;
}

export interface JawGeometryClassificationInput {
	fovWidthMm: number;
	fovHeightMm: number;
	fovDepthMm: number;
	centroidXMm: number;
	pointsXMm?: ReadonlyArray<number>;
	zPeaksCount?: number;
	requestedJawType?: "mandible" | "maxilla" | "auto";
	hasUpperJawSignal?: boolean;
	hasLowerJawSignal?: boolean;
	detectedArchWidthMm?: number;
}

export interface JawGeometryClassificationOutput {
	jawClass: CbctJawGeometryClass;
	isSmallFov: boolean;
	isHemiJaw: boolean;
	isPediatricSuspected: boolean;
}

/**
 * Classifies CBCT scan into the 5 canonical anatomical geometries + small-FOV / pediatric flags.
 */
export function classifyCbctJawGeometry(
	input: JawGeometryClassificationInput,
): JawGeometryClassificationOutput {
	const isSmallFov = input.fovWidthMm <= 85 || input.fovHeightMm <= 85 || input.fovDepthMm <= 65;

	// Check unilateral X spread
	const xs = input.pointsXMm ?? [];
	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let leftCount = 0;
	let rightCount = 0;
	for (const x of xs) {
		if (!Number.isFinite(x)) continue;
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (x > 4) leftCount++;
		else if (x < -4) rightCount++;
	}

	const totalLat = leftCount + rightCount;
	const strongRightOnly =
		(totalLat >= 6 && rightCount / totalLat >= 0.8) ||
		(Number.isFinite(maxX) && maxX < 8 && input.centroidXMm < -10);
	const strongLeftOnly =
		(totalLat >= 6 && leftCount / totalLat >= 0.8) ||
		(Number.isFinite(minX) && minX > -8 && input.centroidXMm > 10);

	const isHemiJaw = strongRightOnly || strongLeftOnly;
	const isPediatricSuspected =
		(input.detectedArchWidthMm !== undefined &&
			input.detectedArchWidthMm > 20 &&
			input.detectedArchWidthMm < 48 &&
			!isHemiJaw) ||
		(input.fovWidthMm >= 80 && input.fovDepthMm >= 60 && (input.detectedArchWidthMm ?? 60) < 47);

	if (strongLeftOnly) {
		return { jawClass: "hemi_jaw_left", isSmallFov, isHemiJaw: true, isPediatricSuspected };
	}
	if (strongRightOnly) {
		return { jawClass: "hemi_jaw_right", isSmallFov, isHemiJaw: true, isPediatricSuspected };
	}

	if (
		(input.hasUpperJawSignal === true && input.hasLowerJawSignal === false) ||
		(input.zPeaksCount === 1 && input.requestedJawType === "maxilla")
	) {
		return { jawClass: "maxilla_only", isSmallFov, isHemiJaw: false, isPediatricSuspected };
	}

	if (
		(input.hasLowerJawSignal === true && input.hasUpperJawSignal === false) ||
		(input.zPeaksCount === 1 && input.requestedJawType === "mandible")
	) {
		return { jawClass: "mandible_only", isSmallFov, isHemiJaw: false, isPediatricSuspected };
	}

	return {
		jawClass: "full_both_jaws",
		isSmallFov,
		isHemiJaw: false,
		isPediatricSuspected,
	};
}

/**
 * Computes optimal panoramic focal trough thickness T_opt (mm) based on ridge/root spread.
 */
export function computeOptimalTroughThicknessMm(params: {
	ridgeWidthMm?: number;
	focalRadiusSpreadMm?: number;
	isEdentulous?: boolean;
	isPediatric?: boolean;
}): number {
	const base = params.isPediatric ? 10 : params.isEdentulous ? 14 : 12;
	const widthBonus = params.ridgeWidthMm !== undefined ? clamp((params.ridgeWidthMm - 8) * 0.65, 0, 8) : 0;
	const spreadBonus =
		params.focalRadiusSpreadMm !== undefined ? clamp(params.focalRadiusSpreadMm * 1.1, 0, 7) : 0;
	return Number(clamp(base + widthBonus + spreadBonus, 9, 26).toFixed(1));
}

const MAGNETIC_POINT_DEFS: ReadonlyArray<{
	index: number;
	anchorIdx: number;
	role: MagneticArchRole;
	label: string;
}> = [
	{ index: 0, anchorIdx: 0, role: "right_molar", label: "Моляр П (17/47)" },
	{ index: 1, anchorIdx: 4, role: "right_canine", label: "Клык П (13/43)" },
	{ index: 2, anchorIdx: 7, role: "incisal_midline", label: "Центр резцов" },
	{ index: 3, anchorIdx: 11, role: "left_canine", label: "Клык Л (23/33)" },
	{ index: 4, anchorIdx: 15, role: "left_molar", label: "Моляр Л (27/37)" },
];

/**
 * Collapses a 16-anchor dental arch down to 5 magnetic ergonomic control handles
 * so doctors never fight 16 micro-dots at the chairside.
 */
export function collapseToMagneticControlPoints(
	anchors: ReadonlyArray<{ xMm: number; yMm: number }>,
): MagneticArchControlPoint[] {
	if (anchors.length === 0) return [];
	const lastIdx = anchors.length - 1;
	return MAGNETIC_POINT_DEFS.map((def) => {
		if (def.role === "incisal_midline" && anchors.length >= 9) {
			const a = anchors[Math.min(7, lastIdx)];
			const b = anchors[Math.min(8, lastIdx)];
			if (a && b) {
				return {
					index: def.index,
					role: def.role,
					label: def.label,
					xMm: Number(((a.xMm + b.xMm) * 0.5).toFixed(2)),
					yMm: Number(((a.yMm + b.yMm) * 0.5).toFixed(2)),
				};
			}
		}
		const ratio = def.anchorIdx / 15;
		const srcIdx = clamp(Math.round(ratio * lastIdx), 0, lastIdx);
		const pt = anchors[srcIdx] ?? anchors[0];
		return {
			index: def.index,
			role: def.role,
			label: def.label,
			xMm: Number((pt?.xMm ?? 0).toFixed(2)),
			yMm: Number((pt?.yMm ?? 0).toFixed(2)),
		};
	});
}

function catmullRomScalar(p0: number, p1: number, p2: number, p3: number, t: number): number {
	const t2 = t * t;
	const t3 = t2 * t;
	return (
		0.5 *
		(2 * p1 +
			(-p0 + p2) * t +
			(2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
			(-p0 + 3 * p1 - 3 * p2 + p3) * t3)
	);
}

/**
 * Expands 5 magnetic control points smoothly back into 16 uniformly spaced arch coordinates.
 */
export function expandMagneticControlPointsTo16(
	points5: ReadonlyArray<{ xMm: number; yMm: number }>,
): Array<{ xMm: number; yMm: number }> {
	const firstPt = points5[0];
	if (!firstPt) return [];
	if (points5.length === 1) {
		return Array.from({ length: 16 }, () => ({ xMm: firstPt.xMm, yMm: firstPt.yMm }));
	}
	const count = points5.length;
	const result: Array<{ xMm: number; yMm: number }> = [];
	const segments = count - 1;
	for (let i = 0; i < 16; i++) {
		const u = (i / 15) * segments;
		const segIdx = Math.min(segments - 1, Math.floor(u));
		const t = u - segIdx;
		const p0 = points5[Math.max(0, segIdx - 1)] ?? firstPt;
		const p1 = points5[segIdx] ?? firstPt;
		const p2 = points5[Math.min(count - 1, segIdx + 1)] ?? p1;
		const p3 = points5[Math.min(count - 1, segIdx + 2)] ?? p2;
		result.push({
			xMm: Number(catmullRomScalar(p0.xMm, p1.xMm, p2.xMm, p3.xMm, t).toFixed(3)),
			yMm: Number(catmullRomScalar(p0.yMm, p1.yMm, p2.yMm, p3.yMm, t).toFixed(3)),
		});
	}
	return result;
}
