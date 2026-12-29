import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calibrateTrgByRulerPoints,
	detectTrgRulerTicks,
	trgDistanceMm,
	trgMmToPixel,
	trgPixelToMm,
	validateTrgImageSuitability,
} from "../../cephModal/trgImageCalibration";
import {
	convertRgbBytesToGrayscale,
	extractEmbeddedImagesFromPdf,
	extractEmbeddedImagesFromPdfAsync,
	PDF_DEFAULT_MAX_BYTES,
} from "../pdfEmbeddedImageExtractor";
import {
	describeImagingIoErrorRu,
	describeInsufficientSlicesRu,
} from "../cbctHumanErrorMessages";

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
	// SOI (FF D8) + APP0 marker + payload + EOI (FF D9)
	return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...payload, 0xff, 0xd9]);
}

function buildSyntheticPdf(
	imageStream: Uint8Array,
	imageDictExtras: string,
	trailerExtras = "",
): Uint8Array {
	return concatBytes([
		ascii("%PDF-1.4\n"),
		ascii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
		ascii("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
		ascii("3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 4 0 R >> >> >>\nendobj\n"),
		ascii(`4 0 obj\n<< /Type /XObject /Subtype /Image ${imageDictExtras} /Length ${imageStream.byteLength} >>\nstream\n`),
		imageStream,
		ascii("\nendstream\nendobj\n"),
		ascii(`trailer\n<< /Root 1 0 R ${trailerExtras} >>\n%%EOF\n`),
	]);
}

describe("trgImageCalibration (Oraxis trgimage.pyd atom)", () => {
	it("1. calibrates 10 mm ruler accurately and transforms coordinates round-trip", () => {
		const res = calibrateTrgByRulerPoints({
			imageWidthPx: 1200,
			imageHeightPx: 1400,
			p1: { x: 100, y: 200 },
			p2: { x: 200, y: 200 },
			knownLengthMm: 10,
		});
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.equal(res.pixelDistance, 100);
		assert.equal(res.mmPerPixel, 0.1);
		assert.equal(res.pixelsPerMm, 10);
		assert.equal(res.imageWidthMm, 120);
		assert.equal(res.imageHeightMm, 140);
		assert.equal(res.reference.type, "custom_mm");
		assert.ok(res.summaryRu.includes("0,100 мм/пикс"));

		const origin = { x: 50, y: 80 };
		const pMm = trgPixelToMm({ x: 150, y: 280 }, res.mmPerPixel, origin);
		assert.equal(pMm.x, 10);
		assert.equal(pMm.y, 20);
		const pPx = trgMmToPixel(pMm, res.mmPerPixel, origin);
		assert.equal(pPx.x, 150);
		assert.equal(pPx.y, 280);
		assert.equal(trgDistanceMm({ x: 0, y: 0 }, { x: 30, y: 40 }, res.mmPerPixel), 5);
	});

	it("2. rejects too-close ruler points with exact Russian guidance", () => {
		const res = calibrateTrgByRulerPoints({
			imageWidthPx: 1000,
			imageHeightPx: 1000,
			p1: { x: 300, y: 300 },
			p2: { x: 308, y: 306 }, // 10 px < 20 px min
			knownLengthMm: 10,
		});
		assert.equal(res.ok, false);
		if (res.ok) return;
		assert.equal(res.code, "RULER_POINTS_TOO_CLOSE");
		assert.ok(res.titleRu.includes("Точки линейки слишком близко"));
	});

	it("3. rejects ruler lengths outside 0.5..400 mm (0.2 mm and 500 mm)", () => {
		const tooShort = calibrateTrgByRulerPoints({
			imageWidthPx: 1000,
			imageHeightPx: 1000,
			p1: { x: 100, y: 100 },
			p2: { x: 200, y: 100 },
			knownLengthMm: 0.2,
		});
		assert.equal(tooShort.ok, false);
		if (!tooShort.ok) assert.equal(tooShort.code, "INVALID_RULER_LENGTH");

		const tooLong = calibrateTrgByRulerPoints({
			imageWidthPx: 1000,
			imageHeightPx: 1000,
			p1: { x: 100, y: 100 },
			p2: { x: 500, y: 100 },
			knownLengthMm: 500,
		});
		assert.equal(tooLong.ok, false);
		if (!tooLong.ok) assert.equal(tooLong.code, "INVALID_RULER_LENGTH");

		// Boundary values 0.5 mm and 400 mm are accepted when scale is plausible
		const minBoundary = calibrateTrgByRulerPoints({
			imageWidthPx: 1000,
			imageHeightPx: 1000,
			p1: { x: 100, y: 100 },
			p2: { x: 200, y: 100 },
			knownLengthMm: 0.5,
		});
		assert.equal(minBoundary.ok, true);

		const maxBoundary = calibrateTrgByRulerPoints({
			imageWidthPx: 1000,
			imageHeightPx: 1000,
			p1: { x: 100, y: 100 },
			p2: { x: 500, y: 100 },
			knownLengthMm: 400,
		});
		assert.equal(maxBoundary.ok, true);
	});

	it("4. rejects small image (200x200), upside-down image, NaN coords, and flat/corrupt pixels", () => {
		const tiny = calibrateTrgByRulerPoints({
			imageWidthPx: 200,
			imageHeightPx: 200,
			p1: { x: 10, y: 10 },
			p2: { x: 100, y: 10 },
			knownLengthMm: 10,
		});
		assert.equal(tiny.ok, false);
		if (!tiny.ok) {
			assert.equal(tiny.code, "IMAGE_TOO_SMALL");
			assert.ok(tiny.titleRu.includes("слишком маленький"));
		}

		const nanCoords = calibrateTrgByRulerPoints({
			imageWidthPx: 1000,
			imageHeightPx: 1000,
			p1: { x: Number.NaN, y: 100 },
			p2: { x: 200, y: 100 },
			knownLengthMm: 10,
		});
		assert.equal(nanCoords.ok, false);
		if (!nanCoords.ok) assert.equal(nanCoords.code, "INVALID_COORDINATES");

		const nanLen = calibrateTrgByRulerPoints({
			imageWidthPx: 1000,
			imageHeightPx: 1000,
			p1: { x: 100, y: 100 },
			p2: { x: 200, y: 100 },
			knownLengthMm: Number.NaN,
		});
		assert.equal(nanLen.ok, false);
		if (!nanLen.ok) assert.equal(nanLen.code, "INVALID_RULER_LENGTH");

		const flipped = validateTrgImageSuitability({
			width: 800,
			height: 900,
			orientation: "upside_down",
		});
		assert.equal(flipped.ok, false);
		if (!flipped.ok) assert.equal(flipped.code, "IMAGE_FLIPPED");

		const flatPixels = new Uint8Array(320 * 320).fill(128);
		const flat = validateTrgImageSuitability({
			width: 320,
			height: 320,
			channels: 1,
			pixels: flatPixels,
		});
		assert.equal(flat.ok, false);
		if (!flat.ok) assert.equal(flat.code, "EMPTY_OR_CORRUPT_PIXELS");

		const mono1Pixels = new Uint8Array(320 * 320);
		mono1Pixels[0] = 10;
		mono1Pixels[320 * 320 - 1] = 240;
		const validMono1 = validateTrgImageSuitability({
			width: 320,
			height: 320,
			channels: 1,
			pixels: mono1Pixels,
			photometricInterpretation: "MONOCHROME1",
		});
		assert.equal(validMono1.ok, true);
		if (validMono1.ok) assert.equal(validMono1.needsInvert, true);
	});
});

describe("pdfEmbeddedImageExtractor (Oraxis pdfimg.pyd atom)", () => {
	it("1. extracts embedded DCTDecode JPEG bit-for-bit and detaches buffer copy", () => {
		const jpeg = buildMinimalJpeg([0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x22, 0x33, 0x44]);
		const pdf = buildSyntheticPdf(
			jpeg,
			"/Width 640 /Height 480 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode",
		);
		const result = extractEmbeddedImagesFromPdf(pdf);
		assert.equal(result.ok, true);
		if (!result.ok) return;

		assert.equal(result.pdfVersion, "1.4");
		assert.equal(result.images.length, 1);
		const img = result.images[0];
		assert.ok(img !== undefined);
		assert.equal(img.objectNumber, 4);
		assert.equal(img.format, "jpeg");
		assert.equal(img.mimeType, "image/jpeg");
		assert.equal(img.width, 640);
		assert.equal(img.height, 480);
		assert.equal(img.bitsPerComponent, 8);
		assert.equal(img.colorSpace, "DeviceGray");
		assert.deepEqual(Array.from(img.bytes), Array.from(jpeg));

		// Mutating original PDF buffer must not mutate extracted image bytes
		pdf.fill(0);
		assert.deepEqual(Array.from(img.bytes), Array.from(jpeg));
	});

	it("2. extracts JPXDecode JPEG2000 stream with valid JP2 box signature", () => {
		const jp2 = new Uint8Array([
			0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a, 0x11, 0x22,
		]);
		const pdf = buildSyntheticPdf(
			jp2,
			"/Width 512 /Height 512 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/JPXDecode]",
		);
		const result = extractEmbeddedImagesFromPdf(pdf);
		assert.equal(result.ok, true);
		if (!result.ok) return;
		assert.equal(result.images.length, 1);
		assert.equal(result.images[0]?.format, "jpeg2000");
		assert.deepEqual(Array.from(result.images[0]?.bytes ?? []), Array.from(jp2));
	});

	it("3. returns PDF_ENCRYPTED for password-protected PDF and ignores /Encrypt inside JPEG payload", () => {
		const jpeg = buildMinimalJpeg([0x01, 0x02]);
		const encryptedPdf = buildSyntheticPdf(
			jpeg,
			"/Width 100 /Height 100 /Filter /DCTDecode",
			"/Encrypt 5 0 R",
		);
		const encRes = extractEmbeddedImagesFromPdf(encryptedPdf);
		assert.equal(encRes.ok, false);
		if (!encRes.ok) {
			assert.equal(encRes.code, "PDF_ENCRYPTED");
			assert.ok(encRes.titleRu.includes("защищён паролем"));
		}

		// Binary JPEG containing literal ASCII "/Encrypt" must NOT trigger false positive
		const jpegWithFakeEncrypt = buildMinimalJpeg(Array.from(ascii("/Encrypt")));
		const cleanPdf = buildSyntheticPdf(
			jpegWithFakeEncrypt,
			"/Width 100 /Height 100 /ColorSpace /DeviceRGB /Filter /DCTDecode",
		);
		const cleanRes = extractEmbeddedImagesFromPdf(cleanPdf);
		assert.equal(cleanRes.ok, true);
	});

	it("4. returns NO_IMAGES, NOT_A_PDF, PDF_TOO_LARGE, UNSUPPORTED_COLORSPACE, CORRUPT_IMAGE_STREAM honestly", () => {
		const noImgPdf = concatBytes([
			ascii("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"),
		]);
		const noImgRes = extractEmbeddedImagesFromPdf(noImgPdf);
		assert.equal(noImgRes.ok, false);
		if (!noImgRes.ok) assert.equal(noImgRes.code, "NO_IMAGES");

		const notPdf = ascii("NOT A PDF HEADER DATA");
		const notPdfRes = extractEmbeddedImagesFromPdf(notPdf);
		assert.equal(notPdfRes.ok, false);
		if (!notPdfRes.ok) assert.equal(notPdfRes.code, "NOT_A_PDF");

		const tooLargeRes = extractEmbeddedImagesFromPdf(ascii("%PDF-1.4\n1234567890"), { maxBytes: 8 });
		assert.equal(tooLargeRes.ok, false);
		if (!tooLargeRes.ok) assert.equal(tooLargeRes.code, "PDF_TOO_LARGE");
		assert.ok(PDF_DEFAULT_MAX_BYTES >= 32 * 1024 * 1024);

		const cmykJpeg = buildMinimalJpeg([0x01, 0x02, 0x03]);
		const cmykPdf = buildSyntheticPdf(
			cmykJpeg,
			"/Width 200 /Height 200 /ColorSpace /DeviceCMYK /Filter /DCTDecode",
		);
		const cmykRes = extractEmbeddedImagesFromPdf(cmykPdf);
		assert.equal(cmykRes.ok, false);
		if (!cmykRes.ok) assert.equal(cmykRes.code, "UNSUPPORTED_COLORSPACE");

		const brokenJpeg = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04]);
		const brokenPdf = buildSyntheticPdf(
			brokenJpeg,
			"/Width 200 /Height 200 /ColorSpace /DeviceGray /Filter /DCTDecode",
		);
		const brokenRes = extractEmbeddedImagesFromPdf(brokenPdf);
		assert.equal(brokenRes.ok, false);
		if (!brokenRes.ok) assert.equal(brokenRes.code, "CORRUPT_IMAGE_STREAM");
	});

	it("5. extracts /FlateDecode images (PNG Predictor 12 Up, /Decode [1 0], 16-bit gray, RGB->Gray 0.299/0.587/0.114) and blocks zip-bomb", async () => {
		const zlib = await import("node:zlib");

		// 5a. 4x2 8-bit grayscale with Predictor 12 (Up filter) + /Decode [1 0] inversion
		const width = 4;
		const height = 2;
		const row0 = [20, 40, 60, 80];
		const row1 = [30, 55, 60, 100];
		const predicted = Uint8Array.from([
			2, ...row0,
			2, ...row1.map((v, i) => (v - (row0[i] ?? 0)) & 0xff),
		]);
		const deflated = new Uint8Array(zlib.deflateSync(predicted));
		const pdfUp = buildSyntheticPdf(
			deflated,
			`/Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Decode [1 0] /Filter /FlateDecode /DecodeParms << /Predictor 12 /Colors 1 /BitsPerComponent 8 /Columns ${width} >>`,
		);
		const resUp = await extractEmbeddedImagesFromPdfAsync(pdfUp);
		assert.equal(resUp.ok, true);
		if (!resUp.ok) return;
		assert.equal(resUp.images.length, 1);
		const pngImg = resUp.images[0];
		assert.ok(pngImg);
		assert.equal(pngImg.format, "png");
		assert.equal(pngImg.mimeType, "image/png");
		// Verify PNG magic signature + IHDR + inverted pixel values inside IDAT zlib payload
		assert.deepEqual(Array.from(pngImg.bytes.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
		const view = new DataView(pngImg.bytes.buffer, pngImg.bytes.byteOffset, pngImg.bytes.byteLength);
		const ihdrLen = view.getUint32(8, false);
		assert.equal(ihdrLen, 13);
		const idatLen = view.getUint32(8 + 12 + ihdrLen, false);
		const idatStart = 8 + 12 + ihdrLen + 8;
		const rawScanlines = zlib.inflateSync(pngImg.bytes.subarray(idatStart, idatStart + idatLen));
		assert.deepEqual(
			Array.from(rawScanlines),
			[
				0, ...row0.map((v) => 255 - v),
				0, ...row1.map((v) => 255 - v),
			],
		);

		// 5b. RGB -> Gray BT.601 weights check (0.299 / 0.587 / 0.114)
		const rgbSample = Uint8Array.from([100, 150, 200, 255, 0, 0]);
		const grayDirect = convertRgbBytesToGrayscale(rgbSample, 2, 1);
		assert.equal(grayDirect[0], Math.round(0.299 * 100 + 0.587 * 150 + 0.114 * 200));
		assert.equal(grayDirect[1], Math.round(0.299 * 255));
		const deflatedRgb = new Uint8Array(zlib.deflateSync(rgbSample));
		const pdfRgb = buildSyntheticPdf(
			deflatedRgb,
			"/Width 2 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode",
		);
		const resRgbGray = await extractEmbeddedImagesFromPdfAsync(pdfRgb, { convertRgbToGray: true });
		assert.equal(resRgbGray.ok, true);
		if (resRgbGray.ok && resRgbGray.images[0]) {
			assert.equal(resRgbGray.images[0].colorSpace, "DeviceGray");
		}

		// 5c. 16-bit grayscale with /Decode [1 0]
		const gray16 = Uint8Array.from([0x00, 0x10, 0xff, 0x00]);
		const pdf16 = buildSyntheticPdf(
			new Uint8Array(zlib.deflateSync(gray16)),
			"/Width 2 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 16 /Decode [1 0] /Filter /FlateDecode",
		);
		const res16 = await extractEmbeddedImagesFromPdfAsync(pdf16);
		assert.equal(res16.ok, true);
		if (res16.ok && res16.images[0]) {
			assert.equal(res16.images[0].bitsPerComponent, 16);
		}

		// 5d. Zip-bomb rejection: tiny deflated stream expanding beyond maxDecompressedBytesPerImage
		const bombRaw = new Uint8Array(256 * 1024).fill(0);
		const bombDeflated = new Uint8Array(zlib.deflateSync(bombRaw));
		assert.ok(bombDeflated.byteLength < 4096);
		const pdfBomb = buildSyntheticPdf(
			bombDeflated,
			"/Width 512 /Height 512 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode",
		);
		const bombRes = await extractEmbeddedImagesFromPdfAsync(pdfBomb, {
			maxDecompressedBytesPerImage: 4096,
		});
		assert.equal(bombRes.ok, false);
		if (!bombRes.ok) assert.equal(bombRes.code, "EXTRACTION_LIMIT_EXCEEDED");
	});
});

describe("cbctHumanErrorMessages (Oraxis oxwords.pyd atom)", () => {
	const FORBIDDEN_DEV_TOKENS = [
		"ENOENT",
		"EACCES",
		"EPERM",
		"ENOSPC",
		"ENODEV",
		"ETIMEDOUT",
		"AbortError",
		"TypeError",
		"DOMException",
		"stack",
		"fetch",
		"errno",
		"CRC",
		"HTTP",
		"UUID",
	];

	function assertNoDevJargon(titleRu: string, hintRu: string): void {
		const text = `${titleRu} ${hintRu}`;
		for (const token of FORBIDDEN_DEV_TOKENS) {
			assert.equal(
				text.toLowerCase().includes(token.toLowerCase()),
				false,
				`Dev token "${token}" leaked into user message: "${text}"`,
			);
		}
	}

	it("1. maps core filesystem, media, archive, abort, and unknown errors without leaking dev jargon", () => {
		const cases: ReadonlyArray<{ readonly err: unknown; readonly expectedCode: string; readonly needle: string }> = [
			{ err: Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }), expectedCode: "ACCESS_DENIED", needle: "Антивирус" },
			{ err: Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }), expectedCode: "NOT_FOUND_OR_DISCONNECTED", needle: "флешку" },
			{ err: Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }), expectedCode: "NO_SPACE", needle: "места" },
			{ err: Object.assign(new Error("The operation was aborted"), { name: "AbortError" }), expectedCode: "ABORTED", needle: "отменена" },
			{ err: new Error("Операция отменена пользователем"), expectedCode: "ABORTED", needle: "отменена" },
			{ err: new Error("Загрузка отменено"), expectedCode: "ABORTED", needle: "отменена" },
			{ err: new Error("неотменено"), expectedCode: "UNKNOWN_IO_ERROR", needle: "Не удалось открыть" },
			{ err: new Error("Drive is locked by BitLocker (FVE_E_LOCKED_VOLUME)"), expectedCode: "BITLOCKER_LOCKED", needle: "BitLocker" },
			{ err: new Error("Corrupt zip: CRC mismatch in archive"), expectedCode: "CORRUPT_ARCHIVE", needle: "Архив повреждён" },
			{ err: new TypeError("Failed to fetch"), expectedCode: "NETWORK_ERROR", needle: "связь" },
			{ err: new Error("boom stack trace at line 42 errno=99"), expectedCode: "UNKNOWN_IO_ERROR", needle: "Не удалось открыть" },
		];

		for (const c of cases) {
			const desc = describeImagingIoErrorRu(c.err);
			assert.equal(desc.code, c.expectedCode);
			assert.ok(desc.titleRu.includes(c.needle), `Expected "${c.needle}" in "${desc.titleRu}"`);
			assert.ok(desc.hintRu.length >= 15);
			assertNoDevJargon(desc.titleRu, desc.hintRu);
		}
	});

	it("2. formats insufficient slices message cleanly and unwraps error cause chain", () => {
		const slices = describeInsufficientSlicesRu(1, 2);
		assert.equal(slices.code, "INSUFFICIENT_SLICES");
		assert.ok(slices.titleRu.includes("меньше 2 пригодных срезов"));
		assertNoDevJargon(slices.titleRu, slices.hintRu);

		const wrapped = new Error("Load failed", {
			cause: Object.assign(new Error("device missing"), { code: "ENODEV" }),
		});
		const desc = describeImagingIoErrorRu(wrapped);
		assert.equal(desc.code, "NOT_FOUND_OR_DISCONNECTED");
		assertNoDevJargon(desc.titleRu, desc.hintRu);
	});
});

