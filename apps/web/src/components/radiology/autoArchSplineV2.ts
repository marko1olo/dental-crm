/**
 * DENTE CRM — 0-ML Auto-Arch Spline v2 (4 Jaw Geometries incl. Fully Edentulous / Atrophic)
 * Uses unified affine `calibrateVolumeFromCbct` SSOT (eliminates dual-calibrator conflict)
 * and single-pass `detectAnteriorSignY` sharing (zero duplicate axial MIP extractions).
 */

export {
	smoothMasked1D,
	applyFrontArchFade,
	sampleCentripetalCatmullRomArch,
} from "./archSpline/cbctArchCatmullRomSpline";

import { CANONICAL_CBCT_SETTINGS } from "./cbctLutMath";
import type { CbctVoxelVolume } from "./cbctMprMath";
import type { Point2D } from "./cbctCaliperNerveMath";
import { autoDetectDentalArch } from "./cbctAutoArchEngine";
import {
	buildDentalArchCurve,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	DEFAULT_MAXILLARY_ARCH_ANCHORS,
	type DentalArchAnchor,
	type DentalArchCurve,
} from "./dentalCurveEngine";
import {
	calibrateIntraVolumeHu,
	type IntraVolumeHuCalibrationReport,
} from "./cbctIntraVolumeHuCalibrator";
import { applyHuCalibration, type CbctHuCalibrationResult } from "@dental/shared/radiology";
import { calibrateVolumeFromCbct } from "./cbctAutoArchTypes";
import { detectAnteriorSignY } from "./autoArch/archOrientationAndFit";
import { extractAxialMIPSlab } from "./autoArch/axialMipExtractor";

export type ArchFormGeometry4 = "ovoid" | "tapered_v" | "square_u" | "edentulous_atrophic";

export interface AutoArchSplineV2Result {
	readonly archCurve: DentalArchCurve;
	readonly geometry4: ArchFormGeometry4;
	readonly isEdentulousAtrophic: boolean;
	readonly spineFilteredRatio: number;
	readonly bSplineControlPoints: readonly Point2D[];
	readonly huCalibration: IntraVolumeHuCalibrationReport;
}

/** Evaluates a uniform clamped cubic B-spline through jaw ridge control points. */
export function sampleCubicBSplineArch(
	controlPoints: readonly Point2D[],
	samplesPerSegment = 8,
): Point2D[] {
	if (controlPoints.length < 4) {
		return controlPoints.map((p) => ({ x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) }));
	}
	const first = controlPoints[0];
	const last = controlPoints[controlPoints.length - 1];
	if (!first || !last) return [];
	const padded: Point2D[] = [first, first, ...controlPoints, last, last];
	const out: Point2D[] = [];
	for (let i = 0; i <= padded.length - 4; i++) {
		const p0 = padded[i];
		const p1 = padded[i + 1];
		const p2 = padded[i + 2];
		const p3 = padded[i + 3];
		if (!p0 || !p1 || !p2 || !p3) continue;
		for (let s = 0; s < samplesPerSegment; s++) {
			const t = s / samplesPerSegment;
			const t2 = t * t;
			const t3 = t2 * t;
			const b0 = ((1 - t) * (1 - t) * (1 - t)) / 6;
			const b1 = (3 * t3 - 6 * t2 + 4) / 6;
			const b2 = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6;
			const b3 = t3 / 6;
			out.push({
				x: Number((b0 * p0.x + b1 * p1.x + b2 * p2.x + b3 * p3.x).toFixed(2)),
				y: Number((b0 * p0.y + b1 * p1.y + b2 * p2.y + b3 * p3.y).toFixed(2)),
			});
		}
	}
	out.push({ x: Number(last.x.toFixed(2)), y: Number(last.y.toFixed(2)) });
	return out;
}

