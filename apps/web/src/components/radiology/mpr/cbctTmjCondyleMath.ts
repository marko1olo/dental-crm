/**
 * DENTE CRM — CBCT TMJ Condyle Isolation & Joint Space Measurement Engine
 *
 * MIT Attribution:
 * Local isotropic ROI resampling, Gaussian smoothing, MAD noise estimation,
 * 3D Euclidean distance transform, slit-aware seeded watershed bridge separation,
 * roundness screening, and cortical/subchondral defect checks adapted from
 * Oraxis CT 0.4.9 `core/condhead.pyd`.
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Владислав Фисенко, Юрий Понык)
 * License SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
 *
 * Pure zero-DOM math, memory-safe for 4 GB RAM hosts (no full-volume float buffers).
 * Strict TypeScript: fully typed, no blind casts, no non-null assertions, no silent catches.
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import {
	calibrateVolumeFromCbct,
	type CbctHuCalibrationResult,
} from "../cbctAutoArchTypes";
import { CBCT_FOV_THRESHOLDS_MM, evaluateCbctFov } from "./cbctFovAwareness";
import { jacobiEigenSymmetric3x3 } from "./cbctToothAxisSegmentation";

/** SSOT bilateral TMJ minimum FOV thresholds (mm), shared with `cbctFovAwareness.ts`. */
export const TMJ_BILATERAL_FOV_THRESHOLD_MM = {
	widthMm: CBCT_FOV_THRESHOLDS_MM.tmjMinWidthMm,
	heightMm: CBCT_FOV_THRESHOLDS_MM.tmjMinHeightMm,
} as const;

/** Reference parameters from Oraxis CT 0.4.9 `core/condhead.pyd` (MIT). */
export const ORAXIS_CONDHEAD_PARAMS = {
	/** Base isotropic resampling step (mm). Scaled upward when needed for the RAM budget. */
	baseStepMm: 0.3,
	/** Pre-segmentation Gaussian smoothing sigma (mm). */
	blurSigmaMm: 0.4,
	/** Robust MAD-to-sigma conversion constant (1 / Phi^-1(0.75)). */
	madScale: 1.4826,
	/** Wide Gaussian smoothing sigma used for MAD noise residual estimation (mm). */
	madBlurSigmaMm: 1.2,
	/** Minimum articular joint slit width used for bridge separation (mm). */
	slitMinMm: 0.9,
	/** Minimum isoperimetric roundness of an isolated condylar head. */
	roundnessMin: 0.56,
	/** Minimum condylar head thickness threshold before flagging thinning (mm). */
	thinCortexMm: 2.5,
	/** Minimum internal subchondral pore/cyst diameter threshold (mm). */
	holeThresholdMm: 0.75,
} as const;

export type TmjSide = "left" | "right";

export type TmjAnalysisErrorCode =
	| "INVALID_VOLUME"
	| "TMJ_OUT_OF_FOV"
	| "INVALID_SEED"
	| "SEED_NOT_IN_BONE"
	| "CONDYLE_SEGMENTATION_EMPTY"
	| "ABORTED";

export interface TmjAnalysisFailure {
	readonly ok: false;
	readonly code: TmjAnalysisErrorCode;
	readonly reasonRu: string;
}

export type TmjJointSpaceStatus = "normal" | "narrowed" | "widened" | "unbounded";

export interface TmjJointSpaceMeasurement {
	readonly direction: "anterior" | "superior" | "posterior";
	readonly labelRu: string;
	readonly status: TmjJointSpaceStatus;
	readonly statusLabelRu: string;
	readonly distanceMm: number | null;
	readonly condylePointMm: Point3D | null;
	readonly fossaPointMm: Point3D | null;
	readonly foundFossaWall: boolean;
	readonly warningCode?: "JOINT_SPACE_NOT_BOUNDED" | undefined;
	readonly warningRu?: string | undefined;
}

export interface TmjCondyleBoundsMm {
	readonly minX: number;
	readonly maxX: number;
	readonly minY: number;
	readonly maxY: number;
	readonly minZ: number;
	readonly maxZ: number;
}

export interface TmjCondyleQualityMetrics {
	readonly isoStepMm: number;
	readonly noiseSigmaHu: number;
	readonly roundness: number;
	readonly isCompact: boolean;
	readonly corticalCoverage: number;
	readonly subchondralVoidMm3: number;
	readonly maxThicknessMm: number;
	readonly hasThinCortex: boolean;
	readonly hasSubchondralDefect: boolean;
	readonly separatedFromFossaByWatershed: boolean;
	readonly usedMorphologicalOpening: boolean;
	readonly possibleAnkylosis?: boolean | undefined;
	readonly method: "condhead_watershed";
}

export interface TmjCondyleLocalAxes {
	readonly source: "pca_local" | "lps_fallback";
	readonly medialLateral: Point3D;
	readonly anterior: Point3D;
	readonly superior: Point3D;
	/** Eigenvalues of the 3x3 condyle voxel covariance matrix (mm^2), sorted descending. */
	readonly eigenvaluesMm2: readonly [number, number, number] | null;
	/** Estimated horizontal axial rotation (yaw) of the condylar axis relative to world +X (deg). */
	readonly axialYawDeg: number;
	/** Estimated coronal roll tilt of the superior axis relative to world +Z (deg). */
	readonly coronalRollDeg: number;
}

export interface TmjCondyleAnalysisSuccess {
	readonly ok: true;
	readonly side: TmjSide | null;
	readonly condyleCenterMm: Point3D;
	readonly condyleApexMm: Point3D;
	readonly condyleVolumeMm3: number;
	readonly condyleVoxelCount: number;
	readonly strideVoxels: number;
	readonly boundsMm: TmjCondyleBoundsMm;
	readonly meanHu: number;
	readonly maxHu: number;
	readonly boneThresholdHu: number;
	readonly anteriorDirectionVector: Point3D;
	readonly posteriorDirectionVector: Point3D;
	readonly superiorDirectionVector?: Point3D | undefined;
	readonly localAxes?: TmjCondyleLocalAxes | undefined;
	readonly anteriorSpaceAjs: TmjJointSpaceMeasurement;
	readonly superiorSpaceSjs: TmjJointSpaceMeasurement;
	readonly posteriorSpacePjs: TmjJointSpaceMeasurement;
	readonly ajsMm: number | null;
	readonly sjsMm: number | null;
	readonly pjsMm: number | null;
	readonly pjsOverAjsRatio: number | null;
	readonly clinicalSummaryRu: string;
	readonly warningRu: string | null;
	readonly quality?: TmjCondyleQualityMetrics | undefined;
}

export type TmjCondyleAnalysisResult =
	| TmjCondyleAnalysisSuccess
	| TmjAnalysisFailure;

export interface TmjCondyleAnalysisOptions {
	readonly volume: CbctVoxelVolume | null | undefined;
	readonly seedMm: Point3D;
	readonly side?: TmjSide | undefined;
	/** Physical half-width of the local condyle ROI bounding box (mm). Default: 12.0. */
	readonly roiRadiusMm?: number | undefined;
	/** Maximum voxel count inside the local isotropic ROI (4 GB RAM guard). Default: 120_000. */
	readonly maxBboxVoxels?: number | undefined;
	/** Maximum segmented condyle voxel count before stopping expansion. */
	readonly maxCondyleVoxels?: number | undefined;
	/** Maximum distance to search beyond condyle surface for glenoid fossa wall (mm). Default: 10.0. */
	readonly maxJointSpaceSearchMm?: number | undefined;
	/** LPS Y sign pointing anteriorly (default -1, standard DICOM LPS). */
	readonly anteriorDirectionY?: -1 | 1 | undefined;
	/** Optional explicit bone threshold in calibrated HU. */
	readonly boneThresholdHu?: number | undefined;
	/** Allows dedicated single-joint TMJ volumes narrower than bilateral 90x55 mm FOV. */
	readonly allowUnilateralFov?: boolean | undefined;
	/** Enables PCA local condyle head axes (yaw/roll) for AJS/SJS/PJS rays with LPS fallback. Default: true. */
	readonly useLocalCondyleAxes?: boolean | undefined;
	readonly calibration?: CbctHuCalibrationResult | undefined;
	/** Optional cooperative cancellation signal. */
	readonly signal?: AbortSignal | undefined;
}

export interface TmjBilateralAsymmetryResult {
	readonly ajsDiffMm: number | null;
	readonly sjsDiffMm: number | null;
	readonly pjsDiffMm: number | null;
	readonly ajsAbsDiffMm: number | null;
	readonly sjsAbsDiffMm: number | null;
	readonly pjsAbsDiffMm: number | null;
	readonly volumeDiffMm3: number;
	readonly volumeDiffPct: number | null;
	readonly maxSpaceAsymmetryMm: number | null;
	readonly isSymmetric: boolean | null;
	readonly summaryRu: string;
}

const DEFAULT_ROI_RADIUS_MM = 12.0;
const DEFAULT_MAX_BBOX_VOXELS = 120_000;
const TARGET_ISO_VOXELS = 52_000;
const DEFAULT_MAX_CONDYLE_VOXELS = 80_000;
const DEFAULT_MAX_SPACE_SEARCH_MM = 10.0;
/** Clinical threshold for bilateral joint-space asymmetry (mm). */
const SYMMETRY_THRESHOLD_MM = 0.5;
const INF_DIST_SQ = 1e20;
const MIN_CORTICAL_COVERAGE = 0.75;
const WATERSHED_BUCKETS = 512;
const MIN_PCA_VOXELS = 24;
/** Minimum eigenvalue ratio (~1.07x semi-axis ratio) required to trust a PCA principal direction. */
const MIN_AXIS_ANISOTROPY_RATIO = 1.15;
/** Maximum allowed tilt from world LPS axes (cos 45 deg) to prevent 90-degree axis swapping. */
const MIN_WORLD_AXIS_ALIGNMENT_COS = Math.SQRT1_2;

