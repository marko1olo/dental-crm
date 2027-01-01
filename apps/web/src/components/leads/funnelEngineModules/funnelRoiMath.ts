/**
 * FUNNEL ENGINE MODULES: ROI MATH & HELPERS
 * Mandate 8b (<= 120 lines), Mandate 8s (Modular Architecture)
 */

import { kopecksToRubles } from "@dental/shared";
import {
	type CanonicalMarketingChannelKey,
	type FunnelLead,
	MARKETING_CHANNELS,
} from "./types.js";

/**
 * Получение стандартного набора рекламных бюджетов по умолчанию
 */
export function getDefaultChannelSpendMap(): Record<
	CanonicalMarketingChannelKey,
	number
> {
	const findSpend = (key: CanonicalMarketingChannelKey): number =>
		MARKETING_CHANNELS.find((c) => c.key === key)?.defaultSpendRub ?? 0;
	return {
		yandex_direct: findSpend("yandex_direct"),
		gis_2: findSpend("gis_2"),
		prodoctorov: findSpend("prodoctorov"),
		napopravku: findSpend("napopravku"),
		site_seo: findSpend("site_seo"),
		recommendations: findSpend("recommendations"),
		social_media: findSpend("social_media"),
		avito: findSpend("avito"),
		yandex_maps: findSpend("yandex_maps"),
		max: findSpend("max"),
		other: findSpend("other"),
	};
}

/**
 * Безопасное деление двух чисел с округлением до указанного числа знаков после запятой (проценты)
 */
export function safePercent(
	numerator: number,
	denominator: number,
	decimals = 1,
): number {
	if (!denominator || denominator <= 0 || !Number.isFinite(denominator)) {
		return 0;
	}
	if (!numerator || !Number.isFinite(numerator)) {
		return 0;
	}
	const val = (numerator / denominator) * 100;
	const factor = 10 ** decimals;
	return Math.round(val * factor) / factor;
}

/**
 * Безопасное деление для расчета средних и стоимостей (рубли)
 */
export function safeDivide(
	numerator: number,
	denominator: number,
	decimals = 0,
): number {
	if (!denominator || denominator <= 0 || !Number.isFinite(denominator)) {
		return 0;
	}
	if (!numerator || !Number.isFinite(numerator)) {
		return 0;
	}
	const val = numerator / denominator;
	if (decimals === 0) {
		return Math.round(val);
	}
	const factor = 10 ** decimals;
	return Math.round(val * factor) / factor;
}

/**
 * Извлекает числовую выручку по лиду с сохранением дробных единиц валюты
 * (KWD — 3 знака, RUB/EUR — 2 знака, JPY — 0 знаков).
 */
export function extractLeadRevenueRub(lead: FunnelLead): number {
	if (
		typeof lead.actualRevenueRub === "number" &&
		Number.isFinite(lead.actualRevenueRub) &&
		lead.actualRevenueRub > 0
	) {
		return lead.actualRevenueRub;
	}
	if (
		typeof lead.paidAmountRub === "number" &&
		Number.isFinite(lead.paidAmountRub) &&
		lead.paidAmountRub > 0
	) {
		return lead.paidAmountRub;
	}
	if (
		typeof lead.paidAmountKopecks === "number" &&
		Number.isFinite(lead.paidAmountKopecks) &&
		lead.paidAmountKopecks > 0
	) {
		return kopecksToRubles(lead.paidAmountKopecks);
	}
	return 0;
}
