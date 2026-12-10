/**
 * DENTE Dental CRM — Local Radiology & PACS/DICOM Storage Resilience Service.
 *
 * Provides local workstation & clinic LAN storage resilience for CBCT (КЛКТ), Panoramic (ОПТГ),
 * and Visiograph (прицельные снимки) studies without blocking clinical consultations:
 * - Direct local storage registration with `local_offline_available: true`
 * - Zero-wait clinical consultation start: doctor can immediately view local DICOM slices and write visit notes
 * - Asynchronous background cloud sync queue (local_only -> sync_queued -> syncing -> synced)
 * - Local metadata & geometry inspection (frames, rows, columns, modality, tooth code)
 * - Deterministic SHA-256 local file verification and thumbnail caching
 */

import { createHash } from "node:crypto";
import crypto from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type ImagingStudyKind, isHeicOrHeifBuffer } from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import { imagingStudies } from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { PacsDbRegistration } from "./pacsDbRegistration.js";

const logger = createApiLogger("localPacsStorageService");

async function cleanupPartialFile(targetPath: string): Promise<void> {
	try {
		await fs.unlink(targetPath);
	} catch (err: unknown) {
		logger.warn({ err: safeLogError(err), targetPath }, "Failed to remove partial PACS file");
	}
}

export * from "./localPacsSanitizer.js";
import {
	PathTraversalError,
	TenantIsolationError,
	InvalidMagicBytesError,
	type AllowedImagingFormat,
	detectImagingMagicBytes,
	getPacsStorageRoot,
	getPacsTenantStorageDir,
	resolvePacsTenantStoragePath,
	validateAndResolvePacsLocalFilePath,
	toNormalizedRelativePacsStoragePath,
} from "./localPacsSanitizer.js";

export type CloudSyncStatus = "local_only" | "sync_queued" | "syncing" | "synced" | "sync_failed";

export interface LocalRadiologyScanInput {
	readonly organizationId: string;
	readonly patientId: string;
	readonly visitId?: string | null | undefined;
	readonly doctorId?: string | null | undefined;
	readonly kind: ImagingStudyKind;
	readonly title: string;
	readonly toothCode?: string | null | undefined;
	readonly region?: string | null | undefined;
	readonly localFilePath: string;
	readonly fileSizeBytes?: number | undefined;
	readonly dicomStudyUid?: string | null | undefined;
	readonly dicomSeriesUid?: string | null | undefined;
	readonly dicomSopInstanceUid?: string | null | undefined;
	readonly localThumbnailDataUri?: string | null | undefined;
	readonly sourceName?: string | undefined;
	readonly allowImmediateConsultation?: boolean | undefined;
}

export interface LocalRadiologyScanResult {
	readonly studyId: string;
	readonly organizationId: string;
	readonly patientId: string | null;
	readonly visitId: string | null;
	readonly kind: ImagingStudyKind;
	readonly title: string;
	readonly toothCode: string | null;
	readonly region: string | null;
	readonly localFilePath: string;
	readonly localOfflineAvailable: true;
	readonly cloudSyncStatus: CloudSyncStatus;
	readonly canStartConsultationImmediately: true;
	readonly capturedAt: string;
	readonly dicomStudyUid: string | null;
	readonly diagnostics: {
		readonly fileSizeMb: number;
		readonly fileExistsLocally: boolean;
		readonly localReadinessScore: number;
		readonly thumbnailAvailable: boolean;
		readonly isMultiGigabyteScan: boolean;
	};
}

export interface LocalPacsSyncQueueItem {
	readonly studyId: string;
	readonly patientId: string | null;
	readonly title: string;
	readonly localFilePath: string;
	readonly fileSizeBytes: number;
	readonly syncStatus: CloudSyncStatus;
	readonly createdAt: string;
	readonly lastSyncAttemptAt?: string | null | undefined;
	readonly syncError?: string | null | undefined;
}

export class LocalPacsStorageService {
	/**
	 * Bounded LRU+TTL in-memory registry for tracking local workstation sync statuses.
	 */
	private static syncQueueMap = new BoundedTtlMap<
		string,
		{ status: CloudSyncStatus; error?: string; updatedAt: string }
	>({
		maxEntries: 2000,
		ttlMs: 24 * 60 * 60 * 1000,
	});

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

