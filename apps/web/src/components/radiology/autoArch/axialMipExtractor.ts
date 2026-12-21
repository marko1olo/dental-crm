/**
 * DENTE CRM — CBCT 2D Axial Maximum Intensity Projection (MIP) Slab Engine
 * Standards: DICOM Part 3, Misch CE, Mandate 8b (<= 120 lines).
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { AxialMIPSlab, CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import {
	evaluatePointZOnTiltedPlane,
	type CbctOcclusalPlaneTilt,
} from "@dental/shared/radiology";

export interface ExtractAxialMipOptions {
	suppressMetalArtifacts?: boolean;
	metalThresholdHu?: number;
	calibration?: CbctHuCalibrationResult;
	tiltedPlane?: CbctOcclusalPlaneTilt;
}

function median3x3NonMetal(
	data: ArrayLike<number>,
	width: number,
	height: number,
	zOffset: number,
	x: number,
	y: number,
	shiftOffsetHu: number,
	metalThresholdHu: number,
): number {
	const vals: number[] = [];
	const xMin = Math.max(0, x - 1);
	const xMax = Math.min(width - 1, x + 1);
	const yMin = Math.max(0, y - 1);
	const yMax = Math.min(height - 1, y + 1);
	for (let ny = yMin; ny <= yMax; ny++) {
		const row = zOffset + ny * width;
		for (let nx = xMin; nx <= xMax; nx++) {
			const hu = (data[row + nx] ?? -1000) + shiftOffsetHu;
			if (hu <= metalThresholdHu) vals.push(hu);
		}
	}
	if (vals.length === 0) return Math.min(2400, metalThresholdHu);
	vals.sort((a, b) => a - b);
	return vals[Math.floor(vals.length / 2)] ?? Math.min(2400, metalThresholdHu);
}

/** Bilinearly samples HU density from 2D Axial MIP slab given world coordinates in physical mm. */
export function sampleMipHUContinuous(
	mip: AxialMIPSlab | { data: Float32Array; width: number; height: number; originMm: Point2D; spacingMm: Point2D },
	worldX: number,
	worldY: number,
): number {
	const vx = (worldX - mip.originMm.x) / (mip.spacingMm.x || 0.25);
	const vy = (worldY - mip.originMm.y) / (mip.spacingMm.y || 0.25);
	if (vx < 0 || vx > mip.width - 1 || vy < 0 || vy > mip.height - 1) return -1000;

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
 * Extracts a 2D Axial MIP slab centered around `centerZMm` (or `options.tiltedPlane`)
 * with optional pre-MIP >2800 HU metal suppression + 3x3 median filter.
 */
export function extractAxialMIPSlab(
	volume: CbctVoxelVolume,
	centerZMm: number,
	thicknessMm = 1.0,
	mode: "mip" | "average" | "single" = thicknessMm <= 2.0 ? "average" : "mip",
	options?: ExtractAxialMipOptions,
): AxialMIPSlab {
	const width = volume.dimensions?.width ?? 64;
	const height = volume.dimensions?.height ?? 64;
	const depth = volume.dimensions?.depth ?? 32;
	const originMm: Point2D = { x: volume.originMm?.x ?? 0, y: volume.originMm?.y ?? 0 };
	const spacingMm: Point2D = { x: volume.spacingMm?.x ?? 0.25, y: volume.spacingMm?.y ?? 0.25 };
	const mipBuffer = new Float32Array(width * height).fill(-1000);

	if (!volume || !volume.data || volume.isDisposed || depth <= 0) {
		return { data: mipBuffer, width, height, originMm, spacingMm, centerZMm, thicknessMm, mode };
	}

	const shiftOffsetHu = options?.calibration?.shiftOffsetHu ?? 0;
	const explicitSuppress = options?.suppressMetalArtifacts;
	const suppressMetal = explicitSuppress !== false;
	// Implicit default suppresses true metal/titanium spikes (>3500 HU) without wiping dense tooth enamel (2800-3200 HU);
	// explicit suppressMetalArtifacts:true or metalThresholdHu uses the tighter threshold requested by the caller.
	const calibratedMetalHu = options?.calibration?.metalArtifactThresholdHu;
	const metalThresholdHu =
		options?.metalThresholdHu ??
		(explicitSuppress === true
			? (calibratedMetalHu ?? 2800)
			: Math.max(3500, calibratedMetalHu !== undefined ? calibratedMetalHu + 700 : 3500));
	const maxClipHu = explicitSuppress === true ? metalThresholdHu : 3500;
	const residualStreakFloorHu =
		explicitSuppress === true ? metalThresholdHu * 0.9 : metalThresholdHu * 0.98;

	const originZ = volume.originMm.z;
	const spacingZ = volume.spacingMm.z || 0.25;
	const totalSliceVoxels = width * height;
	const data = volume.data;
	const halfThick = thicknessMm / 2.0;
	const tilted = options?.tiltedPlane;

	const flatZMin = Math.floor((centerZMm - halfThick - originZ) / spacingZ);
	const flatZMax = Math.ceil((centerZMm + halfThick - originZ) / spacingZ);
	const zMinConst = Math.max(0, Math.min(depth - 1, Math.min(flatZMin, flatZMax)));
	const zMaxConst = Math.max(0, Math.min(depth - 1, Math.max(flatZMin, flatZMax)));
	const zClosestConst = Math.max(0, Math.min(depth - 1, Math.round((centerZMm - originZ) / spacingZ)));

	for (let y = 0; y < height; y++) {
		const rowOffset = y * width;
		const yMm = originMm.y + y * spacingMm.y;
		for (let x = 0; x < width; x++) {
			let zMinIdx = zMinConst;
			let zMaxIdx = zMaxConst;
			let zClosest = zClosestConst;

			if (tilted && tilted.isCorrected) {
				const localZ = evaluatePointZOnTiltedPlane(tilted, originMm.x + x * spacingMm.x, yMm);
				const zA = Math.floor((localZ - halfThick - originZ) / spacingZ);
				const zB = Math.ceil((localZ + halfThick - originZ) / spacingZ);
				zMinIdx = Math.max(0, Math.min(depth - 1, Math.min(zA, zB)));
				zMaxIdx = Math.max(0, Math.min(depth - 1, Math.max(zA, zB)));
				zClosest = Math.max(0, Math.min(depth - 1, Math.round((localZ - originZ) / spacingZ)));
			}

			const readVoxel = (zIdx: number): number => {
				const zOffset = zIdx * totalSliceVoxels;
				const raw = (data[zOffset + rowOffset + x] ?? -1000) + shiftOffsetHu;
				if (suppressMetal && raw > metalThresholdHu) {
					return median3x3NonMetal(data, width, height, zOffset, x, y, shiftOffsetHu, metalThresholdHu);
				}
				return raw;
			};

			let valHU = -32768;
			if (mode === "single") {
				valHU = readVoxel(zClosest);
			} else if (mode === "average") {
				let sumHU = 0, count = 0;
				for (let z = zMinIdx; z <= zMaxIdx; z++) {
					sumHU += readVoxel(z);
					count++;
				}
				valHU = count > 0 ? sumHU / count : -1000;
			} else {
				let maxHU = -32768;
				for (let z = zMinIdx; z <= zMaxIdx; z++) {
					const hu = readVoxel(z);
					if (hu > maxHU) maxHU = hu;
				}
				valHU = maxHU;
			}

			const finalHU = valHU > maxClipHu ? maxClipHu : valHU < -1000 ? -1000 : valHU;
			mipBuffer[rowOffset + x] = finalHU;
		}
	}

	// Extra 3x3 median pass on any residual high-intensity streak pixels when metal suppression is enabled
	if (suppressMetal) {
		const copy = new Float32Array(mipBuffer);
		for (let y = 1; y < height - 1; y++) {
			const row = y * width;
			for (let x = 1; x < width - 1; x++) {
				const c = copy[row + x] ?? -1000;
				if (c >= residualStreakFloorHu) {
					const neighbors = [
						copy[(y - 1) * width + (x - 1)] ?? c, copy[(y - 1) * width + x] ?? c, copy[(y - 1) * width + (x + 1)] ?? c,
						copy[row + (x - 1)] ?? c, c, copy[row + (x + 1)] ?? c,
						copy[(y + 1) * width + (x - 1)] ?? c, copy[(y + 1) * width + x] ?? c, copy[(y + 1) * width + (x + 1)] ?? c,
					].sort((a, b) => a - b);
					mipBuffer[row + x] = Math.min(neighbors[4] ?? c, maxClipHu);
				}
			}
		}
	}

	return { data: mipBuffer, width, height, originMm, spacingMm, centerZMm, thicknessMm, mode };
}
