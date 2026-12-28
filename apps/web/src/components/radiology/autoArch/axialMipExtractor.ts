/**
 * DENTE CRM — CBCT 2D Axial Maximum Intensity Projection (MIP) Slab Engine
 * Pure CT physics: optional working-grid decimation (`maxGridDim`), zero-alloc
 * branchless median-of-9, and structure-aware metal/bracket/implant glare suppression.
 */

import type { Point2D } from "../cbctCaliperNerveMath";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { AxialMIPSlab, CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import {
	applyHuCalibration,
	evaluatePointZOnTiltedPlane,
	type CbctOcclusalPlaneTilt,
} from "@dental/shared/radiology";
import {
	BRACKET_FACTOR,
	computeMetalGlarePenaltyMap,
	detectMetalCoreMask,
	METAL_GLARE_DEFAULT_SIGMA_Z,
} from "../mpr/cbctMetalGlareMath";

/** Bilinearly samples a 2D Float32Array field (e.g. metalGlare2D) in world mm; returns 0 outside bounds. */
export function sampleSlabField2DContinuous(
	field: Float32Array | undefined,
	mip: { width: number; height: number; originMm: Point2D; spacingMm: Point2D },
	worldX: number,
	worldY: number,
): number {
	if (!field || field.length < mip.width * mip.height) return 0;
	const vx = (worldX - mip.originMm.x) / (mip.spacingMm.x || 0.25);
	const vy = (worldY - mip.originMm.y) / (mip.spacingMm.y || 0.25);
	if (vx < 0 || vx > mip.width - 1 || vy < 0 || vy > mip.height - 1) return 0;
	const x0 = Math.floor(vx);
	const y0 = Math.floor(vy);
	const x1 = Math.min(mip.width - 1, x0 + 1);
	const y1 = Math.min(mip.height - 1, y0 + 1);
	const dx = vx - x0;
	const dy = vy - y0;
	const w = mip.width;
	const v00 = field[y0 * w + x0] ?? 0;
	const v10 = field[y0 * w + x1] ?? 0;
	const v01 = field[y1 * w + x0] ?? 0;
	const v11 = field[y1 * w + x1] ?? 0;
	const top = v00 + dx * (v10 - v00);
	const bot = v01 + dx * (v11 - v01);
	return top + dy * (bot - top);
}

/** Returns true if nearest pixel belongs to pre-clipping `rawMetalMask2D`. */
export function sampleRawMetalMask2D(
	mask: Uint8Array | undefined,
	mip: { width: number; height: number; originMm: Point2D; spacingMm: Point2D },
	worldX: number,
	worldY: number,
): boolean {
	if (!mask || mask.length < mip.width * mip.height) return false;
	const vx = Math.round((worldX - mip.originMm.x) / (mip.spacingMm.x || 0.25));
	const vy = Math.round((worldY - mip.originMm.y) / (mip.spacingMm.y || 0.25));
	if (vx < 0 || vx >= mip.width || vy < 0 || vy >= mip.height) return false;
	return (mask[vy * mip.width + vx] ?? 0) !== 0;
}

export interface ExtractAxialMipOptions {
	suppressMetalArtifacts?: boolean | undefined;
	/** Skip 2D Gaussian glare map when caller only needs scalar HU stats. */
	skipGlareMap?: boolean | undefined;
	/** Optional working grid cap (e.g. 256 for ~0.5 mm/px fast arch tracing on large scans). */
	maxGridDim?: number | undefined;
	metalThresholdHu?: number | undefined;
	calibration?: CbctHuCalibrationResult | undefined;
	tiltedPlane?: CbctOcclusalPlaneTilt | undefined;
}

/** Zero-allocation insertion sort + median for small buffers. */
function medianSmall(buf: Float32Array, len: number): number {
	if (len <= 0) return -1000;
	for (let i = 1; i < len; i++) {
		const key = buf[i] ?? 0;
		let j = i - 1;
		while (j >= 0 && (buf[j] ?? 0) > key) {
			buf[j + 1] = buf[j] ?? 0;
			j--;
		}
		buf[j + 1] = key;
	}
	return buf[len >> 1] ?? -1000;
}

/** Branchless 9-element sorting network median (zero allocations). */
function medianOf9InPlace(p: Float32Array): number {
	let a: number;
	let b: number;
	const swap = (i: number, j: number) => {
		a = p[i] ?? 0;
		b = p[j] ?? 0;
		if (a > b) {
			p[i] = b;
			p[j] = a;
		}
	};
	swap(1, 2); swap(4, 5); swap(7, 8);
	swap(0, 1); swap(3, 4); swap(6, 7);
	swap(1, 2); swap(4, 5); swap(7, 8);
	swap(0, 3); swap(5, 8); swap(4, 7);
	swap(3, 6); swap(1, 4); swap(2, 5);
	swap(4, 7); swap(4, 2); swap(6, 4);
	swap(4, 2);
	return p[4] ?? -1000;
}

function median3x3NonMetal(
	data: ArrayLike<number>,
	width: number,
	height: number,
	zOffset: number,
	x: number,
	y: number,
	calibration: CbctHuCalibrationResult | undefined,
	metalThresholdHu: number,
	scratch9: Float32Array,
): number {
	let count = 0;
	const xMin = Math.max(0, x - 1);
	const xMax = Math.min(width - 1, x + 1);
	const yMin = Math.max(0, y - 1);
	const yMax = Math.min(height - 1, y + 1);
	for (let ny = yMin; ny <= yMax; ny++) {
		const row = zOffset + ny * width;
		for (let nx = xMin; nx <= xMax; nx++) {
			const hu = applyHuCalibration(data[row + nx] ?? -1000, calibration);
			if (hu <= metalThresholdHu) scratch9[count++] = hu;
		}
	}
	if (count === 0) return Math.min(2400, metalThresholdHu);
	return medianSmall(scratch9, count);
}

/**
 * Classifies connected 2D metallic components by physical equivalent radius & area (mm²):
 * - Pinpoint components scaled by `BRACKET_FACTOR` (`areaMm2 * BRACKET_FACTOR <= 2.5 mm²`,
 *   e.g. orthodontic brackets/thin posts) are excluded from the macro Gaussian halo so
 *   12–16 brackets never wash out the alveolar arch.
 * - Macro components derive their glare radius continuously from equivalent radius
 *   `rEq = sqrt(areaMm2 / PI)` (clamped to `[3.0, 9.0]` mm) — zero hardcoded bridge/implant pair.
 */
function buildStructureAwareGlareSource(
	rawMetalMask2D: Uint8Array,
	width: number,
	height: number,
	pixelAreaMm2: number,
): { readonly sourceMask: Uint8Array; readonly hasMacroMetal: boolean; readonly sigmaPhysMm: number } {
	const total = width * height;
	const visited = new Uint8Array(total);
	const sourceMask = new Uint8Array(total);
	const queue = new Int32Array(Math.min(total, 65536));
	const compIndices: number[] = [];
	const maxMacroThresholdMm2 = 2.5;
	let hasMacroMetal = false;
	let weightedRadiusSum = 0;
	let areaWeightSum = 0;

	for (let i = 0; i < total; i++) {
		if ((rawMetalMask2D[i] ?? 0) === 0 || (visited[i] ?? 0) !== 0) continue;
		visited[i] = 1;
		compIndices.length = 0;
		let head = 0;
		let tail = 0;
		queue[tail++] = i;
		compIndices.push(i);
		let overflowed = false;

		while (head < tail) {
			const cur = queue[head++] ?? 0;
			const cx = cur % width;
			const cy = (cur - cx) / width;
			const push = (nx: number, ny: number) => {
				const nIdx = ny * width + nx;
				if ((rawMetalMask2D[nIdx] ?? 0) !== 0 && (visited[nIdx] ?? 0) === 0) {
					visited[nIdx] = 1;
					compIndices.push(nIdx);
					if (tail < queue.length) {
						queue[tail++] = nIdx;
					} else {
						overflowed = true;
					}
				}
			};
			if (cx > 0) push(cx - 1, cy);
			if (cx + 1 < width) push(cx + 1, cy);
			if (cy > 0) push(cx, cy - 1);
			if (cy + 1 < height) push(cx, cy + 1);
		}

		const areaMm2 = compIndices.length * pixelAreaMm2;
		if (overflowed || areaMm2 * BRACKET_FACTOR > maxMacroThresholdMm2) {
			hasMacroMetal = true;
			const rEqMm = Math.sqrt(areaMm2 / Math.PI);
			weightedRadiusSum += rEqMm * areaMm2;
			areaWeightSum += areaMm2;
			for (let k = 0; k < compIndices.length; k++) {
				const idx = compIndices[k];
				if (idx !== undefined) sourceMask[idx] = 1;
			}
		}
	}

	const meanEqRadiusMm = areaWeightSum > 0 ? weightedRadiusSum / areaWeightSum : 2.5;
	const sigmaPhysMm = Math.max(3.0, Math.min(9.0, meanEqRadiusMm * 2.3));
	return { sourceMask, hasMacroMetal, sigmaPhysMm };
}

/**
 * Non-destructive display-only enclosed metal void repair for CT/CBCT axial & coronal slices.
 * - Repairs ONLY 4-connected low-HU components (`hu < 1200`, `1 <= area <= 6`) strictly interior
 *   (`touchesEdge === false`) whose unique 8-connected 1-ring satisfies:
 *     * `>= 75%` neighbors `>= 2000 HU`
 *     * `>= 50%` neighbors `>= pinholeMetalHu` (`max(2600, metalThresholdHu)`)
 *     * `max >= 3000 HU`
 * - Replaces void pixels with the median of surrounding `>= pinholeMetalHu` neighbors (capped
 *   at `max(3200, pinholeMetalHu)` so filled spots blend smoothly without highlight overshoot).
 * - Leaves occlusal air gaps, labial/lingual vestibules, edge ripples (`MdMdM`), bright crowns,
 *   pulp chambers (`<= 2150 HU`), root canals, caries margins, and clean air sinuses untouched.
 */
export function repairDisplayPhotonStarvation(
	data: Float32Array,
	width: number,
	height: number,
	_spacingX: number,
	_spacingY: number,
	metalThresholdHu = 2600,
): { readonly repaired: Float32Array; readonly repairedCount: number; readonly pinholesRepaired: number } {
	const repaired = new Float32Array(data);
	const total = width * height;
	if (width < 3 || height < 3 || data.length < total) {
		return { repaired, repairedCount: 0, pinholesRepaired: 0 };
	}

	const maxVoidArea = 6;
	const voidCutoffHu = 1200;
	const denseFloorHu = 2000;
	const pinholeMetalHu = Math.max(2600, metalThresholdHu);
	const requiredPeakHu = 3000;
	const fillCeilHu = Math.max(3200, pinholeMetalHu);

	const visited = new Uint8Array(total);
	const queue = new Int32Array(total);
	const compIndices = new Int32Array(maxVoidArea);
	const ringIndices = new Int32Array(48);
	const denseNbScratch = new Float32Array(48);
	let pinholesRepaired = 0;

	for (let i = 0; i < total; i++) {
		if ((visited[i] ?? 0) !== 0) continue;
		const startVal = data[i] ?? -1000;
		if (!Number.isFinite(startVal) || startVal >= voidCutoffHu) continue;

		visited[i] = 1;
		let head = 0;
		let tail = 0;
		let compLen = 0;
		let tooLarge = false;
		let touchesEdge = false;
		queue[tail++] = i;
		compIndices[compLen++] = i;

		while (head < tail) {
			const cur = queue[head++] ?? 0;
			const cx = cur % width;
			const cy = (cur - cx) / width;
			if (cx === 0 || cy === 0 || cx === width - 1 || cy === height - 1) {
				touchesEdge = true;
			}
			const push = (nx: number, ny: number) => {
				const nIdx = ny * width + nx;
				if ((visited[nIdx] ?? 0) !== 0) return;
				const nv = data[nIdx] ?? -1000;
				if (!Number.isFinite(nv) || nv >= voidCutoffHu) return;
				visited[nIdx] = 1;
				queue[tail++] = nIdx;
				if (!tooLarge) {
					if (compLen < maxVoidArea) {
						compIndices[compLen++] = nIdx;
					} else {
						tooLarge = true;
					}
				}
			};
			if (cx > 0) push(cx - 1, cy);
			if (cx + 1 < width) push(cx + 1, cy);
			if (cy > 0) push(cx, cy - 1);
			if (cy + 1 < height) push(cx, cy + 1);
		}

		if (tooLarge || touchesEdge || compLen < 1) continue;

		// Collect unique 8-connected 1-ring neighbors around the component (read strictly from `data`).
		let ringLen = 0;
		for (let k = 0; k < compLen; k++) {
			const ci = compIndices[k] ?? 0;
			const cx = ci % width;
			const cy = (ci - cx) / width;
			for (let dy = -1; dy <= 1; dy++) {
				const ny = cy + dy;
				if (ny < 0 || ny >= height) continue;
				const rowOff = ny * width;
				for (let dx = -1; dx <= 1; dx++) {
					if (dx === 0 && dy === 0) continue;
					const nx = cx + dx;
					if (nx < 0 || nx >= width) continue;
					const nIdx = rowOff + nx;
					let inComp = false;
					for (let m = 0; m < compLen; m++) {
						if (compIndices[m] === nIdx) {
							inComp = true;
							break;
						}
					}
					if (inComp) continue;
					let seen = false;
					for (let r = 0; r < ringLen; r++) {
						if (ringIndices[r] === nIdx) {
							seen = true;
							break;
						}
					}
					if (!seen && ringLen < ringIndices.length) {
						ringIndices[ringLen++] = nIdx;
					}
				}
			}
		}

		if (ringLen === 0) continue;
		let denseCount = 0;
		let metalCount = 0;
		let ringMax = -Infinity;
		for (let r = 0; r < ringLen; r++) {
			const nv = data[ringIndices[r] ?? 0] ?? -1000;
			if (!Number.isFinite(nv)) continue;
			if (nv > ringMax) ringMax = nv;
			if (nv >= denseFloorHu) denseCount++;
			if (nv >= pinholeMetalHu) {
				denseNbScratch[metalCount++] = nv;
			}
		}

		if (
			ringMax < requiredPeakHu ||
			denseCount * 4 < ringLen * 3 ||
			metalCount * 2 < ringLen ||
			metalCount === 0
		) {
			continue;
		}

		const fillHu = Math.min(fillCeilHu, medianSmall(denseNbScratch, metalCount));
		for (let k = 0; k < compLen; k++) {
			repaired[compIndices[k] ?? 0] = fillHu;
		}
		pinholesRepaired += compLen;
	}

	return { repaired, repairedCount: 0, pinholesRepaired };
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
 * with optional working-grid decimation, pre-MIP metal suppression, zero-alloc median-of-9,
 * and structure-aware glare attenuation (separating pinpoint brackets from implants/bridges).
 */
export function extractAxialMIPSlab(
	volume: CbctVoxelVolume,
	centerZMm: number,
	thicknessMm = 1.0,
	mode: "mip" | "average" | "single" | "p75" = thicknessMm <= 2.0 ? "average" : "mip",
	options?: ExtractAxialMipOptions,
): AxialMIPSlab {
	const srcW = volume.dimensions?.width ?? 64;
	const srcH = volume.dimensions?.height ?? 64;
	const depth = volume.dimensions?.depth ?? 32;
	const srcSx = volume.spacingMm?.x ?? 0.25;
	const srcSy = volume.spacingMm?.y ?? 0.25;
	const originMm: Point2D = { x: volume.originMm?.x ?? 0, y: volume.originMm?.y ?? 0 };

	const maxDimOpt = options?.maxGridDim;
	const stride =
		maxDimOpt !== undefined && maxDimOpt >= 64 && Math.max(srcW, srcH) > maxDimOpt
			? Math.max(1, Math.ceil(Math.max(srcW, srcH) / maxDimOpt))
			: 1;
	const outW = stride === 1 ? srcW : Math.floor((srcW - 1) / stride) + 1;
	const outH = stride === 1 ? srcH : Math.floor((srcH - 1) / stride) + 1;
	const spacingMm: Point2D = { x: srcSx * stride, y: srcSy * stride };
	const outTotal = outW * outH;
	const mipBuffer = new Float32Array(outTotal).fill(-1000);

	if (!volume || !volume.data || volume.isDisposed || depth <= 0) {
		return { data: mipBuffer, width: outW, height: outH, originMm, spacingMm, centerZMm, thicknessMm, mode };
	}

	const calOpt = options?.calibration;
	const explicitSuppress = options?.suppressMetalArtifacts;
	const suppressMetal = explicitSuppress !== false;
	const calibratedMetalHu = calOpt?.metalArtifactThresholdHu;
	const metalThresholdHu =
		options?.metalThresholdHu ??
		(explicitSuppress === true
			? (calibratedMetalHu ?? 2800)
			: Math.max(3500, calibratedMetalHu !== undefined ? calibratedMetalHu + 700 : 3500));
	const maxClipHu = explicitSuppress === true ? metalThresholdHu : 3500;
	const residualStreakFloorHu =
		explicitSuppress === true ? metalThresholdHu * 0.9 : metalThresholdHu * 0.98;
	const rawMetalCoreDetectHu = Math.max(3350, (calibratedMetalHu ?? 2800) + 550);
	const rawMetalMask2D = suppressMetal ? new Uint8Array(outTotal) : undefined;
	let hasMetalCores = false;
	let hasResidualHigh = false;

	const originZ = volume.originMm.z;
	const spacingZ = volume.spacingMm.z || 0.25;
	const totalSliceVoxels = srcW * srcH;
	const data = volume.data;
	const halfThick = thicknessMm / 2.0;
	const tilted = options?.tiltedPlane;
	const scratch9 = new Float32Array(9);
	const colScratch = new Float32Array(64);

	const flatZMin = Math.floor((centerZMm - halfThick - originZ) / spacingZ);
	const flatZMax = Math.ceil((centerZMm + halfThick - originZ) / spacingZ);
	const zMinConst = Math.max(0, Math.min(depth - 1, Math.min(flatZMin, flatZMax)));
	const zMaxConst = Math.max(0, Math.min(depth - 1, Math.max(flatZMin, flatZMax)));
	const zClosestConst = Math.max(0, Math.min(depth - 1, Math.round((centerZMm - originZ) / spacingZ)));

	for (let oy = 0; oy < outH; oy++) {
		const y = oy * stride;
		const srcRowOffset = y * srcW;
		const outRowOffset = oy * outW;
		const yMm = originMm.y + y * srcSy;
		for (let ox = 0; ox < outW; ox++) {
			const x = ox * stride;
			let zMinIdx = zMinConst;
			let zMaxIdx = zMaxConst;
			let zClosest = zClosestConst;

			if (tilted && tilted.isCorrected) {
				const localZ = evaluatePointZOnTiltedPlane(tilted, originMm.x + x * srcSx, yMm);
				const zA = Math.floor((localZ - halfThick - originZ) / spacingZ);
				const zB = Math.ceil((localZ + halfThick - originZ) / spacingZ);
				zMinIdx = Math.max(0, Math.min(depth - 1, Math.min(zA, zB)));
				zMaxIdx = Math.max(0, Math.min(depth - 1, Math.max(zA, zB)));
				zClosest = Math.max(0, Math.min(depth - 1, Math.round((localZ - originZ) / spacingZ)));
			}

			const outIdx = outRowOffset + ox;
			const readVoxel = (zIdx: number): number => {
				const zOffset = zIdx * totalSliceVoxels;
				const raw = applyHuCalibration(data[zOffset + srcRowOffset + x] ?? -1000, calOpt);
				if (suppressMetal && raw > rawMetalCoreDetectHu && rawMetalMask2D) {
					rawMetalMask2D[outIdx] = 1;
					hasMetalCores = true;
				}
				if (suppressMetal && raw > metalThresholdHu) {
					return median3x3NonMetal(data, srcW, srcH, zOffset, x, y, calOpt, metalThresholdHu, scratch9);
				}
				return raw;
			};

			let valHU = -32768;
			if (mode === "single") {
				valHU = readVoxel(zClosest);
			} else if (mode === "average") {
				let sumHU = 0;
				let count = 0;
				for (let z = zMinIdx; z <= zMaxIdx; z++) {
					sumHU += readVoxel(z);
					count++;
				}
				valHU = count > 0 ? sumHU / count : -1000;
			} else if (mode === "p75") {
				const zSpan = Math.max(1, zMaxIdx - zMinIdx + 1);
				const zStep = Math.max(1, Math.ceil(zSpan / colScratch.length));
				let nCol = 0;
				for (let z = zMinIdx; z <= zMaxIdx && nCol < colScratch.length; z += zStep) {
					colScratch[nCol++] = readVoxel(z);
				}
				if (nCol <= 0) {
					valHU = -1000;
				} else {
					for (let a = 1; a < nCol; a++) {
						const key = colScratch[a] ?? -1000;
						let b = a - 1;
						while (b >= 0 && (colScratch[b] ?? -1000) > key) {
							colScratch[b + 1] = colScratch[b] ?? -1000;
							b--;
						}
						colScratch[b + 1] = key;
					}
					valHU = colScratch[Math.min(nCol - 1, Math.floor(nCol * 0.75))] ?? -1000;
				}
			} else {
				let maxHU = -32768;
				for (let z = zMinIdx; z <= zMaxIdx; z++) {
					const hu = readVoxel(z);
					if (hu > maxHU) maxHU = hu;
				}
				valHU = maxHU;
			}

			const finalHU = valHU > maxClipHu ? maxClipHu : valHU < -1000 ? -1000 : valHU;
			if (finalHU >= residualStreakFloorHu) hasResidualHigh = true;
			mipBuffer[outIdx] = finalHU;
		}
	}

	let metalGlare2D: Float32Array | undefined;
	if (suppressMetal && (hasResidualHigh || (hasMetalCores && !options?.skipGlareMap))) {
		const copy = new Float32Array(mipBuffer);
		if (hasResidualHigh) {
			for (let y = 1; y < outH - 1; y++) {
				const row = y * outW;
				for (let x = 1; x < outW - 1; x++) {
					const c = copy[row + x] ?? -1000;
					if (c >= residualStreakFloorHu) {
						scratch9[0] = copy[(y - 1) * outW + (x - 1)] ?? c;
						scratch9[1] = copy[(y - 1) * outW + x] ?? c;
						scratch9[2] = copy[(y - 1) * outW + (x + 1)] ?? c;
						scratch9[3] = copy[row + (x - 1)] ?? c;
						scratch9[4] = c;
						scratch9[5] = copy[row + (x + 1)] ?? c;
						scratch9[6] = copy[(y + 1) * outW + (x - 1)] ?? c;
						scratch9[7] = copy[(y + 1) * outW + x] ?? c;
						scratch9[8] = copy[(y + 1) * outW + (x + 1)] ?? c;
						const med = medianOf9InPlace(scratch9);
						mipBuffer[row + x] = Math.min(med, maxClipHu);
					}
				}
			}
		}

		if (hasMetalCores && rawMetalMask2D && !options?.skipGlareMap) {
			const pixelAreaMm2 = Math.max(0.01, spacingMm.x * spacingMm.y);
			const { sourceMask, hasMacroMetal, sigmaPhysMm } = buildStructureAwareGlareSource(
				rawMetalMask2D,
				outW,
				outH,
				pixelAreaMm2,
			);
			if (hasMacroMetal) {
				const avgSpacing = Math.max(0.12, (spacingMm.x + spacingMm.y) * 0.5);
				const coarseK = outTotal > 200_000 ? 4 : outTotal > 48_000 ? 2 : 1;
				const sigmaVox = Math.max(3, Math.min(coarseK * 20, sigmaPhysMm / avgSpacing));
				// True 3D slab glare map via SSOT `detectMetalCoreMask` (opening+dilation) + `computeMetalGlarePenaltyMap` (`sigmaZ = 2.0`),
				// bounded to <= 9 Z slices at working resolution (< 1.2 MB RAM) when slab spans multiple slices.
				const zSpanCount = zMaxConst - zMinConst + 1;
				let glareMap: ReturnType<typeof computeMetalGlarePenaltyMap> = null;
				if (zSpanCount >= 3 && outTotal * Math.min(9, zSpanCount) <= 1_000_000) {
					const slabD = Math.min(9, zSpanCount);
					const slabArr = new Float32Array(outTotal * slabD);
					const useTilt3D = Boolean(tilted && tilted.isCorrected);
					const zStep3D = zSpanCount > 1 ? (zSpanCount - 1) / Math.max(1, slabD - 1) : 1;
					const midZOff = (slabD - 1) * 0.5;
					const dzMmStep = thicknessMm / Math.max(1, slabD - 1);
					for (let oy = 0; oy < outH; oy++) {
						const yMm = originMm.y + oy * stride * srcSy;
						const srcRowBase = oy * stride * srcW;
						const dstRow = oy * outW;
						for (let ox = 0; ox < outW; ox++) {
							const localCenterZ = useTilt3D && tilted
								? evaluatePointZOnTiltedPlane(tilted, originMm.x + ox * stride * srcSx, yMm)
								: centerZMm;
							for (let sz = 0; sz < slabD; sz++) {
								const zIdx = useTilt3D
									? Math.min(depth - 1, Math.max(0, Math.round((localCenterZ + (sz - midZOff) * dzMmStep - originZ) / spacingZ)))
									: Math.min(depth - 1, Math.max(0, Math.round(zMinConst + sz * zStep3D)));
								slabArr[sz * outTotal + dstRow + ox] = applyHuCalibration(data[zIdx * totalSliceVoxels + srcRowBase + ox * stride] ?? -1000, calOpt);
							}
						}
					}
					const mask3D = detectMetalCoreMask(slabArr, { width: outW, height: outH, depth: slabD }, {
						metalThreshold: rawMetalCoreDetectHu,
						openIterations: 1,
						dilateIterations: 2,
						dilateCandidateThreshold: calibratedMetalHu ?? 2800,
						maxVoxels: 1_000_000,
					});
					if (mask3D) {
						// Exclude pinpoint brackets from 3D glare source by intersecting with `sourceMask`
						for (let sz = 0; sz < slabD; sz++) {
							const zOffDst = sz * outTotal;
							for (let i = 0; i < outTotal; i++) {
								if ((sourceMask[i] ?? 0) === 0) mask3D[zOffDst + i] = 0;
							}
						}
						glareMap = computeMetalGlarePenaltyMap(
							mask3D,
							{ width: outW, height: outH, depth: slabD },
							mask3D,
							{
								downsampleFactor: coarseK,
								sigmaZ: METAL_GLARE_DEFAULT_SIGMA_Z,
								sigmaXY: sigmaVox,
								glareFactor: 1.0,
								sampleScale: 1.0,
								maxVoxels: 1_000_000,
							},
						);
					}
				}
				if (!glareMap || !glareMap.hasMetal) {
					glareMap = computeMetalGlarePenaltyMap(
						sourceMask,
						{ width: outW, height: outH, depth: 1 },
						sourceMask,
						{
							downsampleFactor: coarseK,
							sigmaZ: 0,
							sigmaXY: sigmaVox,
							glareFactor: 1.0,
							sampleScale: 1.0,
						},
					);
				}
				if (glareMap && glareMap.hasMetal) {
					metalGlare2D = new Float32Array(outTotal);
					const peak = Math.max(1e-4, glareMap.peakRawValue);
					const invPeak = 1 / peak;
					const streakStepPx = Math.max(1, Math.round(1.5 / avgSpacing));
					const wideStepPx = Math.max(streakStepPx + 2, Math.round(3.5 / avgSpacing));
					const wideRingScratch = new Float32Array(12);
					const wideDirs: ReadonlyArray<readonly [number, number]> = [
						[1, 0], [0.866, 0.5], [0.5, 0.866], [0, 1],
						[-0.5, 0.866], [-0.866, 0.5], [-1, 0], [-0.866, -0.5],
						[-0.5, -0.866], [0, -1], [0.5, -0.866], [0.866, -0.5],
					];
					const centerGlareZ = (glareMap.sourceDepth - 1) * 0.5;
					copy.set(mipBuffer);
					const boneFloorGuard = Math.max(260, calOpt?.cancellousBoneThresholdHu ?? 300);
					const brightStreakFloor = Math.max(
						950,
						Math.round((calOpt?.corticalBoneThresholdHu ?? 650) * 1.65),
					);
					for (let y = 0; y < outH; y++) {
						const row = y * outW;
						for (let x = 0; x < outW; x++) {
							const gNorm = Math.min(1, glareMap.sampleAt(x, y, centerGlareZ) * invPeak);
							metalGlare2D[row + x] = gNorm;
							if (gNorm < 0.05) continue;
							const curHu = copy[row + x] ?? -1000;
							const isThinBrightStreak = curHu >= brightStreakFloor && curHu <= maxClipHu;
							const isThinDarkDropout = curHu <= -350;
							if (!isThinBrightStreak && !isThinDarkDropout) continue;
							let nCount = 0;
							for (let dy = -1; dy <= 1; dy++) {
								const ny = y + dy * streakStepPx;
								if (ny < 0 || ny >= outH) continue;
								for (let dx = -1; dx <= 1; dx++) {
									if (dx === 0 && dy === 0) continue;
									const nx = x + dx * streakStepPx;
									if (nx < 0 || nx >= outW) continue;
									const nIdx = ny * outW + nx;
									if ((rawMetalMask2D[nIdx] ?? 0) !== 0) continue;
									scratch9[nCount++] = copy[nIdx] ?? -1000;
								}
							}
							let suppressed = false;
							if (nCount >= 4) {
								const ringMed = medianSmall(scratch9, nCount);
								const ringP25 = scratch9[Math.floor(nCount * 0.25)] ?? ringMed;
								if (
									isThinBrightStreak &&
									ringMed > -250 &&
									ringP25 < boneFloorGuard &&
									ringMed < curHu - 400
								) {
									mipBuffer[row + x] = ringMed;
									suppressed = true;
								} else if (isThinDarkDropout && ringMed > 100) {
									mipBuffer[row + x] = ringMed;
									suppressed = true;
								}
							}
							// Wide starburst suppression (3.5 mm 12-direction ring): eliminates multi-pixel
							// bright beam-hardening fans where the tight 1.5 mm ring sits entirely inside the ray.
							if (!suppressed && isThinBrightStreak && gNorm >= 0.08) {
								let wCount = 0;
								for (let dIdx = 0; dIdx < wideDirs.length; dIdx++) {
									const dir = wideDirs[dIdx];
									if (!dir) continue;
									const nx = Math.round(x + dir[0] * wideStepPx);
									const ny = Math.round(y + dir[1] * wideStepPx);
									if (nx < 0 || nx >= outW || ny < 0 || ny >= outH) continue;
									const nIdx = ny * outW + nx;
									if ((rawMetalMask2D[nIdx] ?? 0) !== 0) continue;
									wideRingScratch[wCount++] = copy[nIdx] ?? -1000;
								}
								if (wCount >= 6) {
									for (let a = 1; a < wCount; a++) {
										const key = wideRingScratch[a] ?? -1000;
										let b = a - 1;
										while (b >= 0 && (wideRingScratch[b] ?? -1000) > key) {
											wideRingScratch[b + 1] = wideRingScratch[b] ?? -1000;
											b--;
										}
										wideRingScratch[b + 1] = key;
									}
									const wP25 = wideRingScratch[Math.floor(wCount * 0.25)] ?? -1000;
									const wMed = wideRingScratch[wCount >> 1] ?? -1000;
									if (wMed > -250 && wP25 < boneFloorGuard && wMed < curHu - 280) {
										mipBuffer[row + x] = wMed;
									}
								}
							}
						}
					}
				}
			}
		}
	}

	return {
		data: mipBuffer,
		width: outW,
		height: outH,
		originMm,
		spacingMm,
		centerZMm,
		thicknessMm,
		mode,
		...(hasMetalCores && rawMetalMask2D ? { rawMetalMask2D } : {}),
		...(metalGlare2D ? { metalGlare2D } : {}),
		...(hasMetalCores ? { hasMetalCores: true } : {}),
	};
}
