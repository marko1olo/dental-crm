/**
 * cbctNiftiIo.ts — Thin facade for pure TypeScript NIfTI-1 (.nii / .nii.gz) reader & writer
 * for CBCT Int16Array volumes.
 *
 * Delegates to cohesive acyclic DAG modules under `./niftiIo/`:
 * - `types.ts` (Layer 0: constants, contracts, `Nifti1IoError`, filename classifiers)
 * - `streamDecompress.ts` (Layer 1: gzip magic, streaming `DecompressionStream` byte-cap guard)
 * - `headerParser.ts` (Layer 2: zero-copy header inspection, NIfTI-1/2 truncation & bounds guards)
 * - `volumeCodec.ts` (Layer 3: single-allocation voxel decode/flip & little-endian serializer)
 *
 * 100% export parity with all existing callers.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import { inspectNifti1Header } from "./niftiIo/niftiHeaderParser";
import {
	decompressStreamWithLimit,
	isGzipMagicBytes,
	setDefaultDecompressDebugLogger,
	toOwnedArrayBuffer,
} from "./niftiIo/streamDecompress";
import {
	DEFAULT_MAX_DECOMPRESSED_BYTES,
	NIFTI1_DATATYPE_FLOAT32,
	NIFTI1_DATATYPE_INT8,
	NIFTI1_DATATYPE_INT16,
	NIFTI1_DATATYPE_INT32,
	NIFTI1_DATATYPE_UINT8,
	NIFTI1_DATATYPE_UINT16,
	NIFTI1_DEFAULT_MAX_VOXELS,
	NIFTI1_HEADER_SIZE,
	NIFTI1_VOX_OFFSET,
	Nifti1IoError,
	classifyNiftiFileName,
	isCompressedNiftiFileName,
	isNiftiFileName,
	type Nifti1HeaderInfo,
	type Nifti1ParseOptions,
	type Nifti1SupportedDatatype,
	type NiftiFileKind,
	type StreamDecompressCancelErrorContext,
	type StreamDecompressCancelErrorHandler,
	type StreamDecompressFormat,
	type StreamDecompressOptions,
} from "./niftiIo/types";
import { parseNifti1Volume, serializeVolumeToNifti1 } from "./niftiIo/volumeCodec";

export {
	DEFAULT_MAX_DECOMPRESSED_BYTES,
	NIFTI1_DATATYPE_FLOAT32,
	NIFTI1_DATATYPE_INT8,
	NIFTI1_DATATYPE_INT16,
	NIFTI1_DATATYPE_INT32,
	NIFTI1_DATATYPE_UINT8,
	NIFTI1_DATATYPE_UINT16,
	NIFTI1_DEFAULT_MAX_VOXELS,
	NIFTI1_HEADER_SIZE,
	NIFTI1_VOX_OFFSET,
	Nifti1IoError,
	classifyNiftiFileName,
	decompressStreamWithLimit,
	inspectNifti1Header,
	isCompressedNiftiFileName,
	isGzipMagicBytes,
	isNiftiFileName,
	parseNifti1Volume,
	serializeVolumeToNifti1,
	setDefaultDecompressDebugLogger,
};

export type {
	Nifti1HeaderInfo,
	Nifti1ParseOptions,
	Nifti1SupportedDatatype,
	NiftiFileKind,
	StreamDecompressCancelErrorContext,
	StreamDecompressCancelErrorHandler,
	StreamDecompressFormat,
	StreamDecompressOptions,
};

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
