import { DatabaseSync } from "node:sqlite";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("migrationSqlite");

/**
 * Чтение баз SQLite.
 *
 * ЗАЧЕМ ЭТО В ПЕРЕНОСЕ СТОМАТОЛОГИИ
 * SQLite стоит под большинством того, что клиника называет «наша программа»,
 * когда программа не серверная: настольные системы последних лет, мобильные
 * приложения врача, браузерные записные книжки и любые выгрузки из них. Отдельно
 * это единственный формат, в котором к нам приезжают данные из браузерных
 * сервисов: экспорт истории, локальные хранилища, резервные копии мессенджеров с
 * перепиской по записи на приём.
 *
 * БЕЗ ЗАВИСИМОСТЕЙ
 * Используется встроенный в Node модуль node:sqlite. Ставить better-sqlite3 в
 * развёртывание клиники значило бы тащить нативный модуль, который надо
 * собирать под каждую платформу и который ломается при обновлении Node. Здесь
 * читалка идёт вместе со средой исполнения.
 *
 * ТОЛЬКО ЧТЕНИЕ
 * База открывается в режиме readonly. Файл, который дал клиент, — это
 * единственный экземпляр его данных за двадцать лет; движок переноса не должен
 * иметь физической возможности его изменить.
 */

export interface SqliteTableInfo {
	name: string;
	columns: string[];
	rowCount: number;
	/** Похожа ли таблица на служебную: sqlite_*, миграции, настройки. */
	system: boolean;
}

export interface SqliteInspection {
	tables: SqliteTableInfo[];
	warnings: string[];
}

/**
 * Таблицы, которые не содержат данных клиники. Показывать их оператору в списке
 * «что переносить» — значит заставлять его отличать sqlite_sequence от пациентов.
 */
const SYSTEM_TABLE_PATTERNS = [
	/^sqlite_/i,
	/^_?(migrations?|schema_migrations|knex_migrations|alembic_version)/i,
	/^_?(settings?|config|preferences|options)$/i,
	/^android_metadata$/i,
];

function isSystemTable(name: string): boolean {
	return SYSTEM_TABLE_PATTERNS.some((pattern) => pattern.test(name));
}

/** Экранирует идентификатор для подстановки в запрос. */
function quoteIdentifier(name: string): string {
	return `"${name.replace(/"/g, '""')}"`;
}

/**
 * Открывает базу только на чтение.
 *
 * Отдельная функция, потому что вызывается из трёх мест и везде обязана
 * открывать одинаково: любой недосмотр здесь означает запись в чужую базу.
 */
function openReadOnly(filePath: string): DatabaseSync {
	return new DatabaseSync(filePath, { readOnly: true });
}

export const SQLITE_MAX_BATCH_ROWS = 250;
const ROWID_ALIAS = "__dente_rowid__";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStringProp(record: unknown, key: string): string | null {
	if (!isPlainRecord(record)) return null;
	const value = record[key];
	return typeof value === "string" ? value : null;
}

function readRowIdValue(value: unknown): number | bigint | null {
	if (typeof value === "number" && Number.isInteger(value)) return value;
	if (typeof value === "bigint") return value;
	return null;
}

function readColumnNames(database: DatabaseSync, tableName: string): string[] {
	const info = database
		.prepare(`pragma table_info(${quoteIdentifier(tableName)})`)
		.all();
	const columns: string[] = [];
	for (const row of info) {
		const name = readStringProp(row, "name");
		if (name !== null) columns.push(name);
	}
	return columns;
}

function formatSqliteCell(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "bigint") {
		return String(value);
	}
	if (value instanceof Uint8Array) {
		/**
		 * BLOB может быть и текстом в чужой кодировке, и картинкой. Если
		 * это похоже на текст — отдаём как текст, иначе честно пишем, что
		 * это двоичные данные, а не подсовываем их в поле «Комментарий».
		 */
		const asText = Buffer.from(value).toString("utf8");
		const printable = asText.replace(
			/[^\p{L}\p{N}\p{P}\p{Z}\n\r\t]/gu,
			"",
		).length;
		if (value.byteLength > 0 && asText.length > 0 && printable / asText.length > 0.9) {
			return asText;
		}
		return `[двоичные данные, ${value.byteLength} байт]`;
	}
	return String(value);
}

