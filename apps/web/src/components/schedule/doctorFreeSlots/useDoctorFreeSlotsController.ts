import { useState, useMemo, useEffect, useRef } from "react";
import {
  appointmentStatusSchema,
  type Dashboard,
  findDoctorFreeSlots,
  resolveValidIanaTimeZone,
  shiftCalendarDay,
  todayDateKeyInTimeZone,
  type TimeOfDayFilter,
} from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import { fetchScheduleSlotsApi, type ScheduleSlotItem } from "../../../services/scheduleApi";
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

  const clinicTimezone = resolveValidIanaTimeZone(
    dashboard?.clinicSettings?.profile?.timezone,
    "Europe/Moscow",
  );
  const validInitialDate = isValidIsoDateKey(initialDate) ? initialDate.trim() : null;
  const resolvedInitialChair = resolveFreeSlotsInitialChairId(
    clinicChairs,
    initialChairId,
    initialChairName,
  );
  const todayIso = todayDateKeyInTimeZone(clinicTimezone);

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
  const [serverBusySlots, setServerBusySlots] = useState<readonly ScheduleSlotItem[]>([]);
  const [isLoadingServerSlots, setIsLoadingServerSlots] = useState(false);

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
      setActiveRangeLabel(
        formatScheduleDayRangeLabel(trimmedDate, todayDateKeyInTimeZone(clinicTimezone)),
      );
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
    clinicTimezone,
  ]);

  const activeStartDateIso = useMemo(() => {
    if (customStartDateIso && isValidIsoDateKey(customStartDateIso)) {
      return customStartDateIso;
    }
    return shiftCalendarDay(todayIso, Math.max(0, startDateOffsetDays));
  }, [customStartDateIso, todayIso, startDateOffsetDays]);

  const workingWindow = useMemo(
    () => deriveClinicWorkingHours(dashboard, selectedDoctorId || undefined),
    [dashboard, selectedDoctorId],
  );

  useEffect(() => {
    if (!isOpen || typeof fetch !== "function") return;
    const controller = new AbortController();
    setIsLoadingServerSlots(true);
    void fetchScheduleSlotsApi(
      {
        date: activeStartDateIso,
        ...(selectedDoctorId ? { doctorId: selectedDoctorId } : {}),
        ...(selectedChairId ? { chairId: selectedChairId } : {}),
      },
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setServerBusySlots(res.slots);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        clientLogger.warn("[useDoctorFreeSlotsController] Failed to fetch live schedule slots", err, {
          module: "useDoctorFreeSlotsController",
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingServerSlots(false);
        }
      });
    return () => controller.abort();
  }, [isOpen, activeStartDateIso, selectedDoctorId, selectedChairId]);

  const mergedAppointments = useMemo(() => {
    const base = dashboard?.appointments ?? [];
    if (serverBusySlots.length === 0) return base;
    const existingIds = new Set(base.map((item) => item.id));
    const extras: Dashboard["appointments"][number][] = [];
    for (const slot of serverBusySlots) {
      if (existingIds.has(slot.id)) continue;
      const parsedStatus = appointmentStatusSchema.safeParse(slot.status);
      extras.push({
        id: slot.id,
        organizationId: dashboard?.clinicSettings?.profile?.organizationId ?? "",
        patientId: slot.patientId,
        doctorUserId: slot.doctorUserId,
        assistantUserId: slot.assistantUserId,
        chairId: slot.chairId,
        status: parsedStatus.success ? parsedStatus.data : "planned",
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        reason: slot.reason ?? "",
        comment: slot.comment ?? "",
        createdAt: slot.startsAt,
      });
    }
    return extras.length > 0 ? [...base, ...extras] : base;
  }, [dashboard?.appointments, dashboard?.clinicSettings?.profile?.organizationId, serverBusySlots]);

  const freeSlotsByDay = useMemo(() => {
    return findDoctorFreeSlots({
      doctorId: selectedDoctorId || undefined,
      chairId: selectedChairId || undefined,
      startDate: activeStartDateIso,
      horizonDays,
      durationMinutes,
      timeOfDayFilter,
      appointments: mergedAppointments,
      chairs: dashboard?.clinicSettings?.chairs ?? [],
      clinicStartHour: workingWindow.clinicStartHour,
      clinicEndHour: workingWindow.clinicEndHour,
      workingDays: workingWindow.workingDays,
      perDayWorkingHours: workingWindow.perDayWorkingHours,
      stepMinutes: durationMinutes <= 30 ? 15 : 30,
      timezone: clinicTimezone,
    });
  }, [
    selectedDoctorId,
    selectedChairId,
    activeStartDateIso,
    horizonDays,
    durationMinutes,
    timeOfDayFilter,
    mergedAppointments,
    dashboard?.clinicSettings?.chairs,
    workingWindow,
    clinicTimezone,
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
    isLoadingServerSlots,
    selectedDoctor,
    selectedChair,
  };
}
