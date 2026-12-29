/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CBCT PANORAMIC (OPG) <-> 3D WORLD COORDINATE PROJECTION & ANALYTICS GUARD
 * ═══════════════════════════════════════════════════════════════════════════
 * Pure deterministic, closed-form forward & inverse mapping shared by API and Web:
 *   world3DToPanoNorm  <->  panoNormToWorld3D
 *
 * Matches `cbctPanoramicCpuEngine.ts` conventions 1:1:
 * - Uniform normalized arc parameter uNorm in [0..1000] along spline arc length sMm
 * - Normalized vertical parameter vNorm in [0..1000] top-to-bottom over [centerZMm + H/2 .. centerZMm - H/2]
 * - Outward buccal unit normal convention (`+normalOffsetMm` = buccal/labial, `-normalOffsetMm` = lingual/palatal)
 * - Tilted occlusal plane compensation `zOffMm = clamp(slopeX * (x - pivotX) + slopeY * (y - pivotY), -18, 18)`
 * - Optional HU ridge-peak snap along the outward normal (±8 mm) for single-view OPG findings
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { enforceContinuousNormalSign } from "./universalOpgV11Core.js";

export interface ArchSplinePoint2D {
	readonly x: number;
	readonly y: number;
}

export interface ArchOutwardOrientation {
	readonly refX: number;
	readonly refY: number;
	readonly antX: number;
	readonly antY: number;
}

export interface PanoArchSampleNode {
	readonly x: number;
	readonly y: number;
	readonly tangentX: number;
	readonly tangentY: number;
	readonly buccalNx: number;
	readonly buccalNy: number;
	readonly distanceAlongArchMm: number;
	readonly curvature: number;
}

export interface PanoArchSampleField {
	readonly nodes: readonly PanoArchSampleNode[];
	readonly totalArcLengthMm: number;
	readonly orientation: ArchOutwardOrientation;
	readonly arcCentroid: ArchSplinePoint2D;
}

export interface PanoOcclusalTiltSpec {
	readonly centerZMm: number;
	readonly slopeXMmPerMm: number;
	readonly slopeYMmPerMm: number;
	readonly isCorrected: boolean;
}

export interface PanoArchGeometry {
	readonly splinePointsMm: readonly ArchSplinePoint2D[];
	readonly totalArcLengthMm: number;
	readonly centerZMm: number;
	readonly heightMm: number;
	readonly widthPx?: number | undefined;
	readonly heightPx?: number | undefined;
	readonly occlusalPlaneTilt?: PanoOcclusalTiltSpec | undefined;
	readonly tiltPivotMm?: ArchSplinePoint2D | undefined;
}

export interface WorldPoint3DMm {
	readonly xMm: number;
	readonly yMm: number;
	readonly zMm: number;
}

export type PanoSnapConfidence = "exact_3d" | "hu_snapped" | "ray_only";

export type HuSamplerAtWorldMm = (pointMm: WorldPoint3DMm) => number;

export interface World3DToPanoNormResult {
	readonly uNorm: number;
	readonly vNorm: number;
	readonly arcLengthMm: number;
	readonly normalOffsetMm: number;
	readonly zOffsetMm: number;
	readonly basePointMm: ArchSplinePoint2D;
	readonly buccalNormal: ArchSplinePoint2D;
}

export interface PanoNormToWorld3DParams {
	readonly uNorm: number;
	readonly vNorm: number;
	readonly arch: PanoArchGeometry;
	readonly normalOffsetMm?: number | undefined;
	readonly viewId?: string | undefined;
	readonly hasPairedDepth?: boolean | undefined;
	readonly sampleHuAtWorldMm?: HuSamplerAtWorldMm | undefined;
	readonly boneFloorHu?: number | undefined;
	readonly metalCapHu?: number | undefined;
	readonly huSearchRadiusMm?: number | undefined;
	readonly huSearchStepMm?: number | undefined;
}

export interface PanoNormToWorld3DResult {
	readonly worldPointMm: WorldPoint3DMm;
	readonly arcLengthMm: number;
	readonly normalOffsetMm: number;
	readonly zOffsetMm: number;
	readonly snapConfidence: PanoSnapConfidence;
	readonly peakHu: number | null;
	readonly basePointMm: ArchSplinePoint2D;
	readonly buccalNormal: ArchSplinePoint2D;
}

