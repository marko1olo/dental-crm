import React, { useState } from "react";
import { z } from "zod";
import { type Appointment } from "@dental/shared";
import {
  clinicQueryKeys,
  resolveActiveClinicQueryOrgId,
  useClinicMutation,
} from "../../lib/query/index";
import { useScheduleStore } from "../../store/scheduleStore";
import { showToast } from "../GlobalToast";
import { ResponsiveModalSurface } from "../ui";
import type { PendingOnlineBookingsModalProps } from "./pendingOnlineBookingsTypes";
import { PendingOnlineBookingCard } from "./PendingOnlineBookingCard";
import { PendingOnlineBookingsEmptyState } from "./PendingOnlineBookingsEmptyState";

export type { PendingOnlineBookingsModalProps };

const confirmBookingResponseSchema = z
  .object({
    success: z.boolean().optional(),
    appointment: z.object({ id: z.string() }).passthrough().optional(),
  })
  .passthrough();

export const PendingOnlineBookingsModal: React.FC<PendingOnlineBookingsModalProps> = ({
  isOpen,
  onClose,
  pendingBookings,
  dashboard,
  onSelectAppointment,
}) => {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const activeOrgId = resolveActiveClinicQueryOrgId();
  const confirmBookingMutation = useClinicMutation<
    { bookingId: string },
    z.infer<typeof confirmBookingResponseSchema>
  >({
    endpoint: (input) => `/api/appointments/${encodeURIComponent(input.bookingId)}`,
    method: "PATCH",
    responseSchema: confirmBookingResponseSchema,
    invalidates: () => [clinicQueryKeys.schedule.all(activeOrgId)],
    offlinePolicy: "online_only_with_retry_toast",
    errorTitle: "Ошибка подтверждения записи",
    buildBody: () => ({ status: "confirmed" }),
  });

  if (!isOpen) return null;

  const handleConfirmBooking = async (booking: Appointment) => {
    try {
      setConfirmingId(booking.id);
      const outcome = await confirmBookingMutation.mutateAsync({ bookingId: booking.id });
      if (outcome.status === "synced" && outcome.data.appointment) {
        useScheduleStore.getState().upsertAppointment({
          ...booking,
          ...outcome.data.appointment,
          status: "confirmed",
        });
      }
      showToast("Запись подтверждена! Слот зафиксирован в расписании.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Ошибка подтверждения записи", "error");
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <ResponsiveModalSurface
      open={isOpen}
      onClose={onClose}
      title="Входящие онлайн-заявки с сайта"
      mobileTitle="Онлайн-заявки"
      subtitle="Пациенты, забронировавшие слоты через виджет записи"
      size="lg"
      mobilePresentation="bottom-sheet"
      testId="pending-online-bookings-modal"
      headerActions={
        <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-[var(--primary-soft)] text-[var(--primary)]">
          {pendingBookings.length} {pendingBookings.length === 1 ? "заявка" : "заявок"}
        </span>
      }
      footer={
        <span className="text-xs text-[var(--ink-muted)]">
          Подтверждение фиксирует слот в расписании и отправляет уведомление пациенту
        </span>
      }
    >
      <div className="space-y-3.5">
        {pendingBookings.length === 0 ? (
          <PendingOnlineBookingsEmptyState />
        ) : (
          pendingBookings.map((booking) => (
            <PendingOnlineBookingCard
              key={booking.id}
              booking={booking}
              dashboard={dashboard}
              isConfirming={confirmingId === booking.id}
              onConfirm={handleConfirmBooking}
              onSelectAppointment={onSelectAppointment}
            />
          ))
        )}
      </div>
    </ResponsiveModalSurface>
  );
};

export default PendingOnlineBookingsModal;
