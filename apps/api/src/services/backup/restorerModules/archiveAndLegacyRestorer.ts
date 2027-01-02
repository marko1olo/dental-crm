import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import type pg from "pg";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { safeLogError } from "../../../observability/index.js";
import {
	TENANT_BACKUP_FORMAT,
	isEncryptionKidRevoked,
	resolveBackupCandidateKeys,
} from "../backupCryptoUtils.js";
import {
	type DeferredLinkRecord,
	buildSchemaBackupDag,
} from "../schemaBackupRegistry.js";
import {
	BACKUP_FORMAT_V2,
	BACKUP_V2_GCM_TAG_LEN,
	BACKUP_V2_HEADER_LEN,
} from "../tenantSnapshotSerializer.js";
import {
	RESTORE_BATCH_ROWS,
	type RestoreSnapshotResult,
	restoreNdjsonSnapshotStreamToPg,
} from "./ndjsonStreamRestorer.js";
import {
	applyDeferredForeignKeysStreaming,
	clearExistingTenantDataReverseOrder,
	queryLivePgForeignKeys,
	queryNonDeletableTables,
	restorerLogger,
	syncRestoredSequencesInTx,
	writeDeferredLinkLine,
} from "./pgRestorerSchemaAndDag.js";

const LEGACY_V1_HEADER_LEN = 36; // 8B "DENTETB1" + 12B IV + 16B AuthTag
const BACKUP_V2_FLAG_HAS_KID = 0x02;
const BACKUP_V2_MAX_KID_LEN = 128;
export const LEGACY_V1_MAX_JSON_BYTES_NORMAL = 32 * 1024 * 1024;
export const LEGACY_V1_MAX_JSON_BYTES_LOW_SPEC = 16 * 1024 * 1024;
const ARCHIVE_READ_FLAGS =
	fs.constants.O_RDONLY | (typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0);

export function resolveLegacyV1MaxJsonBytes(
	env: NodeJS.ProcessEnv = process.env,
	overrideBytes?: number | undefined,
): number {
	const ceiling =
		env.DENTE_LOW_SPEC === "1"
			? LEGACY_V1_MAX_JSON_BYTES_LOW_SPEC
			: LEGACY_V1_MAX_JSON_BYTES_NORMAL;
	if (overrideBytes === undefined) return ceiling;
	if (!Number.isInteger(overrideBytes) || overrideBytes <= 0) {
		throw new RangeError("maxLegacyJsonBytes must be a positive integer");
	}
	return Math.min(overrideBytes, ceiling);
}

async function assertRegularArchiveFile(archivePath: string): Promise<fs.Stats> {
	const stat = await fsp.lstat(archivePath);
	if (stat.isSymbolicLink() || !stat.isFile()) {
		throw new DenteBackupIntegrityError(
			"ERR_BACKUP_INTEGRITY_FAILED: backup archive path must be a regular file (symlinks and special files are rejected)",
		);
	}
	return stat;
}

async function openArchiveReadOnlyNoFollow(archivePath: string): Promise<fsp.FileHandle> {
	return fsp.open(archivePath, ARCHIVE_READ_FLAGS);
}

export class DenteBackupIntegrityError extends Error {
	readonly code = "ERR_BACKUP_INTEGRITY_FAILED";

	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "DenteBackupIntegrityError";
	}
}

/**
 * Этап 0 (Zero-OOM Pre-TX Integrity Verification):
 * Потоково проверяет AES-256-GCM AuthTag и AAD заголовка архива DENTETB2
 * строго ДО открытия BEGIN и ДО любых DELETE/INSERT в PostgreSQL 18.
 * Не использует fs.readFileSync и не буферизует архив в памяти.
 */
export async function verifyDenteTb2ArchiveIntegrityStreaming(params: {
	readonly archivePath: string;
	readonly archiveSize: number;
	readonly headerLen: number;
	readonly headerBuf: Buffer;
	readonly iv: Buffer;
	readonly authTagBuf: Buffer;
	readonly candidateKey: Buffer;
}): Promise<void> {
	const {
		archivePath,
		archiveSize,
		headerLen,
		headerBuf,
		iv,
		authTagBuf,
		candidateKey,
	} = params;
	const decipher = crypto.createDecipheriv("aes-256-gcm", candidateKey, iv);
	decipher.setAAD(headerBuf);
	decipher.setAuthTag(authTagBuf);

	const cipherEnd = archiveSize - BACKUP_V2_GCM_TAG_LEN - 1;
	let readStream: fs.ReadStream | PassThrough;
	if (cipherEnd >= headerLen) {
		readStream = fs.createReadStream(archivePath, {
			start: headerLen,
			end: cipherEnd,
			highWaterMark: 64 * 1024,
		});
	} else {
		const emptyStream = new PassThrough();
		emptyStream.end();
		readStream = emptyStream;
	}

	const discardSink = new Writable({
		write(_chunk, _encoding, callback) {
			callback();
		},
	});

	await pipeline(readStream, decipher, discardSink);
}

