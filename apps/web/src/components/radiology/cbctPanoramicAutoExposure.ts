/**
 * DENTE CRM — Adaptive Percentile Auto-Exposure & Perceptual Local Microcontrast
 * for CBCT Panoramic (OPG) Reconstruction (`ray_sum`, `film_opg`, `slice`).
 *
 * Design principles:
 * - Zero per-device hardcoding: works on Carestream, Vatech (metal spikes up to +21k HU),
 *   narrow-FOV CBCT, and uncalibrated unsigned volumes (`[0..4095]`).
 * - Reuses SSOT `computePercentileWindowLevel` from `cbctSessionSidecar.ts`.
 * - Separable O(N) 15x15 sliding-window local contrast mirrors `trgPostProcess.ts`:
 *   external vacuum stays strictly #000, sinus air toe stays clean, crowns/metal never clip or halo.
 * - Reusable scratch buffers (< 2 ms per frame, zero Int16Array volume copies).
 */

import { resolvePanoramicSoftVacHU } from "./cbctLutMath";
import { computePercentileWindowLevel } from "./mpr/session/cbctSessionSidecar";
import { type CbctVoxelVolume, sampleVoxelTrilinearHU } from "./cbctMprMath";

export type PanoramicAutoExposureMode = "ray_sum" | "film_opg" | "slice";

export interface PanoramicAutoExposureResult {
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly gamma: number;
	readonly airCutoffHU: number;
	readonly softVacHU: number;
	readonly localContrastAmount: number;
	readonly p02: number;
	readonly p05: number;
	readonly p50: number;
	readonly p95: number;
	readonly p98: number;
	readonly p995: number;
	readonly isUncalibratedGreyscale: boolean;
	readonly nonAirCount: number;
}

export interface PanoramicAutoExposureOptions {
	readonly mode: PanoramicAutoExposureMode;
	readonly baseAirCutoffHU?: number | undefined;
	readonly localContrastOverride?: number | undefined;
	readonly gammaOverride?: number | undefined;
}

export interface PanoramicLocalContrastOptions {
	readonly radius?: number | undefined;
	readonly maxDeltaLuma?: number | undefined;
	readonly sinusProtectLow?: number | undefined;
	readonly sinusProtectHigh?: number | undefined;
	readonly metalFadeStart?: number | undefined;
	readonly metalFadeEnd?: number | undefined;
	readonly ceiling?: number | undefined;
}

const HIST_BINS = 512;
const QUANTILE_ARRAY_LEN = 256;
const MAX_LOCAL_SCRATCH_PIXELS = 1280 * 720;
const CALIBRATED_METAL_CAP_HU = 2250;

let histScratch = new Int32Array(HIST_BINS);
let quantileScratch = new Float32Array(QUANTILE_ARRAY_LEN);
let localTmpScratch: Float32Array | null = null;
let localLumaScratch: Float32Array | null = null;
let probeFieldScratch: Float32Array | null = null;

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
	const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

function acquireFloat32(current: Float32Array | null, len: number, cap: number): Float32Array {
	if (len <= cap) {
		if (!current || current.length < len) {
			return new Float32Array(Math.max(len, 1024));
		}
		return current;
	}
	return new Float32Array(len);
}

/**
 * Releases reusable scratch buffers held by the panoramic auto-exposure module.
 * Called automatically during CBCT session memory purge.
 */
export function releasePanoramicAutoExposureScratchBuffers(): void {
	localTmpScratch = null;
	localLumaScratch = null;
	probeFieldScratch = null;
	histScratch.fill(0);
	quantileScratch.fill(0);
}

/**
 * Resolves mode-specific adaptive exposure & perceptual microcontrast defaults.
 */
