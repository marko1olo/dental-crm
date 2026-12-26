import type { TextDecoder } from "node:util";
import type { MemoFile } from "../formats/dbfMemo.js";
import { parseMemoPointer } from "../formats/dbfMemo.js";
import type { DbfMeta } from "./types.js";

/** Выравнивает строку по числу колонок, не отбрасывая содержимое. */
export function alignRow(
	row: string[],
	columnCount: number,
	delimiter?: string | null,
): string[] {
	if (row.length === columnCount) return row;
	if (row.length < columnCount)
		return [...row, ...Array<string>(columnCount - row.length).fill("")];
	// Хвост склеивается в последнюю колонку — текст не теряется.
	const head = row.slice(0, columnCount - 1);
	return [
		...head,
		row.slice(columnCount - 1).join(delimiter ?? " "),
	];
}

/**
 * Подставляет значения memo-полей в партию строк DBF.
 * Поле типа M хранит номер блока, а не текст: без .fpt/.dbt в карточку
 * пациента попала бы строка «14» вместо анамнеза.
 */
export async function applyDbfMemoFields(
	rows: string[][],
	memoFieldIndexes: number[],
	memo: MemoFile,
): Promise<void> {
	for (const row of rows) {
		for (const fieldIndex of memoFieldIndexes) {
			const pointer = parseMemoPointer(row[fieldIndex] ?? "");
			row[fieldIndex] = pointer > 0 ? await memo.read(pointer) : "";
		}
	}
}

/** Декодирует одну запись DBF. Логика типов та же, что в parsers/dbf.ts. */
export function decodeDbfRecord(
	record: Buffer,
	meta: DbfMeta,
	decoder: TextDecoder,
): string[] {
	const values: string[] = [];
	let offset = 1;
	for (const field of meta.fields) {
		const raw = record.subarray(offset, offset + field.length);
		offset += field.length;

		switch (field.type) {
			case "I":
				values.push(raw.length >= 4 ? String(raw.readInt32LE(0)) : "");
				break;
			case "L": {
				const char = String.fromCharCode(raw[0] ?? 0x20).toUpperCase();
				values.push(
					char === "T" || char === "Y"
						? "1"
						: char === "F" || char === "N"
							? "0"
							: "",
				);
				break;
			}
			case "D": {
				const text = decoder.decode(raw).replace(/\0/g, "").trim();
				values.push(/^\d{8}$/.test(text) && text !== "00000000" ? text : "");
				break;
			}
			case "Y": {
				if (raw.length < 8) {
					values.push("");
					break;
				}
				// Деньги: восемь байт целого с четырьмя знаками, через BigInt.
				const scaled = raw.readBigInt64LE(0);
				const negative = scaled < 0n;
				const absolute = negative ? -scaled : scaled;
				values.push(
					`${negative ? "-" : ""}${absolute / 10000n}.${(absolute % 10000n).toString().padStart(4, "0")}`,
				);
				break;
			}
			case "B":
			case "O":
				values.push(raw.length >= 8 ? String(raw.readDoubleLE(0)) : "");
				break;
			case "+":
				values.push(raw.length >= 4 ? String(raw.readUInt32LE(0)) : "");
				break;
			case "T":
			case "@": {
				if (raw.length < 8) {
					values.push("");
					break;
				}
				const julianDay = raw.readInt32LE(0);
				const millis = raw.readInt32LE(4);
				if (julianDay === 0) {
					values.push("");
					break;
				}
				const date = new Date((julianDay - 2440588) * 86_400_000 + millis);
				values.push(
					Number.isNaN(date.getTime())
						? ""
						: date.toISOString().replace(".000Z", "Z"),
				);
				break;
			}
			default:
				values.push(decoder.decode(raw).replace(/\0/g, "").trim());
				break;
		}
	}
	return values;
}

/**
 * Максимальный размер одной накапливаемой строки (в символах UTF-16) до выброса
 * MigrationRowTooLargeError. Защищает клинические ПК на 4 ГБ ОЗУ от OOM и
 * зависания на незакрытой кавычке в битом CSV/TSV.
 */
export const DEFAULT_MAX_DELIMITED_ROW_CHARS = 4 * 1024 * 1024;

export class MigrationRowTooLargeError extends Error {
	readonly code = "MIGRATION_ROW_TOO_LARGE";
	readonly rowChars: number;
	readonly maxRowChars: number;

