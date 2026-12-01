import { randomUUID } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { MigrationSourceKind } from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { decodeSourceBuffer, normalizeDecodedText } from "../encoding.js";
import { streamZipArchiveEntries } from "../formats/archiveUnpacker.js";
import { identifyFormat } from "../formats/signatures.js";
import { streamSqlDumpBatches } from "../formats/sqlDumpLexer.js";
import {
	inspectSqlite,
	rankTablesByRelevance,
	readSqliteSample,
} from "../formats/sqlite.js";
import { looksLikeDbf, parseDbf } from "./dbf.js";
import { parseDelimited } from "./delimited.js";
import { looksLikeZipContainer, parseOds, parseXlsx } from "./spreadsheet.js";
import { parseJsonSource, parseXmlSource } from "./structured.js";

const logger = createApiLogger("migrationParsersIndex");

/**
 * Единая точка входа разбора источника.
 *
 * Любой формат приводится к одному виду — набор таблиц «имя, колонки, строки».
 * Дальше движок не знает и не должен знать, приехали данные из DBF-таблицы
 * FoxPro или из вставки в буфер обмена: правила нормализации, карантина и
 * идемпотентности для них одни.
 */

export interface ParsedTable {
	/** Имя таблицы внутри источника: файл DBF, лист книги, путь в JSON. */
	name: string;
	columns: string[];
	rows: string[][];
	/** Номера строк источника, требующие изоляции ещё до разбора значений. */
	suspectRowNumbers: number[];
}

export interface ParsedSource {
	sourceKind: MigrationSourceKind;
	tables: ParsedTable[];
	detectedEncoding: string;
	encodingConfidence: number;
	/** Разделитель для табличных источников, иначе null. */
	delimiter: string | null;
	warnings: string[];
	/** Суммарное число строк данных по всем таблицам. */
	totalRows: number;
}

export interface ParseSourceInput {
	/** Имя файла или источника — участвует только в выборе разбора по расширению. */
	sourceName: string;
	/** Двоичное содержимое, если источник — файл. */
	content?: Buffer | undefined;
	/** Текстовое содержимое, если источник — вставка или уже раскодированный текст. */
	rawText?: string | undefined;
	/** Явно указанный оператором формат. Отменяет определение по содержимому. */
	forcedKind?: MigrationSourceKind | undefined;
}

function extensionOf(sourceName: string): string {
	return (
		sourceName
			.split(/[./\\]/)
			.pop()
			?.toLowerCase() ?? ""
	);
}

/**
 * Похож ли текст на JSON. Проверка по первому непробельному символу, а не
 * попыткой JSON.parse: на выгрузке в 20 МБ неудачный parse стоит секунды.
 */
function looksLikeJson(text: string): boolean {
	const head = text.slice(0, 4096).trimStart();
	return head.startsWith("{") || head.startsWith("[");
}

function looksLikeXml(text: string): boolean {
	const head = text.slice(0, 4096).trimStart();
	return head.startsWith("<?xml") || /^<[A-Za-z_]/.test(head);
}

/**
 * Опознаёт текст как SQL-дамп (MySQL/MariaDB, PostgreSQL COPY, MSSQL/SQLite)
 * для безопасного потокового лексера (sqlDumpLexer) без исполнения DDL.
 */
function looksLikeSqlDump(text: string): boolean {
	const head = text.slice(0, 8192).toUpperCase();
	return (
		/INSERT\s+(?:IGNORE\s+)?INTO/.test(head) ||
		/CREATE\s+(?:TEMPORARY\s+)?TABLE/.test(head) ||
		/COPY\s+.+?\s+FROM\s+STDIN/.test(head) ||
		/^--\s/.test(head)
	);
}

/** Свободный текст: нет ни разделителей, ни разметки. */
function looksLikeFreeText(text: string): boolean {
	const lines = text
		.split("\n")
		.filter((line) => line.trim())
		.slice(0, 50);
	if (lines.length === 0) return true;
	const withSeparators = lines.filter(
		(line) => /[;\t|]/.test(line) || (line.match(/,/g) ?? []).length >= 2,
	).length;
	return withSeparators / lines.length < 0.4;
}

