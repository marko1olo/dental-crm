/**
 * DENTE CRM — CBCT Head Midline & 3-Axis Orientation Aligner
 * (Oraxis align.pyd parity: iterative yaw <-> roll 3D bone symmetry + occlusal-plane pitch
 *  via existing SSOT `estimateVolumeOcclusalPlaneTilt`.)
 *
 * Pure zero-DOM math, memory-safe for 4 GB RAM hosts (bounded projection grid + <= 16k 3D samples).
 * Strict TypeScript: fully typed, no blind casts, no silent catches.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	calibrateVolumeFromCbct,
	type CbctHuCalibrationResult,
} from "../cbctAutoArchTypes";
import { estimateVolumeOcclusalPlaneTilt } from "../autoArch/occlusalZPlaneDetector";
import {
	alignCbctHeadMidline3D,
	computeFrankfurtPlaneFrame,
	type FrankfurtLandmarks,
	type FrankfurtPlaneResult,
	type HeadAlign3DOptions,
	type HeadAlign3DResult,
	type HeadAlign3DSuccess,
	type HeadFrameBasis,
} from "./align/cbctHeadAlign3dFrankfurt";

export {
	alignCbctHeadMidline3D,
	computeFrankfurtPlaneFrame,
	type FrankfurtLandmarks,
	type FrankfurtPlaneResult,
	type HeadAlign3DOptions,
	type HeadAlign3DResult,
	type HeadAlign3DSuccess,
	type HeadFrameBasis,
};

export type HeadMidlineErrorCode =
	| "INVALID_VOLUME"
	| "INSUFFICIENT_BONE_FOR_MIDLINE";

export type HeadMidlinePitchSource = "occlusal_plane" | "none";

export interface HeadMidlineAlignFailure {
	readonly ok: false;
	readonly code: HeadMidlineErrorCode;
	readonly reasonRu: string;
}

export interface HeadMidlineAlignSuccess {
	readonly ok: true;
	/** World X coordinate (mm) of the estimated midsagittal symmetry plane at centerYMm. */
	readonly midlineXMm: number;
	/** Weighted bone centroid Y coordinate (mm). */
	readonly centerYMm: number;
	/** Axial head rotation around Z axis (deg). Positive means arch front rotated toward +X. */
	readonly yawDeg: number;
	/** Coronal tilt around Y axis (deg) estimated robustly from yaw-aligned left/right bone Z values. */
	readonly rollDeg: number;
	/** Sagittal pitch tilt around X axis (deg) from occlusal plane estimator in head-aligned frame. */
	readonly pitchDeg?: number | undefined;
	/** Source of pitchDeg estimate ("occlusal_plane" when reliable, "none" otherwise). */
	readonly pitchSource?: HeadMidlinePitchSource | undefined;
	/** Bilateral mirror-symmetry correlation score in [0..1]. */
	readonly symmetryScore: number;
	/** Bone fraction inside projection used for alignment. */
	readonly boneCoverageRatio: number;
	/** Horizontal physical span of bone cloud (mm). */
	readonly boneSpanXMm: number;
	/** True when yaw, roll (and measured pitch) are within <= 1.5 deg. */
	readonly isNearZeroTilt: boolean;
	/** Alignment engine used ("projection" default or "binary3d"). */
	readonly method?: "projection" | "binary3d" | undefined;
	/** Orthonormalized Frankfurt Horizontal (FH) frame when PoL/PoR/OrL/OrR were supplied. */
	readonly frankfurtFrame?: FrankfurtPlaneResult | undefined;
	/** Angle in degrees between previous up vector and aligned up vector. */
	readonly turnDeg?: number | undefined;
	readonly summaryRu: string;
}

export type HeadMidlineAlignResult =
	| HeadMidlineAlignSuccess
	| HeadMidlineAlignFailure;

export interface HeadMidlineAlignOptions {
	readonly volume: CbctVoxelVolume | null | undefined;
	/** Alignment algorithm: existing "projection" (default) or Oraxis 3D binary dilation ("binary3d"). */
	readonly mode?: "projection" | "binary3d" | undefined;
	/** Optional Frankfurt plane bilateral landmarks (PoL/PoR, OrL/OrR). */
	readonly frankfurtLandmarks?: FrankfurtLandmarks | undefined;
	/** Maximum coarse-grid resolution per axial axis (4 GB RAM guard). Default: 100. */
	readonly maxGridSize?: number | undefined;
	/** Search range for axial yaw angle (±deg). Default: 20. */
	readonly maxYawDeg?: number | undefined;
	/** Search half-range for midsagittal X shift (±mm) around bone bbox center. Default: 14. */
	readonly maxShiftMm?: number | undefined;
	/** Minimum horizontal bone span (mm) required to declare bilateral symmetry. Default: 42. */
	readonly minBoneSpanXMm?: number | undefined;
	/** Minimum FOV width (mm) required unless bone span cleanly covers both sides. Default: 62. */
	readonly minFovWidthMm?: number | undefined;
	/** Skip expensive sagittal pitch estimation when caller already computed occlusalPlaneTilt. */
	readonly skipPitch?: boolean | undefined;
	readonly calibration?: CbctHuCalibrationResult | undefined;
}

