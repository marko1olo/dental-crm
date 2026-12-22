/**
 * cbctNiftiIo.ts — Pure TypeScript NIfTI-1 (.nii) reader & writer for CBCT Int16Array volumes.
 *
 * Parity with Oraxis CT `volio.pyd`:
 * - Supports 348-byte NIfTI-1 header + `vox_offset` pixel block (single-file `"n+1\0"`).
 * - Auto-detects little-endian vs big-endian byte order via `sizeof_hdr === 348`.
 * - Decodes INT8 (256), UINT8 (2), INT16 (4), UINT16 (512), INT32 (8), FLOAT32 (16)
 *   with `scl_slope` / `scl_inter` HU calibration and clamping to Int16 range.
 * - Extracts `spacingMm` from `pixdim[1..3]` and `originMm` from `sform` (`sform_code > 0`)
 *   or `qform` (`qform_code > 0`).
 * - Strictly validates header size, magic bytes, dimensions overflow, voxel budget (4 GB RAM guard),
 *   and truncated buffers — zero silent fallback to empty volumes.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import { clientLogger } from "../../../services/logging/clientLogger";

export const NIFTI1_HEADER_SIZE = 348;
export const NIFTI1_VOX_OFFSET = 352;
export const NIFTI1_DEFAULT_MAX_VOXELS = 256_000_000;
export const DEFAULT_MAX_DECOMPRESSED_BYTES = 160 * 1024 * 1024;
const DECOMPRESS_INPUT_CHUNK_BYTES = 64 * 1024;

export type NiftiFileKind = "nifti" | "nifti_gzip" | "other";

export function isNiftiFileName(fileName: string): boolean {
	return /\.nii$/i.test(fileName.trim());
}

export function isCompressedNiftiFileName(fileName: string): boolean {
	return /\.nii\.gz$/i.test(fileName.trim());
}

export function classifyNiftiFileName(fileName: string): NiftiFileKind {
	const clean = fileName.trim();
	if (/\.nii\.gz$/i.test(clean)) return "nifti_gzip";
	if (/\.nii$/i.test(clean)) return "nifti";
	return "other";
}

export const NIFTI1_DATATYPE_UINT8 = 2;
export const NIFTI1_DATATYPE_INT16 = 4;
export const NIFTI1_DATATYPE_INT32 = 8;
export const NIFTI1_DATATYPE_FLOAT32 = 16;
export const NIFTI1_DATATYPE_INT8 = 256;
export const NIFTI1_DATATYPE_UINT16 = 512;

export type Nifti1SupportedDatatype =
	| typeof NIFTI1_DATATYPE_UINT8
	| typeof NIFTI1_DATATYPE_INT16
	| typeof NIFTI1_DATATYPE_INT32
	| typeof NIFTI1_DATATYPE_FLOAT32
	| typeof NIFTI1_DATATYPE_INT8
	| typeof NIFTI1_DATATYPE_UINT16;

export interface Nifti1HeaderInfo {
	readonly littleEndian: boolean;
	readonly ndim: number;
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly datatype: Nifti1SupportedDatatype;
	readonly bitpix: number;
	readonly bytesPerVoxel: number;
	readonly voxOffset: number;
	readonly sclSlope: number;
	readonly sclInter: number;
	readonly spacingMm: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	readonly originMm: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	readonly qformCode: number;
	readonly sformCode: number;
	readonly coordinateSystem: "RAS" | "LPS" | "UNKNOWN";
	/** First column/axis orientation signs extracted from sform/qform affine (negative X flips RAS→LPS). */
	readonly axisSigns: {
		readonly x: 1 | -1;
		readonly y: 1 | -1;
		readonly z: 1 | -1;
	};
	readonly sformRowX?: readonly [number, number, number, number] | undefined;
	readonly sformRowY?: readonly [number, number, number, number] | undefined;
	readonly sformRowZ?: readonly [number, number, number, number] | undefined;
	readonly magic: string;
}

export interface Nifti1ParseOptions {
	readonly id?: string | undefined;
	readonly maxVoxels?: number | undefined;
	readonly maxDecompressedBytes?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly patientName?: string | undefined;
	/** When true (default), flips axes whose sform diagonal is negative so X/Y/Z follow right-handed LPS/positive-step order. */
	readonly normalizeAxisOrientation?: boolean | undefined;
}

