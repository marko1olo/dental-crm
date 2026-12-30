/**
 * batch182DicomSliceHeaderParserDecomposer6G.test.ts
 *
 * Synthetic binary DICOM verification for Batch182 decomposition of
 * `apps/web/src/components/radiology/dicomSliceHeaderParser.ts` into acyclic DAG modules
 * under `apps/web/src/components/radiology/dicomHeaderParser/`.
 *
 * Strictly synthetic buffers only (152-FZ: zero real .dcm files, FIO, or host paths).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as facade from "../components/radiology/dicomSliceHeaderParser";
import {
	DICOM_TRANSFER_SYNTAX,
	computeSliceNormalDistance,
	decodeSliceVoxels,
	extractCalibratedVoxelHU,
	findDicomMetaEndOffset,
	isEncapsulatedTransferSyntax,
	isLocalizerOrScoutSlice,
	isValidTransferSyntax,
	parseDicomSliceHeader,
	type ParsedDicomSliceHeader,
} from "../components/radiology/dicomSliceHeaderParser";
import {
	isLongExplicitVr,
} from "../components/radiology/dicomHeaderParser/transferSyntaxMeta";
import {
	isOverlayDicomGroup,
	isRelevantDicomGroup,
	readDicomTagFrame,
} from "../components/radiology/dicomHeaderParser/tagValueReaders";

const EXPECTED_RUNTIME_EXPORTS = [
	"DICOM_TRANSFER_SYNTAX",
	"buildClipTelemetryFields",
	"calibrateFloatToInt16WithClip",
	"computeSliceNormalDistance",
	"createInt16ClipCounters",
	"decodeSliceVoxels",
	"decodeStoredSampleValue",
	"extractCalibratedVoxelHU",
	"filterConsistentDicomSeries",
	"findDicomMetaEndOffset",
	"isCompressedDicomTransferSyntax",
	"isEncapsulatedTransferSyntax",
	"isLocalizerOrScoutSlice",
	"isValidTransferSyntax",
	"parseDicomSliceHeader",
	"resolveEffectiveBitsMask",
].sort();

function concatBytes(chunks: readonly Uint8Array[]): ArrayBuffer {
	const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const c of chunks) {
		out.set(c, offset);
		offset += c.byteLength;
	}
	return out.buffer;
}

function makePart10Preamble(): Uint8Array {
	const preamble = new Uint8Array(132);
	preamble[128] = 0x44; // D
	preamble[129] = 0x49; // I
	preamble[130] = 0x43; // C
	preamble[131] = 0x4d; // M
	return preamble;
}

function writeExplicitString(group: number, element: number, vr: string, value: string): Uint8Array {
	const encoded = new TextEncoder().encode(value);
	const paddedLen = encoded.byteLength % 2 === 1 ? encoded.byteLength + 1 : encoded.byteLength;
	const isLong = isLongExplicitVr(vr);
	const headerLen = isLong ? 12 : 8;
	const out = new Uint8Array(headerLen + paddedLen);
	const v = new DataView(out.buffer);
	v.setUint16(0, group, true);
	v.setUint16(2, element, true);
	out[4] = vr.charCodeAt(0);
	out[5] = vr.charCodeAt(1);
	if (isLong) {
		v.setUint16(6, 0, true);
		v.setUint32(8, paddedLen, true);
		out.set(encoded, 12);
	} else {
		v.setUint16(6, paddedLen, true);
		out.set(encoded, 8);
	}
	if (paddedLen > encoded.byteLength) {
		out[headerLen + encoded.byteLength] = vr === "UI" ? 0x00 : 0x20;
	}
	return out;
}

function writeExplicitU16(group: number, element: number, vr: string, val: number): Uint8Array {
	const out = new Uint8Array(10);
	const v = new DataView(out.buffer);
	v.setUint16(0, group, true);
	v.setUint16(2, element, true);
	out[4] = vr.charCodeAt(0);
	out[5] = vr.charCodeAt(1);
	v.setUint16(6, 2, true);
	v.setUint16(8, val, true);
	return out;
}

function writeImplicitRaw(group: number, element: number, payload: Uint8Array): Uint8Array {
	const out = new Uint8Array(8 + payload.byteLength);
	const v = new DataView(out.buffer);
	v.setUint16(0, group, true);
	v.setUint16(2, element, true);
	v.setUint32(4, payload.byteLength, true);
	out.set(payload, 8);
	return out;
}

function writeImplicitString(group: number, element: number, value: string): Uint8Array {
	const raw = new TextEncoder().encode(value);
	const padded = raw.byteLength % 2 === 1 ? new Uint8Array(raw.byteLength + 1) : raw;
	if (padded !== raw) {
		padded.set(raw, 0);
		padded[raw.byteLength] = 0x20;
	}
	return writeImplicitRaw(group, element, padded);
}

function writeImplicitU16(group: number, element: number, val: number): Uint8Array {
	const payload = new Uint8Array(2);
	new DataView(payload.buffer).setUint16(0, val, true);
	return writeImplicitRaw(group, element, payload);
}

describe("Batch182 dicomSliceHeaderParser decomposition (synthetic DICOM 6G)", () => {
	it("1. Facade preserves 100% of runtime exports and executes shared helpers", () => {
		const actualKeys = Object.keys(facade).sort();
		assert.deepEqual(actualKeys, EXPECTED_RUNTIME_EXPORTS);

		// Execute re-exported helpers so no bare typeof assertions exist
		const counters = facade.createInt16ClipCounters();
		assert.equal(facade.calibrateFloatToInt16WithClip(40000, counters), 32767);
		const telemetry = facade.buildClipTelemetryFields(counters, -1000, 32767);
		assert.equal(telemetry.clippedVoxelCount, 1);
		assert.equal(telemetry.clippedHighCount, 1);

		const mask = facade.resolveEffectiveBitsMask(12, true, false);
		assert.equal(facade.decodeStoredSampleValue(0xfffb, mask, true), -5);

		assert.equal(facade.isCompressedDicomTransferSyntax(DICOM_TRANSFER_SYNTAX.JPEG_2000_LOSSLESS_ONLY), true);
		assert.equal(facade.isCompressedDicomTransferSyntax(DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN), false);
		assert.equal(Array.isArray(facade.filterConsistentDicomSeries([]).slices), true);
	});

	it("2. Parses Explicit VR Little Endian tags, multi-value PixelSpacing/Window, tilt, and IPP precedence", () => {
		const rows = 4;
		const cols = 6;
		const pixels = new Uint8Array(rows * cols * 2);
		const pxHeader = new Uint8Array(12);
		const pv = new DataView(pxHeader.buffer);
		pv.setUint16(0, 0x7fe0, true);
		pv.setUint16(2, 0x0010, true);
		pxHeader[4] = 0x4f; // O
		pxHeader[5] = 0x57; // W
		pv.setUint32(8, pixels.byteLength, true);

		const buf = concatBytes([
			makePart10Preamble(),
			writeExplicitString(0x0002, 0x0010, "UI", DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN),
			writeExplicitString(0x0008, 0x0008, "CS", "ORIGINAL\\PRIMARY\\AXIAL"),
			writeExplicitString(0x0008, 0x0020, "DA", "20261230"),
			writeExplicitString(0x0010, 0x0010, "PN", "Sintetikov^Alex"),
			writeExplicitString(0x0018, 0x0050, "DS", "0.35"),
			writeExplicitString(0x0018, 0x1120, "DS", "12.5"),
			writeExplicitString(0x0018, 0x5100, "CS", "HFS"),
			writeExplicitString(0x0020, 0x0013, "IS", "42"),
			writeExplicitString(0x0020, 0x0020, "CS", "L\\P"),
			writeExplicitString(0x0020, 0x0032, "DS", "10.5\\-20.25\\77.5"),
			writeExplicitString(0x0020, 0x0037, "DS", "0\\1\\0\\-1\\0\\0"),
			// SliceLocation appearing AFTER IPP must NOT override sliceLocationZ=77.5
			writeExplicitString(0x0020, 0x1041, "DS", "999.0"),
			writeExplicitString(0x0028, 0x0008, "IS", "1"),
			writeExplicitU16(0x0028, 0x0010, "US", rows),
			writeExplicitU16(0x0028, 0x0011, "US", cols),
			// DICOM PixelSpacing is RowSpacing(Y)\ColSpacing(X)
			writeExplicitString(0x0028, 0x0030, "DS", "0.18\\0.27"),
			writeExplicitU16(0x0028, 0x0100, "US", 16),
			writeExplicitU16(0x0028, 0x0101, "US", 14),
			writeExplicitU16(0x0028, 0x0103, "US", 0),
			writeExplicitString(0x0028, 0x1050, "DS", "650\\1200"),
			writeExplicitString(0x0028, 0x1051, "DS", "2800\\4000"),
			writeExplicitString(0x0028, 0x1052, "DS", "-1024"),
			writeExplicitString(0x0028, 0x1053, "DS", "1.25"),
			pxHeader,
			pixels,
		]);

		const hdr = parseDicomSliceHeader(buf);
		assert.equal(hdr.transferSyntaxUid, DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN);
		assert.equal(hdr.imageType, "ORIGINAL\\PRIMARY\\AXIAL");
		assert.equal(hdr.studyDate, "20261230");
		assert.equal(hdr.patientName, "Sintetikov Alex");
		assert.equal(hdr.sliceThickness, 0.35);
		assert.equal(hdr.gantryTiltDeg, 12.5);
		assert.equal(hdr.patientPosition, "HFS");
		assert.equal(hdr.patientOrientation, "L\\P");
		assert.equal(hdr.instanceNumber, 42);
		assert.deepEqual(hdr.imagePositionPatient, [10.5, -20.25, 77.5]);
		assert.deepEqual(hdr.imageOrientationPatient, [0, 1, 0, -1, 0, 0]);
		assert.equal(hdr.sliceLocationZ, 77.5);
		assert.equal(hdr.numberOfFrames, 1);
		assert.equal(hdr.rows, rows);
		assert.equal(hdr.cols, cols);
		assert.deepEqual(hdr.pixelSpacing, { y: 0.18, x: 0.27 });
		assert.equal(hdr.bitsAllocated, 16);
		assert.equal(hdr.bitsStored, 14);
		assert.equal(hdr.pixelRepresentation, 0);
		assert.equal(hdr.windowCenter, 650);
		assert.equal(hdr.windowWidth, 2800);
		assert.equal(hdr.rescaleIntercept, -1024);
		assert.equal(hdr.rescaleSlope, 1.25);
		assert.equal(hdr.pixelDataByteLength, pixels.byteLength);
		assert.equal(hdr.pixelDataByteOffset, buf.byteLength - pixels.byteLength);
		assert.equal(hdr.hasEmbeddedOverlay, false);

		// Meta end offset stops immediately after group 0002 TransferSyntaxUID tag
		const metaEnd = findDicomMetaEndOffset(buf);
		assert.equal(metaEnd, 132 + writeExplicitString(0x0002, 0x0010, "UI", DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN).byteLength);
	});

	it("3. Rejects out-of-range GantryDetectorTilt (>60), omits zero tilt, and handles Implicit VR LE + negative PixelRepresentation", () => {
		const rows = 2;
		const cols = 3;
		const frameCount = 3;
		const rawPixels = new Int16Array(rows * cols * frameCount);
		rawPixels.set([-1000, -300, 0, 250, 900, 3000], 0);
		const pxPayload = new Uint8Array(rawPixels.buffer);
		const framesBin = new Uint8Array(2);
		new DataView(framesBin.buffer).setUint16(0, frameCount, true);

		const buf = concatBytes([
			makePart10Preamble(),
			writeExplicitString(0x0002, 0x0010, "UI", DICOM_TRANSFER_SYNTAX.IMPLICIT_VR_LITTLE_ENDIAN),
			// Out-of-range gantry tilt must be ignored so gantryTiltDeg stays omitted
			writeImplicitString(0x0018, 0x1120, "85"),
			writeImplicitString(0x0020, 0x1041, "14.25"),
			// Non-ASCII binary uint16 NumberOfFrames fallback
			writeImplicitRaw(0x0028, 0x0008, framesBin),
			writeImplicitU16(0x0028, 0x0010, rows),
			writeImplicitU16(0x0028, 0x0011, cols),
			writeImplicitString(0x0028, 0x0030, "0.22\\0.33"),
			writeImplicitU16(0x0028, 0x0100, 16),
			writeImplicitU16(0x0028, 0x0101, 12),
			writeImplicitU16(0x0028, 0x0103, 1),
			writeImplicitString(0x0028, 0x1052, "-50"),
			writeImplicitString(0x0028, 0x1053, "2"),
			writeImplicitRaw(0x7fe0, 0x0010, pxPayload),
		]);

		const hdr = parseDicomSliceHeader(buf);
		assert.equal(hdr.transferSyntaxUid, DICOM_TRANSFER_SYNTAX.IMPLICIT_VR_LITTLE_ENDIAN);
		assert.equal("gantryTiltDeg" in hdr, false);
		assert.equal(hdr.sliceLocationZ, 14.25);
		assert.equal(hdr.numberOfFrames, 3);
		assert.equal(hdr.rows, rows);
		assert.equal(hdr.cols, cols);
		assert.deepEqual(hdr.pixelSpacing, { y: 0.22, x: 0.33 });
		assert.equal(hdr.bitsStored, 12);
		assert.equal(hdr.pixelRepresentation, 1);
		assert.equal(hdr.rescaleIntercept, -50);
		assert.equal(hdr.rescaleSlope, 2);
		assert.equal(hdr.pixelDataByteLength, pxPayload.byteLength);
	});

	it("4. Handles undefined length 0xFFFFFFFF (encapsulated PixelData + SQ) and Big Endian UID classification", () => {
		const sqHeader = new Uint8Array(12);
		const sqView = new DataView(sqHeader.buffer);
		sqView.setUint16(0, 0x0008, true);
		sqView.setUint16(2, 0x1115, true);
		sqHeader[4] = 0x53; // S
		sqHeader[5] = 0x51; // Q
		sqView.setUint32(8, 0xffffffff, true);

		const seqDelim = new Uint8Array(8);
		const sdView = new DataView(seqDelim.buffer);
		sdView.setUint16(0, 0xfffe, true);
		sdView.setUint16(2, 0xe0dd, true);
		sdView.setUint32(4, 0, true);

		const encapPx = new Uint8Array(12);
		const pxView = new DataView(encapPx.buffer);
		pxView.setUint16(0, 0x7fe0, true);
		pxView.setUint16(2, 0x0010, true);
		encapPx[4] = 0x4f; // O
		encapPx[5] = 0x42; // B
		pxView.setUint32(8, 0xffffffff, true);

		const fakePayload = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]);

		const rleBuf = concatBytes([
			makePart10Preamble(),
			writeExplicitString(0x0002, 0x0010, "UI", DICOM_TRANSFER_SYNTAX.RLE_LOSSLESS),
			sqHeader,
			seqDelim,
			writeExplicitU16(0x0028, 0x0010, "US", 8),
			writeExplicitU16(0x0028, 0x0011, "US", 12),
			encapPx,
			fakePayload,
		]);

		const hdr = parseDicomSliceHeader(rleBuf);
		assert.equal(hdr.transferSyntaxUid, DICOM_TRANSFER_SYNTAX.RLE_LOSSLESS);
		assert.equal(hdr.rows, 8);
		assert.equal(hdr.cols, 12);
		assert.equal(hdr.pixelDataByteOffset, rleBuf.byteLength - fakePayload.byteLength);
		assert.equal(hdr.pixelDataByteLength, fakePayload.byteLength);

		// Part 10 group 0002 is always Explicit VR LE; verify BE UID classification helpers
		const beBuf = concatBytes([
			makePart10Preamble(),
			writeExplicitString(0x0002, 0x0010, "UI", DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_BIG_ENDIAN),
			writeExplicitU16(0x0028, 0x0010, "US", 16),
		]);
		assert.equal(parseDicomSliceHeader(beBuf).transferSyntaxUid, DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_BIG_ENDIAN);
		assert.equal(isValidTransferSyntax(DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_BIG_ENDIAN), true);
		assert.equal(isValidTransferSyntax("1.2.3.4.5"), false);
		assert.equal(isEncapsulatedTransferSyntax(DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_BIG_ENDIAN), false);
		assert.equal(isEncapsulatedTransferSyntax(DICOM_TRANSFER_SYNTAX.IMPLICIT_VR_LITTLE_ENDIAN), false);
		assert.equal(isEncapsulatedTransferSyntax(DICOM_TRANSFER_SYNTAX.RLE_LOSSLESS), true);
		assert.equal(isEncapsulatedTransferSyntax(DICOM_TRANSFER_SYNTAX.JPEG_2000_LOSSLESS_ONLY), true);
	});

	it("5. Never throws RangeError on truncated buffers (0B, 12B, 132B, 139B, mid-tag explicit long VR)", () => {
		for (const size of [0, 12, 132, 139]) {
			const tiny = new ArrayBuffer(size);
			assert.equal(findDicomMetaEndOffset(tiny), null);
			const hdr = parseDicomSliceHeader(tiny);
			assert.ok(hdr.pixelDataByteOffset >= 0);
			assert.ok(hdr.pixelDataByteLength >= 0);
			assert.ok(hdr.pixelDataByteOffset + hdr.pixelDataByteLength <= size);
		}

		// Buffer ending at byte 142 with explicit long-VR tag (7FE0,0010) OW starting at offset 132 (needs 12 bytes -> 144)
		const midLongVr = new ArrayBuffer(142);
		const u8 = new Uint8Array(midLongVr);
		u8.set(makePart10Preamble(), 0);
		const view = new DataView(midLongVr);
		view.setUint16(132, 0x7fe0, true);
		view.setUint16(134, 0x0010, true);
		u8[136] = 0x4f; // O
		u8[137] = 0x57; // W
		assert.equal(readDicomTagFrame(view, 132, 142, 0x7fe0, 0x0010), null);
		const parsedMid = parseDicomSliceHeader(midLongVr);
		assert.equal(parsedMid.pixelDataByteOffset, 0);
		assert.equal(parsedMid.pixelDataByteLength, 142);

		// Truncated group 0002 long-VR meta tag returns null cleanly
		const midMeta = new ArrayBuffer(142);
		const mu8 = new Uint8Array(midMeta);
		mu8.set(makePart10Preamble(), 0);
		const mview = new DataView(midMeta);
		mview.setUint16(132, 0x0002, true);
		mview.setUint16(134, 0x0001, true);
		mu8[136] = 0x4f; // O
		mu8[137] = 0x42; // B
		assert.equal(findDicomMetaEndOffset(midMeta), null);

		// Bad magic with length >= 140 returns null
		const badMagic = new ArrayBuffer(160);
		assert.equal(findDicomMetaEndOffset(badMagic), null);
	});

	it("6. Covers all 5 decodeSliceVoxels paths, clip telemetry, HU helper, normal distance, and scout detection", () => {
		// Path A: unflipped, unmasked, linear integer with low/high clipping
		const rawInt = new Int16Array([-32700, 0, 32700, 500]);
		const outA = new Int16Array(4);
		const resA = decodeSliceVoxels({
			rawSlice: rawInt,
			voxelData: outA,
			baseIdx: 0,
			sliceVoxelCount: 4,
			width: 2,
			height: 2,
			bitsStored: 16,
			isSigned: true,
			isLinearInteger: true,
			intIntercept: -200,
			slope: 1,
			intercept: -200,
			flipX: false,
			flipY: false,
		});
		assert.deepEqual(Array.from(outA), [-32768, -200, 32500, 300]);
		assert.equal(resA.clippedLowCount, 1);
		assert.equal(resA.clippedHighCount, 0);
		assert.equal(resA.preClipMinHU, -32900);
		assert.equal(resA.preClipMaxHU, 32500);

		// Path B: unflipped, unmasked, float rescale + signed sign-extension
		const outB = new Int16Array(4);
		const rawSigned = new Int16Array([-10, 0, 20000, -25000]);
		const resB = decodeSliceVoxels({
			rawSlice: rawSigned,
			voxelData: outB,
			baseIdx: 0,
			sliceVoxelCount: 4,
			width: 2,
			height: 2,
			bitsStored: 16,
			isSigned: true,
			isLinearInteger: false,
			intIntercept: 0,
			slope: 2.0,
			intercept: 5.2,
			flipX: false,
			flipY: false,
		});
		assert.deepEqual(Array.from(outB), [-15, 5, 32767, -32768]);
		assert.equal(resB.clippedLowCount, 1);
		assert.equal(resB.clippedHighCount, 1);
		assert.equal(resB.clippedVoxelCount, 2);

		// Path C: unflipped, masked (12-bit signed), linear integer
		const rawMasked = new Uint16Array([0xfffb, 0x0010]); // -5, +16
		const outC = new Int16Array(2);
		const resC = decodeSliceVoxels({
			rawSlice: rawMasked,
			voxelData: outC,
			baseIdx: 0,
			sliceVoxelCount: 2,
			width: 2,
			height: 1,
			bitsStored: 12,
			isSigned: true,
			isLinearInteger: true,
			intIntercept: 100,
			slope: 1,
			intercept: 100,
			flipX: false,
			flipY: false,
		});
		assert.deepEqual(Array.from(outC), [95, 116]);
		assert.equal(resC.minHU, 95);
		assert.equal(resC.maxHU, 116);

		// Path D: unflipped, masked (14-bit unsigned + embedded overlay), float rescale
		const rawOv = new Uint16Array([16507, 100]); // 16507 & 0x3FFF = 123
		const outD = new Int16Array(2);
		decodeSliceVoxels({
			rawSlice: rawOv,
			voxelData: outD,
			baseIdx: 0,
			sliceVoxelCount: 2,
			width: 2,
			height: 1,
			bitsStored: 14,
			isSigned: false,
			isLinearInteger: false,
			intIntercept: 0,
			slope: 1.5,
			intercept: -10,
			hasEmbeddedOverlay: true,
			flipX: false,
			flipY: false,
		});
		assert.deepEqual(Array.from(outD), [175, 140]);

		// Path E: flipped both X and Y
		const grid = new Uint16Array([1, 2, 3, 4]);
		const outE = new Int16Array(4);
		decodeSliceVoxels({
			rawSlice: grid,
			voxelData: outE,
			baseIdx: 0,
			sliceVoxelCount: 4,
			width: 2,
			height: 2,
			bitsStored: 16,
			isSigned: false,
			isLinearInteger: true,
			intIntercept: 0,
			slope: 1,
			intercept: 0,
			flipX: true,
			flipY: true,
		});
		assert.deepEqual(Array.from(outE), [4, 3, 2, 1]);

		// extractCalibratedVoxelHU negative/invalid slope fallback & clamp
		assert.equal(extractCalibratedVoxelHU(100, 16, false, -5, 10, false), 110);
		assert.equal(extractCalibratedVoxelHU(0xfffb, 12, true, 1, 0, false), -5);
		assert.equal(extractCalibratedVoxelHU(40000, 16, false, 2, 0, false), 32767);

		// computeSliceNormalDistance oblique normal: (0,1,0) x (-1,0,0) = (0,0,1)
		assert.equal(computeSliceNormalDistance([10, -20, 33.5], [0, 1, 0, -1, 0, 0], -5), 33.5);
		assert.equal(computeSliceNormalDistance(undefined, [1, 0, 0, 0, 1, 0], -5), -5);

		// Group filters & localizer detection
		assert.equal(isRelevantDicomGroup(0x0000), false);
		assert.equal(isRelevantDicomGroup(0x0028), true);
		assert.equal(isRelevantDicomGroup(0x6002), true);
		assert.equal(isRelevantDicomGroup(0x6003), false);
		assert.equal(isOverlayDicomGroup(0x601e), true);
		assert.equal(isOverlayDicomGroup(0x601f), false);

		const baseHeader: ParsedDicomSliceHeader = parseDicomSliceHeader(new ArrayBuffer(0));
		assert.equal(isLocalizerOrScoutSlice({ ...baseHeader, imageType: "ORIGINAL\\PRIMARY\\SCOUT" }), true);
		assert.equal(isLocalizerOrScoutSlice({ ...baseHeader, imageType: "ORIGINAL\\PRIMARY\\AXIAL" }), false);

		// Non-finite float guard (overflow to +Infinity -> 32767, -Infinity -> -32768)
		const outInf = new Int16Array(2);
		const resInf = decodeSliceVoxels({
			rawSlice: new Int16Array([1000, -1000]),
			voxelData: outInf,
			baseIdx: 0,
			sliceVoxelCount: 2,
			width: 2,
			height: 1,
			bitsStored: 16,
			isSigned: true,
			isLinearInteger: false,
			intIntercept: 0,
			slope: 1e308,
			intercept: 0,
			flipX: false,
			flipY: false,
		});
		assert.deepEqual(Array.from(outInf), [32767, -32768]);
		assert.equal(resInf.clippedHighCount, 1);
		assert.equal(resInf.clippedLowCount, 1);

		// Non-finite slope (NaN / +Infinity) safely falls back to slope = 1.0
		const outInfSlope = new Int16Array(2);
		decodeSliceVoxels({
			rawSlice: new Uint16Array([42, 10]),
			voxelData: outInfSlope,
			baseIdx: 0,
			sliceVoxelCount: 2,
			width: 2,
			height: 1,
			bitsStored: 16,
			isSigned: false,
			isLinearInteger: false,
			intIntercept: 0,
			slope: Number.POSITIVE_INFINITY,
			intercept: 10,
			flipX: false,
			flipY: false,
		});
		assert.deepEqual(Array.from(outInfSlope), [52, 20]);
	});
});
