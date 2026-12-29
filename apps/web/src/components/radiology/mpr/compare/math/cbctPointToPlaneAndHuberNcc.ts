/**
 * cbctPointToPlaneAndHuberNcc.ts — Scheduled Point-to-Plane ICP, weighted affine Huber-NCC
 * volumetric refiner (`bone_lims`/`tooth_lims`), `in_field` margin guard, and 6D surface
 * distance metric (`SIDE = 2.0 mm`) for 3D CBCT "before / after" comparison.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 (`cmp3d.pyd`, `compare.pyd`, `register.pyd`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 * Full MIT notice with decompilation permission: `research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt`.
 *
 * Reuses SSOT matrix/ICP helpers from `cbctVolumeCompare.ts` and adaptive tissue levels
 * from `cbctHistogramLevels.ts` without copying full 3D volumes (4 GB RAM / HDD safe).
 */

import type { CbctVoxelVolume, Point3D } from "../../../cbctMprMath";
import {
	computeAdaptiveTissueLevels,
	type AdaptiveTissueLevelsResult,
} from "../../cbctHistogramLevels";
import {
	DEFAULT_COMPARE_BONE_THRESHOLD_HU,
	DEFAULT_ICP_NORMAL_MIN_DOT,
	DEFAULT_ICP_TRANSLATION_CONVERGENCE_MM,
	HARD_MAX_SURFACE_POINTS,
	HUBER_MAD_SCALE,
	THIN_BONE_WALL_MM,
	applyTransformToPoint,
	computeRigidRegistrationIcp,
	computeRotationDeterminant,
	createIdentityMatrix4x4,
	invertRigidMatrix4x4,
	multiplyRigidMatrices4x4,
	rotationAngleDegFromMatrix,
	type IcpRegistrationResult,
	type RigidMatrix4x4,
	type VolumetricRefineResult,
} from "../../cbctVolumeCompare";

// ─── Exact Constants from `compare.pyd` & `cmp3d.pyd` ─────────────────────────

export const P2P_ICP_DIST_START_MM = 6.0;
export const P2P_ICP_DIST_END_MM = 1.5;
export const P2P_ICP_DECAY_FAST = 0.6;
export const P2P_ICP_DECAY_STEP = 0.8;
export const P2P_ICP_MIN_COUNT = 200;
export const P2P_ICP_MAD_FACTOR = 2.5;
export const P2P_ICP_RMS_CHANGE_CONV_MM = 2e-5;
export const P2P_RESIDUAL_MAD_CAP_MM = 0.6;

export const HUBER_NCC_HARD_MAX_SAMPLES = 24_000;
export const HUBER_NCC_DEFAULT_MAX_SAMPLES = 4_000;
export const HUBER_NCC_MIN_OVERLAP_SAMPLES = 500;
export const HUBER_NCC_FIT_DEFAULT_K = 2.0;
export const HUBER_NCC_BONE_FIT_K = 1.5;
export const HUBER_NCC_TRANS_CONV_MM = 0.002;
export const HUBER_NCC_ROT_CONV_RAD = 0.0002;
export const HUBER_NCC_STEP_CAP_RAD = 0.12;
export const HUBER_NCC_GAIN_MIN = 0.3;
export const HUBER_NCC_GAIN_MAX = 3.0;
export const HUBER_NCC_MEAN_STEP_GUARD_MM = 1.0;

export const SURFACE_DISTANCE_SIDE_WEIGHT_MM = 2.0;
export const SURFACE_DISTANCE_FAR_MM = 12.0;
export const DEFAULT_IN_FIELD_MARGIN_MM = 1.2;

export type CompareRegistrationMethod =
	| "point_to_plane_huber_ncc"
	| "point_to_plane_icp"
	| "horn_icp_huber_ncc"
	| "horn_icp";

export interface IntensityLimits {
	readonly lo: number;
	readonly hi: number;
}

export interface SurfaceCloudWithNormals {
	readonly points: Point3D[];
	readonly normals: Point3D[];
}

