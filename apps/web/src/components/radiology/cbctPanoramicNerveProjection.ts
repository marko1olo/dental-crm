/**
 * DENTE CRM — Mandibular Nerve (IAN) 3D to Panoramic Projection Engine
 * Projects a 3D mandibular nerve (IAN) spline onto panoramic unfolded radiograph coordinates
 * with an exact 2.0 mm safety buffer corridor envelope.
 * Standards: DICOM Part 3, Mandate 8b (<= 200 lines).
 */

import {
	type Point2D,
	type Point3D,
	calculateSplineLength3DMm,
	MANDIBULAR_NERVE_SAFETY_MARGIN_MM,
} from "./cbctCaliperNerveMath";
import {
	type DentalArchCurve,
} from "./cbctArchSplineMath";
import {
	resolvePanoProjectionContext,
	world3DToPanoNorm,
	type PanoArchGeometry,
} from "./cbctCoordinateMath";

export interface Projected3DNervePoint {
	readonly x: number; // Horizontal column (px) on panorama
	readonly y: number; // Vertical row (px) on panorama
	readonly zMm: number; // Original Z coordinate in physical mm
	readonly distanceAlongArchMm: number; // Arc length (mm) along dental spline
	readonly lateralDistanceMm: number; // Perpendicular distance (mm) to dental arch spline
	readonly isInsideFocalTrough: boolean; // True if within focal trough thickness
}

export interface Projected3DNerveResult {
	readonly projectedPoints: readonly Projected3DNervePoint[];
	readonly safetyCorridorUpper: readonly Point2D[];
	readonly safetyCorridorLower: readonly Point2D[];
	readonly safetyCorridorPolygon: readonly Point2D[];
	readonly safetyMarginMm: number; // 2.0 mm
	readonly canalDiameterMm: number; // 2.8 mm
	readonly safetyBufferPx: number; // Vertical safety corridor buffer in pixels
	readonly isVisibleOnPanorama: boolean;
	readonly totalLengthMm: number; // 3D length of the nerve in mm
}

export interface Project3DNerveOptions {
	readonly heightMm?: number; // Panoramic vertical field of view in mm (default 74.0 mm)
	readonly centerZMm?: number; // Center of panoramic vertical field of view in mm
	readonly safetyMarginMm?: number; // Safety buffer in mm (default 2.0 mm)
	readonly canalDiameterMm?: number; // Canal diameter in mm (default 2.8 mm)
	readonly archGeometry?: PanoArchGeometry | undefined;
	readonly opgSplinePointsMm?: readonly Point2D[] | undefined;
	readonly opgArcLengthMm?: number | undefined;
	readonly opgStartExtendMm?: number | undefined;
}

/**
 * Projects a 3D mandibular nerve (IAN) spline onto panoramic unfolded radiograph coordinates
 * with an exact 2.0 mm safety buffer corridor envelope.
 */
