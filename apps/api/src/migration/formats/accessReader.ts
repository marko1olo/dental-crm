import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import MDBReader from "mdb-reader";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("migrationAccessReader");

/**
 * Верхний предел размера MS Access базы (.mdb / .accdb), которую допускается
 * загружать для постраничного разбора через MDBReader без OOM на 4 ГБ ОЗУ.
 */
export const MAX_ACCESS_FILE_BYTES = 150 * 1024 * 1024;
export const DEFAULT_ACCESS_BATCH_ROWS = 250;

export interface AccessTableSummary {
	name: string;
	columns: string[];
	rowCount: number;
}

export interface AccessDatabaseInspection {
	tables: AccessTableSummary[];
	warnings: string[];
	versionLabel: string;
}

export interface AccessParsedTable {
	name: string;
	columns: string[];
	rows: string[][];
	suspectRowNumbers: number[];
}

export interface AccessParsedDatabase {
	tables: AccessParsedTable[];
	warnings: string[];
	versionLabel: string;
}

const PRIORITY_TABLE_HINTS: ReadonlyArray<[RegExp, number]> = [
	[/(pacient|patient|пациент|klient|client|card|карт)/i, 100],
	[/(visit|priem|при[её]м|appoint|zapis|запис)/i, 70],
	[/(payment|oplat|плат[её]ж|invoice|schet|сч[её]т|kassa|касс)/i, 60],
	[/(service|uslug|услуг|price|прайс)/i, 45],
	[/(doctor|vrach|врач|staff|сотруд)/i, 40],
];

function scoreTableRelevance(table: AccessTableSummary): number {
	let score = table.rowCount > 0 ? Math.min(35, Math.log10(table.rowCount + 1) * 10) : 0;
	for (const [pattern, weight] of PRIORITY_TABLE_HINTS) {
		if (pattern.test(table.name)) score += weight;
	}
	return score;
}

/**
 * Читает файл в буфер потоком с жёстким лимитом байт (без fs.readFileSync и OOM).
 */
export async function readBoundedBuffer(
	filePath: string,
	maxBytes: number,
	formatLabel: string,
): Promise<Buffer> {
	const info = await stat(filePath);
	if (!info.isFile()) {
		throw new Error(`${formatLabel}: путь «${filePath}» не является файлом.`);
	}
	if (info.size > maxBytes) {
		const limitMb = Math.round(maxBytes / (1024 * 1024));
		throw new Error(
			`${formatLabel}: размер файла ${(info.size / (1024 * 1024)).toFixed(1)} МБ превышает предел ${limitMb} МБ.`,
		);
	}

	const chunks: Buffer[] = [];
	let totalBytes = 0;
	for await (const chunk of createReadStream(filePath, { highWaterMark: 256 * 1024 })) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		totalBytes += buf.byteLength;
		if (totalBytes > maxBytes) {
			const limitMb = Math.round(maxBytes / (1024 * 1024));
			throw new Error(`${formatLabel}: поток чтения превысил лимит ${limitMb} МБ.`);
		}
		chunks.push(buf);
	}
	return Buffer.concat(chunks, totalBytes);
}

async function resolveAccessBuffer(source: string | Buffer): Promise<Buffer> {
	if (Buffer.isBuffer(source)) {
		if (source.byteLength > MAX_ACCESS_FILE_BYTES) {
			const limitMb = Math.round(MAX_ACCESS_FILE_BYTES / (1024 * 1024));
			throw new Error(
				`База MS Access (${(source.byteLength / (1024 * 1024)).toFixed(1)} МБ) превышает предел ${limitMb} МБ.`,
			);
		}
		return source;
	}
	return await readBoundedBuffer(source, MAX_ACCESS_FILE_BYTES, "База MS Access");
}

