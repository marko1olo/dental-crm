import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { backupsDirectory } from "../services/backup/backupCryptoUtils.js";
import {
	getMediaVaultDirForBackup,
	parseMediaVaultManifest,
	resolveSafeVaultTarget,
} from "../services/backup/mediaVaultSync.js";
import { createTenantMediaVaultBackup } from "../services/backup/mediaVaultSync.js";
import { createTenantEncryptedBackup } from "../services/backup/tenantSnapshotSerializer.js";
import { listActiveOrganizationIds } from "../db/tenantIterator.js";
import { configuredClinicalAccessSecret } from "../accessGuard.js";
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
 * `DENTE_WARM_STANDBY_PULL_TOKEN`), плюс существующий admin-secret bypass.
 * Без настроенного токена маршруты fail closed (503 STANDBY_PULL_DISABLED).
 *
 * Без drizzle-миграций: маршрут читает существующие таблицы/файлы, а
 * `seq` медиа-дельты выводится из mtimeMs контентно-адресованного vault.
 */

const STANDBY_PULL_TOKEN_ENV = "DENTE_WARM_STANDBY_PULL_TOKEN";
const SNAPSHOT_SIGNING_KEY_ENV = "DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM";
const PRIMARY_FENCING_EPOCH = 1;
const MIN_PULL_TOKEN_LENGTH = 24;
const SHA256_RE = /^[a-f0-9]{64}$/i;

const deltaQuerySchema = z.object({
	sinceSeq: z.coerce.number().int().nonnegative().default(0),
});

const chunkParamsSchema = z.object({
	sha256: z.string().regex(SHA256_RE),
});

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

