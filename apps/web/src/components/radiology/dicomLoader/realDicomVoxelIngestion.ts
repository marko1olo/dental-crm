/**
 * realDicomVoxelIngestion.ts — Построение воксельного 3D-объема из буферов DICOM (Мандат 8b <= 120 строк).
 */

import { solveDicomAffineGeometry } from "@dental/shared/radiology";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { buildVolumeFromMultiFrameDicom, isMultiFrameDicom } from "../dicomMultiFrameLoader";
import { generateProgressiveLodVolume } from "../dicomProgressiveLod";
import {
	decodeSliceVoxels,
	DICOM_TRANSFER_SYNTAX,
	isEncapsulatedTransferSyntax,
	parseDicomSliceHeader,
	type DicomSliceEntry,
} from "../dicomSliceHeaderParser";
import {
	decodeDicomSlicePixelData,
	decodeDicomSlicePixelDataAsync,
	DicomTransferSyntaxError,
	maybeInflateDeflatedDicomPart10,
} from "./dicomTransferSyntaxCodec";
import type { DecodeDicomSliceTask } from "../mpr/cbctWorkerBridge";
import { organizeAndFilterDicomSlices } from "./realDicomSliceOrganizer";
import {
	throwIfDicomAborted,
	uploadSliceTo3dTexture,
	yieldToEventLoop,
	type DicomVolumeIngestionOptions,
} from "./realDicomTypes";

const DECODE_CHUNK_SIZE = 16;

function canDecodeViaWorker(transferSyntaxUid?: string): boolean {
	const uid = (transferSyntaxUid ?? "").trim();
	return (
		uid === "" ||
		uid === DICOM_TRANSFER_SYNTAX.IMPLICIT_VR_LITTLE_ENDIAN ||
		uid === DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN
	);
}

function needsAsyncWasmOrDeflate(transferSyntaxUid?: string): boolean {
	const uid = (transferSyntaxUid ?? "").trim();
	if (!uid) return false;
	return (
		uid !== DICOM_TRANSFER_SYNTAX.IMPLICIT_VR_LITTLE_ENDIAN &&
		uid !== DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN &&
		uid !== DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_BIG_ENDIAN &&
		uid !== DICOM_TRANSFER_SYNTAX.RLE_LOSSLESS &&
		uid !== DICOM_TRANSFER_SYNTAX.JPEG_LOSSLESS_14_FIRST_ORDER &&
		uid !== DICOM_TRANSFER_SYNTAX.JPEG_LOSSLESS_14
	);
}

function unwrapOrThrowSliceDecode(
	entry: DicomSliceEntry,
	decoded: ReturnType<typeof decodeDicomSlicePixelData>,
): Int16Array | Uint16Array {
	if (!decoded.ok) {
		clientLogger.warn("[realDicomVoxelIngestion] Slice decode blocked", {
			fileName: entry.fileName,
			code: decoded.code,
			transferSyntaxUid: decoded.transferSyntaxUid,
			labelRu: decoded.labelRu,
		});
		throw new DicomTransferSyntaxError(decoded);
	}
	return decoded.pixels;
}

async function decodeValidatedSliceAsync(entry: DicomSliceEntry): Promise<Int16Array | Uint16Array> {
	if (!entry.buffer) {
		throw new Error(`Отсутствует буфер среза ${entry.fileName}`);
	}
	const params = {
		buffer: entry.buffer,
		rows: entry.header.rows,
		cols: entry.header.cols,
		bitsAllocated: entry.header.bitsAllocated,
		pixelRepresentation: entry.header.pixelRepresentation,
		pixelDataByteOffset: entry.header.pixelDataByteOffset,
		pixelDataByteLength: entry.header.pixelDataByteLength,
		transferSyntaxUid: entry.header.transferSyntaxUid,
	};
	if (!needsAsyncWasmOrDeflate(entry.header.transferSyntaxUid)) {
		return unwrapOrThrowSliceDecode(entry, decodeDicomSlicePixelData(params));
	}
	const decoded = await decodeDicomSlicePixelDataAsync(params);
	return unwrapOrThrowSliceDecode(entry, decoded);
}

