/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
 *
 * cbctToothAxisSegmentation.ts — 3D Tooth Segmentation, Metal Exclusion,
 * Crown–Root Long Axis (PCA / Jacobi 3×3), and Multi-Seed Watershed Separation.
 *
 * Parity with Oraxis CT `teethaxes.pyd` + `teethseg.pyd` + `teethshed.pyd`:
 * - Operates strictly inside a compact local ROI bbox around seed(s) (default ±10×10×14 mm) —
 *   zero full-volume mask allocations (4 GB RAM / HDD safe).
 * - Separates dense metal restorations/posts/implants (`>= metalThresholdHu`, default 3000 HU)
 *   so glare/crowns cannot hijack the long axis or merge adjacent teeth.
 * - Computes exact 3D covariance matrix & Jacobi 3×3 symmetric eigendecomposition
 *   yielding crown–root `longAxisUnit`, physical tooth length, transverse widths,
 *   tilt from vertical Z (deg), and volume (mm³).
 * - Supports multi-seed geodesic watershed separation (`segmentAdjacentTeethWatershed`)
 *   so densely contacting teeth split cleanly without cross-bleeding.
 * - Optional metal-glare penalty suppression (`excludeMetalGlare`) derived from MIT Oraxis CT
 *   (`cbctMetalGlareMath.ts`) to prevent metallic halo streaks from gluing adjacent crowns.
 * - Zero UI dependencies, zero external deps, explicit AbortSignal & budget caps.
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import { computeMetalGlarePenaltyMap, type MetalGlarePenaltyMap } from "./cbctMetalGlareMath";

export const DEFAULT_TOOTH_MIN_HU = 600;
export const DEFAULT_TOOTH_METAL_HU = 3000;
/** Oraxis CT `teethaxes.pyd`: `METAL = 2.2` relative to study dentine HU. */
export const ORAXIS_METAL_TO_DENTINE_RATIO = 2.2;
export const ADAPTIVE_METAL_MIN_HU = 1800;
export const ADAPTIVE_METAL_MAX_HU = 4500;
export const DEFAULT_BONE_CONTACT_HU = 250;
export const DEFAULT_TOOTH_HALF_EXTENT_MM: Point3D = { x: 10, y: 10, z: 14 };
export const DEFAULT_TOOTH_MAX_VOXELS = 40_000;
export const HARD_TOOTH_MAX_VOXELS = 200_000;
export const DEFAULT_TOOTH_MIN_VOXELS = 12;

/**
 * Resolves the metal exclusion threshold (HU) using Oraxis CT's `METAL = 2.2 × dentineHu` rule:
 * 1. Explicit finite `explicitMetalThresholdHu` always takes precedence.
 * 2. Finite positive `dentineHu` (e.g. from `cbctHistogramLevels.ts`) scales by `2.2`, clamped to `[1800, 4500]` HU.
 * 3. Otherwise falls back to `DEFAULT_TOOTH_METAL_HU` (`3000` HU).
 */
export function resolveAdaptiveMetalThresholdHu(
	dentineHu?: number | null | undefined,
	explicitMetalThresholdHu?: number | null | undefined,
): number {
	if (
		explicitMetalThresholdHu !== null &&
		explicitMetalThresholdHu !== undefined &&
		Number.isFinite(explicitMetalThresholdHu)
	) {
		return explicitMetalThresholdHu;
	}
	if (
		dentineHu !== null &&
		dentineHu !== undefined &&
		Number.isFinite(dentineHu) &&
		dentineHu > 0
	) {
		const scaled = Math.round(dentineHu * ORAXIS_METAL_TO_DENTINE_RATIO);
		return Math.max(ADAPTIVE_METAL_MIN_HU, Math.min(ADAPTIVE_METAL_MAX_HU, scaled));
	}
	return DEFAULT_TOOTH_METAL_HU;
}

export interface ToothSegmentationOptions {
	/** Lower HU threshold for dentin/enamel (default 600 HU). */
	readonly minToothHu?: number | undefined;
	/** Optional study dentine level (HU) for adaptive `2.2 × dentineHu` metal exclusion (clamped `[1800, 4500]`). */
	readonly dentineHu?: number | undefined;
	/** Upper HU threshold above which voxels are treated as metal artifact (overrides `dentineHu`; default 3000 HU). */
	readonly metalThresholdHu?: number | undefined;
	/** Local ROI half-extent in physical mm around seed (default ±10×10×14 mm). */
	readonly roiHalfExtentMm?: Point3D | undefined;
	/** Max voxels allowed per segmented tooth (default 40 000, hard cap 200 000). */
	readonly maxVoxels?: number | undefined;
	/** Minimum voxels required to compute a stable PCA axis (default 12). */
	readonly minVoxels?: number | undefined;
	/** Orientation hint for aligning `longAxisUnit` from root apex → crown (default "+z"). */
	readonly crownDirection?: "+z" | "-z" | undefined;
	/** Optional cooperative cancellation signal. */
	readonly signal?: AbortSignal | undefined;
	/** Optional deterministic voxel-visit budget cap for huge ROIs. */
	readonly maxVisitedBudget?: number | undefined;
	/**
	 * When `true`, computes a local ROI metal-glare penalty map (`cbctMetalGlareMath.ts`)
	 * to block faint halo bridges in single-tooth BFS and penalize glare-contaminated steps
	 * in multi-seed watershed. Default `false` preserves legacy behavior identically.
	 */
	readonly excludeMetalGlare?: boolean | undefined;
	/** Multiplier applied to glare penalty inside watershed geodesic distance (default `12.0`). */
	readonly metalGlarePenaltyWeight?: number | undefined;
	/** Glare threshold above which low-density streak bridges are pruned in single-tooth BFS (default `0.02`). */
	readonly metalGlareThreshold?: number | undefined;
}

export interface ToothAxisMetrics {
	readonly voxelCount: number;
	readonly volumeMm3: number;
	readonly centroidMm: Point3D;
	/** Unit vector aligned root apex → crown. */
	readonly longAxisUnit: Point3D;
	/** Principal axis variance / minor axes ratio (>1 means well-elongated tooth). */
	readonly elongationRatio: number;
	readonly rootApexMm: Point3D;
	readonly crownEndMm: Point3D;
	/** Physical length along `longAxisUnit` in mm. */
	readonly lengthMm: number;
	/** Major transverse width (perpendicular to long axis) in mm. */
	readonly widthMm: number;
	/** Minor transverse thickness in mm. */
	readonly thicknessMm: number;
	/** Angle between `longAxisUnit` and vertical Z axis in degrees [0..90]. */
	readonly tiltFromVerticalDeg: number;
	readonly meanHU: number;
	readonly maxHU: number;
	readonly hasMetalArtifact: boolean;
	readonly metalVoxelCount: number;
	readonly touchesBoundary: boolean;
	readonly touchesRoiEdge: boolean;
	readonly truncated: boolean;
	readonly warningsRu: readonly string[];
}

export type ToothSegmentationErrorCode =
	| "INVALID_VOLUME"
	| "SEED_OUT_OF_BOUNDS"
	| "SEED_BELOW_TOOTH_HU"
	| "SEED_IN_METAL"
	| "TOO_FEW_VOXELS"
	| "ABORTED";

export interface ToothSegmentationFailure {
	readonly ok: false;
	readonly code: ToothSegmentationErrorCode;
	readonly seedHU?: number | undefined;
	readonly messageRu: string;
}

export interface ToothSegmentationSuccess extends ToothAxisMetrics {
	readonly ok: true;
	readonly seedWorldMm: Point3D;
	readonly voxelIndices: Int32Array;
}

export type ToothSegmentationResult = ToothSegmentationSuccess | ToothSegmentationFailure;

export interface WatershedToothCluster extends ToothAxisMetrics {
	readonly seedIndex: number;
	readonly seedWorldMm: Point3D;
	readonly voxelIndices: Int32Array;
}

export interface MultiToothWatershedSuccess {
	readonly ok: true;
	readonly clusters: readonly WatershedToothCluster[];
	readonly hasAnyOverlap: boolean;
	readonly hasMetalArtifact: boolean;
	readonly metalVoxelCount: number;
	readonly warningsRu: readonly string[];
}

export type MultiToothWatershedResult = MultiToothWatershedSuccess | ToothSegmentationFailure;

interface ValidVolumeRef {
	readonly data: Int16Array;
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly sliceStride: number;
	readonly sx: number;
	readonly sy: number;
	readonly sz: number;
	readonly ox: number;
	readonly oy: number;
	readonly oz: number;
	readonly voxelVolMm3: number;
}

interface LocalRoiBounds {
	readonly x0: number;
	readonly x1: number;
	readonly y0: number;
	readonly y1: number;
	readonly z0: number;
	readonly z1: number;
	readonly rx: number;
	readonly ry: number;
	readonly rz: number;
	readonly rSlice: number;
	readonly total: number;
}

const NEIGHBORS_6: readonly (readonly [number, number, number])[] = [
	[1, 0, 0],
	[-1, 0, 0],
	[0, 1, 0],
	[0, -1, 0],
	[0, 0, 1],
	[0, 0, -1],
];

function validateVolume(volume: CbctVoxelVolume | null | undefined): ValidVolumeRef | null {
	if (!volume || volume.isDisposed || !(volume.data instanceof Int16Array)) {
		return null;
	}
	const { width, height, depth } = volume.dimensions;
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		!Number.isInteger(depth) ||
		width <= 0 ||
		height <= 0 ||
		depth <= 0
	) {
		return null;
	}
	const sliceStride = width * height;
	const expected = sliceStride * depth;
	if (!Number.isSafeInteger(expected) || volume.data.length < expected) {
		return null;
	}
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	if (
		!Number.isFinite(sx) || sx <= 0 ||
		!Number.isFinite(sy) || sy <= 0 ||
		!Number.isFinite(sz) || sz <= 0
	) {
		return null;
	}
	const ox = Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0;
	const oy = Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0;
	const oz = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	return {
		data: volume.data,
		width,
		height,
		depth,
		sliceStride,
		sx,
		sy,
		sz,
		ox,
		oy,
		oz,
		voxelVolMm3: sx * sy * sz,
	};
}

