/**
 * apps/api/src/migration/connectors/postgresConnector.ts
 *
 * Strict Read-Only PostgreSQL source connector (Renovatio On-Prem, 1C PG, custom PG).
 * Uses `pg` with `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY` and `BEGIN READ ONLY`.
 */

import type {
	SourceColumnDescriptor,
	SourceForeignKeyMeta,
	SourceTableDescriptor,
	UniversalConnectorProbeResult,
	UniversalConnectorStreamParams,
	UniversalRowChunk,
	UniversalSourceConnector,
} from "@dental/shared";
import pg from "pg";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	assertReadOnlySql,
	clampConnectorBatchSize,
	detectVendorHintFromTableNames,
	isPlainObject,
	pickDeltaWatermarkColumn,
	pickPrimaryKeyColumn,
	quotePgIdentifier,
	quoteQualifiedPgTable,
	readStringProp,
	toFlatRowRecord,
} from "./sqlReadOnlyGuard.js";

const logger = createApiLogger("migrationPostgresConnector");

export interface PostgresQueryResultLike {
	readonly rows: readonly unknown[];
}

export interface PostgresClientLike {
	connect(): Promise<unknown>;
	query(sqlText: string, values?: unknown[]): Promise<PostgresQueryResultLike>;
	end(): Promise<unknown>;
}

export interface PostgresConnectorConfig {
	readonly host?: string | undefined;
	readonly port?: number | undefined;
	readonly database: string;
	readonly user: string;
	readonly password?: string | undefined;
	readonly ssl?: boolean | undefined;
	readonly schemaFilter?: readonly string[] | undefined;
	readonly connectionTimeoutMs?: number | undefined;
	readonly clientFactory?: (() => PostgresClientLike) | undefined;
}

export class PostgresReadOnlyConnector implements UniversalSourceConnector {
	readonly kind = "postgres_ro" as const;
	private readonly config: PostgresConnectorConfig;
	private cachedTables: SourceTableDescriptor[] | null = null;

	constructor(config: PostgresConnectorConfig) {
		this.config = config;
	}

