import React from "react";
import type { Dashboard } from "@dental/shared";
import { DayConfirmationsPanel } from "../DayConfirmationsPanel";
import { FreedSlotsPanel } from "../FreedSlotsPanel";
import { ScheduleClipboardPanel } from "../ScheduleClipboardPanel";
import { ScheduleShiftAnalytics, type ScheduleShiftWarning } from "../ScheduleShiftAnalytics";
import type { DoctorShift } from "../roster/DoctorShiftRosterModal";
import { useClinicDomainInvalidation } from "../../../lib/query/index";

export interface ScheduleToolbarPanelsProps {
  showConfirmationsPanel: boolean;
  onCloseConfirmations?: (() => void) | undefined;
  showFreedSlotsPanel: boolean;
  onCloseFreedSlots?: (() => void) | undefined;
  showClipboardPanel: boolean;
  onCloseClipboard?: (() => void) | undefined;
  showShiftAnalytics: boolean;
  clipboardReloadToken: number;
  loadDashboard?: ((options?: { adminSecret?: string }) => void | Promise<void>) | undefined;
  dashboard: Dashboard | null | undefined;
  shiftWarnings?: readonly ScheduleShiftWarning[] | ScheduleShiftWarning[] | Dashboard["shiftIntelligence"]["scheduleWarnings"] | undefined;
  openScheduleWarning?: ((w: ScheduleShiftWarning) => void) | undefined;
  onOpenDoctorShiftDrawer?: ((shiftToEdit?: Partial<DoctorShift> | null) => void) | undefined;
  onOpenChairDateRangeModal?: (() => void) | undefined;
}

export function ScheduleToolbarPanels({
  showConfirmationsPanel,
  onCloseConfirmations,
  showFreedSlotsPanel,
  onCloseFreedSlots,
  showClipboardPanel,
  onCloseClipboard,
  showShiftAnalytics,
  clipboardReloadToken,
  dashboard,
  shiftWarnings,
  openScheduleWarning,
  onOpenDoctorShiftDrawer,
  onOpenChairDateRangeModal,
}: ScheduleToolbarPanelsProps) {
  const invalidateDomains = useClinicDomainInvalidation();
  return (
    <>
      {showConfirmationsPanel && <DayConfirmationsPanel onClose={onCloseConfirmations} />}
      {showFreedSlotsPanel && <FreedSlotsPanel onClose={onCloseFreedSlots} />}
      {showClipboardPanel && (
        <ScheduleClipboardPanel
          reloadToken={clipboardReloadToken}
          onClose={onCloseClipboard}
          onPasted={() => {
            void invalidateDomains(["schedule"]);
          }}
        />
      )}

      {showShiftAnalytics && (
        <ScheduleShiftAnalytics
          dashboard={dashboard}
          shiftWarnings={shiftWarnings}
          onOpenWarning={openScheduleWarning}
          onOpenDoctorShiftDrawer={onOpenDoctorShiftDrawer}
          onOpenChairDateRangeModal={onOpenChairDateRangeModal}
        />
      )}
    </>
  );
}
