/**
 * DENTE CRM — Zero-Hardcode Tilted Mid-Root Axial Plane Selector & Slab Renderer (Wave P4 / V11.3g SSOT)
 *
 * Pure browser + Node ESM module operating strictly in dimensionless, affine-invariant
 * anatomical coordinates `u(v)` from `universalOpgV11Core`:
 *   - 0 hardcoded HU thresholds, 0 vendor/scanner branching
 *   - Invariant under `v' = a * v + b` for all `a > 0, b ∈ ℝ`
 *   - Exact V11.3g parity: Huber IRLS tilted plane fit, bone-enclosed metal-free
 *     `cleanRefPeakMod` scoring, and baseline AVG 2.0 mm tilted slab renderer.
 */

import { valueToU, type UniversalAnchors } from "./universalOpgV11Core.js";

export const CBCT_MIDROOT_DEFAULT_MAP_NS = 256;
export const CBCT_MIDROOT_DEFAULT_MAP_NZ = 64;
export const CBCT_MIDROOT_MAX_PLANE_TILT_DEG = 16.0;
export const CBCT_MIDROOT_BASELINE_SLAB_HALF_MM = 1.0;
export const CBCT_MIDROOT_BASELINE_SLAB_SAMPLES = 5;

export type CbctMidrootJaw = "maxilla" | "mandible";
export interface CbctMidrootVec3 { readonly x: number; readonly y: number; readonly z: number }
export interface CbctMidrootPlaneFitPoint { readonly x: number; readonly y: number; readonly z: number; readonly w: number }

export interface CbctMidrootVolume {
	readonly width: number; readonly height: number; readonly depth: number;
	readonly spacingMm: CbctMidrootVec3; readonly originMm: CbctMidrootVec3; readonly physicalSizeMm: CbctMidrootVec3;
	readonly data: ArrayLike<number> | null;
	readonly slope: number; readonly intercept: number;
	readonly extraGain?: number | undefined; readonly extraOff?: number | undefined;
}

export interface CbctMidrootArchGeometry {
	readonly outW: number;
	readonly colPtX: Float64Array; readonly colPtY: Float64Array;
	readonly colNormX: Float64Array; readonly colNormY: Float64Array;
	readonly colTanX: Float64Array; readonly colTanY: Float64Array;
	readonly colValidFrac: Float64Array;
	readonly volMinZ: number; readonly volMaxZ: number;
	readonly zMaxC: number; readonly zMandC: number; readonly heightMm: number;
}

export interface CbctMidrootPlane {
	readonly pivotX: number; readonly pivotY: number; readonly z0Mm: number;
	readonly slopeX: number; readonly slopeY: number;
	readonly rollDeg: number; readonly pitchDeg: number; readonly stationCount: number;
}

export interface CbctMidrootLevelScore {
	readonly offsetMm: number; readonly z0Mm: number;
	readonly boneJacket: number; readonly rootMod: number; readonly innerRootFrac: number;
	readonly metalCoreFrac: number; readonly metalAdjDarkFrac: number;
	readonly innerAirFrac: number; readonly sinusFrac: number;
	readonly crownPenalty: number; readonly metalPenalty: number;
	readonly sinusPenalty: number; readonly basalDrop: number; readonly totalScore: number;
}

/** Diagnostic metrics contract for AI Scout / Darkroom UI telemetry. */
export interface CbctMidrootDiagnosticMetrics extends CbctMidrootLevelScore {
	readonly jaw: CbctMidrootJaw;
	readonly pitchDeg: number; readonly rollDeg: number; readonly stationCount: number;
	readonly usedFallback: boolean; readonly fallbackReason: string;
	readonly cleanRefPeakMod: number; readonly maxBoneJacket: number;
}

export interface CbctMidrootSelection {
	readonly jaw: CbctMidrootJaw; readonly zStartMm: number; readonly scanMaxMm: number;
	readonly plane: CbctMidrootPlane; readonly chosenOffsetMm: number;
	readonly usedFallback: boolean; readonly fallbackReason: string;
	readonly metrics: CbctMidrootDiagnosticMetrics; readonly levelScore: CbctMidrootLevelScore;
	readonly cleanRefPeakMod: number; readonly maxBoneJacket: number;
	readonly depthCurve2to15: readonly CbctMidrootLevelScore[];
}

export interface SelectMidrootAxialPlaneParams {
	readonly volume: CbctMidrootVolume; readonly anchors: UniversalAnchors;
	readonly trabecularThresholdU: number; readonly geometry: CbctMidrootArchGeometry;
	readonly dCenterMap: Float32Array; readonly jaw: CbctMidrootJaw;
	readonly mapNs?: number | undefined; readonly mapNz?: number | undefined;
}

export interface RenderTiltedAxialSlabParams {
	readonly volume: CbctMidrootVolume; readonly anchors: UniversalAnchors;
	readonly plane: CbctMidrootPlane; readonly outW: number; readonly outH: number;
	readonly slabHalfMm?: number | undefined; readonly slabSamples?: number | undefined;
}

interface StationSample {
	readonly offsetMm: number; readonly zMm: number; readonly boneJacket: number;
	readonly innerRootFrac: number; readonly metalCoreFrac: number; readonly metalAdjDarkFrac: number;
	readonly rootMod: number; readonly innerAirFrac: number; readonly outerAirFrac: number;
	readonly crownExposed: number; readonly rawQuality: number;
}

