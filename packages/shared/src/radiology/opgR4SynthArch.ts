/**
 * DENTE CRM — W0b-R4 `R4_SYNTH` `EXP4 H5c` Posterior Ramus & FOV-Safe Arch Refinement
 *
 * Pure browser + Node ESM zero-dependency module (1:1 port of accepted `W0b-R4 H5c`,
 * boneEdge margin preservation, damped distal air decay `0.78^k`, FOV-bounded `<= 6mm` pad).
 */

import type { OpgR4AdaptiveLevels, OpgR4VolumeAccessor } from "./opgR4SynthTone.js";

export interface OpgR4Point2D {
	readonly x: number;
	readonly y: number;
}

export interface OpgR4ArchRefinementResult {
	readonly splinePointsMm: readonly OpgR4Point2D[];
	readonly totalArcLengthMm: number;
	readonly trimmedRMm: number;
	readonly trimmedLMm: number;
	readonly paddedRMm: number;
	readonly paddedLMm: number;
	readonly boneEdgeRMm: number;
	readonly boneEdgeLMm: number;
	readonly ramusShiftRMm: number;
	readonly ramusShiftLMm: number;
	readonly applied: boolean;
}

const H5C_SOFT_MARGIN_MM = 12.0;
const H5C_BONE_MARGIN_MM = 17.0;
const H5C_Z_LO_OFF_MM = -20.0;
const H5C_Z_HI_OFF_MM = 6.0;
const H5C_FOV_MARGIN_MM = 2.0;
const H5C_MAX_PAD_MM = 6.0;
const H5C_MAX_RAMUS_TRACE_MM = 32.0;
const H5C_RAMUS_STEP_MM = 2.0;
const H5C_RAMUS_POST_MARGIN_MM = 4.0;
const H5C_RAMUS_MAX_TURN_RAD = (11 * Math.PI) / 180;
const H5C_RAMUS_MAX_FLARE_RAD = (34 * Math.PI) / 180;
const H5C_RAMUS_BONE_FRAC_THR = 0.5;
const H5C_RAMUS_Z_LO_MM = -14.0;
const H5C_RAMUS_Z_HI_MM = 4.0;
const H5C_VACUUM_SOFT_THR = 0.25;

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
	const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
	return t * t * (3 - 2 * t);
}

/** Strict physical FOV XY boundary check (`origin + margin .. origin + phys - margin`). */
export function isOpgR4PointInsideWorldXY(
	vol: OpgR4VolumeAccessor,
	x: number,
	y: number,
	marginMm = 2.0,
): boolean {
	if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
	return (
		x >= vol.originMm.x + marginMm &&
		x <= vol.originMm.x + vol.physicalSizeMm.x - marginMm &&
		y >= vol.originMm.y + marginMm &&
		y <= vol.originMm.y + vol.physicalSizeMm.y - marginMm
	);
}

/** Affine-invariant trilinear volume value sampler (`(raw * slope + intercept) * gain + off`). */
export function sampleOpgR4VolumeValue(
	vol: OpgR4VolumeAccessor,
	vx: number,
	vy: number,
	vz: number,
): number {
	const data = vol.data;
	if (!data) return Number.NaN;
	const w = vol.width;
	const h = vol.height;
	const d = vol.depth;
	const x0 = Math.floor(clamp(vx, 0, w - 1));
	const y0 = Math.floor(clamp(vy, 0, h - 1));
	const z0 = Math.floor(clamp(vz, 0, d - 1));
	const x1 = Math.min(w - 1, x0 + 1);
	const y1 = Math.min(h - 1, y0 + 1);
	const z1 = Math.min(d - 1, z0 + 1);
	const fx = clamp(vx - x0, 0, 1);
	const fy = clamp(vy - y0, 0, 1);
	const fz = clamp(vz - z0, 0, 1);
	const slice = w * h;
	const r00 = z0 * slice + y0 * w;
	const r01 = z0 * slice + y1 * w;
	const r10 = z1 * slice + y0 * w;
	const r11 = z1 * slice + y1 * w;
	const c000 = data[r00 + x0] ?? Number.NaN;
	const c100 = data[r00 + x1] ?? Number.NaN;
	const c010 = data[r01 + x0] ?? Number.NaN;
	const c110 = data[r01 + x1] ?? Number.NaN;
	const c001 = data[r10 + x0] ?? Number.NaN;
	const c101 = data[r10 + x1] ?? Number.NaN;
	const c011 = data[r11 + x0] ?? Number.NaN;
	const c111 = data[r11 + x1] ?? Number.NaN;
	const iy00 = c000 + (c100 - c000) * fx;
	const iy01 = c010 + (c110 - c010) * fx;
	const iy10 = c001 + (c101 - c001) * fx;
	const iy11 = c011 + (c111 - c011) * fx;
	const i0 = iy00 + (iy01 - iy00) * fy;
	const i1 = iy10 + (iy11 - iy10) * fy;
	const raw = i0 + (i1 - i0) * fz;
	return (raw * vol.slope + vol.intercept) * (vol.extraGain ?? 1.0) + (vol.extraOff ?? 0.0);
}

