import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { useCallback, useMemo } from "react";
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
  const timezone = dashboard?.clinicSettings?.profile?.timezone ?? "Europe/Moscow";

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

  const timeSlots = useMemo(() => generateTimeSlots(interactions.gridStep), [interactions.gridStep]);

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
    const localNow = toDateTimeLocalValue(now.toISOString(), timezone);
    const todayKey = localNow.slice(0, 10);
    const parsedHour = Number.parseInt(localNow.slice(11, 13), 10);
    const effectiveTz = isValidIanaTimeZone(timezone) ? timezone : DEFAULT_CLINIC_TIMEZONE;
    return {
      isToday: dateKey === todayKey,
      currentHour: Number.isFinite(parsedHour)
        ? parsedHour
        : getClinicWallClockParts(now, effectiveTz).hour,
    };
  }, [dateKey, timezone, toDateTimeLocalValue]);

  return {
    duty,
    interactions,
    mergedMaintenanceBlocks,
    deleteTimeReservation,
    gridData,
    timeSlots,
    patientName,
    timezone,
    isToday,
    currentHour,
    toDateTimeLocalValue,
  };
}
