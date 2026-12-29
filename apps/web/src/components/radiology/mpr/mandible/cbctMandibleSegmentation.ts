/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk
 * Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * cbctMandibleSegmentation.ts — 3D mandible separation from skull/maxilla on a bounded
 * downsampled grid (`<= 250_000` voxels, `AbortSignal`, zero `Math.random()`, zero `readFileSync`).
 *
 * Ported stages from Oraxis CT `core/mandible.pyd`:
 * - `_occlusal`: column occlusal surface estimation (`1.6` / `0.85` ratios, 2D closing 3,
 *   double normalized Gaussian `sigma=4.0`, final `sigma=1.0`).
 * - `_fill_narrow`: iterative 3D exterior-air flood + 6-connected hole labeling + 2-pass Chamfer EDT
 *   filling only internal cavities with max radius `<= r` (`r = 10` default).
 * - `_heads`: local-bbox 6-connected closing (`iterations=6`) + hole fill on superior condylar
 *   components (`size > 25`), unioned back into the isolated mandible mask.
 * - `separate`: honest refusal on fused bite / metal bridge / cut-off jaw (`< 200` voxels),
 *   packed with SSOT `cbctMandibleMaskCodec.ts` (`oraxis-ct-mandible-1`).
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import { calibrateVolumeFromCbct } from "../../cbctAutoArchTypes";
import type { VolumeDimensions3D } from "../cbctMetalGlareMath";
import {
	MANDIBLE_MASK_FORMAT,
	MANDIBLE_DEFAULT_MIN_VOXELS,
	binaryClosing6,
	binaryDilate6,
	encodeBinaryMaskToBase64,
	packBinaryMaskBits,
	type EncodedBinaryMaskPayload,
	type MandibleThresholds,
} from "../cbctMandibleMaskCodec";

export const MANDIBLE_OCCLUSAL_HIGH_RATIO = 1.6;
export const MANDIBLE_OCCLUSAL_LOW_RATIO = 0.85;
export const MANDIBLE_OCCLUSAL_CLOSING_ITERS = 3;
export const MANDIBLE_OCCLUSAL_GAUSS_SIGMA = 4.0;
export const MANDIBLE_OCCLUSAL_FINAL_SIGMA = 1.0;
export const MANDIBLE_OCCLUSAL_MIN_DENOM = 0.001;
export const MANDIBLE_OCCLUSAL_EPS = 1e-6;
export const MANDIBLE_NARROW_FILL_RADIUS = 10;
export const MANDIBLE_HEAD_MIN_VOXELS = 25;
export const MANDIBLE_HEAD_CLOSING_ITERS = 6;
export const MANDIBLE_HARD_MAX_VOXELS = 250_000;

export type MandibleSegmentationErrorCode =
	| "INVALID_VOLUME"
	| "ABORTED"
	| "JAWS_FUSED"
	| "MANDIBLE_TOO_SMALL";

export interface MandibleSegmentationInput {
	readonly data: ArrayLike<number> | null | undefined;
	readonly dimensions: VolumeDimensions3D;
	readonly spacingMm: { readonly x: number; readonly y: number; readonly z: number };
	readonly originMm?: { readonly x: number; readonly y: number; readonly z: number } | undefined;
	readonly isCalibrated?: boolean | undefined;
	readonly minHU?: number | undefined;
	readonly maxHU?: number | undefined;
}

export interface MandibleSegmentationOptions {
	readonly thresholds?: MandibleThresholds | undefined;
	readonly maxVoxels?: number | undefined;
	readonly minMandibleVoxels?: number | undefined;
	readonly narrowFillRadiusVoxels?: number | undefined;
	readonly headMinVoxels?: number | undefined;
	readonly headClosingIterations?: number | undefined;
	readonly occlusalZHintMm?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface OcclusalSurfaceResult {
	readonly zCutMap: Float32Array;
	readonly weightMask: Uint8Array;
	readonly validColumnCount: number;
	readonly gapColumnCount: number;
	readonly meanCutZ: number;
	readonly gapFraction: number;
}

export interface MandibleSegmentationSuccess {
	readonly ok: true;
	readonly format: typeof MANDIBLE_MASK_FORMAT;
	readonly gridDimensions: VolumeDimensions3D;
	readonly gridSpacingMm: { readonly x: number; readonly y: number; readonly z: number };
	readonly originMm: { readonly x: number; readonly y: number; readonly z: number };
	readonly downsampleFactor: number;
	readonly mask: Uint8Array;
	readonly packedBits: Uint8Array;
	readonly encodedPayload: EncodedBinaryMaskPayload;
	readonly voxelCount: number;
	readonly narrowFilledVoxels: number;
	readonly condyleHeadsClosed: number;
	readonly occlusalMeanZ: number;
	readonly occlusalGapFraction: number;
	readonly thresholdsUsed: MandibleThresholds;
	readonly touchesBoundary: boolean;
	readonly warningsRu: readonly string[];
}

export interface MandibleSegmentationFailure {
	readonly ok: false;
	readonly code: MandibleSegmentationErrorCode;
	readonly reasonRu: string;
	readonly voxelCount?: number | undefined;
}

export type MandibleSegmentationResult =
	| MandibleSegmentationSuccess
	| MandibleSegmentationFailure;

function clampInt(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function buildGaussianKernel(sigma: number): Float32Array {
	const s = Math.max(0.25, sigma);
	const radius = Math.max(1, Math.min(12, Math.ceil(s * 2.5)));
	const len = radius * 2 + 1;
	const k = new Float32Array(len);
	const inv2s2 = 1 / (2 * s * s);
	let sum = 0;
	for (let i = -radius; i <= radius; i++) {
		const w = Math.exp(-(i * i) * inv2s2);
		k[i + radius] = w;
		sum += w;
	}
	if (sum > 0) {
		for (let i = 0; i < len; i++) {
			k[i] = (k[i] ?? 0) / sum;
		}
	}
	return k;
}

function gaussianFilter2D(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
	const kernel = buildGaussianKernel(sigma);
	const radius = (kernel.length - 1) >> 1;
	const tmp = new Float32Array(width * height);
	const dst = new Float32Array(width * height);
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) {
			let acc = 0;
			let wSum = 0;
			for (let i = -radius; i <= radius; i++) {
				const sx = x + i;
				if (sx < 0 || sx >= width) continue;
				const w = kernel[i + radius] ?? 0;
				acc += (src[row + sx] ?? 0) * w;
				wSum += w;
			}
			tmp[row + x] = wSum > 0 ? acc / wSum : 0;
		}
	}
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) {
			let acc = 0;
			let wSum = 0;
			for (let i = -radius; i <= radius; i++) {
				const sy = y + i;
				if (sy < 0 || sy >= height) continue;
				const w = kernel[i + radius] ?? 0;
				acc += (tmp[sy * width + x] ?? 0) * w;
				wSum += w;
			}
			dst[row + x] = wSum > 0 ? acc / wSum : 0;
		}
	}
	return dst;
}