function worldMmToVoxelRounded(v: ValidVolumeRef, pt: Point3D): { x: number; y: number; z: number } | null {
	if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y) || !Number.isFinite(pt.z)) {
		return null;
	}
	const vx = Math.round((pt.x - v.ox) / v.sx);
	const vy = Math.round((pt.y - v.oy) / v.sy);
	const vz = Math.round((pt.z - v.oz) / v.sz);
	if (vx < 0 || vx >= v.width || vy < 0 || vy >= v.height || vz < 0 || vz >= v.depth) {
		return null;
	}
	return { x: vx, y: vy, z: vz };
}

function buildLocalRoi(
	v: ValidVolumeRef,
	seeds: readonly { x: number; y: number; z: number }[],
	halfExtentMm: Point3D,
): LocalRoiBounds {
	let minX = v.width - 1;
	let maxX = 0;
	let minY = v.height - 1;
	let maxY = 0;
	let minZ = v.depth - 1;
	let maxZ = 0;

	const hx = Math.max(1, Math.ceil(halfExtentMm.x / v.sx));
	const hy = Math.max(1, Math.ceil(halfExtentMm.y / v.sy));
	const hz = Math.max(1, Math.ceil(halfExtentMm.z / v.sz));

	for (const s of seeds) {
		if (s.x - hx < minX) minX = s.x - hx;
		if (s.x + hx > maxX) maxX = s.x + hx;
		if (s.y - hy < minY) minY = s.y - hy;
		if (s.y + hy > maxY) maxY = s.y + hy;
		if (s.z - hz < minZ) minZ = s.z - hz;
		if (s.z + hz > maxZ) maxZ = s.z + hz;
	}

	const x0 = Math.max(0, minX);
	const x1 = Math.min(v.width - 1, maxX);
	const y0 = Math.max(0, minY);
	const y1 = Math.min(v.height - 1, maxY);
	const z0 = Math.max(0, minZ);
	const z1 = Math.min(v.depth - 1, maxZ);

	const rx = x1 - x0 + 1;
	const ry = y1 - y0 + 1;
	const rz = z1 - z0 + 1;
	const rSlice = rx * ry;
	return { x0, x1, y0, y1, z0, z1, rx, ry, rz, rSlice, total: rSlice * rz };
}

function resolveThresholdConfig(options?: ToothSegmentationOptions) {
	const minToothHu =
		options?.minToothHu !== undefined && Number.isFinite(options.minToothHu)
			? options.minToothHu
			: DEFAULT_TOOTH_MIN_HU;
	const metalThresholdHu = resolveAdaptiveMetalThresholdHu(
		options?.dentineHu,
		options?.metalThresholdHu,
	);
	const halfExtentMm: Point3D = {
		x:
			options?.roiHalfExtentMm && Number.isFinite(options.roiHalfExtentMm.x) && options.roiHalfExtentMm.x > 0
				? options.roiHalfExtentMm.x
				: DEFAULT_TOOTH_HALF_EXTENT_MM.x,
		y:
			options?.roiHalfExtentMm && Number.isFinite(options.roiHalfExtentMm.y) && options.roiHalfExtentMm.y > 0
				? options.roiHalfExtentMm.y
				: DEFAULT_TOOTH_HALF_EXTENT_MM.y,
		z:
			options?.roiHalfExtentMm && Number.isFinite(options.roiHalfExtentMm.z) && options.roiHalfExtentMm.z > 0
				? options.roiHalfExtentMm.z
				: DEFAULT_TOOTH_HALF_EXTENT_MM.z,
	};
	const maxVoxels = Math.max(
		16,
		Math.min(
			HARD_TOOTH_MAX_VOXELS,
			Math.floor(options?.maxVoxels ?? DEFAULT_TOOTH_MAX_VOXELS),
		),
	);
	const minVoxels = Math.max(
		3,
		Math.floor(options?.minVoxels ?? DEFAULT_TOOTH_MIN_VOXELS),
	);
	const crownDirection: "+z" | "-z" = options?.crownDirection === "-z" ? "-z" : "+z";
	const maxVisitedBudget =
		options?.maxVisitedBudget !== undefined &&
		Number.isFinite(options.maxVisitedBudget) &&
		options.maxVisitedBudget > 0
			? Math.floor(options.maxVisitedBudget)
			: HARD_TOOTH_MAX_VOXELS * 4;
	return { minToothHu, metalThresholdHu, halfExtentMm, maxVoxels, minVoxels, crownDirection, maxVisitedBudget };
}

/**
 * Jacobi eigendecomposition for a 3×3 real symmetric covariance matrix.
 * Returns eigenvalues & corresponding orthonormal eigenvectors sorted descending by eigenvalue.
 */
export function jacobiEigenSymmetric3x3(
	cov: readonly [number, number, number, number, number, number, number, number, number],
): {
	readonly eigenvalues: readonly [number, number, number];
	readonly eigenvectors: readonly [Point3D, Point3D, Point3D];
} {
	const a = [
		cov[0], cov[1], cov[2],
		cov[3], cov[4], cov[5],
		cov[6], cov[7], cov[8],
	];
	const v = [
		1, 0, 0,
		0, 1, 0,
		0, 0, 1,
	];

	for (let iter = 0; iter < 40; iter++) {
		let p = 0;
		let q = 1;
		let maxOff = Math.abs(a[1] ?? 0);
		if (Math.abs(a[2] ?? 0) > maxOff) {
			maxOff = Math.abs(a[2] ?? 0);
			p = 0;
			q = 2;
		}
		if (Math.abs(a[5] ?? 0) > maxOff) {
			maxOff = Math.abs(a[5] ?? 0);
			p = 1;
			q = 2;
		}
		if (maxOff < 1e-12) break;

		const app = a[p * 3 + p] ?? 0;
		const aqq = a[q * 3 + q] ?? 0;
		const apq = a[p * 3 + q] ?? 0;
		const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
		const c = Math.cos(phi);
		const s = Math.sin(phi);

		for (let i = 0; i < 3; i++) {
			if (i !== p && i !== q) {
				const aip = a[i * 3 + p] ?? 0;
				const aiq = a[i * 3 + q] ?? 0;
				const nip = c * aip - s * aiq;
				const niq = s * aip + c * aiq;
				a[i * 3 + p] = nip;
				a[p * 3 + i] = nip;
				a[i * 3 + q] = niq;
				a[q * 3 + i] = niq;
			}
		}

		a[p * 3 + p] = c * c * app - 2 * s * c * apq + s * s * aqq;
		a[q * 3 + q] = s * s * app + 2 * s * c * apq + c * c * aqq;
		a[p * 3 + q] = 0;
		a[q * 3 + p] = 0;

		for (let i = 0; i < 3; i++) {
			const vip = v[i * 3 + p] ?? 0;
			const viq = v[i * 3 + q] ?? 0;
			v[i * 3 + p] = c * vip - s * viq;
			v[i * 3 + q] = s * vip + c * viq;
		}
	}

	const pairs: Array<{ eig: number; vec: Point3D }> = [0, 1, 2].map((col) => {
		const vx = v[col] ?? 0;
		const vy = v[3 + col] ?? 0;
		const vz = v[6 + col] ?? 0;
		const len = Math.hypot(vx, vy, vz) || 1;
		return {
			eig: a[col * 3 + col] ?? 0,
			vec: { x: vx / len, y: vy / len, z: vz / len },
		};
	});
	pairs.sort((pa, pb) => pb.eig - pa.eig);

	const p0 = pairs[0] ?? { eig: 0, vec: { x: 0, y: 0, z: 1 } };
	const p1 = pairs[1] ?? { eig: 0, vec: { x: 1, y: 0, z: 0 } };
	const p2 = pairs[2] ?? { eig: 0, vec: { x: 0, y: 1, z: 0 } };

	return {
		eigenvalues: [p0.eig, p1.eig, p2.eig],
		eigenvectors: [p0.vec, p1.vec, p2.vec],
	};
}

