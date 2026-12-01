import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { TextDecoder } from "node:util";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { detectEncoding, normalizeDecodedText } from "../encoding.js";
import { streamXmlTagElements } from "./streamingXmlRowScanner.js";

const logger = createApiLogger("migrationStructuredParser");

function createSafeTextDecoder(encoding: string): TextDecoder {
	try {
		return new TextDecoder(encoding, { fatal: false });
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), encoding },
			"[structured] Unsupported text encoding, falling back to utf-8",
		);
		return new TextDecoder("utf-8", { fatal: false });
	}
}

/**
 * Разбор структурированных выгрузок: JSON, JSONL/NDJSON и XML (потоково и в буфере).
 *
 * Такие выгрузки отдают API чужих CRM и браузерные экспорты. Задача — привести
 * дерево к плоской таблице «колонка → значение», не потеряв вложенность: путь
 * до значения становится именем колонки («patient.contacts.phone»), поэтому
 * сопоставление полей работает с ним так же, как с колонкой CSV.
 */

export interface StructuredParseResult {
	columns: string[];
	rows: string[][];
	/** Путь, по которому найден массив записей: «data.patients» либо «» для корня. */
	recordPath: string;
	warnings: string[];
}

export interface StructuredStreamBatch {
	columns: string[];
	rows: string[][];
	recordPath: string;
	firstRowNumber: number;
	warnings: string[];
}

export interface StreamStructuredOptions {
	readonly encoding?: string | undefined;
	readonly batchRows?: number | undefined;
	readonly maxRows?: number | undefined;
	readonly recordTagName?: string | undefined;
}

/** Глубина, дальше которой вложенность не разворачивается. */
const MAX_FLATTEN_DEPTH = 6;
const DEFAULT_STREAM_BATCH_ROWS = 250;
const HEAD_PROBE_BYTES = 512 * 1024;
const MAX_SINGLE_RECORD_CHARS = 4 * 1024 * 1024;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Разворачивает объект в плоские пары «путь → значение».
 *
 * Массивы простых значений склеиваются через «; » — это данные, а не структура
 * («телефоны»: ["8900...", "8916..."]). Массивы объектов не разворачиваются в
 * колонки: они помечаются как отдельная сущность, и движок обрабатывает их
 * вторым проходом, а сериализованный JSON остаётся в колонке, чтобы ничего не
 * потерялось.
 */
function flattenValue(
	value: unknown,
	prefix: string,
	target: Map<string, string>,
	depth = 0,
): void {
	if (value === null || value === undefined) {
		if (prefix) target.set(prefix, "");
		return;
	}

	if (
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	) {
		target.set(prefix || "value", String(value));
		return;
	}

	if (Array.isArray(value)) {
		if (value.length === 0) {
			if (prefix) target.set(prefix, "");
			return;
		}
		const allPrimitive = value.every(
			(item) =>
				item === null || ["string", "number", "boolean"].includes(typeof item),
		);
		if (allPrimitive) {
			target.set(
				prefix || "value",
				value.map((item) => (item === null ? "" : String(item))).join("; "),
			);
			return;
		}
		// Массив объектов: сохраняем целиком, разбор — задача второго прохода.
		target.set(prefix || "value", JSON.stringify(value));
		return;
	}

	if (isPlainRecord(value)) {
		if (depth >= MAX_FLATTEN_DEPTH) {
			target.set(prefix || "value", JSON.stringify(value));
			return;
		}
		for (const [key, nested] of Object.entries(value)) {
			flattenValue(
				nested,
				prefix ? `${prefix}.${key}` : key,
				target,
				depth + 1,
			);
		}
		return;
	}

	target.set(prefix || "value", String(value));
}

/**
 * Ищет массив записей в произвольном дереве.
 *
 * Выгрузки заворачивают данные во что угодно: {data:{patients:[...]}},
 * {result:{items:[...]}}, {response:{rows:[...]}}. Берётся самый длинный массив
 * объектов — он и есть данные, а не служебная обёртка.
 */
function findRecordArray(root: unknown): { records: unknown[]; path: string } {
	let best: { records: unknown[]; path: string } = { records: [], path: "" };

	const visit = (value: unknown, path: string, depth: number): void => {
		if (depth > MAX_FLATTEN_DEPTH) return;
		if (Array.isArray(value)) {
			const objectItems = value.filter((item) => isPlainRecord(item));
			if (objectItems.length > best.records.length) {
				best = { records: value, path };
			}
			// Внутрь элементов массива тоже смотрим: вложенные коллекции бывают длиннее.
			for (const [index, item] of value.slice(0, 5).entries()) {
				visit(item, path ? `${path}[${index}]` : `[${index}]`, depth + 1);
			}
			return;
		}
		if (isPlainRecord(value)) {
			for (const [key, nested] of Object.entries(value)) {
				visit(nested, path ? `${path}.${key}` : key, depth + 1);
			}
		}
	};

	visit(root, "", 0);
	return best;
}