export function getPanoramicModeAutoDefaults(mode: PanoramicAutoExposureMode): {
	readonly lowP: number;
	readonly highP: number;
	readonly lowPadFrac: number;
	readonly highPadFrac: number;
	readonly gamma: number;
	readonly localContrastAmount: number;
} {
	if (mode === "ray_sum") {
		return {
			lowP: 0.02,
			highP: 0.992,
			lowPadFrac: 0.14,
			highPadFrac: 0.22,
			gamma: 1.12,
			localContrastAmount: 0.24,
		};
	}
	if (mode === "film_opg") {
		return {
			lowP: 0.02,
			highP: 0.992,
			lowPadFrac: 0.14,
			highPadFrac: 0.22,
			gamma: 1.14,
			localContrastAmount: 0.18,
		};
	}
	return {
		lowP: 0.03,
		highP: 0.985,
		lowPadFrac: 0.14,
		highPadFrac: 0.24,
		gamma: 1.14,
		localContrastAmount: 0.10,
	};
}

/**
 * Computes metal-safe adaptive Window/Level & tone parameters directly from a 2D
 * projected panoramic HU field (`< 1 ms`, zero copies of 3D `Int16Array`).
 *
 * Returns `null` for empty fields, uniform synthetic phantoms (`span < 250`),
 * or scenes with too few non-air tissue pixels (`< 64`), allowing callers to
 * fall back safely to explicit W/L settings.
 */
