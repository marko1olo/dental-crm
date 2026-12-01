import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { TextDecoder } from "node:util";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { detectEncoding, normalizeDecodedText } from "../encoding.js";

const logger = createApiLogger("migrationSqlDumpLexer");

function stripLeadingSqlComments(statement: string): string {
	let rest = statement;
	for (;;) {
		rest = rest.trimStart();
		if (rest.startsWith("--")) {
			const nl = rest.indexOf("\n");
			if (nl === -1) return "";
			rest = rest.slice(nl + 1);
			continue;
		}
		if (rest.startsWith("/*")) {
			const end = rest.indexOf("*/", 2);
			if (end === -1) return "";
			rest = rest.slice(end + 2);
			continue;
		}
		return rest;
	}
}

/**
 * Безопасный потоковый лексер SQL-дампов (MySQL/MariaDB INSERT INTO, PostgreSQL COPY FROM stdin).
 *
 * КРИТИЧЕСКИЙ ИНВАРИАНТ БЕЗОПАСНОСТИ:
 * Чужой .sql файл НИКОГДА не исполняется в базе DENTE PostgreSQL 18!
 * Лексер читает текст потоком, извлекает схему колонок из CREATE TABLE / INSERT / COPY
 * и выдаёт табличные батчи <= 250 строк с поддержкой WIN1251/UTF-8, кавычек,
 * backslash-экранирования и многострочных строковых значений.
 */

export const SQL_DUMP_MAX_BATCH_ROWS = 250;
const MAX_STATEMENT_CHARS = 16 * 1024 * 1024;
const HEAD_PROBE_BYTES = 64 * 1024;

export interface SqlDumpBatch {
	readonly tableName: string;
	readonly columns: string[];
	readonly rows: string[][];
	readonly firstRowNumber: number;
}

export interface SqlDumpTableSummary {
	readonly tableName: string;
	readonly columns: string[];
	readonly sampleRows: string[][];
	readonly estimatedRowsRead: number;
}

export interface SqlDumpInspection {
	readonly detectedEncoding: string;
	readonly encodingConfidence: number;
	readonly tables: SqlDumpTableSummary[];
	readonly warnings: string[];
}

export interface StreamSqlDumpOptions {
	readonly encoding?: string | undefined;
	readonly targetTable?: string | undefined;
	readonly batchRows?: number | undefined;
	readonly maxRowsPerTable?: number | undefined;
}

function unquoteIdentifier(raw: string): string {
	const trimmed = raw.trim();
	if (
		(trimmed.startsWith("`") && trimmed.endsWith("`")) ||
		(trimmed.startsWith('"') && trimmed.endsWith('"'))
	) {
		return trimmed.slice(1, -1).replace(/""/g, '"').replace(/``/g, "`");
	}
	if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
		return trimmed.slice(1, -1);
	}
	return trimmed;
}

function normalizeTableIdentifier(rawIdentifier: string): string {
	const parts: string[] = [];
	let current = "";
	let quote: string | null = null;

	for (let i = 0; i < rawIdentifier.length; i += 1) {
		const ch = rawIdentifier[i] ?? "";
		if (quote !== null) {
			current += ch;
			if (
				(quote === "[" && ch === "]") ||
				(quote !== "[" && ch === quote)
			) {
				quote = null;
			}
			continue;
		}
		if (ch === "`" || ch === '"' || ch === "[") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === ".") {
			if (current.trim()) parts.push(unquoteIdentifier(current));
			current = "";
			continue;
		}
		current += ch;
	}
	if (current.trim()) parts.push(unquoteIdentifier(current));
	return parts[parts.length - 1] ?? unquoteIdentifier(rawIdentifier);
}

function splitTopLevelCommaList(text: string): string[] {
	const items: string[] = [];
	let current = "";
	let depth = 0;
	let quote: string | null = null;

	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i] ?? "";
		if (quote !== null) {
			current += ch;
			if (ch === "\\" && quote !== "[" && i + 1 < text.length) {
				i += 1;
				current += text[i] ?? "";
				continue;
			}
			if (
				(quote === "[" && ch === "]") ||
				(quote !== "[" && ch === quote)
			) {
				quote = null;
			}
			continue;
		}
		if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === "(") {
			depth += 1;
			current += ch;
			continue;
		}
		if (ch === ")") {
			if (depth > 0) depth -= 1;
			current += ch;
			continue;
		}
		if (ch === "," && depth === 0) {
			if (current.trim()) items.push(current.trim());
			current = "";
			continue;
		}
		current += ch;
	}
	if (current.trim()) items.push(current.trim());
	return items;
}

