/**
 * pdfExtractor/pdfStreamDecoders.ts — Layer 2 JPEG/JP2 validation, PNG predictor unfiltering,
 * `/Decode` inversion, BT.601 RGB→Gray conversion, and single-allocation PNG encoding.
 */

import { isWhitespaceByte, parseDirectIntegerField } from "./pdfObjectScanner";
import type { FlateDecodeParms } from "./pdfExtractorTypes";

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const ZLIB_MAX_STORED_BLOCK = 65535;
const PNG_FRAMING_OVERHEAD_BYTES = 8 + (12 + 13) + 12 + 12; // sig + IHDR + IDAT wrapper + IEND

const CRC32_TABLE = (() => {
	const tbl = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) {
			c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
		}
		tbl[n] = c >>> 0;
	}
	return tbl;
})();

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		c = ((CRC32_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8)) >>> 0;
	}
	return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a: number, b: number, c: number): number {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	if (pa <= pb && pa <= pc) return a;
	if (pb <= pc) return b;
	return c;
}

function unfilterRowSub(
	data: Uint8Array,
	srcDataOff: number,
	out: Uint8Array,
	dstOff: number,
	rowBytes: number,
	bpp: number,
): void {
	for (let x = 0; x < rowBytes; x++) {
		const raw = data[srcDataOff + x] ?? 0;
		const left = x >= bpp ? (out[dstOff + x - bpp] ?? 0) : 0;
		out[dstOff + x] = (raw + left) & 0xff;
	}
}

function unfilterRowUp(
	data: Uint8Array,
	srcDataOff: number,
	out: Uint8Array,
	dstOff: number,
	prevOff: number,
	rowIndex: number,
	rowBytes: number,
): void {
	for (let x = 0; x < rowBytes; x++) {
		const raw = data[srcDataOff + x] ?? 0;
		const up = rowIndex > 0 ? (out[prevOff + x] ?? 0) : 0;
		out[dstOff + x] = (raw + up) & 0xff;
	}
}

function unfilterRowAvg(
	data: Uint8Array,
	srcDataOff: number,
	out: Uint8Array,
	dstOff: number,
	prevOff: number,
	rowIndex: number,
	rowBytes: number,
	bpp: number,
): void {
	for (let x = 0; x < rowBytes; x++) {
		const raw = data[srcDataOff + x] ?? 0;
		const left = x >= bpp ? (out[dstOff + x - bpp] ?? 0) : 0;
		const up = rowIndex > 0 ? (out[prevOff + x] ?? 0) : 0;
		out[dstOff + x] = (raw + ((left + up) >>> 1)) & 0xff;
	}
}

function unfilterRowPaeth(
	data: Uint8Array,
	srcDataOff: number,
	out: Uint8Array,
	dstOff: number,
	prevOff: number,
	rowIndex: number,
	rowBytes: number,
	bpp: number,
): void {
	for (let x = 0; x < rowBytes; x++) {
		const raw = data[srcDataOff + x] ?? 0;
		const left = x >= bpp ? (out[dstOff + x - bpp] ?? 0) : 0;
		const up = rowIndex > 0 ? (out[prevOff + x] ?? 0) : 0;
		const upLeft = rowIndex > 0 && x >= bpp ? (out[prevOff + x - bpp] ?? 0) : 0;
		out[dstOff + x] = (raw + paethPredictor(left, up, upLeft)) & 0xff;
	}
}

function decodePngFilterRow(
	data: Uint8Array,
	srcDataOff: number,
	out: Uint8Array,
	dstOff: number,
	prevOff: number,
	rowIndex: number,
	rowBytes: number,
	bpp: number,
	filterType: number,
): boolean {
	if (filterType === 0) {
		out.set(data.subarray(srcDataOff, srcDataOff + rowBytes), dstOff);
		return true;
	}
	if (filterType === 1) {
		unfilterRowSub(data, srcDataOff, out, dstOff, rowBytes, bpp);
		return true;
	}
	if (filterType === 2) {
		unfilterRowUp(data, srcDataOff, out, dstOff, prevOff, rowIndex, rowBytes);
		return true;
	}
	if (filterType === 3) {
		unfilterRowAvg(data, srcDataOff, out, dstOff, prevOff, rowIndex, rowBytes, bpp);
		return true;
	}
	if (filterType === 4) {
		unfilterRowPaeth(data, srcDataOff, out, dstOff, prevOff, rowIndex, rowBytes, bpp);
		return true;
	}
	return false;
}

