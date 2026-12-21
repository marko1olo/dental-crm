/**
 * DENTE CRM — CBCT Occlusal Z Plane Detection Engine
 * Standards: DICOM Part 3, Misch CE, Buser, Mandate 8b (<= 120 lines).
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	calibrateVolumeFromCbct,
	computeOcclusalDensityProfile,
	type CbctHuCalibrationResult,
} from "../cbctAutoArchTypes";
import { findDensityPeaks, scoreBitePlaneCandidates, type ZPeak } from "./occlusalPeakUtils";
import {
	estimateTiltedOcclusalPlane,
	evaluatePointZOnTiltedPlane,
	type CbctOcclusalPlaneTilt,
	type OcclusalSamplePoint,
} from "@dental/shared/radiology";

function pickCanonicalJawPeak(peaks: ZPeak[], jawType: "mandible" | "maxilla"): number {
	const sorted = [...peaks].sort((a, b) => a.zMm - b.zMm);
	const firstPeak = sorted[0];
	const lastPeak = sorted[sorted.length - 1];
	if (!firstPeak || !lastPeak) return 0.0;
	if (sorted.length === 1) return firstPeak.zMm;
	const zMin = firstPeak.zMm;
	const zMax = lastPeak.zMm;
	// If all peaks fall within 6mm of each other, they belong to one single jaw -> strongest peak
	if (Math.abs(zMax - zMin) < 6.0) {
		const strongest = [...sorted].sort((a, b) => b.score - a.score)[0];
		return strongest?.zMm ?? zMin;
	}
	// Canonical LPS Z ordering: Mandible is inferior (lower Z), Maxilla is superior (higher Z)
	return jawType === "mandible" ? zMin : zMax;
}

/** Finds optimal Z occlusal plane (in physical mm) for specified jaw via multi-tier evaluation. */
export function findOcclusalZPlane(
	volume: CbctVoxelVolume,
	jawType: "mandible" | "maxilla" = "mandible",
	calibration?: CbctHuCalibrationResult,
): number {
	if (!volume || !volume.data || volume.isDisposed || volume.dimensions.depth <= 0) return 0.0;

	const cal = calibration ?? calibrateVolumeFromCbct(volume);
	const profile = computeOcclusalDensityProfile(volume, 4, 4, cal);
	if (profile.length === 0) return 0.0;

	// Adaptive enamel integral threshold scaled to calibrated HU span (handles uncalibrated/shifted 12-14bit CT)
	const enamelSpan = Math.max(300, cal.enamelThresholdHu - cal.corticalBoneThresholdHu);
	const enamelIntegralFloor = cal.isShiftedRawScale
		? Math.max(250, Math.round(enamelSpan * 0.55))
		: Math.max(600, Math.round(enamelSpan * 0.9));

	let minEnamelZ = Infinity, maxEnamelZ = -Infinity;
	for (const p of profile) {
		if (p.smoothedEnamel >= enamelIntegralFloor) {
			if (p.zMm < minEnamelZ) minEnamelZ = p.zMm;
			if (p.zMm > maxEnamelZ) maxEnamelZ = p.zMm;
		}
	}
	const enamelSpanMm = maxEnamelZ >= minEnamelZ ? maxEnamelZ - minEnamelZ : 0;

	// 1. Small FOV Sectional Scans (any voxel depth as long as physical Z span <= 65 mm and single-jaw enamel span)
	const physicalZSpan = (volume.dimensions.depth - 1) * Math.abs(volume.spacingMm.z || 0.25);
	const rawEnamelPeaks = findDensityPeaks(profile, (p) => p.smoothedEnamel, 0.3);
	const sortedByScore = [...rawEnamelPeaks].sort((a, b) => b.score - a.score);
	let dualArches: Array<{ zIndex: number; zMm: number; score: number }> = [];

	if (sortedByScore.length >= 2) {
		const top1 = sortedByScore[0];
		const top2 = top1
			? sortedByScore.slice(1).find((p) => {
					const dist = Math.abs(p.zMm - top1.zMm);
					return dist >= 5.0 && p.score >= top1.score * 0.38;
			  })
			: undefined;
		if (top1 && top2) dualArches = [top1, top2].sort((a, b) => a.zMm - b.zMm);
	}

	if (dualArches.length === 2) {
		const lowerArch = dualArches[0];
		const upperArch = dualArches[1];
		if (lowerArch && upperArch) {
			return jawType === "mandible" ? lowerArch.zMm : upperArch.zMm;
		}
	}

	if (physicalZSpan > 0 && physicalZSpan <= 65.0 && enamelSpanMm > 0 && enamelSpanMm <= 16.0) {
		const smallPeaks = findDensityPeaks(profile, (p) => p.smoothedEnamel, 0.25).sort((a, b) => b.score - a.score);
		const topPeak = smallPeaks[0];
		if (topPeak) {
			const span = Math.min(20, Math.floor(profile.length / 3));
			let bonePos = 0, boneNeg = 0;
			for (let k = 1; k <= span; k++) {
				const posItem = profile[topPeak.zIndex + k];
				if (posItem) bonePos += posItem.smoothedBone;
				const negItem = profile[topPeak.zIndex - k];
				if (negItem) boneNeg += negItem.smoothedBone;
			}
			const maxBone = Math.max(bonePos, boneNeg);
			const minBone = Math.min(bonePos, boneNeg);
			if (maxBone < 100 || maxBone <= minBone * 1.35) {
				return topPeak.zMm;
			}
			const rootDir = bonePos >= boneNeg ? +1 : -1;
			const equatorZ = Number((topPeak.zMm + rootDir * 3.0).toFixed(2));
			const minZ = profile[0]?.zMm ?? equatorZ;
			const maxZ = profile[profile.length - 1]?.zMm ?? equatorZ;
			return Math.max(Math.min(minZ, maxZ), Math.min(Math.max(minZ, maxZ), equatorZ));
		}
	}

	// 2. Primary: Enamel peaks (Dentate patients & closed-bite occlusion)
	const singlePeak = sortedByScore[0];
	if (sortedByScore.length === 1 && singlePeak && enamelSpanMm < 8.0) {
		return singlePeak.zMm;
	}

	if (rawEnamelPeaks.length > 0) {
		let maxVal = 0, biteZ = 0.0;
		for (const p of profile) {
			if (p.smoothedEnamel > maxVal) { maxVal = p.smoothedEnamel; biteZ = p.zMm; }
		}
		if (maxVal >= enamelIntegralFloor) {
			return scoreBitePlaneCandidates(volume, biteZ, jawType, cal);
		}
	}

	// 3. Secondary: Cortical bone peaks (Edentulous with preserved ridge — canonical Z sign!)
	const bonePeaks = findDensityPeaks(profile, (p) => p.smoothedBone, 0.25);
	if (bonePeaks.length > 0) {
		return pickCanonicalJawPeak(bonePeaks, jawType);
	}

	// 4. Tertiary: Cancellous / Trabecular ridge peaks (canonical Z sign!)
	const cancellousPeaks = findDensityPeaks(profile, (p) => p.smoothedCancellous, 0.3);
	if (cancellousPeaks.length > 0) {
		return pickCanonicalJawPeak(cancellousPeaks, jawType);
	}

	const midIdx = Math.floor(profile.length / 2);
	return profile[midIdx]?.zMm ?? 0.0;
}

