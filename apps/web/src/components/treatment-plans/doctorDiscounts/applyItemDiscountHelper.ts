import {
	type Kopecks,
	multiplyKopecks,
	kopecksToRubles,
	parseKopecks,
} from "@dental/shared";
import type { TreatmentPlanItem } from "../types";
import { safeKopecks } from "../treatmentPlanPricingEngine";

export function calculateItemLineDiscountedState(
	it: TreatmentPlanItem,
	lineDiscountKop: Kopecks,
): TreatmentPlanItem {
	const baseUnitPriceKop = getItemBaseUnitPriceKopecks(it);
	const qty = Math.max(1, it.quantity || 1);
	const lineGrossKop = multiplyKopecks(baseUnitPriceKop, qty);
	const clampedDiscountKop = Math.max(0, Math.min(lineGrossKop, lineDiscountKop)) as Kopecks;
	const lineTotalKop = Math.max(0, lineGrossKop - clampedDiscountKop) as Kopecks;

	return {
		...it,
		unitPriceRub: kopecksToRubles(baseUnitPriceKop),
		priceRub: kopecksToRubles(lineTotalKop),
		discountRub: kopecksToRubles(clampedDiscountKop),
	};
}

export function calculateItemDiscountedState(
	it: TreatmentPlanItem,
	discountKopPerUnit: Kopecks,
): TreatmentPlanItem {
	const qty = Math.max(1, it.quantity || 1);
	const lineDiscountKop = multiplyKopecks(discountKopPerUnit, qty);
	return calculateItemLineDiscountedState(it, lineDiscountKop);
}

export function getItemBaseUnitPriceKopecks(it: TreatmentPlanItem): Kopecks {
	if (typeof it.unitPriceRub === "number" && it.unitPriceRub > 0) {
		return safeKopecks(it.unitPriceRub, { allowEmptyAsZero: true }) ?? (0 as Kopecks);
	}
	if (it.priceRub && it.quantity) {
		const qty = Math.max(1, it.quantity);
		const lineKop = parseKopecks(it.priceRub);
		return Math.round(lineKop / qty) as Kopecks;
	}
	return 0 as Kopecks;
}
