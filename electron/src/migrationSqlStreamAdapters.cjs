"use strict";

/**
 * DENTE Dental CRM — Electron Read-Only SQL Streaming Adapters (Wave M8-1, MIG-GAP-1)
 *
 * Implements strict READ ONLY schema probing and bounded-batch keyset/cursor streaming
 * (batchSize <= 250, AbortSignal, zero full-table RAM buffering, guaranteed close() in finally,
 * zero password leakage in errors/logs) for:
 * - mssql_ro    (tedious)
 * - firebird_ro (node-firebird, CHARSET=WIN1251 by default)
 * - mysql_ro    (mysql2/promise)
 * - postgres_ro (pg)
 */

const { createDesktopLogger } = require("./desktopLogger.cjs");
const {
	assertReadOnlySql,
	clampBatchSize,
	coerceCursorValue,
	detectVendorHintFromTables,
	isIntegerDeclaredType,
	isUuidDeclaredType,
	listPrimaryKeyColumns,
	normalizeRowObject,
	pickPrimaryKeyColumn,
	pickWatermarkColumn,
	probePostgresReadOnly,
	quoteIdentAnsi,
	quoteIdentMsSql,
	quoteIdentMysql,
	scrubSecret,
	streamSqliteKeyset,
	tryLoadOptionalModule,
} = require("./migrationDbProbeHelpers.cjs");

const logger = createDesktopLogger("MigrationSqlStreamAdapters");

function createAbortError() {
	const err = new Error("Выгрузка отменена.");
	err.name = "AbortError";
	return err;
}

function throwIfAborted(signal) {
	if (signal?.aborted) {
		throw createAbortError();
	}
}

function quoteQualified(sourceKey, quoteFn) {
	const parts = String(sourceKey || "")
		.split(".")
		.map((s) => s.trim())
		.filter(Boolean);
	if (parts.length === 2) {
		return `${quoteFn(parts[0])}.${quoteFn(parts[1])}`;
	}
	return quoteFn(String(sourceKey || "").trim());
}

function splitMsSqlServerInstance(rawServer, explicitInstanceName) {
	const serverText = String(rawServer || "127.0.0.1").trim();
	if (/^\(localdb\)\\/i.test(serverText)) {
		return { isLocalDb: true, server: serverText, instanceName: undefined };
	}
	if (explicitInstanceName) {
		return { isLocalDb: false, server: serverText, instanceName: String(explicitInstanceName).trim() };
	}
	const slashIdx = serverText.indexOf("\\");
	if (slashIdx > 0) {
		return {
			isLocalDb: false,
			server: serverText.slice(0, slashIdx).trim(),
			instanceName: serverText.slice(slashIdx + 1).trim() || undefined,
		};
	}
	return { isLocalDb: false, server: serverText, instanceName: undefined };
}

function resolveMysql2Promise(driverOverrides, moduleSearchPaths) {
	if (driverOverrides && Object.prototype.hasOwnProperty.call(driverOverrides, "mysql2/promise")) {
		const mod = driverOverrides["mysql2/promise"];
		if (!mod) return { ok: false, error: "Модуль драйвера 'mysql2' не установлен." };
		return { ok: true, mod };
	}
	if (driverOverrides && Object.prototype.hasOwnProperty.call(driverOverrides, "mysql2")) {
		const mod = driverOverrides.mysql2;
		if (!mod) return { ok: false, error: "Модуль драйвера 'mysql2' не установлен." };
		if (typeof mod.createConnection === "function") return { ok: true, mod };
		if (mod.promise && typeof mod.promise.createConnection === "function") return { ok: true, mod: mod.promise };
		if (typeof mod.promise === "function") return { ok: true, mod: mod.promise() };
	}
	return tryLoadOptionalModule("mysql2/promise", driverOverrides, moduleSearchPaths);
}

// ---------------------------------------------------------------------------
// MS SQL Server (tedious)
// ---------------------------------------------------------------------------

function resolveTediousParamType(types, value, declaredType) {
	const decl = String(declaredType || "").toLowerCase();
	if (value instanceof Date && types.DateTime2) return types.DateTime2;
	if (typeof value === "number" && Number.isInteger(value)) {
		if (decl.includes("bigint") && types.BigInt) return types.BigInt;
		if (value >= -2147483648 && value <= 2147483647 && types.Int) return types.Int;
		if (types.BigInt) return types.BigInt;
	}
	if (typeof value === "bigint" && types.BigInt) return types.BigInt;
	if (decl.includes("uniqueidentifier") && types.UniqueIdentifier) return types.UniqueIdentifier;
	return types.NVarChar;
}

