/**
 * DENTE Dental CRM — Application Navigation Shell (Layer 4)
 * Mandate 8b (Layer 4 UI Subcomponents), Mandate 8d (Apple HIG / Studio Clinical Standard),
 * Mandate 8e (Doctor Autonomy), Mandate 8n (1-3 Chairs Sovereignty).
 */

import React, { Suspense, useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import {
	AppMobileTabBar,
	AppSidebar,
	AppTopBar,
	AppViewRouter,
	type AppTopBarProps,
} from "../components/appLayout";
import { lazyWithRetry } from "../lib/lazyWithRetry";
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
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";
import type { ActiveCitoAlert } from "../hooks/useLanP2P";
import { initCapacitorHardwareBackStack } from "../native/mobile/modalBackStack";
import { initCapacitorShellPlugins } from "../native/mobile/deviceAndNetworkBridge";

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
			isStripDismissedLocally,
			setIsStripDismissedLocally,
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
				setCurrentView={(view) => setCurrentView(view as AppView)}
				onOpenTabletHandoff={() => setTabletHandoffOpen(true)}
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
			{(isCallDrawerOpen || hasActiveCall) && (
				<Suspense fallback={null}>
					<TelephonyDrawer />
				</Suspense>
			)}
			{isTabletHandoffOpen && (
				<Suspense fallback={null}>
					<TabletPatientHandoffOverlay
						isOpen={isTabletHandoffOpen}
						onClose={() => setTabletHandoffOpen(false)}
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
