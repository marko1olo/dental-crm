import { useMemo } from "react";
import type { Appointment } from "@dental/shared";
import {
  MIN_VISIBLE_GAP_MINUTES,
  timeOccupyingAppointmentStatuses,
} from "../scheduleDayGrouping";
import type { TimelineItem } from "./scheduleMobileAgendaTypes";

export interface UseMobileTimelineItemsParams {
  filteredDayAppointments: Appointment[];
  toDateTimeLocalValue: (iso: string, tz?: string) => string;
  timezone: string;
}

export function useMobileTimelineItems({
  filteredDayAppointments,
  toDateTimeLocalValue,
  timezone,
}: UseMobileTimelineItemsParams): TimelineItem[] {
  return useMemo(() => {
    const items: TimelineItem[] = [];
    if (filteredDayAppointments.length === 0) return items;

    let occupiedUntilMs: number | null = null;
    let occupiedUntilIso = "";
    let occupiedUntilLocal = "";

    for (const current of filteredDayAppointments) {
      const currentStartLocal = toDateTimeLocalValue(current.startsAt, timezone);
      const currentEndLocal = toDateTimeLocalValue(current.endsAt, timezone);
      const startMs = Date.parse(current.startsAt);
      const endMs = Date.parse(current.endsAt);
      const durationMinutes =
        Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
          ? Math.max(15, Math.round((endMs - startMs) / 60000))
          : 30;
      const occupies = timeOccupyingAppointmentStatuses.has(current.status);
      const measurable =
        Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs;

      if (occupies && measurable && occupiedUntilMs !== null) {
        const gapMinutes = Math.round((startMs - occupiedUntilMs) / 60000);
        if (gapMinutes >= MIN_VISIBLE_GAP_MINUTES) {
          items.push({
            type: "gap",
            startsAt: occupiedUntilIso,
            endsAt: current.startsAt,
            durationMinutes: gapMinutes,
            startsAtLocal: occupiedUntilLocal.slice(11, 16),
            endsAtLocal: currentStartLocal.slice(11, 16),
          });
        }
      }

      items.push({
        type: "appointment",
        appointment: current,
        startsAtLocal: currentStartLocal.slice(11, 16),
        endsAtLocal: currentEndLocal.slice(11, 16),
        durationMinutes,
      });

      if (occupies && measurable && (occupiedUntilMs === null || endMs > occupiedUntilMs)) {
        occupiedUntilMs = endMs;
        occupiedUntilIso = current.endsAt;
        occupiedUntilLocal = currentEndLocal;
      }
    }
    return items;
  }, [filteredDayAppointments, toDateTimeLocalValue, timezone]);
}