interface RawAggLevel {
	readonly offsetMm: number; readonly z0Mm: number;
	readonly boneJacket: number; readonly rootMod: number; readonly innerRootFrac: number;
	readonly metalCoreFrac: number; readonly metalAdjDarkFrac: number;
	readonly innerAirFrac: number; readonly sinusFrac: number; readonly crownExposedAvg: number;
}

const RADIAL_OFFS_MM = [-6.5, -5.0, -3.5, -2.0, -1.0, 0.0, 1.0, 2.0, 3.5, 5.0, 6.5] as const;
const TANGENTIAL_OFFS_MM = [-2.4, -1.2, 0.0, 1.2, 2.4] as const;
const SLAB_DZ_MM = [-0.5, 0.0, 0.5] as const;
const CRISP_X = [0.0, 0.1, 0.22, 0.36, 0.5, 0.66, 0.8, 1.0, 1.35, 1.85] as const;
const CRISP_Y = [2.0, 16.0, 38.0, 68.0, 94.0, 122.0, 152.0, 184.0, 210.0, 224.0] as const;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const normalizeZero = (v: number): number => (v === 0 ? 0 : v);
function smoothstep(e0: number, e1: number, x: number): number {
	const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
	return t * t * (3 - 2 * t);
}

/** Rounds dimensionless `u` to `1e-5` grid to suppress IEEE-754 flips under affine rescaling. */
export function snapDimensionlessU(u: number): number {
	return Math.round(u * 100_000) / 100_000;
}

const CRISP_M = ((): number[] => {
	const n = CRISP_X.length;
	const d: number[] = [];
	for (let i = 0; i < n - 1; i++) {
		d.push(((CRISP_Y[i + 1] ?? 0) - (CRISP_Y[i] ?? 0)) / Math.max(1e-9, (CRISP_X[i + 1] ?? 0) - (CRISP_X[i] ?? 0)));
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
		if (Math.abs(di) < 1e-9) { m[i] = 0; m[i + 1] = 0; continue; }
		const a = (m[i] ?? 0) / di;
		const b = (m[i + 1] ?? 0) / di;
		const s = a * a + b * b;
		if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * di; m[i + 1] = t * b * di; }
	}
	return m;
})();

/** Clinical C1 monotone Hermite DEJ tone curve mapping dimensionless `u` into `[0, 238]`. */
export function evalClinicalCrispDejTone(u: number): number {
	if (!Number.isFinite(u)) return 0;
	const n = CRISP_X.length;
	const x0 = CRISP_X[0] ?? 0;
	const xLast = CRISP_X[n - 1] ?? 1.85;
	if (u <= x0) return CRISP_Y[0] ?? 2.0;
	if (u >= xLast) return 224 + 14 * Math.tanh((u - xLast) * 0.55);
	let lo = 0;
	for (let i = 0; i < n - 1; i++) {
		if (u >= (CRISP_X[i] ?? 0) && u <= (CRISP_X[i + 1] ?? 0)) { lo = i; break; }
	}
	const xl = CRISP_X[lo] ?? 0;
	const h = (CRISP_X[lo + 1] ?? xl + 1) - xl;
	const t = (u - xl) / h;
	const t2 = t * t;
	const t3 = t2 * t;
	return clamp(
		(2 * t3 - 3 * t2 + 1) * (CRISP_Y[lo] ?? 0) +
			(t3 - 2 * t2 + t) * h * (CRISP_M[lo] ?? 0) +
			(-2 * t3 + 3 * t2) * (CRISP_Y[lo + 1] ?? 0) +
			(t3 - t2) * h * (CRISP_M[lo + 1] ?? 0),
		0,
		238,
	);
}

/** Evaluates tilted plane world Z (mm) at `(wx, wy)`. */
export function evalTiltedPlaneZ(plane: CbctMidrootPlane, wx: number, wy: number): number {
	return plane.z0Mm + plane.slopeX * (wx - plane.pivotX) + plane.slopeY * (wy - plane.pivotY);
}

function sampleVolumeValue(vol: CbctMidrootVolume, vx: number, vy: number, vz: number): number {
	const data = vol.data;
	if (!data) return Number.NaN;
	const w = vol.width, h = vol.height, d = vol.depth;
	const x0 = Math.floor(clamp(vx, 0, w - 1)), y0 = Math.floor(clamp(vy, 0, h - 1)), z0 = Math.floor(clamp(vz, 0, d - 1));
	const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), z1 = Math.min(d - 1, z0 + 1);
	const fx = clamp(vx - x0, 0, 1), fy = clamp(vy - y0, 0, 1), fz = clamp(vz - z0, 0, 1);
	const slice = w * h;
	const r00 = z0 * slice + y0 * w, r01 = z0 * slice + y1 * w, r10 = z1 * slice + y0 * w, r11 = z1 * slice + y1 * w;
	const c000 = data[r00 + x0] ?? Number.NaN, c100 = data[r00 + x1] ?? Number.NaN;
	const c010 = data[r01 + x0] ?? Number.NaN, c110 = data[r01 + x1] ?? Number.NaN;
	const c001 = data[r10 + x0] ?? Number.NaN, c101 = data[r10 + x1] ?? Number.NaN;
	const c011 = data[r11 + x0] ?? Number.NaN, c111 = data[r11 + x1] ?? Number.NaN;
	const iy0 = c000 + (c100 - c000) * fx + (c010 + (c110 - c010) * fx - (c000 + (c100 - c000) * fx)) * fy;
	const iy1 = c001 + (c101 - c001) * fx + (c011 + (c111 - c011) * fx - (c001 + (c101 - c001) * fx)) * fy;
	return ((iy0 + (iy1 - iy0) * fz) * vol.slope + vol.intercept) * (vol.extraGain ?? 1.0) + (vol.extraOff ?? 0.0);
}

