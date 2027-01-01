/**
 * DENTE Dental CRM — Canonical Payroll Catalog & Exact Kopeck Engine
 * Mandate 8b (Sweet Spot 300–380 lines), Mandate 8e (Doctor Autonomy), Mandate 8n (Solo Practice Sovereignty).
 * Formula: Net Revenue = Gross (54-FZ) − Dental Lab (ЗТЛ) − Direct Materials (Импланты).
 * Strict integer arithmetic in KOPECKS (1 RUB = 100 KOPECKS) eliminating float-drift.
 */

import {
	computeNetBaseKopecks, calculateDoctorCommissionKopecks,
	applyMinimumGuarantee, type DoctorPayrollResult,
	resolveIdentItemBasis, computeEffectiveDoctorBaseAfterRefund,
	type IdentSalaryModel, type CashAdvanceAllocationPolicy, type DoctorCompletedServiceItem,
} from "@dental/shared/payroll";
import {
	calculateProgressiveNdflTax,
	formatDateKeyInTimeZone,
	formatKopecksToRubles,
	resolveValidIanaTimeZone,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { generateDoctorPayslipHtml } from "./exports/doctorPayslipHtmlExporter";
import { generateDoctorPayslipMessengerText as exportMessengerText } from "./exports/doctorPayslipMessengerExporter";

export { computeNetBaseKopecks, calculateDoctorCommissionKopecks, formatKopecksToRubles };

export type MotivationSchemeType = "net_percentage" | "gross_percentage" | "fixed_shift" | "chair_rental";
export type PayrollPayoutStatus = "accrued" | "paid_rko";
export type PayrollPeriodPreset = "today" | "yesterday" | "current_week" | "current_month" | "previous_month" | "shift" | "custom";

export interface PayrollDoctorProfile {
	readonly id: string;
	readonly name: string;
	readonly initials: string;
	readonly specialtyId: "orthopedics" | "therapy" | "surgery" | "hygiene" | "solo_rental";
	readonly specialtyTitleRu: string;
	readonly commissionPercent: number | null; // 0–100% (or null when unconfigured; never default to phantom 25%)
	readonly commissionRateConfigured?: boolean | undefined;
	readonly payoutModel: "percentage" | "chair_rental";
	readonly motivationScheme?: MotivationSchemeType;
	readonly defaultShiftRateKop: number; // e.g. 400000 kop (4 000 ₽/смена)
	readonly minGuaranteeMonthlyKop: number; // e.g. 6000000 kop (60 000 ₽)
	readonly taxRegime: "employee" | "self_employed";
	readonly categoryRates?: Partial<Record<string, number>> | undefined;
}

export interface PayrollServiceOrder {
	readonly id: string;
	readonly orderNumber: string;
	readonly dateIso: string;
	readonly patientName: string;
	readonly medicalCardNumber: string;
	readonly serviceNameRu: string;
	readonly category: "orthopedics" | "therapy" | "surgery" | "hygiene" | "orthodontics";
	readonly categoryLabelRu: string;
	readonly grossKopecks: number; // Выручка по кассовым чекам
	readonly listPriceKopecks?: number | undefined;
	readonly discountKopecks?: number | undefined;
	readonly salaryPriceKopecks?: number | undefined; // Цена для ЗП (salary_price)
	readonly labCostKopecks: number; // Зуботехническая лаборатория (ЗТЛ)
	readonly materialCostKopecks: number; // Дорогие материалы (Импланты)
	readonly isPaid54Fz: boolean;
	readonly paidKopecks?: number;
	readonly doctorId: string;
}

export interface DoctorPayrollCalculation {
	readonly doctorId: string;
	readonly doctorName: string;
	readonly specialtyTitleRu: string;
	readonly periodLabelRu: string;
	readonly totalGrossKopecks: number;
	readonly totalLabCostKopecks: number;
	readonly totalMaterialCostKopecks: number;
	readonly totalNetBaseKopecks: number; // Gross − Lab − Materials
	readonly commissionPercent: number | null;
	readonly earnedDoctorKopecks: number;
	readonly chairRentalKopecks: number;
	readonly advanceKopecks: number;
	readonly minimumGuaranteeApplied: boolean;
	readonly grossPayoutBeforeTaxKop: number;
	readonly ndfl13TaxKopecks: number;
	readonly netPayoutToDoctorKopecks: number;
	readonly servicesCount: number;
	readonly isChairRental: boolean;
	readonly payoutStatus?: PayrollPayoutStatus;
}

export interface DoctorPayrollSummary {
	readonly doctorId: string;
	readonly doctorName: string;
	readonly schemeType: MotivationSchemeType;
	readonly totalGrossKopecks: number;
	readonly totalLabCostKopecks: number;
	readonly totalMaterialCostKopecks: number;
	readonly totalNetBaseKopecks: number;
	readonly doctorAccruedKopecks: number;
	readonly chairRentalKopecks: number;
	readonly advanceKopecks: number;
	readonly ndfl13TaxKopecks: number;
	readonly payoutKopecks: number;
	readonly serviceSalaryPriceKopecks?: number | undefined;
	readonly priorDebtDeductedKopecks?: number | undefined;
	readonly negativeCarryOverKopecks?: number | undefined;
	readonly payoutStatus: PayrollPayoutStatus;
	readonly servicesCount: number;
	readonly minimumGuaranteeApplied: boolean;
}

export interface ClosedPayrollPeriodItem {
	readonly id: string;
	readonly periodLabelRu: string;
	readonly dateClosedIso: string;
	readonly doctorId: string;
	readonly doctorName: string;
	readonly specialtyTitleRu: string;
	readonly grossKopecks: number;
	readonly labCostKopecks: number;
	readonly materialCostKopecks: number;
	readonly netBaseKopecks: number;
	readonly payoutKopecks: number;
	readonly rkoReceiptNumber: string;
	readonly isPaidRko: boolean;
}

export interface SoloRentalResult {
	readonly grossRevenueKop: number;
	readonly labCostKop: number;
	readonly materialCostKop: number;
	readonly netBaseKop: number;
	readonly shiftsCount: number;
	readonly shiftRateKop: number;
	readonly chairRentKop: number;
	readonly advanceKop: number;
	readonly doctorNetPayoutKop: number;
	readonly clinicRentalProfitKop: number;
}

export interface AssistantPieceworkResult {
	readonly shiftsCount: number;
	readonly shiftRateKop: number;
	readonly hoursCount: number;
	readonly hourlyRateKop: number;
	readonly surgicalAssistanceCount: number;
	readonly surgicalBonusKop: number;
	readonly xraysCount: number;
	readonly xrayBonusKop: number;
	readonly totalAssistantPayoutKop: number;
}

/** Mandate 8n: Solo Doctor Chair Rental Economics: [Gross] − [ЗТЛ] − [Материалы] − [Аренда] = Доход */
export function calculateSoloDoctorRentalModel(params: {
	grossRevenueKop: number; labCostKop: number; materialCostKop: number;
	shiftsCount: number; shiftRateKop: number; fixedRentKop?: number; advanceKop?: number;
}): SoloRentalResult {
	const netBaseKop = computeNetBaseKopecks(params.grossRevenueKop, params.labCostKop, params.materialCostKop);
	const chairRentKop = params.fixedRentKop && params.fixedRentKop > 0
		? Math.round(params.fixedRentKop)
		: Math.max(0, Math.round(params.shiftsCount * params.shiftRateKop));
	const advanceKop = Math.max(0, Math.round(params.advanceKop ?? 0));
	return {
		grossRevenueKop: params.grossRevenueKop, labCostKop: params.labCostKop, materialCostKop: params.materialCostKop,
		netBaseKop, shiftsCount: params.shiftsCount, shiftRateKop: params.shiftRateKop, chairRentKop, advanceKop,
		doctorNetPayoutKop: Math.max(0, netBaseKop - chairRentKop - advanceKop), clinicRentalProfitKop: chairRentKop,
	};
}

/** Assistant hourly and per-shift piecework calculation */
export function calculateAssistantPiecework(params: {
	shiftsCount: number; shiftRateKop: number; hoursCount: number; hourlyRateKop: number;
	surgicalAssistanceCount: number; surgicalBonusKop: number; xraysCount: number; xrayBonusKop: number;
}): AssistantPieceworkResult {
	const baseShiftKop = Math.round(params.shiftsCount * params.shiftRateKop);
	const hourlyKop = Math.round(params.hoursCount * params.hourlyRateKop);
	const surgKop = Math.round(params.surgicalAssistanceCount * params.surgicalBonusKop);
	const xrayKop = Math.round(params.xraysCount * params.xrayBonusKop);
	return {
		shiftsCount: params.shiftsCount, shiftRateKop: params.shiftRateKop, hoursCount: params.hoursCount,
		hourlyRateKop: params.hourlyRateKop, surgicalAssistanceCount: params.surgicalAssistanceCount,
		surgicalBonusKop: params.surgicalBonusKop, xraysCount: params.xraysCount, xrayBonusKop: params.xrayBonusKop,
		totalAssistantPayoutKop: baseShiftKop + hourlyKop + surgKop + xrayKop,
	};
}

/**
 * Returns the explicitly configured doctor commission percent (including 0),
 * or null when no rate is configured. Never falls back to a phantom 25%.
 */
export function resolveConfiguredDoctorCommissionPercent(
	doctor: Pick<PayrollDoctorProfile, "commissionPercent" | "commissionRateConfigured"> | null | undefined,
	customPercent?: number | null | undefined,
): number | null {
	if (typeof customPercent === "number" && Number.isFinite(customPercent)) {
		return customPercent;
	}
	if (!doctor) return null;
	if (doctor.commissionRateConfigured === false) return null;
	if (typeof doctor.commissionPercent === "number" && Number.isFinite(doctor.commissionPercent)) {
		return doctor.commissionPercent;
	}
	return null;
}

/** SSOT Canonical Doctor Payroll Summary (Mandate 8n, 8e) */
export function calculateDoctorPayrollSummary(params: {
	orders: readonly PayrollServiceOrder[]; doctor: PayrollDoctorProfile;
	schemeType?: MotivationSchemeType | undefined; percent?: number | undefined;
	shiftsCount?: number | undefined; shiftRateKop?: number | undefined;
	hourlyRateKop?: number | undefined; hoursWorked?: number | undefined;
	advanceKop?: number | undefined; isRkoPaid?: boolean | undefined;
	applyMinimumGuarantee?: boolean | undefined;
	identSalaryModel?: IdentSalaryModel | undefined;
	cashAdvancePolicy?: CashAdvanceAllocationPolicy | undefined;
}): DoctorPayrollSummary {
	const identModel: IdentSalaryModel = params.identSalaryModel ?? "net_proportional_discount";
	const advancePolicy: CashAdvanceAllocationPolicy = params.cashAdvancePolicy ?? "proportional";
	const docOrders = params.orders.filter((o) => {
		if (o.doctorId !== params.doctor.id) return false;
		if (identModel === "gross_before_discount") return true;
		return o.isPaid54Fz;
	});
	let totalGrossKopecks = 0;
	let totalLabCostKopecks = 0;
	let totalMaterialCostKopecks = 0;
	let serviceSalaryPriceKopecks = 0;
	for (const o of docOrders) {
		const rawPaidKop = o.paidKopecks ?? o.grossKopecks ?? 0;
		const svcItem: DoctorCompletedServiceItem = {
			id: o.id,
			dateIso: o.dateIso,
			patientName: o.patientName,
			medicalCardNumber: o.medicalCardNumber,
			serviceNameRu: o.serviceNameRu,
			category: o.category,
			grossRevenueKop: o.grossKopecks,
			...(o.salaryPriceKopecks !== undefined ? { salaryPriceKop: o.salaryPriceKopecks } : {}),
			labCostKop: o.labCostKopecks,
			materialCostKop: o.materialCostKopecks,
			isPaid: o.isPaid54Fz,
			paidAmountKop: rawPaidKop,
			actuallyPaidGrossKop: rawPaidKop,
		};
		const basis = resolveIdentItemBasis(svcItem, identModel, advancePolicy);
		if (!basis.shouldInclude) continue;
		const effectiveGross = computeEffectiveDoctorBaseAfterRefund({
			item: svcItem,
			identSalaryModel: identModel,
			cashAdvancePolicy: advancePolicy,
			salaryPriceKop: basis.salaryBaseConfiguredKop,
			actualPaidKop: basis.actualPaidKop,
			refundKop: 0,
		});
		totalGrossKopecks += effectiveGross;
		serviceSalaryPriceKopecks += basis.salaryBaseConfiguredKop;
		totalLabCostKopecks += o.labCostKopecks;
		totalMaterialCostKopecks += o.materialCostKopecks;
	}
	const totalNetBaseKopecks = computeNetBaseKopecks(totalGrossKopecks, totalLabCostKopecks, totalMaterialCostKopecks);

	const scheme: MotivationSchemeType = params.schemeType
		?? (params.doctor.payoutModel === "chair_rental" ? "chair_rental" : "net_percentage");
	const effectivePercent = resolveConfiguredDoctorCommissionPercent(params.doctor, params.percent);
	const advanceKopecks = Math.max(0, Math.round(params.advanceKop ?? 0));
	let doctorAccruedKopecks = 0;
	let chairRentalKopecks = 0;

	if (scheme === "chair_rental") {
		const shifts = params.shiftsCount ?? 0;
		const rate = params.shiftRateKop ?? params.doctor.defaultShiftRateKop;
		const hours = params.hoursWorked ?? 0;
		const hourlyRate = params.hourlyRateKop ?? 0;
		chairRentalKopecks = hours > 0 && hourlyRate > 0 ? Math.round(hours * hourlyRate) : Math.round(shifts * rate);
		doctorAccruedKopecks = Math.max(0, totalNetBaseKopecks - chairRentalKopecks);
	} else if (scheme === "gross_percentage") {
		doctorAccruedKopecks = effectivePercent === null ? 0 : calculateDoctorCommissionKopecks(totalGrossKopecks, effectivePercent);
	} else if (scheme === "fixed_shift") {
		const shifts = params.shiftsCount ?? 0;
		const rate = params.shiftRateKop ?? params.doctor.defaultShiftRateKop;
		doctorAccruedKopecks = Math.round(shifts * rate);
	} else {
		doctorAccruedKopecks = effectivePercent === null ? 0 : calculateDoctorCommissionKopecks(totalNetBaseKopecks, effectivePercent);
	}

	const minGuaranteeKop = params.doctor.minGuaranteeMonthlyKop;
	const shouldApply = params.applyMinimumGuarantee ?? (minGuaranteeKop > 0);
	const { grossPayout, guaranteeApplied: minimumGuaranteeApplied } = applyMinimumGuarantee(
		doctorAccruedKopecks,
		minGuaranteeKop,
		scheme === "chair_rental",
		docOrders.length,
		shouldApply,
	);
	const ndfl13TaxKopecks = params.doctor.taxRegime === "employee" ? calculateProgressiveNdflTax(grossPayout).ndflTaxKop : 0;
	const rawNetBalanceKopecks = grossPayout - ndfl13TaxKopecks - advanceKopecks;
	const payoutKopecks = Math.max(0, rawNetBalanceKopecks);
	const negativeCarryOverKopecks = rawNetBalanceKopecks < 0 ? Math.abs(rawNetBalanceKopecks) : 0;

	return {
		doctorId: params.doctor.id, doctorName: params.doctor.name, schemeType: scheme,
		totalGrossKopecks, totalLabCostKopecks, totalMaterialCostKopecks, totalNetBaseKopecks,
		doctorAccruedKopecks, chairRentalKopecks, advanceKopecks, ndfl13TaxKopecks, payoutKopecks,
		serviceSalaryPriceKopecks,
		negativeCarryOverKopecks,
		payoutStatus: params.isRkoPaid ? "paid_rko" : "accrued",
		servicesCount: docOrders.length, minimumGuaranteeApplied,
	};
}

/** Comprehensive Doctor Payroll Calculator from Orders */
export function calculateDoctorPayrollFromOrders(
	orders: readonly PayrollServiceOrder[],
	doctor: PayrollDoctorProfile,
	options: {
		periodLabelRu?: string; advanceKop?: number; shiftsCount?: number;
		shiftRateKop?: number; customPercent?: number; taxRegime?: "employee" | "self_employed";
		isRkoPaid?: boolean;
	} = {},
): DoctorPayrollCalculation {
	const summary = calculateDoctorPayrollSummary({
		orders, doctor, percent: options.customPercent,
		shiftsCount: options.shiftsCount, shiftRateKop: options.shiftRateKop,
		advanceKop: options.advanceKop, isRkoPaid: options.isRkoPaid,
	});

	return {
		doctorId: doctor.id, doctorName: doctor.name, specialtyTitleRu: doctor.specialtyTitleRu,
		periodLabelRu: options.periodLabelRu ?? "Текущий расчетный период",
		totalGrossKopecks: summary.totalGrossKopecks, totalLabCostKopecks: summary.totalLabCostKopecks,
		totalMaterialCostKopecks: summary.totalMaterialCostKopecks, totalNetBaseKopecks: summary.totalNetBaseKopecks,
		commissionPercent: resolveConfiguredDoctorCommissionPercent(doctor, options.customPercent),
		earnedDoctorKopecks: summary.doctorAccruedKopecks, chairRentalKopecks: summary.chairRentalKopecks,
		advanceKopecks: summary.advanceKopecks, minimumGuaranteeApplied: summary.minimumGuaranteeApplied,
		grossPayoutBeforeTaxKop: Math.max(summary.doctorAccruedKopecks, summary.minimumGuaranteeApplied ? doctor.minGuaranteeMonthlyKop : 0),
		ndfl13TaxKopecks: summary.ndfl13TaxKopecks, netPayoutToDoctorKopecks: summary.payoutKopecks,
		servicesCount: summary.servicesCount, isChairRental: doctor.payoutModel === "chair_rental",
		payoutStatus: summary.payoutStatus,
	};
}

/** Fast period calculator in clinic IANA timezone: [ Сегодня / Смена | Вчера | Текущая неделя | Текущий месяц | Прошлый месяц ] */
export function getQuickPeriodDates(
	preset: PayrollPeriodPreset,
	clinicTimezone?: string | undefined,
	now: Date = new Date(),
): { startIso: string; endIso: string; labelRu: string } {
	const resolvedTz = resolveValidIanaTimeZone(clinicTimezone, DEFAULT_CLINIC_TIMEZONE);
	const todayKey = todayDateKeyInTimeZone(resolvedTz, now) || formatDateKeyInTimeZone(now, resolvedTz);
	const [yearPart, monthPart, dayPart] = todayKey.split("-");
	const year = Number(yearPart);
	const month = Number(monthPart);
	const day = Number(dayPart);
	const pad2 = (value: number): string => String(value).padStart(2, "0");

	if (preset === "today") return { startIso: todayKey, endIso: todayKey, labelRu: "Сегодня" };
	if (preset === "shift") return { startIso: todayKey, endIso: todayKey, labelRu: "Смена" };
	if (preset === "yesterday") {
		const yesterdayKey = shiftCalendarDay(todayKey, -1);
		return { startIso: yesterdayKey, endIso: yesterdayKey, labelRu: "Вчера" };
	}
	if (preset === "current_week") {
		const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
		const startIso = shiftCalendarDay(todayKey, -(weekday - 1));
		const endIso = shiftCalendarDay(startIso, 6);
		return { startIso, endIso, labelRu: "Текущая неделя" };
	}
	if (preset === "previous_month") {
		const prevYear = month === 1 ? year - 1 : year;
		const prevMonth = month === 1 ? 12 : month - 1;
		const lastDay = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
		return {
			startIso: `${prevYear}-${pad2(prevMonth)}-01`,
			endIso: `${prevYear}-${pad2(prevMonth)}-${pad2(lastDay)}`,
			labelRu: "Прошлый месяц",
		};
	}
	const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
	return {
		startIso: `${year}-${pad2(month)}-01`,
		endIso: `${year}-${pad2(month)}-${pad2(lastDay)}`,
		labelRu: "Текущий месяц",
	};
}

/** Canonical 1-5 Chair Clinic & Solo Practice Doctors */
export const CANONICAL_PAYROLL_DOCTORS: readonly PayrollDoctorProfile[] = [
	{ id: "doc-volkov", name: "Д-р Волков Алексей Сергеевич", initials: "ВС", specialtyId: "orthopedics", specialtyTitleRu: "Стоматолог-ортопед", commissionPercent: 30, payoutModel: "percentage", motivationScheme: "net_percentage", defaultShiftRateKop: 400000, minGuaranteeMonthlyKop: 7000000, taxRegime: "employee" },
	{ id: "doc-sokolova", name: "Д-р Соколова Елена Владимировна", initials: "СЕ", specialtyId: "therapy", specialtyTitleRu: "Стоматолог-терапевт", commissionPercent: 25, payoutModel: "percentage", motivationScheme: "net_percentage", defaultShiftRateKop: 350000, minGuaranteeMonthlyKop: 6000000, taxRegime: "employee" },
	{ id: "doc-morozov", name: "Д-р Морозов Дмитрий Игоревич", initials: "МД", specialtyId: "surgery", specialtyTitleRu: "Стоматолог-хирург-имплантолог", commissionPercent: 35, payoutModel: "percentage", motivationScheme: "net_percentage", defaultShiftRateKop: 500000, minGuaranteeMonthlyKop: 8000000, taxRegime: "self_employed" },
	{ id: "doc-smirnova", name: "Д-р Смирнова Анна Павловна", initials: "СА", specialtyId: "hygiene", specialtyTitleRu: "Стоматолог-гигиенист", commissionPercent: 20, payoutModel: "percentage", motivationScheme: "net_percentage", defaultShiftRateKop: 300000, minGuaranteeMonthlyKop: 4500000, taxRegime: "employee" },
	{ id: "doc-kuznetsov", name: "Д-р Кузнецов Иван Михайлович", initials: "КИ", specialtyId: "solo_rental", specialtyTitleRu: "Соло-врач (Аренда кресла)", commissionPercent: 100, payoutModel: "chair_rental", motivationScheme: "chair_rental", defaultShiftRateKop: 400000, minGuaranteeMonthlyKop: 0, taxRegime: "self_employed" },
];

/** Realistic Canonical Service Orders in Kopecks */
export const CANONICAL_DEMO_ORDERS: readonly PayrollServiceOrder[] = [
	{ id: "ord-1", orderNumber: "ОРТ-2401", dateIso: "2026-10-25", patientName: "Васильев Олег Петрович", medicalCardNumber: "043-981", serviceNameRu: "Циркониевая коронка (16)", category: "orthopedics", categoryLabelRu: "Ортопедия", grossKopecks: 3800000, labCostKopecks: 850000, materialCostKopecks: 150000, isPaid54Fz: true, paidKopecks: 3800000, doctorId: "doc-volkov" },
	{ id: "ord-2", orderNumber: "ОРТ-2402", dateIso: "2026-10-27", patientName: "Николаева Ирина Семеновна", medicalCardNumber: "043-984", serviceNameRu: "Керамический винир CAD/CAM (21)", category: "orthopedics", categoryLabelRu: "Ортопедия", grossKopecks: 4200000, labCostKopecks: 950000, materialCostKopecks: 180000, isPaid54Fz: true, paidKopecks: 4200000, doctorId: "doc-volkov" },
	{ id: "ord-3", orderNumber: "ТЕР-1102", dateIso: "2026-10-26", patientName: "Григорьев Антон Викторович", medicalCardNumber: "043-855", serviceNameRu: "Эндодонтия 3-канального моляра (46)", category: "therapy", categoryLabelRu: "Терапия", grossKopecks: 1450000, labCostKopecks: 0, materialCostKopecks: 180000, isPaid54Fz: true, paidKopecks: 1450000, doctorId: "doc-sokolova" },
	{ id: "ord-4", orderNumber: "ТЕР-1103", dateIso: "2026-10-28", patientName: "Михайлова Дарья Сергеевна", medicalCardNumber: "043-912", serviceNameRu: "Эстетическая реставрация нанокомпозитом (11)", category: "therapy", categoryLabelRu: "Терапия", grossKopecks: 780000, labCostKopecks: 0, materialCostKopecks: 90000, isPaid54Fz: true, paidKopecks: 780000, doctorId: "doc-sokolova" },
	{ id: "ord-5", orderNumber: "ХИР-3301", dateIso: "2026-10-26", patientName: "Ковалев Сергей Андреевич", medicalCardNumber: "043-774", serviceNameRu: "Дентальная имплантация (36)", category: "surgery", categoryLabelRu: "Хирургия", grossKopecks: 6500000, labCostKopecks: 0, materialCostKopecks: 2400000, isPaid54Fz: true, paidKopecks: 6500000, doctorId: "doc-morozov" },
	{ id: "ord-6", orderNumber: "ГИГ-5501", dateIso: "2026-10-28", patientName: "Федорова Полина Игоревна", medicalCardNumber: "043-620", serviceNameRu: "Комплексная гигиена и полировка", category: "hygiene", categoryLabelRu: "Гигиена", grossKopecks: 650000, labCostKopecks: 0, materialCostKopecks: 70000, isPaid54Fz: true, paidKopecks: 650000, doctorId: "doc-smirnova" },
	{ id: "ord-7", orderNumber: "СОЛ-7701", dateIso: "2026-10-28", patientName: "Баранов Максим Юрьевич", medicalCardNumber: "043-550", serviceNameRu: "Комплексное терапевтическое лечение", category: "therapy", categoryLabelRu: "Терапия", grossKopecks: 3200000, labCostKopecks: 250000, materialCostKopecks: 350000, isPaid54Fz: true, paidKopecks: 3200000, doctorId: "doc-kuznetsov" },
];

/** Canonical Closed Settlement Periods with RKO Cash Receipts */
export const CANONICAL_CLOSED_PERIODS: readonly ClosedPayrollPeriodItem[] = [
	{ id: "cls-01", periodLabelRu: "Сентябрь 2026", dateClosedIso: "2026-10-01", doctorId: "doc-volkov", doctorName: "Д-р Волков Алексей Сергеевич", specialtyTitleRu: "Стоматолог-ортопед", grossKopecks: 8400000, labCostKopecks: 1850000, materialCostKopecks: 350000, netBaseKopecks: 6200000, payoutKopecks: 1618200, rkoReceiptNumber: "РКО-09/26-1", isPaidRko: true },
	{ id: "cls-02", periodLabelRu: "Сентябрь 2026", dateClosedIso: "2026-10-01", doctorId: "doc-sokolova", doctorName: "Д-р Соколова Елена Владимировна", specialtyTitleRu: "Стоматолог-терапевт", grossKopecks: 4900000, labCostKopecks: 0, materialCostKopecks: 420000, netBaseKopecks: 4480000, payoutKopecks: 974400, rkoReceiptNumber: "РКО-09/26-2", isPaidRko: true },
	{ id: "cls-03", periodLabelRu: "Сентябрь 2026", dateClosedIso: "2026-10-02", doctorId: "doc-morozov", doctorName: "Д-р Морозов Дмитрий Игоревич", specialtyTitleRu: "Стоматолог-хирург-имплантолог", grossKopecks: 9800000, labCostKopecks: 0, materialCostKopecks: 3200000, netBaseKopecks: 6600000, payoutKopecks: 2310000, rkoReceiptNumber: "РКО-09/26-3", isPaidRko: true },
];

function toResult(c: DoctorPayrollCalculation, d?: PayrollDoctorProfile): DoctorPayrollResult {
	const isRental = c.isChairRental || d?.payoutModel === "chair_rental";
	return {
		doctorId: c.doctorId, doctorName: (c.doctorName || d?.name || "").trim(), specialtyTitleRu: c.specialtyTitleRu || d?.specialtyTitleRu || "Врач-стоматолог",
		periodLabelRu: c.periodLabelRu, totalGrossRevenueKop: c.totalGrossKopecks, totalLabDeductionsKop: c.totalLabCostKopecks,
		totalMaterialDeductionsKop: c.totalMaterialCostKopecks, totalNetBaseKop: c.totalNetBaseKopecks, totalRefundDeductionsKop: 0,
		totalRefundClawbackKop: 0, refundedServicesCount: 0, stornoItems: [], warrantyServicesCount: 0,
		baseCommissionPercent: c.commissionPercent ?? 0, earnedBaseCommissionKop: c.earnedDoctorKopecks, kpiBonusPercent: 0, kpiBonusEarnedKop: 0,
		kpiTierBadgeRu: "Штатный", earnedRetailCommissionKop: 0, grossPayoutBeforeTaxKop: c.grossPayoutBeforeTaxKop || c.earnedDoctorKopecks,
		ndfl13TaxKop: c.ndfl13TaxKopecks, netPayoutToDoctorKop: c.netPayoutToDoctorKopecks, minimumGuaranteeApplied: c.minimumGuaranteeApplied,
		manualAdjustmentKop: 0, serviceCount: c.servicesCount, payoutModel: isRental ? "chair_rental" : "percentage",
		chairRentalKop: c.chairRentalKopecks, advancePayoutKop: c.advanceKopecks, taxRegime: d?.taxRegime,
	};
}

/** Printable Payslip A4 / A5 delegated to canonical HTML exporter (Mandate 8x) */
export function generateDoctorPayslipA5Html(calc: DoctorPayrollCalculation, doctor: PayrollDoctorProfile, clinicName: string = ""): string {
	const isRental = calc.isChairRental || doctor.payoutModel === "chair_rental";
	const commissionRateMissing = !isRental && calc.commissionPercent === null;
	return generateDoctorPayslipHtml(toResult(calc, doctor), clinicName, undefined, { commissionRateMissing });
}

export const generateDoctorPayslipA4Html = generateDoctorPayslipA5Html;
/** Plaintext format for Messenger sharing delegated to canonical exporter */
export function generateDoctorPayslipMessengerText(calc: DoctorPayrollCalculation, doctor: PayrollDoctorProfile, clinicName: string = ""): string {
	const isRental = calc.isChairRental || doctor.payoutModel === "chair_rental";
	const commissionRateMissing = !isRental && calc.commissionPercent === null;
	return exportMessengerText(toResult(calc, doctor), clinicName, { commissionRateMissing });
}
