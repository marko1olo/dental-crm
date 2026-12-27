/**
 * DENTE Dental CRM — Root Application Shell Facade (Layer 5)
 * Mandate 8b (Architecture Decomposition), Mandate 8e (Doctor Autonomy),
 * Mandate 8n (1-3 Chairs Sovereignty).
 */

import React, { useEffect, useRef } from "react";
import { staffRoleSchema } from "@dental/shared";
import { useShallow } from "zustand/react/shallow";
import { ClinicalErrorBoundary } from "./components/common/ClinicalErrorBoundary";
import { DoctorPrivacyShield } from "./components/auth/DoctorPrivacyShield";
import { MustChangePasswordModal } from "./components/auth/MustChangePasswordModal";
import { ReauthOverlay } from "./components/auth/ReauthOverlay";
import type { StaffUser } from "./components/auth/staffPinPad/staffPinPadTypes";
import { cacheActiveStaffUser } from "./services/offline/offlineStorage";
import { safeLocalStorageRemoveItem } from "./lib/safeLocalStorage";
import { hasClinicalAuthToken } from "./lib/denteRequestHeaders";
import { shouldHydrateDashboardOnBoot } from "./hooks/domains/useDashboardLoaderLogic";
import { useClinicBootstrapQuery } from "./lib/query/index";
import { useAppLogic } from "./useAppLogic";
import { ensureDomainStoresBridgeInitialized } from "./store/domainStoresBridge";
import { useClinicShellStore } from "./store/useClinicShellStore";
import { useClinicalDialogsStore } from "./store/useClinicalDialogsStore";
import { useModalOrchestratorStore } from "./store/modalOrchestratorStore";
import { usePatientStore } from "./store/patientStore";
import { ClinicLocaleProvider, useTranslation } from "./i18n";
import { subscribeClinicHashRoute } from "./router/hashRouteBus";
import {
	scheduleClinicalHotModulesWarmup,
	scheduleIdleWorkspacePreload,
} from "./workspacePreload";
import {
	AppBootScreens,
	AppNavigationShell,
	AppSessionProviders,
	useAppSessionAuth,
} from "./appModules";
import { attachClinicEventBusBridge } from "./appModules/clinicEventBusBridge";

function isStaffUserCandidate(value: unknown): value is StaffUser {
	return typeof value === "object" && value !== null && "id" in value && typeof value.id === "string";
}

