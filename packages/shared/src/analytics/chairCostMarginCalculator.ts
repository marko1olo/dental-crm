/**
 * chairCostMarginCalculator.ts — Калькулятор честной себестоимости кресла и маржи врача.
 *
 * Standalone виральный калькулятор юнит-экономики для владельцев клиник, главврачей
 * и врачей-арендаторов стоматологических кабинетов в РФ/СНГ.
 *
 * Решает острую боль рынка:
 * 1. Иллюзия «высокого оборота»: клиника делает 3M ₽ выручки, а на счетах владельца остаётся 150к ₽.
 * 2. Споры клиники и врача: обоснование сдельной ставки (вычет ЗТЛ и расходников по Mandate 8e).
 * 3. Ловушка скидок: скидка 10% пациенту уничтожает до 50% чистой маржи клиники.
 * 4. Затянутые приёмы: почему задержка на 30 минут делает терапию глубокого кариеса убыточной.
 */

import { z } from "zod";
import { calculateChairHourCost } from "../finance/clinicExpensesEngine.js";
import { kopecksToRub, rubToKopecks } from "../fiscal/kopecksArithmetic.js";
import {
	calculateKopecksSharePercent,
	formatKopecksCompactSpacedRu,
	kopecksSub,
	multiplyKopecks,
	sumKopecks,
	toExactKopecks,
} from "../money.js";

// ─── 1. ВХОДНЫЕ ПАРАМЕТРЫ КЛИНИКИ И ПРОЦЕДУРЫ ─────────────────────────────────

export const clinicOverheadInputSchema = z.object({
	/** Количество действующих кресел в клинике */
	activeChairsCount: z.number().int().min(1).default(3),
	/** Рабочих дней клиники в месяц */
	workingDaysPerMonth: z.number().int().min(1).max(31).default(30),
	/** Часов работы клиники в день (например, с 09:00 до 21:00 = 12 часов) */
	workingHoursPerDay: z.number().min(4).max(24).default(12),
	/** Средняя плановая загрузка кресел (0.3..0.9, дефолт 0.65 = 65%) */
	chairUtilizationRate: z.number().min(0.1).max(1).default(0.65),

	// Ежемесячные постоянные расходы клиники (Fixed Overhead, руб./мес):
	/** Аренда помещения клиники */
	monthlyRentRub: z.number().nonnegative().default(350_000),
	/** Коммунальные услуги, интернет, охрана, вывоз медотходов класса Б */
	monthlyUtilitiesRub: z.number().nonnegative().default(45_000),
	/** ФОТ администраторов, санитарок, ЦСО-медсестер, бухгалтера (оклады) */
	monthlyAdministrativePayrollRub: z.number().nonnegative().default(280_000),
	/** Амортизация оборудования клиники и резерв на ТО (установки, компрессор, автоклав) */
	monthlyEquipmentDepreciationRub: z.number().nonnegative().default(120_000),
	/** Расходники стерилизации и дезинфекции SanPiN (крафт-пакеты, дезрастворы, барьеры) */
	monthlySanpinSterilizationRub: z.number().nonnegative().default(60_000),
	/** Маркетинг, реклама, телефония, налоги УСН/патент */
	monthlyMarketingAndOtherRub: z.number().nonnegative().default(150_000),
}).strict();
export type ClinicOverheadInput = z.infer<typeof clinicOverheadInputSchema>;

