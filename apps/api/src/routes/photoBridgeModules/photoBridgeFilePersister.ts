import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyRequest } from "fastify";
import sharp from "sharp";
import { safeLogError } from "../../observability/logger.js";
import { UPLOADS_DIR, validateUploadMagicBytes } from "../fileModules/common.js";
import { ALLOWED_IMAGE_EXTENSIONS, MIME_TO_EXTENSION } from "./photoBridgeTypes.js";

export type PhotoFilePersistenceResult =
	| {
			readonly ok: true;
			readonly storageFilename: string;
			readonly storagePath: string;
			readonly filename: string;
			readonly normalizedMime: string;
			readonly sha256: string;
			readonly uploadedSizeBytes: number;
			readonly slotId: string;
			readonly triageImageBuffer: Buffer | null;
	  }
	| {
			readonly ok: false;
			readonly statusCode: number;
			readonly error: string;
			readonly message: string;
	  };

export async function persistAndSanitizePhotoFile(params: {
	readonly request: FastifyRequest;
	readonly filename: string;
	readonly mimeType: string;
	readonly slotId: string;
	readonly tempFilePath: string | null;
	readonly fileBuffer: Buffer | null;
	readonly magicHeader: Buffer;
	readonly initialSha256: string;
	readonly initialSizeBytes: number;
	readonly cleanupTempFile: () => Promise<void>;
}): Promise<PhotoFilePersistenceResult> {
	const {
		request,
		filename,
		mimeType,
		slotId,
		tempFilePath,
		fileBuffer,
		magicHeader,
		cleanupTempFile,
	} = params;
	let sha256 = params.initialSha256;
	let uploadedSizeBytes = params.initialSizeBytes;

	const normalizedMime = mimeType.toLowerCase().split(";")[0]?.trim() || "image/webp";
	const requestedExt = path.extname(filename).toLowerCase();
	const mappedMimeExt = MIME_TO_EXTENSION[normalizedMime];
	if (requestedExt && !ALLOWED_IMAGE_EXTENSIONS.has(requestedExt)) {
		await cleanupTempFile();
		return {
			ok: false,
			statusCode: 415,
			error: "UnsupportedImageExtension",
			message: "Допускаются только изображения форматов WebP, JPEG, PNG, HEIC или HEIF.",
		};
	}
	if (!mappedMimeExt && normalizedMime !== "application/octet-stream") {
		await cleanupTempFile();
		return {
			ok: false,
			statusCode: 415,
			error: "UnsupportedImageMimeType",
			message: "Неподдерживаемый MIME-тип файла. Отправьте изображение.",
		};
	}
	const magicMime = mappedMimeExt ? normalizedMime : "image/*";
	if (!validateUploadMagicBytes(magicHeader, magicMime)) {
		await cleanupTempFile();
		return {
			ok: false,
			statusCode: 400,
			error: "UnsupportedImageMagicBytes",
			message:
				"Содержимое файла не является допустимым изображением (WebP, JPEG, PNG, HEIC или HEIF).",
		};
	}
	const rawExt = ALLOWED_IMAGE_EXTENSIONS.has(requestedExt)
		? requestedExt
		: (mappedMimeExt ?? ".webp");

	// Обеспечиваем существование каталога загрузок и проверяем path containment
	await fs.mkdir(UPLOADS_DIR, { recursive: true });

	const uniqueSuffix = crypto.randomUUID();
	const safeBase =
		(
			path
				.basename(filename, path.extname(filename))
				.replace(/[^a-zA-Z0-9.-]/g, "_") || "chairside"
		).replace(/^\.+/, "") || "chairside";
	const storageFilename = `${uniqueSuffix}-${safeBase}${rawExt}`;
	const resolvedUploadsDir = path.resolve(UPLOADS_DIR);
	const storagePath = path.resolve(resolvedUploadsDir, storageFilename);
	if (!storagePath.startsWith(resolvedUploadsDir + path.sep)) {
		await cleanupTempFile();
		return {
			ok: false,
			statusCode: 400,
			error: "InvalidFileName",
			message: "Некорректное имя файла изображения.",
		};
	}

	if (tempFilePath) {
		try {
			await fs.rename(tempFilePath, storagePath);
		} catch (renameErr: unknown) {
			request.log.debug(
				{ err: safeLogError(renameErr), tempFilePath, storagePath },
				"[photo-bridge] Rename fell back to copyFile",
			);
			await fs.copyFile(tempFilePath, storagePath);
			await cleanupTempFile();
		}
	} else if (fileBuffer) {
		await fs.writeFile(storagePath, fileBuffer);
	}

	// Strip EXIF/GPS privacy tags off-TX for standard camera formats (Mandate H6 Privacy)
	let triageImageBuffer: Buffer | null = fileBuffer ?? null;
	if (rawExt === ".jpg" || rawExt === ".jpeg" || rawExt === ".png" || rawExt === ".webp") {
		try {
			const rawDiskBuf = await fs.readFile(storagePath);
			triageImageBuffer = rawDiskBuf;
			const strippedBuf =
				rawExt === ".png"
					? await sharp(rawDiskBuf).rotate().png().toBuffer()
					: rawExt === ".webp"
						? await sharp(rawDiskBuf).rotate().webp({ quality: 88 }).toBuffer()
						: await sharp(rawDiskBuf).rotate().jpeg({ quality: 90 }).toBuffer();
			await fs.writeFile(storagePath, strippedBuf);
			triageImageBuffer = strippedBuf;
			sha256 = crypto.createHash("sha256").update(strippedBuf).digest("hex");
			uploadedSizeBytes = strippedBuf.length;
		} catch (stripErr) {
			request.log.debug(
				{ err: safeLogError(stripErr) },
				"[photo-bridge] Sharp EXIF strip skipped on synthetic/non-raster payload",
			);
		}
	}

	return {
		ok: true,
		storageFilename,
		storagePath,
		filename,
		normalizedMime,
		sha256,
		uploadedSizeBytes,
		slotId,
		triageImageBuffer,
	};
}
