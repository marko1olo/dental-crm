import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { warmStandbyClusterPersistedStateSchema } from "@dental/shared";
import { definePublicRoute } from "../core/routeFactories.js";
import { withTenantReadCtx } from "../db/rls.js";
import { clinicSettingsV2, syncChangeLog } from "../db/schema/index.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { WARM_STANDBY_SETTING_KEY } from "../services/sync/warmLanStandbyService.js";
import { backupsDirectory } from "../services/backup/backupCryptoUtils.js";
import {
	createTenantMediaVaultBackup,
	getMediaManifestPathForArchive,
	getMediaVaultDirForBackup,
	type MediaVaultEntry,
	parseMediaVaultManifest,
	resolveSafeVaultTarget,
} from "../services/backup/mediaVaultSync.js";
import { createTenantEncryptedBackup } from "../services/backup/tenantSnapshotSerializer.js";
import {
	authorizeStandbyMachineRequest,
	resolveStandbyOrganizationId,
	STANDBY_ORG_ID_ENV,
	STANDBY_PULL_TOKEN_ENV,
} from "../security/standbyHmacAuth.js";
import { namedDevelopmentModeActive } from "../security/bypass.js";
import { createApiLogger, safeLogError } from "../observability/index.js";
import type { RateLimitRule } from "../security/rateLimit.js";

const logger = createApiLogger("backupSnapshotRoutes");

/**
 * Серверный продюсер DR-потока для Warm LAN Standby (R32 P0-1).
 *
 * Клиент (`electron/src/warmStandbySyncDaemon.cjs` / `daemons/warmLanStandbyDaemon.cjs`) тянет:
 * - `GET /api/backup/snapshot` — полный потоковый DENTETB2-снимок тенанта;
 * - `GET /api/backup/media-vault/delta?sinceSeq=` — инкрементальный манифест DENTEMV1;
 * - `GET /api/backup/media-vault/chunks/:sha256` — зашифрованный медиа-blob.
 *
 * Аутентификация — `security/standbyHmacAuth.ts`: строгий HMAC-SHA256
 * (при наличии HMAC-заголовков) либо обратная совместимость с Bearer
 * `DENTE_WARM_STANDBY_PULL_TOKEN` (отключается флагом `DENTE_WARM_STANDBY_REQUIRE_HMAC=1`).
 * Привязка к тенанту — `DENTE_WARM_STANDBY_ORGANIZATION_ID` (обязательна при >1 активной
 * организации; сырой `x-dente-organization-id` никогда не выбирает чужой тенант).
 *
 * Без drizzle-миграций: маршрут читает существующие таблицы/файлы, а
 * `seq` медиа-дельты выводится из mtimeMs контентно-адресованного vault.
 */

const SNAPSHOT_SIGNING_KEY_ENV = "DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM";
const SHA256_RE = /^[a-f0-9]{64}$/i;
const MAX_MEDIA_MANIFEST_BYTES = 64 * 1024 * 1024;
const MEDIA_MANIFEST_INDEX_CACHE_MAX_ENTRIES = 8;
const MEDIA_MANIFEST_INDEX_CACHE_TTL_MS = 5 * 60_000;
const MEDIA_VAULT_REBUILD_TTL_MS = 60_000;

interface CachedMediaManifestIndex {
	readonly ino: number;
	readonly size: number;
	readonly mtimeMs: number;
	readonly ctimeMs: number;
	readonly organizationId: string;
	readonly entries: readonly MediaVaultEntry[];
	readonly entriesBySha256: Map<string, MediaVaultEntry>;
}

interface DeltaRebuildState {
	readonly rebuiltAtMs: number;
	readonly lastHasMore: boolean;
	readonly lastNextSeqId: number;
}

const mediaManifestIndexCache = new BoundedTtlMap<string, CachedMediaManifestIndex>({
	maxEntries: MEDIA_MANIFEST_INDEX_CACHE_MAX_ENTRIES,
	ttlMs: MEDIA_MANIFEST_INDEX_CACHE_TTL_MS,
});

const deltaRebuildStateCache = new BoundedTtlMap<string, DeltaRebuildState>({
	maxEntries: MEDIA_MANIFEST_INDEX_CACHE_MAX_ENTRIES * 8,
	ttlMs: MEDIA_MANIFEST_INDEX_CACHE_TTL_MS,
});

