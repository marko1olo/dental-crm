/**
 * DENTE CRM — CBCT Auto-Arch Mathematical Engine (Facade)
 * Standards: DICOM Part 3, Misch CE, Buser, FDI Two-Digit Notation (11..48)
 * Mandate 8b: Декомпозиция монолитов (строго <= 120 строк).
 *
 * Re-exports Oraxis CT 0.4.9 (`core/arch.pyd`) smoothing & centripetal Catmull-Rom helpers:
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * License SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
 */

import type { CbctVoxelVolume } from "./cbctMprMath";
import type { Point2D } from "./cbctCaliperNerveMath";
import { type DentalArchCurve, buildDentalArchCurve } from "./dentalCurveEngine";
import type { AxialMIPSlab, CbctHuCalibrationResult, OcclusalDensitySliceProfile, PolarRidgeRayResult } from "./cbctAutoArchTypes";
import { calibrateVolumeFromCbct, computeOcclusalDensityProfile } from "./cbctAutoArchTypes";
import { extractAxialMIPSlab, sampleMipHUContinuous } from "./autoArch/axialMipExtractor";
import { estimateVolumeOcclusalPlaneTilt, findOcclusalZPlane } from "./autoArch/occlusalZPlaneDetector";
import { findDensityPeaks } from "./autoArch/occlusalPeakUtils";
import { computeJawCenter } from "./autoArch/polarRayTracer";
import { detectDentalArchCentroids } from "./autoArch/fdiAnchorHarmonizer";
import { traceAdaptiveBoneRidgeTails } from "./autoArch/adaptiveBoneTails";
import {
	classifyCbctJawGeometry,
	collapseToMagneticControlPoints,
	computeOptimalTroughThicknessMm,
} from "@dental/shared/radiology";

export type { AxialMIPSlab, CbctHuCalibrationResult, OcclusalDensitySliceProfile, PolarRidgeRayResult };
export {
	calibrateVolumeFromCbct,
	computeOcclusalDensityProfile,
	findOcclusalZPlane,
	estimateVolumeOcclusalPlaneTilt,
	extractAxialMIPSlab,
	sampleMipHUContinuous,
	detectDentalArchCentroids,
	traceAdaptiveBoneRidgeTails,
};
export {
	calibrateIntraVolumeHu,
	clampMetalStreakHu,
	type IntraVolumeHuCalibrationReport,
} from "./cbctIntraVolumeHuCalibrator";
export {
	detectAutoArchSplineV2,
	classifyArchFormGeometry4,
	sampleCubicBSplineArch,
	sampleCentripetalCatmullRomArch,
	smoothMasked1D,
	applyFrontArchFade,
	extractSpineFilteredRidgeControlPoints,
	type ArchFormGeometry4,
	type AutoArchSplineV2Result,
} from "./autoArchSplineV2";

/**
 * Magnetically snaps a manually dragged control point toward the local cortical bone crest
 * within maxRadiusMm (bypassed when user holds Alt).
 */
export function snapWorldPointToAlveolarRidge(
	mip: AxialMIPSlab,
	targetMm: Point2D,
	maxRadiusMm = 3.0,
	calibration?: CbctHuCalibrationResult,
): Point2D {
	const boneFloor = Math.max(280, calibration?.cancellousBoneThresholdHu ?? 350);
	const metalCap = Math.min(3500, Math.max(2800, calibration?.metalArtifactThresholdHu ?? 2800));
	const step = 0.5;
	let sumW = 0;
	let sumX = 0;
	let sumY = 0;

	for (let dy = -maxRadiusMm; dy <= maxRadiusMm; dy += step) {
		for (let dx = -maxRadiusMm; dx <= maxRadiusMm; dx += step) {
			const dist = Math.hypot(dx, dy);
			if (dist > maxRadiusMm) continue;
			const px = targetMm.x + dx;
			const py = targetMm.y + dy;
			const hu = Math.min(sampleMipHUContinuous(mip, px, py), metalCap);
			if (hu >= boneFloor) {
				const w = (hu - boneFloor + 40) * (1 - dist / (maxRadiusMm + 0.5));
				sumW += w;
				sumX += w * px;
				sumY += w * py;
			}
		}
	}

	if (sumW > 0) {
		return {
			x: Number((sumX / sumW).toFixed(2)),
			y: Number((sumY / sumW).toFixed(2)),
		};
	}
	return { x: Number(targetMm.x.toFixed(2)), y: Number(targetMm.y.toFixed(2)) };
}

