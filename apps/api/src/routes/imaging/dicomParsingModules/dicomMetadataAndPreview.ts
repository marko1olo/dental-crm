// SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)

import {
	createDicomOverlayPlaneTracker,
	decodeStoredSampleValue,
	isDicomOverlayGroup,
	resolveEffectiveBitsMask,
} from "@dental/shared";
import {
	dicomMetadataTags,
	type DicomHeaderMetadata,
	type DicomPixelSpacingSource,
} from "../imagingConstants.js";
import {
	normalizeDicomUid,
	normalizeModality,
	parseInstanceNumber,
} from "../manifestParser.js";
import {
	cleanDicomText,
	normalizeDicomDate,
	parseDicomPixelSpacing,
	parseDicomUnsignedInt,
	readDicomDsNumber,
	readDicomUs,
	walkDicomTags,
} from "./dicomTagCoreReader.js";

const PIXEL_SPACING_PRIORITY: Readonly<Record<DicomPixelSpacingSource, number>> = {
	fallback_default: 0,
	nominal_scanned_pixel_spacing: 1,
	imager_pixel_spacing: 2,
	pixel_spacing: 3,
};

const DEFAULT_FALLBACK_PIXEL_SPACING: [number, number] = [1.0, 1.0];

const MISSING_PIXEL_SPACING_WARNING =
	"Шаг пикселя не указан в метаданных снимка; принято значение по умолчанию 1.0 мм — размеры могут быть неточными.";

function spacingSourceForTag(tagKey: string): DicomPixelSpacingSource | null {
	if (tagKey === "00280030") return "pixel_spacing";
	if (tagKey === "00181164") return "imager_pixel_spacing";
	if (tagKey === "00182010") return "nominal_scanned_pixel_spacing";
	return null;
}

function shouldReplaceSpacing(
	currentSource: DicomPixelSpacingSource | undefined,
	nextSource: DicomPixelSpacingSource,
): boolean {
	if (!currentSource) return true;
	return PIXEL_SPACING_PRIORITY[nextSource] >= PIXEL_SPACING_PRIORITY[currentSource];
}

/**
 * Reads PixelPaddingValue (0028,0120) as signed int16 ('h') when PixelRepresentation === 1,
 * otherwise as unsigned uint16 ('H'), respecting DICOM endianness.
 */
export function readDicomPixelPaddingValue(
	buffer: Buffer,
	pixelRepresentation: number | null,
	bigEndian: boolean,
): number | null {
	if (buffer.length < 2) return null;
	if (pixelRepresentation === 1) {
		return bigEndian ? buffer.readInt16BE(0) : buffer.readInt16LE(0);
	}
	return bigEndian ? buffer.readUInt16BE(0) : buffer.readUInt16LE(0);
}

export function emptyDicomHeaderMetadata(
	warnings: string[] = [],
): DicomHeaderMetadata {
	return {
		patientName: null,
		modality: null,
		studyInstanceUid: null,
		seriesInstanceUid: null,
		sopInstanceUid: null,
		studyDescription: null,
		seriesDescription: null,
		instanceNumber: null,
		imageRows: null,
		imageColumns: null,
		bitsAllocated: null,
		samplesPerPixel: null,
		estimatedPixelBytes: null,
		capturedAt: null,
		tagsRead: 0,
		transferSyntaxUid: null,
		specificCharacterSet: null,
		pixelSpacing: null,
		pixelSpacingSource: undefined,
		spacingFallbackUsed: false,
		pixelPaddingValue: null,
		sliceThickness: null,
		warnings,
	};
}

export function updateDicomEstimatedPixelBytes(metadata: DicomHeaderMetadata) {
	if (
		!metadata.imageRows ||
		!metadata.imageColumns ||
		!metadata.bitsAllocated
	) {
		metadata.estimatedPixelBytes = null;
		return;
	}
	const samples = metadata.samplesPerPixel ?? 1;
	const bytesPerSample = Math.max(1, Math.ceil(metadata.bitsAllocated / 8));
	metadata.estimatedPixelBytes =
		metadata.imageRows * metadata.imageColumns * samples * bytesPerSample;
}