/**
 * Estimates tilted occlusal plane (Pitch ±20° / Roll ±15°) around detected centerZMm
 * using weighted RANSAC/IRLS over enamel and cortical bone columns.
 */
export function estimateVolumeOcclusalPlaneTilt(
	volume: CbctVoxelVolume,
	centerZMm: number,
	jawType: "mandible" | "maxilla",
	calibration?: CbctHuCalibrationResult,
): CbctOcclusalPlaneTilt {
	if (!volume?.data || volume.isDisposed || volume.dimensions.depth <= 0) {
		return estimateTiltedOcclusalPlane([], centerZMm);
	}
	const cal = calibration ?? calibrateVolumeFromCbct(volume);
	const shift = cal.shiftOffsetHu;
	const boneMin = Math.max(300, cal.cancellousBoneThresholdHu);
	const metalCap = Math.min(3500, Math.max(2800, cal.metalArtifactThresholdHu));
	const { width, height, depth } = volume.dimensions;
	const sx = volume.spacingMm.x || 0.25;
	const sy = volume.spacingMm.y || 0.25;
	const sz = volume.spacingMm.z || 0.25;
	const ox = volume.originMm.x;
	const oy = volume.originMm.y;
	const oz = volume.originMm.z;

	const sliceVox = width * height;
	const data = volume.data;
	const searchRadiusZMm = 14.0;
	const zMinIdx = Math.max(0, Math.floor((centerZMm - searchRadiusZMm - oz) / sz));
	const zMaxIdx = Math.min(depth - 1, Math.ceil((centerZMm + searchRadiusZMm - oz) / sz));
	const zStart = Math.min(zMinIdx, zMaxIdx);
	const zEnd = Math.max(zMinIdx, zMaxIdx);

	const stepXY = Math.max(2, Math.floor(Math.min(width, height) / 36));
	const maxYIdx = height > 100 && height * sy > 95 ? Math.floor(height * 0.85) : height;
	const samples: OcclusalSamplePoint[] = [];

	for (let y = 0; y < maxYIdx; y += stepXY) {
		const yMm = oy + y * sy;
		for (let x = 0; x < width; x += stepXY) {
			const xMm = ox + x * sx;
			let wSum = 0;
			let wzSum = 0;
			let peakWeight = 0;
			for (let z = zStart; z <= zEnd; z++) {
				const raw = (data[z * sliceVox + y * width + x] ?? -1000) + shift;
				if (raw >= boneMin && raw <= metalCap + 800) {
					const hu = Math.min(raw, metalCap);
					const zMm = oz + z * sz;
					// Bias slightly toward centerZMm so opposite jaw crowns don't pull the plane
					const distBias = 1 / (1 + Math.abs(zMm - centerZMm) * 0.22);
					const w = (hu - boneMin) * distBias;
					wSum += w;
					wzSum += w * zMm;
					if (w > peakWeight) peakWeight = w;
				}
			}
			if (wSum > 50 && peakWeight > 50) {
				samples.push({
					xMm,
					yMm,
					zMm: wzSum / wSum,
					weight: Math.min(wSum, 15000),
				});
			}
		}
	}

	const plane = estimateTiltedOcclusalPlane(samples, centerZMm, 20, 15);
	// Reject spurious tilt if confidence is very low or plane diverges from detected Z at sample centroid
	let meanX = 0;
	let meanY = 0;
	let wTot = 0;
	for (const s of samples) {
		meanX += s.xMm * s.weight;
		meanY += s.yMm * s.weight;
		wTot += s.weight;
	}
	const cx = wTot > 0 ? meanX / wTot : 0;
	const cy = wTot > 0 ? meanY / wTot : 0;
	const zAtCentroid = evaluatePointZOnTiltedPlane(plane, cx, cy);
	if (plane.inliersCount < 8 || Math.abs(zAtCentroid - centerZMm) > 12.0) {
		return estimateTiltedOcclusalPlane([], centerZMm);
	}
	void jawType;
	return plane;
}
