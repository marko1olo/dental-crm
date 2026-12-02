/**
 * apps/api/src/migration/connectors/sqlReadOnlyGuard.ts
 *
 * Strict read-only guard, identifier quoting, flat row normalization,
 * dynamic optional driver loading, and schema vendor-hint inference for M4 DB connectors.
 */

import { createRequire } from "node:module";
import type { SourceColumnDescriptor } from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("migrationConnectorGuard");

export const MAX_CONNECTOR_BATCH_ROWS = 250;
export const EMPTY_1C_GUID = "00000000-0000-0000-0000-000000000000";

const FORBIDDEN_MUTATION_SQL_REGEX =
	/\b(insert|update|delete|drop|alter|create|truncate|merge|replace|upsert|grant|revoke|exec|execute|call|attach|detach|vacuum|reindex|into\s+outfile|into\s+dumpfile|copy\s+.+\s+to)\b/i;

const ALLOWED_READ_PREFIX_REGEX = /^(select|with|pragma|show|declare|fetch)\b/i;

export class ReadOnlySqlViolationError extends Error {
	readonly code = "READ_ONLY_SQL_VIOLATION";

	constructor(message: string) {
		super(message);
		this.name = "ReadOnlySqlViolationError";
	}
}

export class MissingDriverPackageError extends Error {
	readonly code = "MISSING_DRIVER_PACKAGE";
	readonly packageName: string;

	constructor(packageName: string, detail?: string | undefined) {
		super(
			`Драйвер БД "${packageName}" не установлен в текущем окружении.${detail ? ` (${detail})` : ""} Подключите его опционально или используйте выгрузку/Electron-мост.`,
		);
		this.name = "MissingDriverPackageError";
		this.packageName = packageName;
	}
}

/**
 * Blocks any non-read-only SQL statement or stacked multi-statement query before
 * it ever reaches a source CRM database connection.
 */
export function assertReadOnlySql(sqlText: string): string {
	const trimmed = sqlText.trim();
	if (!trimmed) {
		throw new ReadOnlySqlViolationError("Пустой SQL-запрос запрещён.");
	}
	const withoutTrailingSemi = trimmed.replace(/;\s*$/, "");
	if (withoutTrailingSemi.includes(";")) {
		throw new ReadOnlySqlViolationError(
			"Запрещены составные SQL-запросы с точкой с запятой (strict READ ONLY).",
		);
	}
	if (FORBIDDEN_MUTATION_SQL_REGEX.test(withoutTrailingSemi)) {
		throw new ReadOnlySqlViolationError(
			"Запрещена мутирующая или DDL-инструкция против внешней БД (strict READ ONLY).",
		);
	}
	if (!ALLOWED_READ_PREFIX_REGEX.test(withoutTrailingSemi)) {
		throw new ReadOnlySqlViolationError(
			"Разрешены только read-only SQL запросы (SELECT / WITH / SHOW / PRAGMA / CURSOR).",
		);
	}
	return trimmed;
}

export function clampConnectorBatchSize(batchSize: number): number {
	if (!Number.isFinite(batchSize) || batchSize <= 0) {
		return MAX_CONNECTOR_BATCH_ROWS;
	}
	return Math.max(1, Math.min(Math.floor(batchSize), MAX_CONNECTOR_BATCH_ROWS));
}

export function quotePgIdentifier(name: string): string {
	return `"${name.replace(/"/g, '""')}"`;
}

export function quoteQualifiedPgTable(sourceKey: string): string {
	const parts = sourceKey.split(".").filter(Boolean);
	if (parts.length === 2) {
		return `${quotePgIdentifier(parts[0] ?? "")}.${quotePgIdentifier(parts[1] ?? "")}`;
	}
	return quotePgIdentifier(sourceKey);
}

export function quoteMsSqlIdentifier(name: string): string {
	return `[${name.replace(/\]/g, "]]")}]`;
}

