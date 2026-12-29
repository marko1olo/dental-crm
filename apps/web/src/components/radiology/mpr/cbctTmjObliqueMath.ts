/**
 * DENTE CRM — CBCT TMJ Condyle Auto-Detection & Oblique 9-Slice Reslicing Engine
 *
 * MIT Attribution:
 * Lateral R/L condyle discovery, opening/EDT core separation, 2D covariance long-axis
 * estimation (`arch.pyd::condyles`), mirror fallback, and 9-slice oblique perpendicular
 * condyle reslicing adapted from Oraxis CT 0.4.9–0.4.12 specifications.
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Владислав Фисенко, Юрий Понык)
 * License SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
 *
 * Pure zero-DOM math, memory-safe for 4 GB RAM hosts (bounded local grids, no full-volume float buffers).
 * Strict TypeScript: fully typed, no blind casts, no non-null assertions, no silent catches.
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import {
	calibrateVolumeFromCbct,
	type CbctHuCalibrationResult,
} from "../cbctAutoArchTypes";
import { get16BitLut, huToLutIndex } from "../cbctLutMath";
import { evaluateCbctFov } from "./cbctFovAwareness";
import { alignCbctHeadMidline } from "./cbctHeadMidlineAlign";
import { jacobiEigenSymmetric3x3 } from "./cbctToothAxisSegmentation";

export type TmjObliqueSide = "left" | "right";
export type TmjObliqueViewMode = "sagittal" | "coronal" | "posterior";
export type TmjObliqueSliceMode = "sagittal" | "coronal";

export const TMJ_OBLIQUE_DEFAULTS = {
	sliceCount: 9,
	sliceStepMm: 2.0,
	sliceThicknessMm: 0.0,
	fovWidthMm: 24.0,
	fovHeightMm: 24.0,
	axialGuideFovMm: 28.0,
	posteriorDepthMm: 12.0,
	tileSizePx: 128,
	threeViewSizePx: 192,
	axialGuideSizePx: 224,
	minYawDeg: -45,
	maxYawDeg: 45,
	lateralCutoffMm: 25,
} as const;

export interface TmjDetectedCondyleSide {
	readonly side: TmjObliqueSide;
	readonly centerMm: Point3D;
	readonly axisYawDeg: number;
	readonly componentVoxels: number;
	readonly maxCoreThicknessMm: number;
	readonly isMirrored: boolean;
}

export type TmjAutoDetectErrorCode =
	| "INVALID_VOLUME"
	| "TMJ_OUT_OF_FOV"
	| "CONDYLES_NOT_FOUND"
	| "ABORTED";

export interface TmjAutoDetectFailure {
	readonly ok: false;
	readonly code: TmjAutoDetectErrorCode;
	readonly reasonRu: string;
}

export interface TmjAutoDetectSuccess {
	readonly ok: true;
	readonly right: TmjDetectedCondyleSide | null;
	readonly left: TmjDetectedCondyleSide | null;
	readonly midlineXMm: number;
	readonly hasMirrored: boolean;
	readonly detectionMessageRu: string;
}

export type TmjAutoDetectResult = TmjAutoDetectSuccess | TmjAutoDetectFailure;

export interface TmjAutoDetectOptions {
	readonly allowUnilateralFov?: boolean | undefined;
	readonly calibration?: CbctHuCalibrationResult | undefined;
	readonly boneThresholdHu?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface TmjObliqueBasis {
	readonly longAxis: Point3D;
	readonly latToMedDir: Point3D;
	readonly anteriorDir: Point3D;
	readonly posteriorDir: Point3D;
	readonly superiorDir: Point3D;
	readonly axisYawDeg: number;
}

export interface TmjObliqueSliceFrame {
	readonly side: TmjObliqueSide;
	readonly mode: TmjObliqueViewMode;
	readonly sliceIndex: number;
	readonly sliceNumber: number;
	readonly sliceCount: number;
	readonly offsetMm: number;
	readonly centerMm: Point3D;
	readonly anchorMm: Point3D;
	readonly uAxis: Point3D;
	readonly vAxis: Point3D;
	readonly normalAxis: Point3D;
	readonly fovWidthMm: number;
	readonly fovHeightMm: number;
	readonly leftLabelRu: string;
	readonly rightLabelRu: string;
	readonly topLabelRu: string;
	readonly bottomLabelRu: string;
	readonly isMirroredX: boolean;
	readonly isPosteriorSlab: boolean;
	readonly slabDepthMm: number;
	readonly poleLabelRu: string;
}

export interface TmjObliqueSliceParams {
	readonly side: TmjObliqueSide;
	readonly centerMm: Point3D;
	readonly axisYawDeg: number;
	readonly mode: TmjObliqueViewMode;
	readonly sliceIndex?: number | undefined;
	readonly sliceCount?: number | undefined;
	readonly sliceStepMm?: number | undefined;
	readonly sliceThicknessMm?: number | undefined;
	readonly fovWidthMm?: number | undefined;
	readonly fovHeightMm?: number | undefined;
	readonly posteriorDepthMm?: number | undefined;
	readonly slabMode?: "average" | "mip" | undefined;
	readonly outputSizePx?: number | undefined;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly invert?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface TmjObliqueSliceResult {
	readonly data: Uint8ClampedArray;
	readonly widthPx: number;
	readonly heightPx: number;
	readonly frame: TmjObliqueSliceFrame;
	readonly samplesPerPixel: number;
	readonly meanHu: number;
	readonly minHu: number;
	readonly maxHu: number;
	readonly aborted: boolean;
}

export interface TmjAxialGuideSliceParams {
	readonly side: TmjObliqueSide;
	readonly centerMm: Point3D;
	readonly fovMm?: number | undefined;
	readonly outputSizePx?: number | undefined;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly invert?: boolean | undefined;
}

export interface TmjAxialGuideSliceResult {
	readonly data: Uint8ClampedArray;
	readonly widthPx: number;
	readonly heightPx: number;
	readonly fovMm: number;
	readonly centerMm: Point3D;
	readonly sliceZMm: number;
	readonly topLabelRu: string;
	readonly bottomLabelRu: string;
	readonly leftLabelRu: string;
	readonly rightLabelRu: string;
}

export interface TmjObliqueCutLine2D {
	readonly sliceIndex: number;
	readonly sliceNumber: number;
	readonly offsetMm: number;
	readonly isCenter: boolean;
	readonly x1Norm: number;
	readonly y1Norm: number;
	readonly x2Norm: number;
	readonly y2Norm: number;
	readonly midXNorm: number;
	readonly midYNorm: number;
}

export interface TmjCutLinesGeometry {
	readonly lines: readonly TmjObliqueCutLine2D[];
	readonly handleXNorm: number;
	readonly handleYNorm: number;
	readonly lateralLabelXNorm: number;
	readonly lateralLabelYNorm: number;
	readonly medialLabelXNorm: number;
	readonly medialLabelYNorm: number;
}

function clampInt(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function clampFloat(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function roundNum(v: number, digits = 2): number {
	if (!Number.isFinite(v)) return 0;
	const scale = 10 ** digits;
	const r = Math.round(v * scale) / scale;
	return Object.is(r, -0) ? 0 : r;
}

function isValidVolume(
	volume: CbctVoxelVolume | null | undefined,
): volume is CbctVoxelVolume & { data: Int16Array } {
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
	const expected = width * height * depth;
	if (!Number.isSafeInteger(expected) || volume.data.length < expected) return false;
	return (
		Number.isFinite(volume.spacingMm.x) &&
		Number.isFinite(volume.spacingMm.y) &&
		Number.isFinite(volume.spacingMm.z) &&
		volume.spacingMm.x > 0 &&
		volume.spacingMm.y > 0 &&
		volume.spacingMm.z > 0 &&
		Number.isFinite(volume.originMm.x) &&
		Number.isFinite(volume.originMm.y) &&
		Number.isFinite(volume.originMm.z)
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

function sampleWorldHu(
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
	wx: number,
	wy: number,
	wz: number,
	rawSlope = 1,
	rawIntercept = 0,
): number {
	const vx = (wx - ox) / sx;
	const vy = (wy - oy) / sy;
	const vz = (wz - oz) / sz;
	if (vx < 0 || vx > width - 1 || vy < 0 || vy > height - 1 || vz < 0 || vz > depth - 1) {
		return -1000;
	}
	const x0 = Math.floor(vx);
	const y0 = Math.floor(vy);
	const z0 = Math.floor(vz);
	const x1 = x0 + 1 < width ? x0 + 1 : x0;
	const y1 = y0 + 1 < height ? y0 + 1 : y0;
	const z1 = z0 + 1 < depth ? z0 + 1 : z0;
	const fx = vx - x0;
	const fy = vy - y0;
	const fz = vz - z0;
	const sliceSize = width * height;
	const z0Off = z0 * sliceSize;
	const z1Off = z1 * sliceSize;
	const y0Off = y0 * width;
	const y1Off = y1 * width;

	const v000 = data[z0Off + y0Off + x0] ?? -1000;
	const v100 = data[z0Off + y0Off + x1] ?? -1000;
	const v010 = data[z0Off + y1Off + x0] ?? -1000;
	const v110 = data[z0Off + y1Off + x1] ?? -1000;
	const v001 = data[z1Off + y0Off + x0] ?? -1000;
	const v101 = data[z1Off + y0Off + x1] ?? -1000;
	const v011 = data[z1Off + y1Off + x0] ?? -1000;
	const v111 = data[z1Off + y1Off + x1] ?? -1000;

	const c00 = v000 + fx * (v100 - v000);
	const c10 = v010 + fx * (v110 - v010);
	const c01 = v001 + fx * (v101 - v001);
	const c11 = v011 + fx * (v111 - v011);
	const c0 = c00 + fy * (c10 - c00);
	const c1 = c01 + fy * (c11 - c01);
	const interp = c0 + fz * (c1 - c0);
	return rawSlope === 1 && rawIntercept === 0 ? interp : interp * rawSlope + rawIntercept;
}

/**
 * Computes orthonormal oblique cutting axes for a condyle in DICOM LPS coordinates.
 * `axisYawDeg` rotates the medial-lateral long axis relative to world +X.
 */