/** Classifies jaw arch morphology into 4 clinical geometries from real detected ridge/tooth points. */
export function classifyArchFormGeometry4(params: {
	readonly archPoints: readonly Point2D[];
	readonly isEdentulous: boolean;
}): ArchFormGeometry4 {
	if (params.isEdentulous) return "edentulous_atrophic";
	const pts = params.archPoints;
	if (pts.length < 5) return "ovoid";

	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const p of pts) {
		if (p.x < minX) minX = p.x;
		if (p.x > maxX) maxX = p.x;
		if (p.y < minY) minY = p.y;
		if (p.y > maxY) maxY = p.y;
	}

	const posteriorSpanX = Math.max(1, maxX - minX);
	const depthY = Math.max(1, maxY - minY);

	const targetY = minY + depthY * 0.35;
	const leftSide = pts.filter((p) => p.x <= (minX + maxX) * 0.5).sort((a, b) => a.y - b.y);
	const rightSide = pts.filter((p) => p.x >= (minX + maxX) * 0.5).sort((a, b) => a.y - b.y);

	const interpolateXAtY = (side: readonly Point2D[], yVal: number, fallback: number): number => {
		if (side.length === 0) return fallback;
		for (let i = 0; i < side.length - 1; i++) {
			const a = side[i];
			const b = side[i + 1];
			if (!a || !b) continue;
			if ((a.y <= yVal && b.y >= yVal) || (a.y >= yVal && b.y <= yVal)) {
				const dy = b.y - a.y;
				const t = Math.abs(dy) > 1e-6 ? (yVal - a.y) / dy : 0;
				return a.x + t * (b.x - a.x);
			}
		}
		return side[Math.floor(side.length / 2)]?.x ?? fallback;
	};

	const leftX = interpolateXAtY(leftSide, targetY, minX);
	const rightX = interpolateXAtY(rightSide, targetY, maxX);
	const anteriorSpanX = Math.max(0, rightX - leftX);
	const taperRatio = anteriorSpanX / posteriorSpanX;

	if (taperRatio < 0.52) return "tapered_v";
	if (taperRatio > 0.72) return "square_u";
	return "ovoid";
}

/**
 * Extracts 7..9 alveolar ridge control points for an edentulous/atrophic jaw
 * while filtering posterior cervical spine voxels strictly relative to the active
 * anterior/posterior orientation (`anteriorSignY`) and unified affine calibration.
 */
