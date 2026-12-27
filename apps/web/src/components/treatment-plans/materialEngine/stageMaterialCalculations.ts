/**
 * apps/web/src/components/treatment-plans/materialEngine/stageMaterialCalculations.ts
 *
 * Расчет потребности и себестоимости материалов для этапа комплексного плана лечения.
 */

import {
	type Kopecks,
	calculateKopecksSharePercent,
	kopecksSub,
	kopecksToRubles,
	multiplyKopecksFractional,
	parseStrictInteger,
	parseStrictRublesToKopecks,
	sumKopecks,
	toExactKopecks,
} from "@dental/shared";
import type {
	PlanStageMaterialRequirement,
	StageMaterialCostSummary,
	TreatmentPlanStage,
} from "../types";
import {
	ORDER_804N_MATERIAL_NORMS_MAP,
	matchMaterialToInventoryItem,
	type InventoryItemLookup,
} from "./inventoryMatching";

function roundQuantity(value: number): number {
	return Math.round(value * 10000) / 10000;
}

function resolveProcedureQuantity(rawQuantity: unknown): number {
	return typeof rawQuantity === "number" && Number.isFinite(rawQuantity) && rawQuantity > 0
		? rawQuantity
		: 1;
}

export interface StageMaterialCalculationOptions {
	/**
	 * Явный флаг оценочной себестоимости по эталонным нормам.
	 * По умолчанию false: отсутствующая закупочная цена остаётся undefined (unpricedCount / «Цена не указана»),
	 * чтобы реальная экономика этапа никогда не подменялась хардкодной ценой.
	 */
	readonly allowNormFallbackCost?: boolean | undefined;
}

export function resolveMatchedUnitCostKopecks(
	matchedInv: InventoryItemLookup | undefined,
	fallbackNormKopecks: Kopecks,
	options?: StageMaterialCalculationOptions,
): Kopecks | undefined {
	const fallbackValue: Kopecks | undefined =
		options?.allowNormFallbackCost === true
			? toExactKopecks(fallbackNormKopecks)
			: undefined;

	if (!matchedInv) return fallbackValue;

	if (matchedInv.unitCostKopecks !== undefined) {
		const rawKop = matchedInv.unitCostKopecks;
		if (typeof rawKop === "bigint" && rawKop >= 0n) {
			return toExactKopecks(rawKop);
		}
		if (typeof rawKop === "number" && Number.isInteger(rawKop) && rawKop >= 0) {
			return toExactKopecks(rawKop);
		}
		if (typeof rawKop === "string") {
			const parsedInt = parseStrictInteger(rawKop);
			if (parsedInt !== null && parsedInt >= 0) {
				return toExactKopecks(parsedInt);
			}
		}
		return fallbackValue;
	}

	if (matchedInv.unitCostRub !== undefined && matchedInv.unitCostRub !== "") {
		const parsed = parseStrictRublesToKopecks(matchedInv.unitCostRub);
		if (parsed !== null && parsed >= 0) {
			return parsed;
		}
	}

	return fallbackValue;
}

function resolveEffectiveNormQuantity(
	rawQuantity: number,
	scalingMode: "per_canal" | "per_tooth" | undefined,
): number {
	return scalingMode === "per_tooth" && rawQuantity > 1 ? 1 : rawQuantity;
}

