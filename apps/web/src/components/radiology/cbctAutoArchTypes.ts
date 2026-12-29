/**
 * DENTE CRM — CBCT Auto-Arch Core Types and MIP Sampling Primitives
 * Strict adherence to Mandate 8b (<= 800 lines).
 */

import type { Point2D } from "./cbctCaliperNerveMath";
import type { CbctVoxelVolume } from "./cbctMprMath";
import {
	applyHuCalibration,
	calibrateCbctVolumeHistogram,
	type CbctHuCalibrationResult,
} from "@dental/shared/radiology";

export type { CbctHuCalibrationResult };

/**
 * Samples representative voxels across the 3D volume to calibrate HU peaks without ML.
 * Applies explicit DICOM rescale metadata (`raw * slope + intercept`) when the volume is
 * flagged uncalibrated (`isCalibrated === false`), guarding against degenerate slope (0/NaN/<=0).
 */
export function calibrateVolumeFromCbct(volume: CbctVoxelVolume): CbctHuCalibrationResult {
	if (!volume?.data || volume.isDisposed || volume.data.length === 0) {
		return calibrateCbctVolumeHistogram([]);
	}
	const data = volume.data;
	const rawSlope = volume.rescaleSlope;
	const rawIntercept = volume.rescaleIntercept;
	const hasExplicitRescale =
		volume.isCalibrated === false &&
		rawSlope !== undefined &&
		Number.isFinite(rawSlope) &&
		rawSlope > 0 &&
		rawIntercept !== undefined &&
		Number.isFinite(rawIntercept) &&
		(rawSlope !== 1 || rawIntercept !== 0);
	const slope = hasExplicitRescale ? rawSlope : 1;
	const intercept = hasExplicitRescale ? rawIntercept : 0;

	const targetSamples = 12000;
	const step = Math.max(1, Math.floor(data.length / targetSamples));
	const sampleLen = Math.ceil(data.length / step);
	const samples = new Float32Array(sampleLen);
	let outIdx = 0;
	for (let i = 0; i < data.length && outIdx < sampleLen; i += step) {
		const raw = data[i] ?? -1000;
		samples[outIdx++] = hasExplicitRescale ? raw * slope + intercept : raw;
	}
	return calibrateCbctVolumeHistogram(samples.subarray(0, outIdx));
}

export interface AxialMIPSlab {
	readonly data: Float32Array;
	readonly width: number;
	readonly height: number;
	readonly originMm: Point2D;
	readonly spacingMm: Point2D;
	readonly centerZMm: number;
	readonly thicknessMm: number;
	readonly mode?: "mip" | "average" | "single" | "p75";
	/** Pre-clipping binary metal core mask (1 = voxel > titanium/metal threshold in Z slab). */
	readonly rawMetalMask2D?: Uint8Array | undefined;
	/** Separable Gaussian glare proximity map derived from `rawMetalMask2D` via `cbctMetalGlareMath`. */
	readonly metalGlare2D?: Float32Array | undefined;
	/** True when at least one dense metallic core voxel was detected before clamping. */
	readonly hasMetalCores?: boolean | undefined;
}

export interface OcclusalDensitySliceProfile {
	readonly zIndex: number;
	readonly zMm: number;
	readonly enamelIntegral: number;
	readonly boneIntegral: number;
	readonly cancellousIntegral: number;
	readonly smoothedEnamel: number;
	readonly smoothedBone: number;
	readonly smoothedCancellous: number;
}

export interface PolarRidgeRayResult {
	readonly angleRad: number;
	readonly optimalRadiusMm: number;
	readonly peakHU: number;
	readonly centroidWorldMm: Point2D;
}

/**
 * Samples HU density from an AxialMIPSlab at continuous world coordinates (in mm)
 * using bilinear sub-pixel interpolation.
 */
export function sampleMipHUContinuous(
	mip: AxialMIPSlab | { data: Float32Array; width: number; height: number; originMm: Point2D; spacingMm: Point2D },
	worldX: number,
	worldY: number,
): number {
	const vx = (worldX - mip.originMm.x) / (mip.spacingMm.x || 0.25);
	const vy = (worldY - mip.originMm.y) / (mip.spacingMm.y || 0.25);

	if (vx < 0 || vx > mip.width - 1 || vy < 0 || vy > mip.height - 1) {
		return -1000;
	}

	const x0 = Math.floor(vx);
	const y0 = Math.floor(vy);
	const x1 = Math.min(mip.width - 1, x0 + 1);
	const y1 = Math.min(mip.height - 1, y0 + 1);

	const dx = vx - x0;
	const dy = vy - y0;

	const w = mip.width;
	const d = mip.data;

	const v00 = d[y0 * w + x0] ?? -1000;
	const v10 = d[y0 * w + x1] ?? -1000;
	const v01 = d[y1 * w + x0] ?? -1000;
	const v11 = d[y1 * w + x1] ?? -1000;

	const top = v00 + dx * (v10 - v00);
	const bottom = v01 + dx * (v11 - v01);

	return top + dy * (bottom - top);
}

