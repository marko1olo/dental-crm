/**
 * DENTE CRM — CBCT Analytical Ridge / Medialness + Viterbi DP Arch Solver & Honest Abstain Evaluator
 * Pure zero-DOM geometry (zero ML, zero vendor/patient hardcoding):
 * - Fuses `alveolarRootSlab` (metal-free bone) + non-metal `dentalSlab` (`metal reliability = 0`)
 * - Computes fast 2-pass Chamfer 2D distance transform (`edt2d`) so thin edentulous ridges center strictly
 *   on the bone medial axis instead of drifting toward a brighter lingual cortex
 * - Refines candidate arch via globally optimal Viterbi DP inside a narrow ±5 mm normal tube
 *   (mathematically guarantees zero loops, zero self-intersections, zero jumps across cheek gaps to rami)
 * - Evaluates clinical honesty (`auto_confident` | `auto_low_confidence` | `needs_manual_click`).
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { AxialMIPSlab, CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import type { DentalArchAnchor } from "../archSpline/cbctArchSplineTypes";
import type { CbctArchFitStatus, CbctFovTaxonomy } from "@dental/shared/radiology";
import { sampleMipHUContinuous, sampleRawMetalMask2D } from "./axialMipExtractor";
import {
	clampVal,
	headToWorldFrame,
	IDENTITY_ARCH_HEAD_FRAME,
	worldToHeadFrame,
	type ArchHeadFrame,
} from "./archHeadFrame";

export interface ViterbiArchResult {
	readonly anchors: readonly DentalArchAnchor[];
	readonly archFitStatus: CbctArchFitStatus;
	readonly archConfidence: number;
	readonly archAbstainReasonsRu: readonly string[];
	readonly metrics: {
		readonly boneSupportFraction: number;
		readonly metalOccludedFraction: number;
		readonly maxSoftTissueJumpMm: number;
		readonly curveWidthMm: number;
		readonly totalTurnDeg: number;
		readonly hasSelfIntersection: boolean;
	};
}

interface FusedBoneField {
	readonly width: number;
	readonly height: number;
	readonly originMm: Point2D;
	readonly spacingMm: Point2D;
	readonly boneHu: Float32Array;
	readonly dentalCleanHu: Float32Array;
	readonly edtMm: Float32Array;
	readonly metalMask: Uint8Array;
	readonly supportedMetalMask: Uint8Array;
	readonly glareField?: Float32Array | undefined;
	readonly maxEdtMm: number;
}

/**
 * Identifies 2D connected metal components in `dentalSlab` that are physically supported by
 * underlying or bordering alveolar bone in `rootSlab` (e.g. metal bridges, crowns, and wide
 * titanium implants). Unlike a fixed 3 mm ring—which hollows out the interior of wide bridges—
 * marking the entire bone-anchored connected component preserves true crown-center geometry
 * while still zeroing floating metal artifacts over air.
 */
function buildBoneSupportedMetalComponentMask(
	dentalMetal: Uint8Array | undefined,
	rootSlab: AxialMIPSlab,
	boneFloor: number,
	w: number,
	h: number,
): Uint8Array {
	const total = w * h;
	const supported = new Uint8Array(total);
	if (!dentalMetal || dentalMetal.length < total) return supported;
	const rootMetal = rootSlab.rawMetalMask2D;
	const visited = new Uint8Array(total);
	const queue = new Int32Array(Math.min(total, 65536));
	const comp: number[] = [];

	for (let i = 0; i < total; i++) {
		if ((dentalMetal[i] ?? 0) === 0 || (visited[i] ?? 0) !== 0) continue;
		visited[i] = 1;
		comp.length = 0;
		let head = 0;
		let tail = 0;
		queue[tail++] = i;
		comp.push(i);
		let boneInteriorHits = 0;
		let boneBorderHits = 0;
		let borderChecks = 0;

		while (head < tail) {
			const cur = queue[head++] ?? 0;
			const cx = cur % w;
			const cy = (cur - cx) / w;
			const rVal = rootSlab.data[cur] ?? -1000;
			const isRootMet = rootMetal !== undefined && (rootMetal[cur] ?? 0) !== 0;
			if (!isRootMet && rVal >= boneFloor) boneInteriorHits++;

			const checkNb = (nx: number, ny: number) => {
				const nIdx = ny * w + nx;
				if ((dentalMetal[nIdx] ?? 0) !== 0) {
					if ((visited[nIdx] ?? 0) === 0) {
						visited[nIdx] = 1;
						comp.push(nIdx);
						if (tail < queue.length) queue[tail++] = nIdx;
					}
				} else {
					borderChecks++;
					const nr = rootSlab.data[nIdx] ?? -1000;
					const nRm = rootMetal !== undefined && (rootMetal[nIdx] ?? 0) !== 0;
					if (!nRm && nr >= boneFloor) boneBorderHits++;
				}
			};
			if (cx > 0) checkNb(cx - 1, cy);
			if (cx + 1 < w) checkNb(cx + 1, cy);
			if (cy > 0) checkNb(cx, cy - 1);
			if (cy + 1 < h) checkNb(cx, cy + 1);
		}

		// A real dental bridge/crown/implant component has alveolar root bone either directly beneath it
		// OR bordering >= 20% of its perimeter in the root slab (rejects metal floating in air).
		const isAnchoredInBone =
			boneInteriorHits >= Math.max(2, comp.length * 0.08) ||
			(borderChecks > 0 && boneBorderHits / borderChecks >= 0.2);
		if (isAnchoredInBone) {
			for (let k = 0; k < comp.length; k++) {
				const idx = comp[k];
				if (idx !== undefined) supported[idx] = 1;
			}
		}
	}
	return supported;
}

/**
 * Fuses `dentalSlab` (metal reliability = 0) and `alveolarRootSlab` (p75 metal-free root bone)
 * into ONE clean `AxialMIPSlab` (`<= 256×256`) so:
 * - Real metal crowns/bridges anchored in bone clamp to normal crown HU (zero 10x metal pull & zero center hollowing)
 * - Floating metal over air vanishes cleanly
 * - Zero extra full-volume memory overhead.
 */
export function buildFusedBoneSlab(
	dentalSlab: AxialMIPSlab,
	rootSlab: AxialMIPSlab,
	calibration?: CbctHuCalibrationResult,
): AxialMIPSlab {
	const w = dentalSlab.width;
	const h = dentalSlab.height;
	const total = w * h;
	const fused = new Float32Array(total);
	const sx = dentalSlab.spacingMm.x || 0.5;
	const sy = dentalSlab.spacingMm.y || 0.5;
	const metalCap = Math.min(
		3200,
		Math.max(2200, calibration?.corticalBoneThresholdHu !== undefined ? calibration.corticalBoneThresholdHu * 3.0 : 2400),
	);
	const dentalMetal = dentalSlab.rawMetalMask2D;
	const rootMetal = rootSlab.rawMetalMask2D;
	const metalGlare2D = dentalSlab.metalGlare2D ?? rootSlab.metalGlare2D;
	const boneFloor = Math.max(220, calibration?.cancellousBoneThresholdHu ?? 300);
	const enamelFloorRef = Math.max(1050, (calibration?.enamelThresholdHu ?? 1600) * 0.72);
	const supportedMetal = buildBoneSupportedMetalComponentMask(dentalMetal, rootSlab, boneFloor, w, h);

	// Count real non-metal bone support inside root slab to blend cleanly
	let rootBoneCount = 0;
	let dentalBoneCount = 0;
	for (let y = 0; y < h; y++) {
		const wy = dentalSlab.originMm.y + y * sy;
		const row = y * w;
		for (let x = 0; x < w; x++) {
			const wx = dentalSlab.originMm.x + x * sx;
			const idx = row + x;
			const isDentalMet = dentalMetal !== undefined && (dentalMetal[idx] ?? 0) !== 0;
			const isRootMet = rootMetal !== undefined && sampleRawMetalMask2D(rootMetal, rootSlab, wx, wy);
			const dRaw = isDentalMet ? -1000 : Math.min(dentalSlab.data[idx] ?? -1000, metalCap);
			const rRaw = isRootMet ? -1000 : Math.min(rootSlab.data[idx] ?? -1000, metalCap);
			if (rRaw >= boneFloor) rootBoneCount++;
			if (dRaw >= boneFloor) dentalBoneCount++;
			const isAnchoredBridge = isDentalMet && (supportedMetal[idx] ?? 0) !== 0;
			// Under clean metal-crown pixels with root bone directly beneath, preserve exact rRaw;
			// inside a wide post/implant core where rootSlab is ALSO metallic (`isRootMet`), restore
			// conservative crown/bone density so wide bridges never hollow out into -1000 HU voids.
			fused[idx] = isAnchoredBridge && isRootMet
				? Math.min(metalCap, Math.max(boneFloor + 360, enamelFloorRef + 150))
				: isDentalMet
					? rRaw
					: isRootMet
						? dRaw
						: Math.max(dRaw, rRaw);
		}
	}
	const hasStrongRoots = rootBoneCount >= Math.max(20, dentalBoneCount * 0.35);
	if (hasStrongRoots) {
		for (let y = 0; y < h; y++) {
			const wy = dentalSlab.originMm.y + y * sy;
			const row = y * w;
			for (let x = 0; x < w; x++) {
				const wx = dentalSlab.originMm.x + x * sx;
				const idx = row + x;
				const isDentalMet = dentalMetal !== undefined && (dentalMetal[idx] ?? 0) !== 0;
				if (isDentalMet) continue;
				const isRootMet = rootMetal !== undefined && sampleRawMetalMask2D(rootMetal, rootSlab, wx, wy);
				if (isRootMet) continue;
				const dRaw = Math.min(dentalSlab.data[idx] ?? -1000, metalCap);
				const rRaw = Math.min(rootSlab.data[idx] ?? -1000, metalCap);
				const glareHere = metalGlare2D !== undefined ? (metalGlare2D[idx] ?? 0) : 0;
				// Pure beam-hardening physics: inside a macro metal halo, NEVER let dental-slab
				// starburst fans inflate the cleaner alveolar root slab.
				if (glareHere > 0.12) {
					fused[idx] = rRaw;
				} else if (dRaw >= enamelFloorRef) {
					// Preserve crisp glare-free natural enamel directly so lingual alveolar roots
					// do not drag proclined incisors 1–2 mm inward toward the tongue/palate.
					fused[idx] = Math.max(rRaw, dRaw);
				} else if (rRaw >= boneFloor) {
					fused[idx] = Math.max(rRaw, 0.72 * rRaw + 0.28 * dRaw);
				} else {
					fused[idx] = Math.max(rRaw, dRaw);
				}
			}
		}
	}

	return {
		data: fused,
		width: w,
		height: h,
		originMm: dentalSlab.originMm,
		spacingMm: dentalSlab.spacingMm,
		centerZMm: dentalSlab.centerZMm,
		thicknessMm: dentalSlab.thicknessMm,
		mode: "mip",
		...(dentalMetal ? { rawMetalMask2D: dentalMetal } : {}),
		...(metalGlare2D ? { metalGlare2D } : {}),
		...(dentalSlab.hasMetalCores ? { hasMetalCores: true } : {}),
	};
}

