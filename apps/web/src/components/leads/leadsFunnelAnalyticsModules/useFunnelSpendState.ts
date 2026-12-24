/**
 * DENTE Dental CRM — Funnel Spend & Budget Customization Hook
 * Mandate 8b (<= 120 lines)
 */

import { useEffect, useState } from "react";
import { logger } from "../../../utils/logger";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { fetchMarketingAttributionApi } from "../../../services/marketingApi";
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
	attributionEndpoint?: string | undefined;
	getRequestHeaders?: (() => Record<string, string>) | undefined;
}

export function useFunnelSpendState({
	isOpen,
	getRequestHeaders,
}: UseFunnelSpendStateOptions) {
	const [customSpends, setCustomSpends] = useState<ChannelSpendMap>(() =>
		getDefaultChannelSpendMap(),
	);
	const [isBudgetDrawerOpen, setIsBudgetDrawerOpen] = useState(false);

	useEffect(() => {
		if (!isOpen) return;
		const controller = new AbortController();

		async function fetchLiveSpends() {
			try {
				const extraHeaders = getRequestHeaders ? getRequestHeaders() : undefined;
				const unwrapped = await fetchMarketingAttributionApi(undefined, {
					signal: controller.signal,
					...(extraHeaders ? { extraHeaders } : {}),
				});
				if (controller.signal.aborted || !isPlainRecord(unwrapped)) return;

				const rawChannels = unwrapped["selfBookingChannels"];
				const selfBookingChannels = Array.isArray(rawChannels)
					? rawChannels.flatMap((entry) => {
							if (!isPlainRecord(entry)) return [];
							const key = typeof entry["key"] === "string" ? entry["key"] : undefined;
							const spentRaw = entry["spentKopecks"];
							const spentKopecks =
								typeof spentRaw === "number"
									? spentRaw
									: typeof spentRaw === "string" && spentRaw.trim() !== "" && Number.isFinite(Number(spentRaw))
										? Number(spentRaw)
										: undefined;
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
				if (!controller.signal.aborted && Object.keys(liveSpends).length > 0) {
					setCustomSpends((prev) => ({
						...prev,
						...liveSpends,
					}));
				}
			} catch (err: unknown) {
				if (controller.signal.aborted) return;
				logger.warn("[useFunnelSpendState] Live attribution fetch failed, keeping defaults:", err);
			}
		}

		void fetchLiveSpends();
		return () => {
			controller.abort();
		};
	}, [isOpen, getRequestHeaders]);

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
