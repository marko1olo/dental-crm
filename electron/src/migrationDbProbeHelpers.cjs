"use strict";

/**
 * DENTE Dental CRM — Electron Read-Only DB Introspection & Streaming Helpers (Wave M4)
 *
 * Enforces strict read-only access against legacy CRM databases (SQLite, MS SQL,
 * Firebird, PostgreSQL, MySQL, 1C OData). Zero mutations, zero hardcoded clinical tables:
 * schemas are always discovered via INFORMATION_SCHEMA / RDB$RELATIONS / sqlite_master / $metadata.
 */

const path = require("node:path");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("MigrationDbProbeHelpers");

const MAX_STREAM_BATCH_ROWS = 250;
const EMPTY_1C_GUID = "00000000-0000-0000-0000-000000000000";

const FORBIDDEN_SQL_PATTERN =
	/\b(insert|update|delete|drop|alter|create|truncate|merge|replace|upsert|grant|revoke|exec|execute|call|attach|detach|vacuum|reindex|into\s+outfile|into\s+dumpfile|copy\s+.+\s+to)\b/i;

const DECLARE_CURSOR_RE = /^declare\s+[a-z_][a-z0-9_]*\s+no\s+scroll\s+cursor\s+for\s+([\s\S]+)$/i;
const FETCH_CURSOR_RE = /^fetch\s+\d{1,4}\s+from\s+[a-z_][a-z0-9_]*$/i;
const CLOSE_CURSOR_RE = /^close\s+[a-z_][a-z0-9_]*$/i;

function scrubSecret(text, secret) {
	const raw = text instanceof Error ? text.message : String(text || "");
	if (typeof secret !== "string" || secret.length < 2) return raw;
	return raw.split(secret).join("[скрыто]");
}

function assertReadOnlySql(sqlText) {
	if (typeof sqlText !== "string" || !sqlText.trim()) {
		throw new Error("SQL-запрос пуст.");
	}
	const trimmed = sqlText.trim();
	// Reject stacked statements (semicolons outside trailing terminator)
	const withoutTrailingSemi = trimmed.replace(/;\s*$/, "");
	if (withoutTrailingSemi.includes(";")) {
		throw new Error("Запрещены составные SQL-инструкции в read-only коннекторе.");
	}
	if (FORBIDDEN_SQL_PATTERN.test(withoutTrailingSemi)) {
		throw new Error("Запрещена мутирующая или DDL-операция в чужую БД (strict READ ONLY).");
	}
	const declareMatch = withoutTrailingSemi.match(DECLARE_CURSOR_RE);
	if (declareMatch) {
		const innerQuery = String(declareMatch[1] || "").trim();
		if (!/^(select|with)\b/i.test(innerQuery)) {
			throw new Error("Курсор read-only разрешён только для SELECT / WITH запросов.");
		}
		assertReadOnlySql(innerQuery);
		return;
	}
	if (FETCH_CURSOR_RE.test(withoutTrailingSemi) || CLOSE_CURSOR_RE.test(withoutTrailingSemi)) {
		return;
	}
	if (!/^(select|with|pragma|show)\b/i.test(withoutTrailingSemi)) {
		throw new Error("Разрешены только SELECT / WITH / PRAGMA / SHOW запросы.");
	}
}

function clampBatchSize(batchSize) {
	const num = Number(batchSize);
	if (!Number.isFinite(num) || num <= 0) return MAX_STREAM_BATCH_ROWS;
	return Math.max(1, Math.min(Math.floor(num), MAX_STREAM_BATCH_ROWS));
}

function quoteIdentAnsi(name) {
	return `"${String(name).replace(/"/g, '""')}"`;
}

function quoteIdentMsSql(name) {
	return `[${String(name).replace(/\]/g, "]]")}]`;
}

function quoteIdentMysql(name) {
	return `\`${String(name).replace(/`/g, "``")}\``;
}

