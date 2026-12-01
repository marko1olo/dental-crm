import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { decodeSourceBuffer } from "../encoding.js";
import { extractZipEntryToFile, inspectZipArchive } from "../formats/archiveUnpacker.js";
import {
	findMemoFile,
	type MemoFile,
	openMemoFile,
} from "../formats/dbfMemo.js";
import { identifyFormat } from "../formats/signatures.js";
import { inspectSqlDump, streamSqlDumpBatches } from "../formats/sqlDumpLexer.js";
import {
	inspectSqlite,
	rankTablesByRelevance,
	readSqliteSample,
	streamSqliteTable,
} from "../formats/sqlite.js";
import { looksLikeDbf } from "../parsers/dbf.js";
import { detectDelimiter, parseDelimited } from "../parsers/delimited.js";
import {
	readXlsxSheetNames,
	streamOdsSheetBatches,
	streamXlsxSheetBatches,
} from "../parsers/spreadsheet.js";
import {
	streamJsonSourceBatches,
	streamXmlSourceBatches,
} from "../parsers/structured.js";
import { readUploadHead } from "../uploadStore.js";
import { alignRow, applyDbfMemoFields } from "./batchTransformer.js";
import {
	asciiHead,
	collectDbfSample,
	readDbfMeta,
	streamDbfRows,
	streamDelimitedRows,
} from "./streamReader.js";
import {
	HEAD_PROBE_BYTES,
	STREAM_BATCH_ROWS,
	type DetectSourceShapeInput,
	type RowBatch,
	type SourceShape,
	type StreamSourceRowsInput,
} from "./types.js";

const logger = createApiLogger("migrationStagePipeline");

function alignStructuredSampleRows(
	rows: string[][],
	targetWidth: number,
): string[][] {
	if (targetWidth <= 0) return rows;
	return rows.map((row) =>
		row.length === targetWidth
			? row
			: [...row, ...Array<string>(Math.max(0, targetWidth - row.length)).fill("")],
	);
}

/**
 * Определяет форму источника по его началу или потоковой шапке.
 *
 * Все поддерживаемые форматы (CSV, DBF, SQLite, XLSX/XLSM, ODS, JSON/NDJSON,
 * XML, SQL-дампы, ZIP-архивы) читаются потоком без readUploadFully и OOM.
 */
