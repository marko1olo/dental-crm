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

import type { NdflRateBreakdownKop, NdflTaxCalculationResult } from "./payrollPresetTypes.js";
import { FNS_NDFL_PROGRESSIVE_TIERS_2025 } from "../../documents/fnsSchema1151156.js";
import { toExactKopecks } from "../../money.js";

/**
 * Верхняя граница базовой ставки 13% (первая ступень шкалы 2025) — 2,4 млн ₽.
 * Читается из канонической таблицы fnsSchema1151156, а не захардкожено.
 */
export const NDFL_PROGRESSIVE_THRESHOLD_KOP = Number(
	FNS_NDFL_PROGRESSIVE_TIERS_2025[0]?.maxIncomeKopecks ?? 240_000_000n,
);

const BASE_TIER = FNS_NDFL_PROGRESSIVE_TIERS_2025[0];

/**
 * Маржинальный НДФЛ на накопленный годовой доход по шкале 2025 с разбивкой по ступеням.
 * Целочисленно, с округлением каждой ступени — тот же приём,
 * что и в fnsSchema1151156 (`(x*r + 50n) / 100n`).
 */
function graduatedNdflByTierKop(cumulativeGrossKop: bigint): readonly [bigint, bigint, bigint, bigint, bigint] {
	const income = cumulativeGrossKop > 0n ? cumulativeGrossKop : 0n;
	const taxes: [bigint, bigint, bigint, bigint, bigint] = [0n, 0n, 0n, 0n, 0n];
	for (let i = 0; i < FNS_NDFL_PROGRESSIVE_TIERS_2025.length && i < 5; i++) {
		const tier = FNS_NDFL_PROGRESSIVE_TIERS_2025[i];
		if (!tier) continue;
		const min = tier.minIncomeKopecks;
		const max = tier.maxIncomeKopecks ?? income;
		if (income <= min) break;
		const taxableTop = income < max ? income : max;
		taxes[i] = ((taxableTop - min) * BigInt(tier.ratePercent) + 50n) / 100n;
	}
	return taxes;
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

/**
 * Рассчитывает НДФЛ выплаты по прогрессивной шкале 2025 (ст. 224 п. 1.1 НК РФ)
 * маржинально от накопленного дохода года, с округлением налога по выплате
 * до целых рублей (п. 6 ст. 225 НК РФ). Гарантирует отсутствие дрейфа 1 ₽:
 * `ndfl13TaxKop + ndfl15TaxKop === ndflTaxKop` и сумма всех 5 ступеней === `ndflTaxKop`.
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
			ndflBreakdownByRateKop: {
				rate13Kop: 0,
				rate15Kop: 0,
				rate18Kop: 0,
				rate20Kop: 0,
				rate22Kop: 0,
			},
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

	// Маржинальный налог по каждой ступени (чистый BigInt).
	const afterByTier = graduatedNdflByTierKop(newGrossBig);
	const beforeByTier = graduatedNdflByTierKop(prevGrossBig);
	const deltaByTier: [bigint, bigint, bigint, bigint, bigint] = [
		afterByTier[0] - beforeByTier[0],
		afterByTier[1] - beforeByTier[1],
		afterByTier[2] - beforeByTier[2],
		afterByTier[3] - beforeByTier[3],
		afterByTier[4] - beforeByTier[4],
	];
	const payoutTaxKop =
		deltaByTier[0] + deltaByTier[1] + deltaByTier[2] + deltaByTier[3] + deltaByTier[4];
	const ndflTaxKop = roundKopecksToWholeRubleKopecks(payoutTaxKop);

	// Поступенчатое округление с балансировкой остатка округления на старшую активную ступень
	// (0 ₽ дрейф между ndfl13 + ndfl15, суммой 5 ступеней и итоговым ndflTaxKop).
	const roundedTiers: [number, number, number, number, number] = [
		roundKopecksToWholeRubleKopecks(deltaByTier[0]),
		roundKopecksToWholeRubleKopecks(deltaByTier[1]),
		roundKopecksToWholeRubleKopecks(deltaByTier[2]),
		roundKopecksToWholeRubleKopecks(deltaByTier[3]),
		roundKopecksToWholeRubleKopecks(deltaByTier[4]),
	];
	let residual =
		ndflTaxKop -
		(roundedTiers[0] + roundedTiers[1] + roundedTiers[2] + roundedTiers[3] + roundedTiers[4]);
	for (let i = 4; i >= 0 && residual !== 0; i--) {
		const rawDelta = deltaByTier[i] ?? 0n;
		if (rawDelta <= 0n) continue;
		const cur = roundedTiers[i] ?? 0;
		const next = cur + residual;
		if (next >= 0) {
			roundedTiers[i] = next;
			residual = 0;
		} else {
			roundedTiers[i] = 0;
			residual = next;
		}
	}

	const ndflBreakdownByRateKop: NdflRateBreakdownKop = {
		rate13Kop: roundedTiers[0],
		rate15Kop: roundedTiers[1],
		rate18Kop: roundedTiers[2],
		rate20Kop: roundedTiers[3],
		rate22Kop: roundedTiers[4],
	};

	const ndfl13TaxKop = ndflBreakdownByRateKop.rate13Kop;
	const ndfl15TaxKop =
		ndflBreakdownByRateKop.rate15Kop +
		ndflBreakdownByRateKop.rate18Kop +
		ndflBreakdownByRateKop.rate20Kop +
		ndflBreakdownByRateKop.rate22Kop;

	const baseLimitKopBig = BASE_TIER?.maxIncomeKopecks ?? 240_000_000n;
	const effectiveRatePercent = Number(((ndflTaxKop / grossPayoutKop) * 100).toFixed(2));
	const isProgressiveApplied = newGrossBig > baseLimitKopBig;

	return {
		ndflTaxKop,
		ndfl13TaxKop,
		ndfl15TaxKop,
		ndflBreakdownByRateKop,
		effectiveRatePercent,
		isProgressiveApplied,
	};
}
