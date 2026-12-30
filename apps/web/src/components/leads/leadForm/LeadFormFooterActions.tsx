/**
 * DENTE Dental CRM — Lead Form Modal Footer Actions
 * Mandate 8b (<= 120 lines)
 */

import { Trash2, UserCheck, UserPlus } from "lucide-react";
import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { DenteButton } from "../../ui/DenteButton";

interface LeadFormFooterActionsProps {
	formId?: string | undefined;
	isNew: boolean;
	editingLeadId: string | null;
	currentLead: Lead | null;
	isDeleting: boolean;
	creatingPatientLeadId: string | null;
	onOpenPatient: (patientId: string) => void;
	onCreatePatient: (lead: Lead) => void;
	onDelete: () => void;
}

export const LeadFormFooterActions: React.FC<LeadFormFooterActionsProps> = ({
	formId,
	isNew,
	editingLeadId,
	currentLead,
	isDeleting,
	creatingPatientLeadId,
	onOpenPatient,
	onCreatePatient,
	onDelete,
}) => {
	const existingPatient = currentLead?.existingPatient;

	return (
		<div className="flex gap-2.5 w-full items-stretch flex-wrap">
			<DenteButton
				type="submit"
				form={formId}
				variant="primary"
				size="md"
				aria-busy={isDeleting}
				className="flex-1"
			>
				Сохранить
			</DenteButton>

			{!isNew && currentLead ? (
				existingPatient ? (
					<DenteButton
						variant="secondary"
						size="md"
						data-testid="open-patient-modal-btn"
						aria-busy={isDeleting}
						onClick={() => onOpenPatient(existingPatient.id)}
						leftIcon={<UserCheck className="w-4 h-4 text-[var(--primary-text)]" />}
						title={`Открыть карту постоянного пациента ${existingPatient.fullName}`}
					>
						Карточка пациента
					</DenteButton>
				) : (
					<DenteButton
						variant="secondary"
						size="md"
						data-testid="lead-create-patient-modal-btn"
						aria-busy={isDeleting || creatingPatientLeadId === editingLeadId}
						onClick={() => onCreatePatient(currentLead)}
						leftIcon={<UserPlus className="w-4 h-4 text-[var(--primary-text)]" />}
						title="Создать карту пациента из обращения"
					>
						{creatingPatientLeadId === editingLeadId ? "Создаём…" : "Создать пациента"}
					</DenteButton>
				)
			) : null}

			{!isNew && editingLeadId ? (
				<DenteButton
					variant="destructive"
					size="md"
					data-testid="lead-delete-permanent"
					aria-busy={isDeleting}
					onClick={onDelete}
					leftIcon={<Trash2 className="w-4 h-4" />}
					title="Удалить обращение из базы навсегда"
					aria-label="Удалить обращение навсегда"
				>
					{isDeleting ? "Удаляем…" : "Удалить"}
				</DenteButton>
			) : null}
		</div>
	);
};
