/**
 * cbctMetaNrrdIo.ts — Pure TypeScript 3D NRRD (.nrrd) and MetaImage (.mhd/.raw, .mha)
 * reader for CBCT Int16Array volumes (Oraxis CT `volio.pyd` parity, zero native deps).
 *
 * Memory & integrity guarantees (4 GB RAM / HDD safe):
 * - Validates dimensions === 3 (rejects 2D/4D explicitly).
 * - Enforces integer overflow checks and strict `maxVoxels` cap before allocation.
 * - Rejects compressed or unknown encodings explicitly — zero silent empty fallbacks.
 * - Reuses `NIFTI1_DEFAULT_MAX_VOXELS` from `cbctNiftiIo.ts` without duplicating NIfTI logic.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	DEFAULT_MAX_DECOMPRESSED_BYTES,
	NIFTI1_DEFAULT_MAX_VOXELS,
	Nifti1IoError,
	decompressStreamWithLimit,
	isGzipMagicBytes,
} from "./cbctNiftiIo";

export type VolumeMetaNrrdKind = "nrrd" | "mhd" | "mha" | "other";

export function classifyVolumeMetaNrrdFileName(fileName: string): VolumeMetaNrrdKind {
	const clean = fileName.trim().toLowerCase();
	if (clean.endsWith(".nrrd")) return "nrrd";
	if (clean.endsWith(".mhd")) return "mhd";
	if (clean.endsWith(".mha")) return "mha";
	return "other";
}

export type VolumeMetaNrrdErrorCode =
	| "INVALID_FORMAT"
	| "TRUNCATED_HEADER"
	| "UNSUPPORTED_NDIMS"
	| "UNSUPPORTED_ENCODING"
	| "COMPRESSED_UNSUPPORTED"
	| "UNSUPPORTED_DATATYPE"
	| "UNSUPPORTED_CHANNELS"
	| "MISSING_DATA_BUFFER"
	| "INVALID_DIMENSIONS"
	| "VOXEL_LIMIT_EXCEEDED"
	| "TRUNCATED_DATA";

export class VolumeMetaNrrdError extends Error {
	public readonly code: VolumeMetaNrrdErrorCode;

	constructor(code: VolumeMetaNrrdErrorCode, message: string) {
		super(message);
		this.name = "VolumeMetaNrrdError";
		this.code = code;
	}
}

export type ScalarDataType =
	| "int8"
	| "uint8"
	| "int16"
	| "uint16"
	| "int32"
	| "uint32"
	| "float32"
	| "float64";

export interface VolumeIoParseOptions {
	readonly id?: string | undefined;
	readonly maxVoxels?: number | undefined;
	readonly maxDecompressedBytes?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly patientName?: string | undefined;
	readonly externalData?: ArrayBuffer | Uint8Array | undefined;
	readonly rescaleSlope?: number | undefined;
	readonly rescaleIntercept?: number | undefined;
}

const MAX_HEADER_SCAN_BYTES = 64 * 1024;
const ASCII_DECODER = new TextDecoder("utf-8", { fatal: false });

function toUint8View(input: ArrayBuffer | Uint8Array): Uint8Array {
	return input instanceof Uint8Array
		? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
		: new Uint8Array(input);
}

function bytesPerScalar(dtype: ScalarDataType): number {
	switch (dtype) {
		case "int8":
		case "uint8":
			return 1;
		case "int16":
		case "uint16":
			return 2;
		case "int32":
		case "uint32":
		case "float32":
			return 4;
		case "float64":
			return 8;
	}
}

function clampInt16(value: number): number {
	if (!Number.isFinite(value)) return 0;
	const rounded = Math.round(value);
	if (rounded < -32768) return -32768;
	if (rounded > 32767) return 32767;
	return rounded;
}

function sanitizeSpacing(raw: number | undefined): number {
	if (raw === undefined || !Number.isFinite(raw) || raw === 0) return 1;
	return Math.abs(raw);
}

function sanitizeOrigin(raw: number | undefined): number {
	return raw !== undefined && Number.isFinite(raw) ? raw : 0;
}

function validate3DDimensions(
	dims: readonly number[],
	formatLabel: "NRRD" | "MetaImage",
	maxVoxels: number,
): { readonly width: number; readonly height: number; readonly depth: number; readonly totalVoxels: number } {
	if (dims.length !== 3) {
		throw new VolumeMetaNrrdError(
			"UNSUPPORTED_NDIMS",
			`Поддерживаются только трёхмерные ${formatLabel} (получено измерений: ${dims.length}).`,
		);
	}
	const width = dims[0];
	const height = dims[1];
	const depth = dims[2];
	if (
		width === undefined ||
		height === undefined ||
		depth === undefined ||
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		!Number.isInteger(depth) ||
		width <= 0 ||
		height <= 0 ||
		depth <= 0
	) {
		throw new VolumeMetaNrrdError(
			"INVALID_DIMENSIONS",
			`Некорректные размеры объёма ${formatLabel}: ${dims.join("×")}.`,
		);
	}
	const sliceStride = width * height;
	if (!Number.isSafeInteger(sliceStride) || sliceStride <= 0) {
		throw new VolumeMetaNrrdError(
			"INVALID_DIMENSIONS",
			`Переполнение размеров среза ${formatLabel}: ${width}×${height}.`,
		);
	}
	const totalVoxels = sliceStride * depth;
	if (!Number.isSafeInteger(totalVoxels) || totalVoxels <= 0) {
		throw new VolumeMetaNrrdError(
			"INVALID_DIMENSIONS",
			`Переполнение размеров объёма ${formatLabel}: ${width}×${height}×${depth}.`,
		);
	}
	const safeCap =
		Number.isFinite(maxVoxels) && maxVoxels > 0 ? Math.floor(maxVoxels) : NIFTI1_DEFAULT_MAX_VOXELS;
	if (totalVoxels > safeCap) {
		throw new VolumeMetaNrrdError(
			"VOXEL_LIMIT_EXCEEDED",
			`Объём ${formatLabel} (${totalVoxels} вокселей) превышает допустимый лимит памяти (${safeCap}).`,
		);
	}
	return { width, height, depth, totalVoxels };
}

function decodeBinaryScalarsToInt16(params: {
	readonly rawBytes: Uint8Array;
	readonly totalVoxels: number;
	readonly dtype: ScalarDataType;
	readonly littleEndian: boolean;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
	readonly formatLabel: "NRRD" | "MetaImage";
}): { readonly data: Int16Array; readonly minHU: number; readonly maxHU: number } {
	const { rawBytes, totalVoxels, dtype, littleEndian, rescaleSlope, rescaleIntercept, formatLabel } = params;
	const elemBytes = bytesPerScalar(dtype);
	const requiredBytes = totalVoxels * elemBytes;
	if (!Number.isSafeInteger(requiredBytes) || rawBytes.byteLength < requiredBytes) {
		throw new VolumeMetaNrrdError(
			"TRUNCATED_DATA",
			`Данные ${formatLabel} обрезаны: получено ${rawBytes.byteLength} байт, требуется ${requiredBytes}.`,
		);
	}

	const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, requiredBytes);
	const data = new Int16Array(totalVoxels);
	const isIdentity = rescaleSlope === 1 && rescaleIntercept === 0;
	let minHU = 32767;
	let maxHU = -32768;

	for (let i = 0; i < totalVoxels; i++) {
		let rawVal: number;
		const off = i * elemBytes;
		switch (dtype) {
			case "int8":
				rawVal = view.getInt8(off);
				break;
			case "uint8":
				rawVal = view.getUint8(off);
				break;
			case "int16":
				rawVal = view.getInt16(off, littleEndian);
				break;
			case "uint16":
				rawVal = view.getUint16(off, littleEndian);
				break;
			case "int32":
				rawVal = view.getInt32(off, littleEndian);
				break;
			case "uint32":
				rawVal = view.getUint32(off, littleEndian);
				break;
			case "float32":
				rawVal = view.getFloat32(off, littleEndian);
				break;
			case "float64":
				rawVal = view.getFloat64(off, littleEndian);
				break;
		}
		const calibrated = isIdentity ? clampInt16(rawVal) : clampInt16(rawVal * rescaleSlope + rescaleIntercept);
		data[i] = calibrated;
		if (calibrated < minHU) minHU = calibrated;
		if (calibrated > maxHU) maxHU = calibrated;
	}

	return { data, minHU, maxHU };
}

function isAsciiScalarDelimiter(code: number): boolean {
	return (
		code === 0x20 || // space
		code === 0x09 || // \t
		code === 0x0a || // \n
		code === 0x0d || // \r
		code === 0x0c || // \f
		code === 0x0b || // \v
		code === 0x2c || // ,
		code === 0x3b // ;
	);
}

function parseAsciiTokenNumber(bytes: Uint8Array, start: number, end: number): number {
	if (start >= end) return Number.NaN;
	let idx = start;
	let sign = 1;
	const first = bytes[idx] ?? 0;
	if (first === 0x2d) {
		sign = -1;
		idx += 1;
	} else if (first === 0x2b) {
		idx += 1;
	}
	if (idx >= end) return Number.NaN;

	// Zero-allocation fast path for signed integers up to 15 digits (covers 99% of HU volumes).
	let acc = 0;
	let digitCount = 0;
	let fastOk = true;
	for (let k = idx; k < end; k++) {
		const code = bytes[k] ?? 0;
		if (code >= 0x30 && code <= 0x39 && digitCount < 15) {
			acc = acc * 10 + (code - 0x30);
			digitCount += 1;
		} else {
			fastOk = false;
			break;
		}
	}
	if (fastOk) {
		return sign * acc;
	}

	let token = "";
	for (let k = start; k < end; k++) {
		token += String.fromCharCode(bytes[k] ?? 0);
	}
	return Number(token);
}

/**
 * Streaming byte-level ASCII scalar scanner writing directly into one `Int16Array`.
 * Eliminates `text.split(/[\s,;]+/)` OOM spikes on large ASCII NRRD / MetaImage files.
 */
