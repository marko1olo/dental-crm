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

/** Traces cortical bone center for retromolar / ascending ramus extensions strictly in head frame. */
export function traceAdaptiveBoneRidgeTails(
	mip: AxialMIPSlab,
	anchors: readonly DentalArchAnchor[],
	extendMm: number,
	anteriorSignY: -1 | 1 = -1,
	headFrame: ArchHeadFrame = IDENTITY_ARCH_HEAD_FRAME,
	calibration?: CbctHuCalibrationResult,
): { rightExt: Point2D[]; leftExt: Point2D[] } {
	if (extendMm <= 0 || !anchors || anchors.length < 4) return { rightExt: [], leftExt: [] };

	const fovMinX = mip.originMm.x;
	const fovMaxX = mip.originMm.x + Math.max(0, mip.width - 1) * (mip.spacingMm.x || 0.25);
	const fovMinY = mip.originMm.y;
	const fovMaxY = mip.originMm.y + Math.max(0, mip.height - 1) * (mip.spacingMm.y || 0.25);
	const marginMm = 2.5;
	const posteriorDirV = -anteriorSignY;
	const boneFloor = Math.max(320, calibration?.cancellousBoneThresholdHu ?? 420);
	const corticalFallback = Math.max(520, calibration?.corticalBoneThresholdHu ?? 650);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const midAnchor = anchors[Math.floor(anchors.length * 0.5)];
	const midlineU = midAnchor
		? worldToHeadFrame(headFrame, midAnchor.positionMm.x, midAnchor.positionMm.y).x
		: 0;
	const postBaseAngle = Math.atan2(posteriorDirV, 0);
	const maxPostFlareRad = (18 * Math.PI) / 180;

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
			if (Math.abs(nomU - midlineU) > 32.8) break;
			// Normal perpendicular to local tangent
			const nU = -Math.sin(curAngle);
			const nV = Math.cos(curAngle);

			const ds: number[] = [];
			const vals: number[] = [];
			for (let d = -3.5; d <= 3.5; d += 0.5) {
				const candU = nomU + d * nU;
				const candV = nomV + d * nV;
				if (Math.abs(candU - midlineU) > 32.8) continue;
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

			// Clamp angular turn <= 8 deg per step AND <= 18 deg total from posterior AP axis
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

			nextU = curU + Math.cos(curAngle) * stepMm;
			nextV = curV + Math.sin(curAngle) * stepMm;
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