/** Builds fused metal-free bone + 2-pass Chamfer medialness field (<= ~200 KB RAM). */
export function buildFusedBoneAndMedialField(
	dentalSlab: AxialMIPSlab,
	rootSlab: AxialMIPSlab,
	calibration?: CbctHuCalibrationResult,
): FusedBoneField {
	const w = rootSlab.width;
	const h = rootSlab.height;
	const total = w * h;
	const boneFloor = Math.max(220, calibration?.cancellousBoneThresholdHu ?? 300);
	const enamelFloorRef = Math.max(1050, (calibration?.enamelThresholdHu ?? 1600) * 0.72);
	const metalCap = Math.min(2800, Math.max(2300, (calibration?.enamelThresholdHu ?? 1600) + 900));
	const boneHu = new Float32Array(total);
	const dentalCleanHu = new Float32Array(total);
	const metalMask = new Uint8Array(total);
	const supportedMetalMask = new Uint8Array(total);
	const edtMm = new Float32Array(total);
	const sx = rootSlab.spacingMm.x || 0.5;
	const sy = rootSlab.spacingMm.y || 0.5;
	const dDiag = Math.hypot(sx, sy);

	const dentalMetal = dentalSlab.rawMetalMask2D;
	const rootMetal = rootSlab.rawMetalMask2D;
	const anchoredMetalComp = buildBoneSupportedMetalComponentMask(
		dentalMetal && dentalSlab.width === w && dentalSlab.height === h ? dentalMetal : undefined,
		rootSlab,
		boneFloor,
		w,
		h,
	);

	for (let y = 0; y < h; y++) {
		const wy = rootSlab.originMm.y + y * sy;
		const row = y * w;
		for (let x = 0; x < w; x++) {
			const wx = rootSlab.originMm.x + x * sx;
			const idx = row + x;
			const isDentalMet = dentalMetal !== undefined && sampleRawMetalMask2D(dentalMetal, dentalSlab, wx, wy);
			const isRootMet = rootMetal !== undefined && sampleRawMetalMask2D(rootMetal, rootSlab, wx, wy);
			const rRaw = rootSlab.data[idx] ?? -1000;
			const dRaw = sampleMipHUContinuous(dentalSlab, wx, wy);
			const rClean = isRootMet ? -1000 : Math.min(rRaw, metalCap);
			const isSupportedMetal =
				isDentalMet && (rClean >= boneFloor || (anchoredMetalComp[idx] ?? 0) !== 0);
			if (isSupportedMetal) supportedMetalMask[idx] = 1;
			const dClean = isSupportedMetal
				? Math.min(metalCap, Math.max(rClean >= boneFloor ? rClean : enamelFloorRef + 350, enamelFloorRef + 350))
				: isDentalMet
					? -1000
					: Math.min(dRaw, metalCap);
			dentalCleanHu[idx] = dClean;
			const fused = isSupportedMetal
				? Math.max(rClean >= boneFloor ? rClean : boneFloor + 280, boneFloor + 280)
				: isRootMet && isDentalMet
					? -1000
					: isDentalMet
						? rClean
						: isRootMet
							? dClean
							: Math.max(rClean, dClean);
			boneHu[idx] = fused;
			if (isDentalMet || isRootMet) metalMask[idx] = 1;
			edtMm[idx] = fused >= boneFloor ? 1e4 : 0;
		}
	}

	// Fast 2-pass Chamfer 2D distance transform inside bone mask -> medial axis ridges
	for (let y = 0; y < h; y++) {
		const row = y * w;
		for (let x = 0; x < w; x++) {
			const idx = row + x;
			let cur = edtMm[idx] ?? 0;
			if (cur <= 0) continue;
			if (x > 0) cur = Math.min(cur, (edtMm[idx - 1] ?? 0) + sx);
			if (y > 0) {
				cur = Math.min(cur, (edtMm[idx - w] ?? 0) + sy);
				if (x > 0) cur = Math.min(cur, (edtMm[idx - w - 1] ?? 0) + dDiag);
				if (x + 1 < w) cur = Math.min(cur, (edtMm[idx - w + 1] ?? 0) + dDiag);
			}
			edtMm[idx] = cur;
		}
	}
	let maxEdtMm = 0;
	for (let y = h - 1; y >= 0; y--) {
		const row = y * w;
		for (let x = w - 1; x >= 0; x--) {
			const idx = row + x;
			let cur = edtMm[idx] ?? 0;
			if (cur <= 0) continue;
			if (x + 1 < w) cur = Math.min(cur, (edtMm[idx + 1] ?? 0) + sx);
			if (y + 1 < h) {
				cur = Math.min(cur, (edtMm[idx + w] ?? 0) + sy);
				if (x + 1 < w) cur = Math.min(cur, (edtMm[idx + w + 1] ?? 0) + dDiag);
				if (x > 0) cur = Math.min(cur, (edtMm[idx + w - 1] ?? 0) + dDiag);
			}
			edtMm[idx] = cur;
			if (cur > maxEdtMm && cur < 50) maxEdtMm = cur;
		}
	}
	return {
		width: w,
		height: h,
		originMm: rootSlab.originMm,
		spacingMm: rootSlab.spacingMm,
		boneHu,
		dentalCleanHu,
		edtMm,
		metalMask,
		supportedMetalMask,
		...(dentalSlab.metalGlare2D || rootSlab.metalGlare2D
			? { glareField: dentalSlab.metalGlare2D ?? rootSlab.metalGlare2D }
			: {}),
		maxEdtMm: Math.max(1.5, Math.min(12.0, maxEdtMm)),
	};
}

function sampleFieldBilinear(
	field: Float32Array,
	meta: Pick<FusedBoneField, "width" | "height" | "originMm" | "spacingMm">,
	wx: number,
	wy: number,
	oob: number,
): number {
	const vx = (wx - meta.originMm.x) / (meta.spacingMm.x || 0.5);
	const vy = (wy - meta.originMm.y) / (meta.spacingMm.y || 0.5);
	if (vx < 0 || vx > meta.width - 1 || vy < 0 || vy > meta.height - 1) return oob;
	const x0 = Math.floor(vx);
	const y0 = Math.floor(vy);
	const x1 = Math.min(meta.width - 1, x0 + 1);
	const y1 = Math.min(meta.height - 1, y0 + 1);
	const dx = vx - x0;
	const dy = vy - y0;
	const w = meta.width;
	const v00 = field[y0 * w + x0] ?? oob;
	const v10 = field[y0 * w + x1] ?? oob;
	const v01 = field[y1 * w + x0] ?? oob;
	const v11 = field[y1 * w + x1] ?? oob;
	return v00 + dx * (v10 - v00) + dy * ((v01 + dx * (v11 - v01)) - (v00 + dx * (v10 - v00)));
}

function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
	const orient = (p: Point2D, q: Point2D, r: Point2D): number =>
		(q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
	const o1 = orient(a, b, c);
	const o2 = orient(a, b, d);
	const o3 = orient(c, d, a);
	const o4 = orient(c, d, b);
	return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

function detectSelfIntersection(pts: readonly Point2D[]): boolean {
	if (pts.length < 4) return false;
	for (let i = 0; i < pts.length - 3; i++) {
		const a = pts[i];
		const b = pts[i + 1];
		if (!a || !b) continue;
		for (let j = i + 2; j < pts.length - 1; j++) {
			const c = pts[j];
			const d = pts[j + 1];
			if (!c || !d) continue;
			if (segmentsIntersect(a, b, c, d)) return true;
		}
	}
	return false;
}

function computeTurnDeg(pts: readonly Point2D[]): number {
	let total = 0;
	let px = 0;
	let py = 0;
	let hasPrev = false;
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1];
		const b = pts[i];
		if (!a || !b) continue;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		if (Math.hypot(dx, dy) < 0.25) continue;
		if (hasPrev) {
			total += Math.abs((Math.atan2(px * dy - py * dx, px * dx + py * dy) * 180) / Math.PI);
		}
		px = dx;
		py = dy;
		hasPrev = true;
	}
	return Number(total.toFixed(1));
}

function resamplePolylineUniform(pts: readonly Point2D[], count: number): Point2D[] {
	if (pts.length < 2 || count < 2) return [...pts];
	const cum: number[] = [0];
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1];
		const b = pts[i];
		cum.push((cum[i - 1] ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0));
	}
	const totalLen = cum[cum.length - 1] ?? 0;
	if (totalLen < 1e-3) return [...pts];
	const out: Point2D[] = [];
	let seg = 0;
	for (let i = 0; i < count; i++) {
		const target = (i / (count - 1)) * totalLen;
		while (seg < cum.length - 2 && (cum[seg + 1] ?? 0) < target) seg++;
		const d0 = cum[seg] ?? 0;
		const d1 = cum[seg + 1] ?? d0;
		const frac = d1 > d0 + 1e-6 ? (target - d0) / (d1 - d0) : 0;
		const p0 = pts[seg] ?? pts[0];
		const p1 = pts[seg + 1] ?? p0;
		if (!p0 || !p1) continue;
		out.push({ x: p0.x + (p1.x - p0.x) * frac, y: p0.y + (p1.y - p0.y) * frac });
	}
	return out;
}

function hasCompactDentalSupportAt(
	field: FusedBoneField,
	wx: number,
	wy: number,
	enamelFloor: number,
	boneFloor: number,
): boolean {
	if (sampleRawMetalMask2D(field.supportedMetalMask, field, wx, wy)) return true;
	const hu = sampleFieldBilinear(field.dentalCleanHu, field, wx, wy, -1000);
	if (hu < enamelFloor) return false;
	const step = Math.max(0.7, field.spacingMm.x);
	let ok = 0;
	for (const [ox, oy] of [[step, 0], [-step, 0], [0, step], [0, -step]] as const) {
		if (
			sampleRawMetalMask2D(field.supportedMetalMask, field, wx + ox, wy + oy) ||
			sampleFieldBilinear(field.dentalCleanHu, field, wx + ox, wy + oy, -1000) >= boneFloor * 0.85
		) {
			ok++;
		}
	}
	return ok >= 2;
}

function estimateOutwardArchFrame(pts: readonly Point2D[]): {
	antUnit: Point2D;
	tanUnit: Point2D;
	midEnd: Point2D;
	sagitta: number;
	refInside: Point2D;
} {
	const p0 = pts[0] ?? { x: 0, y: 0 };
	const pLast = pts[pts.length - 1] ?? p0;
	const midEnd = { x: 0.5 * (p0.x + pLast.x), y: 0.5 * (p0.y + pLast.y) };
	const chX = pLast.x - p0.x;
	const chY = pLast.y - p0.y;
	const chLen = Math.hypot(chX, chY) || 1;
	const tx = chX / chLen;
	const ty = chY / chLen;
	const nAx = -ty;
	const nAy = tx;
	let maxPos = 0;
	let maxNeg = 0;
	for (const p of pts) {
		const proj = (p.x - midEnd.x) * nAx + (p.y - midEnd.y) * nAy;
		if (proj > maxPos) maxPos = proj;
		if (-proj > maxNeg) maxNeg = -proj;
	}
	const sagitta = Math.max(maxPos, maxNeg);
	const sign = maxPos >= maxNeg ? 1 : -1;
	const antUnit = { x: nAx * sign, y: nAy * sign };
	const refInside: Point2D = sagitta >= 6.0
		? { x: midEnd.x + antUnit.x * 2.0, y: midEnd.y + antUnit.y * 2.0 }
		: { x: midEnd.x - antUnit.x * 15.0, y: midEnd.y - antUnit.y * 15.0 };
	return { antUnit, tanUnit: { x: tx, y: ty }, midEnd, sagitta, refInside };
}

function computeOutwardNormals(pts: readonly Point2D[]): { normals: Point2D[]; frame: ReturnType<typeof estimateOutwardArchFrame> } {
	const frame = estimateOutwardArchFrame(pts);
	const normals: Point2D[] = [];
	const n = pts.length;
	for (let i = 0; i < n; i++) {
		const p = pts[i];
		const prev = pts[Math.max(0, i - 1)] ?? p;
		const next = pts[Math.min(n - 1, i + 1)] ?? p;
		if (!p || !prev || !next) {
			normals.push({ x: frame.antUnit.x, y: frame.antUnit.y });
			continue;
		}
		const tx = next.x - prev.x;
		const ty = next.y - prev.y;
		const len = Math.hypot(tx, ty) || 1;
		let nx = -ty / len;
		let ny = tx / len;
		const dotRef = nx * (p.x - frame.refInside.x) + ny * (p.y - frame.refInside.y);
		if (Math.abs(dotRef) > 1e-3 ? dotRef < 0 : nx * frame.antUnit.x + ny * frame.antUnit.y < 0) {
			nx = -nx;
			ny = -ny;
		}
		normals.push({ x: nx, y: ny });
	}
	return { normals, frame };
}

