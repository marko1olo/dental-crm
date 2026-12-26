import { Calendar } from "lucide-react";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import type React from "react";
import { useMemo } from "react";
import { DenteButton } from "../ui/DenteButton";
import { formatBookingShortDate, shiftBookingYmd } from "./engine/bookingCalendarUtils";

export { formatBookingShortDate, shiftBookingYmd };

export interface BookingDaysRibbonProps {
	readonly selectedDate: string;
	readonly onSelectDate: (dateStr: string) => void;
	readonly showFullMonthCalendar: boolean;
	readonly onToggleMonthCalendar: () => void;
	readonly clinicTimezone?: string | undefined;
	readonly referenceDate?: Date | string | number | undefined;
	readonly bookingHorizonDays?: number | undefined;
}

const RU_WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const RU_MONTHS = [
	"янв", "фев", "мар", "апр", "май", "июн",
	"июл", "авг", "сен", "окт", "ноя", "дек",
];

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
	horizonDays: number = 14,
): RibbonDayItem[] {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const todayStr = getClinicTodayYmd(resolvedTz, referenceDate);
	const tomorrowStr = shiftBookingYmd(todayStr, 1).ymd;
	const safeHorizon = Math.max(1, Math.min(31, Math.round(horizonDays)));

	const result: RibbonDayItem[] = [];
	for (let i = 0; i < safeHorizon; i++) {
		const shifted = shiftBookingYmd(todayStr, i);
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
	bookingHorizonDays,
}) => {
	const ribbonDays = useMemo(
		() => buildBookingRibbonDays(selectedDate, clinicTimezone, referenceDate, bookingHorizonDays),
		[selectedDate, clinicTimezone, referenceDate, bookingHorizonDays],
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
						variant="secondary"
						size="md"
						multiline
						type="button"
						key={item.dateStr}
						role="tab"
						aria-selected={item.isSelected}
						aria-label={`${item.weekdayTitle}, ${item.dayNumber} ${item.monthTitle}`}
						className={`dbw-day-ribbon-btn ${item.isSelected ? "selected border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""} ${item.isToday ? "today" : ""}`}
						onClick={() => onSelectDate(item.dateStr)}
					>
						<span className="dbw-day-ribbon-content">
							<span className="dbw-ribbon-weekday">{item.weekdayTitle}</span>
							<span className="dbw-ribbon-day">{item.dayNumber}</span>
							<span className="dbw-ribbon-month">{item.monthTitle}</span>
						</span>
						{item.isSelected && (
							<span className="dbw-ribbon-active-pill" aria-hidden="true" />
						)}
					</DenteButton>
				))}
			</div>
		</div>
	);
};
