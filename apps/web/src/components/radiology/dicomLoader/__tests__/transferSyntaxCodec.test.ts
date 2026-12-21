import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
	DICOM_TRANSFER_SYNTAX,
	parseDicomSliceHeader,
} from "../../dicomSliceHeaderParser";
import {
	DicomTransferSyntaxError,
	decodeDicomSlicePixelData,
	decodeRleLosslessFrame,
} from "../dicomTransferSyntaxCodec";
import { buildVolumeFromDicomBuffers } from "../realDicomVoxelIngestion";

function encodePackBitsSegment(bytes: Uint8Array, appendNoOp = false): Uint8Array {
	const out: number[] = [];
	let i = 0;
	while (i < bytes.length) {
		const cur = bytes[i] ?? 0;
		let runLen = 1;
		while (i + runLen < bytes.length && runLen < 128 && bytes[i + runLen] === cur) {
			runLen++;
		}
		if (runLen >= 3) {
			out.push((256 - (runLen - 1)) & 0xff, cur);
			i += runLen;
			continue;
		}

		const litStart = i;
		let litLen = 0;
		while (i + litLen < bytes.length && litLen < 128) {
			const c = bytes[i + litLen] ?? 0;
			let same = 1;
			while (i + litLen + same < bytes.length && same < 3 && bytes[i + litLen + same] === c) {
				same++;
			}
			if (same >= 3 && litLen > 0) break;
			litLen++;
		}
		out.push((litLen - 1) & 0xff);
		for (let k = 0; k < litLen; k++) {
			out.push(bytes[litStart + k] ?? 0);
		}
		i += litLen;
	}
	if (appendNoOp) {
		out.push(0x80);
	}
	return Uint8Array.from(out);
}

function buildRleFrameBytes(
	voxels: Int16Array | Uint16Array,
	options?: { readonly appendNoOp?: boolean; readonly splitFragments?: boolean },
): Uint8Array {
	const count = voxels.length;
	const msb = new Uint8Array(count);
	const lsb = new Uint8Array(count);
	for (let i = 0; i < count; i++) {
		const u16 = (voxels[i] ?? 0) & 0xffff;
		msb[i] = (u16 >> 8) & 0xff;
		lsb[i] = u16 & 0xff;
	}
	const seg0 = encodePackBitsSegment(msb, options?.appendNoOp ?? false);
	const seg1 = encodePackBitsSegment(lsb, options?.appendNoOp ?? false);

	const totalLen = 64 + seg0.length + seg1.length;
	const frame = new Uint8Array(totalLen);
	const view = new DataView(frame.buffer);
	view.setUint32(0, 2, true); // 2 segments (MSB, LSB)
	view.setUint32(4, 64, true); // offset 0
	view.setUint32(8, 64 + seg0.length, true); // offset 1
	frame.set(seg0, 64);
	frame.set(seg1, 64 + seg0.length);
	return frame;
}

function writeAsciiTag(
	chunks: Uint8Array[],
	group: number,
	element: number,
	vr: string,
	value: string,
): void {
	const padded = value.length % 2 === 1 ? `${value}\0` : value;
	const valBytes = new TextEncoder().encode(padded);
	const isLong = vr === "OB" || vr === "OW" || vr === "UN" || vr === "UT";
	const buf = new Uint8Array((isLong ? 12 : 8) + valBytes.length);
	const v = new DataView(buf.buffer);
	v.setUint16(0, group, true);
	v.setUint16(2, element, true);
	buf[4] = vr.charCodeAt(0);
	buf[5] = vr.charCodeAt(1);
	if (isLong) {
		v.setUint16(6, 0, true);
		v.setUint32(8, valBytes.length, true);
		buf.set(valBytes, 12);
	} else {
		v.setUint16(6, valBytes.length, true);
		buf.set(valBytes, 8);
	}
	chunks.push(buf);
}

function writeUint16Tag(chunks: Uint8Array[], group: number, element: number, vr: string, val: number): void {
	const buf = new Uint8Array(10);
	const v = new DataView(buf.buffer);
	v.setUint16(0, group, true);
	v.setUint16(2, element, true);
	buf[4] = vr.charCodeAt(0);
	buf[5] = vr.charCodeAt(1);
	v.setUint16(6, 2, true);
	v.setUint16(8, val, true);
	chunks.push(buf);
}

