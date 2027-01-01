/**
 * managerialPnlEngine.ts — Statutory Dental Managerial P&L Engine.
 *
 * ФИНАНСОВЫЙ И НОРМАТИВНЫЙ КОНТУР:
 * • Построен строго на 6 кассовых счетах (`cash_boxes`) и 12 канонических статьях расхода (`cash_expense_reasons`).
 * • Расчеты строго в копейках без потери точности (zero float drift).
 * • Формирует прозрачный отчет о прибылях и убытках:
 *   Валовая выручка (Gross Revenue) -> Себестоимость лечения (COGS) ->
 *   Валовая прибыль (Gross Profit) -> Операционные расходы (OPEX) -> EBITDA ->
 *   Налоги -> Чистая прибыль (Net Profit).
 * • Включает расчет точки безубыточности (Break-Even Point, CVP-анализ)
 *   и юнит-экономику кресел клиники.
 */

import { z } from "zod";
import { kopecksToRub, rubToKopecks } from "../fiscal/kopecksArithmetic.js";
import { calculateKopecksSharePercent } from "../money.js";

export type ClinicalSpecialtyDepartment =
	| "therapy"
	| "orthopedics"
	| "surgery"
	| "orthodontics"
	| "hygiene"
	| "pediatric"
	| "diagnostic"
	| "unassigned";

export const DEPARTMENT_METADATA_RU: Record<
	ClinicalSpecialtyDepartment,
	{ label: string; code: string; color: string }
> = {
	therapy: { label: "Терапия и эндодонтия", code: "THERAPY", color: "#3b82f6" },
	orthopedics: { label: "Ортопедия (протезирование ЗТЛ)", code: "ORTHO", color: "#8b5cf6" },
	surgery: { label: "Хирургия и имплантация", code: "SURGERY", color: "#ef4444" },
	orthodontics: { label: "Ортодонтия (брекеты/элайнеры)", code: "BRACES", color: "#f59e0b" },
	hygiene: { label: "Профгигиена и пародонтология", code: "HYGIENE", color: "#10b981" },
	pediatric: { label: "Детская стоматология", code: "PEDIA", color: "#ec4899" },
	diagnostic: { label: "Рентген-диагностика / КЛКТ", code: "DIAG", color: "#6366f1" },
	unassigned: { label: "Прочие / неразмеченные услуги", code: "OTHER", color: "#64748b" },
};

export interface DepartmentRevenueItem {
	department: ClinicalSpecialtyDepartment;
	titleRu: string;
	revenueRub: number;
	sharePct: number | null; // Доля в выручке % (null при нулевой выручке)
	servicesCount: number;
	averageBillRub: number;
	directCostsRub: number; // Прямая себестоимость направления (материалы, ЗТЛ, ФОТ)
	marginRub: number;      // Маржинальный доход (выручка - прямые затраты)
	marginPct: number | null; // Маржинальность направления (%) (null при нулевой выручке)
}

export interface StatutoryExpenseRow {
	reasonId: number; // 1..12
	titleRu: string;
	isLocked: boolean; // 1 = Зарплата, 8 = Подотчет, 11 = Лаборатория
	amountRub: number;
	shareOfExpensesPct: number | null; // Доля в расходах % (null при нулевых расходах)
	costNature: "direct_cogs" | "opex" | "taxes";
}

export type CashBoxKind = "main" | "extra" | "cashless" | "dms" | "account" | "expenses";

export interface CashBoxRevenueItem {
	boxId: string;
	boxName: string;
	boxType: CashBoxKind;
	revenueRub: number;
	sharePct: number | null;
	paymentsCount: number;
}

/**
 * Точка безубыточности стоматологической практики (CVP Break-Even Analysis).
 */
