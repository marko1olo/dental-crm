/**
 * niftiIo/volumeCodec.ts — Layer 3 single-allocation NIfTI-1 voxel decoder and serializer.
 * Keeps zero intermediate `Int16Array` copies (one allocation for parsed volumes) and
 * zero-copy `DataView` / `Int16Array` views over input buffers.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import { inspectNifti1Header, sanitizeOrigin, sanitizeSpacing } from "./niftiHeaderParser";
import {
	NIFTI1_DATATYPE_FLOAT32,
	NIFTI1_DATATYPE_INT8,
	NIFTI1_DATATYPE_INT16,
	NIFTI1_DATATYPE_INT32,
	NIFTI1_DATATYPE_UINT8,
	NIFTI1_DATATYPE_UINT16,
	NIFTI1_HEADER_SIZE,
	NIFTI1_VOX_OFFSET,
	Nifti1IoError,
	type Nifti1HeaderInfo,
	type Nifti1ParseOptions,
	type Nifti1SupportedDatatype,
} from "./types";

function clampInt16(value: number): number {
	if (!Number.isFinite(value)) return 0;
	const rounded = Math.round(value);
	if (rounded < -32768) return -32768;
	if (rounded > 32767) return 32767;
	return rounded;
}

function isHostLittleEndian(): boolean {
	const buf = new ArrayBuffer(2);
	new DataView(buf).setUint16(0, 0x0102, true);
	return new Uint8Array(buf)[0] === 0x02;
}

function readNiftiVoxel(
	view: DataView,
	datatype: Nifti1SupportedDatatype,
	voxOffset: number,
	voxelIndex: number,
	littleEndian: boolean,
): number {
	switch (datatype) {
		case NIFTI1_DATATYPE_UINT8:
			return view.getUint8(voxOffset + voxelIndex);
		case NIFTI1_DATATYPE_INT8:
			return view.getInt8(voxOffset + voxelIndex);
		case NIFTI1_DATATYPE_INT16:
			return view.getInt16(voxOffset + voxelIndex * 2, littleEndian);
		case NIFTI1_DATATYPE_UINT16:
			return view.getUint16(voxOffset + voxelIndex * 2, littleEndian);
		case NIFTI1_DATATYPE_INT32:
			return view.getInt32(voxOffset + voxelIndex * 4, littleEndian);
		case NIFTI1_DATATYPE_FLOAT32:
			return view.getFloat32(voxOffset + voxelIndex * 4, littleEndian);
	}
}

function decodeSequentialVoxels(
	buffer: ArrayBuffer,
	view: DataView,
	header: Nifti1HeaderInfo,
	data: Int16Array,
	totalVoxels: number,
	useAlignedInt16: boolean,
	isIdentityScaling: boolean,
): { readonly minHU: number; readonly maxHU: number } {
	let minHU = 32767;
	let maxHU = -32768;
	if (useAlignedInt16) {
		const src = new Int16Array(buffer, header.voxOffset, totalVoxels);
		data.set(src);
		for (let i = 0; i < totalVoxels; i++) {
			const val = data[i] ?? 0;
			if (val < minHU) minHU = val;
			if (val > maxHU) maxHU = val;
		}
		return { minHU, maxHU };
	}

	const { datatype, voxOffset, littleEndian, sclSlope, sclInter } = header;
	for (let i = 0; i < totalVoxels; i++) {
		const rawVal = readNiftiVoxel(view, datatype, voxOffset, i, littleEndian);
		const calibrated = isIdentityScaling
			? clampInt16(rawVal)
			: clampInt16(rawVal * sclSlope + sclInter);
		data[i] = calibrated;
		if (calibrated < minHU) minHU = calibrated;
		if (calibrated > maxHU) maxHU = calibrated;
	}
	return { minHU, maxHU };
}

function decodeFlippedVoxels(
	buffer: ArrayBuffer,
	view: DataView,
	header: Nifti1HeaderInfo,
	data: Int16Array,
	useAlignedInt16: boolean,
	isIdentityScaling: boolean,
	flipX: boolean,
	flipY: boolean,
	flipZ: boolean,
): { readonly minHU: number; readonly maxHU: number } {
	const { width, height, depth, datatype, voxOffset, littleEndian, sclSlope, sclInter } = header;
	const sliceStride = width * height;
	const alignedSrc = useAlignedInt16
		? new Int16Array(buffer, voxOffset, sliceStride * depth)
		: null;
	let minHU = 32767;
	let maxHU = -32768;

	for (let z = 0; z < depth; z++) {
		const dstZ = flipZ ? depth - 1 - z : z;
		const srcZOff = z * sliceStride;
		const dstZOff = dstZ * sliceStride;
		for (let y = 0; y < height; y++) {
			const dstY = flipY ? height - 1 - y : y;
			const srcYOff = srcZOff + y * width;
			const dstYOff = dstZOff + dstY * width;
			for (let x = 0; x < width; x++) {
				const dstX = flipX ? width - 1 - x : x;
				let val: number;
				if (alignedSrc) {
					val = alignedSrc[srcYOff + x] ?? 0;
				} else {
					const rawVal = readNiftiVoxel(view, datatype, voxOffset, srcYOff + x, littleEndian);
					val = isIdentityScaling
						? clampInt16(rawVal)
						: clampInt16(rawVal * sclSlope + sclInter);
				}
				data[dstYOff + dstX] = val;
				if (val < minHU) minHU = val;
				if (val > maxHU) maxHU = val;
			}
		}
	}
	return { minHU, maxHU };
}

/**
 * Parses a single-file NIfTI-1 (`.nii`) buffer into a calibrated `CbctVoxelVolume` (`Int16Array`).
 * Performs axis orientation flips in a single pass with ONE `Int16Array` allocation.
 */
