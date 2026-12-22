/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * archToothPolarAndRoots.ts — Local polar tooth contour pass (`40×11` rays),
 * tubular 20-point root detector (`_like_root`), multi-root splitting (`premolar` / `upper molar` / `lower molar`),
 * and structure classification (`implant` / `pontic` / `natural`) reusing SSOT helpers.
 *
 * Zero airway logic, zero full-volume allocations, strict AbortSignal support (4 GB RAM / HDD safe).
 */

import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import { computeMetalGlarePenaltyMap } from "../cbctMetalGlareMath";
import {
	DEFAULT_BONE_CONTACT_HU,
	DEFAULT_TOOTH_MIN_HU,
	classifySegmentedStructureKind,
	getFdiToothExpectedDimensions,
	jacobiEigenSymmetric3x3,
	resolveAdaptiveMetalThresholdHu,
	type SegmentedStructureKind,
	type ToothArchKey,
} from "../cbctToothAxisSegmentation";

export const POLAR_RAYS = 40;
export const POLAR_FAN = 11;
export const POLAR_STEP_MM = 0.25;
export const POLAR_MAX_RADIUS_MM = 10.0;
export const POLAR_MAX_NODES = 900;
export const ROOT_RING_SAMPLES = 20;
export const ROOT_DETECTOR_WEIGHTS = {
	inner: 0.575,
	ring: 0.42,
	positive: 0.72,
	contrast: 0.28,
} as const;

/** Canonical root offset templates (MD, BL in mm) from Oraxis `teethpolar.ROOTS`. */
export const ORAXIS_ROOT_OFFSETS_MM = {
	premolar: [
		{ md: -2.0, bl: 0.0 },
		{ md: 2.0, bl: 0.0 },
	] as const,
	upperMolar: [
		{ md: 2.6, bl: 2.0 },
		{ md: -2.6, bl: 2.4 },
		{ md: -0.2, bl: -3.3 },
	] as const,
	lowerMolar: [
		{ md: -2.7, bl: 0.0 },
		{ md: 2.7, bl: 0.0 },
	] as const,
} as const;