	constructor(rowChars: number, maxRowChars: number) {
		super(
			`Строка выгрузки превысила допустимый размер (${rowChars} символов при пределе ${maxRowChars}). Частая причина — незакрытая кавычка или неверный разделитель.`,
		);
		this.name = "MigrationRowTooLargeError";
		this.rowChars = rowChars;
		this.maxRowChars = maxRowChars;
	}
}

export interface DelimitedRowAccumulatorOptions {
	/** Максимальное число символов UTF-16 в одной незавершённой строке. */
	maxRowChars?: number | undefined;
}

/** Состояние кавычек в конце фрагмента: внутри значения или нет. */
export function quoteStateOf(fragment: string): boolean {
	let inQuotes = false;
	let fieldEmpty = true;
	for (let index = 0; index < fragment.length; index += 1) {
		const char = fragment[index] ?? "";
		if (inQuotes) {
			if (char === '"') {
				if (fragment[index + 1] === '"') {
					index += 1;
					continue;
				}
				inQuotes = false;
			}
			continue;
		}
		if (char === '"' && fieldEmpty) {
			inQuotes = true;
			fieldEmpty = false;
			continue;
		}
		fieldEmpty =
			char === "," ||
			char === ";" ||
			char === "\t" ||
			char === "|" ||
			char === "\n";
	}
	return inQuotes;
}

/**
 * Разбивает поток текста на строки таблицы по правилам RFC 4180 за один проход.
 *
 * Инварианты:
 * - состояние парсера (внутри кавычек, ожидаемое продолжение `""` или `\r\n`,
 *   текущая строка и поле) сохраняется между чанками — 0 повторных сканов хвоста
 *   и 0 инверсии кавычек на границе 1 MiB чанка;
 * - объём накопленной текущей строки жёстко ограничен `maxRowChars` (по умолчанию
 *   4 MiB UTF-16 символов), поэтому незакрытая кавычка падает быстро с
 *   `MigrationRowTooLargeError` вместо OOM;
 * - `""` (экранированная кавычка), `\r\n` и BOM (`\uFEFF`) корректно работают
 *   при разрезе ровно между чанками.
 */
export class DelimitedRowAccumulator {
	private inQuotes = false;
	private pendingQuoteInQuotedField = false;
	private pendingCarriageReturn = false;
	private fieldEmpty = true;
	private fieldChunks: string[] = [];
	private fieldChars = 0;
	private row: string[] = [];
	private currentRowChars = 0;
	private firstChunk = true;
	private readonly maxRowChars: number;

	constructor(
		private readonly delimiter: string,
		options?: DelimitedRowAccumulatorOptions | undefined,
	) {
		if (!delimiter) {
			throw new Error("Разделитель для DelimitedRowAccumulator не может быть пустым.");
		}
		const configured = options?.maxRowChars;
		this.maxRowChars =
			configured !== undefined && Number.isFinite(configured) && configured > 0
				? Math.floor(configured)
				: DEFAULT_MAX_DELIMITED_ROW_CHARS;
	}

