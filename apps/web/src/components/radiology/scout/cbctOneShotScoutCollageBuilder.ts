/**
 * cbctOneShotScoutCollageBuilder.ts — Builds CbctOneShotScoutCollageV1 (4-panel collage)
 * from real CBCT voxels + 0-ML Analytics draft, and executes Analytics Guard on VLM output.
 */

import {
	applyAnalyticsGuardToMagneticPoints,
	cbctOneShotScoutCollageRequestSchema,
	collapseToMagneticControlPoints,
	worldMmToScoutNorm,
	type CbctOneShotScoutCollageRequestV1,
	type CbctOneShotScoutVerdictV1,
	type MagneticArchControlPoint,
	type NormalizedArchPoint5,
	type ScoutPanelBoundsMm,
} from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { extractObliqueMprSlice, DEFAULT_OBLIQUE_ROTATION } from "../cbctMprMath";
import {
	autoDetectDentalArch,
	buildDentalArchCurve,
	reconstructPanoramicView,
	updateMagneticArchControlPoint,
	type DentalArchCurve,
} from "../dentalCurveEngine";
import { calibrateVolumeFromCbct, extractAxialMIPSlab, sampleMipHUContinuous } from "../cbctAutoArchEngine";
import { encodeRgbaToBase64Png, renderPanelsCollageRgba } from "./cbctCollagePngEncoder";

export interface BuildOneShotScoutCollageOptions {
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly targetWidthPx?: number | undefined;
	readonly targetHeightPx?: number | undefined;
	readonly existingMaxillaArch?: DentalArchCurve | undefined;
	readonly existingMandibleArch?: DentalArchCurve | undefined;
}

export interface BuiltOneShotScoutPayload {
	readonly request: CbctOneShotScoutCollageRequestV1;
	readonly maxillaArch: DentalArchCurve;
	readonly mandibleArch: DentalArchCurve;
	readonly calibrationBoneFloorHu: number;
}

function mipToGrayRgba(mipData: Float32Array, width: number, height: number, windowWidth = 4200, windowLevel = 900): Uint8ClampedArray {
	const rgba = new Uint8ClampedArray(width * height * 4);
	const low = windowLevel - windowWidth / 2;
	const invW = 255 / Math.max(1, windowWidth);
	for (let i = 0; i < width * height; i++) {
		const hu = mipData[i] ?? -1000;
		const v = Math.max(0, Math.min(255, Math.round((hu - low) * invW)));
		const o = i * 4;
		rgba[o] = v;
		rgba[o + 1] = v;
		rgba[o + 2] = v;
		rgba[o + 3] = 255;
	}
	return rgba;
}

function toNormalizedPoints5(
	pts: readonly MagneticArchControlPoint[],
	bounds: ScoutPanelBoundsMm,
): NormalizedArchPoint5[] {
	const roles: readonly NormalizedArchPoint5["role"][] = [
		"right_molar",
		"right_canine",
		"incisal_midline",
		"left_canine",
		"left_molar",
	];
	return roles.map((role, idx) => {
		const p = pts[idx] ?? { xMm: 0, yMm: 0, index: idx, role, label: role };
		const norm = worldMmToScoutNorm(p.xMm, p.yMm, bounds);
		return {
			index: idx,
			role,
			xNorm: norm.xNorm,
			yNorm: norm.yNorm,
			confidence: 0.85,
		};
	});
}

