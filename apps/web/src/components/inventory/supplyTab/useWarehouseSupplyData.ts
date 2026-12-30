import { useCallback, useEffect, useRef, useState } from "react";
import type { ReorderSuggestionsResponse } from "@dental/shared";
import {
	createSupplySupplierApi,
	fetchSupplyProcurementForecastApi,
	fetchSupplyPurchaseOrdersApi,
	fetchSupplySkuMappingsApi,
	fetchSupplySuppliersApi,
	generateSuggestedPurchaseOrdersApi,
	updateSupplySupplierApi,
	upsertSupplySkuMappingApi,
	type CreateSupplySupplierPayload,
	type UpdateSupplySupplierPayload,
	type UpsertSupplierSkuMappingPayload,
} from "../../../lib/managerialPnlApi.js";
import { fetchInventoryReorderSuggestionsApi } from "../../../services/inventoryApi.js";
import { getErrorStatus } from "../../../lib/apiResponseHandler.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	isAbortRequestError,
	toSectionFailureState,
	type SupplyDataBundle,
	type SupplySectionState,
} from "./supplyViewModel.js";

const INITIAL_BUNDLE: SupplyDataBundle = {
	forecast: { status: "idle" },
	orders: { status: "idle" },
	suppliers: { status: "idle" },
	skuMappings: { status: "idle" },
	reorderSuggestions: { status: "idle" },
};

const LOADING_BUNDLE: SupplyDataBundle = {
	forecast: { status: "loading" },
	orders: { status: "loading" },
	suppliers: { status: "loading" },
	skuMappings: { status: "loading" },
	reorderSuggestions: { status: "loading" },
};

function logSupplyFetchFailure(
	sectionLabel: string,
	err: unknown,
	organizationId: string,
): void {
	// 403 is an expected RBAC outcome for non-executive roles: no toast or noisy error log.
	if (getErrorStatus(err) === 403 || isAbortRequestError(err)) {
		return;
	}
	clientLogger.warn(`[useWarehouseSupplyData] Ошибка загрузки ${sectionLabel}`, err, {
		module: "InventorySupply",
		organizationId,
	});
}

export interface UseWarehouseSupplyDataResult {
	readonly bundle: SupplyDataBundle;
	readonly onlyDeficit: boolean;
	readonly isRefreshing: boolean;
	readonly isGeneratingOrders: boolean;
	readonly refresh: () => void;
	readonly toggleOnlyDeficit: () => void;
	readonly generateSuggestedOrders: () => Promise<void>;
	readonly createSupplier: (payload: CreateSupplySupplierPayload) => Promise<void>;
	readonly updateSupplier: (supplierId: string, payload: UpdateSupplySupplierPayload) => Promise<void>;
	readonly upsertSkuMapping: (payload: UpsertSupplierSkuMappingPayload) => Promise<void>;
}

