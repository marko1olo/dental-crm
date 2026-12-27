import { escapeHtml, rublesToKopecks } from "@dental/shared";
import { formatMinorMoney, type IcuParams, type WorldCurrencyCode } from "@dental/shared/intl";
import { defaultClinicI18nStore } from "../../i18n/i18nStore.js";
import { UI_LOCALE_METADATA, type I18nKey, type SupportedUiLocale } from "../../i18n/types.js";
import { hardwarePrinter } from "../../services/hardware/HardwarePrinter.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { showToast } from "../GlobalToast.js";
import { resolvePrintI18nText } from "../print/printLocaleHelper.js";
import type { BillingInvoice } from "./invoiceTypes.js";

export interface InvoicePrintOptions {
	readonly locale?: SupportedUiLocale | undefined;
	readonly direction?: "ltr" | "rtl" | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly translatePatient?: ((key: I18nKey, params?: IcuParams) => string) | undefined;
	readonly formatAmount?: ((kopecks: number | bigint) => string) | undefined;
}

const INVOICE_HEADING_BY_LOCALE: Record<
	SupportedUiLocale,
	{
		readonly invoiceHeading: string;
		readonly actHeading: string;
		readonly serviceCodeCol: string;
		readonly warrantyFreeNote: string;
		readonly totalDueLabel: string;
		readonly actTotalLabel: string;
	}
> = {
	"ru-RU": {
		invoiceHeading: "СЧЕТ НА ОПЛАТУ",
		actHeading: "АКТ СДАЧИ-ПРИЕМКИ ВЫПОЛНЕННЫХ РАБОТ",
		serviceCodeCol: "Код услуги",
		warrantyFreeNote: "Скидка 100% — Гарантия",
		totalDueLabel: "Итого к оплате",
		actTotalLabel: "Всего оказано услуг на сумму",
	},
	"en-US": {
		invoiceHeading: "INVOICE",
		actHeading: "CERTIFICATE OF COMPLETED SERVICES",
		serviceCodeCol: "Code",
		warrantyFreeNote: "100% Warranty Discount",
		totalDueLabel: "Total due",
		actTotalLabel: "Total services rendered",
	},
	"kk-KZ": {
		invoiceHeading: "ТӨЛЕМ ШОТЫ",
		actHeading: "ОРЫНДАЛҒАН ҚЫЗМЕТТЕР АКТІСІ",
		serviceCodeCol: "Қызмет коды",
		warrantyFreeNote: "100% кепілдік жеңілдігі",
		totalDueLabel: "Төленетін жиынтық",
		actTotalLabel: "Көрсетілген қызметтер сомасы",
	},
	"uz-Latn-UZ": {
		invoiceHeading: "TOʻLOV HISOB-FAKTURASI",
		actHeading: "BAJARILGAN XIZMATLAR DALOLATNOMASI",
		serviceCodeCol: "Xizmat kodi",
		warrantyFreeNote: "100% kafolat chegirmasi",
		totalDueLabel: "Jami toʻlov",
		actTotalLabel: "Koʻrsatilgan xizmatlar jami",
	},
	"de-DE": {
		invoiceHeading: "RECHNUNG",
		actHeading: "LEISTUNGSNACHWEIS",
		serviceCodeCol: "Leistungscode",
		warrantyFreeNote: "100 % Garantierabatt",
		totalDueLabel: "Gesamtbetrag",
		actTotalLabel: "Gesamtleistungswert",
	},
	"es-ES": {
		invoiceHeading: "FACTURA",
		actHeading: "CERTIFICADO DE SERVICIOS REALIZADOS",
		serviceCodeCol: "Código",
		warrantyFreeNote: "100 % descuento de garantía",
		totalDueLabel: "Total a pagar",
		actTotalLabel: "Total de servicios prestados",
	},
	"ar-AE": {
		invoiceHeading: "فاتورة سداد",
		actHeading: "محضر إتمام الخدمات الطبية",
		serviceCodeCol: "رمز الخدمة",
		warrantyFreeNote: "خصم ضمان 100%",
		totalDueLabel: "الإجمالي المستحق",
		actTotalLabel: "إجمالي قيمة الخدمات المقدمة",
	},
};

function resolveBillingAmountFormatter(
	locale: SupportedUiLocale,
	currencyCode?: WorldCurrencyCode | undefined,
	formatAmount?: (kopecks: number | bigint) => string,
): (priceRub: number) => string {
	if (formatAmount) {
		return (priceRub: number) => formatAmount(rublesToKopecks(priceRub));
	}
	const resolvedCurrency: WorldCurrencyCode =
		currencyCode ?? UI_LOCALE_METADATA[locale].defaultCurrency;
	return (priceRub: number) =>
		formatMinorMoney(rublesToKopecks(priceRub), {
			currencyCode: resolvedCurrency,
			locale,
		});
}