function parseCreateTableStatement(
	stmt: string,
): { tableName: string; columns: string[] } | null {
	const match =
		/^\s*CREATE\s+(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^(;\s]+)\s*\(([\s\S]*)\)\s*[^;]*$/i.exec(
			stmt,
		);
	if (!match) return null;

	const rawTable = match[1] ?? "";
	const body = match[2] ?? "";
	const tableName = normalizeTableIdentifier(rawTable);
	if (!tableName) return null;

	const columns: string[] = [];
	for (const entry of splitTopLevelCommaList(body)) {
		const trimmed = entry.trim();
		if (
			/^(?:PRIMARY\s+KEY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN\s+KEY|CHECK|FULLTEXT|SPATIAL|PARTITION|LIKE)\b/i.test(
				trimmed,
			)
		) {
			continue;
		}
		const colMatch = /^(`[^`]+`|"[^"]+"|\[[^\]]+\]|[^\s(]+)\s+/.exec(trimmed);
		if (colMatch?.[1]) {
			columns.push(unquoteIdentifier(colMatch[1]));
		}
	}

	return columns.length > 0 ? { tableName, columns } : null;
}

function decodeSqlEscapedChar(escaped: string): string {
	switch (escaped) {
		case "n":
			return "\n";
		case "r":
			return "\r";
		case "t":
			return "\t";
		case "b":
			return "\b";
		case "0":
			return "";
		case "Z":
			return "";
		case "\\":
			return "\\";
		case "'":
			return "'";
		case '"':
			return '"';
		default:
			return escaped;
	}
}

function parseInsertValuesBlock(valuesText: string): string[][] {
	const rows: string[][] = [];
	let i = 0;
	const len = valuesText.length;

	const skipWsAndComments = (): void => {
		while (i < len) {
			const ch = valuesText[i] ?? "";
			if (/\s/.test(ch)) {
				i += 1;
				continue;
			}
			if (ch === "-" && valuesText[i + 1] === "-") {
				const nl = valuesText.indexOf("\n", i + 2);
				i = nl === -1 ? len : nl + 1;
				continue;
			}
			if (ch === "/" && valuesText[i + 1] === "*") {
				const end = valuesText.indexOf("*/", i + 2);
				i = end === -1 ? len : end + 2;
				continue;
			}
			break;
		}
	};

	const parseQuotedString = (): string => {
		// Opening quote at i
		const quoteChar = valuesText[i] ?? "'";
		i += 1;
		let result = "";
		while (i < len) {
			const ch = valuesText[i] ?? "";
			if (ch === "\\" && quoteChar === "'") {
				if (i + 1 < len) {
					result += decodeSqlEscapedChar(valuesText[i + 1] ?? "");
					i += 2;
					continue;
				}
			}
			if (ch === quoteChar) {
				if (valuesText[i + 1] === quoteChar) {
					result += quoteChar;
					i += 2;
					continue;
				}
				i += 1;
				return result;
			}
			result += ch;
			i += 1;
		}
		return result;
	};

	const parseTuple = (): string[] => {
		const cells: string[] = [];
		// Consume '('
		i += 1;
		while (i < len) {
			skipWsAndComments();
			if (i >= len) break;
			if (valuesText[i] === ")") {
				i += 1;
				break;
			}
			if (valuesText[i] === ",") {
				cells.push("");
				i += 1;
				continue;
			}

			// Optional string prefix: N'...', E'...', _utf8'...'
			if (
				(valuesText[i] === "N" ||
					valuesText[i] === "n" ||
					valuesText[i] === "E" ||
					valuesText[i] === "e") &&
				valuesText[i + 1] === "'"
			) {
				i += 1;
				cells.push(parseQuotedString());
			} else if (valuesText[i] === "'") {
				cells.push(parseQuotedString());
			} else {
				// Unquoted token or expression until ',' or ')' at paren depth 0
				let token = "";
				let depth = 0;
				while (i < len) {
					const ch = valuesText[i] ?? "";
					if (ch === "'") {
						token += `'${parseQuotedString()}'`;
						continue;
					}
					if (ch === "(") {
						depth += 1;
						token += ch;
						i += 1;
						continue;
					}
					if (ch === ")") {
						if (depth === 0) break;
						depth -= 1;
						token += ch;
						i += 1;
						continue;
					}
					if (ch === "," && depth === 0) break;
					token += ch;
					i += 1;
				}
				const cleaned = token.trim();
				if (/^null$/i.test(cleaned)) {
					cells.push("");
				} else {
					cells.push(cleaned);
				}
			}

			skipWsAndComments();
			if (valuesText[i] === ",") {
				i += 1;
			} else if (valuesText[i] === ")") {
				i += 1;
				break;
			}
		}
		return cells;
	};

	while (i < len) {
		skipWsAndComments();
		if (i >= len) break;
		if (valuesText[i] === "(") {
			rows.push(parseTuple());
		} else if (valuesText[i] === "," || valuesText[i] === ";") {
			i += 1;
		} else {
			// Skip trailing clauses like ON DUPLICATE KEY UPDATE / ON CONFLICT
			break;
		}
	}

	return rows;
}

function parseInsertStatement(stmt: string): {
	tableName: string;
	columns: string[] | null;
	rows: string[][];
} | null {
	const headerMatch =
		/^\s*INSERT\s+(?:IGNORE\s+)?(?:INTO\s+)?([^\s(]+)\s*(?:\(([^)]+)\))?\s+VALUES\s+([\s\S]+)$/i.exec(
			stmt,
		);
	if (!headerMatch) return null;

	const tableName = normalizeTableIdentifier(headerMatch[1] ?? "");
	if (!tableName) return null;

	const rawCols = headerMatch[2];
	const columns = rawCols
		? splitTopLevelCommaList(rawCols).map((col) => unquoteIdentifier(col))
		: null;
	const valuesPart = headerMatch[3] ?? "";
	const rows = parseInsertValuesBlock(valuesPart);
	if (rows.length === 0) return null;

	return { tableName, columns, rows };
}

function parseCopyHeader(stmt: string): {
	tableName: string;
	columns: string[] | null;
} | null {
	const match =
		/^\s*COPY\s+([^\s(]+)\s*(?:\(([^)]+)\))?\s+FROM\s+stdin\b/i.exec(stmt);
	if (!match) return null;
	const tableName = normalizeTableIdentifier(match[1] ?? "");
	if (!tableName) return null;
	const rawCols = match[2];
	const columns = rawCols
		? splitTopLevelCommaList(rawCols).map((col) => unquoteIdentifier(col))
		: null;
	return { tableName, columns };
}

function unescapeCopyField(field: string): string {
	if (field === "\\N") return "";
	if (!field.includes("\\")) return field;
	let out = "";
	for (let i = 0; i < field.length; i += 1) {
		const ch = field[i] ?? "";
		if (ch === "\\" && i + 1 < field.length) {
			const next = field[i + 1] ?? "";
			switch (next) {
				case "t":
					out += "\t";
					i += 1;
					continue;
				case "n":
					out += "\n";
					i += 1;
					continue;
				case "r":
					out += "\r";
					i += 1;
					continue;
				case "b":
					out += "\b";
					i += 1;
					continue;
				case "f":
					out += "\f";
					i += 1;
					continue;
				case "v":
					out += "\v";
					i += 1;
					continue;
				case "\\":
					out += "\\";
					i += 1;
					continue;
				default:
					out += next;
					i += 1;
					continue;
			}
		}
		out += ch;
	}
	return out;
}

function normalizeRowWidth(row: string[], width: number): string[] {
	if (row.length === width) return row;
	if (row.length < width) {
		return [...row, ...Array<string>(width - row.length).fill("")];
	}
	return [...row.slice(0, width - 1), row.slice(width - 1).join(" ")];
}

function extractNextSqlStatement(buffer: string): {
	statement: string;
	consumed: number;
} | null {
	let inSingle = false;
	let inDouble = false;
	let inBacktick = false;
	let inLineComment = false;
	let inBlockComment = false;

	for (let i = 0; i < buffer.length; i += 1) {
		const ch = buffer[i] ?? "";
		const next = buffer[i + 1] ?? "";

		if (inLineComment) {
			if (ch === "\n") inLineComment = false;
			continue;
		}
		if (inBlockComment) {
			if (ch === "*" && next === "/") {
				inBlockComment = false;
				i += 1;
			}
			continue;
		}
		if (inSingle) {
			if (ch === "\\") {
				if (i + 1 >= buffer.length) return null;
				i += 1;
				continue;
			}
			if (ch === "'") {
				if (next === "'") {
					i += 1;
					continue;
				}
				if (i + 1 >= buffer.length) return null;
				inSingle = false;
			}
			continue;
		}
		if (inDouble) {
			if (ch === "\\") {
				if (i + 1 >= buffer.length) return null;
				i += 1;
				continue;
			}
			if (ch === '"') {
				if (next === '"') {
					i += 1;
					continue;
				}
				if (i + 1 >= buffer.length) return null;
				inDouble = false;
			}
			continue;
		}
		if (inBacktick) {
			if (ch === "`") {
				if (next === "`") {
					i += 1;
					continue;
				}
				if (i + 1 >= buffer.length) return null;
				inBacktick = false;
			}
			continue;
		}

		if (ch === "-" && next === "-") {
			inLineComment = true;
			i += 1;
			continue;
		}
		if (ch === "/" && next === "*") {
			inBlockComment = true;
			i += 1;
			continue;
		}
		if (ch === "'") {
			inSingle = true;
			continue;
		}
		if (ch === '"') {
			inDouble = true;
			continue;
		}
		if (ch === "`") {
			inBacktick = true;
			continue;
		}
		if (ch === ";") {
			return {
				statement: buffer.slice(0, i),
				consumed: i + 1,
			};
		}
	}

	return null;
}