function normalizeCellValue(val) {
	if (val === null || val === undefined) return null;
	if (typeof val === "string") {
		return val === EMPTY_1C_GUID ? null : val;
	}
	if (typeof val === "number" || typeof val === "bigint" || typeof val === "boolean") {
		return String(val);
	}
	if (val instanceof Date) {
		return Number.isNaN(val.getTime()) ? null : val.toISOString();
	}
	if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
		const buf = Buffer.from(val);
		const text = buf.toString("utf8");
		const printable = text.replace(/[^\p{L}\p{N}\p{P}\p{Z}\n\r\t]/gu, "").length;
		if (buf.byteLength > 0 && text.length > 0 && printable / text.length > 0.9) {
			return text;
		}
		return `[binary ${buf.byteLength} bytes]`;
	}
	return String(val);
}

function normalizeRowObject(row, columns) {
	const out = {};
	const source = row && typeof row === "object" ? row : {};
	const keys = Array.isArray(columns) && columns.length > 0 ? columns : Object.keys(source);
	for (const key of keys) {
		out[key] = normalizeCellValue(source[key]);
	}
	return out;
}

function detectVendorHintFromTables(tableNames) {
	const joined = tableNames.map((t) => String(t).toLowerCase()).join(" ");
	if (/\b(persons|receptions|orders|bills)\b/.test(joined) || /ident_/.test(joined)) {
		return "ident";
	}
	if (/\b(clients|treat|jprice|clhist|schet)\b/.test(joined)) {
		return "infodent";
	}
	if (/\b(dicomdb)\b/.test(joined) || /image_\d+/i.test(joined)) {
		return "archimed";
	}
	if (/\b(medecins|planning)\b/.test(joined)) {
		return "medialog";
	}
	if (/catalog_|document_/i.test(joined)) {
		return "onec";
	}
	if (/\b(simpleplan|finplan|toothsmap)\b/.test(joined)) {
		return "dentalpro";
	}
	return undefined;
}

function pickWatermarkColumn(columns) {
	for (const col of columns) {
		const lower = String(col.name || "").toLowerCase();
		if (/(updated_at|modified_at|changed_at|date_edit|last_modified|timestamp|created_at|дата_изменения|датаизменения|изменено|обновлено|дата_создания)/.test(lower)) {
			return col.name;
		}
	}
	return undefined;
}

function isBinaryDeclaredType(declaredType) {
	const t = String(declaredType || "").toLowerCase();
	return /\b(binary|varbinary|blob|bytea|image)\b/.test(t);
}

function isUuidDeclaredType(declaredType) {
	const t = String(declaredType || "").toLowerCase();
	return /\b(uniqueidentifier|uuid|guid)\b/.test(t);
}

/**
 * Selects a single-column keyset PK ONLY when safe:
 * - If a table has a composite PK (2+ columns with isPrimaryKey === true), returns undefined
 *   so callers fall back to deterministic multi-column ORDER BY + bounded pagination (0 dropped rows).
 * - If the PK is binary/BLOB, returns undefined to avoid broken byte ordering.
 */
function pickPrimaryKeyColumn(columns) {
	if (!Array.isArray(columns)) return undefined;
	const explicitPks = columns.filter((c) => c && c.isPrimaryKey === true && typeof c.name === "string" && c.name);
	if (explicitPks.length > 1) return undefined;
	if (explicitPks.length === 1) {
		return isBinaryDeclaredType(explicitPks[0].declaredType) ? undefined : explicitPks[0];
	}
	const heuristic = columns.find(
		(c) =>
			c &&
			typeof c.name === "string" &&
			/^(id|rowid|pcode|dcode|client_id|patient_id|ref_key|код)$/i.test(c.name),
	);
	if (!heuristic || isBinaryDeclaredType(heuristic.declaredType)) return undefined;
	return heuristic;
}

function listPrimaryKeyColumns(columns) {
	if (!Array.isArray(columns)) return [];
	return columns.filter((c) => c && c.isPrimaryKey === true && typeof c.name === "string" && c.name);
}

function isIntegerDeclaredType(declaredType) {
	const t = String(declaredType || "").toLowerCase();
	return /\b(int|integer|bigint|smallint|tinyint|serial|bigserial|fb_type_7|fb_type_8|fb_type_16)\b/.test(t);
}

