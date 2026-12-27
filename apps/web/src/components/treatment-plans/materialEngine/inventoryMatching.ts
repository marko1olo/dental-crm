/**
 * apps/web/src/components/treatment-plans/materialEngine/inventoryMatching.ts
 *
 * Сопоставление требуемых клинических материалов со складскими остатками клиники.
 */

import type { Kopecks } from "@dental/shared";
import type { ProcedureMaterialNorm } from "../types";
import { THERAPY_MATERIAL_NORMS } from "../treatmentPlanTherapyNorms";
import { SURGICAL_MATERIAL_NORMS } from "../treatmentPlanSurgicalNorms";

export interface InventoryItemLookup {
	readonly id: string;
	readonly name: string;
	readonly stockQuantity: number;
	readonly criticalThreshold?: number | undefined;
	readonly unitCostKopecks?: Kopecks | bigint | string | undefined;
	/** @deprecated Use unitCostKopecks instead (Mandate 8bm). */
	readonly unitCostRub?: string | number | undefined;
	readonly sku?: string | undefined;
	readonly barcode?: string | undefined;
	readonly lotNumber?: string | undefined;
	readonly expirationDate?: string | undefined;
}

export const ORDER_804N_MATERIAL_NORMS_MAP: Record<string, readonly ProcedureMaterialNorm[]> = {
	...THERAPY_MATERIAL_NORMS,
	...SURGICAL_MATERIAL_NORMS,
};

export function matchMaterialToInventoryItem(
	materialName: string,
	inventoryItems?: readonly InventoryItemLookup[],
): InventoryItemLookup | undefined {
	if (!inventoryItems || inventoryItems.length === 0) return undefined;

	const search = materialName.toLowerCase().trim();
	const words = search.split(/\s+/).filter((w) => w.length > 3);

	const exact = inventoryItems.find((it) => it.name.toLowerCase().trim() === search);
	if (exact) return exact;

	return inventoryItems.find((it) => {
		const n = it.name.toLowerCase();
		return words.some((w) => n.includes(w));
	});
}
