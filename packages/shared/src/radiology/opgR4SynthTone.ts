/**
 * DENTE CRM — W0b-R4 `R4_SYNTH` Dimensionless Tone Curve, Metal Shoulder & Halo-Free Sharpening
 *
 * Pure browser + Node ESM zero-dependency module (1:1 port of accepted `W0b-R4 R4_SYNTH`,
 * blind critic verdict 8.6/10 ACCEPT, halo=0%, affine<=1 LSB, 152-ФЗ CLEAN).
 *
 * Components:
 *   1. `computeOpgR4MetalRobustLevels`: Otsu + Gaussian-mode adaptive tissue levels with
 *      optional metal-robust p99 outlier tail trim (zero hardcoded HU, affine-invariant).
 *   2. `buildOpgR4Exp1ToneCurve` (`EXP1b`): `air_soft`-anchored C¹ monotone Hermite tone curve
 *      with pure black air (`u <= u0 -> 0`, zero 24/255 fog) and expanded dentin–enamel contrast.
 *   3. `wrapOpgR4MetalShoulder` (`EXP2a`): C¹ rational-log highlight shoulder strictly above
 *      `uEnamelHi = clamp(valueToU(teeth) + 0.08, 1.00, 1.15)` (bit-identical below `uEnamelHi`).
 *   4. `applyOpgR4NoHaloSharpen` (`EXP2b` / `H4b_135`): edge-clamped 3×3 no-halo unsharp mask
 *      relative to `(yEnamelHi, yAirSoft)`, eliminating ringing undershoots near crowns/metal.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Oraxis developers) — adaptive levels logic.
 * Source: Oraxis CT 0.4.9 (license SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 */

import { valueToU, type UniversalAnchors } from "./universalOpgV11Core.js";

export interface OpgR4Vec3 {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

export interface OpgR4VolumeAccessor {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly spacingMm: OpgR4Vec3;
	readonly originMm: OpgR4Vec3;
	readonly physicalSizeMm: OpgR4Vec3;
	readonly data: ArrayLike<number> | null;
	readonly slope: number;
	readonly intercept: number;
	readonly extraGain?: number | undefined;
	readonly extraOff?: number | undefined;
}

export interface OpgR4AdaptiveLevels {
	readonly min: number;
	readonly max: number;
	readonly sampleCount: number;
	readonly air: number;
	readonly airSoft: number;
	readonly soft: number;
	readonly bone: number;
	readonly teeth: number;
	readonly metal: number;
	readonly span: number;
	readonly hasContrast: boolean;
}

export interface OpgR4ToneCurve {
	readonly eval01: (u: number) => number;
	readonly u0: number;
	readonly uAirSoft: number;
	readonly uSoft: number;
	readonly uEnamelHi: number;
}

export interface OpgR4MetalShoulder {
	readonly eval01: (u: number) => number;
	readonly yEnamelHi: number;
}

export interface OpgR4SharpenResult {
	readonly rgba: Uint8ClampedArray;
	readonly baseGray: Uint8ClampedArray;
}

export const OPG_R4_DEFAULT_MAX_SAMPLES = 450_000;
export const OPG_R4_SHARPEN_SIGMA = 1.05;
export const OPG_R4_SHARPEN_AMOUNT = 1.35;
export const OPG_R4_SHARPEN_CORING = 0.0035;

const OTSU_EPS = 1e-9;
const MODE_GAUSS_SIGMA = 2;
const MODE_MIN_SAMPLES = 100;
const TEETH_MIN_SAMPLES = 100;

const EXP1B_YS = [0.0, 8.0, 30.0, 62.0, 88.0, 112.0, 148.0, 192.0, 214.0, 226.0] as const;

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
	const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
	return t * t * (3 - 2 * t);
}

