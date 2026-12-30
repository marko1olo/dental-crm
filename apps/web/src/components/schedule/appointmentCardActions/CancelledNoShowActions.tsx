import React from "react";
import { CalendarCheck, Clock, RotateCcw, UserCheck } from "lucide-react";
import { DenteButton } from "../../ui";
import type { AppointmentCardPrimaryActionsProps } from "./types";

export function CancelledNoShowActions({
	appointment,
	displayStatus,
	isQuickStatusUpdating,
	handleQuickStatusChange,
	repeatAppointment,
	openAppointmentEditor,
}: AppointmentCardPrimaryActionsProps) {
	if (displayStatus === "cancelled") {
		return (
			<div className="flex items-center gap-1.5 shrink-0" data-testid="card-primary-actions">
				<DenteButton
					variant="secondary"
					size="sm"
					loading={isQuickStatusUpdating}
					onClick={(e) => {
						e.stopPropagation();
						if (isQuickStatusUpdating) return;
						void handleQuickStatusChange("confirmed");
					}}
					title="Восстановить отменённую запись"
					data-testid="appointment-action-restore-btn"
					leftIcon={<RotateCcw />}
				>
					Восстановить
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					clinicalAutonomy
					onClick={(e) => {
						e.stopPropagation();
						repeatAppointment?.(appointment);
					}}
					className="border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary-text)]"
					title="Записать на другое время (Клавиша R)"
					data-testid="appointment-action-repeat-btn"
					leftIcon={<CalendarCheck />}
				>
					Перезаписать
				</DenteButton>
			</div>
		);
	}

	return (
		<div className="flex items-center gap-1.5 shrink-0" data-testid="card-primary-actions">
			<DenteButton
				variant="secondary"
				size="sm"
				loading={isQuickStatusUpdating}
				onClick={(e) => {
					e.stopPropagation();
					if (isQuickStatusUpdating) return;
					void handleQuickStatusChange("arrived");
				}}
				title="Отметить пациента прибывшим"
				data-testid="appointment-action-arrived-btn"
				leftIcon={<UserCheck />}
			>
				Прибыл
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					openAppointmentEditor?.(appointment);
				}}
				title="Перенести или изменить время записи"
				data-testid="appointment-action-reschedule-btn"
				leftIcon={<Clock />}
			>
				Перенести
			</DenteButton>
		</div>
	);
}
