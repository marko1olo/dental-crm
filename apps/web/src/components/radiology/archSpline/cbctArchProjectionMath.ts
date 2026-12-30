import { CANONICAL_CBCT_SETTINGS } from "../cbctLutMath";
import type { Point2D } from "../cbctCaliperNerveMath";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type {
	CbctArchHeadAlignmentMeta,
	CbctDualJawTroughRecommendation,
	DentalArchAnchor,
	DentalArchCurve,
} from "./cbctArchSplineTypes";
import { DEFAULT_MANDIBULAR_ARCH_ANCHORS, DEFAULT_MAXILLARY_ARCH_ANCHORS } from "./cbctArchSplineTypes";
import { fitSmoothDentalArchSpline, calculateArchLengthMm } from "./cbctArchCatmullRomSpline";
import { remeasureArchCurveAdaptiveTrough } from "./cbctArchFocalTrough";
import {
	collapseToAdaptiveMagneticHandles,
	expandMagneticControlPointsTo16,
	type CbctAnatomicalSpan,
	type CbctArchFitStatus,
	type CbctArchStrategy,
	type CbctFovSizeTier,
	type CbctHuCalibrationResult,
	type CbctJawGeometryClass,
	type CbctJawPresence,
	type CbctOcclusalPlaneTilt,
	type MagneticArchControlPoint,
} from "@dental/shared/radiology";

export interface BuildDentalArchCurveExtras {
	readonly jawGeometryClass?: CbctJawGeometryClass | undefined;
	readonly fovSizeTier?: CbctFovSizeTier | undefined;
	readonly anatomicalSpan?: CbctAnatomicalSpan | undefined;
	readonly jawPresence?: CbctJawPresence | undefined;
	readonly recommendedStrategy?: CbctArchStrategy | undefined;
	readonly effWidthMm?: number | undefined;
	readonly effApMm?: number | undefined;
	readonly effHeightZMm?: number | undefined;
	readonly isSmallFov?: boolean | undefined;
	readonly isPediatricSuspected?: boolean | undefined;
	readonly isPartialFrontOnly?: boolean | undefined;
	readonly occlusalPlaneTilt?: CbctOcclusalPlaneTilt | undefined;
	readonly huCalibration?: CbctHuCalibrationResult | undefined;
	readonly magneticControlPoints?: readonly MagneticArchControlPoint[] | undefined;
	readonly optimalTroughThicknessMm?: number | undefined;
	readonly adaptiveTroughThicknessesMm?: readonly number[] | undefined;
	readonly isEdentulous?: boolean | undefined;
	readonly headAlignment?: CbctArchHeadAlignmentMeta | undefined;
	readonly dualJawTrough?: CbctDualJawTroughRecommendation | undefined;
	readonly archFitStatus?: CbctArchFitStatus | undefined;
	readonly archConfidence?: number | undefined;
	readonly metalOccludedFraction?: number | undefined;
	readonly archAbstainReasonsRu?: readonly string[] | undefined;
	readonly isManual?: boolean | undefined;
}

function preserveArchMetadata(
	archCurve: DentalArchCurve,
	overrideMagnetic?: readonly MagneticArchControlPoint[] | undefined,
): BuildDentalArchCurveExtras {
	return {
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
		...(overrideMagnetic !== undefined ? { magneticControlPoints: overrideMagnetic } : {}),
		optimalTroughThicknessMm: archCurve.optimalTroughThicknessMm,
		adaptiveTroughThicknessesMm: archCurve.adaptiveTroughThicknessesMm,
		isEdentulous: archCurve.isEdentulous,
		headAlignment: archCurve.headAlignment,
		dualJawTrough: archCurve.dualJawTrough,
		archFitStatus: archCurve.archFitStatus,
		archConfidence: archCurve.archConfidence,
		metalOccludedFraction: archCurve.metalOccludedFraction,
		archAbstainReasonsRu: archCurve.archAbstainReasonsRu,
		isManual: archCurve.isManual,
	};
}

