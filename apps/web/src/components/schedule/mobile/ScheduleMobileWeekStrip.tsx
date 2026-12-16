import React from "react";
import { DenteButton } from "../../ui";
import type { WeekDayItem } from "./scheduleMobileAgendaTypes";
import { useScheduleStore } from "../../../store/scheduleStore";

export interface ScheduleMobileWeekStripProps {
  weekDays: WeekDayItem[];
  onDateChange: (iso: string) => void;
}

export const ScheduleMobileWeekStrip: React.FC<ScheduleMobileWeekStripProps> = ({
  weekDays,
  onDateChange,
}) => {
  return (
    <div
      className="schedule-mobile-day-strip schedule-mobile-week-strip"
      data-testid="schedule-mobile-week-strip"
      role="group"
      aria-label="Выбор дня недели"
    >
      {weekDays.map((day) => (
        <DenteButton
          key={day.dateIso}
          variant={day.isSelected ? "secondary" : "ghost"}
          size="sm"
          multiline
          aria-pressed={day.isSelected}
          className={`schedule-mobile-day-cell w-full justify-center px-0.5 py-0.5 ${day.isSelected ? "is-selected" : ""} ${day.isToday ? "is-today" : ""}`}
          onClick={() => {
            useScheduleStore.getState().setScheduleDateFilter(day.dateIso);
            onDateChange(day.dateIso);
          }}
        >
          <span className="flex flex-col items-center justify-center gap-0.5 w-full text-center">
            <span className="schedule-mobile-day-label">
              {day.dayLabel}
            </span>
            <span className="schedule-mobile-day-num">{day.dayNumber}</span>
            {day.hasAppointments ? (
              <span
                className="schedule-mobile-day-dot"
                title={`Записей: ${day.appointmentCount}`}
              />
            ) : (
              <span className="schedule-mobile-day-dot-empty" />
            )}
          </span>
        </DenteButton>
      ))}
    </div>
  );
};
