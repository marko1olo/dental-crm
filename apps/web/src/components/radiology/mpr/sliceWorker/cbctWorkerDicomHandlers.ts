/**
 * cbctWorkerDicomHandlers.ts — Обработчики декодирования DICOM и генерации LOD воркера (Мандат 8b <= 120 строк).
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	decodeSliceVoxels,
	decodeStoredSampleValue,
	resolveEffectiveBitsMask,
} from "../../dicomSliceHeaderParser";
import type { CbctWorkerOutboundMessage, DecodeDicomSlicesPayload, GenerateProgressiveLodPayload } from "./cbctSliceWorkerTypes";

function recordLodFloatHu(
	rawHu: number,
	counters: {
		clippedLowCount: number;
		clippedHighCount: number;
		preClipMin: number;
		preClipMax: number;
	},
): number {
	if (!Number.isFinite(rawHu)) {
		if (rawHu === Infinity) {
			counters.clippedHighCount++;
			return 32767;
		}
		counters.clippedLowCount++;
		return -32768;
	}
	const hu = Math.round(rawHu);
	if (hu < counters.preClipMin) counters.preClipMin = hu;
	if (hu > counters.preClipMax) counters.preClipMax = hu;
	if (hu < -32768) {
		counters.clippedLowCount++;
		return -32768;
	}
	if (hu > 32767) {
		counters.clippedHighCount++;
		return 32767;
	}
	return hu;
}

function getRawSlice(buf: ArrayBuffer, off: number, count: number, isSigned: boolean): Int16Array | Uint16Array {
	const safeOff = Number.isFinite(off) && off >= 0 ? Math.floor(off) : 0;
	if (safeOff % 2 === 0 && buf.byteLength >= safeOff + count * 2) {
		return isSigned ? new Int16Array(buf, safeOff, count) : new Uint16Array(buf, safeOff, count);
	}
	const sb = buf.slice(safeOff, safeOff + count * 2);
	const safe = sb.byteLength % 2 === 0 ? sb : sb.slice(0, sb.byteLength - 1);
	return isSigned ? new Int16Array(safe) : new Uint16Array(safe);
}

export function handleDecodeDicomSlices(msg: DecodeDicomSlicesPayload, postMessage: (resp: CbctWorkerOutboundMessage, transfer?: Transferable[]) => void): void {
	try {
		const results: Array<{
			sliceIndex: number;
			pixelBuffer: ArrayBufferLike;
			minHU: number;
			maxHU: number;
			clippedVoxelCount: number;
			clippedLowCount: number;
			clippedHighCount: number;
			preClipMinHU: number;
			preClipMaxHU: number;
		}> = [];
		const transferList: Transferable[] = [];
		for (const task of msg.tasks) {
			const { sliceIndex, buffer, pixelDataByteOffset: off, width, height, bitsStored, isSigned, hasEmbeddedOverlay, rescaleSlope, rescaleIntercept, flipX, flipY } = task;
			const count = width * height; const slope = Number.isFinite(rescaleSlope) && rescaleSlope > 0 ? rescaleSlope : 1.0;
			const intercept = Number.isFinite(rescaleIntercept) ? rescaleIntercept : 0.0;
			const isLin = slope === 1.0 && Math.floor(intercept) === intercept; const intInt = intercept | 0;
			const rawSlice = getRawSlice(buffer, off, count, isSigned);
			const sliceData = new Int16Array(count);
			const stats = decodeSliceVoxels({
				rawSlice,
				voxelData: sliceData,
				baseIdx: 0,
				sliceVoxelCount: count,
				width,
				height,
				bitsStored,
				isSigned,
				isLinearInteger: isLin,
				intIntercept: intInt,
				slope,
				intercept,
				hasEmbeddedOverlay: hasEmbeddedOverlay === true,
				flipX: Boolean(flipX),
				flipY: Boolean(flipY),
			});
			const safeMin = stats.minHU === 32767 && count === 0 ? 0 : stats.minHU;
			const safeMax = stats.maxHU === -32768 && count === 0 ? 0 : stats.maxHU;
			transferList.push(sliceData.buffer);
			results.push({
				sliceIndex,
				pixelBuffer: sliceData.buffer,
				minHU: safeMin,
				maxHU: safeMax,
				clippedVoxelCount: stats.clippedVoxelCount,
				clippedLowCount: stats.clippedLowCount,
				clippedHighCount: stats.clippedHighCount,
				preClipMinHU: count === 0 ? 0 : stats.preClipMinHU,
				preClipMaxHU: count === 0 ? 0 : stats.preClipMaxHU,
			});
		}
		postMessage({ type: "DICOM_SLICES_DECODED", requestId: msg.requestId, results }, transferList);
	} catch (err) {
		postMessage({ type: "ERROR", requestId: msg.requestId, error: `Failed to decode DICOM slices: ${err instanceof Error ? err.message : String(err)}` });
	}
}

export function handleGenerateProgressiveLod(msg: GenerateProgressiveLodPayload, postMessage: (resp: CbctWorkerOutboundMessage, transfer?: Transferable[]) => void): void {
	try {
		const lodW = Math.max(1, Math.floor(msg.width / 2)); const lodH = Math.max(1, Math.floor(msg.height / 2));
		const lodD = Math.max(1, msg.sampledSlices.length); const lodData = new Int16Array(lodW * lodH * lodD);
		const slope = Number.isFinite(msg.rescaleSlope) && msg.rescaleSlope > 0 ? msg.rescaleSlope : 1.0;
		const intercept = Number.isFinite(msg.rescaleIntercept) ? msg.rescaleIntercept : 0.0;
		const isLin = slope === 1.0 && Number.isInteger(intercept); const intInt = intercept | 0;
		const bitsStored = msg.bitsStored > 0 && msg.bitsStored <= 16 ? msg.bitsStored : 16;
		const maskParams = resolveEffectiveBitsMask(bitsStored, msg.isSigned, msg.hasEmbeddedOverlay === true);
		let minHU = 32767; let maxHU = -32768;
		const clipCounters = {
			clippedLowCount: 0,
			clippedHighCount: 0,
			preClipMin: Infinity,
			preClipMax: -Infinity,
		};

		for (let lz = 0; lz < lodD; lz++) {
			const sampled = msg.sampledSlices[lz];
			if (!sampled) continue;
			const { buffer: buf, pixelDataByteOffset: off } = sampled;
			const srcCount = msg.width * msg.height;
			const rawSlice = getRawSlice(buf, off, srcCount, msg.isSigned);
			const dstZ = lz * (lodW * lodH);
			for (let ly = 0; ly < lodH; ly++) {
				const srcRow = (msg.flipY ? msg.height - 1 - ly * 2 : ly * 2) * msg.width;
				const dstRow = dstZ + ly * lodW;
				for (let lx = 0; lx < lodW; lx++) {
					const sx = lx * 2; const raw = rawSlice[srcRow + (msg.flipX ? msg.width - 1 - sx : sx)] ?? 0;
					const val = decodeStoredSampleValue(raw, maskParams, msg.isSigned);
					const clamped = recordLodFloatHu(isLin ? ((val + intInt) | 0) : val * slope + intercept, clipCounters);
					lodData[dstRow + lx] = clamped;
					if (clamped < minHU) minHU = clamped; if (clamped > maxHU) maxHU = clamped;
				}
			}
		}

		const safeMinHU = minHU === 32767 ? 0 : minHU;
		const safeMaxHU = maxHU === -32768 ? 0 : maxHU;
		const clippedVoxelCount = clipCounters.clippedLowCount + clipCounters.clippedHighCount;
		const lodVolume: CbctVoxelVolume = {
			id: `lod0-${msg.seriesId}`, dimensions: { width: lodW, height: lodH, depth: lodD },
			spacingMm: { x: msg.spacingMm.x * 2, y: msg.spacingMm.y * 2, z: (msg.depth * msg.spacingMm.z) / lodD },
			originMm: msg.originMm, physicalSizeMm: msg.physicalSizeMm, data: lodData,
			minHU: safeMinHU, maxHU: safeMaxHU,
			clippedVoxelCount,
			...(clippedVoxelCount > 0
				? {
						clippedLowCount: clipCounters.clippedLowCount,
						clippedHighCount: clipCounters.clippedHighCount,
						preClipMinHU: Number.isFinite(clipCounters.preClipMin) ? clipCounters.preClipMin : safeMinHU,
						preClipMaxHU: Number.isFinite(clipCounters.preClipMax) ? clipCounters.preClipMax : safeMaxHU,
					}
				: {}),
			rescaleSlope: slope, rescaleIntercept: intercept,
			defaultWindowWidth: msg.defaultWindowWidth ?? 4400, defaultWindowLevel: msg.defaultWindowLevel ?? 1300,
			isProgressivePreview: true, lodLevel: 1, isDisposed: false,
		};
		const transfers: Transferable[] = [];
		if (lodData.buffer instanceof ArrayBuffer) transfers.push(lodData.buffer);
		postMessage({ type: "PROGRESSIVE_LOD_GENERATED", requestId: msg.requestId, volume: lodVolume }, transfers);
	} catch (err) {
		postMessage({ type: "ERROR", requestId: msg.requestId, error: `Failed to generate progressive LOD volume: ${err instanceof Error ? err.message : String(err)}` });
	}
}
