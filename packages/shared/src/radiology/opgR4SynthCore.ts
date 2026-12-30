/**
 * DENTE CRM — W0b-R4 `R4_SYNTH` Geometry Core: Anterior Z-Tilt (`EXP3b`), Thin Gaussian Slab & Pipeline
 *
 * Pure browser + Node ESM zero-dependency module (1:1 port of accepted `W0b-R4 R4_SYNTH`,
 * 8.6/10 ACCEPT, foldCount===0 on 11/11 CTs at ±3.25mm & ±7.0mm, halo=0%, affine<=1 LSB, 152-ФЗ CLEAN).
 */

import {
	measureUniversalAnchorsFromVolume,
	valueToU,
	type UniversalAnchors,
} from "./universalOpgV11Core.js";
import {
	applyOpgR4NoHaloSharpen,
	buildOpgR4Exp1ToneCurve,
	computeOpgR4MetalRobustLevels,
	wrapOpgR4MetalShoulder,
	type OpgR4AdaptiveLevels,
	type OpgR4ToneCurve,
	type OpgR4VolumeAccessor,
} from "./opgR4SynthTone.js";

import {
	resampleOpgR4Polyline,
	sampleOpgR4VolumeValue,
	type OpgR4Point2D,
} from "./opgR4SynthArch.js";

export * from "./opgR4SynthTone.js";
export * from "./opgR4SynthArch.js";

export interface OpgR4BaseGeometry {
	readonly outW: number;
	readonly outH: number;
	readonly totalLen: number;
	readonly colPtX: Float64Array;
	readonly colPtY: Float64Array;
	readonly colNormX: Float64Array;
	readonly colNormY: Float64Array;
	readonly colZOffMm: Float64Array;
	readonly rowWorldZ: Float64Array;
	readonly volMinZ: number;
	readonly volMaxZ: number;
	readonly centerZMm: number;
	readonly incisorCol: number;
}

export interface OpgR4TiltField {
	readonly zMinMm: number;
	readonly zMaxMm: number;
	readonly dzMm: number;
	readonly nZ: number;
	readonly nS: number;
	/** Normal offset (mm) indexed by `[iz * nS + is]`. */
	readonly offMm: Float32Array;
	readonly minOffMm: number;
	readonly maxOffMm: number;
	readonly maxAngleDeg: number;
	readonly anteriorMeanTiltDeg: number;
	readonly molarMeanTiltDeg: number;
	readonly foldScale: number;
}

export interface OpgR4JacobianStats {
	readonly minJac: number;
	readonly foldCount: number;
	readonly maxKappa: number;
	readonly maxTurnDeg: number;
}

export interface OpgR4SynthOptions {
	readonly sigmaMm?: number | undefined;
	/** Optional per-column Gaussian slab σ (mm) for variable/adaptive focal trough rendering. */
	readonly colSigmaMm?: Float32Array | undefined;
	/** Optional continuous sharpening strength `[0..3]` (defaults to `OPG_R4_SHARPEN_AMOUNT = 1.35`). */
	readonly sharpenAmount?: number | undefined;
	readonly enableAnteriorTilt?: boolean | undefined;
	readonly archCenterXMm?: number | undefined;
	readonly archCenterYMm?: number | undefined;
	readonly levels?: OpgR4AdaptiveLevels | undefined;
	readonly anchors?: UniversalAnchors | undefined;
	readonly coarsePreview?: boolean | undefined;
	readonly invert?: boolean | undefined;
	readonly outputRgba?: Uint8ClampedArray | undefined;
	readonly scratchRawField?: Float32Array | undefined;
	readonly scratchYField?: Float32Array | undefined;
}

export interface OpgR4SynthResult {
	readonly rgba: Uint8ClampedArray;
	readonly baseGray: Uint8ClampedArray;
	readonly levels: OpgR4AdaptiveLevels;
	readonly anchors: UniversalAnchors;
	readonly toneCurve: OpgR4ToneCurve;
	readonly tilt: OpgR4TiltField | null;
	readonly sigmaMm: number;
}