export function parseNifti1Volume(
	buffer: ArrayBuffer,
	options?: Nifti1ParseOptions,
): CbctVoxelVolume {
	const header = inspectNifti1Header(buffer, options?.maxVoxels);
	const { width, height, depth } = header;
	const totalVoxels = width * height * depth;
	const data = new Int16Array(totalVoxels);
	const view = new DataView(buffer);
	const isIdentityScaling = header.sclSlope === 1 && header.sclInter === 0;
	const canUseAlignedInt16 =
		header.datatype === NIFTI1_DATATYPE_INT16 &&
		isIdentityScaling &&
		header.littleEndian === isHostLittleEndian() &&
		header.voxOffset % 2 === 0;

	const normalize = options?.normalizeAxisOrientation !== false;
	const flipX = normalize && header.axisSigns.x === -1;
	const flipY = normalize && header.axisSigns.y === -1;
	const flipZ = normalize && header.axisSigns.z === -1;
	const needsFlip = flipX || flipY || flipZ;

	const range = needsFlip
		? decodeFlippedVoxels(
				buffer,
				view,
				header,
				data,
				canUseAlignedInt16,
				isIdentityScaling,
				flipX,
				flipY,
				flipZ,
			)
		: decodeSequentialVoxels(
				buffer,
				view,
				header,
				data,
				totalVoxels,
				canUseAlignedInt16,
				isIdentityScaling,
			);

	const minHU = totalVoxels === 0 ? 0 : range.minHU;
	const maxHU = totalVoxels === 0 ? 0 : range.maxHU;
	const finalOrigin = needsFlip
		? {
				x: flipX ? header.originMm.x - (width - 1) * header.spacingMm.x : header.originMm.x,
				y: flipY ? header.originMm.y - (height - 1) * header.spacingMm.y : header.originMm.y,
				z: flipZ ? header.originMm.z - (depth - 1) * header.spacingMm.z : header.originMm.z,
			}
		: header.originMm;

	return {
		id: options?.id ?? "nifti1-volume",
		dimensions: { width, height, depth },
		spacingMm: header.spacingMm,
		originMm: finalOrigin,
		physicalSizeMm: {
			x: width * header.spacingMm.x,
			y: height * header.spacingMm.y,
			z: depth * header.spacingMm.z,
		},
		data,
		minHU,
		maxHU,
		rescaleSlope: 1,
		rescaleIntercept: 0,
		isCalibrated: true,
		isDisposed: false,
		...(flipX ? { isFlippedX: true } : {}),
		...(flipY ? { isFlippedY: true } : {}),
		...(options?.patientName !== undefined ? { patientName: options.patientName } : {}),
	};
}

/**
 * Serializes an `Int16Array` `CbctVoxelVolume` into a standards-compliant little-endian NIfTI-1 (`.nii`) buffer.
 */