function decodeAsciiScalarsToInt16(params: {
	readonly payloadBytes: Uint8Array;
	readonly totalVoxels: number;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
	readonly formatLabel: "NRRD" | "MetaImage";
}): { readonly data: Int16Array; readonly minHU: number; readonly maxHU: number } {
	const { payloadBytes, totalVoxels, rescaleSlope, rescaleIntercept, formatLabel } = params;
	const data = new Int16Array(totalVoxels);
	const isIdentity = rescaleSlope === 1 && rescaleIntercept === 0;
	const len = payloadBytes.byteLength;
	let pos = 0;
	if (len >= 3 && payloadBytes[0] === 0xef && payloadBytes[1] === 0xbb && payloadBytes[2] === 0xbf) {
		pos = 3;
	}

	let minHU = 32767;
	let maxHU = -32768;

	for (let i = 0; i < totalVoxels; i++) {
		while (pos < len && isAsciiScalarDelimiter(payloadBytes[pos] ?? 0)) {
			pos += 1;
		}
		if (pos >= len) {
			throw new VolumeMetaNrrdError(
				"TRUNCATED_DATA",
				`Текстовые данные ${formatLabel} обрезаны: получено ${i} значений, требуется ${totalVoxels}.`,
			);
		}
		const tokenStart = pos;
		while (pos < len && !isAsciiScalarDelimiter(payloadBytes[pos] ?? 0)) {
			pos += 1;
		}
		const parsed = parseAsciiTokenNumber(payloadBytes, tokenStart, pos);
		if (!Number.isFinite(parsed)) {
			throw new VolumeMetaNrrdError(
				"INVALID_FORMAT",
				`Некорректное числовое значение в данных ${formatLabel} (позиция ${i}).`,
			);
		}
		const calibrated = isIdentity ? clampInt16(parsed) : clampInt16(parsed * rescaleSlope + rescaleIntercept);
		data[i] = calibrated;
		if (calibrated < minHU) minHU = calibrated;
		if (calibrated > maxHU) maxHU = calibrated;
	}

	if (totalVoxels === 0) {
		minHU = 0;
		maxHU = 0;
	}
	return { data, minHU, maxHU };
}