export function calculateStageMaterialRequirements(
	stage: TreatmentPlanStage,
	inventoryItems?: readonly InventoryItemLookup[],
	options?: StageMaterialCalculationOptions,
): StageMaterialCostSummary {
	const resultItems: PlanStageMaterialRequirement[] = [];

	const stageTotalRequiredByMaterial = new Map<string, number>();
	for (const proc of stage.items) {
		const code = proc.code804n;
		const norms = (code ? ORDER_804N_MATERIAL_NORMS_MAP[code] : undefined) ?? [];
		const qty = resolveProcedureQuantity(proc.quantity);
		for (const norm of norms) {
			const effectiveQty = resolveEffectiveNormQuantity(qty, norm.scalingMode);
			const reqQty = roundQuantity(norm.quantityPerProcedure * effectiveQty);
			const current = stageTotalRequiredByMaterial.get(norm.materialName) ?? 0;
			stageTotalRequiredByMaterial.set(norm.materialName, roundQuantity(current + reqQty));
		}
	}

	for (const proc of stage.items) {
		const code = proc.code804n;
		const norms = (code ? ORDER_804N_MATERIAL_NORMS_MAP[code] : undefined) ?? [];
		const qty = resolveProcedureQuantity(proc.quantity);

		for (const norm of norms) {
			const effectiveQty = resolveEffectiveNormQuantity(qty, norm.scalingMode);
			const reqQty = roundQuantity(norm.quantityPerProcedure * effectiveQty);
			const matchedInv = matchMaterialToInventoryItem(norm.materialName, inventoryItems);
			const unitCostKopecks = resolveMatchedUnitCostKopecks(
				matchedInv,
				norm.defaultUnitCostKopecks,
				options,
			);
			const unitCostRub =
				unitCostKopecks !== undefined ? kopecksToRubles(unitCostKopecks) : undefined;
			const totalCostKopecks =
				unitCostKopecks !== undefined
					? multiplyKopecksFractional(unitCostKopecks, reqQty)
					: undefined;
			const totalCostRub =
				totalCostKopecks !== undefined ? Math.round(kopecksToRubles(totalCostKopecks)) : undefined;

			const inStockQuantity = matchedInv ? matchedInv.stockQuantity : undefined;
			const totalRequiredForStage = stageTotalRequiredByMaterial.get(norm.materialName) ?? reqQty;
			const isDeficit = inStockQuantity !== undefined && inStockQuantity < totalRequiredForStage;
			const deficitQuantity = isDeficit ? roundQuantity(totalRequiredForStage - inStockQuantity) : 0;

			const item: PlanStageMaterialRequirement = {
				id: `${stage.stageNumber}-${proc.id}-${norm.id}`,
				materialName: norm.materialName,
				serviceCode: proc.serviceCode || code,
				order804nCode: code ?? "",
				procedureName: proc.name,
				quantityRequired: reqQty,
				unitOfMeasure: norm.unitOfMeasure,
				...(unitCostRub !== undefined ? { unitCostRub } : {}),
				unitCostKopecks,
				...(totalCostRub !== undefined ? { totalCostRub } : {}),
				totalCostKopecks,
				isDeficit,
				deficitQuantity,
				hideInPatientPresentation: Boolean(
					norm.hideInPatientPresentation ||
						/салфетк|ватн.*валик|чехол для позиционер/i.test(norm.materialName),
				),
				...(typeof proc.toothNumber === "number" ? { toothNumber: proc.toothNumber } : {}),
				...(matchedInv?.id ? { inventoryItemId: matchedInv.id } : {}),
				...(typeof inStockQuantity === "number" ? { inStockQuantity } : {}),
			};
			resultItems.push(item);
		}
	}

	const pricedCosts = resultItems.flatMap((i) =>
		i.totalCostKopecks !== undefined &&
		((typeof i.totalCostKopecks === "number" && Number.isFinite(i.totalCostKopecks)) ||
			typeof i.totalCostKopecks === "bigint")
			? [i.totalCostKopecks]
			: [],
	);
	const totalMaterialsCostKopecks = sumKopecks(pricedCosts);
	const totalMaterialsCostRub = Math.round(kopecksToRubles(totalMaterialsCostKopecks));
	const serviceRevenueKopecks = toExactKopecks(stage.totalKopecks);
	const serviceRevenueRub = stage.totalRub;
	const grossMarginKopecks = toExactKopecks(
		Math.max(0, kopecksSub(serviceRevenueKopecks, totalMaterialsCostKopecks)),
	);
	const grossMarginRub = Math.round(kopecksToRubles(grossMarginKopecks));
	const deficitCount = resultItems.filter((i) => i.isDeficit).length;
	const unpricedCount = resultItems.filter(
		(i) =>
			(typeof i.unitCostKopecks !== "number" && typeof i.unitCostKopecks !== "bigint") ||
			(typeof i.unitCostKopecks === "number" && !Number.isFinite(i.unitCostKopecks)) ||
			(typeof i.totalCostKopecks !== "number" && typeof i.totalCostKopecks !== "bigint") ||
			(typeof i.totalCostKopecks === "number" && !Number.isFinite(i.totalCostKopecks)),
	).length;
	const allItemsUnpriced = resultItems.length > 0 && unpricedCount === resultItems.length;
	const marginPercent = allItemsUnpriced
		? Number.NaN
		: calculateKopecksSharePercent(grossMarginKopecks, serviceRevenueKopecks, 0);

	return {
		stageNumber: stage.stageNumber,
		stageTitle: stage.title,
		items: resultItems,
		totalMaterialsCostKopecks,
		totalMaterialsCostRub,
		serviceRevenueKopecks,
		serviceRevenueRub,
		grossMarginKopecks,
		grossMarginRub,
		marginPercent,
		hasDeficit: deficitCount > 0,
		deficitCount,
		unpricedCount,
	};
}
