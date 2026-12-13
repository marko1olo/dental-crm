import React from "react";
import { CreditCard, RotateCcw } from "lucide-react";
import { usePatientStore } from "../../../store/patientStore";
import { DenteButton } from "../../ui";
import type { AppointmentCardPrimaryActionsProps } from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export function CompletedActions({
	appointment,
	appointmentPatient,
	appointmentPatientName,
	repeatAppointment,
}: AppointmentCardPrimaryActionsProps) {
	return (
		<div className="flex items-center gap-1.5 shrink-0" data-testid="card-primary-actions">
			<DenteButton
				variant="secondary"
				size="sm"
				clinicalAutonomy
				onClick={(e) => {
					e.stopPropagation();
					const pid = appointmentPatient?.id || appointment.patientId;
					if (pid) usePatientStore.getState().setSelectedPatientId(pid);
					emitClinicEvent("cashbox:open", {
						mode: "checkout",
						patientId: pid,
						patientName: appointmentPatientName,
					});
				}}
				className="bg-[var(--good-soft)] text-[var(--good-fg)] border-[var(--good)]/40"
				title="Принять оплату"
				data-testid="appointment-action-billing-btn"
				leftIcon={<CreditCard />}
			>
				Оплата
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					repeatAppointment?.(appointment);
				}}
				title="Повторить запись (Клавиша R)"
				data-testid="appointment-action-repeat-btn"
				leftIcon={<RotateCcw />}
			>
				Повторить
			</DenteButton>
		</div>
	);
}