function mapSqliteRows(
	records: readonly unknown[],
	columns: readonly string[],
): string[][] {
	return records.map((record) => {
		const rowRecord = isPlainRecord(record) ? record : {};
		return columns.map((column) => formatSqliteCell(rowRecord[column]));
	});
}

function tableSupportsRowId(database: DatabaseSync, tableName: string): boolean {
	try {
		database
			.prepare(
				`select rowid as ${ROWID_ALIAS} from ${quoteIdentifier(tableName)} where rowid > ? order by rowid asc limit 1`,
			)
			.get(0);
		return true;
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err), tableName },
			"[sqlite] Table does not expose rowid; falling back to cursor iterate()",
		);
		return false;
	}
}

/** Перечисляет таблицы базы с числом строк и колонками. */
export function inspectSqlite(filePath: string): SqliteInspection {
	const warnings: string[] = [];
	let database: DatabaseSync | null = null;

	try {
		database = openReadOnly(filePath);

		const tableRows = database
			.prepare(
				"select name from sqlite_master where type in ('table','view') order by name",
			)
			.all();

		const tables: SqliteTableInfo[] = [];

		for (const row of tableRows) {
			const name = readStringProp(row, "name");
			if (!name) continue;
			let columns: string[] = [];
			let rowCount = 0;

			try {
				columns = readColumnNames(database, name);
			} catch (error) {
				warnings.push(
					`Не удалось прочитать состав колонок таблицы «${name}»: ${error instanceof Error ? error.message : String(error)}`,
				);
				continue;
			}

			try {
				const counted = database
					.prepare(`select count(*) as n from ${quoteIdentifier(name)}`)
					.get();
				const countValue = isPlainRecord(counted) ? counted["n"] : 0;
				rowCount =
					typeof countValue === "number" || typeof countValue === "bigint"
						? Number(countValue)
						: 0;
			} catch (error) {
				/**
				 * Повреждённая таблица не должна прятать остальные. Помечаем нулём и
				 * сообщаем: оператор увидит, что с этой таблицей что-то не так, а
				 * остальные перенесутся.
				 */
				warnings.push(
					`Таблица «${name}» не отдала число строк (возможно повреждение): ${error instanceof Error ? error.message : String(error)}`,
				);
			}

			tables.push({ name, columns, rowCount, system: isSystemTable(name) });
		}

		if (tables.length === 0) {
			warnings.push("В базе SQLite нет ни одной таблицы.");
		}

		return { tables, warnings };
	} catch (error) {
		throw new Error(
			`База SQLite не открылась: ${error instanceof Error ? error.message : String(error)}. Возможно, файл повреждён либо зашифрован (SQLCipher).`,
		);
	} finally {
		database?.close();
	}
}

/**
 * Выбирает таблицу, которая скорее всего содержит пациентов.
 *
 * Решение по имени и по колонкам одновременно: имя «patients» — сильный довод,
 * но в самописных базах таблица зовётся «kart» или «t_klient», и тогда решают
 * колонки. Возвращается упорядоченный список, а не одна таблица: перенос
 * обрабатывает все содержательные таблицы, а порядок нужен для показа оператору.
 */
export function rankTablesByRelevance(
	tables: SqliteTableInfo[],
): SqliteTableInfo[] {
	const nameHints =
		/(patient|пациент|client|клиент|kart|карт|visit|приём|прием|payment|оплат|платеж|appointment|запис)/i;
	const columnHints =
		/(fio|фио|name|фамил|birth|рожд|phone|телефон|diagnos|диагноз|amount|сумма)/i;

	return [...tables]
		.filter((table) => !table.system && table.rowCount > 0)
		.sort((left, right) => {
			const score = (table: SqliteTableInfo): number => {
				let value = 0;
				if (nameHints.test(table.name)) value += 100;
				value +=
					table.columns.filter((column) => columnHints.test(column)).length *
					10;
				// При прочих равных полезнее таблица, где больше данных.
				value += Math.min(20, Math.log10(table.rowCount + 1) * 5);
				return value;
			};
			return score(right) - score(left);
		});
}

