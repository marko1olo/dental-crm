/**
 * DENTE Dental CRM — Funnel Channels Compact Strip Component
 * Mandate 8b (<= 120 lines)
 */

import { ChevronDown } from "lucide-react";
import React from "react";
import type { MarketingMetricsSummary } from "./leadsFunnelTypes";
import { DenteButton } from "../ui/DenteButton";

interface FunnelChannelsCompactStripProps {
	channelsLength: number;
	summary: MarketingMetricsSummary;
	onToggle: () => void;
}

export const FunnelChannelsCompactStrip: React.FC<FunnelChannelsCompactStripProps> = ({
	channelsLength,
	summary,
	onToggle,
}) => {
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
				Бюджет: <strong style={{ color: "var(--ink)" }}>{summary.totalMarketingSpendRub.toLocaleString("ru-RU")} ₽</strong> •
				CPL: <strong style={{ color: "var(--primary-text)" }}>{summary.cplRub.toLocaleString("ru-RU")} ₽</strong> •
				CAC: <strong style={{ color: "var(--accent-text)" }}>{summary.cacRub.toLocaleString("ru-RU")} ₽</strong> •
				Выручка: <strong style={{ color: "var(--ok-fg)" }}>{summary.totalRevenueRub.toLocaleString("ru-RU")} ₽</strong>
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
