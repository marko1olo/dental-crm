import React, { Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { CitoInitialSlotContext } from "./components/visit/CitoEmergencyIntakeModal";
import { lazyWithRetry } from "./lib/lazyWithRetry";
import { DenteModalLoadingFallback, DenteStatusBanner } from "./components/ui";
import { onClinicEvent } from "./lib/clinicEventBus";
import { subscribeClinicHashRoute } from "./router/hashRouteBus";
import { useScheduleStore } from "./store/scheduleStore";
import { useOrgSwitchGeneration } from "./hooks/useOrgSwitchGeneration";
import { isPlainRecord } from "./utils/typeGuards";

export function parseStrictScheduleDateKey(candidate: string | null | undefined): string | null {
  if (!candidate || typeof candidate !== "string") return null;
  const trimmed = candidate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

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

function ScheduleViewContent(rawProps?: Partial<ScheduleViewProps>) {
  const ctrl = useScheduleViewController(rawProps);
  const [isCitoOpen, setIsCitoOpen] = useState(false);
  const [citoContext, setCitoContext] = useState<CitoInitialSlotContext | null>(null);

  useEffect(() => {
    const applyDate = (candidate: string | null | undefined) => {
      const validDate = parseStrictScheduleDateKey(candidate);
      if (validDate) {
        const store = useScheduleStore.getState();
        if (store.scheduleDateFilter !== validDate) {
          store.setScheduleDateFilter(validDate);
        }
      }
    };
    const unsubHash = subscribeClinicHashRoute(
      (snapshot) => {
        applyDate(snapshot.params.get("date"));
      },
      { immediate: true },
    );
    const unsubDateEvent = onClinicEvent("schedule:date-change", (detail) => {
      if (typeof detail === "string") {
        applyDate(detail.trim());
        return;
      }
      if (isPlainRecord(detail)) {
        const rawDate =
          typeof detail.date === "string"
            ? detail.date
            : typeof detail.dateKey === "string"
              ? detail.dateKey
              : undefined;
        applyDate(rawDate?.trim());
      }
    });
    return () => {
      unsubHash();
      unsubDateEvent();
    };
  }, []);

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
      <DenteStatusBanner
        visible={ctrl.scheduleTruncated}
        tone="warning"
        message="Показаны первые 1 000 записей расписания"
        detail="Уточните дату, врача или кресло, чтобы увидеть остальные приёмы."
        className="mb-2"
      />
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

export function ScheduleView(rawProps?: Partial<ScheduleViewProps>) {
  const orgSwitchGen = useOrgSwitchGeneration(
    rawProps?.dashboard?.clinicSettings?.profile?.organizationId,
  );
  return <ScheduleViewContent key={orgSwitchGen} {...(rawProps ?? {})} />;
}

export default ScheduleView;
