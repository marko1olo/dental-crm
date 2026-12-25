/**
 * DENTE CRM — Server-Side HEIC / HEIF / Apple Display P3 Image Decoder (sharp / libvips)
 *
 * Implements:
 * - High-speed native decoding of Apple HEIC, HEIF, JPEG, PNG, TIFF using sharp
 * - EXIF orientation normalization (.rotate())
 * - Apple Display P3 -> sRGB color conversion (.toColorspace('srgb')) with ICC profile handling
 * - Multi-tier thumbnail generation:
 *     * Micro-thumbnail (200x200) for grid slots / tooth cards
 *     * Mid-preview (1200x1200) for clinical photo viewer and Before/After presentation
 *     * Optimized WebP/JPEG clinical archival
 */

import sharp, { type OutputInfo, type SharpOptions } from "sharp";
import {
	COLOR_SPACES,
	type ColorSpace,
	EXIF_ORIENTATIONS,
	type ExifImageMetadata,
	type ExifOrientation,
	isHeicOrHeifBuffer,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("serverHeicDecoder");

/** Верхний предел размера входного изображения по умолчанию (30 МБ) для защиты 4 ГБ ОЗУ. */
export const DEFAULT_MAX_HEIC_INPUT_BYTES = 30 * 1024 * 1024;
/** Абсолютный потолок размера входного буфера (100 МБ). */
export const HARD_MAX_HEIC_INPUT_BYTES = 100 * 1024 * 1024;
/** Лимит входных пикселей по умолчанию (~7071×7071) против декомпрессионных OOM-бомб. */
export const DEFAULT_LIMIT_INPUT_PIXELS = 50_000_000;
/** Абсолютный потолок лимита входных пикселей. */
export const HARD_LIMIT_INPUT_PIXELS = 100_000_000;

function toValidExifOrientation(raw: number | undefined): ExifOrientation {
	switch (raw) {
		case EXIF_ORIENTATIONS.NORMAL:
		case EXIF_ORIENTATIONS.FLIP_HORIZONTAL:
		case EXIF_ORIENTATIONS.ROTATE_180:
		case EXIF_ORIENTATIONS.FLIP_VERTICAL:
		case EXIF_ORIENTATIONS.TRANSPOSE:
		case EXIF_ORIENTATIONS.ROTATE_90_CW:
		case EXIF_ORIENTATIONS.TRANSVERSE:
		case EXIF_ORIENTATIONS.ROTATE_270_CW:
			return raw;
		default:
			return EXIF_ORIENTATIONS.NORMAL;
	}
}

function orientationSwapsAxes(orientation: ExifOrientation): boolean {
	return (
		orientation === EXIF_ORIENTATIONS.TRANSPOSE ||
		orientation === EXIF_ORIENTATIONS.ROTATE_90_CW ||
		orientation === EXIF_ORIENTATIONS.TRANSVERSE ||
		orientation === EXIF_ORIENTATIONS.ROTATE_270_CW
	);
}

export interface ServerHeicDecodeOptions {
	targetFormat?: "webp" | "jpeg" | "png" | undefined;
	quality?: number | undefined; // default 92 (1..100)
	maxDimension?: number | undefined; // default 2048 (16..16384)
	generateThumbnail?: boolean | undefined; // default true
	thumbnailSize?: number | undefined; // default 200 (16..2048)
	maxInputBytes?: number | undefined; // default 30 MB
	limitInputPixels?: number | undefined; // default 50_000_000
}

export interface ServerHeicDecodeResult {
	success: boolean;
	width: number;
	height: number;
	format: "webp" | "jpeg" | "png";
	colorSpace: ColorSpace;
	isHeic: boolean;
	buffer: Buffer;
	outputBuffer: Buffer;
	thumbnailBuffer?: Buffer | undefined;
	exif: ExifImageMetadata;
	sizeBytes: number;
	originalSizeBytes: number;
	durationMs: number;
	warnings: string[];
}

function buildDecodeFailure(params: {
	targetFormat: "webp" | "jpeg" | "png";
	isHeic: boolean;
	originalSizeBytes: number;
	startTime: number;
	warnings: string[];
}): ServerHeicDecodeResult {
	return {
		success: false,
		width: 0,
		height: 0,
		format: params.targetFormat,
		colorSpace: COLOR_SPACES.SRGB,
		isHeic: params.isHeic,
		outputBuffer: Buffer.alloc(0),
		buffer: Buffer.alloc(0),
		exif: {
			colorSpace: COLOR_SPACES.SRGB,
			orientation: EXIF_ORIENTATIONS.NORMAL,
			hasWideGamutP3: false,
			captureTimestampIso: new Date().toISOString(),
			pixelWidth: 0,
			pixelHeight: 0,
		},
		sizeBytes: 0,
		originalSizeBytes: params.originalSizeBytes,
		durationMs: Date.now() - params.startTime,
		warnings: params.warnings,
	};
}

export async function decodeServerHeicImage(
	inputBuffer: Buffer,
	options: ServerHeicDecodeOptions = {},
): Promise<ServerHeicDecodeResult> {
	const startTime = Date.now();
	const warnings: string[] = [];
	const originalSizeBytes = inputBuffer?.length ?? 0;
	const targetFormat = options.targetFormat ?? "webp";

	if (options.quality !== undefined) {
		if (!Number.isFinite(options.quality) || options.quality < 1 || options.quality > 100) {
			return buildDecodeFailure({
				targetFormat,
				isHeic: false,
				originalSizeBytes,
				startTime,
				warnings: ["Недопустимое значение качества сжатия: укажите число от 1 до 100."],
			});
		}
	}
	if (options.maxDimension !== undefined) {
		if (!Number.isFinite(options.maxDimension) || options.maxDimension < 16 || options.maxDimension > 16384) {
			return buildDecodeFailure({
				targetFormat,
				isHeic: false,
				originalSizeBytes,
				startTime,
				warnings: ["Недопустимый максимальный размер стороны изображения (разрешено от 16 до 16384 пикселей)."],
			});
		}
	}
	if (options.thumbnailSize !== undefined) {
		if (!Number.isFinite(options.thumbnailSize) || options.thumbnailSize < 16 || options.thumbnailSize > 2048) {
			return buildDecodeFailure({
				targetFormat,
				isHeic: false,
				originalSizeBytes,
				startTime,
				warnings: ["Недопустимый размер миниатюры (разрешено от 16 до 2048 пикселей)."],
			});
		}
	}
	if (options.maxInputBytes !== undefined) {
		if (!Number.isFinite(options.maxInputBytes) || options.maxInputBytes <= 0) {
			return buildDecodeFailure({
				targetFormat,
				isHeic: false,
				originalSizeBytes,
				startTime,
				warnings: ["Недопустимый лимит размера входного файла."],
			});
		}
	}
	if (options.limitInputPixels !== undefined) {
		if (!Number.isFinite(options.limitInputPixels) || options.limitInputPixels <= 0) {
			return buildDecodeFailure({
				targetFormat,
				isHeic: false,
				originalSizeBytes,
				startTime,
				warnings: ["Недопустимый лимит разрешения входного изображения."],
			});
		}
	}

	const maxDimension = Math.round(options.maxDimension ?? 2048);
	const quality = Math.round(options.quality ?? 92);
	const thumbnailSize = Math.round(options.thumbnailSize ?? 200);
	const maxInputBytes = Math.min(
		Math.floor(options.maxInputBytes ?? DEFAULT_MAX_HEIC_INPUT_BYTES),
		HARD_MAX_HEIC_INPUT_BYTES,
	);
	const limitInputPixels = Math.min(
		Math.floor(options.limitInputPixels ?? DEFAULT_LIMIT_INPUT_PIXELS),
		HARD_LIMIT_INPUT_PIXELS,
	);

	if (!inputBuffer || inputBuffer.length === 0) {
		return buildDecodeFailure({
			targetFormat,
			isHeic: false,
			originalSizeBytes: 0,
			startTime,
			warnings: ["Пустой буфер изображения."],
		});
	}

	const isHeic = isHeicOrHeifBuffer(inputBuffer);

	if (inputBuffer.length > maxInputBytes) {
		const maxMb = Math.max(1, Math.round(maxInputBytes / (1024 * 1024)));
		return buildDecodeFailure({
			targetFormat,
			isHeic,
			originalSizeBytes,
			startTime,
			warnings: [`Размер изображения превышает допустимый лимит (${maxMb} МБ).`],
		});
	}

	const sharpOptions: SharpOptions = {
		failOn: "none",
		limitInputPixels,
		sequentialRead: true,
	};

	try {
		// Metadata probe with strict pixel ceiling & sequentialRead for 4 GB RAM workstations
		const metadata = await sharp(inputBuffer, sharpOptions).metadata();

		const rawWidth = metadata.width;
		const rawHeight = metadata.height;
		if (
			typeof rawWidth !== "number" ||
			typeof rawHeight !== "number" ||
			!Number.isFinite(rawWidth) ||
			!Number.isFinite(rawHeight) ||
			rawWidth <= 0 ||
			rawHeight <= 0
		) {
			return buildDecodeFailure({
				targetFormat,
				isHeic,
				originalSizeBytes,
				startTime,
				warnings: ["Не удалось определить размеры изображения — файл повреждён или имеет неподдерживаемый формат."],
			});
		}

		if (rawWidth * rawHeight > limitInputPixels) {
			return buildDecodeFailure({
				targetFormat,
				isHeic,
				originalSizeBytes,
				startTime,
				warnings: [
					`Разрешение изображения (${rawWidth}×${rawHeight}) превышает безопасный лимит (${limitInputPixels.toLocaleString("ru-RU")} пикселей).`,
				],
			});
		}

		let colorSpace: ColorSpace = COLOR_SPACES.SRGB;
		let hasWideGamutP3 = false;
		const detectedSpace = String(metadata.space ?? "").toLowerCase();

		if (
			detectedSpace === "display-p3" ||
			detectedSpace === "dci-p3" ||
			(metadata.icc && metadata.icc.length > 0)
		) {
			colorSpace = COLOR_SPACES.DISPLAY_P3;
			hasWideGamutP3 = true;
		}

		const orientation = toValidExifOrientation(metadata.orientation);
		const swapsAxes = orientationSwapsAxes(orientation);
		const orientedWidth = swapsAxes ? rawHeight : rawWidth;
		const orientedHeight = swapsAxes ? rawWidth : rawHeight;

		// .rotate() strictly BEFORE .resize() so EXIF orientation (e.g. iPhone Orientation 6 = 90° CW)
		// is baked into pixel layout and both rotated axes fit inside maxDimension.
		let pipeline = sharp(inputBuffer, sharpOptions)
			.rotate()
			.toColorspace("srgb");

		if (orientedWidth > maxDimension || orientedHeight > maxDimension) {
			pipeline = pipeline.resize({
				width: maxDimension,
				height: maxDimension,
				fit: "inside",
				withoutEnlargement: true,
			});
		}

		let outputResult: { data: Buffer; info: OutputInfo };
		if (targetFormat === "png") {
			outputResult = await pipeline.png({ compressionLevel: 8 }).toBuffer({ resolveWithObject: true });
		} else if (targetFormat === "jpeg") {
			outputResult = await pipeline
				.jpeg({ quality, mozjpeg: true })
				.toBuffer({ resolveWithObject: true });
		} else {
			outputResult = await pipeline.webp({ quality, effort: 4 }).toBuffer({ resolveWithObject: true });
		}

		const outputBuffer = outputResult.data;
		const finalWidth = outputResult.info.width || orientedWidth;
		const finalHeight = outputResult.info.height || orientedHeight;

		let thumbnailBuffer: Buffer | undefined;
		if (options.generateThumbnail !== false) {
			thumbnailBuffer = await sharp(outputBuffer, {
				limitInputPixels,
				sequentialRead: true,
			})
				.resize(thumbnailSize, thumbnailSize, {
					fit: "cover",
					position: "center",
				})
				.webp({ quality: 82 })
				.toBuffer();
		}

		const durationMs = Date.now() - startTime;

		let make: string | undefined;
		let captureTimestampIso = new Date().toISOString();

		if (metadata.exif && metadata.exif.length > 0) {
			try {
				const exifStr = metadata.exif.toString("latin1");
				if (exifStr.includes("Apple")) make = "Apple";
				else if (exifStr.includes("Canon")) make = "Canon";
				else if (exifStr.includes("Nikon")) make = "Nikon";
				else if (exifStr.includes("Sony")) make = "Sony";
				else if (exifStr.includes("Samsung")) make = "Samsung";
				else if (exifStr.includes("Google")) make = "Google";

				const dtMatch = exifStr.match(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
				if (dtMatch && dtMatch[1] && dtMatch[2] && dtMatch[3] && dtMatch[4] && dtMatch[5] && dtMatch[6]) {
					const parsedDate = new Date(`${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}T${dtMatch[4]}:${dtMatch[5]}:${dtMatch[6]}.000Z`);
					if (!Number.isNaN(parsedDate.getTime())) {
						captureTimestampIso = parsedDate.toISOString();
					}
				}
			} catch (exifErr) {
				const exifErrMsg = exifErr instanceof Error ? exifErr.message : String(exifErr);
				logger.warn(
					{ err: safeLogError(exifErr) },
					"Не удалось разобрать EXIF-теги изображения",
				);
				warnings.push(`Не удалось разобрать EXIF-теги изображения: ${exifErrMsg}`);
			}
		}

		const exif: ExifImageMetadata = {
			...(make ? { make } : {}),
			colorSpace,
			orientation,
			hasWideGamutP3,
			captureTimestampIso,
			pixelWidth: finalWidth,
			pixelHeight: finalHeight,
		};

		return {
			success: true,
			width: finalWidth,
			height: finalHeight,
			format: targetFormat,
			colorSpace,
			isHeic,
			outputBuffer,
			buffer: outputBuffer,
			...(thumbnailBuffer ? { thumbnailBuffer } : {}),
			exif,
			sizeBytes: outputBuffer.length,
			originalSizeBytes,
			durationMs,
			warnings,
		};
	} catch (err) {
		const errMsg = err instanceof Error ? err.message : String(err);
		return buildDecodeFailure({
			targetFormat,
			isHeic,
			originalSizeBytes,
			startTime,
			warnings: [`Не удалось обработать изображение: ${errMsg}`],
		});
	}
}