export class Nifti1IoError extends Error {
	public readonly code:
		| "TRUNCATED_HEADER"
		| "COMPRESSED_UNSUPPORTED"
		| "DECOMPRESS_FAILED"
		| "INVALID_HEADER_SIZE"
		| "INVALID_MAGIC"
		| "INVALID_DIMENSIONS"
		| "VOXEL_LIMIT_EXCEEDED"
		| "UNSUPPORTED_DATATYPE"
		| "TRUNCATED_DATA"
		| "INVALID_VOLUME";

	constructor(code: Nifti1IoError["code"], message: string) {
		super(message);
		this.name = "Nifti1IoError";
		this.code = code;
	}
}

export type StreamDecompressFormat = "gzip" | "deflate";

export interface StreamDecompressOptions {
	readonly maxOutputBytes?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly format?: StreamDecompressFormat | undefined;
}

export function isGzipMagicBytes(bytes: Uint8Array): boolean {
	return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function createAbortError(message = "Распаковка отменена."): Error {
	if (typeof DOMException === "function") {
		return new DOMException(message, "AbortError");
	}
	const err = new Error(message);
	err.name = "AbortError";
	return err;
}

function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	if (
		bytes.byteOffset === 0 &&
		bytes.byteLength === bytes.buffer.byteLength &&
		bytes.buffer instanceof ArrayBuffer
	) {
		return bytes.buffer;
	}
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy.buffer;
}

/**
 * Streams compressed volume bytes through native `DecompressionStream` (`gzip` or zlib `deflate`)
 * while enforcing a strict output byte cap on every chunk to defeat gzip/zlib bombs without extra deps.
 */
export async function decompressStreamWithLimit(
	input: ArrayBuffer | Uint8Array,
	options: StreamDecompressOptions = {},
): Promise<Uint8Array> {
	const signal = options.signal;
	if (signal?.aborted) {
		throw createAbortError();
	}
	if (typeof DecompressionStream !== "function" || typeof ReadableStream !== "function") {
		throw new Nifti1IoError(
			"COMPRESSED_UNSUPPORTED",
			"В этом браузере недоступна потоковая распаковка архивов. Распакуйте файл вручную.",
		);
	}

	const inputBytes =
		input instanceof Uint8Array
			? input
			: new Uint8Array(input);
	if (inputBytes.byteLength === 0) {
		throw new Nifti1IoError(
			"TRUNCATED_DATA",
			"Сжатый файл пуст или повреждён.",
		);
	}

	const maxOutputBytes =
		options.maxOutputBytes !== undefined &&
		Number.isFinite(options.maxOutputBytes) &&
		options.maxOutputBytes > 0
			? Math.floor(options.maxOutputBytes)
			: DEFAULT_MAX_DECOMPRESSED_BYTES;
	const format: StreamDecompressFormat =
		options.format ?? (isGzipMagicBytes(inputBytes) ? "gzip" : "deflate");

	let offset = 0;
	const sourceStream = new ReadableStream<Uint8Array<ArrayBuffer>>({
		pull(controller) {
			if (signal?.aborted) {
				controller.error(createAbortError());
				return;
			}
			if (offset >= inputBytes.byteLength) {
				controller.close();
				return;
			}
			const end = Math.min(offset + DECOMPRESS_INPUT_CHUNK_BYTES, inputBytes.byteLength);
			const slice = inputBytes.subarray(offset, end);
			const ownedChunk = new Uint8Array(slice.byteLength);
			ownedChunk.set(slice);
			offset = end;
			controller.enqueue(ownedChunk);
		},
	});

	const decompressedStream = sourceStream.pipeThrough(new DecompressionStream(format));
	const reader = decompressedStream.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	const onAbort = () => {
		void reader.cancel(createAbortError()).then(undefined, (cancelErr: unknown) => {
			clientLogger.debug("[cbctNiftiIo] Reader cancel rejected during abort", cancelErr, {
				module: "cbctNiftiIo",
			});
		});
	};
	if (signal) {
		signal.addEventListener("abort", onAbort, { once: true });
	}

	try {
		while (true) {
			if (signal?.aborted) {
				await reader.cancel(createAbortError());
				throw createAbortError();
			}
			const step = await reader.read();
			if (step.done) break;
			const chunk = step.value;
			if (!chunk || chunk.byteLength === 0) continue;
			totalBytes += chunk.byteLength;
			if (totalBytes > maxOutputBytes) {
				const maxMb = Math.max(1, Math.round(maxOutputBytes / (1024 * 1024)));
				const limitErr = new Nifti1IoError(
					"VOXEL_LIMIT_EXCEEDED",
					`Распакованный объём превышает допустимый предел памяти (${maxMb} МБ).`,
				);
				await reader.cancel(limitErr);
				throw limitErr;
			}
			chunks.push(chunk);
		}
	} catch (err: unknown) {
		if (err instanceof Nifti1IoError) throw err;
		if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
			throw createAbortError();
		}
		throw new Nifti1IoError(
			"DECOMPRESS_FAILED",
			"Не удалось распаковать сжатый файл исследования — возможно, он повреждён или обрезан.",
		);
	} finally {
		if (signal) {
			signal.removeEventListener("abort", onAbort);
		}
		reader.releaseLock();
	}

	if (chunks.length === 1) {
		const single = chunks[0];
		if (single) {
			const owned = new Uint8Array(toOwnedArrayBuffer(single));
			return owned;
		}
	}

	const merged = new Uint8Array(totalBytes);
	let writeOffset = 0;
	for (let i = 0; i < chunks.length; i++) {
		const chunk = chunks[i];
		if (!chunk) continue;
		merged.set(chunk, writeOffset);
		writeOffset += chunk.byteLength;
	}
	chunks.length = 0;
	return merged;
}