export function unfilterPngPredictor(
	data: Uint8Array,
	rowBytes: number,
	rows: number,
	bytesPerPixel: number,
): Uint8Array | null {
	const stride = 1 + rowBytes;
	if (!Number.isSafeInteger(stride * rows) || data.length < stride * rows) return null;
	const out = new Uint8Array(rowBytes * rows);
	const bpp = Math.max(1, bytesPerPixel);

	for (let r = 0; r < rows; r++) {
		const srcOff = r * stride;
		const dstOff = r * rowBytes;
		const prevOff = dstOff - rowBytes;
		const filterType = data[srcOff] ?? 0;
		const ok = decodePngFilterRow(
			data,
			srcOff + 1,
			out,
			dstOff,
			prevOff,
			r,
			rowBytes,
			bpp,
			filterType,
		);
		if (!ok) return null;
	}

	return out;
}

/**
 * Converts packed 8-bit RGB bytes to 8-bit grayscale using BT.601 weights (`0.299 / 0.587 / 0.114`).
 */
export function convertRgbBytesToGrayscale(
	rgb: Uint8Array,
	width: number,
	height: number,
): Uint8Array {
	const count = width * height;
	const out = new Uint8Array(count);
	for (let i = 0; i < count; i++) {
		const off = i * 3;
		const r = rgb[off] ?? 0;
		const g = rgb[off + 1] ?? 0;
		const b = rgb[off + 2] ?? 0;
		const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
		out[i] = y < 0 ? 0 : y > 255 ? 255 : y;
	}
	return out;
}

export function applyDecodeInversion(
	pixels: Uint8Array,
	decode: readonly number[] | null,
	components: number,
	bitsPerComponent: number,
): void {
	if (!decode || decode.length < components * 2) return;
	if (bitsPerComponent === 8) {
		for (let c = 0; c < components; c++) {
			if (decode[c * 2] === 1 && decode[c * 2 + 1] === 0) {
				for (let i = c; i < pixels.length; i += components) {
					pixels[i] = 255 - (pixels[i] ?? 0);
				}
			}
		}
	} else if (bitsPerComponent === 16 && components === 1 && decode[0] === 1 && decode[1] === 0) {
		for (let i = 0; i + 1 < pixels.length; i += 2) {
			const val = ((pixels[i] ?? 0) << 8) | (pixels[i + 1] ?? 0);
			const inv = 65535 - val;
			pixels[i] = (inv >>> 8) & 0xff;
			pixels[i + 1] = inv & 0xff;
		}
	}
}

export function resolveFlateComponents(
	colorSpace: string | null,
	dictText: string,
	decodeParms: FlateDecodeParms,
): 1 | 3 | null {
	if (colorSpace === "DeviceGray" || colorSpace === "CalGray") return 1;
	if (colorSpace === "DeviceRGB" || colorSpace === "CalRGB") return 3;
	if (colorSpace === "ICCBased") {
		const nField = parseDirectIntegerField(dictText, "N");
		if (nField === 1 || nField === 3) return nField;
		if (decodeParms.colors === 1 || decodeParms.colors === 3) return decodeParms.colors;
		return 3;
	}
	if (decodeParms.colors === 1 || decodeParms.colors === 3) return decodeParms.colors;
	return null;
}

export function isValidJpegBytes(data: Uint8Array): boolean {
	if (data.length < 4) return false;
	return (
		data[0] === 0xff &&
		data[1] === 0xd8 &&
		data[data.length - 2] === 0xff &&
		data[data.length - 1] === 0xd9
	);
}

export function isValidJpeg2000Bytes(data: Uint8Array): boolean {
	if (data.length < 12) return false;
	const isJp2Box =
		data[0] === 0x00 &&
		data[1] === 0x00 &&
		data[2] === 0x00 &&
		data[3] === 0x0c &&
		data[4] === 0x6a &&
		data[5] === 0x50 &&
		data[6] === 0x20 &&
		data[7] === 0x20;
	const isCodestream =
		data[0] === 0xff &&
		data[1] === 0x4f &&
		data[2] === 0xff &&
		data[3] === 0x51;
	return isJp2Box || isCodestream;
}

export function trimTrailingWhitespaceAfterJpegEoi(slice: Uint8Array): Uint8Array {
	let end = slice.length;
	let trimmed = 0;
	while (end > 4 && trimmed < 8 && isWhitespaceByte(slice[end - 1] ?? 0)) {
		end--;
		trimmed++;
	}
	if (end < slice.length && slice[end - 2] === 0xff && slice[end - 1] === 0xd9) {
		return slice.slice(0, end);
	}
	return slice.slice();
}

