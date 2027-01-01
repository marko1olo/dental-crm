/**
 * apps/web/src/components/visit/visitBillingPrint.ts
 *
 * Printable estimate generator for chairside visit services.
 */

import { escapeHtml, getCurrencySpec, majorToMinorUnits, rublesToKopecks, type WorldCurrencyCode } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { activeStaffUiLocaleState } from "../../i18n/activeLocaleState.js";
import { formatMajorDisplayMoney, formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney.js";
import { getEffectiveClinicTimezoneFromStore } from "../../lib/effectiveClinicTimezone.js";
import { hardwarePrinter } from "../../services/hardware/HardwarePrinter.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { showToast } from "../GlobalToast.js";
import type { VisitBillingServiceItem, VisitBillingTotals } from "./visitBillingTypes.js";

export interface PrintVisitBillingEstimateParams {
	services: readonly VisitBillingServiceItem[];
	totals: VisitBillingTotals;
	clinicLegalName: string;
	patientName: string;
	doctorName: string;
	clinicTimezone?: string | null | undefined;
	referenceDate?: Date | string | number | undefined;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

function majorAmountToMinorBigInt(amount: number, currencyCode: WorldCurrencyCode): bigint {
	if (!Number.isFinite(amount)) return 0n;
	if (currencyCode === "RUB") {
		return BigInt(rublesToKopecks(amount));
	}
	const spec = getCurrencySpec(currencyCode);
	const fixed = amount.toFixed(spec.minorUnitDigits);
	const normalized =
		fixed === "-0" || fixed === "-0.0" || fixed === "-0.00" || fixed === "-0.000" ? "0" : fixed;
	return majorToMinorUnits(normalized, currencyCode);
}

function computeLineMinorUnits(unitMinor: bigint, quantity: number): bigint {
	if (!Number.isFinite(quantity) || quantity <= 0) return 0n;
	if (Number.isInteger(quantity)) {
		return unitMinor * BigInt(quantity);
	}
	return BigInt(Math.round(Number(unitMinor) * quantity));
}

export function printVisitBillingEstimate({
	services,
	totals,
	clinicLegalName,
	patientName,
	doctorName,
	clinicTimezone,
	referenceDate,
	currencyCode,
	locale,
}: PrintVisitBillingEstimateParams): void {
	const resolvedCurrency: WorldCurrencyCode =
		currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	const moneyOpts = {
		currencyCode: resolvedCurrency,
		locale: locale ?? (currencyCode ? undefined : activeStaffUiLocaleState.current),
		trimWholeFraction: true,
	};
	const zeroLabel = formatMinorDisplayMoney(0n, moneyOpts);
	const resolvedTz = getEffectiveClinicTimezoneFromStore({ explicitTimezone: clinicTimezone });
	const rawRefDate = referenceDate !== undefined ? new Date(referenceDate) : new Date();
	const safeRefDate = Number.isNaN(rawRefDate.getTime()) ? new Date() : rawRefDate;
	const estimateDateStr = formatInClinicTz(safeRefDate, resolvedTz, "DD.MM.YYYY");
	const printRows = services
		.map((s, idx) => {
			const unitMinor = majorAmountToMinorBigInt(s.unitPriceRub, resolvedCurrency);
			const lineMinor = computeLineMinorUnits(unitMinor, s.quantity);
			const unitPriceLabel = formatMinorDisplayMoney(unitMinor, moneyOpts);
			const lineTotalLabel = s.isWarranty ? zeroLabel : formatMinorDisplayMoney(lineMinor, moneyOpts);
			return `<tr>
				<td style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0;">${idx + 1}</td>
				<td style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(s.code804n)}</td>
				<td style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0;">
					${s.toothCode ? `<span style="font-weight: 600; color: #4338ca;">[${s.toothCode.includes(",") ? `Зубы ${escapeHtml(s.toothCode)}` : `Зуб ${escapeHtml(s.toothCode)}`}]</span> ` : ""}${escapeHtml(s.title)}
					${s.isWarranty ? '<span style="color: #15803d; font-weight: bold;"> [Гарантия 100%]</span>' : ""}
				</td>
				<td style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0; text-align: center;">${escapeHtml(s.quantity)}</td>
				<td class="dente-money" style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0; text-align: right;">${escapeHtml(unitPriceLabel)}</td>
				<td class="dente-money" style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: bold;">
					${escapeHtml(lineTotalLabel)}
				</td>
			</tr>`;
		})
		.join("");

	const html = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Смета оказанных стоматологических услуг</title>
<style>
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 40px; color: #0f172a; }
.header { border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 24px; }
h1 { margin: 0 0 8px 0; font-size: 20px; font-weight: 800; }
.clinic { font-size: 13px; color: #475569; }
.patient { margin: 16px 0; font-size: 14px; }
table { width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13px; }
th { background: #f8fafc; font-weight: 700; padding: 10px 12px; border-bottom: 2px solid #cbd5e1; text-align: left; }
.dente-money { font-variant-numeric: tabular-nums; white-space: nowrap; }
.total-box { margin-top: 24px; text-align: right; font-size: 14px; }
.total-due { font-size: 18px; font-weight: 800; color: #0f172a; margin-top: 8px; }
</style>
</head>
<body>
<div class="header">
  <h1>СМЕТА ОКАЗАННЫХ СТОМАТОЛОГИЧЕСКИХ УСЛУГ</h1>
  <div class="clinic">${escapeHtml(clinicLegalName)} • Прейскурант услуг</div>
</div>
<div class="patient">
  <div><strong>Пациент:</strong> ${escapeHtml(patientName)}</div>
  <div><strong>Лечащий врач:</strong> ${escapeHtml(doctorName)}</div>
  <div><strong>Дата:</strong> ${escapeHtml(estimateDateStr)}</div>
</div>
<table>
  <thead>
    <tr>
      <th>№</th>
      <th>Код услуги</th>
      <th>Наименование услуги</th>
      <th style="text-align: center;">Кол-во</th>
      <th style="text-align: right;">Цена</th>
      <th style="text-align: right;">Сумма</th>
    </tr>
  </thead>
  <tbody>
    ${printRows}
  </tbody>
</table>
<div class="total-box">
  <div>Сумма по прейскуранту: <strong class="dente-money">${escapeHtml(formatMajorDisplayMoney(totals.rawTotalRub, moneyOpts))}</strong></div>
  ${totals.discountRub > 0 ? `<div style="color: #b45309;">Скидка врача: <strong class="dente-money">−${escapeHtml(formatMajorDisplayMoney(totals.discountRub, moneyOpts))} (${escapeHtml(totals.effectiveDiscountPercent)}%)</strong></div>` : ""}
  <div class="total-due dente-money">Итого к оплате: ${totals.isWarranty100 ? `${escapeHtml(zeroLabel)} (Скидка 100% — Гарантийный приём)` : escapeHtml(formatMajorDisplayMoney(totals.totalDueRub, moneyOpts))}</div>
</div>
</body>
</html>`;

	void hardwarePrinter.printHtmlWithPopupFallback(html, {
		title: "Смета услуг визита",
		downloadFilename: `Smeta_${Date.now()}.html`,
	}).then(() => {
		showToast("Смета отправлена на печать", "success", 2000);
	}).catch((err: unknown) => {
		// S23-11: не проглатываем err — эталон обработки: DentePrintEngine.ts.
		const error = err instanceof Error ? err : new Error(String(err));
		clientLogger.error("[visitBillingPrint] Failed to print visit billing estimate:", error);
		showToast("Ошибка отправки сметы на печать", "error", 2500);
	});
}