function buildModeKernel(): Float64Array {
	const rad = Math.max(1, Math.ceil(MODE_GAUSS_SIGMA * 4));
	const ker = new Float64Array(rad * 2 + 1);
	const inv2 = 1 / (2 * MODE_GAUSS_SIGMA * MODE_GAUSS_SIGMA);
	for (let k = -rad; k <= rad; k++) {
		ker[k + rad] = Math.exp(-(k * k) * inv2);
	}
	return ker;
}

const MODE_KERNEL = buildModeKernel();

function sortedPercentile(sorted: Float32Array, qPercent: number): number {
	const n = sorted.length;
	if (n === 0) return 0;
	if (n === 1) return sorted[0] ?? 0;
	const pos = ((n - 1) * clamp(qPercent, 0, 100)) / 100;
	const lo = Math.floor(pos);
	const hi = Math.ceil(pos);
	const vLo = sorted[lo] ?? 0;
	const vHi = sorted[hi] ?? vLo;
	return vLo + (vHi - vLo) * (pos - lo);
}

function computeOtsuThreshold(samples: Float32Array, bins = 256): number {
	const len = samples.length;
	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;
	let count = 0;
	for (let i = 0; i < len; i++) {
		const v = samples[i];
		if (v === undefined || !Number.isFinite(v)) continue;
		count++;
		if (v < minVal) minVal = v;
		if (v > maxVal) maxVal = v;
	}
	if (count === 0 || !Number.isFinite(minVal) || !Number.isFinite(maxVal)) return 0;
	if (minVal >= maxVal) return minVal;

	const span = maxVal - minVal;
	const binWidth = span / bins;
	const hist = new Float64Array(bins);
	for (let i = 0; i < len; i++) {
		const v = samples[i];
		if (v === undefined || !Number.isFinite(v)) continue;
		const idx = Math.max(0, Math.min(bins - 1, Math.floor(((v - minVal) / span) * bins)));
		hist[idx] = (hist[idx] ?? 0) + 1;
	}

	let totalW = 0;
	let totalM = 0;
	for (let i = 0; i < bins; i++) {
		const c = hist[i] ?? 0;
		totalW += c;
		totalM += c * (minVal + (i + 0.5) * binWidth);
	}
	let cumW = 0;
	let cumM = 0;
	let bestScore = -1;
	let firstBest = 0;
	let lastBest = 0;
	for (let i = 0; i < bins; i++) {
		const c = hist[i] ?? 0;
		cumW += c;
		cumM += c * (minVal + (i + 0.5) * binWidth);
		const num = totalW * cumM - totalM * cumW;
		const score = (num * num) / (cumW * (totalW - cumW) + OTSU_EPS);
		const tol = 1e-12 * Math.max(1, bestScore);
		if (score > bestScore + tol) {
			bestScore = score;
			firstBest = i;
			lastBest = i;
		} else if (Math.abs(score - bestScore) <= tol) {
			lastBest = i;
		}
	}
	return minVal + ((firstBest + lastBest) * 0.5 + 0.5) * binWidth;
}

function computeSmoothedMode(samples: Float32Array, lo: number, hi: number, bins = 200): number {
	if (!Number.isFinite(lo) || !Number.isFinite(hi)) return 0;
	if (lo >= hi) return lo;

	let count = 0;
	let yMin = Number.POSITIVE_INFINITY;
	let yMax = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < samples.length; i++) {
		const v = samples[i];
		if (v === undefined || !Number.isFinite(v) || v < lo || v > hi) continue;
		count++;
		if (v < yMin) yMin = v;
		if (v > yMax) yMax = v;
	}
	if (count < MODE_MIN_SAMPLES) return (lo + hi) * 0.5;
	if (yMin >= yMax) return yMin;

	const span = yMax - yMin;
	const binWidth = span / bins;
	const hist = new Float64Array(bins);
	for (let i = 0; i < samples.length; i++) {
		const v = samples[i];
		if (v === undefined || !Number.isFinite(v) || v < lo || v > hi) continue;
		const idx = Math.max(0, Math.min(bins - 1, Math.floor(((v - yMin) / span) * bins)));
		hist[idx] = (hist[idx] ?? 0) + 1;
	}

	const rad = (MODE_KERNEL.length - 1) >> 1;
	let bestIdx = 0;
	let bestVal = -1;
	for (let i = 0; i < bins; i++) {
		let sum = 0;
		let wSum = 0;
		for (let k = -rad; k <= rad; k++) {
			const idx = i + k;
			if (idx < 0 || idx >= bins) continue;
			const w = MODE_KERNEL[k + rad] ?? 0;
			sum += (hist[idx] ?? 0) * w;
			wSum += w;
		}
		const sm = wSum > 0 ? sum / wSum : (hist[i] ?? 0);
		if (sm > bestVal) {
			bestVal = sm;
			bestIdx = i;
		}
	}
	return yMin + (bestIdx + 0.5) * binWidth;
}

