import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { buildCalendarDays } from "../engine/bookingCalendarUtils";

function shiftMonthAnchor(current: Date, deltaMonths: number, tz: string): Date {
	const parts = getClinicWallClockParts(current, tz);
	return new Date(Date.UTC(parts.year, parts.month - 1 + deltaMonths, 1, 12, 0, 0));
}

export function useBookingCalendarNavigation(
	initialDate?: string,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
) {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const todayDateStr = useMemo(() => getClinicTodayYmd(resolvedTz, referenceDate), [resolvedTz, referenceDate]);
	const [selectedDate, setSelectedDate] = useState<string>(initialDate || todayDateStr);
	const [calendarMonth, setCalendarMonth] = useState<Date>(() => {
		const [y = 2026, m = 1] = todayDateStr.split("-").map(Number);
		return new Date(Date.UTC(y, m - 1, 1, 12, 0, 0));
	});
	const prevTodayRef = useRef<string>(todayDateStr);

	useEffect(() => {
		if (prevTodayRef.current === todayDateStr) return;
		const previousToday = prevTodayRef.current;
		prevTodayRef.current = todayDateStr;
		if (!initialDate) {
			setSelectedDate((prev) => (prev === previousToday ? todayDateStr : prev));
			const [y = 2026, m = 1] = todayDateStr.split("-").map(Number);
			setCalendarMonth(new Date(Date.UTC(y, m - 1, 1, 12, 0, 0)));
		}
	}, [todayDateStr, initialDate]);

	const calendarDays = useMemo(() => {
		return buildCalendarDays(calendarMonth, selectedDate, todayDateStr, resolvedTz);
	}, [calendarMonth, selectedDate, todayDateStr, resolvedTz]);

	const monthLabel = useMemo(() => {
		const raw = calendarMonth.toLocaleDateString("ru-RU", {
			month: "long",
			year: "numeric",
			timeZone: resolvedTz,
		});
		const cleaned = raw.replace(/\s*г\.?$/i, "").trim();
		return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : cleaned;
	}, [calendarMonth, resolvedTz]);

	const handlePrevMonth = () => {
		setCalendarMonth((prev) => shiftMonthAnchor(prev, -1, resolvedTz));
	};

	const handleNextMonth = () => {
		setCalendarMonth((prev) => shiftMonthAnchor(prev, 1, resolvedTz));
	};

	return {
		todayDateStr,
		selectedDate,
		setSelectedDate,
		calendarMonth,
		calendarDays,
		monthLabel,
		handlePrevMonth,
		handleNextMonth,
	};
}
