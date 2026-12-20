import { useCallback, useEffect, useMemo, useState } from "react";
import type { Kopecks } from "@dental/shared";
import { fetchMarketingAttributionApi } from "../../../services/marketingApi";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	computeOnlineComparison,
	computeOnlineSummary,
} from "./onlineBookingCalculators";
import {
	DEFAULT_ADMIN_PHONE_FUNNEL,
	DEFAULT_ONLINE_CHANNELS,
} from "./onlineBookingDefaults";
import type {
	AdminPhoneFunnelMetric,
	OnlineBookingPeriod,
	SelfBookingChannelMetric,
} from "./onlineBookingTypes";

export interface SelfBookingChannelDto {
	readonly key: string;
	readonly nameRu?: string | null | undefined;
	readonly categoryRu?: string | null | undefined;
	readonly viewsCount?: number | string | null | undefined;
	readonly slotSelectedCount?: number | string | null | undefined;
	readonly bookingsCount?: number | string | null | undefined;
	readonly attendedCount?: number | string | null | undefined;
	readonly noShowCount?: number | string | null | undefined;
	readonly paidPatientsCount?: number | string | null | undefined;
	readonly revenueKopecks?: number | string | null | undefined;
	readonly spentKopecks?: number | string | null | undefined;
}

function mapIconType(key: string): SelfBookingChannelMetric["iconType"] {
	if (key === "website_widget") return "globe";
	if (key === "yandex_maps") return "yandex";
	if (key === "gis_2") return "gis";
	if (key === "prodoctorov") return "prodoc";
	if (key === "tg_bot") return "tg";
	return "wa";
}

export function useOnlineBookingData(
	externalPeriod?: OnlineBookingPeriod,
	onExternalPeriodChange?: (p: OnlineBookingPeriod) => void,
) {
	const [internalPeriod, setInternalPeriod] = useState<OnlineBookingPeriod>("30d");
	const period = externalPeriod ?? internalPeriod;
	const setPeriod = (next: OnlineBookingPeriod) => {
		setInternalPeriod(next);
		onExternalPeriodChange?.(next);
	};
	const [selectedChannelKey, setSelectedChannelKey] = useState<string>("all");
	const [activeTab, setActiveTab] = useState<
		"self_booking" | "admin_comparison" | "funnel"
	>("self_booking");
	const [channels, setChannels] = useState<readonly SelfBookingChannelMetric[]>(() =>
		isDemoShowcaseMode() ? DEFAULT_ONLINE_CHANNELS : [],
	);
	const [adminFunnel, setAdminFunnel] = useState<AdminPhoneFunnelMetric>(
		DEFAULT_ADMIN_PHONE_FUNNEL,
	);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [reloadTick, setReloadTick] = useState(0);

	const retry = useCallback(() => {
		setReloadTick((t) => t + 1);
	}, []);

	useEffect(() => {
		let isMounted = true;
		const controller = new AbortController();
		async function loadLiveAttribution() {
			try {
				setLoading(true);
				setError(null);
				const data = await fetchMarketingAttributionApi(period, {
					signal: controller.signal,
				});
				if (isMounted && Array.isArray(data.selfBookingChannels)) {
					const mapped = data.selfBookingChannels.map((c: SelfBookingChannelDto) => ({
						key: c.key,
						nameRu: c.nameRu || c.key,
						categoryRu: c.categoryRu || "Самозапись",
						iconType: mapIconType(c.key),
						viewsCount: Math.max(0, Math.round(Number(c.viewsCount) || 0)),
						slotSelectedCount: Math.max(0, Math.round(Number(c.slotSelectedCount) || 0)),
						bookingsCount: Math.max(0, Math.round(Number(c.bookingsCount) || 0)),
						attendedCount: Math.max(0, Math.round(Number(c.attendedCount) || 0)),
						noShowCount: Math.max(0, Math.round(Number(c.noShowCount) || 0)),
						paidPatientsCount: Math.max(0, Math.round(Number(c.paidPatientsCount) || 0)),
						revenueKopecks: Math.max(0, Math.round(Number(c.revenueKopecks) || 0)) as Kopecks,
						spentKopecks: Math.max(0, Math.round(Number(c.spentKopecks) || 0)) as Kopecks,
					}));
					setChannels(mapped);
				}
				if (isMounted && data.telephonyAdminFunnel) {
					const taf = data.telephonyAdminFunnel;
					setAdminFunnel({
						incomingCallsCount: Math.max(0, Math.round(Number(taf.incomingCallsCount) || 0)),
						answeredCallsCount: Math.max(0, Math.round(Number(taf.answeredCallsCount) || 0)),
						bookedAppointmentsCount: Math.max(0, Math.round(Number(taf.bookedAppointmentsCount) || 0)),
						attendedCount: Math.max(0, Math.round(Number(taf.attendedCount) || 0)),
						noShowCount: Math.max(0, Math.round(Number(taf.noShowCount) || 0)),
						paidPatientsCount: Math.max(0, Math.round(Number(taf.paidPatientsCount) || 0)),
						revenueKopecks: Math.max(0, Math.round(Number(taf.revenueKopecks) || 0)) as Kopecks,
						avgCallDurationSeconds: Math.max(0, Math.round(Number(taf.avgCallDurationSeconds) || 0)),
					});
				}
			} catch (err) {
				if (isMounted && !controller.signal.aborted) {
					setChannels(isDemoShowcaseMode() ? DEFAULT_ONLINE_CHANNELS : []);
					setAdminFunnel(DEFAULT_ADMIN_PHONE_FUNNEL);
					setError(err instanceof Error ? err.message : "Ошибка загрузки данных самозаписи");
				}
			} finally {
				if (isMounted) setLoading(false);
			}
		}
		void loadLiveAttribution();
		return () => {
			isMounted = false;
			controller.abort();
		};
	}, [period, reloadTick]);

	const onlineSummary = useMemo(
		() => computeOnlineSummary(channels, selectedChannelKey),
		[selectedChannelKey, channels],
	);

	const comparison = useMemo(
		() => computeOnlineComparison(onlineSummary, adminFunnel),
		[onlineSummary, adminFunnel],
	);

	return {
		period,
		setPeriod,
		selectedChannelKey,
		setSelectedChannelKey,
		activeTab,
		setActiveTab,
		channels,
		adminFunnel,
		onlineSummary,
		comparison,
		loading,
		error,
		retry,
	};
}
