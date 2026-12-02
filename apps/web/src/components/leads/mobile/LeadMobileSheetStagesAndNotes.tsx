/**
 * DENTE Dental CRM — Leads Mobile Bottom Sheet Stages & Notes
 * 1-Tap Stage Switcher in Natural Thumb Zone & Curator Notes
 * Mandate 8b (<= 120 lines)
 */

import { Check } from "lucide-react";
import React from "react";
import type { Lead, LeadStatus } from "../../../store/leadsStore";
import { COLUMNS, isLeadInKanbanColumn } from "../leadsKanbanTypes";
import { DenteButton } from "../../ui/DenteButton";

interface LeadMobileSheetStagesAndNotesProps {
	lead: Lead;
	notesText: string;
	setNotesText: (txt: string) => void;
	isSavingNotes: boolean;
	onSaveNotes: () => void;
	onStageClick: (e: React.MouseEvent, status: LeadStatus) => void;
}

export const LeadMobileSheetStagesAndNotes: React.FC<
	LeadMobileSheetStagesAndNotesProps
> = ({
	lead,
	notesText,
	setNotesText,
	isSavingNotes,
	onSaveNotes,
	onStageClick,
}) => {
	return (
		<>
			<div className="rounded-[16px] bg-[var(--paper-soft)] border border-[var(--line)] p-3.5 space-y-2">
				<div className="flex items-center justify-between">
					<span className="text-[12px] font-semibold text-[var(--muted)]">
						Заметки куратора
					</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onSaveNotes}
						aria-busy={isSavingNotes}
						className="hover:!border-[var(--primary)]"
					>
						{isSavingNotes ? "Сохранение..." : "Сохранить"}
					</DenteButton>
				</div>
				<textarea
					rows={3}
					value={notesText}
					onChange={(e) => setNotesText(e.target.value)}
					placeholder="Заметки по пациенту, жалобы, удобное время визита..."
					className="w-full p-2.5 rounded-[10px] bg-[var(--paper)] border border-[var(--line)] text-[13px] text-[var(--ink)] focus:outline-none focus:border-[var(--primary)] resize-y"
				/>
			</div>

			<div className="rounded-[16px] bg-[var(--paper-soft)] border border-[var(--line)] p-3.5 space-y-2.5">
				<div className="text-[12px] font-semibold text-[var(--muted)]">
					Перевести на этап воронки
				</div>
				<div className="grid grid-cols-2 gap-2">
					{COLUMNS.map((col) => {
						const isCurrent = isLeadInKanbanColumn(lead.status, col.id);
						return (
							<DenteButton
								key={col.id}
								variant="secondary"
								size="md"
								onClick={(e) => onStageClick(e, col.id)}
								className={`min-h-[44px] !justify-between rounded-[12px] text-[13px] ${
									isCurrent
										? "!border-[var(--primary)] !text-[var(--primary)] font-bold"
										: ""
								}`}
								data-testid={`stage-switch-btn-${col.id}`}
							>
								<span className="flex items-center gap-2 truncate">
									<span
										className="w-2.5 h-2.5 rounded-full shrink-0"
										style={{ background: col.color }}
									/>
									<span className="truncate">{col.label}</span>
								</span>
								{isCurrent && (
									<Check className="w-4 h-4 shrink-0 text-[var(--primary)]" />
								)}
							</DenteButton>
						);
					})}
				</div>
			</div>
		</>
	);
};