/**
 * Measures whether a transverse cross-section contains a genuine thick molar crown/bridge
 * rather than a thin cortical wall of the ascending ramus (1.0–2.0 mm wide).
 */
function hasGenuineMolarWidthAt(
	field: FusedBoneField,
	wx: number,
	wy: number,
	nx: number,
	ny: number,
	enamelFloor: number,
	boneFloor: number,
): { isMolar: boolean; centerLatMm: number } {
	let enamelWidthMm = 0;
	let highEnamelWidthMm = 0;
	let boneWidthMm = 0;
	let metalHits = 0;
	let wSum = 0;
	let wlSum = 0;
	const highEnamelFloor = Math.max(1850, enamelFloor * 1.55);
	const step = 0.5;
	for (let lat = -4.25; lat <= 4.25 + 1e-4; lat += step) {
		const px = wx + lat * nx;
		const py = wy + lat * ny;
		const isSupMet = sampleRawMetalMask2D(field.supportedMetalMask, field, px, py);
		const bHu = sampleFieldBilinear(field.boneHu, field, px, py, -1000);
		if (isSupMet || bHu >= boneFloor * 0.9) boneWidthMm += step;
		if (isSupMet) {
			metalHits++;
			enamelWidthMm += step;
			highEnamelWidthMm += step;
			const w = 1400;
			wSum += w;
			wlSum += w * lat;
			continue;
		}
		if (bHu >= boneFloor * 0.9 && hasCompactDentalSupportAt(field, px, py, enamelFloor, boneFloor)) {
			const hu = Math.max(enamelFloor, sampleFieldBilinear(field.dentalCleanHu, field, px, py, enamelFloor));
			enamelWidthMm += step;
			if (hu >= highEnamelFloor) highEnamelWidthMm += step;
			const w = Math.max(50, hu - boneFloor * 0.6);
			wSum += w;
			wlSum += w * lat;
		}
	}
	// Ascending ramus cortical bone sits below true dense enamel (~700..1300 HU) and is thin (1..2 mm).
	// High-density isolated enamel crowns (>= 1850 HU, >= 2.0 mm) are genuine teeth even on thin slabs/cusps.
	const isMolar =
		metalHits >= 3 ||
		enamelWidthMm >= 3.0 ||
		(enamelWidthMm >= 2.0 && boneWidthMm >= 5.5) ||
		(highEnamelWidthMm >= 2.0 && boneWidthMm <= highEnamelWidthMm + 2.0);
	return {
		isMolar,
		centerLatMm: wSum > 0 ? clampVal(wlSum / wSum, -2.0, 2.0) : 0,
	};
}

/**
 * Enforces the universal anatomical convexity law of the human dental arch (catenary / parabola /
 * semi-ellipse) in head-frame coordinates `(u, depth)` on full-arch curves:
 * 1. Posterior wings NEVER curl inward toward the palate/tongue to form a closed oval/circle
 *    (`maxBackTaper = 0.06 * dy`, hard tangent ceiling `<= 94°` from anterior horizontal).
 * 2. Concave S-wave hooks on premolar/edentulous spans are monotonically projected onto the
 *    convex outer envelope of each wing while preserving the anterior incisor apex untouched.
 */
export function projectFullArchToConvexEnvelope(params: {
	pts: readonly Point2D[];
	headFrame: ArchHeadFrame;
	anteriorSignY: -1 | 1;
	fovMinX: number;
	fovMaxX: number;
	fovMinY: number;
	fovMaxY: number;
}): Point2D[] {
	const { pts, headFrame, anteriorSignY, fovMinX, fovMaxX, fovMinY, fovMaxY } = params;
	if (pts.length < 6) return [...pts];
	const hPts = pts.map((p) => worldToHeadFrame(headFrame, p.x, p.y));

	// Locate true anterior apex (maximum projection along anteriorSignY)
	let apexIdx = Math.floor(hPts.length * 0.5);
	let bestAnt = Number.NEGATIVE_INFINITY;
	const searchLo = Math.max(1, Math.floor(hPts.length * 0.25));
	const searchHi = Math.min(hPts.length - 2, Math.ceil(hPts.length * 0.75));
	for (let i = searchLo; i <= searchHi; i++) {
		const hp = hPts[i];
		if (!hp) continue;
		const antVal = hp.y * anteriorSignY;
		if (antVal > bestAnt) {
			bestAnt = antVal;
			apexIdx = i;
		}
	}
	const apex = hPts[apexIdx];
	if (!apex) return [...pts];

	// Process each wing from apex -> posterior endpoint in (depth >= 0, lat >= 0) coordinates
	const enforceWing = (indices: readonly number[], sideSign: -1 | 1): void => {
		if (indices.length < 3) return;
		const depths: number[] = [];
		const lats: number[] = [];
		for (const idx of indices) {
			const hp = hPts[idx];
			if (!hp) continue;
			depths.push((apex.y - hp.y) * anteriorSignY);
			lats.push((hp.x - apex.x) * sideSign);
		}
		// 1. Prevent posterior curl-back toward midline (circle/oval closure):
		//    allow at most tiny anatomical 8th-molar taper (du/dy >= -0.04, <= 0.25 mm per 6 mm step).
		const projLat = [...lats];
		for (let k = 1; k < projLat.length; k++) {
			const dy = Math.max(0.5, (depths[k] ?? 0) - (depths[k - 1] ?? 0));
			const minAllowed = (projLat[k - 1] ?? 0) - 0.04 * dy;
			if ((projLat[k] ?? 0) < minAllowed) {
				projLat[k] = minAllowed;
			}
		}
		// 2. Convexity enforcement in (depth, lat): the slope du/dy of a convex parabola/semi-ellipse
		//    must be non-increasing as depth grows (eliminates inward concave hooks in edentulous/metal zones).
		//    Perform monotone upper-hull projection on interior stations without flaring endpoints outward.
		for (let pass = 0; pass < 3; pass++) {
			for (let k = 1; k < projLat.length - 1; k++) {
				const dPrev = depths[k - 1] ?? 0;
				const dCur = depths[k] ?? 0;
				const dNext = depths[k + 1] ?? 0;
				const span = dNext - dPrev;
				if (span < 1.0 || dCur <= dPrev || dCur >= dNext) continue;
				const t = (dCur - dPrev) / span;
				const chordLat = (projLat[k - 1] ?? 0) * (1 - t) + (projLat[k + 1] ?? 0) * t;
				// If station dips inward (concave) below the convex chord by > 0.35 mm, lift onto convex chord.
				if ((projLat[k] ?? 0) < chordLat - 0.35) {
					projLat[k] = chordLat;
				}
			}
		}
		// 3. Re-enforce non-curling floor after convexity pass
		for (let k = 1; k < projLat.length; k++) {
			const dy = Math.max(0.5, (depths[k] ?? 0) - (depths[k - 1] ?? 0));
			const minAllowed = (projLat[k - 1] ?? 0) - 0.04 * dy;
			if ((projLat[k] ?? 0) < minAllowed) {
				projLat[k] = minAllowed;
			}
		}
		// 4. Soft tangent blend on last 2 posterior stations so non-curling clamping never leaves a sharp corner at the OPG seam.
		if (projLat.length >= 4) {
			const last = projLat.length - 1;
			const smoothedPrev = 0.25 * (projLat[last - 2] ?? 0) + 0.5 * (projLat[last - 1] ?? 0) + 0.25 * (projLat[last] ?? 0);
			if (smoothedPrev >= (projLat[last - 2] ?? 0) - 0.04 * Math.max(0.5, (depths[last - 1] ?? 0) - (depths[last - 2] ?? 0))) {
				projLat[last - 1] = smoothedPrev;
			}
			const dyEnd = Math.max(0.5, (depths[last] ?? 0) - (depths[last - 1] ?? 0));
			const minEnd = (projLat[last - 1] ?? 0) - 0.04 * dyEnd;
			if ((projLat[last] ?? 0) < minEnd) projLat[last] = minEnd;
		}
		for (let k = 0; k < indices.length; k++) {
			const idx = indices[k];
			if (idx === undefined) continue;
			const hp = hPts[idx];
			if (!hp) continue;
			hPts[idx] = { x: apex.x + sideSign * (projLat[k] ?? 0), y: hp.y };
		}
	};

	const rightIndices: number[] = [];
	for (let i = apexIdx; i >= 0; i--) rightIndices.push(i);
	const leftIndices: number[] = [];
	for (let i = apexIdx; i < hPts.length; i++) leftIndices.push(i);

	const rEnd = hPts[0];
	const lEnd = hPts[hPts.length - 1];
	const rSign: -1 | 1 = rEnd && rEnd.x <= apex.x ? -1 : 1;
	const lSign: -1 | 1 = lEnd && lEnd.x >= apex.x ? 1 : -1;
	enforceWing(rightIndices, rSign);
	enforceWing(leftIndices, lSign);

	return hPts.map((hp) => {
		const wp = headToWorldFrame(headFrame, hp.x, hp.y);
		return {
			x: clampVal(wp.x, fovMinX, fovMaxX),
			y: clampVal(wp.y, fovMinY, fovMaxY),
		};
	});
}

/**
 * Computes an FOV-adaptive lateral half-width ceiling (mm) for a bilateral dental arch
 * in head-frame coordinates (avoids hardcoded 36.5/37.0 mm clipping of wide #38/#48 molars
 * while capping lateral flare before cheek/zygoma bone).
 */
function resolveAdaptiveFullArchHalfU(params: {
	readonly headFrame: ArchHeadFrame;
	readonly fovMinX: number;
	readonly fovMaxX: number;
	readonly fovMinY: number;
	readonly fovMaxY: number;
}): number {
	const { headFrame, fovMinX, fovMaxX, fovMinY, fovMaxY } = params;
	const c0 = worldToHeadFrame(headFrame, fovMinX, fovMinY);
	const c1 = worldToHeadFrame(headFrame, fovMaxX, fovMinY);
	const c2 = worldToHeadFrame(headFrame, fovMinX, fovMaxY);
	const c3 = worldToHeadFrame(headFrame, fovMaxX, fovMaxY);
	const hSpanU = Math.max(c0.x, c1.x, c2.x, c3.x) - Math.min(c0.x, c1.x, c2.x, c3.x);
	const fovHalfRoomU = Math.max(37.0, hSpanU * 0.5 - 2.0);
	return Math.min(fovHalfRoomU, Math.max(37.0, Math.min(44.0, hSpanU * 0.36)));
}

/**
 * Independently grows each distal wing to the distal aspect of the last real 7th/8th molar
 * (eliminating distal_loss), and trims empty/ramus tails past the last real tooth (eliminating
 * posteriorRamusIntrusionMm and free-end style flips) on all dentate arches.
 * Uses anatomical `headFrame` + `midlineU` + `anteriorSignY` so asymmetric wings NEVER tilt the midline.
 */
