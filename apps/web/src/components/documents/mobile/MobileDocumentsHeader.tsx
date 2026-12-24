import React from "react";
import type { Patient } from "@dental/shared";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";

interface MobileDocumentsHeaderProps {
	totalCount: number;
	activePatient?: Patient | null | undefined;
	onDirectPrintPrimaryIntake?: (() => void) | undefined;
	triggerTactile: () => void;
}

export function MobileDocumentsHeader({
	totalCount,
	activePatient,
}: MobileDocumentsHeaderProps) {
	return (
		<div className="px-4 pt-0.5 flex items-center justify-between gap-2">
			<h2 className="text-[18px] font-bold text-[var(--ink)] tracking-tight flex items-center gap-1.5 m-0 shrink-0">
				<span>Документы</span>
				<span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line-subtle)] tabular-nums">
					{totalCount}
				</span>
			</h2>
			<div className="flex items-center gap-2 min-w-0">
				<div
					className="text-xs text-[var(--ink-muted)] truncate min-w-0 text-right"
					title={activePatient ? activePatient.fullName : "Все пациенты клиники"}
				>
					{activePatient ? activePatient.fullName : "Все пациенты клиники"}
				</div>
				<CopilotContextActionButton
					variant="secondary"
					size="sm"
					label="Подобрать бланки"
					iconOnlyOnMobile
					title="Спросить ассистента по документам перед приёмом"
					prompt={
						activePatient?.fullName
							? `Подскажи, какие документы нужно оформить и подписать пациенту ${activePatient.fullName} перед приёмом.`
							: "Подскажи, какие документы нужно оформить и подписать пациенту перед приёмом."
					}
					sourceView="documents"
					focusedEntity={{
						kind: "document",
						id: activePatient?.id ?? null,
						label: activePatient?.fullName ? `Документы: ${activePatient.fullName}` : "Документы",
						summary: `Документов в списке: ${totalCount}`,
					}}
					data-testid="mobile-documents-ask-copilot-btn"
				/>
			</div>
		</div>
	);
}