export function computeAutoExposureForPanoramicHu(
	huField: Float32Array,
	pixelCount: number,
	options: PanoramicAutoExposureOptions,
): PanoramicAutoExposureResult | null {
	const count = Math.min(huField.length, Math.max(0, Math.floor(pixelCount)));
	if (count < 64) return null;

	const stride = Math.max(1, Math.floor(count / 24_000));
	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;
	let finiteSamples = 0;

	for (let i = 0; i < count; i += stride) {
		const v = huField[i];
		if (v === undefined || !Number.isFinite(v)) continue;
		finiteSamples++;
		if (v < minVal) minVal = v;
		if (v > maxVal) maxVal = v;
	}

	if (finiteSamples < 64 || !Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= minVal) {
		return null;
	}

	// Detect uncalibrated greyscale OR wide-dynamic-range shifted/scaled CBCT scanners
	// (e.g. min=-1024 but soft tissue ~1800 and bone ~4000..9000, max=15000+).
	// Impossible on calibrated HU where non-air tissue median is ~40..300 HU and p75 < 1200 HU.
	let isUncalibratedGreyscale = minVal >= 0 && maxVal > 500;
	const preliminaryAirCutoff = isUncalibratedGreyscale
		? Math.round(minVal + Math.max(1, maxVal - minVal) * 0.08)
		: (options.baseAirCutoffHU ?? -500);
	let wideRangeP985 = maxVal;
	if (!isUncalibratedGreyscale && maxVal > 3500) {
		const nonAirProbe: number[] = [];
		for (let i = 0; i < count; i += stride) {
			const v = huField[i];
			if (v !== undefined && Number.isFinite(v) && v > preliminaryAirCutoff) {
				nonAirProbe.push(v);
			}
		}
		if (nonAirProbe.length >= 64) {
			nonAirProbe.sort((a, b) => a - b);
			const probeP50 = nonAirProbe[Math.floor(nonAirProbe.length * 0.5)] ?? 0;
			const probeP75 = nonAirProbe[Math.floor(nonAirProbe.length * 0.75)] ?? 0;
			const probeP985 = nonAirProbe[Math.min(nonAirProbe.length - 1, Math.floor(nonAirProbe.length * 0.985))] ?? maxVal;
			if (probeP50 > 950 && probeP75 > 1600) {
				isUncalibratedGreyscale = true;
				wideRangeP985 = probeP985;
			}
		}
	}
	const fullRange = Math.max(1, maxVal - minVal);
	const airCutoffHU = isUncalibratedGreyscale && minVal >= 0
		? Math.round(minVal + fullRange * 0.08)
		: (options.baseAirCutoffHU ?? -500);
	const softVacHU = isUncalibratedGreyscale && minVal >= 0
		? Math.round(minVal + fullRange * 0.02)
		: resolvePanoramicSoftVacHU(airCutoffHU);

	// Exclude extreme metal spikes (+17k..+21k HU on Vatech/narrow-FOV CBCT) from the tissue histogram
	// so metallic crowns cannot collapse the trabecular/dentin dynamic range.
	const histLow = airCutoffHU;
	const histHigh = isUncalibratedGreyscale
		? minVal >= 0
			? Math.min(maxVal, minVal + fullRange * 0.92)
			: Math.max(histLow + 1000, Math.min(maxVal, wideRangeP985 * 1.15))
		: Math.min(Math.max(maxVal, airCutoffHU + 400), CALIBRATED_METAL_CAP_HU);
	const histSpan = histHigh - histLow;
	if (!Number.isFinite(histSpan) || histSpan < 100) {
		return null;
	}

	histScratch.fill(0);
	const invSpan = (HIST_BINS - 1) / histSpan;
	let nonAirCount = 0;

	for (let i = 0; i < count; i += stride) {
		const v = huField[i];
		if (v === undefined || !Number.isFinite(v) || v <= histLow) continue;
		const clamped = v > histHigh ? histHigh : v;
		const bin = Math.max(0, Math.min(HIST_BINS - 1, Math.floor((clamped - histLow) * invSpan)));
		histScratch[bin] = (histScratch[bin] ?? 0) + 1;
		nonAirCount++;
	}

	if (nonAirCount < 64) {
		return null;
	}

	const binToHu = (binIdx: number): number => histLow + ((binIdx + 0.5) / HIST_BINS) * histSpan;
	const quantileFromHist = (q: number): number => {
		const target = nonAirCount * clamp(q, 0, 1);
		let acc = 0;
		for (let b = 0; b < HIST_BINS; b++) {
			acc += histScratch[b] ?? 0;
			if (acc >= target) {
				return binToHu(b);
			}
		}
		return histHigh;
	};

	// Populate a compact 256-entry sorted quantile array to reuse SSOT computePercentileWindowLevel.
	for (let k = 0; k < QUANTILE_ARRAY_LEN; k++) {
		quantileScratch[k] = quantileFromHist(k / (QUANTILE_ARRAY_LEN - 1));
	}

	const modeDefaults = getPanoramicModeAutoDefaults(options.mode);
	const p02 = quantileFromHist(0.02);
	const p05 = quantileFromHist(0.05);
	const p50 = quantileFromHist(0.5);
	const p95 = quantileFromHist(0.95);
	const p98 = quantileFromHist(0.98);
	const p995 = quantileFromHist(0.995);

	const tissueSpan = p995 - p02;
	if (!Number.isFinite(tissueSpan) || tissueSpan < 250) {
		// Guard against uniform synthetic phantoms or nearly constant slabs.
		return null;
	}

	const wlBase = computePercentileWindowLevel(quantileScratch, modeDefaults.lowP, modeDefaults.highP);
	if (!wlBase) return null;

	const rawLow = wlBase.windowLevel - wlBase.windowWidth * 0.5;
	const rawHigh = wlBase.windowLevel + wlBase.windowWidth * 0.5;
	const padLowBase = rawLow - tissueSpan * modeDefaults.lowPadFrac;
	// On calibrated HU volumes, keep the window floor safely below fluid/osteolytic cyst density (~20 HU)
	// so thin-slice or narrow-histogram bone views never crush cysts onto the soft-air toe (24/255).
	const padLow = isUncalibratedGreyscale ? padLowBase : Math.min(padLowBase, -180);
	const padHigh = Math.min(
		isUncalibratedGreyscale ? histHigh : 2650,
		Math.max(p98 + tissueSpan * modeDefaults.highPadFrac, rawHigh),
	);

	const minWW = isUncalibratedGreyscale ? 400 : 950;
	const maxWW = isUncalibratedGreyscale ? Math.max(6000, Math.round(histSpan * 1.35)) : 4200;
	const windowWidth = Math.round(clamp(padHigh - padLow, minWW, maxWW));
	const windowLevel = Math.round((padLow + padHigh) * 0.5);

	const localContrastAmount = clamp(
		options.localContrastOverride ?? modeDefaults.localContrastAmount,
		0,
		1.0,
	);
	const gamma = clamp(options.gammaOverride ?? modeDefaults.gamma, 0.25, 2.5);

	return {
		windowWidth,
		windowLevel,
		gamma,
		airCutoffHU,
		softVacHU,
		localContrastAmount,
		p02: Math.round(p02),
		p05: Math.round(p05),
		p50: Math.round(p50),
		p95: Math.round(p95),
		p98: Math.round(p98),
		p995: Math.round(p995),
		isUncalibratedGreyscale,
		nonAirCount,
	};
}

