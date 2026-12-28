import {
	CANONICAL_PROCEDURE_RECIPES,
	formatInventoryUnitRu,
	kopecksToRubles,
} from "@dental/shared";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../../utils/strictNumberParsing.js";
import type { ProcedureMaterialRuleViewItem } from "./materialBomTypes.js";

/**
 * Builds canonical clinical fallback BOM rules using CANONICAL_PROCEDURE_RECIPES SSOT.
 * Stock quantity and critical threshold stay strictly 0 (never fabricated 25/5).
 */
export function buildCanonicalFallbackBomRules(): ProcedureMaterialRuleViewItem[] {
	const rules: ProcedureMaterialRuleViewItem[] = [];
	for (const recipe of CANONICAL_PROCEDURE_RECIPES) {
		const sId = `srv-${recipe.code804n.replace(/\./g, "-").toLowerCase()}`;
		for (const item of recipe.items) {
			rules.push({
				id: `rule-${sId}-${item.id}`,
				serviceId: sId,
				serviceCode: recipe.code804n,
				serviceTitle: recipe.titleRu,
				serviceCategory: recipe.category,
				specialty: "therapist",
				inventoryItemId: item.inventoryItemId,
				itemName: item.nameRu,
				category: item.category,
				unit: formatInventoryUnitRu(item.unit),
				stockQuantity: 0,
				criticalThreshold: 0,
				unitCostRub: String(kopecksToRubles(item.estimatedUnitCostKopecks)),
				quantityToDeduct: item.standardQuantity,
			});
		}
	}
	return rules;
}

export function buildCanonicalFallbackWarehouseItems(
	sourceRules: readonly ProcedureMaterialRuleViewItem[] = buildCanonicalFallbackBomRules(),
) {
	const map = new Map<
		string,
		{
			id: string;
			name: string;
			stockQuantity: number;
			criticalThreshold: number;
			unitCostRub: string;
			updatedAt: string;
			unit: string;
		}
	>();
	for (const r of sourceRules) {
		if (!map.has(r.inventoryItemId)) {
			const parsedStock = parseStrictFiniteNumber(r.stockQuantity);
			const parsedThreshold = parseStrictFiniteNumber(r.criticalThreshold);
			const parsedUnitCostKop = parseStrictRublesToKopecks(r.unitCostRub);
			map.set(r.inventoryItemId, {
				id: r.inventoryItemId,
				name: r.itemName,
				stockQuantity: parsedStock !== null ? parsedStock : 0,
				criticalThreshold:
					parsedThreshold !== null && parsedThreshold >= 0 ? parsedThreshold : 0,
				unitCostRub:
					parsedUnitCostKop !== null && parsedUnitCostKop >= 0
						? String(kopecksToRubles(parsedUnitCostKop))
						: "0",
				updatedAt: new Date().toISOString(),
				unit: r.unit,
			});
		}
	}
	return Array.from(map.values());
}
