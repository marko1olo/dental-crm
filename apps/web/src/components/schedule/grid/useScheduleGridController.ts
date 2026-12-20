import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { useMemo } from "react";
import type { Dashboard } from "@dental/shared";
import { generateTimeSlots } from "./gridSlotMath";
import { useScheduleChairDuty } from "./useScheduleChairDuty";
import { useScheduleAppointmentInteractions } from "./useScheduleAppointmentInteractions";
import { useScheduleGridData } from "./useScheduleGridData";
import { useScheduleTimeReservations } from "./useScheduleTimeReservations";
import type { ScheduleGridProps } from "./gridTypes";

export function useScheduleGridController(props: ScheduleGridProps) {
  const {
    dashboard,
    dateKey,
    appointments = [],
    patientName: propPatientName,
    getPatientName: propGetPatientName,
    formatTime,
    toDateTimeLocalValue = (iso: string) => (iso ? iso.slice(0, 16) : ""),
    selectedChairId,
    selectedDoctorId,
    onAppointmentMove,
    onQuickStatusChange,
  } = props;

  const patientName: (patients: Dashboard["patients"] | undefined, id: string | null) => string =
    propPatientName
      ? (patients, id) => propPatientName(patients ?? [], id)
      : propGetPatientName
        ? (patients, id) => propGetPatientName(patients ?? [], id)
        : () => "Пациент";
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

  const now = new Date();
  const todayKey = toDateTimeLocalValue(now.toISOString(), timezone).slice(0, 10);
  const isToday = dateKey === todayKey;
  const parsedHour = Number.parseInt(toDateTimeLocalValue(now.toISOString(), timezone).slice(11, 13), 10);
  const effectiveTz = isValidIanaTimeZone(timezone) ? timezone : DEFAULT_CLINIC_TIMEZONE;
  const currentHour = Number.isFinite(parsedHour) ? parsedHour : getClinicWallClockParts(now, effectiveTz).hour;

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