export async function buildVolumeFromDicomBuffers(
	items: Array<{ buffer: ArrayBuffer; fileName?: string | undefined }>,
	options?: ((percent: number, message: string) => void) | DicomVolumeIngestionOptions,
): Promise<CbctVoxelVolume> {
	if (!items || items.length === 0) throw new Error("Не передано ни одного файла исследования");
	const onProgress = typeof options === "function" ? options : options?.onProgress;
	const onSliceDecoded = typeof options === "object" ? options?.onSliceDecoded : undefined;
	const onProgressiveVolumeReady = typeof options === "object" ? options?.onProgressiveVolumeReady : undefined;
	const enableProgressiveLOD = typeof options === "object" ? Boolean(options?.enableProgressiveLOD) : false;
	const workerBridge = typeof options === "object" ? (options?.workerBridge ?? null) : null;
	const gpuTarget = typeof options === "object" ? options?.gpuUploadTarget : undefined;
	const signal = typeof options === "object" ? options?.signal : undefined;
	throwIfDicomAborted(signal);
	const firstItem = items[0];
	if (items.length === 1 && firstItem && isMultiFrameDicom(firstItem.buffer)) return buildVolumeFromMultiFrameDicom(firstItem.buffer, options);
	const multiFrameCandidates = items.filter((it) => isMultiFrameDicom(it.buffer));
	const primaryMf = [...multiFrameCandidates].sort((a, b) => b.buffer.byteLength - a.buffer.byteLength)[0];
	if (primaryMf) {
		return buildVolumeFromMultiFrameDicom(primaryMf.buffer, options);
	}

	onProgress?.(5, `Читаем заголовки: 0 из ${items.length} · 5%`);
	const rawEntries: DicomSliceEntry[] = [];
	let lastYieldMs = typeof performance !== "undefined" ? performance.now() : Date.now();
	for (let i = 0; i < items.length; i++) {
		throwIfDicomAborted(signal);
		const item = items[i];
		if (!item) continue;
		let buf = item.buffer;
		let header = parseDicomSliceHeader(buf);
		if (header.transferSyntaxUid === DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN) {
			const inflated = await maybeInflateDeflatedDicomPart10(buf);
			if (inflated.failure) {
				throw new DicomTransferSyntaxError(inflated.failure);
			}
			buf = inflated.buffer;
			header = parseDicomSliceHeader(buf);
		}
		rawEntries.push({ header, buffer: buf, fileName: item.fileName || `slice_${i}.dcm` });
		const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
		if (nowMs - lastYieldMs >= 16 || i === items.length - 1) {
			const pct = 5 + Math.round(((i + 1) / items.length) * 35);
			onProgress?.(pct, `Читаем заголовки: ${i + 1} из ${items.length} · ${pct}%`);
			if (nowMs - lastYieldMs >= 16) {
				lastYieldMs = nowMs;
				await yieldToEventLoop();
			}
		}
	}

	throwIfDicomAborted(signal);
	const { validSlices: organizedSlices, computedSpacingZ } = organizeAndFilterDicomSlices(rawEntries);
	// Copy array when organizeAndFilterDicomSlices returns rawEntries directly (single-slice path)
	const validSlices = organizedSlices === rawEntries ? [...organizedSlices] : organizedSlices;
	// Drop non-selected raw entries (scouts/duplicates/different matrix sizes) immediately
	rawEntries.length = 0;
	if (items.length > 0) {
		items.length = 0;
	}
	const refSlice = validSlices[0];
	if (!refSlice) throw new Error("Не найдено валидных срезов КЛКТ");
	const ref = refSlice.header;
	const width = ref.cols; const height = ref.rows; const depth = validSlices.length;
	const sliceVoxelCount = width * height; const voxelData = new Int16Array(sliceVoxelCount * depth);
	let minVoxelHU = Infinity; let maxVoxelHU = -Infinity;
	let totalClippedVoxels = 0; let totalClippedLow = 0; let totalClippedHigh = 0;
	let preClipMinHU = Infinity; let preClipMaxHU = -Infinity;
	const flipX = ref.imageOrientationPatient?.[0] ? ref.imageOrientationPatient[0] < 0 : false;
	// DICOM LPS: +Y is Posterior (spine), -Y is Anterior (incisors/nose).
	// When IOP[4] > 0, rows already go Anterior -> Posterior (teeth at top, spine at bottom).
	const flipY = ref.imageOrientationPatient?.[4] ? ref.imageOrientationPatient[4] < 0 : false;
	const slope = Number.isFinite(ref.rescaleSlope) && ref.rescaleSlope !== 0 ? ref.rescaleSlope : 1.0;
	const intercept = Number.isFinite(ref.rescaleIntercept) ? ref.rescaleIntercept : 0.0;
	const bitsStored = ref.bitsStored || 16;

	if (
		enableProgressiveLOD &&
		onProgressiveVolumeReady &&
		depth >= 4 &&
		!isEncapsulatedTransferSyntax(ref.transferSyntaxUid ?? "")
	) {
		try {
			const preview = generateProgressiveLodVolume(validSlices, ref, computedSpacingZ, flipX, flipY);
			onProgressiveVolumeReady(preview);
		} catch (lodErr: unknown) {
			clientLogger.warn("[realDicomVoxelIngestion] Progressive LOD preview failed", lodErr, {
				module: "realDicomVoxelIngestion",
			});
		}
	}

	lastYieldMs = typeof performance !== "undefined" ? performance.now() : Date.now();
	const canBatchInWorker =
		workerBridge !== null &&
		!workerBridge.isFallbackMode() &&
		validSlices.every((entry) => {
			const h = entry.header;
			return (
				canDecodeViaWorker(h.transferSyntaxUid) &&
				(h.bitsAllocated === 16 || h.bitsAllocated === 0) &&
				h.cols === width &&
				h.rows === height
			);
		});

	const finalizeDecodedSlice = (
		z: number,
		localMin: number,
		localMax: number,
		stats?: {
			clippedVoxelCount?: number | undefined;
			clippedLowCount?: number | undefined;
			clippedHighCount?: number | undefined;
			preClipMinHU?: number | undefined;
			preClipMaxHU?: number | undefined;
		},
	) => {
		if (localMin < minVoxelHU) minVoxelHU = localMin;
		if (localMax > maxVoxelHU) maxVoxelHU = localMax;
		if (stats) {
			totalClippedVoxels += stats.clippedVoxelCount ?? 0;
			totalClippedLow += stats.clippedLowCount ?? 0;
			totalClippedHigh += stats.clippedHighCount ?? 0;
			if (stats.preClipMinHU !== undefined && stats.preClipMinHU < preClipMinHU) preClipMinHU = stats.preClipMinHU;
			if (stats.preClipMaxHU !== undefined && stats.preClipMaxHU > preClipMaxHU) preClipMaxHU = stats.preClipMaxHU;
		}
		const baseIdx = z * sliceVoxelCount;
		const sliceView = voxelData.subarray(baseIdx, baseIdx + sliceVoxelCount);
		if (gpuTarget?.gl && gpuTarget.texture) {
			uploadSliceTo3dTexture(gpuTarget.gl, z, width, height, sliceView);
		}
		onSliceDecoded?.(z, depth, sliceView);
	};

	let decodedCount = 0;
	if (canBatchInWorker && workerBridge !== null) {
		for (let startZ = 0; startZ < depth; startZ += DECODE_CHUNK_SIZE) {
			throwIfDicomAborted(signal);
			const endZ = Math.min(startZ + DECODE_CHUNK_SIZE, depth);
			const tasks: DecodeDicomSliceTask[] = [];
			const batchEntries: DicomSliceEntry[] = [];
			for (let z = startZ; z < endZ; z++) {
				const entry = validSlices[z];
				if (!entry || !entry.buffer) continue;
				const sliceHeader = entry.header;
				tasks.push({
					sliceIndex: z,
					buffer: entry.buffer,
					pixelDataByteOffset: sliceHeader.pixelDataByteOffset,
					width,
					height,
					bitsStored: sliceHeader.bitsStored || bitsStored,
					isSigned: sliceHeader.pixelRepresentation === 1,
					hasEmbeddedOverlay: Boolean(sliceHeader.hasEmbeddedOverlay),
					rescaleSlope: Number.isFinite(sliceHeader.rescaleSlope) && sliceHeader.rescaleSlope !== 0 ? sliceHeader.rescaleSlope : slope,
					rescaleIntercept: Number.isFinite(sliceHeader.rescaleIntercept) ? sliceHeader.rescaleIntercept : intercept,
					flipX,
					flipY,
				});
				batchEntries.push(entry);
			}
			if (tasks.length === 0) continue;

			// Zero-copy Transferable ArrayBuffers detach source buffers immediately on postMessage
			const decodedBatch = await workerBridge.decodeDicomSlices(tasks, true);
			throwIfDicomAborted(signal);

			for (const entry of batchEntries) {
				entry.buffer = null;
			}
			for (const res of decodedBatch) {
				voxelData.set(res.data, res.sliceIndex * sliceVoxelCount);
				finalizeDecodedSlice(res.sliceIndex, res.minHU, res.maxHU, res);
				decodedCount++;
			}
			const pct = 45 + Math.round((Math.min(endZ, depth) / depth) * 50);
			onProgress?.(pct, `Собираем 3D-объём: ${Math.min(decodedCount, depth)} из ${depth} · ${pct}%`);
			const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
			if (nowMs - lastYieldMs >= 16 && endZ < depth) {
				lastYieldMs = nowMs;
				await yieldToEventLoop();
			}
		}
	} else {
		for (let z = 0; z < depth; z++) {
			throwIfDicomAborted(signal);
			const entry = validSlices[z];
			if (!entry || !entry.buffer) continue;
			const baseIdx = z * sliceVoxelCount;
			const rawSlice = await decodeValidatedSliceAsync(entry);
			const sliceHeader = entry.header;
			const sliceBitsStored = sliceHeader.bitsStored || bitsStored;
			const sliceIsSigned = sliceHeader.pixelRepresentation === 1;
			const sliceSlope = Number.isFinite(sliceHeader.rescaleSlope) && sliceHeader.rescaleSlope !== 0 ? sliceHeader.rescaleSlope : slope;
			const sliceIntercept = Number.isFinite(sliceHeader.rescaleIntercept) ? sliceHeader.rescaleIntercept : intercept;
			const sliceIsLinearInt = sliceSlope === 1.0 && Number.isInteger(sliceIntercept);
			const sliceStats = decodeSliceVoxels({
				rawSlice,
				voxelData,
				baseIdx,
				sliceVoxelCount,
				width,
				height,
				bitsStored: sliceBitsStored,
				isSigned: sliceIsSigned,
				isLinearInteger: sliceIsLinearInt,
				intIntercept: sliceIntercept | 0,
				slope: sliceSlope,
				intercept: sliceIntercept,
				hasEmbeddedOverlay: Boolean(sliceHeader.hasEmbeddedOverlay),
				flipX,
				flipY,
			});
			entry.buffer = null;
			finalizeDecodedSlice(z, sliceStats.minHU, sliceStats.maxHU, sliceStats);
			const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
			if (nowMs - lastYieldMs >= 16 || z === depth - 1) {
				const pct = 45 + Math.round(((z + 1) / depth) * 50);
				onProgress?.(pct, `Собираем 3D-объём: ${z + 1} из ${depth} · ${pct}%`);
				if (nowMs - lastYieldMs >= 16) {
					lastYieldMs = nowMs;
					await yieldToEventLoop();
				}
			}
		}
	}

	const affine = solveDicomAffineGeometry(
		validSlices.map((entry, idx) => ({
			sliceIndex: idx,
			imageOrientationPatient: entry.header.imageOrientationPatient,
			imagePositionPatient: entry.header.imagePositionPatient,
			pixelSpacingMm: [entry.header.pixelSpacing.x, entry.header.pixelSpacing.y],
			sliceThicknessMm: entry.header.sliceThickness,
			gantryTiltDeg: entry.header.gantryTiltDeg,
			rows: entry.header.rows,
			columns: entry.header.cols,
		})),
		{ width, height, depth },
	);

	if (totalClippedVoxels > 0) {
		clientLogger.warn("[realDicomVoxelIngestion] Int16 voxel saturation detected", {
			clippedVoxelCount: totalClippedVoxels,
			clippedLowCount: totalClippedLow,
			clippedHighCount: totalClippedHigh,
			preClipMinHU: Number.isFinite(preClipMinHU) ? preClipMinHU : minVoxelHU,
			preClipMaxHU: Number.isFinite(preClipMaxHU) ? preClipMaxHU : maxVoxelHU,
			rescaleSlope: slope,
			rescaleIntercept: intercept,
			totalVoxels: sliceVoxelCount * depth,
		});
	}

	onProgress?.(100, "КЛКТ исследование готово к 3D MPR просмотру");
	const pw = width * ref.pixelSpacing.x; const ph = height * ref.pixelSpacing.y; const pd = depth * computedSpacingZ;
	return {
		id: `dicom-series-${Date.now()}`, dimensions: { width, height, depth },
		spacingMm: { x: ref.pixelSpacing.x, y: ref.pixelSpacing.y, z: computedSpacingZ },
		originMm: { x: -pw * 0.5, y: -ph * 0.5, z: -pd * 0.5 },
		physicalSizeMm: { x: pw, y: ph, z: pd },
		data: voxelData, minHU: minVoxelHU, maxHU: maxVoxelHU,
		clippedVoxelCount: totalClippedVoxels,
		...(totalClippedVoxels > 0
			? {
					clippedLowCount: totalClippedLow,
					clippedHighCount: totalClippedHigh,
					preClipMinHU: Number.isFinite(preClipMinHU) ? preClipMinHU : minVoxelHU,
					preClipMaxHU: Number.isFinite(preClipMaxHU) ? preClipMaxHU : maxVoxelHU,
				}
			: {}),
		rescaleSlope: ref.rescaleSlope, rescaleIntercept: ref.rescaleIntercept,
		bitsStored: ref.bitsStored > 0 && ref.bitsStored <= 32 ? ref.bitsStored : undefined,
		bitsAllocated: ref.bitsAllocated > 0 && ref.bitsAllocated <= 32 ? ref.bitsAllocated : undefined,
		defaultWindowWidth: ref.windowWidth > 0 ? ref.windowWidth : 4400,
		defaultWindowLevel: ref.windowCenter !== 0 ? ref.windowCenter : 1300,
		imageOrientationPatient: ref.imageOrientationPatient,
		gantryTiltDeg: affine.gantryTiltDeg,
		...(affine.isNonOrthogonalIop ? { affineWorldToUvwMatrix4x4: affine.worldToUvwMatrix4x4 } : {}),
		hasMissingSlices: affine.hasMissingSlices,
		isFlippedX: flipX, isFlippedY: flipY, patientName: ref.patientName, isDisposed: false,
	};
}
