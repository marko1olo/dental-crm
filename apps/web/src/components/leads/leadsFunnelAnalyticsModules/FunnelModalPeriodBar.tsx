import React from "react";
/**
 * DENTE Dental CRM — Funnel Modal Period Selector Bar
 * Mandate 8b (<= 120 lines)
 */

import { FUNNEL_PERIOD_OPTIONS, type FunnelTimePeriod } from "./types";
import { DenteSegmented } from "../../ui/DenteSegmented";
import { DenteSelect } from "../../ui/DenteSelect";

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
				padding: "8px 12px",
				background: "var(--paper)",
				borderBottom: "1px solid var(--line)",
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				flexWrap: "wrap",
				gap: "8px",
				minWidth: 0,
				maxWidth: "100%",
			}}
		>
			<div className="flex items-center gap-2 flex-wrap w-full sm:w-auto min-w-0">
				<span
					style={{
						fontSize: 12,
						fontWeight: 600,
						color: "var(--muted)",
					}}
				>
					Период:
				</span>
				<div className="sm:hidden flex-1 min-w-0">
					<DenteSelect
						ariaLabel="Период аналитики воронки"
						value={period}
						onChange={(val) => {
							const matched = FUNNEL_PERIOD_OPTIONS.find((opt) => opt.id === val);
							if (matched) onSelectPeriod(matched.id);
						}}
						options={FUNNEL_PERIOD_OPTIONS.map((opt) => ({
							value: opt.id,
							label: opt.label,
						}))}
					/>
				</div>
				<div className="hidden sm:block">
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
		</div>
	);
}
