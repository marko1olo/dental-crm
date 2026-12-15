/**
 * DENTE CRM — CBCT Adaptive Bone Ridge Tails Tracer
 * Standards: DICOM Part 3, Misch CE, Mandate 8b (<= 120 lines).
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { AxialMIPSlab } from "../cbctAutoArchTypes";
import type { DentalArchAnchor } from "../dentalCurveEngine";
import { sampleMipHUContinuous } from "./axialMipExtractor";

/** Traces cortical bone center for retromolar / ascending ramus extensions from DICOM HU. */
export function traceAdaptiveBoneRidgeTails(
	mip: AxialMIPSlab,
	anchors: readonly DentalArchAnchor[],
	extendMm: number,
	anteriorSignY: -1 | 1 = -1,
): { rightExt: Point2D[]; leftExt: Point2D[] } {
	if (extendMm <= 0 || !anchors || anchors.length < 2) return { rightExt: [], leftExt: [] };

	const fovMinX = mip.originMm.x;
	const fovMaxX = mip.originMm.x + Math.max(0, mip.width - 1) * (mip.spacingMm.x || 0.25);
	const fovMinY = mip.originMm.y;
	const fovMaxY = mip.originMm.y + Math.max(0, mip.height - 1) * (mip.spacingMm.y || 0.25);
	const posteriorDirY = -anteriorSignY;

	const findBoneCenter = (yMm: number, isRight: boolean, prevX: number): Point2D => {
		const clampedY = Math.max(fovMinY + 2, Math.min(fovMaxY - 2, yMm));
		let sumW = 0, sumWX = 0, minX = 0, maxX = 0, found = false;
		const searchStart = prevX - (isRight ? -4.0 : 4.0);
		const searchEnd = isRight ? prevX - 18.0 : prevX + 18.0;
		const step = isRight ? -0.5 : 0.5;
		const steps = Math.abs(Math.round((searchEnd - searchStart) / step));

		for (let i = 0; i <= steps; i++) {
			const x = searchStart + i * step;
			if (x < fovMinX + 1 || x > fovMaxX - 1) continue;
			const hu = sampleMipHUContinuous(mip, x, clampedY);
			if (hu >= 420) {
				const w = hu - 350;
				sumW += w;
				sumWX += w * x;
				if (!found) { minX = x; found = true; }
				maxX = x;
			}
		}
		if (found && sumW > 0) return { x: Number(((minX + maxX) / 2.0).toFixed(2)), y: Number(clampedY.toFixed(2)) };
		return { x: Number((isRight ? prevX - 1.5 : prevX + 1.5).toFixed(2)), y: Number(clampedY.toFixed(2)) };
	};

	const firstAnchor = anchors[0];
	const lastAnchor = anchors[anchors.length - 1];
	if (!firstAnchor || !lastAnchor) return { rightExt: [], leftExt: [] };
	const rightAnch = firstAnchor.positionMm;
	const leftAnch = lastAnchor.positionMm;
	const nSteps = 3;
	const stepMm = extendMm / nSteps;
	const rightPts: Point2D[] = [];
	const leftPts: Point2D[] = [];
	let prevRightX = rightAnch.x;
	let prevLeftX = leftAnch.x;

	for (let i = 1; i <= nSteps; i++) {
		const ptR = findBoneCenter(rightAnch.y + posteriorDirY * i * stepMm, true, prevRightX);
		rightPts.push(ptR);
		prevRightX = ptR.x;
		const ptL = findBoneCenter(leftAnch.y + posteriorDirY * i * stepMm, false, prevLeftX);
		leftPts.push(ptL);
		prevLeftX = ptL.x;
	}

	return { rightExt: rightPts.reverse(), leftExt: leftPts };
}