export function buildCbctOneShotScoutCollage(
	volume: CbctVoxelVolume,
	options: BuildOneShotScoutCollageOptions = {},
): BuiltOneShotScoutPayload {
	const collageWidthPx = options.targetWidthPx ?? 2048;
	const collageHeightPx = options.targetHeightPx ?? 1536;
	const calibration = calibrateVolumeFromCbct(volume);

	const maxillaArch = options.existingMaxillaArch ?? autoDetectDentalArch(volume, "maxilla");
	const mandibleArch = options.existingMandibleArch ?? autoDetectDentalArch(volume, "mandible");

	const zMax = maxillaArch.planeZMm ?? volume.originMm.z + volume.physicalSizeMm.z * 0.62;
	const zMand = mandibleArch.planeZMm ?? volume.originMm.z + volume.physicalSizeMm.z * 0.38;

	const maxMip = extractAxialMIPSlab(volume, zMax, 8.0, "mip", {
		suppressMetalArtifacts: true,
		calibration,
		...(maxillaArch.occlusalPlaneTilt !== undefined ? { tiltedPlane: maxillaArch.occlusalPlaneTilt } : {}),
	});
	const mandMip = extractAxialMIPSlab(volume, zMand, 8.0, "mip", {
		suppressMetalArtifacts: true,
		calibration,
		...(mandibleArch.occlusalPlaneTilt !== undefined ? { tiltedPlane: mandibleArch.occlusalPlaneTilt } : {}),
	});

	const maxillaBoundsMm: ScoutPanelBoundsMm = {
		minXMm: maxMip.originMm.x,
		maxXMm: maxMip.originMm.x + Math.max(1, maxMip.width - 1) * maxMip.spacingMm.x,
		minYMm: maxMip.originMm.y,
		maxYMm: maxMip.originMm.y + Math.max(1, maxMip.height - 1) * maxMip.spacingMm.y,
		zPlaneMm: zMax,
	};
	const mandibleBoundsMm: ScoutPanelBoundsMm = {
		minXMm: mandMip.originMm.x,
		maxXMm: mandMip.originMm.x + Math.max(1, mandMip.width - 1) * mandMip.spacingMm.x,
		minYMm: mandMip.originMm.y,
		maxYMm: mandMip.originMm.y + Math.max(1, mandMip.height - 1) * mandMip.spacingMm.y,
		zPlaneMm: zMand,
	};

	const maxMag5 =
		maxillaArch.magneticControlPoints && maxillaArch.magneticControlPoints.length === 5
			? maxillaArch.magneticControlPoints
			: collapseToMagneticControlPoints(
					maxillaArch.anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
					{ jawType: "maxilla", isEdentulous: maxillaArch.isEdentulous },
				);
	const mandMag5 =
		mandibleArch.magneticControlPoints && mandibleArch.magneticControlPoints.length === 5
			? mandibleArch.magneticControlPoints
			: collapseToMagneticControlPoints(
					mandibleArch.anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
					{ jawType: "mandible", isEdentulous: mandibleArch.isEdentulous },
				);
	const maxNorm5 = toNormalizedPoints5(maxMag5, maxillaBoundsMm);
	const mandNorm5 = toNormalizedPoints5(mandMag5, mandibleBoundsMm);

	// Midline sagittal slice for jaw separation & incisal/sinus overview
	const sagittalCenter = {
		x: (maxMag5[2]?.xMm ?? mandMag5[2]?.xMm ?? 0),
		y: volume.originMm.y + volume.physicalSizeMm.y * 0.5,
		z: (zMax + zMand) * 0.5,
	};
	const sagSlice = extractObliqueMprSlice(volume, "sagittal", sagittalCenter, DEFAULT_OBLIQUE_ROTATION, {
		windowWidth: 4200,
		windowLevel: 900,
		slabMode: "mip",
		slabThicknessMm: 8.0,
	});

	// Rough panoramic OPG reconstruction (metal suppressed by window, variable focal trough)
	const roughOpg = reconstructPanoramicView(volume, mandibleArch, {
		windowWidth: 4400,
		windowLevel: 1000,
		projectionMode: "ray_sum",
		focalTroughThicknessMm: mandibleArch.optimalTroughThicknessMm ?? 14,
		enableVariableTrough: true,
		pixelSpacingMm: 0.3,
		heightMm: Math.min(78, volume.physicalSizeMm.z * 0.96),
	});

	const rgba = renderPanelsCollageRgba({
		columns: 2,
		rows: 2,
		targetWidthPx: collageWidthPx,
		targetHeightPx: collageHeightPx,
		panels: [
			{
				title: `AXIAL MAXILLA Z=${zMax.toFixed(1)}MM`,
				rgba: mipToGrayRgba(maxMip.data, maxMip.width, maxMip.height),
				srcWidth: maxMip.width,
				srcHeight: maxMip.height,
				leftLabel: "R",
				rightLabel: "L",
				topLabel: "A",
				bottomLabel: "P",
				mmPerPx: maxMip.spacingMm.x,
				markerPointsNorm: maxNorm5.map((p, i) => ({ xNorm: p.xNorm, yNorm: p.yNorm, label: `U${i + 1}` })),
			},
			{
				title: `AXIAL MANDIBLE Z=${zMand.toFixed(1)}MM`,
				rgba: mipToGrayRgba(mandMip.data, mandMip.width, mandMip.height),
				srcWidth: mandMip.width,
				srcHeight: mandMip.height,
				leftLabel: "R",
				rightLabel: "L",
				topLabel: "A",
				bottomLabel: "P",
				mmPerPx: mandMip.spacingMm.x,
				markerPointsNorm: mandNorm5.map((p, i) => ({ xNorm: p.xNorm, yNorm: p.yNorm, label: `L${i + 1}` })),
			},
			{
				title: `SAGITTAL MIDLINE X=${sagittalCenter.x.toFixed(1)}MM`,
				rgba: sagSlice.data,
				srcWidth: sagSlice.metadata.widthPx,
				srcHeight: sagSlice.metadata.heightPx,
				leftLabel: "A",
				rightLabel: "P",
				mmPerPx: sagSlice.metadata.pixelSpacingX,
			},
			{
				title: "ROUGH OPG SCOUT",
				rgba: roughOpg.pixelData,
				srcWidth: roughOpg.widthPx,
				srcHeight: roughOpg.heightPx,
				leftLabel: "R",
				rightLabel: "L",
				mmPerPx: roughOpg.pixelSpacingMm ?? 0.3,
			},
		],
	});

	const collageImageBase64 = encodeRgbaToBase64Png(rgba, collageWidthPx, collageHeightPx);
	const request = cbctOneShotScoutCollageRequestSchema.parse({
		...(options.studyId ? { studyId: options.studyId } : {}),
		...(options.patientId ? { patientId: options.patientId } : {}),
		collageImageBase64,
		collageWidthPx,
		collageHeightPx,
		mmPerPxAxial: Number(maxMip.spacingMm.x.toFixed(3)),
		mmPerPxOpg: Number((roughOpg.pixelSpacingMm ?? 0.3).toFixed(3)),
		fovMm: [
			Number(volume.physicalSizeMm.x.toFixed(1)),
			Number(volume.physicalSizeMm.y.toFixed(1)),
			Number(volume.physicalSizeMm.z.toFixed(1)),
		],
		maxillaBoundsMm,
		mandibleBoundsMm,
		analyticsDraft: {
			jawTopology: mandibleArch.jawGeometryClass ?? "full_both_jaws",
			isEdentulousMaxilla: Boolean(maxillaArch.isEdentulous),
			isEdentulousMandible: Boolean(mandibleArch.isEdentulous),
			archPointsMaxilla5Norm: maxNorm5,
			archPointsMandible5Norm: mandNorm5,
			maxillaArchMm: maxMag5,
			mandibleArchMm: mandMag5,
		},
	});

	return {
		request,
		maxillaArch,
		mandibleArch,
		calibrationBoneFloorHu: Math.max(240, calibration.cancellousBoneThresholdHu),
	};
}

