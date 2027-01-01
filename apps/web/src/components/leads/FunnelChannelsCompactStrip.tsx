/**
 * DENTE Dental CRM — Funnel Channels Compact Strip Component
 * Mandate 8b (<= 120 lines)
 */

import { ChevronDown } from "lucide-react";
import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import type { MarketingMetricsSummary } from "./leadsFunnelTypes";
import { DenteButton } from "../ui/DenteButton";

interface FunnelChannelsCompactStripProps {
	channelsLength: number;
	summary: MarketingMetricsSummary;
	onToggle: () => void;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

export const FunnelChannelsCompactStrip: React.FC<FunnelChannelsCompactStripProps> = ({
	channelsLength,
	summary,
	onToggle,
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
	const stripStyle: React.CSSProperties = {
		display: "flex",
		alignItems: "center",
		justifyContent: "space-between",
		fontSize: 12,
		padding: "10px 14px",
		background: "var(--paper-soft)",
		borderRadius: 10,
		border: "1px solid var(--line)",
		flexWrap: "wrap",
		gap: 8,
	};

	return (
		<div style={stripStyle} data-testid="channels-compact-strip">
			<span style={{ color: "var(--muted)" }}>
				Рекламных каналов: <strong style={{ color: "var(--ink)" }}>{channelsLength}</strong> •
				Бюджет: <strong style={{ color: "var(--ink)" }}>{fmt(summary.totalMarketingSpendRub)}</strong> •
				CPL: <strong style={{ color: "var(--primary-text)" }}>{fmt(summary.cplRub)}</strong> •
				CAC: <strong style={{ color: "var(--accent-text)" }}>{fmt(summary.cacRub)}</strong> •
				Выручка: <strong style={{ color: "var(--ok-fg)" }}>{fmt(summary.totalRevenueRub)}</strong>
			</span>
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onToggle}
				rightIcon={<ChevronDown className="w-3.5 h-3.5" />}
				className="!text-[var(--primary-text)] font-semibold"
			>
				Развернуть таблицу каналов
			</DenteButton>
		</div>
	);
};