export function clearMediaManifestIndexCacheForTest(): void {
	mediaManifestIndexCache.clear();
	deltaRebuildStateCache.clear();
}

interface StandbyClusterMeta {
	readonly ok: true;
	readonly fencingEpoch: number;
	readonly dbChangeLogSeqId: number;
}

async function readStandbyClusterSnapshotMeta(
	organizationId: string,
): Promise<StandbyClusterMeta | { readonly ok: false; readonly code: string; readonly message: string }> {
	return await withTenantReadCtx(organizationId, async (tx) => {
		const [settingsRow] = await tx
			.select({ valueJson: clinicSettingsV2.valueJson })
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, organizationId),
					eq(clinicSettingsV2.scopeType, "org"),
					eq(clinicSettingsV2.scopeId, organizationId),
					eq(clinicSettingsV2.settingKey, WARM_STANDBY_SETTING_KEY),
				),
			)
			.limit(1);

		let fencingEpoch = 1;
		if (settingsRow?.valueJson) {
			const parsed = warmStandbyClusterPersistedStateSchema.safeParse(settingsRow.valueJson);
			if (!parsed.success) {
				return {
					ok: false as const,
					code: "STANDBY_STATE_CORRUPTED",
					message: "Состояние кластера резервирования повреждено — выдача снапшота остановлена (fail closed).",
				};
			}
			fencingEpoch = parsed.data.fencingEpoch;
		}

		const [seqRow] = await tx
			.select({
				headSeq: sql<string>`COALESCE(MAX(${syncChangeLog.seqId}), 0)::text`,
			})
			.from(syncChangeLog)
			.where(eq(syncChangeLog.organizationId, organizationId));
		const parsedSeq = Number.parseInt(seqRow?.headSeq ?? "0", 10);
		const dbChangeLogSeqId = Number.isFinite(parsedSeq) && parsedSeq >= 0 ? parsedSeq : 0;

		return { ok: true as const, fencingEpoch, dbChangeLogSeqId };
	});
}

const deltaQuerySchema = z
	.object({
		sinceSeq: z.coerce.number().int().nonnegative().default(0),
		limit: z.coerce.number().int().min(1).max(1000).optional(),
		refresh: z
			.enum(["true", "false", "1", "0"])
			.transform((v) => v === "true" || v === "1")
			.optional(),
	})
	.strict();

const chunkParamsSchema = z
	.object({
		sha256: z.string().regex(SHA256_RE),
	})
	.strict();

export interface BackupSnapshotRouteOptions {
	/** Тестовые переопределения корней медиа (прокидываются в media vault discovery). */
	readonly mediaVaultDirs?: {
		readonly uploadsDir?: string | undefined;
		readonly dicomDir?: string | undefined;
		readonly scansDir?: string | undefined;
	};
}

function isEnoentError(err: unknown): boolean {
	return (
		typeof err === "object" &&
		err !== null &&
		Reflect.get(err, "code") === "ENOENT"
	);
}

function isManifestLimitError(err: unknown): boolean {
	return err instanceof Error && /symbolic link|not a regular file|exceeds size limit/i.test(err.message);
}

async function loadMediaManifestIndexCached(
	manifestPath: string,
): Promise<CachedMediaManifestIndex> {
	const stat = await fsp.lstat(manifestPath);
	if (stat.isSymbolicLink()) {
		throw new Error("Media vault manifest must not be a symbolic link");
	}
	if (!stat.isFile()) {
		throw new Error("Media vault manifest is not a regular file");
	}
	if (stat.size > MAX_MEDIA_MANIFEST_BYTES) {
		throw new Error(`Media vault manifest exceeds size limit (${stat.size} bytes)`);
	}
	const cached = mediaManifestIndexCache.get(manifestPath);
	if (
		cached &&
		cached.ino === stat.ino &&
		cached.size === stat.size &&
		cached.mtimeMs === stat.mtimeMs &&
		cached.ctimeMs === stat.ctimeMs
	) {
		return cached;
	}
	const rawManifest: unknown = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
	const manifest = parseMediaVaultManifest(rawManifest);
	const entriesBySha256 = new Map<string, MediaVaultEntry>();
	for (const entry of manifest.entries) {
		if (!entriesBySha256.has(entry.sha256)) {
			entriesBySha256.set(entry.sha256, entry);
		}
	}
	const nextCached: CachedMediaManifestIndex = {
		ino: stat.ino,
		size: stat.size,
		mtimeMs: stat.mtimeMs,
		ctimeMs: stat.ctimeMs,
		organizationId: manifest.organizationId,
		entries: manifest.entries,
		entriesBySha256,
	};
	mediaManifestIndexCache.set(manifestPath, nextCached);
	return nextCached;
}

