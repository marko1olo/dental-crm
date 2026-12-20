import React, { useRef, useState } from "react";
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
import { calcBaseSlotHeightPx, isMorningSlot } from "./appointmentTrackUtils";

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

  const confirmPendingSwap = async () => {
    if (!pendingSwap || typeof onAppointmentMove !== "function" || isSwapSubmitting) {
      setPendingSwap(null);
      return;
    }
    setIsSwapSubmitting(true);
    try {
      const ok = await executeConfirmedAppointmentSwap({
        pendingSwap,
        onAppointmentMove,
        patients: dashboard?.patients,
        patientName,
      });
      if (ok) {
        setPendingSwap(null);
      }
    } finally {
      setIsSwapSubmitting(false);
    }
  };

  // Slot drop helper for Drag-and-Drop & Waitlist items
  const handleSlotDrop = (e: React.DragEvent, chair: { id: string; [key: string]: unknown }, hour: string) => {
    if (inFlightDropRef.current) return;
    try {
      dragGhostManager.endDrag();
      const rawData = e.dataTransfer.getData("application/json");
      if (!rawData) return;
      const data = JSON.parse(rawData);
      if (data?.type === "appointment" && data.appointmentId) {
        const sourceAppt = (appointments ?? []).find(
          (x) => x.id === data.appointmentId,
        );
        if (!sourceAppt) return;
        const targetChairId = chair.id !== "default-chair" ? chair.id : null;
        const quantizedHour = snapSlotHourTo15Min(hour);
        const assignedDocId = getDoctorForChairAndHour(chair.id, quantizedHour);
        const targetDoctorId =
          selectedDoctorId || assignedDocId || sourceAppt.doctorUserId;
        const targetDocName =
          dashboard?.clinicSettings?.staff?.find((m) => m.id === targetDoctorId)
            ?.fullName ||
          effectiveChairAssignments[chair.id]?.doctorName ||
          undefined;
        const slotDuration = data.durationMinutes || 30;
        const { startIso: targetStartIso, endIso: targetEndIso } =
          safeBuildSlotIso(dateKey, quantizedHour, slotDuration, timezone);
        const isSourceCito = isCitoAppointment(sourceAppt);

        // W62: Drop directly onto another appointment triggers Swap preview ("Было -> Станет")
        if (typeof onAppointmentMove === "function") {
          const preview = resolveOccupiedSlotSwapPreview({
            sourceAppt,
            targetStartIso,
            targetEndIso,
            targetChairId,
            appointments,
            timezone,
            toDateTimeLocalValue,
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
          appointments,
          {
            excludeAppointmentId: sourceAppt.id,
            staff: dashboard?.clinicSettings?.staff,
            chairs: dashboard?.clinicSettings?.chairs,
            patients: dashboard?.patients,
            chairMaintenanceBlocks: effectiveMaintenanceBlocks,
            formatTimeFn: (iso) =>
              toDateTimeLocalValue(iso, timezone).slice(11, 16),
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

        if (typeof onAppointmentMove === "function") {
          inFlightDropRef.current = true;
          void Promise.resolve(
            onAppointmentMove(sourceAppt.id, {
              startsAt: targetStartIso,
              endsAt: targetEndIso,
              chairId: targetChairId,
              doctorUserId: targetDoctorId,
              allowOverbooking: Boolean(collisionCheck.isCitoOverbooking),
              allowEmergencyOverride: isSourceCito,
            }),
          ).then((result) => {
            if (result !== false) {
              const pName = patientName
                ? patientName(dashboard?.patients ?? [], sourceAppt.patientId)
                : "Пациент";
              showRollbackToast(
                `«${pName}» перенесен(а) на ${quantizedHour}`,
                () => {
                  void Promise.resolve(
                    onAppointmentMove(sourceAppt.id, {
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
          onSlotClick({
            dateKey,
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
        const assignedDocId = getDoctorForChairAndHour(chair.id, hour);
        const targetDoctorId =
          selectedDoctorId ||
          assignedDocId ||
          waitlistItem.preferredDoctorId ||
          (dashboard?.clinicSettings?.staff?.find(
            (m) => m.active && m.role === "doctor",
          )?.id ??
            null);
        const targetWaitlistDocName =
          dashboard?.clinicSettings?.staff?.find((m) => m.id === targetDoctorId)
            ?.fullName ||
          effectiveChairAssignments[chair.id]?.doctorName ||
          undefined;
        const slotDuration = waitlistItem.durationMinutes || 30;
        const { startIso: targetStartIso, endIso: targetEndIso } =
          safeBuildSlotIso(dateKey, hour, slotDuration, timezone);

        const collisionCheck = checkAppointmentResourceCollision(
          {
            startsAt: targetStartIso,
            endsAt: targetEndIso,
            doctorUserId: targetDoctorId,
            chairId: targetChairId,
            patientId: waitlistItem.patientId,
          },
          appointments,
          {
            staff: dashboard?.clinicSettings?.staff,
            chairs: dashboard?.clinicSettings?.chairs,
            patients: dashboard?.patients,
            formatTimeFn: (iso) =>
              toDateTimeLocalValue(iso, timezone).slice(11, 16),
          },
        );

        if (collisionCheck.hasCollision) {
          showToast(
            `Внимание: запись создана с наложением времени (${collisionCheck.message})`,
            "warning",
            5000,
          );
        }

        onSlotClick({
          dateKey,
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
  };

  const isSingleChair = effectiveChairs.length === 1;
  const morningSlots = timeSlots.filter(isMorningSlot);
  const eveningSlots = timeSlots.filter((s) => !isMorningSlot(s));
  const canSplitShift =
    isSingleChair && morningSlots.length > 0 && eveningSlots.length > 0;

  return {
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
    closePendingSwap: () => setPendingSwap(null),
  };
}
