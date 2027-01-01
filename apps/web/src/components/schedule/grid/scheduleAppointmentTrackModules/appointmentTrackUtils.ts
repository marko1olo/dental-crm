import type { Appointment } from "@dental/shared";
import type { ChairMaintenanceBlock } from "../../../../utils/scheduleCollisionUtils";
import type { SlotCellData } from "./types";
import { isPlainRecord } from "../../../../utils/typeGuards";

function readOptionalNumberProp(value: unknown, key: string): number | undefined {
  if (!isPlainRecord(value)) return undefined;
  const field = value[key];
  return typeof field === "number" && Number.isFinite(field) ? field : undefined;
}

export const DEFAULT_EMPTY_SLOT_CELL_DATA: SlotCellData = {
  cellAppointments: [],
  continuingAppointments: [],
  cellMaintenance: [],
};

export function calcBaseSlotHeightPx(gridStep?: number): number {
  const step = gridStep || 30;
  if (step === 15) return 32;
  if (step === 60) return 84;
  return 42;
}

export interface SmartGridScrollParams {
  readonly appointments: readonly Appointment[];
  readonly dateKey: string;
  readonly timeSlots: readonly string[];
  readonly gridStep: 15 | 30 | 60;
  readonly baseSlotHeightPx: number;
  readonly toDateTimeLocalValue: (iso: string, timezone?: string | null) => string;
  readonly timezone?: string | null | undefined;
  readonly viewportHeightPx?: number | undefined;
}

/**
 * Computes smart initial vertical scroll offset for the desktop schedule grid.
 * Keeps 08:00 visible when morning appointments (< 13:00) exist or the day is empty.
 * When the morning window (08:00–13:00) is empty and the first appointment starts at/after 13:00,
 * scrolls so the earliest appointment and ~3 hours of preceding context sit cleanly in frame.
 */
export function computeSmartGridInitialScrollTop({
  appointments,
  dateKey,
  timeSlots,
  gridStep,
  baseSlotHeightPx,
  toDateTimeLocalValue,
  timezone,
  viewportHeightPx = 680,
}: SmartGridScrollParams): number {
  if (!appointments.length || !timeSlots.length || baseSlotHeightPx <= 0) {
    return 0;
  }

  let earliestMin = Number.POSITIVE_INFINITY;
  for (const appt of appointments) {
    const status = String(appt.status ?? "").toLowerCase();
    if (status === "cancelled" || status === "no_show") continue;
    const localStr = toDateTimeLocalValue(appt.startsAt, timezone);
    if (!localStr || localStr.slice(0, 10) !== dateKey) continue;
    const hh = Number.parseInt(localStr.slice(11, 13), 10);
    const mm = Number.parseInt(localStr.slice(14, 16), 10);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
    const totalMin = hh * 60 + mm;
    if (totalMin < earliestMin) {
      earliestMin = totalMin;
    }
  }

  if (!Number.isFinite(earliestMin) || earliestMin < 13 * 60) {
    return 0;
  }

  const firstSlotMin = calcSlotStartMin(timeSlots[0] ?? "08:00");
  const earliestOffsetPx = ((earliestMin - firstSlotMin) / gridStep) * baseSlotHeightPx;
  const desiredTopOffsetPx = Math.min(
    Math.round((180 / gridStep) * baseSlotHeightPx),
    Math.round(viewportHeightPx * 0.55),
  );
  const rawScrollTop = Math.max(0, Math.round(earliestOffsetPx - desiredTopOffsetPx));
  const totalContentHeight = timeSlots.length * baseSlotHeightPx;
  const maxScrollTop = Math.max(0, totalContentHeight - viewportHeightPx);
  return Math.min(rawScrollTop, maxScrollTop);
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function isMorningSlot(slot: string): boolean {
  const h = Number.parseInt(slot.slice(0, 2), 10);
  return Number.isFinite(h) ? h < 14 : true;
}

export function calcSlotStartMin(hour: string): number {
  const [sH, sM] = hour.split(":").map(Number);
  return (sH ?? 0) * 60 + (sM ?? 0);
}

export function calcAppointmentsSpan(
  appointments: Appointment[],
  gridStep: number,
  slotsListLength: number,
  hIndex: number,
  slotStartMin?: number,
  toDateTimeLocalValue?: (iso: string, timezone?: string | null) => string,
  timezone?: string | null,
): number {
  const step = gridStep || 30;
  const maxSpan = Math.max(
    1,
    ...appointments.map((a) => {
      let duration = readOptionalNumberProp(a, "durationMinutes");
      if (!duration && a.startsAt && a.endsAt) {
        const diffMs = Date.parse(a.endsAt) - Date.parse(a.startsAt);
        if (!Number.isNaN(diffMs) && diffMs > 0) {
          duration = Math.round(diffMs / 60000);
        }
      }
      let offsetMin = 0;
      if (slotStartMin !== undefined && toDateTimeLocalValue && a.startsAt) {
        const localStr = toDateTimeLocalValue(a.startsAt, timezone);
        const hh = Number.parseInt(localStr.slice(11, 13), 10);
        const mm = Number.parseInt(localStr.slice(14, 16), 10);
        if (Number.isFinite(hh) && Number.isFinite(mm)) {
          offsetMin = Math.max(0, Math.min(step - 1, hh * 60 + mm - slotStartMin));
        }
      }
      return Math.max(1, Math.ceil((offsetMin + (duration || 30)) / step));
    }),
  );
  return Math.min(maxSpan, slotsListLength - hIndex);
}

export function calcMaintenanceDuration(mBlock: ChairMaintenanceBlock): number {
  return mBlock.startsAt && mBlock.endsAt
    ? Math.round(
        (Date.parse(mBlock.endsAt) - Date.parse(mBlock.startsAt)) / 60000,
      )
    : 30;
}

export function getMaintenanceReasonLabel(mBlock: ChairMaintenanceBlock): string {
  return (
    mBlock.note ||
    (mBlock.reason === "sanitation"
      ? "Санитарная обработка"
      : mBlock.reason === "tech_break"
        ? "Технический перерыв"
        : mBlock.reason === "maintenance"
          ? "Техобслуживание"
          : mBlock.reason)
  );
}