/**
 * Projects an arbitrary 2D physical point onto the smooth arch spline curve.
 * Returns the closest point on the spline, arc-distance along the curve, and signed lateral offset.
 */
export function projectPointOntoArchSpline(
	pt: Point2D,
	spline: readonly Point2D[],
): { projectedPoint: Point2D; distanceAlongArchMm: number; lateralOffsetMm: number } {
	const firstPt = spline[0];
	if (!spline || spline.length === 0 || !firstPt) {
		return { projectedPoint: { ...pt }, distanceAlongArchMm: 0, lateralOffsetMm: 0 };
	}
	if (spline.length === 1) {
		return {
			projectedPoint: { ...firstPt },
			distanceAlongArchMm: 0,
			lateralOffsetMm: Math.hypot(pt.x - firstPt.x, pt.y - firstPt.y),
		};
	}

	let bestDistSq = Infinity;
	let bestPt: Point2D = firstPt;
	let bestArcDist = 0;
	let accumulatedDist = 0;

	for (let i = 0; i < spline.length - 1; i++) {
		const p0 = spline[i];
		const p1 = spline[i + 1];
		if (!p0 || !p1) continue;
		const segDx = p1.x - p0.x;
		const segDy = p1.y - p0.y;
		const segLen = Math.hypot(segDx, segDy);
		if (segLen < 1e-6) continue;

		const t = Math.max(0, Math.min(1, ((pt.x - p0.x) * segDx + (pt.y - p0.y) * segDy) / (segLen * segLen)));
		const projX = p0.x + t * segDx;
		const projY = p0.y + t * segDy;
		const distSq = (pt.x - projX) ** 2 + (pt.y - projY) ** 2;

		if (distSq < bestDistSq) {
			bestDistSq = distSq;
			bestPt = { x: Number(projX.toFixed(2)), y: Number(projY.toFixed(2)) };
			bestArcDist = accumulatedDist + t * segLen;
		}
		accumulatedDist += segLen;
	}

	return {
		projectedPoint: bestPt,
		distanceAlongArchMm: Number(bestArcDist.toFixed(2)),
		lateralOffsetMm: Number(Math.sqrt(bestDistSq).toFixed(2)),
	};
}

