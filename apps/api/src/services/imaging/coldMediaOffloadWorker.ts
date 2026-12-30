/**
 * coldMediaOffloadWorker.ts — Streaming Cold Media Offload & Backfill Worker (H-65).
 *
 * Guarantees:
 * - Zero `readFileSync` on DICOM/ZIP > 10 MB: strictly `node:stream/promises` `pipeline` + `createReadStream`/`createWriteStream`.
 * - Keyset + `FOR UPDATE SKIP LOCKED` claiming in short `withTenantWriteCtx` transactions (`FORCE RLS`).
 * - Zero open PG transactions during HTTP/volume transfers (`tx` closed before I/O, reopened only for commit/backoff).
 * - Mandatory SHA-256 verification on download/hydration with hard quarantine on hash mismatch.
 * - Exponential backoff (`attempts`, `next_retry_at`) on transient `503` / network failures.
 */

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
	and,
	asc,
	eq,
	gt,
	inArray,
	isNotNull,
	lte,
	or,
	sql,
} from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { combineAbortSignals } from "../../lib/outboundCircuitBreaker.js";
import {
	imagingStudies,
	type MigrationMediaBackfillJob,
	migrationMediaBackfillQueue,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	getPacsTenantStorageDir,
	PathTraversalError,
	resolvePacsTenantStoragePath,
	TenantIsolationError,
	validateAndResolvePacsLocalFilePath,
} from "./localPacsSanitizer.js";
import {
	type ColdMediaJobDescriptor,
	ColdMediaPayloadError,
	decryptColdMediaDescriptor,
	encryptColdMediaDescriptor,
	findColdBackfillJobForStudyInTx,
	generateTier1ScoutPreview,
} from "./mediaVaultService.js";

const logger = createApiLogger("coldMediaOffloadWorker");

export const DEFAULT_ARCHIVE_AFTER_DAYS = 90;
export const DEFAULT_BACKFILL_BATCH_SIZE = 5;
export const DEFAULT_MAX_RETRY_ATTEMPTS = 5;
export const DEFAULT_BASE_BACKOFF_MS = 1_000;
export const DEFAULT_MAX_BACKOFF_MS = 3_600_000;
export const DEFAULT_TRANSFER_TIMEOUT_MS = 30_000;

export class ColdMediaHashMismatchError extends Error {
	readonly expectedSha256: string;
	readonly actualSha256: string;

	constructor(expectedSha256: string, actualSha256: string) {
		super(
			`SHA256_MISMATCH: ожидался хэш ${expectedSha256}, получен ${actualSha256}. Файл отклонён и помещён в карантин.`,
		);
		this.name = "ColdMediaHashMismatchError";
		this.expectedSha256 = expectedSha256;
		this.actualSha256 = actualSha256;
	}
}

export class ColdMediaTransientError extends Error {
	readonly statusCode: number;

	constructor(statusCode: number, message: string) {
		super(message);
		this.name = "ColdMediaTransientError";
		this.statusCode = statusCode;
	}
}

export class ColdMediaSecurityError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ColdMediaSecurityError";
	}
}

export interface RemoteColdUploadInput {
	readonly organizationId: string;
	readonly studyId: string;
	readonly fileName: string;
	readonly fileSizeBytes: number;
	readonly sha256: string;
	readonly createSourceStream: () => NodeJS.ReadableStream;
}

export interface RemoteColdUploadResult {
	readonly remoteUrl: string;
	readonly remoteSha256?: string | undefined;
}

export interface ColdMediaWorkerDeps {
	readonly fetchFn?: typeof fetch | undefined;
	readonly remoteUploadFn?:
		| ((input: RemoteColdUploadInput) => Promise<RemoteColdUploadResult>)
		| undefined;
	readonly coldVolumeRoot?: string | undefined;
	readonly coldBaseUrl?: string | undefined;
	readonly nowProvider?: (() => Date) | undefined;
	readonly timeoutMs?: number | undefined;
	readonly baseBackoffMs?: number | undefined;
	readonly maxBackoffMs?: number | undefined;
	readonly maxAttempts?: number | undefined;
	readonly onBeforeTransfer?:
		| ((job: MigrationMediaBackfillJob) => Promise<void> | void)
		| undefined;
}

export interface ArchiveStudyResult {
	readonly studyId: string;
	readonly jobId: string;
	readonly coldState: "archived";
	readonly queueState: "completed";
	readonly sha256: string;
	readonly originalSizeBytes: number;
	readonly scoutRelativePath: string;
	readonly scoutSizeBytes: number;
	readonly localOriginalRemoved: boolean;
}

export interface HydrateStudyResult {
	readonly studyId: string;
	readonly hydrated: boolean;
	readonly alreadyLocal: boolean;
	readonly storagePath: string;
	readonly sha256: string | null;
	readonly fileSizeBytes: number;
	readonly scoutRelativePath: string | null;
}

export interface BackfillJobOutcome {
	readonly jobId: string;
	readonly state: "completed" | "failed" | "quarantined";
	readonly coldState: string | null;
	readonly sha256: string | null;
	readonly attempts: number;
	readonly nextRetryAt: string;
	readonly lastError: string | null;
	readonly storagePath: string | null;
}

export interface BackfillBatchResult {
	readonly claimedCount: number;
	readonly completedCount: number;
	readonly failedCount: number;
	readonly quarantinedCount: number;
	readonly nextCursor: { readonly nextRetryAt: string; readonly jobId: string } | null;
	readonly outcomes: BackfillJobOutcome[];
}

