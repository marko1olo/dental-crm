import React from "react";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { DenteButton, DenteDateInput } from "../../ui";

export interface DateNavigatorProps {
	formattedCurrentDate: string;
	currentDateIso: string;
	todayIso: string;
	isToday: boolean;
	onStepDay: (delta: number) => void;
	onSetDate: (dateIso: string) => void;
}

function formatDateToRf(isoOrFormatted: string): string {
	if (isoOrFormatted === "week" || isoOrFormatted === "all") {
		return "Вся неделя";
	}
	if (/^\d{2}\.\d{2}\.\d{4}$/.test(isoOrFormatted)) {
		return isoOrFormatted;
	}
	const parts = isoOrFormatted.split("-");
	if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
		return `${parts[2]}.${parts[1]}.${parts[0]}`;
	}
	return isoOrFormatted;
}

export function DateNavigator({
	formattedCurrentDate,
	currentDateIso,
	todayIso,
	isToday,
	onStepDay,
	onSetDate,
}: DateNavigatorProps) {
	const displayDate = formatDateToRf(formattedCurrentDate || currentDateIso);

	return (
		<div className="schedule-toolbar-island-nav flex items-center gap-1 shrink-0">
			<span
				className="font-bold text-[13px] sm:text-sm text-[var(--ink)] tracking-tight shrink-0 hidden sm:inline-flex items-center gap-1 mr-0.5"
				data-testid="schedule-toolbar-title"
			>
				Расписание
			</span>

			<div className="schedule-date-picker-group flex items-center gap-1 shrink-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					className="secondary-button schedule-day-step-prev bg-[var(--paper-soft)] hover:bg-[var(--paper)] p-0"
					onClick={() => onStepDay(-1)}
					aria-label="Показать предыдущий день"
					title="День назад"
					leftIcon={<ChevronLeft size={16} aria-hidden="true" />}
				/>

				<div className="relative inline-flex items-center w-[96px] min-w-[96px] sm:w-[120px] sm:min-w-[120px]">
					<div
						className="schedule-date-display w-full h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px] px-2 text-[12px] sm:text-[12.5px] font-medium rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] hover:bg-[var(--paper)] transition-all flex items-center justify-center gap-1 select-none pointer-events-none whitespace-nowrap"
						aria-hidden="true"
					>
						<Calendar size={13} className="text-[var(--muted,#64748b)] shrink-0" />
						<span className="font-semibold tracking-tight whitespace-nowrap">{displayDate}</span>
					</div>
					<DenteDateInput
						mode="date"
						aria-label="Фильтр расписания по дате"
						value={currentDateIso === "week" || currentDateIso === "all" ? todayIso : currentDateIso}
						onChange={onSetDate}
						title={`Выбранная дата: ${displayDate}`}
						containerClassName="absolute inset-0 w-full h-full opacity-0"
						className="schedule-date-input w-full h-full cursor-pointer"
					/>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					className="secondary-button schedule-day-step-next bg-[var(--paper-soft)] hover:bg-[var(--paper)] p-0"
					onClick={() => onStepDay(1)}
					aria-label="Показать следующий день"
					title="День вперёд"
					leftIcon={<ChevronRight size={16} aria-hidden="true" />}
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onSetDate(todayIso)}
					className={`secondary-button px-2.5 text-xs font-semibold ${
						isToday
							? "bg-[var(--paper)] text-[var(--ink)] font-bold shadow-2xs"
							: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
					}`}
					title="Перейти на сегодняшнюю дату"
					data-testid="schedule-date-today-btn"
				>
					Сегодня
				</DenteButton>
			</div>
		</div>
	);
}