function sampleDCenterAtWorldZ(
	dCenterMap: Float32Array, geo: CbctMidrootArchGeometry, col: number, worldZ: number, mapNs: number, mapNz: number,
): number {
	const sf = (col / Math.max(1, geo.outW - 1)) * (mapNs - 1);
	const zf = clamp(((worldZ - geo.volMinZ) / Math.max(1e-4, geo.volMaxZ - geo.volMinZ)) * (mapNz - 1), 0, mapNz - 1);
	const s0 = Math.floor(clamp(sf, 0, mapNs - 1)), s1 = Math.min(mapNs - 1, s0 + 1), fs = clamp(sf - s0, 0, 1);
	const z0 = Math.floor(zf), z1 = Math.min(mapNz - 1, z0 + 1), fz = zf - z0;
	const a = (dCenterMap[z0 * mapNs + s0] ?? 0) * (1 - fs) + (dCenterMap[z0 * mapNs + s1] ?? 0) * fs;
	const b = (dCenterMap[z1 * mapNs + s0] ?? 0) * (1 - fs) + (dCenterMap[z1 * mapNs + s1] ?? 0) * fs;
	return a * (1 - fz) + b * fz;
}

function solve3x3(A: readonly (readonly number[])[], b: readonly number[]): [number, number, number] | null {
	const M: [number, number, number, number][] = [
		[A[0]?.[0] ?? 0, A[0]?.[1] ?? 0, A[0]?.[2] ?? 0, b[0] ?? 0],
		[A[1]?.[0] ?? 0, A[1]?.[1] ?? 0, A[1]?.[2] ?? 0, b[1] ?? 0],
		[A[2]?.[0] ?? 0, A[2]?.[1] ?? 0, A[2]?.[2] ?? 0, b[2] ?? 0],
	];
	for (let col = 0; col < 3; col++) {
		let piv = col;
		for (let r = col + 1; r < 3; r++) {
			if (Math.abs(M[r]?.[col] ?? 0) > Math.abs(M[piv]?.[col] ?? 0)) piv = r;
		}
		const pivRow = M[piv], colRow = M[col];
		if (!pivRow || !colRow || Math.abs(pivRow[col] ?? 0) < 1e-10) return null;
		if (piv !== col) { M[col] = pivRow; M[piv] = colRow; }
		const active = M[col];
		if (!active) return null;
		const diag = active[col] ?? 0;
		for (let j = col; j < 4; j++) active[j] = (active[j] ?? 0) / diag;
		for (let r = 0; r < 3; r++) {
			if (r === col) continue;
			const target = M[r];
			if (!target) continue;
			const f = target[col] ?? 0;
			for (let j = col; j < 4; j++) target[j] = (target[j] ?? 0) - f * (active[j] ?? 0);
		}
	}
	return [M[0]?.[3] ?? 0, M[1]?.[3] ?? 0, M[2]?.[3] ?? 0];
}

/** Ridge-regularized Huber IRLS tilted jaw plane fitter (stable on unilateral and edentulous arcs). */
export function fitRobustTiltedJawPlane(
	pts: readonly CbctMidrootPlaneFitPoint[],
	fallbackZ: number,
	pivotFallback: { readonly x: number; readonly y: number },
	maxTiltDeg = CBCT_MIDROOT_MAX_PLANE_TILT_DEG,
): CbctMidrootPlane {
	const safeZ = Number.isFinite(fallbackZ) ? fallbackZ : 0;
	const safeX = Number.isFinite(pivotFallback.x) ? pivotFallback.x : 0;
	const safeY = Number.isFinite(pivotFallback.y) ? pivotFallback.y : 0;
	const valid = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z) && Number.isFinite(p.w) && p.w > 0);
	if (valid.length === 0) {
		return { pivotX: safeX, pivotY: safeY, z0Mm: safeZ, slopeX: 0, slopeY: 0, rollDeg: 0, pitchDeg: 0, stationCount: 0 };
	}
	let wTot = 0, px = 0, py = 0, pz = 0;
	for (const p of valid) { wTot += p.w; px += p.x * p.w; py += p.y * p.w; pz += p.z * p.w; }
	const wDen = Math.max(1e-9, wTot);
	px /= wDen; py /= wDen; pz /= wDen;
	const maxDeg = Number.isFinite(maxTiltDeg) && maxTiltDeg >= 0 ? maxTiltDeg : CBCT_MIDROOT_MAX_PLANE_TILT_DEG;
	const ridge = wTot * 260.0;
	const maxSlope = Math.tan((maxDeg * Math.PI) / 180);
	let c0 = pz, a = 0, b = 0;
	for (let iter = 0; iter < 12; iter++) {
		const r0: [number, number, number] = [1e-6, 0, 0];
		const r1: [number, number, number] = [0, ridge, 0];
		const r2: [number, number, number] = [0, 0, ridge];
		const rhs: [number, number, number] = [0, 0, 0];
		for (const p of valid) {
			const dx = p.x - px, dy = p.y - py;
			const res = p.z - (c0 + a * dx + b * dy);
			const hw = iter === 0 ? 1.0 : Math.abs(res) <= 1.6 ? 1.0 : 1.6 / Math.abs(res);
			const w = p.w * hw;
			r0[0] += w; r0[1] += w * dx; r0[2] += w * dy;
			r1[0] += w * dx; r1[1] += w * dx * dx; r1[2] += w * dx * dy;
			r2[0] += w * dy; r2[1] += w * dx * dy; r2[2] += w * dy * dy;
			rhs[0] += w * p.z; rhs[1] += w * dx * p.z; rhs[2] += w * dy * p.z;
		}
		const sol = solve3x3([r0, r1, r2], rhs);
		if (!sol) break;
		c0 = sol[0]; a = clamp(sol[1], -maxSlope, maxSlope); b = clamp(sol[2], -maxSlope, maxSlope);
	}
	return {
		pivotX: px, pivotY: py, z0Mm: normalizeZero(Number(c0.toFixed(4))), slopeX: a, slopeY: b,
		rollDeg: normalizeZero(Number(((Math.atan(a) * 180) / Math.PI).toFixed(2))),
		pitchDeg: normalizeZero(Number(((Math.atan(b) * 180) / Math.PI).toFixed(2))),
		stationCount: valid.length,
	};
}