function binaryClosing2D(mask: Uint8Array, width: number, height: number, iterations: number): Uint8Array {
	const steps = Math.max(0, Math.floor(iterations));
	const total = width * height;
	let cur = new Uint8Array(mask.subarray(0, total));
	let next = new Uint8Array(total);
	for (let it = 0; it < steps; it++) {
		next.fill(0);
		for (let y = 0; y < height; y++) {
			const row = y * width;
			for (let x = 0; x < width; x++) {
				const idx = row + x;
				if (
					cur[idx] !== 0 ||
					(x > 0 && cur[idx - 1] !== 0) ||
					(x + 1 < width && cur[idx + 1] !== 0) ||
					(y > 0 && cur[idx - width] !== 0) ||
					(y + 1 < height && cur[idx + width] !== 0)
				) {
					next[idx] = 1;
				}
			}
		}
		const tmp = cur; cur = next; next = tmp;
	}
	for (let it = 0; it < steps; it++) {
		next.fill(0);
		for (let y = 1; y < height - 1; y++) {
			const row = y * width;
			for (let x = 1; x < width - 1; x++) {
				const idx = row + x;
				if (
					cur[idx] !== 0 &&
					cur[idx - 1] !== 0 &&
					cur[idx + 1] !== 0 &&
					cur[idx - width] !== 0 &&
					cur[idx + width] !== 0
				) {
					next[idx] = 1;
				}
			}
		}
		const tmp = cur; cur = next; next = tmp;
	}
	return cur;
}

/**
 * Estimates the smooth occlusal cut surface between upper and lower jaws (`_occlusal` parity):
 * uses `1.6` / `0.85` bone-density ratios, 2D closing (`3`), normalized double Gaussian (`sigma=4.0`),
 * and final smoothing (`sigma=1.0`).
 */