export function buildInvoicePrintHtml(
	inv: BillingInvoice,
	clinicLegalName = "",
	options?: InvoicePrintOptions,
): string {
	const locale: SupportedUiLocale = options?.locale ?? "ru-RU";
	const direction: "ltr" | "rtl" =
		options?.direction ?? (locale === "ar-AE" ? "rtl" : "ltr");
	const translateFn = options?.translatePatient ?? defaultClinicI18nStore.tPatient;
	const headingCopy = INVOICE_HEADING_BY_LOCALE[locale];
	const formatRub = resolveBillingAmountFormatter(locale, options?.currencyCode, options?.formatAmount);

	const patientLabel = resolvePrintI18nText(translateFn, "print.patientLabel", "Плательщик");
	const doctorLabel = resolvePrintI18nText(translateFn, "print.doctorLabel", "Лечащий врач");
	const dateLabel = resolvePrintI18nText(translateFn, "print.dateLabel", "Дата");
	const colIndex = resolvePrintI18nText(translateFn, "print.colIndex", "№");
	const colProcedure = resolvePrintI18nText(
		translateFn,
		"print.colProcedure",
		"Наименование медицинской услуги",
	);
	const colQty = resolvePrintI18nText(translateFn, "print.colQty", "Кол-во");
	const colCost = resolvePrintI18nText(translateFn, "print.colCost", "Сумма");
	const stampShort = resolvePrintI18nText(translateFn, "print.stampShort", "М.П.");
	const alignStart = direction === "rtl" ? "right" : "left";
	const alignEnd = direction === "rtl" ? "left" : "right";

	return `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}" dir="${direction}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(headingCopy.invoiceHeading)} ${escapeHtml(inv.number)}</title>
<style>
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 40px; color: #0f172a; direction: ${direction}; }
.header { border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 24px; }
h1 { margin: 0 0 8px 0; font-size: 20px; font-weight: 800; }
.clinic { font-size: 13px; color: #475569; }
.patient { margin: 16px 0; font-size: 14px; }
table { width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13px; }
th, td { padding: 10px 12px; border-bottom: 1px solid #e2e8f0; text-align: ${alignStart}; }
th { background: #f8fafc; font-weight: 700; }
.total { text-align: ${alignEnd}; font-size: 16px; font-weight: 800; margin-top: 20px; }
.footer { margin-top: 40px; font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 16px; display: flex; justify-content: space-between; }
</style>
</head>
<body>
<div class="header">
  <h1>${escapeHtml(headingCopy.invoiceHeading)} № ${escapeHtml(inv.number)}</h1>
  <div class="clinic">${escapeHtml(clinicLegalName)}</div>
</div>
<div class="patient">
  <div><strong>${escapeHtml(patientLabel)}:</strong> ${escapeHtml(inv.patientName)}</div>
  <div><strong>${escapeHtml(doctorLabel)}:</strong> ${escapeHtml(inv.doctorName)}</div>
  <div><strong>${escapeHtml(dateLabel)}:</strong> ${escapeHtml(inv.date)}</div>
</div>
<table>
  <thead>
    <tr><th>${escapeHtml(colIndex)}</th><th>${escapeHtml(headingCopy.serviceCodeCol)}</th><th>${escapeHtml(colProcedure)}</th><th>${escapeHtml(colQty)}</th><th>${escapeHtml(colCost)}</th></tr>
  </thead>
  <tbody>
    ${inv.items
		.map(
			(it, idx) =>
				`<tr><td>${idx + 1}</td><td>${escapeHtml(it.code || "—")}</td><td>${escapeHtml(it.name)}</td><td>${it.quantity}</td><td>${escapeHtml(formatRub(it.priceRub))}</td></tr>`,
		)
		.join("")}
  </tbody>
</table>
<div class="total">${escapeHtml(headingCopy.totalDueLabel)}: ${inv.status === "warranty_100" ? `${escapeHtml(formatRub(0))} (${escapeHtml(headingCopy.warrantyFreeNote)})` : escapeHtml(formatRub(inv.totalAmountRub))}</div>
<div class="footer">
  <div>${escapeHtml(doctorLabel)}: ________________ / ${escapeHtml(inv.doctorName)} /</div>
  <div>${escapeHtml(stampShort)}</div>
</div>
</body>
</html>`;
}

