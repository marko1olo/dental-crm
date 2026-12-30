import React from "react";
import { CheckCircle2, Clock, FileText, Stethoscope } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import type { AppointmentCardPrimaryActionsProps } from "./types";
import { handleStartTreatmentAndOpenVisit } from "./visitSyncHelper";

export function ArrivedInTreatmentActions({
	appointment,
	displayStatus,
	isQuickStatusUpdating,
	appointmentPatient,
	appointmentPatientName,
	onOpenVisit,
	handleQuickStatusChange,
	handleShiftAppointmentTime,
}: AppointmentCardPrimaryActionsProps) {
	if (displayStatus === "arrived") {
		return (
			<div className="flex items-center gap-1.5 shrink-0" data-testid="card-primary-actions">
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
					title="Пациент в кресле (Клавиша 2)"
					data-testid="appointment-action-in-treatment-btn"
					leftIcon={<Stethoscope />}
				>
					В кресло
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					loading={isQuickStatusUpdating}
					onClick={(e) => {
						e.stopPropagation();
						if (isQuickStatusUpdating) return;
						void handleShiftAppointmentTime(15);
					}}
					title="Сдвинуть запись на +15 минут при опоздании"
					data-testid="appointment-action-delay-btn"
					leftIcon={<Clock />}
				>
					+15 мин
				</DenteButton>
			</div>
		);
	}

	return (
		<div className="flex items-center gap-1.5 shrink-0" data-testid="card-primary-actions">
			<DenteButton
				variant="secondary"
				size="sm"
				clinicalAutonomy
				loading={isQuickStatusUpdating}
				onClick={(e) => {
					e.stopPropagation();
					if (isQuickStatusUpdating) return;
					void handleQuickStatusChange("completed");
				}}
				className="border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary-text)]"
				title="Завершить приём (Клавиша 3)"
				data-testid="appointment-action-complete-btn"
				leftIcon={<CheckCircle2 />}
			>
				Завершить
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					const pid = appointmentPatient?.id || appointment.patientId;
					if (pid) usePatientStore.getState().setSelectedPatientId(pid);
					navigateClinicHash({
						view: "visit",
						...(pid ? { patientId: pid } : {}),
						preserveParams: true,
					});
					if (onOpenVisit) onOpenVisit();
					else useAppStore.getState().setCurrentView("visit");
					showToast(`Открыта карта визита: ${appointmentPatientName}`, "info");
				}}
				title="Открыть дневник приёма"
				data-testid="appointment-action-open-visit-btn"
				leftIcon={<FileText />}
			>
				Медкарта
			</DenteButton>
		</div>
	);
}
