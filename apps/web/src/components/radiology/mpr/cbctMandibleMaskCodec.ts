/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
 *
 * cbctMandibleMaskCodec.ts — Bit-packed 3D binary mask codec (`oraxis-ct-mandible-1`),
 * iterative 3D connected-component extraction, 6-connected binary morphology, and
 * mandible draft mask separation.
 *
 * Zero recursion (iterative Int32Array BFS), zero airway logic, hard RAM caps for 4 GB hosts.
 */

import type { VolumeDimensions3D } from "./cbctMetalGlareMath";

export const MANDIBLE_MASK_FORMAT = "oraxis-ct-mandible-1" as const;
/** Minimum component voxel count matching Oraxis `mandible.separate` (`INT(200)`). */
export const MANDIBLE_DEFAULT_MIN_VOXELS = 200;
/** Safe hard voxel cap for full-volume mandible draft separation on 4 GB RAM hosts. */
export const DEFAULT_MANDIBLE_MAX_VOXELS = 8_388_608;
/** Minimum relative size for an inferior component to win over the largest component. */
const INFERIOR_COMPONENT_MIN_RATIO = 0.2;
const MAX_TRACKED_CANDIDATES = 64;
const BASE64_CHUNK_SIZE = 0x8000;

export interface MandibleThresholds {
	readonly bone: number;
	readonly teeth?: number | undefined;
	readonly metal?: number | undefined;
}

export interface SeparateMandibleOptions {
	readonly maxVoxels?: number | undefined;
	readonly minComponentVoxels?: number | undefined;
	/** 6-connected closing iterations (default `1` so narrow occlusal gaps stay separated). */
	readonly closingIterations?: number | undefined;
	/** 6-connected opening iterations to strip thin bridges/noise (default `1`). */
	readonly openingIterations?: number | undefined;
	/** Final 6-connected dilation iterations (default `0`). */
	readonly dilateIterations?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface EncodedBinaryMaskPayload {
	readonly format: typeof MANDIBLE_MASK_FORMAT;
	readonly length: number;
	readonly packedBytes: number;
	readonly base64: string;
}

export interface MandibleDraftMaskResult {
	readonly ok: true;
	readonly format: typeof MANDIBLE_MASK_FORMAT;
	readonly dimensions: VolumeDimensions3D;
	readonly mask: Uint8Array;
	readonly packedBits: Uint8Array;
	readonly voxelCount: number;
	readonly componentCount: number;
	readonly excludedSmallComponents: number;
	readonly selectedCentroidZ: number;
	readonly touchesBoundary: boolean;
	readonly truncatedOrTooSmall: boolean;
	readonly warningsRu: readonly string[];
}

interface ValidGrid {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly sliceStride: number;
	readonly total: number;
}

function validateGrid(
	dim: VolumeDimensions3D | null | undefined,
	length: number,
	maxVoxels: number,
): ValidGrid | null {
	if (!dim) return null;
	const { width, height, depth } = dim;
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
	const total = sliceStride * depth;
	if (!Number.isSafeInteger(total) || total <= 0 || total > maxVoxels || length < total) {
		return null;
	}
	return { width, height, depth, sliceStride, total };
}

/**
 * Packs a binary mask (`0` / non-zero) into MSB-first bit-packed bytes (`Math.ceil(N / 8)`),
 * matching `np.packbits(..., bitorder="big")` used in `oraxis-ct-mandible-1`.
 */
export function packBinaryMaskBits(mask: Uint8Array): Uint8Array {
	const len = mask.length;
	if (len === 0) return new Uint8Array(0);
	const byteCount = Math.ceil(len / 8);
	const packed = new Uint8Array(byteCount);
	for (let i = 0; i < len; i++) {
		if (mask[i] !== 0) {
			const byteIdx = i >> 3;
			packed[byteIdx] = (packed[byteIdx] ?? 0) | (1 << (7 - (i & 7)));
		}
	}
	return packed;
}

/**
 * Unpacks an MSB-first bit-packed mask back into a `Uint8Array(expectedLength)` of `0` / `1`.
 * Throws `RangeError` if `expectedLength` is invalid or `packed` is shorter than `Math.ceil(expectedLength / 8)`.
 */
export function unpackBinaryMaskBits(packed: Uint8Array, expectedLength: number): Uint8Array {
	if (!Number.isSafeInteger(expectedLength) || expectedLength < 0) {
		throw new RangeError(`Invalid expectedLength for bit-packed mask: ${expectedLength}`);
	}
	const requiredBytes = Math.ceil(expectedLength / 8);
	if (packed.length < requiredBytes) {
		throw new RangeError(
			`Bit-packed mask is truncated: expected at least ${requiredBytes} bytes, got ${packed.length}`,
		);
	}
	const unpacked = new Uint8Array(expectedLength);
	for (let i = 0; i < expectedLength; i++) {
		const byteVal = packed[i >> 3] ?? 0;
		unpacked[i] = (byteVal >> (7 - (i & 7))) & 1;
	}
	return unpacked;
}

function uint8ToBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
		const slice = bytes.subarray(i, Math.min(i + BASE64_CHUNK_SIZE, bytes.length));
		binary += String.fromCharCode(...slice);
	}
	return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
	const binary = atob(base64);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		out[i] = binary.charCodeAt(i);
	}
	return out;
}