	/** Добавляет текст и возвращает завершённые непустые строки. */
	push(text: string): string[][] {
		if (text.length === 0) return [];
		const rows: string[][] = [];
		let start = 0;

		if (this.firstChunk) {
			this.firstChunk = false;
			if (text.charCodeAt(0) === 0xfeff) {
				start = 1;
			}
		}

		let segmentStart = -1;
		const flushSegment = (end: number): void => {
			if (segmentStart >= 0 && end > segmentStart) {
				this.appendToField(text.slice(segmentStart, end));
				segmentStart = -1;
			}
		};

		let index = start;
		while (index < text.length) {
			// Если предыдущий чанк закончился на \r — съедаем парный \n без лишней пустой строки
			// (и вне, и внутри кавычек: одиночный \r внутри кавычек уже превращён в \n).
			if (this.pendingCarriageReturn) {
				this.pendingCarriageReturn = false;
				if (text.charCodeAt(index) === 0x0a) {
					index += 1;
					continue;
				}
			}

			// Если предыдущий чанк закончился на одиночную `"` внутри закавыченного поля —
			// решаем, это экранированная `""` или закрывающая кавычка поля.
			if (this.pendingQuoteInQuotedField) {
				this.pendingQuoteInQuotedField = false;
				const nextChar = text[index] ?? "";
				if (nextChar === '"') {
					this.ensureRowBudget(1);
					this.currentRowChars += 1;
					this.fieldChars += 1;
					this.appendToField('"');
					index += 1;
					continue;
				}
				this.inQuotes = false;
				// Продолжаем разбирать текущий символ уже в незакавыченном состоянии.
			}

			const char = text[index] ?? "";

			if (this.inQuotes) {
				if (char === '"') {
					flushSegment(index);
					if (index + 1 >= text.length) {
						this.pendingQuoteInQuotedField = true;
						index += 1;
						continue;
					}
					if (text[index + 1] === '"') {
						this.ensureRowBudget(1);
						this.currentRowChars += 1;
						this.fieldChars += 1;
						this.appendToField('"');
						index += 2;
						continue;
					}
					this.inQuotes = false;
					index += 1;
					continue;
				}
				if (char === "\r") {
					flushSegment(index);
					this.ensureRowBudget(1);
					this.currentRowChars += 1;
					this.fieldChars += 1;
					this.appendToField("\n");
					if (index + 1 >= text.length) {
						this.pendingCarriageReturn = true;
						index += 1;
					} else if (text.charCodeAt(index + 1) === 0x0a) {
						index += 2;
					} else {
						index += 1;
					}
					continue;
				}
				if (segmentStart < 0) segmentStart = index;
				this.ensureRowBudget(1);
				this.currentRowChars += 1;
				this.fieldChars += 1;
				this.fieldEmpty = false;
				index += 1;
				continue;
			}

			if (char === '"') {
				if (this.fieldEmpty) {
					flushSegment(index);
					this.inQuotes = true;
					this.fieldEmpty = false;
					index += 1;
					continue;
				}
				if (segmentStart < 0) segmentStart = index;
				this.ensureRowBudget(1);
				this.currentRowChars += 1;
				this.fieldChars += 1;
				index += 1;
				continue;
			}

			if (char === this.delimiter) {
				flushSegment(index);
				this.row.push(this.consumeField());
				this.fieldEmpty = true;
				index += 1;
				continue;
			}

			if (char === "\r") {
				flushSegment(index);
				this.commitRow(rows);
				if (index + 1 >= text.length) {
					this.pendingCarriageReturn = true;
					index += 1;
				} else if (text.charCodeAt(index + 1) === 0x0a) {
					index += 2;
				} else {
					index += 1;
				}
				continue;
			}

			if (char === "\n") {
				flushSegment(index);
				this.commitRow(rows);
				index += 1;
				continue;
			}

			if (segmentStart < 0) segmentStart = index;
			this.ensureRowBudget(1);
			this.currentRowChars += 1;
			this.fieldChars += 1;
			this.fieldEmpty = false;
			index += 1;
		}

		flushSegment(text.length);
		return rows;
	}

	/** Отдаёт остаток после конца файла и сбрасывает внутреннее состояние. */
	flush(): string[][] {
		const rows: string[][] = [];
		this.pendingCarriageReturn = false;
		if (this.pendingQuoteInQuotedField) {
			this.pendingQuoteInQuotedField = false;
			this.inQuotes = false;
		}
		if (this.fieldChars > 0 || this.row.length > 0) {
			this.commitRow(rows);
		}
		this.inQuotes = false;
		this.fieldEmpty = true;
		return rows;
	}

	private ensureRowBudget(additionalChars: number): void {
		const next = this.currentRowChars + additionalChars;
		if (next > this.maxRowChars) {
			this.resetAfterOverflow();
			throw new MigrationRowTooLargeError(next, this.maxRowChars);
		}
	}

	private resetAfterOverflow(): void {
		this.inQuotes = false;
		this.pendingQuoteInQuotedField = false;
		this.pendingCarriageReturn = false;
		this.fieldEmpty = true;
		this.fieldChunks = [];
		this.fieldChars = 0;
		this.row = [];
		this.currentRowChars = 0;
	}

	private appendToField(chunk: string): void {
		if (chunk.length === 0) return;
		this.fieldChunks.push(chunk);
		this.fieldEmpty = false;
	}

	private consumeField(): string {
		if (this.fieldChunks.length === 0) return "";
		const value =
			this.fieldChunks.length === 1
				? (this.fieldChunks[0] ?? "")
				: this.fieldChunks.join("");
		this.fieldChunks = [];
		this.fieldChars = 0;
		return value;
	}

	private commitRow(rows: string[][]): void {
		this.row.push(this.consumeField());
		const completed = this.row;
		this.row = [];
		this.currentRowChars = 0;
		this.fieldEmpty = true;
		if (completed.some((cell) => cell.trim() !== "")) {
			rows.push(completed);
		}
	}
}