function datatypeBytesPerVoxel(datatype: number): { readonly code: Nifti1SupportedDatatype; readonly bytes: number } | null {
	switch (datatype) {
		case NIFTI1_DATATYPE_UINT8:
			return { code: NIFTI1_DATATYPE_UINT8, bytes: 1 };
		case NIFTI1_DATATYPE_INT8:
			return { code: NIFTI1_DATATYPE_INT8, bytes: 1 };
		case NIFTI1_DATATYPE_INT16:
			return { code: NIFTI1_DATATYPE_INT16, bytes: 2 };
		case NIFTI1_DATATYPE_UINT16:
			return { code: NIFTI1_DATATYPE_UINT16, bytes: 2 };
		case NIFTI1_DATATYPE_INT32:
			return { code: NIFTI1_DATATYPE_INT32, bytes: 4 };
		case NIFTI1_DATATYPE_FLOAT32:
			return { code: NIFTI1_DATATYPE_FLOAT32, bytes: 4 };
		default:
			return null;
	}
}

function readAscii4(bytes: Uint8Array, offset: number): string {
	return String.fromCharCode(
		bytes[offset] ?? 0,
		bytes[offset + 1] ?? 0,
		bytes[offset + 2] ?? 0,
		bytes[offset + 3] ?? 0,
	);
}

function sanitizeSpacing(raw: number): number {
	if (!Number.isFinite(raw) || raw === 0) {
		return 1;
	}
	return Math.abs(raw);
}

function sanitizeOrigin(raw: number): number {
	return Number.isFinite(raw) ? raw : 0;
}

function clampInt16(value: number): number {
	if (!Number.isFinite(value)) return 0;
	const rounded = Math.round(value);
	if (rounded < -32768) return -32768;
	if (rounded > 32767) return 32767;
	return rounded;
}

function isHostLittleEndian(): boolean {
	const buf = new ArrayBuffer(2);
	new DataView(buf).setUint16(0, 0x0102, true);
	return new Uint8Array(buf)[0] === 0x02;
}

/**
 * Inspects and strictly validates the 348-byte NIfTI-1 header without allocating voxel data.
 */
