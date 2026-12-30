/**
 * niftiIo/niftiHeaderParser.ts — Layer 2 pure zero-copy NIfTI-1 header inspection and bounds guards.
 * Also guards against truncated NIfTI-2 headers (< 540 B) and rejects malformed/oversized headers
 * with clear clinical Russian errors before any voxel allocation occurs.
 */

import { isGzipMagicBytes } from "./streamDecompress";
import {
	NIFTI1_DATATYPE_FLOAT32,
	NIFTI1_DATATYPE_INT8,
	NIFTI1_DATATYPE_INT16,
	NIFTI1_DATATYPE_INT32,
	NIFTI1_DATATYPE_UINT8,
	NIFTI1_DATATYPE_UINT16,
	NIFTI1_DEFAULT_MAX_VOXELS,
	NIFTI1_HEADER_SIZE,
	NIFTI1_VOX_OFFSET,
	NIFTI2_HEADER_SIZE,
	Nifti1IoError,
	type Nifti1HeaderInfo,
	type Nifti1SupportedDatatype,
} from "./types";

const DATATYPE_INFO_MAP: ReadonlyMap<
	number,
	{ readonly code: Nifti1SupportedDatatype; readonly bytes: number }
> = new Map([
	[NIFTI1_DATATYPE_UINT8, { code: NIFTI1_DATATYPE_UINT8, bytes: 1 }],
	[NIFTI1_DATATYPE_INT8, { code: NIFTI1_DATATYPE_INT8, bytes: 1 }],
	[NIFTI1_DATATYPE_INT16, { code: NIFTI1_DATATYPE_INT16, bytes: 2 }],
	[NIFTI1_DATATYPE_UINT16, { code: NIFTI1_DATATYPE_UINT16, bytes: 2 }],
	[NIFTI1_DATATYPE_INT32, { code: NIFTI1_DATATYPE_INT32, bytes: 4 }],
	[NIFTI1_DATATYPE_FLOAT32, { code: NIFTI1_DATATYPE_FLOAT32, bytes: 4 }],
]);

export function sanitizeSpacing(raw: number): number {
	if (!Number.isFinite(raw) || raw === 0) {
		return 1;
	}
	return Math.abs(raw);
}

export function sanitizeOrigin(raw: number): number {
	return Number.isFinite(raw) ? raw : 0;
}

function readAscii4(bytes: Uint8Array, offset: number): string {
	return String.fromCharCode(
		bytes[offset] ?? 0,
		bytes[offset + 1] ?? 0,
		bytes[offset + 2] ?? 0,
		bytes[offset + 3] ?? 0,
	);
}

function assertNotGzip(buffer: ArrayBuffer): void {
	if (buffer.byteLength >= 2 && isGzipMagicBytes(new Uint8Array(buffer, 0, 2))) {
		throw new Nifti1IoError(
			"COMPRESSED_UNSUPPORTED",
			"Получен сжатый архив NIfTI (.nii.gz). Сначала распакуйте его потоково в .nii.",
		);
	}
}

function detectByteOrder(view: DataView, byteLength: number): boolean {
	const hdrLe = view.getInt32(0, true);
	const hdrBe = view.getInt32(0, false);
	if (hdrLe === NIFTI1_HEADER_SIZE) return true;
	if (hdrBe === NIFTI1_HEADER_SIZE) return false;
	if (hdrLe === NIFTI2_HEADER_SIZE || hdrBe === NIFTI2_HEADER_SIZE) {
		if (byteLength < NIFTI2_HEADER_SIZE) {
			throw new Nifti1IoError(
				"TRUNCATED_HEADER",
				`Файл NIfTI-2 обрезан: получено ${byteLength} байт, минимум ${NIFTI2_HEADER_SIZE}.`,
			);
		}
		throw new Nifti1IoError(
			"INVALID_HEADER_SIZE",
			"Формат NIfTI-2 (заголовок 540 байт) пока не поддерживается. Пересохраните снимок в NIfTI-1.",
		);
	}
	throw new Nifti1IoError(
		"INVALID_HEADER_SIZE",
		`Некорректный размер заголовка NIfTI-1 (ожидалось ${NIFTI1_HEADER_SIZE}).`,
	);
}

function parseValidatedDimensions(
	view: DataView,
	littleEndian: boolean,
	maxVoxels: number,
): {
	readonly ndim: number;
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly totalVoxels: number;
} {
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
	return { ndim, width, height, depth, totalVoxels };
}