export function detectAccessVersionLabel(buffer: Buffer): string {
	if (buffer.length >= 19 && buffer.subarray(4, 19).toString("latin1") === "Standard Jet DB") {
		return "Jet 4 (Access 2000–2003)";
	}
	if (buffer.length >= 23 && buffer.subarray(4, 23).toString("latin1") === "Standard ACE DB") {
		return "ACE (Access 2007+)";
	}
	if (buffer.length >= 19 && buffer.subarray(4, 19).toString("latin1").startsWith("Standard Jet")) {
		return "Jet 3 (Access 97)";
	}
	return "MS Access";
}

function formatAccessCell(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (value instanceof Date) {
		return Number.isNaN(value.getTime()) ? "" : value.toISOString();
	}
	if (Buffer.isBuffer(value)) {
		if (value.byteLength === 0) return "";
		const decoded = value.toString("utf8");
		if (!decoded.includes("\u0000") && !decoded.includes("\ufffd")) {
			return decoded.trim();
		}
		return `[binary ${value.byteLength} bytes]`;
	}
	if (typeof value === "boolean") return value ? "true" : "false";
	if (typeof value === "number" || typeof value === "bigint") return String(value);
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
}

function findSuspectRows(rows: string[][]): number[] {
	const suspect: number[] = [];
	rows.forEach((row, index) => {
		if (row.some((cell) => cell.includes("\ufffd"))) {
			suspect.push(index + 1);
		}
	});
	return suspect;
}

export function rankAccessTables(tables: AccessTableSummary[]): AccessTableSummary[] {
	return [...tables].sort((left, right) => {
		const diff = scoreTableRelevance(right) - scoreTableRelevance(left);
		if (diff !== 0) return diff;
		return right.rowCount - left.rowCount;
	});
}

function openAccessReader(buffer: Buffer, password?: string): MDBReader {
	try {
		return password ? new MDBReader(buffer, { password }) : new MDBReader(buffer);
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), sizeBytes: buffer.byteLength },
			"[accessReader] Failed to open MS Access database buffer",
		);
		const msg = err instanceof Error ? err.message : String(err);
		if (/password|encrypt|cipher/i.test(msg)) {
			throw new Error(
				"База MS Access защищена паролем или нестандартным шифрованием. Снимите пароль в Access либо выгрузите таблицы в CSV.",
			);
		}
		throw new Error(`Не удалось открыть базу MS Access: ${msg}`);
	}
}

export async function inspectAccessDatabase(
	source: string | Buffer,
	options?: { password?: string | undefined },
): Promise<AccessDatabaseInspection> {
	const buffer = await resolveAccessBuffer(source);
	const versionLabel = detectAccessVersionLabel(buffer);
	const reader = openAccessReader(buffer, options?.password);
	const warnings: string[] = [];
	const tables: AccessTableSummary[] = [];

	const tableNames = reader.getTableNames({
		normalTables: true,
		systemTables: false,
		linkedTables: false,
	});

	for (const tableName of tableNames) {
		try {
			const table = reader.getTable(tableName);
			tables.push({
				name: tableName,
				columns: table.getColumnNames(),
				rowCount: table.rowCount,
			});
		} catch (tableErr: unknown) {
			logger.warn(
				{ err: safeLogError(tableErr), tableName },
				"[accessReader] Skipped unreadable Access table metadata",
			);
			warnings.push(
				`Таблица «${tableName}» не прочитана (${tableErr instanceof Error ? tableErr.message : String(tableErr)}).`,
			);
		}
	}

	if (tables.length === 0) {
		warnings.push("В базе MS Access не найдено пользовательских таблиц.");
	}

	return { tables, warnings, versionLabel };
}

export async function readAccessTableSample(
	source: string | Buffer,
	tableName: string,
	limit = 2000,
	options?: { password?: string | undefined },
): Promise<{ columns: string[]; rows: string[][] }> {
	const buffer = await resolveAccessBuffer(source);
	const reader = openAccessReader(buffer, options?.password);
	const table = reader.getTable(tableName);
	const columns = table.getColumnNames();
	const rawRows = table.getData({
		columns,
		rowOffset: 0,
		rowLimit: Math.max(0, limit),
	});
	const rows = rawRows.map((record) =>
		columns.map((col) => formatAccessCell(record[col])),
	);
	return { columns, rows };
}

