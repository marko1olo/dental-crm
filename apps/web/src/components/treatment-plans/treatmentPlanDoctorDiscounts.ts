/**
 * treatmentPlanDoctorDiscounts.ts — расчет скидок врача (процентных и фиксированных в рублях)
 * с копеечной точностью без округлительного дрейфа (Мандаты 8e, 8n).
 */

import {
	allocateGlobalDiscountCents,
	basisPointsFromPercent,
	multiplyKopecks,
	parseKopecks,
	percentageOfKopecks,
	sumKopecks,
	toExactKopecks,
} from "@dental/shared/money";
import type { TreatmentPlanStage } from "./types";
import { calculateStageTotals } from "./treatmentPlanPricingEngine";
import {
	calculateItemDiscountedState,
	calculateItemLineDiscountedState,
	getItemBaseUnitPriceKopecks,
} from "./doctorDiscounts/applyItemDiscountHelper";

/**
 * Применяет свободную скидку врача (0-100%) к процедурам этапа (Мандат 8e).
 * При 100% скидке цена становится 0 ₽ (гарантия клиники).
 * Опционально targetStageNumber ограничивает применение скидки конкретным этапом.
 */
export function applyDoctorDiscountToStages(
	stages: readonly TreatmentPlanStage[],
	discountPercent: number,
	targetStageNumber?: number,
): readonly TreatmentPlanStage[] {
	const validPct = Math.max(0, Math.min(100, discountPercent));

	return stages.map((stage) => {
		if (targetStageNumber !== undefined && targetStageNumber > 0 && stage.stageNumber !== targetStageNumber) {
			return stage;
		}

		const updatedItems = stage.items.map((it) => {
			const baseUnitPriceKop = getItemBaseUnitPriceKopecks(it);
			const discountKopPerUnit =
				validPct > 0 ? percentageOfKopecks(baseUnitPriceKop, basisPointsFromPercent(validPct)) : toExactKopecks(0);
			return calculateItemDiscountedState(it, discountKopPerUnit);
		});

		const stageTotals = calculateStageTotals(updatedItems);
		return {
			...stage,
			items: updatedItems,
			totalRub: stageTotals.totalRub,
			totalKopecks: stageTotals.totalKopecks,
		};
	});
}

/**
 * Применяет фиксированную скидку врача в рублях к этапам плана лечения (Мандат 8e).
 * Сумма скидки распределяется пропорционально стоимости процедур с копеечной точностью.
 * Опционально targetStageNumber ограничивает применение скидки конкретным этапом.
 */
export function applyDoctorFixedDiscountToStages(
	stages: readonly TreatmentPlanStage[],
	discountRub: number,
	targetStageNumber?: number,
): readonly TreatmentPlanStage[] {
	const validDiscountRub = Math.max(0, discountRub);
	if (validDiscountRub === 0) return stages;

	const targetStages = targetStageNumber && targetStageNumber > 0
		? stages.filter((s) => s.stageNumber === targetStageNumber)
		: stages;

	const targetTotalKop = sumKopecks(targetStages.map((s) => s.totalKopecks));
	if (targetTotalKop <= 0) return stages;

	const allocItems: Array<{ id: string; amountCents: bigint }> = [];
	for (const stage of targetStages) {
		for (let idx = 0; idx < stage.items.length; idx += 1) {
			const it = stage.items[idx];
			if (!it) continue;
			const qty = Math.max(1, it.quantity || 1);
			const lineGrossKop = multiplyKopecks(getItemBaseUnitPriceKopecks(it), qty);
			allocItems.push({
				id: `${stage.stageNumber}:${idx}`,
				amountCents: BigInt(lineGrossKop),
			});
		}
	}

	const discountKop = Math.min(targetTotalKop, parseKopecks(validDiscountRub));
	const allocatedDiscounts = allocateGlobalDiscountCents(allocItems, BigInt(discountKop));

	return stages.map((stage) => {
		if (targetStageNumber !== undefined && targetStageNumber > 0 && stage.stageNumber !== targetStageNumber) {
			return stage;
		}

		const updatedItems = stage.items.map((it, idx) => {
			const lineDiscountBig = allocatedDiscounts.get(`${stage.stageNumber}:${idx}`) ?? 0n;
			const lineDiscountKop = toExactKopecks(Number(lineDiscountBig));
			return calculateItemLineDiscountedState(it, lineDiscountKop);
		});

		const stageTotals = calculateStageTotals(updatedItems);
		return {
			...stage,
			items: updatedItems,
			totalRub: stageTotals.totalRub,
			totalKopecks: stageTotals.totalKopecks,
		};
	});
}
