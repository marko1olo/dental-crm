/**
 * Фасад разбора структурированных выгрузок: JSON, JSONL/NDJSON и XML (потоково и в буфере).
 *
 * Такие выгрузки отдают API чужих CRM и браузерные экспорты. Задача — привести
 * дерево к плоской таблице «колонка → значение», не потеряв вложенность: путь
 * до значения становится именем колонки («patient.contacts.phone»), поэтому
 * сопоставление полей работает с ним так же, как с колонкой CSV.
 */

export type {
	StreamStructuredOptions,
	StructuredParseResult,
	StructuredStreamBatch,
} from "./structuredModules/structuredTypes.js";
export { parseJsonSource } from "./structuredModules/jsonSyncParser.js";
export { streamJsonSourceBatches } from "./structuredModules/jsonStructuredParser.js";
export { parseXmlSource } from "./structuredModules/xmlTreeParser.js";
export { streamXmlSourceBatches } from "./structuredModules/xmlStreamParser.js";