function coerceCursorValue(rawValue, pkColumn) {
	if (rawValue === null || rawValue === undefined) return null;
	if (typeof rawValue === "number" || typeof rawValue === "bigint" || rawValue instanceof Date) {
		return rawValue;
	}
	const text = String(rawValue);
	if (pkColumn && isIntegerDeclaredType(pkColumn.declaredType) && /^-?\d+$/.test(text.trim())) {
		const num = Number(text.trim());
		if (Number.isSafeInteger(num)) return num;
		return text.trim();
	}
	return text;
}

function getDefaultDriverSearchRoots() {
	const electronDir = path.resolve(__dirname, "..");
	const repoRoot = path.resolve(electronDir, "..");
	const roots = [
		process.resourcesPath ? path.join(process.resourcesPath, "api", "node_modules") : null,
		path.join(electronDir, "resources", "api", "node_modules"),
		path.join(electronDir, "node_modules"),
		path.join(repoRoot, "apps", "api", "node_modules"),
		path.join(repoRoot, "node_modules"),
	];
	return roots.filter(Boolean);
}

function tryLoadOptionalModule(packageName, driverOverrides = {}, extraSearchPaths = []) {
	if (driverOverrides && Object.prototype.hasOwnProperty.call(driverOverrides, packageName)) {
		const overrideMod = driverOverrides[packageName];
		if (!overrideMod) {
			return {
				ok: false,
				error: `Модуль драйвера '${packageName}' не установлен.`,
			};
		}
		return { ok: true, mod: overrideMod };
	}

	const searchRoots = [
		...(Array.isArray(extraSearchPaths) ? extraSearchPaths : []),
		...getDefaultDriverSearchRoots(),
	];
	for (const rootDir of searchRoots) {
		try {
			const candidateDir = path.join(path.resolve(rootDir), ...String(packageName).split("/"));
			const resolvedEntry = require.resolve(candidateDir);
			return { ok: true, mod: require(resolvedEntry), resolvedFrom: resolvedEntry };
		} catch (searchErr) {
			logger.debug("Optional driver lookup missed search root", {
				packageName,
				rootDir,
				error: searchErr instanceof Error ? searchErr.message : String(searchErr),
			});
		}
	}

	try {
		return { ok: true, mod: require(packageName) };
	} catch (err) {
		return {
			ok: false,
			error: `Модуль драйвера '${packageName}' не установлен (${err instanceof Error ? err.message : String(err)}).`,
		};
	}
}

