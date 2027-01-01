import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Dashboard } from "@dental/shared";
import { generateTimeSlots } from "./gridSlotMath";
import { deriveClinicWorkingHours } from "../freeSlotsModules";
import { useScheduleChairDuty } from "./useScheduleChairDuty";
import { useScheduleAppointmentInteractions } from "./useScheduleAppointmentInteractions";
import { useScheduleGridData } from "./useScheduleGridData";
import { useScheduleTimeReservations } from "./useScheduleTimeReservations";
import type { ScheduleGridProps } from "./gridTypes";

const EMPTY_APPOINTMENTS: NonNullable<ScheduleGridProps["appointments"]> = [];
const DEFAULT_TO_DATE_TIME_LOCAL = (iso: string): string => (iso ? iso.slice(0, 16) : "");

export interface AppointmentDateSpan {
  readonly startMin: number;
  readonly endMin: number;
  readonly startLabel: string;
  readonly startsBeforeDay: boolean;
  readonly endsAfterDay: boolean;
}

/**
 * Computes the occupied minute interval [startMin, endMin] of an appointment on `dateKey`
 * in clinic timezone, properly handling cross-midnight appointments (e.g. 23:30–00:30).
 * Returns null if the appointment does not occupy any minute of `dateKey`.
 */
export function resolveAppointmentSpanOnDate(
  appt: { readonly startsAt?: string | null | undefined; readonly endsAt?: string | null | undefined },
  dateKey: string,
  toDateTimeLocalValue: ((iso: string, timezone?: string | null) => string) | undefined,
  timezone: string | undefined,
): AppointmentDateSpan | null {
  if (!appt.startsAt) return null;
  const formatLocal = (iso: string): string =>
    toDateTimeLocalValue ? toDateTimeLocalValue(iso, timezone) : iso.slice(0, 16);
  const localStart = formatLocal(appt.startsAt);
  if (!localStart || localStart.length < 16) return null;
  const sDate = localStart.slice(0, 10);
  const sH = Number.parseInt(localStart.slice(11, 13), 10);
  const sM = Number.parseInt(localStart.slice(14, 16), 10);
  if (!Number.isFinite(sH) || !Number.isFinite(sM)) return null;

  const localEnd = appt.endsAt ? formatLocal(appt.endsAt) : "";
  const hasValidEnd = Boolean(localEnd && localEnd.length >= 16);
  const eDate = hasValidEnd ? localEnd.slice(0, 10) : sDate;
  const eH = hasValidEnd ? Number.parseInt(localEnd.slice(11, 13), 10) : Number.NaN;
  const eM = hasValidEnd ? Number.parseInt(localEnd.slice(14, 16), 10) : 0;

  if (sDate > dateKey) return null;
  if (eDate < dateKey) return null;
  if (!hasValidEnd && sDate !== dateKey) return null;
  if (eDate === dateKey && eDate > sDate && Number.isFinite(eH) && eH === 0 && eM === 0) {
    return null;
  }

  const startsBeforeDay = sDate < dateKey;
  const endsAfterDay = eDate > dateKey;
  const startMin = startsBeforeDay ? 0 : sH * 60 + sM;
  const rawEndMin = Number.isFinite(eH) && Number.isFinite(eM) ? eH * 60 + eM : startMin + 30;
  const endMin = endsAfterDay
    ? 24 * 60
    : rawEndMin > startMin
      ? rawEndMin
      : Math.min(24 * 60, startMin + 30);

  return {
    startMin,
    endMin,
    startLabel: startsBeforeDay ? "00:00" : localStart.slice(11, 16),
    startsBeforeDay,
    endsAfterDay,
  };
}

