import { Calendar } from "lucide-react";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import type React from "react";
import { useMemo } from "react";
import { DenteButton } from "../ui/DenteButton";

export interface BookingDaysRibbonProps {
	readonly selectedDate: string;
	readonly onSelectDate: (dateStr: string) => void;
	readonly showFullMonthCalendar: boolean;
	readonly onToggleMonthCalendar: () => void;
	readonly clinicTimezone?: string | undefined;
	readonly referenceDate?: Date | string | number | undefined;
}

const RU_WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const RU_MONTHS = [
	"янв", "фев", "мар", "апр", "май", "июн",
	"июл", "авг", "сен", "окт", "ноя", "дек",
];

function shiftYmd(baseYmd: string, deltaDays: number): { ymd: string; dayNumber: number; weekday: number; monthIdx: number } {
	const [y = 1970, m = 1, d = 1] = baseYmd.split("-").map(Number);
	const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
	const yy = dt.getUTCFullYear();
	const mm = dt.getUTCMonth();
	const dd = dt.getUTCDate();
	return {
		ymd: `${yy}-${String(mm + 1).padStart(2, "0")}-${String(dd).padStart(2, "0")}`,
		dayNumber: dd,
		weekday: dt.getUTCDay(),
		monthIdx: mm,
	};
}

export interface RibbonDayItem {
	dateStr: string;
	dayNumber: number;
	weekdayTitle: string;
	monthTitle: string;
	isToday: boolean;
	isSelected: boolean;
}

export function buildBookingRibbonDays(
	selectedDate: string,
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): RibbonDayItem[] {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const todayStr = getClinicTodayYmd(resolvedTz, referenceDate);
	const tomorrowStr = shiftYmd(todayStr, 1).ymd;

	const result: RibbonDayItem[] = [];
	for (let i = 0; i < 14; i++) {
		const shifted = shiftYmd(todayStr, i);
		const isToday = shifted.ymd === todayStr;
		const isTomorrow = shifted.ymd === tomorrowStr;
		result.push({
			dateStr: shifted.ymd,
			dayNumber: shifted.dayNumber,
			weekdayTitle: isToday
				? "Сегодня"
				: isTomorrow
					? "Завтра"
					: RU_WEEKDAYS[shifted.weekday] || "",
			monthTitle: RU_MONTHS[shifted.monthIdx] || "",
			isToday,
			isSelected: shifted.ymd === selectedDate,
		});
	}
	return result;
}

export const BookingDaysRibbon: React.FC<BookingDaysRibbonProps> = ({
	selectedDate,
	onSelectDate,
	showFullMonthCalendar,
	onToggleMonthCalendar,
	clinicTimezone,
	referenceDate,
}) => {
	const ribbonDays = useMemo(
		() => buildBookingRibbonDays(selectedDate, clinicTimezone, referenceDate),
		[selectedDate, clinicTimezone, referenceDate],
	);

	return (
		<div className="dbw-ribbon-section">
			<div className="dbw-ribbon-header">
				<div className="text-xs font-semibold normal-case text-[var(--ink-muted)]">
					Ближайшие дни:
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={onToggleMonthCalendar}
					className="dbw-ribbon-toggle-btn secondary-button"
					aria-expanded={showFullMonthCalendar}
				>
					<Calendar size={14} />
					<span>{showFullMonthCalendar ? "Скрыть календарь" : "Календарь на месяц"}</span>
				</DenteButton>
			</div>

			<div
				className="dbw-days-ribbon"
				role="tablist"
				aria-label="Быстрый выбор дня для записи"
			>
				{ribbonDays.map((item) => (
					<DenteButton
						variant={item.isSelected ? "primary" : "secondary"}
						size="md"
						type="button"
						key={item.dateStr}
						role="tab"
						aria-selected={item.isSelected}
						aria-label={`${item.weekdayTitle}, ${item.dayNumber} ${item.monthTitle}`}
						className={`dbw-day-ribbon-btn ${item.isSelected ? "selected" : ""} ${item.isToday ? "today" : ""}`}
						onClick={() => onSelectDate(item.dateStr)}
					>
						<span className="dbw-ribbon-weekday">{item.weekdayTitle}</span>
						<span className="dbw-ribbon-day">{item.dayNumber}</span>
						<span className="dbw-ribbon-month">{item.monthTitle}</span>
						{item.isSelected && (
							<span className="dbw-ribbon-active-pill" aria-hidden="true" />
						)}
					</DenteButton>
				))}
			</div>
		</div>
	);
};