function computeAxisMetricsFromGlobalVoxels(
	v: ValidVolumeRef,
	voxelIndices: Int32Array,
	roi: LocalRoiBounds,
	metalVoxelCount: number,
	crownDirection: "+z" | "-z",
	truncated: boolean,
): ToothAxisMetrics {
	const count = voxelIndices.length;
	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;
	let sumHu = 0;
	let maxHu = -32768;
	let touchesBoundary = false;
	let touchesRoiEdge = false;

	for (let i = 0; i < count; i++) {
		const gIdx = voxelIndices[i] ?? 0;
		const vz = Math.floor(gIdx / v.sliceStride);
		const rem = gIdx - vz * v.sliceStride;
		const vy = Math.floor(rem / v.width);
		const vx = rem - vy * v.width;

		if (vx === 0 || vx === v.width - 1 || vy === 0 || vy === v.height - 1 || vz === 0 || vz === v.depth - 1) {
			touchesBoundary = true;
		}
		if (vx === roi.x0 || vx === roi.x1 || vy === roi.y0 || vy === roi.y1 || vz === roi.z0 || vz === roi.z1) {
			touchesRoiEdge = true;
		}

		const wx = v.ox + vx * v.sx;
		const wy = v.oy + vy * v.sy;
		const wz = v.oz + vz * v.sz;
		sumX += wx;
		sumY += wy;
		sumZ += wz;

		const hu = v.data[gIdx] ?? 0;
		sumHu += hu;
		if (hu > maxHu) maxHu = hu;
	}

	const cx = sumX / count;
	const cy = sumY / count;
	const cz = sumZ / count;

	let cxx = 0;
	let cxy = 0;
	let cxz = 0;
	let cyy = 0;
	let cyz = 0;
	let czz = 0;

	for (let i = 0; i < count; i++) {
		const gIdx = voxelIndices[i] ?? 0;
		const vz = Math.floor(gIdx / v.sliceStride);
		const rem = gIdx - vz * v.sliceStride;
		const vy = Math.floor(rem / v.width);
		const vx = rem - vy * v.width;

		const dx = v.ox + vx * v.sx - cx;
		const dy = v.oy + vy * v.sy - cy;
		const dz = v.oz + vz * v.sz - cz;
		cxx += dx * dx;
		cxy += dx * dy;
		cxz += dx * dz;
		cyy += dy * dy;
		cyz += dy * dz;
		czz += dz * dz;
	}

	const invN = 1 / count;
	const { eigenvalues, eigenvectors } = jacobiEigenSymmetric3x3([
		cxx * invN, cxy * invN, cxz * invN,
		cxy * invN, cyy * invN, cyz * invN,
		cxz * invN, cyz * invN, czz * invN,
	]);

	let axis = eigenvectors[0];
	const upSign = crownDirection === "-z" ? -1 : 1;
	if (axis.z * upSign < 0) {
		axis = { x: -axis.x, y: -axis.y, z: -axis.z };
	}
	const u1 = eigenvectors[1];
	const u2 = eigenvectors[2];

	let minP0 = Number.POSITIVE_INFINITY;
	let maxP0 = Number.NEGATIVE_INFINITY;
	let minP1 = Number.POSITIVE_INFINITY;
	let maxP1 = Number.NEGATIVE_INFINITY;
	let minP2 = Number.POSITIVE_INFINITY;
	let maxP2 = Number.NEGATIVE_INFINITY;

	for (let i = 0; i < count; i++) {
		const gIdx = voxelIndices[i] ?? 0;
		const vz = Math.floor(gIdx / v.sliceStride);
		const rem = gIdx - vz * v.sliceStride;
		const vy = Math.floor(rem / v.width);
		const vx = rem - vy * v.width;

		const dx = v.ox + vx * v.sx - cx;
		const dy = v.oy + vy * v.sy - cy;
		const dz = v.oz + vz * v.sz - cz;

		const p0 = dx * axis.x + dy * axis.y + dz * axis.z;
		const p1 = dx * u1.x + dy * u1.y + dz * u1.z;
		const p2 = dx * u2.x + dy * u2.y + dz * u2.z;
		if (p0 < minP0) minP0 = p0;
		if (p0 > maxP0) maxP0 = p0;
		if (p1 < minP1) minP1 = p1;
		if (p1 > maxP1) maxP1 = p1;
		if (p2 < minP2) minP2 = p2;
		if (p2 > maxP2) maxP2 = p2;
	}

	// Add half-voxel projection thickness along each axis so discrete cylinders match continuous mm length
	const pad0 =
		Math.abs(axis.x) * v.sx + Math.abs(axis.y) * v.sy + Math.abs(axis.z) * v.sz;
	const pad1 =
		Math.abs(u1.x) * v.sx + Math.abs(u1.y) * v.sy + Math.abs(u1.z) * v.sz;
	const pad2 =
		Math.abs(u2.x) * v.sx + Math.abs(u2.y) * v.sy + Math.abs(u2.z) * v.sz;

	const lengthMm = Math.max(0, maxP0 - minP0 + pad0);
	const widthMm = Math.max(0, maxP1 - minP1 + pad1);
	const thicknessMm = Math.max(0, maxP2 - minP2 + pad2);

	const rootApexMm: Point3D = {
		x: cx + axis.x * minP0,
		y: cy + axis.y * minP0,
		z: cz + axis.z * minP0,
	};
	const crownEndMm: Point3D = {
		x: cx + axis.x * maxP0,
		y: cy + axis.y * maxP0,
		z: cz + axis.z * maxP0,
	};

	const cosZ = Math.max(0, Math.min(1, Math.abs(axis.z)));
	const tiltFromVerticalDeg = (Math.acos(cosZ) * 180) / Math.PI;
	const elongationRatio =
		eigenvalues[1] > 1e-6 ? Math.sqrt(Math.max(0, eigenvalues[0]) / eigenvalues[1]) : 1;

	const hasMetalArtifact = metalVoxelCount > 0;
	const warningsRu: string[] = [];
	if (hasMetalArtifact) {
		warningsRu.push("Рядом обнаружен металл (коронка, штифт или имплантат) — ось рассчитана без металлических вокселей.");
	}
	if (touchesBoundary) {
		warningsRu.push("Зуб касается края поля КТ — длина может быть занижена.");
	} else if (touchesRoiEdge) {
		warningsRu.push("Контур зуба достиг границы расчётного окна — при необходимости расширьте область.");
	}
	if (truncated) {
		warningsRu.push("Достигнут лимит вокселей сегментации — уточните порог плотности.");
	}

	return {
		voxelCount: count,
		volumeMm3: count * v.voxelVolMm3,
		centroidMm: { x: cx, y: cy, z: cz },
		longAxisUnit: axis,
		elongationRatio,
		rootApexMm,
		crownEndMm,
		lengthMm,
		widthMm,
		thicknessMm,
		tiltFromVerticalDeg,
		meanHU: sumHu / count,
		maxHU: maxHu === -32768 ? 0 : maxHu,
		hasMetalArtifact,
		metalVoxelCount,
		touchesBoundary,
		touchesRoiEdge,
		truncated,
		warningsRu,
	};
}

const DEFAULT_METAL_GLARE_PENALTY_WEIGHT = 12.0;
const DEFAULT_METAL_GLARE_PRUNE_THRESHOLD = 0.02;

function buildLocalMetalGlareMap(
	v: ValidVolumeRef,
	roi: LocalRoiBounds,
	metalThresholdHu: number,
	signal?: AbortSignal | undefined,
): MetalGlarePenaltyMap | null {
	let hasMetal = false;
	let roiMetalMask: Uint8Array | null = null;
	for (let lz = 0; lz < roi.rz; lz++) {
		const gzOff = (roi.z0 + lz) * v.sliceStride;
		const lzOff = lz * roi.rSlice;
		for (let ly = 0; ly < roi.ry; ly++) {
			const gyOff = gzOff + (roi.y0 + ly) * v.width;
			const lyOff = lzOff + ly * roi.rx;
			for (let lx = 0; lx < roi.rx; lx++) {
				const hu = v.data[gyOff + roi.x0 + lx] ?? -1024;
				if (hu >= metalThresholdHu) {
					if (!hasMetal) {
						hasMetal = true;
						roiMetalMask = new Uint8Array(roi.total);
					}
					if (roiMetalMask) {
						roiMetalMask[lyOff + lx] = 1;
					}
				}
			}
		}
	}
	if (!hasMetal || !roiMetalMask) return null;

	const downsampleFactor = roi.total <= 110_592 ? 1 : 2;
	// Scale glare kernel to ~1.5 mm XY / ~0.75 mm Z physical halo so small crowns/posts remain sharp.
	const sigmaXY = Math.max(1.5, Math.min(4.5, 1.5 / Math.min(v.sx, v.sy)));
	const sigmaZ = Math.max(1.0, Math.min(2.5, 0.75 / v.sz));
	return computeMetalGlarePenaltyMap(
		roiMetalMask,
		{ width: roi.rx, height: roi.ry, depth: roi.rz },
		roiMetalMask,
		{ downsampleFactor, sigmaXY, sigmaZ, maxVoxels: roi.total, signal },
	);
}

function countAdjacentMetalVoxelsInRoi(
	v: ValidVolumeRef,
	roi: LocalRoiBounds,
	metalThresholdHu: number,
): number {
	let metalCount = 0;
	for (let z = roi.z0; z <= roi.z1; z++) {
		const zOff = z * v.sliceStride;
		for (let y = roi.y0; y <= roi.y1; y++) {
			const yOff = zOff + y * v.width;
			for (let x = roi.x0; x <= roi.x1; x++) {
				if ((v.data[yOff + x] ?? -1024) >= metalThresholdHu) {
					metalCount++;
				}
			}
		}
	}
	return metalCount;
}

/**
 * Segments a single tooth around `seedWorldMm` inside a bounded local ROI bbox,
 * excluding metal artifacts (`>= metalThresholdHu`) and computing crown–root axis via PCA/Jacobi.
 */