/** Собирает таблицу из списка объектов, объединяя ключи всех записей. */
function recordsToTable(records: unknown[]): {
	columns: string[];
	rows: string[][];
	warnings: string[];
} {
	const warnings: string[] = [];
	const flattened: Map<string, string>[] = [];
	/**
	 * Порядок колонок — порядок первого появления ключа, а не алфавитный: так
	 * таблица в предпросмотре выглядит как исходная выгрузка, и оператору проще
	 * сверять глазами.
	 */
	const columnOrder: string[] = [];
	const seenColumns = new Set<string>();
	let skippedPrimitives = 0;

	for (const record of records) {
		if (!isPlainRecord(record)) {
			skippedPrimitives += 1;
			// Простое значение вместо записи: сохраняем в единственную колонку.
			const map = new Map<string, string>();
			flattenValue(record, "value", map);
			flattened.push(map);
			if (!seenColumns.has("value")) {
				seenColumns.add("value");
				columnOrder.push("value");
			}
			continue;
		}
		const map = new Map<string, string>();
		flattenValue(record, "", map);
		flattened.push(map);
		for (const key of map.keys()) {
			if (!seenColumns.has(key)) {
				seenColumns.add(key);
				columnOrder.push(key);
			}
		}
	}

	if (skippedPrimitives > 0) {
		warnings.push(
			`${skippedPrimitives} элемент(ов) выгрузки не являются объектами; их значение сохранено в колонке «value».`,
		);
	}

	const rows = flattened.map((map) =>
		columnOrder.map((column) => map.get(column) ?? ""),
	);
	return { columns: columnOrder, rows, warnings };
}

