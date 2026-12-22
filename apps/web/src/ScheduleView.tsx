import React, { Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { CitoInitialSlotContext } from "./components/visit/CitoEmergencyIntakeModal";
import { lazyWithRetry } from "./lib/lazyWithRetry";
import { DenteModalLoadingFallback } from "./components/ui";
import { onClinicEvent } from "./lib/clinicEventBus";

const CitoEmergencyIntakeModal = lazyWithRetry(() =>
	import("./components/visit/CitoEmergencyIntakeModal").then((m) => ({
		default: m.CitoEmergencyIntakeModal,
	})),
);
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
  const [isCitoOpen, setIsCitoOpen] = useState(false);
  const [citoContext, setCitoContext] = useState<CitoInitialSlotContext | null>(null);

  useEffect(() => {
    return onClinicEvent("schedule:open-cito-intake", (detail) => {
      if (detail && typeof detail === "object") {
        const dateKey = Reflect.get(detail, "dateKey");
        const startsAt = Reflect.get(detail, "startsAt");
        const doctorUserId = Reflect.get(detail, "doctorUserId");
        const chairId = Reflect.get(detail, "chairId");
        setCitoContext({
          dateKey: typeof dateKey === "string" ? dateKey : undefined,
          startsAt: typeof startsAt === "string" ? startsAt : undefined,
          doctorUserId: typeof doctorUserId === "string" ? doctorUserId : undefined,
          chairId: typeof chairId === "string" ? chairId : undefined,
        });
      } else {
        setCitoContext(null);
      }
      setIsCitoOpen(true);
    });
  }, []);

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
      {isCitoOpen && (
        <Suspense fallback={<DenteModalLoadingFallback />}>
          <CitoEmergencyIntakeModal
            open={isCitoOpen}
            onClose={() => setIsCitoOpen(false)}
            dashboard={ctrl.dashboard}
            initialContext={citoContext}
            onSuccess={() => setIsCitoOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default ScheduleView;