export function segmentToothAndAxis(
	volume: CbctVoxelVolume | null | undefined,
	seedWorldMm: Point3D,
	options?: ToothSegmentationOptions,
): ToothSegmentationResult {
	if (options?.signal?.aborted) {
		return { ok: false, code: "ABORTED", messageRu: "Расчёт оси зуба прерван." };
	}
	const v = validateVolume(volume);
	if (!v) {
		return { ok: false, code: "INVALID_VOLUME", messageRu: "Объём КТ не загружен или выгружен из памяти." };
	}
	const seedVox = worldMmToVoxelRounded(v, seedWorldMm);
	if (!seedVox) {
		return { ok: false, code: "SEED_OUT_OF_BOUNDS", messageRu: "Выбранная точка находится вне границ КТ." };
	}

	const cfg = resolveThresholdConfig(options);
	const seedGlobalIdx = seedVox.z * v.sliceStride + seedVox.y * v.width + seedVox.x;
	const seedHU = v.data[seedGlobalIdx] ?? -1024;

	if (seedHU < cfg.minToothHu) {
		return {
			ok: false,
			code: "SEED_BELOW_TOOTH_HU",
			seedHU,
			messageRu: "В выбранной точке плотность ниже дентина — щёлкните по корню или коронке зуба.",
		};
	}
	if (seedHU >= cfg.metalThresholdHu) {
		return {
			ok: false,
			code: "SEED_IN_METAL",
			seedHU,
			messageRu: "Точка попала в металл (коронку, штифт или имплантат) — щёлкните в ткань зуба.",
		};
	}

	const roi = buildLocalRoi(v, [seedVox], cfg.halfExtentMm);
	const glareMap = options?.excludeMetalGlare
		? buildLocalMetalGlareMap(v, roi, cfg.metalThresholdHu, options.signal)
		: null;
	const glarePruneThreshold =
		options?.metalGlareThreshold !== undefined &&
		Number.isFinite(options.metalGlareThreshold) &&
		options.metalGlareThreshold >= 0
			? options.metalGlareThreshold
			: DEFAULT_METAL_GLARE_PRUNE_THRESHOLD;
	const visited = new Uint8Array(roi.total);
	const queue = new Int32Array(Math.min(roi.total, cfg.maxVoxels + 1));
	const collected: number[] = [];

	const seedLocal =
		(seedVox.z - roi.z0) * roi.rSlice +
		(seedVox.y - roi.y0) * roi.rx +
		(seedVox.x - roi.x0);
	visited[seedLocal] = 1;
	let head = 0;
	let tail = 0;
	queue[tail++] = seedLocal;

	let truncated = false;
	let metalAdjacentCount = 0;
	let visits = 0;

	while (head < tail) {
		if ((visits & 1023) === 0 && options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", messageRu: "Расчёт оси зуба прерван." };
		}
		if (collected.length >= cfg.maxVoxels || visits >= cfg.maxVisitedBudget) {
			truncated = true;
			break;
		}
		visits++;

		const curLocal = queue[head++] ?? 0;
		const lz = Math.floor(curLocal / roi.rSlice);
		const lrem = curLocal - lz * roi.rSlice;
		const ly = Math.floor(lrem / roi.rx);
		const lx = lrem - ly * roi.rx;

		const gx = roi.x0 + lx;
		const gy = roi.y0 + ly;
		const gz = roi.z0 + lz;
		const gIdx = gz * v.sliceStride + gy * v.width + gx;
		collected.push(gIdx);

		for (const off of NEIGHBORS_6) {
			const nlx = lx + off[0];
			const nly = ly + off[1];
			const nlz = lz + off[2];
			if (nlx < 0 || nlx >= roi.rx || nly < 0 || nly >= roi.ry || nlz < 0 || nlz >= roi.rz) {
				continue;
			}
			const nLocal = nlz * roi.rSlice + nly * roi.rx + nlx;
			if (visited[nLocal] === 1) continue;
			visited[nLocal] = 1;

			const ngIdx = (roi.z0 + nlz) * v.sliceStride + (roi.y0 + nly) * v.width + (roi.x0 + nlx);
			const hu = v.data[ngIdx] ?? -1024;
			if (hu >= cfg.metalThresholdHu) {
				metalAdjacentCount++;
				continue; // Exclude metal crowns/posts from tooth mask & axis PCA!
			}
			if (hu >= cfg.minToothHu) {
				if (
					glareMap &&
					glareMap.hasMetal &&
					hu < cfg.minToothHu + 400 &&
					glareMap.sampleAt(nlx, nly, nlz) >= glarePruneThreshold
				) {
					continue; // Skip faint metal-glare streak bridge between crowns/teeth
				}
				if (tail < queue.length) {
					queue[tail++] = nLocal;
				} else {
					truncated = true;
				}
			}
		}
	}

	if (collected.length < cfg.minVoxels) {
		return {
			ok: false,
			code: "TOO_FEW_VOXELS",
			seedHU,
			messageRu: "Найдено слишком мало вокселей зуба для расчёта оси.",
		};
	}

	const metalTotalCount =
		metalAdjacentCount > 0 ? metalAdjacentCount : countAdjacentMetalVoxelsInRoi(v, roi, cfg.metalThresholdHu);
	const voxelIndices = Int32Array.from(collected);
	const metrics = computeAxisMetricsFromGlobalVoxels(
		v,
		voxelIndices,
		roi,
		metalTotalCount,
		cfg.crownDirection,
		truncated,
	);

	return {
		ok: true,
		...metrics,
		seedWorldMm,
		voxelIndices,
	};
}

// ─── Min-Heap for Multi-Seed Geodesic Watershed (`teethshed.pyd`) ────────────

class MinHeap {
	private readonly keys: number[] = [];
	private readonly locals: number[] = [];
	private readonly labels: number[] = [];

	public get size(): number {
		return this.keys.length;
	}

	public push(key: number, localIdx: number, label: number): void {
		const idx = this.keys.length;
		this.keys.push(key);
		this.locals.push(localIdx);
		this.labels.push(label);
		this.siftUp(idx);
	}

	public pop(): { key: number; localIdx: number; label: number } | null {
		if (this.keys.length === 0) return null;
		const key = this.keys[0] ?? 0;
		const localIdx = this.locals[0] ?? 0;
		const label = this.labels[0] ?? 0;
		const lastKey = this.keys.pop() ?? 0;
		const lastLocal = this.locals.pop() ?? 0;
		const lastLabel = this.labels.pop() ?? 0;
		if (this.keys.length > 0) {
			this.keys[0] = lastKey;
			this.locals[0] = lastLocal;
			this.labels[0] = lastLabel;
			this.siftDown(0);
		}
		return { key, localIdx, label };
	}

	private siftUp(idx: number): void {
		let cur = idx;
		while (cur > 0) {
			const parent = (cur - 1) >> 1;
			if ((this.keys[parent] ?? 0) <= (this.keys[cur] ?? 0)) break;
			this.swap(cur, parent);
			cur = parent;
		}
	}

	private siftDown(idx: number): void {
		let cur = idx;
		const len = this.keys.length;
		for (;;) {
			const left = cur * 2 + 1;
			const right = left + 1;
			let smallest = cur;
			if (left < len && (this.keys[left] ?? 0) < (this.keys[smallest] ?? 0)) {
				smallest = left;
			}
			if (right < len && (this.keys[right] ?? 0) < (this.keys[smallest] ?? 0)) {
				smallest = right;
			}
			if (smallest === cur) break;
			this.swap(cur, smallest);
			cur = smallest;
		}
	}

	private swap(i: number, j: number): void {
		const tk = this.keys[i] ?? 0;
		this.keys[i] = this.keys[j] ?? 0;
		this.keys[j] = tk;
		const tl = this.locals[i] ?? 0;
		this.locals[i] = this.locals[j] ?? 0;
		this.locals[j] = tl;
		const tb = this.labels[i] ?? 0;
		this.labels[i] = this.labels[j] ?? 0;
		this.labels[j] = tb;
	}
}

/**
 * Separates 2+ touching teeth using seeded geodesic watershed growth inside a shared local ROI.
 * Guarantees strictly disjoint voxel clusters (zero cross-bleed) and excludes metal voxels.
 */
export function segmentAdjacentTeethWatershed(
	volume: CbctVoxelVolume | null | undefined,
	seedsWorldMm: readonly Point3D[],
	options?: ToothSegmentationOptions,
): MultiToothWatershedResult {
	if (options?.signal?.aborted) {
		return { ok: false, code: "ABORTED", messageRu: "Разделение зубов прервано." };
	}
	const v = validateVolume(volume);
	if (!v) {
		return { ok: false, code: "INVALID_VOLUME", messageRu: "Объём КТ не загружен или выгружен из памяти." };
	}
	if (seedsWorldMm.length === 0) {
		return { ok: false, code: "SEED_OUT_OF_BOUNDS", messageRu: "Не указаны опорные точки зубов." };
	}

	const cfg = resolveThresholdConfig(options);
	const seedVoxels: Array<{ x: number; y: number; z: number }> = [];

	for (const pt of seedsWorldMm) {
		const sv = worldMmToVoxelRounded(v, pt);
		if (!sv) {
			return { ok: false, code: "SEED_OUT_OF_BOUNDS", messageRu: "Одна из точек находится вне границ КТ." };
		}
		const seedHU = v.data[sv.z * v.sliceStride + sv.y * v.width + sv.x] ?? -1024;
		if (seedHU < cfg.minToothHu) {
			return {
				ok: false,
				code: "SEED_BELOW_TOOTH_HU",
				seedHU,
				messageRu: "Одна из точек попала в пустоту ниже плотности дентина.",
			};
		}
		if (seedHU >= cfg.metalThresholdHu) {
			return {
				ok: false,
				code: "SEED_IN_METAL",
				seedHU,
				messageRu: "Одна из точек попала в металл — сместите её на ткань зуба.",
			};
		}
		seedVoxels.push(sv);
	}

	const roi = buildLocalRoi(v, seedVoxels, cfg.halfExtentMm);
	const glareMap = options?.excludeMetalGlare
		? buildLocalMetalGlareMap(v, roi, cfg.metalThresholdHu, options.signal)
		: null;
	const glarePenaltyWeight =
		options?.metalGlarePenaltyWeight !== undefined &&
		Number.isFinite(options.metalGlarePenaltyWeight) &&
		options.metalGlarePenaltyWeight >= 0
			? options.metalGlarePenaltyWeight
			: DEFAULT_METAL_GLARE_PENALTY_WEIGHT;
	const labelMap = new Int16Array(roi.total);
	labelMap.fill(-1);
	const distMap = new Float32Array(roi.total);
	distMap.fill(Number.POSITIVE_INFINITY);

	const heap = new MinHeap();
	const buckets: number[][] = seedVoxels.map(() => []);

	for (let sIdx = 0; sIdx < seedVoxels.length; sIdx++) {
		const sv = seedVoxels[sIdx];
		if (!sv) continue;
		const local =
			(sv.z - roi.z0) * roi.rSlice +
			(sv.y - roi.y0) * roi.rx +
			(sv.x - roi.x0);
		if (labelMap[local] !== -1) continue;
		distMap[local] = 0;
		heap.push(0, local, sIdx);
	}

	let metalVoxelCount = 0;
	let visits = 0;
	let truncated = false;
	const maxTotalVoxels = Math.min(roi.total, cfg.maxVoxels * seedVoxels.length);
	let assignedTotal = 0;

	while (heap.size > 0) {
		if ((visits & 1023) === 0 && options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", messageRu: "Разделение зубов прервано." };
		}
		if (assignedTotal >= maxTotalVoxels || visits >= cfg.maxVisitedBudget) {
			truncated = true;
			break;
		}
		const node = heap.pop();
		if (!node) break;
		visits++;

		const { key: curDist, localIdx, label } = node;
		if (labelMap[localIdx] !== -1) continue;
		labelMap[localIdx] = label;

		const bucket = buckets[label];
		if (!bucket || bucket.length >= cfg.maxVoxels) {
			truncated = true;
			continue;
		}

		const lz = Math.floor(localIdx / roi.rSlice);
		const lrem = localIdx - lz * roi.rSlice;
		const ly = Math.floor(lrem / roi.rx);
		const lx = lrem - ly * roi.rx;
		const gx = roi.x0 + lx;
		const gy = roi.y0 + ly;
		const gz = roi.z0 + lz;
		const gIdx = gz * v.sliceStride + gy * v.width + gx;
		bucket.push(gIdx);
		assignedTotal++;

		for (const off of NEIGHBORS_6) {
			const nlx = lx + off[0];
			const nly = ly + off[1];
			const nlz = lz + off[2];
			if (nlx < 0 || nlx >= roi.rx || nly < 0 || nly >= roi.ry || nlz < 0 || nlz >= roi.rz) {
				continue;
			}
			const nLocal = nlz * roi.rSlice + nly * roi.rx + nlx;
			if (labelMap[nLocal] !== -1) continue;

			const ngIdx = (roi.z0 + nlz) * v.sliceStride + (roi.y0 + nly) * v.width + (roi.x0 + nlx);
			const hu = v.data[ngIdx] ?? -1024;
			if (hu >= cfg.metalThresholdHu) {
				metalVoxelCount++;
				continue;
			}
			if (hu < cfg.minToothHu) continue;

			const stepMm = off[0] !== 0 ? v.sx : off[1] !== 0 ? v.sy : v.sz;
			// Slightly penalize lower-density contact bridges so watershed prefers the true midline
			const densityPenalty = hu < cfg.minToothHu + 400 ? 1.5 : 1.0;
			const glareValue = glareMap && glareMap.hasMetal ? glareMap.sampleAt(nlx, nly, nlz) : 0;
			const glarePenalty = glareValue > 0 ? 1.0 + glareValue * glarePenaltyWeight : 1.0;
			const nextDist = curDist + stepMm * densityPenalty * glarePenalty;
			if (nextDist < (distMap[nLocal] ?? Number.POSITIVE_INFINITY)) {
				distMap[nLocal] = nextDist;
				heap.push(nextDist, nLocal, label);
			}
		}
	}

	const clusters: WatershedToothCluster[] = [];
	const warningsSet = new Set<string>();
	for (let sIdx = 0; sIdx < seedVoxels.length; sIdx++) {
		const bucket = buckets[sIdx] ?? [];
		const seedWorldMm = seedsWorldMm[sIdx] ?? { x: 0, y: 0, z: 0 };
		if (bucket.length < cfg.minVoxels) {
			return {
				ok: false,
				code: "TOO_FEW_VOXELS",
				messageRu: `Для зуба №${sIdx + 1} найдено слишком мало вокселей.`,
			};
		}
		const voxelIndices = Int32Array.from(bucket);
		const metrics = computeAxisMetricsFromGlobalVoxels(
			v,
			voxelIndices,
			roi,
			metalVoxelCount,
			cfg.crownDirection,
			truncated,
		);
		for (const w of metrics.warningsRu) warningsSet.add(w);
		clusters.push({
			seedIndex: sIdx,
			seedWorldMm,
			voxelIndices,
			...metrics,
		});
	}

	return {
		ok: true,
		clusters,
		hasAnyOverlap: false, // labelMap enforces strict 1-label-per-voxel ownership
		hasMetalArtifact: metalVoxelCount > 0,
		metalVoxelCount,
		warningsRu: Array.from(warningsSet),
	};
}

