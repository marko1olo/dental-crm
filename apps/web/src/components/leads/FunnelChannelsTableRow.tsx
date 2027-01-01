/**
 * DENTE Dental CRM — Funnel Channels Table Row
 * Mandate 8b (<= 120 lines)
 */

import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { ChannelEfficiencyBadge } from "./ChannelEfficiencyBadge";
import { formatChannelRomiLabel } from "./FunnelChannelsTableExpanded";
import type { ChannelFunnelMetric } from "./leadsFunnelTypes";

export interface FunnelChannelsTableRowProps {
	readonly ch: ChannelFunnelMetric;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const FunnelChannelsTableRow: React.FC<FunnelChannelsTableRowProps> = ({
	ch,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
		...(effectiveCurrency === "RUB" ? { trimWholeFraction: true } : {}),
	};
	const fmt = (amount: number) => formatMajorDisplayMoney(amount, moneyOpts);
	const spendRub = ch.spendRub;
	const hasSpend = spendRub !== null && Number.isFinite(spendRub);
	const romiColor =
		!hasSpend || spendRub <= 0
			? "var(--muted)"
			: ch.romiPercent >= 100
				? "var(--ok-fg)"
				: ch.romiPercent >= 0
					? "var(--warn-fg)"
					: "var(--rust)";
	return (
		<tr
			style={{
				borderBottom: "1px solid var(--line)",
				transition: "background 0.15s",
			}}
		>
			<td style={{ padding: "10px 8px", fontWeight: 600 }}>
				<div style={{ display: "flex", alignItems: "center", gap: 6 }}>
					<span
						style={{
							width: 8,
							height: 8,
							borderRadius: "50%",
							background: ch.color,
							display: "inline-block",
						}}
					/>
					{ch.channelLabel}
				</div>
			</td>
			<td style={{ padding: "10px 8px", fontWeight: 500 }}>
				{hasSpend ? fmt(spendRub) : "—"}
			</td>
			<td style={{ padding: "10px 8px", fontWeight: 600 }}>{ch.leadsCount}</td>
			<td
				style={{ padding: "10px 8px", color: "var(--teal-text)", fontWeight: 600 }}
			>
				{fmt(ch.cplRub > 0 ? ch.cplRub : 0)}
			</td>
			<td style={{ padding: "10px 8px" }}>{ch.bookedCount}</td>
			<td style={{ padding: "10px 8px" }}>{ch.showUpCount}</td>
			<td
				style={{
					padding: "10px 8px",
					fontWeight: 700,
					color: ch.paidCount > 0 ? "var(--ok-fg)" : "var(--ink)",
				}}
			>
				{ch.paidCount}
			</td>
			<td style={{ padding: "10px 8px", fontWeight: 600 }}>
				{ch.conversionRatePercent}%
			</td>
			<td style={{ padding: "10px 8px", fontWeight: 700 }}>
				{fmt(ch.revenueRub)}
			</td>
			<td style={{ padding: "10px 8px", color: "var(--muted)" }}>
				{ch.cacRub > 0 ? fmt(ch.cacRub) : "—"}
			</td>
			<td style={{ padding: "10px 8px" }}>
				<span style={{ fontWeight: 700, color: romiColor }}>
					{formatChannelRomiLabel(spendRub, ch.romiPercent)}
				</span>
			</td>
			<td style={{ padding: "10px 8px", fontSize: 11 }}>
				<ChannelEfficiencyBadge
					rating={ch.efficiencyRating}
					recommendation={ch.recommendation}
				/>
			</td>
		</tr>
	);
};