export interface PointToPlaneIcpOptions {
	readonly initialTransform?: RigidMatrix4x4 | undefined;
	readonly initializeByCentroid?: boolean | undefined;
	readonly maxIterations?: number | undefined;
	readonly distStartMm?: number | undefined;
	readonly distEndMm?: number | undefined;
	readonly normalMinDot?: number | undefined;
	readonly minCount?: number | undefined;
	readonly madFactor?: number | undefined;
	readonly rmsChangeConvMm?: number | undefined;
	readonly transConvMm?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface PointToPlaneResidualOptions {
	readonly distUpperBoundMm?: number | undefined;
	readonly normalMinDot?: number | undefined;
	readonly minCount?: number | undefined;
	readonly madFactor?: number | undefined;
	readonly madCapMm?: number | undefined;
}

export interface VolumetricHuberNccOptions {
	readonly initialTransform?: RigidMatrix4x4 | undefined;
	readonly maxSamples?: number | undefined;
	readonly pyramidLevelsMm?: readonly number[] | undefined;
	readonly maxIterationsPerLevel?: number | undefined;
	readonly huberK?: number | undefined;
	readonly limitMode?: "bone" | "tooth" | undefined;
	readonly boneThresholdHu?: number | undefined;
	readonly fixedLimits?: IntensityLimits | undefined;
	readonly movingLimits?: IntensityLimits | undefined;
	readonly minOverlapSamples?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface SurfaceDistance6DOptions {
	readonly sideWeightMm?: number | undefined;
	readonly farLimitMm?: number | undefined;
	readonly thinWallCutoffMm?: number | undefined;
	readonly fixedThicknessMm?: ArrayLike<number> | undefined;
	readonly movingInFieldMask?: ArrayLike<number> | undefined;
}

export interface SurfaceDistance6DResult {
	readonly distancesMm: Float32Array;
	readonly validCount: number;
	readonly maskedThinCount: number;
	readonly maskedOutOfFieldCount: number;
	readonly rmseMm: number;
	readonly meanAbsMm: number;
}

export interface RefinePipelineOptions {
	readonly boneThresholdHu?: number | undefined;
	readonly maxSurfacePoints?: number | undefined;
	readonly maxVolumetricSamples?: number | undefined;
	readonly skipVolumetricRefine?: boolean | undefined;
	readonly minP2pCount?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly filterSurface?: ((cloud: SurfaceCloudWithNormals, role: "fixed" | "moving") => SurfaceCloudWithNormals | null) | undefined;
	readonly onStep?: ((stage: "surface_fixed" | "surface_moving" | "icp" | "volumetric") => void) | undefined;
}

export interface RefinePipelineResult {
	readonly ok: boolean;
	readonly aborted: boolean;
	readonly transform4x4: RigidMatrix4x4;
	readonly registrationMethod: CompareRegistrationMethod;
	readonly residualRmseMm: number | null;
	readonly inlierCount: number;
	readonly rotationDeg: number;
	readonly translationMm: Point3D;
	readonly improvedByVolumetric: boolean;
	readonly icp: IcpRegistrationResult;
	readonly volumetric: VolumetricRefineResult | null;
	readonly warningRu: string | null;
}

function nowMs(): number {
	return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function isValidInt16Volume(volume: CbctVoxelVolume | null | undefined): volume is CbctVoxelVolume & { data: Int16Array } {
	if (!volume || volume.isDisposed || !(volume.data instanceof Int16Array)) return false;
	const { width, height, depth } = volume.dimensions;
	if (width <= 0 || height <= 0 || depth <= 0) return false;
	const total = width * height * depth;
	if (!Number.isSafeInteger(total) || volume.data.length < total) return false;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	return Number.isFinite(sx) && sx > 0 && Number.isFinite(sy) && sy > 0 && Number.isFinite(sz) && sz > 0;
}

// ─── Affine-Invariant `bone_lims` / `tooth_lims` & `in_field` ─────────────────

/**
 * Affine-invariant bone intensity bounds (`cmp3d.pyd::bone_lims`):
 * `lo = soft - 0.2 * (bone - air)`, `hi = bone + 1.2 * (teeth - bone)`.
 * Under `I' = α * I + β`, both bounds transform identically (`α * lim + β`).
 */
export function computeAdaptiveBoneLimits(lv: AdaptiveTissueLevelsResult): IntensityLimits {
	const airBoneSpan = Math.max(1, lv.bone - lv.air);
	const toothBoneSpan = Math.max(1, lv.teeth - lv.bone);
	const lo = lv.soft - 0.2 * airBoneSpan;
	const hi = lv.bone + 1.2 * toothBoneSpan;
	if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo < 10) {
		return { lo: lv.min, hi: Math.max(lv.min + 10, lv.max) };
	}
	return { lo, hi };
}

/**
 * Affine-invariant tooth intensity bounds (`cmp3d.pyd::tooth_lims`):
 * `lo = soft - 0.2 * (bone - air)`, `hi = teeth + 0.55 * (teeth - air)`.
 */
export function computeAdaptiveToothLimits(lv: AdaptiveTissueLevelsResult): IntensityLimits {
	const airBoneSpan = Math.max(1, lv.bone - lv.air);
	const airToothSpan = Math.max(1, lv.teeth - lv.air);
	const lo = lv.soft - 0.2 * airBoneSpan;
	const hi = lv.teeth + 0.55 * airToothSpan;
	if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo < 10) {
		return { lo: lv.min, hi: Math.max(lv.min + 10, lv.max) };
	}
	return { lo, hi };
}

/** Checks physical point containment inside volume bounds shrunk by `marginMm` (`cmp3d.pyd::in_field`). */
export function isPointInFieldMm(
	volume: CbctVoxelVolume | null | undefined,
	pointMm: Point3D,
	marginMm = DEFAULT_IN_FIELD_MARGIN_MM,
): boolean {
	if (!isValidInt16Volume(volume)) return false;
	const m = Number.isFinite(marginMm) && marginMm >= 0 ? marginMm : 0;
	const ox = Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0;
	const oy = Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0;
	const oz = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	const maxX = ox + (volume.dimensions.width - 1) * volume.spacingMm.x;
	const maxY = oy + (volume.dimensions.height - 1) * volume.spacingMm.y;
	const maxZ = oz + (volume.dimensions.depth - 1) * volume.spacingMm.z;
	return (
		pointMm.x >= ox + m && pointMm.x <= maxX - m &&
		pointMm.y >= oy + m && pointMm.y <= maxY - m &&
		pointMm.z >= oz + m && pointMm.z <= maxZ - m
	);
}

// ─── Zero-Copy Bone Surface Sampling + Outward Gradient Normals ───────────────

function computeLocalSmoothedVoxel(
	data: Int16Array,
	width: number,
	height: number,
	depth: number,
	x: number,
	y: number,
	z: number,
): number {
	const sliceStride = width * height;
	const x0 = Math.max(0, x - 1);
	const x1 = Math.min(width - 1, x + 1);
	const y0 = Math.max(0, y - 1);
	const y1 = Math.min(height - 1, y + 1);
	const z0 = Math.max(0, z - 1);
	const z1 = Math.min(depth - 1, z + 1);
	// Lightweight 7-tap Gaussian stencil (weights 2 center, 1 face neighbors) for low-RAM normal stability
	const c = data[z * sliceStride + y * width + x] ?? -1024;
	const xm = data[z * sliceStride + y * width + x0] ?? c;
	const xp = data[z * sliceStride + y * width + x1] ?? c;
	const ym = data[z * sliceStride + y0 * width + x] ?? c;
	const yp = data[z * sliceStride + y1 * width + x] ?? c;
	const zm = data[z0 * sliceStride + y * width + x] ?? c;
	const zp = data[z1 * sliceStride + y * width + x] ?? c;
	return (2 * c + xm + xp + ym + yp + zm + zp) / 8;
}

/**
 * Deterministic bone boundary sampler with normalized outward normals `-grad(smooth(V))`
 * computed directly over `volume.data` (zero full-volume copy).
 */
export function sampleBoneSurfaceWithNormals(
	volume: CbctVoxelVolume | null | undefined,
	boneThresholdHu = DEFAULT_COMPARE_BONE_THRESHOLD_HU,
	maxPoints = HARD_MAX_SURFACE_POINTS,
	signal?: AbortSignal | undefined,
): SurfaceCloudWithNormals {
	if (!isValidInt16Volume(volume) || signal?.aborted) {
		return { points: [], normals: [] };
	}

	const safeMax = Math.max(1, Math.min(HUBER_NCC_HARD_MAX_SAMPLES, Math.floor(maxPoints)));
	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const ox = Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0;
	const oy = Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0;
	const oz = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	const data = volume.data;
	const sliceStride = width * height;
	const totalVoxels = sliceStride * depth;

	// If explicit threshold misses volume range (e.g. uncalibrated / affine-drifted CT), adapt via histogram.
	let effectiveThreshold = boneThresholdHu;
	if (volume.minHU >= effectiveThreshold || volume.maxHU <= effectiveThreshold) {
		effectiveThreshold = computeAdaptiveTissueLevels(data, {
			dimensions: volume.dimensions,
			maxSamples: 100_000,
		}).bone;
	}

	const step = Math.max(1, Math.floor(Math.cbrt(totalVoxels / 120_000)));
	const isSurface = (x: number, y: number, z: number): boolean => {
		const idx = z * sliceStride + y * width + x;
		if ((data[idx] ?? -1024) < effectiveThreshold) return false;
		return (
			x === 0 || x === width - 1 ||
			y === 0 || y === height - 1 ||
			z === 0 || z === depth - 1 ||
			(data[idx - 1] ?? -1024) < effectiveThreshold ||
			(data[idx + 1] ?? -1024) < effectiveThreshold ||
			(data[idx - width] ?? -1024) < effectiveThreshold ||
			(data[idx + width] ?? -1024) < effectiveThreshold ||
			(data[idx - sliceStride] ?? -1024) < effectiveThreshold ||
			(data[idx + sliceStride] ?? -1024) < effectiveThreshold
		);
	};

	let candidateCount = 0;
	for (let z = 1; z < depth - 1; z += step) {
		if ((z & 7) === 1 && signal?.aborted) return { points: [], normals: [] };
		for (let y = 1; y < height - 1; y += step) {
			for (let x = 1; x < width - 1; x += step) {
				if (isSurface(x, y, z)) candidateCount++;
			}
		}
	}
	if (candidateCount === 0) return { points: [], normals: [] };

	const pickCount = Math.min(safeMax, candidateCount);
	const ratio = candidateCount / pickCount;
	const inv2Sx = 1 / (2 * sx);
	const inv2Sy = 1 / (2 * sy);
	const inv2Sz = 1 / (2 * sz);
	const points: Point3D[] = [];
	const normals: Point3D[] = [];
	let seen = 0;
	let nextPick = 0;

	for (let z = 1; z < depth - 1 && points.length < pickCount; z += step) {
		if ((z & 7) === 1 && signal?.aborted) return { points: [], normals: [] };
		for (let y = 1; y < height - 1 && points.length < pickCount; y += step) {
			for (let x = 1; x < width - 1 && points.length < pickCount; x += step) {
				if (!isSurface(x, y, z)) continue;
				if (seen >= nextPick) {
					const gx =
						(computeLocalSmoothedVoxel(data, width, height, depth, x + 1, y, z) -
							computeLocalSmoothedVoxel(data, width, height, depth, x - 1, y, z)) *
						inv2Sx;
					const gy =
						(computeLocalSmoothedVoxel(data, width, height, depth, x, y + 1, z) -
							computeLocalSmoothedVoxel(data, width, height, depth, x, y - 1, z)) *
						inv2Sy;
					const gz =
						(computeLocalSmoothedVoxel(data, width, height, depth, x, y, z + 1) -
							computeLocalSmoothedVoxel(data, width, height, depth, x, y, z - 1)) *
						inv2Sz;
					const len = Math.hypot(gx, gy, gz);
					if (len > 1e-6) {
						points.push({ x: ox + x * sx, y: oy + y * sy, z: oz + z * sz });
						normals.push({ x: -gx / len, y: -gy / len, z: -gz / len });
					}
					nextPick = Math.floor((points.length + 1) * ratio);
				}
				seen++;
			}
		}
	}
	return { points, normals };
}

// ─── Rodrigues, 6×6 Solver & Flat ND KD-Tree Helpers ──────────────────────────

export function rodriguesMatrix4x4(wx: number, wy: number, wz: number, tx: number, ty: number, tz: number): RigidMatrix4x4 {
	const theta = Math.hypot(wx, wy, wz);
	if (theta < 1e-12) {
		return [1, 0, 0, tx, 0, 1, 0, ty, 0, 0, 1, tz, 0, 0, 0, 1];
	}
	const invT = 1 / theta;
	const kx = wx * invT;
	const ky = wy * invT;
	const kz = wz * invT;
	const s = Math.sin(theta);
	const c = 1 - Math.cos(theta);
	const kxy = kx * ky;
	const kxz = kx * kz;
	const kyz = ky * kz;
	return [
		1 - c * (ky * ky + kz * kz), c * kxy - s * kz, c * kxz + s * ky, tx,
		c * kxy + s * kz, 1 - c * (kx * kx + kz * kz), c * kyz - s * kx, ty,
		c * kxz - s * ky, c * kyz + s * kx, 1 - c * (kx * kx + ky * ky), tz,
		0, 0, 0, 1,
	];
}

export function solveLinearSystem6x6(aMat: Float64Array, bVec: Float64Array, out: Float64Array): boolean {
	const m = new Float64Array(aMat);
	const r = new Float64Array(bVec);
	for (let col = 0; col < 6; col++) {
		let pivotRow = col;
		let maxAbs = Math.abs(m[col * 6 + col] ?? 0);
		for (let row = col + 1; row < 6; row++) {
			const val = Math.abs(m[row * 6 + col] ?? 0);
			if (val > maxAbs) {
				maxAbs = val;
				pivotRow = row;
			}
		}
		if (maxAbs < 1e-12 || !Number.isFinite(maxAbs)) return false;
		if (pivotRow !== col) {
			for (let k = col; k < 6; k++) {
				const tmp = m[col * 6 + k] ?? 0;
				m[col * 6 + k] = m[pivotRow * 6 + k] ?? 0;
				m[pivotRow * 6 + k] = tmp;
			}
			const tmpB = r[col] ?? 0;
			r[col] = r[pivotRow] ?? 0;
			r[pivotRow] = tmpB;
		}
		const diag = m[col * 6 + col] ?? 0;
		for (let row = col + 1; row < 6; row++) {
			const factor = (m[row * 6 + col] ?? 0) / diag;
			if (factor === 0) continue;
			m[row * 6 + col] = 0;
			for (let k = col + 1; k < 6; k++) {
				m[row * 6 + k] = (m[row * 6 + k] ?? 0) - factor * (m[col * 6 + k] ?? 0);
			}
			r[row] = (r[row] ?? 0) - factor * (r[col] ?? 0);
		}
	}
	for (let row = 5; row >= 0; row--) {
		let sum = r[row] ?? 0;
		for (let k = row + 1; k < 6; k++) {
			sum -= (m[row * 6 + k] ?? 0) * (out[k] ?? 0);
		}
		const diag = m[row * 6 + row] ?? 0;
		if (Math.abs(diag) < 1e-12) return false;
		const val = sum / diag;
		if (!Number.isFinite(val)) return false;
		out[row] = val;
	}
	return true;
}

export function computeMedianInPlace(buf: Float64Array, count: number): number {
	if (count <= 0) return 0;
	const sub = buf.subarray(0, count);
	sub.sort();
	const mid = count >>> 1;
	return count % 2 === 1 ? (sub[mid] ?? 0) : ((sub[mid - 1] ?? 0) + (sub[mid] ?? 0)) * 0.5;
}

interface FlatNdKdTree {
	readonly coords: Float64Array;
	readonly origIdx: Int32Array;
	readonly dim: number;
	readonly count: number;
}

const ND_LEAF = 16;

function swapNd(coords: Float64Array, origIdx: Int32Array, dim: number, i: number, j: number): void {
	if (i === j) return;
	const oi = i * dim;
	const oj = j * dim;
	for (let d = 0; d < dim; d++) {
		const t = coords[oi + d] ?? 0;
		coords[oi + d] = coords[oj + d] ?? 0;
		coords[oj + d] = t;
	}
	const ti = origIdx[i] ?? 0;
	origIdx[i] = origIdx[j] ?? 0;
	origIdx[j] = ti;
}

function buildFlatNdKdTree(points: readonly Point3D[], normals: readonly Point3D[] | null, sideWeight: number): FlatNdKdTree {
	const use6d = normals !== null && normals.length === points.length && sideWeight > 0;
	const dim = use6d ? 6 : 3;
	const count = points.length;
	const coords = new Float64Array(count * dim);
	const origIdx = new Int32Array(count);
	for (let i = 0; i < count; i++) {
		const p = points[i];
		const base = i * dim;
		coords[base] = p ? p.x : 0;
		coords[base + 1] = p ? p.y : 0;
		coords[base + 2] = p ? p.z : 0;
		if (use6d && normals) {
			const n = normals[i];
			coords[base + 3] = n ? n.x * sideWeight : 0;
			coords[base + 4] = n ? n.y * sideWeight : 0;
			coords[base + 5] = n ? n.z * sideWeight : 0;
		}
		origIdx[i] = i;
	}

	const quickSelect = (left: number, right: number, k: number, axis: number): void => {
		let lo = left;
		let hi = right;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			const pivot = coords[mid * dim + axis] ?? 0;
			let i = lo;
			let j = hi;
			while (i <= j) {
				while ((coords[i * dim + axis] ?? 0) < pivot) i++;
				while ((coords[j * dim + axis] ?? 0) > pivot) j--;
				if (i <= j) {
					swapNd(coords, origIdx, dim, i, j);
					i++;
					j--;
				}
			}
			if (j < k) lo = i;
			if (k < i) hi = j;
		}
	};