export async function* streamAccessTableBatches(
	source: string | Buffer,
	tableName: string,
	batchRows = DEFAULT_ACCESS_BATCH_ROWS,
	options?: { password?: string | undefined },
): AsyncGenerator<{ columns: string[]; rows: string[][]; firstRowNumber: number }> {
	const buffer = await resolveAccessBuffer(source);
	const reader = openAccessReader(buffer, options?.password);
	const table = reader.getTable(tableName);
	const columns = table.getColumnNames();
	const safeBatch = Math.max(1, Math.min(batchRows, DEFAULT_ACCESS_BATCH_ROWS));
	const totalRows = Math.max(0, table.rowCount);

	for (let offset = 0; offset < totalRows; offset += safeBatch) {
		const rawRows = table.getData({
			columns,
			rowOffset: offset,
			rowLimit: safeBatch,
		});
		if (rawRows.length === 0) break;
		const rows = rawRows.map((record) =>
			columns.map((col) => formatAccessCell(record[col])),
		);
		yield {
			columns,
			rows,
			firstRowNumber: offset + 1,
		};
		if (rawRows.length < safeBatch) break;
	}
}

export async function parseAccessDatabase(
	source: string | Buffer,
	sourceName: string,
	options?: { password?: string | undefined; maxRowsPerTable?: number | undefined },
): Promise<AccessParsedDatabase> {
	const buffer = await resolveAccessBuffer(source);
	const versionLabel = detectAccessVersionLabel(buffer);
	const reader = openAccessReader(buffer, options?.password);
	const warnings: string[] = [];
	const tableNames = reader.getTableNames({
		normalTables: true,
		systemTables: false,
		linkedTables: false,
	});

	const summaries: AccessTableSummary[] = [];
	for (const name of tableNames) {
		try {
			const table = reader.getTable(name);
			summaries.push({
				name,
				columns: table.getColumnNames(),
				rowCount: table.rowCount,
			});
		} catch (tableErr: unknown) {
			logger.warn(
				{ err: safeLogError(tableErr), tableName: name },
				"[accessReader] Skipped unreadable Access table",
			);
			warnings.push(
				`Таблица «${name}» пропущена: ${tableErr instanceof Error ? tableErr.message : String(tableErr)}.`,
			);
		}
	}

	const ranked = rankAccessTables(summaries);
	const parsedTables: AccessParsedTable[] = [];
	const rowLimit = options?.maxRowsPerTable ?? 50_000;

	for (const summary of ranked) {
		if (summary.columns.length === 0) continue;
		const table = reader.getTable(summary.name);
		const rows: string[][] = [];
		const targetCount = Math.min(summary.rowCount, rowLimit);
		for (let offset = 0; offset < targetCount; offset += DEFAULT_ACCESS_BATCH_ROWS) {
			const limit = Math.min(DEFAULT_ACCESS_BATCH_ROWS, targetCount - offset);
			const batch = table.getData({
				columns: summary.columns,
				rowOffset: offset,
				rowLimit: limit,
			});
			if (batch.length === 0) break;
			for (const record of batch) {
				rows.push(summary.columns.map((col) => formatAccessCell(record[col])));
			}
		}
		if (summary.rowCount > rowLimit) {
			warnings.push(
				`Таблица «${summary.name}» содержит ${summary.rowCount} строк; в синхронном предпросмотре прочитаны первые ${rowLimit}.`,
			);
		}
		parsedTables.push({
			name: summary.name,
			columns: summary.columns,
			rows,
			suspectRowNumbers: findSuspectRows(rows),
		});
	}

	if (parsedTables.length === 0) {
		warnings.push(`В базе ${sourceName} (${versionLabel}) не найдено таблиц с данными.`);
	} else {
		warnings.unshift(`Прочитана база ${versionLabel}: ${parsedTables.length} таблиц(ы).`);
	}

	return {
		tables: parsedTables,
		warnings,
		versionLabel,
	};
}
