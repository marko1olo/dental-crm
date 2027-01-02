import {
	escapeHtml,
	formatMinorMoney,
	rublesToKopecks,
	type WorldCurrencyCode,
} from "@dental/shared";
import { getCurrencySpec } from "@dental/shared/intl";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz } from "@dental/shared/time/clinicTime";
import type { DoctorShiftStats } from "./controlBarModules/shiftControlBarTypes";
import type { DoctorShiftCompensationModel } from "./doctorShiftClose/doctorShiftCloseTypes";

export interface DoctorShiftStatementHtmlParams {
	doctorFullName: string;
	doctorSpecialtyRu: string;
	clinicName: string;
	todayLabel: string;
	shiftStats: DoctorShiftStats;
	cashRub: number;
	cardRub: number;
	sbpRub: number;
	depositRub: number;
	effectiveTotalCashRub: number;
	emrSigned: number;
	countedCashRub: number;
	cashDifferenceRub: number;
	isCashBalanced: boolean;
	cashboxName: string;
	fiscalDocNumber: string;
	fiscalDocumentNumber?: string | null | undefined;
	fiscalSign?: string | null | undefined;
	fiscalDriveNumber?: string | null | undefined;
	compensationModel: DoctorShiftCompensationModel;
	calculatedPayoutRub: number;
	labDeductionsRub: number;
	fixedRentRub?: number | undefined;
	baseSalaryRub?: number | undefined;
	commissionPct?: number | null | undefined;
	currencyCode?: WorldCurrencyCode | string | undefined;
	locale?: string | undefined;
	clinicTimezone?: string | undefined;
}

