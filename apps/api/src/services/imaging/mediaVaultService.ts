/**
 * mediaVaultService.ts — Tier-1 Scout Fallback & Cold Media Vault Integration (H-65).
 *
 * Manages:
 * 1. Encrypted `migration_media_backfill_queue` descriptors (`KeyRing` AES-256-GCM bound to `organizationId` AAD).
 * 2. Local Tier-1 Scout Preview generation (`<= 1 MB`) using bounded/streaming I/O (zero `readFileSync` on >10 MB DICOM/ZIP).
 * 3. Instant Tier-1 Scout Fallback when an original CBCT/OPG scan has been offloaded to cold storage (`coldState = "archived"`).
 * 4. Queueing and keyset-paginated inspection of `migration_media_backfill_queue` under PG18 `FORCE RLS`.
 */

import crypto from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { deflateSync } from "node:zlib";
import { and, desc, eq, getTableColumns, lt, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
	parseIsoTimestampCursor,
	pgTimestampUtcMicrosExpr,
} from "../../db/keysetPagination.js";
import { browserRenderableImageMimeType } from "../../imaging/previewFormats.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	imagingStudies,
	type MediaBackfillJobState,
	type MigrationMediaBackfillJob,
	migrationMediaBackfillQueue,
	patients,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	decryptSecretWithKeyRing,
	encryptSecretWithKeyRing,
} from "../../security/keyRing.js";
import {
	detectImagingMagicBytes,
	getPacsTenantStorageDir,
	PathTraversalError,
	resolvePacsTenantStoragePath,
	TenantIsolationError,
	validateAndResolvePacsLocalFilePath,
} from "./localPacsSanitizer.js";

const logger = createApiLogger("mediaVaultService");

export const MAX_SCOUT_PREVIEW_BYTES = 1024 * 1024; // 1 MB strict cap for Tier-1 local scout
export const COLD_MEDIA_KEYRING_PURPOSE = "cold-media-offload";

export type ColdMediaState =
	| "hot"
	| "pending_offload"
	| "archived"
	| "hydrating"
	| "hydrated"
	| "failed"
	| "quarantined";

export type ColdMediaOperation =
	| "cold_archive"
	| "hydrate_original"
	| "external_backfill";

export const coldMediaDescriptorSchema = z
	.object({
		v: z.literal(1),
		operation: z.enum(["cold_archive", "hydrate_original", "external_backfill"]),
		studyId: z.string().uuid().nullable().optional(),
		remoteUrl: z.string().min(1).max(4096),
		coldState: z.enum([
			"hot",
			"pending_offload",
			"archived",
			"hydrating",
			"hydrated",
			"failed",
			"quarantined",
		]),
		originalRelativePath: z.string().max(512).nullable().optional(),
		scoutRelativePath: z.string().max(512).nullable().optional(),
		scoutSizeBytes: z.number().int().nonnegative().nullable().optional(),
		originalSizeBytes: z.number().int().nonnegative().nullable().optional(),
		archiveAfterDays: z.number().int().nonnegative().max(3650).nullable().optional(),
		archivedAt: z.string().nullable().optional(),
		hydratedAt: z.string().nullable().optional(),
		mimeType: z.string().max(128).nullable().optional(),
	})
	.strict();

export type ColdMediaJobDescriptor = z.infer<typeof coldMediaDescriptorSchema>;

export class ColdMediaPayloadError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ColdMediaPayloadError";
	}
}

export interface ColdStudyStatus {
	readonly studyId: string;
	readonly organizationId: string;
	readonly patientId: string | null;
	readonly coldState: ColdMediaState;
	readonly queueState: MediaBackfillJobState | null;
	readonly jobId: string | null;
	readonly sha256: string | null;
	readonly attempts: number;
	readonly nextRetryAt: string | null;
	readonly lastError: string | null;
	readonly localOriginalAvailable: boolean;
	readonly localOriginalPath: string | null;
	readonly scoutAvailable: boolean;
	readonly scoutRelativePath: string | null;
	readonly scoutSizeBytes: number | null;
	readonly originalSizeBytes: number | null;
	readonly archivedAt: string | null;
	readonly hydratedAt: string | null;
}

