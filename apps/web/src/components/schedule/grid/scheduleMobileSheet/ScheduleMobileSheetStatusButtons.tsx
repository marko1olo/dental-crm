import type { Appointment } from "@dental/shared";
import {
	CalendarCheck,
	CheckCircle2,
	Clock,
	PhoneCall,
	UserCheck,
} from "lucide-react";
import React, { type FC, useRef } from "react";
import { DenteButton } from "../../../ui";
import { isAppointmentInChair } from "../../AppointmentGridCard";

export interface ScheduleMobileSheetStatusButtonsProps {
	selectedMobileAppt: Appointment;
	onQuickStatusChange?:
		| ((appointmentId: string, status: Appointment["status"]) => void)
		| undefined;
	onClose: () => void;
}

export const ScheduleMobileSheetStatusButtons: FC<
	ScheduleMobileSheetStatusButtonsProps
> = ({ selectedMobileAppt, onQuickStatusChange, onClose }) => {
	const inFlightRef = useRef(false);
	if (!onQuickStatusChange) return null;

	const handleStatusClick = (status: Appointment["status"]) => {
		if (inFlightRef.current) return;
		inFlightRef.current = true;
		try {
			onQuickStatusChange(selectedMobileAppt.id, status);
			onClose();
		} finally {
			inFlightRef.current = false;
		}
	};

	return (
		<div className="space-y-2">
			<div className="font-medium text-[var(--ink-muted)] text-xs">
				Сменить статус визита:
			</div>
			<div className="grid grid-cols-2 gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`mobile-status-planned-${selectedMobileAppt.id}`}
					onClick={() => handleStatusClick("planned")}
					leftIcon={<Clock />}
				>
					Запланирован
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`mobile-status-confirmed-${selectedMobileAppt.id}`}
					onClick={() => handleStatusClick("confirmed")}
					leftIcon={<PhoneCall />}
					className="bg-[var(--primary-soft)] border-[var(--primary)]/30 text-[var(--primary-text)]"
				>
					Подтвержден
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`mobile-status-arrived-${selectedMobileAppt.id}`}
					onClick={() => handleStatusClick("arrived")}
					leftIcon={<UserCheck />}
					className="bg-[var(--warning-soft)] border-[var(--warning-line)] text-[var(--warning-ink)]"
				>
					В клинике
				</DenteButton>
				<DenteButton
					variant={isAppointmentInChair(selectedMobileAppt.status) ? "primary" : "secondary"}
					size="sm"
					data-testid={`mobile-status-in-treatment-${selectedMobileAppt.id}`}
					onClick={() => handleStatusClick("in_treatment")}
					leftIcon={<CalendarCheck />}
				>
					В кресле
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`mobile-status-completed-${selectedMobileAppt.id}`}
					onClick={() => handleStatusClick("completed")}
					leftIcon={<CheckCircle2 />}
					className="col-span-2 bg-[var(--success-soft)] border-[var(--success-line)] text-[var(--success-ink)]"
				>
					Завершен
				</DenteButton>
			</div>
		</div>
	);
};
