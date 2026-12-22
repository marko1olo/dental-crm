/**
 * DENTE CRM — CBCT Dental Arch Spline Math (Centripetal Catmull-Rom + Masked Gaussian + Front Fade)
 *
 * Algorithms ported from Oraxis CT 0.4.9 (`core/arch.pyd`: `_smooth`, `_front_fade`, `_spline`):
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * License SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
 *
 * Reuses `catmullRomSegment`, `lerp`, and `reflect` from `panoramicArchCatmullRom.ts` (Mandate 8bs).
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { DentalArchAnchor } from "./cbctArchSplineTypes";
import { catmullRomSegment, lerp, reflect } from "../../dicom/panoramicArchModules/panoramicArchCatmullRom";

const DUPLICATE_POINT_EPS_MM = 1e-6;
const MIN_KNOT_DELTA = 1e-9;
const MIN_MASK_DENOMINATOR = 0.001;

/**
 * Masked 1D Gaussian filter (`mode="nearest"`) ported from Oraxis `arch._smooth`.
 * Divides `gaussian(values * mask)` by `gaussian(mask)` so missing distal/edge rays
 * (e.g., 7-8 molars or ramus) are NEVER pulled toward zero or the arch center.
 * Returns `NaN` where valid mask weight is `<= 0.001`.
 */
export function smoothMasked1D(
	values: readonly number[],
	mask: readonly boolean[],
	sigma = 1.0,
): number[] {
	const n = values.length;
	if (n === 0) return [];

	const isValidAt = (idx: number): boolean => {
		const v = values[idx];
		return Boolean(mask[idx]) && typeof v === "number" && Number.isFinite(v);
	};

	if (!Number.isFinite(sigma) || sigma <= 0) {
		return values.map((v, i) => (isValidAt(i) ? v : Number.NaN));
	}

	const radius = Math.max(1, Math.ceil(sigma * 3));
	const invTwoSigmaSq = 1 / (2 * sigma * sigma);
	const kernel: number[] = [];
	for (let k = -radius; k <= radius; k++) {
		kernel.push(Math.exp(-(k * k) * invTwoSigmaSq));
	}

	const out = new Array<number>(n);
	for (let i = 0; i < n; i++) {
		let num = 0;
		let den = 0;
		for (let k = -radius; k <= radius; k++) {
			const idx = Math.max(0, Math.min(n - 1, i + k));
			if (!isValidAt(idx)) continue;
			const w = kernel[k + radius] ?? 0;
			const v = values[idx] ?? 0;
			num += w * v;
			den += w;
		}
		out[i] = den > MIN_MASK_DENOMINATOR ? num / Math.max(den, MIN_KNOT_DELTA) : Number.NaN;
	}
	return out;
}

/**
 * Raised-cosine front-arch attenuation window ported from Oraxis `arch._front_fade`.
 * Returns `1.0` inside `innerMm` (default 10 mm incisor zone), smoothly decays with
 * cosine transition across `[innerMm, outerMm]`, and returns `0.0` past `outerMm` (default 30 mm molars).
 */
export function applyFrontArchFade(
	distanceFromMidlineMm: number,
	innerMm = 10,
	outerMm = 30,
): number {
	if (!Number.isFinite(distanceFromMidlineMm)) return 0;
	const d = Math.abs(distanceFromMidlineMm);
	if (!Number.isFinite(innerMm) || !Number.isFinite(outerMm) || outerMm <= innerMm) {
		return d <= innerMm ? 1 : 0;
	}
	if (d <= innerMm) return 1;
	if (d >= outerMm) return 0;
	return 0.5 * (1 + Math.cos((Math.PI * (d - innerMm)) / (outerMm - innerMm)));
}

function evalBarryGoldmanSegment(
	p0: Point2D,
	p1: Point2D,
	p2: Point2D,
	p3: Point2D,
	t: number,
	alpha: number,
): Point2D {
	if (alpha === 0.5) {
		const pt = catmullRomSegment(p0, p1, p2, p3, t);
		return Number.isFinite(pt.x) && Number.isFinite(pt.y) ? pt : lerp(p1, p2, t);
	}
	const knot = (a: Point2D, b: Point2D, prev: number): number =>
		prev + Math.hypot(b.x - a.x, b.y - a.y) ** alpha;

	const t0 = 0;
	const t1 = knot(p0, p1, t0);
	const t2 = knot(p1, p2, t1);
	const t3 = knot(p2, p3, t2);
	const d10 = t1 - t0;
	const d21 = t2 - t1;
	const d32 = t3 - t2;
	const d20 = t2 - t0;
	const d31 = t3 - t1;

	if (d10 < MIN_KNOT_DELTA || d21 < MIN_KNOT_DELTA || d32 < MIN_KNOT_DELTA || d20 < MIN_KNOT_DELTA || d31 < MIN_KNOT_DELTA) {
		return lerp(p1, p2, t);
	}

	const tt = t1 + d21 * t;
	const a1 = lerp(p0, p1, (tt - t0) / d10);
	const a2 = lerp(p1, p2, (tt - t1) / d21);
	const a3 = lerp(p2, p3, (tt - t2) / d32);
	const b1 = lerp(a1, a2, (tt - t0) / d20);
	const b2 = lerp(a2, a3, (tt - t1) / d31);
	const res = lerp(b1, b2, (tt - t1) / d21);
	return Number.isFinite(res.x) && Number.isFinite(res.y) ? res : lerp(p1, p2, t);
}

/**
 * Evaluates a centripetal Catmull-Rom spline (`alpha = 0.5`, ported from Oraxis `arch._spline`).
 * Eliminates cusps and self-intersecting loops on narrow V-shaped arches and uneven control spacing.
 * Safely deduplicates coinciding points (`dist < 1e-6`) and guards against `dt === 0` / `NaN` / `Infinity`.
 */