function buildEncapsulatedDicomPart10(params: {
	readonly transferSyntaxUid: string;
	readonly rows: number;
	readonly cols: number;
	readonly bitsAllocated?: number;
	readonly bitsStored?: number;
	readonly pixelRepresentation?: number;
	readonly rescaleSlope?: number;
	readonly rescaleIntercept?: number;
	readonly frameChunks: readonly Uint8Array[];
}): ArrayBuffer {
	const chunks: Uint8Array[] = [];
	const preamble = new Uint8Array(132);
	preamble[128] = 0x44;
	preamble[129] = 0x49;
	preamble[130] = 0x43;
	preamble[131] = 0x4d;
	chunks.push(preamble);

	writeAsciiTag(chunks, 0x0002, 0x0010, "UI", params.transferSyntaxUid);
	writeAsciiTag(chunks, 0x0010, 0x0010, "PN", "Ivanov Petr");
	writeAsciiTag(chunks, 0x0018, 0x0050, "DS", "0.2");
	writeAsciiTag(chunks, 0x0020, 0x0032, "DS", "0\\0\\1.0");
	writeAsciiTag(chunks, 0x0020, 0x0037, "DS", "1\\0\\0\\0\\1\\0");
	writeUint16Tag(chunks, 0x0028, 0x0010, "US", params.rows);
	writeUint16Tag(chunks, 0x0028, 0x0011, "US", params.cols);
	writeAsciiTag(chunks, 0x0028, 0x0030, "DS", "0.2\\0.2");
	writeUint16Tag(chunks, 0x0028, 0x0100, "US", params.bitsAllocated ?? 16);
	writeUint16Tag(chunks, 0x0028, 0x0101, "US", params.bitsStored ?? 16);
	writeUint16Tag(chunks, 0x0028, 0x0103, "US", params.pixelRepresentation ?? 1);
	writeAsciiTag(chunks, 0x0028, 0x1052, "DS", String(params.rescaleIntercept ?? 0));
	writeAsciiTag(chunks, 0x0028, 0x1053, "DS", String(params.rescaleSlope ?? 1));

	// (7FE0, 0010) OB undefined length
	const pxHeader = new Uint8Array(12);
	const pxView = new DataView(pxHeader.buffer);
	pxView.setUint16(0, 0x7fe0, true);
	pxView.setUint16(2, 0x0010, true);
	pxHeader[4] = "O".charCodeAt(0);
	pxHeader[5] = "B".charCodeAt(0);
	pxView.setUint32(8, 0xffffffff, true);
	chunks.push(pxHeader);

	// Empty Basic Offset Table (FFFE, E000) length 0
	const bot = new Uint8Array(8);
	const botView = new DataView(bot.buffer);
	botView.setUint16(0, 0xfffe, true);
	botView.setUint16(2, 0xe000, true);
	botView.setUint32(4, 0, true);
	chunks.push(bot);

	for (const frag of params.frameChunks) {
		const fragHead = new Uint8Array(8);
		const fv = new DataView(fragHead.buffer);
		fv.setUint16(0, 0xfffe, true);
		fv.setUint16(2, 0xe000, true);
		fv.setUint32(4, frag.byteLength, true);
		chunks.push(fragHead, frag);
	}

	// Sequence Delimitation (FFFE, E0DD)
	const seqEnd = new Uint8Array(8);
	const sv = new DataView(seqEnd.buffer);
	sv.setUint16(0, 0xfffe, true);
	sv.setUint16(2, 0xe0dd, true);
	sv.setUint32(4, 0, true);
	chunks.push(seqEnd);

	const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const c of chunks) {
		out.set(c, offset);
		offset += c.byteLength;
	}
	return out.buffer;
}

