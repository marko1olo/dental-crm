import React from "react";
import { CalendarPlus } from "lucide-react";
import { DenteButton, DenteEmptyState } from "../../ui";

export interface DoctorShiftVisitsEmptyStateProps {
	readonly hasAnyAppointments: boolean;
	readonly totalCount: number;
	readonly onResetFilter: () => void;
	readonly onOpenSchedule?: (() => void) | undefined;
}

export const DoctorShiftVisitsEmptyState: React.FC<DoctorShiftVisitsEmptyStateProps> = ({
	hasAnyAppointments,
	totalCount,
	onResetFilter,
	onOpenSchedule,
}) => {
	if (hasAnyAppointments) {
		return (
			<div className="compact-schedule-empty-card p-3.5 rounded-xl bg-[var(--surface-l2,var(--paper-soft))] border border-[var(--line)] text-center text-[12.5px] text-[var(--ink-muted)]">
				В этой очереди сейчас нет пациентов.{" "}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="text-[var(--primary-text,var(--primary))] underline"
					onClick={onResetFilter}
				>
					Показать все записи ({totalCount})
				</DenteButton>
			</div>
		);
	}

	return (
		<DenteEmptyState
			illustration="schedule"
			compact
			className="compact-schedule-empty-card"
			title="На сегодня записей нет"
			description="Свободный день. Запишите пациента — запись сразу появится здесь."
			actionLabel={onOpenSchedule ? "Открыть расписание" : undefined}
			onAction={onOpenSchedule}
			actionIcon={<CalendarPlus aria-hidden="true" className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
		/>
	);
};
