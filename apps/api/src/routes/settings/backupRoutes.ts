import crypto from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { requireDatabaseUrl, resolveDirectDatabaseUrl } from "../../db/client.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	extractIdempotencyKey,
	isValidUuid,
} from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { getRequestIdentity } from "../../security/identity.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { VAULT_LOOPBACK_SCOPE } from "../../security/vaultLoopbackAuth.js";
import { publicApiErrorMessage } from "../../serverModules/lifecycleHooks.js";
import { requireSettingsSensitiveReadAccess } from "./settingsHelpers/settingsGuards.js";
import {
	backupsDirectory,
	createTenantEncryptedBackup,
	createTenantMediaVaultBackup,
	resolveBackupCandidateKeys,
	resolveEncryptionKey,
	restoreTenantMediaVault,
	restoreTenantSnapshotStreaming,
} from "../../services/backupWorker.js";
import {
	pushOffsiteEncryptedSnapshot,
	pushOffsiteSyncDelta,
	type OffsiteHttpTransportFn,
} from "../../services/backup/offsiteDeltaPushService.js";
import type { IS3StorageAdapter } from "../../services/cloudBackupEngine.js";
import {
	authorizeAndConsumeBulkExport,
	finalizeExportApprovalStats,
} from "../../services/sec6/index.js";

const logger = createApiLogger("backupRoutes");

interface CachedBackupFileMeta {
	readonly mtimeMs: number;
	readonly sizeBytes: number;
	readonly sha256: string;
	readonly format: string;
}

const backupFileMetaCache = new BoundedTtlMap<string, CachedBackupFileMeta>({
	maxEntries: 256,
	ttlMs: 30 * 60_000,
});

const createBackupBodySchema = z
	.object({
		sanitizeForSupport: z.boolean().optional(),
		includeMedia: z.boolean().optional(),
	})
	.strict()
	.optional();

const restoreBackupBodySchema = z
	.object({
		filename: z.string().min(1).max(255),
		includeMedia: z.boolean().optional(),
	})
	.strict();

const offsiteBackupPushBodySchema = z
	.object({
		mode: z.enum(["delta", "snapshot", "both"]).default("both"),
		nodeId: z.string().trim().min(1).max(96).optional(),
		backupType: z.enum(["daily", "weekly", "monthly"]).optional(),
		fencingEpoch: z.number().int().min(1).max(1_000_000).optional(),
		batchSize: z.number().int().min(1).max(250).optional(),
		maxBatches: z.number().int().min(1).max(50).optional(),
	})
	.strict()
	.optional();

export interface BackupRoutesOptions {
	readonly offsiteStorage?: IS3StorageAdapter | undefined;
	readonly offsiteHttpTransport?: OffsiteHttpTransportFn | undefined;
	readonly offsiteBackupUrl?: string | undefined;
	readonly offsiteAuthToken?: string | undefined;
	readonly offsiteNodePrivateKeyPem?: string | undefined;
	readonly backupDir?: string | undefined;
}

async function pathExists(targetPath: string): Promise<boolean> {
	try {
		await fsPromises.access(targetPath);
		return true;
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), targetPath }, "Backup path not accessible");
		return false;
	}
}

