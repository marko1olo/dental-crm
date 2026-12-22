/**
 * AnalyticsForecastLtvSubtab.tsx — Прогноз денежного потока, когорты LTV и юнит-экономика визитов.
 * Подключает:
 * - GET /api/analytics/cashflow/forecast
 * - GET /api/analytics/cohorts/ltv
 * - GET /api/analytics/unit-economics
 * - POST /api/analytics/warehouse/recompute
 * Доступ строго при `showFinancialTab === true`.
 */

import React, { useCallback, useEffect, useState } from "react";
import {
	AlertCircle,
	AlertTriangle,
	Layers,
	RefreshCw,
	TrendingUp,
	Wallet,
} from "lucide-react";
import { formatKopecksToRub } from "@dental/shared";
import {
	fetchCashflowForecastApi,
	fetchCohortsLtvApi,
	fetchUnitEconomicsApi,
	recomputeAnalyticsWarehouseApi,
	type CashflowForecastResponse,
	type CohortsLtvResponse,
	type UnitEconomicsResponse,
} from "../../../services/analyticsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteMoney,
	DenteSegmented,
} from "../../ui";

export interface AnalyticsForecastLtvSubtabProps {
	readonly isSoloDoctor: boolean;
}

type HorizonOption = "30" | "60";
type UnitGroupOption = "doctor" | "chair" | "category" | "service";

function formatBpsPercent(bps: number): string {
	return `${(bps / 100).toFixed(1)}%`;
}

