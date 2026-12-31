import {
  extractWallTimePartsInTimeZone,
  resolveClinicTimeZone,
  type Appointment,
} from "@dental/shared";
import type { ChairMaintenanceBlock } from "../../../utils/scheduleCollisionUtils";
import {
  QUANTUM_MINUTES,
  parseTimeToMinutes,
  snapMinutesTo15Min,
  type SnapMinutesBounds,
} from "./quantumTimeUtils";
import { isPlainRecord } from "../../../utils/typeGuards";

function readOptionalNumberProp(value: unknown, key: string): number | undefined {
  if (!isPlainRecord(value)) return undefined;
  const field = value[key];
  return typeof field === "number" && Number.isFinite(field) ? field : undefined;
}

function extractLocalDateKey(localDateTime: string): string {
  const tIdx = localDateTime.indexOf("T");
  return tIdx > 0 ? localDateTime.slice(0, tIdx) : localDateTime.slice(0, 10);
}

export interface QuantumIndexBuckets {
  chairOccupancy: Map<string, Map<number, Appointment | ChairMaintenanceBlock>>;
  doctorOccupancy: Map<string, Map<number, Appointment>>;
  patientOccupancy: Map<string, Map<number, Appointment>>;
  inactiveChairIds: Set<string>;
}

export function buildQuantumBuckets(
  dateKey: string,
  timezone: string,
  options: {
    appointments?: readonly Appointment[] | null | undefined;
    chairMaintenanceBlocks?: readonly ChairMaintenanceBlock[] | null | undefined;
    chairs?: ReadonlyArray<{ id: string; name?: string; active?: boolean }> | null | undefined;
    toDateTimeLocalValue?: ((iso: string, tz?: string | null) => string) | undefined;
    workdayStartMinutes?: number | undefined;
    workdayEndMinutes?: number | undefined;
  },
): QuantumIndexBuckets {
  const chairOccupancy = new Map<string, Map<number, Appointment | ChairMaintenanceBlock>>();
  const doctorOccupancy = new Map<string, Map<number, Appointment>>();
  const patientOccupancy = new Map<string, Map<number, Appointment>>();
  const inactiveChairIds = new Set<string>();

  const resolvedTz = resolveClinicTimeZone(timezone);
  const toLocal =
    options.toDateTimeLocalValue ??
    ((iso: string, tz?: string | null): string => {
      if (!iso) return "";
      const parts = extractWallTimePartsInTimeZone(iso, resolveClinicTimeZone(tz ?? resolvedTz));
      return parts ? `${parts.dateKey}T${parts.hm}` : "";
    });
  const bounds: SnapMinutesBounds | undefined =
    options.workdayStartMinutes !== undefined || options.workdayEndMinutes !== undefined
      ? {
          workdayStartMinutes: options.workdayStartMinutes,
          workdayEndMinutes: options.workdayEndMinutes,
        }
      : undefined;

  if (options.chairs) {
    for (const c of options.chairs) if (c.active === false) inactiveChairIds.add(c.id);
  }

  if (options.chairMaintenanceBlocks) {
    for (const block of options.chairMaintenanceBlocks) {
      if (!block.startsAt || !block.endsAt) continue;
      const localStart = toLocal(block.startsAt, resolvedTz);
      if (!localStart || extractLocalDateKey(localStart) !== dateKey) continue;
      const startMin = parseTimeToMinutes(localStart, resolvedTz);
      const rawDur = Math.round((Date.parse(block.endsAt) - Date.parse(block.startsAt)) / 60000);
      const safeDur = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 30;
      let cMap = chairOccupancy.get(block.chairId);
      if (!cMap) { cMap = new Map(); chairOccupancy.set(block.chairId, cMap); }
      const sStart = snapMinutesTo15Min(startMin, bounds);
      const sEnd = Math.max(
        sStart + QUANTUM_MINUTES,
        snapMinutesTo15Min(startMin + Math.max(QUANTUM_MINUTES, safeDur), bounds),
      );
      for (let q = sStart; q < sEnd; q += QUANTUM_MINUTES) cMap.set(q, block);
    }
  }

  if (options.appointments) {
    for (const appt of options.appointments) {
      if (appt.status === "cancelled" || appt.status === "no_show" || !appt.startsAt) continue;
      const localStart = toLocal(appt.startsAt, resolvedTz);
      if (!localStart || extractLocalDateKey(localStart) !== dateKey) continue;
      const startMin = parseTimeToMinutes(localStart, resolvedTz);
      const parsedDuration = readOptionalNumberProp(appt, "durationMinutes") ?? 0;
      const rawDur =
        parsedDuration ||
        Math.round((Date.parse(appt.endsAt) - Date.parse(appt.startsAt)) / 60000) ||
        30;
      const sStart = snapMinutesTo15Min(startMin, bounds);
      const sEnd = Math.max(
        sStart + QUANTUM_MINUTES,
        snapMinutesTo15Min(startMin + Math.max(QUANTUM_MINUTES, rawDur), bounds),
      );

      if (appt.chairId) {
        let m = chairOccupancy.get(appt.chairId);
        if (!m) { m = new Map(); chairOccupancy.set(appt.chairId, m); }
        for (let q = sStart; q < sEnd; q += QUANTUM_MINUTES) m.set(q, appt);
      }
      if (appt.doctorUserId) {
        let m = doctorOccupancy.get(appt.doctorUserId);
        if (!m) { m = new Map(); doctorOccupancy.set(appt.doctorUserId, m); }
        for (let q = sStart; q < sEnd; q += QUANTUM_MINUTES) m.set(q, appt);
      }
      if (appt.patientId) {
        let m = patientOccupancy.get(appt.patientId);
        if (!m) { m = new Map(); patientOccupancy.set(appt.patientId, m); }
        for (let q = sStart; q < sEnd; q += QUANTUM_MINUTES) m.set(q, appt);
      }
    }
  }

  return { chairOccupancy, doctorOccupancy, patientOccupancy, inactiveChairIds };
}