const EXACT_3D_VIEW_IDS = new Set([
	"V3_AXIAL_ZSTACK",
	"V3_CORONAL_STACK",
	"V3_CROSS_SECTIONS",
	"V3_ARCH_MAP",
]);

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Determines the anterior/outward reference point and direction for a dental arch polyline
 * so unit normals consistently point buccally/labially regardless of clockwise/CCW winding.
 */
export function orientArchOutwardNormal(
	spline: readonly ArchSplinePoint2D[],
): ArchOutwardOrientation {
	const p0 = spline[0] ?? { x: 0, y: 0 };
	const pLast = spline[spline.length - 1] ?? p0;
	const midEndX = 0.5 * (p0.x + pLast.x);
	const midEndY = 0.5 * (p0.y + pLast.y);
	const chordX = pLast.x - p0.x;
	const chordY = pLast.y - p0.y;
	const chordLen = Math.hypot(chordX, chordY) || 1;
	const nAx = -chordY / chordLen;
	const nAy = chordX / chordLen;
	let maxPos = 0;
	let maxNeg = 0;
	for (const pt of spline) {
		const proj = (pt.x - midEndX) * nAx + (pt.y - midEndY) * nAy;
		if (proj > maxPos) maxPos = proj;
		if (-proj > maxNeg) maxNeg = -proj;
	}
	const sagitta = Math.max(maxPos, maxNeg);
	const antSign = maxPos >= maxNeg ? 1 : -1;
	const antX = nAx * antSign;
	const antY = nAy * antSign;
	return {
		refX: sagitta >= 6.0 ? midEndX + antX * 2.0 : midEndX - antX * 15.0,
		refY: sagitta >= 6.0 ? midEndY + antY * 2.0 : midEndY - antY * 15.0,
		antX,
		antY,
	};
}

function orientUnitNormalOutward(
	rawNx: number,
	rawNy: number,
	px: number,
	py: number,
	orientation: ArchOutwardOrientation,
): { nx: number; ny: number } {
	const len = Math.hypot(rawNx, rawNy) || 1;
	const nx = rawNx / len;
	const ny = rawNy / len;
	const dotRef = nx * (px - orientation.refX) + ny * (py - orientation.refY);
	const flip =
		Math.abs(dotRef) > 1e-3
			? dotRef < 0
			: nx * orientation.antX + ny * orientation.antY < 0;
	return flip ? { nx: -nx, ny: -ny } : { nx, ny };
}

/**
 * Builds an outward-oriented Frenet sample field and uniform arc-length centroid
 * matching the panoramic reconstruction column sampling.
 */
