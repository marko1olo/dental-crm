/**
 * pdfEmbeddedImageExtractor.ts — Thin facade for safe embedded PDF image extraction
 * without external dependencies (4 GB RAM safe).
 *
 * Delegates to cohesive acyclic DAG modules under `./pdfExtractor/`:
 * - `pdfExtractorTypes.ts` (Layer 0: limits, contracts, option normalization, Russian error builders)
 * - `pdfObjectScanner.ts` (Layer 1: zero-copy byte scanner, bounded dict matcher, metadata parsers)
 * - `pdfStreamDecoders.ts` (Layer 2: JPEG/JP2 checks, PNG predictors, BT.601 RGB→Gray, single-alloc PNG)
 * - `pdfImageAssembler.ts` (Layer 3: sync & async extractors reusing `niftiIo/streamDecompress.ts`)
 *
 * 100% export parity with all existing callers.
 */

export {
	PDF_DEFAULT_MAX_BYTES,
	PDF_DEFAULT_MAX_IMAGES,
	PDF_DEFAULT_MAX_TOTAL_EXTRACTED_BYTES,
} from "./pdfExtractor/pdfExtractorTypes";
export type {
	ExtractedPdfImage,
	PdfExtractionErrorCode,
	PdfExtractionOptions,
	PdfImageExtractionResult,
	PdfImageSkipReason,
	SkippedPdfImage,
} from "./pdfExtractor/pdfExtractorTypes";
export { convertRgbBytesToGrayscale } from "./pdfExtractor/pdfStreamDecoders";
export {
	extractEmbeddedImagesFromPdf,
	extractEmbeddedImagesFromPdfAsync,
} from "./pdfExtractor/pdfImageAssembler";