function parseNrrdType(rawType: string): ScalarDataType | null {
	const norm = rawType.trim().toLowerCase().replace(/\s+/g, " ");
	switch (norm) {
		case "signed char":
		case "int8":
		case "int8_t":
			return "int8";
		case "uchar":
		case "unsigned char":
		case "uint8":
		case "uint8_t":
			return "uint8";
		case "short":
		case "short int":
		case "signed short":
		case "signed short int":
		case "int16":
		case "int16_t":
			return "int16";
		case "ushort":
		case "unsigned short":
		case "unsigned short int":
		case "uint16":
		case "uint16_t":
			return "uint16";
		case "int":
		case "signed int":
		case "int32":
		case "int32_t":
			return "int32";
		case "uint":
		case "unsigned int":
		case "uint32":
		case "uint32_t":
			return "uint32";
		case "float":
			return "float32";
		case "double":
			return "float64";
		default:
			return null;
	}
}

function parseNumberList(raw: string): number[] {
	return raw
		.trim()
		.split(/[\s,]+/)
		.filter((part) => part.length > 0)
		.map((part) => Number(part));
}

function parseTupleVector(raw: string): number[] {
	const cleaned = raw.replace(/[()]/g, " ");
	return parseNumberList(cleaned);
}

function parseSpaceDirectionsSpacing(raw: string): [number, number, number] | null {
	const matches = Array.from(raw.matchAll(/\(([^)]+)\)/g));
	if (matches.length !== 3) return null;
	const norms: number[] = [];
	for (const match of matches) {
		const vecText = match[1];
		if (!vecText) return null;
		const comps = vecText
			.split(",")
			.map((s) => Number(s.trim()));
		if (comps.length === 0 || comps.some((n) => !Number.isFinite(n))) return null;
		const norm = Math.hypot(...comps);
		norms.push(norm > 0 ? norm : 1);
	}
	return [norms[0] ?? 1, norms[1] ?? 1, norms[2] ?? 1];
}

function findBlankLineSeparator(bytes: Uint8Array): { readonly headerEnd: number; readonly dataStart: number } | null {
	const limit = Math.min(bytes.byteLength, MAX_HEADER_SCAN_BYTES);
	for (let i = 0; i < limit - 1; i++) {
		if (bytes[i] === 0x0a && bytes[i + 1] === 0x0a) {
			return { headerEnd: i, dataStart: i + 2 };
		}
		if (
			i + 3 < limit &&
			bytes[i] === 0x0d &&
			bytes[i + 1] === 0x0a &&
			bytes[i + 2] === 0x0d &&
			bytes[i + 3] === 0x0a
		) {
			return { headerEnd: i, dataStart: i + 4 };
		}
	}
	return null;
}

