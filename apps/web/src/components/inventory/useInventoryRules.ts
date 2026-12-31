import { useCallback, useEffect, useRef, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import { useClinicEvent } from "../../lib/clinicEventBus.js";
import {
	getClinicHashRouteSnapshot,
	subscribeClinicHashRoute,
} from "../../router/hashRouteBus.js";
import { isDemoShowcaseMode } from "../../utils/demoModeEngine.js";
import { logger } from "../../utils/logger.js";
import { showToast } from "../GlobalToast.js";
import {
	buildCanonicalFallbackBomRules,
	type ProcedureMaterialRuleViewItem,
} from "./bomModules/materialBomTypes.js";
import { useInventoryRulesMutations } from "./rulesModules/useInventoryRulesMutations.js";

export interface UseInventoryRulesParams {
	readonly organizationId: string;
	readonly getHeaders: (extra?: Record<string, string>) => Record<string, string>;
	readonly setConfirmDialog: (
		dialog: {
			isOpen: boolean;
			title: string;
			message: string;
			onConfirm: () => void;
		} | null,
	) => void;
}

export type InventorySubTab = "inventory" | "waybills" | "audit" | "rules" | "transfers" | "supply";

export function parseInventorySubTab(raw: string | null | undefined): InventorySubTab | null {
	if (
		raw === "inventory" ||
		raw === "waybills" ||
		raw === "audit" ||
		raw === "rules" ||
		raw === "transfers" ||
		raw === "supply"
	) {
		return raw;
	}
	return null;
}

export function readInventorySubTabFromLocation(locationOverride?: {
	readonly search?: string | undefined;
	readonly hash?: string | undefined;
}): InventorySubTab {
	if (!locationOverride && typeof window === "undefined") {
		return "inventory";
	}
	const snapshot = getClinicHashRouteSnapshot(locationOverride);
	if (snapshot.appView !== "inventory") {
		return "inventory";
	}
	return parseInventorySubTab(snapshot.route.subTab) ?? "inventory";
}

export function useInventoryRules({
	organizationId,
	getHeaders,
	setConfirmDialog,
}: UseInventoryRulesParams) {
	const [activeSubTab, setActiveSubTab] = useState<InventorySubTab>(() =>
		readInventorySubTabFromLocation(),
	);

	useEffect(() => {
		return subscribeClinicHashRoute((snapshot) => {
			if (snapshot.appView !== "inventory") return;
			const nextTab = parseInventorySubTab(snapshot.route.subTab);
			if (nextTab) {
				setActiveSubTab(nextTab);
			}
		});
	}, []);

	useClinicEvent("workspace:navigate", (payload) => {
		if (payload.view !== "warehouse") return;
		const nextTab = parseInventorySubTab(payload.subTab);
		if (nextTab) {
			setActiveSubTab(nextTab);
		}
	});
	const [selectedServiceId, setSelectedServiceId] = useState<string>("");
	const [rulesList, setRulesList] = useState<ProcedureMaterialRuleViewItem[]>(() =>
		isDemoShowcaseMode() ? buildCanonicalFallbackBomRules() : [],
	);
	const [isLoadingRules, setIsLoadingRules] = useState(false);
	const [selectedInventoryItemId, setSelectedInventoryItemId] = useState<string>("");
	const [quantityToDeduct, setQuantityToDeduct] = useState<string>("1");
	const [rulesError, setRulesError] = useState<string | null>(null);
	const abortControllerRef = useRef<AbortController | null>(null);

	const selectService = (serviceId: string) => {
		setSelectedServiceId(serviceId);
		setSelectedInventoryItemId("");
		setQuantityToDeduct("1");
	};

	const fetchRules = useCallback(
		async (serviceId: string) => {
			abortControllerRef.current?.abort();
			if (!serviceId) {
				setRulesList([]);
				setRulesError(null);
				return;
			}
			const controller = new AbortController();
			abortControllerRef.current = controller;
			try {
				setIsLoadingRules(true);
				const res = await fetch(`/api/inventory/${organizationId}/rules/${serviceId}`, {
					headers: getHeaders(),
					signal: controller.signal,
				});
				if (controller.signal.aborted) return;
				if (res.ok) {
					const rawData: unknown = unwrapApiEnvelope(await res.json());
					if (controller.signal.aborted) return;
					if (Array.isArray(rawData)) {
						setRulesList(
							rawData.filter((item): item is ProcedureMaterialRuleViewItem => isPlainRecord(item)),
						);
						setRulesError(null);
					} else {
						logger.warn("[useInventoryRules] Unexpected non-array rules payload");
						setRulesList([]);
						setRulesError(
							"Ответ сервера не разобран. Правила списания не показаны — нажмите «Повторить».",
						);
					}
				} else {
					logger.warn("[useInventoryRules] Failed to load rules", { status: res.status });
					setRulesList([]);
					setRulesError(
						res.status === 401 || res.status === 403
							? "Правила списания не показаны: доступ не подтверждён. Войдите в кабинет заново."
							: "Правила списания не загрузились. Неизвестно, списываются материалы по этой услуге или нет — нажмите «Повторить».",
					);
					showToast("Ошибка загрузки правил", "error");
				}
			} catch (e) {
				if (
					controller.signal.aborted ||
					(e instanceof Error && e.name === "AbortError")
				) {
					return;
				}
				logger.error(e);
				setRulesList([]);
				setRulesError(
					"Нет связи с сервером: правила списания не загрузились. Неизвестно, списываются материалы по этой услуге или нет — проверьте интернет и нажмите «Повторить».",
				);
				showToast("Ошибка загрузки правил", "error");
			} finally {
				if (abortControllerRef.current === controller) {
					abortControllerRef.current = null;
					setIsLoadingRules(false);
				}
			}
		},
		[organizationId, getHeaders],
	);

	useEffect(() => {
		if (activeSubTab === "rules" && selectedServiceId) {
			void fetchRules(selectedServiceId);
			return () => {
				abortControllerRef.current?.abort();
			};
		}
		return undefined;
	}, [activeSubTab, selectedServiceId, fetchRules]);

	const mutations = useInventoryRulesMutations({
		organizationId,
		getHeaders,
		setConfirmDialog,
		selectedServiceId,
		selectedInventoryItemId,
		setSelectedInventoryItemId,
		quantityToDeduct,
		setQuantityToDeduct,
		fetchRules,
	});

	return {
		activeSubTab,
		setActiveSubTab,
		selectedServiceId,
		setSelectedServiceId,
		selectService,
		rulesList,
		setRulesList,
		isLoadingRules,
		rulesError,
		selectedInventoryItemId,
		setSelectedInventoryItemId,
		quantityToDeduct,
		setQuantityToDeduct,
		fetchRules,
		...mutations,
	};
}