export function getColdMediaVolumeRoot(overrideRoot?: string): string {
	const raw =
		overrideRoot?.trim() ||
		process.env.DENTE_COLD_MEDIA_VOLUME_ROOT?.trim() ||
		path.resolve(process.cwd(), "uploads", "cold-volume");
	return path.resolve(raw);
}

export function resolveSafeColdVolumePath(
	coldVolumeRoot: string,
	organizationId: string,
	fileName: string,
): string {
	if (!organizationId || !/^[a-zA-Z0-9_-]+$/.test(organizationId)) {
		throw new TenantIsolationError("Некорректный идентификатор организации для холодного тома.");
	}
	if (!fileName || fileName.includes("\0") || fileName.includes("..")) {
		throw new PathTraversalError("Некорректное имя файла для холодного тома.");
	}
	const base = path.posix.basename(fileName.replaceAll("\\", "/"));
	if (!base || base === "." || base === "..") {
		throw new PathTraversalError("Пустое имя файла для холодного тома.");
	}
	const orgRoot = path.resolve(coldVolumeRoot, organizationId);
	const resolved = path.resolve(orgRoot, base);
	if (!resolved.startsWith(orgRoot + path.sep)) {
		throw new PathTraversalError("Попытка выхода за пределы каталога организации в холодном томе.");
	}
	return resolved;
}

function parseColdVolumeUri(
	remoteUrl: string,
	coldVolumeRoot: string,
	expectedOrganizationId: string,
): string {
	const parsed = new URL(remoteUrl);
	if (parsed.protocol !== "coldvol:") {
		throw new ColdMediaSecurityError("Ожидался протокол coldvol:// для локального холодного тома.");
	}
	const urlOrgId = parsed.hostname;
	if (!urlOrgId || urlOrgId !== expectedOrganizationId) {
		throw new TenantIsolationError(
			"Холодный объект принадлежит другой организации.",
		);
	}
	const fileName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
	return resolveSafeColdVolumePath(coldVolumeRoot, expectedOrganizationId, fileName);
}

function assertAllowedDownloadUrl(rawUrl: string): URL {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		throw new ColdMediaSecurityError("Некорректный URL источника холодного медиа.");
	}
	if (
		parsed.protocol !== "https:" &&
		parsed.protocol !== "http:" &&
		parsed.protocol !== "coldvol:"
	) {
		throw new ColdMediaSecurityError(
			`Недопустимый протокол удалённого хранилища: ${parsed.protocol}`,
		);
	}
	return parsed;
}

export function computeExponentialBackoffMs(
	attemptsBeforeFailure: number,
	baseBackoffMs = DEFAULT_BASE_BACKOFF_MS,
	maxBackoffMs = DEFAULT_MAX_BACKOFF_MS,
): number {
	const safeAttempts = Math.max(0, Math.min(30, Math.trunc(attemptsBeforeFailure)));
	const raw = baseBackoffMs * 2 ** safeAttempts;
	return Math.min(maxBackoffMs, Math.max(baseBackoffMs, raw));
}

async function computeFileSha256Streaming(filePath: string): Promise<{
	sha256: string;
	sizeBytes: number;
}> {
	const hash = createHash("sha256");
	let sizeBytes = 0;
	const inspector = new Transform({
		transform(chunk: Buffer, _enc, cb) {
			sizeBytes += chunk.length;
			hash.update(chunk);
			cb(null, chunk);
		},
	});
	const sink = new Transform({
		transform(_chunk, _enc, cb) {
			cb();
		},
	});
	await pipeline(createReadStream(filePath), inspector, sink);
	return { sha256: hash.digest("hex"), sizeBytes };
}

async function* iterateWebReadableStream(
	body: ReadableStream<Uint8Array>,
): AsyncGenerator<Uint8Array, void, void> {
	const reader = body.getReader();
	try {
		while (true) {
			const chunk = await reader.read();
			if (chunk.done) break;
			if (chunk.value) {
				yield chunk.value;
			}
		}
	} finally {
		reader.releaseLock();
	}
}

async function streamUploadViaNodeHttp(params: {
	url: string;
	filePath: string;
	fileSizeBytes: number;
	sha256: string;
	timeoutMs: number;
}): Promise<void> {
	const parsed = new URL(params.url);
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new ColdMediaSecurityError(
			`Недопустимый протокол загрузки: ${parsed.protocol}`,
		);
	}
	const transport = parsed.protocol === "https:" ? https : http;
	const { signal, cleanup } = combineAbortSignals(params.timeoutMs);

	try {
		await new Promise<void>((resolve, reject) => {
			const req = transport.request(
				parsed,
				{
					method: "PUT",
					signal,
					headers: {
						"Content-Type": "application/octet-stream",
						"Content-Length": String(params.fileSizeBytes),
						"X-Dente-Sha256": params.sha256,
					},
				},
				(res) => {
					res.resume();
					const status = res.statusCode ?? 500;
					if (status >= 200 && status < 300) {
						resolve();
						return;
					}
					if (status === 503 || status === 429 || status >= 500) {
						reject(
							new ColdMediaTransientError(
								status,
								`Сервер холодного архива временно недоступен (HTTP ${status}).`,
							),
						);
						return;
					}
					reject(new Error(`Ошибка выгрузки в холодное хранилище: HTTP ${status}`));
				},
			);

			req.on("error", (err) => {
				if (err instanceof ColdMediaTransientError) {
					reject(err);
					return;
				}
				reject(
					new ColdMediaTransientError(
						503,
						`Сетевая ошибка выгрузки в холодное хранилище: ${err.message}`,
					),
				);
			});

			pipeline(createReadStream(params.filePath), req).catch((err: unknown) => {
				req.destroy();
				reject(err);
			});
		});
	} finally {
		cleanup();
	}
}