export interface BreakEvenAnalysis {
	fixedCostsRub: number;                  // Постоянные расходы (Аренда, оклады, коммуналка, связь, амортизация)
	variableCostsRub: number;               // Переменные расходы (Материалы, ЗТЛ, сдельная оплата врачей)
	contributionMarginRub: number;          // Маржинальная прибыль (Выручка - Переменные расходы)
	contributionMarginRatio: number | null; // Коэффициент маржинального дохода (CM / Revenue; null при нулевой выручке)
	breakEvenRevenueRub: number | null;     // Точка безубыточности в деньгах: FixedCosts / CMRatio (null при CMRatio <= 0)
	breakEvenVisitsCount: number | null;    // Точка безубыточности в визитах/пациентах (null при недостижимой ТБ)
	marginOfSafetyRub: number;              // Запас финансовой прочности в рублях
	marginOfSafetyPct: number | null;       // Запас финансовой прочности в % (null при нулевой выручке или CMRatio <= 0)
	isBreakEvenReached: boolean;            // Достигнута ли точка безубыточности
}

/**
 * Юнит-экономика отдельного стоматологического кресла.
 */
export interface ChairUnitEconomicsItem {
	chairId: string;
	chairName: string;
	roomName?: string | undefined;
	operatingHours: number;
	occupiedHours: number;
	occupancyRatePct: number;
	revenueRub: number;
	costRub: number;
	profitRub: number;
}

/**
 * Сводная юнит-экономика кресел клиники.
 */
export interface ChairEconomicsSummary {
	activeChairsCount: number;
	totalOperatingHours: number;
	totalOccupiedHours: number;
	chairOccupancyRatePct: number | null;
	costPerAvailableChairHourRub: number | null;
	costPerOccupiedChairHourRub: number | null;
	revenuePerChairRub: number | null;
	profitPerChairRub: number | null;
	chairs: ChairUnitEconomicsItem[];
}

export interface ManagerialPnlReport {
	period: {
		from: string; // ISO / YYYY-MM-DD
		to: string;   // ISO / YYYY-MM-DD
	};
	clinicName: string;

	// 1. Доходная часть
	grossRevenueRub: number;
	departmentRevenue: DepartmentRevenueItem[];
	cashBoxRevenue: CashBoxRevenueItem[];

	// 2. Себестоимость лечения (COGS - Direct Medical Costs)
	directLabCostRub: number;       // Статья 11 (ЗТЛ)
	directMaterialsCostRub: number;   // Статьи 4, 5 (Материалы)
	directDoctorPieceRateRub: number; // Сдельный ФОТ врачей от выручки
	totalCogsRub: number;
	grossProfitRub: number;
	grossMarginPct: number | null;

	// 3. Операционные расходы (OPEX)
	adminStaffPayrollRub: number; // Оклады административного и управленческого персонала (OPEX)
	statutoryExpenses: StatutoryExpenseRow[];
	totalOpexRub: number;

	// 4. Финансовые итоги
	ebitdaRub: number;
	ebitdaMarginPct: number | null;
	taxesRub: number; // Статья 2 (Налоги)
	netProfitRub: number;
	netMarginPct: number | null;

	isProfitable: boolean;
	totalExpensesRub: number;

	// 5. CVP Анализ точки безубыточности
	breakEven: BreakEvenAnalysis;

	// 6. Юнит-экономика кресел
	chairEconomics: ChairEconomicsSummary;
}

export interface ChairInputItem {
	chairId: string;
	chairName: string;
	roomName?: string | undefined;
	operatingHours?: number;
	occupiedHours?: number;
	revenueRub?: number;
}

export interface ChairEconomicsConfig {
	activeChairsCount?: number;
	operatingDays?: number;
	operatingHoursPerDay?: number;
	occupiedHours?: number;
	chairs?: ChairInputItem[];
}

export interface CalculateManagerialPnlInput {
	period: { from: string; to: string };
	clinicName?: string;
	payments: Array<{
		amountRub: number;
		department?: ClinicalSpecialtyDepartment | string;
		cashBoxType?: CashBoxKind;
		cashBoxId?: string;
		cashBoxName?: string;
	}>;
	expenses: Array<{
		reasonId: number;
		amountRub: number;
		reasonName?: string;
	}>;
	doctorPieceRatePayrollRub?: number;
	departmentDirectCosts?: Partial<Record<ClinicalSpecialtyDepartment, number>>;
	chairEconomics?: ChairEconomicsConfig;
}