export function buildPanoArchSampleField(
	spline: readonly ArchSplinePoint2D[],
): PanoArchSampleField {
	const valid: ArchSplinePoint2D[] = [];
	for (const pt of spline) {
		if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
			valid.push(pt);
		}
	}
	const orientation = orientArchOutwardNormal(valid);
	if (valid.length === 0) {
		return {
			nodes: [],
			totalArcLengthMm: 0,
			orientation,
			arcCentroid: { x: 0, y: 0 },
		};
	}

	const rawNodes: Array<{
		x: number;
		y: number;
		tangentX: number;
		tangentY: number;
		buccalNx: number;
		buccalNy: number;
		distanceAlongArchMm: number;
	}> = [];
	let acc = 0;
	let lastTx = 1;
	let lastTy = 0;

	for (let i = 0; i < valid.length; i++) {
		const cur = valid[i];
		if (!cur) continue;
		const prev = i > 0 ? valid[i - 1] : undefined;
		const next = i < valid.length - 1 ? valid[i + 1] : undefined;
		if (prev) {
			const step = Math.hypot(cur.x - prev.x, cur.y - prev.y);
			if (Number.isFinite(step)) acc += step;
		}
		let tx = 0;
		let ty = 0;
		if (prev && next) {
			tx = next.x - prev.x;
			ty = next.y - prev.y;
		} else if (next) {
			tx = next.x - cur.x;
			ty = next.y - cur.y;
		} else if (prev) {
			tx = cur.x - prev.x;
			ty = cur.y - prev.y;
		}
		let len = Math.hypot(tx, ty);
		if (!Number.isFinite(len) || len < 1e-6) {
			if (next) {
				const fx = next.x - cur.x;
				const fy = next.y - cur.y;
				const fl = Math.hypot(fx, fy);
				if (fl >= 1e-6) {
					tx = fx;
					ty = fy;
					len = fl;
				}
			}
			if (len < 1e-6 && prev) {
				const bx = cur.x - prev.x;
				const by = cur.y - prev.y;
				const bl = Math.hypot(bx, by);
				if (bl >= 1e-6) {
					tx = bx;
					ty = by;
					len = bl;
				}
			}
			if (len < 1e-6) {
				tx = lastTx;
				ty = lastTy;
				len = 1;
			}
		}
		const utx = tx / len;
		const uty = ty / len;
		lastTx = utx;
		lastTy = uty;
		const prevNode = rawNodes[rawNodes.length - 1];
		let outN: { readonly nx: number; readonly ny: number };
		if (!prevNode) {
			outN = orientUnitNormalOutward(-uty, utx, cur.x, cur.y, orientation);
		} else {
			outN = enforceContinuousNormalSign(-uty, utx, prevNode.buccalNx, prevNode.buccalNy);
		}
		rawNodes.push({
			x: cur.x,
			y: cur.y,
			tangentX: utx,
			tangentY: uty,
			buccalNx: outN.nx,
			buccalNy: outN.ny,
			distanceAlongArchMm: acc,
		});
	}

	const nCount = rawNodes.length;
	const nodes: PanoArchSampleNode[] = [];
	for (let i = 0; i < nCount; i++) {
		const cur = rawNodes[i];
		if (!cur) continue;
		let kappa = 0;
		if (nCount >= 2) {
			const a = rawNodes[Math.max(0, i - 1)] ?? cur;
			const b = rawNodes[Math.min(nCount - 1, i + 1)] ?? cur;
			const ds = Math.max(1e-4, b.distanceAlongArchMm - a.distanceAlongArchMm);
			const dTx = (b.tangentX - a.tangentX) / ds;
			const dTy = (b.tangentY - a.tangentY) / ds;
			const signedK = dTx * cur.buccalNx + dTy * cur.buccalNy;
			kappa = Number.isFinite(signedK) ? signedK : 0;
		}
		nodes.push({ ...cur, curvature: kappa });
	}

	// Uniform arc-length centroid (matches `cbctPanoramicCpuEngine` column pivot closely)
	let centroidX = 0;
	let centroidY = 0;
	if (acc > 1e-6 && nodes.length >= 2) {
		let sumX = 0;
		let sumY = 0;
		let lenSum = 0;
		for (let i = 1; i < nodes.length; i++) {
			const a = nodes[i - 1];
			const b = nodes[i];
			if (!a || !b) continue;
			const seg = b.distanceAlongArchMm - a.distanceAlongArchMm;
			if (seg <= 0) continue;
			sumX += 0.5 * (a.x + b.x) * seg;
			sumY += 0.5 * (a.y + b.y) * seg;
			lenSum += seg;
		}
		if (lenSum > 1e-6) {
			centroidX = sumX / lenSum;
			centroidY = sumY / lenSum;
		}
	} else {
		const first = nodes[0];
		if (first) {
			centroidX = first.x;
			centroidY = first.y;
		}
	}

	return {
		nodes,
		totalArcLengthMm: acc,
		orientation,
		arcCentroid: { x: centroidX, y: centroidY },
	};
}

