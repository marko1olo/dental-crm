/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk
 * Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * cbctLesionVolume3D.ts — 3D region-growing volumetric segmentation for
 * periapical osteolytic lesions / cysts inside Int16Array CBCT volumes (Oraxis CT `lesion.pyd` parity).
 *
 * Memory guarantees (4GB RAM / HDD safe):
 * - Never allocates a full-volume visited mask (avoids 105 MB allocation on 512×512×400 CBCT).
 * - Never allocates a float32 crop copy or an N×3 point-cloud array for PCA.
 * - Uses open-addressing `Int32Array` hash set (`2×` capacity, <= 2 MiB max) + compact `Int32Array` BFS queue capped at `maxVoxels`.
 * - Rejects dense bone/enamel seeds explicitly via 3×3×3 neighborhood mean (`seedMeanHU`).
 * - Detects unenclosed lesions leaking (> 3%) across the 6 faces of the ±15 mm local window on the fly.
 * - Computes oriented 3D diameters via 2-pass 3×3 covariance + Jacobi eigendecomposition directly from the BFS queue.
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import {
	classifyPeriapicalLesionData,
	type PeriapicalLesionClassification,
} from "../radiologyMeasurementMath";
import { jacobiEigenSymmetric3x3 } from "./cbctToothAxisSegmentation";

export const DEFAULT_LESION_BONE_THRESHOLD_HU = 300;
export const DEFAULT_LESION_ADAPTIVE_DELTA_HU = 220;
export const DEFAULT_LESION_LOWER_THRESHOLD_HU = -500;
export const DEFAULT_LESION_MAX_VOXELS = 50_000;
export const HARD_LESION_MAX_VOXELS = 250_000;
export const DEFAULT_LESION_WINDOW_RADIUS_MM = 15;
export const DEFAULT_LESION_LEAK_RATIO_THRESHOLD = 0.03;

export type LesionAxis3 = readonly [number, number, number];
export type LesionPrincipalAxes = readonly [LesionAxis3, LesionAxis3, LesionAxis3];

export interface LesionRegionGrowOptions {
	/** HU ceiling above which a seed click is rejected as dense bone/enamel (default 300 HU). */
	readonly boneThresholdHU?: number | undefined;
	/** Optional explicit upper HU threshold for region growth (still clamped <= boneThresholdHU unless allowAboveBoneThreshold). */
	readonly maxThresholdHU?: number | undefined;
	/** Adaptive range added above seed HU when maxThresholdHU is not supplied (default 220 HU). */
	readonly adaptiveDeltaHU?: number | undefined;
	/** Optional lower HU bound to keep growth above extreme noise (default -500 HU). */
	readonly minThresholdHU?: number | undefined;
	/** Half-size (radius) in mm of the local crop window used for bounded growth and leak detection (default 15 mm). */
	readonly windowRadiusMm?: number | undefined;
	/** Hard voxel limit protecting RAM on low-spec workstations (default 50 000, hard cap 250 000). */
	readonly maxVoxels?: number | undefined;
	/** 6-connected avoids diagonal leaking through thin cortical bone (default 6). */
	readonly connectivity?: 6 | 26 | undefined;
	/** Explicit opt-in if caller intentionally segments denser material above boneThresholdHU. */
	readonly allowAboveBoneThreshold?: boolean | undefined;
}

export interface LesionVoxelBbox {
	readonly minX: number;
	readonly maxX: number;
	readonly minY: number;
	readonly maxY: number;
	readonly minZ: number;
	readonly maxZ: number;
}

export interface LesionSegmentationFailure {
	readonly ok: false;
	readonly code: "INVALID_VOLUME" | "SEED_OUT_OF_BOUNDS" | "SEED_IN_BONE" | "SEED_BELOW_MIN_HU";
	readonly seedHU?: number | undefined;
	readonly seedMeanHU?: number | undefined;
	readonly reasonRu: string;
}

