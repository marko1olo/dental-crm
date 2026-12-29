/**
 * cephSoftTissueProfile.ts — 3D 21-slice sagittal soft-tissue silhouette slab,
 * normalized 1D skin-profile curve extractor, and secondary soft-tissue landmark
 * detector (`Gs`, `As`, `Su`, `Sl`, `Mp`, `Gp`, `Cv`).
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Oraxis developers).
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 * Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 * Extracted spec: research/oraxis_ct_reference/extracted_specs/ceph_outline_classic_spec.md
 *
 * Design notes:
 * - Reuses `SoftTissueProfileCurveResult`, `SoftTissueProfileLandmarks`, and
 *   `SoftTissueBoneAnchors` types from `./cephContourAutoAlign` via `import type`
 *   (zero runtime cycle, zero duplication of existing 2D `extractSoftTissueProfileCurve`
 *   or primary `detectSoftTissueProfileLandmarks`).
 * - Zero hardcoded HU thresholds: silhouette threshold is strictly
 *   `airSoft + 0.15 * (soft - airSoft)`.
 * - RAM-safe for 4 GB PCs: `Uint8Array` / `Float64Array`, bounded `maxGridCells`,
 *   trilinear sampling (`order=1`), `AbortSignal` checked on every slice/loop.
 */

import type { Point2D } from "../../orthodontics/cephalometricMath";
import type {
	SoftTissueBoneAnchors,
	SoftTissueProfileCurveResult,
	SoftTissueProfileLandmarks,
} from "./cephContourAutoAlign";

export const SOFT_TISSUE_SLAB_DEFAULTS = {
	anteriorStartMm: 140,
	anteriorEndMm: -60,
	anteriorStepMm: 0.5,
	superiorStartMm: 170,
	superiorEndMm: -130,
	superiorStepMm: 0.5,
	lateralStartMm: -20,
	lateralEndMm: 20,
	lateralStepMm: 2.0,
	thresholdFactor: 0.15,
	medianWindow: 7,
	gaussianSigma: 3.0,
	segmentGapPx: 4,
	nanSentinel: -999,
	sentinelCutoff: -900,
	minValidRowsForGauss: 5,
	minWindowPoints: 3,
	maxGridCells: 300_000,
	cervicalMaxMm: 45,
	cervicalStepMm: 0.5,
	cervicalMinPoints: 10,
	mpToleranceMm: 25,
	gpOffsetMm: 25,
} as const;

export type Vec3Tuple = readonly [number, number, number];

/** Row-major 4×4 matrix mapping world coordinates (mm) to voxel `(i, j, k)`. */
export type Matrix4x4RowMajor = readonly [
	number, number, number, number,
	number, number, number, number,
	number, number, number, number,
	number, number, number, number,
];

export interface SoftTissueHeadFrame3D {
	readonly originMm: Vec3Tuple;
	readonly leftUnit: Vec3Tuple;
	readonly anteriorUnit: Vec3Tuple;
	readonly superiorUnit: Vec3Tuple;
}

export interface SoftTissueAdaptiveLevels {
	/** Adaptive air/background level from the volume (zero hardcoded HU). */
	readonly airSoft: number;
	/** Adaptive soft-tissue level from the volume (zero hardcoded HU). */
	readonly soft: number;
}

export interface SoftTissueVolumeDimensions {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
}

export interface SoftTissueProfile3DInput {
	/** Flattened 3D volume laid out as `(k * height + j) * width + i`. */
	readonly volume: ArrayLike<number>;
	readonly dimensions: SoftTissueVolumeDimensions;
	readonly worldToIjk: Matrix4x4RowMajor;
	readonly frame: SoftTissueHeadFrame3D;
	readonly levels: SoftTissueAdaptiveLevels;
	readonly anteriorRangeMm?: readonly [number, number] | undefined;
	readonly superiorRangeMm?: readonly [number, number] | undefined;
	readonly lateralRangeMm?: readonly [number, number] | undefined;
	readonly anteriorStepMm?: number | undefined;
	readonly superiorStepMm?: number | undefined;
	readonly lateralStepMm?: number | undefined;
	readonly binaryOpening?: boolean | undefined;
	readonly maxGridCells?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	/** Optional median filter window width (odd integer, default 7). */
	readonly medianWindow?: number | undefined;
	/** Optional normalized Gaussian sigma (default 3.0). */
	readonly gaussianSigma?: number | undefined;
	/** Optional discontinuity gap threshold in grid steps (default 4). */
	readonly segmentGapPx?: number | undefined;
	/** Optional test/diagnostic hook invoked at the start of each lateral slice. */
	readonly onSlice?: ((sliceIndex: number, totalSlices: number, lateralMm: number) => void) | undefined;
}

export interface SoftTissueSilhouette3DResult {
	readonly width: number;
	readonly height: number;
	readonly sliceCount: number;
	readonly anteriorStepMm: number;
	readonly superiorStepMm: number;
	readonly lateralStepMm: number;
	readonly anteriorCoordsMm: Float64Array;
	readonly superiorCoordsMm: Float64Array;
	/** Binary mask laid out row-major `(sIdx * width + aIdx)` where `1` = soft tissue/above threshold. */
	readonly mask: Uint8Array;
	readonly threshold: number;
	readonly airSoft: number;
	readonly soft: number;
	readonly foregroundCount: number;
}

export interface SilhouetteProfilePointMm {
	readonly anteriorMm: number;
	readonly superiorMm: number;
}

