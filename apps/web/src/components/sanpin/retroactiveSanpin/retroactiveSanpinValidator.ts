/**
 * Экспорт пакетного журнала автоклавирования (A4 HTML и CSV).
 * Мандат 8b: модульная композиция до 120 строк на файл.
 */

export {
	generateRetroactiveDossierPrintHtml,
} from "./retroactiveDossierHtml.js";

export {
	exportRetroactiveBatchToCsv,
} from "./retroactiveCsvExporter.js";