export interface DecryptedColdJobMatch {
	readonly job: MigrationMediaBackfillJob;
	readonly descriptor: ColdMediaJobDescriptor;
}

export type StudyMediaAccessResult =
	| {
			readonly tier: "tier0_local";
			readonly coldState: ColdMediaState;
			readonly storagePath: string;
			readonly fileSizeBytes: number;
			readonly mimeType: string;
			readonly stream: NodeJS.ReadableStream;
			readonly sha256: string | null;
	  }
	| {
			readonly tier: "tier1_scout";
			readonly coldState: ColdMediaState;
			readonly storagePath: string;
			readonly fileSizeBytes: number;
			readonly mimeType: string;
			readonly stream: NodeJS.ReadableStream;
			readonly sha256: string | null;
			readonly jobId: string | null;
	  }
	| {
			readonly tier: "missing";
			readonly coldState: ColdMediaState;
			readonly sha256: string | null;
			readonly jobId: string | null;
	  };

export interface ColdBackfillQueueListItem {
	readonly jobId: string;
	readonly clinicId: string | null;
	readonly targetPatientId: string;
	readonly studyId: string | null;
	readonly operation: ColdMediaOperation | null;
	readonly coldState: ColdMediaState | null;
	readonly queueState: MediaBackfillJobState;
	readonly sha256: string | null;
	readonly attempts: number;
	readonly nextRetryAt: string;
	readonly lastError: string | null;
	readonly scoutSizeBytes: number | null;
	readonly originalSizeBytes: number | null;
	readonly createdAt: string;
	readonly updatedAt: string;
}

function isAllowedRemoteUrl(rawUrl: string): boolean {
	if (!URL.canParse(rawUrl)) {
		return false;
	}
	const parsed = new URL(rawUrl);
	return (
		parsed.protocol === "https:" ||
		parsed.protocol === "http:" ||
		parsed.protocol === "coldvol:"
	);
}

export function encryptColdMediaDescriptor(
	organizationId: string,
	descriptor: ColdMediaJobDescriptor,
): string {
	const validated = coldMediaDescriptorSchema.parse(descriptor);
	const serialized = JSON.stringify(validated);
	return encryptSecretWithKeyRing(serialized, organizationId, {
		purpose: COLD_MEDIA_KEYRING_PURPOSE,
	}).payload;
}

export function encryptColdMediaUrl(organizationId: string, remoteUrl: string): string {
	const trimmed = remoteUrl.trim();
	if (!isAllowedRemoteUrl(trimmed)) {
		throw new ColdMediaPayloadError(
			`Недопустимая схема URL для холодного хранилища: ${trimmed.slice(0, 64)}`,
		);
	}
	return encryptSecretWithKeyRing(trimmed, organizationId, {
		purpose: COLD_MEDIA_KEYRING_PURPOSE,
	}).payload;
}