export const OPG_R4_DEFAULT_SIGMA_MM = 1.5;

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

/** Raised-cosine front-arch attenuation (`1.0` inside `innerMm`, `0.0` past `outerMm`). */
export function applyOpgR4FrontArchFade(
	distanceFromMidlineMm: number,
	innerMm = 14.0,
	outerMm = 34.0,
): number {
	if (!Number.isFinite(distanceFromMidlineMm)) return 0;
	const d = Math.abs(distanceFromMidlineMm);
	if (outerMm <= innerMm) return d <= innerMm ? 1 : 0;
	if (d <= innerMm) return 1;
	if (d >= outerMm) return 0;
	return 0.5 * (1 + Math.cos((Math.PI * (d - innerMm)) / (outerMm - innerMm)));
}

/** Computes minimum Jacobian `1 - |κ| * halfSlabMm` along a 2D curve. */
export function computeOpgR4CurveJacobian(
	pts: readonly OpgR4Point2D[],
	halfSlabMm: number,
): OpgR4JacobianStats {
	const u = resampleOpgR4Polyline(pts, 1.0);
	let minJac = Number.POSITIVE_INFINITY;
	let foldCount = 0;
	let maxKappa = 0;
	let maxTurnDeg = 0;
	for (let i = 2; i < u.length - 2; i++) {
		const a = u[i - 2];
		const b = u[i];
		const c = u[i + 2];
		if (!a || !b || !c) continue;
		const v0x = b.x - a.x;
		const v0y = b.y - a.y;
		const v1x = c.x - b.x;
		const v1y = c.y - b.y;
		const l0 = Math.hypot(v0x, v0y) || 1;
		const l1 = Math.hypot(v1x, v1y) || 1;
		const dot = clamp((v0x * v1x + v0y * v1y) / (l0 * l1), -1, 1);
		const crs = (v0x * v1y - v0y * v1x) / (l0 * l1);
		const ang = Math.atan2(Math.abs(crs), dot);
		const deg = (ang * 180) / Math.PI;
		if (deg > maxTurnDeg) maxTurnDeg = deg;
		const kappa = ang / Math.max(0.5, 0.5 * (l0 + l1));
		if (kappa > maxKappa) maxKappa = kappa;
		const jMin = 1.0 - Math.abs(kappa) * halfSlabMm;
		if (jMin < minJac) minJac = jMin;
		if (jMin <= 0) foldCount++;
	}
	return {
		minJac: Number((Number.isFinite(minJac) ? minJac : 1).toFixed(3)),
		foldCount,
		maxKappa: Number(maxKappa.toFixed(4)),
		maxTurnDeg: Number(maxTurnDeg.toFixed(1)),
	};
}

/** Checks 3D Jacobian across every sampled Z slice of `Γ(s, z) = γ(s) + d(s, z) * n(s)`. */
export function computeOpgR4TiltJacobian3D(
	geo: OpgR4BaseGeometry,
	tilt: OpgR4TiltField | null,
	halfSlabMm: number,
): OpgR4JacobianStats {
	if (!tilt) {
		const pts: OpgR4Point2D[] = [];
		const stride = Math.max(1, Math.floor(geo.outW / 200));
		for (let c = 0; c < geo.outW; c += stride) {
			pts.push({ x: geo.colPtX[c] ?? 0, y: geo.colPtY[c] ?? 0 });
		}
		return computeOpgR4CurveJacobian(pts, halfSlabMm);
	}
	let worst: OpgR4JacobianStats = { minJac: Number.POSITIVE_INFINITY, foldCount: 0, maxKappa: 0, maxTurnDeg: 0 };
	let totalFolds = 0;
	for (let iz = 0; iz < tilt.nZ; iz++) {
		const pts: OpgR4Point2D[] = [];
		for (let is = 0; is < tilt.nS; is++) {
			const c = Math.round((is / Math.max(1, tilt.nS - 1)) * (geo.outW - 1));
			const off = tilt.offMm[iz * tilt.nS + is] ?? 0;
			pts.push({
				x: (geo.colPtX[c] ?? 0) + (geo.colNormX[c] ?? 0) * off,
				y: (geo.colPtY[c] ?? 0) + (geo.colNormY[c] ?? 0) * off,
			});
		}
		const j = computeOpgR4CurveJacobian(pts, halfSlabMm);
		totalFolds += j.foldCount;
		if (j.minJac < worst.minJac) worst = j;
	}
	return {
		minJac: Number.isFinite(worst.minJac) ? worst.minJac : 1,
		foldCount: totalFolds,
		maxKappa: worst.maxKappa,
		maxTurnDeg: worst.maxTurnDeg,
	};
}

