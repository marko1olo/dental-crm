/**
 * pdfExtractor/pdfImageAssembler.ts — Layer 3 coordinator assembling sync and async PDF image
 * extraction over `pdfObjectScanner`, `pdfStreamDecoders`, and read-only `niftiIo/streamDecompress`.
 */

import { createAbortError, decompressStreamWithLimit } from "../niftiIo/streamDecompress";
import { Nifti1IoError } from "../niftiIo/types";
import {
	UNSUPPORTED_COLORSPACES,
	buildExtractionLimitResult,
	buildNotAPdfResult,
	buildPdfEncryptedResult,
	buildPdfTooLargeResult,
	classifyPdfExtractionFailure,
	resolvePdfExtractionLimits,
	type ExtractedPdfImage,
	type NormalizedPdfExtractionLimits,
	type PdfExtractionOptions,
	type PdfImageExtractionResult,
	type SkippedPdfImage,
} from "./pdfExtractorTypes";
import {
	createPdfScanCursorState,
	detectPdfHeader,
	isImageDictionary,
	parseColorSpaceName,
	parseDecodeArray,
	parseDecodeParms,
	parseDirectIntegerField,
	parseFilterList,
	scanNextPdfStreamEvent,
} from "./pdfObjectScanner";
import {
	applyDecodeInversion,
	convertRgbBytesToGrayscale,
	encodeRawImageToPng,
	estimatePngByteLength,
	isValidJpeg2000Bytes,
	isValidJpegBytes,
	resolveFlateComponents,
	trimTrailingWhitespaceAfterJpegEoi,
	unfilterPngPredictor,
} from "./pdfStreamDecoders";

interface ImageStreamMetadata {
	readonly objectNumber: number;
	readonly dictText: string;
	readonly filters: readonly string[];
	readonly filterLabel: string | null;
	readonly colorSpace: string | null;
	readonly width: number | null;
	readonly height: number | null;
	readonly bitsPerComponent: number | null;
}

interface ExtractionContext {
	readonly bytes: Uint8Array;
	readonly pdfVersion: string;
	readonly limits: NormalizedPdfExtractionLimits;
	readonly images: ExtractedPdfImage[];
	readonly skippedImages: SkippedPdfImage[];
	totalExtractedBytes: number;
}