export function inspectNifti1Header(
	buffer: ArrayBuffer,
	maxVoxels = NIFTI1_DEFAULT_MAX_VOXELS,
): Nifti1HeaderInfo {
	if (buffer.byteLength < NIFTI1_HEADER_SIZE) {
		if (buffer.byteLength >= 2) {
			const head = new Uint8Array(buffer, 0, 2);
			if (head[0] === 0x1f && head[1] === 0x8b) {
				throw new Nifti1IoError(
					"COMPRESSED_UNSUPPORTED",
					"Получен сжатый архив NIfTI (.nii.gz). Сначала распакуйте его потоково в .nii.",
				);
			}
		}
		throw new Nifti1IoError(
			"TRUNCATED_HEADER",
			`Файл NIfTI-1 обрезан: получено ${buffer.byteLength} байт, минимум ${NIFTI1_HEADER_SIZE}.`,
		);
	}

	const bytesHead = new Uint8Array(buffer, 0, 2);
	if (bytesHead[0] === 0x1f && bytesHead[1] === 0x8b) {
		throw new Nifti1IoError(
			"COMPRESSED_UNSUPPORTED",
			"Получен сжатый архив NIfTI (.nii.gz). Сначала распакуйте его потоково в .nii.",
		);
	}

	const view = new DataView(buffer);
	const hdrLe = view.getInt32(0, true);
	const hdrBe = view.getInt32(0, false);

	let littleEndian: boolean;
	if (hdrLe === NIFTI1_HEADER_SIZE) {
		littleEndian = true;
	} else if (hdrBe === NIFTI1_HEADER_SIZE) {
		littleEndian = false;
	} else {
		throw new Nifti1IoError(
			"INVALID_HEADER_SIZE",
			`Некорректный размер заголовка NIfTI-1 (ожидалось ${NIFTI1_HEADER_SIZE}).`,
		);
	}

	const bytes = new Uint8Array(buffer, 0, NIFTI1_HEADER_SIZE);
	const magic = readAscii4(bytes, 344);
	if (magic !== "n+1\0") {
		throw new Nifti1IoError(
			"INVALID_MAGIC",
			`Неподдерживаемая сигнатура NIfTI-1: ожидалось "n+1\\0".`,
		);
	}

	const ndim = view.getInt16(40, littleEndian);
	const width = view.getInt16(42, littleEndian);
	const height = view.getInt16(44, littleEndian);
	const depth = view.getInt16(46, littleEndian);

	if (ndim < 3 || ndim > 7 || width <= 0 || height <= 0 || depth <= 0) {
		throw new Nifti1IoError(
			"INVALID_DIMENSIONS",
			`Некорректные размеры тома NIfTI-1: ndim=${ndim}, ${width}×${height}×${depth}.`,
		);
	}

	const sliceStride = width * height;
	if (!Number.isSafeInteger(sliceStride) || sliceStride <= 0) {
		throw new Nifti1IoError(
			"INVALID_DIMENSIONS",
			`Переполнение размеров среза NIfTI-1: ${width}×${height}.`,
		);
	}
	const totalVoxels = sliceStride * depth;
	if (!Number.isSafeInteger(totalVoxels) || totalVoxels <= 0) {
		throw new Nifti1IoError(
			"INVALID_DIMENSIONS",
			`Переполнение размеров объёма NIfTI-1: ${width}×${height}×${depth}.`,
		);
	}
	const safeMaxVoxels =
		Number.isFinite(maxVoxels) && maxVoxels > 0 ? Math.floor(maxVoxels) : NIFTI1_DEFAULT_MAX_VOXELS;
	if (totalVoxels > safeMaxVoxels) {
		throw new Nifti1IoError(
			"VOXEL_LIMIT_EXCEEDED",
			`Объём NIfTI-1 (${totalVoxels} вокселей) превышает лимит памяти (${safeMaxVoxels}).`,
		);
	}

	const datatypeRaw = view.getInt16(70, littleEndian);
	const bitpix = view.getInt16(72, littleEndian);
	const dtypeInfo = datatypeBytesPerVoxel(datatypeRaw);
	if (!dtypeInfo) {
		throw new Nifti1IoError(
			"UNSUPPORTED_DATATYPE",
			`Неподдерживаемый тип данных NIfTI-1: datatype=${datatypeRaw} (bitpix=${bitpix}).`,
		);
	}

	const rawVoxOffset = view.getFloat32(108, littleEndian);
	const voxOffset = Number.isFinite(rawVoxOffset) ? Math.floor(rawVoxOffset) : NIFTI1_VOX_OFFSET;
	if (voxOffset < NIFTI1_HEADER_SIZE) {
		throw new Nifti1IoError(
			"TRUNCATED_DATA",
			`Некорректное смещение воксельных данных vox_offset=${voxOffset}.`,
		);
	}

	const requiredBytes = voxOffset + totalVoxels * dtypeInfo.bytes;
	if (!Number.isSafeInteger(requiredBytes) || buffer.byteLength < requiredBytes) {
		throw new Nifti1IoError(
			"TRUNCATED_DATA",
			`Данные NIfTI-1 обрезаны: получено ${buffer.byteLength} байт, требуется ${requiredBytes}.`,
		);
	}

	const rawSlope = view.getFloat32(112, littleEndian);
	const rawInter = view.getFloat32(116, littleEndian);
	const hasValidSlope = Number.isFinite(rawSlope) && rawSlope !== 0;
	const sclSlope = hasValidSlope ? rawSlope : 1;
	const sclInter = hasValidSlope && Number.isFinite(rawInter) ? rawInter : 0;

	const sx = sanitizeSpacing(view.getFloat32(80, littleEndian));
	const sy = sanitizeSpacing(view.getFloat32(84, littleEndian));
	const sz = sanitizeSpacing(view.getFloat32(88, littleEndian));

	const qformCode = view.getInt16(252, littleEndian);
	const sformCode = view.getInt16(254, littleEndian);

	let ox = 0;
	let oy = 0;
	let oz = 0;
	let sxSign: 1 | -1 = 1;
	let sySign: 1 | -1 = 1;
	let szSign: 1 | -1 = 1;
	let coordinateSystem: "RAS" | "LPS" | "UNKNOWN" = "UNKNOWN";
	let sformRowX: readonly [number, number, number, number] | undefined;
	let sformRowY: readonly [number, number, number, number] | undefined;
	let sformRowZ: readonly [number, number, number, number] | undefined;

	if (sformCode > 0) {
		const rx0 = view.getFloat32(280, littleEndian);
		const rx1 = view.getFloat32(284, littleEndian);
		const rx2 = view.getFloat32(288, littleEndian);
		const rx3 = view.getFloat32(292, littleEndian);
		const ry0 = view.getFloat32(296, littleEndian);
		const ry1 = view.getFloat32(300, littleEndian);
		const ry2 = view.getFloat32(304, littleEndian);
		const ry3 = view.getFloat32(308, littleEndian);
		const rz0 = view.getFloat32(312, littleEndian);
		const rz1 = view.getFloat32(316, littleEndian);
		const rz2 = view.getFloat32(320, littleEndian);
		const rz3 = view.getFloat32(324, littleEndian);
		sformRowX = [rx0, rx1, rx2, rx3];
		sformRowY = [ry0, ry1, ry2, ry3];
		sformRowZ = [rz0, rz1, rz2, rz3];
		ox = sanitizeOrigin(rx3);
		oy = sanitizeOrigin(ry3);
		oz = sanitizeOrigin(rz3);
		sxSign = Number.isFinite(rx0) && rx0 < 0 ? -1 : 1;
		sySign = Number.isFinite(ry1) && ry1 < 0 ? -1 : 1;
		szSign = Number.isFinite(rz2) && rz2 < 0 ? -1 : 1;
		// Standard NIfTI-1 sform uses RAS (+X Right, +Y Anterior, +Z Superior)
		coordinateSystem = "RAS";
	} else if (qformCode > 0) {
		ox = sanitizeOrigin(view.getFloat32(268, littleEndian));
		oy = sanitizeOrigin(view.getFloat32(272, littleEndian));
		oz = sanitizeOrigin(view.getFloat32(276, littleEndian));
		const qfac = view.getFloat32(76, littleEndian);
		szSign = Number.isFinite(qfac) && qfac < 0 ? -1 : 1;
		coordinateSystem = "RAS";
	}

	return {
		littleEndian,
		ndim,
		width,
		height,
		depth,
		datatype: dtypeInfo.code,
		bitpix,
		bytesPerVoxel: dtypeInfo.bytes,
		voxOffset,
		sclSlope,
		sclInter,
		spacingMm: { x: sx, y: sy, z: sz },
		originMm: { x: ox, y: oy, z: oz },
		qformCode,
		sformCode,
		coordinateSystem,
		axisSigns: { x: sxSign, y: sySign, z: szSign },
		...(sformRowX ? { sformRowX } : {}),
		...(sformRowY ? { sformRowY } : {}),
		...(sformRowZ ? { sformRowZ } : {}),
		magic,
	};
}

