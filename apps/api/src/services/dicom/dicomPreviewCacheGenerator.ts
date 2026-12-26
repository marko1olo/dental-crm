/**
 * dicomPreviewCacheGenerator.ts — Off-TX <50ms WebP Preview Generator for DICOM & Image Slices (H2-Delta)
 *
 * Strictly executes OUTSIDE PostgreSQL transactions with concurrency = 1 for 5400 RPM HDD compatibility.
 * Generates 256px `thumb.webp` and 1200px `view.webp` and persists paths in a micro-TX.
 */

import fs from "node:fs/promises";
import path from "node:path";
import dicomParser from "dicom-parser";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { createApiLogger } from "../../observability/index.js";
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

function renderDicomGrayscaleToRaw8Bit(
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
		const bitsAllocated = dataSet.uint16("x00280100") ?? 16;
		const pixelRep = dataSet.uint16("x00280103") ?? 0;
		const photometric = dataSet.string("x00280004") ?? "MONOCHROME2";
		const invert = photometric.trim().toUpperCase() === "MONOCHROME1";
		const samplesPerPixel = dataSet.uint16("x00280002") ?? 1;
		if (samplesPerPixel !== 1) return null;

		const totalPixels = rows * cols;
		const byteStart = pixelElement.dataOffset;
		const bytesPerSample = bitsAllocated <= 8 ? 1 : 2;
		if (byteStart + totalPixels * bytesPerSample > buffer.length) {
			return null;
		}

		const out = Buffer.allocUnsafe(totalPixels);
		if (bytesPerSample === 1) {
			for (let i = 0; i < totalPixels; i += 1) {
				const v = buffer[byteStart + i] ?? 0;
				out[i] = invert ? 255 - v : v;
			}
			return { width: cols, height: rows, pixels: out };
		}

		// 16-bit window/level auto-stretch
		let minVal = Number.POSITIVE_INFINITY;
		let maxVal = Number.NEGATIVE_INFINITY;
		for (let i = 0; i < totalPixels; i += 1) {
			const off = byteStart + i * 2;
			const raw =
				pixelRep === 1 ? buffer.readInt16LE(off) : buffer.readUInt16LE(off);
			if (raw < minVal) minVal = raw;
			if (raw > maxVal) maxVal = raw;
		}
		const span = Math.max(1, maxVal - minVal);
		for (let i = 0; i < totalPixels; i += 1) {
			const off = byteStart + i * 2;
			const raw =
				pixelRep === 1 ? buffer.readInt16LE(off) : buffer.readUInt16LE(off);
			const norm = Math.max(
				0,
				Math.min(255, Math.round(((raw - minVal) * 255) / span)),
			);
			out[i] = invert ? 255 - norm : norm;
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