export async function detectSourceShape(
	input: DetectSourceShapeInput,
): Promise<SourceShape> {
	const head = await readUploadHead(
		input.filePath,
		Math.min(HEAD_PROBE_BYTES, input.byteSize),
	);

	// ---- DBF: определяется по заголовку, читается потоком.
	if (
		input.forcedKind === "dbf" ||
		(input.forcedKind === undefined && looksLikeDbf(head))
	) {
		const meta = await readDbfMeta(input.filePath);
		const sample = await collectDbfSample(input.filePath, meta, 2000);
		return {
			sourceKind: "dbf",
			containerFormat: "dbf",
			detectedEncoding: meta.encoding,
			encodingConfidence: meta.encodingFromHeader ? 1 : 0.5,
			delimiter: null,
			columns: meta.columns,
			tableName: input.fileName,
			sampleRows: sample,
			warnings: meta.warnings,
			streamable: true,
		};
	}

	/**
	 * SQLite: читается встроенной читалкой через keyset-курсор (rowid > ?).
	 */
	if (asciiHead(head, 0, 15) === "SQLite format 3") {
		const inspection = inspectSqlite(input.filePath);
		const ranked = rankTablesByRelevance(inspection.tables);
		const chosen = input.preferredTable
			? (inspection.tables.find(
					(table) => table.name === input.preferredTable,
				) ?? ranked[0])
			: ranked[0];

		if (!chosen) {
			throw new Error(
				`В базе SQLite нет таблиц с данными. ${inspection.warnings.join(" ")}`.trim(),
			);
		}

		const sample = readSqliteSample(input.filePath, chosen.name, 2000);
		const warnings = [...inspection.warnings];
		if (ranked.length > 1) {
			warnings.push(
				`В базе ${ranked.length} таблиц(ы) с данными: ${ranked
					.slice(0, 8)
					.map((table) => `${table.name} (${table.rowCount})`)
					.join(
						", ",
					)}. Переносится «${chosen.name}»; другую можно выбрать при сопоставлении.`,
			);
		}

		return {
			sourceKind: "api",
			containerFormat: "sqlite",
			detectedEncoding: "utf-8",
			encodingConfidence: 1,
			delimiter: null,
			columns: sample.columns,
			tableName: chosen.name,
			sampleRows: sample.rows,
			warnings,
			streamable: true,
			availableTables: ranked.map((table) => ({
				name: table.name,
				rowCount: table.rowCount,
				columns: table.columns.length,
			})),
			selectedTable: chosen.name,
		};
	}

	// ---- ZIP-контейнеры: XLSX/XLSM, ODS или ZIP-архив выгрузок (yauzl, без OOM).
	const looksZip = head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b;
	const lowerFileName = input.fileName.toLowerCase();
	const zipSig = looksZip ? identifyFormat(head, input.fileName) : null;
	const isOds =
		looksZip &&
		(lowerFileName.endsWith(".ods") ||
			head.includes(Buffer.from("opendocument.spreadsheet")));
	const isXlsx =
		looksZip &&
		!isOds &&
		(lowerFileName.endsWith(".xlsx") ||
			lowerFileName.endsWith(".xlsm") ||
			zipSig?.id === "zip_ooxml");

	if (isXlsx) {
		const sheetNames = await readXlsxSheetNames(input.filePath);
		const selectedIdx =
			input.preferredTable && sheetNames.includes(input.preferredTable)
				? sheetNames.indexOf(input.preferredTable)
				: 0;
		const sampleRows: string[][] = [];
		let columns: string[] = [];
		let tableName = sheetNames[selectedIdx] ?? input.fileName;
		const warnings: string[] = [];

		for await (const batch of streamXlsxSheetBatches(input.filePath, {
			batchRows: 250,
			maxRowsPerSheet: 2000,
			sheetIndex: selectedIdx,
		})) {
			if (columns.length === 0) {
				columns = batch.columns;
				tableName = batch.sheetName;
			}
			warnings.push(...batch.warnings);
			for (const row of batch.rows) {
				if (sampleRows.length >= 2000) break;
				sampleRows.push(row);
			}
			if (sampleRows.length >= 2000) break;
		}

		if (sheetNames.length > 1) {
			warnings.push(
				`В книге ${sheetNames.length} лист(ов): ${sheetNames.join(", ")}.`,
			);
		}

		return {
			sourceKind: "spreadsheet",
			containerFormat: "xlsx",
			detectedEncoding: "utf-8",
			encodingConfidence: 1,
			delimiter: null,
			columns,
			tableName,
			sampleRows,
			warnings: Array.from(new Set(warnings)),
			streamable: true,
			...(sheetNames.length > 0
				? {
						availableTables: sheetNames.map((name, idx) => ({
							name,
							rowCount: idx === selectedIdx ? sampleRows.length : 0,
							columns: idx === selectedIdx ? columns.length : 0,
						})),
						selectedTable: tableName,
					}
				: {}),
		};
	}

	if (isOds) {
		const sheetNamesSeen: string[] = [];
		const sampleRows: string[][] = [];
		let columns: string[] = [];
		let tableName = input.fileName;
		const warnings: string[] = [];

		for await (const batch of streamOdsSheetBatches(input.filePath, {
			batchRows: 250,
			maxRowsPerSheet: 2000,
		})) {
			if (!sheetNamesSeen.includes(batch.sheetName)) {
				sheetNamesSeen.push(batch.sheetName);
			}
			const isSelectedSheet = input.preferredTable
				? batch.sheetName === input.preferredTable
				: tableName === input.fileName || batch.sheetName === tableName;
			if (isSelectedSheet) {
				if (columns.length === 0) {
					columns = batch.columns;
					tableName = batch.sheetName;
				}
				warnings.push(...batch.warnings);
				for (const row of batch.rows) {
					if (sampleRows.length >= 2000) break;
					sampleRows.push(row);
				}
			}
		}

		return {
			sourceKind: "spreadsheet",
			containerFormat: "ods",
			detectedEncoding: "utf-8",
			encodingConfidence: 1,
			delimiter: null,
			columns,
			tableName,
			sampleRows,
			warnings: Array.from(new Set(warnings)),
			streamable: true,
			...(sheetNamesSeen.length > 0
				? {
						availableTables: sheetNamesSeen.map((name) => ({
							name,
							rowCount: name === tableName ? sampleRows.length : 0,
							columns: name === tableName ? columns.length : 0,
						})),
						selectedTable: tableName,
					}
				: {}),
		};
	}

	if (looksZip) {
		const inspection = await inspectZipArchive(input.filePath);
		const readableEntries = inspection.entries.filter(
			(entry) => entry.format.readable && entry.format.id !== "dbf_memo",
		);
		const chosenEntry = input.preferredTable
			? (readableEntries.find(
					(entry) =>
						entry.entryName === input.preferredTable ||
						entry.baseName === input.preferredTable,
				) ?? readableEntries[0])
			: readableEntries[0];

		if (!chosenEntry) {
			const guidanceList = inspection.entries
				.map((entry) => entry.format.guidance)
				.filter((msg): msg is string => Boolean(msg));
			const rejectedList = inspection.rejectedEntries.map((r) => r.reason);
			const details = [...rejectedList, ...guidanceList].slice(0, 3).join(" ");
			throw new Error(
				details ||
					"В ZIP-архиве не найдено ни одной поддерживаемой таблицы или выгрузки.",
			);
		}

		const tempDir = await mkdtemp(path.join(tmpdir(), "dente-zip-shape-"));
		try {
			const extracted = await extractZipEntryToFile(
				input.filePath,
				chosenEntry.entryName,
				tempDir,
			);
			if (!extracted) {
				throw new Error(
					`Не удалось потоково извлечь «${chosenEntry.entryName}» из ZIP-архива.`,
				);
			}
			if (chosenEntry.format.id === "dbf") {
				const baseStem = chosenEntry.baseName.replace(/\.dbf$/i, "").toLowerCase();
				const memoEntry = inspection.entries.find((entry) => {
					const lowerBase = entry.baseName.toLowerCase();
					return (
						lowerBase === `${baseStem}.fpt` || lowerBase === `${baseStem}.dbt`
					);
				});
				if (memoEntry) {
					await extractZipEntryToFile(input.filePath, memoEntry.entryName, tempDir);
				}
			}

			const fileInfo = await stat(extracted.filePath);
			const innerShape = await detectSourceShape({
				filePath: extracted.filePath,
				fileName: chosenEntry.baseName,
				byteSize: fileInfo.size,
				forcedKind: input.forcedKind,
			});

			return {
				...innerShape,
				containerFormat: "zip_archive",
				selectedTable: chosenEntry.entryName,
				availableTables: readableEntries.map((entry) => ({
					name: entry.entryName,
					rowCount:
						entry.entryName === chosenEntry.entryName
							? innerShape.sampleRows.length
							: 0,
					columns:
						entry.entryName === chosenEntry.entryName
							? innerShape.columns.length
							: 0,
				})),
				warnings: Array.from(
					new Set([...inspection.warnings, ...innerShape.warnings]),
				),
				streamable: true,
			};
		} finally {
			await rm(tempDir, { recursive: true, force: true }).catch((rmErr: unknown) => {
				logger.warn(
					{ err: safeLogError(rmErr), tempDir },
					"[stagePipeline] Failed to cleanup ZIP probe temp directory",
				);
			});
		}
	}

	// ---- Текстовые и закрытые СУБД-форматы по голове файла.
	const decodedHead = decodeSourceBuffer(head);
	const headText = decodedHead.text.trimStart();
	const sig = identifyFormat(head, input.fileName);

	if (
		input.forcedKind === undefined &&
		!sig.readable &&
		sig.id !== "unknown" &&
		sig.guidance
	) {
		throw new Error(`${sig.title}: ${sig.guidance}`);
	}

	// ---- Потоковый SQL-дамп (MySQL/MariaDB INSERT, PostgreSQL COPY).
	if (
		input.forcedKind === "sql_dump" ||
		(input.forcedKind === undefined && sig.id === "sql_dump")
	) {
		const inspection = await inspectSqlDump(input.filePath, {
			encoding: decodedHead.encoding,
			sampleRowsPerTable: 2000,
		});
		const ranked = [...inspection.tables].sort(
			(a, b) => b.estimatedRowsRead - a.estimatedRowsRead,
		);
		const chosen = input.preferredTable
			? (inspection.tables.find((t) => t.tableName === input.preferredTable) ??
				ranked[0])
			: ranked[0];

		if (!chosen) {
			throw new Error(
				inspection.warnings.join(" ") ||
					"В SQL-дампе не найдено таблиц с данными INSERT или COPY.",
			);
		}

		return {
			sourceKind: "sql_dump",
			containerFormat: "sql_dump",
			detectedEncoding: inspection.detectedEncoding,
			encodingConfidence: inspection.encodingConfidence,
			delimiter: null,
			columns: chosen.columns,
			tableName: chosen.tableName,
			sampleRows: chosen.sampleRows,
			warnings: inspection.warnings,
			streamable: true,
			availableTables: ranked.map((t) => ({
				name: t.tableName,
				rowCount: t.estimatedRowsRead,
				columns: t.columns.length,
			})),
			selectedTable: chosen.tableName,
		};
	}

	// ---- Потоковый JSON / NDJSON.
	if (
		input.forcedKind === "json" ||
		(input.forcedKind === undefined &&
			(sig.id === "json" ||
				headText.startsWith("{") ||
				headText.startsWith("[")))
	) {
		let columns: string[] = [];
		let sampleRows: string[][] = [];
		const warnings: string[] = [...decodedHead.warnings];
		let tableName = input.fileName;

		for await (const batch of streamJsonSourceBatches(input.filePath, {
			encoding: decodedHead.encoding,
			batchRows: 250,
			maxRows: 2000,
		})) {
			if (batch.columns.length >= columns.length) {
				columns = batch.columns;
			}
			if (batch.recordPath && tableName === input.fileName) {
				tableName = batch.recordPath;
			}
			warnings.push(...batch.warnings);
			for (const row of batch.rows) {
				if (sampleRows.length >= 2000) break;
				sampleRows.push(row);
			}
			if (sampleRows.length >= 2000) break;
		}
		sampleRows = alignStructuredSampleRows(sampleRows, columns.length);

		return {
			sourceKind: "json",
			containerFormat: "json",
			detectedEncoding: decodedHead.encoding,
			encodingConfidence: decodedHead.confidence,
			delimiter: null,
			columns,
			tableName,
			sampleRows,
			warnings: Array.from(new Set(warnings)),
			streamable: true,
		};
	}

	// ---- Потоковый XML.
	if (
		input.forcedKind === "xml" ||
		(input.forcedKind === undefined &&
			(sig.id === "xml" || headText.startsWith("<")))
	) {
		let columns: string[] = [];
		let sampleRows: string[][] = [];
		const warnings: string[] = [...decodedHead.warnings];
		let tableName = input.fileName;

		for await (const batch of streamXmlSourceBatches(input.filePath, {
			encoding: decodedHead.encoding,
			batchRows: 250,
			maxRows: 2000,
		})) {
			if (batch.columns.length >= columns.length) {
				columns = batch.columns;
			}
			if (batch.recordPath && tableName === input.fileName) {
				tableName = batch.recordPath;
			}
			warnings.push(...batch.warnings);
			for (const row of batch.rows) {
				if (sampleRows.length >= 2000) break;
				sampleRows.push(row);
			}
			if (sampleRows.length >= 2000) break;
		}
		sampleRows = alignStructuredSampleRows(sampleRows, columns.length);

		return {
			sourceKind: "xml",
			containerFormat: "xml",
			detectedEncoding: decodedHead.encoding,
			encodingConfidence: decodedHead.confidence,
			delimiter: null,
			columns,
			tableName,
			sampleRows,
			warnings: Array.from(new Set(warnings)),
			streamable: true,
		};
	}

	// ---- Текстовая таблица (CSV/TSV): читается потоком.
	const delimiter = detectDelimiter(decodedHead.text).delimiter;
	const headParsed = parseDelimited(decodedHead.text, delimiter);
	return {
		sourceKind: "delimited",
		containerFormat: "delimited",
		detectedEncoding: decodedHead.encoding,
		encodingConfidence: decodedHead.confidence,
		delimiter,
		columns: headParsed.columns,
		tableName: input.fileName,
		// Последняя строка головы может быть обрезана посередине — отбрасываем её.
		sampleRows: headParsed.rows.slice(
			0,
			Math.max(0, Math.min(2000, headParsed.rows.length - 1)),
		),
		warnings: [...decodedHead.warnings, ...headParsed.warnings],
		streamable: true,
	};
}