/**
 * Encodes a binary 3D mask into compact `oraxis-ct-mandible-1` bit-packed Base64 format (8× smaller).
 */
export function encodeBinaryMaskToBase64(mask: Uint8Array): EncodedBinaryMaskPayload {
	const packed = packBinaryMaskBits(mask);
	return {
		format: MANDIBLE_MASK_FORMAT,
		length: mask.length,
		packedBytes: packed.length,
		base64: uint8ToBase64(packed),
	};
}

/**
 * Decodes an `oraxis-ct-mandible-1` bit-packed Base64 payload back into a binary `Uint8Array`.
 */
export function decodeBinaryMaskFromBase64(payload: EncodedBinaryMaskPayload): Uint8Array {
	const packed = base64ToUint8(payload.base64);
	return unpackBinaryMaskBits(packed, payload.length);
}

/**
 * 6-connected binary erosion on a 3D `Uint8Array` mask (border voxels erode to `0`).
 */
export function binaryErode6(
	mask: Uint8Array,
	dim: VolumeDimensions3D,
	iterations = 1,
): Uint8Array {
	const valid = validateGrid(dim, mask.length, Number.MAX_SAFE_INTEGER);
	if (!valid) return new Uint8Array(0);
	const steps = Math.max(0, Math.floor(iterations));
	const out = new Uint8Array(mask.subarray(0, valid.total));
	if (steps === 0) return out;

	const scratch = new Uint8Array(valid.total);
	let src = out;
	let dst = scratch;
	const { width, height, depth, sliceStride } = valid;

	for (let it = 0; it < steps; it++) {
		dst.fill(0);
		for (let z = 1; z < depth - 1; z++) {
			const zOff = z * sliceStride;
			for (let y = 1; y < height - 1; y++) {
				const yOff = zOff + y * width;
				for (let x = 1; x < width - 1; x++) {
					const idx = yOff + x;
					if (
						src[idx] !== 0 &&
						src[idx - 1] !== 0 &&
						src[idx + 1] !== 0 &&
						src[idx - width] !== 0 &&
						src[idx + width] !== 0 &&
						src[idx - sliceStride] !== 0 &&
						src[idx + sliceStride] !== 0
					) {
						dst[idx] = 1;
					}
				}
			}
		}
		const tmp = src;
		src = dst;
		dst = tmp;
	}

	return src === out ? out : src;
}

/**
 * 6-connected binary dilation on a 3D `Uint8Array` mask.
 */
export function binaryDilate6(
	mask: Uint8Array,
	dim: VolumeDimensions3D,
	iterations = 1,
): Uint8Array {
	const valid = validateGrid(dim, mask.length, Number.MAX_SAFE_INTEGER);
	if (!valid) return new Uint8Array(0);
	const steps = Math.max(0, Math.floor(iterations));
	const out = new Uint8Array(mask.subarray(0, valid.total));
	if (steps === 0) return out;

	const scratch = new Uint8Array(valid.total);
	let src = out;
	let dst = scratch;
	const { width, height, depth, sliceStride } = valid;

	for (let it = 0; it < steps; it++) {
		dst.fill(0);
		for (let z = 0; z < depth; z++) {
			const zOff = z * sliceStride;
			for (let y = 0; y < height; y++) {
				const yOff = zOff + y * width;
				for (let x = 0; x < width; x++) {
					const idx = yOff + x;
					if (
						src[idx] !== 0 ||
						(x > 0 && src[idx - 1] !== 0) ||
						(x + 1 < width && src[idx + 1] !== 0) ||
						(y > 0 && src[idx - width] !== 0) ||
						(y + 1 < height && src[idx + width] !== 0) ||
						(z > 0 && src[idx - sliceStride] !== 0) ||
						(z + 1 < depth && src[idx + sliceStride] !== 0)
					) {
						dst[idx] = 1;
					}
				}
			}
		}
		const tmp = src;
		src = dst;
		dst = tmp;
	}

	return src === out ? out : src;
}