/**
 * Вычисляет пропорциональную долю в копейках строго через BigInt (half-up),
 * исключая IEEE-754 float-деление и потерю точности на крупных суммах.
 */
function proportionalShareKopecks(
	partKop: number,
	totalBaseKop: number,
	targetPoolKop: number,
): number {
	if (partKop <= 0 || totalBaseKop <= 0 || targetPoolKop <= 0) return 0;
	const numerator = BigInt(Math.round(partKop)) * BigInt(Math.round(targetPoolKop));
	const denominator = BigInt(Math.round(totalBaseKop));
	return Number((numerator + denominator / 2n) / denominator);
}

const CLINICAL_SPECIALTY_DEPARTMENTS: readonly ClinicalSpecialtyDepartment[] = [
	"therapy",
	"orthopedics",
	"surgery",
	"orthodontics",
	"hygiene",
	"pediatric",
	"diagnostic",
	"unassigned",
];

function isClinicalSpecialtyDepartment(val: string | undefined): val is ClinicalSpecialtyDepartment {
	return val !== undefined && CLINICAL_SPECIALTY_DEPARTMENTS.some((dept) => dept === val);
}

/**
 * Канонический расчет управленческого P&L стоматологической клиники.
 * Все расчеты выполняются в целочисленных копейках (zero float drift).
 */