	const stackLo = new Int32Array(64);
	const stackHi = new Int32Array(64);
	const stackDepth = new Int32Array(64);
	let sp = 1;
	stackLo[0] = 0;
	stackHi[0] = count;
	stackDepth[0] = 0;
	while (sp > 0) {
		sp--;
		const lo = stackLo[sp] ?? 0;
		const hi = stackHi[sp] ?? 0;
		if (hi - lo <= ND_LEAF) continue;
		const depth = stackDepth[sp] ?? 0;
		const mid = (lo + hi) >>> 1;
		quickSelect(lo, hi - 1, mid, depth % dim);
		stackLo[sp] = lo;
		stackHi[sp] = mid;
		stackDepth[sp] = depth + 1;
		sp++;
		stackLo[sp] = mid + 1;
		stackHi[sp] = hi;
		stackDepth[sp] = depth + 1;
		sp++;
	}
	return { coords, origIdx, dim, count };
}

function queryNearestNd(
	tree: FlatNdKdTree,
	query: Float64Array,
	maxDistSq: number,
	stackLo: Int32Array,
	stackHi: Int32Array,
	stackDepth: Int32Array,
	stackMin: Float64Array,
): { origIdx: number; distSq: number } {
	const { coords, origIdx, dim, count } = tree;
	let bestDistSq = maxDistSq;
	let bestIdx = -1;
	let sp = 1;
	stackLo[0] = 0;
	stackHi[0] = count;
	stackDepth[0] = 0;
	stackMin[0] = 0;

	while (sp > 0) {
		sp--;
		if ((stackMin[sp] ?? 0) >= bestDistSq) continue;
		const lo = stackLo[sp] ?? 0;
		const hi = stackHi[sp] ?? 0;
		if (hi - lo <= ND_LEAF) {
			for (let i = lo; i < hi; i++) {
				const base = i * dim;
				let dSq = 0;
				for (let d = 0; d < dim; d++) {
					const diff = (query[d] ?? 0) - (coords[base + d] ?? 0);
					dSq += diff * diff;
				}
				if (dSq < bestDistSq) {
					bestDistSq = dSq;
					bestIdx = origIdx[i] ?? -1;
				}
			}
			continue;
		}
		const depth = stackDepth[sp] ?? 0;
		const mid = (lo + hi) >>> 1;
		const base = mid * dim;
		let dSq = 0;
		for (let d = 0; d < dim; d++) {
			const diff = (query[d] ?? 0) - (coords[base + d] ?? 0);
			dSq += diff * diff;
		}
		if (dSq < bestDistSq) {
			bestDistSq = dSq;
			bestIdx = origIdx[mid] ?? -1;
		}
		const axis = depth % dim;
		const diff = (query[axis] ?? 0) - (coords[base + axis] ?? 0);
		const diffSq = diff * diff;
		const nd = depth + 1;
		if (diff <= 0) {
			if (diffSq < bestDistSq) {
				stackLo[sp] = mid + 1; stackHi[sp] = hi; stackDepth[sp] = nd; stackMin[sp] = diffSq; sp++;
			}
			stackLo[sp] = lo; stackHi[sp] = mid; stackDepth[sp] = nd; stackMin[sp] = 0; sp++;
		} else {
			if (diffSq < bestDistSq) {
				stackLo[sp] = lo; stackHi[sp] = mid; stackDepth[sp] = nd; stackMin[sp] = diffSq; sp++;
			}
			stackLo[sp] = mid + 1; stackHi[sp] = hi; stackDepth[sp] = nd; stackMin[sp] = 0; sp++;
		}
	}
	return { origIdx: bestIdx, distSq: bestDistSq };
}

function makeFailedIcp(transform: RigidMatrix4x4, warningRu: string, aborted = false, inlierCount = 0, iterations = 0): IcpRegistrationResult {
	return {
		ok: false,
		transform4x4: transform,
		rmseMm: Number.POSITIVE_INFINITY,
		meanErrorMm: Number.POSITIVE_INFINITY,
		maxInlierErrorMm: Number.POSITIVE_INFINITY,
		inlierCount,
		iterations,
		converged: false,
		determinant: computeRotationDeterminant(transform),
		rotationDeg: rotationAngleDegFromMatrix(transform),
		translationMm: { x: transform[3], y: transform[7], z: transform[11] },
		warningRu,
		aborted,
	};
}

function computeCentroid3D(pts: readonly Point3D[]): Point3D {
	if (pts.length === 0) return { x: 0, y: 0, z: 0 };
	let sx = 0; let sy = 0; let sz = 0;
	for (const p of pts) { sx += p.x; sy += p.y; sz += p.z; }
	const inv = 1 / pts.length;
	return { x: sx * inv, y: sy * inv, z: sz * inv };
}

// ─── Scheduled Point-to-Plane ICP (`compare.pyd::icp`) ────────────────────────

/**
 * Exact Oraxis `compare.pyd::icp` schedule:
 * `distance_upper_bound`: `6.0 -> 1.5 mm` (`0.6`, `0.8` decay), `dot(R*N2, N1) > 0.3`,
 * `minCount = 200`, `|r| < 2.5 * median(|r|)`, 6×6 `[cross(P2, N1), N1], -r` Rodrigues update,
 * stop at `rmsChange < 2e-5 mm && ||Δt|| < 0.005 mm`.
 */