// ─── Oraxis CT 0.4.9 MIT Anthropometry (1..8) & Segmentation QA (`teethaxes.pyd` / `teethseg.pyd`) ───
// SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
// Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)

export type ToothArchKey = "upper" | "lower";

/** Expected tooth dimensions (mm) indexed by tooth number 1..8 (array index 0..7). */
export const ORAXIS_TEETH_ANTHROPOMETRY_MM = {
	CROWN: {
		upper: [10.5, 9.0, 10.0, 8.5, 8.5, 7.5, 7.0, 6.5] as const,
		lower: [9.0, 9.5, 11.0, 8.5, 8.0, 7.5, 7.0, 7.0] as const,
	},
	ROOT: {
		upper: [13.0, 13.0, 17.0, 14.0, 14.0, 13.0, 12.0, 11.0] as const,
		lower: [12.5, 14.0, 16.0, 14.0, 14.5, 14.0, 13.0, 11.0] as const,
	},
	WIDE: {
		upper: [8.5, 6.5, 7.5, 7.0, 7.0, 10.0, 9.0, 8.5] as const,
		lower: [5.0, 5.5, 7.0, 7.0, 7.0, 11.0, 10.5, 10.0] as const,
	},
	DEEP: {
		upper: [7.0, 6.0, 8.0, 9.0, 9.0, 11.0, 11.0, 10.0] as const,
		lower: [6.0, 6.5, 7.5, 7.5, 8.0, 10.5, 10.0, 9.5] as const,
	},
	NECK: {
		upper: [6.5, 5.0, 5.6, 5.0, 5.0, 8.0, 7.7, 7.0] as const,
		lower: [3.6, 4.0, 5.5, 5.0, 5.2, 9.0, 8.5, 8.0] as const,
	},
	NECK_DEEP: {
		upper: [6.0, 5.2, 7.2, 8.0, 8.0, 10.0, 10.0, 9.5] as const,
		lower: [5.5, 5.8, 7.2, 6.8, 7.0, 9.0, 9.0, 9.0] as const,
	},
	WHOLE: {
		upper: [23.6, 22.5, 26.4, 21.5, 21.2, 20.1, 20.0, 17.5] as const,
		lower: [20.8, 22.1, 25.9, 22.4, 22.1, 20.9, 20.6, 18.2] as const,
	},
	ONE_ROOT: {
		upper: {
			4: [3.4, 3.6] as const,
			5: [3.4, 3.6] as const,
			6: [3.8, 4.6] as const,
			7: [3.6, 4.2] as const,
			8: [3.4, 3.8] as const,
		} satisfies Partial<Record<number, readonly [number, number]>>,
		lower: {
			6: [4.0, 6.6] as const,
			7: [3.8, 6.2] as const,
			8: [3.8, 5.6] as const,
		} satisfies Partial<Record<number, readonly [number, number]>>,
	},
	TAPER: {
		t: [0, 0.25, 0.5, 0.75, 0.9, 0.97, 1.0] as const,
		k: [1.0, 0.94, 0.83, 0.65, 0.46, 0.28, 0.08] as const,
	},
	/** DP penalty for skipping permanent tooth position 1..8 when numbering an arch. */
	MISSING: [4.0, 2.5, 4.0, 2.0, 2.5, 3.0, 3.0, 0.3] as const,
} as const;

export const TOOTH_QA_LENGTH_MIN_RATIO = 0.74;
export const TOOTH_QA_LENGTH_MAX_RATIO = 1.3;
export const TOOTH_QA_WIDTH_MIN_RATIO = 0.5;
export const TOOTH_QA_WIDTH_MAX_RATIO = 1.6;
export const TOOTH_QA_GENERAL_MIN_LENGTH_MM = 8.0;
export const TOOTH_QA_GENERAL_MAX_LENGTH_MM = 34.0;
/** Mutual voxel/vertex overlap threshold above which adjacent tooth separation is flagged (`inside > 0.08`). */
export const TOOTH_QA_OVERLAP_THRESHOLD = 0.08;
/** Oraxis CT `cmpteeth.LYING = (50.0, 1.3)`: tilt angle threshold (deg) and minimum elongation for axis tilt QA. */
export const TOOTH_QA_LYING_TILT_DEG = 50.0;
export const TOOTH_QA_LYING_MIN_ELONGATION = 1.3;

export const IMPLANT_MIN_METAL_FRACTION = 0.45;
export const IMPLANT_MIN_ELONGATION = 1.3;
export const IMPLANT_MIN_CIRCULARITY = 0.55;
export const IMPLANT_MIN_BONE_CONTACT_FRACTION = 0.25;
export const IMPLANT_MIN_INTRAOSSEOUS_MM = 3.0;
export const PONTIC_MAX_LENGTH_MM = 14.0;
export const PONTIC_MAX_BONE_CONTACT_FRACTION = 0.15;
export const PONTIC_MAX_ROOT_DEPTH_MM = 2.5;
export const DEFAULT_STRUCTURE_ROI_HALF_EXTENT_MM: Point3D = { x: 8, y: 8, z: 12 };
const AIR_UNDERNEATH_MAX_HU = -300;
const PDL_PROBE_MAX_DIST_MM = 1.1;

export interface FdiToothExpectedDimensions {
	readonly fdi: number;
	readonly arch: ToothArchKey;
	readonly quadrant: 1 | 2 | 3 | 4;
	readonly toothNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
	readonly crownMm: number;
	readonly rootMm: number;
	readonly widthMdMm: number;
	readonly depthBlMm: number;
	readonly neckMdMm: number;
	readonly neckBlMm: number;
	readonly wholeLengthMm: number;
	readonly oneRootRangeMm: readonly [number, number] | null;
	readonly missingPenalty: number;
}

function parsePermanentFdiCode(raw: number | string | null | undefined): number | null {
	if (raw === null || raw === undefined) return null;
	let code: number;
	if (typeof raw === "number") {
		if (!Number.isInteger(raw)) return null;
		code = raw;
	} else if (typeof raw === "string") {
		const match = /^\s*#?(\d{2})\s*$/.exec(raw);
		if (!match?.[1]) return null;
		code = Number.parseInt(match[1], 10);
	} else {
		return null;
	}
	const quadrant = Math.floor(code / 10);
	const toothNumber = code % 10;
	if (quadrant < 1 || quadrant > 4 || toothNumber < 1 || toothNumber > 8) {
		return null;
	}
	return code;
}

/**
 * Looks up Oraxis CT 0.4.9 MIT expected anatomical dimensions (mm) for permanent FDI teeth 11–48.
 * Returns `null` for primary teeth (51–85), non-numeric strings, or out-of-range codes.
 */
