import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import { DICOM_TRANSFER_SYNTAX, parseDicomSliceHeader } from "../../dicomSliceHeaderParser";
import {
	DicomTransferSyntaxError,
	decodeDicomSlicePixelDataAsync,
	maybeInflateDeflatedDicomPart10,
} from "../dicomTransferSyntaxCodec";
import { ensureWasmCodecLoaded, inflateRawWithLimit } from "../dicomWasmCodecLoader";
import { buildVolumeFromDicomBuffers } from "../realDicomVoxelIngestion";

function writeAsciiTag(chunks: Uint8Array[], group: number, element: number, vr: string, value: string): void {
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

function concatUint8(chunks: readonly Uint8Array[]): Uint8Array {
	const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const c of chunks) {
		out.set(c, offset);
		offset += c.byteLength;
	}
	return out;
}

function buildEncapsulatedDicomPart10(params: {
	readonly transferSyntaxUid: string;
	readonly rows: number;
	readonly cols: number;
	readonly bitsAllocated: number;
	readonly bitsStored: number;
	readonly pixelRepresentation: number;
	readonly frameFragments: readonly Uint8Array[];
}): ArrayBuffer {
	const chunks: Uint8Array[] = [];
	const preamble = new Uint8Array(132);
	preamble[128] = 0x44;
	preamble[129] = 0x49;
	preamble[130] = 0x43;
	preamble[131] = 0x4d;
	chunks.push(preamble);

	writeAsciiTag(chunks, 0x0002, 0x0010, "UI", params.transferSyntaxUid);
	writeAsciiTag(chunks, 0x0010, 0x0010, "PN", "Petrov Sergey");
	writeAsciiTag(chunks, 0x0018, 0x0050, "DS", "0.2");
	writeAsciiTag(chunks, 0x0020, 0x0032, "DS", "0\\0\\2.0");
	writeAsciiTag(chunks, 0x0020, 0x0037, "DS", "1\\0\\0\\0\\1\\0");
	writeUint16Tag(chunks, 0x0028, 0x0010, "US", params.rows);
	writeUint16Tag(chunks, 0x0028, 0x0011, "US", params.cols);
	writeAsciiTag(chunks, 0x0028, 0x0030, "DS", "0.2\\0.2");
	writeUint16Tag(chunks, 0x0028, 0x0100, "US", params.bitsAllocated);
	writeUint16Tag(chunks, 0x0028, 0x0101, "US", params.bitsStored);
	writeUint16Tag(chunks, 0x0028, 0x0103, "US", params.pixelRepresentation);
	writeAsciiTag(chunks, 0x0028, 0x1052, "DS", "0");
	writeAsciiTag(chunks, 0x0028, 0x1053, "DS", "1");

	const pxHeader = new Uint8Array(12);
	const pxView = new DataView(pxHeader.buffer);
	pxView.setUint16(0, 0x7fe0, true);
	pxView.setUint16(2, 0x0010, true);
	pxHeader[4] = "O".charCodeAt(0);
	pxHeader[5] = "B".charCodeAt(0);
	pxView.setUint32(8, 0xffffffff, true);
	chunks.push(pxHeader);

	const bot = new Uint8Array(8);
	const botView = new DataView(bot.buffer);
	botView.setUint16(0, 0xfffe, true);
	botView.setUint16(2, 0xe000, true);
	botView.setUint32(4, 0, true);
	chunks.push(bot);

	for (const frag of params.frameFragments) {
		const fragHead = new Uint8Array(8);
		const fv = new DataView(fragHead.buffer);
		fv.setUint16(0, 0xfffe, true);
		fv.setUint16(2, 0xe000, true);
		fv.setUint32(4, frag.byteLength, true);
		chunks.push(fragHead, frag);
	}

	const seqEnd = new Uint8Array(8);
	const sv = new DataView(seqEnd.buffer);
	sv.setUint16(0, 0xfffe, true);
	sv.setUint16(2, 0xe0dd, true);
	sv.setUint32(4, 0, true);
	chunks.push(seqEnd);

	return concatUint8(chunks).buffer;
}

