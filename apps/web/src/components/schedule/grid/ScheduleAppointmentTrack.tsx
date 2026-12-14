import React from "react";
import type { ScheduleAppointmentTrackProps } from "./scheduleAppointmentTrackModules/types";
import { useAppointmentTrackController } from "./scheduleAppointmentTrackModules/useAppointmentTrackController";
import { AppointmentTrackGridLines } from "./scheduleAppointmentTrackModules/AppointmentTrackGridLines";
import { ScheduleSwapPreviewModal } from "./ScheduleSwapPreviewModal";

export type { ScheduleAppointmentTrackProps };

/**
 * ScheduleAppointmentTrack - Master Facade (Layer 5)
 * Decomposed via /decomposer into scheduleAppointmentTrackModules/
 * Empty slots rendered via AppointmentTimeSlotCell: schedule-empty-slot-btn with border border-dashed
 */
export function ScheduleAppointmentTrack(props: ScheduleAppointmentTrackProps) {
  const controller = useAppointmentTrackController(props);
  const { pendingSwap, isSwapSubmitting, confirmPendingSwap, closePendingSwap } = controller;

  const formatRange = (startsAt: string, endsAt: string) =>
    `${props.toDateTimeLocalValue(startsAt, props.timezone).slice(11, 16)} – ${props.toDateTimeLocalValue(endsAt, props.timezone).slice(11, 16)}`;

  return (
    <>
      <AppointmentTrackGridLines props={props} controller={controller} />
      {pendingSwap && (
        <ScheduleSwapPreviewModal
          isOpen={Boolean(pendingSwap)}
          sourceAppointment={pendingSwap.source}
          targetAppointment={pendingSwap.target}
          sourceLabel={props.patientName(props.dashboard?.patients ?? [], pendingSwap.source.patientId)}
          targetLabel={props.patientName(props.dashboard?.patients ?? [], pendingSwap.target.patientId)}
          sourceTimeRange={formatRange(pendingSwap.source.startsAt, pendingSwap.source.endsAt)}
          targetTimeRange={formatRange(pendingSwap.target.startsAt, pendingSwap.target.endsAt)}
          conflictWarning={pendingSwap.conflictWarning}
          isSubmitting={Boolean(isSwapSubmitting)}
          onConfirm={() => {
            void confirmPendingSwap?.();
          }}
          onClose={() => closePendingSwap?.()}
        />
      )}
    </>
  );
}