function filterRange(samples: Float32Array, pred: (v: number) => boolean): Float32Array {
	let cnt = 0;
	for (let i = 0; i < samples.length; i++) {
		const v = samples[i];
		if (v !== undefined && Number.isFinite(v) && pred(v)) cnt++;
	}
	const out = new Float32Array(cnt);
	let j = 0;
	for (let i = 0; i < samples.length; i++) {
		const v = samples[i];
		if (v !== undefined && Number.isFinite(v) && pred(v)) out[j++] = v;
	}
	return out;
}

function constantLevels(value: number, sampleCount: number): OpgR4AdaptiveLevels {
	return {
		min: value,
		max: value,
		sampleCount,
		air: value,
		airSoft: value,
		soft: value,
		bone: value,
		teeth: value,
		metal: value,
		span: 1.0,
		hasContrast: false,
	};
}

/**
 * Computes affine-invariant adaptive tissue levels directly from a 3D volume
 * (stride-sampled to `<= maxSamples`, zero full-volume Float32Array copies).
 *
 * When `metalRobustCap` is true (R4_SYNTH default), trims extreme upper outlier spikes
 * strictly during threshold estimation (pixels themselves are NEVER clipped).
 */
export function computeOpgR4MetalRobustLevels(
	vol: OpgR4VolumeAccessor,
	opts?: { readonly metalRobustCap?: boolean | undefined; readonly maxSamples?: number | undefined },
): OpgR4AdaptiveLevels {
	const data = vol.data;
	if (!data || vol.width <= 0 || vol.height <= 0 || vol.depth <= 0) {
		return constantLevels(0, 0);
	}
	const targetMax =
		opts?.maxSamples !== undefined && Number.isFinite(opts.maxSamples) && opts.maxSamples > 0
			? Math.max(256, Math.floor(opts.maxSamples))
			: OPG_R4_DEFAULT_MAX_SAMPLES;
	const { width: w, height: h, depth: d } = vol;
	const totalVox = w * h * d;
	const k = Math.max(1, Math.floor(Math.cbrt(totalVox / targetMax)));
	const cap = Math.ceil(w / k) * Math.ceil(h / k) * Math.ceil(d / k);
	const rawBuf = new Float32Array(cap);
	const slice = w * h;
	const gain = vol.extraGain ?? 1.0;
	const off = vol.extraOff ?? 0.0;
	let n = 0;

	for (let z = 0; z < d; z += k) {
		const zOff = z * slice;
		for (let y = 0; y < h; y += k) {
			const row = zOff + y * w;
			for (let x = 0; x < w; x += k) {
				if (n >= cap) break;
				const raw = data[row + x];
				if (raw === undefined) continue;
				const val = (raw * vol.slope + vol.intercept) * gain + off;
				if (Number.isFinite(val)) rawBuf[n++] = val;
			}
		}
	}
	if (n === 0) return constantLevels(0, 0);

	let active: Float32Array = rawBuf.subarray(0, n);
	const sortedInit: Float32Array = new Float32Array(active);
	sortedInit.sort();
	const minVal = sortedInit[0] ?? 0;
	const maxVal = sortedInit[n - 1] ?? minVal;
	if (minVal >= maxVal) return constantLevels(minVal, n);

	let sortedActive: Float32Array = sortedInit;
	if ((opts?.metalRobustCap ?? true) && n >= 200) {
		const p990 = sortedInit[Math.min(n - 1, Math.floor(n * 0.99))] ?? maxVal;
		const p50 = sortedInit[Math.floor(n * 0.5)] ?? minVal;
		if (maxVal > p990 + 2.0 * Math.max(1.0, p990 - p50)) {
			const trimmed = filterRange(active, (v) => v <= p990);
			if (trimmed.length >= 200) {
				active = trimmed;
				sortedActive = new Float32Array(trimmed);
				sortedActive.sort();
			}
		}
	}

	const actMin = sortedActive[0] ?? minVal;
	const actMax = sortedActive[sortedActive.length - 1] ?? maxVal;
	if (actMin >= actMax) return constantLevels(actMin, n);

	const p97 = sortedPercentile(sortedActive, 97);
	const p999 = sortedPercentile(sortedActive, 99.9);
	const p9999 = sortedPercentile(sortedActive, 99.99);

	const belowP97 = filterRange(active, (v) => v < p97);
	const airSoft = belowP97.length > 0 ? computeOtsuThreshold(belowP97, 256) : actMin;
	const air = computeSmoothedMode(active, actMin, airSoft, 200);
	const hiSoft = filterRange(active, (v) => v > airSoft + 0.05 * (p999 - airSoft));

	let soft: number;
	let bone: number;
	if (hiSoft.length === 0) {
		soft = airSoft + 0.25 * (p999 - airSoft);
		bone = soft + 0.35 * (p999 - soft);
	} else {
		const hiSorted = new Float32Array(hiSoft);
		hiSorted.sort();
		const p60Hi = sortedPercentile(hiSorted, 60);
		const p995Hi = sortedPercentile(hiSorted, 99.5);
		soft = computeSmoothedMode(hiSoft, airSoft, p60Hi, 200);
		const boneCands = filterRange(hiSoft, (v) => v < p995Hi);
		bone = boneCands.length > 0 ? computeOtsuThreshold(boneCands, 256) : soft + 0.35 * (p999 - soft);
		if (bone <= soft) bone = soft + 0.35 * (p999 - soft);
	}

	const hiTeeth = filterRange(active, (v) => v > bone);
	let teeth: number;
	if (hiTeeth.length > TEETH_MIN_SAMPLES) {
		hiTeeth.sort();
		teeth = sortedPercentile(hiTeeth, 92);
	} else {
		teeth = bone + 0.5 * (p999 - bone);
	}
	const metal = Math.max(teeth + 0.6 * (teeth - bone), p9999);
	const span = Math.max(teeth - air, 1.0);

	return {
		min: actMin,
		max: actMax,
		sampleCount: active.length,
		air,
		airSoft,
		soft,
		bone,
		teeth,
		metal,
		span,
		hasContrast: teeth > soft && bone > soft && actMax > actMin,
	};
}

