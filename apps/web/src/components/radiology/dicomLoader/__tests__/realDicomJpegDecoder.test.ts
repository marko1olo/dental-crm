import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	convertDecodedJpegSamplesToUint16,
	decodeJpegLosslessSliceDetailed,
} from "../realDicomJpegDecoder";

/**
 * Builds a minimal valid single-channel JPEG Lossless SV1 (SOF3, predictor=1)
 * frame using a 1-bit Huffman code (0 -> category 0 / diff = 0), so every pixel
 * decodes deterministically to `1 << (precision - 1)`.
 */
function buildMinimalJpegLosslessFrame(params: {
	readonly precision: number;
	readonly width: number;
	readonly height: number;
	readonly numComp?: number;
	readonly sofMarker?: number;
	readonly trailingPaddingBytes?: number;
}): ArrayBuffer {
	const numComp = params.numComp ?? 1;
	const sofMarker = params.sofMarker ?? 0xc3;
	const sofLength = 8 + 3 * numComp;
	const bytes: number[] = [
		// SOI
		0xff, 0xd8,
		// SOF (default SOF3 = 0xFFC3)
		0xff, sofMarker,
		(sofLength >> 8) & 0xff, sofLength & 0xff,
		params.precision & 0xff,
		(params.height >> 8) & 0xff, params.height & 0xff,
		(params.width >> 8) & 0xff, params.width & 0xff,
		numComp & 0xff,
	];
	for (let c = 1; c <= numComp; c++) {
		bytes.push(c, 0x11, 0x00);
	}
	// DHT (DC table 0: 1 code of length 1 -> symbol 0x00)
	bytes.push(
		0xff, 0xc4, 0x00, 0x14, 0x00,
		0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
		0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
		0x00,
	);
	// SOS
	const sosLength = 6 + 2 * numComp;
	bytes.push(0xff, 0xda, (sosLength >> 8) & 0xff, sosLength & 0xff, numComp & 0xff);
	for (let c = 1; c <= numComp; c++) {
		bytes.push(c, 0x00);
	}
	// Ss=1 (predictor 1), Se=0, Ah/Al=0
	bytes.push(0x01, 0x00, 0x00);
	// Entropy-coded segment: all zero bits -> category 0 for every sample
	const totalSamples = params.width * params.height * numComp;
	const ecsBytes = Math.ceil(totalSamples / 8);
	for (let i = 0; i < ecsBytes; i++) {
		bytes.push(0x00);
	}
	// EOI
	bytes.push(0xff, 0xd9);
	const padding = params.trailingPaddingBytes ?? 0;
	const out = new Uint8Array(bytes.length + padding);
	out.set(bytes);
	return out.buffer;
}