/**
 * 6-connected binary opening (`erode` then `dilate`) to strip thin bridges and isolated specks.
 */
export function binaryOpening6(
	mask: Uint8Array,
	dim: VolumeDimensions3D,
	iterations = 1,
): Uint8Array {
	const steps = Math.max(0, Math.floor(iterations));
	if (steps === 0) return new Uint8Array(mask);
	const eroded = binaryErode6(mask, dim, steps);
	return binaryDilate6(eroded, dim, steps);
}

/**
 * 6-connected binary closing (`dilate` then `erode`) to seal narrow pinholes inside bone.
 */
export function binaryClosing6(
	mask: Uint8Array,
	dim: VolumeDimensions3D,
	iterations = 1,
): Uint8Array {
	const steps = Math.max(0, Math.floor(iterations));
	if (steps === 0) return new Uint8Array(mask);
	const dilated = binaryDilate6(mask, dim, steps);
	return binaryErode6(dilated, dim, steps);
}

function bfsFloodComponent(
	mask: Uint8Array,
	visited: Uint8Array,
	queue: Int32Array,
	grid: ValidGrid,
	startIdx: number,
	outputMask: Uint8Array | null,
): { readonly size: number; readonly sumZ: number; readonly touchesBoundary: boolean } {
	const { width, height, depth, sliceStride } = grid;
	let head = 0;
	let tail = 0;
	let sumZ = 0;
	let touchesBoundary = false;

	visited[startIdx] = 1;
	queue[tail++] = startIdx;

	while (head < tail) {
		const idx = queue[head++] ?? 0;
		if (outputMask !== null) {
			outputMask[idx] = 1;
		}
		const z = Math.floor(idx / sliceStride);
		const rem = idx - z * sliceStride;
		const y = Math.floor(rem / width);
		const x = rem - y * width;
		sumZ += z;

		if (x === 0 || x === width - 1 || y === 0 || y === height - 1 || z === 0 || z === depth - 1) {
			touchesBoundary = true;
		}

		if (x > 0) {
			const n = idx - 1;
			if (mask[n] !== 0 && visited[n] === 0) {
				visited[n] = 1;
				queue[tail++] = n;
			}
		}
		if (x + 1 < width) {
			const n = idx + 1;
			if (mask[n] !== 0 && visited[n] === 0) {
				visited[n] = 1;
				queue[tail++] = n;
			}
		}
		if (y > 0) {
			const n = idx - width;
			if (mask[n] !== 0 && visited[n] === 0) {
				visited[n] = 1;
				queue[tail++] = n;
			}
		}
		if (y + 1 < height) {
			const n = idx + width;
			if (mask[n] !== 0 && visited[n] === 0) {
				visited[n] = 1;
				queue[tail++] = n;
			}
		}
		if (z > 0) {
			const n = idx - sliceStride;
			if (mask[n] !== 0 && visited[n] === 0) {
				visited[n] = 1;
				queue[tail++] = n;
			}
		}
		if (z + 1 < depth) {
			const n = idx + sliceStride;
			if (mask[n] !== 0 && visited[n] === 0) {
				visited[n] = 1;
				queue[tail++] = n;
			}
		}
	}

	return { size: tail, sumZ, touchesBoundary };
}

/**
 * Keeps only the largest 6-connected 3D component with at least `minVoxels` voxels.
 * Strictly iterative (`Int32Array` BFS sized to active voxels) — zero recursion, zero stack overflow.
 */
export function keepLargestConnectedComponent3D(
	mask: Uint8Array,
	dim: VolumeDimensions3D,
	minVoxels = MANDIBLE_DEFAULT_MIN_VOXELS,
): Uint8Array {
	const valid = validateGrid(dim, mask.length, DEFAULT_MANDIBLE_MAX_VOXELS);
	if (!valid) return new Uint8Array(0);
	const minSize = Math.max(1, Math.floor(minVoxels));

	let activeCount = 0;
	for (let i = 0; i < valid.total; i++) {
		if (mask[i] !== 0) activeCount++;
	}
	if (activeCount < minSize) {
		return new Uint8Array(valid.total);
	}

	const visited = new Uint8Array(valid.total);
	const queue = new Int32Array(activeCount);
	let bestSeed = -1;
	let bestSize = 0;

	for (let i = 0; i < valid.total; i++) {
		if (mask[i] === 0 || visited[i] !== 0) continue;
		const comp = bfsFloodComponent(mask, visited, queue, valid, i, null);
		if (comp.size >= minSize && comp.size > bestSize) {
			bestSize = comp.size;
			bestSeed = i;
		}
	}

	const result = new Uint8Array(valid.total);
	if (bestSeed < 0) return result;

	visited.fill(0);
	bfsFloodComponent(mask, visited, queue, valid, bestSeed, result);
	return result;
}

