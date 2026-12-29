/**
 * pdfEmbeddedImageExtractor.ts — Безопасное извлечение встроенных снимков из PDF без внешних зависимостей.
 *
 * Особенности (4 ГБ ОЗУ safe):
 * - Никакого `readFileSync` и декодирования всего бинарного буфера в UTF-8 строку.
 * - Жёсткий лимит входного размера (`maxBytes`), числа изображений (`maxImages`) и суммарного вывода.
 * - Детекция `%PDF-` в первых 1024 байтах и честный отказ на `/Encrypt` (вне бинарных потоков).
 * - Извлечение `/Filter /DCTDecode` (JPEG с проверкой SOI `0xFF 0xD8` и EOI `0xFF 0xD9`),
 *   `/Filter /JPXDecode` (JPEG2000 с проверкой JP2/J2K сигнатуры)
 *   и (в async-режиме) `/Filter /FlateDecode` через `DecompressionStream("deflate")` (`cbctNiftiIo.ts`)
 *   с поддержкой PNG-предикторов (`/Predictor 10..15`), `/Decode [1 0]`, 16-бит grayscale и RGB→Gray `0.299/0.587/0.114`.
 * - Честный отказ при неподдерживаемом цветовом пространстве, сжатии, zip-bomb лимите или отсутствии снимков.
 */

import { decompressStreamWithLimit, Nifti1IoError } from "./cbctNiftiIo";

export const PDF_DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
export const PDF_DEFAULT_MAX_IMAGES = 64;
export const PDF_DEFAULT_MAX_TOTAL_EXTRACTED_BYTES = 64 * 1024 * 1024;
const PDF_HEADER_SCAN_LIMIT = 1024;
const PDF_MAX_DICT_SCAN_BYTES = 65536;

export type PdfExtractionErrorCode =
	| "PDF_TOO_LARGE"
	| "NOT_A_PDF"
	| "PDF_ENCRYPTED"
	| "NO_IMAGES"
	| "UNSUPPORTED_COLORSPACE"
	| "UNSUPPORTED_IMAGE_FORMAT"
	| "CORRUPT_IMAGE_STREAM"
	| "EXTRACTION_LIMIT_EXCEEDED";

export type PdfImageSkipReason =
	| "unsupported_filter"
	| "unsupported_colorspace"
	| "invalid_jpeg_markers"
	| "invalid_jpx_signature"
	| "corrupt_flate_stream"
	| "unsupported_predictor"
	| "truncated_stream"
	| "empty_stream";

export interface ExtractedPdfImage {
	readonly objectNumber: number;
	readonly format: "jpeg" | "jpeg2000" | "png";
	readonly mimeType: "image/jpeg" | "image/jp2" | "image/png";
	readonly filter: "DCTDecode" | "JPXDecode" | "FlateDecode";
	readonly width: number | null;
	readonly height: number | null;
	readonly bitsPerComponent: number | null;
	readonly colorSpace: string | null;
	readonly bytes: Uint8Array;
}

export interface SkippedPdfImage {
	readonly objectNumber: number;
	readonly reason: PdfImageSkipReason;
	readonly filter: string | null;
	readonly colorSpace: string | null;
}

export interface PdfExtractionOptions {
	readonly maxBytes?: number | undefined;
	readonly maxImages?: number | undefined;
	readonly maxTotalExtractedBytes?: number | undefined;
	readonly maxDecompressedBytesPerImage?: number | undefined;
	readonly convertRgbToGray?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
}

export type PdfImageExtractionResult =
	| {
			readonly ok: true;
			readonly pdfVersion: string;
			readonly images: readonly ExtractedPdfImage[];
			readonly skippedImages: readonly SkippedPdfImage[];
	  }
	| {
			readonly ok: false;
			readonly code: PdfExtractionErrorCode;
			readonly titleRu: string;
			readonly hintRu: string;
			readonly pdfVersion?: string | undefined;
			readonly skippedImages: readonly SkippedPdfImage[];
	  };

const UNSUPPORTED_COLORSPACES = new Set([
	"DeviceCMYK",
	"Separation",
	"DeviceN",
	"Indexed",
	"Pattern",
	"Lab",
]);

function isWhitespaceByte(b: number): boolean {
	return b === 0x00 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d || b === 0x20;
}

function isDelimiterByte(b: number): boolean {
	return (
		b === 0x28 || // (
		b === 0x29 || // )
		b === 0x3c || // <
		b === 0x3e || // >
		b === 0x5b || // [
		b === 0x5d || // ]
		b === 0x7b || // {
		b === 0x7d || // }
		b === 0x2f || // /
		b === 0x25 // %
	);
}

function isTokenBoundaryByte(b: number | undefined): boolean {
	if (b === undefined) return true;
	return isWhitespaceByte(b) || isDelimiterByte(b);
}

function matchesAsciiAt(bytes: Uint8Array, offset: number, ascii: string): boolean {
	if (offset < 0 || offset + ascii.length > bytes.length) return false;
	for (let i = 0; i < ascii.length; i++) {
		if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
	}
	return true;
}

function indexOfAscii(bytes: Uint8Array, ascii: string, from: number, limit: number): number {
	const end = Math.min(bytes.length, limit) - ascii.length;
	if (end < from) return -1;
	const first = ascii.charCodeAt(0);
	for (let i = from; i <= end; i++) {
		if (bytes[i] === first && matchesAsciiAt(bytes, i, ascii)) {
			return i;
		}
	}
	return -1;
}

function readAsciiSlice(bytes: Uint8Array, start: number, end: number): string {
	const safeStart = Math.max(0, start);
	const safeEnd = Math.min(bytes.length, end);
	let out = "";
	for (let i = safeStart; i < safeEnd; i++) {
		const b = bytes[i] ?? 0;
		out += String.fromCharCode(b);
	}
	return out;
}

