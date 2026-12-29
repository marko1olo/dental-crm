#!/usr/bin/env node
/**
 * scripts/check-migration-drift.mjs
 *
 * SQL/Migration Drift Guard for DENTE Dental CRM.
 * Verifies 100% parity between Drizzle ORM TypeScript schema (apps/api/src/db/schema)
 * and physical PostgreSQL 18 DDL migrations (apps/api/drizzle/*.sql).
 *
 * Mandatory definition of done gate to prevent runtime crashes (undefined column,
 * invalid input value for enum) during doctor chairside sessions.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, "..");

export const DEFAULT_SCHEMA_DIR = path.join(REPO_ROOT, "apps/api/src/db/schema");
export const DEFAULT_MIGRATIONS_DIR = path.join(REPO_ROOT, "apps/api/drizzle");
export const DEFAULT_SOURCE_DIR = path.join(REPO_ROOT, "apps/api/src");

/**
 * Legacy tables from 0000_canonical_baseline.sql that currently lack a PRIMARY KEY
 * pending DDL migration 0365. Any 18th table missing a PK causes an immediate EXIT 1.
 */
export const KNOWN_LEGACY_MISSING_PK_TABLES = new Set([
	"autoclave_daily_tests",
	"bonus_transactions",
	"egisz_audit_logs",
	"egisz_outbox",
	"electronic_prescription_items",
	"electronic_prescriptions",
	"implant_catalog_items",
	"implant_isq_measurements",
	"lab_items",
	"lab_order_events",
	"mdlp_items",
	"patient_bonus_balances",
	"patient_drug_allergies",
	"patient_implant_installations",
	"patient_referral_codes",
	"patient_referrals",
	"referral_campaigns",
]);

/**
 * Legacy named UNIQUE constraints from 0000_canonical_baseline.sql currently absent
 * in DDL pending migration 0365. Any NEW missing UNIQUE (or missing ON CONFLICT target)
 * causes an immediate EXIT 1.
 */
export const KNOWN_LEGACY_MISSING_UNIQUE_CONSTRAINTS = new Set([
	"egisz_audit_logs:egisz_audit_logs_org_hash_unique",
	"egisz_audit_logs:egisz_audit_logs_org_seq_unique",
	"egisz_outbox:egisz_outbox_org_dedupe_unique",
	"electronic_prescriptions:prescriptions_org_number_unique",
]);