async function probeSqliteReadOnly(params) {
	const { DatabaseSync } = require("node:sqlite");
	const dbPath = String(params.filePath || "").trim();
	if (!dbPath) {
		return { ok: false, error: "Не указан путь к файлу SQLite.", tables: [], foreignKeys: [], warnings: [] };
	}
	let db = null;
	try {
		db = new DatabaseSync(dbPath, { readOnly: true });
		const queryTables = "SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name";
		assertReadOnlySql(queryTables);
		const tableRows = db.prepare(queryTables).all();
		const tables = [];
		const foreignKeys = [];
		const warnings = [];

		for (const row of tableRows) {
			const tableName = typeof row.name === "string" ? row.name : "";
			if (!tableName) continue;

			const pragmaColsSql = `PRAGMA table_info(${quoteIdentAnsi(tableName)})`;
			assertReadOnlySql(pragmaColsSql);
			const colRows = db.prepare(pragmaColsSql).all();
			const columns = colRows
				.filter((c) => typeof c.name === "string" && c.name.length > 0)
				.map((c) => ({
					name: c.name,
					declaredType: typeof c.type === "string" && c.type ? c.type : undefined,
					nullable: Number(c.notnull) === 0,
					isPrimaryKey: Number(c.pk) > 0,
				}));

			const countSql = `SELECT COUNT(*) AS cnt FROM ${quoteIdentAnsi(tableName)}`;
			assertReadOnlySql(countSql);
			let estimatedRows = 0;
			try {
				const countRes = db.prepare(countSql).get();
				estimatedRows = Number(countRes?.cnt || 0);
			} catch (countErr) {
				warnings.push(`Таблица ${tableName}: не удалось подсчитать строки (${countErr instanceof Error ? countErr.message : String(countErr)}).`);
			}

			const fkSql = `PRAGMA foreign_key_list(${quoteIdentAnsi(tableName)})`;
			assertReadOnlySql(fkSql);
			try {
				const fkRows = db.prepare(fkSql).all();
				for (const fk of fkRows) {
					if (fk.table && fk.from && fk.to) {
						foreignKeys.push({
							fromTable: tableName,
							fromColumn: String(fk.from),
							toTable: String(fk.table),
							toColumn: String(fk.to),
							origin: "db_constraint",
							confidence: 1,
						});
					}
				}
			} catch (fkErr) {
				logger.debug("SQLite FK introspection skipped", { tableName, error: fkErr instanceof Error ? fkErr.message : String(fkErr) });
			}

			const watermarkColumn = pickWatermarkColumn(columns);
			tables.push({
				sourceKey: tableName,
				tableName,
				columns,
				estimatedRows,
				supportsDeltaWatermark: Boolean(watermarkColumn),
				...(watermarkColumn ? { watermarkColumn } : {}),
				detectedEncoding: "utf-8",
			});
		}

		return {
			ok: true,
			connectorKind: "sqlite_ro",
			readOnlyVerified: true,
			vendorHint: detectVendorHintFromTables(tables.map((t) => t.tableName)),
			serverVersion: "SQLite 3 (readOnly)",
			tables,
			foreignKeys,
			warnings,
		};
	} catch (err) {
		return {
			ok: false,
			connectorKind: "sqlite_ro",
			readOnlyVerified: true,
			error: err instanceof Error ? err.message : String(err),
			tables: [],
			foreignKeys: [],
			warnings: [],
		};
	} finally {
		if (db) db.close();
	}
}

async function* streamSqliteKeyset(params) {
	const { DatabaseSync } = require("node:sqlite");
	const batchSize = clampBatchSize(params.batchSize);
	const db = new DatabaseSync(String(params.filePath), { readOnly: true });
	try {
		const colsSql = `PRAGMA table_info(${quoteIdentAnsi(params.tableName)})`;
		assertReadOnlySql(colsSql);
		const columns = db
			.prepare(colsSql)
			.all()
			.map((c) => String(c.name || ""))
			.filter(Boolean);
		if (columns.length === 0) return;

		let supportsRowId = true;
		try {
			const probeSql = `SELECT rowid AS __dente_rowid__ FROM ${quoteIdentAnsi(params.tableName)} WHERE rowid > ? ORDER BY rowid ASC LIMIT 1`;
			assertReadOnlySql(probeSql);
			db.prepare(probeSql).get(0);
		} catch (err) {
			supportsRowId = false;
			logger.debug("SQLite table without rowid; using iterate()", {
				tableName: params.tableName,
				error: err instanceof Error ? err.message : String(err),
			});
		}

		let startRowNumber = 1;
		if (supportsRowId) {
			let lastRowId = 0;
			const selectSql = `SELECT rowid AS __dente_rowid__, * FROM ${quoteIdentAnsi(params.tableName)} WHERE rowid > ? ORDER BY rowid ASC LIMIT ?`;
			assertReadOnlySql(selectSql);
			const stmt = db.prepare(selectSql);
			for (;;) {
				if (params.signal?.aborted) break;
				const rawRows = stmt.all(lastRowId, batchSize);
				if (rawRows.length === 0) break;
				const nextCursor = rawRows[rawRows.length - 1]?.__dente_rowid__;
				yield {
					sourceKey: params.tableName,
					startRowNumber,
					rows: rawRows.map((r) => normalizeRowObject(r, columns)),
				};
				startRowNumber += rawRows.length;
				if (typeof nextCursor !== "number" && typeof nextCursor !== "bigint") break;
				lastRowId = nextCursor;
				if (rawRows.length < batchSize) break;
			}
			return;
		}

		const fallbackSql = `SELECT * FROM ${quoteIdentAnsi(params.tableName)}`;
		assertReadOnlySql(fallbackSql);
		let pending = [];
		for (const row of db.prepare(fallbackSql).iterate()) {
			if (params.signal?.aborted) break;
			pending.push(normalizeRowObject(row, columns));
			if (pending.length >= batchSize) {
				yield { sourceKey: params.tableName, startRowNumber, rows: pending };
				startRowNumber += pending.length;
				pending = [];
			}
		}
		if (pending.length > 0 && !params.signal?.aborted) {
			yield { sourceKey: params.tableName, startRowNumber, rows: pending };
		}
	} finally {
		db.close();
	}
}