async function streamUploadToColdTarget(params: {
	organizationId: string;
	studyId: string;
	localOriginalAbsPath: string;
	deps: ColdMediaWorkerDeps;
}): Promise<{
	remoteUrl: string;
	sha256: string;
	originalSizeBytes: number;
}> {
	const { sha256, sizeBytes } = await computeFileSha256Streaming(
		params.localOriginalAbsPath,
	);
	const rawBase = path.basename(params.localOriginalAbsPath);
	const safeName = `${params.studyId}_${rawBase.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

	if (params.deps.remoteUploadFn) {
		const res = await params.deps.remoteUploadFn({
			organizationId: params.organizationId,
			studyId: params.studyId,
			fileName: safeName,
			fileSizeBytes: sizeBytes,
			sha256,
			createSourceStream: () => createReadStream(params.localOriginalAbsPath),
		});
		if (
			res.remoteSha256 &&
			res.remoteSha256.toLowerCase() !== sha256.toLowerCase()
		) {
			throw new ColdMediaHashMismatchError(sha256, res.remoteSha256);
		}
		return {
			remoteUrl: res.remoteUrl,
			sha256,
			originalSizeBytes: sizeBytes,
		};
	}

	const configuredBaseUrl =
		params.deps.coldBaseUrl?.trim() || process.env.DENTE_COLD_MEDIA_BASE_URL?.trim();
	if (configuredBaseUrl) {
		const targetUrl = new URL(
			`${encodeURIComponent(params.organizationId)}/${encodeURIComponent(safeName)}`,
			configuredBaseUrl.endsWith("/") ? configuredBaseUrl : `${configuredBaseUrl}/`,
		).toString();
		await streamUploadViaNodeHttp({
			url: targetUrl,
			filePath: params.localOriginalAbsPath,
			fileSizeBytes: sizeBytes,
			sha256,
			timeoutMs: params.deps.timeoutMs ?? DEFAULT_TRANSFER_TIMEOUT_MS,
		});
		return {
			remoteUrl: targetUrl,
			sha256,
			originalSizeBytes: sizeBytes,
		};
	}

	// Default Tier-2 destination: isolated external cold volume directory (streaming pipeline)
	const coldVolumeRoot = getColdMediaVolumeRoot(params.deps.coldVolumeRoot);
	const targetColdPath = resolveSafeColdVolumePath(
		coldVolumeRoot,
		params.organizationId,
		safeName,
	);
	await fs.mkdir(path.dirname(targetColdPath), { recursive: true });
	const tmpColdPath = `${targetColdPath}.${Date.now()}.tmp`;
	try {
		await pipeline(
			createReadStream(params.localOriginalAbsPath),
			createWriteStream(tmpColdPath),
		);
		await fs.rename(tmpColdPath, targetColdPath);
	} catch (err) {
		await fs.unlink(tmpColdPath).catch((unlinkErr: unknown) => {
			logger.debug({ err: safeLogError(unlinkErr), tmpColdPath }, "Cleanup temp cold volume file failed");
		});
		throw err;
	}

	return {
		remoteUrl: `coldvol://${params.organizationId}/${encodeURIComponent(safeName)}`,
		sha256,
		originalSizeBytes: sizeBytes,
	};
}

async function streamDownloadAndVerifySha256(params: {
	organizationId: string;
	remoteUrl: string;
	expectedSha256: string | null;
	targetRelativePath: string;
	deps: ColdMediaWorkerDeps;
}): Promise<{
	resolvedLocalPath: string;
	relativePath: string;
	sha256: string;
	fileSizeBytes: number;
}> {
	const parsedUrl = assertAllowedDownloadUrl(params.remoteUrl);
	const tenantDir = getPacsTenantStorageDir(params.organizationId);
	await fs.mkdir(tenantDir, { recursive: true });

	const finalAbsPath = resolvePacsTenantStoragePath(
		params.organizationId,
		params.targetRelativePath,
	);
	await fs.mkdir(path.dirname(finalAbsPath), { recursive: true });
	// randomUUID вместо Math.random: предсказуемый суффикс временного файла
	// упрощает коллизии/подмену, UUIDv7 — принятый в репо паттерн.
	const tempAbsPath = path.join(
		tenantDir,
		`.hydrate_${Date.now()}_${randomUUID()}.tmp`,
	);

	const hash = createHash("sha256");
	let totalBytes = 0;
	const hasher = new Transform({
		transform(chunk: Buffer, _enc, cb) {
			totalBytes += chunk.length;
			hash.update(chunk);
			cb(null, chunk);
		},
	});

	try {
		if (parsedUrl.protocol === "coldvol:") {
			const coldRoot = getColdMediaVolumeRoot(params.deps.coldVolumeRoot);
			const coldFile = parseColdVolumeUri(
				params.remoteUrl,
				coldRoot,
				params.organizationId,
			);
			await pipeline(
				createReadStream(coldFile),
				hasher,
				createWriteStream(tempAbsPath),
			);
		} else {
			const fetchImpl = params.deps.fetchFn ?? fetch;
			const timeoutMs = params.deps.timeoutMs ?? DEFAULT_TRANSFER_TIMEOUT_MS;
			const { signal, cleanup } = combineAbortSignals(timeoutMs);
			try {
				let response: Response;
				try {
					response = await fetchImpl(params.remoteUrl, {
						method: "GET",
						signal,
					});
				} catch (err: unknown) {
					const msg = err instanceof Error ? err.message : String(err);
					throw new ColdMediaTransientError(
						503,
						`Сетевой сбой при скачивании холодного снимка: ${msg}`,
					);
				}

				if (
					response.status === 503 ||
					response.status === 429 ||
					response.status >= 500
				) {
					await response.body?.cancel().catch((cancelErr: unknown) => {
						logger.debug({ err: safeLogError(cancelErr) }, "Failed to cancel error response stream");
					});
					throw new ColdMediaTransientError(
						response.status,
						`Источник холодного снимка вернул HTTP ${response.status}`,
					);
				}

				if (!response.ok || !response.body) {
					await response.body?.cancel().catch((cancelErr: unknown) => {
						logger.debug({ err: safeLogError(cancelErr) }, "Failed to cancel non-ok response stream");
					});
					throw new Error(
						`Не удалось скачать холодный снимок: HTTP ${response.status}`,
					);
				}

				const bodyStream = Readable.from(iterateWebReadableStream(response.body));
				await pipeline(bodyStream, hasher, createWriteStream(tempAbsPath));
			} finally {
				cleanup();
			}
		}

		const actualSha256 = hash.digest("hex");
		if (
			params.expectedSha256 &&
			actualSha256.toLowerCase() !== params.expectedSha256.trim().toLowerCase()
		) {
			throw new ColdMediaHashMismatchError(
				params.expectedSha256.trim().toLowerCase(),
				actualSha256,
			);
		}

		await fs.rename(tempAbsPath, finalAbsPath);
		return {
			resolvedLocalPath: finalAbsPath,
			relativePath: params.targetRelativePath,
			sha256: actualSha256,
			fileSizeBytes: totalBytes,
		};
	} catch (err) {
		await fs.unlink(tempAbsPath).catch((unlinkErr: unknown) => {
			logger.debug(
				{ err: safeLogError(unlinkErr), tempAbsPath },
				"Failed to remove temp staging file after download failure",
			);
		});
		throw err;
	}
}