export interface SilhouetteProfileSegmentMm {
	readonly startRow: number;
	readonly endRow: number;
	readonly points: readonly SilhouetteProfilePointMm[];
}

export interface SilhouetteProfile1DResult {
	readonly xByRow: Float64Array;
	readonly rawXByRow: Float64Array;
	readonly segments: readonly SilhouetteProfileSegmentMm[];
	readonly validCount: number;
	readonly isUsable: boolean;
}

export interface SoftTissueProfile3DResult {
	readonly silhouette: SoftTissueSilhouette3DResult;
	readonly profile: SilhouetteProfile1DResult;
}

export type SecondarySoftTissueLandmarkKey = "Gs" | "As" | "Su" | "Sl" | "Mp" | "Gp" | "Cv";

export interface SecondarySoftTissueLandmarks {
	readonly Gs: Point2D | null;
	readonly As: Point2D | null;
	readonly Su: Point2D | null;
	readonly Sl: Point2D | null;
	readonly Mp: Point2D | null;
	readonly Gp: Point2D | null;
	readonly Cv: Point2D | null;
	readonly detectedCount: number;
	readonly lipsClosed: boolean | null;
	readonly doubtReasonsRu: readonly string[];
}

export interface SecondarySoftTissueOptions {
	readonly signal?: AbortSignal | undefined;
	readonly cervicalMaxMm?: number | undefined;
	readonly cervicalStepMm?: number | undefined;
	readonly mpToleranceMm?: number | undefined;
	readonly gpOffsetMm?: number | undefined;
	/** Optional 2D binary silhouette mask (matching `curve.width × curve.height`) for chin/neck tracing. */
	readonly silhouetteMask?: Uint8Array | undefined;
}

function createAbortError(message = "Выделение профиля мягких тканей отменено."): Error {
	if (typeof DOMException === "function") {
		return new DOMException(message, "AbortError");
	}
	const err = new Error(message);
	err.name = "AbortError";
	return err;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) {
		throw createAbortError();
	}
}

function clamp(value: number, min: number, max: number): number {
	if (value < min) return min;
	if (value > max) return max;
	return value;
}