describe("detectTrgRulerTicks (Oraxis trgimage.pyd ticks parity)", () => {
	function makeGrayRulerImage(
		width: number,
		height: number,
		bg: number,
		tickColor: number,
		stepPx: number,
		rowCenter: number,
		startX: number,
		endX: number,
	): Uint8Array {
		const data = new Uint8Array(width * height).fill(bg);
		for (let x = startX; x <= endX; x += stepPx) {
			for (let dx = 0; dx < 1; dx++) {
				const px = Math.round(x) + dx;
				if (px < 0 || px >= width) continue;
				for (let y = rowCenter - 8; y <= rowCenter + 8; y++) {
					if (y >= 0 && y < height) {
						data[y * width + px] = tickColor;
					}
				}
			}
		}
		return data;
	}

	it("1. detects dark ticks spaced 10 px apart on a bright background", () => {
		const width = 200;
		const height = 80;
		const data = makeGrayRulerImage(width, height, 225, 25, 10, 40, 20, 170);
		const res = detectTrgRulerTicks(
			{ width, height, data, channels: 1 },
			{ x: 15, y: 40 },
			{ x: 175, y: 40 },
		);
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(Math.abs(res.tickStepPx - 10) <= 0.5, `expected step ~10, got ${res.tickStepPx}`);
		assert.ok(res.tickCount >= 5, `expected >= 5 ticks, got ${res.tickCount}`);
		assert.ok(res.residualMaxRatio <= 0.25);
		assert.ok(res.confidence01 > 0.5 && res.confidence01 <= 1);
	});

	it("2. detects light ticks spaced 10 px apart on a dark RGBA diagonal image", () => {
		const width = 220;
		const height = 220;
		const rgba = new Uint8ClampedArray(width * height * 4);
		for (let i = 0; i < width * height; i++) {
			rgba[i * 4] = 30;
			rgba[i * 4 + 1] = 30;
			rgba[i * 4 + 2] = 30;
			rgba[i * 4 + 3] = 255;
		}
		// Draw perpendicular bright tick marks every 10 px along 36.87 deg line (3-4-5 triangle)
		const startX = 30;
		const startY = 40;
		const ux = 0.8;
		const uy = 0.6;
		const nx = -uy;
		const ny = ux;
		for (let s = 10; s <= 150; s += 10) {
			for (let t = -8; t <= 8; t += 0.5) {
				const px = Math.round(startX + ux * s + nx * t);
				const py = Math.round(startY + uy * s + ny * t);
				if (px >= 0 && px < width && py >= 0 && py < height) {
					const off = (py * width + px) * 4;
					rgba[off] = 240;
					rgba[off + 1] = 240;
					rgba[off + 2] = 240;
				}
			}
		}

		const res = detectTrgRulerTicks(
			{ width, height, data: rgba, channels: 4 },
			{ x: startX, y: startY },
			{ x: startX + ux * 160, y: startY + uy * 160 },
		);
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(Math.abs(res.tickStepPx - 10) <= 0.5, `expected diagonal step ~10, got ${res.tickStepPx}`);
		assert.ok(res.tickCount >= 5, `expected >= 5 ticks, got ${res.tickCount}`);
		assert.ok(res.residualMaxRatio <= 0.25);
	});

	it("3. detects ticks on 16-bit Uint16Array TRG buffer using percentile stretch", () => {
		const width = 200;
		const height = 80;
		const data = new Uint16Array(width * height).fill(42000);
		for (let x = 20; x <= 176; x += 12) {
			for (let y = 32; y <= 48; y++) {
				data[y * width + x] = 4000;
			}
		}
		const res = detectTrgRulerTicks(
			{ width, height, data, channels: 1 },
			{ x: 14, y: 40 },
			{ x: 182, y: 40 },
		);
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(Math.abs(res.tickStepPx - 12) <= 0.5, `expected step ~12, got ${res.tickStepPx}`);
		assert.ok(res.tickCount >= 5);
	});

	it("4. rejects short segment (< 20 px), noisy image, flat image, and invalid buffers", () => {
		const width = 200;
		const height = 80;
		const clean = makeGrayRulerImage(width, height, 225, 25, 10, 40, 20, 170);

		const shortSeg = detectTrgRulerTicks(
			{ width, height, data: clean, channels: 1 },
			{ x: 20, y: 40 },
			{ x: 35, y: 40 }, // 15 px < 20 px
		);
		assert.equal(shortSeg.ok, false);
		if (!shortSeg.ok) assert.ok(shortSeg.reasonRu.includes("20"));

		// Deterministic pseudo-random noise without periodic ticks
		const noisy = new Uint8Array(width * height);
		let seed = 123456789;
		for (let i = 0; i < noisy.length; i++) {
			seed = (seed * 1664525 + 1013904223) >>> 0;
			noisy[i] = 100 + ((seed >>> 24) % 50);
		}
		const noiseRes = detectTrgRulerTicks(
			{ width, height, data: noisy, channels: 1 },
			{ x: 15, y: 40 },
			{ x: 180, y: 40 },
		);
		assert.equal(noiseRes.ok, false);

		const flat = new Uint8Array(width * height).fill(128);
		const flatRes = detectTrgRulerTicks(
			{ width, height, data: flat, channels: 1 },
			{ x: 15, y: 40 },
			{ x: 180, y: 40 },
		);
		assert.equal(flatRes.ok, false);

		const badCoords = detectTrgRulerTicks(
			{ width, height, data: clean, channels: 1 },
			{ x: Number.NaN, y: 40 },
			{ x: 180, y: 40 },
		);
		assert.equal(badCoords.ok, false);

		const truncated = detectTrgRulerTicks(
			{ width, height, data: new Uint8Array(100), channels: 1 },
			{ x: 15, y: 40 },
			{ x: 180, y: 40 },
		);
		assert.equal(truncated.ok, false);
	});
});
