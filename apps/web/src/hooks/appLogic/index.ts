import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { ImportCommitResponse, ImportIntakeResponse } from "@dental/shared";
import { loadUiPreferences } from "../../AppHelpers";
import { showToast } from "../../components/GlobalToast";
import { useAppStore } from "../../store/appStore";
import { ensureDomainStoresBridgeInitialized } from "../../store/domainStoresBridge";
import { useImagingStore } from "../../store/imagingStore";
import { usePatientStore } from "../../store/patientStore";
import { useSettingsStore } from "../../store/settingsStore";
import {
	selectActivePatientId,
	useActivePatientWorkspaceStore,
} from "../../store/useActivePatientWorkspaceStore";
import { useAuthLogic } from "../domains/useAuthLogic";
import { useCommunicationsQueries } from "../domains/useCommunicationsQueries";
import { useDashboardLoaderLogic } from "../domains/useDashboardLoaderLogic";
import { useImagingQueries } from "../domains/useImagingQueries";
import { useMigrationQueries } from "../domains/useMigrationQueries";
import { useStaffSettingsLogic } from "../domains/useStaffSettingsLogic";
import { buildAppLogicCompatibilityBag } from "./appLogicModules/appLogicCompatibilityBag";
import {
	runImportCommitWorkflow,
	runImportPreviewWorkflow,
} from "./appLogicModules/importWorkflowHelpers";
import { useAppEmergencyHandlers } from "./appLogicModules/useAppEmergencyHandlers";
import { useAppNavigationSync } from "./appLogicModules/useAppNavigationSync";
import { useBillingModalLogic } from "./useBillingModalLogic";
import { useClinicalSessionLogic } from "./useClinicalSessionLogic";
import { useHotkeysController } from "./useHotkeysController";
import { useModalController } from "./useModalController";
import { useNavigationState } from "./useNavigationState";
import { useOfflineSyncLogic } from "./useOfflineSyncLogic";
import { usePatientSelectionState } from "./usePatientSelectionState";
import { useScheduleLogic } from "./useScheduleLogic";
import { useSettingsAndIntegrationsLogic } from "./useSettingsAndIntegrationsLogic";

import type { UseAppLogicReturn } from "./types";
export type * from "./types";

const NOOP = (): void => {};