interface ParsedNrrdHeader {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly totalVoxels: number;
	readonly dtype: ScalarDataType;
	readonly encoding: string;
	readonly littleEndian: boolean;
	readonly spacingMm: { readonly x: number; readonly y: number; readonly z: number };
	readonly originMm: { readonly x: number; readonly y: number; readonly z: number };
	readonly payloadBytes: Uint8Array;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
}

function parseNrrdHeaderAndPayload(
	bytes: Uint8Array,
	options?: VolumeIoParseOptions,
): ParsedNrrdHeader {
	if (bytes.byteLength < 8) {
		throw new VolumeMetaNrrdError("TRUNCATED_HEADER", "Файл NRRD слишком короткий или обрезан.");
	}
	const sep = findBlankLineSeparator(bytes);
	const headerText = ASCII_DECODER.decode(
		bytes.subarray(0, sep ? sep.headerEnd : Math.min(bytes.byteLength, MAX_HEADER_SCAN_BYTES)),
	);
	const lines = headerText.split(/\r?\n/);
	const magicLine = lines[0]?.trim() ?? "";
	if (!/^NRRD000[1-5]$/i.test(magicLine)) {
		throw new VolumeMetaNrrdError("INVALID_FORMAT", "Неизвестный формат объёма: ожидался заголовок NRRD.");
	}

	const fields = new Map<string, string>();
	for (let i = 1; i < lines.length; i++) {
		const line = lines[i]?.trim() ?? "";
		if (!line || line.startsWith("#")) continue;
		const colonIdx = line.indexOf(":");
		if (colonIdx <= 0) continue;
		const key = line.slice(0, colonIdx).trim().toLowerCase();
		const value = line.slice(colonIdx + 1).trim();
		fields.set(key, value);
	}

	const dimRaw = fields.get("dimension");
	const ndim = dimRaw !== undefined ? Number.parseInt(dimRaw, 10) : Number.NaN;
	if (ndim !== 3) {
		throw new VolumeMetaNrrdError(
			"UNSUPPORTED_NDIMS",
			`Поддерживаются только трёхмерные NRRD (dimension=${dimRaw ?? "не указано"}).`,
		);
	}

	const sizesRaw = fields.get("sizes");
	const dims = sizesRaw ? parseNumberList(sizesRaw) : [];
	const { width, height, depth, totalVoxels } = validate3DDimensions(
		dims,
		"NRRD",
		options?.maxVoxels ?? NIFTI1_DEFAULT_MAX_VOXELS,
	);

	const rawType = fields.get("type") ?? "";
	const dtype = parseNrrdType(rawType);
	if (!dtype) {
		throw new VolumeMetaNrrdError(
			"UNSUPPORTED_DATATYPE",
			`Неподдерживаемый тип данных NRRD: "${rawType || "не указан"}".`,
		);
	}

	const encoding = (fields.get("encoding") ?? "").trim().toLowerCase();
	const endianRaw = (fields.get("endian") ?? "little").trim().toLowerCase();
	const littleEndian = endianRaw !== "big";

	const spacingDirs = fields.get("space directions");
	const parsedDirs = spacingDirs ? parseSpaceDirectionsSpacing(spacingDirs) : null;
	const spacingsRaw = fields.get("spacings");
	const parsedSpacings = spacingsRaw ? parseNumberList(spacingsRaw) : [];
	const spacingMm = {
		x: sanitizeSpacing(parsedDirs ? parsedDirs[0] : parsedSpacings[0]),
		y: sanitizeSpacing(parsedDirs ? parsedDirs[1] : parsedSpacings[1]),
		z: sanitizeSpacing(parsedDirs ? parsedDirs[2] : parsedSpacings[2]),
	};

	const spaceOriginRaw = fields.get("space origin");
	const originNums = spaceOriginRaw ? parseTupleVector(spaceOriginRaw) : [];
	const originMm = {
		x: sanitizeOrigin(originNums[0]),
		y: sanitizeOrigin(originNums[1]),
		z: sanitizeOrigin(originNums[2]),
	};

	const hasExternal = options?.externalData !== undefined;
	const hasDetachedField = fields.has("data file") || fields.has("datafile");
	let payloadBytes: Uint8Array;
	if (hasExternal && options?.externalData) {
		payloadBytes = toUint8View(options.externalData);
	} else if (hasDetachedField) {
		throw new VolumeMetaNrrdError(
			"MISSING_DATA_BUFFER",
			"Для файла NRRD с внешним блоком данных не передан буфер вокселей.",
		);
	} else if (sep) {
		payloadBytes = bytes.subarray(sep.dataStart);
	} else {
		throw new VolumeMetaNrrdError(
			"TRUNCATED_DATA",
			"В файле NRRD отсутствует разделитель заголовка и блока данных.",
		);
	}

	const rescaleSlope =
		options?.rescaleSlope !== undefined && Number.isFinite(options.rescaleSlope) && options.rescaleSlope !== 0
			? options.rescaleSlope
			: 1;
	const rescaleIntercept =
		options?.rescaleIntercept !== undefined && Number.isFinite(options.rescaleIntercept)
			? options.rescaleIntercept
			: 0;

	return {
		width,
		height,
		depth,
		totalVoxels,
		dtype,
		encoding,
		littleEndian,
		spacingMm,
		originMm,
		payloadBytes,
		rescaleSlope,
		rescaleIntercept,
	};
}

