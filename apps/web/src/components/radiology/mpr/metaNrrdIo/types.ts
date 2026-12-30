/**
 * metaNrrdIo/types.ts — Layer 0 pure contracts and error type for NRRD & MetaImage 3D readers.
 * Zero runtime dependencies on sibling modules (DAG root).
 */

export type VolumeMetaNrrdKind = "nrrd" | "mhd" | "mha" | "other";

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

export interface VolumeVec3 {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

export interface ParsedVolumeDimensions {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly totalVoxels: number;
}

export interface DecodedScalarVolume {
	readonly data: Int16Array;
	readonly minHU: number;
	readonly maxHU: number;
}

export interface ParsedNrrdHeader {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly totalVoxels: number;
	readonly dtype: ScalarDataType;
	readonly encoding: string;
	readonly littleEndian: boolean;
	readonly spacingMm: VolumeVec3;
	readonly originMm: VolumeVec3;
	readonly payloadBytes: Uint8Array;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
}

export interface ParsedMetaImageHeader {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly totalVoxels: number;
	readonly dtype: ScalarDataType;
	readonly compressed: boolean;
	readonly compressedDataSize: number | null;
	readonly littleEndian: boolean;
	readonly isBinary: boolean;
	readonly spacingMm: VolumeVec3;
	readonly originMm: VolumeVec3;
	readonly payloadBytes: Uint8Array;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
}

export type VolumeFormatLabel = "NRRD" | "MetaImage";