/**
 * Lightweight coarse 2D projection probe used by WebGL2 engine before `gl.drawArrays`
 * so GPU (`R16I` + `R16F`) receives the exact same projected-space auto-exposure uniforms as CPU.
 */
export function probePanoramicHuField(
	volume: CbctVoxelVolume,
	colPtX: Float64Array,
	colPtY: Float64Array,
	colNormX: Float64Array,
	colNormY: Float64Array,
	outW: number,
	outH: number,
	zTopMm: number,
	zBottomMm: number,
	focalRadiusMm: number,
	mode: PanoramicAutoExposureMode,
	airCutoffHU = -500,
	anteriorTroughRatio = 0.72,
): { readonly field: Float32Array; readonly count: number } {
	const probeCols = Math.min(outW, 64);
	const probeRows = Math.min(outH, 36);
	const total = probeCols * probeRows;
	probeFieldScratch = acquireFloat32(probeFieldScratch, total, 8192);
	const out = probeFieldScratch;

	const ox = volume.originMm?.x ?? 0;
	const oy = volume.originMm?.y ?? 0;
	const oz = volume.originMm?.z ?? 0;
	const invSpX = 1.0 / (volume.spacingMm?.x || 0.2);
	const invSpY = 1.0 / (volume.spacingMm?.y || 0.2);
	const invSpZ = 1.0 / (volume.spacingMm?.z || 0.2);
	const maxVx = Math.max(0, volume.dimensions.width - 1);
	const maxVy = Math.max(0, volume.dimensions.height - 1);
	const maxVz = Math.max(0, volume.dimensions.depth - 1);
	const sampleSafe = (vx: number, vy: number, vz: number): number => {
		if (
			!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz) ||
			vx < 0 || vx > maxVx || vy < 0 || vy > maxVy || vz < 0 || vz > maxVz
		) {
			return -1000;
		}
		return sampleVoxelTrilinearHU(vx, vy, vz, volume);
	};
	const softVacHU = resolvePanoramicSoftVacHU(airCutoffHU);

	const slabCount = mode === "slice" ? 1 : 7;
	const invTwoSigmaSq = 1.0 / (2.0 * 0.62 * 0.62);

	const muWeight = (hu: number): number => {
		if (hu <= -500) return 0;
		if (hu <= 120) return ((hu + 500) / 620) * 0.14;
		if (hu <= 1800) return 0.14 + ((hu - 120) / 1680) * 0.86;
		const excess = Math.max(0, hu - 1800) / 1000;
		return 1.0 + 0.55 * (excess / (1.0 + 0.35 * excess));
	};

	let writeIdx = 0;
	for (let pc = 0; pc < probeCols; pc++) {
		const col = probeCols <= 1 ? 0 : Math.round((pc / (probeCols - 1)) * (outW - 1));
		const ptX = colPtX[col] ?? 0;
		const ptY = colPtY[col] ?? 0;
		const normX = colNormX[col] ?? 0;
		const normY = colNormY[col] ?? 0;
		const centerNorm = outW > 1 ? Math.abs(col / (outW - 1) - 0.5) * 2.0 : 0;
		const taper = anteriorTroughRatio + (1.0 - anteriorTroughRatio) * smoothstep(0.15, 0.5, centerNorm);
		const colRadius = focalRadiusMm * taper;

		for (let pr = 0; pr < probeRows; pr++) {
			const row = probeRows <= 1 ? 0 : Math.round((pr / (probeRows - 1)) * (outH - 1));
			const vY = outH > 1 ? row / (outH - 1) : 0.5;
			const zMm = zTopMm + (zBottomMm - zTopMm) * vY;
			const vz = (zMm - oz) * invSpZ;

			if (mode === "slice") {
				out[writeIdx++] = sampleSafe(
					(ptX - ox) * invSpX,
					(ptY - oy) * invSpY,
					vz,
				);
				continue;
			}

			let wSum = 0;
			let muWSum = 0;
			let wTissueSum = 0;
			let huTissueWSum = 0;
			let gPeakHU = -1000;
			let maxHU = -32768;

			for (let s = 0; s < slabCount; s++) {
				const f = slabCount <= 1 ? 0 : (s / (slabCount - 1)) * 2.0 - 1.0;
				const gW = Math.exp(-(f * f) * invTwoSigmaSq);
				const off = f * colRadius;
				const hu = sampleSafe(
					(ptX + normX * off - ox) * invSpX,
					(ptY + normY * off - oy) * invSpY,
					vz,
				);
				if (hu > maxHU) maxHU = hu;
				if (hu > -999) {
					const mu = muWeight(hu);
					wSum += gW;
					muWSum += gW * mu;
					if (hu > softVacHU) {
						const airW = smoothstep(softVacHU, airCutoffHU + 50, hu);
						const wT = gW * airW * (0.25 + 0.75 * mu);
						huTissueWSum += wT * hu;
						wTissueSum += wT;
					}
					const ep = -1000 + Math.max(0, hu + 1000) * (0.55 + 0.45 * gW);
					if (ep > gPeakHU) gPeakHU = ep;
				}
			}

			if (wSum <= 0 || maxHU <= softVacHU) {
				out[writeIdx++] = -1000;
			} else {
				const beerTransmit = 1.0 - Math.exp(-0.58 * (muWSum / wSum));
				const beerHU = -600 + (beerTransmit / 0.55) * 3200;
				const tissueAvg = wTissueSum > 0 ? huTissueWSum / wTissueSum : gPeakHU;
				const rawHybrid =
					mode === "film_opg"
						? 0.60 * beerHU + 0.25 * tissueAvg + 0.15 * gPeakHU
						: 0.65 * beerHU + 0.35 * tissueAvg;
				const hb = smoothstep(softVacHU + 100, Math.max(softVacHU + 110, airCutoffHU + 80), gPeakHU);
				out[writeIdx++] = gPeakHU + (rawHybrid - gPeakHU) * hb;
			}
		}
	}

	return { field: out, count: writeIdx };
}

