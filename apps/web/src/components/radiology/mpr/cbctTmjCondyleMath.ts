/**
 * DENTE CRM — CBCT TMJ Condyle Isolation & Joint Space Measurement Engine
 * (Oraxis condhead.pyd parity: bounded-bbox 3D condyle segmentation, volume, apex,
 *  anisotropic trilinear AJS/SJS/PJS ray measurements, and bilateral L/R asymmetry.)
 *
 * Pure zero-DOM math, memory-safe for 4 GB RAM hosts (no full-volume float buffers).
 * Strict TypeScript: fully typed, no blind casts, no silent catches.
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import {
	calibrateVolumeFromCbct,
	type CbctHuCalibrationResult,
} from "../cbctAutoArchTypes";
import { CBCT_FOV_THRESHOLDS_MM, evaluateCbctFov } from "./cbctFovAwareness";

/** SSOT bilateral TMJ minimum FOV thresholds (mm), shared with `cbctFovAwareness.ts`. */
export const TMJ_BILATERAL_FOV_THRESHOLD_MM = {
	widthMm: CBCT_FOV_THRESHOLDS_MM.tmjMinWidthMm,
	heightMm: CBCT_FOV_THRESHOLDS_MM.tmjMinHeightMm,
} as const;

export type TmjSide = "left" | "right";

export type TmjAnalysisErrorCode =
	| "INVALID_VOLUME"
	| "TMJ_OUT_OF_FOV"
	| "INVALID_SEED"
	| "SEED_NOT_IN_BONE"
	| "CONDYLE_SEGMENTATION_EMPTY";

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
	readonly anteriorSpaceAjs: TmjJointSpaceMeasurement;
	readonly superiorSpaceSjs: TmjJointSpaceMeasurement;
	readonly posteriorSpacePjs: TmjJointSpaceMeasurement;
	readonly ajsMm: number | null;
	readonly sjsMm: number | null;
	readonly pjsMm: number | null;
	readonly pjsOverAjsRatio: number | null;
	readonly clinicalSummaryRu: string;
	readonly warningRu: string | null;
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
	/** Maximum voxel count inside the strided ROI bounding box (4 GB RAM guard). Default: 120_000. */
	readonly maxBboxVoxels?: number | undefined;
	/** Maximum segmented condyle voxel count before stopping BFS (prevents leaking into full mandible). */
	readonly maxCondyleVoxels?: number | undefined;
	/** Maximum distance to search beyond condyle surface for glenoid fossa wall (mm). Default: 10.0. */
	readonly maxJointSpaceSearchMm?: number | undefined;
	/** LPS Y sign pointing anteriorly (default -1, standard DICOM LPS). */
	readonly anteriorDirectionY?: -1 | 1 | undefined;
	/** Optional explicit bone threshold in calibrated HU. */
	readonly boneThresholdHu?: number | undefined;
	/** Allows dedicated single-joint TMJ volumes narrower than bilateral 90x55 mm FOV. */
	readonly allowUnilateralFov?: boolean | undefined;
	readonly calibration?: CbctHuCalibrationResult | undefined;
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
const DEFAULT_MAX_CONDYLE_VOXELS = 80_000;
const DEFAULT_MAX_SPACE_SEARCH_MM = 10.0;
/** Clinical threshold for bilateral joint-space asymmetry (mm). */
const SYMMETRY_THRESHOLD_MM = 0.5;