async function detectFileEncoding(filePath: string): Promise<{
	encoding: string;
	confidence: number;
}> {
	const handle = await open(filePath, "r");
	try {
		const buf = Buffer.alloc(HEAD_PROBE_BYTES);
		const { bytesRead } = await handle.read(buf, 0, HEAD_PROBE_BYTES, 0);
		const detection = detectEncoding(buf.subarray(0, bytesRead));
		return {
			encoding: detection.encoding,
			confidence: detection.confidence,
		};
	} finally {
		await handle.close();
	}
}

/**
 * Потоково читает SQL-дамп (`CREATE TABLE`, `INSERT INTO ... VALUES`, `COPY ... FROM stdin`)
 * с файлового пути, Buffer или Readable-потока без исполнения SQL в PostgreSQL.
 */
export async function* streamSqlDumpBatches(
	source: string | Buffer | Readable,
	options?: StreamSqlDumpOptions,
): AsyncGenerator<SqlDumpBatch, void, undefined> {
	const batchRows = Math.max(
		1,
		Math.min(options?.batchRows ?? SQL_DUMP_MAX_BATCH_ROWS, SQL_DUMP_MAX_BATCH_ROWS),
	);
	const maxRowsPerTable = options?.maxRowsPerTable ?? Number.POSITIVE_INFINITY;
	const targetTable = options?.targetTable;

	let encoding = options?.encoding;
	let stream: Readable;

	if (typeof source === "string") {
		if (!encoding) {
			encoding = (await detectFileEncoding(source)).encoding;
		}
		stream = createReadStream(source, { highWaterMark: 128 * 1024 });
	} else if (Buffer.isBuffer(source)) {
		if (!encoding) {
			encoding = detectEncoding(
				source.subarray(0, Math.min(source.byteLength, HEAD_PROBE_BYTES)),
			).encoding;
		}
		stream = Readable.from(source);
	} else {
		encoding = encoding ?? "utf-8";
		stream = source;
	}

	let decoder: TextDecoder;
	try {
		decoder = new TextDecoder(encoding, { fatal: false });
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), encoding },
			"[sqlDumpLexer] Unsupported encoding, falling back to utf-8",
		);
		decoder = new TextDecoder("utf-8", { fatal: false });
	}

	const schemaColumns = new Map<string, string[]>();
	const emittedCounts = new Map<string, number>();
	const pendingByTable = new Map<string, { columns: string[]; rows: string[][] }>();

	let copyState: { tableName: string; columns: string[] | null } | null = null;
	let carry = "";
	let firstChunk = true;

	const flushTable = (
		tableName: string,
		force: boolean,
	): SqlDumpBatch | null => {
		const entry = pendingByTable.get(tableName);
		if (!entry || entry.rows.length === 0) return null;
		if (!force && entry.rows.length < batchRows) return null;

		const takeCount = force ? entry.rows.length : batchRows;
		const rows = entry.rows.slice(0, takeCount);
		entry.rows = entry.rows.slice(takeCount);

		const prev = emittedCounts.get(tableName) ?? 0;
		const firstRowNumber = prev + 1;
		emittedCounts.set(tableName, prev + rows.length);

		return {
			tableName,
			columns: entry.columns,
			rows,
			firstRowNumber,
		};
	};

	const pushRows = async function* (
		tableName: string,
		explicitColumns: string[] | null,
		newRows: string[][],
	): AsyncGenerator<SqlDumpBatch, void, undefined> {
		if (targetTable && tableName !== targetTable) return;
		const alreadyEmitted = emittedCounts.get(tableName) ?? 0;
		const existingPending = pendingByTable.get(tableName);
		const alreadyTotal = alreadyEmitted + (existingPending?.rows.length ?? 0);
		if (alreadyTotal >= maxRowsPerTable) return;

		const knownColumns = explicitColumns ?? schemaColumns.get(tableName);
		const width =
			knownColumns?.length ??
			existingPending?.columns.length ??
			(newRows[0]?.length ?? 0);
		if (width === 0) return;

		const columns =
			knownColumns && knownColumns.length > 0
				? knownColumns
				: existingPending?.columns ??
					Array.from({ length: width }, (_, idx) => `Колонка ${idx + 1}`);

		const entry = existingPending ?? { columns, rows: [] };
		if (explicitColumns && explicitColumns.length > entry.columns.length) {
			entry.columns = explicitColumns;
		}
		pendingByTable.set(tableName, entry);

		const budget = Math.max(0, maxRowsPerTable - alreadyTotal);
		const slice = newRows.slice(0, budget);
		for (const row of slice) {
			entry.rows.push(normalizeRowWidth(row, entry.columns.length));
			if (entry.rows.length >= batchRows) {
				const batch = flushTable(tableName, false);
				if (batch) {
					yield batch;
					await new Promise<void>((resolve) => setImmediate(resolve));
				}
			}
		}
	};

	const processText = async function* (
		isEof: boolean,
	): AsyncGenerator<SqlDumpBatch, void, undefined> {
		while (carry.length > 0) {
			if (copyState !== null) {
				const nlIdx = carry.indexOf("\n");
				if (nlIdx === -1) {
					if (!isEof) break;
					const tailLine = carry.trimEnd();
					carry = "";
					if (tailLine !== "\\." && tailLine.length > 0) {
						const row = tailLine.split("\t").map(unescapeCopyField);
						yield* pushRows(copyState.tableName, copyState.columns, [row]);
					}
					copyState = null;
					break;
				}

				const line = carry.slice(0, nlIdx).replace(/\r$/, "");
				carry = carry.slice(nlIdx + 1);
				if (line === "\\.") {
					copyState = null;
					continue;
				}
				if (line.length > 0) {
					const row = line.split("\t").map(unescapeCopyField);
					yield* pushRows(copyState.tableName, copyState.columns, [row]);
				}
				continue;
			}

			const next = extractNextSqlStatement(carry);
			if (!next) {
				if (carry.length > MAX_STATEMENT_CHARS) {
					throw new Error(
						"SQL-выражение в дампе превышает безопасный лимит 16 МБ.",
					);
				}
				if (isEof) carry = "";
				break;
			}

			carry = carry.slice(next.consumed);
			const stmt = stripLeadingSqlComments(next.statement).trim();
			if (!stmt) continue;

			if (/^\s*CREATE\s+(?:TEMPORARY\s+)?TABLE\b/i.test(stmt)) {
				const parsedCreate = parseCreateTableStatement(stmt);
				if (parsedCreate) {
					schemaColumns.set(parsedCreate.tableName, parsedCreate.columns);
				}
				continue;
			}

			if (/^\s*COPY\s+/i.test(stmt) && /\bFROM\s+stdin\s*$/i.test(stmt)) {
				const parsedCopy = parseCopyHeader(stmt);
				if (parsedCopy) {
					if (parsedCopy.columns && !schemaColumns.has(parsedCopy.tableName)) {
						schemaColumns.set(parsedCopy.tableName, parsedCopy.columns);
					}
					copyState = parsedCopy;
					// Пропускаем возможный перевод строки сразу после ';'
					if (carry.startsWith("\n")) carry = carry.slice(1);
					else if (carry.startsWith("\r\n")) carry = carry.slice(2);
				}
				continue;
			}

			if (/^\s*INSERT\s+/i.test(stmt)) {
				const parsedInsert = parseInsertStatement(stmt);
				if (parsedInsert) {
					yield* pushRows(
						parsedInsert.tableName,
						parsedInsert.columns,
						parsedInsert.rows,
					);
				}
			}
		}
	};

	try {
		for await (const rawChunk of stream) {
			const buf = Buffer.isBuffer(rawChunk)
				? rawChunk
				: Buffer.from(String(rawChunk));
			let text = decoder.decode(buf, { stream: true });
			if (firstChunk) {
				text = normalizeDecodedText(text);
				firstChunk = false;
			} else {
				text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
			}
			carry += text;
			yield* processText(false);
		}

		const tail = decoder.decode();
		if (tail) {
			carry += tail.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
		}
		yield* processText(true);

		for (const tableName of pendingByTable.keys()) {
			while ((pendingByTable.get(tableName)?.rows.length ?? 0) > 0) {
				const batch = flushTable(tableName, true);
				if (!batch) break;
				yield batch;
			}
		}
	} finally {
		if (!stream.destroyed) {
			stream.destroy();
		}
	}
}

