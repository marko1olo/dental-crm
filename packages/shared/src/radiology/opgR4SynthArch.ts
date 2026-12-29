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

function fovDistanceAlongTangent(
	vol: OpgR4VolumeAccessor,
	p: OpgR4Point2D,
	dx: number,
	dy: number,
): number {
	let dist = 0;
	for (let s = 1; s <= 30; s++) {
		if (!isOpgR4PointInsideWorldXY(vol, p.x + dx * s, p.y + dy * s, H5C_FOV_MARGIN_MM)) break;
		dist = s;
	}
	return dist;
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

	const trimR = Math.max(
		fSoftR > H5C_SOFT_MARGIN_MM ? fSoftR - H5C_SOFT_MARGIN_MM : 0,
		fBoneR > H5C_BONE_MARGIN_MM ? fBoneR - H5C_BONE_MARGIN_MM : 0,
	);
	const trimL = Math.max(
		fSoftL > H5C_SOFT_MARGIN_MM ? fSoftL - H5C_SOFT_MARGIN_MM : 0,
		fBoneL > H5C_BONE_MARGIN_MM ? fBoneL - H5C_BONE_MARGIN_MM : 0,
	);
	const validTrim = n - 1 - trimL - trimR >= 140;
	let kept = validTrim ? u.slice(trimR, n - trimL) : u;
	const trimmedRMm = validTrim ? trimR : 0;
	const trimmedLMm = validTrim ? trimL : 0;
	let boneEdgeRMm = Math.max(0, fBoneR - trimmedRMm);
	let boneEdgeLMm = Math.max(0, fBoneL - trimmedLMm);

	// 3. FOV-bounded distal tangent pad (<= 6 mm, strictly inside world bounds!)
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
		if (first && refR && last && refL) {
			const [rdx, rdy] = unitTan(refR, first);
			const [ldx, ldy] = unitTan(refL, last);
			const fovRoomR = fovDistanceAlongTangent(vol, first, rdx, rdy);
			const fovRoomL = fovDistanceAlongTangent(vol, last, ldx, ldy);
			const wantPadR = Math.min(H5C_MAX_PAD_MM, Math.max(0, H5C_BONE_MARGIN_MM - boneEdgeRMm));
			if (wantPadR >= 1.0 && fovRoomR >= 1.0) {
				const pad = Math.min(wantPadR, fovRoomR);
				const extR: OpgR4Point2D[] = [];
				for (let s = 1; s <= Math.floor(pad); s++) {
					const qx = first.x + rdx * s;
					const qy = first.y + rdy * s;
					if (!isOpgR4PointInsideWorldXY(vol, qx, qy, H5C_FOV_MARGIN_MM)) break;
					extR.push({ x: qx, y: qy });
				}
				if (extR.length > 0) {
					kept = [...extR.reverse(), ...kept];
					paddedRMm = extR.length;
					boneEdgeRMm += extR.length;
				}
			}
			const wantPadL = Math.min(H5C_MAX_PAD_MM, Math.max(0, H5C_BONE_MARGIN_MM - boneEdgeLMm));
			if (wantPadL >= 1.0 && fovRoomL >= 1.0) {
				const pad = Math.min(wantPadL, fovRoomL);
				const extL: OpgR4Point2D[] = [];
				for (let s = 1; s <= Math.floor(pad); s++) {
					const qx = last.x + ldx * s;
					const qy = last.y + ldy * s;
					if (!isOpgR4PointInsideWorldXY(vol, qx, qy, H5C_FOV_MARGIN_MM)) break;
					extL.push({ x: qx, y: qy });
				}
				if (extL.length > 0) {
					kept = [...kept, ...extL];
					paddedLMm = extL.length;
					boneEdgeLMm += extL.length;
				}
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

	const finalSpline = resampleOpgR4Polyline(smoothed, 0.5);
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
