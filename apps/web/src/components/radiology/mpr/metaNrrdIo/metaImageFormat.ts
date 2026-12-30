/**
 * metaNrrdIo/metaImageFormat.ts — Layer 2 MetaImage (.mhd/.raw, .mha) header parser
 * and scalar volume decoder with zero-copy `LOCAL` payload slicing and header guards.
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
	resolveRescaleParams,
	sanitizeOrigin,
	sanitizeSpacing,
	toUint8View,
	validate3DDimensions,
} from "./scalarDecoders";
import {
	VolumeMetaNrrdError,
	type ParsedMetaImageHeader,
	type ScalarDataType,
	type VolumeIoParseOptions,
} from "./types";

const META_IMAGE_TYPE_MAP: ReadonlyMap<string, ScalarDataType> = new Map<string, ScalarDataType>([
	["MET_CHAR", "int8"],
	["MET_UCHAR", "uint8"],
	["MET_SHORT", "int16"],
	["MET_USHORT", "uint16"],
	["MET_INT", "int32"],
	["MET_UINT", "uint32"],
	["MET_FLOAT", "float32"],
	["MET_DOUBLE", "float64"],
]);

function parseMetaImageType(rawType: string): ScalarDataType | null {
	return META_IMAGE_TYPE_MAP.get(rawType.trim().toUpperCase()) ?? null;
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

function parseMetaImageFields(headerText: string): Map<string, string> {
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
	return fields;
}

function resolveMetaImagePayload(
	headerBytes: Uint8Array | null,
	dataFile: string,
	options: VolumeIoParseOptions | undefined,
): Uint8Array {
	if (options?.externalData !== undefined) {
		return toUint8View(options.externalData);
	}
	if (dataFile.toUpperCase() === "LOCAL" && headerBytes) {
		const dataStart = findMetaLocalDataStart(headerBytes);
		if (dataStart === null) {
			throw new VolumeMetaNrrdError(
				"TRUNCATED_DATA",
				"В файле MetaImage (.mha) не найден блок LOCAL данных.",
			);
		}
		return headerBytes.subarray(dataStart);
	}
	throw new VolumeMetaNrrdError(
		"MISSING_DATA_BUFFER",
		`Для MetaImage (.mhd) не передан файл данных "${dataFile || ".raw"}".`,
	);
}

function readMetaImageVecField(
	fields: ReadonlyMap<string, string>,
	primaryKey: string,
	fallbackKey: string,
): number[] {
	const primary = fields.get(primaryKey);
	if (primary) return parseNumberList(primary);
	const fallback = fields.get(fallbackKey);
	return fallback ? parseNumberList(fallback) : [];
}

export function parseMetaImageHeaderAndPayload(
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

	if (headerText.trim().length === 0) {
		throw new VolumeMetaNrrdError(
			"TRUNCATED_HEADER",
			"Файл MetaImage пуст или заголовок обрезан.",
		);
	}

	const fields = parseMetaImageFields(headerText);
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

	const dimSizeRaw = fields.get("dimsize");
	const dims = dimSizeRaw ? parseNumberList(dimSizeRaw) : [];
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

	const spacingNums = readMetaImageVecField(fields, "elementspacing", "elementsize");
	const spacingMm = {
		x: sanitizeSpacing(spacingNums[0]),
		y: sanitizeSpacing(spacingNums[1]),
		z: sanitizeSpacing(spacingNums[2]),
	};

	const originNums = readMetaImageVecField(fields, "offset", "origin");
	const originMm = {
		x: sanitizeOrigin(originNums[0]),
		y: sanitizeOrigin(originNums[1]),
		z: sanitizeOrigin(originNums[2]),
	};

	const dataFile = (fields.get("elementdatafile") ?? "").trim();
	const payloadBytes = resolveMetaImagePayload(headerBytes, dataFile, options);
	const { rescaleSlope, rescaleIntercept } = resolveRescaleParams(options);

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

export function decodeMetaImageWithHeader(
	header: ParsedMetaImageHeader,
	rawBytes: Uint8Array,
	id: string,
	patientName?: string | undefined,
): CbctVoxelVolume {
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

	return buildVolumeResult(id, header, decoded, patientName);
}
