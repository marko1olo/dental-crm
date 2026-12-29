/**
 * dicomPreviewCacheGenerator.ts — Off-TX <50ms WebP Preview Generator for DICOM & Image Slices (H2-Delta)
 *
 * Strictly executes OUTSIDE PostgreSQL transactions with concurrency = 1 for 5400 RPM HDD compatibility.
 * Generates 256px `thumb.webp` and 1200px `view.webp` and persists paths in a micro-TX.
 */

import fs from "node:fs/promises";
import path from "node:path";
import {
	createDicomOverlayPlaneTracker,
	decodeStoredSampleValue,
	isDicomOverlayGroup,
	resolveEffectiveBitsMask,
} from "@dental/shared";
import dicomParser from "dicom-parser";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { createApiLogger } from "../../observability/index.js";
import { readDicomPixelPaddingValue } from "../../routes/imaging/dicomParsing.js";
import {
	getPacsTenantStorageDir,
	toNormalizedRelativePacsStoragePath,
} from "../imaging/localPacsSanitizer.js";
import { sanitizeDicomUidForPath } from "./ingest/metadataParser.js";

const logger = createApiLogger("dicomPreviewCacheGenerator");

export interface GeneratedPreviewPaths {
	readonly previewThumbPath: string;
	readonly previewViewPath: string;
	readonly generatedAt: Date;
}

// Serial HDD queue (`concurrency = 1`) for low-spec clinic hardware
let previewQueueTail: Promise<void> = Promise.resolve();

export function enqueuePreviewGenerationTask(
	task: () => Promise<void>,
): Promise<void> {
	const next = previewQueueTail.then(task, task);
	previewQueueTail = next.catch((err) => {
		logger.warn(
			{ error: err instanceof Error ? err.message : String(err) },
			"Off-TX preview generation task failed",
		);
	});
	return next;
}

function parseOptionalFirstDs(raw: string | undefined): number | null {
	if (!raw) return null;
	const first = raw.split("\\")[0]?.trim();
	if (!first) return null;
	const parsed = Number.parseFloat(first);
	return Number.isFinite(parsed) ? parsed : null;
}