function probeStation(
	vol: CbctMidrootVolume, anc: UniversalAnchors, boneThr: number, geo: CbctMidrootArchGeometry,
	dCenterMap: Float32Array, col: number, worldZ: number, mapNs: number, mapNz: number,
): StationSample | null {
	const { x: ox, y: oy, z: oz } = vol.originMm;
	const invSx = 1 / vol.spacingMm.x, invSy = 1 / vol.spacingMm.y, invSz = 1 / vol.spacingMm.z;
	const maxVx = vol.width - 1, maxVy = vol.height - 1, maxVz = vol.depth - 1;
	const vz = (worldZ - oz) * invSz;
	if (!Number.isFinite(vz) || vz < 1 || vz > maxVz - 1) return null;
	const dc = sampleDCenterAtWorldZ(dCenterMap, geo, col, worldZ, mapNs, mapNz);
	const bx = geo.colPtX[col] ?? 0, by = geo.colPtY[col] ?? 0;
	const nx = geo.colNormX[col] ?? 0, ny = geo.colNormY[col] ?? 0;
	const tx = geo.colTanX[col] ?? 0, ty = geo.colTanY[col] ?? 0;
	const rLen = RADIAL_OFFS_MM.length, tLen = TANGENTIAL_OFFS_MM.length;
	const grid = new Array<number>(tLen * rLen).fill(Number.NaN);
	let tot = 0, buccBone = 0, buccTot = 0, lingBone = 0, lingTot = 0;
	let innerAir = 0, innerTot = 0, outerAir = 0, outerTot = 0;
	let innerRoot = 0, metalCore = 0, coreTot = 0, maxUCore = 0;
	let hasBrightMetal = false, wideDarkHit = 0, wideTot = 0;

	for (let ti = 0; ti < tLen; ti++) {
		const tOff = TANGENTIAL_OFFS_MM[ti] ?? 0;
		const baseTx = bx + tx * tOff, baseTy = by + ty * tOff;
		for (let ri = 0; ri < rLen; ri++) {
			const rOff = RADIAL_OFFS_MM[ri] ?? 0;
			const vx = (baseTx + nx * (dc + rOff) - ox) * invSx, vy = (baseTy + ny * (dc + rOff) - oy) * invSy;
			if (!Number.isFinite(vx) || !Number.isFinite(vy) || vx < 0 || vx > maxVx || vy < 0 || vy > maxVy) continue;
			let uSum = 0, uCnt = 0;
			for (const dz of SLAB_DZ_MM) {
				const vzt = (worldZ + dz - oz) * invSz;
				if (!Number.isFinite(vzt) || vzt < 0 || vzt > maxVz) continue;
				const raw = sampleVolumeValue(vol, vx, vy, vzt);
				if (Number.isFinite(raw)) { uSum += snapDimensionlessU(valueToU(raw, anc)); uCnt++; }
			}
			if (uCnt === 0) continue;
			const u = snapDimensionlessU(uSum / uCnt), uCap = Math.min(1.2, u);
			grid[ti * rLen + ri] = uCap; tot++;
			if (u >= 1.28) hasBrightMetal = true;
			if (u <= 0.14) wideDarkHit++;
			wideTot++;
			if (rOff >= 3.4) { buccTot++; if (u >= boneThr && u < 0.9) buccBone++; if (u <= 0.17) outerAir++; outerTot++; }
			else if (rOff <= -3.4) { lingTot++; if (u >= boneThr && u < 0.9) lingBone++; if (rOff <= -4.9) { if (u <= 0.17) outerAir++; outerTot++; } }
			if (rOff >= -4.0 && rOff <= 2.5) { innerTot++; if (u <= 0.16) innerAir++; }
			if (Math.abs(rOff) <= 2.2) { coreTot++; if (u > maxUCore) maxUCore = u; if (uCap >= 0.62) innerRoot++; if (u >= 1.28) metalCore++; }
		}
	}
	if (tot < 18) return null;

	let diffSq = 0, diffN = 0, radVarSum = 0, radVarN = 0;
	for (let ri = 3; ri <= 7; ri++) {
		let rSum = 0, rCnt = 0;
		for (let ti = 0; ti < tLen; ti++) {
			const val = grid[ti * rLen + ri] ?? Number.NaN;
			if (!Number.isFinite(val)) continue;
			rSum += val; rCnt++;
			if (ti > 0) {
				const prev = grid[(ti - 1) * rLen + ri] ?? Number.NaN;
				if (Number.isFinite(prev)) { const d = val - prev; diffSq += d * d; diffN++; }
			}
		}
		if (rCnt >= 3) {
			const mu = rSum / rCnt; let vSum = 0;
			for (let ti = 0; ti < tLen; ti++) { const val = grid[ti * rLen + ri] ?? Number.NaN; if (Number.isFinite(val)) vSum += (val - mu) ** 2; }
			radVarSum += Math.sqrt(vSum / rCnt); radVarN++;
		}
	}
	const buccF = buccTot > 0 ? buccBone / buccTot : 0, lingF = lingTot > 0 ? lingBone / lingTot : 0;
	const boneJacket = Math.min(buccF, lingF) * 0.7 + 0.5 * (buccF + lingF) * 0.3;
	const innerRootFrac = coreTot > 0 ? innerRoot / coreTot : 0;
	const metalCoreFrac = coreTot > 0 ? metalCore / coreTot : 0;
	const metalAdjDarkFrac = hasBrightMetal ? wideDarkHit / Math.max(1, wideTot) : 0;
	const innerAirFrac = innerTot > 0 ? innerAir / innerTot : 1;
	const outerAirFrac = outerTot > 0 ? outerAir / outerTot : 0;
	const rootMod = 0.65 * (diffN > 0 ? Math.sqrt(diffSq / diffN) : 0) + 0.35 * (radVarN > 0 ? radVarSum / radVarN : 0);
	const crownExposed = maxUCore >= 0.76 && boneJacket < 0.32 ? smoothstep(0.1, 0.38, outerAirFrac) * (1 - boneJacket) : 0;
	const rawQuality =
		(0.15 + 0.85 * smoothstep(0.08, 0.42, boneJacket)) *
		(0.1 + 0.9 * smoothstep(0.08, 0.42, innerRootFrac)) *
		(0.18 + 0.82 * smoothstep(0.04, 0.2, rootMod)) *
		(1.0 - smoothstep(0.14, 0.38, innerAirFrac)) *
		Math.max(0.02, 1.0 - crownExposed * 2.2) *
		(1.0 - 0.85 * Math.max(smoothstep(0.04, 0.2, metalCoreFrac), smoothstep(0.03, 0.14, metalAdjDarkFrac)));
	return { offsetMm: 0, zMm: worldZ, boneJacket, innerRootFrac, metalCoreFrac, metalAdjDarkFrac, rootMod, innerAirFrac, outerAirFrac, crownExposed, rawQuality };
}