export function parseJsonSource(text: string): StructuredParseResult {
	const warnings: string[] = [];
	const trimmed = text.trim();
	if (!trimmed) {
		return {
			columns: [],
			rows: [],
			recordPath: "",
			warnings: ["Источник JSON пуст."],
		};
	}

	// JSONL: каждая строка — самостоятельный объект. Признак — несколько строк,
	// каждая из которых начинается с «{».
	const lines = trimmed
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
	const looksLikeJsonl =
		lines.length > 1 &&
		lines.every((line) => line.startsWith("{") && line.endsWith("}"));

	if (looksLikeJsonl) {
		const records: unknown[] = [];
		const brokenLines: number[] = [];
		lines.forEach((line, index) => {
			try {
				records.push(JSON.parse(line));
			} catch (err: unknown) {
				void err;
				// Одна битая строка не должна ронять разбор остальных 100 000.
				brokenLines.push(index + 1);
			}
		});
		if (brokenLines.length > 0) {
			warnings.push(
				`${brokenLines.length} строк(и) JSONL не разобраны (первая — строка ${brokenLines[0]}). Остальные записи прочитаны.`,
			);
		}
		const table = recordsToTable(records);
		return {
			...table,
			recordPath: "",
			warnings: [...warnings, ...table.warnings],
		};
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch (error) {
		throw new Error(
			`JSON не разобран: ${error instanceof Error ? error.message : "неизвестная ошибка"}. Проверьте, что файл не обрезан.`,
		);
	}

	if (Array.isArray(parsed)) {
		const table = recordsToTable(parsed);
		return {
			...table,
			recordPath: "",
			warnings: [...warnings, ...table.warnings],
		};
	}

	const found = findRecordArray(parsed);
	if (found.records.length === 0) {
		// Единственный объект — это одна запись, а не отсутствие данных.
		const table = recordsToTable([parsed]);
		warnings.push(
			"В JSON не найдено массива записей; файл обработан как одна запись.",
		);
		return {
			...table,
			recordPath: "",
			warnings: [...warnings, ...table.warnings],
		};
	}

	if (found.path) warnings.push(`Записи найдены по пути «${found.path}».`);
	const table = recordsToTable(found.records);
	return {
		...table,
		recordPath: found.path,
		warnings: [...warnings, ...table.warnings],
	};
}

// ---------------------------------------------------------------------------
// Потоковый JSON / NDJSON парсер (O(batchRows) памяти)
// ---------------------------------------------------------------------------

async function openTextChunkSource(
	source: string | Buffer | Readable,
	forcedEncoding?: string,
): Promise<{
	encoding: string;
	stream: Readable;
	headBuffer: Buffer | null;
}> {
	if (typeof source === "string") {
		let encoding = forcedEncoding;
		let headBuffer: Buffer | null = null;
		if (!encoding) {
			const handle = await open(source, "r");
			try {
				const buf = Buffer.alloc(HEAD_PROBE_BYTES);
				const { bytesRead } = await handle.read(buf, 0, HEAD_PROBE_BYTES, 0);
				headBuffer = buf.subarray(0, bytesRead);
				encoding = detectEncoding(headBuffer).encoding;
			} finally {
				await handle.close();
			}
		}
		return {
			encoding: encoding ?? "utf-8",
			stream: createReadStream(source, { highWaterMark: 256 * 1024 }),
			headBuffer,
		};
	}

	if (Buffer.isBuffer(source)) {
		const head = source.subarray(0, Math.min(source.byteLength, HEAD_PROBE_BYTES));
		const encoding = forcedEncoding ?? detectEncoding(head).encoding;
		return {
			encoding,
			stream: Readable.from(source),
			headBuffer: head,
		};
	}

	return {
		encoding: forcedEncoding ?? "utf-8",
		stream: source,
		headBuffer: null,
	};
}

class StreamingJsonObjectArrayExtractor {
	private mode: "detect_root" | "root_array" | "object_search" | "in_record_array" | "done" =
		"detect_root";
	private inString = false;
	private escaped = false;
	private currentString = "";
	private readingKey = false;
	private lastKey: string | null = null;
	private expectValueForKey = false;
	private keyStack: Array<string | null> = [];
	private objectDepth = 0;
	private skipArrayDepth = 0;
	private awaitFirstArrayItem = false;
	private recordStartOffset: number | null = null;
	private recordBraceDepth = 0;
	private arrayPath = "";
	private buffer = "";

	get detectedRecordPath(): string {
		return this.arrayPath;
	}

	push(chunk: string, isEof: boolean): string[] {
		this.buffer += chunk;
		const extracted: string[] = [];
		let consumeUntil = 0;

		for (let i = 0; i < this.buffer.length; i += 1) {
			if (this.mode === "done") break;
			const ch = this.buffer[i] ?? "";

			if (this.mode === "in_record_array") {
				if (this.inString) {
					if (this.escaped) {
						this.escaped = false;
					} else if (ch === "\\") {
						this.escaped = true;
					} else if (ch === '"') {
						this.inString = false;
					}
					continue;
				}
				if (ch === '"') {
					this.inString = true;
					continue;
				}
				if (this.recordStartOffset === null) {
					if (/\s|,/.test(ch)) {
						consumeUntil = i + 1;
						continue;
					}
					if (ch === "{") {
						this.recordStartOffset = i;
						this.recordBraceDepth = 1;
						continue;
					}
					if (ch === "]") {
						this.mode = "done";
						consumeUntil = i + 1;
						break;
					}
					consumeUntil = i + 1;
					continue;
				}

				if (ch === "{") {
					this.recordBraceDepth += 1;
				} else if (ch === "}") {
					this.recordBraceDepth -= 1;
					if (this.recordBraceDepth === 0) {
						extracted.push(this.buffer.slice(this.recordStartOffset, i + 1));
						this.recordStartOffset = null;
						consumeUntil = i + 1;
					}
				}
				continue;
			}

			if (this.inString) {
				if (this.escaped) {
					this.escaped = false;
					if (this.readingKey) this.currentString += ch;
				} else if (ch === "\\") {
					this.escaped = true;
					if (this.readingKey) this.currentString += ch;
				} else if (ch === '"') {
					this.inString = false;
					if (this.readingKey) {
						this.lastKey = this.currentString;
						this.readingKey = false;
					}
				} else if (this.readingKey) {
					this.currentString += ch;
				}
				continue;
			}

			if (/\s/.test(ch)) {
				consumeUntil = i + 1;
				continue;
			}

			if (this.mode === "detect_root") {
				if (ch === "[") {
					this.mode = "in_record_array";
					this.arrayPath = "";
					consumeUntil = i + 1;
					continue;
				}
				if (ch === "{") {
					this.mode = "object_search";
					this.objectDepth = 1;
					this.keyStack.push(null);
					consumeUntil = i + 1;
					continue;
				}
			}

			if (this.skipArrayDepth > 0) {
				if (ch === '"') {
					this.inString = true;
					this.readingKey = false;
				} else if (ch === "[") {
					this.skipArrayDepth += 1;
				} else if (ch === "]") {
					this.skipArrayDepth -= 1;
				}
				consumeUntil = i + 1;
				continue;
			}

			if (this.awaitFirstArrayItem) {
				if (ch === "{") {
					// Это массив объектов! Переключаемся в потоковый режим извлечения
					this.awaitFirstArrayItem = false;
					this.mode = "in_record_array";
					this.arrayPath = this.keyStack
						.filter((k): k is string => Boolean(k))
						.join(".");
					this.recordStartOffset = i;
					this.recordBraceDepth = 1;
					continue;
				}
				if (ch === "]") {
					// Пустой массив []
					this.awaitFirstArrayItem = false;
					this.keyStack.pop();
					this.expectValueForKey = false;
					consumeUntil = i + 1;
					continue;
				}
				// Массив примитивов — пропускаем его целиком
				this.awaitFirstArrayItem = false;
				this.skipArrayDepth = 1;
				this.keyStack.pop();
				this.expectValueForKey = false;
				if (ch === '"') {
					this.inString = true;
					this.readingKey = false;
				} else if (ch === "[") {
					this.skipArrayDepth = 2;
				}
				consumeUntil = i + 1;
				continue;
			}

			if (ch === '"') {
				this.inString = true;
				this.readingKey = !this.expectValueForKey;
				this.currentString = "";
				continue;
			}

			if (ch === ":") {
				this.expectValueForKey = true;
				consumeUntil = i + 1;
				continue;
			}

			if (ch === "[") {
				if (this.expectValueForKey && this.lastKey !== null) {
					this.keyStack.push(this.lastKey);
					this.lastKey = null;
					this.expectValueForKey = false;
					this.awaitFirstArrayItem = true;
				} else {
					this.skipArrayDepth = 1;
				}
				consumeUntil = i + 1;
				continue;
			}

			if (ch === "{") {
				this.objectDepth += 1;
				this.keyStack.push(this.expectValueForKey ? this.lastKey : null);
				this.lastKey = null;
				this.expectValueForKey = false;
				consumeUntil = i + 1;
				continue;
			}

			if (ch === "}") {
				if (this.objectDepth > 0) this.objectDepth -= 1;
				if (this.keyStack.length > 0) this.keyStack.pop();
				this.expectValueForKey = false;
				this.lastKey = null;
				consumeUntil = i + 1;
				continue;
			}

			if (ch === ",") {
				this.expectValueForKey = false;
				this.lastKey = null;
				consumeUntil = i + 1;
				continue;
			}

			consumeUntil = i + 1;
		}

		if (this.recordStartOffset !== null) {
			this.buffer = this.buffer.slice(this.recordStartOffset);
			this.recordStartOffset = 0;
			if (this.buffer.length > MAX_SINGLE_RECORD_CHARS) {
				throw new Error("Отдельная запись JSON превышает безопасный предел 4 МБ.");
			}
		} else if (consumeUntil > 0) {
			this.buffer = this.buffer.slice(consumeUntil);
		}

		if (isEof) {
			this.buffer = "";
		}

		return extracted;
	}
}

/**
 * Потоковый парсер JSON-массивов, обёрток API (`{ data: { patients: [...] } }`) и NDJSON/JSONL
 * без загрузки файла целиком в строку или JSON.parse на весь файл.
 */
export async function* streamJsonSourceBatches(
	source: string | Buffer | Readable,
	options?: StreamStructuredOptions,
): AsyncGenerator<StructuredStreamBatch, void, undefined> {
	const batchRows = Math.max(
		1,
		Math.min(options?.batchRows ?? DEFAULT_STREAM_BATCH_ROWS, 1000),
	);
	const maxRows = options?.maxRows ?? Number.POSITIVE_INFINITY;

	const { encoding, stream } = await openTextChunkSource(source, options?.encoding);
	const decoder = createSafeTextDecoder(encoding);

	const columnOrder: string[] = [];
	const seenColumns = new Set<string>();
	let pendingMaps: Map<string, string>[] = [];
	let emittedRows = 0;
	let recordPath = "";
	let detectedMode: "unknown" | "jsonl" | "json" = "unknown";
	let jsonlCarry = "";
	let brokenJsonlCount = 0;
	let firstBrokenJsonlLine: number | null = null;
	let jsonlLineNumber = 0;
	const extractor = new StreamingJsonObjectArrayExtractor();
	let firstChunk = true;
	let smallSingleObjectBuffer = "";
	let sawAnyRecord = false;

	const flushBatch = (extraWarnings: string[]): StructuredStreamBatch | null => {
		if (pendingMaps.length === 0) return null;
		const rows = pendingMaps.map((map) =>
			columnOrder.map((col) => map.get(col) ?? ""),
		);
		const firstRowNumber = emittedRows + 1;
		emittedRows += rows.length;
		pendingMaps = [];
		return {
			columns: [...columnOrder],
			rows,
			recordPath,
			firstRowNumber,
			warnings: extraWarnings,
		};
	};

	const pushParsedObject = (obj: unknown): void => {
		if (emittedRows + pendingMaps.length >= maxRows) return;
		const map = new Map<string, string>();
		if (isPlainRecord(obj)) {
			flattenValue(obj, "", map);
		} else {
			flattenValue(obj, "value", map);
		}
		for (const key of map.keys()) {
			if (!seenColumns.has(key)) {
				seenColumns.add(key);
				columnOrder.push(key);
			}
		}
		pendingMaps.push(map);
		sawAnyRecord = true;
	};

	const processJsonlLines = async function* (
		text: string,
		isEof: boolean,
	): AsyncGenerator<StructuredStreamBatch, void, undefined> {
		jsonlCarry += text;
		for (;;) {
			const nlIdx = jsonlCarry.indexOf("\n");
			if (nlIdx === -1) {
				if (!isEof) break;
				const tail = jsonlCarry.trim();
				jsonlCarry = "";
				if (tail) {
					jsonlLineNumber += 1;
					try {
						pushParsedObject(JSON.parse(tail));
					} catch (err: unknown) {
						logger.debug(
							{ err: safeLogError(err), lineNumber: jsonlLineNumber },
							"[structured] Invalid JSONL line skipped",
						);
						brokenJsonlCount += 1;
						if (firstBrokenJsonlLine === null) {
							firstBrokenJsonlLine = jsonlLineNumber;
						}
					}
				}
				break;
			}
			const line = jsonlCarry.slice(0, nlIdx).trim();
			jsonlCarry = jsonlCarry.slice(nlIdx + 1);
			if (!line) continue;
			jsonlLineNumber += 1;
			try {
				pushParsedObject(JSON.parse(line));
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), lineNumber: jsonlLineNumber },
					"[structured] Invalid JSONL line skipped",
				);
				brokenJsonlCount += 1;
				if (firstBrokenJsonlLine === null) {
					firstBrokenJsonlLine = jsonlLineNumber;
				}
			}

			if (pendingMaps.length >= batchRows) {
				const batch = flushBatch([]);
				if (batch) {
					yield batch;
					await new Promise<void>((resolve) => setImmediate(resolve));
				}
			}
			if (emittedRows + pendingMaps.length >= maxRows) break;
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

			if (detectedMode === "unknown") {
				smallSingleObjectBuffer += text;
				const trimmed = smallSingleObjectBuffer.trimStart();
				if (!trimmed) continue;

				if (trimmed.startsWith("[")) {
					detectedMode = "json";
					text = smallSingleObjectBuffer;
					smallSingleObjectBuffer = "";
				} else if (trimmed.startsWith("{")) {
					const nlIdx = trimmed.indexOf("\n");
					if (nlIdx !== -1) {
						const firstLine = trimmed.slice(0, nlIdx).trim();
						const rest = trimmed.slice(nlIdx + 1).trimStart();
						if (firstLine.endsWith("}") && rest.startsWith("{")) {
							detectedMode = "jsonl";
							text = smallSingleObjectBuffer;
							smallSingleObjectBuffer = "";
						} else if (rest.length > 0 || trimmed.length > 4096) {
							detectedMode = "json";
							text = smallSingleObjectBuffer;
							smallSingleObjectBuffer = "";
						} else {
							continue;
						}
					} else if (trimmed.length > 4096) {
						detectedMode = "json";
						text = smallSingleObjectBuffer;
						smallSingleObjectBuffer = "";
					} else {
						continue;
					}
				} else {
					detectedMode = "json";
					text = smallSingleObjectBuffer;
					smallSingleObjectBuffer = "";
				}
			}

			if (detectedMode === "jsonl") {
				yield* processJsonlLines(text, false);
				if (emittedRows + pendingMaps.length >= maxRows) break;
				continue;
			}

			if (!sawAnyRecord && smallSingleObjectBuffer.length < MAX_SINGLE_RECORD_CHARS) {
				// Копим только если это маленький одиночный объект без массива; иначе сбрасываем
				if (smallSingleObjectBuffer.length + text.length < 512 * 1024) {
					smallSingleObjectBuffer += text;
				}
			}

			const rawObjects = extractor.push(text, false);
			recordPath = extractor.detectedRecordPath;
			for (const rawObj of rawObjects) {
				smallSingleObjectBuffer = "";
				try {
					pushParsedObject(JSON.parse(rawObj));
				} catch (err: unknown) {
					throw new Error(
						`JSON не разобран: ${err instanceof Error ? err.message : "ошибка синтаксиса"}.`,
					);
				}
				if (pendingMaps.length >= batchRows) {
					const batch = flushBatch([]);
					if (batch) {
						yield batch;
						await new Promise<void>((resolve) => setImmediate(resolve));
					}
				}
				if (emittedRows + pendingMaps.length >= maxRows) break;
			}
			if (emittedRows + pendingMaps.length >= maxRows) break;
		}

		const tailText = decoder.decode().replace(/\r\n/g, "\n").replace(/\r/g, "\n");
		if (detectedMode === "unknown" && (smallSingleObjectBuffer || tailText)) {
			const combined = (smallSingleObjectBuffer + tailText).trim();
			if (combined) {
				const parsed = parseJsonSource(combined);
				recordPath = parsed.recordPath;
				for (let idx = 0; idx < parsed.rows.length; idx += batchRows) {
					const rows = parsed.rows.slice(idx, idx + batchRows);
					yield {
						columns: parsed.columns,
						rows,
						recordPath: parsed.recordPath,
						firstRowNumber: idx + 1,
						warnings: idx === 0 ? parsed.warnings : [],
					};
				}
				return;
			}
		} else if (detectedMode === "jsonl") {
			yield* processJsonlLines(tailText, true);
		} else if (detectedMode === "json") {
			const rawObjects = extractor.push(tailText, true);
			recordPath = extractor.detectedRecordPath;
			for (const rawObj of rawObjects) {
				pushParsedObject(JSON.parse(rawObj));
				if (pendingMaps.length >= batchRows) {
					const batch = flushBatch([]);
					if (batch) yield batch;
				}
			}
			if (!sawAnyRecord && smallSingleObjectBuffer.trim()) {
				const parsed = parseJsonSource(smallSingleObjectBuffer + tailText);
				recordPath = parsed.recordPath;
				for (let idx = 0; idx < parsed.rows.length; idx += batchRows) {
					yield {
						columns: parsed.columns,
						rows: parsed.rows.slice(idx, idx + batchRows),
						recordPath: parsed.recordPath,
						firstRowNumber: idx + 1,
						warnings: idx === 0 ? parsed.warnings : [],
					};
				}
				return;
			}
		}

		const warnings: string[] = [];
		if (brokenJsonlCount > 0) {
			warnings.push(
				`${brokenJsonlCount} строк(и) JSONL не разобраны (первая — строка ${firstBrokenJsonlLine ?? 1}). Остальные записи прочитаны.`,
			);
		}
		if (recordPath) {
			warnings.push(`Записи найдены по пути «${recordPath}».`);
		}
		const tailBatch = flushBatch(warnings);
		if (tailBatch) yield tailBatch;
	} finally {
		if (!stream.destroyed) {
			stream.destroy();
		}
	}
}