export function getFdiToothExpectedDimensions(
	fdi: number | string | null | undefined,
): FdiToothExpectedDimensions | null {
	const code = parsePermanentFdiCode(fdi);
	if (code === null) return null;
	const quadrant = Math.floor(code / 10) as 1 | 2 | 3 | 4;
	const toothNumber = (code % 10) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
	const idx = toothNumber - 1;
	const arch: ToothArchKey = quadrant === 1 || quadrant === 2 ? "upper" : "lower";

	const crownMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.CROWN[arch][idx];
	const rootMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.ROOT[arch][idx];
	const widthMdMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE[arch][idx];
	const depthBlMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.DEEP[arch][idx];
	const neckMdMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.NECK[arch][idx];
	const neckBlMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.NECK_DEEP[arch][idx];
	const wholeLengthMm = ORAXIS_TEETH_ANTHROPOMETRY_MM.WHOLE[arch][idx];
	const missingPenalty = ORAXIS_TEETH_ANTHROPOMETRY_MM.MISSING[idx];
	if (
		crownMm === undefined ||
		rootMm === undefined ||
		widthMdMm === undefined ||
		depthBlMm === undefined ||
		neckMdMm === undefined ||
		neckBlMm === undefined ||
		wholeLengthMm === undefined ||
		missingPenalty === undefined
	) {
		return null;
	}

	const oneRootTable: Partial<Record<number, readonly [number, number]>> =
		ORAXIS_TEETH_ANTHROPOMETRY_MM.ONE_ROOT[arch];
	const oneRootRangeMm = oneRootTable[toothNumber] ?? null;

	return {
		fdi: code,
		arch,
		quadrant,
		toothNumber,
		crownMm,
		rootMm,
		widthMdMm,
		depthBlMm,
		neckMdMm,
		neckBlMm,
		wholeLengthMm,
		oneRootRangeMm,
		missingPenalty,
	};
}

export type ToothQualityFlag =
	| "invalid_metrics"
	| "too_short"
	| "too_long"
	| "too_narrow"
	| "too_wide"
	| "unusual_tilt";

export interface ToothQualityCheckInput {
	readonly lengthMm: number;
	readonly widthMm: number;
	readonly thicknessMm: number;
	readonly longAxisUnit?: Point3D | null | undefined;
	readonly elongationRatio?: number | null | undefined;
	readonly tiltFromVerticalDeg?: number | null | undefined;
}

export interface ToothQualityCheckOptions {
	/** Expected occlusal/arch up-normal vector (default world +Z `{ x: 0, y: 0, z: 1 }`). */
	readonly archNormal?: Point3D | null | undefined;
	/** Alias for `archNormal` when caller supplies an explicit arch up-vector. */
	readonly expectedUpVector?: Point3D | null | undefined;
	/** Override tilt warning threshold in degrees (default `TOOTH_QA_LYING_TILT_DEG = 50.0`). */
	readonly maxTiltDeg?: number | undefined;
}

export interface ToothQualityCheckResult {
	readonly status: "ok" | "warning" | "invalid";
	readonly flags: readonly ToothQualityFlag[];
	readonly fdi: number | null;
	readonly usedExpectedDimensions: boolean;
	readonly lengthRatio: number | null;
	readonly widthRatio: number | null;
	readonly thicknessRatio: number | null;
	readonly tiltAngleDeg: number | null;
	readonly warningsRu: readonly string[];
	readonly warningRu: string | null;
}

function normalizeUnitVector(vec: Point3D | null | undefined): Point3D | null {
	if (!vec || !Number.isFinite(vec.x) || !Number.isFinite(vec.y) || !Number.isFinite(vec.z)) {
		return null;
	}
	const len = Math.hypot(vec.x, vec.y, vec.z);
	if (!Number.isFinite(len) || len < 1e-6) {
		return null;
	}
	return { x: vec.x / len, y: vec.y / len, z: vec.z / len };
}

function resolveTiltAngleDeg(
	segmented: ToothQualityCheckInput,
	options?: ToothQualityCheckOptions | undefined,
): number | null {
	const customRef = normalizeUnitVector(options?.archNormal) ?? normalizeUnitVector(options?.expectedUpVector);
	const axisUnit = normalizeUnitVector(segmented.longAxisUnit);
	if (axisUnit) {
		const ref = customRef ?? { x: 0, y: 0, z: 1 };
		const absDot = Math.max(
			0,
			Math.min(1, Math.abs(axisUnit.x * ref.x + axisUnit.y * ref.y + axisUnit.z * ref.z)),
		);
		return (Math.acos(absDot) * 180) / Math.PI;
	}
	if (
		!customRef &&
		segmented.tiltFromVerticalDeg !== null &&
		segmented.tiltFromVerticalDeg !== undefined &&
		Number.isFinite(segmented.tiltFromVerticalDeg) &&
		segmented.tiltFromVerticalDeg >= 0
	) {
		return Math.min(90, segmented.tiltFromVerticalDeg);
	}
	return null;
}

/**
 * Geometric QA check for a segmented tooth contour against Oraxis CT `teethseg.check` & `cmpteeth.LYING`:
 * - When a valid permanent FDI code (11–48) is provided: length ratio `[0.74..1.30]`, width ratio `[0.50..1.60]`.
 * - Otherwise: broad physiological tooth length bounds `[8..34 mm]`.
 * - When axis orientation is supplied (and elongation >= 1.3 or omitted): flags tilt > `50°` against `archNormal`/`expectedUpVector` (or +Z).
 * Returns calm Russian contour-review hints without diagnostic claims.
 */
export function checkSegmentedToothQuality(
	segmented: ToothQualityCheckInput | null | undefined,
	fdi?: number | string | null | undefined,
	options?: ToothQualityCheckOptions | undefined,
): ToothQualityCheckResult {
	const expected = getFdiToothExpectedDimensions(fdi);
	if (
		!segmented ||
		!Number.isFinite(segmented.lengthMm) ||
		segmented.lengthMm <= 0 ||
		!Number.isFinite(segmented.widthMm) ||
		segmented.widthMm < 0 ||
		!Number.isFinite(segmented.thicknessMm) ||
		segmented.thicknessMm < 0
	) {
		const messageRu = "Не удалось оценить размеры контура зуба — повторите расчёт на срезах.";
		return {
			status: "invalid",
			flags: ["invalid_metrics"],
			fdi: expected?.fdi ?? null,
			usedExpectedDimensions: expected !== null,
			lengthRatio: null,
			widthRatio: null,
			thicknessRatio: null,
			tiltAngleDeg: null,
			warningsRu: [messageRu],
			warningRu: messageRu,
		};
	}

	const flags: ToothQualityFlag[] = [];
	const warningsRu: string[] = [];
	let lengthRatio: number | null = null;
	let widthRatio: number | null = null;
	let thicknessRatio: number | null = null;

	if (expected) {
		lengthRatio = segmented.lengthMm / expected.wholeLengthMm;
		widthRatio = segmented.widthMm / expected.widthMdMm;
		thicknessRatio =
			segmented.thicknessMm > 0 ? segmented.thicknessMm / expected.depthBlMm : null;

		if (lengthRatio < TOOTH_QA_LENGTH_MIN_RATIO) {
			flags.push("too_short");
			warningsRu.push("Контур зуба короче обычного — проверьте границы коронки и верхушки корня на срезах.");
		} else if (lengthRatio > TOOTH_QA_LENGTH_MAX_RATIO) {
			flags.push("too_long");
			warningsRu.push("Контур зуба длиннее обычного — возможно, захвачена кость или соседний зуб.");
		}

		if (widthRatio < TOOTH_QA_WIDTH_MIN_RATIO) {
			flags.push("too_narrow");
			warningsRu.push("Контур зуба тоньше обычного — проверьте порог выделения на срезах.");
		} else if (widthRatio > TOOTH_QA_WIDTH_MAX_RATIO) {
			flags.push("too_wide");
			warningsRu.push("Контур зуба толще обычного — возможно, в выделение попал соседний зуб.");
		}
	} else {
		if (segmented.lengthMm < TOOTH_QA_GENERAL_MIN_LENGTH_MM) {
			flags.push("too_short");
			warningsRu.push("Контур зуба короче обычного (меньше 8 мм) — проверьте границы на срезах.");
		} else if (segmented.lengthMm > TOOTH_QA_GENERAL_MAX_LENGTH_MM) {
			flags.push("too_long");
			warningsRu.push("Контур зуба длиннее обычного (больше 34 мм) — возможно, захвачена кость или соседний зуб.");
		}
	}

	const tiltAngleDeg = resolveTiltAngleDeg(segmented, options);
	const maxTiltDeg =
		options?.maxTiltDeg !== undefined &&
		Number.isFinite(options.maxTiltDeg) &&
		options.maxTiltDeg > 0 &&
		options.maxTiltDeg < 90
			? options.maxTiltDeg
			: TOOTH_QA_LYING_TILT_DEG;
	const hasSufficientElongation =
		segmented.elongationRatio === null ||
		segmented.elongationRatio === undefined ||
		!Number.isFinite(segmented.elongationRatio) ||
		segmented.elongationRatio >= TOOTH_QA_LYING_MIN_ELONGATION;
	if (tiltAngleDeg !== null && hasSufficientElongation && tiltAngleDeg > maxTiltDeg) {
		flags.push("unusual_tilt");
		warningsRu.push("Зуб лежит необычно. Проверьте направление оси на срезах.");
	}

	return {
		status: flags.length > 0 ? "warning" : "ok",
		flags,
		fdi: expected?.fdi ?? null,
		usedExpectedDimensions: expected !== null,
		lengthRatio,
		widthRatio,
		thicknessRatio,
		tiltAngleDeg,
		warningsRu,
		warningRu: warningsRu.length > 0 ? warningsRu.join(" ") : null,
	};
}

export type SegmentedStructureKind = "natural" | "implant" | "pontic";

export interface StructureKindClassificationOptions {
	/** Lower HU threshold for tooth/crown material (default `DEFAULT_TOOTH_MIN_HU = 600`). */
	readonly minToothHu?: number | undefined;
	/** Lower HU threshold for surrounding alveolar bone (default `DEFAULT_BONE_CONTACT_HU = 250`). */
	readonly boneThresholdHu?: number | undefined;
	/** Optional study dentine HU for adaptive `2.2 × dentineHu` metal threshold. */
	readonly dentineHu?: number | undefined;
	/** Explicit metal HU override (takes precedence over `dentineHu`). */
	readonly metalThresholdHu?: number | undefined;
	/** Local ROI half-extent in mm (default `±8×8×12` mm). */
	readonly roiHalfExtentMm?: Point3D | undefined;
	/** Orientation from root/bone toward crown (`"+z"` lower jaw, `"-z"` upper jaw; default `"+z"`). */
	readonly crownDirection?: "+z" | "-z" | undefined;
	/** Minimum component voxels required for classification (default `12`). */
	readonly minVoxels?: number | undefined;
	/** Maximum component voxels visited in local ROI (default `40_000`, hard cap `200_000`). */
	readonly maxVoxels?: number | undefined;
	/** Cooperative cancellation signal. */
	readonly signal?: AbortSignal | undefined;
}

