import {
	type Kopecks,
	basisPointsFromPercent,
	parseKopecks,
	percentageOfKopecks,
	kopecksToRubles,
	toExactKopecks,
} from "@dental/shared/money";
import type { LoyaltyBonusDeduction } from "../types";

export type LoyaltyBonusCalculationResult = LoyaltyBonusDeduction;

/**
 * Расчет бонусов лояльности и скидки.
 */
export function calculateLoyaltyBonusDeduction(
	grossKopecks: Kopecks,
	discountPercent: number,
	availablePatientBalanceRub: number,
	requestedBonusToSpendRub: number = 0,
): LoyaltyBonusDeduction {
	const validDiscountPct = Math.max(0, Math.min(100, discountPercent));
	const discountKopecks =
		validDiscountPct > 0
			? percentageOfKopecks(grossKopecks, basisPointsFromPercent(validDiscountPct))
			: toExactKopecks(0);

	const afterDiscountKopecks = toExactKopecks(Math.max(0, grossKopecks - discountKopecks));
	const availableBalanceKopecks = toExactKopecks(Math.max(0, parseKopecks(availablePatientBalanceRub)));
	const requestedBonusKopecks = toExactKopecks(Math.max(0, parseKopecks(requestedBonusToSpendRub)));

	const maxSpendableBonusKopecks = toExactKopecks(Math.min(
		availableBalanceKopecks,
		afterDiscountKopecks,
	));
	const appliedBonusKopecks = toExactKopecks(Math.min(
		requestedBonusKopecks,
		maxSpendableBonusKopecks,
	));
	const appliedBonusRub = Math.floor(kopecksToRubles(appliedBonusKopecks));

	const netPayableKopecks = toExactKopecks(Math.max(
		0,
		afterDiscountKopecks - appliedBonusKopecks,
	));
	const netPayableRub = Math.round(kopecksToRubles(netPayableKopecks));

	return {
		availableBalanceRub: availablePatientBalanceRub,
		appliedBonusRub,
		appliedBonusKopecks,
		grossKopecks,
		discountKopecks,
		netPayableKopecks,
		netPayableRub,
	};
}
