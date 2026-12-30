import type { Dashboard } from "@dental/shared";
import { useCallback, useEffect, useState } from "react";
import { showToast } from "../../GlobalToast";
import {
  applyDoctorChairDateRange,
  type DateRangeShiftPreset,
  type DoctorShift,
  type StaffMember as RosterStaffMember,
  type CabinetDefinition as RosterCabinetDefinition,
} from "../roster/DoctorShiftRosterModal";
import {
  DEFAULT_SOLO_CHAIR,
  formatDoctorShortName,
} from "../ScheduleGrid";
import {
  DEFAULT_CLINIC_STAFF,
  CLINIC_CABINETS_CATALOG,
  type MedicalStaffRole,
} from "../roster/doctorShiftRosterPresets";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../utils/typeGuards";

function toMedicalStaffRole(role: string | undefined): MedicalStaffRole {
  switch (role) {
    case "therapist":
    case "surgeon":
    case "orthopedist":
    case "orthodontist":
    case "pediatric":
    case "hygienist":
    case "assistant":
      return role;
    default:
      return "therapist";
  }
}

function toPartialDoctorShift(detail: unknown): Partial<DoctorShift> | null {
  if (!isPlainRecord(detail)) return null;
  const shift: Partial<DoctorShift> = {};
  if (typeof detail.id === "string") shift.id = detail.id;
  if (typeof detail.doctorId === "string") shift.doctorId = detail.doctorId;
  if (typeof detail.doctorName === "string") shift.doctorName = detail.doctorName;
  if (typeof detail.doctorRole === "string") shift.doctorRole = toMedicalStaffRole(detail.doctorRole);
  if (typeof detail.assistantId === "string" || detail.assistantId === null) shift.assistantId = detail.assistantId;
  if (typeof detail.assistantName === "string" || detail.assistantName === null) shift.assistantName = detail.assistantName;
  if (typeof detail.cabinetId === "string") shift.cabinetId = detail.cabinetId;
  if (typeof detail.chairId === "string") shift.chairId = detail.chairId;
  if (typeof detail.dateIso === "string") shift.dateIso = detail.dateIso;
  if (typeof detail.startTime === "string") shift.startTime = detail.startTime;
  if (typeof detail.endTime === "string") shift.endTime = detail.endTime;
  if (typeof detail.durationHours === "number") shift.durationHours = detail.durationHours;
  if (typeof detail.breakMinutes === "number") shift.breakMinutes = detail.breakMinutes;
  if (typeof detail.isNight === "boolean") shift.isNight = detail.isNight;
  if (typeof detail.nightHours === "number") shift.nightHours = detail.nightHours;
  if (typeof detail.customNotes === "string") shift.customNotes = detail.customNotes;
  return shift;
}

export type ScheduleShiftDrawerControllerProps = {
  currentDateKey: string;
  scheduleDoctorFilterId: string | null;
  scheduleChairFilterId: string | null;
  rosterStaffList: RosterStaffMember[];
  rosterCabinets: RosterCabinetDefinition[];
  scheduleDoctors: Array<{ id: string; fullName?: string; role?: string; specialties?: string[] }>;
  dashboard?: Dashboard | null | undefined;
  savedDoctorShifts: DoctorShift[];
  handleSaveDoctorShifts: (shifts: DoctorShift[]) => Promise<void>;
};