export function useAppLogic(): UseAppLogicReturn {
	useEffect(() => {
		ensureDomainStoresBridgeInitialized();
	}, []);

	// Реактивные селективные подписки (useShallow) без Proxy и без подписки на частые WS/toast тики.
	const {
		dashboard,
		clinicProfileDraft,
		error,
		accessUnlockRequired,
		accessUnlockMessage,
		uiPreferencesHydrated,
		setDashboard,
		setError,
		setAccessUnlockRequired,
		setAccessUnlockMessage,
		setUiPreferencesSyncError,
	} = useAppStore(
		useShallow((s) => ({
			dashboard: s.dashboard,
			clinicProfileDraft: s.clinicProfileDraft,
			error: s.error,
			accessUnlockRequired: s.accessUnlockRequired,
			accessUnlockMessage: s.accessUnlockMessage,
			uiPreferencesHydrated: s.uiPreferencesHydrated,
			setDashboard: s.setDashboard,
			setError: s.setError,
			setAccessUnlockRequired: s.setAccessUnlockRequired,
			setAccessUnlockMessage: s.setAccessUnlockMessage,
			setUiPreferencesSyncError: s.setUiPreferencesSyncError,
		})),
	);
	const workspaceActivePatientId = useActivePatientWorkspaceStore(selectActivePatientId);
	const storeSelectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const selectedPatientId = workspaceActivePatientId ?? storeSelectedPatientId;
	const rawAppState = useAppStore.getState();

	const appStore = useMemo(
		() => ({
			...rawAppState,
			dashboard,
			clinicProfileDraft,
			error,
			accessUnlockRequired,
			accessUnlockMessage,
			uiPreferencesHydrated,
			activePatientId: selectedPatientId,
			setDashboard,
			setError,
			setAccessUnlockRequired,
			setAccessUnlockMessage,
			setUiPreferencesSyncError,
		}),
		[
			rawAppState,
			dashboard,
			clinicProfileDraft,
			error,
			accessUnlockRequired,
			accessUnlockMessage,
			uiPreferencesHydrated,
			selectedPatientId,
			setDashboard,
			setError,
			setAccessUnlockRequired,
			setAccessUnlockMessage,
			setUiPreferencesSyncError,
		],
	);

	const settingsStore = useSettingsStore(useShallow((s) => s));
	const imagingStore = useImagingStore(useShallow((s) => s));

	const [soundNotificationsMuted, setSoundNotificationsMuted] = useState<boolean>(() => {
		return loadUiPreferences().soundNotificationsMuted ?? false;
	});
	const soundNotifications = useMemo(
		() => ({
			muted: soundNotificationsMuted,
			setMuted: setSoundNotificationsMuted,
			testOnlineBookingSound: NOOP,
			testSlotEndSound: NOOP,
		}),
		[soundNotificationsMuted],
	);

	const authRef = useRef<ReturnType<typeof useAuthLogic> | null>(null);
	const loadPersistenceHealthRef = useRef<(() => Promise<void>) | null>(null);
	const refreshSpeechRuntimeRef = useRef<((options?: { silent?: boolean }) => Promise<void> | void) | null>(null);
	const loadTelegramControlPlaneRef = useRef<
		((options?: { adminSecret?: string; silent?: boolean }) => Promise<void>) | null
	>(null);
	const browserDirectoryInputRef = useRef<HTMLInputElement | null>(null);
	const browserMigrationInputRef = useRef<HTMLInputElement | null>(null);
	const paymentMutationIdRef = useRef<string | null>(null);
	const [recentPatientViewsVersion, setRecentPatientViewsVersion] = useState(0);

	const { loadDashboard } = useDashboardLoaderLogic({
		authRef,
		setDashboard: appStore.setDashboard,
		setAccessUnlockRequired: appStore.setAccessUnlockRequired,
		setAccessUnlockMessage: appStore.setAccessUnlockMessage,
		showToast,
		setError: appStore.setError,
		loadPersistenceHealthRef,
		refreshSpeechRuntimeRef,
	});

	const loadTelegramControlPlane = useCallback(
		(options?: { adminSecret?: string; silent?: boolean }) => {
			return loadTelegramControlPlaneRef.current?.(options) ?? Promise.resolve();
		},
		[],
	);

	const auth = useAuthLogic({
		setError: appStore.setError,
		loadDashboard,
		loadTelegramControlPlane,
	});
	authRef.current = auth;

	const navigationState = useNavigationState({ dashboard: appStore.dashboard });
	const { currentView, setCurrentView, settingsTab, setSettingsTab } = navigationState;

	const patientSelection = usePatientSelectionState({
		auth,
		dashboard: appStore.dashboard,
		setError: appStore.setError,
		setDashboard: appStore.setDashboard,
		clinicProfileDraft: appStore.clinicProfileDraft,
		activeOrganizationId:
			appStore.dashboard?.clinicSettings?.profile?.organizationId ?? null,
	});

	const scheduleLogic = useScheduleLogic({
		dashboard: appStore.dashboard,
		setDashboard: appStore.setDashboard,
		auth,
		setError: appStore.setError,
		selectedPatientId: patientSelection.selectedPatientId ?? "",
		setSelectedPatientId: patientSelection.setSelectedPatientId,
		loadDashboard,
		selectedSpecialty: "",
		clinicProfileDraft: appStore.clinicProfileDraft,
		setSettingsTab,
	});

	const clinicalSession = useClinicalSessionLogic({
		auth,
		dashboard: appStore.dashboard,
		loadDashboard,
		setError: appStore.setError,
		setDashboard: appStore.setDashboard,
		documentPatient: patientSelection.patient.documentPatient,
		activeAppointment: scheduleLogic.activeAppointment,
		activeDoctor: scheduleLogic.activeDoctor,
		activePatient: patientSelection.activePatient,
		selectedPatientId: patientSelection.selectedPatientId ?? "",
	});

	const billingModal = useBillingModalLogic({
		auth,
		dashboard: appStore.dashboard,
		documentPatient: patientSelection.patient.documentPatient,
		paymentPatientContextReady: true,
		paymentPatientContextMessage: "",
		realActiveVisitId: appStore.dashboard?.activeVisit?.id ?? null,
		loadDashboard,
		setError: appStore.setError,
	});

	const modalController = useModalController({
		dashboard: appStore.dashboard,
		currentView,
		settingsTab,
		setCurrentView,
		setSettingsTab,
		setError: appStore.setError,
		setUiPreferencesSyncError: appStore.setUiPreferencesSyncError,
	});

	useHotkeysController({
		setCurrentView,
		setQuery: patientSelection.setQuery,
	});

	const offlineSync = useOfflineSyncLogic({
		auth,
		setError: appStore.setError,
	});
	loadPersistenceHealthRef.current = offlineSync.loadPersistenceHealth;

	const settingsAndIntegrations = useSettingsAndIntegrationsLogic({
		auth,
		dashboard: appStore.dashboard,
		setDashboard: appStore.setDashboard,
		loadDashboard,
		setError: appStore.setError,
		currentView,
		setCurrentView,
		settingsTab,
		onboardingDismissed: modalController.onboardingDismissed,
		onboardingStep: modalController.onboardingStep,
		activePatient: patientSelection.activePatient,
		activeDoctor: scheduleLogic.activeDoctor,
		activeAppointment: scheduleLogic.activeAppointment,
		documentPatient: patientSelection.patient.documentPatient,
		selectedPatientId: patientSelection.selectedPatientId ?? "",
		uiPreferencesHydrated: appStore.uiPreferencesHydrated,
		setSelectedDocumentKind: NOOP,
		activePayments: billingModal.activePayments,
		activeTreatmentPlanItems: billingModal.activeTreatmentPlanItems,
		visitNoteForm: clinicalSession.visitNoteForm,
		clinicalAdminSecretSession: modalController.clinicalAdminSecretDraft,
		settingsAdminSecretSession: modalController.settingsAdminSecretSession,
	});
	loadTelegramControlPlaneRef.current =
		settingsAndIntegrations.telegramSettingsModule.loadTelegramControlPlane;

	const staffSettingsLogic = useStaffSettingsLogic({
		auth,
		setError: appStore.setError,
		loadDashboard,
		saveClinicProfileIfDirty: settingsAndIntegrations.saveClinicProfileIfDirty,
	});

	const migrationQueries = useMigrationQueries({ auth });
	const previewImport = useCallback(
		() =>
			runImportPreviewWorkflow({
				getStore: () => useAppStore.getState(),
				migrationQueries,
				setError: appStore.setError,
			}),
		[appStore, migrationQueries],
	);

	const commitImport = useCallback(
		() =>
			runImportCommitWorkflow({
				getStore: () => useAppStore.getState(),
				migrationQueries,
				setError: appStore.setError,
				loadDashboard,
			}),
		[appStore, loadDashboard, migrationQueries],
	);
	const imagingQueries = useImagingQueries({ auth });
	const communicationsQueries = useCommunicationsQueries({ auth });

	const navigationSync = useAppNavigationSync({
		currentView,
		setCurrentView,
		setSettingsTab,
	});

	const emergencyTriage = useAppEmergencyHandlers({
		dashboard: appStore.dashboard,
		documentPatient: patientSelection.patient.documentPatient,
	});

	return useMemo(
		() =>
			buildAppLogicCompatibilityBag({
				appStore,
				settingsStore,
				imagingStore,
				soundNotifications,
				auth,
				navigationState,
				patientSelection,
				scheduleLogic,
				clinicalSession,
				billingModal,
				modalController,
				offlineSync,
				settingsAndIntegrations,
				staffSettingsLogic,
				migrationQueries,
				imagingQueries,
				communicationsQueries,
				emergencyTriage,
				navigationSync,
				loadDashboard,
				browserDirectoryInputRef,
				browserMigrationInputRef,
				refreshSpeechRuntimeRef,
				paymentMutationIdRef,
				recentPatientViewsVersion,
			}) as UseAppLogicReturn,
		[
			appStore,
			settingsStore,
			imagingStore,
			soundNotifications,
			auth,
			navigationState,
			patientSelection,
			scheduleLogic,
			clinicalSession,
			billingModal,
			modalController,
			offlineSync,
			settingsAndIntegrations,
			staffSettingsLogic,
			migrationQueries,
			imagingQueries,
			communicationsQueries,
			emergencyTriage,
			navigationSync,
			loadDashboard,
			recentPatientViewsVersion,
		],
	);
}