export function resolveTmjObliqueBasis(
	side: TmjObliqueSide,
	axisYawDeg: number,
	anteriorY: -1 | 1 = -1,
): TmjObliqueBasis {
	const safeYaw = Number.isFinite(axisYawDeg)
		? clampFloat(axisYawDeg, TMJ_OBLIQUE_DEFAULTS.minYawDeg, TMJ_OBLIQUE_DEFAULTS.maxYawDeg)
		: 0;
	const rad = (safeYaw * Math.PI) / 180;
	const cosT = Math.cos(rad);
	const sinT = Math.sin(rad);
	const longAxis: Point3D = { x: cosT, y: sinT, z: 0 };
	const latToMedDir: Point3D =
		side === "right" ? longAxis : { x: -cosT, y: -sinT, z: 0 };
	// Orthogonal to longAxis: at yaw=0 and anteriorY=-1, anteriorDir=(0, -1, 0)
	const anteriorDir: Point3D =
		anteriorY === -1
			? { x: sinT, y: -cosT, z: 0 }
			: { x: -sinT, y: cosT, z: 0 };
	const posteriorDir: Point3D = { x: -anteriorDir.x, y: -anteriorDir.y, z: 0 };
	return {
		longAxis,
		latToMedDir,
		anteriorDir,
		posteriorDir,
		superiorDir: { x: 0, y: 0, z: 1 },
		axisYawDeg: roundNum(safeYaw, 1),
	};
}

/**
 * Builds the exact orthonormal frame used by both slice rendering and pointer picking,
 * guaranteeing zero sign mismatch (including inverted X on the dorsal `posterior` view).
 */
