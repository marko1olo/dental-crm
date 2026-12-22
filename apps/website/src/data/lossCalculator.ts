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

/** Границы входов калькулятора — единый SSOT (докстринг, клэмп и слайдер читают одни константы). */
export const AVG_CHECK_RUBLES_MIN = 1_500;
export const AVG_CHECK_RUBLES_MAX = 150_000;
export const CHAIRS_COUNT_MIN = 1;
export const CHAIRS_COUNT_MAX = 15;
export const PRIMARY_PATIENTS_MIN = 5;
export const PRIMARY_PATIENTS_MAX = 500;

export interface LossCalculatorInput {
	/** Количество стоматологических кресел (CHAIRS_COUNT_MIN..CHAIRS_COUNT_MAX) */
	readonly chairsCount: number;
	/** Средний чек визита / лечения в рублях (AVG_CHECK_RUBLES_MIN..AVG_CHECK_RUBLES_MAX) */
	readonly avgCheckRubles: number;
	/** Первичных пациентов в месяц (PRIMARY_PATIENTS_MIN..PRIMARY_PATIENTS_MAX) */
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
 * Консервативный детерминированный расчёт упущенной выручки клиники в целых копейках.
 * Формула:
 * 1) Зависшие планы: 14% первичных пациентов не доходят до старта плана без 3-тарифной
 *    сметы и напоминаний; потенциал комплекса — 180% (×1.8) среднего чека первичной базы.
 * 2) Пустые окна от отмен: 2 потерянных окна на кресло в месяц × 75% среднего чека.
 * 3) Пропущенные профосмотры: 3.5 визита на кресло в месяц (350 б.п. базы кресла) × 60% чека.
 * Входные значения клэмпятся: кресла CHAIRS_COUNT_MIN..CHAIRS_COUNT_MAX, чек
 * AVG_CHECK_RUBLES_MIN..AVG_CHECK_RUBLES_MAX, пациенты PRIMARY_PATIENTS_MIN..PRIMARY_PATIENTS_MAX.
 */
export function calculateClinicLoss(input: LossCalculatorInput): LossCalculatorResult {
	const chairsCount = Math.max(CHAIRS_COUNT_MIN, Math.min(CHAIRS_COUNT_MAX, Math.round(input.chairsCount)));
	const avgCheckRubles = Math.max(AVG_CHECK_RUBLES_MIN, Math.min(AVG_CHECK_RUBLES_MAX, Math.round(input.avgCheckRubles)));
	const primaryPatientsPerMonth = Math.max(PRIMARY_PATIENTS_MIN, Math.min(PRIMARY_PATIENTS_MAX, Math.round(input.primaryPatientsPerMonth)));

	const avgCheckKopecks = rublesToKopecks(avgCheckRubles);

	// 1. Зависшие комплексные планы (в базисных пунктах: 14% от (primary * 1.8 * avgCheck))
	const primaryBaseKopecks = multiplyKopecks(avgCheckKopecks, primaryPatientsPerMonth);
	const complexPotentialKopecks = percentageOfKopecks(primaryBaseKopecks, basisPointsFromPercent(180));
	const stalledPlansLossKopecks = percentageOfKopecks(complexPotentialKopecks, basisPointsFromPercent(14));

	// 2. Пустые окна от отмен (2 окна на кресло в месяц * 75% среднего чека)
	const chairSlotsBase = multiplyKopecks(avgCheckKopecks, chairsCount * 2);
	const emptySlotsLossKopecks = percentageOfKopecks(chairSlotsBase, basisPointsFromPercent(75));

	// 3. Пропущенные 6-месячные профосмотры и спящая база (3.5 визита на кресло * 60% чека)
	const recallVisitsBase = multiplyKopecks(avgCheckKopecks, chairsCount);
	const recallScaled = percentageOfKopecks(recallVisitsBase, basisPointsFromPercent(350));
	const missedRecallsLossKopecks = percentageOfKopecks(recallScaled, basisPointsFromPercent(60));

	const totalMonthlyLeakKopecks = sumKopecks([
		stalledPlansLossKopecks,
		emptySlotsLossKopecks,
		missedRecallsLossKopecks,
	]);

	// Консервативная оценка возврата при подключении авто-возврата DENTE: 45% в год
	const annualLeak = multiplyKopecks(totalMonthlyLeakKopecks, 12);
	const annualRecoverableKopecks = percentageOfKopecks(annualLeak, basisPointsFromPercent(45));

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