/** Resamples a 2D polyline at uniform arc-length spacing `dsMm`. */
export function resampleOpgR4Polyline(pts: readonly OpgR4Point2D[], dsMm: number): OpgR4Point2D[] {
	if (pts.length < 2) return pts.map((p) => ({ x: p.x, y: p.y }));
	const cum: number[] = [0];
	for (let i = 1; i < pts.length; i++) {
		const prev = pts[i - 1];
		const cur = pts[i];
		const prevCum = cum[i - 1] ?? 0;
		cum.push(prev && cur ? prevCum + Math.hypot(cur.x - prev.x, cur.y - prev.y) : prevCum);
	}
	const tot = cum[cum.length - 1] ?? 0;
	if (tot < 1e-3 || dsMm <= 1e-6) return pts.map((p) => ({ x: p.x, y: p.y }));
	const n = Math.max(2, Math.round(tot / dsMm) + 1);
	const out: OpgR4Point2D[] = [];
	let j = 0;
	for (let k = 0; k < n; k++) {
		const s = (k / (n - 1)) * tot;
		while (j < pts.length - 2 && (cum[j + 1] ?? 0) < s) j++;
		const c0 = cum[j] ?? 0;
		const c1 = cum[j + 1] ?? c0;
		const d = c1 - c0;
		const t = d > 1e-6 ? (s - c0) / d : 0;
		const a = pts[j];
		const b = pts[j + 1] ?? a;
		if (a && b) {
			out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
		}
	}
	return out;
}

function polylineLengthMm(pts: readonly OpgR4Point2D[]): number {
	let sum = 0;
	for (let i = 1; i < pts.length; i++) {
		const prev = pts[i - 1];
		const cur = pts[i];
		if (prev && cur) sum += Math.hypot(cur.x - prev.x, cur.y - prev.y);
	}
	return Number(sum.toFixed(1));
}

function hasValidSpacing(vol: OpgR4VolumeAccessor): boolean {
	return (
		Number.isFinite(vol.spacingMm.x) && vol.spacingMm.x > 0 &&
		Number.isFinite(vol.spacingMm.y) && vol.spacingMm.y > 0 &&
		Number.isFinite(vol.spacingMm.z) && vol.spacingMm.z > 0 &&
		Number.isFinite(vol.originMm.x) &&
		Number.isFinite(vol.originMm.y) &&
		Number.isFinite(vol.originMm.z) &&
		Number.isFinite(vol.physicalSizeMm.x) && vol.physicalSizeMm.x > 0 &&
		Number.isFinite(vol.physicalSizeMm.y) && vol.physicalSizeMm.y > 0 &&
		Number.isFinite(vol.physicalSizeMm.z) && vol.physicalSizeMm.z > 0
	);
}

/**
 * Traces connected mandibular ramus bone past a distal curve endpoint using affine-invariant
 * density levels (`boneThr`), stopping cleanly behind the posterior ramus border (plus a
 * bounded margin) or at FOV bounds. Blocks medial curl toward C1/C2 spine and wide cheek hooks.
 */
