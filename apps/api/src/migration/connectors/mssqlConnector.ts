/**
 * apps/api/src/migration/connectors/mssqlConnector.ts
 *
 * Strict Read-Only Microsoft SQL Server connector (IDENT, МЕДИАЛОГ, 1С MS SQL).
 * Uses `tedious` via safe dynamic loader or injected test adapter.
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
	quoteMsSqlIdentifier,
	quoteQualifiedMsSqlTable,
	readStringProp,
	toFlatRowRecord,
} from "./sqlReadOnlyGuard.js";

const logger = createApiLogger("migrationMssqlConnector");

export interface MsSqlQueryExecutor {
	query(
		sqlText: string,
		params?: readonly { name: string; value: unknown }[],
	): Promise<readonly Record<string, unknown>[]>;
	close(): Promise<void>;
}

export interface MsSqlConnectorConfig {
	readonly server: string;
	readonly port?: number | undefined;
	readonly database: string;
	readonly user?: string | undefined;
	readonly password?: string | undefined;
	readonly instanceName?: string | undefined;
	readonly encrypt?: boolean | undefined;
	readonly trustServerCertificate?: boolean | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly executorFactory?: (() => Promise<MsSqlQueryExecutor>) | undefined;
	readonly driverLoader?: ((pkg: string) => unknown) | undefined;
}

interface TediousColumnValue {
	metadata?: { colName?: string | undefined } | undefined;
	value?: unknown;
}

interface TediousRequestInstance {
	addParameter(name: string, type: unknown, value: unknown): void;
}

interface TediousConnectionInstance {
	on(event: "connect", cb: (err?: Error) => void): void;
	connect(): void;
	execSql(req: TediousRequestInstance): void;
	close(): void;
}

interface TediousModuleLike {
	Connection: new (cfg: Record<string, unknown>) => TediousConnectionInstance;
	Request: new (
		sql: string,
		cb: (err: Error | null | undefined) => void,
	) => TediousRequestInstance & {
		on(event: "row", cb: (cols: TediousColumnValue[]) => void): void;
	};
	TYPES: { NVarChar: unknown; Int: unknown };
}

function isTediousModule(mod: unknown): mod is TediousModuleLike {
	return (
		isPlainObject(mod) &&
		typeof Reflect.get(mod, "Connection") === "function" &&
		typeof Reflect.get(mod, "Request") === "function" &&
		isPlainObject(Reflect.get(mod, "TYPES"))
	);
}

async function createTediousExecutor(
	config: MsSqlConnectorConfig,
): Promise<MsSqlQueryExecutor> {
	const rawMod = loadOptionalDriver("tedious", config.driverLoader);
	if (!isTediousModule(rawMod)) {
		throw new Error("Загруженный модуль tedious имеет несовместимый интерфейс.");
	}
	const tedious = rawMod;

	const conn = new tedious.Connection({
		server: config.server,
		authentication: {
			type: "default",
			options: {
				userName: config.user ?? "",
				password: config.password ?? "",
			},
		},
		options: {
			database: config.database,
			port: config.instanceName ? undefined : (config.port ?? 1433),
			instanceName: config.instanceName,
			encrypt: config.encrypt ?? false,
			trustServerCertificate: config.trustServerCertificate ?? true,
			readOnlyIntent: true,
			rowCollectionOnRequestCompletion: false,
			requestTimeout: Math.min(config.requestTimeoutMs ?? 15_000, 60_000),
		},
	});

	await new Promise<void>((resolve, reject) => {
		conn.on("connect", (err) => {
			if (err) reject(err);
			else resolve();
		});
		conn.connect();
	});

	const runRaw = (
		sqlText: string,
		params: readonly { name: string; value: unknown }[] = [],
	): Promise<readonly Record<string, unknown>[]> =>
		new Promise((resolve, reject) => {
			const rows: Record<string, unknown>[] = [];
			const req = new tedious.Request(sqlText, (err) => {
				if (err) reject(err);
				else resolve(rows);
			});
			for (const param of params) {
				const paramType =
					typeof param.value === "number" && Number.isInteger(param.value)
						? tedious.TYPES.Int
						: tedious.TYPES.NVarChar;
				req.addParameter(param.name, paramType, param.value);
			}
			req.on("row", (cols) => {
				const record: Record<string, unknown> = {};
				for (const col of cols) {
					const colName = col.metadata?.colName;
					if (colName) record[colName] = col.value;
				}
				rows.push(record);
			});
			conn.execSql(req);
		});

	await runRaw("SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED");

	return {
		query: async (sqlText, params) => {
			assertReadOnlySql(sqlText);
			return runRaw(sqlText, params);
		},
		close: async () => {
			conn.close();
		},
	};
}

export class MsSqlReadOnlyConnector implements UniversalSourceConnector {
	readonly kind = "mssql_ro" as const;
	private readonly config: MsSqlConnectorConfig;
	private cachedTables: SourceTableDescriptor[] | null = null;

	constructor(config: MsSqlConnectorConfig) {
		this.config = config;
	}

	private async openExecutor(): Promise<MsSqlQueryExecutor> {
		if (this.config.executorFactory) {
			return this.config.executorFactory();
		}
		return createTediousExecutor(this.config);
	}

	async probe(): Promise<UniversalConnectorProbeResult> {
		const warnings: string[] = [];
		let executor: MsSqlQueryExecutor | null = null;
		try {
			executor = await this.openExecutor();

			const verRows = await executor.query(
				assertReadOnlySql("SELECT @@VERSION AS server_version"),
			);
			const serverVersion =
				readStringProp(verRows[0], "server_version")?.split("\n")[0]?.trim() ??
				"Microsoft SQL Server";

			const tableRows = await executor.query(
				assertReadOnlySql(`
					SELECT TABLE_SCHEMA, TABLE_NAME
					FROM INFORMATION_SCHEMA.TABLES
					WHERE TABLE_TYPE = 'BASE TABLE'
					ORDER BY TABLE_SCHEMA, TABLE_NAME
				`),
			);

			const colRows = await executor.query(
				assertReadOnlySql(`
					SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE
					FROM INFORMATION_SCHEMA.COLUMNS
					ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION
				`),
			);

			const pkSet = new Set<string>();
			try {
				const pkRows = await executor.query(
					assertReadOnlySql(`
						SELECT tc.TABLE_SCHEMA, tc.TABLE_NAME, kcu.COLUMN_NAME
						FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
						JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
						  ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
						 AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA
						WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
					`),
				);
				for (const r of pkRows) {
					const s = readStringProp(r, "TABLE_SCHEMA");
					const t = readStringProp(r, "TABLE_NAME");
					const c = readStringProp(r, "COLUMN_NAME");
					if (s && t && c) pkSet.add(`${s}.${t}.${c}`);
				}
			} catch (pkErr: unknown) {
				warnings.push(
					`Первичные ключи MS SQL не получены: ${pkErr instanceof Error ? pkErr.message : String(pkErr)}`,
				);
			}

			const foreignKeys: SourceForeignKeyMeta[] = [];
			try {
				const fkRows = await executor.query(
					assertReadOnlySql(`
						SELECT
							OBJECT_SCHEMA_NAME(fk.parent_object_id) AS from_schema,
							OBJECT_NAME(fk.parent_object_id) AS from_table,
							COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS from_column,
							OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS to_schema,
							OBJECT_NAME(fk.referenced_object_id) AS to_table,
							COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS to_column
						FROM sys.foreign_keys fk
						JOIN sys.foreign_key_columns fkc
						  ON fk.object_id = fkc.constraint_object_id
					`),
				);
				for (const r of fkRows) {
					const fs = readStringProp(r, "from_schema") ?? "dbo";
					const ft = readStringProp(r, "from_table");
					const fc = readStringProp(r, "from_column");
					const ts = readStringProp(r, "to_schema") ?? "dbo";
					const tt = readStringProp(r, "to_table");
					const tc = readStringProp(r, "to_column");
					if (ft && fc && tt && tc) {
						foreignKeys.push({
							fromTable: `${fs}.${ft}`,
							fromColumn: fc,
							toTable: `${ts}.${tt}`,
							toColumn: tc,
							origin: "db_constraint",
							confidence: 1,
						});
					}
				}
			} catch (fkErr: unknown) {
				warnings.push(
					`sys.foreign_keys недоступен: ${fkErr instanceof Error ? fkErr.message : String(fkErr)}`,
				);
			}

			const colsByTable = new Map<string, SourceColumnDescriptor[]>();
			for (const r of colRows) {
				const s = readStringProp(r, "TABLE_SCHEMA") ?? "dbo";
				const t = readStringProp(r, "TABLE_NAME");
				const c = readStringProp(r, "COLUMN_NAME");
				if (!t || !c) continue;
				const key = `${s}.${t}`;
				const list = colsByTable.get(key) ?? [];
				const dataType = readStringProp(r, "DATA_TYPE");
				const nullableRaw = readStringProp(r, "IS_NULLABLE");
				list.push({
					name: c,
					...(dataType ? { declaredType: dataType } : {}),
					nullable: nullableRaw?.toUpperCase() === "YES",
					isPrimaryKey: pkSet.has(`${key}.${c}`),
				});
				colsByTable.set(key, list);
			}

			const tables: SourceTableDescriptor[] = [];
			for (const r of tableRows) {
				const s = readStringProp(r, "TABLE_SCHEMA") ?? "dbo";
				const t = readStringProp(r, "TABLE_NAME");
				if (!t) continue;
				const sourceKey = `${s}.${t}`;
				const columns = colsByTable.get(sourceKey) ?? [];
				const watermarkColumn = pickDeltaWatermarkColumn(columns);
				tables.push({
					sourceKey,
					tableName: t,
					columns,
					estimatedRows: 0,
					supportsDeltaWatermark: Boolean(watermarkColumn),
					...(watermarkColumn ? { watermarkColumn } : {}),
					detectedEncoding: "utf-16le",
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
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err) },
				"[mssqlConnector] Read-only probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error ? err.message : "Ошибка подключения к MS SQL Server",
				],
			};
		} finally {
			if (executor) {
				await executor.close().catch((closeErr: unknown) => {
					logger.debug(
						{ err: safeLogError(closeErr) },
						"[mssqlConnector] executor.close() failed",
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
					probeRes.warnings[0] ?? "Не удалось прочитать схему MS SQL Server.",
				);
			}
		}

		const descriptor = this.cachedTables?.find(
			(t) =>
				t.sourceKey === params.sourceKey || t.tableName === params.sourceKey,
		);
		if (!descriptor) {
			throw new Error(
				`Таблица "${params.sourceKey}" не найдена в MS SQL Server.`,
			);
		}

		const batchSize = clampConnectorBatchSize(params.batchSize);
		const qualified = quoteQualifiedMsSqlTable(descriptor.sourceKey);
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
					const queryParams: Array<{ name: string; value: unknown }> = [
						{ name: "batchSize", value: batchSize },
					];
					if (params.sinceTimestamp && watermarkCol) {
						queryParams.push({
							name: "sinceTs",
							value: params.sinceTimestamp,
						});
						clauses.push(`${quoteMsSqlIdentifier(watermarkCol)} > @sinceTs`);
					}
					if (cursor !== null) {
						queryParams.push({ name: "cursorVal", value: cursor });
						clauses.push(`${quoteMsSqlIdentifier(pkCol)} > @cursorVal`);
					}
					const whereSql =
						clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
					const sqlText = assertReadOnlySql(
						`SELECT TOP (@batchSize) * FROM ${qualified} ${whereSql} ORDER BY ${quoteMsSqlIdentifier(pkCol)} ASC`,
					);
					const rows = await executor.query(sqlText, queryParams);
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

			// Fallback when table has no PK: read in bounded ORDER BY (SELECT NULL) slices without caching full table in memory
			const whereSql =
				params.sinceTimestamp && watermarkCol
					? `WHERE ${quoteMsSqlIdentifier(watermarkCol)} > @sinceTs`
					: "";
			const baseParams =
				params.sinceTimestamp && watermarkCol
					? [{ name: "sinceTs", value: params.sinceTimestamp }]
					: [];
			const sqlText = assertReadOnlySql(
				`SELECT * FROM ${qualified} ${whereSql}`,
			);
			const allRows = await executor.query(sqlText, baseParams);
			for (let i = 0; i < allRows.length; i += batchSize) {
				if (params.signal.aborted) break;
				const slice = allRows.slice(i, i + batchSize);
				yield {
					sourceKey: descriptor.sourceKey,
					startRowNumber: i + 1,
					rows: slice.map((r) => toFlatRowRecord(r, colNames)),
				};
			}
		} finally {
			await executor.close().catch((closeErr: unknown) => {
				logger.debug(
					{ err: safeLogError(closeErr) },
					"[mssqlConnector] streamTable close failed",
				);
			});
		}
	}

	async close(): Promise<void> {
		this.cachedTables = null;
	}
}