function detectPdfHeader(bytes: Uint8Array): { readonly index: number; readonly version: string } | null {
	const scanLimit = Math.min(bytes.length, PDF_HEADER_SCAN_LIMIT);
	const idx = indexOfAscii(bytes, "%PDF-", 0, scanLimit);
	if (idx === -1) return null;
	const versionSlice = readAsciiSlice(bytes, idx + 5, Math.min(bytes.length, idx + 10));
	const match = /^(\d\.\d)/.exec(versionSlice);
	return {
		index: idx,
		version: match?.[1] ?? "unknown",
	};
}

/**
 * Finds the matching `>>` for a `<<` dictionary starting at `openPos`, respecting nested dicts,
 * PDF literal strings `(...)`, and `%` comments. Bounded by `PDF_MAX_DICT_SCAN_BYTES`.
 */
function findMatchingDictEnd(bytes: Uint8Array, openPos: number): number {
	if (!matchesAsciiAt(bytes, openPos, "<<")) return -1;
	const limit = Math.min(bytes.length, openPos + PDF_MAX_DICT_SCAN_BYTES);
	let depth = 0;
	let i = openPos;

	while (i < limit) {
		const b = bytes[i] ?? 0;
		if (b === 0x25) {
			// Skip PDF comment until EOL
			while (i < limit && bytes[i] !== 0x0a && bytes[i] !== 0x0d) i++;
			continue;
		}
		if (b === 0x28) {
			// Skip PDF literal string (...) with nested parens and escapes
			let parenDepth = 1;
			i++;
			while (i < limit && parenDepth > 0) {
				const sb = bytes[i] ?? 0;
				if (sb === 0x5c) {
					i += 2;
					continue;
				}
				if (sb === 0x28) parenDepth++;
				else if (sb === 0x29) parenDepth--;
				i++;
			}
			continue;
		}
		if (b === 0x3c && bytes[i + 1] === 0x3c) {
			depth++;
			i += 2;
			continue;
		}
		if (b === 0x3e && bytes[i + 1] === 0x3e) {
			depth--;
			i += 2;
			if (depth === 0) return i;
			continue;
		}
		i++;
	}

	return -1;
}

function containsEncryptToken(bytes: Uint8Array, start: number, end: number): boolean {
	let pos = start;
	while (pos < end) {
		const hit = indexOfAscii(bytes, "/Encrypt", pos, end);
		if (hit === -1) return false;
		if (isTokenBoundaryByte(bytes[hit + 8])) {
			return true;
		}
		pos = hit + 8;
	}
	return false;
}

