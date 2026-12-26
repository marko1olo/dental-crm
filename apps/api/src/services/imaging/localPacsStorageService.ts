/**
 * DENTE Dental CRM — Local Radiology & PACS/DICOM Storage Resilience Service.
 *
 * Provides local workstation & clinic LAN storage resilience for CBCT (КЛКТ), Panoramic (ОПТГ),
 * and Visiograph (прицельные снимки) studies without blocking clinical consultations:
 * - Streaming tenant-isolated file persistence with on-the-fly magic bytes & SHA-256 verification
 * - Safe HTTP Range file streaming for DICOM viewers and path traversal protection
 * - Zero-wait local file storage and deletion inside tenant directory jails
 */

import { createHash } from "node:crypto";
import crypto from "node:crypto";
import { createReadStream, createWriteStream, type Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("localPacsStorageService");

/** Grace period по умолчанию (1 час): свежие .tmp-загрузки никогда не удаляются уборщиком. */
export const DEFAULT_ORPHAN_TEMP_GRACE_MS = 60 * 60 * 1000;

function isEnoentErr(err: unknown): boolean {
	return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}

async function cleanupPartialFile(targetPath: string): Promise<void> {
	try {
		await fs.unlink(targetPath);
	} catch (err: unknown) {
		if (!isEnoentErr(err)) {
			logger.warn({ err: safeLogError(err), targetPath }, "Failed to remove partial PACS file");
		}
	}
}

export * from "./localPacsSanitizer.js";
import {
	InvalidMagicBytesError,
	PathTraversalError,
	TenantIsolationError,
	type AllowedImagingFormat,
	assertPacsPathNoSymlinkEscape,
	detectImagingMagicBytes,
	getPacsStorageRoot,
	getPacsTenantStorageDir,
	isOrphanTempFileName,
	resolvePacsTenantStoragePath,
	validateAndResolvePacsLocalFilePath,
	toNormalizedRelativePacsStoragePath,
} from "./localPacsSanitizer.js";

const SAFE_EXTENSIONS_BY_FORMAT: Readonly<Record<AllowedImagingFormat, readonly string[]>> = {
	dicom: [".dcm", ".dicom", ".ima", ".rvg"],
	png: [".png"],
	jpeg: [".jpg", ".jpeg"],
	heic: [".heic", ".heif"],
};

const CANONICAL_EXTENSION_BY_FORMAT: Readonly<Record<AllowedImagingFormat, string>> = {
	dicom: ".dcm",
	png: ".png",
	jpeg: ".jpg",
	heic: ".heic",
};

function sanitizeStoredImagingFileName(
	rawFileName: string | undefined,
	detectedFormat: AllowedImagingFormat,
	allowWebp = false,
): string {
	const base = (rawFileName ?? "").split(/[\\/]/).pop()?.trim() ?? "";
	const cleaned = base
		.replace(/[\x00-\x1F\x7F]/g, "")
		.replace(/[<>:"|?*]/g, "_")
		.replace(/[. ]+$/, "")
		.slice(0, 160);
	const currentExt = path.extname(cleaned).toLowerCase();
	const allowedExts = allowWebp
		? [...SAFE_EXTENSIONS_BY_FORMAT[detectedFormat], ".webp"]
		: SAFE_EXTENSIONS_BY_FORMAT[detectedFormat];
	if (!cleaned) {
		return `radiology_scan${CANONICAL_EXTENSION_BY_FORMAT[detectedFormat]}`;
	}
	if (!currentExt || !allowedExts.includes(currentExt)) {
		const stem = currentExt ? cleaned.slice(0, -currentExt.length).replace(/[. ]+$/, "") : cleaned;
		return `${stem || "radiology_scan"}${CANONICAL_EXTENSION_BY_FORMAT[detectedFormat]}`;
	}
	return cleaned;
}

export class LocalPacsStorageService {
	/**
	 * Root storage directory for clinic PACS / radiology files.
	 */
	public static getStorageRoot(): string {
		return getPacsStorageRoot();
	}

	public static getTenantStorageDir(organizationId: string): string {
		return getPacsTenantStorageDir(organizationId);
	}

	public static resolveTenantStoragePath(organizationId: string, candidatePath: string): string {
		return resolvePacsTenantStoragePath(organizationId, candidatePath);
	}

	public static validateAndResolveLocalFilePath(organizationId: string, candidatePath: string): string {
		return validateAndResolvePacsLocalFilePath(organizationId, candidatePath);
	}

	public static toNormalizedRelativeStoragePath(
		organizationId: string,
		candidatePath: string,
		subfolder = "dicom",
	): string {
		return toNormalizedRelativePacsStoragePath(organizationId, candidatePath, subfolder);
	}


	/**
	 * Streams a file into tenant-isolated storage while verifying magic bytes on the fly.
	 * Guarantees zero memory leaks even for large multi-gigabyte CBCT scans.
	 */
	public static async storeTenantFileStream(
		organizationId: string,
		rawFileName: string | undefined,
		sourceStream: NodeJS.ReadableStream,
		options: {
			maxSizeBytes?: number;
			allowedFormats?: AllowedImagingFormat[];
		} = {},
	): Promise<{
		storagePath: string;
		relativePath: string;
		fileName: string;
		fileSizeBytes: number;
		sha256: string;
		detectedFormat: AllowedImagingFormat;
	}> {
		const tenantDir = this.getTenantStorageDir(organizationId);
		await fs.mkdir(tenantDir, { recursive: true });

		const maxBytes = options.maxSizeBytes ?? 2 * 1024 * 1024 * 1024; // 2 GB max for CBCT
		const allowed = options.allowedFormats ?? ["dicom", "png", "jpeg", "heic"];

		const uniqueId = `${Date.now()}_${crypto.randomUUID()}`;
		const tempPath = path.join(tenantDir, `${uniqueId}.tmp-${crypto.randomUUID()}`);

		const hash = crypto.createHash("sha256");
		let totalBytes = 0;
		let headerBuffer = Buffer.alloc(0);
		let detectedFormat: AllowedImagingFormat | null = null;
		let formatChecked = false;

		const writeStream = createWriteStream(tempPath, { flags: "wx" });

		const inspector = new Transform({
			transform(chunk: Buffer, _encoding, callback) {
				totalBytes += chunk.length;
				if (totalBytes > maxBytes) {
					return callback(new Error(`Превышен максимальный размер файла снимка (${Math.round(maxBytes / (1024 * 1024))} МБ).`));
				}

				hash.update(chunk);

				if (!formatChecked) {
					headerBuffer = Buffer.concat([headerBuffer, chunk]);
					if (headerBuffer.length >= 132) {
						detectedFormat = detectImagingMagicBytes(headerBuffer);
						formatChecked = true;
						if (!detectedFormat || !allowed.includes(detectedFormat)) {
							return callback(new InvalidMagicBytesError(`Недопустимый формат снимка (${detectedFormat ?? "неизвестный"}). Разрешены: ${allowed.join(", ").toUpperCase()}.`));
						}
					}
				}

				callback(null, chunk);
			},
			flush(callback) {
				if (!formatChecked) {
					detectedFormat = detectImagingMagicBytes(headerBuffer);
					formatChecked = true;
					if (!detectedFormat || !allowed.includes(detectedFormat)) {
						return callback(new InvalidMagicBytesError(`Недопустимый формат снимка (${detectedFormat ?? "неизвестный"}). Разрешены: ${allowed.join(", ").toUpperCase()}.`));
					}
				}
				callback();
			},
		});

		try {
			await pipeline(sourceStream, inspector, writeStream);
		} catch (err) {
			await cleanupPartialFile(tempPath);
			throw err;
		}

		if (!detectedFormat) {
			await cleanupPartialFile(tempPath);
			throw new InvalidMagicBytesError("Не удалось определить формат файла по сигнатуре (magic bytes).");
		}

		const safeName = sanitizeStoredImagingFileName(rawFileName, detectedFormat);
		const uniqueName = `${uniqueId}_${safeName}`;
		const finalTargetPath = path.join(tenantDir, uniqueName);
		try {
			await fs.rename(tempPath, finalTargetPath);
		} catch (renameErr) {
			await cleanupPartialFile(tempPath);
			throw renameErr;
		}

		const normalizedRelative = path.posix.join("uploads", "pacs", organizationId, uniqueName);

		return {
			storagePath: finalTargetPath,
			relativePath: normalizedRelative,
			fileName: safeName,
			fileSizeBytes: totalBytes,
			sha256: hash.digest("hex"),
			detectedFormat,
		};
	}

	/**
	 * Convenience buffer-based storage method (streams under the hood).
	 */
	public static async storeTenantFileBuffer(
		organizationId: string,
		fileName: string,
		buffer: Buffer,
		options: {
			maxSizeBytes?: number;
			allowedFormats?: AllowedImagingFormat[];
		} = {},
	): Promise<{
		storagePath: string;
		relativePath: string;
		fileName: string;
		fileSizeBytes: number;
		sha256: string;
		detectedFormat: AllowedImagingFormat;
	}> {
		return this.storeTenantFileStream(organizationId, fileName, Readable.from(buffer), options);
	}

	/**
	 * Safely stores a 2D X-ray (visiograph/panoramic) scan stream on disk in isolated tenant storage.
	 * Streams via pipeline + on-the-fly SHA-256 without double buffering in RAM.
	 */
	public static async storeXrayScanFile(
		organizationId: string,
		rawFileName: string | undefined,
		buffer: Buffer,
		mimeType = "image/jpeg",
	): Promise<{
		storagePath: string;
		relativePath: string;
		fileName: string;
		fileSizeBytes: number;
		sha256: string;
	}> {
		const tenantDir = this.getTenantStorageDir(organizationId);
		await fs.mkdir(tenantDir, { recursive: true });

		const maxBytes = 100 * 1024 * 1024; // 100 MB max for 2D X-ray
		if (buffer.length > maxBytes) {
			throw new Error(`Превышен максимальный размер файла рентген-снимка (${Math.round(maxBytes / (1024 * 1024))} МБ).`);
		}

		const detectedFormat = detectImagingMagicBytes(buffer);
		const isWebp =
			buffer.length >= 12 &&
			buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
			buffer.subarray(8, 12).toString("ascii") === "WEBP";
		if (!detectedFormat && !isWebp) {
			throw new InvalidMagicBytesError(
				"Загружаемый файл не соответствует поддерживаемым форматам рентген-снимков (JPEG, PNG, HEIC, WEBP, DICOM).",
			);
		}

		let ext = ".jpg";
		if (detectedFormat === "png" || mimeType.includes("png")) ext = ".png";
		else if (isWebp || mimeType.includes("webp")) ext = ".webp";
		else if (detectedFormat === "dicom" || mimeType.includes("dicom") || mimeType.includes("dcm")) ext = ".dcm";
		else if (detectedFormat === "heic" || mimeType.includes("heic")) ext = ".heic";

		const safeName = detectedFormat
			? sanitizeStoredImagingFileName(rawFileName, detectedFormat, isWebp)
			: (() => {
					const base = (rawFileName ?? "").split(/[\\/]/).pop()?.trim() ?? "";
					const cleaned = base
						.replace(/[\x00-\x1F\x7F]/g, "")
						.replace(/[<>:"|?*]/g, "_")
						.replace(/[. ]+$/, "")
						.slice(0, 160);
					const stem = path.extname(cleaned)
						? cleaned.slice(0, -path.extname(cleaned).length).replace(/[. ]+$/, "")
						: cleaned;
					return `${stem || `xray_${Date.now()}`}${ext}`;
				})();

		const uniqueName = `${Date.now()}_${crypto.randomUUID()}_${safeName}`;
		const targetPath = path.join(tenantDir, uniqueName);
		const tempPath = `${targetPath}.tmp-${crypto.randomUUID()}`;

		const hash = createHash("sha256");
		const hasher = new Transform({
			transform(chunk, _encoding, callback) {
				hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
				callback(null, chunk);
			},
		});
		try {
			await pipeline(
				Readable.from(buffer),
				hasher,
				createWriteStream(tempPath, { flags: "wx" }),
			);
			await fs.rename(tempPath, targetPath);
		} catch (err) {
			await cleanupPartialFile(tempPath);
			throw err;
		}

		const sha256 = hash.digest("hex");

		return {
			storagePath: targetPath,
			relativePath: uniqueName,
			fileName: safeName,
			fileSizeBytes: buffer.length,
			sha256,
		};
	}

	/**
	 * Safely retrieves a read stream for a tenant's radiology study file.
	 * Protects against Path Traversal and verifies tenant isolation.
	 */
	public static async getTenantFileStream(
		organizationId: string,
		storagePathOrName: string,
		range?: { start?: number; end?: number },
	): Promise<{
		stream: NodeJS.ReadableStream;
		storagePath: string;
		fileSizeBytes: number;
		mimeType: string;
		isRange: boolean;
		rangeStart?: number;
		rangeEnd?: number;
		contentLength: number;
	}> {
		const tenantDir = this.getTenantStorageDir(organizationId);
		const resolved = this.resolveTenantStoragePath(organizationId, storagePathOrName);
		let stat: Stats;
		try {
			const verified = await assertPacsPathNoSymlinkEscape(tenantDir, resolved);
			stat = verified.lstat;
		} catch (err: unknown) {
			if (err instanceof PathTraversalError || err instanceof TenantIsolationError) {
				throw err;
			}
			logger.debug({ err: safeLogError(err), organizationId, resolved }, "PACS study file stat failed");
			throw new Error("Файл снимка не найден на диске клиники.");
		}
		if (!stat.isFile()) {
			throw new Error("Файл снимка не найден на диске клиники.");
		}
		const totalSize = stat.size;

		let mimeType = "application/octet-stream";
		const ext = path.extname(resolved).toLowerCase();
		if (ext === ".dcm" || ext === ".dicom" || ext === ".ima" || ext === ".rvg") {
			mimeType = "application/dicom";
		} else if (ext === ".png") {
			mimeType = "image/png";
		} else if (ext === ".jpg" || ext === ".jpeg") {
			mimeType = "image/jpeg";
		} else if (ext === ".webp") {
			mimeType = "image/webp";
		} else if (ext === ".heic" || ext === ".heif") {
			mimeType = "image/heic";
		} else {
			try {
				const fd = await fs.open(resolved, "r");
				const probeBuf = Buffer.alloc(132);
				let bytesRead = 0;
				try {
					({ bytesRead } = await fd.read(probeBuf, 0, 132, 0));
				} finally {
					await fd.close();
				}
				if (bytesRead >= 8) {
					const magic = detectImagingMagicBytes(probeBuf.subarray(0, bytesRead));
					if (magic === "dicom") mimeType = "application/dicom";
					else if (magic === "png") mimeType = "image/png";
					else if (magic === "jpeg") mimeType = "image/jpeg";
					else if (magic === "heic") mimeType = "image/heic";
				}
			} catch (err: unknown) {
				logger.debug({ err: safeLogError(err), resolved }, "PACS magic-byte probe failed; falling back to octet-stream");
			}
		}

		if (range && (typeof range.start === "number" || typeof range.end === "number")) {
			const start = range.start ?? 0;
			const end = range.end ?? (totalSize - 1);
			const clampedStart = Math.max(0, Math.min(start, totalSize - 1));
			const clampedEnd = Math.max(clampedStart, Math.min(end, totalSize - 1));
			const contentLength = clampedEnd - clampedStart + 1;
			const stream = createReadStream(resolved, { start: clampedStart, end: clampedEnd });
			return {
				stream,
				storagePath: resolved,
				fileSizeBytes: totalSize,
				mimeType,
				isRange: true,
				rangeStart: clampedStart,
				rangeEnd: clampedEnd,
				contentLength,
			};
		}

		const stream = createReadStream(resolved);
		return {
			stream,
			storagePath: resolved,
			fileSizeBytes: totalSize,
			mimeType,
			isRange: false,
			contentLength: totalSize,
		};
	}

	/**
	 * Safely deletes a file from tenant-isolated storage.
	 * Protects against Path Traversal and verifies tenant isolation.
	 */
	public static async deleteTenantFile(
		organizationId: string,
		storagePathOrName: string,
	): Promise<boolean> {
		const tenantDir = this.getTenantStorageDir(organizationId);
		const resolved = this.resolveTenantStoragePath(organizationId, storagePathOrName);
		try {
			await assertPacsPathNoSymlinkEscape(tenantDir, resolved);
			await fs.unlink(resolved);
			return true;
		} catch (err: unknown) {
			if (err instanceof PathTraversalError || err instanceof TenantIsolationError) {
				throw err;
			}
			logger.debug({ err: safeLogError(err), organizationId, resolved }, "PACS file deletion skipped or file absent");
			return false;
		}
	}

	/**
	 * Safely and idempotently purges stale orphan temporary upload files (`*.tmp*`, `*.part`)
	 * on clinic HDD while respecting a grace period (default 1 hour) and never following symlinks.
	 */
	public static async purgeOrphanTempFiles(
		options: {
			organizationId?: string | undefined;
			maxAgeMs?: number | undefined;
			nowMs?: number | undefined;
			dryRun?: boolean | undefined;
			includeSubdirs?: boolean | undefined;
		} = {},
	): Promise<{
		scanned: number;
		removed: number;
		freedBytes: number;
		skippedFresh: number;
		skippedSymlinks: number;
	}> {
		const maxAgeMs =
			options.maxAgeMs !== undefined && Number.isFinite(options.maxAgeMs) && options.maxAgeMs >= 0
				? options.maxAgeMs
				: DEFAULT_ORPHAN_TEMP_GRACE_MS;
		const nowMs =
			options.nowMs !== undefined && Number.isFinite(options.nowMs)
				? options.nowMs
				: Date.now();
		const dryRun = options.dryRun === true;
		const includeSubdirs = options.includeSubdirs !== false;

		const rootTarget = options.organizationId
			? this.getTenantStorageDir(options.organizationId)
			: this.getStorageRoot();

		const stats = {
			scanned: 0,
			removed: 0,
			freedBytes: 0,
			skippedFresh: 0,
			skippedSymlinks: 0,
		};

		const walk = async (dirPath: string, depth: number): Promise<void> => {
			if (depth > 4) return;
			let entries: string[];
			try {
				entries = await fs.readdir(dirPath);
			} catch (err: unknown) {
				if (!isEnoentErr(err)) {
					logger.warn({ err: safeLogError(err), dirPath }, "Failed to scan PACS directory for orphan temp files");
				}
				return;
			}

			for (const entryName of entries) {
				const fullPath = path.join(dirPath, entryName);
				let entryStat: Awaited<ReturnType<typeof fs.lstat>>;
				try {
					entryStat = await fs.lstat(fullPath);
				} catch (err: unknown) {
					if (!isEnoentErr(err)) {
						logger.debug({ err: safeLogError(err), fullPath }, "Skipping unreadable PACS entry during orphan purge");
					}
					continue;
				}

				if (entryStat.isSymbolicLink()) {
					stats.skippedSymlinks += 1;
					continue;
				}

				if (entryStat.isDirectory()) {
					if (includeSubdirs) {
						await walk(fullPath, depth + 1);
					}
					continue;
				}

				if (!entryStat.isFile() || !isOrphanTempFileName(entryName)) {
					continue;
				}

				stats.scanned += 1;
				const ageMs = nowMs - entryStat.mtimeMs;
				if (ageMs < maxAgeMs) {
					stats.skippedFresh += 1;
					continue;
				}

				if (dryRun) {
					stats.removed += 1;
					stats.freedBytes += entryStat.size;
					continue;
				}

				try {
					await fs.unlink(fullPath);
					stats.removed += 1;
					stats.freedBytes += entryStat.size;
				} catch (unlinkErr: unknown) {
					if (!isEnoentErr(unlinkErr)) {
						logger.warn({ err: safeLogError(unlinkErr), fullPath }, "Failed to unlink orphan temp PACS file");
					}
				}
			}
		};

		await walk(rootTarget, 0);
		return stats;
	}
}
