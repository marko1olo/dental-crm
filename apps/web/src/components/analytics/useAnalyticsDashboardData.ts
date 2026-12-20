/**
 * apps/web/src/components/analytics/useAnalyticsDashboardData.ts
 *
 * ЕДИНЫЙ SSOT АНАЛИТИКИ КЛИНИКИ DENTE CRM (Мандат 8ap, Мандат 8n & [ANL-05]).
 * Консолидирует доступ к аналитическим данным дашборда и связывает
 * хук страницы с каноническим методом загрузки fetchClinicAnalyticsSSOT.
 */

import { useCallback, useEffect, useState } from "react";
import { logger } from "../../utils/logger.js";
import {
	type AnalyticsPeriod,
	type ClinicAnalyticsSSOT,
	createEmptyAnalyticsState,
	exportAnalyticsToCsv,
	fetchClinicAnalyticsSSOT,
} from "./analyticsCatalogData.js";


/**
 * Хук реактивной загрузки единого SSOT управленческой аналитики клиники.
 */
export function useClinicAnalyticsSSOT(
	initialPeriod: AnalyticsPeriod = "month",
	customRange?: { from: string; to: string },
	options?: { readonly enabled?: boolean | undefined },
) {
	const enabled = options?.enabled ?? true;
	const [period, setPeriod] = useState<AnalyticsPeriod>(initialPeriod);
	const [data, setData] = useState<ClinicAnalyticsSSOT>(() =>
		createEmptyAnalyticsState(initialPeriod),
	);
	const [loading, setLoading] = useState<boolean>(enabled);
	const [error, setError] = useState<string | null>(null);
	const [retryToken, setRetryToken] = useState(0);

	// R30 MC-7: внутренний период должен следовать за внешним селектором —
	// useState(initialPeriod) синхронизирует только первичное значение
	useEffect(() => {
		setPeriod(initialPeriod);
	}, [initialPeriod]);

	const retry = useCallback(() => setRetryToken((t) => t + 1), []);

	useEffect(() => {
		if (!enabled) {
			setLoading(false);
			return;
		}
		let isMounted = true;
		const controller = new AbortController();

		setLoading(true);
		setError(null);

		fetchClinicAnalyticsSSOT(period, controller.signal, customRange)
			.then((res) => {
				if (isMounted) {
					setData(res);
					setLoading(false);
					setError(null);
				}
			})
			.catch((err: unknown) => {
				if (isMounted) {
					const msg = err instanceof Error ? err.message : "Не удалось загрузить аналитику";
					logger.error("[useClinicAnalyticsSSOT] Error fetching SSOT:", err);
					setData(createEmptyAnalyticsState(period));
					setError(msg);
					setLoading(false);
				}
			});

		return () => {
			isMounted = false;
			controller.abort();
		};
	}, [enabled, period, retryToken, customRange?.from, customRange?.to]);

	const handleExportCsv = useCallback(
		(clinicName?: string) => {
			exportAnalyticsToCsv(data, clinicName);
		},
		[data],
	);

	return {
		data,
		loading,
		error,
		period,
		setPeriod,
		retry,
		handleExportCsv,
	};
}
