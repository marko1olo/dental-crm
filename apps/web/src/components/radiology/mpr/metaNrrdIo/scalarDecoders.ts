/**
 * metaNrrdIo/scalarDecoders.ts — Layer 1 zero-copy binary/ASCII scalar decoders,
 * strict 3D dimension/overflow bounds-guards, and volume result builder.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import { NIFTI1_DEFAULT_MAX_VOXELS, Nifti1IoError } from "../cbctNiftiIo";
import {
	VolumeMetaNrrdError,
	type DecodedScalarVolume,
	type ParsedVolumeDimensions,
	type ScalarDataType,
	type VolumeFormatLabel,
	type VolumeIoParseOptions,
	type VolumeVec3,
} from "./types";

export const MAX_HEADER_SCAN_BYTES = 64 * 1024;
export const ASCII_DECODER = new TextDecoder("utf-8", { fatal: false });

/** Zero-copy view over `ArrayBuffer` or `Uint8Array` (shares backing storage). */
export function toUint8View(input: ArrayBuffer | Uint8Array): Uint8Array {
	return input instanceof Uint8Array
		? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
		: new Uint8Array(input);
}

export function bytesPerScalar(dtype: ScalarDataType): number {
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

export function clampInt16(value: number): number {
	if (!Number.isFinite(value)) return 0;
	const rounded = Math.round(value);
	if (rounded < -32768) return -32768;
	if (rounded > 32767) return 32767;
	return rounded;
}

export function sanitizeSpacing(raw: number | undefined): number {
	if (raw === undefined || !Number.isFinite(raw) || raw === 0) return 1;
	return Math.abs(raw);
}

export function sanitizeOrigin(raw: number | undefined): number {
	return raw !== undefined && Number.isFinite(raw) ? raw : 0;
}

export function resolveRescaleParams(options: VolumeIoParseOptions | undefined): {
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
} {
	const rescaleSlope =
		options?.rescaleSlope !== undefined &&
		Number.isFinite(options.rescaleSlope) &&
		options.rescaleSlope !== 0
			? options.rescaleSlope
			: 1;
	const rescaleIntercept =
		options?.rescaleIntercept !== undefined && Number.isFinite(options.rescaleIntercept)
			? options.rescaleIntercept
			: 0;
	return { rescaleSlope, rescaleIntercept };
}

export function parseNumberList(raw: string): number[] {
	return raw
		.trim()
		.split(/[\s,]+/)
		.filter((part) => part.length > 0)
		.map((part) => Number(part));
}

export function parseTupleVector(raw: string): number[] {
	const cleaned = raw.replace(/[()]/g, " ");
	return parseNumberList(cleaned);
}

/**
 * Validates strict 3D integer dimensions with overflow guards and memory cap
 * BEFORE allocating any voxel array (prevents RangeError / 20 GB OOM headers).
 */
export function validate3DDimensions(
	dims: readonly number[],
	formatLabel: VolumeFormatLabel,
	maxVoxels: number,
): ParsedVolumeDimensions {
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

function readBinaryScalar(
	view: DataView,
	off: number,
	dtype: ScalarDataType,
	littleEndian: boolean,
): number {
	switch (dtype) {
		case "int8":
			return view.getInt8(off);
		case "uint8":
			return view.getUint8(off);
		case "int16":
			return view.getInt16(off, littleEndian);
		case "uint16":
			return view.getUint16(off, littleEndian);
		case "int32":
			return view.getInt32(off, littleEndian);
		case "uint32":
			return view.getUint32(off, littleEndian);
		case "float32":
			return view.getFloat32(off, littleEndian);
		case "float64":
			return view.getFloat64(off, littleEndian);
	}
}

/**
 * Decodes raw binary scalars directly through a zero-copy `DataView` into a single `Int16Array`.
 */
export function decodeBinaryScalarsToInt16(params: {
	readonly rawBytes: Uint8Array;
	readonly totalVoxels: number;
	readonly dtype: ScalarDataType;
	readonly littleEndian: boolean;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
	readonly formatLabel: VolumeFormatLabel;
}): DecodedScalarVolume {
	const { rawBytes, totalVoxels, dtype, littleEndian, rescaleSlope, rescaleIntercept, formatLabel } =
		params;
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
		const rawVal = readBinaryScalar(view, i * elemBytes, dtype, littleEndian);
		const calibrated = isIdentity
			? clampInt16(rawVal)
			: clampInt16(rawVal * rescaleSlope + rescaleIntercept);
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
 * Pre-validates minimum possible byte length (`2 * N - 1`) before allocation so malformed
 * tiny files declaring giant dimensions fail immediately without allocating hundreds of MB.
 */
export function decodeAsciiScalarsToInt16(params: {
	readonly payloadBytes: Uint8Array;
	readonly totalVoxels: number;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
	readonly formatLabel: VolumeFormatLabel;
}): DecodedScalarVolume {
	const { payloadBytes, totalVoxels, rescaleSlope, rescaleIntercept, formatLabel } = params;
	const len = payloadBytes.byteLength;
	const minAsciiBytes = totalVoxels > 0 ? totalVoxels * 2 - 1 : 0;
	if (len < minAsciiBytes) {
		throw new VolumeMetaNrrdError(
			"TRUNCATED_DATA",
			`Текстовые данные ${formatLabel} обрезаны: получено ${len} байт, требуется не менее ${minAsciiBytes}.`,
		);
	}

	const data = new Int16Array(totalVoxels);
	const isIdentity = rescaleSlope === 1 && rescaleIntercept === 0;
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
		const calibrated = isIdentity
			? clampInt16(parsed)
			: clampInt16(parsed * rescaleSlope + rescaleIntercept);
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

export function buildVolumeResult(
	id: string,
	header: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
		readonly spacingMm: VolumeVec3;
		readonly originMm: VolumeVec3;
	},
	decoded: DecodedScalarVolume,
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

export function mapDecompressError(err: unknown, formatLabel: VolumeFormatLabel): never {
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
