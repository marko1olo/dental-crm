import type { Appointment, Patient } from "@dental/shared";
import { Check, CreditCard, Stethoscope } from "lucide-react";
import React from "react";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { isAppointmentInChair } from "../appointmentCardHelpers";
import { SCHEDULE_CARD_ICON_CONTROL_CLASS } from "../appointmentCardModules/AppointmentCardChips";

export interface GridAppointmentInChairActionsProps {
	appointment: Appointment;
	pName: string;
	patObj?: Patient | null | undefined;
	onQuickStatusChange: (id: string, status: Appointment["status"]) => void;
}

export function GridAppointmentInChairActions({
	appointment: a,
	pName,
	patObj,
	onQuickStatusChange,
}: GridAppointmentInChairActionsProps) {
	const handleOpenVisit = (e: React.MouseEvent) => {
		e.stopPropagation();
		const pid = a.patientId || patObj?.id;
		if (pid) {
			usePatientStore.getState().setSelectedPatientId(pid);
		}
		navigateClinicHash({
			view: "visit",
			...(pid ? { patientId: pid } : {}),
			preserveParams: true,
		});
		useAppStore.getState().setCurrentView("visit");
		showToast(`Открыта карта приёма: ${pName}`, "info");
	};

	const handleComplete = (e: React.MouseEvent) => {
		e.stopPropagation();
		onQuickStatusChange(a.id, "completed");
		showToast(`Приём ${pName} завершён — направлен на кассу`, "success");
	};

	const handleOpenFinance = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (patObj?.id) {
			usePatientStore.getState().setSelectedPatientId(patObj.id);
		}
		useAppStore.getState().setCurrentView("finance");
		showToast(`Касса: оплата визита ${pName}`, "info");
	};

	return (
		<>
			{isAppointmentInChair(a.status) && (
				<>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleOpenVisit}
						className={`${SCHEDULE_CARD_ICON_CONTROL_CLASS} bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)]/40`}
						title="Открыть карту приёма пациента у кресла"
						aria-label="Приём"
						data-testid={`dente-quick-open-visit-${a.id}`}
						leftIcon={<Stethoscope />}
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleComplete}
						className={SCHEDULE_CARD_ICON_CONTROL_CLASS}
						title="Завершить приём у кресла и отправить на оплату"
						aria-label="Завершить"
						data-testid={`dente-quick-complete-${a.id}`}
						leftIcon={<Check />}
					/>
				</>
			)}
			{a.status === "completed" && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleOpenFinance}
					className={SCHEDULE_CARD_ICON_CONTROL_CLASS}
					title="Перейти к оплате на кассе"
					aria-label="Касса"
					data-testid={`dente-quick-pay-${a.id}`}
					leftIcon={<CreditCard />}
				/>
			)}
		</>
	);
}