export function computeOcclusalSurface(
	boneMask: Uint8Array,
	intensity: Float32Array,
	dim: VolumeDimensions3D,
	boneThreshold: number,
	occlusalZHint?: number | undefined,
): OcclusalSurfaceResult {
	const { width, height, depth } = dim;
	const sliceStride = width * height;
	const rawZ = new Float32Array(sliceStride);
	const rawW = new Uint8Array(sliceStride);

	const zLo = occlusalZHint !== undefined && Number.isFinite(occlusalZHint)
		? clampInt(Math.floor(occlusalZHint - depth * 0.28), 1, Math.max(1, depth - 2))
		: clampInt(Math.floor(depth * 0.18), 1, Math.max(1, depth - 2));
	const zHi = occlusalZHint !== undefined && Number.isFinite(occlusalZHint)
		? clampInt(Math.ceil(occlusalZHint + depth * 0.28), zLo, Math.max(zLo, depth - 2))
		: clampInt(Math.ceil(depth * 0.82), zLo, Math.max(zLo, depth - 2));

	const highThresh = boneThreshold * MANDIBLE_OCCLUSAL_HIGH_RATIO;
	const lowThresh = boneThreshold * MANDIBLE_OCCLUSAL_LOW_RATIO;
	const midZ = occlusalZHint !== undefined && Number.isFinite(occlusalZHint) ? occlusalZHint : (zLo + zHi) * 0.5;

	let validColumnCount = 0;
	let gapColumnCount = 0;
	for (let y = 0; y < height; y++) {
		const rowOff = y * width;
		for (let x = 0; x < width; x++) {
			const col = rowOff + x;
			let hasBelow = false;
			let hasAbove = false;
			let minBelowZ = depth;
			let maxAboveZ = -1;
			let totalBoneInCol = 0;
			for (let z = 0; z < depth; z++) {
				if (boneMask[z * sliceStride + col] !== 0) {
					totalBoneInCol++;
					if (z < zLo) {
						hasBelow = true;
						if (z < minBelowZ) minBelowZ = z;
					} else if (z > zHi) {
						hasAbove = true;
						if (z > maxAboveZ) maxAboveZ = z;
					} else if (z <= midZ) {
						hasBelow = true;
						if (z < minBelowZ) minBelowZ = z;
					} else {
						hasAbove = true;
						if (z > maxAboveZ) maxAboveZ = z;
					}
				}
			}
			// Column must span both lower and upper arch region to contribute an occlusal separation point.
			if (!hasBelow || !hasAbove || totalBoneInCol < 2) continue;

			let bestZ = midZ;
			let bestScore = Number.POSITIVE_INFINITY;
			let sawLowGap = false;
			const searchStart = Math.max(zLo, minBelowZ + 1);
			const searchEnd = Math.min(zHi, maxAboveZ - 1);
			if (searchStart > searchEnd) continue;

			for (let z = searchStart; z <= searchEnd; z++) {
				const v = intensity[z * sliceStride + col] ?? 0;
				const isAirGap = boneMask[z * sliceStride + col] === 0 && v < lowThresh;
				if (isAirGap) sawLowGap = true;
				const crownPenalty = v > highThresh ? 4.0 : v >= lowThresh ? 1.5 : 0.0;
				const centerBias = Math.abs(z - midZ) * 0.02;
				const score = crownPenalty + Math.max(0, v - lowThresh) / Math.max(1, boneThreshold) + centerBias;
				if (score < bestScore) {
					bestScore = score;
					bestZ = z;
				}
			}
			rawW[col] = 1;
			rawZ[col] = bestZ;
			validColumnCount++;
			if (sawLowGap) gapColumnCount++;
		}
	}

	const closedMask = binaryClosing2D(rawW, width, height, MANDIBLE_OCCLUSAL_CLOSING_ITERS);
	const wFloat = new Float32Array(sliceStride);
	const numRaw = new Float32Array(sliceStride);
	for (let i = 0; i < sliceStride; i++) {
		const w = rawW[i] !== 0 ? 1.0 : 0.0;
		wFloat[i] = w;
		numRaw[i] = w * (rawZ[i] ?? 0);
	}

	// Double normalized Gaussian smoothing (sigma=4.0), guarded by max(den, 0.001) + 1e-6, then sigma=1.0.
	const num1 = gaussianFilter2D(numRaw, width, height, MANDIBLE_OCCLUSAL_GAUSS_SIGMA);
	const den1 = gaussianFilter2D(wFloat, width, height, MANDIBLE_OCCLUSAL_GAUSS_SIGMA);
	const midField = new Float32Array(sliceStride);
	const midDen = new Float32Array(sliceStride);
	for (let i = 0; i < sliceStride; i++) {
		const d = Math.max(den1[i] ?? 0, MANDIBLE_OCCLUSAL_MIN_DENOM);
		const valid = (den1[i] ?? 0) > MANDIBLE_OCCLUSAL_MIN_DENOM ? 1.0 : 0.0;
		midField[i] = valid > 0 ? (num1[i] ?? 0) / (d + MANDIBLE_OCCLUSAL_EPS) : midZ;
		midDen[i] = valid;
	}
	const num2 = gaussianFilter2D(midField, width, height, MANDIBLE_OCCLUSAL_GAUSS_SIGMA);
	const den2 = gaussianFilter2D(midDen, width, height, MANDIBLE_OCCLUSAL_GAUSS_SIGMA);
	const norm2 = new Float32Array(sliceStride);
	for (let i = 0; i < sliceStride; i++) {
		const d = Math.max(den2[i] ?? 0, MANDIBLE_OCCLUSAL_MIN_DENOM);
		norm2[i] = (den2[i] ?? 0) > MANDIBLE_OCCLUSAL_MIN_DENOM ? (num2[i] ?? 0) / (d + MANDIBLE_OCCLUSAL_EPS) : midZ;
	}
	const zCutMap = gaussianFilter2D(norm2, width, height, MANDIBLE_OCCLUSAL_FINAL_SIGMA);

	let cutSum = 0;
	let cutCnt = 0;
	for (let i = 0; i < sliceStride; i++) {
		if (closedMask[i] !== 0) {
			cutSum += zCutMap[i] ?? midZ;
			cutCnt++;
		}
	}
	return {
		zCutMap,
		weightMask: closedMask,
		validColumnCount,
		gapColumnCount,
		meanCutZ: cutCnt > 0 ? cutSum / cutCnt : midZ,
		gapFraction: validColumnCount > 0 ? gapColumnCount / validColumnCount : 0,
	};
}