function blurTilt1D(
	src: Float32Array,
	dst: Float32Array,
	nZ: number,
	nS: number,
	horiz: boolean,
	sigmaPx: number,
): void {
	const rad = Math.max(1, Math.ceil(sigmaPx * 2.5));
	const inv2 = 1 / (2 * sigmaPx * sigmaPx);
	const ker = new Float32Array(rad * 2 + 1);
	for (let k = -rad; k <= rad; k++) {
		ker[k + rad] = Math.exp(-(k * k) * inv2);
	}
	for (let iz = 0; iz < nZ; iz++) {
		for (let is = 0; is < nS; is++) {
			let s = 0;
			let w = 0;
			for (let k = -rad; k <= rad; k++) {
				const zz = horiz ? iz : clamp(iz + k, 0, nZ - 1);
				const ss = horiz ? clamp(is + k, 0, nS - 1) : is;
				const kw = ker[k + rad] ?? 0;
				s += (src[zz * nS + ss] ?? 0) * kw;
				w += kw;
			}
			dst[iz * nS + is] = w > 0 ? s / w : 0;
		}
	}
}

/**
 * Enforces `foldCount === 0` at both `±3.25 mm` and `±7.0 mm` via 14-step bisection `α ∈ [0, 1]`.
 * Exported so adversarial tests can verify bisection directly on extreme synthetic tilt fields.
 */
export function bisectOpgR4TiltFoldSafety(
	geo: OpgR4BaseGeometry,
	field: OpgR4TiltField,
): { readonly offMm: Float32Array; readonly foldScale: number } {
	const n = field.nZ * field.nS;
	const testArr = new Float32Array(n);
	const isSafe = (sc: number): boolean => {
		for (let i = 0; i < n; i++) testArr[i] = (field.offMm[i] ?? 0) * sc;
		const probeField: OpgR4TiltField = { ...field, offMm: testArr, foldScale: sc };
		return (
			computeOpgR4TiltJacobian3D(geo, probeField, 7.0).foldCount === 0 &&
			computeOpgR4TiltJacobian3D(geo, probeField, 3.25).foldCount === 0
		);
	};
	let foldScale = 0.0;
	if (isSafe(1.0)) {
		foldScale = 1.0;
	} else {
		let lo = 0.0;
		let hi = 1.0;
		for (let it = 0; it < 14; it++) {
			const mid = 0.5 * (lo + hi);
			if (isSafe(mid)) lo = mid;
			else hi = mid;
		}
		foldScale = lo > 0.01 && isSafe(lo) ? lo : 0.0;
	}
	const out = new Float32Array(n);
	for (let i = 0; i < n; i++) out[i] = (field.offMm[i] ?? 0) * foldScale;
	return { offMm: out, foldScale: Number(foldScale.toFixed(4)) };
}

function hasValidR4Spacing(vol: OpgR4VolumeAccessor): boolean {
	return (
		Number.isFinite(vol.spacingMm.x) && vol.spacingMm.x > 0 &&
		Number.isFinite(vol.spacingMm.y) && vol.spacingMm.y > 0 &&
		Number.isFinite(vol.spacingMm.z) && vol.spacingMm.z > 0 &&
		Number.isFinite(vol.originMm.x) &&
		Number.isFinite(vol.originMm.y) &&
		Number.isFinite(vol.originMm.z)
	);
}

/**
 * EXP3b: Anterior proclination & dual-arch Z-tilt field `d(s, z)` in `[-9..+9] mm`.
 */