export interface LesionSegmentationSuccess {
	readonly ok: true;
	readonly voxelCount: number;
	readonly voxelVolumeMm3: number;
	readonly volumeMm3: number;
	readonly volumeCm3: number;
	readonly equivalentDiameterMm: number;
	readonly seedVoxel: Point3D;
	readonly seedHU: number;
	readonly seedMeanHU?: number | undefined;
	readonly lowerThresholdHU: number;
	readonly upperThresholdHU: number;
	readonly meanHU: number;
	readonly minHU: number;
	readonly maxHU: number;
	readonly bboxVoxel: LesionVoxelBbox;
	readonly bboxSizeMm: Point3D;
	readonly maxExtentMm: number;
	readonly orientedSizesMm?: readonly [number, number, number] | undefined;
	readonly principalAxes?: LesionPrincipalAxes | undefined;
	readonly centroidVoxel: Point3D;
	readonly centroidWorldMm: Point3D;
	readonly touchesBoundary: boolean;
	readonly boundaryLeakRatio?: number | undefined;
	readonly isUnenclosedLesion?: boolean | undefined;
	readonly truncated: boolean;
	readonly maxVoxelsApplied: number;
	readonly classification: PeriapicalLesionClassification;
	readonly classificationLabel: string;
	readonly summaryRu: string;
	readonly warningRu?: string | undefined;
}

export type LesionSegmentationResult = LesionSegmentationSuccess | LesionSegmentationFailure;

const NEIGHBORS_6: readonly (readonly [number, number, number])[] = [
	[1, 0, 0],
	[-1, 0, 0],
	[0, 1, 0],
	[0, -1, 0],
	[0, 0, 1],
	[0, 0, -1],
];

const NEIGHBORS_26: readonly (readonly [number, number, number])[] = (() => {
	const offsets: [number, number, number][] = [];
	for (let dz = -1; dz <= 1; dz++) {
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				if (dx === 0 && dy === 0 && dz === 0) continue;
				offsets.push([dx, dy, dz]);
			}
		}
	}
	return offsets;
})();

function formatRuOneDecimal(value: number): string {
	const safe = Object.is(value, -0) ? 0 : value;
	return safe.toFixed(1).replace(".", ",");
}

function normalizeZero(value: number): number {
	return Math.abs(value) < 1e-12 ? 0 : value;
}

function computeSeedMean3x3x3(
	data: Int16Array,
	width: number,
	height: number,
	depth: number,
	sliceStride: number,
	cx: number,
	cy: number,
	cz: number,
): number {
	const x0 = cx > 0 ? cx - 1 : 0;
	const x1 = cx + 1 < width ? cx + 1 : width - 1;
	const y0 = cy > 0 ? cy - 1 : 0;
	const y1 = cy + 1 < height ? cy + 1 : height - 1;
	const z0 = cz > 0 ? cz - 1 : 0;
	const z1 = cz + 1 < depth ? cz + 1 : depth - 1;
	let sum = 0;
	let count = 0;
	for (let z = z0; z <= z1; z++) {
		const zOff = z * sliceStride;
		for (let y = y0; y <= y1; y++) {
			const rowOff = zOff + y * width;
			for (let x = x0; x <= x1; x++) {
				sum += data[rowOff + x] ?? 0;
				count += 1;
			}
		}
	}
	return count > 0 ? sum / count : (data[cz * sliceStride + cy * width + cx] ?? 0);
}