/** Interpolates arch point, unit tangent, outward buccal normal, and signed curvature at arc length `sMm`. */
export function sampleArchFrameAtArcLength(
	field: PanoArchSampleField,
	sMm: number,
): {
	readonly x: number;
	readonly y: number;
	readonly tangentX: number;
	readonly tangentY: number;
	readonly buccalNx: number;
	readonly buccalNy: number;
	readonly curvature: number;
	readonly sMm: number;
} {
	const first = field.nodes[0];
	if (!first) {
		return {
			x: 0,
			y: 0,
			tangentX: 1,
			tangentY: 0,
			buccalNx: 0,
			buccalNy: 1,
			curvature: 0,
			sMm: 0,
		};
	}
	const last = field.nodes[field.nodes.length - 1] ?? first;
	const clampedS = clamp(sMm, 0, Math.max(0, field.totalArcLengthMm));
	if (field.nodes.length === 1 || field.totalArcLengthMm <= 1e-6) {
		return {
			x: first.x,
			y: first.y,
			tangentX: first.tangentX,
			tangentY: first.tangentY,
			buccalNx: first.buccalNx,
			buccalNy: first.buccalNy,
			curvature: first.curvature,
			sMm: 0,
		};
	}

	let lo = 0;
	let hi = field.nodes.length - 2;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		const midNode = field.nodes[mid];
		if (midNode && midNode.distanceAlongArchMm <= clampedS) {
			lo = mid;
		} else {
			hi = mid - 1;
		}
	}
	const n0 = field.nodes[lo] ?? first;
	const n1 = field.nodes[lo + 1] ?? last;
	const segLen = n1.distanceAlongArchMm - n0.distanceAlongArchMm;
	const frac = segLen > 1e-6 ? clamp((clampedS - n0.distanceAlongArchMm) / segLen, 0, 1) : 0;
	const rawTx = n0.tangentX + (n1.tangentX - n0.tangentX) * frac;
	const rawTy = n0.tangentY + (n1.tangentY - n0.tangentY) * frac;
	const tLen = Math.hypot(rawTx, rawTy) || 1;
	const rawNx = n0.buccalNx + (n1.buccalNx - n0.buccalNx) * frac;
	const rawNy = n0.buccalNy + (n1.buccalNy - n0.buccalNy) * frac;
	const nLen = Math.hypot(rawNx, rawNy) || 1;

	return {
		x: n0.x + (n1.x - n0.x) * frac,
		y: n0.y + (n1.y - n0.y) * frac,
		tangentX: rawTx / tLen,
		tangentY: rawTy / tLen,
		buccalNx: rawNx / nLen,
		buccalNy: rawNy / nLen,
		curvature: n0.curvature + (n1.curvature - n0.curvature) * frac,
		sMm: clampedS,
	};
}

/** Computes occlusal plane tilt Z offset (mm), clamped identically to `cbctPanoramicCpuEngine.ts`. */
export function computeOcclusalTiltZOffsetMm(
	x: number,
	y: number,
	tilt: PanoOcclusalTiltSpec | undefined,
	pivot: ArchSplinePoint2D,
): number {
	if (
		!tilt ||
		!tilt.isCorrected ||
		!Number.isFinite(tilt.slopeXMmPerMm) ||
		!Number.isFinite(tilt.slopeYMmPerMm)
	) {
		return 0;
	}
	return clamp(
		tilt.slopeXMmPerMm * (x - pivot.x) + tilt.slopeYMmPerMm * (y - pivot.y),
		-18.0,
		18.0,
	);
}

/**
 * Forward projection: 3D physical patient coordinates (xMm, yMm, zMm) ->
 * normalized panoramic sheet coordinates (uNorm, vNorm in 0..1000) + signed buccal normalOffsetMm.
 */
