import {
	type Kopecks,
	basisPointsFromPercent,
	formatWebsiteRubles,
	kopecksMul,
	kopecksSub,
	multiplyKopecks,
	percentageOfKopecks,
	rublesToKopecks,
	toExactKopecks,
} from "../lib/money";

export type TariffCode = "start_free" | "solo_1_3" | "clinic_pro" | "network_enterprise";
export type BillingPeriodMonths = 1 | 6 | 12;
export type DeploymentMode = "desktop_local" | "cloud_saas" | "hybrid";

export interface TariffPlanDef {
	readonly code: TariffCode;
	readonly name: string;
	readonly subtitle: string;
	readonly chairsLabel: string;
	readonly minChairs: number;
	readonly maxChairs: number;
	readonly monthlyPriceKopecks: Kopecks;
	readonly annualMonthlyPriceKopecks: Kopecks;
	readonly extraChairMonthlyKopecks: Kopecks;
	readonly includedPatientsLimit: number | null;
	readonly features: readonly string[];
	readonly highlighted: boolean;
	readonly ctaLabel: string;
}

export const TARIFF_PLANS: readonly TariffPlanDef[] = [
	{
		code: "start_free",
		name: "Старт",
		subtitle: "Для первого знакомства и частного приёма без ограничения по времени",
		chairsLabel: "1 кресло, до 30 пациентов",
		minChairs: 1,
		maxChairs: 1,
		monthlyPriceKopecks: toExactKopecks(0),
		annualMonthlyPriceKopecks: toExactKopecks(0),
		extraChairMonthlyKopecks: toExactKopecks(0),
		includedPatientsLimit: 30,
		features: [
			"2.5D зубная формула и быстрый дневник приёма",
			"Расписание и онлайн-запись без комиссии",
			"Справка 13% для ФНС и печать А4",
			"Импорт прайса из Excel за 3 минуты",
		],
		highlighted: false,
		ctaLabel: "Начать бесплатно",
	},
	{
		code: "solo_1_3",
		name: "Соло и кабинет",
		subtitle: "Чистый режим для врача или команды до 3 кресел без лишних панелей",
		chairsLabel: "1–3 кресла",
		minChairs: 1,
		maxChairs: 3,
		monthlyPriceKopecks: rublesToKopecks(4_900),
		annualMonthlyPriceKopecks: rublesToKopecks(3_900),
		extraChairMonthlyKopecks: toExactKopecks(0),
		includedPatientsLimit: null,
		features: [
			"Без обязательного ассистента и без платы за администратора",
			"Голосовой ввод медкарты и сметы Эконом / Оптимум / Премиум",
			"Бесплатное приложение клиники для пациентов (0 ₽ вместо 10 000 ₽)",
			"Локальная работа на ПК без интернета и авто-резервные копии",
		],
		highlighted: false,
		ctaLabel: "Выбрать Соло",
	},
	{
		code: "clinic_pro",
		name: "Клиника Про",
		subtitle: "Полный возвратный контур, склад, лаборатория и зарплата врачей",
		chairsLabel: "до 10 кресел",
		minChairs: 1,
		maxChairs: 10,
		monthlyPriceKopecks: rublesToKopecks(6_500),
		annualMonthlyPriceKopecks: rublesToKopecks(5_200),
		extraChairMonthlyKopecks: rublesToKopecks(600),
		includedPatientsLimit: null,
		features: [
			"Автовозврат пациентов из незакрытых планов и листа ожидания",
			"Расчёт зарплаты врачей (с вычетом материалов и лаборатории)",
			"Передача данных в ЕГИСЗ, МДЛП, кассы и автосверка терминалов",
			"Защита базы пациентов от выгрузки и скрытие номеров телефонов",
		],
		highlighted: true,
		ctaLabel: "Подключить Клинику Про",
	},
	{
		code: "network_enterprise",
		name: "Сеть и центр",
		subtitle: "Несколько филиалов и юрлиц со сводным балансом",
		chairsLabel: "от 11 кресел",
		minChairs: 11,
		maxChairs: 200,
		monthlyPriceKopecks: rublesToKopecks(14_900),
		annualMonthlyPriceKopecks: rublesToKopecks(12_900),
		extraChairMonthlyKopecks: rublesToKopecks(500),
		includedPatientsLimit: null,
		features: [
			"Единая карта пациента и клиринг между филиалами без смешивания чеков",
			"Общий колл-центр, прайс-переопределения и биржа зуботехнической лаборатории",
			"Собственный домен кабинета и приоритетный перенос из IDENT / DentalPRO / 1С",
			"Поручение на обработку ПДн по 152-ФЗ и закрывающие акты в ЭДО",
		],
		highlighted: false,
		ctaLabel: "Выбрать Сеть",
	},
] as const;

export const COMPETITOR_TCO_DEFAULTS = {
	dentalProBaseMinMonthlyKopecks: rublesToKopecks(8_892),
	dentalProBaseMonthlyKopecks: rublesToKopecks(13_180),
	dentalProOnboardingOnceKopecks: rublesToKopecks(40_000),
	dentalProAiImagingMonthlyKopecks: rublesToKopecks(17_000),
	dentalProAiCallsMonthlyKopecks: rublesToKopecks(10_900),
	competitorWhiteLabelAppMinMonthlyKopecks: rublesToKopecks(5_000),
	competitorWhiteLabelAppMonthlyKopecks: rublesToKopecks(10_000),
	competitorWhiteLabelAppMaxMonthlyKopecks: rublesToKopecks(15_000),
} as const;

