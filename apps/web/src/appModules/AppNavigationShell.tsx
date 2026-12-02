/**
 * DENTE Dental CRM — Application Navigation Shell (Layer 4)
 * Mandate 8b (Layer 4 UI Subcomponents), Mandate 8d (Apple HIG / Studio Clinical Standard),
 * Mandate 8e (Doctor Autonomy), Mandate 8n (1-3 Chairs Sovereignty).
 */

import React, { useMemo, useState } from "react";
import {
	AppMobileTabBar,
	AppSidebar,
	AppTopBar,
	AppViewRouter,
	type AppTopBarProps,
} from "../components/appLayout";
import { TelephonyDrawer } from "../components/telephony/TelephonyDrawer";
import { preloadWorkspaceView } from "../workspacePreload";
import { type AppView } from "../workspaceShell";
import { useWorkspaceProfile } from "../hooks/useWorkspaceProfile";
import { resolveClinicMode } from "../lib/clinicCapabilities";
import { getVisibleRailViews, viewsHiddenByFeatureFlags } from "../workspaceShellModules/sidebarNavigationData";
import type { AppSessionAuthState } from "./appStateTypes";
import type { useAppLogic } from "../useAppLogic";
import type { CommunicationTask, GeneratedDocument, ImagingStudy, StaffRole } from "@dental/shared";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";
import type { ActiveCitoAlert } from "../hooks/useLanP2P";

function isActiveCitoAlert(v: unknown): v is ActiveCitoAlert {
	return Boolean(
		v &&
			typeof v === "object" &&
			"alertId" in v &&
			typeof v.alertId === "string" &&
			"receivedAt" in v &&
			typeof v.receivedAt === "string",
	);
}

interface AppNavigationShellProps {
	appLogic: ReturnType<typeof useAppLogic>;
	sessionAuth: AppSessionAuthState;
}