async function computeFileSha256Stream(filePath: string): Promise<string> {
	const hash = crypto.createHash("sha256");
	const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
	for await (const chunk of stream) {
		hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	return hash.digest("hex");
}

async function readArchiveMagic(filePath: string): Promise<string> {
	const fh = await fsPromises.open(filePath, "r");
	const buf = Buffer.alloc(8);
	try {
		const { bytesRead } = await fh.read(buf, 0, 8, 0);
		const ascii = buf.subarray(0, bytesRead).toString("ascii");
		if (ascii === "DENTETB2" || ascii === "DENTETB1") return ascii;
		return "legacy";
	} finally {
		await fh.close();
	}
}

async function mapWithConcurrency<T, R>(
	items: readonly T[],
	concurrency: number,
	mapper: (item: T) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let cursor = 0;
	const workerCount = Math.min(Math.max(1, concurrency), items.length);
	await Promise.all(
		Array.from({ length: workerCount }, async () => {
			while (cursor < items.length) {
				const idx = cursor++;
				const item = items[idx];
				if (item !== undefined) {
					results[idx] = await mapper(item);
				}
			}
		}),
	);
	return results;
}

function isAuthorizedVaultLoopback(principal: VerifiedPrincipal | undefined): boolean {
	return (
		principal?.authMode === "vault_loopback" &&
		principal.role === VAULT_LOOPBACK_SCOPE
	);
}

export function registerBackupRoutes(
	app: FastifyInstance,
	options: BackupRoutesOptions = {},
): void {
	const backupAuthOptions = {
		requireStaffToken: true,
	} as const;
	const backupVaultAllowedAuthOptions = {
		requireStaffToken: true,
		allowInternalBackupVaultLoopback: true,
	} as const;

	/**
	 * Получить список реальных зашифрованных копий на диске с SHA-256 и точным размером в байтах.
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/settings/backup/list",
		permission: "settings.read",
		authOptions: backupVaultAllowedAuthOptions,
		handler: async ({ principal, organizationId, request, reply }) => {
			const isVaultLoopback = isAuthorizedVaultLoopback(principal);
			let orgId = organizationId;
			if (!isVaultLoopback) {
				const guardedOrgId = await requireSettingsSensitiveReadAccess(request, reply);
				if (!guardedOrgId || reply.sent) return;
				orgId = organizationId ?? guardedOrgId;
			}

			try {
				const dir = backupsDirectory();
				if (!(await pathExists(dir))) {
					return { backups: [] };
				}

				const files = await fsPromises.readdir(dir);
				const orgPrefix = `org_${orgId}_`;
				const matchingFiles = files.filter(
					(f) =>
						f.startsWith(orgPrefix) &&
						(f.endsWith(".sql.enc") ||
							f.endsWith(".dente") ||
							f.endsWith(".dentalbackup")),
				);

				const backups = (
					await mapWithConcurrency(matchingFiles, 1, async (filename) => {
						const fullPath = path.join(dir, filename);
						let stat: fs.Stats;
						try {
							stat = await fsPromises.lstat(fullPath);
						} catch (statErr: unknown) {
							if (
								typeof statErr === "object" &&
								statErr !== null &&
								Reflect.get(statErr, "code") === "ENOENT"
							) {
								return null;
							}
							throw statErr;
						}
						if (stat.isSymbolicLink() || !stat.isFile()) {
							request.log.warn(
								{ filename },
								"[backup] Skipped symlink or non-regular backup entry",
							);
							return null;
						}
						const cached = backupFileMetaCache.get(fullPath);
						let sha256 = "";
						let format = "legacy";
						if (cached && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.size) {
							sha256 = cached.sha256;
							format = cached.format;
						} else {
							try {
								sha256 = await computeFileSha256Stream(fullPath);
								format = await readArchiveMagic(fullPath);
								backupFileMetaCache.set(fullPath, {
									mtimeMs: stat.mtimeMs,
									sizeBytes: stat.size,
									sha256,
									format,
								});
							} catch (hashErr: unknown) {
								request.log.warn(
									{ err: safeLogError(hashErr), filename },
									"[backup] Failed to compute backup metadata",
								);
								sha256 = "";
							}
						}
						return {
							id: filename,
							filename,
							filePath: filename,
							format,
							sizeBytes: stat.size,
							createdAt: stat.mtime.toISOString(),
							sha256,
						};
					})
				)
					.filter((entry): entry is NonNullable<typeof entry> => entry !== null)
					.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

				return { backups };
			} catch (err: unknown) {
				request.log.error(
					{ err: safeLogError(err) },
					"[backup] Failed to list backup directory",
				);
				reply.code(500);
				return {
					error: "BackupListFailed",
					message: publicApiErrorMessage(err, 500),
				};
			}
		},
	});

	/**
	 * Запустить реальное создание зашифрованной резервной копии базы клиники (DENTETB2).
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/settings/backup/create",
		permission: "settings.write",
		authOptions: backupVaultAllowedAuthOptions,
		handler: async ({ principal, organizationId, runReadTx, runWriteTx, request, reply }) => {
			const orgId = organizationId;
			if (!orgId) {
				reply.code(401);
				return { error: "StaffAuthRequired" };
			}

			const bodyParsed = createBackupBodySchema.safeParse(request.body);
			if (!bodyParsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Лишние или некорректные параметры запроса резервного копирования.",
				};
			}

			const isVaultLoopback = isAuthorizedVaultLoopback(principal);
			const identity = getRequestIdentity(request);
			const actorRole = principal?.role ?? identity.role;
			const actorUserId = isVaultLoopback ? null : (principal?.userId ?? identity.userId);
			if (!isVaultLoopback && actorRole !== "owner" && actorRole !== "system_admin") {
				reply.code(403);
				return {
					error: "PermissionDenied",
					message:
						"Создание полной резервной копии базы данных доступно только владельцу или системному администратору клиники.",
				};
			}

			let dlpApprovalId: string | null = null;
			if (principal && !isVaultLoopback) {
				const armor = await authorizeAndConsumeBulkExport({
					organizationId: orgId,
					principal,
					exportScope: "full_backup_manual",
					approvalHeaderValue: request.headers["x-dlp-export-approval"],
					ipAddress: request.ip ?? null,
					userAgent:
						typeof request.headers["user-agent"] === "string"
							? request.headers["user-agent"]
							: null,
					runReadTx,
					runWriteTx,
				});
				if (!armor.allowed) {
					reply.code(armor.statusCode);
					return {
						error: armor.error,
						message: armor.message,
					};
				}
				dlpApprovalId = armor.approvalId;
			}

			const outcome = await createTenantEncryptedBackup(orgId, {
				sanitizeForSupport: bodyParsed.data?.sanitizeForSupport,
			});
			if (!outcome.success || !outcome.filePath) {
				reply.code(500);
				return {
					success: false,
					error: outcome.error || "Не удалось создать резервную копию",
				};
			}

			let finalPath = outcome.filePath;
			let finalFilename = path.basename(finalPath);
			const orgPrefix = `org_${orgId}_`;
			if (!finalFilename.startsWith(orgPrefix)) {
				const targetFilename = `${orgPrefix}${finalFilename}`;
				const targetPath = path.join(path.dirname(finalPath), targetFilename);
				try {
					await fsPromises.rename(finalPath, targetPath);
					finalPath = targetPath;
					finalFilename = targetFilename;
				} catch (renameErr: unknown) {
					request.log.warn(
						{ err: safeLogError(renameErr), finalPath, targetPath },
						"[backup] Failed to rename backup file with custom prefix",
					);
				}
			}

			const stat = await fsPromises.stat(finalPath);
			const sha256 = await computeFileSha256Stream(finalPath);

			if (dlpApprovalId) {
				await finalizeExportApprovalStats({
					organizationId: orgId,
					approvalId: dlpApprovalId,
					rowsExported: null,
					exportSha256: sha256,
					actorUserId: principal?.userId ?? null,
					runWriteTx,
				});
			}

			let mediaVault:
				| Awaited<ReturnType<typeof createTenantMediaVaultBackup>>
				| undefined;
			let mediaVaultStatus: "ok" | "degraded" | "skipped" = "skipped";
			let mediaVaultWarning: string | undefined;
			const shouldIncludeMedia =
				bodyParsed.data?.includeMedia !== false &&
				bodyParsed.data?.sanitizeForSupport !== true;
			if (shouldIncludeMedia) {
				try {
					mediaVault = await createTenantMediaVaultBackup(orgId, {
						archivePath: finalPath,
					});
					mediaVaultStatus = "ok";
				} catch (mediaErr: unknown) {
					mediaVaultStatus = "degraded";
					mediaVaultWarning =
						"База данных сохранена, но синхронизация медиа-файлов не выполнена. Проверьте свободное место на диске и повторите резервное копирование.";
					request.log.warn(
						{
							err: safeLogError(mediaErr),
							organizationId: orgId,
							filename: finalFilename,
						},
						"[backup] Media vault incremental sync failed",
					);
				}
			}

			try {
				await runWriteTx(async (tx) =>
					recordAuditEventInDb(
						orgId,
						{
							entityType: "backup",
							entityId: finalFilename,
							action: "BACKUP_CREATED",
							actorUserId,
							reason: `${isVaultLoopback ? `scope=${VAULT_LOOPBACK_SCOPE}, ` : ""}sizeBytes=${stat.size}, sha256=${sha256.slice(0, 16)}, mediaVaultStatus=${mediaVaultStatus}${
								mediaVault
									? `, mediaFiles=${mediaVault.totalFiles}, mediaDedup=${mediaVault.deduplicatedFiles}`
									: ""
							}`,
						},
						tx,
					),
				);
			} catch (auditErr: unknown) {
				request.log.warn(
					{
						err: safeLogError(auditErr),
						organizationId: orgId,
						filename: finalFilename,
					},
					"[backup] Failed to record BACKUP_CREATED audit event",
				);
			}

			return {
				success: true,
				filename: finalFilename,
				format: "DENTETB2",
				sizeBytes: stat.size,
				createdAt: stat.mtime.toISOString(),
				sha256,
				mediaVaultStatus,
				...(mediaVaultWarning ? { warning: mediaVaultWarning } : {}),
				...(mediaVault ? { mediaVault } : {}),
			};
		},
	});

	/**
	 * Потоково восстановить клинику из локальной зашифрованной резервной копии
	 * (`DENTETB2` или legacy `DENTETB1`) с проверкой GCM AuthTag до `COMMIT`.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/settings/backup/restore",
		permission: "settings.write",
		authOptions: backupAuthOptions,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) => {
			const orgId = organizationId;
			if (!orgId) {
				return reply.code(401).send({ error: "StaffAuthRequired" });
			}

			const bodyParsed = restoreBackupBodySchema.safeParse(request.body);
			if (!bodyParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Укажите корректное имя файла резервной копии.",
				});
			}

			const identity = getRequestIdentity(request);
			const actorRole = principal?.role ?? identity.role;
			const actorUserId = principal?.userId ?? identity.userId;
			if (actorRole !== "owner" && actorRole !== "system_admin") {
				return reply.code(403).send({
					error: "PermissionDenied",
					message:
						"Восстановление резервной копии базы данных доступно только владельцу или системному администратору клиники.",
				});
			}

			const keyResult = resolveEncryptionKey();
			if ("error" in keyResult) {
				return reply.code(500).send({
					error: "EncryptionKeyMissing",
					message: keyResult.error,
				});
			}

			const { filename, includeMedia } = bodyParsed.data;
			const orgPrefix = `org_${orgId}_`;
			if (
				filename.includes("/") ||
				filename.includes("\\") ||
				filename.includes("..") ||
				path.basename(filename) !== filename ||
				!filename.startsWith(orgPrefix) ||
				!filename.endsWith(".dentalbackup")
			) {
				return reply.code(400).send({
					error: "InvalidBackupFilename",
					message: "Недопустимое имя файла резервной копии для этой организации.",
				});
			}

			const rootDir = path.resolve(backupsDirectory());
			const resolvedPath = path.resolve(rootDir, filename);
			if (!resolvedPath.startsWith(`${rootDir}${path.sep}`)) {
				return reply.code(400).send({
					error: "InvalidBackupPath",
					message: "Путь к резервной копии выходит за пределы безопасной директории.",
				});
			}

			let resolvedStat: fs.Stats;
			try {
				resolvedStat = await fsPromises.lstat(resolvedPath);
			} catch (statErr: unknown) {
				if (
					typeof statErr === "object" &&
					statErr !== null &&
					Reflect.get(statErr, "code") === "ENOENT"
				) {
					return reply.code(404).send({
						error: "BackupNotFound",
						message: "Файл резервной копии не найден.",
					});
				}
				throw statErr;
			}
			if (resolvedStat.isSymbolicLink() || !resolvedStat.isFile()) {
				return reply.code(400).send({
					error: "InvalidBackupPath",
					message: "Символические ссылки и нестандартные файлы резервных копий отклонены.",
				});
			}

			const candidateKeys = resolveBackupCandidateKeys(keyResult.key);
			const pgClient = new pg.Client({
				connectionString: resolveDirectDatabaseUrl() ?? requireDatabaseUrl(),
			});
			let dbRestored = false;
			try {
				await pgClient.connect();
				const result = await restoreTenantSnapshotStreaming({
					archivePath: resolvedPath,
					encryptionKey32Bytes: keyResult.key,
					candidateKeys,
					expectedOrganizationId: orgId,
					pgClient,
				});
				dbRestored = true;

				const mediaVault =
					includeMedia !== false
						? await restoreTenantMediaVault({
								archivePath: resolvedPath,
								expectedOrganizationId: orgId,
								encryptionKey32Bytes: keyResult.key,
								candidateKeys,
							})
						: undefined;

				try {
					await runWriteTx(async (tx) =>
						recordAuditEventInDb(
							orgId,
							{
								entityType: "backup",
								entityId: filename,
								action: "BACKUP_RESTORED",
								actorUserId,
								reason: `format=${result.format}, tables=${result.restoredTables}, rows=${result.restoredRows}${
									mediaVault?.manifestFound
										? `, mediaRestored=${mediaVault.restoredFiles}`
										: ""
								}`,
							},
							tx,
						),
					);
				} catch (auditErr: unknown) {
					request.log.warn(
						{ err: safeLogError(auditErr), organizationId: orgId, filename },
						"[backup] Failed to record BACKUP_RESTORED audit event",
					);
				}

				return {
					success: true,
					filename,
					format: result.format,
					restoredTables: result.restoredTables,
					restoredRows: result.restoredRows,
					...(mediaVault ? { mediaVault } : {}),
				};
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				request.log.error(
					{ err: safeLogError(err), organizationId: orgId, filename, dbRestored },
					"[backup] Failed to restore tenant backup",
				);
				if (dbRestored) {
					return reply.code(500).send({
						success: false,
						dbRestored: true,
						mediaVaultStatus: "degraded",
						error: "BackupMediaRestoreFailed",
						message:
							"База данных уже восстановлена, но восстановление медиа-файлов завершилось ошибкой. Повторите восстановление медиа-хранилища.",
					});
				}
				const isIncompatibleSchemaErr = /Incompatible backup archive/i.test(msg);
				if (isIncompatibleSchemaErr) {
					return reply.code(409).send({
						success: false,
						error: "BackupSchemaIncompatible",
						message:
							"Резервная копия создана на более новой версии схемы базы данных. Сначала обновите приложение.",
					});
				}
				const isIntegrityOrTenantErr =
					/Unsupported state|unable to authenticate|Tenant mismatch|Corrupted backup|Unsupported archive|Incomplete backup/i.test(
						msg,
					);
				return reply.code(isIntegrityOrTenantErr ? 400 : 500).send({
					success: false,
					error: isIntegrityOrTenantErr ? "BackupIntegrityFailed" : "BackupRestoreFailed",
					message: isIntegrityOrTenantErr
						? "Архив повреждён, подделан или не принадлежит этой клинике; изменения в базе данных полностью отменены."
						: "Ошибка восстановления резервной копии; изменения в базе данных отменены.",
				});
			} finally {
				try {
					await pgClient.end();
				} catch (endErr) {
					request.log.warn(
						{ err: safeLogError(endErr) },
						"[backup] Failed to close restore pg.Client",
					);
				}
			}
		},
	});

	/**
	 * Отправить зашифрованный оффсайт-снимок DENTETB2 (GFS 7/4/12) и/или инкрементальную
	 * дельту `sync_change_log` в S3 Vault / Cloud-Relay с атомарным сдвигом watermark
	 * `offsite_cloud_backup:<nodeId>` строго ПОСЛЕ подтверждения записи (08V §6).
	 * Использует `defineStreamRoute` с короткими `runReadTx`/`runWriteTx` (0 открытой PG TX во время сети).
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/settings/backup/offsite-push",
		permission: "settings.write",
		authOptions: backupVaultAllowedAuthOptions,
		handler: async ({ principal, organizationId, runReadTx, runWriteTx, request, reply }) => {
			const orgId = organizationId;
			if (!orgId) {
				return reply.code(401).send({ error: "StaffAuthRequired" });
			}

			const isVaultLoopback = isAuthorizedVaultLoopback(principal);
			const identity = getRequestIdentity(request);
			const actorRole = principal?.role ?? identity.role;
			const actorUserId = isVaultLoopback ? null : (principal?.userId ?? identity.userId);
			if (!isVaultLoopback && actorRole !== "owner" && actorRole !== "system_admin") {
				return reply.code(403).send({
					error: "PermissionDenied",
					message:
						"Отправка зашифрованного оффсайт-бэкапа доступна только владельцу или системному администратору клиники.",
				});
			}

			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "IdempotencyKeyRequired",
					message: "Для отправки оффсайт-бэкапа требуется корректный UUID заголовок Idempotency-Key.",
				});
			}

			const bodyParsed = offsiteBackupPushBodySchema.safeParse(request.body);
			if (!bodyParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса оффсайт-резервного копирования.",
				});
			}

			const mode = bodyParsed.data?.mode ?? "both";
			const nodeId = bodyParsed.data?.nodeId;
			const fencingEpoch = bodyParsed.data?.fencingEpoch;

			let deltaResult:
				| Awaited<ReturnType<typeof pushOffsiteSyncDelta>>
				| undefined;
			let snapshotResult:
				| Awaited<ReturnType<typeof pushOffsiteEncryptedSnapshot>>
				| undefined;

			if (mode === "delta" || mode === "both") {
				deltaResult = await pushOffsiteSyncDelta({
					organizationId: orgId,
					nodeId,
					fencingEpoch,
					batchSize: bodyParsed.data?.batchSize,
					maxBatches: bodyParsed.data?.maxBatches,
					storage: options.offsiteStorage,
					httpTransport: options.offsiteHttpTransport,
					offsiteBackupUrl: options.offsiteBackupUrl,
					offsiteAuthToken: options.offsiteAuthToken,
					nodePrivateKeyPem: options.offsiteNodePrivateKeyPem,
					runReadTx,
					runWriteTx,
				});
			}

			if (mode === "snapshot" || mode === "both") {
				snapshotResult = await pushOffsiteEncryptedSnapshot({
					organizationId: orgId,
					nodeId,
					fencingEpoch,
					backupType: bodyParsed.data?.backupType,
					storage: options.offsiteStorage,
					httpTransport: options.offsiteHttpTransport,
					offsiteBackupUrl: options.offsiteBackupUrl,
					offsiteAuthToken: options.offsiteAuthToken,
					nodePrivateKeyPem: options.offsiteNodePrivateKeyPem,
					backupDir: options.backupDir,
					runReadTx,
				});
			}

			const keyMissing =
				deltaResult?.status === "encryption_key_missing" ||
				snapshotResult?.status === "encryption_key_missing";
			if (keyMissing) {
				return reply.code(500).send({
					success: false,
					error: "EncryptionKeyMissing",
					message:
						deltaResult?.error ??
						snapshotResult?.error ??
						"Ключ шифрования CLINIC_ENCRYPTION_KEY не настроен.",
				});
			}

			const allNotConfigured =
				(!deltaResult || deltaResult.status === "not_configured") &&
				(!snapshotResult || snapshotResult.status === "not_configured");
			const anyDeferred =
				deltaResult?.status === "deferred_offline" ||
				snapshotResult?.status === "deferred_offline";
			const anyFailed =
				deltaResult?.status === "upload_failed" ||
				snapshotResult?.status === "upload_failed";

			const overallStatus = allNotConfigured
				? "not_configured"
				: anyDeferred
					? "deferred_offline"
					: anyFailed
						? "upload_failed"
						: "ok";

			if (overallStatus === "ok") {
				try {
					await runWriteTx(async (tx) =>
						recordAuditEventInDb(
							orgId,
							{
								entityType: "backup",
								entityId: snapshotResult?.backupId ?? deltaResult?.clientId ?? "offsite_push",
								action: "OFFSITE_BACKUP_PUSHED",
								actorUserId,
								reason: `${isVaultLoopback ? `scope=${VAULT_LOOPBACK_SCOPE}, ` : ""}mode=${mode}, idempotencyKey=${idempotencyKey}, deltaRows=${deltaResult?.uploadedRows ?? 0}, watermark=${deltaResult?.watermarkAfter ?? "n/a"}, snapshot=${snapshotResult?.status ?? "skipped"}`,
							},
							tx,
						),
					);
				} catch (auditErr: unknown) {
					request.log.warn(
						{ err: safeLogError(auditErr), organizationId: orgId },
						"[backup] Failed to record OFFSITE_BACKUP_PUSHED audit event",
					);
				}
			}

			return {
				success: overallStatus === "ok" || overallStatus === "not_configured" || overallStatus === "deferred_offline",
				status: overallStatus,
				mode,
				idempotencyKey,
				...(deltaResult ? { delta: deltaResult } : {}),
				...(snapshotResult ? { snapshot: snapshotResult } : {}),
			};
		},
	});
}
