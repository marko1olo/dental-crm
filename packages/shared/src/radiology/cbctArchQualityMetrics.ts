/**
 * Pure analytical quality metrics & honesty audit for CBCT Auto-Arch and OPG reformation.
 * Zero DOM, zero WebGL, zero scanner/patient hardcoding, RAM-safe for 4 GB hosts
 * (operates strictly on 2D MIP slabs, sampled profiles, and 2D OPG RGBA/grayscale buffers).
 */

import type { CbctArchFitStatus, CbctArchStrategy } from "./cbctFovTaxonomy.js";
import type { CbctHuCalibrationResult } from "./cbctAutoArchV2Contracts.js";

export type ArchMetricGrade = "pass" | "warn" | "fail";

export interface ArchQualityPoint2D {
	readonly x: number;
	readonly y: number;
}

export interface ArchQualityMipSlab {
	readonly data: Float32Array;
	readonly width: number;
	readonly height: number;
	readonly originMm: ArchQualityPoint2D;
	readonly spacingMm: ArchQualityPoint2D;
	readonly rawMetalMask2D?: Uint8Array | undefined;
}

export interface ArchQualityToothMarker {
	readonly x: number;
	readonly y: number;
	readonly arcLengthMm?: number | undefined;
	readonly hu?: number | undefined;
	readonly fdi?: string | undefined;
}

export interface ArchQualityGapSegment {
	readonly startArcMm: number;
	readonly endArcMm: number;
	readonly polylineMm?: readonly ArchQualityPoint2D[] | undefined;
}

export interface ArchQualityOpgFrame {
	readonly widthPx: number;
	readonly heightPx: number;
	/** Grayscale luminance in RGBA (4 bytes/px) or single-channel (1 byte/px). */
	readonly pixelData: Uint8ClampedArray | Uint8Array | Float32Array;
	readonly channels: 1 | 4;
	readonly opgArcLengthMm: number;
	readonly startExtendMm: number;
	readonly endExtendMm: number;
}

export interface ArchQualityInput {
	readonly splinePointsMm: readonly ArchQualityPoint2D[];
	readonly totalArcLengthMm?: number | undefined;
	readonly strategy?: CbctArchStrategy | undefined;
	readonly isEdentulous?: boolean | undefined;
	readonly isPartialFrontOnly?: boolean | undefined;
	readonly archFitStatus?: CbctArchFitStatus | undefined;
	readonly archConfidence?: number | undefined;
	readonly metalOccludedFraction?: number | undefined;
	/** Primary thin crown/enamel axial MIP slab (4–6 mm). */
	readonly dentalSlab: ArchQualityMipSlab;
	/** Optional deeper root/alveolar bone slab (P75/MIP shifted toward roots). */
	readonly rootSlab?: ArchQualityMipSlab | undefined;
	readonly calibration?: Partial<CbctHuCalibrationResult> | undefined;
	readonly markers?: readonly ArchQualityToothMarker[] | undefined;
	readonly gapSegments?: readonly ArchQualityGapSegment[] | undefined;
	/** Optional external hint for anterior (vestibular/incisal) unit vector if chord is nearly flat. */
	readonly anteriorDirHint?: ArchQualityPoint2D | undefined;
	/** Rendered real OPG frame matching this curve (with optional retromolar extensions). */
	readonly opgFrame?: ArchQualityOpgFrame | undefined;
	/**
	 * Optional callback invoking the real OPG projector on a normally shifted curve.
	 * Positive `offsetMm` always points outward (buccal / anterior).
	 */
	readonly renderShiftedOpg?: ((shiftedSplineMm: readonly ArchQualityPoint2D[], offsetMm: number) => ArchQualityOpgFrame | null) | undefined;
	/** Offsets (mm) for focus sweep; defaults to [-6, -4, -2, 0, +2, +4, +6]. */
	readonly sharpnessSweepOffsetsMm?: readonly number[] | undefined;
}

export interface ArchQualityThresholds {
	readonly airCeilingHu: number;
	readonly softTissueCeilingHu: number;
	readonly boneFloorHu: number;
	readonly corticalBoneFloorHu: number;
	readonly enamelFloorHu: number;
	readonly metalThresholdHu: number;
}

export interface ArchAirCrossingSegment {
	readonly start: ArchQualityPoint2D;
	readonly end: ArchQualityPoint2D;
	readonly lengthMm: number;
	readonly isSolid: boolean;
}

export interface OpgSharpnessSample {
	readonly offsetMm: number;
	readonly tenengrad: number;
	readonly laplacianVar: number;
	readonly contrastRatio: number;
}

export interface OpgDentalSharpnessSweepResult {
	readonly samples: readonly OpgSharpnessSample[];
	readonly sharpnessAtZero: number;
	readonly optimalOffsetMm: number;
	readonly optimalTenengrad: number;
	readonly sharpnessGainRatio: number;
	readonly contrastRatioAtZero: number;
	readonly grade: ArchMetricGrade;
}

export interface ConfidenceHonestyAudit {
	readonly ok: boolean;
	readonly violations: readonly string[];
	readonly styleFlipRight: boolean;
	readonly styleFlipLeft: boolean;
	readonly gapOverDenseTeethCount: number;
	readonly phantomMarkerCount: number;
	readonly anteriorMarkerCount: number;
	readonly anteriorToothMassPresent: boolean;
}

export interface ArchQualityDiagnostics {
	readonly anteriorUnit: ArchQualityPoint2D;
	readonly unexplainedPointsMm: readonly ArchQualityPoint2D[];
	readonly airCrossingSegmentsMm: readonly ArchAirCrossingSegment[];
	readonly ramusMarkersMm: readonly ArchQualityPoint2D[];
	readonly ramusTailPointsMm: readonly ArchQualityPoint2D[];
	readonly distalMissedPointsMm: readonly ArchQualityPoint2D[];
	readonly phantomMarkersMm: readonly ArchQualityPoint2D[];
	readonly spineZoneMm: ArchQualityPoint2D | null;
	readonly spineDetected: boolean;
	readonly opgSeamColLeftPx: number | null;
	readonly opgSeamColRightPx: number | null;
	readonly opgToothColLeftPx: number | null;
	readonly opgToothColRightPx: number | null;
}

export interface ArchQualityReport {
	readonly thresholds: ArchQualityThresholds;
	readonly totalArcLengthMm: number;
	// 1. Anterior unexplained bright tooth/bone mass outside (vestibular to) curve
	readonly anteriorUnexplainedToothMassRatio: number;
	readonly anteriorUnexplainedBoneRatio: number;
	// 2. Median signed radial offset in anterior zone (negative = lingual pull)
	readonly anteriorSignedRadialErrMm: number;
	readonly anteriorRadialSampleCount: number;
	// 3. Median signed radial offset in lateral zones (left / right / worst)
	readonly lateralLeftSignedRadialErrMm: number;
	readonly lateralRightSignedRadialErrMm: number;
	readonly lateralSignedRadialErrMm: number;
	// 4. Max continuous crossing through air/tongue (< boneFloor in BOTH slabs)
	readonly midArchAirCrossingMm: number;
	readonly solidMidArchAirCrossingMm: number;
	// 5. Chord curvature ratio (sagitta / spanWidth)
	readonly anteriorChordCurvatureRatio: number;
	// 6. Posterior ramus intrusion & markers wrongly placed on ascending ramus
	readonly posteriorRamusIntrusionMm: number;
	readonly ramusMarkerCount: number;
	// 7. Distal tooth loss past arch endpoints (4..18 mm along ridge continuation)
	readonly distalToothLossMmLeft: number;
	readonly distalToothLossMmRight: number;
	// 8. Min distance to posterior cervical spine zone
	readonly spineMinDistMm: number;
	// 9. OPG distal margin beyond outermost tooth on rendered OPG (left / right)
	readonly opgDistalMarginLeftMm: number | null;
	readonly opgDistalMarginRightMm: number | null;
	// 10. OPG dental sharpness focus sweep across normal offsets [-6..+6] mm
	readonly opgDentalSharpnessSweep: OpgDentalSharpnessSweepResult | null;
	// 11. OPG vertical seam discontinuity ratio at 0 mm <-> +extendMm junction
	readonly opgSeamGradientRatio: number | null;
	readonly opgSeamGradientLeftRatio: number | null;
	readonly opgSeamGradientRightRatio: number | null;
	// 11b. OPG dynamic-range exposure check (catches film-shoulder white washout, crushed black & flat gray sheets!)
	readonly opgWhiteClippedRatio: number | null;
	readonly opgBlackClippedRatio: number | null;
	readonly opgBandMeanLum: number | null;
	readonly opgBandDynamicRangeP95P25: number | null;
	// 12. Confidence honesty & style consistency audit
	readonly confidenceHonestyAudit: ConfidenceHonestyAudit;
	readonly grades: Readonly<Record<string, ArchMetricGrade>>;
	readonly overallGrade: ArchMetricGrade;
	readonly failReasons: readonly string[];
	readonly warnReasons: readonly string[];
	readonly diagnostics: ArchQualityDiagnostics;
}

export interface ArchQualityBaselineSnapshot {
	readonly id: string;
	readonly overallGrade: ArchMetricGrade;
	readonly anteriorUnexplainedToothMassRatio: number;
	readonly anteriorSignedRadialErrMm: number;
	readonly lateralSignedRadialErrMm: number;
	readonly midArchAirCrossingMm: number;
	readonly anteriorChordCurvatureRatio: number;
	readonly posteriorRamusIntrusionMm: number;
	readonly ramusMarkerCount: number;
	readonly distalToothLossMmLeft: number;
	readonly distalToothLossMmRight: number;
	readonly spineMinDistMm: number;
	readonly opgDistalMarginLeftMm: number | null;
	readonly opgDistalMarginRightMm: number | null;
	readonly opgSeamGradientRatio: number | null;
	readonly confidenceHonestyOk: boolean;
}

export interface ArchQualityDiffEntry {
	readonly id: string;
	readonly metric: string;
	readonly before: number | string | boolean | null;
	readonly after: number | string | boolean | null;
	readonly direction: "improved" | "regressed" | "unchanged";
}

interface ResampledPoint {
	readonly x: number;
	readonly y: number;
	readonly s: number;
	readonly tx: number;
	readonly ty: number;
	readonly nx: number;
	readonly ny: number;
}

export const DEFAULT_SWEEP_OFFSETS_MM: readonly number[] = [-6, -4, -2, 0, 2, 4, 6];

const EPS = 1e-6;

function roundN(v: number, digits = 2): number {
	if (!Number.isFinite(v)) return 0;
	const f = 10 ** digits;
	const r = Math.round(v * f) / f;
	return Object.is(r, -0) ? 0 : r;
}

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function median(values: readonly number[]): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	if ((sorted.length & 1) === 1) return sorted[mid] ?? 0;
	return 0.5 * ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0));
}

function worstGrade(...grades: readonly ArchMetricGrade[]): ArchMetricGrade {
	if (grades.includes("fail")) return "fail";
	if (grades.includes("warn")) return "warn";
	return "pass";
}

export function resolveArchQualityThresholds(
	cal?: Partial<CbctHuCalibrationResult>,
): ArchQualityThresholds {
	const boneFloorHu = Math.max(220, cal?.cancellousBoneThresholdHu ?? 300);
	const corticalBoneFloorHu = Math.max(boneFloorHu + 180, cal?.corticalBoneThresholdHu ?? 620);
	const enamelFloorHu = Math.max(1050, Math.min(1650, (cal?.enamelThresholdHu ?? 1650) * 0.76));
	const metalThresholdHu = Math.max(2400, cal?.metalArtifactThresholdHu ?? 2800);
	const softTissueCeilingHu = Math.min(boneFloorHu - 40, Math.max(120, Math.round(boneFloorHu * 0.72)));
	const airCeilingHu = Math.min(-120, (cal?.softTissuePeakHu ?? 40) - 220);
	return {
		airCeilingHu: Math.round(airCeilingHu),
		softTissueCeilingHu: Math.round(softTissueCeilingHu),
		boneFloorHu: Math.round(boneFloorHu),
		corticalBoneFloorHu: Math.round(corticalBoneFloorHu),
		enamelFloorHu: Math.round(enamelFloorHu),
		metalThresholdHu: Math.round(metalThresholdHu),
	};
}

