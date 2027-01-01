import {
	formatMinorMoney,
	getCurrencySpec,
	type WorldCurrencyCode,
} from "@dental/shared";
import {
	type ClinicLegalInfo,
	getDiscrepancyReason,
} from "../clinicalWriteoffPresets.js";
import type { ClinicalWriteoffDocument } from "../clinicalWriteoffEngine.js";
import {
	escapeHtmlText,
	formatInventoryPrintDate,
	formatWriteoffClinicHeaderBlock,
	getInventoryClinicTodayYmd,
	resolveWriteoffClinicLegalInfo,
} from "../../clinicDateHelpers.js";

/**
 * generateDisposalActHtml — Канонический акт списания материалов клиники.
 * Мандаты 8e (Врачебная автономия), 8n (Соло-врач), 8x & 8ap (Никаких советских приказов и ТОРГ-16).
 * Строго <= 120 строк.
 */
export function generateDisposalActHtml(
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
	const safeCabinetName = escapeHtmlText(doc.cabinetNameRu);
	const safeResponsible = escapeHtmlText(doc.doctorFullName?.trim() || info.chiefDoctorFullName?.trim() || "");
	const safeActNumber = escapeHtmlText(doc.actNumber);
	const safeActDate = formatInventoryPrintDate(doc.actDate);
	const currentYear = escapeHtmlText(getInventoryClinicTodayYmd().slice(0, 4));
	const safeWrittenByRole = escapeHtmlText(doc.writtenOffByRole?.trim() || doc.doctorSpecialty?.trim() || "");
	const safeWrittenByName = escapeHtmlText(
		doc.assistantFullName?.trim() || doc.doctorFullName?.trim() || info.headNurseFullName?.trim() || "",
	);
	const safeMolRole = escapeHtmlText(doc.doctorSpecialty?.trim() || info.chiefDoctorPosition?.trim() || "");

	const rowsHtml = doc.lines.map((line, index) => {
		const reasonDef = getDiscrepancyReason(line.discrepancyReasonCode);

		return `<tr>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center;">${index + 1}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px;"><strong>${escapeHtmlText(line.nameRu)}</strong></td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center; font-family: monospace;">${escapeHtmlText(line.sku)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center;">${escapeHtmlText(line.lotNumber || "—")}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center;">${formatInventoryPrintDate(line.expirationDate) || "—"}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center;">${escapeHtmlText(line.unit)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right; font-weight: bold;">${escapeHtmlText(line.actualQuantity)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right;">${fmtMinor(line.unitCostKopecks)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right; font-weight: bold;">${fmtMinor(line.totalCostKopecks)}</td>
			<td style="border: 1px solid #cbd5e1; padding: 6px; font-size: 8.5pt;">${escapeHtmlText(line.discrepancyNotes || reasonDef.labelRu || "Истёк срок годности")}</td>
		</tr>`;
	}).join("\n");

	return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><title>Акт списания материалов № ${safeActNumber}</title>
<style>
	@page { size: A4 landscape; margin: 10mm; }
	body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; font-size: 9pt; color: #0f172a; line-height: 1.35; padding: 12px; }
	.header-flex { display: flex; justify-content: space-between; margin-bottom: 12px; border-bottom: 1.5px solid #0f766e; padding-bottom: 8px; }
	.act-title { text-align: center; font-weight: 700; font-size: 13pt; margin: 10px 0 4px 0; color: #0f172a; }
	.act-date { text-align: center; font-size: 10pt; color: #475569; margin-bottom: 10px; }
	table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 8.5pt; }
	th { border: 1px solid #94a3b8; padding: 6px; background: #f1f5f9; font-size: 8pt; text-align: center; font-weight: 600; color: #0f172a; }
	.signatures-row { display: flex; justify-content: space-between; margin-top: 24px; padding-top: 12px; border-top: 1px dashed #cbd5e1; font-size: 9pt; }
</style></head><body>
	<div class="header-flex">
		<div><strong>Организация:</strong> ${safeClinicName}<br><strong>Подразделение:</strong> ${safeCabinetName}<br><strong>Ответственное лицо:</strong> ${safeResponsible || "________________"}</div>
		<div style="text-align: right; font-size: 8.5pt; color: #475569;">${formatWriteoffClinicHeaderBlock(info)}<br><small style="color: #64748b;">(Акт списания материалов клиники)</small></div>
	</div>
	<div class="act-title">АКТ СПИСАНИЯ МАТЕРИАЛОВ № ${safeActNumber}</div>
	<div class="act-date">Дата: <strong>${safeActDate} г.</strong></div>
	<p style="margin: 4px 0 8px 0; font-size: 9pt;"><strong>Причина списания:</strong> Списание расходных материалов и медикаментов клинического приёма</p>
	<table>
		<thead><tr><th>№</th><th>Наименование материала</th><th>Артикул</th><th>Партия</th><th>Срок годн.</th><th>Ед.</th><th>Кол-во</th><th>Цена, ${currencySymbol}</th><th>Сумма, ${currencySymbol}</th><th>Обоснование</th></tr></thead>
		<tbody>${rowsHtml}
			<tr style="font-weight: bold; background: #f8fafc;"><td colspan="6" style="border: 1px solid #cbd5e1; text-align: right;">ИТОГО:</td><td style="border: 1px solid #cbd5e1; text-align: right;">${escapeHtmlText(totals.totalMaterialsQuantity)}</td><td style="border: 1px solid #cbd5e1;"></td><td style="border: 1px solid #cbd5e1; text-align: right; color: #0f766e;">${fmtMinor(totals.totalCostKopecks)}</td><td style="border: 1px solid #cbd5e1;"></td></tr>
		</tbody>
	</table>
	<p style="margin: 8px 0; font-size: 8.5pt; color: #0f172a;">Всего к списанию ${doc.lines.length} наим. на сумму ${fmtMinor(totals.totalCostKopecks)}.</p>
	<div class="signatures-row">
		<div><strong>Списание произведено единолично:</strong><br>${safeWrittenByRole ? `${safeWrittenByRole}<br>` : ""}________________${safeWrittenByName ? ` / ${safeWrittenByName} /` : ""}<br>«____» ________________ ${currentYear} г.</div>
		<div><strong>Согласовано (МОЛ):</strong><br>${safeMolRole ? `${safeMolRole}<br>` : ""}________________${safeResponsible ? ` / ${safeResponsible} /` : ""}</div>
	</div>
</body></html>`;
}