export function computeOpgR4AnteriorTilt(
	vol: OpgR4VolumeAccessor,
	geo: OpgR4BaseGeometry,
	anchors: UniversalAnchors,
	centerX: number,
	centerY: number,
): OpgR4TiltField {
	const nS = Math.min(Math.max(2, geo.outW), 112);
	const zMinMm = Math.max(geo.volMinZ + 1.5, geo.centerZMm - 28.0);
	const zMaxMm = Math.min(geo.volMaxZ - 1.5, geo.centerZMm + 24.0);
	const dzMm = 1.5;
	const nZ = Math.max(12, Math.floor(Math.max(0, zMaxMm - zMinMm) / dzMm) + 1);
	if (!vol.data || !hasValidR4Spacing(vol) || geo.outW < 2 || zMaxMm <= zMinMm + 3.0) {
		return {
			zMinMm, zMaxMm: Math.max(zMinMm + dzMm, zMaxMm), dzMm, nZ, nS,
			offMm: new Float32Array(nZ * nS),
			minOffMm: 0, maxOffMm: 0, maxAngleDeg: 0, anteriorMeanTiltDeg: 0, molarMeanTiltDeg: 0, foldScale: 0,
		};
	}

	const { originMm: o, spacingMm: sp } = vol;
	const invSx = 1 / sp.x;
	const invSy = 1 / sp.y;
	const invSz = 1 / sp.z;
	const maxVx = vol.width - 1;
	const maxVy = vol.height - 1;
	const maxVz = vol.depth - 1;
	const colDistMm = new Float64Array(nS);
	const rawOff = new Float32Array(nZ * nS);
	const rawConf = new Float32Array(nZ * nS);

	const incCol = clamp(geo.incisorCol, 0, geo.outW - 1);
	const incX = geo.colPtX[incCol] ?? 0;
	const incY = geo.colPtY[incCol] ?? 0;
	const incNx = geo.colNormX[incCol] ?? 0;
	const incNy = geo.colNormY[incCol] ?? 1;
	const dOutInc =
		Math.hypot(incX + incNx * 5 - centerX, incY + incNy * 5 - centerY) -
		Math.hypot(incX - centerX, incY - centerY);
	const labSign = dOutInc >= 0 ? 1 : -1;

	for (let is = 0; is < nS; is++) {
		const col = Math.round((is / Math.max(1, nS - 1)) * (geo.outW - 1));
		const dMid = (Math.abs(col - geo.incisorCol) / Math.max(1, geo.outW - 1)) * geo.totalLen;
		colDistMm[is] = dMid;
		if (dMid > 36.0) continue;
		const px = geo.colPtX[col] ?? 0;
		const py = geo.colPtY[col] ?? 0;
		const nx = geo.colNormX[col] ?? 0;
		const ny = geo.colNormY[col] ?? 1;
		for (let iz = 0; iz < nZ; iz++) {
			const wz = zMinMm + iz * dzMm;
			const vz = (wz - o.z) * invSz;
			if (vz < 0 || vz > maxVz) continue;
			let maxU = 0;
			let rPeak = 0;
			const rVals: number[] = [];
			const uVals: number[] = [];
			for (let r = -13.0; r <= 10.0; r += 0.75) {
				const rr = r * labSign;
				const vx = (px + nx * rr - o.x) * invSx;
				const vy = (py + ny * rr - o.y) * invSy;
				if (vx < 0 || vx > maxVx || vy < 0 || vy > maxVy) continue;
				const u = Math.min(1.4, valueToU(sampleOpgR4VolumeValue(vol, vx, vy, vz), anchors));
				rVals.push(r);
				uVals.push(u);
				if (u > maxU) { maxU = u; rPeak = r; }
			}
			if (maxU < 0.5 || uVals.length < 6) continue;
			const thr = Math.max(0.42, 0.56 * maxU);
			let num = 0;
			let den = 0;
			for (let k = 0; k < uVals.length; k++) {
				const uv = uVals[k] ?? 0;
				const r = rVals[k] ?? 0;
				if (uv < thr || Math.abs(r - rPeak) > 5.5) continue;
				const wt = Math.pow(uv - 0.36, 1.5) * Math.exp(-((r - rPeak) * (r - rPeak)) / 32.0);
				num += r * wt;
				den += wt;
			}
			if (den > 0.08) {
				rawOff[iz * nS + is] = clamp((num / den) * labSign, -10.0, 10.0);
				rawConf[iz * nS + is] = clamp((maxU - 0.45) / 0.55, 0.15, 1.0);
			}
		}
	}

	const numField = new Float32Array(nZ * nS);
	const denField = new Float32Array(nZ * nS);
	for (let i = 0; i < nZ * nS; i++) {
		const c = rawConf[i] ?? 0;
		numField[i] = (rawOff[i] ?? 0) * c;
		denField[i] = c;
	}
	const dsMm = geo.totalLen / Math.max(1, nS - 1);
	const tmpN = new Float32Array(nZ * nS);
	const tmpD = new Float32Array(nZ * nS);
	const smN = new Float32Array(nZ * nS);
	const smD = new Float32Array(nZ * nS);
	const sigSPx = clamp(5.5 / Math.max(0.5, dsMm), 1.5, 5.0);
	const sigZPx = clamp(2.8 / dzMm, 1.4, 3.2);
	blurTilt1D(numField, tmpN, nZ, nS, true, sigSPx);
	blurTilt1D(tmpN, smN, nZ, nS, false, sigZPx);
	blurTilt1D(denField, tmpD, nZ, nS, true, sigSPx);
	blurTilt1D(tmpD, smD, nZ, nS, false, sigZPx);

	const offMm = new Float32Array(nZ * nS);
	const maxStepZ = 0.65 * dzMm;
	const zMidIdx = Math.floor(nZ / 2);
	for (let is = 0; is < nS; is++) {
		const fade = applyOpgR4FrontArchFade(colDistMm[is] ?? 999, 14.0, 34.0);
		if (fade <= 1e-4) continue;
		const col = new Float32Array(nZ);
		for (let iz = 0; iz < nZ; iz++) {
			const den = smD[iz * nS + is] ?? 0;
			col[iz] = den > 0.01 ? clamp(((smN[iz * nS + is] ?? 0) / den) * fade, -9.0, 9.0) : 0;
		}
		for (let iz = zMidIdx + 1; iz < nZ; iz++) {
			const prev = col[iz - 1] ?? 0;
			col[iz] = clamp(col[iz] ?? 0, prev - maxStepZ, prev + maxStepZ);
		}
		for (let iz = zMidIdx - 1; iz >= 0; iz--) {
			const next = col[iz + 1] ?? 0;
			col[iz] = clamp(col[iz] ?? 0, next - maxStepZ, next + maxStepZ);
		}
		for (let iz = 0; iz < nZ; iz++) offMm[iz * nS + is] = col[iz] ?? 0;
	}

	const smOut = new Float32Array(nZ * nS);
	blurTilt1D(offMm, smOut, nZ, nS, true, clamp(6.5 / Math.max(0.5, dsMm), 2.0, 6.0));
	for (let is = 0; is < nS; is++) {
		const active = applyOpgR4FrontArchFade(colDistMm[is] ?? 999, 14.0, 34.0) > 0;
		for (let iz = 0; iz < nZ; iz++) smOut[iz * nS + is] = active ? clamp(smOut[iz * nS + is] ?? 0, -9.0, 9.0) : 0;
	}

	const rawFieldObj: OpgR4TiltField = {
		zMinMm, zMaxMm, dzMm, nZ, nS, offMm: smOut,
		minOffMm: 0, maxOffMm: 0, maxAngleDeg: 0, anteriorMeanTiltDeg: 0, molarMeanTiltDeg: 0, foldScale: 1,
	};
	const bisected = bisectOpgR4TiltFoldSafety(geo, rawFieldObj);

	let minOff = Number.POSITIVE_INFINITY;
	let maxOff = Number.NEGATIVE_INFINITY;
	let maxAng = 0;
	let antSum = 0;
	let antN = 0;
	let molSum = 0;
	let molN = 0;
	const zRef = clamp(Math.round((geo.centerZMm - zMinMm) / dzMm), 0, nZ - 1);
	const zLo = clamp(zRef - Math.round(10 / dzMm), 0, nZ - 1);
	const zHi = clamp(zRef + Math.round(10 / dzMm), 0, nZ - 1);
	const dzSpan = Math.max(1, (zHi - zLo) * dzMm);
	for (let is = 0; is < nS; is++) {
		const ang = Math.abs(
			(Math.atan2((bisected.offMm[zHi * nS + is] ?? 0) - (bisected.offMm[zLo * nS + is] ?? 0), dzSpan) * 180) / Math.PI,
		);
		if (ang > maxAng) maxAng = ang;
		const dm = colDistMm[is] ?? 999;
		if (dm <= 15) { antSum += ang; antN++; }
		else if (dm >= 25) { molSum += ang; molN++; }
		for (let iz = 0; iz < nZ; iz++) {
			const v = bisected.offMm[iz * nS + is] ?? 0;
			if (v < minOff) minOff = v;
			if (v > maxOff) maxOff = v;
		}
	}

	return {
		zMinMm, zMaxMm, dzMm, nZ, nS, offMm: bisected.offMm,
		minOffMm: Number((Number.isFinite(minOff) ? minOff : 0).toFixed(2)),
		maxOffMm: Number((Number.isFinite(maxOff) ? maxOff : 0).toFixed(2)),
		maxAngleDeg: Number(maxAng.toFixed(1)),
		anteriorMeanTiltDeg: antN > 0 ? Number((antSum / antN).toFixed(1)) : 0,
		molarMeanTiltDeg: molN > 0 ? Number((molSum / molN).toFixed(1)) : 0,
		foldScale: bisected.foldScale,
	};
}

