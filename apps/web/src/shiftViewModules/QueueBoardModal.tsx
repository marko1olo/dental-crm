import React from "react";
import { useTranslation } from "../i18n";
import { TodayQueueBoard } from "../components/schedule/TodayQueueBoard";
import { ResponsiveModalSurface } from "../components/ui/ResponsiveModalSurface";

export interface QueueBoardModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly todayAppointments: readonly unknown[];
	readonly onUpdateAppointmentStatus?: ((appointmentId: string, newStatus: string) => void) | undefined;
	readonly onSelectAppointment?: ((appId: string) => void) | undefined;
}

export const QueueBoardModal: React.FC<QueueBoardModalProps> = ({
	isOpen,
	onClose,
	todayAppointments,
	onUpdateAppointmentStatus,
	onSelectAppointment,
}) => {
	const { t } = useTranslation("nav");
	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={t("nav.shiftQueueBoardModalTitle")}
			size="studio"
			testId="today-queue-board-modal"
		>
			<TodayQueueBoard
				appointments={todayAppointments}
				onStatusChange={(appointmentId, newStatus) => {
					onUpdateAppointmentStatus?.(appointmentId, newStatus);
				}}
				onOpenAppointment={(appId) => {
					onClose();
					onSelectAppointment?.(appId);
				}}
			/>
		</ResponsiveModalSurface>
	);
};