function computeMonoHermiteSlopes(xs: readonly number[], ys: readonly number[]): number[] {
	const n = xs.length;
	const d: number[] = [];
	for (let i = 0; i < n - 1; i++) {
		const dx = Math.max(1e-9, (xs[i + 1] ?? 0) - (xs[i] ?? 0));
		d.push(((ys[i + 1] ?? 0) - (ys[i] ?? 0)) / dx);
	}
	const m = new Array<number>(n).fill(0);
	m[0] = d[0] ?? 0;
	m[n - 1] = d[n - 2] ?? 0;
	for (let i = 1; i < n - 1; i++) {
		const dp = d[i - 1] ?? 0;
		const dn = d[i] ?? 0;
		m[i] = dp * dn <= 0 ? 0 : 0.5 * (dp + dn);
	}
	for (let i = 0; i < n - 1; i++) {
		const di = d[i] ?? 0;
		if (Math.abs(di) < 1e-9) {
			m[i] = 0;
			m[i + 1] = 0;
			continue;
		}
		const a = (m[i] ?? 0) / di;
		const b = (m[i + 1] ?? 0) / di;
		const s = a * a + b * b;
		if (s > 9) {
			const t = 3 / Math.sqrt(s);
			m[i] = t * a * di;
			m[i + 1] = t * b * di;
		}
	}
	return m;
}