/**
 * Инспектирует SQL-дамп потоком (не более sampleRowsPerTable строк на таблицу).
 */
export async function inspectSqlDump(
	source: string | Buffer,
	options?: {
		readonly encoding?: string | undefined;
		readonly sampleRowsPerTable?: number | undefined;
		readonly maxScanRowsTotal?: number | undefined;
	},
): Promise<SqlDumpInspection> {
	let detectedEncoding = options?.encoding ?? "utf-8";
	let encodingConfidence = 1;

	if (!options?.encoding) {
		if (typeof source === "string") {
			const detected = await detectFileEncoding(source);
			detectedEncoding = detected.encoding;
			encodingConfidence = detected.confidence;
		} else {
			const detected = detectEncoding(
				source.subarray(0, Math.min(source.byteLength, HEAD_PROBE_BYTES)),
			);
			detectedEncoding = detected.encoding;
			encodingConfidence = detected.confidence;
		}
	}

	const sampleLimit = options?.sampleRowsPerTable ?? 500;
	const maxScanRowsTotal = options?.maxScanRowsTotal ?? 10_000;
	const tablesMap = new Map<
		string,
		{ columns: string[]; sampleRows: string[][]; estimatedRowsRead: number }
	>();
	let totalRead = 0;

	for await (const batch of streamSqlDumpBatches(source, {
		encoding: detectedEncoding,
		batchRows: Math.min(250, sampleLimit),
	})) {
		let entry = tablesMap.get(batch.tableName);
		if (!entry) {
			entry = {
				columns: batch.columns,
				sampleRows: [],
				estimatedRowsRead: 0,
			};
			tablesMap.set(batch.tableName, entry);
		}
		entry.estimatedRowsRead += batch.rows.length;
		if (entry.sampleRows.length < sampleLimit) {
			const room = sampleLimit - entry.sampleRows.length;
			entry.sampleRows.push(...batch.rows.slice(0, room));
		}
		totalRead += batch.rows.length;
		if (totalRead >= maxScanRowsTotal) break;
	}

	const tables: SqlDumpTableSummary[] = [...tablesMap.entries()].map(
		([tableName, data]) => ({
			tableName,
			columns: data.columns,
			sampleRows: data.sampleRows,
			estimatedRowsRead: data.estimatedRowsRead,
		}),
	);

	const warnings: string[] = [];
	if (tables.length === 0) {
		warnings.push("В SQL-дампе не найдено ни одной таблицы с INSERT или COPY данными.");
	}

	return {
		detectedEncoding,
		encodingConfidence,
		tables,
		warnings,
	};
}