function AppRootContent() {
	const { t } = useTranslation("nav");
	useEffect(() => {
		ensureDomainStoresBridgeInitialized();
		return attachClinicEventBusBridge();
	}, []);

	const appLogicValue = useAppLogic();
	const { currentView, setCurrentView, setSettingsTab, setSelectedWorkspaceRole } =
		useClinicShellStore(
			useShallow((s) => ({
				currentView: s.currentView,
				setCurrentView: s.setCurrentView,
				setSettingsTab: s.setSettingsTab,
				setSelectedWorkspaceRole: s.setSelectedWorkspaceRole,
			})),
		);
	const sessionAuth = useAppSessionAuth(setSelectedWorkspaceRole);

	useClinicBootstrapQuery({
		enabled: sessionAuth.clinicAuthed,
	});

	const { dashboard, hydrateInitialDashboard } = appLogicValue;
	const initialHydrationAttemptedRef = useRef(false);

	useEffect(() => scheduleIdleWorkspacePreload(currentView), [currentView]);
	useEffect(() => scheduleClinicalHotModulesWarmup(), []);

	useEffect(() => {
		if (!sessionAuth.clinicAuthed || !sessionAuth.staffAuthed) {
			initialHydrationAttemptedRef.current = false;
			return;
		}
		if (
			shouldHydrateDashboardOnBoot({
				clinicAuthed: sessionAuth.clinicAuthed,
				staffAuthed: sessionAuth.staffAuthed,
				hasDashboard: Boolean(dashboard),
				hasAttempted: initialHydrationAttemptedRef.current,
				hasAuthToken: hasClinicalAuthToken(),
			})
		) {
			initialHydrationAttemptedRef.current = true;
			void hydrateInitialDashboard?.();
		}
	}, [sessionAuth.clinicAuthed, sessionAuth.staffAuthed, dashboard, hydrateInitialDashboard]);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.altKey && (e.code === "KeyI" || e.key === "i" || e.key === "ш")) {
				e.preventDefault();
				useModalOrchestratorStore.getState().open({ kind: "consents" });
				return;
			}
			if (e.code === "Escape" && !e.defaultPrevented) {
				if (useClinicalDialogsStore.getState().popTopOverlay()) {
					e.preventDefault();
				}
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	useEffect(() => {
		return subscribeClinicHashRoute(
			({ route: resolved, appView }) => {
				if (appView !== useClinicShellStore.getState().currentView) {
					setCurrentView(appView);
				}
				if (resolved.view === "pricelist") {
					setSettingsTab("prices");
				} else if (resolved.view === "settings" && resolved.subTab) {
					setSettingsTab(resolved.subTab);
				}
				if ("entityId" in resolved && typeof resolved.entityId === "string" && resolved.entityId.trim()) {
					const currentPatientId = usePatientStore.getState().selectedPatientId;
					if (currentPatientId !== resolved.entityId.trim()) {
						usePatientStore.getState().setSelectedPatientId(resolved.entityId.trim());
					}
				}
			},
			{ immediate: true },
		);
	}, [setCurrentView, setSettingsTab]);

	if (!sessionAuth.clinicAuthed || !sessionAuth.staffAuthed || sessionAuth.showStaffPinPad || !dashboard || appLogicValue.accessUnlockRequired || appLogicValue.error) {
		return <AppBootScreens sessionAuth={sessionAuth} appLogic={appLogicValue} />;
	}

	return (
		<AppSessionProviders appLogic={appLogicValue} sessionAuth={sessionAuth}>
			<ClinicalErrorBoundary workspaceName={t("nav.mainNavigation")} workspaceKey="navigation">
				<AppNavigationShell appLogic={appLogicValue} sessionAuth={sessionAuth} />
			</ClinicalErrorBoundary>
			<DoctorPrivacyShield
				isOpen={Boolean(sessionAuth.isSessionLocked)}
				doctor={sessionAuth.activeStaffUser}
				onUnlock={(unlockedUser) => {
					if (isStaffUserCandidate(unlockedUser)) {
						sessionAuth.setActiveStaffUser(unlockedUser);
						const parsed = staffRoleSchema.safeParse(unlockedUser.role);
						if (parsed.success) {
							setSelectedWorkspaceRole(parsed.data);
						}
					}
					sessionAuth.setIsSessionLocked(false);
					safeLocalStorageRemoveItem("dente_session_locked");
				}}
				onClinicLogout={sessionAuth.handleClinicLogout}
				onFullLock={sessionAuth.handleFullStaffLock}
			/>
			<ReauthOverlay
				activeUser={sessionAuth.activeStaffUser}
				onSameUserReauthed={(nextUser, staffToken) => {
					if (nextUser) {
						sessionAuth.setActiveStaffUser(nextUser);
						const parsed = staffRoleSchema.safeParse(nextUser.role);
						if (parsed.success) {
							setSelectedWorkspaceRole(parsed.data);
						}
						cacheActiveStaffUser(nextUser);
					}
					void staffToken;
				}}
				onUserSwitched={(nextUser) => {
					sessionAuth.setActiveStaffUser(nextUser);
					const parsed = staffRoleSchema.safeParse(nextUser.role);
					if (parsed.success) {
						setSelectedWorkspaceRole(parsed.data);
					}
					sessionAuth.setStaffAuthed(true);
				}}
				onCancelled={() => {
					sessionAuth.handleFullStaffLock();
				}}
			/>
			<MustChangePasswordModal
				isOpen={sessionAuth.activeStaffUser?.mustChangePassword === true}
				userFullName={sessionAuth.activeStaffUser?.fullName}
				onCompleted={() => {
					if (!sessionAuth.activeStaffUser) return;
					const updated: StaffUser = {
						...sessionAuth.activeStaffUser,
						mustChangePassword: false,
					};
					sessionAuth.setActiveStaffUser(updated);
					cacheActiveStaffUser(updated);
				}}
			/>
		</AppSessionProviders>
	);
}

export function App() {
	return (
		<ClinicLocaleProvider hydrateFromServer>
			<AppRootContent />
		</ClinicLocaleProvider>
	);
}