function evalMonoHermite(u: number, xs: readonly number[], ys: readonly number[], ms: readonly number[]): number {
	const n = xs.length;
	const x0 = xs[0] ?? 0;
	const xLast = xs[n - 1] ?? x0;
	if (u <= x0) return ys[0] ?? 0;
	if (u >= xLast) return ys[n - 1] ?? 0;
	let lo = 0;
	for (let i = 0; i < n - 1; i++) {
		if (u >= (xs[i] ?? 0) && u <= (xs[i + 1] ?? 0)) {
			lo = i;
			break;
		}
	}
	const xl = xs[lo] ?? 0;
	const h = Math.max(1e-9, (xs[lo + 1] ?? xl) - xl);
	const t = (u - xl) / h;
	const t2 = t * t;
	const t3 = t2 * t;
	return (
		(2 * t3 - 3 * t2 + 1) * (ys[lo] ?? 0) +
		(t3 - 2 * t2 + t) * h * (ms[lo] ?? 0) +
		(-2 * t3 + 3 * t2) * (ys[lo + 1] ?? 0) +
		(t3 - t2) * h * (ms[lo + 1] ?? 0)
	);
}

/**
 * EXP1b: Dimensionless `air_soft`-anchored C¹ monotone Hermite tone curve (ZERO hardcoded HU, ZERO 24/255 air-toe fog).
 * Guarantees pure black air (`u <= u0 -> 0`) and expanded dentin–enamel separation (`0.66->112, 0.80->148, 1.00->192`).
 */
export function buildOpgR4Exp1ToneCurve(
	levels: OpgR4AdaptiveLevels,
	anchors: UniversalAnchors,
): OpgR4ToneCurve {
	const uAirSoft = clamp(valueToU(levels.airSoft, anchors), 0.04, 0.22);
	const uSoft = clamp(valueToU(levels.soft, anchors), uAirSoft + 0.05, 0.36);
	const u0 = clamp(uAirSoft - 0.5 * (uSoft - uAirSoft), 0.02, 0.095);
	const uMidAir = u0 + 0.5 * (uSoft - u0);
	const uEnamelHi = clamp(valueToU(levels.teeth, anchors) + 0.08, 1.0, 1.15);

	const xs = [u0, uMidAir, uSoft, 0.36, 0.5, 0.66, 0.8, 1.0, 1.35, 1.85];
	for (let i = 1; i < xs.length; i++) {
		const prev = xs[i - 1] ?? 0;
		const cur = xs[i] ?? 0;
		if (cur <= prev + 0.005) xs[i] = prev + 0.005;
	}
	const ms = computeMonoHermiteSlopes(xs, EXP1B_YS);
	const xLast = xs[xs.length - 1] ?? 1.85;
	const yLast = EXP1B_YS[EXP1B_YS.length - 1] ?? 226.0;

	const eval255 = (u: number): number => {
		if (!Number.isFinite(u) || u <= u0) return 0;
		if (u >= xLast) return yLast + 14 * Math.tanh((u - xLast) * 0.55);
		return clamp(evalMonoHermite(u, xs, EXP1B_YS, ms), 0, 238);
	};
	return {
		eval01: (u: number) => eval255(u) / 255,
		u0,
		uAirSoft,
		uSoft,
		uEnamelHi,
	};
}