/** Builds a complete DentalArchCurve model from anchor points or an explicit smooth spline. */
export function buildDentalArchCurve(
	anchors: readonly DentalArchAnchor[],
	jawType: "mandible" | "maxilla" = "mandible",
	focalTroughThicknessMm = CANONICAL_CBCT_SETTINGS.panoThicknessMm,
	planeZMm?: number,
	extendRetromolarMm = 0,
	extraControlPoints?: { readonly rightExt?: readonly Point2D[]; readonly leftExt?: readonly Point2D[] },
	explicitSpline?: readonly Point2D[],
	v2Extras?: BuildDentalArchCurveExtras,
): DentalArchCurve {
	const spline = explicitSpline && explicitSpline.length >= 2
		? [...explicitSpline]
		: fitSmoothDentalArchSpline(anchors, 8, extendRetromolarMm, extraControlPoints);
	const totalLength = calculateArchLengthMm(spline);
	const magneticPoints =
		v2Extras?.magneticControlPoints ??
		collapseToAdaptiveMagneticHandles(
			anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
			{
				jawType,
				fovSizeTier: v2Extras?.fovSizeTier,
				anatomicalSpan: v2Extras?.anatomicalSpan,
				isEdentulous: v2Extras?.isEdentulous,
			},
		);

	return {
		id: `arch-${jawType}-${Date.now()}`,
		jawType,
		anchors,
		splinePointsMm: spline,
		totalArcLengthMm: totalLength,
		focalTroughThicknessMm,
		...(typeof planeZMm === "number" && Number.isFinite(planeZMm) ? { planeZMm } : {}),
		...(v2Extras?.jawGeometryClass ? { jawGeometryClass: v2Extras.jawGeometryClass } : {}),
		...(v2Extras?.fovSizeTier ? { fovSizeTier: v2Extras.fovSizeTier } : {}),
		...(v2Extras?.anatomicalSpan ? { anatomicalSpan: v2Extras.anatomicalSpan } : {}),
		...(v2Extras?.jawPresence ? { jawPresence: v2Extras.jawPresence } : {}),
		...(v2Extras?.recommendedStrategy ? { recommendedStrategy: v2Extras.recommendedStrategy } : {}),
		...(v2Extras?.effWidthMm !== undefined ? { effWidthMm: v2Extras.effWidthMm } : {}),
		...(v2Extras?.effApMm !== undefined ? { effApMm: v2Extras.effApMm } : {}),
		...(v2Extras?.effHeightZMm !== undefined ? { effHeightZMm: v2Extras.effHeightZMm } : {}),
		...(v2Extras?.isSmallFov !== undefined ? { isSmallFov: v2Extras.isSmallFov } : {}),
		...(v2Extras?.isPediatricSuspected !== undefined ? { isPediatricSuspected: v2Extras.isPediatricSuspected } : {}),
		...(v2Extras?.isPartialFrontOnly !== undefined ? { isPartialFrontOnly: v2Extras.isPartialFrontOnly } : {}),
		...(v2Extras?.occlusalPlaneTilt ? { occlusalPlaneTilt: v2Extras.occlusalPlaneTilt } : {}),
		...(v2Extras?.huCalibration ? { huCalibration: v2Extras.huCalibration } : {}),
		...(magneticPoints.length > 0 ? { magneticControlPoints: magneticPoints } : {}),
		...(v2Extras?.optimalTroughThicknessMm !== undefined ? { optimalTroughThicknessMm: v2Extras.optimalTroughThicknessMm } : {}),
		...(v2Extras?.adaptiveTroughThicknessesMm && v2Extras.adaptiveTroughThicknessesMm.length > 0
			? { adaptiveTroughThicknessesMm: v2Extras.adaptiveTroughThicknessesMm }
			: {}),
		...(v2Extras?.isEdentulous !== undefined ? { isEdentulous: v2Extras.isEdentulous } : {}),
		...(v2Extras?.headAlignment ? { headAlignment: v2Extras.headAlignment } : {}),
		...(v2Extras?.dualJawTrough ? { dualJawTrough: v2Extras.dualJawTrough } : {}),
		...(v2Extras?.archFitStatus ? { archFitStatus: v2Extras.archFitStatus } : {}),
		...(v2Extras?.archConfidence !== undefined ? { archConfidence: v2Extras.archConfidence } : {}),
		...(v2Extras?.metalOccludedFraction !== undefined ? { metalOccludedFraction: v2Extras.metalOccludedFraction } : {}),
		...(v2Extras?.archAbstainReasonsRu && v2Extras.archAbstainReasonsRu.length > 0
			? { archAbstainReasonsRu: v2Extras.archAbstainReasonsRu }
			: {}),
		...(v2Extras?.isManual !== undefined ? { isManual: v2Extras.isManual } : {}),
	};
}

export function createDentalArchCurve(
	jawTypeOrAnchors: "mandible" | "maxilla" | readonly DentalArchAnchor[] = "mandible",
	jawType: "mandible" | "maxilla" = "mandible",
	focalTroughThicknessMm = CANONICAL_CBCT_SETTINGS.panoThicknessMm,
	planeZMm?: number,
): DentalArchCurve {
	if (typeof jawTypeOrAnchors === "string") {
		const anchors = jawTypeOrAnchors === "mandible" ? DEFAULT_MANDIBULAR_ARCH_ANCHORS : DEFAULT_MAXILLARY_ARCH_ANCHORS;
		return buildDentalArchCurve(anchors, jawTypeOrAnchors, focalTroughThicknessMm, planeZMm);
	}
	return buildDentalArchCurve(jawTypeOrAnchors, jawType, focalTroughThicknessMm, planeZMm);
}