function toUint8Array(input: Uint8Array | ArrayBuffer): Uint8Array {
	return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function readImageStreamMetadata(objectNumber: number, dictText: string): ImageStreamMetadata {
	const filters = parseFilterList(dictText);
	return {
		objectNumber,
		dictText,
		filters,
		filterLabel: filters.length > 0 ? filters.join("+") : null,
		colorSpace: parseColorSpaceName(dictText),
		width: parseDirectIntegerField(dictText, "Width"),
		height: parseDirectIntegerField(dictText, "Height"),
		bitsPerComponent: parseDirectIntegerField(dictText, "BitsPerComponent"),
	};
}

function tryPrepareInput(
	input: Uint8Array | ArrayBuffer,
	options: PdfExtractionOptions,
): { readonly ctx: ExtractionContext; readonly startOffset: number } | PdfImageExtractionResult {
	const bytes = toUint8Array(input);
	const limits = resolvePdfExtractionLimits(options);
	if (bytes.byteLength > limits.maxBytes) {
		return buildPdfTooLargeResult(limits.maxBytes);
	}
	const header = detectPdfHeader(bytes);
	if (header === null) {
		return buildNotAPdfResult();
	}
	return {
		startOffset: header.index,
		ctx: {
			bytes,
			pdfVersion: header.version,
			limits,
			images: [],
			skippedImages: [],
			totalExtractedBytes: 0,
		},
	};
}

function finalizeExtraction(ctx: ExtractionContext): PdfImageExtractionResult {
	if (ctx.images.length === 0) {
		return classifyPdfExtractionFailure(ctx.skippedImages, ctx.pdfVersion);
	}
	return {
		ok: true,
		pdfVersion: ctx.pdfVersion,
		images: ctx.images,
		skippedImages: ctx.skippedImages,
	};
}

function tryExtractDirectImageStream(
	ctx: ExtractionContext,
	meta: ImageStreamMetadata,
	rawSlice: Uint8Array,
	activeFilter: "DCTDecode" | "JPXDecode",
): PdfImageExtractionResult | null {
	if (ctx.totalExtractedBytes + rawSlice.byteLength > ctx.limits.maxTotalExtractedBytes) {
		return buildExtractionLimitResult(ctx.pdfVersion, ctx.skippedImages);
	}

	if (activeFilter === "DCTDecode") {
		const copied = trimTrailingWhitespaceAfterJpegEoi(rawSlice);
		if (!isValidJpegBytes(copied)) {
			ctx.skippedImages.push({
				objectNumber: meta.objectNumber,
				reason: "invalid_jpeg_markers",
				filter: activeFilter,
				colorSpace: meta.colorSpace,
			});
			return null;
		}
		ctx.totalExtractedBytes += copied.byteLength;
		ctx.images.push({
			objectNumber: meta.objectNumber,
			format: "jpeg",
			mimeType: "image/jpeg",
			filter: "DCTDecode",
			width: meta.width,
			height: meta.height,
			bitsPerComponent: meta.bitsPerComponent,
			colorSpace: meta.colorSpace,
			bytes: copied,
		});
		return null;
	}

	const copied = rawSlice.slice();
	if (!isValidJpeg2000Bytes(copied)) {
		ctx.skippedImages.push({
			objectNumber: meta.objectNumber,
			reason: "invalid_jpx_signature",
			filter: activeFilter,
			colorSpace: meta.colorSpace,
		});
		return null;
	}
	ctx.totalExtractedBytes += copied.byteLength;
	ctx.images.push({
		objectNumber: meta.objectNumber,
		format: "jpeg2000",
		mimeType: "image/jp2",
		filter: "JPXDecode",
		width: meta.width,
		height: meta.height,
		bitsPerComponent: meta.bitsPerComponent,
		colorSpace: meta.colorSpace,
		bytes: copied,
	});
	return null;
}

function handleCommonImageStreamChecks(
	ctx: ExtractionContext,
	meta: ImageStreamMetadata,
	streamDataStart: number,
	dataEnd: number,
): "proceed" | "skipped" {
	if (dataEnd <= streamDataStart) {
		ctx.skippedImages.push({
			objectNumber: meta.objectNumber,
			reason: "empty_stream",
			filter: meta.filterLabel,
			colorSpace: meta.colorSpace,
		});
		return "skipped";
	}
	if (meta.colorSpace !== null && UNSUPPORTED_COLORSPACES.has(meta.colorSpace)) {
		ctx.skippedImages.push({
			objectNumber: meta.objectNumber,
			reason: "unsupported_colorspace",
			filter: meta.filterLabel,
			colorSpace: meta.colorSpace,
		});
		return "skipped";
	}
	return "proceed";
}

function recordTruncatedImage(
	ctx: ExtractionContext,
	objectNumber: number,
	dictText: string,
): void {
	const filters = parseFilterList(dictText);
	ctx.skippedImages.push({
		objectNumber,
		reason: "truncated_stream",
		filter: filters.length > 0 ? filters.join("+") : null,
		colorSpace: parseColorSpaceName(dictText),
	});
}

async function decodeFlateImageStream(
	ctx: ExtractionContext,
	meta: ImageStreamMetadata,
	rawSlice: Uint8Array,
	signal: AbortSignal | undefined,
): Promise<PdfImageExtractionResult | null> {
	const decodeParms = parseDecodeParms(meta.dictText);
	const components = resolveFlateComponents(meta.colorSpace, meta.dictText, decodeParms);
	const effectiveBpc = meta.bitsPerComponent ?? decodeParms.bitsPerComponent ?? 8;
	const cols = decodeParms.columns ?? meta.width;

	if (
		meta.width === null ||
		meta.height === null ||
		meta.width <= 0 ||
		meta.height <= 0 ||
		cols === null ||
		cols <= 0 ||
		components === null ||
		(effectiveBpc !== 8 && effectiveBpc !== 16) ||
		(effectiveBpc === 16 && components !== 1)
	) {
		ctx.skippedImages.push({
			objectNumber: meta.objectNumber,
			reason: "unsupported_colorspace",
			filter: "FlateDecode",
			colorSpace: meta.colorSpace,
		});
		return null;
	}
	if (decodeParms.predictor !== 1 && (decodeParms.predictor < 10 || decodeParms.predictor > 15)) {
		ctx.skippedImages.push({
			objectNumber: meta.objectNumber,
			reason: "unsupported_predictor",
			filter: "FlateDecode",
			colorSpace: meta.colorSpace,
		});
		return null;
	}
	if (decodeParms.predictor >= 10 && cols !== meta.width) {
		ctx.skippedImages.push({
			objectNumber: meta.objectNumber,
			reason: "corrupt_flate_stream",
			filter: "FlateDecode",
			colorSpace: meta.colorSpace,
		});
		return null;
	}

	const bytesPerSample = effectiveBpc / 8;
	const rowBytes = meta.width * components * bytesPerSample;
	const expectedPixelBytes = meta.height * rowBytes;
	const expectedMinBytes =
		decodeParms.predictor >= 10 ? meta.height * (1 + rowBytes) : expectedPixelBytes;
	const remainingBudget = Math.max(0, ctx.limits.maxTotalExtractedBytes - ctx.totalExtractedBytes);
	const streamCap = Math.min(remainingBudget, ctx.limits.maxDecompressedBytesPerImage);
	if (!Number.isSafeInteger(expectedMinBytes) || expectedMinBytes <= 0 || expectedMinBytes > streamCap) {
		return buildExtractionLimitResult(ctx.pdfVersion, ctx.skippedImages);
	}

	let inflated: Uint8Array;
	try {
		inflated = await decompressStreamWithLimit(rawSlice, {
			format: "deflate",
			maxOutputBytes: streamCap,
			signal,
		});
	} catch (err: unknown) {
		if (err instanceof Nifti1IoError && err.code === "VOXEL_LIMIT_EXCEEDED") {
			return buildExtractionLimitResult(
				ctx.pdfVersion,
				ctx.skippedImages,
				"Распакованный снимок в PDF превышает безопасный лимит памяти.",
			);
		}
		if (err instanceof Error && err.name === "AbortError") {
			throw err;
		}
		ctx.skippedImages.push({
			objectNumber: meta.objectNumber,
			reason: "corrupt_flate_stream",
			filter: "FlateDecode",
			colorSpace: meta.colorSpace,
		});
		return null;
	}

	// Zero-copy subarray on owned `inflated` buffer when predictor is disabled (avoids extra RAM copy).
	const pixels =
		decodeParms.predictor >= 10
			? unfilterPngPredictor(inflated, rowBytes, meta.height, components * bytesPerSample)
			: inflated.length >= expectedPixelBytes
				? inflated.subarray(0, expectedPixelBytes)
				: null;

	if (!pixels || pixels.length < expectedPixelBytes) {
		ctx.skippedImages.push({
			objectNumber: meta.objectNumber,
			reason: "corrupt_flate_stream",
			filter: "FlateDecode",
			colorSpace: meta.colorSpace,
		});
		return null;
	}

	applyDecodeInversion(pixels, parseDecodeArray(meta.dictText), components, effectiveBpc);

	let outPixels = pixels;
	let outColorType: 0 | 2 = components === 3 ? 2 : 0;
	if (components === 3 && effectiveBpc === 8 && ctx.limits.convertRgbToGray) {
		outPixels = convertRgbBytesToGrayscale(pixels, meta.width, meta.height);
		outColorType = 0;
	}

	const expectedPngBytes = estimatePngByteLength(meta.width, meta.height, effectiveBpc, outColorType);
	if (
		expectedPngBytes === null ||
		ctx.totalExtractedBytes + expectedPngBytes > ctx.limits.maxTotalExtractedBytes
	) {
		return buildExtractionLimitResult(ctx.pdfVersion, ctx.skippedImages);
	}

	const pngBytes = encodeRawImageToPng(meta.width, meta.height, effectiveBpc, outColorType, outPixels);
	ctx.totalExtractedBytes += pngBytes.byteLength;
	ctx.images.push({
		objectNumber: meta.objectNumber,
		format: "png",
		mimeType: "image/png",
		filter: "FlateDecode",
		width: meta.width,
		height: meta.height,
		bitsPerComponent: effectiveBpc,
		colorSpace: outColorType === 0 && components === 3 ? "DeviceGray" : meta.colorSpace,
		bytes: pngBytes,
	});
	return null;
}

/**
 * Safely extracts embedded JPEG (`/DCTDecode`) and JPEG2000 (`/JPXDecode`) image streams from a PDF buffer.
 * Never holds references to the input PDF buffer in returned `Uint8Array` objects.
 */
export function extractEmbeddedImagesFromPdf(
	input: Uint8Array | ArrayBuffer,
	options: PdfExtractionOptions = {},
): PdfImageExtractionResult {
	const prepared = tryPrepareInput(input, options);
	if ("ok" in prepared) return prepared;

	const { ctx, startOffset } = prepared;
	const state = createPdfScanCursorState(startOffset);

	while (true) {
		const ev = scanNextPdfStreamEvent(ctx.bytes, state);
		if (ev.kind === "eof") break;
		if (ev.kind === "encrypted") return buildPdfEncryptedResult(ctx.pdfVersion);
		if (ev.kind === "truncated_image") {
			recordTruncatedImage(ctx, ev.objectNumber, ev.dictText);
			break;
		}
		if (ev.dictText === null || !isImageDictionary(ev.dictText) || ctx.images.length >= ctx.limits.maxImages) {
			continue;
		}

		const meta = readImageStreamMetadata(ev.objectNumber, ev.dictText);
		if (handleCommonImageStreamChecks(ctx, meta, ev.streamDataStart, ev.dataEnd) === "skipped") {
			continue;
		}
		if (meta.filters.length === 1 && (meta.filters[0] === "DCTDecode" || meta.filters[0] === "JPXDecode")) {
			const rawSlice = ctx.bytes.subarray(ev.streamDataStart, ev.dataEnd);
			const limitErr = tryExtractDirectImageStream(ctx, meta, rawSlice, meta.filters[0]);
			if (limitErr !== null) return limitErr;
		} else {
			ctx.skippedImages.push({
				objectNumber: meta.objectNumber,
				reason: "unsupported_filter",
				filter: meta.filterLabel,
				colorSpace: meta.colorSpace,
			});
		}
	}

	return finalizeExtraction(ctx);
}

/**
 * Async variant of {@link extractEmbeddedImagesFromPdf} adding `/FlateDecode` extraction via
 * native `DecompressionStream("deflate")` (`niftiIo/streamDecompress.ts`) with strict zip-bomb
 * byte limits, PNG predictors (`/Predictor 10..15`), `/Decode [1 0]`, 16-bit grayscale, and
 * optional BT.601 RGB→Gray conversion.
 */
export async function extractEmbeddedImagesFromPdfAsync(
	input: Uint8Array | ArrayBuffer,
	options: PdfExtractionOptions = {},
): Promise<PdfImageExtractionResult> {
	if (options.signal?.aborted) {
		throw createAbortError();
	}
	const prepared = tryPrepareInput(input, options);
	if ("ok" in prepared) return prepared;

	const { ctx, startOffset } = prepared;
	const state = createPdfScanCursorState(startOffset);

	while (true) {
		if (options.signal?.aborted) {
			throw createAbortError();
		}
		const ev = scanNextPdfStreamEvent(ctx.bytes, state);
		if (ev.kind === "eof") break;
		if (ev.kind === "encrypted") return buildPdfEncryptedResult(ctx.pdfVersion);
		if (ev.kind === "truncated_image") {
			recordTruncatedImage(ctx, ev.objectNumber, ev.dictText);
			break;
		}
		if (ev.dictText === null || !isImageDictionary(ev.dictText) || ctx.images.length >= ctx.limits.maxImages) {
			continue;
		}

		const meta = readImageStreamMetadata(ev.objectNumber, ev.dictText);
		if (handleCommonImageStreamChecks(ctx, meta, ev.streamDataStart, ev.dataEnd) === "skipped") {
			continue;
		}

		const rawSlice = ctx.bytes.subarray(ev.streamDataStart, ev.dataEnd);
		if (meta.filters.length === 1 && (meta.filters[0] === "DCTDecode" || meta.filters[0] === "JPXDecode")) {
			const limitErr = tryExtractDirectImageStream(ctx, meta, rawSlice, meta.filters[0]);
			if (limitErr !== null) return limitErr;
		} else if (meta.filters.length === 1 && meta.filters[0] === "FlateDecode") {
			const limitErr = await decodeFlateImageStream(ctx, meta, rawSlice, options.signal);
			if (limitErr !== null) return limitErr;
		} else {
			ctx.skippedImages.push({
				objectNumber: meta.objectNumber,
				reason: "unsupported_filter",
				filter: meta.filterLabel,
				colorSpace: meta.colorSpace,
			});
		}
	}

	return finalizeExtraction(ctx);
}
