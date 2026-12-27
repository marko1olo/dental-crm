import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import type { CalendarDayItem } from "../contracts/bookingContracts";
import {
	formatRussianDate as canonicalFormatRussianDate,
	localDateString as canonicalLocalDateString,
} from "../../../utils/formatters";

export const localDateString = canonicalLocalDateString;

const SHORT_WEEKDAYS_RU = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"] as const;
const SHORT_MONTHS_RU = [
	"янв", "фев", "мар", "апр", "май", "июн",
	"июл", "авг", "сен", "окт", "ноя", "дек",
] as const;

export interface ShiftedBookingYmd {
	readonly ymd: string;
	readonly dayNumber: number;
	readonly weekday: number;
	readonly monthIdx: number;
}

/** Shifts a calendar `YYYY-MM-DD` string by `offsetDays` in pure UTC (zero local TZ drift). */
export function shiftBookingYmd(baseYmd: string, offsetDays: number): ShiftedBookingYmd {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseYmd.trim());
	if (!match) {
		throw new RangeError(`Expected YYYY-MM-DD date string, got "${baseYmd}"`);
	}
	const y = Number(match[1]);
	const m = Number(match[2]);
	const d = Number(match[3]);
	const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
	const year = dt.getUTCFullYear();
	const monthIdx = dt.getUTCMonth();
	const dayNumber = dt.getUTCDate();
	const ymd = `${String(year).padStart(4, "0")}-${String(monthIdx + 1).padStart(2, "0")}-${String(dayNumber).padStart(2, "0")}`;
	return { ymd, dayNumber, weekday: dt.getUTCDay(), monthIdx };
}

/** Formats a `YYYY-MM-DD` string as `"Пн, 28 дек"` in pure calendar UTC. */
export function formatBookingShortDate(ymd: string): string {
	const shifted = shiftBookingYmd(ymd, 0);
	const wd = SHORT_WEEKDAYS_RU[shifted.weekday] ?? "";
	const mon = SHORT_MONTHS_RU[shifted.monthIdx] ?? "";
	return `${wd}, ${shifted.dayNumber} ${mon}`.trim();
}

export function formatRussianDate(isoDateString: string): string {
	return canonicalFormatRussianDate(isoDateString, {
		weekday: "long",
		year: "numeric",
		month: "long",
		day: "numeric",
	});
}

export function buildCalendarDays(
	calendarMonth: Date,
	selectedDate: string,
	todayDateStr: string,
	clinicTimezone?: string | null,
): CalendarDayItem[] {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const parts = getClinicWallClockParts(calendarMonth, resolvedTz);
	const year = parts.year;
	const month = parts.month - 1;

	const firstDayOfMonth = new Date(Date.UTC(year, month, 1));
	const lastDayOfMonth = new Date(Date.UTC(year, month + 1, 0));

	const daysInMonth = lastDayOfMonth.getUTCDate();
	let startDayIndex = firstDayOfMonth.getUTCDay() - 1;
	if (startDayIndex === -1) startDayIndex = 6;

	const daysArray: CalendarDayItem[] = [];

	const prevMonthLastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
	for (let i = startDayIndex - 1; i >= 0; i--) {
		const dayNum = prevMonthLastDay - i;
		const pMonth = month === 0 ? 11 : month - 1;
		const pYear = month === 0 ? year - 1 : year;
		const dStr = `${pYear}-${String(pMonth + 1).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
		daysArray.push({
			dayNumber: dayNum,
			dateStr: dStr,
			isCurrentMonth: false,
			isPast: true,
			isToday: false,
			isSelected: false,
		});
	}

	for (let d = 1; d <= daysInMonth; d++) {
		const dStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
		const isToday = dStr === todayDateStr;
		const isPast = dStr < todayDateStr;
		const isSelected = dStr === selectedDate;

		daysArray.push({
			dayNumber: d,
			dateStr: dStr,
			isCurrentMonth: true,
			isPast,
			isToday,
			isSelected,
		});
	}

	return daysArray;
}
