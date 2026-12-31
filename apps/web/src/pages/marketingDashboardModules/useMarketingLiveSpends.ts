/**
 * useMarketingLiveSpends.ts
 *
 * Layer 1/2: Хук загрузки актуальных расходов на каналы привлечения
 * и соотношения онлайн-записи с бэкенда Fastify (/api/marketing/attribution).
 */

import { useEffect, useState } from "react";
import { showToast } from "../../components/GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	fetchMarketingAttributionApi,
	type MarketingAttributionPayload,
} from "../../services/marketingApi";
import { parseStrictKopecksBigInt } from "../../utils/strictNumberParsing";
import {
	type ChannelSpendMap,
	getDefaultChannelSpendMap,
} from "../../components/leads/leadsFunnelEngine";
import type { MarketingAttributionSummary } from "./marketingDashboardTypes";

function parseMarketingSpendRubles(
	raw: unknown,
	context: { readonly channelKey: string },
): number | null {
	if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
		return null;
	}
	if (typeof raw !== "number" && typeof raw !== "string" && typeof raw !== "bigint") {
		clientLogger.warn("[MarketingLiveSpends] Non-numeric spentKopecks value", {
			...context,
			rawValue: raw,
		});
		return null;
	}
	const kopecks = parseStrictKopecksBigInt(raw);
	if (kopecks === null) {
		clientLogger.warn("[MarketingLiveSpends] Invalid spentKopecks value", {
			...context,
			rawValue: raw,
		});
		return null;
	}
	if (kopecks > BigInt(Number.MAX_SAFE_INTEGER) || kopecks < BigInt(Number.MIN_SAFE_INTEGER)) {
		clientLogger.warn("[MarketingLiveSpends] spentKopecks exceeds safe integer range", {
			...context,
			rawValue: String(raw),
		});
		return null;
	}
	const isNegative = kopecks < 0n;
	const absKopecks = isNegative ? -kopecks : kopecks;
	const roundedAbsRub = (absKopecks + 50n) / 100n;
	return isNegative ? -Number(roundedAbsRub) : Number(roundedAbsRub);
}

export function mapMarketingAttributionToLiveSpends(
	data: MarketingAttributionPayload,
): Partial<ChannelSpendMap> {
	const liveSpends: Partial<ChannelSpendMap> = {};
	if (Array.isArray(data.selfBookingChannels)) {
		for (const ch of data.selfBookingChannels) {
			const rub = parseMarketingSpendRubles(ch.spentKopecks, { channelKey: ch.key });
			if (rub === null) continue;
			if (ch.key === "gis_2" || ch.key === "gis2") {
				liveSpends.gis_2 = rub;
				liveSpends.gis2 = rub;
			} else if (ch.key === "prodoctorov") {
				liveSpends.prodoctorov = rub;
			} else if (ch.key === "sberhealth") {
				liveSpends.sberhealth = rub;
			} else if (ch.key === "yandex_maps") {
				liveSpends.yandex_maps = rub;
			} else if (ch.key === "yandex_direct") {
				liveSpends.yandex_direct = rub;
			} else if (ch.key === "website_widget" || ch.key === "website") {
				liveSpends.site_seo = rub;
			} else if (ch.key === "tg_bot" || ch.key === "wa_bot") {
				liveSpends.social_media = (liveSpends.social_media ?? 0) + rub;
			}
		}
	}
	if (data.telephonyAdminFunnel) {
		const telRub = parseMarketingSpendRubles(data.telephonyAdminFunnel.spentKopecks, {
			channelKey: "telephonyAdminFunnel",
		});
		if (telRub !== null) {
			liveSpends.other = telRub;
		}
	}
	return liveSpends;
}

export function useMarketingLiveSpends() {
	const [customSpends, setCustomSpends] = useState<ChannelSpendMap>(() =>
		getDefaultChannelSpendMap(),
	);
	const [attributionSummary, setAttributionSummary] =
		useState<MarketingAttributionSummary | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		async function fetchLiveSpends() {
			try {
				const data = await fetchMarketingAttributionApi(undefined, {
					signal: controller.signal,
				});
				if (controller.signal.aborted) return;

				if (data.summary && typeof data.summary.onlineSharePercent === "number") {
					setAttributionSummary({
						onlineSharePercent: data.summary.onlineSharePercent,
						adminSharePercent:
							typeof data.summary.adminSharePercent === "number"
								? data.summary.adminSharePercent
								: Math.max(0, 100 - data.summary.onlineSharePercent),
					});
				}

				const liveSpends = mapMarketingAttributionToLiveSpends(data);

				if (!controller.signal.aborted && Object.keys(liveSpends).length > 0) {
					setCustomSpends((prev) => ({
						...prev,
						...liveSpends,
					}));
				}
			} catch (err) {
				if (controller.signal.aborted) return;
				clientLogger.error("[MarketingLiveSpends] Network error fetching attribution", err, {
					module: "useMarketingLiveSpends",
				});
				showToast("Не удалось загрузить онлайн-расходы рекламы", "warning");
			}
		}

		void fetchLiveSpends();
		return () => {
			controller.abort();
		};
	}, []);

	return {
		customSpends,
		setCustomSpends,
		attributionSummary,
	};
}
