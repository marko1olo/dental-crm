import { useCallback, useEffect, useMemo, useRef } from "react";
import { z } from "zod";
import {
  resolveValidIanaTimeZone,
  todayDateKeyInTimeZone,
  type Appointment,
  type Dashboard,
} from "@dental/shared";
import {
  appointmentScheduleDraftFromAppointment as canonicalAppointmentScheduleDraftFromAppointment,
  appointmentScheduleMissingFields,
  normalizedAppointmentStatus as canonicalNormalizedAppointmentStatus,
  patientName as canonicalPatientName,
} from "../../../AppHelpers";
import { toDateTimeLocalValue as canonicalToDateTimeLocalValue } from "../../../utils/dateTimeUtils";
import { appointmentLabels as canonicalAppointmentLabels } from "../../../workspaceUiLabels";
import { showToast } from "../../GlobalToast";
import type { ScheduleShiftWarning } from "../ScheduleShiftAnalytics";
import { useScheduleStore } from "../../../store/scheduleStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { useAppLogicContext, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import { isPlainRecord } from "../../../utils/typeGuards";
import { useScheduleRealtime } from "../../../hooks/useScheduleRealtime";
import {
  clinicQueryKeys,
  resolveActiveClinicQueryOrgId,
  useClinicDomainInvalidation,
  useClinicQuery,
} from "../../../lib/query/index";
import { buildChairDoctorAssignmentsFromShifts } from "../view/scheduleViewShifts";
import type { AppointmentScheduleDraft } from "../view/scheduleViewTypes";
import { useScheduleRosterData } from "../view/useScheduleRosterData";
import { useScheduleChairDoctorOps } from "../view/useScheduleChairDoctorOps";
import { useScheduleShortcuts } from "../view/useScheduleShortcuts";
import { useScheduleFocus } from "../view/useScheduleFocus";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useScheduleShiftDrawerController } from "./useScheduleShiftDrawerController";
import { useScheduleFilterSummary } from "./useScheduleFilterSummary";
import { useScheduleGridNavigation } from "./controller/useScheduleGridNavigation";
import { useScheduleAppointmentDragDrop } from "./controller/useScheduleAppointmentDragDrop";
import { useScheduleModalStates } from "./controller/useScheduleModalStates";
import { buildScheduleComponentProps } from "./controller/useSchedulePropsAssembler";
import {
  isValidIsoDateKey,
  resolveFreeSlotsInitialChairId,
} from "../doctorFreeSlots/freeSlotsRouteParams";
import { parseScheduleAppointmentsResponse } from "../../../services/scheduleApi";
import type { ScheduleViewProps } from "./types";
import { useShallow } from "zustand/react/shallow";

const scheduleAppointmentsResponseSchema = z.union([
  z.array(z.object({ id: z.string() }).passthrough()),
  z
    .object({
      appointments: z.array(z.object({ id: z.string() }).passthrough()).optional(),
      data: z.array(z.object({ id: z.string() }).passthrough()).optional(),
      hasMore: z.boolean().optional(),
      truncated: z.boolean().optional(),
    })
    .passthrough(),
]);

function isAppointmentRecord(value: unknown): value is Appointment {
  return (
    isPlainRecord(value) &&
    typeof value.id === "string" &&
    typeof value.startsAt === "string" &&
    typeof value.endsAt === "string" &&
    typeof value.status === "string"
  );
}

