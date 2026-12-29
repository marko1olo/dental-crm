import { useCallback, useMemo, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders.js";
import { showToast } from "../../GlobalToast.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import type { InventoryItem } from "../inventoryDataMappers.js";
import { getItemCategoryType, matchesCategory, type MobileInventoryCategoryType } from "./types.js";

export interface InboundDrawerDraft {
	readonly targetItem: InventoryItem | null;
	readonly customName: string;
	readonly lotNumber: string;
	readonly expirationDate: string;
	readonly quantity: number;
}

export function createInboundDrawerDraft(item?: InventoryItem | null): InboundDrawerDraft {
	if (!item) {
		return {
			targetItem: null,
			customName: "",
			lotNumber: "",
			expirationDate: "",
			quantity: 10,
		};
	}
	return {
		targetItem: item,
		customName: item.name,
		lotNumber: item.lotNumber?.trim() ?? "",
		expirationDate: item.expirationDate?.trim() ?? "",
		quantity: 10,
	};
}

export function useMobileInventoryLogic(
	items: readonly InventoryItem[],
	organizationId: string,
	searchQuery: string,
	selectedCategory: MobileInventoryCategoryType,
	onQuickDeduct?: (item: InventoryItem, qty?: number) => void | Promise<void>,
	onReceiveItem?: (item: InventoryItem, qty?: number, lot?: string, exp?: string) => void | Promise<void>,
	onRefresh?: () => void,
	getHeaders?: (extra?: Record<string, string>) => Record<string, string>,
) {
	const [isInboundDrawerOpen, setIsInboundDrawerOpen] = useState(false);
	const [drawerTargetItem, setDrawerTargetItem] = useState<InventoryItem | null>(null);
	const [drawerQuantity, setDrawerQuantity] = useState<number>(10);
	const [drawerLotNumber, setDrawerLotNumber] = useState<string>("");
	const [drawerExpDate, setDrawerExpDate] = useState<string>("");
	const [drawerCustomName, setDrawerCustomName] = useState<string>("");
	const [isSubmittingInbound, setIsSubmittingInbound] = useState(false);
	const [deductingItemIds, setDeductingItemIds] = useState<Record<string, boolean>>({});

	const triggerHaptic = useCallback(() => {
		try {
			if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(25);
		} catch (err) {
			clientLogger.warn("Виброотклик недоступен на устройстве", err, {
				module: "useMobileInventoryLogic",
			});
		}
	}, []);

	const categoryCounts = useMemo(() => {
		const counts: Record<MobileInventoryCategoryType, number> = {
			all: items.length,
			materials: 0,
			anesthesia: 0,
			filling: 0,
			endo: 0,
			implant: 0,
			surgery: 0,
			impression: 0,
			ppe: 0,
		};
		for (const it of items) {
			const type = getItemCategoryType(it);
			if (type !== "all") counts[type]++;
		}
		return counts;
	}, [items]);

	const displayItems = useMemo(() => {
		let list = items.slice();
		if (selectedCategory !== "all") list = list.filter((it) => matchesCategory(it, selectedCategory));
		if (searchQuery.trim()) {
			const q = searchQuery.toLowerCase().trim();
			list = list.filter((it) => it.name.toLowerCase().includes(q) || Boolean(it.sku?.toLowerCase().includes(q)) || Boolean(it.barcode?.toLowerCase().includes(q)) || Boolean(it.lotNumber?.toLowerCase().includes(q)) || Boolean(it.category?.toLowerCase().includes(q)));
		}
		return list;
	}, [items, selectedCategory, searchQuery]);

	const lowStockCount = useMemo(
		() =>
			items.filter((it) => {
				if (it.stockQuantity < 0) return true;
				const threshold = parseStrictFiniteNumber(it.criticalThreshold);
				return (
					it.stockQuantity > 0 &&
					threshold !== null &&
					threshold > 0 &&
					it.stockQuantity <= threshold
				);
			}).length,
		[items],
	);

	const handleExecuteQuickDeduct = async (e: React.MouseEvent, item: InventoryItem) => {
		e.stopPropagation();
		triggerHaptic();
		setDeductingItemIds((prev) => ({ ...prev, [item.id]: true }));
		try {
			if (onQuickDeduct) {
				await onQuickDeduct(item, 1);
			} else {
				const headers = denteClinicalMutationHeaders({
					...(getHeaders ? getHeaders({ "Content-Type": "application/json" }) : { "Content-Type": "application/json" }),
					"Idempotency-Key": generateUuidV7(),
				});
				const res = await fetch(`/api/inventory/${organizationId}/${item.id}/stock`, {
					method: "PATCH",
					headers,
					body: JSON.stringify({ adjustment: -1, allowOverdraft: true, reason: "Быстрое списание у кресла врача" }),
				});
				if (res.ok) {
					const isDeficit = item.stockQuantity <= 1;
					showToast(
						isDeficit
							? `Списано 1 ед. «${item.name}» — недостаточно остатков, списание прошло в минус`
							: `Списано 1 ед. «${item.name}»`,
						isDeficit ? "warning" : "success",
					);
					if (onRefresh) onRefresh();
				} else {
					showToast("Ошибка списания со склада", "error");
				}
			}
		} catch {
			showToast("Сбой сети при списании", "error");
		} finally {
			setDeductingItemIds((prev) => ({ ...prev, [item.id]: false }));
		}
	};

	const handleOpenInboundDrawer = (item?: InventoryItem) => {
		triggerHaptic();
		const draft = createInboundDrawerDraft(item);
		setDrawerTargetItem(draft.targetItem);
		setDrawerCustomName(draft.customName);
		setDrawerLotNumber(draft.lotNumber);
		setDrawerExpDate(draft.expirationDate);
		setDrawerQuantity(draft.quantity);
		setIsInboundDrawerOpen(true);
	};

	return {
		isInboundDrawerOpen, setIsInboundDrawerOpen, drawerTargetItem, setDrawerTargetItem,
		drawerQuantity, setDrawerQuantity, drawerLotNumber, setDrawerLotNumber,
		drawerExpDate, setDrawerExpDate, drawerCustomName, setDrawerCustomName,
		isSubmittingInbound, setIsSubmittingInbound, deductingItemIds,
		triggerHaptic, categoryCounts, displayItems, lowStockCount,
		handleExecuteQuickDeduct, handleOpenInboundDrawer,
	};
}