/**
 * Computes Z-axis enamel, cortical bone, and cancellous ridge density profiles across the CBCT volume.
 * Multi-tier thresholds:
 * - Enamel integral (HU >= 2000) for dentate crowns
 * - Cortical bone integral (HU >= 800) for alveolar bone crest
 * - Cancellous/trabecular ridge integral (HU >= 350) for edentulous and osteoporotic jaws
 * Metal artifact clipping (<= 3500 HU) prevents streak distortions.
 */
export function computeOcclusalDensityProfile(
	volume: CbctVoxelVolume,
	sampleStepX = 4,
	sampleStepY = 4,
	calibration?: CbctHuCalibrationResult,
): OcclusalDensitySliceProfile[] {
	if (!volume || !volume.data || volume.isDisposed || volume.dimensions.depth <= 0) {
		return [];
	}

	const cal = calibration ?? calibrateVolumeFromCbct(volume);
	const enamelThresh = Math.max(1500, cal.enamelThresholdHu);
	const boneThresh = Math.max(550, cal.corticalBoneThresholdHu);
	const cancellousThresh = Math.max(250, cal.cancellousBoneThresholdHu);
	const metalClip = Math.min(3500, Math.max(2800, cal.metalArtifactThresholdHu));
	const metalSkipHu = Math.max(3650, (cal.metalArtifactThresholdHu || 3200) + 600);
	const enamelMaxContributionHu = Math.min(metalSkipHu, enamelThresh + 1200);

	const { width, height, depth } = volume.dimensions;
	const { z: spacingZ } = volume.spacingMm;
	const originZ = volume.originMm.z;
	const totalSliceVoxels = width * height;
	const data = volume.data;

	const rawProfiles: Array<{
		zIndex: number;
		zMm: number;
		enamelIntegral: number;
		boneIntegral: number;
		cancellousIntegral: number;
	}> = new Array(depth);

	for (let z = 0; z < depth; z++) {
		const zOffset = z * totalSliceVoxels;
		const zMm = Number((originZ + z * spacingZ).toFixed(2));
		let enamelSum = 0;
		let boneSum = 0;
		let cancellousSum = 0;

		for (let y = 0; y < height; y += sampleStepY) {
			const yOffset = zOffset + y * width;
			for (let x = 0; x < width; x += sampleStepX) {
				const rawHu = applyHuCalibration(data[yOffset + x] ?? -1000, cal);
				const hu = Math.min(rawHu, metalClip);

				// Titanium/metal hardware (>= metalSkipHu) must never masquerade as natural tooth enamel,
				// while dense natural enamel (2800..3650 HU) is retained with clamped per-voxel contribution
				// so single restorations cannot 10x overpower an opposing natural arch.
				if (rawHu >= enamelThresh && rawHu < metalSkipHu) {
					enamelSum += Math.min(rawHu, enamelMaxContributionHu) - enamelThresh;
					boneSum += hu - boneThresh;
					cancellousSum += hu - cancellousThresh;
				} else if (hu >= boneThresh) {
					boneSum += hu - boneThresh;
					cancellousSum += hu - cancellousThresh;
				} else if (hu >= cancellousThresh) {
					cancellousSum += hu - cancellousThresh;
				}
			}
		}

		rawProfiles[z] = {
			zIndex: z,
			zMm,
			enamelIntegral: enamelSum,
			boneIntegral: boneSum,
			cancellousIntegral: cancellousSum,
		};
	}

	// 1D Gaussian kernel smoothing (sigma = 1.5 slices, radius = 2)
	const kernel = [0.06136, 0.24477, 0.38774, 0.24477, 0.06136];
	const kRadius = 2;

	return rawProfiles.map((p, idx) => {
		let smoothEnamel = 0;
		let smoothBone = 0;
		let smoothCancellous = 0;
		let weightSum = 0;

		for (let k = -kRadius; k <= kRadius; k++) {
			const neighborIdx = idx + k;
			if (neighborIdx >= 0 && neighborIdx < depth) {
				const w = kernel[k + kRadius] ?? 0;
				smoothEnamel += (rawProfiles[neighborIdx]?.enamelIntegral ?? 0) * w;
				smoothBone += (rawProfiles[neighborIdx]?.boneIntegral ?? 0) * w;
				smoothCancellous += (rawProfiles[neighborIdx]?.cancellousIntegral ?? 0) * w;
				weightSum += w;
			}
		}

		const smoothedEnamel = weightSum > 0 ? smoothEnamel / weightSum : p.enamelIntegral;
		const smoothedBone = weightSum > 0 ? smoothBone / weightSum : p.boneIntegral;
		const smoothedCancellous = weightSum > 0 ? smoothCancellous / weightSum : p.cancellousIntegral;

		return {
			zIndex: p.zIndex,
			zMm: p.zMm,
			enamelIntegral: p.enamelIntegral,
			boneIntegral: p.boneIntegral,
			cancellousIntegral: p.cancellousIntegral,
			smoothedEnamel,
			smoothedBone,
			smoothedCancellous,
		};
	});
}