export interface StructureKindClassification {
	readonly kind: SegmentedStructureKind;
	/** Confidence in `[0..1]`. */
	readonly confidence: number;
	readonly metalThresholdHuUsed: number;
	readonly metalVoxelFraction: number;
	readonly metalCoreVoxelCount: number;
	readonly boneContactFraction: number;
	readonly rootDepthMm: number;
	readonly lengthMm: number;
	readonly elongationRatio: number;
	readonly crossSectionCircularity: number;
	readonly crownAirUnderneathFraction: number;
	readonly hintRu: string | null;
}

function clamp01(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1, value));
}

function emptyStructureClassification(metalThresholdHuUsed: number): StructureKindClassification {
	return {
		kind: "natural",
		confidence: 0,
		metalThresholdHuUsed,
		metalVoxelFraction: 0,
		metalCoreVoxelCount: 0,
		boneContactFraction: 0,
		rootDepthMm: 0,
		lengthMm: 0,
		elongationRatio: 1,
		crossSectionCircularity: 0,
		crownAirUnderneathFraction: 0,
		hintRu: null,
	};
}

/**
 * Classifies a local ROI structure around `seedWorldMm` as `"implant"`, `"pontic"`, or `"natural"`
 * using Oraxis CT `teethaxes.pyd` metal-to-dentine scaling (`2.2 × dentineHu`), PCA cylindricality,
 * and apical alveolar bone contact inside a bounded local ROI (4 GB RAM safe).
 * Emits calm Russian review hints without diagnostic claims (MINE-10).
 */
