import { useCallback, useEffect, useMemo, useState } from "react";
import { toExactKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { fetchMarketingAttributionApi } from "../../../services/marketingApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import {
	computeOnlineComparison,
	computeOnlineSummary,
} from "./onlineBookingCalculators";
import {
	DEFAULT_ADMIN_PHONE_FUNNEL,
	getDefaultOnlineChannels,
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

function parseNonNegativeMetricInt(
	raw: number | string | null | undefined,
	fieldName: string,
	contextKey: string,
): number {
	if (raw === null || raw === undefined || raw === "") return 0;
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null) {
		clientLogger.warn(
			`[useOnlineBookingData] Некорректное числовое значение метрики ${fieldName}`,
			{ contextKey, fieldName, raw },
			{ module: "Analytics" },
		);
		return 0;
	}
	return Math.max(0, Math.round(parsed));
}

export function mapSelfBookingChannelDto(c: SelfBookingChannelDto): SelfBookingChannelMetric {
	return {
		key: c.key,
		nameRu: c.nameRu || c.key,
		categoryRu: c.categoryRu || "Самозапись",
		iconType: mapIconType(c.key),
		viewsCount: parseNonNegativeMetricInt(c.viewsCount, "viewsCount", c.key),
		slotSelectedCount: parseNonNegativeMetricInt(c.slotSelectedCount, "slotSelectedCount", c.key),
		bookingsCount: parseNonNegativeMetricInt(c.bookingsCount, "bookingsCount", c.key),
		attendedCount: parseNonNegativeMetricInt(c.attendedCount, "attendedCount", c.key),
		noShowCount: parseNonNegativeMetricInt(c.noShowCount, "noShowCount", c.key),
		paidPatientsCount: parseNonNegativeMetricInt(c.paidPatientsCount, "paidPatientsCount", c.key),
		revenueKopecks: toExactKopecks(
			parseNonNegativeMetricInt(c.revenueKopecks, "revenueKopecks", c.key),
		),
		spentKopecks: toExactKopecks(
			parseNonNegativeMetricInt(c.spentKopecks, "spentKopecks", c.key),
		),
	};
}

export interface TelephonyAdminFunnelDto {
	readonly incomingCallsCount?: number | string | null | undefined;
	readonly answeredCallsCount?: number | string | null | undefined;
	readonly bookedAppointmentsCount?: number | string | null | undefined;
	readonly attendedCount?: number | string | null | undefined;
	readonly noShowCount?: number | string | null | undefined;
	readonly paidPatientsCount?: number | string | null | undefined;
	readonly revenueKopecks?: number | string | null | undefined;
	readonly avgCallDurationSeconds?: number | string | null | undefined;
}

export function mapTelephonyAdminFunnelDto(taf: TelephonyAdminFunnelDto): AdminPhoneFunnelMetric {
	return {
		incomingCallsCount: parseNonNegativeMetricInt(taf.incomingCallsCount, "incomingCallsCount", "telephony"),
		answeredCallsCount: parseNonNegativeMetricInt(taf.answeredCallsCount, "answeredCallsCount", "telephony"),
		bookedAppointmentsCount: parseNonNegativeMetricInt(taf.bookedAppointmentsCount, "bookedAppointmentsCount", "telephony"),
		attendedCount: parseNonNegativeMetricInt(taf.attendedCount, "attendedCount", "telephony"),
		noShowCount: parseNonNegativeMetricInt(taf.noShowCount, "noShowCount", "telephony"),
		paidPatientsCount: parseNonNegativeMetricInt(taf.paidPatientsCount, "paidPatientsCount", "telephony"),
		revenueKopecks: toExactKopecks(
			parseNonNegativeMetricInt(taf.revenueKopecks, "revenueKopecks", "telephony"),
		),
		avgCallDurationSeconds: parseNonNegativeMetricInt(taf.avgCallDurationSeconds, "avgCallDurationSeconds", "telephony"),
	};
}

export function useOnlineBookingData(
	externalPeriod?: OnlineBookingPeriod,
	onExternalPeriodChange?: (p: OnlineBookingPeriod) => void,
) {
	const clinicLocale = useClinicLocale();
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
		isDemoShowcaseMode() ? getDefaultOnlineChannels(clinicLocale.countryCode) : [],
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
					const mapped = data.selfBookingChannels.map((c: SelfBookingChannelDto) =>
						mapSelfBookingChannelDto(c),
					);
					setChannels(mapped);
				}
				if (isMounted && data.telephonyAdminFunnel) {
					setAdminFunnel(mapTelephonyAdminFunnelDto(data.telephonyAdminFunnel));
				}
			} catch (err) {
				if (isMounted && !controller.signal.aborted) {
					setChannels(
						isDemoShowcaseMode() ? getDefaultOnlineChannels(clinicLocale.countryCode) : [],
					);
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
	}, [period, reloadTick, clinicLocale.countryCode]);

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