export function quoteQualifiedMsSqlTable(sourceKey: string): string {
	const parts = sourceKey.split(".").filter(Boolean);
	if (parts.length === 2) {
		return `${quoteMsSqlIdentifier(parts[0] ?? "")}.${quoteMsSqlIdentifier(parts[1] ?? "")}`;
	}
	return quoteMsSqlIdentifier(sourceKey);
}

export function quoteMysqlIdentifier(name: string): string {
	return `\`${name.replace(/`/g, "``")}\``;
}

export function quoteQualifiedMysqlTable(sourceKey: string): string {
	const parts = sourceKey.split(".").filter(Boolean);
	if (parts.length === 2) {
		return `${quoteMysqlIdentifier(parts[0] ?? "")}.${quoteMysqlIdentifier(parts[1] ?? "")}`;
	}
	return quoteMysqlIdentifier(sourceKey);
}

export function quoteFirebirdIdentifier(name: string): string {
	return `"${name.replace(/"/g, '""')}"`;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readStringProp(obj: unknown, key: string): string | null {
	if (!isPlainObject(obj)) return null;
	const value = Reflect.get(obj, key);
	return typeof value === "string" ? value : null;
}

export function normalizeConnectorCell(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "string") {
		return value === EMPTY_1C_GUID ? null : value;
	}
	if (
		typeof value === "number" ||
		typeof value === "bigint" ||
		typeof value === "boolean"
	) {
		return String(value);
	}
	if (value instanceof Date) {
		return Number.isNaN(value.getTime()) ? null : value.toISOString();
	}
	if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
		const buf = Buffer.from(value);
		const text = buf.toString("utf8");
		const printable = text.replace(/[^\p{L}\p{N}\p{P}\p{Z}\n\r\t]/gu, "").length;
		if (buf.byteLength > 0 && text.length > 0 && printable / text.length > 0.9) {
			return text;
		}
		return `[binary ${buf.byteLength} bytes]`;
	}
	return JSON.stringify(value);
}

export function toFlatRowRecord(
	rawRow: unknown,
	columns?: readonly string[] | undefined,
): Record<string, string | null> {
	const out: Record<string, string | null> = {};
	if (!isPlainObject(rawRow)) return out;
	const keys =
		columns && columns.length > 0 ? columns : Object.keys(rawRow);
	for (const key of keys) {
		out[key] = normalizeConnectorCell(Reflect.get(rawRow, key));
	}
	return out;
}

export function detectVendorHintFromTableNames(
	tableNames: readonly string[],
): string | undefined {
	const joined = tableNames.map((t) => t.toLowerCase()).join(" ");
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

export function pickDeltaWatermarkColumn(
	columns: readonly SourceColumnDescriptor[],
): string | undefined {
	for (const col of columns) {
		const lower = col.name.toLowerCase();
		if (
			/(updated_at|modified_at|changed_at|date_edit|last_modified|timestamp|created_at)/.test(
				lower,
			)
		) {
			return col.name;
		}
	}
	return undefined;
}

export function pickPrimaryKeyColumn(
	columns: readonly SourceColumnDescriptor[],
): string | undefined {
	const explicitPk = columns.find((c) => c.isPrimaryKey === true);
	if (explicitPk) return explicitPk.name;
	const heuristic = columns.find((c) =>
		/^(id|rowid|pcode|dcode|client_id|patient_id|ref_key)$/i.test(c.name),
	);
	return heuristic?.name;
}

const cjsRequire = createRequire(import.meta.url);

export function loadOptionalDriver(
	packageName: string,
	injectedLoader?: ((name: string) => unknown) | undefined,
): unknown {
	if (injectedLoader) {
		return injectedLoader(packageName);
	}
	try {
		return cjsRequire(packageName);
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err), packageName },
			"[migrationConnector] Optional DB driver package missing",
		);
		throw new MissingDriverPackageError(
			packageName,
			err instanceof Error ? err.message : String(err),
		);
	}
}