// ---------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------

function decodeXmlEntities(value: string): string {
	return value
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
			String.fromCodePoint(Number.parseInt(hex, 16)),
		)
		.replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
		.replace(/&amp;/g, "&");
}

interface XmlNode {
	name: string;
	attributes: Record<string, string>;
	children: XmlNode[];
	text: string;
}

/**
 * Разбор XML без внешних зависимостей.
 *
 * Намеренно НЕ обрабатываются внешние сущности (DOCTYPE/ENTITY): их поддержка —
 * это уязвимость XXE, а выгрузка данных клиники приходит из недоверенного
 * источника по определению. DOCTYPE пропускается целиком.
 */
function parseXmlTree(xml: string): {
	root: XmlNode | null;
	warnings: string[];
} {
	const warnings: string[] = [];

	let working = xml
		.replace(/<\?xml[\s\S]*?\?>/g, "")
		.replace(/<!--[\s\S]*?-->/g, "");

	if (/<!DOCTYPE/i.test(working)) {
		warnings.push(
			"Объявление DOCTYPE пропущено: внешние сущности XML не обрабатываются из соображений безопасности.",
		);
		working = working.replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/gi, "");
	}

	// CDATA превращаем в обычный текст с экранированием, чтобы не спутать с разметкой.
	working = working.replace(
		/<!\[CDATA\[([\s\S]*?)\]\]>/g,
		(_, content: string) =>
			content
				.replace(/&/g, "&amp;")
				.replace(/</g, "&lt;")
				.replace(/>/g, "&gt;"),
	);

	const stack: XmlNode[] = [];
	let root: XmlNode | null = null;
	const tagPattern =
		/<\/?([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
	let lastIndex = 0;
	let match: RegExpExecArray | null;

	while (true) {
		match = tagPattern.exec(working);
		if (match === null) break;
		const text = working.slice(lastIndex, match.index);
		const topNode = stack[stack.length - 1];
		if (text.trim() && topNode) {
			topNode.text += decodeXmlEntities(text);
		}
		lastIndex = tagPattern.lastIndex;

		const isClosing = match[0].startsWith("</");
		const name = match[1] ?? "";
		if (!name) continue;
		const selfClosing = match[3] === "/";

		if (isClosing) {
			// Незакрытые теги не роняют разбор: сматываем стек до совпадения.
			const depth = stack.map((node) => node.name).lastIndexOf(name);
			if (depth >= 0) stack.length = depth;
			continue;
		}

		const attributes: Record<string, string> = {};
		for (const attributeMatch of (match[2] ?? "").matchAll(
			/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
		)) {
			const attrName = attributeMatch[1];
			if (attrName) {
				attributes[attrName] = decodeXmlEntities(
					attributeMatch[2] ?? attributeMatch[3] ?? "",
				);
			}
		}

		const node: XmlNode = { name, attributes, children: [], text: "" };
		if (stack.length === 0) {
			if (!root) root = node;
			else root.children.push(node);
		} else {
			stack[stack.length - 1]?.children.push(node);
		}
		if (!selfClosing) stack.push(node);
	}

	return { root, warnings };
}

/** Узел XML в плоскую запись: атрибуты как @имя, вложенные элементы как путь. */
function xmlNodeToRecord(
	node: XmlNode,
	prefix: string,
	target: Map<string, string>,
	depth = 0,
): void {
	for (const [key, value] of Object.entries(node.attributes)) {
		target.set(prefix ? `${prefix}.@${key}` : `@${key}`, value);
	}

	const text = node.text.replace(/\s+/g, " ").trim();
	if (text) {
		target.set(prefix || node.name, text);
	}

	if (depth >= MAX_FLATTEN_DEPTH) return;

	// Повторяющиеся имена детей нумеруются, чтобы не затирать друг друга.
	const nameCounts = new Map<string, number>();
	for (const child of node.children) {
		const seen = nameCounts.get(child.name) ?? 0;
		nameCounts.set(child.name, seen + 1);
		const suffix = seen === 0 ? child.name : `${child.name}[${seen}]`;
		xmlNodeToRecord(
			child,
			prefix ? `${prefix}.${suffix}` : suffix,
			target,
			depth + 1,
		);
	}
}

export function parseXmlSource(text: string): StructuredParseResult {
	const { root, warnings } = parseXmlTree(text);
	if (!root) {
		return {
			columns: [],
			rows: [],
			recordPath: "",
			warnings: [...warnings, "XML не содержит корневого элемента."],
		};
	}

	/**
	 * Записи — это самая многочисленная группа детей с одинаковым именем на
	 * любом уровне. У выгрузок это <patient>, <row>, <record>, <ЗАПИСЬ>.
	 */
	let best: { nodes: XmlNode[]; path: string } = { nodes: [], path: "" };

	const visit = (node: XmlNode, path: string, depth: number): void => {
		if (depth > MAX_FLATTEN_DEPTH) return;
		const groups = new Map<string, XmlNode[]>();
		for (const child of node.children) {
			const group = groups.get(child.name) ?? [];
			group.push(child);
			groups.set(child.name, group);
		}
		for (const [name, group] of groups) {
			if (group.length > best.nodes.length) {
				best = { nodes: group, path: path ? `${path}/${name}` : name };
			}
		}
		for (const child of node.children) {
			visit(child, path ? `${path}/${child.name}` : child.name, depth + 1);
		}
	};

	visit(root, root.name, 0);

	const recordNodes = best.nodes.length > 0 ? best.nodes : [root];
	if (best.nodes.length === 0) {
		warnings.push(
			"В XML не найдено повторяющихся элементов; файл обработан как одна запись.",
		);
	} else {
		warnings.push(
			`Записи найдены по пути «${best.path}» (${best.nodes.length} шт.).`,
		);
	}

	const columnOrder: string[] = [];
	const seenColumns = new Set<string>();
	const maps = recordNodes.map((node) => {
		const map = new Map<string, string>();
		xmlNodeToRecord(node, "", map);
		for (const key of map.keys()) {
			if (!seenColumns.has(key)) {
				seenColumns.add(key);
				columnOrder.push(key);
			}
		}
		return map;
	});

	return {
		columns: columnOrder,
		rows: maps.map((map) => columnOrder.map((column) => map.get(column) ?? "")),
		recordPath: best.path,
		warnings,
	};
}

/**
 * Определяет повторяющийся тег записи по первым 512 КБ XML без построения полного дерева всего файла.
 */
function detectRepeatingXmlTag(headXml: string): {
	tagName: string | null;
	recordPath: string;
	hasDoctype: boolean;
} {
	const hasDoctype = /<!DOCTYPE/i.test(headXml);
	const cleaned = headXml
		.replace(/<\?xml[\s\S]*?\?>/g, "")
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/gi, "")
		.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");

	const stack: string[] = [];
	const counts = new Map<string, { count: number; tag: string; path: string }>();
	const tagPattern = /<\/?([A-Za-z_\p{L}][\w.:\-\p{L}]*)(?:\s[^>]*)?(\/?)>/gu;
	let match: RegExpExecArray | null;

	while ((match = tagPattern.exec(cleaned)) !== null) {
		const raw = match[0];
		const name = match[1] ?? "";
		if (!name) continue;
		const isClosing = raw.startsWith("</");
		const selfClosing = match[2] === "/";

		if (isClosing) {
			const idx = stack.lastIndexOf(name);
			if (idx >= 0) stack.length = idx;
			continue;
		}

		// Считаем повторяющиеся элементы на уровне >= 1 (дети контейнера или корня)
		if (stack.length >= 1 && stack.length <= MAX_FLATTEN_DEPTH) {
			const path = `${stack.join("/")}/${name}`;
			const existing = counts.get(path);
			if (existing) {
				existing.count += 1;
			} else {
				counts.set(path, { count: 1, tag: name, path });
			}
		}

		if (!selfClosing) {
			stack.push(name);
		}
	}

	let best: { count: number; tag: string; path: string } | null = null;
	for (const candidate of counts.values()) {
		if (!best || candidate.count > best.count) {
			best = candidate;
		}
	}

	if (!best || best.count < 2) {
		return { tagName: null, recordPath: best?.path ?? "", hasDoctype };
	}
	return { tagName: best.tag, recordPath: best.path, hasDoctype };
}