export function useWarehouseSupplyData(
	organizationId: string,
): UseWarehouseSupplyDataResult {
	const [bundle, setBundle] = useState<SupplyDataBundle>(INITIAL_BUNDLE);
	const [onlyDeficit, setOnlyDeficit] = useState(true);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [isGeneratingOrders, setIsGeneratingOrders] = useState(false);

	const allAbortRef = useRef<AbortController | null>(null);
	const forecastAbortRef = useRef<AbortController | null>(null);
	const onlyDeficitRef = useRef(onlyDeficit);
	onlyDeficitRef.current = onlyDeficit;

	const loadAll = useCallback(
		async (deficitOnly: boolean, preserveReadyState: boolean) => {
			if (!organizationId.trim()) {
				setBundle(INITIAL_BUNDLE);
				setIsRefreshing(false);
				return;
			}

			allAbortRef.current?.abort();
			forecastAbortRef.current?.abort();
			const controller = new AbortController();
			allAbortRef.current = controller;

			if (preserveReadyState) {
				setIsRefreshing(true);
			} else {
				setBundle(LOADING_BUNDLE);
			}

			const [forecastRes, ordersRes, suppliersRes, skuRes, reorderRes] = await Promise.allSettled([
				fetchSupplyProcurementForecastApi(
					{ onlyDeficit: deficitOnly, limit: 100 },
					{ signal: controller.signal },
				),
				fetchSupplyPurchaseOrdersApi(
					{ limit: 50 },
					{ signal: controller.signal },
				),
				fetchSupplySuppliersApi({ signal: controller.signal }),
				fetchSupplySkuMappingsApi(undefined, { signal: controller.signal }),
				fetchInventoryReorderSuggestionsApi(
					{ onlyNeedingReorder: deficitOnly },
					{ signal: controller.signal },
				),
			]);

			if (controller.signal.aborted) {
				return;
			}

			const nextForecast: SupplyDataBundle["forecast"] =
				forecastRes.status === "fulfilled"
					? { status: "ready", data: forecastRes.value }
					: (() => {
							logSupplyFetchFailure("прогноза закупок", forecastRes.reason, organizationId);
							return toSectionFailureState(
								forecastRes.reason,
								"Не удалось загрузить прогноз закупок. Проверьте связь и попробуйте снова.",
							);
						})();

			const nextOrders: SupplyDataBundle["orders"] =
				ordersRes.status === "fulfilled"
					? { status: "ready", data: ordersRes.value }
					: (() => {
							logSupplyFetchFailure("заказов поставщикам", ordersRes.reason, organizationId);
							return toSectionFailureState(
								ordersRes.reason,
								"Не удалось загрузить заказы поставщикам. Проверьте связь и попробуйте снова.",
							);
						})();

			const nextSuppliers: SupplyDataBundle["suppliers"] =
				suppliersRes.status === "fulfilled"
					? { status: "ready", data: suppliersRes.value }
					: (() => {
							logSupplyFetchFailure("списка поставщиков", suppliersRes.reason, organizationId);
							return toSectionFailureState(
								suppliersRes.reason,
								"Не удалось загрузить список поставщиков. Проверьте связь и попробуйте снова.",
							);
						})();

			const nextSkuMappings: NonNullable<SupplyDataBundle["skuMappings"]> =
				skuRes.status === "fulfilled"
					? { status: "ready", data: skuRes.value }
					: (() => {
							logSupplyFetchFailure("сопоставлений артикулов", skuRes.reason, organizationId);
							return toSectionFailureState(
								skuRes.reason,
								"Не удалось загрузить сопоставления артикулов поставщиков.",
							);
						})();

			const nextReorderSuggestions: SupplySectionState<ReorderSuggestionsResponse> =
				reorderRes.status === "fulfilled"
					? { status: "ready", data: reorderRes.value }
					: (() => {
							logSupplyFetchFailure("рекомендаций к закупке", reorderRes.reason, organizationId);
							return toSectionFailureState(
								reorderRes.reason,
								"Не удалось загрузить рекомендации к закупке.",
							);
						})();

			setBundle({
				forecast: nextForecast,
				orders: nextOrders,
				suppliers: nextSuppliers,
				skuMappings: nextSkuMappings,
				reorderSuggestions: nextReorderSuggestions,
			});
			setIsRefreshing(false);
		},
		[organizationId],
	);

	const loadForecastOnly = useCallback(
		async (deficitOnly: boolean) => {
			if (!organizationId.trim()) {
				return;
			}
			forecastAbortRef.current?.abort();
			const controller = new AbortController();
			forecastAbortRef.current = controller;

			setBundle((prev) => ({
				...prev,
				forecast:
					prev.forecast.status === "ready"
						? prev.forecast
						: { status: "loading" },
			}));
			setIsRefreshing(true);

			try {
				const data = await fetchSupplyProcurementForecastApi(
					{ onlyDeficit: deficitOnly, limit: 100 },
					{ signal: controller.signal },
				);
				if (controller.signal.aborted) {
					return;
				}
				setBundle((prev) => ({
					...prev,
					forecast: { status: "ready", data },
				}));
			} catch (err: unknown) {
				if (controller.signal.aborted || isAbortRequestError(err)) {
					return;
				}
				logSupplyFetchFailure("прогноза закупок", err, organizationId);
				const failedState: SupplySectionState<never> = toSectionFailureState(
					err,
					"Не удалось загрузить прогноз закупок. Проверьте связь и попробуйте снова.",
				);
				setBundle((prev) => ({
					...prev,
					forecast: failedState,
				}));
			} finally {
				if (!controller.signal.aborted) {
					setIsRefreshing(false);
				}
			}
		},
		[organizationId],
	);

	useEffect(() => {
		void loadAll(onlyDeficitRef.current, false);
		return () => {
			allAbortRef.current?.abort();
			forecastAbortRef.current?.abort();
		};
	}, [loadAll]);

	const refresh = useCallback(() => {
		void loadAll(onlyDeficitRef.current, true);
	}, [loadAll]);

	const toggleOnlyDeficit = useCallback(() => {
		const next = !onlyDeficitRef.current;
		setOnlyDeficit(next);
		void loadForecastOnly(next);
	}, [loadForecastOnly]);

	const generateSuggestedOrders = useCallback(async () => {
		setIsGeneratingOrders(true);
		try {
			await generateSuggestedPurchaseOrdersApi({});
			await loadAll(onlyDeficitRef.current, true);
		} finally {
			setIsGeneratingOrders(false);
		}
	}, [loadAll]);

	const createSupplier = useCallback(
		async (payload: CreateSupplySupplierPayload) => {
			await createSupplySupplierApi(payload);
			await loadAll(onlyDeficitRef.current, true);
		},
		[loadAll],
	);

	const updateSupplier = useCallback(
		async (supplierId: string, payload: UpdateSupplySupplierPayload) => {
			await updateSupplySupplierApi(supplierId, payload);
			await loadAll(onlyDeficitRef.current, true);
		},
		[loadAll],
	);

	const upsertSkuMapping = useCallback(
		async (payload: UpsertSupplierSkuMappingPayload) => {
			await upsertSupplySkuMappingApi(payload);
			await loadAll(onlyDeficitRef.current, true);
		},
		[loadAll],
	);

	return {
		bundle,
		onlyDeficit,
		isRefreshing,
		isGeneratingOrders,
		refresh,
		toggleOnlyDeficit,
		generateSuggestedOrders,
		createSupplier,
		updateSupplier,
		upsertSkuMapping,
	};
}
