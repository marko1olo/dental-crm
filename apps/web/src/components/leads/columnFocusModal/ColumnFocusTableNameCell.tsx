/**
 * DENTE Dental CRM — Column Focus Table Name Cell
 * Mandate 8b (<= 120 lines)
 */

import { Edit2, UserCheck } from "lucide-react";
import React from "react";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import type { Lead } from "../../../store/leadsStore";
import { usePatientStore } from "../../../store/patientStore";
import { DenteButton } from "../../ui/DenteButton";

interface ColumnFocusTableNameCellProps {
	lead: Lead;
	onEditLead: (lead: Lead) => void;
	onClose: () => void;
}

export const ColumnFocusTableNameCell: React.FC<
	ColumnFocusTableNameCellProps
> = ({ lead, onEditLead, onClose }) => {
	const handleOpenPatient = () => {
		if (!lead.existingPatient) return;
		usePatientStore.getState().setSelectedPatientId(lead.existingPatient.id);
		useAppStore.getState().setCurrentView("patients");
		navigateClinicHash({ view: "patients", patientId: lead.existingPatient.id, preserveParams: true });
		onClose();
	};

	return (
		<div className="flex items-center gap-1.5 min-w-0">
			<span className="expanded-focus-table-name" title={lead.name}>
				{lead.name}
			</span>
			{lead.existingPatient && (
				<span
					className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--primary)]/40 shrink-0 cursor-pointer"
					onClick={(e) => {
						e.stopPropagation();
						handleOpenPatient();
					}}
					title={`Постоянный пациент: ${lead.existingPatient.fullName}`}
					data-testid={`expanded-table-patient-badge-${lead.id}`}
				>
					<UserCheck size={10} />
					<span className="truncate max-w-[85px]">
						{lead.existingPatient.fullName}
					</span>
				</span>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					onEditLead(lead);
				}}
				className="!w-6 !h-6 !min-h-0 !min-w-0 !px-0 text-[var(--muted)] hover:text-[var(--primary-text)]"
				title="Редактировать"
				aria-label="Редактировать обращение"
				leftIcon={<Edit2 className="w-3 h-3 shrink-0 text-current" />}
			/>
		</div>
	);
};
