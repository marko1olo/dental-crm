/**
 * DENTE CRM — 0-ML Intra-Volume HU Self-Calibrator (256-bin Histogram + Otsu T_opt + Metal Streak Clamp)
 * (Wave W26 / V3-F5..F6)
 *
 * Compensates for uncalibrated / shifted CBCT device scales (e.g. +350 HU offset) without any ML weights.
 */

import type { CbctVoxelVolume } from "./cbctMprMath";

export interface IntraVolumeHuCalibrationReport {
	/** Estimated global scale offset relative to canonical air (-1000 HU); e.g. +350 when air is at -650 HU */
	readonly scaleShiftHu: number;
	/** Additive correction to map raw scanner voxel value into canonical HU (approx -scaleShiftHu) */
	readonly shiftOffsetHu: number;
	/** Optimal Otsu bone/soft-tissue separation threshold in raw scanner units */
	readonly tOptRawHu: number;
	/** Optimal Otsu bone/soft-tissue separation threshold normalized to canonical HU */
	readonly tOptCanonicalHu: number;
	/** Detected air / sinus background peak in raw scanner units */
	readonly airPeakRawHu: number;
	/** Detected soft-tissue peak in raw scanner units */
	readonly softTissuePeakRawHu: number;
	/** Cortical bone threshold in canonical HU */
	readonly corticalBoneThresholdHu: number;
	/** Metal streak clamp ceiling in canonical HU (<= 3000 HU) */
	readonly metalStreakClampHu: number;
	/** Number of bins in the built histogram (256) */
	readonly histogramBins: 256;
	readonly sampleCount: number;
}

const HIST_BINS = 256 as const;
const CANONICAL_AIR_HU = -1000;
const CANONICAL_SOFT_TISSUE_HU = 40;
const DEFAULT_METAL_CLAMP_HU = 2800;

/**
 * Builds a 256-bin histogram over the central 70% ROI of the CBCT volume and computes:
 * - airPeakRawHu (background/sinus peak)
 * - softTissuePeakRawHu (soft tissue mode)
 * - scaleShiftHu (scanner drift from canonical -1000 HU air / +40 HU soft tissue)
 * - T_opt (Otsu between-class variance threshold separating soft tissue from alveolar bone)
 * - metalStreakClampHu (artifact clamp ceiling)
 */
