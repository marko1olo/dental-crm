import React, { useEffect, useState, useMemo } from "react";
import {
  extractWallTimePartsInTimeZone,
  formatDateKeyInTimeZone,
  resolveValidIanaTimeZone,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";

export interface ClinicTimeInfo {
  readonly isToday: boolean;
  readonly currentTotalMinutes: number;
  readonly timeFormatted: string;
}

export interface ScheduleCurrentTimeIndicatorProps {
  timeSlots: string[];
  gridStep: number;
  dateKey: string;
  timezone?: string;
  baseSlotHeightPx?: number;
  leftOffset?: string;
  now?: Date | undefined;
  timeInfoOverride?: ClinicTimeInfo | undefined;
}

function parseSlotMinutes(slot: string): number {
  const [hStr, mStr] = slot.split(":");
  const h = Number.parseInt(hStr || "0", 10);
  const m = Number.parseInt(mStr || "0", 10);
  return h * 60 + m;
}

export function shouldHideTimeAxisLabel(
  slotHour: string,
  activeMinutes: number | null,
  gridStep: number,
  baseSlotHeightPx: number,
): boolean {
  if (activeMinutes === null || gridStep <= 0 || baseSlotHeightPx <= 0) return false;
  const slotMin = parseSlotMinutes(slotHour);
  const pixelDistance = (Math.abs(slotMin - activeMinutes) / gridStep) * baseSlotHeightPx;
  // 18px pill half (9px) + 12px axis label half (6px) + 3px breathing clearance = 18px
  return pixelDistance < 18;
}

export function getCurrentTimeInfo(
  dateKey: string,
  timezone?: string,
  nowInput?: Date,
): ClinicTimeInfo {
  const now = nowInput ?? new Date();
  const tz = resolveValidIanaTimeZone(timezone, DEFAULT_CLINIC_TIMEZONE);
  const wall = extractWallTimePartsInTimeZone(now, tz);
  const todayStr = wall?.dateKey ?? formatDateKeyInTimeZone(now, tz);
  const nowHours = wall?.hours ?? 0;
  const nowMinutes = wall?.minutes ?? 0;

  const isToday = !dateKey || dateKey === "today" || dateKey === todayStr;
  const currentTotalMinutes = nowHours * 60 + nowMinutes;
  const timeFormatted = `${String(nowHours).padStart(2, "0")}:${String(nowMinutes).padStart(2, "0")}`;

  return { isToday, currentTotalMinutes, timeFormatted };
}

const STATIC_NO_TICK_DATE = new Date(0);

export function useClinicTimeInfo(
  dateKey: string,
  timezone?: string,
  now?: Date,
): ClinicTimeInfo {
  const [timeInfo, setTimeInfo] = useState<ClinicTimeInfo>(() =>
    getCurrentTimeInfo(dateKey, timezone, now),
  );

  useEffect(() => {
    setTimeInfo(getCurrentTimeInfo(dateKey, timezone, now));
    if (now) return undefined;
    const interval = setInterval(() => {
      setTimeInfo(getCurrentTimeInfo(dateKey, timezone));
    }, 30_000);
    const unrefFn = typeof interval === "object" && interval !== null ? Reflect.get(interval, "unref") : undefined;
    if (typeof unrefFn === "function") {
      Reflect.apply(unrefFn, interval, []);
    }
    return () => clearInterval(interval);
  }, [dateKey, timezone, now]);

  return timeInfo;
}

/**
 * ScheduleCurrentTimeIndicator — calm clinical current-time anchor.
 * Uses the clinic primary accent instead of emergency red:
 * a sticky compact pill strictly inside the time-axis gutter, a 6px × 2px gutter tick,
 * and a 1px hairline that runs strictly behind opaque appointment cards.
 */
export const ScheduleCurrentTimeIndicator: React.FC<ScheduleCurrentTimeIndicatorProps> = ({
  timeSlots,
  gridStep,
  dateKey,
  timezone,
  baseSlotHeightPx = 52,
  leftOffset = "clamp(88px, 6.5vw, 96px)",
  now,
  timeInfoOverride,
}) => {
  const ownedTimeInfo = useClinicTimeInfo(
    dateKey,
    timezone,
    timeInfoOverride ? (now ?? STATIC_NO_TICK_DATE) : now,
  );
  const timeInfo = timeInfoOverride ?? ownedTimeInfo;

  const indicatorLayout = useMemo(() => {
    if (!timeInfo.isToday || timeSlots.length === 0) return null;

    const firstSlot = timeSlots[0];
    const lastSlot = timeSlots[timeSlots.length - 1];
    if (!firstSlot || !lastSlot) return null;

    const firstSlotMinutes = parseSlotMinutes(firstSlot);
    const lastSlotMinutes = parseSlotMinutes(lastSlot);
    const totalSlotRangeEnd = lastSlotMinutes + gridStep;

    const currentMinutes = timeInfo.currentTotalMinutes;
    if (currentMinutes < firstSlotMinutes || currentMinutes > totalSlotRangeEnd) {
      return null;
    }

    const slotIndex = Math.min(
      timeSlots.length - 1,
      Math.max(0, Math.floor((currentMinutes - firstSlotMinutes) / gridStep)),
    );
    const slotStartMin = firstSlotMinutes + slotIndex * gridStep;
    const minutesIntoSlot = currentMinutes - slotStartMin;
    const fraction = Math.max(0, Math.min(1, minutesIntoSlot / gridStep));

    return {
      rowIndex: slotIndex + 1,
      offsetPx: fraction * baseSlotHeightPx,
      timeFormatted: timeInfo.timeFormatted,
    };
  }, [timeInfo, timeSlots, gridStep, baseSlotHeightPx]);

  if (!indicatorLayout) return null;

  const clampPillTop = indicatorLayout.rowIndex === 1 && indicatorLayout.offsetPx < 10;

  return (
    <div
      className="schedule-current-time-indicator pointer-events-none relative w-full flex items-center select-none"
      style={{
        gridColumn: "1 / -1",
        gridRow: indicatorLayout.rowIndex,
        height: 0,
        marginTop: `${indicatorLayout.offsetPx}px`,
      }}
      data-testid="schedule-current-time-indicator"
      data-time-formatted={indicatorLayout.timeFormatted}
      role="presentation"
      aria-hidden="true"
    >
      {/* 1. Sticky primary-accent time pill + axis-edge tick locked inside left time-axis gutter */}
      <div
        className={`sticky left-0 shrink-0 flex items-center justify-end pr-2 z-[20] pointer-events-auto ${
          clampPillTop ? "translate-y-0" : "-translate-y-1/2"
        }`}
        style={{ width: leftOffset }}
      >
        <span
          className="inline-flex h-[18px] items-center rounded-full bg-[var(--primary)] px-1.5 font-mono text-[11px] font-semibold leading-[1.18] text-[var(--primary-fg)] tabular-nums shadow-2xs"
          title={`Сейчас в клинике: ${indicatorLayout.timeFormatted}`}
        >
          {indicatorLayout.timeFormatted}
        </span>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-px top-1/2 -translate-y-1/2 h-[2px] w-1.5 rounded-l-full bg-[var(--primary)]"
        />
      </div>

      {/* 2. Calm 1px hairline across empty chair tracks (strictly underneath opaque z-[12] cards) */}
      <div className="relative z-[1] h-px flex-1 min-w-0 bg-[var(--primary)]/45 dark:bg-[var(--primary)]/60" />
    </div>
  );
};
