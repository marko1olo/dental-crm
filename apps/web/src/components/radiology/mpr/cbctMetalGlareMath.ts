/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
 *
 * cbctMetalGlareMath.ts — Metal core detection & separable 3D Gaussian glare penalty map.
 *
 * Zero external dependencies, zero airway logic, strictly bounded memory for 4 GB RAM / HDD hosts.
 * Uses `computeAdaptiveTissueLevels` from `cbctHistogramLevels.ts` when thresholds are omitted.
 */

import { computeAdaptiveTissueLevels } from "./cbctHistogramLevels";

export const METAL_FACTOR = 2.2;
export const GLARE_FACTOR = 0.76;
export const BRACKET_FACTOR = 0.6;
export const HALO_FACTOR = 1.8;
export const DRAW_FACTOR = 1.5;

/** Default scale multiplier from Oraxis `glare_at`. */
export const GLARE_SAMPLE_SCALE = 0.375;
/** Default anisotropic Gaussian sigmas (z, y, x) from Oraxis `metal_glare(m, k=4)`. */
export const METAL_GLARE_DEFAULT_SIGMA_Z = 2.0;
export const METAL_GLARE_DEFAULT_SIGMA_XY = 9.0;
/** Default coarse downsampling factor `k` for large volumes. */
export const METAL_GLARE_DEFAULT_STEP_K = 4;
/** Default candidate multipliers from Oraxis `metal_parts(u, r, tall)`. */
export const METAL_PART_DEFAULT_LOW_FACTOR = 1.7;
export const METAL_PART_DEFAULT_HIGH_FACTOR = 5.2;
/** Default Euclidean distance dilation radius (mm) from Oraxis `teethaxes.metal_parts` (`edt < 1.5 mm`). */
export const METAL_PART_DEFAULT_EDT_MM = 1.5;
/** Hard voxel cap for exact 3D float32 EDT buffer (~8 MB) to protect 4 GB RAM hosts. */
export const METAL_PART_EDT_MAX_VOXELS = 2_000_000;
/** Default hard voxel cap for full-volume masks (~16 MB Uint8Array) to protect 4 GB RAM hosts. */
export const DEFAULT_METAL_CORE_MAX_VOXELS = 16_777_216;
/** Standard calibrated HU fallback when adaptive percentiles clip on small synthetic volumes. */
export const FALLBACK_CALIBRATED_METAL_HU = 3000;
/** Below this voxel count we keep full resolution (k = 1) for sharp local glare maps. */
const SMALL_VOLUME_FULL_RES_LIMIT = 262_144;
/** Hard cap on 1D Gaussian kernel radius so abnormal sigmas never stall CPU. */
const MAX_GAUSSIAN_RADIUS = 32;

export interface VolumeDimensions3D {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
}