/**
 * Fully automated end-to-end 0-ML Auto-Arch v2 pipeline:
 * 1. Intra-volume HU calibration (supports unsigned/shifted scales)
 * 2. Canonical Z plane detection (dentate, closed bite, edentulous, small FOV)
 * 3. Tilted occlusal plane RANSAC/IRLS (Pitch ±20° / Roll ±15°)
 * 4. Pre-MIP >2800 HU metal suppression + 3x3 median
 * 5. 4-geometry jaw classification (full / hemi / maxilla / mandible + pediatric)
 * 6. Geometry-aware polar ridge ray tracing (no forced symmetry on hemi/asymmetric/small FOV)
 * 7. Optimal T_opt focal trough & 5 large magnetic control points
 */
export function autoDetectDentalArch(
	volume: CbctVoxelVolume,
	jawType: "mandible" | "maxilla" = "mandible",
	focalTroughThicknessMm = 12.0,
	extendRetromolarMm = 0,
): DentalArchCurve {
	const calibration = calibrateVolumeFromCbct(volume);
	const centerZMm = findOcclusalZPlane(volume, jawType, calibration);
	const occlusalPlaneTilt = estimateVolumeOcclusalPlaneTilt(volume, centerZMm, jawType, calibration);
	const mipSlab = extractAxialMIPSlab(volume, occlusalPlaneTilt.centerZMm, 8.0, "mip", {
		suppressMetalArtifacts: true,
		calibration,
		tiltedPlane: occlusalPlaneTilt,
	});
	const jawCenter = computeJawCenter(mipSlab, calibration);
	const fovWidthMm = volume.dimensions.width * (volume.spacingMm.x || 0.25);
	const fovHeightMm = volume.dimensions.height * (volume.spacingMm.y || 0.25);
	const fovDepthMm = volume.dimensions.depth * Math.abs(volume.spacingMm.z || 0.25);

	// Detect whether volume contains one jaw or both jaws via Z-profile peaks + vertical bone span
	const zProfile = computeOcclusalDensityProfile(volume, 6, 6, calibration);
	const enamelPeaks = findDensityPeaks(zProfile, (p) => p.smoothedEnamel, 0.3);
	const bonePeaks = enamelPeaks.length > 0 ? enamelPeaks : findDensityPeaks(zProfile, (p) => p.smoothedBone, 0.3);
	const firstPeak = bonePeaks[0];
	const lastPeak = bonePeaks[bonePeaks.length - 1];
	const zPeakSpanMm =
		bonePeaks.length >= 2 && firstPeak && lastPeak
			? Math.abs(lastPeak.zMm - firstPeak.zMm)
			: 0;

	let maxBoneVal = 0;
	for (const p of zProfile) {
		if (p.smoothedBone > maxBoneVal) maxBoneVal = p.smoothedBone;
	}
	let zMinBone = Number.POSITIVE_INFINITY;
	let zMaxBone = Number.NEGATIVE_INFINITY;
	let zWeightedSum = 0;
	let zWeightTotal = 0;
	for (const p of zProfile) {
		if (p.smoothedBone >= maxBoneVal * 0.25) {
			if (p.zMm < zMinBone) zMinBone = p.zMm;
			if (p.zMm > zMaxBone) zMaxBone = p.zMm;
		}
		zWeightedSum += p.zMm * p.smoothedBone;
		zWeightTotal += p.smoothedBone;
	}
	const zBoneExtentMm = Number.isFinite(zMinBone) && Number.isFinite(zMaxBone) ? zMaxBone - zMinBone : 0;
	const zCenterBone = zWeightTotal > 0 ? zWeightedSum / zWeightTotal : 0;
	let lowerHalfBone = 0;
	let upperHalfBone = 0;
	for (const p of zProfile) {
		if (p.zMm < zCenterBone - 4.0 && p.smoothedBone > lowerHalfBone) lowerHalfBone = p.smoothedBone;
		if (p.zMm > zCenterBone + 4.0 && p.smoothedBone > upperHalfBone) upperHalfBone = p.smoothedBone;
	}
	const hasBothJawsInVolume =
		zPeakSpanMm >= 8.0 ||
		(fovDepthMm >= 62 &&
			zBoneExtentMm >= 26 &&
			lowerHalfBone >= maxBoneVal * 0.18 &&
			upperHalfBone >= maxBoneVal * 0.18);

	const geomClass = classifyCbctJawGeometry({
		fovWidthMm,
		fovHeightMm,
		fovDepthMm,
		centroidXMm: jawCenter.centerX,
		requestedJawType: jawType,
		...(jawCenter.hasSignal ? { detectedArchWidthMm: jawCenter.archSpanXMm } : {}),
		hasUpperJawSignal: hasBothJawsInVolume || jawType === "maxilla",
		hasLowerJawSignal: hasBothJawsInVolume || jawType === "mandible",
	});

	const isHemiByFov =
		jawCenter.isHemiJaw ||
		(fovWidthMm <= 65 && jawCenter.archSpanXMm < 44);
	const effectiveJawClass = isHemiByFov
		? jawCenter.centerX <= 0
			? "hemi_jaw_right"
			: "hemi_jaw_left"
		: geomClass.jawClass;

	const anchors = detectDentalArchCentroids(mipSlab, jawType, {
		calibration,
		jawClass: effectiveJawClass,
		isSmallFov: geomClass.isSmallFov,
	});

	// Detect edentulous jaw from real enamel-to-bone integral ratio + spatial arch coverage (titanium pins != tooth row)
	let jawEnamelSum = 0;
	let jawBoneSum = 0;
	for (const p of zProfile) {
		if (Math.abs(p.zMm - occlusalPlaneTilt.centerZMm) <= 10.0) {
			jawEnamelSum += p.enamelIntegral;
			jawBoneSum += p.boneIntegral + p.cancellousIntegral * 0.35;
		}
	}
	let distributedCrownStations = 0;
	const enamelMin = Math.max(1500, calibration.enamelThresholdHu);
	const titaniumCoreMin = Math.max(3650, (calibration.metalArtifactThresholdHu || 3200) + 600);
	for (const a of anchors) {
		// mipSlab values are already shifted into calibrated HU by extractAxialMIPSlab
		const rawAtAnchor = sampleMipHUContinuous(mipSlab, a.positionMm.x, a.positionMm.y);
		const peakNearby = Math.max(
			rawAtAnchor,
			sampleMipHUContinuous(mipSlab, a.positionMm.x + 1.5, a.positionMm.y),
			sampleMipHUContinuous(mipSlab, a.positionMm.x - 1.5, a.positionMm.y),
			sampleMipHUContinuous(mipSlab, a.positionMm.x, a.positionMm.y + 1.5),
			sampleMipHUContinuous(mipSlab, a.positionMm.x, a.positionMm.y - 1.5),
		);
		if (rawAtAnchor >= enamelMin && peakNearby < titaniumCoreMin) {
			distributedCrownStations++;
		}
	}
	const enamelRatio = jawBoneSum > 0 ? jawEnamelSum / jawBoneSum : 0;
	const isEdentulous =
		jawCenter.hasSignal === false ||
		jawBoneSum <= 0 ||
		enamelRatio < 0.04 ||
		(distributedCrownStations <= 2 && enamelRatio < 0.22);

	const effectiveExtendMm = jawCenter.isHemiJaw || geomClass.isSmallFov ? 0 : extendRetromolarMm;
	const extraControlPoints =
		effectiveExtendMm > 0
			? traceAdaptiveBoneRidgeTails(mipSlab, anchors, effectiveExtendMm, jawCenter.anteriorSignY)
			: undefined;

	const optimalTroughThicknessMm = computeOptimalTroughThicknessMm({
		isEdentulous,
		isPediatric: geomClass.isPediatricSuspected,
	});
	const magneticControlPoints = collapseToMagneticControlPoints(
		anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
	);

	return buildDentalArchCurve(
		anchors,
		jawType,
		focalTroughThicknessMm,
		occlusalPlaneTilt.centerZMm,
		extendRetromolarMm,
		extraControlPoints,
		undefined,
		{
			jawGeometryClass: effectiveJawClass,
			isSmallFov: geomClass.isSmallFov,
			isPediatricSuspected: geomClass.isPediatricSuspected,
			occlusalPlaneTilt,
			huCalibration: calibration,
			magneticControlPoints,
			optimalTroughThicknessMm,
			isEdentulous,
		},
	);
}
