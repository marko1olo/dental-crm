/**
 * cbctHistogramLevels.ts — Gaussian-smoothed CBCT intensity histogram & auto camera W/L ("Как в аппарате").
 *
 * Parity with Oraxis CT `levels.pyd` without duplicating `@dental/shared/radiology`'s
 * `calibrateCbctVolumeHistogram`:
 * - Builds a fast stride-sampled, Gaussian-smoothed histogram directly from `volume.data` (zero-GC, 4GB RAM safe).
 * - Detects uncalibrated unsigned greyscale scales (e.g. Carestream / Vatech `[0..4095]` lacking RescaleIntercept=-1024).
 * - Computes `airPeakHu`, `softTissuePeakHu`, `boneThresholdHu`, `enamelThresholdHu`, and
 *   `computeAutoCameraWindowLevel(volume)` for both calibrated HU and uncalibrated raw CBCT volumes.
 * - Exports Otsu thresholding, Gaussian-smoothed histogram mode, and adaptive tissue levels.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Oraxis developers).
 * Source: Oraxis CT 0.4.9 (license SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 * Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 */

import {
	calibrateCbctVolumeHistogram,
	type CbctHuCalibrationResult,
} from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";

export interface CbctHistogramLevelsResult {
	readonly minValue: number;
	readonly maxValue: number;
	readonly isUncalibratedGreyscale: boolean;
	readonly airPeakHu: number;
	readonly softTissuePeakHu: number;
	readonly boneThresholdHu: number;
	readonly enamelThresholdHu: number;
	readonly p02: number;
	readonly p50: number;
	readonly p98: number;
	readonly recommendedWindowWidth: number;
	readonly recommendedWindowLevel: number;
	readonly sampleCount: number;
	readonly calibration: CbctHuCalibrationResult;
}

const GAUSSIAN_5 = [0.06136, 0.24477, 0.38774, 0.24477, 0.06136] as const;

function smoothHistogramGaussian(bins: Int32Array): Float64Array {
	const n = bins.length;
	const out = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		let sum = 0;
		let wSum = 0;
		for (let k = -2; k <= 2; k++) {
			const idx = i + k;
			if (idx >= 0 && idx < n) {
				const w = GAUSSIAN_5[k + 2] ?? 0;
				sum += (bins[idx] ?? 0) * w;
				wSum += w;
			}
		}
		out[i] = wSum > 0 ? sum / wSum : (bins[i] ?? 0);
	}
	return out;
}

function findStrongestPeak(
	hist: Float64Array,
	binStart: number,
	binEnd: number,
): { index: number; value: number } {
	const lo = Math.max(0, Math.min(hist.length - 1, binStart));
	const hi = Math.max(lo, Math.min(hist.length - 1, binEnd));
	let bestIdx = lo;
	let bestVal = -1;
	for (let i = lo; i <= hi; i++) {
		const v = hist[i] ?? 0;
		if (v > bestVal) {
			bestVal = v;
			bestIdx = i;
		}
	}
	return { index: bestIdx, value: bestVal };
}

/**
 * Analyzes voxel intensity distribution using a Gaussian-smoothed histogram.
 * Safe for both calibrated HU (`[-1024..+3071]`) and raw uncalibrated unsigned scales (`[0..4095]`, `[0..65535]`).
 */
