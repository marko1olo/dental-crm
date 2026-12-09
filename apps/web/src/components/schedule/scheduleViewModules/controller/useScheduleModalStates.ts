/**
 * useScheduleModalStates.ts
 *
 * Layer 3: Управление состояниями открытия/закрытия модальных окон и служебных панелей расписания.
 */

import { useEffect, useState } from "react";
import type { Appointment } from "@dental/shared";
import { onClinicEvent } from "../../../../lib/clinicEventBus";
import { readOptionalStringProp } from "../../../../utils/typeGuards";
import {
  isValidIsoDateKey,
  parseScheduleFreeSlotsHash,
  type FreeSlotsDrilldownTarget,
} from "../../doctorFreeSlots/freeSlotsRouteParams";
import type { QuickAddChairData } from "../../QuickAddChairModal";

export function useScheduleModalStates() {
  const [showShiftAnalytics, setShowShiftAnalytics] = useState(false);
  const [isRosterModalOpen, setIsRosterModalOpen] = useState(false);
  const [isCalendarSyncModalOpen, setIsCalendarSyncModalOpen] = useState(false);
  const [isTomorrowRemindersOpen, setIsTomorrowRemindersOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.location.hash.includes("modal=tomorrow-reminders");
  });

  const [freeSlotsDrilldownTarget, setFreeSlotsDrilldownTarget] =
    useState<FreeSlotsDrilldownTarget | null>(() => {
      if (typeof window === "undefined") return null;
      const parsed = parseScheduleFreeSlotsHash(window.location.hash);
      return parsed ? { ...parsed, nonce: 1 } : null;
    });

  const [isSmartAiOpen, setIsSmartAiOpen] = useState(false);
  const [showConfirmationsPanel, setShowConfirmationsPanel] = useState(false);
  const [showFreedSlotsPanel, setShowFreedSlotsPanel] = useState(false);
  const [showClipboardPanel, setShowClipboardPanel] = useState(false);
  const [clipboardReloadToken, setClipboardReloadToken] = useState(0);

  const [modalAppointment, setModalAppointment] = useState<Appointment | null>(null);
  const [doctorFreeSlotsOpen, setDoctorFreeSlotsOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    return parseScheduleFreeSlotsHash(window.location.hash) !== null;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncModalFromHash = () => {
      if (window.location.hash.includes("modal=tomorrow-reminders")) {
        setIsTomorrowRemindersOpen(true);
      }
      const parsedFreeSlots = parseScheduleFreeSlotsHash(window.location.hash);
      if (parsedFreeSlots) {
        setFreeSlotsDrilldownTarget((prev) => ({
          ...parsedFreeSlots,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
        setDoctorFreeSlotsOpen(true);
      }
    };
    window.addEventListener("hashchange", syncModalFromHash);
    const unsubFreeSlotsEvent = onClinicEvent("schedule:open-free-slots", (detail) => {
      const date = readOptionalStringProp(detail, "date");
      const chairId = readOptionalStringProp(detail, "chairId");
      const chairName = readOptionalStringProp(detail, "chairName");
      setFreeSlotsDrilldownTarget((prev) => ({
        ...(date && isValidIsoDateKey(date) ? { date } : {}),
        ...(chairId ? { chairId } : {}),
        ...(chairName ? { chairName } : {}),
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      setDoctorFreeSlotsOpen(true);
    });
    return () => {
      window.removeEventListener("hashchange", syncModalFromHash);
      unsubFreeSlotsEvent();
    };
  }, []);
  const [preventiveInspectionOpen, setPreventiveInspectionOpen] = useState(false);
  const [isQuickAddChairOpen, setIsQuickAddChairOpen] = useState(false);
  const [editingChairData, setEditingChairData] = useState<QuickAddChairData | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [useManualSelects, setUseManualSelects] = useState(false);
  const [isPatientSearchOpen, setIsPatientSearchOpen] = useState(false);
  const [isPendingOnlineBookingsOpen, setIsPendingOnlineBookingsOpen] = useState(false);

  return {
    showShiftAnalytics,
    setShowShiftAnalytics,
    isRosterModalOpen,
    setIsRosterModalOpen,
    isCalendarSyncModalOpen,
    setIsCalendarSyncModalOpen,
    isTomorrowRemindersOpen,
    setIsTomorrowRemindersOpen,
    isSmartAiOpen,
    setIsSmartAiOpen,
    showConfirmationsPanel,
    setShowConfirmationsPanel,
    showFreedSlotsPanel,
    setShowFreedSlotsPanel,
    showClipboardPanel,
    setShowClipboardPanel,
    clipboardReloadToken,
    setClipboardReloadToken,
    modalAppointment,
    setModalAppointment,
    doctorFreeSlotsOpen,
    setDoctorFreeSlotsOpen,
    freeSlotsDrilldownTarget,
    setFreeSlotsDrilldownTarget,
    preventiveInspectionOpen,
    setPreventiveInspectionOpen,
    isQuickAddChairOpen,
    setIsQuickAddChairOpen,
    editingChairData,
    setEditingChairData,
    showCreateForm,
    setShowCreateForm,
    useManualSelects,
    setUseManualSelects,
    isPatientSearchOpen,
    setIsPatientSearchOpen,
    isPendingOnlineBookingsOpen,
    setIsPendingOnlineBookingsOpen,
  };
}

export type ScheduleModalStates = ReturnType<typeof useScheduleModalStates>;