export function serializeVolumeToNifti1(volume: CbctVoxelVolume): ArrayBuffer {
	if (volume.isDisposed || !(volume.data instanceof Int16Array)) {
		throw new Nifti1IoError(
			"INVALID_VOLUME",
			"Объём КТ не загружен или не содержит Int16Array данных для экспорта в NIfTI-1.",
		);
	}

	const { width, height, depth } = volume.dimensions;
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		!Number.isInteger(depth) ||
		width <= 0 ||
		height <= 0 ||
		depth <= 0 ||
		width > 32767 ||
		height > 32767 ||
		depth > 32767
	) {
		throw new Nifti1IoError(
			"INVALID_DIMENSIONS",
			`Размеры объёма выходят за пределы формата NIfTI-1 (int16): ${width}×${height}×${depth}.`,
		);
	}

	const totalVoxels = width * height * depth;
	if (volume.data.length < totalVoxels) {
		throw new Nifti1IoError(
			"TRUNCATED_DATA",
			`Недостаточно вокселей для экспорта: есть ${volume.data.length}, требуется ${totalVoxels}.`,
		);
	}

	const sx = sanitizeSpacing(volume.spacingMm.x);
	const sy = sanitizeSpacing(volume.spacingMm.y);
	const sz = sanitizeSpacing(volume.spacingMm.z);
	const ox = sanitizeOrigin(volume.originMm.x);
	const oy = sanitizeOrigin(volume.originMm.y);
	const oz = sanitizeOrigin(volume.originMm.z);

	const totalBytes = NIFTI1_VOX_OFFSET + totalVoxels * 2;
	const buffer = new ArrayBuffer(totalBytes);
	const view = new DataView(buffer);

	// sizeof_hdr = 348 (little-endian)
	view.setInt32(0, NIFTI1_HEADER_SIZE, true);

	// dim[0..7]
	view.setInt16(40, 3, true);
	view.setInt16(42, width, true);
	view.setInt16(44, height, true);
	view.setInt16(46, depth, true);
	view.setInt16(48, 1, true);
	view.setInt16(50, 1, true);
	view.setInt16(52, 1, true);
	view.setInt16(54, 1, true);

	// datatype = INT16 (4), bitpix = 16
	view.setInt16(70, NIFTI1_DATATYPE_INT16, true);
	view.setInt16(72, 16, true);

	// pixdim[0..7]
	view.setFloat32(76, 1, true);
	view.setFloat32(80, sx, true);
	view.setFloat32(84, sy, true);
	view.setFloat32(88, sz, true);
	view.setFloat32(92, 1, true);
	view.setFloat32(96, 1, true);
	view.setFloat32(100, 1, true);
	view.setFloat32(104, 1, true);

	// vox_offset = 352, scl_slope = 1, scl_inter = 0
	view.setFloat32(108, NIFTI1_VOX_OFFSET, true);
	view.setFloat32(112, 1, true);
	view.setFloat32(116, 0, true);

	// xyzt_units = NIFTI_UNITS_MM (2)
	view.setUint8(123, 2);

	// qform_code = 0, sform_code = 1 (NIFTI_XFORM_SCANNER_ANAT)
	view.setInt16(252, 0, true);
	view.setInt16(254, 1, true);

	// srow_x, srow_y, srow_z
	view.setFloat32(280, sx, true);
	view.setFloat32(284, 0, true);
	view.setFloat32(288, 0, true);
	view.setFloat32(292, ox, true);
	view.setFloat32(296, 0, true);
	view.setFloat32(300, sy, true);
	view.setFloat32(304, 0, true);
	view.setFloat32(308, oy, true);
	view.setFloat32(312, 0, true);
	view.setFloat32(316, 0, true);
	view.setFloat32(320, sz, true);
	view.setFloat32(324, oz, true);

	// magic = "n+1\0"
	view.setUint8(344, 0x6e); // 'n'
	view.setUint8(345, 0x2b); // '+'
	view.setUint8(346, 0x31); // '1'
	view.setUint8(347, 0x00); // '\0'

	// Copy voxel data in little-endian Int16 order
	if (isHostLittleEndian()) {
		const dst = new Int16Array(buffer, NIFTI1_VOX_OFFSET, totalVoxels);
		dst.set(volume.data.subarray(0, totalVoxels));
	} else {
		for (let i = 0; i < totalVoxels; i++) {
			view.setInt16(NIFTI1_VOX_OFFSET + i * 2, volume.data[i] ?? 0, true);
		}
	}

	return buffer;
}