/** Creates an honest cleared arch curve with zero stale measurements or cached calibration. */
export function createEmptyDentalArchCurve(
	jawType: "mandible" | "maxilla" = "mandible",
	focalTroughThicknessMm = CANONICAL_CBCT_SETTINGS.panoThicknessMm,
): DentalArchCurve {
	return {
		id: `arch-empty-${jawType}-${Date.now()}`,
		jawType,
		anchors: [],
		splinePointsMm: [],
		totalArcLengthMm: 0,
		focalTroughThicknessMm: Number.isFinite(focalTroughThicknessMm) && focalTroughThicknessMm > 0 ? focalTroughThicknessMm : CANONICAL_CBCT_SETTINGS.panoThicknessMm,
		isManual: true,
	};
}

/** Builds a manual clinician-drawn dental arch curve with `isManual: true` and zero phantom FDI labels. */
export function buildManualDentalArchCurveFromPoints(
	pointsMm: readonly Point2D[],
	jawType: "mandible" | "maxilla" = "mandible",
	options?: {
		readonly focalTroughThicknessMm?: number | undefined;
		readonly planeZMm?: number | undefined;
		readonly volume?: CbctVoxelVolume | null | undefined;
		readonly preserveManualThickness?: boolean | undefined;
	},
): DentalArchCurve {
	const deduped: Point2D[] = [];
	for (const pt of pointsMm) {
		if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
		const prev = deduped[deduped.length - 1];
		if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.5) continue;
		deduped.push({ x: Number(pt.x.toFixed(2)), y: Number(pt.y.toFixed(2)) });
	}
	const thickness =
		options?.focalTroughThicknessMm !== undefined &&
		Number.isFinite(options.focalTroughThicknessMm) &&
		options.focalTroughThicknessMm > 0
			? options.focalTroughThicknessMm
			: CANONICAL_CBCT_SETTINGS.panoThicknessMm;
	if (deduped.length === 0) {
		return createEmptyDentalArchCurve(jawType, thickness);
	}
	const anchors: DentalArchAnchor[] = deduped.map((pt, idx) => ({
		id: `manual-${idx + 1}`,
		toothFdi: `p-${idx + 1}`,
		labelRu: `Точка ${idx + 1}`,
		positionMm: pt,
		isQuadrantRight: idx < Math.floor(deduped.length / 2),
		...(typeof options?.planeZMm === "number" && Number.isFinite(options.planeZMm)
			? { zMm: Number(options.planeZMm.toFixed(2)) }
			: {}),
	}));
	const base = buildDentalArchCurve(
		anchors,
		jawType,
		thickness,
		options?.planeZMm,
		0,
		undefined,
		deduped.length === 1 ? [deduped[0] ?? { x: 0, y: 0 }] : undefined,
		{ isManual: true },
	);
	if (options?.volume && deduped.length >= 2) {
		return remeasureArchCurveAdaptiveTrough(base, options.volume, {
			zCenterMm: options.planeZMm,
			preserveManualThickness: options.preserveManualThickness,
			markManual: true,
		});
	}
	return base;
}

export interface UpdateArchAnchorOptions {
	readonly volume?: CbctVoxelVolume | null | undefined;
	readonly zCenterMm?: number | undefined;
	readonly preserveManualThickness?: boolean | undefined;
}