/** Iterative 3D exterior-air BFS from the 6 volume faces; returns `1` for internal enclosed cavities. */
function findInternalHoles3D(mask: Uint8Array, dim: VolumeDimensions3D, signal?: AbortSignal): Uint8Array | null {
	const { width, height, depth } = dim;
	const sliceStride = width * height;
	const total = sliceStride * depth;
	const exterior = new Uint8Array(total);
	const queue = new Int32Array(total);
	let head = 0;
	let tail = 0;
	const pushIfAir = (idx: number) => {
		if (mask[idx] === 0 && exterior[idx] === 0) {
			exterior[idx] = 1;
			queue[tail++] = idx;
		}
	};
	for (let z = 0; z < depth; z++) {
		if ((z & 7) === 0 && signal?.aborted) return null;
		const zOff = z * sliceStride;
		for (let y = 0; y < height; y++) {
			const row = zOff + y * width;
			if (z === 0 || z === depth - 1 || y === 0 || y === height - 1) {
				for (let x = 0; x < width; x++) pushIfAir(row + x);
			} else {
				pushIfAir(row);
				pushIfAir(row + width - 1);
			}
		}
	}
	while (head < tail) {
		if ((head & 16383) === 0 && signal?.aborted) return null;
		const idx = queue[head++] ?? 0;
		const z = Math.floor(idx / sliceStride);
		const rem = idx - z * sliceStride;
		const y = Math.floor(rem / width);
		const x = rem - y * width;
		if (x > 0) pushIfAir(idx - 1);
		if (x + 1 < width) pushIfAir(idx + 1);
		if (y > 0) pushIfAir(idx - width);
		if (y + 1 < height) pushIfAir(idx + width);
		if (z > 0) pushIfAir(idx - sliceStride);
		if (z + 1 < depth) pushIfAir(idx + sliceStride);
	}
	const holes = new Uint8Array(total);
	for (let i = 0; i < total; i++) {
		if (mask[i] === 0 && exterior[i] === 0) holes[i] = 1;
	}
	return holes;
}

/** 2-pass 3D Chamfer distance transform (`1`, `sqrt(2)`, `sqrt(3)`) measuring radius to boundary. */
function computeChamferEdt3D(holes: Uint8Array, dim: VolumeDimensions3D): Float32Array {
	const { width, height, depth } = dim;
	const sliceStride = width * height;
	const total = sliceStride * depth;
	const dist = new Float32Array(total);
	const inf = width + height + depth + 1;
	for (let i = 0; i < total; i++) dist[i] = holes[i] !== 0 ? inf : 0;

	const d1 = 1;
	for (let z = 0; z < depth; z++) {
		const zOff = z * sliceStride;
		for (let y = 0; y < height; y++) {
			const row = zOff + y * width;
			for (let x = 0; x < width; x++) {
				const idx = row + x;
				let best = dist[idx] ?? inf;
				if (best === 0) continue;
				if (x > 0) best = Math.min(best, (dist[idx - 1] ?? inf) + d1);
				if (y > 0) best = Math.min(best, (dist[idx - width] ?? inf) + d1);
				if (z > 0) best = Math.min(best, (dist[idx - sliceStride] ?? inf) + d1);
				dist[idx] = best;
			}
		}
	}
	for (let z = depth - 1; z >= 0; z--) {
		const zOff = z * sliceStride;
		for (let y = height - 1; y >= 0; y--) {
			const row = zOff + y * width;
			for (let x = width - 1; x >= 0; x--) {
				const idx = row + x;
				let best = dist[idx] ?? inf;
				if (best === 0) continue;
				if (x + 1 < width) best = Math.min(best, (dist[idx + 1] ?? inf) + d1);
				if (y + 1 < height) best = Math.min(best, (dist[idx + width] ?? inf) + d1);
				if (z + 1 < depth) best = Math.min(best, (dist[idx + sliceStride] ?? inf) + d1);
				dist[idx] = best;
			}
		}
	}
	return dist;
}

/**
 * Fills ONLY narrow enclosed internal cavities whose maximum EDT radius is `<= radiusVoxels`
 * (Oraxis `_fill_narrow(sl, r=10)` parity). Wide hollow chambers (`maxEdt > radiusVoxels`) remain open.
 */