export function runPointToPlaneIcpScheduled(
	fixedPts: readonly Point3D[],
	fixedNormals: readonly Point3D[],
	movingPts: readonly Point3D[],
	movingNormals: readonly Point3D[],
	options?: PointToPlaneIcpOptions,
): IcpRegistrationResult {
	const initFallback = options?.initialTransform ?? createIdentityMatrix4x4();
	if (options?.signal?.aborted) {
		return makeFailedIcp(initFallback, "Совмещение КЛКТ отменено.", true);
	}

	const minCount = Math.max(6, Math.floor(options?.minCount ?? P2P_ICP_MIN_COUNT));
	const totalCandidatePairs = Math.min(fixedPts.length, movingPts.length);
	if (
		totalCandidatePairs < minCount ||
		fixedNormals.length !== fixedPts.length || movingNormals.length !== movingPts.length
	) {
		return makeFailedIcp(initFallback, "Общей кости на двух КТ слишком мало для надёжного совмещения.");
	}

	const maxIters = Math.max(1, Math.min(120, Math.floor(options?.maxIterations ?? 50)));
	const distStartMm = Math.max(0.5, options?.distStartMm ?? P2P_ICP_DIST_START_MM);
	const distEndMm = Math.max(0.2, Math.min(distStartMm, options?.distEndMm ?? P2P_ICP_DIST_END_MM));
	const normalMinDot = options?.normalMinDot ?? DEFAULT_ICP_NORMAL_MIN_DOT;
	const madFactor = options?.madFactor ?? P2P_ICP_MAD_FACTOR;
	const rmsChangeConv = options?.rmsChangeConvMm ?? P2P_ICP_RMS_CHANGE_CONV_MM;
	const transConv = options?.transConvMm ?? DEFAULT_ICP_TRANSLATION_CONVERGENCE_MM;

	let transform: RigidMatrix4x4 = initFallback;
	if (!options?.initialTransform && options?.initializeByCentroid !== false) {
		const cf = computeCentroid3D(fixedPts);
		const cm = computeCentroid3D(movingPts);
		transform = [1, 0, 0, cf.x - cm.x, 0, 1, 0, cf.y - cm.y, 0, 0, 1, cf.z - cm.z, 0, 0, 0, 1];
	}

	const tree = buildFlatNdKdTree(fixedPts, null, 0);
	const movN = movingPts.length;
	const qBuf = new Float64Array(3);
	const stackLo = new Int32Array(64);
	const stackHi = new Int32Array(64);
	const stackDepth = new Int32Array(64);
	const stackMin = new Float64Array(64);

	const p2x = new Float64Array(movN);
	const p2y = new Float64Array(movN);
	const p2z = new Float64Array(movN);
	const n1x = new Float64Array(movN);
	const n1y = new Float64Array(movN);
	const n1z = new Float64Array(movN);
	const resBuf = new Float64Array(movN);
	const absResBuf = new Float64Array(movN);
	const jtj = new Float64Array(36);
	const jtr = new Float64Array(6);
	const sol = new Float64Array(6);

	let upperBoundMm = distStartMm;
	let prevRmse = Number.POSITIVE_INFINITY;
	let lastRmse = Number.POSITIVE_INFINITY;
	let lastMean = Number.POSITIVE_INFINITY;
	let lastMax = 0;
	let lastInliers = 0;
	let iterations = 0;
	let converged = false;

	for (let iter = 1; iter <= maxIters; iter++) {
		if (options?.signal?.aborted) {
			return makeFailedIcp(transform, "Совмещение КЛКТ отменено.", true, lastInliers, iterations);
		}
		iterations = iter;
		const maxDistSq = upperBoundMm * upperBoundMm;
		let pairCount = 0;

		for (let i = 0; i < movN; i++) {
			const mp = movingPts[i];
			const mn = movingNormals[i];
			if (!mp || !mn) continue;
			const q = applyTransformToPoint(transform, mp);
			qBuf[0] = q.x; qBuf[1] = q.y; qBuf[2] = q.z;
			const nn = queryNearestNd(tree, qBuf, maxDistSq, stackLo, stackHi, stackDepth, stackMin);
			if (nn.origIdx < 0) continue;
			const fp = fixedPts[nn.origIdx];
			const fn = fixedNormals[nn.origIdx];
			if (!fp || !fn) continue;
			const rnx = transform[0] * mn.x + transform[1] * mn.y + transform[2] * mn.z;
			const rny = transform[4] * mn.x + transform[5] * mn.y + transform[6] * mn.z;
			const rnz = transform[8] * mn.x + transform[9] * mn.y + transform[10] * mn.z;
			if (rnx * fn.x + rny * fn.y + rnz * fn.z <= normalMinDot) continue;

			p2x[pairCount] = q.x; p2y[pairCount] = q.y; p2z[pairCount] = q.z;
			n1x[pairCount] = fn.x; n1y[pairCount] = fn.y; n1z[pairCount] = fn.z;
			const r = (q.x - fp.x) * fn.x + (q.y - fp.y) * fn.y + (q.z - fp.z) * fn.z;
			resBuf[pairCount] = r;
			absResBuf[pairCount] = Math.abs(r);
			pairCount++;
		}

		if (pairCount < minCount) {
			return makeFailedIcp(transform, "Общей кости на двух КТ слишком мало для надёжного совмещения.", false, pairCount, iterations);
		}

		const medAbs = computeMedianInPlace(absResBuf, pairCount);
		const madCut = madFactor * Math.max(medAbs, 1e-4);

		jtj.fill(0);
		jtr.fill(0);
		let inliers = 0;
		let sumSq = 0;
		let sumAbs = 0;
		let maxAbs = 0;
		for (let k = 0; k < pairCount; k++) {
			const r = resBuf[k] ?? 0;
			const ar = Math.abs(r);
			if (ar > madCut) continue;
			const px = p2x[k] ?? 0; const py = p2y[k] ?? 0; const pz = p2z[k] ?? 0;
			const nx = n1x[k] ?? 0; const ny = n1y[k] ?? 0; const nz = n1z[k] ?? 0;
			const j0 = py * nz - pz * ny;
			const j1 = pz * nx - px * nz;
			const j2 = px * ny - py * nx;
			const j = [j0, j1, j2, nx, ny, nz];
			for (let row = 0; row < 6; row++) {
				const jRow = j[row] ?? 0;
				jtr[row] = (jtr[row] ?? 0) - jRow * r;
				const rowOff = row * 6;
				for (let col = row; col < 6; col++) {
					jtj[rowOff + col] = (jtj[rowOff + col] ?? 0) + jRow * (j[col] ?? 0);
				}
			}
			sumSq += r * r;
			sumAbs += ar;
			if (ar > maxAbs) maxAbs = ar;
			inliers++;
		}

		if (inliers < 6) {
			return makeFailedIcp(transform, "Общей кости на двух КТ слишком мало для надёжного совмещения.", false, inliers, iterations);
		}

		for (let row = 0; row < 6; row++) {
			jtj[row * 6 + row] = (jtj[row * 6 + row] ?? 0) * 1.001 + 1e-9;
			for (let col = row + 1; col < 6; col++) {
				jtj[col * 6 + row] = jtj[row * 6 + col] ?? 0;
			}
		}
		if (!solveLinearSystem6x6(jtj, jtr, sol)) break;

		let wx = sol[0] ?? 0; let wy = sol[1] ?? 0; let wz = sol[2] ?? 0;
		let tx = sol[3] ?? 0; let ty = sol[4] ?? 0; let tz = sol[5] ?? 0;
		const wNorm = Math.hypot(wx, wy, wz);
		const tNorm = Math.hypot(tx, ty, tz);
		if (!Number.isFinite(wNorm) || !Number.isFinite(tNorm)) {
			return makeFailedIcp(transform, "Совмещение двух КТ не сошлось — матрица вырождена.", false, inliers, iterations);
		}
		// Bound each linearized step so small-angle Rodrigues update never shoots points out of KD-tree radius.
		const stepScale = Math.min(
			1.0,
			wNorm > 0.25 ? 0.25 / wNorm : 1.0,
			tNorm > 6.0 ? 6.0 / tNorm : 1.0,
		);
		wx *= stepScale; wy *= stepScale; wz *= stepScale;
		tx *= stepScale; ty *= stepScale; tz *= stepScale;
		const delta = rodriguesMatrix4x4(wx, wy, wz, tx, ty, tz);
		transform = multiplyRigidMatrices4x4(delta, transform);

		const rmse = Math.sqrt(sumSq / inliers);
		const deltaTrans = Math.hypot(tx, ty, tz);
		lastRmse = rmse;
		lastMean = sumAbs / inliers;
		lastMax = maxAbs;
		lastInliers = inliers;

		if (Math.abs(prevRmse - rmse) < rmsChangeConv && deltaTrans < transConv) {
			converged = true;
			break;
		}
		// Decay correspondence bound (`6.0 -> 1.5 mm`) via `0.6` / `0.8` schedule from `compare.pyd::icp`.
		if (upperBoundMm > distEndMm) {
			const nextFactor = rmse < upperBoundMm * P2P_ICP_DECAY_FAST ? P2P_ICP_DECAY_FAST : P2P_ICP_DECAY_STEP;
			upperBoundMm = Math.max(distEndMm, upperBoundMm * nextFactor);
		}
		prevRmse = rmse;
	}

	const det = computeRotationDeterminant(transform);
	const ok = Number.isFinite(lastRmse) && Math.abs(det - 1) < 1e-3;
	return {
		ok,
		transform4x4: transform,
		rmseMm: lastRmse,
		meanErrorMm: lastMean,
		maxInlierErrorMm: lastMax,
		inlierCount: lastInliers,
		iterations,
		converged,
		determinant: det,
		rotationDeg: rotationAngleDegFromMatrix(transform),
		translationMm: { x: transform[3], y: transform[7], z: transform[11] },
		warningRu: ok
			? (lastRmse > 0.8 ? `Совмещение неточное (остаток ${lastRmse.toFixed(1).replace(".", ",")} мм): проверьте на срезах.` : null)
			: "Совмещение двух КТ не сошлось — проверьте перекрытие областей.",
		aborted: false,
	};
}

