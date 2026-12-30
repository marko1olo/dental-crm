/**
 * pdfExtractor/pdfExtractorTypes.ts — Layer 0 pure constants, contracts, option normalization,
 * and Russian user-facing error builders for embedded PDF image extraction.
 * Zero runtime dependencies on sibling modules (DAG root).
 */

export const PDF_DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
export const PDF_DEFAULT_MAX_IMAGES = 64;
export const PDF_DEFAULT_MAX_TOTAL_EXTRACTED_BYTES = 64 * 1024 * 1024;
export const PDF_HEADER_SCAN_LIMIT = 1024;
export const PDF_MAX_DICT_SCAN_BYTES = 65536;
export const PDF_MAX_UNCLOSED_DICT_SCAN_BYTES = 4 * 1024 * 1024;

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

export interface FlateDecodeParms {
	readonly predictor: number;
	readonly colors: number | null;
	readonly bitsPerComponent: number | null;
	readonly columns: number | null;
}

export interface NormalizedPdfExtractionLimits {
	readonly maxBytes: number;
	readonly maxImages: number;
	readonly maxTotalExtractedBytes: number;
	readonly maxDecompressedBytesPerImage: number;
	readonly convertRgbToGray: boolean;
}

export const UNSUPPORTED_COLORSPACES: ReadonlySet<string> = new Set([
	"DeviceCMYK",
	"Separation",
	"DeviceN",
	"Indexed",
	"Pattern",
	"Lab",
]);

function resolvePositiveLimit(value: number | undefined, fallback: number, floor: boolean): number {
	if (value !== undefined && Number.isFinite(value) && value > 0) {
		return floor ? Math.floor(value) : value;
	}
	return fallback;
}

export function resolvePdfExtractionLimits(
	options: PdfExtractionOptions,
): NormalizedPdfExtractionLimits {
	const maxBytes = resolvePositiveLimit(options.maxBytes, PDF_DEFAULT_MAX_BYTES, false);
	const maxImages = resolvePositiveLimit(options.maxImages, PDF_DEFAULT_MAX_IMAGES, true);
	const maxTotalExtractedBytes = resolvePositiveLimit(
		options.maxTotalExtractedBytes,
		PDF_DEFAULT_MAX_TOTAL_EXTRACTED_BYTES,
		false,
	);
	const maxDecompressedBytesPerImage = resolvePositiveLimit(
		options.maxDecompressedBytesPerImage,
		maxTotalExtractedBytes,
		true,
	);
	return {
		maxBytes,
		maxImages,
		maxTotalExtractedBytes,
		maxDecompressedBytesPerImage,
		convertRgbToGray: options.convertRgbToGray === true,
	};
}

export function buildPdfTooLargeResult(maxBytes: number): PdfImageExtractionResult {
	const maxMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
	return {
		ok: false,
		code: "PDF_TOO_LARGE",
		titleRu: "Файл PDF слишком большой для открытия.",
		hintRu: `Максимальный размер файла — ${maxMb} МБ. Сохраните нужный снимок отдельной картинкой.`,
		skippedImages: [],
	};
}

export function buildNotAPdfResult(): PdfImageExtractionResult {
	return {
		ok: false,
		code: "NOT_A_PDF",
		titleRu: "Выбранный файл не является документом PDF.",
		hintRu: "Выберите файл PDF, DICOM или обычный снимок PNG/JPEG.",
		skippedImages: [],
	};
}

export function buildPdfEncryptedResult(pdfVersion: string): PdfImageExtractionResult {
	return {
		ok: false,
		code: "PDF_ENCRYPTED",
		titleRu: "Файл защищён паролем: снимки из него не достать.",
		hintRu: "Снимите пароль или сохраните снимок из PDF отдельной картинкой PNG или JPEG.",
		pdfVersion,
		skippedImages: [],
	};
}

export function buildExtractionLimitResult(
	pdfVersion: string,
	skippedImages: readonly SkippedPdfImage[],
	titleRu = "Снимки в PDF занимают слишком много памяти.",
): PdfImageExtractionResult {
	return {
		ok: false,
		code: "EXTRACTION_LIMIT_EXCEEDED",
		titleRu,
		hintRu: "Сохраните нужную страницу отдельно и повторите загрузку.",
		pdfVersion,
		skippedImages,
	};
}

export function classifyPdfExtractionFailure(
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