export function computeAutoCameraWindowLevel(
	volume: Pick<CbctVoxelVolume, "data" | "isDisposed"> | null | undefined,
): CbctHistogramLevelsResult | null {
	if (!volume?.data || volume.isDisposed || volume.data.length === 0) {
		return null;
	}

	const data = volume.data;
	const targetSamples = 24000;
	const stride = Math.max(1, Math.floor(data.length / targetSamples));
	const sampleCap = Math.ceil(data.length / stride);
	const samples = new Float32Array(sampleCap);

	let sampleCount = 0;
	let minValue = Number.POSITIVE_INFINITY;
	let maxValue = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < data.length && sampleCount < sampleCap; i += stride) {
		const v = data[i];
		if (v === undefined || !Number.isFinite(v)) continue;
		samples[sampleCount++] = v;
		if (v < minValue) minValue = v;
		if (v > maxValue) maxValue = v;
	}

	if (sampleCount < 8 || !Number.isFinite(minValue) || !Number.isFinite(maxValue)) {
		return null;
	}

	const span = maxValue - minValue;
	if (!(span > 0) || !Number.isFinite(span)) {
		return null;
	}

	const activeSamples = samples.subarray(0, sampleCount);
	const isUncalibratedGreyscale = minValue >= 0 && maxValue > 500;
	const calibration = calibrateCbctVolumeHistogram(activeSamples);
	if (
		!Number.isFinite(calibration.airPeakHu) ||
		!Number.isFinite(calibration.softTissuePeakHu) ||
		!Number.isFinite(calibration.corticalBoneThresholdHu) ||
		!Number.isFinite(calibration.enamelThresholdHu)
	) {
		return null;
	}

	const range = span;
	const binCount = 256;
	const bins = new Int32Array(binCount);
	for (let i = 0; i < sampleCount; i++) {
		const v = activeSamples[i] ?? minValue;
		const norm = (v - minValue) / range;
		const idx = Math.max(0, Math.min(binCount - 1, Math.floor(norm * (binCount - 1))));
		bins[idx] = (bins[idx] ?? 0) + 1;
	}
	const smooth = smoothHistogramGaussian(bins);

	// Percentile lookup directly from raw histogram bins (O(256), zero full sort)
	const percentileValue = (q: number): number => {
		const target = sampleCount * q;
		let acc = 0;
		for (let i = 0; i < binCount; i++) {
			acc += bins[i] ?? 0;
			if (acc >= target) {
				return minValue + (i / (binCount - 1)) * range;
			}
		}
		return maxValue;
	};

	const p02 = percentileValue(0.02);
	const p50 = percentileValue(0.5);
	const p98 = percentileValue(0.98);

	const binToVal = (idx: number): number => minValue + (idx / (binCount - 1)) * range;
	const valToBin = (v: number): number =>
		Math.max(0, Math.min(binCount - 1, Math.round(((v - minValue) / range) * (binCount - 1))));

	let airPeakHu: number;
	let softTissuePeakHu: number;
	let boneThresholdHu: number;
	let enamelThresholdHu: number;

	if (isUncalibratedGreyscale) {
		// Uncalibrated unsigned CT (e.g. [0..4095]): find lowest dominant peak (air), then soft tissue peak above air
		const airPeak = findStrongestPeak(smooth, 0, Math.floor(binCount * 0.35));
		airPeakHu = Math.round(binToVal(airPeak.index));

		const softStart = Math.min(binCount - 1, airPeak.index + Math.max(8, Math.floor(binCount * 0.08)));
		const softEnd = Math.min(binCount - 1, Math.floor(binCount * 0.65));
		const softPeak = findStrongestPeak(smooth, softStart, softEnd);
		softTissuePeakHu = Math.round(
			softPeak.value > sampleCount * 0.004
				? binToVal(softPeak.index)
				: airPeakHu + range * 0.28,
		);

		const tissueSpan = Math.max(200, Math.min(p98, maxValue) - softTissuePeakHu);
		boneThresholdHu = Math.round(softTissuePeakHu + tissueSpan * 0.26);
		enamelThresholdHu = Math.round(softTissuePeakHu + tissueSpan * 0.68);
	} else {
		// Calibrated HU scale: anchor on Gaussian peaks around [-1100..-650] air & [-150..+220] soft tissue
		const airPeak = findStrongestPeak(smooth, valToBin(-1150), valToBin(-550));
		airPeakHu = Math.round(
			airPeak.value > sampleCount * 0.005 ? binToVal(airPeak.index) : calibration.airPeakHu,
		);

		const softPeak = findStrongestPeak(smooth, valToBin(-150), valToBin(220));
		softTissuePeakHu = Math.round(
			softPeak.value > sampleCount * 0.005 ? binToVal(softPeak.index) : calibration.softTissuePeakHu,
		);

		boneThresholdHu = calibration.corticalBoneThresholdHu;
		enamelThresholdHu = calibration.enamelThresholdHu;
	}

	// Auto camera W/L spans from just above air floor to enamel/p98 ceiling (excluding extreme metal spikes)
	const lowBound = Math.max(minValue, Math.min(p02, airPeakHu + (isUncalibratedGreyscale ? range * 0.05 : 220)));
	const highCandidate = isUncalibratedGreyscale
		? Math.min(p98, enamelThresholdHu + (p98 - softTissuePeakHu) * 0.35)
		: Math.min(3150, Math.max(p98, enamelThresholdHu + 350));
	const highBound = Math.max(lowBound + 400, highCandidate);

	const recommendedWindowWidth = Math.round(Math.max(400, Math.min(6000, highBound - lowBound)));
	const recommendedWindowLevel = Math.round((lowBound + highBound) * 0.5);
	if (
		!Number.isFinite(recommendedWindowWidth) ||
		!Number.isFinite(recommendedWindowLevel) ||
		!Number.isFinite(airPeakHu) ||
		!Number.isFinite(softTissuePeakHu) ||
		!Number.isFinite(boneThresholdHu) ||
		!Number.isFinite(enamelThresholdHu) ||
		!Number.isFinite(p02) ||
		!Number.isFinite(p50) ||
		!Number.isFinite(p98)
	) {
		return null;
	}

	return {
		minValue: Math.round(minValue),
		maxValue: Math.round(maxValue),
		isUncalibratedGreyscale,
		airPeakHu,
		softTissuePeakHu,
		boneThresholdHu,
		enamelThresholdHu,
		p02: Math.round(p02),
		p50: Math.round(p50),
		p98: Math.round(p98),
		recommendedWindowWidth,
		recommendedWindowLevel,
		sampleCount,
		calibration,
	};
}

