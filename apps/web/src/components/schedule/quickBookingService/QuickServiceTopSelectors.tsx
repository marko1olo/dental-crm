import React from "react";
import { QuickAppointmentTypeSelector, QuickSegmentedStatusHeader } from "./QuickPresetChipsBar";
import { SelectedServicesSummaryCard } from "./SelectedServicesSummaryCard";
import type { QuickBookingServiceSectionProps } from "./types";

type QuickServiceTopSelectorsProps = Pick<
  QuickBookingServiceSectionProps,
  | "appointmentType"
  | "handleSelectAppointmentType"
  | "status"
  | "setStatus"
  | "reason"
  | "setReason"
  | "initialSlot"
>;

export function QuickServiceTopSelectors({
  appointmentType,
  handleSelectAppointmentType,
  status,
  setStatus,
  reason,
  setReason,
  initialSlot,
  hideSegmentedHeader = false,
  hideTypeSelector = false,
}: QuickServiceTopSelectorsProps & {
  hideSegmentedHeader?: boolean | undefined;
  hideTypeSelector?: boolean | undefined;
}) {
  const typeSummary =
    appointmentType === "emergency"
      ? "Острая боль"
      : appointmentType === "secondary"
        ? "Повторный"
        : "Первичный";

  return (
    <>
      <SelectedServicesSummaryCard initialSlot={initialSlot} />
      {(!hideSegmentedHeader || !hideTypeSelector) && (
        <details
          open={appointmentType === "emergency" || undefined}
          className="w-full rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3 py-1.5"
        >
          <summary className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer select-none py-0.5 list-none">
            <span>
              Приоритет и тип приёма:{" "}
              <strong className="text-[var(--ink)]">{typeSummary}</strong>
            </span>
            <span className="text-[11px] text-[var(--primary)] shrink-0">
              Изменить ▾
            </span>
          </summary>
          <div className="space-y-2 pt-2">
            {!hideSegmentedHeader && (
              <QuickSegmentedStatusHeader
                appointmentType={appointmentType}
                handleSelectAppointmentType={handleSelectAppointmentType}
                status={status}
                setStatus={setStatus}
                reason={reason}
                setReason={setReason}
              />
            )}
            {!hideTypeSelector && (
              <QuickAppointmentTypeSelector
                appointmentType={appointmentType}
                handleSelectAppointmentType={handleSelectAppointmentType}
              />
            )}
          </div>
        </details>
      )}
    </>
  );
}