export function calculateManagerialPnl(input: CalculateManagerialPnlInput): ManagerialPnlReport {
	// 1. Агрегация выручки по направлениям (в копейках)
	const deptSumsKop: Record<ClinicalSpecialtyDepartment, { sumKop: number; count: number }> = {
		therapy: { sumKop: 0, count: 0 },
		orthopedics: { sumKop: 0, count: 0 },
		surgery: { sumKop: 0, count: 0 },
		orthodontics: { sumKop: 0, count: 0 },
		hygiene: { sumKop: 0, count: 0 },
		pediatric: { sumKop: 0, count: 0 },
		diagnostic: { sumKop: 0, count: 0 },
		unassigned: { sumKop: 0, count: 0 },
	};

	// Агрегация по кассам (в копейках)
	const boxSumsKop: Record<string, { name: string; type: CashBoxKind; sumKop: number; count: number }> = {};

	let grossRevenueKop = 0;

	for (const p of input.payments) {
		const amtKop = rubToKopecks(p.amountRub);
		grossRevenueKop += amtKop;

		// Направление: если не указано или некорректно — относим в неразмеченные (unassigned)
		const deptKey: ClinicalSpecialtyDepartment = isClinicalSpecialtyDepartment(p.department)
			? p.department
			: "unassigned";
		deptSumsKop[deptKey].sumKop += amtKop;
		deptSumsKop[deptKey].count += 1;

		// Касса
		const bId = p.cashBoxId || p.cashBoxType || "cashless";
		const bName = p.cashBoxName || (p.cashBoxType === "main" ? "Основная касса (наличные)" : "Безналичный эквайринг");
		const bType: CashBoxKind = p.cashBoxType || "cashless";
		if (!boxSumsKop[bId]) {
			boxSumsKop[bId] = { name: bName, type: bType, sumKop: 0, count: 0 };
		}
		boxSumsKop[bId].sumKop += amtKop;
		boxSumsKop[bId].count += 1;
	}

	const grossRevenueRub = kopecksToRub(grossRevenueKop);

	// 2. Агрегация расходов по 12 каноническим статьям кассового учёта (в копейках)
	const STATUTORY_NAMES: Record<number, { name: string; isLocked: boolean; costNature: "direct_cogs" | "opex" | "taxes" }> = {
		1: { name: "Зарплата врачей и персонала", isLocked: true, costNature: "direct_cogs" },
		2: { name: "Налоги и сборы", isLocked: false, costNature: "taxes" },
		3: { name: "Оплата канцелярии", isLocked: false, costNature: "opex" },
		4: { name: "Оплата комплектации и расходных материалов", isLocked: false, costNature: "direct_cogs" },
		5: { name: "Оплата материалов / работ", isLocked: false, costNature: "direct_cogs" },
		6: { name: "Оплата расходов по рекламе и маркетингу", isLocked: false, costNature: "opex" },
		7: { name: "Оплата расходов по услугам связи", isLocked: false, costNature: "opex" },
		8: { name: "Средства под отчет", isLocked: true, costNature: "opex" },
		9: { name: "Транспортные расходы", isLocked: false, costNature: "opex" },
		10: { name: "Хозяйственные нужды", isLocked: false, costNature: "opex" },
		11: { name: "Оплата услуг лаборатории (ЗТЛ)", isLocked: true, costNature: "direct_cogs" },
		12: { name: "Аренда помещения", isLocked: false, costNature: "opex" },
		100: { name: "Аренда помещения", isLocked: false, costNature: "opex" },
	};

	const expenseSumsKop: Record<number, number> = {
		1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 11: 0, 12: 0,
	};

	let totalExpensesKop = 0;

	for (const e of input.expenses) {
		const amtRub = Math.max(0, e.amountRub);
		const amtKop = rubToKopecks(amtRub);
		const normalizedId = e.reasonId === 100 ? 12 : e.reasonId;
		if (normalizedId in expenseSumsKop) {
			expenseSumsKop[normalizedId] = (expenseSumsKop[normalizedId] || 0) + amtKop;
		}
		totalExpensesKop += amtKop;
	}

	// Если передан расчетный ФОТ врачей от сделки (COGS)
	const currentSalaryKop = expenseSumsKop[1] ?? 0;
	let directDoctorPieceRateKop = currentSalaryKop;
	let adminStaffPayrollKop = 0;

	if (input.doctorPieceRatePayrollRub !== undefined && input.doctorPieceRatePayrollRub >= 0) {
		const inputDoctorPieceRateKop = rubToKopecks(input.doctorPieceRatePayrollRub);
		if (inputDoctorPieceRateKop > currentSalaryKop) {
			const diffKop = inputDoctorPieceRateKop - currentSalaryKop;
			expenseSumsKop[1] = inputDoctorPieceRateKop;
			totalExpensesKop += diffKop;
			directDoctorPieceRateKop = inputDoctorPieceRateKop;
			adminStaffPayrollKop = 0;
		} else {
			directDoctorPieceRateKop = inputDoctorPieceRateKop;
			adminStaffPayrollKop = currentSalaryKop - inputDoctorPieceRateKop;
		}
	}

	const totalExpensesRub = kopecksToRub(totalExpensesKop);

	const statutoryExpenses: StatutoryExpenseRow[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((id) => {
		const meta = STATUTORY_NAMES[id] || { name: `Статья ${id}`, isLocked: false, costNature: "opex" as const };
		const amtKop = expenseSumsKop[id] || 0;
		const amtRub = kopecksToRub(amtKop);
		const costNature = id === 1 && adminStaffPayrollKop > 0 && directDoctorPieceRateKop === 0
			? ("opex" as const)
			: meta.costNature;
		return {
			reasonId: id,
			titleRu: meta.name,
			isLocked: meta.isLocked,
			amountRub: amtRub,
			shareOfExpensesPct: totalExpensesKop > 0 ? calculateKopecksSharePercent(amtKop, totalExpensesKop) : null,
			costNature,
		};
	});

	// 3. Расчет себестоимости лечения (COGS) в копейках
	const directLabCostKop = expenseSumsKop[11] || 0;
	const directMaterialsCostKop = (expenseSumsKop[4] || 0) + (expenseSumsKop[5] || 0);
	const totalCogsKop = directLabCostKop + directMaterialsCostKop + directDoctorPieceRateKop;

	const directLabCostRub = kopecksToRub(directLabCostKop);
	const directMaterialsCostRub = kopecksToRub(directMaterialsCostKop);
	const directDoctorPieceRateRub = kopecksToRub(directDoctorPieceRateKop);
	const totalCogsRub = kopecksToRub(totalCogsKop);

	const grossProfitKop = grossRevenueKop - totalCogsKop;
	const grossProfitRub = kopecksToRub(grossProfitKop);
	const grossMarginPct = grossRevenueKop > 0
		? calculateKopecksSharePercent(grossProfitKop, grossRevenueKop)
		: null;

	// Маржинальность направлений (Specialty Margins)
	const departmentRevenue: DepartmentRevenueItem[] = CLINICAL_SPECIALTY_DEPARTMENTS.map((dept) => {
		const info = deptSumsKop[dept];
		const sumRub = kopecksToRub(info.sumKop);

		// Расчет прямых затрат направления
		let deptDirectCostsKop = 0;
		const explicitDeptCost = input.departmentDirectCosts?.[dept];
		if (explicitDeptCost !== undefined) {
			deptDirectCostsKop = rubToKopecks(explicitDeptCost);
		} else if (grossRevenueKop > 0 && totalCogsKop > 0) {
			// Пропорциональное распределение COGS по выручке через точный BigInt
			deptDirectCostsKop = proportionalShareKopecks(info.sumKop, grossRevenueKop, totalCogsKop);
		}

		const deptDirectCostsRub = kopecksToRub(deptDirectCostsKop);
		const deptMarginKop = info.sumKop - deptDirectCostsKop;
		const deptMarginRub = kopecksToRub(deptMarginKop);
		const deptMarginPct = info.sumKop > 0
			? calculateKopecksSharePercent(deptMarginKop, info.sumKop)
			: null;

		return {
			department: dept,
			titleRu: DEPARTMENT_METADATA_RU[dept].label,
			revenueRub: sumRub,
			sharePct: grossRevenueKop > 0 ? calculateKopecksSharePercent(info.sumKop, grossRevenueKop) : null,
			servicesCount: info.count,
			averageBillRub: info.count > 0 ? Math.round(sumRub / info.count) : 0,
			directCostsRub: deptDirectCostsRub,
			marginRub: deptMarginRub,
			marginPct: deptMarginPct,
		};
	});

	const cashBoxRevenue: CashBoxRevenueItem[] = Object.entries(boxSumsKop).map(([bId, b]) => {
		const sumRub = kopecksToRub(b.sumKop);
		return {
			boxId: bId,
			boxName: b.name,
			boxType: b.type,
			revenueRub: sumRub,
			sharePct: grossRevenueKop > 0 ? calculateKopecksSharePercent(b.sumKop, grossRevenueKop) : null,
			paymentsCount: b.count,
		};
	});

	// 4. Операционные затраты (OPEX) в копейках
	const opexReasons = [3, 6, 7, 8, 9, 10, 12];
	const baseOpexKop = opexReasons.reduce((acc, rId) => acc + (expenseSumsKop[rId] || 0), 0);
	const totalOpexKop = baseOpexKop + adminStaffPayrollKop;
	const totalOpexRub = kopecksToRub(totalOpexKop);
	const adminStaffPayrollRub = kopecksToRub(adminStaffPayrollKop);

	// 5. EBITDA и Чистая прибыль в копейках
	const ebitdaKop = grossProfitKop - totalOpexKop;
	const ebitdaRub = kopecksToRub(ebitdaKop);
	const ebitdaMarginPct = grossRevenueKop > 0
		? calculateKopecksSharePercent(ebitdaKop, grossRevenueKop)
		: null;

	const taxesKop = expenseSumsKop[2] || 0;
	const taxesRub = kopecksToRub(taxesKop);

	const netProfitKop = ebitdaKop - taxesKop;
	const netProfitRub = kopecksToRub(netProfitKop);
	const netMarginPct = grossRevenueKop > 0
		? calculateKopecksSharePercent(netProfitKop, grossRevenueKop)
		: null;

	// 6. CVP Анализ точки безубыточности (Break-Even Analysis)
	const fixedCostsKop = totalOpexKop + taxesKop; // Постоянные расходы клиники
	const variableCostsKop = totalCogsKop;          // Переменные расходы (COGS)
	const contributionMarginKop = grossRevenueKop - variableCostsKop; // Маржинальный доход (Gross Profit)
	const rawContributionMarginRatio = grossRevenueKop > 0
		? contributionMarginKop / grossRevenueKop
		: null;
	const contributionMarginRatio = rawContributionMarginRatio === null
		? null
		: (() => {
				const rounded = Number(rawContributionMarginRatio.toFixed(3));
				return Object.is(rounded, -0) ? 0 : rounded;
			})();

	let breakEvenRevenueKop: number | null = null;
	if (
		contributionMarginRatio !== null &&
		contributionMarginRatio > 0 &&
		rawContributionMarginRatio !== null &&
		rawContributionMarginRatio > 0
	) {
		breakEvenRevenueKop = fixedCostsKop > 0 ? Math.round(fixedCostsKop / rawContributionMarginRatio) : 0;
	}
	const breakEvenRevenueRub = breakEvenRevenueKop !== null ? kopecksToRub(breakEvenRevenueKop) : null;

	const totalPaymentsCount = input.payments.length;
	const avgVisitBillKop = totalPaymentsCount > 0 ? Math.round(grossRevenueKop / totalPaymentsCount) : 0;
	const breakEvenVisitsCount = breakEvenRevenueKop !== null && avgVisitBillKop > 0
		? Math.ceil(breakEvenRevenueKop / avgVisitBillKop)
		: null;

	const marginOfSafetyKop = breakEvenRevenueKop !== null
		? Math.max(0, grossRevenueKop - breakEvenRevenueKop)
		: 0;
	const marginOfSafetyRub = kopecksToRub(marginOfSafetyKop);
	const marginOfSafetyPct = grossRevenueKop > 0 && breakEvenRevenueKop !== null
		? calculateKopecksSharePercent(marginOfSafetyKop, grossRevenueKop)
		: null;

	const breakEven: BreakEvenAnalysis = {
		fixedCostsRub: kopecksToRub(fixedCostsKop),
		variableCostsRub: kopecksToRub(variableCostsKop),
		contributionMarginRub: kopecksToRub(contributionMarginKop),
		contributionMarginRatio,
		breakEvenRevenueRub,
		breakEvenVisitsCount,
		marginOfSafetyRub,
		marginOfSafetyPct,
		isBreakEvenReached:
			breakEvenRevenueKop !== null &&
			breakEvenRevenueKop > 0 &&
			grossRevenueKop >= breakEvenRevenueKop,
	};

	// 7. Юнит-экономика стоматологических кресел (Chair Unit Economics; 0 кресел -> null без фантомного кресла)
	const chairCfg = input.chairEconomics || {};
	const explicitChairsCount = chairCfg.activeChairsCount;
	const activeChairsCount =
		explicitChairsCount !== undefined
			? Math.max(0, explicitChairsCount)
			: (chairCfg.chairs?.length ?? 0);
	const operatingDays = Math.max(1, chairCfg.operatingDays ?? 26);
	const operatingHoursPerDay = Math.max(1, chairCfg.operatingHoursPerDay ?? 12);
	const totalOperatingHours = activeChairsCount * operatingDays * operatingHoursPerDay;

	// Если есть детальные кресла в инпуте
	let chairsList: ChairUnitEconomicsItem[] = [];
	let totalOccupiedHours = 0;

	if (activeChairsCount === 0) {
		totalOccupiedHours = chairCfg.occupiedHours ?? 0;
		chairsList = [];
	} else if (chairCfg.chairs && chairCfg.chairs.length > 0) {
		const chairsCount = chairCfg.chairs.length;
		chairsList = chairCfg.chairs.map((c) => {
			const opHours = c.operatingHours ?? operatingDays * operatingHoursPerDay;
			const occHours = c.occupiedHours ?? 0;
			totalOccupiedHours += occHours;
			const occPct = opHours > 0 ? Number(((occHours / opHours) * 100).toFixed(1)) : 0;
			const revRub = c.revenueRub ?? (grossRevenueRub / chairsCount);
			const costRub = totalExpensesRub / activeChairsCount;
			const pRub = revRub - costRub;
			return {
				chairId: c.chairId,
				chairName: c.chairName,
				roomName: c.roomName,
				operatingHours: opHours,
				occupiedHours: occHours,
				occupancyRatePct: occPct,
				revenueRub: Math.round(revRub),
				costRub: Math.round(costRub),
				profitRub: Math.round(pRub),
			};
		});
	} else {
		// Оценка загрузки по числу визитов (в среднем 1 час на визит)
		totalOccupiedHours = chairCfg.occupiedHours ?? Math.min(totalPaymentsCount, totalOperatingHours);
		const revPerChair = Math.round(grossRevenueRub / activeChairsCount);
		const costPerChair = Math.round(totalExpensesRub / activeChairsCount);
		const profitPerChair = Math.round(netProfitRub / activeChairsCount);
		const occPct = totalOperatingHours > 0
			? Number(((totalOccupiedHours / totalOperatingHours) * 100).toFixed(1))
			: 0;

		chairsList = Array.from({ length: activeChairsCount }).map((_, idx) => ({
			chairId: `chair-${idx + 1}`,
			chairName: `Установка №${idx + 1}`,
			operatingHours: Math.round(totalOperatingHours / activeChairsCount),
			occupiedHours: Math.round(totalOccupiedHours / activeChairsCount),
			occupancyRatePct: occPct,
			revenueRub: revPerChair,
			costRub: costPerChair,
			profitRub: profitPerChair,
		}));
	}

	const costPerAvailableChairHourRub = totalOperatingHours > 0
		? Math.round(totalExpensesRub / totalOperatingHours)
		: null;
	const costPerOccupiedChairHourRub =
		activeChairsCount > 0 && totalOccupiedHours > 0
			? Math.round(totalExpensesRub / totalOccupiedHours)
			: null;
	const revenuePerChairRub = activeChairsCount > 0
		? Math.round(grossRevenueRub / activeChairsCount)
		: null;
	const profitPerChairRub = activeChairsCount > 0
		? Math.round(netProfitRub / activeChairsCount)
		: null;
	const chairOccupancyRatePct = totalOperatingHours > 0
		? Number(((totalOccupiedHours / totalOperatingHours) * 100).toFixed(1))
		: null;

	const chairEconomics: ChairEconomicsSummary = {
		activeChairsCount,
		totalOperatingHours,
		totalOccupiedHours,
		chairOccupancyRatePct,
		costPerAvailableChairHourRub,
		costPerOccupiedChairHourRub,
		revenuePerChairRub,
		profitPerChairRub,
		chairs: chairsList,
	};

	return {
		period: input.period,
		clinicName: input.clinicName?.trim() || "",
		grossRevenueRub,
		departmentRevenue,
		cashBoxRevenue,
		directLabCostRub,
		directMaterialsCostRub,
		directDoctorPieceRateRub,
		totalCogsRub,
		grossProfitRub,
		grossMarginPct,
		statutoryExpenses,
		adminStaffPayrollRub,
		totalOpexRub,
		ebitdaRub,
		ebitdaMarginPct,
		taxesRub,
		netProfitRub,
		netMarginPct,
		isProfitable: netProfitRub >= 0,
		totalExpensesRub,
		breakEven,
		chairEconomics,
	};
}