export interface DetectMetalCoreOptions {
	readonly boneThreshold?: number | undefined;
	readonly teethThreshold?: number | undefined;
	/** Optional affine-invariant `{ air, dentine }` baseline (`air + factor * (dentine - air)`). */
	readonly adaptiveLevels?: { readonly air: number; readonly dentine: number } | undefined;
	readonly metalThreshold?: number | undefined;
	readonly metalFactor?: number | undefined;
	readonly maxVoxels?: number | undefined;
	/** Optional 6-connected opening iterations to strip isolated 1-voxel noise (default 0). */
	readonly openIterations?: number | undefined;
	/** Optional exact physical Euclidean distance dilation radius in mm (e.g. `1.5` mm from `metal_parts`). */
	readonly edtDilateMm?: number | undefined;
	/** Physical voxel spacing (mm) used by `edtDilateMm` (default `{ x: 1, y: 1, z: 1 }`). */
	readonly spacingMm?: { readonly x: number; readonly y: number; readonly z: number } | undefined;
	/** Optional 6-connected dilation iterations bounded by candidate threshold (default 0). */
	readonly dilateIterations?: number | undefined;
	/** Optional lower HU threshold that limits dilation around metal cores. */
	readonly dilateCandidateThreshold?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface MetalGlareOptions {
	/** Coarse grid stride `k`. Defaults to `1` for <=262k voxels and `4` otherwise (auto-scales when `sigmaInMm` is set). */
	readonly downsampleFactor?: number | undefined;
	/** Gaussian sigma along Z axis (voxels, or mm when `sigmaInMm: true`; default `2.0`). */
	readonly sigmaZ?: number | undefined;
	/** Gaussian sigma along X/Y axes (voxels, or mm when `sigmaInMm: true`; default `9.0`). */
	readonly sigmaXY?: number | undefined;
	/** When `true`, converts `sigmaZ`/`sigmaXY` from physical mm to voxels using `spacingMm`. */
	readonly sigmaInMm?: boolean | undefined;
	/** Physical voxel spacing (mm) used when `sigmaInMm: true` (default `{ x: 1, y: 1, z: 1 }`). */
	readonly spacingMm?: { readonly x: number; readonly y: number; readonly z: number } | undefined;
	/** Multiplier applied in `sampleAt` (default `GLARE_FACTOR = 0.76`). */
	readonly glareFactor?: number | undefined;
	/** Scale constant applied in `sampleAt` (default `GLARE_SAMPLE_SCALE = 0.375`). */
	readonly sampleScale?: number | undefined;
	/** Hard voxel cap for input volume validation (default `DEFAULT_METAL_CORE_MAX_VOXELS`). */
	readonly maxVoxels?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface MetalGlarePenaltyMap {
	/** Raw separable-Gaussian-smoothed metal occupancy field in `[0..1]`. */
	readonly grid: Float32Array;
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly sourceWidth: number;
	readonly sourceHeight: number;
	readonly sourceDepth: number;
	readonly downsampleFactor: number;
	readonly hasMetal: boolean;
	readonly peakRawValue: number;
	readonly glareFactor: number;
	readonly sampleScale: number;
	/**
	 * Samples the glare map at full-resolution voxel coordinates `(x, y, z)` using
	 * trilinear interpolation (`order=1`, zero outside bounds) scaled by `sampleScale * glareFactor`.
	 */
	sampleAt(x: number, y: number, z: number): number;
}

function validateDimensions(
	dim: VolumeDimensions3D | null | undefined,
	dataLength: number,
	maxVoxels: number,
): { readonly width: number; readonly height: number; readonly depth: number; readonly sliceStride: number; readonly total: number } | null {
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
	if (!Number.isSafeInteger(total) || total <= 0 || total > maxVoxels || dataLength < total) {
		return null;
	}
	return { width, height, depth, sliceStride, total };
}

function resolveMetalThreshold(
	data: ArrayLike<number>,
	dim: VolumeDimensions3D,
	options?: DetectMetalCoreOptions,
): number | null {
	if (options?.metalThreshold !== undefined && Number.isFinite(options.metalThreshold)) {
		return options.metalThreshold;
	}

	const factor =
		options?.metalFactor !== undefined && Number.isFinite(options.metalFactor) && options.metalFactor > 0
			? options.metalFactor
			: METAL_FACTOR;

	if (
		options?.adaptiveLevels !== undefined &&
		Number.isFinite(options.adaptiveLevels.air) &&
		Number.isFinite(options.adaptiveLevels.dentine) &&
		options.adaptiveLevels.dentine > options.adaptiveLevels.air
	) {
		return options.adaptiveLevels.air + factor * (options.adaptiveLevels.dentine - options.adaptiveLevels.air);
	}

	const hasBone = options?.boneThreshold !== undefined && Number.isFinite(options.boneThreshold);
	const hasTeeth = options?.teethThreshold !== undefined && Number.isFinite(options.teethThreshold);

	if (hasBone && hasTeeth) {
		const bone = options.boneThreshold ?? 0;
		const teeth = options.teethThreshold ?? bone;
		const spread = teeth - bone;
		if (spread > 1e-3) {
			return bone + factor * spread;
		}
		return bone > 0 ? bone * factor : FALLBACK_CALIBRATED_METAL_HU;
	}

	const levels = computeAdaptiveTissueLevels(data, { dimensions: dim });
	if (!Number.isFinite(levels.min) || !Number.isFinite(levels.max) || levels.max - levels.min <= 1e-3) {
		return null;
	}

	const bone = hasBone ? (options.boneThreshold ?? levels.bone) : levels.bone;
	const teeth = hasTeeth ? (options.teethThreshold ?? levels.teeth) : levels.teeth;

	if (Number.isFinite(levels.metal) && levels.metal > teeth && levels.metal <= levels.max) {
		return levels.metal;
	}

	// On calibrated HU volumes with very few tissue classes, Otsu can lift `bone` close to metal.
	if (levels.max >= FALLBACK_CALIBRATED_METAL_HU && levels.min <= -500) {
		const candidate = bone + factor * Math.max(teeth - bone, 0);
		return Math.min(Math.max(FALLBACK_CALIBRATED_METAL_HU, levels.max * 0.85), Math.max(candidate, FALLBACK_CALIBRATED_METAL_HU));
	}

	const spread = Math.max(teeth - bone, 0);
	if (spread <= 1e-3) {
		return null;
	}
	return bone + factor * spread;
}

function erode6InPlace(
	src: Uint8Array,
	dst: Uint8Array,
	width: number,
	height: number,
	depth: number,
	sliceStride: number,
): void {
	dst.fill(0);
	for (let z = 1; z < depth - 1; z++) {
		const zOff = z * sliceStride;
		for (let y = 1; y < height - 1; y++) {
			const yOff = zOff + y * width;
			for (let x = 1; x < width - 1; x++) {
				const idx = yOff + x;
				if (
					src[idx] === 1 &&
					src[idx - 1] === 1 &&
					src[idx + 1] === 1 &&
					src[idx - width] === 1 &&
					src[idx + width] === 1 &&
					src[idx - sliceStride] === 1 &&
					src[idx + sliceStride] === 1
				) {
					dst[idx] = 1;
				}
			}
		}
	}
}

function dilate6Constrained(
	src: Uint8Array,
	dst: Uint8Array,
	data: ArrayLike<number>,
	candidateThreshold: number | null,
	width: number,
	height: number,
	depth: number,
	sliceStride: number,
): void {
	dst.set(src);
	for (let z = 0; z < depth; z++) {
		const zOff = z * sliceStride;
		for (let y = 0; y < height; y++) {
			const yOff = zOff + y * width;
			for (let x = 0; x < width; x++) {
				const idx = yOff + x;
				if (src[idx] === 1) continue;
				if (candidateThreshold !== null) {
					const val = data[idx];
					if (val === undefined || !Number.isFinite(val) || val < candidateThreshold) {
						continue;
					}
				}
				const hasNeighbor =
					(x > 0 && src[idx - 1] === 1) ||
					(x + 1 < width && src[idx + 1] === 1) ||
					(y > 0 && src[idx - width] === 1) ||
					(y + 1 < height && src[idx + width] === 1) ||
					(z > 0 && src[idx - sliceStride] === 1) ||
					(z + 1 < depth && src[idx + sliceStride] === 1);
				if (hasNeighbor) {
					dst[idx] = 1;
				}
			}
		}
	}
}

const EDT_INF = 1e20;

/**
 * Exact 1D squared Euclidean distance transform (Felzenszwalb-Huttenlocher parabola envelope).
 * Operates strictly in O(n) with physical spacing `step` (`stepSq = step * step`).
 */
function edt1dSquared(
	src: Float64Array,
	dst: Float64Array,
	n: number,
	step: number,
	v: Int32Array,
	z: Float64Array,
): void {
	const stepSq = step * step;
	let k = -1;
	for (let q = 0; q < n; q++) {
		const fq = src[q] ?? EDT_INF;
		if (fq >= EDT_INF) continue;
		if (k < 0) {
			k = 0;
			v[0] = q;
			z[0] = Number.NEGATIVE_INFINITY;
			z[1] = Number.POSITIVE_INFINITY;
			continue;
		}
		let s = Number.NEGATIVE_INFINITY;
		while (k >= 0) {
			const vk = v[k] ?? 0;
			const fvk = src[vk] ?? EDT_INF;
			s = ((fq + q * q * stepSq) - (fvk + vk * vk * stepSq)) / (2 * stepSq * (q - vk));
			if (s <= (z[k] ?? Number.NEGATIVE_INFINITY)) {
				k--;
			} else {
				break;
			}
		}
		k++;
		v[k] = q;
		z[k] = s;
		z[k + 1] = Number.POSITIVE_INFINITY;
	}
	if (k < 0) {
		for (let q = 0; q < n; q++) dst[q] = EDT_INF;
		return;
	}
	let idx = 0;
	for (let q = 0; q < n; q++) {
		while ((z[idx + 1] ?? Number.POSITIVE_INFINITY) < q) {
			idx++;
		}
		const vr = v[idx] ?? 0;
		const diff = q - vr;
		dst[q] = (src[vr] ?? EDT_INF) + diff * diff * stepSq;
	}
}

function dilateByExactEdt3D(
	src: Uint8Array,
	dst: Uint8Array,
	data: ArrayLike<number>,
	candidateThreshold: number | null,
	width: number,
	height: number,
	depth: number,
	sliceStride: number,
	radiusMm: number,
	spacing: { readonly x: number; readonly y: number; readonly z: number },
	signal?: AbortSignal | undefined,
): boolean {
	const total = sliceStride * depth;
	if (total > METAL_PART_EDT_MAX_VOXELS) {
		return false;
	}
	const distSq = new Float32Array(total);
	for (let i = 0; i < total; i++) {
		distSq[i] = src[i] === 1 ? 0 : EDT_INF;
	}

	const maxDim = Math.max(width, height, depth);
	const lineIn = new Float64Array(maxDim);
	const lineOut = new Float64Array(maxDim);
	const vBuf = new Int32Array(maxDim);
	const zBuf = new Float64Array(maxDim + 1);

	// Pass 1: X axis
	for (let z = 0; z < depth; z++) {
		if ((z & 7) === 0 && signal?.aborted) return false;
		const zOff = z * sliceStride;
		for (let y = 0; y < height; y++) {
			const rowOff = zOff + y * width;
			for (let x = 0; x < width; x++) lineIn[x] = distSq[rowOff + x] ?? EDT_INF;
			edt1dSquared(lineIn, lineOut, width, spacing.x, vBuf, zBuf);
			for (let x = 0; x < width; x++) distSq[rowOff + x] = lineOut[x] ?? EDT_INF;
		}
	}
	// Pass 2: Y axis
	for (let z = 0; z < depth; z++) {
		if ((z & 7) === 0 && signal?.aborted) return false;
		const zOff = z * sliceStride;
		for (let x = 0; x < width; x++) {
			for (let y = 0; y < height; y++) lineIn[y] = distSq[zOff + y * width + x] ?? EDT_INF;
			edt1dSquared(lineIn, lineOut, height, spacing.y, vBuf, zBuf);
			for (let y = 0; y < height; y++) distSq[zOff + y * width + x] = lineOut[y] ?? EDT_INF;
		}
	}
	// Pass 3: Z axis
	for (let y = 0; y < height; y++) {
		if ((y & 7) === 0 && signal?.aborted) return false;
		const rowOff = y * width;
		for (let x = 0; x < width; x++) {
			const colOff = rowOff + x;
			for (let z = 0; z < depth; z++) lineIn[z] = distSq[z * sliceStride + colOff] ?? EDT_INF;
			edt1dSquared(lineIn, lineOut, depth, spacing.z, vBuf, zBuf);
			for (let z = 0; z < depth; z++) distSq[z * sliceStride + colOff] = lineOut[z] ?? EDT_INF;
		}
	}

	const rSq = radiusMm * radiusMm;
	for (let i = 0; i < total; i++) {
		if (src[i] === 1) {
			dst[i] = 1;
			continue;
		}
		if ((distSq[i] ?? EDT_INF) <= rSq) {
			if (candidateThreshold !== null) {
				const val = data[i];
				dst[i] = val !== undefined && Number.isFinite(val) && val >= candidateThreshold ? 1 : 0;
			} else {
				dst[i] = 1;
			}
		} else {
			dst[i] = 0;
		}
	}
	return true;
}

/**
 * Detects dense metallic core voxels (`0` or `1`) in a 3D volume.
 * Returns `null` when input dimensions are invalid, aborted, or exceed `maxVoxels` / EDT RAM cap.
 * Returns an all-zero `Uint8Array(total)` when the volume is uniform or contains no metal.
 */
export function detectMetalCoreMask(
	data: ArrayLike<number> | null | undefined,
	dim: VolumeDimensions3D | null | undefined,
	options?: DetectMetalCoreOptions | undefined,
): Uint8Array | null {
	if (options?.signal?.aborted || !data) return null;
	const maxVoxels =
		options?.maxVoxels !== undefined && Number.isFinite(options.maxVoxels) && options.maxVoxels > 0
			? Math.floor(options.maxVoxels)
			: DEFAULT_METAL_CORE_MAX_VOXELS;

	const valid = validateDimensions(dim, data.length, maxVoxels);
	if (!valid) return null;

	const metalThreshold = resolveMetalThreshold(data, valid, options);
	if (metalThreshold === null || !Number.isFinite(metalThreshold)) {
		return new Uint8Array(valid.total);
	}

	const mask = new Uint8Array(valid.total);
	let metalCount = 0;
	for (let i = 0; i < valid.total; i++) {
		if ((i & 65535) === 0 && options?.signal?.aborted) return null;
		const val = data[i];
		if (val !== undefined && Number.isFinite(val) && val >= metalThreshold) {
			mask[i] = 1;
			metalCount++;
		}
	}

	if (metalCount === 0) {
		return mask;
	}

	const openIterations = Math.max(0, Math.floor(options?.openIterations ?? 0));
	const dilateIterations = Math.max(0, Math.floor(options?.dilateIterations ?? 0));
	const edtDilateMm =
		options?.edtDilateMm !== undefined && Number.isFinite(options.edtDilateMm) && options.edtDilateMm > 0
			? options.edtDilateMm
			: 0;
	if (openIterations === 0 && dilateIterations === 0 && edtDilateMm === 0) {
		return mask;
	}

	const scratch = new Uint8Array(valid.total);
	let current = mask;
	let next = scratch;

	for (let it = 0; it < openIterations; it++) {
		if (options?.signal?.aborted) return null;
		erode6InPlace(current, next, valid.width, valid.height, valid.depth, valid.sliceStride);
		const tmp = current;
		current = next;
		next = tmp;
	}
	for (let it = 0; it < openIterations; it++) {
		if (options?.signal?.aborted) return null;
		dilate6Constrained(current, next, data, null, valid.width, valid.height, valid.depth, valid.sliceStride);
		const tmp = current;
		current = next;
		next = tmp;
	}

	const candidateThreshold =
		options?.dilateCandidateThreshold !== undefined && Number.isFinite(options.dilateCandidateThreshold)
			? options.dilateCandidateThreshold
			: null;

	// Run exact spacing-aware Euclidean dilation after opening so single-voxel noise never balloons.
	if (edtDilateMm > 0) {
		let hasRemainingCore = false;
		for (let i = 0; i < valid.total; i++) {
			if (current[i] === 1) {
				hasRemainingCore = true;
				break;
			}
		}
		if (hasRemainingCore) {
			const sp = options?.spacingMm;
			const spacing = {
				x: sp && Number.isFinite(sp.x) && sp.x > 0 ? sp.x : 1,
				y: sp && Number.isFinite(sp.y) && sp.y > 0 ? sp.y : 1,
				z: sp && Number.isFinite(sp.z) && sp.z > 0 ? sp.z : 1,
			};
			const ok = dilateByExactEdt3D(
				current,
				next,
				data,
				candidateThreshold,
				valid.width,
				valid.height,
				valid.depth,
				valid.sliceStride,
				edtDilateMm,
				spacing,
				options?.signal,
			);
			if (!ok) return null;
			const tmp = current;
			current = next;
			next = tmp;
		}
	}

	for (let it = 0; it < dilateIterations; it++) {
		if (options?.signal?.aborted) return null;
		dilate6Constrained(
			current,
			next,
			data,
			candidateThreshold,
			valid.width,
			valid.height,
			valid.depth,
			valid.sliceStride,
		);
		const tmp = current;
		current = next;
		next = tmp;
	}

	if (current !== mask) {
		mask.set(current);
	}
	return mask;
}

function buildNormalizedGaussianKernel1D(sigma: number): Float32Array {
	const safeSigma = Number.isFinite(sigma) && sigma > 0 ? sigma : 0;
	if (safeSigma <= 1e-4) {
		return Float32Array.from([1]);
	}
	const radius = Math.min(MAX_GAUSSIAN_RADIUS, Math.max(1, Math.ceil(3.0 * safeSigma)));
	const size = radius * 2 + 1;
	const kernel = new Float32Array(size);
	const invTwoSigmaSq = 1 / (2 * safeSigma * safeSigma);
	let sum = 0;
	for (let i = -radius; i <= radius; i++) {
		const w = Math.exp(-(i * i) * invTwoSigmaSq);
		kernel[i + radius] = w;
		sum += w;
	}
	if (sum > 0) {
		const invSum = 1 / sum;
		for (let i = 0; i < size; i++) {
			kernel[i] = (kernel[i] ?? 0) * invSum;
		}
	}
	return kernel;
}

function convolveAxisConstant(
	src: Float32Array,
	dst: Float32Array,
	width: number,
	height: number,
	depth: number,
	kernel: Float32Array,
	axis: "x" | "y" | "z",
): void {
	const radius = (kernel.length - 1) >> 1;
	if (radius === 0) {
		dst.set(src);
		return;
	}
	const sliceStride = width * height;

	if (axis === "x") {
		for (let z = 0; z < depth; z++) {
			const zOff = z * sliceStride;
			for (let y = 0; y < height; y++) {
				const rowOff = zOff + y * width;
				for (let x = 0; x < width; x++) {
					let acc = 0;
					const kStart = Math.max(-radius, -x);
					const kEnd = Math.min(radius, width - 1 - x);
					for (let k = kStart; k <= kEnd; k++) {
						acc += (src[rowOff + x + k] ?? 0) * (kernel[k + radius] ?? 0);
					}
					dst[rowOff + x] = acc;
				}
			}
		}
		return;
	}

	if (axis === "y") {
		for (let z = 0; z < depth; z++) {
			const zOff = z * sliceStride;
			for (let y = 0; y < height; y++) {
				const kStart = Math.max(-radius, -y);
				const kEnd = Math.min(radius, height - 1 - y);
				const dstRowOff = zOff + y * width;
				for (let x = 0; x < width; x++) {
					let acc = 0;
					for (let k = kStart; k <= kEnd; k++) {
						acc += (src[zOff + (y + k) * width + x] ?? 0) * (kernel[k + radius] ?? 0);
					}
					dst[dstRowOff + x] = acc;
				}
			}
		}
		return;
	}

	for (let z = 0; z < depth; z++) {
		const kStart = Math.max(-radius, -z);
		const kEnd = Math.min(radius, depth - 1 - z);
		const dstZOff = z * sliceStride;
		for (let y = 0; y < height; y++) {
			const rowOff = y * width;
			for (let x = 0; x < width; x++) {
				let acc = 0;
				const colOff = rowOff + x;
				for (let k = kStart; k <= kEnd; k++) {
					acc += (src[(z + k) * sliceStride + colOff] ?? 0) * (kernel[k + radius] ?? 0);
				}
				dst[dstZOff + colOff] = acc;
			}
		}
	}
}

function buildEmptyGlareMap(
	sourceWidth: number,
	sourceHeight: number,
	sourceDepth: number,
	downsampleFactor: number,
	glareFactor: number,
	sampleScale: number,
): MetalGlarePenaltyMap {
	return {
		grid: new Float32Array(0),
		width: 0,
		height: 0,
		depth: 0,
		sourceWidth,
		sourceHeight,
		sourceDepth,
		downsampleFactor,
		hasMetal: false,
		peakRawValue: 0,
		glareFactor,
		sampleScale,
		sampleAt: () => 0,
	};
}

/**
 * Computes a separable 3D Gaussian glare penalty map from a binary metal mask.
 * Matches Oraxis `metal_glare(m, k=4)` (`sigma=(2.0, 9.0, 9.0)`, `mode="constant"`)
 * and `glare_at` (`order=1` trilinear interpolation scaled by `0.375 * GLARE_FACTOR`).
 */
export function computeMetalGlarePenaltyMap(
	data: ArrayLike<number> | null | undefined,
	dim: VolumeDimensions3D | null | undefined,
	metalMask: Uint8Array | null | undefined,
	options?: MetalGlareOptions | undefined,
): MetalGlarePenaltyMap | null {
	if (options?.signal?.aborted || !data || !metalMask) return null;
	const maxVoxels =
		options?.maxVoxels !== undefined && Number.isFinite(options.maxVoxels) && options.maxVoxels > 0
			? Math.floor(options.maxVoxels)
			: DEFAULT_METAL_CORE_MAX_VOXELS;

	const valid = validateDimensions(dim, data.length, maxVoxels);
	if (!valid || metalMask.length < valid.total) return null;

	const glareFactor =
		options?.glareFactor !== undefined && Number.isFinite(options.glareFactor) && options.glareFactor >= 0
			? options.glareFactor
			: GLARE_FACTOR;
	const sampleScale =
		options?.sampleScale !== undefined && Number.isFinite(options.sampleScale) && options.sampleScale >= 0
			? options.sampleScale
			: GLARE_SAMPLE_SCALE;

	const rawSigmaZ =
		options?.sigmaZ !== undefined && Number.isFinite(options.sigmaZ) && options.sigmaZ >= 0
			? options.sigmaZ
			: METAL_GLARE_DEFAULT_SIGMA_Z;
	const rawSigmaXY =
		options?.sigmaXY !== undefined && Number.isFinite(options.sigmaXY) && options.sigmaXY >= 0
			? options.sigmaXY
			: METAL_GLARE_DEFAULT_SIGMA_XY;

	const sp = options?.spacingMm;
	const sx = sp && Number.isFinite(sp.x) && sp.x > 0 ? sp.x : 1;
	const sy = sp && Number.isFinite(sp.y) && sp.y > 0 ? sp.y : 1;
	const sz = sp && Number.isFinite(sp.z) && sp.z > 0 ? sp.z : 1;
	const sigmaXVox = options?.sigmaInMm ? rawSigmaXY / sx : rawSigmaXY;
	const sigmaYVox = options?.sigmaInMm ? rawSigmaXY / sy : rawSigmaXY;
	const sigmaZVox = options?.sigmaInMm ? rawSigmaZ / sz : rawSigmaZ;

	const maxSigmaXYVox = Math.max(sigmaXVox, sigmaYVox);
	const defaultK = valid.total <= SMALL_VOLUME_FULL_RES_LIMIT ? 1 : METAL_GLARE_DEFAULT_STEP_K;
	const autoKXY = options?.sigmaInMm && maxSigmaXYVox > 10
		? Math.min(8, Math.max(defaultK, Math.ceil(maxSigmaXYVox / 10)))
		: defaultK;
	const kXY =
		options?.downsampleFactor !== undefined &&
		Number.isInteger(options.downsampleFactor) &&
		options.downsampleFactor >= 1
			? Math.min(options.downsampleFactor, Math.max(valid.width, valid.height))
			: Math.min(autoKXY, Math.max(valid.width, valid.height));
	// Avoid Nyquist blurring along thick Z slices (e.g. 0.2x0.2x0.6 mm) when sigmas are physical mm.
	const autoKZ = options?.sigmaInMm && rawSigmaZ > 0
		? Math.min(kXY, Math.max(1, Math.floor((rawSigmaZ * 0.5) / sz)))
		: kXY;
	const kZ =
		options?.downsampleFactor !== undefined &&
		Number.isInteger(options.downsampleFactor) &&
		options.downsampleFactor >= 1
			? Math.min(options.downsampleFactor, valid.depth)
			: Math.min(autoKZ, valid.depth);
	const k = kXY;

	// Quick zero-metal exit avoids allocating coarse buffers on clean CBCT scans.
	let hasAnyMetal = false;
	for (let i = 0; i < valid.total; i++) {
		if (metalMask[i] !== 0) {
			hasAnyMetal = true;
			break;
		}
	}
	if (!hasAnyMetal) {
		return buildEmptyGlareMap(valid.width, valid.height, valid.depth, k, glareFactor, sampleScale);
	}

	const gw = Math.ceil(valid.width / kXY);
	const gh = Math.ceil(valid.height / kXY);
	const gd = Math.ceil(valid.depth / kZ);
	const gSlice = gw * gh;
	const gTotal = gSlice * gd;

	const bufA = new Float32Array(gTotal);
	if (kXY === 1 && kZ === 1) {
		for (let i = 0; i < valid.total; i++) {
			bufA[i] = metalMask[i] !== 0 ? 1 : 0;
		}
	} else {
		const counts = new Uint16Array(gTotal);
		for (let z = 0; z < valid.depth; z++) {
			const gz = Math.floor(z / kZ);
			const zOff = z * valid.sliceStride;
			const gzOff = gz * gSlice;
			for (let y = 0; y < valid.height; y++) {
				const gy = Math.floor(y / kXY);
				const yOff = zOff + y * valid.width;
				const gyOff = gzOff + gy * gw;
				for (let x = 0; x < valid.width; x++) {
					const gx = Math.floor(x / kXY);
					const gIdx = gyOff + gx;
					counts[gIdx] = (counts[gIdx] ?? 0) + 1;
					if (metalMask[yOff + x] !== 0) {
						bufA[gIdx] = (bufA[gIdx] ?? 0) + 1;
					}
				}
			}
		}
		for (let i = 0; i < gTotal; i++) {
			const cnt = counts[i] ?? 0;
			if (cnt > 0) {
				bufA[i] = (bufA[i] ?? 0) / cnt;
			}
		}
	}

	if (options?.signal?.aborted) return null;

	const kernelX = buildNormalizedGaussianKernel1D(sigmaXVox / kXY);
	const kernelY = Math.abs(sigmaYVox - sigmaXVox) < 1e-6
		? kernelX
		: buildNormalizedGaussianKernel1D(sigmaYVox / kXY);
	const kernelZ = buildNormalizedGaussianKernel1D(sigmaZVox / kZ);

	const bufB = new Float32Array(gTotal);
	convolveAxisConstant(bufA, bufB, gw, gh, gd, kernelX, "x");
	if (options?.signal?.aborted) return null;
	convolveAxisConstant(bufB, bufA, gw, gh, gd, kernelY, "y");
	if (options?.signal?.aborted) return null;
	convolveAxisConstant(bufA, bufB, gw, gh, gd, kernelZ, "z");

	let peakRawValue = 0;
	for (let i = 0; i < gTotal; i++) {
		const v = bufB[i] ?? 0;
		if (v > peakRawValue) peakRawValue = v;
	}

	const finalMultiplier = sampleScale * glareFactor;
	const halfOffsetXY = (kXY - 1) * 0.5;
	const halfOffsetZ = (kZ - 1) * 0.5;
	const invKXY = 1 / kXY;
	const invKZ = 1 / kZ;

	const sampleAt = (x: number, y: number, z: number): number => {
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return 0;
		if (x < 0 || x >= valid.width || y < 0 || y >= valid.height || z < 0 || z >= valid.depth) {
			return 0;
		}
		const fx = (x - halfOffsetXY) * invKXY;
		const fy = (y - halfOffsetXY) * invKXY;
		const fz = (z - halfOffsetZ) * invKZ;

		const x0 = Math.floor(fx);
		const y0 = Math.floor(fy);
		const z0 = Math.floor(fz);
		const dx = fx - x0;
		const dy = fy - y0;
		const dz = fz - z0;

		const getClampedZero = (ix: number, iy: number, iz: number): number => {
			if (ix < 0 || ix >= gw || iy < 0 || iy >= gh || iz < 0 || iz >= gd) return 0;
			return bufB[iz * gSlice + iy * gw + ix] ?? 0;
		};

		const c000 = getClampedZero(x0, y0, z0);
		const c100 = getClampedZero(x0 + 1, y0, z0);
		const c010 = getClampedZero(x0, y0 + 1, z0);
		const c110 = getClampedZero(x0 + 1, y0 + 1, z0);
		const c001 = getClampedZero(x0, y0, z0 + 1);
		const c101 = getClampedZero(x0 + 1, y0, z0 + 1);
		const c011 = getClampedZero(x0, y0 + 1, z0 + 1);
		const c111 = getClampedZero(x0 + 1, y0 + 1, z0 + 1);

		const c00 = c000 * (1 - dx) + c100 * dx;
		const c10 = c010 * (1 - dx) + c110 * dx;
		const c01 = c001 * (1 - dx) + c101 * dx;
		const c11 = c011 * (1 - dx) + c111 * dx;

		const c0 = c00 * (1 - dy) + c10 * dy;
		const c1 = c01 * (1 - dy) + c11 * dy;

		const val = c0 * (1 - dz) + c1 * dz;
		return val > 0 ? val * finalMultiplier : 0;
	};

	return {
		grid: bufB,
		width: gw,
		height: gh,
		depth: gd,
		sourceWidth: valid.width,
		sourceHeight: valid.height,
		sourceDepth: valid.depth,
		downsampleFactor: k,
		hasMetal: true,
		peakRawValue,
		glareFactor,
		sampleScale,
		sampleAt,
	};
}