function computeOrientedPcaExtents(
	queue: Int32Array,
	processedCount: number,
	width: number,
	sliceStride: number,
	sx: number,
	sy: number,
	sz: number,
	meanX: number,
	meanY: number,
	meanZ: number,
): {
	readonly orientedSizesMm: readonly [number, number, number];
	readonly principalAxes: LesionPrincipalAxes;
} {
	if (processedCount < 3) {
		const identity: LesionPrincipalAxes = [
			[1, 0, 0],
			[0, 1, 0],
			[0, 0, 1],
		];
		let min0 = Infinity;
		let max0 = -Infinity;
		let min1 = Infinity;
		let max1 = -Infinity;
		let min2 = Infinity;
		let max2 = -Infinity;
		for (let k = 0; k < processedCount; k++) {
			const idx = queue[k] ?? -1;
			if (idx < 0) continue;
			const z = (idx / sliceStride) | 0;
			const rem = idx - z * sliceStride;
			const y = (rem / width) | 0;
			const x = rem - y * width;
			if (x < min0) min0 = x;
			if (x > max0) max0 = x;
			if (y < min1) min1 = y;
			if (y > max1) max1 = y;
			if (z < min2) min2 = z;
			if (z > max2) max2 = z;
		}
		const sxSpan = processedCount > 0 ? (max0 - min0 + 1) * sx : 0;
		const sySpan = processedCount > 0 ? (max1 - min1 + 1) * sy : 0;
		const szSpan = processedCount > 0 ? (max2 - min2 + 1) * sz : 0;
		const items: { size: number; axis: LesionAxis3 }[] = [
			{ size: sxSpan, axis: identity[0] },
			{ size: sySpan, axis: identity[1] },
			{ size: szSpan, axis: identity[2] },
		];
		items.sort((a, b) => b.size - a.size);
		return {
			orientedSizesMm: [
				Number((items[0]?.size ?? 0).toFixed(2)),
				Number((items[1]?.size ?? 0).toFixed(2)),
				Number((items[2]?.size ?? 0).toFixed(2)),
			],
			principalAxes: [
				items[0]?.axis ?? [1, 0, 0],
				items[1]?.axis ?? [0, 1, 0],
				items[2]?.axis ?? [0, 0, 1],
			],
		};
	}

	// Pass 1: symmetric 3×3 covariance matrix in centered patient-space mm (zero point array).
	let c00 = 0;
	let c01 = 0;
	let c02 = 0;
	let c11 = 0;
	let c12 = 0;
	let c22 = 0;
	for (let k = 0; k < processedCount; k++) {
		const idx = queue[k] ?? -1;
		if (idx < 0) continue;
		const z = (idx / sliceStride) | 0;
		const rem = idx - z * sliceStride;
		const y = (rem / width) | 0;
		const x = rem - y * width;
		const px = (x - meanX) * sx;
		const py = (y - meanY) * sy;
		const pz = (z - meanZ) * sz;
		c00 += px * px;
		c01 += px * py;
		c02 += px * pz;
		c11 += py * py;
		c12 += py * pz;
		c22 += pz * pz;
	}
	const invN = 1 / (processedCount - 1);
	const { eigenvectors } = jacobiEigenSymmetric3x3([
		c00 * invN, c01 * invN, c02 * invN,
		c01 * invN, c11 * invN, c12 * invN,
		c02 * invN, c12 * invN, c22 * invN,
	]);

	const e0 = eigenvectors[0];
	const e1 = eigenvectors[1];
	const e2raw = eigenvectors[2];
	const a0: LesionAxis3 = [e0.x, e0.y, e0.z];
	const a1: LesionAxis3 = [e1.x, e1.y, e1.z];
	const crossX = a0[1] * a1[2] - a0[2] * a1[1];
	const crossY = a0[2] * a1[0] - a0[0] * a1[2];
	const crossZ = a0[0] * a1[1] - a0[1] * a1[0];
	const handDot = crossX * e2raw.x + crossY * e2raw.y + crossZ * e2raw.z;
	const a2: LesionAxis3 = handDot >= 0 ? [e2raw.x, e2raw.y, e2raw.z] : [-e2raw.x, -e2raw.y, -e2raw.z];

	// Pass 2: min/max projection extents along the 3 orthonormal principal axes.
	let min0 = Infinity;
	let max0 = -Infinity;
	let min1 = Infinity;
	let max1 = -Infinity;
	let min2 = Infinity;
	let max2 = -Infinity;
	for (let k = 0; k < processedCount; k++) {
		const idx = queue[k] ?? -1;
		if (idx < 0) continue;
		const z = (idx / sliceStride) | 0;
		const rem = idx - z * sliceStride;
		const y = (rem / width) | 0;
		const x = rem - y * width;
		const px = (x - meanX) * sx;
		const py = (y - meanY) * sy;
		const pz = (z - meanZ) * sz;
		const p0 = px * a0[0] + py * a0[1] + pz * a0[2];
		const p1 = px * a1[0] + py * a1[1] + pz * a1[2];
		const p2 = px * a2[0] + py * a2[1] + pz * a2[2];
		if (p0 < min0) min0 = p0;
		if (p0 > max0) max0 = p0;
		if (p1 < min1) min1 = p1;
		if (p1 > max1) max1 = p1;
		if (p2 < min2) min2 = p2;
		if (p2 > max2) max2 = p2;
	}

	const thick0 = Math.abs(a0[0]) * sx + Math.abs(a0[1]) * sy + Math.abs(a0[2]) * sz;
	const thick1 = Math.abs(a1[0]) * sx + Math.abs(a1[1]) * sy + Math.abs(a1[2]) * sz;
	const thick2 = Math.abs(a2[0]) * sx + Math.abs(a2[1]) * sy + Math.abs(a2[2]) * sz;

	const pairs: { size: number; axis: LesionAxis3 }[] = [
		{ size: max0 - min0 + thick0, axis: [normalizeZero(a0[0]), normalizeZero(a0[1]), normalizeZero(a0[2])] },
		{ size: max1 - min1 + thick1, axis: [normalizeZero(a1[0]), normalizeZero(a1[1]), normalizeZero(a1[2])] },
		{ size: max2 - min2 + thick2, axis: [normalizeZero(a2[0]), normalizeZero(a2[1]), normalizeZero(a2[2])] },
	];
	pairs.sort((lhs, rhs) => rhs.size - lhs.size);

	return {
		orientedSizesMm: [
			Number((pairs[0]?.size ?? 0).toFixed(2)),
			Number((pairs[1]?.size ?? 0).toFixed(2)),
			Number((pairs[2]?.size ?? 0).toFixed(2)),
		],
		principalAxes: [
			pairs[0]?.axis ?? [1, 0, 0],
			pairs[1]?.axis ?? [0, 1, 0],
			pairs[2]?.axis ?? [0, 0, 1],
		],
	};
}

