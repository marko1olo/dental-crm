import { useCallback, useEffect, useRef, useState } from "react";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { isDemoShowcaseMode } from "../../../utils/demoModeEngine.js";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import { showToast } from "../../GlobalToast.js";
import {
	buildCanonicalFallbackBomRules,
	buildCanonicalFallbackWarehouseItems,
	type MaterialBomWarehouseItem,
	type ProcedureMaterialRuleViewItem,
} from "./materialBomTypes.js";
import { useMaterialBomsComputations } from "./useMaterialBomsComputations.js";
import { useMaterialBomsMutations } from "./useMaterialBomsMutations.js";

function isBomRuleItem(value: unknown): value is ProcedureMaterialRuleViewItem {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.serviceId === "string" &&
		typeof value.inventoryItemId === "string"
	);
}

export function mapRawWarehouseItemForBom(
	r: Record<string, unknown>,
): MaterialBomWarehouseItem {
	const parsedStock = parseStrictFiniteNumber(
		r.stockQuantity ?? r.stock_quantity ?? r.currentQty ?? r.current_qty,
	);
	const parsedThreshold = parseStrictFiniteNumber(
		r.criticalThreshold ?? r.critical_threshold ?? r.minQty ?? r.min_qty,
	);
	const parsedUnitCost = parseStrictFiniteNumber(
		r.unitCostRub ?? r.unit_cost_rub ?? r.pricePerUnit ?? r.price_per_unit,
	);
	return {
		id: String(r.id ?? ""),
		name: String(r.name ?? ""),
		stockQuantity: parsedStock ?? 0,
		criticalThreshold:
			parsedThreshold !== null && parsedThreshold >= 0 ? parsedThreshold : null,
		unitCostRub:
			parsedUnitCost !== null && parsedUnitCost >= 0 ? String(parsedUnitCost) : "0",
		updatedAt: String(r.updatedAt ?? ""),
		unit: String(r.unit ?? "шт."),
	};
}

export interface UseMaterialBomsDataParams {
	readonly orgId: string;
	readonly getHeaders: (extra?: Record<string, string>) => Record<string, string>;
	readonly dashboardServices?: readonly Record<string, unknown>[] | undefined;
}

export function useMaterialBomsData({
	orgId,
	getHeaders,
	dashboardServices,
}: UseMaterialBomsDataParams) {
	const [rules, setRules] = useState<ProcedureMaterialRuleViewItem[]>([]);
	const [warehouseItems, setWarehouseItems] = useState<MaterialBomWarehouseItem[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [selectedCategory, setSelectedCategory] = useState<string>("all");
	const abortControllerRef = useRef<AbortController | null>(null);

	const fetchAllRules = useCallback(async () => {
		abortControllerRef.current?.abort();
		const controller = new AbortController();
		abortControllerRef.current = controller;
		try {
			setIsLoading(true);
			setLoadError(null);
			let loadedRules: ProcedureMaterialRuleViewItem[] = [];
			let rawItems: Record<string, unknown>[] = [];
			const isDemo = isDemoShowcaseMode();

			if (orgId) {
				const [rulesRes, itemsRes] = await Promise.all([
					fetch(`/api/inventory/${orgId}/rules`, {
						headers: getHeaders(),
						signal: controller.signal,
					}),
					fetch(`/api/inventory/${orgId}`, {
						headers: getHeaders(),
						signal: controller.signal,
					}),
				]);
				if (controller.signal.aborted) return;

				if (!rulesRes.ok) {
					const msg = await readApiErrorMessage(
						rulesRes,
						"Не удалось загрузить техкарты материалов",
					);
					throw new Error(msg);
				}
				if (!itemsRes.ok) {
					const msg = await readApiErrorMessage(
						itemsRes,
						"Не удалось загрузить остатки склада",
					);
					throw new Error(msg);
				}

				const rawRulesJson: unknown = await rulesRes.json();
				const unwrappedRules = unwrapApiEnvelope(rawRulesJson);
				if (Array.isArray(unwrappedRules)) {
					loadedRules = unwrappedRules.filter(isBomRuleItem);
				}

				const rawItemsJson: unknown = await itemsRes.json();
				const unwrappedItems = unwrapApiEnvelope(rawItemsJson);
				const itemsCandidate = Array.isArray(unwrappedItems)
					? unwrappedItems
					: isPlainRecord(unwrappedItems) && Array.isArray(unwrappedItems.items)
						? unwrappedItems.items
						: [];
				rawItems = itemsCandidate.filter(isPlainRecord);
				if (controller.signal.aborted) return;
			}

			if (loadedRules.length === 0 && isDemo) {
				loadedRules = buildCanonicalFallbackBomRules();
			}
			setRules(loadedRules);

			if (rawItems.length > 0) {
				setWarehouseItems(rawItems.map(mapRawWarehouseItemForBom));
			} else if (isDemo) {
				setWarehouseItems(buildCanonicalFallbackWarehouseItems(loadedRules));
			} else {
				setWarehouseItems([]);
			}
		} catch (e: unknown) {
			if (
				controller.signal.aborted ||
				(e instanceof Error && e.name === "AbortError")
			) {
				return;
			}
			const msg =
				e instanceof Error ? e.message : "Ошибка загрузки техкарт материалов";
			clientLogger.warn("[useMaterialBomsData] Ошибка загрузки техкарт материалов", e, {
				module: "Inventory",
			});
			setLoadError(msg);
			if (isDemoShowcaseMode()) {
				setRules(buildCanonicalFallbackBomRules());
			} else {
				showToast(msg, "error");
			}
		} finally {
			if (abortControllerRef.current === controller) {
				abortControllerRef.current = null;
				setIsLoading(false);
			}
		}
	}, [orgId, getHeaders]);

	useEffect(() => {
		void fetchAllRules();
		return () => {
			abortControllerRef.current?.abort();
		};
	}, [fetchAllRules]);

	const mutations = useMaterialBomsMutations({
		orgId, getHeaders, setRules, fetchAllRules,
	});

	const computations = useMaterialBomsComputations({
		rules, searchQuery, selectedCategory, dashboardServices,
	});

	return {
		rules,
		warehouseItems,
		isLoading,
		loadError,
		searchQuery,
		setSearchQuery,
		selectedCategory,
		setSelectedCategory,
		fetchAllRules,
		...mutations,
		...computations,
	};
}
