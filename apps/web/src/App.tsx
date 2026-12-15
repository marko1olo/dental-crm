/**
 * DENTE Dental CRM — Root Application Shell Facade (Layer 5)
 * Mandate 8b (Architecture Decomposition), Mandate 8e (Doctor Autonomy),
 * Mandate 8n (1-3 Chairs Sovereignty).
 */

import React, { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { ClinicalErrorBoundary } from "./components/common/ClinicalErrorBoundary";
import { DoctorPrivacyShield } from "./components/auth/DoctorPrivacyShield";
import type { StaffUser } from "./components/auth/staffPinPad/staffPinPadTypes";
import { safeLocalStorageRemoveItem } from "./lib/safeLocalStorage";
import { useClinicBootstrapQuery } from "./lib/query/index";
import { useAppLogic } from "./useAppLogic";
import { ensureDomainStoresBridgeInitialized } from "./store/domainStoresBridge";
import { useClinicShellStore } from "./store/useClinicShellStore";
import { useClinicalDialogsStore } from "./store/useClinicalDialogsStore";
import { useModalOrchestratorStore } from "./store/modalOrchestratorStore";
import { ClinicLocaleProvider } from "./i18n";
import { primaryViewToAppView, resolveClinicRoute } from "./router/routeResolver";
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

function isStaffUserCandidate(value: unknown): value is StaffUser {
	return typeof value === "object" && value !== null && "id" in value && typeof value.id === "string";
}

export function App() {
	useEffect(() => {
		ensureDomainStoresBridgeInitialized();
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

	useEffect(() => scheduleIdleWorkspacePreload(currentView), [currentView]);
	useEffect(() => scheduleClinicalHotModulesWarmup(), []);

	useEffect(() => {
		if (sessionAuth.clinicAuthed && sessionAuth.staffAuthed && !dashboard) {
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
		const syncFromLocation = () => {
			if (typeof window === "undefined") return;
			const resolved = resolveClinicRoute(window.location.search, window.location.hash);
			// ROT-028: Primary-слой не имеет отдельных Primary для MarketingView и
			// Sterilization — синк обязан разводить их по subTab, иначе хеш-слушатели
			// viewFromHash (AppView-слой) и этот синк воюют за currentView.
			const nextAppView =
				resolved.view === "analytics" && resolved.subTab === "marketing_view"
					? "marketing"
					: resolved.view === "warehouse" && resolved.subTab === "sterilization"
						? "scanner"
						: primaryViewToAppView(resolved.view);
			if (nextAppView !== useClinicShellStore.getState().currentView) {
				setCurrentView(nextAppView);
			}
			if (resolved.view === "pricelist") {
				setSettingsTab("prices");
			} else if (resolved.view === "settings" && resolved.subTab) {
				setSettingsTab(resolved.subTab);
			}
		};
		syncFromLocation();
		window.addEventListener("hashchange", syncFromLocation);
		window.addEventListener("popstate", syncFromLocation);
		return () => {
			window.removeEventListener("hashchange", syncFromLocation);
			window.removeEventListener("popstate", syncFromLocation);
		};
	}, [setCurrentView, setSettingsTab]);

	if (!sessionAuth.clinicAuthed || !sessionAuth.staffAuthed || sessionAuth.showStaffPinPad || !dashboard || appLogicValue.accessUnlockRequired || appLogicValue.error) {
		return <AppBootScreens sessionAuth={sessionAuth} appLogic={appLogicValue} />;
	}

	return (
		<ClinicLocaleProvider>
			<AppSessionProviders appLogic={appLogicValue} sessionAuth={sessionAuth}>
				<ClinicalErrorBoundary workspaceName="Навигация приложения" workspaceKey="navigation">
					<AppNavigationShell appLogic={appLogicValue} sessionAuth={sessionAuth} />
				</ClinicalErrorBoundary>
				<DoctorPrivacyShield
					isOpen={Boolean(sessionAuth.isSessionLocked)}
					doctor={sessionAuth.activeStaffUser}
					onUnlock={(unlockedUser) => {
						if (isStaffUserCandidate(unlockedUser)) {
							sessionAuth.setActiveStaffUser(unlockedUser);
						}
						sessionAuth.setIsSessionLocked(false);
						safeLocalStorageRemoveItem("dente_session_locked");
					}}
					onClinicLogout={sessionAuth.handleClinicLogout}
					onFullLock={sessionAuth.handleFullStaffLock}
				/>
			</AppSessionProviders>
		</ClinicLocaleProvider>
	);
}