const DEFAULT_MAX_GRID_SIZE = 100;
const DEFAULT_MAX_Z_STEPS = 36;
const DEFAULT_MAX_YAW_DEG = 20;
const DEFAULT_MAX_SHIFT_MM = 14;
const DEFAULT_MIN_BONE_SPAN_X_MM = 42;
const DEFAULT_MIN_FOV_WIDTH_MM = 62;
const MIN_FOV_DEPTH_FOR_PITCH_MM = 20;
const MIN_PITCH_INLIERS = 12;
const MIN_PITCH_CONFIDENCE = 0.45;
const MAX_3D_SAMPLES = 16384;
const INSUFFICIENT_BONE_RU = "Мало кости на КТ, чтобы найти среднюю линию.";

interface MirrorSearchResult {
	readonly yawDeg: number;
	readonly shiftCells: number;
	readonly score: number;
}

interface RobustRollResult {
	readonly rollDeg: number;
	readonly zCenterMm: number;
	readonly valid: boolean;
}

interface CompactBoneCloud {
	readonly xs: Float32Array;
	readonly ys: Float32Array;
	readonly zs: Float32Array;
	readonly ws: Float32Array;
	readonly count: number;
}

function roundVal(v: number, digits = 2): number {
	const scale = 10 ** digits;
	const r = Math.round(v * scale) / scale;
	return Object.is(r, -0) ? 0 : r;
}

