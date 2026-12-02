/**
 * DENTE Dental CRM — Leads Kanban Toolbar Left Island
 * Title, Counter Badge, Funnel/All Segmented Bar
 * Mandate 8b (<= 120 lines)
 */

import React from "react";
import { DenteSegmented } from "../../ui/DenteSegmented";

interface LeadsKanbanToolbarLeftProps {
	totalLeadsCount?: number | undefined;
	viewMode: "funnel" | "all";
	setViewMode: (mode: "funnel" | "all") => void;
	secondaryLeadsCount: number;
}

export const LeadsKanbanToolbarLeft: React.FC<LeadsKanbanToolbarLeftProps> = ({
	totalLeadsCount,
	viewMode,
	setViewMode,
	secondaryLeadsCount,
}) => {
	return (
		<div className="leads-toolbar-left flex items-center gap-2.5">
			<h2 className="m-0 text-base font-bold text-[var(--ink)] flex items-center gap-2 whitespace-nowrap">
				<span>Воронка обращений</span>
				{totalLeadsCount !== undefined && (
					<span
						className="leads-header-count-badge"
						title="Всего обращений в базе"
					>
						{totalLeadsCount}
					</span>
				)}
			</h2>

			<DenteSegmented
				size="sm"
				ariaLabel="Выбор отображения этапов воронки"
				value={viewMode}
				onChange={setViewMode}
				className="leads-viewmode-segmented h-8 rounded-lg"
				options={[
					{
						value: "funnel",
						label: "Воронка (4)",
						testId: "leads-viewmode-funnel-btn",
					},
					{
						value: "all",
						label: "Все этапы (6)",
						count: secondaryLeadsCount > 0 ? secondaryLeadsCount : undefined,
						testId: "leads-viewmode-all-btn",
					},
				]}
			/>
		</div>
	);
};
