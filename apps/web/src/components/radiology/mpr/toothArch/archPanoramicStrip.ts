/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * archPanoramicStrip.ts — Uniform arch-spline sampling, adaptive dentine baseline (`percentile 88`),
 * Gaussian smoothing (`σ = 1.4`), and memory-bounded panoramic band strip extraction.
 */

import type { CbctVoxelVolume, Point2D } from "../../cbctMprMath";
import { computeAdaptiveTissueLevels, type AdaptiveTissueLevelsResult } from "../cbctHistogramLevels";
import { resolveAdaptiveMetalThresholdHu, type AdaptiveMetalLevelsInput } from "../cbctToothAxisSegmentation";
import { METAL_FACTOR } from "../cbctMetalGlareMath";

/** Fraction of `(p999 - soft)` below which `p99` represents dentine rather than a saturated metal cap. */
const DENTINE_P99_SATURATION_RATIO = 0.9;

/**
 * Derives affine-invariant `{ air: baseline, dentine }` levels from `computeAdaptiveTissueLevels`.
 * Anchors `air` at `soft` (0 HU soft-tissue water equivalent) rather than `-1000` HU air peak
 * because Oraxis `2.2 × dentine` is measured above soft-tissue zero (`0 + 2.2 × 1400 = 3080 HU`).
 * Returns `undefined` on degenerate flat / empty / non-finite volumes.
 */
export function deriveAdaptiveMetalBaselineLevels(
	levels: AdaptiveTissueLevelsResult | null | undefined,
): { readonly air: number; readonly dentine: number } | undefined {
	if (
		!levels ||
		levels.sampleCount < 8 ||
		!Number.isFinite(levels.min) ||
		!Number.isFinite(levels.max) ||
		levels.max <= levels.min ||
		!Number.isFinite(levels.soft) ||
		!Number.isFinite(levels.bone)
	) {
		return undefined;
	}
	const baseline = levels.soft;
	const p99 = levels.percentiles.p99;
	const p999 = levels.percentiles.p999;
	const spanToPeak = p999 - baseline;
	const useP99AsDentine =
		Number.isFinite(p99) &&
		Number.isFinite(p999) &&
		spanToPeak > 0 &&
		p99 > levels.bone &&
		(p99 - baseline) < DENTINE_P99_SATURATION_RATIO * spanToPeak;
	const dentine = useP99AsDentine ? p99 : levels.bone;
	if (!Number.isFinite(dentine) || dentine <= baseline) {
		return undefined;
	}
	return { air: baseline, dentine };
}

export const ARCH_FIELD_STEP_MM = 0.4;
export const ARCH_CUT_MAX_HEIGHT_MM = 14.0;
export const ARCH_SEAM_MAX_HEIGHT_MM = 21.0;
export const ARCH_AT7_HEIGHT_MM = 7.0;
export const ARCH_SEAM_SMOOTH_SIGMA = 1.4;
export const ARCH_ENAMEL_FACTOR = 1.15;
export const ARCH_EDGE_FACTOR = 0.76;
export const ARCH_STIFF_PENALTY = 0.22;
export const ARCH_BORDER_WEIGHT = 0.6;
export const ARCH_FALL_WEIGHT = 0.25;
export const ARCH_FAINT_WEIGHT = 0.15;
export const ARCH_SEAM_COST_WEIGHTS = {
	valley: 0.6,
	gradient: 0.4,
	metalEdge: 0.2,
} as const;
export const ARCH_DEFAULT_BAND_HALF_WIDTH_MM = 5.5;
export const ARCH_MAX_STRIP_CELLS = 180_000;
export const ARCH_DEFAULT_MIN_TOOTH_SPACING_MM = 3.6;
export const ARCH_DEFAULT_MAX_TOOTH_WIDTH_MM = 14.5;
export const ARCH_DEFAULT_MIN_SEGMENT_OCCUPANCY = 0.2;

export interface ArchSplineSample {
	readonly x: number;
	readonly y: number;
	readonly sMm: number;
	readonly tx: number;
	readonly ty: number;
	readonly nx: number;
	readonly ny: number;
}