export function calibrateIntraVolumeHu(volume: CbctVoxelVolume): IntraVolumeHuCalibrationReport {
	if (!volume?.data || volume.isDisposed || volume.data.length === 0) {
		return {
			scaleShiftHu: 0,
			shiftOffsetHu: 0,
			tOptRawHu: 320,
			tOptCanonicalHu: 320,
			airPeakRawHu: CANONICAL_AIR_HU,
			softTissuePeakRawHu: CANONICAL_SOFT_TISSUE_HU,
			corticalBoneThresholdHu: 650,
			metalStreakClampHu: DEFAULT_METAL_CLAMP_HU,
			histogramBins: HIST_BINS,
			sampleCount: 0,
		};
	}

	const { width, height, depth } = volume.dimensions;
	const data = volume.data;
	const xStart = Math.floor(width * 0.12);
	const xEnd = Math.max(xStart + 1, Math.floor(width * 0.88));
	const yStart = Math.floor(height * 0.12);
	const yEnd = Math.max(yStart + 1, Math.floor(height * 0.88));
	const zStart = Math.floor(depth * 0.1);
	const zEnd = Math.max(zStart + 1, Math.floor(depth * 0.9));

	const roiTotal = (xEnd - xStart) * (yEnd - yStart) * (zEnd - zStart);
	const stride = Math.max(1, Math.floor(Math.cbrt(roiTotal / 24_000)));

	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;
	const samples: number[] = [];
	const sliceVox = width * height;

	for (let z = zStart; z < zEnd; z += stride) {
		const zOff = z * sliceVox;
		for (let y = yStart; y < yEnd; y += stride) {
			const rowOff = zOff + y * width;
			for (let x = xStart; x < xEnd; x += stride) {
				const v = data[rowOff + x] ?? CANONICAL_AIR_HU;
				if (!Number.isFinite(v)) continue;
				const clamped = Math.max(-2048, Math.min(6000, v));
				samples.push(clamped);
				if (clamped < minVal) minVal = clamped;
				if (clamped > maxVal) maxVal = clamped;
			}
		}
	}

	if (samples.length === 0 || maxVal <= minVal) {
		const base = Number.isFinite(minVal) ? minVal : CANONICAL_AIR_HU;
		const shift = base - CANONICAL_AIR_HU;
		return {
			scaleShiftHu: Math.round(shift),
			shiftOffsetHu: Math.round(-shift),
			tOptRawHu: Math.round(320 + shift),
			tOptCanonicalHu: 320,
			airPeakRawHu: Math.round(base),
			softTissuePeakRawHu: Math.round(CANONICAL_SOFT_TISSUE_HU + shift),
			corticalBoneThresholdHu: 650,
			metalStreakClampHu: DEFAULT_METAL_CLAMP_HU,
			histogramBins: HIST_BINS,
			sampleCount: samples.length,
		};
	}

	// Build 256-bin histogram over [minVal, min(maxVal, minVal + 4200)] so metal outliers do not compress tissue bins
	const histMin = minVal;
	const histMax = Math.min(maxVal, minVal + 4200);
	const span = Math.max(1, histMax - histMin);
	const binWidth = span / HIST_BINS;
	const hist = new Uint32Array(HIST_BINS);

	for (let i = 0; i < samples.length; i++) {
		const v = samples[i];
		if (v === undefined) continue;
		const bin = Math.max(0, Math.min(HIST_BINS - 1, Math.floor(((Math.min(v, histMax) - histMin) / span) * (HIST_BINS - 1))));
		hist[bin] = (hist[bin] ?? 0) + 1;
	}

	// 1. Locate air peak in the lower 30% of the dynamic range
	const airMaxBin = Math.max(8, Math.floor(HIST_BINS * 0.3));
	let airPeakBin = 0;
	let airPeakCount = -1;
	for (let b = 0; b < airMaxBin; b++) {
		const c = hist[b] ?? 0;
		if (c > airPeakCount) {
			airPeakCount = c;
			airPeakBin = b;
		}
	}
	const airPeakRawHu = histMin + (airPeakBin + 0.5) * binWidth;
	const scaleShiftHu = airPeakRawHu - CANONICAL_AIR_HU;
	const shiftOffsetHu = -scaleShiftHu;

	// 2. Locate soft-tissue peak in canonical [-250..+250] HU band
	const softMinBin = Math.max(0, Math.min(HIST_BINS - 1, Math.floor(((CANONICAL_SOFT_TISSUE_HU - 290 + scaleShiftHu - histMin) / span) * (HIST_BINS - 1))));
	const softMaxBin = Math.max(softMinBin + 1, Math.min(HIST_BINS - 1, Math.floor(((CANONICAL_SOFT_TISSUE_HU + 210 + scaleShiftHu - histMin) / span) * (HIST_BINS - 1))));
	let softPeakBin = Math.floor((softMinBin + softMaxBin) / 2);
	let softPeakCount = -1;
	for (let b = softMinBin; b <= softMaxBin; b++) {
		const c = hist[b] ?? 0;
		if (c > softPeakCount) {
			softPeakCount = c;
			softPeakBin = b;
		}
	}
	const softTissuePeakRawHu = softPeakCount > 0 ? histMin + (softPeakBin + 0.5) * binWidth : CANONICAL_SOFT_TISSUE_HU + scaleShiftHu;

	// 3. Otsu between-class variance over non-air voxels [softMinBin .. boneCapBin] to derive T_opt
	const boneCapCanonicalHu = 1900;
	const boneCapBin = Math.max(
		softMaxBin + 2,
		Math.min(HIST_BINS - 1, Math.floor(((boneCapCanonicalHu + scaleShiftHu - histMin) / span) * (HIST_BINS - 1))),
	);
	let fgTotal = 0;
	let fgSum = 0;
	for (let b = softMinBin; b <= boneCapBin; b++) {
		const c = hist[b] ?? 0;
		fgTotal += c;
		fgSum += b * c;
	}

	let bestOtsuBin = Math.min(
		boneCapBin,
		Math.max(softMinBin + 1, Math.floor(((320 + scaleShiftHu - histMin) / span) * (HIST_BINS - 1))),
	);
	if (fgTotal > 20) {
		let wB = 0;
		let sumB = 0;
		let maxBetweenVar = -1;
		for (let b = softMinBin; b < boneCapBin; b++) {
			const c = hist[b] ?? 0;
			wB += c;
			if (wB === 0) continue;
			const wF = fgTotal - wB;
			if (wF === 0) break;
			sumB += b * c;
			const meanB = sumB / wB;
			const meanF = (fgSum - sumB) / wF;
			const diff = meanB - meanF;
			const betweenVar = wB * wF * diff * diff;
			if (betweenVar > maxBetweenVar) {
				maxBetweenVar = betweenVar;
				bestOtsuBin = b;
			}
		}
	}

	const rawOtsuHu = histMin + (bestOtsuBin + 0.5) * binWidth;
	const canonicalOtsu = Math.max(180, Math.min(720, rawOtsuHu + shiftOffsetHu));
	const tOptRawHu = Math.round(canonicalOtsu + scaleShiftHu);
	const tOptCanonicalHu = Math.round(canonicalOtsu);
	const corticalBoneThresholdHu = Math.round(Math.max(520, Math.min(900, canonicalOtsu + 260)));

	return {
		scaleShiftHu: Math.round(scaleShiftHu),
		shiftOffsetHu: Math.round(shiftOffsetHu),
		tOptRawHu,
		tOptCanonicalHu,
		airPeakRawHu: Math.round(airPeakRawHu),
		softTissuePeakRawHu: Math.round(softTissuePeakRawHu),
		corticalBoneThresholdHu,
		metalStreakClampHu: DEFAULT_METAL_CLAMP_HU,
		histogramBins: HIST_BINS,
		sampleCount: samples.length,
	};
}

/**
 * Clamps metallic streak voxels above `metalStreakClampHu` in canonical HU space.
 */
export function clampMetalStreakHu(rawHu: number, report: IntraVolumeHuCalibrationReport): number {
	const canonical = rawHu + report.shiftOffsetHu;
	return Math.min(canonical, report.metalStreakClampHu);
}
