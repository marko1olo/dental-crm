import { formatPlural } from "../../../../packages/shared/src/intl/pluralRules";
import {
	type Kopecks,
	basisPointsFromPercent,
	kopecksAdd,
	kopecksSub,
	multiplyKopecks,
	percentageOfKopecks,
	rublesToKopecks,
	sumKopecks,
	toExactKopecks,
} from "../lib/money";
import { COMPETITOR_TCO_DEFAULTS, calculateTariffQuote } from "./tariffsConfig";

export interface LossCalculatorInput {
	/** Количество стоматологических кресел (1..15) */
	readonly chairsCount: number;
	/** Средний чек визита / лечения в рублях (3 000..80 000) */
	readonly avgCheckRubles: number;
	/** Первичных пациентов в месяц (10..300) */
	readonly primaryPatientsPerMonth: number;
}

export interface LossCalculatorResult {
	readonly chairsCount: number;
	readonly avgCheckKopecks: Kopecks;
	readonly primaryPatientsPerMonth: number;
	/** Зависшие комплексные планы после КТ и консультаций (в копейках/мес) */
	readonly stalledPlansLossKopecks: Kopecks;
	/** Пустые окна от поздних отмен без автозаполнения листа ожидания (в копейках/мес) */
	readonly emptySlotsLossKopecks: Kopecks;
	/** Пропущенные 6-месячные профосмотры и спящие пациенты с депозитами (в копейках/мес) */
	readonly missedRecallsLossKopecks: Kopecks;
	/** Итого расчётная упущенная выручка в месяц (в копейках) */
	readonly totalMonthlyLeakKopecks: Kopecks;
	/** Расчётный возврат с помощью авто-контура DENTE за год (консервативно 45% от потерь) */
	readonly annualRecoverableKopecks: Kopecks;
	/** Годовая экономия на лицензии и допмодулях против типичной связки с платными аддонами */
	readonly annualTcoSavingsVsCompetitorKopecks: Kopecks;
	/** Рекомендуемый тариф DENTE и его цена в месяц (годовая оплата) */
	readonly recommendedTariffMonthlyKopecks: Kopecks;
	readonly recommendedTariffName: string;
	/** Сколько месяцев лицензии окупается уже первым возвращённым планом */
	readonly paybackMonthsEstimate: number;
}

/**
 * Открытые коэффициенты калькулятора потерь (SSOT для расчёта и блока «Как мы считаем»).
 * Любое изменение здесь автоматически отражается и в расчёте, и в раскрытой формуле на сайте.
 */
export const LOSS_CALCULATOR_ASSUMPTIONS = {
	/** Коэффициент комплексного плана относительно среднего чека визита (1.8× = 180%) */
	complexPlanMultiplierPct: 180,
	/** Доля комплексного потенциала первичных пациентов, зависающая без 3-тарифной сметы и напоминаний (14%) */
	stalledPlansSharePct: 14,
	/** Пустых окон в месяц на одно кресло из-за поздних отмен без листа ожидания */
	emptySlotsPerChairPerMonth: 2,
	/** Доля среднего чека в стоимости одного потерянного окна (75%) */
	emptySlotCheckSharePct: 75,
	/** Пропущенных полугодовых осмотров на кресло в месяц × 100% (3.5 визита = 350%) */
	missedRecallVisitsPerChairPct: 350,
	/** Доля среднего чека на повторном осмотре / профгигиене (60%) */
	missedRecallCheckSharePct: 60,
	/** Консервативная доля возврата при подключении контура DENTE (45%) */
	conservativeRecoverySharePct: 45,
	/** Оставшийся резерв роста клиники (55%) */
	growthReserveSharePct: 55,
} as const;

/**
 * Именительный падеж числа кресел: «1 кресло» / «2 кресла» / «3 кресла» / «5 кресел» / «11 кресел» / «21 кресло».
 */
export function formatChairsNominative(count: number): string {
	const safe = Math.max(1, Math.round(Number.isFinite(count) ? count : 1));
	return formatPlural("ru-RU", safe, {
		one: "{count} кресло",
		few: "{count} кресла",
		many: "{count} кресел",
		other: "{count} кресел",
	});
}

/**
 * Родительный падеж числа кресел для фраз вида «для 1 кресла» / «для 2 кресел» / «для 5 кресел».
 */
export function formatChairsGenitive(count: number): string {
	const safe = Math.max(1, Math.round(Number.isFinite(count) ? count : 1));
	return formatPlural("ru-RU", safe, {
		one: "{count} кресла",
		few: "{count} кресел",
		many: "{count} кресел",
		other: "{count} кресел",
	});
}

/**
 * Консервативный детерминированный расчёт упущенной выручки клиники в целых копейках.
 * Формула (коэффициенты берутся из LOSS_CALCULATOR_ASSUMPTIONS):
 * 1) Зависшие комплексные планы: первичные × средний чек × 1.8 × 14%.
 * 2) Пустые окна и неявки: кресла × 2 окна в месяц × 75% среднего чека.
 * 3) Потерянные повторные осмотры: кресла × 3.5 визита в месяц × 60% среднего чека.
 * 4) Консервативный возврат с DENTE: 45% от суммы трёх каналов.
 */