export function sampleCentripetalCatmullRomArch(
	controlPoints: readonly Point2D[],
	samplesPerSegment = 8,
	alpha = 0.5,
): Point2D[] {
	const deduped: Point2D[] = [];
	for (const p of controlPoints) {
		if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
		const prev = deduped[deduped.length - 1];
		if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < DUPLICATE_POINT_EPS_MM) continue;
		deduped.push({ x: p.x, y: p.y });
	}
	if (deduped.length === 0) return [];
	if (deduped.length === 1) {
		const only = deduped[0];
		return only ? [{ x: Number(only.x.toFixed(2)), y: Number(only.y.toFixed(2)) }] : [];
	}

	const numSamples = Math.max(1, Math.round(Number.isFinite(samplesPerSegment) ? samplesPerSegment : 8));
	const safeAlpha = Number.isFinite(alpha) && alpha > 0 && alpha <= 1 ? alpha : 0.5;
	const firstPt = deduped[0];
	const secondPt = deduped[1];
	const lastPt = deduped[deduped.length - 1];
	const prevLastPt = deduped[deduped.length - 2];
	if (!firstPt || !secondPt || !lastPt || !prevLastPt) return [];

	if (deduped.length === 2) {
		const linear: Point2D[] = [];
		for (let s = 0; s <= numSamples; s++) {
			const pt = lerp(firstPt, lastPt, s / numSamples);
			linear.push({ x: Number(pt.x.toFixed(3)), y: Number(pt.y.toFixed(3)) });
		}
		return linear;
	}

	const startGhost = reflect(firstPt, secondPt);
	const endGhost = reflect(lastPt, prevLastPt);
	const curve: Point2D[] = [];

	for (let i = 0; i < deduped.length - 1; i++) {
		const p0 = i > 0 ? (deduped[i - 1] ?? startGhost) : startGhost;
		const p1 = deduped[i];
		const p2 = deduped[i + 1];
		const p3 = i < deduped.length - 2 ? (deduped[i + 2] ?? endGhost) : endGhost;
		if (!p1 || !p2) continue;

		for (let s = 0; s < numSamples; s++) {
			const pt = evalBarryGoldmanSegment(p0, p1, p2, p3, s / numSamples, safeAlpha);
			if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
				curve.push({ x: Number(pt.x.toFixed(3)), y: Number(pt.y.toFixed(3)) });
			}
		}
	}

	curve.push({ x: Number(lastPt.x.toFixed(3)), y: Number(lastPt.y.toFixed(3)) });
	return curve;
}

/** Fits smooth centripetal Catmull-Rom spline curve through dental arch anchor points. */
export function fitSmoothDentalArchSpline(
	anchors: readonly DentalArchAnchor[],
	samplesPerSegment = 8,
	extendRetromolarMm = 0,
	extraControlPoints?: { readonly rightExt?: readonly Point2D[]; readonly leftExt?: readonly Point2D[] },
): Point2D[] {
	if (!anchors || anchors.length === 0) return [];

	const validAnchors = anchors.filter(
		(a) => a && a.positionMm && Number.isFinite(a.positionMm.x) && Number.isFinite(a.positionMm.y),
	);
	if (validAnchors.length === 0) return [];
	if (validAnchors.length === 1) {
		const onlyAnchor = validAnchors[0];
		return onlyAnchor ? [{ ...onlyAnchor.positionMm }] : [];
	}

	let pts = validAnchors.map((a) => ({ ...a.positionMm }));

	if (extraControlPoints?.rightExt?.length || extraControlPoints?.leftExt?.length) {
		pts = [...(extraControlPoints.rightExt ?? []), ...pts, ...(extraControlPoints.leftExt ?? [])];
	} else if (extendRetromolarMm > 0 && pts.length >= 4) {
		const p0 = pts[0];
		const p1 = pts[1];
		const pLast = pts[pts.length - 1];
		const pPrev = pts[pts.length - 2];
		if (p0 && p1 && pLast && pPrev) {
			const dirR = { x: p0.x - p1.x, y: p0.y - p1.y };
			const lenR = Math.hypot(dirR.x, dirR.y) || 1;
			const extR1 = { x: p0.x + (dirR.x / lenR) * extendRetromolarMm * 0.5, y: p0.y + (dirR.y / lenR) * extendRetromolarMm * 0.5 };
			const extR2 = { x: p0.x + (dirR.x / lenR) * extendRetromolarMm, y: p0.y + (dirR.y / lenR) * extendRetromolarMm };

			const dirL = { x: pLast.x - pPrev.x, y: pLast.y - pPrev.y };
			const lenL = Math.hypot(dirL.x, dirL.y) || 1;
			const extL1 = { x: pLast.x + (dirL.x / lenL) * extendRetromolarMm * 0.5, y: pLast.y + (dirL.y / lenL) * extendRetromolarMm * 0.5 };
			const extL2 = { x: pLast.x + (dirL.x / lenL) * extendRetromolarMm, y: pLast.y + (dirL.y / lenL) * extendRetromolarMm };

			pts = [extR2, extR1, ...pts, extL1, extL2];
		}
	}

	return sampleCentripetalCatmullRomArch(pts, samplesPerSegment, 0.5);
}

/** Calculates total arc length in physical millimeters. */
export function calculateArchLengthMm(spline: readonly Point2D[]): number {
	if (!spline || spline.length < 2) return 0;
	let total = 0;
	for (let i = 0; i < spline.length - 1; i++) {
		const p1 = spline[i];
		const p2 = spline[i + 1];
		if (!p1 || !p2) continue;
		const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
		if (Number.isFinite(dist)) {
			total += dist;
		}
	}
	return Number(total.toFixed(2));
}
