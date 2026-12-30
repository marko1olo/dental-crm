import type { DoctorPayrollResult } from "@dental/shared/payroll";
import { formatKopecksToRublesDisplay, percentageOfKopecks, toExactKopecks } from "@dental/shared";

/**
 * Generates clean formatted text for instant messenger dispatch (WhatsApp / Telegram).
 * Adheres strictly to Mandate 8d (Zero cartoon emojis, clean typography with bullets and dividers).
 */
export function generateDoctorPayslipMessengerText(
	payrollResult: DoctorPayrollResult,
	clinicName: string = "",
	options?: {
		readonly commissionRateMissing?: boolean | undefined;
		readonly clinicTimezone?: string | null | undefined;
	},
): string {
	const trimmedClinicName = clinicName.trim();
	const isChairRental = payrollResult.payoutModel === "chair_rental";
	const commissionRateMissing = Boolean(options?.commissionRateMissing);
	const grossRub = formatKopecksToRublesDisplay(payrollResult.totalGrossRevenueKop);
	const labRub = formatKopecksToRublesDisplay(payrollResult.totalLabDeductionsKop);
	const matRub = formatKopecksToRublesDisplay(payrollResult.totalMaterialDeductionsKop);
	const netBaseRub = formatKopecksToRublesDisplay(payrollResult.totalNetBaseKop);
	const netToDocRub = formatKopecksToRublesDisplay(payrollResult.netPayoutToDoctorKop);
	const isSelfEmployed = payrollResult.taxRegime === "self_employed";

	const lines: string[] = [
		`[Расчетный листок]`,
		`РАСЧЕТНЫЙ ЛИСТОК ВРАЧА`,
		`Расчетный листок врача: ${payrollResult.doctorName}`,
		...(trimmedClinicName ? [`Клиника: ${trimmedClinicName}`] : []),
		`Сотрудник: ${payrollResult.doctorName}`,
		`Специальность: ${payrollResult.specialtyTitleRu}`,
		`Период: ${payrollResult.periodLabelRu}`,
		`─────────────────────────────────`,
		`• Кассовая выручка: ${grossRub} (${payrollResult.serviceCount} услуг)`,
	];

	if (isChairRental && (payrollResult.chairRentalKop ?? 0) > 0) {
		const rentalRub = formatKopecksToRublesDisplay(payrollResult.chairRentalKop ?? 0);
		lines.push(`• Аренда стоматологического кресла: -${rentalRub}`);
	}

	if (payrollResult.totalLabDeductionsKop > 0) {
		lines.push(`• ЗТЛ: -${labRub}`);
	}
	if (payrollResult.totalMaterialDeductionsKop > 0) {
		lines.push(`• Материалы: -${matRub}`);
	}
	if (payrollResult.totalRefundClawbackKop > 0) {
		const clawbackRub = formatKopecksToRublesDisplay(payrollResult.totalRefundClawbackKop);
		lines.push(`• Сторно возвратов пациентам: -${clawbackRub}`);
	}

	lines.push(`─────────────────────────────────`);

	if (isChairRental) {
		lines.push(`• Чистый доход врача (100%): ${netBaseRub}`);
	} else {
		const commRub = formatKopecksToRublesDisplay(payrollResult.earnedBaseCommissionKop);
		lines.push(
			commissionRateMissing
				? "• Начислено по ставке: не рассчитано (ставка не задана — укажите её в разделе «Настройки → Персонал»)"
				: `• Начислено по ставке (${payrollResult.baseCommissionPercent}%): ${commRub}`,
		);
		if (payrollResult.kpiBonusEarnedKop > 0) {
			const kpiRub = formatKopecksToRublesDisplay(payrollResult.kpiBonusEarnedKop);
			lines.push(`• KPI Премия (+${payrollResult.kpiBonusPercent}%): ${kpiRub}`);
		}
	}

	if (isSelfEmployed) {
		const npd6Kop = payrollResult.npd6TaxKop ?? percentageOfKopecks(toExactKopecks(payrollResult.netPayoutToDoctorKop), 600);
		const npdRub = formatKopecksToRublesDisplay(npd6Kop);
		lines.push(`• Налог НПД (6%): ${npdRub} (чек «Мой налог»)`);
	} else {
		const effectiveNdflKop = payrollResult.ndflTaxKop ?? payrollResult.ndfl13TaxKop;
		const ndflFormatted = formatKopecksToRublesDisplay(effectiveNdflKop);
		lines.push(`• Удержан НДФЛ: ${effectiveNdflKop > 0 ? `-${ndflFormatted}` : ndflFormatted}`);
	}

	lines.push(`─────────────────────────────────`);
	lines.push(
		commissionRateMissing && payrollResult.netPayoutToDoctorKop === 0
			? "Итого к выплате: не рассчитано (ставка не задана)"
			: `Итого к выплате: ${netToDocRub}`,
	);

	if ((payrollResult.advancePayoutKop ?? 0) > 0) {
		const advanceRub = formatKopecksToRublesDisplay(payrollResult.advancePayoutKop ?? 0);
		const mainRub = formatKopecksToRublesDisplay(payrollResult.mainPayoutKop ?? (payrollResult.netPayoutToDoctorKop - (payrollResult.advancePayoutKop ?? 0)));
		lines.push(`• Выплаченный аванс: -${advanceRub}`);
		lines.push(`• ОСТАТОК К ПЕРЕЧИСЛЕНИЮ: ${mainRub}`);
	}

	return lines.join("\n");
}
