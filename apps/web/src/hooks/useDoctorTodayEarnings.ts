import { useCallback, useEffect, useRef, useState } from "react";
import {
	doctorTodayEarningsSummarySchema,
	type DoctorTodayEarningsSummary,
} from "@dental/shared";
import { getDenteAuthHeaders } from "../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../lib/demoMode";
import { logger } from "../utils/logger";

export interface UseDoctorTodayEarningsResult {
	readonly summary: DoctorTodayEarningsSummary | null;
	readonly commissionRateConfigured: boolean | null;
	readonly error: string | null;
	readonly isLoading: boolean;
	readonly refresh: () => Promise<void>;
}

export interface DoctorTodayEarningsFetchResult {
	readonly summary: DoctorTodayEarningsSummary | null;
	readonly commissionRateConfigured: boolean | null;
	readonly error: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

export async function fetchDoctorTodayEarnings(params?: {
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}): Promise<DoctorTodayEarningsFetchResult> {
	const doFetch = params?.fetchImpl ?? fetch;
	const init: RequestInit = {
		method: "GET",
		credentials: "include",
		headers: {
			...getDenteAuthHeaders(),
		},
	};
	if (params?.signal !== undefined) {
		init.signal = params.signal;
	}
	const res = await doFetch("/api/doctor-portal/today-summary", init);
	if (!res.ok) {
		if (res.status === 401 || res.status === 403) {
			return { summary: null, commissionRateConfigured: null, error: null };
		}
		logger.warn(`[useDoctorTodayEarnings] Сервер вернул HTTP ${res.status} для сводки заработка врача`);
		return { summary: null, commissionRateConfigured: null, error: `http_${res.status}` };
	}
	const rawJson: unknown = await res.json();
	const payload =
		isPlainRecord(rawJson) && "data" in rawJson ? rawJson.data : rawJson;
	const commissionRateConfigured =
		isPlainRecord(rawJson) && typeof rawJson.commissionRateConfigured === "boolean"
			? rawJson.commissionRateConfigured
			: null;
	const parsed = doctorTodayEarningsSummarySchema.safeParse(payload);
	if (!parsed.success) {
		logger.warn("[useDoctorTodayEarnings] Некорректный ответ сводки заработка врача:", parsed.error.issues);
		return { summary: null, commissionRateConfigured: null, error: "invalid_payload" };
	}
	return { summary: parsed.data, commissionRateConfigured, error: null };
}

const REFRESH_EVENT_NAMES = [
	"dente:visit-completed",
	"dente-invoice-created",
	"dente-cashbox-refresh",
	"dente:doctor-earnings-refresh",
] as const;

export function useDoctorTodayEarnings(
	enabled: boolean,
): UseDoctorTodayEarningsResult {
	const [summary, setSummary] = useState<DoctorTodayEarningsSummary | null>(null);
	const [commissionRateConfigured, setCommissionRateConfigured] = useState<boolean | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const abortControllerRef = useRef<AbortController | null>(null);

	const refresh = useCallback(async () => {
		if (!enabled || isDemoShowcaseMode()) {
			setSummary(null);
			setCommissionRateConfigured(null);
			setError(null);
			setIsLoading(false);
			return;
		}
		abortControllerRef.current?.abort();
		const controller = new AbortController();
		abortControllerRef.current = controller;
		setIsLoading(true);
		try {
			const result = await fetchDoctorTodayEarnings({ signal: controller.signal });
			if (controller.signal.aborted) {
				return;
			}
			setSummary(result.summary);
			setCommissionRateConfigured(result.commissionRateConfigured);
			setError(result.error);
		} catch (err) {
			if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
				return;
			}
			setSummary(null);
			setCommissionRateConfigured(null);
			setError("network_error");
			logger.warn("[useDoctorTodayEarnings] Не удалось загрузить дневной заработок врача:", err);
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, [enabled]);

	useEffect(() => {
		if (!enabled) {
			abortControllerRef.current?.abort();
			setSummary(null);
			setCommissionRateConfigured(null);
			setError(null);
			setIsLoading(false);
			return;
		}
		void refresh();
		return () => {
			abortControllerRef.current?.abort();
		};
	}, [enabled, refresh]);

	useEffect(() => {
		if (!enabled || typeof window === "undefined") {
			return;
		}
		const handleRefresh = () => {
			void refresh();
		};
		for (const eventName of REFRESH_EVENT_NAMES) {
			window.addEventListener(eventName, handleRefresh);
		}
		return () => {
			for (const eventName of REFRESH_EVENT_NAMES) {
				window.removeEventListener(eventName, handleRefresh);
			}
		};
	}, [enabled, refresh]);

	return { summary, commissionRateConfigured, error, isLoading, refresh };
}