function measurePlaneRaw(
	vol: CbctMidrootVolume, anc: UniversalAnchors, boneThr: number, geo: CbctMidrootArchGeometry,
	dCenterMap: Float32Array, validCols: readonly number[], basePlane: CbctMidrootPlane,
	jaw: CbctMidrootJaw, offsetMm: number, mapNs: number, mapNz: number,
): RawAggLevel {
	const z0 = basePlane.z0Mm + (jaw === "maxilla" ? 1 : -1) * offsetMm;
	const shiftPlane: CbctMidrootPlane = { ...basePlane, z0Mm: z0 };
	let bj = 0, mod = 0, ir = 0, met = 0, metDk = 0, iAir = 0, cr = 0, sinCols = 0, n = 0;
	for (const c of validCols) {
		const st = probeStation(vol, anc, boneThr, geo, dCenterMap, c, evalTiltedPlaneZ(shiftPlane, geo.colPtX[c] ?? 0, geo.colPtY[c] ?? 0), mapNs, mapNz);
		if (!st) continue;
		n++; bj += st.boneJacket; mod += st.rootMod; ir += st.innerRootFrac; met += st.metalCoreFrac;
		metDk += st.metalAdjDarkFrac; iAir += st.innerAirFrac; cr += st.crownExposed;
		if (st.innerAirFrac >= 0.22) sinCols++;
	}
	if (n === 0) {
		return { offsetMm: Number(offsetMm.toFixed(2)), z0Mm: Number(z0.toFixed(2)), boneJacket: 0, rootMod: 0, innerRootFrac: 0, metalCoreFrac: 0, metalAdjDarkFrac: 0, innerAirFrac: 1, sinusFrac: 1, crownExposedAvg: 0 };
	}
	return {
		offsetMm: Number(offsetMm.toFixed(2)), z0Mm: Number(z0.toFixed(2)),
		boneJacket: bj / n, rootMod: mod / n, innerRootFrac: ir / n, metalCoreFrac: met / n,
		metalAdjDarkFrac: metDk / n, innerAirFrac: iAir / n, sinusFrac: sinCols / n, crownExposedAvg: cr / n,
	};
}