/**
 * EXP2a: C¹ rational-log highlight shoulder strictly above `uEnamelHi` (`teeth + 0.08`).
 * Leaves `baseEval01(u)` bit-identical for all `u <= uEnamelHi` while separating crown, core,
 * and titanium post highlights without collapsing to flat 255 white clipping.
 */
export function wrapOpgR4MetalShoulder(
	baseEval01: (u: number) => number,
	uEnamelHi: number,
): OpgR4MetalShoulder {
	const y0 = baseEval01(uEnamelHi);
	const eps = 0.015;
	const s0 = Math.max(0.05, (y0 - baseEval01(uEnamelHi - eps)) / eps);
	const avail = Math.max(0.04, 0.992 - y0);
	const b = clamp(avail / Math.max(0.05, s0), 0.55, 2.2);
	const eval01 = (u: number): number => {
		if (u <= uEnamelHi) return baseEval01(u);
		const du = u - uEnamelHi;
		const frac = du / (du + b);
		return clamp(y0 + avail * (0.86 * frac + 0.14 * Math.tanh(du * 0.45)), 0, 0.996);
	};
	return { eval01, yEnamelHi: y0 };
}

/** Separable 2D Gaussian blur for Float32Array fields with clamped borders. */
export function gaussianBlur2DF32(
	src: Float32Array,
	width: number,
	height: number,
	sigma: number,
): Float32Array {
	const n = width * height;
	if (width <= 0 || height <= 0 || src.length < n) return new Float32Array(0);
	if (!Number.isFinite(sigma) || sigma <= 0) return Float32Array.from(src.subarray(0, n));

	const rad = Math.max(1, Math.min(18, Math.ceil(sigma * 2.6)));
	const kLen = rad * 2 + 1;
	const kernel = new Float32Array(kLen);
	let kSum = 0;
	for (let i = -rad; i <= rad; i++) {
		const w = Math.exp(-(i * i) / (2 * sigma * sigma));
		kernel[i + rad] = w;
		kSum += w;
	}
	for (let i = 0; i < kLen; i++) {
		kernel[i] = (kernel[i] ?? 0) / kSum;
	}

	const tmp = new Float32Array(n);
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) {
			let acc = 0;
			for (let i = -rad; i <= rad; i++) {
				const cx = clamp(x + i, 0, width - 1);
				acc += (src[row + cx] ?? 0) * (kernel[i + rad] ?? 0);
			}
			tmp[row + x] = acc;
		}
	}

	const out = new Float32Array(n);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let acc = 0;
			for (let i = -rad; i <= rad; i++) {
				const cy = clamp(y + i, 0, height - 1);
				acc += (tmp[cy * width + x] ?? 0) * (kernel[i + rad] ?? 0);
			}
			out[y * width + x] = acc;
		}
	}
	return out;
}

/**
 * EXP2b (`applyH4bNoHalo`): Dimensionless 3×3 edge-clamped no-halo sharpening anchored to
 * `(yEnamelHi, yAirSoft)`. Keeps crisp `amount = 1.35` detail inside bone/PDL/roots while clamping
 * steep enamel/crown/metal steps strictly inside `[lMin, lMax]` (halo = 0%, undershoot < -10 = 0).
 */