/**
 * Archives a single study's original file to cold storage:
 * 1. Reads metadata in short READ ONLY TX.
 * 2. Outside TX: generates <=1 MB Tier-1 scout preview, streams original to cold storage + SHA-256, removes hot original.
 * 3. Writes `migration_media_backfill_queue` (`external_url_encrypted`, `sha256`, `state='completed'`, `coldState='archived'`)
 *    and updates `imaging_studies.preview_thumb_path` in short READ WRITE TX.
 */
export async function archiveStudyToColdStorage(
	params: {
		readonly organizationId: string;
		readonly studyId: string;
		readonly archiveAfterDays?: number | undefined;
		readonly removeLocalOriginal?: boolean | undefined;
	},
	deps: ColdMediaWorkerDeps = {},
): Promise<ArchiveStudyResult> {
	const now = (deps.nowProvider ?? (() => new Date()))();
	const snapshot = await withTenantReadCtx(params.organizationId, async (tx) => {
		const [study] = await tx
			.select()
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.organizationId, params.organizationId),
					eq(imagingStudies.id, params.studyId),
				),
			)
			.limit(1);
		if (!study) return null;

		const existingMatch = await findColdBackfillJobForStudyInTx(
			params.organizationId,
			study.id,
			study.patientId,
			tx,
		);
		return { study, existingMatch };
	});

	if (!snapshot) {
		throw new Error("Исследование для архивации не найдено.");
	}
	const { study, existingMatch } = snapshot;
	if (!study.patientId) {
		throw new Error(
			"Архивация в очередь бэкфилла невозможна: исследование не привязано к пациенту.",
		);
	}
	const patientId = study.patientId;
	if (!study.storagePath || study.storagePath.trim().length === 0) {
		throw new Error("У исследования отсутствует путь к локальному файлу снимка.");
	}

	const localOriginalAbsPath = validateAndResolvePacsLocalFilePath(
		params.organizationId,
		study.storagePath,
	);

	// Streaming / bounded I/O strictly OUTSIDE PG transaction
	const scout = await generateTier1ScoutPreview({
		organizationId: params.organizationId,
		studyId: study.id,
		sourceLocalPath: study.storagePath,
	});

	const uploaded = await streamUploadToColdTarget({
		organizationId: params.organizationId,
		studyId: study.id,
		localOriginalAbsPath,
		deps,
	});

	const removeLocal = params.removeLocalOriginal !== false;
	let localOriginalRemoved = false;
	if (removeLocal) {
		await fs.unlink(localOriginalAbsPath);
		localOriginalRemoved = true;
	}

	const descriptor: ColdMediaJobDescriptor = {
		v: 1,
		operation: "cold_archive",
		studyId: study.id,
		remoteUrl: uploaded.remoteUrl,
		coldState: "archived",
		originalRelativePath: study.storagePath,
		scoutRelativePath: scout.scoutRelativePath,
		scoutSizeBytes: scout.scoutSizeBytes,
		originalSizeBytes: uploaded.originalSizeBytes,
		archiveAfterDays: params.archiveAfterDays ?? DEFAULT_ARCHIVE_AFTER_DAYS,
		archivedAt: now.toISOString(),
		hydratedAt: existingMatch?.descriptor.hydratedAt ?? null,
		mimeType: scout.mimeType,
	};
	const encryptedUrl = encryptColdMediaDescriptor(params.organizationId, descriptor);

	const jobId = await withTenantWriteCtx(params.organizationId, async (tx) => {
		await tx
			.update(imagingStudies)
			.set({
				previewThumbPath: scout.scoutRelativePath,
				previewGeneratedAt: now,
				fileSizeBytes: BigInt(uploaded.originalSizeBytes),
			})
			.where(
				and(
					eq(imagingStudies.organizationId, params.organizationId),
					eq(imagingStudies.id, study.id),
				),
			);

		if (existingMatch) {
			const [updatedJob] = await tx
				.update(migrationMediaBackfillQueue)
				.set({
					externalUrlEncrypted: encryptedUrl,
					sha256: uploaded.sha256,
					state: "completed",
					attempts: 0,
					lastError: null,
					rowVersion: sql`${migrationMediaBackfillQueue.rowVersion} + 1`,
					updatedAt: now,
				})
				.where(
					and(
						eq(migrationMediaBackfillQueue.organizationId, params.organizationId),
						eq(migrationMediaBackfillQueue.jobId, existingMatch.job.jobId),
					),
				)
				.returning({ jobId: migrationMediaBackfillQueue.jobId });
			if (updatedJob) return updatedJob.jobId;
		}

		const [insertedJob] = await tx
			.insert(migrationMediaBackfillQueue)
			.values({
				organizationId: params.organizationId,
				targetPatientId: patientId,
				externalUrlEncrypted: encryptedUrl,
				sha256: uploaded.sha256,
				state: "completed",
				attempts: 0,
				nextRetryAt: now,
				lastError: null,
				rowVersion: 1,
				createdAt: now,
				updatedAt: now,
			})
			.returning({ jobId: migrationMediaBackfillQueue.jobId });
		if (!insertedJob) {
			throw new Error("Не удалось сохранить запись архивации в migration_media_backfill_queue.");
		}
		return insertedJob.jobId;
	});

	return {
		studyId: study.id,
		jobId,
		coldState: "archived",
		queueState: "completed",
		sha256: uploaded.sha256,
		originalSizeBytes: uploaded.originalSizeBytes,
		scoutRelativePath: scout.scoutRelativePath,
		scoutSizeBytes: scout.scoutSizeBytes,
		localOriginalRemoved,
	};
}

