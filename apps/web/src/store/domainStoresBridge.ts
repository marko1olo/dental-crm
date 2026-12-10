/**
 * domainStoresBridge.ts — Безопасный однонаправленный/зеркальный мост между
 * 5 новыми изолированными Zustand v5 сторами и legacy-сторами (`useAppStore`, `useThemeStore`,
 * `usePatientStore`, `useScheduleStore`, `useModalOrchestratorStore`, `useOfflineStore`).
 *
 * Гарантии:
 * 1. Строгий DAG без циклических импортов на уровне модулей 5 новых сторов.
 * 2. Идемпотентная инициализация (`ensureDomainStoresBridgeInitialized()`).
 * 3. Все синхронизации защищены проверкой строгого равенства `!==`, чтобы исключить каскадные петли.
 * 4. Тосты и WS-тики (`useRealtimeSyncAndToastStore.pushToast / recordWsHeartbeat`) НИКОГДА
 *    не записываются обратно в `useAppStore` — гарантируя 0 ре-рендеров корневого контекста!
 */

import { useAppStore } from "./appStore";
import { useModalOrchestratorStore } from "./modalOrchestratorStore";
import { useOfflineStore } from "./offlineStore";
import { usePatientStore } from "./patientStore";
import { useScheduleStore } from "./scheduleStore";
import { useThemeStore } from "./themeStore";
import { useUiSurfaceStore } from "./uiSurfaceStore";
import {
	EMPTY_TEETH_FDI,
	useActivePatientWorkspaceStore,
} from "./useActivePatientWorkspaceStore";
import { useClinicShellStore } from "./useClinicShellStore";
import { useClinicalDialogsStore } from "./useClinicalDialogsStore";
import { useRealtimeSyncAndToastStore } from "./useRealtimeSyncAndToastStore";
import {
	EMPTY_SCHEDULE_FILTER_IDS,
	useScheduleSurfaceStore,
} from "./useScheduleSurfaceStore";

let bridgeInitialized = false;
const unsubscribers: Array<() => void> = [];

function syncInitialSnapshots(): void {
	const app = useAppStore.getState();
	const theme = useThemeStore.getState();
	const patient = usePatientStore.getState();
	const offline = useOfflineStore.getState();
	const schedule = useScheduleStore.getState();

	useClinicShellStore.setState({
		themeMode: theme.themeMode,
		isAccessibilityMode: theme.isAccessibilityMode,
		a11yFontSize: theme.a11yFontSize,
		currentView: app.currentView,
		settingsTab: app.settingsTab,
		selectedWorkspaceRole: app.selectedWorkspaceRole,
		activeBranchId: app.activeClinicId,
		uiLanguage: app.uiLanguage,
	});

	useActivePatientWorkspaceStore.setState({
		activePatientId: patient.selectedPatientId ?? app.activePatientId,
		activeVisitId: app.dashboard?.activeVisit?.id ?? null,
		activeTooth: app.activeTooth,
		isPatientProfileDirty:
			patient.patientCoreDirty || patient.patientAdministrativeProfileDirty,
		selectedTeethFdi: EMPTY_TEETH_FDI,
	});

	useClinicalDialogsStore.setState({
		isOmnibarOpen: app.isOmnibarOpen,
		isShortcutsModalOpen: app.isShortcutsModalOpen,
		isHelpDrawerOpen: app.isHelpDrawerOpen,
		activeHelpDrawerTab: app.activeHelpDrawerTab,
		activeDrawer: useUiSurfaceStore.getState().activeDrawer,
	});

	useRealtimeSyncAndToastStore.setState({
		isOnline: app.isOnline,
		pendingOutboxCount: offline.pendingMutationCount,
		pendingSpeechChunkCount: app.pendingSpeechChunkCount,
		isSyncingOutbox: offline.isSyncing,
		lastSyncAtIso: offline.lastSyncAt,
		lastSyncError: offline.lastSyncError,
		globalError: app.error,
		uiPreferencesSyncError: app.uiPreferencesSyncError,
		browserContinuityCritical: Boolean(
			app.browserContinuity && !app.browserContinuity.localStorageWritable,
		),
	});

	useScheduleSurfaceStore.setState({
		selectedDateYmd:
			schedule.scheduleDateFilter || useScheduleSurfaceStore.getState().selectedDateYmd,
		selectedDoctorIds: schedule.scheduleDoctorFilterId
			? [schedule.scheduleDoctorFilterId]
			: EMPTY_SCHEDULE_FILTER_IDS,
		selectedCabinetIds: schedule.scheduleChairFilterId
			? [schedule.scheduleChairFilterId]
			: EMPTY_SCHEDULE_FILTER_IDS,
		statusFilter: schedule.scheduleStatusFilter,
		editingAppointmentId: app.editingAppointmentId,
		newAppointmentError: app.newAppointmentError,
	});
}