export function calculateClinicLoss(input: LossCalculatorInput): LossCalculatorResult {
	const chairsCount = Math.max(1, Math.min(15, Math.round(input.chairsCount)));
	const avgCheckRubles = Math.max(1_500, Math.min(150_000, Math.round(input.avgCheckRubles)));
	const primaryPatientsPerMonth = Math.max(5, Math.min(500, Math.round(input.primaryPatientsPerMonth)));

	const avgCheckKopecks = rublesToKopecks(avgCheckRubles);

	// 1. Зависшие комплексные планы (primary * 1.8 * avgCheck * 14%)
	const primaryBaseKopecks = multiplyKopecks(avgCheckKopecks, primaryPatientsPerMonth);
	const complexPotentialKopecks = percentageOfKopecks(
		primaryBaseKopecks,
		basisPointsFromPercent(LOSS_CALCULATOR_ASSUMPTIONS.complexPlanMultiplierPct),
	);
	const stalledPlansLossKopecks = percentageOfKopecks(
		complexPotentialKopecks,
		basisPointsFromPercent(LOSS_CALCULATOR_ASSUMPTIONS.stalledPlansSharePct),
	);

	// 2. Пустые окна от отмен (2 окна на кресло в месяц * 75% среднего чека)
	const chairSlotsBase = multiplyKopecks(
		avgCheckKopecks,
		chairsCount * LOSS_CALCULATOR_ASSUMPTIONS.emptySlotsPerChairPerMonth,
	);
	const emptySlotsLossKopecks = percentageOfKopecks(
		chairSlotsBase,
		basisPointsFromPercent(LOSS_CALCULATOR_ASSUMPTIONS.emptySlotCheckSharePct),
	);

	// 3. Пропущенные 6-месячные профосмотры и спящая база (3.5 визита на кресло * 60% чека)
	const recallVisitsBase = multiplyKopecks(avgCheckKopecks, chairsCount);
	const recallScaled = percentageOfKopecks(
		recallVisitsBase,
		basisPointsFromPercent(LOSS_CALCULATOR_ASSUMPTIONS.missedRecallVisitsPerChairPct),
	);
	const missedRecallsLossKopecks = percentageOfKopecks(
		recallScaled,
		basisPointsFromPercent(LOSS_CALCULATOR_ASSUMPTIONS.missedRecallCheckSharePct),
	);

	const totalMonthlyLeakKopecks = sumKopecks([
		stalledPlansLossKopecks,
		emptySlotsLossKopecks,
		missedRecallsLossKopecks,
	]);

	// Консервативная оценка возврата при подключении контура DENTE: 45% в год
	const annualLeak = multiplyKopecks(totalMonthlyLeakKopecks, 12);
	const annualRecoverableKopecks = percentageOfKopecks(
		annualLeak,
		basisPointsFromPercent(LOSS_CALCULATOR_ASSUMPTIONS.conservativeRecoverySharePct),
	);

	// Рекомендуемый тариф DENTE
	const tariffCode = chairsCount <= 3 ? "solo_1_3" : chairsCount <= 10 ? "clinic_pro" : "network_enterprise";
	const quote = calculateTariffQuote({
		tariffCode,
		chairsCount,
		periodMonths: 12,
	});

	// Сравнение TCO за год: конкурент (база + внедрение + платный анализ снимков + платный контроль звонков + мобильное приложение)
	const competitorMonthly = sumKopecks([
		COMPETITOR_TCO_DEFAULTS.dentalProBaseMonthlyKopecks,
		COMPETITOR_TCO_DEFAULTS.dentalProAiImagingMonthlyKopecks,
		COMPETITOR_TCO_DEFAULTS.dentalProAiCallsMonthlyKopecks,
		COMPETITOR_TCO_DEFAULTS.competitorWhiteLabelAppMonthlyKopecks,
	]);
	const competitorAnnual = kopecksAdd(
		multiplyKopecks(competitorMonthly, 12),
		COMPETITOR_TCO_DEFAULTS.dentalProOnboardingOnceKopecks,
	);
	const denteAnnual = quote.totalPayableKopecks;
	const annualTcoSavingsVsCompetitorKopecks =
		competitorAnnual > denteAnnual
			? kopecksSub(competitorAnnual, denteAnnual)
			: toExactKopecks(0);

	const recommendedTariffName =
		tariffCode === "solo_1_3"
			? "Соло и кабинет"
			: tariffCode === "clinic_pro"
			? "Клиника Про"
			: "Сеть и центр";

	const monthlyPrice = Math.max(1, quote.effectiveMonthlyKopecks);
	const paybackMonthsEstimate = Math.max(1, Math.round(totalMonthlyLeakKopecks / monthlyPrice));

	return {
		chairsCount,
		avgCheckKopecks,
		primaryPatientsPerMonth,
		stalledPlansLossKopecks,
		emptySlotsLossKopecks,
		missedRecallsLossKopecks,
		totalMonthlyLeakKopecks,
		annualRecoverableKopecks,
		annualTcoSavingsVsCompetitorKopecks,
		recommendedTariffMonthlyKopecks: quote.effectiveMonthlyKopecks,
		recommendedTariffName,
		paybackMonthsEstimate,
	};
}