function scorePlaneLevel(lv: RawAggLevel, maxBj: number, cleanRefMod: number): CbctMidrootLevelScore {
	const boneFrac = maxBj > 1e-4 ? clamp(lv.boneJacket / maxBj, 0, 1.1) : 1;
	const modRatio = cleanRefMod > 1e-4 ? clamp(lv.rootMod / cleanRefMod, 0, 1.15) : 1;
	const basalDrop = 1.0 - smoothstep(0.55, 0.9, modRatio);
	const metalPenalty = Math.max(smoothstep(0.015, 0.085, lv.metalCoreFrac), smoothstep(0.008, 0.055, lv.metalAdjDarkFrac));
	const sinusPenalty = Math.max(smoothstep(0.1, 0.3, lv.innerAirFrac), smoothstep(0.12, 0.38, lv.sinusFrac));
	const crownPenalty = clamp(lv.crownExposedAvg * 2.2, 0, 1);
	const totalScore =
		(0.2 + 0.8 * boneFrac) * smoothstep(0.1, 0.44, lv.innerRootFrac) * smoothstep(0.05, 0.22, lv.rootMod) *
		(1.0 - 0.92 * sinusPenalty) * (1.0 - 0.85 * metalPenalty) * (1.0 - 0.85 * crownPenalty) * (1.0 - 0.72 * basalDrop);
	return {
		offsetMm: lv.offsetMm, z0Mm: lv.z0Mm,
		boneJacket: Number(lv.boneJacket.toFixed(4)), rootMod: Number(lv.rootMod.toFixed(4)),
		innerRootFrac: Number(lv.innerRootFrac.toFixed(4)), metalCoreFrac: Number(lv.metalCoreFrac.toFixed(4)),
		metalAdjDarkFrac: Number(lv.metalAdjDarkFrac.toFixed(4)), innerAirFrac: Number(lv.innerAirFrac.toFixed(4)),
		sinusFrac: Number(lv.sinusFrac.toFixed(4)), crownPenalty: Number(crownPenalty.toFixed(4)),
		metalPenalty: Number(metalPenalty.toFixed(4)), sinusPenalty: Number(sinusPenalty.toFixed(4)),
		basalDrop: Number(basalDrop.toFixed(4)), totalScore: Number(totalScore.toFixed(5)),
	};
}

function makeEmptyFallbackSelection(jaw: CbctMidrootJaw, zStart: number, reason: string): CbctMidrootSelection {
	const safeZ = Number.isFinite(zStart) ? normalizeZero(Number(zStart.toFixed(4))) : 0;
	const plane: CbctMidrootPlane = { pivotX: 0, pivotY: 0, z0Mm: safeZ, slopeX: 0, slopeY: 0, rollDeg: 0, pitchDeg: 0, stationCount: 0 };
	const levelScore: CbctMidrootLevelScore = {
		offsetMm: 0, z0Mm: safeZ, boneJacket: 0, rootMod: 0, innerRootFrac: 0, metalCoreFrac: 0,
		metalAdjDarkFrac: 0, innerAirFrac: 1, sinusFrac: 1, crownPenalty: 0, metalPenalty: 0, sinusPenalty: 1, basalDrop: 0, totalScore: 0,
	};
	return {
		jaw, zStartMm: normalizeZero(Number(safeZ.toFixed(2))), scanMaxMm: 0, plane, chosenOffsetMm: 0,
		usedFallback: true, fallbackReason: reason, levelScore, cleanRefPeakMod: 0, maxBoneJacket: 0, depthCurve2to15: [],
		metrics: { ...levelScore, jaw, pitchDeg: 0, rollDeg: 0, stationCount: 0, usedFallback: true, fallbackReason: reason, cleanRefPeakMod: 0, maxBoneJacket: 0 },
	};
}