export function buildActPrintHtml(
	inv: BillingInvoice,
	clinicLegalName = "",
	options?: InvoicePrintOptions,
): { readonly actNumber: string; readonly html: string } {
	const actNumber = `АКТ-${inv.number.replace(/\D/g, "") || Date.now().toString().slice(-6)}`;
	const locale: SupportedUiLocale = options?.locale ?? "ru-RU";
	const direction: "ltr" | "rtl" =
		options?.direction ?? (locale === "ar-AE" ? "rtl" : "ltr");
	const translateFn = options?.translatePatient ?? defaultClinicI18nStore.tPatient;
	const headingCopy = INVOICE_HEADING_BY_LOCALE[locale];
	const formatRub = resolveBillingAmountFormatter(locale, options?.currencyCode, options?.formatAmount);

	const patientLabel = resolvePrintI18nText(translateFn, "print.patientLabel", "Заказчик (Пациент)");
	const executorLabel = resolvePrintI18nText(translateFn, "print.executorLabel", "Исполнитель (Врач)");
	const dateLabel = resolvePrintI18nText(translateFn, "print.dateLabel", "Дата выполнения");
	const colIndex = resolvePrintI18nText(translateFn, "print.colIndex", "№");
	const colProcedure = resolvePrintI18nText(
		translateFn,
		"print.colProcedure",
		"Наименование стоматологической услуги",
	);
	const colQty = resolvePrintI18nText(translateFn, "print.colQty", "Кол-во");
	const colCost = resolvePrintI18nText(translateFn, "print.colCost", "Сумма");
	const alignStart = direction === "rtl" ? "right" : "left";
	const alignEnd = direction === "rtl" ? "left" : "right";

	const html = `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}" dir="${direction}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(headingCopy.actHeading)} ${escapeHtml(actNumber)}</title>
<style>
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 40px; color: #0f172a; direction: ${direction}; }
.header { border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 24px; }
h1 { margin: 0 0 8px 0; font-size: 20px; font-weight: 800; }
.clinic { font-size: 13px; color: #475569; }
.patient { margin: 16px 0; font-size: 14px; }
table { width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13px; }
th, td { padding: 10px 12px; border-bottom: 1px solid #e2e8f0; text-align: ${alignStart}; }
th { background: #f8fafc; font-weight: 700; }
.total { text-align: ${alignEnd}; font-size: 16px; font-weight: 800; margin-top: 20px; }
.footer { margin-top: 40px; font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 16px; display: flex; justify-content: space-between; }
</style>
</head>
<body>
<div class="header">
  <h1>${escapeHtml(headingCopy.actHeading)} № ${escapeHtml(actNumber)}</h1>
  <div class="clinic">${escapeHtml(clinicLegalName)}</div>
</div>
<div class="patient">
  <div><strong>${escapeHtml(patientLabel)}:</strong> ${escapeHtml(inv.patientName)}</div>
  <div><strong>${escapeHtml(executorLabel)}:</strong> ${escapeHtml(inv.doctorName)}</div>
  <div><strong>${escapeHtml(dateLabel)}:</strong> ${escapeHtml(inv.date)}</div>
</div>
<table>
  <thead>
    <tr><th>${escapeHtml(colIndex)}</th><th>${escapeHtml(headingCopy.serviceCodeCol)}</th><th>${escapeHtml(colProcedure)}</th><th>${escapeHtml(colQty)}</th><th>${escapeHtml(colCost)}</th></tr>
  </thead>
  <tbody>
    ${inv.items
		.map(
			(it, idx) =>
				`<tr><td>${idx + 1}</td><td>${escapeHtml(it.code || "—")}</td><td>${escapeHtml(it.name)}</td><td>${it.quantity}</td><td>${escapeHtml(formatRub(it.priceRub))}</td></tr>`,
		)
		.join("")}
  </tbody>
</table>
<div class="total">${escapeHtml(headingCopy.actTotalLabel)}: ${inv.status === "warranty_100" ? `${escapeHtml(formatRub(0))} (${escapeHtml(headingCopy.warrantyFreeNote)})` : escapeHtml(formatRub(inv.totalAmountRub))}</div>
<div class="footer">
  <div>${escapeHtml(patientLabel)}: ________________ / ${escapeHtml(inv.patientName)} /</div>
  <div>${escapeHtml(executorLabel)}: ________________ / ${escapeHtml(inv.doctorName)} /</div>
</div>
</body>
</html>`;
	return { actNumber, html };
}

/**
 * Fast Print Invoice
 */
export const handlePrintInvoice = (
	inv: BillingInvoice,
	clinicLegalName = "",
	options?: InvoicePrintOptions,
) => {
	const html = buildInvoicePrintHtml(inv, clinicLegalName, options);

	void hardwarePrinter
		.printHtmlWithPopupFallback(html, {
			title: `Счет № ${inv.number}`,
			downloadFilename: `Schet_${inv.number}.html`,
		})
		.then(() => {
			showToast(`Счет ${inv.number} отправлен на печать`, "info");
		})
		.catch((printErr: unknown) => {
			clientLogger.error("[handlePrintInvoice] Ошибка отправки счета на принтер", printErr, { module: "Billing" });
			showToast("Не удалось отправить счёт на принтер — проверьте подключение и повторите", "error");
		});
};

/**
 * Fast Print Act
 */
export const handlePrintAct = (
	inv: BillingInvoice,
	clinicLegalName = "",
	options?: InvoicePrintOptions,
) => {
	const { actNumber, html } = buildActPrintHtml(inv, clinicLegalName, options);

	void hardwarePrinter
		.printHtmlWithPopupFallback(html, {
			title: `Акт № ${actNumber}`,
			downloadFilename: `Akt_${actNumber}.html`,
		})
		.then(() => {
			showToast(`Акт по счету ${inv.number} отправлен на печать`, "info");
		})
		.catch((printErr: unknown) => {
			clientLogger.error("[handlePrintAct] Ошибка отправки акта на принтер", printErr, { module: "Billing" });
			showToast("Не удалось отправить акт на принтер — проверьте подключение и повторите", "error");
		});
};