/** Bilinear lookup of `d(s, z)` normal offset (mm) for panoramic column and world Z. */
export function sampleOpgR4TiltOffsetMm(
	tilt: OpgR4TiltField | null,
	col: number,
	outW: number,
	wz: number,
): number {
	if (!tilt) return 0;
	const sf = (col / Math.max(1, outW - 1)) * (tilt.nS - 1);
	const zf = clamp((wz - tilt.zMinMm) / tilt.dzMm, 0, tilt.nZ - 1);
	const s0 = Math.floor(clamp(sf, 0, tilt.nS - 1));
	const s1 = Math.min(tilt.nS - 1, s0 + 1);
	const fs = clamp(sf - s0, 0, 1);
	const z0 = Math.floor(zf);
	const z1 = Math.min(tilt.nZ - 1, z0 + 1);
	const fz = zf - z0;
	const a = tilt.offMm[z0 * tilt.nS + s0] ?? 0;
	const b = tilt.offMm[z0 * tilt.nS + s1] ?? 0;
	const c = tilt.offMm[z1 * tilt.nS + s0] ?? 0;
	const d = tilt.offMm[z1 * tilt.nS + s1] ?? 0;
	return (a * (1 - fs) + b * fs) * (1 - fz) + (c * (1 - fs) + d * fs) * fz;
}

