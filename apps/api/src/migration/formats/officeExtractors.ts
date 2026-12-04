import path from "node:path";
import mammoth from "mammoth";
import { extractText, extractTextItems, getDocumentProxy, type StructuredTextItem } from "unpdf";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { readBoundedBuffer } from "./accessReader.js";

const logger = createApiLogger("migrationOfficeExtractors");

export const MAX_DOCX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_FILE_BYTES = 40 * 1024 * 1024;
export const MAX_PDF_PAGES = 500;
const PDF_ROW_Y_TOLERANCE = 3.0;
const PDF_COL_GAP_MIN = 14.0;
const PDF_COL_CLUSTER_TOLERANCE = 18.0;

export interface OfficeExtractedTable {
	name: string;
	columns: string[];
	rows: string[][];
	suspectRowNumbers: number[];
}

export interface OfficeExtractionResult {
	tables: OfficeExtractedTable[];
	warnings: string[];
	isTabular: boolean;
}

function decodeHtmlEntities(input: string): string {
	const namedMap: Record<string, string> = {
		amp: "&",
		lt: "<",
		gt: ">",
		quot: "\"",
		apos: "'",
		nbsp: " ",
		mdash: "—",
		ndash: "–",
		laquo: "«",
		raquo: "»",
	};
	return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity: string) => {
		if (entity.startsWith("#x") || entity.startsWith("#X")) {
			const cp = Number.parseInt(entity.slice(2), 16);
			return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
		}
		if (entity.startsWith("#")) {
			const cp = Number.parseInt(entity.slice(1), 10);
			return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
		}
		return namedMap[entity.toLowerCase()] ?? full;
	});
}

function cleanHtmlCell(rawHtml: string): string {
	const withBreaks = rawHtml
		.replace(/<br\s*\/?>/gi, " ")
		.replace(/<\/(p|div|li|h[1-6])>/gi, " ");
	const stripped = withBreaks.replace(/<[^>]+>/g, "");
	return decodeHtmlEntities(stripped)
		.replace(/\s+/g, " ")
		.trim();
}

function normalizeColumnHeaders(rawHeaders: string[], fallbackWidth: number): string[] {
	const width = Math.max(rawHeaders.length, fallbackWidth);
	const seen = new Map<string, number>();
	const columns: string[] = [];
	for (let i = 0; i < width; i += 1) {
		const raw = (rawHeaders[i] ?? "").trim();
		const base = raw || `Колонка ${i + 1}`;
		const prevCount = seen.get(base) ?? 0;
		seen.set(base, prevCount + 1);
		columns.push(prevCount === 0 ? base : `${base} (${prevCount + 1})`);
	}
	return columns;
}