// ---------------------------------------------------------------------------
// Adaptive tissue thresholds ported from Oraxis CT 0.4.9 core/levels.pyd
// SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk
// License SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
// ---------------------------------------------------------------------------

const ADAPTIVE_TARGET_MAX_SAMPLES = 6_000_000;
const OTSU_DENOMINATOR_EPS = 1e-9;
const MODE_GAUSSIAN_SIGMA = 2;
const MODE_MIN_SAMPLE_COUNT = 100;
const TEETH_MIN_SAMPLE_COUNT = 100;
const PERCENT_DIVISOR = 100;

export interface AdaptiveTissuePercentiles {
	readonly p05: number;
	readonly p1: number;
	readonly p50: number;
	readonly p99: number;
	readonly p995: number;
	readonly p999: number;
	readonly p9999: number;
}

export interface AdaptiveTissueLevelsOptions {
	readonly dimensions?: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	} | undefined;
	readonly maxSamples?: number | undefined;
}

export interface AdaptiveTissueLevelsResult {
	readonly min: number;
	readonly max: number;
	readonly sampleCount: number;
	readonly airSoft: number;
	readonly air: number;
	readonly soft: number;
	readonly bone: number;
	readonly teeth: number;
	readonly metal: number;
	readonly percentiles: AdaptiveTissuePercentiles;
}

function buildGaussianKernel1D(sigma: number): Float64Array {
	const radius = Math.max(1, Math.ceil(4 * sigma));
	const size = radius * 2 + 1;
	const kernel = new Float64Array(size);
	const invTwoSigmaSq = 1 / (2 * sigma * sigma);
	for (let k = -radius; k <= radius; k++) {
		kernel[k + radius] = Math.exp(-(k * k) * invTwoSigmaSq);
	}
	return kernel;
}

const MODE_GAUSSIAN_KERNEL = buildGaussianKernel1D(MODE_GAUSSIAN_SIGMA);

function smoothHistogramGaussianSigma(bins: Float64Array, kernel: Float64Array): Float64Array {
	const n = bins.length;
	const radius = (kernel.length - 1) >> 1;
	const out = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		let sum = 0;
		let wSum = 0;
		for (let k = -radius; k <= radius; k++) {
			const idx = i + k;
			if (idx >= 0 && idx < n) {
				const w = kernel[k + radius] ?? 0;
				sum += (bins[idx] ?? 0) * w;
				wSum += w;
			}
		}
		out[i] = wSum > 0 ? sum / wSum : (bins[i] ?? 0);
	}
	return out;
}

