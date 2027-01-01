/**
 * useSchedulePropsAssembler.ts
 *
 * Layer 4: Сборка пропсов верхнего уровня для тулбара, вьюпорта и слоя модалок расписания.
 */

import { appointmentStatusSchema, type Appointment, type AppointmentReadiness, type Dashboard } from "@dental/shared";
import { patientName as canonicalPatientName } from "../../../../AppHelpers";
import { countLabel } from "../../../../lib/russianPlural";
import { formatMinutesForHumans } from "../../scheduleDayGrouping";
import { showToast } from "../../../GlobalToast";
import {
  formatTime as canonicalFormatTime,
  fromDateTimeLocalValue,
  toDateTimeLocalValue,
} from "../../../../utils/dateTimeUtils";
import { appointmentLabels as canonicalAppointmentLabels } from "../../../../workspaceUiLabels";
import type { ScheduleShiftWarning } from "../../ScheduleShiftAnalytics";
import type {
  ScheduleHeaderToolbarProps,
  ScheduleActiveViewPortProps,
  ScheduleModalsLayerProps,
  ScheduleViewProps,
} from "../types";
import type { ChairDoctorShiftAssignment } from "../../grid/gridTypes";
import { activeVisitLockedAppointmentStatuses } from "../../view/scheduleViewTypes";
import type { AppointmentScheduleDraft } from "../../view/scheduleViewTypes";
import type { ScheduleModalStates } from "./useScheduleModalStates";
import type { useScheduleGridNavigation } from "./useScheduleGridNavigation";
import type { useScheduleAppointmentDragDrop } from "./useScheduleAppointmentDragDrop";
import type { useScheduleFilterSummary } from "../useScheduleFilterSummary";
import type { useScheduleShiftDrawerController } from "../useScheduleShiftDrawerController";
import type { useScheduleRosterData } from "../../view/useScheduleRosterData";
import type { useScheduleChairDoctorOps } from "../../view/useScheduleChairDoctorOps";
import type { useScheduleShortcuts } from "../../view/useScheduleShortcuts";
import type { useScheduleStore } from "../../../../store/scheduleStore";
import type { useSettingsStore } from "../../../../store/settingsStore";
import type { AppLogicContextType } from "../../../../contexts/AppLogicContext";

export interface SchedulePropsAssemblerInput {
  modalStates: ScheduleModalStates;
  gridNav: ReturnType<typeof useScheduleGridNavigation>;
  dragDrop: ReturnType<typeof useScheduleAppointmentDragDrop>;
  filterSummary: ReturnType<typeof useScheduleFilterSummary>;
  shiftDrawerCtrl: ReturnType<typeof useScheduleShiftDrawerController>;
  rosterData: ReturnType<typeof useScheduleRosterData>;
  chairOps: ReturnType<typeof useScheduleChairDoctorOps>;
  shortcuts: ReturnType<typeof useScheduleShortcuts>;
  scheduleStore: ReturnType<typeof useScheduleStore.getState>;
  settingsStore: ReturnType<typeof useSettingsStore.getState>;
  rawProps: Partial<ScheduleViewProps>;
  logicContext: AppLogicContextType;
  effectiveDashboard: Dashboard | null | undefined;
  clinicToday: string;
  todayScheduleDate: () => string;
  computedChairDoctorAssignments: Record<string, ChairDoctorShiftAssignment>;
  preventiveCandidatesCount: number;
  pendingOnlineBookings: Appointment[];
  appointmentDraftMissingSteps: (draft: AppointmentScheduleDraft) => string[];
  focusNewAppointmentEditor: () => void;
  openScheduleWarning?: ((warning: ScheduleShiftWarning) => void) | undefined;
  normalizedAppointmentStatus: (value: unknown, fallback?: Appointment["status"]) => Appointment["status"];
  appointmentScheduleDraftFromAppointment: (appointment: Appointment) => AppointmentScheduleDraft;
}

