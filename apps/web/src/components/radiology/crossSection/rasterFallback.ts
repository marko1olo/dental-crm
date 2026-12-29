import { huToLutIndex } from "../cbctLutMath";
import type { CbctVoxelVolume, SlabProjectionMode } from "../cbctMprMath";
import { computeSlabRaySumHU, sampleVoxelTrilinearHU } from "../cbctMprMath";
import type { CrossSectionAffineBasis } from "./types";

export interface RasterizeOptions {
	readonly volume: CbctVoxelVolume;
	readonly basis: CrossSectionAffineBasis;
	readonly lut: Uint8ClampedArray | Uint8Array;
	readonly pixelData: Uint8ClampedArray;
	readonly rawHuData?: Int16Array | undefined;
	readonly slabMode?: SlabProjectionMode | undefined;
	readonly slabThicknessMm?: number | undefined;
}

const SLAB_SAMPLE_COUNT = 5;

export function rasterizeCrossSectionSoftware(options: RasterizeOptions): void {
	const { volume, basis, lut, pixelData, rawHuData, slabMode = "single", slabThicknessMm = 0 } = options;
	const { widthPx, heightPx, vox00, stepVoxU, stepVoxVz, unitTangent } = basis;

	const stepUx = stepVoxU.x;
	const stepUy = stepVoxU.y;
	const startX = vox00.x;
	const startY = vox00.y;
	const startZ = vox00.z;

	const useSlab = slabMode !== "single" && Number.isFinite(slabThicknessMm) && slabThicknessMm > 0.5;
	if (!useSlab) {
		for (let y = 0; y < heightPx; y++) {
			const curZ = startZ + y * stepVoxVz;
			const rowIdx = y * widthPx * 4;
			const huRowIdx = y * widthPx;

			for (let x = 0; x < widthPx; x++) {
				const curX = startX + x * stepUx;
				const curY = startY + x * stepUy;

				const hu = sampleVoxelTrilinearHU(curX, curY, curZ, volume);
				if (rawHuData) {
					rawHuData[huRowIdx + x] = Math.max(-32768, Math.min(32767, Math.round(hu)));
				}
				const gray = lut[huToLutIndex(hu)] ?? 0;

				const idx = rowIdx + (x << 2);
				pixelData[idx] = gray;
				pixelData[idx + 1] = gray;
				pixelData[idx + 2] = gray;
				pixelData[idx + 3] = 255;
			}
		}
		return;
	}

	// 5-sample tangent slab integration (average / mip / minip / sum)
	const spX = volume.spacingMm.x > 0 ? volume.spacingMm.x : 0.25;
	const spY = volume.spacingMm.y > 0 ? volume.spacingMm.y : 0.25;
	const halfSlab = slabThicknessMm * 0.5;
	const tDx = new Float64Array(SLAB_SAMPLE_COUNT);
	const tDy = new Float64Array(SLAB_SAMPLE_COUNT);
	for (let s = 0; s < SLAB_SAMPLE_COUNT; s++) {
		const offMm = -halfSlab + (s / (SLAB_SAMPLE_COUNT - 1)) * slabThicknessMm;
		tDx[s] = (unitTangent.x * offMm) / spX;
		tDy[s] = (unitTangent.y * offMm) / spY;
	}

	for (let y = 0; y < heightPx; y++) {
		const curZ = startZ + y * stepVoxVz;
		const rowIdx = y * widthPx * 4;
		const huRowIdx = y * widthPx;

		for (let x = 0; x < widthPx; x++) {
			const baseVx = startX + x * stepUx;
			const baseVy = startY + x * stepUy;

			let maxHu = -32768;
			let minHu = 32767;
			let sumHu = 0;
			let sumAtt = 0;
			for (let s = 0; s < SLAB_SAMPLE_COUNT; s++) {
				const sampleHu = sampleVoxelTrilinearHU(
					baseVx + (tDx[s] ?? 0),
					baseVy + (tDy[s] ?? 0),
					curZ,
					volume,
				);
				if (sampleHu > maxHu) maxHu = sampleHu;
				if (sampleHu < minHu) minHu = sampleHu;
				sumHu += sampleHu;
				const clampedAtt = sampleHu + 1000;
				sumAtt += clampedAtt <= 0 ? 0 : clampedAtt >= 4000 ? 4000 : clampedAtt;
			}

			let hu: number;
			if (slabMode === "mip") hu = maxHu;
			else if (slabMode === "minip") hu = minHu;
			else if (slabMode === "sum") hu = computeSlabRaySumHU(sumAtt, SLAB_SAMPLE_COUNT);
			else hu = sumHu / SLAB_SAMPLE_COUNT;

			const roundedHu = Math.max(-32768, Math.min(32767, Math.round(hu)));
			if (rawHuData) {
				rawHuData[huRowIdx + x] = roundedHu;
			}
			const gray = lut[huToLutIndex(roundedHu)] ?? 0;

			const idx = rowIdx + (x << 2);
			pixelData[idx] = gray;
			pixelData[idx + 1] = gray;
			pixelData[idx + 2] = gray;
			pixelData[idx + 3] = 255;
		}
	}
}
