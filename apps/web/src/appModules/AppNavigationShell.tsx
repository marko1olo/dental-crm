/**
 * DENTE Dental CRM — Application Navigation Shell (Layer 4)
 * Mandate 8b (Layer 4 UI Subcomponents), Mandate 8d (Apple HIG / Studio Clinical Standard),
 * Mandate 8e (Doctor Autonomy), Mandate 8n (1-3 Chairs Sovereignty).
 */

import React, { Suspense, useCallback, useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import {
	AppMobileTabBar,
	AppSidebar,
	AppTopBar,
	AppViewRouter,
	type AppTopBarProps,
} from "../components/appLayout";
import { OverlayLoadingFallback } from "../app/orchestratorModules/OverlayLoadingFallback";
import { lazyWithRetry } from "../lib/lazyWithRetry";
import { navigateClinicHash } from "../router/hashRouteBus";
import { preloadWorkspaceView } from "../workspacePreload";
import { type AppView } from "../workspaceShell";
import { useWorkspaceProfile } from "../hooks/useWorkspaceProfile";
import { resolveClinicMode } from "../lib/clinicCapabilities";
import { getVisibleRailViews, viewsHiddenByFeatureFlags } from "../workspaceShellModules/sidebarNavigationData";
import { useClinicShellStore } from "../store/useClinicShellStore";
import { useTelephonyStore } from "../store/telephonyStore";
import type { AppSessionAuthState } from "./appStateTypes";
import type { useAppLogic } from "../useAppLogic";
import type { CommunicationTask, GeneratedDocument, ImagingStudy, StaffRole } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";
import type { ActiveCitoAlert } from "../hooks/useLanP2P";
import { initCapacitorHardwareBackStack } from "../native/mobile/modalBackStack";
import { initCapacitorShellPlugins } from "../native/mobile/deviceAndNetworkBridge";
import { useTranslation } from "../i18n";

const TelephonyDrawer = lazyWithRetry(() =>
	import("../components/telephony/TelephonyDrawer").then((m) => ({
		default: m.TelephonyDrawer,
	})),
);
const TabletPatientHandoffOverlay = lazyWithRetry(() =>
	import("./TabletPatientHandoffOverlay").then((m) => ({
		default: m.TabletPatientHandoffOverlay,
	})),
);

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
	const { t } = useTranslation("nav");
	const {
		sidebarCollapsed,
		toggleSidebarCollapsed,
		isTabletHandoffOpen,
		setTabletHandoffOpen,
		defaultClinicNoticeHidden,
		setDefaultClinicNoticeHidden,
		isStripDismissedLocally,
		setIsStripDismissedLocally,
	} = useClinicShellStore(
		useShallow((s) => ({
			sidebarCollapsed: s.sidebarCollapsed,
			toggleSidebarCollapsed: s.toggleSidebarCollapsed,
			isTabletHandoffOpen: s.isTabletHandoffOpen,
			setTabletHandoffOpen: s.setTabletHandoffOpen,
			defaultClinicNoticeHidden: s.defaultClinicNoticeHidden,
			setDefaultClinicNoticeHidden: s.setDefaultClinicNoticeHidden,
			isStripDismissedLocally: s.isOnboardingStripDismissed,
			setIsStripDismissedLocally: s.setOnboardingStripDismissed,
		})),
	);

	useEffect(() => {
		const cleanupBack = initCapacitorHardwareBackStack();
		let cleanupShell: (() => void) | undefined;
		const isDark =
			typeof document !== "undefined" &&
			(document.documentElement.classList.contains("dark") ||
				document.documentElement.getAttribute("data-theme") === "dark");
		void initCapacitorShellPlugins(isDark ? "dark" : "light").then((fn) => {
			cleanupShell = fn;
		});
		return () => {
			cleanupBack();
			cleanupShell?.();
		};
	}, []);

	const {
		dashboard,
		currentView,
		setCurrentView,
		setSettingsTab,
		selectedWorkspaceRole,
		setSelectedWorkspaceRole,
		roleFocusOrder,
		showAdministrationTopActions,
		showDoctorVisitShortcut,
		staffRoleLabels,
		reopenOnboarding,
		openOnboardingGuide,
		dismissOnboarding,
		continueOnboardingInDraftMode,
		goToVisitDictation,
		openDoctorShiftCockpit,
		error,
		setError,
		uiPreferencesSyncError,
		setUiPreferencesSyncError,
		telegramHandoffNotice,
		setTelegramHandoffNotice,
		activeCitoAlerts,
		dismissCitoAlert,
		browserContinuityCritical,
		isOnline,
		isPendingVisitSyncing,
		flushPendingVisitSaves,
		pendingSpeechChunkCount,
		pendingVisitSaveCount,
		pendingMutationCount,
		syncOfflineMutations,
		isSyncingMutations,
		activeVisitPatient,
		activePatient,
		activePatientInsight,
		activeCommunicationTasks,
		activeImagingStudies,
		activeUsableDocuments,
		patientId,
		clinicProfileDraft,
	} = appLogic;

	const handleSelectView = useCallback(
		(view: string) => {
			setCurrentView(view as AppView);
		},
		[setCurrentView],
	);

	const handleOpenTabletHandoff = useCallback(() => {
		setTabletHandoffOpen(true);
	}, [setTabletHandoffOpen]);

	const handleCloseTabletHandoff = useCallback(() => {
		setTabletHandoffOpen(false);
	}, [setTabletHandoffOpen]);

	const handleMobileSelectView = useCallback(
		(view: AppView) => {
			setCurrentView(view);
			navigateClinicHash({ view, preserveParams: true });
		},
		[setCurrentView],
	);

	const topBarProps: AppTopBarProps = useMemo(
		() => ({
			dashboard,
			clinicName: dashboard?.clinicName ?? "",
			todayIso: dashboard?.todayIso ?? getClinicTodayYmd(dashboard?.clinicSettings?.profile?.timezone || DEFAULT_CLINIC_TIMEZONE),
			currentView,
			setCurrentView: handleSelectView,
			setSettingsTab,
			selectedWorkspaceRole,
			setSelectedWorkspaceRole,
			roleFocusOrder: Array.isArray(roleFocusOrder)
				? roleFocusOrder.filter((r): r is StaffRole => typeof r === "string")
				: [],
			showAdministrationTopActions,
			showDoctorVisitShortcut,
			staffRoleLabels,
			defaultClinicNoticeHidden,
			setDefaultClinicNoticeHidden,
			reopenOnboarding,
			openOnboardingGuide,
			dismissOnboarding,
			continueOnboardingInDraftMode: (view?: string) => {
				if (typeof continueOnboardingInDraftMode === "function") {
					return continueOnboardingInDraftMode(view as AppView | undefined);
				}
			},
			goToVisitDictation,
			handleLockSession: sessionAuth.handleLockSession,
			openDoctorShiftCockpit:
				openDoctorShiftCockpit ??
				(() => useModalOrchestratorStore.getState().open({ kind: "doctor_mobile_shift" })),
			setIsCbctDirectModalOpen: (open: boolean) => {
				if (open) {
					useModalOrchestratorStore.getState().open({ kind: "cbct_direct" });
				} else {
					useModalOrchestratorStore.getState().closeAll();
				}
			},
			error,
			setError,
			uiPreferencesSyncError,
			setUiPreferencesSyncError,
			telegramHandoffNotice:
				telegramHandoffNotice && typeof telegramHandoffNotice === "object"
					? telegramHandoffNotice
					: null,
			setTelegramHandoffNotice,
			activeCitoAlerts: Array.isArray(activeCitoAlerts)
				? activeCitoAlerts.filter(isActiveCitoAlert)
				: [],
			...(typeof dismissCitoAlert === "function"
				? {
						dismissCitoAlert: (alertId: string) => {
							dismissCitoAlert(alertId);
						},
					}
				: {}),
			browserContinuityCritical,
			isOnline,
			isPendingVisitSyncing,
			...(typeof flushPendingVisitSaves === "function"
				? {
						flushPendingVisitSaves: async (opts: { silent: boolean }) => {
							await flushPendingVisitSaves(opts);
						},
					}
				: {}),
			pendingSpeechChunkCount,
			pendingVisitSaveCount,
			...(typeof pendingMutationCount === "number"
				? { pendingMutationCount }
				: {}),
			...(typeof syncOfflineMutations === "function"
				? {
						syncOfflineMutations: async () => {
							await syncOfflineMutations();
						},
					}
				: {}),
			...(typeof isSyncingMutations === "boolean"
				? { isSyncingMutations }
				: {}),
			isStripDismissedLocally,
			setIsStripDismissedLocally,
		}),
		[
			dashboard,
			currentView,
			handleSelectView,
			setSettingsTab,
			selectedWorkspaceRole,
			setSelectedWorkspaceRole,
			roleFocusOrder,
			showAdministrationTopActions,
			showDoctorVisitShortcut,
			staffRoleLabels,
			defaultClinicNoticeHidden,
			setDefaultClinicNoticeHidden,
			reopenOnboarding,
			openOnboardingGuide,
			dismissOnboarding,
			continueOnboardingInDraftMode,
			goToVisitDictation,
			sessionAuth.handleLockSession,
			openDoctorShiftCockpit,
			error,
			setError,
			uiPreferencesSyncError,
			setUiPreferencesSyncError,
			telegramHandoffNotice,
			setTelegramHandoffNotice,
			activeCitoAlerts,
			dismissCitoAlert,
			browserContinuityCritical,
			isOnline,
			isPendingVisitSyncing,
			flushPendingVisitSaves,
			pendingSpeechChunkCount,
			pendingVisitSaveCount,
			pendingMutationCount,
			syncOfflineMutations,
			isSyncingMutations,
			isStripDismissedLocally,
			setIsStripDismissedLocally,
		],
	);

	const featureFlags = useWorkspaceProfile();
	const clinicMode = resolveClinicMode(dashboard?.clinicSettings?.profile?.mode);
	const allowedMobileViews = useMemo(() => {
		const hiddenByModules = viewsHiddenByFeatureFlags(featureFlags);
		return getVisibleRailViews(selectedWorkspaceRole, clinicMode).filter(
			(v) => !hiddenByModules.includes(v),
		);
	}, [featureFlags, selectedWorkspaceRole, clinicMode]);

	const isCallDrawerOpen = useTelephonyStore((s) => s.isCallDrawerOpen);
	const hasActiveCall = useTelephonyStore((s) => Boolean(s.activeCall));

	return (
		<main className="app-shell" data-active-view={currentView}>
			<AppSidebar
				currentView={currentView}
				selectedWorkspaceRole={selectedWorkspaceRole}
				sidebarCollapsed={sidebarCollapsed}
				toggleSidebarCollapsed={toggleSidebarCollapsed}
				handleLockSession={sessionAuth.handleLockSession}
				setCurrentView={handleSelectView}
				onOpenTabletHandoff={handleOpenTabletHandoff}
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
				onSelectView={handleMobileSelectView}
				onViewIntent={preloadWorkspaceView}
				allowedViews={allowedMobileViews}
			/>
			{(isCallDrawerOpen || hasActiveCall) && (
				<Suspense fallback={<OverlayLoadingFallback label={t("nav.loadingTelephony")} />}>
					<TelephonyDrawer />
				</Suspense>
			)}
			{isTabletHandoffOpen && (
				<Suspense fallback={<OverlayLoadingFallback label={t("nav.loadingTabletHandoff")} />}>
					<TabletPatientHandoffOverlay
						isOpen={isTabletHandoffOpen}
						onClose={handleCloseTabletHandoff}
						patientId={activePatient?.id ?? (typeof patientId === "string" ? patientId : null)}
						patientName={activePatient?.fullName ?? activeVisitPatient?.fullName ?? null}
						clinicName={dashboard?.clinicName ?? null}
						doctorId={sessionAuth.activeStaffUser?.id ?? null}
						doctorName={sessionAuth.activeStaffUser?.fullName ?? null}
					/>
				</Suspense>
			)}
		</main>
	);
}
