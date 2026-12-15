import { Readable } from "node:stream";
import { detectEncoding, normalizeDecodedText } from "../../encoding.js";
import { streamXmlTagElements } from "../streamingXmlRowScanner.js";
import {
	appendRecordMapColumns,
	buildStreamBatch,
	clampBatchRows,
	createSafeTextDecoder,
	openTextChunkSource,
} from "./structuredTableUtils.js";
import {
	HEAD_PROBE_BYTES,
	MAX_SINGLE_RECORD_CHARS,
	type StreamStructuredOptions,
	type StructuredStreamBatch,
} from "./structuredTypes.js";
import {
	detectRepeatingXmlTag,
	parseXmlSource,
	parseXmlTree,
	xmlNodeToRecord,
} from "./xmlTreeParser.js";

async function probeXmlStreamHeader(
	stream: Readable,
	forcedEncoding?: string | undefined,
): Promise<{
	recordTag: string | null;
	recordPath: string;
	hasDoctype: boolean;
	replayStream: Readable;
}> {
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
	const detectedEncoding = forcedEncoding ?? detectEncoding(combinedHead).encoding;
	const headText = normalizeDecodedText(
		createSafeTextDecoder(detectedEncoding).decode(combinedHead),
	);
	const detected = detectRepeatingXmlTag(headText);

	const replayStream = Readable.from(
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

	return {
		recordTag: detected.tagName,
		recordPath: detected.recordPath,
		hasDoctype: detected.hasDoctype,
		replayStream,
	};
}

/**
 * Потоковый парсер XML через `streamXmlTagElements` без `readFileSync` на весь файл.
 */
export async function* streamXmlSourceBatches(
	source: string | Buffer | Readable,
	options?: StreamStructuredOptions,
): AsyncGenerator<StructuredStreamBatch, void, undefined> {
	const batchRows = clampBatchRows(options?.batchRows);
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
			const probed = await probeXmlStreamHeader(stream, options?.encoding);
			recordTag = probed.recordTag;
			recordPath = probed.recordPath;
			hasDoctype = probed.hasDoctype;
			replayStream = probed.replayStream;
		}
	}

	const warnings: string[] = [];
	if (hasDoctype) {
		warnings.push(
			"Объявление DOCTYPE пропущено: внешние сущности XML не обрабатываются из соображений безопасности.",
		);
	}

	if (!recordTag) {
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
		const fullText = createSafeTextDecoder(encoding).decode(
			Buffer.concat(chunks, total),
		);
		const parsed = parseXmlSource(fullText);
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
		return;
	}

	const columnOrder: string[] = [];
	const seenColumns = new Set<string>();
	let pendingMaps: Map<string, string>[] = [];
	let emittedRows = 0;
	let firstBatch = true;

	const flushBatch = (isLast: boolean): StructuredStreamBatch | null => {
		if (pendingMaps.length === 0) return null;
		const batchWarnings = firstBatch ? [...warnings] : [];
		firstBatch = false;
		if (isLast && recordPath) {
			batchWarnings.push(`Записи найдены по пути «${recordPath}».`);
		}
		const batch = buildStreamBatch(
			pendingMaps,
			columnOrder,
			recordPath,
			emittedRows + 1,
			batchWarnings,
		);
		emittedRows += batch.rows.length;
		pendingMaps = [];
		return batch;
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
			appendRecordMapColumns(map, seenColumns, columnOrder);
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
