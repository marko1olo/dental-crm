/**
 * niftiIo/types.ts — Layer 0 pure constants, contracts, and error type for NIfTI-1 (.nii / .nii.gz) I/O.
 * Zero runtime dependencies on sibling modules (DAG root).
 */

export const NIFTI1_HEADER_SIZE = 348;
export const NIFTI2_HEADER_SIZE = 540;
export const NIFTI1_VOX_OFFSET = 352;
export const NIFTI1_DEFAULT_MAX_VOXELS = 256_000_000;
export const DEFAULT_MAX_DECOMPRESSED_BYTES = 160 * 1024 * 1024;

export type NiftiFileKind = "nifti" | "nifti_gzip" | "other";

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

export type Nifti1IoErrorCode =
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

export class Nifti1IoError extends Error {
	public readonly code: Nifti1IoErrorCode;

	constructor(code: Nifti1IoErrorCode, message: string) {
		super(message);
		this.name = "Nifti1IoError";
		this.code = code;
	}
}

export type StreamDecompressFormat = "gzip" | "deflate";

export type StreamDecompressCancelErrorContext = {
	readonly module: string;
	readonly format: StreamDecompressFormat;
};

export type StreamDecompressCancelErrorHandler = (
	error: unknown,
	context: StreamDecompressCancelErrorContext,
) => void;

export interface StreamDecompressOptions {
	readonly maxOutputBytes?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly format?: StreamDecompressFormat | undefined;
	readonly onCancelError?: StreamDecompressCancelErrorHandler | undefined;
}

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
