import sharp from "sharp";
import type { PixelPiiRedactionResult } from "@dental/shared";
import { stripBinaryPiiMetadata } from "../privacy/index.js";

const TOP_HEADER_FRACTION = 0.07;
const BOTTOM_FOOTER_FRACTION = 0.06;

export interface RedactPixelPiiOptions {
	readonly topFraction?: number | undefined;
	readonly bottomFraction?: number | undefined;
}

export interface RedactedPixelOutput {
	readonly buffer: Buffer;
	readonly result: PixelPiiRedactionResult;
}

/**
 * Проверяет, содержит ли верхняя (7%) или нижняя (6%) служебная полоса снимка
 * высококонтрастные пиксели (впечатанное ФИО, дата рождения, номер карты).
 */
export async function inspectBufferForResidualHeaderSignal(
	buffer: Buffer,
	options: RedactPixelPiiOptions = {},
): Promise<{
	readonly residualHeaderSignal: boolean;
	readonly topStripHeightPx: number;
	readonly bottomStripHeightPx: number;
}> {
	const topFraction = options.topFraction ?? TOP_HEADER_FRACTION;
	const bottomFraction = options.bottomFraction ?? BOTTOM_FOOTER_FRACTION;
	const { data, info } = await sharp(buffer)
		.greyscale()
		.raw()
		.toBuffer({ resolveWithObject: true });

	const width = info.width;
	const height = info.height;
	const topStripHeightPx = Math.max(1, Math.round(height * topFraction));
	const bottomStripHeightPx = Math.max(1, Math.round(height * bottomFraction));

	if (width <= 0 || height <= 0) {
		return {
			residualHeaderSignal: false,
			topStripHeightPx: 0,
			bottomStripHeightPx: 0,
		};
	}

	const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

	const checkStripRange = (yStart: number, yEnd: number): boolean => {
		let minVal = 255;
		let maxVal = 0;
		let brightCount = 0;
		const total = Math.max(1, (yEnd - yStart) * width);
		for (let y = yStart; y < yEnd; y++) {
			const rowOffset = y * width;
			for (let x = 0; x < width; x++) {
				const px = pixels[rowOffset + x] ?? 0;
				if (px < minVal) minVal = px;
				if (px > maxVal) maxVal = px;
				if (px > 16) brightCount += 1;
			}
		}
		const contrastSpan = maxVal - minVal;
		return contrastSpan > 40 && brightCount / total > 0.002;
	};

	const topDirty = checkStripRange(0, Math.min(height, topStripHeightPx));
	const bottomStart = Math.max(0, height - bottomStripHeightPx);
	const bottomDirty = checkStripRange(bottomStart, height);

	return {
		residualHeaderSignal: topDirty || bottomDirty,
		topStripHeightPx,
		bottomStripHeightPx,
	};
}

/**
 * Очищает бинарные метаданные (EXIF / XMP / PNG tEXt) и закрашивает
 * верхнюю (7%) и нижнюю (6%) полосы рентгеновского/фото кадра, где рентген-аппараты
 * вжигают ФИО пациента, дату рождения и название клиники до отправки во внешний анализ.
 */
export async function redactPixelPiiBuffer(
	rawBuffer: Buffer,
	options: RedactPixelPiiOptions = {},
): Promise<RedactedPixelOutput> {
	const topFraction = options.topFraction ?? TOP_HEADER_FRACTION;
	const bottomFraction = options.bottomFraction ?? BOTTOM_FOOTER_FRACTION;

	const { buffer: metadataCleanBuffer } = stripBinaryPiiMetadata(rawBuffer);
	const meta = await sharp(metadataCleanBuffer).metadata();
	const width = meta.width ?? 0;
	const height = meta.height ?? 0;

	if (width < 16 || height < 24) {
		const cleanSmall = await sharp(metadataCleanBuffer).png().toBuffer();
		return {
			buffer: cleanSmall,
			result: {
				redacted: false,
				topStripHeightPx: 0,
				bottomStripHeightPx: 0,
				metadataStripped: true,
				residualHeaderSignal: false,
			},
		};
	}

	const topStripHeightPx = Math.max(2, Math.round(height * topFraction));
	const bottomStripHeightPx = Math.max(2, Math.round(height * bottomFraction));

	const topMask = await sharp({
		create: {
			width,
			height: topStripHeightPx,
			channels: 4,
			background: { r: 0, g: 0, b: 0, alpha: 1 },
		},
	})
		.png()
		.toBuffer();

	const bottomMask = await sharp({
		create: {
			width,
			height: bottomStripHeightPx,
			channels: 4,
			background: { r: 0, g: 0, b: 0, alpha: 1 },
		},
	})
		.png()
		.toBuffer();

	const redactedBuffer = await sharp(metadataCleanBuffer)
		.composite([
			{ input: topMask, top: 0, left: 0 },
			{ input: bottomMask, top: Math.max(0, height - bottomStripHeightPx), left: 0 },
		])
		.png()
		.toBuffer();

	const check = await inspectBufferForResidualHeaderSignal(redactedBuffer, {
		topFraction,
		bottomFraction,
	});

	return {
		buffer: redactedBuffer,
		result: {
			redacted: true,
			topStripHeightPx,
			bottomStripHeightPx,
			metadataStripped: true,
			residualHeaderSignal: check.residualHeaderSignal,
		},
	};
}

/**
 * Data-URL обёртка для пайплайна визиографа: удаляет метаданные и впечатанные заголовки ПДн.
 */
export async function redactPixelPiiDataUrl(imageDataUrl: string): Promise<string> {
	const commaIdx = imageDataUrl.indexOf(",");
	const base64Data =
		imageDataUrl.startsWith("data:") && commaIdx > 0
			? imageDataUrl.slice(commaIdx + 1)
			: imageDataUrl;
	const rawBuffer = Buffer.from(base64Data, "base64");
	const { buffer } = await redactPixelPiiBuffer(rawBuffer);
	return `data:image/png;base64,${buffer.toString("base64")}`;
}
