import React from "react";
import { Stethoscope, UserCheck } from "lucide-react";
import { playIntercomChime } from "../../../lib/intercomSound";
import { DenteButton } from "../../ui";
import type { AppointmentCardPrimaryActionsProps } from "./types";
import { handleStartTreatmentAndOpenVisit } from "./visitSyncHelper";

export function PlannedConfirmedActions({
	appointment,
	isQuickStatusUpdating,
	appointmentPatient,
	onOpenVisit,
	handleQuickStatusChange,
}: AppointmentCardPrimaryActionsProps) {
	return (
		<div className="flex items-center gap-1.5 shrink-0" data-testid="card-primary-actions">
			<DenteButton
				variant="secondary"
				size="sm"
				loading={isQuickStatusUpdating}
				onClick={(e) => {
					e.stopPropagation();
					if (isQuickStatusUpdating) return;
					playIntercomChime("urgent");
					void handleQuickStatusChange("arrived");
				}}
				title="Отметить прибытие пациента в клинику (Клавиша 1)"
				data-testid="appointment-action-arrived-btn"
				leftIcon={<UserCheck />}
			>
				Прибыл
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				clinicalAutonomy
				loading={isQuickStatusUpdating}
				onClick={(e) => {
					e.stopPropagation();
					if (isQuickStatusUpdating) return;
					void handleStartTreatmentAndOpenVisit(appointment, appointmentPatient, handleQuickStatusChange, onOpenVisit);
				}}
				className="border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary-text)]"
				title="Начать приём в кресле (Клавиша 2)"
				data-testid="appointment-action-in-treatment-btn"
				leftIcon={<Stethoscope />}
			>
				Начать приём
			</DenteButton>
		</div>
	);
}
