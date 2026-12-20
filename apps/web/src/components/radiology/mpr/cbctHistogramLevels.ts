/**
 * cbctHistogramLevels.ts — Gaussian-smoothed CBCT intensity histogram & auto camera W/L ("Как в аппарате").
 *
 * Parity with Oraxis CT `levels.pyd` without duplicating `@dental/shared/radiology`'s
 * `calibrateCbctVolumeHistogram`:
 * - Builds a fast stride-sampled, Gaussian-smoothed histogram directly from `volume.data` (zero-GC, 4GB RAM safe).
 * - Detects uncalibrated unsigned greyscale scales (e.g. Carestream / Vatech `[0..4095]` lacking RescaleIntercept=-1024).
 * - Computes `airPeakHu`, `softTissuePeakHu`, `boneThresholdHu`, `enamelThresholdHu`, and
 *   `computeAutoCameraWindowLevel(volume)` for both calibrated HU and uncalibrated raw CBCT volumes.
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

	const activeSamples = samples.subarray(0, sampleCount);
	const isUncalibratedGreyscale = minValue >= 0 && maxValue > 500;
	const calibration = calibrateCbctVolumeHistogram(activeSamples);

	const range = Math.max(1, maxValue - minValue);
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