export function buildObliqueSliceFrame(params: {
	readonly side: TmjObliqueSide;
	readonly centerMm: Point3D;
	readonly axisYawDeg: number;
	readonly mode: TmjObliqueViewMode;
	readonly sliceIndex?: number | undefined;
	readonly sliceCount?: number | undefined;
	readonly sliceStepMm?: number | undefined;
	readonly fovWidthMm?: number | undefined;
	readonly fovHeightMm?: number | undefined;
	readonly posteriorDepthMm?: number | undefined;
	readonly isFlippedY?: boolean | undefined;
}): TmjObliqueSliceFrame {
	const sliceCount = clampInt(
		Math.round(params.sliceCount ?? TMJ_OBLIQUE_DEFAULTS.sliceCount),
		1,
		15,
	);
	const centerIdx = (sliceCount - 1) / 2;
	const sliceIndex = clampInt(
		Math.round(params.sliceIndex ?? Math.floor(centerIdx)),
		0,
		sliceCount - 1,
	);
	const sliceStepMm = clampFloat(
		params.sliceStepMm ?? TMJ_OBLIQUE_DEFAULTS.sliceStepMm,
		0.5,
		6.0,
	);
	const offsetMm = roundNum((sliceIndex - centerIdx) * sliceStepMm, 2);
	const fovWidthMm = clampFloat(params.fovWidthMm ?? TMJ_OBLIQUE_DEFAULTS.fovWidthMm, 8, 60);
	const fovHeightMm = clampFloat(params.fovHeightMm ?? TMJ_OBLIQUE_DEFAULTS.fovHeightMm, 8, 60);
	const anteriorY: -1 | 1 = params.isFlippedY === true ? 1 : -1;
	const basis = resolveTmjObliqueBasis(params.side, params.axisYawDeg, anteriorY);

	const poleLabelRu =
		sliceIndex === 0
			? `${sliceIndex + 1} · лат.`
			: sliceIndex === sliceCount - 1
				? `${sliceIndex + 1} · мед.`
				: `${sliceIndex + 1}`;

	if (params.mode === "sagittal") {
		const centerMm: Point3D = {
			x: roundNum(params.centerMm.x + offsetMm * basis.latToMedDir.x, 2),
			y: roundNum(params.centerMm.y + offsetMm * basis.latToMedDir.y, 2),
			z: roundNum(params.centerMm.z, 2),
		};
		// Mirror A/P orientation per Oraxis 0.4.9: Right = A left / P right, Left = P left / A right
		const isRight = params.side === "right";
		return {
			side: params.side,
			mode: "sagittal",
			sliceIndex,
			sliceNumber: sliceIndex + 1,
			sliceCount,
			offsetMm,
			centerMm,
			anchorMm: params.centerMm,
			uAxis: isRight ? basis.posteriorDir : basis.anteriorDir,
			vAxis: basis.superiorDir,
			normalAxis: basis.latToMedDir,
			fovWidthMm,
			fovHeightMm,
			leftLabelRu: isRight ? "A" : "P",
			rightLabelRu: isRight ? "P" : "A",
			topLabelRu: "S",
			bottomLabelRu: "I",
			isMirroredX: !isRight,
			isPosteriorSlab: false,
			slabDepthMm: 0,
			poleLabelRu,
		};
	}

	if (params.mode === "posterior") {
		// Dorsal projection looking anteriorly from behind the condyle (inverted X axis vs coronal!).
		const slabDepthMm = clampFloat(
			params.posteriorDepthMm ?? TMJ_OBLIQUE_DEFAULTS.posteriorDepthMm,
			2.0,
			24.0,
		);
		return {
			side: params.side,
			mode: "posterior",
			sliceIndex,
			sliceNumber: sliceIndex + 1,
			sliceCount,
			offsetMm: 0,
			centerMm: {
				x: roundNum(params.centerMm.x, 2),
				y: roundNum(params.centerMm.y, 2),
				z: roundNum(params.centerMm.z, 2),
			},
			anchorMm: params.centerMm,
			uAxis: { x: -basis.longAxis.x, y: -basis.longAxis.y, z: 0 },
			vAxis: basis.superiorDir,
			normalAxis: basis.posteriorDir,
			fovWidthMm,
			fovHeightMm,
			leftLabelRu: "Л",
			rightLabelRu: "П",
			topLabelRu: "S",
			bottomLabelRu: "I",
			isMirroredX: true,
			isPosteriorSlab: true,
			slabDepthMm,
			poleLabelRu: "Сзади",
		};
	}

	// Coronal / anterior frontal view
	const centerMm: Point3D = {
		x: roundNum(params.centerMm.x + offsetMm * basis.posteriorDir.x, 2),
		y: roundNum(params.centerMm.y + offsetMm * basis.posteriorDir.y, 2),
		z: roundNum(params.centerMm.z, 2),
	};
	return {
		side: params.side,
		mode: "coronal",
		sliceIndex,
		sliceNumber: sliceIndex + 1,
		sliceCount,
		offsetMm,
		centerMm,
		anchorMm: params.centerMm,
		uAxis: basis.longAxis,
		vAxis: basis.superiorDir,
		normalAxis: basis.posteriorDir,
		fovWidthMm,
		fovHeightMm,
		leftLabelRu: "П",
		rightLabelRu: "Л",
		topLabelRu: "S",
		bottomLabelRu: "I",
		isMirroredX: false,
		isPosteriorSlab: false,
		slabDepthMm: 0,
		poleLabelRu,
	};
}

/** Maps normalized canvas click coordinates `(nx, ny) in [0..1]` back to world mm inside the volume bounds. */
export function mapObliquePointerToWorldMm(
	nx: number,
	ny: number,
	frame: TmjObliqueSliceFrame,
	volume: CbctVoxelVolume,
): Point3D {
	const clampedX = clampFloat(nx, 0, 1);
	const clampedY = clampFloat(ny, 0, 1);
	const du = (clampedX - 0.5) * frame.fovWidthMm;
	const dv = (0.5 - clampedY) * frame.fovHeightMm;
	const minX = volume.originMm.x;
	const maxX = volume.originMm.x + Math.max(0, volume.dimensions.width - 1) * volume.spacingMm.x;
	const minY = volume.originMm.y;
	const maxY = volume.originMm.y + Math.max(0, volume.dimensions.height - 1) * volume.spacingMm.y;
	const minZ = volume.originMm.z;
	const maxZ = volume.originMm.z + Math.max(0, volume.dimensions.depth - 1) * volume.spacingMm.z;
	const wx = frame.centerMm.x + du * frame.uAxis.x + dv * frame.vAxis.x;
	const wy = frame.centerMm.y + du * frame.uAxis.y + dv * frame.vAxis.y;
	const wz = frame.centerMm.z + du * frame.uAxis.z + dv * frame.vAxis.z;
	return {
		x: roundNum(clampFloat(wx, minX, maxX), 1),
		y: roundNum(clampFloat(wy, minY, maxY), 1),
		z: roundNum(clampFloat(wz, minZ, maxZ), 1),
	};
}

