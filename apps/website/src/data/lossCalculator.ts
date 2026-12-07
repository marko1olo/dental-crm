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
 * Консервативный детерминированный расчёт упущенной выручки клиники в целых копейках.
 * Формула:
 * 1) Зависшие планы: ~22% первичных пациентов не доходят до старта плана без 3-тарифной сметы и напоминаний;
 *    возвратный потенциал ~30% от этих случаев × средний чек × 1.8 (комплексное лечение).
 * 2) Пустые окна от отмен: 2.2 потерянных часа на кресло в месяц (при загрузке без авто-окна листа ожидания) × средний чек × 0.75.
 * 3) Пропущенные профосмотры: 6 визитов на кресло в месяц от активной базы × средний чек × 0.55.
 */
export function calculateClinicLoss(input: LossCalculatorInput): LossCalculatorResult {
	const chairsCount = Math.max(1, Math.min(15, Math.round(input.chairsCount)));
	const avgCheckRubles = Math.max(1_500, Math.min(150_000, Math.round(input.avgCheckRubles)));
	const primaryPatientsPerMonth = Math.max(5, Math.min(500, Math.round(input.primaryPatientsPerMonth)));

	const avgCheckKopecks = rublesToKopecks(avgCheckRubles);

	// 1. Зависшие комплексные планы (в базисных пунктах: 12% от (primary * 1.8 * avgCheck))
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