/**
 * Computes classic Otsu threshold on a 1D histogram with `1e-9` division guard.
 * Returns `0` for empty/non-finite input and `min` for constant input.
 */
export function computeHistogramOtsuThreshold(
	samples: ArrayLike<number>,
	bins = 256,
): number {
	const len = samples.length;
	let finiteCount = 0;
	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;

	for (let i = 0; i < len; i++) {
		const v = samples[i];
		if (v === undefined || !Number.isFinite(v)) continue;
		finiteCount += 1;
		if (v < minVal) minVal = v;
		if (v > maxVal) maxVal = v;
	}

	if (finiteCount === 0 || !Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
		return 0;
	}
	if (minVal >= maxVal) {
		return minVal;
	}

	const binCount = Math.max(2, Math.floor(Number.isFinite(bins) ? bins : 256));
	const span = maxVal - minVal;
	const binWidth = span / binCount;
	const hist = new Float64Array(binCount);

	for (let i = 0; i < len; i++) {
		const v = samples[i];
		if (v === undefined || !Number.isFinite(v)) continue;
		const idx = Math.max(0, Math.min(binCount - 1, Math.floor(((v - minVal) / span) * binCount)));
		hist[idx] = (hist[idx] ?? 0) + 1;
	}

	let totalW = 0;
	let totalM = 0;
	for (let i = 0; i < binCount; i++) {
		const count = hist[i] ?? 0;
		const center = minVal + (i + 0.5) * binWidth;
		totalW += count;
		totalM += count * center;
	}

	let cumW = 0;
	let cumM = 0;
	let bestScore = -1;
	let firstBestIdx = 0;
	let lastBestIdx = 0;
	for (let i = 0; i < binCount; i++) {
		const count = hist[i] ?? 0;
		const center = minVal + (i + 0.5) * binWidth;
		cumW += count;
		cumM += count * center;
		const numerator = totalW * cumM - totalM * cumW;
		const score = (numerator * numerator) / (cumW * (totalW - cumW) + OTSU_DENOMINATOR_EPS);
		const tieTol = 1e-12 * Math.max(1, bestScore);
		if (score > bestScore + tieTol) {
			bestScore = score;
			firstBestIdx = i;
			lastBestIdx = i;
		} else if (Math.abs(score - bestScore) <= tieTol) {
			lastBestIdx = i;
		}
	}

	const bestMidIdx = (firstBestIdx + lastBestIdx) * 0.5;
	return minVal + (bestMidIdx + 0.5) * binWidth;
}

/**
 * Computes the mode of values within `[lo, hi]` using a Gaussian-smoothed histogram (`sigma = 2`).
 * Falls back to `(lo + hi) / 2` when fewer than 100 samples fall inside `[lo, hi]`.
 */
export function computeSmoothedHistogramMode(
	samples: ArrayLike<number>,
	lo: number,
	hi: number,
	bins = 200,
): number {
	if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
		return 0;
	}
	if (lo >= hi) {
		return lo;
	}

	const len = samples.length;
	let count = 0;
	let yMin = Number.POSITIVE_INFINITY;
	let yMax = Number.NEGATIVE_INFINITY;

	for (let i = 0; i < len; i++) {
		const v = samples[i];
		if (v === undefined || !Number.isFinite(v) || v < lo || v > hi) continue;
		count += 1;
		if (v < yMin) yMin = v;
		if (v > yMax) yMax = v;
	}

	if (count < MODE_MIN_SAMPLE_COUNT) {
		return (lo + hi) * 0.5;
	}
	if (yMin >= yMax) {
		return yMin;
	}

	const binCount = Math.max(2, Math.floor(Number.isFinite(bins) ? bins : 200));
	const span = yMax - yMin;
	const binWidth = span / binCount;
	const hist = new Float64Array(binCount);

	for (let i = 0; i < len; i++) {
		const v = samples[i];
		if (v === undefined || !Number.isFinite(v) || v < lo || v > hi) continue;
		const idx = Math.max(0, Math.min(binCount - 1, Math.floor(((v - yMin) / span) * binCount)));
		hist[idx] = (hist[idx] ?? 0) + 1;
	}

	const smoothed = smoothHistogramGaussianSigma(hist, MODE_GAUSSIAN_KERNEL);
	let bestIdx = 0;
	let bestVal = -1;
	for (let i = 0; i < binCount; i++) {
		const val = smoothed[i] ?? 0;
		if (val > bestVal) {
			bestVal = val;
			bestIdx = i;
		}
	}

	return yMin + (bestIdx + 0.5) * binWidth;
}

