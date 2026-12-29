import { useCallback, useEffect, useMemo, useState } from "react";
import {
	fetchExpiringBatchesApi,
	fetchInventoryBatchesApi,
	receiveInventoryBatchApi,
	type InventoryStockBatchRow,
	type ReceiveInventoryBatchInput,
} from "../../../services/inventoryApi.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import { getFefoTrafficLight } from "../fefoTrafficLight.js";
import type { InventoryItem } from "../useInventoryLogic.js";
import type { BatchFilter, EnrichedBatch } from "./batchTrackingTypes.js";

export function useWarehouseBatchData(
	items: readonly InventoryItem[],
	selectedItem?: InventoryItem | null | undefined,
	isOpen = true,
) {
	const [searchQuery, setSearchQuery] = useState("");
	const [activeFilter, setActiveFilter] = useState<BatchFilter>("all");
	const [selectedTargetItem, setSelectedTargetItem] =
		useState<InventoryItem | null>(selectedItem || null);
	const [serverBatches, setServerBatches] = useState<readonly InventoryStockBatchRow[] | null>(null);
	const [expiringBatchesCount, setExpiringBatchesCount] = useState<number | null>(null);
	const [isLoadingBatches, setIsLoadingBatches] = useState(false);
	const [batchesError, setBatchesError] = useState<string | null>(null);
	const [reloadTick, setReloadTick] = useState(0);

	useEffect(() => {
		if (selectedItem) {
			setSelectedTargetItem(selectedItem);
		} else if (items.length > 0 && !selectedTargetItem) {
			setSelectedTargetItem(items[0] ?? null);
		}
	}, [selectedItem, items, selectedTargetItem]);

	const reloadBatches = useCallback(() => {
		setReloadTick((prev) => prev + 1);
	}, []);

	const receiveBatch = useCallback(
		async (input: ReceiveInventoryBatchInput) => {
			const res = await receiveInventoryBatchApi(input);
			setReloadTick((prev) => prev + 1);
			return res;
		},
		[],
	);

	useEffect(() => {
		if (!isOpen || typeof window === "undefined" || typeof window.fetch !== "function") {
			return;
		}
		const controller = new AbortController();
		setIsLoadingBatches(true);
		setBatchesError(null);

		void Promise.all([
			fetchInventoryBatchesApi(
				{
					...(selectedTargetItem?.id ? { itemId: selectedTargetItem.id } : {}),
					status: "all",
					limit: 500,
				},
				{ signal: controller.signal },
			),
			fetchExpiringBatchesApi(30, { signal: controller.signal }),
		])
			.then(([batches, expiring]) => {
				if (controller.signal.aborted) return;
				setServerBatches(batches);
				setExpiringBatchesCount(expiring.length);
				setBatchesError(null);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
					return;
				}
				clientLogger.warn("[useWarehouseBatchData] Ошибка загрузки партий FEFO", err, {
					module: "InventoryBatches",
				});
				setBatchesError(
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось загрузить партии со склада. Проверьте связь и нажмите «Повторить».",
				);
			})
			.finally(() => {
				if (!controller.signal.aborted) {
					setIsLoadingBatches(false);
				}
			});

		return () => controller.abort();
	}, [isOpen, selectedTargetItem?.id, reloadTick]);

	const itemsById = useMemo(
		() => new Map(items.map((item) => [item.id, item])),
		[items],
	);

	const enrichedBatches = useMemo<EnrichedBatch[]>(() => {
		if (serverBatches && serverBatches.length > 0) {
			return serverBatches.map((row) => {
				const matchedItem = itemsById.get(row.inventoryItemId);
				const syntheticItem: InventoryItem = matchedItem ?? {
					id: row.inventoryItemId,
					name: row.itemName || "Материал склада",
					category: row.itemCategory || "material",
					unit: row.itemUnit || "шт.",
					stockQuantity: row.remainingQty ?? 0,
					criticalThreshold: 0,
					unitCostRub:
						row.purchasePricePerUnit !== null && row.purchasePricePerUnit !== undefined
							? String(row.purchasePricePerUnit)
							: "0",
					lotNumber: row.batchNumber,
					...(row.expirationDate ? { expirationDate: row.expirationDate } : {}),
					...(row.barcode ? { barcode: row.barcode } : {}),
					updatedAt: "",
				};
				const expDate = row.expirationDate || "";
				const fefoInfo = expDate
					? getFefoTrafficLight(expDate)
					: { daysLeft: Number.MAX_SAFE_INTEGER, status: "unknown" as const, badgeText: "Срок не указан" };
				return {
					item: syntheticItem,
					lotNumber: row.batchNumber,
					expirationDate: expDate,
					daysLeft: fefoInfo.daysLeft,
					fefoStatus: fefoInfo.status,
					fefoBadge: fefoInfo.badgeText,
					quantity: row.remainingQty ?? 0,
				};
			});
		}

		return items.map((item) => {
			const expDate = item.expirationDate || "";
			const fefoInfo = expDate
				? getFefoTrafficLight(expDate)
				: { daysLeft: Number.MAX_SAFE_INTEGER, status: "unknown" as const, badgeText: "Срок не указан" };
			const parsedQty = parseStrictFiniteNumber(item.stockQuantity);
			if (
				parsedQty === null &&
				item.stockQuantity !== null &&
				item.stockQuantity !== undefined &&
				String(item.stockQuantity).trim() !== ""
			) {
				clientLogger.warn("[useWarehouseBatchData] Повреждённый остаток партии", {
					itemId: item.id,
					stockQuantity: String(item.stockQuantity),
				});
			}
			return {
				item,
				lotNumber: item.lotNumber || "",
				expirationDate: expDate,
				daysLeft: fefoInfo.daysLeft,
				fefoStatus: fefoInfo.status,
				fefoBadge: fefoInfo.badgeText,
				quantity: parsedQty ?? 0,
			};
		});
	}, [items, itemsById, serverBatches]);

	const filteredBatches = useMemo(() => {
		let list = enrichedBatches;
		if (selectedTargetItem) {
			list = list.filter((b) => b.item.id === selectedTargetItem.id);
		}
		if (searchQuery.trim()) {
			const q = searchQuery.toLowerCase();
			list = list.filter(
				(b) =>
					b.item.name.toLowerCase().includes(q) ||
					b.lotNumber.toLowerCase().includes(q) ||
					Boolean(b.item.sku?.toLowerCase().includes(q)),
			);
		}
		if (activeFilter === "expired") {
			list = list.filter((b) => b.fefoStatus === "red");
		} else if (activeFilter === "warning_soon") {
			list = list.filter((b) => b.fefoStatus === "yellow");
		} else if (activeFilter === "good") {
			list = list.filter((b) => b.fefoStatus === "green");
		}
		return [...list].sort((a, b) => a.daysLeft - b.daysLeft);
	}, [enrichedBatches, selectedTargetItem, searchQuery, activeFilter]);

	const stats = useMemo(() => {
		let expired = 0;
		let warning = 0;
		let good = 0;
		for (const b of enrichedBatches) {
			if (b.fefoStatus === "red") expired++;
			else if (b.fefoStatus === "yellow") warning++;
			else if (b.fefoStatus === "green") good++;
		}
		return {
			total: enrichedBatches.length,
			expired,
			warning: expiringBatchesCount !== null ? Math.max(warning, expiringBatchesCount) : warning,
			good,
		};
	}, [enrichedBatches, expiringBatchesCount]);

	return {
		searchQuery,
		setSearchQuery,
		activeFilter,
		setActiveFilter,
		selectedTargetItem,
		setSelectedTargetItem,
		filteredBatches,
		stats,
		isLoadingBatches,
		batchesError,
		reloadBatches,
		receiveBatch,
	};
}
