import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	decodeStoredSampleValue,
	parseDicomDataset,
	resolveEffectiveBitsMask,
} from "@dental/shared";
import sharp from "sharp";
import {
	createDicomPixelSampler,
	extractDicomMetadata,
} from "../../dicomParsing.js";
import { parseDicomFirstFramePixel } from "../../previewModules/firstFramePixelParser.js";
import { renderDicomPreviewImage } from "../../previewModules/previewImageRenderer.js";
import { renderDicomGrayscaleToRaw8Bit } from "../../../../services/dicom/dicomPreviewCacheGenerator.js";

function encodeExplicitElement(
	group: number,
	element: number,
	vr: string,
	rawValue: Buffer,
	bigEndian = false,
): Buffer {
	const value =
		rawValue.length % 2 === 0
			? rawValue
			: Buffer.concat([rawValue, Buffer.from([vr === "UI" ? 0x00 : 0x20])]);
	const isLong = new Set([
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
	]).has(vr);
	const header = Buffer.alloc(isLong ? 12 : 8);
	if (bigEndian) {
		header.writeUInt16BE(group, 0);
		header.writeUInt16BE(element, 2);
		header.write(vr, 4, 2, "latin1");
		if (isLong) {
			header.writeUInt16BE(0, 6);
			header.writeUInt32BE(value.length, 8);
		} else {
			header.writeUInt16BE(value.length, 6);
		}
	} else {
		header.writeUInt16LE(group, 0);
		header.writeUInt16LE(element, 2);
		header.write(vr, 4, 2, "latin1");
		if (isLong) {
			header.writeUInt16LE(0, 6);
			header.writeUInt32LE(value.length, 8);
		} else {
			header.writeUInt16LE(value.length, 6);
		}
	}
	return Buffer.concat([header, value]);
}

function encodeUs(
	group: number,
	element: number,
	value: number,
	bigEndian = false,
): Buffer {
	const buf = Buffer.alloc(2);
	if (bigEndian) buf.writeUInt16BE(value, 0);
	else buf.writeUInt16LE(value, 0);
	return encodeExplicitElement(group, element, "US", buf, bigEndian);
}

function encodeSs(
	group: number,
	element: number,
	value: number,
	bigEndian = false,
): Buffer {
	const buf = Buffer.alloc(2);
	if (bigEndian) buf.writeInt16BE(value, 0);
	else buf.writeInt16LE(value, 0);
	return encodeExplicitElement(group, element, "SS", buf, bigEndian);
}