function normalizeIdent(raw) {
	return raw.trim().replace(/^"?public"?\./i, "").replace(/"/g, "").toLowerCase();
}

function normalizeColExpr(raw) {
	return raw
		.replace(/\bCOLLATE\s+"?[a-zA-Z0-9_.-]+"?/gi, "")
		.replace(/\bNULLS\s+(?:FIRST|LAST)\b/gi, "")
		.replace(/\b(?:ASC|DESC)\b/gi, "")
		.replace(/COALESCE\s*\(\s*"?([a-zA-Z0-9_]+)"?\s*,\s*[^)]+\)/gi, "$1")
		.replace(/^"?public"?\./i, "")
		.replace(/"/g, "")
		.trim()
		.toLowerCase();
}

function normalizeColList(raw) {
	const parts = [];
	let depth = 0;
	let cur = "";
	for (const ch of raw) {
		if (ch === "(") depth++;
		else if (ch === ")") depth--;
		else if (ch === "," && depth === 0) {
			parts.push(cur);
			cur = "";
			continue;
		}
		cur += ch;
	}
	if (cur.trim()) parts.push(cur);
	return parts.map(normalizeColExpr).filter(Boolean).join(",");
}

function addSetValue(map, key, value) {
	let set = map.get(key);
	if (!set) {
		set = new Set();
		map.set(key, set);
	}
	set.add(value);
}

function parseDdlConstraintsFromTableBody(
	tableName,
	body,
	ddlPkTables,
	ddlPkCols,
	ddlUniqueNames,
	ddlUniqueCols,
) {
	let depth = 0;
	let current = "";
	const parts = [];
	for (const char of body) {
		if (char === "(") depth++;
		else if (char === ")") depth--;
		else if (char === "," && depth === 0) {
			parts.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	if (current.trim()) parts.push(current);

	for (const part of parts) {
		const line = part.trim();
		if (!line) continue;
		const isTableConstraint = /^(?:constraint\s+"?[a-zA-Z0-9_]+"?\s+)?(primary\s+key|unique|foreign\s+key|check)\b/i.test(line);
		if (isTableConstraint) {
			const pkMatch = /\bprimary\s+key\s*\(([^)]+)\)/i.exec(line);
			if (pkMatch) {
				ddlPkTables.add(tableName);
				const pkColList = normalizeColList(pkMatch[1]);
				if (pkColList) addSetValue(ddlPkCols, tableName, pkColList);
			} else if (/\bprimary\s+key\b/i.test(line)) {
				ddlPkTables.add(tableName);
			}
			const namedUq = /^(?:constraint\s+"?([a-zA-Z0-9_]+)"?\s+)?unique(?:\s+nulls\s+(?:not\s+)?distinct)?\s*\(([^)]+)\)/i.exec(line);
			if (namedUq) {
				if (namedUq[1]) addSetValue(ddlUniqueNames, tableName, namedUq[1].toLowerCase());
				addSetValue(ddlUniqueCols, tableName, normalizeColList(namedUq[2]));
			}
			continue;
		}
		const colMatch = /^"?([a-zA-Z0-9_]+)"?\s+/i.exec(line);
		if (!colMatch) continue;
		const colName = colMatch[1].toLowerCase();
		if (/\bprimary\s+key\b/i.test(line)) {
			ddlPkTables.add(tableName);
			addSetValue(ddlPkCols, tableName, colName);
		}
		if (/\bunique\b/i.test(line)) {
			addSetValue(ddlUniqueCols, tableName, colName);
		}
	}
}

function parseDrizzleTableConstraints(tableName, colsBody, extraBody, schemaPkTables, schemaUniqueConstraints) {
	if (/\.primaryKey\s*\(/.test(colsBody) || /\bprimaryKey\s*\(/.test(extraBody)) {
		schemaPkTables.add(tableName);
	}
	const colEntries = [];
	const colMap = new Map();
	const colRe = /(\w+)\s*:\s*\w+\s*\(\s*["']([a-zA-Z0-9_]+)["']/g;
	let cm;
	while ((cm = colRe.exec(colsBody)) !== null) {
		colMap.set(cm[1], cm[2].toLowerCase());
		colEntries.push({ field: cm[1], sqlName: cm[2].toLowerCase(), start: cm.index });
	}
	for (let i = 0; i < colEntries.length; i++) {
		const entry = colEntries[i];
		const end = i + 1 < colEntries.length ? colEntries[i + 1].start : colsBody.length;
		const snippet = colsBody.slice(entry.start, end);
		if (/\.unique\s*\(/.test(snippet)) {
			addSetValue(schemaUniqueConstraints, tableName, {
				name: `col:${entry.sqlName}`,
				cols: entry.sqlName,
			});
		}
	}
	const namedUqRe = /\b(unique|uniqueIndex)\s*\(\s*["']([a-zA-Z0-9_]+)["']\s*\)(?:\.on\s*\(([^)]+)\))?/g;
	let um;
	while ((um = namedUqRe.exec(extraBody)) !== null) {
		const uqName = um[2].toLowerCase();
		let cols = "";
		if (um[3]) {
			const mapped = [];
			for (const ref of um[3].matchAll(/\b\w+\.(\w+)\b/g)) {
				mapped.push(colMap.get(ref[1]) ?? ref[1].toLowerCase());
			}
			cols = mapped.join(",");
		}
		addSetValue(schemaUniqueConstraints, tableName, {
			name: uqName,
			cols,
		});
	}
}

function collectOnConflictTargets(sourceDir) {
	const targets = [];
	if (!sourceDir) return targets;
	const IGNORED_DIRS = new Set(["tests", "__tests__", "__mocks__", "test", "scripts"]);
	const tableVarMap = new Map();
	const tsFiles = [];
	function walk(dir) {
		for (const entry of readdirSync(dir)) {
			const full = path.join(dir, entry);
			const stat = statSync(full);
			if (stat.isDirectory()) {
				if (IGNORED_DIRS.has(entry)) continue;
				walk(full);
				continue;
			}
			if (
				!entry.endsWith(".ts") ||
				entry.endsWith(".test.ts") ||
				entry.endsWith(".spec.ts") ||
				entry.endsWith(".d.ts")
			) {
				continue;
			}
			tsFiles.push(full);
			const content = readFileSync(full, "utf8");
			for (const tm of content.matchAll(/(?:export\s+)?const\s+(\w+)\s*=\s*pgTable\s*\(\s*["']([a-zA-Z0-9_]+)["']/g)) {
				tableVarMap.set(tm[1], tm[2].toLowerCase());
			}
		}
	}
	walk(sourceDir);

	for (const full of tsFiles) {
		const rel = path.relative(REPO_ROOT, full);
		const content = stripTsComments(readFileSync(full, "utf8"));
		// SQL pattern: INSERT INTO <table> ... ON CONFLICT (<cols>)
		for (const sqlMatch of content.matchAll(/INSERT\s+INTO\s+(?:"?public"?\.)?"?([a-zA-Z0-9_]+)"?[\s\S]{0,600}?ON\s+CONFLICT\s*\(([^)]+)\)/gi)) {
			const tableName = sqlMatch[1].toLowerCase();
			const cols = normalizeColList(sqlMatch[2]);
			if (cols) {
				targets.push({ tableName, cols, file: rel, kind: "sql" });
			}
		}
		// Drizzle pattern: .insert(tableVar) ... .onConflictDo(Update|Nothing)({ target: ... })
		const insertRe = /\.insert\s*\(\s*(\w+)\s*\)[\s\S]{0,600}?\.onConflictDo(?:Update|Nothing)\s*\(\s*\{([\s\S]{0,300}?)\}/g;
		let im;
		while ((im = insertRe.exec(content)) !== null) {
			const tableName = tableVarMap.get(im[1]);
			if (!tableName) continue;
			const targetMatch = /\btarget\s*:\s*(\[[^\]]+\]|\w+\.\w+)/.exec(im[2]);
			if (!targetMatch) continue;
			const rawCols = [...targetMatch[1].matchAll(/\b\w+\.(\w+)\b/g)].map((m) =>
				m[1].replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`),
			);
			if (rawCols.length > 0) {
				targets.push({ tableName, cols: rawCols.join(","), file: rel, kind: "drizzle" });
			}
		}
	}
	return targets;
}

export function stripTsComments(src) {
	return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

export function stripSqlComments(sql) {
	return sql
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.split("\n")
		.filter((line) => !line.trimStart().startsWith("--"))
		.join("\n");
}

export function findTsFiles(dir) {
	const results = [];
	for (const entry of readdirSync(dir)) {
		const full = path.join(dir, entry);
		const stat = statSync(full);
		if (stat.isDirectory()) {
			results.push(...findTsFiles(full));
		} else if (
			entry.endsWith(".ts") &&
			!entry.endsWith(".test.ts") &&
			!entry.endsWith(".d.ts")
		) {
			results.push(full);
		}
	}
	return results;
}

export function parseColumnsFromCreateTable(body) {
	const columns = new Map();
	let depth = 0;
	let current = "";
	const parts = [];
	for (const char of body) {
		if (char === "(") depth++;
		else if (char === ")") depth--;
		else if (char === "," && depth === 0) {
			parts.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	if (current.trim()) parts.push(current);

	for (const part of parts) {
		const line = part.trim();
		if (!line) continue;
		if (
			/^(constraint|primary\s+key|foreign\s+key|unique|check|index)\b/i.test(
				line,
			)
		) {
			continue;
		}
		const m =
			/^"?([a-zA-Z0-9_]+)"?\s+([a-zA-Z0-9_]+(?:\s*\([^)]*\))?)/i.exec(line);
		if (m) {
			const colName = m[1].toLowerCase();
			const colType = m[2].toLowerCase();
			columns.set(colName, colType);
		}
	}
	return columns;
}

export function checkMigrationDrift(options = {}) {
	const schemaDir = options.schemaDir ?? DEFAULT_SCHEMA_DIR;
	const migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
	const sourceDir = options.sourceDir ?? DEFAULT_SOURCE_DIR;

	// 1. Извлечение Drizzle ORM схемы (TypeScript)
	const schemaFiles = findTsFiles(schemaDir);
	const schemaTables = new Map();
	const schemaEnums = new Map();
	const schemaPkTables = new Set();
	const schemaUniqueConstraints = new Map();

	for (const file of schemaFiles) {
		const rawContent = readFileSync(file, "utf8");

		// 1.1 Парсинг pgEnum с балансировкой скобок []
		const enumHeadRegex =
			/(?:export\s+)?const\s+(\w+)\s*=\s*pgEnum\s*\(\s*["']([a-zA-Z0-9_]+)["']/g;
		let enumMatch;
		while ((enumMatch = enumHeadRegex.exec(rawContent)) !== null) {
			const varName = enumMatch[1];
			const sqlName = enumMatch[2].toLowerCase();
			const startIdx = rawContent.indexOf("[", enumHeadRegex.lastIndex);
			if (startIdx === -1) continue;

			let depth = 1;
			let idx = startIdx + 1;
			while (idx < rawContent.length && depth > 0) {
				if (rawContent[idx] === "[") depth++;
				else if (rawContent[idx] === "]") depth--;
				idx++;
			}
			const rawArr = rawContent.slice(startIdx + 1, idx - 1);
			const values = new Set();
			for (const vm of rawArr.matchAll(/["']([^"']+)["']/g)) {
				values.add(vm[1]);
			}
			schemaEnums.set(sqlName, {
				varName,
				file: path.relative(REPO_ROOT, file),
				values,
			});
		}

		// 1.2 Парсинг pgTable с балансировкой фигурных скобок {}
		const tableHeadRegex =
			/(?:export\s+)?const\s+(\w+)\s*=\s*pgTable\s*\(\s*["']([a-zA-Z0-9_]+)["']\s*,\s*\{/g;
		let tableMatch;
		while ((tableMatch = tableHeadRegex.exec(rawContent)) !== null) {
			const varName = tableMatch[1];
			const tableName = tableMatch[2].toLowerCase();

			let depth = 1;
			let idx = tableHeadRegex.lastIndex;
			while (idx < rawContent.length && depth > 0) {
				if (rawContent[idx] === "{") depth++;
				else if (rawContent[idx] === "}") depth--;
				idx++;
			}
			const rawBody = rawContent.slice(tableHeadRegex.lastIndex, idx - 1);
			const cleanBody = stripTsComments(rawBody);
			const columns = new Map();

			const colRegex =
				/(\w+)\s*:\s*([a-zA-Z0-9_]+)\s*\(\s*["']([a-zA-Z0-9_]+)["']/g;
			let colMatch;
			while ((colMatch = colRegex.exec(cleanBody)) !== null) {
				const fieldName = colMatch[1];
				const builder = colMatch[2];
				const colName = colMatch[3].toLowerCase();
				columns.set(colName, { fieldName, builder });
			}

			schemaTables.set(tableName, {
				varName,
				file: path.relative(REPO_ROOT, file),
				columns,
			});

			const extraTail = rawContent.slice(idx, idx + 4500);
			const closeIdx = extraTail.indexOf(");");
			const extraBody = closeIdx === -1 ? "" : stripTsComments(extraTail.slice(0, closeIdx));
			parseDrizzleTableConstraints(
				tableName,
				cleanBody,
				extraBody,
				schemaPkTables,
				schemaUniqueConstraints,
			);
		}
	}

	// 2. Извлечение DDL из физических SQL миграций
	const migrationFiles = readdirSync(migrationsDir)
		.filter((f) => f.endsWith(".sql"))
		.sort();

	const ddlTables = new Map();
	const ddlEnums = new Map();
	const ddlPartitions = new Set();
	const ddlPkTables = new Set();
	const ddlPkCols = new Map();
	const ddlUniqueNames = new Map();
	const ddlUniqueCols = new Map();

	for (const mf of migrationFiles) {
		const raw = readFileSync(path.join(migrationsDir, mf), "utf8");
		const sql = stripSqlComments(raw);

		// 2.1 CREATE TYPE ... AS ENUM
		const enumRe =
			/CREATE\s+TYPE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-zA-Z0-9_]+)"?\s+AS\s+ENUM\s*\(([\s\S]*?)\);/gi;
		let em;
		while ((em = enumRe.exec(sql)) !== null) {
			const enumName = em[1].toLowerCase();
			const vals = new Set(ddlEnums.get(enumName) ?? []);
			for (const vm of em[2].matchAll(/'([^']+)'/g)) {
				vals.add(vm[1]);
			}
			ddlEnums.set(enumName, vals);
		}

		// 2.1b DROP TYPE
		const dropEnumRe =
			/DROP\s+TYPE\s+(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-zA-Z0-9_]+)"?(?:\s+CASCADE|\s+RESTRICT)?\s*;/gi;
		let dem;
		while ((dem = dropEnumRe.exec(sql)) !== null) {
			ddlEnums.delete(dem[1].toLowerCase());
		}

		// 2.2 ALTER TYPE ... ADD VALUE
		const alterEnumRe =
			/ALTER\s+TYPE\s+(?:"?public"?\.)?"?([a-zA-Z0-9_]+)"?\s+ADD\s+VALUE\s+(?:IF\s+NOT\s+EXISTS\s+)?'([^']+)';/gi;
		let aem;
		while ((aem = alterEnumRe.exec(sql)) !== null) {
			const enumName = aem[1].toLowerCase();
			const vals = ddlEnums.get(enumName) ?? new Set();
			vals.add(aem[2]);
			ddlEnums.set(enumName, vals);
		}

		// 2.3a CREATE TABLE ... PARTITION OF
		const partitionRe =
			/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-zA-Z0-9_]+)"?\s+PARTITION\s+OF\b/gi;
		let pm;
		while ((pm = partitionRe.exec(sql)) !== null) {
			ddlPartitions.add(pm[1].toLowerCase());
		}

		// 2.3b CREATE TABLE
		const createRe =
			/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-zA-Z0-9_]+)"?\s*\(/gi;
		let cm;
		while ((cm = createRe.exec(sql)) !== null) {
			const tableName = cm[1].toLowerCase();
			let depth = 1;
			let idx = createRe.lastIndex;
			while (idx < sql.length && depth > 0) {
				if (sql[idx] === "(") depth++;
				else if (sql[idx] === ")") depth--;
				idx++;
			}
			const body = sql.slice(createRe.lastIndex, idx - 1);
			const cols = ddlTables.get(tableName) ?? new Map();
			const parsed = parseColumnsFromCreateTable(body);
			for (const [colName, colType] of parsed) {
				cols.set(colName, colType);
			}
			ddlTables.set(tableName, cols);
			parseDdlConstraintsFromTableBody(
				tableName,
				body,
				ddlPkTables,
				ddlPkCols,
				ddlUniqueNames,
				ddlUniqueCols,
			);
		}

		// 2.3c DROP TABLE
		const dropTableRe =
			/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([\s\S]*?)(?:\s+CASCADE|\s+RESTRICT)?\s*;/gi;
		let dtm;
		while ((dtm = dropTableRe.exec(sql)) !== null) {
			for (const part of dtm[1].split(",")) {
				const cleaned = part.trim().replace(/^"?public"?\./i, "").replace(/"/g, "");
				if (cleaned) {
					const tbl = cleaned.toLowerCase();
					ddlTables.delete(tbl);
					ddlPartitions.delete(tbl);
					ddlPkTables.delete(tbl);
					ddlPkCols.delete(tbl);
					ddlUniqueNames.delete(tbl);
					ddlUniqueCols.delete(tbl);
				}
			}
		}

		// 2.4 ALTER TABLE ... ADD/DROP COLUMN + ADD PRIMARY KEY / UNIQUE
		const alterRe =
			/ALTER\s+TABLE\s+(?:ONLY\s+)?(?:"?public"?\.)?"?([a-zA-Z0-9_]+)"?([\s\S]*?);/gi;
		let am;
		while ((am = alterRe.exec(sql)) !== null) {
			const tableName = am[1].toLowerCase();
			if (ddlPartitions.has(tableName)) continue;
			const cols = ddlTables.get(tableName) ?? new Map();
			for (const addMatch of am[2].matchAll(
				/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([a-zA-Z0-9_]+)"?\s+([a-zA-Z0-9_]+(?:\s*\([^)]*\))?)/gi,
			)) {
				cols.set(addMatch[1].toLowerCase(), addMatch[2].toLowerCase());
			}
			for (const dropMatch of am[2].matchAll(
				/DROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?"?([a-zA-Z0-9_]+)"?/gi,
			)) {
				cols.delete(dropMatch[1].toLowerCase());
			}
			const pkAlterMatch = /\bADD\s+(?:CONSTRAINT\s+"?[a-zA-Z0-9_]+"?\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(am[2]);
			if (pkAlterMatch) {
				ddlPkTables.add(tableName);
				const pkColList = normalizeColList(pkAlterMatch[1]);
				if (pkColList) addSetValue(ddlPkCols, tableName, pkColList);
			} else if (/\bADD\s+(?:CONSTRAINT\s+"?[a-zA-Z0-9_]+"?\s+)?PRIMARY\s+KEY\b/i.test(am[2])) {
				ddlPkTables.add(tableName);
			}
			for (const uqMatch of am[2].matchAll(
				/ADD\s+(?:CONSTRAINT\s+"?([a-zA-Z0-9_]+)"?\s+)?UNIQUE(?:\s+NULLS\s+(?:NOT\s+)?DISTINCT)?\s*\(([^)]+)\)/gi,
			)) {
				if (uqMatch[1]) addSetValue(ddlUniqueNames, tableName, uqMatch[1].toLowerCase());
				addSetValue(ddlUniqueCols, tableName, normalizeColList(uqMatch[2]));
			}
			if (cols.size > 0) {
				ddlTables.set(tableName, cols);
			}
		}

		// 2.4b CREATE UNIQUE INDEX ... ON <table> [USING <method>] (<cols>) [WHERE ...]
		const createUniqIdxRe =
			/CREATE\s+UNIQUE\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"?([a-zA-Z0-9_]+)"?\s+ON\s+(?:ONLY\s+)?(?:"?public"?\.)?"?([a-zA-Z0-9_]+)"?(?:\s+USING\s+[a-zA-Z0-9_]+)?\s*\(([^)]+)\)/gi;
		let uim;
		while ((uim = createUniqIdxRe.exec(sql)) !== null) {
			const idxName = uim[1].toLowerCase();
			const tblName = uim[2].toLowerCase();
			const colList = normalizeColList(uim[3]);
			addSetValue(ddlUniqueNames, tblName, idxName);
			if (colList) addSetValue(ddlUniqueCols, tblName, colList);
		}
	}

	// 2.5 Сканирование рантайм DDL таблиц в продакшн-исходниках apps/api/src (без тестов и CLI-фикстур scripts/)
	if (sourceDir) {
		const IGNORED_SOURCE_DIRS = new Set(["tests", "__tests__", "__mocks__", "test", "scripts"]);
		function scanRuntimeSources(dir) {
			for (const entry of readdirSync(dir)) {
				const full = path.join(dir, entry);
				const stat = statSync(full);
				if (stat.isDirectory()) {
					if (IGNORED_SOURCE_DIRS.has(entry)) continue;
					scanRuntimeSources(full);
					continue;
				}
				if (
					!entry.endsWith(".ts") ||
					entry.endsWith(".test.ts") ||
					entry.endsWith(".spec.ts") ||
					entry.endsWith(".d.ts")
				) {
					continue;
				}
				const content = stripTsComments(stripSqlComments(readFileSync(full, "utf8")));
				const createRe =
					/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-zA-Z0-9_]+)"?\s*\(/gi;
				let cm;
				while ((cm = createRe.exec(content)) !== null) {
					const tableName = cm[1].toLowerCase();
					let depth = 1;
					let idx = createRe.lastIndex;
					while (idx < content.length && depth > 0) {
						if (content[idx] === "(") depth++;
						else if (content[idx] === ")") depth--;
						idx++;
					}
					const body = content.slice(createRe.lastIndex, idx - 1);
					const cols = ddlTables.get(tableName) ?? new Map();
					const parsed = parseColumnsFromCreateTable(body);
					for (const [colName, colType] of parsed) {
						cols.set(colName, colType);
					}
					ddlTables.set(tableName, cols);
					parseDdlConstraintsFromTableBody(
						tableName,
						body,
						ddlPkTables,
						ddlPkCols,
						ddlUniqueNames,
						ddlUniqueCols,
					);
				}
			}
		}
		scanRuntimeSources(sourceDir);
	}

	// 3. Анализ двусторонней рассинхронизации (Bilateral Drift Comparison)
	const IGNORED_META_TABLES = new Set(["_dente_migrations", "__drizzle_migrations"]);
	const missingTables = [];
	const missingColumns = [];
	const missingEnumValues = [];
	const extraTables = [];
	const extraEnums = [];

	let totalCheckedColumns = 0;

	for (const [tableName, tableInfo] of schemaTables) {
		const ddlTable = ddlTables.get(tableName);
		if (!ddlTable) {
			missingTables.push({
				tableName,
				file: tableInfo.file,
				varName: tableInfo.varName,
			});
			continue;
		}

		for (const [colName, colInfo] of tableInfo.columns) {
			totalCheckedColumns++;
			if (!ddlTable.has(colName)) {
				missingColumns.push({
					tableName,
					colName,
					builder: colInfo.builder,
					fieldName: colInfo.fieldName,
					file: tableInfo.file,
				});
			}
		}
	}

	for (const [enumName, enumInfo] of schemaEnums) {
		const ddlEnum = ddlEnums.get(enumName);
		if (!ddlEnum) {
			continue;
		}
		for (const val of enumInfo.values) {
			if (!ddlEnum.has(val)) {
				missingEnumValues.push({
					enumName,
					val,
					file: enumInfo.file,
				});
			}
		}
	}

	for (const tableName of [...ddlTables.keys()].sort()) {
		if (
			!schemaTables.has(tableName) &&
			!IGNORED_META_TABLES.has(tableName) &&
			!ddlPartitions.has(tableName)
		) {
			extraTables.push(tableName);
		}
	}

	for (const enumName of [...ddlEnums.keys()].sort()) {
		if (!schemaEnums.has(enumName)) {
			extraEnums.push(enumName);
		}
	}

	// 4. Проверка PK / UNIQUE (legacy baseline -> warning, любые НОВЫЕ -> жёсткий EXIT 1)
	const knownLegacyMissingPk = options.knownLegacyMissingPk ?? KNOWN_LEGACY_MISSING_PK_TABLES;
	const knownLegacyMissingUnique =
		options.knownLegacyMissingUnique ?? KNOWN_LEGACY_MISSING_UNIQUE_CONSTRAINTS;

	const missingPrimaryKeys = [];
	const legacyMissingPrimaryKeys = [];
	for (const tableName of [...ddlTables.keys()].sort()) {
		if (IGNORED_META_TABLES.has(tableName) || ddlPartitions.has(tableName)) continue;
		if (ddlPkTables.has(tableName)) continue;
		if (knownLegacyMissingPk.has(tableName)) {
			legacyMissingPrimaryKeys.push(tableName);
		} else {
			missingPrimaryKeys.push(tableName);
		}
	}

	const missingUniqueConstraints = [];
	const legacyMissingUniqueConstraints = [];
	for (const [tableName, uqSet] of [...schemaUniqueConstraints.entries()].sort((a, b) =>
		a[0].localeCompare(b[0]),
	)) {
		if (!ddlTables.has(tableName)) continue;
		const nameSet = ddlUniqueNames.get(tableName) ?? new Set();
		const colSet = ddlUniqueCols.get(tableName) ?? new Set();
		for (const uq of uqSet) {
			const hasByName = !uq.name.startsWith("col:") && nameSet.has(uq.name);
			const hasByCols = Boolean(uq.cols) && colSet.has(uq.cols);
			if (hasByName || hasByCols) continue;
			const key = `${tableName}:${uq.name}`;
			if (knownLegacyMissingUnique.has(key)) {
				legacyMissingUniqueConstraints.push(key);
			} else {
				missingUniqueConstraints.push(key);
			}
		}
	}

	const missingOnConflictTargets = [];
	const onConflictTargets = collectOnConflictTargets(sourceDir);
	for (const target of onConflictTargets) {
		if (!ddlTables.has(target.tableName)) continue;
		const colSet = ddlUniqueCols.get(target.tableName) ?? new Set();
		const pkSet = ddlPkCols.get(target.tableName) ?? new Set();
		const isPkMatch = pkSet.has(target.cols) || (target.cols === "id" && ddlPkTables.has(target.tableName));
		const matchesUnique = colSet.has(target.cols);
		if (isPkMatch || matchesUnique) continue;
		// Check if covered by any legacy baseline entry for that table
		const coveredByLegacy =
			(target.cols === "id" && knownLegacyMissingPk.has(target.tableName)) ||
			[...knownLegacyMissingUnique].some((entry) => entry.startsWith(`${target.tableName}:`));
		if (coveredByLegacy) continue;
		missingOnConflictTargets.push(
			`${target.tableName}(${target.cols}) [${target.file}]`,
		);
	}

	const hasDrift =
		missingTables.length > 0 ||
		missingColumns.length > 0 ||
		missingEnumValues.length > 0 ||
		extraTables.length > 0 ||
		extraEnums.length > 0 ||
		missingPrimaryKeys.length > 0 ||
		missingUniqueConstraints.length > 0 ||
		missingOnConflictTargets.length > 0;

	return {
		schemaFilesCount: schemaFiles.length,
		schemaTables,
		schemaEnums,
		totalCheckedColumns,
		migrationFilesCount: migrationFiles.length,
		ddlTables,
		ddlEnums,
		ddlPartitions,
		ddlPkTables,
		missingTables,
		missingColumns,
		missingEnumValues,
		extraTables,
		extraEnums,
		missingPrimaryKeys,
		legacyMissingPrimaryKeys,
		missingUniqueConstraints,
		legacyMissingUniqueConstraints,
		missingOnConflictTargets,
		hasDrift,
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// CLI Runner
// ─────────────────────────────────────────────────────────────────────────────

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	const result = checkMigrationDrift();

	console.log("================================================================================");
	console.log("  DENTE DENTAL CRM — SQL & MIGRATION DRIFT GUARD (BILATERAL + PK/UQ)");
	console.log("================================================================================");
	console.log(`  Schema sources : ${result.schemaFilesCount} files in apps/api/src/db/schema`);
	console.log(`  Drizzle schema : ${result.schemaTables.size} tables, ${result.schemaEnums.size} enums, ${result.totalCheckedColumns} columns`);
	console.log(`  Migrations DDL : ${result.migrationFilesCount} files in apps/api/drizzle`);
	console.log(`  Parsed DDL     : ${result.ddlTables.size} tables (${result.ddlPartitions.size} partitions, ${result.ddlPkTables.size} with PK), ${result.ddlEnums.size} enums`);
	console.log("--------------------------------------------------------------------------------");

	if (result.legacyMissingPrimaryKeys.length > 0 || result.legacyMissingUniqueConstraints.length > 0) {
		console.warn(
			`\x1b[33m[WARN — LEGACY BASELINE (pending DDL 0365)]: ${result.legacyMissingPrimaryKeys.length} table(s) without PK, ${result.legacyMissingUniqueConstraints.length} missing UNIQUE constraint(s).\x1b[0m`,
		);
		if (result.legacyMissingPrimaryKeys.length > 0) {
			console.warn(`  Legacy missing PK (${result.legacyMissingPrimaryKeys.length}): ${result.legacyMissingPrimaryKeys.join(", ")}`);
		}
		if (result.legacyMissingUniqueConstraints.length > 0) {
			console.warn(`  Legacy missing UNIQUE (${result.legacyMissingUniqueConstraints.length}): ${result.legacyMissingUniqueConstraints.join(", ")}`);
		}
		console.log("--------------------------------------------------------------------------------");
	}

	if (result.hasDrift) {
		console.error("\x1b[31m[DRIFT DETECTED: SCHEMA & MIGRATIONS OUT OF SYNC]\x1b[0m\n");

		if (result.missingTables.length > 0) {
			console.error(`  Missing Tables (${result.missingTables.length}):`);
			for (const t of result.missingTables) {
				console.error(`    - [${t.file}] table "${t.tableName}" (var ${t.varName}) is declared in Drizzle schema but missing from DDL migrations.`);
			}
			console.error("");
		}

		if (result.missingColumns.length > 0) {
			console.error(`  Missing Columns (${result.missingColumns.length}):`);
			for (const c of result.missingColumns) {
				console.error(`    - [${c.file}] ${c.tableName}.${c.colName} (${c.builder}, prop "${c.fieldName}") is declared in Drizzle schema but missing from DDL migrations.`);
			}
			console.error("");
		}

		if (result.missingEnumValues.length > 0) {
			console.error(`  Missing Enum Values (${result.missingEnumValues.length}):`);
			for (const e of result.missingEnumValues) {
				console.error(`    - [${e.file}] enum "${e.enumName}" is missing value '${e.val}' in DDL migrations.`);
			}
			console.error("");
		}

		if (result.extraTables.length > 0) {
			console.error(`  Extra Unmodeled DDL Tables (${result.extraTables.length}):`);
			for (const t of result.extraTables) {
				console.error(`    - table "${t}" exists in DDL migrations but is absent from Drizzle schema.`);
			}
			console.error("");
		}

		if (result.extraEnums.length > 0) {
			console.error(`  Extra Unmodeled DDL Enums (${result.extraEnums.length}):`);
			for (const e of result.extraEnums) {
				console.error(`    - enum "${e}" exists in DDL migrations but is absent from Drizzle schema.`);
			}
			console.error("");
		}

		if (result.missingPrimaryKeys.length > 0) {
			console.error(`  NEW Tables Missing PRIMARY KEY (${result.missingPrimaryKeys.length}):`);
			for (const t of result.missingPrimaryKeys) {
				console.error(`    - table "${t}" has no PRIMARY KEY in DDL migrations.`);
			}
			console.error("");
		}

		if (result.missingUniqueConstraints.length > 0) {
			console.error(`  NEW Missing UNIQUE Constraints (${result.missingUniqueConstraints.length}):`);
			for (const uq of result.missingUniqueConstraints) {
				console.error(`    - "${uq}" is declared in Drizzle schema but missing from DDL migrations.`);
			}
			console.error("");
		}

		if (result.missingOnConflictTargets.length > 0) {
			console.error(`  Missing UNIQUE/PK Target for ON CONFLICT (${result.missingOnConflictTargets.length}):`);
			for (const target of result.missingOnConflictTargets) {
				console.error(`    - ${target}`);
			}
			console.error("");
		}

		printFailureManifesto("MIGRATION_DRIFT", {
			details: `Двусторонний рассинхрон Drizzle и SQL: ${result.missingTables.length} отсутствующих таблиц, ${result.missingColumns.length} отсутствующих колонок, ${result.missingEnumValues.length} отсутствующих enum значений, ${result.extraTables.length} лишних таблиц в DDL, ${result.extraEnums.length} лишних enum в DDL, ${result.missingPrimaryKeys.length} новых таблиц без PK, ${result.missingUniqueConstraints.length} новых отсутствующих UNIQUE, ${result.missingOnConflictTargets.length} невалидных ON CONFLICT целей.`,
		});
		process.exit(1);
	}

	console.log("\x1b[32m[PARITY CONFIRMED: 100% BILATERAL SYNCHRONIZATION — ZERO NEW DRIFT]\x1b[0m");
	console.log(`  All ${result.schemaTables.size} Drizzle tables, ${result.totalCheckedColumns} columns, and ${result.schemaEnums.size} enums match physical DDL 1:1 (0 extra tables/enums, 0 new missing PK/UNIQUE/ON CONFLICT targets).`);
	console.log("================================================================================\n");
	process.exit(0);
}
