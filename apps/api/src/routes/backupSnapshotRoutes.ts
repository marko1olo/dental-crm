import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { warmStandbyClusterPersistedStateSchema } from "@dental/shared";
import { definePublicRoute } from "../core/routeFactories.js";
import { withTenantReadCtx } from "../db/rls.js";
import { clinicSettingsV2, syncChangeLog } from "../db/schema/index.js";
import { WARM_STANDBY_SETTING_KEY } from "../services/sync/warmLanStandbyService.js";
import { backupsDirectory } from "../services/backup/backupCryptoUtils.js";
import {
	getMediaManifestPathForArchive,
	getMediaVaultDirForBackup,
	parseMediaVaultManifest,
	resolveSafeVaultTarget,
} from "../services/backup/mediaVaultSync.js";
import { createTenantMediaVaultBackup } from "../services/backup/mediaVaultSync.js";
import { createTenantEncryptedBackup } from "../services/backup/tenantSnapshotSerializer.js";
import { listActiveOrganizationIds } from "../db/tenantIterator.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";
import { createApiLogger, safeLogError } from "../observability/index.js";
import type { RateLimitRule } from "../security/rateLimit.js";

const logger = createApiLogger("backupSnapshotRoutes");

/**
 * Серверный продюсер DR-потока для Warm LAN Standby (R32 P0-1).
 *
 * Клиент (`electron/src/warmStandbySyncDaemon.cjs`) тянет:
 * - `GET /api/backup/snapshot` — полный потоковый DENTETB2-снимок тенанта;
 * - `GET /api/backup/media-vault/delta?sinceSeq=` — инкрементальный манифест DENTEMV1;
 * - `GET /api/backup/media-vault/chunks/:sha256` — зашифрованный медиа-blob.
 *
 * Аутентификация — выделенный системный токен standby (env
 * `DENTE_WARM_STANDBY_PULL_TOKEN`, fail closed: 503 STANDBY_PULL_DISABLED).
 * Необязательная привязка к тенанту — `DENTE_WARM_STANDBY_ORGANIZATION_ID`
 * (обязательна при >1 активной организации; сырой заголовок
 * `x-dente-organization-id` никогда не выбирает чужой тенант).
 *
 * Без drizzle-миграций: маршрут читает существующие таблицы/файлы, а
 * `seq` медиа-дельты выводится из mtimeMs контентно-адресованного vault.
 */

const STANDBY_PULL_TOKEN_ENV = "DENTE_WARM_STANDBY_PULL_TOKEN";
const STANDBY_ORG_ID_ENV = "DENTE_WARM_STANDBY_ORGANIZATION_ID";
const SNAPSHOT_SIGNING_KEY_ENV = "DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM";
const MIN_PULL_TOKEN_LENGTH = 24;
const SHA256_RE = /^[a-f0-9]{64}$/i;
const MAX_MEDIA_MANIFEST_BYTES = 64 * 1024 * 1024;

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

interface StandbyAuthFailure {
	statusCode: number;
	code: string;
	message: string;
}