/**
 * Keyset-paginated archival batch for CBCT/OPG studies older than `archiveAfterDays` (default 90 days).
 * Processes sequentially (`concurrency = 1`) for HDD & 4 GB RAM safety.
 */
export async function archiveOldStudiesToColdStorage(
	params: {
		readonly organizationId: string;
		readonly archiveAfterDays?: number | undefined;
		readonly batchSize?: number | undefined;
		readonly removeLocalOriginal?: boolean | undefined;
	},
	deps: ColdMediaWorkerDeps = {},
): Promise<{
	readonly scannedCount: number;
	readonly archivedCount: number;
	readonly skippedCount: number;
	readonly archivedStudies: ArchiveStudyResult[];
}> {
	const now = (deps.nowProvider ?? (() => new Date()))();
	const archiveAfterDays =
		params.archiveAfterDays ??
		(Number.parseInt(process.env.DENTE_COLD_MEDIA_ARCHIVE_DAYS ?? "", 10) ||
			DEFAULT_ARCHIVE_AFTER_DAYS);
	const cutoffDate = new Date(
		now.getTime() - Math.max(0, archiveAfterDays) * 24 * 60 * 60 * 1000,
	);
	const pageSize = Math.min(50, Math.max(1, params.batchSize ?? 10));

	let cursorCapturedAt: Date | null = null;
	let cursorId: string | null = null;
	let scannedCount = 0;
	let skippedCount = 0;
	const archivedStudies: ArchiveStudyResult[] = [];

	while (true) {
		const candidates = await withTenantReadCtx(params.organizationId, async (tx) => {
			const conditions = [
				eq(imagingStudies.organizationId, params.organizationId),
				inArray(imagingStudies.kind, ["cbct", "opg", "ceph", "periapical", "bitewing", "photo", "other"]),
				isNotNull(imagingStudies.patientId),
				isNotNull(imagingStudies.storagePath),
				lte(imagingStudies.capturedAt, cutoffDate),
			];
			if (cursorCapturedAt && cursorId) {
				const cursorCond = or(
					gt(imagingStudies.capturedAt, cursorCapturedAt),
					and(
						eq(imagingStudies.capturedAt, cursorCapturedAt),
						gt(imagingStudies.id, cursorId),
					),
				);
				if (cursorCond) conditions.push(cursorCond);
			}
			return tx
				.select()
				.from(imagingStudies)
				.where(and(...conditions))
				.orderBy(asc(imagingStudies.capturedAt), asc(imagingStudies.id))
				.limit(pageSize);
		});

		if (candidates.length === 0) break;
		const lastRow = candidates[candidates.length - 1];
		if (lastRow) {
			cursorCapturedAt = lastRow.capturedAt;
			cursorId = lastRow.id;
		}

		for (const candidate of candidates) {
			scannedCount += 1;
			if (!candidate.storagePath) {
				skippedCount += 1;
				continue;
			}
			let localExists = false;
			try {
				const resolved = validateAndResolvePacsLocalFilePath(
					params.organizationId,
					candidate.storagePath,
				);
				const st = await fs.stat(resolved);
				localExists = st.isFile();
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), studyId: candidate.id },
					"Candidate study file missing locally; skipping archive",
				);
				localExists = false;
			}
			if (!localExists) {
				skippedCount += 1;
				continue;
			}

			const archived = await archiveStudyToColdStorage(
				{
					organizationId: params.organizationId,
					studyId: candidate.id,
					archiveAfterDays,
					removeLocalOriginal: params.removeLocalOriginal,
				},
				deps,
			);
			archivedStudies.push(archived);
		}

		if (candidates.length < pageSize) break;
	}

	return {
		scannedCount,
		archivedCount: archivedStudies.length,
		skippedCount,
		archivedStudies,
	};
}