export function useScheduleViewController(rawProps?: Partial<ScheduleViewProps>) {
  const logicContext = useAppLogicContext();
  const raw = rawProps ?? {};
  const setDashboard = raw.setDashboard ?? logicContext.setDashboard;
  const auth = raw.auth ?? logicContext.auth;
  const toDateTimeLocalValue = raw.toDateTimeLocalValue ?? canonicalToDateTimeLocalValue;
  const updateNewAppointmentDraft = raw.updateNewAppointmentDraft ?? logicContext.schedule?.updateNewAppointmentDraft ?? (() => {});
  const patientName = raw.patientName ?? canonicalPatientName;
  const appointmentLabels = raw.appointmentLabels ?? canonicalAppointmentLabels;
  const effectiveDashboard = raw.dashboard ?? logicContext.dashboard;
  const shiftWarnings = raw.shiftWarnings ?? effectiveDashboard?.shiftIntelligence?.scheduleWarnings ?? [];
  const openScheduleWarning = useMemo(() => {
    if (typeof raw.openScheduleWarning === "function") {
      return raw.openScheduleWarning;
    }
    const ctxWarningFn = logicContext.schedule ? Reflect.get(logicContext.schedule, "openScheduleWarning") : undefined;
    if (typeof ctxWarningFn === "function") {
      return (warning: ScheduleShiftWarning) => {
        Reflect.apply(ctxWarningFn, undefined, [warning]);
      };
    }
    return undefined;
  }, [raw.openScheduleWarning, logicContext.schedule]);

  const activeOrgId = resolveActiveClinicQueryOrgId();
  const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
  const scheduleQuery = useClinicQuery({
    queryKey: clinicQueryKeys.schedule.all(activeOrgId),
    endpoint: "/api/appointments",
    responseSchema: scheduleAppointmentsResponseSchema,
    unwrapEnvelope: false,
    enabled: Boolean(effectiveDashboard) && typeof window !== "undefined",
    staleTime: 20_000,
    errorTitle: "Ошибка загрузки расписания",
  });

  const schedulePage = useMemo(
    () => (scheduleQuery.data ? parseScheduleAppointmentsResponse(scheduleQuery.data) : null),
    [scheduleQuery.data],
  );
  const scheduleHasMore = Boolean(schedulePage?.hasMore);
  const scheduleTruncated = Boolean(schedulePage?.truncated);

  useEffect(() => {
    if (!schedulePage || schedulePage.appointments.length === 0 || typeof setDashboard !== "function") {
      return;
    }
    const items = schedulePage.appointments;
    setDashboard((prev) => {
      if (!prev) return prev;
      const incoming = items.filter(isAppointmentRecord);
      if (
        prev.appointments.length === incoming.length &&
        prev.appointments.every((item, idx) => {
          const nextItem = incoming[idx];
          if (!nextItem) return false;
          return (
            item.id === nextItem.id &&
            item.status === nextItem.status &&
            item.startsAt === nextItem.startsAt &&
            Reflect.get(item, "updatedAt") === Reflect.get(nextItem, "updatedAt")
          );
        })
      ) {
        return prev;
      }
      return {
        ...prev,
        appointments: incoming,
      };
    });
  }, [schedulePage, setDashboard]);

  const refreshSchedule = useCallback(() => {
    void invalidateDomains(["schedule", "patients"]);
  }, [invalidateDomains]);

  useScheduleRealtime(refreshSchedule);
  const isMobile = useIsMobile(768);

  const scheduleStore = useScheduleStore(useShallow((s) => s));
  const settingsStore = useSettingsStore(useShallow((s) => s));
  const modalStates = useScheduleModalStates();
  const appliedFreeSlotsNonceRef = useRef<number>(0);

  useEffect(() => {
    const target = modalStates.freeSlotsDrilldownTarget;
    if (!target || target.nonce === appliedFreeSlotsNonceRef.current) {
      return;
    }
    appliedFreeSlotsNonceRef.current = target.nonce;

    if (target.date && isValidIsoDateKey(target.date)) {
      scheduleStore.setScheduleDateFilter(target.date);
    }
    const chairs = (effectiveDashboard?.clinicSettings?.chairs ?? []).filter(
      (c) => c.active !== false,
    );
    const resolvedChairId = resolveFreeSlotsInitialChairId(
      chairs,
      target.chairId,
      target.chairName,
    );
    if (resolvedChairId) {
      scheduleStore.setScheduleChairFilterId(resolvedChairId);
    }
  }, [
    modalStates.freeSlotsDrilldownTarget,
    effectiveDashboard?.clinicSettings?.chairs,
    scheduleStore.setScheduleDateFilter,
    scheduleStore.setScheduleChairFilterId,
  ]);

  const clinicTimezone = resolveValidIanaTimeZone(
    effectiveDashboard?.clinicSettings?.profile?.timezone,
    "Europe/Moscow",
  );
  const todayScheduleDate = useCallback(() => {
    return todayDateKeyInTimeZone(clinicTimezone);
  }, [clinicTimezone]);

  const clinicToday = todayScheduleDate();
  const effectiveSortedAppointments = raw.sortedAppointments ?? logicContext?.sortedAppointments ?? [];

  const gridNav = useScheduleGridNavigation({
    scheduleDateFilter: scheduleStore.scheduleDateFilter || clinicToday,
    setScheduleDateFilter: scheduleStore.setScheduleDateFilter,
    clinicToday,
    todayScheduleDate,
    effectiveSortedAppointments,
    dashboard: effectiveDashboard,
    toDateTimeLocalValue,
    scheduleDoctorFilterId: scheduleStore.scheduleDoctorFilterId,
    scheduleAssistantFilterId: scheduleStore.scheduleAssistantFilterId,
    scheduleChairFilterId: scheduleStore.scheduleChairFilterId,
    setScheduleDoctorFilterId: scheduleStore.setScheduleDoctorFilterId,
    setScheduleAssistantFilterId: scheduleStore.setScheduleAssistantFilterId,
    setScheduleChairFilterId: scheduleStore.setScheduleChairFilterId,
    setScheduleStatusFilter: scheduleStore.setScheduleStatusFilter,
  });

  const dragDrop = useScheduleAppointmentDragDrop({
    dashboard: effectiveDashboard,
    pendingStageBooking: scheduleStore.pendingStageBooking,
    setPendingStageBooking: scheduleStore.setPendingStageBooking,
  });

  const preventiveCandidatesCount = useMemo(() => {
    if (!effectiveDashboard?.appointments || !effectiveDashboard?.patients) return 0;
    const now = Date.now();
    const thresholdMs = 150 * 24 * 3600 * 1000;
    const recentPatientIds = new Set(
      effectiveDashboard.appointments
        .filter((a: Appointment) => a.startsAt && now - new Date(a.startsAt).getTime() < thresholdMs)
        .map((a: Appointment) => a.patientId)
        .filter(Boolean),
    );
    return effectiveDashboard.patients.filter((p) => p.id && !recentPatientIds.has(p.id)).length;
  }, [
    effectiveDashboard?.patients,
    effectiveDashboard?.appointments,
  ]);

  const rosterData = useScheduleRosterData({
    dashboard: effectiveDashboard,
    sortedAppointments: effectiveSortedAppointments,
    auth,
    currentDateKey: gridNav.currentDateKey,
  });

  const computedChairDoctorAssignments = useMemo(() => {
    return buildChairDoctorAssignmentsFromShifts(
      rosterData.savedDoctorShifts,
      gridNav.currentDateKey,
    );
  }, [rosterData.savedDoctorShifts, gridNav.currentDateKey]);

  const chairOpsSetDashboard = useMemo(() => {
    if (!setDashboard) return undefined;
    return (updater: (prev: Dashboard) => Dashboard) => {
      setDashboard((current) => {
        if (!current) return current;
        return updater(current);
      });
    };
  }, [setDashboard]);

  const chairOps = useScheduleChairDoctorOps({
    loadDashboard: refreshSchedule,
    setDashboard: chairOpsSetDashboard,
    setScheduleChairFilterId: scheduleStore.setScheduleChairFilterId,
    setEditingChairData: modalStates.setEditingChairData,
    setIsQuickAddChairOpen: modalStates.setIsQuickAddChairOpen,
    setSavedDoctorShifts: rosterData.setSavedDoctorShifts,
    currentDateKey: gridNav.currentDateKey,
    auth,
    showToast,
  });

  const shiftDrawerCtrl = useScheduleShiftDrawerController({
    currentDateKey: gridNav.currentDateKey,
    scheduleDoctorFilterId: scheduleStore.scheduleDoctorFilterId,
    scheduleChairFilterId: scheduleStore.scheduleChairFilterId,
    rosterStaffList: rosterData.rosterStaffList,
    rosterCabinets: rosterData.rosterCabinets,
    scheduleDoctors: rosterData.scheduleDoctors,
    dashboard: effectiveDashboard,
    savedDoctorShifts: rosterData.savedDoctorShifts,
    handleSaveDoctorShifts: rosterData.handleSaveDoctorShifts,
  });

  const { focusNewAppointmentEditor } = useScheduleFocus({
    showCreateForm: modalStates.showCreateForm,
    setShowCreateForm: modalStates.setShowCreateForm,
  });

  const shortcuts = useScheduleShortcuts({
    dashboard: effectiveDashboard,
    scheduleDoctorFilterId: scheduleStore.scheduleDoctorFilterId,
    scheduleChairFilterId: scheduleStore.scheduleChairFilterId,
    scheduleDateFilter: scheduleStore.scheduleDateFilter || clinicToday,
    clinicToday,
    todayScheduleDate,
    auth,
    setQuickBookingSlot: dragDrop.setQuickBookingSlot,
    setQuickBookingOpen: dragDrop.setQuickBookingOpen,
    showToast,
    isPatientSearchOpen: modalStates.isPatientSearchOpen,
    setIsPatientSearchOpen: modalStates.setIsPatientSearchOpen,
    quickBookingOpen: dragDrop.quickBookingOpen,
    modalAppointment: modalStates.modalAppointment,
    setModalAppointment: modalStates.setModalAppointment,
    waitlistOpen: dragDrop.waitlistOpen,
    setWaitlistOpen: dragDrop.setWaitlistOpen,
    showCreateForm: modalStates.showCreateForm,
    setShowCreateForm: modalStates.setShowCreateForm,
    updateNewAppointmentDraft,
    focusNewAppointmentEditor,
    patientName,
    setUseManualSelects: modalStates.setUseManualSelects,
    showClipboardPanel: modalStates.showClipboardPanel,
    setShowClipboardPanel: modalStates.setShowClipboardPanel,
    showFreedSlotsPanel: modalStates.showFreedSlotsPanel,
    setShowFreedSlotsPanel: modalStates.setShowFreedSlotsPanel,
    showConfirmationsPanel: modalStates.showConfirmationsPanel,
    setShowConfirmationsPanel: modalStates.setShowConfirmationsPanel,
    setClipboardReloadToken: modalStates.setClipboardReloadToken,
  });

  const pendingOnlineBookings = useMemo(() => {
    if (!effectiveDashboard?.appointments) return [];
    return effectiveDashboard.appointments.filter((a: Appointment) => {
      if (a.status !== "planned") return false;
      return Boolean(
        (a.comment && /онлайн|виджет|online|сайт/i.test(a.comment)) ||
          (a.reason && /онлайн|виджет|online|сайт/i.test(a.reason)),
      );
    });
  }, [effectiveDashboard?.appointments]);

  const appointmentDraftMissingSteps = (draft: AppointmentScheduleDraft) =>
    appointmentScheduleMissingFields(
      draft,
      effectiveDashboard?.clinicSettings?.profile?.mode ?? "small_clinic",
      effectiveDashboard?.clinicSettings?.staff ?? [],
      {
        chairs: effectiveDashboard?.clinicSettings?.chairs ?? [],
        patients: effectiveDashboard?.patients ?? [],
      },
    );

  const filterSummary = useScheduleFilterSummary({
    scheduleDateFilter: scheduleStore.scheduleDateFilter || clinicToday,
    clinicToday,
    scheduleStatusFilter: scheduleStore.scheduleStatusFilter,
    scheduleDoctorFilterId: scheduleStore.scheduleDoctorFilterId,
    scheduleAssistantFilterId: scheduleStore.scheduleAssistantFilterId,
    scheduleChairFilterId: scheduleStore.scheduleChairFilterId,
    appointmentLabels,
    dashboard: effectiveDashboard,
    visibleDayGroups: gridNav.visibleDayGroups,
    scheduleOverlapCount: gridNav.scheduleOverlapCount,
    shiftWarnings,
    resetScheduleFilters: gridNav.resetScheduleFilters,
    setScheduleDateFilter: scheduleStore.setScheduleDateFilter,
    openScheduleWarning,
  });

  const handleRetryDashboard = useCallback(() => {
    void invalidateDomains(["schedule", "patients", "staffSettings"]);
  }, [invalidateDomains]);

  const { headerToolbarProps, activeViewPortProps, modalsLayerProps } =
    buildScheduleComponentProps({
      modalStates,
      gridNav,
      dragDrop,
      filterSummary,
      shiftDrawerCtrl,
      rosterData,
      chairOps,
      shortcuts,
      scheduleStore,
      settingsStore,
      rawProps: raw,
      logicContext,
      effectiveDashboard,
      clinicToday,
      todayScheduleDate,
      computedChairDoctorAssignments,
      preventiveCandidatesCount,
      pendingOnlineBookings,
      appointmentDraftMissingSteps,
      focusNewAppointmentEditor,
      openScheduleWarning,
      normalizedAppointmentStatus: raw.normalizedAppointmentStatus ?? canonicalNormalizedAppointmentStatus,
      appointmentScheduleDraftFromAppointment:
        raw.appointmentScheduleDraftFromAppointment ?? canonicalAppointmentScheduleDraftFromAppointment,
    });

  return {
    dashboard: effectiveDashboard,
    isMobile,
    scheduleHasMore,
    scheduleTruncated,
    handleRetryDashboard,
    headerToolbarProps,
    activeViewPortProps,
    modalsLayerProps,
  };
}
