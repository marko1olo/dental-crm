/**
 * metaNrrdIo/nrrdFormat.ts — Layer 2 NRRD header parser and scalar volume decoder.
 * Uses zero-copy `subarray` for embedded payloads and strict header/dimension guards.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import { NIFTI1_DEFAULT_MAX_VOXELS } from "../cbctNiftiIo";
import {
	ASCII_DECODER,
	MAX_HEADER_SCAN_BYTES,
	buildVolumeResult,
	decodeAsciiScalarsToInt16,
	decodeBinaryScalarsToInt16,
	parseNumberList,
	parseTupleVector,
	resolveRescaleParams,
	sanitizeOrigin,
	sanitizeSpacing,
	toUint8View,
	validate3DDimensions,
} from "./scalarDecoders";
import {
	VolumeMetaNrrdError,
	type ParsedNrrdHeader,
	type ScalarDataType,
	type VolumeIoParseOptions,
} from "./types";

const NRRD_TYPE_MAP: ReadonlyMap<string, ScalarDataType> = new Map<string, ScalarDataType>([
	["signed char", "int8"],
	["int8", "int8"],
	["int8_t", "int8"],
	["uchar", "uint8"],
	["unsigned char", "uint8"],
	["uint8", "uint8"],
	["uint8_t", "uint8"],
	["short", "int16"],
	["short int", "int16"],
	["signed short", "int16"],
	["signed short int", "int16"],
	["int16", "int16"],
	["int16_t", "int16"],
	["ushort", "uint16"],
	["unsigned short", "uint16"],
	["unsigned short int", "uint16"],
	["uint16", "uint16"],
	["uint16_t", "uint16"],
	["int", "int32"],
	["signed int", "int32"],
	["int32", "int32"],
	["int32_t", "int32"],
	["uint", "uint32"],
	["unsigned int", "uint32"],
	["uint32", "uint32"],
	["uint32_t", "uint32"],
	["float", "float32"],
	["double", "float64"],
]);

function parseNrrdType(rawType: string): ScalarDataType | null {
	const norm = rawType.trim().toLowerCase().replace(/\s+/g, " ");
	return NRRD_TYPE_MAP.get(norm) ?? null;
}

function parseSpaceDirectionsSpacing(raw: string): [number, number, number] | null {
	const matches = Array.from(raw.matchAll(/\(([^)]+)\)/g));
	if (matches.length !== 3) return null;
	const norms: number[] = [];
	for (const match of matches) {
		const vecText = match[1];
		if (!vecText) return null;
		const comps = vecText.split(",").map((s) => Number(s.trim()));
		if (comps.length === 0 || comps.some((n) => !Number.isFinite(n))) return null;
		const norm = Math.hypot(...comps);
		norms.push(norm > 0 ? norm : 1);
	}
	return [norms[0] ?? 1, norms[1] ?? 1, norms[2] ?? 1];
}

function findBlankLineSeparator(
	bytes: Uint8Array,
): { readonly headerEnd: number; readonly dataStart: number } | null {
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

function parseNrrdHeaderFields(lines: readonly string[]): Map<string, string> {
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
	return fields;
}

function resolveNrrdPayload(
	bytes: Uint8Array,
	fields: ReadonlyMap<string, string>,
	sep: { readonly headerEnd: number; readonly dataStart: number } | null,
	options: VolumeIoParseOptions | undefined,
): Uint8Array {
	if (options?.externalData !== undefined) {
		return toUint8View(options.externalData);
	}
	if (fields.has("data file") || fields.has("datafile")) {
		throw new VolumeMetaNrrdError(
			"MISSING_DATA_BUFFER",
			"Для файла NRRD с внешним блоком данных не передан буфер вокселей.",
		);
	}
	if (sep) {
		return bytes.subarray(sep.dataStart);
	}
	throw new VolumeMetaNrrdError(
		"TRUNCATED_DATA",
		"В файле NRRD отсутствует разделитель заголовка и блока данных.",
	);
}

export function parseNrrdHeaderAndPayload(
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
		throw new VolumeMetaNrrdError(
			"INVALID_FORMAT",
			"Неизвестный формат объёма: ожидался заголовок NRRD.",
		);
	}

	const fields = parseNrrdHeaderFields(lines);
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

	const payloadBytes = resolveNrrdPayload(bytes, fields, sep, options);
	const { rescaleSlope, rescaleIntercept } = resolveRescaleParams(options);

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

export function decodeNrrdWithHeader(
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
