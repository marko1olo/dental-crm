/**
 * DENTE Dental CRM — Column Focus Spreadsheet Table Row Actions
 * Mandate 8b (<= 120 lines)
 */

import { ArrowRight, Calendar, UserCheck, UserPlus } from "lucide-react";
import React from "react";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import type { Lead } from "../../../store/leadsStore";
import { usePatientStore } from "../../../store/patientStore";
import { DenteButton } from "../../ui/DenteButton";

interface ColumnFocusTableRowActionsProps {
	lead: Lead;
	nextStageInfo?: { status: Lead["status"]; label: string } | null | undefined;
	onStatusChange: (leadId: string, status: Lead["status"]) => void;
	onScheduleLead: (id: string) => void;
	onCreatePatient: (lead: Lead) => void;
	onClose: () => void;
}

export const ColumnFocusTableRowActions: React.FC<
	ColumnFocusTableRowActionsProps
> = ({
	lead,
	nextStageInfo,
	onStatusChange,
	onScheduleLead,
	onCreatePatient,
	onClose,
}) => {
	const handleOpenPatient = () => {
		if (!lead.existingPatient) return;
		usePatientStore.getState().setSelectedPatientId(lead.existingPatient.id);
		useAppStore.getState().setCurrentView("patients");
		navigateClinicHash({ view: "patients", patientId: lead.existingPatient.id, preserveParams: true });
		onClose();
	};

	return (
		<div
			className="flex items-center justify-end gap-1"
			onClick={(e) => e.stopPropagation()}
		>
			{nextStageInfo && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onStatusChange(lead.id, nextStageInfo.status)}
					className="expanded-focus-table-action-btn !w-7 !h-7 !min-h-0 !px-0"
					title={`В ${nextStageInfo.label}`}
					aria-label={`Перевести в ${nextStageInfo.label}`}
					leftIcon={<ArrowRight className="w-3.5 h-3.5 shrink-0 text-current" />}
				/>
			)}
			{lead.status !== "trash" && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onScheduleLead(lead.id)}
					className="expanded-focus-table-action-btn !w-7 !h-7 !min-h-0 !px-0"
					title="Записать на приём"
					aria-label="Записать на приём"
					leftIcon={<Calendar className="w-3.5 h-3.5 shrink-0 text-current" />}
				/>
			)}
			{lead.existingPatient ? (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleOpenPatient}
					className="expanded-focus-table-action-btn !w-7 !h-7 !min-h-0 !px-0"
					title={`Открыть карту: ${lead.existingPatient.fullName}`}
					aria-label={`Открыть карту: ${lead.existingPatient.fullName}`}
					data-testid={`expanded-table-open-patient-btn-${lead.id}`}
					leftIcon={<UserCheck className="w-3.5 h-3.5 shrink-0 text-current" />}
				/>
			) : (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => void onCreatePatient(lead)}
					className="expanded-focus-table-action-btn !w-7 !h-7 !min-h-0 !px-0"
					title="Создать карту пациента"
					aria-label="Создать карту пациента"
					data-testid={`expanded-table-create-patient-btn-${lead.id}`}
					leftIcon={<UserPlus className="w-3.5 h-3.5 shrink-0 text-current" />}
				/>
			)}
		</div>
	);
};
