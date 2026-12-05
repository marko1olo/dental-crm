import { Plus } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteEmptyState } from "../../ui/DenteEmptyState";

interface TimelineEmptyStateProps {
	onNewAppointmentClick?: (() => void) | undefined;
	activeScheduleFilterCount?: number | undefined;
	resetScheduleFilters?: (() => void) | undefined;
	stepScheduleDay?: ((delta: number) => void) | undefined;
	setScheduleDateFilter?: ((date: string) => void) | undefined;
	todayScheduleDate?: (() => string) | undefined;
	clinicToday?: string | undefined;
}

export function TimelineEmptyState({
	onNewAppointmentClick,
	activeScheduleFilterCount,
	resetScheduleFilters,
	setScheduleDateFilter,
	todayScheduleDate,
	clinicToday,
}: TimelineEmptyStateProps) {
	return (
		<DenteEmptyState
			illustration="schedule"
			className="max-w-lg mx-auto my-8"
			title="Записей пока нет ни одной"
			description={
				activeScheduleFilterCount && activeScheduleFilterCount > 0
					? "Попробуйте сбросить фильтры или переключить дату"
					: "Создайте новую запись или перейдите на другой день"
			}
		>
			<div className="flex flex-wrap items-center justify-center gap-2 pt-2">
				{onNewAppointmentClick && (
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						leftIcon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
						onClick={onNewAppointmentClick}
					>
						Новая запись
					</DenteButton>
				)}
				{activeScheduleFilterCount &&
					activeScheduleFilterCount > 0 &&
					resetScheduleFilters && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={resetScheduleFilters}
						>
							Сбросить фильтры
						</DenteButton>
					)}
				{todayScheduleDate && setScheduleDateFilter && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => setScheduleDateFilter(todayScheduleDate())}
					>
						Сегодня ({clinicToday || "текущий день"})
					</DenteButton>
				)}
			</div>
		</DenteEmptyState>
	);
}