function isDecryptOrGunzipCandidateMismatch(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	const code =
		"code" in err && typeof err.code === "string" ? err.code : "";
	if (code.startsWith("ERR_OSSL_") || code.startsWith("Z_")) {
		return true;
	}
	const message = err instanceof Error ? err.message : String(err);
	return /unable to authenticate|unsupported state|incorrect header|invalid distance|invalid block|unknown compression|too many length|unexpected end of file|bad decrypt/i.test(
		message,
	);
}

function buildDeduplicatedRestoreKeys(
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

/**
 * Восстанавливает зашифрованный архив клиники (`DENTETB2` потоково с проверкой
 * GCM AuthTag ДО `COMMIT`, либо legacy `DENTETB1` для обратной совместимости).
 * Поддерживает `kid` в расширенном заголовке `DENTETB2` и ротацию ключей через KeyRing.
 */
export async function restoreTenantSnapshotStreaming(params: {
	readonly archivePath: string;
	readonly encryptionKey32Bytes: Buffer;
	readonly candidateKeys?: readonly Buffer[] | undefined;
	readonly expectedOrganizationId: string;
	readonly pgClient: pg.Client;
	readonly tempDir?: string | undefined;
	readonly maxLegacyJsonBytes?: number | undefined;
}): Promise<RestoreSnapshotResult> {
	const {
		archivePath,
		encryptionKey32Bytes,
		candidateKeys,
		expectedOrganizationId,
		pgClient,
		tempDir,
		maxLegacyJsonBytes,
	} = params;

	const stat = await assertRegularArchiveFile(archivePath);
	if (stat.size < LEGACY_V1_HEADER_LEN) {
		throw new Error(
			"Corrupted backup archive: file smaller than minimum header length",
		);
	}

	const probeBuf = Buffer.alloc(Math.min(BACKUP_V2_HEADER_LEN, stat.size));
	const fh = await openArchiveReadOnlyNoFollow(archivePath);
	try {
		await fh.read(probeBuf, 0, probeBuf.length, 0);
	} finally {
		await fh.close();
	}

	const magic = probeBuf.subarray(0, 8).toString("ascii");
	if (magic === "DENTETB1") {
		const keysToTry = buildDeduplicatedRestoreKeys(
			encryptionKey32Bytes,
			candidateKeys,
			null,
		);
		let lastErr: unknown;
		for (let idx = 0; idx < keysToTry.length; idx++) {
			const key = keysToTry[idx];
			if (!key) continue;
			try {
				return await restoreLegacyDenteTb1Archive({
					archivePath,
					encryptionKey32Bytes: key,
					expectedOrganizationId,
					pgClient,
					tempDir,
					maxLegacyJsonBytes,
				});
			} catch (err) {
				lastErr = err;
				if (
					idx === keysToTry.length - 1 ||
					!isDecryptOrGunzipCandidateMismatch(err)
				) {
					throw err;
				}
			}
		}
		throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
	}

	if (magic !== BACKUP_FORMAT_V2) {
		throw new Error(
			`Unsupported archive magic "${magic}" (expected DENTETB2 or DENTETB1)`,
		);
	}

	if (stat.size < BACKUP_V2_HEADER_LEN + BACKUP_V2_GCM_TAG_LEN) {
		throw new Error(
			"Corrupted backup archive: file smaller than DENTETB2 envelope",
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
			throw new Error("Corrupted DENTETB2 header: invalid kid length");
		}
		headerLen = BACKUP_V2_HEADER_LEN + kidLen;
		if (stat.size < headerLen + BACKUP_V2_GCM_TAG_LEN) {
			throw new Error(
				"Corrupted backup archive: file smaller than extended DENTETB2 header",
			);
		}
		headerBuf = Buffer.alloc(headerLen);
		const extFh = await openArchiveReadOnlyNoFollow(archivePath);
		try {
			await extFh.read(headerBuf, 0, headerLen, 0);
		} finally {
			await extFh.close();
		}
		headerKid = headerBuf.subarray(BACKUP_V2_HEADER_LEN).toString("utf8");
	}

	if (headerKid && isEncryptionKidRevoked(headerKid)) {
		throw new Error(
			`Backup encryption key "${headerKid}" is revoked and cannot restore archives`,
		);
	}

	const authTagBuf = Buffer.alloc(BACKUP_V2_GCM_TAG_LEN);
	const tagFh = await openArchiveReadOnlyNoFollow(archivePath);
	try {
		await tagFh.read(
			authTagBuf,
			0,
			BACKUP_V2_GCM_TAG_LEN,
			stat.size - BACKUP_V2_GCM_TAG_LEN,
		);
	} finally {
		await tagFh.close();
	}

	const iv = headerBuf.subarray(24, 36);
	const keysToTry = buildDeduplicatedRestoreKeys(
		encryptionKey32Bytes,
		candidateKeys,
		headerKid,
	);

	// Этап 0 (08F / Anti-Cryptographic-Doom): сначала потоково верифицируем AES-256-GCM
	// AuthTag и подбираем валидный ключ KeyRing БЕЗ единого касания PostgreSQL (до BEGIN/DELETE).
	let verifiedKey: Buffer | null = null;
	let lastVerifyErr: unknown;
	for (let idx = 0; idx < keysToTry.length; idx++) {
		const candidateKey = keysToTry[idx];
		if (!candidateKey) continue;
		try {
			await verifyDenteTb2ArchiveIntegrityStreaming({
				archivePath,
				archiveSize: stat.size,
				headerLen,
				headerBuf,
				iv,
				authTagBuf,
				candidateKey,
			});
			verifiedKey = candidateKey;
			break;
		} catch (err) {
			lastVerifyErr = err;
			if (!isDecryptOrGunzipCandidateMismatch(err)) {
				throw err;
			}
			restorerLogger.debug(
				{
					err: safeLogError(err),
					attemptIndex: idx,
					headerKid,
					expectedOrganizationId,
				},
				"Ключ-кандидат не прошёл pre-TX проверку AES-256-GCM AuthTag для DENTETB2",
			);
		}
	}

	if (!verifiedKey) {
		const detail =
			lastVerifyErr instanceof Error
				? lastVerifyErr.message
				: "Unsupported state or unable to authenticate data";
		throw new DenteBackupIntegrityError(
			`ERR_BACKUP_INTEGRITY_FAILED: unable to authenticate DENTETB2 archive (${detail})`,
			{ cause: lastVerifyErr },
		);
	}

	// Второй рубеж защиты: в Pass 1 decipher повторно проверяет AuthTag строго ДО COMMIT (защита от TOCTOU).
	const activeKey = verifiedKey;
	const res = await restoreNdjsonSnapshotStreamToPg({
		openInputStream: () => {
			const decipher = crypto.createDecipheriv("aes-256-gcm", activeKey, iv);
			decipher.setAAD(headerBuf);
			decipher.setAuthTag(authTagBuf);
			const gunzip = zlib.createGunzip();

			const cipherReadStream = fs.createReadStream(archivePath, {
				start: headerLen,
				end: stat.size - BACKUP_V2_GCM_TAG_LEN - 1,
				highWaterMark: 64 * 1024,
			});
			const plainOut = new PassThrough({ highWaterMark: 64 * 1024 });
			const decryptPipelinePromise = pipeline(
				cipherReadStream,
				decipher,
				gunzip,
				plainOut,
			);
			decryptPipelinePromise.catch((pipeErr) => {
				restorerLogger.debug(
					{
						err: safeLogError(pipeErr),
						expectedOrganizationId,
						headerKid,
					},
					"Поток расшифровки DENTETB2 завершён с ошибкой",
				);
			});

			return {
				inputStream: plainOut,
				verifyStreamCompleted: () => decryptPipelinePromise,
				cleanup: async () => {
					cipherReadStream.destroy();
					plainOut.destroy();
					await decryptPipelinePromise.catch((cleanupPipeErr) => {
						restorerLogger.debug(
							{
								err: safeLogError(cleanupPipeErr),
								expectedOrganizationId,
							},
							"Очистка потока расшифровки DENTETB2",
						);
					});
				},
			};
		},
		expectedOrganizationId,
		pgClient,
		tempDir,
	});
	return { ...res, format: "DENTETB2" };
}

async function restoreLegacyDenteTb1Archive(params: {
	readonly archivePath: string;
	readonly encryptionKey32Bytes: Buffer;
	readonly expectedOrganizationId: string;
	readonly pgClient: pg.Client;
	readonly tempDir?: string | undefined;
	readonly maxLegacyJsonBytes?: number | undefined;
}): Promise<RestoreSnapshotResult> {
	const { archivePath, encryptionKey32Bytes, expectedOrganizationId, pgClient } =
		params;

	const stat = await assertRegularArchiveFile(archivePath);
	const headerBuf = Buffer.alloc(LEGACY_V1_HEADER_LEN);
	const fh = await openArchiveReadOnlyNoFollow(archivePath);
	try {
		await fh.read(headerBuf, 0, LEGACY_V1_HEADER_LEN, 0);
	} finally {
		await fh.close();
	}

	const iv = headerBuf.subarray(8, 20);
	const authTag = headerBuf.subarray(20, 36);

	const decipher = crypto.createDecipheriv(
		"aes-256-gcm",
		encryptionKey32Bytes,
		iv,
	);
	decipher.setAAD(
		Buffer.from(`${TENANT_BACKUP_FORMAT}:${expectedOrganizationId}`, "utf8"),
	);
	decipher.setAuthTag(authTag);

	const gunzip = zlib.createGunzip();
	const readStream = fs.createReadStream(archivePath, {
		start: LEGACY_V1_HEADER_LEN,
		end: stat.size - 1,
		highWaterMark: 64 * 1024,
	});
	const plainOut = new PassThrough({ highWaterMark: 64 * 1024 });
	const decryptPipelinePromise = pipeline(readStream, decipher, gunzip, plainOut);
	decryptPipelinePromise.catch((pipeErr) => {
		restorerLogger.debug(
			{ err: safeLogError(pipeErr), expectedOrganizationId },
			"Поток расшифровки legacy DENTETB1 завершён с ошибкой",
		);
	});

	const chunks: Buffer[] = [];
	const maxLegacyJsonBytes = resolveLegacyV1MaxJsonBytes(
		process.env,
		params.maxLegacyJsonBytes,
	);
	let totalBytes = 0;

	try {
		for await (const chunk of plainOut) {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			totalBytes += buf.length;
			if (totalBytes > maxLegacyJsonBytes) {
				const maxMib = Math.max(1, Math.round((maxLegacyJsonBytes / (1024 * 1024)) * 10) / 10);
				throw new DenteBackupIntegrityError(
					`ERR_BACKUP_INTEGRITY_FAILED: legacy DENTETB1 snapshot exceeds ${maxMib} MiB memory safety ceiling (use streaming DENTETB2 format for large backups)`,
				);
			}
			chunks.push(buf);
		}
		await decryptPipelinePromise;
	} finally {
		readStream.destroy();
		plainOut.destroy();
		await decryptPipelinePromise.catch((cleanupPipeErr) => {
			restorerLogger.debug(
				{ err: safeLogError(cleanupPipeErr), expectedOrganizationId },
				"Очистка потока расшифровки legacy DENTETB1",
			);
		});
	}

	const combined = Buffer.concat(chunks, totalBytes);
	chunks.length = 0;
	const jsonText = combined.toString("utf8");
	const parsed: unknown = JSON.parse(jsonText);
	if (!isPlainRecord(parsed)) {
		throw new Error("Legacy snapshot root payload must be a JSON object");
	}
	const res = await restoreLegacySnapshotObjectToPg({
		snapshot: parsed,
		expectedOrganizationId,
		pgClient,
		tempDir: params.tempDir,
	});
	return { ...res, format: "DENTETB1" };
}

/**
 * Восстанавливает legacy-объект формата `DENTE_TENANT_BACKUP_V1` (`tables: { organization, ... }`)
 * с батчевой вставкой 200 строк, DAG-порядком и 2-фазными отложенными ссылками.
 */
export async function restoreLegacySnapshotObjectToPg(params: {
	readonly snapshot: Record<string, unknown>;
	readonly expectedOrganizationId?: string | undefined;
	readonly pgClient: pg.Client;
	readonly tempDir?: string | undefined;
}): Promise<{ restoredTables: number; restoredRows: number }> {
	const { snapshot, pgClient } = params;
	const tablesMap: Record<string, unknown> = isPlainRecord(snapshot.tables)
		? snapshot.tables
		: snapshot;

	const snapshotOrgId =
		typeof snapshot.organizationId === "string"
			? snapshot.organizationId
			: params.expectedOrganizationId;

	if (!snapshotOrgId) {
		throw new Error("Legacy snapshot does not contain organizationId");
	}
	if (
		params.expectedOrganizationId &&
		snapshotOrgId !== params.expectedOrganizationId
	) {
		throw new Error(
			`Tenant mismatch in legacy snapshot: got ${snapshotOrgId}, expected ${params.expectedOrganizationId}`,
		);
	}

	const [liveFks, nonDeletableTables] = await Promise.all([
		queryLivePgForeignKeys(pgClient),
		queryNonDeletableTables(pgClient),
	]);
	const dag = buildSchemaBackupDag(liveFks);

	const rowsBySqlTable = new Map<string, Array<Record<string, unknown>>>();
	for (const [key, rawEntry] of Object.entries(tablesMap)) {
		if (!rawEntry) continue;
		const mappedMeta =
			key === "organization"
				? dag.bySqlName.get("organizations")
				: key === "invoices"
					? dag.bySqlName.get("patient_invoices")
					: (dag.byExportName.get(key) ?? dag.bySqlName.get(key));
		if (!mappedMeta) continue;
		if (rowsBySqlTable.has(mappedMeta.sqlName)) continue;

		const rawList = Array.isArray(rawEntry) ? rawEntry : [rawEntry];
		const normalizedList: Array<Record<string, unknown>> = [];
		for (const item of rawList) {
			if (isPlainRecord(item)) {
				normalizedList.push(mappedMeta.normalizeLegacyRowKeys(item));
			}
		}
		if (normalizedList.length > 0) {
			rowsBySqlTable.set(mappedMeta.sqlName, normalizedList);
		}
	}

	const tempDir = params.tempDir ?? os.tmpdir();
	await fsp.mkdir(tempDir, { recursive: true });
	const deferredLinksPath = path.join(
		tempDir,
		`dente_legacy_deferred_${Date.now()}_${crypto.randomBytes(4).toString("hex")}.ndjson`,
	);
	const deferredOut = fs.createWriteStream(deferredLinksPath, {
		encoding: "utf8",
		flags: "wx",
		mode: 0o600,
	});

	let restoredTables = 0;
	let restoredRows = 0;

	await pgClient.query("BEGIN");
	try {
		await pgClient.query(
			"SELECT set_config('statement_timeout', '0', true), set_config('lock_timeout', '30000', true), set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true), set_config('app.dente_dr_restore', 'on', true)",
			[snapshotOrgId],
		);

		await clearExistingTenantDataReverseOrder(
			pgClient,
			dag,
			snapshotOrgId,
			nonDeletableTables,
			{ preserveDrRestoreFlag: true },
		);

		for (const tableMeta of dag.orderedTables) {
			const tableRows = rowsBySqlTable.get(tableMeta.sqlName);
			if (!tableRows || tableRows.length === 0) continue;

			const pendingDeferred: DeferredLinkRecord[] = [];
			let tableInserted = 0;
			for (let i = 0; i < tableRows.length; i += RESTORE_BATCH_ROWS) {
				const slice = tableRows.slice(i, i + RESTORE_BATCH_ROWS);
				const sanitized = tableMeta.extractDeferredLinks(slice, (linkRecord) => {
					pendingDeferred.push(linkRecord);
				});
				tableInserted += await tableMeta.insertBatchMultiRow(
					pgClient,
					sanitized,
					snapshotOrgId,
				);
			}
			for (const link of pendingDeferred) {
				await writeDeferredLinkLine(deferredOut, link);
			}
			if (tableInserted > 0) {
				restoredTables += 1;
				restoredRows += tableInserted;
			}
		}

		await new Promise<void>((resolve, reject) => {
			deferredOut.end((err?: Error | null) => (err ? reject(err) : resolve()));
		});

		await applyDeferredForeignKeysStreaming(
			pgClient,
			deferredLinksPath,
			dag,
			snapshotOrgId,
		);

		await syncRestoredSequencesInTx(pgClient, dag);

		await pgClient.query("SELECT set_config('app.dente_dr_restore', 'off', true)");
		await pgClient.query("COMMIT");
		return { restoredTables, restoredRows };
	} catch (err) {
		try {
			await pgClient.query("ROLLBACK");
		} catch (rbErr) {
			restorerLogger.warn(
				{ err: safeLogError(rbErr), snapshotOrgId },
				"Ошибка отката транзакции восстановления legacy-снимка",
			);
		}
		throw err;
	} finally {
		deferredOut.destroy();
		try {
			await fsp.unlink(deferredLinksPath);
		} catch (unlinkErr) {
			restorerLogger.debug(
				{ err: safeLogError(unlinkErr), deferredLinksPath },
				"Временный файл legacy deferred_links уже удалён",
			);
		}
	}
}