function interpolateSortedPercentile(sorted: Float32Array, qPercent: number): number {
	const n = sorted.length;
	if (n === 0) return 0;
	if (n === 1) return sorted[0] ?? 0;
	const clamped = Math.max(0, Math.min(PERCENT_DIVISOR, qPercent));
	const pos = ((n - 1) * clamped) / PERCENT_DIVISOR;
	const lo = Math.floor(pos);
	const hi = Math.ceil(pos);
	const frac = pos - lo;
	const vLo = sorted[lo] ?? 0;
	const vHi = sorted[hi] ?? vLo;
	return vLo + (vHi - vLo) * frac;
}

function computePercentileFromInt16Histogram(
	counts: Int32Array,
	totalCount: number,
	qPercent: number,
): number {
	if (totalCount <= 0) return 0;
	const clamped = Math.max(0, Math.min(PERCENT_DIVISOR, qPercent));
	const pos = ((totalCount - 1) * clamped) / PERCENT_DIVISOR;
	const loRank = Math.floor(pos);
	const hiRank = Math.ceil(pos);
	const frac = pos - loRank;

	let acc = 0;
	let loVal = 0;
	let hiVal = 0;
	let foundLo = false;
	for (let idx = 0; idx < 65536; idx++) {
		const c = counts[idx] ?? 0;
		if (c === 0) continue;
		const nextAcc = acc + c;
		if (!foundLo && nextAcc > loRank) {
			loVal = idx - 32768;
			foundLo = true;
		}
		if (nextAcc > hiRank) {
			hiVal = idx - 32768;
			break;
		}
		acc = nextAcc;
	}
	return loVal + (hiVal - loVal) * frac;
}

function computeSinglePercentile(samples: Float32Array, qPercent: number): number {
	if (samples.length === 0) return 0;
	const copy = new Float32Array(samples);
	copy.sort();
	return interpolateSortedPercentile(copy, qPercent);
}

function filterBelow(samples: Float32Array, threshold: number): Float32Array {
	let count = 0;
	for (let i = 0; i < samples.length; i++) {
		const v = samples[i];
		if (v !== undefined && v < threshold) count += 1;
	}
	const out = new Float32Array(count);
	let j = 0;
	for (let i = 0; i < samples.length; i++) {
		const v = samples[i];
		if (v !== undefined && v < threshold) {
			out[j++] = v;
		}
	}
	return out;
}

function filterAbove(samples: Float32Array, threshold: number): Float32Array {
	let count = 0;
	for (let i = 0; i < samples.length; i++) {
		const v = samples[i];
		if (v !== undefined && v > threshold) count += 1;
	}
	const out = new Float32Array(count);
	let j = 0;
	for (let i = 0; i < samples.length; i++) {
		const v = samples[i];
		if (v !== undefined && v > threshold) {
			out[j++] = v;
		}
	}
	return out;
}

function buildConstantTissueLevels(value: number, sampleCount: number): AdaptiveTissueLevelsResult {
	return {
		min: value,
		max: value,
		sampleCount,
		airSoft: value,
		air: value,
		soft: value,
		bone: value,
		teeth: value,
		metal: value,
		percentiles: {
			p05: value,
			p1: value,
			p50: value,
			p99: value,
			p995: value,
			p999: value,
			p9999: value,
		},
	};
}