export function project3DNerveToPanorama(
	interpolatedNerve3D: readonly Point3D[],
	archCurve: DentalArchCurve,
	panoWidthPx = 500,
	panoHeightPx = 220,
	options: Project3DNerveOptions = {},
): Projected3DNerveResult {
	const heightMm = options.heightMm ?? 38.0;
	const centerZMm = options.centerZMm ?? (archCurve.planeZMm ?? 0.0);
	const safetyMarginMm = options.safetyMarginMm ?? MANDIBULAR_NERVE_SAFETY_MARGIN_MM;
	const canalDiameterMm = options.canalDiameterMm ?? 2.8;

	if (interpolatedNerve3D.length === 0 || archCurve.splinePointsMm.length === 0 || panoWidthPx <= 0 || panoHeightPx <= 0) {
		return {
			projectedPoints: [],
			safetyCorridorUpper: [],
			safetyCorridorLower: [],
			safetyCorridorPolygon: [],
			safetyMarginMm,
			canalDiameterMm,
			safetyBufferPx: 0,
			isVisibleOnPanorama: false,
			totalLengthMm: 0,
		};
	}

	const projCtx = resolvePanoProjectionContext(
		archCurve,
		{
			widthPx: panoWidthPx,
			heightPx: panoHeightPx,
			heightMm,
			centerZMm,
			opgSplinePointsMm: options.opgSplinePointsMm,
			opgArcLengthMm: options.opgArcLengthMm,
			opgStartExtendMm: options.opgStartExtendMm,
		},
		archCurve.totalArcLengthMm,
	);
	const panoArchGeometry = options.archGeometry ?? projCtx.archGeometry;
	if (!panoArchGeometry) {
		return {
			projectedPoints: [],
			safetyCorridorUpper: [],
			safetyCorridorLower: [],
			safetyCorridorPolygon: [],
			safetyMarginMm,
			canalDiameterMm,
			safetyBufferPx: 0,
			isVisibleOnPanorama: false,
			totalLengthMm: 0,
		};
	}

	const startExtendMm = options.archGeometry ? 0 : projCtx.startExtendMm;
	const hasOffsetFallback = !options.archGeometry && projCtx.hasOffsetFallback;
	const totalLengthMm = options.archGeometry
		? (options.archGeometry.totalArcLengthMm || 100.0)
		: projCtx.totalArcLengthMm;
	const effectiveHeightMm = panoArchGeometry.heightMm > 0 ? panoArchGeometry.heightMm : heightMm;
	const effectiveCenterZMm = panoArchGeometry.centerZMm;
	const denomW = Math.max(1, panoWidthPx - 1);
	const zTopMm = effectiveCenterZMm + effectiveHeightMm / 2.0;
	const pxPerMmY = panoHeightPx / effectiveHeightMm;
	const pxPerMmX = denomW / totalLengthMm;
	const safetyBufferPx = Number((safetyMarginMm * pxPerMmY).toFixed(2));
	const halfFocalTroughMm = (archCurve.focalTroughThicknessMm ?? 12.0) / 2.0;

	const projectedPoints: Projected3DNervePoint[] = [];

	for (const pt of interpolatedNerve3D) {
		const mapped = world3DToPanoNorm(
			{ xMm: pt.x, yMm: pt.y, zMm: pt.z },
			panoArchGeometry,
		);
		const bestArcDistMm = startExtendMm > 0 ? mapped.arcLengthMm + startExtendMm : mapped.arcLengthMm;
		const minDistance = Math.abs(mapped.normalOffsetMm);
		const ratio = hasOffsetFallback
			? (totalLengthMm > 0 ? Math.max(0, Math.min(1, bestArcDistMm / totalLengthMm)) : 0)
			: Math.max(0, Math.min(1, mapped.uNorm / 1000));
		const panoX = Number((ratio * denomW).toFixed(2));
		const rawPanoY = ((zTopMm - (pt.z - mapped.zOffsetMm)) / effectiveHeightMm) * panoHeightPx;
		const panoY = Number(rawPanoY.toFixed(2));

		projectedPoints.push({
			x: panoX,
			y: panoY,
			zMm: pt.z,
			distanceAlongArchMm: Number(bestArcDistMm.toFixed(2)),
			lateralDistanceMm: Number(minDistance.toFixed(2)),
			isInsideFocalTrough: minDistance <= halfFocalTroughMm,
		});
	}

	const safetyCorridorUpper: Point2D[] = [];
	const safetyCorridorLower: Point2D[] = [];
	const nPts = projectedPoints.length;

	for (let i = 0; i < nPts; i++) {
		const cur = projectedPoints[i];
		if (!cur) continue;
		let tx = 0;
		let ty = 0;

		if (nPts === 1) {
			tx = 1;
			ty = 0;
		} else if (i === 0) {
			const next = projectedPoints[1];
			if (next) {
				tx = next.x - cur.x;
				ty = next.y - cur.y;
			}
		} else if (i === nPts - 1) {
			const prev = projectedPoints[i - 1];
			if (prev) {
				tx = cur.x - prev.x;
				ty = cur.y - prev.y;
			}
		} else {
			const prev = projectedPoints[i - 1];
			const next = projectedPoints[i + 1];
			if (prev && next) {
				tx = next.x - prev.x;
				ty = next.y - prev.y;
			}
		}

		const len = Math.hypot(tx, ty) || 1.0;
		const nx = -ty / len;
		const ny = tx / len;

		const offX = nx * (safetyMarginMm * pxPerMmX);
		const offY = ny * (safetyMarginMm * pxPerMmY);

		safetyCorridorUpper.push({
			x: Number((cur.x + offX).toFixed(2)),
			y: Number((cur.y + offY).toFixed(2)),
		});
		safetyCorridorLower.push({
			x: Number((cur.x - offX).toFixed(2)),
			y: Number((cur.y - offY).toFixed(2)),
		});
	}

	const safetyCorridorPolygon: Point2D[] = [
		...safetyCorridorUpper,
		...safetyCorridorLower.slice().reverse(),
	];

	const total3DLength = calculateSplineLength3DMm([...interpolatedNerve3D]);

	return {
		projectedPoints,
		safetyCorridorUpper,
		safetyCorridorLower,
		safetyCorridorPolygon,
		safetyMarginMm,
		canalDiameterMm,
		safetyBufferPx,
		isVisibleOnPanorama: projectedPoints.some((p) => p.isInsideFocalTrough),
		totalLengthMm: total3DLength,
	};
}
