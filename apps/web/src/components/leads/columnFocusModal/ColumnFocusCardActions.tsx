/**
 * DENTE Dental CRM — Column Focus Card Actions Row
 * Mandate 8b (<= 120 lines)
 */

import { ArrowRight, Calendar, UserCheck, UserPlus } from "lucide-react";
import React from "react";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import type { Lead } from "../../../store/leadsStore";
import { usePatientStore } from "../../../store/patientStore";
import { DenteButton } from "../../ui/DenteButton";

interface ColumnFocusCardActionsProps {
	lead: Lead;
	nextStageInfo?: { status: Lead["status"]; label: string } | null | undefined;
	onStatusChange: (leadId: string, status: Lead["status"]) => void;
	onScheduleLead: (id: string) => void;
	onCreatePatient: (lead: Lead) => void;
	onClose: () => void;
}

export const ColumnFocusCardActions: React.FC<ColumnFocusCardActionsProps> = ({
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
			className="expanded-focus-card-actions-row"
			onClick={(e) => e.stopPropagation()}
		>
			{nextStageInfo && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onStatusChange(lead.id, nextStageInfo.status)}
					rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
					className="expanded-focus-action-btn expanded-focus-action-btn--advance"
					title={`Перевести в ${nextStageInfo.label}`}
				>
					{nextStageInfo.label}
				</DenteButton>
			)}

			{lead.status !== "trash" && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onScheduleLead(lead.id)}
					leftIcon={<Calendar className="w-3.5 h-3.5" />}
					className="expanded-focus-action-btn expanded-focus-action-btn--schedule"
					title="Записать в расписание"
				>
					Записать
				</DenteButton>
			)}

			{lead.existingPatient ? (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleOpenPatient}
					leftIcon={<UserCheck className="w-3.5 h-3.5" />}
					className="expanded-focus-action-btn expanded-focus-action-btn--patient"
					title={`Открыть карту постоянного пациента: ${lead.existingPatient.fullName}`}
					data-testid={`expanded-open-patient-btn-${lead.id}`}
				>
					Карта
				</DenteButton>
			) : (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => void onCreatePatient(lead)}
					leftIcon={<UserPlus className="w-3.5 h-3.5" />}
					className="expanded-focus-action-btn expanded-focus-action-btn--patient"
					title="Создать карту пациента"
					data-testid={`expanded-create-patient-btn-${lead.id}`}
				>
					В пациенты
				</DenteButton>
			)}
		</div>
	);
};