export function assignDicomHeaderValue(
	metadata: DicomHeaderMetadata,
	tagKey: string,
	valueBuffer: Buffer,
	specificCharacterSet?: string | null,
) {
	if (tagKey === "00080005") {
		const rawCharset = valueBuffer
			.toString("latin1")
			.replace(/\0/g, "")
			.trim();
		metadata.specificCharacterSet = rawCharset || null;
		return;
	}

	const spacingSource = spacingSourceForTag(tagKey);
	if (spacingSource) {
		const spacing = parseDicomPixelSpacing(valueBuffer);
		if (spacing && shouldReplaceSpacing(metadata.pixelSpacingSource, spacingSource)) {
			metadata.pixelSpacing = spacing;
			metadata.pixelSpacingSource = spacingSource;
			metadata.spacingFallbackUsed = false;
		}
		return;
	}

	if (tagKey === "00280010")
		metadata.imageRows = parseDicomUnsignedInt(valueBuffer);
	else if (tagKey === "00280011")
		metadata.imageColumns = parseDicomUnsignedInt(valueBuffer);
	else if (tagKey === "00280100")
		metadata.bitsAllocated = parseDicomUnsignedInt(valueBuffer);
	else if (tagKey === "00280002")
		metadata.samplesPerPixel = parseDicomUnsignedInt(valueBuffer);
	else if (tagKey === "00180050") {
		const text = cleanDicomText(valueBuffer);
		if (text) {
			const num = Number.parseFloat(text.split(/[\\/]/)[0]?.trim() ?? "");
			if (Number.isFinite(num)) {
				metadata.sliceThickness = num;
			}
		}
	} else {
		const value = cleanDicomText(
			valueBuffer,
			specificCharacterSet ?? metadata.specificCharacterSet,
		);
		if (value) {
			if (tagKey === "00100010") metadata.patientName = value;
			else if (tagKey === "00080060")
				metadata.modality = normalizeModality(value);
			else if (tagKey === "0020000d")
				metadata.studyInstanceUid = normalizeDicomUid(value);
			else if (tagKey === "0020000e")
				metadata.seriesInstanceUid = normalizeDicomUid(value);
			else if (tagKey === "00080018")
				metadata.sopInstanceUid = normalizeDicomUid(value);
			else if (tagKey === "00081030") metadata.studyDescription = value;
			else if (tagKey === "0008103e") metadata.seriesDescription = value;
			else if (tagKey === "00200013")
				metadata.instanceNumber = parseInstanceNumber(value);
			else if (
				tagKey === "00080022" ||
				(tagKey === "00080020" && !metadata.capturedAt)
			) {
				metadata.capturedAt = normalizeDicomDate(value);
			}
		}
	}
	updateDicomEstimatedPixelBytes(metadata);
}

export function parseDicomHeader(buffer: Buffer): DicomHeaderMetadata {
	if (buffer.length < 12)
		return emptyDicomHeaderMetadata([
			"Заголовок снимка слишком короткий для разбора.",
		]);

	const metadata = emptyDicomHeaderMetadata();
	let pixelRepresentation: number | null = null;
	const pixelPaddingState: { value: Buffer | null; bigEndian: boolean } = {
		value: null,
		bigEndian: false,
	};

	walkDicomTags(
		buffer,
		{
			maxIterations: 4096,
			onIndefiniteLength: "break_with_warning",
			onIndefiniteWarning: (tagKey) => {
				metadata.warnings.push(
					`Элемент метаданных снимка ${tagKey} с неопределенной длиной пропущен.`,
				);
			},
			onTransferSyntax: ({ transferSyntaxUid, bigEndian }) => {
				metadata.transferSyntaxUid = transferSyntaxUid;
				if (bigEndian) {
					metadata.warnings.push(
						"Обнаружен big-endian transfer syntax; предпросмотр метаданных выполнен в best-effort режиме.",
					);
				}
			},
		},
		({ tagKey, value, bigEndian }) => {
			if (!dicomMetadataTags.has(tagKey)) return;
			if (tagKey === "00280103") {
				pixelRepresentation = readDicomUs(value, bigEndian);
				metadata.tagsRead += 1;
				return;
			}
			if (tagKey === "00280120") {
				pixelPaddingState.value = value;
				pixelPaddingState.bigEndian = bigEndian;
				metadata.tagsRead += 1;
				return;
			}
			assignDicomHeaderValue(metadata, tagKey, value, metadata.specificCharacterSet);
			metadata.tagsRead += 1;
		},
	);

	if (pixelPaddingState.value !== null) {
		metadata.pixelPaddingValue = readDicomPixelPaddingValue(
			pixelPaddingState.value,
			pixelRepresentation,
			pixelPaddingState.bigEndian,
		);
	}

	if (!metadata.pixelSpacing) {
		metadata.pixelSpacingSource = "fallback_default";
		metadata.spacingFallbackUsed = true;
	}

	if (!metadata.tagsRead)
		metadata.warnings.push(
			"В доступной части заголовка не найдены известные метаданные снимка.",
		);
	return metadata;
}

