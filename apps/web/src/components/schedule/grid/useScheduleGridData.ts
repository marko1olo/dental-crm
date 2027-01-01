import { useMemo } from "react";
import {
  type Appointment,
  type Chair,
  type Dashboard,
  type EmergencyReserveSlot,
  type DoctorShiftSchedule,
  type StaffMember,
  calculateEmergencyReserveSlots,
  areIntervalsOverlapping,
} from "@dental/shared";
import { DEFAULT_SOLO_CHAIR } from "./gridConstants";
import {
  calculateDailyChairDoctorTally,
  deriveClinicWorkingHours,
} from "../freeSlotsModules";
import type { ChairMaintenanceBlock } from "../../../utils/scheduleCollisionUtils";
import { buildLabOrderLookupMaps } from "../appointmentCardHelpers";
import { isPlainRecord } from "../../../utils/typeGuards";

function readApptProp(value: unknown, key: string): unknown {
  return isPlainRecord(value) ? value[key] : undefined;
}

export interface ExtendedAppointmentProps {
  readonly durationMinutes?: number | undefined;
  readonly isCito?: boolean | undefined;
  readonly isEmergency?: boolean | undefined;
}

export type GridAppointment = Appointment & ExtendedAppointmentProps;

export interface UseScheduleGridDataProps {
  appointments: Appointment[];
  dateKey: string;
  toDateTimeLocalValue: (iso: string, timezone?: string | null) => string;
  timezone: string;
  timeSlots: string[];
  effectiveChairs: Chair[];
  gridStep: 15 | 30 | 60;
  effectiveMaintenanceBlocks: ChairMaintenanceBlock[];
  selectedDoctorId?: string | null | undefined;
  doctors: StaffMember[];
  dashboard: Dashboard;
}