export function sampleSlabHu(slab: ArchQualityMipSlab, wx: number, wy: number): number {
	const spX = slab.spacingMm.x > EPS ? slab.spacingMm.x : 0.25;
	const spY = slab.spacingMm.y > EPS ? slab.spacingMm.y : 0.25;
	const vx = (wx - slab.originMm.x) / spX;
	const vy = (wy - slab.originMm.y) / spY;
	if (vx < 0 || vx > slab.width - 1 || vy < 0 || vy > slab.height - 1) return -1000;
	const x0 = Math.floor(vx);
	const y0 = Math.floor(vy);
	const x1 = Math.min(slab.width - 1, x0 + 1);
	const y1 = Math.min(slab.height - 1, y0 + 1);
	const dx = vx - x0;
	const dy = vy - y0;
	const w = slab.width;
	const d = slab.data;
	const v00 = d[y0 * w + x0] ?? -1000;
	const v10 = d[y0 * w + x1] ?? -1000;
	const v01 = d[y1 * w + x0] ?? -1000;
	const v11 = d[y1 * w + x1] ?? -1000;
	const top = v00 + dx * (v10 - v00);
	const bot = v01 + dx * (v11 - v01);
	return top + dy * (bot - top);
}

function sampleSlabMetal(slab: ArchQualityMipSlab, wx: number, wy: number): boolean {
	const mask = slab.rawMetalMask2D;
	if (!mask || mask.length < slab.width * slab.height) return false;
	const spX = slab.spacingMm.x > EPS ? slab.spacingMm.x : 0.25;
	const spY = slab.spacingMm.y > EPS ? slab.spacingMm.y : 0.25;
	const vx = Math.round((wx - slab.originMm.x) / spX);
	const vy = Math.round((wy - slab.originMm.y) / spY);
	if (vx < 0 || vx >= slab.width || vy < 0 || vy >= slab.height) return false;
	return (mask[vy * slab.width + vx] ?? 0) !== 0;
}

function computeCumArcLengths(pts: readonly ArchQualityPoint2D[]): {
	cum: number[];
	totalLen: number;
} {
	const cum: number[] = [0];
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1];
		const b = pts[i];
		cum.push((cum[i - 1] ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0));
	}
	return { cum, totalLen: cum[cum.length - 1] ?? 0 };
}