async function probePostgresReadOnly(params, deps = {}) {
	const pgLoaded = tryLoadOptionalModule("pg", deps.driverOverrides, deps.moduleSearchPaths);
	if (!pgLoaded.ok) {
		return { ok: false, connectorKind: "postgres_ro", readOnlyVerified: true, error: pgLoaded.error, tables: [], foreignKeys: [], warnings: [] };
	}
	const { Client } = pgLoaded.mod;
	const client = new Client({
		host: params.host || "127.0.0.1",
		port: Number(params.port || 5432),
		database: params.database || "postgres",
		user: params.user || "postgres",
		password: params.password || "",
		connectionTimeoutMillis: Math.min(Number(params.timeoutMs || 4000), 8000),
		statement_timeout: 8000,
	});
	try {
		await client.connect();
		await client.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
		await client.query("BEGIN READ ONLY");

		const verRes = await client.query("SELECT version() AS v");
		const tablesSql = `
			SELECT table_schema, table_name
			FROM information_schema.tables
			WHERE table_type = 'BASE TABLE'
			  AND table_schema NOT IN ('pg_catalog', 'information_schema')
			ORDER BY table_schema, table_name
		`;
		assertReadOnlySql(tablesSql);
		const tRows = await client.query(tablesSql);

		const colsSql = `
			SELECT table_schema, table_name, column_name, data_type, is_nullable
			FROM information_schema.columns
			WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
			ORDER BY table_schema, table_name, ordinal_position
		`;
		assertReadOnlySql(colsSql);
		const cRows = await client.query(colsSql);

		const pkSql = `
			SELECT tc.table_schema, tc.table_name, kcu.column_name
			FROM information_schema.table_constraints tc
			JOIN information_schema.key_column_usage kcu
			  ON tc.constraint_name = kcu.constraint_name
			 AND tc.table_schema = kcu.table_schema
			WHERE tc.constraint_type = 'PRIMARY KEY'
			  AND tc.table_schema NOT IN ('pg_catalog', 'information_schema')
		`;
		assertReadOnlySql(pkSql);
		const pkSet = new Set();
		const warnings = [];
		try {
			const pkRows = await client.query(pkSql);
			for (const pk of pkRows.rows || []) {
				if (pk.table_schema && pk.table_name && pk.column_name) {
					pkSet.add(`${pk.table_schema}.${pk.table_name}.${pk.column_name}`);
				}
			}
		} catch (pkErr) {
			warnings.push(`Первичные ключи PostgreSQL не получены: ${scrubSecret(pkErr, params.password)}`);
		}

		const estByTable = new Map();
		const estSql = `
			SELECT n.nspname AS table_schema, c.relname AS table_name, COALESCE(c.reltuples::bigint, 0) AS est
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE c.relkind = 'r'
			  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		`;
		assertReadOnlySql(estSql);
		try {
			const estRows = await client.query(estSql);
			for (const r of estRows.rows || []) {
				const estNum = Number(r.est ?? 0);
				if (r.table_schema && r.table_name && Number.isFinite(estNum) && estNum > 0) {
					estByTable.set(`${r.table_schema}.${r.table_name}`, Math.floor(estNum));
				}
			}
		} catch (estErr) {
			warnings.push(`Оценка числа строк PostgreSQL недоступна: ${scrubSecret(estErr, params.password)}`);
		}

		const fkSql = `
			SELECT
				tc.table_schema AS from_schema,
				tc.table_name AS from_table,
				kcu.column_name AS from_column,
				ccu.table_schema AS to_schema,
				ccu.table_name AS to_table,
				ccu.column_name AS to_column
			FROM information_schema.table_constraints tc
			JOIN information_schema.key_column_usage kcu
			  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
			JOIN information_schema.constraint_column_usage ccu
			  ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
			WHERE tc.constraint_type = 'FOREIGN KEY'
		`;
		assertReadOnlySql(fkSql);
		const fkRows = await client.query(fkSql);
		await client.query("COMMIT");

		const colsByTable = new Map();
		for (const c of cRows.rows) {
			const key = `${c.table_schema}.${c.table_name}`;
			const arr = colsByTable.get(key) || [];
			arr.push({
				name: String(c.column_name),
				declaredType: c.data_type ? String(c.data_type) : undefined,
				nullable: String(c.is_nullable).toUpperCase() === "YES",
				isPrimaryKey: pkSet.has(`${key}.${c.column_name}`),
			});
			colsByTable.set(key, arr);
		}

		const tables = tRows.rows.map((t) => {
			const key = `${t.table_schema}.${t.table_name}`;
			const columns = colsByTable.get(key) || [];
			const watermarkColumn = pickWatermarkColumn(columns);
			return {
				sourceKey: key,
				tableName: String(t.table_name),
				columns,
				estimatedRows: estByTable.get(key) || 0,
				supportsDeltaWatermark: Boolean(watermarkColumn),
				...(watermarkColumn ? { watermarkColumn } : {}),
				detectedEncoding: "utf-8",
			};
		});

		const foreignKeys = fkRows.rows.map((fk) => ({
			fromTable: `${fk.from_schema}.${fk.from_table}`,
			fromColumn: String(fk.from_column),
			toTable: `${fk.to_schema}.${fk.to_table}`,
			toColumn: String(fk.to_column),
			origin: "db_constraint",
			confidence: 1,
		}));

		return {
			ok: true,
			connectorKind: "postgres_ro",
			readOnlyVerified: true,
			vendorHint: detectVendorHintFromTables(tables.map((t) => t.tableName)),
			serverVersion: verRes.rows[0]?.v ? String(verRes.rows[0].v) : "PostgreSQL",
			tables,
			foreignKeys,
			warnings,
		};
	} catch (err) {
		await client.query("ROLLBACK").catch((rbErr) => {
			logger.debug("PG probe ROLLBACK failed", { error: scrubSecret(rbErr, params.password) });
		});
		return {
			ok: false,
			connectorKind: "postgres_ro",
			readOnlyVerified: true,
			error: scrubSecret(err, params.password),
			tables: [],
			foreignKeys: [],
			warnings: [],
		};
	} finally {
		await client.end().catch((endErr) => {
			logger.debug("PG probe client.end failed", { error: endErr instanceof Error ? endErr.message : String(endErr) });
		});
	}
}