/**
 * Читает строки таблицы партиями строго без OFFSET (O(N) вместо O(N^2) на 5400 RPM HDD).
 *
 * Основной путь: keyset-курсор `WHERE rowid > ? ORDER BY rowid ASC LIMIT ?` батчами
 * `<= 250` строк. Для таблиц `WITHOUT ROWID` или `VIEW` используется ленивый итератор
 * `StatementSync.iterate()` без загрузки всей таблицы в оперативную память.
 */
export async function* streamSqliteTable(
	filePath: string,
	tableName: string,
	batchRows = SQLITE_MAX_BATCH_ROWS,
): AsyncGenerator<{ columns: string[]; rows: string[][] }> {
	const database = openReadOnly(filePath);
	const effectiveBatchRows = Math.max(
		1,
		Math.min(Math.floor(batchRows), SQLITE_MAX_BATCH_ROWS),
	);

	try {
		const columns = readColumnNames(database, tableName);
		if (columns.length === 0) return;

		const quotedTable = quoteIdentifier(tableName);

		if (tableSupportsRowId(database, tableName)) {
			const minRow = database
				.prepare(`select min(rowid) as min_id from ${quotedTable}`)
				.get();
			const rawMinId = isPlainRecord(minRow) ? minRow["min_id"] : null;
			const minRowId = readRowIdValue(rawMinId);
			if (minRowId === null) return;

			let cursorRowId: number | bigint =
				typeof minRowId === "bigint" ? minRowId - 1n : minRowId - 1;

			const keysetSelect = database.prepare(
				`select rowid as ${ROWID_ALIAS}, * from ${quotedTable} where rowid > ? order by rowid asc limit ?`,
			);

			for (;;) {
				const chunk = keysetSelect.all(cursorRowId, effectiveBatchRows);
				if (chunk.length === 0) break;

				const lastRecord = chunk[chunk.length - 1];
				const nextCursor = isPlainRecord(lastRecord)
					? readRowIdValue(lastRecord[ROWID_ALIAS])
					: null;
				if (nextCursor === null) break;

				yield { columns, rows: mapSqliteRows(chunk, columns) };
				cursorRowId = nextCursor;
				if (chunk.length < effectiveBatchRows) break;
			}
			return;
		}

		// Fallback для WITHOUT ROWID и VIEW: потоковый курсор без OFFSET и без .all() в RAM.
		const selectAll = database.prepare(`select * from ${quotedTable}`);
		let pending: unknown[] = [];
		for (const record of selectAll.iterate()) {
			pending.push(record);
			if (pending.length >= effectiveBatchRows) {
				yield { columns, rows: mapSqliteRows(pending, columns) };
				pending = [];
			}
		}
		if (pending.length > 0) {
			yield { columns, rows: mapSqliteRows(pending, columns) };
		}
	} finally {
		database.close();
	}
}

/** Первые строки таблицы — для портрета колонок и предпросмотра. */
export function readSqliteSample(
	filePath: string,
	tableName: string,
	limit = 2000,
): { columns: string[]; rows: string[][] } {
	const database = openReadOnly(filePath);
	try {
		const columns = readColumnNames(database, tableName);
		if (columns.length === 0) return { columns: [], rows: [] };

		const records = database
			.prepare(`select * from ${quoteIdentifier(tableName)} limit ?`)
			.all(limit);

		const rows = records.map((record) => {
			const rowRecord = isPlainRecord(record) ? record : {};
			return columns.map((column) => {
				const value = rowRecord[column];
				if (value === null || value === undefined) return "";
				if (value instanceof Uint8Array) {
					return `[двоичные данные, ${value.byteLength} байт]`;
				}
				return String(value);
			});
		});

		return { columns, rows };
	} finally {
		database.close();
	}
}