describe("CBCT-W1: DICOM Transfer Syntax Dispatcher & RLE Lossless Codec", () => {
	it("decodes synthetic 16-bit 2-segment RLE Lossless (runs >= 3, literals, negative HU, No-Op) bit-exact", async () => {
		const rows = 4;
		const cols = 8;
		const expectedVoxels = new Int16Array([
			-1000, -1000, -1000, -1000, -350, 0, 450, 1800,
			120, 120, 120, 120, 120, -250, 900, 3071,
			-1000, -500, -10, 0, 15, 255, 256, 1024,
			2000, 2000, 2000, 2000, -700, -700, -700, 1234,
		]);
		const rleFrame = buildRleFrameBytes(expectedVoxels, { appendNoOp: true });
		// Split across 2 encapsulated fragments to exercise multi-fragment BOT reassembly
		const splitAt = Math.floor(rleFrame.byteLength / 2);
		const dcmBuf = buildEncapsulatedDicomPart10({
			transferSyntaxUid: DICOM_TRANSFER_SYNTAX.RLE_LOSSLESS,
			rows,
			cols,
			pixelRepresentation: 1,
			frameChunks: [rleFrame.subarray(0, splitAt), rleFrame.subarray(splitAt)],
		});

		const header = parseDicomSliceHeader(dcmBuf);
		assert.equal(header.transferSyntaxUid, DICOM_TRANSFER_SYNTAX.RLE_LOSSLESS);
		assert.equal(header.rows, rows);
		assert.equal(header.cols, cols);
		assert.ok(header.pixelDataByteOffset > 132);

		const decoded = decodeDicomSlicePixelData({
			buffer: dcmBuf,
			rows: header.rows,
			cols: header.cols,
			bitsAllocated: header.bitsAllocated,
			pixelRepresentation: header.pixelRepresentation,
			pixelDataByteOffset: header.pixelDataByteOffset,
			pixelDataByteLength: header.pixelDataByteLength,
			transferSyntaxUid: header.transferSyntaxUid,
		});
		assert.equal(decoded.ok, true);
		if (!decoded.ok) return;
		assert.equal(decoded.pixels.length, expectedVoxels.length);
		for (let i = 0; i < expectedVoxels.length; i++) {
			assert.equal(decoded.pixels[i], expectedVoxels[i], `voxel mismatch at index ${i}`);
		}

		const volume = await buildVolumeFromDicomBuffers([{ buffer: dcmBuf, fileName: "rle_slice.dcm" }]);
		assert.equal(volume.dimensions.width, cols);
		assert.equal(volume.dimensions.height, rows);
		assert.equal(volume.dimensions.depth, 1);
		assert.equal(volume.minHU, -1000);
		assert.equal(volume.maxHU, 3071);
	});

	it("returns structured CORRUPT_PIXEL_DATA (and throws DicomTransferSyntaxError) on truncated RLE stream", async () => {
		const rows = 4;
		const cols = 4;
		const expectedVoxels = new Int16Array(16).fill(500);
		const validRle = buildRleFrameBytes(expectedVoxels);
		const truncatedRle = validRle.subarray(0, validRle.byteLength - 4);

		const direct = decodeRleLosslessFrame(truncatedRle, rows, cols, 16, 1);
		assert.equal(direct.ok, false);
		if (!direct.ok) {
			assert.equal(direct.code, "CORRUPT_PIXEL_DATA");
		}

		const dcmBuf = buildEncapsulatedDicomPart10({
			transferSyntaxUid: DICOM_TRANSFER_SYNTAX.RLE_LOSSLESS,
			rows,
			cols,
			pixelRepresentation: 1,
			frameChunks: [truncatedRle],
		});
		await assert.rejects(
			() => buildVolumeFromDicomBuffers([{ buffer: dcmBuf, fileName: "corrupt_rle.dcm" }]),
			(err: unknown) => err instanceof DicomTransferSyntaxError && err.code === "CORRUPT_PIXEL_DATA",
		);
	});

	it("returns honest UNSUPPORTED_TRANSFER_SYNTAX with Russian labelRu/hintRu for JPEG 2000 (.90) and JPEG-LS (.80)", async () => {
		const j2kBuf = buildEncapsulatedDicomPart10({
			transferSyntaxUid: DICOM_TRANSFER_SYNTAX.JPEG_2000_LOSSLESS_ONLY,
			rows: 8,
			cols: 8,
			frameChunks: [new Uint8Array([0xff, 0x4f, 0xff, 0x51])],
		});
		const j2kHeader = parseDicomSliceHeader(j2kBuf);
		const j2kRes = decodeDicomSlicePixelData({
			buffer: j2kBuf,
			rows: j2kHeader.rows,
			cols: j2kHeader.cols,
			bitsAllocated: j2kHeader.bitsAllocated,
			pixelRepresentation: j2kHeader.pixelRepresentation,
			pixelDataByteOffset: j2kHeader.pixelDataByteOffset,
			pixelDataByteLength: j2kHeader.pixelDataByteLength,
			transferSyntaxUid: j2kHeader.transferSyntaxUid,
		});
		assert.equal(j2kRes.ok, false);
		if (!j2kRes.ok) {
			assert.equal(j2kRes.code, "UNSUPPORTED_TRANSFER_SYNTAX");
			assert.equal(j2kRes.transferSyntaxUid, DICOM_TRANSFER_SYNTAX.JPEG_2000_LOSSLESS_ONLY);
			assert.equal(j2kRes.labelRu, "JPEG 2000");
			assert.match(j2kRes.hintRu, /JPEG 2000/);
			assert.equal(/\b(UUID|API)\b/.test(j2kRes.hintRu), false);
		}
		const unknownBuf = buildEncapsulatedDicomPart10({
			transferSyntaxUid: "1.2.840.10008.1.2.999",
			rows: 8,
			cols: 8,
			frameChunks: [new Uint8Array([0x01, 0x02, 0x03, 0x04])],
		});
		await assert.rejects(
			() => buildVolumeFromDicomBuffers([{ buffer: unknownBuf, fileName: "unknown_ts.dcm" }]),
			(err: unknown) =>
				err instanceof DicomTransferSyntaxError &&
				err.code === "UNSUPPORTED_TRANSFER_SYNTAX" &&
				err.transferSyntaxUid === "1.2.840.10008.1.2.999",
		);

		const jlsBuf = buildEncapsulatedDicomPart10({
			transferSyntaxUid: DICOM_TRANSFER_SYNTAX.JPEG_LS_LOSSLESS,
			rows: 8,
			cols: 8,
			frameChunks: [new Uint8Array([0xff, 0xd8, 0xff, 0xf7])],
		});
		const jlsHeader = parseDicomSliceHeader(jlsBuf);
		const jlsRes = decodeDicomSlicePixelData({
			buffer: jlsBuf,
			rows: jlsHeader.rows,
			cols: jlsHeader.cols,
			bitsAllocated: jlsHeader.bitsAllocated,
			pixelRepresentation: jlsHeader.pixelRepresentation,
			pixelDataByteOffset: jlsHeader.pixelDataByteOffset,
			pixelDataByteLength: jlsHeader.pixelDataByteLength,
			transferSyntaxUid: jlsHeader.transferSyntaxUid,
		});
		assert.equal(jlsRes.ok, false);
		if (!jlsRes.ok) {
			assert.equal(jlsRes.code, "UNSUPPORTED_TRANSFER_SYNTAX");
			assert.equal(jlsRes.transferSyntaxUid, DICOM_TRANSFER_SYNTAX.JPEG_LS_LOSSLESS);
			assert.equal(jlsRes.labelRu, "JPEG-LS");
			assert.match(jlsRes.hintRu, /JPEG-LS/);
		}

		for (const uid of ["1.2.840.10008.1.2.4.201", DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN, DICOM_TRANSFER_SYNTAX.JPEG_BASELINE_1]) {
			const res = decodeDicomSlicePixelData({
				buffer: new ArrayBuffer(32),
				rows: 4,
				cols: 4,
				pixelDataByteOffset: 0,
				transferSyntaxUid: uid,
			});
			assert.equal(res.ok, false);
			if (!res.ok) {
				assert.equal(res.code, "UNSUPPORTED_TRANSFER_SYNTAX");
				assert.equal(res.transferSyntaxUid, uid);
				assert.ok(res.labelRu.length > 0 && res.hintRu.length > 0);
			}
		}
	});

	it("decodes Explicit VR Big Endian (1.2.840.10008.1.2.2) 16-bit signed voxels via swap16", () => {
		const expected = new Int16Array([-1000, -350, 0, 420, 1500, 3071]);
		const buf = new ArrayBuffer(expected.length * 2);
		const view = new DataView(buf);
		for (let i = 0; i < expected.length; i++) {
			view.setInt16(i * 2, expected[i] ?? 0, false); // Big Endian
		}
		const decoded = decodeDicomSlicePixelData({
			buffer: buf,
			rows: 2,
			cols: 3,
			bitsAllocated: 16,
			pixelRepresentation: 1,
			pixelDataByteOffset: 0,
			transferSyntaxUid: DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_BIG_ENDIAN,
		});
		assert.equal(decoded.ok, true);
		if (!decoded.ok) return;
		assert.deepEqual(Array.from(decoded.pixels), Array.from(expected));
	});

	it("decodes real CBCT slice apps/api/data/radiology/demo_cbct/I0000001.dcm without silent black screen", async () => {
		const samplePath = path.resolve(process.cwd(), "apps/api/data/radiology/demo_cbct/I0000001.dcm");
		const fileBytes = fs.readFileSync(samplePath);
		const dcmBuf = fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength);

		const header = parseDicomSliceHeader(dcmBuf);
		assert.equal(header.transferSyntaxUid, DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN);
		assert.ok(header.rows > 0 && header.cols > 0);

		const decoded = decodeDicomSlicePixelData({
			buffer: dcmBuf,
			rows: header.rows,
			cols: header.cols,
			bitsAllocated: header.bitsAllocated,
			pixelRepresentation: header.pixelRepresentation,
			pixelDataByteOffset: header.pixelDataByteOffset,
			pixelDataByteLength: header.pixelDataByteLength,
			transferSyntaxUid: header.transferSyntaxUid,
		});
		assert.equal(decoded.ok, true);
		if (!decoded.ok) return;
		assert.equal(decoded.pixels.length, header.rows * header.cols);

		const volume = await buildVolumeFromDicomBuffers([{ buffer: dcmBuf, fileName: "I0000001.dcm" }]);
		assert.equal(volume.dimensions.width, header.cols);
		assert.equal(volume.dimensions.height, header.rows);
		assert.equal(volume.dimensions.depth, 1);
		assert.ok(volume.maxHU > volume.minHU, "Real CBCT slice must produce non-flat HU range");
	});
});
