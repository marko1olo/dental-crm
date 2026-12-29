/**
 * cephProfileFilters.ts — SSOT 1D/binary profile filtering helpers for lateral
 * cephalogram soft-tissue and mandible outline extraction.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Oraxis developers).
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 * Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 * Extracted spec: research/oraxis_ct_reference/extracted_specs/ceph_outline_classic_spec.md
 *
 * Shared between `cephContourAutoAlign.ts` and `cephSoftTissueProfile.ts` with
 * zero runtime dependencies and zero behavior change.
 */

export const PROFILE_FILTER_NAN_SENTINEL = -999;
export const PROFILE_FILTER_SENTINEL_CUTOFF = -900;
export const PROFILE_FILTER_MIN_VALID_ROWS_FOR_GAUSS = 5;

export interface MedianFilterSentinelOptions {
	readonly nanSentinel?: number | undefined;
	readonly sentinelCutoff?: number | undefined;
}

function clampIndex(value: number, min: number, max: number): number {
	if (value < min) return min;
	if (value > max) return max;
	return value;
}

/**
 * Single-iteration 4-connected (cross) binary morphological opening (erosion -> dilation)
 * matching scipy/skimage cross footprint opening(1).
 */
export function applyCrossBinaryOpening1(
	sil: Uint8Array,
	width: number,
	height: number,
): Uint8Array {
	const size = width * height;
	const eroded = new Uint8Array(size);
	for (let y = 1; y < height - 1; y++) {
		const row = y * width;
		const rowUp = row - width;
		const rowDn = row + width;
		for (let x = 1; x < width - 1; x++) {
			const idx = row + x;
			if (
				(sil[idx] ?? 0) === 1 &&
				(sil[idx - 1] ?? 0) === 1 &&
				(sil[idx + 1] ?? 0) === 1 &&
				(sil[rowUp + x] ?? 0) === 1 &&
				(sil[rowDn + x] ?? 0) === 1
			) {
				eroded[idx] = 1;
			}
		}
	}

	const opened = new Uint8Array(size);
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) {
			const idx = row + x;
			if (
				(eroded[idx] ?? 0) === 1 ||
				(x > 0 && (eroded[idx - 1] ?? 0) === 1) ||
				(x < width - 1 && (eroded[idx + 1] ?? 0) === 1) ||
				(y > 0 && (eroded[idx - width] ?? 0) === 1) ||
				(y < height - 1 && (eroded[idx + width] ?? 0) === 1)
			) {
				opened[idx] = 1;
			}
		}
	}
	return opened;
}

export interface GaussianKernel1DOptions {
	/** Half-width multiplier (`radius = ceil(safeSigma * truncate)`). Default: `4`. */
	readonly truncate?: number | undefined;
	/** Lower clamp for positive finite sigma values. Default: `0.25`. Set `0` to allow delta `[1]` below `minDeltaSigma`. */
	readonly minSigma?: number | undefined;
	/** Return `[1]` when `minSigma === 0` and finite `sigma` is below this threshold. Default: `0`. */
	readonly minDeltaSigma?: number | undefined;
	/** Minimum kernel radius (when not returning delta `[1]`). Default: `1`. */
	readonly minRadius?: number | undefined;
	/** Optional maximum kernel radius clamp. */
	readonly maxRadius?: number | undefined;
	/** Divide weights by their sum so `sum(kernel) === 1`. Default: `true`. */
	readonly normalized?: boolean | undefined;
}

/**
 * SSOT 1D Gaussian kernel builder shared across cephalometry, CBCT histogram,
 * mandibular canal, TMJ condyle, mandible segmentation, and panoramic strip pipelines.
 *
 * Non-finite (`NaN`/`Infinity`) or non-positive (`<= 0`) sigmas always return a safe
 * unit impulse `[1]` instead of empty or `NaN`-filled kernels.
 */