export function fillNarrowCavities3D(
	mask: Uint8Array,
	dim: VolumeDimensions3D,
	radiusVoxels = MANDIBLE_NARROW_FILL_RADIUS,
	signal?: AbortSignal | undefined,
): { readonly mask: Uint8Array; readonly filledVoxels: number } | null {
	if (signal?.aborted) return null;
	const { width, height, depth } = dim;
	const sliceStride = width * height;
	const total = sliceStride * depth;
	const out = new Uint8Array(mask.subarray(0, total));
	const holes = findInternalHoles3D(out, dim, signal);
	if (!holes) return null;

	let holeCount = 0;
	for (let i = 0; i < total; i++) if (holes[i] !== 0) holeCount++;
	if (holeCount === 0) return { mask: out, filledVoxels: 0 };

	const edt = computeChamferEdt3D(holes, dim);
	const labels = new Int32Array(total);
	const queue = new Int32Array(holeCount);
	const maxEdtByLabel: number[] = [0];
	let label = 0;
	for (let i = 0; i < total; i++) {
		if (holes[i] === 0 || labels[i] !== 0) continue;
		if (signal?.aborted) return null;
		label++;
		let head = 0;
		let tail = 0;
		let maxR = 0;
		labels[i] = label;
		queue[tail++] = i;
		while (head < tail) {
			const idx = queue[head++] ?? 0;
			const r = edt[idx] ?? 0;
			if (r > maxR) maxR = r;
			const z = Math.floor(idx / sliceStride);
			const rem = idx - z * sliceStride;
			const y = Math.floor(rem / width);
			const x = rem - y * width;
			const check = (n: number) => {
				if (holes[n] !== 0 && labels[n] === 0) {
					labels[n] = label;
					queue[tail++] = n;
				}
			};
			if (x > 0) check(idx - 1);
			if (x + 1 < width) check(idx + 1);
			if (y > 0) check(idx - width);
			if (y + 1 < height) check(idx + width);
			if (z > 0) check(idx - sliceStride);
			if (z + 1 < depth) check(idx + sliceStride);
		}
		maxEdtByLabel.push(maxR);
	}

	let filledVoxels = 0;
	const rLimit = Math.max(0, radiusVoxels);
	for (let i = 0; i < total; i++) {
		const lab = labels[i] ?? 0;
		if (lab > 0 && (maxEdtByLabel[lab] ?? Infinity) <= rLimit) {
			out[i] = 1;
			filledVoxels++;
		}
	}
	return { mask: out, filledVoxels };
}

/**
 * Closes porous condylar head components (`size > 25`) inside bounded local boxes (`closing=6`)
 * and fills enclosed voids (`_heads` parity).
 */