export type DicomFirstFramePixelParse = {
	status: "ready" | "unsupported";
	transferSyntaxUid: string | null;
	photometricInterpretation: string | null;
	sourceWidth: number | null;
	sourceHeight: number | null;
	bitsAllocated: number | null;
	bitsStored: number | null;
	pixelRepresentation: number | null;
	windowCenter: number | null;
	windowWidth: number | null;
	pixelSpacing?: [number, number] | null | undefined;
	pixelSpacingSource?: DicomPixelSpacingSource | undefined;
	spacingFallbackUsed?: boolean | undefined;
	pixelPaddingValue?: number | null | undefined;
	sliceThickness?: number | null | undefined;
	imageDataUrl: string | null;
	width: number | null;
	height: number | null;
	previewGrayRange?: number;
	previewGrayMean?: number;
	warnings: string[];
	nextAction: string;
};

export interface DicomImageMetadata {
	explicitVr: boolean;
	bigEndian: boolean;
	transferSyntaxUid: string | null;
	photometricInterpretation: string | null;
	rows: number | null;
	columns: number | null;
	bitsAllocated: number | null;
	bitsStored: number | null;
	highBit: number | null;
	pixelRepresentation: number | null;
	samplesPerPixel: number | null;
	windowCenter: number | null;
	windowWidth: number | null;
	rescaleIntercept: number;
	rescaleSlope: number;
	pixelSpacing?: [number, number] | null | undefined;
	pixelSpacingSource?: DicomPixelSpacingSource | undefined;
	spacingFallbackUsed?: boolean | undefined;
	pixelPaddingValue?: number | null | undefined;
	sliceThickness?: number | null | undefined;
	hasEmbeddedOverlay?: boolean | undefined;
	pixelDataOffset: number;
	pixelDataLength: number;
	warnings: string[];
	isCompressed?: boolean;
}