/**
 * Computes adaptive CBCT tissue density thresholds (air, airSoft, soft, bone, teeth, metal)
 * and reference percentiles using stride subsampling up to ~6M voxels (zero full-volume copy).
 */
export function computeAdaptiveTissueLevels(
	volumeData: ArrayLike<number> | null | undefined,
	options?: AdaptiveTissueLevelsOptions | undefined,
): AdaptiveTissueLevelsResult {
	if (!volumeData || volumeData.length === 0) {
		return buildConstantTissueLevels(0, 0);
	}

	const len = volumeData.length;
	const targetMaxSamples =
		options?.maxSamples !== undefined && Number.isFinite(options.maxSamples) && options.maxSamples > 0
			? Math.max(1, Math.floor(options.maxSamples))
			: ADAPTIVE_TARGET_MAX_SAMPLES;
	const k = Math.max(1, Math.floor(Math.cbrt(len / targetMaxSamples)));

	const dims = options?.dimensions;
	const use3DStride =
		dims !== undefined &&
		Number.isInteger(dims.width) &&
		Number.isInteger(dims.height) &&
		Number.isInteger(dims.depth) &&
		dims.width > 0 &&
		dims.height > 0 &&
		dims.depth > 0 &&
		dims.width * dims.height * dims.depth <= len;

	let sampleCap: number;
	if (use3DStride && dims) {
		sampleCap = Math.ceil(dims.width / k) * Math.ceil(dims.height / k) * Math.ceil(dims.depth / k);
	} else {
		const step = k * k * k;
		sampleCap = Math.ceil(len / step);
	}

	const buffer = new Float32Array(sampleCap);
	const isInt16 = volumeData instanceof Int16Array;
	const int16Counts = isInt16 ? new Int32Array(65536) : null;

	let sampleCount = 0;
	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;

	const pushSample = (v: number | undefined): void => {
		if (v === undefined || !Number.isFinite(v) || sampleCount >= sampleCap) return;
		buffer[sampleCount++] = v;
		if (v < minVal) minVal = v;
		if (v > maxVal) maxVal = v;
		if (int16Counts !== null) {
			const bucket = Math.max(0, Math.min(65535, Math.round(v) + 32768));
			int16Counts[bucket] = (int16Counts[bucket] ?? 0) + 1;
		}
	};

	if (use3DStride && dims) {
		const sliceStride = dims.width * dims.height;
		for (let z = 0; z < dims.depth; z += k) {
			const zOffset = z * sliceStride;
			for (let y = 0; y < dims.height; y += k) {
				const rowOffset = zOffset + y * dims.width;
				for (let x = 0; x < dims.width; x += k) {
					pushSample(volumeData[rowOffset + x]);
				}
			}
		}
	} else {
		const step = k * k * k;
		for (let i = 0; i < len; i += step) {
			pushSample(volumeData[i]);
		}
	}

	if (sampleCount === 0 || !Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
		return buildConstantTissueLevels(0, 0);
	}
	if (minVal >= maxVal) {
		return buildConstantTissueLevels(minVal, sampleCount);
	}

	const samples = buffer.subarray(0, sampleCount);
	let p05: number;
	let p1: number;
	let p50: number;
	let p97: number;
	let p99: number;
	let p995: number;
	let p999: number;
	let p9999: number;

	if (int16Counts !== null) {
		p05 = computePercentileFromInt16Histogram(int16Counts, sampleCount, 0.5);
		p1 = computePercentileFromInt16Histogram(int16Counts, sampleCount, 1);
		p50 = computePercentileFromInt16Histogram(int16Counts, sampleCount, 50);
		p97 = computePercentileFromInt16Histogram(int16Counts, sampleCount, 97);
		p99 = computePercentileFromInt16Histogram(int16Counts, sampleCount, 99);
		p995 = computePercentileFromInt16Histogram(int16Counts, sampleCount, 99.5);
		p999 = computePercentileFromInt16Histogram(int16Counts, sampleCount, 99.9);
		p9999 = computePercentileFromInt16Histogram(int16Counts, sampleCount, 99.99);
	} else {
		const sorted = new Float32Array(samples);
		sorted.sort();
		p05 = interpolateSortedPercentile(sorted, 0.5);
		p1 = interpolateSortedPercentile(sorted, 1);
		p50 = interpolateSortedPercentile(sorted, 50);
		p97 = interpolateSortedPercentile(sorted, 97);
		p99 = interpolateSortedPercentile(sorted, 99);
		p995 = interpolateSortedPercentile(sorted, 99.5);
		p999 = interpolateSortedPercentile(sorted, 99.9);
		p9999 = interpolateSortedPercentile(sorted, 99.99);
	}

	// 1. Air / soft-tissue boundary via Otsu below p97
	const belowP97 = filterBelow(samples, p97);
	const airSoft = belowP97.length > 0 ? computeHistogramOtsuThreshold(belowP97, 256) : minVal;

	// 2. Air mode between vmin and airSoft
	const air = computeSmoothedHistogramMode(samples, minVal, airSoft, 200);

	// 3. Reject air for soft/bone estimation
	const hiSoft = filterAbove(samples, airSoft + 0.05 * (p999 - airSoft));

	let soft: number;
	let bone: number;
	if (hiSoft.length === 0) {
		soft = airSoft + 0.25 * (p999 - airSoft);
		bone = soft + 0.35 * (p999 - soft);
	} else {
		// 4. Soft-tissue mode between airSoft and p60(hiSoft)
		const p60HiSoft = computeSinglePercentile(hiSoft, 60);
		soft = computeSmoothedHistogramMode(hiSoft, airSoft, p60HiSoft, 200);

		// 5. Bone threshold via Otsu below p99.5(hiSoft) with fallback
		const p995HiSoft = computeSinglePercentile(hiSoft, 99.5);
		const boneCandidates = filterBelow(hiSoft, p995HiSoft);
		bone =
			boneCandidates.length > 0
				? computeHistogramOtsuThreshold(boneCandidates, 256)
				: soft + 0.35 * (p999 - soft);
		if (bone <= soft) {
			bone = soft + 0.35 * (p999 - soft);
		}
	}

	// 6. Teeth / enamel threshold above bone
	const hiTeeth = filterAbove(samples, bone);
	const teeth =
		hiTeeth.length > TEETH_MIN_SAMPLE_COUNT
			? computeSinglePercentile(hiTeeth, 92)
			: bone + 0.5 * (p999 - bone);

	// 7. Metal artifact threshold
	const metal = Math.max(teeth + 0.6 * (teeth - bone), p9999);

	return {
		min: minVal,
		max: maxVal,
		sampleCount,
		airSoft,
		air,
		soft,
		bone,
		teeth,
		metal,
		percentiles: {
			p05,
			p1,
			p50,
			p99,
			p995,
			p999,
			p9999,
		},
	};
}

