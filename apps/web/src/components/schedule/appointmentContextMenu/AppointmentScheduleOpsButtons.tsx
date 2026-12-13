import React from "react";
import { DenteButton } from "../../ui";
import type { AppointmentCardContextMenuProps } from "./types";

interface ScheduleOpsProps {
	readonly appointment: AppointmentCardContextMenuProps["appointment"];
	readonly repeatAppointment?: AppointmentCardContextMenuProps["repeatAppointment"] | undefined;
	readonly copyAppointmentToBuffer?: AppointmentCardContextMenuProps["copyAppointmentToBuffer"] | undefined;
	readonly openAppointmentEditor?: AppointmentCardContextMenuProps["openAppointmentEditor"] | undefined;
	readonly onClose: () => void;
}

export const AppointmentScheduleOpsButtons: React.FC<ScheduleOpsProps> = ({
	appointment,
	repeatAppointment,
	copyAppointmentToBuffer,
	openAppointmentEditor,
	onClose,
}) => {
	return (
		<>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-between text-[var(--ink)] appointment-repeat-button"
				role="menuitem"
				onClick={() => {
					onClose();
					repeatAppointment?.(appointment);
				}}
				title="Повторить запись (Клавиша R)"
			>
				<span>Повторить запись</span>
				<span className="text-[10px] font-mono opacity-70 ml-auto">R</span>
			</DenteButton>
			{copyAppointmentToBuffer && (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-between text-[var(--ink)] appointment-buffer-button"
					role="menuitem"
					onClick={() => {
						onClose();
						copyAppointmentToBuffer(appointment);
					}}
					title="Скопировать в буфер (Клавиша B)"
				>
					<span>Скопировать в буфер</span>
					<span className="text-[10px] font-mono opacity-70 ml-auto">B</span>
				</DenteButton>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-between text-[var(--ink)] appointment-edit-button"
				role="menuitem"
				onClick={() => {
					onClose();
					openAppointmentEditor?.(appointment);
				}}
				title="Настроить запись в редакторе (Клавиша Enter)"
			>
				<span>Настроить запись</span>
				<span className="text-[10px] font-mono opacity-70 ml-auto">Enter</span>
			</DenteButton>
		</>
	);
};

export default AppointmentScheduleOpsButtons;
