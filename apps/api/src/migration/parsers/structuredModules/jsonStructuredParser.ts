import type { Readable } from "node:stream";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { normalizeDecodedText } from "../../encoding.js";
import { StreamingJsonObjectArrayExtractor } from "./jsonStreamExtractor.js";
import { parseJsonSource } from "./jsonSyncParser.js";
import {
	appendRecordMapColumns,
	buildStreamBatch,
	clampBatchRows,
	createSafeTextDecoder,
	flattenValue,
	isPlainRecord,
	openTextChunkSource,
} from "./structuredTableUtils.js";
import {
	MAX_SINGLE_RECORD_CHARS,
	type StreamStructuredOptions,
	type StructuredParseResult,
	type StructuredStreamBatch,
} from "./structuredTypes.js";

const logger = createApiLogger("migrationJsonStructuredParser");

function* emitParsedTableInBatches(
	parsed: StructuredParseResult,
	batchRows: number,
	maxRows: number,
): Generator<StructuredStreamBatch, void, undefined> {
	const cappedRows = Number.isFinite(maxRows)
		? parsed.rows.slice(0, Math.max(0, maxRows))
		: parsed.rows;
	for (let idx = 0; idx < cappedRows.length; idx += batchRows) {
		yield {
			columns: parsed.columns,
			rows: cappedRows.slice(idx, idx + batchRows),
			recordPath: parsed.recordPath,
			firstRowNumber: idx + 1,
			warnings: idx === 0 ? parsed.warnings : [],
		};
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
	const batchRows = clampBatchRows(options?.batchRows);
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
		const batch = buildStreamBatch(
			pendingMaps,
			columnOrder,
			recordPath,
			emittedRows + 1,
			extraWarnings,
		);
		emittedRows += batch.rows.length;
		pendingMaps = [];
		return batch;
	};

	const pushParsedObject = (obj: unknown): void => {
		if (emittedRows + pendingMaps.length >= maxRows) return;
		const map = new Map<string, string>();
		flattenValue(obj, isPlainRecord(obj) ? "" : "value", map);
		appendRecordMapColumns(map, seenColumns, columnOrder);
		pendingMaps.push(map);
		sawAnyRecord = true;
	};

	const parseJsonlLine = (line: string, lineNumber: number): void => {
		try {
			pushParsedObject(JSON.parse(line));
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), lineNumber },
				"[structured] Invalid JSONL line skipped",
			);
			brokenJsonlCount += 1;
			if (firstBrokenJsonlLine === null) {
				firstBrokenJsonlLine = lineNumber;
			}
		}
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
					parseJsonlLine(tail, jsonlLineNumber);
				}
				break;
			}
			const line = jsonlCarry.slice(0, nlIdx).trim();
			jsonlCarry = jsonlCarry.slice(nlIdx + 1);
			if (!line) continue;
			jsonlLineNumber += 1;
			parseJsonlLine(line, jsonlLineNumber);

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
				} else if (trimmed.startsWith("{")) {
					const nlIdx = trimmed.indexOf("\n");
					if (nlIdx !== -1) {
						const firstLine = trimmed.slice(0, nlIdx).trim();
						const rest = trimmed.slice(nlIdx + 1).trimStart();
						if (firstLine.endsWith("}") && rest.startsWith("{")) {
							detectedMode = "jsonl";
						} else if (rest.length > 0 || trimmed.length > 4096) {
							detectedMode = "json";
						} else {
							continue;
						}
					} else if (trimmed.length > 4096) {
						detectedMode = "json";
					} else {
						continue;
					}
				} else {
					detectedMode = "json";
				}
				text = smallSingleObjectBuffer;
				smallSingleObjectBuffer = "";
			}

			if (detectedMode === "jsonl") {
				yield* processJsonlLines(text, false);
				if (emittedRows + pendingMaps.length >= maxRows) break;
				continue;
			}

			if (!sawAnyRecord && smallSingleObjectBuffer.length < MAX_SINGLE_RECORD_CHARS) {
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
				yield* emitParsedTableInBatches(parsed, batchRows, maxRows);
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
				yield* emitParsedTableInBatches(parsed, batchRows, maxRows);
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