/** Selects the optimal tilted mid-root axial plane for maxilla or mandible (exact V11.3g algorithm). */
export function selectMidrootAxialPlane(params: SelectMidrootAxialPlaneParams): CbctMidrootSelection {
	const { volume: vol, anchors: anc, geometry: geo, dCenterMap, jaw, trabecularThresholdU: boneThr } = params;
	const mapNs = params.mapNs ?? CBCT_MIDROOT_DEFAULT_MAP_NS;
	const mapNz = params.mapNz ?? CBCT_MIDROOT_DEFAULT_MAP_NZ;
	const dir = jaw === "maxilla" ? 1 : -1;
	const zStart = jaw === "maxilla" ? geo.zMaxC : geo.zMandC;
	if (
		!vol.data || vol.width < 2 || vol.height < 2 || vol.depth < 2 || vol.data.length < vol.width * vol.height * vol.depth ||
		!Number.isFinite(vol.spacingMm.x) || vol.spacingMm.x <= 0 || !Number.isFinite(vol.spacingMm.y) || vol.spacingMm.y <= 0 ||
		!Number.isFinite(vol.spacingMm.z) || vol.spacingMm.z <= 0 || !Number.isFinite(vol.slope) || !Number.isFinite(vol.intercept) ||
		!Number.isFinite(boneThr) || geo.outW < 1 || dCenterMap.length < mapNs * mapNz ||
		!Number.isFinite(zStart) || !Number.isFinite(geo.volMinZ) || !Number.isFinite(geo.volMaxZ) || geo.volMaxZ <= geo.volMinZ || !Number.isFinite(geo.heightMm)
	) {
		return makeEmptyFallbackSelection(jaw, zStart, "empty_or_invalid_volume");
	}
	const zMinClamp = geo.volMinZ + 2.0, zMaxClamp = geo.volMaxZ - 2.0;
	if (zMaxClamp < zMinClamp) return makeEmptyFallbackSelection(jaw, clamp(zStart, geo.volMinZ, geo.volMaxZ), "volume_z_span_too_thin");
	const scanMaxMm = Number(clamp(geo.heightMm * 0.26, 11.0, 21.0).toFixed(1));
	const validCols: number[] = [];
	for (let c = 0; c < geo.outW; c += Math.max(1, Math.floor(geo.outW / 38))) if ((geo.colValidFrac[c] ?? 0) >= 0.45) validCols.push(c);
	if (validCols.length < 10) {
		validCols.length = 0;
		for (let c = 0; c < geo.outW; c += Math.max(1, Math.floor(geo.outW / 30))) validCols.push(c);
	}
	const fitPts: CbctMidrootPlaneFitPoint[] = [];
	for (const c of validCols) {
		const trace: StationSample[] = [];
		for (let off = 0.0; off <= scanMaxMm + 0.01; off += 0.75) {
			const wz = zStart + dir * off;
			if (wz < zMinClamp || wz > zMaxClamp) continue;
			const st = probeStation(vol, anc, boneThr, geo, dCenterMap, c, wz, mapNs, mapNz);
			if (st) trace.push({ ...st, offsetMm: off });
		}
		if (trace.length < 5) continue;
		const zEntryIdx = trace.findIndex((s) => s.boneJacket >= 0.22 && s.crownExposed < 0.18 && s.innerAirFrac < 0.24);
		if (zEntryIdx < 0) continue;
		let peakQ = 0;
		for (let i = zEntryIdx; i < trace.length; i++) {
			const s = trace[i];
			if (!s) continue;
			if (jaw === "maxilla" && i > zEntryIdx + 2 && s.innerAirFrac >= 0.26) break;
			if (s.rawQuality > peakQ) peakQ = s.rawQuality;
		}
		if (peakQ < 0.08) continue;
		let wSum = 0, zSum = 0, started = false, lowRun = 0;
		for (let i = zEntryIdx; i < trace.length; i++) {
			const s = trace[i];
			if (!s) continue;
			if (jaw === "maxilla" && started && s.innerAirFrac >= 0.26) break;
			if (s.rawQuality >= 0.42 * peakQ && s.innerAirFrac < 0.24) {
				started = true; lowRun = 0; const w = s.rawQuality * s.rawQuality; wSum += w; zSum += s.zMm * w;
			} else if (started && ++lowRun >= 2) break;
		}
		if (wSum > 0) fitPts.push({ x: geo.colPtX[c] ?? 0, y: geo.colPtY[c] ?? 0, z: zSum / wSum, w: peakQ });
	}
	let sumX = 0, sumY = 0;
	for (const c of validCols) { sumX += geo.colPtX[c] ?? 0; sumY += geo.colPtY[c] ?? 0; }
	const pivotFallback = { x: validCols.length > 0 ? sumX / validCols.length : 0, y: validCols.length > 0 ? sumY / validCols.length : 0 };
	const fitPlane = fitRobustTiltedJawPlane(fitPts, clamp(zStart + dir * 6.0, zMinClamp, zMaxClamp), pivotFallback);
	const baseAtZero: CbctMidrootPlane = { ...fitPlane, z0Mm: zStart };
	const maxOffProbe = Math.min(scanMaxMm, 18.0);
	const rawLevels: RawAggLevel[] = [];
	for (let o = 1.5; o <= maxOffProbe + 0.01; o += 0.5) {
		rawLevels.push(measurePlaneRaw(vol, anc, boneThr, geo, dCenterMap, validCols, baseAtZero, jaw, Number(o.toFixed(1)), mapNs, mapNz));
	}
	if (rawLevels.length === 0) return makeEmptyFallbackSelection(jaw, clamp(zStart + dir * 6.0, zMinClamp, zMaxClamp), "no_probe_levels_in_range");
	const maxBj = Math.max(...rawLevels.map((l) => l.boneJacket), 1e-4);
	const bjFloor = Math.max(0.16, maxBj * 0.65);
	// Bone-enclosed, sinus-free, metal-free reference peak modulation (prevents crown/metal poisoning of basalDrop).
	let cleanRefMod = 0;
	for (const l of rawLevels) {
		if (l.innerAirFrac < 0.18 && l.metalCoreFrac < 0.045 && l.metalAdjDarkFrac < 0.03 && l.boneJacket >= bjFloor) {
			if (l.rootMod > cleanRefMod) cleanRefMod = l.rootMod;
		}
	}
	if (cleanRefMod < 1e-4) {
		for (const l of rawLevels) if (l.innerAirFrac < 0.22 && l.rootMod > cleanRefMod) cleanRefMod = l.rootMod;
	}
	const scored = rawLevels.map((l) => scorePlaneLevel(l, maxBj, cleanRefMod));
	const fitOffAtPivot = clamp(dir * (fitPlane.z0Mm - zStart), 2.5, maxOffProbe);
	let bestIdx = 0, bestSm = -1;
	for (let i = 0; i < scored.length; i++) {
		const curLevel = scored[i];
		const sm = (scored[Math.max(0, i - 1)]?.totalScore ?? 0) * 0.25 + (curLevel?.totalScore ?? 0) * 0.5 + (scored[Math.min(scored.length - 1, i + 1)]?.totalScore ?? 0) * 0.25;
		const distFit = (curLevel?.offsetMm ?? 0) - fitOffAtPivot;
		const comb = sm * (0.85 + 0.15 * Math.exp(-(distFit * distFit) / (2 * 2.8 * 2.8)));
		if (comb > bestSm) { bestSm = comb; bestIdx = i; }
	}
	const best = scored[bestIdx] ?? scored[0];
	if (!best) return makeEmptyFallbackSelection(jaw, clamp(zStart + dir * 6.0, zMinClamp, zMaxClamp), "no_scored_levels");
	const chosenZ0 = clamp(zStart + dir * best.offsetMm, zMinClamp, zMaxClamp);
	const usedFallback = fitPts.length < 4 || best.totalScore < 0.04;
	const fallbackReason = fitPts.length < 4 ? "too_few_tooth_stations_flat_fallback" : best.totalScore < 0.04 ? "low_root_island_score_safe_clamp" : "";
	const finalPlane: CbctMidrootPlane = usedFallback && fitPts.length < 4
		? { ...fitPlane, z0Mm: clamp(zStart + dir * 6.0, zMinClamp, zMaxClamp), slopeX: 0, slopeY: 0, rollDeg: 0, pitchDeg: 0 }
		: { ...fitPlane, z0Mm: normalizeZero(Number(chosenZ0.toFixed(4))) };
	const chosenOffsetMm = normalizeZero(Number(Math.abs(finalPlane.z0Mm - zStart).toFixed(2)));
	const cleanRefPeakMod = Number(cleanRefMod.toFixed(4));
	const maxBoneJacket = Number(maxBj.toFixed(4));
	const depthCurve2to15 = scored.filter((s) => s.offsetMm >= 2 && s.offsetMm <= 15 && Math.abs(s.offsetMm - Math.round(s.offsetMm)) < 1e-4);
	return {
		jaw, zStartMm: normalizeZero(Number(zStart.toFixed(2))), scanMaxMm, plane: finalPlane, chosenOffsetMm, usedFallback, fallbackReason,
		levelScore: best, cleanRefPeakMod, maxBoneJacket, depthCurve2to15,
		metrics: { ...best, offsetMm: chosenOffsetMm, z0Mm: finalPlane.z0Mm, jaw, pitchDeg: finalPlane.pitchDeg, rollDeg: finalPlane.rollDeg, stationCount: finalPlane.stationCount, usedFallback, fallbackReason, cleanRefPeakMod, maxBoneJacket },
	};
}