/** Projects a 3D world point onto normalized `[0..1]` coordinates inside an oblique frame. */
export function projectWorldMmToObliqueUv(
	pointMm: Point3D,
	frame: TmjObliqueSliceFrame,
): { readonly nx: number; readonly ny: number } {
	const dx = pointMm.x - frame.centerMm.x;
	const dy = pointMm.y - frame.centerMm.y;
	const dz = pointMm.z - frame.centerMm.z;
	const u = dx * frame.uAxis.x + dy * frame.uAxis.y + dz * frame.uAxis.z;
	const v = dx * frame.vAxis.x + dy * frame.vAxis.y + dz * frame.vAxis.z;
	return {
		nx: clampFloat(0.5 + u / frame.fovWidthMm, 0, 1),
		ny: clampFloat(0.5 - v / frame.fovHeightMm, 0, 1),
	};
}

/**
 * Extracts a razor-sharp oblique condyle slice (`sliceThicknessMm = 0.00` by default)
 * or a true dorsal posterior slab projection (`mode === "posterior"`, `[0..+12 mm]` behind `centerMm`).
 */
export function extractObliqueCondyleSlice(
	volume: CbctVoxelVolume,
	params: TmjObliqueSliceParams,
): TmjObliqueSliceResult {
	const sizePx = clampInt(Math.round(params.outputSizePx ?? TMJ_OBLIQUE_DEFAULTS.tileSizePx), 32, 320);
	const frame = buildObliqueSliceFrame({
		side: params.side,
		centerMm: params.centerMm,
		axisYawDeg: params.axisYawDeg,
		mode: params.mode,
		sliceIndex: params.sliceIndex,
		sliceCount: params.sliceCount,
		sliceStepMm: params.sliceStepMm,
		fovWidthMm: params.fovWidthMm,
		fovHeightMm: params.fovHeightMm,
		posteriorDepthMm: params.posteriorDepthMm,
		isFlippedY: volume.isFlippedY,
	});
	const totalPixels = sizePx * sizePx;
	const rgba = new Uint8ClampedArray(totalPixels * 4);

	if (params.signal?.aborted) {
		return {
			data: rgba,
			widthPx: sizePx,
			heightPx: sizePx,
			frame,
			samplesPerPixel: 0,
			meanHu: -1000,
			minHu: -1000,
			maxHu: -1000,
			aborted: true,
		};
	}

	if (!isValidVolume(volume)) {
		return {
			data: rgba,
			widthPx: sizePx,
			heightPx: sizePx,
			frame,
			samplesPerPixel: 0,
			meanHu: -1000,
			minHu: -1000,
			maxHu: -1000,
			aborted: false,
		};
	}

	const { width, height, depth } = volume.dimensions;
	const { x: ox, y: oy, z: oz } = volume.originMm;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const data = volume.data;
	const lut = get16BitLut(params.windowWidth, params.windowLevel, params.invert === true);
	const rawSlope = volume.isCalibrated === false && Number.isFinite(volume.rescaleSlope) ? (volume.rescaleSlope ?? 1) : 1;
	const rawIntercept = volume.isCalibrated === false && Number.isFinite(volume.rescaleIntercept) ? (volume.rescaleIntercept ?? 0) : 0;

	const thickness = Math.max(0, Number.isFinite(params.sliceThicknessMm) ? params.sliceThicknessMm ?? 0 : 0);
	const isPosterior = frame.isPosteriorSlab;
	const useMip = isPosterior ? params.slabMode !== "average" : params.slabMode === "mip";

	const sampleOffsets: number[] = [];
	if (isPosterior) {
		const stepCount = clampInt(Math.ceil(frame.slabDepthMm / 0.6), 5, 21);
		for (let i = 0; i < stepCount; i++) {
			sampleOffsets.push((i / (stepCount - 1)) * frame.slabDepthMm);
		}
	} else if (thickness <= 0.001) {
		sampleOffsets.push(0);
	} else {
		const half = thickness * 0.5;
		const minSp = Math.max(0.15, Math.min(sx, sy, sz) * 0.65);
		const stepCount = clampInt(Math.round(thickness / minSp) + 1, 3, 17);
		for (let i = 0; i < stepCount; i++) {
			sampleOffsets.push(-half + (i / (stepCount - 1)) * thickness);
		}
	}

	const denom = Math.max(1, sizePx - 1);
	let sumHu = 0;
	let minHu = Number.POSITIVE_INFINITY;
	let maxHu = Number.NEGATIVE_INFINITY;

	for (let row = 0; row < sizePx; row++) {
		if ((row & 15) === 0 && params.signal?.aborted) {
			return {
				data: rgba,
				widthPx: sizePx,
				heightPx: sizePx,
				frame,
				samplesPerPixel: sampleOffsets.length,
				meanHu: -1000,
				minHu: -1000,
				maxHu: -1000,
				aborted: true,
			};
		}
		const dv = (0.5 - row / denom) * frame.fovHeightMm;
		const baseRowX = frame.centerMm.x + dv * frame.vAxis.x;
		const baseRowY = frame.centerMm.y + dv * frame.vAxis.y;
		const baseRowZ = frame.centerMm.z + dv * frame.vAxis.z;
		const rowOff = row * sizePx * 4;

		for (let col = 0; col < sizePx; col++) {
			const du = (col / denom - 0.5) * frame.fovWidthMm;
			const pxX = baseRowX + du * frame.uAxis.x;
			const pxY = baseRowY + du * frame.uAxis.y;
			const pxZ = baseRowZ + du * frame.uAxis.z;

			let hu: number;
			if (sampleOffsets.length === 1) {
				hu = sampleWorldHu(data, width, height, depth, ox, oy, oz, sx, sy, sz, pxX, pxY, pxZ, rawSlope, rawIntercept);
			} else if (useMip) {
				let best = -32768;
				for (let s = 0; s < sampleOffsets.length; s++) {
					const t = sampleOffsets[s] ?? 0;
					const v = sampleWorldHu(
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
						pxX + t * frame.normalAxis.x,
						pxY + t * frame.normalAxis.y,
						pxZ + t * frame.normalAxis.z,
						rawSlope,
						rawIntercept,
					);
					if (v > best) best = v;
				}
				hu = best;
			} else {
				let acc = 0;
				for (let s = 0; s < sampleOffsets.length; s++) {
					const t = sampleOffsets[s] ?? 0;
					acc += sampleWorldHu(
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
						pxX + t * frame.normalAxis.x,
						pxY + t * frame.normalAxis.y,
						pxZ + t * frame.normalAxis.z,
						rawSlope,
						rawIntercept,
					);
				}
				hu = acc / sampleOffsets.length;
			}

			sumHu += hu;
			if (hu < minHu) minHu = hu;
			if (hu > maxHu) maxHu = hu;

			const gray = lut[huToLutIndex(hu)] ?? 0;
			const pIdx = rowOff + col * 4;
			rgba[pIdx] = gray;
			rgba[pIdx + 1] = gray;
			rgba[pIdx + 2] = gray;
			rgba[pIdx + 3] = 255;
		}
	}

	return {
		data: rgba,
		widthPx: sizePx,
		heightPx: sizePx,
		frame,
		samplesPerPixel: sampleOffsets.length,
		meanHu: roundNum(sumHu / totalPixels, 1),
		minHu: roundNum(Number.isFinite(minHu) ? minHu : -1000, 1),
		maxHu: roundNum(Number.isFinite(maxHu) ? maxHu : -1000, 1),
		aborted: false,
	};
}

