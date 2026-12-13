import type { Appointment } from "@dental/shared";
import { Clock, FastForward, UserMinus } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";

export interface ScheduleMobileSheetAdjustDurationProps {
	selectedMobileAppt: Appointment;
	handleAdjustAppointmentDuration: (appt: Appointment, delta: number) => void;
	handleShiftAppointmentLateness: (appt: Appointment, shift: number) => void;
	handleFreeSlotToWaitlist: (appt: Appointment) => void;
}

export const ScheduleMobileSheetAdjustDuration: React.FC<
	ScheduleMobileSheetAdjustDurationProps
> = ({
	selectedMobileAppt,
	handleAdjustAppointmentDuration,
	handleShiftAppointmentLateness,
	handleFreeSlotToWaitlist,
}) => {
	return (
		<div className="space-y-2 pt-2 border-t border-[var(--line)]">
			<div className="font-semibold text-[var(--ink-muted)] text-xs">
				Длительность приёма
			</div>
			<div className="grid grid-cols-3 gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`mobile-duration-plus-15-${selectedMobileAppt.id}`}
					onClick={() => handleAdjustAppointmentDuration(selectedMobileAppt, 15)}
					title="+15 минут"
					leftIcon={<Clock />}
				>
					+15 мин
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`mobile-duration-plus-30-${selectedMobileAppt.id}`}
					onClick={() => handleAdjustAppointmentDuration(selectedMobileAppt, 30)}
					title="+30 минут"
					leftIcon={<Clock />}
				>
					+30 мин
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`mobile-duration-minus-15-${selectedMobileAppt.id}`}
					onClick={() => handleAdjustAppointmentDuration(selectedMobileAppt, -15)}
					title="-15 минут"
					leftIcon={<Clock />}
				>
					-15 мин
				</DenteButton>
			</div>
			<div className="grid grid-cols-2 gap-2 pt-1">
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`mobile-shift-late-15-${selectedMobileAppt.id}`}
					onClick={() => handleShiftAppointmentLateness(selectedMobileAppt, 15)}
					className="bg-[var(--warning-soft)] border-[var(--warning-line)] text-[var(--warning-ink)]"
					title="Сдвинуть на +15 мин при опоздании"
					leftIcon={<FastForward />}
				>
					Сдвиг +15 мин
				</DenteButton>
				<DenteButton
					variant="destructive"
					size="sm"
					data-testid={`mobile-free-slot-waitlist-${selectedMobileAppt.id}`}
					onClick={() => handleFreeSlotToWaitlist(selectedMobileAppt)}
					title="Освободить слот и перенести в лист ожидания"
					leftIcon={<UserMinus />}
				>
					В лист ожидания
				</DenteButton>
			</div>
		</div>
	);
};
