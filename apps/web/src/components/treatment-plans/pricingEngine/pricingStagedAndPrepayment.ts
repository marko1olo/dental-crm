import { calculateStaged304030Schedule } from "@dental/shared";
import {
	type Kopecks,
	basisPointsFromPercent,
	kopecksToRubles,
	percentageOfKopecks,
	toExactKopecks,
} from "@dental/shared/money";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../../utils/strictNumberParsing.js";

export interface StagedPaymentBreakdownKopecks {
	readonly totalKopecks: Kopecks;
	readonly stage1Kopecks: Kopecks;
	readonly stage2Kopecks: Kopecks;
	readonly stage3Kopecks: Kopecks;
	readonly stage1Rub: number;
	readonly stage2Rub: number;
	readonly stage3Rub: number;
}

/**
 * Копеечный расчет поэтапной оплаты (по умолчанию 30% аванс / 40% хирургия / 30% ортопедия).
 * Сумма этапов точно сходится с итогом сметы без погрешностей округления.
 */
export function calculateStagedPaymentScheduleKopecks(
	totalKopecks: Kopecks,
	ratios: readonly [number, number, number] = [30, 40, 30],
): StagedPaymentBreakdownKopecks {
	if (!Number.isInteger(totalKopecks) || totalKopecks <= 0) {
		return {
			totalKopecks: toExactKopecks(0),
			stage1Kopecks: toExactKopecks(0),
			stage2Kopecks: toExactKopecks(0),
			stage3Kopecks: toExactKopecks(0),
			stage1Rub: 0,
			stage2Rub: 0,
			stage3Rub: 0,
		};
	}

	const stage1Kopecks = percentageOfKopecks(totalKopecks, basisPointsFromPercent(ratios[0]));
	const stage2Kopecks = percentageOfKopecks(totalKopecks, basisPointsFromPercent(ratios[1]));
	const stage3Kopecks = toExactKopecks(Math.max(0, totalKopecks - stage1Kopecks - stage2Kopecks));

	return {
		totalKopecks,
		stage1Kopecks,
		stage2Kopecks,
		stage3Kopecks,
		stage1Rub: kopecksToRubles(stage1Kopecks),
		stage2Rub: kopecksToRubles(stage2Kopecks),
		stage3Rub: kopecksToRubles(stage3Kopecks),
	};
}

/**
 * Прямой расчет поэтапной оплаты (30% / 40% / 30%) с балансировкой копеек.
 */
export function calculateStagedPayment304030(totalKopecksOrRub: number, isKopecks: boolean = true) {
	return calculateStaged304030Schedule(totalKopecksOrRub, isKopecks);
}

/**
 * Результат расчета скидки при 100% единовременной предоплате (DENTE SSOT).
 */
export interface PrepaymentDiscountCalculation {
	readonly totalKopecks: Kopecks;
	readonly discountPercent: number;
	readonly discountKopecks: Kopecks;
	readonly discountRub: number;
	readonly finalPriceKopecks: Kopecks;
	readonly finalPriceRub: number;
}

/**
 * Расчет скидки при 100% единовременной предоплате (по умолчанию 5%) с копеечной точностью (Мандаты 8b, 8e, 8n).
 */
export function calculatePrepaymentDiscountKopecks(
	totalKopecksOrRub: number | string | null | undefined,
	discountPercent: number = 5,
	isKopecks: boolean = true,
): PrepaymentDiscountCalculation {
	let parsedRawKopecks = 0;
	if (totalKopecksOrRub !== null && totalKopecksOrRub !== undefined && totalKopecksOrRub !== "") {
		if (isKopecks) {
			const parsed = parseStrictFiniteNumber(totalKopecksOrRub);
			if (parsed === null) {
				clientLogger.warn("[pricingStagedAndPrepayment] Некорректная сумма в копейках для расчёта предоплаты", {
					rawValue: totalKopecksOrRub,
				});
			} else {
				parsedRawKopecks = Math.round(parsed);
			}
		} else {
			const parsedKop = parseStrictRublesToKopecks(totalKopecksOrRub);
			if (parsedKop === null) {
				clientLogger.warn("[pricingStagedAndPrepayment] Некорректная сумма в рублях для расчёта предоплаты", {
					rawValue: totalKopecksOrRub,
				});
			} else {
				parsedRawKopecks = parsedKop;
			}
		}
	}
	const rawKopecks = toExactKopecks(Math.max(0, parsedRawKopecks));

	const parsedDiscount = parseStrictFiniteNumber(discountPercent);
	if (parsedDiscount === null) {
		clientLogger.warn("[pricingStagedAndPrepayment] Некорректный процент скидки предоплаты", {
			rawValue: discountPercent,
		});
	}
	const safePct = Math.max(0, Math.min(100, parsedDiscount ?? 5));
	const discountKopecks = percentageOfKopecks(rawKopecks, basisPointsFromPercent(safePct));
	const finalPriceKopecks = toExactKopecks(Math.max(0, rawKopecks - discountKopecks));

	return {
		totalKopecks: rawKopecks,
		discountPercent: safePct,
		discountKopecks,
		discountRub: kopecksToRubles(discountKopecks),
		finalPriceKopecks,
		finalPriceRub: kopecksToRubles(finalPriceKopecks),
	};
}