export function extractSpineFilteredRidgeControlPoints(
	volume: CbctVoxelVolume,
	centerZMm: number,
	huCalibration: IntraVolumeHuCalibrationReport,
	targetControlCount = 9,
	unifiedCalibration?: CbctHuCalibrationResult,
	precomputedAnteriorSignY?: -1 | 1,
): { readonly controlPoints: Point2D[]; readonly spineFilteredRatio: number } {
	const { width, height, depth } = volume.dimensions;
	const data = volume.data;
	if (!data || volume.isDisposed || width === 0 || height === 0 || depth === 0) {
		return { controlPoints: [], spineFilteredRatio: 0 };
	}

	const spX = volume.spacingMm.x || 0.25;
	const spY = volume.spacingMm.y || 0.25;
	const spZ = Math.abs(volume.spacingMm.z || 0.25);
	const centerZIdx = Math.max(0, Math.min(depth - 1, Math.round((centerZMm - volume.originMm.z) / spZ)));
	const slabHalfSlices = Math.max(1, Math.round(4.0 / spZ));
	const zMin = Math.max(0, centerZIdx - slabHalfSlices);
	const zMax = Math.min(depth - 1, centerZIdx + slabHalfSlices);

	// Reuse unified affine calibration (zero dual-calibrator conflict)
	const cal = unifiedCalibration ?? calibrateVolumeFromCbct(volume);
	const anteriorSignY: -1 | 1 =
		precomputedAnteriorSignY ??
		detectAnteriorSignY(
			extractAxialMIPSlab(volume, centerZMm, 8.0, "mip", {
				suppressMetalArtifacts: true,
				skipGlareMap: true,
				maxGridDim: 160,
				calibration: cal,
			}),
			cal,
		);

	const stepXY = Math.max(1, Math.ceil(Math.max(width, height) / 160));
	const spineYStart = Math.floor(height * 0.72);
	const spineYEnd = Math.ceil(height * 0.28);
	const spineXMin = Math.floor(width * 0.34);
	const spineXMax = Math.ceil(width * 0.66);

	const boneThresh = Math.max(
		180,
		unifiedCalibration ? cal.cancellousBoneThresholdHu * 0.85 : huCalibration.tOptCanonicalHu * 0.85,
	);
	const sliceVox = width * height;
	let totalBoneHits = 0;
	let filteredSpineHits = 0;
	const ridgePoints: Array<{ xMm: number; yMm: number; weight: number }> = [];

	for (let y = 0; y < height; y += stepXY) {
		for (let x = 0; x < width; x += stepXY) {
			let maxCanonical = -1000;
			for (let z = zMin; z <= zMax; z++) {
				const raw = data[z * sliceVox + y * width + x] ?? -1000;
				const canonical = Math.min(applyHuCalibration(raw, cal), cal.metalArtifactThresholdHu);
				if (canonical > maxCanonical) maxCanonical = canonical;
			}
			if (maxCanonical >= boneThresh) {
				totalBoneHits += 1;
				const inPosteriorSpineBand =
					anteriorSignY < 0 ? y > spineYStart : y < spineYEnd;
				if (inPosteriorSpineBand && x >= spineXMin && x <= spineXMax) {
					filteredSpineHits += 1;
					continue;
				}
				ridgePoints.push({
					xMm: volume.originMm.x + x * spX,
					yMm: volume.originMm.y + y * spY,
					weight: maxCanonical - boneThresh + 25,
				});
			}
		}
	}

	const spineFilteredRatio = totalBoneHits > 0 ? Number((filteredSpineHits / totalBoneHits).toFixed(3)) : 0;
	if (ridgePoints.length < 5) {
		return { controlPoints: [], spineFilteredRatio };
	}

	let sumW = 0;
	let sumX = 0;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const p of ridgePoints) {
		sumW += p.weight;
		sumX += p.xMm * p.weight;
		if (p.yMm < minY) minY = p.yMm;
		if (p.yMm > maxY) maxY = p.yMm;
	}
	const originX = sumW > 0 ? sumX / sumW : 0;
	const originY = anteriorSignY < 0 ? maxY + 4.0 : minY - 4.0;

	const binsCount = Math.max(7, Math.min(9, targetControlCount));
	const controlPoints: Point2D[] = [];
	const angleStart = anteriorSignY < 0 ? -Math.PI * 0.92 : Math.PI * 0.92;
	const angleEnd = anteriorSignY < 0 ? -Math.PI * 0.08 : Math.PI * 0.08;
	const angleStep = (angleEnd - angleStart) / binsCount;

	for (let b = 0; b < binsCount; b++) {
		const a0 = angleStart + b * angleStep;
		const a1 = a0 + angleStep;
		const aMin = Math.min(a0, a1);
		const aMax = Math.max(a0, a1);
		const binPts: Array<{ x: number; y: number; r: number; w: number }> = [];
		for (const p of ridgePoints) {
			const dx = p.xMm - originX;
			const dy = p.yMm - originY;
			const ang = Math.atan2(dy, dx);
			if (ang >= aMin && ang <= aMax) {
				binPts.push({ x: p.xMm, y: p.yMm, r: Math.hypot(dx, dy), w: p.weight });
			}
		}
		if (binPts.length === 0) continue;
		binPts.sort((p1, p2) => p1.r - p2.r);
		const medR = binPts[Math.floor(binPts.length * 0.5)]?.r ?? 0;
		let bw = 0;
		let bx = 0;
		let by = 0;
		for (const p of binPts) {
			if (Math.abs(p.r - medR) > 14.0) continue;
			bw += p.w;
			bx += p.x * p.w;
			by += p.y * p.w;
		}
		if (bw > 0) {
			controlPoints.push({
				x: Number((bx / bw).toFixed(2)),
				y: Number((by / bw).toFixed(2)),
			});
		}
	}

	return { controlPoints, spineFilteredRatio };
}