export function buildGaussianKernel1D(
	sigma: number,
	options?: GaussianKernel1DOptions,
): Float64Array {
	if (!Number.isFinite(sigma) || sigma <= 0) {
		return Float64Array.from([1]);
	}
	const truncateRaw = options?.truncate;
	const truncate =
		truncateRaw !== undefined && Number.isFinite(truncateRaw) && truncateRaw > 0
			? truncateRaw
			: 4;
	const minSigmaRaw = options?.minSigma;
	const minSigma =
		minSigmaRaw !== undefined && Number.isFinite(minSigmaRaw) && minSigmaRaw >= 0
			? minSigmaRaw
			: 0.25;
	const minDeltaSigmaRaw = options?.minDeltaSigma;
	const minDeltaSigma =
		minDeltaSigmaRaw !== undefined && Number.isFinite(minDeltaSigmaRaw) && minDeltaSigmaRaw > 0
			? minDeltaSigmaRaw
			: 0;
	if (minSigma === 0 && minDeltaSigma > 0 && sigma < minDeltaSigma) {
		return Float64Array.from([1]);
	}
	const safeSigma = minSigma > 0 ? Math.max(minSigma, sigma) : sigma;
	const minRadiusRaw = options?.minRadius;
	const minRadius =
		minRadiusRaw !== undefined && Number.isFinite(minRadiusRaw) && minRadiusRaw >= 0
			? Math.floor(minRadiusRaw)
			: 1;
	let radius = Math.max(minRadius, Math.ceil(safeSigma * truncate));
	const maxRadiusRaw = options?.maxRadius;
	if (maxRadiusRaw !== undefined && Number.isFinite(maxRadiusRaw) && maxRadiusRaw >= minRadius) {
		radius = Math.min(Math.floor(maxRadiusRaw), radius);
	}
	const size = radius * 2 + 1;
	const kernel = new Float64Array(size);
	const invTwoSigmaSq = 1 / (2 * safeSigma * safeSigma);
	let sum = 0;
	for (let i = -radius; i <= radius; i++) {
		const w = Math.exp(-(i * i) * invTwoSigmaSq);
		kernel[i + radius] = w;
		sum += w;
	}
	const normalized = options?.normalized ?? true;
	if (normalized && sum > 0) {
		const norm = 1 / sum;
		for (let i = 0; i < size; i++) {
			kernel[i] = (kernel[i] ?? 0) * norm;
		}
	}
	return kernel;
}

/**
 * Float32Array convenience wrapper over `buildGaussianKernel1D` for compact 2D/3D CBCT buffers.
 */
export function buildGaussianKernel1DFloat32(
	sigma: number,
	options?: GaussianKernel1DOptions,
): Float32Array {
	return Float32Array.from(buildGaussianKernel1D(sigma, options));
}

/**
 * 1D median filter with clamped borders and `-999` / `< -900` sentinel protection for NaN gaps.
 */
export function medianFilter1DWithSentinel(
	src: Float64Array,
	windowSize: number,
	options?: MedianFilterSentinelOptions,
): Float64Array {
	const n = src.length;
	const out = new Float64Array(n);
	if (n === 0) return out;
	const nanSentinel = options?.nanSentinel ?? PROFILE_FILTER_NAN_SENTINEL;
	const sentinelCutoff = options?.sentinelCutoff ?? PROFILE_FILTER_SENTINEL_CUTOFF;
	const oddSize = Math.max(3, Math.floor(windowSize) | 1);
	const half = Math.floor(oddSize / 2);
	const buf = new Array<number>(oddSize);

	for (let i = 0; i < n; i++) {
		for (let k = -half; k <= half; k++) {
			const idx = clampIndex(i + k, 0, n - 1);
			const v = src[idx] ?? Number.NaN;
			buf[k + half] = Number.isFinite(v) ? v : nanSentinel;
		}
		buf.sort((a, b) => a - b);
		const med = buf[half] ?? nanSentinel;
		out[i] = med < sentinelCutoff ? Number.NaN : med;
	}
	return out;
}

/**
 * Validity-masked normalized 1D Gaussian smoothing (`den >= 1e-6`), leaving NaN rows untouched
 * and passing the input through unchanged when `validCount <= minValidRows` (default `5`).
 */
export function normalizedGaussianFilter1D(
	src: Float64Array,
	sigma: number,
	minValidRows = PROFILE_FILTER_MIN_VALID_ROWS_FOR_GAUSS,
): Float64Array {
	const n = src.length;
	const out = new Float64Array(n);
	out.fill(Number.NaN);

	let validCount = 0;
	for (let i = 0; i < n; i++) {
		if (Number.isFinite(src[i] ?? Number.NaN)) validCount += 1;
	}
	if (validCount <= minValidRows) {
		out.set(src);
		return out;
	}

	const kernel = buildGaussianKernel1D(sigma);
	const radius = (kernel.length - 1) >> 1;

	for (let i = 0; i < n; i++) {
		const center = src[i] ?? Number.NaN;
		if (!Number.isFinite(center)) continue;
		let num = 0;
		let den = 0;
		for (let k = -radius; k <= radius; k++) {
			const idx = clampIndex(i + k, 0, n - 1);
			const val = src[idx] ?? Number.NaN;
			if (!Number.isFinite(val)) continue;
			const w = kernel[k + radius] ?? 0;
			num += w * val;
			den += w;
		}
		out[i] = num / Math.max(den, 1e-6);
	}
	return out;
}