export function extractDicomMetadata(
	buffer: Buffer,
	warnings: string[],
): DicomImageMetadata | null {
	let photometricInterpretation: string | null = null;
	let rows: number | null = null;
	let columns: number | null = null;
	let bitsAllocated: number | null = null;
	let bitsStored: number | null = null;
	let highBit: number | null = null;
	let pixelRepresentation: number | null = null;
	let samplesPerPixel: number | null = null;
	let windowCenter: number | null = null;
	let windowWidth: number | null = null;
	let pixelSpacing: [number, number] | null = null;
	let pixelSpacingSource: DicomPixelSpacingSource | undefined;
	const pixelPaddingState: { value: Buffer | null; bigEndian: boolean } = {
		value: null,
		bigEndian: false,
	};
	const overlayTracker = createDicomOverlayPlaneTracker();
	let sliceThickness: number | null = null;
	let rescaleIntercept = 0;
	let rescaleSlope = 1;
	let pixelDataOffset = -1;
	let pixelDataLength = 0;
	let isCompressed = false;

	const syntaxState = walkDicomTags(
		buffer,
		{
			maxIterations: 100_000,
			onIndefiniteLength: "break_with_warning",
			onIndefiniteWarning: (tagKey) => {
				warnings.push(
					`Элемент метаданных снимка ${tagKey} с неопределенной длиной пропущен.`,
				);
			},
			onPixelData: (pixel) => {
				if (pixel.indefinite) {
					isCompressed = true;
				} else {
					pixelDataOffset = pixel.valueOffset;
					pixelDataLength = pixel.valueLength;
				}
			},
		},
		({ tagKey, value, bigEndian }) => {
			if (tagKey === "00280002") samplesPerPixel = readDicomUs(value, bigEndian);
			else if (tagKey === "00280004")
				photometricInterpretation = cleanDicomText(value)?.toUpperCase() ?? null;
			else if (tagKey === "00280010") rows = readDicomUs(value, bigEndian);
			else if (tagKey === "00280011") columns = readDicomUs(value, bigEndian);
			else if (tagKey === "00280100")
				bitsAllocated = readDicomUs(value, bigEndian);
			else if (tagKey === "00280101") bitsStored = readDicomUs(value, bigEndian);
			else if (tagKey === "00280102") highBit = readDicomUs(value, bigEndian);
			else if (tagKey === "00280103")
				pixelRepresentation = readDicomUs(value, bigEndian);
			else if (tagKey === "00280120") {
				pixelPaddingState.value = value;
				pixelPaddingState.bigEndian = bigEndian;
			}
			else if (tagKey === "00281050") windowCenter = readDicomDsNumber(value);
			else if (tagKey === "00281051") windowWidth = readDicomDsNumber(value);
			else if (tagKey === "00281052")
				rescaleIntercept = readDicomDsNumber(value) ?? 0;
			else if (tagKey === "00281053") {
				const parsedSlope = readDicomDsNumber(value);
				if (parsedSlope !== null && parsedSlope > 0) rescaleSlope = parsedSlope;
			}
			else if (tagKey === "00180050") {
				sliceThickness = readDicomDsNumber(value);
			} else if (tagKey.length === 8 && tagKey.startsWith("60")) {
				const group = Number.parseInt(tagKey.slice(0, 4), 16);
				if (isDicomOverlayGroup(group)) {
					const element = Number.parseInt(tagKey.slice(4, 8), 16);
					if (element === 0x0100 || element === 0x0102) {
						overlayTracker.recordTagValue(
							group,
							element,
							readDicomUs(value, bigEndian),
							false,
							bitsAllocated ?? 16,
						);
					} else if (element === 0x3000) {
						overlayTracker.recordTagValue(
							group,
							element,
							null,
							value.length > 0,
							bitsAllocated ?? 16,
						);
					}
				}
			} else {
				const spacingSource = spacingSourceForTag(tagKey);
				if (spacingSource) {
					const spacing = parseDicomPixelSpacing(value);
					if (spacing && shouldReplaceSpacing(pixelSpacingSource, spacingSource)) {
						pixelSpacing = spacing;
						pixelSpacingSource = spacingSource;
					}
				}
			}
		},
	);

	const pixelPaddingValue =
		pixelPaddingState.value !== null
			? readDicomPixelPaddingValue(
					pixelPaddingState.value,
					pixelRepresentation,
					pixelPaddingState.bigEndian,
				)
			: null;

	const safeAlloc = bitsAllocated === 8 ? 8 : 16;
	const safeStored =
		bitsStored !== null && bitsStored > 0 && bitsStored <= safeAlloc
			? bitsStored
			: safeAlloc;
	const hasEmbeddedOverlay = overlayTracker.hasEmbeddedOverlay(
		safeStored,
		safeAlloc,
	);

	const spacingFallbackUsed = !pixelSpacing;
	if (spacingFallbackUsed) {
		pixelSpacing = [...DEFAULT_FALLBACK_PIXEL_SPACING];
		pixelSpacingSource = "fallback_default";
		warnings.push(MISSING_PIXEL_SPACING_WARNING);
	}

	return {
		explicitVr: syntaxState.explicitVr,
		bigEndian: syntaxState.bigEndian,
		transferSyntaxUid: syntaxState.transferSyntaxUid,
		photometricInterpretation,
		rows,
		columns,
		bitsAllocated,
		bitsStored,
		highBit,
		pixelRepresentation,
		samplesPerPixel,
		windowCenter,
		windowWidth,
		rescaleIntercept,
		rescaleSlope,
		pixelSpacing,
		pixelSpacingSource,
		spacingFallbackUsed,
		pixelPaddingValue,
		sliceThickness,
		hasEmbeddedOverlay,
		pixelDataOffset: isCompressed ? -1 : pixelDataOffset,
		pixelDataLength: isCompressed ? 0 : pixelDataLength,
		warnings,
		...(isCompressed ? { isCompressed: true } : {}),
	};
}

