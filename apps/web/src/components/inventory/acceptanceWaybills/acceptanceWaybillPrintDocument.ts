import { formatKopecksToRubles } from "@dental/shared";
import {
	escapeHtmlText,
	type InventoryClinicPrintInfo,
	resolveInventoryClinicPrintMeta,
} from "../clinicDateHelpers.js";
import type { AcceptanceWaybillDocument } from "../acceptanceWaybillsTypes.js";

/**
 * generateAcceptanceWaybillHtml — Чистая печатная приходная накладная материалов клиники в HTML.
 * Мандаты 8e (Врачебная автономия), 8n (Соло-клиника), 8x (Без советских бланков ТОРГ-12 и ОКУД 0330212).
 */
export function generateAcceptanceWaybillHtml(
	waybill: AcceptanceWaybillDocument,
	clinicInfo?: InventoryClinicPrintInfo,
): string {
	const meta = resolveInventoryClinicPrintMeta(clinicInfo);
	const clinicNameEsc = escapeHtmlText(meta.clinicName);
	const clinicInnDisplay = meta.inn ? escapeHtmlText(meta.inn) : "___________ (не указан)";
	const clinicRequisitesTail = [
		meta.kpp ? `КПП ${escapeHtmlText(meta.kpp)}` : "",
		meta.ogrn ? `ОГРН ${escapeHtmlText(meta.ogrn)}` : "",
		meta.address ? `адрес: ${escapeHtmlText(meta.address)}` : "",
		meta.phone ? `тел.: ${escapeHtmlText(meta.phone)}` : "",
	]
		.filter(Boolean)
		.join(", ");
	const supplierNameEsc = escapeHtmlText(waybill.supplier.name || "Поставщик не указан");
	const supplierInnDisplay = waybill.supplier.inn ? escapeHtmlText(waybill.supplier.inn) : "___________";
	const warehouseNameEsc = escapeHtmlText(waybill.warehouseName.trim());
	const warehouseTail = warehouseNameEsc ? `, Склад: ${warehouseNameEsc}` : "";
	const waybillNumberEsc = escapeHtmlText(waybill.waybillNumber);
	const receiptDateEsc = escapeHtmlText(waybill.receiptDate);
	const receiverPosEsc = escapeHtmlText(waybill.receiverPosition.trim());
	const receiverPosPrefix = receiverPosEsc ? `${receiverPosEsc} ` : "";
	const receiverNameEsc = escapeHtmlText(waybill.receiverFullName.trim());
	const receiverNameDisplay = receiverNameEsc || "___________";

	const rows = waybill.items.map((item, idx) => {
		const subtotalRub = formatKopecksToRubles(item.lineSubtotalKopecks);
		const vatRub = formatKopecksToRubles(item.vatKopecks);
		const totalRub = formatKopecksToRubles(item.lineTotalKopecks);
		const unitPriceRub = formatKopecksToRubles(item.unitPriceKopecks);

		return `
		<tr>
			<td style="text-align:center; padding:4px 6px; border:1px solid #000;">${idx + 1}</td>
			<td style="padding:4px 6px; border:1px solid #000;">
				<strong>${escapeHtmlText(item.name)}</strong><br>
				<span style="font-size:10px; color:#444;">Серия/партия: ${escapeHtmlText(item.batchNumber)} | Срок: ${escapeHtmlText(item.expirationDate)} | ${escapeHtmlText(item.category)}</span>
			</td>
			<td style="text-align:center; padding:4px 6px; border:1px solid #000;">${escapeHtmlText(item.unit)}</td>
			<td style="text-align:right; padding:4px 6px; border:1px solid #000;">${item.quantity}</td>
			<td style="text-align:right; padding:4px 6px; border:1px solid #000;">${unitPriceRub}</td>
			<td style="text-align:right; padding:4px 6px; border:1px solid #000;">${subtotalRub}</td>
			<td style="text-align:center; padding:4px 6px; border:1px solid #000;">${item.vatRate === 0 ? "Без НДС" : `${item.vatRate}%`}</td>
			<td style="text-align:right; padding:4px 6px; border:1px solid #000;">${vatRub}</td>
			<td style="text-align:right; padding:4px 6px; border:1px solid #000; font-weight:bold;">${totalRub}</td>
		</tr>`;
	}).join("");

	return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><title>Приходная накладная материалов № ${waybillNumberEsc}</title>
<style>
body { font-family: 'Times New Roman', Times, serif; font-size: 11pt; color: #000; margin: 20px; line-height: 1.25; }
table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 10pt; }
th { background: #f0f0f0; border: 1px solid #000; padding: 4px; font-weight: bold; text-align: center; }
.header-table td { padding: 3px 0; border: none; font-size: 10pt; }
.signatures { margin-top: 30px; width: 100%; font-size: 10pt; }
.signatures td { padding: 10px 0; border: none; }
@media print { body { margin: 10mm; } }
</style></head><body>
<div style="text-align:right; font-size:9pt; margin-bottom:10px; color:#666;">
Приходная накладная материалов клиники • ${clinicNameEsc}
</div>
<table class="header-table">
<tr><td style="width:15%;"><strong>Грузоотправитель:</strong></td><td>${supplierNameEsc}, ИНН ${supplierInnDisplay}</td></tr>
<tr><td><strong>Поставщик:</strong></td><td>${supplierNameEsc}, ИНН ${supplierInnDisplay}</td></tr>
<tr><td><strong>Плательщик:</strong></td><td>${clinicNameEsc}, ИНН ${clinicInnDisplay}${clinicRequisitesTail ? `, ${clinicRequisitesTail}` : ""}</td></tr>
<tr><td><strong>Грузополучатель:</strong></td><td>${clinicNameEsc}${warehouseTail}</td></tr>
</table>
<div style="margin: 15px 0 10px 0; text-align: center;">
<h2 style="margin: 0; font-size: 14pt;">ПРИХОДНАЯ НАКЛАДНАЯ МАТЕРИАЛОВ № ${waybillNumberEsc}</h2>
<div style="font-size: 11pt; font-weight: bold;">от ${receiptDateEsc} г.</div>
</div>
<table><thead><tr>
<th style="width:4%;">№</th><th style="width:38%;">Товар (наименование, серия, срок годности)</th><th style="width:6%;">Ед.</th>
<th style="width:7%;">Кол-во</th><th style="width:11%;">Цена, руб.</th><th style="width:11%;">Сумма без НДС</th>
<th style="width:7%;">НДС</th><th style="width:8%;">Сумма НДС</th><th style="width:12%;">Сумма с НДС, руб.</th>
</tr></thead><tbody>${rows}
<tr style="font-weight:bold; background:#fafafa;">
<td colspan="3" style="text-align:right; padding:6px; border:1px solid #000;">ИТОГО:</td>
<td style="text-align:right; padding:6px; border:1px solid #000;">${waybill.totals.totalQuantity}</td>
<td style="border:1px solid #000;"></td><td style="text-align:right; padding:6px; border:1px solid #000;">${formatKopecksToRubles(waybill.totals.subtotalKopecks)}</td>
<td style="border:1px solid #000;"></td><td style="text-align:right; padding:6px; border:1px solid #000;">${formatKopecksToRubles(waybill.totals.totalVatKopecks)}</td>
<td style="text-align:right; padding:6px; border:1px solid #000;">${formatKopecksToRubles(waybill.totals.totalCostKopecks)}</td>
</tr></tbody></table>
<table class="signatures"><tr>
<td style="width:50%;"><strong>Отпустил (Поставщик):</strong><br><br>_________________ / _________________ /<br><span style="font-size:8pt; color:#666;">подпись, расшифровка</span></td>
<td style="width:50%;"><strong>Принял (Получатель):</strong><br><br>${receiverPosPrefix}______________ / ${receiverNameDisplay} /<br><span style="font-size:8pt; color:#666;">подпись, расшифровка (Ответственный сотрудник)</span></td>
</tr></table></body></html>`;
}

export const generateWaybillPrintHtml = generateAcceptanceWaybillHtml;

