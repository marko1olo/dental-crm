/**
 * DENTE Dental CRM — Funnel Spend & Budget Customization Hook
 * Mandate 8b (<= 120 lines)
 */

import { useEffect, useState } from "react";
import { logger } from "../../../utils/logger";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { showToast } from "../../GlobalToast";
import {
	getDefaultChannelSpendMap,
	mapLiveAttributionToChannelSpends,
	parseSanitizedBudgetRub,
} from "./funnelAnalyticsUtils";
import type {
	CanonicalMarketingChannelKey,
	ChannelSpendMap,
	LiveMarketingAttributionPayload,
} from "./types";

interface UseFunnelSpendStateOptions {
	isOpen: boolean;
	attributionEndpoint?: string;
	getRequestHeaders?: () => Record<string, string>;
}

export function useFunnelSpendState({
	isOpen,
	attributionEndpoint = "/api/marketing/attribution",
	getRequestHeaders,
}: UseFunnelSpendStateOptions) {
	const [customSpends, setCustomSpends] = useState<ChannelSpendMap>(() =>
		getDefaultChannelSpendMap(),
	);
	const [isBudgetDrawerOpen, setIsBudgetDrawerOpen] = useState(false);

	useEffect(() => {
		if (!isOpen) return;
		let cancelled = false;

		async function fetchLiveSpends() {
			try {
				const headers = getRequestHeaders ? getRequestHeaders() : undefined;
				const res = await fetch(attributionEndpoint, {
					...(headers ? { headers } : {}),
				});
				if (!res.ok) {
					// Честная ошибка вместо молча нулевых расходов на маркетинг (мандат 8bi).
					logger.warn("[useFunnelSpendState] Не удалось загрузить расходы на маркетинг", { status: res.status });
					showToast("Не удалось загрузить расходы на маркетинг — показаны базовые значения", "error");
					return;
				}
				const raw: unknown = await res.json();
				const unwrapped = unwrapApiEnvelope(raw);
				if (cancelled || !isPlainRecord(unwrapped)) return;

				const rawChannels = unwrapped["selfBookingChannels"];
				const selfBookingChannels = Array.isArray(rawChannels)
					? rawChannels.flatMap((entry) => {
							if (!isPlainRecord(entry)) return [];
							const key = typeof entry["key"] === "string" ? entry["key"] : undefined;
							const spentKopecks =
								typeof entry["spentKopecks"] === "number" ? entry["spentKopecks"] : undefined;
							return [{ ...(key !== undefined ? { key } : {}), ...(spentKopecks !== undefined ? { spentKopecks } : {}) }];
						})
					: undefined;
				const rawTelephony = unwrapped["telephonyAdminFunnel"];
				const telephonyAdminFunnel = isPlainRecord(rawTelephony)
					? {
							...(typeof rawTelephony["spentKopecks"] === "number"
								? { spentKopecks: rawTelephony["spentKopecks"] }
								: {}),
						}
					: rawTelephony === null
						? null
						: undefined;
				const data: LiveMarketingAttributionPayload = {
					...(selfBookingChannels !== undefined ? { selfBookingChannels } : {}),
					...(telephonyAdminFunnel !== undefined ? { telephonyAdminFunnel } : {}),
				};

				const liveSpends = mapLiveAttributionToChannelSpends(data);
				if (!cancelled && Object.keys(liveSpends).length > 0) {
					setCustomSpends((prev) => ({
						...prev,
						...liveSpends,
					}));
				}
			} catch (err: unknown) {
				logger.warn("[useFunnelSpendState] Live attribution fetch failed, keeping defaults:", err);
			}
		}

		fetchLiveSpends();
		return () => {
			cancelled = true;
		};
	}, [isOpen, attributionEndpoint, getRequestHeaders]);

	const handleBudgetChange = (
		channelKey: CanonicalMarketingChannelKey,
		valueStr: string,
	) => {
		const num = parseSanitizedBudgetRub(valueStr);
		setCustomSpends((prev) => ({
			...prev,
			[channelKey]: num,
		}));
	};

	const handleResetBudgets = () => {
		setCustomSpends(getDefaultChannelSpendMap());
		showToast("Рекламные бюджеты сброшены к стандартным", "info");
	};

	const toggleBudgetDrawer = () => setIsBudgetDrawerOpen((prev) => !prev);

	return {
		customSpends,
		isBudgetDrawerOpen,
		toggleBudgetDrawer,
		handleBudgetChange,
		handleResetBudgets,
	};
}
