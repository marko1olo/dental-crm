import React from "react";
import { CalendarPlus } from "lucide-react";
import { useTranslation } from "../../../i18n";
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
	const { t } = useTranslation("nav");
	if (hasAnyAppointments) {
		return (
			<div className="compact-schedule-empty-card p-3.5 rounded-xl bg-[var(--surface-l2,var(--paper-soft))] border border-[var(--line)] text-center text-[12.5px] text-[var(--ink-muted)]">
				{t("nav.shiftVisitsFilteredEmpty")}{" "}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="text-[var(--primary-text,var(--primary))] underline"
					onClick={onResetFilter}
				>
					{t("nav.shiftVisitsShowAllBtn", { count: totalCount })}
				</DenteButton>
			</div>
		);
	}

	return (
		<DenteEmptyState
			illustration="schedule"
			compact
			className="compact-schedule-empty-card"
			title={t("nav.shiftVisitsEmptyTitle")}
			description={t("nav.shiftVisitsEmptyDesc")}
			actionLabel={onOpenSchedule ? t("nav.shiftVisitsOpenScheduleBtn") : undefined}
			onAction={onOpenSchedule}
			actionIcon={<CalendarPlus aria-hidden="true" className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
		/>
	);
};