export function world3DToPanoNorm(
	pointMm: WorldPoint3DMm,
	arch: PanoArchGeometry,
): World3DToPanoNormResult {
	const field = buildPanoArchSampleField(arch.splinePointsMm);
	const totalLen = field.totalArcLengthMm > 1e-6 ? field.totalArcLengthMm : Math.max(1e-6, arch.totalArcLengthMm);
	const heightMm = arch.heightMm > 1e-6 ? arch.heightMm : 74.0;
	const pivot = arch.tiltPivotMm ?? field.arcCentroid;

	// Initial seed from closest polyline segment
	let bestDistSq = Number.POSITIVE_INFINITY;
	let bestS = 0;
	for (let i = 0; i < field.nodes.length - 1; i++) {
		const a = field.nodes[i];
		const b = field.nodes[i + 1];
		if (!a || !b) continue;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const lenSq = dx * dx + dy * dy;
		const t = lenSq > 1e-9 ? clamp(((pointMm.xMm - a.x) * dx + (pointMm.yMm - a.y) * dy) / lenSq, 0, 1) : 0;
		const px = a.x + dx * t;
		const py = a.y + dy * t;
		const dSq = (pointMm.xMm - px) ** 2 + (pointMm.yMm - py) ** 2;
		if (dSq < bestDistSq) {
			bestDistSq = dSq;
			bestS = a.distanceAlongArchMm + t * (b.distanceAlongArchMm - a.distanceAlongArchMm);
		}
	}

	// Refine (sMm, normalOffsetMm) against the smoothly interpolated outward normal field
	// so forward -> inverse round-trip stays < 0.05 mm even at ±3.5 mm normal offsets on curved incisors.
	let s = bestS;
	let frame = sampleArchFrameAtArcLength(field, s);
	let normalOffsetMm =
		(pointMm.xMm - frame.x) * frame.buccalNx + (pointMm.yMm - frame.y) * frame.buccalNy;
	for (let iter = 0; iter < 5; iter++) {
		const rx = pointMm.xMm - (frame.x + frame.buccalNx * normalOffsetMm);
		const ry = pointMm.yMm - (frame.y + frame.buccalNy * normalOffsetMm);
		const errT = rx * frame.tangentX + ry * frame.tangentY;
		if (Math.abs(errT) < 1e-4) break;
		const denom = 1 - normalOffsetMm * frame.curvature;
		const stepScale = denom > 0.25 ? 1 / denom : 1;
		const nextS = clamp(s + errT * stepScale, 0, totalLen);
		if (Math.abs(nextS - s) < 1e-5) break;
		s = nextS;
		frame = sampleArchFrameAtArcLength(field, s);
		normalOffsetMm =
			(pointMm.xMm - frame.x) * frame.buccalNx + (pointMm.yMm - frame.y) * frame.buccalNy;
	}

	const zOffsetMm = computeOcclusalTiltZOffsetMm(frame.x, frame.y, arch.occlusalPlaneTilt, pivot);
	const zTopMm = arch.centerZMm + heightMm * 0.5;
	const uNorm = clamp((s / totalLen) * 1000, 0, 1000);
	const vNorm = clamp(((zTopMm - (pointMm.zMm - zOffsetMm)) / heightMm) * 1000, 0, 1000);

	return {
		uNorm: Number(uNorm.toFixed(3)),
		vNorm: Number(vNorm.toFixed(3)),
		arcLengthMm: Number(s.toFixed(3)),
		normalOffsetMm: Number(normalOffsetMm.toFixed(3)),
		zOffsetMm: Number(zOffsetMm.toFixed(3)),
		basePointMm: { x: Number(frame.x.toFixed(3)), y: Number(frame.y.toFixed(3)) },
		buccalNormal: { x: Number(frame.buccalNx.toFixed(5)), y: Number(frame.buccalNy.toFixed(5)) },
	};
}

/**
 * Inverse projection: normalized panoramic coordinates (uNorm, vNorm in 0..1000) ->
 * 3D physical patient coordinates (xMm, yMm, zMm) with tilt compensation, outward normal offset,
 * and optional HU ridge-peak snapping (±8 mm) along the outward normal.
 */
