/**
 * DENTE Dental CRM — Leads Kanban Column Header
 * Stage Icon, Label, Counter, Revenue, SLA Breach Pulse & Expand Button
 * Mandate 8b (<= 120 lines)
 */

import { AlertTriangle, Maximize2 } from "lucide-react";
import React from "react";
import { rublesToKopecks } from "@dental/shared";
import type { LeadStatus } from "../../../store/leadsStore";
import type { ColumnConfig } from "../leadsKanbanConstants";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import { DenteMoney } from "../../ui/DenteMoney";

interface LeadKanbanColumnHeaderProps {
	column: ColumnConfig;
	count: number;
	revenue?: number;
	revenueKopecks?: number;
	breachedCount: number;
	onExpandColumn: (id: LeadStatus) => void;
}

export const LeadKanbanColumnHeader: React.FC<LeadKanbanColumnHeaderProps> = ({
	column: col,
	count,
	revenue = 0,
	revenueKopecks,
	breachedCount,
	onExpandColumn,
}) => {
	const totalKopecks =
		revenueKopecks !== undefined
			? revenueKopecks
			: revenue > 0
				? rublesToKopecks(revenue)
				: 0;

	return (
		<div className="leads-kanban-column-header">
			<div className="leads-kanban-column-title-row">
				<div className="flex items-center gap-2 min-w-0">
					<span
						className="w-2 h-2 rounded-full shrink-0"
						style={{ backgroundColor: col.color }}
						aria-hidden="true"
					/>
					<h3 className="leads-kanban-column-title" title={col.label}>
						{col.label}
					</h3>
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					<span className="leads-kanban-column-count">{count}</span>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onExpandColumn(col.id)}
						className="leads-kanban-column-expand-btn"
						title={`Распахнуть этап «${col.label}»`}
						aria-label={`Распахнуть этап ${col.label}`}
						data-testid={`expand-column-${col.id}`}
						leftIcon={<Maximize2 className="w-3.5 h-3.5 shrink-0 text-current" />}
					/>
				</div>
			</div>
			<div
				className="flex items-center justify-between gap-1.5"
				style={{ marginTop: totalKopecks > 0 || breachedCount > 0 ? 4 : 0 }}
			>
				{totalKopecks > 0 ? (
					<DenteMoney kopecks={totalKopecks} size="xs" align="left" />
				) : (
					<div />
				)}
				{breachedCount > 0 && (
					<DenteBadge
						tone="danger"
						icon={<AlertTriangle size={11} className="shrink-0" />}
					>
						SLA: {breachedCount}
					</DenteBadge>
				)}
			</div>
		</div>
	);
};
