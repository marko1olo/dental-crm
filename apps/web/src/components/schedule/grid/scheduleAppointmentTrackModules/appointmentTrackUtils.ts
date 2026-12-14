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
  if (step === 15) return 42;
  if (step === 60) return 124;
  return 82;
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