/** Диапазон цен конкурента единой строкой («8 892 – 13 180 ₽»), чтобы не плодить литералы. */
export function formatCompetitorPriceRange(minKopecks: Kopecks, maxKopecks: Kopecks): string {
	return `${formatWebsiteRubles(minKopecks)} – ${formatWebsiteRubles(maxKopecks)}`;
}

/** Подпись кнопки периода: скидка за 12 месяцев считается из сетки, а не прибита гвоздями. */
export function getBillingPeriodLabel(plan: TariffPlanDef, months: BillingPeriodMonths): string {
	if (months === 1) return "1 мес";
	if (months === 6) return "6 мес (-10%)";
	const monthly = Number(plan.monthlyPriceKopecks);
	const annual = Number(plan.annualMonthlyPriceKopecks);
	const discountPercent = monthly > 0 ? Math.floor(((monthly - annual) / monthly) * 100) : 0;
	return `12 мес (-${discountPercent}%)`;
}

export interface TariffQuoteResult {
	readonly tariffCode: TariffCode;
	readonly chairsCount: number;
	readonly periodMonths: BillingPeriodMonths;
	readonly monthlyBaseKopecks: Kopecks;
	readonly extraChairsKopecks: Kopecks;
	readonly effectiveMonthlyKopecks: Kopecks;
	readonly totalBeforeDiscountKopecks: Kopecks;
	readonly periodDiscountKopecks: Kopecks;
	readonly totalPayableKopecks: Kopecks;
	readonly formattedMonthly: string;
	readonly formattedTotal: string;
}

export function getTariffPlan(code: TariffCode): TariffPlanDef {
	const found = TARIFF_PLANS.find((p) => p.code === code);
	if (found) return found;
	const fallback = TARIFF_PLANS[2];
	if (!fallback) {
		throw new Error("Тарифная сетка DENTE не инициализирована");
	}
	return fallback;
}

/**
 * Точный расчёт стоимости тарифа строго в целых копейках (BIGINT-совместимо).
 */
export function calculateTariffQuote(params: {
	readonly tariffCode: TariffCode;
	readonly chairsCount: number;
	readonly periodMonths: BillingPeriodMonths;
}): TariffQuoteResult {
	const plan = getTariffPlan(params.tariffCode);
	const clampedChairs = Math.max(1, Math.min(200, Math.round(params.chairsCount)));

	if (plan.code === "start_free") {
		const zero = toExactKopecks(0);
		return {
			tariffCode: plan.code,
			chairsCount: 1,
			periodMonths: params.periodMonths,
			monthlyBaseKopecks: zero,
			extraChairsKopecks: zero,
			effectiveMonthlyKopecks: zero,
			totalBeforeDiscountKopecks: zero,
			periodDiscountKopecks: zero,
			totalPayableKopecks: zero,
			formattedMonthly: formatWebsiteRubles(zero),
			formattedTotal: formatWebsiteRubles(zero),
		};
	}

	const isAnnual = params.periodMonths === 12;
	const baseMonthly = isAnnual ? plan.annualMonthlyPriceKopecks : plan.monthlyPriceKopecks;
	const includedBaseChairs = plan.code === "clinic_pro" ? 5 : plan.code === "network_enterprise" ? 11 : plan.maxChairs;
	const extraChairs = Math.max(0, clampedChairs - includedBaseChairs);
	const extraMonthly = multiplyKopecks(plan.extraChairMonthlyKopecks, extraChairs);
	const effectiveMonthly = toExactKopecks(baseMonthly + extraMonthly);

	const grossMonthlyForPeriod = toExactKopecks(plan.monthlyPriceKopecks + extraMonthly);
	const totalBeforeDiscount = multiplyKopecks(grossMonthlyForPeriod, params.periodMonths);

	// 6 months gives 10% off if not annual; 12 months uses annual rate
	let rawTotal = multiplyKopecks(effectiveMonthly, params.periodMonths);
	if (params.periodMonths === 6) {
		const tenPct = percentageOfKopecks(rawTotal, basisPointsFromPercent(10));
		rawTotal = kopecksSub(rawTotal, tenPct);
	}

	const periodDiscount = toExactKopecks(Math.max(0, totalBeforeDiscount - rawTotal));
	const finalMonthly = kopecksMul(rawTotal, 1 / params.periodMonths);

	return {
		tariffCode: plan.code,
		chairsCount: clampedChairs,
		periodMonths: params.periodMonths,
		monthlyBaseKopecks: baseMonthly,
		extraChairsKopecks: extraMonthly,
		effectiveMonthlyKopecks: finalMonthly,
		totalBeforeDiscountKopecks: totalBeforeDiscount,
		periodDiscountKopecks: periodDiscount,
		totalPayableKopecks: rawTotal,
		formattedMonthly: formatWebsiteRubles(finalMonthly),
		formattedTotal: formatWebsiteRubles(rawTotal),
	};
}