export const procedureEconomicsInputSchema = z.object({
	/** Название процедуры для калькуляции (например, "Реставрация зуба Estelite" или "Циркониевая коронка") */
	procedureName: z.string().default("Лечение кариеса (реставрация)"),
	/** Длительность процедуры в минутах (кресло-минуты) */
	durationMinutes: z.number().int().min(10).max(480).default(60),
	/** Прейскурантная стоимость процедуры для пациента (руб.) */
	patientPriceRub: z.number().positive().default(7_500),
	/** Скидка пациенту (0..0.5 = 0%..50%) */
	discountRate: z.number().min(0).max(0.5).default(0),

	// Переменные прямые затраты:
	/** Прямые расходные материалы на процедуру (анестетик, оптрагейт, композит, полировка, боры, руб.) */
	directConsumablesRub: z.number().nonnegative().default(1_200),
	/** Себестоимость зуботехнической лаборатории ЗТЛ (0 если терапия, руб.) */
	labTechnicianCostRub: z.number().nonnegative().default(0),

	// Модель оплаты труда врача:
	/** Процент врача от сдельной базы (например, 25% = 0.25) */
	doctorCommissionRate: z.number().min(0).max(0.7).default(0.25),
	/** Вычитать ли себестоимость ЗТЛ из базы расчета ЗП врача (Mandate 8e: true) */
	deductLabFromDoctorBase: z.boolean().default(true),
	/** Процент ассистента или фиксированная оплата за процедуру (руб.) */
	assistantFeeRub: z.number().nonnegative().default(400),
	/** Ставка эквайринга по картам / СБП (0.015 = 1.5%) */
	acquiringRate: z.number().min(0).max(0.05).default(0.015),
}).strict();
export type ProcedureEconomicsInput = z.infer<typeof procedureEconomicsInputSchema>;

// ─── 2. РЕЗУЛЬТАТЫ КАЛЬКУЛЯЦИИ ────────────────────────────────────────────────

export interface ChairHourlyCostResult {
	totalMonthlyFixedOverheadRub: number;
	totalAvailableChairHoursPerMonth: number;
	actualOccupiedChairHoursPerMonth: number;
	/** Себестоимость 1 часа доступного кресла (руб./час) */
	hourlyCostNominalRub: number;
	/** Себестоимость 1 часа фактически занятого кресла с учетом загрузки (руб./час) — ключевая цифра! */
	hourlyCostRealOccupiedRub: number;
	/** Себестоимость 1 минуты занятого кресла (руб./мин) */
	minuteCostRealOccupiedRub: number;
	/** Канонические поля в целых копейках (Мандат 8i) */
	totalMonthlyFixedOverheadKopecks?: number;
	hourlyCostNominalKopecks?: number;
	hourlyCostRealOccupiedKopecks?: number;
	minuteCostRealOccupiedKopecks?: number;
}

export interface ProcedureEconomicsResult {
	procedureName: string;
	durationMinutes: number;
	nominalPatientPriceRub: number;
	actualPatientPriceRub: number;
	discountAmountRub: number;

	// Структура затрат на процедуру:
	directConsumablesRub: number;
	labTechnicianCostRub: number;
	chairOverheadCostRub: number; // Стоимость простоя/работы кресла за время процедуры
	acquiringFeeRub: number;
	assistantFeeRub: number;
	doctorWageBaseRub: number;
	doctorEarningsRub: number;
	totalProcedureCostRub: number; // Сумма всех издержек клиники

	// Финансовый итог клиники:
	clinicNetProfitRub: number;
	clinicNetMarginPercent: number;
	clinicHourlyProfitabilityRub: number;
	isLossMaking: boolean;

	// Аналитика и радар скрытых убытков:
	breakEvenMinimumPriceRub: number;
	discountProfitErosionPercent: number; // Какую долю чистой прибыли съела скидка
	prolongationCostPer30MinRub: number;   // Убыток от задержки приёма на 30 мин
	executiveDiagnosticRu: string;

	// Точные значения в целых копейках (без промежуточного округления до рубля):
	nominalPatientPriceKopecks?: number;
	actualPatientPriceKopecks?: number;
	discountAmountKopecks?: number;
	chairOverheadCostKopecks?: number;
	acquiringFeeKopecks?: number;
	doctorWageBaseKopecks?: number;
	doctorEarningsKopecks?: number;
	totalProcedureCostKopecks?: number;
	clinicNetProfitKopecks?: number;
	clinicHourlyProfitabilityKopecks?: number;
	breakEvenMinimumPriceKopecks?: number;
	prolongationCostPer30MinKopecks?: number;
}

// ─── 3. ВЫЧИСЛИТЕЛЬНОЕ ЯДРО (FIRST PRINCIPLES) ────────────────────────────────