	private createClient(): PostgresClientLike {
		if (this.config.clientFactory) {
			return this.config.clientFactory();
		}
		return new pg.Client({
			host: this.config.host ?? "127.0.0.1",
			port: this.config.port ?? 5432,
			database: this.config.database,
			user: this.config.user,
			password: this.config.password ?? "",
			connectionTimeoutMillis: Math.min(
				this.config.connectionTimeoutMs ?? 5000,
				15_000,
			),
			statement_timeout: 15_000,
			...(this.config.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
		});
	}

	private async runReadOnlySession<T>(
		fn: (client: PostgresClientLike) => Promise<T>,
	): Promise<T> {
		const client = this.createClient();
		await client.connect();
		try {
			await client.query(
				"SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY",
			);
			await client.query("BEGIN READ ONLY");
			try {
				const result = await fn(client);
				await client.query("COMMIT");
				return result;
			} catch (err: unknown) {
				await client.query("ROLLBACK").catch((rbErr: unknown) => {
					logger.debug(
						{ err: safeLogError(rbErr) },
						"[postgresConnector] ROLLBACK failed after read error",
					);
				});
				throw err;
			}
		} finally {
			await client.end().catch((endErr: unknown) => {
				logger.debug(
					{ err: safeLogError(endErr) },
					"[postgresConnector] client.end() failed",
				);
			});
		}
	}

	async probe(): Promise<UniversalConnectorProbeResult> {
		const warnings: string[] = [];
		try {
			return await this.runReadOnlySession(async (client) => {
				const verSql = assertReadOnlySql("SELECT version() AS server_version");
				const verRes = await client.query(verSql);
				const serverVersion =
					readStringProp(verRes.rows[0], "server_version") ?? "PostgreSQL";

				const schemaFilter =
					this.config.schemaFilter && this.config.schemaFilter.length > 0
						? [...this.config.schemaFilter]
						: null;

				const tablesSql = assertReadOnlySql(
					schemaFilter
						? `
							SELECT table_schema, table_name
							FROM information_schema.tables
							WHERE table_type = 'BASE TABLE'
							  AND table_schema = ANY($1)
							ORDER BY table_schema, table_name
						`
						: `
							SELECT table_schema, table_name
							FROM information_schema.tables
							WHERE table_type = 'BASE TABLE'
							  AND table_schema NOT IN ('pg_catalog', 'information_schema')
							ORDER BY table_schema, table_name
						`,
				);
				const tableRes = await client.query(
					tablesSql,
					schemaFilter ? [schemaFilter] : undefined,
				);

				const colsSql = assertReadOnlySql(
					schemaFilter
						? `
							SELECT table_schema, table_name, column_name, data_type, is_nullable
							FROM information_schema.columns
							WHERE table_schema = ANY($1)
							ORDER BY table_schema, table_name, ordinal_position
						`
						: `
							SELECT table_schema, table_name, column_name, data_type, is_nullable
							FROM information_schema.columns
							WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
							ORDER BY table_schema, table_name, ordinal_position
						`,
				);
				const colRes = await client.query(
					colsSql,
					schemaFilter ? [schemaFilter] : undefined,
				);

				const pkSql = assertReadOnlySql(
					schemaFilter
						? `
							SELECT tc.table_schema, tc.table_name, kcu.column_name
							FROM information_schema.table_constraints tc
							JOIN information_schema.key_column_usage kcu
							  ON tc.constraint_name = kcu.constraint_name
							 AND tc.table_schema = kcu.table_schema
							WHERE tc.constraint_type = 'PRIMARY KEY'
							  AND tc.table_schema = ANY($1)
						`
						: `
							SELECT tc.table_schema, tc.table_name, kcu.column_name
							FROM information_schema.table_constraints tc
							JOIN information_schema.key_column_usage kcu
							  ON tc.constraint_name = kcu.constraint_name
							 AND tc.table_schema = kcu.table_schema
							WHERE tc.constraint_type = 'PRIMARY KEY'
							  AND tc.table_schema NOT IN ('pg_catalog', 'information_schema')
						`,
				);
				const pkRes = await client.query(
					pkSql,
					schemaFilter ? [schemaFilter] : undefined,
				);
				const pkSet = new Set<string>();
				for (const pkRow of pkRes.rows) {
					const s = readStringProp(pkRow, "table_schema");
					const t = readStringProp(pkRow, "table_name");
					const c = readStringProp(pkRow, "column_name");
					if (s && t && c) pkSet.add(`${s}.${t}.${c}`);
				}

				const fkSql = assertReadOnlySql(
					schemaFilter
						? `
							SELECT
								tc.table_schema AS from_schema,
								tc.table_name AS from_table,
								kcu.column_name AS from_column,
								ccu.table_schema AS to_schema,
								ccu.table_name AS to_table,
								ccu.column_name AS to_column
							FROM information_schema.table_constraints tc
							JOIN information_schema.key_column_usage kcu
							  ON tc.constraint_name = kcu.constraint_name
							 AND tc.table_schema = kcu.table_schema
							JOIN information_schema.constraint_column_usage ccu
							  ON ccu.constraint_name = tc.constraint_name
							 AND ccu.table_schema = tc.table_schema
							WHERE tc.constraint_type = 'FOREIGN KEY'
							  AND tc.table_schema = ANY($1)
						`
						: `
							SELECT
								tc.table_schema AS from_schema,
								tc.table_name AS from_table,
								kcu.column_name AS from_column,
								ccu.table_schema AS to_schema,
								ccu.table_name AS to_table,
								ccu.column_name AS to_column
							FROM information_schema.table_constraints tc
							JOIN information_schema.key_column_usage kcu
							  ON tc.constraint_name = kcu.constraint_name
							 AND tc.table_schema = kcu.table_schema
							JOIN information_schema.constraint_column_usage ccu
							  ON ccu.constraint_name = tc.constraint_name
							 AND ccu.table_schema = tc.table_schema
							WHERE tc.constraint_type = 'FOREIGN KEY'
							  AND tc.table_schema NOT IN ('pg_catalog', 'information_schema')
						`,
				);
				const fkRes = await client.query(
					fkSql,
					schemaFilter ? [schemaFilter] : undefined,
				);

				const colsByTable = new Map<string, SourceColumnDescriptor[]>();
				for (const row of colRes.rows) {
					const schemaName = readStringProp(row, "table_schema");
					const tableName = readStringProp(row, "table_name");
					const colName = readStringProp(row, "column_name");
					if (!schemaName || !tableName || !colName) continue;
					const key = `${schemaName}.${tableName}`;
					const list = colsByTable.get(key) ?? [];
					const dataType = readStringProp(row, "data_type");
					const nullableRaw = readStringProp(row, "is_nullable");
					list.push({
						name: colName,
						...(dataType ? { declaredType: dataType } : {}),
						nullable: nullableRaw?.toUpperCase() === "YES",
						isPrimaryKey: pkSet.has(`${key}.${colName}`),
					});
					colsByTable.set(key, list);
				}

				const allowedSchemas = this.config.schemaFilter
					? new Set(this.config.schemaFilter)
					: null;
				const tables: SourceTableDescriptor[] = [];

				for (const row of tableRes.rows) {
					const schemaName = readStringProp(row, "table_schema");
					const tableName = readStringProp(row, "table_name");
					if (!schemaName || !tableName) continue;
					if (allowedSchemas && !allowedSchemas.has(schemaName)) continue;

					const sourceKey = `${schemaName}.${tableName}`;
					const columns = colsByTable.get(sourceKey) ?? [];
					const watermarkColumn = pickDeltaWatermarkColumn(columns);

					let estimatedRows = 0;
					try {
						const estSql = assertReadOnlySql(
							"SELECT COALESCE(c.reltuples::bigint, 0) AS est FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2",
						);
						const estRes = await client.query(estSql, [schemaName, tableName]);
						const rawEst = isPlainObject(estRes.rows[0])
							? Reflect.get(estRes.rows[0], "est")
							: 0;
						const parsedEst = Number(rawEst ?? 0);
						estimatedRows = parsedEst > 0 ? parsedEst : 0;
					} catch (estErr: unknown) {
						warnings.push(
							`Не удалось оценить число строк для ${sourceKey}: ${estErr instanceof Error ? estErr.message : String(estErr)}`,
						);
					}

					tables.push({
						sourceKey,
						tableName,
						columns,
						estimatedRows,
						supportsDeltaWatermark: Boolean(watermarkColumn),
						...(watermarkColumn ? { watermarkColumn } : {}),
						detectedEncoding: "utf-8",
					});
				}

				const foreignKeys: SourceForeignKeyMeta[] = [];
				for (const fkRow of fkRes.rows) {
					const fromSchema = readStringProp(fkRow, "from_schema");
					const fromTable = readStringProp(fkRow, "from_table");
					const fromColumn = readStringProp(fkRow, "from_column");
					const toSchema = readStringProp(fkRow, "to_schema");
					const toTable = readStringProp(fkRow, "to_table");
					const toColumn = readStringProp(fkRow, "to_column");
					if (
						!fromSchema ||
						!fromTable ||
						!fromColumn ||
						!toSchema ||
						!toTable ||
						!toColumn
					) {
						continue;
					}
					foreignKeys.push({
						fromTable: `${fromSchema}.${fromTable}`,
						fromColumn,
						toTable: `${toSchema}.${toTable}`,
						toColumn,
						origin: "db_constraint",
						confidence: 1,
					});
				}

				this.cachedTables = tables;
				const vendorHint = detectVendorHintFromTableNames(
					tables.map((t) => t.tableName),
				);
				return {
					ok: true,
					...(vendorHint ? { vendorHint } : {}),
					serverVersion,
					tables,
					foreignKeys,
					warnings,
				};
			});
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err) },
				"[postgresConnector] Read-only probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error ? err.message : "Ошибка подключения к PostgreSQL",
				],
			};
		}
	}

	async *streamTable(
		params: UniversalConnectorStreamParams,
	): AsyncGenerator<UniversalRowChunk, void, void> {
		if (params.signal.aborted) return;

		if (!this.cachedTables) {
			const probeRes = await this.probe();
			if (!probeRes.ok) {
				throw new Error(
					probeRes.warnings[0] ?? "Не удалось прочитать схему PostgreSQL.",
				);
			}
		}

		const descriptor = this.cachedTables?.find(
			(t) =>
				t.sourceKey === params.sourceKey || t.tableName === params.sourceKey,
		);
		if (!descriptor) {
			throw new Error(
				`Таблица "${params.sourceKey}" не найдена в схеме PostgreSQL.`,
			);
		}

		const batchSize = clampConnectorBatchSize(params.batchSize);
		const qualified = quoteQualifiedPgTable(descriptor.sourceKey);
		const pkCol = pickPrimaryKeyColumn(descriptor.columns);
		const watermarkCol = descriptor.watermarkColumn;
		const colNames = descriptor.columns.map((c) => c.name);

		const client = this.createClient();
		await client.connect();
		try {
			await client.query(
				"SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY",
			);
			await client.query("BEGIN READ ONLY");

			let startRowNumber = 1;
			if (pkCol) {
				let cursor: string | null = params.sinceId ?? null;
				for (;;) {
					if (params.signal.aborted) break;
					const clauses: string[] = [];
					const values: unknown[] = [];
					if (params.sinceTimestamp && watermarkCol) {
						values.push(params.sinceTimestamp);
						clauses.push(`${quotePgIdentifier(watermarkCol)} > $${values.length}`);
					}
					if (cursor !== null) {
						values.push(cursor);
						clauses.push(`${quotePgIdentifier(pkCol)} > $${values.length}`);
					}
					const whereSql =
						clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
					values.push(batchSize);
					const sqlText = assertReadOnlySql(
						`SELECT * FROM ${qualified} ${whereSql} ORDER BY ${quotePgIdentifier(pkCol)} ASC LIMIT $${values.length}`,
					);
					const res = await client.query(sqlText, values);
					if (res.rows.length === 0) break;

					const flatRows = res.rows.map((r) => toFlatRowRecord(r, colNames));
					yield {
						sourceKey: descriptor.sourceKey,
						startRowNumber,
						rows: flatRows,
					};
					startRowNumber += flatRows.length;

					const lastRow = flatRows[flatRows.length - 1];
					const nextCursor = lastRow?.[pkCol] ?? null;
					if (nextCursor === null || nextCursor === cursor) break;
					cursor = nextCursor;
					if (res.rows.length < batchSize) break;
				}
			} else {
				const whereSql =
					params.sinceTimestamp && watermarkCol
						? `WHERE ${quotePgIdentifier(watermarkCol)} > $1`
						: "";
				const values = params.sinceTimestamp && watermarkCol ? [params.sinceTimestamp] : [];
				const declareSql = assertReadOnlySql(
					`DECLARE dente_ro_cursor NO SCROLL CURSOR FOR SELECT * FROM ${qualified} ${whereSql}`,
				);
				await client.query(declareSql, values);
				for (;;) {
					if (params.signal.aborted) break;
					const fetchSql = assertReadOnlySql(
						`FETCH ${batchSize} FROM dente_ro_cursor`,
					);
					const res = await client.query(fetchSql);
					if (res.rows.length === 0) break;

					const flatRows = res.rows.map((r) => toFlatRowRecord(r, colNames));
					yield {
						sourceKey: descriptor.sourceKey,
						startRowNumber,
						rows: flatRows,
					};
					startRowNumber += flatRows.length;
					if (res.rows.length < batchSize) break;
				}
				await client.query("CLOSE dente_ro_cursor");
			}

			await client.query("COMMIT");
		} finally {
			await client.end().catch((endErr: unknown) => {
				logger.debug(
					{ err: safeLogError(endErr) },
					"[postgresConnector] streamTable client.end() failed",
				);
			});
		}
	}

	async close(): Promise<void> {
		this.cachedTables = null;
	}
}