/** Pure normalized thin Gaussian slab (`σ = 1.5 mm`, `±3.0 mm`) with optional Z-tilt field `d(s, z)`. */
export function renderOpgR4ThinGaussianRawField(
	vol: OpgR4VolumeAccessor,
	geo: OpgR4BaseGeometry,
	airFillValue: number,
	opts?: {
		readonly sigmaMm?: number | undefined;
		readonly colSigmaMm?: Float32Array | undefined;
		readonly tilt?: OpgR4TiltField | null | undefined;
		readonly coarsePreview?: boolean | undefined;
		readonly outField?: Float32Array | undefined;
	},
): Float32Array {
	const w = geo.outW;
	const h = geo.outH;
	const n = w * h;
	const rawField = opts?.outField && opts.outField.length >= n ? opts.outField : new Float32Array(n);
	if (!vol.data || !hasValidR4Spacing(vol) || w <= 0 || h <= 0) {
		rawField.fill(airFillValue, 0, n);
		return rawField;
	}
	const sigmaMm =
		opts?.sigmaMm !== undefined && Number.isFinite(opts.sigmaMm) && opts.sigmaMm > 0
			? clamp(opts.sigmaMm, 0.25, 10.0)
			: OPG_R4_DEFAULT_SIGMA_MM;
	const colSigmaArr = opts?.colSigmaMm && opts.colSigmaMm.length >= w ? opts.colSigmaMm : null;
	let maxSigmaMm = sigmaMm;
	if (colSigmaArr) {
		maxSigmaMm = 0.25;
		for (let c = 0; c < w; c++) {
			const cs = colSigmaArr[c];
			if (cs !== undefined && Number.isFinite(cs) && cs > 0) {
				const clampedCs = clamp(cs, 0.25, 10.0);
				if (clampedCs > maxSigmaMm) maxSigmaMm = clampedCs;
			}
		}
	}
	const tilt = opts?.tilt ?? null;
	const coarse = Boolean(opts?.coarsePreview);
	const { originMm: o, spacingMm: sp } = vol;
	const invSx = 1 / sp.x;
	const invSy = 1 / sp.y;
	const invSz = 1 / sp.z;
	const maxVx = vol.width - 1;
	const maxVy = vol.height - 1;
	const maxVz = vol.depth - 1;
	const rayStepMm = clamp(0.9 * Math.min(sp.x, sp.y), 0.18, 0.28);
	const maxHalfMm = maxSigmaMm * 2.0;
	const baseNHalf = clamp(Math.round(maxHalfMm / rayStepMm), 8, 24);
	const nHalf = coarse ? Math.min(6, baseNHalf) : baseNHalf;
	const nTaps = 2 * nHalf + 1;
	const weights = new Float32Array(nTaps);
	const offsNorm = new Float32Array(nTaps);
	for (let s = -nHalf; s <= nHalf; s++) {
		const u = s / nHalf;
		const f = u * 2.0;
		weights[s + nHalf] = Math.exp(-0.5 * f * f);
		offsNorm[s + nHalf] = u;
	}
	const colStep = coarse ? 2 : 1;
	for (let col = 0; col < w; col += colStep) {
		const px = geo.colPtX[col] ?? 0;
		const py = geo.colPtY[col] ?? 0;
		const nx = geo.colNormX[col] ?? 0;
		const ny = geo.colNormY[col] ?? 1;
		const zColOff = geo.colZOffMm[col] ?? 0;
		const rawColSigma = colSigmaArr ? colSigmaArr[col] : undefined;
		const colHalfMm =
			(rawColSigma !== undefined && Number.isFinite(rawColSigma) && rawColSigma > 0
				? clamp(rawColSigma, 0.25, 10.0)
				: sigmaMm) * 2.0;
		for (let row = 0; row < h; row++) {
			const wz = (geo.rowWorldZ[row] ?? 0) + zColOff;
			const vz = (wz - o.z) * invSz;
			let val: number;
			if (vz < 0 || vz > maxVz) {
				val = airFillValue;
			} else {
				const tOff = sampleOpgR4TiltOffsetMm(tilt, col, w, wz);
				let acc = 0;
				let sw = 0;
				for (let k = 0; k < nTaps; k++) {
					const off = tOff + (offsNorm[k] ?? 0) * colHalfMm;
					const vx = (px + nx * off - o.x) * invSx;
					const vy = (py + ny * off - o.y) * invSy;
					if (vx < 0 || vx > maxVx || vy < 0 || vy > maxVy) continue;
					const g = weights[k] ?? 0;
					acc += g * sampleOpgR4VolumeValue(vol, vx, vy, vz);
					sw += g;
				}
				val = sw > 0 ? acc / sw : airFillValue;
			}
			const idx = row * w + col;
			rawField[idx] = val;
			if (coarse && col + 1 < w) rawField[idx + 1] = val;
		}
	}
	return rawField;
}