function buildDeflatedPart10Dicom(params: {
	readonly rows: number;
	readonly cols: number;
	readonly pixels: Int16Array;
}): ArrayBuffer {
	const metaChunks: Uint8Array[] = [];
	const preamble = new Uint8Array(132);
	preamble[128] = 0x44;
	preamble[129] = 0x49;
	preamble[130] = 0x43;
	preamble[131] = 0x4d;
	metaChunks.push(preamble);
	writeAsciiTag(metaChunks, 0x0002, 0x0010, "UI", DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN);

	const datasetChunks: Uint8Array[] = [];
	writeAsciiTag(datasetChunks, 0x0010, 0x0010, "PN", "Sidorova Anna");
	writeAsciiTag(datasetChunks, 0x0018, 0x0050, "DS", "0.3");
	writeAsciiTag(datasetChunks, 0x0020, 0x0032, "DS", "0\\0\\3.0");
	writeAsciiTag(datasetChunks, 0x0020, 0x0037, "DS", "1\\0\\0\\0\\1\\0");
	writeUint16Tag(datasetChunks, 0x0028, 0x0010, "US", params.rows);
	writeUint16Tag(datasetChunks, 0x0028, 0x0011, "US", params.cols);
	writeAsciiTag(datasetChunks, 0x0028, 0x0030, "DS", "0.25\\0.25");
	writeUint16Tag(datasetChunks, 0x0028, 0x0100, "US", 16);
	writeUint16Tag(datasetChunks, 0x0028, 0x0101, "US", 16);
	writeUint16Tag(datasetChunks, 0x0028, 0x0103, "US", 1);
	writeAsciiTag(datasetChunks, 0x0028, 0x1052, "DS", "0");
	writeAsciiTag(datasetChunks, 0x0028, 0x1053, "DS", "1");

	const pixelBytes = new Uint8Array(params.pixels.buffer, params.pixels.byteOffset, params.pixels.byteLength);
	const pxHead = new Uint8Array(12);
	const pv = new DataView(pxHead.buffer);
	pv.setUint16(0, 0x7fe0, true);
	pv.setUint16(2, 0x0010, true);
	pxHead[4] = "O".charCodeAt(0);
	pxHead[5] = "W".charCodeAt(0);
	pv.setUint32(8, pixelBytes.byteLength, true);
	datasetChunks.push(pxHead, pixelBytes);

	const rawDataset = concatUint8(datasetChunks);
	const deflated = zlib.deflateRawSync(rawDataset);
	return concatUint8([...metaChunks, deflated]).buffer;
}