/**
 * Evaluates point-to-plane RMSE residual (`compare.pyd::residual` / `fit_error`):
 * `distUpperBound = 1.5 mm`, `dot > 0.3`, `minCount = 200`, MAD `2.5 * median(|r|)` capped at `0.6 mm`.
 */
export function computePointToPlaneResidualRmseMm(
	fixedPts: readonly Point3D[],
	fixedNormals: readonly Point3D[],
	movingPts: readonly Point3D[],
	movingNormals: readonly Point3D[],
	transform: RigidMatrix4x4,
	options?: PointToPlaneResidualOptions,
): number | null {
	const minCount = Math.max(6, Math.floor(options?.minCount ?? P2P_ICP_MIN_COUNT));
	if (fixedPts.length < minCount || movingPts.length < minCount) return null;
	const maxDistSq = Math.pow(options?.distUpperBoundMm ?? P2P_ICP_DIST_END_MM, 2);
	const minDot = options?.normalMinDot ?? DEFAULT_ICP_NORMAL_MIN_DOT;
	const madFactor = options?.madFactor ?? P2P_ICP_MAD_FACTOR;
	const madCap = options?.madCapMm ?? P2P_RESIDUAL_MAD_CAP_MM;

	const tree = buildFlatNdKdTree(fixedPts, null, 0);
	const qBuf = new Float64Array(3);
	const stackLo = new Int32Array(64);
	const stackHi = new Int32Array(64);
	const stackDepth = new Int32Array(64);
	const stackMin = new Float64Array(64);
	const absRes = new Float64Array(movingPts.length);
	let pairCount = 0;

	for (let i = 0; i < movingPts.length; i++) {
		const mp = movingPts[i];
		const mn = movingNormals[i];
		if (!mp || !mn) continue;
		const q = applyTransformToPoint(transform, mp);
		qBuf[0] = q.x; qBuf[1] = q.y; qBuf[2] = q.z;
		const nn = queryNearestNd(tree, qBuf, maxDistSq, stackLo, stackHi, stackDepth, stackMin);
		if (nn.origIdx < 0) continue;
		const fp = fixedPts[nn.origIdx];
		const fn = fixedNormals[nn.origIdx];
		if (!fp || !fn) continue;
		const rnx = transform[0] * mn.x + transform[1] * mn.y + transform[2] * mn.z;
		const rny = transform[4] * mn.x + transform[5] * mn.y + transform[6] * mn.z;
		const rnz = transform[8] * mn.x + transform[9] * mn.y + transform[10] * mn.z;
		if (rnx * fn.x + rny * fn.y + rnz * fn.z <= minDot) continue;
		absRes[pairCount++] = Math.abs((q.x - fp.x) * fn.x + (q.y - fp.y) * fn.y + (q.z - fp.z) * fn.z);
	}
	if (pairCount < minCount) return null;

	const med = computeMedianInPlace(absRes, pairCount);
	const cut = Math.min(madCap, madFactor * Math.max(med, 1e-4));
	let sumSq = 0;
	let kept = 0;
	for (let i = 0; i < pairCount; i++) {
		const r = absRes[i] ?? 0;
		if (r <= cut) {
			sumSq += r * r;
			kept++;
		}
	}
	return kept > 0 ? Math.sqrt(sumSq / kept) : null;
}

// ─── Weighted Affine Volumetric Huber-NCC (`cmp3d.pyd::fit` + `bone_fit`) ─────

interface VolumeTrilinearSampler {
	readonly data: Int16Array;
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly stride: number;
	readonly ox: number;
	readonly oy: number;
	readonly oz: number;
	readonly invSx: number;
	readonly invSy: number;
	readonly invSz: number;
}

function makeTrilinearSampler(volume: CbctVoxelVolume & { data: Int16Array }): VolumeTrilinearSampler {
	return {
		data: volume.data,
		width: volume.dimensions.width,
		height: volume.dimensions.height,
		depth: volume.dimensions.depth,
		stride: volume.dimensions.width * volume.dimensions.height,
		ox: Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0,
		oy: Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0,
		oz: Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0,
		invSx: 1 / volume.spacingMm.x,
		invSy: 1 / volume.spacingMm.y,
		invSz: 1 / volume.spacingMm.z,
	};
}

function sampleTrilinear(s: VolumeTrilinearSampler, wx: number, wy: number, wz: number, lim: IntensityLimits): number {
	const gx = (wx - s.ox) * s.invSx;
	const gy = (wy - s.oy) * s.invSy;
	const gz = (wz - s.oz) * s.invSz;
	if (gx < 0 || gy < 0 || gz < 0 || gx > s.width - 1 || gy > s.height - 1 || gz > s.depth - 1) return Number.NaN;
	const x0 = Math.floor(gx); const y0 = Math.floor(gy); const z0 = Math.floor(gz);
	const x1 = x0 + 1 < s.width ? x0 + 1 : x0;
	const y1 = y0 + 1 < s.height ? y0 + 1 : y0;
	const z1 = z0 + 1 < s.depth ? z0 + 1 : z0;
	const fx = gx - x0; const fy = gy - y0; const fz = gz - z0;
	const d = s.data;
	const z0o = z0 * s.stride; const z1o = z1 * s.stride;
	const y0o = y0 * s.width; const y1o = y1 * s.width;
	const c000 = d[z0o + y0o + x0] ?? -1024; const c100 = d[z0o + y0o + x1] ?? -1024;
	const c010 = d[z0o + y1o + x0] ?? -1024; const c110 = d[z0o + y1o + x1] ?? -1024;
	const c001 = d[z1o + y0o + x0] ?? -1024; const c101 = d[z1o + y0o + x1] ?? -1024;
	const c011 = d[z1o + y1o + x0] ?? -1024; const c111 = d[z1o + y1o + x1] ?? -1024;
	if (
		c000 > lim.hi || c100 > lim.hi || c010 > lim.hi || c110 > lim.hi ||
		c001 > lim.hi || c101 > lim.hi || c011 > lim.hi || c111 > lim.hi
	) {
		return Number.NaN;
	}
	const ofx = 1 - fx; const ofy = 1 - fy;
	const i0 = (c000 * ofx + c100 * fx) * ofy + (c010 * ofx + c110 * fx) * fy;
	const i1 = (c001 * ofx + c101 * fx) * ofy + (c011 * ofx + c111 * fx) * fy;
	const v = i0 * (1 - fz) + i1 * fz;
	return v < lim.lo - Math.abs(lim.hi - lim.lo) * 0.5 ? Number.NaN : v;
}

function computeWeightedAffineNcc(
	fVal: Float64Array,
	mVal: Float64Array,
	wBuf: Float64Array,
	valid: Uint8Array,
	count: number,
): { a: number; b: number; ncc: number; rmse: number; validCount: number } {
	let wSum = 0; let sumF = 0; let sumM = 0; let validCount = 0;
	for (let i = 0; i < count; i++) {
		if (valid[i] !== 1) continue;
		const w = wBuf[i] ?? 1;
		if (w <= 0) continue;
		wSum += w; sumF += w * (fVal[i] ?? 0); sumM += w * (mVal[i] ?? 0);
		validCount++;
	}
	if (validCount < 2 || wSum <= 1e-12) {
		return { a: 1, b: 0, ncc: 0, rmse: Number.POSITIVE_INFINITY, validCount };
	}
	const meanF = sumF / wSum;
	const meanM = sumM / wSum;
	let varF = 0; let varM = 0; let cov = 0;
	for (let i = 0; i < count; i++) {
		if (valid[i] !== 1) continue;
		const w = wBuf[i] ?? 1;
		if (w <= 0) continue;
		const df = (fVal[i] ?? 0) - meanF;
		const dm = (mVal[i] ?? 0) - meanM;
		varF += w * df * df; varM += w * dm * dm; cov += w * df * dm;
	}
	const denom = Math.sqrt(varF * varM);
	const ncc = denom > 1e-9 ? cov / denom : 0;
	const rawGain = varM > 1e-9 ? cov / varM : 1;
	const a = Math.max(HUBER_NCC_GAIN_MIN, Math.min(HUBER_NCC_GAIN_MAX, Number.isFinite(rawGain) ? rawGain : 1));
	const b = meanF - a * meanM;
	let errSq = 0;
	for (let i = 0; i < count; i++) {
		if (valid[i] !== 1) continue;
		const w = wBuf[i] ?? 1;
		if (w <= 0) continue;
		const e = a * (mVal[i] ?? 0) + b - (fVal[i] ?? 0);
		errSq += w * e * e;
	}
	return { a, b, ncc, rmse: Math.sqrt(errSq / wSum), validCount };
}

function makeCenteredDelta(center: Point3D, wx: number, wy: number, wz: number, tx: number, ty: number, tz: number): RigidMatrix4x4 {
	const r = rodriguesMatrix4x4(wx, wy, wz, 0, 0, 0);
	return [
		r[0], r[1], r[2], center.x + tx - (r[0] * center.x + r[1] * center.y + r[2] * center.z),
		r[4], r[5], r[6], center.y + ty - (r[4] * center.x + r[5] * center.y + r[6] * center.z),
		r[8], r[9], r[10], center.z + tz - (r[8] * center.x + r[9] * center.y + r[10] * center.z),
		0, 0, 0, 1,
	];
}