function authorizeStandbyPull(request: FastifyRequest): StandbyAuthFailure | null {
	const adminSecret = configuredClinicalAccessSecret();
	const adminHeader =
		request.headers["x-dente-admin-secret"] ?? request.headers["x-admin-secret"];
	if (
		timingSafeSecretEqual(
			typeof adminHeader === "string" ? adminHeader : null,
			adminSecret,
		)
	) {
		return null;
	}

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

function loadSigningPrivateKey(): crypto.KeyObject | null {
	const pem = process.env[SNAPSHOT_SIGNING_KEY_ENV]?.trim() ?? "";
	if (!pem) return null;
	try {
		return crypto.createPrivateKey(pem);
	} catch (err) {
		logger.error(
			{ err: safeLogError(err) },
			"Не удалось разобрать Ed25519-ключ подписи снапшота — подпись не будет отправлена",
		);
		return null;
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
	if (headerOrg) return headerOrg;

	const activeIds = await listActiveOrganizationIds(2);
	const singleActiveId = activeIds.length === 1 ? activeIds[0] : undefined;
	if (singleActiveId) return singleActiveId;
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
			"Несколько активных организаций — укажите x-dente-organization-id.",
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

	app.route({
		method: "GET",
		url: "/api/backup/snapshot",
		config: {
			rateLimit: snapshotRateLimit,
		},
		handler: async (request, reply) => {
			const authFailure = authorizeStandbyPull(request);
			if (authFailure) {
				return reply
					.code(authFailure.statusCode)
					.send({ ok: false, error: authFailure.code, message: authFailure.message });
			}
			const organizationId = await resolvePullOrganizationId(request, reply);
			if (!organizationId) return reply;

			const result = await createTenantEncryptedBackup(organizationId);
			if (!result.success || !result.filePath) {
				return reply.code(500).send({
					ok: false,
					error: "SNAPSHOT_CREATION_FAILED",
					message: result.error ?? "Не удалось создать DENTETB2-снимок.",
				});
			}

			const snapshotSha256 = await sha256FileStreaming(result.filePath);
			reply.header("content-type", "application/octet-stream");
			reply.header("x-dente-snapshot-sha256", snapshotSha256);
			reply.header("x-dente-fencing-epoch", String(PRIMARY_FENCING_EPOCH));

			const signingKey = loadSigningPrivateKey();
			if (signingKey) {
				// Клиент (warmLanStandbyDaemon.cjs) проверяет Ed25519-подпись
				// над hex-строкой sha256-дайджеста снапшота.
				const signature = crypto.sign(
					null,
					Buffer.from(snapshotSha256, "utf8"),
					signingKey,
				);
				reply.header("x-dente-snapshot-signature", signature.toString("base64"));
			}

			const stats = await fsp.stat(result.filePath);
			reply.header("content-length", String(stats.size));
			return reply.send(fs.createReadStream(result.filePath));
		},
	});

	app.route({
		method: "GET",
		url: "/api/backup/media-vault/delta",
		config: {
			rateLimit: deltaRateLimit,
		},
		handler: async (request, reply) => {
			const authFailure = authorizeStandbyPull(request);
			if (authFailure) {
				return reply
					.code(authFailure.statusCode)
					.send({ ok: false, error: authFailure.code, message: authFailure.message });
			}
			const organizationId = await resolvePullOrganizationId(request, reply);
			if (!organizationId) return reply;

			const queryRes = deltaQuerySchema.safeParse(request.query ?? {});
			if (!queryRes.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: "Некорректный параметр sinceSeq.",
				});
			}
			const sinceSeq = queryRes.data.sinceSeq;

			const archivePath = standbySnapshotMediaArchivePath(organizationId);
			await createTenantMediaVaultBackup(organizationId, {
				archivePath,
				uploadsDir: options.mediaVaultDirs?.uploadsDir,
				dicomDir: options.mediaVaultDirs?.dicomDir,
				scansDir: options.mediaVaultDirs?.scansDir,
			});

			const manifestPath = path.join(
				getMediaVaultDirForBackup(archivePath, organizationId),
				"media-manifest.json",
			);
			let rawManifest: unknown;
			try {
				rawManifest = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
			} catch (err) {
				logger.error(
					{ err: safeLogError(err), organizationId },
					"Манифест media vault недоступен после обновления",
				);
				return reply.code(500).send({
					ok: false,
					error: "MEDIA_MANIFEST_UNAVAILABLE",
					message: "Не удалось прочитать манифест media vault.",
				});
			}

			const manifest = parseMediaVaultManifest(rawManifest);
			const items = manifest.entries
				.filter((entry) => entry.mtimeMs > sinceSeq)
				.map((entry) => ({
					sha256: entry.sha256,
					sizeBytes: entry.sizeBytes,
					rootKind: entry.rootKind,
					relativePath: entry.relativePath,
					downloadUrl: `/api/backup/media-vault/chunks/${entry.sha256}`,
				}));
			const nextSeqId = manifest.entries.reduce(
				(max, entry) => Math.max(max, Math.trunc(entry.mtimeMs)),
				sinceSeq,
			);

			return reply.code(200).send({
				ok: true,
				organizationId,
				sinceSeq,
				nextSeqId,
				items,
			});
		},
	});

	app.route({
		method: "GET",
		url: "/api/backup/media-vault/chunks/:sha256",
		config: {
			rateLimit: snapshotRateLimit,
		},
		handler: async (request, reply) => {
			const authFailure = authorizeStandbyPull(request);
			if (authFailure) {
				return reply
					.code(authFailure.statusCode)
					.send({ ok: false, error: authFailure.code, message: authFailure.message });
			}
			const organizationId = await resolvePullOrganizationId(request, reply);
			if (!organizationId) return reply;

			const paramsRes = chunkParamsSchema.safeParse(request.params ?? {});
			if (!paramsRes.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: "Некорректный sha256 медиа-чанка.",
				});
			}
			const sha256 = paramsRes.data.sha256.toLowerCase();

			const archivePath = standbySnapshotMediaArchivePath(organizationId);
			const vaultDir = getMediaVaultDirForBackup(archivePath, organizationId);
			const manifestPath = path.join(vaultDir, "media-manifest.json");
			let manifest: ReturnType<typeof parseMediaVaultManifest> | null = null;
			try {
				manifest = parseMediaVaultManifest(
					JSON.parse(await fsp.readFile(manifestPath, "utf8")),
				);
			} catch {
				manifest = null;
			}
			const entry = manifest?.entries.find((e) => e.sha256 === sha256) ?? null;
			if (!entry) {
				return reply.code(404).send({
					ok: false,
					error: "MEDIA_CHUNK_NOT_FOUND",
					message: "Медиа-чанк с таким sha256 отсутствует в vault.",
				});
			}

			const { resolvedPath } = resolveSafeVaultTarget(vaultDir, entry.blobFilename);
			const blobStats = await fsp.stat(resolvedPath).catch(() => null);
			if (!blobStats?.isFile()) {
				return reply.code(404).send({
					ok: false,
					error: "MEDIA_CHUNK_NOT_FOUND",
					message: "Blob медиа-чанка отсутствует на диске vault.",
				});
			}

			reply.header("content-type", "application/octet-stream");
			reply.header("x-dente-media-sha256", entry.sha256);
			return reply.send(fs.createReadStream(resolvedPath));
		},
	});
}

export { STANDBY_PULL_TOKEN_ENV, SNAPSHOT_SIGNING_KEY_ENV };
