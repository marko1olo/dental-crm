/**
 * DENTE CRM — CBCT Anatomical Anterior/Posterior Orientation Detector
 * Pure physics & horseshoe geometry (zero scanner/patient hardcoding).
 */

import type { CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import {
	IDENTITY_ARCH_HEAD_FRAME,
	worldToHeadFrame,
	type ArchHeadFrame,
	type ArchMipLike,
	type ArchSampleXYW,
} from "./archHeadFrame";

/**
 * Determines anatomical anterior direction (`-1`: incisors at min Y, `+1`: incisors at max Y)
 * using concavity sign, lateral arm divergence, hollow oral cavity vs solid posterior spine,
 * and enamel mass relative to the soft-tissue head centroid.
 */
export function detectAnteriorSignY(
	mip: ArchMipLike,
	calibration?: CbctHuCalibrationResult,
	frame: ArchHeadFrame = IDENTITY_ARCH_HEAD_FRAME,
): -1 | 1 {
	const sx = mip.spacingMm.x || 0.25;
	const sy = mip.spacingMm.y || 0.25;
	const fovMinX = mip.originMm.x;
	const fovMinY = mip.originMm.y;
	const fovMaxY = mip.originMm.y + Math.max(0, mip.height - 1) * sy;
	const fovMidY = (fovMinY + fovMaxY) * 0.5;
	const boneFloor = Math.max(240, calibration?.cancellousBoneThresholdHu ?? 300);
	const corticalFloor = Math.max(460, calibration?.corticalBoneThresholdHu ?? 620);
	const enamelFloor = Math.max(1350, calibration?.enamelThresholdHu ?? 1600);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const rawMetal = "rawMetalMask2D" in mip ? mip.rawMetalMask2D : undefined;

	const strideX = Math.max(1, Math.floor(mip.width / 120));
	const strideY = Math.max(1, Math.floor(mip.height / 120));

	let boneW = 0;
	let boneSumU = 0;
	let boneSumV = 0;
	let minU = Number.POSITIVE_INFINITY;
	let maxU = Number.NEGATIVE_INFINITY;
	let minV = Number.POSITIVE_INFINITY;
	let maxV = Number.NEGATIVE_INFINITY;
	let softCnt = 0;
	let softSumV = 0;
	let metalCnt = 0;
	const pts: ArchSampleXYW[] = [];
	const enamelPts: ArchSampleXYW[] = [];

	for (let y = 0; y < mip.height; y += strideY) {
		const wy = fovMinY + y * sy;
		const row = y * mip.width;
		for (let x = 0; x < mip.width; x += strideX) {
			const idx = row + x;
			const rawHu = mip.data[idx] ?? -1000;
			const wx = fovMinX + x * sx;
			const hPt = frame.applied ? worldToHeadFrame(frame, wx, wy) : { x: wx, y: wy };
			if (rawHu >= -100 && rawHu <= 200) {
				softCnt++;
				softSumV += hPt.y;
			}
			const isMetal = rawMetal !== undefined && (rawMetal[idx] ?? 0) !== 0;
			if (isMetal) metalCnt++;
			const hu = isMetal ? corticalFloor + 120 : Math.min(rawHu, metalCap);
			if (hu < boneFloor) continue;
			const w = isMetal ? 1.0 : Math.min(2500, hu - boneFloor + 40);
			boneW += w;
			boneSumU += w * hPt.x;
			boneSumV += w * hPt.y;
			if (hPt.x < minU) minU = hPt.x;
			if (hPt.x > maxU) maxU = hPt.x;
			if (hPt.y < minV) minV = hPt.y;
			if (hPt.y > maxV) maxV = hPt.y;
			pts.push({ x: hPt.x, y: hPt.y, w });
			if (!isMetal && hu >= enamelFloor && hu < metalCap - 10) {
				enamelPts.push({ x: hPt.x, y: hPt.y, w: Math.min(1800, hu - enamelFloor + 200) });
			}
		}
	}

	if (pts.length < 6 || boneW <= 0) return -1;

	const meanU = boneSumU / boneW;
	const meanV = boneSumV / boneW;
	const spanU = maxU - minU;
	const spanV = maxV - minV;
	const softCenterV = softCnt >= 20 ? softSumV / softCnt : fovMidY;

	// Enamel AP centroid strongly displaced from soft-tissue head centroid (|deltaSoft| >= 10 mm)
	// unambiguously separates anterior teeth from posterior skull/neck/ramus on BOTH full arches
	// and unilateral hemi-jaw crops — SKIP when heavy metallic restorations replace a large share
	// of natural enamel (otherwise posterior natural molars outvote an anterior metal bridge!).
	if (enamelPts.length >= 16 && softCnt >= 200 && metalCnt < enamelPts.length * 0.25) {
		let enSumV = 0;
		let enWTot = 0;
		for (const p of enamelPts) {
			enSumV += p.w * p.y;
			enWTot += p.w;
		}
		if (enWTot > 0) {
			const deltaSoft = enSumV / enWTot - softCenterV;
			if (Math.abs(deltaSoft) >= 10.0) {
				return deltaSoft > 0 ? 1 : -1;
			}
		}
	}

	// Narrow / anterior-only partial dentition: incisors sit on the anterior side of soft tissue.
	// When soft-tissue separation is ambiguous (< 6 mm, e.g. tight 40-44 mm quadrant crop),
	// keep canonical DICOM LPS orientation (-1: anterior at top -Y).
	if (spanU < 36 || spanV < 18) {
		const refDelta = meanV - softCenterV;
		if (Math.abs(refDelta) >= 6.0) {
			return refDelta >= 0 ? 1 : -1;
		}
		return -1;
	}

	const curvePts = enamelPts.length >= 20 ? enamelPts : pts;
	const bandLow = minV + spanV * 0.22;
	const bandHigh = maxV - spanV * 0.22;
	let lowBandMinU = Number.POSITIVE_INFINITY;
	let lowBandMaxU = Number.NEGATIVE_INFINITY;
	let lowBandCnt = 0;
	let highBandMinU = Number.POSITIVE_INFINITY;
	let highBandMaxU = Number.NEGATIVE_INFINITY;
	let highBandCnt = 0;
	let gapLowLatCnt = 0;
	let gapHighLatCnt = 0;

	for (const p of pts) {
		if (p.y <= bandLow) {
			lowBandCnt++;
			if (p.x < lowBandMinU) lowBandMinU = p.x;
			if (p.x > lowBandMaxU) lowBandMaxU = p.x;
		} else if (p.y >= bandHigh) {
			highBandCnt++;
			if (p.x < highBandMinU) highBandMinU = p.x;
			if (p.x > highBandMaxU) highBandMaxU = p.x;
		}
		const du = Math.abs(p.x - meanU);
		if (p.y >= minV + spanV * 0.14 && p.y <= minV + spanV * 0.25 && du >= 16) gapLowLatCnt++;
		if (p.y <= maxV - spanV * 0.14 && p.y >= maxV - spanV * 0.25 && du >= 16) gapHighLatCnt++;
	}
	const lowBandSpanU = lowBandCnt > 0 ? lowBandMaxU - lowBandMinU : 0;
	const highBandSpanU = highBandCnt > 0 ? highBandMaxU - highBandMinU : 0;

	const sliceSpans = [0, 1, 2, 3, 4].map((bi) => {
		const yLo = minV + (bi / 5) * spanV;
		const yHi = minV + ((bi + 1) / 5) * spanV;
		let sMinU = Number.POSITIVE_INFINITY;
		let sMaxU = Number.NEGATIVE_INFINITY;
		let sCnt = 0;
		for (const p of pts) {
			if (p.y >= yLo && p.y <= yHi) {
				sCnt++;
				if (p.x < sMinU) sMinU = p.x;
				if (p.x > sMaxU) sMaxU = p.x;
			}
		}
		return {
			midV: 0.5 * (yLo + yHi),
			span: sCnt >= 2 ? sMaxU - sMinU : 0,
			cnt: sCnt,
		};
	});
	const b0 = sliceSpans[0]?.span ?? 0;
	const b1 = sliceSpans[1]?.span ?? 0;
	const b2 = sliceSpans[2]?.span ?? 0;
	const b3 = sliceSpans[3]?.span ?? 0;
	const b4 = sliceSpans[4]?.span ?? 0;

	// Distinguish single-taper dental U-arch from full-skull double-taper (both face front & occiput narrow)
	// Only apply full-arch slice-taper early exits when FOV spans enough width/AP for a bilateral arch
	// (prevents 40x40 mm single-quadrant crops like Q4 from flipping anteriorSignY on a cropped edge!).
	const isFullArchShape = spanU >= 48 && spanV >= 42;
	const isDoubleTaperFullSkull =
		spanV >= 80 && Math.max(b1, b2, b3) >= 65 && b0 < Math.max(b1, b2) - 12 && b4 < Math.max(b1, b2) - 12;

	if (isFullArchShape && !isDoubleTaperFullSkull && b0 > 0 && b0 < 36 && (b3 >= 44 || b4 >= 44) && b4 >= 40 && b4 >= b3 - 6) return -1;
	if (isFullArchShape && !isDoubleTaperFullSkull && b4 > 0 && b4 < 36 && (b1 >= 44 || b0 >= 44) && b0 >= 40 && b0 >= b1 - 6) return 1;
	if (isFullArchShape && !isDoubleTaperFullSkull && b0 >= 32 && b3 >= b0 + 10 && b4 >= b0 + 10) return -1;
	if (isFullArchShape && !isDoubleTaperFullSkull && b4 >= 32 && b1 >= b4 + 10 && b0 >= b4 + 10) return 1;
	if (isFullArchShape && !isDoubleTaperFullSkull && b4 > 0 && b4 <= 20 && b3 >= 40 && b0 < b3 - 8) return -1;
	if (isFullArchShape && !isDoubleTaperFullSkull && b0 > 0 && b0 <= 20 && b1 >= 40 && b4 < b1 - 8) return 1;

	const lowIsDetachedSpine = isFullArchShape && !isDoubleTaperFullSkull && lowBandSpanU <= 18 && highBandSpanU >= 36 && gapLowLatCnt < 2;
	const highIsDetachedSpine = isFullArchShape && !isDoubleTaperFullSkull && highBandSpanU <= 18 && lowBandSpanU >= 36 && gapHighLatCnt < 2;
	if (lowIsDetachedSpine && !highIsDetachedSpine) return 1;
	if (highIsDetachedSpine && !lowIsDetachedSpine) return -1;

	const midV = (minV + maxV) * 0.5;
	let lowEnamelW = 0;
	let highEnamelW = 0;
	let lowLatW = 0;
	let lowLatU2 = 0;
	let lowMidW = 0;
	let highLatW = 0;
	let highLatU2 = 0;
	let highMidW = 0;
	const centerRefU = frame.applied ? frame.pivotX : meanU;

	let s0 = 0;
	let s1 = 0;
	let s2 = 0;
	let sy0 = 0;
	let sy1 = 0;
	for (const p of curvePts) {
		const du = Math.abs(p.x - centerRefU);
		if (p.y <= midV) {
			lowMidW += du <= 14 ? p.w : 0;
			if (du >= 6) {
				lowLatW += p.w;
				lowLatU2 += p.w * du * du;
			}
		} else {
			highMidW += du <= 14 ? p.w : 0;
			if (du >= 6) {
				highLatW += p.w;
				highLatU2 += p.w * du * du;
			}
		}
		if (spanV >= 70 && du < 18 && (p.y < bandLow || p.y > bandHigh)) continue;
		const z = du * du;
		const w = p.w;
		s0 += w;
		s1 += w * z;
		s2 += w * z * z;
		sy0 += w * p.y;
		sy1 += w * z * p.y;
	}

	for (const p of enamelPts) {
		if (Math.abs(p.x - centerRefU) > 42) continue;
		if (p.y <= midV) lowEnamelW += p.w;
		else highEnamelW += p.w;
	}

	let votePos = 0;
	let voteNeg = 0;

	// Full-skull oral cavity (hollow midline behind incisors) vs posterior vertebral body (solid midline)
	if (isDoubleTaperFullSkull) {
		const lowInLo = minV + spanV * 0.14;
		const lowInHi = minV + spanV * 0.38;
		const highInLo = maxV - spanV * 0.38;
		const highInHi = maxV - spanV * 0.14;
		let lowInTot = 0;
		let lowInMid = 0;
		let highInTot = 0;
		let highInMid = 0;
		for (const p of pts) {
			const isMid = Math.abs(p.x - centerRefU) <= 14.0;
			if (p.y >= lowInLo && p.y <= lowInHi) {
				lowInTot++;
				if (isMid) lowInMid++;
			}
			if (p.y >= highInLo && p.y <= highInHi) {
				highInTot++;
				if (isMid) highInMid++;
			}
		}
		if (lowInTot >= 8 && highInTot >= 8) {
			const lowMidFrac = lowInMid / lowInTot;
			const highMidFrac = highInMid / highInTot;
			if (lowMidFrac > highMidFrac + 0.12) votePos += 4.5;
			else if (highMidFrac > lowMidFrac + 0.12) voteNeg += 4.5;
		}
	}

	// Parabola concavity sign
	const det = s0 * s2 - s1 * s1;
	if (Math.abs(det) > 1e-3 && s0 > 0) {
		const aQuad = (s0 * sy1 - s1 * sy0) / det;
		if (aQuad < -0.004) votePos += 2.6;
		else if (aQuad > 0.004) voteNeg += 2.6;
	}

	// Widest bilateral cross-section lies posteriorly (molars/rami wider than incisors)
	const nonZeroSlices = sliceSpans.filter((s) => s.cnt >= 3);
	if (nonZeroSlices.length >= 2) {
		nonZeroSlices.sort((a, b) => b.span - a.span);
		const widest = nonZeroSlices[0];
		if (widest && widest.span >= 40) {
			if (widest.midV > midV + spanV * 0.08) voteNeg += 2.2;
			else if (widest.midV < midV - spanV * 0.08) votePos += 2.2;
		}
	}

	// Lateral arm convergence
	const lowSpread = lowLatW > 0 ? Math.sqrt(lowLatU2 / lowLatW) : 30;
	const highSpread = highLatW > 0 ? Math.sqrt(highLatU2 / highLatW) : 30;
	if (Math.abs(lowSpread - highSpread) >= 1.5) {
		if (highSpread < lowSpread) votePos += 1.4;
		else voteNeg += 1.4;
	}

	// Enamel distribution relative to soft-tissue head center:
	// Strong AP displacement (|deltaSoft| >= 10 mm) overwhelmingly separates anterior teeth
	// from posterior skull/ramus/neck soft tissue — prevents unilateral hemi-jaw crops from
	// inverting Y due to narrow posterior ramus slice widths or meaningless parabola concavity.
	const totalEnamel = lowEnamelW + highEnamelW;
	if (totalEnamel > 0 && softCnt >= 200) {
		let enSumV = 0;
		for (const p of enamelPts) enSumV += p.w * p.y;
		const deltaSoft = enSumV / totalEnamel - softCenterV;
		if (Math.abs(deltaSoft) >= 10.0) {
			if (deltaSoft > 0) votePos += 5.5;
			else voteNeg += 5.5;
		} else if (Math.abs(deltaSoft) >= 4.0) {
			if (deltaSoft > 0) votePos += 2.0;
			else voteNeg += 2.0;
		}
		if (Math.abs(highEnamelW - lowEnamelW) / totalEnamel >= 0.15) {
			if (highEnamelW > lowEnamelW) votePos += 0.8;
			else voteNeg += 0.8;
		}
	}

	if (spanV < 75 && lowMidW + highMidW > 0) {
		const lowMidRatio = lowMidW / Math.max(1, lowMidW + lowLatW);
		const highMidRatio = highMidW / Math.max(1, highMidW + highLatW);
		if (highMidRatio > lowMidRatio + 0.08) votePos += 1.2;
		else if (lowMidRatio > highMidRatio + 0.08) voteNeg += 1.2;
	}

	// Narrow / tight single-quadrant crop (spanU < 48 && spanV < 52): bilateral parabola concavity
	// and widest-slice votes are invalid on a single diagonal quadrant; keep canonical DICOM LPS (-1)
	// unless strong enamel-vs-soft-tissue displacement (checked above, |deltaSoft| >= 10 mm) proved flip.
	const isTightCropAmbiguous = spanU < 48 && spanV < 52;
	if (isTightCropAmbiguous) {
		return -1;
	}

	if (votePos > voteNeg + 0.1) return 1;
	if (voteNeg > votePos + 0.1) return -1;
	if (softCnt >= 20 && Math.abs(meanV - softCenterV) >= 2.0) {
		return meanV > softCenterV ? 1 : -1;
	}
	return -1;
}

/**
 * Returns `[minKeepY, maxKeepY]` in physical mm that strips the extreme posterior cervical spine
 * zone ONLY on large full-head FOVs (`fovSpanY > 95 mm`), strictly respecting `anteriorSignY`.
 */
export function getPosteriorKeepBoundsY(
	fovMinY: number,
	fovMaxY: number,
	anteriorSignY: -1 | 1,
	keepFraction = 0.78,
): { readonly minKeepY: number; readonly maxKeepY: number } {
	const fovSpanY = fovMaxY - fovMinY;
	if (fovSpanY <= 95) {
		return { minKeepY: fovMinY - 1, maxKeepY: fovMaxY + 1 };
	}
	if (anteriorSignY < 0) {
		return { minKeepY: fovMinY - 1, maxKeepY: fovMinY + fovSpanY * keepFraction };
	}
	return { minKeepY: fovMaxY - fovSpanY * keepFraction, maxKeepY: fovMaxY + 1 };
}