function normalizeVec3(v: Point3D): Point3D | null {
	const len = Math.hypot(v.x, v.y, v.z);
	if (!Number.isFinite(len) || len < 1e-6) return null;
	return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function crossVec3(a: Point3D, b: Point3D): Point3D {
	return {
		x: a.y * b.z - a.z * b.y,
		y: a.z * b.x - a.x * b.z,
		z: a.x * b.y - a.y * b.x,
	};
}

function dotVec3(a: Point3D, b: Point3D): number {
	return a.x * b.x + a.y * b.y + a.z * b.z;
}

function roundVec3(v: Point3D, digits = 4): Point3D {
	return {
		x: roundMm(v.x, digits),
		y: roundMm(v.y, digits),
		z: roundMm(v.z, digits),
	};
}

function orientVec3(v: Point3D, ref: Point3D): Point3D {
	return dotVec3(v, ref) >= 0 ? v : { x: -v.x, y: -v.y, z: -v.z };
}

function buildLpsFallbackAxes(
	effectiveAnteriorY: -1 | 1,
	eigenvaluesMm2: readonly [number, number, number] | null,
): TmjCondyleLocalAxes {
	return {
		source: "lps_fallback",
		medialLateral: { x: 1, y: 0, z: 0 },
		anterior: { x: 0, y: effectiveAnteriorY, z: 0 },
		superior: { x: 0, y: 0, z: 1 },
		eigenvaluesMm2,
		axialYawDeg: 0,
		coronalRollDeg: 0,
	};
}

/**
 * Computes a local orthonormal condylar-head frame (medial-lateral, anterior, superior)
 * using 3D PCA (`jacobiEigenSymmetric3x3`) over the segmented condyle mask.
 * Falls back safely to world LPS axes when the mask is too small, nearly isotropic,
 * or tilted beyond 45 degrees from LPS.
 */
function computeCondyleLocalAxes(
	mask: Uint8Array,
	gx: number,
	gy: number,
	gz: number,
	boxMinX: number,
	boxMinY: number,
	boxMinZ: number,
	stepX: number,
	stepY: number,
	stepZ: number,
	centerMm: Point3D,
	voxelCount: number,
	effectiveAnteriorY: -1 | 1,
): TmjCondyleLocalAxes {
	if (voxelCount < MIN_PCA_VOXELS) {
		return buildLpsFallbackAxes(effectiveAnteriorY, null);
	}

	const gSlice = gx * gy;
	let cxx = 0;
	let cxy = 0;
	let cxz = 0;
	let cyy = 0;
	let cyz = 0;
	let czz = 0;
	for (let z = 0; z < gz; z++) {
		const dz = boxMinZ + z * stepZ - centerMm.z;
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			const dy = boxMinY + y * stepY - centerMm.y;
			const rowOff = zOff + y * gx;
			for (let x = 0; x < gx; x++) {
				if (mask[rowOff + x] !== 1) continue;
				const dx = boxMinX + x * stepX - centerMm.x;
				cxx += dx * dx;
				cxy += dx * dy;
				cxz += dx * dz;
				cyy += dy * dy;
				cyz += dy * dz;
				czz += dz * dz;
			}
		}
	}

	const invN = 1 / voxelCount;
	const { eigenvalues, eigenvectors } = jacobiEigenSymmetric3x3([
		cxx * invN,
		cxy * invN,
		cxz * invN,
		cxy * invN,
		cyy * invN,
		cyz * invN,
		cxz * invN,
		cyz * invN,
		czz * invN,
	]);

	const l0 = eigenvalues[0];
	const l1 = eigenvalues[1];
	const l2 = eigenvalues[2];
	const eigRounded: readonly [number, number, number] = [
		roundMm(l0, 3),
		roundMm(l1, 3),
		roundMm(l2, 3),
	];
	if (!Number.isFinite(l0) || !Number.isFinite(l1) || !Number.isFinite(l2) || l0 <= 1e-4) {
		return buildLpsFallbackAxes(effectiveAnteriorY, null);
	}

	const sep01 = l1 > 1e-6 ? l0 / l1 : Number.POSITIVE_INFINITY;
	const sep12 = l2 > 1e-6 ? l1 / l2 : Number.POSITIVE_INFINITY;
	const sep02 = l2 > 1e-6 ? l0 / l2 : Number.POSITIVE_INFINITY;
	if (sep02 < MIN_AXIS_ANISOTROPY_RATIO) {
		return buildLpsFallbackAxes(effectiveAnteriorY, eigRounded);
	}

	const v0 = normalizeVec3(eigenvectors[0]);
	const v1 = normalizeVec3(eigenvectors[1]);
	const v2 = normalizeVec3(eigenvectors[2]);
	if (!v0 || !v1 || !v2) {
		return buildLpsFallbackAxes(effectiveAnteriorY, eigRounded);
	}
	const basisVecs: readonly [Point3D, Point3D, Point3D] = [v0, v1, v2];
	const worldX: Point3D = { x: 1, y: 0, z: 0 };
	const worldAnt: Point3D = { x: 0, y: effectiveAnteriorY, z: 0 };
	const worldZ: Point3D = { x: 0, y: 0, z: 1 };

	let ml: Point3D | null = null;
	let ap: Point3D | null = null;
	let si: Point3D | null = null;

	// Case 1: all three principal axes are well separated — match best permutation to LPS (ML/AP/SI).
	if (sep01 >= MIN_AXIS_ANISOTROPY_RATIO && sep12 >= MIN_AXIS_ANISOTROPY_RATIO) {
		const perms: readonly (readonly [number, number, number])[] = [
			[0, 1, 2],
			[0, 2, 1],
			[1, 0, 2],
			[1, 2, 0],
			[2, 0, 1],
			[2, 1, 0],
		];
		let bestScore = -1;
		let bestPerm: readonly [number, number, number] | null = null;
		for (const p of perms) {
			const eMl = basisVecs[p[0]] ?? v0;
			const eAp = basisVecs[p[1]] ?? v1;
			const eSi = basisVecs[p[2]] ?? v2;
			const aMl = Math.abs(eMl.x);
			const aAp = Math.abs(eAp.y);
			const aSi = Math.abs(eSi.z);
			if (
				aMl < MIN_WORLD_AXIS_ALIGNMENT_COS ||
				aAp < MIN_WORLD_AXIS_ALIGNMENT_COS ||
				aSi < MIN_WORLD_AXIS_ALIGNMENT_COS
			) {
				continue;
			}
			const score = aMl + aAp + aSi;
			if (score > bestScore) {
				bestScore = score;
				bestPerm = p;
			}
		}
		if (bestPerm) {
			ml = orientVec3(basisVecs[bestPerm[0]] ?? v0, worldX);
			ap = orientVec3(basisVecs[bestPerm[1]] ?? v1, worldAnt);
			si = orientVec3(basisVecs[bestPerm[2]] ?? v2, worldZ);
		}
	}

	// Case 2: single dominant axis (e.g., cylindrical condyle with yaw or flattened dome with roll).
	if (!ml || !ap || !si) {
		const domIdx: 0 | 2 | null =
			sep01 >= MIN_AXIS_ANISOTROPY_RATIO && sep12 < MIN_AXIS_ANISOTROPY_RATIO
				? 0
				: sep12 >= MIN_AXIS_ANISOTROPY_RATIO && sep01 < MIN_AXIS_ANISOTROPY_RATIO
					? 2
					: null;
		if (domIdx === null) {
			return buildLpsFallbackAxes(effectiveAnteriorY, eigRounded);
		}
		const dom = domIdx === 0 ? v0 : v2;
		const ax = Math.abs(dom.x);
		const ay = Math.abs(dom.y);
		const az = Math.abs(dom.z);
		const maxAlign = Math.max(ax, ay, az);
		if (maxAlign < MIN_WORLD_AXIS_ALIGNMENT_COS) {
			return buildLpsFallbackAxes(effectiveAnteriorY, eigRounded);
		}
		if (ax >= ay && ax >= az) {
			ml = orientVec3(dom, worldX);
			const dotZ = dotVec3(worldZ, ml);
			si = normalizeVec3({ x: -ml.x * dotZ, y: -ml.y * dotZ, z: 1 - ml.z * dotZ });
			if (si) {
				si = orientVec3(si, worldZ);
				const apNorm = normalizeVec3(crossVec3(si, ml));
				ap = apNorm ? orientVec3(apNorm, worldAnt) : null;
			}
		} else if (az >= ax && az >= ay) {
			si = orientVec3(dom, worldZ);
			const dotA = dotVec3(worldAnt, si);
			ap = normalizeVec3({
				x: -si.x * dotA,
				y: effectiveAnteriorY - si.y * dotA,
				z: -si.z * dotA,
			});
			if (ap) {
				ap = orientVec3(ap, worldAnt);
				const mlNorm = normalizeVec3(crossVec3(ap, si));
				ml = mlNorm ? orientVec3(mlNorm, worldX) : null;
			}
		} else {
			ap = orientVec3(dom, worldAnt);
			const dotZ = dotVec3(worldZ, ap);
			si = normalizeVec3({ x: -ap.x * dotZ, y: -ap.y * dotZ, z: 1 - ap.z * dotZ });
			if (si) {
				si = orientVec3(si, worldZ);
				const mlNorm = normalizeVec3(crossVec3(ap, si));
				ml = mlNorm ? orientVec3(mlNorm, worldX) : null;
			}
		}
	}

	if (!ml || !ap || !si) {
		return buildLpsFallbackAxes(effectiveAnteriorY, eigRounded);
	}
	// Guarantee right-handed orthonormal frame in DICOM LPS: det([ml, +Y_axis, si]) ≈ +1
	// (when effectiveAnteriorY = -1, +Y_axis is posterior = -ap; when +1, +Y_axis is ap).
	const posYAxis: Point3D =
		effectiveAnteriorY === -1 ? { x: -ap.x, y: -ap.y, z: -ap.z } : ap;
	const handedDet = dotVec3(crossVec3(ml, posYAxis), si);
	if (
		!Number.isFinite(handedDet) ||
		handedDet < 0.99 ||
		Math.abs(dotVec3(ml, ap)) > 0.01 ||
		Math.abs(dotVec3(ml, si)) > 0.01 ||
		Math.abs(dotVec3(ap, si)) > 0.01
	) {
		return buildLpsFallbackAxes(effectiveAnteriorY, eigRounded);
	}

	return {
		source: "pca_local",
		medialLateral: ml,
		anterior: ap,
		superior: si,
		eigenvaluesMm2: eigRounded,
		axialYawDeg: roundMm((Math.atan2(ml.y, ml.x) * 180) / Math.PI, 1),
		coronalRollDeg: roundMm((Math.atan2(si.x, si.z) * 180) / Math.PI, 1),
	};
}

