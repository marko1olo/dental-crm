import {
	type Kopecks,
	formatWebsiteRubles,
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
			"Импорт прайса из Excel со сверкой позиций",
		],
		highlighted: false,
		ctaLabel: "Начать бесплатно",
	},
	{
		code: "solo_1_3",
		name: "Личная практика",
		subtitle: "Чистый режим для одного врача или небольшого кабинета без лишних панелей",
		chairsLabel: "до 3 кресел",
		minChairs: 1,
		maxChairs: 3,
		monthlyPriceKopecks: rublesToKopecks(2_900),
		annualMonthlyPriceKopecks: rublesToKopecks(2_465),
		extraChairMonthlyKopecks: rublesToKopecks(1_000),
		includedPatientsLimit: null,
		features: [
			"Без обязательного ассистента и без платы за администратора",
			"Голосовой ввод медкарты и сметы Эконом / Оптимум / Премиум",
			"Веб-приложение (PWA) под брендом клиники для пациентов за 0 ₽ (без публикации в App Store и Google Play)",
			"Локальная работа на ПК без интернета и авто-резервные копии",
		],
		highlighted: false,
		ctaLabel: "Выбрать личную практику",
	},
	{
		code: "clinic_pro",
		name: "Клиника Про",
		subtitle: "Полный возвратный контур, склад, лаборатория и зарплата врачей",
		chairsLabel: "до 10 кресел (вкл. 5)",
		minChairs: 1,
		maxChairs: 10,
		monthlyPriceKopecks: rublesToKopecks(7_900),
		annualMonthlyPriceKopecks: rublesToKopecks(6_715),
		extraChairMonthlyKopecks: rublesToKopecks(1_500),
		includedPatientsLimit: null,
		features: [
			"Напоминания пациентам по незакрытым планам и лист ожидания",
			"Расчёт зарплаты врачей (с вычетом материалов и лаборатории)",
			"Контуры обмена с ЕГИСЗ (РЭМД), Честный ЗНАК (МДЛП), облачными кассами, АТОЛ и ДМС (по готовности подключения)",
			"Защита базы пациентов от выгрузки и скрытие номеров телефонов",
		],
		highlighted: true,
		ctaLabel: "Подключить Клинику Про",
	},
	{
		code: "network_enterprise",
		name: "Клиника или сеть",
		subtitle: "Несколько филиалов и юрлиц со сводным балансом",
		chairsLabel: "от 11 кресел (вкл. 12)",
		minChairs: 11,
		maxChairs: 200,
		monthlyPriceKopecks: rublesToKopecks(19_900),
		annualMonthlyPriceKopecks: rublesToKopecks(16_915),
		extraChairMonthlyKopecks: rublesToKopecks(1_200),
		includedPatientsLimit: null,
		features: [
			"Единая карта пациента и взаимозачёт между филиалами без смешивания чеков",
			"Единый колл-центр, отдельные цены для филиалов и общая база нарядов лаборатории",
			"Собственный веб-адрес клиники и приоритетный перенос из IDENT / DentalPRO / 1С",
			"Поручение на обработку персональных данных по 152-ФЗ и акты в ЭДО",
		],
		highlighted: false,
		ctaLabel: "Выбрать Сеть",
	},
] as const;

export const COMPETITOR_TCO_DEFAULTS = {
	dentalProBaseMonthlyKopecks: rublesToKopecks(13_180),
	dentalProOnboardingOnceKopecks: rublesToKopecks(40_000),
	dentalProAiImagingMonthlyKopecks: rublesToKopecks(17_000),
	dentalProAiCallsMonthlyKopecks: rublesToKopecks(10_900),
	competitorWhiteLabelAppMonthlyKopecks: rublesToKopecks(10_000),
} as const;

export interface TariffQuoteResult {
	readonly tariffCode: TariffCode;
	readonly chairsCount: number;
	readonly periodMonths: BillingPeriodMonths;
	readonly monthlyBaseKopecks: Kopecks;
	readonly extraChairsKopecks: Kopecks;
	readonly effectiveMonthlyKopecks: Kopecks;
	readonly totalBeforeDiscountKopecks: Kopecks;
	readonly periodDiscountKopecks: Kopecks;
	readonly tradeInDiscountKopecks: Kopecks;
	readonly potentialTradeInDiscountKopecks: Kopecks;
	readonly totalPayableKopecks: Kopecks;
	readonly formattedMonthly: string;
	readonly formattedTotal: string;
}

