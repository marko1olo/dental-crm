/**
 * DENTE Dental CRM — Marketing ROMI Table Footer.
 */

import React from "react";
import type { MarketingRomiSummary } from "@dental/shared";
import { DenteBadge } from "../ui/DenteBadge";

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
			className="romi-total-row mt-2 p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-3 text-xs"
			data-testid="romi-table-summary"
		>
			<span className="font-bold text-[var(--ink)]">ИТОГО ПО ВСЕМ КАНАЛАМ:</span>
			<div className="flex flex-wrap items-center gap-4 tabular-nums font-mono">
				<span className="text-[var(--ink-muted)]">
					Расход: <strong className="text-[var(--ink)]">{summary.totalSpentFormatted}</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Лиды: <strong className="text-[var(--ink)]">{summary.totalLeadsCount} чел.</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Доходимость: <strong className="text-[var(--primary)]">{summary.overallShowUpRatePercent}%</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Первичные: <strong className="text-[var(--ink)]">{summary.totalPrimaryPatientsCount} чел.</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Выручка: <strong className="text-[var(--primary)]">{summary.totalRevenueFormatted}</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Ср. чек: <strong className="text-[var(--ink)]">{summary.overallAverageCheckFormatted}</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					Повт.: <strong className="text-[var(--ink)]">{summary.totalRepeatVisitsCount} ({summary.overallRepeatRatePercent}%)</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					LTV: <strong className="text-[var(--primary)]">{summary.overallLtvFormatted}</strong>
				</span>
				<span className="text-[var(--ink-muted)]">
					CAC: <strong className="text-[var(--ink)]">{summary.overallCacFormatted}</strong>
				</span>
				<DenteBadge tone={totalTone} className="tabular-nums font-mono">
					ROMI: {summary.overallRomiFormatted}
				</DenteBadge>
			</div>
		</div>
	);
}