function parseIndirectObjectHeader(bytes: Uint8Array, objKeywordPos: number): number | null {
	// Walk backwards over whitespace to read `<gen> <objNum>`
	let end = objKeywordPos;
	while (end > 0 && isWhitespaceByte(bytes[end - 1] ?? 0)) end--;
	let genStart = end;
	while (genStart > 0) {
		const b = bytes[genStart - 1] ?? 0;
		if (b < 0x30 || b > 0x39) break;
		genStart--;
	}
	if (genStart === end) return null;

	let numEnd = genStart;
	while (numEnd > 0 && isWhitespaceByte(bytes[numEnd - 1] ?? 0)) numEnd--;
	let numStart = numEnd;
	while (numStart > 0) {
		const b = bytes[numStart - 1] ?? 0;
		if (b < 0x30 || b > 0x39) break;
		numStart--;
	}
	if (numStart === numEnd) return null;
	if (!isTokenBoundaryByte(numStart > 0 ? bytes[numStart - 1] : undefined)) return null;

	const parsed = Number.parseInt(readAsciiSlice(bytes, numStart, numEnd), 10);
	return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseDirectIntegerField(dictText: string, fieldName: string): number | null {
	const pattern = new RegExp(`/${fieldName}(?![A-Za-z0-9_])\\s+(\\d+)(?!\\s+\\d+\\s+R)`);
	const match = pattern.exec(dictText);
	if (!match?.[1]) return null;
	const value = Number.parseInt(match[1], 10);
	return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseFilterList(dictText: string): readonly string[] {
	const arrayMatch = /\/Filter(?![A-Za-z0-9_])\s*\[([^\]]*)\]/.exec(dictText);
	if (arrayMatch?.[1] !== undefined) {
		const names: string[] = [];
		const tokenRe = /\/([A-Za-z0-9_]+)/g;
		let m: RegExpExecArray | null = tokenRe.exec(arrayMatch[1]);
		while (m !== null) {
			if (m[1]) names.push(m[1]);
			m = tokenRe.exec(arrayMatch[1]);
		}
		return names;
	}
	const singleMatch = /\/Filter(?![A-Za-z0-9_])\s*\/([A-Za-z0-9_]+)/.exec(dictText);
	if (singleMatch?.[1]) return [singleMatch[1]];
	return [];
}

function parseColorSpaceName(dictText: string): string | null {
	const arrayMatch = /\/ColorSpace(?![A-Za-z0-9_])\s*\[\s*\/([A-Za-z0-9_]+)/.exec(dictText);
	if (arrayMatch?.[1]) return arrayMatch[1];
	const singleMatch = /\/ColorSpace(?![A-Za-z0-9_])\s*\/([A-Za-z0-9_]+)/.exec(dictText);
	if (singleMatch?.[1]) return singleMatch[1];
	return null;
}

interface FlateDecodeParms {
	readonly predictor: number;
	readonly colors: number | null;
	readonly bitsPerComponent: number | null;
	readonly columns: number | null;
}

function parseDecodeParms(dictText: string): FlateDecodeParms {
	const match = /\/DecodeParms(?![A-Za-z0-9_])\s*(?:\[\s*)?<<([\s\S]*?)>>/.exec(dictText);
	const body = match?.[1] ?? "";
	if (!body) {
		return { predictor: 1, colors: null, bitsPerComponent: null, columns: null };
	}
	return {
		predictor: parseDirectIntegerField(body, "Predictor") ?? 1,
		colors: parseDirectIntegerField(body, "Colors"),
		bitsPerComponent: parseDirectIntegerField(body, "BitsPerComponent"),
		columns: parseDirectIntegerField(body, "Columns"),
	};
}

function parseDecodeArray(dictText: string): readonly number[] | null {
	const match = /\/Decode(?![A-Za-z0-9_])\s*\[([^\]]*)\]/.exec(dictText);
	if (!match?.[1]) return null;
	const tokens = match[1].trim().split(/\s+/);
	const nums: number[] = [];
	for (const tok of tokens) {
		if (!tok) continue;
		const parsed = Number.parseFloat(tok);
		if (!Number.isFinite(parsed)) return null;
		nums.push(parsed);
	}
	return nums.length > 0 ? nums : null;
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

function unfilterPngPredictor(
	data: Uint8Array,
	rowBytes: number,
	rows: number,
	bytesPerPixel: number,
): Uint8Array | null {
	const stride = 1 + rowBytes;
	if (data.length < stride * rows) return null;
	const out = new Uint8Array(rowBytes * rows);
	const bpp = Math.max(1, bytesPerPixel);

	for (let r = 0; r < rows; r++) {
		const srcOff = r * stride;
		const dstOff = r * rowBytes;
		const prevOff = dstOff - rowBytes;
		const filterType = data[srcOff] ?? 0;

		if (filterType === 0) {
			out.set(data.subarray(srcOff + 1, srcOff + 1 + rowBytes), dstOff);
		} else if (filterType === 1) {
			for (let x = 0; x < rowBytes; x++) {
				const raw = data[srcOff + 1 + x] ?? 0;
				const left = x >= bpp ? (out[dstOff + x - bpp] ?? 0) : 0;
				out[dstOff + x] = (raw + left) & 0xff;
			}
		} else if (filterType === 2) {
			for (let x = 0; x < rowBytes; x++) {
				const raw = data[srcOff + 1 + x] ?? 0;
				const up = r > 0 ? (out[prevOff + x] ?? 0) : 0;
				out[dstOff + x] = (raw + up) & 0xff;
			}
		} else if (filterType === 3) {
			for (let x = 0; x < rowBytes; x++) {
				const raw = data[srcOff + 1 + x] ?? 0;
				const left = x >= bpp ? (out[dstOff + x - bpp] ?? 0) : 0;
				const up = r > 0 ? (out[prevOff + x] ?? 0) : 0;
				out[dstOff + x] = (raw + ((left + up) >>> 1)) & 0xff;
			}
		} else if (filterType === 4) {
			for (let x = 0; x < rowBytes; x++) {
				const raw = data[srcOff + 1 + x] ?? 0;
				const left = x >= bpp ? (out[dstOff + x - bpp] ?? 0) : 0;
				const up = r > 0 ? (out[prevOff + x] ?? 0) : 0;
				const upLeft = r > 0 && x >= bpp ? (out[prevOff + x - bpp] ?? 0) : 0;
				out[dstOff + x] = (raw + paethPredictor(left, up, upLeft)) & 0xff;
			}
		} else {
			return null;
		}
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

function applyDecodeInversion(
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

function adler32(bytes: Uint8Array): number {
	let a = 1;
	let b = 0;
	const mod = 65521;
	for (let i = 0; i < bytes.length; i++) {
		a = (a + (bytes[i] ?? 0)) % mod;
		b = (b + a) % mod;
	}
	return ((b << 16) | a) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length, false);
	for (let i = 0; i < 4; i++) {
		out[4 + i] = type.charCodeAt(i);
	}
	out.set(data, 8);
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
	return out;
}

function wrapZlibStoredBlocks(raw: Uint8Array): Uint8Array {
	const maxBlock = 65535;
	const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
	const totalLen = 2 + blockCount * 5 + raw.length + 4;
	const out = new Uint8Array(totalLen);
	const view = new DataView(out.buffer);
	// RFC 1950 zlib header (CM=8 deflate, CINFO=7, FCHECK makes 0x7801 % 31 === 0)
	out[0] = 0x78;
	out[1] = 0x01;
	let srcPos = 0;
	let dstPos = 2;
	for (let i = 0; i < blockCount; i++) {
		const isFinal = i === blockCount - 1;
		const len = Math.min(maxBlock, raw.length - srcPos);
		out[dstPos] = isFinal ? 0x01 : 0x00;
		view.setUint16(dstPos + 1, len, true);
		view.setUint16(dstPos + 3, (~len) & 0xffff, true);
		dstPos += 5;
		out.set(raw.subarray(srcPos, srcPos + len), dstPos);
		srcPos += len;
		dstPos += len;
	}
	view.setUint32(dstPos, adler32(raw), false);
	return out;
}

function encodeRawImageToPng(
	width: number,
	height: number,
	bitDepth: 8 | 16,
	colorType: 0 | 2,
	pixels: Uint8Array,
): Uint8Array {
	const channels = colorType === 2 ? 3 : 1;
	const rowBytes = width * channels * (bitDepth / 8);
	const scanlines = new Uint8Array(height * (1 + rowBytes));
	for (let r = 0; r < height; r++) {
		const dst = r * (1 + rowBytes);
		scanlines[dst] = 0;
		scanlines.set(pixels.subarray(r * rowBytes, (r + 1) * rowBytes), dst + 1);
	}
	const ihdr = new Uint8Array(13);
	const ihdrView = new DataView(ihdr.buffer);
	ihdrView.setUint32(0, width, false);
	ihdrView.setUint32(4, height, false);
	ihdr[8] = bitDepth;
	ihdr[9] = colorType;
	ihdr[10] = 0;
	ihdr[11] = 0;
	ihdr[12] = 0;

	const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
	const ihdrChunk = makePngChunk("IHDR", ihdr);
	const idatChunk = makePngChunk("IDAT", wrapZlibStoredBlocks(scanlines));
	const iendChunk = makePngChunk("IEND", new Uint8Array(0));

	const total = sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length;
	const png = new Uint8Array(total);
	let off = 0;
	for (const part of [sig, ihdrChunk, idatChunk, iendChunk]) {
		png.set(part, off);
		off += part.length;
	}
	return png;
}

function isImageDictionary(dictText: string): boolean {
	return /\/Subtype(?![A-Za-z0-9_])\s*\/Image(?![A-Za-z0-9_])/.test(dictText);
}

function isValidJpegBytes(data: Uint8Array): boolean {
	if (data.length < 4) return false;
	return (
		data[0] === 0xff &&
		data[1] === 0xd8 &&
		data[data.length - 2] === 0xff &&
		data[data.length - 1] === 0xd9
	);
}

function isValidJpeg2000Bytes(data: Uint8Array): boolean {
	if (data.length < 12) return false;
	// JP2 container box signature: 00 00 00 0C 6A 50 20 20
	const isJp2Box =
		data[0] === 0x00 &&
		data[1] === 0x00 &&
		data[2] === 0x00 &&
		data[3] === 0x0c &&
		data[4] === 0x6a &&
		data[5] === 0x50 &&
		data[6] === 0x20 &&
		data[7] === 0x20;
	// Raw J2K codestream SOC + SIZ markers: FF 4F FF 51
	const isCodestream =
		data[0] === 0xff &&
		data[1] === 0x4f &&
		data[2] === 0xff &&
		data[3] === 0x51;
	return isJp2Box || isCodestream;
}

function advancePastStreamEol(bytes: Uint8Array, streamKeywordEnd: number): number {
	if (bytes[streamKeywordEnd] === 0x0d && bytes[streamKeywordEnd + 1] === 0x0a) {
		return streamKeywordEnd + 2;
	}
	if (bytes[streamKeywordEnd] === 0x0a || bytes[streamKeywordEnd] === 0x0d) {
		return streamKeywordEnd + 1;
	}
	return streamKeywordEnd;
}

function trimSingleTrailingEol(bytes: Uint8Array, start: number, end: number): number {
	if (end - start >= 2 && bytes[end - 2] === 0x0d && bytes[end - 1] === 0x0a) {
		return end - 2;
	}
	if (end - start >= 1 && (bytes[end - 1] === 0x0a || bytes[end - 1] === 0x0d)) {
		return end - 1;
	}
	return end;
}

function locateStreamBounds(
	bytes: Uint8Array,
	streamDataStart: number,
	declaredLength: number | null,
): { readonly dataEnd: number; readonly nextScanPos: number } | null {
	if (declaredLength !== null && declaredLength >= 0 && streamDataStart + declaredLength <= bytes.length) {
		const candidateEnd = streamDataStart + declaredLength;
		let checkPos = candidateEnd;
		// Allow optional single EOL before `endstream`
		if (bytes[checkPos] === 0x0d && bytes[checkPos + 1] === 0x0a) checkPos += 2;
		else if (bytes[checkPos] === 0x0a || bytes[checkPos] === 0x0d) checkPos += 1;
		else if (bytes[checkPos] === 0x20) checkPos += 1;

		if (matchesAsciiAt(bytes, checkPos, "endstream")) {
			return {
				dataEnd: candidateEnd,
				nextScanPos: checkPos + 9,
			};
		}
	}

	const endstreamPos = indexOfAscii(bytes, "endstream", streamDataStart, bytes.length);
	if (endstreamPos === -1) return null;
	return {
		dataEnd: trimSingleTrailingEol(bytes, streamDataStart, endstreamPos),
		nextScanPos: endstreamPos + 9,
	};
}

function trimTrailingWhitespaceAfterJpegEoi(slice: Uint8Array): Uint8Array {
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

function classifyFailure(
	skippedImages: readonly SkippedPdfImage[],
	pdfVersion: string,
): PdfImageExtractionResult {
	if (skippedImages.length === 0) {
		return {
			ok: false,
			code: "NO_IMAGES",
			titleRu: "В этом PDF нет встроенных снимков.",
			hintRu: "Проверьте файл или сохраните снимок отдельно в формате PNG, JPEG или DICOM.",
			pdfVersion,
			skippedImages,
		};
	}

	const allColorspace = skippedImages.every((s) => s.reason === "unsupported_colorspace");
	if (allColorspace) {
		return {
			ok: false,
			code: "UNSUPPORTED_COLORSPACE",
			titleRu: "Цветовое пространство снимков в PDF не поддерживается.",
			hintRu: "Сохраните снимок из PDF как обычную картинку PNG или JPEG в оттенках серого или RGB.",
			pdfVersion,
			skippedImages,
		};
	}

	const allCorrupt = skippedImages.every(
		(s) =>
			s.reason === "invalid_jpeg_markers" ||
			s.reason === "invalid_jpx_signature" ||
			s.reason === "corrupt_flate_stream" ||
			s.reason === "truncated_stream" ||
			s.reason === "empty_stream",
	);
	if (allCorrupt) {
		return {
			ok: false,
			code: "CORRUPT_IMAGE_STREAM",
			titleRu: "Встроенный снимок в PDF повреждён или обрезан.",
			hintRu: "Скачайте PDF заново или сохраните снимок из него отдельной картинкой.",
			pdfVersion,
			skippedImages,
		};
	}

	return {
		ok: false,
		code: "UNSUPPORTED_IMAGE_FORMAT",
		titleRu: "Этот снимок в PDF записан так, что программа его не читает.",
		hintRu: "Откройте PDF на компьютере и сохраните нужный снимок картинкой PNG или JPEG.",
		pdfVersion,
		skippedImages,
	};
}

/**
 * Safely extracts embedded JPEG (`/DCTDecode`) and JPEG2000 (`/JPXDecode`) image streams from a PDF buffer.
 * Never holds references to the input PDF buffer in returned `Uint8Array` objects.
 */
export function extractEmbeddedImagesFromPdf(
	input: Uint8Array | ArrayBuffer,
	options: PdfExtractionOptions = {},
): PdfImageExtractionResult {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	const maxBytes = options.maxBytes !== undefined && Number.isFinite(options.maxBytes) && options.maxBytes > 0
		? options.maxBytes
		: PDF_DEFAULT_MAX_BYTES;
	const maxImages = options.maxImages !== undefined && Number.isFinite(options.maxImages) && options.maxImages > 0
		? Math.floor(options.maxImages)
		: PDF_DEFAULT_MAX_IMAGES;
	const maxTotalExtractedBytes =
		options.maxTotalExtractedBytes !== undefined &&
		Number.isFinite(options.maxTotalExtractedBytes) &&
		options.maxTotalExtractedBytes > 0
			? options.maxTotalExtractedBytes
			: PDF_DEFAULT_MAX_TOTAL_EXTRACTED_BYTES;

	if (bytes.byteLength > maxBytes) {
		const maxMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
		return {
			ok: false,
			code: "PDF_TOO_LARGE",
			titleRu: "Файл PDF слишком большой для открытия.",
			hintRu: `Максимальный размер файла — ${maxMb} МБ. Сохраните нужный снимок отдельной картинкой.`,
			skippedImages: [],
		};
	}

	const header = detectPdfHeader(bytes);
	if (header === null) {
		return {
			ok: false,
			code: "NOT_A_PDF",
			titleRu: "Выбранный файл не является документом PDF.",
			hintRu: "Выберите файл PDF, DICOM или обычный снимок PNG/JPEG.",
			skippedImages: [],
		};
	}

	const images: ExtractedPdfImage[] = [];
	const skippedImages: SkippedPdfImage[] = [];
	let totalExtractedBytes = 0;

	// Single linear pass over PDF bytes, strictly skipping binary stream payloads
	// so `/Encrypt` or `obj` bytes inside JPEG payloads never cause false positives.
	let cursor = header.index;
	let currentObjectNumber = 0;
	let lastDictText: string | null = null;

	while (cursor < bytes.length) {
		const b = bytes[cursor] ?? 0;

		if (b === 0x25) {
			// Skip comment line
			while (cursor < bytes.length && bytes[cursor] !== 0x0a && bytes[cursor] !== 0x0d) cursor++;
			continue;
		}

		// Detect `/Encrypt` strictly in non-stream PDF content
		if (b === 0x2f && matchesAsciiAt(bytes, cursor, "/Encrypt") && isTokenBoundaryByte(bytes[cursor + 8])) {
			return {
				ok: false,
				code: "PDF_ENCRYPTED",
				titleRu: "Файл защищён паролем: снимки из него не достать.",
				hintRu: "Снимите пароль или сохраните снимок из PDF отдельной картинкой PNG или JPEG.",
				pdfVersion: header.version,
				skippedImages: [],
			};
		}

		// Track indirect object header `<num> <gen> obj`
		if (b === 0x6f && matchesAsciiAt(bytes, cursor, "obj") && isTokenBoundaryByte(cursor > 0 ? bytes[cursor - 1] : undefined) && isTokenBoundaryByte(bytes[cursor + 3])) {
			const objNum = parseIndirectObjectHeader(bytes, cursor);
			if (objNum !== null) {
				currentObjectNumber = objNum;
				lastDictText = null;
			}
			cursor += 3;
			continue;
		}

		// Parse dictionary `<< ... >>`
		if (b === 0x3c && bytes[cursor + 1] === 0x3c) {
			const dictEnd = findMatchingDictEnd(bytes, cursor);
			if (dictEnd === -1) {
				cursor += 2;
				continue;
			}
			if (containsEncryptToken(bytes, cursor, dictEnd)) {
				return {
					ok: false,
					code: "PDF_ENCRYPTED",
					titleRu: "Файл защищён паролем: снимки из него не достать.",
					hintRu: "Снимите пароль или сохраните снимок из PDF отдельной картинкой PNG или JPEG.",
					pdfVersion: header.version,
					skippedImages: [],
				};
			}
			lastDictText = readAsciiSlice(bytes, cursor, dictEnd);
			cursor = dictEnd;
			continue;
		}

		// Handle `stream ... endstream`
		if (b === 0x73 && matchesAsciiAt(bytes, cursor, "stream") && isTokenBoundaryByte(cursor > 0 ? bytes[cursor - 1] : undefined) && isTokenBoundaryByte(bytes[cursor + 6])) {
			const streamDataStart = advancePastStreamEol(bytes, cursor + 6);
			const dictText = lastDictText;
			const declaredLength = dictText !== null ? parseDirectIntegerField(dictText, "Length") : null;
			const bounds = locateStreamBounds(bytes, streamDataStart, declaredLength);

			if (bounds === null) {
				if (dictText !== null && isImageDictionary(dictText)) {
					const filters = parseFilterList(dictText);
					skippedImages.push({
						objectNumber: currentObjectNumber,
						reason: "truncated_stream",
						filter: filters.length > 0 ? filters.join("+") : null,
						colorSpace: parseColorSpaceName(dictText),
					});
				}
				break;
			}

			if (dictText !== null && isImageDictionary(dictText) && images.length < maxImages) {
				const filters = parseFilterList(dictText);
				const filterLabel = filters.length > 0 ? filters.join("+") : null;
				const colorSpace = parseColorSpaceName(dictText);
				const width = parseDirectIntegerField(dictText, "Width");
				const height = parseDirectIntegerField(dictText, "Height");
				const bitsPerComponent = parseDirectIntegerField(dictText, "BitsPerComponent");

				if (bounds.dataEnd <= streamDataStart) {
					skippedImages.push({
						objectNumber: currentObjectNumber,
						reason: "empty_stream",
						filter: filterLabel,
						colorSpace,
					});
				} else if (colorSpace !== null && UNSUPPORTED_COLORSPACES.has(colorSpace)) {
					skippedImages.push({
						objectNumber: currentObjectNumber,
						reason: "unsupported_colorspace",
						filter: filterLabel,
						colorSpace,
					});
				} else if (filters.length === 1 && (filters[0] === "DCTDecode" || filters[0] === "JPXDecode")) {
					const activeFilter = filters[0];
					const rawSlice = bytes.subarray(streamDataStart, bounds.dataEnd);

					if (totalExtractedBytes + rawSlice.byteLength > maxTotalExtractedBytes) {
						return {
							ok: false,
							code: "EXTRACTION_LIMIT_EXCEEDED",
							titleRu: "Снимки в PDF занимают слишком много памяти.",
							hintRu: "Сохраните нужную страницу отдельно и повторите загрузку.",
							pdfVersion: header.version,
							skippedImages,
						};
					}

					if (activeFilter === "DCTDecode") {
						const copied = trimTrailingWhitespaceAfterJpegEoi(rawSlice);
						if (!isValidJpegBytes(copied)) {
							skippedImages.push({
								objectNumber: currentObjectNumber,
								reason: "invalid_jpeg_markers",
								filter: activeFilter,
								colorSpace,
							});
						} else {
							totalExtractedBytes += copied.byteLength;
							images.push({
								objectNumber: currentObjectNumber,
								format: "jpeg",
								mimeType: "image/jpeg",
								filter: "DCTDecode",
								width,
								height,
								bitsPerComponent,
								colorSpace,
								bytes: copied,
							});
						}
					} else {
						const copied = rawSlice.slice();
						if (!isValidJpeg2000Bytes(copied)) {
							skippedImages.push({
								objectNumber: currentObjectNumber,
								reason: "invalid_jpx_signature",
								filter: activeFilter,
								colorSpace,
							});
						} else {
							totalExtractedBytes += copied.byteLength;
							images.push({
								objectNumber: currentObjectNumber,
								format: "jpeg2000",
								mimeType: "image/jp2",
								filter: "JPXDecode",
								width,
								height,
								bitsPerComponent,
								colorSpace,
								bytes: copied,
							});
						}
					}
				} else {
					skippedImages.push({
						objectNumber: currentObjectNumber,
						reason: "unsupported_filter",
						filter: filterLabel,
						colorSpace,
					});
				}
			}

			lastDictText = null;
			cursor = bounds.nextScanPos;
			continue;
		}

		cursor++;
	}

	if (images.length === 0) {
		return classifyFailure(skippedImages, header.version);
	}

	return {
		ok: true,
		pdfVersion: header.version,
		images,
		skippedImages,
	};
}

function resolveFlateComponents(colorSpace: string | null, dictText: string, decodeParms: FlateDecodeParms): 1 | 3 | null {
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

/**
 * Async variant of {@link extractEmbeddedImagesFromPdf} adding `/FlateDecode` extraction via
 * native `DecompressionStream("deflate")` (`cbctNiftiIo.ts`) with strict zip-bomb byte limits,
 * PNG predictors (`/Predictor 10..15`), `/Decode [1 0]`, 16-bit grayscale, and optional BT.601 RGB→Gray.
 */
export async function extractEmbeddedImagesFromPdfAsync(
	input: Uint8Array | ArrayBuffer,
	options: PdfExtractionOptions = {},
): Promise<PdfImageExtractionResult> {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	const maxBytes = options.maxBytes !== undefined && Number.isFinite(options.maxBytes) && options.maxBytes > 0
		? options.maxBytes
		: PDF_DEFAULT_MAX_BYTES;
	const maxImages = options.maxImages !== undefined && Number.isFinite(options.maxImages) && options.maxImages > 0
		? Math.floor(options.maxImages)
		: PDF_DEFAULT_MAX_IMAGES;
	const maxTotalExtractedBytes =
		options.maxTotalExtractedBytes !== undefined &&
		Number.isFinite(options.maxTotalExtractedBytes) &&
		options.maxTotalExtractedBytes > 0
			? options.maxTotalExtractedBytes
			: PDF_DEFAULT_MAX_TOTAL_EXTRACTED_BYTES;
	const maxDecompressedPerImage =
		options.maxDecompressedBytesPerImage !== undefined &&
		Number.isFinite(options.maxDecompressedBytesPerImage) &&
		options.maxDecompressedBytesPerImage > 0
			? Math.floor(options.maxDecompressedBytesPerImage)
			: maxTotalExtractedBytes;

	if (bytes.byteLength > maxBytes) {
		const maxMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
		return {
			ok: false,
			code: "PDF_TOO_LARGE",
			titleRu: "Файл PDF слишком большой для открытия.",
			hintRu: `Максимальный размер файла — ${maxMb} МБ. Сохраните нужный снимок отдельной картинкой.`,
			skippedImages: [],
		};
	}

	const header = detectPdfHeader(bytes);
	if (header === null) {
		return {
			ok: false,
			code: "NOT_A_PDF",
			titleRu: "Выбранный файл не является документом PDF.",
			hintRu: "Выберите файл PDF, DICOM или обычный снимок PNG/JPEG.",
			skippedImages: [],
		};
	}

	const images: ExtractedPdfImage[] = [];
	const skippedImages: SkippedPdfImage[] = [];
	let totalExtractedBytes = 0;

	let cursor = header.index;
	let currentObjectNumber = 0;
	let lastDictText: string | null = null;

	while (cursor < bytes.length) {
		const b = bytes[cursor] ?? 0;
		if (b === 0x25) {
			while (cursor < bytes.length && bytes[cursor] !== 0x0a && bytes[cursor] !== 0x0d) cursor++;
			continue;
		}
		if (b === 0x2f && matchesAsciiAt(bytes, cursor, "/Encrypt") && isTokenBoundaryByte(bytes[cursor + 8])) {
			return {
				ok: false,
				code: "PDF_ENCRYPTED",
				titleRu: "Файл защищён паролем: снимки из него не достать.",
				hintRu: "Снимите пароль или сохраните снимок из PDF отдельной картинкой PNG или JPEG.",
				pdfVersion: header.version,
				skippedImages: [],
			};
		}
		if (b === 0x6f && matchesAsciiAt(bytes, cursor, "obj") && isTokenBoundaryByte(cursor > 0 ? bytes[cursor - 1] : undefined) && isTokenBoundaryByte(bytes[cursor + 3])) {
			const objNum = parseIndirectObjectHeader(bytes, cursor);
			if (objNum !== null) {
				currentObjectNumber = objNum;
				lastDictText = null;
			}
			cursor += 3;
			continue;
		}
		if (b === 0x3c && bytes[cursor + 1] === 0x3c) {
			const dictEnd = findMatchingDictEnd(bytes, cursor);
			if (dictEnd === -1) {
				cursor += 2;
				continue;
			}
			if (containsEncryptToken(bytes, cursor, dictEnd)) {
				return {
					ok: false,
					code: "PDF_ENCRYPTED",
					titleRu: "Файл защищён паролем: снимки из него не достать.",
					hintRu: "Снимите пароль или сохраните снимок из PDF отдельной картинкой PNG или JPEG.",
					pdfVersion: header.version,
					skippedImages: [],
				};
			}
			lastDictText = readAsciiSlice(bytes, cursor, dictEnd);
			cursor = dictEnd;
			continue;
		}
		if (b === 0x73 && matchesAsciiAt(bytes, cursor, "stream") && isTokenBoundaryByte(cursor > 0 ? bytes[cursor - 1] : undefined) && isTokenBoundaryByte(bytes[cursor + 6])) {
			const streamDataStart = advancePastStreamEol(bytes, cursor + 6);
			const dictText = lastDictText;
			const declaredLength = dictText !== null ? parseDirectIntegerField(dictText, "Length") : null;
			const bounds = locateStreamBounds(bytes, streamDataStart, declaredLength);

			if (bounds === null) {
				if (dictText !== null && isImageDictionary(dictText)) {
					const filters = parseFilterList(dictText);
					skippedImages.push({
						objectNumber: currentObjectNumber,
						reason: "truncated_stream",
						filter: filters.length > 0 ? filters.join("+") : null,
						colorSpace: parseColorSpaceName(dictText),
					});
				}
				break;
			}

			if (dictText !== null && isImageDictionary(dictText) && images.length < maxImages) {
				const filters = parseFilterList(dictText);
				const filterLabel = filters.length > 0 ? filters.join("+") : null;
				const colorSpace = parseColorSpaceName(dictText);
				const width = parseDirectIntegerField(dictText, "Width");
				const height = parseDirectIntegerField(dictText, "Height");
				const bitsPerComponent = parseDirectIntegerField(dictText, "BitsPerComponent");

				if (bounds.dataEnd <= streamDataStart) {
					skippedImages.push({ objectNumber: currentObjectNumber, reason: "empty_stream", filter: filterLabel, colorSpace });
				} else if (colorSpace !== null && UNSUPPORTED_COLORSPACES.has(colorSpace)) {
					skippedImages.push({ objectNumber: currentObjectNumber, reason: "unsupported_colorspace", filter: filterLabel, colorSpace });
				} else if (filters.length === 1 && (filters[0] === "DCTDecode" || filters[0] === "JPXDecode")) {
					const activeFilter = filters[0];
					const rawSlice = bytes.subarray(streamDataStart, bounds.dataEnd);
					if (totalExtractedBytes + rawSlice.byteLength > maxTotalExtractedBytes) {
						return {
							ok: false,
							code: "EXTRACTION_LIMIT_EXCEEDED",
							titleRu: "Снимки в PDF занимают слишком много памяти.",
							hintRu: "Сохраните нужную страницу отдельно и повторите загрузку.",
							pdfVersion: header.version,
							skippedImages,
						};
					}
					if (activeFilter === "DCTDecode") {
						const copied = trimTrailingWhitespaceAfterJpegEoi(rawSlice);
						if (!isValidJpegBytes(copied)) {
							skippedImages.push({ objectNumber: currentObjectNumber, reason: "invalid_jpeg_markers", filter: activeFilter, colorSpace });
						} else {
							totalExtractedBytes += copied.byteLength;
							images.push({ objectNumber: currentObjectNumber, format: "jpeg", mimeType: "image/jpeg", filter: "DCTDecode", width, height, bitsPerComponent, colorSpace, bytes: copied });
						}
					} else {
						const copied = rawSlice.slice();
						if (!isValidJpeg2000Bytes(copied)) {
							skippedImages.push({ objectNumber: currentObjectNumber, reason: "invalid_jpx_signature", filter: activeFilter, colorSpace });
						} else {
							totalExtractedBytes += copied.byteLength;
							images.push({ objectNumber: currentObjectNumber, format: "jpeg2000", mimeType: "image/jp2", filter: "JPXDecode", width, height, bitsPerComponent, colorSpace, bytes: copied });
						}
					}
				} else if (filters.length === 1 && filters[0] === "FlateDecode") {
					const decodeParms = parseDecodeParms(dictText);
					const components = resolveFlateComponents(colorSpace, dictText, decodeParms);
					const effectiveBpc = bitsPerComponent ?? decodeParms.bitsPerComponent ?? 8;
					const cols = decodeParms.columns ?? width;
					if (
						width === null ||
						height === null ||
						width <= 0 ||
						height <= 0 ||
						cols === null ||
						cols <= 0 ||
						components === null ||
						(effectiveBpc !== 8 && effectiveBpc !== 16) ||
						(effectiveBpc === 16 && components !== 1)
					) {
						skippedImages.push({ objectNumber: currentObjectNumber, reason: "unsupported_colorspace", filter: "FlateDecode", colorSpace });
					} else if (decodeParms.predictor !== 1 && (decodeParms.predictor < 10 || decodeParms.predictor > 15)) {
						skippedImages.push({ objectNumber: currentObjectNumber, reason: "unsupported_predictor", filter: "FlateDecode", colorSpace });
					} else {
						const bytesPerSample = effectiveBpc / 8;
						const effectiveRowWidth = decodeParms.predictor >= 10 ? cols : width;
						const rowBytes = effectiveRowWidth * components * bytesPerSample;
						const expectedMinBytes =
							decodeParms.predictor >= 10
								? height * (1 + rowBytes)
								: height * rowBytes;
						const remainingBudget = Math.max(0, maxTotalExtractedBytes - totalExtractedBytes);
						const streamCap = Math.min(remainingBudget, maxDecompressedPerImage);
						if (!Number.isSafeInteger(expectedMinBytes) || expectedMinBytes <= 0 || expectedMinBytes > streamCap) {
							return {
								ok: false,
								code: "EXTRACTION_LIMIT_EXCEEDED",
								titleRu: "Снимки в PDF занимают слишком много памяти.",
								hintRu: "Сохраните нужную страницу отдельно и повторите загрузку.",
								pdfVersion: header.version,
								skippedImages,
							};
						}
						const rawSlice = bytes.subarray(streamDataStart, bounds.dataEnd);
						let inflated: Uint8Array;
						try {
							inflated = await decompressStreamWithLimit(rawSlice, {
								format: "deflate",
								maxOutputBytes: streamCap,
								signal: options.signal,
							});
						} catch (err: unknown) {
							if (err instanceof Nifti1IoError && err.code === "VOXEL_LIMIT_EXCEEDED") {
								return {
									ok: false,
									code: "EXTRACTION_LIMIT_EXCEEDED",
									titleRu: "Распакованный снимок в PDF превышает безопасный лимит памяти.",
									hintRu: "Сохраните нужную страницу отдельно и повторите загрузку.",
									pdfVersion: header.version,
									skippedImages,
								};
							}
							if (err instanceof Error && err.name === "AbortError") {
								throw err;
							}
							skippedImages.push({ objectNumber: currentObjectNumber, reason: "corrupt_flate_stream", filter: "FlateDecode", colorSpace });
							lastDictText = null;
							cursor = bounds.nextScanPos;
							continue;
						}

						const pixelsRaw =
							decodeParms.predictor >= 10
								? unfilterPngPredictor(inflated, rowBytes, height, components * bytesPerSample)
								: inflated.length >= width * height * components * bytesPerSample
									? inflated.slice(0, width * height * components * bytesPerSample)
									: null;
						if (!pixelsRaw || pixelsRaw.length < width * height * components * bytesPerSample) {
							skippedImages.push({ objectNumber: currentObjectNumber, reason: "corrupt_flate_stream", filter: "FlateDecode", colorSpace });
						} else {
							const pixels =
								pixelsRaw.length === width * height * components * bytesPerSample
									? pixelsRaw
									: pixelsRaw.slice(0, width * height * components * bytesPerSample);
							const decodeArr = parseDecodeArray(dictText);
							applyDecodeInversion(pixels, decodeArr, components, effectiveBpc);

							let outPixels = pixels;
							let outColorType: 0 | 2 = components === 3 ? 2 : 0;
							if (components === 3 && effectiveBpc === 8 && options.convertRgbToGray === true) {
								outPixels = convertRgbBytesToGrayscale(pixels, width, height);
								outColorType = 0;
							}
							const pngBytes = encodeRawImageToPng(
								width,
								height,
								effectiveBpc,
								outColorType,
								outPixels,
							);
							if (totalExtractedBytes + pngBytes.byteLength > maxTotalExtractedBytes) {
								return {
									ok: false,
									code: "EXTRACTION_LIMIT_EXCEEDED",
									titleRu: "Снимки в PDF занимают слишком много памяти.",
									hintRu: "Сохраните нужную страницу отдельно и повторите загрузку.",
									pdfVersion: header.version,
									skippedImages,
								};
							}
							totalExtractedBytes += pngBytes.byteLength;
							images.push({
								objectNumber: currentObjectNumber,
								format: "png",
								mimeType: "image/png",
								filter: "FlateDecode",
								width,
								height,
								bitsPerComponent: effectiveBpc,
								colorSpace: outColorType === 0 && components === 3 ? "DeviceGray" : colorSpace,
								bytes: pngBytes,
							});
						}
					}
				} else {
					skippedImages.push({ objectNumber: currentObjectNumber, reason: "unsupported_filter", filter: filterLabel, colorSpace });
				}
			}

			lastDictText = null;
			cursor = bounds.nextScanPos;
			continue;
		}
		cursor++;
	}

	if (images.length === 0) {
		return classifyFailure(skippedImages, header.version);
	}

	return {
		ok: true,
		pdfVersion: header.version,
		images,
		skippedImages,
	};
}