interface ComponentCandidate {
	readonly seedIdx: number;
	readonly size: number;
	readonly meanZ: number;
	readonly touchesBoundary: boolean;
}

/**
 * Separates a draft 3D mandible binary mask from a CBCT volume using bone/teeth/metal thresholds,
 * 6-connected morphological closing & opening, and iterative connected-component filtering (`>= 200`).
 *
 * Returns `null` honestly on invalid input, abort, or when volume exceeds `maxVoxels` (4 GB RAM guard).
 * When multiple comparable jaw components exist (e.g., upper maxilla + lower mandible separated by
 * an occlusal gap), selects the inferior (lower mean Z) component.
 */
export function separateMandibleDraftMask(
	data: ArrayLike<number> | null | undefined,
	dim: VolumeDimensions3D | null | undefined,
	thresholds: MandibleThresholds | null | undefined,
	options?: SeparateMandibleOptions | undefined,
): MandibleDraftMaskResult | null {
	if (options?.signal?.aborted || !data || !thresholds) return null;
	if (!Number.isFinite(thresholds.bone)) return null;

	const maxVoxels =
		options?.maxVoxels !== undefined && Number.isFinite(options.maxVoxels) && options.maxVoxels > 0
			? Math.floor(options.maxVoxels)
			: DEFAULT_MANDIBLE_MAX_VOXELS;
	const valid = validateGrid(dim, data.length, maxVoxels);
	if (!valid) return null;

	const minComponentVoxels = Math.max(
		1,
		Math.floor(options?.minComponentVoxels ?? MANDIBLE_DEFAULT_MIN_VOXELS),
	);
	const boneThreshold = thresholds.bone;
	const metalThreshold =
		thresholds.metal !== undefined && Number.isFinite(thresholds.metal) ? thresholds.metal : null;

	const rawMask = new Uint8Array(valid.total);
	let rawCount = 0;
	for (let i = 0; i < valid.total; i++) {
		if ((i & 65535) === 0 && options?.signal?.aborted) return null;
		const hu = data[i];
		if (
			hu !== undefined &&
			Number.isFinite(hu) &&
			hu >= boneThreshold &&
			(metalThreshold === null || hu < metalThreshold)
		) {
			rawMask[i] = 1;
			rawCount++;
		}
	}

	const warningsRu: string[] = [];
	if (rawCount < minComponentVoxels) {
		warningsRu.push("Объём нижней челюсти слишком мал или обрезан краем снимка.");
		const emptyMask = new Uint8Array(valid.total);
		return {
			ok: true,
			format: MANDIBLE_MASK_FORMAT,
			dimensions: { width: valid.width, height: valid.height, depth: valid.depth },
			mask: emptyMask,
			packedBits: packBinaryMaskBits(emptyMask),
			voxelCount: 0,
			componentCount: 0,
			excludedSmallComponents: rawCount > 0 ? 1 : 0,
			selectedCentroidZ: 0,
			touchesBoundary: false,
			truncatedOrTooSmall: true,
			warningsRu,
		};
	}

	const closingIterations = Math.max(0, Math.floor(options?.closingIterations ?? 1));
	const openingIterations = Math.max(0, Math.floor(options?.openingIterations ?? 1));
	const dilateIterations = Math.max(0, Math.floor(options?.dilateIterations ?? 0));

	if (options?.signal?.aborted) return null;
	const closed = closingIterations > 0 ? binaryClosing6(rawMask, valid, closingIterations) : rawMask;
	if (options?.signal?.aborted) return null;
	const cleaned = openingIterations > 0 ? binaryOpening6(closed, valid, openingIterations) : closed;
	if (options?.signal?.aborted) return null;

	let activeCount = 0;
	for (let i = 0; i < valid.total; i++) {
		if (cleaned[i] !== 0) activeCount++;
	}

	if (activeCount < minComponentVoxels) {
		warningsRu.push("Объём нижней челюсти слишком мал или обрезан краем снимка.");
		const emptyMask = new Uint8Array(valid.total);
		return {
			ok: true,
			format: MANDIBLE_MASK_FORMAT,
			dimensions: { width: valid.width, height: valid.height, depth: valid.depth },
			mask: emptyMask,
			packedBits: packBinaryMaskBits(emptyMask),
			voxelCount: 0,
			componentCount: 0,
			excludedSmallComponents: activeCount > 0 ? 1 : 0,
			selectedCentroidZ: 0,
			touchesBoundary: false,
			truncatedOrTooSmall: true,
			warningsRu,
		};
	}

	const visited = new Uint8Array(valid.total);
	const queue = new Int32Array(activeCount);
	const candidates: ComponentCandidate[] = [];
	let excludedSmallComponents = 0;
	let largestSize = 0;

	for (let i = 0; i < valid.total; i++) {
		if (cleaned[i] === 0 || visited[i] !== 0) continue;
		const comp = bfsFloodComponent(cleaned, visited, queue, valid, i, null);
		if (comp.size < minComponentVoxels) {
			excludedSmallComponents++;
			continue;
		}
		if (comp.size > largestSize) {
			largestSize = comp.size;
		}
		const candidate: ComponentCandidate = {
			seedIdx: i,
			size: comp.size,
			meanZ: comp.sumZ / comp.size,
			touchesBoundary: comp.touchesBoundary,
		};
		if (candidates.length < MAX_TRACKED_CANDIDATES) {
			candidates.push(candidate);
		} else {
			// Replace smallest tracked candidate if this one is larger
			let minIdx = 0;
			for (let c = 1; c < candidates.length; c++) {
				if ((candidates[c]?.size ?? 0) < (candidates[minIdx]?.size ?? 0)) {
					minIdx = c;
				}
			}
			if (candidate.size > (candidates[minIdx]?.size ?? 0)) {
				candidates[minIdx] = candidate;
			}
		}
	}

	if (candidates.length === 0) {
		warningsRu.push("Объём нижней челюсти слишком мал или обрезан краем снимка.");
		const emptyMask = new Uint8Array(valid.total);
		return {
			ok: true,
			format: MANDIBLE_MASK_FORMAT,
			dimensions: { width: valid.width, height: valid.height, depth: valid.depth },
			mask: emptyMask,
			packedBits: packBinaryMaskBits(emptyMask),
			voxelCount: 0,
			componentCount: 0,
			excludedSmallComponents,
			selectedCentroidZ: 0,
			touchesBoundary: false,
			truncatedOrTooSmall: true,
			warningsRu,
		};
	}

	// Select the inferior (lowest mean Z) jaw among substantial components (>= 20% of largest).
	const minEligibleSize = Math.max(minComponentVoxels, Math.floor(largestSize * INFERIOR_COMPONENT_MIN_RATIO));
	let selected = candidates[0];
	for (const c of candidates) {
		if (c.size < minEligibleSize) continue;
		if (
			!selected ||
			selected.size < minEligibleSize ||
			c.meanZ < selected.meanZ ||
			(Math.abs(c.meanZ - selected.meanZ) < 1e-6 && c.size > selected.size)
		) {
			selected = c;
		}
	}

	if (!selected) {
		return null;
	}

	const extracted = new Uint8Array(valid.total);
	visited.fill(0);
	bfsFloodComponent(cleaned, visited, queue, valid, selected.seedIdx, extracted);
	const finalMask = dilateIterations > 0 ? binaryDilate6(extracted, valid, dilateIterations) : extracted;

	let finalCount = 0;
	let sumZ = 0;
	let touchesBoundary = selected.touchesBoundary;
	for (let z = 0; z < valid.depth; z++) {
		const zOff = z * valid.sliceStride;
		for (let y = 0; y < valid.height; y++) {
			const yOff = zOff + y * valid.width;
			for (let x = 0; x < valid.width; x++) {
				if (finalMask[yOff + x] !== 0) {
					finalCount++;
					sumZ += z;
					if (
						x === 0 || x === valid.width - 1 ||
						y === 0 || y === valid.height - 1 ||
						z === 0 || z === valid.depth - 1
					) {
						touchesBoundary = true;
					}
				}
			}
		}
	}

	if (candidates.length >= 2) {
		warningsRu.push("Найдено несколько костных областей — выбрана нижняя по оси Z.");
	}
	if (touchesBoundary) {
		warningsRu.push("Фрагмент челюсти касается края снимка — часть контура может отсутствовать.");
	}

	return {
		ok: true,
		format: MANDIBLE_MASK_FORMAT,
		dimensions: { width: valid.width, height: valid.height, depth: valid.depth },
		mask: finalMask,
		packedBits: packBinaryMaskBits(finalMask),
		voxelCount: finalCount,
		componentCount: candidates.length,
		excludedSmallComponents,
		selectedCentroidZ: finalCount > 0 ? sumZ / finalCount : 0,
		touchesBoundary,
		truncatedOrTooSmall: finalCount < minComponentVoxels,
		warningsRu,
	};
}
