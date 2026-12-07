/**
 * useScheduleAppointmentDragDrop.ts
 *
 * Layer 2: Логика сценического бронирования, быстрого добавления в слот,
 * интеграции с листом ожидания (Waitlist) и обработки перетаскиваний без утечек слушателей.
 */

import { useCallback, useEffect, useState } from "react";
import type { QuickBookingSlotInfo } from "../../QuickBookingDrawer";
import type { TargetSlotInfo } from "../../waitlist/WaitlistDrawer";
import type {
  ScheduleAppointmentDragDropOptions,
  ScheduleAppointmentDragDropResult,
} from "./scheduleViewControllerTypes";

import { useUiSurfaceStore } from "../../../../store/uiSurfaceStore";
import { onClinicEvent } from "../../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../../utils/typeGuards";

function toQuickBookingSlotInfo(detail: unknown): QuickBookingSlotInfo | null {
  if (!isPlainRecord(detail)) return null;
  const result: QuickBookingSlotInfo = {};
  if (typeof detail.dateKey === "string") result.dateKey = detail.dateKey;
  if (typeof detail.startTime === "string") result.startTime = detail.startTime;
  if (typeof detail.startsAt === "string") result.startsAt = detail.startsAt;
  if (typeof detail.endsAt === "string") result.endsAt = detail.endsAt;
  if (typeof detail.doctorUserId === "string" || detail.doctorUserId === null) result.doctorUserId = detail.doctorUserId;
  if (typeof detail.doctorName === "string" || detail.doctorName === null) result.doctorName = detail.doctorName;
  if (typeof detail.chairId === "string" || detail.chairId === null) result.chairId = detail.chairId;
  if (typeof detail.chairName === "string" || detail.chairName === null) result.chairName = detail.chairName;
  if (typeof detail.durationMinutes === "number") result.durationMinutes = detail.durationMinutes;
  if (typeof detail.reason === "string" || detail.reason === null) result.reason = detail.reason;
  if (typeof detail.isCitoEmergency === "boolean") result.isCitoEmergency = detail.isCitoEmergency;
  if (typeof detail.patientId === "string" || detail.patientId === null) result.patientId = detail.patientId;
  if (typeof detail.patientName === "string" || detail.patientName === null) result.patientName = detail.patientName;
  if (typeof detail.patientPhone === "string" || detail.patientPhone === null) result.patientPhone = detail.patientPhone;
  if (typeof detail.treatmentPlanId === "string" || detail.treatmentPlanId === null) result.treatmentPlanId = detail.treatmentPlanId;
  if (typeof detail.planId === "string" || detail.planId === null) result.planId = detail.planId;
  if (typeof detail.stageId === "string" || detail.stageId === null) result.stageId = detail.stageId;
  if (typeof detail.stageNumber === "number" || detail.stageNumber === null) result.stageNumber = detail.stageNumber;
  if (typeof detail.stageTitle === "string" || detail.stageTitle === null) result.stageTitle = detail.stageTitle;
  if (typeof detail.estimatedDurationMinutes === "number") result.estimatedDurationMinutes = detail.estimatedDurationMinutes;
  if (typeof detail.appointmentId === "string" || detail.appointmentId === null) result.appointmentId = detail.appointmentId;
  if (typeof detail.labOrderId === "string" || detail.labOrderId === null) result.labOrderId = detail.labOrderId;
  if (typeof detail.comment === "string") result.comment = detail.comment;
  if (typeof detail.status === "string") result.status = detail.status;
  return result;
}

function isTargetSlotInfo(value: unknown): value is TargetSlotInfo {
  return isPlainRecord(value) && ("appointmentId" in value || "startsAt" in value);
}

export function useScheduleAppointmentDragDrop({
  pendingStageBooking,
  setPendingStageBooking,
}: ScheduleAppointmentDragDropOptions): ScheduleAppointmentDragDropResult {
  const [quickBookingOpen, setQuickBookingOpen] = useState(false);
  const [quickBookingSlot, setQuickBookingSlot] = useState<QuickBookingSlotInfo | null>(null);

  const [waitlistOpen, setWaitlistOpen] = useState(false);
  const [waitlistQuickFillSlot, setWaitlistQuickFillSlot] = useState<TargetSlotInfo | null>(null);

  // Обработка входящего бронирования этапа из плана лечения
  useEffect(() => {
    if (pendingStageBooking) {
      setQuickBookingSlot(pendingStageBooking);
      setQuickBookingOpen(true);
      setPendingStageBooking(null);
    }
  }, [pendingStageBooking, setPendingStageBooking]);

  // Слушатель событий бронирования этапа в активном расписании
  useEffect(() => {
    return onClinicEvent("schedule:book-stage-appointment", (detail) => {
      const slot = toQuickBookingSlotInfo(detail);
      if (slot) {
        setQuickBookingSlot(slot);
        setQuickBookingOpen(true);
      }
    });
  }, []);

  // Слушатель событий открытия листа ожидания под освободившийся слот (десктоп и мобильный)
  useEffect(() => {
    return onClinicEvent("schedule:open-waitlist-for-slot", (detail) => {
      const candidate =
        isPlainRecord(detail) && "slotInfo" in detail
          ? detail.slotInfo
          : detail;
      if (isTargetSlotInfo(candidate)) {
        setWaitlistQuickFillSlot(candidate);
      }
      setWaitlistOpen(true);
      useUiSurfaceStore.getState().openDrawer("waitlist");
    });
  }, []);

  const handleOpenWaitlistForSlot = useCallback((slot: TargetSlotInfo) => {
    setWaitlistQuickFillSlot(slot);
    setWaitlistOpen(true);
    useUiSurfaceStore.getState().openDrawer("waitlist");
  }, []);

  return {
    quickBookingOpen,
    setQuickBookingOpen,
    quickBookingSlot,
    setQuickBookingSlot,
    waitlistOpen,
    setWaitlistOpen,
    waitlistQuickFillSlot,
    setWaitlistQuickFillSlot,
    handleOpenWaitlistForSlot,
  };
}
