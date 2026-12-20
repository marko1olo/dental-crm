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
import { NIFTI1_DEFAULT_MAX_VOXELS } from "./cbctNiftiIo";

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

function decodeAsciiScalarsToInt16(params: {
	readonly payloadBytes: Uint8Array;
	readonly totalVoxels: number;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
	readonly formatLabel: "NRRD" | "MetaImage";
}): { readonly data: Int16Array; readonly minHU: number; readonly maxHU: number } {
	const { payloadBytes, totalVoxels, rescaleSlope, rescaleIntercept, formatLabel } = params;
	const text = ASCII_DECODER.decode(payloadBytes).trim();
	const tokens = text.length > 0 ? text.split(/[\s,;]+/) : [];
	if (tokens.length < totalVoxels) {
		throw new VolumeMetaNrrdError(
			"TRUNCATED_DATA",
			`Текстовые данные ${formatLabel} обрезаны: получено ${tokens.length} значений, требуется ${totalVoxels}.`,
		);
	}
	const data = new Int16Array(totalVoxels);
	const isIdentity = rescaleSlope === 1 && rescaleIntercept === 0;
	let minHU = 32767;
	let maxHU = -32768;

	for (let i = 0; i < totalVoxels; i++) {
		const token = tokens[i];
		const parsed = token !== undefined ? Number(token) : Number.NaN;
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

/**
 * Parses a 3D NRRD (`.nrrd`) buffer into a calibrated `CbctVoxelVolume` (`Int16Array`).
 * Supports `raw` and `ascii`/`txt`/`text` encodings; explicitly rejects compressed or unknown encodings.
 */
export function parseNrrdVolume(
	input: ArrayBuffer | Uint8Array,
	options?: VolumeIoParseOptions,
): CbctVoxelVolume {
	const bytes = toUint8View(input);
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

	const decoded =
		encoding === "raw"
			? decodeBinaryScalarsToInt16({
					rawBytes: payloadBytes,
					totalVoxels,
					dtype,
					littleEndian,
					rescaleSlope,
					rescaleIntercept,
					formatLabel: "NRRD",
				})
			: decodeAsciiScalarsToInt16({
					payloadBytes,
					totalVoxels,
					rescaleSlope,
					rescaleIntercept,
					formatLabel: "NRRD",
				});

	return {
		id: options?.id ?? "nrrd-volume",
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data: decoded.data,
		minHU: decoded.minHU,
		maxHU: decoded.maxHU,
		rescaleSlope: 1,
		rescaleIntercept: 0,
		isCalibrated: true,
		isDisposed: false,
		...(options?.patientName !== undefined ? { patientName: options.patientName } : {}),
	};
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

/**
 * Parses a 3D MetaImage (`.mhd` + `externalData` `.raw`, or single-file `.mha` with `LOCAL`)
 * into a calibrated `CbctVoxelVolume` (`Int16Array`).
 */
export function parseMetaImageVolume(
	headerInput: ArrayBuffer | Uint8Array | string,
	options?: VolumeIoParseOptions,
): CbctVoxelVolume {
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
	if (compressed) {
		throw new VolumeMetaNrrdError(
			"COMPRESSED_UNSUPPORTED",
			"Сжатые данные MetaImage не поддерживаются — сохраните файл без сжатия (.raw).",
		);
	}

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

	const decoded = isBinary
		? decodeBinaryScalarsToInt16({
				rawBytes: payloadBytes,
				totalVoxels,
				dtype,
				littleEndian,
				rescaleSlope,
				rescaleIntercept,
				formatLabel: "MetaImage",
			})
		: decodeAsciiScalarsToInt16({
				payloadBytes,
				totalVoxels,
				rescaleSlope,
				rescaleIntercept,
				formatLabel: "MetaImage",
			});

	return {
		id: options?.id ?? "metaimage-volume",
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data: decoded.data,
		minHU: decoded.minHU,
		maxHU: decoded.maxHU,
		rescaleSlope: 1,
		rescaleIntercept: 0,
		isCalibrated: true,
		isDisposed: false,
		...(options?.patientName !== undefined ? { patientName: options.patientName } : {}),
	};
}
