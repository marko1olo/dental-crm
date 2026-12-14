import React from "react";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { DenteButton, DenteDateInput } from "../../ui";

export interface DateNavigatorProps {
	formattedCurrentDate: string;
	currentDateIso: string;
	todayIso: string;
	isToday: boolean;
	isWholeWeek?: boolean | undefined;
	onStepDay: (delta: number) => void;
	onSetDate: (dateIso: string) => void;
	onSelectWholeWeek?: (() => void) | undefined;
}

const SHORT_MONTHS_RU = [
	"янв", "фев", "мар", "апр", "май", "июн",
	"июл", "авг", "сен", "окт", "ноя", "дек",
];
const SHORT_WEEKDAYS_RU = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

function formatDateToHuman(isoOrFormatted: string): string {
	if (isoOrFormatted === "week" || isoOrFormatted === "all") {
		return "Вся неделя";
	}
	let year = 0;
	let month = 0;
	let day = 0;
	if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrFormatted)) {
		const [y, m, d] = isoOrFormatted.split("-").map(Number);
		year = y ?? 0;
		month = m ?? 0;
		day = d ?? 0;
	} else if (/^\d{2}\.\d{2}\.\d{4}$/.test(isoOrFormatted)) {
		const [d, m, y] = isoOrFormatted.split(".").map(Number);
		year = y ?? 0;
		month = m ?? 0;
		day = d ?? 0;
	}
	if (year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
		const dt = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
		const wd = SHORT_WEEKDAYS_RU[dt.getUTCDay()] ?? "";
		const mon = SHORT_MONTHS_RU[month - 1] ?? "";
		return `${day} ${mon}, ${wd}`;
	}
	return isoOrFormatted;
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
	isWholeWeek = false,
	onStepDay,
	onSetDate,
	onSelectWholeWeek,
}: DateNavigatorProps) {
	const rawDateKey = currentDateIso || formattedCurrentDate;
	const rfDate = formatDateToRf(formattedCurrentDate || currentDateIso);
	const isPeriodWeek = isWholeWeek || currentDateIso === "week" || currentDateIso === "all";
	const displayDate = isPeriodWeek ? formatDateToHuman(todayIso) : formatDateToHuman(rawDateKey);

	return (
		<div className="schedule-toolbar-island-nav flex items-center gap-1.5 shrink-0">
			<span
				className="font-bold text-[13px] sm:text-sm text-[var(--ink)] tracking-tight shrink-0 hidden 2xl:inline-flex items-center gap-1 mr-0.5"
				data-testid="schedule-toolbar-title"
			>
				Расписание
			</span>

			<div className="schedule-date-picker-group flex items-center gap-1 shrink-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					className="secondary-button schedule-day-step-prev bg-[var(--paper-soft)] hover:bg-[var(--paper)] p-0 w-8 min-w-[32px] max-md:w-11 max-md:min-w-[44px]"
					onClick={() => onStepDay(-1)}
					aria-label="Показать предыдущий день"
					title="День назад"
					leftIcon={<ChevronLeft size={15} aria-hidden="true" />}
				/>

				<div className="relative inline-flex items-center w-[96px] min-w-[96px] sm:w-[110px] sm:min-w-[110px]">
					<div
						className="schedule-date-display w-full h-8 min-h-[32px] max-md:h-11 max-md:min-h-[44px] px-2 text-[12px] font-medium rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] hover:bg-[var(--paper)] transition-all flex items-center justify-center gap-1.5 select-none pointer-events-none whitespace-nowrap"
						aria-hidden="true"
					>
						<Calendar size={13} className="text-[var(--muted)] shrink-0" />
						<span className="font-semibold tracking-tight whitespace-nowrap">{displayDate}</span>
					</div>
					<DenteDateInput
						mode="date"
						aria-label="Фильтр расписания по дате"
						value={isPeriodWeek ? todayIso : currentDateIso}
						onChange={onSetDate}
						title={`Выбранная дата: ${rfDate}`}
						containerClassName="absolute inset-0 w-full h-full opacity-0"
						className="schedule-date-input w-full h-full cursor-pointer"
					/>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					className="secondary-button schedule-day-step-next bg-[var(--paper-soft)] hover:bg-[var(--paper)] p-0 w-8 min-w-[32px] max-md:w-11 max-md:min-w-[44px]"
					onClick={() => onStepDay(1)}
					aria-label="Показать следующий день"
					title="День вперёд"
					leftIcon={<ChevronRight size={15} aria-hidden="true" />}
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onSetDate(todayIso)}
					style={
						isToday && !isPeriodWeek
							? {
									backgroundColor: "var(--primary-soft)",
									color: "var(--primary)",
									borderColor: "var(--primary)",
								}
							: undefined
					}
					className={`px-2 text-xs font-semibold ${
						isToday && !isPeriodWeek
							? "font-bold shadow-2xs"
							: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
					}`}
					aria-pressed={isToday && !isPeriodWeek}
					title="Перейти на сегодняшнюю дату"
					data-testid="schedule-date-today-btn"
				>
					Сегодня
				</DenteButton>

				{onSelectWholeWeek && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => {
							if (isPeriodWeek) {
								onSetDate(todayIso);
							} else {
								onSelectWholeWeek();
							}
						}}
						style={
							isPeriodWeek
								? {
										backgroundColor: "var(--primary-soft)",
										color: "var(--primary)",
										borderColor: "var(--primary)",
									}
								: undefined
						}
						className={`hidden md:inline-flex px-2 text-xs font-semibold ${
							isPeriodWeek
								? "font-bold shadow-2xs"
								: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
						}`}
						title={isPeriodWeek ? "Вернуться к текущему дню" : "Показать записи на всю неделю"}
						aria-pressed={isPeriodWeek}
						data-testid="schedule-date-week-btn"
					>
						Неделя
					</DenteButton>
				)}
			</div>
		</div>
	);
}
