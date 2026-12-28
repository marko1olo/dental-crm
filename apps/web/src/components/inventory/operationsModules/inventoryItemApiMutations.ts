import { generateUuidV7 } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders.js";
import { normalizeRubAmountInput } from "../../../rubAmountInput.js";
import { logger } from "../../../utils/logger.js";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import type { InventoryItem } from "../inventoryDataMappers.js";

export interface SaveInventoryItemParams {
	effectiveOrgId: string;
	getHeaders: (extra?: Record<string, string>) => Record<string, string>;
	formData: {
		name: string;
		threshold: string;
		unitCostRub: string;
		sku: string;
		barcode: string;
		lotNumber: string;
		expirationDate: string;
	};
	editingItem: InventoryItem | null;
}

export async function saveInventoryItemApi({
	effectiveOrgId,
	getHeaders,
	formData,
	editingItem,
}: SaveInventoryItemParams): Promise<{ success: boolean; error?: string }> {
	const typedCost = formData.unitCostRub.trim();
	const parsedCost = typedCost ? normalizeRubAmountInput(typedCost) : 0;
	if (parsedCost === null) {
		return { success: false, error: "Цену укажите цифрами, копейки после запятой: 12,50" };
	}
	const typedThreshold = formData.threshold.trim();
	const parsedThreshold = typedThreshold === "" ? 0 : parseStrictFiniteNumber(typedThreshold);
	if (parsedThreshold === null || parsedThreshold < 0 || !Number.isInteger(parsedThreshold)) {
		return {
			success: false,
			error: "Минимальный остаток укажите целым числом от 0, например 5",
		};
	}
	const threshold = parsedThreshold;

	try {
		const bodyData = {
			name: formData.name.trim(),
			criticalThreshold: threshold,
			unitCostRub: parsedCost,
			sku: formData.sku.trim() || null,
			barcode: formData.barcode.trim() || null,
			lotNumber: formData.lotNumber.trim() || null,
			expirationDate: formData.expirationDate.trim() || null,
		};
		const url = editingItem
			? `/api/inventory/items/${encodeURIComponent(editingItem.id)}`
			: `/api/inventory/${effectiveOrgId}`;
		const res = await fetch(url, {
			method: editingItem ? "PATCH" : "POST",
			headers: denteClinicalMutationHeaders({
				...getHeaders({ "Content-Type": "application/json" }),
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(editingItem ? bodyData : { ...bodyData, stockQuantity: 0 }),
		});
		return { success: res.ok };
	} catch (e) {
		logger.error(e);
		return { success: false, error: "Системная ошибка" };
	}
}

export async function deleteInventoryItemApi(
	effectiveOrgId: string,
	itemId: string,
	getHeaders: (extra?: Record<string, string>) => Record<string, string>,
): Promise<boolean> {
	try {
		const res = await fetch(`/api/inventory/${effectiveOrgId}/${itemId}`, {
			method: "DELETE",
			headers: denteClinicalMutationHeaders({
				...getHeaders(),
				"Idempotency-Key": generateUuidV7(),
			}),
		});
		return res.ok;
	} catch (e) {
		logger.error(e);
		return false;
	}
}