export function buildScheduleComponentProps(input: SchedulePropsAssemblerInput): {
  headerToolbarProps: ScheduleHeaderToolbarProps;
  activeViewPortProps: ScheduleActiveViewPortProps;
  modalsLayerProps: ScheduleModalsLayerProps;
} {
  const {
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
    rawProps,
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
    normalizedAppointmentStatus,
    appointmentScheduleDraftFromAppointment,
  } = input;

  const auth = rawProps.auth ?? logicContext.auth;
  const dashboard = effectiveDashboard;
  const effectiveLoadDashboard = rawProps.loadDashboard ?? logicContext.loadDashboard;
  const effectiveShiftWarnings =
    rawProps.shiftWarnings ??
    effectiveDashboard?.shiftIntelligence?.scheduleWarnings ??
    [];
  const effectiveUnlockAdmin =
    rawProps.unlockScheduleAdminSession ??
    (() => {
      const fn = Reflect.get(logicContext, "unlockScheduleAdminSession");
      if (typeof fn === "function") Reflect.apply(fn, undefined, []);
    });
  const effectiveLockAdmin =
    rawProps.lockScheduleAdminSession ??
    (() => {
      const fn = Reflect.get(logicContext, "lockScheduleAdminSession");
      if (typeof fn === "function") Reflect.apply(fn, undefined, []);
    });
  const effectiveAppointmentLabels = rawProps.appointmentLabels ?? canonicalAppointmentLabels;
  const effectiveNewAppointmentError = rawProps.newAppointmentError ?? logicContext.newAppointmentError;
  const effectiveUpdateNewAppointmentDraft =
    rawProps.updateNewAppointmentDraft ?? logicContext.schedule?.updateNewAppointmentDraft ?? (() => {});
  const effectiveCreateAppointmentFromDraft =
    rawProps.createAppointmentFromDraft ?? logicContext.schedule?.createAppointmentFromDraft ?? (async () => false);
  const effectiveResetNewAppointmentDraft =
    rawProps.resetNewAppointmentDraft ?? logicContext.schedule?.resetNewAppointmentDraft ?? (() => {});
  const effectiveToDateTimeLocalValue = rawProps.toDateTimeLocalValue ?? toDateTimeLocalValue;
  const effectiveFromDateTimeLocalValue = rawProps.fromDateTimeLocalValue ?? fromDateTimeLocalValue;
  const effectiveUpdateAppointmentScheduleDraft =
    rawProps.updateAppointmentScheduleDraft ?? logicContext.schedule?.updateAppointmentScheduleDraft ?? (() => {});
  const effectiveSaveAppointmentSchedule =
    rawProps.saveAppointmentSchedule ?? logicContext.schedule?.saveAppointmentSchedule ?? (async () => false);
  const effectivePatientName = rawProps.patientName ?? canonicalPatientName;
  const effectiveFormatTime = rawProps.formatTime ?? canonicalFormatTime;
  const effectiveVisibleScheduleSuggestions =
    rawProps.visibleScheduleSuggestions ?? logicContext.visibleScheduleSuggestions ?? [];
  const effectiveAppointmentReadinessById =
    rawProps.appointmentReadinessById ?? new Map<string, AppointmentReadiness>();
  const effectiveEditingAppointmentId =
    rawProps.editingAppointmentId ?? logicContext.editingAppointmentId ?? null;
  const effectiveOpenAppointmentEditor =
    rawProps.openAppointmentEditor ?? logicContext.schedule?.openAppointmentEditor ?? (() => {});
  const effectiveCloseAppointmentEditor =
    rawProps.closeAppointmentEditor ?? logicContext.schedule?.closeAppointmentEditor ?? (() => {});

  const clinicMode = dashboard?.clinicSettings?.profile?.mode;
  const isSoloOrStandardClinic =
    Boolean(auth && "isSoloDoctor" in auth && auth.isSoloDoctor) ||
    clinicMode === "solo_doctor" ||
    clinicMode === "one_chair" ||
    clinicMode === "small_clinic" ||
    !clinicMode;

  const adminSecretDraft = settingsStore.scheduleAdminSecretDraft ?? "";
  const adminSecretReady = adminSecretDraft.trim().length > 0;
  const adminSecretDemand = settingsStore.scheduleAdminSecretDemand;
  const adminSecretSession = settingsStore.scheduleAdminSecretSession;
  const scheduleAdminSecretNeeded =
    !isSoloOrStandardClinic &&
    Boolean(
      (adminSecretDemand && adminSecretDemand.length > 0) ||
        (adminSecretSession && adminSecretSession.length > 0),
    );
  const scheduleAdminSecretReason =
    adminSecretDemand === "ScheduleAdminSecretMissing"
      ? "Сервер клиники не настроен на изменение расписания: в его настройках не задан секрет администратора. Секрет задаёт тот, кто устанавливал программу — без него запись не сохранится, сколько бы вы ни вводили здесь."
      : "Сервер клиники не принял изменение расписания без секрета администратора. Введите его, чтобы сохранить запись.";

  const toolbarDaySummaryText = (() => {
    const groups = gridNav.visibleDayGroups ?? [];
    const totalCount = groups.reduce((acc, g) => acc + (g.appointmentCount ?? 0), 0);
    const totalBookedMin = groups.reduce((acc, g) => acc + (g.bookedMinutes ?? 0), 0);
    if (totalCount === 0) return "Свободно";
    const countText = countLabel(totalCount, "запись", "записи", "записей");
    return totalBookedMin > 0
      ? `${countText} · ${formatMinutesForHumans(totalBookedMin)}`
      : countText;
  })();

  const headerToolbarProps: ScheduleHeaderToolbarProps = {
    clinicToday,
    scheduleDateFilter: scheduleStore.scheduleDateFilter ?? "",
    setScheduleDateFilter: scheduleStore.setScheduleDateFilter,
    stepScheduleDay: gridNav.stepScheduleDay,
    activeScheduleFilterCount: filterSummary.activeScheduleFilterCount,
    resetScheduleFilters: gridNav.resetScheduleFilters,
    dashboard: effectiveDashboard,
    scheduleDoctorFilterId: scheduleStore.scheduleDoctorFilterId,
    setScheduleDoctorFilterId: scheduleStore.setScheduleDoctorFilterId,
    scheduleChairFilterId: scheduleStore.scheduleChairFilterId,
    setScheduleChairFilterId: scheduleStore.setScheduleChairFilterId,
    scheduleStatusFilter: scheduleStore.scheduleStatusFilter,
    shiftQueueCounts: gridNav.shiftQueueCounts,
    setScheduleStatusFilter: (status: string | null) => {
      if (typeof scheduleStore.setScheduleStatusFilter !== "function") return;
      if (!status || status === "all") {
        scheduleStore.setScheduleStatusFilter("all");
        return;
      }
      const parsed = appointmentStatusSchema.safeParse(status);
      if (parsed.success) {
        scheduleStore.setScheduleStatusFilter(parsed.data);
      }
    },
    computedChairDoctorAssignments,
    scheduleViewMode: gridNav.scheduleViewMode,
    setScheduleViewMode: gridNav.setScheduleViewMode,
    scheduleGridStep: gridNav.scheduleGridStep,
    setScheduleGridStep: gridNav.setScheduleGridStep,
    scheduleFilterSummaryNode: filterSummary.scheduleFilterSummaryNode,
    daySummaryText: toolbarDaySummaryText,
    isSmartAiOpen: modalStates.isSmartAiOpen,
    setIsSmartAiOpen: modalStates.setIsSmartAiOpen,
    setDoctorFreeSlotsOpen: modalStates.setDoctorFreeSlotsOpen,
    onOpenPreventiveInspection: () => modalStates.setPreventiveInspectionOpen(true),
    preventiveInspectionCount: preventiveCandidatesCount,
    setIsPatientSearchOpen: modalStates.setIsPatientSearchOpen,
    handleEmergencyCitoBooking: shortcuts.handleEmergencyCitoBooking,
    showShiftAnalytics: modalStates.showShiftAnalytics,
    setShowShiftAnalytics: modalStates.setShowShiftAnalytics,
    setIsRosterModalOpen: modalStates.setIsRosterModalOpen,
    setWaitlistOpen: dragDrop.setWaitlistOpen,
    waitlistCount: shortcuts.waitlistCount,
    showConfirmationsPanel: modalStates.showConfirmationsPanel,
    setShowConfirmationsPanel: modalStates.setShowConfirmationsPanel,
    onToggleConfirmations: () => modalStates.setShowConfirmationsPanel((v) => !v),
    showFreedSlotsPanel: modalStates.showFreedSlotsPanel,
    setShowFreedSlotsPanel: modalStates.setShowFreedSlotsPanel,
    showClipboardPanel: modalStates.showClipboardPanel,
    setShowClipboardPanel: modalStates.setShowClipboardPanel,
    setIsCalendarSyncModalOpen: modalStates.setIsCalendarSyncModalOpen,
    setIsTomorrowRemindersOpen: modalStates.setIsTomorrowRemindersOpen,
    setIsQuickAddChairOpen: modalStates.setIsQuickAddChairOpen,
    handleAddChairFromSchedule: chairOps.handleAddChairFromSchedule,
    setQuickBookingSlot: dragDrop.setQuickBookingSlot,
    setQuickBookingOpen: dragDrop.setQuickBookingOpen,
    todayScheduleDate,
    clipboardReloadToken: modalStates.clipboardReloadToken,
    loadDashboard: effectiveLoadDashboard,
    shiftWarnings: effectiveShiftWarnings,
    openScheduleWarning,
    onOpenDoctorShiftDrawer: shiftDrawerCtrl.handleOpenDoctorShiftDrawer,
    onOpenChairDateRangeModal: shiftDrawerCtrl.handleOpenChairDateRangeModal,
    pendingOnlineBookingsCount: pendingOnlineBookings.length,
    onOpenPendingOnlineBookings: () => modalStates.setIsPendingOnlineBookingsOpen(true),
    scheduleAdminSecretNeeded,
    scheduleAdminSecretSession: settingsStore.scheduleAdminSecretSession,
    scheduleAdminSecretDraft: settingsStore.scheduleAdminSecretDraft,
    setScheduleAdminSecretDraft: settingsStore.setScheduleAdminSecretDraft,
    scheduleAdminSecretReason,
    adminSecretReady,
    unlockScheduleAdminSession: effectiveUnlockAdmin,
    lockScheduleAdminSession: effectiveLockAdmin,
    showToast,
    appointmentLabels: effectiveAppointmentLabels,
    newAppointmentDraft: scheduleStore.newAppointmentDraft,
    newAppointmentSaveState: scheduleStore.newAppointmentSaveState,
    newAppointmentError: effectiveNewAppointmentError,
    updateNewAppointmentDraft: effectiveUpdateNewAppointmentDraft,
    createAppointmentFromDraft: effectiveCreateAppointmentFromDraft,
    resetNewAppointmentDraft: effectiveResetNewAppointmentDraft,
    toDateTimeLocalValue: effectiveToDateTimeLocalValue,
    fromDateTimeLocalValue: effectiveFromDateTimeLocalValue,
    useManualSelects: modalStates.useManualSelects,
    setUseManualSelects: modalStates.setUseManualSelects,
    showCreateForm: modalStates.showCreateForm,
    setShowCreateForm: modalStates.setShowCreateForm,
  };

  const activeViewPortProps: ScheduleActiveViewPortProps = {
    scheduleViewMode: gridNav.scheduleViewMode,
    dashboard: effectiveDashboard,
    scheduleDateFilter: scheduleStore.scheduleDateFilter ?? "",
    clinicToday,
    todayScheduleDate,
    scheduleGridStep: gridNav.scheduleGridStep,
    setScheduleGridStep: gridNav.setScheduleGridStep,
    computedChairDoctorAssignments,
    savedDoctorShifts: rosterData.savedDoctorShifts,
    handleAssignChairDoctor: chairOps.handleAssignChairDoctor,
    handleAddChairFromSchedule: chairOps.handleAddChairFromSchedule,
    handleAddDoctorFromSchedule: chairOps.handleAddDoctorFromSchedule,
    handleEditChairFromSchedule: chairOps.handleEditChairFromSchedule,
    handleOpenWaitlistForSlot: dragDrop.handleOpenWaitlistForSlot,
    setIsRosterModalOpen: modalStates.setIsRosterModalOpen,
    setScheduleChairFilterId: scheduleStore.setScheduleChairFilterId,
    scheduleChairFilterId: scheduleStore.scheduleChairFilterId,
    scheduleDoctorFilterId: scheduleStore.scheduleDoctorFilterId,
    setScheduleDoctorFilterId: scheduleStore.setScheduleDoctorFilterId,
    setQuickBookingSlot: dragDrop.setQuickBookingSlot,
    setQuickBookingOpen: dragDrop.setQuickBookingOpen,
    setModalAppointment: modalStates.setModalAppointment,
    updateAppointmentScheduleDraft: effectiveUpdateAppointmentScheduleDraft,
    saveAppointmentSchedule: effectiveSaveAppointmentSchedule,
    patientName: effectivePatientName,
    formatTime: effectiveFormatTime,
    toDateTimeLocalValue: effectiveToDateTimeLocalValue,
    fromDateTimeLocalValue: effectiveFromDateTimeLocalValue,
    appointmentLabels: effectiveAppointmentLabels,
    showToast,
    setEditingChairData: modalStates.setEditingChairData,
    setIsQuickAddChairOpen: modalStates.setIsQuickAddChairOpen,
    visibleDayGroups: gridNav.visibleDayGroups,
    visibleScheduleSuggestions: effectiveVisibleScheduleSuggestions,
    appointmentReadinessById: effectiveAppointmentReadinessById,
    appointmentScheduleDrafts: scheduleStore.appointmentScheduleDrafts,
    appointmentScheduleSaveStates: scheduleStore.appointmentScheduleSaveStates,
    appointmentScheduleErrors: scheduleStore.appointmentScheduleErrors,
    appointmentScheduleDirtyIds: scheduleStore.appointmentScheduleDirtyIds,
    editingAppointmentId: effectiveEditingAppointmentId,
    appointmentScheduleDraftFromAppointment,
    appointmentDraftMissingSteps,
    activeVisitLockedAppointmentStatuses,
    openScheduleSuggestion: gridNav.openScheduleSuggestion,
    openAppointmentEditor: effectiveOpenAppointmentEditor,
    repeatAppointment: shortcuts.repeatAppointment,
    copyAppointmentToBuffer: shortcuts.copyAppointmentToBuffer,
    closeAppointmentEditor: effectiveCloseAppointmentEditor,
    normalizedAppointmentStatus,
    useManualSelects: modalStates.useManualSelects,
    stepScheduleDay: gridNav.stepScheduleDay,
    activeScheduleFilterCount: filterSummary.activeScheduleFilterCount,
    resetScheduleFilters: gridNav.resetScheduleFilters,
    setScheduleDateFilter: scheduleStore.setScheduleDateFilter,
  };

  const modalsLayerProps: ScheduleModalsLayerProps = {
    quickBookingOpen: dragDrop.quickBookingOpen,
    setQuickBookingOpen: dragDrop.setQuickBookingOpen,
    quickBookingSlot: dragDrop.quickBookingSlot,
    setQuickBookingSlot: dragDrop.setQuickBookingSlot,
    modalAppointment: modalStates.modalAppointment,
    setModalAppointment: modalStates.setModalAppointment,
    doctorFreeSlotsOpen: modalStates.doctorFreeSlotsOpen,
    setDoctorFreeSlotsOpen: modalStates.setDoctorFreeSlotsOpen,
    freeSlotsDrilldownTarget: modalStates.freeSlotsDrilldownTarget,
    preventiveInspectionOpen: modalStates.preventiveInspectionOpen,
    setPreventiveInspectionOpen: modalStates.setPreventiveInspectionOpen,
    isRosterModalOpen: modalStates.isRosterModalOpen,
    setIsRosterModalOpen: modalStates.setIsRosterModalOpen,
    isQuickAddChairOpen: modalStates.isQuickAddChairOpen,
    setIsQuickAddChairOpen: modalStates.setIsQuickAddChairOpen,
    isCalendarSyncModalOpen: modalStates.isCalendarSyncModalOpen,
    setIsCalendarSyncModalOpen: modalStates.setIsCalendarSyncModalOpen,
    isPatientSearchOpen: modalStates.isPatientSearchOpen,
    setIsPatientSearchOpen: modalStates.setIsPatientSearchOpen,
    isTomorrowRemindersOpen: modalStates.isTomorrowRemindersOpen,
    setIsTomorrowRemindersOpen: modalStates.setIsTomorrowRemindersOpen,
    waitlistOpen: dragDrop.waitlistOpen,
    setWaitlistOpen: dragDrop.setWaitlistOpen,
    waitlistQuickFillSlot: dragDrop.waitlistQuickFillSlot,
    setWaitlistQuickFillSlot: dragDrop.setWaitlistQuickFillSlot,
    editingChairData: modalStates.editingChairData,
    setEditingChairData: modalStates.setEditingChairData,
    isPendingOnlineBookingsOpen: modalStates.isPendingOnlineBookingsOpen,
    setIsPendingOnlineBookingsOpen: modalStates.setIsPendingOnlineBookingsOpen,
    pendingOnlineBookings,
    dashboard: effectiveDashboard,
    auth,
    loadDashboard: effectiveLoadDashboard,
    logicContext,
    scheduleDoctorFilterId: scheduleStore.scheduleDoctorFilterId,
    scheduleChairFilterId: scheduleStore.scheduleChairFilterId,
    scheduleDateFilter: scheduleStore.scheduleDateFilter ?? "",
    clinicToday,
    todayScheduleDate,
    computedChairDoctorAssignments,
    savedDoctorShifts: rosterData.savedDoctorShifts,
    rosterStaffList: rosterData.rosterStaffList,
    rosterCabinets: rosterData.rosterCabinets,
    rosterAppointments: rosterData.rosterAppointments,
    scheduleDoctors: rosterData.scheduleDoctors,
    currentDateKey: gridNav.currentDateKey,
    formatTime: effectiveFormatTime,
    patientName: effectivePatientName,
    toDateTimeLocalValue: effectiveToDateTimeLocalValue,
    fromDateTimeLocalValue: effectiveFromDateTimeLocalValue,
    appointmentLabels: effectiveAppointmentLabels,
    activeVisitLockedAppointmentStatuses,
    appointmentReadinessById: effectiveAppointmentReadinessById,
    updateAppointmentScheduleDraft: effectiveUpdateAppointmentScheduleDraft,
    saveAppointmentSchedule: effectiveSaveAppointmentSchedule,
    repeatAppointment: shortcuts.repeatAppointment,
    copyAppointmentToBuffer: shortcuts.copyAppointmentToBuffer,
    handleOpenWaitlistForSlot: dragDrop.handleOpenWaitlistForSlot,
    updateNewAppointmentDraft: effectiveUpdateNewAppointmentDraft,
    focusNewAppointmentEditor,
    createAppointmentFromDraft: effectiveCreateAppointmentFromDraft,
    handleSaveDoctorShifts: rosterData.handleSaveDoctorShifts,
    handleAddChairFromSchedule: chairOps.handleAddChairFromSchedule,
    showToast,
    editingDrawerShift: shiftDrawerCtrl.editingDrawerShift,
    setEditingDrawerShift: shiftDrawerCtrl.setEditingDrawerShift,
    isNewDrawerShift: shiftDrawerCtrl.isNewDrawerShift,
    onSaveDrawerShift: shiftDrawerCtrl.handleSaveDrawerShift,
    onDeleteDrawerShift: shiftDrawerCtrl.handleDeleteDrawerShift,
    onCloseDoctorShiftDrawer: shiftDrawerCtrl.handleCloseDoctorShiftDrawer,
    isChairDateRangeModalOpen: shiftDrawerCtrl.isChairDateRangeModalOpen,
    setIsChairDateRangeModalOpen: shiftDrawerCtrl.setIsChairDateRangeModalOpen,
    chairRangeDoctorId: shiftDrawerCtrl.chairRangeDoctorId,
    setChairRangeDoctorId: shiftDrawerCtrl.setChairRangeDoctorId,
    chairRangeChairId: shiftDrawerCtrl.chairRangeChairId,
    setChairRangeChairId: shiftDrawerCtrl.setChairRangeChairId,
    chairRangeStartDate: shiftDrawerCtrl.chairRangeStartDate,
    setChairRangeStartDate: shiftDrawerCtrl.setChairRangeStartDate,
    chairRangeEndDate: shiftDrawerCtrl.chairRangeEndDate,
    setChairRangeEndDate: shiftDrawerCtrl.setChairRangeEndDate,
    chairRangePreset: shiftDrawerCtrl.chairRangePreset,
    setChairRangePreset: shiftDrawerCtrl.setChairRangePreset,
    onApplyChairDateRange: shiftDrawerCtrl.handleApplyChairDateRange,
  };

  return {
    headerToolbarProps,
    activeViewPortProps,
    modalsLayerProps,
  };
}