function clampInt(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function roundMm(v: number, digits = 2): number {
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
	// Require either a non-metal bone reading sustained for >= 2 steps so isolated metal streaks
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
 * Isolates a mandibular condylar head inside a memory-bounded local ROI box and
 * measures anterior (AJS), superior (SJS), and posterior (PJS) joint spaces in mm.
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
	} = options;

	if (
		!volume ||
		!volume.data ||
		volume.isDisposed ||
		volume.dimensions.width < 2 ||
		volume.dimensions.height < 2 ||
		volume.dimensions.depth < 2 ||
		!(volume.spacingMm.x > 0) ||
		!(volume.spacingMm.y > 0) ||
		!(volume.spacingMm.z > 0)
	) {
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

	const minBoundX = ox - sx * 0.5;
	const maxBoundX = ox + (width - 1) * sx + sx * 0.5;
	const minBoundY = oy - sy * 0.5;
	const maxBoundY = oy + (height - 1) * sy + sy * 0.5;
	const minBoundZ = oz - sz * 0.5;
	const maxBoundZ = oz + (depth - 1) * sz + sz * 0.5;

	if (
		seedMm.x < minBoundX ||
		seedMm.x > maxBoundX ||
		seedMm.y < minBoundY ||
		seedMm.y > maxBoundY ||
		seedMm.z < minBoundZ ||
		seedMm.z > maxBoundZ
	) {
		return {
			ok: false,
			code: "TMJ_OUT_OF_FOV",
			reasonRu: "Область височно-нижнечелюстного сустава не попала в поле КТ",
		};
	}

	const cal = resolveCalibration(volume, options.calibration);
	const shiftHu = cal.shiftOffsetHu;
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
	if (seedHu < boneThresholdHu) {
		return {
			ok: false,
			code: "SEED_NOT_IN_BONE",
			reasonRu: "Указанная точка не попадает в костную ткань головки сустава",
		};
	}

	const radius = Math.max(6.0, Math.min(20.0, roiRadiusMm));
	const radVx = Math.ceil(radius / sx);
	const radVy = Math.ceil(radius / sy);
	const radVz = Math.ceil(radius / sz);

	const boxMinX = clampInt(seedVx - radVx, 0, width - 1);
	const boxMaxX = clampInt(seedVx + radVx, 0, width - 1);
	const boxMinY = clampInt(seedVy - radVy, 0, height - 1);
	const boxMaxY = clampInt(seedVy + radVy, 0, height - 1);
	const boxMinZ = clampInt(seedVz - radVz, 0, depth - 1);
	const boxMaxZ = clampInt(seedVz + radVz, 0, depth - 1);

	const spanX = boxMaxX - boxMinX + 1;
	const spanY = boxMaxY - boxMinY + 1;
	const spanZ = boxMaxZ - boxMinZ + 1;

	const bboxBudget = Math.max(1000, maxBboxVoxels);
	let stride = 1;
	let gx = spanX;
	let gy = spanY;
	let gz = spanZ;
	while (gx * gy * gz > bboxBudget && stride < 6) {
		stride++;
		gx = Math.floor((spanX - 1) / stride) + 1;
		gy = Math.floor((spanY - 1) / stride) + 1;
		gz = Math.floor((spanZ - 1) / stride) + 1;
	}

	const totalGrid = gx * gy * gz;
	const gSlice = gx * gy;
	const visited = new Uint8Array(totalGrid);
	const queue = new Int32Array(Math.min(totalGrid, Math.max(64, maxCondyleVoxels)));

	const sGx = clampInt(Math.round((seedVx - boxMinX) / stride), 0, gx - 1);
	const sGy = clampInt(Math.round((seedVy - boxMinY) / stride), 0, gy - 1);
	const sGz = clampInt(Math.round((seedVz - boxMinZ) / stride), 0, gz - 1);
	const startIdx = sGz * gSlice + sGy * gx + sGx;

	const readGridHu = (gxi: number, gyi: number, gzi: number): number => {
		const vx = clampInt(boxMinX + gxi * stride, 0, width - 1);
		const vy = clampInt(boxMinY + gyi * stride, 0, height - 1);
		const vz = clampInt(boxMinZ + gzi * stride, 0, depth - 1);
		return (data[vz * sliceSize + vy * width + vx] ?? -1000) + shiftHu;
	};

	visited[startIdx] = 1;
	let qHead = 0;
	let qTail = 0;
	queue[qTail++] = startIdx;

	let voxelCount = 0;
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
	let apexSumX = 0;
	let apexSumY = 0;
	let apexCount = 0;
	let truncatedByCap = false;

	const stepWorldX = sx * stride;
	const stepWorldY = sy * stride;
	const stepWorldZ = sz * stride;
	const cap = Math.max(64, Math.min(totalGrid, maxCondyleVoxels));

	while (qHead < qTail) {
		const curIdx = queue[qHead++] ?? 0;
		const gzi = Math.floor(curIdx / gSlice);
		const rem = curIdx - gzi * gSlice;
		const gyi = Math.floor(rem / gx);
		const gxi = rem - gyi * gx;

		const vx = clampInt(boxMinX + gxi * stride, 0, width - 1);
		const vy = clampInt(boxMinY + gyi * stride, 0, height - 1);
		const vz = clampInt(boxMinZ + gzi * stride, 0, depth - 1);
		const hu = (data[vz * sliceSize + vy * width + vx] ?? -1000) + shiftHu;

		const wx = ox + vx * sx;
		const wy = oy + vy * sy;
		const wz = oz + vz * sz;

		voxelCount++;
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

		if (voxelCount >= cap) {
			truncatedByCap = true;
			break;
		}

		// 6-connected neighborhood prevents diagonal leakage across a thin joint space
		const tryPush = (nx: number, ny: number, nz: number): void => {
			if (nx < 0 || nx >= gx || ny < 0 || ny >= gy || nz < 0 || nz >= gz) return;
			const nIdx = nz * gSlice + ny * gx + nx;
			if (visited[nIdx] === 1) return;
			visited[nIdx] = 1;
			if (readGridHu(nx, ny, nz) < boneThresholdHu) return;
			if (qTail < queue.length) {
				queue[qTail++] = nIdx;
			}
		};

		tryPush(gxi + 1, gyi, gzi);
		tryPush(gxi - 1, gyi, gzi);
		tryPush(gxi, gyi + 1, gzi);
		tryPush(gxi, gyi - 1, gzi);
		tryPush(gxi, gyi, gzi + 1);
		tryPush(gxi, gyi, gzi - 1);
	}

	if (voxelCount < 4 || !Number.isFinite(minX)) {
		return {
			ok: false,
			code: "CONDYLE_SEGMENTATION_EMPTY",
			reasonRu: "Не удалось выделить головку мыщелка вокруг указанной точки",
		};
	}

	const condyleCenterMm: Point3D = {
		x: roundMm(sumX / voxelCount),
		y: roundMm(sumY / voxelCount),
		z: roundMm(sumZ / voxelCount),
	};
	const condyleApexMm: Point3D = {
		x: roundMm(apexCount > 0 ? apexSumX / apexCount : condyleCenterMm.x),
		y: roundMm(apexCount > 0 ? apexSumY / apexCount : condyleCenterMm.y),
		z: roundMm(maxZ),
	};

	const condyleVolumeMm3 = roundMm(voxelCount * stepWorldX * stepWorldY * stepWorldZ, 1);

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

	const stepMm = Math.max(0.08, Math.min(0.25, Math.min(sx, sy, sz) * 0.5));
	const maxWalk = radius + 4.0;
	const searchMm = Math.max(2.0, Math.min(20.0, maxJointSpaceSearchMm));
	const effectiveAnteriorY: -1 | 1 =
		options.anteriorDirectionY !== undefined
			? options.anteriorDirectionY
			: volume.isFlippedY === true
				? 1
				: -1;
	const metalSkipHu = Math.max(3200, cal.metalArtifactThresholdHu + 200);
	const anteriorDirectionVector: Point3D = { x: 0, y: effectiveAnteriorY, z: 0 };
	const posteriorDirectionVector: Point3D = { x: 0, y: -effectiveAnteriorY, z: 0 };

	const anteriorSpaceAjs = measureJointSpaceRay(
		"anterior",
		condyleCenterMm,
		0,
		effectiveAnteriorY,
		0,
		sampleHu,
		boneThresholdHu,
		metalSkipHu,
		stepMm,
		maxWalk,
		searchMm,
	);
	const superiorSpaceSjs = measureJointSpaceRay(
		"superior",
		condyleCenterMm,
		0,
		0,
		1,
		sampleHu,
		boneThresholdHu,
		metalSkipHu,
		stepMm,
		maxWalk,
		searchMm,
	);
	const posteriorSpacePjs = measureJointSpaceRay(
		"posterior",
		condyleCenterMm,
		0,
		-effectiveAnteriorY,
		0,
		sampleHu,
		boneThresholdHu,
		metalSkipHu,
		stepMm,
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
	if (truncatedByCap) {
		warnings.push("Достигнут лимит сегментации — уточните радиус области головки");
	}
	if (ajsMm === null || sjsMm === null || pjsMm === null) {
		warnings.push("Не все стенки суставной ямки видны в поле КТ");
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
		condyleVoxelCount: voxelCount,
		strideVoxels: stride,
		boundsMm: {
			minX: roundMm(minX),
			maxX: roundMm(maxX),
			minY: roundMm(minY),
			maxY: roundMm(maxY),
			minZ: roundMm(minZ),
			maxZ: roundMm(maxZ),
		},
		meanHu: roundMm(sumHu / voxelCount, 1),
		maxHu: roundMm(Number.isFinite(maxHu) ? maxHu : 0, 1),
		boneThresholdHu: roundMm(boneThresholdHu, 1),
		anteriorDirectionVector,
		posteriorDirectionVector,
		anteriorSpaceAjs,
		superiorSpaceSjs,
		posteriorSpacePjs,
		ajsMm,
		sjsMm,
		pjsMm,
		pjsOverAjsRatio,
		clinicalSummaryRu,
		warningRu: warnings.length > 0 ? warnings.join(". ") : null,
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
