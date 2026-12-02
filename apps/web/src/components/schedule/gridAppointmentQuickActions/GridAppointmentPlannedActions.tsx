import type { Appointment, Patient } from "@dental/shared";
import { CalendarCheck, Stethoscope, UserCheck } from "lucide-react";
import React from "react";
import { playIntercomChime } from "../../../lib/intercomSound";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";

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
		if (typeof window !== "undefined") {
			window.location.hash = "#visit";
		}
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
		if (typeof window !== "undefined") {
			window.location.hash = "#visit";
		}
		useAppStore.getState().setCurrentView("visit");
		showToast(`Пациент ${pName} приглашен в кресло: открыта медкарта`, "info");
	};

	const rawStatus: string = a.status;

	return (
		<>
			{(rawStatus === "planned" || rawStatus === "confirmed") && (
				<>
					<button
						type="button"
						onClick={handleArrived}
						className="icon-button secondary-button h-7 w-7 min-h-[28px] min-w-[28px] p-0 rounded-md text-xs font-semibold bg-[var(--paper-soft)] hover:bg-[var(--line)]/50 text-[var(--ink)] border border-[var(--line)] transition-all flex items-center justify-center cursor-pointer active:scale-95 shadow-2xs shrink-0"
						title="Пациент пришёл — перевести «В холл» и подать сигнал в интерком"
						data-testid={`dente-quick-arrived-${a.id}`}
					>
						<UserCheck size={14} className="shrink-0 text-[var(--primary)]" />
						<span className="sr-only">Прибыл</span>
					</button>
					<button
						type="button"
						onClick={handleStartTreatment}
						className="icon-button secondary-button h-7 w-7 min-h-[28px] min-w-[28px] p-0 rounded-md text-xs font-semibold bg-[var(--paper)] hover:bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/40 transition-all flex items-center justify-center cursor-pointer active:scale-95 shadow-2xs shrink-0"
						title="Начать приём у кресла (#visit)"
						data-testid={`dente-quick-start-treatment-${a.id}`}
					>
						<Stethoscope size={14} className="shrink-0" />
						<span className="sr-only">Приём</span>
					</button>
				</>
			)}
			{(rawStatus === "arrived" ||
				rawStatus === "in_clinic" ||
				rawStatus === "waiting") && (
				<button
					type="button"
					onClick={handleInviteToChair}
					className="icon-button secondary-button h-7 w-7 min-h-[28px] min-w-[28px] p-0 rounded-md text-xs font-semibold bg-[var(--paper)] hover:bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/40 transition-all flex items-center justify-center cursor-pointer active:scale-95 shadow-2xs shrink-0"
					title="Пригласить в кабинет — перевести в статус «В кресле» и начать приём (#visit)"
					data-testid={`dente-quick-in-chair-${a.id}`}
				>
					<CalendarCheck size={14} className="shrink-0" />
					<span className="sr-only">В кресло</span>
				</button>
			)}
		</>
	);
}
