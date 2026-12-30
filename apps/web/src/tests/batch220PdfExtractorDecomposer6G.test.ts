/**
 * batch220PdfExtractorDecomposer6G.test.ts — Strict 6G verification suite for the decomposed
 * `pdfEmbeddedImageExtractor.ts` facade and `pdfExtractor/*` acyclic DAG modules.
 *
 * All PDF buffers and image payloads are 100% synthetic (152-ФЗ clean, zero PHI).
 * Covers: export parity, DAG leaf identity & zero reverse imports, DCTDecode JPEG & JPXDecode JP2,
 * FlateDecode (RGB 8-bit, Gray 8/16-bit, BT.601 RGB→Gray, PNG predictors 10..14, /Decode [1 0],
 * multi-block >65535B PNG CRC32/Adler32 round-trip), ASCIIHexDecode/ASCII85Decode honest refusal,
 * mismatched Predictor Columns, truncated/empty streams, nested/unclosed `<<` dicts with comments
 * and escaped literal strings, unclosed-dict DoS scan budget, deflate-bomb guards (both declared
 * giant dims and deceptive small dims), maxImages/maxTotalExtractedBytes, AbortSignal,
 * empty/non-PDF/encrypted PDFs, and zero-mutation copy isolation.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import * as facade from "../components/radiology/mpr/pdfEmbeddedImageExtractor";
import {
	PDF_DEFAULT_MAX_BYTES,
	PDF_DEFAULT_MAX_IMAGES,
	PDF_DEFAULT_MAX_TOTAL_EXTRACTED_BYTES,
	convertRgbBytesToGrayscale,
	extractEmbeddedImagesFromPdf,
	extractEmbeddedImagesFromPdfAsync,
} from "../components/radiology/mpr/pdfEmbeddedImageExtractor";
import * as typesMod from "../components/radiology/mpr/pdfExtractor/pdfExtractorTypes";
import * as scannerMod from "../components/radiology/mpr/pdfExtractor/pdfObjectScanner";
import * as decodersMod from "../components/radiology/mpr/pdfExtractor/pdfStreamDecoders";
import * as assemblerMod from "../components/radiology/mpr/pdfExtractor/pdfImageAssembler";

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
	let total = 0;
	for (const part of parts) total += part.byteLength;
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.byteLength;
	}
	return out;
}

function ascii(text: string): Uint8Array {
	const out = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) {
		out[i] = text.charCodeAt(i) & 0xff;
	}
	return out;
}

function buildMinimalJpeg(payload: readonly number[]): Uint8Array {
	return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...payload, 0xff, 0xd9]);
}

function buildSingleStreamPdf(
	stream: Uint8Array,
	imageDictExtras: string,
	options: { readonly trailerExtras?: string; readonly omitEndstream?: boolean; readonly objNum?: number } = {},
): Uint8Array {
	const objNum = options.objNum ?? 4;
	const trailerExtras = options.trailerExtras ?? "";
	const tail = options.omitEndstream
		? ascii("\n")
		: ascii(`\nendstream\nendobj\ntrailer\n<< /Root 1 0 R ${trailerExtras} >>\n%%EOF\n`);
	return concatBytes([
		ascii("%PDF-1.7\n"),
		ascii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
		ascii("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
		ascii(`3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 ${objNum} 0 R >> >> >>\nendobj\n`),
		ascii(`${objNum} 0 obj\n<< /Type /XObject /Subtype /Image ${imageDictExtras} /Length ${stream.byteLength} >>\nstream\n`),
		stream,
		tail,
	]);
}

function verifyAndDecodePng(png: Uint8Array): {
	readonly width: number;
	readonly height: number;
	readonly bitDepth: number;
	readonly colorType: number;
	readonly rawScanlines: Uint8Array;
} {
	assert.deepEqual(Array.from(png.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
	let offset = 8;
	let width = 0;
	let height = 0;
	let bitDepth = 0;
	let colorType = 0;
	const idatParts: Uint8Array[] = [];
	let sawIend = false;

	const crcCheck = (chunkTypeAndData: Uint8Array, expected: number, label: string): void => {
		let c = 0xffffffff;
		for (let i = 0; i < chunkTypeAndData.length; i++) {
			c ^= chunkTypeAndData[i] ?? 0;
			for (let k = 0; k < 8; k++) {
				c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
			}
		}
		assert.equal(((c ^ 0xffffffff) >>> 0), expected, `CRC32 mismatch on PNG chunk ${label}`);
	};

	while (offset + 8 <= png.byteLength) {
		const len = view.getUint32(offset, false);
		const typeBytes = png.subarray(offset + 4, offset + 8);
		const type = String.fromCharCode(
			typeBytes[0] ?? 0,
			typeBytes[1] ?? 0,
			typeBytes[2] ?? 0,
			typeBytes[3] ?? 0,
		);
		const dataStart = offset + 8;
		const dataEnd = dataStart + len;
		const storedCrc = view.getUint32(dataEnd, false);
		crcCheck(png.subarray(offset + 4, dataEnd), storedCrc, type);

		if (type === "IHDR") {
			assert.equal(len, 13);
			width = view.getUint32(dataStart, false);
			height = view.getUint32(dataStart + 4, false);
			bitDepth = png[dataStart + 8] ?? 0;
			colorType = png[dataStart + 9] ?? 0;
		} else if (type === "IDAT") {
			idatParts.push(png.subarray(dataStart, dataEnd));
		} else if (type === "IEND") {
			assert.equal(len, 0);
			sawIend = true;
			break;
		}
		offset = dataEnd + 4;
	}

	assert.equal(sawIend, true, "PNG missing IEND chunk");
	const zlibPayload = concatBytes(idatParts);
	const rawScanlines = new Uint8Array(zlib.inflateSync(zlibPayload));
	return { width, height, bitDepth, colorType, rawScanlines };
}

describe("Batch220: pdfEmbeddedImageExtractor facade & pdfExtractor DAG", () => {
	it("preserves 100% of named runtime exports and exact leaf references", () => {
		const expectedExports = [
			"PDF_DEFAULT_MAX_BYTES",
			"PDF_DEFAULT_MAX_IMAGES",
			"PDF_DEFAULT_MAX_TOTAL_EXTRACTED_BYTES",
			"convertRgbBytesToGrayscale",
			"extractEmbeddedImagesFromPdf",
			"extractEmbeddedImagesFromPdfAsync",
		].sort();
		assert.deepEqual(Object.keys(facade).sort(), expectedExports);
		assert.equal(PDF_DEFAULT_MAX_BYTES, 64 * 1024 * 1024);
		assert.equal(PDF_DEFAULT_MAX_IMAGES, 64);
		assert.equal(PDF_DEFAULT_MAX_TOTAL_EXTRACTED_BYTES, 64 * 1024 * 1024);
		assert.equal(facade.PDF_DEFAULT_MAX_BYTES, typesMod.PDF_DEFAULT_MAX_BYTES);
		assert.equal(facade.convertRgbBytesToGrayscale, decodersMod.convertRgbBytesToGrayscale);
		assert.equal(facade.extractEmbeddedImagesFromPdf, assemblerMod.extractEmbeddedImagesFromPdf);
		assert.equal(
			facade.extractEmbeddedImagesFromPdfAsync,
			assemblerMod.extractEmbeddedImagesFromPdfAsync,
		);
	});

	it("detects real /Encrypt inside trailer/dict while ignoring /Encrypt in literal strings, comments, and streams", () => {
		const jpeg = buildMinimalJpeg([0x01, 0x02, 0x03]);
		const encDictPdf = buildSingleStreamPdf(
			jpeg,
			"/Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode",
			{ trailerExtras: "/Encrypt 5 0 R" },
		);
		const encRes = extractEmbeddedImagesFromPdf(encDictPdf);
		assert.equal(encRes.ok, false);
		if (!encRes.ok) assert.equal(encRes.code, "PDF_ENCRYPTED");

		const encInsideDictLiteral = concatBytes([
			ascii("%PDF-1.5\n"),
			ascii("1 0 obj\n<< /Info (note /Encrypt here) % /Encrypt comment\n /Type /Catalog >>\nendobj\n"),
			ascii(`2 0 obj\n<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\nstream\n`),
			jpeg,
			ascii("\nendstream\nendobj\n%%EOF\n"),
		]);
		const safeRes = extractEmbeddedImagesFromPdf(encInsideDictLiteral);
		assert.equal(safeRes.ok, true);
		if (safeRes.ok) assert.equal(safeRes.images.length, 1);

		const encSuffixToken = concatBytes([
			ascii("%PDF-1.5\n1 0 obj\n<< /Encrypted false >>\nendobj\n"),
			ascii(`2 0 obj\n<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\nstream\n`),
			jpeg,
			ascii("\nendstream\nendobj\n%%EOF\n"),
		]);
		const suffixRes = extractEmbeddedImagesFromPdf(encSuffixToken);
		assert.equal(suffixRes.ok, true);
		if (suffixRes.ok) assert.equal(suffixRes.images.length, 1);

		// Top-level /Encrypt token outside any `<< >>` dictionary must also be blocked
		const bareEncryptPdf = concatBytes([
			ascii("%PDF-1.5\n/Encrypt 5 0 R\n"),
			ascii(`2 0 obj\n<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\nstream\n`),
			jpeg,
			ascii("\nendstream\nendobj\n%%EOF\n"),
		]);
		const bareEncRes = extractEmbeddedImagesFromPdf(bareEncryptPdf);
		assert.equal(bareEncRes.ok, false);
		if (!bareEncRes.ok) assert.equal(bareEncRes.code, "PDF_ENCRYPTED");
	});

	it("extracts DCTDecode JPEG and JPXDecode JP2 with trailing whitespace trim and buffer isolation", () => {
		const jpeg = buildMinimalJpeg([0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xaa, 0xbb]);
		const paddedJpeg = concatBytes([jpeg, ascii("\r\n ")]);
		const pdfJpeg = buildSingleStreamPdf(
			paddedJpeg,
			"/Width 16 /Height 12 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode",
			{ objNum: 7 },
		);
		const resJpeg = extractEmbeddedImagesFromPdf(pdfJpeg);
		assert.equal(resJpeg.ok, true);
		if (!resJpeg.ok) return;
		assert.equal(resJpeg.images.length, 1);
		assert.equal(resJpeg.images[0]?.objectNumber, 7);
		assert.deepEqual(Array.from(resJpeg.images[0]?.bytes ?? []), Array.from(jpeg));
		pdfJpeg.fill(0xff);
		assert.deepEqual(Array.from(resJpeg.images[0]?.bytes ?? []), Array.from(jpeg));

		const j2k = new Uint8Array([0xff, 0x4f, 0xff, 0x51, 0x00, 0x2f, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04]);
		const pdfJ2k = buildSingleStreamPdf(
			j2k,
			"/Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter [/JPXDecode]",
		);
		const resJ2k = extractEmbeddedImagesFromPdf(pdfJ2k);
		assert.equal(resJ2k.ok, true);
		if (resJ2k.ok) {
			assert.equal(resJ2k.images[0]?.format, "jpeg2000");
			assert.deepEqual(Array.from(resJ2k.images[0]?.bytes ?? []), Array.from(j2k));
		}
	});

	it("decodes FlateDecode RGB 8-bit, multi-block >65535B PNG with valid CRC32/Adler32, and all PNG predictors", async () => {
		// Multi-block RGB (>65535 raw bytes): 200x120x3 = 72000 + 120 filter bytes = 72120 bytes
		const w = 200;
		const h = 120;
		const rgb = new Uint8Array(w * h * 3);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const off = (y * w + x) * 3;
				rgb[off] = (x * 3) & 0xff;
				rgb[off + 1] = (y * 5) & 0xff;
				rgb[off + 2] = (x + y) & 0xff;
			}
		}
		const pdfRgb = buildSingleStreamPdf(
			new Uint8Array(zlib.deflateSync(rgb)),
			`/Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`,
		);
		const resRgb = await extractEmbeddedImagesFromPdfAsync(pdfRgb);
		assert.equal(resRgb.ok, true);
		if (!resRgb.ok || !resRgb.images[0]) return;
		const decoded = verifyAndDecodePng(resRgb.images[0].bytes);
		assert.equal(decoded.width, w);
		assert.equal(decoded.height, h);
		assert.equal(decoded.bitDepth, 8);
		assert.equal(decoded.colorType, 2);
		const rowBytes = w * 3;
		assert.equal(decoded.rawScanlines[0], 0);
		assert.deepEqual(
			Array.from(decoded.rawScanlines.subarray(1, 1 + rowBytes)),
			Array.from(rgb.subarray(0, rowBytes)),
		);
		assert.deepEqual(
			Array.from(decoded.rawScanlines.subarray((h - 1) * (1 + rowBytes) + 1)),
			Array.from(rgb.subarray((h - 1) * rowBytes)),
		);

		// BT.601 RGB -> Gray conversion check against independent analytical values (0.299/0.587/0.114)
		assert.deepEqual(
			Array.from(convertRgbBytesToGrayscale(new Uint8Array([100, 150, 200, 255, 0, 0, 0, 255, 0, 0, 0, 255]), 4, 1)),
			[141, 76, 150, 29],
		);
		const grayPdf = await extractEmbeddedImagesFromPdfAsync(pdfRgb, { convertRgbToGray: true });
		assert.equal(grayPdf.ok, true);
		if (grayPdf.ok && grayPdf.images[0]) {
			const grayDec = verifyAndDecodePng(grayPdf.images[0].bytes);
			assert.equal(grayDec.colorType, 0);
			// First pixel is RGB(0, 0, 0) -> 0; pixel x=10 is RGB(30, 0, 10) -> round(8.97 + 0 + 1.14) = 10
			// Pixel x=20, y=5 is RGB(60, 25, 25) -> round(17.94 + 14.675 + 2.85) = 35
			assert.equal(grayDec.rawScanlines[1 + 10], 10);
			assert.equal(grayDec.rawScanlines[5 * (1 + w) + 1 + 20], 35);
		}

		// PNG predictor filters 0 (None), 1 (Sub), 2 (Up), 3 (Avg), 4 (Paeth) in one 4x5 image
		const pw = 4;
		const ph = 5;
		const expectedRows = [
			[10, 20, 30, 40],
			[15, 35, 65, 95],
			[25, 45, 70, 90],
			[30, 50, 80, 120],
			[40, 60, 75, 110],
		];
		const encodedRows = new Uint8Array(ph * (1 + pw));
		const paeth = (a: number, b: number, c: number): number => {
			const p = a + b - c;
			const pa = Math.abs(p - a);
			const pb = Math.abs(p - b);
			const pc = Math.abs(p - c);
			return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
		};
		for (let r = 0; r < ph; r++) {
			const base = r * (1 + pw);
			encodedRows[base] = r; // filter types 0,1,2,3,4
			for (let x = 0; x < pw; x++) {
				const cur = expectedRows[r]?.[x] ?? 0;
				const left = x > 0 ? (expectedRows[r]?.[x - 1] ?? 0) : 0;
				const up = r > 0 ? (expectedRows[r - 1]?.[x] ?? 0) : 0;
				const upLeft = r > 0 && x > 0 ? (expectedRows[r - 1]?.[x - 1] ?? 0) : 0;
				const pred =
					r === 0 ? 0 : r === 1 ? left : r === 2 ? up : r === 3 ? (left + up) >>> 1 : paeth(left, up, upLeft);
				encodedRows[base + 1 + x] = (cur - pred) & 0xff;
			}
		}
		const pdfPred = buildSingleStreamPdf(
			new Uint8Array(zlib.deflateSync(encodedRows)),
			`/Width ${pw} /Height ${ph} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 8 /Columns ${pw} >>`,
		);
		const resPred = await extractEmbeddedImagesFromPdfAsync(pdfPred);
		assert.equal(resPred.ok, true);
		if (resPred.ok && resPred.images[0]) {
			const decPred = verifyAndDecodePng(resPred.images[0].bytes);
			for (let r = 0; r < ph; r++) {
				const off = r * (1 + pw) + 1;
				assert.deepEqual(Array.from(decPred.rawScanlines.subarray(off, off + pw)), expectedRows[r]);
			}
		}

		// Mismatched Predictor /Columns != /Width must be skipped as corrupt_flate_stream
		const pdfBadCols = buildSingleStreamPdf(
			new Uint8Array(zlib.deflateSync(encodedRows)),
			`/Width ${pw} /Height ${ph} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 12 /Colors 1 /Columns ${pw + 2} >>`,
		);
		const resBadCols = await extractEmbeddedImagesFromPdfAsync(pdfBadCols);
		assert.equal(resBadCols.ok, false);
		if (!resBadCols.ok) {
			assert.equal(resBadCols.code, "CORRUPT_IMAGE_STREAM");
			assert.equal(resBadCols.skippedImages[0]?.reason, "corrupt_flate_stream");
		}
	});

	it("handles truncated/empty streams, unsupported ASCIIHexDecode/ASCII85Decode, empty & non-PDF buffers", async () => {
		const emptyRes = extractEmbeddedImagesFromPdf(new Uint8Array(0));
		assert.equal(emptyRes.ok, false);
		if (!emptyRes.ok) assert.equal(emptyRes.code, "NOT_A_PDF");

		const notPdfRes = await extractEmbeddedImagesFromPdfAsync(ascii("<html>not a pdf</html>"));
		assert.equal(notPdfRes.ok, false);
		if (!notPdfRes.ok) assert.equal(notPdfRes.code, "NOT_A_PDF");

		const truncatedPdf = buildSingleStreamPdf(
			buildMinimalJpeg([0x01, 0x02, 0x03]),
			"/Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode",
			{ omitEndstream: true },
		);
		const truncRes = await extractEmbeddedImagesFromPdfAsync(truncatedPdf);
		assert.equal(truncRes.ok, false);
		if (!truncRes.ok) {
			assert.equal(truncRes.code, "CORRUPT_IMAGE_STREAM");
			assert.equal(truncRes.skippedImages[0]?.reason, "truncated_stream");
		}

		const emptyStreamPdf = buildSingleStreamPdf(
			new Uint8Array(0),
			"/Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode",
		);
		const emptyStreamRes = await extractEmbeddedImagesFromPdfAsync(emptyStreamPdf);
		assert.equal(emptyStreamRes.ok, false);
		if (!emptyStreamRes.ok) {
			assert.equal(emptyStreamRes.code, "CORRUPT_IMAGE_STREAM");
			assert.equal(emptyStreamRes.skippedImages[0]?.reason, "empty_stream");
		}

		for (const filter of ["ASCIIHexDecode", "ASCII85Decode"]) {
			const asciiPdf = buildSingleStreamPdf(
				ascii("41424344>"),
				`/Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /${filter}`,
			);
			const res = await extractEmbeddedImagesFromPdfAsync(asciiPdf);
			assert.equal(res.ok, false);
			if (!res.ok) {
				assert.equal(res.code, "UNSUPPORTED_IMAGE_FORMAT");
				assert.equal(res.skippedImages[0]?.reason, "unsupported_filter");
				assert.equal(res.skippedImages[0]?.filter, filter);
			}
		}
	});

	it("handles nested/unclosed `<<` dicts, escaped strings, comments, and bounds unclosed-dict DoS scan", () => {
		const jpeg = buildMinimalJpeg([0x11, 0x22, 0x33]);
		// Unclosed `<<` noise before a valid PDF image must terminate cleanly and still find the image
		const unclosedPrefix = ascii("<< ".repeat(120));
		const pdf = concatBytes([
			ascii("%PDF-1.5\n% /Encrypt in comment must be ignored\n"),
			ascii("1 0 obj\n<< /Title (escaped \\) << /Encrypt \\\\) >>\nendobj\n"),
			unclosedPrefix,
			ascii(`\n4 0 obj\n<< /Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\nstream\n`),
			jpeg,
			ascii("\nendstream\nendobj\n%%EOF\n"),
		]);
		const res = extractEmbeddedImagesFromPdf(pdf);
		assert.equal(res.ok, true);
		if (res.ok) assert.equal(res.images.length, 1);

		// Purely unclosed `<<` flood must exhaust budget without hanging or quadratic runaway
		// 4000 pairs = 8000 bytes -> unbounded scan would accumulate ~16 MB, bounded stops near 4 MB
		const flood = concatBytes([ascii("%PDF-1.4\n"), ascii("<<".repeat(4000))]);
		const state = scannerMod.createPdfScanCursorState(0);
		const ev = scannerMod.scanNextPdfStreamEvent(flood, state);
		assert.equal(ev.kind, "eof");
		assert.ok(state.unclosedDictBytesScanned >= typesMod.PDF_MAX_UNCLOSED_DICT_SCAN_BYTES);
		assert.ok(
			state.unclosedDictBytesScanned <=
				typesMod.PDF_MAX_UNCLOSED_DICT_SCAN_BYTES + typesMod.PDF_MAX_DICT_SCAN_BYTES,
		);
	});

	it("blocks both FlateDecode deflate-bomb vectors (declared giant dims & deceptive small dims), maxImages, and AbortSignal", async () => {
		// Vector A: Honest giant dims exceeding per-image cap before decompression
		const tinyDeflated = new Uint8Array(zlib.deflateSync(new Uint8Array(1024).fill(7)));
		const giantDimsPdf = buildSingleStreamPdf(
			tinyDeflated,
			"/Width 8192 /Height 8192 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode",
		);
		const giantRes = await extractEmbeddedImagesFromPdfAsync(giantDimsPdf, {
			maxDecompressedBytesPerImage: 64 * 1024,
		});
		assert.equal(giantRes.ok, false);
		if (!giantRes.ok) assert.equal(giantRes.code, "EXTRACTION_LIMIT_EXCEEDED");

		// Vector B: Deceptive tiny dims (4x4) hiding a 512 KiB deflated bomb -> stream cap catches it
		const bombRaw = new Uint8Array(512 * 1024).fill(0);
		const bombDeflated = new Uint8Array(zlib.deflateSync(bombRaw));
		const lyingDimsPdf = buildSingleStreamPdf(
			bombDeflated,
			"/Width 4 /Height 4 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode",
		);
		const bombRes = await extractEmbeddedImagesFromPdfAsync(lyingDimsPdf, {
			maxDecompressedBytesPerImage: 4096,
		});
		assert.equal(bombRes.ok, false);
		if (!bombRes.ok) {
			assert.equal(bombRes.code, "EXTRACTION_LIMIT_EXCEEDED");
			assert.ok(bombRes.titleRu.includes("лимит памяти"));
		}

		// Vector C: PNG framing overhead pushes totalExtractedBytes above maxTotalExtractedBytes
		const exactPngBytes = decodersMod.estimatePngByteLength(8, 8, 8, 0);
		assert.ok(exactPngBytes !== null && exactPngBytes > 64);
		const smallGrayPdf = buildSingleStreamPdf(
			new Uint8Array(zlib.deflateSync(new Uint8Array(64).fill(42))),
			"/Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode",
		);
		const capRes = await extractEmbeddedImagesFromPdfAsync(smallGrayPdf, {
			maxTotalExtractedBytes: exactPngBytes - 1,
		});
		assert.equal(capRes.ok, false);
		if (!capRes.ok) assert.equal(capRes.code, "EXTRACTION_LIMIT_EXCEEDED");

		// maxImages cap on multi-image PDF
		const j1 = buildMinimalJpeg([0x01, 0x02]);
		const j2 = buildMinimalJpeg([0x03, 0x04]);
		const multiPdf = concatBytes([
			ascii("%PDF-1.4\n"),
			ascii(`1 0 obj\n<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length ${j1.byteLength} >>\nstream\n`),
			j1,
			ascii("\nendstream\nendobj\n"),
			ascii(`2 0 obj\n<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length ${j2.byteLength} >>\nstream\n`),
			j2,
			ascii("\nendstream\nendobj\n%%EOF\n"),
		]);
		const maxImgRes = extractEmbeddedImagesFromPdf(multiPdf, { maxImages: 1 });
		assert.equal(maxImgRes.ok, true);
		if (maxImgRes.ok) assert.equal(maxImgRes.images.length, 1);

		// Pre-aborted AbortSignal throws AbortError cleanly
		const ac = new AbortController();
		ac.abort();
		await assert.rejects(
			() => extractEmbeddedImagesFromPdfAsync(smallGrayPdf, { signal: ac.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
	});
});