/**
 * Extracts the top local axial condyle slice centered at `centerMm`
 * so the 9 yellow oblique cutting lines (`1..9`) stay razor sharp at `0,00 мм`.
 */
export function extractTmjAxialGuideSlice(
	volume: CbctVoxelVolume,
	params: TmjAxialGuideSliceParams,
): TmjAxialGuideSliceResult {
	const sizePx = clampInt(Math.round(params.outputSizePx ?? TMJ_OBLIQUE_DEFAULTS.axialGuideSizePx), 64, 320);
	const fovMm = clampFloat(params.fovMm ?? TMJ_OBLIQUE_DEFAULTS.axialGuideFovMm, 14, 60);
	const rgba = new Uint8ClampedArray(sizePx * sizePx * 4);
	const topLabelRu = volume.isFlippedY === true ? "P" : "A";
	const bottomLabelRu = volume.isFlippedY === true ? "A" : "P";

	if (!isValidVolume(volume)) {
		return {
			data: rgba,
			widthPx: sizePx,
			heightPx: sizePx,
			fovMm,
			centerMm: params.centerMm,
			sliceZMm: params.centerMm.z,
			topLabelRu,
			bottomLabelRu,
			leftLabelRu: "R",
			rightLabelRu: "L",
		};
	}

	const { width, height, depth } = volume.dimensions;
	const { x: ox, y: oy, z: oz } = volume.originMm;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const data = volume.data;
	const lut = get16BitLut(params.windowWidth, params.windowLevel, params.invert === true);
	const rawSlope = volume.isCalibrated === false && Number.isFinite(volume.rescaleSlope) ? (volume.rescaleSlope ?? 1) : 1;
	const rawIntercept = volume.isCalibrated === false && Number.isFinite(volume.rescaleIntercept) ? (volume.rescaleIntercept ?? 0) : 0;
	const ySign = volume.isFlippedY === true ? -1 : 1;
	const denom = Math.max(1, sizePx - 1);

	for (let row = 0; row < sizePx; row++) {
		const wy = params.centerMm.y + (row / denom - 0.5) * fovMm * ySign;
		const rowOff = row * sizePx * 4;
		for (let col = 0; col < sizePx; col++) {
			const wx = params.centerMm.x + (col / denom - 0.5) * fovMm;
			const hu = sampleWorldHu(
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
				wx,
				wy,
				params.centerMm.z,
				rawSlope,
				rawIntercept,
			);
			const gray = lut[huToLutIndex(hu)] ?? 0;
			const pIdx = rowOff + col * 4;
			rgba[pIdx] = gray;
			rgba[pIdx + 1] = gray;
			rgba[pIdx + 2] = gray;
			rgba[pIdx + 3] = 255;
		}
	}

	return {
		data: rgba,
		widthPx: sizePx,
		heightPx: sizePx,
		fovMm,
		centerMm: params.centerMm,
		sliceZMm: roundNum(params.centerMm.z, 1),
		topLabelRu,
		bottomLabelRu,
		leftLabelRu: "R",
		rightLabelRu: "L",
	};
}

/**
 * Computes normalized `[0..1]` overlay geometry for the 9 yellow oblique cutting lines (`1..9`)
 * and draggable rotation ring handle `○` on the top axial guide canvas.
 */