function parseSpatialTransform(
	view: DataView,
	littleEndian: boolean,
): {
	readonly originMm: { readonly x: number; readonly y: number; readonly z: number };
	readonly qformCode: number;
	readonly sformCode: number;
	readonly coordinateSystem: "RAS" | "LPS" | "UNKNOWN";
	readonly axisSigns: { readonly x: 1 | -1; readonly y: 1 | -1; readonly z: 1 | -1 };
	readonly sformRowX?: readonly [number, number, number, number] | undefined;
	readonly sformRowY?: readonly [number, number, number, number] | undefined;
	readonly sformRowZ?: readonly [number, number, number, number] | undefined;
} {
	const qformCode = view.getInt16(252, littleEndian);
	const sformCode = view.getInt16(254, littleEndian);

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
		return {
			originMm: { x: sanitizeOrigin(rx3), y: sanitizeOrigin(ry3), z: sanitizeOrigin(rz3) },
			qformCode,
			sformCode,
			// Standard NIfTI-1 sform uses RAS (+X Right, +Y Anterior, +Z Superior)
			coordinateSystem: "RAS",
			axisSigns: {
				x: Number.isFinite(rx0) && rx0 < 0 ? -1 : 1,
				y: Number.isFinite(ry1) && ry1 < 0 ? -1 : 1,
				z: Number.isFinite(rz2) && rz2 < 0 ? -1 : 1,
			},
			sformRowX: [rx0, rx1, rx2, rx3],
			sformRowY: [ry0, ry1, ry2, ry3],
			sformRowZ: [rz0, rz1, rz2, rz3],
		};
	}

	if (qformCode > 0) {
		const qfac = view.getFloat32(76, littleEndian);
		return {
			originMm: {
				x: sanitizeOrigin(view.getFloat32(268, littleEndian)),
				y: sanitizeOrigin(view.getFloat32(272, littleEndian)),
				z: sanitizeOrigin(view.getFloat32(276, littleEndian)),
			},
			qformCode,
			sformCode,
			coordinateSystem: "RAS",
			axisSigns: {
				x: 1,
				y: 1,
				z: Number.isFinite(qfac) && qfac < 0 ? -1 : 1,
			},
		};
	}

	return {
		originMm: { x: 0, y: 0, z: 0 },
		qformCode,
		sformCode,
		coordinateSystem: "UNKNOWN",
		axisSigns: { x: 1, y: 1, z: 1 },
	};
}

function validateVoxOffsetAndSize(
	view: DataView,
	littleEndian: boolean,
	byteLength: number,
	totalVoxels: number,
	bytesPerVoxel: number,
): number {
	const rawVoxOffset = view.getFloat32(108, littleEndian);
	const voxOffset = Number.isFinite(rawVoxOffset) ? Math.floor(rawVoxOffset) : NIFTI1_VOX_OFFSET;
	if (!Number.isSafeInteger(voxOffset) || voxOffset < NIFTI1_HEADER_SIZE || voxOffset >= byteLength) {
		throw new Nifti1IoError(
			"TRUNCATED_DATA",
			`Некорректное смещение воксельных данных vox_offset=${voxOffset}.`,
		);
	}
	const payloadBytes = totalVoxels * bytesPerVoxel;
	if (!Number.isSafeInteger(payloadBytes) || payloadBytes < 0) {
		throw new Nifti1IoError(
			"INVALID_DIMENSIONS",
			"Переполнение размера блока воксельных данных NIfTI-1.",
		);
	}
	const requiredBytes = voxOffset + payloadBytes;
	if (!Number.isSafeInteger(requiredBytes) || byteLength < requiredBytes) {
		throw new Nifti1IoError(
			"TRUNCATED_DATA",
			`Данные NIfTI-1 обрезаны: получено ${byteLength} байт, требуется ${requiredBytes}.`,
		);
	}
	return voxOffset;
}

/**
 * Inspects and strictly validates the 348-byte NIfTI-1 header without allocating voxel data.
 */
export function inspectNifti1Header(
	buffer: ArrayBuffer,
	maxVoxels = NIFTI1_DEFAULT_MAX_VOXELS,
): Nifti1HeaderInfo {
	assertNotGzip(buffer);
	if (buffer.byteLength < NIFTI1_HEADER_SIZE) {
		throw new Nifti1IoError(
			"TRUNCATED_HEADER",
			`Файл NIfTI-1 обрезан: получено ${buffer.byteLength} байт, минимум ${NIFTI1_HEADER_SIZE}.`,
		);
	}

	const view = new DataView(buffer);
	const littleEndian = detectByteOrder(view, buffer.byteLength);
	const magic = readAscii4(new Uint8Array(buffer, 0, NIFTI1_HEADER_SIZE), 344);
	if (magic !== "n+1\0") {
		throw new Nifti1IoError(
			"INVALID_MAGIC",
			`Неподдерживаемая сигнатура NIfTI-1: ожидалось "n+1\\0".`,
		);
	}

	const { ndim, width, height, depth, totalVoxels } = parseValidatedDimensions(
		view,
		littleEndian,
		maxVoxels,
	);

	const datatypeRaw = view.getInt16(70, littleEndian);
	const bitpix = view.getInt16(72, littleEndian);
	const dtypeInfo = DATATYPE_INFO_MAP.get(datatypeRaw);
	if (!dtypeInfo) {
		throw new Nifti1IoError(
			"UNSUPPORTED_DATATYPE",
			`Неподдерживаемый тип данных NIfTI-1: datatype=${datatypeRaw} (bitpix=${bitpix}).`,
		);
	}

	const voxOffset = validateVoxOffsetAndSize(
		view,
		littleEndian,
		buffer.byteLength,
		totalVoxels,
		dtypeInfo.bytes,
	);

	const rawSlope = view.getFloat32(112, littleEndian);
	const rawInter = view.getFloat32(116, littleEndian);
	const hasValidSlope = Number.isFinite(rawSlope) && rawSlope !== 0;
	const sclSlope = hasValidSlope ? rawSlope : 1;
	const sclInter = hasValidSlope && Number.isFinite(rawInter) ? rawInter : 0;

	const spacingMm = {
		x: sanitizeSpacing(view.getFloat32(80, littleEndian)),
		y: sanitizeSpacing(view.getFloat32(84, littleEndian)),
		z: sanitizeSpacing(view.getFloat32(88, littleEndian)),
	};
	const spatial = parseSpatialTransform(view, littleEndian);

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
		spacingMm,
		...spatial,
		magic,
	};
}