type SigningKeyLoadResult =
	| { readonly status: "unconfigured" }
	| { readonly status: "ready"; readonly key: crypto.KeyObject }
	| { readonly status: "invalid" };

function loadSigningPrivateKey(): SigningKeyLoadResult {
	const pem = process.env[SNAPSHOT_SIGNING_KEY_ENV]?.trim() ?? "";
	if (!pem) return { status: "unconfigured" };
	try {
		return { status: "ready", key: crypto.createPrivateKey(pem) };
	} catch (err) {
		logger.error(
			{ err: safeLogError(err) },
			"Не удалось разобрать Ed25519-ключ подписи снапшота — выдача снапшота остановлена (fail closed)",
		);
		return { status: "invalid" };
	}
}

export function isSnapshotSigningEnabled(): boolean {
	return loadSigningPrivateKey().status === "ready";
}

async function sha256FileStreaming(filePath: string): Promise<string> {
	const hash = crypto.createHash("sha256");
	await new Promise<void>((resolve, reject) => {
		const rs = fs.createReadStream(filePath);
		rs.on("data", (chunk) => hash.update(chunk));
		rs.on("error", reject);
		rs.on("end", () => resolve());
	});
	return hash.digest("hex");
}

function standbySnapshotMediaArchivePath(organizationId: string): string {
	return path.join(
		backupsDirectory(),
		"warm-standby",
		`org_${organizationId}.media.dentalbackup`,
	);
}

/**
 * Регистрирует DR-продюсер warm standby (R32 P0-1). Вызывается из routeRegistrar.
 */
