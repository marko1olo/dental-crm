/**
 * MarketingCampaignAnalytics.tsx — Campaign Performance Analytics & Funnel Strip.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e (Quiet Telemetry, Honest Math).
 */

import React, { useCallback, useEffect, useState } from "react";
import { TrendingUp, Users, Target, Banknote, Sparkles, RefreshCw } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import {
	fetchMarketingOnlineBookingFunnelApi,
	fetchMarketingReportsApi,
} from "../../services/marketingApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton } from "../ui/DenteButton";
import { DenteMoney } from "../ui/DenteMoney";
import type { PromoStats } from "./marketingTypes";

function readNumericMetric(source: Record<string, unknown> | null, keys: readonly string[]): number | null {
	if (!source) return null;
	for (const key of keys) {
		const raw = source[key];
		if (typeof raw === "number" && Number.isFinite(raw)) return raw;
		if (typeof raw === "string" && raw.trim() !== "") {
			const parsed = Number(raw);
			if (Number.isFinite(parsed)) return parsed;
		}
	}
	return null;
}

export interface MarketingCampaignAnalyticsProps {
	readonly stats: PromoStats;
}

export const MarketingCampaignAnalytics: React.FC<MarketingCampaignAnalyticsProps> = ({
	stats,
}) => {
	const revenueKopecks = stats.revenueKopecks ?? rublesToKopecks(stats.revenueRub);
	const budgetSpentKopecks = stats.budgetSpentKopecks ?? rublesToKopecks(stats.budgetSpentRub);
	const avgCheckKopecks = stats.visits > 0 ? Math.round(revenueKopecks / stats.visits) : 0;
	const isPending = stats.reach === 0 && stats.visits === 0 && revenueKopecks === 0;
	const [bookingFunnel, setBookingFunnel] = useState<Record<string, unknown> | null>(null);
	const [reportsData, setReportsData] = useState<Record<string, unknown> | null>(null);
	const [serverLoading, setServerLoading] = useState(false);
	const [serverError, setServerError] = useState<string | null>(null);

	const loadServerMarketingStats = useCallback(async (signal?: AbortSignal) => {
		setServerLoading(true);
		setServerError(null);
		try {
			const [funnelRes, reportsRes] = await Promise.all([
				fetchMarketingOnlineBookingFunnelApi({ period: "30d" }, signal ? { signal } : undefined),
				fetchMarketingReportsApi({ period: "30d" }, signal ? { signal } : undefined),
			]);
			if (signal?.aborted) return;
			setBookingFunnel(funnelRes);
			setReportsData(reportsRes);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[MarketingCampaignAnalytics] Failed to load server funnel/reports", err);
			setServerError(
				err instanceof Error
					? err.message
					: "Не удалось обновить серверную статистику онлайн-записи.",
			);
		} finally {
			if (!signal?.aborted) setServerLoading(false);
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		void loadServerMarketingStats(controller.signal);
		return () => controller.abort();
	}, [loadServerMarketingStats]);

	const onlineBookingsTotal = readNumericMetric(bookingFunnel, [
		"totalBookings",
		"bookingsCount",
		"completedBookings",
	]);
	const onlineConversionPct = readNumericMetric(bookingFunnel, [
		"conversionRate",
		"conversionPercent",
	]);
	const reportsCount = Array.isArray(reportsData?.reports)
		? reportsData.reports.length
		: readNumericMetric(reportsData, ["totalCampaigns", "campaignsCount", "activePromosCount"]);

	return (
		<div className="marketing-section" data-testid="marketing-analytics-section">
			<div className="marketing-section-header">
				<div className="flex items-center gap-1.5">
					<TrendingUp size={16} className="text-[var(--primary-text)]" aria-hidden="true" />
					<h4 className="marketing-section-title">Аналитика эффективности и окупаемость</h4>
				</div>
				<span className="marketing-section-badge">
					{isPending ? "Ожидание активаций по промокоду" : "Автоматический учёт по промокоду"}
				</span>
			</div>

			<div className="marketing-kpi-grid">
				<div className="marketing-kpi-card">
					<div className="marketing-kpi-card__top">
						<Users size={16} className="text-[var(--primary-text)]" aria-hidden="true" />
						<span className="marketing-kpi-label">Охват рассылки</span>
					</div>
					<div className="marketing-kpi-value">{stats.reach} чел.</div>
					<div className="marketing-kpi-sub">
						{isPending ? "Рассылка ещё не запускалась" : `Доставлено ${stats.delivered} (${stats.deliveredPercent}%)`}
					</div>
				</div>

				<div className="marketing-kpi-card">
					<div className="marketing-kpi-card__top">
						<Target size={16} className="text-[var(--primary-text)]" aria-hidden="true" />
						<span className="marketing-kpi-label">Конверсия в визиты</span>
					</div>
					<div className="marketing-kpi-value text-[var(--primary-text)]">
						{stats.conversionPercent}%
					</div>
					<div className="marketing-kpi-sub">
						{isPending ? "Визитов пока нет" : `${stats.visits} пациентов записались`}
					</div>
				</div>

				<div className="marketing-kpi-card">
					<div className="marketing-kpi-card__top">
						<Banknote size={16} className="text-[var(--primary-text)]" aria-hidden="true" />
						<span className="marketing-kpi-label">Выручка по промокоду</span>
					</div>
					<div className="marketing-kpi-value">
						{isPending ? (
							<span className="font-mono tabular-nums text-[var(--ink-muted)]">—</span>
						) : (
							<DenteMoney kopecks={revenueKopecks} size="md" align="left" className="text-lg font-bold" />
						)}
					</div>
					<div className="marketing-kpi-sub flex items-center gap-1">
						<span>Средний чек:</span>
						{stats.visits > 0 ? (
							<DenteMoney kopecks={avgCheckKopecks} size="xs" align="left" />
						) : (
							<span className="font-mono tabular-nums">—</span>
						)}
					</div>
				</div>

				<div className="marketing-kpi-card">
					<div className="marketing-kpi-card__top">
						<Sparkles size={16} className="text-[var(--primary-text)]" aria-hidden="true" />
						<span className="marketing-kpi-label">Окупаемость рекламы</span>
					</div>
					<div
						className={`marketing-kpi-value font-extrabold ${
							isPending || (budgetSpentKopecks === 0 && revenueKopecks === 0)
								? "text-[var(--muted)]"
								: stats.romiPercent < 0
									? "text-rose-600 dark:text-rose-400"
									: "text-[var(--primary-text)]"
						}`}
					>
						{isPending || (budgetSpentKopecks === 0 && revenueKopecks === 0)
							? "—"
							: stats.romiPercent > 0
								? `+${stats.romiPercent}%`
								: `${stats.romiPercent}%`}
					</div>
					<div className="marketing-kpi-sub flex items-center gap-1">
						<span>Затраты:</span>
						{budgetSpentKopecks > 0 ? (
							<DenteMoney kopecks={budgetSpentKopecks} size="xs" align="left" />
						) : (
							<span className="font-mono tabular-nums">—</span>
						)}
					</div>
				</div>
			</div>

			<div className="marketing-funnel-bar">
				<div className="marketing-funnel-step">
					<span className="marketing-funnel-num">{stats.reach}</span>
					<span className="marketing-funnel-name">Отправлено</span>
				</div>
				<div className="marketing-funnel-arrow">→</div>
				<div className="marketing-funnel-step">
					<span className="marketing-funnel-num">{stats.delivered}</span>
					<span className="marketing-funnel-name">Доставлено ({stats.deliveredPercent}%)</span>
				</div>
				<div className="marketing-funnel-arrow">→</div>
				<div className="marketing-funnel-step">
					<span className="marketing-funnel-num text-[var(--primary-text)]">{stats.visits}</span>
					<span className="marketing-funnel-name">Визиты ({stats.conversionPercent}%)</span>
				</div>
				<div className="marketing-funnel-arrow">→</div>
				<div className="marketing-funnel-step">
					<span className="marketing-funnel-num font-bold whitespace-nowrap tabular-nums">
						{isPending ? (
							<span className="font-mono tabular-nums text-[var(--ink-muted)]">—</span>
						) : (
							<DenteMoney kopecks={revenueKopecks} size="sm" align="left" />
						)}
					</span>
					<span className="marketing-funnel-name">Оплачено в кассу</span>
				</div>
			</div>

			<div
				className="mt-3 pt-2.5 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]"
				data-testid="marketing-server-funnel-summary"
			>
				{serverError ? (
					<div className="flex flex-wrap items-center gap-2 text-[var(--danger)]" role="alert">
						<span>{serverError}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadServerMarketingStats()}
						>
							Повторить
						</DenteButton>
					</div>
				) : (
					<div className="flex flex-wrap items-center gap-3">
						<span>
							Онлайн-запись за 30 дней:{" "}
							<strong className="text-[var(--ink)] font-mono tabular-nums">
								{onlineBookingsTotal !== null ? onlineBookingsTotal : "—"}
							</strong>
						</span>
						{onlineConversionPct !== null ? (
							<span>
								Конверсия виджета:{" "}
								<strong className="text-[var(--primary-text)] font-mono tabular-nums">
									{Math.round(onlineConversionPct)}%
								</strong>
							</span>
						) : null}
						{reportsCount !== null ? (
							<span>
								Сводных отчётов:{" "}
								<strong className="text-[var(--ink)] font-mono tabular-nums">
									{reportsCount}
								</strong>
							</span>
						) : null}
					</div>
				)}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					loading={serverLoading}
					onClick={() => void loadServerMarketingStats()}
					leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				>
					Обновить сводку
				</DenteButton>
			</div>
		</div>
	);
};
