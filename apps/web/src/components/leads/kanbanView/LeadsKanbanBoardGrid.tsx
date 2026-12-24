/**
 * DENTE Dental CRM — Leads Kanban Columns Board Grid
 * Mandate 8b (<= 120 lines)
 */

import React, { useMemo } from "react";
import { useLeadsStore, type Lead } from "../../../store/leadsStore";
import { showToast } from "../../GlobalToast";
import { DenteKanbanBoard, type DenteKanbanColumnDef } from "../../ui/DenteKanbanBoard";
import { parseLeadExpectedRevenueKopecks } from "../leadsFunnelHelpers";
import { STAGE_DISPLAY_LABELS } from "../leadsKanbanConstants";
import { getLeadSlaStatus } from "../leadsKanbanSla";
import { type ColumnConfig, isLeadInKanbanColumn } from "../leadsKanbanTypes";
import { LeadCard } from "../LeadCard";
import { LeadKanbanColumnHeader } from "./LeadKanbanColumnHeader";

interface LeadsKanbanBoardGridProps {
	activeColumns: readonly ColumnConfig[];
	filteredLeads: Lead[];
	draggedLeadId: string | null;
	creatingPatientLeadId: string | null;
	borderColor: string;
	cardBg: string;
	onDragOver: (e: React.DragEvent) => void;
	onDrop: (e: React.DragEvent, status: Lead["status"]) => void;
	onExpandColumn: (colId: Lead["status"]) => void;
	onDragStart: (e: React.DragEvent, id: string) => void;
	onEditLead: (lead: Lead) => void;
	onStatusChange: (
		e: React.MouseEvent | React.ChangeEvent<HTMLSelectElement> | undefined,
		leadId: string,
		nextStatus: Lead["status"],
		options?: { reason?: string; dropReason?: string },
	) => void;
	onCreatePatient: (lead: Lead) => void;
	onSchedule: (leadId: string) => void;
	onQuickSchedule: (leadId: string) => void;
	onOpenPatientCard: (patientId: string) => void;
}

export const LeadsKanbanBoardGrid: React.FC<LeadsKanbanBoardGridProps> = ({
	activeColumns,
	filteredLeads,
	draggedLeadId,
	creatingPatientLeadId,
	borderColor,
	cardBg,
	onDragOver,
	onDrop,
	onExpandColumn,
	onDragStart,
	onEditLead,
	onStatusChange,
	onCreatePatient,
	onSchedule,
	onQuickSchedule,
	onOpenPatientCard,
}) => {
	const updateLeadStatus = useLeadsStore((s) => s.updateLeadStatus);

	const boardColumns: DenteKanbanColumnDef<Lead["status"]>[] = useMemo(
		() =>
			activeColumns.map((col) => {
				const colLeads = filteredLeads.filter((l) =>
					isLeadInKanbanColumn(l.status, col.id, activeColumns),
				);
				return {
					id: col.id,
					title: col.label,
					shortTitle: col.label,
					accentColor: col.color,
					slaBreachedCount: colLeads.filter((l) => getLeadSlaStatus(l).isBreached).length,
				};
			}),
		[activeColumns, filteredLeads],
	);

	const itemsByStage = useMemo(() => {
		const grouped: Record<Lead["status"], Lead[]> = {
			new: [],
			contacted: [],
			consult_booked: [],
			showed_up: [],
			no_answer: [],
			trash: [],
			converted: [],
		};
		for (const col of activeColumns) {
			grouped[col.id] = filteredLeads.filter((l) =>
				isLeadInKanbanColumn(l.status, col.id, activeColumns),
			);
		}
		return grouped;
	}, [activeColumns, filteredLeads]);

	const handleMoveItem = async (
		leadId: string,
		_fromStage: Lead["status"],
		targetStage: Lead["status"],
	) => {
		try {
			const options = targetStage === "trash" ? { dropReason: "Отказ / Неактуально" } : undefined;
			await updateLeadStatus(leadId, targetStage, options);
			showToast(
				`Обращение переведено в ${STAGE_DISPLAY_LABELS[targetStage] || targetStage}.`,
				"success",
			);
		} catch (err: unknown) {
			const text =
				err instanceof Error && err.message.trim()
					? err.message
					: "Статус обращения не изменён.";
			showToast(text, "error");
		}
	};

	return (
		<DenteKanbanBoard<Lead["status"], Lead>
			columns={boardColumns}
			itemsByStage={itemsByStage}
			getItemId={(lead) => lead.id}
			getItemAmountKopecks={(lead) => parseLeadExpectedRevenueKopecks(lead.expectedRevenue, lead.id) ?? 0}
			draggedItemId={draggedLeadId}
			emptyColumnText="Перетащите сюда"
			desktopMinColumnWidthPx={activeColumns.length <= 4 ? 240 : 220}
			testId="leads-kanban-board"
			className="mt-3.5"
			onMoveItem={handleMoveItem}
			onDragOverColumn={(e) => onDragOver(e)}
			onDropColumn={(e, stageId) => onDrop(e, stageId)}
			renderColumnHeader={({ column, count, totalKopecks }) => {
				const rawCol = activeColumns.find((c) => c.id === column.id) ?? activeColumns[0];
				if (!rawCol) return null;
				return (
					<div className="p-3 pb-1" data-testid={`leads-kanban-column-${column.id}`}>
						<LeadKanbanColumnHeader
							column={rawCol}
							count={count}
							revenueKopecks={totalKopecks}
							breachedCount={column.slaBreachedCount ?? 0}
							onExpandColumn={onExpandColumn}
						/>
					</div>
				);
			}}
			renderCard={(lead) => (
				<LeadCard
					lead={lead}
					isDragged={draggedLeadId === lead.id}
					creatingPatientLeadId={creatingPatientLeadId}
					borderColor={borderColor}
					cardBg={cardBg}
					onDragStart={onDragStart}
					onEdit={onEditLead}
					onStatusChange={onStatusChange}
					onCreatePatient={onCreatePatient}
					onSchedule={onSchedule}
					onQuickSchedule={onQuickSchedule}
					onOpenPatientCard={onOpenPatientCard}
				/>
			)}
		/>
	);
};