/** Renders the baseline AVG 2.0 mm tilted axial slab as RGBA bytes (`Uint8ClampedArray`). */
export function renderTiltedAxialSlab(params: RenderTiltedAxialSlabParams): Uint8ClampedArray {
	const { volume: vol, anchors: anc, plane } = params;
	const outW = Math.max(0, Math.floor(params.outW)), outH = Math.max(0, Math.floor(params.outH));
	const rgba = new Uint8ClampedArray(outW * outH * 4);
	if (
		outW === 0 || outH === 0 || !vol.data || vol.width < 1 || vol.height < 1 || vol.depth < 1 ||
		vol.data.length < vol.width * vol.height * vol.depth || !Number.isFinite(vol.spacingMm.x) || vol.spacingMm.x <= 0 ||
		!Number.isFinite(vol.spacingMm.y) || vol.spacingMm.y <= 0 || !Number.isFinite(vol.spacingMm.z) || vol.spacingMm.z <= 0 ||
		!Number.isFinite(plane.z0Mm) || !Number.isFinite(plane.slopeX) || !Number.isFinite(plane.slopeY)
	) return rgba;
	const slabHalfMm = params.slabHalfMm !== undefined && Number.isFinite(params.slabHalfMm) && params.slabHalfMm >= 0 ? params.slabHalfMm : CBCT_MIDROOT_BASELINE_SLAB_HALF_MM;
	const slabSamples = params.slabSamples !== undefined && Number.isFinite(params.slabSamples) && params.slabSamples >= 1 ? Math.floor(params.slabSamples) : CBCT_MIDROOT_BASELINE_SLAB_SAMPLES;
	const { x: ox, y: oy, z: oz } = vol.originMm;
	const physW = vol.physicalSizeMm.x, physH = vol.physicalSizeMm.y;
	const invSx = 1 / vol.spacingMm.x, invSy = 1 / vol.spacingMm.y, invSz = 1 / vol.spacingMm.z;
	const maxVx = vol.width - 1, maxVy = vol.height - 1, maxVz = vol.depth - 1;
	const nLen = Math.hypot(-plane.slopeX, -plane.slopeY, 1);
	const nx = -plane.slopeX / nLen, ny = -plane.slopeY / nLen, nz = 1 / nLen;
	const stepOff = slabSamples > 1 ? (2 * slabHalfMm) / (slabSamples - 1) : 0;
	const startOff = slabSamples > 1 ? -slabHalfMm : 0;
	for (let r = 0; r < outH; r++) {
		const wy0 = oy + ((r + 0.5) / outH) * physH;
		for (let c = 0; c < outW; c++) {
			const wx0 = ox + ((c + 0.5) / outW) * physW;
			const wz0 = evalTiltedPlaneZ(plane, wx0, wy0);
			let sum = 0, cnt = 0;
			for (let t = 0; t < slabSamples; t++) {
				const off = startOff + t * stepOff;
				const vx = (wx0 + nx * off - ox) * invSx, vy = (wy0 + ny * off - oy) * invSy, vz = (wz0 + nz * off - oz) * invSz;
				if (vx >= 0 && vx <= maxVx && vy >= 0 && vy <= maxVy && vz >= 0 && vz <= maxVz) {
					const raw = sampleVolumeValue(vol, vx, vy, vz);
					if (Number.isFinite(raw)) { sum += valueToU(raw, anc); cnt++; }
				}
			}
			const g = cnt > 0 ? clamp(Math.round(evalClinicalCrispDejTone(sum / cnt)), 0, 238) : 0;
			const o = (r * outW + c) * 4;
			rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = 255;
		}
	}
	return rgba;
}