function makeFailedVolumetric(
	transform: RigidMatrix4x4,
	warningRu: string,
	tStart: number,
	sampleCount: number,
	ramBytes: number,
	levelsMm: readonly number[],
	aborted = false,
): VolumetricRefineResult {
	return {
		ok: false,
		transform4x4: transform,
		nccBefore: 0,
		nccAfter: 0,
		rmseHuBefore: Number.POSITIVE_INFINITY,
		rmseHuAfter: Number.POSITIVE_INFINITY,
		sampleCount,
		iterations: 0,
		converged: false,
		improved: false,
		levelsUsedMm: levelsMm,
		durationMs: nowMs() - tStart,
		workingMemoryBytes: ramBytes,
		determinant: computeRotationDeterminant(transform),
		rotationDeg: rotationAngleDegFromMatrix(transform),
		translationMm: { x: transform[3], y: transform[7], z: transform[11] },
		aborted,
		warningRu,
	};
}

/**
 * Volumetric 6-DoF Gauss-Newton refiner using **Huber-weighted** affine intensity normalization
 * (clipped `[0.3, 3.0]`), adaptive `bone_lims`/`tooth_lims` (invariant to `α*I + β` scanner drift),
 * `MAD_SCALE = 1.4826`, analytical central-difference trilinear gradients, `diag*1e-3 + I*1e-9`,
 * and up to `24_000` sampled voxels directly over `Int16Array` (zero full-volume copy).
 */
export function refineVolumetricHuberNccAffine(
	fixedVolume: CbctVoxelVolume | null | undefined,
	movingVolume: CbctVoxelVolume | null | undefined,
	options?: VolumetricHuberNccOptions,
): VolumetricRefineResult {
	const tStart = nowMs();
	const initialTransform = options?.initialTransform ?? createIdentityMatrix4x4();
	const levelsFallback: readonly number[] = [1.5, 0.8];
	if (options?.signal?.aborted) {
		return makeFailedVolumetric(initialTransform, "Точная доводка совмещения отменена.", tStart, 0, 0, levelsFallback, true);
	}
	if (!isValidInt16Volume(fixedVolume) || !isValidInt16Volume(movingVolume)) {
		return makeFailedVolumetric(initialTransform, "Недостаточно данных КЛКТ для точной доводки совмещения.", tStart, 0, 0, levelsFallback);
	}

	const fixedLevels = computeAdaptiveTissueLevels(fixedVolume.data, { dimensions: fixedVolume.dimensions, maxSamples: 100_000 });
	const movingLevels = computeAdaptiveTissueLevels(movingVolume.data, { dimensions: movingVolume.dimensions, maxSamples: 100_000 });
	const limitFn = options?.limitMode === "tooth" ? computeAdaptiveToothLimits : computeAdaptiveBoneLimits;
	const fixedLimits = options?.fixedLimits ?? limitFn(fixedLevels);
	const movingLimits = options?.movingLimits ?? limitFn(movingLevels);
	const boneThr = options?.boneThresholdHu !== undefined && fixedVolume.minHU < options.boneThresholdHu && fixedVolume.maxHU > options.boneThresholdHu
		? options.boneThresholdHu
		: fixedLevels.bone;

	const maxSamples = Math.max(60, Math.min(HUBER_NCC_HARD_MAX_SAMPLES, Math.floor(options?.maxSamples ?? HUBER_NCC_DEFAULT_MAX_SAMPLES)));
	const huberK = options?.huberK !== undefined && Number.isFinite(options.huberK) && options.huberK > 0
		? options.huberK
		: HUBER_NCC_BONE_FIT_K;
	const minOverlap = Math.max(60, Math.floor(options?.minOverlapSamples ?? Math.min(HUBER_NCC_MIN_OVERLAP_SAMPLES, maxSamples)));
	const cloud = sampleBoneSurfaceWithNormals(fixedVolume, boneThr, maxSamples, options?.signal);
	if (options?.signal?.aborted) {
		return makeFailedVolumetric(initialTransform, "Точная доводка совмещения отменена.", tStart, 0, 0, levelsFallback, true);
	}
	const sampleCount = cloud.points.length;
	const levelsUsedMm: readonly number[] = options?.pyramidLevelsMm && options.pyramidLevelsMm.length > 0
		? options.pyramidLevelsMm.slice().sort((a, b) => b - a)
		: (sampleCount > 6000 ? [4.0, 1.5, 0.8] : [1.5, 0.8]);

	const px = new Float64Array(sampleCount);
	const py = new Float64Array(sampleCount);
	const pz = new Float64Array(sampleCount);
	const fVal = new Float64Array(sampleCount);
	const mVal = new Float64Array(sampleCount);
	const gx = new Float64Array(sampleCount);
	const gy = new Float64Array(sampleCount);
	const gz = new Float64Array(sampleCount);
	const wBuf = new Float64Array(sampleCount);
	const rBuf = new Float64Array(sampleCount);
	const absRBuf = new Float64Array(sampleCount);
	const valid = new Uint8Array(sampleCount);
	const jtj = new Float64Array(36);
	const jtr = new Float64Array(6);
	const sol = new Float64Array(6);
	const jRow = new Float64Array(6);
	const ramBytes = sampleCount * (11 * 8 + 1) + 48 * 8;

	if (sampleCount < minOverlap) {
		return makeFailedVolumetric(initialTransform, "Общей кости на двух КТ слишком мало.", tStart, sampleCount, ramBytes, levelsUsedMm);
	}
	for (let i = 0; i < sampleCount; i++) {
		const p = cloud.points[i];
		px[i] = p ? p.x : 0; py[i] = p ? p.y : 0; pz[i] = p ? p.z : 0;
	}

	const fSampler = makeTrilinearSampler(fixedVolume);
	const mSampler = makeTrilinearSampler(movingVolume);
	const initS = invertRigidMatrix4x4(initialTransform);
	let currentS = initS;

	const evalMetrics = (sMat: RigidMatrix4x4) => {
		wBuf.fill(1);
		for (let i = 0; i < sampleCount; i++) {
			const fx = px[i] ?? 0; const fy = py[i] ?? 0; const fz = pz[i] ?? 0;
			const fv = sampleTrilinear(fSampler, fx, fy, fz, fixedLimits);
			if (!Number.isFinite(fv)) { valid[i] = 0; continue; }
			const q = applyTransformToPoint(sMat, { x: fx, y: fy, z: fz });
			const mv = sampleTrilinear(mSampler, q.x, q.y, q.z, movingLimits);
			if (!Number.isFinite(mv)) { valid[i] = 0; continue; }
			fVal[i] = fv; mVal[i] = mv; valid[i] = 1;
		}
		return computeWeightedAffineNcc(fVal, mVal, wBuf, valid, sampleCount);
	};

	const before = evalMetrics(initS);
	if (before.validCount < minOverlap) {
		return makeFailedVolumetric(initialTransform, "Области двух КЛКТ слабо перекрываются для точной доводки.", tStart, sampleCount, ramBytes, levelsUsedMm);
	}

	const maxItersPerLevel = Math.max(1, Math.min(40, Math.floor(options?.maxIterationsPerLevel ?? 30)));
	let totalIterations = 0;
	let converged = false;

	for (const levMm of levelsUsedMm) {
		if (options?.signal?.aborted) {
			return makeFailedVolumetric(invertRigidMatrix4x4(currentS), "Точная доводка совмещения отменена.", tStart, sampleCount, ramBytes, levelsUsedMm, true);
		}
		const gradStep = Math.max(0.4, Math.min(2.0, levMm * 0.5));
		const inv2Step = 1 / (2 * gradStep);
		const maxTrans = Math.max(0.5, levMm * 1.25);

		for (let i = 0; i < sampleCount; i++) {
			fVal[i] = sampleTrilinear(fSampler, px[i] ?? 0, py[i] ?? 0, pz[i] ?? 0, fixedLimits);
		}

		for (let iter = 0; iter < maxItersPerLevel; iter++) {
			if (options?.signal?.aborted) {
				return makeFailedVolumetric(invertRigidMatrix4x4(currentS), "Точная доводка совмещения отменена.", tStart, sampleCount, ramBytes, levelsUsedMm, true);
			}
			totalIterations++;
			let validCount = 0; let cx = 0; let cy = 0; let cz = 0;
			for (let i = 0; i < sampleCount; i++) {
				const fv = fVal[i] ?? Number.NaN;
				if (!Number.isFinite(fv)) { valid[i] = 0; continue; }
				const q = applyTransformToPoint(currentS, { x: px[i] ?? 0, y: py[i] ?? 0, z: pz[i] ?? 0 });
				const mv = sampleTrilinear(mSampler, q.x, q.y, q.z, movingLimits);
				const xp = sampleTrilinear(mSampler, q.x + gradStep, q.y, q.z, movingLimits);
				const xm = sampleTrilinear(mSampler, q.x - gradStep, q.y, q.z, movingLimits);
				const yp = sampleTrilinear(mSampler, q.x, q.y + gradStep, q.z, movingLimits);
				const ym = sampleTrilinear(mSampler, q.x, q.y - gradStep, q.z, movingLimits);
				const zp = sampleTrilinear(mSampler, q.x, q.y, q.z + gradStep, movingLimits);
				const zm = sampleTrilinear(mSampler, q.x, q.y, q.z - gradStep, movingLimits);
				if (!Number.isFinite(mv) || !Number.isFinite(xp) || !Number.isFinite(xm) || !Number.isFinite(yp) || !Number.isFinite(ym) || !Number.isFinite(zp) || !Number.isFinite(zm)) {
					valid[i] = 0; continue;
				}
				mVal[i] = mv;
				gx[i] = (xp - xm) * inv2Step; gy[i] = (yp - ym) * inv2Step; gz[i] = (zp - zm) * inv2Step;
				valid[i] = 1; wBuf[i] = 1;
				cx += q.x; cy += q.y; cz += q.z; validCount++;
			}
			if (validCount < minOverlap) break;
			const center: Point3D = { x: cx / validCount, y: cy / validCount, z: cz / validCount };

			// 1st pass unweighted affine fit -> Huber IRLS weights -> 2nd pass Huber-weighted affine fit
			const roughAff = computeWeightedAffineNcc(fVal, mVal, wBuf, valid, sampleCount);
			let absCount = 0;
			for (let i = 0; i < sampleCount; i++) {
				if (valid[i] !== 1) continue;
				const err = roughAff.a * (mVal[i] ?? 0) + roughAff.b - (fVal[i] ?? 0);
				rBuf[i] = err; absRBuf[absCount++] = Math.abs(err);
			}
			const sScale = Math.max(HUBER_MAD_SCALE * computeMedianInPlace(absRBuf, absCount), 1e-6);
			const hCut = huberK * sScale;
			for (let i = 0; i < sampleCount; i++) {
				if (valid[i] !== 1) continue;
				const absE = Math.abs(rBuf[i] ?? 0);
				wBuf[i] = absE > 1e-6 ? Math.min(1.0, hCut / absE) : 1.0;
			}
			const aff = computeWeightedAffineNcc(fVal, mVal, wBuf, valid, sampleCount);
			jtj.fill(0); jtr.fill(0);
			let baseLoss = 0;
			for (let i = 0; i < sampleCount; i++) {
				if (valid[i] !== 1) continue;
				const err = aff.a * (mVal[i] ?? 0) + aff.b - (fVal[i] ?? 0);
				const absE = Math.abs(err);
				const w = absE > 1e-6 ? Math.min(1.0, hCut / absE) : 1.0;
				baseLoss += absE <= hCut ? 0.5 * err * err : hCut * (absE - 0.5 * hCut);
				const q = applyTransformToPoint(currentS, { x: px[i] ?? 0, y: py[i] ?? 0, z: pz[i] ?? 0 });
				const rx = q.x - center.x; const ry = q.y - center.y; const rz = q.z - center.z;
				const gxi = aff.a * (gx[i] ?? 0); const gyi = aff.a * (gy[i] ?? 0); const gzi = aff.a * (gz[i] ?? 0);
				jRow[0] = ry * gzi - rz * gyi; jRow[1] = rz * gxi - rx * gzi; jRow[2] = rx * gyi - ry * gxi;
				jRow[3] = gxi; jRow[4] = gyi; jRow[5] = gzi;
				for (let r = 0; r < 6; r++) {
					const wr = w * (jRow[r] ?? 0);
					jtr[r] = (jtr[r] ?? 0) - wr * err;
					const ro = r * 6;
					for (let c = r; c < 6; c++) jtj[ro + c] = (jtj[ro + c] ?? 0) + wr * (jRow[c] ?? 0);
				}
			}
			for (let r = 0; r < 6; r++) {
				jtj[r * 6 + r] = (jtj[r * 6 + r] ?? 0) * 1.001 + 1e-9;
				for (let c = r + 1; c < 6; c++) jtj[c * 6 + r] = jtj[r * 6 + c] ?? 0;
			}
			if (!solveLinearSystem6x6(jtj, jtr, sol)) break;
			let wx = sol[0] ?? 0; let wy = sol[1] ?? 0; let wz = sol[2] ?? 0;
			let tx = sol[3] ?? 0; let ty = sol[4] ?? 0; let tz = sol[5] ?? 0;
			const wNorm = Math.hypot(wx, wy, wz);
			const tNorm = Math.hypot(tx, ty, tz);
			if (tNorm < HUBER_NCC_TRANS_CONV_MM && wNorm < HUBER_NCC_ROT_CONV_RAD) { converged = true; break; }
			const clamp = Math.min(1.0, wNorm > HUBER_NCC_STEP_CAP_RAD ? HUBER_NCC_STEP_CAP_RAD / wNorm : 1.0, tNorm > maxTrans ? maxTrans / tNorm : 1.0);
			wx *= clamp; wy *= clamp; wz *= clamp; tx *= clamp; ty *= clamp; tz *= clamp;

			let accepted: RigidMatrix4x4 | null = null;
			for (const alpha of [1.0, 0.5, 0.25]) {
				const candS = multiplyRigidMatrices4x4(makeCenteredDelta(center, wx * alpha, wy * alpha, wz * alpha, tx * alpha, ty * alpha, tz * alpha), currentS);
				let candLoss = 0; let candValid = 0;
				for (let i = 0; i < sampleCount; i++) {
					if (valid[i] !== 1) continue;
					const q = applyTransformToPoint(candS, { x: px[i] ?? 0, y: py[i] ?? 0, z: pz[i] ?? 0 });
					const mv = sampleTrilinear(mSampler, q.x, q.y, q.z, movingLimits);
					if (!Number.isFinite(mv)) continue;
					const err = aff.a * mv + aff.b - (fVal[i] ?? 0);
					const absE = Math.abs(err);
					candLoss += absE <= hCut ? 0.5 * err * err : hCut * (absE - 0.5 * hCut);
					candValid++;
				}
				if (candValid >= validCount * 0.9 && candLoss / candValid < baseLoss / validCount - 1e-6) {
					accepted = candS;
					if (Math.hypot(tx * alpha, ty * alpha, tz * alpha) < HUBER_NCC_TRANS_CONV_MM && Math.hypot(wx * alpha, wy * alpha, wz * alpha) < HUBER_NCC_ROT_CONV_RAD) converged = true;
					break;
				}
			}
			if (!accepted) { converged = true; break; }
			currentS = accepted;
			if (converged) break;
		}
	}

	const after = evalMetrics(currentS);
	const improved = after.validCount >= minOverlap && (after.ncc > before.ncc + 1e-4 || after.rmse < before.rmse - 0.5);
	const finalT = improved ? invertRigidMatrix4x4(currentS) : initialTransform;
	const det = computeRotationDeterminant(finalT);
	return {
		ok: Math.abs(det - 1) < 1e-3 && Number.isFinite(improved ? after.ncc : before.ncc),
		transform4x4: finalT,
		nccBefore: before.ncc,
		nccAfter: improved ? after.ncc : before.ncc,
		rmseHuBefore: before.rmse,
		rmseHuAfter: improved ? after.rmse : before.rmse,
		sampleCount,
		iterations: totalIterations,
		converged,
		improved,
		levelsUsedMm,
		durationMs: nowMs() - tStart,
		workingMemoryBytes: ramBytes,
		determinant: det,
		rotationDeg: rotationAngleDegFromMatrix(finalT),
		translationMm: { x: finalT[3], y: finalT[7], z: finalT[11] },
		aborted: false,
		warningRu: null,
	};
}

