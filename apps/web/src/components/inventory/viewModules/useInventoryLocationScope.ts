import { useCallback, useEffect, useMemo, useState } from "react";
import type { Chair } from "@dental/shared";
import type { InventoryItem } from "../inventoryDataMappers.js";

export type InventoryStockLocationFilter = "all" | "main" | "chairside";

export interface InventoryLocationScopeCounts {
	readonly allCount: number;
	readonly mainCount: number;
	readonly chairsideCount: number;
	readonly hasAnyChairsideStock: boolean;
}

function itemHasMainStock(item: InventoryItem): boolean {
	if (item.locationScope === "main" || item.locationScope === "both") {
		return true;
	}
	if (typeof item.mainStockQuantity === "number" && item.mainStockQuantity > 0) {
		return true;
	}
	const hasExplicitChairsideOnly =
		item.locationScope === "chairside" ||
		Boolean(item.chairId || item.cabinetId || item.locationId);
	return !hasExplicitChairsideOnly;
}

function itemHasChairsideStock(item: InventoryItem): boolean {
	if (item.locationScope === "chairside" || item.locationScope === "both") {
		return true;
	}
	if (typeof item.chairsideStockQuantity === "number" && item.chairsideStockQuantity > 0) {
		return true;
	}
	if (item.chairsideWarehouses && item.chairsideWarehouses.length > 0) {
		return true;
	}
	return Boolean(item.chairId || item.cabinetId || item.locationId);
}

function matchChairWarehouse(
	item: InventoryItem,
	selectedChairId: string,
	chair: Chair | undefined,
): number | null {
	if (
		item.chairId === selectedChairId ||
		item.cabinetId === selectedChairId ||
		item.locationId === selectedChairId ||
		item.warehouseId === selectedChairId
	) {
		return item.chairsideStockQuantity ?? item.stockQuantity;
	}

	const chairName = chair?.name.trim().toLowerCase() ?? "";
	const chairRoom = chair?.room?.trim().toLowerCase() ?? "";

	if (item.chairsideWarehouses && item.chairsideWarehouses.length > 0) {
		let matchedQty = 0;
		let matchedAny = false;
		for (const wh of item.chairsideWarehouses) {
			const whIdMatch = wh.warehouseId === selectedChairId;
			const whCode = wh.code?.trim().toLowerCase() ?? "";
			const whName = wh.name.trim().toLowerCase();
			const codeMatch =
				whCode.length > 0 &&
				(whCode === selectedChairId.toLowerCase() || (chairRoom.length > 0 && whCode.includes(chairRoom)));
			const nameMatch =
				(chairName.length > 0 && whName.includes(chairName)) ||
				(chairRoom.length > 0 && whName.includes(chairRoom));
			if (whIdMatch || codeMatch || nameMatch) {
				matchedAny = true;
				matchedQty += wh.qty;
			}
		}
		if (matchedAny) {
			return matchedQty;
		}
	}

	return null;
}

export function summarizeLocationScopeCounts(
	items: readonly InventoryItem[],
): InventoryLocationScopeCounts {
	let mainCount = 0;
	let chairsideCount = 0;
	for (const item of items) {
		if (itemHasMainStock(item)) mainCount += 1;
		if (itemHasChairsideStock(item)) chairsideCount += 1;
	}
	return {
		allCount: items.length,
		mainCount,
		chairsideCount,
		hasAnyChairsideStock: chairsideCount > 0,
	};
}