export function panoNormToWorld3D(params: PanoNormToWorld3DParams): PanoNormToWorld3DResult {
	const { arch } = params;
	const field = buildPanoArchSampleField(arch.splinePointsMm);
	const totalLen = field.totalArcLengthMm > 1e-6 ? field.totalArcLengthMm : Math.max(1e-6, arch.totalArcLengthMm);
	const heightMm = arch.heightMm > 1e-6 ? arch.heightMm : 74.0;
	const pivot = arch.tiltPivotMm ?? field.arcCentroid;

	const s = (clamp(params.uNorm, 0, 1000) / 1000) * totalLen;
	const frame = sampleArchFrameAtArcLength(field, s);
	const zOffsetMm = computeOcclusalTiltZOffsetMm(frame.x, frame.y, arch.occlusalPlaneTilt, pivot);
	const zTopMm = arch.centerZMm + heightMm * 0.5;
	const zMm = zTopMm - (clamp(params.vNorm, 0, 1000) / 1000) * heightMm + zOffsetMm;

	const baseOffset =
		params.normalOffsetMm !== undefined && Number.isFinite(params.normalOffsetMm)
			? clamp(params.normalOffsetMm, -25, 25)
			: 0;
	const isExactView =
		Boolean(params.hasPairedDepth) ||
		(params.viewId !== undefined &&
			EXACT_3D_VIEW_IDS.has(params.viewId) &&
			params.normalOffsetMm !== undefined);

	let effectiveOffset = baseOffset;
	let snapConfidence: PanoSnapConfidence = isExactView ? "exact_3d" : "ray_only";
	let peakHu: number | null = null;

	if (!isExactView && params.sampleHuAtWorldMm) {
		const boneFloorHu = params.boneFloorHu ?? 320;
		const metalCapHu = params.metalCapHu ?? 3200;
		const radius = clamp(params.huSearchRadiusMm ?? 8.0, 0.5, 20.0);
		const step = clamp(params.huSearchStepMm ?? 0.5, 0.1, 2.0);
		const sampler = params.sampleHuAtWorldMm;

		let bestHu = Number.NEGATIVE_INFINITY;
		let bestOffset = baseOffset;
		let bestDist = Number.POSITIVE_INFINITY;

		for (let delta = -radius; delta <= radius + 1e-6; delta += step) {
			const candOffset = clamp(baseOffset + delta, -25, 25);
			const rawHu = sampler({
				xMm: frame.x + frame.buccalNx * candOffset,
				yMm: frame.y + frame.buccalNy * candOffset,
				zMm,
			});
			const hu = Number.isFinite(rawHu) ? Math.min(rawHu, metalCapHu) : -1000;
			const dist = Math.abs(delta);
			if (hu > bestHu + 1e-3 || (Math.abs(hu - bestHu) <= 1e-3 && dist < bestDist)) {
				bestHu = hu;
				bestOffset = candOffset;
				bestDist = dist;
			}
		}

		peakHu = Number.isFinite(bestHu) ? Number(bestHu.toFixed(1)) : null;
		if (bestHu >= boneFloorHu) {
			effectiveOffset = bestOffset;
			snapConfidence = "hu_snapped";
		} else {
			effectiveOffset = baseOffset;
			snapConfidence = "ray_only";
		}
	}

	return {
		worldPointMm: {
			xMm: Number((frame.x + frame.buccalNx * effectiveOffset).toFixed(3)),
			yMm: Number((frame.y + frame.buccalNy * effectiveOffset).toFixed(3)),
			zMm: Number(zMm.toFixed(3)),
		},
		arcLengthMm: Number(s.toFixed(3)),
		normalOffsetMm: Number(effectiveOffset.toFixed(3)),
		zOffsetMm: Number(zOffsetMm.toFixed(3)),
		snapConfidence,
		peakHu,
		basePointMm: { x: Number(frame.x.toFixed(3)), y: Number(frame.y.toFixed(3)) },
		buccalNormal: { x: Number(frame.buccalNx.toFixed(5)), y: Number(frame.buccalNy.toFixed(5)) },
	};
}

/**
 * Estimates bucco-lingual `normalOffsetMm` from paired shifted panoramic observations
 * (e.g. `V2_ANT_PLUS` at +3.5 mm and `V3_POST_MINUS` at -3.5 mm) for the same tooth.
 */
export function triangulateNormalOffsetFromPairedViews(
	observations: ReadonlyArray<{
		readonly offsetMm: number;
		readonly confidence: number;
	}>,
	minConfidence = 0.5,
): { readonly normalOffsetMm: number; readonly snapConfidence: "exact_3d" } | null {
	const buccal = observations.filter(
		(o) => Number.isFinite(o.offsetMm) && o.offsetMm > 0.5 && o.confidence >= minConfidence,
	);
	const lingual = observations.filter(
		(o) => Number.isFinite(o.offsetMm) && o.offsetMm < -0.5 && o.confidence >= minConfidence,
	);
	if (buccal.length === 0 || lingual.length === 0) return null;

	const usable = [...buccal, ...lingual];
	let wSum = 0;
	let offSum = 0;
	for (const o of usable) {
		wSum += o.confidence;
		offSum += o.offsetMm * o.confidence;
	}
	if (wSum <= 1e-6) return null;
	return {
		normalOffsetMm: Number(clamp(offSum / wSum, -25, 25).toFixed(3)),
		snapConfidence: "exact_3d",
	};
}