export interface PanoramicStripOptions {
	readonly stepMm?: number | undefined;
	readonly bandHalfWidthMm?: number | undefined;
	readonly heightMm?: number | undefined;
	readonly cutMaxHeightMm?: number | undefined;
	readonly planeZMm?: number | undefined;
	readonly crownDirection?: "+z" | "-z" | undefined;
	readonly dentineHu?: number | null | undefined;
	readonly adaptiveLevels?: AdaptiveMetalLevelsInput | null | undefined;
	readonly metalThresholdHu?: number | null | undefined;
	readonly minToothHu?: number | undefined;
	readonly maxStripCells?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface PanoramicBandStrip {
	readonly cols: number;
	readonly rows: number;
	readonly colStepMm: number;
	readonly rowStepMm: number;
	readonly cutMaxRows: number;
	readonly zStartMm: number;
	readonly zStepMm: number;
	readonly bandHalfWidthMm: number;
	readonly crownDirection: "+z" | "-z";
	readonly dentineHuUsed: number;
	readonly metalThresholdHuUsed: number;
	readonly minToothHuUsed: number;
	readonly samples: readonly ArchSplineSample[];
	/** Clamped peak tooth/metal intensity per strip cell (`row * cols + col`). */
	readonly rawMaxHu: Float32Array;
	/** Non-metal clamped peak intensity (metal suppressed toward bone/dentine ceiling) for valley tracing. */
	readonly suppressedHu: Float32Array;
	/** Gaussian-smoothed (`σ = 1.4`) normalized strip intensity `[0..2+]`. */
	readonly smoothedNorm: Float32Array;
	/** Per-cell metal occupancy fraction `[0..1]`. */
	readonly metalFraction: Float32Array;
	/** Per-row adaptive dentine baseline (Oraxis `dentine_level`, percentile 88 smoothed). */
	readonly dentineByRow: Float32Array;
	/** Z coordinate (mm) of the intensity-weighted peak per column. */
	readonly peakZMmByCol: Float32Array;
	/** Labiolingual signed offset (mm) along local normal at intensity peak per column. */
	readonly peakNormalOffsetMmByCol: Float32Array;
}

function isFinitePoint2D(pt: Point2D | null | undefined): pt is Point2D {
	return Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

/**
 * Resamples an arbitrary 2D dental-arch polyline into uniform arc-length samples
 * with unit tangent `(tx, ty)` and outward normal `(nx, ny)`.
 */
export function sampleArchSplineUniform(
	points: readonly Point2D[],
	stepMm = ARCH_FIELD_STEP_MM,
): ArchSplineSample[] {
	const clean: Point2D[] = [];
	for (const pt of points) {
		if (!isFinitePoint2D(pt)) continue;
		const prev = clean[clean.length - 1];
		if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 1e-4) {
			clean.push({ x: pt.x, y: pt.y });
		}
	}
	if (clean.length < 2) return [];

	const cumArc: number[] = [0];
	let totalLen = 0;
	for (let i = 1; i < clean.length; i++) {
		const a = clean[i - 1];
		const b = clean[i];
		if (!a || !b) continue;
		totalLen += Math.hypot(b.x - a.x, b.y - a.y);
		cumArc.push(totalLen);
	}
	if (!Number.isFinite(totalLen) || totalLen < 1.0) return [];

	const safeStep = Number.isFinite(stepMm) && stepMm >= 0.1 ? stepMm : ARCH_FIELD_STEP_MM;
	const count = Math.max(2, Math.floor(totalLen / safeStep) + 1);
	const actualStep = totalLen / (count - 1);

	const rawPts: Array<{ x: number; y: number; sMm: number }> = [];
	let segIdx = 0;
	for (let k = 0; k < count; k++) {
		const targetS = k === count - 1 ? totalLen : k * actualStep;
		while (segIdx < clean.length - 2 && (cumArc[segIdx + 1] ?? 0) < targetS) {
			segIdx++;
		}
		const a = clean[segIdx] ?? { x: 0, y: 0 };
		const b = clean[segIdx + 1] ?? a;
		const s0 = cumArc[segIdx] ?? 0;
		const s1 = cumArc[segIdx + 1] ?? s0;
		const span = s1 - s0;
		const t = span > 1e-6 ? Math.max(0, Math.min(1, (targetS - s0) / span)) : 0;
		rawPts.push({
			x: a.x + (b.x - a.x) * t,
			y: a.y + (b.y - a.y) * t,
			sMm: targetS,
		});
	}

	let sumX = 0;
	let sumY = 0;
	for (const p of rawPts) {
		sumX += p.x;
		sumY += p.y;
	}
	const cx = sumX / rawPts.length;
	const cy = sumY / rawPts.length;

	let outwardVotes = 0;
	for (let k = 0; k < rawPts.length; k++) {
		const prev = rawPts[Math.max(0, k - 1)] ?? rawPts[0];
		const next = rawPts[Math.min(rawPts.length - 1, k + 1)] ?? rawPts[rawPts.length - 1];
		const cur = rawPts[k];
		if (!prev || !next || !cur) continue;
		const dx = next.x - prev.x;
		const dy = next.y - prev.y;
		const len = Math.hypot(dx, dy) || 1;
		const nx = -dy / len;
		const ny = dx / len;
		outwardVotes += nx * (cur.x - cx) + ny * (cur.y - cy);
	}
	const normalSign = outwardVotes >= 0 ? 1 : -1;

	const samples: ArchSplineSample[] = [];
	for (let k = 0; k < rawPts.length; k++) {
		const prev = rawPts[Math.max(0, k - 1)] ?? rawPts[0];
		const next = rawPts[Math.min(rawPts.length - 1, k + 1)] ?? rawPts[rawPts.length - 1];
		const cur = rawPts[k];
		if (!prev || !next || !cur) continue;
		const dx = next.x - prev.x;
		const dy = next.y - prev.y;
		const len = Math.hypot(dx, dy) || 1;
		const tx = dx / len;
		const ty = dy / len;
		samples.push({
			x: cur.x,
			y: cur.y,
			sMm: cur.sMm,
			tx,
			ty,
			nx: -ty * normalSign,
			ny: tx * normalSign,
		});
	}
	return samples;
}

function sampleTrilinearVolumeHu(volume: CbctVoxelVolume, wx: number, wy: number, wz: number): number {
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

function buildGaussianKernel1D(sigma: number): Float32Array {
	const safe = Number.isFinite(sigma) && sigma > 0 ? sigma : 0;
	if (safe < 0.05) return Float32Array.from([1]);
	const radius = Math.min(16, Math.max(1, Math.ceil(3.0 * safe)));
	const size = radius * 2 + 1;
	const kernel = new Float32Array(size);
	const inv = 1 / (2 * safe * safe);
	let sum = 0;
	for (let i = -radius; i <= radius; i++) {
		const w = Math.exp(-(i * i) * inv);
		kernel[i + radius] = w;
		sum += w;
	}
	if (sum > 0) {
		for (let i = 0; i < size; i++) {
			kernel[i] = (kernel[i] ?? 0) / sum;
		}
	}
	return kernel;
}

/**
 * Separable 2D Gaussian filter with clamped edge extension (`σ = 1.4` default).
 */
export function smoothStripGaussian2D(
	src: Float32Array,
	cols: number,
	rows: number,
	sigma = ARCH_SEAM_SMOOTH_SIGMA,
): Float32Array {
	const total = cols * rows;
	if (total <= 0 || src.length < total) return new Float32Array(0);
	const kernel = buildGaussianKernel1D(sigma);
	const radius = (kernel.length - 1) >> 1;
	if (radius === 0) return Float32Array.from(src);

	const tmp = new Float32Array(total);
	const dst = new Float32Array(total);

	for (let r = 0; r < rows; r++) {
		const rOff = r * cols;
		for (let c = 0; c < cols; c++) {
			let acc = 0;
			for (let k = -radius; k <= radius; k++) {
				const cc = Math.max(0, Math.min(cols - 1, c + k));
				acc += (src[rOff + cc] ?? 0) * (kernel[k + radius] ?? 0);
			}
			tmp[rOff + c] = acc;
		}
	}

	for (let r = 0; r < rows; r++) {
		const rOff = r * cols;
		for (let c = 0; c < cols; c++) {
			let acc = 0;
			for (let k = -radius; k <= radius; k++) {
				const rr = Math.max(0, Math.min(rows - 1, r + k));
				acc += (tmp[rr * cols + c] ?? 0) * (kernel[k + radius] ?? 0);
			}
			dst[rOff + c] = acc;
		}
	}
	return dst;
}

function computePercentile(values: readonly number[], pct: number): number {
	if (values.length === 0) return 0;
	const sorted = Float32Array.from(values).sort();
	const pos = Math.max(0, Math.min(1, pct / 100)) * (sorted.length - 1);
	const lo = Math.floor(pos);
	const hi = Math.min(sorted.length - 1, lo + 1);
	const frac = pos - lo;
	return (sorted[lo] ?? 0) * (1 - frac) + (sorted[hi] ?? 0) * frac;
}

/**
 * Extracts a compact memory-bounded panoramic band strip along `archPoints` for DP crown seam finding.
 * Row `0` always corresponds to the occlusal/crown edge; increasing row index moves apically toward roots.
 */
export function extractPanoramicBandStrip(
	volume: CbctVoxelVolume | null | undefined,
	archPoints: readonly Point2D[],
	options?: PanoramicStripOptions | undefined,
): PanoramicBandStrip | null {
	if (options?.signal?.aborted) return null;
	if (!volume || volume.isDisposed || !volume.data || !(volume.data instanceof Int16Array)) return null;
	const { width, height, depth } = volume.dimensions;
	if (width <= 0 || height <= 0 || depth <= 0) return null;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	if (!Number.isFinite(sx) || sx <= 0 || !Number.isFinite(sy) || sy <= 0 || !Number.isFinite(sz) || sz <= 0) {
		return null;
	}

	const maxCells =
		options?.maxStripCells !== undefined && Number.isFinite(options.maxStripCells) && options.maxStripCells >= 256
			? Math.floor(options.maxStripCells)
			: ARCH_MAX_STRIP_CELLS;

	const baseStep =
		options?.stepMm !== undefined && Number.isFinite(options.stepMm) && options.stepMm >= 0.2
			? options.stepMm
			: ARCH_FIELD_STEP_MM;
	const totalHeightMm =
		options?.heightMm !== undefined && Number.isFinite(options.heightMm) && options.heightMm >= 4.0
			? Math.min(ARCH_SEAM_MAX_HEIGHT_MM + 4.0, options.heightMm)
			: ARCH_SEAM_MAX_HEIGHT_MM;
	const cutMaxHeightMm =
		options?.cutMaxHeightMm !== undefined && Number.isFinite(options.cutMaxHeightMm) && options.cutMaxHeightMm >= 2.0
			? Math.min(totalHeightMm, options.cutMaxHeightMm)
			: Math.min(totalHeightMm, ARCH_CUT_MAX_HEIGHT_MM);

	let samples = sampleArchSplineUniform(archPoints, baseStep);
	if (samples.length < 4) return null;

	let rowStepMm = baseStep;
	let rows = Math.max(4, Math.round(totalHeightMm / rowStepMm) + 1);
	if (samples.length * rows > maxCells) {
		const scale = Math.sqrt((samples.length * rows) / maxCells);
		const adaptedStep = baseStep * scale * 1.05;
		samples = sampleArchSplineUniform(archPoints, adaptedStep);
		rowStepMm = adaptedStep;
		rows = Math.max(4, Math.round(totalHeightMm / rowStepMm) + 1);
		if (samples.length < 4) return null;
	}
	const cols = samples.length;
	const colStepMm = (samples[cols - 1]?.sMm ?? 0) / Math.max(1, cols - 1);

	const volMinZ = volume.originMm.z;
	const volMaxZ = volume.originMm.z + (depth - 1) * sz;
	const crownDirection: "+z" | "-z" = options?.crownDirection === "-z" ? "-z" : "+z";
	const defaultPlaneZ = volMinZ + (volMaxZ - volMinZ) * 0.5;
	const planeZMm =
		options?.planeZMm !== undefined && Number.isFinite(options.planeZMm)
			? options.planeZMm
			: defaultPlaneZ;

	const zStepMm = crownDirection === "+z" ? -rowStepMm : rowStepMm;
	const crownLeadMm = Math.min(totalHeightMm * 0.45, ARCH_AT7_HEIGHT_MM);
	const rawZStart = crownDirection === "+z" ? planeZMm + crownLeadMm : planeZMm - crownLeadMm;
	const zStartMm = Math.max(volMinZ, Math.min(volMaxZ, rawZStart));

	const bandHalfWidthMm =
		options?.bandHalfWidthMm !== undefined &&
		Number.isFinite(options.bandHalfWidthMm) &&
		options.bandHalfWidthMm >= 1.0
			? Math.min(10.0, options.bandHalfWidthMm)
			: ARCH_DEFAULT_BAND_HALF_WIDTH_MM;
	const normalStepMm = Math.max(0.5, Math.min(sx, sy) * 1.25);
	const normalSteps = Math.max(1, Math.round(bandHalfWidthMm / normalStepMm));

	const minToothHu =
		options?.minToothHu !== undefined && Number.isFinite(options.minToothHu)
			? options.minToothHu
			: 600;
	const hasExplicitDentine =
		options?.dentineHu !== undefined &&
		options?.dentineHu !== null &&
		Number.isFinite(options.dentineHu) &&
		options.dentineHu > 0;
	const hasExplicitMetal =
		options?.metalThresholdHu !== undefined &&
		options?.metalThresholdHu !== null &&
		Number.isFinite(options.metalThresholdHu);
	const hasExplicitAdaptive =
		options?.adaptiveLevels !== undefined &&
		options?.adaptiveLevels !== null &&
		Number.isFinite(options.adaptiveLevels.air) &&
		Number.isFinite(options.adaptiveLevels.dentine) &&
		options.adaptiveLevels.dentine > options.adaptiveLevels.air;

	let effectiveAdaptiveLevels: AdaptiveMetalLevelsInput | null | undefined = hasExplicitAdaptive
		? options?.adaptiveLevels
		: undefined;
	if (!hasExplicitDentine && !hasExplicitMetal && !hasExplicitAdaptive) {
		const adaptiveTissue = computeAdaptiveTissueLevels(volume.data, {
			dimensions: { width, height, depth },
			maxSamples: 32_000,
		});
		effectiveAdaptiveLevels = deriveAdaptiveMetalBaselineLevels(adaptiveTissue);
	}

	const fallbackDentine = options?.dentineHu ?? effectiveAdaptiveLevels?.dentine ?? 1350;
	const metalThresholdHu = resolveAdaptiveMetalThresholdHu(
		options?.dentineHu,
		options?.metalThresholdHu,
		effectiveAdaptiveLevels,
	);
	const dentineHuUsed = hasExplicitDentine
		? (options?.dentineHu ?? fallbackDentine)
		: effectiveAdaptiveLevels !== undefined && effectiveAdaptiveLevels !== null
			? effectiveAdaptiveLevels.dentine
			: Math.max(minToothHu + 250, Math.round(metalThresholdHu / METAL_FACTOR));

	const totalCells = cols * rows;
	const rawMaxHu = new Float32Array(totalCells);
	const suppressedHu = new Float32Array(totalCells);
	const metalFraction = new Float32Array(totalCells);
	const peakZMmByCol = new Float32Array(cols);
	const peakNormalOffsetMmByCol = new Float32Array(cols);

	const enamelCeilingHu = Math.min(metalThresholdHu - 50, Math.max(minToothHu + 900, dentineHuUsed * 1.75));
	const normBaseHu = Math.max(-200, minToothHu - 600);

	for (let c = 0; c < cols; c++) {
		if ((c & 15) === 0 && options?.signal?.aborted) return null;
		const sample = samples[c];
		if (!sample) continue;
		let bestColHu = -1024;
		let bestColZ = planeZMm;
		let bestColOff = 0;

		for (let r = 0; r < rows; r++) {
			const wz = zStartMm + r * zStepMm;
			const cellIdx = r * cols + c;
			if (wz < volMinZ || wz > volMaxZ) {
				rawMaxHu[cellIdx] = -1024;
				suppressedHu[cellIdx] = -1024;
				metalFraction[cellIdx] = 0;
				continue;
			}
			let maxRaw = -1024;
			let maxSuppressed = -1024;
			let metalHits = 0;
			let totalSamples = 0;
			let bestOffAtRow = 0;
			for (let ni = -normalSteps; ni <= normalSteps; ni++) {
				const offMm = ni * normalStepMm;
				const wx = sample.x + sample.nx * offMm;
				const wy = sample.y + sample.ny * offMm;
				const hu = sampleTrilinearVolumeHu(volume, wx, wy, wz);
				totalSamples++;
				if (hu > maxRaw) {
					maxRaw = hu;
					bestOffAtRow = offMm;
				}
				if (hu >= metalThresholdHu) {
					metalHits++;
					if (enamelCeilingHu > maxSuppressed) maxSuppressed = enamelCeilingHu;
				} else if (hu > maxSuppressed) {
					maxSuppressed = hu;
				}
			}
			rawMaxHu[cellIdx] = maxRaw;
			suppressedHu[cellIdx] = maxSuppressed;
			metalFraction[cellIdx] = totalSamples > 0 ? metalHits / totalSamples : 0;
			if (maxSuppressed > bestColHu) {
				bestColHu = maxSuppressed;
				bestColZ = wz;
				bestColOff = bestOffAtRow;
			}
		}

		peakZMmByCol[c] = bestColZ;
		peakNormalOffsetMmByCol[c] = bestColOff;
	}

	const dentineByRow = new Float32Array(rows);
	const rawRowDentine = new Float32Array(rows);
	for (let r = 0; r < rows; r++) {
		const rowVals: number[] = [];
		const rOff = r * cols;
		for (let c = 0; c < cols; c++) {
			const val = suppressedHu[rOff + c] ?? -1024;
			if (val >= minToothHu * 0.5) rowVals.push(val);
		}
		if (rowVals.length >= 200) {
			rawRowDentine[r] = Math.max(minToothHu, computePercentile(rowVals, 88));
		} else if (rowVals.length >= 8) {
			rawRowDentine[r] = Math.max(minToothHu, computePercentile(rowVals, 80));
		} else {
			rawRowDentine[r] = Math.max(minToothHu, fallbackDentine);
		}
	}
	const dentineKernel = buildGaussianKernel1D(ARCH_SEAM_SMOOTH_SIGMA);
	const dRadius = (dentineKernel.length - 1) >> 1;
	for (let r = 0; r < rows; r++) {
		let acc = 0;
		for (let k = -dRadius; k <= dRadius; k++) {
			const rr = Math.max(0, Math.min(rows - 1, r + k));
			acc += (rawRowDentine[rr] ?? dentineHuUsed) * (dentineKernel[k + dRadius] ?? 0);
		}
		dentineByRow[r] = Math.max(minToothHu, acc);
	}

	const normBuf = new Float32Array(totalCells);
	for (let r = 0; r < rows; r++) {
		const rOff = r * cols;
		const denom = Math.max(250, (dentineByRow[r] ?? dentineHuUsed) - normBaseHu);
		for (let c = 0; c < cols; c++) {
			const val = suppressedHu[rOff + c] ?? -1024;
			normBuf[rOff + c] = Math.max(0, Math.min(2.2, (val - normBaseHu) / denom));
		}
	}
	const smoothedNorm = smoothStripGaussian2D(normBuf, cols, rows, ARCH_SEAM_SMOOTH_SIGMA);
	const cutMaxRows = Math.max(2, Math.min(rows, Math.round(cutMaxHeightMm / rowStepMm) + 1));

	return {
		cols,
		rows,
		colStepMm,
		rowStepMm,
		cutMaxRows,
		zStartMm,
		zStepMm,
		bandHalfWidthMm,
		crownDirection,
		dentineHuUsed,
		metalThresholdHuUsed: metalThresholdHu,
		minToothHuUsed: minToothHu,
		samples,
		rawMaxHu,
		suppressedHu,
		smoothedNorm,
		metalFraction,
		dentineByRow,
		peakZMmByCol,
		peakNormalOffsetMmByCol,
	};
}