/** Updates physical 2D millimeter position (X, Y) of an anchor point while preserving ALL arch metadata. */
export function updateDentalArchAnchorPosition(
	archCurve: DentalArchCurve,
	anchorIndexOrFdiOrId: number | string,
	newPositionMm: Point2D & { readonly zMm?: number | undefined },
	remeasureOptions?: UpdateArchAnchorOptions,
): DentalArchCurve {
	let modified = false;
	const anchors = archCurve.anchors.map((anchor, idx) => {
		const isTarget =
			(typeof anchorIndexOrFdiOrId === "number" && idx === anchorIndexOrFdiOrId) ||
			anchor.id === String(anchorIndexOrFdiOrId) ||
			anchor.toothFdi === String(anchorIndexOrFdiOrId);
		if (isTarget) {
			modified = true;
			const zVal = "zMm" in newPositionMm ? newPositionMm.zMm : anchor.zMm;
			return {
				...anchor,
				positionMm: { x: Number(newPositionMm.x.toFixed(2)), y: Number(newPositionMm.y.toFixed(2)) },
				...(typeof zVal === "number" && Number.isFinite(zVal) ? { zMm: Number(zVal.toFixed(2)) } : {}),
			};
		}
		return anchor;
	});

	if (!modified) return archCurve;
	const updated = buildDentalArchCurve(
		anchors,
		archCurve.jawType,
		archCurve.focalTroughThicknessMm,
		archCurve.planeZMm,
		0,
		undefined,
		undefined,
		{ ...preserveArchMetadata(archCurve, undefined), isManual: true },
	);
	if (remeasureOptions?.volume) {
		return remeasureArchCurveAdaptiveTrough(updated, remeasureOptions.volume, {
			zCenterMm: remeasureOptions.zCenterMm,
			preserveManualThickness: remeasureOptions.preserveManualThickness,
			markManual: true,
		});
	}
	return updated;
}

/**
 * Updates one of the adaptive 2..5 magnetic control handles and smoothly redistributes
 * all underlying FDI anchors while preserving ALL arch metadata.
 */
export function updateMagneticArchControlPoint(
	archCurve: DentalArchCurve,
	magneticIndex: number,
	newPositionMm: Point2D,
	remeasureOptions?: UpdateArchAnchorOptions,
): DentalArchCurve {
	const baseHandles =
		archCurve.magneticControlPoints && archCurve.magneticControlPoints.length >= 2
			? archCurve.magneticControlPoints
			: collapseToAdaptiveMagneticHandles(
					archCurve.anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
					{
						jawType: archCurve.jawType,
						fovSizeTier: archCurve.fovSizeTier,
						anatomicalSpan: archCurve.anatomicalSpan,
						isEdentulous: archCurve.isEdentulous,
					},
				);
	if (magneticIndex < 0 || magneticIndex >= baseHandles.length) return archCurve;

	const updatedHandles = baseHandles.map((pt, idx) =>
		idx === magneticIndex
			? {
					...pt,
					xMm: Number(newPositionMm.x.toFixed(2)),
					yMm: Number(newPositionMm.y.toFixed(2)),
				}
			: pt,
	);
	const expanded16 = expandMagneticControlPointsTo16(updatedHandles);
	const updatedAnchors = archCurve.anchors.map((anchor, idx) => {
		const target = expanded16[Math.min(idx, expanded16.length - 1)];
		if (!target) return anchor;
		return {
			...anchor,
			positionMm: {
				x: Number(target.xMm.toFixed(2)),
				y: Number(target.yMm.toFixed(2)),
			},
		};
	});

	const updated = buildDentalArchCurve(
		updatedAnchors,
		archCurve.jawType,
		archCurve.focalTroughThicknessMm,
		archCurve.planeZMm,
		0,
		undefined,
		undefined,
		{ ...preserveArchMetadata(archCurve, updatedHandles), isManual: true },
	);
	if (remeasureOptions?.volume) {
		return remeasureArchCurveAdaptiveTrough(updated, remeasureOptions.volume, {
			zCenterMm: remeasureOptions.zCenterMm,
			preserveManualThickness: remeasureOptions.preserveManualThickness,
			markManual: true,
		});
	}
	return updated;
}