function clampInt(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function clampFloat(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function roundMm(v: number, digits = 2): number {
	if (!Number.isFinite(v)) return 0;
	const scale = 10 ** digits;
	const r = Math.round(v * scale) / scale;
	return Object.is(r, -0) ? 0 : r;
}

function isFinitePoint3D(p: Point3D | null | undefined): p is Point3D {
	return (
		p !== null &&
		p !== undefined &&
		Number.isFinite(p.x) &&
		Number.isFinite(p.y) &&
		Number.isFinite(p.z)
	);
}

function isValidVolumeRef(volume: CbctVoxelVolume | null | undefined): volume is CbctVoxelVolume & { data: Int16Array } {
	if (!volume || !volume.data || volume.isDisposed) return false;
	const { width, height, depth } = volume.dimensions;
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		!Number.isInteger(depth) ||
		width < 2 ||
		height < 2 ||
		depth < 2
	) {
		return false;
	}
	const expectedLength = width * height * depth;
	if (!Number.isSafeInteger(expectedLength) || volume.data.length < expectedLength) {
		return false;
	}
	if (
		!Number.isFinite(volume.spacingMm.x) ||
		!Number.isFinite(volume.spacingMm.y) ||
		!Number.isFinite(volume.spacingMm.z) ||
		!(volume.spacingMm.x > 0) ||
		!(volume.spacingMm.y > 0) ||
		!(volume.spacingMm.z > 0)
	) {
		return false;
	}
	if (
		!Number.isFinite(volume.originMm.x) ||
		!Number.isFinite(volume.originMm.y) ||
		!Number.isFinite(volume.originMm.z)
	) {
		return false;
	}
	return true;
}

function abortedResult(): TmjAnalysisFailure {
	return {
		ok: false,
		code: "ABORTED",
		reasonRu: "Расчёт ВНЧС отменён.",
	};
}

function resolveCalibration(
	volume: CbctVoxelVolume,
	override?: CbctHuCalibrationResult,
): CbctHuCalibrationResult {
	if (override) return override;
	if (volume.isCalibrated === true || volume.minHU <= -600) {
		return {
			airPeakHu: -1000,
			softTissuePeakHu: 40,
			cancellousBoneThresholdHu: 320,
			corticalBoneThresholdHu: 650,
			enamelThresholdHu: 1650,
			metalArtifactThresholdHu: 2800,
			isShiftedRawScale: false,
			shiftOffsetHu: 0,
			confidence: 1,
		};
	}
	return calibrateVolumeFromCbct(volume);
}

/**
 * Samples calibrated HU at continuous world coordinates (mm) via trilinear interpolation.
 * Returns null if the point falls outside the physical volume bounds.
 */
function sampleWorldHuTrilinear(
	data: Int16Array,
	width: number,
	height: number,
	depth: number,
	ox: number,
	oy: number,
	oz: number,
	sx: number,
	sy: number,
	sz: number,
	shiftHu: number,
	wx: number,
	wy: number,
	wz: number,
): number | null {
	const vx = (wx - ox) / sx;
	const vy = (wy - oy) / sy;
	const vz = (wz - oz) / sz;
	if (vx < 0 || vx > width - 1 || vy < 0 || vy > height - 1 || vz < 0 || vz > depth - 1) {
		return null;
	}

	const x0 = Math.floor(vx);
	const y0 = Math.floor(vy);
	const z0 = Math.floor(vz);
	const x1 = Math.min(width - 1, x0 + 1);
	const y1 = Math.min(height - 1, y0 + 1);
	const z1 = Math.min(depth - 1, z0 + 1);

	const fx = vx - x0;
	const fy = vy - y0;
	const fz = vz - z0;
	const sliceSize = width * height;

	const v000 = (data[z0 * sliceSize + y0 * width + x0] ?? -1000) + shiftHu;
	const v100 = (data[z0 * sliceSize + y0 * width + x1] ?? -1000) + shiftHu;
	const v010 = (data[z0 * sliceSize + y1 * width + x0] ?? -1000) + shiftHu;
	const v110 = (data[z0 * sliceSize + y1 * width + x1] ?? -1000) + shiftHu;

	const v001 = (data[z1 * sliceSize + y0 * width + x0] ?? -1000) + shiftHu;
	const v101 = (data[z1 * sliceSize + y0 * width + x1] ?? -1000) + shiftHu;
	const v011 = (data[z1 * sliceSize + y1 * width + x0] ?? -1000) + shiftHu;
	const v111 = (data[z1 * sliceSize + y1 * width + x1] ?? -1000) + shiftHu;

	const c00 = v000 + fx * (v100 - v000);
	const c10 = v010 + fx * (v110 - v010);
	const c01 = v001 + fx * (v101 - v001);
	const c11 = v011 + fx * (v111 - v011);

	const c0 = c00 + fy * (c10 - c00);
	const c1 = c01 + fy * (c11 - c01);
	return c0 + fz * (c1 - c0);
}

function buildGaussianKernel1D(sigmaVoxels: number): Float32Array {
	const radius = clampInt(Math.ceil(sigmaVoxels * 2.5), 1, 4);
	const kernel = new Float32Array(radius * 2 + 1);
	const denom = 2 * sigmaVoxels * sigmaVoxels;
	let sum = 0;
	for (let k = -radius; k <= radius; k++) {
		const w = Math.exp(-(k * k) / denom);
		kernel[k + radius] = w;
		sum += w;
	}
	if (sum > 0) {
		for (let i = 0; i < kernel.length; i++) {
			kernel[i] = (kernel[i] ?? 0) / sum;
		}
	}
	return kernel;
}

/** Separable 3D Gaussian blur with clamped borders (zero-DOM, reusable scratch buffer). */
function gaussianBlur3D(
	src: Float32Array,
	dst: Float32Array,
	tmp: Float32Array,
	gx: number,
	gy: number,
	gz: number,
	sigmaVoxels: number,
): void {
	if (!(sigmaVoxels >= 0.25)) {
		dst.set(src);
		return;
	}
	const kernel = buildGaussianKernel1D(sigmaVoxels);
	const radius = (kernel.length - 1) >> 1;
	const gSlice = gx * gy;

	// Pass X: src -> dst
	for (let z = 0; z < gz; z++) {
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			const rowOff = zOff + y * gx;
			for (let x = 0; x < gx; x++) {
				let acc = 0;
				for (let k = -radius; k <= radius; k++) {
					const cx = clampInt(x + k, 0, gx - 1);
					acc += (src[rowOff + cx] ?? 0) * (kernel[k + radius] ?? 0);
				}
				dst[rowOff + x] = acc;
			}
		}
	}

	// Pass Y: dst -> tmp
	for (let z = 0; z < gz; z++) {
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			for (let x = 0; x < gx; x++) {
				let acc = 0;
				for (let k = -radius; k <= radius; k++) {
					const cy = clampInt(y + k, 0, gy - 1);
					acc += (dst[zOff + cy * gx + x] ?? 0) * (kernel[k + radius] ?? 0);
				}
				tmp[zOff + y * gx + x] = acc;
			}
		}
	}

	// Pass Z: tmp -> dst
	for (let z = 0; z < gz; z++) {
		for (let y = 0; y < gy; y++) {
			const rowOff = y * gx;
			for (let x = 0; x < gx; x++) {
				let acc = 0;
				for (let k = -radius; k <= radius; k++) {
					const cz = clampInt(z + k, 0, gz - 1);
					acc += (tmp[cz * gSlice + rowOff + x] ?? 0) * (kernel[k + radius] ?? 0);
				}
				dst[z * gSlice + rowOff + x] = acc;
			}
		}
	}
}

/**
 * Robust MAD noise sigma on a deterministic interior sample.
 * Uses the unbiased 6-neighbor Laplacian residual (`sqrt(6/7) * 1.4826 * median(|x - avg6|)`)
 * instead of allocating a second full-ROI blur buffer (faster and lighter for 4 GB RAM hosts).
 */
function estimateMadNoiseHu(
	isoHu: Float32Array,
	gx: number,
	gy: number,
	gz: number,
): number {
	const total = isoHu.length;
	if (total === 0 || gx < 3 || gy < 3 || gz < 3) return 0;
	const gSlice = gx * gy;
	const maxSamples = 1536;
	const step = Math.max(1, Math.floor(total / maxSamples));
	const residuals = new Float32Array(maxSamples + 1);
	let written = 0;

	for (let i = 0; i < total && written < maxSamples; i += step) {
		const z = (i / gSlice) | 0;
		if (z <= 0 || z >= gz - 1) continue;
		const rem = i - z * gSlice;
		const y = (rem / gx) | 0;
		if (y <= 0 || y >= gy - 1) continue;
		const x = rem - y * gx;
		if (x <= 0 || x >= gx - 1) continue;

		const c = isoHu[i] ?? 0;
		const avg6 =
			((isoHu[i - 1] ?? 0) +
				(isoHu[i + 1] ?? 0) +
				(isoHu[i - gx] ?? 0) +
				(isoHu[i + gx] ?? 0) +
				(isoHu[i - gSlice] ?? 0) +
				(isoHu[i + gSlice] ?? 0)) /
			6;
		const diff = Math.abs(c - avg6);
		residuals[written++] = Number.isFinite(diff) ? diff : 0;
	}

	if (written === 0) return 0;
	const view = residuals.subarray(0, written);
	view.sort();
	const mid = written >> 1;
	const median =
		(written & 1) === 1
			? (view[mid] ?? 0)
			: ((view[mid - 1] ?? 0) + (view[mid] ?? 0)) * 0.5;
	// sqrt(6 / 7) corrects variance inflation of (x_0 - mean(6 neighbors)) under Gaussian noise.
	return roundMm(ORAXIS_CONDHEAD_PARAMS.madScale * Math.sqrt(6 / 7) * median, 1);
}

/**
 * Fills strictly enclosed interior cavities (e.g. subchondral cysts / marrow voids)
 * by flood-filling background voxels reachable from the 6 outer ROI faces.
 * Open articular joint spaces connect to the ROI boundary and are never bridged.
 */
function fillEnclosedHoles3D(
	rawBone: Uint8Array,
	gx: number,
	gy: number,
	gz: number,
): Uint8Array {
	const total = gx * gy * gz;
	const gSlice = gx * gy;
	const outside = new Uint8Array(total);
	const queue = new Int32Array(total);
	let qHead = 0;
	let qTail = 0;

	const seedOutside = (idx: number): void => {
		if (outside[idx] === 1 || rawBone[idx] === 1) return;
		outside[idx] = 1;
		queue[qTail++] = idx;
	};

	for (let y = 0; y < gy; y++) {
		for (let x = 0; x < gx; x++) {
			seedOutside(y * gx + x);
			seedOutside((gz - 1) * gSlice + y * gx + x);
		}
	}
	for (let z = 1; z < gz - 1; z++) {
		const zOff = z * gSlice;
		for (let x = 0; x < gx; x++) {
			seedOutside(zOff + x);
			seedOutside(zOff + (gy - 1) * gx + x);
		}
		for (let y = 1; y < gy - 1; y++) {
			seedOutside(zOff + y * gx);
			seedOutside(zOff + y * gx + (gx - 1));
		}
	}

	while (qHead < qTail) {
		const cur = queue[qHead++] ?? 0;
		const z = Math.floor(cur / gSlice);
		const rem = cur - z * gSlice;
		const y = Math.floor(rem / gx);
		const x = rem - y * gx;

		if (x > 0) seedOutside(cur - 1);
		if (x + 1 < gx) seedOutside(cur + 1);
		if (y > 0) seedOutside(cur - gx);
		if (y + 1 < gy) seedOutside(cur + gx);
		if (z > 0) seedOutside(cur - gSlice);
		if (z + 1 < gz) seedOutside(cur + gSlice);
	}

	const filled = new Uint8Array(total);
	for (let i = 0; i < total; i++) {
		filled[i] = outside[i] === 1 ? 0 : 1;
	}
	return filled;
}

/** 1D exact squared Euclidean distance transform (Felzenszwalb-Huttenlocher). */
function edt1d(
	f: Float32Array,
	n: number,
	d: Float32Array,
	v: Int32Array,
	z: Float32Array,
): void {
	let k = 0;
	v[0] = 0;
	z[0] = -INF_DIST_SQ;
	z[1] = INF_DIST_SQ;

	for (let q = 1; q < n; q++) {
		const fq = f[q] ?? INF_DIST_SQ;
		let s = 0;
		for (;;) {
			const vk = v[k] ?? 0;
			const fvk = f[vk] ?? INF_DIST_SQ;
			const denom = 2 * (q - vk);
			s = denom > 0 ? ((fq + q * q) - (fvk + vk * vk)) / denom : INF_DIST_SQ;
			if (s <= (z[k] ?? -INF_DIST_SQ) && k > 0) {
				k--;
			} else {
				break;
			}
		}
		k++;
		v[k] = q;
		z[k] = s;
		z[k + 1] = INF_DIST_SQ;
	}

	k = 0;
	for (let q = 0; q < n; q++) {
		while ((z[k + 1] ?? INF_DIST_SQ) < q) {
			k++;
		}
		const vk = v[k] ?? 0;
		const diff = q - vk;
		d[q] = diff * diff + (f[vk] ?? INF_DIST_SQ);
	}
}

/** Exact separable 3D Euclidean distance transform (in mm) inside `mask === 1`. */
function computeExactEdt3DMm(
	mask: Uint8Array,
	gx: number,
	gy: number,
	gz: number,
	stepX: number,
	stepY: number,
	stepZ: number,
): Float32Array {
	const total = gx * gy * gz;
	const gSlice = gx * gy;
	const distSq = new Float32Array(total);
	const sxSq = stepX * stepX;
	const sySq = stepY * stepY;
	const szSq = stepZ * stepZ;

	// Seed distances with boundary awareness (ROI outer faces treated as distance 1 step).
	for (let z = 0; z < gz; z++) {
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			const rowOff = zOff + y * gx;
			for (let x = 0; x < gx; x++) {
				const idx = rowOff + x;
				distSq[idx] = mask[idx] === 1 ? INF_DIST_SQ : 0;
			}
		}
	}

	const maxDim = Math.max(gx, gy, gz);
	const f = new Float32Array(maxDim + 2);
	const d = new Float32Array(maxDim + 2);
	const v = new Int32Array(maxDim + 2);
	const zBuf = new Float32Array(maxDim + 3);

	// 1D pass along X (pad ends with 0 so ROI border counts as background)
	for (let z = 0; z < gz; z++) {
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			const rowOff = zOff + y * gx;
			f[0] = 0;
			for (let x = 0; x < gx; x++) {
				f[x + 1] = (distSq[rowOff + x] ?? INF_DIST_SQ) / sxSq;
			}
			f[gx + 1] = 0;
			edt1d(f, gx + 2, d, v, zBuf);
			for (let x = 0; x < gx; x++) {
				distSq[rowOff + x] = (d[x + 1] ?? INF_DIST_SQ) * sxSq;
			}
		}
	}

	// 1D pass along Y
	for (let z = 0; z < gz; z++) {
		const zOff = z * gSlice;
		for (let x = 0; x < gx; x++) {
			f[0] = 0;
			for (let y = 0; y < gy; y++) {
				f[y + 1] = (distSq[zOff + y * gx + x] ?? INF_DIST_SQ) / sySq;
			}
			f[gy + 1] = 0;
			edt1d(f, gy + 2, d, v, zBuf);
			for (let y = 0; y < gy; y++) {
				distSq[zOff + y * gx + x] = (d[y + 1] ?? INF_DIST_SQ) * sySq;
			}
		}
	}

	// 1D pass along Z
	for (let y = 0; y < gy; y++) {
		const yOff = y * gx;
		for (let x = 0; x < gx; x++) {
			f[0] = 0;
			for (let z = 0; z < gz; z++) {
				f[z + 1] = (distSq[z * gSlice + yOff + x] ?? INF_DIST_SQ) / szSq;
			}
			f[gz + 1] = 0;
			edt1d(f, gz + 2, d, v, zBuf);
			for (let z = 0; z < gz; z++) {
				const sq = Math.max(0, (d[z + 1] ?? 0) * szSq);
				distSq[z * gSlice + yOff + x] = Math.sqrt(sq);
			}
		}
	}

	return distSq;
}

