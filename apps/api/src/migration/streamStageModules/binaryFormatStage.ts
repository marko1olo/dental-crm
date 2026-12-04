import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	inspectAccessDatabase,
	rankAccessTables,
	readAccessTableSample,
	streamAccessTableBatches,
} from "../formats/accessReader.js";
import { extractArchiveEntryToFile, inspectArchive } from "../formats/archiveContainers.js";
import {
	DEFAULT_ARCHIVE_MAX_NESTING_DEPTH,
	type SupportedArchiveFormat,
} from "../formats/archiveUnpacker.js";
import { parseDocxSource, parsePdfSource } from "../formats/officeExtractors.js";
import { alignRow } from "./batchTransformer.js";
import type {
	DetectSourceShapeInput,
	RowBatch,
	SourceShape,
	StreamSourceRowsInput,
} from "./types.js";

const logger = createApiLogger("migrationBinaryFormatStage");

export function isSupportedArchiveContainer(
	format: SourceShape["containerFormat"],
): format is SupportedArchiveFormat {
	return format === "zip_archive" || format === "seven_zip" || format === "rar";
}

export async function detectAccessShape(
	input: DetectSourceShapeInput,
): Promise<SourceShape> {
	const inspection = await inspectAccessDatabase(input.filePath);
	const ranked = rankAccessTables(inspection.tables);
	const chosen = input.preferredTable
		? (inspection.tables.find((table) => table.name === input.preferredTable) ?? ranked[0])
		: ranked[0];

	if (!chosen) {
		throw new Error(
			`В базе MS Access не найдено таблиц с данными. ${inspection.warnings.join(" ")}`.trim(),
		);
	}

	const sample = await readAccessTableSample(input.filePath, chosen.name, 2000);
	const warnings = [...inspection.warnings];
	if (ranked.length > 1) {
		warnings.push(
			`В базе ${ranked.length} таблиц(ы): ${ranked
				.slice(0, 8)
				.map((table) => `${table.name} (${table.rowCount})`)
				.join(", ")}. Выбрана «${chosen.name}».`,
		);
	}

	return {
		sourceKind: "api",
		containerFormat: "access",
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

export async function detectOfficeOrPdfShape(
	formatId: "docx" | "pdf",
	input: DetectSourceShapeInput,
): Promise<SourceShape> {
	if (formatId === "pdf") {
		const parsed = await parsePdfSource(input.filePath, input.fileName);
		const firstTable = parsed.tables[0];
		return {
			sourceKind: parsed.isTabular ? "spreadsheet" : "free_text",
			containerFormat: "pdf",
			detectedEncoding: "utf-8",
			encodingConfidence: 1,
			delimiter: null,
			columns: firstTable?.columns ?? ["Строка"],
			tableName: firstTable?.name ?? input.fileName,
			sampleRows: (firstTable?.rows ?? []).slice(0, 2000),
			warnings: parsed.warnings,
			streamable: false,
		};
	}

	const parsed = await parseDocxSource(input.filePath, input.fileName);
	const chosen = input.preferredTable
		? (parsed.tables.find((t) => t.name === input.preferredTable) ?? parsed.tables[0])
		: parsed.tables[0];
	return {
		sourceKind: parsed.isTabular ? "spreadsheet" : "free_text",
		containerFormat: "docx",
		detectedEncoding: "utf-8",
		encodingConfidence: 1,
		delimiter: null,
		columns: chosen?.columns ?? ["Строка"],
		tableName: chosen?.name ?? input.fileName,
		sampleRows: (chosen?.rows ?? []).slice(0, 2000),
		warnings: parsed.warnings,
		streamable: false,
		...(parsed.tables.length > 0
			? {
					availableTables: parsed.tables.map((t) => ({
						name: t.name,
						rowCount: t.rows.length,
						columns: t.columns.length,
					})),
					selectedTable: chosen?.name ?? parsed.tables[0]?.name ?? input.fileName,
				}
			: {}),
	};
}

export async function detectArchiveContainerShape(
	formatId: SupportedArchiveFormat,
	input: DetectSourceShapeInput,
	detectInnerShape: (innerInput: DetectSourceShapeInput) => Promise<SourceShape>,
): Promise<SourceShape> {
	const currentDepth = input.archiveDepth ?? 0;
	const inspection = await inspectArchive(input.filePath, formatId, { currentDepth });
	const readableEntries = inspection.entries.filter(
		(entry) =>
			entry.format.readable &&
			entry.format.id !== "dbf_memo" &&
			!(
				isSupportedArchiveContainer(entry.format.id as SourceShape["containerFormat"]) &&
				currentDepth + 1 >= DEFAULT_ARCHIVE_MAX_NESTING_DEPTH
			),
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
				"В архиве не найдено ни одной поддерживаемой таблицы или выгрузки.",
		);
	}

	const tempDir = await mkdtemp(path.join(tmpdir(), "dente-arc-shape-"));
	try {
		const extracted = await extractArchiveEntryToFile(
			input.filePath,
			formatId,
			chosenEntry.entryName,
			tempDir,
			{ currentDepth },
		);
		if (!extracted) {
			throw new Error(
				`Не удалось потоково извлечь «${chosenEntry.entryName}» из архива.`,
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
				await extractArchiveEntryToFile(
					input.filePath,
					formatId,
					memoEntry.entryName,
					tempDir,
					{ currentDepth },
				);
			}
		}

		const fileInfo = await stat(extracted.filePath);
		const innerShape = await detectInnerShape({
			filePath: extracted.filePath,
			fileName: chosenEntry.baseName,
			byteSize: fileInfo.size,
			forcedKind: input.forcedKind,
			archiveDepth: currentDepth + 1,
		});

		return {
			...innerShape,
			containerFormat: formatId,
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
				"[binaryFormatStage] Failed to cleanup archive probe temp directory",
			);
		});
	}
}

