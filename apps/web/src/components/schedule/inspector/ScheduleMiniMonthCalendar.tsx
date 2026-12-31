import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import React, { useState, useMemo, useEffect } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  formatDateKeyInTimeZone,
  resolveValidIanaTimeZone,
  todayDateKeyInTimeZone,
  type Appointment,
} from "@dental/shared";
import { DenteButton } from "../../ui";

export interface ScheduleMiniMonthCalendarProps {
  selectedDate: string; // YYYY-MM-DD
  appointments?: readonly Appointment[] | undefined;
  onSelectDate: (date: string) => void;
  toDateTimeLocalValue?: ((iso: string, tz?: string) => string) | undefined;
  timezone?: string | undefined;
  showClinicLoad?: boolean | undefined;
}

const MONTH_NAMES_RU = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
];

const WEEKDAYS_SHORT_RU = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

export const ScheduleMiniMonthCalendar: React.FC<ScheduleMiniMonthCalendarProps> = ({
  selectedDate,
  appointments = [],
  onSelectDate,
  toDateTimeLocalValue,
  timezone,
  showClinicLoad = true,
}) => {
  const resolvedTz = resolveValidIanaTimeZone(timezone, "Europe/Moscow");
  const [initialYear, initialMonth] = useMemo(() => {
    if (selectedDate && /^\d{4}-\d{2}-\d{2}/.test(selectedDate)) {
      const parts = selectedDate.slice(0, 10).split("-").map(Number);
      if (parts[0] && parts[1]) {
        return [parts[0], parts[1] - 1];
      }
    }
    const todayParts = todayDateKeyInTimeZone(resolvedTz).split("-").map(Number);
    const fallbackWall = getClinicWallClockParts(new Date(), resolvedTz);
    return [todayParts[0] ?? fallbackWall.year, (todayParts[1] ?? fallbackWall.month) - 1];
  }, [selectedDate, resolvedTz]);

  const [viewYear, setViewYear] = useState(() => initialYear);
  const [viewMonth, setViewMonth] = useState(() => initialMonth);

  useEffect(() => {
    setViewYear(initialYear);
    setViewMonth(initialMonth);
  }, [initialYear, initialMonth]);

  // Clinic load per day (active appointment counts) for fast O(1) lookup
  const clinicLoadMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of appointments) {
      if (!a.startsAt || a.status === "cancelled" || a.status === "no_show") continue;
      const dayIso = toDateTimeLocalValue
        ? toDateTimeLocalValue(a.startsAt, resolvedTz).slice(0, 10)
        : formatDateKeyInTimeZone(a.startsAt, resolvedTz);
      if (dayIso) {
        counts.set(dayIso, (counts.get(dayIso) ?? 0) + 1);
      }
    }
    return counts;
  }, [appointments, toDateTimeLocalValue, resolvedTz]);

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  // Build calendar matrix (42 cells: 6 rows of 7 days)
  const calendarCells = useMemo(() => {
    const firstDayOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    // Russian week: Monday=0, Sunday=6
    let startDayOfWeek = firstDayOfMonth.getUTCDay() - 1;
    if (startDayOfWeek === -1) startDayOfWeek = 6;

    const daysInCurrentMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const daysInPrevMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();

    const cells: {
      dateIso: string;
      dayNumber: number;
      isCurrentMonth: boolean;
      isToday: boolean;
      isSelected: boolean;
      hasAppointments: boolean;
      clinicLoadCount: number;
      loadLevel: "none" | "low" | "medium" | "high";
    }[] = [];

    const resolveLoadLevel = (count: number): "none" | "low" | "medium" | "high" => {
      if (count <= 0) return "none";
      if (count <= 3) return "low";
      if (count <= 7) return "medium";
      return "high";
    };

    const todayIso = todayDateKeyInTimeZone(resolvedTz);

    // 1. Previous month trailing days
    for (let i = startDayOfWeek - 1; i >= 0; i--) {
      const dayNum = daysInPrevMonth - i;
      const prevM = viewMonth === 0 ? 11 : viewMonth - 1;
      const prevY = viewMonth === 0 ? viewYear - 1 : viewYear;
      const mStr = String(prevM + 1).padStart(2, "0");
      const dStr = String(dayNum).padStart(2, "0");
      const iso = `${prevY}-${mStr}-${dStr}`;
      const clinicLoadCount = clinicLoadMap.get(iso) ?? 0;
      cells.push({
        dateIso: iso,
        dayNumber: dayNum,
        isCurrentMonth: false,
        isToday: iso === todayIso,
        isSelected: iso === selectedDate,
        hasAppointments: clinicLoadCount > 0,
        clinicLoadCount,
        loadLevel: resolveLoadLevel(clinicLoadCount),
      });
    }

    // 2. Current month days
    for (let dayNum = 1; dayNum <= daysInCurrentMonth; dayNum++) {
      const mStr = String(viewMonth + 1).padStart(2, "0");
      const dStr = String(dayNum).padStart(2, "0");
      const iso = `${viewYear}-${mStr}-${dStr}`;
      const clinicLoadCount = clinicLoadMap.get(iso) ?? 0;
      cells.push({
        dateIso: iso,
        dayNumber: dayNum,
        isCurrentMonth: true,
        isToday: iso === todayIso,
        isSelected: iso === selectedDate,
        hasAppointments: clinicLoadCount > 0,
        clinicLoadCount,
        loadLevel: resolveLoadLevel(clinicLoadCount),
      });
    }

    // 3. Next month leading days (fill up to 35 or 42 cells)
    const remaining = 35 - cells.length > 0 ? 35 - cells.length : (42 - cells.length > 0 ? 42 - cells.length : 0);
    for (let dayNum = 1; dayNum <= remaining; dayNum++) {
      const nextM = viewMonth === 11 ? 0 : viewMonth + 1;
      const nextY = viewMonth === 11 ? viewYear + 1 : viewYear;
      const mStr = String(nextM + 1).padStart(2, "0");
      const dStr = String(dayNum).padStart(2, "0");
      const iso = `${nextY}-${mStr}-${dStr}`;
      const clinicLoadCount = clinicLoadMap.get(iso) ?? 0;
      cells.push({
        dateIso: iso,
        dayNumber: dayNum,
        isCurrentMonth: false,
        isToday: iso === todayIso,
        isSelected: iso === selectedDate,
        hasAppointments: clinicLoadCount > 0,
        clinicLoadCount,
        loadLevel: resolveLoadLevel(clinicLoadCount),
      });
    }

    return cells;
  }, [viewYear, viewMonth, selectedDate, clinicLoadMap, resolvedTz]);

  return (
    <div
      className="schedule-mini-calendar p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] select-none text-xs"
      data-testid="schedule-mini-month-calendar"
    >
      {/* Month Header with Navigation */}
      <div className="flex items-center justify-between gap-1 mb-2">
        <span className="font-bold text-[13px] text-[var(--ink)] tracking-tight whitespace-nowrap">
          {`${MONTH_NAMES_RU[viewMonth]} ${viewYear}`}
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
          <DenteButton
            variant="ghost"
            size="sm"
            onClick={handlePrevMonth}
            title="Предыдущий месяц"
            aria-label="Предыдущий месяц"
            className="!px-0 !min-w-0 w-7 h-7"
            leftIcon={<ChevronLeft />}
          />
          <DenteButton
            variant="ghost"
            size="sm"
            onClick={handleNextMonth}
            title="Следующий месяц"
            aria-label="Следующий месяц"
            className="!px-0 !min-w-0 w-7 h-7"
            leftIcon={<ChevronRight />}
          />
        </div>
      </div>

      {/* Weekday Labels (Пн..Вс) */}
      <div className="grid grid-cols-7 gap-0.5 text-center mb-1">
        {WEEKDAYS_SHORT_RU.map((wd, i) => (
          <span
            key={wd}
            className={`text-[11px] leading-snug font-bold ${
              i >= 5 ? "text-[var(--bad-fg)]" : "text-[var(--muted)]"
            }`}
          >
            {wd}
          </span>
        ))}
      </div>

      {/* Days Grid */}
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {calendarCells.map((cell) => {
          const loadBarColor =
            cell.isSelected
              ? "bg-[var(--primary-fg)]"
              : cell.loadLevel === "high"
                ? "bg-[var(--bad-fg)]"
                : cell.loadLevel === "medium"
                  ? "bg-[var(--warn-fg)]"
                  : "bg-[var(--primary)]";
          const loadTintClass =
            showClinicLoad && !cell.isSelected && cell.isCurrentMonth
              ? cell.loadLevel === "high"
                ? "bg-[var(--bad-bg)]"
                : cell.loadLevel === "medium"
                  ? "bg-[var(--warn-bg)] border border-[var(--warn-fg)]/70"
                  : cell.loadLevel === "low"
                    ? "bg-[var(--teal-surface)]"
                    : ""
              : "";
          return (
            <DenteButton
              key={cell.dateIso}
              variant={cell.isSelected ? "primary" : "ghost"}
              size="sm"
              multiline
              onClick={() => onSelectDate(cell.dateIso)}
              data-clinic-load={cell.loadLevel}
              className={`!px-0 !py-0 !min-w-0 h-7 min-h-[28px] w-full justify-center ${
                !cell.isSelected && cell.isCurrentMonth
                  ? `${loadTintClass} text-[var(--ink)]`
                  : !cell.isSelected
                    ? "opacity-35 text-[var(--ink-muted)] border-transparent"
                    : "bg-[var(--primary)] text-[var(--primary-fg)] font-bold"
              } ${cell.isToday && !cell.isSelected ? "ring-1 ring-[var(--primary)]/70 font-bold" : ""}`}
              title={`${cell.dateIso}${cell.clinicLoadCount > 0 ? ` · записей: ${cell.clinicLoadCount}` : ""}`}
              aria-label={`Дата ${cell.dateIso}`}
            >
              <span className="flex flex-col items-center justify-center w-full text-center leading-none">
                <span className="text-[11px] leading-none tabular-nums whitespace-nowrap">{cell.dayNumber}</span>
                {cell.hasAppointments && (
                  <span
                    className={`mt-0.5 rounded-full ${
                      showClinicLoad ? "w-3 h-[3px]" : "w-1 h-1"
                    } ${loadBarColor}`}
                  />
                )}
              </span>
            </DenteButton>
          );
        })}
      </div>

      {showClinicLoad && (
        <div
          className="mt-2 pt-1.5 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] leading-snug text-[var(--ink-muted)]"
          data-testid="schedule-mini-calendar-load-legend"
        >
          <span className="text-[11px] text-[var(--muted)]">Загрузка дня:</span>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-1 rounded-full bg-[var(--primary)]" />
              мало
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-1 rounded-full bg-[var(--warn-fg)]" />
              средне
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-1 rounded-full bg-[var(--bad-fg)]" />
              плотно
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
