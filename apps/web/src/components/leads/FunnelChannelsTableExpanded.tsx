/**
 * DENTE Dental CRM — Funnel Channels Table Expanded View
 * Mandate 8b (<= 120 lines)
 */

import React from "react";
import { rublesToKopecks } from "@dental/shared";
import { ChannelEfficiencyBadge } from "./ChannelEfficiencyBadge";
import type { ChannelFunnelMetric } from "./leadsFunnelTypes";
import { DenteMoney } from "../ui/DenteMoney";
import { DenteVirtualTable, type DenteVirtualColumn } from "../ui/DenteVirtualTable";

export function formatChannelRomiLabel(
	spendRub: number | null | undefined,
	romiPercent: number,
): string {
	if (spendRub === null || spendRub === undefined || !Number.isFinite(spendRub)) {
		return "Расход не указан";
	}
	if (spendRub <= 0) {
		return "Без затрат";
	}
	return `${romiPercent}%`;
}

export const FunnelChannelsTableExpanded: React.FC<{
	channels: readonly ChannelFunnelMetric[];
}> = ({ channels }) => {
	const renderSpendMoney = (spendRub: number | null) =>
		spendRub !== null && Number.isFinite(spendRub) ? (
			<DenteMoney kopecks={rublesToKopecks(spendRub)} size="xs" />
		) : (
			<span className="text-[var(--ink-muted)]">—</span>
		);

	const columns: readonly DenteVirtualColumn<ChannelFunnelMetric>[] = [
		{
			key: "channel",
			header: "Канал",
			render: (ch) => (
				<div className="flex items-center gap-1.5 font-semibold text-xs text-[var(--ink)]">
					<span
						className="w-2 h-2 rounded-full shrink-0"
						style={{ background: ch.color }}
					/>
					<span>{ch.channelLabel}</span>
				</div>
			),
		},
		{
			key: "spend",
			header: "Расход",
			align: "right",
			render: (ch) => renderSpendMoney(ch.spendRub),
		},
		{
			key: "leads",
			header: "Лиды",
			align: "right",
			render: (ch) => <span className="font-semibold text-xs">{ch.leadsCount}</span>,
		},
		{
			key: "cpl",
			header: "CPL",
			align: "right",
			render: (ch) => (
				<DenteMoney
					kopecks={rublesToKopecks(ch.cplRub)}
					size="xs"
					className="text-[var(--primary-text)] font-semibold"
				/>
			),
		},
		{
			key: "booked",
			header: "Записи",
			align: "right",
			render: (ch) => <span className="text-xs">{ch.bookedCount}</span>,
		},
		{
			key: "showUp",
			header: "Дошли",
			align: "right",
			render: (ch) => <span className="text-xs">{ch.showUpCount}</span>,
		},
		{
			key: "paid",
			header: "Оплатили",
			align: "right",
			render: (ch) => (
				<span className={`font-bold text-xs ${ch.paidCount > 0 ? "text-[var(--ok-fg)]" : "text-[var(--ink)]"}`}>
					{ch.paidCount}
				</span>
			),
		},
		{
			key: "conv",
			header: "Конв. (%)",
			align: "right",
			render: (ch) => <span className="font-semibold text-xs">{ch.conversionRatePercent}%</span>,
		},
		{
			key: "revenue",
			header: "Выручка",
			align: "right",
			render: (ch) => <DenteMoney kopecks={rublesToKopecks(ch.revenueRub)} size="xs" className="font-bold" />,
		},
		{
			key: "cac",
			header: "CAC",
			align: "right",
			render: (ch) => (
				<DenteMoney
					kopecks={ch.cacRub > 0 ? rublesToKopecks(ch.cacRub) : null}
					emphasize="muted"
					size="xs"
				/>
			),
		},
		{
			key: "romi",
			header: "ROMI (%)",
			align: "right",
			render: (ch) => {
				const hasPositiveSpend = ch.spendRub !== null && Number.isFinite(ch.spendRub) && ch.spendRub > 0;
				const romiColor = !hasPositiveSpend
					? "text-[var(--ink-muted)]"
					: ch.romiPercent >= 100
						? "text-[var(--ok-fg)]"
						: ch.romiPercent >= 0
							? "text-[var(--warn-fg)]"
							: "text-[var(--bad-fg)]";
				return (
					<span className={`font-bold text-xs ${romiColor}`}>
						{formatChannelRomiLabel(ch.spendRub, ch.romiPercent)}
					</span>
				);
			},
		},
		{
			key: "status",
			header: "Статус и рекомендация",
			render: (ch) => (
				<ChannelEfficiencyBadge
					rating={ch.efficiencyRating}
					recommendation={ch.recommendation}
				/>
			),
		},
	];

	return (
		<div data-testid="channels-table-expanded">
			<DenteVirtualTable
				ariaLabel="Эффективность рекламных каналов"
				rows={channels}
				columns={columns}
				getRowKey={(ch) => ch.channelKey}
				containerHeightPx={380}
				rowHeightPx={46}
				renderMobileCard={(ch) => (
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2 text-xs">
						<div className="flex items-center justify-between gap-2">
							<div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
								<span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: ch.color }} />
								<span>{ch.channelLabel}</span>
							</div>
							<ChannelEfficiencyBadge
								rating={ch.efficiencyRating}
								recommendation={ch.recommendation}
							/>
						</div>
						<div className="grid grid-cols-3 gap-2 text-[11px] text-[var(--muted)]">
							<div>Лиды: <strong className="text-[var(--ink)]">{ch.leadsCount}</strong></div>
							<div>Записи: <strong className="text-[var(--ink)]">{ch.bookedCount}</strong></div>
							<div>Оплаты: <strong className="text-[var(--ok-fg)]">{ch.paidCount}</strong></div>
						</div>
						<div className="flex items-center justify-between pt-1.5 border-t border-[var(--line-subtle)] text-[11px]">
							<span>Расход: {renderSpendMoney(ch.spendRub)}</span>
							<span>Выручка: <DenteMoney kopecks={rublesToKopecks(ch.revenueRub)} size="xs" className="font-bold" /></span>
						</div>
					</div>
				)}
			/>
		</div>
	);
};
