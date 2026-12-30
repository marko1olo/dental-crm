import type { Appointment, Patient } from "@dental/shared";
import { CalendarCheck, Stethoscope, UserCheck } from "lucide-react";
import React from "react";
import { playIntercomChime } from "../../../lib/intercomSound";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { SCHEDULE_CARD_ICON_CONTROL_CLASS } from "../appointmentCardModules/AppointmentCardChips";

export interface GridAppointmentPlannedActionsProps {
	appointment: Appointment;
	pName: string;
	patObj?: Patient | null | undefined;
	onQuickStatusChange: (id: string, status: Appointment["status"]) => void;
}

export function GridAppointmentPlannedActions({
	appointment: a,
	pName,
	patObj,
	onQuickStatusChange,
}: GridAppointmentPlannedActionsProps) {
	const handleArrived = (e: React.MouseEvent) => {
		e.stopPropagation();
		onQuickStatusChange(a.id, "arrived");
		playIntercomChime("urgent");
		showToast(`Пациент ${pName} прибыл в холл клиники`, "info");
	};

	const handleStartTreatment = (e: React.MouseEvent) => {
		e.stopPropagation();
		onQuickStatusChange(a.id, "in_treatment");
		playIntercomChime("normal");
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
		showToast(`Пациент ${pName} в кресле: открыта медкарта`, "info");
	};

	const handleInviteToChair = (e: React.MouseEvent) => {
		e.stopPropagation();
		onQuickStatusChange(a.id, "in_treatment");
		playIntercomChime("normal");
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
		showToast(`Пациент ${pName} приглашен в кресло: открыта медкарта`, "info");
	};

	const rawStatus: string = a.status;

	return (
		<>
			{(rawStatus === "planned" || rawStatus === "confirmed") && (
				<>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleArrived}
						className={SCHEDULE_CARD_ICON_CONTROL_CLASS}
						title="Пациент пришёл — перевести «В холл» и подать сигнал в интерком"
						aria-label="Прибыл"
						data-testid={`dente-quick-arrived-${a.id}`}
						leftIcon={<UserCheck />}
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleStartTreatment}
						className={`${SCHEDULE_CARD_ICON_CONTROL_CLASS} text-[var(--primary-text)] border-[var(--primary)]/40`}
						title="Начать приём у кресла"
						aria-label="Приём"
						data-testid={`dente-quick-start-treatment-${a.id}`}
						leftIcon={<Stethoscope />}
					/>
				</>
			)}
			{(rawStatus === "arrived" ||
				rawStatus === "in_clinic" ||
				rawStatus === "waiting") && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleInviteToChair}
					className={`${SCHEDULE_CARD_ICON_CONTROL_CLASS} text-[var(--primary-text)] border-[var(--primary)]/40`}
					title="Пригласить в кабинет — перевести в статус «В кресле» и начать приём"
					aria-label="В кресло"
					data-testid={`dente-quick-in-chair-${a.id}`}
					leftIcon={<CalendarCheck />}
				/>
			)}
		</>
	);
}
