import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Dashboard } from "@dental/shared";
import { generateTimeSlots } from "./gridSlotMath";
import { useScheduleChairDuty } from "./useScheduleChairDuty";
import { useScheduleAppointmentInteractions } from "./useScheduleAppointmentInteractions";
import { useScheduleGridData } from "./useScheduleGridData";
import { useScheduleTimeReservations } from "./useScheduleTimeReservations";
import type { ScheduleGridProps } from "./gridTypes";

const EMPTY_APPOINTMENTS: NonNullable<ScheduleGridProps["appointments"]> = [];
const DEFAULT_TO_DATE_TIME_LOCAL = (iso: string): string => (iso ? iso.slice(0, 16) : "");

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
    let workdayStartHour = 8;
    let endHour = 20;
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
      const localStart = toDateTimeLocalValue(appt.startsAt, timezone);
      if (!localStart || localStart.slice(0, 10) !== dateKey) continue;
      const sH = Number.parseInt(localStart.slice(11, 13), 10);
      const sM = Number.parseInt(localStart.slice(14, 16), 10);
      const localEnd = appt.endsAt ? toDateTimeLocalValue(appt.endsAt, timezone) : "";
      const eDate = localEnd ? localEnd.slice(0, 10) : "";
      const eH = localEnd ? Number.parseInt(localEnd.slice(11, 13), 10) : NaN;
      const eM = localEnd ? Number.parseInt(localEnd.slice(14, 16), 10) : 0;
      if (Number.isFinite(sH) && Number.isFinite(sM) && sH < workdayStartHour) {
        earlyCount += 1;
        const startMin = sH * 60 + sM;
        const endMin = Number.isFinite(eH) && Number.isFinite(eM) ? eH * 60 + eM : startMin + 30;
        if (startMin < earliestMin) earliestMin = startMin;
        if (endMin > latestEarlyEndMin) latestEarlyEndMin = endMin;
        if (showNightHours && sH < startHour) {
          startHour = Math.max(0, sH);
        }
      }
      const candidateEnd = eDate > dateKey
        ? 24
        : Number.isFinite(eH)
          ? (eM > 0 ? eH + 1 : eH)
          : Number.isFinite(sH)
            ? sH + 1
            : endHour;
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
  }, [appointments, dateKey, duty.effectiveChairAssignments, interactions.gridStep, showNightHours, timezone, toDateTimeLocalValue]);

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
