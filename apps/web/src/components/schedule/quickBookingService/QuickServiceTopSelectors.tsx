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
  return (
    <>
      <SelectedServicesSummaryCard initialSlot={initialSlot} />
      {(!hideSegmentedHeader || !hideTypeSelector) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 w-full items-end">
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
      )}
    </>
  );
}
