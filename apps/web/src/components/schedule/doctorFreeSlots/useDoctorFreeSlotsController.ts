import { useState, useMemo, useEffect, useRef } from "react";
import type { Dashboard } from "@dental/shared";
import { findDoctorFreeSlots, type TimeOfDayFilter } from "@dental/shared";
import { deriveClinicWorkingHours } from "../freeSlotsModules";
import {
  formatScheduleDayRangeLabel,
  isValidIsoDateKey,
  resolveFreeSlotsInitialChairId,
} from "./freeSlotsRouteParams";

export interface UseDoctorFreeSlotsParams {
  dashboard: Dashboard;
  isOpen?: boolean | undefined;
  initialDoctorId?: string | null | undefined;
  initialDate?: string | null | undefined;
  initialChairId?: string | null | undefined;
  initialChairName?: string | null | undefined;
  drilldownNonce?: number | undefined;
}

function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function useDoctorFreeSlotsController({
  dashboard,
  isOpen = true,
  initialDoctorId,
  initialDate,
  initialChairId,
  initialChairName,
  drilldownNonce = 0,
}: UseDoctorFreeSlotsParams) {
  const staffDoctors = useMemo(() => {
    return (dashboard?.clinicSettings?.staff ?? []).filter(
      (s) => s.active && (s.role === "doctor" || s.role === "owner"),
    );
  }, [dashboard?.clinicSettings?.staff]);

  const clinicChairs = useMemo(() => {
    return (dashboard?.clinicSettings?.chairs ?? []).filter((c) => c.active !== false);
  }, [dashboard?.clinicSettings?.chairs]);

  const validInitialDate = isValidIsoDateKey(initialDate) ? initialDate.trim() : null;
  const resolvedInitialChair = resolveFreeSlotsInitialChairId(
    clinicChairs,
    initialChairId,
    initialChairName,
  );
  const todayIso = getLocalTodayIso();

  const [selectedDoctorId, setSelectedDoctorId] = useState<string>(initialDoctorId || "");
  const [selectedChairId, setSelectedChairId] = useState<string>(resolvedInitialChair);
  const [horizonDays, setHorizonDays] = useState<number>(validInitialDate ? 1 : 7);
  const [durationMinutes, setDurationMinutes] = useState<number>(60);
  const [timeOfDayFilter, setTimeOfDayFilter] = useState<TimeOfDayFilter>("all");
  const [startDateOffsetDays, setStartDateOffsetDays] = useState<number>(0);
  const [customStartDateIso, setCustomStartDateIso] = useState<string | null>(validInitialDate);
  const [activeRangeLabel, setActiveRangeLabel] = useState<string>(
    validInitialDate ? formatScheduleDayRangeLabel(validInitialDate, todayIso) : "На этой неделе",
  );

  const prevOpenRef = useRef(isOpen);
  const prevNonceRef = useRef(drilldownNonce);

  useEffect(() => {
    const justOpened = isOpen && !prevOpenRef.current;
    const nonceChanged = isOpen && drilldownNonce !== prevNonceRef.current;
    prevOpenRef.current = isOpen;
    prevNonceRef.current = drilldownNonce;

    if (!justOpened && !nonceChanged) {
      return;
    }

    if (initialDoctorId) {
      setSelectedDoctorId(initialDoctorId);
    }

    const nextChairId = resolveFreeSlotsInitialChairId(
      clinicChairs,
      initialChairId,
      initialChairName,
    );
    if (nextChairId || nonceChanged) {
      setSelectedChairId(nextChairId);
    }

    if (isValidIsoDateKey(initialDate)) {
      const trimmedDate = initialDate.trim();
      setCustomStartDateIso(trimmedDate);
      setHorizonDays(1);
      setStartDateOffsetDays(0);
      setActiveRangeLabel(formatScheduleDayRangeLabel(trimmedDate, getLocalTodayIso()));
    } else if (nonceChanged) {
      setCustomStartDateIso(null);
      setHorizonDays(7);
      setStartDateOffsetDays(0);
      setActiveRangeLabel("На этой неделе");
    }
  }, [
    isOpen,
    drilldownNonce,
    initialDoctorId,
    initialDate,
    initialChairId,
    initialChairName,
    clinicChairs,
  ]);

  const activeStartDateIso = useMemo(() => {
    if (customStartDateIso && isValidIsoDateKey(customStartDateIso)) {
      return customStartDateIso;
    }
    const now = new Date();
    if (startDateOffsetDays > 0) {
      now.setDate(now.getDate() + startDateOffsetDays);
    }
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }, [customStartDateIso, startDateOffsetDays]);

  const workingWindow = useMemo(
    () => deriveClinicWorkingHours(dashboard, selectedDoctorId || undefined),
    [dashboard, selectedDoctorId],
  );

  const freeSlotsByDay = useMemo(() => {
    return findDoctorFreeSlots({
      doctorId: selectedDoctorId || undefined,
      chairId: selectedChairId || undefined,
      startDate: activeStartDateIso,
      horizonDays,
      durationMinutes,
      timeOfDayFilter,
      appointments: dashboard?.appointments ?? [],
      chairs: dashboard?.clinicSettings?.chairs ?? [],
      clinicStartHour: workingWindow.clinicStartHour,
      clinicEndHour: workingWindow.clinicEndHour,
      workingDays: workingWindow.workingDays,
      perDayWorkingHours: workingWindow.perDayWorkingHours,
      stepMinutes: durationMinutes <= 30 ? 15 : 30,
    });
  }, [
    selectedDoctorId,
    selectedChairId,
    activeStartDateIso,
    horizonDays,
    durationMinutes,
    timeOfDayFilter,
    dashboard?.appointments,
    dashboard?.clinicSettings?.chairs,
    workingWindow,
  ]);

  const totalSlotsCount = useMemo(() => {
    return freeSlotsByDay.reduce((acc, day) => acc + day.slots.length, 0);
  }, [freeSlotsByDay]);

  const selectedDoctor = staffDoctors.find((d) => d.id === selectedDoctorId);
  const selectedChair = clinicChairs.find((c) => c.id === selectedChairId);

  return {
    staffDoctors,
    clinicChairs,
    selectedDoctorId,
    setSelectedDoctorId,
    selectedChairId,
    setSelectedChairId,
    horizonDays,
    setHorizonDays,
    durationMinutes,
    setDurationMinutes,
    timeOfDayFilter,
    setTimeOfDayFilter,
    setStartDateOffsetDays,
    customStartDateIso,
    setCustomStartDateIso,
    activeRangeLabel,
    setActiveRangeLabel,
    freeSlotsByDay,
    totalSlotsCount,
    selectedDoctor,
    selectedChair,
  };
}