function traceDistalRamusContinuation(params: {
	readonly vol: OpgR4VolumeAccessor;
	readonly origin: OpgR4Point2D;
	readonly initDx: number;
	readonly initDy: number;
	readonly postUx: number;
	readonly postUy: number;
	readonly endMidX: number;
	readonly endMidY: number;
	readonly centerZMm: number;
	readonly boneThr: number;
	readonly softThr: number;
	readonly fallbackPadMm: number;
	readonly hasArchAxes: boolean;
	readonly minMidlineDistOverride?: number | undefined;
}): { readonly ext: OpgR4Point2D[]; readonly lastBoneStepMm: number; readonly entryShiftLatMm: number } {
	const {
		vol,
		origin,
		initDx,
		initDy,
		postUx,
		postUy,
		endMidX,
		endMidY,
		centerZMm,
		boneThr,
		softThr,
		fallbackPadMm,
		hasArchAxes,
	} = params;
	const { originMm: o, spacingMm: sp } = vol;
	const invSx = 1 / sp.x;
	const invSy = 1 / sp.y;
	const invSz = 1 / sp.z;
	const postBaseAngle = hasArchAxes ? Math.atan2(postUy, postUx) : Math.atan2(initDy, initDx);
	let curAngle = Math.atan2(initDy, initDx);
	const normalizeAng = (a: number): number => {
		let d = a;
		while (d > Math.PI) d -= Math.PI * 2;
		while (d < -Math.PI) d += Math.PI * 2;
		return d;
	};
	if (hasArchAxes) {
		const diff = normalizeAng(curAngle - postBaseAngle);
		curAngle = postBaseAngle + clamp(diff, -H5C_RAMUS_MAX_FLARE_RAD, H5C_RAMUS_MAX_FLARE_RAD);
	}

	// Outward lateral unit vector points away from midline toward ramus (never medially toward spine C1/C2).
	const relX = origin.x - endMidX;
	const relY = origin.y - endMidY;
	const projPost = relX * postUx + relY * postUy;
	const latRawX = relX - projPost * postUx;
	const latRawY = relY - projPost * postUy;
	const latLen = Math.hypot(latRawX, latRawY);
	const latUx = hasArchAxes && latLen >= 8.0 ? latRawX / latLen : -Math.sin(curAngle);
	const latUy = hasArchAxes && latLen >= 8.0 ? latRawY / latLen : Math.cos(curAngle);
	const lateralDistOf = (wx: number, wy: number): number =>
		(wx - endMidX) * latUx + (wy - endMidY) * latUy;
	const minMidlineDistMm = params.minMidlineDistOverride ?? 18.0;

	const sampleBoneAndSoftFrac = (wx: number, wy: number): { bone: number; soft: number } => {
		const vx = (wx - o.x) * invSx;
		const vy = (wy - o.y) * invSy;
		if (vx < 0 || vx > vol.width - 1 || vy < 0 || vy > vol.height - 1) return { bone: 0, soft: 0 };
		let bh = 0;
		let sh = 0;
		let tot = 0;
		for (let dz = H5C_RAMUS_Z_LO_MM; dz <= H5C_RAMUS_Z_HI_MM; dz += 3.0) {
			const vz = (centerZMm + dz - o.z) * invSz;
			if (vz < 0 || vz > vol.depth - 1) continue;
			tot++;
			const v = sampleOpgR4VolumeValue(vol, vx, vy, vz);
			if (v >= softThr) sh++;
			if (v >= boneThr) bh++;
		}
		return tot > 0 ? { bone: bh / tot, soft: sh / tot } : { bone: 0, soft: 0 };
	};

	const findRamusOffset = (
		cx: number,
		cy: number,
		ang: number,
		wideEntrySearch: boolean,
	): { found: boolean; offset: number; frac: number } => {
		let nx = -Math.sin(ang);
		let ny = Math.cos(ang);
		if (nx * latUx + ny * latUy < 0) {
			nx = -nx;
			ny = -ny;
		}
		const rMin = wideEntrySearch ? -6.0 : -7.0;
		const rMax = wideEntrySearch ? 12.0 : 7.0;
		const rs: number[] = [];
		const bfs: number[] = [];
		for (let r = rMin; r <= rMax + 1e-4; r += 1.0) {
			const wx = cx + nx * r;
			const wy = cy + ny * r;
			if (!isOpgR4PointInsideWorldXY(vol, wx, wy, H5C_FOV_MARGIN_MM)) continue;
			if (hasArchAxes && lateralDistOf(wx, wy) < minMidlineDistMm) continue;
			rs.push(r);
			bfs.push(sampleBoneAndSoftFrac(wx, wy).bone);
		}
		interface RamusComp { lo: number; hi: number; peakBf: number; minAbsR: number; sumR: number; cnt: number; }
		const comps: RamusComp[] = [];
		let cur: RamusComp | null = null;
		let lastHitR = -999;
		for (let i = 0; i < rs.length; i++) {
			const r = rs[i] ?? 0;
			const bf = bfs[i] ?? 0;
			if (bf >= H5C_RAMUS_BONE_FRAC_THR) {
				if (!cur || r - lastHitR > 2.1) {
					if (cur) comps.push(cur);
					cur = { lo: r, hi: r, peakBf: bf, minAbsR: Math.abs(r), sumR: r, cnt: 1 };
				} else {
					cur.hi = r;
					if (bf > cur.peakBf) cur.peakBf = bf;
					if (Math.abs(r) < cur.minAbsR) cur.minAbsR = Math.abs(r);
					cur.sumR += r;
					cur.cnt++;
				}
				lastHitR = r;
			}
		}
		if (cur) comps.push(cur);
		const maxAnchor = wideEntrySearch ? 11.0 : 5.5;
		const reachable = comps.filter((c) => c.minAbsR <= maxAnchor);
		const firstReachable = reachable[0];
		if (!firstReachable) return { found: false, offset: 0, frac: 0 };
		let best = firstReachable;
		let bestScore = -1;
		for (const c of reachable) {
			const score = c.peakBf / (1 + c.minAbsR * (wideEntrySearch ? 0.1 : 0.25));
			if (score > bestScore) {
				bestScore = score;
				best = c;
			}
		}
		// Pure geometric medial center of the bone blade (ignores bright buccal cortical asymmetry).
		const midEdge = 0.5 * (best.lo + best.hi);
		const meanCenter = best.cnt > 0 ? best.sumR / best.cnt : midEdge;
		return { found: true, offset: 0.7 * midEdge + 0.3 * meanCenter, frac: best.peakBf };
	};

	const initProbeX = origin.x + Math.cos(curAngle) * 2.0;
	const initProbeY = origin.y + Math.sin(curAngle) * 2.0;
	const coreHit = findRamusOffset(origin.x, origin.y, curAngle, false);
	const startHit = coreHit.found ? coreHit : findRamusOffset(origin.x, origin.y, curAngle, true);
	const aheadHit = startHit.found ? startHit : findRamusOffset(initProbeX, initProbeY, curAngle, true);
	if (!startHit.found && !aheadHit.found) {
		// Never extend fallback margin into exterior air/cylinder vacuum (`soft < H5C_VACUUM_SOFT_THR`).
		if (fallbackPadMm < 1.0) return { ext: [], lastBoneStepMm: 0, entryShiftLatMm: 0 };
		const straight: OpgR4Point2D[] = [];
		for (let s = 1; s <= Math.floor(fallbackPadMm); s++) {
			const qx = origin.x + initDx * s;
			const qy = origin.y + initDy * s;
			if (!isOpgR4PointInsideWorldXY(vol, qx, qy, H5C_FOV_MARGIN_MM)) break;
			if (sampleBoneAndSoftFrac(qx, qy).soft < H5C_VACUUM_SOFT_THR) break;
			straight.push({ x: qx, y: qy });
		}
		return { ext: straight, lastBoneStepMm: 0, entryShiftLatMm: 0 };
	}

	const maxSteps = Math.floor(H5C_MAX_RAMUS_TRACE_MM / H5C_RAMUS_STEP_MM);
	const ext: OpgR4Point2D[] = [];
	let cx = origin.x;
	let cy = origin.y;
	let totalS = 0;
	let lastBoneS = startHit.found ? 0 : -1;
	let missCount = 0;
	const originLat = lateralDistOf(origin.x, origin.y);
	const entryShiftLatMm = startHit.found ? startHit.offset : aheadHit.offset;

	for (let step = 1; step <= maxSteps; step++) {
		const nomX = cx + Math.cos(curAngle) * H5C_RAMUS_STEP_MM;
		const nomY = cy + Math.sin(curAngle) * H5C_RAMUS_STEP_MM;
		if (!isOpgR4PointInsideWorldXY(vol, nomX, nomY, H5C_FOV_MARGIN_MM)) break;
		// Stop immediately before entering circular cylinder vacuum.
		if (sampleBoneAndSoftFrac(nomX, nomY).soft < H5C_VACUUM_SOFT_THR) break;
		const wideSearch = step <= 2 && !coreHit.found && Math.abs(entryShiftLatMm) > 4.0;
		const hit = findRamusOffset(nomX, nomY, curAngle, wideSearch);
		let nextX = nomX;
		let nextY = nomY;
		if (hit.found) {
			missCount = 0;
			lastBoneS = totalS + H5C_RAMUS_STEP_MM;
			let nx = -Math.sin(curAngle);
			let ny = Math.cos(curAngle);
			if (nx * latUx + ny * latUy < 0) {
				nx = -nx;
				ny = -ny;
			}
			const maxShift = wideSearch ? 2.6 : 1.6;
			const clampedShift = clamp(hit.offset, -maxShift, maxShift);
			const candX = nomX + nx * clampedShift;
			const candY = nomY + ny * clampedShift;
			const rawAng = Math.atan2(candY - cy, candX - cx);
			const dAng = clamp(normalizeAng(rawAng - curAngle), -H5C_RAMUS_MAX_TURN_RAD, H5C_RAMUS_MAX_TURN_RAD);
			curAngle += dAng;
			if (hasArchAxes) {
				const postDiff = normalizeAng(curAngle - postBaseAngle);
				curAngle = postBaseAngle + clamp(postDiff, -H5C_RAMUS_MAX_FLARE_RAD, H5C_RAMUS_MAX_FLARE_RAD);
			}
			nextX = cx + Math.cos(curAngle) * H5C_RAMUS_STEP_MM;
			nextY = cy + Math.sin(curAngle) * H5C_RAMUS_STEP_MM;
			if (hasArchAxes && lateralDistOf(nextX, nextY) < Math.max(minMidlineDistMm, originLat - 1.5)) {
				curAngle = postBaseAngle;
				nextX = cx + Math.cos(curAngle) * H5C_RAMUS_STEP_MM;
				nextY = cy + Math.sin(curAngle) * H5C_RAMUS_STEP_MM;
			}
		} else {
			missCount++;
			const postGap = lastBoneS >= 0 ? (totalS + H5C_RAMUS_STEP_MM) - lastBoneS : H5C_RAMUS_STEP_MM * missCount;
			if (postGap > H5C_RAMUS_POST_MARGIN_MM) break;
		}
		if (!isOpgR4PointInsideWorldXY(vol, nextX, nextY, H5C_FOV_MARGIN_MM)) break;
		if (sampleBoneAndSoftFrac(nextX, nextY).soft < H5C_VACUUM_SOFT_THR) break;
		if (hasArchAxes && lateralDistOf(nextX, nextY) < minMidlineDistMm) break;
		ext.push({ x: nextX, y: nextY });
		cx = nextX;
		cy = nextY;
		totalS += H5C_RAMUS_STEP_MM;
	}

	if (lastBoneS < 0 && fallbackPadMm >= 1.0 && ext.length > Math.floor(fallbackPadMm / H5C_RAMUS_STEP_MM)) {
		ext.length = Math.max(1, Math.floor(fallbackPadMm / H5C_RAMUS_STEP_MM));
	}
	return { ext, lastBoneStepMm: Math.max(0, lastBoneS), entryShiftLatMm };
}