export function estimatePngByteLength(
	width: number,
	height: number,
	bitDepth: 8 | 16,
	colorType: 0 | 2,
): number | null {
	const channels = colorType === 2 ? 3 : 1;
	const rowBytes = width * channels * (bitDepth / 8);
	const rawLen = height * (1 + rowBytes);
	if (!Number.isSafeInteger(rawLen) || rawLen <= 0) return null;
	const blockCount = Math.max(1, Math.ceil(rawLen / ZLIB_MAX_STORED_BLOCK));
	const zlibLen = 2 + blockCount * 5 + rawLen + 4;
	const totalLen = PNG_FRAMING_OVERHEAD_BYTES + zlibLen;
	return Number.isSafeInteger(totalLen) && totalLen > 0 ? totalLen : null;
}

function writeAsciiTag(target: Uint8Array, offset: number, tag: string): void {
	for (let i = 0; i < 4; i++) {
		target[offset + i] = tag.charCodeAt(i);
	}
}

/**
 * Encodes packed grayscale (8/16-bit) or RGB (8-bit) pixels into a valid PNG inside a single
 * output allocation (no intermediate scanline/zlib buffer copies — 4 GB RAM safe).
 */
export function encodeRawImageToPng(
	width: number,
	height: number,
	bitDepth: 8 | 16,
	colorType: 0 | 2,
	pixels: Uint8Array,
): Uint8Array {
	const channels = colorType === 2 ? 3 : 1;
	const rowBytes = width * channels * (bitDepth / 8);
	const rawLen = height * (1 + rowBytes);
	const blockCount = Math.max(1, Math.ceil(rawLen / ZLIB_MAX_STORED_BLOCK));
	const zlibLen = 2 + blockCount * 5 + rawLen + 4;
	const totalLen = PNG_FRAMING_OVERHEAD_BYTES + zlibLen;

	const png = new Uint8Array(totalLen);
	const view = new DataView(png.buffer);
	png.set(PNG_SIGNATURE, 0);

	// IHDR chunk at offset 8 (length=13, total=25)
	view.setUint32(8, 13, false);
	writeAsciiTag(png, 12, "IHDR");
	view.setUint32(16, width, false);
	view.setUint32(20, height, false);
	png[24] = bitDepth;
	png[25] = colorType;
	png[26] = 0;
	png[27] = 0;
	png[28] = 0;
	view.setUint32(29, crc32(png.subarray(12, 29)), false);

	// IDAT chunk header at offset 33
	const idatTypeStart = 37;
	view.setUint32(33, zlibLen, false);
	writeAsciiTag(png, idatTypeStart, "IDAT");

	// RFC 1950 zlib header (CM=8 deflate, CINFO=7, FCHECK makes 0x7801 % 31 === 0)
	let dstPos = 41;
	png[dstPos++] = 0x78;
	png[dstPos++] = 0x01;

	let row = 0;
	let col = 0; // 0 = PNG filter byte (0x00), 1..rowBytes = row pixel bytes
	let writtenRaw = 0;
	let adlerA = 1;
	let adlerB = 0;
	const mod = 65521;

	for (let blockIdx = 0; blockIdx < blockCount; blockIdx++) {
		const isFinal = blockIdx === blockCount - 1;
		const blockLen = Math.min(ZLIB_MAX_STORED_BLOCK, rawLen - writtenRaw);
		png[dstPos] = isFinal ? 0x01 : 0x00;
		view.setUint16(dstPos + 1, blockLen, true);
		view.setUint16(dstPos + 3, (~blockLen) & 0xffff, true);
		dstPos += 5;

		let remaining = blockLen;
		while (remaining > 0) {
			if (col === 0) {
				png[dstPos++] = 0;
				adlerB = (adlerB + adlerA) % mod;
				col = 1;
				remaining--;
			} else {
				const take = Math.min(remaining, rowBytes - (col - 1));
				const srcStart = row * rowBytes + (col - 1);
				png.set(pixels.subarray(srcStart, srcStart + take), dstPos);
				for (let k = 0; k < take; k++) {
					adlerA = (adlerA + (pixels[srcStart + k] ?? 0)) % mod;
					adlerB = (adlerB + adlerA) % mod;
				}
				dstPos += take;
				col += take;
				remaining -= take;
			}
			if (col > rowBytes) {
				col = 0;
				row++;
			}
		}
		writtenRaw += blockLen;
	}

	view.setUint32(dstPos, ((adlerB << 16) | adlerA) >>> 0, false);
	dstPos += 4;
	view.setUint32(dstPos, crc32(png.subarray(idatTypeStart, dstPos)), false);
	dstPos += 4;

	// IEND chunk (12 bytes)
	view.setUint32(dstPos, 0, false);
	writeAsciiTag(png, dstPos + 4, "IEND");
	view.setUint32(dstPos + 8, crc32(png.subarray(dstPos + 4, dstPos + 8)), false);
	return png;
}