describe("realDicomJpegDecoder — subarray safety, bit depth & header preflight", () => {
	it("respects even non-zero byteOffset and byteLength on pooled Uint8Array subarrays with zero-copy", () => {
		const slab = new Uint8Array([
			0xde, 0xad, 0xbe, 0xef, // leading garbage bytes (0..3)
			0x34, 0x12, // 0x1234
			0x78, 0x56, // 0x5678
			0xbc, 0x9a, // 0x9abc
			0xfe, 0xca, // trailing garbage bytes (10..11)
		]);
		const view = slab.subarray(4, 10);
		const pixels = convertDecodedJpegSamplesToUint16(view, 2);

		assert.equal(pixels.buffer, slab.buffer, "even byteOffset must take zero-copy path");
		assert.equal(pixels.byteOffset, 4);
		assert.deepEqual(Array.from(pixels), [0x1234, 0x5678, 0x9abc]);
	});

	it("handles odd non-zero byteOffset safely without RangeError or reading foreign bytes", () => {
		const slab = new Uint8Array([
			0xaa, 0xbb, 0xcc, // odd prefix (0..2)
			0x01, 0x02, // 0x0201
			0xff, 0x00, // 0x00ff
			0x10, 0x20, // 0x2010
			0xdd, 0xee, // trailing garbage
		]);
		const oddView = slab.subarray(3, 9);
		assert.equal(oddView.byteOffset % 2, 1);

		const pixels = convertDecodedJpegSamplesToUint16(oddView, 2);
		assert.deepEqual(Array.from(pixels), [0x0201, 0x00ff, 0x2010]);
	});

	it("preserves individual 8-bit samples instead of packing pairs into uint16", () => {
		const slab = new Uint8Array([0xfe, 0xfe, 0xfe, 10, 128, 255, 0, 0xed]);
		const view = slab.subarray(3, 7);
		const pixels = convertDecodedJpegSamplesToUint16(view, 1);

		assert.deepEqual(Array.from(pixels), [10, 128, 255, 0]);
	});

	it("preserves subarray bounds when decoder returns a Uint16Array view", () => {
		const full = new Uint16Array([11, 22, 33, 44, 55, 66]);
		const slice = full.subarray(2, 5);
		const pixels = convertDecodedJpegSamplesToUint16(slice, 2);

		assert.deepEqual(Array.from(pixels), [33, 44, 55]);
	});

	it("rejects odd byteLength when decoding 16-bit samples", () => {
		const oddLen = new Uint8Array([1, 2, 3]);
		assert.throws(() => convertDecodedJpegSamplesToUint16(oddLen, 2), RangeError);
	});

	it("decodes 8-bit and 16-bit JPEG Lossless SV1 frames accurately", () => {
		const frame8 = buildMinimalJpegLosslessFrame({ precision: 8, width: 2, height: 2 });
		const res8Auto = decodeJpegLosslessSliceDetailed(frame8);
		assert.equal(res8Auto.ok, true);
		if (res8Auto.ok) {
			assert.deepEqual(Array.from(res8Auto.pixels), [128, 128, 128, 128]);
		}

		const res8Explicit = decodeJpegLosslessSliceDetailed(frame8, 0, { bitsAllocated: 8 });
		assert.equal(res8Explicit.ok, true);
		if (res8Explicit.ok) {
			assert.deepEqual(Array.from(res8Explicit.pixels), [128, 128, 128, 128]);
		}

		const frame12 = buildMinimalJpegLosslessFrame({ precision: 12, width: 2, height: 2 });
		const res12 = decodeJpegLosslessSliceDetailed(frame12, 0, { bitsAllocated: 16 });
		assert.equal(res12.ok, true);
		if (res12.ok) {
			assert.deepEqual(Array.from(res12.pixels), [2048, 2048, 2048, 2048]);
		}

		const frame16 = buildMinimalJpegLosslessFrame({ precision: 16, width: 2, height: 2 });
		const res16 = decodeJpegLosslessSliceDetailed(frame16, 0, { bitsAllocated: 16 });
		assert.equal(res16.ok, true);
		if (res16.ok) {
			assert.deepEqual(Array.from(res16.pixels), [32768, 32768, 32768, 32768]);
		}
	});

	it("finds EOI beyond the old 8 KiB trailing padding window and rejects lossy/color SOF", () => {
		const padded = buildMinimalJpegLosslessFrame({
			precision: 12,
			width: 2,
			height: 2,
			trailingPaddingBytes: 16384,
		});
		const paddedRes = decodeJpegLosslessSliceDetailed(padded, 0, { bitsAllocated: 16 });
		assert.equal(paddedRes.ok, true);
		if (paddedRes.ok) {
			assert.deepEqual(Array.from(paddedRes.pixels), [2048, 2048, 2048, 2048]);
		}

		const lossy = buildMinimalJpegLosslessFrame({
			precision: 8,
			width: 2,
			height: 2,
			sofMarker: 0xc0,
		});
		const lossyRes = decodeJpegLosslessSliceDetailed(lossy);
		assert.equal(lossyRes.ok, false);
		if (!lossyRes.ok) {
			assert.ok(lossyRes.errorRu.includes("с потерями"));
		}

		const color = buildMinimalJpegLosslessFrame({
			precision: 8,
			width: 2,
			height: 2,
			numComp: 3,
		});
		const colorRes = decodeJpegLosslessSliceDetailed(color);
		assert.equal(colorRes.ok, false);
		if (!colorRes.ok) {
			assert.ok(colorRes.errorRu.includes("Цветной"));
		}
	});
});