/**
 * Читает базу SQLite, пришедшую буфером, а не файлом.
 *
 * node:sqlite открывает базу только по пути на диске: библиотека работает с
 * файлом, а не с памятью. Поэтому буфер кладётся во временный файл, читается и
 * удаляется. Расточительно, но применяется лишь на синхронном пути разбора,
 * куда база попадает целиком; потоковый путь читает файл напрямую с диска, и
 * там этого копирования нет.
 */
function readSqliteAsTable(
	buffer: Buffer,
	sourceName: string,
): { table: ParsedTable; warnings: string[] } {
	const temporaryPath = path.join(tmpdir(), `dente-sqlite-${randomUUID()}.db`);
	try {
		writeFileSync(temporaryPath, buffer);

		const inspection = inspectSqlite(temporaryPath);
		const ranked = rankTablesByRelevance(inspection.tables);
		const chosen = ranked[0];

		if (!chosen) {
			return {
				table: {
					name: sourceName,
					columns: [],
					rows: [],
					suspectRowNumbers: [],
				},
				warnings: [
					...inspection.warnings,
					"В базе SQLite нет таблиц с данными.",
				],
			};
		}

		const sample = readSqliteSample(
			temporaryPath,
			chosen.name,
			Number.MAX_SAFE_INTEGER,
		);
		const warnings = [...inspection.warnings];
		if (ranked.length > 1) {
			warnings.push(
				`В базе ${ranked.length} таблиц(ы) с данными: ${ranked
					.slice(0, 8)
					.map((table) => `${table.name} (${table.rowCount})`)
					.join(", ")}. Разобрана «${chosen.name}».`,
			);
		}

		return {
			table: {
				name: chosen.name,
				columns: sample.columns,
				rows: sample.rows,
				suspectRowNumbers: [],
			},
			warnings,
		};
	} finally {
		try {
			unlinkSync(temporaryPath);
		} catch (unlinkErr: unknown) {
			logger.debug(
				{ err: safeLogError(unlinkErr), temporaryPath },
				"[migrationParsersIndex] Failed to remove temporary SQLite buffer file",
			);
		}
	}
}

/** Строки с признаками повреждения — уходят в карантин до разбора значений. */
function findSuspectRows(
	rows: string[][],
	suspectFromParser: number[],
): number[] {
	const suspect = new Set(suspectFromParser);
	rows.forEach((row, index) => {
		const joined = row.join("");
		if (joined.includes("�")) suspect.add(index + 1);
	});
	return [...suspect].sort((left, right) => left - right);
}

