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
import { organizeAndFilterDicomSlices } from "./realDicomSliceOrganizer";
import {
	throwIfDicomAborted,
	uploadSliceTo3dTexture,
	yieldToEventLoop,
	type DicomVolumeIngestionOptions,
} from "./realDicomTypes";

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
	const { validSlices, computedSpacingZ } = organizeAndFilterDicomSlices(rawEntries);
	const refSlice = validSlices[0];
	if (!refSlice) throw new Error("Не найдено валидных срезов КЛКТ");
	const ref = refSlice.header;
	const width = ref.cols; const height = ref.rows; const depth = validSlices.length;
	const sliceVoxelCount = width * height; const voxelData = new Int16Array(sliceVoxelCount * depth);
	let minVoxelHU = Infinity; let maxVoxelHU = -Infinity;
	const flipX = ref.imageOrientationPatient?.[0] ? ref.imageOrientationPatient[0] < 0 : false;
	const flipY = ref.imageOrientationPatient?.[4] ? ref.imageOrientationPatient[4] > 0 : false;
	const slope = ref.rescaleSlope || 1.0; const intercept = ref.rescaleIntercept || 0.0;
	const isLinearInteger = slope === 1.0 && Number.isInteger(intercept);
	const intIntercept = intercept | 0; const isSigned = ref.pixelRepresentation === 1;
	const bitsStored = ref.bitsStored || 16; const mask = bitsStored < 16 ? (1 << bitsStored) - 1 : 0xffff;
	const signBit = bitsStored < 16 ? 1 << (bitsStored - 1) : 0x8000;
	const signExt = bitsStored < 16 ? 1 << bitsStored : 0x10000;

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
	for (let z = 0; z < depth; z++) {
		throwIfDicomAborted(signal);
		const entry = validSlices[z];
		if (!entry || !entry.buffer) continue;
		const baseIdx = z * sliceVoxelCount;
		const rawSlice = await decodeValidatedSliceAsync(entry);
		const sliceHeader = entry.header;
		const sliceBitsStored = sliceHeader.bitsStored || bitsStored;
		const sliceIsSigned = sliceHeader.pixelRepresentation === 1;
		const sliceSlope = sliceHeader.rescaleSlope || slope;
		const sliceIntercept = sliceHeader.rescaleIntercept ?? intercept;
		const sliceIsLinearInt = sliceSlope === 1.0 && Number.isInteger(sliceIntercept);
		const sliceMask = sliceBitsStored < 16 ? (1 << sliceBitsStored) - 1 : 0xffff;
		const sliceSignBit = sliceBitsStored < 16 ? 1 << (sliceBitsStored - 1) : 0x8000;
		const sliceSignExt = sliceBitsStored < 16 ? 1 << sliceBitsStored : 0x10000;
		const { minHU: localMin, maxHU: localMax } = decodeSliceVoxels({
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
			mask: sliceMask,
			signBit: sliceSignBit,
			signExt: sliceSignExt,
			flipX,
			flipY,
		});
		if (localMin < minVoxelHU) minVoxelHU = localMin;
		if (localMax > maxVoxelHU) maxVoxelHU = localMax;
		if (gpuTarget?.gl && gpuTarget.texture) uploadSliceTo3dTexture(gpuTarget.gl, z, width, height, voxelData.subarray(baseIdx, baseIdx + sliceVoxelCount));
		onSliceDecoded?.(z, depth, voxelData.subarray(baseIdx, baseIdx + sliceVoxelCount));
		entry.buffer = null;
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

	onProgress?.(100, "КЛКТ исследование готово к 3D MPR просмотру");
	const pw = width * ref.pixelSpacing.x; const ph = height * ref.pixelSpacing.y; const pd = depth * computedSpacingZ;
	return {
		id: `dicom-series-${Date.now()}`, dimensions: { width, height, depth },
		spacingMm: { x: ref.pixelSpacing.x, y: ref.pixelSpacing.y, z: computedSpacingZ },
		originMm: { x: -pw * 0.5, y: -ph * 0.5, z: -pd * 0.5 },
		physicalSizeMm: { x: pw, y: ph, z: pd },
		data: voxelData, minHU: minVoxelHU, maxHU: maxVoxelHU,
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