export function filterInventoryItemsByLocationScope(
	items: readonly InventoryItem[],
	scope: InventoryStockLocationFilter,
	selectedChairId = "all",
	chairs: readonly Chair[] = [],
): InventoryItem[] {
	if (scope === "all") {
		return [...items];
	}

	if (scope === "main") {
		const out: InventoryItem[] = [];
		for (const item of items) {
			if (!itemHasMainStock(item)) continue;
			if (item.locationScope === "both" && typeof item.mainStockQuantity === "number") {
				out.push({ ...item, stockQuantity: item.mainStockQuantity });
			} else {
				out.push(item);
			}
		}
		return out;
	}

	const rawChairId = selectedChairId.trim() || "all";
	const selectedChair =
		rawChairId !== "all"
			? chairs.find((c) => c.id === rawChairId && c.active !== false)
			: undefined;
	// Защита от «призрачного» фильтра: если кресло деактивировано или удалено, откатываем фильтр к «Все кресла».
	const normalizedChairId =
		rawChairId !== "all" && chairs.length > 0 && !selectedChair ? "all" : rawChairId;

	const out: InventoryItem[] = [];
	for (const item of items) {
		if (!itemHasChairsideStock(item)) continue;
		if (normalizedChairId !== "all") {
			const matchedQty = matchChairWarehouse(item, normalizedChairId, selectedChair);
			if (matchedQty === null) continue;
			out.push({ ...item, stockQuantity: matchedQty });
			continue;
		}
		if (item.locationScope === "both" && typeof item.chairsideStockQuantity === "number") {
			out.push({ ...item, stockQuantity: item.chairsideStockQuantity });
		} else {
			out.push(item);
		}
	}
	return out;
}

export interface UseInventoryLocationScopeParams {
	readonly organizationId?: string | undefined;
	readonly items: readonly InventoryItem[];
	readonly allItems?: readonly InventoryItem[] | undefined;
	readonly chairs: readonly Chair[];
	readonly isSoloDoctor: boolean;
}

export function useInventoryLocationScope({
	organizationId,
	items,
	allItems,
	chairs,
	isSoloDoctor,
}: UseInventoryLocationScopeParams) {
	const [locationScope, setLocationScopeState] = useState<InventoryStockLocationFilter>("all");
	const [selectedChairId, setSelectedChairId] = useState<string>("all");

	const activeChairs = useMemo(
		() => chairs.filter((chair) => chair.active !== false),
		[chairs],
	);

	const locationScopeCounts = useMemo(
		() => summarizeLocationScopeCounts(items),
		[items],
	);

	// Для клиники с >= 1 активным креслом (включая соло-врача) показываем локальный
	// разрез запаса без межфилиальных сетей.
	const showLocationScope = activeChairs.length >= 1 || locationScopeCounts.hasAnyChairsideStock;
	const showChairSelector =
		!isSoloDoctor && locationScope === "chairside" && activeChairs.length > 1;
	const effectiveSelectedChairId =
		selectedChairId !== "all" && activeChairs.some((chair) => chair.id === selectedChairId)
			? selectedChairId
			: "all";

	useEffect(() => {
		setLocationScopeState("all");
		setSelectedChairId("all");
	}, [organizationId]);

	useEffect(() => {
		if (!showLocationScope) {
			setLocationScopeState("all");
			setSelectedChairId("all");
			return;
		}
		if (
			selectedChairId !== "all" &&
			!activeChairs.some((chair) => chair.id === selectedChairId)
		) {
			setSelectedChairId("all");
		}
	}, [showLocationScope, activeChairs, selectedChairId]);

	const setLocationScope = useCallback((next: InventoryStockLocationFilter) => {
		setLocationScopeState(next);
		if (next !== "chairside") {
			setSelectedChairId("all");
		}
	}, []);

	const resetLocationScope = useCallback(() => {
		setLocationScopeState("all");
		setSelectedChairId("all");
	}, []);

	const locationScopedItems = useMemo(
		() =>
			showLocationScope
				? filterInventoryItemsByLocationScope(
						items,
						locationScope,
						showChairSelector ? effectiveSelectedChairId : "all",
						activeChairs,
					)
				: [...items],
		[
			items,
			locationScope,
			effectiveSelectedChairId,
			showLocationScope,
			showChairSelector,
			activeChairs,
		],
	);

	const mobileLocationScopedItems = useMemo(() => {
		const source = allItems ?? items;
		return showLocationScope
			? filterInventoryItemsByLocationScope(
					source,
					locationScope,
					showChairSelector ? effectiveSelectedChairId : "all",
					activeChairs,
				)
			: [...source];
	}, [
		allItems,
		items,
		locationScope,
		effectiveSelectedChairId,
		showLocationScope,
		showChairSelector,
		activeChairs,
	]);

	return {
		locationScope,
		setLocationScope,
		selectedChairId: effectiveSelectedChairId,
		setSelectedChairId,
		resetLocationScope,
		activeChairs,
		showLocationScope,
		showChairSelector,
		locationScopeCounts,
		locationScopedItems,
		mobileLocationScopedItems,
	};
}
