import React from "react";
/**
 * DENTE Dental CRM — Funnel Modal Header Bar
 * Mandate 8b (<= 120 lines)
 */

import { BarChart3 } from "lucide-react";
import { FunnelModalHeaderActions } from "./FunnelModalHeaderActions";
import { FunnelModalPeriodBar } from "./FunnelModalPeriodBar";
import type { FunnelTimePeriod } from "./types";

export interface FunnelModalHeaderBarProps {
	readonly period: FunnelTimePeriod;
	readonly onSelectPeriod: (period: FunnelTimePeriod) => void;
	readonly isBudgetDrawerOpen: boolean;
	readonly onToggleBudgetDrawer: () => void;
	readonly onCopySummary: () => void;
	readonly onExportCsv: () => void;
	readonly onClose: () => void;
	readonly onOpenLeakDetector?: (() => void) | undefined;
}

const iconBoxStyle: React.CSSProperties = {
	width: 36,
	height: 36,
	borderRadius: 10,
	background: "var(--primary-soft)",
	color: "var(--primary-text)",
	display: "flex",
	alignItems: "center",
	justifyContent: "center",
	flexShrink: 0,
};
const titleBadgeStyle: React.CSSProperties = {
	fontSize: 12,
	fontWeight: 600,
	padding: "2px 8px",
	borderRadius: 12,
	background: "var(--paper)",
	color: "var(--ink-2)",
	border: "1px solid var(--line)",
};

export function FunnelModalHeaderBar({
	period,
	onSelectPeriod,
	isBudgetDrawerOpen,
	onToggleBudgetDrawer,
	onCopySummary,
	onExportCsv,
	onClose,
	onOpenLeakDetector,
}: FunnelModalHeaderBarProps) {
	return (
		<>
			{/* 1. COMPACT TOOLBAR & ACTIONS (title already in ResponsiveModalSurface header) */}
			<div
				className="p-2 sm:px-4 sm:py-2.5 border-b border-[var(--line)] flex items-center justify-between flex-wrap gap-2 bg-[var(--paper-soft)] rounded-xl min-w-0 max-w-full"
			>
				<div className="hidden sm:flex items-center gap-2 min-w-0">
					<div style={iconBoxStyle}>
						<BarChart3 size={18} />
					</div>
					<span style={titleBadgeStyle}>
						Аналитика лидов
					</span>
				</div>

				<FunnelModalHeaderActions
					onOpenLeakDetector={onOpenLeakDetector}
					onCopySummary={onCopySummary}
					onExportCsv={onExportCsv}
					onClose={onClose}
				/>
			</div>

			{/* 2. 0-CLICK PERIOD SELECTOR & QUICK STATS */}
			<FunnelModalPeriodBar
				period={period}
				onSelectPeriod={onSelectPeriod}
				isBudgetDrawerOpen={isBudgetDrawerOpen}
				onToggleBudgetDrawer={onToggleBudgetDrawer}
			/>
		</>
	);
}