export async function* streamArchiveContainerRows(
	formatId: SupportedArchiveFormat,
	input: StreamSourceRowsInput,
	batchRows: number,
	detectInnerShape: (innerInput: DetectSourceShapeInput) => Promise<SourceShape>,
	streamInnerRows: (innerInput: StreamSourceRowsInput) => AsyncGenerator<RowBatch>,
): AsyncGenerator<RowBatch> {
	const inspection = await inspectArchive(input.filePath, formatId, {
		currentDepth: 0,
	});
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

	const tempDir = await mkdtemp(path.join(tmpdir(), "dente-arc-stream-"));
	try {
		const extracted = await extractArchiveEntryToFile(
			input.filePath,
			formatId,
			chosenEntry.entryName,
			tempDir,
			{ currentDepth: 0 },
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
				await extractArchiveEntryToFile(
					input.filePath,
					formatId,
					memoEntry.entryName,
					tempDir,
					{ currentDepth: 0 },
				);
			}
		}

		const fileInfo = await stat(extracted.filePath);
		const innerShape = await detectInnerShape({
			filePath: extracted.filePath,
			fileName: chosenEntry.baseName,
			byteSize: fileInfo.size,
			archiveDepth: 1,
		});

		yield* streamInnerRows({
			filePath: extracted.filePath,
			fileName: chosenEntry.baseName,
			shape: innerShape,
			batchRows,
		});
	} finally {
		await rm(tempDir, { recursive: true, force: true }).catch((rmErr: unknown) => {
			logger.warn(
				{ err: safeLogError(rmErr), tempDir },
				"[binaryFormatStage] Failed to cleanup archive stream temp directory",
			);
		});
	}
}

export async function* streamAccessOrOfficeRows(
	containerFormat: "access" | "docx" | "pdf",
	input: StreamSourceRowsInput,
	batchRows: number,
): AsyncGenerator<RowBatch> {
	const columnCount = input.shape.columns.length;

	if (containerFormat === "access") {
		const targetTable = input.shape.selectedTable ?? input.shape.tableName;
		if (!targetTable) return;
		for await (const batch of streamAccessTableBatches(
			input.filePath,
			targetTable,
			Math.min(batchRows, 250),
		)) {
			if (batch.rows.length === 0) continue;
			yield {
				tableName: targetTable,
				columns: batch.columns,
				rows: batch.rows.map((row) =>
					alignRow(row, columnCount || batch.columns.length, input.shape.delimiter),
				),
				firstRowNumber: batch.firstRowNumber,
			};
		}
		return;
	}

	const parsed =
		containerFormat === "docx"
			? await parseDocxSource(input.filePath, input.fileName)
			: await parsePdfSource(input.filePath, input.fileName);
	const chosen = input.shape.selectedTable
		? (parsed.tables.find((t) => t.name === input.shape.selectedTable) ?? parsed.tables[0])
		: parsed.tables[0];
	if (!chosen || chosen.rows.length === 0) return;

	const safeBatch = Math.max(1, batchRows);
	for (let offset = 0; offset < chosen.rows.length; offset += safeBatch) {
		const slice = chosen.rows.slice(offset, offset + safeBatch);
		yield {
			tableName: chosen.name,
			columns: chosen.columns,
			rows: slice.map((row) =>
				alignRow(row, chosen.columns.length || columnCount, input.shape.delimiter),
			),
			firstRowNumber: offset + 1,
		};
	}
}