const INCLUDED_CHAIRS_BY_TARIFF: Readonly<Record<Exclude<TariffCode, "start_free">, number>> = {
	solo_1_3: 3,
	clinic_pro: 5,
	network_enterprise: 12,
};

function bigIntToExactKopecks(value: bigint): Kopecks {
	const num = Number(value);
	if (!Number.isSafeInteger(num)) {
		throw new RangeError(`Сумма в копейках выходит за пределы безопасного целого числа: ${value.toString()}`);
	}
	return toExactKopecks(num);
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
 * Точный расчёт стоимости тарифа строго в целых копейках (BigInt-арифметика,
 * 1:1 с calculateSaasOrderPricingKopecksBigInt на сервере биллинга).
 */
export function calculateTariffQuote(params: {
	readonly tariffCode: TariffCode;
	readonly chairsCount: number;
	readonly periodMonths: BillingPeriodMonths;
	readonly hasValidTradeIn?: boolean | undefined;
	/** Only true after server/manager verifies the prior CRM invoice or contract. */
	readonly tradeInVerified?: boolean | undefined;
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
			tradeInDiscountKopecks: zero,
			potentialTradeInDiscountKopecks: zero,
			totalPayableKopecks: zero,
			formattedMonthly: formatWebsiteRubles(zero),
			formattedTotal: formatWebsiteRubles(zero),
		};
	}

	const includedBaseChairs = INCLUDED_CHAIRS_BY_TARIFF[plan.code];
	const extraChairs = BigInt(Math.max(0, clampedChairs - includedBaseChairs));
	const baseMonthlyBig = BigInt(plan.monthlyPriceKopecks);
	const extraMonthlyBig = extraChairs * BigInt(plan.extraChairMonthlyKopecks);
	const monthlyTotalBig = baseMonthlyBig + extraMonthlyBig;
	const monthsBig = BigInt(params.periodMonths);

	const totalBeforeDiscountBig = monthlyTotalBig * monthsBig;
	// Годовая предоплата (12 мес.): скидка 15% (8500 / 10_000 bps). На 1 и 6 мес. скидки за период нет.
	const grossAfterPeriodBig =
		params.periodMonths >= 12 ? (totalBeforeDiscountBig * 8500n) / 10_000n : totalBeforeDiscountBig;
	const periodDiscountBig = totalBeforeDiscountBig - grossAfterPeriodBig;

	// Зачёт переезда (trade-in): до 20% (2000 bps) вычитается из totalPayable только после проверки документа.
	const candidateTradeInDiscountBig = params.hasValidTradeIn
		? (grossAfterPeriodBig * 2000n) / 10_000n
		: 0n;
	const tradeInDiscountBig =
		params.hasValidTradeIn && params.tradeInVerified === true ? candidateTradeInDiscountBig : 0n;
	const potentialTradeInDiscountBig =
		params.hasValidTradeIn && params.tradeInVerified !== true ? candidateTradeInDiscountBig : 0n;
	const totalPayableBig =
		grossAfterPeriodBig > tradeInDiscountBig ? grossAfterPeriodBig - tradeInDiscountBig : 0n;
	const effectiveMonthlyBig = totalPayableBig / monthsBig;

	const monthlyBase =
		params.periodMonths >= 12 ? plan.annualMonthlyPriceKopecks : plan.monthlyPriceKopecks;
	const effectiveMonthly = bigIntToExactKopecks(effectiveMonthlyBig);
	const totalPayable = bigIntToExactKopecks(totalPayableBig);

	return {
		tariffCode: plan.code,
		chairsCount: clampedChairs,
		periodMonths: params.periodMonths,
		monthlyBaseKopecks: monthlyBase,
		extraChairsKopecks: bigIntToExactKopecks(extraMonthlyBig),
		effectiveMonthlyKopecks: effectiveMonthly,
		totalBeforeDiscountKopecks: bigIntToExactKopecks(totalBeforeDiscountBig),
		periodDiscountKopecks: bigIntToExactKopecks(periodDiscountBig),
		tradeInDiscountKopecks: bigIntToExactKopecks(tradeInDiscountBig),
		potentialTradeInDiscountKopecks: bigIntToExactKopecks(potentialTradeInDiscountBig),
		totalPayableKopecks: totalPayable,
		formattedMonthly: formatWebsiteRubles(effectiveMonthly),
		formattedTotal: formatWebsiteRubles(totalPayable),
	};
}