function buildVolumeResult(
	id: string,
	header: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
		readonly spacingMm: { readonly x: number; readonly y: number; readonly z: number };
		readonly originMm: { readonly x: number; readonly y: number; readonly z: number };
	},
	decoded: { readonly data: Int16Array; readonly minHU: number; readonly maxHU: number },
	patientName?: string | undefined,
): CbctVoxelVolume {
	return {
		id,
		dimensions: { width: header.width, height: header.height, depth: header.depth },
		spacingMm: header.spacingMm,
		originMm: header.originMm,
		physicalSizeMm: {
			x: header.width * header.spacingMm.x,
			y: header.height * header.spacingMm.y,
			z: header.depth * header.spacingMm.z,
		},
		data: decoded.data,
		minHU: decoded.minHU,
		maxHU: decoded.maxHU,
		rescaleSlope: 1,
		rescaleIntercept: 0,
		isCalibrated: true,
		isDisposed: false,
		...(patientName !== undefined ? { patientName } : {}),
	};
}

function mapDecompressError(err: unknown, formatLabel: "NRRD" | "MetaImage"): never {
	if (err instanceof Nifti1IoError) {
		if (err.code === "VOXEL_LIMIT_EXCEEDED") {
			throw new VolumeMetaNrrdError("VOXEL_LIMIT_EXCEEDED", err.message);
		}
		if (err.code === "COMPRESSED_UNSUPPORTED") {
			throw new VolumeMetaNrrdError("COMPRESSED_UNSUPPORTED", err.message);
		}
		if (err.code === "TRUNCATED_DATA") {
			throw new VolumeMetaNrrdError("TRUNCATED_DATA", err.message);
		}
		throw new VolumeMetaNrrdError(
			"INVALID_FORMAT",
			`Не удалось распаковать сжатые данные ${formatLabel}: возможно, файл повреждён.`,
		);
	}
	throw err;
}

function decodeNrrdWithHeader(
	header: ParsedNrrdHeader,
	id: string,
	patientName?: string | undefined,
): CbctVoxelVolume {
	const { encoding } = header;
	if (encoding === "gzip" || encoding === "gz" || encoding === "bzip2" || encoding === "bz2") {
		throw new VolumeMetaNrrdError(
			"COMPRESSED_UNSUPPORTED",
			`Кодировка NRRD "${encoding}" сжата — сначала распакуйте файл в raw.`,
		);
	}
	if (encoding !== "raw" && encoding !== "ascii" && encoding !== "txt" && encoding !== "text") {
		throw new VolumeMetaNrrdError(
			"UNSUPPORTED_ENCODING",
			`Кодировка NRRD не поддерживается: "${encoding || "не указана"}".`,
		);
	}

	const decoded =
		encoding === "raw"
			? decodeBinaryScalarsToInt16({
					rawBytes: header.payloadBytes,
					totalVoxels: header.totalVoxels,
					dtype: header.dtype,
					littleEndian: header.littleEndian,
					rescaleSlope: header.rescaleSlope,
					rescaleIntercept: header.rescaleIntercept,
					formatLabel: "NRRD",
				})
			: decodeAsciiScalarsToInt16({
					payloadBytes: header.payloadBytes,
					totalVoxels: header.totalVoxels,
					rescaleSlope: header.rescaleSlope,
					rescaleIntercept: header.rescaleIntercept,
					formatLabel: "NRRD",
				});

	return buildVolumeResult(id, header, decoded, patientName);
}

/**
 * Parses a 3D NRRD (`.nrrd`) buffer synchronously into a calibrated `CbctVoxelVolume` (`Int16Array`).
 * Supports `raw` and `ascii`/`txt`/`text` encodings; rejects compressed encodings (use `parseNrrdVolumeAsync` for gzip/gz).
 */
export function parseNrrdVolume(
	input: ArrayBuffer | Uint8Array,
	options?: VolumeIoParseOptions,
): CbctVoxelVolume {
	const header = parseNrrdHeaderAndPayload(toUint8View(input), options);
	return decodeNrrdWithHeader(header, options?.id ?? "nrrd-volume", options?.patientName);
}

