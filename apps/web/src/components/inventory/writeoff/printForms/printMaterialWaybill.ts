import {
	formatMinorMoney,
	getCurrencySpec,
	type WorldCurrencyCode,
} from "@dental/shared";
import {
	type ClinicLegalInfo,
} from "../clinicalWriteoffPresets.js";
import type { ClinicalWriteoffDocument } from "../clinicalWriteoffEngine.js";
import {
	escapeHtmlText,
	formatInventoryPrintDate,
	resolveWriteoffClinicLegalInfo,
} from "../../clinicDateHelpers.js";

/**
 * generateMaterialWaybillHtml — Каноническая накладная перемещения и прихода материалов для частной стоматологии.
 * Мандаты 8e (Врачебная автономия), 8n (Соло-врач), 8x & 8ap (Никаких советских бланков М-11).
 * Строго <= 120 строк.
 */
export function generateMaterialWaybillHtml(
	doc: ClinicalWriteoffDocument,
	clinicInfo?: ClinicLegalInfo,
	options?: { readonly currencyCode?: WorldCurrencyCode | undefined; readonly locale?: string | undefined },
): string {
	const currencyCode: WorldCurrencyCode = options?.currencyCode ?? "RUB";
	const locale = options?.locale?.trim() || getCurrencySpec(currencyCode).defaultLocale;
	const currencySymbol = escapeHtmlText(getCurrencySpec(currencyCode).symbol);
	const fmtMinor = (minor: number | bigint) =>
		escapeHtmlText(formatMinorMoney(minor, { currencyCode, locale }));
	const info = resolveWriteoffClinicLegalInfo(doc.clinicInfo || clinicInfo);
	const totals = doc.totals;
	const safeClinicName = escapeHtmlText(info.clinicNameRu || "Наименование клиники не указано");
	const safeActNumber = escapeHtmlText(doc.actNumber);
	const safeActDate = formatInventoryPrintDate(doc.actDate);
	const safeCabinetName = escapeHtmlText(doc.cabinetNameRu);
	const safeDoctorFullName = escapeHtmlText(doc.doctorFullName?.trim() || "");
	const safeDoctorSpecialty = escapeHtmlText(doc.doctorSpecialty?.trim() || "");
	const safeHeadNursePosition = escapeHtmlText(info.headNursePosition?.trim() || "");
	const safeHeadNurseFullName = escapeHtmlText(info.headNurseFullName?.trim() || "");
	const recipientText = safeDoctorFullName ? `${safeCabinetName} (${safeDoctorFullName})` : safeCabinetName;

	const rowsHtml = doc.lines.map((line, index) => {
		return `<tr>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center;">${index + 1}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px;"><strong>${escapeHtmlText(line.nameRu)}</strong></td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center; font-family: monospace;">${escapeHtmlText(line.sku)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center;">${escapeHtmlText(line.unit)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right;">${escapeHtmlText(line.standardQuantity)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right; font-weight: bold;">${escapeHtmlText(line.actualQuantity)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right;">${fmtMinor(line.unitCostKopecks)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right; font-weight: bold;">${fmtMinor(line.totalCostKopecks)}</td>
		</tr>`;
	}).join("\n");

	return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><title>Накладная прихода и перемещения № ${safeActNumber}</title>
<style>
	@page { size: A4 portrait; margin: 10mm; }
	body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; font-size: 9pt; color: #0f172a; line-height: 1.35; padding: 12px; }
	.header { display: flex; justify-content: space-between; margin-bottom: 12px; border-bottom: 1.5px solid #0f766e; padding-bottom: 8px; }
	.title { text-align: center; font-weight: 700; font-size: 13pt; margin: 10px 0 4px 0; color: #0f172a; }
	.date { text-align: center; font-size: 10pt; color: #475569; margin-bottom: 10px; }
	table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 8.5pt; }
	th { border: 1px solid #94a3b8; padding: 6px; background: #f1f5f9; font-size: 8pt; text-align: center; font-weight: 600; color: #0f172a; }
	.signs { display: flex; justify-content: space-between; margin-top: 24px; padding-top: 12px; border-top: 1px dashed #cbd5e1; font-size: 9pt; }
</style></head><body>
	<div class="header">
		<div><strong>Организация:</strong> ${safeClinicName}<br><strong>Отправитель:</strong> ________________<br><strong>Получатель:</strong> ${recipientText}</div>
		<div style="text-align: right; font-size: 8.5pt; color: #475569;">Приходная накладная материалов<br>${safeClinicName}</div>
	</div>
	<div class="title">НАКЛАДНАЯ ПРИХОДА И ПЕРЕМЕЩЕНИЯ МАТЕРИАЛОВ № ${safeActNumber}</div>
	<div class="date">Дата: <strong>${safeActDate} г.</strong></div>
	<table>
		<thead><tr><th>№</th><th>Наименование материала</th><th>Артикул</th><th>Ед.</th><th>Затребовано</th><th>Отпущено</th><th>Цена, ${currencySymbol}</th><th>Сумма, ${currencySymbol}</th></tr></thead>
		<tbody>${rowsHtml}
			<tr style="font-weight: bold; background: #f8fafc;"><td colspan="5" style="border: 1px solid #cbd5e1; text-align: right;">ИТОГО:</td><td style="border: 1px solid #cbd5e1; text-align: right;">${escapeHtmlText(totals.totalMaterialsQuantity)}</td><td style="border: 1px solid #cbd5e1;"></td><td style="border: 1px solid #cbd5e1; text-align: right; color: #0f766e;">${fmtMinor(totals.totalCostKopecks)}</td></tr>
		</tbody>
	</table>
	<div class="signs">
		<div><strong>Отпустил со склада:</strong><br>${safeHeadNursePosition ? `${safeHeadNursePosition}<br>` : ""}________________${safeHeadNurseFullName ? ` (${safeHeadNurseFullName})` : ""}</div>
		<div><strong>Принял в кабинет:</strong><br>${safeDoctorSpecialty ? `${safeDoctorSpecialty}<br>` : ""}________________${safeDoctorFullName ? ` (${safeDoctorFullName})` : ""}</div>
	</div>
</body></html>`;
}