/**
 * Единый потоковый генератор строк источника для всех форматов (без readUploadFully и OOM).
 */
export async function* streamSourceRows(
	input: StreamSourceRowsInput,
): AsyncGenerator<RowBatch> {
	const batchRows = input.batchRows ?? STREAM_BATCH_ROWS;
	const columnCount = input.shape.columns.length;
	const containerFormat = input.shape.containerFormat;

	// ---- ZIP-архив выгрузок: потоково извлекаем целевой файл и читаем внутренним стримером.
	if (containerFormat === "zip_archive") {
		const inspection = await inspectZipArchive(input.filePath);
		const readableEntries = inspection.entries.filter(
			(entry) => entry.format.readable && entry.format.id !== "dbf_memo",
		);
		const chosenEntry = input.shape.selectedTable
			? (readableEntries.find(
					(entry) =>
						entry.entryName === input.shape.selectedTable ||
						entry.baseName === input.shape.selectedTable,
				) ?? readableEntries[0])
			: readableEntries[0];

		if (!chosenEntry) return;

		const tempDir = await mkdtemp(path.join(tmpdir(), "dente-zip-stream-"));
		try {
			const extracted = await extractZipEntryToFile(
				input.filePath,
				chosenEntry.entryName,
				tempDir,
			);
			if (!extracted) return;

			if (chosenEntry.format.id === "dbf") {
				const baseStem = chosenEntry.baseName.replace(/\.dbf$/i, "").toLowerCase();
				const memoEntry = inspection.entries.find((entry) => {
					const lowerBase = entry.baseName.toLowerCase();
					return (
						lowerBase === `${baseStem}.fpt` || lowerBase === `${baseStem}.dbt`
					);
				});
				if (memoEntry) {
					await extractZipEntryToFile(input.filePath, memoEntry.entryName, tempDir);
				}
			}

			const fileInfo = await stat(extracted.filePath);
			const innerShape = await detectSourceShape({
				filePath: extracted.filePath,
				fileName: chosenEntry.baseName,
				byteSize: fileInfo.size,
			});

			yield* streamSourceRows({
				filePath: extracted.filePath,
				fileName: chosenEntry.baseName,
				shape: innerShape,
				batchRows,
			});
		} finally {
			await rm(tempDir, { recursive: true, force: true }).catch((rmErr: unknown) => {
				logger.warn(
					{ err: safeLogError(rmErr), tempDir },
					"[stagePipeline] Failed to cleanup ZIP stream temp directory",
				);
			});
		}
		return;
	}

	let rowNumber =
		input.shape.sourceKind === "dbf" || containerFormat === "sqlite"
			? 1
			: 2;

	// ---- SQLite: keyset-курсор партиями <= 250 строк.
	if (
		containerFormat === "sqlite" ||
		(containerFormat === undefined &&
			input.shape.sourceKind === "api" &&
			input.shape.selectedTable !== undefined)
	) {
		const targetTable = input.shape.selectedTable;
		if (!targetTable) return;
		for await (const batch of streamSqliteTable(
			input.filePath,
			targetTable,
			Math.min(batchRows, 250),
		)) {
			if (batch.rows.length === 0) continue;
			yield {
				tableName: input.shape.tableName,
				columns: batch.columns,
				rows: batch.rows.map((row) =>
					alignRow(row, columnCount, input.shape.delimiter),
				),
				firstRowNumber: rowNumber,
			};
			rowNumber += batch.rows.length;
		}
		return;
	}

	// ---- SQL-дамп: безопасный потоковый лексер без исполнения DDL в БД DENTE.
	if (containerFormat === "sql_dump" || input.shape.sourceKind === "sql_dump") {
		for await (const batch of streamSqlDumpBatches(input.filePath, {
			encoding: input.shape.detectedEncoding,
			batchRows: Math.min(batchRows, 250),
			...(input.shape.selectedTable
				? { targetTable: input.shape.selectedTable }
				: {}),
		})) {
			if (batch.rows.length === 0) continue;
			const targetWidth = batch.columns.length || columnCount;
			yield {
				tableName: batch.tableName,
				columns: batch.columns,
				rows: batch.rows.map((row) =>
					alignRow(row, targetWidth, input.shape.delimiter),
				),
				firstRowNumber: batch.firstRowNumber,
			};
		}
		return;
	}

	// ---- DBF + необязательный memo-файл (.fpt/.dbt).
	if (containerFormat === "dbf" || input.shape.sourceKind === "dbf") {
		const meta = await readDbfMeta(input.filePath);
		const memoFieldIndexes = meta.fields
			.map((field, index) => ({ field, index }))
			.filter((entry) => entry.field.type === "M")
			.map((entry) => entry.index);

		let memo: MemoFile | null = null;
		if (memoFieldIndexes.length > 0) {
			const memoPath = await findMemoFile(input.filePath);
			if (memoPath) {
				try {
					memo = await openMemoFile(memoPath, meta.encoding);
				} catch (memoErr: unknown) {
					// Повреждённый memo не должен остановить перенос остальных полей.
					logger.warn(
						{ err: safeLogError(memoErr), memoPath },
						"[stagePipeline] Failed to open DBF memo file; continuing without memo fields",
					);
					memo = null;
				}
			}
		}

		try {
			for await (const batch of streamDbfRows(
				input.filePath,
				meta,
				batchRows,
			)) {
				if (batch.rows.length === 0) continue;

				if (memo && memoFieldIndexes.length > 0) {
					await applyDbfMemoFields(batch.rows, memoFieldIndexes, memo);
				}

				yield {
					tableName: input.shape.tableName,
					columns: input.shape.columns,
					rows: batch.rows.map((row) =>
						alignRow(row, columnCount, input.shape.delimiter),
					),
					firstRowNumber: rowNumber,
				};
				rowNumber += batch.rows.length;
			}
		} finally {
			await memo?.close();
		}
		return;
	}

	// ---- OpenDocument (.ods): потоковый SAX по content.xml.
	const lowerName = input.fileName.toLowerCase();
	if (
		containerFormat === "ods" ||
		(containerFormat === undefined &&
			input.shape.sourceKind === "spreadsheet" &&
			lowerName.endsWith(".ods"))
	) {
		for await (const batch of streamOdsSheetBatches(input.filePath, {
			batchRows,
		})) {
			if (batch.rows.length === 0) continue;
			if (
				input.shape.selectedTable &&
				batch.sheetName !== input.shape.selectedTable
			) {
				continue;
			}
			yield {
				tableName: batch.sheetName,
				columns: batch.columns,
				rows: batch.rows.map((row) =>
					alignRow(row, batch.columns.length || columnCount, input.shape.delimiter),
				),
				firstRowNumber: batch.firstRowNumber,
			};
		}
		return;
	}

	// ---- Excel (.xlsx / .xlsm): потоковый yauzl + SAX.
	if (containerFormat === "xlsx" || input.shape.sourceKind === "spreadsheet") {
		let sheetIndex: number | undefined;
		if (input.shape.selectedTable) {
			const sheetNames = await readXlsxSheetNames(input.filePath);
			const foundIdx = sheetNames.indexOf(input.shape.selectedTable);
			if (foundIdx >= 0) {
				sheetIndex = foundIdx;
			}
		}

		for await (const batch of streamXlsxSheetBatches(input.filePath, {
			batchRows,
			...(sheetIndex !== undefined ? { sheetIndex } : {}),
		})) {
			if (batch.rows.length === 0) continue;
			yield {
				tableName: batch.sheetName,
				columns: batch.columns,
				rows: batch.rows.map((row) =>
					alignRow(row, batch.columns.length || columnCount, input.shape.delimiter),
				),
				firstRowNumber: batch.firstRowNumber,
			};
		}
		return;
	}

	// ---- Потоковый JSON / NDJSON.
	if (containerFormat === "json" || input.shape.sourceKind === "json") {
		for await (const batch of streamJsonSourceBatches(input.filePath, {
			encoding: input.shape.detectedEncoding,
			batchRows,
		})) {
			if (batch.rows.length === 0) continue;
			const targetWidth = batch.columns.length || columnCount;
			yield {
				tableName: batch.recordPath || input.shape.tableName,
				columns: batch.columns,
				rows: batch.rows.map((row) =>
					alignRow(row, targetWidth, input.shape.delimiter),
				),
				firstRowNumber: batch.firstRowNumber,
			};
		}
		return;
	}

	// ---- Потоковый XML.
	if (containerFormat === "xml" || input.shape.sourceKind === "xml") {
		for await (const batch of streamXmlSourceBatches(input.filePath, {
			encoding: input.shape.detectedEncoding,
			batchRows,
		})) {
			if (batch.rows.length === 0) continue;
			const targetWidth = batch.columns.length || columnCount;
			yield {
				tableName: batch.recordPath || input.shape.tableName,
				columns: batch.columns,
				rows: batch.rows.map((row) =>
					alignRow(row, targetWidth, input.shape.delimiter),
				),
				firstRowNumber: batch.firstRowNumber,
			};
		}
		return;
	}

	// ---- Потоковый табличный текст (CSV / TSV / буфер обмена).
	for await (const batch of streamDelimitedRows(
		input.filePath,
		input.shape.detectedEncoding,
		input.shape.delimiter ?? ";",
		true,
		batchRows,
	)) {
		if (batch.rows.length === 0) continue;
		yield {
			tableName: input.shape.tableName,
			columns: input.shape.columns,
			rows: batch.rows.map((row) =>
				alignRow(row, columnCount, input.shape.delimiter),
			),
			firstRowNumber: rowNumber,
		};
		rowNumber += batch.rows.length;
	}
}