export function ensureDomainStoresBridgeInitialized(): void {
	if (bridgeInitialized) return;
	bridgeInitialized = true;

	syncInitialSnapshots();

	// 1. ClinicShell <-> AppStore / ThemeStore
	unsubscribers.push(
		useAppStore.subscribe((state, prev) => {
			const shell = useClinicShellStore.getState();
			if (state.currentView !== prev.currentView && shell.currentView !== state.currentView) {
				shell.setCurrentView(state.currentView);
			}
			if (state.settingsTab !== prev.settingsTab && shell.settingsTab !== state.settingsTab) {
				shell.setSettingsTab(state.settingsTab);
			}
			if (
				state.selectedWorkspaceRole !== prev.selectedWorkspaceRole &&
				shell.selectedWorkspaceRole !== state.selectedWorkspaceRole
			) {
				shell.setSelectedWorkspaceRole(state.selectedWorkspaceRole);
			}
			if (
				state.activeClinicId !== prev.activeClinicId &&
				shell.activeBranchId !== state.activeClinicId
			) {
				shell.setActiveBranchId(state.activeClinicId);
			}
			if (state.uiLanguage !== prev.uiLanguage && shell.uiLanguage !== state.uiLanguage) {
				shell.setUiLanguage(state.uiLanguage);
			}

			// Patient workspace sync from AppStore
			const activePatient = useActivePatientWorkspaceStore.getState();
			if (
				state.activePatientId !== prev.activePatientId &&
				activePatient.activePatientId !== state.activePatientId
			) {
				activePatient.setActivePatientId(state.activePatientId);
			}
			if (state.activeTooth !== prev.activeTooth && activePatient.activeTooth !== state.activeTooth) {
				activePatient.setActiveTooth(state.activeTooth);
			}
			const nextVisitId = state.dashboard?.activeVisit?.id ?? null;
			const prevVisitId = prev.dashboard?.activeVisit?.id ?? null;
			if (nextVisitId !== prevVisitId && activePatient.activeVisitId !== nextVisitId) {
				activePatient.setActiveVisitId(nextVisitId);
			}

			// Dialogs sync from AppStore
			const dialogs = useClinicalDialogsStore.getState();
			if (state.isOmnibarOpen !== prev.isOmnibarOpen && dialogs.isOmnibarOpen !== state.isOmnibarOpen) {
				dialogs.setOmnibarOpen(state.isOmnibarOpen);
			}
			if (
				state.isShortcutsModalOpen !== prev.isShortcutsModalOpen &&
				dialogs.isShortcutsModalOpen !== state.isShortcutsModalOpen
			) {
				dialogs.setShortcutsModalOpen(state.isShortcutsModalOpen);
			}
			if (
				state.isHelpDrawerOpen !== prev.isHelpDrawerOpen &&
				dialogs.isHelpDrawerOpen !== state.isHelpDrawerOpen
			) {
				dialogs.setHelpDrawerOpen(state.isHelpDrawerOpen);
			}

			// RealtimeSync sync from AppStore (one-way legacy -> isolated store)
			const sync = useRealtimeSyncAndToastStore.getState();
			if (state.isOnline !== prev.isOnline && sync.isOnline !== state.isOnline) {
				sync.setIsOnline(state.isOnline);
			}
			if (
				state.pendingSpeechChunkCount !== prev.pendingSpeechChunkCount &&
				sync.pendingSpeechChunkCount !== state.pendingSpeechChunkCount
			) {
				sync.setPendingSpeechChunkCount(state.pendingSpeechChunkCount);
			}
			if (state.error !== prev.error && sync.globalError !== state.error) {
				sync.setGlobalError(state.error);
			}
			if (
				state.uiPreferencesSyncError !== prev.uiPreferencesSyncError &&
				sync.uiPreferencesSyncError !== state.uiPreferencesSyncError
			) {
				sync.setUiPreferencesSyncError(state.uiPreferencesSyncError);
			}
			if (state.browserContinuity !== prev.browserContinuity) {
				sync.setBrowserContinuityCritical(
					Boolean(state.browserContinuity && !state.browserContinuity.localStorageWritable),
				);
			}

			// ScheduleSurface sync from AppStore
			const scheduleSurface = useScheduleSurfaceStore.getState();
			if (
				state.editingAppointmentId !== prev.editingAppointmentId &&
				scheduleSurface.editingAppointmentId !== state.editingAppointmentId
			) {
				scheduleSurface.setEditingAppointmentId(state.editingAppointmentId);
			}
			if (
				state.newAppointmentError !== prev.newAppointmentError &&
				scheduleSurface.newAppointmentError !== state.newAppointmentError
			) {
				scheduleSurface.setNewAppointmentError(state.newAppointmentError);
			}
		}),
	);

	// ClinicShell -> legacy AppStore / ThemeStore
	unsubscribers.push(
		useClinicShellStore.subscribe((state, prev) => {
			const app = useAppStore.getState();
			if (state.currentView !== prev.currentView && app.currentView !== state.currentView) {
				app.setCurrentView(state.currentView);
			}
			if (state.settingsTab !== prev.settingsTab && app.settingsTab !== state.settingsTab) {
				app.setSettingsTab(state.settingsTab);
			}
			if (
				state.selectedWorkspaceRole !== prev.selectedWorkspaceRole &&
				app.selectedWorkspaceRole !== state.selectedWorkspaceRole
			) {
				app.setSelectedWorkspaceRole(state.selectedWorkspaceRole);
			}
			if (
				state.activeBranchId !== prev.activeBranchId &&
				app.activeClinicId !== state.activeBranchId
			) {
				app.setActiveClinicId(state.activeBranchId);
			}
			if (state.themeMode !== prev.themeMode) {
				const theme = useThemeStore.getState();
				if (theme.themeMode !== state.themeMode) {
					theme.setThemeMode(state.themeMode);
				}
			}
		}),
	);

	// ThemeStore -> ClinicShell
	unsubscribers.push(
		useThemeStore.subscribe((state, prev) => {
			const shell = useClinicShellStore.getState();
			if (state.themeMode !== prev.themeMode && shell.themeMode !== state.themeMode) {
				shell.setThemeMode(state.themeMode);
			}
			if (
				state.isAccessibilityMode !== prev.isAccessibilityMode ||
				state.a11yFontSize !== prev.a11yFontSize
			) {
				shell.setAccessibilityState(state.isAccessibilityMode, state.a11yFontSize);
			}
		}),
	);

	// PatientStore <-> ActivePatientWorkspaceStore
	unsubscribers.push(
		usePatientStore.subscribe((state, prev) => {
			const workspace = useActivePatientWorkspaceStore.getState();
			if (
				state.selectedPatientId !== prev.selectedPatientId &&
				workspace.activePatientId !== state.selectedPatientId
			) {
				workspace.setActivePatientId(state.selectedPatientId);
			}
			const nextProfileDirty =
				state.patientCoreDirty || state.patientAdministrativeProfileDirty;
			if (workspace.isPatientProfileDirty !== nextProfileDirty) {
				workspace.setPatientProfileDirty(nextProfileDirty);
			}
		}),
	);

	unsubscribers.push(
		useActivePatientWorkspaceStore.subscribe((state, prev) => {
			if (state.activePatientId !== prev.activePatientId) {
				if (usePatientStore.getState().selectedPatientId !== state.activePatientId) {
					usePatientStore.getState().setSelectedPatientId(state.activePatientId);
				}
				if (useAppStore.getState().activePatientId !== state.activePatientId) {
					useAppStore.getState().setActivePatientId(state.activePatientId);
				}
			}
			if (
				state.activeTooth !== prev.activeTooth &&
				useAppStore.getState().activeTooth !== state.activeTooth
			) {
				useAppStore.getState().setActiveTooth(state.activeTooth);
			}
		}),
	);

	// ModalOrchestrator / UiSurface <-> ClinicalDialogsStore
	unsubscribers.push(
		useModalOrchestratorStore.subscribe((state, prev) => {
			if (state.active !== prev.active) {
				const dialogs = useClinicalDialogsStore.getState();
				if (state.active) {
					if (dialogs.activeDialog?.id !== state.active.kind) {
						dialogs.openDialog(state.active.kind, {
							payload: state.active,
							boundPatientId: state.boundPatientId,
						});
					}
				} else if (dialogs.activeDialog !== null) {
					dialogs.closeTopDialog({ clearStack: true });
				}
			}
		}),
	);

	unsubscribers.push(
		useUiSurfaceStore.subscribe((state, prev) => {
			if (state.activeDrawer !== prev.activeDrawer) {
				const dialogs = useClinicalDialogsStore.getState();
				if (state.activeDrawer !== dialogs.activeDrawer) {
					if (state.activeDrawer) {
						dialogs.openDrawer(state.activeDrawer);
					} else {
						dialogs.closeDrawer();
					}
				}
			}
		}),
	);

	unsubscribers.push(
		useClinicalDialogsStore.subscribe((state, prev) => {
			if (
				state.isOmnibarOpen !== prev.isOmnibarOpen &&
				useAppStore.getState().isOmnibarOpen !== state.isOmnibarOpen
			) {
				useAppStore.getState().setOmnibarOpen(state.isOmnibarOpen);
			}
			if (
				state.isShortcutsModalOpen !== prev.isShortcutsModalOpen &&
				useAppStore.getState().isShortcutsModalOpen !== state.isShortcutsModalOpen
			) {
				useAppStore.getState().setShortcutsModalOpen(state.isShortcutsModalOpen);
			}
			if (
				state.isHelpDrawerOpen !== prev.isHelpDrawerOpen &&
				useAppStore.getState().isHelpDrawerOpen !== state.isHelpDrawerOpen
			) {
				useAppStore.getState().setHelpDrawerOpen(state.isHelpDrawerOpen);
			}
			if (prev.activeDialog !== null && state.activeDialog === null) {
				if (useModalOrchestratorStore.getState().active !== null) {
					useModalOrchestratorStore.getState().closeAll();
				}
			}
		}),
	);

	// OfflineStore -> RealtimeSyncAndToastStore (one-way, zero write-back to AppStore!)
	unsubscribers.push(
		useOfflineStore.subscribe((state, prev) => {
			const sync = useRealtimeSyncAndToastStore.getState();
			if (
				state.pendingMutationCount !== prev.pendingMutationCount &&
				sync.pendingOutboxCount !== state.pendingMutationCount
			) {
				sync.setPendingOutboxCount(state.pendingMutationCount);
			}
			if (state.isSyncing !== prev.isSyncing && sync.isSyncingOutbox !== state.isSyncing) {
				sync.setIsSyncingOutbox(state.isSyncing);
			}
			if (
				state.lastSyncAt !== prev.lastSyncAt ||
				state.lastSyncError !== prev.lastSyncError
			) {
				sync.setLastSyncResult(state.lastSyncAt, state.lastSyncError);
			}
		}),
	);

	// ScheduleStore <-> ScheduleSurfaceStore
	unsubscribers.push(
		useScheduleStore.subscribe((state, prev) => {
			const surface = useScheduleSurfaceStore.getState();
			if (
				state.scheduleDateFilter !== prev.scheduleDateFilter &&
				state.scheduleDateFilter &&
				surface.selectedDateYmd !== state.scheduleDateFilter
			) {
				surface.setSelectedDateYmd(state.scheduleDateFilter);
			}
			if (state.scheduleDoctorFilterId !== prev.scheduleDoctorFilterId) {
				surface.setSelectedDoctorIds(
					state.scheduleDoctorFilterId
						? [state.scheduleDoctorFilterId]
						: EMPTY_SCHEDULE_FILTER_IDS,
				);
			}
			if (state.scheduleChairFilterId !== prev.scheduleChairFilterId) {
				surface.setSelectedCabinetIds(
					state.scheduleChairFilterId
						? [state.scheduleChairFilterId]
						: EMPTY_SCHEDULE_FILTER_IDS,
				);
			}
			if (
				state.scheduleStatusFilter !== prev.scheduleStatusFilter &&
				surface.statusFilter !== state.scheduleStatusFilter
			) {
				surface.setStatusFilter(state.scheduleStatusFilter);
			}
		}),
	);
}

export function disposeDomainStoresBridgeForTests(): void {
	while (unsubscribers.length > 0) {
		const unsub = unsubscribers.pop();
		unsub?.();
	}
	bridgeInitialized = false;
}