/**
 * Applies VLM One-Shot Scout verdict onto CBCT arches strictly through Analytics Guard:
 * snaps valid points (±3mm) onto alveolar bone and rejects air/out-of-bounds points back to 0-ML analytics.
 */
export function applyOneShotScoutVerdictWithGuard(params: {
	readonly volume: CbctVoxelVolume;
	readonly maxillaArch: DentalArchCurve;
	readonly mandibleArch: DentalArchCurve;
	readonly verdict: CbctOneShotScoutVerdictV1;
	readonly maxillaBoundsMm: ScoutPanelBoundsMm;
	readonly mandibleBoundsMm: ScoutPanelBoundsMm;
}): {
	readonly maxillaArch: DentalArchCurve;
	readonly mandibleArch: DentalArchCurve;
	readonly guardedVerdict: CbctOneShotScoutVerdictV1;
} {
	const calibration = calibrateVolumeFromCbct(params.volume);
	const boneFloorHu = Math.max(240, calibration.cancellousBoneThresholdHu);
	const metalCap = Math.min(3500, Math.max(2800, calibration.metalArtifactThresholdHu));

	const buildJawResult = (
		arch: DentalArchCurve,
		vlmPts: readonly NormalizedArchPoint5[],
		bounds: ScoutPanelBoundsMm,
		zDeltaMm: number,
	) => {
		const targetZ = (arch.planeZMm ?? bounds.zPlaneMm) + Math.max(-12, Math.min(12, zDeltaMm));
		const mip = extractAxialMIPSlab(params.volume, targetZ, 8.0, "mip", {
			suppressMetalArtifacts: true,
			calibration,
			...(arch.occlusalPlaneTilt !== undefined ? { tiltedPlane: arch.occlusalPlaneTilt } : {}),
		});
		const guardRes = applyAnalyticsGuardToMagneticPoints({
			vlmPoints: vlmPts,
			analyticsPoints:
				arch.magneticControlPoints && arch.magneticControlPoints.length === 5
					? arch.magneticControlPoints
					: collapseToMagneticControlPoints(
							arch.anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
							{ jawType: arch.jawType, isEdentulous: arch.isEdentulous },
						),
			context: {
				bounds,
				boneFloorHu,
				sampleRidgePeakNearWorldMm: (xMm, yMm, radiusMm) => {
					let bestHu = sampleMipHUContinuous(mip, xMm, yMm);
					let bestX = xMm;
					let bestY = yMm;
					for (let dy = -radiusMm; dy <= radiusMm; dy += 0.5) {
						for (let dx = -radiusMm; dx <= radiusMm; dx += 0.5) {
							if (Math.hypot(dx, dy) > radiusMm) continue;
							const cx = xMm + dx;
							const cy = yMm + dy;
							const raw = sampleMipHUContinuous(mip, cx, cy);
							const hu = Math.min(raw, metalCap);
							if (hu > bestHu) {
								bestHu = hu;
								bestX = cx;
								bestY = cy;
							}
						}
					}
					return { peakHu: bestHu, snappedXMm: bestX, snappedYMm: bestY };
				},
			},
		});

		let updatedArch = arch;
		for (const pt of guardRes.pointsMm) {
			updatedArch = updateMagneticArchControlPoint(updatedArch, pt.index, { x: pt.xMm, y: pt.yMm });
		}
		if (Math.abs(zDeltaMm) > 0.25) {
			updatedArch = buildDentalArchCurve(
				updatedArch.anchors,
				updatedArch.jawType,
				updatedArch.focalTroughThicknessMm,
				targetZ,
				0,
				undefined,
				updatedArch.splinePointsMm,
				{
					jawGeometryClass: updatedArch.jawGeometryClass,
					fovSizeTier: updatedArch.fovSizeTier,
					anatomicalSpan: updatedArch.anatomicalSpan,
					jawPresence: updatedArch.jawPresence,
					recommendedStrategy: updatedArch.recommendedStrategy,
					effWidthMm: updatedArch.effWidthMm,
					effApMm: updatedArch.effApMm,
					effHeightZMm: updatedArch.effHeightZMm,
					isSmallFov: updatedArch.isSmallFov,
					isPediatricSuspected: updatedArch.isPediatricSuspected,
					isPartialFrontOnly: updatedArch.isPartialFrontOnly,
					occlusalPlaneTilt: updatedArch.occlusalPlaneTilt,
					huCalibration: updatedArch.huCalibration,
					magneticControlPoints: guardRes.pointsMm,
					optimalTroughThicknessMm: updatedArch.optimalTroughThicknessMm,
					isEdentulous: updatedArch.isEdentulous,
					headAlignment: updatedArch.headAlignment,
					dualJawTrough: updatedArch.dualJawTrough,
				},
			);
		}
		return { updatedArch, guardRes };
	};

	const maxRes = buildJawResult(
		params.maxillaArch,
		params.verdict.archPointsMaxilla5,
		params.maxillaBoundsMm,
		params.verdict.zCorrectionMaxillaMm,
	);
	const mandRes = buildJawResult(
		params.mandibleArch,
		params.verdict.archPointsMandible5,
		params.mandibleBoundsMm,
		params.verdict.zCorrectionMandibleMm,
	);

	const guardedVerdict: CbctOneShotScoutVerdictV1 = {
		...params.verdict,
		analyticsGuardAudit: {
			acceptedMaxillaCount: maxRes.guardRes.acceptedCount,
			rejectedMaxillaCount: maxRes.guardRes.rejectedCount,
			acceptedMandibleCount: mandRes.guardRes.acceptedCount,
			rejectedMandibleCount: mandRes.guardRes.rejectedCount,
			usedAnalyticsFallback:
				maxRes.guardRes.rejectedCount > 0 || mandRes.guardRes.rejectedCount > 0,
			guardNotesRu: [...maxRes.guardRes.notesRu, ...mandRes.guardRes.notesRu].slice(0, 10),
		},
	};

	return {
		maxillaArch: maxRes.updatedArch,
		mandibleArch: mandRes.updatedArch,
		guardedVerdict,
	};
}