export interface PolarToothContourOptions {
	readonly arch?: ToothArchKey | undefined;
	readonly crownDirection?: "+z" | "-z" | undefined;
	readonly expectedLengthMm?: number | undefined;
	readonly expectedWidthMm?: number | undefined;
	readonly expectedDepthMm?: number | undefined;
	readonly minToothHu?: number | undefined;
	readonly dentineHu?: number | null | undefined;
	readonly metalThresholdHu?: number | null | undefined;
	readonly rays?: number | undefined;
	readonly fan?: number | undefined;
	readonly radialStepMm?: number | undefined;
	readonly maxRadiusMm?: number | undefined;
	readonly tangent?: Point3D | undefined;
	readonly normal?: Point3D | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface PolarToothContourResult {
	readonly ok: true;
	readonly pass: "polar";
	readonly centroidMm: Point3D;
	readonly longAxisUnit: Point3D;
	readonly rootApexMm: Point3D;
	readonly crownEndMm: Point3D;
	readonly lengthMm: number;
	readonly widthMm: number;
	readonly thicknessMm: number;
	readonly tiltFromVerticalDeg: number;
	readonly elongationRatio: number;
	readonly hasMetalArtifact: boolean;
	readonly metalVoxelCount: number;
	readonly surfacePointsMm: readonly Point3D[];
	readonly voxelIndices: Int32Array;
	readonly nodeCount: number;
}

export type PolarToothContourFailure = {
	readonly ok: false;
	readonly code: "INVALID_VOLUME" | "TOO_FEW_POINTS" | "ABORTED";
	readonly messageRu: string;
};

export interface DetectedRootBranch {
	readonly rootIndex: number;
	readonly centerMm: Point3D;
	readonly apexMm: Point3D;
	readonly offsetMdMm: number;
	readonly offsetBlMm: number;
	readonly diameterMm: number;
	readonly tubularScore: number;
}

export interface MultiRootDetectionResult {
	readonly expectedRootCount: 1 | 2 | 3;
	readonly detectedRootCount: 1 | 2 | 3;
	readonly roots: readonly DetectedRootBranch[];
	readonly isMultiRootDoubtful: boolean;
	readonly noteRu: string | null;
}

export interface StructureWithImplantBridge {
	readonly kind: SegmentedStructureKind;
	readonly confidence: number;
	readonly metalThresholdHuUsed: number;
	readonly metalVoxelFraction: number;
	readonly boneContactFraction: number;
	readonly rootDepthMm: number;
	readonly hintRu: string | null;
}

function normalize3(v: Point3D, fallback: Point3D): Point3D {
	const len = Math.hypot(v.x, v.y, v.z);
	if (!Number.isFinite(len) || len < 1e-6) return fallback;
	return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function cross3(a: Point3D, b: Point3D): Point3D {
	return {
		x: a.y * b.z - a.z * b.y,
		y: a.z * b.x - a.x * b.z,
		z: a.x * b.y - a.y * b.x,
	};
}

function sampleHuTrilinear(volume: CbctVoxelVolume, wx: number, wy: number, wz: number): number {
	const data = volume.data;
	if (!data) return -1024;
	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const fx = (wx - volume.originMm.x) / sx;
	const fy = (wy - volume.originMm.y) / sy;
	const fz = (wz - volume.originMm.z) / sz;
	if (fx < 0 || fy < 0 || fz < 0 || fx > width - 1 || fy > height - 1 || fz > depth - 1) {
		return -1024;
	}
	const x0 = Math.floor(fx);
	const y0 = Math.floor(fy);
	const z0 = Math.floor(fz);
	const x1 = Math.min(width - 1, x0 + 1);
	const y1 = Math.min(height - 1, y0 + 1);
	const z1 = Math.min(depth - 1, z0 + 1);
	const dx = fx - x0;
	const dy = fy - y0;
	const dz = fz - z0;
	const sliceStride = width * height;
	const z0Off = z0 * sliceStride;
	const z1Off = z1 * sliceStride;

	const c000 = data[z0Off + y0 * width + x0] ?? -1024;
	const c100 = data[z0Off + y0 * width + x1] ?? -1024;
	const c010 = data[z0Off + y1 * width + x0] ?? -1024;
	const c110 = data[z0Off + y1 * width + x1] ?? -1024;
	const c001 = data[z1Off + y0 * width + x0] ?? -1024;
	const c101 = data[z1Off + y0 * width + x1] ?? -1024;
	const c011 = data[z1Off + y1 * width + x0] ?? -1024;
	const c111 = data[z1Off + y1 * width + x1] ?? -1024;

	const c00 = c000 * (1 - dx) + c100 * dx;
	const c10 = c010 * (1 - dx) + c110 * dx;
	const c01 = c001 * (1 - dx) + c101 * dx;
	const c11 = c011 * (1 - dx) + c111 * dx;
	return (c00 * (1 - dy) + c10 * dy) * (1 - dz) + (c01 * (1 - dy) + c11 * dy) * dz;
}

function worldToGlobalVoxelIndex(volume: CbctVoxelVolume, pt: Point3D): number | null {
	const { width, height, depth } = volume.dimensions;
	const vx = Math.round((pt.x - volume.originMm.x) / volume.spacingMm.x);
	const vy = Math.round((pt.y - volume.originMm.y) / volume.spacingMm.y);
	const vz = Math.round((pt.z - volume.originMm.z) / volume.spacingMm.z);
	if (vx < 0 || vx >= width || vy < 0 || vy >= height || vz < 0 || vz >= depth) return null;
	return vz * width * height + vy * width + vx;
}

/**
 * Evaluates Oraxis `teethaxes._like_root` 20-point circular cos/sin tubularity score
 * in a transverse plane around `centerMm` perpendicular to `axisLong`.
 */
export function computeLikeRootTubularScore(
	volume: CbctVoxelVolume | null | undefined,
	centerMm: Point3D,
	axisLong: Point3D,
	axisMd: Point3D,
	axisBl: Point3D,
	radiusMm: number,
	minToothHu = DEFAULT_TOOTH_MIN_HU,
	dentineHu = 1350,
): { readonly score: number; readonly innerMeanHu: number; readonly ringMeanHu: number } {
	if (!volume || volume.isDisposed || !volume.data || !(radiusMm > 0.3)) {
		return { score: 0, innerMeanHu: -1024, ringMeanHu: -1024 };
	}
	const uLong = normalize3(axisLong, { x: 0, y: 0, z: 1 });
	const uMd = normalize3(axisMd, { x: 1, y: 0, z: 0 });
	const blProjDot = axisBl.x * uLong.x + axisBl.y * uLong.y + axisBl.z * uLong.z;
	let uBl = normalize3(
		{ x: axisBl.x - uLong.x * blProjDot, y: axisBl.y - uLong.y * blProjDot, z: axisBl.z - uLong.z * blProjDot },
		normalize3(cross3(uLong, uMd), { x: 0, y: 1, z: 0 }),
	);
	if (uBl.x * axisBl.x + uBl.y * axisBl.y + uBl.z * axisBl.z < 0) {
		uBl = { x: -uBl.x, y: -uBl.y, z: -uBl.z };
	}

	const centerHu = sampleHuTrilinear(volume, centerMm.x, centerMm.y, centerMm.z);
	let innerSum = centerHu;
	let innerCount = 1;
	let ringSum = 0;
	const innerProbeR = radiusMm * 0.45;
	const outerProbeR = radiusMm * 1.45;

	for (let k = 0; k < ROOT_RING_SAMPLES; k++) {
		const theta = (k / ROOT_RING_SAMPLES) * Math.PI * 2;
		const cosT = Math.cos(theta);
		const sinT = Math.sin(theta);

		const ix = centerMm.x + (uMd.x * cosT + uBl.x * sinT) * innerProbeR;
		const iy = centerMm.y + (uMd.y * cosT + uBl.y * sinT) * innerProbeR;
		const iz = centerMm.z + (uMd.z * cosT + uBl.z * sinT) * innerProbeR;
		innerSum += sampleHuTrilinear(volume, ix, iy, iz);
		innerCount++;

		const ox = centerMm.x + (uMd.x * cosT + uBl.x * sinT) * outerProbeR;
		const oy = centerMm.y + (uMd.y * cosT + uBl.y * sinT) * outerProbeR;
		const oz = centerMm.z + (uMd.z * cosT + uBl.z * sinT) * outerProbeR;
		ringSum += sampleHuTrilinear(volume, ox, oy, oz);
	}

	const innerMeanHu = innerSum / innerCount;
	const ringMeanHu = ringSum / ROOT_RING_SAMPLES;
	// Normalize density & circular contrast against alveolar bone / soft background (NOT capped at tooth floor)
	const span = Math.max(250, dentineHu - 300);
	const contrast = (innerMeanHu - ringMeanHu) / span;
	const density = (innerMeanHu - 250) / span;

	const raw =
		ROOT_DETECTOR_WEIGHTS.inner * Math.max(0, Math.min(1, density)) +
		ROOT_DETECTOR_WEIGHTS.ring * Math.max(0, Math.min(1, contrast * ROOT_DETECTOR_WEIGHTS.positive + ROOT_DETECTOR_WEIGHTS.contrast));
	const score = innerMeanHu < minToothHu * 0.85 ? raw * 0.25 : raw;
	return {
		score: Math.max(0, Math.min(1, score)),
		innerMeanHu,
		ringMeanHu,
	};
}

/**
 * Pass 2 (`teethpolar`): bounded local polar ray-cast (`40×11`, `DR = 0.25 mm`, `NODES <= 900`)
 * with adaptive metal threshold (`2.2 × dentineHu`) and optional local glare penalty suppression.
 */
export function runPolarToothContourPass(
	volume: CbctVoxelVolume | null | undefined,
	seedWorldMm: Point3D,
	options?: PolarToothContourOptions | undefined,
): PolarToothContourResult | PolarToothContourFailure {
	if (options?.signal?.aborted) {
		return { ok: false, code: "ABORTED", messageRu: "Полярный расчёт контура зуба остановлен." };
	}
	if (!volume || volume.isDisposed || !volume.data || !(volume.data instanceof Int16Array)) {
		return { ok: false, code: "INVALID_VOLUME", messageRu: "Объём КТ не загружен или выгружен из памяти." };
	}
	const { width, height, depth } = volume.dimensions;
	if (width <= 0 || height <= 0 || depth <= 0) {
		return { ok: false, code: "INVALID_VOLUME", messageRu: "Некорректные размеры снимка КТ." };
	}

	const minToothHu =
		options?.minToothHu !== undefined && Number.isFinite(options.minToothHu)
			? options.minToothHu
			: DEFAULT_TOOTH_MIN_HU;
	const metalThresholdHu = resolveAdaptiveMetalThresholdHu(options?.dentineHu, options?.metalThresholdHu);
	const rays = Math.max(12, Math.min(POLAR_RAYS, Math.floor(options?.rays ?? POLAR_RAYS)));
	const fan = Math.max(5, Math.min(POLAR_FAN, Math.floor(options?.fan ?? POLAR_FAN)));
	const dr =
		options?.radialStepMm !== undefined && Number.isFinite(options.radialStepMm) && options.radialStepMm >= 0.15
			? options.radialStepMm
			: POLAR_STEP_MM;
	const maxRadiusMm =
		options?.maxRadiusMm !== undefined && Number.isFinite(options.maxRadiusMm) && options.maxRadiusMm >= 2.0
			? Math.min(POLAR_MAX_RADIUS_MM, options.maxRadiusMm)
			: Math.min(
					POLAR_MAX_RADIUS_MM,
					Math.max(4.5, (Math.max(options?.expectedWidthMm ?? 8.0, options?.expectedDepthMm ?? 8.0)) * 0.72),
				);
	const crownDirection: "+z" | "-z" = options?.crownDirection === "-z" ? "-z" : "+z";
	const halfHeightMm = Math.max(6.0, Math.min(16.0, (options?.expectedLengthMm ?? 21.0) * 0.62));

	const axisLongRef: Point3D = { x: 0, y: 0, z: crownDirection === "+z" ? 1 : -1 };
	const axisMd = normalize3(options?.tangent ?? { x: 1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
	const axisBl = normalize3(cross3(axisLongRef, axisMd), normalize3(options?.normal ?? { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }));

	// Build compact local metal-glare penalty only if metal exists inside local box
	const sx = volume.spacingMm.x;
	const sy = volume.spacingMm.y;
	const sz = volume.spacingMm.z;
	const x0 = Math.max(0, Math.floor((seedWorldMm.x - maxRadiusMm - volume.originMm.x) / sx));
	const x1 = Math.min(width - 1, Math.ceil((seedWorldMm.x + maxRadiusMm - volume.originMm.x) / sx));
	const y0 = Math.max(0, Math.floor((seedWorldMm.y - maxRadiusMm - volume.originMm.y) / sy));
	const y1 = Math.min(height - 1, Math.ceil((seedWorldMm.y + maxRadiusMm - volume.originMm.y) / sy));
	const z0 = Math.max(0, Math.floor((seedWorldMm.z - halfHeightMm - volume.originMm.z) / sz));
	const z1 = Math.min(depth - 1, Math.ceil((seedWorldMm.z + halfHeightMm - volume.originMm.z) / sz));
	const rx = Math.max(1, x1 - x0 + 1);
	const ry = Math.max(1, y1 - y0 + 1);
	const rz = Math.max(1, z1 - z0 + 1);
	const rTotal = rx * ry * rz;
	let metalVoxelCount = 0;
	let localMetalMask: Uint8Array | null = null;
	if (rTotal <= 120_000) {
		const sliceStride = width * height;
		for (let lz = 0; lz < rz; lz++) {
			const gzOff = (z0 + lz) * sliceStride;
			const lzOff = lz * rx * ry;
			for (let ly = 0; ly < ry; ly++) {
				const gyOff = gzOff + (y0 + ly) * width;
				const lyOff = lzOff + ly * rx;
				for (let lx = 0; lx < rx; lx++) {
					const hu = volume.data[gyOff + x0 + lx] ?? -1024;
					if (hu >= metalThresholdHu) {
						metalVoxelCount++;
						if (!localMetalMask) localMetalMask = new Uint8Array(rTotal);
						localMetalMask[lyOff + lx] = 1;
					}
				}
			}
		}
	}
	const glareMap =
		localMetalMask && metalVoxelCount > 0
			? computeMetalGlarePenaltyMap(
					localMetalMask,
					{ width: rx, height: ry, depth: rz },
					localMetalMask,
					{ downsampleFactor: rTotal <= 40_000 ? 1 : 2, maxVoxels: rTotal, signal: options?.signal },
				)
			: null;

	const surfacePointsMm: Point3D[] = [];
	const voxelSet = new Set<number>();
	let nodeCount = 0;
	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;

	const cosTable = new Float32Array(rays);
	const sinTable = new Float32Array(rays);
	for (let r = 0; r < rays; r++) {
		const theta = (r / rays) * Math.PI * 2;
		cosTable[r] = Math.cos(theta);
		sinTable[r] = Math.sin(theta);
	}

	const radiiPerFan: Float32Array[] = [];
	const seedIsMetal =
		sampleHuTrilinear(volume, seedWorldMm.x, seedWorldMm.y, seedWorldMm.z) >= metalThresholdHu;

	for (let f = 0; f < fan; f++) {
		if (options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", messageRu: "Полярный расчёт контура зуба остановлен." };
		}
		const t = fan === 1 ? 0 : (f / (fan - 1)) * 2 - 1;
		const zOffMm = t * halfHeightMm;
		const layerCenter: Point3D = {
			x: seedWorldMm.x,
			y: seedWorldMm.y,
			z: seedWorldMm.z + zOffMm,
		};

		const centerHu = sampleHuTrilinear(volume, layerCenter.x, layerCenter.y, layerCenter.z);
		if (centerHu < minToothHu * 0.85) {
			radiiPerFan.push(new Float32Array(rays));
			continue;
		}
		const layerRadii = new Float32Array(rays);
		const stepLimit = Math.floor(maxRadiusMm / dr);
		for (let ri = 0; ri < rays; ri++) {
			const cT = cosTable[ri] ?? 1;
			const sT = sinTable[ri] ?? 0;
			const dirX = axisMd.x * cT + axisBl.x * sT;
			const dirY = axisMd.y * cT + axisBl.y * sT;
			const dirZ = axisMd.z * cT + axisBl.z * sT;

			let hitRadius = 0;
			let belowStreak = 0;
			let prevHu = centerHu;
			for (let step = 1; step <= stepLimit; step++) {
				const rad = step * dr;
				const wx = layerCenter.x + dirX * rad;
				const wy = layerCenter.y + dirY * rad;
				const wz = layerCenter.z + dirZ * rad;
				const hu = sampleHuTrilinear(volume, wx, wy, wz);
				const inMetal = hu >= metalThresholdHu;
				// If seed is natural tooth, stop at metal restoration edge; if implant, track metal core only
				const validTissue = seedIsMetal ? inMetal : hu >= minToothHu && !inMetal;
				let glareBlocked = false;
				if (!seedIsMetal && glareMap && glareMap.hasMetal && hu < minToothHu + 400) {
					const lx = (wx - volume.originMm.x) / sx - x0;
					const ly = (wy - volume.originMm.y) / sy - y0;
					const lz = (wz - volume.originMm.z) / sz - z0;
					if (glareMap.sampleAt(lx, ly, lz) >= 0.02) {
						glareBlocked = true;
					}
				}
				if (validTissue && !glareBlocked) {
					hitRadius = rad;
					belowStreak = 0;
					// Stop if crossing an internal valley between two touching crowns
					if (step >= 3 && hu < prevHu - 450 && hu < minToothHu + 250) {
						break;
					}
				} else {
					belowStreak++;
					if (belowStreak >= 2) break;
				}
				prevHu = hu;
			}
			layerRadii[ri] = hitRadius;
		}

		// Circular median-like 3-tap smoothing removes single-ray glare spikes
		const smoothedRadii = new Float32Array(rays);
		for (let ri = 0; ri < rays; ri++) {
			const a = layerRadii[(ri - 1 + rays) % rays] ?? 0;
			const b = layerRadii[ri] ?? 0;
			const c = layerRadii[(ri + 1) % rays] ?? 0;
			smoothedRadii[ri] = a * 0.25 + b * 0.5 + c * 0.25;
		}
		radiiPerFan.push(smoothedRadii);

		for (let ri = 0; ri < rays; ri++) {
			if (nodeCount >= POLAR_MAX_NODES) break;
			const rad = smoothedRadii[ri] ?? 0;
			if (rad < dr) continue;
			const cT = cosTable[ri] ?? 1;
			const sT = sinTable[ri] ?? 0;
			const pt: Point3D = {
				x: layerCenter.x + (axisMd.x * cT + axisBl.x * sT) * rad,
				y: layerCenter.y + (axisMd.y * cT + axisBl.y * sT) * rad,
				z: layerCenter.z + (axisMd.z * cT + axisBl.z * sT) * rad,
			};
			surfacePointsMm.push(pt);
			sumX += pt.x;
			sumY += pt.y;
			sumZ += pt.z;
			nodeCount++;

			// Collect sparse interior voxels along the ray for overlap checks
			const vIdx = worldToGlobalVoxelIndex(volume, pt);
			if (vIdx !== null) voxelSet.add(vIdx);
			const midIdx = worldToGlobalVoxelIndex(volume, {
				x: (layerCenter.x + pt.x) * 0.5,
				y: (layerCenter.y + pt.y) * 0.5,
				z: (layerCenter.z + pt.z) * 0.5,
			});
			if (midIdx !== null) voxelSet.add(midIdx);
		}
		const centerIdx = worldToGlobalVoxelIndex(volume, layerCenter);
		if (centerIdx !== null) voxelSet.add(centerIdx);
	}

	if (surfacePointsMm.length < 12) {
		return {
			ok: false,
			code: "TOO_FEW_POINTS",
			messageRu: "Полярная развёртка не нашла достаточного контура зуба.",
		};
	}

	const cx = sumX / surfacePointsMm.length;
	const cy = sumY / surfacePointsMm.length;
	const cz = sumZ / surfacePointsMm.length;

	let cxx = 0;
	let cxy = 0;
	let cxz = 0;
	let cyy = 0;
	let cyz = 0;
	let czz = 0;
	for (const pt of surfacePointsMm) {
		const dx = pt.x - cx;
		const dy = pt.y - cy;
		const dz = pt.z - cz;
		cxx += dx * dx;
		cxy += dx * dy;
		cxz += dx * dz;
		cyy += dy * dy;
		cyz += dy * dz;
		czz += dz * dz;
	}
	const invN = 1 / surfacePointsMm.length;
	const { eigenvalues, eigenvectors } = jacobiEigenSymmetric3x3([
		cxx * invN, cxy * invN, cxz * invN,
		cxy * invN, cyy * invN, cyz * invN,
		cxz * invN, cyz * invN, czz * invN,
	]);

	let longAxis = eigenvectors[0];
	const upSign = crownDirection === "-z" ? -1 : 1;
	if (longAxis.z * upSign < 0) {
		longAxis = { x: -longAxis.x, y: -longAxis.y, z: -longAxis.z };
	}
	const u1 = eigenvectors[1];
	const u2 = eigenvectors[2];

	let minP0 = Number.POSITIVE_INFINITY;
	let maxP0 = Number.NEGATIVE_INFINITY;
	let minP1 = Number.POSITIVE_INFINITY;
	let maxP1 = Number.NEGATIVE_INFINITY;
	let minP2 = Number.POSITIVE_INFINITY;
	let maxP2 = Number.NEGATIVE_INFINITY;
	for (const pt of surfacePointsMm) {
		const dx = pt.x - cx;
		const dy = pt.y - cy;
		const dz = pt.z - cz;
		const p0 = dx * longAxis.x + dy * longAxis.y + dz * longAxis.z;
		const p1 = dx * u1.x + dy * u1.y + dz * u1.z;
		const p2 = dx * u2.x + dy * u2.y + dz * u2.z;
		if (p0 < minP0) minP0 = p0;
		if (p0 > maxP0) maxP0 = p0;
		if (p1 < minP1) minP1 = p1;
		if (p1 > maxP1) maxP1 = p1;
		if (p2 < minP2) minP2 = p2;
		if (p2 > maxP2) maxP2 = p2;
	}

	const layerStepMm = fan > 1 ? (halfHeightMm * 2) / (fan - 1) : sz;
	const lengthMm = Math.max(0, maxP0 - minP0 + layerStepMm * 0.5);
	const widthMm = Math.max(0, maxP1 - minP1);
	const thicknessMm = Math.max(0, maxP2 - minP2);
	const elongationRatio =
		eigenvalues[1] > 1e-6 ? Math.sqrt(Math.max(0, eigenvalues[0]) / eigenvalues[1]) : 1;
	const tiltFromVerticalDeg = (Math.acos(Math.max(0, Math.min(1, Math.abs(longAxis.z)))) * 180) / Math.PI;

	return {
		ok: true,
		pass: "polar",
		centroidMm: { x: cx, y: cy, z: cz },
		longAxisUnit: longAxis,
		rootApexMm: {
			x: cx + longAxis.x * minP0,
			y: cy + longAxis.y * minP0,
			z: cz + longAxis.z * minP0,
		},
		crownEndMm: {
			x: cx + longAxis.x * maxP0,
			y: cy + longAxis.y * maxP0,
			z: cz + longAxis.z * maxP0,
		},
		lengthMm,
		widthMm,
		thicknessMm,
		tiltFromVerticalDeg,
		elongationRatio,
		hasMetalArtifact: metalVoxelCount > 0,
		metalVoxelCount,
		surfacePointsMm,
		voxelIndices: Int32Array.from(voxelSet),
		nodeCount,
	};
}

/**
 * Splits a tooth's apical region into `1 | 2 | 3` candidate roots using Oraxis `ROOTS` templates
 * (`premolar ±2.0 mm`, `upper molar 3 roots`, `lower molar ±2.7 mm`) + `_like_root` tubular scoring.
 */
export function detectMultiRootsInTooth(
	volume: CbctVoxelVolume | null | undefined,
	params: {
		readonly centroidMm: Point3D;
		readonly longAxisUnit: Point3D;
		readonly rootApexMm: Point3D;
		readonly lengthMm: number;
		readonly arch: ToothArchKey;
		readonly toothNumber?: number | undefined;
		readonly tangent?: Point3D | undefined;
		readonly normal?: Point3D | undefined;
		readonly minToothHu?: number | undefined;
		readonly dentineHu?: number | undefined;
	},
): MultiRootDetectionResult {
	const tNum = params.toothNumber ?? 1;
	const isUpperMolar = params.arch === "upper" && tNum >= 6 && tNum <= 8;
	const isLowerMolar = params.arch === "lower" && tNum >= 6 && tNum <= 8;
	const isUpperPremolar = params.arch === "upper" && (tNum === 4 || tNum === 5);

	const template = isUpperMolar
		? ORAXIS_ROOT_OFFSETS_MM.upperMolar
		: isLowerMolar
			? ORAXIS_ROOT_OFFSETS_MM.lowerMolar
			: isUpperPremolar
				? ORAXIS_ROOT_OFFSETS_MM.premolar
				: ([{ md: 0, bl: 0 }] as const);
	const expectedRootCount: 1 | 2 | 3 = isUpperMolar ? 3 : isLowerMolar ? 2 : 1;

	const uLong = normalize3(params.longAxisUnit, { x: 0, y: 0, z: 1 });
	const uMd = normalize3(params.tangent ?? { x: 1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
	// Orient +BL consistently with supplied buccal normal (or +Y for upper/lower template symmetry)
	// so `uLong.z = -1` (maxilla) never mirrors the 3-root template across the arch axis.
	const defaultBuccal = params.normal ?? { x: 0, y: 1, z: 0 };
	const blDot = defaultBuccal.x * uLong.x + defaultBuccal.y * uLong.y + defaultBuccal.z * uLong.z;
	let uBl = normalize3(
		{ x: defaultBuccal.x - uLong.x * blDot, y: defaultBuccal.y - uLong.y * blDot, z: defaultBuccal.z - uLong.z * blDot },
		normalize3(cross3(uLong, uMd), { x: 0, y: 1, z: 0 }),
	);
	const blAlign = uBl.x * defaultBuccal.x + uBl.y * defaultBuccal.y + uBl.z * defaultBuccal.z;
	if (blAlign < 0) {
		uBl = { x: -uBl.x, y: -uBl.y, z: -uBl.z };
	}

	const probeFdi = (params.arch === "upper" ? 10 : 40) + Math.max(1, Math.min(8, Math.floor(tNum)));
	const oneRootRange = getFdiToothExpectedDimensions(probeFdi)?.oneRootRangeMm ?? null;
	const probeDiameterMm = oneRootRange ? (oneRootRange[0] + oneRootRange[1]) * 0.5 : 3.2;
	const probeRadiusMm = probeDiameterMm * 0.45;
	const minToothHu = params.minToothHu ?? DEFAULT_TOOTH_MIN_HU;
	const dentineHu = params.dentineHu ?? 1350;

	// Probe plane sits in the apical third (~68% from centroid toward root apex)
	const apicalBase: Point3D = {
		x: params.centroidMm.x * 0.35 + params.rootApexMm.x * 0.65,
		y: params.centroidMm.y * 0.35 + params.rootApexMm.y * 0.65,
		z: params.centroidMm.z * 0.35 + params.rootApexMm.z * 0.65,
	};

	const candidates: Array<{ md: number; bl: number; score: number }> = [];
	// Evaluate template offsets + tiny local radial search around each offset
	const localJitter = [-0.6, 0, 0.6];
	for (const off of template) {
		let bestScore = -1;
		let bestMd: number = off.md;
		let bestBl: number = off.bl;
		for (const jMd of localJitter) {
			for (const jBl of localJitter) {
				const md = off.md + jMd;
				const bl = off.bl + jBl;
				const probePt: Point3D = {
					x: apicalBase.x + uMd.x * md + uBl.x * bl,
					y: apicalBase.y + uMd.y * md + uBl.y * bl,
					z: apicalBase.z + uMd.z * md + uBl.z * bl,
				};
				const res = computeLikeRootTubularScore(
					volume,
					probePt,
					uLong,
					uMd,
					uBl,
					probeRadiusMm,
					minToothHu,
					dentineHu,
				);
				if (res.score > bestScore) {
					bestScore = res.score;
					bestMd = md;
					bestBl = bl;
				}
			}
		}
		if (bestScore >= 0.48) {
			candidates.push({ md: bestMd, bl: bestBl, score: bestScore });
		}
	}

	// Non-maximum suppression keeping well-separated roots (>= 2.0 mm apart)
	candidates.sort((a, b) => b.score - a.score);
	const accepted: Array<{ md: number; bl: number; score: number }> = [];
	for (const cand of candidates) {
		if (accepted.every((ex) => Math.hypot(ex.md - cand.md, ex.bl - cand.bl) >= 2.0)) {
			accepted.push(cand);
		}
		if (accepted.length >= 3) break;
	}

	if (accepted.length === 0) {
		const centerScore = computeLikeRootTubularScore(
			volume,
			apicalBase,
			uLong,
			uMd,
			uBl,
			probeRadiusMm,
			minToothHu,
			dentineHu,
		).score;
		accepted.push({ md: 0, bl: 0, score: centerScore });
	}

	const roots: DetectedRootBranch[] = accepted.map((item, idx) => ({
		rootIndex: idx,
		centerMm: {
			x: apicalBase.x + uMd.x * item.md + uBl.x * item.bl,
			y: apicalBase.y + uMd.y * item.md + uBl.y * item.bl,
			z: apicalBase.z + uMd.z * item.md + uBl.z * item.bl,
		},
		apexMm: {
			x: params.rootApexMm.x + uMd.x * item.md + uBl.x * item.bl,
			y: params.rootApexMm.y + uMd.y * item.md + uBl.y * item.bl,
			z: params.rootApexMm.z + uMd.z * item.md + uBl.z * item.bl,
		},
		offsetMdMm: Number(item.md.toFixed(2)),
		offsetBlMm: Number(item.bl.toFixed(2)),
		diameterMm: Number(probeDiameterMm.toFixed(1)),
		tubularScore: Number(item.score.toFixed(2)),
	}));

	const detectedRootCount: 1 | 2 | 3 = roots.length >= 3 ? 3 : roots.length === 2 ? 2 : 1;
	const isMultiRootDoubtful =
		expectedRootCount >= 2 && (detectedRootCount < expectedRootCount || roots.some((r) => r.tubularScore < 0.62));
	const noteRu = isMultiRootDoubtful
		? "Корни плохо разделяются — проверьте их число на срезах."
		: null;

	return {
		expectedRootCount,
		detectedRootCount,
		roots,
		isMultiRootDoubtful,
		noteRu,
	};
}

/**
 * Reuses `classifySegmentedStructureKind` from `cbctToothAxisSegmentation.ts` to identify
 * titanium implants, suspended pontic crowns, and natural teeth without duplicating rules.
 */
export function classifyArchToothStructure(
	volume: CbctVoxelVolume | null | undefined,
	seedWorldMm: Point3D,
	options?: {
		readonly minToothHu?: number | undefined;
		readonly boneThresholdHu?: number | undefined;
		readonly dentineHu?: number | undefined;
		readonly metalThresholdHu?: number | undefined;
		readonly crownDirection?: "+z" | "-z" | undefined;
		readonly signal?: AbortSignal | undefined;
	} | undefined,
): StructureWithImplantBridge {
	const res = classifySegmentedStructureKind(volume, seedWorldMm, {
		minToothHu: options?.minToothHu ?? DEFAULT_TOOTH_MIN_HU,
		boneThresholdHu: options?.boneThresholdHu ?? DEFAULT_BONE_CONTACT_HU,
		...(options?.dentineHu !== undefined ? { dentineHu: options.dentineHu } : {}),
		...(options?.metalThresholdHu !== undefined ? { metalThresholdHu: options.metalThresholdHu } : {}),
		...(options?.crownDirection !== undefined ? { crownDirection: options.crownDirection } : {}),
		...(options?.signal !== undefined ? { signal: options.signal } : {}),
	});
	return {
		kind: res.kind,
		confidence: res.confidence,
		metalThresholdHuUsed: res.metalThresholdHuUsed,
		metalVoxelFraction: res.metalVoxelFraction,
		boneContactFraction: res.boneContactFraction,
		rootDepthMm: res.rootDepthMm,
		hintRu: res.hintRu,
	};
}