function alignCells(row: string[], width: number): string[] {
	if (row.length === width) return row;
	if (row.length > width) return row.slice(0, width);
	return [...row, ...Array<string>(width - row.length).fill("")];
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

/**
 * Извлекает таблицы из HTML, сгенерированного mammoth при разборе .docx.
 */
export function extractHtmlTables(html: string): Array<{ columns: string[]; rows: string[][] }> {
	const results: Array<{ columns: string[]; rows: string[][] }> = [];
	const tableRegex = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
	let tableMatch = tableRegex.exec(html);

	while (tableMatch !== null) {
		const tableBody = tableMatch[1] ?? "";
		const rawRows: string[][] = [];
		const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
		let trMatch = trRegex.exec(tableBody);

		while (trMatch !== null) {
			const rowHtml = trMatch[1] ?? "";
			const cells: string[] = [];
			const cellRegex = /<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
			let cellMatch = cellRegex.exec(rowHtml);
			while (cellMatch !== null) {
				const attrs = cellMatch[2] ?? "";
				const text = cleanHtmlCell(cellMatch[3] ?? "");
				const spanMatch = attrs.match(/colspan\s*=\s*["']?(\d+)/i);
				const spanCount = spanMatch ? Math.min(32, Math.max(1, Number.parseInt(spanMatch[1] ?? "1", 10) || 1)) : 1;
				cells.push(text);
				for (let s = 1; s < spanCount; s += 1) {
					cells.push("");
				}
				cellMatch = cellRegex.exec(rowHtml);
			}
			if (cells.some((c) => c.length > 0)) {
				rawRows.push(cells);
			}
			trMatch = trRegex.exec(tableBody);
		}

		if (rawRows.length >= 2) {
			const headerRow = rawRows[0] ?? [];
			const maxWidth = rawRows.reduce((max, r) => Math.max(max, r.length), 0);
			const columns = normalizeColumnHeaders(headerRow, maxWidth);
			const rows = rawRows.slice(1).map((r) => alignCells(r, columns.length));
			results.push({ columns, rows });
		} else if (rawRows.length === 1) {
			const onlyRow = rawRows[0] ?? [];
			results.push({
				columns: normalizeColumnHeaders(onlyRow, onlyRow.length),
				rows: [],
			});
		}

		tableMatch = tableRegex.exec(html);
	}

	return results;
}

export async function parseDocxSource(
	source: string | Buffer,
	sourceName: string,
): Promise<OfficeExtractionResult> {
	const buffer = Buffer.isBuffer(source)
		? source
		: await readBoundedBuffer(source, MAX_DOCX_FILE_BYTES, "Документ Word (.docx)");
	if (buffer.byteLength > MAX_DOCX_FILE_BYTES) {
		const limitMb = Math.round(MAX_DOCX_FILE_BYTES / (1024 * 1024));
		throw new Error(`Документ Word (.docx) превышает предел ${limitMb} МБ.`);
	}

	const baseLabel = path.basename(sourceName) || sourceName;
	const warnings: string[] = [];

	const htmlResult = await mammoth.convertToHtml({ buffer });
	for (const msg of htmlResult.messages) {
		if (msg.type === "error") {
			warnings.push(`DOCX: ${msg.message}`);
		}
	}

	const extractedTables = extractHtmlTables(htmlResult.value).filter((t) => t.rows.length > 0);
	if (extractedTables.length > 0) {
		return {
			tables: extractedTables.map((tbl, idx) => ({
				name: extractedTables.length === 1 ? baseLabel : `${baseLabel} · Таблица ${idx + 1}`,
				columns: tbl.columns,
				rows: tbl.rows,
				suspectRowNumbers: findSuspectRows(tbl.rows),
			})),
			warnings,
			isTabular: true,
		};
	}

	const textResult = await mammoth.extractRawText({ buffer });
	const lines = textResult.value
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);

	if (lines.length === 0) {
		warnings.push("Документ Word не содержит распознанного текста или таблиц.");
	} else {
		warnings.push(
			"Таблиц в документе Word не найдено — текстовые абзацы переданы построчно на разбор.",
		);
	}

	const rows = lines.map((line) => [line]);
	return {
		tables: [
			{
				name: baseLabel,
				columns: ["Строка"],
				rows,
				suspectRowNumbers: findSuspectRows(rows),
			},
		],
		warnings,
		isTabular: false,
	};
}

interface PdfTextSegment {
	x: number;
	text: string;
}

function groupPdfPageLines(pageItems: StructuredTextItem[]): PdfTextSegment[][] {
	const filtered = pageItems
		.filter((item) => item.str.trim().length > 0)
		.sort((a, b) => {
			const yDiff = b.y - a.y;
			if (Math.abs(yDiff) > PDF_ROW_Y_TOLERANCE) return yDiff;
			return a.x - b.x;
		});

	const lines: Array<{ y: number; items: StructuredTextItem[] }> = [];
	for (const item of filtered) {
		const lastLine = lines[lines.length - 1];
		if (!lastLine || Math.abs(lastLine.y - item.y) > PDF_ROW_Y_TOLERANCE) {
			lines.push({ y: item.y, items: [item] });
		} else {
			lastLine.items.push(item);
		}
	}

	const segmentedLines: PdfTextSegment[][] = [];
	for (const line of lines) {
		line.items.sort((a, b) => a.x - b.x);
		const segments: PdfTextSegment[] = [];
		let currentText = "";
		let currentStartX = line.items[0]?.x ?? 0;
		let prevEndX = currentStartX;

		for (const item of line.items) {
			const chunkText = item.str.trim();
			if (!chunkText) continue;
			const gap = item.x - prevEndX;
			if (currentText.length > 0 && gap >= PDF_COL_GAP_MIN) {
				segments.push({ x: currentStartX, text: currentText.trim() });
				currentText = chunkText;
				currentStartX = item.x;
			} else {
				currentText = currentText.length > 0 ? `${currentText} ${chunkText}` : chunkText;
			}
			const approxWidth = item.width > 0 ? item.width : chunkText.length * Math.max(item.fontSize * 0.5, 4);
			prevEndX = Math.max(prevEndX, item.x + approxWidth);
		}
		if (currentText.trim().length > 0) {
			segments.push({ x: currentStartX, text: currentText.trim() });
		}
		if (segments.length > 0) {
			segmentedLines.push(segments);
		}
	}
	return segmentedLines;
}

function reconstructPdfTableFromSegments(
	lines: PdfTextSegment[][],
): { columns: string[]; rows: string[][] } | null {
	const multiColumnLines = lines.filter((segs) => segs.length >= 2);
	if (multiColumnLines.length < 2) return null;

	// Кластеризуем X-позиции колонок по всем табличным строкам.
	const allAnchors = multiColumnLines
		.flatMap((segs) => segs.map((s) => s.x))
		.sort((a, b) => a - b);

	const colPositions: number[] = [];
	for (const xPos of allAnchors) {
		const last = colPositions[colPositions.length - 1];
		if (last === undefined || xPos - last > PDF_COL_CLUSTER_TOLERANCE) {
			colPositions.push(xPos);
		}
	}
	if (colPositions.length < 2 || colPositions.length > 24) return null;

	const matrix: string[][] = [];
	for (const segs of multiColumnLines) {
		const row = Array<string>(colPositions.length).fill("");
		for (const seg of segs) {
			let bestIdx = 0;
			let bestDist = Number.POSITIVE_INFINITY;
			for (let idx = 0; idx < colPositions.length; idx += 1) {
				const dist = Math.abs(seg.x - (colPositions[idx] ?? 0));
				if (dist < bestDist) {
					bestDist = dist;
					bestIdx = idx;
				}
			}
			const existing = row[bestIdx] ?? "";
			row[bestIdx] = existing ? `${existing} ${seg.text}` : seg.text;
		}
		if (row.some((cell) => cell.length > 0)) {
			matrix.push(row);
		}
	}

	if (matrix.length < 2) return null;
	const headerRow = matrix[0] ?? [];
	const columns = normalizeColumnHeaders(headerRow, colPositions.length);
	const rows = matrix.slice(1).map((r) => alignCells(r, columns.length));
	return { columns, rows };
}

export async function parsePdfSource(
	source: string | Buffer,
	sourceName: string,
): Promise<OfficeExtractionResult> {
	const buffer = Buffer.isBuffer(source)
		? source
		: await readBoundedBuffer(source, MAX_PDF_FILE_BYTES, "Документ PDF");
	if (buffer.byteLength > MAX_PDF_FILE_BYTES) {
		const limitMb = Math.round(MAX_PDF_FILE_BYTES / (1024 * 1024));
		throw new Error(`Документ PDF превышает предел ${limitMb} МБ.`);
	}

	const baseLabel = path.basename(sourceName) || sourceName;
	const warnings: string[] = [];
	const doc = await getDocumentProxy(new Uint8Array(buffer));

	try {
		const pageLimit = Math.min(doc.numPages, MAX_PDF_PAGES);
		if (doc.numPages > MAX_PDF_PAGES) {
			warnings.push(
				`PDF содержит ${doc.numPages} страниц; обработаны первые ${MAX_PDF_PAGES} страниц.`,
			);
		}

		const extractedItems = await extractTextItems(doc);
		const allSegments: PdfTextSegment[][] = [];
		for (let i = 0; i < Math.min(extractedItems.items.length, pageLimit); i += 1) {
			const pageItems = extractedItems.items[i] ?? [];
			allSegments.push(...groupPdfPageLines(pageItems));
		}

		const reconstructed = reconstructPdfTableFromSegments(allSegments);
		if (reconstructed && reconstructed.rows.length > 0) {
			warnings.push(
				"Таблица восстановлена из текстового слоя PDF — обязательно проверьте сопоставление и перенесённые строки перед загрузкой.",
			);
			return {
				tables: [
					{
						name: baseLabel,
						columns: reconstructed.columns,
						rows: reconstructed.rows,
						suspectRowNumbers: findSuspectRows(reconstructed.rows),
					},
				],
				warnings,
				isTabular: true,
			};
		}

		const lines: string[] = [];
		for (const segs of allSegments) {
			const line = segs.map((s) => s.text).join(" ").trim();
			if (line) lines.push(line);
		}
		if (lines.length === 0) {
			const fallbackText = await extractText(doc, { mergePages: false });
			for (let p = 0; p < Math.min(fallbackText.text.length, pageLimit); p += 1) {
				const pageStr = fallbackText.text[p] ?? "";
				for (const line of pageStr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
					lines.push(line);
				}
			}
		}

		if (lines.length === 0) {
			warnings.push(
				"PDF не содержит извлекаемого текстового слоя (вероятно, скан или изображение). Выгрузите CSV или XLSX из исходной CRM.",
			);
		} else {
			warnings.push(
				"Текстовый слой PDF извлечён построчно без жёсткой табличной сетки.",
			);
		}

		const rows = lines.map((line) => [line]);
		return {
			tables: [
				{
					name: baseLabel,
					columns: ["Строка"],
					rows,
					suspectRowNumbers: findSuspectRows(rows),
				},
			],
			warnings,
			isTabular: false,
		};
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), sourceName },
			"[officeExtractors] PDF text extraction failed",
		);
		const msg = err instanceof Error ? err.message : String(err);
		if (/password|encrypt/i.test(msg)) {
			throw new Error("PDF защищён паролем. Снимите пароль либо выгрузите CSV/XLSX.");
		}
		throw new Error(`Не удалось извлечь текст из PDF: ${msg}`);
	} finally {
		await doc.cleanup().catch((cleanupErr: unknown) => {
			logger.debug(
				{ err: safeLogError(cleanupErr), sourceName },
				"[officeExtractors] PDF document cleanup error",
			);
		});
	}
}
