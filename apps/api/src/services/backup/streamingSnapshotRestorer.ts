import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { PassThrough, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import type pg from "pg";
import {
	CANONICAL_BASELINE_FILE,
	SQUASHED_THRESHOLD,
} from "../../db/migrate.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import {
	TENANT_BACKUP_FORMAT,
	isEncryptionKidRevoked,
	resolveBackupCandidateKeys,
} from "./backupCryptoUtils.js";
import {
	APPEND_ONLY_AUDIT_TABLES,
	type BackupTableMeta,
	type DeferredLinkRecord,
	type ForeignKeyEdgeInput,
	type SchemaBackupDag,
	buildSchemaBackupDag,
} from "./schemaBackupRegistry.js";
import {
	BACKUP_FORMAT_V2,
	BACKUP_V2_GCM_TAG_LEN,
	BACKUP_V2_HEADER_LEN,
} from "./tenantSnapshotSerializer.js";

const logger = createApiLogger("streamingSnapshotRestorer");

const LEGACY_V1_HEADER_LEN = 36; // 8B "DENTETB1" + 12B IV + 16B AuthTag
const RESTORE_BATCH_ROWS = 200;
const DEFERRED_UPDATE_BATCH_SIZE = 250;

export interface RestoreSnapshotResult {
	readonly restoredTables: number;
	readonly restoredRows: number;
	readonly format: "DENTETB2" | "DENTETB1";
}

type NdjsonSnapshotFrame =
	| {
			kind: "header";
			format: string;
			organizationId: string;
			createdAt?: string;
			migrationHead?: string;
			tableOrder?: string[];
	  }
	| { kind: "table_begin"; table: string; deferredCols?: string[] }
	| { kind: "rows"; table: string; rows: Array<Record<string, unknown>> }
	| { kind: "table_end"; table: string; rowCount: number; sha256?: string }
	| { kind: "footer"; totalTables: number; totalRows: number };

function quoteIdent(ident: string): string {
	return `"${ident.replace(/"/g, '""')}"`;
}

function hasErrnoCode(err: unknown, code: string): boolean {
	return isPlainRecord(err) && err.code === code;
}