/**
 * EXP4 `H5c`: Posterior ramus recentering (`minBf=0.25, maxShift=2.5mm, decay=0.78`),
 * bone/soft distal trimming (`12/17mm`), elbow smoothing (`σ=4.0, max=1.6mm`), and
 * FOV-bounded distal tangent pad (`<= 6mm`, strictly inside `isOpgR4PointInsideWorldXY`).
 *
 * Returns input curve untouched when `skipForManualCurve`, `isHemi`, `!levels.hasContrast`,
 * invalid spacing/origin, or curve has `< 20` points.
 */
export function refineOpgR4ArchH5c(
	vol: OpgR4VolumeAccessor,
	splinePointsMm: readonly OpgR4Point2D[],
	centerZMm: number,
	levels: OpgR4AdaptiveLevels,
	opts?: {
		readonly isHemi?: boolean | undefined;
		readonly skipForManualCurve?: boolean | undefined;
		readonly allowDistalPad?: boolean | undefined;
	},
): OpgR4ArchRefinementResult {
	const unchanged = (pts: readonly OpgR4Point2D[]): OpgR4ArchRefinementResult => ({
		splinePointsMm: pts,
		totalArcLengthMm: polylineLengthMm(pts),
		trimmedRMm: 0,
		trimmedLMm: 0,
		paddedRMm: 0,
		paddedLMm: 0,
		boneEdgeRMm: 0,
		boneEdgeLMm: 0,
		ramusShiftRMm: 0,
		ramusShiftLMm: 0,
		applied: false,
	});
	if (
		!vol.data ||
		!levels.hasContrast ||
		!hasValidSpacing(vol) ||
		!Number.isFinite(centerZMm) ||
		opts?.skipForManualCurve ||
		opts?.isHemi ||
		splinePointsMm.length < 20
	) {
		return unchanged(splinePointsMm);
	}

	let u = resampleOpgR4Polyline(splinePointsMm, 1.0);
	const n0 = u.length;
	if (n0 < 20) return unchanged(splinePointsMm);

	const { originMm: o, spacingMm: sp } = vol;
	const invSx = 1 / sp.x;
	const invSy = 1 / sp.y;
	const invSz = 1 / sp.z;
	const softThr = levels.airSoft + 0.5 * (levels.soft - levels.airSoft);
	const boneThr = levels.soft + 0.5 * (levels.bone - levels.soft);
	const midPt = u[Math.floor(n0 / 2)];
	const midX = midPt ? midPt.x : 0;

	// 1. Posterior ramus recentering with strict confidence cap & distal air decay (0.78^k)
	const shifts = new Float32Array(n0);
	const confs = new Float32Array(n0);
	const nxOut = new Float32Array(n0);
	const nyOut = new Float32Array(n0);
	const minBf = 0.25;
	const maxShift = 2.5;
	const minW = 0.45;
	const decay = 0.78;

	for (let i = 0; i < n0; i++) {
		const p0 = u[Math.max(0, i - 1)];
		const p1 = u[Math.min(n0 - 1, i + 1)];
		const cur = u[i];
		if (!p0 || !p1 || !cur) continue;
		const tx = p1.x - p0.x;
		const ty = p1.y - p0.y;
		const tl = Math.hypot(tx, ty) || 1;
		const sideSign = i < n0 * 0.5 ? -1 : 1;
		let nx = -ty / tl;
		let ny = tx / tl;
		if (nx * sideSign < 0) {
			nx = -nx;
			ny = -ny;
		}
		nxOut[i] = nx;
		nyOut[i] = ny;
		const distEnd = Math.min(i, n0 - 1 - i);
		if (distEnd > 34) continue;
		let wSum = 0;
		let wOff = 0;
		let maxBf = 0;
		for (let r = -8.0; r <= 8.0; r += 1.0) {
			const qx = cur.x + nx * r;
			const qy = cur.y + ny * r;
			if (Math.abs(qx - midX) < 18.0) continue;
			const vx = (qx - o.x) * invSx;
			const vy = (qy - o.y) * invSy;
			if (vx < 0 || vx > vol.width - 1 || vy < 0 || vy > vol.height - 1) continue;
			let bHit = 0;
			let cnt = 0;
			for (let dz = H5C_Z_LO_OFF_MM; dz <= H5C_Z_HI_OFF_MM; dz += 2.5) {
				const vz = (centerZMm + dz - o.z) * invSz;
				if (vz < 0 || vz > vol.depth - 1) continue;
				cnt++;
				if (sampleOpgR4VolumeValue(vol, vx, vy, vz) >= boneThr) bHit++;
			}
			const bf = cnt > 0 ? bHit / cnt : 0;
			if (bf > maxBf) maxBf = bf;
			if (bf >= minBf) {
				const wt = bf * Math.exp(-(r * r) / 72.0);
				wSum += wt;
				wOff += wt * r;
			}
		}
		if (wSum >= minW) {
			const boneConf = smoothstep(0.24, 0.52, maxBf);
			const shift = clamp(wOff / wSum, -maxShift, maxShift) * boneConf;
			const zoneW = 1.0 - smoothstep(20, 34, distEnd);
			shifts[i] = shift * zoneW;
			confs[i] = clamp(wSum / 1.5, 0.2, 1.0) * boneConf;
		}
	}

	const propagateSide = (isRight: boolean): void => {
		let lastShift = 0;
		let hasBone = false;
		if (isRight) {
			for (let i = Math.min(34, n0 - 1); i >= 0; i--) {
				if ((confs[i] ?? 0) > 0.15) {
					lastShift = shifts[i] ?? 0;
					hasBone = true;
				} else if (hasBone) {
					lastShift *= decay;
					shifts[i] = lastShift;
				}
			}
		} else {
			for (let i = Math.max(0, n0 - 35); i < n0; i++) {
				if ((confs[i] ?? 0) > 0.15) {
					lastShift = shifts[i] ?? 0;
					hasBone = true;
				} else if (hasBone) {
					lastShift *= decay;
					shifts[i] = lastShift;
				}
			}
		}
	};
	propagateSide(true);
	propagateSide(false);

	const rSig = 4.5;
	const rRad = 12;
	const rInv2 = 1 / (2 * rSig * rSig);
	const rKer = new Float64Array(rRad * 2 + 1);
	for (let k = -rRad; k <= rRad; k++) rKer[k + rRad] = Math.exp(-(k * k) * rInv2);
	let ramusShiftRMm = 0;
	let ramusShiftLMm = 0;
	const recentered: OpgR4Point2D[] = [];
	for (let i = 0; i < n0; i++) {
		const cur = u[i];
		if (!cur) continue;
		let num = 0;
		let den = 0;
		for (let k = -rRad; k <= rRad; k++) {
			const j = clamp(i + k, 0, n0 - 1);
			const kw = rKer[k + rRad] ?? 0;
			num += (shifts[j] ?? 0) * kw;
			den += kw;
		}
		const zoneW = 1.0 - smoothstep(22, 36, Math.min(i, n0 - 1 - i));
		const s = den > 0 ? (num / den) * zoneW : 0;
		recentered.push({
			x: clamp(cur.x + (nxOut[i] ?? 0) * s, o.x + 1.5, o.x + vol.physicalSizeMm.x - 1.5),
			y: clamp(cur.y + (nyOut[i] ?? 0) * s, o.y + 1.5, o.y + vol.physicalSizeMm.y - 1.5),
		});
		if (i <= 24 && Math.abs(s) > Math.abs(ramusShiftRMm)) ramusShiftRMm = Number(s.toFixed(2));
		if (i >= n0 - 25 && Math.abs(s) > Math.abs(ramusShiftLMm)) ramusShiftLMm = Number(s.toFixed(2));
	}
	u = resampleOpgR4Polyline(recentered, 1.0);

	// 2. Measure distal soft/bone profiles & trim excess empty tails
	const n = u.length;
	const sf = new Float32Array(n);
	const bf = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		const p0 = u[Math.max(0, i - 1)];
		const p1 = u[Math.min(n - 1, i + 1)];
		const cur = u[i];
		if (!p0 || !p1 || !cur) continue;
		const tx = p1.x - p0.x;
		const ty = p1.y - p0.y;
		const tl = Math.hypot(tx, ty) || 1;
		const nx = -ty / tl;
		const ny = tx / tl;
		let sh = 0;
		let bh = 0;
		let tot = 0;
		for (let r = -4.5; r <= 4.5; r += 1.5) {
			const vx = (cur.x + nx * r - o.x) * invSx;
			const vy = (cur.y + ny * r - o.y) * invSy;
			if (vx < 0 || vx > vol.width - 1 || vy < 0 || vy > vol.height - 1) continue;
			for (let dz = H5C_Z_LO_OFF_MM; dz <= H5C_Z_HI_OFF_MM; dz += 2.5) {
				const vz = (centerZMm + dz - o.z) * invSz;
				if (vz < 0 || vz > vol.depth - 1) continue;
				const v = sampleOpgR4VolumeValue(vol, vx, vy, vz);
				tot++;
				if (v >= softThr) sh++;
				if (v >= boneThr) bh++;
			}
		}
		if (tot > 0) {
			sf[i] = sh / tot;
			bf[i] = bh / tot;
		}
	}

	const maxTrim = Math.min(28, Math.floor(n * 0.2));
	const scanStart = (arr: Float32Array, thr: number, rev: boolean): number => {
		for (let d = 0; d < maxTrim; d++) {
			if ((arr[rev ? n - 1 - d : d] ?? 0) >= thr) return d;
		}
		return maxTrim;
	};
	const fSoftR = scanStart(sf, 0.25, false);
	const fBoneR = scanStart(bf, 0.14, false);
	const fSoftL = scanStart(sf, 0.25, true);
	const fBoneL = scanStart(bf, 0.14, true);

	// Trim trailing exterior cylinder/FOV vacuum measured strictly AT the spline centerline (never
	// masked by adjacent ±4.5 mm tissue inside the cylinder edge on C01-like circular scans).
	const centerSoftFrac = (pt: OpgR4Point2D): number => {
		const vx = (pt.x - o.x) * invSx;
		const vy = (pt.y - o.y) * invSy;
		if (vx < 0 || vx > vol.width - 1 || vy < 0 || vy > vol.height - 1) return 0;
		let sh = 0;
		let tot = 0;
		for (let dz = H5C_RAMUS_Z_LO_MM; dz <= H5C_RAMUS_Z_HI_MM; dz += 3.0) {
			const vz = (centerZMm + dz - o.z) * invSz;
			if (vz < 0 || vz > vol.depth - 1) continue;
			tot++;
			if (sampleOpgR4VolumeValue(vol, vx, vy, vz) >= softThr) sh++;
		}
		return tot > 0 ? sh / tot : 0;
	};
	let vacTrimR = 0;
	while (vacTrimR < maxTrim) {
		const ptR = u[vacTrimR];
		if (!ptR || centerSoftFrac(ptR) >= H5C_VACUUM_SOFT_THR) break;
		vacTrimR++;
	}
	let vacTrimL = 0;
	while (vacTrimL < maxTrim) {
		const ptL = u[n - 1 - vacTrimL];
		if (!ptL || centerSoftFrac(ptL) >= H5C_VACUUM_SOFT_THR) break;
		vacTrimL++;
	}

	const trimR = Math.max(
		vacTrimR,
		fSoftR > H5C_SOFT_MARGIN_MM ? fSoftR - H5C_SOFT_MARGIN_MM : 0,
		fBoneR > H5C_BONE_MARGIN_MM ? fBoneR - H5C_BONE_MARGIN_MM : 0,
	);
	const trimL = Math.max(
		vacTrimL,
		fSoftL > H5C_SOFT_MARGIN_MM ? fSoftL - H5C_SOFT_MARGIN_MM : 0,
		fBoneL > H5C_BONE_MARGIN_MM ? fBoneL - H5C_BONE_MARGIN_MM : 0,
	);
	const validTrim = n - 1 - trimL - trimR >= 120;
	let kept = validTrim ? u.slice(trimR, n - trimL) : u;
	const trimmedRMm = validTrim ? trimR : 0;
	const trimmedLMm = validTrim ? trimL : 0;
	let boneEdgeRMm = Math.max(0, fBoneR - trimmedRMm);
	let boneEdgeLMm = Math.max(0, fBoneL - trimmedLMm);

	// 3. FOV-bounded distal ramus continuation (tracks connected mandible ramus bone past posterior edge
	//    with spine/cheek angle barriers, stopping strictly at exterior cylinder vacuum).
	let paddedRMm = 0;
	let paddedLMm = 0;
	if ((opts?.allowDistalPad ?? true) && kept.length >= 2) {
		const unitTan = (pFrom: OpgR4Point2D, pTo: OpgR4Point2D): [number, number] => {
			const dx = pTo.x - pFrom.x;
			const dy = pTo.y - pFrom.y;
			const l = Math.hypot(dx, dy) || 1;
			return [dx / l, dy / l];
		};
		const first = kept[0];
		const refR = kept[Math.min(kept.length - 1, 10)];
		const last = kept[kept.length - 1];
		const refL = kept[Math.max(0, kept.length - 11)];
		const apexMid = kept[Math.floor(kept.length * 0.5)];
		if (first && refR && last && refL && apexMid) {
			const [rdx, rdy] = unitTan(refR, first);
			const [ldx, ldy] = unitTan(refL, last);
			const endMidX = 0.5 * (first.x + last.x);
			const endMidY = 0.5 * (first.y + last.y);
			const antDx = apexMid.x - endMidX;
			const antDy = apexMid.y - endMidY;
			const antLen = Math.hypot(antDx, antDy);
			const hasArchAxes = antLen >= 10.0;
			const postUx = hasArchAxes ? -antDx / antLen : 0;
			const postUy = hasArchAxes ? -antDy / antLen : 1;
			const ramusBoneThr = levels.soft + 0.55 * (levels.bone - levels.soft);

			// If distal extension ran medially off a wide flaring ramus (e.g. > 30° mandible angle),
			// softly pull back up to 14 mm to the last connected bone anchor before tracing outward along the ramus!
			const sampleTipBone = (pt: OpgR4Point2D): number => {
				const vx = (pt.x - o.x) * invSx;
				const vy = (pt.y - o.y) * invSy;
				if (vx < 0 || vx > vol.width - 1 || vy < 0 || vy > vol.height - 1) return 0;
				let bh = 0; let tot = 0;
				for (let dz = H5C_RAMUS_Z_LO_MM; dz <= H5C_RAMUS_Z_HI_MM; dz += 3.0) {
					const vz = (centerZMm + dz - o.z) * invSz;
					if (vz < 0 || vz > vol.depth - 1) continue;
					tot++;
					if (sampleOpgR4VolumeValue(vol, vx, vy, vz) >= ramusBoneThr) bh++;
				}
				return tot > 0 ? bh / tot : 0;
			};
			const rewindToRamusOrigin = (isRight: boolean): { origin: OpgR4Point2D; dx: number; dy: number; dropCount: number } => {
				const origPt = isRight ? kept[0] : kept[kept.length - 1];
				const [baseDx, baseDy] = isRight ? [rdx, rdy] : [ldx, ldy];
				if (!origPt) return { origin: { x: 0, y: 0 }, dx: baseDx, dy: baseDy, dropCount: 0 };
				if (sampleTipBone(origPt) >= 0.45) return { origin: origPt, dx: baseDx, dy: baseDy, dropCount: 0 };
				const maxBack = Math.min(16, Math.floor(kept.length * 0.1));
				for (let k = 1; k <= maxBack; k++) {
					const p = isRight ? kept[k] : kept[kept.length - 1 - k];
					if (p && sampleTipBone(p) >= 0.45) {
						// Verify whether bone continues laterally outward from `p` (flaring ramus) rather than just ending in air.
						const relX = p.x - endMidX; const relY = p.y - endMidY;
						const pp = relX * postUx + relY * postUy;
						let lx = relX - pp * postUx; let ly = relY - pp * postUy;
						const ll = Math.hypot(lx, ly) || 1; lx /= ll; ly /= ll;
						const probeY = p.y + postUy * 6.0;
						let foundOut = false;
						for (let r = 3.0; r <= 14.0; r += 2.5) {
							if (sampleTipBone({ x: p.x + postUx * 6.0 + lx * r, y: probeY + ly * r }) >= 0.45) {
								foundOut = true;
								break;
							}
						}
						if (foundOut) {
							const refP = isRight ? kept[Math.min(kept.length - 1, k + 8)] : kept[Math.max(0, kept.length - 1 - k - 8)];
							const [ndx, ndy] = refP ? unitTan(refP, p) : [baseDx, baseDy];
							return { origin: p, dx: ndx, dy: ndy, dropCount: k };
						}
						break;
					}
				}
				return { origin: origPt, dx: baseDx, dy: baseDy, dropCount: 0 };
			};

			const startR = rewindToRamusOrigin(true);
			if (startR.dropCount > 0) kept = kept.slice(startR.dropCount);
			const wantPadR = Math.min(H5C_MAX_PAD_MM, Math.max(0, H5C_BONE_MARGIN_MM - boneEdgeRMm));
			const resR = traceDistalRamusContinuation({
				vol,
				origin: startR.origin,
				initDx: startR.dx,
				initDy: startR.dy,
				postUx,
				postUy,
				endMidX,
				endMidY,
				centerZMm,
				boneThr: ramusBoneThr,
				softThr,
				fallbackPadMm: wantPadR,
				hasArchAxes,
			});
			if (resR.ext.length > 0) {
				const addedMm = resR.ext.reduce(
					(acc, pt, idx) => {
						const prev = idx === 0 ? startR.origin : (resR.ext[idx - 1] ?? startR.origin);
						return acc + Math.hypot(pt.x - prev.x, pt.y - prev.y);
					},
					0,
				);
				kept = [...resR.ext.reverse(), ...kept];
				paddedRMm = Math.max(0, Math.round(addedMm - startR.dropCount));
				boneEdgeRMm += Math.round(addedMm);
			}

			const startL = rewindToRamusOrigin(false);
			if (startL.dropCount > 0) kept = kept.slice(0, kept.length - startL.dropCount);
			const wantPadL = Math.min(H5C_MAX_PAD_MM, Math.max(0, H5C_BONE_MARGIN_MM - boneEdgeLMm));
			const resL = traceDistalRamusContinuation({
				vol,
				origin: startL.origin,
				initDx: startL.dx,
				initDy: startL.dy,
				postUx,
				postUy,
				endMidX,
				endMidY,
				centerZMm,
				boneThr: ramusBoneThr,
				softThr,
				fallbackPadMm: wantPadL,
				hasArchAxes,
			});
			if (resL.ext.length > 0) {
				const addedMm = resL.ext.reduce(
					(acc, pt, idx) => {
						const prev = idx === 0 ? startL.origin : (resL.ext[idx - 1] ?? startL.origin);
						return acc + Math.hypot(pt.x - prev.x, pt.y - prev.y);
					},
					0,
				);
				kept = [...kept, ...resL.ext];
				paddedLMm = Math.max(0, Math.round(addedMm - startL.dropCount));
				boneEdgeLMm += Math.round(addedMm);
			}
		}
	}

	// 4. Elbow smoothing (`sigma = 4.0`, max displacement `1.6 mm`)
	const m = kept.length;
	const smoothed = kept.map((p) => ({ x: p.x, y: p.y }));
	const eSig = 4.0;
	const eRad = Math.ceil(eSig * 2.5);
	const eInv2 = 1 / (2 * eSig * eSig);
	const eKer = new Float64Array(eRad * 2 + 1);
	for (let k = -eRad; k <= eRad; k++) eKer[k + eRad] = Math.exp(-(k * k) * eInv2);
	for (let i = 4; i < m - 4; i++) {
		const cur = kept[i];
		if (!cur) continue;
		const distMid = Math.abs(i / (m - 1) - 0.5);
		const wZone = clamp((distMid - 0.16) / 0.1, 0, 1) * clamp((0.5 - distMid - 0.02) / 0.05, 0, 1);
		if (wZone <= 0.01) continue;
		let sx = 0;
		let sy = 0;
		let sw = 0;
		for (let k = -eRad; k <= eRad; k++) {
			const wt = eKer[k + eRad] ?? 0;
			const pt = kept[clamp(i + k, 0, m - 1)];
			if (!pt) continue;
			sx += pt.x * wt;
			sy += pt.y * wt;
			sw += wt;
		}
		if (sw <= 0) continue;
		const dx = (sx / sw - cur.x) * wZone;
		const dy = (sy / sw - cur.y) * wZone;
		const dl = Math.hypot(dx, dy);
		const f = dl > 1.6 ? 1.6 / dl : 1.0;
		smoothed[i] = { x: cur.x + dx * f, y: cur.y + dy * f };
	}

	// Final safety strip: remove any trailing spline endpoint outside tissue after elbow smoothing
	const finalResampled = resampleOpgR4Polyline(smoothed, 0.5);
	const finalSoft = (pt: OpgR4Point2D): number => {
		const vx = (pt.x - o.x) * invSx;
		const vy = (pt.y - o.y) * invSy;
		if (vx < 0 || vx > vol.width - 1 || vy < 0 || vy > vol.height - 1) return 0;
		let sh = 0; let tot = 0;
		for (let dz = H5C_RAMUS_Z_LO_MM; dz <= H5C_RAMUS_Z_HI_MM; dz += 3.0) {
			const vz = (centerZMm + dz - o.z) * invSz;
			if (vz < 0 || vz > vol.depth - 1) continue;
			tot++;
			if (sampleOpgR4VolumeValue(vol, vx, vy, vz) >= softThr) sh++;
		}
		return tot > 0 ? sh / tot : 0;
	};
	let keepLo = 0;
	while (keepLo < Math.min(48, finalResampled.length - 40)) {
		const ptLo = finalResampled[keepLo];
		if (!ptLo || finalSoft(ptLo) >= H5C_VACUUM_SOFT_THR) break;
		keepLo++;
	}
	let keepHi = finalResampled.length - 1;
	while (keepHi > keepLo + 40) {
		const ptHi = finalResampled[keepHi];
		if (!ptHi || finalSoft(ptHi) >= H5C_VACUUM_SOFT_THR) break;
		keepHi--;
	}
	const finalSpline = finalResampled.slice(keepLo, keepHi + 1);
	return {
		splinePointsMm: finalSpline,
		totalArcLengthMm: polylineLengthMm(finalSpline),
		trimmedRMm,
		trimmedLMm,
		paddedRMm,
		paddedLMm,
		boneEdgeRMm,
		boneEdgeLMm,
		ramusShiftRMm,
		ramusShiftLMm,
		applied: true,
	};
}