export function closeCondyleHeads3D(
	mask: Uint8Array,
	dim: VolumeDimensions3D,
	superiorThresholdZ: number,
	options?: {
		readonly minHeadVoxels?: number | undefined;
		readonly closingIterations?: number | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): { readonly mask: Uint8Array; readonly headsClosed: number } | null {
	if (options?.signal?.aborted) return null;
	const { width, height, depth } = dim;
	const sliceStride = width * height;
	const total = sliceStride * depth;
	const minHead = Math.max(1, Math.floor(options?.minHeadVoxels ?? MANDIBLE_HEAD_MIN_VOXELS));
	const closingIters = Math.max(0, Math.floor(options?.closingIterations ?? MANDIBLE_HEAD_CLOSING_ITERS));
	const out = new Uint8Array(mask.subarray(0, total));
	const supStartZ = clampInt(Math.floor(superiorThresholdZ), 0, Math.max(0, depth - 1));
	const visited = new Uint8Array(total);
	const queue = new Int32Array(total);
	let headsClosed = 0;

	for (let z = supStartZ; z < depth; z++) {
		if (options?.signal?.aborted) return null;
		const zOff = z * sliceStride;
		for (let y = 0; y < height; y++) {
			const row = zOff + y * width;
			for (let x = 0; x < width; x++) {
				const start = row + x;
				if (out[start] === 0 || visited[start] !== 0) continue;
				let head = 0;
				let tail = 0;
				let minX = x; let maxX = x;
				let minY = y; let maxY = y;
				let minZ = z; let maxZ = z;
				visited[start] = 1;
				if (tail < queue.length) queue[tail++] = start;
				const compIdx: number[] = [];
				while (head < tail) {
					const idx = queue[head++] ?? 0;
					compIdx.push(idx);
					const cz = Math.floor(idx / sliceStride);
					const rem = idx - cz * sliceStride;
					const cy = Math.floor(rem / width);
					const cx = rem - cy * width;
					if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
					if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
					if (cz < minZ) minZ = cz; if (cz > maxZ) maxZ = cz;
					const pushSup = (n: number, nz: number) => {
						if (nz >= supStartZ && out[n] !== 0 && visited[n] === 0) {
							visited[n] = 1;
							if (tail < queue.length) queue[tail++] = n;
						}
					};
					if (cx > 0) pushSup(idx - 1, cz);
					if (cx + 1 < width) pushSup(idx + 1, cz);
					if (cy > 0) pushSup(idx - width, cz);
					if (cy + 1 < height) pushSup(idx + width, cz);
					if (cz > supStartZ) pushSup(idx - sliceStride, cz - 1);
					if (cz + 1 < depth) pushSup(idx + sliceStride, cz + 1);
				}
				if (compIdx.length <= minHead || closingIters === 0) continue;
				const pad = Math.min(closingIters, 4);
				const x0 = Math.max(0, minX - pad); const x1 = Math.min(width - 1, maxX + pad);
				const y0 = Math.max(0, minY - pad); const y1 = Math.min(height - 1, maxY + pad);
				const z0 = Math.max(supStartZ, minZ - pad); const z1 = Math.min(depth - 1, maxZ + pad);
				const bw = x1 - x0 + 1; const bh = y1 - y0 + 1; const bd = z1 - z0 + 1;
				const sub = new Uint8Array(bw * bh * bd);
				for (const idx of compIdx) {
					const cz = Math.floor(idx / sliceStride);
					const rem = idx - cz * sliceStride;
					const cy = Math.floor(rem / width);
					const cx = rem - cy * width;
					sub[(cz - z0) * bw * bh + (cy - y0) * bw + (cx - x0)] = 1;
				}
				const extPad = Math.max(pad, closingIters);
				const ebW = bw + extPad * 2;
				const ebH = bh + extPad * 2;
				const ebD = bd + extPad * 2;
				const padded = new Uint8Array(ebW * ebH * ebD);
				for (let lz = 0; lz < bd; lz++) {
					for (let ly = 0; ly < bh; ly++) {
						for (let lx = 0; lx < bw; lx++) {
							if (sub[lz * bw * bh + ly * bw + lx] !== 0) {
								padded[(lz + extPad) * ebW * ebH + (ly + extPad) * ebW + (lx + extPad)] = 1;
							}
						}
					}
				}
				const closed = binaryClosing6(padded, { width: ebW, height: ebH, depth: ebD }, closingIters);
				const filled = findInternalHoles3D(closed, { width: ebW, height: ebH, depth: ebD }, options?.signal);
				if (!filled) return null;
				for (let lz = 0; lz < bd; lz++) {
					for (let ly = 0; ly < bh; ly++) {
						for (let lx = 0; lx < bw; lx++) {
							const li = (lz + extPad) * ebW * ebH + (ly + extPad) * ebW + (lx + extPad);
							if (closed[li] !== 0 || filled[li] !== 0) {
								out[(z0 + lz) * sliceStride + (y0 + ly) * width + (x0 + lx)] = 1;
							}
						}
					}
				}
				headsClosed++;
			}
		}
	}
	return { mask: out, headsClosed };
}

function resolveThresholds(input: MandibleSegmentationInput, explicit?: MandibleThresholds): MandibleThresholds | null {
	if (explicit && Number.isFinite(explicit.bone)) return explicit;
	if (!(input.data instanceof Int16Array)) return null;
	const vol: CbctVoxelVolume = {
		id: "mandible-cal",
		dimensions: input.dimensions,
		spacingMm: input.spacingMm,
		originMm: input.originMm ?? { x: 0, y: 0, z: 0 },
		physicalSizeMm: {
			x: input.dimensions.width * input.spacingMm.x,
			y: input.dimensions.height * input.spacingMm.y,
			z: input.dimensions.depth * input.spacingMm.z,
		},
		data: input.data,
		minHU: input.minHU ?? -1000,
		maxHU: input.maxHU ?? 3000,
		...(input.isCalibrated !== undefined ? { isCalibrated: input.isCalibrated } : {}),
		isDisposed: false,
	};
	const cal = calibrateVolumeFromCbct(vol);
	const bone = Math.max(260, Math.round(cal.corticalBoneThresholdHu * 0.75) - cal.shiftOffsetHu);
	const teeth = Math.round(cal.enamelThresholdHu) - cal.shiftOffsetHu;
	const metal = Math.round(cal.metalArtifactThresholdHu) - cal.shiftOffsetHu;
	return { bone, teeth, metal };
}

/**
 * Separates the lower mandible 3D mask from maxilla/skull on a bounded downsampled grid (`<= 250_000` voxels).
 * Packs the final binary mask via SSOT `cbctMandibleMaskCodec.ts` (`oraxis-ct-mandible-1`).
 */
export function segmentMandible3D(
	input: MandibleSegmentationInput | null | undefined,
	options?: MandibleSegmentationOptions | undefined,
): MandibleSegmentationResult {
	if (options?.signal?.aborted) {
		return { ok: false, code: "ABORTED", reasonRu: "Отделение нижней челюсти отменено." };
	}
	if (!input || !input.data) {
		return { ok: false, code: "INVALID_VOLUME", reasonRu: "Объём КТ не загружен или повреждён." };
	}
	const { width, height, depth } = input.dimensions;
	const { x: sx, y: sy, z: sz } = input.spacingMm;
	if (
		!Number.isInteger(width) || !Number.isInteger(height) || !Number.isInteger(depth) ||
		width < 4 || height < 4 || depth < 4 ||
		input.data.length < width * height * depth ||
		!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz) ||
		sx <= 0 || sy <= 0 || sz <= 0
	) {
		return { ok: false, code: "INVALID_VOLUME", reasonRu: "Некорректные размеры или сетка снимка КТ." };
	}
	const thresholds = resolveThresholds(input, options?.thresholds);
	if (!thresholds || !Number.isFinite(thresholds.bone)) {
		return { ok: false, code: "INVALID_VOLUME", reasonRu: "Не удалось определить порог кости для отделения челюсти." };
	}

	const maxVoxels = Math.max(1000, Math.min(MANDIBLE_HARD_MAX_VOXELS, Math.floor(options?.maxVoxels ?? MANDIBLE_HARD_MAX_VOXELS)));
	const srcTotal = width * height * depth;
	const downsampleFactor = srcTotal > maxVoxels ? Math.ceil(Math.cbrt(srcTotal / maxVoxels)) : 1;
	const gw = Math.max(4, Math.ceil(width / downsampleFactor));
	const gh = Math.max(4, Math.ceil(height / downsampleFactor));
	const gd = Math.max(4, Math.ceil(depth / downsampleFactor));
	const gSlice = gw * gh;
	const gTotal = gSlice * gd;
	const srcSlice = width * height;
	const metalLimit = thresholds.metal !== undefined && Number.isFinite(thresholds.metal) ? thresholds.metal : null;
	const originMm = input.originMm ?? { x: 0, y: 0, z: 0 };

	const intensity = new Float32Array(gTotal);
	const rawMask = new Uint8Array(gTotal);
	let rawBoneCount = 0;
	let metalCount = 0;
	for (let gz = 0; gz < gd; gz++) {
		if ((gz & 7) === 0 && options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", reasonRu: "Отделение нижней челюсти отменено." };
		}
		const szIdx = Math.min(depth - 1, gz * downsampleFactor);
		for (let gy = 0; gy < gh; gy++) {
			const syIdx = Math.min(height - 1, gy * downsampleFactor);
			for (let gx = 0; gx < gw; gx++) {
				const sxIdx = Math.min(width - 1, gx * downsampleFactor);
				const v = input.data[szIdx * srcSlice + syIdx * width + sxIdx] ?? -1000;
				const idx = gz * gSlice + gy * gw + gx;
				intensity[idx] = v;
				if (!Number.isFinite(v)) continue;
				if (metalLimit !== null && v >= metalLimit) {
					metalCount++;
					continue;
				}
				if (v >= thresholds.bone) {
					rawMask[idx] = 1;
					rawBoneCount++;
				}
			}
		}
	}

	const minMandible = Math.max(1, Math.floor(options?.minMandibleVoxels ?? MANDIBLE_DEFAULT_MIN_VOXELS));
	if (rawBoneCount < minMandible) {
		return {
			ok: false,
			code: "MANDIBLE_TOO_SMALL",
			voxelCount: rawBoneCount,
			reasonRu: "Челюсть обрезана краем КТ (малое поле).",
		};
	}

	const occlusalHint =
		options?.occlusalZHintMm !== undefined && Number.isFinite(options.occlusalZHintMm)
			? (options.occlusalZHintMm - originMm.z) / (sz * downsampleFactor)
			: undefined;
	const gridDim: VolumeDimensions3D = { width: gw, height: gh, depth: gd };
	const occlusal = computeOcclusalSurface(rawMask, intensity, gridDim, thresholds.bone, occlusalHint);

	// Build cut mask: split along the smoothed occlusal plane only where upper & lower jaws face
	// each other across an air gap, leaving continuous posterior rami & condylar heads intact.
	const splitMask = new Uint8Array(rawMask);
	let cutBoneHits = 0;
	let cutCols = 0;
	for (let gy = 0; gy < gh; gy++) {
		const row = gy * gw;
		for (let gx = 0; gx < gw; gx++) {
			const col = row + gx;
			if (occlusal.weightMask[col] === 0) continue;
			const zc = clampInt(Math.round(occlusal.zCutMap[col] ?? occlusal.meanCutZ), 0, gd - 1);
			cutCols++;
			const hasBoneAtCut = rawMask[zc * gSlice + col] !== 0;
			if (hasBoneAtCut) cutBoneHits++;
			// Only clear isolated contact voxels when an occlusal air gap dominates; never saw through solid ramus columns.
			let isSolidRamus = hasBoneAtCut;
			if (isSolidRamus) {
				const belowHit = zc > 0 && rawMask[(zc - 1) * gSlice + col] !== 0;
				const aboveHit = zc + 1 < gd && rawMask[(zc + 1) * gSlice + col] !== 0;
				isSolidRamus = belowHit && aboveHit;
			}
			if (occlusal.gapFraction >= 0.35 && !isSolidRamus) {
				splitMask[zc * gSlice + col] = 0;
			}
		}
	}

	if (cutCols > 0 && occlusal.gapFraction < 0.15 && cutBoneHits / cutCols >= 0.75) {
		const metalHint = metalCount > Math.max(12, rawBoneCount * 0.03) ? " или засветка от металла" : "";
		return {
			ok: false,
			code: "JAWS_FUSED",
			reasonRu: `Нижняя челюсть не отделилась от черепа (сомкнутые зубы${metalHint}). Проверьте смыкание на срезах.`,
		};
	}

	// Extract the inferior mandible component (lowest mean Z among substantial >= 20% components).
	const visited = new Uint8Array(gTotal);
	const queue = new Int32Array(rawBoneCount);
	const candidates: { seed: number; size: number; meanZ: number; touchesBoundary: boolean }[] = [];
	let maxSize = 0;
	for (let i = 0; i < gTotal; i++) {
		if (splitMask[i] === 0 || visited[i] !== 0) continue;
		if ((i & 32767) === 0 && options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", reasonRu: "Отделение нижней челюсти отменено." };
		}
		let head = 0;
		let tail = 0;
		let sumZ = 0;
		let touches = false;
		visited[i] = 1;
		queue[tail++] = i;
		while (head < tail) {
			const idx = queue[head++] ?? 0;
			const z = Math.floor(idx / gSlice);
			const rem = idx - z * gSlice;
			const y = Math.floor(rem / gw);
			const x = rem - y * gw;
			sumZ += z;
			if (x === 0 || x === gw - 1 || y === 0 || y === gh - 1 || z === 0 || z === gd - 1) touches = true;
			const push = (n: number) => {
				if (splitMask[n] !== 0 && visited[n] === 0) { visited[n] = 1; queue[tail++] = n; }
			};
			if (x > 0) push(idx - 1);
			if (x + 1 < gw) push(idx + 1);
			if (y > 0) push(idx - gw);
			if (y + 1 < gh) push(idx + gw);
			if (z > 0) push(idx - gSlice);
			if (z + 1 < gd) push(idx + gSlice);
		}
		if (tail >= minMandible) {
			if (tail > maxSize) maxSize = tail;
			candidates.push({ seed: i, size: tail, meanZ: sumZ / tail, touchesBoundary: touches });
		}
	}

	if (candidates.length === 0) {
		return { ok: false, code: "MANDIBLE_TOO_SMALL", reasonRu: "Челюсть обрезана краем КТ (малое поле)." };
	}
	if (candidates.length === 1 && occlusal.gapFraction < 0.25 && cutCols > 0 && cutBoneHits / cutCols >= 0.5) {
		return {
			ok: false,
			code: "JAWS_FUSED",
			reasonRu: "Нижняя челюсть не отделилась от черепа (сомкнутые зубы или металл). Проверьте смыкание на срезах.",
		};
	}

	const eligibleFloor = Math.max(minMandible, Math.floor(maxSize * 0.2));
	const chosen = candidates
		.filter((c) => c.size >= eligibleFloor)
		.sort((a, b) => (Math.abs(a.meanZ - b.meanZ) < 1e-6 ? b.size - a.size : a.meanZ - b.meanZ))[0];
	if (!chosen) {
		return { ok: false, code: "MANDIBLE_TOO_SMALL", reasonRu: "Челюсть обрезана краем КТ (малое поле)." };
	}

	const mandible = new Uint8Array(gTotal);
	visited.fill(0);
	let head = 0;
	let tail = 0;
	visited[chosen.seed] = 1;
	queue[tail++] = chosen.seed;
	while (head < tail) {
		const idx = queue[head++] ?? 0;
		mandible[idx] = 1;
		const z = Math.floor(idx / gSlice);
		const rem = idx - z * gSlice;
		const y = Math.floor(rem / gw);
		const x = rem - y * gw;
		const push = (n: number) => {
			if (splitMask[n] !== 0 && visited[n] === 0) { visited[n] = 1; queue[tail++] = n; }
		};
		if (x > 0) push(idx - 1);
		if (x + 1 < gw) push(idx + 1);
		if (y > 0) push(idx - gw);
		if (y + 1 < gh) push(idx + gw);
		if (z > 0) push(idx - gSlice);
		if (z + 1 < gd) push(idx + gSlice);
	}

	const filled = fillNarrowCavities3D(
		mandible,
		gridDim,
		options?.narrowFillRadiusVoxels ?? MANDIBLE_NARROW_FILL_RADIUS,
		options?.signal,
	);
	if (!filled) return { ok: false, code: "ABORTED", reasonRu: "Отделение нижней челюсти отменено." };

	const heads = closeCondyleHeads3D(filled.mask, gridDim, occlusal.meanCutZ, {
		minHeadVoxels: options?.headMinVoxels ?? MANDIBLE_HEAD_MIN_VOXELS,
		closingIterations: options?.headClosingIterations ?? MANDIBLE_HEAD_CLOSING_ITERS,
		signal: options?.signal,
	});
	if (!heads) return { ok: false, code: "ABORTED", reasonRu: "Отделение нижней челюсти отменено." };

	const finalMask = binaryDilate6(heads.mask, gridDim, 1);
	let voxelCount = 0;
	for (let i = 0; i < gTotal; i++) if (finalMask[i] !== 0) voxelCount++;
	if (voxelCount < minMandible) {
		return {
			ok: false,
			code: "MANDIBLE_TOO_SMALL",
			voxelCount,
			reasonRu: "Челюсть обрезана краем КТ (малое поле).",
		};
	}

	const warningsRu: string[] = [];
	if (chosen.touchesBoundary) {
		warningsRu.push("Нижняя челюсть касается края снимка — проверьте ветви и подбородок на срезах.");
	}
	if (metalCount > Math.max(12, rawBoneCount * 0.03)) {
		warningsRu.push("В области зубов обнаружен металл — проверьте границу разделения челюстей.");
	}

	const packedBits = packBinaryMaskBits(finalMask);
	const encodedPayload = encodeBinaryMaskToBase64(finalMask);
	return {
		ok: true,
		format: MANDIBLE_MASK_FORMAT,
		gridDimensions: gridDim,
		gridSpacingMm: {
			x: sx * downsampleFactor,
			y: sy * downsampleFactor,
			z: sz * downsampleFactor,
		},
		originMm,
		downsampleFactor,
		mask: finalMask,
		packedBits,
		encodedPayload,
		voxelCount,
		narrowFilledVoxels: filled.filledVoxels,
		condyleHeadsClosed: heads.headsClosed,
		occlusalMeanZ: Number(occlusal.meanCutZ.toFixed(2)),
		occlusalGapFraction: Number(occlusal.gapFraction.toFixed(3)),
		thresholdsUsed: thresholds,
		touchesBoundary: chosen.touchesBoundary,
		warningsRu,
	};
}
