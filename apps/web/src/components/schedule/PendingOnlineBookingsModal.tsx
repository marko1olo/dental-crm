import React, { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { type Appointment } from "@dental/shared";
import {
  clinicQueryKeys,
  resolveActiveClinicQueryOrgId,
  useSafeClinicQueryClient,
} from "../../lib/query/index";
import { patchAppointment } from "../../services/scheduleApi";
import { useScheduleStore } from "../../store/scheduleStore";
import { showToast } from "../GlobalToast";
import { ResponsiveModalSurface } from "../ui";
import type { PendingOnlineBookingsModalProps } from "./pendingOnlineBookingsTypes";
import { PendingOnlineBookingCard } from "./PendingOnlineBookingCard";
import { PendingOnlineBookingsEmptyState } from "./PendingOnlineBookingsEmptyState";

export type { PendingOnlineBookingsModalProps };

export const PendingOnlineBookingsModal: React.FC<PendingOnlineBookingsModalProps> = ({
  isOpen,
  onClose,
  pendingBookings,
  dashboard,
  onSelectAppointment,
}) => {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const activeOrgId = resolveActiveClinicQueryOrgId();
  const queryClient = useSafeClinicQueryClient();
  const confirmBookingMutation = useMutation({
    mutationFn: async (input: { bookingId: string }) =>
      patchAppointment(input.bookingId, { status: "confirmed" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: clinicQueryKeys.schedule.all(activeOrgId),
      });
    },
  }, queryClient);

  if (!isOpen) return null;

  const handleConfirmBooking = async (booking: Appointment) => {
    try {
      setConfirmingId(booking.id);
      const result = await confirmBookingMutation.mutateAsync({ bookingId: booking.id });
      if (result.appointment) {
        useScheduleStore.getState().upsertAppointment({
          ...booking,
          ...result.appointment,
          status: "confirmed",
        });
      }
      showToast("Запись подтверждена! Слот зафиксирован в расписании.", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ошибка подтверждения записи";
      showToast(msg, "error");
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
        <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-[var(--primary-soft)] text-[var(--primary-text)]">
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