function parseDeferredLinkRecord(line: string): DeferredLinkRecord {
	const parsed: unknown = JSON.parse(line);
	if (
		!isPlainRecord(parsed) ||
		typeof parsed.table !== "string" ||
		typeof parsed.col !== "string" ||
		!isPlainRecord(parsed.pk) ||
		!("val" in parsed)
	) {
		throw new Error("Corrupted deferred link NDJSON record");
	}
	return {
		table: parsed.table,
		pk: parsed.pk,
		col: parsed.col,
		val: parsed.val,
	};
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseNdjsonSnapshotFrame(line: string): NdjsonSnapshotFrame {
	const parsed: unknown = JSON.parse(line);
	if (!isPlainRecord(parsed) || typeof parsed.kind !== "string") {
		throw new Error("Corrupted snapshot: frame is not a valid JSON object");
	}

	switch (parsed.kind) {
		case "header": {
			if (
				typeof parsed.format !== "string" ||
				typeof parsed.organizationId !== "string"
			) {
				throw new Error("Corrupted snapshot: invalid header frame");
			}
			return {
				kind: "header",
				format: parsed.format,
				organizationId: parsed.organizationId,
				...(typeof parsed.createdAt === "string"
					? { createdAt: parsed.createdAt }
					: {}),
				...(typeof parsed.migrationHead === "string"
					? { migrationHead: parsed.migrationHead }
					: {}),
				...(isStringArray(parsed.tableOrder)
					? { tableOrder: parsed.tableOrder }
					: {}),
			};
		}
		case "table_begin": {
			if (typeof parsed.table !== "string") {
				throw new Error("Corrupted snapshot: invalid table_begin frame");
			}
			return {
				kind: "table_begin",
				table: parsed.table,
				...(isStringArray(parsed.deferredCols)
					? { deferredCols: parsed.deferredCols }
					: {}),
			};
		}
		case "rows": {
			if (typeof parsed.table !== "string" || !Array.isArray(parsed.rows)) {
				throw new Error("Corrupted snapshot: invalid rows frame");
			}
			const rows: Array<Record<string, unknown>> = [];
			for (const row of parsed.rows) {
				if (!isPlainRecord(row)) {
					throw new Error("Corrupted snapshot: invalid row entry in rows frame");
				}
				rows.push(row);
			}
			return {
				kind: "rows",
				table: parsed.table,
				rows,
			};
		}
		case "table_end": {
			if (
				typeof parsed.table !== "string" ||
				typeof parsed.rowCount !== "number"
			) {
				throw new Error("Corrupted snapshot: invalid table_end frame");
			}
			return {
				kind: "table_end",
				table: parsed.table,
				rowCount: parsed.rowCount,
				...(typeof parsed.sha256 === "string" ? { sha256: parsed.sha256 } : {}),
			};
		}
		case "footer": {
			if (
				typeof parsed.totalTables !== "number" ||
				typeof parsed.totalRows !== "number"
			) {
				throw new Error("Corrupted snapshot: invalid footer frame");
			}
			return {
				kind: "footer",
				totalTables: parsed.totalTables,
				totalRows: parsed.totalRows,
			};
		}
		default:
			throw new Error(`Corrupted snapshot: unknown frame kind "${parsed.kind}"`);
	}
}

async function queryLivePgForeignKeys(
	pgClient: pg.Client,
): Promise<ForeignKeyEdgeInput[]> {
	try {
		const res = await pgClient.query<{
			src_table: string;
			dst_table: string;
			src_cols: string[];
			dst_cols: string[];
			is_nullable: boolean;
		}>(`
			SELECT
				src_cls.relname::text AS src_table,
				dst_cls.relname::text AS dst_table,
				array_agg(src_att.attname::text ORDER BY ord.pos) AS src_cols,
				array_agg(dst_att.attname::text ORDER BY ord.pos) AS dst_cols,
				bool_or(NOT src_att.attnotnull) AS is_nullable
			FROM pg_constraint c
			JOIN pg_class src_cls ON src_cls.oid = c.conrelid
			JOIN pg_class dst_cls ON dst_cls.oid = c.confrelid
			CROSS JOIN LATERAL unnest(c.conkey, c.confkey) WITH ORDINALITY AS ord(src_attnum, dst_attnum, pos)
			JOIN pg_attribute src_att ON src_att.attrelid = c.conrelid AND src_att.attnum = ord.src_attnum
			JOIN pg_attribute dst_att ON dst_att.attrelid = c.confrelid AND dst_att.attnum = ord.dst_attnum
			WHERE c.contype = 'f'
				AND c.connamespace = 'public'::regnamespace
			GROUP BY c.oid, src_cls.relname, dst_cls.relname
		`);
		return res.rows.map((r) => ({
			srcTable: r.src_table,
			srcCols: Array.isArray(r.src_cols) ? r.src_cols : [],
			dstTable: r.dst_table,
			dstCols: Array.isArray(r.dst_cols) ? r.dst_cols : [],
			nullable: Boolean(r.is_nullable),
		}));
	} catch (err) {
		logger.warn(
			{ err: safeLogError(err) },
			"Не удалось прочитать живые FK из pg_constraint, используется статический граф Drizzle",
		);
		return [];
	}
}

async function queryNonDeletableTables(
	pgClient: pg.Client,
): Promise<Set<string>> {
	const nonDeletable = new Set<string>(APPEND_ONLY_AUDIT_TABLES);
	try {
		const res = await pgClient.query<{ table_name: string }>(`
			SELECT table_name
			FROM information_schema.tables
			WHERE table_schema = 'public'
			  AND table_type = 'BASE TABLE'
			  AND NOT has_table_privilege(current_user, format('%I.%I', table_schema, table_name), 'DELETE')
		`);
		for (const row of res.rows) {
			nonDeletable.add(row.table_name);
		}
	} catch (err) {
		logger.warn(
			{ err: safeLogError(err) },
			"Не удалось проверить права DELETE в information_schema; используется список APPEND_ONLY_AUDIT_TABLES",
		);
	}
	return nonDeletable;
}

async function clearExistingTenantDataReverseOrder(
	pgClient: pg.Client,
	dag: SchemaBackupDag,
	expectedOrganizationId: string,
	nonDeletableTables: ReadonlySet<string>,
): Promise<void> {
	// Сначала обнуляем отложенные nullable-ссылки для разрыва циклов/self-FK без SUPERUSER
	for (const tableMeta of dag.orderedTables) {
		if (tableMeta.isAppendOnly || nonDeletableTables.has(tableMeta.sqlName)) {
			continue;
		}
		const clearSql = tableMeta.buildClearDeferredSql();
		if (clearSql) {
			await pgClient.query(clearSql, [expectedOrganizationId]);
		}
	}

	// Удаляем строго в обратном топологическом порядке FK DAG (от листьев к корням)
	await pgClient.query("SELECT set_config('app.dente_dr_restore', 'on', true)");
	try {
		for (const tableMeta of [...dag.orderedTables].reverse()) {
			if (tableMeta.sqlName === "organizations") continue;
			if (tableMeta.isAppendOnly || nonDeletableTables.has(tableMeta.sqlName)) {
				continue;
			}
			if (tableMeta.sqlName === "users") {
				// audit_events.actor_user_id -> users.id (без ON DELETE) для WORM-журнала:
				// сохраняем пользователей, на которых ссылается неизменяемый аудит,
				// а их поля затем обновятся из бэкапа через ON CONFLICT DO UPDATE.
				await pgClient.query(
					`DELETE FROM "public"."users" AS u WHERE u."organization_id" = $1 AND NOT EXISTS (SELECT 1 FROM "public"."audit_events" AS ae WHERE ae."actor_user_id" = u."id")`,
					[expectedOrganizationId],
				);
				continue;
			}
			if (tableMeta.kind === "TENANT_OWNED_DIRECT") {
				await pgClient.query(
					`DELETE FROM "public".${quoteIdent(tableMeta.sqlName)} WHERE "organization_id" = $1`,
					[expectedOrganizationId],
				);
			} else {
				await pgClient.query(tableMeta.buildDeleteChildSql(), [
					expectedOrganizationId,
				]);
			}
		}
	} finally {
		await pgClient.query("SELECT set_config('app.dente_dr_restore', 'off', true)");
	}
}

async function writeDeferredLinkLine(
	deferredOut: fs.WriteStream,
	record: DeferredLinkRecord,
): Promise<void> {
	const line = `${JSON.stringify(record)}\n`;
	if (!deferredOut.write(line, "utf8")) {
		await once(deferredOut, "drain");
	}
}

async function flushDeferredUpdateBatch(
	pgClient: pg.Client,
	tableMeta: BackupTableMeta,
	colName: string,
	records: readonly DeferredLinkRecord[],
	expectedOrganizationId: string,
): Promise<void> {
	if (records.length === 0) return;
	const targetColMeta = tableMeta.columnsBySqlName.get(colName);
	if (!targetColMeta) return;

	const pkColMetas = tableMeta.pkSqlCols
		.map((pk) => tableMeta.columnsBySqlName.get(pk))
		.filter((m): m is NonNullable<typeof m> => Boolean(m));
	if (pkColMetas.length !== tableMeta.pkSqlCols.length) return;

	const params: unknown[] = [];
	const tuples: string[] = [];

	for (const rec of records) {
		const placeholders: string[] = [];
		for (const pkMeta of pkColMetas) {
			params.push(rec.pk[pkMeta.sqlName]);
			placeholders.push(`$${params.length}::${pkMeta.sqlType}`);
		}
		params.push(rec.val);
		placeholders.push(`$${params.length}::${targetColMeta.sqlType}`);
		tuples.push(`(${placeholders.join(", ")})`);
	}

	const vCols = [
		...pkColMetas.map((m, idx) => `pk_${idx}`),
		"target_val",
	].join(", ");
	const whereClauses = pkColMetas
		.map((m, idx) => `t.${quoteIdent(m.sqlName)} = v.pk_${idx}`)
		.join(" AND ");

	let tenantClause = "";
	if (tableMeta.kind === "TENANT_OWNED_DIRECT" && tableMeta.hasOrgIdColumn) {
		params.push(expectedOrganizationId);
		tenantClause = ` AND t."organization_id" = $${params.length}`;
	}

	const sql =
		`UPDATE "public".${quoteIdent(tableMeta.sqlName)} AS t ` +
		`SET ${quoteIdent(colName)} = v.target_val ` +
		`FROM (VALUES ${tuples.join(", ")}) AS v(${vCols}) ` +
		`WHERE ${whereClauses}${tenantClause}`;
	await pgClient.query(sql, params);
}

async function applyDeferredForeignKeysStreaming(
	pgClient: pg.Client,
	deferredLinksPath: string,
	dag: SchemaBackupDag,
	expectedOrganizationId: string,
): Promise<void> {
	let stat: fs.Stats;
	try {
		stat = await fsp.stat(deferredLinksPath);
	} catch (statErr) {
		if (hasErrnoCode(statErr, "ENOENT")) {
			return;
		}
		logger.warn(
			{ err: safeLogError(statErr), deferredLinksPath, expectedOrganizationId },
			"Не удалось проверить файл отложенных FK-ссылок при восстановлении снапшота",
		);
		throw statErr;
	}
	if (stat.size === 0) return;

	const pendingByKey = new Map<string, DeferredLinkRecord[]>();
	const rl = readline.createInterface({
		input: fs.createReadStream(deferredLinksPath, {
			encoding: "utf8",
			highWaterMark: 64 * 1024,
		}),
		crlfDelay: Number.POSITIVE_INFINITY,
	});

	try {
		for await (const line of rl) {
			if (!line.trim()) continue;
			const record = parseDeferredLinkRecord(line);
			const key = `${record.table}\u0000${record.col}`;
			let bucket = pendingByKey.get(key);
			if (!bucket) {
				bucket = [];
				pendingByKey.set(key, bucket);
			}
			bucket.push(record);

			if (bucket.length >= DEFERRED_UPDATE_BATCH_SIZE) {
				const tableMeta = dag.bySqlName.get(record.table);
				if (tableMeta) {
					await flushDeferredUpdateBatch(
						pgClient,
						tableMeta,
						record.col,
						bucket,
						expectedOrganizationId,
					);
				}
				bucket.length = 0;
			}
		}

		for (const [key, bucket] of pendingByKey.entries()) {
			if (bucket.length === 0) continue;
			const sepIdx = key.indexOf("\u0000");
			const tableName = key.slice(0, sepIdx);
			const colName = key.slice(sepIdx + 1);
			const tableMeta = dag.bySqlName.get(tableName);
			if (tableMeta) {
				await flushDeferredUpdateBatch(
					pgClient,
					tableMeta,
					colName,
					bucket,
					expectedOrganizationId,
				);
			}
		}
	} finally {
		rl.close();
	}
}

export interface StreamingSnapshotSourceHandle {
	readonly inputStream: Readable;
	readonly verifyStreamCompleted?: (() => Promise<void>) | undefined;
	readonly cleanup?: (() => Promise<void>) | undefined;
}

/**
 * Потоково восстанавливает уже расшифрованный поток NDJSON формата `DENTETB2`
 * в открытую или новую транзакцию PostgreSQL 18 (куча V8 < 25 МБ).
 */
async function queryLivePgMigrationState(pgClient: pg.Client): Promise<{
	readonly hasLedger: boolean;
	readonly headName: string | null;
	readonly headNumber: number | null;
	readonly appliedNames: ReadonlySet<string>;
}> {
	const regRes = await pgClient.query<{ reg: string | null }>(
		"SELECT to_regclass('public._dente_migrations')::text AS reg",
	);
	if (!regRes.rows[0]?.reg) {
		return {
			hasLedger: false,
			headName: null,
			headNumber: null,
			appliedNames: new Set<string>(),
		};
	}

	const migRes = await pgClient.query<{ name: string }>(
		"SELECT name FROM _dente_migrations ORDER BY applied_at DESC, name DESC",
	);
	const appliedNames = new Set(migRes.rows.map((row) => row.name));
	const headName = migRes.rows[0]?.name ?? null;
	let headNumber: number | null = appliedNames.has(CANONICAL_BASELINE_FILE)
		? SQUASHED_THRESHOLD
		: null;
	for (const row of migRes.rows) {
		const numMatch = /^(\d+)/.exec(row.name);
		if (numMatch?.[1]) {
			const parsed = Number.parseInt(numMatch[1], 10);
			if (
				Number.isFinite(parsed) &&
				(headNumber === null || parsed > headNumber)
			) {
				headNumber = parsed;
			}
		}
	}
	return { hasLedger: true, headName, headNumber, appliedNames };
}

function resolveMigrationEffectiveOrdinal(migrationName: string): number | null {
	if (migrationName === CANONICAL_BASELINE_FILE) {
		return SQUASHED_THRESHOLD;
	}
	const numMatch = /^(\d+)/.exec(migrationName);
	if (!numMatch?.[1]) return null;
	const parsed = Number.parseInt(numMatch[1], 10);
	return Number.isFinite(parsed) ? parsed : null;
}

function validateArchiveMigrationHead(
	archiveMigrationHead: string | undefined,
	dbState: {
		readonly hasLedger: boolean;
		readonly headName: string | null;
		readonly headNumber: number | null;
		readonly appliedNames: ReadonlySet<string>;
	},
): void {
	if (
		!dbState.hasLedger ||
		!archiveMigrationHead ||
		archiveMigrationHead === "unknown"
	) {
		return;
	}
	if (dbState.appliedNames.has(archiveMigrationHead)) {
		return;
	}
	const archiveNum = resolveMigrationEffectiveOrdinal(archiveMigrationHead);
	if (archiveNum !== null && dbState.headNumber !== null) {
		if (archiveNum > dbState.headNumber) {
			throw new Error(
				`Incompatible backup archive: migrationHead=${archiveMigrationHead} (migration #${archiveNum}) is newer than current database migrationHead=${dbState.headName ?? "none"} (migration #${dbState.headNumber})`,
			);
		}
		return;
	}
	if (
		dbState.headName !== null &&
		archiveMigrationHead.localeCompare(dbState.headName) > 0
	) {
		throw new Error(
			`Incompatible backup archive: migrationHead=${archiveMigrationHead} is newer than current database migrationHead=${dbState.headName}`,
		);
	}
}

export async function restoreNdjsonSnapshotStreamToPg(params: {
	readonly inputStream?: Readable | undefined;
	readonly openInputStream?: (() => StreamingSnapshotSourceHandle) | undefined;
	readonly expectedOrganizationId: string;
	readonly pgClient: pg.Client;
	readonly tempDir?: string | undefined;
	readonly verifyStreamCompleted?: (() => Promise<void>) | undefined;
}): Promise<{ restoredTables: number; restoredRows: number }> {
	const { expectedOrganizationId, pgClient } = params;
	const tempDir = params.tempDir ?? os.tmpdir();
	await fsp.mkdir(tempDir, { recursive: true });
	const deferredLinksPath = path.join(
		tempDir,
		`dente_deferred_links_${Date.now()}_${crypto.randomBytes(4).toString("hex")}.ndjson`,
	);
	const deferredOut = fs.createWriteStream(deferredLinksPath, { encoding: "utf8" });

	let restoredTables = 0;
	let restoredRows = 0;
	let headerSeen = false;
	let footerSeen = false;
	let txStarted = false;
	let openedHandle: StreamingSnapshotSourceHandle | null = null;

	const liveFks = await queryLivePgForeignKeys(pgClient);
	const nonDeletableTables = await queryNonDeletableTables(pgClient);
	const migrationState = await queryLivePgMigrationState(pgClient);
	const dag = buildSchemaBackupDag(liveFks);

	try {
		openedHandle = params.openInputStream
			? params.openInputStream()
			: params.inputStream
				? {
						inputStream: params.inputStream,
						verifyStreamCompleted: params.verifyStreamCompleted,
					}
				: null;
		if (!openedHandle) {
			throw new Error("restoreNdjsonSnapshotStreamToPg: inputStream or openInputStream is required");
		}

		const activeInput = openedHandle.inputStream;
		const verifyCompleted = openedHandle.verifyStreamCompleted;

		let streamError: Error | null = null;
		const onStreamError = (err: unknown) => {
			if (!streamError) {
				streamError = err instanceof Error ? err : new Error(String(err));
			}
			rl.close();
		};
		if (activeInput.errored) {
			throw activeInput.errored;
		}
		activeInput.on("error", onStreamError);

		const rl = readline.createInterface({
			input: activeInput,
			crlfDelay: Number.POSITIVE_INFINITY,
		});
		rl.on("error", onStreamError);

		const tableHashes = new Map<string, crypto.Hash>();
		const tableCounts = new Map<string, number>();

		try {
			for await (const line of rl) {
				if (streamError) throw streamError;
				if (!line.trim()) continue;
				const frame = parseNdjsonSnapshotFrame(line);

				if (frame.kind === "header") {
					if (frame.format !== BACKUP_FORMAT_V2) {
						throw new Error(`Unsupported NDJSON snapshot format: ${frame.format}`);
					}
					if (frame.organizationId !== expectedOrganizationId) {
						throw new Error(
							`Tenant mismatch in archive: header=${frame.organizationId}, expected=${expectedOrganizationId}`,
						);
					}
					// Валидируем migrationHead СТРОГО ДО BEGIN и DELETE существующих данных тенанта.
					validateArchiveMigrationHead(frame.migrationHead, migrationState);
					headerSeen = true;

					await pgClient.query("BEGIN");
					txStarted = true;
					await pgClient.query(
						"SELECT set_config('statement_timeout', '0', true), set_config('lock_timeout', '30000', true), set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
						[expectedOrganizationId],
					);

					await clearExistingTenantDataReverseOrder(
						pgClient,
						dag,
						expectedOrganizationId,
						nonDeletableTables,
					);
				} else if (frame.kind === "table_begin") {
					if (!headerSeen) {
						throw new Error("Corrupted snapshot: table_begin appeared before header");
					}
					tableHashes.set(frame.table, crypto.createHash("sha256"));
					tableCounts.set(frame.table, 0);
				} else if (frame.kind === "rows") {
					if (!headerSeen) {
						throw new Error("Corrupted snapshot: rows appeared before header");
					}
					const hash = tableHashes.get(frame.table);
					if (hash) {
						hash.update(`${line}\n`, "utf8");
					}
					const meta = dag.bySqlName.get(frame.table);
					if (!meta || frame.rows.length === 0) continue;

					const pendingDeferred: DeferredLinkRecord[] = [];
					for (let i = 0; i < frame.rows.length; i += RESTORE_BATCH_ROWS) {
						const slice = frame.rows.slice(i, i + RESTORE_BATCH_ROWS);
						const sanitizedSlice = meta.extractDeferredLinks(slice, (linkRecord) => {
							pendingDeferred.push(linkRecord);
						});
						const inserted = await meta.insertBatchMultiRow(
							pgClient,
							sanitizedSlice,
							expectedOrganizationId,
						);
						restoredRows += inserted;
						tableCounts.set(
							frame.table,
							(tableCounts.get(frame.table) ?? 0) + slice.length,
						);
					}

					for (const link of pendingDeferred) {
						await writeDeferredLinkLine(deferredOut, link);
					}
				} else if (frame.kind === "table_end") {
					const expectedCount = tableCounts.get(frame.table) ?? 0;
					if (expectedCount !== frame.rowCount) {
						throw new Error(
							`Row count mismatch for table "${frame.table}": expected ${frame.rowCount}, got ${expectedCount}`,
						);
					}
					if (frame.sha256) {
						const actualSha = tableHashes.get(frame.table)?.digest("hex");
						if (actualSha !== frame.sha256) {
							throw new Error(
								`SHA-256 checksum mismatch for table "${frame.table}"`,
							);
						}
					}
					if (frame.rowCount > 0) restoredTables += 1;
				} else if (frame.kind === "footer") {
					footerSeen = true;
				}
			}
		} finally {
			activeInput.off("error", onStreamError);
			rl.close();
		}

		if (streamError) {
			throw streamError;
		}

		// КРИТИЧНО (Anti-Cryptographic-Doom): ждём полного завершения пайплайна
		// (включая decipher._flush и проверку 16B GCM AuthTag в хвосте файла)
		// СТРОГО ДО COMMIT!
		if (verifyCompleted) {
			await verifyCompleted();
		}

		if (!headerSeen || !footerSeen || !txStarted) {
			throw new Error(
				"Incomplete backup stream: missing DENTETB2 header or footer before COMMIT",
			);
		}

		await new Promise<void>((resolve, reject) => {
			deferredOut.end((err?: Error | null) => (err ? reject(err) : resolve()));
		});

		await applyDeferredForeignKeysStreaming(
			pgClient,
			deferredLinksPath,
			dag,
			expectedOrganizationId,
		);

		await pgClient.query("COMMIT");
		txStarted = false;
		return { restoredTables, restoredRows };
	} catch (err) {
		if (txStarted) {
			try {
				await pgClient.query("ROLLBACK");
			} catch (rbErr) {
				logger.warn(
					{ err: safeLogError(rbErr), expectedOrganizationId },
					"Ошибка отката транзакции восстановления DENTETB2",
				);
			}
		}
		throw err;
	} finally {
		if (openedHandle?.cleanup) {
			await openedHandle.cleanup().catch((cleanupErr) => {
				logger.debug(
					{ err: safeLogError(cleanupErr), expectedOrganizationId },
					"Ошибка очистки потока при восстановлении DENTETB2",
				);
			});
		}
		deferredOut.destroy();
		try {
			await fsp.unlink(deferredLinksPath);
		} catch (unlinkErr) {
			logger.debug(
				{ err: safeLogError(unlinkErr), deferredLinksPath },
				"Временный файл deferred_links уже удалён",
			);
		}
	}
}

const BACKUP_V2_FLAG_HAS_KID = 0x02;
const BACKUP_V2_MAX_KID_LEN = 128;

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
}): Promise<RestoreSnapshotResult> {
	const {
		archivePath,
		encryptionKey32Bytes,
		candidateKeys,
		expectedOrganizationId,
		pgClient,
		tempDir,
	} = params;

	const stat = await fsp.stat(archivePath);
	if (stat.size < LEGACY_V1_HEADER_LEN) {
		throw new Error(
			"Corrupted backup archive: file smaller than minimum header length",
		);
	}

	const probeBuf = Buffer.alloc(Math.min(BACKUP_V2_HEADER_LEN, stat.size));
	const fh = await fsp.open(archivePath, "r");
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
		const extFh = await fsp.open(archivePath, "r");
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
	const tagFh = await fsp.open(archivePath, "r");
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
	let lastErr: unknown;

	for (let idx = 0; idx < keysToTry.length; idx++) {
		const candidateKey = keysToTry[idx];
		if (!candidateKey) continue;
		try {
			const res = await restoreNdjsonSnapshotStreamToPg({
				openInputStream: () => {
					const decipher = crypto.createDecipheriv(
						"aes-256-gcm",
						candidateKey,
						iv,
					);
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
						logger.debug(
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
								logger.debug(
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
		} catch (err) {
			lastErr = err;
			if (
				idx === keysToTry.length - 1 ||
				!isDecryptOrGunzipCandidateMismatch(err)
			) {
				throw err;
			}
			logger.debug(
				{
					err: safeLogError(err),
					attemptIndex: idx,
					headerKid,
					expectedOrganizationId,
				},
				"Ключ-кандидат не подошёл для расшифровки DENTETB2, пробуем следующий ключ KeyRing",
			);
		}
	}

	throw lastErr instanceof Error
		? lastErr
		: new Error("Failed to decrypt DENTETB2 archive with available KeyRing keys");
}

async function restoreLegacyDenteTb1Archive(params: {
	readonly archivePath: string;
	readonly encryptionKey32Bytes: Buffer;
	readonly expectedOrganizationId: string;
	readonly pgClient: pg.Client;
	readonly tempDir?: string | undefined;
}): Promise<RestoreSnapshotResult> {
	const { archivePath, encryptionKey32Bytes, expectedOrganizationId, pgClient } =
		params;

	const stat = await fsp.stat(archivePath);
	const headerBuf = Buffer.alloc(LEGACY_V1_HEADER_LEN);
	const fh = await fsp.open(archivePath, "r");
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
		logger.debug(
			{ err: safeLogError(pipeErr), expectedOrganizationId },
			"Поток расшифровки legacy DENTETB1 завершён с ошибкой",
		);
	});

	const chunks: Buffer[] = [];
	const MAX_LEGACY_V1_JSON_BYTES = 256 * 1024 * 1024;
	let totalBytes = 0;

	try {
		for await (const chunk of plainOut) {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			totalBytes += buf.length;
			if (totalBytes > MAX_LEGACY_V1_JSON_BYTES) {
				throw new Error(
					"Legacy DENTETB1 snapshot exceeds 256 MiB memory safety ceiling",
				);
			}
			chunks.push(buf);
		}
		await decryptPipelinePromise;
	} finally {
		readStream.destroy();
		plainOut.destroy();
		await decryptPipelinePromise.catch((cleanupPipeErr) => {
			logger.debug(
				{ err: safeLogError(cleanupPipeErr), expectedOrganizationId },
				"Очистка потока расшифровки legacy DENTETB1",
			);
		});
	}

	const parsed: unknown = JSON.parse(Buffer.concat(chunks, totalBytes).toString("utf8"));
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

	// Переводим ключи snapshot.tables (exportName / snake_case / organization / invoices) к SQL-именам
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
	const deferredOut = fs.createWriteStream(deferredLinksPath, { encoding: "utf8" });

	let restoredTables = 0;
	let restoredRows = 0;

	await pgClient.query("BEGIN");
	try {
		await pgClient.query(
			"SELECT set_config('statement_timeout', '0', true), set_config('lock_timeout', '30000', true), set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
			[snapshotOrgId],
		);

		await clearExistingTenantDataReverseOrder(
			pgClient,
			dag,
			snapshotOrgId,
			nonDeletableTables,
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

		await pgClient.query("COMMIT");
		return { restoredTables, restoredRows };
	} catch (err) {
		try {
			await pgClient.query("ROLLBACK");
		} catch (rbErr) {
			logger.warn(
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
			logger.debug(
				{ err: safeLogError(unlinkErr), deferredLinksPath },
				"Временный файл legacy deferred_links уже удалён",
			);
		}
	}
}