function isFinitePoint2D(pt: Point2D | null | undefined): pt is Point2D {
	return Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

function buildDescendingCoords(start: number, end: number, step: number): Float64Array {
	const safeStep = Math.max(1e-3, Math.abs(step));
	const hi = Math.max(start, end);
	const lo = Math.min(start, end);
	const count = Math.max(1, Math.floor((hi - lo + safeStep * 1e-4) / safeStep));
	const coords = new Float64Array(count);
	for (let i = 0; i < count; i++) {
		coords[i] = hi - i * safeStep;
	}
	return coords;
}

function buildInclusiveCoords(start: number, end: number, step: number): Float64Array {
	const safeStep = Math.max(1e-3, Math.abs(step));
	const lo = Math.min(start, end);
	const hi = Math.max(start, end);
	const count = Math.max(1, Math.floor((hi - lo + safeStep * 1e-4) / safeStep) + 1);
	const coords = new Float64Array(count);
	for (let i = 0; i < count; i++) {
		coords[i] = lo + i * safeStep;
	}
	return coords;
}

function applyCrossBinaryOpening1(sil: Uint8Array, width: number, height: number): Uint8Array {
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

function sampleTrilinearVolume(
	volume: ArrayLike<number>,
	width: number,
	height: number,
	depth: number,
	fi: number,
	fj: number,
	fk: number,
	cval: number,
): number {
	if (
		!Number.isFinite(fi) ||
		!Number.isFinite(fj) ||
		!Number.isFinite(fk) ||
		fi < 0 ||
		fj < 0 ||
		fk < 0 ||
		fi > width - 1 ||
		fj > height - 1 ||
		fk > depth - 1
	) {
		return cval;
	}

	const i0 = Math.floor(fi);
	const j0 = Math.floor(fj);
	const k0 = Math.floor(fk);
	const i1 = Math.min(width - 1, i0 + 1);
	const j1 = Math.min(height - 1, j0 + 1);
	const k1 = Math.min(depth - 1, k0 + 1);
	const tx = fi - i0;
	const ty = fj - j0;
	const tz = fk - k0;

	const sliceStride = width * height;
	const readSafe = (i: number, j: number, k: number): number => {
		const val = volume[k * sliceStride + j * width + i];
		return val !== undefined && Number.isFinite(val) ? val : cval;
	};

	const c000 = readSafe(i0, j0, k0);
	const c100 = readSafe(i1, j0, k0);
	const c010 = readSafe(i0, j1, k0);
	const c110 = readSafe(i1, j1, k0);
	const c001 = readSafe(i0, j0, k1);
	const c101 = readSafe(i1, j0, k1);
	const c011 = readSafe(i0, j1, k1);
	const c111 = readSafe(i1, j1, k1);

	const c00 = c000 + (c100 - c000) * tx;
	const c10 = c010 + (c110 - c010) * tx;
	const c01 = c001 + (c101 - c001) * tx;
	const c11 = c011 + (c111 - c011) * tx;
	const c0 = c00 + (c10 - c00) * ty;
	const c1 = c01 + (c11 - c01) * ty;
	return c0 + (c1 - c0) * tz;
}

/**
 * Builds a 2D sagittal binary soft-tissue silhouette slab across `l ∈ [-20..+20 mm, step 2.0 mm]`
 * (21 slices by default), matching MIT Oraxis `core/cephoutline.pyd::_silhouette`.
 * Threshold is computed strictly from adaptive levels: `airSoft + 0.15 * (soft - airSoft)`.
 */
export function extractSoftTissueSilhouette3D(
	input: SoftTissueProfile3DInput,
): SoftTissueSilhouette3DResult {
	throwIfAborted(input.signal);

	const { width: vw, height: vh, depth: vd } = input.dimensions;
	if (
		!Number.isInteger(vw) ||
		!Number.isInteger(vh) ||
		!Number.isInteger(vd) ||
		vw < 2 ||
		vh < 2 ||
		vd < 2 ||
		input.volume.length < vw * vh * vd
	) {
		throw new Error("Недостаточный размер 3D-объёма для выделения профиля мягких тканей.");
	}

	const airSoft = input.levels.airSoft;
	const soft = input.levels.soft;
	if (!Number.isFinite(airSoft) || !Number.isFinite(soft) || soft <= airSoft) {
		throw new Error("Некорректные адаптивные уровни воздуха и мягких тканей.");
	}
	const threshold = airSoft + SOFT_TISSUE_SLAB_DEFAULTS.thresholdFactor * (soft - airSoft);

	const [aStart, aEnd] = input.anteriorRangeMm ?? [
		SOFT_TISSUE_SLAB_DEFAULTS.anteriorStartMm,
		SOFT_TISSUE_SLAB_DEFAULTS.anteriorEndMm,
	];
	const [sStart, sEnd] = input.superiorRangeMm ?? [
		SOFT_TISSUE_SLAB_DEFAULTS.superiorStartMm,
		SOFT_TISSUE_SLAB_DEFAULTS.superiorEndMm,
	];
	const [lStart, lEnd] = input.lateralRangeMm ?? [
		SOFT_TISSUE_SLAB_DEFAULTS.lateralStartMm,
		SOFT_TISSUE_SLAB_DEFAULTS.lateralEndMm,
	];

	let anteriorStepMm =
		input.anteriorStepMm !== undefined && Number.isFinite(input.anteriorStepMm) && input.anteriorStepMm > 0
			? input.anteriorStepMm
			: SOFT_TISSUE_SLAB_DEFAULTS.anteriorStepMm;
	let superiorStepMm =
		input.superiorStepMm !== undefined && Number.isFinite(input.superiorStepMm) && input.superiorStepMm > 0
			? input.superiorStepMm
			: SOFT_TISSUE_SLAB_DEFAULTS.superiorStepMm;
	const lateralStepMm =
		input.lateralStepMm !== undefined && Number.isFinite(input.lateralStepMm) && input.lateralStepMm > 0
			? input.lateralStepMm
			: SOFT_TISSUE_SLAB_DEFAULTS.lateralStepMm;

	const maxGridCells = clamp(
		Math.floor(input.maxGridCells ?? SOFT_TISSUE_SLAB_DEFAULTS.maxGridCells),
		64,
		500_000,
	);

	let anteriorCoordsMm = buildDescendingCoords(aStart, aEnd, anteriorStepMm);
	let superiorCoordsMm = buildDescendingCoords(sStart, sEnd, superiorStepMm);
	const rawCells = anteriorCoordsMm.length * superiorCoordsMm.length;
	if (rawCells > maxGridCells) {
		const scale = Math.sqrt(rawCells / maxGridCells);
		anteriorStepMm *= scale;
		superiorStepMm *= scale;
		anteriorCoordsMm = buildDescendingCoords(aStart, aEnd, anteriorStepMm);
		superiorCoordsMm = buildDescendingCoords(sStart, sEnd, superiorStepMm);
	}

	const lateralCoordsMm = buildInclusiveCoords(lStart, lEnd, lateralStepMm);
	const outW = anteriorCoordsMm.length;
	const outH = superiorCoordsMm.length;
	const rawMask = new Uint8Array(outW * outH);

	const m = input.worldToIjk;
	const { originMm, leftUnit, anteriorUnit, superiorUnit } = input.frame;

	// Precompute linear increments in voxel space so inner loop performs only additions.
	const worldToI = (wx: number, wy: number, wz: number) => m[0] * wx + m[1] * wy + m[2] * wz + m[3];
	const worldToJ = (wx: number, wy: number, wz: number) => m[4] * wx + m[5] * wy + m[6] * wz + m[7];
	const worldToK = (wx: number, wy: number, wz: number) => m[8] * wx + m[9] * wy + m[10] * wz + m[11];

	const dIdA = (m[0] * anteriorUnit[0] + m[1] * anteriorUnit[1] + m[2] * anteriorUnit[2]);
	const dJdA = (m[4] * anteriorUnit[0] + m[5] * anteriorUnit[1] + m[6] * anteriorUnit[2]);
	const dKdA = (m[8] * anteriorUnit[0] + m[9] * anteriorUnit[1] + m[10] * anteriorUnit[2]);

	for (let lIdx = 0; lIdx < lateralCoordsMm.length; lIdx++) {
		throwIfAborted(input.signal);
		const lMm = lateralCoordsMm[lIdx] ?? 0;
		input.onSlice?.(lIdx, lateralCoordsMm.length, lMm);

		const lx = originMm[0] + lMm * leftUnit[0];
		const ly = originMm[1] + lMm * leftUnit[1];
		const lz = originMm[2] + lMm * leftUnit[2];

		const a0Mm = anteriorCoordsMm[0] ?? 0;
		for (let sIdx = 0; sIdx < outH; sIdx++) {
			const sMm = superiorCoordsMm[sIdx] ?? 0;
			const wx0 = lx + sMm * superiorUnit[0] + a0Mm * anteriorUnit[0];
			const wy0 = ly + sMm * superiorUnit[1] + a0Mm * anteriorUnit[1];
			const wz0 = lz + sMm * superiorUnit[2] + a0Mm * anteriorUnit[2];
			const fi0 = worldToI(wx0, wy0, wz0);
			const fj0 = worldToJ(wx0, wy0, wz0);
			const fk0 = worldToK(wx0, wy0, wz0);

			const rowOffset = sIdx * outW;
			for (let aIdx = 0; aIdx < outW; aIdx++) {
				if ((rawMask[rowOffset + aIdx] ?? 0) === 1) continue;
				const da = (anteriorCoordsMm[aIdx] ?? 0) - a0Mm;
				const fi = fi0 + da * dIdA;
				const fj = fj0 + da * dJdA;
				const fk = fk0 + da * dKdA;
				const val = sampleTrilinearVolume(input.volume, vw, vh, vd, fi, fj, fk, airSoft);
				if (val > threshold) {
					rawMask[rowOffset + aIdx] = 1;
				}
			}
		}
	}

	throwIfAborted(input.signal);
	const mask = input.binaryOpening === false ? rawMask : applyCrossBinaryOpening1(rawMask, outW, outH);
	let foregroundCount = 0;
	for (let i = 0; i < mask.length; i++) {
		if ((mask[i] ?? 0) === 1) foregroundCount += 1;
	}

	return {
		width: outW,
		height: outH,
		sliceCount: lateralCoordsMm.length,
		anteriorStepMm,
		superiorStepMm,
		lateralStepMm,
		anteriorCoordsMm,
		superiorCoordsMm,
		mask,
		threshold,
		airSoft,
		soft,
		foregroundCount,
	};
}

function buildGaussianKernel1D(sigma: number): Float64Array {
	const safeSigma = Math.max(0.25, sigma);
	const radius = Math.max(1, Math.ceil(safeSigma * 4));
	const size = radius * 2 + 1;
	const kernel = new Float64Array(size);
	const invTwoSigmaSq = 1 / (2 * safeSigma * safeSigma);
	let sum = 0;
	for (let i = -radius; i <= radius; i++) {
		const w = Math.exp(-(i * i) * invTwoSigmaSq);
		kernel[i + radius] = w;
		sum += w;
	}
	const norm = sum > 0 ? 1 / sum : 1;
	for (let i = 0; i < size; i++) {
		kernel[i] = (kernel[i] ?? 0) * norm;
	}
	return kernel;
}

function medianFilter1DWithSentinel(src: Float64Array, windowSize: number): Float64Array {
	const n = src.length;
	const out = new Float64Array(n);
	if (n === 0) return out;
	const oddSize = Math.max(3, Math.floor(windowSize) | 1);
	const half = Math.floor(oddSize / 2);
	const buf = new Array<number>(oddSize);

	for (let i = 0; i < n; i++) {
		for (let k = -half; k <= half; k++) {
			const idx = clamp(i + k, 0, n - 1);
			const v = src[idx] ?? Number.NaN;
			buf[k + half] = Number.isFinite(v) ? v : SOFT_TISSUE_SLAB_DEFAULTS.nanSentinel;
		}
		buf.sort((a, b) => a - b);
		const med = buf[half] ?? SOFT_TISSUE_SLAB_DEFAULTS.nanSentinel;
		out[i] = med < SOFT_TISSUE_SLAB_DEFAULTS.sentinelCutoff ? Number.NaN : med;
	}
	return out;
}

function normalizedGaussianFilter1D(src: Float64Array, sigma: number): Float64Array {
	const n = src.length;
	const out = new Float64Array(n);
	out.fill(Number.NaN);

	let validCount = 0;
	for (let i = 0; i < n; i++) {
		if (Number.isFinite(src[i] ?? Number.NaN)) validCount += 1;
	}
	if (validCount <= SOFT_TISSUE_SLAB_DEFAULTS.minValidRowsForGauss) {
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
			const idx = clamp(i + k, 0, n - 1);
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

/**
 * Extracts the 1D anterior skin curve from a binary sagittal silhouette mask
 * (MIT Oraxis `cephoutline.profile`):
 * - first anterior hit (`argmax`) per row
 * - `medianFilter(7)` with `-999` / `< -900` NaN sentinel protection
 * - validity-masked normalized `gaussianFilter1d(σ = 3.0)` (`valid.sum > 5`, `den >= 1e-6`)
 * - segment split whenever `|Δi| > 4` grid steps (or vertical row gap)
 */
export function extractProfileFromSilhouetteMask(
	silhouette: SoftTissueSilhouette3DResult,
	options?: {
		readonly medianWindow?: number | undefined;
		readonly gaussianSigma?: number | undefined;
		readonly segmentGapPx?: number | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): SilhouetteProfile1DResult {
	throwIfAborted(options?.signal);

	const { width, height, mask, anteriorCoordsMm, superiorCoordsMm, anteriorStepMm } = silhouette;
	const rawXByRow = new Float64Array(height);
	rawXByRow.fill(Number.NaN);

	for (let sIdx = 0; sIdx < height; sIdx++) {
		const rowOffset = sIdx * width;
		let hitCol = -1;
		for (let aIdx = 0; aIdx < width; aIdx++) {
			if ((mask[rowOffset + aIdx] ?? 0) === 1) {
				hitCol = aIdx;
				break;
			}
		}
		if (hitCol >= 0) {
			rawXByRow[sIdx] = anteriorCoordsMm[hitCol] ?? Number.NaN;
		}
	}

	throwIfAborted(options?.signal);
	const medianWindow = options?.medianWindow ?? SOFT_TISSUE_SLAB_DEFAULTS.medianWindow;
	const gaussianSigma = options?.gaussianSigma ?? SOFT_TISSUE_SLAB_DEFAULTS.gaussianSigma;
	const medianed = medianFilter1DWithSentinel(rawXByRow, medianWindow);
	const xByRow = normalizedGaussianFilter1D(medianed, gaussianSigma);

	const segmentGapPx =
		options?.segmentGapPx !== undefined && Number.isFinite(options.segmentGapPx) && options.segmentGapPx > 0
			? options.segmentGapPx
			: SOFT_TISSUE_SLAB_DEFAULTS.segmentGapPx;
	const gapMm = segmentGapPx * Math.max(1e-6, anteriorStepMm);

	const segments: SilhouetteProfileSegmentMm[] = [];
	let currentPts: SilhouetteProfilePointMm[] = [];
	let currentStart = 0;
	let prevRow = -1;
	let prevAntMm = Number.NaN;
	let validCount = 0;

	const flush = () => {
		if (currentPts.length > 0) {
			segments.push({ startRow: currentStart, endRow: prevRow, points: currentPts });
			currentPts = [];
		}
	};

	for (let sIdx = 0; sIdx < height; sIdx++) {
		const antMm = xByRow[sIdx] ?? Number.NaN;
		if (!Number.isFinite(antMm)) {
			flush();
			prevRow = -1;
			prevAntMm = Number.NaN;
			continue;
		}
		validCount += 1;
		if (prevRow >= 0 && (sIdx - prevRow > 1 || Math.abs(antMm - prevAntMm) > gapMm)) {
			flush();
		}
		if (currentPts.length === 0) currentStart = sIdx;
		currentPts.push({ anteriorMm: antMm, superiorMm: superiorCoordsMm[sIdx] ?? 0 });
		prevRow = sIdx;
		prevAntMm = antMm;
	}
	flush();

	return {
		xByRow,
		rawXByRow,
		segments,
		validCount,
		isUsable: validCount >= SOFT_TISSUE_SLAB_DEFAULTS.minValidRowsForGauss + 1,
	};
}

/**
 * Full 3D soft-tissue pipeline: 21-slice sagittal slab -> binary opening(1) ->
 * median(7) sentinel filter -> normalized Gaussian(σ=3.0) -> continuous segments.
 */
export function extractSoftTissueProfile3D(
	input: SoftTissueProfile3DInput,
): SoftTissueProfile3DResult {
	const silhouette = extractSoftTissueSilhouette3D(input);
	const profile = extractProfileFromSilhouetteMask(silhouette, {
		medianWindow: input.medianWindow,
		gaussianSigma: input.gaussianSigma,
		segmentGapPx: input.segmentGapPx,
		signal: input.signal,
	});
	return { silhouette, profile };
}

function anteriorValue(x: number, width: number, facing: "right" | "left"): number {
	return facing === "right" ? x : width - 1 - x;
}

function estimatePxPerMm(boneAnchors: SoftTissueBoneAnchors, frameHeight: number): number {
	if (
		boneAnchors.scaleMmPerPixel !== undefined &&
		Number.isFinite(boneAnchors.scaleMmPerPixel) &&
		boneAnchors.scaleMmPerPixel > 0
	) {
		return clamp(1 / boneAnchors.scaleMmPerPixel, 0.4, 25);
	}
	if (isFinitePoint2D(boneAnchors.S) && isFinitePoint2D(boneAnchors.N)) {
		const snPx = Math.hypot(boneAnchors.N.x - boneAnchors.S.x, boneAnchors.N.y - boneAnchors.S.y);
		if (Number.isFinite(snPx) && snPx >= 10) return clamp(snPx / 70, 0.4, 25);
	}
	if (isFinitePoint2D(boneAnchors.N) && isFinitePoint2D(boneAnchors.Me)) {
		const nMePx = Math.hypot(boneAnchors.Me.x - boneAnchors.N.x, boneAnchors.Me.y - boneAnchors.N.y);
		if (Number.isFinite(nMePx) && nMePx >= 20) return clamp(nMePx / 120, 0.4, 25);
	}
	return clamp(frameHeight / 240, 0.4, 25);
}

function findWindowExtreme(
	curve: SoftTissueProfileCurveResult,
	yLo: number,
	yHi: number,
	mode: "max_anterior" | "min_anterior",
	facing: "right" | "left",
): Point2D | null {
	const rLo = clamp(Math.round(Math.min(yLo, yHi)), 0, curve.height - 1);
	const rHi = clamp(Math.round(Math.max(yLo, yHi)), 0, curve.height - 1);
	if (rHi - rLo + 1 < SOFT_TISSUE_SLAB_DEFAULTS.minWindowPoints) return null;

	let valid = 0;
	let bestPt: Point2D | null = null;
	let bestAnt = mode === "max_anterior" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;

	for (let y = rLo; y <= rHi; y++) {
		const xv = curve.xByRow[y] ?? Number.NaN;
		if (!Number.isFinite(xv)) continue;
		valid += 1;
		const ant = anteriorValue(xv, curve.width, facing);
		const better = mode === "max_anterior" ? ant > bestAnt : ant < bestAnt;
		if (better) {
			bestAnt = ant;
			bestPt = { x: xv, y };
		}
	}
	return valid >= SOFT_TISSUE_SLAB_DEFAULTS.minWindowPoints ? bestPt : null;
}

function findDeepestCurveConcavity(
	curve: SoftTissueProfileCurveResult,
	p: Point2D,
	q: Point2D,
	facing: "right" | "left",
): Point2D | null {
	const dx = q.x - p.x;
	const dy = q.y - p.y;
	const len = Math.hypot(dx, dy);
	if (!Number.isFinite(len) || len < 1e-9) return null;

	const antSign = facing === "right" ? 1 : -1;
	let nx = -dy / len;
	let ny = dx / len;
	if (nx * antSign > 0) {
		nx = -nx;
		ny = -ny;
	}

	const rLo = clamp(Math.ceil(Math.min(p.y, q.y)), 0, curve.height - 1);
	const rHi = clamp(Math.floor(Math.max(p.y, q.y)), 0, curve.height - 1);
	if (rHi - rLo + 1 < SOFT_TISSUE_SLAB_DEFAULTS.minWindowPoints) return null;

	let valid = 0;
	let bestPt: Point2D | null = null;
	let bestDepth = Number.NEGATIVE_INFINITY;

	for (let y = rLo; y <= rHi; y++) {
		const xv = curve.xByRow[y] ?? Number.NaN;
		if (!Number.isFinite(xv)) continue;
		valid += 1;
		const depth = (xv - p.x) * nx + (y - p.y) * ny;
		if (depth > bestDepth) {
			bestDepth = depth;
			bestPt = { x: xv, y };
		}
	}
	return valid >= SOFT_TISSUE_SLAB_DEFAULTS.minWindowPoints ? bestPt : null;
}

function buildEmptySecondary(reasonRu: string): SecondarySoftTissueLandmarks {
	return {
		Gs: null,
		As: null,
		Su: null,
		Sl: null,
		Mp: null,
		Gp: null,
		Cv: null,
		detectedCount: 0,
		lipsClosed: null,
		doubtReasonsRu: [reasonRu],
	};
}

/**
 * Detects secondary soft-tissue landmarks (`Gs`, `As`, `Su`, `Sl`, `Mp`, `Gp`, `Cv`)
 * matching MIT Oraxis `core/cephoutline.pyd::_more_soft` in Y-down screen coordinates.
 * Works identically for `facing = "right"` and `facing = "left"`.
 * Returns `null` honestly when a window has `< 3` valid points (`< 10` for cervical `Cv`).
 */
export function detectSecondarySoftTissueLandmarks(
	curve: SoftTissueProfileCurveResult,
	primary: SoftTissueProfileLandmarks,
	boneAnchors: SoftTissueBoneAnchors,
	facing: "right" | "left" = curve.facing,
	options?: SecondarySoftTissueOptions,
): SecondarySoftTissueLandmarks {
	throwIfAborted(options?.signal);

	if (!curve.isUsable || curve.validCount < SOFT_TISSUE_SLAB_DEFAULTS.minValidRowsForGauss + 1) {
		return buildEmptySecondary(
			curve.doubtReasonRu ??
				"Недостаточно данных профиля для расчёта дополнительных мягкотканных точек.",
		);
	}

	const pxPerMm = estimatePxPerMm(boneAnchors, curve.height);
	const mm = (val: number) => val * pxPerMm;
	const antSign = facing === "right" ? 1 : -1;
	const doubtReasonsRu: string[] = [];

	// 1. Gs (glabella'): most anterior point superior to N in [N - 30 mm, N - 6 mm] (fallback [N - 29 mm, N - 14 mm]).
	let gs: Point2D | null = null;
	if (isFinitePoint2D(boneAnchors.N)) {
		const nY = boneAnchors.N.y;
		gs =
			findWindowExtreme(curve, nY - mm(30), nY - mm(6), "max_anterior", facing) ??
			findWindowExtreme(curve, nY - mm(29), nY - mm(14), "max_anterior", facing);
		if (gs && gs.y >= nY) gs = null;
	}

	// 2. As (superior labial sulcus, Holdaway): deepest concavity on chord Sn -> Ls.
	let asPt: Point2D | null = null;
	if (isFinitePoint2D(primary.Sn) && isFinitePoint2D(primary.Ls) && primary.Ls.y > primary.Sn.y + 2) {
		asPt = findDeepestCurveConcavity(curve, primary.Sn, primary.Ls, facing);
	}

	// 3. Su / Sl (Stms / Stmi): lip-contact midline between Ls and Li (Sl copies Su when lips are closed).
	let su: Point2D | null = null;
	let sl: Point2D | null = null;
	let lipsClosed: boolean | null = null;
	if (isFinitePoint2D(primary.Ls) && isFinitePoint2D(primary.Li) && primary.Li.y > primary.Ls.y + 2) {
		const rLo = clamp(Math.round(primary.Ls.y + 1), 0, curve.height - 1);
		const rHi = clamp(Math.round(primary.Li.y - 1), 0, curve.height - 1);
		let valid = 0;
		let minAnt = Number.POSITIVE_INFINITY;
		let minPt: Point2D | null = null;
		for (let y = rLo; y <= rHi; y++) {
			const xv = curve.xByRow[y] ?? Number.NaN;
			if (!Number.isFinite(xv)) continue;
			valid += 1;
			const ant = anteriorValue(xv, curve.width, facing);
			if (ant < minAnt) {
				minAnt = ant;
				minPt = { x: xv, y };
			}
		}
		if (valid >= SOFT_TISSUE_SLAB_DEFAULTS.minWindowPoints && minPt) {
			const shelfTolPx = Math.max(0.75, mm(0.5));
			let bandTop = minPt.y;
			let bandBot = minPt.y;
			for (let y = rLo; y <= rHi; y++) {
				const xv = curve.xByRow[y] ?? Number.NaN;
				if (!Number.isFinite(xv)) continue;
				if (anteriorValue(xv, curve.width, facing) <= minAnt + shelfTolPx) {
					if (y < bandTop) bandTop = y;
					if (y > bandBot) bandBot = y;
				}
			}
			const gapHeightMm = (bandBot - bandTop) / pxPerMm;
			if (gapHeightMm > 1.5) {
				const topX = curve.xByRow[bandTop] ?? minPt.x;
				const botX = curve.xByRow[bandBot] ?? minPt.x;
				su = { x: topX, y: bandTop };
				sl = { x: botX, y: bandBot };
				lipsClosed = false;
			} else {
				su = { x: minPt.x, y: minPt.y };
				sl = { x: minPt.x, y: minPt.y };
				lipsClosed = true;
			}
		}
	}

	throwIfAborted(options?.signal);

	// 4. Mp (Me'): most inferior silhouette point within 25 mm of skeletal Me.
	const mpTolPx = mm(options?.mpToleranceMm ?? SOFT_TISSUE_SLAB_DEFAULTS.mpToleranceMm);
	let mp: Point2D | null = null;
	if (isFinitePoint2D(boneAnchors.Me)) {
		const me = boneAnchors.Me;
		const silMask = options?.silhouetteMask;
		if (silMask && silMask.length >= curve.width * curve.height) {
			const yLo = clamp(Math.floor(me.y - mpTolPx), 0, curve.height - 1);
			const yHi = clamp(Math.ceil(me.y + mpTolPx), 0, curve.height - 1);
			const xLo = clamp(Math.floor(me.x - mpTolPx), 0, curve.width - 1);
			const xHi = clamp(Math.ceil(me.x + mpTolPx), 0, curve.width - 1);
			let bestY = -1;
			let bestXDist = Number.POSITIVE_INFINITY;
			let foundCount = 0;
			for (let y = yHi; y >= yLo; y--) {
				const row = y * curve.width;
				let rowHit = false;
				for (let x = xLo; x <= xHi; x++) {
					if ((silMask[row + x] ?? 0) !== 1) continue;
					const d = Math.hypot(x - me.x, y - me.y);
					if (d > mpTolPx) continue;
					foundCount += 1;
					const xDist = Math.abs(x - me.x);
					if (y > bestY || (y === bestY && xDist < bestXDist)) {
						bestY = y;
						bestXDist = xDist;
						mp = { x, y };
						rowHit = true;
					}
				}
				if (rowHit && foundCount >= SOFT_TISSUE_SLAB_DEFAULTS.minWindowPoints) break;
			}
			if (foundCount < SOFT_TISSUE_SLAB_DEFAULTS.minWindowPoints) mp = null;
		} else {
			const yLo = clamp(Math.floor(me.y - mpTolPx), 0, curve.height - 1);
			const yHi = clamp(Math.ceil(me.y + mpTolPx), 0, curve.height - 1);
			let valid = 0;
			let best: Point2D | null = null;
			for (let y = yLo; y <= yHi; y++) {
				const xv = curve.xByRow[y] ?? Number.NaN;
				if (!Number.isFinite(xv)) continue;
				if (Math.hypot(xv - me.x, y - me.y) <= mpTolPx) {
					valid += 1;
					best = { x: xv, y };
				}
			}
			if (valid >= SOFT_TISSUE_SLAB_DEFAULTS.minWindowPoints) mp = best;
		}
	}

	// 5. Gp (Gn'): projection along outward anterior-inferior bisector of Pog -> Me (up to 25.0 mm).
	const gpMaxPx = mm(options?.gpOffsetMm ?? SOFT_TISSUE_SLAB_DEFAULTS.gpOffsetMm);
	let gp: Point2D | null = null;
	if (isFinitePoint2D(boneAnchors.Pog) && isFinitePoint2D(boneAnchors.Me)) {
		const pog = boneAnchors.Pog;
		const me = boneAnchors.Me;
		const segDx = me.x - pog.x;
		const segDy = me.y - pog.y;
		const segLen = Math.hypot(segDx, segDy);
		if (segLen >= 1e-6) {
			// Outward normal perpendicular to Pog->Me pointing anteriorly (with downward bias).
			let bx = -segDy / segLen;
			let by = segDx / segLen;
			if (bx * antSign < 0) {
				bx = -bx;
				by = -by;
			}
			if (by < 0) {
				bx = (bx + antSign) * 0.5;
				by = (by + 1) * 0.5;
			}
			const bLen = Math.hypot(bx, by);
			if (bLen >= 1e-6) {
				bx /= bLen;
				by /= bLen;
				const midX = (pog.x + me.x) * 0.5;
				const midY = (pog.y + me.y) * 0.5;
				const yLo = clamp(Math.floor(Math.min(pog.y, me.y) - mm(4)), 0, curve.height - 1);
				const yHi = clamp(Math.ceil(Math.max(pog.y, me.y) + gpMaxPx), 0, curve.height - 1);
				let valid = 0;
				let bestScore = Number.POSITIVE_INFINITY;
				let bestPt: Point2D | null = null;
				for (let y = yLo; y <= yHi; y++) {
					const xv = curve.xByRow[y] ?? Number.NaN;
					if (!Number.isFinite(xv)) continue;
					valid += 1;
					const rx = xv - midX;
					const ry = y - midY;
					const along = rx * bx + ry * by;
					if (along < 0 || along > gpMaxPx) continue;
					const perp = Math.abs(rx * -by + ry * bx);
					if (perp < bestScore) {
						bestScore = perp;
						bestPt = { x: xv, y };
					}
				}
				if (valid >= SOFT_TISSUE_SLAB_DEFAULTS.minWindowPoints && bestPt && bestScore <= mm(4)) {
					gp = bestPt;
				}
			}
		}
	}

	throwIfAborted(options?.signal);

	// 6. Cv (cervical point C, Legan–Burstone): trace up to 45 mm at 0.5 mm step, min 10 valid points, argmax chord distance.
	const cvMaxMm =
		options?.cervicalMaxMm !== undefined && Number.isFinite(options.cervicalMaxMm) && options.cervicalMaxMm > 0
			? options.cervicalMaxMm
			: SOFT_TISSUE_SLAB_DEFAULTS.cervicalMaxMm;
	const cvStepMm =
		options?.cervicalStepMm !== undefined && Number.isFinite(options.cervicalStepMm) && options.cervicalStepMm > 0
			? options.cervicalStepMm
			: SOFT_TISSUE_SLAB_DEFAULTS.cervicalStepMm;
	const cvMaxPx = mm(cvMaxMm);
	const cvStepPx = Math.max(0.5, mm(cvStepMm));
	let cv: Point2D | null = null;
	const cvStart = mp ?? primary.Pog_prime ?? boneAnchors.Me;

	if (isFinitePoint2D(cvStart)) {
		const trace: Point2D[] = [];
		const silMask = options?.silhouetteMask;
		if (silMask && silMask.length >= curve.width * curve.height) {
			// Walk posteriorly from Mp along the inferior-most neck contour of the 2D binary silhouette.
			const steps = Math.floor(cvMaxPx / cvStepPx);
			for (let i = 0; i <= steps; i++) {
				const cx = Math.round(cvStart.x - antSign * i * cvStepPx);
				if (cx < 0 || cx >= curve.width) break;
				let lowestY = -1;
				for (let y = curve.height - 1; y >= Math.max(0, Math.floor(cvStart.y - mm(8))); y--) {
					if ((silMask[y * curve.width + cx] ?? 0) === 1) {
						lowestY = y;
						break;
					}
				}
				if (lowestY < 0) continue;
				if (Math.hypot(cx - cvStart.x, lowestY - cvStart.y) > cvMaxPx) break;
				trace.push({ x: cx, y: lowestY });
			}
		} else {
			// Sample 1D anterior-most profile curve downward/posteriorly from start point at ~0.5 mm step.
			const maxSteps = Math.max(12, Math.floor((curve.height - 1 - cvStart.y) / cvStepPx));
			for (let i = 0; i <= maxSteps; i++) {
				const y = Math.round(cvStart.y + i * cvStepPx);
				if (y < 0 || y >= curve.height) break;
				const xv = curve.xByRow[y] ?? Number.NaN;
				if (!Number.isFinite(xv)) continue;
				if (Math.hypot(xv - cvStart.x, y - cvStart.y) > cvMaxPx) break;
				trace.push({ x: xv, y });
			}
		}

		if (trace.length >= SOFT_TISSUE_SLAB_DEFAULTS.cervicalMinPoints) {
			const p0 = trace[0];
			const p1 = trace[trace.length - 1];
			if (p0 && p1) {
				const dx = p1.x - p0.x;
				const dy = p1.y - p0.y;
				const chordLen = Math.hypot(dx, dy);
				if (chordLen >= 1e-6) {
					// Normal pointing superior-posteriorly into the submental/cervical angle.
					let nx = -dy / chordLen;
					let ny = dx / chordLen;
					if (nx * antSign > 0) {
						nx = -nx;
						ny = -ny;
					}
					let bestDist = 0;
					let bestPt: Point2D | null = null;
					for (let i = 1; i < trace.length - 1; i++) {
						const pt = trace[i];
						if (!pt) continue;
						const perp = (pt.x - p0.x) * nx + (pt.y - p0.y) * ny;
						if (perp > bestDist) {
							bestDist = perp;
							bestPt = pt;
						}
					}
					if (bestPt && bestDist > 0.5) {
						cv = bestPt;
					}
				}
			}
		}
	}

	const detectedCount = [gs, asPt, su, sl, mp, gp, cv].filter((p) => p !== null).length;
	if (!gs) doubtReasonsRu.push("Не удалось определить точку глабеллы (Gs) над переносицей.");
	if (!cv) doubtReasonsRu.push("Недостаточно точек контура шеи для расчёта шейной точки (Cv).");

	return {
		Gs: gs,
		As: asPt,
		Su: su,
		Sl: sl,
		Mp: mp,
		Gp: gp,
		Cv: cv,
		detectedCount,
		lipsClosed,
		doubtReasonsRu,
	};
}