/**
 * Async 3D NRRD reader supporting `raw`, `ascii`/`txt`/`text`, and streaming `gzip`/`gz`
 * with strict output-byte cap during decompression (gzip-bomb guard).
 */
export async function parseNrrdVolumeAsync(
	input: ArrayBuffer | Uint8Array,
	options?: VolumeIoParseOptions,
): Promise<CbctVoxelVolume> {
	const header = parseNrrdHeaderAndPayload(toUint8View(input), options);
	const { encoding } = header;
	if (encoding === "bzip2" || encoding === "bz2") {
		throw new VolumeMetaNrrdError(
			"COMPRESSED_UNSUPPORTED",
			`Кодировка NRRD "${encoding}" сжата — пересохраните файл в raw или gzip.`,
		);
	}
	if (encoding === "gzip" || encoding === "gz") {
		const maxDecompressedBytes =
			options?.maxDecompressedBytes !== undefined &&
			Number.isFinite(options.maxDecompressedBytes) &&
			options.maxDecompressedBytes > 0
				? Math.floor(options.maxDecompressedBytes)
				: DEFAULT_MAX_DECOMPRESSED_BYTES;
		const requiredBytes = header.totalVoxels * bytesPerScalar(header.dtype);
		if (!Number.isSafeInteger(requiredBytes) || requiredBytes > maxDecompressedBytes) {
			const maxMb = Math.max(1, Math.round(maxDecompressedBytes / (1024 * 1024)));
			throw new VolumeMetaNrrdError(
				"VOXEL_LIMIT_EXCEEDED",
				`Распакованный объём NRRD превышает предел памяти (${maxMb} МБ).`,
			);
		}
		let rawBytes: Uint8Array;
		try {
			rawBytes = await decompressStreamWithLimit(header.payloadBytes, {
				format: "gzip",
				maxOutputBytes: Math.min(maxDecompressedBytes, requiredBytes + 64),
				signal: options?.signal,
			});
		} catch (err: unknown) {
			mapDecompressError(err, "NRRD");
		}
		const decoded = decodeBinaryScalarsToInt16({
			rawBytes,
			totalVoxels: header.totalVoxels,
			dtype: header.dtype,
			littleEndian: header.littleEndian,
			rescaleSlope: header.rescaleSlope,
			rescaleIntercept: header.rescaleIntercept,
			formatLabel: "NRRD",
		});
		return buildVolumeResult(options?.id ?? "nrrd-volume", header, decoded, options?.patientName);
	}

	return decodeNrrdWithHeader(header, options?.id ?? "nrrd-volume", options?.patientName);
}

function parseMetaImageType(rawType: string): ScalarDataType | null {
	switch (rawType.trim().toUpperCase()) {
		case "MET_CHAR":
			return "int8";
		case "MET_UCHAR":
			return "uint8";
		case "MET_SHORT":
			return "int16";
		case "MET_USHORT":
			return "uint16";
		case "MET_INT":
			return "int32";
		case "MET_UINT":
			return "uint32";
		case "MET_FLOAT":
			return "float32";
		case "MET_DOUBLE":
			return "float64";
		default:
			return null;
	}
}

function findMetaLocalDataStart(bytes: Uint8Array): number | null {
	const limit = Math.min(bytes.byteLength, MAX_HEADER_SCAN_BYTES);
	let lineStart = 0;
	while (lineStart < limit) {
		let lineEnd = lineStart;
		while (lineEnd < limit && bytes[lineEnd] !== 0x0a) {
			lineEnd += 1;
		}
		if (lineEnd >= limit) break;
		const contentEnd = lineEnd > lineStart && bytes[lineEnd - 1] === 0x0d ? lineEnd - 1 : lineEnd;
		const line = ASCII_DECODER.decode(bytes.subarray(lineStart, contentEnd)).trim();
		if (/^ElementDataFile[ \t]*=[ \t]*LOCAL$/i.test(line)) {
			return lineEnd + 1;
		}
		lineStart = lineEnd + 1;
	}
	return null;
}

interface ParsedMetaImageHeader {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly totalVoxels: number;
	readonly dtype: ScalarDataType;
	readonly compressed: boolean;
	readonly compressedDataSize: number | null;
	readonly littleEndian: boolean;
	readonly isBinary: boolean;
	readonly spacingMm: { readonly x: number; readonly y: number; readonly z: number };
	readonly originMm: { readonly x: number; readonly y: number; readonly z: number };
	readonly payloadBytes: Uint8Array;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
}