export const AnalyticsForecastLtvSubtab: React.FC<AnalyticsForecastLtvSubtabProps> = ({
	isSoloDoctor,
}) => {
	const [horizon, setHorizon] = useState<HorizonOption>("30");
	const [unitGroupBy, setUnitGroupBy] = useState<UnitGroupOption>(
		isSoloDoctor ? "category" : "doctor",
	);
	const [loading, setLoading] = useState<boolean>(true);
	const [recomputing, setRecomputing] = useState<boolean>(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [forecast, setForecast] = useState<CashflowForecastResponse | null>(null);
	const [cohorts, setCohorts] = useState<CohortsLtvResponse | null>(null);
	const [unitEcon, setUnitEcon] = useState<UnitEconomicsResponse | null>(null);

	const loadForecastData = useCallback(
		async (signal?: AbortSignal) => {
			setLoading(true);
			setLoadError(null);
			const reqOpts = signal ? { signal } : undefined;
			const horizonDays: 30 | 60 = horizon === "60" ? 60 : 30;

			const [cfRes, ltvRes, ueRes] = await Promise.allSettled([
				fetchCashflowForecastApi({ horizonDays }, reqOpts),
				fetchCohortsLtvApi({}, reqOpts),
				fetchUnitEconomicsApi({ groupBy: unitGroupBy }, reqOpts),
			]);

			if (signal?.aborted) return;

			const failures = [cfRes, ltvRes, ueRes].filter(
				(r): r is PromiseRejectedResult => r.status === "rejected",
			);
			if (failures.length > 0) {
				clientLogger.warn("Не удалось загрузить часть прогнозов и витрины аналитики", {
					module: "AnalyticsForecastLtvSubtab",
					failedCount: failures.length,
					firstReason:
						failures[0]?.reason instanceof Error
							? failures[0].reason.message
							: String(failures[0]?.reason ?? ""),
				});
			}

			setForecast(cfRes.status === "fulfilled" ? cfRes.value : null);
			setCohorts(ltvRes.status === "fulfilled" ? ltvRes.value : null);
			setUnitEcon(ueRes.status === "fulfilled" ? ueRes.value : null);

			if (failures.length === 3) {
				const firstMsg =
					failures[0]?.reason instanceof Error && failures[0].reason.message
						? failures[0].reason.message
						: "Не удалось загрузить прогноз и когорты — нет связи с сервером. Нажмите «Повторить».";
				setLoadError(firstMsg);
			}
			setLoading(false);
		},
		[horizon, unitGroupBy],
	);

	useEffect(() => {
		const controller = new AbortController();
		void loadForecastData(controller.signal);
		return () => controller.abort();
	}, [loadForecastData]);

	const handleRecomputeWarehouse = useCallback(async () => {
		setRecomputing(true);
		try {
			const res = await recomputeAnalyticsWarehouseApi({});
			showToast(
				`Витрина аналитики обновлена: пересчитано ${res.rowsUpserted} записей`,
				"success",
			);
			await loadForecastData();
		} catch (err: unknown) {
			clientLogger.warn("Ошибка пересчёта витрины аналитики", {
				module: "AnalyticsForecastLtvSubtab",
				error: err instanceof Error ? err.message : String(err),
			});
			showToast(
				err instanceof Error && err.message
					? err.message
					: "Не удалось пересчитать витрину аналитики. Повторите попытку.",
				"error",
			);
		} finally {
			setRecomputing(false);
		}
	}, [loadForecastData]);

	const groupOptions = [
		...(!isSoloDoctor ? [{ value: "doctor" as const, label: "По врачам" }] : []),
		{ value: "chair" as const, label: "По креслам" },
		{ value: "category" as const, label: "По направлениям" },
		{ value: "service" as const, label: "По услугам" },
	];

	return (
		<div className="space-y-4" data-testid="analytics-forecast-ltv-subtab">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
						Прогноз денежного потока, когорты и экономика визитов
					</h3>
					<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
						Плановые поступления, риски кассовых разрывов, удержание по месяцам и маржа
					</p>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<DenteSegmented
						ariaLabel="Горизонт прогноза"
						size="sm"
						value={horizon}
						onChange={setHorizon}
						options={[
							{ value: "30", label: "30 дней" },
							{ value: "60", label: "60 дней" },
						]}
					/>
					<DenteButton
						variant="primary"
						size="sm"
						clinicalAutonomy
						loading={recomputing}
						leftIcon={<RefreshCw className={`w-4 h-4 ${recomputing ? "animate-spin" : ""}`} />}
						onClick={() => void handleRecomputeWarehouse()}
						data-testid="analytics-recompute-warehouse-btn"
					>
						Пересчитать витрину
					</DenteButton>
				</div>
			</div>

			{loadError && !loading && (
				<div
					className="p-3.5 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[var(--danger)] flex flex-wrap items-center justify-between gap-3 text-sm"
					role="alert"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span>{loadError}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy
						onClick={() => void loadForecastData()}
					>
						Повторить
					</DenteButton>
				</div>
			)}

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Остаток на старте</span>
						<Wallet className="w-4 h-4 text-[var(--primary)] shrink-0" />
					</div>
					<div className="mt-2">
						{loading ? (
							<span className="text-xl font-mono text-[var(--ink-muted)]">—</span>
						) : (
							<DenteMoney
								kopecks={forecast?.openingCashBalanceKopecks ?? 0}
								size="lg"
								align="left"
							/>
						)}
					</div>
				</DenteCard>

				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Ожидаем поступлений</span>
						<TrendingUp className="w-4 h-4 text-[var(--success)] shrink-0" />
					</div>
					<div className="mt-2">
						{loading ? (
							<span className="text-xl font-mono text-[var(--ink-muted)]">—</span>
						) : (
							<DenteMoney
								kopecks={forecast?.totalExpectedInflowKopecks ?? 0}
								size="lg"
								align="left"
							/>
						)}
					</div>
				</DenteCard>

				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Плановые расходы</span>
						<Layers className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
					</div>
					<div className="mt-2">
						{loading ? (
							<span className="text-xl font-mono text-[var(--ink-muted)]">—</span>
						) : (
							<DenteMoney
								kopecks={forecast?.totalExpectedOutflowKopecks ?? 0}
								size="lg"
								align="left"
							/>
						)}
					</div>
				</DenteCard>

				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Прогноз на конец периода</span>
						<Wallet className="w-4 h-4 text-[var(--primary)] shrink-0" />
					</div>
					<div className="mt-2">
						{loading ? (
							<span className="text-xl font-mono text-[var(--ink-muted)]">—</span>
						) : (
							<DenteMoney
								kopecks={forecast?.projectedClosingBalanceKopecks ?? 0}
								size="lg"
								align="left"
							/>
						)}
					</div>
				</DenteCard>
			</div>

			{forecast && forecast.cashGapDates.length > 0 && (
				<div className="p-3.5 rounded-xl border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)] text-[var(--warn-fg)] flex items-start gap-2.5 text-xs">
					<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
					<div>
						<div className="font-semibold">
							Возможен кассовый разрыв в {forecast.cashGapDates.length} датах
						</div>
						<div className="mt-0.5">
							Ближайшие даты: {forecast.cashGapDates.slice(0, 5).join(", ")}
						</div>
					</div>
				</div>
			)}

			<DenteCard padding="md">
				<div className="flex flex-wrap items-center justify-between gap-2 mb-3">
					<div>
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Юнит-экономика визитов
						</h4>
						<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
							Чистый вклад после материалов, лаборатории, эквайринга, налогов и оплаты врачам
						</p>
					</div>
					<DenteSegmented
						ariaLabel="Группировка юнит-экономики"
						size="sm"
						value={unitGroupBy}
						onChange={setUnitGroupBy}
						options={groupOptions}
					/>
				</div>

				{unitEcon && unitEcon.breakdown.length > 0 ? (
					<div className="space-y-3">
						<div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ink-muted)]">
							<span>
								Визитов: <strong className="font-mono text-[var(--ink)]">{unitEcon.summary.visitsCount}</strong>
							</span>
							<span>
								Средняя маржа:{" "}
								<strong className="font-mono text-[var(--ink)]">
									{formatBpsPercent(unitEcon.summary.averageMarginBps)}
								</strong>
							</span>
							<span>
								Вклад в час кресла:{" "}
								<strong className="dente-money font-mono tabular-nums text-[var(--ink)]">
									{formatKopecksToRub(unitEcon.summary.chairHourContributionKopecks)}
								</strong>
							</span>
							{unitEcon.summary.lossVisitsCount > 0 && (
								<DenteBadge tone="warning">
									Убыточных визитов: {unitEcon.summary.lossVisitsCount}
								</DenteBadge>
							)}
						</div>

						<div className="overflow-x-auto">
							<table className="w-full text-xs border-collapse">
								<thead>
									<tr className="border-b border-[var(--line)] text-[var(--ink-muted)]">
										<th className="py-2 pr-3 text-left font-medium">Группа</th>
										<th className="py-2 px-2 text-right font-medium">Визиты</th>
										<th className="py-2 px-2 text-right font-medium">Оплачено</th>
										<th className="py-2 px-2 text-right font-medium">Чистый вклад</th>
										<th className="py-2 px-2 text-right font-medium">Маржа</th>
										<th className="py-2 pl-2 text-right font-medium">Вклад в час</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-[var(--line)]">
									{unitEcon.breakdown.map((row) => (
										<tr key={row.groupKey}>
											<td className="py-2 pr-3 font-medium text-[var(--ink)]">
												{row.groupLabel}
											</td>
											<td className="py-2 px-2 text-right font-mono tabular-nums text-[var(--ink)]">
												{row.visitsCount}
											</td>
											<td className="py-2 px-2 text-right dente-money font-mono tabular-nums text-[var(--ink-muted)]">
												{formatKopecksToRub(row.netPaidKopecks)}
											</td>
											<td className="py-2 px-2 text-right dente-money font-mono tabular-nums font-semibold text-[var(--ink)]">
												{formatKopecksToRub(row.netContributionKopecks)}
											</td>
											<td className="py-2 px-2 text-right font-mono tabular-nums text-[var(--ink)]">
												{formatBpsPercent(row.marginBps)}
											</td>
											<td className="py-2 pl-2 text-right dente-money font-mono tabular-nums text-[var(--ink-muted)]">
												{formatKopecksToRub(row.chairHourContributionKopecks)}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</div>
				) : (
					<DenteEmptyState
						compact
						variant="plain"
						title="Расчётов юнит-экономики пока нет"
						description="Нажмите «Пересчитать витрину» после завершения оплаченных приёмов."
						actionLabel="Обновить"
						onAction={() => void loadForecastData()}
					/>
				)}
			</DenteCard>

			<DenteCard padding="md">
				<div className="flex flex-wrap items-center justify-between gap-2 mb-3">
					<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
						Когорты пациентов и накопленная ценность (LTV)
					</h4>
					<span className="text-xs text-[var(--ink-muted)]">
						Когорт: {cohorts?.cohorts.length ?? 0}
					</span>
				</div>

				{cohorts && cohorts.cohorts.length > 0 ? (
					<div className="overflow-x-auto">
						<table className="w-full text-xs border-collapse">
							<thead>
								<tr className="border-b border-[var(--line)] text-[var(--ink-muted)]">
									<th className="py-2 pr-3 text-left font-medium">Месяц прихода</th>
									<th className="py-2 px-2 text-right font-medium">Пациенты</th>
									<th className="py-2 px-2 text-right font-medium">Вернулись</th>
									<th className="py-2 px-2 text-right font-medium">1 мес.</th>
									<th className="py-2 px-2 text-right font-medium">3 мес.</th>
									<th className="py-2 px-2 text-right font-medium">6 мес.</th>
									<th className="py-2 pl-2 text-right font-medium">12 мес.</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-[var(--line)]">
								{cohorts.cohorts.map((row) => (
									<tr key={row.cohortYm}>
										<td className="py-2 pr-3 font-mono font-medium text-[var(--ink)]">
											{row.cohortYm}
										</td>
										<td className="py-2 px-2 text-right font-mono tabular-nums text-[var(--ink)]">
											{row.patientsCount}
										</td>
										<td className="py-2 px-2 text-right font-mono tabular-nums text-[var(--ink-muted)]">
											{row.returnedPatientsCount} ({formatBpsPercent(row.retentionRateBps)})
										</td>
										<td className="py-2 px-2 text-right dente-money font-mono tabular-nums text-[var(--ink)]">
											{formatKopecksToRub(row.ltvM1Kopecks)}
										</td>
										<td className="py-2 px-2 text-right dente-money font-mono tabular-nums text-[var(--ink)]">
											{formatKopecksToRub(row.ltvM3Kopecks)}
										</td>
										<td className="py-2 px-2 text-right dente-money font-mono tabular-nums text-[var(--ink)]">
											{formatKopecksToRub(row.ltvM6Kopecks)}
										</td>
										<td className="py-2 pl-2 text-right dente-money font-mono tabular-nums font-semibold text-[var(--ink)]">
											{formatKopecksToRub(row.ltvM12Kopecks)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				) : (
					<DenteEmptyState
						compact
						variant="plain"
						title="Когортная таблица ещё формируется"
						description="Когорты появятся после первых подписанных приёмов и проведённых оплат."
						actionLabel="Обновить"
						onAction={() => void loadForecastData()}
					/>
				)}
			</DenteCard>
		</div>
	);
};
