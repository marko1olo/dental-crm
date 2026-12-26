/**
 * imagePreprocessor.ts — Dental Visio-graph Contrast Enhancement (CLAHE & Unsharp Mask)
 */

import sharp from "sharp";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { stripImageDataUrlMetadata } from "../privacy/index.js";
import { redactPixelPiiBuffer } from "./pixelPiiRedactor.js";

const logger = createApiLogger("aiImagePreprocessor");

export const MAX_VISION_INPUT_PIXELS = 25_000_000;
export const GROQ_VISION_MAX_TOTAL_RAW_BYTES = 220_000;
export const GROQ_VISION_PREFLIGHT_TIERS: ReadonlyArray<readonly [number, number]> = [
	[720, 65],
	[600, 56],
	[480, 48],
	[384, 40],
	[320, 34],
];
export const VISION_413_RETRY_TIERS: ReadonlyArray<readonly [number, number]> = [
	[560, 55],
	[420, 45],
	[300, 36],
];

function decodeImageDataUrl(imageBase64: string): {
	readonly cleanUrl: string;
	readonly buffer: Buffer;
} {
	const cleanUrl = stripImageDataUrlMetadata(imageBase64);
	const base64Data = cleanUrl.replace(/^data:image\/[^;]+;base64,/i, "");
	return {
		cleanUrl,
		buffer: Buffer.from(base64Data, "base64"),
	};
}

/**
 * Applies dental visio-graph enhancement: CLAHE contrast equalization and unsharp mask,
 * with strict decompression-bomb pixel ceiling (`MAX_VISION_INPUT_PIXELS`).
 */
export async function enhanceVisioGraphImage(
	imageBase64: string,
): Promise<string> {
	const { cleanUrl: metadataCleanUrl, buffer: rawBuffer } = decodeImageDataUrl(imageBase64);
	try {
		const { buffer: piiRedactedBuffer } = await redactPixelPiiBuffer(rawBuffer);
		const enhancedBuffer = await sharp(piiRedactedBuffer, {
			limitInputPixels: MAX_VISION_INPUT_PIXELS,
		})
			.resize({
				width: 1000,
				height: 1000,
				fit: "inside",
				withoutEnlargement: true,
			})
			.clahe({ width: 8, height: 8, maxSlope: 2.0 })
			.sharpen({ sigma: 3.0 })
			.jpeg({ quality: 85 })
			.toBuffer();

		return `data:image/jpeg;base64,${enhancedBuffer.toString("base64")}`;
	} catch (err) {
		logger.warn(
			{ err: safeLogError(err) },
			"Image enhancement with sharp failed, falling back to original image",
		);
		return metadataCleanUrl;
	}
}

/**
 * Pre-flight step-down JPEG compression/resize to fit a single image strictly inside `maxBytes`
 * (e.g. <= 220 KB for Groq Vision `llama-4-scout`), guarded against decompression bombs.
 */
export async function compressDataUrlForByteBudget(
	imageDataUrl: string,
	maxBytes = GROQ_VISION_MAX_TOTAL_RAW_BYTES,
	tiers: ReadonlyArray<readonly [number, number]> = GROQ_VISION_PREFLIGHT_TIERS,
	forceNextTier = false,
): Promise<{
	readonly dataUrl: string;
	readonly byteLength: number;
	readonly compressed: boolean;
}> {
	const { cleanUrl, buffer: rawBuffer } = decodeImageDataUrl(imageDataUrl);
	if (!forceNextTier && rawBuffer.byteLength <= maxBytes) {
		return {
			dataUrl: cleanUrl,
			byteLength: rawBuffer.byteLength,
			compressed: false,
		};
	}

	let bestBuffer = rawBuffer;
	let compressed = false;

	try {
		for (const [maxDim, quality] of tiers) {
			if (!forceNextTier && bestBuffer.byteLength <= maxBytes) {
				break;
			}
			const candidate = await sharp(rawBuffer, {
				limitInputPixels: MAX_VISION_INPUT_PIXELS,
			})
				.resize({
					width: maxDim,
					height: maxDim,
					fit: "inside",
					withoutEnlargement: true,
				})
				.jpeg({ quality, mozjpeg: false })
				.toBuffer();

			if (candidate.byteLength < bestBuffer.byteLength) {
				bestBuffer = candidate;
				compressed = true;
			}
			if (bestBuffer.byteLength <= maxBytes) {
				break;
			}
			if (forceNextTier && compressed && bestBuffer.byteLength <= Math.floor(rawBuffer.byteLength * 0.92)) {
				break;
			}
		}

		// Emergency final pass for extremely dense images still above budget
		if (bestBuffer.byteLength > maxBytes) {
			const emergency = await sharp(rawBuffer, {
				limitInputPixels: MAX_VISION_INPUT_PIXELS,
			})
				.resize({
					width: 256,
					height: 256,
					fit: "inside",
					withoutEnlargement: true,
				})
				.jpeg({ quality: 28 })
				.toBuffer();
			if (emergency.byteLength < bestBuffer.byteLength) {
				bestBuffer = emergency;
				compressed = true;
			}
		}
	} catch (err) {
		logger.warn(
			{ err: safeLogError(err), maxBytes, rawBytes: rawBuffer.byteLength },
			"Pre-flight vision byte-budget compression failed; preserving metadata-cleaned image",
		);
		return {
			dataUrl: cleanUrl,
			byteLength: rawBuffer.byteLength,
			compressed: false,
		};
	}

	return {
		dataUrl: compressed
			? `data:image/jpeg;base64,${bestBuffer.toString("base64")}`
			: cleanUrl,
		byteLength: bestBuffer.byteLength,
		compressed,
	};
}

/**
 * Compresses a batch of one or more images so their combined decoded byte size stays <= `maxTotalBytes`.
 */
export async function compressImageBatchForByteBudget(
	imageDataUrls: readonly string[],
	maxTotalBytes = GROQ_VISION_MAX_TOTAL_RAW_BYTES,
	tiers: ReadonlyArray<readonly [number, number]> = GROQ_VISION_PREFLIGHT_TIERS,
	forceNextTier = false,
): Promise<{
	readonly dataUrls: string[];
	readonly totalBytes: number;
	readonly compressed: boolean;
}> {
	if (imageDataUrls.length === 0) {
		return { dataUrls: [], totalBytes: 0, compressed: false };
	}
	const perFrameBudget = Math.max(
		20_000,
		Math.floor(maxTotalBytes / imageDataUrls.length),
	);
	const outUrls: string[] = [];
	let totalBytes = 0;
	let anyCompressed = false;

	for (const url of imageDataUrls) {
		const res = await compressDataUrlForByteBudget(
			url,
			perFrameBudget,
			tiers,
			forceNextTier,
		);
		outUrls.push(res.dataUrl);
		totalBytes += res.byteLength;
		if (res.compressed) anyCompressed = true;
	}

	return {
		dataUrls: outUrls,
		totalBytes,
		compressed: anyCompressed,
	};
}

/**
 * Converts a buffer into a data URL with MIME type.
 */
export function bufferToDataUrl(
	buffer: Buffer,
	mimeType = "image/png",
): string {
	const base64Data = buffer.toString("base64");
	const normalizedMime = mimeType || "image/png";
	return `data:${normalizedMime};base64,${base64Data}`;
}
