import { useState, useCallback, useEffect } from "react";
import { denteClinicalReadHeaders } from "../../../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type { DentalLabOrderData } from "../../labMath";
import { useAppStore } from "../../../../store/appStore";
import { CANONICAL_DEMO_LAB_ORDERS } from "../constants";
import { onClinicEvent } from "../../../../lib/clinicEventBus";

export interface UseLabOrdersDataParams {
	readonly initialOrders?: readonly DentalLabOrderData[] | undefined;
	readonly onOrdersChanged?: ((orders: readonly DentalLabOrderData[]) => void) | undefined;
	readonly onOpenOrderFromEvent?: (draft: DentalLabOrderData) => void;
}

export function useLabOrdersData({ initialOrders, onOrdersChanged, onOpenOrderFromEvent }: UseLabOrdersDataParams) {
	const isDemo = isDemoShowcaseMode() || (typeof window !== "undefined" && window.location.search.includes("demo=true"));
	const [orders, setOrders] = useState<DentalLabOrderData[]>(() =>
		initialOrders ? [...initialOrders] : isDemo ? [...CANONICAL_DEMO_LAB_ORDERS] : [],
	);
	const [isLoading, setIsLoading] = useState(!initialOrders && !isDemo);
	const [error, setError] = useState<string | null>(null);
	const labOrderStatuses = useAppStore((state) => (state as { labOrderStatuses?: unknown }).labOrderStatuses);

	const fetchOrders = useCallback(async () => {
		try {
			setOrders((current) => {
				if (current.length === 0) setIsLoading(true);
				return current;
			});
			setError(null);
			const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
			const timeoutId = controller ? setTimeout(() => controller.abort(), 2500) : null;
			let res: Response;
			try {
				res = await fetch("/api/lab/orders", {
					headers: denteClinicalReadHeaders(),
					...(controller ? { signal: controller.signal } : {}),
				});
			} finally {
				if (timeoutId) clearTimeout(timeoutId);
			}
			if (!res.ok) {
				if (isDemoShowcaseMode() || (typeof window !== "undefined" && window.location.search.includes("demo=true"))) {
					setOrders([...CANONICAL_DEMO_LAB_ORDERS]);
					onOrdersChanged?.(CANONICAL_DEMO_LAB_ORDERS);
					return;
				}
				throw new Error(`Ошибка загрузки нарядов ЗТЛ: ${res.status}`);
			}
			const data = await res.json();
			const payload = data?.data ?? data;
			const list = Array.isArray(payload) ? payload : (Array.isArray(data?.orders) ? data.orders : []);
			if (list.length === 0 && (isDemoShowcaseMode() || (typeof window !== "undefined" && window.location.search.includes("demo=true")))) {
				setOrders([...CANONICAL_DEMO_LAB_ORDERS]);
				onOrdersChanged?.(CANONICAL_DEMO_LAB_ORDERS);
				return;
			}
			setOrders(list);
			onOrdersChanged?.(list);
		} catch (err: unknown) {
			if (isDemoShowcaseMode() || (typeof window !== "undefined" && window.location.search.includes("demo=true"))) {
				setOrders([...CANONICAL_DEMO_LAB_ORDERS]);
				onOrdersChanged?.(CANONICAL_DEMO_LAB_ORDERS);
				return;
			}
			setError(err instanceof Error ? err.message : "Не удалось загрузить наряды ЗТЛ");
		} finally {
			setIsLoading(false);
		}
	}, [onOrdersChanged]);

	useEffect(() => {
		if (!initialOrders) void fetchOrders();
	}, [fetchOrders, initialOrders, labOrderStatuses]);

	useEffect(() => {
		return onClinicEvent("lab:open-order", (detail) => {
			let draft: DentalLabOrderData | undefined =
				detail && typeof detail === "object" && "id" in detail
					? (detail as DentalLabOrderData)
					: undefined;
			if (!draft && typeof window !== "undefined") {
				try {
					const raw = window.localStorage.getItem("dente_pending_lab_order_draft");
					if (raw) {
						const parsed: unknown = JSON.parse(raw);
						if (parsed && typeof parsed === "object") {
							draft = parsed as DentalLabOrderData;
						}
					}
				} catch (err) {
					clientLogger.warn("[useLabOrdersData] Failed to parse pending lab order draft", err, { module: "DentalLab" });
				}
			}
			if (draft) onOpenOrderFromEvent?.(draft);
		});
	}, [onOpenOrderFromEvent]);

	useEffect(() => {
		return onClinicEvent("lab:order-created", (rawDetail) => {
			let candidate: unknown = rawDetail;
			if (rawDetail && typeof rawDetail === "object") {
				if ("data" in rawDetail && rawDetail.data && typeof rawDetail.data === "object") {
					candidate = rawDetail.data;
				} else if ("order" in rawDetail && rawDetail.order && typeof rawDetail.order === "object") {
					candidate = rawDetail.order;
				}
			}
			if (candidate && typeof candidate === "object" && "id" in candidate && typeof candidate.id === "string") {
				const orderObj = candidate as Partial<DentalLabOrderData> & { id: string };
				setOrders((prev) => {
					const idx = prev.findIndex((o) => o.id === orderObj.id || (orderObj.secureToken && o.secureToken === orderObj.secureToken));
					if (idx >= 0) {
						const next = [...prev];
						const existing = next[idx];
						if (existing) {
							next[idx] = { ...existing, ...orderObj };
						}
						return next;
					}
					if ("patientId" in orderObj && typeof orderObj.patientId === "string") {
						return [orderObj as DentalLabOrderData, ...prev];
					}
					return prev;
				});
			}
			void fetchOrders();
		});
	}, [fetchOrders]);

	return { orders, setOrders, isLoading, error, fetchOrders };
}
