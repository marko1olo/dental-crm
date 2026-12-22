/**
 * DENTE CRM — CBCT Robust Parabola & Regularized Asymmetric Polar-Harmonic Arch Fitting
 * Includes direct 3D opposing-jaw trough sampler (eliminates 2nd full axial MIP allocation).
 */

import { applyHuCalibration } from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { Point2D } from "../cbctCaliperNerveMath";
import type { AxialMIPSlab, CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import type { CbctDualJawTroughRecommendation } from "../archSpline/cbctArchSplineTypes";
import {
	clampVal,
	IDENTITY_ARCH_HEAD_FRAME,
	medianOf,
	pickWeightedBandCenter,
	sampleHeadFrameBoneHu,
} from "./archHeadFrame";

export interface ParabolaArchModel {
	readonly u0: number;
	readonly v0: number;
	readonly a: number;
	readonly inliersCount: number;
	readonly madResidualMm: number;
	readonly valid: boolean;
}

export interface PolarHarmonicArchModel {
	readonly u0: number;
	readonly vPole: number;
	/** Symmetric basis: c0 + c1*cos(a) + c2*cos(2a) + c3*cos(3a) */
	readonly c0: number;
	readonly c1: number;
	readonly c2: number;
	readonly c3: number;
	/** Strongly regularized asymmetric basis: s1*sin(a) + s2*sin(2a) (0 when defect/symmetric) */
	readonly s1: number;
	readonly s2: number;
	readonly anteriorSignY: -1 | 1;
	readonly inliersCount: number;
	readonly madResidualMm: number;
	readonly valid: boolean;
}

/** Evaluates radius `r(theta)` including regularized asymmetric sin terms for crossbite/hemifacial arcs. */
export function evalPolarHarmonicRadius(model: PolarHarmonicArchModel, thetaRad: number): number {
	const alpha = thetaRad - Math.PI * 0.5;
	const r =
		model.c0 +
		model.c1 * Math.cos(alpha) +
		model.c2 * Math.cos(2 * alpha) +
		model.c3 * Math.cos(3 * alpha) +
		model.s1 * Math.sin(alpha) +
		model.s2 * Math.sin(2 * alpha);
	return clampVal(r, 15.0, 58.0);
}

/** Evaluates `(u, v)` and outward unit normal `(nu, nv)` on a `PolarHarmonicArchModel` at `thetaRad`. */
export function evalPolarHarmonicAtTheta(
	model: PolarHarmonicArchModel,
	thetaRad: number,
): { u: number; v: number; nu: number; nv: number; r: number } {
	const r = evalPolarHarmonicRadius(model, thetaRad);
	const alpha = thetaRad - Math.PI * 0.5;
	const drda =
		-model.c1 * Math.sin(alpha) -
		2 * model.c2 * Math.sin(2 * alpha) -
		3 * model.c3 * Math.sin(3 * alpha) +
		model.s1 * Math.cos(alpha) +
		2 * model.s2 * Math.cos(2 * alpha);
	const cosT = Math.cos(thetaRad);
	const sinT = Math.sin(thetaRad);
	const s = model.anteriorSignY;
	const u = model.u0 - r * cosT;
	const v = model.vPole + s * r * sinT;
	const tu = -drda * cosT + r * sinT;
	const tv = s * (drda * sinT + r * cosT);
	const invLen = 1 / Math.max(1e-6, Math.hypot(tu, tv));
	const n1u = -tv * invLen;
	const n1v = tu * invLen;
	const radU = -cosT;
	const radV = s * sinT;
	const flip = n1u * radU + n1v * radV >= 0 ? 1 : -1;
	return { u, v, nu: n1u * flip, nv: n1v * flip, r };
}

/** Generic Gaussian elimination with partial pivoting for small dense systems (`n <= 8`). */
function solveLinearSystem(a: readonly number[], b: readonly number[], n: number): number[] | null {
	const m: number[][] = [];
	for (let r = 0; r < n; r++) {
		const row: number[] = [];
		for (let c = 0; c < n; c++) row.push(a[r * n + c] ?? 0);
		row.push(b[r] ?? 0);
		m.push(row);
	}
	for (let col = 0; col < n; col++) {
		let pivotRow = col;
		let best = Math.abs(m[col]?.[col] ?? 0);
		for (let r = col + 1; r < n; r++) {
			const val = Math.abs(m[r]?.[col] ?? 0);
			if (val > best) {
				best = val;
				pivotRow = r;
			}
		}
		if (best < 1e-8) return null;
		const curRow = m[col];
		const swapRow = m[pivotRow];
		if (!curRow || !swapRow) return null;
		if (pivotRow !== col) {
			m[col] = swapRow;
			m[pivotRow] = curRow;
		}
		const pivRowArr = m[col];
		const piv = pivRowArr?.[col];
		if (!pivRowArr || piv === undefined || Math.abs(piv) < 1e-12) return null;
		for (let r = col + 1; r < n; r++) {
			const targetRow = m[r];
			if (!targetRow) continue;
			const factor = (targetRow[col] ?? 0) / piv;
			for (let c = col; c <= n; c++) {
				targetRow[c] = (targetRow[c] ?? 0) - factor * (pivRowArr[c] ?? 0);
			}
		}
	}
	const x = new Array<number>(n).fill(0);
	for (let r = n - 1; r >= 0; r--) {
		const rowArr = m[r];
		if (!rowArr) return null;
		let sum = rowArr[n] ?? 0;
		for (let c = r + 1; c < n; c++) {
			sum -= (rowArr[c] ?? 0) * (x[c] ?? 0);
		}
		const diag = rowArr[r];
		if (diag === undefined || Math.abs(diag) < 1e-12) return null;
		const val = sum / diag;
		if (!Number.isFinite(val)) return null;
		x[r] = val;
	}
	return x;
}

/** Robust IRLS parabola fit `v(u) = v0 + a * (u - u0)^2` with physiological convexity guard. */
export function fitRobustParabolaArch(
	points: ReadonlyArray<{ readonly u: number; readonly v: number; readonly w: number }>,
	anteriorSignY: -1 | 1,
	fixedU0?: number,
): ParabolaArchModel {
	if (points.length < 4) {
		return { u0: fixedU0 ?? 0, v0: 0, a: -anteriorSignY * 0.045, inliersCount: 0, madResidualMm: 99, valid: false };
	}
	const aSign = anteriorSignY > 0 ? -1 : 1;
	const minAbsA = 0.015;
	const maxAbsA = 0.14;
	const weights = points.map((p) => Math.max(0.05, p.w));
	let u0 = fixedU0 ?? 0;
	let v0 = points[0]?.v ?? 0;
	let a = aSign * 0.045;

	const solveFixed = (ws: readonly number[], centerU: number): { v0: number; a: number } | null => {
		let s0 = 0;
		let s1 = 0;
		let s2 = 0;
		let sy0 = 0;
		let sy1 = 0;
		for (let i = 0; i < points.length; i++) {
			const p = points[i];
			const w = ws[i] ?? 0;
			if (!p || w <= 1e-6) continue;
			const z = (p.u - centerU) ** 2;
			s0 += w;
			s1 += w * z;
			s2 += w * z * z;
			sy0 += w * p.v;
			sy1 += w * z * p.v;
		}
		const det = s0 * s2 - s1 * s1;
		if (Math.abs(det) < 1e-6) return null;
		const rawA = (s0 * sy1 - s1 * sy0) / det;
		const finalA = aSign * clampVal(rawA * aSign, minAbsA, maxAbsA);
		const finalV0 = (sy0 - finalA * s1) / Math.max(1e-6, s0);
		return Number.isFinite(finalA) && Number.isFinite(finalV0) ? { v0: finalV0, a: finalA } : null;
	};

	const solveFree = (ws: readonly number[]): { u0: number; v0: number; a: number } | null => {
		let sw = 0;
		let su = 0;
		for (let i = 0; i < points.length; i++) {
			const p = points[i];
			const w = ws[i] ?? 0;
			if (!p || w <= 1e-6) continue;
			sw += w;
			su += w * p.u;
		}
		const uMean = sw > 0 ? su / sw : 0;
		let m00 = 0;
		let m01 = 0;
		let m02 = 0;
		let m11 = 0;
		let m12 = 0;
		let m22 = 0;
		let b0 = 0;
		let b1 = 0;
		let b2 = 0;
		for (let i = 0; i < points.length; i++) {
			const p = points[i];
			const w = ws[i] ?? 0;
			if (!p || w <= 1e-6) continue;
			const du = p.u - uMean;
			const du2 = du * du;
			m00 += w;
			m01 += w * du;
			m02 += w * du2;
			m11 += w * du2;
			m12 += w * du * du2;
			m22 += w * du2 * du2;
			b0 += w * p.v;
			b1 += w * du * p.v;
			b2 += w * du2 * p.v;
		}
		const det =
			m00 * (m11 * m22 - m12 * m12) -
			m01 * (m01 * m22 - m12 * m02) +
			m02 * (m01 * m12 - m11 * m02);
		if (Math.abs(det) < 1e-6) {
			const fixed = solveFixed(ws, uMean);
			return fixed ? { u0: uMean, ...fixed } : null;
		}
		const c0 = (b0 * (m11 * m22 - m12 * m12) - m01 * (b1 * m22 - m12 * b2) + m02 * (b1 * m12 - m11 * b2)) / det;
		const c1 = (m00 * (b1 * m22 - m12 * b2) - b0 * (m01 * m22 - m12 * m02) + m02 * (m01 * b2 - b1 * m02)) / det;
		const c2 = (m00 * (m11 * b2 - b1 * m12) - m01 * (m01 * b2 - b1 * m02) + b0 * (m01 * m12 - m11 * m02)) / det;
		if (!Number.isFinite(c0) || !Number.isFinite(c1) || !Number.isFinite(c2)) return null;
		if (c2 * aSign < minAbsA || c2 * aSign > maxAbsA) {
			const fixed = solveFixed(ws, uMean);
			return fixed ? { u0: uMean, v0: fixed.v0, a: fixed.a } : null;
		}
		const safeU0 = uMean + clampVal(-c1 / (2 * c2), -12, 12);
		const finalV0 = c0 + c1 * (safeU0 - uMean) + c2 * (safeU0 - uMean) ** 2;
		return { u0: safeU0, v0: finalV0, a: c2 };
	};

	let madResidualMm = 0;
	let inliersCount = points.length;
	for (let iter = 0; iter < 5; iter++) {
		const solved = fixedU0 !== undefined ? solveFixed(weights, fixedU0) : solveFree(weights);
		if (!solved) break;
		if ("u0" in solved && typeof solved.u0 === "number") u0 = solved.u0;
		else if (fixedU0 !== undefined) u0 = fixedU0;
		v0 = solved.v0;
		a = solved.a;

		const resids = points.map((p) => Math.abs(p.v - (v0 + a * (p.u - u0) ** 2)));
		const medAbs = Math.max(0.5, medianOf(resids));
		madResidualMm = medAbs;
		const softCutoff = Math.max(2.5, 2.5 * 1.4826 * medAbs);
		const hardCutoff = Math.max(4.0, 4.0 * 1.4826 * medAbs);
		inliersCount = 0;
		for (let i = 0; i < points.length; i++) {
			const r = resids[i] ?? 0;
			const baseW = Math.max(0.05, points[i]?.w ?? 1);
			if (r <= softCutoff) {
				weights[i] = baseW;
				inliersCount++;
			} else if (r <= hardCutoff) {
				weights[i] = baseW * (softCutoff / Math.max(0.001, r));
				inliersCount++;
			} else {
				weights[i] = baseW * 0.001;
			}
		}
	}

	return {
		u0,
		v0,
		a,
		inliersCount,
		madResidualMm: Number(madResidualMm.toFixed(2)),
		valid: Number.isFinite(u0) && Number.isFinite(v0) && Number.isFinite(a) && inliersCount >= 4,
	};
}

/**
 * Fits a bilateral dental U-arch with optional regularized asymmetric sine harmonics (`allowAsymmetry`).
 * Asymmetric terms stay suppressed on unilateral defects (Kennedy II) so missing wings mirror cleanly,
 * while genuine bilateral crossbite / hemifacial expansion tracks both wings smoothly without clipping.
 */
export function fitRobustPolarHarmonicArch(
	points: ReadonlyArray<{ readonly u: number; readonly v: number; readonly w: number }>,
	u0: number,
	vPole: number,
	anteriorSignY: -1 | 1,
	allowAsymmetry = false,
): PolarHarmonicArchModel {
	if (points.length < 4) {
		return {
			u0,
			vPole,
			c0: 30,
			c1: 0,
			c2: 0,
			c3: 0,
			s1: 0,
			s2: 0,
			anteriorSignY,
			inliersCount: 0,
			madResidualMm: 99,
			valid: false,
		};
	}

	const polarPts = points.map((p) => {
		const du = p.u - u0;
		const dv = p.v - vPole;
		const r = Math.hypot(du, dv);
		const theta = Math.atan2(anteriorSignY * dv, -du);
		const alpha = theta - Math.PI * 0.5;
		return {
			r,
			f0: 1,
			f1: Math.cos(alpha),
			f2: Math.cos(2 * alpha),
			f3: Math.cos(3 * alpha),
			g1: Math.sin(alpha),
			g2: Math.sin(2 * alpha),
			w: Math.max(0.05, p.w),
		};
	});

	// Count bilateral support before enabling asymmetric sine terms
	let posCount = 0;
	let negCount = 0;
	for (const p of polarPts) {
		if (p.g1 > 0.15) posCount++;
		else if (p.g1 < -0.15) negCount++;
	}
	const useAsym = allowAsymmetry && posCount >= 3 && negCount >= 3;
	const dim = useAsym ? 6 : 4;
	const reg = useAsym
		? [0.001, 0.25, 0.65, 2.2, 3.0, 6.0]
		: [0.001, 0.25, 0.65, 2.2];

	const weights = polarPts.map((p) => p.w);
	let c0 = medianOf(polarPts.map((p) => p.r));
	let c1 = 0;
	let c2 = 0;
	let c3 = 0;
	let s1 = 0;
	let s2 = 0;
	let madResidualMm = 0;
	let inliersCount = polarPts.length;

	for (let iter = 0; iter < 5; iter++) {
		const ata = new Array<number>(dim * dim).fill(0);
		const atb = new Array<number>(dim).fill(0);
		for (let i = 0; i < dim; i++) ata[i * dim + i] = reg[i] ?? 0;

		for (let i = 0; i < polarPts.length; i++) {
			const p = polarPts[i];
			const w = weights[i] ?? 0;
			if (!p || w <= 1e-6) continue;
			const fs = useAsym
				? [p.f0, p.f1, p.f2, p.f3, p.g1, p.g2]
				: [p.f0, p.f1, p.f2, p.f3];
			for (let r = 0; r < dim; r++) {
				const wr = w * (fs[r] ?? 0);
				atb[r] = (atb[r] ?? 0) + wr * p.r;
				for (let c = 0; c < dim; c++) {
					ata[r * dim + c] = (ata[r * dim + c] ?? 0) + wr * (fs[c] ?? 0);
				}
			}
		}

		const solved = solveLinearSystem(ata, atb, dim);
		if (!solved) break;
		c0 = solved[0] ?? c0;
		c1 = solved[1] ?? 0;
		c2 = solved[2] ?? 0;
		c3 = solved[3] ?? 0;
		s1 = useAsym ? clampVal(solved[4] ?? 0, -9.0, 9.0) : 0;
		s2 = useAsym ? clampVal(solved[5] ?? 0, -5.0, 5.0) : 0;

		const resids = polarPts.map((p) =>
			Math.abs(p.r - (c0 + c1 * p.f1 + c2 * p.f2 + c3 * p.f3 + s1 * p.g1 + s2 * p.g2)),
		);
		const medAbs = Math.max(0.5, medianOf(resids));
		madResidualMm = medAbs;
		const softCutoff = Math.max(2.5, 2.5 * 1.4826 * medAbs);
		const hardCutoff = Math.max(4.0, 4.0 * 1.4826 * medAbs);
		inliersCount = 0;
		for (let i = 0; i < polarPts.length; i++) {
			const rErr = resids[i] ?? 0;
			const baseW = polarPts[i]?.w ?? 1;
			if (rErr <= softCutoff) {
				weights[i] = baseW;
				inliersCount++;
			} else if (rErr <= hardCutoff) {
				weights[i] = baseW * (softCutoff / Math.max(0.001, rErr));
				inliersCount++;
			} else {
				weights[i] = baseW * 0.001;
			}
		}
	}

	const valid =
		Number.isFinite(c0) &&
		Number.isFinite(c1) &&
		Number.isFinite(c2) &&
		Number.isFinite(c3) &&
		Number.isFinite(s1) &&
		Number.isFinite(s2) &&
		c0 >= 14 &&
		c0 <= 58 &&
		inliersCount >= 4;

	return {
		u0,
		vPole,
		c0,
		c1,
		c2,
		c3,
		s1,
		s2,
		anteriorSignY,
		inliersCount,
		madResidualMm: Number(madResidualMm.toFixed(2)),
		valid,
	};
}

function finalizeDualJawTrough(
	antOffsets: readonly number[],
	postOffsets: readonly number[],
	opposingZMm: number,
	interJawZGapMm: number,
): CbctDualJawTroughRecommendation {
	const antOffset = antOffsets.length > 0 ? Number(medianOf(antOffsets).toFixed(2)) : 0;
	const postOffset = postOffsets.length > 0 ? Number(medianOf(postOffsets).toFixed(2)) : 0;
	const recAnt = Math.round(clampVal(Math.ceil(10 + Math.abs(antOffset) * 1.45), 10, 22));
	const recPost = Math.round(clampVal(Math.ceil(14 + Math.abs(postOffset) * 1.35), 14, 26));
	return {
		opposingJawZMm: Number(opposingZMm.toFixed(2)),
		interJawZGapMm,
		maxillaMandibleApOffsetMm: antOffset,
		posteriorApOffsetMm: postOffset,
		recommendedAnteriorTroughMm: recAnt,
		recommendedPosteriorTroughMm: recPost,
		recommendedDualJawTroughMm: Math.max(recAnt, recPost),
	};
}

/**
 * Zero-allocation direct 3D opposing-jaw AP offset sampler along the 16 anchor normals.
 * Samples ~1,040 columns instead of extracting an entire 360k-pixel 2nd axial MIP slab.
 */
export function measureDualJawApOffsetAndTroughDirectly(
	anchorsMm: ReadonlyArray<{ readonly positionMm: Point2D }>,
	primaryZMm: number,
	volume: CbctVoxelVolume,
	opposingZMm: number,
	calibration?: CbctHuCalibrationResult,
	halfThicknessMm = 3.0,
): CbctDualJawTroughRecommendation | undefined {
	if (anchorsMm.length < 10 || !volume.data || volume.isDisposed) return undefined;
	const interJawZGapMm = Number(Math.abs(opposingZMm - primaryZMm).toFixed(2));
	if (interJawZGapMm < 3.0) return undefined;

	const { width, height, depth } = volume.dimensions;
	const sx = volume.spacingMm.x || 0.25;
	const sy = volume.spacingMm.y || 0.25;
	const sz = Math.abs(volume.spacingMm.z || 0.25);
	const rawSz = volume.spacingMm.z || 0.25;
	const ox = volume.originMm.x;
	const oy = volume.originMm.y;
	const oz = volume.originMm.z;
	const zA = Math.floor((opposingZMm - halfThicknessMm - oz) / rawSz);
	const zB = Math.ceil((opposingZMm + halfThicknessMm - oz) / rawSz);
	const zMin = Math.max(0, Math.min(depth - 1, Math.min(zA, zB)));
	const zMax = Math.max(0, Math.min(depth - 1, Math.max(zA, zB)));
	const zStep = Math.max(1, Math.floor(0.6 / sz));
	const sliceVox = width * height;
	const data = volume.data;

	const boneFloor = Math.max(380, calibration?.corticalBoneThresholdHu ?? 600);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const lastIdx = anchorsMm.length - 1;
	const antOffsets: number[] = [];
	const postOffsets: number[] = [];

	for (let i = 0; i <= lastIdx; i++) {
		const cur = anchorsMm[i]?.positionMm;
		const prev = anchorsMm[Math.max(0, i - 1)]?.positionMm;
		const next = anchorsMm[Math.min(lastIdx, i + 1)]?.positionMm;
		if (!cur || !prev || !next) continue;
		const tx = next.x - prev.x;
		const ty = next.y - prev.y;
		const tLen = Math.hypot(tx, ty);
		if (tLen < 1e-4) continue;
		const nx = -ty / tLen;
		const ny = tx / tLen;

		const ds: number[] = [];
		const vals: number[] = [];
		for (let d = -16.0; d <= 16.0; d += 0.5) {
			const ix = Math.round((cur.x + d * nx - ox) / sx);
			const iy = Math.round((cur.y + d * ny - oy) / sy);
			if (ix < 0 || ix >= width || iy < 0 || iy >= height) {
				ds.push(d);
				vals.push(-1000);
				continue;
			}
			const col = iy * width + ix;
			let maxHu = -1000;
			for (let z = zMin; z <= zMax; z += zStep) {
				const raw = applyHuCalibration(data[z * sliceVox + col] ?? -1000, calibration);
				const capped = raw > metalCap ? Math.min(raw, boneFloor + 650) : raw;
				if (capped > maxHu) maxHu = capped;
			}
			ds.push(d);
			vals.push(maxHu);
		}
		const pick = pickWeightedBandCenter(ds, vals, boneFloor, 0, 0.015, 4.5);
		if (!pick.found) continue;
		if (i >= 5 && i <= 10) antOffsets.push(pick.offset);
		else if (i <= 2 || i >= lastIdx - 2) postOffsets.push(pick.offset);
	}

	return finalizeDualJawTrough(antOffsets, postOffsets, opposingZMm, interJawZGapMm);
}

/** Backwards-compatible overload operating on a pre-extracted opposing AxialMIPSlab. */
export function measureDualJawApOffsetAndTrough(
	anchorsMm: ReadonlyArray<{ readonly positionMm: Point2D }>,
	primaryZMm: number,
	opposingMip: AxialMIPSlab,
	opposingZMm: number,
	calibration?: CbctHuCalibrationResult,
): CbctDualJawTroughRecommendation | undefined {
	if (anchorsMm.length < 10) return undefined;
	const interJawZGapMm = Number(Math.abs(opposingZMm - primaryZMm).toFixed(2));
	if (interJawZGapMm < 3.0) return undefined;

	const boneFloor = Math.max(380, calibration?.corticalBoneThresholdHu ?? 600);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const lastIdx = anchorsMm.length - 1;
	const antOffsets: number[] = [];
	const postOffsets: number[] = [];

	for (let i = 0; i <= lastIdx; i++) {
		const cur = anchorsMm[i]?.positionMm;
		const prev = anchorsMm[Math.max(0, i - 1)]?.positionMm;
		const next = anchorsMm[Math.min(lastIdx, i + 1)]?.positionMm;
		if (!cur || !prev || !next) continue;
		const tx = next.x - prev.x;
		const ty = next.y - prev.y;
		const tLen = Math.hypot(tx, ty);
		if (tLen < 1e-4) continue;
		const nx = -ty / tLen;
		const ny = tx / tLen;

		const ds: number[] = [];
		const vals: number[] = [];
		for (let d = -16.0; d <= 16.0; d += 0.5) {
			const hu = sampleHeadFrameBoneHu(
				opposingMip,
				IDENTITY_ARCH_HEAD_FRAME,
				cur.x + d * nx,
				cur.y + d * ny,
				metalCap,
				boneFloor,
			);
			ds.push(d);
			vals.push(hu);
		}
		const pick = pickWeightedBandCenter(ds, vals, boneFloor, 0, 0.015, 4.5);
		if (!pick.found) continue;
		if (i >= 5 && i <= 10) antOffsets.push(pick.offset);
		else if (i <= 2 || i >= lastIdx - 2) postOffsets.push(pick.offset);
	}

	return finalizeDualJawTrough(antOffsets, postOffsets, opposingZMm, interJawZGapMm);
}