export function registerBackupSnapshotRoutes(
	app: FastifyInstance,
	options: BackupSnapshotRouteOptions = {},
): void {
	const snapshotRateLimit = {
		max: 30,
		timeWindow: "1 minute",
	} satisfies RateLimitRule;
	const deltaRateLimit = {
		max: 60,
		timeWindow: "1 minute",
	} satisfies RateLimitRule;

	definePublicRoute(app, {
		method: "GET",
		path: "/api/backup/snapshot",
		reason: "Machine-to-machine warm standby DR pull protected by DENTE_WARM_STANDBY_PULL_TOKEN bearer secret (no staff JWT).",
		rateLimit: snapshotRateLimit,
		handler: async ({ request, reply }) => {
			const authResult = authorizeStandbyMachineRequest(request);
			if (!authResult.ok) {
				return reply
					.code(authResult.statusCode)
					.send({ ok: false, error: authResult.code, message: authResult.message });
			}
			const organizationId = await resolveStandbyOrganizationId(request, reply);
			if (!organizationId) return reply;

			const signingKeyResult = loadSigningPrivateKey();
			if (signingKeyResult.status === "invalid") {
				return reply.code(503).send({
					ok: false,
					error: "SNAPSHOT_SIGNING_KEY_INVALID",
					message: "Некорректный Ed25519-ключ подписи снапшота — выдача остановлена (fail closed).",
				});
			}
			if (
				signingKeyResult.status === "unconfigured" &&
				!namedDevelopmentModeActive()
			) {
				return reply.code(503).send({
					ok: false,
					error: "SNAPSHOT_SIGNING_KEY_MISSING",
					message: "Ключ подписи снапшотов не настроен вне режима разработки — выдача остановлена (fail closed).",
				});
			}

			const clusterMeta = await readStandbyClusterSnapshotMeta(organizationId);
			if (!clusterMeta.ok) {
				return reply.code(503).send({
					ok: false,
					error: clusterMeta.code,
					message: clusterMeta.message,
				});
			}

			const result = await createTenantEncryptedBackup(organizationId, {
				skipPrune: true,
			});
			if (!result.success || !result.filePath) {
				return reply.code(500).send({
					ok: false,
					error: "SNAPSHOT_CREATION_FAILED",
					message: result.error ?? "Не удалось создать DENTETB2-снимок.",
				});
			}

			const snapshotPath = result.filePath;
			let snapshotCleaned = false;
			const cleanupSnapshotFile = (): void => {
				if (snapshotCleaned) return;
				snapshotCleaned = true;
				void fsp.unlink(snapshotPath).catch((unlinkErr: unknown) => {
					if (!isEnoentError(unlinkErr)) {
						logger.warn(
							{ err: safeLogError(unlinkErr), organizationId, snapshotPath },
							"Не удалось удалить временный файл снапшота после выдачи",
						);
					}
				});
			};

			try {
				const snapshotSha256 = result.sha256 ?? (await sha256FileStreaming(snapshotPath));
				reply.header("content-type", "application/octet-stream");
				reply.header("x-dente-snapshot-sha256", snapshotSha256);
				reply.header("x-dente-fencing-epoch", String(clusterMeta.fencingEpoch));
				reply.header("x-dente-db-change-log-seq-id", String(clusterMeta.dbChangeLogSeqId));

				if (signingKeyResult.status === "ready") {
					// Клиент (warmLanStandbyDaemon.cjs) проверяет Ed25519-подпись
					// над hex-строкой sha256-дайджеста снапшота.
					const signature = crypto.sign(
						null,
						Buffer.from(snapshotSha256, "utf8"),
						signingKeyResult.key,
					);
					reply.header("x-dente-snapshot-signature", signature.toString("base64"));
				}

				const contentLength = result.sizeBytes ?? (await fsp.stat(snapshotPath)).size;
				reply.header("content-length", String(contentLength));
				const stream = fs.createReadStream(snapshotPath);
				stream.once("close", cleanupSnapshotFile);
				stream.once("error", cleanupSnapshotFile);
				return reply.send(stream);
			} catch (streamPrepErr) {
				cleanupSnapshotFile();
				throw streamPrepErr;
			}
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/backup/media-vault/delta",
		reason: "Machine-to-machine warm standby media vault delta manifest protected by DENTE_WARM_STANDBY_PULL_TOKEN bearer secret (no staff JWT).",
		rateLimit: deltaRateLimit,
		querySchema: deltaQuerySchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный параметр sinceSeq.",
		handler: async ({ request, reply, query }) => {
			const authResult = authorizeStandbyMachineRequest(request);
			if (!authResult.ok) {
				return reply
					.code(authResult.statusCode)
					.send({ ok: false, error: authResult.code, message: authResult.message });
			}
			const organizationId = await resolveStandbyOrganizationId(request, reply);
			if (!organizationId) return reply;

			const sinceSeq = query.sinceSeq;
			const maxItems = query.limit ?? 500;

			const archivePath = standbySnapshotMediaArchivePath(organizationId);
			const manifestPath = getMediaManifestPathForArchive(archivePath);
			const nowMs = Date.now();
			const prevRebuildState = deltaRebuildStateCache.get(manifestPath);
			let manifestExists = false;
			try {
				await fsp.lstat(manifestPath);
				manifestExists = true;
			} catch (err) {
				if (isEnoentError(err)) {
					manifestExists = false;
				} else {
					logger.warn(
						{ err: safeLogError(err), organizationId },
						"Ошибка проверки метаданных манифеста media vault",
					);
					return reply.code(500).send({
						ok: false,
						error: "MEDIA_MANIFEST_UNAVAILABLE",
						message: "Не удалось проверить манифест media vault.",
					});
				}
			}

			// Rebuild vault only on cycle start (sinceSeq === 0), explicit refresh, missing manifest,
			// or after TTL / completed previous cycle — never thrash HDD on pagination continuation pages.
			const isPaginationContinuation =
				manifestExists &&
				prevRebuildState !== undefined &&
				prevRebuildState.lastHasMore === true &&
				sinceSeq > 0 &&
				nowMs - prevRebuildState.rebuiltAtMs < MEDIA_VAULT_REBUILD_TTL_MS;
			const shouldRebuild =
				query.refresh === true ||
				sinceSeq === 0 ||
				!manifestExists ||
				!isPaginationContinuation;

			if (shouldRebuild) {
				await createTenantMediaVaultBackup(organizationId, {
					archivePath,
					uploadsDir: options.mediaVaultDirs?.uploadsDir,
					dicomDir: options.mediaVaultDirs?.dicomDir,
					scansDir: options.mediaVaultDirs?.scansDir,
				});
				mediaManifestIndexCache.delete(manifestPath);
			}

			let manifestIndex: CachedMediaManifestIndex;
			try {
				manifestIndex = await loadMediaManifestIndexCached(manifestPath);
			} catch (err) {
				logger.error(
					{ err: safeLogError(err), organizationId, rebuilt: shouldRebuild },
					"Манифест media vault недоступен при формировании дельты",
				);
				return reply.code(isManifestLimitError(err) ? 400 : 500).send({
					ok: false,
					error: isManifestLimitError(err)
						? "MEDIA_MANIFEST_UNSAFE"
						: err instanceof SyntaxError
							? "MEDIA_MANIFEST_INVALID"
							: "MEDIA_MANIFEST_UNAVAILABLE",
					message: isManifestLimitError(err)
						? "Манифест media vault не прошёл проверку безопасности."
						: err instanceof SyntaxError
							? "Манифест media vault повреждён."
							: "Не удалось прочитать манифест media vault.",
				});
			}

			if (manifestIndex.organizationId !== organizationId) {
				logger.error(
					{ expectedOrgId: organizationId, manifestOrgId: manifestIndex.organizationId },
					"Обнаружено несоответствие organizationId в манифесте media vault",
				);
				return reply.code(403).send({
					ok: false,
					error: "MEDIA_MANIFEST_TENANT_MISMATCH",
					message: "Манифест media vault не принадлежит активной организации.",
				});
			}
			const pendingEntries = manifestIndex.entries
				.filter((entry) => entry.mtimeMs > sinceSeq)
				.sort((a, b) => a.mtimeMs - b.mtimeMs || a.sha256.localeCompare(b.sha256));
			const hasMore = pendingEntries.length > maxItems;
			let selectedEntries = hasMore ? pendingEntries.slice(0, maxItems) : pendingEntries;
			// Do not split entries sharing the boundary mtimeMs so strict `mtimeMs > sinceSeq` never skips files.
			if (hasMore && selectedEntries.length > 0) {
				const lastSelected = selectedEntries[selectedEntries.length - 1];
				if (lastSelected) {
					const boundaryMtime = lastSelected.mtimeMs;
					let endIdx = maxItems;
					while (endIdx < pendingEntries.length && pendingEntries[endIdx]?.mtimeMs === boundaryMtime) {
						endIdx += 1;
					}
					selectedEntries = pendingEntries.slice(0, endIdx);
				}
			}
			const items = selectedEntries.map((entry) => ({
				sha256: entry.sha256,
				sizeBytes: entry.sizeBytes,
				rootKind: entry.rootKind,
				relativePath: entry.relativePath,
				downloadUrl: `/api/backup/media-vault/chunks/${entry.sha256}`,
			}));
			const nextMediaVaultMtimeMs = selectedEntries.reduce(
				(max, entry) => Math.max(max, Math.trunc(entry.mtimeMs)),
				sinceSeq,
			);
			const responseHasMore = selectedEntries.length < pendingEntries.length;
			deltaRebuildStateCache.set(manifestPath, {
				rebuiltAtMs: shouldRebuild ? nowMs : (prevRebuildState?.rebuiltAtMs ?? nowMs),
				lastHasMore: responseHasMore,
				lastNextSeqId: nextMediaVaultMtimeMs,
			});
			const clusterMeta = await readStandbyClusterSnapshotMeta(organizationId);
			if (!clusterMeta.ok) {
				return reply.code(503).send({
					ok: false,
					error: clusterMeta.code,
					message: clusterMeta.message,
				});
			}

			return reply.code(200).send({
				ok: true,
				organizationId,
				sinceSeq,
				nextSeqId: nextMediaVaultMtimeMs,
				nextMediaVaultMtimeMs,
				currentDbChangeLogSeqId: clusterMeta.dbChangeLogSeqId,
				fencingEpoch: clusterMeta.fencingEpoch,
				hasMore: responseHasMore,
				items,
			});
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/backup/media-vault/chunks/:sha256",
		reason: "Machine-to-machine warm standby encrypted media chunk download protected by DENTE_WARM_STANDBY_PULL_TOKEN bearer secret (no staff JWT).",
		rateLimit: snapshotRateLimit,
		paramsSchema: chunkParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный sha256 медиа-чанка.",
		handler: async ({ request, reply, params }) => {
			const authResult = authorizeStandbyMachineRequest(request);
			if (!authResult.ok) {
				return reply
					.code(authResult.statusCode)
					.send({ ok: false, error: authResult.code, message: authResult.message });
			}
			const organizationId = await resolveStandbyOrganizationId(request, reply);
			if (!organizationId) return reply;

			const sha256 = params.sha256.toLowerCase();

			const archivePath = standbySnapshotMediaArchivePath(organizationId);
			const vaultDir = getMediaVaultDirForBackup(archivePath, organizationId);
			const manifestPath = getMediaManifestPathForArchive(archivePath);
			let manifestIndex: CachedMediaManifestIndex | null = null;
			try {
				manifestIndex = await loadMediaManifestIndexCached(manifestPath);
			} catch (err) {
				mediaManifestIndexCache.delete(manifestPath);
				if (isManifestLimitError(err)) {
					logger.warn(
						{ err: safeLogError(err), organizationId, sha256 },
						"Отклонён небезопасный манифест media vault при запросе чанка",
					);
					return reply.code(400).send({
						ok: false,
						error: "MEDIA_MANIFEST_UNSAFE",
						message: "Манифест media vault не прошёл проверку безопасности.",
					});
				}
				if (isEnoentError(err)) {
					logger.debug({ organizationId }, "Манифест media vault отсутствует при запросе чанка");
				} else {
					logger.warn(
						{ err: safeLogError(err), organizationId },
						"Не удалось разобрать манифест media vault при запросе чанка",
					);
				}
				manifestIndex = null;
			}
			if (manifestIndex && manifestIndex.organizationId !== organizationId) {
				logger.error(
					{ expectedOrgId: organizationId, manifestOrgId: manifestIndex.organizationId },
					"Обнаружено несоответствие organizationId в манифесте media vault при запросе чанка",
				);
				return reply.code(403).send({
					ok: false,
					error: "MEDIA_MANIFEST_TENANT_MISMATCH",
					message: "Манифест media vault не принадлежит активной организации.",
				});
			}
			const entry = manifestIndex?.entriesBySha256.get(sha256) ?? null;
			if (!entry) {
				return reply.code(404).send({
					ok: false,
					error: "MEDIA_CHUNK_NOT_FOUND",
					message: "Медиа-чанк с таким sha256 отсутствует в vault.",
				});
			}

			let resolvedPath: string;
			try {
				resolvedPath = resolveSafeVaultTarget(vaultDir, entry.blobFilename).resolvedPath;
			} catch (err) {
				logger.warn(
					{ err: safeLogError(err), organizationId, sha256 },
					"Отклонён небезопасный путь медиа-чанка в манифесте vault",
				);
				return reply.code(400).send({
					ok: false,
					error: "MEDIA_CHUNK_PATH_INVALID",
					message: "Некорректный путь медиа-чанка в манифесте vault.",
				});
			}
			let blobStats: fs.Stats;
			try {
				blobStats = await fsp.stat(resolvedPath);
			} catch (err) {
				if (isEnoentError(err)) {
					return reply.code(404).send({
						ok: false,
						error: "MEDIA_CHUNK_NOT_FOUND",
						message: "Blob медиа-чанка отсутствует на диске vault.",
					});
				}
				logger.warn(
					{ err: safeLogError(err), organizationId, sha256 },
					"Ошибка доступа к blob медиа-чанка в vault",
				);
				return reply.code(500).send({
					ok: false,
					error: "MEDIA_CHUNK_IO_ERROR",
					message: "Не удалось прочитать blob медиа-чанка.",
				});
			}
			if (!blobStats.isFile()) {
				return reply.code(404).send({
					ok: false,
					error: "MEDIA_CHUNK_NOT_FOUND",
					message: "Blob медиа-чанка отсутствует на диске vault.",
				});
			}

			const blobSha256 = await sha256FileStreaming(resolvedPath);
			reply.header("content-type", "application/octet-stream");
			reply.header("content-length", String(blobStats.size));
			reply.header("x-dente-media-sha256", entry.sha256);
			reply.header("x-dente-media-blob-sha256", blobSha256);
			return reply.send(fs.createReadStream(resolvedPath));
		},
	});
}

export { STANDBY_PULL_TOKEN_ENV, STANDBY_ORG_ID_ENV, SNAPSHOT_SIGNING_KEY_ENV };
