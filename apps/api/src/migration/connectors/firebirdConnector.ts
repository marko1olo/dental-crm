/**
 * apps/api/src/migration/connectors/firebirdConnector.ts
 *
 * Strict Read-Only Firebird / InterBase connector (Инфодент, Dental4Windows, ArchiMed+).
 * Enforces CHARSET=WIN1251 (default) or UTF8, READ ONLY transaction isolation,
 * and dynamic system catalog introspection via RDB$RELATIONS / RDB$RELATION_FIELDS / RDB$REF_CONSTRAINTS.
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
	quoteFirebirdIdentifier,
	readStringProp,
	toFlatRowRecord,
} from "./sqlReadOnlyGuard.js";

const logger = createApiLogger("migrationFirebirdConnector");

export interface FirebirdQueryExecutor {
	query(
		sqlText: string,
		params?: readonly unknown[],
	): Promise<readonly Record<string, unknown>[]>;
	close(): Promise<void>;
}

export interface FirebirdConnectorConfig {
	readonly host?: string | undefined;
	readonly port?: number | undefined;
	readonly database: string;
	readonly user?: string | undefined;
	readonly password?: string | undefined;
	readonly charset?: "WIN1251" | "UTF8" | undefined;
	readonly executorFactory?: (() => Promise<FirebirdQueryExecutor>) | undefined;
	readonly driverLoader?: ((pkg: string) => unknown) | undefined;
}

interface NodeFirebirdDbLike {
	transaction(
		isolation: unknown,
		cb: (err: Error | null, tx: NodeFirebirdTxLike) => void,
	): void;
	detach(cb?: () => void): void;
}

interface NodeFirebirdTxLike {
	query(
		sql: string,
		params: readonly unknown[],
		cb: (err: Error | null, result: unknown[]) => void,
	): void;
	commit(cb: (err?: Error | null) => void): void;
	rollback(cb?: () => void): void;
}

interface NodeFirebirdModuleLike {
	ISOLATION_READ_COMMITTED_READ_ONLY?: unknown;
	ISOLATION_READ_COMMITTED: unknown;
	attach(
		options: Record<string, unknown>,
		cb: (err: Error | null, db: NodeFirebirdDbLike) => void,
	): void;
}

function isNodeFirebirdModule(mod: unknown): mod is NodeFirebirdModuleLike {
	return (
		isPlainObject(mod) && typeof Reflect.get(mod, "attach") === "function"
	);
}

async function createNodeFirebirdExecutor(
	config: FirebirdConnectorConfig,
): Promise<FirebirdQueryExecutor> {
	const rawMod = loadOptionalDriver("node-firebird", config.driverLoader);
	if (!isNodeFirebirdModule(rawMod)) {
		throw new Error(
			"Загруженный модуль node-firebird имеет несовместимый интерфейс.",
		);
	}
	const fb = rawMod;
	const db = await new Promise<NodeFirebirdDbLike>((resolve, reject) => {
		fb.attach(
			{
				host: config.host ?? "127.0.0.1",
				port: config.port ?? 3050,
				database: config.database,
				user: config.user ?? "SYSDBA",
				password: config.password ?? "",
				charset: config.charset ?? "WIN1251",
				lowercase_keys: false,
			},
			(err, attached) => {
				if (err) reject(err);
				else resolve(attached);
			},
		);
	});

	const isolation =
		fb.ISOLATION_READ_COMMITTED_READ_ONLY ?? fb.ISOLATION_READ_COMMITTED;

	return {
		query: async (sqlText, params = []) => {
			assertReadOnlySql(sqlText);
			return new Promise((resolve, reject) => {
				db.transaction(isolation, (txErr, tx) => {
					if (txErr) {
						reject(txErr);
						return;
					}
					tx.query(sqlText, [...params], (qErr, result) => {
						if (qErr) {
							tx.rollback(() => reject(qErr));
							return;
						}
						tx.commit((cErr) => {
							if (cErr) reject(cErr);
							else {
								const records = (Array.isArray(result) ? result : []).filter(
									(item): item is Record<string, unknown> => isPlainObject(item),
								);
								resolve(records);
							}
						});
					});
				});
			});
		},
		close: async () => {
			await new Promise<void>((resolve) => {
				db.detach(() => resolve());
			});
		},
	};
}

export class FirebirdReadOnlyConnector implements UniversalSourceConnector {
	readonly kind = "firebird_ro" as const;
	private readonly config: FirebirdConnectorConfig;
	private cachedTables: SourceTableDescriptor[] | null = null;

	constructor(config: FirebirdConnectorConfig) {
		this.config = config;
	}

	private async openExecutor(): Promise<FirebirdQueryExecutor> {
		if (this.config.executorFactory) {
			return this.config.executorFactory();
		}
		return createNodeFirebirdExecutor(this.config);
	}

	async probe(): Promise<UniversalConnectorProbeResult> {
		const warnings: string[] = [];
		let executor: FirebirdQueryExecutor | null = null;
		try {
			executor = await this.openExecutor();
			const charset = this.config.charset ?? "WIN1251";

			const relSql = assertReadOnlySql(`
				SELECT TRIM(RDB$RELATION_NAME) AS RELATION_NAME
				FROM RDB$RELATIONS
				WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0
				  AND RDB$VIEW_BLR IS NULL
				ORDER BY RDB$RELATION_NAME
			`);
			const relRows = await executor.query(relSql);

			const fieldSql = assertReadOnlySql(`
				SELECT
					TRIM(rf.RDB$RELATION_NAME) AS RELATION_NAME,
					TRIM(rf.RDB$FIELD_NAME) AS FIELD_NAME,
					rf.RDB$NULL_FLAG AS NULL_FLAG,
					f.RDB$FIELD_TYPE AS FIELD_TYPE
				FROM RDB$RELATION_FIELDS rf
				JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = rf.RDB$FIELD_SOURCE
				JOIN RDB$RELATIONS r ON r.RDB$RELATION_NAME = rf.RDB$RELATION_NAME
				WHERE COALESCE(r.RDB$SYSTEM_FLAG, 0) = 0
				  AND r.RDB$VIEW_BLR IS NULL
				ORDER BY rf.RDB$RELATION_NAME, rf.RDB$FIELD_POSITION
			`);
			const fieldRows = await executor.query(fieldSql);

			const pkSet = new Set<string>();
			try {
				const pkSql = assertReadOnlySql(`
					SELECT
						TRIM(rc.RDB$RELATION_NAME) AS RELATION_NAME,
						TRIM(iseg.RDB$FIELD_NAME) AS FIELD_NAME
					FROM RDB$RELATION_CONSTRAINTS rc
					JOIN RDB$INDEX_SEGMENTS iseg ON iseg.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
					WHERE rc.RDB$CONSTRAINT_TYPE = 'PRIMARY KEY'
				`);
				const pkRows = await executor.query(pkSql);
				for (const row of pkRows) {
					const t = readStringProp(row, "RELATION_NAME")?.trim();
					const c = readStringProp(row, "FIELD_NAME")?.trim();
					if (t && c) pkSet.add(`${t}.${c}`);
				}
			} catch (pkErr: unknown) {
				warnings.push(
					`Первичные ключи Firebird не получены: ${pkErr instanceof Error ? pkErr.message : String(pkErr)}`,
				);
			}

			const foreignKeys: SourceForeignKeyMeta[] = [];
			try {
				const fkSql = assertReadOnlySql(`
					SELECT
						TRIM(rc1.RDB$RELATION_NAME) AS FROM_TABLE,
						TRIM(iseg1.RDB$FIELD_NAME) AS FROM_COLUMN,
						TRIM(rc2.RDB$RELATION_NAME) AS TO_TABLE,
						TRIM(iseg2.RDB$FIELD_NAME) AS TO_COLUMN
					FROM RDB$REF_CONSTRAINTS refc
					JOIN RDB$RELATION_CONSTRAINTS rc1 ON rc1.RDB$CONSTRAINT_NAME = refc.RDB$CONSTRAINT_NAME
					JOIN RDB$RELATION_CONSTRAINTS rc2 ON rc2.RDB$CONSTRAINT_NAME = refc.RDB$CONST_NAME_UQ
					JOIN RDB$INDEX_SEGMENTS iseg1 ON iseg1.RDB$INDEX_NAME = rc1.RDB$INDEX_NAME
					JOIN RDB$INDEX_SEGMENTS iseg2 ON iseg2.RDB$INDEX_NAME = rc2.RDB$INDEX_NAME
						AND iseg1.RDB$FIELD_POSITION = iseg2.RDB$FIELD_POSITION
				`);
				const fkRows = await executor.query(fkSql);
				for (const r of fkRows) {
					const ft = readStringProp(r, "FROM_TABLE")?.trim();
					const fc = readStringProp(r, "FROM_COLUMN")?.trim();
					const tt = readStringProp(r, "TO_TABLE")?.trim();
					const tc = readStringProp(r, "TO_COLUMN")?.trim();
					if (ft && fc && tt && tc) {
						foreignKeys.push({
							fromTable: ft,
							fromColumn: fc,
							toTable: tt,
							toColumn: tc,
							origin: "db_constraint",
							confidence: 1,
						});
					}
				}
			} catch (fkErr: unknown) {
				warnings.push(
					`RDB$REF_CONSTRAINTS недоступен: ${fkErr instanceof Error ? fkErr.message : String(fkErr)}`,
				);
			}

			const colsByTable = new Map<string, SourceColumnDescriptor[]>();
			for (const r of fieldRows) {
				const tableName = readStringProp(r, "RELATION_NAME")?.trim();
				const fieldName = readStringProp(r, "FIELD_NAME")?.trim();
				if (!tableName || !fieldName) continue;
				const list = colsByTable.get(tableName) ?? [];
				const nullFlag = isPlainObject(r) ? Reflect.get(r, "NULL_FLAG") : null;
				const fieldType = isPlainObject(r) ? Reflect.get(r, "FIELD_TYPE") : null;
				list.push({
					name: fieldName,
					...(fieldType !== null && fieldType !== undefined
						? { declaredType: `FB_TYPE_${String(fieldType)}` }
						: {}),
					nullable: Number(nullFlag ?? 0) === 0,
					isPrimaryKey: pkSet.has(`${tableName}.${fieldName}`),
				});
				colsByTable.set(tableName, list);
			}

			const tables: SourceTableDescriptor[] = [];
			for (const r of relRows) {
				const tableName = readStringProp(r, "RELATION_NAME")?.trim();
				if (!tableName) continue;
				const columns = colsByTable.get(tableName) ?? [];
				const watermarkColumn = pickDeltaWatermarkColumn(columns);
				tables.push({
					sourceKey: tableName,
					tableName,
					columns,
					estimatedRows: 0,
					supportsDeltaWatermark: Boolean(watermarkColumn),
					...(watermarkColumn ? { watermarkColumn } : {}),
					detectedEncoding: charset,
				});
			}

			this.cachedTables = tables;
			const vendorHint = detectVendorHintFromTableNames(
				tables.map((t) => t.tableName),
			);
			return {
				ok: true,
				...(vendorHint ? { vendorHint } : {}),
				serverVersion: `Firebird (${charset})`,
				tables,
				foreignKeys,
				warnings,
			};
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err) },
				"[firebirdConnector] Read-only probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error ? err.message : "Ошибка подключения к Firebird",
				],
			};
		} finally {
			if (executor) {
				await executor.close().catch((closeErr: unknown) => {
					logger.debug(
						{ err: safeLogError(closeErr) },
						"[firebirdConnector] executor.close() failed",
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
					probeRes.warnings[0] ?? "Не удалось прочитать каталог Firebird.",
				);
			}
		}

		const descriptor = this.cachedTables?.find(
			(t) =>
				t.sourceKey === params.sourceKey || t.tableName === params.sourceKey,
		);
		if (!descriptor) {
			throw new Error(
				`Таблица "${params.sourceKey}" не найдена в базе Firebird.`,
			);
		}

		const batchSize = clampConnectorBatchSize(params.batchSize);
		const quotedTable = quoteFirebirdIdentifier(descriptor.tableName);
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
					const values: unknown[] = [batchSize];
					if (params.sinceTimestamp && watermarkCol) {
						values.push(params.sinceTimestamp);
						clauses.push(`${quoteFirebirdIdentifier(watermarkCol)} > ?`);
					}
					if (cursor !== null) {
						values.push(cursor);
						clauses.push(`${quoteFirebirdIdentifier(pkCol)} > ?`);
					}
					const whereSql =
						clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
					const sqlText = assertReadOnlySql(
						`SELECT FIRST ? * FROM ${quotedTable} ${whereSql} ORDER BY ${quoteFirebirdIdentifier(pkCol)} ASC`,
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
					? `WHERE ${quoteFirebirdIdentifier(watermarkCol)} > ?`
					: "";
			const queryParams =
				params.sinceTimestamp && watermarkCol ? [params.sinceTimestamp] : [];
			const sqlText = assertReadOnlySql(
				`SELECT * FROM ${quotedTable} ${whereSql}`,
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
					"[firebirdConnector] streamTable close failed",
				);
			});
		}
	}

	async close(): Promise<void> {
		this.cachedTables = null;
	}
}