/**
 * Applies fast O(N) separable 15x15 local microcontrast directly on tone-mapped RGBA pixels
 * (mirrors `trgPostProcess.ts` CLAHE-lite high-pass).
 *
 * Guarantees 1:1 parity between CPU and WebGL2 (`R16I` + `R16F`), strictly preserves:
 * - Pure black external vacuum (`0` stays `0`, zero background fog).
 * - Clean sinus air toe (`<= sinusProtectLow` receives zero boost).
 * - Zero metallic halos or white clipping (`>= metalFadeEnd` positive boost fades to `0`, clamped `<= ceiling`).
 */
export function applyPanoramicLocalContrastRgba(
	pixelBuffer: Uint8ClampedArray,
	width: number,
	height: number,
	amount: number,
	options?: PanoramicLocalContrastOptions,
): void {
	const mix = clamp(amount, 0, 1.0);
	const totalPixels = width * height;
	if (mix <= 0.005 || width < 17 || height < 17 || pixelBuffer.length < totalPixels * 4) {
		return;
	}

	const rad = Math.max(3, Math.min(12, Math.round(options?.radius ?? 7)));
	const winLen = rad * 2 + 1;
	const invWinLen = 1.0 / winLen;
	const maxDelta = options?.maxDeltaLuma ?? 22.0;
	const sinusLow = options?.sinusProtectLow ?? 18.0;
	const sinusHigh = options?.sinusProtectHigh ?? 56.0;
	const invSinusBand = 1.0 / Math.max(1, sinusHigh - sinusLow);
	const metalStart = options?.metalFadeStart ?? 198.0;
	const metalEnd = options?.metalFadeEnd ?? 242.0;
	const invMetalBand = 1.0 / Math.max(1, metalEnd - metalStart);
	const ceiling = options?.ceiling ?? 246.0;

	const srcLuma = acquireFloat32(localLumaScratch, totalPixels, MAX_LOCAL_SCRATCH_PIXELS);
	if (totalPixels <= MAX_LOCAL_SCRATCH_PIXELS) localLumaScratch = srcLuma;
	const tmp = acquireFloat32(localTmpScratch, totalPixels, MAX_LOCAL_SCRATCH_PIXELS);
	if (totalPixels <= MAX_LOCAL_SCRATCH_PIXELS) localTmpScratch = tmp;

	for (let i = 0; i < totalPixels; i++) {
		srcLuma[i] = pixelBuffer[i * 4] ?? 0;
	}

	// Horizontal sliding box sum
	for (let y = 0; y < height; y++) {
		const rowOff = y * width;
		let sum = 0;
		for (let x = -rad; x <= rad; x++) {
			const cx = x < 0 ? 0 : x >= width ? width - 1 : x;
			sum += srcLuma[rowOff + cx] ?? 0;
		}
		for (let x = 0; x < width; x++) {
			tmp[rowOff + x] = sum * invWinLen;
			const addX = x + rad + 1 < width ? x + rad + 1 : width - 1;
			const subX = x - rad > 0 ? x - rad : 0;
			sum += (srcLuma[rowOff + addX] ?? 0) - (srcLuma[rowOff + subX] ?? 0);
		}
	}

	// Vertical sliding box sum + guarded local high-pass injection
	for (let x = 0; x < width; x++) {
		let sum = 0;
		for (let y = -rad; y <= rad; y++) {
			const cy = y < 0 ? 0 : y >= height ? height - 1 : y;
			sum += tmp[cy * width + x] ?? 0;
		}
		for (let y = 0; y < height; y++) {
			const idx = y * width + x;
			const c = srcLuma[idx] ?? 0;
			if (c > sinusLow) {
				const localMean = sum * invWinLen;
				let delta = c - localMean;
				if (delta > maxDelta) delta = maxDelta;
				else if (delta < -maxDelta) delta = -maxDelta;
				const loW = clamp((c - sinusLow) * invSinusBand, 0, 1);
				const hiW = delta > 0 && c > metalStart ? clamp(1.0 - (c - metalStart) * invMetalBand, 0, 1) : 1.0;
				const next = Math.round(clamp(c + delta * mix * loW * hiW, 0, ceiling));
				const pIdx = idx * 4;
				pixelBuffer[pIdx] = next;
				pixelBuffer[pIdx + 1] = next;
				pixelBuffer[pIdx + 2] = next;
			}
			const addY = y + rad + 1 < height ? y + rad + 1 : height - 1;
			const subY = y - rad > 0 ? y - rad : 0;
			sum += (tmp[addY * width + x] ?? 0) - (tmp[subY * width + x] ?? 0);
		}
	}
}