async function openTediousExecutor(params, deps = {}) {
	if (deps.mssqlExecutorFactory) {
		return await deps.mssqlExecutorFactory(params);
	}
	const loaded = tryLoadOptionalModule("tedious", deps.driverOverrides, deps.moduleSearchPaths);
	if (!loaded.ok) {
		const err = new Error(`${loaded.error} Установите пакет tedious или используйте CSV/XLSX выгрузку.`);
		err.missingDriver = "tedious";
		throw err;
	}
	const tedious = loaded.mod;
	if (typeof tedious?.Connection !== "function" || typeof tedious?.Request !== "function" || !tedious?.TYPES) {
		throw new Error("Загруженный модуль tedious имеет несовместимый интерфейс.");
	}

	const target = splitMsSqlServerInstance(params.server || params.host, params.instanceName);
	if (target.isLocalDb) {
		throw new Error("Прямое подключение tedious к (localdb) недоступно. Используйте restoreBakLocalDb или TCP-подключение к MS SQL Server.");
	}
	const timeoutMs = Math.min(Math.max(200, Number(params.requestTimeoutMs || params.timeoutMs || 8000)), 60_000);
	const conn = new tedious.Connection({
		server: target.server,
		authentication: {
			type: "default",
			options: {
				userName: params.user || "",
				password: params.password || "",
			},
		},
		options: {
			database: params.database || "master",
			port: target.instanceName ? undefined : Number(params.port || 1433),
			instanceName: target.instanceName,
			encrypt: params.encrypt === true,
			trustServerCertificate: params.trustServerCertificate !== false,
			readOnlyIntent: true,
			rowCollectionOnRequestCompletion: false,
			connectTimeout: Math.min(timeoutMs, 8000),
			requestTimeout: timeoutMs,
		},
	});

	conn.on?.("error", (sockErr) => {
		logger.debug("MS SQL socket error", { error: scrubSecret(sockErr, params.password) });
	});

	const onAbort = () => {
		try {
			conn.cancel?.();
		} catch (cancelErr) {
			logger.debug("MS SQL cancel on abort failed", { error: scrubSecret(cancelErr, params.password) });
		}
		try {
			conn.close?.();
		} catch (closeErr) {
			logger.debug("MS SQL close on abort failed", { error: scrubSecret(closeErr, params.password) });
		}
	};
	if (params.signal) {
		if (params.signal.aborted) {
			onAbort();
			throw createAbortError();
		}
		params.signal.addEventListener("abort", onAbort, { once: true });
	}

	try {
		await new Promise((resolve, reject) => {
			let settled = false;
			const done = (err) => {
				if (settled) return;
				settled = true;
				if (err) reject(new Error(scrubSecret(err, params.password)));
				else resolve();
			};
			conn.on("connect", done);
			conn.on?.("error", done);
			conn.connect();
		});
	} catch (err) {
		params.signal?.removeEventListener("abort", onAbort);
		try {
			conn.close?.();
		} catch (closeErr) {
			logger.debug("MS SQL close after connect failure", { error: scrubSecret(closeErr, params.password) });
		}
		throw err;
	}

	const runRaw = (sqlText, queryParams = []) =>
		new Promise((resolve, reject) => {
			const rows = [];
			const req = new tedious.Request(sqlText, (err) => {
				if (err) reject(new Error(scrubSecret(err, params.password)));
				else resolve(rows);
			});
			for (const param of queryParams) {
				req.addParameter(
					param.name,
					resolveTediousParamType(tedious.TYPES, param.value, param.declaredType),
					param.value,
				);
			}
			req.on("row", (cols) => {
				const rec = {};
				for (const col of cols || []) {
					const colName = col?.metadata?.colName;
					if (colName) rec[colName] = col.value;
				}
				rows.push(rec);
			});
			conn.execSql(req);
		});

	try {
		await runRaw("SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED");
	} catch (isoErr) {
		logger.debug("MS SQL READ UNCOMMITTED setup skipped", { error: scrubSecret(isoErr, params.password) });
	}

	return {
		supportsUniqueIdentifier: Boolean(tedious.TYPES.UniqueIdentifier),
		query: async (sqlText, queryParams = []) => {
			throwIfAborted(params.signal);
			assertReadOnlySql(sqlText);
			return await runRaw(sqlText, queryParams);
		},
		close: async () => {
			params.signal?.removeEventListener("abort", onAbort);
			try {
				conn.close?.();
			} catch (closeErr) {
				logger.debug("MS SQL close failed", { error: scrubSecret(closeErr, params.password) });
			}
		},
	};
}

async function probeMsSqlWithExecutor(executor, password) {
	const warnings = [];
	const verSql = "SELECT @@VERSION AS server_version";
	assertReadOnlySql(verSql);
	const verRows = await executor.query(verSql);
	const serverVersion = String(verRows[0]?.server_version || "Microsoft SQL Server").split("\n")[0].trim();

	const tablesSql = "SELECT TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_SCHEMA, TABLE_NAME";
	assertReadOnlySql(tablesSql);
	const tableRows = await executor.query(tablesSql);

	const colsSql = "SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION";
	assertReadOnlySql(colsSql);
	const colRows = await executor.query(colsSql);

	const pkSet = new Set();
	try {
		const pkSql = `
			SELECT tc.TABLE_SCHEMA, tc.TABLE_NAME, kcu.COLUMN_NAME
			FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
			JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
			  ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
			 AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA
			WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
		`;
		assertReadOnlySql(pkSql);
		const pkRows = await executor.query(pkSql);
		for (const r of pkRows) {
			if (r.TABLE_SCHEMA && r.TABLE_NAME && r.COLUMN_NAME) {
				pkSet.add(`${r.TABLE_SCHEMA}.${r.TABLE_NAME}.${r.COLUMN_NAME}`);
			}
		}
	} catch (pkErr) {
		warnings.push(`Первичные ключи MS SQL не получены: ${scrubSecret(pkErr, password)}`);
	}

	const estByTable = new Map();
	try {
		const estSql = `
			SELECT s.name AS TABLE_SCHEMA, t.name AS TABLE_NAME, SUM(p.rows) AS ROW_COUNT
			FROM sys.tables t
			JOIN sys.schemas s ON s.schema_id = t.schema_id
			JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
			GROUP BY s.name, t.name
		`;
		assertReadOnlySql(estSql);
		const estRows = await executor.query(estSql);
		for (const r of estRows) {
			const cnt = Number(r.ROW_COUNT ?? 0);
			if (r.TABLE_SCHEMA && r.TABLE_NAME && Number.isFinite(cnt) && cnt > 0) {
				estByTable.set(`${r.TABLE_SCHEMA}.${r.TABLE_NAME}`, Math.floor(cnt));
			}
		}
	} catch (estErr) {
		warnings.push(`Оценка числа строк MS SQL недоступна: ${scrubSecret(estErr, password)}`);
	}

	const foreignKeys = [];
	try {
		const fkSql = `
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
		`;
		assertReadOnlySql(fkSql);
		const fkRows = await executor.query(fkSql);
		for (const r of fkRows) {
			if (r.from_table && r.from_column && r.to_table && r.to_column) {
				foreignKeys.push({
					fromTable: `${r.from_schema || "dbo"}.${r.from_table}`,
					fromColumn: String(r.from_column),
					toTable: `${r.to_schema || "dbo"}.${r.to_table}`,
					toColumn: String(r.to_column),
					origin: "db_constraint",
					confidence: 1,
				});
			}
		}
	} catch (fkErr) {
		warnings.push(`Внешние ключи MS SQL недоступны: ${scrubSecret(fkErr, password)}`);
	}

	const colsByTable = new Map();
	for (const r of colRows) {
		const schemaName = r.TABLE_SCHEMA || "dbo";
		const tableName = r.TABLE_NAME;
		const colName = r.COLUMN_NAME;
		if (!tableName || !colName) continue;
		const key = `${schemaName}.${tableName}`;
		const arr = colsByTable.get(key) || [];
		arr.push({
			name: String(colName),
			declaredType: r.DATA_TYPE ? String(r.DATA_TYPE) : undefined,
			nullable: String(r.IS_NULLABLE || "").toUpperCase() === "YES",
			isPrimaryKey: pkSet.has(`${key}.${colName}`),
		});
		colsByTable.set(key, arr);
	}

	const tables = [];
	for (const r of tableRows) {
		const schemaName = r.TABLE_SCHEMA || "dbo";
		const tableName = r.TABLE_NAME;
		if (!tableName) continue;
		const sourceKey = `${schemaName}.${tableName}`;
		const columns = colsByTable.get(sourceKey) || [];
		const watermarkColumn = pickWatermarkColumn(columns);
		tables.push({
			sourceKey,
			tableName: String(tableName),
			columns,
			estimatedRows: estByTable.get(sourceKey) || 0,
			supportsDeltaWatermark: Boolean(watermarkColumn),
			...(watermarkColumn ? { watermarkColumn } : {}),
			detectedEncoding: "utf-16le",
		});
	}

	return {
		ok: true,
		connectorKind: "mssql_ro",
		readOnlyVerified: true,
		vendorHint: detectVendorHintFromTables(tables.map((t) => t.tableName)),
		serverVersion,
		tables,
		foreignKeys,
		warnings,
	};
}

