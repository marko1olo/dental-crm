/**
 * patientInvoiceDocuments.ts — Печатные формы счетов на оплату и фискализации 54-ФЗ
 * (DOMAIN: PORTAL PATIENT CABINET - INVOICES & 54-FZ FISCALIZATION)
 *
 * Соответствие:
 * - Мандат 4: kopeck-exact money (копеечная точность без потерь).
 * - Мандат 7.5: Премиальная полиграфия фискальных документов (А4, типографика, реквизиты, печать клиники).
 * - Мандат 8e: Докторская и пациентская автономия, 0 disabled-блокировок.
 * - Мандат 8b: Строго <= 800 строк на любой файл.
 * - 54-ФЗ / ФФД 1.2: Кассовые чеки с QR-кодом для проверки в мобильном приложении ФНС РФ.
 */

import { escapeHtml } from "@dental/shared";
import type {
	PatientInvoiceItem,
	PatientPersonalCabinetData,
} from "./patientCabinetEngine.js";
import {
	downloadHtmlFile,
} from "./patientCabinetDocuments.js";
import {
	formatRubles,
	formatRussianDateIso,
} from "./engine/patientCabinetFormatters.js";
import { generateSbpQrPayload } from "./patientCabinetEngine.js";
import { resolveClinicDocumentMeta } from "./documents/clinicRequisitesHelper.js";

/**
 * Генерирует официальную ссылку на проверку фискального чека в ФНС России
 */
export function generateFnsReceiptCheckUrl(invoice: PatientInvoiceItem): string {
	const candidate = invoice.fiscalReceiptUrl?.trim();
	if (candidate && /^https?:\/\//i.test(candidate)) {
		return candidate;
	}
	const receiptId = (invoice.fiscalReceiptNumber || invoice.id).replace(/\D/g, "");
	return `https://check.nalog.ru/rec/${receiptId || "check"}`;
}

/**
 * Генерирует официальный «Счет на оплату» полиграфического стандарта А4
 * с банковскими реквизитами клиники, детализацией услуг и платежным QR-кодом СБП.
 */
