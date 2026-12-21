import React, { useEffect, useState, useMemo } from "react";
import {
  extractWallTimePartsInTimeZone,
  formatDateKeyInTimeZone,
  resolveValidIanaTimeZone,
} from "@dental/shared";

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
  // 18px pill half (9px) + 11px label half (5.5px) + ~17.5px breathing gap = 32px clearance
  return pixelDistance < 32;
}

export function getCurrentTimeInfo(
  dateKey: string,
  timezone?: string,
  nowInput?: Date,
): ClinicTimeInfo {
  const now = nowInput ?? new Date();
  const tz = resolveValidIanaTimeZone(timezone, "Europe/Moscow");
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
 * a compact pill strictly inside the time-axis gutter, a 6px border dot,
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
      {/* 1. Calm primary-accent time pill strictly inside left time-axis gutter */}
      <div
        className="absolute left-0 flex items-center justify-end pr-2 -translate-y-1/2 z-[20] pointer-events-auto"
        style={{ width: leftOffset }}
      >
        <span
          className="inline-flex h-[18px] items-center rounded-full bg-[var(--primary)] px-1.5 font-mono text-[10.5px] font-semibold leading-none text-white tabular-nums"
          title={`Сейчас в клинике: ${indicatorLayout.timeFormatted}`}
        >
          {indicatorLayout.timeFormatted}
        </span>
      </div>

      {/* 2. Small axis-edge tick pinned strictly on the gutter side (never cuts into card border) */}
      <div
        className="absolute -translate-y-1/2 -translate-x-full h-[2px] w-1.5 rounded-l-full bg-[var(--primary)] z-[2]"
        style={{ left: leftOffset }}
      />

      {/* 3. Calm 1px hairline across empty chair tracks (strictly underneath opaque z-[12] cards) */}
      <div
        className="relative z-[1] h-px bg-[var(--primary)]/50"
        style={{ marginLeft: leftOffset, width: `calc(100% - ${leftOffset})` }}
      />
    </div>
  );
};