/**
 * Claims and executes due jobs from `migration_media_backfill_queue` using:
 * - keyset pagination + `ORDER BY next_retry_at ASC, job_id ASC` + `FOR UPDATE SKIP LOCKED`
 * - short claim transaction, HTTP/disk streaming outside any PG TX, short commit/backoff transaction.
 */
export async function processBackfillQueueBatch(
	params: {
		readonly organizationId: string;
		readonly batchSize?: number | undefined;
		readonly cursor?: { readonly nextRetryAt: Date; readonly jobId: string } | undefined;
	},
	deps: ColdMediaWorkerDeps = {},
): Promise<BackfillBatchResult> {
	const nowFn = deps.nowProvider ?? (() => new Date());
	const batchSize = Math.min(25, Math.max(1, params.batchSize ?? DEFAULT_BACKFILL_BATCH_SIZE));
	const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS;
	const baseBackoffMs = deps.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
	const maxBackoffMs = deps.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;

	const claimNow = nowFn();
	const claimedJobs = await withTenantWriteCtx(params.organizationId, async (tx) => {
		const conditions = [
			eq(migrationMediaBackfillQueue.organizationId, params.organizationId),
			inArray(migrationMediaBackfillQueue.state, ["pending", "failed"]),
			lte(migrationMediaBackfillQueue.nextRetryAt, claimNow),
		];
		if (params.cursor) {
			const cursorCond = or(
				gt(migrationMediaBackfillQueue.nextRetryAt, params.cursor.nextRetryAt),
				and(
					eq(migrationMediaBackfillQueue.nextRetryAt, params.cursor.nextRetryAt),
					gt(migrationMediaBackfillQueue.jobId, params.cursor.jobId),
				),
			);
			if (cursorCond) conditions.push(cursorCond);
		}
		const selected = await tx
			.select()
			.from(migrationMediaBackfillQueue)
			.where(and(...conditions))
			.orderBy(
				asc(migrationMediaBackfillQueue.nextRetryAt),
				asc(migrationMediaBackfillQueue.jobId),
			)
			.limit(batchSize)
			.for("update", { skipLocked: true });

		if (selected.length === 0) return [];

		const jobIds = selected.map((r) => r.jobId);
		const updatedRows = await tx
			.update(migrationMediaBackfillQueue)
			.set({
				state: "in_progress",
				rowVersion: sql`${migrationMediaBackfillQueue.rowVersion} + 1`,
				updatedAt: claimNow,
			})
			.where(
				and(
					eq(migrationMediaBackfillQueue.organizationId, params.organizationId),
					inArray(migrationMediaBackfillQueue.jobId, jobIds),
				),
			)
			.returning();

		return updatedRows.sort(
			(a, b) =>
				a.nextRetryAt.getTime() - b.nextRetryAt.getTime() ||
				a.jobId.localeCompare(b.jobId),
		);
	});

	if (claimedJobs.length === 0) {
		return {
			claimedCount: 0,
			completedCount: 0,
			failedCount: 0,
			quarantinedCount: 0,
			nextCursor: null,
			outcomes: [],
		};
	}

	const lastClaimed = claimedJobs[claimedJobs.length - 1];
	const nextCursor = lastClaimed
		? {
				nextRetryAt: lastClaimed.nextRetryAt.toISOString(),
				jobId: lastClaimed.jobId,
			}
		: null;

	const outcomes: BackfillJobOutcome[] = [];
	let completedCount = 0;
	let failedCount = 0;
	let quarantinedCount = 0;

	for (const job of claimedJobs) {
		const outcome = await executeClaimedBackfillJob(
			params.organizationId,
			job,
			{
				deps,
				nowFn,
				maxAttempts,
				baseBackoffMs,
				maxBackoffMs,
			},
		);
		outcomes.push(outcome);
		if (outcome.state === "completed") completedCount += 1;
		else if (outcome.state === "failed") failedCount += 1;
		else quarantinedCount += 1;
	}

	return {
		claimedCount: claimedJobs.length,
		completedCount,
		failedCount,
		quarantinedCount,
		nextCursor,
		outcomes,
	};
}