async function probeGenericSqlViaAdapter(kind, params, deps = {}) {
	if (kind === "sqlite_ro") return await probeSqliteReadOnly(params);
	if (kind === "postgres_ro") return await probePostgresReadOnly(params, deps);

	const customAdapter = deps.connectorFactory ? deps.connectorFactory(kind, params) : null;
	if (customAdapter && typeof customAdapter.probe === "function") {
		try {
			const result = await customAdapter.probe();
			return { ...result, connectorKind: kind, readOnlyVerified: true };
		} finally {
			if (typeof customAdapter.close === "function") {
				await customAdapter.close();
			}
		}
	}

	const pkgByKind = {
		mssql_ro: "tedious",
		firebird_ro: "node-firebird",
		mysql_ro: "mysql2",
	};
	const pkgName = pkgByKind[kind];
	if (pkgName) {
		const loaded = tryLoadOptionalModule(pkgName, deps.driverOverrides, deps.moduleSearchPaths);
		if (!loaded.ok) {
			return {
				ok: false,
				connectorKind: kind,
				readOnlyVerified: true,
				missingDriver: pkgName,
				error: `${loaded.error} Используйте локальный дамп/CSV либо установите пакет ${pkgName}.`,
				tables: [],
				foreignKeys: [],
				warnings: [],
			};
		}
	}

	if (kind === "odata_1c") {
		const baseUrl = String(params.baseUrl || "").replace(/\/+$/, "");
		if (!baseUrl) {
			return { ok: false, connectorKind: "odata_1c", readOnlyVerified: true, error: "Не указан URL публикации 1С OData.", tables: [], foreignKeys: [], warnings: [] };
		}
		const metadataUrl = baseUrl.endsWith("$metadata") ? baseUrl : `${baseUrl}/odata/standard.odata/$metadata`;
		const headers = {};
		if (params.user && params.password !== undefined) {
			headers.Authorization = `Basic ${Buffer.from(`${params.user}:${params.password}`, "utf8").toString("base64")}`;
		} else if (params.token) {
			headers.Authorization = `Bearer ${params.token}`;
		}
		try {
			const fetchImpl = deps.fetchImpl || fetch;
			const res = await fetchImpl(metadataUrl, {
				method: "GET",
				headers,
				signal: AbortSignal.timeout(Math.min(Number(params.timeoutMs || 5000), 8000)),
			});
			if (!res.ok) {
				return {
					ok: false,
					connectorKind: "odata_1c",
					readOnlyVerified: true,
					error: `1С OData вернул HTTP ${res.status}`,
					tables: [],
					foreignKeys: [],
					warnings: [],
				};
			}
			const xmlText = await res.text();
			const tables = parseODataMetadataEntities(xmlText);
			return {
				ok: true,
				connectorKind: "odata_1c",
				readOnlyVerified: true,
				vendorHint: "onec",
				serverVersion: "1C:Enterprise OData",
				tables,
				foreignKeys: [],
				warnings: [],
			};
		} catch (err) {
			return {
				ok: false,
				connectorKind: "odata_1c",
				readOnlyVerified: true,
				error: err instanceof Error ? err.message : String(err),
				tables: [],
				foreignKeys: [],
				warnings: [],
			};
		}
	}

	return {
		ok: false,
		connectorKind: kind,
		readOnlyVerified: true,
		error: `Прямая проба для '${kind}' требует DI-адаптера или TS-коннектора.`,
		tables: [],
		foreignKeys: [],
		warnings: [],
	};
}