export function renderDicomGrayscaleToRaw8Bit(
	buffer: Buffer,
): { readonly width: number; readonly height: number; readonly pixels: Buffer } | null {
	try {
		const dataSet = dicomParser.parseDicom(new Uint8Array(buffer));
		const rows = dataSet.uint16("x00280010") ?? 0;
		const cols = dataSet.uint16("x00280011") ?? 0;
		if (rows <= 0 || cols <= 0 || rows > 8192 || cols > 8192 || rows * cols > 16 * 1024 * 1024) {
			return null;
		}
		const pixelElement = dataSet.elements.x7fe00010;
		if (!pixelElement || pixelElement.encapsulatedPixelData) {
			return null;
		}
		const transferSyntaxUid = dataSet.string("x00020010")?.replace(/\0/g, "").trim() ?? "";
		const bigEndian = transferSyntaxUid === "1.2.840.10008.1.2.2";
		const bitsAllocated = dataSet.uint16("x00280100") ?? 16;
		if (bitsAllocated !== 8 && bitsAllocated !== 16) {
			return null;
		}
		const rawBitsStored = dataSet.uint16("x00280101");
		const bitsStored =
			rawBitsStored !== undefined && rawBitsStored > 0 && rawBitsStored <= bitsAllocated
				? rawBitsStored
				: bitsAllocated;
		const highBit = dataSet.uint16("x00280102");
		const pixelRep = dataSet.uint16("x00280103") ?? 0;
		const isSigned = pixelRep === 1;
		const photometric = dataSet.string("x00280004") ?? "MONOCHROME2";
		const invert = photometric.trim().toUpperCase() === "MONOCHROME1";
		const samplesPerPixel = dataSet.uint16("x00280002") ?? 1;
		if (samplesPerPixel !== 1) return null;

		const parsedSlope = parseOptionalFirstDs(dataSet.string("x00281053"));
		const rescaleSlope = parsedSlope !== null && parsedSlope > 0 ? parsedSlope : 1;
		const rescaleIntercept = parseOptionalFirstDs(dataSet.string("x00281052")) ?? 0;
		const windowCenter = parseOptionalFirstDs(dataSet.string("x00281050"));
		const windowWidth = parseOptionalFirstDs(dataSet.string("x00281051"));

		const paddingEl = dataSet.elements.x00280120;
		const pixelPaddingValue =
			paddingEl && paddingEl.length >= 2 && paddingEl.dataOffset + paddingEl.length <= buffer.length
				? readDicomPixelPaddingValue(
						buffer.subarray(paddingEl.dataOffset, paddingEl.dataOffset + paddingEl.length),
						pixelRep,
						bigEndian,
					)
				: null;

		const overlayTracker = createDicomOverlayPlaneTracker();
		for (const tagKey of Object.keys(dataSet.elements)) {
			if (tagKey.length !== 9 || !tagKey.startsWith("x60")) continue;
			const group = Number.parseInt(tagKey.slice(1, 5), 16);
			if (!isDicomOverlayGroup(group)) continue;
			const element = Number.parseInt(tagKey.slice(5, 9), 16);
			if (element === 0x0100 || element === 0x0102) {
				overlayTracker.recordTagValue(
					group,
					element,
					dataSet.uint16(tagKey),
					false,
					bitsAllocated,
				);
			} else if (element === 0x3000) {
				const el = dataSet.elements[tagKey];
				overlayTracker.recordTagValue(
					group,
					element,
					null,
					Boolean(el && el.length > 0),
					bitsAllocated,
				);
			}
		}
		const hasEmbeddedOverlay = overlayTracker.hasEmbeddedOverlay(
			bitsStored,
			bitsAllocated,
		);
		const maskParams = resolveEffectiveBitsMask(
			bitsStored,
			isSigned,
			hasEmbeddedOverlay,
			bitsAllocated,
			highBit,
		);

		const totalPixels = rows * cols;
		const byteStart = pixelElement.dataOffset;
		const bytesPerSample = bitsAllocated === 8 ? 1 : 2;
		if (byteStart + totalPixels * bytesPerSample > buffer.length) {
			return null;
		}

		const out = Buffer.allocUnsafe(totalPixels);
		const hasWindow =
			windowCenter !== null && windowWidth !== null && windowWidth > 1;
		if (
			bytesPerSample === 1 &&
			!hasWindow &&
			!isSigned &&
			bitsStored === 8 &&
			rescaleSlope === 1 &&
			rescaleIntercept === 0 &&
			pixelPaddingValue === null
		) {
			for (let i = 0; i < totalPixels; i += 1) {
				const v = buffer[byteStart + i] ?? 0;
				out[i] = invert ? 255 - v : v;
			}
			return { width: cols, height: rows, pixels: out };
		}

		const readRaw = (index: number): number => {
			const off = byteStart + index * bytesPerSample;
			const uval =
				bytesPerSample === 2
					? bigEndian
						? buffer.readUInt16BE(off)
						: buffer.readUInt16LE(off)
					: buffer.readUInt8(off);
			return decodeStoredSampleValue(uval, maskParams, isSigned);
		};

		let minVal = Number.POSITIVE_INFINITY;
		let maxVal = Number.NEGATIVE_INFINITY;
		for (let i = 0; i < totalPixels; i += 1) {
			const raw = readRaw(i);
			if (pixelPaddingValue !== null && raw === pixelPaddingValue) continue;
			const hu = raw * rescaleSlope + rescaleIntercept;
			if (hu < minVal) minVal = hu;
			if (hu > maxVal) maxVal = hu;
		}
		if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
			const fallback =
				(pixelPaddingValue ?? 0) * rescaleSlope + rescaleIntercept;
			minVal = fallback;
			maxVal = fallback;
		}

		const renderWithBounds = (
			lower: number,
			upper: number,
		): { grayMin: number; grayMax: number; grayMean: number } => {
			const span = Math.max(1, upper - lower);
			let grayMin = 255;
			let grayMax = 0;
			let graySum = 0;
			let counted = 0;
			for (let i = 0; i < totalPixels; i += 1) {
				const raw = readRaw(i);
				if (pixelPaddingValue !== null && raw === pixelPaddingValue) {
					out[i] = invert ? 255 : 0;
					continue;
				}
				const hu = raw * rescaleSlope + rescaleIntercept;
				const norm = Math.max(
					0,
					Math.min(255, Math.round(((hu - lower) * 255) / span)),
				);
				const gray = invert ? 255 - norm : norm;
				out[i] = gray;
				if (gray < grayMin) grayMin = gray;
				if (gray > grayMax) grayMax = gray;
				graySum += gray;
				counted += 1;
			}
			return {
				grayMin: counted > 0 ? grayMin : 0,
				grayMax: counted > 0 ? grayMax : 0,
				grayMean: counted > 0 ? graySum / counted : 0,
			};
		};

		const initialLower = hasWindow ? windowCenter - windowWidth / 2 : minVal;
		const initialUpper = hasWindow ? windowCenter + windowWidth / 2 : maxVal;
		const stats = renderWithBounds(initialLower, initialUpper);
		if (
			hasWindow &&
			maxVal > minVal &&
			(stats.grayMax - stats.grayMin < 24 ||
				stats.grayMean < 8 ||
				stats.grayMean > 247)
		) {
			renderWithBounds(minVal, maxVal);
		}
		return { width: cols, height: rows, pixels: out };
	} catch (err: unknown) {
		logger.debug(
			{ error: err instanceof Error ? err.message : String(err) },
			"Failed to render uncompressed DICOM grayscale pixels for preview",
		);
		return null;
	}
}