export function generatePaymentInvoiceHtml(
	invoice: PatientInvoiceItem,
	data: PatientPersonalCabinetData,
): string {
	const meta = resolveClinicDocumentMeta(data);
	const clinicName = meta.clinicName;
	const clinicInn = meta.clinicInn;
	const clinicKpp = meta.clinicKpp;
	const clinicLicense = meta.clinicLicense;
	const clinicAddress = meta.clinicAddress;
	const clinicPhone = meta.clinicPhone;

	const bankName = meta.bankName;
	const bankBic = meta.bankBic;
	const bankCorrAccount = meta.bankCorrAccount;
	const clinicCheckingAccount = meta.checkingAccount;
	const hasBankDetails = Boolean(bankName || bankBic || clinicCheckingAccount);

	const issueDateRu = formatRussianDateIso(invoice.issueDateIso);
	const amountDueRub =
		invoice.remainingAmountRub > 0
			? invoice.remainingAmountRub
			: invoice.totalAmountRub;

	// Генерация платежного QR-кода СБП при наличии обязательных реквизитов клиники
	const sbpPayload =
		clinicName && clinicInn
			? generateSbpQrPayload(invoice, {
					legalName: clinicName,
					inn: clinicInn,
					...(clinicCheckingAccount ? { account: clinicCheckingAccount } : {}),
					...(bankBic ? { bic: bankBic } : {}),
				})
			: null;

	const executorDetails = [
		clinicName,
		clinicInn ? `ИНН ${clinicInn}` : "",
		clinicKpp ? `КПП ${clinicKpp}` : "",
		clinicAddress,
		clinicPhone ? `тел: ${clinicPhone}` : "",
		clinicLicense ? `Лицензия ${clinicLicense}` : "",
	]
		.filter(Boolean)
		.join(", ");

	const itemsRowsHtml = invoice.items
		.map(
			(item, idx) => `
      <tr>
        <td style="padding: 7px 8px; border: 1px solid #cbd5e1; text-align: center; font-weight: 600;">${idx + 1}</td>
        <td style="padding: 7px 8px; border: 1px solid #cbd5e1;">
          <div style="font-weight: 700; color: #0f172a;">${escapeHtml(item.titleRu)}</div>
          <div style="font-size: 11px; color: #64748b;">
            Код услуги: ${escapeHtml(item.code)}${item.toothFdi ? ` &bull; Область / Зуб №${escapeHtml(item.toothFdi)}` : ""}
          </div>
        </td>
        <td style="padding: 7px 8px; border: 1px solid #cbd5e1; text-align: center;">${escapeHtml(item.quantity)}</td>
        <td style="padding: 7px 8px; border: 1px solid #cbd5e1; text-align: right; white-space: nowrap;">${escapeHtml(formatRubles(item.priceRub))}</td>
        <td style="padding: 7px 8px; border: 1px solid #cbd5e1; text-align: right; font-weight: 700; white-space: nowrap;">${escapeHtml(formatRubles(item.totalRub))}</td>
      </tr>`,
		)
		.join("");

	return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <title>Счет на оплату № ${escapeHtml(invoice.invoiceNumber)} — ${escapeHtml(data.fullName)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 12px; color: #0f172a; margin: 0; padding: 20px; line-height: 1.45; }
    .invoice-container { max-width: 780px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 8px; padding: 26px; background: #ffffff; }
    .bank-details-table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 11px; }
    .bank-details-table td { border: 1px solid #64748b; padding: 6px 8px; vertical-align: top; }
    .header-doc-line { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 16px; }
    .header-doc-line h1 { font-size: 16px; font-weight: 800; margin: 0; text-transform: uppercase; color: #0f172a; }
    .parties-grid { display: grid; grid-template-columns: 80px 1fr; gap: 6px 12px; margin-bottom: 16px; font-size: 12px; }
    .parties-label { color: #64748b; font-weight: 600; }
    .parties-value { color: #0f172a; font-weight: 700; }
    
    table.items-table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 11.5px; }
    table.items-table th { background: #f1f5f9; border: 1px solid #cbd5e1; padding: 8px; text-align: left; font-size: 11px; text-transform: uppercase; }
    
    .totals-area { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 18px; }
    .qr-payment-card { border: 1.5px solid #0f766e; border-radius: 8px; padding: 12px; background: #f0fdfa; display: flex; align-items: center; gap: 14px; max-width: 440px; }
    .qr-payment-text h3 { margin: 0 0 4px 0; font-size: 12.5px; font-weight: 800; color: #0f766e; }
    .qr-payment-text p { margin: 0; font-size: 10.5px; color: #134e4a; line-height: 1.35; }
    
    .totals-summary-box { width: 280px; text-align: right; }
    .totals-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 12px; }
    .totals-row.grand { border-top: 2px solid #0f172a; font-size: 14px; font-weight: 900; color: #0f766e; padding-top: 6px; margin-top: 4px; }
    
    .legal-notice { font-size: 11px; color: #475569; margin-bottom: 24px; padding-top: 8px; border-top: 1px dashed #cbd5e1; line-height: 1.4; }
    .signatures-row { display: flex; justify-content: space-between; margin-top: 32px; font-size: 11.5px; }
    .sig-block { width: 320px; }
    .sig-line { border-bottom: 1px solid #334155; margin-top: 28px; }
    .sig-hint { font-size: 10px; color: #64748b; margin-top: 3px; }
    
    @media print {
      body { padding: 0; }
      .invoice-container { border: none; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="invoice-container">
    ${hasBankDetails ? `<table class="bank-details-table">
      <tr>
        <td colspan="2" rowspan="2" style="width: 55%;">
          <div>Банк получателя:</div>
          <div style="font-weight: 700; margin-top: 3px;">${escapeHtml(bankName || "—")}</div>
        </td>
        <td style="width: 15%;">БИК</td>
        <td style="width: 30%; font-weight: 700;">${escapeHtml(bankBic || "—")}</td>
      </tr>
      <tr>
        <td>Сч. №</td>
        <td style="font-weight: 700;">${escapeHtml(bankCorrAccount || "—")}</td>
      </tr>
      <tr>
        <td>${clinicInn ? `ИНН ${escapeHtml(clinicInn)}` : "ИНН —"}</td>
        <td>${clinicKpp ? `КПП ${escapeHtml(clinicKpp)}` : "КПП —"}</td>
        <td rowspan="2">Сч. №</td>
        <td rowspan="2" style="font-weight: 700; vertical-align: middle;">${escapeHtml(clinicCheckingAccount || "—")}</td>
      </tr>
      <tr>
        <td colspan="2">
          <div>Получатель:</div>
          ${clinicName ? `<div style="font-weight: 700; margin-top: 2px;">${escapeHtml(clinicName)}</div>` : `<div style="margin-top: 2px;">________________________________________</div>`}
        </td>
      </tr>
    </table>` : ""}

    <div class="header-doc-line">
      <h1>СЧЕТ НА ОПЛАТУ № ${escapeHtml(invoice.invoiceNumber)} от ${escapeHtml(issueDateRu)}</h1>
    </div>

    <div class="parties-grid">
      <div class="parties-label">Исполнитель:</div>
      <div class="parties-value">${escapeHtml(executorDetails) || "________________________________________"}</div>

      <div class="parties-label">Заказчик:</div>
      <div class="parties-value">${escapeHtml(data.fullName)}${data.cardNumber ? `, Медицинская карта № ${escapeHtml(data.cardNumber)}` : ""}${data.phone ? `, тел: ${escapeHtml(data.phone)}` : ""}</div>
      
      <div class="parties-label">Основание:</div>
      <div class="parties-value">Договор на оказание платных медицинских услуг &bull; ${escapeHtml(invoice.titleRu)}</div>
    </div>

    <table class="items-table">
      <thead>
        <tr>
          <th style="width: 28px; text-align: center;">№</th>
          <th>Наименование медицинской услуги</th>
          <th style="width: 45px; text-align: center;">Кол</th>
          <th style="width: 90px; text-align: right;">Цена</th>
          <th style="width: 100px; text-align: right;">Сумма</th>
        </tr>
      </thead>
      <tbody>
        ${itemsRowsHtml}
      </tbody>
    </table>

    <div class="totals-area">
      ${sbpPayload ? `<div class="qr-payment-card">
        <div style="flex-shrink: 0; background: #ffffff; padding: 4px; border-radius: 6px; border: 1px solid #5eead4;">
          ${sbpPayload.qrSvg}
        </div>
        <div class="qr-payment-text">
          <h3>Быстрая оплата через СБП (0% комиссии)</h3>
          <p>Отсканируйте код камерой телефона или в приложении банка, чтобы оплатить счёт без комиссии.</p>
          <p style="margin-top: 6px; font-weight: 700; color: #0f766e;">
            Сумма к оплате: ${formatRubles(amountDueRub)}
          </p>
        </div>
      </div>` : `<div style="font-size: 11px; color: #64748b; max-width: 360px;">Если удобнее оплатить переводом, попросите реквизиты у администратора.</div>`}

      <div class="totals-summary-box">
        <div class="totals-row">
          <span>Сумма без скидки:</span>
          <span>${formatRubles(invoice.totalAmountRub)}</span>
        </div>
        ${invoice.paidAmountRub > 0 ? `
        <div class="totals-row" style="color: #166534;">
          <span>Ранее оплачено:</span>
          <span>${formatRubles(invoice.paidAmountRub)}</span>
        </div>` : ""}
        <div class="totals-row grand">
          <span>ИТОГО К ОПЛАТЕ:</span>
          <span>${formatRubles(amountDueRub)}</span>
        </div>
        <div style="font-size: 10px; color: #64748b; margin-top: 4px;">
          Без НДС (пп. 2 п. 2 ст. 149 НК РФ)
        </div>
      </div>
    </div>

    <div class="legal-notice">
      Всего наименований: ${invoice.items.length}, на сумму ${formatRubles(amountDueRub)}.
      Клиника оказывает медицинские услуги по клиническим рекомендациям и порядкам Минздрава РФ. Оплачивая этот счёт, вы соглашаетесь с перечнем и стоимостью услуг.
    </div>

    <div class="signatures-row">
      <div class="sig-block">
        <div><strong>Руководитель клиники:</strong> ${escapeHtml(meta.directorName)}</div>
        <div class="sig-line"></div>
        <div class="sig-hint">(Подпись / М.П. Клиники)</div>
      </div>

      <div class="sig-block">
        <div><strong>Лечащий врач / Кассир:</strong> ${escapeHtml(data.curatingDoctor)}</div>
        <div class="sig-line"></div>
        <div class="sig-hint">(Подпись)</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Скачивает счет на оплату в виде файла HTML
 */
export function downloadPaymentInvoice(
	invoice: PatientInvoiceItem,
	data: PatientPersonalCabinetData,
): void {
	const html = generatePaymentInvoiceHtml(invoice, data);
	downloadHtmlFile(html, `Schet_${invoice.invoiceNumber}.html`);
}