/**
 * Расчет честной почасовой себестоимости стоматологического кресла.
 * SSOT: Делегирует в канонический calculateChairHourCost (@dental/shared/finance) с гарантией целочисленных копеек.
 */
export function calculateChairHourlyCost(input: ClinicOverheadInput): ChairHourlyCostResult {
	const totalMonthlyFixedOverheadRub =
		input.monthlyRentRub +
		input.monthlyUtilitiesRub +
		input.monthlyAdministrativePayrollRub +
		input.monthlyEquipmentDepreciationRub +
		input.monthlySanpinSterilizationRub +
		input.monthlyMarketingAndOtherRub;

	const canonicalResult = calculateChairHourCost({
		activeChairsCount: input.activeChairsCount,
		operatingDaysPerMonth: input.workingDaysPerMonth,
		operatingHoursPerDay: input.workingHoursPerDay,
		targetOccupancyRate: input.chairUtilizationRate,
		monthlyExpenses: {
			generalOverheadKopecks: rubToKopecks(totalMonthlyFixedOverheadRub),
			directOperatoryKopecks: 0,
		},
	});

	const totalAvailableChairHoursPerMonth = canonicalResult.totalAvailableChairHours;
	const actualOccupiedChairHoursPerMonth = Math.round(canonicalResult.effectiveOccupiedChairHours);
	const hourlyCostNominalRub = Math.round(kopecksToRub(canonicalResult.costPerAvailableChairHourKopecks));
	const hourlyCostRealOccupiedRub = Math.round(kopecksToRub(canonicalResult.costPerOccupiedChairHourKopecks));
	const minuteCostRealOccupiedRub = kopecksToRub(canonicalResult.costPerOccupiedMinuteKopecks);

	return {
		totalMonthlyFixedOverheadRub,
		totalAvailableChairHoursPerMonth,
		actualOccupiedChairHoursPerMonth,
		hourlyCostNominalRub,
		hourlyCostRealOccupiedRub,
		minuteCostRealOccupiedRub,
		totalMonthlyFixedOverheadKopecks: canonicalResult.totalMonthlyExpensesKopecks,
		hourlyCostNominalKopecks: canonicalResult.costPerAvailableChairHourKopecks,
		hourlyCostRealOccupiedKopecks: canonicalResult.costPerOccupiedChairHourKopecks,
		minuteCostRealOccupiedKopecks: canonicalResult.costPerOccupiedMinuteKopecks,
	};
}

/**
 * Converts a fractional rate (0..1, e.g. 0.125 = 12.5%) into clamped integer basis points (0..10000).
 */
function rateToBasisPoints(rate: number): number {
	if (!Number.isFinite(rate) || rate <= 0) return 0;
	return Math.min(10_000, Math.max(0, Math.round(rate * 10_000)));
}

/**
 * Applies integer basis points to integer kopecks with half-up rounding, avoiding `* 100` / `/ 100` float drift.
 */
function applyRateBasisPoints(amountKopecks: number, basisPoints: number): number {
	if (!Number.isFinite(amountKopecks) || amountKopecks <= 0 || basisPoints <= 0) return 0;
	return Math.round((amountKopecks * basisPoints) / 10_000);
}

function formatBasisPointsPercent(basisPoints: number): string {
	const clamped = Math.min(10_000, Math.max(0, Math.round(basisPoints)));
	const whole = Math.floor(clamped / 100);
	const fraction = clamped % 100;
	if (fraction === 0) return String(whole);
	return `${whole}.${String(fraction).padStart(2, "0").replace(/0+$/, "")}`;
}

/**
 * Расчет юнит-экономики конкретной процедуры и чистой маржи клиники.
 */