function buildCompatibilityHuReport(
	volume: CbctVoxelVolume,
	unified: CbctHuCalibrationResult | undefined,
): IntraVolumeHuCalibrationReport {
	if (!unified) return calibrateIntraVolumeHu(volume);
	return {
		scaleShiftHu: -unified.shiftOffsetHu,
		shiftOffsetHu: unified.shiftOffsetHu,
		tOptRawHu: unified.cancellousBoneThresholdHu - unified.shiftOffsetHu,
		tOptCanonicalHu: unified.cancellousBoneThresholdHu,
		airPeakRawHu: unified.airPeakHu - unified.shiftOffsetHu,
		softTissuePeakRawHu: unified.softTissuePeakHu - unified.shiftOffsetHu,
		corticalBoneThresholdHu: unified.corticalBoneThresholdHu,
		metalStreakClampHu: Math.min(2800, unified.metalArtifactThresholdHu),
		histogramBins: 256,
		sampleCount: 12000,
	};
}

/**
 * Full 0-ML Auto-Arch v2 entry point sharing unified affine HU calibration and
 * avoiding redundant full-volume MIP scans / calibration passes.
 */
export function detectAutoArchSplineV2(
	volume: CbctVoxelVolume,
	jawType: "mandible" | "maxilla" = "mandible",
	focalTroughThicknessMm = CANONICAL_CBCT_SETTINGS.panoThicknessMm,
	extendRetromolarMm = 0,
): AutoArchSplineV2Result {
	const archCurve = autoDetectDentalArch(volume, jawType, focalTroughThicknessMm, extendRetromolarMm);
	const unifiedCal = archCurve.huCalibration;
	const huCalibration = buildCompatibilityHuReport(volume, unifiedCal);
	const isEdentulous = Boolean(archCurve.isEdentulous);

	const fallbackCtrl = archCurve.anchors
		.filter((_, idx) => idx % 2 === 0 || idx === archCurve.anchors.length - 1)
		.slice(0, 9)
		.map((a) => ({ x: a.positionMm.x, y: a.positionMm.y }));

	// Only run spine-filtered polar ridge re-extraction when the arch is actually edentulous/atrophic!
	// Avoids wasted full-slab scan on dentate volumes while preserving exact spine filtering telemetry.
	let ridgeCtrl: Point2D[] = [];
	let spineFilteredRatio = 0;
	if (isEdentulous) {
		const aMid = archCurve.anchors[Math.floor(archCurve.anchors.length / 2)]?.positionMm;
		const aEnd = archCurve.anchors[0]?.positionMm;
		const inferredAntSign: -1 | 1 | undefined =
			aMid && aEnd && Math.abs(aMid.y - aEnd.y) > 4.0
				? aMid.y > aEnd.y
					? 1
					: -1
				: undefined;
		const extracted = extractSpineFilteredRidgeControlPoints(
			volume,
			archCurve.planeZMm ?? archCurve.centerZMm ?? 0,
			huCalibration,
			9,
			unifiedCal,
			inferredAntSign,
		);
		ridgeCtrl = extracted.controlPoints;
		spineFilteredRatio = extracted.spineFilteredRatio;
	}

	const rawBSplinePts = ridgeCtrl.length >= 7 ? sampleCubicBSplineArch(ridgeCtrl, 6) : [];
	let ridgeBSplineLen = 0;
	for (let i = 1; i < rawBSplinePts.length; i++) {
		const a = rawBSplinePts[i - 1];
		const b = rawBSplinePts[i];
		if (a && b) ridgeBSplineLen += Math.hypot(b.x - a.x, b.y - a.y);
	}
	const isRidgeCtrlSane =
		ridgeCtrl.length >= 7 &&
		ridgeBSplineLen >= 50 &&
		ridgeBSplineLen <= Math.max(150, archCurve.totalArcLengthMm * 1.28) &&
		(() => {
			let errSum = 0;
			for (const cp of ridgeCtrl) {
				let bestD = Number.POSITIVE_INFINITY;
				for (const sp of archCurve.splinePointsMm) {
					const d = Math.hypot(cp.x - sp.x, cp.y - sp.y);
					if (d < bestD) bestD = d;
				}
				errSum += bestD;
			}
			return errSum / ridgeCtrl.length <= 4.5;
		})();

	const useSpineFilteredEdentulous = isEdentulous && isRidgeCtrlSane;
	const bSplineControlPoints = useSpineFilteredEdentulous ? ridgeCtrl : fallbackCtrl;

	let finalArchCurve = archCurve;
	if (useSpineFilteredEdentulous) {
		const bSplinePts = sampleCubicBSplineArch(bSplineControlPoints, 6);
		const templateAnchors =
			jawType === "maxilla" ? DEFAULT_MAXILLARY_ARCH_ANCHORS : DEFAULT_MANDIBULAR_ARCH_ANCHORS;
		const zMm = archCurve.planeZMm ?? archCurve.centerZMm ?? 0;
		const rebuiltAnchors: DentalArchAnchor[] = templateAnchors.map((tpl, idx) => {
			const frac = templateAnchors.length > 1 ? idx / (templateAnchors.length - 1) : 0.5;
			const ptIdx = Math.min(bSplinePts.length - 1, Math.round(frac * (bSplinePts.length - 1)));
			const pt = bSplinePts[ptIdx] ?? { x: tpl.positionMm.x, y: tpl.positionMm.y };
			return {
				...tpl,
				positionMm: { x: pt.x, y: pt.y },
				zMm,
			};
		});
		// Pass undefined for magneticControlPoints so they recompute cleanly from rebuiltAnchors!
		finalArchCurve = buildDentalArchCurve(
			rebuiltAnchors,
			jawType,
			focalTroughThicknessMm,
			zMm,
			extendRetromolarMm,
			undefined,
			undefined,
			{
				jawGeometryClass: archCurve.jawGeometryClass,
				fovSizeTier: archCurve.fovSizeTier,
				anatomicalSpan: archCurve.anatomicalSpan,
				jawPresence: archCurve.jawPresence,
				recommendedStrategy: archCurve.recommendedStrategy,
				effWidthMm: archCurve.effWidthMm,
				effApMm: archCurve.effApMm,
				effHeightZMm: archCurve.effHeightZMm,
				isSmallFov: archCurve.isSmallFov,
				isPediatricSuspected: archCurve.isPediatricSuspected,
				isPartialFrontOnly: archCurve.isPartialFrontOnly,
				occlusalPlaneTilt: archCurve.occlusalPlaneTilt,
				huCalibration: archCurve.huCalibration,
				optimalTroughThicknessMm: archCurve.optimalTroughThicknessMm,
				isEdentulous: true,
				headAlignment: archCurve.headAlignment,
				dualJawTrough: archCurve.dualJawTrough,
			},
		);
	}

	const geometry4 = classifyArchFormGeometry4({
		archPoints: bSplineControlPoints.length >= 5 ? bSplineControlPoints : finalArchCurve.splinePointsMm,
		isEdentulous,
	});

	return {
		archCurve: finalArchCurve,
		geometry4,
		isEdentulousAtrophic: isEdentulous,
		spineFilteredRatio,
		bSplineControlPoints,
		huCalibration,
	};
}