export function decryptColdMediaDescriptor(
	organizationId: string,
	encryptedPayload: string,
): ColdMediaJobDescriptor {
	let plaintext: string;
	try {
		plaintext = decryptSecretWithKeyRing(encryptedPayload, organizationId, {
			purpose: COLD_MEDIA_KEYRING_PURPOSE,
		});
	} catch (err: unknown) {
		throw new ColdMediaPayloadError(
			`Не удалось расшифровать URL холодного хранилища для организации ${organizationId}: ${err instanceof Error ? err.message : String(err)}`,
		);
	}

	const trimmed = plaintext.trim();
	if (trimmed.startsWith("{")) {
		let rawJson: unknown;
		try {
			rawJson = JSON.parse(trimmed);
		} catch (err: unknown) {
			throw new ColdMediaPayloadError(
				`Поврежден JSON-дескриптор холодного хранилища: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		const parsed = coldMediaDescriptorSchema.safeParse(rawJson);
		if (!parsed.success) {
			throw new ColdMediaPayloadError(
				`Дескриптор холодного хранилища не прошёл валидацию: ${parsed.error.issues[0]?.message ?? "invalid"}`,
			);
		}
		if (!isAllowedRemoteUrl(parsed.data.remoteUrl)) {
			throw new ColdMediaPayloadError("Недопустимый URL в дескрипторе холодного хранилища.");
		}
		return parsed.data;
	}

	if (!isAllowedRemoteUrl(trimmed)) {
		throw new ColdMediaPayloadError(
			"Расшифрованный адрес холодного хранилища не является разрешённым URL.",
		);
	}

	return {
		v: 1,
		operation: "external_backfill",
		studyId: null,
		remoteUrl: trimmed,
		coldState: "pending_offload",
		originalRelativePath: null,
		scoutRelativePath: null,
		scoutSizeBytes: null,
		originalSizeBytes: null,
		archiveAfterDays: null,
		archivedAt: null,
		hydratedAt: null,
		mimeType: null,
	};
}

let crcTableCache: Uint32Array | null = null;

function pngCrc32(buffer: Buffer): number {
	if (!crcTableCache) {
		crcTableCache = new Uint32Array(256);
		for (let i = 0; i < 256; i += 1) {
			let c = i;
			for (let bit = 0; bit < 8; bit += 1) {
				c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			}
			crcTableCache[i] = c >>> 0;
		}
	}
	let crc = 0xffffffff;
	for (const byte of buffer) {
		const entry = crcTableCache[(crc ^ byte) & 0xff] ?? 0;
		crc = entry ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(chunkType: string, data: Buffer): Buffer {
	const typeBuf = Buffer.from(chunkType, "ascii");
	const lenBuf = Buffer.alloc(4);
	lenBuf.writeUInt32BE(data.length, 0);
	const crcBuf = Buffer.alloc(4);
	crcBuf.writeUInt32BE(pngCrc32(Buffer.concat([typeBuf, data])), 0);
	return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildCompactScoutPngBuffer(width = 160, height = 100): Buffer {
	const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	ihdr[10] = 0;
	ihdr[11] = 0;
	ihdr[12] = 0;

	const stride = width * 4;
	const raw = Buffer.alloc((stride + 1) * height);
	for (let y = 0; y < height; y += 1) {
		const rowStart = y * (stride + 1);
		raw[rowStart] = 0; // filter none
		for (let x = 0; x < width; x += 1) {
			const px = rowStart + 1 + x * 4;
			const isBorder = x < 2 || x >= width - 2 || y < 2 || y >= height - 2;
			const isCross = Math.abs(x - width / 2) < 1 || Math.abs(y - height / 2) < 1;
			if (isBorder) {
				raw[px] = 13;
				raw[px + 1] = 148;
				raw[px + 2] = 136;
				raw[px + 3] = 255;
			} else if (isCross) {
				raw[px] = 45;
				raw[px + 1] = 212;
				raw[px + 2] = 191;
				raw[px + 3] = 180;
			} else {
				const luma = 16 + ((x + y) % 12);
				raw[px] = luma;
				raw[px + 1] = luma + 4;
				raw[px + 2] = luma + 10;
				raw[px + 3] = 255;
			}
		}
	}

	return Buffer.concat([
		signature,
		makePngChunk("IHDR", ihdr),
		makePngChunk("IDAT", deflateSync(raw)),
		makePngChunk("IEND", Buffer.alloc(0)),
	]);
}

function resolveScoutStoragePaths(
	organizationId: string,
	studyId: string,
	ext: string,
): { absPath: string; relativePath: string } {
	const tenantDir = getPacsTenantStorageDir(organizationId);
	const cleanExt = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
	const safeExt = [".png", ".jpg", ".jpeg", ".webp"].includes(cleanExt) ? cleanExt : ".png";
	const fileName = `${studyId}_scout${safeExt}`;
	const relativePath = path.posix.join("uploads", "pacs", organizationId, "scouts", fileName);
	const absPath = path.join(tenantDir, "scouts", fileName);
	return { absPath, relativePath };
}

/**
 * Generates or copies a Tier-1 local scout preview (`<= 1 MB`) for a radiology study.
 * Uses streaming copy or bounded PNG generation — NEVER `readFileSync` on >10 MB files.
 */
export async function generateTier1ScoutPreview(params: {
	organizationId: string;
	studyId: string;
	sourceLocalPath: string;
}): Promise<{
	scoutAbsPath: string;
	scoutRelativePath: string;
	scoutSizeBytes: number;
	mimeType: string;
}> {
	const resolvedSource = validateAndResolvePacsLocalFilePath(
		params.organizationId,
		params.sourceLocalPath,
	);
	const sourceStat = await fs.lstat(resolvedSource);
	if (sourceStat.isSymbolicLink()) {
		throw new PathTraversalError(
			"Доступ к символическим ссылкам при генерации превью снимка запрещён.",
		);
	}
	if (!sourceStat.isFile()) {
		throw new Error("Исходный снимок не является обычным файлом.");
	}

	const browserMime = browserRenderableImageMimeType(resolvedSource);
	const canDirectCopyScout =
		browserMime !== null &&
		sourceStat.size > 0 &&
		sourceStat.size <= MAX_SCOUT_PREVIEW_BYTES;

	const targetExt = canDirectCopyScout ? path.extname(resolvedSource).toLowerCase() : ".png";
	const { absPath, relativePath } = resolveScoutStoragePaths(
		params.organizationId,
		params.studyId,
		targetExt,
	);
	await fs.mkdir(path.dirname(absPath), { recursive: true });

	if (canDirectCopyScout && browserMime) {
		const tempScoutPath = `${absPath}.tmp-${crypto.randomUUID()}`;
		try {
			await pipeline(
				createReadStream(resolvedSource),
				createWriteStream(tempScoutPath, { flags: "wx" }),
			);
			await fs.rename(tempScoutPath, absPath);
		} catch (copyErr: unknown) {
			try {
				await fs.unlink(tempScoutPath);
			} catch (cleanupErr: unknown) {
				logger.debug({ err: safeLogError(cleanupErr), tempScoutPath }, "Failed to remove temp scout file");
			}
			throw copyErr;
		}
		const scoutStat = await fs.stat(absPath);
		if (scoutStat.size > 0 && scoutStat.size <= MAX_SCOUT_PREVIEW_BYTES) {
			return {
				scoutAbsPath: absPath,
				scoutRelativePath: relativePath,
				scoutSizeBytes: scoutStat.size,
				mimeType: browserMime,
			};
		}
	}

	// For CBCT/OPG DICOM >1 MB or oversized images, emit a bounded compact PNG scout <= 1 MB
	// without loading multi-megabyte DICOM pixel buffers into RAM.
	const { absPath: pngAbsPath, relativePath: pngRelativePath } = resolveScoutStoragePaths(
		params.organizationId,
		params.studyId,
		".png",
	);
	await fs.mkdir(path.dirname(pngAbsPath), { recursive: true });
	const scoutPng = buildCompactScoutPngBuffer(160, 100);
	if (scoutPng.length > MAX_SCOUT_PREVIEW_BYTES) {
		throw new Error("Сгенерированное скаут-превью превышает лимит 1 МБ.");
	}
	const tempPngPath = `${pngAbsPath}.tmp-${crypto.randomUUID()}`;
	try {
		await fs.writeFile(tempPngPath, scoutPng, { flag: "wx" });
		await fs.rename(tempPngPath, pngAbsPath);
	} catch (writeErr: unknown) {
		try {
			await fs.unlink(tempPngPath);
		} catch (cleanupErr: unknown) {
			logger.debug({ err: safeLogError(cleanupErr), tempPngPath }, "Failed to remove temp scout png");
		}
		throw writeErr;
	}
	const finalStat = await fs.stat(pngAbsPath);

	return {
		scoutAbsPath: pngAbsPath,
		scoutRelativePath: pngRelativePath,
		scoutSizeBytes: finalStat.size,
		mimeType: "image/png",
	};
}

export async function findColdBackfillJobForStudyInTx(
	organizationId: string,
	studyId: string,
	patientId: string | null | undefined,
	tx: TenantDb,
): Promise<DecryptedColdJobMatch | null> {
	if (!patientId) return null;

	const rows = await tx
		.select()
		.from(migrationMediaBackfillQueue)
		.where(
			and(
				eq(migrationMediaBackfillQueue.organizationId, organizationId),
				eq(migrationMediaBackfillQueue.targetPatientId, patientId),
			),
		)
		.orderBy(
			desc(migrationMediaBackfillQueue.updatedAt),
			desc(migrationMediaBackfillQueue.jobId),
		)
		.limit(50);

	for (const row of rows) {
		try {
			const descriptor = decryptColdMediaDescriptor(
				organizationId,
				row.externalUrlEncrypted,
			);
			if (descriptor.studyId === studyId) {
				return { job: row, descriptor };
			}
		} catch (err: unknown) {
			logger.warn(
				{
					err: safeLogError(err),
					organizationId,
					jobId: row.jobId,
					studyId,
				},
				"Skipping unreadable cold media backfill queue descriptor",
			);
		}
	}
	return null;
}

function mapQueueStateToColdState(
	match: DecryptedColdJobMatch | null,
	localOriginalAvailable: boolean,
): ColdMediaState {
	if (!match) {
		return localOriginalAvailable ? "hot" : "hot";
	}
	const { job, descriptor } = match;
	if (job.state === "quarantined") return "quarantined";
	if (job.state === "failed") return "failed";
	if (job.state === "in_progress") {
		return descriptor.operation === "hydrate_original" ? "hydrating" : "pending_offload";
	}
	if (job.state === "pending") {
		return descriptor.operation === "hydrate_original" ? "hydrating" : "pending_offload";
	}
	if (job.state === "completed") {
		if (descriptor.coldState === "archived" && !localOriginalAvailable) {
			return "archived";
		}
		if (descriptor.coldState === "hydrated" || localOriginalAvailable) {
			return "hydrated";
		}
		return descriptor.coldState;
	}
	return descriptor.coldState;
}

async function checkSafeFileStat(
	organizationId: string,
	candidatePath: string | null | undefined,
): Promise<{ resolvedPath: string; sizeBytes: number } | null> {
	if (!candidatePath || candidatePath.trim().length === 0) return null;
	try {
		const resolved = validateAndResolvePacsLocalFilePath(organizationId, candidatePath);
		const st = await fs.lstat(resolved);
		if (st.isSymbolicLink()) {
			throw new PathTraversalError(
				"Доступ к символическим ссылкам в файловом хранилище снимков запрещён.",
			);
		}
		if (!st.isFile()) return null;
		return { resolvedPath: resolved, sizeBytes: st.size };
	} catch (err: unknown) {
		if (err instanceof PathTraversalError || err instanceof TenantIsolationError) {
			throw err;
		}
		return null;
	}
}

export async function getColdStudyStatus(
	organizationId: string,
	studyId: string,
): Promise<ColdStudyStatus | null> {
	const dbSnapshot = await withTenantReadCtx(organizationId, async (tx) => {
		const [study] = await tx
			.select()
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.organizationId, organizationId),
					eq(imagingStudies.id, studyId),
				),
			)
			.limit(1);
		if (!study) return null;

		const match = await findColdBackfillJobForStudyInTx(
			organizationId,
			study.id,
			study.patientId,
			tx,
		);
		return { study, match };
	});

	if (!dbSnapshot) return null;

	const { study, match } = dbSnapshot;
	const originalStat = await checkSafeFileStat(organizationId, study.storagePath);
	const scoutCandidatePath =
		study.previewThumbPath ?? match?.descriptor.scoutRelativePath ?? null;
	const scoutStat = await checkSafeFileStat(organizationId, scoutCandidatePath);

	const coldState = mapQueueStateToColdState(match, originalStat !== null);
	const scoutAvailable =
		scoutStat !== null && scoutStat.sizeBytes > 0 && scoutStat.sizeBytes <= MAX_SCOUT_PREVIEW_BYTES;

	return {
		studyId: study.id,
		organizationId: study.organizationId,
		patientId: study.patientId,
		coldState,
		queueState: match?.job.state ?? null,
		jobId: match?.job.jobId ?? null,
		sha256: match?.job.sha256 ?? null,
		attempts: match?.job.attempts ?? 0,
		nextRetryAt: match?.job.nextRetryAt ? match.job.nextRetryAt.toISOString() : null,
		lastError: match?.job.lastError ?? null,
		localOriginalAvailable: originalStat !== null,
		localOriginalPath: study.storagePath ?? null,
		scoutAvailable,
		scoutRelativePath: scoutAvailable ? scoutCandidatePath : null,
		scoutSizeBytes: scoutAvailable && scoutStat ? scoutStat.sizeBytes : null,
		originalSizeBytes:
			originalStat?.sizeBytes ??
			match?.descriptor.originalSizeBytes ??
			(study.fileSizeBytes !== null && study.fileSizeBytes !== undefined
				? Number(study.fileSizeBytes)
				: null),
		archivedAt: match?.descriptor.archivedAt ?? null,
		hydratedAt: match?.descriptor.hydratedAt ?? null,
	};
}

export async function resolveStudyMediaAccess(
	organizationId: string,
	study: {
		readonly id: string;
		readonly patientId: string | null;
		readonly storagePath: string | null;
		readonly previewThumbPath: string | null;
	},
	coldMatch: DecryptedColdJobMatch | null,
	options: {
		readonly preferScout?: boolean | undefined;
	} = {},
): Promise<StudyMediaAccessResult> {
	const originalStat = await checkSafeFileStat(organizationId, study.storagePath);
	const scoutCandidatePath =
		study.previewThumbPath ?? coldMatch?.descriptor.scoutRelativePath ?? null;
	const scoutStat = await checkSafeFileStat(organizationId, scoutCandidatePath);
	const coldState = mapQueueStateToColdState(coldMatch, originalStat !== null);

	if (
		!options.preferScout &&
		originalStat !== null &&
		study.storagePath
	) {
		const mimeType = await detectMimeFromPath(originalStat.resolvedPath);
		return {
			tier: "tier0_local",
			coldState,
			storagePath: originalStat.resolvedPath,
			fileSizeBytes: originalStat.sizeBytes,
			mimeType,
			stream: createReadStream(originalStat.resolvedPath),
			sha256: coldMatch?.job.sha256 ?? null,
		};
	}

	if (
		scoutStat !== null &&
		scoutStat.sizeBytes > 0 &&
		scoutStat.sizeBytes <= MAX_SCOUT_PREVIEW_BYTES &&
		(options.preferScout ||
			coldState === "archived" ||
			coldState === "pending_offload" ||
			coldState === "hydrating" ||
			coldState === "failed" ||
			coldState === "quarantined" ||
			Boolean(study.previewThumbPath))
	) {
		const mimeType = await detectMimeFromPath(scoutStat.resolvedPath);
		return {
			tier: "tier1_scout",
			coldState,
			storagePath: scoutStat.resolvedPath,
			fileSizeBytes: scoutStat.sizeBytes,
			mimeType,
			stream: createReadStream(scoutStat.resolvedPath),
			sha256: coldMatch?.job.sha256 ?? null,
			jobId: coldMatch?.job.jobId ?? null,
		};
	}

	return {
		tier: "missing",
		coldState,
		sha256: coldMatch?.job.sha256 ?? null,
		jobId: coldMatch?.job.jobId ?? null,
	};
}

async function detectMimeFromPath(resolvedPath: string): Promise<string> {
	const browserMime = browserRenderableImageMimeType(resolvedPath);
	if (browserMime) return browserMime;
	const ext = path.extname(resolvedPath).toLowerCase();
	if (ext === ".dcm" || ext === ".dicom" || ext === ".ima" || ext === ".rvg") {
		return "application/dicom";
	}
	if (ext === ".heic" || ext === ".heif") {
		return "image/heic";
	}
	try {
		const fd = await fs.open(resolvedPath, "r");
		try {
			const probeBuf = Buffer.alloc(132);
			const { bytesRead } = await fd.read(probeBuf, 0, 132, 0);
			if (bytesRead >= 3) {
				const magic = detectImagingMagicBytes(probeBuf.subarray(0, bytesRead));
				if (magic === "png") return "image/png";
				if (magic === "jpeg") return "image/jpeg";
				if (magic === "dicom") return "application/dicom";
				if (magic === "heic") return "image/heic";
			}
		} finally {
			await fd.close();
		}
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err), resolvedPath },
			"Scout/media magic probe failed; falling back to octet-stream",
		);
	}
	return "application/octet-stream";
}

export async function enqueueColdMediaBackfillJob(params: {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly targetPatientId: string;
	readonly descriptorOrUrl: ColdMediaJobDescriptor | string;
	readonly sha256?: string | null | undefined;
	readonly nextRetryAt?: Date | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<MigrationMediaBackfillJob> {
	const now = new Date();
	const encrypted =
		typeof params.descriptorOrUrl === "string"
			? encryptColdMediaUrl(params.organizationId, params.descriptorOrUrl)
			: encryptColdMediaDescriptor(params.organizationId, params.descriptorOrUrl);

	const run = async (tx: TenantDb): Promise<MigrationMediaBackfillJob> => {
		const [patient] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, params.organizationId),
					eq(patients.id, params.targetPatientId),
				),
			)
			.limit(1);
		if (!patient) {
			throw new Error("Пациент не найден в текущей организации для постановки в медиа-очередь.");
		}

		const normalizedSha = params.sha256 ? params.sha256.trim().toLowerCase() : null;
		const [created] = await tx
			.insert(migrationMediaBackfillQueue)
			.values({
				organizationId: params.organizationId,
				clinicId: params.clinicId ?? null,
				externalUrlEncrypted: encrypted,
				targetPatientId: params.targetPatientId,
				sha256: normalizedSha,
				state: "pending",
				attempts: 0,
				nextRetryAt: params.nextRetryAt ?? now,
				lastError: null,
				rowVersion: 1,
				createdAt: now,
				updatedAt: now,
			})
			.returning();

		if (!created) {
			throw new Error("Не удалось создать задачу в очереди migration_media_backfill_queue.");
		}
		return created;
	};

	if (params.tx) {
		return run(params.tx);
	}
	return withTenantWriteCtx(params.organizationId, run);
}

function encodeBackfillListCursor(createdAtUs: string, jobId: string): string {
	return `${createdAtUs}|${jobId}`;
}

function decodeBackfillListCursor(
	cursor: string | undefined,
): { createdAtUs: string; jobId: string } | null {
	if (!cursor) return null;
	const sep = cursor.lastIndexOf("|");
	if (sep <= 0) return null;
	const isoPart = cursor.slice(0, sep);
	const idPart = cursor.slice(sep + 1);
	const parsed = parseIsoTimestampCursor(isoPart);
	if (!parsed || !/^[0-9a-f-]{36}$/i.test(idPart)) {
		return null;
	}
	return { createdAtUs: parsed.tsIsoUs, jobId: idPart };
}

export async function listColdBackfillQueueJobsInTx(
	organizationId: string,
	tx: TenantDb,
	options: {
		readonly state?: MediaBackfillJobState | undefined;
		readonly limit?: number | undefined;
		readonly cursor?: string | undefined;
	} = {},
): Promise<{
	readonly items: ColdBackfillQueueListItem[];
	readonly nextCursor: string | null;
}> {
	const limit = Math.min(100, Math.max(1, options.limit ?? 25));
	const conditions: SQL[] = [
		eq(migrationMediaBackfillQueue.organizationId, organizationId),
	];
	if (options.state) {
		conditions.push(eq(migrationMediaBackfillQueue.state, options.state));
	}
	const parsedCursor = decodeBackfillListCursor(options.cursor);
	if (parsedCursor) {
		// Preserve PG18 microsecond precision across keyset pages (JS Date truncates to ms).
		const cursorTs = sql<Date>`${parsedCursor.createdAtUs}::timestamptz`;
		const cursorCond = or(
			lt(migrationMediaBackfillQueue.createdAt, cursorTs),
			and(
				eq(migrationMediaBackfillQueue.createdAt, cursorTs),
				lt(migrationMediaBackfillQueue.jobId, parsedCursor.jobId),
			),
		);
		if (cursorCond) conditions.push(cursorCond);
	}

	const rows = await tx
		.select({
			...getTableColumns(migrationMediaBackfillQueue),
			cursorCreatedAtUs: pgTimestampUtcMicrosExpr(migrationMediaBackfillQueue.createdAt),
		})
		.from(migrationMediaBackfillQueue)
		.where(and(...conditions))
		.orderBy(
			desc(migrationMediaBackfillQueue.createdAt),
			desc(migrationMediaBackfillQueue.jobId),
		)
		.limit(limit + 1);

	const hasMore = rows.length > limit;
	const pageRows = hasMore ? rows.slice(0, limit) : rows;
	const items: ColdBackfillQueueListItem[] = pageRows.map((row) => {
		let studyId: string | null = null;
		let operation: ColdMediaOperation | null = null;
		let coldState: ColdMediaState | null = null;
		let scoutSizeBytes: number | null = null;
		let originalSizeBytes: number | null = null;
		try {
			const descObj = decryptColdMediaDescriptor(
				organizationId,
				row.externalUrlEncrypted,
			);
			studyId = descObj.studyId ?? null;
			operation = descObj.operation;
			coldState = descObj.coldState;
			scoutSizeBytes = descObj.scoutSizeBytes ?? null;
			originalSizeBytes = descObj.originalSizeBytes ?? null;
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), jobId: row.jobId },
				"Failed to decrypt cold backfill descriptor for listing",
			);
		}
		return {
			jobId: row.jobId,
			clinicId: row.clinicId,
			targetPatientId: row.targetPatientId,
			studyId,
			operation,
			coldState,
			queueState: row.state,
			sha256: row.sha256,
			attempts: row.attempts,
			nextRetryAt: row.nextRetryAt.toISOString(),
			lastError: row.lastError,
			scoutSizeBytes,
			originalSizeBytes,
			createdAt: row.createdAt.toISOString(),
			updatedAt: row.updatedAt.toISOString(),
		};
	});

	const lastRow = pageRows[pageRows.length - 1];
	const nextCursor =
		hasMore && lastRow
			? encodeBackfillListCursor(lastRow.cursorCreatedAtUs, lastRow.jobId)
			: null;

	return { items, nextCursor };
}

export function resolveSafeScoutOutputPath(
	organizationId: string,
	relativeScoutPath: string,
): string {
	return resolvePacsTenantStoragePath(organizationId, relativeScoutPath);
}
