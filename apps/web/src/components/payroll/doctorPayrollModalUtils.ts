import {
	generateDoctorPayslipA5Html,
	generateDoctorPayslipMessengerText,
	resolveConfiguredDoctorCommissionPercent,
	type DoctorPayrollCalculation,
	type PayrollDoctorProfile,
	type DoctorPayrollSummary,
	type PayrollServiceOrder,
} from "./payrollCatalogData";
import { DentePrintEngine } from "../print/DentePrintEngine";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import {
	basisPointsFromPercent,
	computeEffectiveDoctorBaseAfterRefund,
	escapeCsvCell,
	formatKopecksToRubles,
	percentageOfKopecks,
	resolveIdentItemBasis,
	type CashAdvanceAllocationPolicy,
	type DoctorCompletedServiceItem,
	type IdentSalaryModel,
	type Kopecks,
} from "@dental/shared";
import {
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";

export function getDefaultPayrollPeriod(
	clinicTimezone?: string | null,
	referenceDate?: Date | string,
): { start: string; end: string } {
	const rawNow = referenceDate !== undefined ? new Date(referenceDate) : new Date();
	const safeNow = Number.isNaN(rawNow.getTime()) ? new Date() : rawNow;
	const { year, month: monthNum } = getClinicWallClockParts(
		safeNow,
		resolveClinicTimeZone(clinicTimezone),
	);
	const month = String(monthNum).padStart(2, "0");
	const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
	return {
		start: `${year}-${month}-01`,
		end: `${year}-${month}-${String(lastDay).padStart(2, "0")}`,
	};
}

export type PeriodPresetType = "current_month" | "previous_month" | "quarter" | "custom";

export function getDatesForPeriodPreset(
	preset: PeriodPresetType,
	clinicTimezone?: string | null,
	referenceDate?: Date | string,
): { start?: string; end?: string } {
	const rawNow = referenceDate !== undefined ? new Date(referenceDate) : new Date();
	const safeNow = Number.isNaN(rawNow.getTime()) ? new Date() : rawNow;
	const { year: y, month: month1 } = getClinicWallClockParts(
		safeNow,
		resolveClinicTimeZone(clinicTimezone),
	);
	if (preset === "current_month") {
		const em = String(month1).padStart(2, "0");
		const lastD = String(new Date(Date.UTC(y, month1, 0)).getUTCDate()).padStart(2, "0");
		return { start: `${y}-${em}-01`, end: `${y}-${em}-${lastD}` };
	}
	if (preset === "previous_month") {
		const py = month1 === 1 ? y - 1 : y;
		const pmNum = month1 === 1 ? 12 : month1 - 1;
		const pm = String(pmNum).padStart(2, "0");
		const lastD = String(new Date(Date.UTC(py, pmNum, 0)).getUTCDate()).padStart(2, "0");
		return { start: `${py}-${pm}-01`, end: `${py}-${pm}-${lastD}` };
	}
	if (preset === "quarter") {
		const q = Math.floor((month1 - 1) / 3);
		const sm = String(q * 3 + 1).padStart(2, "0");
		const em = q * 3 + 3;
		const lastD = String(new Date(Date.UTC(y, em, 0)).getUTCDate()).padStart(2, "0");
		return { start: `${y}-${sm}-01`, end: `${y}-${String(em).padStart(2, "0")}-${lastD}` };
	}
	return {};
}

export function exportDoctorPayrollToCsv(
	allDoctorsSummaries: readonly { doctor: PayrollDoctorProfile; summary: DoctorPayrollSummary }[],
	periodDates: { labelRu: string; startIso: string; endIso: string }
): void {
	const headers = [
		"Табельный ID",
		"Врач",
		"Специальность",
		"Период",
		"Оплата приёма (руб)",
		"Вычет Лаб (руб)",
		"Вычет Мат (руб)",
		"Чистая база (руб)",
		"Ставка %",
		"Начислено (руб)",
		"К выплате (руб)",
	];
	const header = headers.map((h) => escapeCsvCell(h)).join(";");
	const rows = allDoctorsSummaries.map(({ doctor: d, summary: s }) =>
		[
			d.id,
			d.name,
			d.specialtyTitleRu,
			periodDates.labelRu,
			formatKopecksToRubles(s.totalGrossKopecks),
			formatKopecksToRubles(s.totalLabCostKopecks),
			formatKopecksToRubles(s.totalMaterialCostKopecks),
			formatKopecksToRubles(s.totalNetBaseKopecks),
			d.payoutModel === "chair_rental"
				? "Аренда"
				: (() => {
						const pct = resolveConfiguredDoctorCommissionPercent(d);
						return pct !== null ? `${pct}%` : "Не задана";
					})(),
			formatKopecksToRubles(s.doctorAccruedKopecks),
			formatKopecksToRubles(s.payoutKopecks),
		]
			.map((c) => escapeCsvCell(c))
			.join(";"),
	);
	const blob = new Blob(["\uFEFF" + [header, ...rows].join("\r\n")], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = `Ведомость_зарплаты_${periodDates.startIso}_${periodDates.endIso}.csv`;
	a.click();
	URL.revokeObjectURL(url);
}

export function printDoctorPayslip(
	calc: DoctorPayrollCalculation,
	doctor: PayrollDoctorProfile,
	clinicName: string
): void {
	const html = generateDoctorPayslipA5Html(calc, doctor, clinicName);
	DentePrintEngine.printHtml(html, {
		iframeId: "dente-doctor-payslip-print-iframe",
		title: `Расчётный лист — ${doctor.name}`,
	});
}

export async function copyPayslipToClipboard(
	calc: DoctorPayrollCalculation,
	doctor: PayrollDoctorProfile,
	clinicName: string
): Promise<boolean> {
	return copyToClinicClipboard(generateDoctorPayslipMessengerText(calc, doctor, clinicName));
}

export function calculateOrderNetAndFee(
	ord: PayrollServiceOrder,
	doctor: PayrollDoctorProfile | null,
	customPercent: number | null,
	identSalaryModel: IdentSalaryModel = "net_proportional_discount",
	cashAdvancePolicy: CashAdvanceAllocationPolicy = "proportional",
): { netBase: number; fee: number } {
	const svcItem: DoctorCompletedServiceItem = {
		id: ord.id,
		dateIso: ord.dateIso,
		patientName: ord.patientName,
		medicalCardNumber: ord.medicalCardNumber,
		serviceNameRu: ord.serviceNameRu,
		category: ord.category,
		grossRevenueKop: ord.grossKopecks,
		...(ord.listPriceKopecks !== undefined ? { listPriceKop: ord.listPriceKopecks } : {}),
		...(ord.discountKopecks !== undefined ? { discountKop: ord.discountKopecks } : {}),
		...(ord.salaryPriceKopecks !== undefined ? { salaryPriceKop: ord.salaryPriceKopecks } : {}),
		labCostKop: ord.labCostKopecks,
		materialCostKop: ord.materialCostKopecks,
		isPaid: ord.isPaid54Fz,
		...(ord.paidKopecks !== undefined ? { paidAmountKop: ord.paidKopecks, actuallyPaidGrossKop: ord.paidKopecks } : {}),
	};
	const basis = resolveIdentItemBasis(svcItem, identSalaryModel, cashAdvancePolicy);
	if (!basis.shouldInclude) {
		return { netBase: 0, fee: 0 };
	}
	const effectiveGrossKop = computeEffectiveDoctorBaseAfterRefund({
		item: svcItem,
		identSalaryModel,
		cashAdvancePolicy,
		salaryPriceKop: basis.salaryBaseConfiguredKop,
		actualPaidKop: basis.actualPaidKop,
		refundKop: 0,
	});
	const netBase = Math.max(0, effectiveGrossKop - ord.labCostKopecks - ord.materialCostKopecks);
	const catRate = doctor?.categoryRates?.[ord.category];
	const pct = resolveConfiguredDoctorCommissionPercent(
		doctor,
		customPercent ?? (typeof catRate === "number" && Number.isFinite(catRate) ? catRate : undefined),
	);
	const fee =
		doctor?.payoutModel === "chair_rental"
			? netBase
			: pct === null
				? 0
				: percentageOfKopecks(netBase as Kopecks, basisPointsFromPercent(pct));
	return { netBase, fee };
}

export const EMPTY_DOCTOR_PAYROLL_SUMMARY: DoctorPayrollSummary = {
	doctorId: "", doctorName: "Врач не выбран", schemeType: "net_percentage",
	totalGrossKopecks: 0, totalLabCostKopecks: 0, totalMaterialCostKopecks: 0, totalNetBaseKopecks: 0,
	doctorAccruedKopecks: 0, chairRentalKopecks: 0, advanceKopecks: 0, ndfl13TaxKopecks: 0,
	payoutKopecks: 0, payoutStatus: "accrued", servicesCount: 0, minimumGuaranteeApplied: false,
};

export function buildDoctorPayrollCalculation(
	summary: DoctorPayrollSummary,
	selectedDoctor: PayrollDoctorProfile | null,
	periodDates: { startIso: string; endIso: string },
	customPercent: number | null
): DoctorPayrollCalculation {
	return {
		doctorId: summary.doctorId,
		doctorName: summary.doctorName,
		specialtyTitleRu: selectedDoctor?.specialtyTitleRu ?? "Врач-стоматолог",
		periodLabelRu: `${periodDates.startIso} — ${periodDates.endIso}`,
		totalGrossKopecks: summary.totalGrossKopecks,
		totalLabCostKopecks: summary.totalLabCostKopecks,
		totalMaterialCostKopecks: summary.totalMaterialCostKopecks,
		totalNetBaseKopecks: summary.totalNetBaseKopecks,
		commissionPercent: resolveConfiguredDoctorCommissionPercent(selectedDoctor, customPercent),
		earnedDoctorKopecks: summary.doctorAccruedKopecks,
		chairRentalKopecks: summary.chairRentalKopecks,
		advanceKopecks: summary.advanceKopecks,
		minimumGuaranteeApplied: summary.minimumGuaranteeApplied,
		grossPayoutBeforeTaxKop: Math.max(summary.doctorAccruedKopecks, (summary.minimumGuaranteeApplied && selectedDoctor) ? selectedDoctor.minGuaranteeMonthlyKop : 0),
		ndfl13TaxKopecks: summary.ndfl13TaxKopecks,
		netPayoutToDoctorKopecks: summary.payoutKopecks,
		servicesCount: summary.servicesCount,
		isChairRental: selectedDoctor?.payoutModel === "chair_rental",
		payoutStatus: summary.payoutStatus,
	};
}