function parseMetaImageHeaderAndPayload(
	headerInput: ArrayBuffer | Uint8Array | string,
	options: VolumeIoParseOptions | undefined,
	allowCompressed: boolean,
): ParsedMetaImageHeader {
	const isStringHeader = typeof headerInput === "string";
	const headerBytes = isStringHeader ? null : toUint8View(headerInput);
	const headerText = isStringHeader
		? headerInput
		: ASCII_DECODER.decode(
				headerBytes
					? headerBytes.subarray(0, Math.min(headerBytes.byteLength, MAX_HEADER_SCAN_BYTES))
					: new Uint8Array(0),
			);

	const fields = new Map<string, string>();
	for (const rawLine of headerText.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const eqIdx = line.indexOf("=");
		if (eqIdx <= 0) continue;
		const key = line.slice(0, eqIdx).trim().toLowerCase();
		const value = line.slice(eqIdx + 1).trim();
		fields.set(key, value);
		if (key === "elementdatafile" && value.toUpperCase() === "LOCAL") {
			break;
		}
	}

	const objectType = (fields.get("objecttype") ?? "image").toLowerCase();
	if (objectType !== "image") {
		throw new VolumeMetaNrrdError("INVALID_FORMAT", "Неизвестный формат объёма MetaImage.");
	}

	const ndimsRaw = fields.get("ndims");
	const ndims = ndimsRaw !== undefined ? Number.parseInt(ndimsRaw, 10) : Number.NaN;
	if (ndims !== 3) {
		throw new VolumeMetaNrrdError(
			"UNSUPPORTED_NDIMS",
			`Поддерживаются только трёхмерные MetaImage (NDims=${ndimsRaw ?? "не указано"}).`,
		);
	}

	const channelsRaw = fields.get("elementnumberofchannels");
	if (channelsRaw !== undefined && Number.parseInt(channelsRaw, 10) !== 1) {
		throw new VolumeMetaNrrdError(
			"UNSUPPORTED_CHANNELS",
			`Поддерживаются только одноканальные объёмы MetaImage (каналов: ${channelsRaw}).`,
		);
	}

	const compressed = (fields.get("compresseddata") ?? "false").toLowerCase() === "true";
	if (compressed && !allowCompressed) {
		throw new VolumeMetaNrrdError(
			"COMPRESSED_UNSUPPORTED",
			"Сжатые данные MetaImage не поддерживаются — сохраните файл без сжатия (.raw).",
		);
	}
	const compressedSizeRaw = fields.get("compresseddatasize");
	const parsedCompressedSize =
		compressedSizeRaw !== undefined ? Number.parseInt(compressedSizeRaw, 10) : Number.NaN;
	const compressedDataSize =
		Number.isInteger(parsedCompressedSize) && parsedCompressedSize > 0
			? parsedCompressedSize
			: null;

	const dims = fields.get("dimsize") ? parseNumberList(fields.get("dimsize") ?? "") : [];
	const { width, height, depth, totalVoxels } = validate3DDimensions(
		dims,
		"MetaImage",
		options?.maxVoxels ?? NIFTI1_DEFAULT_MAX_VOXELS,
	);

	const rawType = fields.get("elementtype") ?? "";
	const dtype = parseMetaImageType(rawType);
	if (!dtype) {
		throw new VolumeMetaNrrdError(
			"UNSUPPORTED_DATATYPE",
			`Неподдерживаемый тип данных MetaImage: "${rawType || "не указан"}".`,
		);
	}

	const msbRaw = (
		fields.get("elementbyteordermsb") ??
		fields.get("binarydatabyteordermsb") ??
		"false"
	).toLowerCase();
	const littleEndian = msbRaw !== "true";
	const isBinary = (fields.get("binarydata") ?? "true").toLowerCase() !== "false";

	const spacingNums = fields.get("elementspacing")
		? parseNumberList(fields.get("elementspacing") ?? "")
		: fields.get("elementsize")
			? parseNumberList(fields.get("elementsize") ?? "")
			: [];
	const spacingMm = {
		x: sanitizeSpacing(spacingNums[0]),
		y: sanitizeSpacing(spacingNums[1]),
		z: sanitizeSpacing(spacingNums[2]),
	};

	const originNums = fields.get("offset")
		? parseNumberList(fields.get("offset") ?? "")
		: fields.get("origin")
			? parseNumberList(fields.get("origin") ?? "")
			: [];
	const originMm = {
		x: sanitizeOrigin(originNums[0]),
		y: sanitizeOrigin(originNums[1]),
		z: sanitizeOrigin(originNums[2]),
	};

	const dataFile = (fields.get("elementdatafile") ?? "").trim();
	let payloadBytes: Uint8Array;
	if (options?.externalData !== undefined) {
		payloadBytes = toUint8View(options.externalData);
	} else if (dataFile.toUpperCase() === "LOCAL" && headerBytes) {
		const dataStart = findMetaLocalDataStart(headerBytes);
		if (dataStart === null) {
			throw new VolumeMetaNrrdError(
				"TRUNCATED_DATA",
				"В файле MetaImage (.mha) не найден блок LOCAL данных.",
			);
		}
		payloadBytes = headerBytes.subarray(dataStart);
	} else {
		throw new VolumeMetaNrrdError(
			"MISSING_DATA_BUFFER",
			`Для MetaImage (.mhd) не передан файл данных "${dataFile || ".raw"}".`,
		);
	}

	const rescaleSlope =
		options?.rescaleSlope !== undefined && Number.isFinite(options.rescaleSlope) && options.rescaleSlope !== 0
			? options.rescaleSlope
			: 1;
	const rescaleIntercept =
		options?.rescaleIntercept !== undefined && Number.isFinite(options.rescaleIntercept)
			? options.rescaleIntercept
			: 0;

	return {
		width,
		height,
		depth,
		totalVoxels,
		dtype,
		compressed,
		compressedDataSize,
		littleEndian,
		isBinary,
		spacingMm,
		originMm,
		payloadBytes,
		rescaleSlope,
		rescaleIntercept,
	};
}

