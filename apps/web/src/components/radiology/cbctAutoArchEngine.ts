/**
 * DENTE CRM — CBCT Auto-Arch Mathematical Engine (Facade)
 * Pure scale- and scanner-invariant 0-ML pipeline powered by SSOT `cbctFovTaxonomy`,
 * unified affine HU calibration, structure-aware metal suppression, head-frame alignment,
 * adaptive 6-class FOV routing, and bounded `<= 256×256` working grid for 4 GB RAM hosts.
 */

import type { CbctVoxelVolume } from "./cbctMprMath";
import type { Point2D } from "./cbctCaliperNerveMath";
import { type DentalArchCurve, buildDentalArchCurve } from "./dentalCurveEngine";
import type {
	AxialMIPSlab,
	CbctHuCalibrationResult,
	OcclusalDensitySliceProfile,
	PolarRidgeRayResult,
} from "./cbctAutoArchTypes";
import type { CbctDualJawTroughRecommendation } from "./archSpline/cbctArchSplineTypes";
import { calibrateVolumeFromCbct, computeOcclusalDensityProfile } from "./cbctAutoArchTypes";
import { extractAxialMIPSlab, sampleMipHUContinuous, sampleRawMetalMask2D } from "./autoArch/axialMipExtractor";
import { estimateVolumeOcclusalPlaneTilt, findOcclusalZPlane } from "./autoArch/occlusalZPlaneDetector";
import { findDensityPeaks } from "./autoArch/occlusalPeakUtils";
import { computeJawCenter } from "./autoArch/polarRayTracer";
import { detectDentalArchCentroids } from "./autoArch/fdiAnchorHarmonizer";
import { traceAdaptiveBoneRidgeTails } from "./autoArch/adaptiveBoneTails";
import { alignCbctHeadMidline } from "./mpr/cbctHeadMidlineAlign";
import { buildFusedBoneSlab, refineArchWithViterbiAndAssess } from "./autoArch/ridgeViterbiArchSolver";
import {
	createArchHeadFrame,
	IDENTITY_ARCH_HEAD_FRAME,
	measureDualJawApOffsetAndTroughDirectly,
} from "./autoArch/archOrientationAndFit";
import {
	applyHuCalibration,
	classifyCbctFovTaxonomy,
	collapseToAdaptiveMagneticHandles,
	computeOptimalTroughThicknessMm,
	estimateEffectiveFovDimensionsMm,
	toLegacyJawGeometryClass,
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

const WORKING_ARCH_MIP_MAX_DIM = 256;

/**
 * Classifies single-jaw Z crops (`maxilla_only` vs `mandible_only`) strictly from 3D physics:
 * - Maxilla sits BELOW alveolar bone, palate, nasal cavity & sinuses (`boneZ > enamZ` & high superior air)
 * - Mandible sits ABOVE mandibular body, symphysis & chin (`boneZ < enamZ` & low superior air).
 * Returns `"unknown"` when evidence is ambiguous or FOV is tall enough to hold both jaws.
 */
function resolveVolumeZDirectionSign(volume: CbctVoxelVolume): 1 | -1 {
	const iop = volume.imageOrientationPatient;
	let normalZSign: 1 | -1 = 1;
	if (iop && iop.length >= 6) {
		const rx = iop[0];
		const ry = iop[1];
		const cx = iop[3];
		const cy = iop[4];
		if (
			typeof rx === "number" &&
			typeof ry === "number" &&
			typeof cx === "number" &&
			typeof cy === "number" &&
			Number.isFinite(rx) &&
			Number.isFinite(ry) &&
			Number.isFinite(cx) &&
			Number.isFinite(cy)
		) {
			const nz = rx * cy - ry * cx;
			if (Math.abs(nz) > 1e-4) {
				normalZSign = nz < 0 ? -1 : 1;
			}
		}
	}
	const spacingSign: 1 | -1 = volume.spacingMm.z < 0 ? -1 : 1;
	return (normalZSign * spacingSign) as 1 | -1;
}

function inferSingleJawPresenceFromVolume(
	volume: CbctVoxelVolume,
	calibration: CbctHuCalibrationResult,
	effHeightZMm: number,
): "maxilla_only" | "mandible_only" | "unknown" {
	const data = volume.data;
	if (!data || volume.isDisposed || effHeightZMm >= 58 || volume.dimensions.depth < 10) {
		return "unknown";
	}
	const { width: W, height: H, depth: D } = volume.dimensions;
	const sliceVox = W * H;
	const zLo = volume.originMm.z;
	const spZ = volume.spacingMm.z || 0.25;
	const zDirSign = resolveVolumeZDirectionSign(volume);
	const enamelMin = Math.max(1500, calibration.enamelThresholdHu);
	const cortMin = Math.max(550, calibration.corticalBoneThresholdHu);
	const metalCapHu = Math.max(cortMin + 1, calibration.metalArtifactThresholdHu);
	const metalSkip = Math.max(enamelMin + 400, metalCapHu + 400);
	const stepXY = Math.max(2, Math.floor(Math.min(W, H) / 72));
	const stepZ = Math.max(1, Math.floor(D / 36));
	let enamWZ = 0;
	let enamW = 0;
	let boneWZ = 0;
	let boneW = 0;
	for (let z = 0; z < D; z += stepZ) {
		const zOff = z * sliceVox;
		const zMm = zLo + z * spZ;
		for (let y = 0; y < H; y += stepXY) {
			const row = zOff + y * W;
			for (let x = 0; x < W; x += stepXY) {
				const hu = applyHuCalibration(data[row + x] ?? -1000, calibration);
				if (hu >= enamelMin && hu < metalSkip) {
					const w = hu - enamelMin;
					enamWZ += zMm * w;
					enamW += w;
				}
				if (hu >= cortMin) {
					const w = Math.min(hu, metalCapHu) - cortMin;
					boneWZ += zMm * w;
					boneW += w;
				}
			}
		}
	}
	if (enamW < 200 || boneW < 200) return "unknown";
	const boneMinusEnamMm = (boneWZ / boneW - enamWZ / enamW) * zDirSign;

	const bandAirPct = (f0: number, f1: number): number => {
		let air = 0;
		let tot = 0;
		const z0 = Math.max(0, Math.floor(D * f0));
		const z1 = Math.min(D - 1, Math.floor(D * f1));
		for (let z = z0; z <= z1; z += stepZ) {
			const zOff = z * sliceVox;
			for (let y = Math.floor(H * 0.12); y <= Math.floor(H * 0.78); y += stepXY) {
				const row = zOff + y * W;
				let lX = -1;
				let rX = -1;
				for (let x = 0; x < W; x += stepXY) {
					if (applyHuCalibration(data[row + x] ?? -1000, calibration) > -100) {
						lX = x;
						break;
					}
				}
				if (lX < 0) continue;
				for (let x = W - 1; x >= lX; x -= stepXY) {
					if (applyHuCalibration(data[row + x] ?? -1000, calibration) > -100) {
						rX = x;
						break;
					}
				}
				if (rX - lX < W * 0.2) continue;
				const xs0 = Math.ceil(lX + (rX - lX) * 0.12);
				const xs1 = Math.floor(lX + (rX - lX) * 0.88);
				for (let x = xs0; x <= xs1; x += stepXY) {
					tot++;
					if (applyHuCalibration(data[row + x] ?? -1000, calibration) <= -600) air++;
				}
			}
		}
		return tot >= 20 ? (air * 100) / tot : 0;
	};
	const airBand0 = bandAirPct(0.08, 0.38);
	const airBand1 = bandAirPct(0.62, 0.92);
	const airLow = zDirSign >= 0 ? airBand0 : airBand1;
	const airHigh = zDirSign >= 0 ? airBand1 : airBand0;
	if (boneMinusEnamMm >= 3.0 && airHigh >= 10.0 && airHigh >= airLow + 5.0) {
		return "maxilla_only";
	}
	if (boneMinusEnamMm <= -3.0 && airHigh <= 5.0) {
		return "mandible_only";
	}
	return "unknown";
}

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
 * End-to-end universal 0-ML Auto-Arch pipeline:
 * 1. Effective FOV dimensions (strips cylindrical padding generically)
 * 2. Single-pass HU calibration (additive shift & affine gain scales)
 * 3. Shared Z-axis density profile, multi-peak outer-cluster Z plane, tilted plane RANSAC/IRLS
 * 4. Working-grid (<= 256×256) axial MIP with structure-aware metal/bracket suppression
 * 5. Head-frame midline/yaw alignment (gated on bilateral symmetry)
 * 6. SSOT 6-class FOV taxonomy (`fovSizeTier × anatomicalSpan × jawPresence`) with zero jawType tautology
 * 7. Strategy-routed ridge tracing (local PCA chord / hemi spline / asymmetric-aware polar-harmonic U-fit)
 * 8. Direct 3D opposing-jaw trough sampling & adaptive 2..5 magnetic control handles
 */
export function autoDetectDentalArch(
	volume: CbctVoxelVolume,
	jawType: "mandible" | "maxilla" = "mandible",
	focalTroughThicknessMm?: number,
	extendRetromolarMm = 0,
): DentalArchCurve {
	const rawWidthMm = volume.dimensions.width * (volume.spacingMm.x || 0.25);
	const rawApMm = volume.dimensions.height * (volume.spacingMm.y || 0.25);
	const rawHeightZMm = volume.dimensions.depth * Math.abs(volume.spacingMm.z || 0.25);
	const effFov = estimateEffectiveFovDimensionsMm({
		rawWidthMm,
		rawApMm,
		rawHeightZMm,
		data: volume.data,
		dims: volume.dimensions,
		spacingMm: volume.spacingMm,
	});

	const calibration = calibrateVolumeFromCbct(volume);
	const profStep = volume.dimensions.width * volume.dimensions.height > 180_000 ? 6 : 4;
	const zProfile = computeOcclusalDensityProfile(volume, profStep, profStep, calibration);
	const centerZMm = findOcclusalZPlane(volume, jawType, calibration, zProfile);
	const rawOcclusalPlaneTilt = estimateVolumeOcclusalPlaneTilt(volume, centerZMm, jawType, calibration);
	// Inter-jaw Z-order guard: prevent independent 2D Hough tilt from hopping onto the opposing arch
	// (observed on CT10: flat -8.40/0.00 inverted to -3.168/-4.031, and CT6: mand jumped +7.23 mm!).
	// Distinguish a single severely tilted arch (where BOTH flat modes converge onto the exact same
	// steep plane, e.g. Pitch +13° / Roll -8°) from two genuine parallel arches crossing/inverting.
	const oppJawForTilt = jawType === "mandible" ? "maxilla" : "mandible";
	const oppFlatZMm = findOcclusalZPlane(volume, oppJawForTilt, calibration, zProfile);
	let occlusalPlaneTilt = rawOcclusalPlaneTilt;
	if (rawOcclusalPlaneTilt.isCorrected && Math.abs(oppFlatZMm - centerZMm) >= 3.0) {
		const oppTilt = estimateVolumeOcclusalPlaneTilt(volume, oppFlatZMm, oppJawForTilt, calibration);
		const isSteepTilt = Math.max(Math.abs(rawOcclusalPlaneTilt.pitchDeg), Math.abs(rawOcclusalPlaneTilt.rollDeg)) >= 5.0;
		const dPitch = Math.abs(oppTilt.pitchDeg - rawOcclusalPlaneTilt.pitchDeg);
		const dRoll = Math.abs(oppTilt.rollDeg - rawOcclusalPlaneTilt.rollDeg);
		const isSameSingleTiltedPlane =
			isSteepTilt &&
			oppTilt.isCorrected &&
			Math.abs(oppTilt.centerZMm - rawOcclusalPlaneTilt.centerZMm) <= 3.0 &&
			dPitch <= 3.0 &&
			dRoll <= 3.0;
		const isMand = jawType === "mandible";
		// Two genuinely tilted parallel arches (e.g. Pitch +14° / Roll -10°): `centerZMm` is the z-intercept
		// at world (0,0), which legitimately shifts far from flat centerZMm when anterior teeth sit at y=-30 mm.
		// Trust both planes strictly when they agree on pitch/roll within 4.5° AND stay properly Z-ordered.
		const areParallelOrderedDualPlanes =
			oppTilt.isCorrected &&
			dPitch <= 4.5 &&
			dRoll <= 4.5 &&
			(isMand
				? rawOcclusalPlaneTilt.centerZMm < oppTilt.centerZMm - 2.5
				: rawOcclusalPlaneTilt.centerZMm > oppTilt.centerZMm + 2.5);
		if (!isSameSingleTiltedPlane && !areParallelOrderedDualPlanes) {
			const flatOrdered = isMand ? centerZMm < oppFlatZMm : centerZMm > oppFlatZMm;
			if (flatOrdered) {
				const midZMm = (centerZMm + oppFlatZMm) * 0.5;
				const crossedMidline = isMand
					? rawOcclusalPlaneTilt.centerZMm >= midZMm - 0.5
					: rawOcclusalPlaneTilt.centerZMm <= midZMm + 0.5;
				const crossedOppPlane =
					oppTilt.isCorrected &&
					(isMand
						? rawOcclusalPlaneTilt.centerZMm >= oppTilt.centerZMm - 2.0
						: rawOcclusalPlaneTilt.centerZMm <= oppTilt.centerZMm + 2.0);
				const largeOppPull = Math.abs(rawOcclusalPlaneTilt.centerZMm - centerZMm) > 4.5 &&
					(isMand ? rawOcclusalPlaneTilt.centerZMm > centerZMm : rawOcclusalPlaneTilt.centerZMm < centerZMm);
				if (crossedMidline || crossedOppPlane || largeOppPull) {
					occlusalPlaneTilt = {
						...rawOcclusalPlaneTilt,
						centerZMm,
						slopeXMmPerMm: 0,
						slopeYMmPerMm: 0,
						pitchDeg: 0,
						rollDeg: 0,
						isCorrected: false,
					};
				}
			}
		}
	}

	// Dual-slab separation (Mandate: eliminate single 8mm MIP bleeding metal & rami across arches!):
	// 1. `dentalSlab`: thin 4.0 mm MIP for crowns, enamel peaks, and metal mask.
	// 2. `alveolarRootSlab`: 4.5 mm trimmed P75 slab shifted toward roots (±5.5 mm) where metal
	//    streaks fade and the continuous horseshoe alveolar bone remains intact across Kennedy I–IV.
	const dentalSlab = extractAxialMIPSlab(volume, occlusalPlaneTilt.centerZMm, 4.0, "mip", {
		suppressMetalArtifacts: true,
		maxGridDim: WORKING_ARCH_MIP_MAX_DIM,
		calibration,
		tiltedPlane: occlusalPlaneTilt,
	});
	const zMinVol = volume.originMm.z;
	const zMaxVol = volume.originMm.z + Math.max(0, volume.dimensions.depth - 1) * (volume.spacingMm.z || 0.25);
	const volZLo = Math.min(zMinVol, zMaxVol);
	const volZHi = Math.max(zMinVol, zMaxVol);
	const rootDirSign = jawType === "mandible" ? -1 : 1;
	const rootShiftMm = Math.min(6.0, Math.max(3.5, (volZHi - volZLo) * 0.08));
	const preferredRootZ = Math.max(volZLo + 2.5, Math.min(volZHi - 2.5, occlusalPlaneTilt.centerZMm + rootDirSign * rootShiftMm));
	const rootPlaneTilt = { ...occlusalPlaneTilt, centerZMm: preferredRootZ };
	const alveolarRootSlab = extractAxialMIPSlab(volume, preferredRootZ, 4.5, "p75", {
		suppressMetalArtifacts: true,
		maxGridDim: WORKING_ARCH_MIP_MAX_DIM,
		calibration,
		tiltedPlane: rootPlaneTilt,
	});
	// Fused metal-free working slab: uses root bone beneath metal crowns while retaining
	// full signal on rootless/sinus-adjacent scans (never drops bone to empty soft tissue!).
	const workingBoneSlab = buildFusedBoneSlab(dentalSlab, alveolarRootSlab, calibration);
	const mipSlab = workingBoneSlab;

	// Head midline alignment gated on physical width >= 62 mm and bilateral symmetry score >= 0.72
	const alignRes =
		effFov.effWidthMm >= 62
			? alignCbctHeadMidline({
					volume,
					calibration,
					maxGridSize: 88,
					maxShiftMm: 18,
					maxYawDeg: 22,
					skipPitch: true,
			  })
			: null;
	const applyYaw =
		alignRes !== null &&
		alignRes.ok &&
		alignRes.symmetryScore >= 0.72 &&
		alignRes.boneCoverageRatio <= 0.68 &&
		Math.abs(alignRes.yawDeg) <= 22;
	const headFrame =
		applyYaw && alignRes !== null && alignRes.ok
			? createArchHeadFrame(alignRes.midlineXMm, alignRes.centerYMm, alignRes.yawDeg, true)
			: IDENTITY_ARCH_HEAD_FRAME;
	const headAlignmentMeta =
		alignRes !== null && alignRes.ok
			? {
					midlineXMm: alignRes.midlineXMm,
					centerYMm: alignRes.centerYMm,
					yawDeg: alignRes.yawDeg,
					rollDeg: alignRes.rollDeg,
					symmetryScore: alignRes.symmetryScore,
					applied: headFrame.applied,
			  }
			: undefined;

	const jawCenter = computeJawCenter(workingBoneSlab, calibration, headFrame);

	// Detect physical single-jaw vs dual-jaw presence strictly from Z profile (NEVER mix UI jawType!)
	const enamelPeaks = findDensityPeaks(zProfile, (p) => p.smoothedEnamel, 0.25);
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
		(effFov.effHeightZMm >= 62 &&
			zBoneExtentMm >= 26 &&
			lowerHalfBone >= maxBoneVal * 0.18 &&
			upperHalfBone >= maxBoneVal * 0.18);

	// Narrow elongated FOV (width < 60 mm with AP/width >= 1.25) physically cannot hold a full bilateral
	// adult arch without compressing into a false U-loop around a single quadrant or metal cluster.
	const isElongatedNarrowSegment =
		effFov.effWidthMm < 60 &&
		effFov.effApMm >= effFov.effWidthMm * 1.25 &&
		!jawCenter.isPartialFrontOnly;

	const singleJawPresence = hasBothJawsInVolume
		? "both_jaws"
		: inferSingleJawPresenceFromVolume(volume, calibration, effFov.effHeightZMm);
	const hasUpperJawSignal = singleJawPresence === "both_jaws" || singleJawPresence === "maxilla_only";
	const hasLowerJawSignal = singleJawPresence === "both_jaws" || singleJawPresence === "mandible_only";

	// Pre-classification taxonomy for routing strategy (without UI jawType tautology!)
	// Always pass UN-SHIFTED `rawBoneCentroidXMm` (`teethU`), NEVER the ±20 mm arc-circle `centerX`!
	const rawBoneCentroidX = jawCenter.rawBoneCentroidXMm ?? jawCenter.centerX;
	const prelimTaxonomy = classifyCbctFovTaxonomy({
		effWidthMm: effFov.effWidthMm,
		effApMm: effFov.effApMm,
		effHeightZMm: effFov.effHeightZMm,
		isCircularPaddingTrimmed: effFov.isCircularPaddingTrimmed,
		boneCentroidXMm: rawBoneCentroidX,
		referenceCenterXMm: jawCenter.referenceCenterXMm,
		fovMidXMm: (jawCenter.fovMinX + jawCenter.fovMaxX) * 0.5,
		...(jawCenter.hasSignal
			? {
					detectedArchWidthMm: jawCenter.archSpanXMm,
					detectedArchDepthMm: jawCenter.archDepthYMm,
			  }
			: {}),
		hasUpperJawSignal,
		hasLowerJawSignal,
		isPartialFrontOnly: jawCenter.isPartialFrontOnly,
		hasDisconnectedIslands: jawCenter.hasDisconnectedIslands,
		isUnilateralByGeometry: jawCenter.isHemiJaw,
		...(jawCenter.hemiArchPostUx !== undefined ? { hemiArchPostUx: jawCenter.hemiArchPostUx } : {}),
		isElongatedNarrowSegment,
	});
	const prelimLegacyClass = toLegacyJawGeometryClass(prelimTaxonomy);

	const rawAnchors = detectDentalArchCentroids(workingBoneSlab, jawType, {
		calibration,
		jawClass: prelimLegacyClass,
		isSmallFov: prelimTaxonomy.isSmallFov,
		headFrame,
		jawCenter,
		recommendedStrategy: prelimTaxonomy.recommendedStrategy,
	});

	// Detect true edentulism without discarding high-HU crowns/bridges or heavily tilted dentitions!
	const tiltBandZMm = occlusalPlaneTilt.isCorrected
		? Math.min(
				28.0,
				Math.max(
					10.0,
					Math.abs(jawCenter.archSpanXMm * occlusalPlaneTilt.slopeXMmPerMm) * 0.5 +
						Math.abs(jawCenter.archDepthYMm * occlusalPlaneTilt.slopeYMmPerMm) * 0.5 +
						8.0,
				),
		  )
		: 10.0;
	let jawEnamelSum = 0;
	let jawBoneSum = 0;
	for (const p of zProfile) {
		if (Math.abs(p.zMm - occlusalPlaneTilt.centerZMm) <= tiltBandZMm) {
			jawEnamelSum += p.enamelIntegral;
			jawBoneSum += p.boneIntegral + p.cancellousIntegral * 0.35;
		}
	}
	let naturalCrownStations = 0;
	let metalCrownStations = 0;
	const enamelMin = Math.max(1500, calibration.enamelThresholdHu);
	const slabEnamelFloor = Math.max(1150, calibration.enamelThresholdHu * 0.76);
	const rawMetalMask = dentalSlab.rawMetalMask2D;
	const boneFloorEd = Math.max(220, calibration.cancellousBoneThresholdHu);
	// Count true physical enamel / root-supported-metal crown area in the 2D dental slab so a
	// dentate small crop whose initial raw anchors sit slightly off-tooth is NEVER misclassified edentulous!
	let slabDentalPx = 0;
	const slabPixAreaMm2 = Math.max(0.04, dentalSlab.spacingMm.x * dentalSlab.spacingMm.y);
	const slabStride = dentalSlab.width * dentalSlab.height > 40_000 ? 2 : 1;
	for (let y = 0; y < dentalSlab.height; y += slabStride) {
		const rowOff = y * dentalSlab.width;
		for (let x = 0; x < dentalSlab.width; x += slabStride) {
			const idx = rowOff + x;
			const isMet = rawMetalMask !== undefined && (rawMetalMask[idx] ?? 0) !== 0;
			const dHu = dentalSlab.data[idx] ?? -1000;
			const rHu = alveolarRootSlab.data[idx] ?? -1000;
			if ((isMet && rHu >= boneFloorEd) || (!isMet && dHu >= slabEnamelFloor)) {
				slabDentalPx++;
			}
		}
	}
	const slabDentalAreaMm2 = slabDentalPx * slabStride * slabStride * slabPixAreaMm2;

	for (const a of rawAnchors) {
		const isMetalAtAnchor =
			rawMetalMask !== undefined &&
			sampleRawMetalMask2D(rawMetalMask, dentalSlab, a.positionMm.x, a.positionMm.y);
		const rawAtAnchor = sampleMipHUContinuous(dentalSlab, a.positionMm.x, a.positionMm.y);
		if (isMetalAtAnchor) {
			metalCrownStations++;
		} else if (rawAtAnchor >= enamelMin) {
			naturalCrownStations++;
		}
	}
	const enamelRatio = jawBoneSum > 0 ? jawEnamelSum / jawBoneSum : 0;
	const totalDentalStations = naturalCrownStations + metalCrownStations;
	// A patient with >= 4 crown stations OR >= 35 mm² of physical enamel/supported-metal crown area is dentate!
	const isEdentulous =
		jawCenter.hasSignal === false ||
		jawBoneSum <= 0 ||
		(slabDentalAreaMm2 < 35.0 &&
			metalCrownStations < 4 &&
			naturalCrownStations < 4 &&
			(enamelRatio < 0.04 || (totalDentalStations <= 2 && enamelRatio < 0.22)));

	// Final taxonomy including verified `isEdentulous` flag (prevents false pediatric flags on edentulous scans!)
	const finalTaxonomy = classifyCbctFovTaxonomy({
		effWidthMm: effFov.effWidthMm,
		effApMm: effFov.effApMm,
		effHeightZMm: effFov.effHeightZMm,
		isCircularPaddingTrimmed: effFov.isCircularPaddingTrimmed,
		boneCentroidXMm: rawBoneCentroidX,
		referenceCenterXMm: jawCenter.referenceCenterXMm,
		fovMidXMm: (jawCenter.fovMinX + jawCenter.fovMaxX) * 0.5,
		...(jawCenter.hasSignal
			? {
					detectedArchWidthMm: jawCenter.archSpanXMm,
					detectedArchDepthMm: jawCenter.archDepthYMm,
			  }
			: {}),
		hasUpperJawSignal,
		hasLowerJawSignal,
		isPartialFrontOnly: jawCenter.isPartialFrontOnly,
		isEdentulous,
		hasDisconnectedIslands: jawCenter.hasDisconnectedIslands,
		isUnilateralByGeometry: jawCenter.isHemiJaw,
		...(jawCenter.hemiArchPostUx !== undefined ? { hemiArchPostUx: jawCenter.hemiArchPostUx } : {}),
		isElongatedNarrowSegment,
	});
	const effectiveJawClass = toLegacyJawGeometryClass(finalTaxonomy);

	// Stage C+D: Globally optimal Viterbi DP medial-axis refinement + honest abstain status!
	const viterbi = refineArchWithViterbiAndAssess({
		anchors: rawAnchors,
		dentalSlab,
		rootSlab: alveolarRootSlab,
		calibration,
		taxonomy: finalTaxonomy,
		isEdentulous,
		isPartialFrontOnly: Boolean(jawCenter.isPartialFrontOnly),
		hasDisconnectedIslands: Boolean(jawCenter.hasDisconnectedIslands),
		headFrame,
		midlineU: jawCenter.centerX,
		anteriorSignY: jawCenter.anteriorSignY,
	});
	const anchors = viterbi.anchors;

	const effectiveExtendMm =
		finalTaxonomy.recommendedStrategy !== "full_arch_u_fit" ||
		finalTaxonomy.isSmallFov ||
		jawCenter.isPartialFrontOnly
			? 0
			: extendRetromolarMm;
	const extraControlPoints =
		effectiveExtendMm > 0
			? traceAdaptiveBoneRidgeTails(
					workingBoneSlab,
					anchors,
					effectiveExtendMm,
					jawCenter.anteriorSignY,
					headFrame,
					calibration,
			  )
			: undefined;

	// Direct 3D opposing-jaw trough sampling (0 extra full axial MIP slab!)
	let dualJawTrough: CbctDualJawTroughRecommendation | undefined;
	if (
		hasBothJawsInVolume &&
		finalTaxonomy.recommendedStrategy === "full_arch_u_fit" &&
		!jawCenter.isPartialFrontOnly
	) {
		const oppJawType = jawType === "mandible" ? "maxilla" : "mandible";
		const oppZMm = findOcclusalZPlane(volume, oppJawType, calibration, zProfile);
		if (Math.abs(oppZMm - occlusalPlaneTilt.centerZMm) >= 3.0) {
			dualJawTrough = measureDualJawApOffsetAndTroughDirectly(
				anchors,
				occlusalPlaneTilt.centerZMm,
				volume,
				oppZMm,
				calibration,
				3.0,
			);
		}
	}

	const optimalTroughThicknessMm = dualJawTrough
		? dualJawTrough.recommendedDualJawTroughMm
		: computeOptimalTroughThicknessMm({
				isEdentulous,
				isPediatric: finalTaxonomy.isPediatricSuspected,
		  });
	const magneticControlPoints = collapseToAdaptiveMagneticHandles(
		anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
		{
			jawType,
			fovSizeTier: finalTaxonomy.fovSizeTier,
			anatomicalSpan: finalTaxonomy.anatomicalSpan,
			isEdentulous,
		},
	);

	const effectiveFocalTroughMm =
		focalTroughThicknessMm !== undefined && Number.isFinite(focalTroughThicknessMm) && focalTroughThicknessMm > 0
			? focalTroughThicknessMm
			: optimalTroughThicknessMm;

	return buildDentalArchCurve(
		anchors,
		jawType,
		effectiveFocalTroughMm,
		occlusalPlaneTilt.centerZMm,
		effectiveExtendMm,
		extraControlPoints,
		undefined,
		{
			jawGeometryClass: effectiveJawClass,
			fovSizeTier: finalTaxonomy.fovSizeTier,
			anatomicalSpan: finalTaxonomy.anatomicalSpan,
			jawPresence: finalTaxonomy.jawPresence,
			recommendedStrategy: finalTaxonomy.recommendedStrategy,
			effWidthMm: finalTaxonomy.effWidthMm,
			effApMm: finalTaxonomy.effApMm,
			effHeightZMm: finalTaxonomy.effHeightZMm,
			isSmallFov: finalTaxonomy.isSmallFov,
			isPediatricSuspected: finalTaxonomy.isPediatricSuspected,
			isPartialFrontOnly: jawCenter.isPartialFrontOnly,
			occlusalPlaneTilt,
			huCalibration: calibration,
			magneticControlPoints,
			optimalTroughThicknessMm,
			isEdentulous,
			headAlignment: headAlignmentMeta,
			dualJawTrough,
			archFitStatus: viterbi.archFitStatus,
			archConfidence: viterbi.archConfidence,
			metalOccludedFraction: viterbi.metrics.metalOccludedFraction,
			archAbstainReasonsRu: viterbi.archAbstainReasonsRu,
		},
	);
}
