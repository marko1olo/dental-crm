/**
 * apps/web/src/components/documents/studio/generateA4PrintHtml.ts
 *
 * Генератор профессионального HTML-документа формата А4 для прямой печати через iframe/диалог (Мандат 8e).
 * Чистая типографика, строгая сетка и нулевой визуальный шум.
 */
import { escapeHtml } from "@dental/shared";
import type { IcuParams } from "@dental/shared/intl";
import { defaultClinicI18nStore } from "../../../i18n/i18nStore.js";
import type { I18nKey, SupportedUiLocale } from "../../../i18n/types.js";
import {
	buildLocalizedA4DocumentBodyLines,
	resolvePrintI18nText,
} from "../../print/printLocaleHelper.js";
import { formatKopecksToRubles, type PatientRequisites } from "../../consents/consentCatalogData";

export interface GenerateA4PrintHtmlOptions {
	readonly clinic: {
		readonly name: string;
		readonly inn: string;
		readonly license: string;
		readonly address: string;
		readonly phone: string;
	};
	readonly patient: PatientRequisites;
	readonly doctorFullName: string;
	readonly currentDate: string;
	readonly totalAmountKopecks: number;
	readonly documentText: string;
	readonly hasSigned?: boolean | undefined;
	readonly signedAtTimeStr?: string | null | undefined;
	readonly locale?: SupportedUiLocale | undefined;
	readonly direction?: "ltr" | "rtl" | undefined;
	readonly translatePatient?: ((key: I18nKey, params?: IcuParams) => string) | undefined;
	readonly formattedTotalAmount?: string | undefined;
}

export function generateA4PrintHtml(options: GenerateA4PrintHtmlOptions): string {
	const locale: SupportedUiLocale = options.locale ?? "ru-RU";
	const direction: "ltr" | "rtl" =
		options.direction ?? (locale === "ar-AE" ? "rtl" : "ltr");
	const translateFn =
		options.translatePatient ?? defaultClinicI18nStore.tPatient;
	const phonePrefix = resolvePrintI18nText(translateFn, "print.phoneShortLabel", "Тел.:");
	const licenseLabel = resolvePrintI18nText(translateFn, "print.licenseLabel", "Лицензия:");
	const dateLabel = resolvePrintI18nText(translateFn, "print.dateLabel", "Дата");
	const totalLabel = resolvePrintI18nText(translateFn, "print.totalAmountLabel", "Сумма");
	const executorLabel = resolvePrintI18nText(translateFn, "print.executorLabel", "Исполнитель");
	const patientLabel = resolvePrintI18nText(translateFn, "print.patientLabel", "Пациент");
	const signaturePlaceholder = resolvePrintI18nText(
		translateFn,
		"print.signaturePlaceholder",
		"Подпись: ______________________",
	);
	const stampShort = resolvePrintI18nText(translateFn, "print.stampShort", "М.П.");
	const signedByPatientLabel = resolvePrintI18nText(
		translateFn,
		"print.signedByPatient",
		"Подписано пациентом",
	);
	const titleFallback = resolvePrintI18nText(
		translateFn,
		"print.documentTitleFallback",
		"Документ",
	);

	const localizedLines =
		locale !== "ru-RU"
			? buildLocalizedA4DocumentBodyLines(translateFn, locale, options.documentText, {
					clinicName: options.clinic.name,
					patientName: options.patient.fullName,
					birthDate: options.patient.birthDate,
					doctorName: options.doctorFullName,
				})
			: null;
	const renderedBody = localizedLines ? localizedLines.join("\n") : options.documentText;

	const clinicContactsLine = [
		options.clinic.address.trim(),
		options.clinic.phone.trim() ? `${phonePrefix} ${options.clinic.phone.trim()}` : "",
	]
		.filter(Boolean)
		.join(" · ");
	const clinicLicenseLine = options.clinic.license.trim();
	const formattedAmount =
		options.formattedTotalAmount ?? formatKopecksToRubles(options.totalAmountKopecks);

	const clinicDisplayName = options.clinic.name.trim() || "«________________________________________»";
	const doctorDisplayName = options.doctorFullName.trim() || "______________________";
	const docTitleParts = [options.clinic.name.trim(), options.patient.fullName.trim() || titleFallback].filter(Boolean);

	return `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}" dir="${direction}">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(docTitleParts.join(" — "))}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm 12mm 15mm 14mm; }
    html, body { background: #ffffff !important; color: #000000 !important; color-scheme: light !important; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.6; color: #000000; margin: 0; padding: 24px; direction: ${direction}; }
    .sheet-header { display: flex; justify-content: space-between; gap: 12px; border-bottom: 2px solid #000000; padding-bottom: 14px; margin-bottom: 20px; break-inside: avoid; }
    .clinic-title { font-size: 16px; font-weight: 700; color: #000000; }
    .clinic-sub { font-size: 11px; color: #334155; margin-top: 3px; }
    .date-badge { text-align: ${direction === "rtl" ? "left" : "right"}; font-size: 12px; white-space: nowrap; flex-shrink: 0; color: #000000; }
    .total-cost { font-weight: 600; color: #000000; margin-top: 4px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .doc-content { white-space: pre-wrap; word-break: break-word; font-size: 13px; line-height: 1.65; margin: 24px 0; min-height: 420px; color: #000000; }
    table { width: 100%; border-collapse: collapse; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    .sheet-footer { margin-top: 36px; padding-top: 16px; border-top: 1px solid #000000; display: flex; justify-content: space-between; font-size: 12px; break-inside: avoid; page-break-inside: avoid; }
    .sig-block { max-width: 45%; break-inside: avoid; page-break-inside: avoid; }
    @media print {
      body { padding: 0; background: #ffffff !important; color: #000000 !important; }
    }
  </style>
</head>
<body>
  <div class="sheet-header">
    <div>
      <div class="clinic-title">${escapeHtml(clinicDisplayName)}</div>
      ${clinicContactsLine ? `<div class="clinic-sub">${escapeHtml(clinicContactsLine)}</div>` : ""}
      ${clinicLicenseLine ? `<div class="clinic-sub">${escapeHtml(licenseLabel)} ${escapeHtml(clinicLicenseLine)}</div>` : ""}
    </div>
    <div class="date-badge">
      <div>${escapeHtml(dateLabel)}: ${escapeHtml(options.currentDate)}</div>
      <div class="total-cost">${escapeHtml(totalLabel)}: ${escapeHtml(formattedAmount)}</div>
    </div>
  </div>
  <div class="doc-content">${escapeHtml(renderedBody)}</div>
  <div class="sheet-footer">
    <div class="sig-block">
      <div style="font-weight: 600;">${escapeHtml(executorLabel)}:</div>
      <div>${escapeHtml(doctorDisplayName)}</div>
      <div style="margin-top: 18px; color: #64748b;">${escapeHtml(signaturePlaceholder)} ${escapeHtml(stampShort)}</div>
    </div>
    <div class="sig-block" style="text-align: ${direction === "rtl" ? "left" : "right"};">
      <div style="font-weight: 600;">${escapeHtml(patientLabel)}:</div>
      <div>${escapeHtml(options.patient.fullName || "______________________")}</div>
      <div style="margin-top: 18px; color: #64748b;">
        ${options.hasSigned ? `${escapeHtml(signedByPatientLabel)}${options.signedAtTimeStr ? ` (${escapeHtml(options.signedAtTimeStr)}) ` : " "}[OK]` : escapeHtml(signaturePlaceholder)}
      </div>
    </div>
  </div>
</body>
</html>`;
}
