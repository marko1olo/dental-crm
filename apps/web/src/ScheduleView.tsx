import React, { memo } from "react";
import { createPortal } from "react-dom";
import { ScheduleDisconnectedState } from "./components/schedule/view/ScheduleDisconnectedState";
import { useScheduleViewController } from "./components/schedule/scheduleViewModules/useScheduleViewController";
import { ScheduleViewToolbar } from "./components/schedule/view/ScheduleViewToolbar";
import { ScheduleViewBody } from "./components/schedule/view/ScheduleViewBody";
import { ScheduleViewModals } from "./components/schedule/view/ScheduleViewModals";
import type { ScheduleViewProps } from "./components/schedule/scheduleViewModules/types";

// Zero-downtime backwards-compatible re-exports
export {
  buildChairDoctorAssignmentsFromShifts,
  buildChairDoctorAssignmentsByDate,
} from "./components/schedule/scheduleViewModules/scheduleViewConstants";

export type {
  AppointmentScheduleDraft,
  AppointmentScheduleSaveState,
  TextFieldChangeEvent,
  SelectChangeEvent,
  ScheduleViewProps,
} from "./components/schedule/scheduleViewModules/types";

export {
  activeVisitLockedAppointmentStatuses,
} from "./components/schedule/scheduleViewModules/scheduleViewConstants";

export function ScheduleView(rawProps?: Partial<ScheduleViewProps>) {
  const ctrl = useScheduleViewController(rawProps);

  if (!ctrl.dashboard) {
    return <ScheduleDisconnectedState onRetry={ctrl.handleRetryDashboard} />;
  }

  return (
    <div
      className={`schedule-panel border-0 bg-transparent p-0 shadow-none ${ctrl.isMobile ? "schedule-mobile-panel" : ""}`}
      id="schedule"
      data-testid="schedule-view"
    >
      {!ctrl.isMobile && (
        <ScheduleViewToolbar {...ctrl.headerToolbarProps} />
      )}
      <ScheduleViewBody {...ctrl.activeViewPortProps} />
      {typeof document !== "undefined"
        ? createPortal(<ScheduleViewModals {...ctrl.modalsLayerProps} />, document.body)
        : <ScheduleViewModals {...ctrl.modalsLayerProps} />}
    </div>
  );
}

export default ScheduleView;