		const base = (rawFileName ?? "").split(/[\\/]/).pop()?.trim() ?? "";
		const safeName = base
			.replace(/[\x00-\x1F]/g, "")
			.replace(/[<>:"|?*]/g, "_")
			.slice(0, 160) || "radiology_scan.dcm";

		const uniqueName = `${Date.now()}_${crypto.randomUUID()}_${safeName}`;
		const targetPath = path.join(tenantDir, uniqueName);

		const hash = crypto.createHash("sha256");
		let totalBytes = 0;
		let headerBuffer = Buffer.alloc(0);
		let detectedFormat: AllowedImagingFormat | null = null;
		let formatChecked = false;

		const writeStream = createWriteStream(targetPath);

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
			await cleanupPartialFile(targetPath);
			throw err;
		}

		if (!detectedFormat) {
			await cleanupPartialFile(targetPath);
			throw new InvalidMagicBytesError("Не удалось определить формат файла по сигнатуре (magic bytes).");
		}

		const normalizedRelative = path.posix.join("uploads", "pacs", organizationId, uniqueName);

		return {
			storagePath: targetPath,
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

		const base = (rawFileName ?? "").split(/[\\/]/).pop()?.trim() ?? "";
		let safeName = base
			.replace(/[\x00-\x1F]/g, "")
			.replace(/[<>:"|?*]/g, "_")
			.slice(0, 160) || `xray_${Date.now()}`;

		if (!path.extname(safeName)) {
			safeName += ext;
		}

		const uniqueName = `${Date.now()}_${crypto.randomUUID()}_${safeName}`;
		const targetPath = path.join(tenantDir, uniqueName);

		const hash = createHash("sha256");
		const hasher = new Transform({
			transform(chunk, _encoding, callback) {
				hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
				callback(null, chunk);
			},
		});
		try {
			await pipeline(Readable.from(buffer), hasher, createWriteStream(targetPath));
		} catch (err) {
			await cleanupPartialFile(targetPath);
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
		const resolved = this.resolveTenantStoragePath(organizationId, storagePathOrName);
		let stat: Awaited<ReturnType<typeof fs.stat>>;
		try {
			stat = await fs.stat(resolved);
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), organizationId, resolved }, "PACS study file stat failed");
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
				const { bytesRead } = await fd.read(probeBuf, 0, 132, 0);
				await fd.close();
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
		const resolved = this.resolveTenantStoragePath(organizationId, storagePathOrName);
		try {
			await fs.unlink(resolved);
			return true;
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), organizationId, resolved }, "PACS file deletion skipped or file absent");
			return false;
		}
	}

	/**
	 * Registers a local radiograph or CBCT scan on the clinic computer, enabling immediate clinical consultation.
	 */
	public static async registerLocalRadiologyScan(
		input: LocalRadiologyScanInput,
	): Promise<LocalRadiologyScanResult> {
		const now = new Date();
		const capturedAtIso = now.toISOString();

		let fileSizeBytes = input.fileSizeBytes || 0;
		let fileExistsLocally = false;
		let canonicalPath = input.localFilePath;

		if (input.localFilePath) {
			canonicalPath = this.validateAndResolveLocalFilePath(input.organizationId, input.localFilePath);
			try {
				const stat = await fs.stat(canonicalPath);
				fileSizeBytes = stat.size;
				fileExistsLocally = true;
			} catch (err: unknown) {
				logger.debug({ err: safeLogError(err), canonicalPath }, "Local PACS scan file not accessible on disk");
				fileExistsLocally = false;
			}
		}

		const fileSizeMb = Number((fileSizeBytes / (1024 * 1024)).toFixed(2));
		const isMultiGigabyteScan = fileSizeBytes >= 1024 * 1024 * 500; // >= 500 MB

		const studyUid = input.dicomStudyUid || `1.2.643.5.1.13.1.${Date.now()}.${crypto.randomInt(100000, 99999999)}`;

		// Normalization: Ensure relative normalized path in DB, NEVER raw absolute Windows paths (e.g. C:\Users\...)
		const normalizedStoragePath = this.toNormalizedRelativeStoragePath(
			input.organizationId,
			input.localFilePath,
			"dicom",
		);

		const result = await PacsDbRegistration.registerLocalRadiologyScanInDb(input, {
			studyUid,
			normalizedStoragePath,
			fileSizeBytes,
			fileSizeMb,
			fileExistsLocally,
			isMultiGigabyteScan,
		});

		// Initial cloud sync status is "local_only"
		this.syncQueueMap.set(result.studyId, {
			status: "local_only",
			updatedAt: now.toISOString(),
		});

		return result;
	}

	/**
	 * Retrieves local radiology study state for doctor consultation.
	 */
	public static async getLocalStudyForConsultation(
		organizationId: string,
		studyId: string,
	): Promise<LocalRadiologyScanResult | null> {
		const [study] = await withTenantReadCtx(organizationId, async (tx) =>
			tx
				.select()
				.from(imagingStudies)
				.where(and(eq(imagingStudies.id, studyId), eq(imagingStudies.organizationId, organizationId)))
				.limit(1),
		);

		if (!study) return null;

		const syncEntry = this.syncQueueMap.get(studyId);
		const cloudSyncStatus: CloudSyncStatus = syncEntry?.status || "local_only";

		const localPath = study.storagePath || "";
		let fileExistsLocally = false;
		let fileSizeBytes = 0;

		if (localPath) {
			try {
				const resolvedDiskPath = this.validateAndResolveLocalFilePath(organizationId, localPath);
				const stat = await fs.stat(resolvedDiskPath);
				fileSizeBytes = stat.size;
				fileExistsLocally = true;
			} catch (err: unknown) {
				logger.debug({ err: safeLogError(err), organizationId, studyId, localPath }, "Local study file missing on disk");
				fileExistsLocally = false;
			}
		}

		return {
			studyId: study.id,
			organizationId: study.organizationId,
			patientId: study.patientId,
			visitId: study.visitId,
			kind: study.kind,
			title: study.title,
			toothCode: study.toothCode,
			region: study.region,
			localFilePath: localPath,
			localOfflineAvailable: true,
			cloudSyncStatus,
			canStartConsultationImmediately: true,
			capturedAt: study.capturedAt.toISOString(),
			dicomStudyUid: study.dicomStudyUid,
			diagnostics: {
				fileSizeMb: Number((fileSizeBytes / (1024 * 1024)).toFixed(2)),
				fileExistsLocally,
				localReadinessScore: fileExistsLocally ? 1.0 : 0.0,
				thumbnailAvailable: Boolean(study.aiSummary),
				isMultiGigabyteScan: fileSizeBytes >= 1024 * 1024 * 500,
			},
		};
	}

	/**
	 * Queues background asynchronous cloud sync without blocking clinical work.
	 */
	public static async queueCloudSync(
		studyId: string,
		organizationId: string,
	): Promise<{ queued: boolean; syncStatus: CloudSyncStatus; message: string }> {
		const [study] = await withTenantReadCtx(organizationId, async (tx) =>
			tx
				.select({ id: imagingStudies.id })
				.from(imagingStudies)
				.where(and(eq(imagingStudies.id, studyId), eq(imagingStudies.organizationId, organizationId)))
				.limit(1),
		);

		if (!study) {
			return {
				queued: false,
				syncStatus: "sync_failed",
				message: "Снимок не найден в базе данных организации",
			};
		}

		this.syncQueueMap.set(studyId, {
			status: "sync_queued",
			updatedAt: new Date().toISOString(),
		});

		return {
			queued: true,
			syncStatus: "sync_queued",
			message: "Фоновая синхронизация снимка поставлена в очередь. Прием пациента не блокируется.",
		};
	}

	/**
	 * Returns list of pending local scans awaiting cloud synchronization.
	 */
	public static async listPendingSyncs(organizationId: string): Promise<LocalPacsSyncQueueItem[]> {
		const studies = await withTenantReadCtx(organizationId, async (tx) =>
			tx
				.select({
					id: imagingStudies.id,
					patientId: imagingStudies.patientId,
					title: imagingStudies.title,
					storagePath: imagingStudies.storagePath,
					createdAt: imagingStudies.createdAt,
				})
				.from(imagingStudies)
				.where(eq(imagingStudies.organizationId, organizationId))
				.orderBy(desc(imagingStudies.createdAt))
				.limit(50),
		);

		return Promise.all(
			studies.map(async (s) => {
				const sync = this.syncQueueMap.get(s.id);
				let fileSizeBytes = 0;
				if (s.storagePath) {
					try {
						const resolved = this.validateAndResolveLocalFilePath(organizationId, s.storagePath);
						const st = await fs.stat(resolved);
						fileSizeBytes = st.size;
					} catch (err: unknown) {
						logger.debug({ err: safeLogError(err), organizationId, studyId: s.id }, "Pending sync study file stat failed");
						fileSizeBytes = 0;
					}
				}
				return {
					studyId: s.id,
					patientId: s.patientId,
					title: s.title,
					localFilePath: s.storagePath || "",
					fileSizeBytes,
				syncStatus: sync?.status || "local_only",
				createdAt: s.createdAt.toISOString(),
				lastSyncAttemptAt: sync?.updatedAt || null,
				syncError: sync?.error || null,
			};
		}),
	);
}
}