/** Finds nearest bone voxel within `maxRadiusMm` of the rounded seed voxel. */
function snapSeedToBoneVoxel(
	filledBone: Uint8Array,
	gx: number,
	gy: number,
	gz: number,
	sGx: number,
	sGy: number,
	sGz: number,
	stepIsoMm: number,
	maxRadiusMm = 2.0,
): number | null {
	const gSlice = gx * gy;
	const exactIdx = sGz * gSlice + sGy * gx + sGx;
	if (filledBone[exactIdx] === 1) return exactIdx;

	const rad = Math.max(1, Math.ceil(maxRadiusMm / stepIsoMm));
	let bestIdx: number | null = null;
	let bestDistSq = Number.POSITIVE_INFINITY;

	for (let dz = -rad; dz <= rad; dz++) {
		const z = sGz + dz;
		if (z < 0 || z >= gz) continue;
		for (let dy = -rad; dy <= rad; dy++) {
			const y = sGy + dy;
			if (y < 0 || y >= gy) continue;
			for (let dx = -rad; dx <= rad; dx++) {
				const x = sGx + dx;
				if (x < 0 || x >= gx) continue;
				const idx = z * gSlice + y * gx + x;
				if (filledBone[idx] !== 1) continue;
				const dSq = dx * dx + dy * dy + dz * dz;
				if (dSq < bestDistSq) {
					bestDistSq = dSq;
					bestIdx = idx;
				}
			}
		}
	}
	return bestIdx;
}

/** Climbs strictly uphill in `edtMm` (6-connected) from `startIdx` to the local condyle core peak. */
function climbToEdtPeak(
	edtMm: Float32Array,
	filledBone: Uint8Array,
	gx: number,
	gy: number,
	gz: number,
	startIdx: number,
): number {
	const gSlice = gx * gy;
	let cur = startIdx;
	let curVal = edtMm[cur] ?? 0;
	const maxSteps = gx + gy + gz;

	for (let step = 0; step < maxSteps; step++) {
		const z = Math.floor(cur / gSlice);
		const rem = cur - z * gSlice;
		const y = Math.floor(rem / gx);
		const x = rem - y * gx;

		let bestIdx = cur;
		let bestVal = curVal;

		const check = (nIdx: number): void => {
			if (filledBone[nIdx] !== 1) return;
			const v = edtMm[nIdx] ?? 0;
			if (v > bestVal + 1e-6) {
				bestVal = v;
				bestIdx = nIdx;
			}
		};

		if (x > 0) check(cur - 1);
		if (x + 1 < gx) check(cur + 1);
		if (y > 0) check(cur - gx);
		if (y + 1 < gy) check(cur + gx);
		if (z > 0) check(cur - gSlice);
		if (z + 1 < gz) check(cur + gSlice);

		if (bestIdx === cur) break;
		cur = bestIdx;
		curVal = bestVal;
	}
	return cur;
}

/** Computes Crofton-corrected isoperimetric sphericity `roundness` in [0..1] for a 3D binary mask. */
function computeMaskRoundness(
	mask: Uint8Array,
	gx: number,
	gy: number,
	gz: number,
	stepX: number,
	stepY: number,
	stepZ: number,
): { voxelCount: number; roundness: number } {
	const gSlice = gx * gy;
	let voxelCount = 0;
	let exposedArea = 0;
	const areaYZ = stepY * stepZ;
	const areaXZ = stepX * stepZ;
	const areaXY = stepX * stepY;

	for (let z = 0; z < gz; z++) {
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			const rowOff = zOff + y * gx;
			for (let x = 0; x < gx; x++) {
				const idx = rowOff + x;
				if (mask[idx] !== 1) continue;
				voxelCount++;
				if (x === 0 || mask[idx - 1] !== 1) exposedArea += areaYZ;
				if (x + 1 === gx || mask[idx + 1] !== 1) exposedArea += areaYZ;
				if (y === 0 || mask[idx - gx] !== 1) exposedArea += areaXZ;
				if (y + 1 === gy || mask[idx + gx] !== 1) exposedArea += areaXZ;
				if (z === 0 || mask[idx - gSlice] !== 1) exposedArea += areaXY;
				if (z + 1 === gz || mask[idx + gSlice] !== 1) exposedArea += areaXY;
			}
		}
	}

	if (voxelCount === 0 || exposedArea <= 0) {
		return { voxelCount: 0, roundness: 0 };
	}

	// For a sphere on a cubic lattice, raw 6-neighbor face area ~= 1.5 * 4*pi*R^2.
	const correctedArea = exposedArea * (2 / 3);
	const volumeMm3 = voxelCount * stepX * stepY * stepZ;
	const psi = (Math.cbrt(Math.PI) * Math.pow(6 * volumeMm3, 2 / 3)) / correctedArea;
	return {
		voxelCount,
		roundness: roundMm(clampFloat(psi, 0, 1), 3),
	};
}

/**
 * Layer 2 bridge-escape defense: extracts the eroded condyle core (`edtMm >= erodeMm`)
 * containing `seedPeakIdx`, then reconstructs outward monotonically downhill in `edtMm`
 * within a strict geodesic distance cap so it never climbs back up into a glenoid fossa slab.
 */
function runConstrainedEdtOpening(
	filledBone: Uint8Array,
	edtMm: Float32Array,
	gx: number,
	gy: number,
	gz: number,
	seedPeakIdx: number,
	erodeMm: number,
	stepIsoMm: number,
	maxCondyleVoxels: number,
): Uint8Array | null {
	if ((edtMm[seedPeakIdx] ?? 0) < erodeMm) return null;
	const total = gx * gy * gz;
	const gSlice = gx * gy;
	const mask = new Uint8Array(total);
	const queue = new Int32Array(Math.min(total, Math.max(64, maxCondyleVoxels)));
	const dist = new Float32Array(total);
	dist.fill(Number.POSITIVE_INFINITY);

	let qHead = 0;
	let qTail = 0;
	let count = 0;

	// Stage 1: connected core component where edtMm >= erodeMm
	mask[seedPeakIdx] = 1;
	dist[seedPeakIdx] = 0;
	queue[qTail++] = seedPeakIdx;
	count++;

	const tryCore = (nIdx: number): void => {
		if (mask[nIdx] === 1 || filledBone[nIdx] !== 1) return;
		if ((edtMm[nIdx] ?? 0) < erodeMm) return;
		if (count >= maxCondyleVoxels || qTail >= queue.length) return;
		mask[nIdx] = 1;
		dist[nIdx] = 0;
		queue[qTail++] = nIdx;
		count++;
	};

	while (qHead < qTail) {
		const cur = queue[qHead++] ?? 0;
		const z = Math.floor(cur / gSlice);
		const rem = cur - z * gSlice;
		const y = Math.floor(rem / gx);
		const x = rem - y * gx;

		if (x > 0) tryCore(cur - 1);
		if (x + 1 < gx) tryCore(cur + 1);
		if (y > 0) tryCore(cur - gx);
		if (y + 1 < gy) tryCore(cur + gx);
		if (z > 0) tryCore(cur - gSlice);
		if (z + 1 < gz) tryCore(cur + gSlice);
	}

	if (count < 4) return null;

	// Stage 2: monotone-downhill bounded reconstruction from the core boundary
	const maxDilateMm = erodeMm + stepIsoMm * 0.45;
	const edtRiseEpsMm = stepIsoMm * 0.22;
	qHead = 0;
	while (qHead < qTail) {
		const cur = queue[qHead++] ?? 0;
		const curDist = dist[cur] ?? Number.POSITIVE_INFINITY;
		if (curDist >= maxDilateMm) continue;
		const curEdt = edtMm[cur] ?? 0;
		const z = Math.floor(cur / gSlice);
		const rem = cur - z * gSlice;
		const y = Math.floor(rem / gx);
		const x = rem - y * gx;

		const tryDilate = (nIdx: number): void => {
			if (mask[nIdx] === 1 || filledBone[nIdx] !== 1) return;
			const nextDist = curDist + stepIsoMm;
			if (nextDist > maxDilateMm + 1e-6) return;
			const nextEdt = edtMm[nIdx] ?? 0;
			// Never climb back up in thickness across a bridge saddle into the fossa roof
			if (nextEdt > curEdt + edtRiseEpsMm) return;
			if (count >= maxCondyleVoxels || qTail >= queue.length) return;
			mask[nIdx] = 1;
			dist[nIdx] = nextDist;
			queue[qTail++] = nIdx;
			count++;
		};

		if (x > 0) tryDilate(cur - 1);
		if (x + 1 < gx) tryDilate(cur + 1);
		if (y > 0) tryDilate(cur - gx);
		if (y + 1 < gy) tryDilate(cur + gx);
		if (z > 0) tryDilate(cur - gSlice);
		if (z + 1 < gz) tryDilate(cur + gSlice);
	}

	return mask;
}

interface WatershedSegmentationOutput {
	readonly mask: Uint8Array;
	readonly voxelCount: number;
	readonly roundness: number;
	readonly separatedByWatershed: boolean;
	readonly usedOpening: boolean;
	readonly truncatedByCap: boolean;
}

/**
 * Persistence-based 3D descending-EDT watershed with union-find basin merging.
 * Splits condyle from temporal fossa across narrow bridges (`SLIT = 0.9 mm`) and
 * falls back to constrained EDT opening if a flat slab still collapses roundness (`ROUND = 0.56`).
 */