async function executeClaimedBackfillJob(
	organizationId: string,
	job: MigrationMediaBackfillJob,
	config: {
		readonly deps: ColdMediaWorkerDeps;
		readonly nowFn: () => Date;
		readonly maxAttempts: number;
		readonly baseBackoffMs: number;
		readonly maxBackoffMs: number;
	},
): Promise<BackfillJobOutcome> {
	let descriptor: ColdMediaJobDescriptor;
	try {
		descriptor = decryptColdMediaDescriptor(organizationId, job.externalUrlEncrypted);
	} catch (err: unknown) {
		const reason = err instanceof Error ? err.message : String(err);
		const finishAt = config.nowFn();
		const nextAttempts = job.attempts + 1;
		await withTenantWriteCtx(organizationId, async (tx) => {
			await tx
				.update(migrationMediaBackfillQueue)
				.set({
					state: "quarantined",
					attempts: nextAttempts,
					lastError: reason.slice(0, 1000),
					rowVersion: sql`${migrationMediaBackfillQueue.rowVersion} + 1`,
					updatedAt: finishAt,
				})
				.where(
					and(
						eq(migrationMediaBackfillQueue.organizationId, organizationId),
						eq(migrationMediaBackfillQueue.jobId, job.jobId),
					),
				);
		});
		return {
			jobId: job.jobId,
			state: "quarantined",
			coldState: "quarantined",
			sha256: job.sha256,
			attempts: nextAttempts,
			nextRetryAt: job.nextRetryAt.toISOString(),
			lastError: reason,
			storagePath: null,
		};
	}

	try {
		if (config.deps.onBeforeTransfer) {
			await config.deps.onBeforeTransfer(job);
		}

		if (descriptor.operation === "cold_archive") {
			if (!descriptor.studyId) {
				throw new ColdMediaPayloadError("Отсутствует studyId в задаче cold_archive.");
			}
			const archived = await archiveStudyToColdStorage(
				{
					organizationId,
					studyId: descriptor.studyId,
					archiveAfterDays: descriptor.archiveAfterDays ?? undefined,
				},
				config.deps,
			);
			return {
				jobId: job.jobId,
				state: "completed",
				coldState: "archived",
				sha256: archived.sha256,
				attempts: 0,
				nextRetryAt: job.nextRetryAt.toISOString(),
				lastError: null,
				storagePath: archived.scoutRelativePath,
			};
		}

		// hydrate_original or external_backfill: download strictly outside PG TX & verify sha256
		const targetRelativePath =
			descriptor.originalRelativePath &&
			descriptor.originalRelativePath.trim().length > 0
				? descriptor.originalRelativePath
				: path.posix.join(
						"uploads",
						"pacs",
						organizationId,
						`backfill_${job.jobId}.dcm`,
					);

		const downloaded = await streamDownloadAndVerifySha256({
			organizationId,
			remoteUrl: descriptor.remoteUrl,
			expectedSha256: job.sha256,
			targetRelativePath,
			deps: config.deps,
		});

		const studyIdForScout = descriptor.studyId ?? job.jobId;
		const scout = await generateTier1ScoutPreview({
			organizationId,
			studyId: studyIdForScout,
			sourceLocalPath: downloaded.relativePath,
		});

		const finishAt = config.nowFn();
		const nextDescriptor: ColdMediaJobDescriptor = {
			...descriptor,
			coldState: "hydrated",
			originalRelativePath: downloaded.relativePath,
			scoutRelativePath: scout.scoutRelativePath,
			scoutSizeBytes: scout.scoutSizeBytes,
			originalSizeBytes: downloaded.fileSizeBytes,
			hydratedAt: finishAt.toISOString(),
		};
		const updatedEncrypted = encryptColdMediaDescriptor(organizationId, nextDescriptor);
		const nextAttempts = job.attempts + 1;

		await withTenantWriteCtx(organizationId, async (tx) => {
			await tx
				.update(migrationMediaBackfillQueue)
				.set({
					externalUrlEncrypted: updatedEncrypted,
					sha256: downloaded.sha256,
					state: "completed",
					attempts: nextAttempts,
					lastError: null,
					rowVersion: sql`${migrationMediaBackfillQueue.rowVersion} + 1`,
					updatedAt: finishAt,
				})
				.where(
					and(
						eq(migrationMediaBackfillQueue.organizationId, organizationId),
						eq(migrationMediaBackfillQueue.jobId, job.jobId),
					),
				);

			if (descriptor.studyId) {
				await tx
					.update(imagingStudies)
					.set({
						storagePath: downloaded.relativePath,
						previewThumbPath: scout.scoutRelativePath,
						previewGeneratedAt: finishAt,
						fileSizeBytes: BigInt(downloaded.fileSizeBytes),
						status: "available",
					})
					.where(
						and(
							eq(imagingStudies.organizationId, organizationId),
							eq(imagingStudies.id, descriptor.studyId),
						),
					);
			}
		});

		return {
			jobId: job.jobId,
			state: "completed",
			coldState: "hydrated",
			sha256: downloaded.sha256,
			attempts: nextAttempts,
			nextRetryAt: job.nextRetryAt.toISOString(),
			lastError: null,
			storagePath: downloaded.relativePath,
		};
	} catch (err: unknown) {
		const finishAt = config.nowFn();
		const nextAttempts = job.attempts + 1;
		const message = err instanceof Error ? err.message : String(err);

		const isTransient = err instanceof ColdMediaTransientError;
		const shouldQuarantine =
			!isTransient ||
			err instanceof ColdMediaHashMismatchError ||
			err instanceof ColdMediaPayloadError ||
			err instanceof ColdMediaSecurityError ||
			nextAttempts >= config.maxAttempts;

		const backoffMs = computeExponentialBackoffMs(
			job.attempts,
			config.baseBackoffMs,
			config.maxBackoffMs,
		);
		const nextRetryAt = new Date(finishAt.getTime() + backoffMs);
		const nextState = shouldQuarantine ? "quarantined" : "failed";

		await withTenantWriteCtx(organizationId, async (tx) => {
			await tx
				.update(migrationMediaBackfillQueue)
				.set({
					state: nextState,
					attempts: nextAttempts,
					nextRetryAt,
					lastError: message.slice(0, 1000),
					rowVersion: sql`${migrationMediaBackfillQueue.rowVersion} + 1`,
					updatedAt: finishAt,
				})
				.where(
					and(
						eq(migrationMediaBackfillQueue.organizationId, organizationId),
						eq(migrationMediaBackfillQueue.jobId, job.jobId),
					),
				);
		});

		return {
			jobId: job.jobId,
			state: nextState,
			coldState: nextState === "quarantined" ? "quarantined" : "failed",
			sha256: job.sha256,
			attempts: nextAttempts,
			nextRetryAt: nextRetryAt.toISOString(),
			lastError: message,
			storagePath: null,
		};
	}
}

