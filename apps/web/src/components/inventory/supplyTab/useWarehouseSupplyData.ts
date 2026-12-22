import { useCallback, useEffect, useRef, useState } from "react";
import {
	fetchSupplyProcurementForecastApi,
	fetchSupplyPurchaseOrdersApi,
	fetchSupplySuppliersApi,
} from "../../../lib/managerialPnlApi.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	extractHttpStatus,
	isAbortRequestError,
	toSectionFailureState,
	type SupplyDataBundle,
	type SupplySectionState,
} from "./supplyViewModel.js";

const INITIAL_BUNDLE: SupplyDataBundle = {
	forecast: { status: "idle" },
	orders: { status: "idle" },
	suppliers: { status: "idle" },
};

const LOADING_BUNDLE: SupplyDataBundle = {
	forecast: { status: "loading" },
	orders: { status: "loading" },
	suppliers: { status: "loading" },
};

function logSupplyFetchFailure(
	sectionLabel: string,
	err: unknown,
	organizationId: string,
): void {
	// 403 is an expected RBAC outcome for non-executive roles: no toast or noisy error log.
	if (extractHttpStatus(err) === 403 || isAbortRequestError(err)) {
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
	readonly refresh: () => void;
	readonly toggleOnlyDeficit: () => void;
}

export function useWarehouseSupplyData(
	organizationId: string,
): UseWarehouseSupplyDataResult {
	const [bundle, setBundle] = useState<SupplyDataBundle>(INITIAL_BUNDLE);
	const [onlyDeficit, setOnlyDeficit] = useState(true);
	const [isRefreshing, setIsRefreshing] = useState(false);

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

			const [forecastRes, ordersRes, suppliersRes] = await Promise.allSettled([
				fetchSupplyProcurementForecastApi(
					{ onlyDeficit: deficitOnly, limit: 100 },
					{ signal: controller.signal },
				),
				fetchSupplyPurchaseOrdersApi(
					{ limit: 50 },
					{ signal: controller.signal },
				),
				fetchSupplySuppliersApi({ signal: controller.signal }),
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

			setBundle({
				forecast: nextForecast,
				orders: nextOrders,
				suppliers: nextSuppliers,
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

	return {
		bundle,
		onlyDeficit,
		isRefreshing,
		refresh,
		toggleOnlyDeficit,
	};
}