function readNiftiVoxel(
	view: DataView,
	datatype: Nifti1SupportedDatatype,
	voxOffset: number,
	voxelIndex: number,
	littleEndian: boolean,
): number {
	switch (datatype) {
		case NIFTI1_DATATYPE_UINT8:
			return view.getUint8(voxOffset + voxelIndex);
		case NIFTI1_DATATYPE_INT8:
			return view.getInt8(voxOffset + voxelIndex);
		case NIFTI1_DATATYPE_INT16:
			return view.getInt16(voxOffset + voxelIndex * 2, littleEndian);
		case NIFTI1_DATATYPE_UINT16:
			return view.getUint16(voxOffset + voxelIndex * 2, littleEndian);
		case NIFTI1_DATATYPE_INT32:
			return view.getInt32(voxOffset + voxelIndex * 4, littleEndian);
		case NIFTI1_DATATYPE_FLOAT32:
			return view.getFloat32(voxOffset + voxelIndex * 4, littleEndian);
	}
}

/**
 * Parses a single-file NIfTI-1 (`.nii`) buffer into a calibrated `CbctVoxelVolume` (`Int16Array`).
 * Performs axis orientation flips in a single pass with ONE `Int16Array` allocation (saves ~224 MB peak on 512x512x428 CBCT).
 */