export function calculateProcedureEconomics(
	overheadInput: ClinicOverheadInput,
	procInput: ProcedureEconomicsInput,
): ProcedureEconomicsResult {
	const chairCost = calculateChairHourlyCost(overheadInput);

	const discountBps = rateToBasisPoints(procInput.discountRate);
	const acquiringBps = rateToBasisPoints(procInput.acquiringRate);
	const doctorCommissionBps = rateToBasisPoints(procInput.doctorCommissionRate);

	const patientPriceKopecks = rubToKopecks(procInput.patientPriceRub);
	const discountAmountKopecks = toExactKopecks(
		applyRateBasisPoints(patientPriceKopecks, discountBps),
	);
	const actualPatientPriceKopecks = kopecksSub(patientPriceKopecks, discountAmountKopecks);

	const directConsumablesKopecks = rubToKopecks(procInput.directConsumablesRub);
	const labTechnicianCostKopecks = rubToKopecks(procInput.labTechnicianCostRub);
	const assistantFeeKopecks = rubToKopecks(procInput.assistantFeeRub);

	// Фиксированные накладные расходы кресла за длительность процедуры (целочисленные копейки)
	const minuteCostKopecks = toExactKopecks(
		chairCost.minuteCostRealOccupiedKopecks ?? rubToKopecks(chairCost.minuteCostRealOccupiedRub),
	);
	const chairOverheadCostKopecks = multiplyKopecks(minuteCostKopecks, procInput.durationMinutes);

	// Эквайринг в целых копейках
	const acquiringFeeKopecks = toExactKopecks(
		applyRateBasisPoints(actualPatientPriceKopecks, acquiringBps),
	);

	// База оплаты врача и его начисление в целых копейках
	const doctorWageBaseKopecks = procInput.deductLabFromDoctorBase
		? toExactKopecks(Math.max(0, kopecksSub(actualPatientPriceKopecks, labTechnicianCostKopecks)))
		: actualPatientPriceKopecks;
	const doctorEarningsKopecks = toExactKopecks(
		applyRateBasisPoints(doctorWageBaseKopecks, doctorCommissionBps),
	);

	// Итоговые затраты клиники в целых копейках
	const totalProcedureCostKopecks = sumKopecks([
		directConsumablesKopecks,
		labTechnicianCostKopecks,
		chairOverheadCostKopecks,
		acquiringFeeKopecks,
		assistantFeeKopecks,
		doctorEarningsKopecks,
	]);

	// Чистая прибыль клиники в целых копейках
	const clinicNetProfitKopecks = kopecksSub(actualPatientPriceKopecks, totalProcedureCostKopecks);
	const clinicNetMarginPercent = calculateKopecksSharePercent(
		clinicNetProfitKopecks,
		actualPatientPriceKopecks,
		1,
	);

	// Почасовая доходность клиники (нормализованная к 60 минутам)
	const clinicHourlyProfitabilityKopecks = toExactKopecks(
		procInput.durationMinutes > 0
			? Math.round((clinicNetProfitKopecks * 60) / procInput.durationMinutes)
			: clinicNetProfitKopecks,
	);

	const isLossMaking = clinicNetProfitKopecks < 0;

	// Расчет цены безубыточности (Break-Even) в копейках
	// Price * (1 - Acquiring - DocRate) = Consumables + ChairOverhead + Assistant + Lab * (1 - DocRate)
	const docRate = procInput.doctorCommissionRate;
	const acqRate = procInput.acquiringRate;
	const divisor = 1 - acqRate - docRate;
	const rawBreakEvenKopecks =
		divisor > 0
			? (directConsumablesKopecks +
					chairOverheadCostKopecks +
					assistantFeeKopecks +
					labTechnicianCostKopecks * (procInput.deductLabFromDoctorBase ? 1 - docRate : 1)) /
				divisor
			: totalProcedureCostKopecks;
	const breakEvenMinimumPriceKopecks = toExactKopecks(Math.round(rawBreakEvenKopecks));

	// Эрозия прибыли от скидки (целочисленные копейки до финала)
	const noDiscountBaseKopecks = procInput.deductLabFromDoctorBase
		? toExactKopecks(Math.max(0, kopecksSub(patientPriceKopecks, labTechnicianCostKopecks)))
		: patientPriceKopecks;
	const noDiscountDocKopecks = toExactKopecks(
		applyRateBasisPoints(noDiscountBaseKopecks, doctorCommissionBps),
	);
	const noDiscountAcqKopecks = toExactKopecks(
		applyRateBasisPoints(patientPriceKopecks, acquiringBps),
	);
	const noDiscountCostKopecks = sumKopecks([
		directConsumablesKopecks,
		labTechnicianCostKopecks,
		chairOverheadCostKopecks,
		noDiscountAcqKopecks,
		assistantFeeKopecks,
		noDiscountDocKopecks,
	]);
	const noDiscountProfitKopecks = kopecksSub(patientPriceKopecks, noDiscountCostKopecks);
	const discountProfitErosionPercent =
		noDiscountProfitKopecks > 0 && discountAmountKopecks > 0
			? Math.min(
					100,
					Math.round(
						((noDiscountProfitKopecks - clinicNetProfitKopecks) * 100) / noDiscountProfitKopecks,
					),
				)
			: 0;

	const prolongationCostPer30MinKopecks = multiplyKopecks(minuteCostKopecks, 30);

	const actualPatientPriceRub = kopecksToRub(actualPatientPriceKopecks);
	const discountAmountRub = kopecksToRub(discountAmountKopecks);
	const chairOverheadCostRub = kopecksToRub(chairOverheadCostKopecks);
	const acquiringFeeRub = kopecksToRub(acquiringFeeKopecks);
	const doctorWageBaseRub = kopecksToRub(doctorWageBaseKopecks);
	const doctorEarningsRub = kopecksToRub(doctorEarningsKopecks);
	const totalProcedureCostRub = kopecksToRub(totalProcedureCostKopecks);
	const clinicNetProfitRub = kopecksToRub(clinicNetProfitKopecks);
	const clinicHourlyProfitabilityRub = kopecksToRub(clinicHourlyProfitabilityKopecks);
	const breakEvenMinimumPriceRub = kopecksToRub(breakEvenMinimumPriceKopecks);
	const prolongationCostPer30MinRub = kopecksToRub(prolongationCostPer30MinKopecks);

	let executiveDiagnosticRu = `Маржинальность здоровая (${clinicNetMarginPercent}%).`;
	if (isLossMaking) {
		executiveDiagnosticRu = `ВНИМАНИЕ: Процедура убыточна! Клиника теряет ${formatKopecksCompactSpacedRu(Math.abs(clinicNetProfitKopecks))} на каждом приёме. Поднимите цену минимум до ${formatKopecksCompactSpacedRu(breakEvenMinimumPriceKopecks)}.`;
	} else if (clinicNetMarginPercent < 15) {
		executiveDiagnosticRu = `Критически низкая маржа (${clinicNetMarginPercent}%). Любая задержка на 15 мин уведет прием в минус.`;
	} else if (discountProfitErosionPercent >= 30) {
		executiveDiagnosticRu = `Скидка ${formatBasisPointsPercent(discountBps)}% уничтожила ${discountProfitErosionPercent}% чистой прибыли клиники!`;
	}

	return {
		procedureName: procInput.procedureName,
		durationMinutes: procInput.durationMinutes,
		nominalPatientPriceRub: procInput.patientPriceRub,
		actualPatientPriceRub,
		discountAmountRub,
		directConsumablesRub: procInput.directConsumablesRub,
		labTechnicianCostRub: procInput.labTechnicianCostRub,
		chairOverheadCostRub,
		acquiringFeeRub,
		assistantFeeRub: procInput.assistantFeeRub,
		doctorWageBaseRub,
		doctorEarningsRub,
		totalProcedureCostRub,
		clinicNetProfitRub,
		clinicNetMarginPercent,
		clinicHourlyProfitabilityRub,
		isLossMaking,
		breakEvenMinimumPriceRub,
		discountProfitErosionPercent,
		prolongationCostPer30MinRub,
		executiveDiagnosticRu,
		nominalPatientPriceKopecks: patientPriceKopecks,
		actualPatientPriceKopecks,
		discountAmountKopecks,
		chairOverheadCostKopecks,
		acquiringFeeKopecks,
		doctorWageBaseKopecks,
		doctorEarningsKopecks,
		totalProcedureCostKopecks,
		clinicNetProfitKopecks,
		clinicHourlyProfitabilityKopecks,
		breakEvenMinimumPriceKopecks,
		prolongationCostPer30MinKopecks,
	};
}