export const DEFAULT_UI_ADAPTIVE_LEVELS_MAX_SAMPLES = 65_536;
const CACHE_FULL_SCAN_MAX_LEN = 4_096;
const CACHE_PROBE_COUNT = 64;

const HASH_F64_SCRATCH = new Float64Array(1);
const HASH_U32_SCRATCH = new Uint32Array(HASH_F64_SCRATCH.buffer);

interface CachedAdaptiveLevelsEntry {
	readonly length: number;
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly maxSamples: number;
	readonly h1: number;
	readonly h2: number;
	readonly levels: AdaptiveTissueLevelsResult;
}

const adaptiveLevelsByVolumeData = new WeakMap<object, CachedAdaptiveLevelsEntry>();

function hashMixPair(
	h1In: number,
	h2In: number,
	a: number,
	b: number,
): readonly [number, number] {
	let h1 = Math.imul(h1In ^ a, 0x01000193);
	h1 = Math.imul(h1 ^ b, 0x01000193);
	let h2 = Math.imul(h2In ^ b, 0x85ebca6b);
	h2 = Math.imul(h2 ^ a, 0xc2b2ae35);
	return [h1 >>> 0, h2 >>> 0];
}

function hashMixValue(
	h1: number,
	h2: number,
	raw: number,
): readonly [number, number] {
	if (Number.isNaN(raw)) {
		return hashMixPair(h1, h2, 0x7ff80000, 0x00000000);
	}
	if (!Number.isFinite(raw)) {
		return hashMixPair(h1, h2, raw > 0 ? 0x7ff00000 : 0xfff00000, 0x00000001);
	}
	HASH_F64_SCRATCH[0] = raw === 0 ? 0 : raw;
	return hashMixPair(h1, h2, HASH_U32_SCRATCH[0] ?? 0, HASH_U32_SCRATCH[1] ?? 0);
}

