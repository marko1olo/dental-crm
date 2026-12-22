import type { Appointment } from "@dental/shared";
import { Edit3, FileText, User } from "lucide-react";
import React from "react";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import { useAppStore } from "../../../../store/appStore";
import { usePatientStore } from "../../../../store/patientStore";
import { showToast } from "../../../GlobalToast";
import { DenteButton } from "../../../ui";

export interface ScheduleMobileSheetActionsProps {
	selectedMobileAppt: Appointment;
	mPatName: string;
	onAppointmentClick: (appointment: Appointment) => void;
	onQuickStatusChange?:
		| ((appointmentId: string, status: Appointment["status"]) => void)
		| undefined;
	onClose: () => void;
}

export const ScheduleMobileSheetActions: React.FC<
	ScheduleMobileSheetActionsProps
> = ({
	selectedMobileAppt,
	mPatName,
	onAppointmentClick,
	onQuickStatusChange,
	onClose,
}) => {
	const handleOpenVisitCard = () => {
		onClose();
		if (selectedMobileAppt.patientId) {
			usePatientStore
				.getState()
				.setSelectedPatientId(selectedMobileAppt.patientId);
		}
		if (
			selectedMobileAppt.status !== "in_treatment" &&
			selectedMobileAppt.status !== "completed"
		) {
			if (onQuickStatusChange) {
				onQuickStatusChange(selectedMobileAppt.id, "in_treatment");
			}
		}
		useAppStore.getState().setCurrentView("visit");
		navigateClinicHash({
			view: "visit",
			patientId: selectedMobileAppt.patientId ?? undefined,
			visitId: selectedMobileAppt.id ?? undefined,
			preserveParams: true,
		});
		showToast(`Открыта карта приёма: ${mPatName}`, "info");
	};

	const handleEditAppointment = () => {
		onClose();
		onAppointmentClick(selectedMobileAppt);
	};

	const isInChair = selectedMobileAppt.status === "in_treatment";

	return (
		<div className="pt-3 space-y-2">
			<DenteButton
				variant="primary"
				size="lg"
				fullWidth
				clinicalAutonomy
				className="min-h-[48px]"
				onClick={handleOpenVisitCard}
				data-testid={`mobile-sheet-open-visit-${selectedMobileAppt.id}`}
				title="Открыть карту приёма пациента в Дневнике/ЭМК"
				leftIcon={isInChair ? <FileText /> : <User />}
			>
				{isInChair ? "Открыть карту приёма" : "Начать приём в кресле"}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				fullWidth
				className="min-h-[44px]"
				onClick={handleEditAppointment}
				data-testid={`mobile-sheet-edit-appt-${selectedMobileAppt.id}`}
				title="Редактировать параметры визита в расписании"
				leftIcon={<Edit3 />}
			>
				Изменить запись в расписании
			</DenteButton>
		</div>
	);
};