export function useScheduleGridController(props: ScheduleGridProps) {
  const {
    dashboard,
    dateKey,
    appointments = EMPTY_APPOINTMENTS,
    patientName: propPatientName,
    getPatientName: propGetPatientName,
    formatTime,
    toDateTimeLocalValue = DEFAULT_TO_DATE_TIME_LOCAL,
    selectedChairId,
    selectedDoctorId,
    onAppointmentMove,
    onQuickStatusChange,
  } = props;

  const patientName = useCallback(
    (patients: Dashboard["patients"] | undefined, id: string | null): string => {
      if (propPatientName) return propPatientName(patients ?? [], id);
      if (propGetPatientName) return propGetPatientName(patients ?? [], id);
      return "Пациент";
    },
    [propPatientName, propGetPatientName],
  );
  const timezone = dashboard?.clinicSettings?.profile?.timezone ?? DEFAULT_CLINIC_TIMEZONE;

  const duty = useScheduleChairDuty({
    dashboard,
    dateKey,
    selectedChairId,
    chairDoctorAssignments: props.chairDoctorAssignments,
    onAssignChairDoctor: props.onAssignChairDoctor,
    onOpenAddChair: props.onOpenAddChair,
  });

  const interactions = useScheduleAppointmentInteractions({
    dateKey,
    gridStepMinutes: props.gridStepMinutes,
    onGridStepChange: props.onGridStepChange,
    chairMaintenanceBlocks: props.chairMaintenanceBlocks,
    onAddChairMaintenance: props.onAddChairMaintenance,
    onRemoveChairMaintenance: props.onRemoveChairMaintenance,
    appointments,
    dashboard,
    patientName,
    formatTime,
    toDateTimeLocalValue,
    timezone,
    onAppointmentMove,
    onQuickStatusChange,
    onOpenWaitlistForSlot: props.onOpenWaitlistForSlot,
  });

  const { reservationBlocks, deleteTimeReservation } = useScheduleTimeReservations(
    dateKey,
    duty.effectiveChairs,
  );

  const mergedMaintenanceBlocks = useMemo(
    () => [...interactions.effectiveMaintenanceBlocks, ...reservationBlocks],
    [interactions.effectiveMaintenanceBlocks, reservationBlocks],
  );

  const [showNightHours, setShowNightHours] = useState(false);
  useEffect(() => {
    setShowNightHours(false);
  }, [dateKey]);

  const { timeSlots, earlyNightSummary } = useMemo(() => {
    const clinicHours = deriveClinicWorkingHours(dashboard);
    let workdayStartHour = clinicHours.clinicStartHour;
    let endHour = clinicHours.clinicEndHour;
    for (const assignment of Object.values(duty.effectiveChairAssignments ?? {})) {
      if (assignment && typeof assignment.startHour === "number" && Number.isFinite(assignment.startHour) && assignment.startHour < workdayStartHour) {
        workdayStartHour = Math.max(0, Math.floor(assignment.startHour));
      }
      if (assignment && typeof assignment.endHour === "number" && Number.isFinite(assignment.endHour) && assignment.endHour > endHour) {
        endHour = Math.min(24, Math.ceil(assignment.endHour));
      }
    }
    let startHour = workdayStartHour;
    let earlyCount = 0;
    let earliestMin = Number.POSITIVE_INFINITY;
    let latestEarlyEndMin = 0;
    for (const appt of appointments) {
      if (appt.status === "cancelled" || !appt.startsAt) continue;
      const span = resolveAppointmentSpanOnDate(appt, dateKey, toDateTimeLocalValue, timezone);
      if (!span) continue;
      const sH = Math.floor(span.startMin / 60);
      if (sH < workdayStartHour) {
        earlyCount += 1;
        if (span.startMin < earliestMin) earliestMin = span.startMin;
        if (span.endMin > latestEarlyEndMin) latestEarlyEndMin = span.endMin;
        if (showNightHours && sH < startHour) {
          startHour = Math.max(0, sH);
        }
      }
      const candidateEnd = span.endsAfterDay ? 24 : Math.ceil(span.endMin / 60);
      if (candidateEnd > endHour) {
        endHour = Math.min(24, candidateEnd);
      }
    }
    const formatMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    return {
      timeSlots: generateTimeSlots(interactions.gridStep, startHour, endHour),
      earlyNightSummary:
        earlyCount > 0 && Number.isFinite(earliestMin)
          ? {
              count: earlyCount,
              rangeLabel: `${formatMin(earliestMin)}–${formatMin(Math.min(24 * 60, latestEarlyEndMin))}`,
            }
          : null,
    };
  }, [appointments, dashboard, dateKey, duty.effectiveChairAssignments, interactions.gridStep, showNightHours, timezone, toDateTimeLocalValue]);

  const toggleNightHours = useCallback(() => {
    setShowNightHours((prev) => !prev);
  }, []);

  const gridData = useScheduleGridData({
    appointments,
    dateKey,
    toDateTimeLocalValue,
    timezone,
    timeSlots,
    effectiveChairs: duty.effectiveChairs,
    gridStep: interactions.gridStep,
    effectiveMaintenanceBlocks: mergedMaintenanceBlocks,
    selectedDoctorId,
    doctors: duty.doctors,
    dashboard,
  });

  const { isToday, currentHour } = useMemo(() => {
    const now = new Date();
    const effectiveTz = isValidIanaTimeZone(timezone) ? timezone : DEFAULT_CLINIC_TIMEZONE;
    const wallNow = getClinicWallClockParts(now, effectiveTz);
    const todayKey = getClinicTodayYmd(effectiveTz, now);
    return {
      isToday: dateKey === todayKey,
      currentHour: wallNow.hour,
    };
  }, [dateKey, timezone]);

  return {
    duty,
    interactions,
    mergedMaintenanceBlocks,
    deleteTimeReservation,
    gridData,
    timeSlots,
    earlyNightSummary,
    showNightHours,
    toggleNightHours,
    patientName,
    timezone,
    isToday,
    currentHour,
    toDateTimeLocalValue,
  };
}
