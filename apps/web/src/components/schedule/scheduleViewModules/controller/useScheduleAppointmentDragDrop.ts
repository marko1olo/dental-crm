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
      if (detail && typeof detail === "object") {
        setQuickBookingSlot(detail as QuickBookingSlotInfo);
        setQuickBookingOpen(true);
      }
    });
  }, []);

  // Слушатель событий открытия листа ожидания под освободившийся слот (десктоп и мобильный)
  useEffect(() => {
    return onClinicEvent("schedule:open-waitlist-for-slot", (detail) => {
      const slot =
        detail && typeof detail === "object" && "slotInfo" in detail
          ? (detail.slotInfo as TargetSlotInfo | undefined)
          : (detail as TargetSlotInfo | undefined);
      if (slot && typeof slot === "object" && ("appointmentId" in slot || "startsAt" in slot)) {
        setWaitlistQuickFillSlot(slot);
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