/**
 * Parses a 3D MetaImage (`.mhd` + `externalData` `.raw`, or single-file `.mha` with `LOCAL`)
 * synchronously into a calibrated `CbctVoxelVolume` (`Int16Array`).
 * Rejects compressed MetaImage payloads (use `parseMetaImageVolumeAsync` for zlib/gzip).
 */
export function parseMetaImageVolume(
	headerInput: ArrayBuffer | Uint8Array | string,
	options?: VolumeIoParseOptions,
): CbctVoxelVolume {
	const header = parseMetaImageHeaderAndPayload(headerInput, options, false);

	const decoded = header.isBinary
		? decodeBinaryScalarsToInt16({
				rawBytes: header.payloadBytes,
				totalVoxels: header.totalVoxels,
				dtype: header.dtype,
				littleEndian: header.littleEndian,
				rescaleSlope: header.rescaleSlope,
				rescaleIntercept: header.rescaleIntercept,
				formatLabel: "MetaImage",
			})
		: decodeAsciiScalarsToInt16({
				payloadBytes: header.payloadBytes,
				totalVoxels: header.totalVoxels,
				rescaleSlope: header.rescaleSlope,
				rescaleIntercept: header.rescaleIntercept,
				formatLabel: "MetaImage",
			});

	return buildVolumeResult(options?.id ?? "metaimage-volume", header, decoded, options?.patientName);
}

/**
 * Async 3D MetaImage reader supporting uncompressed and `CompressedData = True` (zlib/gzip)
 * payloads via streaming `DecompressionStream` with strict output-byte cap.
 */
export async function parseMetaImageVolumeAsync(
	headerInput: ArrayBuffer | Uint8Array | string,
	options?: VolumeIoParseOptions,
): Promise<CbctVoxelVolume> {
	const header = parseMetaImageHeaderAndPayload(headerInput, options, true);
	if (!header.compressed) {
		return parseMetaImageVolume(headerInput, options);
	}

	const maxDecompressedBytes =
		options?.maxDecompressedBytes !== undefined &&
		Number.isFinite(options.maxDecompressedBytes) &&
		options.maxDecompressedBytes > 0
			? Math.floor(options.maxDecompressedBytes)
			: DEFAULT_MAX_DECOMPRESSED_BYTES;
	const requiredBytes = header.totalVoxels * bytesPerScalar(header.dtype);
	if (header.isBinary && (!Number.isSafeInteger(requiredBytes) || requiredBytes > maxDecompressedBytes)) {
		const maxMb = Math.max(1, Math.round(maxDecompressedBytes / (1024 * 1024)));
		throw new VolumeMetaNrrdError(
			"VOXEL_LIMIT_EXCEEDED",
			`Распакованный объём MetaImage превышает предел памяти (${maxMb} МБ).`,
		);
	}

	const compressedSlice =
		header.compressedDataSize !== null && header.compressedDataSize <= header.payloadBytes.byteLength
			? header.payloadBytes.subarray(0, header.compressedDataSize)
			: header.payloadBytes;
	const format = isGzipMagicBytes(compressedSlice) ? "gzip" : "deflate";
	const streamCap = header.isBinary
		? Math.min(maxDecompressedBytes, requiredBytes + 64)
		: maxDecompressedBytes;

	let rawBytes: Uint8Array;
	try {
		rawBytes = await decompressStreamWithLimit(compressedSlice, {
			format,
			maxOutputBytes: streamCap,
			signal: options?.signal,
		});
	} catch (err: unknown) {
		mapDecompressError(err, "MetaImage");
	}

	const decoded = header.isBinary
		? decodeBinaryScalarsToInt16({
				rawBytes,
				totalVoxels: header.totalVoxels,
				dtype: header.dtype,
				littleEndian: header.littleEndian,
				rescaleSlope: header.rescaleSlope,
				rescaleIntercept: header.rescaleIntercept,
				formatLabel: "MetaImage",
			})
		: decodeAsciiScalarsToInt16({
				payloadBytes: rawBytes,
				totalVoxels: header.totalVoxels,
				rescaleSlope: header.rescaleSlope,
				rescaleIntercept: header.rescaleIntercept,
				formatLabel: "MetaImage",
			});

	return buildVolumeResult(options?.id ?? "metaimage-volume", header, decoded, options?.patientName);
}
