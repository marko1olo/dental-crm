import { once } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import readline from "node:readline";
import type pg from "pg";
import {
	CANONICAL_BASELINE_FILE,
	SQUASHED_THRESHOLD,
} from "../../../db/migrate.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	APPEND_ONLY_AUDIT_TABLES,
	type BackupTableMeta,
	type DeferredLinkRecord,
	type ForeignKeyEdgeInput,
	type SchemaBackupDag,
} from "../schemaBackupRegistry.js";

export const restorerLogger = createApiLogger("streamingSnapshotRestorer");

export const DEFERRED_UPDATE_BATCH_SIZE = 250;

export type NdjsonSnapshotFrame =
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
	| {
			kind: "footer";
			totalTables: number;
			populatedTables?: number;
			totalRows: number;
	  };

export interface LivePgMigrationState {
	readonly hasLedger: boolean;
	readonly headName: string | null;
	readonly headNumber: number | null;
	readonly appliedNames: ReadonlySet<string>;
}

export function quoteIdent(ident: string): string {
	return `"${ident.replace(/"/g, '""')}"`;
}

function hasErrnoCode(err: unknown, code: string): boolean {
	return isPlainRecord(err) && err.code === code;
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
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

export function parseNdjsonSnapshotFrame(line: string): NdjsonSnapshotFrame {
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
				...(typeof parsed.populatedTables === "number"
					? { populatedTables: parsed.populatedTables }
					: {}),
				totalRows: parsed.totalRows,
			};
		}
		default:
			throw new Error(`Corrupted snapshot: unknown frame kind "${parsed.kind}"`);
	}
}

export async function queryLivePgForeignKeys(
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
		restorerLogger.warn(
			{ err: safeLogError(err) },
			"Не удалось прочитать живые FK из pg_constraint, используется статический граф Drizzle",
		);
		return [];
	}
}

export async function queryNonDeletableTables(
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
		restorerLogger.warn(
			{ err: safeLogError(err) },
			"Не удалось проверить права DELETE в information_schema; используется список APPEND_ONLY_AUDIT_TABLES",
		);
	}
	return nonDeletable;
}

async function buildUserRestrictGuardClauses(
	pgClient: pg.Client,
): Promise<string[]> {
	const res = await pgClient.query<{
		src_table: string;
		src_col: string;
	}>(`
		SELECT
			src_cls.relname::text AS src_table,
			src_att.attname::text AS src_col
		FROM pg_constraint c
		JOIN pg_class src_cls ON src_cls.oid = c.conrelid
		JOIN pg_namespace src_ns ON src_ns.oid = src_cls.relnamespace
		JOIN pg_attribute src_att ON src_att.attrelid = c.conrelid AND src_att.attnum = c.conkey[1]
		WHERE c.contype = 'f'
			AND c.confrelid = 'public.users'::regclass
			AND c.confdeltype IN ('r', 'a')
			AND array_length(c.conkey, 1) = 1
			AND src_ns.nspname = 'public'
			AND src_cls.relname <> 'users'
			AND has_table_privilege(current_user, format('%I.%I', src_ns.nspname, src_cls.relname), 'SELECT')
		ORDER BY src_cls.relname ASC, src_att.attname ASC
	`);
	if (res.rows.length === 0) {
		return [
			`NOT EXISTS (SELECT 1 FROM "public"."audit_events" AS fk_ref WHERE fk_ref."actor_user_id" = u."id")`,
		];
	}
	return res.rows.map(
		(row) =>
			`NOT EXISTS (SELECT 1 FROM "public".${quoteIdent(row.src_table)} AS fk_ref WHERE fk_ref.${quoteIdent(row.src_col)} = u."id")`,
	);
}