function parseODataMetadataEntities(xmlText) {
	const tables = [];
	const entityRegex = /<EntityType\s+Name="([^"]+)"[^>]*>([\s\S]*?)<\/EntityType>/gi;
	let match = entityRegex.exec(xmlText);
	while (match !== null) {
		const entityName = match[1];
		const body = match[2] || "";
		const propRegex = /<Property\s+Name="([^"]+)"(?:\s+Type="([^"]+)")?/gi;
		const columns = [];
		let propMatch = propRegex.exec(body);
		while (propMatch !== null) {
			columns.push({
				name: propMatch[1],
				declaredType: propMatch[2] || "Edm.String",
				nullable: true,
			});
			propMatch = propRegex.exec(body);
		}
		const watermarkColumn = pickWatermarkColumn(columns);
		tables.push({
			sourceKey: entityName,
			tableName: entityName,
			columns,
			estimatedRows: 0,
			supportsDeltaWatermark: Boolean(watermarkColumn),
			...(watermarkColumn ? { watermarkColumn } : {}),
			detectedEncoding: "utf-8",
		});
		match = entityRegex.exec(xmlText);
	}
	return tables;
}

module.exports = {
	MAX_STREAM_BATCH_ROWS,
	EMPTY_1C_GUID,
	scrubSecret,
	assertReadOnlySql,
	clampBatchSize,
	quoteIdentAnsi,
	quoteIdentMsSql,
	quoteIdentMysql,
	normalizeCellValue,
	normalizeRowObject,
	detectVendorHintFromTables,
	pickWatermarkColumn,
	pickPrimaryKeyColumn,
	listPrimaryKeyColumns,
	isBinaryDeclaredType,
	isUuidDeclaredType,
	isIntegerDeclaredType,
	coerceCursorValue,
	tryLoadOptionalModule,
	probeSqliteReadOnly,
	streamSqliteKeyset,
	probePostgresReadOnly,
	probeGenericSqlViaAdapter,
	parseODataMetadataEntities,
};