// ─── 6D Surface Distance Map (`cmp3d.pyd::distance` + `_hidden`) ──────────────

/**
 * Computes signed surface distance via 6D KD-Tree `[P, SIDE * N]` (`SIDE = 2.0 mm`, `FAR = 12.0 mm`),
 * transitioning from normal-projected distance to Euclidean norm when `d < 1.5 mm`, and masking
 * thin bone walls (`< 1.5 mm`) and out-of-field points as `NaN`.
 */
export function computeSurfaceDistance6D(
	fixedPts: readonly Point3D[],
	fixedNormals: readonly Point3D[],
	movingPts: readonly Point3D[],
	movingNormals: readonly Point3D[],
	options?: SurfaceDistance6DOptions,
): SurfaceDistance6DResult {
	const count = fixedPts.length;
	const distancesMm = new Float32Array(count);
	distancesMm.fill(Number.NaN);
	if (count === 0 || movingPts.length === 0 || fixedNormals.length !== count || movingNormals.length !== movingPts.length) {
		return { distancesMm, validCount: 0, maskedThinCount: 0, maskedOutOfFieldCount: count, rmseMm: Number.NaN, meanAbsMm: Number.NaN };
	}

	const sideW = options?.sideWeightMm ?? SURFACE_DISTANCE_SIDE_WEIGHT_MM;
	const farSq = Math.pow(options?.farLimitMm ?? SURFACE_DISTANCE_FAR_MM, 2);
	const thinCut = options?.thinWallCutoffMm ?? THIN_BONE_WALL_MM;
	const tree = buildFlatNdKdTree(movingPts, movingNormals, sideW);
	const qBuf = new Float64Array(6);
	const stackLo = new Int32Array(64);
	const stackHi = new Int32Array(64);
	const stackDepth = new Int32Array(64);
	const stackMin = new Float64Array(64);

	let validCount = 0; let maskedThinCount = 0; let maskedOutOfFieldCount = 0;
	let sumSq = 0; let sumAbs = 0;
	for (let i = 0; i < count; i++) {
		const fp = fixedPts[i];
		const fn = fixedNormals[i];
		if (!fp || !fn) { maskedOutOfFieldCount++; continue; }
		if (options?.movingInFieldMask && (options.movingInFieldMask[i] ?? 0) === 0) {
			maskedOutOfFieldCount++; continue;
		}
		if (options?.fixedThicknessMm && (options.fixedThicknessMm[i] ?? Number.POSITIVE_INFINITY) < thinCut) {
			maskedThinCount++; continue;
		}
		qBuf[0] = fp.x; qBuf[1] = fp.y; qBuf[2] = fp.z;
		qBuf[3] = fn.x * sideW; qBuf[4] = fn.y * sideW; qBuf[5] = fn.z * sideW;
		const nn = queryNearestNd(tree, qBuf, farSq, stackLo, stackHi, stackDepth, stackMin);
		if (nn.origIdx < 0) { maskedOutOfFieldCount++; continue; }
		const mp = movingPts[nn.origIdx];
		if (!mp) { maskedOutOfFieldCount++; continue; }
		const dx = mp.x - fp.x; const dy = mp.y - fp.y; const dz = mp.z - fp.z;
		const euclid = Math.hypot(dx, dy, dz);
		const normalProj = dx * fn.x + dy * fn.y + dz * fn.z;
		// Transition from normal projection to signed Euclidean distance within 1.5 mm (`cmp3d.pyd::distance`).
		const signed = euclid < THIN_BONE_WALL_MM ? (normalProj >= 0 ? euclid : -euclid) : normalProj;
		distancesMm[i] = signed;
		sumSq += signed * signed;
		sumAbs += Math.abs(signed);
		validCount++;
	}
	return {
		distancesMm,
		validCount,
		maskedThinCount,
		maskedOutOfFieldCount,
		rmseMm: validCount > 0 ? Math.sqrt(sumSq / validCount) : Number.NaN,
		meanAbsMm: validCount > 0 ? sumAbs / validCount : Number.NaN,
	};
}

