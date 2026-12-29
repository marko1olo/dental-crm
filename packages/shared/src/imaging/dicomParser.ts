/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CLINICAL DICOM PARSER & METADATA EXTRACTOR
 * High-performance binary parser for dental radiography & CBCT slices
 * ═══════════════════════════════════════════════════════════════════════════
 */

export interface VoxelSpacing3D {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

export interface ParsedDicomDataset {
	readonly patientId: string | null;
	readonly patientName: string | null;
	readonly modality: string | null;
	readonly studyInstanceUid: string | null;
	readonly seriesInstanceUid: string | null;
	readonly sopInstanceUid: string | null;
	readonly studyDate: string | null;
	readonly studyDescription: string | null;
	readonly seriesDescription: string | null;
	readonly instanceNumber: number | null;
	readonly rows: number;
	readonly columns: number;
	readonly bitsAllocated: number;
	readonly bitsStored: number;
	readonly highBit: number;
	readonly pixelRepresentation: number; // 0 = unsigned, 1 = 2's complement
	readonly samplesPerPixel: number;
	readonly pixelSpacing: readonly [number, number]; // [rowSpacingMm, colSpacingMm]
	readonly sliceThickness: number; // thickness in mm
	readonly sliceLocation: number | null;
	readonly imagePositionPatient: readonly [number, number, number] | null;
	readonly imageOrientationPatient: readonly [number, number, number, number, number, number] | null;
	readonly rescaleIntercept: number;
	readonly rescaleSlope: number;
	readonly windowCenter: number;
	readonly windowWidth: number;
	readonly photometricInterpretation: string;
	readonly voxelSpacing: VoxelSpacing3D;
	readonly hasPreamble: boolean;
	readonly transferSyntaxUid: string | null;
	readonly warnings: readonly string[];
}

export const LONG_EXPLICIT_VRS: ReadonlySet<string> = new Set([
	"OB",
	"OD",
	"OF",
	"OL",
	"OV",
	"OW",
	"SQ",
	"UC",
	"UR",
	"UT",
	"UN",
]);

export function cleanDicomString(bytes: Uint8Array): string | null {
	let str = "";
	for (let i = 0; i < bytes.length; i++) {
		const code = bytes[i];
		if (code === undefined || code === 0) continue; // skip null terminators
		str += String.fromCharCode(code);
	}
	const cleaned = str.replace(/\^/g, " ").replace(/\s+/g, " ").trim();
	return cleaned.length > 0 ? cleaned : null;
}

export function parseDicomNumber(value: string | null): number | null {
	if (!value) return null;
	const num = Number.parseFloat(value.trim());
	return Number.isFinite(num) ? num : null;
}

export function parseMultiNumber(value: string | null, delimiter = "\\"): number[] {
	if (!value) return [];
	return value
		.split(delimiter)
		.map((s) => Number.parseFloat(s.trim()))
		.filter((n) => Number.isFinite(n));
}

export function formatTagHex(group: number, element: number): string {
	return `${group.toString(16).padStart(4, "0")}${element.toString(16).padStart(4, "0")}`.toLowerCase();
}

/**
 * Safely skips an undefined-length sequence (0xFFFFFFFF) by scanning forward
 * until the matching Sequence Delimitation Item (FFFE, E0DD) with 4-byte length 0 is found.
 */
function skipUndefinedLengthSequence(
	buffer: Uint8Array,
	view: DataView,
	startOffset: number,
	isLittleEndian: boolean,
	isExplicitVr: boolean,
): number {
	let pos = startOffset;
	const end = buffer.length - 8;
	let depth = 1;

	while (pos <= end && depth > 0) {
		const group = view.getUint16(pos, isLittleEndian);
		const element = view.getUint16(pos + 2, isLittleEndian);

		// Sequence Delimitation Item tag is (FFFE, E0DD)
		if (group === 0xfffe && element === 0xe0dd) {
			depth--;
			pos += 8; // skip tag (4 bytes) + length (4 bytes)
			if (depth === 0) {
				return pos;
			}
			continue;
		}

		// Nested sequence with undefined length
		if (isExplicitVr && pos + 12 <= buffer.length) {
			const c0 = buffer[pos + 4];
			const c1 = buffer[pos + 5];
			if (c0 === 0x53 && c1 === 0x51) {
				const len = view.getUint32(pos + 8, isLittleEndian);
				if (len === 0xffffffff) {
					depth++;
					pos += 12;
					continue;
				}
			}
		} else if (!isExplicitVr && group !== 0xfffe) {
			const len = view.getUint32(pos + 4, isLittleEndian);
			if (len === 0xffffffff) {
				depth++;
				pos += 8;
				continue;
			}
		}

		pos += 2;
	}

	return pos <= buffer.length ? pos : buffer.length;
}

/**
 * Parses binary DICOM data buffer (Uint8Array or Buffer) and extracts clinical imaging metadata.
 */
export function parseDicomDataset(input: Uint8Array | ArrayBuffer): ParsedDicomDataset {
	const buffer = input instanceof Uint8Array ? input : new Uint8Array(input);
	const warnings: string[] = [];

	let cursor = 0;
	let hasPreamble = false;

	// Check 128-byte preamble + "DICM" magic at offset 128
	if (buffer.length >= 132) {
		const b128 = buffer[128];
		const b129 = buffer[129];
		const b130 = buffer[130];
		const b131 = buffer[131];
		if (b128 !== undefined && b129 !== undefined && b130 !== undefined && b131 !== undefined) {
			const magic =
				String.fromCharCode(b128) +
				String.fromCharCode(b129) +
				String.fromCharCode(b130) +
				String.fromCharCode(b131);
			if (magic === "DICM") {
				hasPreamble = true;
				cursor = 132;
			}
		}
	}

	let patientId: string | null = null;
	let patientName: string | null = null;
	let modality: string | null = null;
	let studyInstanceUid: string | null = null;
	let seriesInstanceUid: string | null = null;
	let sopInstanceUid: string | null = null;
	let studyDate: string | null = null;
	let studyDescription: string | null = null;
	let seriesDescription: string | null = null;
	let instanceNumber: number | null = null;
	let rows = 512;
	let columns = 512;
	let bitsAllocated = 16;
	let bitsStored = 16;
	let highBit = 15;
	let pixelRepresentation = 0;
	let samplesPerPixel = 1;
	let rowSpacing = 0.2;
	let colSpacing = 0.2;
	let sliceThickness = 0.5;
	let sliceLocation: number | null = null;
	let imagePositionPatient: [number, number, number] | null = null;
	let imageOrientationPatient: [number, number, number, number, number, number] | null = null;
	let rescaleIntercept = 0;
	let rescaleSlope = 1;
	let windowCenter = 500; // default dental bone
	let windowWidth = 2000;
	let photometricInterpretation = "MONOCHROME2";
	let transferSyntaxUid: string | null = null;

	const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
	// DICOM Part 10 mandates Explicit VR Little Endian for File Meta Information (group 0002),
	// then switches to the dataset Transfer Syntax declared in (0002,0010).
	let inMetaGroup = true;
	let datasetExplicitVr = true;
	let datasetLittleEndian = true;

	const maxSteps = 8192;
	let steps = 0;

	while (cursor + 8 <= buffer.length && steps < maxSteps) {
		steps++;
		const leGroup = view.getUint16(cursor, true);
		const useMetaEncoding = inMetaGroup && leGroup === 0x0002;
		if (!useMetaEncoding) {
			inMetaGroup = false;
		}
		const isLittleEndian = useMetaEncoding ? true : datasetLittleEndian;
		const isExplicitVr = useMetaEncoding ? true : datasetExplicitVr;
		const group = useMetaEncoding ? leGroup : view.getUint16(cursor, isLittleEndian);
		const element = view.getUint16(cursor + 2, isLittleEndian);
		const tag = formatTagHex(group, element);

		// Stop parsing if we reach PixelData tag (7FE0,0010)
		if (tag === "7fe00010") {
			break;
		}

		let valueLength = 0;
		let valueOffset = 0;

		if (isExplicitVr) {
			const vrCode0 = buffer[cursor + 4];
			const vrCode1 = buffer[cursor + 5];
			if (vrCode0 === undefined || vrCode1 === undefined) break;
			const vr0 = String.fromCharCode(vrCode0);
			const vr1 = String.fromCharCode(vrCode1);
			const vr = vr0 + vr1;

			if (LONG_EXPLICIT_VRS.has(vr)) {
				if (cursor + 12 > buffer.length) break;
				valueLength = view.getUint32(cursor + 8, isLittleEndian);
				valueOffset = cursor + 12;

				if (vr === "SQ" && valueLength === 0xffffffff) {
					cursor = skipUndefinedLengthSequence(buffer, view, valueOffset, isLittleEndian, true);
					continue;
				}

				cursor += 12 + valueLength;
			} else {
				if (cursor + 8 > buffer.length) break;
				valueLength = view.getUint16(cursor + 6, isLittleEndian);
				valueOffset = cursor + 8;
				cursor += 8 + valueLength;
			}
		} else {
			// Implicit VR
			valueLength = view.getUint32(cursor + 4, isLittleEndian);
			valueOffset = cursor + 8;

			if (valueLength === 0xffffffff) {
				cursor = skipUndefinedLengthSequence(buffer, view, valueOffset, isLittleEndian, false);
				continue;
			}

			cursor += 8 + valueLength;
		}

		if (valueOffset + valueLength > buffer.length) {
			warnings.push(`Тег (${tag}): выход за пределы буфера данных.`);
			break;
		}

		const valBytes = buffer.subarray(valueOffset, valueOffset + valueLength);
		const strVal = cleanDicomString(valBytes);

		switch (tag) {
			case "00020010": // Transfer Syntax UID
				transferSyntaxUid = strVal;
				if (strVal === "1.2.840.10008.1.2") {
					datasetExplicitVr = false;
					datasetLittleEndian = true;
				} else if (strVal === "1.2.840.10008.1.2.2") {
					datasetExplicitVr = true;
					datasetLittleEndian = false;
				} else if (strVal) {
					datasetExplicitVr = true;
					datasetLittleEndian = true;
				}
				break;
			case "00080018": // SOP Instance UID
				sopInstanceUid = strVal;
				break;
			case "00080020": // Study Date
				studyDate = strVal;
				break;
			case "00080060": // Modality
				modality = strVal;
				break;
			case "00081030": // Study Description
				studyDescription = strVal;
				break;
			case "0008103e": // Series Description
				seriesDescription = strVal;
				break;
			case "00100010": // Patient Name
				patientName = strVal;
				break;
			case "00100020": // Patient ID
				patientId = strVal;
				break;
			case "00180050": // Slice Thickness
				{
					const st = parseDicomNumber(strVal);
					if (st !== null && st > 0) sliceThickness = st;
				}
				break;
			case "0020000d": // Study Instance UID
				studyInstanceUid = strVal;
				break;
			case "0020000e": // Series Instance UID
				seriesInstanceUid = strVal;
				break;
			case "00200013": // Instance Number
				instanceNumber = parseDicomNumber(strVal);
				break;
			case "00200032": // Image Position (Patient)
				{
					const [p0, p1, p2] = parseMultiNumber(strVal);
					if (p0 !== undefined && p1 !== undefined && p2 !== undefined) {
						imagePositionPatient = [p0, p1, p2];
					}
				}
				break;
			case "00200037": // Image Orientation (Patient)
				{
					const [o0, o1, o2, o3, o4, o5] = parseMultiNumber(strVal);
					if (
						o0 !== undefined &&
						o1 !== undefined &&
						o2 !== undefined &&
						o3 !== undefined &&
						o4 !== undefined &&
						o5 !== undefined
					) {
						imageOrientationPatient = [o0, o1, o2, o3, o4, o5];
					}
				}
				break;
			case "00201041": // Slice Location
				sliceLocation = parseDicomNumber(strVal);
				break;
			case "00280002": // Samples per Pixel
				if (valBytes.length >= 2) {
					samplesPerPixel = view.getUint16(valueOffset, isLittleEndian) || 1;
				} else if (strVal) {
					samplesPerPixel = parseDicomNumber(strVal) || 1;
				}
				break;
			case "00280004": // Photometric Interpretation
				if (strVal) photometricInterpretation = strVal;
				break;
			case "00280010": // Rows
				if (valBytes.length >= 2) {
					rows = view.getUint16(valueOffset, isLittleEndian) || rows;
				} else if (strVal) {
					rows = parseDicomNumber(strVal) || rows;
				}
				break;
			case "00280011": // Columns
				if (valBytes.length >= 2) {
					columns = view.getUint16(valueOffset, isLittleEndian) || columns;
				} else if (strVal) {
					columns = parseDicomNumber(strVal) || columns;
				}
				break;
			case "00280030": // Pixel Spacing
				{
					const [sp0, sp1] = parseMultiNumber(strVal);
					if (sp0 !== undefined && sp1 !== undefined && sp0 > 0 && sp1 > 0) {
						rowSpacing = sp0;
						colSpacing = sp1;
					}
				}
				break;
			case "00280100": // Bits Allocated
				if (valBytes.length >= 2) {
					bitsAllocated = view.getUint16(valueOffset, isLittleEndian) || bitsAllocated;
				} else if (strVal) {
					bitsAllocated = parseDicomNumber(strVal) || bitsAllocated;
				}
				break;
			case "00280101": // Bits Stored
				if (valBytes.length >= 2) {
					const parsed = view.getUint16(valueOffset, isLittleEndian);
					if (parsed > 0) bitsStored = parsed;
				} else if (strVal) {
					const parsed = parseDicomNumber(strVal);
					if (parsed !== null && parsed > 0) bitsStored = parsed;
				}
				break;
			case "00280102": // High Bit
				if (valBytes.length >= 2) {
					highBit = view.getUint16(valueOffset, isLittleEndian);
				} else if (strVal) {
					const parsed = parseDicomNumber(strVal);
					if (parsed !== null && parsed >= 0) highBit = parsed;
				}
				break;
			case "00280103": // Pixel Representation
				if (valBytes.length >= 2) {
					pixelRepresentation = view.getUint16(valueOffset, isLittleEndian);
				} else if (strVal) {
					pixelRepresentation = parseDicomNumber(strVal) ?? 0;
				}
				break;
			case "00281050": // Window Center
				{
					const wc = parseDicomNumber(strVal);
					if (wc !== null) windowCenter = wc;
				}
				break;
			case "00281051": // Window Width
				{
					const ww = parseDicomNumber(strVal);
					if (ww !== null && ww > 0) windowWidth = ww;
				}
				break;
			case "00281052": // Rescale Intercept
				{
					const ri = parseDicomNumber(strVal);
					if (ri !== null) rescaleIntercept = ri;
				}
				break;
			case "00281053": // Rescale Slope
				{
					const rs = parseDicomNumber(strVal);
					if (rs !== null && rs > 0) rescaleSlope = rs;
				}
				break;
		}
	}

	return {
		patientId,
		patientName,
		modality,
		studyInstanceUid,
		seriesInstanceUid,
		sopInstanceUid,
		studyDate,
		studyDescription,
		seriesDescription,
		instanceNumber,
		rows,
		columns,
		bitsAllocated,
		bitsStored,
		highBit,
		pixelRepresentation,
		samplesPerPixel,
		pixelSpacing: [rowSpacing, colSpacing],
		sliceThickness,
		sliceLocation,
		imagePositionPatient,
		imageOrientationPatient,
		rescaleIntercept,
		rescaleSlope,
		windowCenter,
		windowWidth,
		photometricInterpretation,
		voxelSpacing: {
			x: colSpacing,
			y: rowSpacing,
			z: sliceThickness,
		},
		hasPreamble,
		transferSyntaxUid,
		warnings,
	};
}

/**
 * Converts raw DICOM pixel value to calibrated Hounsfield Unit (HU).
 */
export function rawPixelToHounsfieldUnit(
	rawPixel: number,
	rescaleSlope = 1,
	rescaleIntercept = 0,
): number {
	return rawPixel * rescaleSlope + rescaleIntercept;
}
