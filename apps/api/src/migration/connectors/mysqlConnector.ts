/**
 * apps/api/src/migration/connectors/mysqlConnector.ts
 *
 * Strict Read-Only MySQL / MariaDB connector (DentalPRO MySQL dumps / On-Premise).
 * Uses `mysql2/promise` via safe dynamic loader or injected test adapter.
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
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	assertReadOnlySql,
	clampConnectorBatchSize,
	detectVendorHintFromTableNames,
	isPlainObject,
	loadOptionalDriver,
	pickDeltaWatermarkColumn,
	pickPrimaryKeyColumn,
	quoteMysqlIdentifier,
	quoteQualifiedMysqlTable,
	readStringProp,
	toFlatRowRecord,
} from "./sqlReadOnlyGuard.js";

const logger = createApiLogger("migrationMysqlConnector");

export interface MysqlQueryExecutor {
	query(
		sqlText: string,
		params?: readonly unknown[],
	): Promise<readonly Record<string, unknown>[]>;
	close(): Promise<void>;
}

export interface MysqlConnectorConfig {
	readonly host?: string | undefined;
	readonly port?: number | undefined;
	readonly database: string;
	readonly user: string;
	readonly password?: string | undefined;
	readonly connectTimeoutMs?: number | undefined;
	readonly executorFactory?: (() => Promise<MysqlQueryExecutor>) | undefined;
	readonly driverLoader?: ((pkg: string) => unknown) | undefined;
}

interface Mysql2PromiseConnectionLike {
	query(
		sql: string,
		params?: readonly unknown[],
	): Promise<[unknown, unknown]>;
	end(): Promise<void>;
}

interface Mysql2ModuleLike {
	createConnection(
		config: Record<string, unknown>,
	): Promise<Mysql2PromiseConnectionLike>;
}

function isMysql2PromiseModule(mod: unknown): mod is Mysql2ModuleLike {
	return (
		isPlainObject(mod) &&
		typeof Reflect.get(mod, "createConnection") === "function"
	);
}

async function createMysql2Executor(
	config: MysqlConnectorConfig,
): Promise<MysqlQueryExecutor> {
	const rawMod = loadOptionalDriver("mysql2/promise", config.driverLoader);
	if (!isMysql2PromiseModule(rawMod)) {
		throw new Error(
			"Загруженный модуль mysql2/promise имеет несовместимый интерфейс.",
		);
	}
	const conn = await rawMod.createConnection({
		host: config.host ?? "127.0.0.1",
		port: config.port ?? 3306,
		database: config.database,
		user: config.user,
		password: config.password ?? "",
		connectTimeout: Math.min(config.connectTimeoutMs ?? 5000, 15_000),
		charset: "utf8mb4",
	});

	await conn.query("SET SESSION TRANSACTION READ ONLY");
	await conn.query("START TRANSACTION READ ONLY");

	return {
		query: async (sqlText, params = []) => {
			assertReadOnlySql(sqlText);
			const [rows] = await conn.query(sqlText, params);
			return (Array.isArray(rows) ? rows : []).filter(
				(item): item is Record<string, unknown> => isPlainObject(item),
			);
		},
		close: async () => {
			await conn.query("COMMIT").catch((err: unknown) => {
				logger.debug(
					{ err: safeLogError(err) },
					"[mysqlConnector] COMMIT failed on close",
				);
			});
			await conn.end();
		},
	};
}

export class MysqlReadOnlyConnector implements UniversalSourceConnector {
	readonly kind = "mysql_ro" as const;
	private readonly config: MysqlConnectorConfig;
	private cachedTables: SourceTableDescriptor[] | null = null;

	constructor(config: MysqlConnectorConfig) {
		this.config = config;
	}

	private async openExecutor(): Promise<MysqlQueryExecutor> {
		if (this.config.executorFactory) {
			return this.config.executorFactory();
		}
		return createMysql2Executor(this.config);
	}

	async probe(): Promise<UniversalConnectorProbeResult> {
		const warnings: string[] = [];
		let executor: MysqlQueryExecutor | null = null;
		try {
			executor = await this.openExecutor();
			const verRows = await executor.query(
				assertReadOnlySql("SELECT VERSION() AS server_version"),
			);
			const serverVersion =
				readStringProp(verRows[0], "server_version") ?? "MySQL / MariaDB";

			const tableRows = await executor.query(
				assertReadOnlySql(`
					SELECT TABLE_SCHEMA, TABLE_NAME, COALESCE(TABLE_ROWS, 0) AS TABLE_ROWS
					FROM information_schema.TABLES
					WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
					ORDER BY TABLE_NAME
				`),
				[this.config.database],
			);

			const colRows = await executor.query(
				assertReadOnlySql(`
					SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY
					FROM information_schema.COLUMNS
					WHERE TABLE_SCHEMA = ?
					ORDER BY TABLE_NAME, ORDINAL_POSITION
				`),
				[this.config.database],
			);

			const fkRows = await executor.query(
				assertReadOnlySql(`
					SELECT
						TABLE_NAME AS FROM_TABLE,
						COLUMN_NAME AS FROM_COLUMN,
						REFERENCED_TABLE_NAME AS TO_TABLE,
						REFERENCED_COLUMN_NAME AS TO_COLUMN
					FROM information_schema.KEY_COLUMN_USAGE
					WHERE TABLE_SCHEMA = ?
					  AND REFERENCED_TABLE_NAME IS NOT NULL
				`),
				[this.config.database],
			);

			const colsByTable = new Map<string, SourceColumnDescriptor[]>();
			for (const r of colRows) {
				const tableName = readStringProp(r, "TABLE_NAME");
				const colName = readStringProp(r, "COLUMN_NAME");
				if (!tableName || !colName) continue;
				const list = colsByTable.get(tableName) ?? [];
				const dataType = readStringProp(r, "DATA_TYPE");
				const nullableRaw = readStringProp(r, "IS_NULLABLE");
				const colKey = readStringProp(r, "COLUMN_KEY");
				list.push({
					name: colName,
					...(dataType ? { declaredType: dataType } : {}),
					nullable: nullableRaw?.toUpperCase() === "YES",
					isPrimaryKey: colKey === "PRI",
				});
				colsByTable.set(tableName, list);
			}

			const tables: SourceTableDescriptor[] = [];
			for (const r of tableRows) {
				const tableName = readStringProp(r, "TABLE_NAME");
				if (!tableName) continue;
				const columns = colsByTable.get(tableName) ?? [];
				const watermarkColumn = pickDeltaWatermarkColumn(columns);
				const rawRows = isPlainObject(r) ? Reflect.get(r, "TABLE_ROWS") : 0;
				const est = Number(rawRows ?? 0);
				tables.push({
					sourceKey: `${this.config.database}.${tableName}`,
					tableName,
					columns,
					estimatedRows: est > 0 ? est : 0,
					supportsDeltaWatermark: Boolean(watermarkColumn),
					...(watermarkColumn ? { watermarkColumn } : {}),
					detectedEncoding: "utf8mb4",
				});
			}

			const foreignKeys: SourceForeignKeyMeta[] = [];
			for (const fk of fkRows) {
				const ft = readStringProp(fk, "FROM_TABLE");
				const fc = readStringProp(fk, "FROM_COLUMN");
				const tt = readStringProp(fk, "TO_TABLE");
				const tc = readStringProp(fk, "TO_COLUMN");
				if (ft && fc && tt && tc) {
					foreignKeys.push({
						fromTable: `${this.config.database}.${ft}`,
						fromColumn: fc,
						toTable: `${this.config.database}.${tt}`,
						toColumn: tc,
						origin: "db_constraint",
						confidence: 1,
					});
				}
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
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err) },
				"[mysqlConnector] Read-only probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error ? err.message : "Ошибка подключения к MySQL",
				],
			};
		} finally {
			if (executor) {
				await executor.close().catch((closeErr: unknown) => {
					logger.debug(
						{ err: safeLogError(closeErr) },
						"[mysqlConnector] executor.close() failed",
					);
				});
			}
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
					probeRes.warnings[0] ?? "Не удалось прочитать схему MySQL.",
				);
			}
		}

		const descriptor = this.cachedTables?.find(
			(t) =>
				t.sourceKey === params.sourceKey || t.tableName === params.sourceKey,
		);
		if (!descriptor) {
			throw new Error(
				`Таблица "${params.sourceKey}" не найдена в базе MySQL.`,
			);
		}

		const batchSize = clampConnectorBatchSize(params.batchSize);
		const qualified = quoteQualifiedMysqlTable(descriptor.sourceKey);
		const pkCol = pickPrimaryKeyColumn(descriptor.columns);
		const watermarkCol = descriptor.watermarkColumn;
		const colNames = descriptor.columns.map((c) => c.name);

		const executor = await this.openExecutor();
		try {
			let startRowNumber = 1;
			if (pkCol) {
				let cursor: string | null = params.sinceId ?? null;
				for (;;) {
					if (params.signal.aborted) break;
					const clauses: string[] = [];
					const values: unknown[] = [];
					if (params.sinceTimestamp && watermarkCol) {
						values.push(params.sinceTimestamp);
						clauses.push(`${quoteMysqlIdentifier(watermarkCol)} > ?`);
					}
					if (cursor !== null) {
						values.push(cursor);
						clauses.push(`${quoteMysqlIdentifier(pkCol)} > ?`);
					}
					values.push(batchSize);
					const whereSql =
						clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
					const sqlText = assertReadOnlySql(
						`SELECT * FROM ${qualified} ${whereSql} ORDER BY ${quoteMysqlIdentifier(pkCol)} ASC LIMIT ?`,
					);
					const rows = await executor.query(sqlText, values);
					if (rows.length === 0) break;

					const flatRows = rows.map((r) => toFlatRowRecord(r, colNames));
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
					if (rows.length < batchSize) break;
				}
				return;
			}

			const whereSql =
				params.sinceTimestamp && watermarkCol
					? `WHERE ${quoteMysqlIdentifier(watermarkCol)} > ?`
					: "";
			const queryParams =
				params.sinceTimestamp && watermarkCol ? [params.sinceTimestamp] : [];
			const sqlText = assertReadOnlySql(
				`SELECT * FROM ${qualified} ${whereSql}`,
			);
			const rows = await executor.query(sqlText, queryParams);
			for (let i = 0; i < rows.length; i += batchSize) {
				if (params.signal.aborted) break;
				yield {
					sourceKey: descriptor.sourceKey,
					startRowNumber: i + 1,
					rows: rows.slice(i, i + batchSize).map((r) => toFlatRowRecord(r, colNames)),
				};
			}
		} finally {
			await executor.close().catch((closeErr: unknown) => {
				logger.debug(
					{ err: safeLogError(closeErr) },
					"[mysqlConnector] streamTable close failed",
				);
			});
		}
	}

	async close(): Promise<void> {
		this.cachedTables = null;
	}
}
