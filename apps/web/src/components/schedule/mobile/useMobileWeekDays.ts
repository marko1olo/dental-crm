import { useMemo } from "react";
import { shiftCalendarDay, type Appointment } from "@dental/shared";
import type { WeekDayItem } from "./scheduleMobileAgendaTypes";
import { RUSSIAN_DAY_NAMES } from "./scheduleMobileAgendaTypes";

export interface UseMobileWeekDaysParams {
  effectiveDateKey: string;
  todayKey: string;
  appointments: Appointment[];
  toDateTimeLocalValue: (iso: string, tz?: string) => string;
  timezone: string;
}

export function useMobileWeekDays({
  effectiveDateKey,
  todayKey,
  appointments,
  toDateTimeLocalValue,
  timezone,
}: UseMobileWeekDaysParams): WeekDayItem[] {
  return useMemo(() => {
    const safeBaseKey = /^\d{4}-\d{2}-\d{2}/.test(effectiveDateKey)
      ? effectiveDateKey.slice(0, 10)
      : todayKey;
    const baseAnchor = new Date(`${safeBaseKey}T12:00:00.000Z`);
    const distanceToMonday = (baseAnchor.getUTCDay() + 6) % 7;
    const mondayKey = shiftCalendarDay(safeBaseKey, -distanceToMonday);

    const days: WeekDayItem[] = [];
    for (let i = 0; i < 7; i++) {
      const iso = shiftCalendarDay(mondayKey, i);
      const dayAnchor = new Date(`${iso}T12:00:00.000Z`);
      const dayLabel = RUSSIAN_DAY_NAMES[dayAnchor.getUTCDay()] ?? "Пн";
      const dayNumber = Number(iso.slice(8, 10)) || dayAnchor.getUTCDate();
      const dayAppointments = appointments.filter((a) => {
        if (!a.startsAt) return false;
        return toDateTimeLocalValue(a.startsAt, timezone).startsWith(iso);
      });

      days.push({
        dateIso: iso,
        dayLabel,
        dayNumber,
        isToday: iso === todayKey,
        isSelected: iso === effectiveDateKey,
        hasAppointments: dayAppointments.length > 0,
        appointmentCount: dayAppointments.length,
      });
    }
    return days;
  }, [effectiveDateKey, todayKey, appointments, toDateTimeLocalValue, timezone]);
}