export function computeObliqueCondyleCutLines(params: {
	readonly side: TmjObliqueSide;
	readonly axisYawDeg: number;
	readonly sliceCount?: number | undefined;
	readonly sliceStepMm?: number | undefined;
	readonly fovMm?: number | undefined;
	readonly lineHalfLengthMm?: number | undefined;
	readonly isFlippedY?: boolean | undefined;
}): TmjCutLinesGeometry {
	const sliceCount = clampInt(
		Math.round(params.sliceCount ?? TMJ_OBLIQUE_DEFAULTS.sliceCount),
		1,
		15,
	);
	const sliceStepMm = clampFloat(
		params.sliceStepMm ?? TMJ_OBLIQUE_DEFAULTS.sliceStepMm,
		0.5,
		6.0,
	);
	const fovMm = clampFloat(params.fovMm ?? TMJ_OBLIQUE_DEFAULTS.axialGuideFovMm, 14, 60);
	const halfLenMm = clampFloat(params.lineHalfLengthMm ?? fovMm * 0.34, 4, fovMm * 0.45);
	const yScreenSign = params.isFlippedY === true ? -1 : 1;
	const anteriorY: -1 | 1 = params.isFlippedY === true ? 1 : -1;
	const basis = resolveTmjObliqueBasis(params.side, params.axisYawDeg, anteriorY);

	const centerIdx = (sliceCount - 1) / 2;
	const lines: TmjObliqueCutLine2D[] = [];
	const toNormX = (dxMm: number) => 0.5 + dxMm / fovMm;
	const toNormY = (dyMm: number) => 0.5 + (dyMm * yScreenSign) / fovMm;

	for (let i = 0; i < sliceCount; i++) {
		const offsetMm = (i - centerIdx) * sliceStepMm;
		const midX = offsetMm * basis.latToMedDir.x;
		const midY = offsetMm * basis.latToMedDir.y;
		lines.push({
			sliceIndex: i,
			sliceNumber: i + 1,
			offsetMm: roundNum(offsetMm, 2),
			isCenter: i === Math.floor(centerIdx),
			x1Norm: toNormX(midX + halfLenMm * basis.anteriorDir.x),
			y1Norm: toNormY(midY + halfLenMm * basis.anteriorDir.y),
			x2Norm: toNormX(midX + halfLenMm * basis.posteriorDir.x),
			y2Norm: toNormY(midY + halfLenMm * basis.posteriorDir.y),
			midXNorm: toNormX(midX),
			midYNorm: toNormY(midY),
		});
	}

	const handleDistMm = halfLenMm * 0.85;
	const labelOffsetMm = (centerIdx + 1.0) * sliceStepMm;
	return {
		lines,
		handleXNorm: clampFloat(toNormX(handleDistMm * basis.anteriorDir.x), 0.08, 0.92),
		handleYNorm: clampFloat(toNormY(handleDistMm * basis.anteriorDir.y), 0.08, 0.92),
		lateralLabelXNorm: clampFloat(toNormX(-labelOffsetMm * basis.latToMedDir.x), 0.06, 0.94),
		lateralLabelYNorm: clampFloat(toNormY(-labelOffsetMm * basis.latToMedDir.y), 0.06, 0.94),
		medialLabelXNorm: clampFloat(toNormX(labelOffsetMm * basis.latToMedDir.x), 0.06, 0.94),
		medialLabelYNorm: clampFloat(toNormY(labelOffsetMm * basis.latToMedDir.y), 0.06, 0.94),
	};
}

/**
 * Computes yaw angle in degrees from a pointer drag on the axial guide canvas
 * so the central oblique cut line tracks the doctor's pointer smoothly.
 */
export function computeYawFromAxialGuidePointer(
	nx: number,
	ny: number,
	isFlippedY = false,
): number {
	const dx = nx - 0.5;
	const dy = isFlippedY ? -(ny - 0.5) : ny - 0.5;
	if (Math.hypot(dx, dy) < 1e-4) return 0;
	// Rotation handle sits along anteriorDir = (sin(theta), -cos(theta)) in standard LPS
	const rawRad = Math.atan2(dx, -dy);
	let deg = (rawRad * 180) / Math.PI;
	if (deg > 90) deg -= 180;
	if (deg < -90) deg += 180;
	return roundNum(
		clampFloat(deg, TMJ_OBLIQUE_DEFAULTS.minYawDeg, TMJ_OBLIQUE_DEFAULTS.maxYawDeg),
		1,
	);
}

interface CandidateCluster {
	readonly side: TmjObliqueSide;
	readonly centerMm: Point3D;
	readonly axisYawDeg: number;
	readonly count: number;
	readonly maxCoreThicknessMm: number;
	readonly score: number;
}

/**
 * Automatic bilateral condylar head locator adapted from `arch.pyd::condyles` (MIT).
 * Separates compact oval condyle heads from thin glenoid fossa roofs using a compact
 * 3D bone-core distance/neighbor filter, estimates long-axis yaw via 2D covariance PCA,
 * and falls back to midsagittal mirroring (`isMirrored: true`) when only one side is detected.
 */
