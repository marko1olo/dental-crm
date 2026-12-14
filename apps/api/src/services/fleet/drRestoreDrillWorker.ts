import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import type { DrRestoreDrillRunDto } from "@dental/shared";
import { desc, eq } from "drizzle-orm";
import pg from "pg";
import { pool, requireDatabaseUrl } from "../../db/client.js";
import { runMigrations } from "../../db/migrate.js";
import { type TenantDb, withTenantWriteCtx } from "../../db/rls.js";
import {
	drRestoreDrillRuns,
	type DrRestoreDrillRunRow,
	fleetNodes,
	proactiveClinicalAlerts,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import {
	backupsDirectory,
	isEncryptionKidRevoked,
	resolveBackupCandidateKeys,
	resolveEncryptionKeyWithKid,
} from "../backup/backupCryptoUtils.js";
import {
	getMediaManifestPathForArchive,
	getMediaVaultDirForBackup,
	parseMediaVaultManifest,
	resolveSafeVaultTarget,
	verifyMediaVaultBlobSha256Streaming,
} from "../backup/mediaVaultSync.js";
import {
	parseNdjsonSnapshotFrame,
	queryLivePgMigrationState,
	validateArchiveMigrationHead,
} from "../backup/restorerModules/pgRestorerSchemaAndDag.js";
import { restoreNdjsonSnapshotStreamToPg } from "../backup/restorerModules/ndjsonStreamRestorer.js";
import { buildSchemaBackupDag } from "../backup/schemaBackupRegistry.js";
import {
	BACKUP_FORMAT_V2,
	BACKUP_V2_GCM_TAG_LEN,
	BACKUP_V2_HEADER_LEN,
} from "../backup/tenantSnapshotSerializer.js";

const logger = createApiLogger("drRestoreDrillWorker");

const BACKUP_V2_FLAG_HAS_KID = 0x02;
const BACKUP_V2_MAX_KID_LEN = 128;
const KEY_VERIFICATION_TABLES = [
	"patients",
	"visits",
	"payments",
	"cash_operations",
] as const;

let activeDrillMutex: Promise<void> = Promise.resolve();

async function withRestoreDrillSemaphore<T>(task: () => Promise<T>): Promise<T> {
	const prev = activeDrillMutex;
	let release: (() => void) | undefined;
	activeDrillMutex = new Promise<void>((resolve) => {
		release = resolve;
	});
	await prev;
	try {
		return await task();
	} finally {
		release?.();
	}
}

export interface RunRestoreDrillOptions {
	readonly organizationId: string;
	readonly backupDir?: string | undefined;
	readonly archiveFileName?: string | undefined;
	readonly databaseUrl?: string | undefined;
	readonly encryptionKey32Bytes?: Buffer | undefined;
	readonly candidateKeys?: readonly Buffer[] | undefined;
	readonly verifyTempDbRestore?: boolean | undefined;
	readonly verifyMediaVaultSample?: boolean | undefined;
	readonly enforceIdlePool?: boolean | undefined;
	readonly onCriticalFailureAlert?:
		| ((info: {
				organizationId: string;
				backupFileName: string;
				failureSummary: string;
		  }) => Promise<void> | void)
		| undefined;
}

export interface RunRestoreDrillOutcome {
	readonly deferred: boolean;
	readonly deferReason?: string | undefined;
	readonly run: DrRestoreDrillRunDto | null;
}

interface ArchiveHeaderMetadata {
	readonly headerBuf: Buffer;
	readonly headerLen: number;
	readonly iv: Buffer;
	readonly authTagBuf: Buffer;
	readonly headerKid: string | null;
	readonly fileSize: number;
}

interface VerifiedArchiveStreamSummary {
	readonly organizationId: string;
	readonly migrationHead: string;
	readonly tableOrder: readonly string[];
	readonly tableCounts: ReadonlyMap<string, number>;
	readonly totalRows: number;
	readonly candidateKey: Buffer;
}

function toDto(row: DrRestoreDrillRunRow): DrRestoreDrillRunDto {
	return {
		id: row.id,
		organizationId: row.organizationId,
		backupFileName: row.backupFileName,
		backupMigrationHead: row.backupMigrationHead,
		authTagVerified: row.authTagVerified,
		schemaParityVerified: row.schemaParityVerified,
		fkDagRestoreVerified: row.fkDagRestoreVerified,
		mediaVaultSampledCount: row.mediaVaultSampledCount,
		mediaVaultVerifiedCount: row.mediaVaultVerifiedCount,
		restoredRowsTotal: Number(row.restoredRowsTotal),
		durationMs: row.durationMs,
		status: row.status,
		failureSummary: row.failureSummary ?? null,
		executedAt: row.executedAt.toISOString(),
	};
}

function buildDrillDatabaseUrl(baseUrl: string, drillDbName: string): string {
	const parsed = new URL(baseUrl);
	parsed.pathname = `/${drillDbName}`;
	return parsed.toString();
}

function quotePgIdentifier(ident: string): string {
	return `"${ident.replace(/"/g, '""')}"`;
}

async function resolveTargetBackupPath(
	organizationId: string,
	backupDir: string,
	archiveFileName?: string,
): Promise<string> {
	if (archiveFileName) {
		if (
			archiveFileName.includes("/") ||
			archiveFileName.includes("\\") ||
			archiveFileName.includes("..")
		) {
			throw new Error("Недопустимое имя файла резервной копии.");
		}
		const resolved = path.resolve(backupDir, archiveFileName);
		const root = path.resolve(backupDir);
		if (!resolved.startsWith(`${root}${path.sep}`)) {
			throw new Error("Путь к архиву выходит за пределы каталога копий.");
		}
		await fsp.access(resolved);
		return resolved;
	}

	const entries = await fsp.readdir(backupDir, { withFileTypes: true });
	const prefix = `org_${organizationId}_backup_`;
	const candidates: Array<{ path: string; mtimeMs: number }> = [];

	for (const entry of entries) {
		if (!entry.isFile()) continue;
		if (!entry.name.startsWith(prefix) || !entry.name.endsWith(".dentalbackup")) {
			continue;
		}
		if (entry.name.includes("_support")) continue;
		const fullPath = path.join(backupDir, entry.name);
		const stat = await fsp.stat(fullPath);
		candidates.push({ path: fullPath, mtimeMs: stat.mtimeMs });
	}

	candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
	const newest = candidates[0];
	if (!newest) {
		throw new Error(
			`Не найдена актуальная резервная копия формата DENTETB2 для организации ${organizationId}.`,
		);
	}
	return newest.path;
}

async function readDenteTb2ArchiveEnvelope(
	archivePath: string,
): Promise<ArchiveHeaderMetadata> {
	const stat = await fsp.stat(archivePath);
	if (stat.size < BACKUP_V2_HEADER_LEN + BACKUP_V2_GCM_TAG_LEN) {
		throw new Error("Повреждённый архив: размер меньше заголовка DENTETB2.");
	}

	const probeBuf = Buffer.alloc(BACKUP_V2_HEADER_LEN);
	const fh = await fsp.open(archivePath, "r");
	try {
		await fh.read(probeBuf, 0, BACKUP_V2_HEADER_LEN, 0);
		const magic = probeBuf.subarray(0, 8).toString("ascii");
		if (magic !== BACKUP_FORMAT_V2) {
			throw new Error(
				`Неподдерживаемый формат архива "${magic}": ожидается DENTETB2.`,
			);
		}
		const flags = probeBuf.readUInt32BE(40);
		const hasKid = (flags & BACKUP_V2_FLAG_HAS_KID) !== 0;
		let headerLen = BACKUP_V2_HEADER_LEN;
		let headerKid: string | null = null;
		let headerBuf = probeBuf;

		if (hasKid) {
			const kidLen = (flags >>> 8) & 0xff;
			if (kidLen < 1 || kidLen > BACKUP_V2_MAX_KID_LEN) {
				throw new Error("Повреждённый заголовок DENTETB2: некорректная длина kid.");
			}
			headerLen = BACKUP_V2_HEADER_LEN + kidLen;
			if (stat.size < headerLen + BACKUP_V2_GCM_TAG_LEN) {
				throw new Error("Повреждённый архив: неполный расширенный заголовок DENTETB2.");
			}
			headerBuf = Buffer.alloc(headerLen);
			await fh.read(headerBuf, 0, headerLen, 0);
			headerKid = headerBuf.subarray(BACKUP_V2_HEADER_LEN).toString("utf8");
		}

		if (headerKid && isEncryptionKidRevoked(headerKid)) {
			throw new Error(`Ключ шифрования "${headerKid}" отозван.`);
		}

		const authTagBuf = Buffer.alloc(BACKUP_V2_GCM_TAG_LEN);
		await fh.read(
			authTagBuf,
			0,
			BACKUP_V2_GCM_TAG_LEN,
			stat.size - BACKUP_V2_GCM_TAG_LEN,
		);

		return {
			headerBuf,
			headerLen,
			iv: headerBuf.subarray(24, 36),
			authTagBuf,
			headerKid,
			fileSize: stat.size,
		};
	} finally {
		await fh.close();
	}
}

function buildArchiveCandidateKeys(
	primaryKey: Buffer,
	extraKeys: readonly Buffer[] | undefined,
	preferredKid: string | null,
): readonly Buffer[] {
	const out: Buffer[] = [];
	const seen = new Set<string>();
	const pushKey = (buf: Buffer): void => {
		const hex = buf.toString("hex");
		if (seen.has(hex)) return;
		seen.add(hex);
		out.push(buf);
	};
	for (const k of resolveBackupCandidateKeys(primaryKey, preferredKid)) {
		pushKey(k);
	}
	for (const k of extraKeys ?? []) {
		pushKey(k);
	}
	return out;
}

async function verifyArchiveAeadAndFramesStreaming(params: {
	readonly archivePath: string;
	readonly expectedOrganizationId: string;
	readonly envelope: ArchiveHeaderMetadata;
	readonly candidateKeys: readonly Buffer[];
}): Promise<VerifiedArchiveStreamSummary> {
	let lastErr: unknown;

	for (const candidateKey of params.candidateKeys) {
		const decipher = crypto.createDecipheriv(
			"aes-256-gcm",
			candidateKey,
			params.envelope.iv,
		);
		decipher.setAAD(params.envelope.headerBuf);
		decipher.setAuthTag(params.envelope.authTagBuf);

		const readStream = fs.createReadStream(params.archivePath, {
			start: params.envelope.headerLen,
			end: params.envelope.fileSize - BACKUP_V2_GCM_TAG_LEN - 1,
			highWaterMark: 64 * 1024,
		});
		const gunzip = zlib.createGunzip();
		const plainOut = new PassThrough({ highWaterMark: 64 * 1024 });

		const pipePromise = pipeline(readStream, decipher, gunzip, plainOut);
		const rl = readline.createInterface({
			input: plainOut,
			crlfDelay: Number.POSITIVE_INFINITY,
		});

		let migrationHead = "unknown";
		let headerOrgId = "";
		let tableOrder: string[] = [];
		let footerSeen = false;
		let totalRows = 0;
		const tableHashes = new Map<string, crypto.Hash>();
		const tableCounts = new Map<string, number>();

		try {
			for await (const line of rl) {
				if (!line.trim()) continue;
				const frame = parseNdjsonSnapshotFrame(line);
				if (frame.kind === "header") {
					if (frame.format !== BACKUP_FORMAT_V2) {
						throw new Error(`Неподдерживаемый формат потока: ${frame.format}`);
					}
					if (frame.organizationId !== params.expectedOrganizationId) {
						throw new Error(
							`Несоответствие организации в архиве: ${frame.organizationId}`,
						);
					}
					headerOrgId = frame.organizationId;
					migrationHead = frame.migrationHead ?? "unknown";
					tableOrder = frame.tableOrder ?? [];
				} else if (frame.kind === "table_begin") {
					tableHashes.set(frame.table, crypto.createHash("sha256"));
					tableCounts.set(frame.table, 0);
				} else if (frame.kind === "rows") {
					const hasher = tableHashes.get(frame.table);
					if (hasher) {
						hasher.update(`${line}\n`, "utf8");
					}
					const prev = tableCounts.get(frame.table) ?? 0;
					tableCounts.set(frame.table, prev + frame.rows.length);
					totalRows += frame.rows.length;
				} else if (frame.kind === "table_end") {
					const actualCount = tableCounts.get(frame.table) ?? 0;
					if (actualCount !== frame.rowCount) {
						throw new Error(
							`Расхождение числа строк для таблицы "${frame.table}": ожидалось ${frame.rowCount}, получено ${actualCount}`,
						);
					}
					if (frame.sha256) {
						const actualSha = tableHashes.get(frame.table)?.digest("hex");
						if (actualSha !== frame.sha256) {
							throw new Error(
								`Контрольная сумма SHA-256 не сошлась для таблицы "${frame.table}"`,
							);
						}
					}
				} else if (frame.kind === "footer") {
					footerSeen = true;
				}
			}

			await pipePromise;
			if (!headerOrgId || !footerSeen) {
				throw new Error("Неполный поток DENTETB2: отсутствует заголовок или завершение.");
			}

			return {
				organizationId: headerOrgId,
				migrationHead,
				tableOrder,
				tableCounts,
				totalRows,
				candidateKey,
			};
		} catch (err) {
			readStream.destroy();
			plainOut.destroy();
			rl.close();
			await pipePromise.catch((pipeCleanupErr) => {
				logger.debug(
					{ err: safeLogError(pipeCleanupErr) },
					"Очистка потока проверки архива DENTETB2",
				);
			});
			lastErr = err;
		}
	}

	throw lastErr instanceof Error
		? lastErr
		: new Error("Не удалось расшифровать архив DENTETB2 ни одним ключом.");
}

async function verifySchemaParityAndMigrationHead(params: {
	readonly databaseUrl: string;
	readonly archiveSummary: VerifiedArchiveStreamSummary;
}): Promise<void> {
	const dag = buildSchemaBackupDag();
	for (const tableName of params.archiveSummary.tableOrder) {
		if (!dag.bySqlName.has(tableName)) {
			throw new Error(
				`Таблица "${tableName}" из резервной копии отсутствует в schemaBackupRegistry.`,
			);
		}
	}

	const client = new pg.Client({ connectionString: params.databaseUrl });
	await client.connect();
	try {
		const dbState = await queryLivePgMigrationState(client);
		validateArchiveMigrationHead(params.archiveSummary.migrationHead, dbState);
	} finally {
		await client.end();
	}
}

function openDecryptedStreamHandle(params: {
	readonly archivePath: string;
	readonly envelope: ArchiveHeaderMetadata;
	readonly decryptionKey: Buffer;
}) {
	const decipher = crypto.createDecipheriv(
		"aes-256-gcm",
		params.decryptionKey,
		params.envelope.iv,
	);
	decipher.setAAD(params.envelope.headerBuf);
	decipher.setAuthTag(params.envelope.authTagBuf);
	const gunzip = zlib.createGunzip();
	const readStream = fs.createReadStream(params.archivePath, {
		start: params.envelope.headerLen,
		end: params.envelope.fileSize - BACKUP_V2_GCM_TAG_LEN - 1,
		highWaterMark: 64 * 1024,
	});
	const plainOut = new PassThrough({ highWaterMark: 64 * 1024 });
	const decryptPromise = pipeline(readStream, decipher, gunzip, plainOut);
	decryptPromise.catch((err) => {
		logger.debug(
			{ err: safeLogError(err) },
			"Поток восстановления во временную БД завершён с ошибкой",
		);
	});
	return {
		inputStream: plainOut,
		verifyStreamCompleted: () => decryptPromise,
		cleanup: async () => {
			readStream.destroy();
			plainOut.destroy();
			await decryptPromise.catch((cleanupErr) => {
				logger.debug(
					{ err: safeLogError(cleanupErr) },
					"Очистка потока временного восстановления",
				);
			});
		},
	};
}

async function verifyIsolatedTempDbRestore(params: {
	readonly databaseUrl: string;
	readonly archivePath: string;
	readonly envelope: ArchiveHeaderMetadata;
	readonly archiveSummary: VerifiedArchiveStreamSummary;
}): Promise<number> {
	const shortId = crypto.randomBytes(6).toString("hex");
	const drillDbName = `dente_drill_${shortId}`;
	const drillDbUrl = buildDrillDatabaseUrl(params.databaseUrl, drillDbName);

	const adminClient = new pg.Client({ connectionString: params.databaseUrl });
	await adminClient.connect();
	let drillDbCreated = false;
	let drillClient: pg.Client | null = null;

	try {
		await adminClient.query(`CREATE DATABASE ${quotePgIdentifier(drillDbName)}`);
		drillDbCreated = true;

		await runMigrations({
			connectionString: drillDbUrl,
			mode: "baseline-fast",
		});

		drillClient = new pg.Client({ connectionString: drillDbUrl });
		await drillClient.connect();

		const restored = await restoreNdjsonSnapshotStreamToPg({
			openInputStream: () =>
				openDecryptedStreamHandle({
					archivePath: params.archivePath,
					envelope: params.envelope,
					decryptionKey: params.archiveSummary.candidateKey,
				}),
			expectedOrganizationId: params.archiveSummary.organizationId,
			pgClient: drillClient,
		});

		await drillClient.query("BEGIN READ ONLY");
		try {
			await drillClient.query(
				"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
				[params.archiveSummary.organizationId],
			);

			for (const tableName of KEY_VERIFICATION_TABLES) {
				const expected = params.archiveSummary.tableCounts.get(tableName) ?? 0;
				const countRes = await drillClient.query<{ cnt: string }>(
					`SELECT count(*)::text AS cnt FROM "public".${quotePgIdentifier(tableName)} WHERE "organization_id" = $1`,
					[params.archiveSummary.organizationId],
				);
				const actual = Number.parseInt(countRes.rows[0]?.cnt ?? "0", 10);
				if (actual !== expected) {
					throw new Error(
						`После тестового восстановления не совпало число строк в таблице "${tableName}": ожидалось ${expected}, получено ${actual}.`,
					);
				}
			}
			await drillClient.query("COMMIT");
		} catch (verifyErr) {
			await drillClient.query("ROLLBACK").catch((rbErr) => {
				logger.debug(
					{ err: safeLogError(rbErr) },
					"Откат READ ONLY проверки временной БД",
				);
			});
			throw verifyErr;
		}

		return restored.restoredRows;
	} finally {
		if (drillClient) {
			await drillClient.end().catch((closeErr) => {
				logger.warn(
					{ err: safeLogError(closeErr), drillDbName },
					"Не удалось закрыть соединение временной БД проверки",
				);
			});
		}
		if (drillDbCreated) {
			try {
				await adminClient.query(
					`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
					[drillDbName],
				);
				await adminClient.query(
					`DROP DATABASE IF EXISTS ${quotePgIdentifier(drillDbName)}`,
				);
			} catch (dropErr) {
				logger.error(
					{ err: safeLogError(dropErr), drillDbName },
					"Критично: не удалось удалить временную БД проверки восстановления",
				);
			}
		}
		await adminClient.end().catch((adminCloseErr) => {
			logger.debug(
				{ err: safeLogError(adminCloseErr) },
				"Закрытие adminClient после удаления временной БД",
			);
		});
	}
}

function selectRandomSample<T>(items: readonly T[], sampleSize: number): T[] {
	const copy = [...items];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = crypto.randomInt(0, i + 1);
		const tmp = copy[i];
		const swap = copy[j];
		if (tmp !== undefined && swap !== undefined) {
			copy[i] = swap;
			copy[j] = tmp;
		}
	}
	return copy.slice(0, sampleSize);
}

async function verifyMediaVaultSample(params: {
	readonly archivePath: string;
	readonly organizationId: string;
	readonly encryptionKey32Bytes: Buffer;
	readonly candidateKeys?: readonly Buffer[] | undefined;
}): Promise<{ readonly sampledCount: number; readonly verifiedCount: number }> {
	const manifestPath = getMediaManifestPathForArchive(params.archivePath);
	try {
		await fsp.access(manifestPath);
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err), manifestPath, organizationId: params.organizationId },
			"Media vault manifest absent during restore drill; skipping media sampling",
		);
		return { sampledCount: 0, verifiedCount: 0 };
	}

	const rawText = await fsp.readFile(manifestPath, "utf8");
	const manifest = parseMediaVaultManifest(JSON.parse(rawText));
	if (manifest.organizationId !== params.organizationId) {
		throw new Error(
			`Несоответствие организации в манифесте медиахранилища: ${manifest.organizationId}`,
		);
	}
	if (manifest.entries.length === 0) {
		return { sampledCount: 0, verifiedCount: 0 };
	}

	const sampleCount = Math.min(
		25,
		Math.max(1, Math.ceil(manifest.entries.length * 0.05)),
	);
	const sampleEntries = selectRandomSample(manifest.entries, sampleCount);
	const vaultDir = getMediaVaultDirForBackup(
		params.archivePath,
		params.organizationId,
	);

	let verifiedCount = 0;
	for (const entry of sampleEntries) {
		const { resolvedPath: blobPath } = resolveSafeVaultTarget(
			vaultDir,
			entry.blobFilename,
		);
		const check = await verifyMediaVaultBlobSha256Streaming({
			blobPath,
			organizationId: params.organizationId,
			entry,
			encryptionKey32Bytes: params.encryptionKey32Bytes,
			candidateKeys: params.candidateKeys,
		});
		if (!check.verified) {
			throw new Error(
				`Контрольная сумма медиафайла "${entry.relativePath}" не совпала при проверке.`,
			);
		}
		verifiedCount += 1;
	}

	return {
		sampledCount: sampleEntries.length,
		verifiedCount,
	};
}

async function persistRestoreDrillRunAndAlert(params: {
	readonly organizationId: string;
	readonly backupFileName: string;
	readonly backupMigrationHead: string;
	readonly authTagVerified: boolean;
	readonly schemaParityVerified: boolean;
	readonly fkDagRestoreVerified: boolean;
	readonly mediaVaultSampledCount: number;
	readonly mediaVaultVerifiedCount: number;
	readonly restoredRowsTotal: number;
	readonly durationMs: number;
	readonly status: "passed" | "failed";
	readonly failureSummary: string | null;
	readonly onCriticalFailureAlert?:
		| RunRestoreDrillOptions["onCriticalFailureAlert"]
		| undefined;
}): Promise<DrRestoreDrillRunDto> {
	const savedRow = await withTenantWriteCtx(params.organizationId, async (tx) => {
		const [inserted] = await tx
			.insert(drRestoreDrillRuns)
			.values({
				organizationId: params.organizationId,
				backupFileName: params.backupFileName,
				backupMigrationHead: params.backupMigrationHead,
				authTagVerified: params.authTagVerified,
				schemaParityVerified: params.schemaParityVerified,
				fkDagRestoreVerified: params.fkDagRestoreVerified,
				mediaVaultSampledCount: params.mediaVaultSampledCount,
				mediaVaultVerifiedCount: params.mediaVaultVerifiedCount,
				restoredRowsTotal: BigInt(params.restoredRowsTotal),
				durationMs: params.durationMs,
				status: params.status,
				failureSummary: params.failureSummary,
				executedAt: new Date(),
			})
			.returning();

		if (!inserted) {
			throw new Error("Не удалось сохранить результат проверки резервной копии.");
		}

		await tx
			.update(fleetNodes)
			.set({
				lastRestoreDrillOk: params.status === "passed",
			})
			.where(eq(fleetNodes.organizationId, params.organizationId));

		if (params.status === "failed") {
			const now = new Date();
			const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60_000);
			const alertTitle = "Проверка резервной копии не пройдена";
			const alertMessage =
				params.failureSummary ??
				"Не удалось подтвердить целостность резервной копии. Откройте раздел «Настройки → Данные и бэкапы» и создайте новую копию.";

			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId: params.organizationId,
					alertDomain: "backup_restore_drill",
					dedupeKey: `restore_drill:${params.organizationId}:${params.backupFileName}`,
					severity: "critical",
					title: alertTitle,
					message: alertMessage.slice(0, 4000),
					payloadJson: {
						runId: inserted.id,
						backupFileName: params.backupFileName,
						status: "failed",
					},
					status: "active",
					expiresAt,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: [
						proactiveClinicalAlerts.organizationId,
						proactiveClinicalAlerts.alertDomain,
						proactiveClinicalAlerts.dedupeKey,
					],
					set: {
						severity: "critical",
						title: alertTitle,
						message: alertMessage.slice(0, 4000),
						payloadJson: {
							runId: inserted.id,
							backupFileName: params.backupFileName,
							status: "failed",
						},
						status: "active",
						expiresAt,
						updatedAt: now,
					},
				});
		}

		return inserted;
	});

	if (params.status === "failed") {
		logger.error(
			{
				organizationId: params.organizationId,
				backupFileName: params.backupFileName,
				failureSummary: params.failureSummary,
			},
			"Nightly Restore Drill failed — critical backup alert raised",
		);
		if (params.onCriticalFailureAlert) {
			try {
				await params.onCriticalFailureAlert({
					organizationId: params.organizationId,
					backupFileName: params.backupFileName,
					failureSummary:
						params.failureSummary ?? "Ошибка проверки резервной копии.",
				});
			} catch (alertErr) {
				logger.warn(
					{ err: safeLogError(alertErr), organizationId: params.organizationId },
					"Не удалось доставить внешнее оповещение о сбое проверки копии",
				);
			}
		}
	}

	return toDto(savedRow);
}

/**
 * Запускает 6-шаговую верификацию резервной копии `DENTETB2` и выборки Media Vault
 * строго при свободном пуле БД (`pool.waitingCount === 0`) и без `readFileSync`/`Buffer.concat`.
 */
export async function runRestoreDrillForOrganization(
	options: RunRestoreDrillOptions,
): Promise<RunRestoreDrillOutcome> {
	if ((options.enforceIdlePool ?? true) && pool.waitingCount > 0) {
		return {
			deferred: true,
			deferReason: "Очередь подключений к базе данных занята, проверка отложена.",
			run: null,
		};
	}

	return withRestoreDrillSemaphore(async () => {
		const startedAtMs = Date.now();
		const backupDir = options.backupDir ?? backupsDirectory();
		const databaseUrl = options.databaseUrl ?? requireDatabaseUrl();
		const verifyTempDb = options.verifyTempDbRestore !== false;
		const verifyMedia = options.verifyMediaVaultSample !== false;

		let backupFileName = options.archiveFileName ?? "unknown";
		let backupMigrationHead = "unknown";
		let authTagVerified = false;
		let schemaParityVerified = false;
		let fkDagRestoreVerified = false;
		let mediaVaultSampledCount = 0;
		let mediaVaultVerifiedCount = 0;
		let restoredRowsTotal = 0;

		try {
			const primaryKey = options.encryptionKey32Bytes
				? options.encryptionKey32Bytes
				: (() => {
						const resolved = resolveEncryptionKeyWithKid();
						if ("error" in resolved) {
							throw new Error(resolved.error);
						}
						return resolved.key;
					})();

			const archivePath = await resolveTargetBackupPath(
				options.organizationId,
				backupDir,
				options.archiveFileName,
			);
			backupFileName = path.basename(archivePath);

			const envelope = await readDenteTb2ArchiveEnvelope(archivePath);
			const candidateKeys = buildArchiveCandidateKeys(
				primaryKey,
				options.candidateKeys,
				envelope.headerKid,
			);

			const archiveSummary = await verifyArchiveAeadAndFramesStreaming({
				archivePath,
				expectedOrganizationId: options.organizationId,
				envelope,
				candidateKeys,
			});
			authTagVerified = true;
			backupMigrationHead = archiveSummary.migrationHead;
			restoredRowsTotal = archiveSummary.totalRows;

			await verifySchemaParityAndMigrationHead({
				databaseUrl,
				archiveSummary,
			});
			schemaParityVerified = true;

			if (verifyTempDb) {
				restoredRowsTotal = await verifyIsolatedTempDbRestore({
					databaseUrl,
					archivePath,
					envelope,
					archiveSummary,
				});
				fkDagRestoreVerified = true;
			}

			if (verifyMedia) {
				const mediaStats = await verifyMediaVaultSample({
					archivePath,
					organizationId: options.organizationId,
					encryptionKey32Bytes: archiveSummary.candidateKey,
					candidateKeys: options.candidateKeys,
				});
				mediaVaultSampledCount = mediaStats.sampledCount;
				mediaVaultVerifiedCount = mediaStats.verifiedCount;
			}

			const run = await persistRestoreDrillRunAndAlert({
				organizationId: options.organizationId,
				backupFileName,
				backupMigrationHead,
				authTagVerified,
				schemaParityVerified,
				fkDagRestoreVerified,
				mediaVaultSampledCount,
				mediaVaultVerifiedCount,
				restoredRowsTotal,
				durationMs: Math.max(0, Date.now() - startedAtMs),
				status: "passed",
				failureSummary: null,
			});

			return { deferred: false, run };
		} catch (err) {
			const failureSummary =
				err instanceof Error ? err.message : String(err);
			const run = await persistRestoreDrillRunAndAlert({
				organizationId: options.organizationId,
				backupFileName,
				backupMigrationHead,
				authTagVerified,
				schemaParityVerified,
				fkDagRestoreVerified,
				mediaVaultSampledCount,
				mediaVaultVerifiedCount,
				restoredRowsTotal,
				durationMs: Math.max(0, Date.now() - startedAtMs),
				status: "failed",
				failureSummary,
				onCriticalFailureAlert: options.onCriticalFailureAlert,
			});

			return { deferred: false, run };
		}
	});
}

export async function listRestoreDrillRunsInTx(
	tx: TenantDb,
	organizationId: string,
	limit = 20,
): Promise<DrRestoreDrillRunDto[]> {
	const safeLimit = Math.max(1, Math.min(100, limit));
	const rows = await tx
		.select()
		.from(drRestoreDrillRuns)
		.where(eq(drRestoreDrillRuns.organizationId, organizationId))
		.orderBy(desc(drRestoreDrillRuns.executedAt))
		.limit(safeLimit);

	return rows.map(toDto);
}
