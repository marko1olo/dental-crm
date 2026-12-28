import { escapeCsvCell, formatKopecksToRubles } from "@dental/shared";
import type { AcceptanceWaybillDocument } from "../acceptanceWaybillsTypes.js";

const csvCell = (val: string | number | boolean | null | undefined): string =>
	escapeCsvCell(val, { delimiter: ";" });

/**
 * Экспорт накладной в CSV с разделителем точка с запятой и кодировкой UTF-8.
 */
export function exportWaybillToCsv(waybill: AcceptanceWaybillDocument): string {
	const headers = [
		"№",
		"Наименование",
		"Категория",
		"Ед.изм.",
		"Серия_Партия",
		"Срок_годности",
		"Количество",
		"Цена_руб",
		"Сумма_без_НДС_руб",
		"Ставка_НДС",
		"Сумма_НДС_руб",
		"Всего_с_НДС_руб",
		"Статус_срока_годности",
		"Дней_до_срока",
		"Штрихкод",
	];

	const rows = waybill.items.map((item, idx) => [
		idx + 1,
		item.name,
		item.category,
		item.unit,
		item.batchNumber,
		item.expirationDate,
		item.quantity,
		formatKopecksToRubles(item.unitPriceKopecks),
		formatKopecksToRubles(item.lineSubtotalKopecks),
		`${item.vatRate}%`,
		formatKopecksToRubles(item.vatKopecks),
		formatKopecksToRubles(item.lineTotalKopecks),
		item.fefoStatus,
		item.daysUntilExpiration,
		item.barcode || "",
	].map((c) => csvCell(c)));

	const csvContent = [headers.map((h) => csvCell(h)).join(";"), ...rows.map((r) => r.join(";"))].join("\r\n");
	return `\uFEFF${csvContent}`;
}