async function probeMsSqlReadOnly(params = {}, deps = {}) {
	let executor = null;
	try {
		executor = await openTediousExecutor(params, deps);
		return await probeMsSqlWithExecutor(executor, params.password);
	} catch (err) {
		return {
			ok: false,
			connectorKind: "mssql_ro",
			readOnlyVerified: true,
			...(err?.missingDriver ? { missingDriver: err.missingDriver } : {}),
			error: scrubSecret(err, params.password),
			tables: [],
			foreignKeys: [],
			warnings: [],
		};
	} finally {
		if (executor) {
			await executor.close().catch((closeErr) => {
				logger.debug("MS SQL probe close failed", { error: scrubSecret(closeErr, params.password) });
			});
		}
	}
}

async function* streamMsSqlKeyset(params = {}, deps = {}) {
	throwIfAborted(params.signal);
	const batchSize = clampBatchSize(params.batchSize);
	const targetKey = String(params.sourceKey || params.tableName || "").trim();
	const executor = await openTediousExecutor(params, deps);
	try {
		const probe = await probeMsSqlWithExecutor(executor, params.password);
		const descriptor = probe.tables.find((t) => t.sourceKey === targetKey || t.tableName === targetKey);
		if (!descriptor) {
			throw new Error(`Таблица '${targetKey}' не найдена в MS SQL Server.`);
		}
		const qualified = quoteQualified(descriptor.sourceKey, quoteIdentMsSql);
		const pkCol = pickPrimaryKeyColumn(descriptor.columns);
		const compositePks = listPrimaryKeyColumns(descriptor.columns);
		const canUseUuidKeyset = !pkCol || !isUuidDeclaredType(pkCol.declaredType) || executor.supportsUniqueIdentifier !== false;
		const watermarkCol = descriptor.watermarkColumn;
		const colNames = descriptor.columns.map((c) => c.name);
		let startRowNumber = 1;

		if (pkCol && canUseUuidKeyset) {
			let cursor = params.sinceId !== undefined && params.sinceId !== null
				? coerceCursorValue(params.sinceId, pkCol)
				: null;
			for (;;) {
				throwIfAborted(params.signal);
				const clauses = [];
				const queryParams = [{ name: "batchSize", value: batchSize, declaredType: "int" }];
				if (params.sinceTimestamp && watermarkCol) {
					queryParams.push({ name: "sinceTs", value: params.sinceTimestamp, declaredType: "nvarchar" });
					clauses.push(`${quoteIdentMsSql(watermarkCol)} > @sinceTs`);
				}
				if (cursor !== null) {
					queryParams.push({ name: "cursorVal", value: cursor, declaredType: pkCol.declaredType });
					clauses.push(`${quoteIdentMsSql(pkCol.name)} > @cursorVal`);
				}
				const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
				const sqlText = `SELECT TOP (@batchSize) * FROM ${qualified} ${whereSql} ORDER BY ${quoteIdentMsSql(pkCol.name)} ASC`;
				assertReadOnlySql(sqlText);
				const rows = await executor.query(sqlText, queryParams);
				if (rows.length === 0) break;

				const lastRaw = rows[rows.length - 1]?.[pkCol.name];
				yield {
					sourceKey: descriptor.sourceKey,
					startRowNumber,
					rows: rows.map((r) => normalizeRowObject(r, colNames)),
				};
				startRowNumber += rows.length;
				if (lastRaw === null || lastRaw === undefined || lastRaw === cursor) break;
				cursor = coerceCursorValue(lastRaw, pkCol);
				if (rows.length < batchSize) break;
			}
			return;
		}

		// Deterministic bounded OFFSET/FETCH for composite PK, UUID without UniqueIdentifier type, or PK-less tables
		const orderCols = compositePks.length > 0 ? compositePks : pkCol ? [pkCol] : [];
		const orderBySql = orderCols.length > 0
			? orderCols.map((c) => `${quoteIdentMsSql(c.name)} ASC`).join(", ")
			: "(SELECT NULL)";
		let offset = 0;
		for (;;) {
			throwIfAborted(params.signal);
			const queryParams = [
				{ name: "offsetRows", value: offset, declaredType: "int" },
				{ name: "batchSize", value: batchSize, declaredType: "int" },
			];
			let whereSql = "";
			if (params.sinceTimestamp && watermarkCol) {
				queryParams.push({ name: "sinceTs", value: params.sinceTimestamp, declaredType: "nvarchar" });
				whereSql = `WHERE ${quoteIdentMsSql(watermarkCol)} > @sinceTs`;
			}
			const sqlText = `SELECT * FROM ${qualified} ${whereSql} ORDER BY ${orderBySql} OFFSET @offsetRows ROWS FETCH NEXT @batchSize ROWS ONLY`;
			assertReadOnlySql(sqlText);
			const rows = await executor.query(sqlText, queryParams);
			if (rows.length === 0) break;
			yield {
				sourceKey: descriptor.sourceKey,
				startRowNumber,
				rows: rows.map((r) => normalizeRowObject(r, colNames)),
			};
			startRowNumber += rows.length;
			offset += rows.length;
			if (rows.length < batchSize) break;
		}
	} finally {
		await executor.close().catch((closeErr) => {
			logger.debug("MS SQL stream close failed", { error: scrubSecret(closeErr, params.password) });
		});
	}
}

