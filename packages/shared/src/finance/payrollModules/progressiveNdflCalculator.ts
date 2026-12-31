/**
 * packages/shared/src/finance/payrollModules/progressiveNdflCalculator.ts
 * Progressive Personal Income Tax per Art. 224 p. 1.1 & 225 p. 6 Tax Code RF.
 * Mandate 8b: <= 120 lines.
 *
 * ШКАЛА. С 01.01.2025 (176-ФЗ) действует пятиступенчатая шкала 13/15/18/20/22%
 * с первым порогом 2,4 млн ₽/год. Источник истины — каноническая таблица
 * FNS_NDFL_PROGRESSIVE_TIERS_2025 из documents/fnsSchema1151156.ts: пороги и
 * ставки НЕ дублируются здесь, а читаются оттуда, чтобы налоговый контур ЗП и
 * фискальная справка КНД 1151156 не расходились при следующей правке закона.
 */

import type { NdflTaxCalculationResult } from "./payrollPresetTypes.js";
import { FNS_NDFL_PROGRESSIVE_TIERS_2025 } from "../../documents/fnsSchema1151156.js";
import {
	calculatePercentDiscountKopecks,
	toExactKopecks,
} from "../../money.js";

/**
 * Верхняя граница базовой ставки 13% (первая ступень шкалы 2025) — 2,4 млн ₽.
 * Читается из канонической таблицы fnsSchema1151156, а не захардкожено.
 */
export const NDFL_PROGRESSIVE_THRESHOLD_KOP = Number(
	FNS_NDFL_PROGRESSIVE_TIERS_2025[0]?.maxIncomeKopecks ?? 240_000_000n,
);

const BASE_TIER = FNS_NDFL_PROGRESSIVE_TIERS_2025[0];

/**
 * Маржинальный НДФЛ на накопленный годовой доход по шкале 2025.
 * Целочисленно, с округлением каждой ступени — тот же приём,
 * что и в fnsSchema1151156 (`(x*r + 50n) / 100n`).
 */
function graduatedNdflKop(cumulativeGrossKop: bigint): bigint {
	const income = cumulativeGrossKop > 0n ? cumulativeGrossKop : 0n;
	let tax = 0n;
	for (const tier of FNS_NDFL_PROGRESSIVE_TIERS_2025) {
		const min = tier.minIncomeKopecks;
		const max = tier.maxIncomeKopecks ?? income;
		if (income <= min) break;
		const taxableTop = income < max ? income : max;
		tax += ((taxableTop - min) * BigInt(tier.ratePercent) + 50n) / 100n;
	}
	return tax;
}

/**
 * Округляет сумму НДФЛ в копейках (BigInt) до целых рублей (п. 6 ст. 225 НК РФ)
 * без промежуточного `Number(...)` и float `/ 100`.
 * Бросает `RangeError`, если округлённое значение выходит за `Number.MAX_SAFE_INTEGER`.
 */
export function roundKopecksToWholeRubleKopecks(kopecks: bigint): number {
	const negative = kopecks < 0n;
	const abs = negative ? -kopecks : kopecks;
	const roundedAbs = ((abs + 50n) / 100n) * 100n;
	return toExactKopecks(negative ? -roundedAbs : roundedAbs);
}

/** НДФЛ одной выплаты с округлением до целого рубля (п. 6 ст. 225 НК РФ). */
function wholeRubleNdflKop(baseKop: number, ratePercent: 13 | 15): number {
	const rawKop = calculatePercentDiscountKopecks(toExactKopecks(Math.round(baseKop)), ratePercent);
	return roundKopecksToWholeRubleKopecks(BigInt(rawKop));
}

/**
 * Рассчитывает НДФЛ выплаты по прогрессивной шкале 2025 (ст. 224 п. 1.1 НК РФ)
 * маржинально от накопленного дохода года, с округлением налога по выплате
 * до целых рублей (п. 6 ст. 225 НК РФ).
 */
export function calculateProgressiveNdflTax(
	grossPayoutKop: number,
	cumulativeYtdGrossKop: number = 0,
): NdflTaxCalculationResult {
	if (!Number.isFinite(grossPayoutKop) || grossPayoutKop <= 0) {
		return {
			ndflTaxKop: 0,
			ndfl13TaxKop: 0,
			ndfl15TaxKop: 0,
			effectiveRatePercent: 13,
			isProgressiveApplied: false,
		};
	}

	const payoutTrunc = Math.trunc(grossPayoutKop);
	if (!Number.isSafeInteger(payoutTrunc)) {
		throw new RangeError(
			`Сумма выплаты ${grossPayoutKop} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`,
		);
	}
	const prevGrossTrunc =
		cumulativeYtdGrossKop > 0 && Number.isFinite(cumulativeYtdGrossKop)
			? Math.trunc(cumulativeYtdGrossKop)
			: 0;
	if (!Number.isSafeInteger(prevGrossTrunc)) {
		throw new RangeError(
			`Накопленный доход ${cumulativeYtdGrossKop} копеек выходит за пределы безопасного диапазона целых чисел (Number.isSafeInteger).`,
		);
	}
	const prevGrossBig = BigInt(prevGrossTrunc);
	const payoutKopBig = BigInt(payoutTrunc);
	const newGrossBig = prevGrossBig + payoutKopBig;

	// Маржинальный налог по шкале на разнице накопленного дохода (чистый BigInt).
	const payoutTaxKop = graduatedNdflKop(newGrossBig) - graduatedNdflKop(prevGrossBig);
	const ndflTaxKop = roundKopecksToWholeRubleKopecks(payoutTaxKop);

	// Расщепление для отчётности: часть выплаты в базовой ступени 13% и часть
	// выше её. Часть ниже границы базовой ступени считается по ставке 13%.
	const baseLimitKopBig = BASE_TIER?.maxIncomeKopecks ?? 240_000_000n;
	const remainingBaseKopBig = baseLimitKopBig - prevGrossBig;
	const portionInBaseBig =
		remainingBaseKopBig <= 0n
			? 0n
			: payoutKopBig < remainingBaseKopBig
				? payoutKopBig
				: remainingBaseKopBig;
	const ndfl13TaxKop =
		portionInBaseBig > 0n ? wholeRubleNdflKop(Number(portionInBaseBig), 13) : 0;
	const rawNdfl15TaxKop = ndflTaxKop - ndfl13TaxKop;
	const ndfl15TaxKop = rawNdfl15TaxKop > 0 ? rawNdfl15TaxKop : 0;

	const effectiveRatePercent = Number(((ndflTaxKop / grossPayoutKop) * 100).toFixed(2));
	const isProgressiveApplied = newGrossBig > baseLimitKopBig;

	return {
		ndflTaxKop,
		ndfl13TaxKop,
		ndfl15TaxKop,
		effectiveRatePercent,
		isProgressiveApplied,
	};
}