function computeVolumeDataFingerprint(
	data: ArrayLike<number>,
	width: number,
	height: number,
	depth: number,
	maxSamples: number,
): readonly [number, number] {
	const len = data.length;
	let [h1, h2] = hashMixPair(0x811c9dc5, 0x9e3779b9, len, maxSamples);
	[h1, h2] = hashMixPair(h1, h2, width, height);
	[h1, h2] = hashMixPair(h1, h2, depth, len);

	if (len <= CACHE_FULL_SCAN_MAX_LEN) {
		for (let i = 0; i < len; i++) {
			[h1, h2] = hashMixValue(h1, h2, data[i] ?? Number.NaN);
		}
		return [h1, h2];
	}

	const maxIdx = len - 1;
	for (let p = 0; p < CACHE_PROBE_COUNT; p++) {
		const idx = Math.floor((p * maxIdx) / (CACHE_PROBE_COUNT - 1));
		[h1, h2] = hashMixValue(h1, h2, data[idx] ?? Number.NaN);
	}
	return [h1, h2];
}

export interface CachedAdaptiveTissueLevelsOptions {
	readonly maxSamples?: number | undefined;
}

/**
 * SSOT WeakMap-cached wrapper around `computeAdaptiveTissueLevels`.
 * Keyed by `volume.data` reference (auto-invalidates and GCs when replaced with a new buffer)
 * and guarded by dimensions, `maxSamples`, and a collision-resistant 64-bit IEEE-754 fingerprint
 * (exact scan for buffers <= 4096 voxels, 64 evenly-spaced probes for large CBCT volumes).
 */
export function getCachedAdaptiveTissueLevels(
	volume:
		| (Pick<CbctVoxelVolume, "data" | "isDisposed"> & {
				readonly dimensions?: CbctVoxelVolume["dimensions"] | undefined;
		  })
		| null
		| undefined,
	options?: CachedAdaptiveTissueLevelsOptions | undefined,
): AdaptiveTissueLevelsResult | null {
	if (!volume?.data || volume.isDisposed || volume.data.length === 0) {
		return null;
	}
	const data = volume.data;
	const len = data.length;
	const dims = volume.dimensions;
	const width = dims?.width ?? -1;
	const height = dims?.height ?? -1;
	const depth = dims?.depth ?? -1;
	const maxSamples =
		options?.maxSamples !== undefined && Number.isFinite(options.maxSamples) && options.maxSamples > 0
			? Math.max(1, Math.floor(options.maxSamples))
			: DEFAULT_UI_ADAPTIVE_LEVELS_MAX_SAMPLES;

	const [h1, h2] = computeVolumeDataFingerprint(data, width, height, depth, maxSamples);
	const cached = adaptiveLevelsByVolumeData.get(data);
	if (
		cached &&
		cached.length === len &&
		cached.width === width &&
		cached.height === height &&
		cached.depth === depth &&
		cached.maxSamples === maxSamples &&
		cached.h1 === h1 &&
		cached.h2 === h2
	) {
		return cached.levels;
	}

	const computed = computeAdaptiveTissueLevels(data, {
		...(dims !== undefined ? { dimensions: dims } : {}),
		maxSamples,
	});
	const frozenLevels: AdaptiveTissueLevelsResult = Object.freeze({
		...computed,
		percentiles: Object.freeze({ ...computed.percentiles }),
	});
	adaptiveLevelsByVolumeData.set(data, {
		length: len,
		width,
		height,
		depth,
		maxSamples,
		h1,
		h2,
		levels: frozenLevels,
	});
	return frozenLevels;
}