// ─── Combined Registration Pipeline Helper for `cbctCompareEngine.ts` ─────────

export function refineWithPointToPlaneAndHuberNcc(
	fixedVolume: CbctVoxelVolume,
	movingVolume: CbctVoxelVolume,
	options?: RefinePipelineOptions,
): RefinePipelineResult {
	const boneThresholdHu = options?.boneThresholdHu ?? DEFAULT_COMPARE_BONE_THRESHOLD_HU;
	const maxSurfPts = options?.maxSurfacePoints ?? HARD_MAX_SURFACE_POINTS;
	const minP2pCount = options?.minP2pCount ?? P2P_ICP_MIN_COUNT;
	const signal = options?.signal;

	options?.onStep?.("surface_fixed");
	const rawFixed = sampleBoneSurfaceWithNormals(fixedVolume, boneThresholdHu, maxSurfPts, signal);
	if (signal?.aborted) {
		const abortedIcp = makeFailedIcp(createIdentityMatrix4x4(), "Совмещение остановлено.", true);
		return { ok: false, aborted: true, transform4x4: abortedIcp.transform4x4, registrationMethod: "point_to_plane_icp", residualRmseMm: null, inlierCount: 0, rotationDeg: 0, translationMm: { x: 0, y: 0, z: 0 }, improvedByVolumetric: false, icp: abortedIcp, volumetric: null, warningRu: abortedIcp.warningRu };
	}

	options?.onStep?.("surface_moving");
	const rawMoving = sampleBoneSurfaceWithNormals(movingVolume, boneThresholdHu, maxSurfPts, signal);
	if (signal?.aborted) {
		const abortedIcp = makeFailedIcp(createIdentityMatrix4x4(), "Совмещение остановлено.", true);
		return { ok: false, aborted: true, transform4x4: abortedIcp.transform4x4, registrationMethod: "point_to_plane_icp", residualRmseMm: null, inlierCount: 0, rotationDeg: 0, translationMm: { x: 0, y: 0, z: 0 }, improvedByVolumetric: false, icp: abortedIcp, volumetric: null, warningRu: abortedIcp.warningRu };
	}

	const fixedCloud = options?.filterSurface ? options.filterSurface(rawFixed, "fixed") : rawFixed;
	const movingCloud = options?.filterSurface ? options.filterSurface(rawMoving, "moving") : rawMoving;
	if (!fixedCloud || !movingCloud || fixedCloud.points.length < 3 || movingCloud.points.length < 3) {
		const failed = makeFailedIcp(createIdentityMatrix4x4(), "Общей кости для выбранной области недостаточно для совмещения.");
		return { ok: false, aborted: false, transform4x4: failed.transform4x4, registrationMethod: "point_to_plane_icp", residualRmseMm: null, inlierCount: 0, rotationDeg: 0, translationMm: { x: 0, y: 0, z: 0 }, improvedByVolumetric: false, icp: failed, volumetric: null, warningRu: failed.warningRu };
	}

	options?.onStep?.("icp");
	let icp: IcpRegistrationResult;
	let usedPointToPlane = false;
	if (fixedCloud.points.length >= minP2pCount && movingCloud.points.length >= minP2pCount) {
		const p2p = runPointToPlaneIcpScheduled(fixedCloud.points, fixedCloud.normals, movingCloud.points, movingCloud.normals, { minCount: minP2pCount, signal });
		if (signal?.aborted || p2p.aborted) {
			return { ok: false, aborted: true, transform4x4: createIdentityMatrix4x4(), registrationMethod: "point_to_plane_icp", residualRmseMm: null, inlierCount: 0, rotationDeg: 0, translationMm: { x: 0, y: 0, z: 0 }, improvedByVolumetric: false, icp: p2p, volumetric: null, warningRu: "Совмещение остановлено." };
		}
		if (p2p.ok) {
			icp = p2p;
			usedPointToPlane = true;
		} else {
			icp = computeRigidRegistrationIcp(fixedCloud.points, movingCloud.points, { fixedNormals: fixedCloud.normals, movingNormals: movingCloud.normals, signal });
		}
	} else {
		icp = computeRigidRegistrationIcp(fixedCloud.points, movingCloud.points, { fixedNormals: fixedCloud.normals, movingNormals: movingCloud.normals, signal });
	}
	if (signal?.aborted || icp.aborted) {
		return { ok: false, aborted: true, transform4x4: createIdentityMatrix4x4(), registrationMethod: usedPointToPlane ? "point_to_plane_icp" : "horn_icp", residualRmseMm: null, inlierCount: 0, rotationDeg: 0, translationMm: { x: 0, y: 0, z: 0 }, improvedByVolumetric: false, icp, volumetric: null, warningRu: "Совмещение остановлено." };
	}
	if (!icp.ok) {
		return { ok: false, aborted: false, transform4x4: icp.transform4x4, registrationMethod: usedPointToPlane ? "point_to_plane_icp" : "horn_icp", residualRmseMm: null, inlierCount: icp.inlierCount, rotationDeg: icp.rotationDeg, translationMm: icp.translationMm, improvedByVolumetric: false, icp, volumetric: null, warningRu: icp.warningRu };
	}

	let bestTransform = icp.transform4x4;
	let volumetric: VolumetricRefineResult | null = null;
	let improvedByVolumetric = false;

	if (!options?.skipVolumetricRefine) {
		options?.onStep?.("volumetric");
		volumetric = refineVolumetricHuberNccAffine(fixedVolume, movingVolume, {
			initialTransform: icp.transform4x4,
			boneThresholdHu,
			maxSamples: options?.maxVolumetricSamples ?? HUBER_NCC_DEFAULT_MAX_SAMPLES,
			huberK: HUBER_NCC_BONE_FIT_K,
			signal,
		});
		if (signal?.aborted || volumetric.aborted) {
			return { ok: false, aborted: true, transform4x4: createIdentityMatrix4x4(), registrationMethod: usedPointToPlane ? "point_to_plane_icp" : "horn_icp", residualRmseMm: null, inlierCount: 0, rotationDeg: 0, translationMm: { x: 0, y: 0, z: 0 }, improvedByVolumetric: false, icp, volumetric, warningRu: "Совмещение остановлено." };
		}
		if (volumetric.ok && volumetric.improved) {
			bestTransform = volumetric.transform4x4;
			improvedByVolumetric = true;
		}
	}

	const postResidual = computePointToPlaneResidualRmseMm(
		fixedCloud.points,
		fixedCloud.normals,
		movingCloud.points,
		movingCloud.normals,
		bestTransform,
		{ minCount: Math.min(minP2pCount, fixedCloud.points.length, movingCloud.points.length) },
	);
	const residualRmseMm = postResidual ?? (Number.isFinite(icp.rmseMm) ? icp.rmseMm : null);
	const registrationMethod: CompareRegistrationMethod = usedPointToPlane
		? (improvedByVolumetric ? "point_to_plane_huber_ncc" : "point_to_plane_icp")
		: (improvedByVolumetric ? "horn_icp_huber_ncc" : "horn_icp");

	return {
		ok: true,
		aborted: false,
		transform4x4: bestTransform,
		registrationMethod,
		residualRmseMm,
		inlierCount: icp.inlierCount,
		rotationDeg: improvedByVolumetric && volumetric ? volumetric.rotationDeg : icp.rotationDeg,
		translationMm: improvedByVolumetric && volumetric ? volumetric.translationMm : icp.translationMm,
		improvedByVolumetric,
		icp,
		volumetric,
		warningRu: icp.warningRu,
	};
}
