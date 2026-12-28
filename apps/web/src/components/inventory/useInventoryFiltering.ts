import { kopecksToRubles, multiplyKopecks, sumKopecks } from "@dental/shared";
import React, { useMemo, useState } from "react";
import { clientLogger } from "../../services/logging/clientLogger.js";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../utils/strictNumberParsing.js";
import type { InventoryItem } from "./inventoryDataMappers.js";

export interface UseInventoryFilteringParams {
	readonly items: InventoryItem[];
	readonly showModal: boolean;
	readonly adjustingItem: InventoryItem | null;
	readonly confirmDialogOpen: boolean;
	readonly setFormData: React.Dispatch<
		React.SetStateAction<{
			name: string;
			threshold: string;
			unitCostRub: string;
			sku: string;
			barcode: string;
			lotNumber: string;
			expirationDate: string;
		}>
	>;
	readonly setEditingItem: (item: InventoryItem | null) => void;
	readonly setShowModal: (show: boolean) => void;
}

export function countCriticalInventoryItems(
	items: readonly Pick<InventoryItem, "stockQuantity" | "criticalThreshold">[],
): number {
	return items.filter((i) => {
		const qty = parseStrictFiniteNumber(i.stockQuantity);
		if (qty === null) return false;
		if (qty < 0) return true;
		const threshold = parseStrictFiniteNumber(i.criticalThreshold);
		return qty > 0 && threshold !== null && threshold > 0 && qty <= threshold;
	}).length;
}

export function useInventoryFiltering({
	items,
}: UseInventoryFilteringParams) {
	const [searchQuery, setSearchQuery] = useState("");
	const [scannedBarcode] = useState<string>("");
	const [isScannerActive, setIsScannerActive] = useState(false);

	const filteredItems = useMemo(() => {
		if (!searchQuery.trim()) return items;
		const q = searchQuery.toLowerCase();
		return items.filter(
			(i) =>
				i.name.toLowerCase().includes(q) ||
				i.sku?.toLowerCase().includes(q) ||
				i.barcode?.toLowerCase().includes(q),
		);
	}, [items, searchQuery]);

	const criticalItemsCount = useMemo(
		() => countCriticalInventoryItems(items),
		[items],
	);

	const totalValue = useMemo(() => {
		const totalKopecks = sumKopecks(
			items.map((item) => {
				const unitCostKopecks = parseStrictRublesToKopecks(item.unitCostRub);
				if (
					unitCostKopecks === null &&
					item.unitCostRub !== null &&
					item.unitCostRub !== undefined &&
					String(item.unitCostRub).trim() !== ""
				) {
					clientLogger.warn("[useInventoryFiltering] Повреждённая себестоимость позиции склада", {
						itemId: item.id,
						unitCostRub: String(item.unitCostRub),
					});
				}
				const parsedQty = parseStrictFiniteNumber(item.stockQuantity);
				if (
					parsedQty === null &&
					item.stockQuantity !== null &&
					item.stockQuantity !== undefined &&
					String(item.stockQuantity).trim() !== ""
				) {
					clientLogger.warn("[useInventoryFiltering] Повреждённый остаток позиции склада", {
						itemId: item.id,
						stockQuantity: String(item.stockQuantity),
					});
				}
				if (
					unitCostKopecks === null ||
					unitCostKopecks <= 0 ||
					parsedQty === null ||
					parsedQty <= 0
				) {
					return 0;
				}
				return multiplyKopecks(unitCostKopecks, Math.round(parsedQty));
			}),
		);
		return kopecksToRubles(totalKopecks);
	}, [items]);

	return {
		searchQuery,
		setSearchQuery,
		scannedBarcode,
		isScannerActive,
		setIsScannerActive,
		filteredItems,
		criticalItemsCount,
		lowStockCount: criticalItemsCount,
		totalValue,
		totalItems: items.length,
	};
}
