import React from "react";
import { Calendar, ClipboardCheck, Monitor } from "lucide-react";
import { DenteButton } from "../../ui";
import { appointmentsCountLabel } from "./visitsKpiTypes";

export interface DoctorShiftVisitsHeaderProps {
	readonly count: number;
	readonly onOpenQueueBoardModal?: (() => void) | undefined;
	readonly onOpenSchedule?: (() => void) | undefined;
}

export const DoctorShiftVisitsHeader: React.FC<DoctorShiftVisitsHeaderProps> = ({
	count,
	onOpenQueueBoardModal,
	onOpenSchedule,
}) => (
	<div className="today-schedule-header">
		<h3 style={{ color: "var(--ink)", margin: 0, display: "flex", alignItems: "center", gap: "8px", fontSize: "14px", fontWeight: 700 }}>
			<ClipboardCheck size={16} aria-hidden="true" /> Сводка приёмов на смене
		</h3>
		<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
			<span className="today-schedule-count" style={{ fontSize: "12px", fontWeight: 600, color: "var(--muted)" }}>
				{appointmentsCountLabel(count)}
			</span>
			{onOpenQueueBoardModal && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onOpenQueueBoardModal}
					title="Открыть интерактивную доску очереди и ТВ-табло"
					data-testid="btn-open-today-queue-board"
					leftIcon={<Monitor className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					<span>Доска очереди</span>
				</DenteButton>
			)}
			{onOpenSchedule && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onOpenSchedule}
					title="Перейти к полной сетке расписания"
					leftIcon={<Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					<span>В расписание</span>
				</DenteButton>
			)}
		</div>
	</div>
);
