import { useCallback, useEffect, useRef, useState } from "react";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { useInventoryStore } from "../../store/inventoryStore.js";
import { isDemoShowcaseMode } from "../../utils/demoModeEngine.js";
import { parseStrictRublesInput } from "../../utils/strictNumberParsing.js";
import { showToast } from "../GlobalToast.js";
import { buildCanonicalFallbackWarehouseItems } from "./bomModules/materialBomTypes.js";
import {
	type InventoryItem,
	inventoryItemFromServer,
} from "./inventoryDataMappers.js";
import { onClinicEvent } from "../../lib/clinicEventBus";

export function useInventoryStockFetcher(
	effectiveOrgId: string,
	getHeaders: (extra?: Record<string, string>) => Record<string, string>,
) {
	const storeItems = useInventoryStore((s) => s.items);
	const [items, setItems] = useState<InventoryItem[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const getHeadersRef = useRef(getHeaders);
	getHeadersRef.current = getHeaders;
	const itemsCountRef = useRef(0);
	itemsCountRef.current = items.length;
	const inFlightControllerRef = useRef<AbortController | null>(null);

	// Synchronize local state with store updates
	useEffect(() => {
		if (storeItems.length > 0) {
			setItems((prev) => {
				const storeMap = new Map(storeItems.map((i) => [i.id, i]));
				return prev.map((item) => {
					const updated = storeMap.get(item.id);
					if (updated && updated.stockQuantity !== item.stockQuantity) {
						return { ...item, stockQuantity: updated.stockQuantity };
					}
					return item;
				});
			});
		}
	}, [storeItems]);

	const fetchItems = useCallback(async () => {
		if (!effectiveOrgId) {
			inFlightControllerRef.current?.abort();
			inFlightControllerRef.current = null;
			setIsLoading(false);
			return;
		}
		inFlightControllerRef.current?.abort();
		const controller = new AbortController();
		inFlightControllerRef.current = controller;
		try {
			setIsLoading(true);
			setLoadError(null);
			const res = await fetch(`/api/inventory/${effectiveOrgId}`, {
				headers: getHeadersRef.current(),
				signal: controller.signal,
			});
			if (!res.ok) {
				const errMsg = await readApiErrorMessage(
					res,
					`Ошибка загрузки склада (${res.status})`,
				);
				throw new Error(errMsg);
			}
			const rawJson: unknown = await res.json();
			if (controller.signal.aborted) return;
			const unwrapped = unwrapApiEnvelope(rawJson);
			const listCandidate = Array.isArray(unwrapped)
				? unwrapped
				: isPlainRecord(unwrapped) && Array.isArray(unwrapped.items)
					? unwrapped.items
					: null;
			if (!listCandidate) {
				throw new Error("Сервер вернул некорректный формат остатков склада");
			}
			const parsed = listCandidate.map(inventoryItemFromServer);
			const finalItems =
				parsed.length > 0
					? parsed
					: isDemoShowcaseMode()
						? buildCanonicalFallbackWarehouseItems()
						: [];
			setItems(finalItems);
			useInventoryStore.getState().setItems(
				finalItems.map((it) => {
					const parsedCostRub = parseStrictRublesInput(it.unitCostRub);
					if (
						parsedCostRub === null &&
						it.unitCostRub !== null &&
						it.unitCostRub !== undefined &&
						String(it.unitCostRub).trim() !== ""
					) {
						clientLogger.warn("[useInventoryStockFetcher] Повреждённая себестоимость позиции склада", {
							itemId: it.id,
							unitCostRub: String(it.unitCostRub),
						});
					}
					return {
						id: it.id,
						name: it.name,
						sku: it.sku || null,
						barcode: it.barcode || null,
						stockQuantity: it.stockQuantity,
						criticalThreshold: it.criticalThreshold,
						...(it.unitCostKopecks !== undefined && it.unitCostKopecks > 0
							? { unitCostKopecks: it.unitCostKopecks }
							: {}),
						...(parsedCostRub !== null && parsedCostRub > 0
							? { unitCostRub: parsedCostRub }
							: {}),
						lotNumber: it.lotNumber || null,
						expirationDate: it.expirationDate || null,
						isOverdraft: it.stockQuantity <= 0,
					};
				}),
			);
			setLoadError(null);
		} catch (err: unknown) {
			if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
				return;
			}
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось загрузить остатки со склада";
			clientLogger.warn("[useInventoryStockFetcher] Ошибка загрузки остатков склада", err, {
				module: "Inventory",
			});
			setLoadError(msg);
			if (isDemoShowcaseMode()) {
				setItems(buildCanonicalFallbackWarehouseItems());
			} else if (itemsCountRef.current > 0) {
				showToast(msg, "error");
			}
		} finally {
			if (inFlightControllerRef.current === controller) {
				inFlightControllerRef.current = null;
				setIsLoading(false);
			}
		}
	}, [effectiveOrgId]);

	useEffect(() => {
		if (effectiveOrgId) {
			void fetchItems();
			return () => {
				inFlightControllerRef.current?.abort();
			};
		}
		setIsLoading(false);
		return undefined;
	}, [effectiveOrgId, fetchItems]);

	useEffect(() => {
		return onClinicEvent("inventory:reload", () => {
			void fetchItems();
		});
	}, [fetchItems]);

	return { items, setItems, isLoading, loadError, fetchItems };
}