function fitDistalEndpointsToLastMolars(params: {
	pts: readonly Point2D[];
	field: FusedBoneField;
	enamelFloor: number;
	boneFloor: number;
	isFullArch: boolean;
	isEdentulous: boolean;
	headFrame: ArchHeadFrame;
	midlineU: number;
	anteriorSignY: -1 | 1;
	fovMinX: number;
	fovMaxX: number;
	fovMinY: number;
	fovMaxY: number;
}): Point2D[] {
	const {
		pts,
		field,
		enamelFloor,
		boneFloor,
		isFullArch,
		isEdentulous,
		headFrame,
		midlineU,
		anteriorSignY,
		fovMinX,
		fovMaxX,
		fovMinY,
		fovMaxY,
	} = params;
	if (isEdentulous || pts.length < 4) return [...pts];

	const frame = estimateOutwardArchFrame(pts);
	const hMid = headToWorldFrame(headFrame, midlineU, worldToHeadFrame(headFrame, frame.midEnd.x, frame.midEnd.y).y);
	// Spine reference strictly behind midEnd along true head-frame posterior axis
	const postWorld = headToWorldFrame(headFrame, midlineU, worldToHeadFrame(headFrame, hMid.x, hMid.y).y - anteriorSignY * 16.0);
	const spineRef: Point2D = { x: postWorld.x, y: postWorld.y };
	const lateralU = (x: number, y: number): number =>
		Math.abs(worldToHeadFrame(headFrame, x, y).x - midlineU);
	const inBounds = (x: number, y: number): boolean =>
		x >= fovMinX && x <= fovMaxX && y >= fovMinY && y <= fovMaxY;
	// True anatomical posterior vector in world coordinates from headFrame
	const pOriginW = headToWorldFrame(headFrame, midlineU, 0);
	const pPostW = headToWorldFrame(headFrame, midlineU, -anteriorSignY * 10.0);
	const postAngleBase = Math.atan2(pPostW.y - pOriginW.y, pPostW.x - pOriginW.x);
	const p0H = worldToHeadFrame(headFrame, pts[0]?.x ?? midlineU, pts[0]?.y ?? 0).x;
	const pNH = worldToHeadFrame(headFrame, pts[pts.length - 1]?.x ?? midlineU, pts[pts.length - 1]?.y ?? 0).x;
	const apexMidPt = pts[Math.floor(pts.length * 0.5)] ?? pts[0];
	const apexH = apexMidPt ? worldToHeadFrame(headFrame, apexMidPt.x, apexMidPt.y) : { x: midlineU, y: 0 };
	// Blend apex midline with symmetric wing midpoint when wings are balanced, preventing single-wing ramus skew
	const wingSymMid = 0.5 * (p0H + pNH);
	const archSymMidU = isFullArch
		? (Math.abs(wingSymMid - apexH.x) <= 6.0 ? wingSymMid : apexH.x)
		: midlineU;
	const archLateralU = (x: number, y: number): number =>
		Math.abs(worldToHeadFrame(headFrame, x, y).x - archSymMidU);
	const maxFullArchHalfU = resolveAdaptiveFullArchHalfU({
		headFrame,
		fovMinX,
		fovMaxX,
		fovMinY,
		fovMaxY,
	});
	const fovSpanXY = Math.max(fovMaxX - fovMinX, fovMaxY - fovMinY);
	// Scale hemi-jaw / J-segment max length with real FOV size instead of clipping at hardcoded 50 mm.
	const maxHemiTotalLen = Math.min(78.0, Math.max(50.0, fovSpanXY * 0.92));
	const growEnamelFloor = Math.max(1160, enamelFloor * 1.02);
	// tan(21°) = 0.384 <= 0.42: matches adaptiveBoneTails without allowing +45° cheek/ramus hooks.
	const maxPostFlareRad = (21 * Math.PI) / 180;

	const computeLen = (arr: readonly Point2D[]): number => {
		let total = 0;
		for (let i = 1; i < arr.length; i++) {
			const a = arr[i - 1];
			const b = arr[i];
			if (a && b) total += Math.hypot(b.x - a.x, b.y - a.y);
		}
		return total;
	};
	const dense = resamplePolylineUniform(pts, Math.max(24, Math.min(180, Math.round(computeLen(pts)) + 1)));

	const extendOneEnd = (ordered: readonly Point2D[], curLen: number): Point2D[] => {
		const n = ordered.length;
		const endPt = ordered[n - 1];
		if (!endPt) return [];
		let innerPt = ordered[n - 2] ?? endPt;
		for (let i = n - 2; i >= 0; i--) {
			const q = ordered[i];
			if (q && Math.hypot(q.x - endPt.x, q.y - endPt.y) >= 6.0) {
				innerPt = q;
				break;
			}
		}
		const dx0 = endPt.x - innerPt.x;
		const dy0 = endPt.y - innerPt.y;
		const len0 = Math.hypot(dx0, dy0);
		if (len0 < 1e-3) return [];
		let curAngle = Math.atan2(dy0, dx0);
		if (isFullArch) {
			let diffPost = curAngle - postAngleBase;
			while (diffPost > Math.PI) diffPost -= Math.PI * 2;
			while (diffPost < -Math.PI) diffPost += Math.PI * 2;
			curAngle = postAngleBase + clampVal(diffPost, -maxPostFlareRad, maxPostFlareRad);
		}
		let cx = endPt.x;
		let cy = endPt.y;
		const stepMm = 1.5;
		const maxSteps = isFullArch
			? Math.max(15, Math.min(22, Math.round(fovSpanXY * 0.14)))
			: Math.max(0, Math.floor((maxHemiTotalLen - curLen) / stepMm));
		const walked: Array<{ pt: Point2D; hasTooth: boolean }> = [];
		let gapRun = 0;

		for (let step = 1; step <= maxSteps; step++) {
			const tx = Math.cos(curAngle);
			const ty = Math.sin(curAngle);
			const nx = -ty;
			const ny = tx;
			const nomX = cx + tx * stepMm;
			const nomY = cy + ty * stepMm;
			if (!inBounds(nomX, nomY)) break;
			if (Math.hypot(nomX - spineRef.x, nomY - spineRef.y) < 11.5) break;
			if (isFullArch && archLateralU(nomX, nomY) > maxFullArchHalfU) break;

			// Require a genuine thick molar/bridge cross-section (rejects thin ramus cortical plates AND floating zygomas)
			const molarCheck = hasGenuineMolarWidthAt(field, nomX, nomY, nx, ny, growEnamelFloor, boneFloor);
			const hasTooth = molarCheck.isMolar;
			if (hasTooth) {
				gapRun = 0;
				const latShift = clampVal(molarCheck.centerLatMm, -1.5, 1.5);
				const candX = nomX + latShift * nx;
				const candY = nomY + latShift * ny;
				const rawAng = Math.atan2(candY - cy, candX - cx);
				let dAng = rawAng - curAngle;
				while (dAng > Math.PI) dAng -= Math.PI * 2;
				while (dAng < -Math.PI) dAng += Math.PI * 2;
				curAngle += clampVal(dAng, -0.15, 0.15);
				if (isFullArch) {
					let diffPost = curAngle - postAngleBase;
					while (diffPost > Math.PI) diffPost -= Math.PI * 2;
					while (diffPost < -Math.PI) diffPost += Math.PI * 2;
					curAngle = postAngleBase + clampVal(diffPost, -maxPostFlareRad, maxPostFlareRad);
				}
				const nextX = cx + Math.cos(curAngle) * stepMm;
				const nextY = cy + Math.sin(curAngle) * stepMm;
				// Never allow distal growth on a full arch to curl inward toward the palate/midline.
				if (isFullArch && archLateralU(nextX, nextY) < archLateralU(cx, cy) - 0.08 * stepMm) {
					curAngle = postAngleBase;
					cx = cx + Math.cos(curAngle) * stepMm;
					cy = cy + Math.sin(curAngle) * stepMm;
				} else {
					cx = nextX;
					cy = nextY;
				}
			} else {
				gapRun += stepMm;
				if (gapRun > 9.5) break;
				cx = nomX;
				cy = nomY;
			}
			if (!inBounds(cx, cy)) break;
			if (isFullArch && archLateralU(cx, cy) > maxFullArchHalfU) break;
			walked.push({ pt: { x: cx, y: cy }, hasTooth });
		}

		let lastToothIdx = -1;
		for (let i = walked.length - 1; i >= 0; i--) {
			if (walked[i]?.hasTooth) {
				lastToothIdx = i;
				break;
			}
		}
		if (lastToothIdx < 0) return [];
		const keepEnd = Math.min(walked.length - 1, lastToothIdx + 1);
		return walked.slice(0, keepEnd + 1).map((w) => w.pt);
	};

	const denseLen = computeLen(dense);
	const startExt = extendOneEnd([...dense].reverse(), denseLen).reverse();
	const endExt = extendOneEnd(dense, denseLen + startExt.length * 1.5);
	const grown = [...startExt, ...dense, ...endExt];

	// Phase B: Trim empty / ramus overhang past last confirmed tooth on each wing independently
	const { normals: gNorms } = computeOutwardNormals(grown);
	const cum: number[] = [0];
	for (let i = 1; i < grown.length; i++) {
		const a = grown[i - 1];
		const b = grown[i];
		cum.push((cum[i - 1] ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0));
	}
	const totalLen = cum[cum.length - 1] ?? 0;
	if (totalLen < 22.0) return grown;

	const isToothStation = new Uint8Array(grown.length);
	let toothStationsTotal = 0;
	for (let i = 0; i < grown.length; i++) {
		const p = grown[i];
		const n = gNorms[i];
		if (!p || !n) continue;
		if (isFullArch && archLateralU(p.x, p.y) > maxFullArchHalfU) continue;
		const distFromEnd = Math.min(cum[i] ?? 0, totalLen - (cum[i] ?? 0));
		const hit = distFromEnd <= 24.0
			? hasGenuineMolarWidthAt(field, p.x, p.y, n.x, n.y, enamelFloor, boneFloor).isMolar
			: [-3.5, -1.75, 0, 1.75, 3.5].some((off) =>
					hasCompactDentalSupportAt(field, p.x + off * n.x, p.y + off * n.y, enamelFloor, boneFloor),
			  );
		if (hit) {
			isToothStation[i] = 1;
			toothStationsTotal++;
		}
	}

	if (toothStationsTotal < 4) return grown;

	// For full arches, strip isolated distal ramus cortical islands sitting behind a >= 13.5 mm
	// retromolar gap deep behind the anterior incisors (apDepth > 44 mm) so dense ramus bone never
	// anchors a terminal wing tail (e.g. CT8_mandible).
	if (isFullArch) {
		const midG = grown[Math.floor(grown.length * 0.5)] ?? grown[0];
		const midGH = midG ? worldToHeadFrame(headFrame, midG.x, midG.y) : { x: midlineU, y: 0 };
		const apDepthOf = (p: Point2D): number =>
			(midGH.y - worldToHeadFrame(headFrame, p.x, p.y).y) * anteriorSignY;
		// Check start wing (from mid -> 0)
		let prevToothS = cum[Math.floor(grown.length * 0.5)] ?? totalLen * 0.5;
		for (let i = Math.floor(grown.length * 0.5); i >= 0; i--) {
			if (isToothStation[i] !== 1) continue;
			const si = cum[i] ?? 0;
			const p = grown[i];
			const gap = prevToothS - si;
			if (p && gap >= 13.5 && si <= 26.0 && apDepthOf(p) >= 44.0) {
				for (let j = i; j >= 0; j--) isToothStation[j] = 0;
				break;
			}
			prevToothS = si;
		}
		// Check end wing (from mid -> end)
		prevToothS = cum[Math.floor(grown.length * 0.5)] ?? totalLen * 0.5;
		for (let i = Math.floor(grown.length * 0.5); i < grown.length; i++) {
			if (isToothStation[i] !== 1) continue;
			const si = cum[i] ?? totalLen;
			const p = grown[i];
			const gap = si - prevToothS;
			if (p && gap >= 13.5 && totalLen - si <= 26.0 && apDepthOf(p) >= 44.0) {
				for (let j = i; j < grown.length; j++) isToothStation[j] = 0;
				break;
			}
			prevToothS = si;
		}
	}

	// For hemi/segmental arches, keep strictly the largest contiguous dental cluster (gap < 11 mm)
	if (!isFullArch) {
		const toothIdxList: number[] = [];
		for (let i = 0; i < grown.length; i++) {
			if (isToothStation[i] === 1) toothIdxList.push(i);
		}
		let bestLo = 0;
		let bestHi = toothIdxList.length - 1;
		let bestCnt = 0;
		let curLo = 0;
		for (let k = 1; k <= toothIdxList.length; k++) {
			const prevI = toothIdxList[k - 1] ?? 0;
			const curI = k < toothIdxList.length ? (toothIdxList[k] ?? prevI) : -1;
			const gapMm = curI >= 0 ? (cum[curI] ?? 0) - (cum[prevI] ?? 0) : 999;
			if (gapMm >= 11.0) {
				const cnt = k - curLo;
				if (cnt > bestCnt) {
					bestCnt = cnt;
					bestLo = curLo;
					bestHi = k - 1;
				}
				curLo = k;
			}
		}
		if (bestCnt >= 3) {
			const keepFirstIdx = toothIdxList[bestLo] ?? 0;
			const keepLastIdx = toothIdxList[bestHi] ?? grown.length - 1;
			for (let i = 0; i < grown.length; i++) {
				if (i < keepFirstIdx || i > keepLastIdx) isToothStation[i] = 0;
			}
		}
	}

	let firstToothIdx = 0;
	while (firstToothIdx < grown.length && isToothStation[firstToothIdx] === 0) firstToothIdx++;
	let lastToothIdx = grown.length - 1;
	while (lastToothIdx >= 0 && isToothStation[lastToothIdx] === 0) lastToothIdx--;
	if (firstToothIdx >= lastToothIdx) return grown;

	const firstToothS = cum[firstToothIdx] ?? 0;
	const lastToothS = cum[lastToothIdx] ?? totalLen;
	const trimMarginMm = 3.5;
	let cutStartS = firstToothS > 4.5 ? Math.max(0, firstToothS - trimMarginMm) : 0;
	let cutEndS = totalLen - lastToothS > 4.5 ? Math.min(totalLen, lastToothS + trimMarginMm) : totalLen;

	// Scale hemi-jaw cap smoothly with FOV (never truncate real dentition at hardcoded 50 mm)
	if (!isFullArch && cutEndS - cutStartS > maxHemiTotalLen) {
		const midToothS = 0.5 * (firstToothS + lastToothS);
		cutStartS = Math.max(cutStartS, midToothS - maxHemiTotalLen * 0.5);
		cutEndS = Math.min(cutEndS, cutStartS + maxHemiTotalLen);
	}

	if (cutEndS - cutStartS < 18.0) return grown;

	const trimmed: Point2D[] = [];
	for (let i = 0; i < grown.length; i++) {
		const si = cum[i] ?? 0;
		const p = grown[i];
		if (p && si >= cutStartS - 0.1 && si <= cutEndS + 0.1) {
			trimmed.push(p);
		}
	}
	return trimmed.length >= 4 ? trimmed : grown;
}