function segmentCondyleWatershed(
	filledBone: Uint8Array,
	edtMm: Float32Array,
	gx: number,
	gy: number,
	gz: number,
	seedPeakIdx: number,
	stepX: number,
	stepY: number,
	stepZ: number,
	maxCondyleVoxels: number,
	signal?: AbortSignal | undefined,
): WatershedSegmentationOutput | null {
	const total = gx * gy * gz;
	const gSlice = gx * gy;
	const stepIsoMm = (stepX + stepY + stepZ) / 3;

	let maxEdt = 0;
	let boneCount = 0;
	for (let i = 0; i < total; i++) {
		if (filledBone[i] !== 1) continue;
		boneCount++;
		const d = edtMm[i] ?? 0;
		if (d > maxEdt) maxEdt = d;
	}

	// Bucket-sort all bone voxels descending by EDT (O(N), zero heap allocations).
	const bucketHead = new Int32Array(WATERSHED_BUCKETS);
	bucketHead.fill(-1);
	const nextInBucket = new Int32Array(total);
	nextInBucket.fill(-1);
	const invMaxEdt = maxEdt > 1e-6 ? (WATERSHED_BUCKETS - 1) / maxEdt : 0;

	for (let i = 0; i < total; i++) {
		if (filledBone[i] !== 1) continue;
		const b = clampInt(Math.floor((edtMm[i] ?? 0) * invMaxEdt), 0, WATERSHED_BUCKETS - 1);
		nextInBucket[i] = bucketHead[b] ?? -1;
		bucketHead[b] = i;
	}

	// Union-find basin table (index 0 unused).
	const label = new Int32Array(total);
	const maxLabels = Math.min(Math.max(64, boneCount + 1), 65_536);
	const parent = new Int32Array(maxLabels);
	const peakEdt = new Float32Array(maxLabels);
	const basinSize = new Int32Array(maxLabels);
	let nextLabel = 1;

	const findRoot = (x: number): number => {
		let r = x;
		while (r !== (parent[r] ?? r)) {
			r = parent[r] ?? r;
		}
		let c = x;
		while (c !== r) {
			const p = parent[c] ?? r;
			parent[c] = r;
			c = p;
		}
		return r;
	};

	const minProminenceMm = Math.max(0.2, stepIsoMm * 0.35);
	const maxSaddleBridgeMm = Math.max(ORAXIS_CONDHEAD_PARAMS.slitMinMm * 1.45, stepIsoMm * 2.1);

	const shouldMergeBasins = (rootA: number, rootB: number, saddleEdt: number): boolean => {
		const pA = peakEdt[rootA] ?? 0;
		const pB = peakEdt[rootB] ?? 0;
		const minPeak = pA < pB ? pA : pB;
		const prominence = minPeak - saddleEdt;
		const ratio = minPeak > 1e-6 ? saddleEdt / minPeak : 1;
		if (saddleEdt <= maxSaddleBridgeMm && prominence >= minProminenceMm && ratio <= 0.82) {
			return false;
		}
		return true;
	};

	let separatedByWatershed = false;
	const pending = new Int32Array(Math.max(16, Math.min(boneCount, 4096)));

	const neighborRoots: number[] = [];
	const neighborEdts: number[] = [];

	const collectNeighbors = (idx: number): void => {
		neighborRoots.length = 0;
		neighborEdts.length = 0;
		const z = Math.floor(idx / gSlice);
		const rem = idx - z * gSlice;
		const y = Math.floor(rem / gx);
		const x = rem - y * gx;

		const inspect = (nIdx: number): void => {
			const nl = label[nIdx] ?? 0;
			if (nl === 0) return;
			const r = findRoot(nl);
			neighborRoots.push(r);
			neighborEdts.push(edtMm[nIdx] ?? 0);
		};

		if (x > 0) inspect(idx - 1);
		if (x + 1 < gx) inspect(idx + 1);
		if (y > 0) inspect(idx - gx);
		if (y + 1 < gy) inspect(idx + gx);
		if (z > 0) inspect(idx - gSlice);
		if (z + 1 < gz) inspect(idx + gSlice);
	};

	const assignVoxel = (idx: number): boolean => {
		collectNeighbors(idx);
		const saddleEdt = edtMm[idx] ?? 0;
		if (neighborRoots.length === 0) {
			if (nextLabel >= maxLabels) return false;
			const id = nextLabel++;
			parent[id] = id;
			peakEdt[id] = saddleEdt;
			basinSize[id] = 1;
			label[idx] = id;
			return true;
		}

		// Find dominant neighboring basin (highest peak EDT, tie-break largest size).
		let domRoot = neighborRoots[0] ?? 0;
		let domPeak = peakEdt[domRoot] ?? 0;
		let domSize = basinSize[domRoot] ?? 0;
		let bestNeighborEdt = neighborEdts[0] ?? 0;

		for (let i = 1; i < neighborRoots.length; i++) {
			const r = neighborRoots[i] ?? 0;
			const p = peakEdt[r] ?? 0;
			const sz = basinSize[r] ?? 0;
			const ne = neighborEdts[i] ?? 0;
			if (p > domPeak + 1e-6 || (Math.abs(p - domPeak) <= 1e-6 && sz > domSize)) {
				domRoot = r;
				domPeak = p;
				domSize = sz;
			}
			if (ne > bestNeighborEdt) {
				bestNeighborEdt = ne;
			}
		}

		// Merge noise bumps inside the same structure; block across narrow fossa bridges.
		for (let i = 0; i < neighborRoots.length; i++) {
			const r = findRoot(neighborRoots[i] ?? 0);
			const curDom = findRoot(domRoot);
			if (r === curDom) continue;
			if (shouldMergeBasins(curDom, r, saddleEdt)) {
				parent[r] = curDom;
				basinSize[curDom] = (basinSize[curDom] ?? 0) + (basinSize[r] ?? 0);
			} else {
				separatedByWatershed = true;
			}
		}

		const finalRoot = findRoot(domRoot);
		label[idx] = finalRoot;
		basinSize[finalRoot] = (basinSize[finalRoot] ?? 0) + 1;
		return true;
	};

	// Sweep buckets from highest EDT down to lowest; resolve intra-bucket plateaus via wavefront.
	for (let b = WATERSHED_BUCKETS - 1; b >= 0; b--) {
		if ((b & 31) === 0 && signal?.aborted) return null;
		let node = bucketHead[b] ?? -1;
		if (node === -1) continue;

		// Process nodes that already touch a labeled neighbor first (handles flat slabs cleanly).
		let deferred: number[] | null = null;
		let pendingCount = 0;

		while (node !== -1) {
			const next = nextInBucket[node] ?? -1;
			collectNeighbors(node);
			if (neighborRoots.length > 0) {
				assignVoxel(node);
			} else if (pendingCount < pending.length) {
				pending[pendingCount++] = node;
			} else {
				if (!deferred) deferred = [];
				deferred.push(node);
			}
			node = next;
		}

		// Propagate wavefront inside this bucket before spawning new local peaks.
		let progressed = true;
		while (progressed && pendingCount > 0) {
			progressed = false;
			let write = 0;
			for (let i = 0; i < pendingCount; i++) {
				const idx = pending[i] ?? -1;
				if (idx < 0) continue;
				collectNeighbors(idx);
				if (neighborRoots.length > 0) {
					assignVoxel(idx);
					progressed = true;
				} else {
					pending[write++] = idx;
				}
			}
			pendingCount = write;
		}

		for (let i = 0; i < pendingCount; i++) {
			const idx = pending[i] ?? -1;
			if (idx >= 0 && (label[idx] ?? 0) === 0) {
				assignVoxel(idx);
			}
		}
		if (deferred) {
			for (let i = 0; i < deferred.length; i++) {
				const idx = deferred[i] ?? -1;
				if (idx >= 0 && (label[idx] ?? 0) === 0) {
					assignVoxel(idx);
				}
			}
		}
	}

	const rawSeedLabel = label[seedPeakIdx] ?? 0;
	const seedRoot = rawSeedLabel > 0 ? findRoot(rawSeedLabel) : 0;

	let mask: Uint8Array = new Uint8Array(total);
	let voxelCount = 0;
	let truncatedByCap = false;

	if (seedRoot > 0) {
		for (let i = 0; i < total; i++) {
			const l = label[i] ?? 0;
			if (l === 0) continue;
			if (findRoot(l) === seedRoot) {
				if (voxelCount >= maxCondyleVoxels) {
					truncatedByCap = true;
					break;
				}
				mask[i] = 1;
				voxelCount++;
			}
		}
	}

	let stats = computeMaskRoundness(mask, gx, gy, gz, stepX, stepY, stepZ);
	let usedOpening = false;
	const condylePeakEdt = edtMm[seedPeakIdx] ?? 0;

	// Layer 2: if a uniform-thickness bridge leaked into a flat fossa slab, sever via constrained opening.
	if (stats.roundness < ORAXIS_CONDHEAD_PARAMS.roundnessMin && condylePeakEdt >= ORAXIS_CONDHEAD_PARAMS.slitMinMm) {
		const candidateRadii = [
			ORAXIS_CONDHEAD_PARAMS.slitMinMm,
			Math.min(1.25, condylePeakEdt * 0.52),
		];
		for (const erodeMm of candidateRadii) {
			if (erodeMm >= condylePeakEdt * 0.65) continue;
			const opened = runConstrainedEdtOpening(
				filledBone,
				edtMm,
				gx,
				gy,
				gz,
				seedPeakIdx,
				erodeMm,
				stepIsoMm,
				maxCondyleVoxels,
			);
			if (!opened) continue;
			const openedStats = computeMaskRoundness(opened, gx, gy, gz, stepX, stepY, stepZ);
			if (
				openedStats.voxelCount >= 12 &&
				openedStats.voxelCount >= stats.voxelCount * 0.2 &&
				(openedStats.roundness >= ORAXIS_CONDHEAD_PARAMS.roundnessMin ||
					openedStats.roundness >= stats.roundness + 0.08)
			) {
				mask = opened;
				stats = openedStats;
				usedOpening = true;
				truncatedByCap = false;
				break;
			}
		}
	}

	return {
		mask,
		voxelCount: stats.voxelCount,
		roundness: stats.roundness,
		separatedByWatershed,
		usedOpening,
		truncatedByCap,
	};
}

/**
 * Evaluates articular cortical coverage and enclosed subchondral defect volume.
 * Ignores the inferior 15% of the condyle Z-span where the head transitions into the neck.
 */
function evaluateCorticalAndSubchondralIntegrity(
	mask: Uint8Array,
	rawBone: Uint8Array,
	filledBone: Uint8Array,
	isoHu: Float32Array,
	gx: number,
	gy: number,
	gz: number,
	stepX: number,
	stepY: number,
	stepZ: number,
	corticalThresholdHu: number,
	minZIdx: number,
	maxZIdx: number,
	maxThicknessMm: number,
): {
	corticalCoverage: number;
	subchondralVoidMm3: number;
	hasThinCortex: boolean;
	hasSubchondralDefect: boolean;
} {
	const gSlice = gx * gy;
	const zCutoff = minZIdx + Math.floor((maxZIdx - minZIdx) * 0.15);
	let surfaceCount = 0;
	let denseCorticalCount = 0;
	let internalVoidCount = 0;

	for (let z = 0; z < gz; z++) {
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			const rowOff = zOff + y * gx;
			for (let x = 0; x < gx; x++) {
				const idx = rowOff + x;
				if (mask[idx] !== 1) continue;

				if (rawBone[idx] === 0 && filledBone[idx] === 1) {
					internalVoidCount++;
				}

				if (z < zCutoff) continue;

				const outXm = x === 0 || mask[idx - 1] !== 1;
				const outXp = x + 1 === gx || mask[idx + 1] !== 1;
				const outYm = y === 0 || mask[idx - gx] !== 1;
				const outYp = y + 1 === gy || mask[idx + gx] !== 1;
				const outZm = z === 0 || mask[idx - gSlice] !== 1;
				const outZp = z + 1 === gz || mask[idx + gSlice] !== 1;

				if (!(outXm || outXp || outYm || outYp || outZm || outZp)) continue;

				surfaceCount++;
				// Check both the boundary voxel and 1 step inward to avoid partial-volume false alarms.
				let maxLocalHu = isoHu[idx] ?? -1000;
				if (outXm && x + 1 < gx && mask[idx + 1] === 1) {
					const h = isoHu[idx + 1] ?? -1000;
					if (h > maxLocalHu) maxLocalHu = h;
				}
				if (outXp && x > 0 && mask[idx - 1] === 1) {
					const h = isoHu[idx - 1] ?? -1000;
					if (h > maxLocalHu) maxLocalHu = h;
				}
				if (outYm && y + 1 < gy && mask[idx + gx] === 1) {
					const h = isoHu[idx + gx] ?? -1000;
					if (h > maxLocalHu) maxLocalHu = h;
				}
				if (outYp && y > 0 && mask[idx - gx] === 1) {
					const h = isoHu[idx - gx] ?? -1000;
					if (h > maxLocalHu) maxLocalHu = h;
				}
				if (outZm && z + 1 < gz && mask[idx + gSlice] === 1) {
					const h = isoHu[idx + gSlice] ?? -1000;
					if (h > maxLocalHu) maxLocalHu = h;
				}
				if (outZp && z > 0 && mask[idx - gSlice] === 1) {
					const h = isoHu[idx - gSlice] ?? -1000;
					if (h > maxLocalHu) maxLocalHu = h;
				}

				if (maxLocalHu >= corticalThresholdHu) {
					denseCorticalCount++;
				}
			}
		}
	}

	const corticalCoverage =
		surfaceCount > 0 ? roundMm(denseCorticalCount / surfaceCount, 3) : 0;
	const subchondralVoidMm3 = roundMm(internalVoidCount * stepX * stepY * stepZ, 2);
	const hasSubchondralDefect = subchondralVoidMm3 >= ORAXIS_CONDHEAD_PARAMS.holeThresholdMm;
	const hasThinCortex =
		corticalCoverage < MIN_CORTICAL_COVERAGE ||
		maxThicknessMm < ORAXIS_CONDHEAD_PARAMS.thinCortexMm;

	return {
		corticalCoverage,
		subchondralVoidMm3,
		hasThinCortex,
		hasSubchondralDefect,
	};
}