export function parseNifti1Volume(
	buffer: ArrayBuffer,
	options?: Nifti1ParseOptions,
): CbctVoxelVolume {
	const header = inspectNifti1Header(buffer, options?.maxVoxels);
	const { width, height, depth } = header;
	const sliceStride = width * height;
	const totalVoxels = sliceStride * depth;
	const data = new Int16Array(totalVoxels);
	const view = new DataView(buffer);
	const { voxOffset, littleEndian, sclSlope, sclInter, datatype } = header;
	const isIdentityScaling = sclSlope === 1 && sclInter === 0;
	const canUseAlignedInt16 =
		datatype === NIFTI1_DATATYPE_INT16 &&
		isIdentityScaling &&
		littleEndian === isHostLittleEndian() &&
		voxOffset % 2 === 0;

	const normalize = options?.normalizeAxisOrientation !== false;
	const flipX = normalize && header.axisSigns.x === -1;
	const flipY = normalize && header.axisSigns.y === -1;
	const flipZ = normalize && header.axisSigns.z === -1;
	const needsFlip = flipX || flipY || flipZ;

	let minHU = 32767;
	let maxHU = -32768;

	if (!needsFlip) {
		if (canUseAlignedInt16) {
			const src = new Int16Array(buffer, voxOffset, totalVoxels);
			data.set(src);
			for (let i = 0; i < totalVoxels; i++) {
				const val = data[i] ?? 0;
				if (val < minHU) minHU = val;
				if (val > maxHU) maxHU = val;
			}
		} else {
			for (let i = 0; i < totalVoxels; i++) {
				const rawVal = readNiftiVoxel(view, datatype, voxOffset, i, littleEndian);
				const calibrated = isIdentityScaling
					? clampInt16(rawVal)
					: clampInt16(rawVal * sclSlope + sclInter);
				data[i] = calibrated;
				if (calibrated < minHU) minHU = calibrated;
				if (calibrated > maxHU) maxHU = calibrated;
			}
		}
	} else if (canUseAlignedInt16) {
		const src = new Int16Array(buffer, voxOffset, totalVoxels);
		for (let z = 0; z < depth; z++) {
			const dstZ = flipZ ? depth - 1 - z : z;
			const srcZOff = z * sliceStride;
			const dstZOff = dstZ * sliceStride;
			for (let y = 0; y < height; y++) {
				const dstY = flipY ? height - 1 - y : y;
				const srcYOff = srcZOff + y * width;
				const dstYOff = dstZOff + dstY * width;
				for (let x = 0; x < width; x++) {
					const dstX = flipX ? width - 1 - x : x;
					const val = src[srcYOff + x] ?? 0;
					data[dstYOff + dstX] = val;
					if (val < minHU) minHU = val;
					if (val > maxHU) maxHU = val;
				}
			}
		}
	} else {
		for (let z = 0; z < depth; z++) {
			const dstZ = flipZ ? depth - 1 - z : z;
			const srcZOff = z * sliceStride;
			const dstZOff = dstZ * sliceStride;
			for (let y = 0; y < height; y++) {
				const dstY = flipY ? height - 1 - y : y;
				const srcYOff = srcZOff + y * width;
				const dstYOff = dstZOff + dstY * width;
				for (let x = 0; x < width; x++) {
					const dstX = flipX ? width - 1 - x : x;
					const rawVal = readNiftiVoxel(view, datatype, voxOffset, srcYOff + x, littleEndian);
					const calibrated = isIdentityScaling
						? clampInt16(rawVal)
						: clampInt16(rawVal * sclSlope + sclInter);
					data[dstYOff + dstX] = calibrated;
					if (calibrated < minHU) minHU = calibrated;
					if (calibrated > maxHU) maxHU = calibrated;
				}
			}
		}
	}

	if (totalVoxels === 0) {
		minHU = 0;
		maxHU = 0;
	}

	const finalOrigin = needsFlip
		? {
				x: flipX ? header.originMm.x - (width - 1) * header.spacingMm.x : header.originMm.x,
				y: flipY ? header.originMm.y - (height - 1) * header.spacingMm.y : header.originMm.y,
				z: flipZ ? header.originMm.z - (depth - 1) * header.spacingMm.z : header.originMm.z,
			}
		: header.originMm;

	return {
		id: options?.id ?? "nifti1-volume",
		dimensions: {
			width: header.width,
			height: header.height,
			depth: header.depth,
		},
		spacingMm: header.spacingMm,
		originMm: finalOrigin,
		physicalSizeMm: {
			x: header.width * header.spacingMm.x,
			y: header.height * header.spacingMm.y,
			z: header.depth * header.spacingMm.z,
		},
		data,
		minHU,
		maxHU,
		rescaleSlope: 1,
		rescaleIntercept: 0,
		isCalibrated: true,
		isDisposed: false,
		...(flipX ? { isFlippedX: true } : {}),
		...(flipY ? { isFlippedY: true } : {}),
		...(options?.patientName !== undefined ? { patientName: options.patientName } : {}),
	};
}