export function renderDoctorShiftStatementHtml(params: DoctorShiftStatementHtmlParams): string {
	const {
		doctorFullName, doctorSpecialtyRu, clinicName, todayLabel, shiftStats,
		cashRub, cardRub, sbpRub, depositRub, effectiveTotalCashRub, emrSigned,
		countedCashRub, cashDifferenceRub, isCashBalanced, cashboxName, fiscalDocNumber,
		fiscalDocumentNumber, fiscalSign, fiscalDriveNumber,
		compensationModel, calculatedPayoutRub, labDeductionsRub, fixedRentRub = 0, baseSalaryRub = 0,
		commissionPct, currencyCode = "RUB", locale, clinicTimezone,
	} = params;
	const resolvedCurrencySpec = getCurrencySpec(currencyCode);
	const resolvedLocale = locale?.trim() || resolvedCurrencySpec.defaultLocale;
	const resolvedLang = resolvedLocale.split("-")[0] || "ru";
	const resolvedDateLabel =
		todayLabel.trim() ||
		formatInClinicTz(new Date(), clinicTimezone?.trim() || DEFAULT_CLINIC_TIMEZONE, "DD.MM.YYYY");
	const effectiveCommissionPct =
		commissionPct === undefined ? shiftStats.doctorCommissionPct : commissionPct;
	const commissionLabel =
		typeof effectiveCommissionPct === "number" && Number.isFinite(effectiveCommissionPct)
			? `${escapeHtml(effectiveCommissionPct)}%`
			: "Ставка не задана";

	const safeDoctorFullName = escapeHtml(doctorFullName);
	const safeDoctorSpecialtyRu = escapeHtml(doctorSpecialtyRu);
	const safeClinicName = escapeHtml(clinicName);
	const safeTodayLabel = escapeHtml(resolvedDateLabel);
	const safeCashboxName = escapeHtml(cashboxName);
	const safeFiscalDocNumber = escapeHtml(fiscalDocNumber);

	const fiscalParts: string[] = [];
	if (fiscalDocumentNumber?.trim()) {
		fiscalParts.push(`ФД: ${escapeHtml(fiscalDocumentNumber.trim())}`);
	}
	if (fiscalSign?.trim()) {
		fiscalParts.push(`ФПД: ${escapeHtml(fiscalSign.trim())}`);
	}
	if (fiscalDriveNumber?.trim()) {
		fiscalParts.push(`ФН: ${escapeHtml(fiscalDriveNumber.trim())}`);
	}
	const fiscalDetailsText =
		fiscalParts.length > 0 ? fiscalParts.join(" • ") : "Фискальный документ не привязан";

	const modelLabel = compensationModel === "chair_rental" ? "Аренда кресла (фиксированная плата)"
		: compensationModel === "salary_plus_bonus" ? "Оклад за смену + % от услуг"
		: "Сдельщина (% от услуг за вычетом ЗТЛ)";

	const fmtMoney = (value: number): string => {
		const minor = rublesToKopecks(value);
		const formatted = formatMinorMoney(minor, {
			currencyCode: resolvedCurrencySpec.code,
			locale: resolvedLocale,
			displayFractionDigits: minor % 100 === 0 ? 0 : resolvedCurrencySpec.defaultDisplayFractionDigits,
		}).replace(/\u202f/g, "\u00a0");
		return escapeHtml(formatted);
	};
	const fmtSignedMoney = (value: number, prefix: "+" | "-"): string =>
		value > 0 ? `${prefix}${fmtMoney(value)}` : fmtMoney(0);
	const currencyHeader = escapeHtml(resolvedCurrencySpec.symbol || resolvedCurrencySpec.code);

	return `<!DOCTYPE html><html lang="${escapeHtml(resolvedLang)}"><head><meta charset="utf-8"><title>Сводка смены — ${safeDoctorFullName}</title>
<style>
@page { size: A4; margin: 15mm; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 11pt; color: #111827; margin: 0; padding: 10px; }
.header { text-align: center; border-bottom: 2px solid #0f766e; padding-bottom: 8px; margin-bottom: 16px; }
.header h1 { font-size: 15pt; margin: 0 0 4px 0; color: #0b1110; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 16px; background: #f8fafc; padding: 10px; border-radius: 6px; font-size: 10pt; }
.table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
.table th, .table td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
.table th { background: #f1f5f9; font-weight: 600; font-size: 9pt; }
.table td.num { text-align: right; }
.total-box { background: #f0fdfa; border: 1px solid #99f6e4; padding: 12px; border-radius: 6px; margin-bottom: 20px; }
.total-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 11pt; }
.total-row.highlight { font-size: 13pt; font-weight: bold; border-top: 1px solid #0f766e; padding-top: 6px; color: #0f766e; }
.signatures { display: flex; justify-content: space-between; margin-top: 40px; font-size: 10pt; }
.signature-line { width: 200px; border-bottom: 1px solid #475569; margin-top: 25px; }
</style></head><body>
<div class="header"><h1>СВОДКА СМЕНЫ ВРАЧА-СТОМАТОЛОГА</h1><p>${safeClinicName ? `${safeClinicName} • ` : ""}Итоговый расчёт дня и сданной выручки</p></div>
<div class="grid"><div><strong>Врач:</strong> ${safeDoctorFullName}</div><div><strong>Дата смены:</strong> ${safeTodayLabel}</div>${safeDoctorSpecialtyRu ? `<div><strong>Специальность:</strong> ${safeDoctorSpecialtyRu}</div>` : ""}<div><strong>Статус:</strong> Смена закрыта</div></div>
<h3>1. Приём пациентов</h3>
<table class="table"><thead><tr><th>Показатель</th><th style="width: 140px; text-align: right;">Значение</th></tr></thead><tbody>
<tr><td>Всего запланировано визитов</td><td class="num">${escapeHtml(shiftStats.totalAppointments)}</td></tr>
<tr><td>Принято и завершено</td><td class="num">${escapeHtml(shiftStats.completedCount)}</td></tr>
<tr><td>Пациентов в кресле на момент закрытия</td><td class="num">${escapeHtml(shiftStats.inProgressCount)}</td></tr>
<tr><td>Подписано медкарт</td><td class="num">${escapeHtml(emrSigned)}</td></tr>
</tbody></table>
<h3>2. Сданная выручка и касса по видам оплат</h3>
<table class="table"><thead><tr><th>Вид оплаты</th><th style="width: 140px; text-align: right;">Сумма (${currencyHeader})</th></tr></thead><tbody>
<tr><td>Наличные денежные средства</td><td class="num">${fmtMoney(cashRub)}</td></tr>
<tr><td>Банковские карты (POS-терминал / Эквайринг)</td><td class="num">${fmtMoney(cardRub)}</td></tr>
<tr><td>Система быстрых платежей (СБП QR)</td><td class="num">${fmtMoney(sbpRub)}</td></tr>
<tr><td>Списание с лицевых депозитов пациентов</td><td class="num">${fmtMoney(depositRub)}</td></tr>
<tr style="background: #f8fafc; font-weight: bold;"><td>Итого сданная касса:</td><td class="num">${fmtMoney(effectiveTotalCashRub)}</td></tr>
</tbody></table>
<h3>3. Сверка кассы и фискальные реквизиты</h3>
<table class="table"><thead><tr><th>Реквизит / Параметр</th><th style="width: 220px; text-align: right;">Значение</th></tr></thead><tbody>
<tr><td>Кассовый аппарат (ККТ)</td><td class="num">${safeCashboxName || "—"}</td></tr>
<tr><td>Фискальный Z-отчёт с гашением</td><td class="num">${safeFiscalDocNumber}</td></tr>
<tr><td>Реквизиты фискализации</td><td class="num">${fiscalDetailsText}</td></tr>
<tr><td>Учётный остаток наличных (по чекам)</td><td class="num">${fmtMoney(cashRub)}</td></tr>
<tr><td>Фактический остаток наличных (в ящике)</td><td class="num">${fmtMoney(countedCashRub)}</td></tr>
<tr style="background: #f8fafc; font-weight: bold;"><td>Расхождение кассы:</td><td class="num" style="color: ${isCashBalanced ? "#15803d" : "#b91c1c"};">${fmtMoney(cashDifferenceRub)} (${isCashBalanced ? "Сверено без расхождений" : "Расхождение"})</td></tr>
</tbody></table>
<h3>4. Расчёт заработка врача за смену</h3>
<div class="total-box">
<div class="total-row"><span>Модель расчёта:</span><strong>${escapeHtml(modelLabel)}</strong></div>
${compensationModel !== "chair_rental" ? `<div class="total-row"><span>Ставка врача:</span><strong>${commissionLabel}</strong></div>` : ""}
<div class="total-row"><span>Общая выручка от услуг за смену:</span><strong>${fmtMoney(shiftStats.totalRevenueRub)}</strong></div>
${labDeductionsRub > 0 ? `<div class="total-row"><span>Вычет зуботехнической лаборатории (ЗТЛ):</span><span>${fmtSignedMoney(labDeductionsRub, "-")}</span></div>` : ""}
${compensationModel === "chair_rental" ? `<div class="total-row"><span>Фиксированная аренда смены кресла:</span><span>${fmtSignedMoney(fixedRentRub, "-")}</span></div>` : ""}
${compensationModel === "salary_plus_bonus" ? `<div class="total-row"><span>Фиксированный оклад за выход:</span><span>${fmtSignedMoney(baseSalaryRub, "+")}</span></div>` : ""}
<div class="total-row highlight"><span>ИТОГОВЫЙ ЗАРАБОТОК ВРАЧА ЗА СМЕНУ:</span><span>${fmtMoney(calculatedPayoutRub)}</span></div>
</div>
<div class="signatures"><div><div>Смену сдал (врач):</div><div class="signature-line"></div></div><div><div>Смену принял (администратор / кассир):</div><div class="signature-line"></div></div></div>
</body></html>`;
}
