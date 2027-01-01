import React, { useCallback, useMemo, useRef, useState } from "react";
import type { Appointment } from "@dental/shared";
import { safeBuildSlotIso } from "../gridSlotMath";
import {
  checkAppointmentResourceCollision,
  isCitoAppointment,
} from "../../../../utils/scheduleCollisionUtils";
import { showToast, showRollbackToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { updateScheduleWaitlistStatus } from "../../../../services/scheduleApi";
import { useScheduleDensity } from "../../useScheduleState";
import { dragGhostManager } from "../DecoupledDragGhost";
import { snapSlotHourTo15Min } from "../scheduleQuantumEngine";
import type {
  ScheduleAppointmentTrackProps,
  AppointmentTrackController,
} from "./types";
import { calcBaseSlotHeightPx, calcSlotStartMin, isMorningSlot } from "./appointmentTrackUtils";

export interface PendingAppointmentSwap {
  readonly source: Appointment;
  readonly target: Appointment;
  readonly conflictWarning: string | null;
}

export function resolveOccupiedSlotSwapPreview({
  sourceAppt,
  targetStartIso,
  targetEndIso,
  targetChairId,
  appointments,
  timezone,
  toDateTimeLocalValue,
}: {
  readonly sourceAppt: Appointment;
  readonly targetStartIso: string;
  readonly targetEndIso: string;
  readonly targetChairId: string | null;
  readonly appointments: readonly Appointment[] | undefined;
  readonly timezone: string;
  readonly toDateTimeLocalValue: (iso: string, tz: string) => string;
}): PendingAppointmentSwap | null {
  const targetStartMs = Date.parse(targetStartIso);
  const targetEndMs = Date.parse(targetEndIso);
  const swapTarget = (appointments ?? []).find((other) => {
    if (other.id === sourceAppt.id) return false;
    if (other.status === "cancelled" || other.status === "no_show") return false;
    if ((other.chairId ?? null) !== targetChairId) return false;
    const oStart = Date.parse(other.startsAt);
    const oEnd = Date.parse(other.endsAt);
    return Number.isFinite(oStart) && Number.isFinite(oEnd) && oStart < targetEndMs && oEnd > targetStartMs;
  });
  if (!swapTarget) return null;
  const sameDayWarning =
    (sourceAppt.status === "arrived" || swapTarget.status === "arrived") &&
    toDateTimeLocalValue(sourceAppt.startsAt, timezone).slice(0, 10) !==
      toDateTimeLocalValue(swapTarget.startsAt, timezone).slice(0, 10)
      ? "Один из пациентов уже в холле (прибыл) — перенос на другой день нежелателен."
      : null;
  return {
    source: sourceAppt,
    target: swapTarget,
    conflictWarning: sameDayWarning,
  };
}

export async function executeConfirmedAppointmentSwap({
  pendingSwap,
  onAppointmentMove,
  patients,
  patientName,
}: {
  readonly pendingSwap: PendingAppointmentSwap;
  readonly onAppointmentMove: NonNullable<ScheduleAppointmentTrackProps["onAppointmentMove"]>;
  readonly patients?: Parameters<ScheduleAppointmentTrackProps["patientName"]>[0] | undefined;
  readonly patientName?: ScheduleAppointmentTrackProps["patientName"] | undefined;
}): Promise<boolean> {
  const { source, target } = pendingSwap;
  const okSource = await Promise.resolve(
    onAppointmentMove(source.id, {
      startsAt: target.startsAt,
      endsAt: target.endsAt,
      chairId: target.chairId,
      doctorUserId: target.doctorUserId,
      allowOverbooking: true,
    }),
  );
  if (okSource === false) return false;
  const okTarget = await Promise.resolve(
    onAppointmentMove(target.id, {
      startsAt: source.startsAt,
      endsAt: source.endsAt,
      chairId: source.chairId,
      doctorUserId: source.doctorUserId,
      allowOverbooking: true,
    }),
  );
  if (okTarget !== false) {
    const patientList = patients ?? [];
    const sName = patientName ? patientName(patientList, source.patientId) : "Пациент 1";
    const tName = patientName ? patientName(patientList, target.patientId) : "Пациент 2";
    showToast(`Приёмы «${sName}» и «${tName}» поменяны местами`, "success", 4000);
    return true;
  }
  return false;
}

export function useAppointmentTrackController(
  props: ScheduleAppointmentTrackProps,
): AppointmentTrackController {
  const {
    densityMode: propDensityMode,
    timeSlots,
    gridStep,
    effectiveChairs,
    dateKey,
    patientName,
    dashboard,
    timezone,
    toDateTimeLocalValue,
    appointments,
    getDoctorForChairAndHour,
    selectedDoctorId,
    effectiveChairAssignments,
    effectiveMaintenanceBlocks,
    onAppointmentMove,
    onSlotClick,
  } = props;

  const { densityMode: storedDensityMode } = useScheduleDensity();
  const effectiveDensityMode = propDensityMode ?? storedDensityMode;
  const baseSlotHeightPx = calcBaseSlotHeightPx(gridStep);
  const inFlightDropRef = useRef(false);
  const [pendingSwap, setPendingSwap] = useState<PendingAppointmentSwap | null>(null);
  const [isSwapSubmitting, setIsSwapSubmitting] = useState(false);

  const latestPropsRef = useRef(props);
  latestPropsRef.current = props;

  const confirmPendingSwap = useCallback(async () => {
    const current = latestPropsRef.current;
    if (!pendingSwap || typeof current.onAppointmentMove !== "function" || isSwapSubmitting) {
      setPendingSwap(null);
      return;
    }
    setIsSwapSubmitting(true);
    try {
      const ok = await executeConfirmedAppointmentSwap({
        pendingSwap,
        onAppointmentMove: current.onAppointmentMove,
        patients: current.dashboard?.patients,
        patientName: current.patientName,
      });
      if (ok) {
        setPendingSwap(null);
      }
    } finally {
      setIsSwapSubmitting(false);
    }
  }, [pendingSwap, isSwapSubmitting]);

  // Slot drop helper for Drag-and-Drop & Waitlist items (ref-stabilized so slot cells never break React.memo)
  const handleSlotDrop = useCallback(
    (e: React.DragEvent, chair: { id: string; [key: string]: unknown }, hour: string) => {
    const {
      dateKey: curDateKey,
      patientName: curPatientName,
      dashboard: curDashboard,
      timezone: curTimezone,
      toDateTimeLocalValue: curToDateTimeLocalValue,
      appointments: curAppointments,
      getDoctorForChairAndHour: curGetDoctorForChairAndHour,
      selectedDoctorId: curSelectedDoctorId,
      effectiveChairAssignments: curEffectiveChairAssignments,
      effectiveMaintenanceBlocks: curEffectiveMaintenanceBlocks,
      onAppointmentMove: curOnAppointmentMove,
      onSlotClick: curOnSlotClick,
    } = latestPropsRef.current;
    if (inFlightDropRef.current) return;
    try {
      dragGhostManager.endDrag();
      const rawData = e.dataTransfer.getData("application/json");
      if (!rawData) return;
      const data = JSON.parse(rawData);
      if (data?.type === "appointment" && data.appointmentId) {
        const sourceAppt = (curAppointments ?? []).find(
          (x) => x.id === data.appointmentId,
        );
        if (!sourceAppt) return;
        const targetChairId = chair.id !== "default-chair" ? chair.id : null;
        const quantizedHour = snapSlotHourTo15Min(hour);
        const assignedDocId = curGetDoctorForChairAndHour(chair.id, quantizedHour);
        const targetDoctorId =
          curSelectedDoctorId || assignedDocId || sourceAppt.doctorUserId;
        const targetDocName =
          curDashboard?.clinicSettings?.staff?.find((m) => m.id === targetDoctorId)
            ?.fullName ||
          curEffectiveChairAssignments[chair.id]?.doctorName ||
          undefined;
        const slotDuration = data.durationMinutes || 30;
        const { startIso: targetStartIso, endIso: targetEndIso } =
          safeBuildSlotIso(curDateKey, quantizedHour, slotDuration, curTimezone);
        const isSourceCito = isCitoAppointment(sourceAppt);

        // W62: Drop directly onto another appointment triggers Swap preview ("Было -> Станет")
        if (typeof curOnAppointmentMove === "function") {
          const preview = resolveOccupiedSlotSwapPreview({
            sourceAppt,
            targetStartIso,
            targetEndIso,
            targetChairId,
            appointments: curAppointments,
            timezone: curTimezone,
            toDateTimeLocalValue: curToDateTimeLocalValue,
          });
          if (preview) {
            setPendingSwap(preview);
            return;
          }
        }

        const collisionCheck = checkAppointmentResourceCollision(
          {
            startsAt: targetStartIso,
            endsAt: targetEndIso,
            doctorUserId: targetDoctorId,
            chairId: targetChairId,
            patientId: sourceAppt.patientId,
            isCito: isSourceCito,
          },
          curAppointments,
          {
            excludeAppointmentId: sourceAppt.id,
            staff: curDashboard?.clinicSettings?.staff,
            chairs: curDashboard?.clinicSettings?.chairs,
            patients: curDashboard?.patients,
            chairMaintenanceBlocks: curEffectiveMaintenanceBlocks,
            formatTimeFn: (iso) =>
              curToDateTimeLocalValue(iso, curTimezone).slice(11, 16),
            isCito: isSourceCito,
            allowCitoOverbooking: isSourceCito,
          },
        );

        if (collisionCheck.isCitoOverbooking) {
          showToast(
            `Запись по острой боли (наложение слота допустимо): ${collisionCheck.message}`,
            "warning",
            4500,
          );
        } else if (collisionCheck.hasCollision) {
          showToast(
            `Внимание: ${collisionCheck.message}. Запись перенесена с совмещением слотов`,
            "warning",
            4500,
          );
        }

        const prevStartsAt = sourceAppt.startsAt;
        const prevEndsAt = sourceAppt.endsAt;
        const prevChairId = sourceAppt.chairId;
        const prevDoctorUserId = sourceAppt.doctorUserId;

        if (typeof curOnAppointmentMove === "function") {
          inFlightDropRef.current = true;
          void Promise.resolve(
            curOnAppointmentMove(sourceAppt.id, {
              startsAt: targetStartIso,
              endsAt: targetEndIso,
              chairId: targetChairId,
              doctorUserId: targetDoctorId,
              allowOverbooking: Boolean(collisionCheck.isCitoOverbooking),
              allowEmergencyOverride: isSourceCito,
            }),
          ).then((result) => {
            if (result !== false) {
              const pName = curPatientName
                ? curPatientName(curDashboard?.patients ?? [], sourceAppt.patientId)
                : "";
              showRollbackToast(
                `${pName ? `«${pName}»` : "Запись"} перенесен(а) на ${quantizedHour}`,
                () => {
                  void Promise.resolve(
                    curOnAppointmentMove(sourceAppt.id, {
                      startsAt: prevStartsAt,
                      endsAt: prevEndsAt,
                      chairId: prevChairId,
                      doctorUserId: prevDoctorUserId,
                      allowOverbooking: true,
                    }),
                  ).then(() => {
                    showToast("Перенос отменен, время восстановлено", "info", 3000);
                  });
                },
                5000,
                "Отменить",
              );
            }
          }).finally(() => {
            inFlightDropRef.current = false;
          });
        } else {
          curOnSlotClick({
            dateKey: curDateKey,
            startTime: quantizedHour,
            chairId: targetChairId,
            doctorUserId: targetDoctorId,
            doctorName: targetDocName,
            durationMinutes: slotDuration,
            patientId: sourceAppt.patientId,
            reason: sourceAppt.reason || undefined,
          });
        }
      } else if (data?.type === "waitlist_item" && data.item) {
        const waitlistItem = data.item;
        const targetChairId = chair.id !== "default-chair" ? chair.id : null;
        const assignedDocId = curGetDoctorForChairAndHour(chair.id, hour);
        const targetDoctorId =
          curSelectedDoctorId ||
          assignedDocId ||
          waitlistItem.preferredDoctorId ||
          (curDashboard?.clinicSettings?.staff?.find(
            (m) => m.active && m.role === "doctor",
          )?.id ??
            null);
        const targetWaitlistDocName =
          curDashboard?.clinicSettings?.staff?.find((m) => m.id === targetDoctorId)
            ?.fullName ||
          curEffectiveChairAssignments[chair.id]?.doctorName ||
          undefined;
        const slotDuration = waitlistItem.durationMinutes || 30;
        const { startIso: targetStartIso, endIso: targetEndIso } =
          safeBuildSlotIso(curDateKey, hour, slotDuration, curTimezone);

        const collisionCheck = checkAppointmentResourceCollision(
          {
            startsAt: targetStartIso,
            endsAt: targetEndIso,
            doctorUserId: targetDoctorId,
            chairId: targetChairId,
            patientId: waitlistItem.patientId,
          },
          curAppointments,
          {
            staff: curDashboard?.clinicSettings?.staff,
            chairs: curDashboard?.clinicSettings?.chairs,
            patients: curDashboard?.patients,
            formatTimeFn: (iso) =>
              curToDateTimeLocalValue(iso, curTimezone).slice(11, 16),
          },
        );

        if (collisionCheck.hasCollision) {
          showToast(
            `Внимание: запись создана с наложением времени (${collisionCheck.message})`,
            "warning",
            5000,
          );
        }

        curOnSlotClick({
          dateKey: curDateKey,
          startTime: hour,
          chairId: targetChairId,
          doctorUserId: targetDoctorId,
          doctorName: targetWaitlistDocName,
          durationMinutes: slotDuration,
          patientId: waitlistItem.patientId,
          patientName: waitlistItem.patientName || undefined,
          reason: waitlistItem.note || "Из листа ожидания",
        });

        if (waitlistItem.id) {
          const itemId = waitlistItem.id;
          void (async () => {
            try {
              await updateScheduleWaitlistStatus(itemId, "fulfilled");
            } catch (err) {
              clientLogger.warn("Failed to fulfill waitlist item", err, {
                module: "useAppointmentTrackController",
              });
            }
          })();
        }

        showToast(
          `Пациент «${waitlistItem.patientName || "из очереди"}» назначен в свободный слот`,
          "success",
          4000,
        );
      }
    } catch (err) {
      clientLogger.warn("[useAppointmentTrackController] Invalid drag-and-drop JSON payload", err);
    }
  },
  [],
  );

  const isSingleChair = effectiveChairs.length === 1;
  const morningSlots = useMemo(() => timeSlots.filter(isMorningSlot), [timeSlots]);
  const eveningSlots = useMemo(() => {
    const raw = timeSlots.filter((s) => !isMorningSlot(s));
    if (raw.length <= 1) return raw;
    const lastSlot = raw[raw.length - 1];
    if (!lastSlot || !lastSlot.endsWith(":00")) return raw;
    const lastSlotMin = calcSlotStartMin(lastSlot);
    const hasApptAtOrAfterLastBoundary = (appointments ?? []).some((appt) => {
      if (appt.status === "cancelled" || !appt.startsAt) return false;
      const localStart = toDateTimeLocalValue(appt.startsAt, timezone);
      if (!localStart || localStart.slice(0, 10) !== dateKey) return false;
      const hh = Number.parseInt(localStart.slice(11, 13), 10);
      const mm = Number.parseInt(localStart.slice(14, 16), 10);
      return Number.isFinite(hh) && Number.isFinite(mm) && hh * 60 + mm >= lastSlotMin;
    });
    return hasApptAtOrAfterLastBoundary ? raw : raw.slice(0, -1);
  }, [timeSlots, appointments, toDateTimeLocalValue, timezone, dateKey]);
  const canSplitShift =
    isSingleChair && morningSlots.length > 0 && eveningSlots.length > 0;
  const closePendingSwap = useCallback(() => setPendingSwap(null), []);

  return useMemo(
    () => ({
      effectiveDensityMode,
      baseSlotHeightPx,
      handleSlotDrop,
      canSplitShift,
      morningSlots,
      eveningSlots,
      isSingleChair,
      pendingSwap,
      isSwapSubmitting,
      confirmPendingSwap,
      closePendingSwap,
    }),
    [
      effectiveDensityMode,
      baseSlotHeightPx,
      handleSlotDrop,
      canSplitShift,
      morningSlots,
      eveningSlots,
      isSingleChair,
      pendingSwap,
      isSwapSubmitting,
      confirmPendingSwap,
      closePendingSwap,
    ],
  );
}
