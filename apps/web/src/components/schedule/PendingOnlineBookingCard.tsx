import React, { useRef } from "react";
import { Clock, User, Phone, Stethoscope, Armchair, FileText, Check } from "lucide-react";
import type { Appointment, Dashboard } from "@dental/shared";
import { DenteButton } from "../ui";
import { formatDateTime, getDoctorName, getChairName, getPatientInfo } from "./pendingOnlineBookingsHelpers";

export interface PendingOnlineBookingCardProps {
  booking: Appointment;
  dashboard: Dashboard | null | undefined;
  isConfirming: boolean;
  onConfirm: (booking: Appointment) => void | Promise<void>;
  onSelectAppointment?: ((app: Appointment) => void) | undefined;
}

export const PendingOnlineBookingCard: React.FC<PendingOnlineBookingCardProps> = ({
  booking,
  dashboard,
  isConfirming,
  onConfirm,
  onSelectAppointment,
}) => {
  const patInfo = getPatientInfo(dashboard, booking);
  const isBusyRef = useRef(false);

  const handleDebouncedConfirm = () => {
    if (isBusyRef.current || isConfirming) return;
    isBusyRef.current = true;
    Promise.resolve(onConfirm(booking)).finally(() => {
      setTimeout(() => {
        isBusyRef.current = false;
      }, 350);
    });
  };

  return (
    <div
      className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 hover:border-[var(--teal-border)] transition-colors space-y-3"
      data-testid={`pending-online-booking-card-${booking.id}`}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
          <Clock size={15} className="text-[var(--primary-text)] shrink-0" />
          <span>{formatDateTime(booking.startsAt, booking.endsAt)}</span>
        </div>
        <span className="inline-flex rounded bg-[var(--paper)] shrink-0">
          <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]">
            Ожидает подтверждения
          </span>
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
        <div className="flex items-center gap-2 text-[var(--ink)]">
          <User size={13} className="text-[var(--muted)] shrink-0" />
          <span className="font-semibold">{patInfo.name}</span>
          {patInfo.phone && (
            <span className="text-[var(--muted)] flex items-center gap-1 font-mono">
              <Phone size={11} className="text-current shrink-0" />
              {patInfo.phone}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[var(--ink)]">
          <Stethoscope size={13} className="text-[var(--muted)] shrink-0" />
          <span>{getDoctorName(dashboard, booking.doctorUserId ?? undefined)}</span>
        </div>
        <div className="flex items-center gap-2 text-[var(--ink)]">
          <Armchair size={13} className="text-[var(--muted)] shrink-0" />
          <span>{getChairName(dashboard, booking.chairId ?? undefined)}</span>
        </div>
        {booking.reason && (
          <div className="flex items-center gap-2 text-[var(--ink)]">
            <FileText size={13} className="text-[var(--muted)] shrink-0" />
            <span className="truncate">{booking.reason}</span>
          </div>
        )}
      </div>

      {booking.comment && (
        <div className="text-xs text-[var(--muted)] bg-[var(--paper)] p-2 rounded-lg border border-[var(--line)]">
          <span className="font-semibold text-[var(--ink)]">Примечание: </span>
          {booking.comment}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1 border-t border-[var(--line)]/50">
        {onSelectAppointment && (
          <DenteButton
            variant="secondary"
            size="sm"
            onClick={() => onSelectAppointment(booking)}
            data-testid={`view-online-booking-details-btn-${booking.id}`}
          >
            Детали записи
          </DenteButton>
        )}
        <DenteButton
          variant="secondary"
          size="sm"
          clinicalAutonomy
          loading={isConfirming}
          onClick={handleDebouncedConfirm}
          leftIcon={<Check />}
          className="border-[var(--primary)]/40 text-[var(--primary-text)] hover:bg-[var(--primary-soft)]"
          data-testid={`confirm-online-booking-btn-${booking.id}`}
          data-test-confirm="slot"
        >
          {isConfirming ? "Подтверждение…" : "Подтвердить и занять слот"}
        </DenteButton>
      </div>
    </div>
  );
};