export function autoDetectTmjCondyles(
	volume: CbctVoxelVolume | null | undefined,
	options?: TmjAutoDetectOptions | undefined,
): TmjAutoDetectResult {
	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			reasonRu: "Автопоиск суставов отменён.",
		};
	}

	if (!isValidVolume(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			reasonRu: "Объём КТ недоступен для поиска суставов.",
		};
	}

	if (!options?.allowUnilateralFov) {
		const fovReport = evaluateCbctFov(volume);
		if (!fovReport.modules.tmj.available) {
			return {
				ok: false,
				code: "TMJ_OUT_OF_FOV",
				reasonRu: "Область ВНЧС не попала в поле КТ. Расширьте снимок или укажите точки вручную.",
			};
		}
	}

	const { width, height, depth } = volume.dimensions;
	const { x: ox, y: oy, z: oz } = volume.originMm;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const data = volume.data;
	const minX = ox;
	const maxX = ox + (width - 1) * sx;
	const minY = oy;
	const maxY = oy + (height - 1) * sy;
	const minZ = oz;
	const maxZ = oz + (depth - 1) * sz;
	const spanX = maxX - minX;
	const spanY = maxY - minY;
	const spanZ = maxZ - minZ;

	if (!(spanX >= 20 && spanY >= 16 && spanZ >= 12)) {
		return {
			ok: false,
			code: "TMJ_OUT_OF_FOV",
			reasonRu: "Поле КТ слишком мало для автоматического поиска суставов.",
		};
	}

	const cal = resolveCalibration(volume, options?.calibration);
	const shiftHu = Number.isFinite(cal.shiftOffsetHu) ? cal.shiftOffsetHu : 0;
	const boneThresholdHu =
		options?.boneThresholdHu !== undefined && Number.isFinite(options.boneThresholdHu)
			? options.boneThresholdHu
			: Math.max(240, cal.cancellousBoneThresholdHu);
	const metalSkipHu = Math.max(3200, cal.metalArtifactThresholdHu + 250);

	// Resolve true midsagittal symmetry plane on bilateral FOVs (fallback to bbox center X)
	let midlineXMm = minX + spanX * 0.5;
	if (spanX >= 62) {
		const midlineRes = alignCbctHeadMidline({
			volume,
			maxGridSize: 64,
			skipPitch: true,
			calibration: cal,
		});
		if (midlineRes.ok && midlineRes.midlineXMm > minX + 10 && midlineRes.midlineXMm < maxX - 10) {
			midlineXMm = midlineRes.midlineXMm;
		}
	}

	if (options?.signal?.aborted) {
		return { ok: false, code: "ABORTED", reasonRu: "Автопоиск суставов отменён." };
	}

	// Search upper-posterior sub-volume on a compact coarse grid (<= ~48k cells, RAM-safe)
	const yMinSearch = volume.isFlippedY === true ? minY : minY + spanY * 0.44;
	const yMaxSearch = volume.isFlippedY === true ? minY + spanY * 0.56 : maxY;
	const zMinSearch = minZ + spanZ * 0.4;
	const zMaxSearch = maxZ;

	const gx = clampInt(Math.round(spanX / 1.5) + 1, 16, 48);
	const gy = clampInt(Math.round((yMaxSearch - yMinSearch) / 1.5) + 1, 12, 32);
	const gz = clampInt(Math.round((zMaxSearch - zMinSearch) / 1.5) + 1, 10, 28);
	const stepX = spanX / (gx - 1);
	const stepY = (yMaxSearch - yMinSearch) / (gy - 1);
	const stepZ = (zMaxSearch - zMinSearch) / (gz - 1);
	const gSlice = gx * gy;
	const total = gx * gy * gz;
	const bone = new Uint8Array(total);
	const stepAvgMm = (stepX + stepY + stepZ) / 3;

	for (let z = 0; z < gz; z++) {
		if ((z & 7) === 0 && options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", reasonRu: "Автопоиск суставов отменён." };
		}
		const wz = zMinSearch + z * stepZ;
		const zOff = z * gSlice;
		for (let y = 0; y < gy; y++) {
			const wy = yMinSearch + y * stepY;
			const rowOff = zOff + y * gx;
			for (let x = 0; x < gx; x++) {
				const wx = minX + x * stepX;
				const hu =
					sampleWorldHu(data, width, height, depth, ox, oy, oz, sx, sy, sz, wx, wy, wz) + shiftHu;
				if (hu >= boneThresholdHu && hu < metalSkipHu) {
					bone[rowOff + x] = 1;
				}
			}
		}
	}

	// Erosion-like core filter: keep voxels surrounded by bone on all 6 faces (eliminates thin fossa slabs)
	const core = new Uint8Array(total);
	let coreCount = 0;
	for (let z = 1; z < gz - 1; z++) {
		const zOff = z * gSlice;
		for (let y = 1; y < gy - 1; y++) {
			const rowOff = zOff + y * gx;
			for (let x = 1; x < gx - 1; x++) {
				const idx = rowOff + x;
				if (bone[idx] !== 1) continue;
				const n6 =
					(bone[idx - 1] ?? 0) +
					(bone[idx + 1] ?? 0) +
					(bone[idx - gx] ?? 0) +
					(bone[idx + gx] ?? 0) +
					(bone[idx - gSlice] ?? 0) +
					(bone[idx + gSlice] ?? 0);
				if (n6 >= 5) {
					core[idx] = 1;
					coreCount++;
				}
			}
		}
	}

	// Fall back gently to raw bone when the condyle is very small or coarsely sampled
	const activeMask = coreCount >= 6 ? core : bone;
	const lateralDeadbandMm = options?.allowUnilateralFov
		? Math.min(8, spanX * 0.12)
		: Math.min(TMJ_OBLIQUE_DEFAULTS.lateralCutoffMm, spanX * 0.2);

	const pickBestForSide = (side: TmjObliqueSide): CandidateCluster | null => {
		const visited = new Uint8Array(total);
		const queue = new Int32Array(total);
		let best: CandidateCluster | null = null;

		for (let i = 0; i < total; i++) {
			if (visited[i] === 1 || activeMask[i] !== 1) continue;
			const z0 = Math.floor(i / gSlice);
			const rem0 = i - z0 * gSlice;
			const y0 = Math.floor(rem0 / gx);
			const x0 = rem0 - y0 * gx;
			const wx0 = minX + x0 * stepX;
			if (side === "right" && wx0 > midlineXMm - lateralDeadbandMm) continue;
			if (side === "left" && wx0 < midlineXMm + lateralDeadbandMm) continue;

			let qHead = 0;
			let qTail = 0;
			visited[i] = 1;
			queue[qTail++] = i;

			let count = 0;
			let sumX = 0;
			let sumY = 0;
			let sumZ = 0;
			let bMinX = Number.POSITIVE_INFINITY;
			let bMaxX = Number.NEGATIVE_INFINITY;
			let bMinY = Number.POSITIVE_INFINITY;
			let bMaxY = Number.NEGATIVE_INFINITY;
			let bMinZ = Number.POSITIVE_INFINITY;
			let bMaxZ = Number.NEGATIVE_INFINITY;
			const xs: number[] = [];
			const ys: number[] = [];

			while (qHead < qTail) {
				const cur = queue[qHead++] ?? 0;
				const cz = Math.floor(cur / gSlice);
				const rem = cur - cz * gSlice;
				const cy = Math.floor(rem / gx);
				const cx = rem - cy * gx;
				const wx = minX + cx * stepX;
				const wy = yMinSearch + cy * stepY;
				const wz = zMinSearch + cz * stepZ;

				count++;
				sumX += wx;
				sumY += wy;
				sumZ += wz;
				xs.push(wx);
				ys.push(wy);
				if (wx < bMinX) bMinX = wx;
				if (wx > bMaxX) bMaxX = wx;
				if (wy < bMinY) bMinY = wy;
				if (wy > bMaxY) bMaxY = wy;
				if (wz < bMinZ) bMinZ = wz;
				if (wz > bMaxZ) bMaxZ = wz;

				const tryPush = (nIdx: number, nWx: number): void => {
					if (visited[nIdx] === 1 || activeMask[nIdx] !== 1) return;
					if (side === "right" && nWx > midlineXMm - lateralDeadbandMm) return;
					if (side === "left" && nWx < midlineXMm + lateralDeadbandMm) return;
					visited[nIdx] = 1;
					queue[qTail++] = nIdx;
				};

				if (cx > 0) tryPush(cur - 1, wx - stepX);
				if (cx + 1 < gx) tryPush(cur + 1, wx + stepX);
				if (cy > 0) tryPush(cur - gx, wx);
				if (cy + 1 < gy) tryPush(cur + gx, wx);
				if (cz > 0) tryPush(cur - gSlice, wx);
				if (cz + 1 < gz) tryPush(cur + gSlice, wx);
			}

			if (count < 3) continue;
			const volMm3 = count * stepX * stepY * stepZ;
			if (volMm3 < 20) continue;

			// Compute compactness & core thickness to reject flat thin cranial walls
			const dxSpan = Math.max(stepX, bMaxX - bMinX + stepX);
			const dySpan = Math.max(stepY, bMaxY - bMinY + stepY);
			const dzSpan = Math.max(stepZ, bMaxZ - bMinZ + stepZ);
			const bboxFill = volMm3 / (dxSpan * dySpan * dzSpan);
			const minSpanMm = Math.min(dxSpan, dySpan, dzSpan);
			const score = volMm3 * Math.max(0.25, bboxFill) * Math.min(1.5, minSpanMm / 4.0);
			if (best && score <= best.score) continue;

			const meanX = sumX / count;
			const meanY = sumY / count;
			const meanZ = sumZ / count;

			// 2D axial covariance PCA for long-axis yaw angle (arch.pyd::condyles parity)
			let cxx = 0;
			let cxy = 0;
			let cyy = 0;
			for (let k = 0; k < xs.length; k++) {
				const rx = (xs[k] ?? meanX) - meanX;
				const ry = (ys[k] ?? meanY) - meanY;
				cxx += rx * rx;
				cxy += rx * ry;
				cyy += ry * ry;
			}
			const invN = 1 / count;
			const { eigenvalues, eigenvectors } = jacobiEigenSymmetric3x3([
				cxx * invN,
				cxy * invN,
				0,
				cxy * invN,
				cyy * invN,
				0,
				0,
				0,
				0,
			]);
			const l0 = eigenvalues[0];
			const l1 = eigenvalues[1];
			let axisYawDeg = 0;
			if (l0 > 1e-3 && (l1 <= 1e-6 || l0 / l1 >= 1.25)) {
				const v0 = eigenvectors[0];
				let vx = v0.x;
				let vy = v0.y;
				if (vx < 0) {
					vx = -vx;
					vy = -vy;
				}
				if (Math.abs(vx) > 0.25) {
					axisYawDeg = roundNum(
						clampFloat((Math.atan2(vy, vx) * 180) / Math.PI, TMJ_OBLIQUE_DEFAULTS.minYawDeg, TMJ_OBLIQUE_DEFAULTS.maxYawDeg),
						1,
					);
				}
			}

			best = {
				side,
				centerMm: { x: roundNum(meanX, 1), y: roundNum(meanY, 1), z: roundNum(meanZ, 1) },
				axisYawDeg,
				count,
				maxCoreThicknessMm: roundNum(minSpanMm + (activeMask === core ? 2 * stepAvgMm : 0), 1),
				score,
			};
		}
		return best;
	};

	const rightBest = pickBestForSide("right");
	const leftBest = pickBestForSide("left");

	// Size balance check: if one side is tiny noise (< 35% of stronger side), discard and mirror cleanly
	const maxScore = Math.max(rightBest?.score ?? 0, leftBest?.score ?? 0);
	const rightValid = rightBest && rightBest.score >= maxScore * 0.35 ? rightBest : null;
	const leftValid = leftBest && leftBest.score >= maxScore * 0.35 ? leftBest : null;

	if (!rightValid && !leftValid) {
		return {
			ok: false,
			code: "CONDYLES_NOT_FOUND",
			reasonRu: "Головки мыщелков не найдены автоматически. Выберите их вручную на срезах.",
		};
	}

	const mirrorCandidate = (src: CandidateCluster, targetSide: TmjObliqueSide): TmjDetectedCondyleSide | null => {
		const mx = roundNum(2 * midlineXMm - src.centerMm.x, 1);
		if (mx < minX + 1.0 || mx > maxX - 1.0) return null;
		return {
			side: targetSide,
			centerMm: { x: mx, y: src.centerMm.y, z: src.centerMm.z },
			axisYawDeg: roundNum(-src.axisYawDeg, 1),
			componentVoxels: src.count,
			maxCoreThicknessMm: src.maxCoreThicknessMm,
			isMirrored: true,
		};
	};

	let right: TmjDetectedCondyleSide | null = rightValid
		? {
				side: "right",
				centerMm: rightValid.centerMm,
				axisYawDeg: rightValid.axisYawDeg,
				componentVoxels: rightValid.count,
				maxCoreThicknessMm: rightValid.maxCoreThicknessMm,
				isMirrored: false,
			}
		: null;
	let left: TmjDetectedCondyleSide | null = leftValid
		? {
				side: "left",
				centerMm: leftValid.centerMm,
				axisYawDeg: leftValid.axisYawDeg,
				componentVoxels: leftValid.count,
				maxCoreThicknessMm: leftValid.maxCoreThicknessMm,
				isMirrored: false,
			}
		: null;

	let detectionMessageRu: string;
	if (right && left) {
		detectionMessageRu = "Найдены оба сустава. Проверьте положение и при необходимости поправьте.";
	} else if (rightValid && !left) {
		left = mirrorCandidate(rightValid, "left");
		detectionMessageRu = left
			? "Найдены: правый, левый (зеркально от другого, проверьте). Проверьте и при необходимости поправьте."
			: "Найден правый сустав. Левый не попадает в поле КТ.";
	} else if (leftValid && !right) {
		right = mirrorCandidate(leftValid, "right");
		detectionMessageRu = right
			? "Найдены: левый, правый (зеркально от другого, проверьте). Проверьте и при необходимости поправьте."
			: "Найден левый сустав. Правый не попадает в поле КТ.";
	} else {
		return {
			ok: false,
			code: "CONDYLES_NOT_FOUND",
			reasonRu: "Головки мыщелков не найдены автоматически. Выберите их вручную на срезах.",
		};
	}

	return {
		ok: true,
		right,
		left,
		midlineXMm: roundNum(midlineXMm, 1),
		hasMirrored: Boolean(right?.isMirrored || left?.isMirrored),
		detectionMessageRu,
	};
}