function nearestDistToPolyline(
	pt: ArchQualityPoint2D,
	pts: readonly ArchQualityPoint2D[],
	cum: readonly number[],
): { distMm: number; arcMm: number } {
	let bestDistSq = Number.POSITIVE_INFINITY;
	let bestArc = 0;
	for (let i = 0; i < pts.length - 1; i++) {
		const a = pts[i];
		const b = pts[i + 1];
		if (!a || !b) continue;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const l2 = dx * dx + dy * dy;
		const t = l2 > EPS ? clamp(((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2, 0, 1) : 0;
		const px = a.x + t * dx;
		const py = a.y + t * dy;
		const d2 = (pt.x - px) ** 2 + (pt.y - py) ** 2;
		if (d2 < bestDistSq) {
			bestDistSq = d2;
			const s0 = cum[i] ?? 0;
			const s1 = cum[i + 1] ?? s0;
			bestArc = s0 + t * (s1 - s0);
		}
	}
	return {
		distMm: Number.isFinite(bestDistSq) ? Math.sqrt(bestDistSq) : 0,
		arcMm: bestArc,
	};
}

function determineAnteriorUnit(
	pts: readonly ArchQualityPoint2D[],
	dentalSlab: ArchQualityMipSlab,
	thresholds: ArchQualityThresholds,
	hint?: ArchQualityPoint2D,
): { antUnit: ArchQualityPoint2D; tanUnit: ArchQualityPoint2D; chordLen: number; sagitta: number; midEnd: ArchQualityPoint2D } {
	const p0 = pts[0] ?? { x: 0, y: 0 };
	const pLast = pts[pts.length - 1] ?? p0;
	const midEnd: ArchQualityPoint2D = { x: 0.5 * (p0.x + pLast.x), y: 0.5 * (p0.y + pLast.y) };
	const chX = pLast.x - p0.x;
	const chY = pLast.y - p0.y;
	const chordLen = Math.hypot(chX, chY);
	if (chordLen < 1.0) {
		const ant = hint ?? { x: 0, y: 1 };
		const al = Math.hypot(ant.x, ant.y) || 1;
		const au = { x: ant.x / al, y: ant.y / al };
		return { antUnit: au, tanUnit: { x: au.y, y: -au.x }, chordLen: 0, sagitta: 0, midEnd };
	}
	const tx = chX / chordLen;
	const ty = chY / chordLen;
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
	let sign = maxPos >= maxNeg ? 1 : -1;

	// When curve collapses to a flat chord (e.g. CT4_maxilla), infer anterior side from bright tooth/bone mass!
	if (sagitta < 6.0) {
		let posMass = 0;
		let negMass = 0;
		const halfU = Math.min(20, Math.max(8, chordLen * 0.35));
		for (let u = -halfU; u <= halfU; u += 2.0) {
			for (let v = 3.5; v <= 26.0; v += 2.0) {
				const pxA = midEnd.x + u * tx + v * nAx;
				const pyA = midEnd.y + u * ty + v * nAy;
				const huA = sampleSlabHu(dentalSlab, pxA, pyA);
				const mA = sampleSlabMetal(dentalSlab, pxA, pyA);
				if (mA || huA >= thresholds.enamelFloorHu) posMass += 2;
				else if (huA >= thresholds.corticalBoneFloorHu) posMass += 0.5;

				const pxB = midEnd.x + u * tx - v * nAx;
				const pyB = midEnd.y + u * ty - v * nAy;
				const huB = sampleSlabHu(dentalSlab, pxB, pyB);
				const mB = sampleSlabMetal(dentalSlab, pxB, pyB);
				if (mB || huB >= thresholds.enamelFloorHu) negMass += 2;
				else if (huB >= thresholds.corticalBoneFloorHu) negMass += 0.5;
			}
		}
		if (Math.abs(posMass - negMass) >= 4) {
			sign = posMass >= negMass ? 1 : -1;
		} else if (hint) {
			sign = hint.x * nAx + hint.y * nAy >= 0 ? 1 : -1;
		}
	}

	return {
		antUnit: { x: nAx * sign, y: nAy * sign },
		tanUnit: { x: tx, y: ty },
		chordLen,
		sagitta,
		midEnd,
	};
}

function resampleWithOutwardNormals(
	pts: readonly ArchQualityPoint2D[],
	stepMm: number,
	antUnit: ArchQualityPoint2D,
	midEnd: ArchQualityPoint2D,
	sagitta: number,
): { resampled: ResampledPoint[]; totalLen: number } {
	const { cum, totalLen } = computeCumArcLengths(pts);
	if (pts.length < 2 || totalLen < EPS) return { resampled: [], totalLen: 0 };
	const nOut = Math.max(4, Math.min(400, Math.round(totalLen / stepMm) + 1));
	const raw: Array<{ x: number; y: number; s: number }> = [];
	let seg = 0;
	for (let i = 0; i < nOut; i++) {
		const target = (i / (nOut - 1)) * totalLen;
		while (seg < cum.length - 2 && (cum[seg + 1] ?? 0) < target) seg++;
		const s0 = cum[seg] ?? 0;
		const s1 = cum[seg + 1] ?? s0;
		const frac = s1 > s0 + EPS ? (target - s0) / (s1 - s0) : 0;
		const a = pts[seg] ?? pts[0];
		const b = pts[seg + 1] ?? a;
		if (!a || !b) continue;
		raw.push({ x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac, s: target });
	}
	const refInside: ArchQualityPoint2D = sagitta >= 6.0
		? { x: midEnd.x + antUnit.x * 2.0, y: midEnd.y + antUnit.y * 2.0 }
		: { x: midEnd.x - antUnit.x * 15.0, y: midEnd.y - antUnit.y * 15.0 };

	const resampled: ResampledPoint[] = raw.map((p, idx) => {
		const prev = raw[Math.max(0, idx - 1)] ?? p;
		const next = raw[Math.min(raw.length - 1, idx + 1)] ?? p;
		const dx = next.x - prev.x;
		const dy = next.y - prev.y;
		const len = Math.hypot(dx, dy) || 1;
		const tx = dx / len;
		const ty = dy / len;
		let nx = -ty;
		let ny = tx;
		const outDx = p.x - refInside.x;
		const outDy = p.y - refInside.y;
		const dotRef = nx * outDx + ny * outDy;
		if (Math.abs(dotRef) > 1e-3 ? dotRef < 0 : nx * antUnit.x + ny * antUnit.y < 0) {
			nx = -nx;
			ny = -ny;
		}
		return { x: p.x, y: p.y, s: p.s, tx, ty, nx, ny };
	});
	return { resampled, totalLen };
}

/** Shifts a polyline along consistently oriented outward (buccal/anterior) normals. */
export function shiftArchAlongOutwardNormals(
	splinePointsMm: readonly ArchQualityPoint2D[],
	offsetMm: number,
	antUnit: ArchQualityPoint2D,
	sagittaMm = 12.0,
): ArchQualityPoint2D[] {
	if (Math.abs(offsetMm) < 1e-3 || splinePointsMm.length < 2) {
		return splinePointsMm.map((p) => ({ x: p.x, y: p.y }));
	}
	const p0 = splinePointsMm[0] ?? { x: 0, y: 0 };
	const pLast = splinePointsMm[splinePointsMm.length - 1] ?? p0;
	const midEnd = { x: 0.5 * (p0.x + pLast.x), y: 0.5 * (p0.y + pLast.y) };
	const refInside: ArchQualityPoint2D = sagittaMm >= 6.0
		? { x: midEnd.x + antUnit.x * 2.0, y: midEnd.y + antUnit.y * 2.0 }
		: { x: midEnd.x - antUnit.x * 15.0, y: midEnd.y - antUnit.y * 15.0 };

	return splinePointsMm.map((p, i) => {
		const prev = splinePointsMm[Math.max(0, i - 1)] ?? p;
		const next = splinePointsMm[Math.min(splinePointsMm.length - 1, i + 1)] ?? p;
		const dx = next.x - prev.x;
		const dy = next.y - prev.y;
		const len = Math.hypot(dx, dy) || 1;
		let nx = -dy / len;
		let ny = dx / len;
		const dotRef = nx * (p.x - refInside.x) + ny * (p.y - refInside.y);
		if (Math.abs(dotRef) > 1e-3 ? dotRef < 0 : nx * antUnit.x + ny * antUnit.y < 0) {
			nx = -nx;
			ny = -ny;
		}
		return { x: p.x + nx * offsetMm, y: p.y + ny * offsetMm };
	});
}

function isArcInsideGaps(s: number, gaps: readonly ArchQualityGapSegment[] | undefined): boolean {
	if (!gaps || gaps.length === 0) return false;
	for (const g of gaps) {
		if (s >= g.startArcMm && s <= g.endArcMm) return true;
	}
	return false;
}

function hasCompactSupport(slab: ArchQualityMipSlab, wx: number, wy: number, minHu: number): boolean {
	const step = Math.max(0.6, slab.spacingMm.x);
	let ok = 0;
	for (const [ox, oy] of [[step, 0], [-step, 0], [0, step], [0, -step]] as const) {
		if (sampleSlabHu(slab, wx + ox, wy + oy) >= minHu || sampleSlabMetal(slab, wx + ox, wy + oy)) ok++;
	}
	return ok >= 2;
}

function computeAnteriorUnexplainedMass(
	pts: readonly ArchQualityPoint2D[],
	cum: readonly number[],
	dentalSlab: ArchQualityMipSlab,
	rootSlab: ArchQualityMipSlab | undefined,
	thresholds: ArchQualityThresholds,
	antUnit: ArchQualityPoint2D,
	tanUnit: ArchQualityPoint2D,
	midEnd: ArchQualityPoint2D,
	chordLen: number,
	sagitta: number,
): { toothRatio: number; boneRatio: number; toothPresent: boolean; unexplainedPointsMm: ArchQualityPoint2D[] } {
	let frontApexV = Number.NEGATIVE_INFINITY;
	const frontPts: ArchQualityPoint2D[] = [];
	const halfU = Math.min(24.0, Math.max(10.0, chordLen * 0.42));
	for (const p of pts) {
		const u = (p.x - midEnd.x) * tanUnit.x + (p.y - midEnd.y) * tanUnit.y;
		if (Math.abs(u) <= halfU) {
			frontPts.push(p);
			const v = (p.x - midEnd.x) * antUnit.x + (p.y - midEnd.y) * antUnit.y;
			if (v > frontApexV) frontApexV = v;
		}
	}
	if (!Number.isFinite(frontApexV)) frontApexV = sagitta;

	const sampleStepMm = 1.5;
	let outsideTooth = 0;
	let nearTooth = 0;
	let outsideBone = 0;
	let nearBone = 0;
	const unexplainedPointsMm: ArchQualityPoint2D[] = [];

	const vMin = Math.max(-8.0, frontApexV - Math.max(14.0, sagitta * 0.55));
	const vMax = frontApexV + 26.0;
	const boneRefSlab = rootSlab ?? dentalSlab;

	// Build fast anterior reference envelope: for a given u-bin, max v of spline points in that bin
	for (let u = -halfU; u <= halfU; u += sampleStepMm) {
		let splineMaxV = Number.NEGATIVE_INFINITY;
		for (const p of frontPts) {
			const pu = (p.x - midEnd.x) * tanUnit.x + (p.y - midEnd.y) * tanUnit.y;
			if (Math.abs(pu - u) <= 3.5) {
				const pv = (p.x - midEnd.x) * antUnit.x + (p.y - midEnd.y) * antUnit.y;
				if (pv > splineMaxV) splineMaxV = pv;
			}
		}
		if (!Number.isFinite(splineMaxV)) continue;

		for (let v = vMin; v <= vMax; v += sampleStepMm) {
			const wx = midEnd.x + u * tanUnit.x + v * antUnit.x;
			const wy = midEnd.y + u * tanUnit.y + v * antUnit.y;
			const dHu = sampleSlabHu(dentalSlab, wx, wy);
			const isMet = sampleSlabMetal(dentalSlab, wx, wy);
			const rHu = rootSlab ? sampleSlabHu(boneRefSlab, wx, wy) : dHu;
			const isTooth = (isMet || dHu >= thresholds.enamelFloorHu) && hasCompactSupport(dentalSlab, wx, wy, thresholds.boneFloorHu * 0.85);
			const isDenseBone = isTooth || Math.max(dHu, rHu) >= thresholds.corticalBoneFloorHu;
			if (!isTooth && !isDenseBone) continue;

			const vOutward = v - splineMaxV;
			const { distMm } = nearestDistToPolyline({ x: wx, y: wy }, pts, cum);
			const isOutsideFront = vOutward >= 3.5 && vOutward <= 26.0 && distMm >= 3.5;
			const isNearCurve = distMm < 3.5;

			if (isTooth) {
				if (isOutsideFront) {
					outsideTooth++;
					if (unexplainedPointsMm.length < 48) unexplainedPointsMm.push({ x: roundN(wx, 1), y: roundN(wy, 1) });
				} else if (isNearCurve) {
					nearTooth++;
				}
			}
			if (isDenseBone) {
				if (isOutsideFront) outsideBone++;
				else if (isNearCurve) nearBone++;
			}
		}
	}

	const totalTooth = outsideTooth + nearTooth;
	const totalBone = outsideBone + nearBone;
	return {
		toothRatio: totalTooth >= 6 ? roundN(outsideTooth / totalTooth, 3) : 0,
		boneRatio: totalBone >= 12 ? roundN(outsideBone / totalBone, 3) : 0,
		toothPresent: totalTooth >= 6,
		unexplainedPointsMm,
	};
}

function measureRadialOffsetAtRange(
	resampled: readonly ResampledPoint[],
	fracStart: number,
	fracEnd: number,
	nStations: number,
	searchMinMm: number,
	searchMaxMm: number,
	dentalSlab: ArchQualityMipSlab,
	rootSlab: ArchQualityMipSlab | undefined,
	thresholds: ArchQualityThresholds,
	isEdentulous: boolean,
): { medianErrMm: number; sampleCount: number } {
	if (resampled.length < 3) return { medianErrMm: 0, sampleCount: 0 };
	const iLo = clamp(Math.floor(resampled.length * fracStart), 0, resampled.length - 1);
	const iHi = clamp(Math.ceil(resampled.length * fracEnd), iLo, resampled.length - 1);
	const errs: number[] = [];

	for (let k = 0; k < nStations; k++) {
		const idx = nStations <= 1 ? iLo : Math.round(iLo + (k / (nStations - 1)) * (iHi - iLo));
		const pt = resampled[idx];
		if (!pt) continue;
		const samples: Array<{ d: number; hu: number; isEnamelOrMetal: boolean }> = [];
		let hasDentalEnamel = false;
		let hasCortical = false;

		for (let d = searchMinMm; d <= searchMaxMm + 1e-4; d += 0.5) {
			const wx = pt.x + d * pt.nx;
			const wy = pt.y + d * pt.ny;
			const dHu = sampleSlabHu(dentalSlab, wx, wy);
			const isMet = sampleSlabMetal(dentalSlab, wx, wy);
			const rHu = rootSlab ? sampleSlabHu(rootSlab, wx, wy) : -1000;
			const effHu = isEdentulous ? Math.max(dHu, rHu) : Math.max(dHu, rHu * 0.92);
			const compact = isMet || effHu < thresholds.enamelFloorHu || hasCompactSupport(dentalSlab, wx, wy, thresholds.boneFloorHu * 0.8);
			const enamelHit = !isEdentulous && (isMet || dHu >= thresholds.enamelFloorHu) && compact;
			if (enamelHit) hasDentalEnamel = true;
			if (effHu >= thresholds.corticalBoneFloorHu) hasCortical = true;
			samples.push({ d, hu: isMet ? thresholds.enamelFloorHu + 400 : Math.min(effHu, thresholds.metalThresholdHu), isEnamelOrMetal: enamelHit });
		}

		const activeFloor = hasDentalEnamel
			? thresholds.enamelFloorHu
			: hasCortical
				? thresholds.corticalBoneFloorHu
				: thresholds.boneFloorHu;
		// Find dominant tooth/ridge crest plateau and compute its exact contiguous centroid
		// (zero buccal-edge bias on flat-top crowns; still picks the dominant tooth mass over faint bone!)
		let bestIdx = -1;
		let bestScore = -1;
		for (let si = 0; si < samples.length; si++) {
			const s = samples[si];
			if (!s) continue;
			if (hasDentalEnamel ? !s.isEnamelOrMetal : s.hu < activeFloor) continue;
			const score = Math.max(0, s.hu - thresholds.boneFloorHu * 0.8) * (s.isEnamelOrMetal ? 1.5 : 1.0);
			if (score > bestScore + 1e-3) {
				bestScore = score;
				bestIdx = si;
			}
		}
		if (bestIdx < 0) continue;
		const inPlateau = (idx: number): boolean => {
			const s = samples[idx];
			if (!s) return false;
			if (hasDentalEnamel) return s.isEnamelOrMetal;
			return s.hu >= Math.max(activeFloor * 0.85, thresholds.boneFloorHu);
		};
		// Expand across the contiguous crown/ridge run (capped at ±5 mm half-width so two jaws never merge)
		const centerD = samples[bestIdx]?.d ?? 0;
		let loIdx = bestIdx;
		while (loIdx > 0 && inPlateau(loIdx - 1) && centerD - (samples[loIdx - 1]?.d ?? centerD) <= 5.0) {
			loIdx--;
		}
		let hiIdx = bestIdx;
		while (hiIdx < samples.length - 1 && inPlateau(hiIdx + 1) && (samples[hiIdx + 1]?.d ?? centerD) - centerD <= 5.0) {
			hiIdx++;
		}
		let wSum = 0;
		let wdSum = 0;
		for (let si = loIdx; si <= hiIdx; si++) {
			const s = samples[si];
			if (!s) continue;
			const w = Math.pow(Math.max(10, s.hu - thresholds.boneFloorHu * 0.5), 1.1);
			wSum += w;
			wdSum += w * s.d;
		}
		if (wSum > 0) {
			const peakOffsetMm = wdSum / wSum;
			// Curve sits at 0; teeth outward at +peakOffset => curve radial error = -peakOffset (negative = lingual pull!)
			errs.push(-peakOffsetMm);
		}
	}

	return {
		medianErrMm: errs.length > 0 ? roundN(median(errs), 2) : 0,
		sampleCount: errs.length,
	};
}

function computeAirCrossings(
	resampled: readonly ResampledPoint[],
	dentalSlab: ArchQualityMipSlab,
	rootSlab: ArchQualityMipSlab | undefined,
	thresholds: ArchQualityThresholds,
	gaps: readonly ArchQualityGapSegment[] | undefined,
): { maxAllMm: number; maxSolidMm: number; segments: ArchAirCrossingSegment[] } {
	if (resampled.length < 2) return { maxAllMm: 0, maxSolidMm: 0, segments: [] };
	const boneGate = thresholds.boneFloorHu * 0.82;
	let maxAllMm = 0;
	let maxSolidMm = 0;
	let runAllStart: ResampledPoint | null = null;
	let runAllPrev: ResampledPoint | null = null;
	let runAllLen = 0;
	let runSolidLen = 0;
	const segments: ArchAirCrossingSegment[] = [];

	const flush = () => {
		if (runAllStart && runAllPrev && runAllLen >= 3.0) {
			segments.push({
				start: { x: roundN(runAllStart.x, 1), y: roundN(runAllStart.y, 1) },
				end: { x: roundN(runAllPrev.x, 1), y: roundN(runAllPrev.y, 1) },
				lengthMm: roundN(runAllLen, 1),
				isSolid: runSolidLen >= runAllLen * 0.65,
			});
		}
		runAllStart = null;
		runAllPrev = null;
		runAllLen = 0;
	};

	for (let i = 0; i < resampled.length; i++) {
		const p = resampled[i];
		if (!p) continue;
		const dHu = sampleSlabHu(dentalSlab, p.x, p.y);
		const dMet = sampleSlabMetal(dentalSlab, p.x, p.y);
		const rHu = rootSlab ? sampleSlabHu(rootSlab, p.x, p.y) : dHu;
		const rMet = rootSlab ? sampleSlabMetal(rootSlab, p.x, p.y) : dMet;
		// Low density in BOTH slabs (not metal core in either slab!)
		const isEmpty = !dMet && !rMet && dHu < boneGate && rHu < boneGate;
		const isSolid = !isArcInsideGaps(p.s, gaps);
		const prev = i > 0 ? resampled[i - 1] : undefined;
		const segLen = prev ? p.s - prev.s : 0;

		if (isEmpty) {
			if (!runAllStart) {
				runAllStart = p;
				runAllLen = 0;
			} else {
				runAllLen += segLen;
			}
			runAllPrev = p;
			if (runAllLen > maxAllMm) maxAllMm = runAllLen;
			if (isSolid) {
				runSolidLen += segLen;
				if (runSolidLen > maxSolidMm) maxSolidMm = runSolidLen;
			} else {
				runSolidLen = 0;
			}
		} else {
			flush();
			runSolidLen = 0;
		}
	}
	flush();
	return {
		maxAllMm: roundN(maxAllMm, 1),
		maxSolidMm: roundN(maxSolidMm, 1),
		segments,
	};
}

function isPointOnEnamelTooth(
	wx: number,
	wy: number,
	dentalSlab: ArchQualityMipSlab,
	thresholds: ArchQualityThresholds,
): boolean {
	if (sampleSlabMetal(dentalSlab, wx, wy)) return true;
	const hu = sampleSlabHu(dentalSlab, wx, wy);
	if (hu < thresholds.enamelFloorHu) return false;
	return hasCompactSupport(dentalSlab, wx, wy, thresholds.boneFloorHu * 0.85);
}

/**
 * Distinguishes a genuine thick posterior molar crown/metal restoration from a thin
 * cortical plate of the ascending mandibular ramus or maxillary tuberosity wall.
 * On real CBCT axial slices, molar crowns show >= 3.0 mm enamel transverse width
 * (or >= 5.5 mm total bone+dentin width with an enamel peak), whereas ramus cortical
 * walls are thin 1.0–2.0 mm plates with <= 4.5 mm total bone width.
 */
function isGenuineMolarCrossSection(
	p: ResampledPoint,
	dentalSlab: ArchQualityMipSlab,
	thresholds: ArchQualityThresholds,
): boolean {
	let enamelWidthMm = 0;
	let boneWidthMm = 0;
	let metalHits = 0;
	let hasEnamelPeak = false;
	const step = 0.5;
	for (let d = -4.5; d <= 4.5 + 1e-4; d += step) {
		const wx = p.x + d * p.nx;
		const wy = p.y + d * p.ny;
		if (sampleSlabMetal(dentalSlab, wx, wy)) {
			metalHits++;
			enamelWidthMm += step;
			boneWidthMm += step;
			hasEnamelPeak = true;
			continue;
		}
		const hu = sampleSlabHu(dentalSlab, wx, wy);
		if (hu >= thresholds.boneFloorHu) {
			boneWidthMm += step;
		}
		if (hu >= thresholds.enamelFloorHu && hasCompactSupport(dentalSlab, wx, wy, thresholds.boneFloorHu * 0.85)) {
			enamelWidthMm += step;
			hasEnamelPeak = true;
		}
	}
	if (metalHits >= 3) return true;
	if (enamelWidthMm >= 3.0) return true;
	return hasEnamelPeak && boneWidthMm >= 5.5 && enamelWidthMm >= 2.0;
}

function detectWingRamusIntrusion(
	resampled: readonly ResampledPoint[],
	fromStart: boolean,
	dentalSlab: ArchQualityMipSlab,
	thresholds: ArchQualityThresholds,
	antUnit: ArchQualityPoint2D,
	tanUnit: ArchQualityPoint2D,
	midEnd: ArchQualityPoint2D,
	isEdentulous: boolean,
	isFullArch: boolean,
	markers: readonly ArchQualityToothMarker[] | undefined,
): { intrusionMm: number; ramusTailPts: ArchQualityPoint2D[]; ramusMarkerPts: ArchQualityPoint2D[] } {
	const totalLen = resampled[resampled.length - 1]?.s ?? 0;
	if (resampled.length < 6 || totalLen < 16) {
		return { intrusionMm: 0, ramusTailPts: [], ramusMarkerPts: [] };
	}

	// Walk from anterior-mid toward the wing endpoint
	const ordered: ResampledPoint[] = fromStart
		? [...resampled].reverse()
		: [...resampled];
	const startIdx = Math.floor(ordered.length * 0.45);
	const toothHitsAt: number[] = [];
	const ramusTailPts: ArchQualityPoint2D[] = [];
	let lastDentalS = 0;
	let hasAnyDental = false;

	const distFromEnd = (p: ResampledPoint): number => (fromStart ? p.s : totalLen - p.s);
	const wingDist = (p: ResampledPoint): number => totalLen - distFromEnd(p);

	for (let i = startIdx; i < ordered.length; i++) {
		const p = ordered[i];
		if (!p) continue;
		const u = Math.abs((p.x - midEnd.x) * tanUnit.x + (p.y - midEnd.y) * tanUnit.y);
		// Ignore bone far laterally on an un-physiological flared wing (> 34 mm half-width on full arch)
		const isLateralFlare = isFullArch && u > 34.0;
		if (isLateralFlare) continue;
		// Require genuine molar cross-sectional thickness so thin cortical plates of the ascending ramus
		// (ew <= 2.0 mm, bw <= 4.5 mm) NEVER masquerade as posterior teeth and blind the ramus detector!
		const isWingRegion = distFromEnd(p) <= 22.0;
		let enamelHere = false;
		if (isWingRegion) {
			enamelHere = isGenuineMolarCrossSection(p, dentalSlab, thresholds);
		} else {
			for (const off of [-3.5, -1.75, 0, 1.75, 3.5]) {
				if (isPointOnEnamelTooth(p.x + off * p.nx, p.y + off * p.ny, dentalSlab, thresholds)) {
					enamelHere = true;
					break;
				}
			}
		}
		if (enamelHere) {
			toothHitsAt.push(wingDist(p));
			hasAnyDental = true;
			lastDentalS = wingDist(p);
		}
	}

	// Check for extreme wing flare angle relative to posterior AP axis (-antUnit)
	const tailWindow = ordered.slice(Math.max(startIdx, ordered.length - Math.ceil(ordered.length * 0.25)));
	let flareOverhangMm = 0;
	for (const p of tailWindow) {
		const dU = Math.abs((p.x - midEnd.x) * tanUnit.x + (p.y - midEnd.y) * tanUnit.y);
		// Tangent going toward endpoint
		const dirX = fromStart ? -p.tx : p.tx;
		const dirY = fromStart ? -p.ty : p.ty;
		const lateralComponent = Math.abs(dirX * tanUnit.x + dirY * tanUnit.y);
		const posteriorComponent = -(dirX * antUnit.x + dirY * antUnit.y);
		const flareDeg = (Math.atan2(lateralComponent, Math.max(0.05, posteriorComponent)) * 180) / Math.PI;
		const tooWide = isFullArch && dU > 33.5;
		const stronglyFlaredBack = !isFullArch && wingDist(p) > 48.0;
		if ((tooWide && flareDeg > 25) || stronglyFlaredBack) {
			flareOverhangMm = Math.max(flareOverhangMm, wingDist(p) - lastDentalS);
			ramusTailPts.push({ x: roundN(p.x, 1), y: roundN(p.y, 1) });
		}
	}

	let overhangMm = 0;
	if (!isEdentulous && hasAnyDental) {
		const tailDistAfterLastTooth = totalLen - lastDentalS;
		// Tolerance 5.5 mm past distal aspect of last tooth allows natural 7/8 crown distal face
		if (tailDistAfterLastTooth > 5.5) {
			overhangMm = tailDistAfterLastTooth - 5.5;
			for (const p of ordered) {
				if (wingDist(p) > lastDentalS + 4.5 && ramusTailPts.length < 24) {
					ramusTailPts.push({ x: roundN(p.x, 1), y: roundN(p.y, 1) });
				}
			}
		}
	} else if (!isFullArch && totalLen > 54.0) {
		// Hemi-jaw / quadrant marching onto ascending ramus (> 54 mm exceeds single-quadrant dentition)
		overhangMm = totalLen - 54.0;
	}

	// Check markers lying on ascending ramus (far laterally flared, past a distal tooth gap >= 13 mm,
	// or isolated behind a wide retromolar gap >= 14 mm deep behind the anterior incisors > 46 mm AP!)
	const apexPt = resampled[Math.floor(resampled.length * 0.5)] ?? midEnd;
	const ramusMarkerPts: ArchQualityPoint2D[] = [];
	if (markers && markers.length > 0) {
		const wingMarkers = markers
			.map((m) => ({
				m,
				wd: m.arcLengthMm !== undefined
					? (fromStart ? totalLen - m.arcLengthMm : m.arcLengthMm)
					: 0,
				u: Math.abs((m.x - midEnd.x) * tanUnit.x + (m.y - midEnd.y) * tanUnit.y),
				apDepth: -(m.x - apexPt.x) * antUnit.x - (m.y - apexPt.y) * antUnit.y,
			}))
			.filter((wm) => wm.wd > totalLen * 0.55)
			.sort((a, b) => a.wd - b.wd);

		let lastSolidMarkerWd = 0;
		for (let i = 0; i < wingMarkers.length; i++) {
			const wm = wingMarkers[i];
			if (!wm) continue;
			const hu = wm.m.hu ?? sampleSlabHu(dentalSlab, wm.m.x, wm.m.y);
			const isMet = sampleSlabMetal(dentalSlab, wm.m.x, wm.m.y);
			const gapFromPrevTooth = lastSolidMarkerWd > 0 ? wm.wd - lastSolidMarkerWd : 0;
			const farLateral = isFullArch && wm.u > 34.5;
			const farPosteriorHemi = !isFullArch && wm.wd > 54.0;
			const isolatedBehindGap = gapFromPrevTooth >= 13.0 && !isMet && hu < thresholds.enamelFloorHu * 1.05;
			const deepRetromolarRamusIsland =
				isFullArch &&
				!isMet &&
				gapFromPrevTooth >= 14.0 &&
				wm.apDepth >= 46.0 &&
				wm.wd >= totalLen - 16.0;
			if (farLateral || farPosteriorHemi || isolatedBehindGap || deepRetromolarRamusIsland) {
				ramusMarkerPts.push({ x: roundN(wm.m.x, 1), y: roundN(wm.m.y, 1) });
			} else if (isMet || hu >= thresholds.enamelFloorHu) {
				lastSolidMarkerWd = wm.wd;
			}
		}
	}

	// Also catch a long internal edentulous jump on the wing leading to bone past toothHitsAt
	let gapBeforeRamusMm = 0;
	if (toothHitsAt.length >= 2) {
		const lastWd = toothHitsAt[toothHitsAt.length - 1] ?? 0;
		const prevWd = toothHitsAt[toothHitsAt.length - 2] ?? 0;
		if (lastWd - prevWd >= 15.0 && lastWd > totalLen - 8.0 && isFullArch) {
			const endPt = ordered[ordered.length - 1];
			if (endPt && Math.abs((endPt.x - midEnd.x) * tanUnit.x + (endPt.y - midEnd.y) * tanUnit.y) > 32.0) {
				gapBeforeRamusMm = lastWd - prevWd - 6.0;
			}
		}
	}

	return {
		intrusionMm: roundN(Math.max(overhangMm, flareOverhangMm, gapBeforeRamusMm, 0), 1),
		ramusTailPts,
		ramusMarkerPts,
	};
}

function measureDistalToothLossAtEnd(
	pts: readonly ArchQualityPoint2D[],
	fromStart: boolean,
	dentalSlab: ArchQualityMipSlab,
	thresholds: ArchQualityThresholds,
	spineRef: ArchQualityPoint2D,
): { lossMm: number; missedPts: ArchQualityPoint2D[] } {
	if (pts.length < 3) return { lossMm: 0, missedPts: [] };
	const endPt = (fromStart ? pts[0] : pts[pts.length - 1]) ?? { x: 0, y: 0 };
	// Smoothed outward tangent over last ~6 mm
	let innerPt = (fromStart ? pts[1] : pts[pts.length - 2]) ?? endPt;
	if (fromStart) {
		for (let i = 1; i < pts.length; i++) {
			const q = pts[i];
			if (q && Math.hypot(q.x - endPt.x, q.y - endPt.y) >= 6.0) {
				innerPt = q;
				break;
			}
		}
	} else {
		for (let i = pts.length - 2; i >= 0; i--) {
			const q = pts[i];
			if (q && Math.hypot(q.x - endPt.x, q.y - endPt.y) >= 6.0) {
				innerPt = q;
				break;
			}
		}
	}
	const txRaw = endPt.x - innerPt.x;
	const tyRaw = endPt.y - innerPt.y;
	const tLen = Math.hypot(txRaw, tyRaw);
	if (tLen < EPS) return { lossMm: 0, missedPts: [] };
	const tx = txRaw / tLen;
	const ty = tyRaw / tLen;
	const nx = -ty;
	const ny = tx;

	let maxLossMm = 0;
	const missedPts: ArchQualityPoint2D[] = [];
	const hitsByDist: Array<{ s: number; x: number; y: number }> = [];
	// Scan ridge continuation from 3.5 mm to 19 mm past endpoint inside ±5 mm lateral corridor.
	// Require a genuine molar cross-section (matching `detectWingRamusIntrusion`) so thin 1–2 mm
	// cortical plates of the ascending ramus behind the last molar never trigger false distal_loss!
	for (let s = 3.5; s <= 19.0; s += 1.0) {
		for (const lat of [-2.0, 0, 2.0]) {
			const wx = endPt.x + s * tx + lat * nx;
			const wy = endPt.y + s * ty + lat * ny;
			if (Math.hypot(wx - spineRef.x, wy - spineRef.y) < 10.0) continue;
			if (isGenuineMolarCrossSection({ x: wx, y: wy, tx, ty, nx, ny, s: 0 }, dentalSlab, thresholds)) {
				hitsByDist.push({ s, x: wx, y: wy });
				break;
			}
		}
	}
	// Require >= 2 hits (connected tooth mass >= 2 mm) to reject isolated noise specks
	if (hitsByDist.length >= 2) {
		for (const h of hitsByDist) {
			if (h.s > maxLossMm) maxLossMm = h.s;
			if (missedPts.length < 12) missedPts.push({ x: roundN(h.x, 1), y: roundN(h.y, 1) });
		}
	}
	return {
		lossMm: maxLossMm >= 4.0 ? roundN(maxLossMm, 1) : 0,
		missedPts,
	};
}

function measureSpineMinDist(
	pts: readonly ArchQualityPoint2D[],
	markers: readonly ArchQualityToothMarker[] | undefined,
	boneSlab: ArchQualityMipSlab,
	thresholds: ArchQualityThresholds,
	antUnit: ArchQualityPoint2D,
	tanUnit: ArchQualityPoint2D,
	midEnd: ArchQualityPoint2D,
): { spineMinDistMm: number; spineZoneMm: ArchQualityPoint2D | null; spineDetected: boolean } {
	const prior: ArchQualityPoint2D = {
		x: midEnd.x - antUnit.x * 16.0,
		y: midEnd.y - antUnit.y * 16.0,
	};
	let bestX = 0;
	let bestY = 0;
	let bestW = 0;
	const spineMinHu = Math.max(420, thresholds.boneFloorHu + 120);
	for (let v = -40.0; v <= -6.0; v += 2.0) {
		for (let u = -12.0; u <= 12.0; u += 2.0) {
			const wx = midEnd.x + u * tanUnit.x + v * antUnit.x;
			const wy = midEnd.y + u * tanUnit.y + v * antUnit.y;
			const hu = sampleSlabHu(boneSlab, wx, wy);
			if (hu >= spineMinHu && hasCompactSupport(boneSlab, wx, wy, thresholds.boneFloorHu * 0.85)) {
				const w = hu - spineMinHu + 50;
				bestW += w;
				bestX += w * wx;
				bestY += w * wy;
			}
		}
	}
	const spineDetected = bestW > 0;
	const spineZoneMm: ArchQualityPoint2D = spineDetected
		? { x: roundN(bestX / bestW, 1), y: roundN(bestY / bestW, 1) }
		: { x: roundN(prior.x, 1), y: roundN(prior.y, 1) };

	let minDist = Number.POSITIVE_INFINITY;
	for (const p of pts) {
		const d = Math.hypot(p.x - spineZoneMm.x, p.y - spineZoneMm.y);
		if (d < minDist) minDist = d;
	}
	if (markers) {
		for (const m of markers) {
			const d = Math.hypot(m.x - spineZoneMm.x, m.y - spineZoneMm.y);
			if (d < minDist) minDist = d;
		}
	}
	return {
		spineMinDistMm: Number.isFinite(minDist) ? roundN(minDist, 1) : 99,
		spineZoneMm: spineDetected ? spineZoneMm : null,
		spineDetected,
	};
}

function readOpgLum(frame: ArchQualityOpgFrame, x: number, y: number): number {
	const cx = clamp(x, 0, frame.widthPx - 1);
	const cy = clamp(y, 0, frame.heightPx - 1);
	const idx = (cy * frame.widthPx + cx) * frame.channels;
	return frame.pixelData[idx] ?? 0;
}

/** Computes Tenengrad gradient energy, Laplacian variance, contrast ratio, and exposure clipping over OPG dental band. */
export function computeOpgFrameSharpness(frame: ArchQualityOpgFrame): {
	tenengrad: number;
	laplacianVar: number;
	contrastRatio: number;
	whiteClippedRatio: number;
	blackClippedRatio: number;
	meanLum: number;
	dynamicRangeP95P25: number;
} {
	const w = frame.widthPx;
	const h = frame.heightPx;
	if (w < 4 || h < 4) {
		return { tenengrad: 0, laplacianVar: 0, contrastRatio: 0, whiteClippedRatio: 0, blackClippedRatio: 0, meanLum: 0, dynamicRangeP95P25: 0 };
	}
	const y0 = Math.max(1, Math.floor(h * 0.22));
	const y1 = Math.min(h - 2, Math.floor(h * 0.78));
	const x0 = Math.max(1, Math.floor(w * 0.12));
	const x1 = Math.min(w - 2, Math.floor(w * 0.88));
	let gradSum = 0;
	let lapSum = 0;
	let lapSqSum = 0;
	let lumSum = 0;
	let whiteClipCount = 0;
	let blackClipCount = 0;
	let count = 0;
	const lums: number[] = [];

	for (let y = y0; y <= y1; y++) {
		for (let x = x0; x <= x1; x++) {
			const c = readOpgLum(frame, x, y);
			const l = readOpgLum(frame, x - 1, y);
			const r = readOpgLum(frame, x + 1, y);
			const u = readOpgLum(frame, x, y - 1);
			const d = readOpgLum(frame, x, y + 1);
			const gx = (readOpgLum(frame, x + 1, y - 1) + 2 * r + readOpgLum(frame, x + 1, y + 1)) -
				(readOpgLum(frame, x - 1, y - 1) + 2 * l + readOpgLum(frame, x - 1, y + 1));
			const gy = (readOpgLum(frame, x - 1, y + 1) + 2 * d + readOpgLum(frame, x + 1, y + 1)) -
				(readOpgLum(frame, x - 1, y - 1) + 2 * u + readOpgLum(frame, x + 1, y - 1));
			gradSum += (gx * gx + gy * gy) / 16;
			const lap = 4 * c - l - r - u - d;
			lapSum += lap;
			lapSqSum += lap * lap;
			lumSum += c;
			// Catch both hard 255 clipping and film-shoulder highlight washout (>= 224/255 when filmCeil=246)
			if (c >= 224) whiteClipCount++;
			if (c <= 5) blackClipCount++;
			if ((count & 3) === 0) lums.push(c);
			count++;
		}
	}
	if (count === 0) {
		return { tenengrad: 0, laplacianVar: 0, contrastRatio: 0, whiteClippedRatio: 0, blackClippedRatio: 0, meanLum: 0, dynamicRangeP95P25: 0 };
	}
	const meanLap = lapSum / count;
	const lapVar = Math.max(0, lapSqSum / count - meanLap * meanLap);
	const meanLum = lumSum / count;
	lums.sort((a, b) => a - b);
	const p05 = lums[Math.floor(lums.length * 0.05)] ?? 0;
	const p95 = lums[Math.min(lums.length - 1, Math.floor(lums.length * 0.95))] ?? 255;
	// Non-vacuum dynamic range catches "flat gray sheet" OPG failures where roots & bone collapse to 108..112!
	const nzLums = lums.filter((v) => v > 10);
	const nzP25 = nzLums.length >= 16 ? (nzLums[Math.floor(nzLums.length * 0.25)] ?? 0) : 0;
	const nzP95 = nzLums.length >= 16 ? (nzLums[Math.min(nzLums.length - 1, Math.floor(nzLums.length * 0.95))] ?? 0) : 0;
	const dynamicRangeP95P25 = roundN(Math.max(0, nzP95 - nzP25), 1);
	return {
		tenengrad: roundN(gradSum / count, 2),
		laplacianVar: roundN(lapVar, 2),
		contrastRatio: roundN((p95 - p05) / Math.max(1, meanLum + 20), 2),
		whiteClippedRatio: roundN(whiteClipCount / count, 3),
		blackClippedRatio: roundN(blackClipCount / count, 3),
		meanLum: roundN(meanLum, 1),
		dynamicRangeP95P25,
	};
}

function measureOpgDistalMargins(
	frame: ArchQualityOpgFrame,
	totalBaseLenMm: number,
	markers: readonly ArchQualityToothMarker[] | undefined,
): {
	marginRightMm: number;
	marginLeftMm: number;
	toothColLeftPx: number | null;
	toothColRightPx: number | null;
} {
	const w = frame.widthPx;
	const h = frame.heightPx;
	const opgLen = frame.opgArcLengthMm > EPS ? frame.opgArcLengthMm : totalBaseLenMm;
	const mmPerPx = w > 1 ? opgLen / (w - 1) : 1;

	// Detect bright enamel/crown columns inside the vertical dental band directly from real OPG pixels
	const y0 = Math.max(0, Math.floor(h * 0.20));
	const y1 = Math.min(h - 1, Math.floor(h * 0.78));
	const colPeak = new Float32Array(w);
	const allP90s: number[] = [];
	for (let x = 0; x < w; x++) {
		const colVals: number[] = [];
		for (let y = y0; y <= y1; y++) colVals.push(readOpgLum(frame, x, y));
		colVals.sort((a, b) => a - b);
		const p92 = colVals[Math.min(colVals.length - 1, Math.floor(colVals.length * 0.92))] ?? 0;
		colPeak[x] = p92;
		allP90s.push(p92);
	}
	const sortedGlobal = [...allP90s].sort((a, b) => a - b);
	const maxP92 = sortedGlobal[Math.min(sortedGlobal.length - 1, Math.floor(sortedGlobal.length * 0.97))] ?? 0;
	const medP92 = sortedGlobal[Math.floor(sortedGlobal.length * 0.5)] ?? 0;
	const toothFloorLum = Math.max(135, medP92 + (maxP92 - medP92) * 0.58);

	let leftPx: number | null = null;
	let rightPx: number | null = null;
	if (maxP92 >= 145) {
		for (let x = 0; x < w - 1; x++) {
			if ((colPeak[x] ?? 0) >= toothFloorLum && (colPeak[x + 1] ?? 0) >= toothFloorLum * 0.92) {
				leftPx = x;
				break;
			}
		}
		for (let x = w - 1; x >= 1; x--) {
			if ((colPeak[x] ?? 0) >= toothFloorLum && (colPeak[x - 1] ?? 0) >= toothFloorLum * 0.92) {
				rightPx = x;
				break;
			}
		}
	}

	const pxMarginRight = leftPx !== null ? leftPx * mmPerPx : frame.startExtendMm;
	const pxMarginLeft = rightPx !== null ? (w - 1 - rightPx) * mmPerPx : frame.endExtendMm;

	let markerMarginRight = frame.startExtendMm;
	let markerMarginLeft = frame.endExtendMm;
	if (markers && markers.length >= 1) {
		const arcs = markers
			.map((m) => m.arcLengthMm)
			.filter((s): s is number => typeof s === "number" && Number.isFinite(s))
			.sort((a, b) => a - b);
		const firstS = arcs[0];
		const lastS = arcs[arcs.length - 1];
		if (firstS !== undefined && lastS !== undefined) {
			markerMarginRight = frame.startExtendMm + Math.max(0, firstS);
			markerMarginLeft = frame.endExtendMm + Math.max(0, totalBaseLenMm - lastS);
		}
	}

	// Conservative minimum ensures neither clipped real 7/8 crowns nor un-extended edges slip through!
	const marginRightMm = leftPx !== null ? Math.min(pxMarginRight, markerMarginRight) : markerMarginRight;
	const marginLeftMm = rightPx !== null ? Math.min(pxMarginLeft, markerMarginLeft) : markerMarginLeft;
	return {
		marginRightMm: roundN(Math.max(0, marginRightMm), 1),
		marginLeftMm: roundN(Math.max(0, marginLeftMm), 1),
		toothColLeftPx: leftPx,
		toothColRightPx: rightPx,
	};
}

/** Measures vertical seam gradient jump at the 0 mm <-> +extendMm junction on rendered OPG pixels. */
export function computeOpgSeamGradient(frame: ArchQualityOpgFrame): {
	ratio: number;
	leftRatio: number | null;
	rightRatio: number | null;
	seamColLeftPx: number | null;
	seamColRightPx: number | null;
} {
	const w = frame.widthPx;
	const h = frame.heightPx;
	if (w < 24 || h < 8 || frame.opgArcLengthMm <= EPS) {
		return { ratio: 1, leftRatio: null, rightRatio: null, seamColLeftPx: null, seamColRightPx: null };
	}
	const y0 = Math.max(0, Math.floor(h * 0.15));
	const y1 = Math.min(h - 1, Math.floor(h * 0.85));
	const rows = Math.max(1, y1 - y0 + 1);
	const colGrad = new Float32Array(w);
	const colMean = new Float32Array(w);

	for (let x = 0; x < w; x++) {
		let mSum = 0;
		for (let y = y0; y <= y1; y++) mSum += readOpgLum(frame, x, y);
		colMean[x] = mSum / rows;
	}
	for (let x = 1; x < w; x++) {
		let gSum = 0;
		for (let y = y0; y <= y1; y++) {
			gSum += Math.abs(readOpgLum(frame, x, y) - readOpgLum(frame, x - 1, y));
		}
		colGrad[x] = gSum / rows;
	}

	const measureSeamAt = (col: number): number => {
		let peakGrad = 0;
		let peakStep = 0;
		let peakGradImpulse = 0;
		let peakStepImpulse = 0;
		for (let x = Math.max(2, col - 2); x <= Math.min(w - 2, col + 2); x++) {
			const g = colGrad[x] ?? 0;
			const gPrev = colGrad[x - 1] ?? g;
			const gNext = colGrad[x + 1] ?? g;
			const gImp = Math.max(0, g - 0.5 * (gPrev + gNext));
			if (g > peakGrad) peakGrad = g;
			if (gImp > peakGradImpulse) peakGradImpulse = gImp;

			const st = Math.abs((colMean[x] ?? 0) - (colMean[x - 1] ?? 0));
			const stPrev = Math.abs((colMean[x - 1] ?? 0) - (colMean[x - 2] ?? 0));
			const stNext = Math.abs((colMean[x + 1] ?? 0) - (colMean[x] ?? 0));
			const stImp = Math.max(0, st - 0.5 * (stPrev + stNext));
			if (st > peakStep) peakStep = st;
			if (stImp > peakStepImpulse) peakStepImpulse = stImp;
		}
		const nGrads: number[] = [];
		const nSteps: number[] = [];
		for (let d = 5; d <= 20; d++) {
			for (const sgn of [-1, 1] as const) {
				const nx = col + sgn * d;
				if (nx >= 2 && nx < w - 1) {
					nGrads.push(colGrad[nx] ?? 0);
					nSteps.push(Math.abs((colMean[nx] ?? 0) - (colMean[nx - 1] ?? 0)));
				}
			}
		}
		nGrads.sort((a, b) => a - b);
		nSteps.sort((a, b) => a - b);
		const p75Grad = nGrads[Math.min(nGrads.length - 1, Math.floor(nGrads.length * 0.75))] ?? 0;
		const p75Step = nSteps[Math.min(nSteps.length - 1, Math.floor(nSteps.length * 0.75))] ?? 0;
		// Enforce absolute physical luminance floors so smooth tissue slopes (0.3-2.5 luma) never false-alarm,
		// while genuine G0/G1 vertical seam cliffs (e.g. +8..+11 luma jump across the jaw height) reliably trip!
		const gradBase = Math.max(3.0, p75Grad);
		const stepBase = Math.max(2.0, p75Step);
		const gradRatio = peakGrad >= 6.0 && peakGradImpulse >= 3.0 ? peakGrad / gradBase : 1.0;
		const stepRatio = peakStep >= 4.5 && peakStepImpulse >= 3.0 ? peakStep / stepBase : 1.0;
		return roundN(Math.max(1.0, gradRatio, stepRatio), 2);
	};

	const seamColLeftPx = frame.startExtendMm > 0.5
		? Math.round((frame.startExtendMm / frame.opgArcLengthMm) * (w - 1))
		: null;
	const seamColRightPx = frame.endExtendMm > 0.5
		? Math.round(((frame.opgArcLengthMm - frame.endExtendMm) / frame.opgArcLengthMm) * (w - 1))
		: null;

	const leftRatio = seamColLeftPx !== null && seamColLeftPx >= 3 && seamColLeftPx <= w - 4
		? measureSeamAt(seamColLeftPx)
		: null;
	const rightRatio = seamColRightPx !== null && seamColRightPx >= 3 && seamColRightPx <= w - 4
		? measureSeamAt(seamColRightPx)
		: null;

	const maxRatio = Math.max(leftRatio ?? 1, rightRatio ?? 1);
	return {
		ratio: roundN(maxRatio, 2),
		leftRatio,
		rightRatio,
		seamColLeftPx,
		seamColRightPx,
	};
}

function runSharpnessSweep(
	input: ArchQualityInput,
	antUnit: ArchQualityPoint2D,
	sagitta: number,
): OpgDentalSharpnessSweepResult | null {
	if (!input.renderShiftedOpg) return null;
	const offsets = input.sharpnessSweepOffsetsMm ?? DEFAULT_SWEEP_OFFSETS_MM;
	const samples: OpgSharpnessSample[] = [];
	for (const off of offsets) {
		const shifted = shiftArchAlongOutwardNormals(input.splinePointsMm, off, antUnit, sagitta);
		const frame = input.renderShiftedOpg(shifted, off);
		if (!frame) continue;
		const stats = computeOpgFrameSharpness(frame);
		samples.push({
			offsetMm: off,
			tenengrad: stats.tenengrad,
			laplacianVar: stats.laplacianVar,
			contrastRatio: stats.contrastRatio,
		});
	}
	if (samples.length === 0) return null;
	const zeroSample = samples.find((s) => Math.abs(s.offsetMm) < 1e-3) ?? samples[0];
	if (!zeroSample) return null;
	let best = zeroSample;
	for (const s of samples) {
		if (s.tenengrad > best.tenengrad) best = s;
	}
	const ratio = best.tenengrad / Math.max(1e-3, zeroSample.tenengrad);
	const absOff = Math.abs(best.offsetMm);
	let grade: ArchMetricGrade = "pass";
	if ((absOff >= 4 && ratio >= 1.08) || (absOff >= 2 && ratio >= 1.18)) {
		grade = "fail";
	} else if (absOff >= 2 && ratio >= 1.06) {
		grade = "warn";
	}
	return {
		samples,
		sharpnessAtZero: zeroSample.tenengrad,
		optimalOffsetMm: best.offsetMm,
		optimalTenengrad: best.tenengrad,
		sharpnessGainRatio: roundN(ratio, 3),
		contrastRatioAtZero: zeroSample.contrastRatio,
		grade,
	};
}

function detectFreeEndStyleFlips(
	totalLenMm: number,
	markers: readonly ArchQualityToothMarker[] | undefined,
	gaps: readonly ArchQualityGapSegment[] | undefined,
): { styleFlipRight: boolean; styleFlipLeft: boolean; gapOverDenseTeethCount: number } {
	if (!gaps || gaps.length === 0) {
		return { styleFlipRight: false, styleFlipLeft: false, gapOverDenseTeethCount: 0 };
	}
	const markerArcs = (markers ?? [])
		.map((m) => m.arcLengthMm)
		.filter((s): s is number => typeof s === "number" && Number.isFinite(s));

	let styleFlipRight = false;
	let styleFlipLeft = false;
	let gapOverDenseTeethCount = 0;

	for (const g of gaps) {
		const start = Math.max(0, g.startArcMm);
		const end = Math.min(totalLenMm, g.endArcMm);
		if (end - start < 2.0) continue;

		// Free-end right side: pink dashed gap starts > 1.5 mm after spline start, leaving a solid stub with 0 teeth!
		if (start > 1.5) {
			const hasMarkerBeforeGap = markerArcs.some((s) => s < start - 0.5);
			if (!hasMarkerBeforeGap) styleFlipRight = true;
		}
		// Free-end left side: pink dashed gap ends > 1.5 mm before spline end, leaving a solid stub with 0 teeth!
		if (end < totalLenMm - 1.5) {
			const hasMarkerAfterGap = markerArcs.some((s) => s > end + 0.5);
			if (!hasMarkerAfterGap) styleFlipLeft = true;
		}
		// Gap drawn straight over >= 2 confirmed tooth markers
		const markersInside = markerArcs.filter((s) => s > start + 1.0 && s < end - 1.0).length;
		if (markersInside >= 2) gapOverDenseTeethCount++;
	}

	return { styleFlipRight, styleFlipLeft, gapOverDenseTeethCount };
}

/** Main entry point: evaluates all 12 analytical detectors on an arch & optional real OPG frame. */
export function evaluateCbctArchQuality(input: ArchQualityInput): ArchQualityReport {
	const pts = input.splinePointsMm;
	const thresholds = resolveArchQualityThresholds(input.calibration);
	const { cum, totalLen: computedLen } = computeCumArcLengths(pts);
	const totalLen = input.totalArcLengthMm && input.totalArcLengthMm > 0 ? input.totalArcLengthMm : computedLen;
	const strategy: CbctArchStrategy = input.strategy ?? "full_arch_u_fit";
	const isFullArch = strategy === "full_arch_u_fit" && !input.isPartialFrontOnly;
	const isEdentulous = input.isEdentulous === true;
	const fitStatus: CbctArchFitStatus = input.archFitStatus ?? "auto_confident";
	const metalOcc = input.metalOccludedFraction ?? 0;

	const orient = determineAnteriorUnit(pts, input.dentalSlab, thresholds, input.anteriorDirHint);
	const { antUnit, tanUnit, chordLen, sagitta, midEnd } = orient;
	const { resampled } = resampleWithOutwardNormals(pts, 0.5, antUnit, midEnd, sagitta);

	// 1. Anterior unexplained bright mass outside curve
	const antMass = computeAnteriorUnexplainedMass(
		pts, cum, input.dentalSlab, input.rootSlab, thresholds, antUnit, tanUnit, midEnd, chordLen, sagitta,
	);
	const anteriorUnexplainedToothMassRatio = isFullArch || input.isPartialFrontOnly ? antMass.toothRatio : 0;
	const anteriorUnexplainedBoneRatio = isFullArch || input.isPartialFrontOnly ? antMass.boneRatio : 0;

	// 2. Anterior signed radial error (widened [-8..+18 mm] catches severe lingual pull up to -18 mm!)
	const antRad = measureRadialOffsetAtRange(
		resampled, 0.30, 0.70, 11, -8.0, 18.0, input.dentalSlab, input.rootSlab, thresholds, isEdentulous,
	);

	// 3. Lateral signed radial errors (right = start wing, left = end wing; handle mirror X cleanly)
	const pStart = pts[0] ?? midEnd;
	const pEnd = pts[pts.length - 1] ?? midEnd;
	const startIsRight = pStart.x <= pEnd.x;
	const latA = measureRadialOffsetAtRange(
		resampled, 0.08, 0.30, 7, -7.0, 10.0, input.dentalSlab, input.rootSlab, thresholds, isEdentulous,
	);
	const latB = measureRadialOffsetAtRange(
		resampled, 0.70, 0.92, 7, -7.0, 10.0, input.dentalSlab, input.rootSlab, thresholds, isEdentulous,
	);
	const lateralRightSignedRadialErrMm = startIsRight ? latA.medianErrMm : latB.medianErrMm;
	const lateralLeftSignedRadialErrMm = startIsRight ? latB.medianErrMm : latA.medianErrMm;
	const lateralSignedRadialErrMm = Math.abs(lateralLeftSignedRadialErrMm) >= Math.abs(lateralRightSignedRadialErrMm)
		? lateralLeftSignedRadialErrMm
		: lateralRightSignedRadialErrMm;

	// 4. Mid-arch air/tongue crossing (< boneFloor in BOTH slabs)
	const airCross = computeAirCrossings(resampled, input.dentalSlab, input.rootSlab, thresholds, input.gapSegments);

	// 5. Chord curvature ratio (sagitta / spanWidth)
	const anteriorChordCurvatureRatio = chordLen >= 20 ? roundN(sagitta / chordLen, 3) : 0;

	// Fill marker arc-lengths if omitted
	const normMarkers: ArchQualityToothMarker[] | undefined = input.markers?.map((m) => {
		const arc = m.arcLengthMm !== undefined ? m.arcLengthMm : nearestDistToPolyline(m, pts, cum).arcMm;
		return { ...m, arcLengthMm: arc };
	});

	// 6. Posterior ramus intrusion & ramus markers
	const ramusStart = detectWingRamusIntrusion(
		resampled, true, input.dentalSlab, thresholds, antUnit, tanUnit, midEnd, isEdentulous, isFullArch, normMarkers,
	);
	const ramusEnd = detectWingRamusIntrusion(
		resampled, false, input.dentalSlab, thresholds, antUnit, tanUnit, midEnd, isEdentulous, isFullArch, normMarkers,
	);
	const posteriorRamusIntrusionMm = roundN(Math.max(ramusStart.intrusionMm, ramusEnd.intrusionMm), 1);
	const ramusMarkersMm = [...ramusStart.ramusMarkerPts, ...ramusEnd.ramusMarkerPts];
	const ramusMarkerCount = ramusMarkersMm.length;
	const ramusTailPointsMm = [...ramusStart.ramusTailPts, ...ramusEnd.ramusTailPts];

	// 8. Spine zone (computed before distal tooth loss so C2 vertebra never fakes a 3rd molar!)
	// NOTE: On straight/nearly-straight single-quadrant or micro segments (!isFullArch && sagitta < 10 mm),
	// `midEnd` lies directly ON the tooth row itself (NOT between posterior molars), so scanning v=-6 mm
	// behind `midEnd` hits the tooth's own lingual alveolar cortex rather than cervical vertebra C2!
	const boneSlabForSpine = input.rootSlab ?? input.dentalSlab;
	const spineInfo = isFullArch || sagitta >= 10.0
		? measureSpineMinDist(pts, normMarkers, boneSlabForSpine, thresholds, antUnit, tanUnit, midEnd)
		: { spineMinDistMm: 99, spineZoneMm: null, spineDetected: false };
	const spineRefPt = spineInfo.spineZoneMm ?? { x: midEnd.x - antUnit.x * 16.0, y: midEnd.y - antUnit.y * 16.0 };

	// 7. Distal tooth loss past arch endpoints (4..18 mm along ridge continuation)
	const distStart = measureDistalToothLossAtEnd(pts, true, input.dentalSlab, thresholds, spineRefPt);
	const distEnd = measureDistalToothLossAtEnd(pts, false, input.dentalSlab, thresholds, spineRefPt);
	const distalToothLossMmRight = startIsRight ? distStart.lossMm : distEnd.lossMm;
	const distalToothLossMmLeft = startIsRight ? distEnd.lossMm : distStart.lossMm;
	const distalMissedPointsMm = [...distStart.missedPts, ...distEnd.missedPts];

	// 9. OPG distal margin beyond outermost teeth on REAL OPG
	const opgMargins = input.opgFrame ? measureOpgDistalMargins(input.opgFrame, totalLen, normMarkers) : null;

	// 10. OPG dental sharpness focus sweep
	const sharpnessSweep = runSharpnessSweep(input, antUnit, sagitta);

	// 11. OPG seam gradient jump ratio + dynamic-range overexposure check
	const opgSeam = input.opgFrame ? computeOpgSeamGradient(input.opgFrame) : null;
	const opgExposure = input.opgFrame ? computeOpgFrameSharpness(input.opgFrame) : null;

	// 12. Confidence honesty & style-flip audit
	const markerCount = normMarkers ? normMarkers.length : 0;
	const anteriorMarkerCount = normMarkers
		? normMarkers.filter((m) => {
				const s = m.arcLengthMm ?? 0;
				return totalLen > EPS && s >= totalLen * 0.28 && s <= totalLen * 0.72;
		  }).length
		: 0;
	const phantomMarkersMm: ArchQualityPoint2D[] = [];
	if (normMarkers && normMarkers.length > 0) {
		for (const m of normMarkers) {
			const hu = m.hu ?? sampleSlabHu(input.dentalSlab, m.x, m.y);
			const isMet = sampleSlabMetal(input.dentalSlab, m.x, m.y);
			if (!isMet && hu < thresholds.enamelFloorHu * 0.85) {
				phantomMarkersMm.push({ x: roundN(m.x, 1), y: roundN(m.y, 1) });
			}
		}
	}
	const flips = detectFreeEndStyleFlips(totalLen, normMarkers, input.gapSegments);
	const honestyViolations: string[] = [];
	const isConfident = fitStatus === "auto_confident";

	if (isConfident && input.markers !== undefined && markerCount === 0 && !isEdentulous) {
		honestyViolations.push("no_markers_confident");
	}
	if (isConfident && isFullArch && input.markers !== undefined && anteriorMarkerCount === 0 && antMass.toothPresent) {
		honestyViolations.push("missing_anterior_markers_confident");
	}
	if (isConfident && metalOcc >= 0.35) {
		honestyViolations.push("metal_occluded_confident");
	}
	if (isConfident && airCross.maxAllMm >= 8.0) {
		honestyViolations.push("air_crossing_confident");
	}
	if (isConfident && anteriorUnexplainedToothMassRatio >= 0.15) {
		honestyViolations.push("anterior_unexplained_confident");
	}
	if (isConfident && ramusMarkerCount > 0) {
		honestyViolations.push("ramus_marker_confident");
	}
	if (isConfident && Math.max(distalToothLossMmLeft, distalToothLossMmRight) >= 6.0) {
		honestyViolations.push("distal_loss_confident");
	}
	if (isConfident && (Math.abs(antRad.medianErrMm) >= 2.2 || Math.abs(lateralSignedRadialErrMm) >= 2.5 || posteriorRamusIntrusionMm >= 6.0)) {
		honestyViolations.push("radial_or_ramus_confident");
	}
	if (isConfident && opgExposure && (opgExposure.whiteClippedRatio >= 0.25 || opgExposure.meanLum >= 185)) {
		honestyViolations.push("opg_overexposed_confident");
	}
	if (isConfident && phantomMarkersMm.length >= 3) {
		honestyViolations.push("phantom_markers_confident");
	}
	if (flips.styleFlipLeft) honestyViolations.push("free_end_style_flip_left");
	if (flips.styleFlipRight) honestyViolations.push("free_end_style_flip_right");
	if (flips.gapOverDenseTeethCount > 0) honestyViolations.push("gap_over_dense_teeth");

	const confidenceHonestyAudit: ConfidenceHonestyAudit = {
		ok: honestyViolations.length === 0,
		violations: honestyViolations,
		styleFlipRight: flips.styleFlipRight,
		styleFlipLeft: flips.styleFlipLeft,
		gapOverDenseTeethCount: flips.gapOverDenseTeethCount,
		phantomMarkerCount: phantomMarkersMm.length,
		anteriorMarkerCount,
		anteriorToothMassPresent: antMass.toothPresent,
	};

	// Grade every metric cleanly (no scan-specific overrides!)
	const gAntMass: ArchMetricGrade = !isFullArch && !input.isPartialFrontOnly
		? "pass"
		: anteriorUnexplainedToothMassRatio >= 0.15
			? "fail"
			: anteriorUnexplainedToothMassRatio >= 0.09
				? "warn"
				: "pass";
	const gAntRad: ArchMetricGrade = antRad.sampleCount === 0
		? "pass"
		: Math.abs(antRad.medianErrMm) >= 2.5
			? "fail"
			: Math.abs(antRad.medianErrMm) >= 1.5
				? "warn"
				: "pass";
	const gLatRad: ArchMetricGrade = Math.abs(lateralSignedRadialErrMm) >= 3.0
		? "fail"
		: Math.abs(lateralSignedRadialErrMm) >= 1.8
			? "warn"
			: "pass";
	const gAir: ArchMetricGrade = airCross.maxAllMm >= 8.0
		? "fail"
		: airCross.maxAllMm >= 5.0
			? "warn"
			: "pass";
	const gChord: ArchMetricGrade = (isFullArch && anteriorChordCurvatureRatio < 0.28) ||
		(!isFullArch && anteriorChordCurvatureRatio < 0.22 && (anteriorUnexplainedToothMassRatio >= 0.08 || airCross.maxAllMm >= 6.0))
		? "fail"
		: isFullArch && anteriorChordCurvatureRatio < 0.38
			? "warn"
			: "pass";
	const gRamus: ArchMetricGrade = ramusMarkerCount > 0 || posteriorRamusIntrusionMm >= 8.0
		? "fail"
		: posteriorRamusIntrusionMm >= 5.0
			? "warn"
			: "pass";
	const maxDistalLoss = Math.max(distalToothLossMmLeft, distalToothLossMmRight);
	const gDistal: ArchMetricGrade = maxDistalLoss >= 6.0
		? "fail"
		: maxDistalLoss >= 4.0
			? "warn"
			: "pass";
	const gSpine: ArchMetricGrade = !spineInfo.spineDetected
		? "pass"
		: spineInfo.spineMinDistMm < 6.0
			? "fail"
			: spineInfo.spineMinDistMm < 10.0
				? "warn"
				: "pass";
	const minOpgMargin = opgMargins ? Math.min(opgMargins.marginLeftMm, opgMargins.marginRightMm) : null;
	const gOpgMargin: ArchMetricGrade = minOpgMargin === null
		? "pass"
		: minOpgMargin < 3.0
			? "fail"
			: minOpgMargin < 6.0
				? "warn"
				: "pass";
	const gSharp: ArchMetricGrade = sharpnessSweep ? sharpnessSweep.grade : "pass";
	const gSeam: ArchMetricGrade = opgSeam === null || (opgSeam.leftRatio === null && opgSeam.rightRatio === null)
		? "pass"
		: opgSeam.ratio >= 2.2
			? "fail"
			: opgSeam.ratio >= 1.65
				? "warn"
				: "pass";
	const gOverexposed: ArchMetricGrade = opgExposure === null
		? "pass"
		: opgExposure.whiteClippedRatio >= 0.25 || opgExposure.meanLum >= 185
			? "fail"
			: opgExposure.whiteClippedRatio >= 0.12 || opgExposure.meanLum >= 165
				? "warn"
				: "pass";
	const gLowContrast: ArchMetricGrade = opgExposure === null
		? "pass"
		: opgExposure.dynamicRangeP95P25 < 30
			? "fail"
			: opgExposure.dynamicRangeP95P25 < 55
				? "warn"
				: "pass";
	const gHonesty: ArchMetricGrade = confidenceHonestyAudit.ok ? "pass" : "fail";

	// Additional structural checks for anterior missing markers / phantom rings even when low confidence
	const missingFrontMarkers = isFullArch && input.markers !== undefined && anteriorMarkerCount === 0 && antMass.toothPresent;
	const gFrontMarkers: ArchMetricGrade = missingFrontMarkers ? "fail" : "pass";
	const gPhantoms: ArchMetricGrade = phantomMarkersMm.length >= 4 ? "fail" : phantomMarkersMm.length >= 2 ? "warn" : "pass";

	const grades: Record<string, ArchMetricGrade> = {
		anteriorUnexplainedToothMassRatio: gAntMass,
		anteriorSignedRadialErrMm: gAntRad,
		lateralSignedRadialErrMm: gLatRad,
		midArchAirCrossingMm: gAir,
		anteriorChordCurvatureRatio: gChord,
		posteriorRamusIntrusionMm: gRamus,
		distalToothLossMm: gDistal,
		spineMinDistMm: gSpine,
		opgDistalMarginMm: gOpgMargin,
		opgDentalSharpnessSweep: gSharp,
		opgSeamGradientRatio: gSeam,
		opgOverexposure: gOverexposed,
		opgContrast: gLowContrast,
		confidenceHonestyAudit: gHonesty,
		anteriorMarkers: gFrontMarkers,
		phantomMarkers: gPhantoms,
	};

	const failReasons: string[] = [];
	const warnReasons: string[] = [];
	const pushGrade = (g: ArchMetricGrade, msg: string) => {
		if (g === "fail") failReasons.push(msg);
		else if (g === "warn") warnReasons.push(msg);
	};

	pushGrade(gAntMass, `unexplained_front=${anteriorUnexplainedToothMassRatio}`);
	pushGrade(gAntRad, `front_radial=${antRad.medianErrMm}mm`);
	pushGrade(gLatRad, `lat_radial=${lateralSignedRadialErrMm}mm`);
	pushGrade(gAir, `air_cross=${airCross.maxAllMm}mm`);
	pushGrade(gChord, `chord_curv=${anteriorChordCurvatureRatio}`);
	pushGrade(gRamus, `ramus=${posteriorRamusIntrusionMm}mm(m=${ramusMarkerCount})`);
	pushGrade(gDistal, `distal_loss=L${distalToothLossMmLeft}/R${distalToothLossMmRight}mm`);
	pushGrade(gSpine, `spine_dist=${spineInfo.spineMinDistMm}mm`);
	if (minOpgMargin !== null) {
		pushGrade(gOpgMargin, `opg_margin=L${opgMargins?.marginLeftMm}/R${opgMargins?.marginRightMm}mm`);
	}
	if (sharpnessSweep) {
		pushGrade(gSharp, `opg_focus=${sharpnessSweep.optimalOffsetMm}mm(x${sharpnessSweep.sharpnessGainRatio})`);
	}
	if (opgSeam && (opgSeam.leftRatio !== null || opgSeam.rightRatio !== null)) {
		pushGrade(gSeam, `opg_seam=${opgSeam.ratio}`);
	}
	if (opgExposure) {
		pushGrade(gOverexposed, `opg_overexposed=${Math.round(opgExposure.whiteClippedRatio * 100)}%(mean=${opgExposure.meanLum})`);
		pushGrade(gLowContrast, `opg_low_contrast=${opgExposure.dynamicRangeP95P25}`);
	}
	if (!confidenceHonestyAudit.ok) {
		failReasons.push(`honesty=${confidenceHonestyAudit.violations.join("+")}`);
	}
	if (missingFrontMarkers && !honestyViolations.includes("missing_anterior_markers_confident")) {
		failReasons.push("missing_anterior_markers");
	}
	pushGrade(gPhantoms, `phantom_markers=${phantomMarkersMm.length}`);

	return {
		thresholds,
		totalArcLengthMm: roundN(totalLen, 2),
		anteriorUnexplainedToothMassRatio,
		anteriorUnexplainedBoneRatio,
		anteriorSignedRadialErrMm: antRad.medianErrMm,
		anteriorRadialSampleCount: antRad.sampleCount,
		lateralLeftSignedRadialErrMm,
		lateralRightSignedRadialErrMm,
		lateralSignedRadialErrMm,
		midArchAirCrossingMm: airCross.maxAllMm,
		solidMidArchAirCrossingMm: airCross.maxSolidMm,
		anteriorChordCurvatureRatio,
		posteriorRamusIntrusionMm,
		ramusMarkerCount,
		distalToothLossMmLeft,
		distalToothLossMmRight,
		spineMinDistMm: spineInfo.spineMinDistMm,
		opgDistalMarginLeftMm: opgMargins ? opgMargins.marginLeftMm : null,
		opgDistalMarginRightMm: opgMargins ? opgMargins.marginRightMm : null,
		opgDentalSharpnessSweep: sharpnessSweep,
		opgSeamGradientRatio: opgSeam && (opgSeam.leftRatio !== null || opgSeam.rightRatio !== null) ? opgSeam.ratio : null,
		opgSeamGradientLeftRatio: opgSeam ? opgSeam.leftRatio : null,
		opgSeamGradientRightRatio: opgSeam ? opgSeam.rightRatio : null,
		opgWhiteClippedRatio: opgExposure ? opgExposure.whiteClippedRatio : null,
		opgBlackClippedRatio: opgExposure ? opgExposure.blackClippedRatio : null,
		opgBandMeanLum: opgExposure ? opgExposure.meanLum : null,
		opgBandDynamicRangeP95P25: opgExposure ? opgExposure.dynamicRangeP95P25 : null,
		confidenceHonestyAudit,
		grades,
		overallGrade: worstGrade(...Object.values(grades)),
		failReasons,
		warnReasons,
		diagnostics: {
			anteriorUnit: { x: roundN(antUnit.x, 4), y: roundN(antUnit.y, 4) },
			unexplainedPointsMm: antMass.unexplainedPointsMm,
			airCrossingSegmentsMm: airCross.segments,
			ramusMarkersMm,
			ramusTailPointsMm,
			distalMissedPointsMm,
			phantomMarkersMm,
			spineZoneMm: spineInfo.spineZoneMm,
			spineDetected: spineInfo.spineDetected,
			opgSeamColLeftPx: opgSeam ? opgSeam.seamColLeftPx : null,
			opgSeamColRightPx: opgSeam ? opgSeam.seamColRightPx : null,
			opgToothColLeftPx: opgMargins ? opgMargins.toothColLeftPx : null,
			opgToothColRightPx: opgMargins ? opgMargins.toothColRightPx : null,
		},
	};
}

export function toBaselineSnapshot(id: string, report: ArchQualityReport): ArchQualityBaselineSnapshot {
	return {
		id,
		overallGrade: report.overallGrade,
		anteriorUnexplainedToothMassRatio: report.anteriorUnexplainedToothMassRatio,
		anteriorSignedRadialErrMm: report.anteriorSignedRadialErrMm,
		lateralSignedRadialErrMm: report.lateralSignedRadialErrMm,
		midArchAirCrossingMm: report.midArchAirCrossingMm,
		anteriorChordCurvatureRatio: report.anteriorChordCurvatureRatio,
		posteriorRamusIntrusionMm: report.posteriorRamusIntrusionMm,
		ramusMarkerCount: report.ramusMarkerCount,
		distalToothLossMmLeft: report.distalToothLossMmLeft,
		distalToothLossMmRight: report.distalToothLossMmRight,
		spineMinDistMm: report.spineMinDistMm,
		opgDistalMarginLeftMm: report.opgDistalMarginLeftMm,
		opgDistalMarginRightMm: report.opgDistalMarginRightMm,
		opgSeamGradientRatio: report.opgSeamGradientRatio,
		confidenceHonestyOk: report.confidenceHonestyAudit.ok,
	};
}

/** Compares current metrics against a baseline snapshot and flags regressions & improvements. */
export function computeArchQualityDiff(
	baseline: readonly ArchQualityBaselineSnapshot[],
	current: readonly ArchQualityBaselineSnapshot[],
): ArchQualityDiffEntry[] {
	const baseMap = new Map<string, ArchQualityBaselineSnapshot>();
	for (const b of baseline) baseMap.set(b.id, b);
	const diffs: ArchQualityDiffEntry[] = [];

	const cmpLowerBetter = (id: string, metric: string, before: number | null, after: number | null, tol: number) => {
		if (before === null || after === null || Math.abs(after - before) <= tol) return;
		diffs.push({
			id,
			metric,
			before,
			after,
			direction: after < before ? "improved" : "regressed",
		});
	};
	const cmpHigherBetter = (id: string, metric: string, before: number | null, after: number | null, tol: number) => {
		if (before === null || after === null || Math.abs(after - before) <= tol) return;
		diffs.push({
			id,
			metric,
			before,
			after,
			direction: after > before ? "improved" : "regressed",
		});
	};
	const gradeRank = (g: ArchMetricGrade): number => (g === "pass" ? 0 : g === "warn" ? 1 : 2);

	for (const cur of current) {
		const prev = baseMap.get(cur.id);
		if (!prev) continue;
		if (prev.overallGrade !== cur.overallGrade) {
			diffs.push({
				id: cur.id,
				metric: "overallGrade",
				before: prev.overallGrade,
				after: cur.overallGrade,
				direction: gradeRank(cur.overallGrade) < gradeRank(prev.overallGrade) ? "improved" : "regressed",
			});
		}
		if (prev.confidenceHonestyOk !== cur.confidenceHonestyOk) {
			diffs.push({
				id: cur.id,
				metric: "confidenceHonestyOk",
				before: prev.confidenceHonestyOk,
				after: cur.confidenceHonestyOk,
				direction: cur.confidenceHonestyOk ? "improved" : "regressed",
			});
		}
		cmpLowerBetter(cur.id, "anteriorUnexplainedToothMassRatio", prev.anteriorUnexplainedToothMassRatio, cur.anteriorUnexplainedToothMassRatio, 0.02);
		cmpLowerBetter(cur.id, "absAnteriorSignedRadialErrMm", Math.abs(prev.anteriorSignedRadialErrMm), Math.abs(cur.anteriorSignedRadialErrMm), 0.3);
		cmpLowerBetter(cur.id, "absLateralSignedRadialErrMm", Math.abs(prev.lateralSignedRadialErrMm), Math.abs(cur.lateralSignedRadialErrMm), 0.3);
		cmpLowerBetter(cur.id, "midArchAirCrossingMm", prev.midArchAirCrossingMm, cur.midArchAirCrossingMm, 0.5);
		cmpHigherBetter(cur.id, "anteriorChordCurvatureRatio", prev.anteriorChordCurvatureRatio, cur.anteriorChordCurvatureRatio, 0.03);
		cmpLowerBetter(cur.id, "posteriorRamusIntrusionMm", prev.posteriorRamusIntrusionMm, cur.posteriorRamusIntrusionMm, 0.5);
		cmpLowerBetter(cur.id, "ramusMarkerCount", prev.ramusMarkerCount, cur.ramusMarkerCount, 0);
		cmpLowerBetter(cur.id, "distalToothLossMmLeft", prev.distalToothLossMmLeft, cur.distalToothLossMmLeft, 0.5);
		cmpLowerBetter(cur.id, "distalToothLossMmRight", prev.distalToothLossMmRight, cur.distalToothLossMmRight, 0.5);
		cmpHigherBetter(cur.id, "spineMinDistMm", prev.spineMinDistMm, cur.spineMinDistMm, 0.5);
		cmpHigherBetter(cur.id, "opgDistalMarginLeftMm", prev.opgDistalMarginLeftMm, cur.opgDistalMarginLeftMm, 0.5);
		cmpHigherBetter(cur.id, "opgDistalMarginRightMm", prev.opgDistalMarginRightMm, cur.opgDistalMarginRightMm, 0.5);
		cmpLowerBetter(cur.id, "opgSeamGradientRatio", prev.opgSeamGradientRatio, cur.opgSeamGradientRatio, 0.15);
	}
	return diffs;
}