describe("CBCT-W1B: Lazy WASM Codecs (J2K / JPEG-LS / HTJ2K / Turbo8) & Deflated (.2.1.99)", () => {
	it("initializes all 4 Cornerstone WASM decoders cleanly on demand", async () => {
		for (const codec of ["openjpeg", "charls", "openjph", "libjpeg_turbo_8bit"] as const) {
			const loaded = await ensureWasmCodecLoaded(codec);
			assert.equal(loaded, true, `WASM codec ${codec} failed to initialize`);
		}
	});

	it("decodes real Deflated (.2.1.99) raw pixels and full Part 10 DICOM bit-exact via zlib/pako", async () => {
		const rows = 8;
		const cols = 8;
		const expected = new Int16Array(rows * cols);
		for (let i = 0; i < expected.length; i++) {
			expected[i] = i % 2 === 0 ? -1000 + i * 25 : 400 + i * 17;
		}

		// 1. Raw deflated pixel buffer
		const deflatedRaw = zlib.deflateRawSync(
			new Uint8Array(expected.buffer, expected.byteOffset, expected.byteLength),
		);
		const rawBuf = new Uint8Array(deflatedRaw).buffer;
		const rawDec = await decodeDicomSlicePixelDataAsync({
			buffer: rawBuf,
			rows,
			cols,
			bitsAllocated: 16,
			pixelRepresentation: 1,
			pixelDataByteOffset: 0,
			transferSyntaxUid: DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN,
		});
		assert.equal(rawDec.ok, true);
		if (!rawDec.ok) return;
		assert.deepEqual(Array.from(rawDec.pixels), Array.from(expected));

		// 2. Full Part 10 Deflated DICOM file (.2.1.99) through volume ingestion
		const dcmDeflatedBuf = buildDeflatedPart10Dicom({ rows, cols, pixels: expected });
		const preCheck = await maybeInflateDeflatedDicomPart10(dcmDeflatedBuf);
		assert.equal(preCheck.inflated, true);

		const vol = await buildVolumeFromDicomBuffers([{ buffer: dcmDeflatedBuf, fileName: "deflated.dcm" }]);
		assert.equal(vol.dimensions.width, cols);
		assert.equal(vol.dimensions.height, rows);
		assert.equal(vol.dimensions.depth, 1);
		assert.equal(vol.minHU, Math.min(...expected));
		assert.equal(vol.maxHU, Math.max(...expected));
	});

	it("blocks Deflated zip-bomb streams exceeding maxInflateBytes", async () => {
		const bombPayload = new Uint8Array(256 * 1024).fill(0x41);
		const deflatedBomb = zlib.deflateRawSync(bombPayload);

		const res = await inflateRawWithLimit(new Uint8Array(deflatedBomb), 32 * 1024);
		assert.equal(res.ok, false);
		if (!res.ok) {
			assert.equal(res.reason, "LIMIT_EXCEEDED");
		}
	});

	it("round-trips 12-bit signed JPEG 2000 (.4.90) multi-fragment DICOM through OpenJPEG WASM", async () => {
		const ojMod: unknown = await import("@cornerstonejs/codec-openjpeg");
		const ojFactory =
			typeof ojMod === "function"
				? ojMod
				: typeof ojMod === "object" && ojMod !== null && "default" in ojMod && typeof ojMod.default === "function"
					? ojMod.default
					: null;
		assert.ok(ojFactory, "OpenJPEG module factory must be callable");
		const oj = (await ojFactory()) as {
			J2KEncoder: new () => {
				setDecompositions(n: number): void;
				getDecodedBuffer(info: {
					width: number;
					height: number;
					bitsPerSample: number;
					componentCount: number;
					isSigned: boolean;
				}): Uint8Array;
				encode(): void;
				getEncodedBuffer(): Uint8Array;
				delete(): void;
			};
		};

		const rows = 32;
		const cols = 32;
		const expected = new Int16Array(rows * cols);
		for (let i = 0; i < expected.length; i++) {
			expected[i] = ((i * 73) % 3000) - 1000;
		}
		expected[0] = -2048;
		expected[1] = 2047;

		const enc = new oj.J2KEncoder();
		enc.setDecompositions(2);
		const inWasm = enc.getDecodedBuffer({
			width: cols,
			height: rows,
			bitsPerSample: 12,
			componentCount: 1,
			isSigned: true,
		});
		inWasm.set(new Uint8Array(expected.buffer, expected.byteOffset, expected.byteLength));
		enc.encode();
		const j2kCodestream = new Uint8Array(enc.getEncodedBuffer());
		enc.delete();

		const splitAt = Math.floor(j2kCodestream.byteLength / 2);
		const dcmBuf = buildEncapsulatedDicomPart10({
			transferSyntaxUid: DICOM_TRANSFER_SYNTAX.JPEG_2000_LOSSLESS_ONLY,
			rows,
			cols,
			bitsAllocated: 16,
			bitsStored: 12,
			pixelRepresentation: 1,
			frameFragments: [j2kCodestream.subarray(0, splitAt), j2kCodestream.subarray(splitAt)],
		});

		const j2kHeader = parseDicomSliceHeader(dcmBuf);
		const rawDecoded = await decodeDicomSlicePixelDataAsync({
			buffer: dcmBuf,
			rows: j2kHeader.rows,
			cols: j2kHeader.cols,
			bitsAllocated: j2kHeader.bitsAllocated,
			pixelRepresentation: j2kHeader.pixelRepresentation,
			pixelDataByteOffset: j2kHeader.pixelDataByteOffset,
			pixelDataByteLength: j2kHeader.pixelDataByteLength,
			transferSyntaxUid: j2kHeader.transferSyntaxUid,
		});
		assert.equal(rawDecoded.ok, true);
		if (!rawDecoded.ok) return;
		assert.deepEqual(Array.from(rawDecoded.pixels), Array.from(expected));

		const volume = await buildVolumeFromDicomBuffers([{ buffer: dcmBuf, fileName: "j2k_12bit.dcm" }]);
		assert.equal(volume.dimensions.width, cols);
		assert.equal(volume.dimensions.height, rows);
		assert.equal(volume.minHU, -2048);
		assert.equal(volume.maxHU, 2047);
		const flippedRow0Offset = volume.isFlippedY ? (rows - 1) * cols : 0;
		assert.equal(volume.data[flippedRow0Offset], -2048);
		assert.equal(volume.data[flippedRow0Offset + 1], 2047);
	});

	it("round-trips 12-bit unsigned JPEG-LS (.4.80) multi-fragment DICOM through CharLS WASM", async () => {
		const chMod: unknown = await import("@cornerstonejs/codec-charls");
		const chFactory =
			typeof chMod === "function"
				? chMod
				: typeof chMod === "object" && chMod !== null && "default" in chMod && typeof chMod.default === "function"
					? chMod.default
					: null;
		assert.ok(chFactory, "CharLS module factory must be callable");
		const ch = (await chFactory()) as {
			JpegLSEncoder: new () => {
				getDecodedBuffer(info: {
					width: number;
					height: number;
					bitsPerSample: number;
					componentCount: number;
					isSigned: boolean;
				}): Uint8Array;
				encode(): void;
				getEncodedBuffer(): Uint8Array;
				delete(): void;
			};
		};

		const rows = 16;
		const cols = 16;
		const expected = new Uint16Array(rows * cols);
		for (let i = 0; i < expected.length; i++) {
			expected[i] = (i * 97) % 4096;
		}
		expected[0] = 0;
		expected[5] = 4095;

		const enc = new ch.JpegLSEncoder();
		const inWasm = enc.getDecodedBuffer({
			width: cols,
			height: rows,
			bitsPerSample: 12,
			componentCount: 1,
			isSigned: false,
		});
		inWasm.set(new Uint8Array(expected.buffer, expected.byteOffset, expected.byteLength));
		enc.encode();
		const jlsCodestream = new Uint8Array(enc.getEncodedBuffer());
		enc.delete();

		const splitAt = Math.floor(jlsCodestream.byteLength / 2);
		const dcmBuf = buildEncapsulatedDicomPart10({
			transferSyntaxUid: DICOM_TRANSFER_SYNTAX.JPEG_LS_LOSSLESS,
			rows,
			cols,
			bitsAllocated: 16,
			bitsStored: 12,
			pixelRepresentation: 0,
			frameFragments: [jlsCodestream.subarray(0, splitAt), jlsCodestream.subarray(splitAt)],
		});

		const jlsHeader = parseDicomSliceHeader(dcmBuf);
		const rawDecoded = await decodeDicomSlicePixelDataAsync({
			buffer: dcmBuf,
			rows: jlsHeader.rows,
			cols: jlsHeader.cols,
			bitsAllocated: jlsHeader.bitsAllocated,
			pixelRepresentation: jlsHeader.pixelRepresentation,
			pixelDataByteOffset: jlsHeader.pixelDataByteOffset,
			pixelDataByteLength: jlsHeader.pixelDataByteLength,
			transferSyntaxUid: jlsHeader.transferSyntaxUid,
		});
		assert.equal(rawDecoded.ok, true);
		if (!rawDecoded.ok) return;
		assert.deepEqual(Array.from(rawDecoded.pixels), Array.from(expected));

		const volume = await buildVolumeFromDicomBuffers([{ buffer: dcmBuf, fileName: "jls_12bit.dcm" }]);
		assert.equal(volume.dimensions.width, cols);
		assert.equal(volume.dimensions.height, rows);
		assert.equal(volume.minHU, 0);
		assert.equal(volume.maxHU, 4095);
		const flippedRow0Offset = volume.isFlippedY ? (rows - 1) * cols : 0;
		assert.equal(volume.data[flippedRow0Offset], 0);
		assert.equal(volume.data[flippedRow0Offset + 5], 4095);
	});

	it("returns structured CORRUPT_PIXEL_DATA and WASM_CODEC_UNAVAILABLE without silent null/black screen", async () => {
		for (const uid of [
			DICOM_TRANSFER_SYNTAX.JPEG_2000_LOSSLESS_ONLY,
			DICOM_TRANSFER_SYNTAX.JPEG_LS_LOSSLESS,
			DICOM_TRANSFER_SYNTAX.HTJ2K_LOSSLESS,
			DICOM_TRANSFER_SYNTAX.JPEG_BASELINE_1,
		]) {
			const corruptBuf = buildEncapsulatedDicomPart10({
				transferSyntaxUid: uid,
				rows: 16,
				cols: 16,
				bitsAllocated: uid === DICOM_TRANSFER_SYNTAX.JPEG_BASELINE_1 ? 8 : 16,
				bitsStored: uid === DICOM_TRANSFER_SYNTAX.JPEG_BASELINE_1 ? 8 : 12,
				pixelRepresentation: 0,
				frameFragments: [new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x01])],
			});
			const header = parseDicomSliceHeader(corruptBuf);
			const res = await decodeDicomSlicePixelDataAsync({
				buffer: corruptBuf,
				rows: header.rows,
				cols: header.cols,
				bitsAllocated: header.bitsAllocated,
				pixelRepresentation: header.pixelRepresentation,
				pixelDataByteOffset: header.pixelDataByteOffset,
				pixelDataByteLength: header.pixelDataByteLength,
				transferSyntaxUid: header.transferSyntaxUid,
			});
			assert.equal(res.ok, false, `Expected failure for corrupt ${uid}`);
			if (!res.ok) {
				assert.equal(res.code, "CORRUPT_PIXEL_DATA");
				assert.ok(res.labelRu.length > 0 && res.hintRu.length > 0);
			}
		}

		const htj2kBuf = buildEncapsulatedDicomPart10({
			transferSyntaxUid: DICOM_TRANSFER_SYNTAX.HTJ2K,
			rows: 8,
			cols: 8,
			bitsAllocated: 16,
			bitsStored: 16,
			pixelRepresentation: 1,
			frameFragments: [new Uint8Array([0xff, 0x4f, 0xff, 0x51])],
		});
		const htjHeader = parseDicomSliceHeader(htj2kBuf);
		const unavailableRes = await decodeDicomSlicePixelDataAsync(
			{
				buffer: htj2kBuf,
				rows: htjHeader.rows,
				cols: htjHeader.cols,
				bitsAllocated: htjHeader.bitsAllocated,
				pixelRepresentation: htjHeader.pixelRepresentation,
				pixelDataByteOffset: htjHeader.pixelDataByteOffset,
				pixelDataByteLength: htjHeader.pixelDataByteLength,
				transferSyntaxUid: htjHeader.transferSyntaxUid,
			},
			{
				wasmOverrides: {
					importModule: async () => {
						throw new Error("WASM_BLOCKED_BY_CSP");
					},
				},
			},
		);
		assert.equal(unavailableRes.ok, false);
		if (!unavailableRes.ok) {
			assert.equal(unavailableRes.code, "WASM_CODEC_UNAVAILABLE");
			assert.equal(unavailableRes.labelRu, "HTJ2K (JPEG 2000)");
		}

		await assert.rejects(
			() => buildVolumeFromDicomBuffers([{ buffer: htj2kBuf, fileName: "corrupt_htj2k.dcm" }]),
			(err: unknown) => err instanceof DicomTransferSyntaxError && err.code === "CORRUPT_PIXEL_DATA",
		);
	});

	it("preserves uncompressed regression on real CBCT slice apps/api/data/radiology/demo_cbct/I0000001.dcm", async () => {
		const samplePath = path.resolve(process.cwd(), "apps/api/data/radiology/demo_cbct/I0000001.dcm");
		const fileBytes = fs.readFileSync(samplePath);
		const dcmBuf = fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength);

		const header = parseDicomSliceHeader(dcmBuf);
		const res = await decodeDicomSlicePixelDataAsync({
			buffer: dcmBuf,
			rows: header.rows,
			cols: header.cols,
			bitsAllocated: header.bitsAllocated,
			pixelRepresentation: header.pixelRepresentation,
			pixelDataByteOffset: header.pixelDataByteOffset,
			pixelDataByteLength: header.pixelDataByteLength,
			transferSyntaxUid: header.transferSyntaxUid,
		});
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.equal(res.transferSyntaxUid, DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN);
		assert.equal(res.pixels.length, header.rows * header.cols);
	});
});