export async function parseSource(input: ParseSourceInput): Promise<ParsedSource> {
	const warnings: string[] = [];

	// ------------------------------------------------------------------
	// Двоичные форматы решаются по содержимому: расширение врёт регулярно
	// (файл «patients.txt», внутри которого DBF, — обычное дело).
	// ------------------------------------------------------------------
	if (input.content && input.content.length > 0) {
		const buffer = input.content;

		/**
		 * SQLite обязан опознаваться ЗДЕСЬ, до текстовых проверок.
		 *
		 * Файл SQLite хранит схему обычным текстом внутри страницы, поэтому в его
		 * содержимом встречается «CREATE TABLE». Проверка на дамп SQL срабатывала
		 * на этом и отвергала настоящую базу с сообщением «восстановите дамп в
		 * PostgreSQL» — совет бессмысленный и уводящий оператора в сторону.
		 */
		if (buffer.subarray(0, 15).toString("latin1") === "SQLite format 3") {
			const table = readSqliteAsTable(buffer, input.sourceName);
			return {
				sourceKind: "api",
				tables: [table.table],
				detectedEncoding: "utf-8",
				encodingConfidence: 1,
				delimiter: null,
				warnings: table.warnings,
				totalRows: table.table.rows.length,
			};
		}

		if (
			input.forcedKind === "dbf" ||
			(input.forcedKind === undefined && looksLikeDbf(buffer))
		) {
			const result = parseDbf(buffer);
			return {
				sourceKind: "dbf",
				tables: [
					{
						name: input.sourceName,
						columns: result.columns,
						rows: result.rows,
						suspectRowNumbers: findSuspectRows(result.rows, []),
					},
				],
				detectedEncoding: result.encoding,
				// Кодировка из заголовка файла — это факт, а не догадка.
				encodingConfidence: result.encodingFromHeader ? 1 : 0.5,
				delimiter: null,
				warnings: [
					`Прочитана таблица ${result.versionLabel}.`,
					...result.warnings,
				],
				totalRows: result.rows.length,
			};
		}

		if (looksLikeZipContainer(buffer)) {
			const extension = extensionOf(input.sourceName);
			const isOds =
				extension === "ods" ||
				buffer.includes(Buffer.from("opendocument.spreadsheet"));
			const format = identifyFormat(
				buffer.subarray(0, Math.min(buffer.byteLength, 8192)),
				input.sourceName,
			);

			if (format.id === "zip_archive" && !isOds) {
				const archiveTables: ParsedTable[] = [];
				await streamZipArchiveEntries(buffer, async (entry) => {
					const head = await entry.readHead(4096);
					const innerFormat = identifyFormat(head, entry.baseName);
					if (!innerFormat.readable || innerFormat.id === "zip_archive") {
						warnings.push(
							`Файл «${entry.entryName}» в архиве пропущен (${innerFormat.title}).`,
						);
						return;
					}
					const entryStream = await entry.openStream();
					const chunks: Buffer[] = [];
					let total = 0;
					for await (const chunk of entryStream) {
						const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
						total += buf.byteLength;
						chunks.push(buf);
					}
					const innerParsed = await parseSource({
						sourceName: entry.entryName,
						content: Buffer.concat(chunks, total),
					});
					warnings.push(...innerParsed.warnings);
					archiveTables.push(...innerParsed.tables);
				});

				return {
					sourceKind: "api",
					tables: archiveTables,
					detectedEncoding: "utf-8",
					encodingConfidence: 1,
					delimiter: null,
					warnings,
					totalRows: archiveTables.reduce((sum, t) => sum + t.rows.length, 0),
				};
			}

			const result = isOds ? await parseOds(buffer) : await parseXlsx(buffer);

			if (result.sheets.length > 0) {
				const tables = result.sheets.map((sheet) => {
					// Лист книги — это таблица с заголовком в первой строке. Тот же
					// разбор заголовка, что у CSV, чтобы поведение не расходилось.
					const asText = sheet.rows
						.map((row) =>
							row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join("\t"),
						)
						.join("\n");
					const parsed = parseDelimited(asText, "\t");
					warnings.push(
						...parsed.warnings.map(
							(warning) => `Лист «${sheet.name}»: ${warning}`,
						),
					);
					return {
						name: sheet.name,
						columns: parsed.columns,
						rows: parsed.rows,
						suspectRowNumbers: findSuspectRows(
							parsed.rows,
							parsed.raggedRowNumbers,
						),
					};
				});
				return {
					sourceKind: "spreadsheet",
					tables,
					detectedEncoding: "utf-8",
					encodingConfidence: 1,
					delimiter: null,
					warnings: [...result.warnings, ...warnings],
					totalRows: tables.reduce((sum, table) => sum + table.rows.length, 0),
				};
			}
			warnings.push(...result.warnings);
		}
	}

	// ------------------------------------------------------------------
	// Текстовые форматы: сначала кодировка, потом структура.
	// ------------------------------------------------------------------
	let text: string;
	let detectedEncoding = "utf-8";
	let encodingConfidence = 1;

	if (input.content && input.content.length > 0) {
		const decoded = decodeSourceBuffer(input.content);
		text = decoded.text;
		detectedEncoding = decoded.encoding;
		encodingConfidence = decoded.confidence;
		warnings.push(...decoded.warnings);
	} else if (input.rawText) {
		text = normalizeDecodedText(input.rawText);
	} else {
		return {
			sourceKind: "free_text",
			tables: [],
			detectedEncoding,
			encodingConfidence,
			delimiter: null,
			warnings: ["Источник пуст: не переданы ни файл, ни текст."],
			totalRows: 0,
		};
	}

	const kind: MigrationSourceKind =
		input.forcedKind ??
		(looksLikeJson(text)
			? "json"
			: looksLikeXml(text)
				? "xml"
				: looksLikeSqlDump(text)
					? "sql_dump"
					: looksLikeFreeText(text)
						? "free_text"
						: "delimited");

	if (kind === "json") {
		const result = parseJsonSource(text);
		return {
			sourceKind: "json",
			tables: [
				{
					name: result.recordPath || input.sourceName,
					columns: result.columns,
					rows: result.rows,
					suspectRowNumbers: findSuspectRows(result.rows, []),
				},
			],
			detectedEncoding,
			encodingConfidence,
			delimiter: null,
			warnings: [...warnings, ...result.warnings],
			totalRows: result.rows.length,
		};
	}

	if (kind === "xml") {
		const result = parseXmlSource(text);
		return {
			sourceKind: "xml",
			tables: [
				{
					name: result.recordPath || input.sourceName,
					columns: result.columns,
					rows: result.rows,
					suspectRowNumbers: findSuspectRows(result.rows, []),
				},
			],
			detectedEncoding,
			encodingConfidence,
			delimiter: null,
			warnings: [...warnings, ...result.warnings],
			totalRows: result.rows.length,
		};
	}

	if (kind === "sql_dump") {
		const byTable = new Map<
			string,
			{ columns: string[]; rows: string[][] }
		>();
		for await (const batch of streamSqlDumpBatches(Buffer.from(text, "utf8"), {
			encoding: "utf-8",
			batchRows: 250,
		})) {
			const existing = byTable.get(batch.tableName);
			if (!existing) {
				byTable.set(batch.tableName, {
					columns: batch.columns,
					rows: [...batch.rows],
				});
			} else {
				existing.rows.push(...batch.rows);
			}
		}

		const tables: ParsedTable[] = [...byTable.entries()].map(
			([tableName, data]) => ({
				name: tableName,
				columns: data.columns,
				rows: data.rows,
				suspectRowNumbers: findSuspectRows(data.rows, []),
			}),
		);
		if (tables.length === 0) {
			warnings.push(
				"В SQL-дампе не найдено строк INSERT INTO или COPY FROM stdin.",
			);
		}
		return {
			sourceKind: "sql_dump",
			tables,
			detectedEncoding,
			encodingConfidence,
			delimiter: null,
			warnings,
			totalRows: tables.reduce((sum, table) => sum + table.rows.length, 0),
		};
	}

	if (kind === "free_text") {
		/**
		 * Свободный текст: журнал администратора, надиктовка, список из блокнота.
		 * Строки отдаются как одна колонка; распознавание сущностей внутри строки —
		 * задача сопоставления, где на это есть и правила, и языковая модель.
		 */
		const lines = text
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean);
		return {
			sourceKind: "free_text",
			tables: [
				{
					name: input.sourceName,
					columns: ["Строка"],
					rows: lines.map((line) => [line]),
					suspectRowNumbers: [],
				},
			],
			detectedEncoding,
			encodingConfidence,
			delimiter: null,
			warnings: [
				...warnings,
				"Источник распознан как свободный текст без таблицы: разбор строк выполняется правилами и языковой моделью, каждая строка проверяется отдельно.",
			],
			totalRows: lines.length,
		};
	}

	const parsed = parseDelimited(text);
	return {
		sourceKind: input.rawText && !input.content ? "clipboard" : "delimited",
		tables: [
			{
				name: input.sourceName,
				columns: parsed.columns,
				rows: parsed.rows,
				suspectRowNumbers: findSuspectRows(
					parsed.rows,
					parsed.raggedRowNumbers,
				),
			},
		],
		detectedEncoding,
		encodingConfidence,
		delimiter: parsed.delimiter,
		warnings: [...warnings, ...parsed.warnings],
		totalRows: parsed.rows.length,
	};
}
