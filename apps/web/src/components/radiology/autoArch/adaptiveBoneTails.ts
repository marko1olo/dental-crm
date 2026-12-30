/**
 * DENTE CRM — CBCT Adaptive Bone Ridge Tails Tracer
 * Uses head-aligned frame, real weighted bone centroid (`sumWX / sumW`),
 * local posterior tangent continuation with turn angle clamped <= 25 deg, and FOV bounds.
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { AxialMIPSlab, CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import type { DentalArchAnchor } from "../dentalCurveEngine";
import {
	headToWorldFrame,
	IDENTITY_ARCH_HEAD_FRAME,
	pickConnectedBandCenter,
	sampleHeadFrameBoneHu,
	worldToHeadFrame,
	type ArchHeadFrame,
} from "./archHeadFrame";

const MAX_TURN_RAD = (8 * Math.PI) / 180;
const MAX_LAT_RATIO = 0.25;
// tan(21°) = 0.384 <= 0.42: preserves real adult retromolar flare while blocking +45° cheek/ramus hooks.
const MAX_POST_FLARE_RAD = (21 * Math.PI) / 180;
const MIN_FULL_ARCH_HALF_U_MM = 32.8;

/** Traces cortical bone center for retromolar / ascending ramus extensions strictly in head frame. */
export function traceAdaptiveBoneRidgeTails(
	mip: AxialMIPSlab,
	anchors: readonly DentalArchAnchor[],
	extendMm: number,
	anteriorSignY: -1 | 1 = -1,
	headFrame: ArchHeadFrame = IDENTITY_ARCH_HEAD_FRAME,
	calibration?: CbctHuCalibrationResult,
): { rightExt: Point2D[]; leftExt: Point2D[] } {
	if (
		!Number.isFinite(extendMm) ||
		extendMm <= 0 ||
		!anchors ||
		anchors.length < 4 ||
		!mip ||
		mip.width <= 0 ||
		mip.height <= 0 ||
		!mip.data ||
		mip.data.length < mip.width * mip.height
	) {
		return { rightExt: [], leftExt: [] };
	}
	const spX = Number.isFinite(mip.spacingMm.x) && mip.spacingMm.x > 0 ? mip.spacingMm.x : 0.25;
	const spY = Number.isFinite(mip.spacingMm.y) && mip.spacingMm.y > 0 ? mip.spacingMm.y : 0.25;
	if (!Number.isFinite(mip.originMm.x) || !Number.isFinite(mip.originMm.y)) {
		return { rightExt: [], leftExt: [] };
	}

	const fovMinX = mip.originMm.x;
	const fovMaxX = mip.originMm.x + Math.max(0, mip.width - 1) * spX;
	const fovMinY = mip.originMm.y;
	const fovMaxY = mip.originMm.y + Math.max(0, mip.height - 1) * spY;
	const marginMm = 2.5;
	const posteriorDirV = -anteriorSignY;
	const rawCancellous = calibration?.cancellousBoneThresholdHu;
	const rawCortical = calibration?.corticalBoneThresholdHu;
	const rawMetal = calibration?.metalArtifactThresholdHu;
	const boneFloor = Math.max(320, rawCancellous !== undefined && Number.isFinite(rawCancellous) ? rawCancellous : 420);
	const corticalFallback = Math.max(520, rawCortical !== undefined && Number.isFinite(rawCortical) ? rawCortical : 650);
	const metalCap = Math.min(3500, Math.max(2800, rawMetal !== undefined && Number.isFinite(rawMetal) ? rawMetal : 2800));

	// Compute symmetric midline from central incisors & wing midpoint (avoids +2.7 mm skew from single tooth #31).
	const aRight = anchors[0];
	const aLeft = anchors[anchors.length - 1];
	const cIdxLo = Math.floor((anchors.length - 1) * 0.5);
	const cIdxHi = Math.floor(anchors.length * 0.5);
	const aMidLo = anchors[cIdxLo];
	const aMidHi = anchors[cIdxHi];
	const uRight = aRight ? worldToHeadFrame(headFrame, aRight.positionMm.x, aRight.positionMm.y).x : 0;
	const uLeft = aLeft ? worldToHeadFrame(headFrame, aLeft.positionMm.x, aLeft.positionMm.y).x : 0;
	const centralMidU = aMidLo && aMidHi
		? 0.5 * (
				worldToHeadFrame(headFrame, aMidLo.positionMm.x, aMidLo.positionMm.y).x +
				worldToHeadFrame(headFrame, aMidHi.positionMm.x, aMidHi.positionMm.y).x
		  )
		: 0;
	const wingMidU = 0.5 * (uRight + uLeft);
	const midlineU = Math.abs(wingMidU - centralMidU) <= 6.0 ? wingMidU : centralMidU;

	// Derive FOV- and arch-adaptive lateral half-width ceiling instead of fixed 32.8 mm adult cap.
	const c1 = worldToHeadFrame(headFrame, fovMinX, fovMinY);
	const c2 = worldToHeadFrame(headFrame, fovMaxX, fovMinY);
	const c3 = worldToHeadFrame(headFrame, fovMinX, fovMaxY);
	const c4 = worldToHeadFrame(headFrame, fovMaxX, fovMaxY);
	const hSpanU = Math.max(c1.x, c2.x, c3.x, c4.x) - Math.min(c1.x, c2.x, c3.x, c4.x);
	const archHalfU = Math.max(Math.abs(uRight - midlineU), Math.abs(uLeft - midlineU));
	const fovHalfRoomU = Math.max(MIN_FULL_ARCH_HALF_U_MM, hSpanU * 0.5 - marginMm);
	const maxHalfWidthU = Math.min(
		fovHalfRoomU,
		Math.max(
			MIN_FULL_ARCH_HALF_U_MM,
			archHalfU + extendMm * Math.sin(MAX_POST_FLARE_RAD) + 4.0,
			hSpanU * 0.36,
		),
	);

	const postBaseAngle = Math.atan2(posteriorDirV, 0);
	const maxPostFlareRad = MAX_POST_FLARE_RAD;

	const clampWorld = (wx: number, wy: number): Point2D => ({
		x: Number(Math.max(fovMinX + marginMm, Math.min(fovMaxX - marginMm, wx)).toFixed(2)),
		y: Number(Math.max(fovMinY + marginMm, Math.min(fovMaxY - marginMm, wy)).toFixed(2)),
	});

	const traceSide = (isRight: boolean): Point2D[] => {
		const endAnchor = isRight ? anchors[0] : anchors[anchors.length - 1];
		const prevAnchor = isRight ? anchors[Math.min(2, anchors.length - 1)] : anchors[Math.max(0, anchors.length - 3)];
		if (!endAnchor || !prevAnchor) return [];

		const hEnd = worldToHeadFrame(headFrame, endAnchor.positionMm.x, endAnchor.positionMm.y);
		const hPrev = worldToHeadFrame(headFrame, prevAnchor.positionMm.x, prevAnchor.positionMm.y);
		let dirU = hEnd.x - hPrev.x;
		let dirV = hEnd.y - hPrev.y;
		// Guarantee continuation retreats posteriorly along `-anteriorSignY` without flaring sideways into ramus!
		if (dirV * posteriorDirV < 0.35) {
			dirU = isRight ? -0.15 : 0.15;
			dirV = posteriorDirV;
		}
		const dirLen = Math.hypot(dirU, dirV) || 1;
		dirU /= dirLen;
		dirV /= dirLen;

		const nSteps = Math.max(2, Math.min(5, Math.ceil(extendMm / 3.5)));
		const stepMm = extendMm / nSteps;
		const maxLatStep = Math.min(1.2, stepMm * MAX_LAT_RATIO);
		const out: Point2D[] = [];
		let curU = hEnd.x;
		let curV = hEnd.y;
		let curAngle = Math.atan2(dirV, dirU);
		let initDiff = curAngle - postBaseAngle;
		while (initDiff > Math.PI) initDiff -= Math.PI * 2;
		while (initDiff < -Math.PI) initDiff += Math.PI * 2;
		curAngle = postBaseAngle + Math.max(-maxPostFlareRad, Math.min(maxPostFlareRad, initDiff));

		for (let i = 1; i <= nSteps; i++) {
			const nomU = curU + Math.cos(curAngle) * stepMm;
			const nomV = curV + Math.sin(curAngle) * stepMm;
			if (Math.abs(nomU - midlineU) > maxHalfWidthU) break;
			// Normal perpendicular to local tangent
			const nU = -Math.sin(curAngle);
			const nV = Math.cos(curAngle);

			const ds: number[] = [];
			const vals: number[] = [];
			for (let d = -3.5; d <= 3.5; d += 0.5) {
				const candU = nomU + d * nU;
				const candV = nomV + d * nV;
				if (Math.abs(candU - midlineU) > maxHalfWidthU) continue;
				const wPt = headToWorldFrame(headFrame, candU, candV);
				if (
					wPt.x < fovMinX + marginMm ||
					wPt.x > fovMaxX - marginMm ||
					wPt.y < fovMinY + marginMm ||
					wPt.y > fovMaxY - marginMm
				) {
					continue;
				}
				const hu = sampleHeadFrameBoneHu(mip, headFrame, candU, candV, metalCap, corticalFallback);
				ds.push(d);
				vals.push(hu);
			}

			// Connected-corridor check prevents jumping across dark cheek soft tissue onto the ascending ramus
			const pick = pickConnectedBandCenter(ds, vals, boneFloor, 0, 2.0, 2.5, 3.0);
			let nextU = nomU;
			let nextV = nomV;
			if (pick.found) {
				const latOffset = Math.max(-maxLatStep, Math.min(maxLatStep, pick.offset));
				nextU = nomU + latOffset * nU;
				nextV = nomV + latOffset * nV;
			} else {
				// No connected bone continuation ahead: stop gracefully instead of shooting into soft tissue/ramus
				break;
			}

			// Clamp angular turn <= 8 deg per step AND <= 21 deg total from posterior AP axis (blocks +45 deg cheek hooks)
			const rawAngle = Math.atan2(nextV - curV, nextU - curU);
			let delta = rawAngle - curAngle;
			while (delta > Math.PI) delta -= Math.PI * 2;
			while (delta < -Math.PI) delta += Math.PI * 2;
			const clampedDelta = Math.max(-MAX_TURN_RAD, Math.min(MAX_TURN_RAD, delta));
			curAngle += clampedDelta;
			let postDiff = curAngle - postBaseAngle;
			while (postDiff > Math.PI) postDiff -= Math.PI * 2;
			while (postDiff < -Math.PI) postDiff += Math.PI * 2;
			curAngle = postBaseAngle + Math.max(-maxPostFlareRad, Math.min(maxPostFlareRad, postDiff));

			// Prevent posterior tail from curling medially across oral airway toward cervical spine C1/C2
			const latStepOut = isRight ? -(Math.cos(curAngle) * stepMm) : Math.cos(curAngle) * stepMm;
			if (latStepOut < -0.25 * stepMm) {
				curAngle = postBaseAngle;
			}
			nextU = curU + Math.cos(curAngle) * stepMm;
			nextV = curV + Math.sin(curAngle) * stepMm;
			if (Math.abs(nextU - midlineU) > maxHalfWidthU) break;
			const wNext = headToWorldFrame(headFrame, nextU, nextV);
			const clampedWorld = clampWorld(wNext.x, wNext.y);
			if (
				Math.hypot(clampedWorld.x - wNext.x, clampedWorld.y - wNext.y) > 0.5 &&
				i > 1
			) {
				break;
			}
			out.push(clampedWorld);
			curU = nextU;
			curV = nextV;
		}
		return out;
	};

	const rightExt = traceSide(true).reverse();
	const leftExt = traceSide(false);
	return { rightExt, leftExt };
}
