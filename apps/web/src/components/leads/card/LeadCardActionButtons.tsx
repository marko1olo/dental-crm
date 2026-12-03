/**
 * DENTE Dental CRM — Lead Card Primary & Secondary Action Buttons
 * Mandate 8n (Anti-Landfill & Solo Doctor Autonomy), Mandate 8b (<= 120 lines)
 */

import { Calendar, UserCheck, UserPlus, Zap } from "lucide-react";
import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { DenteButton } from "../../ui/DenteButton";

interface LeadCardActionButtonsProps {
	lead: Lead;
	creatingPatientLeadId: string | null;
	onSchedule: (leadId: string) => void;
	onQuickSchedule?: ((leadId: string) => Promise<void> | void) | undefined;
	onCreatePatient: (lead: Lead) => Promise<void> | void;
	onOpenPatient: (e: React.MouseEvent, patientId: string) => void;
}

export const LeadCardActionButtons: React.FC<LeadCardActionButtonsProps> = ({
	lead,
	creatingPatientLeadId,
	onSchedule,
	onQuickSchedule,
	onCreatePatient,
	onOpenPatient,
}) => {
	const existingPatient = lead.existingPatient;

	return (
		<div
			className="flex flex-col gap-1.5 mt-2"
			onClick={(e) => e.stopPropagation()}
		>
			{/* Действие 1: Записать в сетку расписания (Secondary Outline/Accent CTA) */}
			{lead.status !== "trash" && (
				<div className="flex items-center gap-1.5 w-full">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={(e) => {
							e.stopPropagation();
							onSchedule(lead.id);
						}}
						leftIcon={<Calendar className="w-3.5 h-3.5" />}
						className="flex-1 !border-[var(--primary)]/30 !bg-[var(--primary)]/10 !text-[var(--primary)] hover:!bg-[var(--primary)]/20 font-bold"
						data-testid={`schedule-lead-btn-${lead.id}`}
						title="Выбрать слот в расписании и записать пациента"
					>
						<span className="truncate">Записать на приём</span>
					</DenteButton>
					{onQuickSchedule && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={(e) => {
								e.stopPropagation();
								void onQuickSchedule(lead.id);
							}}
							className="!w-8 !min-w-[32px] !px-0 !text-[var(--primary)] hover:!border-[var(--primary)] hover:!bg-[var(--primary-soft)] shrink-0"
							data-testid={`quick-schedule-lead-btn-${lead.id}`}
							title="Запись на завтра в 10:00"
							aria-label="Записать на приём на завтра"
						>
							<Zap className="w-3.5 h-3.5 fill-current" />
						</DenteButton>
					)}
				</div>
			)}

			{/* Действие 2: Создать амбулаторную карту пациента или открыть существующую (Secondary CTA) */}
			{existingPatient ? (
				<DenteButton
					variant="secondary"
					size="sm"
					fullWidth
					onClick={(e) => onOpenPatient(e, existingPatient.id)}
					leftIcon={<UserCheck className="w-3.5 h-3.5 text-[var(--primary)]" />}
					className="font-bold hover:!border-[var(--primary)]"
					data-testid={`open-patient-btn-${lead.id}`}
					title={`Открыть карту постоянного пациента ${existingPatient.fullName}`}
				>
					<span className="truncate">Карточка пациента</span>
				</DenteButton>
			) : (
				<DenteButton
					variant="secondary"
					size="sm"
					fullWidth
					onClick={(e) => {
						e.stopPropagation();
						void onCreatePatient(lead);
					}}
					aria-busy={creatingPatientLeadId === lead.id}
					leftIcon={<UserPlus className="w-3.5 h-3.5 text-[var(--primary)]" />}
					className="font-bold hover:!border-[var(--primary)]"
					data-testid={`create-patient-btn-${lead.id}`}
					title="Создать карту пациента из обращения"
				>
					<span className="truncate">
						{creatingPatientLeadId === lead.id
							? "Создаём карту…"
							: "Создать карту пациента"}
					</span>
				</DenteButton>
			)}
		</div>
	);
};