/**
 * On-demand hydration of an archived study back to local hot storage.
 * Strictly executes download + SHA-256 verification outside PG TX.
 */
export async function hydrateColdStudyOnDemand(
	params: {
		readonly organizationId: string;
		readonly studyId: string;
	},
	deps: ColdMediaWorkerDeps = {},
): Promise<HydrateStudyResult> {
	const nowFn = deps.nowProvider ?? (() => new Date());
	const snapshot = await withTenantReadCtx(params.organizationId, async (tx) => {
		const [study] = await tx
			.select()
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.organizationId, params.organizationId),
					eq(imagingStudies.id, params.studyId),
				),
			)
			.limit(1);
		if (!study) return null;
		const match = await findColdBackfillJobForStudyInTx(
			params.organizationId,
			study.id,
			study.patientId,
			tx,
		);
		return { study, match };
	});

	if (!snapshot) {
		throw new Error("Исследование не найдено.");
	}
	const { study, match } = snapshot;

	if (study.storagePath) {
		try {
			const resolved = validateAndResolvePacsLocalFilePath(
				params.organizationId,
				study.storagePath,
			);
			const st = await fs.stat(resolved);
			if (st.isFile()) {
				return {
					studyId: study.id,
					hydrated: true,
					alreadyLocal: true,
					storagePath: study.storagePath,
					sha256: match?.job.sha256 ?? null,
					fileSizeBytes: st.size,
					scoutRelativePath: study.previewThumbPath ?? null,
				};
			}
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), studyId: study.id },
				"Local original absent on hot disk; proceeding with cold hydration",
			);
		}
	}

	if (!match) {
		throw new Error("Для этого исследования нет записи в холодном архиве.");
	}

	const { job, descriptor } = match;
	const targetRelPath =
		descriptor.originalRelativePath ??
		study.storagePath ??
		path.posix.join("uploads", "pacs", params.organizationId, `${study.id}.dcm`);

	try {
		if (deps.onBeforeTransfer) {
			await deps.onBeforeTransfer(job);
		}

		const downloaded = await streamDownloadAndVerifySha256({
			organizationId: params.organizationId,
			remoteUrl: descriptor.remoteUrl,
			expectedSha256: job.sha256,
			targetRelativePath: targetRelPath,
			deps,
		});

		const scout = await generateTier1ScoutPreview({
			organizationId: params.organizationId,
			studyId: study.id,
			sourceLocalPath: downloaded.relativePath,
		});

		const finishAt = nowFn();
		const updatedDescriptor: ColdMediaJobDescriptor = {
			...descriptor,
			coldState: "hydrated",
			originalRelativePath: downloaded.relativePath,
			scoutRelativePath: scout.scoutRelativePath,
			scoutSizeBytes: scout.scoutSizeBytes,
			originalSizeBytes: downloaded.fileSizeBytes,
			hydratedAt: finishAt.toISOString(),
		};
		const encryptedUrl = encryptColdMediaDescriptor(
			params.organizationId,
			updatedDescriptor,
		);

		await withTenantWriteCtx(params.organizationId, async (tx) => {
			await tx
				.update(migrationMediaBackfillQueue)
				.set({
					externalUrlEncrypted: encryptedUrl,
					sha256: downloaded.sha256,
					state: "completed",
					attempts: job.attempts + 1,
					lastError: null,
					rowVersion: sql`${migrationMediaBackfillQueue.rowVersion} + 1`,
					updatedAt: finishAt,
				})
				.where(
					and(
						eq(migrationMediaBackfillQueue.organizationId, params.organizationId),
						eq(migrationMediaBackfillQueue.jobId, job.jobId),
					),
				);

			await tx
				.update(imagingStudies)
				.set({
					storagePath: downloaded.relativePath,
					previewThumbPath: scout.scoutRelativePath,
					previewGeneratedAt: finishAt,
					fileSizeBytes: BigInt(downloaded.fileSizeBytes),
					status: "available",
				})
				.where(
					and(
						eq(imagingStudies.organizationId, params.organizationId),
						eq(imagingStudies.id, study.id),
					),
				);
		});

		return {
			studyId: study.id,
			hydrated: true,
			alreadyLocal: false,
			storagePath: downloaded.relativePath,
			sha256: downloaded.sha256,
			fileSizeBytes: downloaded.fileSizeBytes,
			scoutRelativePath: scout.scoutRelativePath,
		};
	} catch (err: unknown) {
		const finishAt = nowFn();
		const nextAttempts = job.attempts + 1;
		const message = err instanceof Error ? err.message : String(err);
		const isTransient = err instanceof ColdMediaTransientError;
		const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS;
		const shouldQuarantine =
			!isTransient ||
			err instanceof ColdMediaHashMismatchError ||
			nextAttempts >= maxAttempts;
		const backoffMs = computeExponentialBackoffMs(
			job.attempts,
			deps.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS,
			deps.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS,
		);
		const nextRetryAt = new Date(finishAt.getTime() + backoffMs);

		await withTenantWriteCtx(params.organizationId, async (tx) => {
			await tx
				.update(migrationMediaBackfillQueue)
				.set({
					state: shouldQuarantine ? "quarantined" : "failed",
					attempts: nextAttempts,
					nextRetryAt,
					lastError: message.slice(0, 1000),
					rowVersion: sql`${migrationMediaBackfillQueue.rowVersion} + 1`,
					updatedAt: finishAt,
				})
				.where(
					and(
						eq(migrationMediaBackfillQueue.organizationId, params.organizationId),
						eq(migrationMediaBackfillQueue.jobId, job.jobId),
					),
				);
		});
		throw err;
	}
}