function buildDicom(params: {
	readonly transferSyntaxUid?: string;
	readonly trailingMetaUid?: string;
	readonly bigEndian?: boolean;
	readonly rows: number;
	readonly cols: number;
	readonly bitsAllocated?: number;
	readonly bitsStored: number;
	readonly highBit?: number;
	readonly pixelRepresentation: number;
	readonly photometric?: string;
	readonly rescaleSlope?: number;
	readonly rescaleIntercept?: number;
	readonly windowCenter?: number;
	readonly windowWidth?: number;
	readonly pixelPaddingValue?: number;
	readonly overlayMode?: "none" | "separate_modern" | "embedded_6000";
	readonly pixels: readonly number[];
}): Buffer {
	const be = params.bigEndian === true;
	const tsUid =
		params.transferSyntaxUid ??
		(be ? "1.2.840.10008.1.2.2" : "1.2.840.10008.1.2.1");
	const bitsAllocated = params.bitsAllocated ?? 16;
	const bytesPerSample = bitsAllocated === 8 ? 1 : 2;
	const preamble = Buffer.alloc(128, 0);
	const magic = Buffer.from("DICM", "latin1");
	const elements: Buffer[] = [
		encodeExplicitElement(0x0002, 0x0010, "UI", Buffer.from(tsUid, "latin1"), false),
		...(params.trailingMetaUid
			? [
					encodeExplicitElement(
						0x0002,
						0x0012,
						"UI",
						Buffer.from(params.trailingMetaUid, "latin1"),
						false,
					),
				]
			: []),
		encodeUs(0x0028, 0x0002, 1, be),
		encodeExplicitElement(
			0x0028,
			0x0004,
			"CS",
			Buffer.from(params.photometric ?? "MONOCHROME2", "latin1"),
			be,
		),
		encodeUs(0x0028, 0x0010, params.rows, be),
		encodeUs(0x0028, 0x0011, params.cols, be),
		encodeExplicitElement(0x0028, 0x0030, "DS", Buffer.from("0.25\\0.25", "latin1"), be),
		encodeUs(0x0028, 0x0100, bitsAllocated, be),
		encodeUs(0x0028, 0x0101, params.bitsStored, be),
	];
	if (params.highBit !== undefined) {
		elements.push(encodeUs(0x0028, 0x0102, params.highBit, be));
	}
	elements.push(encodeUs(0x0028, 0x0103, params.pixelRepresentation, be));
	if (params.pixelPaddingValue !== undefined) {
		elements.push(
			params.pixelRepresentation === 1
				? encodeSs(0x0028, 0x0120, params.pixelPaddingValue, be)
				: encodeUs(0x0028, 0x0120, params.pixelPaddingValue, be),
		);
	}
	if (params.windowCenter !== undefined) {
		elements.push(
			encodeExplicitElement(
				0x0028,
				0x1050,
				"DS",
				Buffer.from(String(params.windowCenter), "latin1"),
				be,
			),
		);
	}
	if (params.windowWidth !== undefined) {
		elements.push(
			encodeExplicitElement(
				0x0028,
				0x1051,
				"DS",
				Buffer.from(String(params.windowWidth), "latin1"),
				be,
			),
		);
	}
	if (params.rescaleIntercept !== undefined) {
		elements.push(
			encodeExplicitElement(
				0x0028,
				0x1052,
				"DS",
				Buffer.from(String(params.rescaleIntercept), "latin1"),
				be,
			),
		);
	}
	if (params.rescaleSlope !== undefined) {
		elements.push(
			encodeExplicitElement(
				0x0028,
				0x1053,
				"DS",
				Buffer.from(String(params.rescaleSlope), "latin1"),
				be,
			),
		);
	}
	if (params.overlayMode === "separate_modern") {
		elements.push(encodeUs(0x6000, 0x0100, 1, be));
		elements.push(encodeUs(0x6000, 0x0102, 0, be));
		elements.push(encodeExplicitElement(0x6000, 0x3000, "OB", Buffer.from([1, 2]), be));
	} else if (params.overlayMode === "embedded_6000") {
		elements.push(encodeUs(0x6000, 0x0100, bitsAllocated, be));
		elements.push(encodeUs(0x6000, 0x0102, params.bitsStored, be));
	}

	const pixelBytes = Buffer.alloc(params.rows * params.cols * bytesPerSample);
	for (let i = 0; i < params.rows * params.cols; i += 1) {
		const sample = params.pixels[i % params.pixels.length] ?? 0;
		if (bytesPerSample === 1) {
			pixelBytes.writeUInt8(sample & 0xff, i);
		} else if (params.pixelRepresentation === 1) {
			if (be) pixelBytes.writeInt16BE(sample, i * 2);
			else pixelBytes.writeInt16LE(sample, i * 2);
		} else {
			if (be) pixelBytes.writeUInt16BE(sample, i * 2);
			else pixelBytes.writeUInt16LE(sample, i * 2);
		}
	}
	elements.push(encodeExplicitElement(0x7fe0, 0x0010, "OW", pixelBytes, be));
	return Buffer.concat([preamble, magic, ...elements]);
}

async function decodePngGrayPixels(dataUrl: string): Promise<Buffer> {
	const prefix = "data:image/png;base64,";
	assert.ok(dataUrl.startsWith(prefix));
	const pngBytes = Buffer.from(dataUrl.slice(prefix.length), "base64");
	const { data, info } = await sharp(pngBytes).raw().toBuffer({ resolveWithObject: true });
	const out = Buffer.alloc(info.width * info.height);
	for (let i = 0; i < info.width * info.height; i += 1) {
		out[i] = data[i * info.channels] ?? 0;
	}
	return out;
}