export function AppNavigationShell({ appLogic, sessionAuth }: AppNavigationShellProps) {
	const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
	const [defaultClinicNoticeHidden, setDefaultClinicNoticeHidden] = useState(false);
	const [isStripDismissedLocally, setIsStripDismissedLocally] = useState(
		() => typeof window !== "undefined" && localStorage.getItem("dente_onboarding_strip_dismissed") === "true",
	);

	const {
		dashboard,
		currentView,
		setCurrentView,
		selectedWorkspaceRole,
		activeVisitPatient,
		activePatient,
		activePatientInsight,
		activeCommunicationTasks,
		activeImagingStudies,
		activeUsableDocuments,
		patientId,
		clinicProfileDraft,
	} = appLogic;

	const topBarProps: AppTopBarProps = useMemo(
		() => ({
			dashboard,
			clinicName: dashboard?.clinicName ?? "",
			todayIso: dashboard?.todayIso ?? new Date().toISOString().slice(0, 10),
			currentView,
			setCurrentView: (view) => setCurrentView(view as AppView),
			setSettingsTab: appLogic.setSettingsTab,
			selectedWorkspaceRole,
			setSelectedWorkspaceRole: appLogic.setSelectedWorkspaceRole,
			roleFocusOrder: Array.isArray(appLogic.roleFocusOrder)
				? appLogic.roleFocusOrder.filter((r): r is StaffRole => typeof r === "string")
				: [],
			showAdministrationTopActions: appLogic.showAdministrationTopActions,
			showDoctorVisitShortcut: appLogic.showDoctorVisitShortcut,
			staffRoleLabels: appLogic.staffRoleLabels,
			defaultClinicNoticeHidden,
			setDefaultClinicNoticeHidden,
			reopenOnboarding: appLogic.reopenOnboarding,
			openOnboardingGuide: appLogic.openOnboardingGuide,
			dismissOnboarding: appLogic.dismissOnboarding,
			continueOnboardingInDraftMode: (view?: string) => {
				if (typeof appLogic.continueOnboardingInDraftMode === "function") {
					return appLogic.continueOnboardingInDraftMode(view as AppView | undefined);
				}
			},
			goToVisitDictation: appLogic.goToVisitDictation,
			handleLockSession: sessionAuth.handleLockSession,
			openDoctorShiftCockpit:
				appLogic.openDoctorShiftCockpit ??
				(() => useModalOrchestratorStore.getState().open({ kind: "doctor_mobile_shift" })),
			setIsCbctDirectModalOpen: (open: boolean) => {
				if (open) {
					useModalOrchestratorStore.getState().open({ kind: "cbct_direct" });
				} else {
					useModalOrchestratorStore.getState().closeAll();
				}
			},
			error: appLogic.error,
			setError: appLogic.setError,
			uiPreferencesSyncError: appLogic.uiPreferencesSyncError,
			setUiPreferencesSyncError: appLogic.setUiPreferencesSyncError,
			telegramHandoffNotice:
				appLogic.telegramHandoffNotice && typeof appLogic.telegramHandoffNotice === "object"
					? appLogic.telegramHandoffNotice
					: null,
			setTelegramHandoffNotice: appLogic.setTelegramHandoffNotice,
			activeCitoAlerts: Array.isArray(appLogic.activeCitoAlerts)
				? appLogic.activeCitoAlerts.filter(isActiveCitoAlert)
				: [],
			...(typeof appLogic.dismissCitoAlert === "function"
				? {
						dismissCitoAlert: (alertId: string) => {
							if (typeof appLogic.dismissCitoAlert === "function") {
								appLogic.dismissCitoAlert(alertId);
							}
						},
					}
				: {}),
			browserContinuityCritical: appLogic.browserContinuityCritical,
			isOnline: appLogic.isOnline,
			isPendingVisitSyncing: appLogic.isPendingVisitSyncing,
			...(typeof appLogic.flushPendingVisitSaves === "function"
				? {
						flushPendingVisitSaves: async (opts: { silent: boolean }) => {
							if (typeof appLogic.flushPendingVisitSaves === "function") {
								await appLogic.flushPendingVisitSaves(opts);
							}
						},
					}
				: {}),
			pendingSpeechChunkCount: appLogic.pendingSpeechChunkCount,
			pendingVisitSaveCount: appLogic.pendingVisitSaveCount,
			...(typeof appLogic.pendingMutationCount === "number"
				? { pendingMutationCount: appLogic.pendingMutationCount }
				: {}),
			...(typeof appLogic.syncOfflineMutations === "function"
				? {
						syncOfflineMutations: async () => {
							if (typeof appLogic.syncOfflineMutations === "function") {
								await appLogic.syncOfflineMutations();
							}
						},
					}
				: {}),
			...(typeof appLogic.isSyncingMutations === "boolean"
				? { isSyncingMutations: appLogic.isSyncingMutations }
				: {}),
			onboardingDismissed: appLogic.onboardingDismissed,
			showFullOnboardingGuide: appLogic.showFullOnboardingGuide,
			isLocalOnboardingDismissed: Boolean(appLogic.isLocalOnboardingDismissed),
			isStripDismissedLocally,
			setIsStripDismissedLocally,
			currentOnboardingIndex: appLogic.currentOnboardingIndex,
			onboardingSteps: appLogic.onboardingSteps,
			legalReadinessPercent: appLogic.legalReadinessPercent,
			onboardingDraftMode: appLogic.onboardingDraftMode,
			onboardingReadyToFinish: appLogic.onboardingReadyToFinish,
			onboardingBlockingIssues: appLogic.onboardingBlockingIssues,
			onboardingDocumentsReady: appLogic.onboardingDocumentsReady,
			onboardingDocumentReadinessIssues: appLogic.onboardingDocumentReadinessIssues,
		}),
		[
			appLogic,
			currentView,
			dashboard,
			defaultClinicNoticeHidden,
			isStripDismissedLocally,
			selectedWorkspaceRole,
			sessionAuth.handleLockSession,
			setCurrentView,
		],
	);

	const featureFlags = useWorkspaceProfile();
	const clinicMode = resolveClinicMode(dashboard?.clinicSettings?.profile?.mode);
	const hiddenByModules = viewsHiddenByFeatureFlags(featureFlags);
	const allowedMobileViews = getVisibleRailViews(selectedWorkspaceRole, clinicMode).filter(
		(v) => !hiddenByModules.includes(v),
	);

	return (
		<main className="app-shell">
			<AppSidebar
				currentView={currentView}
				selectedWorkspaceRole={selectedWorkspaceRole}
				sidebarCollapsed={sidebarCollapsed}
				toggleSidebarCollapsed={() => setSidebarCollapsed((c) => !c)}
				handleLockSession={sessionAuth.handleLockSession}
				setCurrentView={(view) => setCurrentView(view as AppView)}
			/>
			<AppViewRouter
				currentView={currentView}
				dashboard={dashboard}
				activeStaffUser={sessionAuth.activeStaffUser}
				activeVisitPatient={activeVisitPatient}
				activePatient={activePatient}
				activePatientInsight={activePatientInsight}
				activeCommunicationTasks={(activeCommunicationTasks ?? null) as readonly CommunicationTask[] | null}
				activeImagingStudies={(activeImagingStudies ?? null) as readonly ImagingStudy[] | null}
				activeUsableDocuments={(activeUsableDocuments ?? null) as readonly GeneratedDocument[] | null}
				patientId={(patientId ?? null) as string | null}
				clinicProfileDraft={clinicProfileDraft}
				appLogicValue={appLogic}
				topBar={<AppTopBar {...topBarProps} />}
			/>
			<AppMobileTabBar
				currentView={currentView}
				onSelectView={(view) => {
					setCurrentView(view);
					if (typeof window !== "undefined") window.location.hash = view;
				}}
				onViewIntent={preloadWorkspaceView}
				allowedViews={allowedMobileViews}
			/>
			<TelephonyDrawer />
		</main>
	);
}