export function useScheduleGridData({
  appointments = [],
  dateKey,
  toDateTimeLocalValue,
  timezone,
  timeSlots,
  effectiveChairs,
  gridStep,
  effectiveMaintenanceBlocks,
  selectedDoctorId,
  doctors,
  dashboard,
}: UseScheduleGridDataProps) {
  // Group appointments by chair and day
  const dayAppointments = useMemo(() => {
    const safeAppts = appointments || [];
    return safeAppts.filter((a) => {
      const localDate = toDateTimeLocalValue
        ? toDateTimeLocalValue(a.startsAt, timezone).slice(0, 10)
        : a.startsAt.slice(0, 10);
      return localDate === dateKey;
    });
  }, [appointments, dateKey, toDateTimeLocalValue, timezone]);

  // Low-Spec Laptop Optimization: Precalculate slot minutes for dayAppointments
  // to eliminate 16,000+ date parsing calls in the nested timeSlots.map x effectiveChairs.map loop
  const parsedDayAppointments = useMemo(() => {
    return dayAppointments.map((a) => {
      const startStr = toDateTimeLocalValue
        ? toDateTimeLocalValue(a.startsAt, timezone).slice(11, 16)
        : a.startsAt.slice(11, 16);
      const [sH, sM] = startStr.split(":").map(Number);
      const startMin = (sH ?? 0) * 60 + (sM ?? 0);

      const rawDurVal = readApptProp(a, "durationMinutes");
      const rawDuration = typeof rawDurVal === "number" && Number.isFinite(rawDurVal) ? rawDurVal : 0;
      let endMin: number;
      if (a.endsAt) {
        const endStr = toDateTimeLocalValue
          ? toDateTimeLocalValue(a.endsAt, timezone).slice(11, 16)
          : a.endsAt.slice(11, 16);
        const [eH, eM] = endStr.split(":").map(Number);
        const parsedEnd = (eH ?? 0) * 60 + (eM ?? 0);
        endMin = parsedEnd > startMin ? parsedEnd : startMin + (rawDuration || 30);
      } else {
        endMin = startMin + (rawDuration || 30);
      }

      return {
        appointment: a,
        chairId: a.chairId,
        startMin,
        endMin,
      };
    });
  }, [dayAppointments, toDateTimeLocalValue, timezone]);

  // Precalculate maintenance block minutes for dateKey
  const parsedDayMaintenanceBlocks = useMemo(() => {
    const safeBlocks = effectiveMaintenanceBlocks || [];
    return safeBlocks
      .filter((m) => {
        const mDate = m.startsAt
          ? toDateTimeLocalValue
            ? toDateTimeLocalValue(m.startsAt, timezone).slice(0, 10)
            : m.startsAt.slice(0, 10)
          : dateKey;
        return mDate === dateKey;
      })
      .map((m) => {
        const mTime = m.startsAt
          ? toDateTimeLocalValue
            ? toDateTimeLocalValue(m.startsAt, timezone).slice(11, 16)
            : m.startsAt.slice(11, 16)
          : "13:00";
        const [mH, mM] = mTime.split(":").map(Number);
        const startMin = (mH ?? 0) * 60 + (mM ?? 0);
        const mEndTime = m.endsAt
          ? toDateTimeLocalValue
            ? toDateTimeLocalValue(m.endsAt, timezone).slice(11, 16)
            : m.endsAt.slice(11, 16)
          : "";
        const [eH, eM] = mEndTime ? mEndTime.split(":").map(Number) : [NaN, NaN];
        const parsedEndMin =
          Number.isFinite(eH) && Number.isFinite(eM) ? (eH ?? 0) * 60 + (eM ?? 0) : startMin + 60;
        const endMin = parsedEndMin > startMin ? parsedEndMin : startMin + gridStep;
        return {
          block: m,
          chairId: m.chairId,
          startMin,
          endMin,
        };
      });
  }, [effectiveMaintenanceBlocks, dateKey, toDateTimeLocalValue, timezone]);

  // Low-Spec Celeron & HDD 5400 RPM Optimization:
  // O(N * span + S * C) Slot Lookup Maps by `${chairId}_${slotStartMin}` and `${doctorId}_${timeSlot}`
  // using direct minute-index arithmetic instead of O(N * S * C) nested loops & string splitting.
  const { chairSlotCellMap, doctorSlotMap } = useMemo(() => {
    const chairMap = new Map<
      string,
      {
        cellAppointments: Appointment[];
        continuingAppointments: Appointment[];
        cellMaintenance: NonNullable<
          typeof effectiveMaintenanceBlocks
        >[number][];
      }
    >();

    const docMap = new Map<string, Appointment[]>();
    const parsedSlotMins = new Int32Array(timeSlots.length);
    const slotMinuteToIndex = new Map<number, number>();

    // Pre-populate empty slot containers & minute index once
    for (let i = 0; i < timeSlots.length; i += 1) {
      const hour = timeSlots[i];
      if (!hour) continue;
      const slotStartMin =
        Number.parseInt(hour.slice(0, 2), 10) * 60 +
        Number.parseInt(hour.slice(3, 5), 10);
      parsedSlotMins[i] = slotStartMin;
      slotMinuteToIndex.set(slotStartMin, i);

      for (const chair of effectiveChairs) {
        chairMap.set(`${chair.id}_${slotStartMin}`, {
          cellAppointments: [],
          continuingAppointments: [],
          cellMaintenance: [],
        });
      }
    }

    const firstSlotMin = parsedSlotMins.length > 0 ? (parsedSlotMins[0] ?? 0) : 0;
    const validChairIds = new Set(effectiveChairs.map((c) => c.id));
    const soloChairIds = effectiveChairs
      .filter((c) => c.id === DEFAULT_SOLO_CHAIR.id)
      .map((c) => c.id);
    const fallbackChairId = effectiveChairs[0]?.id;

    const resolveTargetChairIds = (chairId: string | null | undefined): string[] => {
      const resolved = chairId && validChairIds.has(chairId) ? chairId : fallbackChairId;
      if (soloChairIds.length === 0) {
        return resolved ? [resolved] : [];
      }
      if (!resolved || soloChairIds.includes(resolved)) {
        return soloChairIds;
      }
      return [...soloChairIds, resolved];
    };

    const resolveSlotIndex = (minute: number): number => {
      if (parsedSlotMins.length === 0 || gridStep <= 0) return -1;
      const offset = minute - firstSlotMin;
      const approxIdx = Math.floor(offset / gridStep);
      if (approxIdx >= 0 && approxIdx < parsedSlotMins.length) {
        const sMin = parsedSlotMins[approxIdx] ?? 0;
        if (minute >= sMin && minute < sMin + gridStep) return approxIdx;
      }
      // Fallback for non-uniform slot arrays
      for (let i = 0; i < parsedSlotMins.length; i += 1) {
        const sMin = parsedSlotMins[i] ?? 0;
        if (minute >= sMin && minute < sMin + gridStep) return i;
      }
      return -1;
    };

    // Single O(N * span) pass over parsedDayAppointments (Zero .filter() GC pressure)
    for (const p of parsedDayAppointments) {
      const a = p.appointment;
      // Blind-spot radar: Cancelled appointments liberate their slot immediately on the grid
      if (a.status === "cancelled") {
        continue;
      }
      const docId = a.doctorUserId || "unassigned";
      const targetChairs = resolveTargetChairIds(p.chairId);
      const startSlotIdx = resolveSlotIndex(p.startMin);

      if (startSlotIdx >= 0) {
        const startSlotMin = parsedSlotMins[startSlotIdx] ?? 0;
        const startHour = timeSlots[startSlotIdx];
        for (const cId of targetChairs) {
          const cell = chairMap.get(`${cId}_${startSlotMin}`);
          if (cell) cell.cellAppointments.push(a);
        }
        if (startHour) {
          const docKey = `${docId}_${startHour}`;
          let docList = docMap.get(docKey);
          if (!docList) {
            docList = [];
            docMap.set(docKey, docList);
          }
          docList.push(a);
        }
      }

      // Mark continuing slots strictly from first slot strictly after startMin until endMin
      const firstContIdx =
        startSlotIdx >= 0
          ? startSlotIdx + 1
          : Math.max(0, Math.ceil((p.startMin - firstSlotMin) / gridStep));
      for (let idx = firstContIdx; idx < parsedSlotMins.length; idx += 1) {
        const slotStartMin = parsedSlotMins[idx] ?? 0;
        if (slotStartMin >= p.endMin) break;
        if (p.startMin < slotStartMin && p.endMin > slotStartMin) {
          for (const cId of targetChairs) {
            const cell = chairMap.get(`${cId}_${slotStartMin}`);
            if (cell) cell.continuingAppointments.push(a);
          }
        }
      }
    }

    // Single O(M * span) pass over parsedDayMaintenanceBlocks (Zero .filter() GC pressure)
    for (const m of parsedDayMaintenanceBlocks) {
      if (m.block.isReservation) {
        const firstIdx = Math.max(
          0,
          Math.floor((m.startMin - firstSlotMin) / gridStep),
        );
        for (let idx = firstIdx; idx < parsedSlotMins.length; idx += 1) {
          const slotStartMin = parsedSlotMins[idx] ?? 0;
          if (slotStartMin >= m.endMin) break;
          if (m.startMin < slotStartMin + gridStep && m.endMin > slotStartMin) {
            const cell = chairMap.get(`${m.chairId}_${slotStartMin}`);
            if (cell) cell.cellMaintenance.push(m.block);
          }
        }
      } else {
        const startIdx = resolveSlotIndex(m.startMin);
        if (startIdx >= 0) {
          const slotStartMin = parsedSlotMins[startIdx] ?? 0;
          const cell = chairMap.get(`${m.chairId}_${slotStartMin}`);
          if (cell) cell.cellMaintenance.push(m.block);
        }
      }
    }

    return { chairSlotCellMap: chairMap, doctorSlotMap: docMap };
  }, [
    timeSlots,
    effectiveChairs,
    parsedDayAppointments,
    parsedDayMaintenanceBlocks,
    gridStep,
  ]);

  // Calculate dedicated 30-min emergency reserve buffers per doctor shift
  const emergencyReserveSlots = useMemo(() => {
    const targetDocs = selectedDoctorId
      ? doctors.filter((d) => d.id === selectedDoctorId)
      : doctors;

    const mappedEmergencyAppts = dayAppointments.map((a) => {
      const isCitoFlag = readApptProp(a, "isCito") === true || readApptProp(a, "isEmergency") === true;
      return {
        id: a.id,
        clinicId:
          dashboard?.clinicSettings?.profile?.organizationId || "",
        doctorId: a.doctorUserId || "",
        cabinetId: a.chairId || "",
        patientId: a.patientId || "",
        startTime: a.startsAt,
        endTime: a.endsAt,
        status: a.status ?? "planned",
        isEmergency: Boolean(isCitoFlag || a.isCito),
      };
    });

    const slots: EmergencyReserveSlot[] = [];
    for (const doc of targetDocs) {
      const shift: DoctorShiftSchedule = {
        id: `shift-${doc.id}-${dateKey}`,
        clinicId:
          dashboard?.clinicSettings?.profile?.organizationId || "",
        doctorId: doc.id,
        doctorFullName: doc.fullName,
        shiftDate: dateKey,
        startTime: `${dateKey}T08:00:00.000Z`,
        endTime: `${dateKey}T20:00:00.000Z`,
        isEmergencyReserveEnabled: true,
        emergencyReserveMinutes: 30,
      };
      const res = calculateEmergencyReserveSlots(shift, mappedEmergencyAppts);
      slots.push(...res);
    }
    return slots;
  }, [
    dashboard?.clinicSettings?.profile,
    selectedDoctorId,
    doctors,
    dateKey,
    dayAppointments,
  ]);

  const emergencyReserveHourSet = useMemo(() => {
    const hours = new Set<string>();
    for (const slot of emergencyReserveSlots) {
      const startTime = typeof slot.startTime === "string" ? slot.startTime : "";
      if (!startTime) continue;
      const rHour = toDateTimeLocalValue(startTime, timezone).slice(11, 13);
      if (rHour) hours.add(rHour);
    }
    return hours;
  }, [emergencyReserveSlots, toDateTimeLocalValue, timezone]);

  // Calculate cross-chair and intra-chair collisions on the active date via O(N log N) sweep-line
  const collisionMap = useMemo(() => {
    const collisions = new Map<
      string,
      {
        sameDoctor: boolean;
        sameChair: boolean;
        sameAssistant: boolean;
        samePatient: boolean;
        conflictWith: string;
      }
    >();
    const occupyingAppointments = dayAppointments
      .filter((a) => a.status !== "cancelled" && a.status !== "no_show")
      .map((a) => ({
        appt: a,
        sMs: Date.parse(a.startsAt),
        eMs: Date.parse(a.endsAt),
      }))
      .filter((item) => Number.isFinite(item.sMs) && Number.isFinite(item.eMs))
      .sort((a, b) => a.sMs - b.sMs);

    for (let i = 0; i < occupyingAppointments.length; i += 1) {
      const item1 = occupyingAppointments[i];
      if (!item1) continue;
      const a1 = item1.appt;
      const s1 = item1.sMs;
      const e1 = item1.eMs;

      for (let j = i + 1; j < occupyingAppointments.length; j += 1) {
        const item2 = occupyingAppointments[j];
        if (!item2) continue;
        // Sorted by start time: once s2 >= e1, no subsequent appointment can overlap [s1, e1)
        if (item2.sMs >= e1) break;
        const a2 = item2.appt;
        const s2 = item2.sMs;
        const e2 = item2.eMs;

        const isOverlapping = areIntervalsOverlapping(s1, e1, s2, e2);
        if (isOverlapping) {
          const sameDoctor = Boolean(
            a1.doctorUserId && a1.doctorUserId === a2.doctorUserId,
          );
          const sameChair = Boolean(a1.chairId && a1.chairId === a2.chairId);
          const sameAssistant = Boolean(
            a1.assistantUserId && a1.assistantUserId === a2.assistantUserId,
          );
          const samePatient = Boolean(
            a1.patientId && a1.patientId === a2.patientId,
          );

          if (sameDoctor || sameChair || sameAssistant || samePatient) {
            const prev1 = collisions.get(a1.id);
            collisions.set(a1.id, {
              sameDoctor: Boolean(prev1?.sameDoctor || sameDoctor),
              sameChair: Boolean(prev1?.sameChair || sameChair),
              sameAssistant: Boolean(prev1?.sameAssistant || sameAssistant),
              samePatient: Boolean(prev1?.samePatient || samePatient),
              conflictWith: a2.id,
            });
            const prev2 = collisions.get(a2.id);
            collisions.set(a2.id, {
              sameDoctor: Boolean(prev2?.sameDoctor || sameDoctor),
              sameChair: Boolean(prev2?.sameChair || sameChair),
              sameAssistant: Boolean(prev2?.sameAssistant || sameAssistant),
              samePatient: Boolean(prev2?.samePatient || samePatient),
              conflictWith: a1.id,
            });
          }
        }
      }
    }
    return collisions;
  }, [dayAppointments]);

  const patientLookupMap = useMemo(() => {
    const map = new Map<string, Dashboard["patients"][number]>();
    for (const p of dashboard?.patients ?? []) {
      if (p.id) map.set(p.id, p);
    }
    return map;
  }, [dashboard?.patients]);

  const staffLookupMap = useMemo(() => {
    const map = new Map<
      string,
      NonNullable<Dashboard["clinicSettings"]>["staff"][number]
    >();
    for (const s of dashboard?.clinicSettings?.staff ?? []) {
      if (s.id) map.set(s.id, s);
    }
    return map;
  }, [dashboard?.clinicSettings?.staff]);

  const dailyTally = useMemo(() => {
    // Занятость кресел считается против реального рабочего окна клиники из
    // настроек профиля, а не против константы 9:00–20:00.
    const workingWindow = deriveClinicWorkingHours(dashboard);
    const chairsToPass =
      dashboard?.clinicSettings?.chairs &&
      dashboard.clinicSettings.chairs.length > 0
        ? dashboard.clinicSettings.chairs
        : effectiveChairs;
    const staffList = dashboard?.clinicSettings?.staff ?? doctors;

    return calculateDailyChairDoctorTally({
      dateKey,
      appointments,
      chairs: chairsToPass,
      doctors: staffList,
      clinicTimezone: timezone,
      clinicStartHour: workingWindow.clinicStartHour,
      clinicEndHour: workingWindow.clinicEndHour,
    });
  }, [
    dateKey,
    appointments,
    dashboard,
    dashboard?.clinicSettings?.chairs,
    effectiveChairs,
    dashboard?.clinicSettings?.staff,
    doctors,
    timezone,
  ]);

	const labOrderLookupMap = useMemo(
		() => buildLabOrderLookupMaps(dashboard?.labOrders),
		[dashboard?.labOrders],
	);

  return {
    dayAppointments,
    parsedDayAppointments,
    parsedDayMaintenanceBlocks,
    chairSlotCellMap,
    doctorSlotMap,
    emergencyReserveSlots,
    emergencyReserveHourSet,
    collisionMap,
    patientLookupMap,
    staffLookupMap,
    labOrderLookupMap,
    dailyTally,
  };
}