function jointSpaceLabelRu(direction: "anterior" | "superior" | "posterior"): string {
	if (direction === "anterior") return "Передняя щель";
	if (direction === "superior") return "Верхняя щель";
	return "Задняя щель";
}

function classifyJointSpace(
	direction: "anterior" | "superior" | "posterior",
	distanceMm: number | null,
): { status: TmjJointSpaceStatus; statusLabelRu: string } {
	if (distanceMm === null) {
		return { status: "unbounded", statusLabelRu: "не определена" };
	}
	// Practical reference bands (mm): anterior 1.3-2.5, superior 2.0-3.5, posterior 1.6-3.0
	const low = direction === "anterior" ? 1.3 : direction === "superior" ? 2.0 : 1.6;
	const high = direction === "anterior" ? 2.5 : direction === "superior" ? 3.5 : 3.0;
	if (distanceMm < low) {
		return { status: "narrowed", statusLabelRu: "сужение" };
	}
	if (distanceMm > high) {
		return { status: "widened", statusLabelRu: "расширение" };
	}
	return { status: "normal", statusLabelRu: "норма" };
}

/**
 * Traces a single ray outward from condyleCenterMm along unit vector (dx, dy, dz)
 * to locate the condyle cortical exit and opposing glenoid fossa wall with linear interpolation.
 * Guards against isolated metal spikes and unbounded rays (e.g. external auditory canal).
 */
function measureJointSpaceRay(
	direction: "anterior" | "superior" | "posterior",
	originMm: Point3D,
	dx: number,
	dy: number,
	dz: number,
	sampleHu: (wx: number, wy: number, wz: number) => number | null,
	boneThresholdHu: number,
	metalSkipHu: number,
	stepMm: number,
	maxCondyleWalkMm: number,
	maxSearchMm: number,
): TmjJointSpaceMeasurement {
	const labelRu = jointSpaceLabelRu(direction);
	let prevT = 0;
	let prevHu = sampleHu(originMm.x, originMm.y, originMm.z);
	if (prevHu === null) {
		return {
			direction,
			labelRu,
			status: "unbounded",
			statusLabelRu: "не определена",
			distanceMm: null,
			condylePointMm: null,
			fossaPointMm: null,
			foundFossaWall: false,
			warningCode: "JOINT_SPACE_NOT_BOUNDED",
			warningRu: "Точка отсчёта выходит за пределы поля КТ",
		};
	}

	// Phase 1: Walk from condyle interior out to the condyle cortical surface
	let condyleExitT: number | null = null;
	let t = stepMm;
	let leftVolume = false;
	while (t <= maxCondyleWalkMm) {
		const hu = sampleHu(originMm.x + dx * t, originMm.y + dy * t, originMm.z + dz * t);
		if (hu === null) {
			leftVolume = true;
			break;
		}
		if (prevHu >= boneThresholdHu && hu < boneThresholdHu) {
			const denom = prevHu - hu;
			const frac = denom > 1e-6 ? (prevHu - boneThresholdHu) / denom : 0.5;
			condyleExitT = prevT + Math.max(0, Math.min(1, frac)) * (t - prevT);
			prevT = t;
			prevHu = hu;
			break;
		}
		prevT = t;
		prevHu = hu;
		t += stepMm;
	}

	if (condyleExitT === null) {
		return {
			direction,
			labelRu,
			status: "unbounded",
			statusLabelRu: "не определена",
			distanceMm: null,
			condylePointMm: null,
			fossaPointMm: null,
			foundFossaWall: false,
			warningCode: "JOINT_SPACE_NOT_BOUNDED",
			warningRu: leftVolume
				? "Граница головки выходит за пределы поля КТ"
				: "Не удалось определить наружную границу головки мыщелка",
		};
	}

	const condylePointMm: Point3D = {
		x: roundMm(originMm.x + dx * condyleExitT),
		y: roundMm(originMm.y + dy * condyleExitT),
		z: roundMm(originMm.z + dz * condyleExitT),
	};

	// Phase 2: Walk across the dark articular joint space to the opposing fossa bone wall.
	// Require a non-metal bone reading sustained for >= 2 steps so isolated metal streaks
	// never masquerade as a glenoid fossa wall.
	const searchLimitT = condyleExitT + maxSearchMm;
	let fossaEntryT: number | null = null;
	let fossaLeftVolume = false;
	let consecutiveBoneSteps = 0;
	let candidateEntryT: number | null = null;
	let candidatePrevT = prevT;
	let candidatePrevHu = prevHu;

	t = prevT + stepMm;
	while (t <= searchLimitT) {
		const rawHu = sampleHu(originMm.x + dx * t, originMm.y + dy * t, originMm.z + dz * t);
		if (rawHu === null) {
			fossaLeftVolume = true;
			break;
		}
		const isValidBone = rawHu >= boneThresholdHu && rawHu < metalSkipHu;
		if (isValidBone) {
			if (consecutiveBoneSteps === 0) {
				candidatePrevT = prevT;
				candidatePrevHu = Math.min(prevHu, boneThresholdHu - 1);
				const denom = rawHu - candidatePrevHu;
				const frac = denom > 1e-6 ? (boneThresholdHu - candidatePrevHu) / denom : 0.5;
				candidateEntryT = candidatePrevT + Math.max(0, Math.min(1, frac)) * (t - candidatePrevT);
			}
			consecutiveBoneSteps++;
			if (consecutiveBoneSteps >= 2 && candidateEntryT !== null) {
				fossaEntryT = candidateEntryT;
				break;
			}
		} else {
			consecutiveBoneSteps = 0;
			candidateEntryT = null;
		}
		prevT = t;
		prevHu = rawHu >= metalSkipHu ? -1000 : rawHu;
		t += stepMm;
	}

	if (fossaEntryT === null) {
		return {
			direction,
			labelRu,
			status: "unbounded",
			statusLabelRu: "не определена",
			distanceMm: null,
			condylePointMm,
			fossaPointMm: null,
			foundFossaWall: false,
			warningCode: "JOINT_SPACE_NOT_BOUNDED",
			warningRu: fossaLeftVolume
				? "Суставная ямка выходит за пределы поля КТ"
				: "Стенка суставной ямки не обнаружена в пределах области поиска",
		};
	}

	const fossaPointMm: Point3D = {
		x: roundMm(originMm.x + dx * fossaEntryT),
		y: roundMm(originMm.y + dy * fossaEntryT),
		z: roundMm(originMm.z + dz * fossaEntryT),
	};
	const distanceMm = roundMm(Math.max(0, fossaEntryT - condyleExitT), 2);
	const { status, statusLabelRu } = classifyJointSpace(direction, distanceMm);

	return {
		direction,
		labelRu,
		status,
		statusLabelRu,
		distanceMm,
		condylePointMm,
		fossaPointMm,
		foundFossaWall: true,
	};
}

/**
 * Isolates a mandibular condylar head inside a memory-bounded local isotropic ROI box
 * using Gaussian smoothing, 3D EDT, and slit-aware seeded watershed (`condhead.pyd` MIT),
 * then measures anterior (AJS), superior (SJS), and posterior (PJS) joint spaces in mm.
 */
