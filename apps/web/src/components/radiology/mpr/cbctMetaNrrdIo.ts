/**
 * cbctMetaNrrdIo.ts — Thin facade for pure TypeScript 3D NRRD (.nrrd) and
 * MetaImage (.mhd/.raw, .mha) readers for CBCT Int16Array volumes (zero native deps).
 *
 * Delegates to cohesive acyclic DAG modules under `./metaNrrdIo/`:
 * - `types.ts` (Layer 0: pure contracts & `VolumeMetaNrrdError`)
 * - `scalarDecoders.ts` (Layer 1: zero-copy DataView/ASCII decoders & bounds-guards)
 * - `nrrdFormat.ts` (Layer 2: NRRD header parser & decoder)
 * - `metaImageFormat.ts` (Layer 2: MetaImage header parser & decoder)
 *
 * Memory & integrity guarantees (4 GB RAM / HDD safe):
 * - Validates dimensions === 3 (rejects 2D/4D explicitly).
 * - Enforces integer overflow checks, `maxVoxels`, and pre-alloc ASCII size guards.
 * - Zero intermediate `Int16Array`/`ArrayBuffer` copies; streaming gzip/zlib bomb guard.
 * - 100% export parity with all existing callers.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	DEFAULT_MAX_DECOMPRESSED_BYTES,
	decompressStreamWithLimit,
	isGzipMagicBytes,
} from "./cbctNiftiIo";
import {
	decodeMetaImageWithHeader,
	parseMetaImageHeaderAndPayload,
} from "./metaNrrdIo/metaImageFormat";
import {
	decodeNrrdWithHeader,
	parseNrrdHeaderAndPayload,
} from "./metaNrrdIo/nrrdFormat";
import {
	bytesPerScalar,
	decodeBinaryScalarsToInt16,
	buildVolumeResult,
	mapDecompressError,
	toUint8View,
} from "./metaNrrdIo/scalarDecoders";
import {
	VolumeMetaNrrdError,
	type ScalarDataType,
	type VolumeIoParseOptions,
	type VolumeMetaNrrdErrorCode,
	type VolumeMetaNrrdKind,
} from "./metaNrrdIo/types";

export { VolumeMetaNrrdError };
export type {
	ScalarDataType,
	VolumeIoParseOptions,
	VolumeMetaNrrdErrorCode,
	VolumeMetaNrrdKind,
};

export function classifyVolumeMetaNrrdFileName(fileName: string): VolumeMetaNrrdKind {
	const clean = fileName.trim().toLowerCase();
	if (clean.endsWith(".nrrd")) return "nrrd";
	if (clean.endsWith(".mhd")) return "mhd";
	if (clean.endsWith(".mha")) return "mha";
	return "other";
}

function resolveMaxDecompressedBytes(options: VolumeIoParseOptions | undefined): number {
	return options?.maxDecompressedBytes !== undefined &&
		Number.isFinite(options.maxDecompressedBytes) &&
		options.maxDecompressedBytes > 0
		? Math.floor(options.maxDecompressedBytes)
		: DEFAULT_MAX_DECOMPRESSED_BYTES;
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
		const maxDecompressedBytes = resolveMaxDecompressedBytes(options);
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
	return decodeMetaImageWithHeader(
		header,
		header.payloadBytes,
		options?.id ?? "metaimage-volume",
		options?.patientName,
	);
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
		return decodeMetaImageWithHeader(
			header,
			header.payloadBytes,
			options?.id ?? "metaimage-volume",
			options?.patientName,
		);
	}

	const maxDecompressedBytes = resolveMaxDecompressedBytes(options);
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

	return decodeMetaImageWithHeader(
		header,
		rawBytes,
		options?.id ?? "metaimage-volume",
		options?.patientName,
	);
}