/**
 * Потоковый парсер XML через `streamXmlTagElements` без `readFileSync` на весь файл.
 */
export async function* streamXmlSourceBatches(
	source: string | Buffer | Readable,
	options?: StreamStructuredOptions,
): AsyncGenerator<StructuredStreamBatch, void, undefined> {
	const batchRows = Math.max(
		1,
		Math.min(options?.batchRows ?? DEFAULT_STREAM_BATCH_ROWS, 1000),
	);
	const maxRows = options?.maxRows ?? Number.POSITIVE_INFINITY;

	const { encoding, stream, headBuffer } = await openTextChunkSource(
		source,
		options?.encoding,
	);

	let recordTag = options?.recordTagName ?? null;
	let recordPath = recordTag ?? "";
	let hasDoctype = false;
	let replayStream = stream;

	if (!recordTag) {
		if (headBuffer) {
			const headDecoder = createSafeTextDecoder(encoding);
			const headText = normalizeDecodedText(headDecoder.decode(headBuffer));
			const detected = detectRepeatingXmlTag(headText);
			recordTag = detected.tagName;
			recordPath = detected.recordPath;
			hasDoctype = detected.hasDoctype;
		} else {
			// Для внешнего Readable читаем только префикс до 512 КБ, затем склеиваем обратно в поток
			const probeChunks: Buffer[] = [];
			let probeBytes = 0;
			const iterator = stream[Symbol.asyncIterator]();
			let exhausted = false;
			while (probeBytes < HEAD_PROBE_BYTES) {
				const step = await iterator.next();
				if (step.done) {
					exhausted = true;
					break;
				}
				const buf = Buffer.isBuffer(step.value)
					? step.value
					: Buffer.from(String(step.value));
				probeChunks.push(buf);
				probeBytes += buf.byteLength;
			}
			const combinedHead = Buffer.concat(probeChunks, probeBytes);
			const detectedEncoding = options?.encoding ?? detectEncoding(combinedHead).encoding;
			const headText = normalizeDecodedText(
				new TextDecoder(detectedEncoding, { fatal: false }).decode(combinedHead),
			);
			const detected = detectRepeatingXmlTag(headText);
			recordTag = detected.tagName;
			recordPath = detected.recordPath;
			hasDoctype = detected.hasDoctype;

			replayStream = Readable.from(
				(async function* () {
					if (combinedHead.byteLength > 0) yield combinedHead;
					if (!exhausted) {
						for (;;) {
							const step = await iterator.next();
							if (step.done) break;
							yield step.value;
						}
					}
				})(),
			);
		}
	}

	const warnings: string[] = [];
	if (hasDoctype) {
		warnings.push(
			"Объявление DOCTYPE пропущено: внешние сущности XML не обрабатываются из соображений безопасности.",
		);
	}

	if (!recordTag) {
		// Фолбэк только для одиночной маленькой записи (без повторяющихся элементов)
		const chunks: Buffer[] = [];
		let total = 0;
		for await (const rawChunk of replayStream) {
			const buf = Buffer.isBuffer(rawChunk)
				? rawChunk
				: Buffer.from(String(rawChunk));
			total += buf.byteLength;
			if (total > MAX_SINGLE_RECORD_CHARS) {
				throw new Error(
					"XML не содержит повторяющихся элементов записей и превышает лимит одиночного документа.",
				);
			}
			chunks.push(buf);
		}
		const fullText = new TextDecoder(encoding, { fatal: false }).decode(
			Buffer.concat(chunks, total),
		);
		const parsed = parseXmlSource(fullText);
		for (let idx = 0; idx < parsed.rows.length; idx += batchRows) {
			yield {
				columns: parsed.columns,
				rows: parsed.rows.slice(idx, idx + batchRows),
				recordPath: parsed.recordPath,
				firstRowNumber: idx + 1,
				warnings: idx === 0 ? parsed.warnings : [],
			};
		}
		return;
	}

	const columnOrder: string[] = [];
	const seenColumns = new Set<string>();
	let pendingMaps: Map<string, string>[] = [];
	let emittedRows = 0;
	let firstBatch = true;

	const flushBatch = (isLast: boolean): StructuredStreamBatch | null => {
		if (pendingMaps.length === 0) return null;
		const rows = pendingMaps.map((map) =>
			columnOrder.map((col) => map.get(col) ?? ""),
		);
		const firstRowNumber = emittedRows + 1;
		emittedRows += rows.length;
		pendingMaps = [];
		const batchWarnings = firstBatch ? [...warnings] : [];
		firstBatch = false;
		if (isLast && recordPath) {
			batchWarnings.push(`Записи найдены по пути «${recordPath}».`);
		}
		return {
			columns: [...columnOrder],
			rows,
			recordPath,
			firstRowNumber,
			warnings: batchWarnings,
		};
	};

	try {
		for await (const element of streamXmlTagElements(
			replayStream,
			recordTag,
			encoding,
		)) {
			if (emittedRows + pendingMaps.length >= maxRows) break;
			const snippet = `<${recordTag}${element.attrs}>${element.innerXml}</${recordTag}>`;
			const { root } = parseXmlTree(snippet);
			if (!root) continue;

			const map = new Map<string, string>();
			xmlNodeToRecord(root, "", map);
			for (const key of map.keys()) {
				if (!seenColumns.has(key)) {
					seenColumns.add(key);
					columnOrder.push(key);
				}
			}
			pendingMaps.push(map);

			if (pendingMaps.length >= batchRows) {
				const batch = flushBatch(false);
				if (batch) yield batch;
			}
		}

		const tail = flushBatch(true);
		if (tail) yield tail;
	} finally {
		if (!replayStream.destroyed) {
			replayStream.destroy();
		}
	}
}
