/**
 * DENTE CRM — CBCT Occlusal Peak Analysis Helpers
 * Standards: DICOM Part 3, Misch CE, Mandate 8b (<= 120 lines).
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import type { CbctHuCalibrationResult, OcclusalDensitySliceProfile } from "../cbctAutoArchTypes";
import { extractAxialMIPSlab } from "./axialMipExtractor";

export interface ZPeak {
	zIndex: number;
	zMm: number;
	score: number;
}

/** Finds local maxima in a 1D density profile above threshold. */
export function findDensityPeaks(
	profile: readonly OcclusalDensitySliceProfile[],
	extractor: (p: OcclusalDensitySliceProfile) => number,
	minRelativeThreshold = 0.25,
): ZPeak[] {
	let maxVal = 0;
	for (const p of profile) {
		const val = extractor(p);
		if (val > maxVal) maxVal = val;
	}
	if (maxVal < 10) return [];
	const threshold = maxVal * minRelativeThreshold;
	const peaks: ZPeak[] = [];
	for (let i = 1; i < profile.length - 1; i++) {
		const prevItem = profile[i - 1];
		const curItem = profile[i];
		const nextItem = profile[i + 1];
		if (!prevItem || !curItem || !nextItem) continue;
		const prev = extractor(prevItem);
		const cur = extractor(curItem);
		const next = extractor(nextItem);
		if (cur >= prev && cur >= next && cur >= threshold) {
			peaks.push({ zIndex: curItem.zIndex, zMm: curItem.zMm, score: cur });
		}
	}
	return peaks;
}

/**
 * Scores candidate axial enamel slabs around primary closed-bite plane.
 * Canonical LPS Z direction: mandible is inferior (-Z offsets), maxilla is superior (+Z offsets).
 */
export function scoreBitePlaneCandidates(
	volume: CbctVoxelVolume,
	biteZ: number,
	jawType: "mandible" | "maxilla",
	calibration?: CbctHuCalibrationResult,
): number {
	const offsets =
		jawType === "mandible" ? [-3.5, -5.0, -7.0, -8.5, -10.0] : [3.0, 4.5, 6.0, 7.5, 9.0];
	const zMinBound = Math.min(
		volume.originMm.z,
		volume.originMm.z + (volume.dimensions.depth - 1) * (volume.spacingMm.z || 0.25),
	);
	const zMaxBound = Math.max(
		volume.originMm.z,
		volume.originMm.z + (volume.dimensions.depth - 1) * (volume.spacingMm.z || 0.25),
	);
	const clampZ = (z: number) => Math.max(zMinBound, Math.min(zMaxBound, z));
	let bestZ = clampZ(biteZ + (jawType === "mandible" ? -6.5 : 4.5));
	let bestScore = -1;
	const enamelMin = Math.max(1350, (calibration?.enamelThresholdHu ?? 1650) - 100);

	for (const offset of offsets) {
		const candZ = clampZ(Number((biteZ + offset).toFixed(2)));
		const slab = extractAxialMIPSlab(volume, candZ, 4.0, "mip", {
			suppressMetalArtifacts: true,
			...(calibration ? { calibration } : {}),
		});
		const data = slab.data;
		const totalV = slab.width * slab.height;
		let enamelVoxels = 0, sumX = 0, sumX2 = 0;

		for (let i = 0; i < totalV; i++) {
			const hu = data[i] ?? -1000;
			if (hu >= enamelMin) {
				enamelVoxels++;
				const vx = i % slab.width;
				const xMm = slab.originMm.x + vx * (slab.spacingMm.x || 0.25);
				sumX += xMm; sumX2 += xMm * xMm;
			}
		}

		if (enamelVoxels >= 30) {
			const meanX = sumX / enamelVoxels;
			const varX = Math.max(1, sumX2 / enamelVoxels - meanX * meanX);
			const score = enamelVoxels / (1 + Math.abs(varX - 450) * 0.01);
			if (score > bestScore) {
				bestScore = score;
				bestZ = candZ;
			}
		}
	}
	return bestZ;
}
