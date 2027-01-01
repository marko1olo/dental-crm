import {
	kopecksDiv,
	kopecksMul,
	kopecksToRubles,
	rublesToKopecks,
	type Kopecks,
} from "@dental/shared";
import type { PriceTierKind } from "../servicePricelistPresets";
import type { PriceRoundingMode } from "./types";

export {
	formatMinorDisplayMoney as formatKopecksRu,
	formatMajorDisplayMoney as formatRubles,
} from "../../../../i18n/formatDisplayMoney";

export {
	kopecksToRubles,
	rublesToKopecks,
};

/** Шаги округления цены прайса — в целых минорных единицах (100 для 2-значных валют). */
const ROUNDING_STEPS_KOPECKS: Record<PriceRoundingMode, number> = {
	none: 100,
	round_10: 1000,
	round_50: 5000,
	round_100: 10000,
	round_500: 50000,
};

/** Округление целых копеек к шагу цены («красивая цена» прайса) без float-рублей. */
function roundKopecksToStep(kopecks: Kopecks, mode: PriceRoundingMode): Kopecks {
	const stepKopecks = ROUNDING_STEPS_KOPECKS[mode] ?? 100;
	return kopecksMul(kopecksDiv(kopecks, stepKopecks), stepKopecks);
}

/**
 * Тариф в копейках: база × basisPoints (10000 bp = 100%), единственное округление —
 * сразу к шагу цены. VIP +20% = 12000 bp, DMS 85% = 8500 bp, Promo 90% = 9000 bp,
 * Night/Weekend +30% = 13000 bp.
 */
function tierPriceKopecks(
	baseKopecks: Kopecks,
	basisPoints: number,
	mode: PriceRoundingMode,
): Kopecks {
	const stepKopecks = ROUNDING_STEPS_KOPECKS[mode] ?? 100;
	return kopecksMul(
		kopecksDiv(kopecksMul(baseKopecks, basisPoints), 10000 * stepKopecks),
		stepKopecks,
	);
}

export function roundPrice(price: number, mode: PriceRoundingMode): number {
	if (!Number.isFinite(price)) return 0;
	return kopecksToRubles(roundKopecksToStep(rublesToKopecks(price), mode));
}

/**
 * Calculates effective price in rubles for a given tier (Standard, VIP, DMS, Promo).
 */
export function calculateTierPrice(
	basePriceRub: number,
	tier: PriceTierKind,
	customTierPrice?: number,
): number {
	if (
		customTierPrice !== undefined &&
		Number.isFinite(customTierPrice) &&
		customTierPrice >= 0
	) {
		return kopecksToRubles(rublesToKopecks(customTierPrice));
	}
	if (!Number.isFinite(basePriceRub) || basePriceRub <= 0) return 0;
	const baseKopecks = rublesToKopecks(basePriceRub);

	switch (tier) {
		case "standard":
			return kopecksToRubles(baseKopecks);
		case "vip":
			// VIP default is +20% rounded to nearest 50 rubles (5000 kopecks)
			return kopecksToRubles(tierPriceKopecks(baseKopecks, 12_000, "round_50"));
		case "dms":
			// DMS default contract rate is 85% of standard price, rounded to 50 rubles
			return kopecksToRubles(tierPriceKopecks(baseKopecks, 8_500, "round_50"));
		case "promo":
			// Promo discount is -10% of standard price, rounded to 50 rubles
			return kopecksToRubles(tierPriceKopecks(baseKopecks, 9_000, "round_50"));
		case "night_weekend":
			// Night & weekend rate is +30% rounded to nearest 50 rubles (5000 kopecks)
			return kopecksToRubles(tierPriceKopecks(baseKopecks, 13_000, "round_50"));
		default:
			return kopecksToRubles(baseKopecks);
	}
}