export function analyzeTmjCondyle(
	options: TmjCondyleAnalysisOptions,
): TmjCondyleAnalysisResult {
	const {
		volume,
		seedMm,
		side = null,
		roiRadiusMm = DEFAULT_ROI_RADIUS_MM,
		maxBboxVoxels = DEFAULT_MAX_BBOX_VOXELS,
		maxCondyleVoxels = DEFAULT_MAX_CONDYLE_VOXELS,
		maxJointSpaceSearchMm = DEFAULT_MAX_SPACE_SEARCH_MM,
		allowUnilateralFov = false,
		signal,
	} = options;

	if (signal?.aborted) return abortedResult();

	if (!isValidVolumeRef(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			reasonRu: "Объём КТ недоступен для анализа ВНЧС",
		};
	}

	if (!allowUnilateralFov) {
		const fovReport = evaluateCbctFov(volume);
		if (!fovReport.modules.tmj.available) {
			return {
				ok: false,
				code: "TMJ_OUT_OF_FOV",
				reasonRu: "Область височно-нижнечелюстного сустава не попала в поле КТ",
			};
		}
	}

	if (!isFinitePoint3D(seedMm)) {
		return {
			ok: false,
			code: "INVALID_SEED",
			reasonRu: "Некорректные координаты точки головки сустава",
		};
	}

	const { width, height, depth } = volume.dimensions;
	const sx = volume.spacingMm.x;
	const sy = volume.spacingMm.y;
	const sz = volume.spacingMm.z;
	const ox = volume.originMm.x;
	const oy = volume.originMm.y;
	const oz = volume.originMm.z;

	const minVolX = ox;
	const maxVolX = ox + (width - 1) * sx;
	const minVolY = oy;
	const maxVolY = oy + (height - 1) * sy;
	const minVolZ = oz;
	const maxVolZ = oz + (depth - 1) * sz;

	if (
		seedMm.x < minVolX - sx * 0.5 ||
		seedMm.x > maxVolX + sx * 0.5 ||
		seedMm.y < minVolY - sy * 0.5 ||
		seedMm.y > maxVolY + sy * 0.5 ||
		seedMm.z < minVolZ - sz * 0.5 ||
		seedMm.z > maxVolZ + sz * 0.5
	) {
		return {
			ok: false,
			code: "TMJ_OUT_OF_FOV",
			reasonRu: "Область височно-нижнечелюстного сустава не попала в поле КТ",
		};
	}

	const cal = resolveCalibration(volume, options.calibration);
	const shiftHu = Number.isFinite(cal.shiftOffsetHu) ? cal.shiftOffsetHu : 0;
	const boneThresholdHu =
		options.boneThresholdHu !== undefined && Number.isFinite(options.boneThresholdHu)
			? options.boneThresholdHu
			: Math.max(240, cal.cancellousBoneThresholdHu);

	const data = volume.data;
	const sliceSize = width * height;
	const seedVx = clampInt(Math.round((seedMm.x - ox) / sx), 0, width - 1);
	const seedVy = clampInt(Math.round((seedMm.y - oy) / sy), 0, height - 1);
	const seedVz = clampInt(Math.round((seedMm.z - oz) / sz), 0, depth - 1);
	const seedHu = (data[seedVz * sliceSize + seedVy * width + seedVx] ?? -1000) + shiftHu;
	if (!Number.isFinite(seedHu) || seedHu < boneThresholdHu) {
		return {
			ok: false,
			code: "SEED_NOT_IN_BONE",
			reasonRu: "Указанная точка не попадает в костную ткань головки сустава",
		};
	}

	if (signal?.aborted) return abortedResult();

	const radius = Number.isFinite(roiRadiusMm)
		? clampFloat(roiRadiusMm, 6.0, 20.0)
		: DEFAULT_ROI_RADIUS_MM;
	const boxMinX = Math.max(minVolX, seedMm.x - radius);
	const boxMaxX = Math.min(maxVolX, seedMm.x + radius);
	const boxMinY = Math.max(minVolY, seedMm.y - radius);
	const boxMaxY = Math.min(maxVolY, seedMm.y + radius);
	const boxMinZ = Math.max(minVolZ, seedMm.z - radius);
	const boxMaxZ = Math.min(maxVolZ, seedMm.z + radius);

	const spanWorldX = boxMaxX - boxMinX;
	const spanWorldY = boxMaxY - boxMinY;
	const spanWorldZ = boxMaxZ - boxMinZ;
	if (!(spanWorldX > 0 && spanWorldY > 0 && spanWorldZ > 0)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			reasonRu: "Объём КТ недоступен для анализа ВНЧС",
		};
	}

	// Choose isotropic step starting from Oraxis baseStepMm=0.3 mm, scaled to stay fast in <=4 GB RAM.
	const bboxBudget = Number.isFinite(maxBboxVoxels)
		? clampInt(Math.round(maxBboxVoxels), 1000, DEFAULT_MAX_BBOX_VOXELS)
		: DEFAULT_MAX_BBOX_VOXELS;
	const targetVoxels = Math.min(bboxBudget, TARGET_ISO_VOXELS);
	const boxVolumeMm3 = spanWorldX * spanWorldY * spanWorldZ;
	let isoStepMm = Math.max(
		ORAXIS_CONDHEAD_PARAMS.baseStepMm,
		Math.cbrt(boxVolumeMm3 / targetVoxels),
	);

	let gx = Math.max(2, Math.floor(spanWorldX / isoStepMm) + 1);
	let gy = Math.max(2, Math.floor(spanWorldY / isoStepMm) + 1);
	let gz = Math.max(2, Math.floor(spanWorldZ / isoStepMm) + 1);
	while (gx * gy * gz > bboxBudget) {
		isoStepMm *= 1.08;
		gx = Math.max(2, Math.floor(spanWorldX / isoStepMm) + 1);
		gy = Math.max(2, Math.floor(spanWorldY / isoStepMm) + 1);
		gz = Math.max(2, Math.floor(spanWorldZ / isoStepMm) + 1);
	}

	const stepX = gx > 1 ? spanWorldX / (gx - 1) : isoStepMm;
	const stepY = gy > 1 ? spanWorldY / (gy - 1) : isoStepMm;
	const stepZ = gz > 1 ? spanWorldZ / (gz - 1) : isoStepMm;
	const avgStepMm = (stepX + stepY + stepZ) / 3;
	const strideVoxels = Math.max(1, Math.round(avgStepMm / Math.min(sx, sy, sz)));

	const totalGrid = gx * gy * gz;
	const gSlice = gx * gy;
	const isoHu = new Float32Array(totalGrid);

	const sampleHu = (wx: number, wy: number, wz: number): number | null =>
		sampleWorldHuTrilinear(
			data,
			width,
			height,
			depth,
			ox,
			oy,
			oz,
			sx,
			sy,
			sz,
			shiftHu,
			wx,
			wy,
			wz,
		);

	// 1. Trilinear resample into local isotropic ROI.
	const maxIdxX = width - 1;
	const maxIdxY = height - 1;
	const maxIdxZ = depth - 1;
	for (let z = 0; z < gz; z++) {
		if ((z & 7) === 0 && signal?.aborted) return abortedResult();
		const wz = boxMinZ + z * stepZ;
		const vz = (wz - oz) / sz;
		const zOff = z * gSlice;
		if (vz < 0 || vz > maxIdxZ) {
			isoHu.fill(-1000, zOff, zOff + gSlice);
			continue;
		}
		const z0 = Math.floor(vz);
		const z1 = z0 < maxIdxZ ? z0 + 1 : maxIdxZ;
		const fz = vz - z0;
		const z0Off = z0 * sliceSize;
		const z1Off = z1 * sliceSize;

		for (let y = 0; y < gy; y++) {
			const wy = boxMinY + y * stepY;
			const vy = (wy - oy) / sy;
			const rowOff = zOff + y * gx;
			if (vy < 0 || vy > maxIdxY) {
				isoHu.fill(-1000, rowOff, rowOff + gx);
				continue;
			}
			const y0 = Math.floor(vy);
			const y1 = y0 < maxIdxY ? y0 + 1 : maxIdxY;
			const fy = vy - y0;
			const y0Off = y0 * width;
			const y1Off = y1 * width;

			for (let x = 0; x < gx; x++) {
				const wx = boxMinX + x * stepX;
				const vx = (wx - ox) / sx;
				if (vx < 0 || vx > maxIdxX) {
					isoHu[rowOff + x] = -1000;
					continue;
				}
				const x0 = Math.floor(vx);
				const x1 = x0 < maxIdxX ? x0 + 1 : maxIdxX;
				const fx = vx - x0;

				const v000 = (data[z0Off + y0Off + x0] ?? -1000) + shiftHu;
				const v100 = (data[z0Off + y0Off + x1] ?? -1000) + shiftHu;
				const v010 = (data[z0Off + y1Off + x0] ?? -1000) + shiftHu;
				const v110 = (data[z0Off + y1Off + x1] ?? -1000) + shiftHu;
				const v001 = (data[z1Off + y0Off + x0] ?? -1000) + shiftHu;
				const v101 = (data[z1Off + y0Off + x1] ?? -1000) + shiftHu;
				const v011 = (data[z1Off + y1Off + x0] ?? -1000) + shiftHu;
				const v111 = (data[z1Off + y1Off + x1] ?? -1000) + shiftHu;

				const c00 = v000 + fx * (v100 - v000);
				const c10 = v010 + fx * (v110 - v010);
				const c01 = v001 + fx * (v101 - v001);
				const c11 = v011 + fx * (v111 - v011);
				const c0 = c00 + fy * (c10 - c00);
				const c1 = c01 + fy * (c11 - c01);
				const hu = c0 + fz * (c1 - c0);
				isoHu[rowOff + x] = Number.isFinite(hu) ? hu : -1000;
			}
		}
	}

	if (signal?.aborted) return abortedResult();

	// 2. Separable Gaussian blur (`BLUR = 0.4 mm`) and robust MAD noise estimate (`1.4826`).
	const blurHu = new Float32Array(totalGrid);
	const scratch = new Float32Array(totalGrid);
	gaussianBlur3D(
		isoHu,
		blurHu,
		scratch,
		gx,
		gy,
		gz,
		ORAXIS_CONDHEAD_PARAMS.blurSigmaMm / avgStepMm,
	);
	const noiseSigmaHu = estimateMadNoiseHu(isoHu, gx, gy, gz);

	if (signal?.aborted) return abortedResult();

	// 3. Bone mask with narrow articular slit protection (SLIT = 0.9 mm) & enclosed-hole filling (HOLE = 0.75 mm).
	// Prevents Gaussian blur (BLUR = 0.4 mm) from fusing a thin soft-tissue joint slit (~0.9 mm) shut.
	const rawBone = new Uint8Array(totalGrid);
	const slitGuardDropHu = Math.max(80, noiseSigmaHu * 1.5);
	const slitLowThresholdHu = boneThresholdHu - slitGuardDropHu;
	const slitHalfSpanVoxels = Math.max(1, Math.min(3, Math.ceil((ORAXIS_CONDHEAD_PARAMS.slitMinMm * 0.9) / avgStepMm)));
	for (let z = 0; z < gz; z++) {
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			const rowOff = zOff + y * gx;
			for (let x = 0; x < gx; x++) {
				const i = rowOff + x;
				const blurred = blurHu[i] ?? -1000;
				if (blurred < boneThresholdHu) continue;
				const unblurred = isoHu[i] ?? -1000;
				if (unblurred < slitLowThresholdHu) {
					let isNarrowSlitTrough = false;
					for (let d = 1; d <= slitHalfSpanVoxels && !isNarrowSlitTrough; d++) {
						if (
							z >= d &&
							z + d < gz &&
							(isoHu[i - d * gSlice] ?? -1000) >= boneThresholdHu &&
							(isoHu[i + d * gSlice] ?? -1000) >= boneThresholdHu
						) {
							isNarrowSlitTrough = true;
						} else if (
							y >= d &&
							y + d < gy &&
							(isoHu[i - d * gx] ?? -1000) >= boneThresholdHu &&
							(isoHu[i + d * gx] ?? -1000) >= boneThresholdHu
						) {
							isNarrowSlitTrough = true;
						} else if (
							x >= d &&
							x + d < gx &&
							(isoHu[i - d] ?? -1000) >= boneThresholdHu &&
							(isoHu[i + d] ?? -1000) >= boneThresholdHu
						) {
							isNarrowSlitTrough = true;
						}
					}
					if (isNarrowSlitTrough) continue;
				}
				rawBone[i] = 1;
			}
		}
	}
	const filledBone = fillEnclosedHoles3D(rawBone, gx, gy, gz);

	const sGx = clampInt(Math.round((seedMm.x - boxMinX) / stepX), 0, gx - 1);
	const sGy = clampInt(Math.round((seedMm.y - boxMinY) / stepY), 0, gy - 1);
	const sGz = clampInt(Math.round((seedMm.z - boxMinZ) / stepZ), 0, gz - 1);
	const snappedSeedIdx = snapSeedToBoneVoxel(filledBone, gx, gy, gz, sGx, sGy, sGz, avgStepMm);
	if (snappedSeedIdx === null) {
		return {
			ok: false,
			code: "CONDYLE_SEGMENTATION_EMPTY",
			reasonRu: "Не удалось выделить головку мыщелка вокруг указанной точки",
		};
	}

	// 4. Exact 3D Euclidean distance transform inside filled bone mask.
	const edtMm = computeExactEdt3DMm(filledBone, gx, gy, gz, stepX, stepY, stepZ);
	const seedPeakIdx = climbToEdtPeak(edtMm, filledBone, gx, gy, gz, snappedSeedIdx);
	const maxThicknessMm = roundMm((edtMm[seedPeakIdx] ?? 0) * 2, 2);

	if (signal?.aborted) return abortedResult();

	// 5. Slit-aware seeded watershed (`SLIT = 0.9 mm`, `ROUND = 0.56`) preventing leak into fossa.
	const cap = Number.isFinite(maxCondyleVoxels)
		? Math.max(64, Math.min(totalGrid, Math.round(maxCondyleVoxels)))
		: Math.max(64, Math.min(totalGrid, DEFAULT_MAX_CONDYLE_VOXELS));
	const seg = segmentCondyleWatershed(
		filledBone,
		edtMm,
		gx,
		gy,
		gz,
		seedPeakIdx,
		stepX,
		stepY,
		stepZ,
		cap,
		signal,
	);
	if (!seg) return abortedResult();

	if (seg.voxelCount < 4) {
		return {
			ok: false,
			code: "CONDYLE_SEGMENTATION_EMPTY",
			reasonRu: "Не удалось выделить головку мыщелка вокруг указанной точки",
		};
	}

	// 6. Compute condyle centroid, superior apex, volume, bounds, and HU statistics.
	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;
	let sumHu = 0;
	let maxHu = Number.NEGATIVE_INFINITY;
	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	let minZ = Number.POSITIVE_INFINITY;
	let maxZ = Number.NEGATIVE_INFINITY;
	let minZIdx = gz - 1;
	let maxZIdx = 0;
	let apexSumX = 0;
	let apexSumY = 0;
	let apexCount = 0;

	for (let z = 0; z < gz; z++) {
		const wz = boxMinZ + z * stepZ;
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			const wy = boxMinY + y * stepY;
			const rowOff = zOff + y * gx;
			for (let x = 0; x < gx; x++) {
				const idx = rowOff + x;
				if (seg.mask[idx] !== 1) continue;
				const wx = boxMinX + x * stepX;
				const hu = isoHu[idx] ?? -1000;

				sumX += wx;
				sumY += wy;
				sumZ += wz;
				sumHu += hu;
				if (hu > maxHu) maxHu = hu;
				if (wx < minX) minX = wx;
				if (wx > maxX) maxX = wx;
				if (wy < minY) minY = wy;
				if (wy > maxY) maxY = wy;
				if (wz < minZ) minZ = wz;
				if (z < minZIdx) minZIdx = z;
				if (z > maxZIdx) maxZIdx = z;
				if (wz > maxZ) {
					maxZ = wz;
					apexSumX = wx;
					apexSumY = wy;
					apexCount = 1;
				} else if (Math.abs(wz - maxZ) < 1e-4) {
					apexSumX += wx;
					apexSumY += wy;
					apexCount++;
				}
			}
		}
	}

	if (!Number.isFinite(minX)) {
		return {
			ok: false,
			code: "CONDYLE_SEGMENTATION_EMPTY",
			reasonRu: "Не удалось выделить головку мыщелка вокруг указанной точки",
		};
	}

	const condyleCenterMm: Point3D = {
		x: roundMm(sumX / seg.voxelCount),
		y: roundMm(sumY / seg.voxelCount),
		z: roundMm(sumZ / seg.voxelCount),
	};
	const condyleApexMm: Point3D = {
		x: roundMm(apexCount > 0 ? apexSumX / apexCount : condyleCenterMm.x),
		y: roundMm(apexCount > 0 ? apexSumY / apexCount : condyleCenterMm.y),
		z: roundMm(maxZ),
	};
	const condyleVolumeMm3 = roundMm(seg.voxelCount * stepX * stepY * stepZ, 1);

	// 7. Cortical thickness / subchondral defect screening (`THIN = 2.5 mm`, `HOLE = 0.75 mm`).
	const corticalThresholdHu = Math.max(
		boneThresholdHu + 120,
		Math.min(cal.corticalBoneThresholdHu, 650),
	);
	const integrity = evaluateCorticalAndSubchondralIntegrity(
		seg.mask,
		rawBone,
		filledBone,
		isoHu,
		gx,
		gy,
		gz,
		stepX,
		stepY,
		stepZ,
		corticalThresholdHu,
		minZIdx,
		maxZIdx,
		maxThicknessMm,
	);

	if (signal?.aborted) return abortedResult();

	// 8. Sub-voxel trilinear AJS/SJS/PJS ray measurements on original high-resolution volume.
	const rayStepMm = Math.max(0.08, Math.min(0.25, Math.min(sx, sy, sz) * 0.5));
	const maxWalk = radius + 4.0;
	const searchMm = Number.isFinite(maxJointSpaceSearchMm)
		? clampFloat(maxJointSpaceSearchMm, 2.0, 20.0)
		: DEFAULT_MAX_SPACE_SEARCH_MM;
	const effectiveAnteriorY: -1 | 1 =
		options.anteriorDirectionY !== undefined
			? options.anteriorDirectionY
			: volume.isFlippedY === true
				? 1
				: -1;
	const metalSkipHu = Math.max(3200, cal.metalArtifactThresholdHu + 200);
	const useLocalAxes = options.useLocalCondyleAxes !== false;
	const localAxesRaw = useLocalAxes
		? computeCondyleLocalAxes(
				seg.mask,
				gx,
				gy,
				gz,
				boxMinX,
				boxMinY,
				boxMinZ,
				stepX,
				stepY,
				stepZ,
				condyleCenterMm,
				seg.voxelCount,
				effectiveAnteriorY,
			)
		: buildLpsFallbackAxes(effectiveAnteriorY, null);

	const antDir = localAxesRaw.anterior;
	const supDir = localAxesRaw.superior;
	const postDir: Point3D = { x: -antDir.x, y: -antDir.y, z: -antDir.z };
	const anteriorDirectionVector = roundVec3(antDir, 4);
	const posteriorDirectionVector = roundVec3(postDir, 4);
	const superiorDirectionVector = roundVec3(supDir, 4);
	const localAxes: TmjCondyleLocalAxes = {
		...localAxesRaw,
		medialLateral: roundVec3(localAxesRaw.medialLateral, 4),
		anterior: anteriorDirectionVector,
		superior: superiorDirectionVector,
	};

	const anteriorSpaceAjs = measureJointSpaceRay(
		"anterior",
		condyleCenterMm,
		antDir.x,
		antDir.y,
		antDir.z,
		sampleHu,
		boneThresholdHu,
		metalSkipHu,
		rayStepMm,
		maxWalk,
		searchMm,
	);
	const superiorSpaceSjs = measureJointSpaceRay(
		"superior",
		condyleCenterMm,
		supDir.x,
		supDir.y,
		supDir.z,
		sampleHu,
		boneThresholdHu,
		metalSkipHu,
		rayStepMm,
		maxWalk,
		searchMm,
	);
	const posteriorSpacePjs = measureJointSpaceRay(
		"posterior",
		condyleCenterMm,
		postDir.x,
		postDir.y,
		postDir.z,
		sampleHu,
		boneThresholdHu,
		metalSkipHu,
		rayStepMm,
		maxWalk,
		searchMm,
	);

	const ajsMm = anteriorSpaceAjs.distanceMm;
	const sjsMm = superiorSpaceSjs.distanceMm;
	const pjsMm = posteriorSpacePjs.distanceMm;
	const pjsOverAjsRatio =
		ajsMm !== null && pjsMm !== null && ajsMm > 0.1
			? roundMm(pjsMm / ajsMm, 2)
			: null;

	const warnings: string[] = [];
	const isCompact = seg.roundness >= ORAXIS_CONDHEAD_PARAMS.roundnessMin;
	const possibleAnkylosis =
		(!superiorSpaceSjs.foundFossaWall && superiorSpaceSjs.condylePointMm === null) ||
		(seg.truncatedByCap && superiorSpaceSjs.distanceMm === null) ||
		(!isCompact && !seg.separatedByWatershed && !seg.usedOpening && superiorSpaceSjs.distanceMm === null);
	if (seg.truncatedByCap) {
		warnings.push("Достигнут лимит сегментации — уточните радиус области головки");
	}
	if (possibleAnkylosis) {
		warnings.push("Возможна выраженная деформация или костное сращение головки с суставной ямкой — проверьте границу на косых срезах");
	}
	if (ajsMm === null || sjsMm === null || pjsMm === null) {
		warnings.push("Не все стенки суставной ямки видны в поле КТ");
	}
	if (integrity.hasThinCortex) {
		warnings.push("Признаки истончения или неполного контура кортикальной пластинки — рекомендуется проверить на срезах");
	}
	if (integrity.hasSubchondralDefect) {
		warnings.push("Участок пониженной плотности в субхондральной зоне головки мыщелка — рекомендуется проверить на срезах");
	}
	if (!isCompact) {
		warnings.push("Вытянутый контур головки мыщелка — рекомендуется проверить границу с суставной ямкой на срезах");
	}

	const formatPart = (m: TmjJointSpaceMeasurement): string =>
		m.distanceMm !== null
			? `${m.labelRu}: ${m.distanceMm.toFixed(2)} мм (${m.statusLabelRu})`
			: `${m.labelRu}: не определена`;
	const clinicalSummaryRu = [
		formatPart(anteriorSpaceAjs),
		formatPart(superiorSpaceSjs),
		formatPart(posteriorSpacePjs),
	].join(" · ");

	return {
		ok: true,
		side,
		condyleCenterMm,
		condyleApexMm,
		condyleVolumeMm3,
		condyleVoxelCount: seg.voxelCount,
		strideVoxels,
		boundsMm: {
			minX: roundMm(minX),
			maxX: roundMm(maxX),
			minY: roundMm(minY),
			maxY: roundMm(maxY),
			minZ: roundMm(minZ),
			maxZ: roundMm(maxZ),
		},
		meanHu: roundMm(sumHu / seg.voxelCount, 1),
		maxHu: roundMm(Number.isFinite(maxHu) ? maxHu : 0, 1),
		boneThresholdHu: roundMm(boneThresholdHu, 1),
		anteriorDirectionVector,
		posteriorDirectionVector,
		superiorDirectionVector,
		localAxes,
		anteriorSpaceAjs,
		superiorSpaceSjs,
		posteriorSpacePjs,
		ajsMm,
		sjsMm,
		pjsMm,
		pjsOverAjsRatio,
		clinicalSummaryRu,
		warningRu: warnings.length > 0 ? warnings.join(". ") : null,
		quality: {
			isoStepMm: roundMm(avgStepMm, 3),
			noiseSigmaHu,
			roundness: seg.roundness,
			isCompact,
			corticalCoverage: integrity.corticalCoverage,
			subchondralVoidMm3: integrity.subchondralVoidMm3,
			maxThicknessMm,
			hasThinCortex: integrity.hasThinCortex,
			hasSubchondralDefect: integrity.hasSubchondralDefect,
			separatedFromFossaByWatershed: seg.separatedByWatershed,
			usedMorphologicalOpening: seg.usedOpening,
			possibleAnkylosis,
			method: "condhead_watershed",
		},
	};
}