export function classifySegmentedStructureKind(
	volume: CbctVoxelVolume | null | undefined,
	seedWorldMm: Point3D,
	options?: StructureKindClassificationOptions | undefined,
): StructureKindClassification {
	const metalThresholdHu = resolveAdaptiveMetalThresholdHu(
		options?.dentineHu,
		options?.metalThresholdHu,
	);
	if (options?.signal?.aborted) {
		return emptyStructureClassification(metalThresholdHu);
	}
	const v = validateVolume(volume);
	if (!v) {
		return emptyStructureClassification(metalThresholdHu);
	}
	const seedVox = worldMmToVoxelRounded(v, seedWorldMm);
	if (!seedVox) {
		return emptyStructureClassification(metalThresholdHu);
	}

	const minToothHu =
		options?.minToothHu !== undefined && Number.isFinite(options.minToothHu)
			? options.minToothHu
			: DEFAULT_TOOTH_MIN_HU;
	const boneThresholdHu =
		options?.boneThresholdHu !== undefined && Number.isFinite(options.boneThresholdHu)
			? options.boneThresholdHu
			: DEFAULT_BONE_CONTACT_HU;
	const seedHU = v.data[seedVox.z * v.sliceStride + seedVox.y * v.width + seedVox.x] ?? -1024;
	if (seedHU < minToothHu) {
		return emptyStructureClassification(metalThresholdHu);
	}

	const halfExtentMm: Point3D = {
		x:
			options?.roiHalfExtentMm && Number.isFinite(options.roiHalfExtentMm.x) && options.roiHalfExtentMm.x > 0
				? options.roiHalfExtentMm.x
				: DEFAULT_STRUCTURE_ROI_HALF_EXTENT_MM.x,
		y:
			options?.roiHalfExtentMm && Number.isFinite(options.roiHalfExtentMm.y) && options.roiHalfExtentMm.y > 0
				? options.roiHalfExtentMm.y
				: DEFAULT_STRUCTURE_ROI_HALF_EXTENT_MM.y,
		z:
			options?.roiHalfExtentMm && Number.isFinite(options.roiHalfExtentMm.z) && options.roiHalfExtentMm.z > 0
				? options.roiHalfExtentMm.z
				: DEFAULT_STRUCTURE_ROI_HALF_EXTENT_MM.z,
	};
	const maxVoxels = Math.max(
		16,
		Math.min(HARD_TOOTH_MAX_VOXELS, Math.floor(options?.maxVoxels ?? DEFAULT_TOOTH_MAX_VOXELS)),
	);
	const minVoxels = Math.max(3, Math.floor(options?.minVoxels ?? DEFAULT_TOOTH_MIN_VOXELS));
	const crownDirection: "+z" | "-z" = options?.crownDirection === "-z" ? "-z" : "+z";
	const upSign = crownDirection === "-z" ? -1 : 1;

	// If seed lies directly inside metal, isolate the metal fixture so dense cortical bone cannot merge in.
	const seedIsMetal = seedHU >= metalThresholdHu;
	const growthMinHu = seedIsMetal ? metalThresholdHu : minToothHu;

	const roi = buildLocalRoi(v, [seedVox], halfExtentMm);
	// state: 0 = unvisited, 1 = visited/outside, 2 = inside component
	const state = new Uint8Array(roi.total);
	const queue = new Int32Array(Math.min(roi.total, maxVoxels + 1));
	const collected = new Int32Array(Math.min(roi.total, maxVoxels));
	const seedLocal =
		(seedVox.z - roi.z0) * roi.rSlice + (seedVox.y - roi.y0) * roi.rx + (seedVox.x - roi.x0);
	state[seedLocal] = 2;
	let head = 0;
	let tail = 0;
	let count = 0;
	let metalCount = 0;
	let visits = 0;
	queue[tail++] = seedLocal;

	while (head < tail && count < maxVoxels) {
		if ((visits & 1023) === 0 && options?.signal?.aborted) {
			return emptyStructureClassification(metalThresholdHu);
		}
		visits++;
		const curLocal = queue[head++] ?? 0;
		collected[count++] = curLocal;

		const lz = Math.floor(curLocal / roi.rSlice);
		const lrem = curLocal - lz * roi.rSlice;
		const ly = Math.floor(lrem / roi.rx);
		const lx = lrem - ly * roi.rx;
		const gIdx = (roi.z0 + lz) * v.sliceStride + (roi.y0 + ly) * v.width + (roi.x0 + lx);
		if ((v.data[gIdx] ?? -1024) >= metalThresholdHu) {
			metalCount++;
		}

		for (const off of NEIGHBORS_6) {
			const nlx = lx + off[0];
			const nly = ly + off[1];
			const nlz = lz + off[2];
			if (nlx < 0 || nlx >= roi.rx || nly < 0 || nly >= roi.ry || nlz < 0 || nlz >= roi.rz) {
				continue;
			}
			const nLocal = nlz * roi.rSlice + nly * roi.rx + nlx;
			if ((state[nLocal] ?? 0) !== 0) continue;
			const ngIdx = (roi.z0 + nlz) * v.sliceStride + (roi.y0 + nly) * v.width + (roi.x0 + nlx);
			const hu = v.data[ngIdx] ?? -1024;
			if (hu >= growthMinHu) {
				if (tail < queue.length) {
					state[nLocal] = 2;
					queue[tail++] = nLocal;
				}
			} else {
				state[nLocal] = 1;
			}
		}
	}

	if (count < minVoxels) {
		return emptyStructureClassification(metalThresholdHu);
	}

	const metalVoxelFraction = metalCount / count;
	const useMetalOnlyPca = !seedIsMetal && metalVoxelFraction >= IMPLANT_MIN_METAL_FRACTION && metalCount >= 3;

	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;
	let pcaCount = 0;
	for (let i = 0; i < count; i++) {
		const localIdx = collected[i] ?? 0;
		const lz = Math.floor(localIdx / roi.rSlice);
		const lrem = localIdx - lz * roi.rSlice;
		const ly = Math.floor(lrem / roi.rx);
		const lx = lrem - ly * roi.rx;
		if (useMetalOnlyPca) {
			const gIdx = (roi.z0 + lz) * v.sliceStride + (roi.y0 + ly) * v.width + (roi.x0 + lx);
			if ((v.data[gIdx] ?? -1024) < metalThresholdHu) continue;
		}
		sumX += v.ox + (roi.x0 + lx) * v.sx;
		sumY += v.oy + (roi.y0 + ly) * v.sy;
		sumZ += v.oz + (roi.z0 + lz) * v.sz;
		pcaCount++;
	}
	if (pcaCount < 3) {
		return emptyStructureClassification(metalThresholdHu);
	}

	const cx = sumX / pcaCount;
	const cy = sumY / pcaCount;
	const cz = sumZ / pcaCount;
	let cxx = 0;
	let cxy = 0;
	let cxz = 0;
	let cyy = 0;
	let cyz = 0;
	let czz = 0;
	for (let i = 0; i < count; i++) {
		const localIdx = collected[i] ?? 0;
		const lz = Math.floor(localIdx / roi.rSlice);
		const lrem = localIdx - lz * roi.rSlice;
		const ly = Math.floor(lrem / roi.rx);
		const lx = lrem - ly * roi.rx;
		if (useMetalOnlyPca) {
			const gIdx = (roi.z0 + lz) * v.sliceStride + (roi.y0 + ly) * v.width + (roi.x0 + lx);
			if ((v.data[gIdx] ?? -1024) < metalThresholdHu) continue;
		}
		const dx = v.ox + (roi.x0 + lx) * v.sx - cx;
		const dy = v.oy + (roi.y0 + ly) * v.sy - cy;
		const dz = v.oz + (roi.z0 + lz) * v.sz - cz;
		cxx += dx * dx;
		cxy += dx * dy;
		cxz += dx * dz;
		cyy += dy * dy;
		cyz += dy * dz;
		czz += dz * dz;
	}

	const invN = 1 / pcaCount;
	const { eigenvalues, eigenvectors } = jacobiEigenSymmetric3x3([
		cxx * invN, cxy * invN, cxz * invN,
		cxy * invN, cyy * invN, cyz * invN,
		cxz * invN, cyz * invN, czz * invN,
	]);
	let axis = eigenvectors[0];
	if (axis.z * upSign < 0) {
		axis = { x: -axis.x, y: -axis.y, z: -axis.z };
	}
	const elongationRatio =
		eigenvalues[1] > 1e-6 ? Math.sqrt(Math.max(0, eigenvalues[0]) / eigenvalues[1]) : 1;
	const crossSectionCircularity =
		eigenvalues[1] > 1e-6 ? clamp01(Math.max(0, eigenvalues[2]) / eigenvalues[1]) : 0;

	let minP0 = Number.POSITIVE_INFINITY;
	let maxP0 = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < count; i++) {
		const localIdx = collected[i] ?? 0;
		const lz = Math.floor(localIdx / roi.rSlice);
		const lrem = localIdx - lz * roi.rSlice;
		const ly = Math.floor(lrem / roi.rx);
		const lx = lrem - ly * roi.rx;
		const dx = v.ox + (roi.x0 + lx) * v.sx - cx;
		const dy = v.oy + (roi.y0 + ly) * v.sy - cy;
		const dz = v.oz + (roi.z0 + lz) * v.sz - cz;
		const p0 = dx * axis.x + dy * axis.y + dz * axis.z;
		if (p0 < minP0) minP0 = p0;
		if (p0 > maxP0) maxP0 = p0;
	}
	const pad0 = Math.abs(axis.x) * v.sx + Math.abs(axis.y) * v.sy + Math.abs(axis.z) * v.sz;
	const spanP0 = Math.max(1e-6, maxP0 - minP0);
	const lengthMm = Math.max(0, spanP0 + pad0);

	// Inspect boundary voxels for bone contact (fraction on apical/middle <= 60%, depth over full axial span).
	let apicalBoundaryCount = 0;
	let boneContactBoundaryCount = 0;
	let anyBoneContactCount = 0;
	let minBoneP0 = Number.POSITIVE_INFINITY;
	let maxBoneP0 = Number.NEGATIVE_INFINITY;
	let underFaceCount = 0;
	let airUnderFaceCount = 0;

	for (let i = 0; i < count; i++) {
		const localIdx = collected[i] ?? 0;
		const lz = Math.floor(localIdx / roi.rSlice);
		const lrem = localIdx - lz * roi.rSlice;
		const ly = Math.floor(lrem / roi.rx);
		const lx = lrem - ly * roi.rx;
		const gx = roi.x0 + lx;
		const gy = roi.y0 + ly;
		const gz = roi.z0 + lz;
		const dx = v.ox + gx * v.sx - cx;
		const dy = v.oy + gy * v.sy - cy;
		const dz = v.oz + gz * v.sz - cz;
		const p0 = dx * axis.x + dy * axis.y + dz * axis.z;
		const projNorm = (p0 - minP0) / spanP0;

		let isApicalBoundary = false;
		let touchesBone = false;
		for (const off of NEIGHBORS_6) {
			const ngx = gx + off[0];
			const ngy = gy + off[1];
			const ngz = gz + off[2];
			if (ngx < 0 || ngx >= v.width || ngy < 0 || ngy >= v.height || ngz < 0 || ngz >= v.depth) {
				continue;
			}
			const insideRoi =
				ngx >= roi.x0 && ngx <= roi.x1 &&
				ngy >= roi.y0 && ngy <= roi.y1 &&
				ngz >= roi.z0 && ngz <= roi.z1;
			if (insideRoi) {
				const nLocal = (ngz - roi.z0) * roi.rSlice + (ngy - roi.y0) * roi.rx + (ngx - roi.x0);
				if ((state[nLocal] ?? 0) === 2) continue;
			}

			const hu1 = v.data[ngz * v.sliceStride + ngy * v.width + ngx] ?? -1024;
			const isBoneNeighbor = hu1 >= boneThresholdHu && hu1 < growthMinHu;
			let hitsBone = isBoneNeighbor;
			if (!hitsBone && hu1 < boneThresholdHu) {
				// Probe one extra step outward (<= 1.1 mm) to bridge a thin PDL gap around natural roots.
				const stepMm = off[0] !== 0 ? v.sx : off[1] !== 0 ? v.sy : v.sz;
				if (stepMm * 2 <= PDL_PROBE_MAX_DIST_MM) {
					const n2x = gx + off[0] * 2;
					const n2y = gy + off[1] * 2;
					const n2z = gz + off[2] * 2;
					if (n2x >= 0 && n2x < v.width && n2y >= 0 && n2y < v.height && n2z >= 0 && n2z < v.depth) {
						const hu2 = v.data[n2z * v.sliceStride + n2y * v.width + n2x] ?? -1024;
						if (hu2 >= boneThresholdHu && hu2 < growthMinHu) {
							hitsBone = true;
						}
					}
				}
			}

			if (hitsBone) {
				touchesBone = true;
			}
			if (projNorm <= 0.6) {
				isApicalBoundary = true;
			}
			if (projNorm <= 0.25 && off[2] * upSign < 0) {
				underFaceCount++;
				if (hu1 <= AIR_UNDERNEATH_MAX_HU) {
					airUnderFaceCount++;
				}
			}
		}

		if (touchesBone) {
			anyBoneContactCount++;
			if (p0 < minBoneP0) minBoneP0 = p0;
			if (p0 > maxBoneP0) maxBoneP0 = p0;
		}
		if (isApicalBoundary) {
			apicalBoundaryCount++;
			if (touchesBone) {
				boneContactBoundaryCount++;
			}
		}
	}

	const boneContactFraction =
		apicalBoundaryCount > 0 ? boneContactBoundaryCount / apicalBoundaryCount : 0;
	const rootDepthMm =
		anyBoneContactCount > 0 && Number.isFinite(minBoneP0) && Number.isFinite(maxBoneP0)
			? Math.max(0, maxBoneP0 - minBoneP0 + pad0)
			: 0;
	const crownAirUnderneathFraction =
		underFaceCount > 0 ? airUnderFaceCount / underFaceCount : 0;

	const isImplant =
		metalVoxelFraction >= IMPLANT_MIN_METAL_FRACTION &&
		elongationRatio >= IMPLANT_MIN_ELONGATION &&
		crossSectionCircularity >= IMPLANT_MIN_CIRCULARITY &&
		boneContactFraction >= IMPLANT_MIN_BONE_CONTACT_FRACTION &&
		rootDepthMm >= IMPLANT_MIN_INTRAOSSEOUS_MM;
	if (isImplant) {
		const confidence = clamp01(
			0.55 +
				0.15 * Math.min(1, (metalVoxelFraction - IMPLANT_MIN_METAL_FRACTION) / 0.45) +
				0.15 * Math.min(1, (crossSectionCircularity - IMPLANT_MIN_CIRCULARITY) / 0.35) +
				0.14 * Math.min(1, boneContactFraction),
		);
		return {
			kind: "implant",
			confidence,
			metalThresholdHuUsed: metalThresholdHu,
			metalVoxelFraction,
			metalCoreVoxelCount: metalCount,
			boneContactFraction,
			rootDepthMm,
			lengthMm,
			elongationRatio,
			crossSectionCircularity,
			crownAirUnderneathFraction,
			hintRu: "Плотный металлический цилиндр в кости, похожий на имплантат. Проверьте контур на срезах.",
		};
	}

	const isPontic =
		lengthMm <= PONTIC_MAX_LENGTH_MM &&
		boneContactFraction <= PONTIC_MAX_BONE_CONTACT_FRACTION &&
		rootDepthMm <= PONTIC_MAX_ROOT_DEPTH_MM;
	if (isPontic) {
		const confidence = clamp01(
			0.55 +
				0.2 * (1 - boneContactFraction / Math.max(0.01, PONTIC_MAX_BONE_CONTACT_FRACTION)) +
				0.2 * crownAirUnderneathFraction,
		);
		return {
			kind: "pontic",
			confidence,
			metalThresholdHuUsed: metalThresholdHu,
			metalVoxelFraction,
			metalCoreVoxelCount: metalCount,
			boneContactFraction,
			rootDepthMm,
			lengthMm,
			elongationRatio,
			crossSectionCircularity,
			crownAirUnderneathFraction,
			hintRu: "Коронка без корня в кости, похожая на навесную часть протеза. Проверьте контур на срезах.",
		};
	}

	return {
		kind: "natural",
		confidence: clamp01(0.5 + 0.35 * boneContactFraction - 0.25 * metalVoxelFraction),
		metalThresholdHuUsed: metalThresholdHu,
		metalVoxelFraction,
		metalCoreVoxelCount: metalCount,
		boneContactFraction,
		rootDepthMm,
		lengthMm,
		elongationRatio,
		crossSectionCircularity,
		crownAirUnderneathFraction,
		hintRu: null,
	};
}

/**
 * Computes mutual voxel overlap fraction `|A ∩ B| / min(|A|, |B|)` in `[0..1]`
 * for two segmented tooth voxel-index lists (deduplicated, NaN-safe).
 * Compare against `TOOTH_QA_OVERLAP_THRESHOLD` (`0.08`) to flag merged neighbors.
 */
export function computeToothMaskOverlapFraction(
	maskA: Int32Array | readonly number[] | null | undefined,
	maskB: Int32Array | readonly number[] | null | undefined,
): number {
	if (!maskA || !maskB || maskA.length === 0 || maskB.length === 0) {
		return 0;
	}
	const setA = new Set<number>();
	for (let i = 0; i < maskA.length; i++) {
		const idx = maskA[i];
		if (idx !== undefined && Number.isFinite(idx)) {
			setA.add(idx);
		}
	}
	if (setA.size === 0) return 0;

	const setB = new Set<number>();
	for (let i = 0; i < maskB.length; i++) {
		const idx = maskB[i];
		if (idx !== undefined && Number.isFinite(idx)) {
			setB.add(idx);
		}
	}
	if (setB.size === 0) return 0;

	const smaller = setA.size <= setB.size ? setA : setB;
	const larger = setA.size <= setB.size ? setB : setA;
	let shared = 0;
	for (const idx of smaller) {
		if (larger.has(idx)) {
			shared++;
		}
	}
	return shared / smaller.size;
}