export function useScheduleShiftDrawerController(props: ScheduleShiftDrawerControllerProps) {
  const {
    currentDateKey,
    scheduleDoctorFilterId,
    scheduleChairFilterId,
    rosterStaffList,
    rosterCabinets,
    scheduleDoctors,
    dashboard,
    savedDoctorShifts,
    handleSaveDoctorShifts,
  } = props;

  // DoctorShiftDrawer state (Mandate 8e / DENTE Architecture)
  const [editingDrawerShift, setEditingDrawerShift] = useState<Partial<DoctorShift> | null>(null);
  const [isNewDrawerShift, setIsNewDrawerShift] = useState(false);

  // ChairDateRangeModal state
  const [isChairDateRangeModalOpen, setIsChairDateRangeModalOpen] = useState(false);
  const [chairRangeDoctorId, setChairRangeDoctorId] = useState("");
  const [chairRangeChairId, setChairRangeChairId] = useState("");
  const [chairRangeStartDate, setChairRangeStartDate] = useState(currentDateKey);
  const [chairRangeEndDate, setChairRangeEndDate] = useState(currentDateKey);
  const [chairRangePreset, setChairRangePreset] = useState<DateRangeShiftPreset>("full");

  const handleOpenDoctorShiftDrawer = useCallback(
    (shiftToEdit?: Partial<DoctorShift> | null) => {
      if (shiftToEdit) {
        setEditingDrawerShift(shiftToEdit);
        setIsNewDrawerShift(false);
        return;
      }
      const defaultDoc =
        rosterStaffList.find((s) => s.id === scheduleDoctorFilterId) ||
        rosterStaffList.find((s) => s.isDoctor) ||
        rosterStaffList[0] ||
        (isDemoShowcaseMode() ? DEFAULT_CLINIC_STAFF[0] : undefined);

      const fallbackCab: RosterCabinetDefinition =
        (isDemoShowcaseMode() ? CLINIC_CABINETS_CATALOG[0] : undefined) ?? {
          id: "cab-1",
          number: 1,
          name: "Терапевтический кабинет №1",
          specialty: "Терапия",
          chairs: [{ id: "chair-1a", name: "Кресло 1А", equipment: "" }],
        };
      const defaultCab = rosterCabinets[0] || fallbackCab;
      const defaultChair =
        defaultCab.chairs?.[0]?.id ||
        dashboard?.clinicSettings?.chairs?.[0]?.id ||
        "";

      const existingShift = savedDoctorShifts.find(
        (s) =>
          s.dateIso === currentDateKey &&
          (!defaultDoc || s.doctorId === defaultDoc.id),
      );

      if (existingShift) {
        setEditingDrawerShift(existingShift);
        setIsNewDrawerShift(false);
      } else {
        setEditingDrawerShift({
          id: `shift-${Date.now()}`,
          doctorId: defaultDoc?.id || scheduleDoctors[0]?.id || "",
          doctorName:
            defaultDoc?.shortName || defaultDoc?.fullName || "Врач",
          doctorRole: toMedicalStaffRole(defaultDoc?.role),
          assistantId: defaultDoc?.defaultAssistantId || null,
          assistantName: null,
          cabinetId: defaultCab.id,
          chairId: defaultChair,
          dateIso: currentDateKey,
          archetypeId: "morning_shift",
          startTime: "08:30",
          endTime: "14:30",
          durationHours: 6.0,
          breakMinutes: 0,
          isNight: false,
          nightHours: 0,
          status: "scheduled",
        });
        setIsNewDrawerShift(true);
      }
    },
    [
      scheduleDoctorFilterId,
      rosterStaffList,
      rosterCabinets,
      dashboard?.clinicSettings?.chairs,
      savedDoctorShifts,
      currentDateKey,
    ],
  );

  const handleCloseDoctorShiftDrawer = useCallback(() => {
    setEditingDrawerShift(null);
  }, []);

  const handleSaveDrawerShift = useCallback(
    (finalizedShift: DoctorShift, isNew: boolean) => {
      let updatedShifts: DoctorShift[];
      if (isNew) {
        updatedShifts = [...savedDoctorShifts, finalizedShift];
      } else {
        updatedShifts = savedDoctorShifts.map((s) =>
          s.id === finalizedShift.id ? finalizedShift : s,
        );
      }
      void handleSaveDoctorShifts(updatedShifts);
      setEditingDrawerShift(null);
      showToast("Смена врача сохранена", "success");
    },
    [savedDoctorShifts, handleSaveDoctorShifts],
  );

  const handleDeleteDrawerShift = useCallback(
    (shiftId: string) => {
      const updatedShifts = savedDoctorShifts.filter((s) => s.id !== shiftId);
      void handleSaveDoctorShifts(updatedShifts);
      setEditingDrawerShift(null);
      showToast("Смена удалена из расписания", "info");
    },
    [savedDoctorShifts, handleSaveDoctorShifts],
  );

  const handleOpenChairDateRangeModal = useCallback(() => {
    if (!chairRangeStartDate) setChairRangeStartDate(currentDateKey);
    if (!chairRangeEndDate) setChairRangeEndDate(currentDateKey);
    if (!chairRangeDoctorId && scheduleDoctors[0]?.id) {
      setChairRangeDoctorId(scheduleDoctorFilterId || scheduleDoctors[0].id);
    }
    if (!chairRangeChairId && dashboard?.clinicSettings?.chairs?.[0]?.id) {
      setChairRangeChairId(
        scheduleChairFilterId || dashboard.clinicSettings.chairs[0].id,
      );
    }
    setIsChairDateRangeModalOpen(true);
  }, [
    currentDateKey,
    chairRangeStartDate,
    chairRangeEndDate,
    chairRangeDoctorId,
    scheduleDoctors,
    scheduleDoctorFilterId,
    chairRangeChairId,
    dashboard?.clinicSettings?.chairs,
    scheduleChairFilterId,
  ]);

  const handleCloseChairDateRangeModal = useCallback(() => {
    setIsChairDateRangeModalOpen(false);
  }, []);

  const handleApplyChairDateRange = useCallback(() => {
    const targetDocId = chairRangeDoctorId || scheduleDoctors[0]?.id;
    const targetChairId =
      chairRangeChairId ||
      dashboard?.clinicSettings?.chairs?.[0]?.id ||
      DEFAULT_SOLO_CHAIR.id;
    if (!chairRangeStartDate || !chairRangeEndDate || !targetDocId || !targetChairId) {
      showToast("Укажите диапазон дат, врача и кресло", "warning");
      return;
    }
    const doc =
      scheduleDoctors.find((d) => d.id === targetDocId) ||
      (dashboard?.clinicSettings?.staff ?? []).find((s) => s.id === targetDocId);
    const chairObj =
      (dashboard?.clinicSettings?.chairs ?? []).find((c) => c.id === targetChairId) ||
      DEFAULT_SOLO_CHAIR;

    const currentShifts = savedDoctorShifts;
    const updatedShifts = applyDoctorChairDateRange(currentShifts, {
      startDateIso: chairRangeStartDate,
      endDateIso: chairRangeEndDate,
      doctorId: targetDocId,
      chairId: targetChairId,
      shiftPreset: chairRangePreset,
      staffList:
        dashboard?.clinicSettings?.staff ||
        scheduleDoctors,
    });

    void handleSaveDoctorShifts(updatedShifts);

    showToast(
      `График врача ${doc?.fullName ? formatDoctorShortName(doc.fullName) : ""} применен на кресло «${chairObj.name}» (${chairRangeStartDate} — ${chairRangeEndDate})`,
      "success",
      3500,
    );
    setIsChairDateRangeModalOpen(false);
  }, [
    chairRangeDoctorId,
    scheduleDoctors,
    chairRangeChairId,
    dashboard?.clinicSettings,
    chairRangeStartDate,
    chairRangeEndDate,
    chairRangePreset,
    savedDoctorShifts,
    handleSaveDoctorShifts,
  ]);

  useEffect(() => {
    const unsubShift = onClinicEvent("schedule:open-doctor-shift-drawer", (detail) => {
      handleOpenDoctorShiftDrawer(toPartialDoctorShift(detail));
    });
    const unsubChairRange = onClinicEvent("schedule:open-chair-range-modal", () => {
      handleOpenChairDateRangeModal();
    });

    return () => {
      unsubShift();
      unsubChairRange();
    };
  }, [handleOpenDoctorShiftDrawer, handleOpenChairDateRangeModal]);

  return {
    editingDrawerShift,
    setEditingDrawerShift,
    isNewDrawerShift,
    isChairDateRangeModalOpen,
    setIsChairDateRangeModalOpen,
    chairRangeDoctorId,
    setChairRangeDoctorId,
    chairRangeChairId,
    setChairRangeChairId,
    chairRangeStartDate,
    setChairRangeStartDate,
    chairRangeEndDate,
    setChairRangeEndDate,
    chairRangePreset,
    setChairRangePreset,
    handleOpenDoctorShiftDrawer,
    handleCloseDoctorShiftDrawer,
    handleSaveDrawerShift,
    handleDeleteDrawerShift,
    handleOpenChairDateRangeModal,
    handleCloseChairDateRangeModal,
    handleApplyChairDateRange,
  };
}
