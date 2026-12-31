import { escapeXml } from "./escapeXml";
import type { DoctorPayrollResult, DoctorCompletedServiceItem } from "@dental/shared/payroll";
import { formatKopecksToRublesDisplay, percentageOfKopecks, toExactKopecks } from "@dental/shared";
import { renderDoctorPayslipServicesTableHtml } from "./doctorPayslipHtmlServices";

function formatSignedPayslipMoney(kopecks: number): string {
	if (kopecks > 0) return `-${formatKopecksToRublesDisplay(kopecks)}`;
	return formatKopecksToRublesDisplay(kopecks);
}

export function generateDoctorPayslipHtml(
	payrollResult: DoctorPayrollResult,
	clinicName: string = "",
	services?: readonly DoctorCompletedServiceItem[],
	options?: {
		readonly commissionRateMissing?: boolean | undefined;
		readonly clinicTimezone?: string | null | undefined;
	},
): string {
	const commissionRateMissing = Boolean(options?.commissionRateMissing);
	const grossRub = formatKopecksToRublesDisplay(payrollResult.totalGrossRevenueKop);
	const labDisplay = formatSignedPayslipMoney(payrollResult.totalLabDeductionsKop);
	const matDisplay = formatSignedPayslipMoney(payrollResult.totalMaterialDeductionsKop);
	const netBaseRub = formatKopecksToRublesDisplay(payrollResult.totalNetBaseKop);
	const baseCommRub = formatKopecksToRublesDisplay(payrollResult.earnedBaseCommissionKop);
	const baseCommDisplay = commissionRateMissing ? "ставка не задана" : baseCommRub;
	const retailRub = formatKopecksToRublesDisplay(payrollResult.earnedRetailCommissionKop);
	const kpiRub = formatKopecksToRublesDisplay(payrollResult.kpiBonusEarnedKop);
	const grossPayoutRub = formatKopecksToRublesDisplay(payrollResult.grossPayoutBeforeTaxKop);
	const effectiveNdflKop = payrollResult.ndflTaxKop ?? payrollResult.ndfl13TaxKop;
	const ndflDisplay = formatSignedPayslipMoney(effectiveNdflKop);
	const netToDocRub = formatKopecksToRublesDisplay(payrollResult.netPayoutToDoctorKop);
	const netToDocDisplay = commissionRateMissing && payrollResult.netPayoutToDoctorKop === 0 ? "не рассчитано (ставка не задана)" : netToDocRub;
	const isSelfEmployed = payrollResult.taxRegime === "self_employed" || effectiveNdflKop === 0;
	const taxTitle = isSelfEmployed
		? "НДФЛ (ИП / Самозанятый, налог уплачивается врачом самостоятельно):"
		: payrollResult.isProgressiveTaxApplied
			? "Удержан НДФЛ (прогрессивная шкала, ст. 224, п. 6 ст. 225 НК РФ):"
			: "Удержан НДФЛ 13% (п. 6 ст. 225 НК РФ):";

	const overheadHtml = (payrollResult.overheadConsumablesCoveredKop && payrollResult.overheadConsumablesCoveredKop > 0)
		? `<div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 8px 12px; margin-bottom: 16px; font-size: 9.5pt; color: #1e40af;"><strong>Расходные материалы:</strong> Общеклинические расходные материалы на сумму <strong>${formatKopecksToRublesDisplay(payrollResult.overheadConsumablesCoveredKop)}</strong> оплачены клиникой и не удерживаются из зарплаты врача.</div>`
		: "";

	const isChairRental = payrollResult.payoutModel === "chair_rental";
	const chairRentalRow = (isChairRental && (payrollResult.chairRentalKop ?? 0) > 0)
		? `<tr><td>Аренда стоматологического кресла (соло-врач)</td><td class="num" style="color: #b91c1c;">${formatSignedPayslipMoney(payrollResult.chairRentalKop ?? 0)}</td></tr>`
		: "";

	const advanceRows = (payrollResult.advancePayoutKop && payrollResult.advancePayoutKop > 0)
		? `<div class="summary-row" style="color: #64748b;"><span>Выплаченный ранее аванс:</span><span>${formatSignedPayslipMoney(payrollResult.advancePayoutKop)}</span></div>
		<div class="summary-row total" style="color: #0f766e; font-size: 14pt;"><span>ОСТАТОК К ПЕРЕЧИСЛЕНИЮ:</span><span>${formatKopecksToRublesDisplay(payrollResult.mainPayoutKop ?? (payrollResult.netPayoutToDoctorKop - payrollResult.advancePayoutKop))}</span></div>`
		: "";

	const npd6Kop = payrollResult.npd6TaxKop ?? percentageOfKopecks(toExactKopecks(payrollResult.netPayoutToDoctorKop), 600);
	const npdRow = (isSelfEmployed && (payrollResult.npd6TaxKop || payrollResult.netPayoutToDoctorKop > 0))
		? `<div class="summary-row" style="color: #0284c7; font-size: 9.5pt;"><span>Налог на профессиональный доход (НПД 6%):</span><span>${formatKopecksToRublesDisplay(npd6Kop)} (чек «Мой налог»)</span></div>`
		: "";

	const servicesTableHtml = renderDoctorPayslipServicesTableHtml(payrollResult, services, options?.clinicTimezone);

	const rateWarningHtml = commissionRateMissing
		? `<div style="background: #fffbeb; border: 1px solid #fcd34d; border-radius: 6px; padding: 8px 12px; margin-bottom: 16px; font-size: 9.5pt; color: #92400e;"><strong>Ставка не задана:</strong> процент вознаграждения врача не указан в профиле. Сдельное начисление не рассчитано — укажите ставку в разделе «Настройки → Персонал» и пересчитайте ведомость.</div>`
		: "";

	const trimmedClinicName = clinicName.trim();
	const payslipSubtitle = [
		"РАСЧЕТНЫЙ ЛИСТОК ЗА ПЕРИОД",
		trimmedClinicName ? escapeXml(trimmedClinicName) : "",
		"Ст. 136 ТК РФ",
	]
		.filter(Boolean)
		.join(" · ");

	return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Расчетный листок — ${escapeXml(payrollResult.doctorName)}</title>
	<style>
		@page { size: A4; margin: 15mm; } body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 11pt; color: #111827; margin: 0; padding: 10px; }
		.header { text-align: center; border-bottom: 2px solid #0f766e; padding-bottom: 8px; margin-bottom: 16px; }
		.header h1 { font-size: 16pt; margin: 0 0 4px 0; color: #111827; } .header p { font-size: 10pt; color: #475569; margin: 0; }
		.meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 16px; background: #f8fafc; padding: 10px; border-radius: 6px; font-size: 10pt; }
		.table { width: 100%; border-collapse: collapse; margin-bottom: 16px; } .table th, .table td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
		.table th { background: #f1f5f9; font-weight: 600; font-size: 9pt; } .table td.num { text-align: right; }
		.summary-box { background: #f0fdfa; border: 1px solid #99f6e4; padding: 12px; border-radius: 6px; margin-bottom: 20px; }
		.summary-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 10pt; }
		.summary-row.total { font-size: 13pt; font-weight: bold; border-top: 1px solid #0f766e; padding-top: 8px; color: #0f766e; }
		.signatures { display: flex; justify-content: space-between; margin-top: 40px; font-size: 10pt; }
		.signature-line { width: 200px; border-bottom: 1px solid #475569; margin-top: 25px; }
	</style></head><body>
	<div class="header"><h1>РАСЧЕТНЫЙ ЛИСТОК ВРАЧА</h1><p>${payslipSubtitle}</p></div>
	<div class="meta-grid">
		<div><strong>Сотрудник:</strong> ${escapeXml(payrollResult.doctorName)}</div><div><strong>Период:</strong> ${escapeXml(payrollResult.periodLabelRu)}</div>
		<div><strong>Специальность:</strong> ${escapeXml(payrollResult.specialtyTitleRu)}</div><div><strong>Модель:</strong> ${isChairRental ? "Аренда кресла (Соло)" : commissionRateMissing ? "Ставка не задана" : `Сдельная ставка ${payrollResult.baseCommissionPercent}%`}</div>
	</div>
	${rateWarningHtml}
	${overheadHtml}
	<table class="table"><thead><tr><th>Показатель начисления / удержания</th><th style="width: 140px; text-align: right;">Сумма (руб.)</th></tr></thead><tbody>
		<tr><td>Выручка от оказанных услуг (Gross)</td><td class="num">${grossRub}</td></tr>
		${chairRentalRow}
		<tr><td>Удержание: Зуботехническая лаборатория (ЗТЛ)</td><td class="num" style="color: #b91c1c;">${labDisplay}</td></tr>
		<tr><td>Удержание: Дорогостоящие расходные материалы</td><td class="num" style="color: #b91c1c;">${matDisplay}</td></tr>
		<tr style="background: #f8fafc; font-weight: 600;"><td>${isChairRental ? "Чистый доход соло-врача" : "Чистая сдельная база (Net Base)"}</td><td class="num">${netBaseRub}</td></tr>
		${!isChairRental ? `<tr><td>Начислено: Сдельная оплата (${commissionRateMissing ? "ставка не задана" : `${payrollResult.baseCommissionPercent}%`})</td><td class="num">${baseCommDisplay}</td></tr>` : ""}
		<tr><td>Начислено: Продажа средств гигиены (Retail)</td><td class="num">${retailRub}</td></tr>
		${!isChairRental ? `<tr><td>Премия: Выполнение нормативов KPI (${escapeXml(payrollResult.kpiTierBadgeRu)})</td><td class="num">${kpiRub}</td></tr>` : ""}
		${payrollResult.manualAdjustmentKop !== 0 ? `<tr><td>Корректировка / Аванс</td><td class="num">${formatKopecksToRublesDisplay(payrollResult.manualAdjustmentKop)}</td></tr>` : ""}
	</tbody></table>
	${servicesTableHtml}
	<div class="summary-box">
		<div class="summary-row"><span>Всего начислено (до налогообложения):</span><strong>${commissionRateMissing && payrollResult.grossPayoutBeforeTaxKop === 0 ? "не рассчитано" : grossPayoutRub}</strong></div>
		<div class="summary-row" style="color: #b91c1c;"><span>${taxTitle}</span><span>${ndflDisplay}</span></div>
		${npdRow}
		<div class="summary-row total"><span>Итого к выплате («на руки»):</span><span>${netToDocDisplay}</span></div>
		${advanceRows}
	</div>
	<div class="signatures">
		<div><div>Главный бухгалтер:</div><div class="signature-line"></div></div>
		<div><div>Руководитель клиники:</div><div class="signature-line"></div></div>
		<div><div>Врач-специалист:</div><div class="signature-line"></div></div>
	</div>
	<script>window.onload = function() { window.print(); };</script></body></html>`;
}
