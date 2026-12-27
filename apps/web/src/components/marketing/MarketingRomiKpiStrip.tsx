/**
 * DENTE Dental CRM — Marketing ROMI Top KPI Summary Strip.
 */

import React from "react";
import type { MarketingRomiSummary } from "@dental/shared";
import { DenteMoney } from "../ui/DenteMoney";

export interface MarketingRomiKpiStripProps {
	readonly summary: MarketingRomiSummary;
}

function formatLeads(count: number): string {
	const abs = Math.abs(count) % 100;
	const rem = abs % 10;
	if (abs > 10 && abs < 20) return `${count} лидов`;
	if (rem > 1 && rem < 5) return `${count} лида`;
	if (rem === 1) return `${count} лид`;
	return `${count} лидов`;
}

export function formatAppointmentsCount(count: number): string {
	const abs = Math.abs(count) % 100;
	const rem = abs % 10;
	if (abs > 10 && abs < 20) return `${count} приёмов`;
	if (rem > 1 && rem < 5) return `${count} приёма`;
	if (rem === 1) return `${count} приём`;
	return `${count} приёмов`;
}

export function MarketingRomiKpiStrip({ summary }: MarketingRomiKpiStripProps) {
	return (
		<div className="romi-kpi-grid">
			<div className="romi-kpi-item">
				<span className="romi-kpi-label">Расход</span>
				<strong className="romi-kpi-value text-[var(--ink)]">
					<DenteMoney kopecks={summary.totalSpentKopecks} size="md" align="left" className="font-extrabold" />
				</strong>
				<span className="romi-kpi-hint hidden md:inline">За период</span>
			</div>

			<div className="romi-kpi-item">
				<span className="romi-kpi-label">Лиды</span>
				<strong className="romi-kpi-value text-[var(--ink)]">
					{formatLeads(summary.totalLeadsCount)}
				</strong>
				<span className="romi-kpi-hint hidden md:inline">
					Доходимость: {summary.overallShowUpRatePercent}% ({formatAppointmentsCount(summary.totalPrimaryPatientsCount)})
				</span>
			</div>

			<div className="romi-kpi-item">
				<span className="romi-kpi-label">Выручка</span>
				<strong className="romi-kpi-value text-[var(--ink)]">
					<DenteMoney kopecks={summary.totalRevenueKopecks} size="md" align="left" className="font-extrabold" />
				</strong>
				<span className="romi-kpi-hint hidden md:inline-flex items-center gap-1 flex-wrap">
					<span>Средний чек:</span>
					<DenteMoney kopecks={summary.overallAverageCheckKopecks} size="xs" align="left" />
				</span>
			</div>

			<div className="romi-kpi-item">
				<span className="romi-kpi-label">Повторные</span>
				<strong className="romi-kpi-value text-[var(--ok-fg)]">
					<DenteMoney kopecks={summary.overallLtvKopecks} size="md" align="left" className="font-extrabold" />
				</strong>
				<span className="romi-kpi-hint hidden md:inline">
					Повторных: {summary.totalRepeatVisitsCount} ({summary.overallRepeatRatePercent}%)
				</span>
			</div>

			<div
				data-romi-tone={
					summary.overallRomiPercent === null
						? "neutral"
						: summary.overallRomiPercent >= 0
							? "positive"
							: "negative"
				}
				className={`romi-kpi-item ${
					summary.overallRomiPercent !== null && summary.overallRomiPercent < 0
						? "highlight-negative"
						: "highlight"
				} max-md:flex-row max-md:items-center max-md:justify-between`}
			>
				<span className="romi-kpi-label">Окупаемость рекламы</span>
				<strong
					className={`romi-kpi-value ${
						summary.overallRomiPercent === null
							? "text-[var(--muted)]"
							: summary.overallRomiPercent >= 0
								? "text-[var(--ok-fg)]"
								: "text-rose-600 dark:text-rose-400"
					}`}
				>
					{summary.overallRomiFormatted}
				</strong>
				<span className="romi-kpi-hint hidden md:inline-flex items-center gap-1 flex-wrap">
					<span>Чистая прибыль:</span>
					<DenteMoney kopecks={summary.totalProfitKopecks} size="xs" align="left" />
				</span>
			</div>
		</div>
	);
}