async function decodeToSharpPipeline(
	sourceBuffer: Buffer,
): Promise<ReturnType<typeof sharp> | null> {
	// 1. Standard raster (PNG / JPEG / WebP / TIFF)
	if (sourceBuffer.length >= 12) {
		const isDicm =
			sourceBuffer.length >= 132 &&
			sourceBuffer[128] === 0x44 &&
			sourceBuffer[129] === 0x49 &&
			sourceBuffer[130] === 0x43 &&
			sourceBuffer[131] === 0x4d;
		if (!isDicm) {
			try {
				const instance = sharp(sourceBuffer, { failOn: "error", limitInputPixels: 32_000_000 });
				await instance.metadata();
				return instance;
			} catch (err: unknown) {
				logger.debug(
					{ error: err instanceof Error ? err.message : String(err) },
					"Preview input is not a standard raster image; falling through to DICOM parser",
				);
			}
		}
	}

	// 2. Uncompressed DICOM pixel data -> raw 8-bit grayscale
	const rawDicom = renderDicomGrayscaleToRaw8Bit(sourceBuffer);
	if (rawDicom) {
		return sharp(rawDicom.pixels, {
			raw: {
				width: rawDicom.width,
				height: rawDicom.height,
				channels: 1,
			},
		});
	}

	// 3. Fallback placeholder SVG preview when encapsulated JPEG2000/Lossless DICOM requires client Cornerstone decode
	const fallbackSvg = Buffer.from(
		'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="#0f172a"/><rect x="28" y="28" width="200" height="200" rx="16" fill="none" stroke="#14b8a6" stroke-width="3"/><text x="128" y="136" text-anchor="middle" font-family="sans-serif" font-size="22" fill="#e2e8f0">DICOM 3D</text></svg>',
	);
	return sharp(fallbackSvg);
}

/**
 * Generates `thumb.webp` (256px) and `view.webp` (1200px) on disk off-TX,
 * then updates `imaging_studies` and `imaging_instances` in a <10ms micro-TX.
 */
export async function generateStudyWebpPreviewsOffTx(params: {
	readonly organizationId: string;
	readonly studyId: string;
	readonly instanceId?: string | undefined;
	readonly studyInstanceUid: string;
	readonly sopInstanceUid: string;
	readonly sourceBuffer: Buffer;
}): Promise<GeneratedPreviewPaths | null> {
	try {
		const tenantDir = getPacsTenantStorageDir(params.organizationId);
		const safeStudy = sanitizeDicomUidForPath(params.studyInstanceUid);
		const safeSop = sanitizeDicomUidForPath(params.sopInstanceUid);
		const previewDir = path.join(tenantDir, safeStudy, "_previews", safeSop);
		await fs.mkdir(previewDir, { recursive: true });

		const thumbFullPath = path.join(previewDir, "thumb.webp");
		const viewFullPath = path.join(previewDir, "view.webp");

		const pipelineBase = await decodeToSharpPipeline(params.sourceBuffer);
		if (!pipelineBase) return null;

		const thumbBuf = await pipelineBase
			.clone()
			.resize({ width: 256, height: 256, fit: "inside", withoutEnlargement: true })
			.webp({ quality: 80 })
			.toBuffer();
		await fs.writeFile(thumbFullPath, thumbBuf);

		const viewBuf = await pipelineBase
			.clone()
			.resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
			.webp({ quality: 85 })
			.toBuffer();
		await fs.writeFile(viewFullPath, viewBuf);

		const relThumb = toNormalizedRelativePacsStoragePath(
			params.organizationId,
			thumbFullPath,
			"pacs",
		);
		const relView = toNormalizedRelativePacsStoragePath(
			params.organizationId,
			viewFullPath,
			"pacs",
		);
		const generatedAt = new Date();

		await withTenantWriteCtx(params.organizationId, async (tx) => {
			await tx
				.update(schema.imagingStudies)
				.set({
					previewThumbPath: relThumb,
					previewViewPath: relView,
					previewGeneratedAt: generatedAt,
				})
				.where(
					and(
						eq(schema.imagingStudies.organizationId, params.organizationId),
						eq(schema.imagingStudies.id, params.studyId),
					),
				);

			if (params.instanceId) {
				await tx
					.update(schema.imagingInstances)
					.set({
						previewThumbPath: relThumb,
						previewViewPath: relView,
					})
					.where(
						and(
							eq(schema.imagingInstances.organizationId, params.organizationId),
							eq(schema.imagingInstances.id, params.instanceId),
						),
					);
			}
		});

		return {
			previewThumbPath: relThumb,
			previewViewPath: relView,
			generatedAt,
		};
	} catch (err) {
		logger.warn(
			{
				organizationId: params.organizationId,
				studyId: params.studyId,
				error: err instanceof Error ? err.message : String(err),
			},
			"Failed to generate WebP preview for imaging study",
		);
		return null;
	}
}
