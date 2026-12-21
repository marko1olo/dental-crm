import {
	basisPointsFromPercent,
	kopecksToRubles,
	multiplyKopecks,
	parseKopecks,
	percentageOfKopecks,
	toExactKopecks,
} from "@dental/shared/money";
import type { TreatmentPlanItem, TreatmentPlanStage } from "../types/index.js";
import { computeStageItemsTotalKopecks } from "./common.js";

export { removeItemFromStages } from "./removeItemMutation.js";

export function updateItemQuantityInStages(
	stages: readonly TreatmentPlanStage[],
	itemId: string,
	newQty: number,
	discountPercent: number,
): TreatmentPlanStage[] {
	const safeQty = Math.max(1, Math.round(newQty));
	return stages.map((st) => {
		let modified = false;
		const updatedItems = st.items.map((it) => {
			if (it.id === itemId) {
				modified = true;
				const itemUnitRub = typeof it.unitPriceRub === "number" ? it.unitPriceRub : 0;
				const unitPriceRub =
					itemUnitRub > 0
						? itemUnitRub
						: Math.round((it.priceRub + (it.discountRub || 0)) / Math.max(1, it.quantity || 1));
				const unitKop = parseKopecks(unitPriceRub);
				const discountPct = discountPercent || 0;
				const unitDiscountKop =
					discountPct > 0
						? percentageOfKopecks(unitKop, basisPointsFromPercent(discountPct))
						: toExactKopecks(0);
				const finalUnitKop = toExactKopecks(Math.max(0, unitKop - unitDiscountKop));
				return {
					...it,
					quantity: safeQty,
					unitPriceRub: Math.round(kopecksToRubles(unitKop)),
					discountRub: Math.round(kopecksToRubles(multiplyKopecks(unitDiscountKop, safeQty))),
					priceRub: Math.round(kopecksToRubles(multiplyKopecks(finalUnitKop, safeQty))),
				};
			}
			return it;
		});
		if (!modified) return st;
		const stTotalKopecks = computeStageItemsTotalKopecks(updatedItems);
		return { ...st, items: updatedItems, totalRub: Math.round(kopecksToRubles(stTotalKopecks)), totalKopecks: stTotalKopecks };
	});
}

export function updateItemPriceInStages(
	stages: readonly TreatmentPlanStage[],
	itemId: string,
	newPriceRub: number,
	discountPercent: number,
): TreatmentPlanStage[] {
	return stages.map((st) => {
		let modified = false;
		const updatedItems = st.items.map((it) => {
			if (it.id === itemId) {
				modified = true;
				const safeQty = Math.max(1, it.quantity || 1);
				const unitKop = parseKopecks(newPriceRub);
				const discountPct = discountPercent || 0;
				const unitDiscountKop =
					discountPct > 0
						? percentageOfKopecks(unitKop, basisPointsFromPercent(discountPct))
						: toExactKopecks(0);
				const finalUnitKop = toExactKopecks(Math.max(0, unitKop - unitDiscountKop));
				return {
					...it,
					quantity: safeQty,
					unitPriceRub: Math.round(kopecksToRubles(unitKop)),
					discountRub: Math.round(kopecksToRubles(multiplyKopecks(unitDiscountKop, safeQty))),
					priceRub: Math.round(kopecksToRubles(multiplyKopecks(finalUnitKop, safeQty))),
					requiresManualPricing: false,
				};
			}
			return it;
		});
		if (!modified) return st;
		const stTotalKopecks = computeStageItemsTotalKopecks(updatedItems);
		return { ...st, items: updatedItems, totalRub: Math.round(kopecksToRubles(stTotalKopecks)), totalKopecks: stTotalKopecks };
	});
}

export function updateItemInStages(
	stages: readonly TreatmentPlanStage[],
	updatedItem: TreatmentPlanItem,
	discountPercent: number,
): TreatmentPlanStage[] {
	return stages.map((st) => {
		let modified = false;
		const updatedItems = st.items.map((it) => {
			if (it.id === updatedItem.id) {
				modified = true;
				const safeQty = Math.max(1, updatedItem.quantity || 1);
				const updatedUnitRub = typeof updatedItem.unitPriceRub === "number" ? updatedItem.unitPriceRub : 0;
				const unitPriceRub =
					updatedUnitRub > 0
						? updatedUnitRub
						: Math.round((updatedItem.priceRub + (updatedItem.discountRub || 0)) / safeQty);
				const unitKop = parseKopecks(unitPriceRub);
				const discountPct = discountPercent || 0;
				const unitDiscountKop =
					discountPct > 0
						? percentageOfKopecks(unitKop, basisPointsFromPercent(discountPct))
						: toExactKopecks(0);
				const finalUnitKop = toExactKopecks(Math.max(0, unitKop - unitDiscountKop));
				return {
					...updatedItem,
					quantity: safeQty,
					unitPriceRub: Math.round(kopecksToRubles(unitKop)),
					discountRub: Math.round(kopecksToRubles(multiplyKopecks(unitDiscountKop, safeQty))),
					priceRub: Math.round(kopecksToRubles(multiplyKopecks(finalUnitKop, safeQty))),
					requiresManualPricing: false,
				};
			}
			return it;
		});
		if (!modified) return st;
		const stTotalKopecks = computeStageItemsTotalKopecks(updatedItems);
		return { ...st, items: updatedItems, totalRub: Math.round(kopecksToRubles(stTotalKopecks)), totalKopecks: stTotalKopecks };
	});
}