function clamp(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function resolveCalibration(
	volume: CbctVoxelVolume,
	override?: CbctHuCalibrationResult,
): CbctHuCalibrationResult {
	if (override) return override;
	if (volume.isCalibrated === true || volume.minHU <= -600) {
		return {
			airPeakHu: -1000,
			softTissuePeakHu: 40,
			cancellousBoneThresholdHu: 320,
			corticalBoneThresholdHu: 650,
			enamelThresholdHu: 1650,
			metalArtifactThresholdHu: 2800,
			isShiftedRawScale: false,
			shiftOffsetHu: 0,
			confidence: 1,
		};
	}
	return calibrateVolumeFromCbct(volume);
}

/** Bilinearly samples a 2D Float32Array grid; returns 0 outside bounds. */
function sampleGridBilinear(
	grid: Float32Array,
	gw: number,
	gh: number,
	x: number,
	y: number,
): number {
	if (x < 0 || x > gw - 1 || y < 0 || y > gh - 1) return 0;
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	const x1 = Math.min(gw - 1, x0 + 1);
	const y1 = Math.min(gh - 1, y0 + 1);
	const fx = x - x0;
	const fy = y - y0;
	const v00 = grid[y0 * gw + x0] ?? 0;
	const v10 = grid[y0 * gw + x1] ?? 0;
	const v01 = grid[y1 * gw + x0] ?? 0;
	const v11 = grid[y1 * gw + x1] ?? 0;
	const top = v00 + fx * (v10 - v00);
	const bot = v01 + fx * (v11 - v01);
	return top + fy * (bot - top);
}

/** Mild 3x3 cross smoothing suppresses isolated voxel noise (binary_opening parity). */
function smoothProjectionGrid(
	src: Float32Array,
	dst: Float32Array,
	gw: number,
	gh: number,
): void {
	dst.fill(0);
	for (let gy = 1; gy < gh - 1; gy++) {
		const row = gy * gw;
		for (let gx = 1; gx < gw - 1; gx++) {
			const idx = row + gx;
			const sum =
				(src[idx] ?? 0) * 4 +
				(src[idx - 1] ?? 0) +
				(src[idx + 1] ?? 0) +
				(src[idx - gw] ?? 0) +
				(src[idx + gw] ?? 0);
			dst[idx] = sum * 0.125;
		}
	}
}

/** Computes weighted median of values in [0..count) using sorted indices. */
function weightedMedian(values: Float32Array, weights: Float32Array, count: number): number {
	if (count <= 0) return 0;
	const order = new Int32Array(count);
	let totalW = 0;
	for (let i = 0; i < count; i++) {
		order[i] = i;
		totalW += weights[i] ?? 0;
	}
	if (totalW <= 0) return 0;
	order.sort((a, b) => (values[a] ?? 0) - (values[b] ?? 0));
	const halfW = totalW * 0.5;
	let acc = 0;
	for (let i = 0; i < count; i++) {
		const idx = order[i] ?? 0;
		acc += weights[idx] ?? 0;
		if (acc >= halfW) return values[idx] ?? 0;
	}
	const lastIdx = order[count - 1] ?? 0;
	return values[lastIdx] ?? 0;
}

/**
 * Robustly estimates coronal rollDeg (rotation around Y axis) in the yaw-aligned frame.
 * Uses left/right weighted medians as initial seed followed by Huber-IRLS linear fit z(u) = z0 + k*u,
 * so a single metallic crown or unilateral dense root cannot skew the tilt.
 */
function estimateRobustRollFromCloud(
	cloud: CompactBoneCloud,
	midXMm: number,
	centerYMm: number,
	yawRad: number,
): RobustRollResult {
	const { xs, ys, zs, ws, count } = cloud;
	if (count < 16) {
		return { rollDeg: 0, zCenterMm: 0, valid: false };
	}

	const cosY = Math.cos(yawRad);
	const sinY = Math.sin(yawRad);
	const us = new Float32Array(count);
	const leftZ = new Float32Array(count);
	const leftW = new Float32Array(count);
	const rightZ = new Float32Array(count);
	const rightW = new Float32Array(count);
	let nLeft = 0;
	let nRight = 0;
	let leftUSum = 0;
	let leftWSum = 0;
	let rightUSum = 0;
	let rightWSum = 0;

	for (let i = 0; i < count; i++) {
		const dx = (xs[i] ?? 0) - midXMm;
		const dy = (ys[i] ?? 0) - centerYMm;
		const u = dx * cosY + dy * sinY;
		const z = zs[i] ?? 0;
		const w = ws[i] ?? 0;
		us[i] = u;
		if (w <= 0) continue;
		if (u < -4.0) {
			leftZ[nLeft] = z;
			leftW[nLeft] = w;
			nLeft++;
			leftUSum += u * w;
			leftWSum += w;
		} else if (u > 4.0) {
			rightZ[nRight] = z;
			rightW[nRight] = w;
			nRight++;
			rightUSum += u * w;
			rightWSum += w;
		}
	}

	if (nLeft < 4 || nRight < 4 || leftWSum <= 0.5 || rightWSum <= 0.5) {
		const fallbackZ = weightedMedian(zs, ws, count);
		return { rollDeg: 0, zCenterMm: fallbackZ, valid: false };
	}

	const medLeftZ = weightedMedian(leftZ, leftW, nLeft);
	const medRightZ = weightedMedian(rightZ, rightW, nRight);
	const meanLeftU = leftUSum / leftWSum;
	const meanRightU = rightUSum / rightWSum;
	const spanLR = meanRightU - meanLeftU;
	if (!(spanLR > 10.0)) {
		const fallbackZ = 0.5 * (medLeftZ + medRightZ);
		return { rollDeg: 0, zCenterMm: fallbackZ, valid: false };
	}

	const maxSlope = Math.tan((20 * Math.PI) / 180);
	let slope = clamp((medRightZ - medLeftZ) / spanLR, -maxSlope, maxSlope);
	let z0 = 0.5 * (medLeftZ + medRightZ) - slope * 0.5 * (meanLeftU + meanRightU);

	// 4 Huber-IRLS iterations refine slope against unilateral outliers
	for (let iter = 0; iter < 4; iter++) {
		let sw = 0;
		let su = 0;
		let sz = 0;
		let suu = 0;
		let suz = 0;
		for (let i = 0; i < count; i++) {
			const u = us[i] ?? 0;
			if (Math.abs(u) < 4.0) continue;
			const z = zs[i] ?? 0;
			const baseW = ws[i] ?? 0;
			if (baseW <= 0) continue;
			const resid = Math.abs(z - (z0 + slope * u));
			const huber = resid <= 4.5 ? 1.0 : 4.5 / resid;
			const w = baseW * huber;
			sw += w;
			su += w * u;
			sz += w * z;
			suu += w * u * u;
			suz += w * u * z;
		}
		const denom = sw * suu - su * su;
		if (!(Math.abs(denom) > 1e-6)) break;
		const nextSlope = (sw * suz - su * sz) / denom;
		const nextZ0 = (sz - nextSlope * su) / sw;
		if (!Number.isFinite(nextSlope) || !Number.isFinite(nextZ0)) break;
		slope = clamp(nextSlope, -maxSlope, maxSlope);
		z0 = nextZ0;
	}

	const rollDeg = clamp((Math.atan(slope) * 180) / Math.PI, -20, 20);
	return { rollDeg, zCenterMm: z0, valid: true };
}

/**
 * Reprojects compact 3D bone points onto a 2D axial grid after compensating coronal rollDeg
 * in the yaw-aligned frame, preventing L/R arch smear when the head is tilted sideways.
 */
function reprojectCloudWithRollCompensation(
	cloud: CompactBoneCloud,
	dstProj: Float32Array,
	gw: number,
	gh: number,
	ox: number,
	oy: number,
	cellSpacingX: number,
	cellSpacingY: number,
	midXMm: number,
	centerYMm: number,
	zCenterMm: number,
	yawRad: number,
	rollRad: number,
): void {
	dstProj.fill(0);
	const { xs, ys, zs, ws, count } = cloud;
	const cosY = Math.cos(yawRad);
	const sinY = Math.sin(yawRad);
	const cosR = Math.cos(rollRad);
	const sinR = Math.sin(rollRad);

	for (let i = 0; i < count; i++) {
		const dx = (xs[i] ?? 0) - midXMm;
		const dy = (ys[i] ?? 0) - centerYMm;
		const dz = (zs[i] ?? 0) - zCenterMm;
		// World offset -> yaw-aligned (u0, v) -> inverse roll around v axis -> back to world (x, y)
		const u0 = dx * cosY + dy * sinY;
		const v = -dx * sinY + dy * cosY;
		const uCorr = u0 * cosR + dz * sinR;
		const wxCorr = midXMm + (uCorr * cosY - v * sinY);
		const wyCorr = centerYMm + (uCorr * sinY + v * cosY);

		const gx = Math.round((wxCorr - ox) / cellSpacingX);
		const gy = Math.round((wyCorr - oy) / cellSpacingY);
		if (gx < 0 || gx >= gw || gy < 0 || gy >= gh) continue;
		const idx = gy * gw + gx;
		const next = (dstProj[idx] ?? 0) + (ws[i] ?? 0) * 0.45;
		dstProj[idx] = next > 1.0 ? 1.0 : next;
	}
}

/** Searches symmetry plane (yawDeg, xShiftCells) maximizing bilateral mirror-overlap cosine score. */
function searchMirrorSymmetry(
	smooth: Float32Array,
	gw: number,
	gh: number,
	anchorX: number,
	cy: number,
	cellSpacingX: number,
	cellSpacingY: number,
	boneSpanXMm: number,
	boneSpanYMm: number,
	yawMin: number,
	yawMax: number,
	yawCoarseStep: number,
	shiftMinCells: number,
	shiftMaxCells: number,
	shiftCoarseStepCells: number,
	coarseStride: number,
): MirrorSearchResult {
	const halfWidthCells = Math.floor(Math.min(gw, Math.ceil((boneSpanXMm * 0.65) / cellSpacingX)));
	const halfHeightCells = Math.floor(Math.min(gh, Math.ceil((boneSpanYMm * 0.65) / cellSpacingY)));

	const evaluateMirror = (yawRad: number, shiftCells: number, stride: number): number => {
		const cosA = Math.cos(yawRad);
		const sinA = Math.sin(yawRad);
		const midX = anchorX + shiftCells;
		let dot = 0;
		let normA = 0;
		let normB = 0;

		for (let v = -halfHeightCells; v <= halfHeightCells; v += stride) {
			const wyPos = v * cellSpacingY;
			const negWySin = -wyPos * sinA;
			const wyCos = wyPos * cosA;
			for (let u = 1; u <= halfWidthCells; u += stride) {
				const wxPos = u * cellSpacingX;
				const wxCos = wxPos * cosA;
				const wxSin = wxPos * sinA;
				const gxPos = midX + (wxCos + negWySin) / cellSpacingX;
				const gyPos = cy + (wxSin + wyCos) / cellSpacingY;
				const gxNeg = midX + (-wxCos + negWySin) / cellSpacingX;
				const gyNeg = cy + (-wxSin + wyCos) / cellSpacingY;

				const a = sampleGridBilinear(smooth, gw, gh, gxPos, gyPos);
				const b = sampleGridBilinear(smooth, gw, gh, gxNeg, gyNeg);
				if (a <= 0.01 && b <= 0.01) continue;
				dot += a * b;
				normA += a * a;
				normB += b * b;
			}
		}

		const denom = Math.sqrt(normA * normB);
		return denom > 1e-6 ? dot / denom : 0;
	};

	let bestYawDeg = clamp(0, yawMin, yawMax);
	let bestShiftCells = clamp(0, shiftMinCells, shiftMaxCells);
	let bestScore = -1;

	// Coarse pass over widened range
	for (let yaw = yawMin; yaw <= yawMax + 1e-6; yaw += yawCoarseStep) {
		const rad = (yaw * Math.PI) / 180;
		for (let sh = shiftMinCells; sh <= shiftMaxCells + 1e-6; sh += shiftCoarseStepCells) {
			const s = evaluateMirror(rad, sh, coarseStride);
			if (s > bestScore) {
				bestScore = s;
				bestYawDeg = yaw;
				bestShiftCells = sh;
			}
		}
	}

	// Fine pass: 0.5 deg yaw, 0.5 cell shift around coarse winner at full grid resolution
	const fineYawStart = Math.max(yawMin, bestYawDeg - yawCoarseStep * 1.25);
	const fineYawEnd = Math.min(yawMax, bestYawDeg + yawCoarseStep * 1.25);
	const fineShiftStep = Math.min(0.5, shiftCoarseStepCells * 0.5);
	const fineShiftStart = Math.max(shiftMinCells, bestShiftCells - shiftCoarseStepCells * 1.25);
	const fineShiftEnd = Math.min(shiftMaxCells, bestShiftCells + shiftCoarseStepCells * 1.25);
	// Re-baseline score at full resolution so coarse stride score never blocks a better fine point
	bestScore = -1;
	for (let yaw = fineYawStart; yaw <= fineYawEnd + 1e-6; yaw += 0.5) {
		const rad = (yaw * Math.PI) / 180;
		for (let sh = fineShiftStart; sh <= fineShiftEnd + 1e-6; sh += fineShiftStep) {
			const s = evaluateMirror(rad, sh, 1);
			if (s > bestScore) {
				bestScore = s;
				bestYawDeg = yaw;
				bestShiftCells = sh;
			}
		}
	}

	return { yawDeg: bestYawDeg, shiftCells: bestShiftCells, score: bestScore };
}

/** Picks coarse occlusal anchor Z (mm) from 1D enamel/bone slice weights collected in pass 0. */
function pickCoarseOcclusalZMm(
	zCoords: Float32Array,
	enamelWeights: Float32Array,
	boneWeights: Float32Array,
	fallbackZMm: number,
): number {
	const count = zCoords.length;
	let bestEnamel = 0;
	let bestEnamelZ = fallbackZMm;
	let bestBone = 0;
	let bestBoneZ = fallbackZMm;
	for (let i = 0; i < count; i++) {
		const ew = enamelWeights[i] ?? 0;
		if (ew > bestEnamel) {
			bestEnamel = ew;
			bestEnamelZ = zCoords[i] ?? fallbackZMm;
		}
		const bw = boneWeights[i] ?? 0;
		if (bw > bestBone) {
			bestBone = bw;
			bestBoneZ = zCoords[i] ?? fallbackZMm;
		}
	}
	if (bestEnamel >= 4) return bestEnamelZ;
	if (bestBone > 0) return bestBoneZ;
	return fallbackZMm;
}

/**
 * Estimates the midsagittal plane of symmetry, axial yaw (deg), coronal roll (deg),
 * and sagittal pitch (deg via existing `estimateVolumeOcclusalPlaneTilt`).
 */
export function alignCbctHeadMidline(
	options: HeadMidlineAlignOptions,
): HeadMidlineAlignResult {
	if (options.mode === "binary3d") {
		const res3d = alignCbctHeadMidline3D({
			volume: options.volume,
			maxYawDeg: options.maxYawDeg,
			maxShiftMm: options.maxShiftMm,
			calibration: options.calibration,
			frankfurtLandmarks: options.frankfurtLandmarks,
		});
		if (!res3d.ok) return res3d;
		return {
			ok: true,
			midlineXMm: res3d.midlineXMm,
			centerYMm: res3d.centerYMm,
			yawDeg: res3d.yawDeg,
			rollDeg: res3d.rollDeg,
			symmetryScore: res3d.symmetryScore,
			boneCoverageRatio: 0,
			boneSpanXMm: 0,
			isNearZeroTilt: res3d.isNearZeroTilt,
			method: "binary3d",
			...(res3d.frankfurtFrame ? { frankfurtFrame: res3d.frankfurtFrame } : {}),
			turnDeg: res3d.turnDeg,
			summaryRu: res3d.summaryRu,
		};
	}

	const {
		volume,
		maxGridSize = DEFAULT_MAX_GRID_SIZE,
		maxYawDeg = DEFAULT_MAX_YAW_DEG,
		maxShiftMm = DEFAULT_MAX_SHIFT_MM,
		minBoneSpanXMm = DEFAULT_MIN_BONE_SPAN_X_MM,
		minFovWidthMm = DEFAULT_MIN_FOV_WIDTH_MM,
	} = options;

	if (
		!volume ||
		!volume.data ||
		volume.isDisposed ||
		volume.dimensions.width < 4 ||
		volume.dimensions.height < 4 ||
		volume.dimensions.depth < 2 ||
		!Number.isFinite(volume.spacingMm.x) ||
		!Number.isFinite(volume.spacingMm.y) ||
		!Number.isFinite(volume.spacingMm.z) ||
		!(volume.spacingMm.x > 0) ||
		!(volume.spacingMm.y > 0) ||
		!(volume.spacingMm.z > 0) ||
		!Number.isFinite(volume.originMm.x) ||
		!Number.isFinite(volume.originMm.y) ||
		!Number.isFinite(volume.originMm.z)
	) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			reasonRu: "Объём КТ недоступен для оценки средней линии.",
		};
	}

	const { width, height, depth } = volume.dimensions;
	const sx = volume.spacingMm.x;
	const sy = volume.spacingMm.y;
	const sz = volume.spacingMm.z;
	const ox = volume.originMm.x;
	const oy = volume.originMm.y;
	const oz = volume.originMm.z;

	const fovWidthMm = Math.max(
		volume.physicalSizeMm.x > 0 && Number.isFinite(volume.physicalSizeMm.x) ? volume.physicalSizeMm.x : 0,
		(width - 1) * sx,
	);
	const fovDepthMm = Math.max(
		volume.physicalSizeMm.z > 0 && Number.isFinite(volume.physicalSizeMm.z) ? volume.physicalSizeMm.z : 0,
		(depth - 1) * sz,
	);
	if (fovWidthMm < minFovWidthMm) {
		return {
			ok: false,
			code: "INSUFFICIENT_BONE_FOR_MIDLINE",
			reasonRu: INSUFFICIENT_BONE_RU,
		};
	}

	const cal = resolveCalibration(volume, options.calibration);
	const shiftHu = cal.shiftOffsetHu;
	const boneThresholdHu = Math.max(260, cal.corticalBoneThresholdHu * 0.85);
	const enamelThresholdHu = Math.max(1500, cal.enamelThresholdHu);
	const metalSkipHu = Math.max(3000, cal.metalArtifactThresholdHu + 150);

	const gridCap = clamp(Math.floor(maxGridSize), 32, 160);
	const stepX = Math.max(1, Math.ceil(width / gridCap));
	const stepY = Math.max(1, Math.ceil(height / gridCap));
	const stepZ = Math.max(1, Math.ceil(depth / DEFAULT_MAX_Z_STEPS));

	const gw = Math.floor((width - 1) / stepX) + 1;
	const gh = Math.floor((height - 1) / stepY) + 1;
	const gz = Math.floor((depth - 1) / stepZ) + 1;
	const gSize = gw * gh;

	const proj = new Float32Array(gSize);
	const smooth = new Float32Array(gSize);
	const zCoords = new Float32Array(gz);
	const zEnamelWeights = new Float32Array(gz);
	const zBoneWeights = new Float32Array(gz);
	for (let zi = 0; zi < gz; zi++) {
		zCoords[zi] = oz + zi * stepZ * sz;
	}

	// Deterministic 3D bone cloud reservoir (fixed capacity <= 256 KB RAM)
	const cloudX = new Float32Array(MAX_3D_SAMPLES);
	const cloudY = new Float32Array(MAX_3D_SAMPLES);
	const cloudZ = new Float32Array(MAX_3D_SAMPLES);
	const cloudW = new Float32Array(MAX_3D_SAMPLES);
	let cloudCount = 0;
	let totalBoneVoxelsSeen = 0;

	const data = volume.data;
	const sliceSize = width * height;
	const cellSpacingX = sx * stepX;
	const cellSpacingY = sy * stepY;

	let boneCells = 0;
	let sumW = 0;
	let sumGx = 0;
	let sumGy = 0;
	let minBoneX = Number.POSITIVE_INFINITY;
	let maxBoneX = Number.NEGATIVE_INFINITY;
	let minBoneY = Number.POSITIVE_INFINITY;
	let maxBoneY = Number.NEGATIVE_INFINITY;

	// Single volume scan collects 2D projection, Z-axis anchor profile, and compact 3D bone cloud
	for (let gy = 0; gy < gh; gy++) {
		const vy = gy * stepY;
		const wy = oy + vy * sy;
		const rowOff = vy * width;
		for (let gx = 0; gx < gw; gx++) {
			const vx = gx * stepX;
			const wx = ox + vx * sx;
			let count = 0;
			let localPeakHu = -1000;
			for (let zi = 0; zi < gz; zi++) {
				const vz = zi * stepZ;
				const raw = data[vz * sliceSize + rowOff + vx];
				if (raw === undefined || !Number.isFinite(raw)) continue;
				const hu = raw + shiftHu;
				if (hu >= boneThresholdHu && hu < metalSkipHu) {
					count++;
					if (hu > localPeakHu) localPeakHu = hu;
					const wVox = clamp((hu - boneThresholdHu) / 900, 0.25, 1.0);
					zBoneWeights[zi] = (zBoneWeights[zi] ?? 0) + wVox;
					if (hu >= enamelThresholdHu) {
						zEnamelWeights[zi] = (zEnamelWeights[zi] ?? 0) + 1;
					}
					// Deterministic stride-based thinning once reservoir fills
					totalBoneVoxelsSeen++;
					if (cloudCount < MAX_3D_SAMPLES) {
						cloudX[cloudCount] = wx;
						cloudY[cloudCount] = wy;
						cloudZ[cloudCount] = zCoords[zi] ?? oz;
						cloudW[cloudCount] = wVox;
						cloudCount++;
					} else {
						const slot = (totalBoneVoxelsSeen * 2654435761) >>> 0;
						const replaceIdx = slot % totalBoneVoxelsSeen;
						if (replaceIdx < MAX_3D_SAMPLES) {
							cloudX[replaceIdx] = wx;
							cloudY[replaceIdx] = wy;
							cloudZ[replaceIdx] = zCoords[zi] ?? oz;
							cloudW[replaceIdx] = wVox;
						}
					}
				}
			}
			if (count > 0) {
				const idx = gy * gw + gx;
				// Clamp dense crowns so one tooth/implant does not dominate global symmetry
				const huWeight = clamp((localPeakHu - boneThresholdHu) / 900, 0.25, 1.0);
				const val = Math.min(1.0, (count / 6) * 0.6 + huWeight * 0.4);
				proj[idx] = val;
				boneCells++;
				sumW += val;
				sumGx += val * gx;
				sumGy += val * gy;
				if (wx < minBoneX) minBoneX = wx;
				if (wx > maxBoneX) maxBoneX = wx;
				if (wy < minBoneY) minBoneY = wy;
				if (wy > maxBoneY) maxBoneY = wy;
			}
		}
	}

	const boneCoverageRatio = gSize > 0 ? boneCells / gSize : 0;
	const boneSpanXMm = Number.isFinite(minBoneX) ? maxBoneX - minBoneX : 0;
	const boneSpanYMm = Number.isFinite(minBoneY) ? maxBoneY - minBoneY : 0;

	if (
		boneCells < 24 ||
		sumW <= 1.0 ||
		boneSpanXMm < minBoneSpanXMm ||
		boneSpanYMm < 14
	) {
		return {
			ok: false,
			code: "INSUFFICIENT_BONE_FOR_MIDLINE",
			reasonRu: INSUFFICIENT_BONE_RU,
		};
	}

	const cloud: CompactBoneCloud = {
		xs: cloudX,
		ys: cloudY,
		zs: cloudZ,
		ws: cloudW,
		count: cloudCount,
	};

	const cx = sumGx / sumW;
	const cy = sumGy / sumW;
	const centerYMm = oy + cy * cellSpacingY;

	// Anchor search around midpoint of bone X boundaries (immune to unilateral implants/missing teeth)
	const bboxMidXMm = 0.5 * (minBoneX + maxBoneX);
	const bboxAnchorGx = (bboxMidXMm - ox) / cellSpacingX;
	const anchorGx = 0.5 * (bboxAnchorGx + cx);

	smoothProjectionGrid(proj, smooth, gw, gh);

	const yawLimit = clamp(Math.abs(maxYawDeg), 5, 35);
	const shiftLimitMm = clamp(Math.abs(maxShiftMm), 6, 28);
	// Cover both ±shiftLimitMm around anchorGx AND centroid-to-bbox offset safely
	const centroidOffsetCells = Math.abs(cx - bboxAnchorGx);
	const shiftHalfRangeCells = Math.min(
		Math.floor(gw * 0.35),
		Math.max(4, Math.ceil(shiftLimitMm / cellSpacingX + centroidOffsetCells * 0.5)),
	);
	const shiftCoarseStepCells = Math.max(1.0, 2.0 / cellSpacingX);
	const coarseStride = gw >= 80 && gh >= 80 ? 2 : 1;

	// Pass 1: Wide bilateral symmetry search for initial (midlineX, yaw)
	const pass1 = searchMirrorSymmetry(
		smooth,
		gw,
		gh,
		anchorGx,
		cy,
		cellSpacingX,
		cellSpacingY,
		boneSpanXMm,
		boneSpanYMm,
		-yawLimit,
		yawLimit,
		2.0,
		-shiftHalfRangeCells,
		shiftHalfRangeCells,
		shiftCoarseStepCells,
		coarseStride,
	);

	let bestYawDeg = pass1.yawDeg;
	let bestShiftCells = pass1.shiftCells;
	let bestScore = pass1.score;
	let midlineGridX = anchorGx + bestShiftCells;
	let midlineXMm = ox + midlineGridX * cellSpacingX;

	// Pass 2: Robust 3D coronal roll estimate in yaw-aligned frame
	let rollRes = estimateRobustRollFromCloud(
		cloud,
		midlineXMm,
		centerYMm,
		(bestYawDeg * Math.PI) / 180,
	);

	// Pass 3: Iterative roll-compensated reprojection refines (midlineX, yaw) -> roll
	if (rollRes.valid && Math.abs(rollRes.rollDeg) >= 2.0 && cloudCount >= 64) {
		const rollCompProj = new Float32Array(gSize);
		const rollCompSmooth = new Float32Array(gSize);
		reprojectCloudWithRollCompensation(
			cloud,
			rollCompProj,
			gw,
			gh,
			ox,
			oy,
			cellSpacingX,
			cellSpacingY,
			midlineXMm,
			centerYMm,
			rollRes.zCenterMm,
			(bestYawDeg * Math.PI) / 180,
			(rollRes.rollDeg * Math.PI) / 180,
		);
		smoothProjectionGrid(rollCompProj, rollCompSmooth, gw, gh);

		const refineYawHalf = Math.min(yawLimit, 6.0);
		const refineShiftHalf = Math.max(2.0, 5.0 / cellSpacingX);
		const pass3 = searchMirrorSymmetry(
			rollCompSmooth,
			gw,
			gh,
			anchorGx,
			cy,
			cellSpacingX,
			cellSpacingY,
			boneSpanXMm,
			boneSpanYMm,
			Math.max(-yawLimit, bestYawDeg - refineYawHalf),
			Math.min(yawLimit, bestYawDeg + refineYawHalf),
			1.5,
			Math.max(-shiftHalfRangeCells, bestShiftCells - refineShiftHalf),
			Math.min(shiftHalfRangeCells, bestShiftCells + refineShiftHalf),
			Math.max(0.75, 1.5 / cellSpacingX),
			1,
		);

		if (pass3.score >= 0.25 && pass3.score >= bestScore * 0.9) {
			bestYawDeg = pass3.yawDeg;
			midlineGridX = anchorGx + pass3.shiftCells;
			midlineXMm = ox + midlineGridX * cellSpacingX;
			bestScore = Math.max(bestScore, pass3.score);

			const refinedRoll = estimateRobustRollFromCloud(
				cloud,
				midlineXMm,
				centerYMm,
				(bestYawDeg * Math.PI) / 180,
			);
			if (refinedRoll.valid) {
				rollRes = refinedRoll;
			}
		}
	}

	if (bestScore < 0.25) {
		return {
			ok: false,
			code: "INSUFFICIENT_BONE_FOR_MIDLINE",
			reasonRu: INSUFFICIENT_BONE_RU,
		};
	}

	// Pass 4: Sagittal pitch from existing SSOT `estimateVolumeOcclusalPlaneTilt`, rotated into head frame
	const midZFallback = oz + (depth - 1) * sz * 0.5;
	let pitchDeg: number | undefined;
	let pitchSource: HeadMidlinePitchSource = "none";
	if (!options.skipPitch && fovDepthMm >= MIN_FOV_DEPTH_FOR_PITCH_MM) {
		const coarseOcclusalZ = pickCoarseOcclusalZMm(
			zCoords,
			zEnamelWeights,
			zBoneWeights,
			midZFallback,
		);
		const plane = estimateVolumeOcclusalPlaneTilt(volume, coarseOcclusalZ, "mandible", cal);
		if (
			plane.inliersCount >= MIN_PITCH_INLIERS &&
			plane.confidence >= MIN_PITCH_CONFIDENCE &&
			Number.isFinite(plane.slopeXMmPerMm) &&
			Number.isFinite(plane.slopeYMmPerMm)
		) {
			const yawRad = (bestYawDeg * Math.PI) / 180;
			const cosY = Math.cos(yawRad);
			const sinY = Math.sin(yawRad);
			// Rotate world occlusal gradient (dx, dy) into head frame (u, v) to avoid yaw -> pitch leakage
			const slopeV = -plane.slopeXMmPerMm * sinY + plane.slopeYMmPerMm * cosY;
			const pitchHeadDeg = clamp((Math.atan(slopeV) * 180) / Math.PI, -20, 20);
			if (Number.isFinite(pitchHeadDeg)) {
				pitchDeg = roundVal(pitchHeadDeg, 1);
				pitchSource = "occlusal_plane";
			}
		}
	}

	const roundedYaw = roundVal(bestYawDeg, 1);
	const roundedRoll = roundVal(rollRes.rollDeg, 1);
	let frankfurtFrame: FrankfurtPlaneResult | undefined;
	let turnDeg: number | undefined;
	if (options.frankfurtLandmarks) {
		const yawRad = (bestYawDeg * Math.PI) / 180;
		const rollRad = (rollRes.rollDeg * Math.PI) / 180;
		const baseFrame: HeadFrameBasis = {
			originMm: { x: midlineXMm, y: centerYMm, z: midZFallback },
			right: { x: Math.cos(yawRad) * Math.cos(rollRad), y: Math.sin(yawRad) * Math.cos(rollRad), z: Math.sin(rollRad) },
			forward: { x: -Math.sin(yawRad), y: Math.cos(yawRad), z: 0 },
			up: { x: -Math.cos(yawRad) * Math.sin(rollRad), y: -Math.sin(yawRad) * Math.sin(rollRad), z: Math.cos(rollRad) },
		};
		const fh = computeFrankfurtPlaneFrame(options.frankfurtLandmarks, baseFrame);
		if (fh.ok) {
			frankfurtFrame = fh;
			turnDeg = fh.turnDeg;
		}
	}
	const isNearZeroTilt =
		Math.abs(roundedYaw) <= 1.5 &&
		Math.abs(roundedRoll) <= 1.5 &&
		(pitchDeg === undefined || Math.abs(pitchDeg) <= 1.5);

	const summaryRu = isNearZeroTilt
		? "Положение головы ровное, срединная линия найдена."
		: pitchDeg !== undefined && Math.abs(pitchDeg) > 1.5
			? `Обнаружен наклон головы: поворот ${roundedYaw.toFixed(1)}°, крен ${roundedRoll.toFixed(1)}°, ${pitchDeg > 0 ? "вперёд" : "назад"} ${Math.abs(pitchDeg).toFixed(1)}°.`
			: `Обнаружен наклон головы: поворот ${roundedYaw.toFixed(1)}°, крен ${roundedRoll.toFixed(1)}°.`;

	return {
		ok: true,
		midlineXMm: roundVal(midlineXMm, 2),
		centerYMm: roundVal(centerYMm, 2),
		yawDeg: roundedYaw,
		rollDeg: roundedRoll,
		...(pitchDeg !== undefined ? { pitchDeg } : {}),
		pitchSource,
		symmetryScore: roundVal(clamp(bestScore, 0, 1), 3),
		boneCoverageRatio: roundVal(boneCoverageRatio, 4),
		boneSpanXMm: roundVal(boneSpanXMm, 1),
		isNearZeroTilt,
		method: "projection",
		...(frankfurtFrame ? { frankfurtFrame } : {}),
		...(turnDeg !== undefined ? { turnDeg } : {}),
		summaryRu,
	};
}