export async function clearExistingTenantDataReverseOrder(
	pgClient: pg.Client,
	dag: SchemaBackupDag,
	expectedOrganizationId: string,
	nonDeletableTables: ReadonlySet<string>,
	options?: { readonly preserveDrRestoreFlag?: boolean | undefined },
): Promise<void> {
	// Сначала обнуляем отложенные nullable-ссылки для разрыва циклов/self-FK без SUPERUSER
	await pgClient.query("SELECT set_config('app.dente_dr_restore', 'on', true)");
	try {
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
		for (const tableMeta of [...dag.orderedTables].reverse()) {
			if (tableMeta.sqlName === "organizations") continue;
			if (tableMeta.isAppendOnly || nonDeletableTables.has(tableMeta.sqlName)) {
				continue;
			}
			if (tableMeta.sqlName === "users") {
				// Сохраняем пользователей, на которых ссылаются RESTRICT/NO ACTION FK (audit_events,
				// clinical_audit_logs, auth_recovery_tokens и любые nonDeletableTables); поля обновятся через ON CONFLICT DO UPDATE.
				const userGuardClauses = await buildUserRestrictGuardClauses(pgClient);
				await pgClient.query(
					`DELETE FROM "public"."users" AS u WHERE u."organization_id" = $1 AND ${userGuardClauses.join(" AND ")}`,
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
		if (!options?.preserveDrRestoreFlag) {
			try {
				await pgClient.query("SELECT set_config('app.dente_dr_restore', 'off', true)");
			} catch (resetErr: unknown) {
				restorerLogger.debug(
					{ err: safeLogError(resetErr), expectedOrganizationId },
					"Не удалось сбросить app.dente_dr_restore в finally (транзакция уже в состоянии ошибки)",
				);
			}
		}
	}
}

export async function writeDeferredLinkLine(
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
		...pkColMetas.map((_m, idx) => `pk_${idx}`),
		"target_val",
	].join(", ");
	const whereClauses = pkColMetas
		.map((m, idx) => `t.${quoteIdent(m.sqlName)} = v.pk_${idx}`)
		.join(" AND ");

	// Enforces tenant predicate for organizations, TENANT_OWNED_DIRECT, and TENANT_OWNED_CHILD (EXISTS chain)
	// so even rolsuper=true / rolbypassrls=true connections cannot touch another tenant's row.
	params.push(expectedOrganizationId);
	const tenantClause = ` AND ${tableMeta.buildTenantWhereSql("t", `$${params.length}`)}`;

	const sql =
		`UPDATE "public".${quoteIdent(tableMeta.sqlName)} AS t ` +
		`SET ${quoteIdent(colName)} = v.target_val ` +
		`FROM (VALUES ${tuples.join(", ")}) AS v(${vCols}) ` +
		`WHERE ${whereClauses}${tenantClause}`;
	await pgClient.query(sql, params);
}

export async function applyDeferredForeignKeysStreaming(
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
		restorerLogger.warn(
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

export async function syncRestoredSequencesInTx(
	pgClient: pg.Client,
	dag: SchemaBackupDag,
): Promise<number> {
	const restoredTableNames = dag.orderedTables.map((t) => t.sqlName);
	if (restoredTableNames.length === 0) return 0;

	const seqRes = await pgClient.query<{
		seq_name: string;
		seq_schema: string;
		seq_relname: string;
		table_name: string;
		column_name: string;
	}>(
		`
		SELECT
			format('%I.%I', seq_ns.nspname, seq_cls.relname) AS seq_name,
			seq_ns.nspname::text AS seq_schema,
			seq_cls.relname::text AS seq_relname,
			tbl_cls.relname::text AS table_name,
			attr.attname::text AS column_name
		FROM pg_class seq_cls
		JOIN pg_namespace seq_ns ON seq_ns.oid = seq_cls.relnamespace
		JOIN pg_depend dep ON dep.objid = seq_cls.oid AND dep.deptype IN ('a', 'i')
		JOIN pg_class tbl_cls ON tbl_cls.oid = dep.refobjid
		JOIN pg_namespace tbl_ns ON tbl_ns.oid = tbl_cls.relnamespace
		JOIN pg_attribute attr ON attr.attrelid = tbl_cls.oid AND attr.attnum = dep.refobjsubid
		WHERE seq_cls.relkind = 'S'
			AND tbl_ns.nspname = 'public'
			AND tbl_cls.relname = ANY($1::text[])
		`,
		[restoredTableNames],
	);

	let syncedCount = 0;
	for (const row of seqRes.rows) {
		await pgClient.query("SAVEPOINT sp_sync_seq");
		try {
			const quotedSeq = `${quoteIdent(row.seq_schema)}.${quoteIdent(row.seq_relname)}`;
			const quotedTable = `"public".${quoteIdent(row.table_name)}`;
			const quotedCol = quoteIdent(row.column_name);
			// Never roll back a sequence (critical for shared multi-tenant sequences
			// such as sync_change_log_seq_id_seq / sync_tombstones_seq_id_seq) and never
			// flip is_called back to false on empty or behind tables.
			await pgClient.query(
				`
				WITH seq_state AS (
					SELECT last_value, is_called FROM ${quotedSeq}
				),
				tbl_max AS (
					SELECT MAX(${quotedCol})::bigint AS max_val FROM ${quotedTable}
				)
				SELECT setval(
					$1::regclass,
					GREATEST((SELECT last_value FROM ${quotedSeq}), tbl_max.max_val),
					true
				)
				FROM seq_state, tbl_max
				WHERE tbl_max.max_val IS NOT NULL
					AND (
						tbl_max.max_val > seq_state.last_value
						OR (tbl_max.max_val = seq_state.last_value AND NOT seq_state.is_called)
					)
				`,
				[row.seq_name],
			);
			await pgClient.query("RELEASE SAVEPOINT sp_sync_seq");
			syncedCount += 1;
		} catch (seqErr: unknown) {
			await pgClient.query("ROLLBACK TO SAVEPOINT sp_sync_seq");
			await pgClient.query("RELEASE SAVEPOINT sp_sync_seq");
			restorerLogger.debug(
				{
					err: safeLogError(seqErr),
					seqName: row.seq_name,
					tableName: row.table_name,
				},
				"Пропущена синхронизация sequence при восстановлении DENTETB2",
			);
		}
	}
	return syncedCount;
}

export async function queryLivePgMigrationState(
	pgClient: pg.Client,
): Promise<LivePgMigrationState> {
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

export function validateArchiveMigrationHead(
	archiveMigrationHead: string | undefined,
	dbState: LivePgMigrationState,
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