function readBearerToken(request: FastifyRequest): string | null {
	const auth = request.headers.authorization;
	if (!auth || typeof auth !== "string") return null;
	const trimmed = auth.trim();
	if (!trimmed.toLowerCase().startsWith("bearer ")) return null;
	const token = trimmed.slice(7).trim();
	return token.length > 0 ? token : null;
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

async function readManifestJsonSafe(manifestPath: string): Promise<unknown> {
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
	return JSON.parse(await fsp.readFile(manifestPath, "utf8"));
}

function authorizeStandbyPull(request: FastifyRequest): StandbyAuthFailure | null {
	const configuredToken = process.env[STANDBY_PULL_TOKEN_ENV]?.trim() ?? "";
	if (configuredToken.length < MIN_PULL_TOKEN_LENGTH) {
		return {
			statusCode: 503,
			code: "STANDBY_PULL_DISABLED",
			message: "Standby pull-токен не настроен — DR-поток отключён (fail closed).",
		};
	}
	if (!timingSafeSecretEqual(readBearerToken(request), configuredToken)) {
		return {
			statusCode: 401,
			code: "STANDBY_PULL_UNAUTHORIZED",
			message: "Неверный системный токен standby.",
		};
	}
	return null;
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

async function resolvePullOrganizationId(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<string | null> {
	const headerRaw = request.headers["x-dente-organization-id"];
	const headerOrg =
		typeof headerRaw === "string" && z.string().uuid().safeParse(headerRaw.trim()).success
			? headerRaw.trim()
			: null;

	const pinnedOrgRaw = process.env[STANDBY_ORG_ID_ENV]?.trim() ?? "";
	if (pinnedOrgRaw) {
		const pinnedParsed = z.string().uuid().safeParse(pinnedOrgRaw);
		if (!pinnedParsed.success) {
			await reply.code(503).send({
				ok: false,
				error: "STANDBY_ORG_MISCONFIGURED",
				message: "Некорректный UUID в DENTE_WARM_STANDBY_ORGANIZATION_ID.",
			});
			return null;
		}
		if (headerOrg && headerOrg !== pinnedParsed.data) {
			await reply.code(403).send({
				ok: false,
				error: "STANDBY_ORG_MISMATCH",
				message: "Запрошенная организация не совпадает с привязанным тенантом standby.",
			});
			return null;
		}
		return pinnedParsed.data;
	}

	const activeIds = await listActiveOrganizationIds(2);
	const singleActiveId = activeIds.length === 1 ? activeIds[0] : undefined;
	if (singleActiveId) {
		if (headerOrg && headerOrg !== singleActiveId) {
			await reply.code(403).send({
				ok: false,
				error: "STANDBY_ORG_MISMATCH",
				message: "Запрошенная организация не совпадает с активным тенантом узла.",
			});
			return null;
		}
		return singleActiveId;
	}
	if (activeIds.length === 0) {
		await reply.code(503).send({
			ok: false,
			error: "NO_ACTIVE_ORGANIZATION",
			message: "Нет активной организации для DR-снимка.",
		});
		return null;
	}
	await reply.code(409).send({
		ok: false,
		error: "ORG_AMBIGUOUS",
		message:
			"Несколько активных организаций — задайте DENTE_WARM_STANDBY_ORGANIZATION_ID на основном узле.",
	});
	return null;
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
			const authFailure = authorizeStandbyPull(request);
			if (authFailure) {
				return reply
					.code(authFailure.statusCode)
					.send({ ok: false, error: authFailure.code, message: authFailure.message });
			}
			const organizationId = await resolvePullOrganizationId(request, reply);
			if (!organizationId) return reply;

			const signingKeyResult = loadSigningPrivateKey();
			if (signingKeyResult.status === "invalid") {
				return reply.code(503).send({
					ok: false,
					error: "SNAPSHOT_SIGNING_KEY_INVALID",
					message: "Некорректный Ed25519-ключ подписи снапшота — выдача остановлена (fail closed).",
				});
			}

			const result = await createTenantEncryptedBackup(organizationId);
			if (!result.success || !result.filePath) {
				return reply.code(500).send({
					ok: false,
					error: "SNAPSHOT_CREATION_FAILED",
					message: result.error ?? "Не удалось создать DENTETB2-снимок.",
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

			const snapshotSha256 = result.sha256 ?? (await sha256FileStreaming(result.filePath));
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

			const contentLength = result.sizeBytes ?? (await fsp.stat(result.filePath)).size;
			reply.header("content-length", String(contentLength));
			return reply.send(fs.createReadStream(result.filePath));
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
			const authFailure = authorizeStandbyPull(request);
			if (authFailure) {
				return reply
					.code(authFailure.statusCode)
					.send({ ok: false, error: authFailure.code, message: authFailure.message });
			}
			const organizationId = await resolvePullOrganizationId(request, reply);
			if (!organizationId) return reply;

			const sinceSeq = query.sinceSeq;
			const maxItems = query.limit ?? 500;

			const archivePath = standbySnapshotMediaArchivePath(organizationId);
			await createTenantMediaVaultBackup(organizationId, {
				archivePath,
				uploadsDir: options.mediaVaultDirs?.uploadsDir,
				dicomDir: options.mediaVaultDirs?.dicomDir,
				scansDir: options.mediaVaultDirs?.scansDir,
			});

			const manifestPath = getMediaManifestPathForArchive(archivePath);
			let rawManifest: unknown;
			try {
				rawManifest = await readManifestJsonSafe(manifestPath);
			} catch (err) {
				logger.error(
					{ err: safeLogError(err), organizationId },
					"Манифест media vault недоступен после обновления",
				);
				return reply.code(isManifestLimitError(err) ? 400 : 500).send({
					ok: false,
					error: isManifestLimitError(err)
						? "MEDIA_MANIFEST_UNSAFE"
						: "MEDIA_MANIFEST_UNAVAILABLE",
					message: isManifestLimitError(err)
						? "Манифест media vault не прошёл проверку безопасности."
						: "Не удалось прочитать манифест media vault.",
				});
			}

			let manifest: ReturnType<typeof parseMediaVaultManifest>;
			try {
				manifest = parseMediaVaultManifest(rawManifest);
			} catch (err) {
				logger.error(
					{ err: safeLogError(err), organizationId },
					"Повреждённый манифест media vault после обновления",
				);
				return reply.code(500).send({
					ok: false,
					error: "MEDIA_MANIFEST_INVALID",
					message: "Манифест media vault повреждён.",
				});
			}
			if (manifest.organizationId !== organizationId) {
				logger.error(
					{ expectedOrgId: organizationId, manifestOrgId: manifest.organizationId },
					"Обнаружено несоответствие organizationId в манифесте media vault",
				);
				return reply.code(403).send({
					ok: false,
					error: "MEDIA_MANIFEST_TENANT_MISMATCH",
					message: "Манифест media vault не принадлежит активной организации.",
				});
			}
			const pendingEntries = manifest.entries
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
				hasMore: selectedEntries.length < pendingEntries.length,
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
			const authFailure = authorizeStandbyPull(request);
			if (authFailure) {
				return reply
					.code(authFailure.statusCode)
					.send({ ok: false, error: authFailure.code, message: authFailure.message });
			}
			const organizationId = await resolvePullOrganizationId(request, reply);
			if (!organizationId) return reply;

			const sha256 = params.sha256.toLowerCase();

			const archivePath = standbySnapshotMediaArchivePath(organizationId);
			const vaultDir = getMediaVaultDirForBackup(archivePath, organizationId);
			const manifestPath = getMediaManifestPathForArchive(archivePath);
			let manifest: ReturnType<typeof parseMediaVaultManifest> | null = null;
			try {
				manifest = parseMediaVaultManifest(
					await readManifestJsonSafe(manifestPath),
				);
			} catch (err) {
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
				manifest = null;
			}
			if (manifest && manifest.organizationId !== organizationId) {
				logger.error(
					{ expectedOrgId: organizationId, manifestOrgId: manifest.organizationId },
					"Обнаружено несоответствие organizationId в манифесте media vault при запросе чанка",
				);
				return reply.code(403).send({
					ok: false,
					error: "MEDIA_MANIFEST_TENANT_MISMATCH",
					message: "Манифест media vault не принадлежит активной организации.",
				});
			}
			const entry = manifest?.entries.find((e) => e.sha256 === sha256) ?? null;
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
