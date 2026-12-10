/**
 * domainStores.ts — Канонический реестр 5 изолированных Zustand v5 сторов DENTE CRM (Wave W22).
 */

export {
	useClinicShellStore,
	selectCurrentView,
	selectSettingsTab,
	selectSelectedWorkspaceRole,
	selectSidebarCollapsed,
	selectLowSpecMode,
	selectActiveBranchId,
	selectThemeMode,
	selectActiveWorkspaceShell,
	type ClinicShellState,
	type WorkspaceShellKind,
	type WorkspaceComplexityMode,
} from "./useClinicShellStore";

export {
	useActivePatientWorkspaceStore,
	EMPTY_TEETH_FDI,
	selectActivePatientId,
	selectActiveVisitId,
	selectIsVisitDraftDirty,
	selectActiveTooth,
	selectSelectedTeethFdi,
	selectVoiceDictationState,
	type ActivePatientWorkspaceState,
	type VoiceDictationState,
	type ParkedDraftBannerState,
} from "./useActivePatientWorkspaceStore";

export {
	useClinicalDialogsStore,
	EMPTY_DIALOG_BACK_STACK,
	selectActiveDialog,
	selectHasAnyOpenDialog,
	selectIsOmnibarOpen,
	selectIsMobileMoreDrawerOpen,
	selectDialogDraftResetNonce,
	type ClinicalDialogsState,
	type ClinicalDialogEntry,
	type OpenClinicalDialogOptions,
} from "./useClinicalDialogsStore";

export {
	useRealtimeSyncAndToastStore,
	EMPTY_TOAST_QUEUE,
	selectActiveToast,
	selectIsOnline,
	selectWsConnectionState,
	selectPendingOutboxCount,
	selectTotalPendingSyncCount,
	selectGlobalError,
	type RealtimeSyncAndToastState,
	type RealtimeToastType,
	type RealtimeToastAction,
	type RealtimeToastInput,
	type ActiveToastEntry,
	type WsConnectionState,
} from "./useRealtimeSyncAndToastStore";

export {
	useScheduleSurfaceStore,
	EMPTY_SCHEDULE_FILTER_IDS,
	selectSelectedDateYmd,
	selectScheduleViewMode,
	selectSelectedDoctorIds,
	selectSelectedCabinetIds,
	selectScheduleStatusFilter,
	selectFreeSlotsModalState,
	type ScheduleSurfaceState,
	type ScheduleSurfaceViewMode,
	type FreeSlotsModalState,
} from "./useScheduleSurfaceStore";

export {
	ensureDomainStoresBridgeInitialized,
	disposeDomainStoresBridgeForTests,
} from "./domainStoresBridge";