/**
 * Parses either uncompressed `.nii` or gzip-compressed `.nii.gz` buffers using streaming
 * `DecompressionStream("gzip")` with a hard output byte cap against gzip bombs.
 */
export async function parseNifti1VolumeAsync(
	buffer: ArrayBuffer | Uint8Array,
	options?: Nifti1ParseOptions,
): Promise<CbctVoxelVolume> {
	const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
	if (isGzipMagicBytes(bytes)) {
		const rawBytes = await decompressStreamWithLimit(bytes, {
			format: "gzip",
			maxOutputBytes: options?.maxDecompressedBytes ?? DEFAULT_MAX_DECOMPRESSED_BYTES,
			signal: options?.signal,
		});
		return parseNifti1Volume(toOwnedArrayBuffer(rawBytes), options);
	}
	return parseNifti1Volume(toOwnedArrayBuffer(bytes), options);
}

/**
 * Serializes an `Int16Array` `CbctVoxelVolume` into a standards-compliant little-endian NIfTI-1 (`.nii`) buffer.
 */
export function serializeVolumeToNifti1(volume: CbctVoxelVolume): ArrayBuffer {
	if (volume.isDisposed || !(volume.data instanceof Int16Array)) {
		throw new Nifti1IoError(
			"INVALID_VOLUME",
			"Объём КТ не загружен или не содержит Int16Array данных для экспорта в NIfTI-1.",
		);
	}

	const { width, height, depth } = volume.dimensions;
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		!Number.isInteger(depth) ||
		width <= 0 ||
		height <= 0 ||
		depth <= 0 ||
		width > 32767 ||
		height > 32767 ||
		depth > 32767
	) {
		throw new Nifti1IoError(
			"INVALID_DIMENSIONS",
			`Размеры объёма выходят за пределы формата NIfTI-1 (int16): ${width}×${height}×${depth}.`,
		);
	}

	const totalVoxels = width * height * depth;
	if (volume.data.length < totalVoxels) {
		throw new Nifti1IoError(
			"TRUNCATED_DATA",
			`Недостаточно вокселей для экспорта: есть ${volume.data.length}, требуется ${totalVoxels}.`,
		);
	}

	const sx = sanitizeSpacing(volume.spacingMm.x);
	const sy = sanitizeSpacing(volume.spacingMm.y);
	const sz = sanitizeSpacing(volume.spacingMm.z);
	const ox = sanitizeOrigin(volume.originMm.x);
	const oy = sanitizeOrigin(volume.originMm.y);
	const oz = sanitizeOrigin(volume.originMm.z);

	const totalBytes = NIFTI1_VOX_OFFSET + totalVoxels * 2;
	const buffer = new ArrayBuffer(totalBytes);
	const view = new DataView(buffer);

	// sizeof_hdr = 348 (little-endian)
	view.setInt32(0, NIFTI1_HEADER_SIZE, true);

	// dim[0..7]
	view.setInt16(40, 3, true);
	view.setInt16(42, width, true);
	view.setInt16(44, height, true);
	view.setInt16(46, depth, true);
	view.setInt16(48, 1, true);
	view.setInt16(50, 1, true);
	view.setInt16(52, 1, true);
	view.setInt16(54, 1, true);

	// datatype = INT16 (4), bitpix = 16
	view.setInt16(70, NIFTI1_DATATYPE_INT16, true);
	view.setInt16(72, 16, true);

	// pixdim[0..7]
	view.setFloat32(76, 1, true);
	view.setFloat32(80, sx, true);
	view.setFloat32(84, sy, true);
	view.setFloat32(88, sz, true);
	view.setFloat32(92, 1, true);
	view.setFloat32(96, 1, true);
	view.setFloat32(100, 1, true);
	view.setFloat32(104, 1, true);

	// vox_offset = 352, scl_slope = 1, scl_inter = 0
	view.setFloat32(108, NIFTI1_VOX_OFFSET, true);
	view.setFloat32(112, 1, true);
	view.setFloat32(116, 0, true);

	// xyzt_units = NIFTI_UNITS_MM (2)
	view.setUint8(123, 2);

	// qform_code = 0, sform_code = 1 (NIFTI_XFORM_SCANNER_ANAT)
	view.setInt16(252, 0, true);
	view.setInt16(254, 1, true);

	// srow_x, srow_y, srow_z
	view.setFloat32(280, sx, true);
	view.setFloat32(284, 0, true);
	view.setFloat32(288, 0, true);
	view.setFloat32(292, ox, true);

	view.setFloat32(296, 0, true);
	view.setFloat32(300, sy, true);
	view.setFloat32(304, 0, true);
	view.setFloat32(308, oy, true);

	view.setFloat32(312, 0, true);
	view.setFloat32(316, 0, true);
	view.setFloat32(320, sz, true);
	view.setFloat32(324, oz, true);

	// magic = "n+1\0"
	view.setUint8(344, 0x6e); // 'n'
	view.setUint8(345, 0x2b); // '+'
	view.setUint8(346, 0x31); // '1'
	view.setUint8(347, 0x00); // '\0'

	// Copy voxel data in little-endian Int16 order
	if (isHostLittleEndian()) {
		const dst = new Int16Array(buffer, NIFTI1_VOX_OFFSET, totalVoxels);
		dst.set(volume.data.subarray(0, totalVoxels));
	} else {
		for (let i = 0; i < totalVoxels; i++) {
			view.setInt16(NIFTI1_VOX_OFFSET + i * 2, volume.data[i] ?? 0, true);
		}
	}

	return buffer;
}