// ---------------------------------------------------------------------------
// Firebird / InterBase (node-firebird, default CHARSET=WIN1251)
// ---------------------------------------------------------------------------

async function openFirebirdExecutor(params, deps = {}) {
	if (deps.firebirdExecutorFactory) {
		return await deps.firebirdExecutorFactory(params);
	}
	const loaded = tryLoadOptionalModule("node-firebird", deps.driverOverrides, deps.moduleSearchPaths);
	if (!loaded.ok) {
		const err = new Error(`${loaded.error} Установите пакет node-firebird или используйте выгрузку CSV/XLSX.`);
		err.missingDriver = "node-firebird";
		throw err;
	}
	const fb = loaded.mod;
	if (typeof fb?.attach !== "function") {
		throw new Error("Загруженный модуль node-firebird имеет несовместимый интерфейс.");
	}
	const charset = params.charset || "WIN1251";
	const db = await new Promise((resolve, reject) => {
		fb.attach(
			{
				host: params.host || "127.0.0.1",
				port: Number(params.port || 3050),
				database: params.database || params.filePath || "",
				user: params.user || "SYSDBA",
				password: params.password || "",
				charset,
				lowercase_keys: false,
			},
			(err, attached) => {
				if (err) reject(new Error(scrubSecret(err, params.password)));
				else resolve(attached);
			},
		);
	});
	const isolation = fb.ISOLATION_READ_COMMITTED_READ_ONLY ?? fb.ISOLATION_READ_COMMITTED;

	return {
		charset,
		query: async (sqlText, queryParams = []) => {
			throwIfAborted(params.signal);
			assertReadOnlySql(sqlText);
			return await new Promise((resolve, reject) => {
				db.transaction(isolation, (txErr, tx) => {
					if (txErr) {
						reject(new Error(scrubSecret(txErr, params.password)));
						return;
					}
					tx.query(sqlText, [...queryParams], (qErr, result) => {
						if (qErr) {
							tx.rollback(() => reject(new Error(scrubSecret(qErr, params.password))));
							return;
						}
						tx.commit((cErr) => {
							if (cErr) reject(new Error(scrubSecret(cErr, params.password)));
							else resolve(Array.isArray(result) ? result : []);
						});
					});
				});
			});
		},
		close: async () => {
			await new Promise((resolve) => {
				db.detach(() => resolve());
			});
		},
	};
}