/**
 * Runs the complete accepted `W0b-R4 R4_SYNTH` pipeline (EXP1b + EXP2b + thin σ=1.5mm + EXP3b Z-tilt)
 * over a pre-built panoramic base geometry (caller applies `refineOpgR4ArchH5c` before building `geo`).
 */
export function executeOpgR4SynthPipeline(
	vol: OpgR4VolumeAccessor,
	geo: OpgR4BaseGeometry,
	options?: OpgR4SynthOptions,
): OpgR4SynthResult {
	const levels = options?.levels ?? computeOpgR4MetalRobustLevels(vol, { metalRobustCap: true });
	const anchors =
		options?.anchors ??
		(vol.data
			? measureUniversalAnchorsFromVolume({
					data: vol.data,
					width: vol.width,
					height: vol.height,
					depth: vol.depth,
					slope: vol.slope,
					intercept: vol.intercept,
					extraGain: vol.extraGain,
					extraOff: vol.extraOff,
				})
			: {
					vAir: 0, vSoft: 0.25, sigmaSoft: 0.05, vTrab: 0.45, vDentin: 0.65,
					vEnamel: 1.0, vMetal: 1.35, vMinRoi: 0, vMaxRoi: 1, vPadCut: Number.NEGATIVE_INFINITY,
					minCount: 0, rawAirMode: 0, method: "degenerate",
				});

	const coarse = Boolean(options?.coarsePreview);
	const sigmaMm =
		options?.sigmaMm !== undefined && Number.isFinite(options.sigmaMm) && options.sigmaMm > 0
			? clamp(options.sigmaMm, 0.25, 10.0)
			: OPG_R4_DEFAULT_SIGMA_MM;

	let centerX = options?.archCenterXMm;
	let centerY = options?.archCenterYMm;
	if (centerX === undefined || centerY === undefined) {
		let sx = 0;
		let sy = 0;
		for (let c = 0; c < geo.outW; c++) {
			sx += geo.colPtX[c] ?? 0;
			sy += geo.colPtY[c] ?? 0;
		}
		const denom = Math.max(1, geo.outW);
		centerX = sx / denom;
		centerY = sy / denom;
	}

	const tilt =
		options?.enableAnteriorTilt !== false && !coarse && levels.hasContrast
			? computeOpgR4AnteriorTilt(vol, geo, anchors, centerX, centerY)
			: null;

	const rawField = renderOpgR4ThinGaussianRawField(vol, geo, levels.air, {
		sigmaMm,
		colSigmaMm: options?.colSigmaMm,
		tilt,
		coarsePreview: coarse,
		outField: options?.scratchRawField,
	});

	const toneCurve = buildOpgR4Exp1ToneCurve(levels, anchors);
	const shoulder = wrapOpgR4MetalShoulder(toneCurve.eval01, toneCurve.uEnamelHi);
	const n = geo.outW * geo.outH;
	const yField =
		options?.scratchYField && options.scratchYField.length >= n
			? options.scratchYField
			: new Float32Array(n);

	for (let i = 0; i < n; i++) {
		yField[i] = levels.hasContrast ? shoulder.eval01(valueToU(rawField[i] ?? levels.air, anchors)) : 0;
	}

	const airLo = shoulder.eval01(valueToU(levels.airSoft - 0.08 * levels.span, anchors));
	const airHi = shoulder.eval01(valueToU(levels.airSoft + 0.08 * levels.span, anchors));
	const sharpened = applyOpgR4NoHaloSharpen(
		yField,
		geo.outW,
		geo.outH,
		airLo,
		airHi,
		shoulder.eval01(toneCurve.uEnamelHi),
		shoulder.eval01(toneCurve.uAirSoft),
		options?.outputRgba,
		options?.sharpenAmount,
	);

	if (options?.invert) {
		for (let i = 0; i < n; i++) {
			const o4 = i * 4;
			const g = 255 - (sharpened.rgba[o4] ?? 0);
			sharpened.rgba[o4] = g;
			sharpened.rgba[o4 + 1] = g;
			sharpened.rgba[o4 + 2] = g;
		}
	}

	return {
		rgba: sharpened.rgba,
		baseGray: sharpened.baseGray,
		levels,
		anchors,
		toneCurve,
		tilt,
		sigmaMm,
	};
}
