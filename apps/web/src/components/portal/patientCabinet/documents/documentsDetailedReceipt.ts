import { escapeHtml, formatKopecksToRubles, generateQrCodeSvg } from "@dental/shared";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import { parseStrictRublesToKopecks } from "../../../../utils/strictNumberParsing.js";
import type { PatientPersonalCabinetData, PatientInvoiceItem } from "../patientCabinetEngine.js";
import { formatRussianDateIso, formatRubles } from "../engine/patientCabinetFormatters.js";
import { resolveClinicDocumentMeta } from "./clinicRequisitesHelper.js";
import { downloadHtmlFile } from "./documentsDownloadUtils.js";

export function generateDetailedReceiptHtml(
	invoice: PatientInvoiceItem,
	data: PatientPersonalCabinetData,
): string {
	const meta = resolveClinicDocumentMeta(data);
	const clinicName = meta.clinicName;
	const clinicInn = meta.clinicInn;
	const kktZn = meta.kktZn;
	const fnNumber = meta.fnNumber;
	const license = meta.clinicLicense;
	const receiptNum = invoice.fiscalReceiptNumber || `ФД-${invoice.invoiceNumber}`;
	const formattedDate = formatRussianDateIso(invoice.paidAtIso?.slice(0, 10) || invoice.issueDateIso);
	const receiptDigits = receiptNum.replace(/\D/g, "") || invoice.id.replace(/\D/g, "") || "1";
	// Канон 8bm (ROT-030, S44 P1-6): реквизит s= фискального QR строится из целых
	// копеек точной целочисленной печатью — без float toFixed(2) и тихих обнулений.
	const totalKop = parseStrictRublesToKopecks(invoice.totalAmountRub);
	if (totalKop === null || totalKop < 0) {
		clientLogger.warn("[documentsDetailedReceipt] Invalid invoice totalAmountRub for fiscal receipt QR", {
			invoiceId: invoice.id,
			invoiceNumber: invoice.invoiceNumber,
			rawTotalAmountRub: invoice.totalAmountRub,
		});
		throw new RangeError(
			`Некорректная сумма счёта № ${invoice.invoiceNumber} для формирования кассового чека: ${String(invoice.totalAmountRub)}`,
		);
	}
	const totalRubExact = formatKopecksToRubles(totalKop);
	const qrParams = [
		`t=${(invoice.paidAtIso || invoice.issueDateIso).replace(/[-:]/g, "").slice(0, 15)}`,
		`s=${totalRubExact}`,
		...(fnNumber ? [`fn=${fnNumber}`] : []),
		`i=${receiptDigits}`,
		"n=1",
	].join("&");
	const qrCodeSvg = generateQrCodeSvg(qrParams, { size: 140 });
	const headerRequisites = [
		clinicInn ? `ИНН: ${clinicInn}` : "",
		license ? `Лицензия: ${license}` : "",
	]
		.filter(Boolean)
		.join(" • ");

	const itemsHtml = invoice.items
		.map(
			(item, idx) => `
      <tr>
        <td style="padding: 6px 8px; border-bottom: 1px dashed #cbd5e1; text-align: center;">${idx + 1}</td>
        <td style="padding: 6px 8px; border-bottom: 1px dashed #cbd5e1;">
          <div style="font-weight: 700; color: #0f172a;">${escapeHtml(item.titleRu)}</div>
          <div style="font-size: 11px; color: #64748b;">Код услуги: ${escapeHtml(String(item.code))}${item.toothFdi ? ` • Зуб №${escapeHtml(String(item.toothFdi))}` : ""}</div>
        </td>
        <td style="padding: 6px 8px; border-bottom: 1px dashed #cbd5e1; text-align: center;">${item.quantity}</td>
        <td style="padding: 6px 8px; border-bottom: 1px dashed #cbd5e1; text-align: right;">${formatRubles(item.priceRub)}</td>
        <td style="padding: 6px 8px; border-bottom: 1px dashed #cbd5e1; text-align: right; font-weight: 700;">${formatRubles(item.totalRub)}</td>
      </tr>`,
		)
		.join("");

	return `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"><title>Кассовый чек № ${invoice.invoiceNumber}</title>
<style>
@page { size: A4 portrait; margin: 15mm; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 12px; color: #0f172a; margin: 0; padding: 20px; line-height: 1.4; }
.receipt-container { max-width: 600px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 12px; padding: 24px; background: #ffffff; }
.header { text-align: center; border-bottom: 2px dashed #94a3b8; padding-bottom: 14px; margin-bottom: 14px; }
.meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 16px; font-size: 12px; background: #f8fafc; padding: 12px; border-radius: 8px; }
table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 12px; }
th { background: #f1f5f9; padding: 8px; text-align: left; font-weight: 700; border-bottom: 1px solid #cbd5e1; }
.total-box { display: flex; justify-content: space-between; align-items: baseline; background: #f0fdf4; border: 1px solid #86efac; border-radius: 8px; padding: 12px 16px; margin-bottom: 16px; }
.footer { display: flex; justify-content: space-between; align-items: center; border-top: 2px dashed #94a3b8; padding-top: 14px; font-size: 11px; color: #64748b; }
@media print { body { padding: 0; } .receipt-container { border: none; padding: 0; } }
</style></head>
<body>
<div class="receipt-container">
  <div class="header">
    <h2 style="margin:0 0 4px 0; font-size:16px; font-weight:800; text-transform:uppercase;">${escapeHtml(clinicName)}</h2>
    ${headerRequisites ? `<p style="margin:2px 0; font-size:12px; color:#64748b;">${escapeHtml(headerRequisites)}</p>` : ""}
    <div style="margin-top: 8px; font-size: 14px; font-weight: 800; color: #0d9488;">КАССОВЫЙ ЧЕК / ПРИХОД</div>
  </div>
  <div class="meta-grid">
    <div><span>Счет / Чек №: </span><strong>${escapeHtml(receiptNum)}</strong></div>
    <div><span>Дата расчета: </span><strong>${escapeHtml(formattedDate)}</strong></div>
    <div><span>Пациент: </span><strong>${escapeHtml(data.fullName)}</strong></div>
    <div><span>Медкарта №: </span><strong>${escapeHtml(String(data.cardNumber))}</strong></div>
    <div><span>Кассир / Врач: </span><strong>${escapeHtml(data.curatingDoctor)}</strong></div>
    <div><span>Способ оплаты: </span><strong>${invoice.paymentMethod === "sbp" ? "СБП (Безналичные)" : "Банковская карта"}</strong></div>
  </div>
  <table>
    <thead><tr><th style="width: 24px; text-align: center;">№</th><th>Наименование услуги</th><th style="width: 40px; text-align: center;">Кол</th><th style="width: 80px; text-align: right;">Цена</th><th style="width: 90px; text-align: right;">Сумма</th></tr></thead>
    <tbody>${itemsHtml}</tbody>
  </table>
  <div class="total-box">
    <div style="font-size: 14px; font-weight: 800; color: #166534;">ИТОГО К ОПЛАТЕ:</div>
    <div style="font-size: 20px; font-weight: 900; color: #166534;">${formatRubles(invoice.totalAmountRub)}</div>
  </div>
  <div class="footer">
    <div>
      ${kktZn || fnNumber ? `<div>${[kktZn ? `ЗН ККТ: ${escapeHtml(kktZn)}` : "", fnNumber ? `ФН: ${escapeHtml(fnNumber)}` : ""].filter(Boolean).join(" • ")}</div>` : ""}
      <div>ФД: ${receiptDigits}</div>
      <div>Сайт ФНС: nalog.gov.ru</div>
    </div>
    <div style="text-align: center;"><div>${qrCodeSvg}</div><div style="font-size: 9px;">Проверка в ФНС</div></div>
  </div>
</div>
</body></html>`;
}

export function downloadDetailedReceipt(
	invoice: PatientInvoiceItem,
	data: PatientPersonalCabinetData,
): void {
	const html = generateDetailedReceiptHtml(invoice, data);
	downloadHtmlFile(html, `Chek_54FZ_${invoice.invoiceNumber}.html`);
}