export function buildUnsupportedDicomResponse(
	metadata: DicomImageMetadata,
	message: string,
	nextAction: string,
): DicomFirstFramePixelParse {
	return {
		status: "unsupported",
		transferSyntaxUid: metadata.transferSyntaxUid,
		photometricInterpretation: metadata.photometricInterpretation,
		sourceWidth: metadata.columns,
		sourceHeight: metadata.rows,
		bitsAllocated: metadata.bitsAllocated,
		bitsStored: metadata.bitsStored,
		pixelRepresentation: metadata.pixelRepresentation,
		windowCenter: metadata.windowCenter,
		windowWidth: metadata.windowWidth,
		pixelSpacing: metadata.pixelSpacing ?? null,
		pixelSpacingSource: metadata.pixelSpacingSource,
		spacingFallbackUsed: metadata.spacingFallbackUsed,
		pixelPaddingValue: metadata.pixelPaddingValue ?? null,
		sliceThickness: metadata.sliceThickness ?? null,
		imageDataUrl: null,
		width: null,
		height: null,
		warnings: [...metadata.warnings, message],
		nextAction,
	};
}

export function buildDicomPreviewRgba(
	width: number,
	height: number,
	r: number,
	c: number,
	invert: boolean,
	sampleValue: (index: number) => number,
	renderCenter: number,
	renderWindow: number,
): { rgba: Buffer; grayMin: number; grayMax: number; grayMean: number } {
	const lower = renderCenter - renderWindow / 2;
	const upper = renderCenter + renderWindow / 2;
	const rendered = Buffer.alloc(width * height * 4);
	let grayMin = 255;
	let grayMax = 0;
	let graySum = 0;

	for (let y = 0; y < height; y += 1) {
		const sourceY = Math.min(r - 1, Math.floor((y / height) * r));
		for (let x = 0; x < width; x += 1) {
			const sourceX = Math.min(c - 1, Math.floor((x / width) * c));
			const pixelValue = sampleValue(sourceY * c + sourceX);
			const clamped = Math.max(
				0,
				Math.min(1, (pixelValue - lower) / Math.max(1, upper - lower)),
			);
			const gray = invert
				? 255 - Math.round(clamped * 255)
				: Math.round(clamped * 255);
			const targetOffset = (y * width + x) * 4;
			rendered[targetOffset] = gray;
			rendered[targetOffset + 1] = gray;
			rendered[targetOffset + 2] = gray;
			rendered[targetOffset + 3] = 255;
			if (gray < grayMin) grayMin = gray;
			if (gray > grayMax) grayMax = gray;
			graySum += gray;
		}
	}

	return {
		rgba: rendered,
		grayMin,
		grayMax,
		grayMean: graySum / Math.max(1, width * height),
	};
}

export interface DicomPixelSamplerOptions {
	readonly bigEndian?: boolean | undefined;
	readonly highBit?: number | null | undefined;
	readonly hasEmbeddedOverlay?: boolean | undefined;
}

export function createDicomPixelSampler(
	buffer: Buffer,
	pixelDataOffset: number,
	bytesPerPixel: number,
	bitsAllocated: number,
	pixelRepresentation: number | null | undefined,
	rescaleSlope: number,
	rescaleIntercept: number,
	bitsStored?: number | null,
	options?: DicomPixelSamplerOptions,
): (index: number) => number {
	const requiredBytes = bitsAllocated === 16 ? 2 : 1;
	const bufLen = buffer.length;
	const isSigned = pixelRepresentation === 1;
	const isBigEndian = options?.bigEndian === true;
	const stored =
		typeof bitsStored === "number" &&
		Number.isFinite(bitsStored) &&
		bitsStored > 0 &&
		bitsStored <= bitsAllocated
			? bitsStored
			: bitsAllocated;
	const maskParams = resolveEffectiveBitsMask(
		stored,
		isSigned,
		options?.hasEmbeddedOverlay === true,
		bitsAllocated,
		options?.highBit,
	);

	return (index: number) => {
		const offset = pixelDataOffset + index * bytesPerPixel;
		if (offset < 0 || offset + requiredBytes > bufLen) {
			return rescaleIntercept;
		}
		const uval =
			bitsAllocated === 16
				? isBigEndian
					? buffer.readUInt16BE(offset)
					: buffer.readUInt16LE(offset)
				: buffer.readUInt8(offset);
		const raw = decodeStoredSampleValue(uval, maskParams, isSigned);
		return raw * rescaleSlope + rescaleIntercept;
	};
}