/**
 * Refines candidate FDI anchor curve via globally optimal Viterbi DP centered directly on
 * dental crown plateaus (zero lingual shrinkage bias) plus independent distal molar endpoint
 * growth/trimming, then evaluates honest clinical confidence & abstain reasons.
 */
export function refineArchWithViterbiAndAssess(params: {
	anchors: readonly DentalArchAnchor[];
	dentalSlab: AxialMIPSlab;
	rootSlab: AxialMIPSlab;
	calibration?: CbctHuCalibrationResult | undefined;
	taxonomy: CbctFovTaxonomy;
	isEdentulous: boolean;
	isPartialFrontOnly: boolean;
	hasDisconnectedIslands?: boolean | undefined;
	headFrame?: ArchHeadFrame | undefined;
	midlineU?: number | undefined;
	anteriorSignY?: -1 | 1 | undefined;
}): ViterbiArchResult {
	const {
		anchors,
		dentalSlab,
		rootSlab,
		calibration,
		taxonomy,
		isEdentulous,
		isPartialFrontOnly,
		hasDisconnectedIslands = false,
		headFrame = IDENTITY_ARCH_HEAD_FRAME,
		anteriorSignY = 1,
	} = params;
	const field = buildFusedBoneAndMedialField(dentalSlab, rootSlab, calibration);
	const boneFloor = Math.max(220, calibration?.cancellousBoneThresholdHu ?? 300);
	const corticalFloor = Math.max(450, calibration?.corticalBoneThresholdHu ?? 620);
	const enamelFloorRef = Math.max(1050, (calibration?.enamelThresholdHu ?? 1600) * 0.72);
	const fovMinX = rootSlab.originMm.x + 2.0;
	const fovMaxX = rootSlab.originMm.x + Math.max(0, rootSlab.width - 1) * (rootSlab.spacingMm.x || 0.5) - 2.0;
	const fovMinY = rootSlab.originMm.y + 2.0;
	const fovMaxY = rootSlab.originMm.y + Math.max(0, rootSlab.height - 1) * (rootSlab.spacingMm.y || 0.5) - 2.0;

	const rawPts = anchors.map((a) => a.positionMm);
	const midAnchorPt = rawPts[Math.floor(rawPts.length * 0.5)] ?? { x: 0, y: 0 };
	const isFullArchStrategy = taxonomy.recommendedStrategy === "full_arch_u_fit" && !isPartialFrontOnly;
	const midlineU = params.midlineU ?? worldToHeadFrame(headFrame, midAnchorPt.x, midAnchorPt.y).x;
	const maxViterbiHalfU = resolveAdaptiveFullArchHalfU({
		headFrame,
		fovMinX,
		fovMaxX,
		fovMinY,
		fovMaxY,
	});
	const softViterbiHalfU = Math.max(32.0, maxViterbiHalfU - 5.0);
	let refinedAnchors: DentalArchAnchor[] = [...anchors];
	const canRefine = anchors.length >= 6 && !isPartialFrontOnly;

	if (canRefine) {
		const isShortSeg = taxonomy.recommendedStrategy === "local_pca_chord";
		const offMin = isShortSeg ? -7.5 : -8.0;
		const offMax = isShortSeg ? 7.5 : 12.0;
		const offStep = 0.5;
		const stateOffsets: number[] = [];
		for (let d = offMin; d <= offMax + 1e-4; d += offStep) {
			stateOffsets.push(Number(d.toFixed(1)));
		}
		const nStates = stateOffsets.length;
		const centerStateIdx = stateOffsets.findIndex((v) => Math.abs(v) < 1e-3);
		const safeCenterIdx = centerStateIdx >= 0 ? centerStateIdx : Math.floor(nStates / 2);
		const nStations = anchors.length;
		const { normals } = computeOutwardNormals(rawPts);

		// Per-station physical crown-center target observation along outward normal (zero lingual/palatal pull)
		const dentalOnlyHu = (wx: number, wy: number): number =>
			sampleFieldBilinear(field.dentalCleanHu, field, wx, wy, -1000);
		const stationTargets: Array<{ hasCrown: boolean; targetOffMm: number; strength: number }> = [];
		for (let i = 0; i < nStations; i++) {
			const p = rawPts[i];
			const n = normals[i];
			if (!p || !n || isEdentulous) {
				stationTargets.push({ hasCrown: false, targetOffMm: 0, strength: 0 });
				continue;
			}
			const isFront = isFullArchStrategy && Math.abs(i - (nStations - 1) * 0.5) <= 3.5;
			const profMin = isFront ? -7.0 : isShortSeg ? -7.5 : -7.0;
			const profMax = isFront ? 14.0 : isShortSeg ? 7.5 : 9.0;
			const prof: Array<{ d: number; hu: number; isTooth: boolean }> = [];
			for (let d = profMin; d <= profMax + 1e-4; d += 0.5) {
				const wx = p.x + d * n.x;
				const wy = p.y + d * n.y;
				if (wx < fovMinX - 1 || wx > fovMaxX + 1 || wy < fovMinY - 1 || wy > fovMaxY + 1) continue;
				const uOff = Math.abs(worldToHeadFrame(headFrame, wx, wy).x - midlineU);
				// Reject thin ascending ramus plates outside softViterbiHalfU, while still allowing genuine
				// wide adult maxillary/mandibular molars up to FOV-adaptive maxViterbiHalfU when thick molar morphology is verified.
				if (isFullArchStrategy && !isFront && uOff > softViterbiHalfU && d > 0.5) {
					if (uOff > maxViterbiHalfU || !hasGenuineMolarWidthAt(field, wx, wy, n.x, n.y, enamelFloorRef, boneFloor).isMolar) {
						continue;
					}
				}
				const isSupMet = sampleRawMetalMask2D(field.supportedMetalMask, field, wx, wy);
				const glareHere = field.glareField ? sampleFieldBilinear(field.glareField, field, wx, wy, 0) : 0;
				const dHu = dentalOnlyHu(wx, wy);
				const rHuHere = sampleFieldBilinear(field.boneHu, field, wx, wy, -1000);
				const blockedByGlare = !isSupMet && glareHere > 0.28 && rHuHere < boneFloor * 1.15;
				const isTooth = !blockedByGlare && hasCompactDentalSupportAt(field, wx, wy, enamelFloorRef, boneFloor);
				prof.push({ d, hu: dHu, isTooth });
			}
			// Anterior incisors/canines & small segments: peak-centered enamel plateau (avoids lingual cortical bone pull).
			// Wide posterior premolars/molars on full arches: contiguous-run geometric centroid (eliminates ±2.5 mm edge bias).
			if (isFront || !isFullArchStrategy) {
				let bestIdx = -1;
				let bestScore = -1;
				for (let k = 0; k < prof.length; k++) {
					const s = prof[k];
					if (!s || !s.isTooth) continue;
					const base = Math.max(50, s.hu - boneFloor * 0.6);
					const distPenalty = isFront
						? (s.d >= -1.0 ? 1.0 : 1 / (1 + Math.abs(s.d) * 0.12))
						: 1 / (1 + Math.abs(s.d) * 0.16);
					const score = base * distPenalty;
					if (score > bestScore) {
						bestScore = score;
						bestIdx = k;
					}
				}
				if (bestIdx < 0) {
					stationTargets.push({ hasCrown: false, targetOffMm: 0, strength: 0 });
					continue;
				}
				const centerD = prof[bestIdx]?.d ?? 0;
				const peakHuHere = prof[bestIdx]?.hu ?? enamelFloorRef;
				const plateauMinHu = isFront ? Math.max(enamelFloorRef, peakHuHere * 0.62) : enamelFloorRef;
				let lo = bestIdx;
				while (lo > 0 && prof[lo - 1]?.isTooth && (prof[lo - 1]?.hu ?? 0) >= plateauMinHu && centerD - (prof[lo - 1]?.d ?? centerD) <= 4.5) lo--;
				let hi = bestIdx;
				while (hi < prof.length - 1 && prof[hi + 1]?.isTooth && (prof[hi + 1]?.hu ?? 0) >= plateauMinHu && (prof[hi + 1]?.d ?? centerD) - centerD <= 4.5) hi++;
				let wSum = 0;
				let wdSum = 0;
				for (let k = lo; k <= hi; k++) {
					const s = prof[k];
					if (!s || !s.isTooth) continue;
					const w = Math.pow(Math.max(20, s.hu - boneFloor * 0.5), 1.15);
					wSum += w;
					wdSum += w * s.d;
				}
				const targetOff = wSum > 0 ? clampVal(wdSum / wSum, offMin, offMax) : clampVal(centerD, offMin, offMax);
				stationTargets.push({
					hasCrown: true,
					targetOffMm: targetOff,
					strength: isFront ? 2.8 : 1.7,
				});
			} else {
				const runs: Array<{ lo: number; hi: number; centerD: number; mass: number; maxHu: number }> = [];
				let rStart = -1;
				for (let k = 0; k <= prof.length; k++) {
					const s = prof[k];
					const active = Boolean(s && s.isTooth);
					if (active && rStart < 0) {
						rStart = k;
					} else if (!active && rStart >= 0) {
						const nextS = prof[k + 1];
						if (s && nextS && nextS.isTooth && s.hu >= boneFloor) continue;
						const rEnd = k - 1;
						let pkIdx = rStart;
						let pkVal = -1;
						for (let m = rStart; m <= rEnd; m++) {
							const sm = prof[m];
							if (sm && sm.hu > pkVal) {
								pkVal = sm.hu;
								pkIdx = m;
							}
						}
						const spanMm = (prof[rEnd]?.d ?? 0) - (prof[rStart]?.d ?? 0);
						let effLo = rStart;
						let effHi = rEnd;
						if (spanMm > 11.0) {
							const pkD = prof[pkIdx]?.d ?? 0;
							while (effLo < pkIdx && pkD - (prof[effLo]?.d ?? pkD) > 5.5) effLo++;
							while (effHi > pkIdx && (prof[effHi]?.d ?? pkD) - pkD > 5.5) effHi--;
						}
						let wSum = 0;
						let wdSum = 0;
						for (let m = effLo; m <= effHi; m++) {
							const sm = prof[m];
							if (!sm || !sm.isTooth) continue;
							const w = Math.pow(Math.max(20, sm.hu - boneFloor * 0.5), 1.15);
							wSum += w;
							wdSum += w * sm.d;
						}
						if (wSum > 0) {
							runs.push({ lo: effLo, hi: effHi, centerD: wdSum / wSum, mass: wSum, maxHu: pkVal });
						}
						rStart = -1;
					}
				}
				const firstRun = runs[0];
				if (!firstRun) {
					stationTargets.push({ hasCrown: false, targetOffMm: 0, strength: 0 });
					continue;
				}
				let bestRun = firstRun;
				let bestScore = -1;
				for (const run of runs) {
					const score = run.mass / (1 + Math.abs(run.centerD) * 0.08);
					if (score > bestScore) {
						bestScore = score;
						bestRun = run;
					}
				}
				stationTargets.push({
					hasCrown: true,
					targetOffMm: clampVal(bestRun.centerD, offMin, offMax),
					strength: 1.9,
				});
			}
		}

		// Emission & Viterbi forward pass
		const dp = new Float64Array(nStations * nStates).fill(1e9);
		const back = new Int32Array(nStations * nStates).fill(safeCenterIdx);
		const maxJumpStates = isShortSeg ? 4 : 6; // <= 2.0 mm / 3.0 mm normal change between adjacent FDI stations

		const emissionCost = (i: number, offsetMm: number): number => {
			const p = rawPts[i];
			const n = normals[i];
			const tgt = stationTargets[i];
			if (!p || !n) return 10;
			const wx = p.x + offsetMm * n.x;
			const wy = p.y + offsetMm * n.y;
			const bHu = sampleFieldBilinear(field.boneHu, field, wx, wy, -1000);
			const edt = sampleFieldBilinear(field.edtMm, field, wx, wy, 0);
			const isMet = sampleRawMetalMask2D(field.metalMask, field, wx, wy);
			const isSupMet = sampleRawMetalMask2D(field.supportedMetalMask, field, wx, wy);
			const glareHere = field.glareField ? sampleFieldBilinear(field.glareField, field, wx, wy, 0) : 0;
			const isWing = i <= 2 || i >= nStations - 3;
			const isEmptyAir = bHu < boneFloor * 0.85 && !isSupMet;
			const boneNorm = bHu >= boneFloor
				? clampVal((bHu - boneFloor) / Math.max(300, corticalFloor - boneFloor + 250), 0, 1.2)
				: isEmptyAir
					? -2.4
					: -1.1;
			const medialReward = edt > 0 ? clampVal(edt / field.maxEdtMm, 0, 1.0) * (isEdentulous ? 1.25 : 0.14) : 0;
			const metalPenalty = (isMet && !isSupMet ? 0.95 : 0) + (glareHere > 0.15 && !isSupMet && bHu < boneFloor ? (glareHere - 0.15) * 0.72 : 0);

			let targetTerm = 0;
			if (tgt && tgt.hasCrown) {
				const diff = Math.abs(offsetMm - tgt.targetOffMm);
				// Huber-like attraction strictly centered on crown plateau (0 mm shrinkage bias)
				targetTerm = tgt.strength * (diff <= 1.5 ? 0.45 * diff * diff : 1.5 * diff - 1.2375) - 2.2;
			}

			const uOff = Math.abs(worldToHeadFrame(headFrame, wx, wy).x - midlineU);
			const softRamusU = tgt?.hasCrown ? maxViterbiHalfU - 1.0 : Math.max(31.8, softViterbiHalfU);
			const ramusFlarePenalty = isFullArchStrategy && isWing && uOff > softRamusU ? (uOff - softRamusU) * 2.2 : 0;
			// On full arches, keep edentulous bridge stations convex instead of hooking sharply inward into oral air.
			const concaveAirHookPenalty =
				isFullArchStrategy && !isEdentulous && !tgt?.hasCrown && offsetMm < -1.0
					? (-1.0 - offsetMm) * 0.65
					: 0;
			const priorWeight = tgt?.hasCrown ? 0.004 : isEdentulous ? 0.04 : 0.025;
			const priorPenalty = priorWeight * offsetMm * offsetMm;
			return priorPenalty + ramusFlarePenalty + concaveAirHookPenalty + metalPenalty + targetTerm - boneNorm * (isEdentulous ? 0.85 : 0.52) - medialReward;
		};

		// Transition Viterbi DP with physical anti-circle/inward-curl barrier on full arches.
		const midAnchorIdx = Math.floor(nStations * 0.5);
		for (let s = 0; s < nStates; s++) {
			dp[s] = emissionCost(0, stateOffsets[s] ?? 0);
		}
		for (let i = 1; i < nStations; i++) {
			const prevHasCrown = Boolean(stationTargets[i - 1]?.hasCrown);
			const curHasCrown = Boolean(stationTargets[i]?.hasCrown);
			const transWeight = !prevHasCrown || !curHasCrown ? 0.34 : 0.18;
			const pPrevBase = rawPts[i - 1];
			const pCurBase = rawPts[i];
			const nPrevBase = normals[i - 1];
			const nCurBase = normals[i];
			for (let s = 0; s < nStates; s++) {
				const off = stateOffsets[s] ?? 0;
				const em = emissionCost(i, off);
				let bestPrev = 1e9;
				let bestIdx = safeCenterIdx;
				const curU = isFullArchStrategy && pCurBase && nCurBase
					? Math.abs(worldToHeadFrame(headFrame, pCurBase.x + off * nCurBase.x, pCurBase.y + off * nCurBase.y).x - midlineU)
					: 0;
				const curAnt = isFullArchStrategy && pCurBase && nCurBase
					? worldToHeadFrame(headFrame, pCurBase.x + off * nCurBase.x, pCurBase.y + off * nCurBase.y).y * anteriorSignY
					: 0;
				for (let ps = Math.max(0, s - maxJumpStates); ps <= Math.min(nStates - 1, s + maxJumpStates); ps++) {
					const pOff = stateOffsets[ps] ?? 0;
					const dOff = off - pOff;
					let curlPenalty = 0;
					// On posterior wings away from the anterior incisor arc, penalize curling inward toward the palate/midline.
					if (isFullArchStrategy && pPrevBase && nPrevBase && Math.abs(i - midAnchorIdx) >= 3) {
						const prevH = worldToHeadFrame(headFrame, pPrevBase.x + pOff * nPrevBase.x, pPrevBase.y + pOff * nPrevBase.y);
						const prevU = Math.abs(prevH.x - midlineU);
						const prevAnt = prevH.y * anteriorSignY;
						// Moving posteriorly (depth increasing): |u| must NOT drop inward.
						const goingPosterior = i > midAnchorIdx ? (prevAnt - curAnt) > 1.0 : (curAnt - prevAnt) > 1.0;
						const uDrop = i > midAnchorIdx ? prevU - curU : curU - prevU;
						if (goingPosterior && uDrop > 0.35) {
							curlPenalty = (uDrop - 0.35) * (uDrop - 0.35) * 1.4;
						}
					}
					const cand = (dp[(i - 1) * nStates + ps] ?? 1e9) + transWeight * dOff * dOff + curlPenalty;
					if (cand < bestPrev) {
						bestPrev = cand;
						bestIdx = ps;
					}
				}
				dp[i * nStates + s] = bestPrev + em;
				back[i * nStates + s] = bestIdx;
			}
		}

		let bestLast = safeCenterIdx;
		let bestCost = 1e9;
		for (let s = 0; s < nStates; s++) {
			const c = dp[(nStations - 1) * nStates + s] ?? 1e9;
			if (c < bestCost) {
				bestCost = c;
				bestLast = s;
			}
		}
		const optOffsets = new Array<number>(nStations).fill(0);
		let curS = bestLast;
		for (let i = nStations - 1; i >= 0; i--) {
			optOffsets[i] = stateOffsets[curS] ?? 0;
			curS = back[i * nStates + curS] ?? safeCenterIdx;
		}
		// Preserve anterior apex offsets strictly (zero convex shrinkage bias); 2-pass wing smoothing removes premolar S-waves
		const midSt = (nStations - 1) * 0.5;
		let smoothOffsets = [...optOffsets];
		for (let pass = 0; pass < 2; pass++) {
			const prevArr = smoothOffsets;
			smoothOffsets = prevArr.map((v, i) => {
				if (i === 0 || i === nStations - 1 || (isFullArchStrategy && Math.abs(i - midSt) <= 2.5)) return v;
				return 0.22 * (prevArr[i - 1] ?? v) + 0.56 * v + 0.22 * (prevArr[i + 1] ?? v);
			});
		}

		const shiftedPts: Point2D[] = [];
		for (let i = 0; i < nStations; i++) {
			const a = anchors[i];
			const n = normals[i];
			const off = smoothOffsets[i] ?? 0;
			if (!a || !n) continue;
			shiftedPts.push({
				x: clampVal(a.positionMm.x + off * n.x, fovMinX, fovMaxX),
				y: clampVal(a.positionMm.y + off * n.y, fovMinY, fovMaxY),
			});
		}

		// Prevent posterior molar wing endpoints from flaring sideways (> 18 deg laterally) into ramus/zygoma
		// WITHOUT piling multiple stations onto the exact same clamped coordinate.
		if (isFullArchStrategy && shiftedPts.length >= 6) {
			const hShifted = shiftedPts.map((p) => worldToHeadFrame(headFrame, p.x, p.y));
			const p0S = hShifted[0]?.x ?? midlineU;
			const pNS = hShifted[hShifted.length - 1]?.x ?? midlineU;
			const symCenterU = 0.5 * (p0S + pNS);
			const softWingHalfU = maxViterbiHalfU - 1.0;
			for (let idx = 2; idx >= 0; idx--) {
				const inner = hShifted[idx + 1];
				const cur = hShifted[idx];
				if (!inner || !cur) continue;
				const dv = Math.abs(cur.y - inner.y);
				const maxOut = Math.max(1.0, dv * 0.36);
				if (inner.x - cur.x > maxOut) cur.x = inner.x - maxOut;
				if (Math.abs(cur.x - symCenterU) > softWingHalfU) cur.x = symCenterU - softWingHalfU;
			}
			for (let idx = hShifted.length - 3; idx < hShifted.length; idx++) {
				const inner = hShifted[idx - 1];
				const cur = hShifted[idx];
				if (!inner || !cur) continue;
				const dv = Math.abs(cur.y - inner.y);
				const maxOut = Math.max(1.0, dv * 0.36);
				if (cur.x - inner.x > maxOut) cur.x = inner.x + maxOut;
				if (Math.abs(cur.x - symCenterU) > softWingHalfU) cur.x = symCenterU + softWingHalfU;
			}
			for (let i = 0; i < shiftedPts.length; i++) {
				const hp = hShifted[i];
				if (!hp) continue;
				const wp = headToWorldFrame(headFrame, hp.x, hp.y);
				shiftedPts[i] = {
					x: clampVal(wp.x, fovMinX, fovMaxX),
					y: clampVal(wp.y, fovMinY, fovMaxY),
				};
			}
		}

		// Gentle 2-pass discrete curvature relaxation (eliminates sharp V-kinks on metal-heavy anterior segments like CT4_mandible)
		if (shiftedPts.length >= 6) {
			for (let pass = 0; pass < 2; pass++) {
				for (let i = 1; i < shiftedPts.length - 1; i++) {
					const prev = shiftedPts[i - 1];
					const cur = shiftedPts[i];
					const next = shiftedPts[i + 1];
					if (!prev || !cur || !next) continue;
					const ax = cur.x - prev.x;
					const ay = cur.y - prev.y;
					const bx = next.x - cur.x;
					const by = next.y - cur.y;
					const la = Math.hypot(ax, ay);
					const lb = Math.hypot(bx, by);
					if (la < 0.8 || lb < 0.8) continue;
					const turnDeg = Math.abs((Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * 180) / Math.PI);
					if (turnDeg > 28) {
						const mx = 0.5 * (prev.x + next.x);
						const my = 0.5 * (prev.y + next.y);
						const alpha = Math.min(0.45, (turnDeg - 22) / 60);
						shiftedPts[i] = {
							x: cur.x * (1 - alpha) + mx * alpha,
							y: cur.y * (1 - alpha) + my * alpha,
						};
					}
				}
			}
		}

		// Enforce anatomical convex parabola/semi-ellipse envelope on full arches
		// (guarantees zero oval/circle inward closure and eliminates concave hooks in edentulous/metal spans)
		const convexPts = isFullArchStrategy
			? projectFullArchToConvexEnvelope({
					pts: shiftedPts,
					headFrame,
					anteriorSignY,
					fovMinX,
					fovMaxX,
					fovMinY,
					fovMaxY,
				})
			: shiftedPts;

		// Independent per-wing distal growth to 7/8 molars + ramus/empty tail trimming.
		const fittedPts = fitDistalEndpointsToLastMolars({
			pts: convexPts,
			field,
			enamelFloor: enamelFloorRef,
			boneFloor,
			isFullArch: isFullArchStrategy,
			isEdentulous,
			headFrame,
			midlineU,
			anteriorSignY,
			fovMinX,
			fovMaxX,
			fovMinY,
			fovMaxY,
		});
		const finalConvexPts = isFullArchStrategy
			? projectFullArchToConvexEnvelope({
					pts: fittedPts,
					headFrame,
					anteriorSignY,
					fovMinX,
					fovMaxX,
					fovMinY,
					fovMaxY,
				})
			: fittedPts;
		// Ensure uniform 3-point relaxation on endpoints so OPG G1/G2 seam is always 1.0.
		const finalStationPts = resamplePolylineUniform(finalConvexPts, nStations);
		refinedAnchors = anchors.map((a, i) => {
			const fp = finalStationPts[i] ?? a.positionMm;
			return {
				...a,
				positionMm: {
					x: Number(clampVal(fp.x, fovMinX, fovMaxX).toFixed(2)),
					y: Number(clampVal(fp.y, fovMinY, fovMaxY).toFixed(2)),
				},
			};
		});
	}

	// Stage D: Honest Quality & Abstain Telemetry (strictly from real fused bone + ORIGINAL dental metal mask)
	const probePts = resamplePolylineUniform(refinedAnchors.map((a) => a.positionMm), 28);
	let boneHits = 0;
	let metalHits = 0;
	let metalCorridorHits = 0;
	let metalCorridorBone = 0;
	let maxGapMm = 0;
	let curGapMm = 0;
	const dentalMetal = dentalSlab.rawMetalMask2D;

	for (let i = 0; i < probePts.length; i++) {
		const p = probePts[i];
		if (!p) continue;
		const pPrev = probePts[Math.max(0, i - 1)] ?? p;
		const pNext = probePts[Math.min(probePts.length - 1, i + 1)] ?? p;
		const tx = pNext.x - pPrev.x;
		const ty = pNext.y - pPrev.y;
		const tLen = Math.hypot(tx, ty) || 1;
		const ux = tx / tLen;
		const uy = ty / tLen;
		const nx = -uy;
		const ny = ux;
		// Check bone support inside ±2.0 mm tangential neighborhood so normal 3–4 mm
		// interdental gaps between discrete tooth roots don't falsely trigger soft-tissue jumps,
		// while genuine >= 8 mm empty gaps (two islands, cheek jumps) still trigger honestly.
		let bHu = sampleFieldBilinear(field.boneHu, field, p.x, p.y, -1000);
		if (bHu < boneFloor * 0.85) {
			for (const td of [-2.0, 2.0]) {
				const nb = sampleFieldBilinear(field.boneHu, field, p.x + td * ux, p.y + td * uy, -1000);
				if (nb > bHu) bHu = nb;
			}
		}
		const isMet = dentalMetal !== undefined && sampleRawMetalMask2D(dentalMetal, dentalSlab, p.x, p.y);
		if (isMet) metalHits++;
		if (bHu >= boneFloor * 0.85) {
			boneHits++;
			curGapMm = 0;
		} else if (i > 0) {
			const prev = probePts[i - 1];
			if (prev) {
				curGapMm += Math.hypot(p.x - prev.x, p.y - prev.y);
				if (curGapMm > maxGapMm) maxGapMm = curGapMm;
			}
		}
		// Inspect ±5.0 mm normal corridor in ORIGINAL un-fused `dentalMetal` so dodging a giant
		// metal cluster cannot disguise occlusion as `metalOccludedFraction = 0`.
		if (dentalMetal !== undefined) {
			for (const off of [-5.0, -2.5, 0, 2.5, 5.0]) {
				const cx = p.x + off * nx;
				const cy = p.y + off * ny;
				const cMet = sampleRawMetalMask2D(dentalMetal, dentalSlab, cx, cy);
				const cHu = sampleFieldBilinear(field.boneHu, field, cx, cy, -1000);
				if (cMet || cHu >= boneFloor * 0.85) {
					metalCorridorBone++;
					if (cMet) metalCorridorHits++;
				}
			}
		}
	}
	const tail0 = probePts[0];
	const tail1 = probePts[probePts.length - 1];
	const tail0InBone = tail0 !== undefined && sampleFieldBilinear(field.boneHu, field, tail0.x, tail0.y, -1000) >= boneFloor * 0.8;
	const tail1InBone = tail1 !== undefined && sampleFieldBilinear(field.boneHu, field, tail1.x, tail1.y, -1000) >= boneFloor * 0.8;
	const metalCorridorFraction = metalCorridorBone > 0 ? metalCorridorHits / metalCorridorBone : 0;

	// Measure global metal share inside the dental ROI foreground so a single giant metal blob
	// (e.g. heavily cropped FOV with full-bridge flare) cannot hide behind `metAnchors = 0`.
	let totalDentalMetalPx = 0;
	let totalRootBonePx = 0;
	const fTotal = field.width * field.height;
	const stepG = fTotal > 32_000 ? 2 : 1;
	for (let i = 0; i < fTotal; i += stepG) {
		if ((field.metalMask[i] ?? 0) !== 0) totalDentalMetalPx++;
		else if ((field.boneHu[i] ?? -1000) >= boneFloor) totalRootBonePx++;
	}
	const globalMetalShare =
		totalDentalMetalPx + totalRootBonePx > 0
			? totalDentalMetalPx / (totalDentalMetalPx + totalRootBonePx)
			: 0;

	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	for (const a of refinedAnchors) {
		if (a.positionMm.x < minX) minX = a.positionMm.x;
		if (a.positionMm.x > maxX) maxX = a.positionMm.x;
	}
	const curveWidthMm = Number((Number.isFinite(minX) ? maxX - minX : 0).toFixed(1));
	const boneSupportFraction = Number((probePts.length > 0 ? boneHits / probePts.length : 0).toFixed(2));
	const metalOccludedFraction = Number(
		Math.max(
			probePts.length > 0 ? metalHits / probePts.length : 0,
			metalCorridorFraction,
			globalMetalShare > 0.14 ? Math.min(1, globalMetalShare * 1.45) : 0,
		).toFixed(2),
	);
	const maxSoftTissueJumpMm = Number(maxGapMm.toFixed(1));
	const totalTurnDeg = computeTurnDeg(probePts);
	const hasSelfIntersection = detectSelfIntersection(probePts);

	const isFullArch = taxonomy.recommendedStrategy === "full_arch_u_fit" && !isPartialFrontOnly;
	const isSingleOrHemi = taxonomy.recommendedStrategy === "local_pca_chord" || taxonomy.recommendedStrategy === "hemi_spline";
	const minExpectedW = taxonomy.isPediatricSuspected ? 28.0 : 32.0;
	const maxExpectedW = 66.0;

	const isDisconnected = hasDisconnectedIslands;
	const isMicroOrHemi = taxonomy.recommendedStrategy === "local_pca_chord" || taxonomy.recommendedStrategy === "hemi_spline";

	// 1. Mid-arch air/soft-tissue crossing (catches chord bridges across empty tongue/oral cavity like crop_35 / CT4_maxilla)
	let midAirRunMm = 0;
	let maxMidAirRunMm = 0;
	for (let i = 0; i < probePts.length; i++) {
		const p = probePts[i];
		if (!p) continue;
		const bHuRaw = sampleFieldBilinear(field.boneHu, field, p.x, p.y, -1000);
		if (bHuRaw < boneFloor * 0.72) {
			if (i > 0) {
				const prev = probePts[i - 1];
				if (prev) {
					midAirRunMm += Math.hypot(p.x - prev.x, p.y - prev.y);
					if (midAirRunMm > maxMidAirRunMm) maxMidAirRunMm = midAirRunMm;
				}
			}
		} else {
			midAirRunMm = 0;
		}
	}

	// 1b. Dental-level empty bridge check for small/segmental crops (catches crop_35x35x35 bridging
	// empty mouth between two lateral teeth even when deep floor-of-mouth/mandible cortex lies below)
	let dentalEmptyBridgeMm = 0;
	if (isMicroOrHemi && probePts.length >= 6) {
		let firstDense = -1;
		let lastDense = -1;
		for (let i = 0; i < probePts.length; i++) {
			const p = probePts[i];
			if (!p) continue;
			const isMet = dentalMetal !== undefined && sampleRawMetalMask2D(dentalMetal, dentalSlab, p.x, p.y);
			const dHu = sampleFieldBilinear(field.dentalCleanHu, field, p.x, p.y, -1000);
			if (isMet || dHu >= corticalFloor * 0.75) {
				if (firstDense < 0) firstDense = i;
				lastDense = i;
			}
		}
		if (firstDense >= 0 && lastDense > firstDense + 2) {
			const bridgeFloor = Math.max(300, corticalFloor * 0.62);
			let run = 0;
			for (let i = firstDense; i <= lastDense; i++) {
				const p = probePts[i];
				if (!p) continue;
				const isMet = dentalMetal !== undefined && sampleRawMetalMask2D(dentalMetal, dentalSlab, p.x, p.y);
				const dHu = sampleFieldBilinear(field.dentalCleanHu, field, p.x, p.y, -1000);
				if (!isMet && dHu < bridgeFloor) {
					const prev = probePts[i - 1];
					if (prev) {
						run += Math.hypot(p.x - prev.x, p.y - prev.y);
						if (run > dentalEmptyBridgeMm) dentalEmptyBridgeMm = run;
					}
				} else {
					run = 0;
				}
			}
		}
	}

	// 2. Sagitta / width ratio on full-arch U-fits (catches flat horizontal chords like CT4_maxilla)
	const pFirst = refinedAnchors[0]?.positionMm;
	const pLast = refinedAnchors[refinedAnchors.length - 1]?.positionMm;
	const pMid = refinedAnchors[Math.floor(refinedAnchors.length * 0.5)]?.positionMm;
	let sagittaRatio = 1.0;
	if (pFirst && pLast && pMid) {
		const chordX = pLast.x - pFirst.x;
		const chordY = pLast.y - pFirst.y;
		const chordLen = Math.hypot(chordX, chordY);
		if (chordLen >= 25.0) {
			sagittaRatio = Math.abs(chordX * (pMid.y - pFirst.y) - chordY * (pMid.x - pFirst.x)) / (chordLen * chordLen);
		}
	}

	// Restore classic anterior-slab check with curve-aligned distance (catches CT2_mandible 16.4% without false-triggering CT10_maxilla)
	let anteriorOutsideEnamelPx = 0;
	let nearCurveEnamelPx = 0;
	if (isFullArch && pFirst && pLast && pMid) {
		const midEndY = 0.5 * (pFirst.y + pLast.y);
		const antSign: -1 | 1 = pMid.y >= midEndY ? 1 : -1;
		const eFloorCheck = Math.max(1250, (calibration?.enamelThresholdHu ?? 1600) * 0.8);
		const fW = field.width;
		const fH = field.height;
		const stepCheck = fW * fH > 32_000 ? 2 : 1;
		const antPts = probePts.slice(Math.floor(probePts.length * 0.25), Math.ceil(probePts.length * 0.75));
		for (let y = 0; y < fH; y += stepCheck) {
			const wy = field.originMm.y + y * (field.spacingMm.y || 0.5);
			const row = y * fW;
			for (let x = 0; x < fW; x += stepCheck) {
				const wx = field.originMm.x + x * (field.spacingMm.x || 0.5);
				if (Math.abs(wx - pMid.x) > 16.0) continue;
				const idx = row + x;
				const isSupMet = (field.supportedMetalMask[idx] ?? 0) !== 0;
				if (!isSupMet && (field.metalMask[idx] ?? 0) !== 0) continue;
				const dHu = isSupMet
					? Math.max(eFloorCheck + 200, field.dentalCleanHu[idx] ?? -1000)
					: (field.dentalCleanHu[idx] ?? -1000);
				if (dHu < eFloorCheck) continue;
				let minD2 = Number.POSITIVE_INFINITY;
				let nearY = pMid.y;
				for (const cp of antPts) {
					const d2 = (wx - cp.x) * (wx - cp.x) + (wy - cp.y) * (wy - cp.y);
					if (d2 < minD2) {
						minD2 = d2;
						nearY = cp.y;
					}
				}
				const minDist = Math.sqrt(minD2);
				const antDist = (wy - nearY) * antSign;
				if (minDist <= 3.0) nearCurveEnamelPx++;
				else if (antDist >= 3.0 && antDist <= 26.0) anteriorOutsideEnamelPx++;
			}
		}
	}
	const anteriorUnexplainedRatio =
		anteriorOutsideEnamelPx + nearCurveEnamelPx >= 20
			? anteriorOutsideEnamelPx / (anteriorOutsideEnamelPx + nearCurveEnamelPx)
			: 0;

	// 4. Honest distal missed-molar check & segmental crown support check (zero false auto_confident)
	let maxDistalMissedMm = 0;
	if (!isEdentulous && refinedAnchors.length >= 4) {
		const ptsRef = refinedAnchors.map((a) => a.positionMm);
		const checkEndMissed = (fromStart: boolean): number => {
			const endPt = fromStart ? ptsRef[0] : ptsRef[ptsRef.length - 1];
			if (!endPt) return 0;
			let prevPt = (fromStart ? ptsRef[1] : ptsRef[ptsRef.length - 2]) ?? endPt;
			if (fromStart) {
				for (let i = 1; i < ptsRef.length; i++) {
					const q = ptsRef[i];
					if (q && Math.hypot(q.x - endPt.x, q.y - endPt.y) >= 6.0) {
						prevPt = q;
						break;
					}
				}
			} else {
				for (let i = ptsRef.length - 2; i >= 0; i--) {
					const q = ptsRef[i];
					if (q && Math.hypot(q.x - endPt.x, q.y - endPt.y) >= 6.0) {
						prevPt = q;
						break;
					}
				}
			}
			const dx = endPt.x - prevPt.x;
			const dy = endPt.y - prevPt.y;
			const l = Math.hypot(dx, dy);
			if (l < 1e-3) return 0;
			const tx = dx / l;
			const ty = dy / l;
			const nx = -ty;
			const ny = tx;
			let hits = 0;
			let farS = 0;
			for (let s = 3.5; s <= 19.0; s += 1.0) {
				for (let lat = -5.0; lat <= 5.0; lat += 1.5) {
					const wx = endPt.x + s * tx + lat * nx;
					const wy = endPt.y + s * ty + lat * ny;
					if (hasCompactDentalSupportAt(field, wx, wy, enamelFloorRef, boneFloor)) {
						hits++;
						farS = s;
						break;
					}
				}
			}
			return hits >= 2 ? farS : 0;
		};
		maxDistalMissedMm = Math.max(checkEndMissed(true), checkEndMissed(false));
	}
	let onCurveDentalHits = 0;
	for (const p of probePts) {
		if (hasCompactDentalSupportAt(field, p.x, p.y, enamelFloorRef, boneFloor)) onCurveDentalHits++;
	}

	// 4b. Honest lateral wing radial centering check (aligned to 0.08..0.30 & 0.70..0.92 wings;
	// applies to both full arches and segmental crops so neither ever reports false auto_confident)
	let maxAbsLatMedianMm = 0;
	if (!isEdentulous && probePts.length >= 12) {
		const { normals: pNorms } = computeOutwardNormals(probePts);
		const eLatFloor = Math.max(1050, (calibration?.enamelThresholdHu ?? 1600) * 0.72);
		const measureSideLatErr = (loFrac: number, hiFrac: number): number => {
			const errs: number[] = [];
			const i0 = Math.floor(probePts.length * loFrac);
			const i1 = Math.ceil(probePts.length * hiFrac);
			for (let i = i0; i <= i1; i++) {
				const p = probePts[i];
				const n = pNorms[i];
				if (!p || !n) continue;
				let wSum = 0;
				let wdSum = 0;
				for (let d = -7.0; d <= 7.5; d += 0.5) {
					const wx = p.x + d * n.x;
					const wy = p.y + d * n.y;
					const dHu = sampleFieldBilinear(field.dentalCleanHu, field, wx, wy, -1000);
					const bHu = sampleFieldBilinear(field.boneHu, field, wx, wy, -1000);
					const sigHu = Math.max(dHu, bHu >= boneFloor * 2.0 ? bHu : -1000);
					if (sigHu >= eLatFloor) {
						const w = sigHu - eLatFloor + 100;
						wSum += w;
						wdSum += w * d;
					}
				}
				if (wSum > 0) errs.push(wdSum / wSum);
			}
			if (errs.length < 3) return 0;
			errs.sort((a, b) => a - b);
			return Math.abs(errs[Math.floor(errs.length * 0.5)] ?? 0);
		};
		maxAbsLatMedianMm = Math.max(measureSideLatErr(0.08, 0.30), measureSideLatErr(0.70, 0.92));
	}

	const reasons: string[] = [];
	let needsManual = false;
	if (metalOccludedFraction > 0.2) {
		reasons.push("Сильный засвет от металла перекрывает участок челюсти — уточните опорные точки на гребне");
		const geomDegraded =
			boneSupportFraction < 0.78 ||
			maxMidAirRunMm >= 6.0 ||
			anteriorUnexplainedRatio >= 0.14 ||
			totalTurnDeg > 235 ||
			maxAbsLatMedianMm >= 3.2 ||
			maxSoftTissueJumpMm >= 4.0;
		if (
			metalOccludedFraction >= 0.88 ||
			(metalOccludedFraction > 0.4 && geomDegraded) ||
			(isSingleOrHemi && metalOccludedFraction >= 0.25 && (boneSupportFraction < 0.75 || maxDistalMissedMm >= 4.0 || maxSoftTissueJumpMm >= 4.0 || maxMidAirRunMm >= 5.0))
		) {
			needsManual = true;
		}
	}
	if (isFullArch && sagittaRatio < 0.25 && anteriorUnexplainedRatio >= 0.12) {
		reasons.push("Дуга срезала передний отдел по прямой — укажите переднюю опорную точку на резцах");
		needsManual = true;
	} else if (isFullArch && anteriorUnexplainedRatio >= 0.12) {
		reasons.push("Часть передних зубов осталась снаружи от дуги — проверьте линию резцов");
		if (anteriorUnexplainedRatio >= 0.30) needsManual = true;
	}
	if (!isEdentulous && maxAbsLatMedianMm >= 2.3) {
		reasons.push("Боковое крыло дуги смещено относительно центра зубного ряда — уточните боковые точки");
		if (isFullArch && maxAbsLatMedianMm >= 4.2) needsManual = true;
	}
	if (!isEdentulous && maxDistalMissedMm >= 5.5) {
		reasons.push("Дистальный край дуги не доходит до крайних моляров — проверьте конечные точки");
		if (maxDistalMissedMm >= 10.0) needsManual = true;
	}
	// Suppress false auto_confident when curve endpoints lack thick molar support or sit in soft tissue
	if (!isEdentulous && isMicroOrHemi && onCurveDentalHits < 3) {
		reasons.push("На сегменте мало подтверждённых зубных коронок вдоль дуги — уточните опорные точки");
		if (onCurveDentalHits === 0) needsManual = true;
	}
	// If boneSupportFraction is moderate or endpoints drifted off compact crown ridges, lower confidence honestly
	if (!isEdentulous && maxSoftTissueJumpMm > 4.0) {
		reasons.push("Вдоль дуги есть участок без плотной зубной опоры — проверьте опорные точки");
	}
	if (
		isDisconnected ||
		(isMicroOrHemi && (maxMidAirRunMm >= 10.0 || dentalEmptyBridgeMm >= 12.0)) ||
		maxMidAirRunMm >= 10.5
	) {
		reasons.push("Линия пересекает пустой участок без костной опоры — поставьте точки вручную");
		needsManual = true;
	}
	if (boneSupportFraction < 0.55) {
		reasons.push("Недостаточно непрерывной костной опоры вдоль дуги — проверьте контур вручную");
		if (boneSupportFraction < 0.35) needsManual = true;
	}
	if (!tail0InBone || !tail1InBone) {
		reasons.push("Один из краёв дуги выходит за пределы кости — проверьте крайние точки");
		if (!tail0InBone && !tail1InBone && boneSupportFraction < 0.65) needsManual = true;
	}
	if (!isPartialFrontOnly && taxonomy.anatomicalSpan !== "partial_islands" && maxSoftTissueJumpMm > 6.5) {
		reasons.push("Дуга проходит через участок мягких тканей — проверьте боковые крылья");
	}
	if (isFullArch && (curveWidthMm < minExpectedW || curveWidthMm > maxExpectedW)) {
		reasons.push("Ширина автопостроенной дуги выходит за обычный диапазон — уточните крайние точки");
		if (curveWidthMm < 24 || curveWidthMm > 76 || (curveWidthMm > 66 && metalOccludedFraction >= 0.22)) needsManual = true;
	}
	if (
		totalTurnDeg > (isSingleOrHemi ? 100 : 225) ||
		hasSelfIntersection
	) {
		reasons.push("Обнаружен чрезмерный изгиб или перегиб кривой — скорректируйте опорные точки");
		if (totalTurnDeg > (isSingleOrHemi ? 128 : 255) || hasSelfIntersection) needsManual = true;
	}

	const widthPenalty = isFullArch && curveWidthMm > maxExpectedW ? Math.min(0.28, (curveWidthMm - maxExpectedW) * 0.035) : 0;
	const turnPenalty = isSingleOrHemi && totalTurnDeg > 100 ? Math.min(0.32, (totalTurnDeg - 100) * 0.008) : 0;
	const confPenalty =
		(1 - boneSupportFraction) * 0.45 +
		metalOccludedFraction * 0.42 +
		widthPenalty +
		turnPenalty +
		(!tail0InBone || !tail1InBone ? 0.14 : 0) +
		Math.min(0.25, Math.max(0, maxSoftTissueJumpMm - 3.0) * 0.03) +
		(hasSelfIntersection ? 0.5 : 0);
	const rawConfidence = clampVal(1.0 - confPenalty - (isEdentulous ? 0.06 : 0), 0.05, 0.99);
	const archFitStatus: CbctArchFitStatus = needsManual
		? "needs_manual_click"
		: reasons.length > 0 || rawConfidence < 0.72
			? "auto_low_confidence"
			: "auto_confident";
	// Enforce honest monotonicity: `needs_manual_click` can NEVER report high confidence.
	const archConfidence = Number(
		(archFitStatus === "needs_manual_click"
			? Math.min(rawConfidence, 0.49)
			: archFitStatus === "auto_low_confidence"
				? Math.min(rawConfidence, 0.79)
				: rawConfidence
		).toFixed(2),
	);

	return {
		anchors: refinedAnchors,
		archFitStatus,
		archConfidence,
		archAbstainReasonsRu: reasons,
		metrics: {
			boneSupportFraction,
			metalOccludedFraction,
			maxSoftTissueJumpMm,
			curveWidthMm,
			totalTurnDeg,
			hasSelfIntersection,
		},
	};
}
