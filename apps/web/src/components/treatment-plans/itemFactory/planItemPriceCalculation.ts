import {
	type Kopecks,
	basisPointsFromPercent,
	kopecksToRubles,
	multiplyKopecks,
	multiplyKopecksFractional,
	parseKopecks,
	percentageOfKopecks,
	toExactKopecks,
} from "@dental/shared/money";

export interface ItemPricingCalculationResult {
	readonly unitPriceKopecks: Kopecks;
	readonly finalUnitPriceKopecks: Kopecks;
	readonly totalKopecks: Kopecks;
	readonly totalDiscountKopecks: Kopecks;
	readonly unitPriceRub: number;
	readonly totalPriceRub: number;
	readonly discountRub: number;
}

export function calculateItemPricing(
	rawPriceRub: number,
	quantity: number,
	discountPercent: number,
): ItemPricingCalculationResult {
	const validDiscountPct = Math.max(0, Math.min(100, discountPercent));
	const unitPriceKopecks = parseKopecks(rawPriceRub);
	const discountKopecksPerUnit =
		validDiscountPct > 0
			? percentageOfKopecks(unitPriceKopecks, basisPointsFromPercent(validDiscountPct))
			: toExactKopecks(0);
	const finalUnitPriceKopecks = toExactKopecks(Math.max(
		0,
		unitPriceKopecks - discountKopecksPerUnit,
	));
	const safeQty = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
	const totalKopecks = Number.isInteger(safeQty)
		? multiplyKopecks(finalUnitPriceKopecks, safeQty)
		: multiplyKopecksFractional(finalUnitPriceKopecks, safeQty);
	const totalDiscountKopecks = Number.isInteger(safeQty)
		? multiplyKopecks(discountKopecksPerUnit, safeQty)
		: multiplyKopecksFractional(discountKopecksPerUnit, safeQty);

	const unitPriceRub = Math.round(kopecksToRubles(unitPriceKopecks));
	const totalPriceRub = Math.round(kopecksToRubles(totalKopecks));
	const discountRub = Math.round(kopecksToRubles(totalDiscountKopecks));

	return {
		unitPriceKopecks,
		finalUnitPriceKopecks,
		totalKopecks,
		totalDiscountKopecks,
		unitPriceRub,
		totalPriceRub,
		discountRub,
	};
}
