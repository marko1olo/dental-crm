/**
 * DENTE Dental CRM — Marketing ROMI Table Footer.
 */

import React from "react";
import type { MarketingRomiSummary } from "@dental/shared";
import { DenteBadge } from "../ui/DenteBadge";
import { DenteMoney } from "../ui/DenteMoney";

export interface MarketingRomiTableFooterProps {
	readonly summary: MarketingRomiSummary;
}

export function MarketingRomiTableFooter({ summary }: MarketingRomiTableFooterProps) {
	const totalTone =
		summary.overallRomiPercent === null
			? "neutral"
			: summary.overallRomiPercent >= 0
				? "success"
				: "danger";

	return (
		<div
			className="romi-total-row mt-0 px-3 py-1.5 rounded-none bg-[var(--paper-soft)] border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs"
			data-testid="romi-table-summary"
		>
			<span className="font-bold text-[var(--ink)]">Итого по всем каналам:</span>
			<div className="flex flex-wrap items-center gap-4 tabular-nums font-sans">
				<span className="text-[var(--ink-muted)] inline-flex items-center gap-1">
					<span>Расход:</span>
					<strong className="text-[var(--ink)]">
						<DenteMoney kopecks={summary.totalSpentKopecks} size="xs" />
					</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Лиды: <strong className="text-[var(--ink)]">{summary.totalLeadsCount} чел.</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Доходимость: <strong className="text-[var(--ok-fg)]">{summary.overallShowUpRatePercent}%</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Первичные: <strong className="text-[var(--ink)]">{summary.totalPrimaryPatientsCount} чел.</strong>
				</span>
				<span className="text-[var(--ink-muted)] inline-flex items-center gap-1">
					<span>Выручка:</span>
					<strong className="text-[var(--ink)]">
						<DenteMoney kopecks={summary.totalRevenueKopecks} size="xs" />
					</strong>
				</span>
				<span className="text-[var(--ink-muted)] inline-flex items-center gap-1">
					<span>Средний чек:</span>
					<strong className="text-[var(--ink)]">
						<DenteMoney kopecks={summary.overallAverageCheckKopecks} size="xs" />
					</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Повторные: <strong className="text-[var(--ink)]">{summary.totalRepeatVisitsCount} ({summary.overallRepeatRatePercent}%)</strong>
				</span>
				<span className="text-[var(--ink-muted)] inline-flex items-center gap-1">
					<span>Ценность клиента:</span>
					<strong className="text-[var(--ok-fg)]">
						<DenteMoney kopecks={summary.overallLtvKopecks} size="xs" />
					</strong>
				</span>
				<span className="text-[var(--ink-muted)] inline-flex items-center gap-1">
					<span>Цена пациента:</span>
					<strong className="text-[var(--ink)]">
						<DenteMoney kopecks={summary.overallCacKopecks} size="xs" />
					</strong>
				</span>
				<DenteBadge tone={totalTone} className="tabular-nums font-sans">
					Окупаемость: {summary.overallRomiFormatted}
				</DenteBadge>
			</div>
		</div>
	);
}