async function probeFirebirdWithExecutor(executor, charset, password) {
	const warnings = [];
	const relSql = "SELECT TRIM(RDB$RELATION_NAME) AS RELATION_NAME FROM RDB$RELATIONS WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0 AND RDB$VIEW_BLR IS NULL ORDER BY RDB$RELATION_NAME";
	assertReadOnlySql(relSql);
	const relRows = await executor.query(relSql);

	const fieldSql = `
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
	`;
	assertReadOnlySql(fieldSql);
	const fieldRows = await executor.query(fieldSql);

	const pkSet = new Set();
	try {
		const pkSql = `
			SELECT TRIM(rc.RDB$RELATION_NAME) AS RELATION_NAME, TRIM(iseg.RDB$FIELD_NAME) AS FIELD_NAME
			FROM RDB$RELATION_CONSTRAINTS rc
			JOIN RDB$INDEX_SEGMENTS iseg ON iseg.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
			WHERE rc.RDB$CONSTRAINT_TYPE = 'PRIMARY KEY'
		`;
		assertReadOnlySql(pkSql);
		const pkRows = await executor.query(pkSql);
		for (const row of pkRows) {
			const t = String(row.RELATION_NAME || "").trim();
			const c = String(row.FIELD_NAME || "").trim();
			if (t && c) pkSet.add(`${t}.${c}`);
		}
	} catch (pkErr) {
		warnings.push(`Первичные ключи Firebird не получены: ${scrubSecret(pkErr, password)}`);
	}

	const foreignKeys = [];
	try {
		const fkSql = `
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
		`;
		assertReadOnlySql(fkSql);
		const fkRows = await executor.query(fkSql);
		for (const r of fkRows) {
			const ft = String(r.FROM_TABLE || "").trim();
			const fc = String(r.FROM_COLUMN || "").trim();
			const tt = String(r.TO_TABLE || "").trim();
			const tc = String(r.TO_COLUMN || "").trim();
			if (ft && fc && tt && tc) {
				foreignKeys.push({ fromTable: ft, fromColumn: fc, toTable: tt, toColumn: tc, origin: "db_constraint", confidence: 1 });
			}
		}
	} catch (fkErr) {
		warnings.push(`Внешние ключи Firebird недоступны: ${scrubSecret(fkErr, password)}`);
	}

	const colsByTable = new Map();
	for (const r of fieldRows) {
		const tableName = String(r.RELATION_NAME || "").trim();
		const fieldName = String(r.FIELD_NAME || "").trim();
		if (!tableName || !fieldName) continue;
		const list = colsByTable.get(tableName) || [];
		list.push({
			name: fieldName,
			declaredType: r.FIELD_TYPE !== null && r.FIELD_TYPE !== undefined ? `FB_TYPE_${String(r.FIELD_TYPE)}` : undefined,
			nullable: Number(r.NULL_FLAG ?? 0) === 0,
			isPrimaryKey: pkSet.has(`${tableName}.${fieldName}`),
		});
		colsByTable.set(tableName, list);
	}

	const tables = [];
	for (const r of relRows) {
		const tableName = String(r.RELATION_NAME || "").trim();
		if (!tableName) continue;
		const columns = colsByTable.get(tableName) || [];
		const watermarkColumn = pickWatermarkColumn(columns);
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

	return {
		ok: true,
		connectorKind: "firebird_ro",
		readOnlyVerified: true,
		vendorHint: detectVendorHintFromTables(tables.map((t) => t.tableName)),
		serverVersion: `Firebird (${charset})`,
		tables,
		foreignKeys,
		warnings,
	};
}

async function probeFirebirdReadOnly(params = {}, deps = {}) {
	let executor = null;
	try {
		executor = await openFirebirdExecutor(params, deps);
		return await probeFirebirdWithExecutor(executor, executor.charset || params.charset || "WIN1251", params.password);
	} catch (err) {
		return {
			ok: false,
			connectorKind: "firebird_ro",
			readOnlyVerified: true,
			...(err?.missingDriver ? { missingDriver: err.missingDriver } : {}),
			error: scrubSecret(err, params.password),
			tables: [],
			foreignKeys: [],
			warnings: [],
		};
	} finally {
		if (executor) {
			await executor.close().catch((closeErr) => {
				logger.debug("Firebird probe close failed", { error: scrubSecret(closeErr, params.password) });
			});
		}
	}
}

async function* streamFirebirdKeyset(params = {}, deps = {}) {
	throwIfAborted(params.signal);
	const batchSize = clampBatchSize(params.batchSize);
	const targetKey = String(params.sourceKey || params.tableName || "").trim();
	const executor = await openFirebirdExecutor(params, deps);
	try {
		const probe = await probeFirebirdWithExecutor(executor, executor.charset || params.charset || "WIN1251", params.password);
		const descriptor = probe.tables.find((t) => t.sourceKey === targetKey || t.tableName === targetKey);
		if (!descriptor) {
			throw new Error(`Таблица '${targetKey}' не найдена в базе Firebird.`);
		}
		const quotedTable = quoteIdentAnsi(descriptor.tableName);
		const pkCol = pickPrimaryKeyColumn(descriptor.columns);
		const compositePks = listPrimaryKeyColumns(descriptor.columns);
		const watermarkCol = descriptor.watermarkColumn;
		const colNames = descriptor.columns.map((c) => c.name);
		let startRowNumber = 1;

		if (pkCol && !isUuidDeclaredType(pkCol.declaredType)) {
			let cursor = params.sinceId !== undefined && params.sinceId !== null
				? coerceCursorValue(params.sinceId, pkCol)
				: null;
			for (;;) {
				throwIfAborted(params.signal);
				const clauses = [];
				const values = [batchSize];
				if (params.sinceTimestamp && watermarkCol) {
					values.push(params.sinceTimestamp);
					clauses.push(`${quoteIdentAnsi(watermarkCol)} > ?`);
				}
				if (cursor !== null) {
					values.push(cursor);
					clauses.push(`${quoteIdentAnsi(pkCol.name)} > ?`);
				}
				const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
				const sqlText = `SELECT FIRST ? * FROM ${quotedTable} ${whereSql} ORDER BY ${quoteIdentAnsi(pkCol.name)} ASC`;
				assertReadOnlySql(sqlText);
				const rows = await executor.query(sqlText, values);
				if (rows.length === 0) break;

				const lastRaw = rows[rows.length - 1]?.[pkCol.name];
				yield {
					sourceKey: descriptor.sourceKey,
					startRowNumber,
					rows: rows.map((r) => normalizeRowObject(r, colNames)),
				};
				startRowNumber += rows.length;
				if (lastRaw === null || lastRaw === undefined || lastRaw === cursor) break;
				cursor = coerceCursorValue(lastRaw, pkCol);
				if (rows.length < batchSize) break;
			}
			return;
		}

		const fbOrderCols = compositePks.length > 0 ? compositePks : pkCol ? [pkCol] : [];
		const fbOrderSql = fbOrderCols.length > 0
			? `ORDER BY ${fbOrderCols.map((c) => `${quoteIdentAnsi(c.name)} ASC`).join(", ")}`
			: "";
		let skip = 0;
		for (;;) {
			throwIfAborted(params.signal);
			const values = [batchSize, skip];
			let whereSql = "";
			if (params.sinceTimestamp && watermarkCol) {
				values.push(params.sinceTimestamp);
				whereSql = `WHERE ${quoteIdentAnsi(watermarkCol)} > ?`;
			}
			const sqlText = `SELECT FIRST ? SKIP ? * FROM ${quotedTable} ${whereSql} ${fbOrderSql}`.trim();
			assertReadOnlySql(sqlText);
			const rows = await executor.query(sqlText, values);
			if (rows.length === 0) break;
			yield {
				sourceKey: descriptor.sourceKey,
				startRowNumber,
				rows: rows.map((r) => normalizeRowObject(r, colNames)),
			};
			startRowNumber += rows.length;
			skip += rows.length;
			if (rows.length < batchSize) break;
		}
	} finally {
		await executor.close().catch((closeErr) => {
			logger.debug("Firebird stream close failed", { error: scrubSecret(closeErr, params.password) });
		});
	}
}

// ---------------------------------------------------------------------------
// MySQL / MariaDB (mysql2/promise)
// ---------------------------------------------------------------------------

async function openMysqlExecutor(params, deps = {}) {
	if (deps.mysqlExecutorFactory) {
		return await deps.mysqlExecutorFactory(params);
	}
	const loaded = resolveMysql2Promise(deps.driverOverrides, deps.moduleSearchPaths);
	if (!loaded.ok) {
		const err = new Error(`${loaded.error} Установите пакет mysql2 или используйте выгрузку CSV/XLSX.`);
		err.missingDriver = "mysql2";
		throw err;
	}
	const mysql = loaded.mod;
	if (typeof mysql?.createConnection !== "function") {
		throw new Error("Загруженный модуль mysql2/promise имеет несовместимый интерфейс.");
	}
	const conn = await mysql.createConnection({
		host: params.host || "127.0.0.1",
		port: Number(params.port || 3306),
		database: params.database || "",
		user: params.user || "root",
		password: params.password || "",
		connectTimeout: Math.min(Math.max(200, Number(params.timeoutMs || 5000)), 15_000),
		charset: "utf8mb4",
	});
	await conn.query("SET SESSION TRANSACTION READ ONLY");
	await conn.query("START TRANSACTION READ ONLY");

	return {
		query: async (sqlText, queryParams = []) => {
			throwIfAborted(params.signal);
			assertReadOnlySql(sqlText);
			const res = await conn.query(sqlText, queryParams);
			const rows = Array.isArray(res) ? res[0] : res;
			return Array.isArray(rows) ? rows : [];
		},
		close: async (hadError) => {
			await conn.query(hadError ? "ROLLBACK" : "COMMIT").catch((txErr) => {
				logger.debug("MySQL close tx finalize failed", { error: scrubSecret(txErr, params.password) });
			});
			await conn.end();
		},
	};
}

async function probeMysqlWithExecutor(executor, databaseName) {
	const verSql = "SELECT VERSION() AS server_version";
	assertReadOnlySql(verSql);
	const verRows = await executor.query(verSql);
	const serverVersion = String(verRows[0]?.server_version || "MySQL / MariaDB");

	const tablesSql = `
		SELECT TABLE_SCHEMA, TABLE_NAME, COALESCE(TABLE_ROWS, 0) AS TABLE_ROWS
		FROM information_schema.TABLES
		WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
		ORDER BY TABLE_NAME
	`;
	assertReadOnlySql(tablesSql);
	const tableRows = await executor.query(tablesSql, [databaseName]);

	const colsSql = `
		SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY
		FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = ?
		ORDER BY TABLE_NAME, ORDINAL_POSITION
	`;
	assertReadOnlySql(colsSql);
	const colRows = await executor.query(colsSql, [databaseName]);

	const fkSql = `
		SELECT TABLE_NAME AS FROM_TABLE, COLUMN_NAME AS FROM_COLUMN, REFERENCED_TABLE_NAME AS TO_TABLE, REFERENCED_COLUMN_NAME AS TO_COLUMN
		FROM information_schema.KEY_COLUMN_USAGE
		WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
	`;
	assertReadOnlySql(fkSql);
	const fkRows = await executor.query(fkSql, [databaseName]);

	const colsByTable = new Map();
	for (const r of colRows) {
		if (!r.TABLE_NAME || !r.COLUMN_NAME) continue;
		const list = colsByTable.get(r.TABLE_NAME) || [];
		list.push({
			name: String(r.COLUMN_NAME),
			declaredType: r.DATA_TYPE ? String(r.DATA_TYPE) : undefined,
			nullable: String(r.IS_NULLABLE || "").toUpperCase() === "YES",
			isPrimaryKey: r.COLUMN_KEY === "PRI",
		});
		colsByTable.set(r.TABLE_NAME, list);
	}

	const tables = [];
	for (const r of tableRows) {
		if (!r.TABLE_NAME) continue;
		const columns = colsByTable.get(r.TABLE_NAME) || [];
		const watermarkColumn = pickWatermarkColumn(columns);
		const est = Number(r.TABLE_ROWS ?? 0);
		tables.push({
			sourceKey: `${databaseName}.${r.TABLE_NAME}`,
			tableName: String(r.TABLE_NAME),
			columns,
			estimatedRows: Number.isFinite(est) && est > 0 ? Math.floor(est) : 0,
			supportsDeltaWatermark: Boolean(watermarkColumn),
			...(watermarkColumn ? { watermarkColumn } : {}),
			detectedEncoding: "utf8mb4",
		});
	}

	const foreignKeys = fkRows
		.filter((fk) => fk.FROM_TABLE && fk.FROM_COLUMN && fk.TO_TABLE && fk.TO_COLUMN)
		.map((fk) => ({
			fromTable: `${databaseName}.${fk.FROM_TABLE}`,
			fromColumn: String(fk.FROM_COLUMN),
			toTable: `${databaseName}.${fk.TO_TABLE}`,
			toColumn: String(fk.TO_COLUMN),
			origin: "db_constraint",
			confidence: 1,
		}));

	return {
		ok: true,
		connectorKind: "mysql_ro",
		readOnlyVerified: true,
		vendorHint: detectVendorHintFromTables(tables.map((t) => t.tableName)),
		serverVersion,
		tables,
		foreignKeys,
		warnings: [],
	};
}

async function probeMysqlReadOnly(params = {}, deps = {}) {
	let executor = null;
	let hadError = false;
	try {
		executor = await openMysqlExecutor(params, deps);
		return await probeMysqlWithExecutor(executor, String(params.database || ""));
	} catch (err) {
		hadError = true;
		return {
			ok: false,
			connectorKind: "mysql_ro",
			readOnlyVerified: true,
			...(err?.missingDriver ? { missingDriver: err.missingDriver } : {}),
			error: scrubSecret(err, params.password),
			tables: [],
			foreignKeys: [],
			warnings: [],
		};
	} finally {
		if (executor) {
			await executor.close(hadError).catch((closeErr) => {
				logger.debug("MySQL probe close failed", { error: scrubSecret(closeErr, params.password) });
			});
		}
	}
}

async function* streamMysqlKeyset(params = {}, deps = {}) {
	throwIfAborted(params.signal);
	const batchSize = clampBatchSize(params.batchSize);
	const targetKey = String(params.sourceKey || params.tableName || "").trim();
	const executor = await openMysqlExecutor(params, deps);
	let hadError = false;
	try {
		const probe = await probeMysqlWithExecutor(executor, String(params.database || ""));
		const descriptor = probe.tables.find((t) => t.sourceKey === targetKey || t.tableName === targetKey);
		if (!descriptor) {
			throw new Error(`Таблица '${targetKey}' не найдена в базе MySQL.`);
		}
		const qualified = quoteQualified(descriptor.sourceKey, quoteIdentMysql);
		const pkCol = pickPrimaryKeyColumn(descriptor.columns);
		const compositePks = listPrimaryKeyColumns(descriptor.columns);
		const watermarkCol = descriptor.watermarkColumn;
		const colNames = descriptor.columns.map((c) => c.name);
		let startRowNumber = 1;

		if (pkCol && !isUuidDeclaredType(pkCol.declaredType)) {
			let cursor = params.sinceId !== undefined && params.sinceId !== null
				? coerceCursorValue(params.sinceId, pkCol)
				: null;
			for (;;) {
				throwIfAborted(params.signal);
				const clauses = [];
				const values = [];
				if (params.sinceTimestamp && watermarkCol) {
					values.push(params.sinceTimestamp);
					clauses.push(`${quoteIdentMysql(watermarkCol)} > ?`);
				}
				if (cursor !== null) {
					values.push(cursor);
					clauses.push(`${quoteIdentMysql(pkCol.name)} > ?`);
				}
				values.push(batchSize);
				const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
				const sqlText = `SELECT * FROM ${qualified} ${whereSql} ORDER BY ${quoteIdentMysql(pkCol.name)} ASC LIMIT ?`;
				assertReadOnlySql(sqlText);
				const rows = await executor.query(sqlText, values);
				if (rows.length === 0) break;

				const lastRaw = rows[rows.length - 1]?.[pkCol.name];
				yield {
					sourceKey: descriptor.sourceKey,
					startRowNumber,
					rows: rows.map((r) => normalizeRowObject(r, colNames)),
				};
				startRowNumber += rows.length;
				if (lastRaw === null || lastRaw === undefined || lastRaw === cursor) break;
				cursor = coerceCursorValue(lastRaw, pkCol);
				if (rows.length < batchSize) break;
			}
			return;
		}

		const myOrderCols = compositePks.length > 0 ? compositePks : pkCol ? [pkCol] : [];
		const myOrderSql = myOrderCols.length > 0
			? `ORDER BY ${myOrderCols.map((c) => `${quoteIdentMysql(c.name)} ASC`).join(", ")}`
			: "";
		let offset = 0;
		for (;;) {
			throwIfAborted(params.signal);
			const values = [];
			let whereSql = "";
			if (params.sinceTimestamp && watermarkCol) {
				values.push(params.sinceTimestamp);
				whereSql = `WHERE ${quoteIdentMysql(watermarkCol)} > ?`;
			}
			values.push(batchSize, offset);
			const sqlText = `SELECT * FROM ${qualified} ${whereSql} ${myOrderSql} LIMIT ? OFFSET ?`.replace(/\s+/g, " ").trim();
			assertReadOnlySql(sqlText);
			const rows = await executor.query(sqlText, values);
			if (rows.length === 0) break;
			yield {
				sourceKey: descriptor.sourceKey,
				startRowNumber,
				rows: rows.map((r) => normalizeRowObject(r, colNames)),
			};
			startRowNumber += rows.length;
			offset += rows.length;
			if (rows.length < batchSize) break;
		}
	} catch (err) {
		hadError = true;
		if (err?.name === "AbortError") throw err;
		throw new Error(scrubSecret(err, params.password));
	} finally {
		await executor.close(hadError).catch((closeErr) => {
			logger.debug("MySQL stream close failed", { error: scrubSecret(closeErr, params.password) });
		});
	}
}

// ---------------------------------------------------------------------------
// PostgreSQL (pg) — keyset when PK exists, NO SCROLL CURSOR when PK-less
// ---------------------------------------------------------------------------

async function* streamPostgresKeyset(params = {}, deps = {}) {
	throwIfAborted(params.signal);
	const pgLoaded = tryLoadOptionalModule("pg", deps.driverOverrides, deps.moduleSearchPaths);
	if (!pgLoaded.ok) {
		throw new Error(pgLoaded.error);
	}
	const { Client } = pgLoaded.mod;
	const batchSize = clampBatchSize(params.batchSize);
	const targetKey = String(params.sourceKey || params.tableName || "").trim();
	const probe = await probePostgresReadOnly(params, deps);
	if (!probe.ok) {
		throw new Error(probe.error || "Ошибка чтения схемы PostgreSQL.");
	}
	const descriptor = probe.tables.find((t) => t.sourceKey === targetKey || t.tableName === targetKey);
	if (!descriptor) {
		throw new Error(`Таблица '${targetKey}' не найдена в PostgreSQL.`);
	}

	const client = new Client({
		host: params.host || "127.0.0.1",
		port: Number(params.port || 5432),
		database: params.database || "postgres",
		user: params.user || "postgres",
		password: params.password || "",
		connectionTimeoutMillis: Math.min(Number(params.timeoutMs || 4000), 8000),
		statement_timeout: 15_000,
	});
	const qualified = quoteQualified(descriptor.sourceKey, quoteIdentAnsi);
	const pkCol = pickPrimaryKeyColumn(descriptor.columns);
	const watermarkCol = descriptor.watermarkColumn;
	const colNames = descriptor.columns.map((c) => c.name);
	let hadError = false;
	let cursorOpened = false;

	await client.connect();
	try {
		await client.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
		await client.query("BEGIN READ ONLY");
		let startRowNumber = 1;

		if (pkCol) {
			let cursor = params.sinceId !== undefined && params.sinceId !== null
				? coerceCursorValue(params.sinceId, pkCol)
				: null;
			for (;;) {
				throwIfAborted(params.signal);
				const clauses = [];
				const values = [];
				if (params.sinceTimestamp && watermarkCol) {
					values.push(params.sinceTimestamp);
					clauses.push(`${quoteIdentAnsi(watermarkCol)} > $${values.length}`);
				}
				if (cursor !== null) {
					values.push(cursor);
					clauses.push(`${quoteIdentAnsi(pkCol.name)} > $${values.length}`);
				}
				values.push(batchSize);
				const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
				const sqlText = `SELECT * FROM ${qualified} ${whereSql} ORDER BY ${quoteIdentAnsi(pkCol.name)} ASC LIMIT $${values.length}`;
				assertReadOnlySql(sqlText);
				const res = await client.query(sqlText, values);
				const rows = res?.rows || [];
				if (rows.length === 0) break;

				const lastRaw = rows[rows.length - 1]?.[pkCol.name];
				yield {
					sourceKey: descriptor.sourceKey,
					startRowNumber,
					rows: rows.map((r) => normalizeRowObject(r, colNames)),
				};
				startRowNumber += rows.length;
				if (lastRaw === null || lastRaw === undefined || lastRaw === cursor) break;
				cursor = isIntegerDeclaredType(pkCol.declaredType)
					? coerceCursorValue(lastRaw, pkCol)
					: lastRaw;
				if (rows.length < batchSize) break;
			}
		} else {
			const values = [];
			let whereSql = "";
			if (params.sinceTimestamp && watermarkCol) {
				values.push(params.sinceTimestamp);
				whereSql = `WHERE ${quoteIdentAnsi(watermarkCol)} > $1`;
			}
			const declareSql = `DECLARE dente_ro_cursor NO SCROLL CURSOR FOR SELECT * FROM ${qualified} ${whereSql}`;
			assertReadOnlySql(declareSql);
			await client.query(declareSql, values);
			cursorOpened = true;
			for (;;) {
				throwIfAborted(params.signal);
				const fetchSql = `FETCH ${batchSize} FROM dente_ro_cursor`;
				assertReadOnlySql(fetchSql);
				const res = await client.query(fetchSql);
				const rows = res?.rows || [];
				if (rows.length === 0) break;
				yield {
					sourceKey: descriptor.sourceKey,
					startRowNumber,
					rows: rows.map((r) => normalizeRowObject(r, colNames)),
				};
				startRowNumber += rows.length;
				if (rows.length < batchSize) break;
			}
			await client.query("CLOSE dente_ro_cursor");
			cursorOpened = false;
		}
		await client.query("COMMIT");
	} catch (err) {
		hadError = true;
		if (cursorOpened) {
			await client.query("CLOSE dente_ro_cursor").catch((closeCursorErr) => {
				logger.debug("PG stream CLOSE cursor failed", { error: scrubSecret(closeCursorErr, params.password) });
			});
		}
		await client.query("ROLLBACK").catch((rbErr) => {
			logger.debug("PG stream ROLLBACK failed", { error: scrubSecret(rbErr, params.password) });
		});
		if (err?.name === "AbortError") throw err;
		throw new Error(scrubSecret(err, params.password));
	} finally {
		await client.end().catch((endErr) => {
			logger.debug("PG stream client.end failed", { hadError, error: scrubSecret(endErr, params.password) });
		});
	}
}

function streamTableReadOnly(connectorKind, params, deps = {}) {
	if (connectorKind === "sqlite_ro") {
		return streamSqliteKeyset({
			filePath: params.filePath,
			tableName: params.sourceKey || params.tableName,
			batchSize: params.batchSize,
			signal: params.signal,
		});
	}
	if (connectorKind === "mssql_ro") return streamMsSqlKeyset(params, deps);
	if (connectorKind === "firebird_ro") return streamFirebirdKeyset(params, deps);
	if (connectorKind === "mysql_ro") return streamMysqlKeyset(params, deps);
	if (connectorKind === "postgres_ro") return streamPostgresKeyset(params, deps);
	return null;
}

module.exports = {
	splitMsSqlServerInstance,
	probeMsSqlReadOnly,
	streamMsSqlKeyset,
	probeFirebirdReadOnly,
	streamFirebirdKeyset,
	probeMysqlReadOnly,
	streamMysqlKeyset,
	streamPostgresKeyset,
	streamTableReadOnly,
};
