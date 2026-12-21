/**
 * cbctLesionVolume3D.ts — 1-click 3D region-growing volumetric segmentation for
 * periapical osteolytic lesions / cysts inside Int16Array CBCT volumes (Oraxis CT `lesion.pyd` parity).
 *
 * Memory guarantees (4GB RAM / HDD safe):
 * - Never allocates a full-volume visited mask (avoids 105 MB allocation on 512×512×400 CBCT).
 * - Uses open-addressing `Int32Array` hash set (`2×` capacity, <= 2 MiB max) + compact `Int32Array` BFS queue capped at `maxVoxels`.
 * - Rejects dense bone/enamel seeds explicitly with calm Russian clinical guidance.
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import {
	classifyPeriapicalLesionData,
	type PeriapicalLesionClassification,
} from "../radiologyMeasurementMath";

export const DEFAULT_LESION_BONE_THRESHOLD_HU = 300;
export const DEFAULT_LESION_ADAPTIVE_DELTA_HU = 220;
export const DEFAULT_LESION_LOWER_THRESHOLD_HU = -500;
export const DEFAULT_LESION_MAX_VOXELS = 50_000;
export const HARD_LESION_MAX_VOXELS = 250_000;

export interface LesionRegionGrowOptions {
	/** HU ceiling above which a seed click is rejected as dense bone/enamel (default 300 HU). */
	readonly boneThresholdHU?: number | undefined;
	/** Optional explicit upper HU threshold for region growth (still clamped <= boneThresholdHU unless allowAboveBoneThreshold). */
	readonly maxThresholdHU?: number | undefined;
	/** Adaptive range added above seed HU when maxThresholdHU is not supplied (default 220 HU). */
	readonly adaptiveDeltaHU?: number | undefined;
	/** Optional lower HU bound to keep growth above extreme noise (default -1100 HU). */
	readonly minThresholdHU?: number | undefined;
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
	readonly lowerThresholdHU: number;
	readonly upperThresholdHU: number;
	readonly meanHU: number;
	readonly minHU: number;
	readonly maxHU: number;
	readonly bboxVoxel: LesionVoxelBbox;
	readonly bboxSizeMm: Point3D;
	readonly maxExtentMm: number;
	readonly centroidVoxel: Point3D;
	readonly centroidWorldMm: Point3D;
	readonly touchesBoundary: boolean;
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

	if (!options?.allowAboveBoneThreshold && seedHU >= boneThresholdHU) {
		return {
			ok: false,
			code: "SEED_IN_BONE",
			seedHU,
			reasonRu: "Под точкой плотная кость, а не очаг: щёлкните в более тёмную область.",
		};
	}
	if (seedHU < minAllowedSeedHU) {
		return {
			ok: false,
			code: "SEED_BELOW_MIN_HU",
			seedHU,
			reasonRu: "Под точкой воздушная полость, а не очаг: выберите более плотную ткань у апекса.",
		};
	}

	const lowerThresholdHU = hasExplicitMinThreshold
		? minAllowedSeedHU
		: Math.max(DEFAULT_LESION_LOWER_THRESHOLD_HU, seedHU - adaptiveDeltaHU);

	const requestedUpper =
		options?.maxThresholdHU !== undefined && Number.isFinite(options.maxThresholdHU)
			? options.maxThresholdHU
			: seedHU + adaptiveDeltaHU;
	const upperThresholdHU = options?.allowAboveBoneThreshold
		? requestedUpper
		: Math.min(boneThresholdHU - 1, requestedUpper);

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

		if (isSixConnected) {
			for (let dir = 0; dir < 6; dir++) {
				let nIdx = -1;
				if (dir === 0) {
					if (x >= wMinus1) continue;
					nIdx = idx + 1;
				} else if (dir === 1) {
					if (x <= 0) continue;
					nIdx = idx - 1;
				} else if (dir === 2) {
					if (y >= hMinus1) continue;
					nIdx = idx + width;
				} else if (dir === 3) {
					if (y <= 0) continue;
					nIdx = idx - width;
				} else if (dir === 4) {
					if (z >= dMinus1) continue;
					nIdx = idx + sliceStride;
				} else {
					if (z <= 0) continue;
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
				if (nx < 0 || nx >= width || ny < 0 || ny >= height || nz < 0 || nz >= depth) {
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
	const centroidVoxel: Point3D = {
		x: Number((sumX / voxelCount).toFixed(2)),
		y: Number((sumY / voxelCount).toFixed(2)),
		z: Number((sumZ / voxelCount).toFixed(2)),
	};
	const centroidWorldMm: Point3D = {
		x: Number((v.ox + centroidVoxel.x * v.sx).toFixed(2)),
		y: Number((v.oy + centroidVoxel.y * v.sy).toFixed(2)),
		z: Number((v.oz + centroidVoxel.z * v.sz).toFixed(2)),
	};
	const meanHU = Math.round(sumHU / voxelCount);

	const warnings: string[] = [];
	if (truncated) {
		warnings.push(
			`Достигнут предел выборки (${maxVoxelsApplied} вокселей) — сузьте порог плотности или проверьте сообщение очага с пазухой.`,
		);
	}
	if (touchesBoundary) {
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
		lowerThresholdHU,
		upperThresholdHU,
		meanHU,
		minHU,
		maxHU,
		bboxVoxel: { minX, maxX, minY, maxY, minZ, maxZ },
		bboxSizeMm,
		maxExtentMm,
		centroidVoxel,
		centroidWorldMm,
		touchesBoundary,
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