function validateVolume(volume: CbctVoxelVolume | null | undefined): {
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
} | null {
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
	const expectedLength = sliceStride * depth;
	if (volume.data.length < expectedLength) {
		return null;
	}
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	if (
		!Number.isFinite(sx) ||
		!Number.isFinite(sy) ||
		!Number.isFinite(sz) ||
		sx <= 0 ||
		sy <= 0 ||
		sz <= 0
	) {
		return null;
	}
	const ox = Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0;
	const oy = Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0;
	const oz = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	return { data: volume.data, width, height, depth, sliceStride, sx, sy, sz, ox, oy, oz };
}

/**
 * Segments a 3D radiolucent lesion starting at integer voxel coordinates `(x, y, z)`.
 * Bounded memory (open-addressing `Int32Array` hash set + `Int32Array` queue) for 4GB RAM safety.
 */
export function segmentLesionVolume3D(
	volume: CbctVoxelVolume | null | undefined,
	seedVoxel: Point3D,
	options?: LesionRegionGrowOptions,
): LesionSegmentationResult {
	const v = validateVolume(volume);
	if (!v) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			reasonRu: "Объём КТ не загружен или повреждён.",
		};
	}

	if (
		!Number.isFinite(seedVoxel.x) ||
		!Number.isFinite(seedVoxel.y) ||
		!Number.isFinite(seedVoxel.z)
	) {
		return {
			ok: false,
			code: "SEED_OUT_OF_BOUNDS",
			reasonRu: "Точка вне КТ.",
		};
	}

	const sx0 = Math.round(seedVoxel.x);
	const sy0 = Math.round(seedVoxel.y);
	const sz0 = Math.round(seedVoxel.z);
	if (
		sx0 < 0 ||
		sx0 >= v.width ||
		sy0 < 0 ||
		sy0 >= v.height ||
		sz0 < 0 ||
		sz0 >= v.depth
	) {
		return {
			ok: false,
			code: "SEED_OUT_OF_BOUNDS",
			reasonRu: "Точка вне границ КТ-исследования.",
		};
	}

	const seedIndex = sz0 * v.sliceStride + sy0 * v.width + sx0;
	const seedHU = v.data[seedIndex] ?? 0;
	const rawSeedMeanHU = computeSeedMean3x3x3(
		v.data,
		v.width,
		v.height,
		v.depth,
		v.sliceStride,
		sx0,
		sy0,
		sz0,
	);
	const seedMeanHU = Number(rawSeedMeanHU.toFixed(1));

	const boneThresholdHU =
		options?.boneThresholdHU !== undefined && Number.isFinite(options.boneThresholdHU)
			? options.boneThresholdHU
			: DEFAULT_LESION_BONE_THRESHOLD_HU;
	const adaptiveDeltaHU =
		options?.adaptiveDeltaHU !== undefined && Number.isFinite(options.adaptiveDeltaHU) && options.adaptiveDeltaHU >= 0
			? options.adaptiveDeltaHU
			: DEFAULT_LESION_ADAPTIVE_DELTA_HU;
	const hasExplicitMinThreshold =
		options?.minThresholdHU !== undefined && Number.isFinite(options.minThresholdHU);
	const minAllowedSeedHU =
		hasExplicitMinThreshold && options?.minThresholdHU !== undefined
			? options.minThresholdHU
			: DEFAULT_LESION_LOWER_THRESHOLD_HU;

	if (!options?.allowAboveBoneThreshold && rawSeedMeanHU >= boneThresholdHU) {
		return {
			ok: false,
			code: "SEED_IN_BONE",
			seedHU,
			seedMeanHU,
			reasonRu: "Под точкой кость, а не очаг: щёлкните в тёмную область.",
		};
	}
	if (rawSeedMeanHU < minAllowedSeedHU) {
		return {
			ok: false,
			code: "SEED_BELOW_MIN_HU",
			seedHU,
			seedMeanHU,
			reasonRu: "Под точкой воздушная полость, а не очаг: выберите более плотную ткань у апекса.",
		};
	}

	const lowerThresholdHU = hasExplicitMinThreshold
		? minAllowedSeedHU
		: Math.max(DEFAULT_LESION_LOWER_THRESHOLD_HU, Math.round(rawSeedMeanHU - adaptiveDeltaHU));

	const requestedUpper =
		options?.maxThresholdHU !== undefined && Number.isFinite(options.maxThresholdHU)
			? options.maxThresholdHU
			: Math.round(rawSeedMeanHU + adaptiveDeltaHU);
	const upperThresholdHU = options?.allowAboveBoneThreshold
		? requestedUpper
		: Math.min(boneThresholdHU - 1, requestedUpper);

	const windowRadiusMm =
		options?.windowRadiusMm !== undefined && Number.isFinite(options.windowRadiusMm) && options.windowRadiusMm > 0
			? options.windowRadiusMm
			: DEFAULT_LESION_WINDOW_RADIUS_MM;

	const requestedCap =
		options?.maxVoxels !== undefined && Number.isFinite(options.maxVoxels)
			? Math.floor(options.maxVoxels)
			: DEFAULT_LESION_MAX_VOXELS;
	const maxVoxelsApplied = Math.max(1, Math.min(HARD_LESION_MAX_VOXELS, requestedCap));

	const isSixConnected = options?.connectivity !== 26;
	const neighbors = isSixConnected ? NEIGHBORS_6 : NEIGHBORS_26;
	// Open-addressing Int32Array hash set (power-of-two capacity >= 2 * maxVoxelsApplied; empty slot = -1).
	// For maxVoxelsApplied = 250_000 -> cap = 524_288 (2.0 MiB max, zero GC, O(1) lookup).
	let hashCap = 64;
	const minHashCap = maxVoxelsApplied * 2;
	while (hashCap < minHashCap) {
		hashCap <<= 1;
	}
	const hashMask = hashCap - 1;
	const visitedSlots = new Int32Array(hashCap);
	visitedSlots.fill(-1);

	const queue = new Int32Array(maxVoxelsApplied);
	let head = 0;
	let tail = 0;

	{
		let seedSlot = Math.imul(seedIndex ^ (seedIndex >>> 16), 0x45d9f3b) & hashMask;
		while ((visitedSlots[seedSlot] ?? -1) !== -1) {
			seedSlot = (seedSlot + 1) & hashMask;
		}
		visitedSlots[seedSlot] = seedIndex;
	}
	queue[tail] = seedIndex;
	tail += 1;

	const data = v.data;
	const width = v.width;
	const height = v.height;
	const depth = v.depth;
	const sliceStride = v.sliceStride;
	const wMinus1 = width - 1;
	const hMinus1 = height - 1;
	const dMinus1 = depth - 1;

	// Local crop window (±windowRadiusMm around click, clamped to volume bounds) — zero allocation.
	const halfX = windowRadiusMm / v.sx;
	const halfY = windowRadiusMm / v.sy;
	const halfZ = windowRadiusMm / v.sz;
	const winLoX = Math.max(0, Math.floor(sx0 - halfX));
	const winHiX = Math.min(wMinus1, Math.ceil(sx0 + halfX));
	const winLoY = Math.max(0, Math.floor(sy0 - halfY));
	const winHiY = Math.min(hMinus1, Math.ceil(sy0 + halfY));
	const winLoZ = Math.max(0, Math.floor(sz0 - halfZ));
	const winHiZ = Math.min(dMinus1, Math.ceil(sz0 + halfZ));

	let voxelCount = 0;
	let sumHU = 0;
	let minHU = seedHU;
	let maxHU = seedHU;
	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;
	let minX = sx0;
	let maxX = sx0;
	let minY = sy0;
	let maxY = sy0;
	let minZ = sz0;
	let maxZ = sz0;
	let touchesBoundary = false;
	let windowEdgeVoxels = 0;
	let truncated = false;

	while (head < tail) {
		const idx = queue[head] ?? -1;
		head += 1;
		if (idx < 0) continue;

		const z = (idx / sliceStride) | 0;
		const rem = idx - z * sliceStride;
		const y = (rem / width) | 0;
		const x = rem - y * width;
		const hu = data[idx] ?? 0;

		voxelCount += 1;
		sumHU += hu;
		if (hu < minHU) minHU = hu;
		if (hu > maxHU) maxHU = hu;
		sumX += x;
		sumY += y;
		sumZ += z;
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
		if (z < minZ) minZ = z;
		if (z > maxZ) maxZ = z;
		if (x === 0 || x === wMinus1 || y === 0 || y === hMinus1 || z === 0 || z === dMinus1) {
			touchesBoundary = true;
		}
		if (
			x === winLoX ||
			x === winHiX ||
			y === winLoY ||
			y === winHiY ||
			z === winLoZ ||
			z === winHiZ
		) {
			windowEdgeVoxels += 1;
		}

		if (isSixConnected) {
			for (let dir = 0; dir < 6; dir++) {
				let nIdx = -1;
				if (dir === 0) {
					if (x >= winHiX) continue;
					nIdx = idx + 1;
				} else if (dir === 1) {
					if (x <= winLoX) continue;
					nIdx = idx - 1;
				} else if (dir === 2) {
					if (y >= winHiY) continue;
					nIdx = idx + width;
				} else if (dir === 3) {
					if (y <= winLoY) continue;
					nIdx = idx - width;
				} else if (dir === 4) {
					if (z >= winHiZ) continue;
					nIdx = idx + sliceStride;
				} else {
					if (z <= winLoZ) continue;
					nIdx = idx - sliceStride;
				}
				const nHU = data[nIdx] ?? 0;
				if (nHU < lowerThresholdHU || nHU > upperThresholdHU) continue;
				let slot = Math.imul(nIdx ^ (nIdx >>> 16), 0x45d9f3b) & hashMask;
				let found = false;
				for (;;) {
					const existing = visitedSlots[slot] ?? -1;
					if (existing === nIdx) {
						found = true;
						break;
					}
					if (existing === -1) break;
					slot = (slot + 1) & hashMask;
				}
				if (found) continue;
				if (tail >= maxVoxelsApplied) {
					truncated = true;
					break;
				}
				visitedSlots[slot] = nIdx;
				queue[tail] = nIdx;
				tail += 1;
			}
			if (truncated) break;
		} else {
			for (let i = 0; i < neighbors.length; i++) {
				const offset = neighbors[i];
				if (!offset) continue;
				const nx = x + offset[0];
				const ny = y + offset[1];
				const nz = z + offset[2];
				if (nx < winLoX || nx > winHiX || ny < winLoY || ny > winHiY || nz < winLoZ || nz > winHiZ) {
					continue;
				}
				const nIdx = nz * sliceStride + ny * width + nx;
				const nHU = data[nIdx] ?? 0;
				if (nHU < lowerThresholdHU || nHU > upperThresholdHU) continue;
				let slot = Math.imul(nIdx ^ (nIdx >>> 16), 0x45d9f3b) & hashMask;
				let found = false;
				for (;;) {
					const existing = visitedSlots[slot] ?? -1;
					if (existing === nIdx) {
						found = true;
						break;
					}
					if (existing === -1) break;
					slot = (slot + 1) & hashMask;
				}
				if (found) continue;
				if (tail >= maxVoxelsApplied) {
					truncated = true;
					break;
				}
				visitedSlots[slot] = nIdx;
				queue[tail] = nIdx;
				tail += 1;
			}
			if (truncated) break;
		}
	}

	const voxelVolumeMm3 = v.sx * v.sy * v.sz;
	const volumeMm3 = voxelCount * voxelVolumeMm3;
	const volumeCm3 = volumeMm3 / 1000;
	const equivalentDiameterMm =
		volumeMm3 > 0 ? Math.cbrt((6 * volumeMm3) / Math.PI) : 0;
	const eqAreaMm2 = Math.PI * (equivalentDiameterMm / 2) * (equivalentDiameterMm / 2);
	const clinical = classifyPeriapicalLesionData(eqAreaMm2, equivalentDiameterMm);

	const bboxSizeMm: Point3D = {
		x: Number(((maxX - minX + 1) * v.sx).toFixed(2)),
		y: Number(((maxY - minY + 1) * v.sy).toFixed(2)),
		z: Number(((maxZ - minZ + 1) * v.sz).toFixed(2)),
	};
	const maxExtentMm = Number(
		Math.max(bboxSizeMm.x, bboxSizeMm.y, bboxSizeMm.z).toFixed(2),
	);
	const rawMeanX = sumX / voxelCount;
	const rawMeanY = sumY / voxelCount;
	const rawMeanZ = sumZ / voxelCount;
	const centroidVoxel: Point3D = {
		x: Number(rawMeanX.toFixed(2)),
		y: Number(rawMeanY.toFixed(2)),
		z: Number(rawMeanZ.toFixed(2)),
	};
	const centroidWorldMm: Point3D = {
		x: Number((v.ox + centroidVoxel.x * v.sx).toFixed(2)),
		y: Number((v.oy + centroidVoxel.y * v.sy).toFixed(2)),
		z: Number((v.oz + centroidVoxel.z * v.sz).toFixed(2)),
	};
	const meanHU = Math.round(sumHU / voxelCount);
	const pca = computeOrientedPcaExtents(
		queue,
		head,
		width,
		sliceStride,
		v.sx,
		v.sy,
		v.sz,
		rawMeanX,
		rawMeanY,
		rawMeanZ,
	);
	const boundaryLeakRatio = Number((windowEdgeVoxels / voxelCount).toFixed(4));
	const isUnenclosedLesion = windowEdgeVoxels > DEFAULT_LESION_LEAK_RATIO_THRESHOLD * voxelCount;

	const warnings: string[] = [];
	if (truncated) {
		warnings.push(
			`Достигнут предел выборки (${maxVoxelsApplied} вокселей) — сузьте порог плотности или проверьте сообщение очага с пазухой.`,
		);
	}
	if (isUnenclosedLesion) {
		warnings.push(
			"Очаг не замкнут: вышел за край кости (в канал, пазуху или мягкие ткани). Проверьте на срезах.",
		);
	} else if (touchesBoundary) {
		warnings.push(
			"Область касается границы поля КТ — возможен выход за пределы кортикальной стенки.",
		);
	}

	return {
		ok: true,
		voxelCount,
		voxelVolumeMm3: Number(voxelVolumeMm3.toFixed(6)),
		volumeMm3: Number(volumeMm3.toFixed(2)),
		volumeCm3: Number(volumeCm3.toFixed(3)),
		equivalentDiameterMm: Number(equivalentDiameterMm.toFixed(2)),
		seedVoxel: { x: sx0, y: sy0, z: sz0 },
		seedHU,
		seedMeanHU,
		lowerThresholdHU,
		upperThresholdHU,
		meanHU,
		minHU,
		maxHU,
		bboxVoxel: { minX, maxX, minY, maxY, minZ, maxZ },
		bboxSizeMm,
		maxExtentMm,
		orientedSizesMm: pca.orientedSizesMm,
		principalAxes: pca.principalAxes,
		centroidVoxel,
		centroidWorldMm,
		touchesBoundary,
		boundaryLeakRatio,
		isUnenclosedLesion,
		truncated,
		maxVoxelsApplied,
		classification: clinical.classification,
		classificationLabel: clinical.label,
		summaryRu: `Очаг: ${formatRuOneDecimal(volumeMm3)} мм³ (экв. Ø ${formatRuOneDecimal(equivalentDiameterMm)} мм, средняя плотность ${meanHU} HU)`,
		...(warnings.length > 0 ? { warningRu: warnings.join(" ") } : {}),
	};
}

/**
 * Convenience wrapper mapping physical world coordinates (mm) directly to voxel indices
 * WITHOUT clamping out-of-bounds clicks to the volume border.
 */
export function segmentLesionAtWorldMm(
	volume: CbctVoxelVolume | null | undefined,
	pointMm: Point3D,
	options?: LesionRegionGrowOptions,
): LesionSegmentationResult {
	const v = validateVolume(volume);
	if (!v) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			reasonRu: "Объём КТ не загружен или повреждён.",
		};
	}
	if (!Number.isFinite(pointMm.x) || !Number.isFinite(pointMm.y) || !Number.isFinite(pointMm.z)) {
		return {
			ok: false,
			code: "SEED_OUT_OF_BOUNDS",
			reasonRu: "Точка вне КТ.",
		};
	}
	const seedVoxel: Point3D = {
		x: Math.round((pointMm.x - v.ox) / v.sx),
		y: Math.round((pointMm.y - v.oy) / v.sy),
		z: Math.round((pointMm.z - v.oz) / v.sz),
	};
	return segmentLesionVolume3D(volume, seedVoxel, options);
}
