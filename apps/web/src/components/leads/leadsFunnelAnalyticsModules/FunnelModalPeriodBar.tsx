import React from "react";
/**
 * DENTE Dental CRM — Funnel Modal Period Selector Bar
 * Mandate 8b (<= 120 lines)
 */

import { FUNNEL_PERIOD_OPTIONS, type FunnelTimePeriod } from "./types";
import { DenteSegmented } from "../../ui/DenteSegmented";

export interface FunnelModalPeriodBarProps {
	readonly period: FunnelTimePeriod;
	readonly onSelectPeriod: (period: FunnelTimePeriod) => void;
	readonly isBudgetDrawerOpen: boolean;
	readonly onToggleBudgetDrawer: () => void;
}

export function FunnelModalPeriodBar({
	period,
	onSelectPeriod,
}: FunnelModalPeriodBarProps) {
	return (
		<div
			style={{
				padding: "12px 24px",
				background: "var(--paper)",
				borderBottom: "1px solid var(--line)",
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				flexWrap: "wrap",
				gap: "12px",
			}}
		>
			<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
				<span
					style={{
						fontSize: 12,
						fontWeight: 600,
						color: "var(--muted)",
					}}
				>
					Период:
				</span>
				<DenteSegmented
					size="sm"
					ariaLabel="Период аналитики воронки"
					value={period}
					onChange={onSelectPeriod}
					options={FUNNEL_PERIOD_OPTIONS.map((opt) => ({
						value: opt.id,
						label: opt.label,
					}))}
				/>
			</div>
		</div>
	);
}
