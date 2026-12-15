import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { TextDecoder } from "node:util";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { detectEncoding } from "../../encoding.js";
import {
	DEFAULT_STREAM_BATCH_ROWS,
	HEAD_PROBE_BYTES,
	MAX_FLATTEN_DEPTH,
	type StructuredStreamBatch,
} from "./structuredTypes.js";

const logger = createApiLogger("migrationStructuredParser");

export function createSafeTextDecoder(encoding: string): TextDecoder {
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

export function clampBatchRows(batchRows?: number | undefined): number {
	return Math.max(1, Math.min(batchRows ?? DEFAULT_STREAM_BATCH_ROWS, 1000));
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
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
export function flattenValue(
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
export function findRecordArray(root: unknown): { records: unknown[]; path: string } {
	let best: { records: unknown[]; path: string } = { records: [], path: "" };

	const visit = (value: unknown, path: string, depth: number): void => {
		if (depth > MAX_FLATTEN_DEPTH) return;
		if (Array.isArray(value)) {
			const objectItems = value.filter((item) => isPlainRecord(item));
			if (objectItems.length > best.records.length) {
				best = { records: value, path };
			}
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

/** Регистрирует новые колонки в порядке первого появления и возвращает собранные ключи. */
export function appendRecordMapColumns(
	map: Map<string, string>,
	seenColumns: Set<string>,
	columnOrder: string[],
): void {
	for (const key of map.keys()) {
		if (!seenColumns.has(key)) {
			seenColumns.add(key);
			columnOrder.push(key);
		}
	}
}

/** Собирает пакет строк для потокового возврата. */
export function buildStreamBatch(
	pendingMaps: readonly Map<string, string>[],
	columnOrder: readonly string[],
	recordPath: string,
	firstRowNumber: number,
	warnings: string[],
): StructuredStreamBatch {
	return {
		columns: [...columnOrder],
		rows: pendingMaps.map((map) => columnOrder.map((col) => map.get(col) ?? "")),
		recordPath,
		firstRowNumber,
		warnings,
	};
}

/** Собирает таблицу из списка объектов, объединяя ключи всех записей. */
export function recordsToTable(records: unknown[]): {
	columns: string[];
	rows: string[][];
	warnings: string[];
} {
	const warnings: string[] = [];
	const flattened: Map<string, string>[] = [];
	const columnOrder: string[] = [];
	const seenColumns = new Set<string>();
	let skippedPrimitives = 0;

	for (const record of records) {
		if (!isPlainRecord(record)) {
			skippedPrimitives += 1;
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
		appendRecordMapColumns(map, seenColumns, columnOrder);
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

export async function openTextChunkSource(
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
