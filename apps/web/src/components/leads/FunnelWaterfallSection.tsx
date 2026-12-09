/**
 * DENTE Dental CRM — Funnel Waterfall Section Component
 * Mandate 8b (<= 120 lines)
 */

import { BarChart3, ChevronDown, ChevronUp } from "lucide-react";
import React from "react";
import { FunnelWaterfallCompactStrip } from "./FunnelWaterfallCompactStrip";
import type { FunnelStageMetric } from "./leadsFunnelTypes";
import { DenteButton } from "../ui/DenteButton";
import { DenteFunnelChart } from "../ui/charts";

export interface FunnelWaterfallSectionProps {
	readonly stages: readonly FunnelStageMetric[];
	readonly totalLeads: number;
	readonly isOpen: boolean;
	readonly onToggle: () => void;
}

export const FunnelWaterfallSection: React.FC<FunnelWaterfallSectionProps> = ({
	stages,
	totalLeads,
	isOpen,
	onToggle,
}) => {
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
						<BarChart3 size={18} color="var(--brand-500)" />
						Клиническая сквозная воронка пациентов
					</h3>
					<p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--muted)" }}>
						Абсолютное количество и пошаговая конверсия между этапами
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
						Выборка: {totalLeads} обращений
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onToggle}
						leftIcon={isOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
						className={isOpen ? "border-[var(--primary)] text-[var(--teal-text,var(--primary))]" : ""}
						aria-expanded={isOpen}
						data-testid="toggle-leads-waterfall-btn"
					>
						{isOpen ? "Скрыть детализацию" : "Показать расширенную аналитику"}
					</DenteButton>
				</div>
			</div>

			{!isOpen && (
				<FunnelWaterfallCompactStrip stages={stages} onToggle={onToggle} />
			)}

			{isOpen && (
				<div data-testid="leads-waterfall-expanded">
					<DenteFunnelChart
						stages={stages.map((st) => ({
							key: st.key,
							label: st.label,
							count: st.count,
							colorVar: st.color,
						}))}
						ariaLabel="Клиническая сквозная воронка пациентов"
					/>
				</div>
			)}
		</div>
	);
};