function diffOrNull(right: number | null, left: number | null): number | null {
	if (right === null || left === null) return null;
	return roundMm(right - left, 2);
}

function absOrNull(val: number | null): number | null {
	return val === null ? null : roundMm(Math.abs(val), 2);
}

/**
 * Compares left and right TMJ condyle analyses and reports signed/absolute
 * joint-space and volume asymmetry with a calm Russian summary.
 */
export function computeTmjBilateralAsymmetry(
	left: TmjCondyleAnalysisSuccess,
	right: TmjCondyleAnalysisSuccess,
): TmjBilateralAsymmetryResult {
	const ajsDiffMm = diffOrNull(right.ajsMm, left.ajsMm);
	const sjsDiffMm = diffOrNull(right.sjsMm, left.sjsMm);
	const pjsDiffMm = diffOrNull(right.pjsMm, left.pjsMm);
	const ajsAbsDiffMm = absOrNull(ajsDiffMm);
	const sjsAbsDiffMm = absOrNull(sjsDiffMm);
	const pjsAbsDiffMm = absOrNull(pjsDiffMm);

	const absVals = [ajsAbsDiffMm, sjsAbsDiffMm, pjsAbsDiffMm].filter(
		(v): v is number => v !== null,
	);
	const maxSpaceAsymmetryMm = absVals.length > 0 ? Math.max(...absVals) : null;
	const isSymmetric =
		maxSpaceAsymmetryMm !== null ? maxSpaceAsymmetryMm <= SYMMETRY_THRESHOLD_MM : null;

	const volumeDiffMm3 = roundMm(right.condyleVolumeMm3 - left.condyleVolumeMm3, 1);
	const maxVol = Math.max(right.condyleVolumeMm3, left.condyleVolumeMm3);
	const volumeDiffPct =
		maxVol > 0 ? roundMm((Math.abs(volumeDiffMm3) / maxVol) * 100, 1) : null;

	let summaryRu: string;
	if (maxSpaceAsymmetryMm === null) {
		summaryRu = "Недостаточно данных для сравнения суставных щелей справа и слева.";
	} else if (isSymmetric) {
		summaryRu = `Суставные щели симметричны (максимальная разница ${maxSpaceAsymmetryMm.toFixed(2)} мм).`;
	} else {
		summaryRu = `Выявлена асимметрия суставных щелей (до ${maxSpaceAsymmetryMm.toFixed(2)} мм).`;
	}

	return {
		ajsDiffMm,
		sjsDiffMm,
		pjsDiffMm,
		ajsAbsDiffMm,
		sjsAbsDiffMm,
		pjsAbsDiffMm,
		volumeDiffMm3,
		volumeDiffPct,
		maxSpaceAsymmetryMm,
		isSymmetric,
		summaryRu,
	};
}

export {
	TMJ_OBLIQUE_DEFAULTS,
	autoDetectTmjCondyles,
	buildObliqueSliceFrame,
	computeObliqueCondyleCutLines,
	computeYawFromAxialGuidePointer,
	extractObliqueCondyleSlice,
	extractTmjAxialGuideSlice,
	mapObliquePointerToWorldMm,
	projectWorldMmToObliqueUv,
	resolveTmjObliqueBasis,
	type TmjAutoDetectErrorCode,
	type TmjAutoDetectFailure,
	type TmjAutoDetectOptions,
	type TmjAutoDetectResult,
	type TmjAutoDetectSuccess,
	type TmjAxialGuideSliceParams,
	type TmjAxialGuideSliceResult,
	type TmjCutLinesGeometry,
	type TmjDetectedCondyleSide,
	type TmjObliqueBasis,
	type TmjObliqueCutLine2D,
	type TmjObliqueSide,
	type TmjObliqueSliceFrame,
	type TmjObliqueSliceMode,
	type TmjObliqueSliceParams,
	type TmjObliqueSliceResult,
	type TmjObliqueViewMode,
} from "./cbctTmjObliqueMath";
