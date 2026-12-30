/**
 * DENTE Dental CRM — Funnel Channels Table Section Component
 * Mandate 8b (<= 120 lines)
 */

import { ChevronDown, ChevronUp, Globe } from "lucide-react";
import React from "react";
import { FunnelChannelsCompactStrip } from "./FunnelChannelsCompactStrip";
import { FunnelChannelsTableExpanded } from "./FunnelChannelsTableExpanded";
import type {
	ChannelFunnelMetric,
	MarketingMetricsSummary,
} from "./leadsFunnelTypes";
import { DenteButton } from "../ui/DenteButton";

export interface FunnelChannelsTableSectionProps {
	readonly channels: readonly ChannelFunnelMetric[];
	readonly summary: MarketingMetricsSummary;
	readonly isOpen: boolean;
	readonly onToggle: () => void;
}

export const FunnelChannelsTableSection: React.FC<
	FunnelChannelsTableSectionProps
> = ({ channels, summary, isOpen, onToggle }) => {
	return (
		<div
			style={{
				background: "var(--paper)",
				border: "1px solid var(--line)",
				borderRadius: 14,
				padding: "16px",
				minWidth: 0,
				maxWidth: "100%",
			}}
		>
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
				<div style={{ minWidth: 0 }}>
					<h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--ink)", display: "flex", alignItems: "center", gap: 6 }}>
						<Globe size={18} color="var(--teal-text)" />
						Эффективность рекламных каналов
					</h3>
					<p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--muted)" }}>
						Сравнение CPL, CAC, среднего чека и окупаемости инвестиций (ROMI)
					</p>
				</div>
				<div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", maxWidth: "100%" }}>
					<div
						style={{
							fontSize: 12,
							fontWeight: 600,
							color: "var(--muted)",
							background: "var(--paper-soft)",
							padding: "4px 10px",
							borderRadius: 8,
							border: "1px solid var(--line)",
						}}
					>
						Каналов: {channels.length}
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onToggle}
						leftIcon={isOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
						className={isOpen ? "!bg-[var(--primary-soft)] !text-[var(--primary-text)]" : ""}
						aria-expanded={isOpen}
						data-testid="toggle-channels-table-btn"
					>
						{isOpen ? "Скрыть таблицу" : "Показать аналитику по каналам"}
					</DenteButton>
				</div>
			</div>

			{!isOpen && (
				<FunnelChannelsCompactStrip
					channelsLength={channels.length}
					summary={summary}
					onToggle={onToggle}
				/>
			)}

			{isOpen && (
				<div data-testid="channels-table-expanded">
					<FunnelChannelsTableExpanded channels={channels} />
				</div>
			)}
		</div>
	);
};