describe("API & Shared DICOM bit-depth, overlay, HighBit, endianness, padding & MONOCHROME1 parity", () => {
	it("preserves unsigned BS=14 PR=0 val=26597 without 60xx overlay and masks to 10213 with embedded 60xx overlay", async () => {
		const pixels = [0, 10000, 16383, 26597];
		const noOverlay = buildDicom({
			rows: 2,
			cols: 2,
			bitsStored: 14,
			highBit: 13,
			pixelRepresentation: 0,
			overlayMode: "none",
			pixels,
		});
		const metaNoOv = extractDicomMetadata(noOverlay, []);
		assert.ok(metaNoOv);
		assert.equal(metaNoOv.hasEmbeddedOverlay, false);
		const samplerNoOv = createDicomPixelSampler(
			noOverlay,
			metaNoOv.pixelDataOffset,
			2,
			16,
			metaNoOv.pixelRepresentation,
			metaNoOv.rescaleSlope,
			metaNoOv.rescaleIntercept,
			metaNoOv.bitsStored,
			{
				bigEndian: metaNoOv.bigEndian,
				highBit: metaNoOv.highBit,
				hasEmbeddedOverlay: metaNoOv.hasEmbeddedOverlay,
			},
		);
		assert.equal(samplerNoOv(3), 26597);

		const previewNoOv = renderDicomPreviewImage(noOverlay, metaNoOv, 16);
		const pngNoOv = await decodePngGrayPixels(previewNoOv.imageDataUrl);
		assert.equal(pngNoOv[3], 255);
		assert.ok((pngNoOv[3] ?? 0) > (pngNoOv[2] ?? 0));

		const rawNoOv = renderDicomGrayscaleToRaw8Bit(noOverlay);
		assert.ok(rawNoOv);
		assert.equal(rawNoOv.pixels[3], 255);
		assert.ok((rawNoOv.pixels[3] ?? 0) > (rawNoOv.pixels[2] ?? 0));

		// Modern separate overlay with (6000,3000) MUST NOT trigger masking
		const separateOv = buildDicom({
			rows: 2,
			cols: 2,
			bitsStored: 14,
			highBit: 13,
			pixelRepresentation: 0,
			overlayMode: "separate_modern",
			pixels,
		});
		const metaSep = extractDicomMetadata(separateOv, []);
		assert.ok(metaSep);
		assert.equal(metaSep.hasEmbeddedOverlay, false);
		const rawSep = renderDicomGrayscaleToRaw8Bit(separateOv);
		assert.ok(rawSep);
		assert.equal(rawSep.pixels[3], 255);

		// Embedded retired 60xx overlay MUST mask 26597 & 0x3FFF = 10213
		const embeddedOv = buildDicom({
			rows: 2,
			cols: 2,
			bitsStored: 14,
			highBit: 13,
			pixelRepresentation: 0,
			overlayMode: "embedded_6000",
			pixels,
		});
		const metaOv = extractDicomMetadata(embeddedOv, []);
		assert.ok(metaOv);
		assert.equal(metaOv.hasEmbeddedOverlay, true);
		const samplerOv = createDicomPixelSampler(
			embeddedOv,
			metaOv.pixelDataOffset,
			2,
			16,
			metaOv.pixelRepresentation,
			metaOv.rescaleSlope,
			metaOv.rescaleIntercept,
			metaOv.bitsStored,
			{
				bigEndian: metaOv.bigEndian,
				highBit: metaOv.highBit,
				hasEmbeddedOverlay: metaOv.hasEmbeddedOverlay,
			},
		);
		assert.equal(samplerOv(3), 10213);
		const previewOv = renderDicomPreviewImage(embeddedOv, metaOv, 16);
		const pngOv = await decodePngGrayPixels(previewOv.imageDataUrl);
		assert.equal(pngOv[2], 255);
		assert.ok((pngOv[3] ?? 0) < (pngOv[2] ?? 0));

		const rawOv = renderDicomGrayscaleToRaw8Bit(embeddedOv);
		assert.ok(rawOv);
		assert.equal(rawOv.pixels[2], 255);
		assert.ok((rawOv.pixels[3] ?? 0) < (rawOv.pixels[2] ?? 0));
	});

	it("shifts left-aligned BS=12 HighBit=15 samples (PR=0 and PR=1)", () => {
		const unsignedMask = resolveEffectiveBitsMask(12, false, false, 16, 15);
		assert.equal(unsignedMask.shift, 4);
		assert.equal(decodeStoredSampleValue((1662 << 4) | 0x05, unsignedMask, false), 1662);

		const signedMask = resolveEffectiveBitsMask(12, true, false, 16, 15);
		assert.equal(signedMask.shift, 4);
		assert.equal(decodeStoredSampleValue(0xffb0, signedMask, true), -5);

		const dcmUnsigned = buildDicom({
			rows: 1,
			cols: 3,
			bitsStored: 12,
			highBit: 15,
			pixelRepresentation: 0,
			pixels: [0x0000, (1000 << 4) | 0x0f, (2000 << 4) | 0x05],
		});
		const meta = extractDicomMetadata(dcmUnsigned, []);
		assert.ok(meta);
		assert.equal(meta.highBit, 15);
		const sampler = createDicomPixelSampler(
			dcmUnsigned,
			meta.pixelDataOffset,
			2,
			16,
			meta.pixelRepresentation,
			meta.rescaleSlope,
			meta.rescaleIntercept,
			meta.bitsStored,
			{
				bigEndian: meta.bigEndian,
				highBit: meta.highBit,
				hasEmbeddedOverlay: meta.hasEmbeddedOverlay,
			},
		);
		assert.equal(sampler(1), 1000);
		assert.equal(sampler(2), 2000);

		const raw8 = renderDicomGrayscaleToRaw8Bit(dcmUnsigned);
		assert.ok(raw8);
		assert.equal(raw8.pixels[0], 0);
		assert.equal(raw8.pixels[1], 128);
		assert.equal(raw8.pixels[2], 255);

		// Big Endian + left-aligned BS=12 HighBit=15 (PR=0 and PR=1)
		const dcmBeHighBit = buildDicom({
			bigEndian: true,
			rows: 1,
			cols: 3,
			bitsStored: 12,
			highBit: 15,
			pixelRepresentation: 0,
			pixels: [0x0000, (1000 << 4) | 0x0a, (2000 << 4) | 0x05],
		});
		const metaBeHb = extractDicomMetadata(dcmBeHighBit, []);
		assert.ok(metaBeHb);
		assert.equal(metaBeHb.bigEndian, true);
		assert.equal(metaBeHb.highBit, 15);
		const samplerBeHb = createDicomPixelSampler(
			dcmBeHighBit,
			metaBeHb.pixelDataOffset,
			2,
			16,
			metaBeHb.pixelRepresentation,
			metaBeHb.rescaleSlope,
			metaBeHb.rescaleIntercept,
			metaBeHb.bitsStored,
			{
				bigEndian: metaBeHb.bigEndian,
				highBit: metaBeHb.highBit,
				hasEmbeddedOverlay: metaBeHb.hasEmbeddedOverlay,
			},
		);
		assert.equal(samplerBeHb(1), 1000);
		assert.equal(samplerBeHb(2), 2000);
		const rawBeHb = renderDicomGrayscaleToRaw8Bit(dcmBeHighBit);
		assert.ok(rawBeHb);
		assert.deepEqual(Array.from(rawBeHb.pixels), [0, 128, 255]);
	});

	it("decodes Big Endian transfer syntax (1.2.840.10008.1.2.2) identically to Little Endian", () => {
		const pixels = [100, 1000, 2000, 3000];
		const dcmBe = buildDicom({
			bigEndian: true,
			rows: 2,
			cols: 2,
			bitsStored: 16,
			highBit: 15,
			pixelRepresentation: 0,
			pixels,
		});
		const metaBe = extractDicomMetadata(dcmBe, []);
		assert.ok(metaBe);
		assert.equal(metaBe.bigEndian, true);
		const samplerBe = createDicomPixelSampler(
			dcmBe,
			metaBe.pixelDataOffset,
			2,
			16,
			metaBe.pixelRepresentation,
			metaBe.rescaleSlope,
			metaBe.rescaleIntercept,
			metaBe.bitsStored,
			{
				bigEndian: metaBe.bigEndian,
				highBit: metaBe.highBit,
				hasEmbeddedOverlay: metaBe.hasEmbeddedOverlay,
			},
		);
		assert.deepEqual(
			[samplerBe(0), samplerBe(1), samplerBe(2), samplerBe(3)],
			pixels,
		);

		const rawBe = renderDicomGrayscaleToRaw8Bit(dcmBe);
		const rawLe = renderDicomGrayscaleToRaw8Bit(
			buildDicom({
				bigEndian: false,
				rows: 2,
				cols: 2,
				bitsStored: 16,
				highBit: 15,
				pixelRepresentation: 0,
				pixels,
			}),
		);
		assert.ok(rawBe && rawLe);
		assert.deepEqual(Array.from(rawBe.pixels), Array.from(rawLe.pixels));
	});

	it("excludes PixelPaddingValue=-2000 from min/max windowing (including non-zero rescaleIntercept) and avoids NaN on all-padding", () => {
		const dcm = buildDicom({
			rows: 1,
			cols: 4,
			bitsStored: 16,
			highBit: 15,
			pixelRepresentation: 1,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixelPaddingValue: -2000,
			pixels: [-2000, 1000, 1500, 2000],
		});
		const meta = extractDicomMetadata(dcm, []);
		assert.ok(meta);
		assert.equal(meta.pixelPaddingValue, -2000);

		// Tissue raw [1000..2000] rescaled with intercept=-1024 -> HU [-24..976], center=476, window=1000
		const preview = renderDicomPreviewImage(dcm, meta, 16);
		assert.equal(preview.finalCenter, 476);
		assert.equal(preview.finalWindow, 1000);

		const raw8 = renderDicomGrayscaleToRaw8Bit(dcm);
		assert.ok(raw8);
		assert.equal(raw8.pixels[0], 0);
		assert.equal(raw8.pixels[1], 0);
		assert.equal(raw8.pixels[2], 128);
		assert.equal(raw8.pixels[3], 255);

		// All-padding image must stay finite (never NaN/Infinity)
		const allPad = buildDicom({
			rows: 1,
			cols: 2,
			bitsStored: 16,
			highBit: 15,
			pixelRepresentation: 1,
			pixelPaddingValue: -2000,
			pixels: [-2000, -2000],
		});
		const allPadMeta = extractDicomMetadata(allPad, []);
		assert.ok(allPadMeta);
		const allPadPreview = renderDicomPreviewImage(allPad, allPadMeta, 16);
		assert.equal(Number.isFinite(allPadPreview.finalCenter), true);
		assert.equal(Number.isFinite(allPadPreview.finalWindow), true);
		const allPadRaw = renderDicomGrayscaleToRaw8Bit(allPad);
		assert.ok(allPadRaw);
		assert.deepEqual(Array.from(allPadRaw.pixels), [0, 0]);
	});

	it("honors MONOCHROME1 inversion and header WindowCenter/WindowWidth with low-contrast fallback", async () => {
		const dcm = buildDicom({
			rows: 1,
			cols: 3,
			bitsStored: 16,
			highBit: 15,
			pixelRepresentation: 0,
			photometric: "MONOCHROME1",
			windowCenter: 500,
			windowWidth: 1000,
			pixels: [0, 500, 1000],
		});
		const meta = extractDicomMetadata(dcm, []);
		assert.ok(meta);
		const preview = renderDicomPreviewImage(dcm, meta, 16);
		const png = await decodePngGrayPixels(preview.imageDataUrl);
		assert.deepEqual(Array.from(png), [255, 127, 0]);

		const raw = renderDicomGrayscaleToRaw8Bit(dcm);
		assert.ok(raw);
		assert.deepEqual(Array.from(raw.pixels), [255, 127, 0]);

		// Header WindowCenter=0 MUST be treated as a valid explicit window (not falsy)
		const zeroCenter = buildDicom({
			rows: 1,
			cols: 3,
			bitsStored: 16,
			highBit: 15,
			pixelRepresentation: 1,
			windowCenter: 0,
			windowWidth: 1000,
			pixels: [-500, 0, 500],
		});
		const metaZero = extractDicomMetadata(zeroCenter, []);
		assert.ok(metaZero);
		const previewZero = renderDicomPreviewImage(zeroCenter, metaZero, 16);
		assert.equal(previewZero.finalCenter, 0);
		assert.equal(previewZero.finalWindow, 1000);
	});

	it("shared dicomParser preserves valid highBit=0 and ignores invalid bitsStored=0", () => {
		const dcm = buildDicom({
			rows: 2,
			cols: 2,
			bitsAllocated: 8,
			bitsStored: 1,
			highBit: 0,
			pixelRepresentation: 0,
			pixels: [0, 1, 0, 1],
		});
		const parsed = parseDicomDataset(dcm);
		assert.equal(parsed.bitsStored, 1);
		assert.equal(parsed.highBit, 0);

		const badStored = buildDicom({
			rows: 2,
			cols: 2,
			bitsAllocated: 16,
			bitsStored: 0,
			highBit: 0,
			pixelRepresentation: 0,
			pixels: [0, 1, 2, 3],
		});
		const parsedBad = parseDicomDataset(badStored);
		assert.equal(parsedBad.bitsStored, 16);
		assert.equal(parsedBad.highBit, 0);
	});

	it("parseDicomFirstFramePixel supports Big Endian (1.2.840.10008.1.2.2) with trailing 0002 meta tags, LE parity, HighBit, BS=14 overlays=0 (CT5), PixelPaddingValue, and still rejects compressed TS", async () => {
		const basePixels = [100, 1000, 2000, 3000];
		const dcmLe = buildDicom({
			bigEndian: false,
			rows: 2,
			cols: 2,
			bitsStored: 16,
			highBit: 15,
			pixelRepresentation: 0,
			pixels: basePixels,
		});
		const dcmBe = buildDicom({
			bigEndian: true,
			trailingMetaUid: "1.2.826.0.1.3680043.8.498.1",
			rows: 2,
			cols: 2,
			bitsStored: 16,
			highBit: 15,
			pixelRepresentation: 0,
			pixels: basePixels,
		});

		const parsedLe = parseDicomFirstFramePixel(dcmLe, 16);
		const parsedBe = parseDicomFirstFramePixel(dcmBe, 16);
		assert.equal(parsedLe.status, "ready");
		assert.equal(parsedBe.status, "ready");
		assert.equal(parsedBe.transferSyntaxUid, "1.2.840.10008.1.2.2");
		assert.ok(parsedLe.imageDataUrl && parsedBe.imageDataUrl);
		assert.deepEqual(
			Array.from(await decodePngGrayPixels(parsedBe.imageDataUrl)),
			Array.from(await decodePngGrayPixels(parsedLe.imageDataUrl)),
		);

		// Big Endian + left-aligned BS=12 HighBit=15 (PR=0 and PR=1)
		const dcmBeHighBitUnsigned = buildDicom({
			bigEndian: true,
			rows: 1,
			cols: 3,
			bitsStored: 12,
			highBit: 15,
			pixelRepresentation: 0,
			pixels: [0x0000, (1000 << 4) | 0x0a, (2000 << 4) | 0x05],
		});
		const parsedBeHbU = parseDicomFirstFramePixel(dcmBeHighBitUnsigned, 16);
		assert.equal(parsedBeHbU.status, "ready");
		assert.ok(parsedBeHbU.imageDataUrl);
		assert.deepEqual(
			Array.from(await decodePngGrayPixels(parsedBeHbU.imageDataUrl)),
			[0, 128, 255],
		);

		const dcmBeHighBitSigned = buildDicom({
			bigEndian: true,
			rows: 1,
			cols: 3,
			bitsStored: 12,
			highBit: 15,
			pixelRepresentation: 1,
			pixels: [-500 << 4, 0, 500 << 4],
		});
		const parsedBeHbS = parseDicomFirstFramePixel(dcmBeHighBitSigned, 16);
		assert.equal(parsedBeHbS.status, "ready");
		assert.equal(parsedBeHbS.windowCenter, 0);
		assert.equal(parsedBeHbS.windowWidth, 1000);
		assert.ok(parsedBeHbS.imageDataUrl);
		assert.deepEqual(
			Array.from(await decodePngGrayPixels(parsedBeHbS.imageDataUrl)),
			[0, 128, 255],
		);

		// CT5: BS=14, PR=0, overlays=0 MUST preserve 26597 (>16383) on BOTH LE and BE;
		// embedded 60xx overlay MUST mask 26597 -> 10213.
		const ct5Pixels = [0, 10000, 16383, 26597];
		for (const isBe of [false, true]) {
			const ct5Clean = parseDicomFirstFramePixel(
				buildDicom({
					bigEndian: isBe,
					rows: 2,
					cols: 2,
					bitsStored: 14,
					highBit: 13,
					pixelRepresentation: 0,
					overlayMode: "none",
					pixels: ct5Pixels,
				}),
				16,
			);
			assert.equal(ct5Clean.status, "ready");
			assert.ok(ct5Clean.imageDataUrl);
			const cleanPng = await decodePngGrayPixels(ct5Clean.imageDataUrl);
			assert.equal(cleanPng[3], 255, `BE=${isBe} CT5 must preserve 26597`);
			assert.ok((cleanPng[3] ?? 0) > (cleanPng[2] ?? 0));

			const ct5Embedded = parseDicomFirstFramePixel(
				buildDicom({
					bigEndian: isBe,
					rows: 2,
					cols: 2,
					bitsStored: 14,
					highBit: 13,
					pixelRepresentation: 0,
					overlayMode: "embedded_6000",
					pixels: ct5Pixels,
				}),
				16,
			);
			assert.equal(ct5Embedded.status, "ready");
			assert.ok(ct5Embedded.imageDataUrl);
			const ovPng = await decodePngGrayPixels(ct5Embedded.imageDataUrl);
			assert.equal(ovPng[2], 255, `BE=${isBe} embedded 60xx must mask 26597->10213`);
			assert.ok((ovPng[3] ?? 0) < (ovPng[2] ?? 0));
		}

		// Big Endian signed PixelPaddingValue=-2000 excluded from windowing
		const bePadding = parseDicomFirstFramePixel(
			buildDicom({
				bigEndian: true,
				rows: 1,
				cols: 4,
				bitsStored: 16,
				highBit: 15,
				pixelRepresentation: 1,
				rescaleSlope: 1,
				rescaleIntercept: -1024,
				pixelPaddingValue: -2000,
				pixels: [-2000, 1000, 1500, 2000],
			}),
			16,
		);
		assert.equal(bePadding.status, "ready");
		assert.equal(bePadding.windowCenter, 476);
		assert.equal(bePadding.windowWidth, 1000);

		// Compressed transfer syntax MUST remain unsupported
		const compressed = parseDicomFirstFramePixel(
			buildDicom({
				transferSyntaxUid: "1.2.840.10008.1.2.4.50",
				rows: 2,
				cols: 2,
				bitsStored: 16,
				highBit: 15,
				pixelRepresentation: 0,
				pixels: basePixels,
			}),
			16,
		);
		assert.equal(compressed.status, "unsupported");
	});
});