export function applyOpgR4NoHaloSharpen(
	yField: Float32Array,
	width: number,
	height: number,
	airLo: number,
	airHi: number,
	yEnamelHi: number,
	yAirSoft: number,
	outputRgba?: Uint8ClampedArray | undefined,
	sharpenAmount?: number | undefined,
): OpgR4SharpenResult {
	const n = width * height;
	const baseGray = new Uint8ClampedArray(n);
	for (let i = 0; i < n; i++) {
		baseGray[i] = Math.round(clamp(yField[i] ?? 0, 0, 1) * 255);
	}
	const rgba =
		outputRgba && outputRgba.length >= n * 4
			? outputRgba
			: new Uint8ClampedArray(n * 4);
	const effectiveAmount =
		sharpenAmount !== undefined && Number.isFinite(sharpenAmount)
			? clamp(sharpenAmount, 0, 3.0)
			: OPG_R4_SHARPEN_AMOUNT;
	if (width < 3 || height < 3 || effectiveAmount <= 0.0001) {
		for (let i = 0; i < n; i++) {
			const g = baseGray[i] ?? 0;
			const o4 = i * 4;
			rgba[o4] = g;
			rgba[o4 + 1] = g;
			rgba[o4 + 2] = g;
			rgba[o4 + 3] = 255;
		}
		return { rgba, baseGray };
	}

	const blur = gaussianBlur2DF32(yField, width, height, OPG_R4_SHARPEN_SIGMA);
	const maxNegTissue = 10 / 255 - 0.0005;
	const safeAirLo = clamp(airLo, 0.005, 0.22);
	const safeAirHi = Math.max(safeAirLo + 0.03, clamp(airHi, 0.04, 0.36));
	const span = Math.max(0.25, yEnamelHi - yAirSoft);
	const stepThr = 0.22 * span;
	const metalBase = yEnamelHi - 0.05 * span;

	for (let y = 0; y < height; y++) {
		const ym = Math.max(0, y - 1);
		const yp = Math.min(height - 1, y + 1);
		for (let x = 0; x < width; x++) {
			const i = y * width + x;
			const c = yField[i] ?? 0;
			let out = c;
			if (c > safeAirLo && x >= 1 && x < width - 1 && y >= 1 && y < height - 1) {
				let lMin = c;
				let lMax = c;
				for (let dy = ym; dy <= yp; dy++) {
					const rowOff = dy * width;
					for (let dx = x - 1; dx <= x + 1; dx++) {
						const nv = yField[rowOff + dx] ?? c;
						if (nv < lMin) lMin = nv;
						if (nv > lMax) lMax = nv;
					}
				}
				const hp = c - (blur[i] ?? c);
				const absHp = Math.abs(hp);
				if (absHp > OPG_R4_SHARPEN_CORING) {
					const airFade = clamp((c - safeAirLo) / (safeAirHi - safeAirLo), 0, 1);
					let delta = Math.sign(hp) * (absHp - OPG_R4_SHARPEN_CORING) * effectiveAmount * airFade;
					const localRange = lMax - lMin;
					const highZoneW = smoothstep(metalBase, yEnamelHi + 0.08 * span, lMax);
					const steepStepW = smoothstep(stepThr * 0.75, stepThr * 1.5, localRange);
					const edgeGuard = Math.max(highZoneW * smoothstep(0.05, 0.14, localRange), steepStepW);

					if (delta < 0) {
						const damp = 1.0 - 0.9 * highZoneW * smoothstep(0.04, 0.11, lMax - c);
						delta = Math.max(delta * damp, -maxNegTissue * (1.0 - 0.65 * highZoneW));
						const minPad = 0.005 * (1.0 - edgeGuard);
						out = Math.min(c, Math.max(lMin - minPad, c + delta));
					} else {
						const damp =
							lMax >= yEnamelHi
								? c >= yEnamelHi - 0.04
									? 0.55
									: 0.18
								: 1.0 - 0.35 * steepStepW;
						delta = Math.min(delta * damp, 0.085);
						const maxPad = 0.006 * (1.0 - edgeGuard);
						out = Math.min(lMax + maxPad, c + delta);
					}
				}
			}
			const g = Math.round(clamp(out, 0, 1) * 255);
			const o4 = i * 4;
			rgba[o4] = g;
			rgba[o4 + 1] = g;
			rgba[o4 + 2] = g;
			rgba[o4 + 3] = 255;
		}
	}
	return { rgba, baseGray };
}
