/**
 * DENTE CRM — Clinical Guidance Host Container
 *
 * Authority: .agents/THE_HAMMER_MASTER_PROMPT.md & Rule 7 Universal 3-Tier Architecture
 *
 * Orchestrates:
 * 1. Global Keyboard Shortcuts Modal Overlay (? / F1)
 * 2. Contextual Clinical Help Drawer (Slide-Over Tier 2 Warm Context)
 *
 * Guarantees:
 * - 0 intrusive blocking popups on page load
 * - 1-click on-demand toggle
 * - Event-bus decoupled integration (dente:open-shortcuts-overlay, dente:open-help, dente:close-modals)
 */

import React, { Suspense, useEffect, useRef } from "react";
import { lazyWithRetry } from "../../lib/lazyWithRetry";
import { useAppStore } from "../../store/appStore";
import { DoctorClinicalTrainingTour } from "../workspace/DoctorClinicalTrainingTour";
import { ClinicalGuidanceModal } from "./ClinicalGuidanceModal";
import { useShallow } from "zustand/react/shallow";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { DENTE_STAFF_TOKEN_KEY, safeLocalStorageGetItem } from "../../lib/safeLocalStorage";
import { getCachedActiveStaffUser } from "../../lib/offlineStorage";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { useOnboardingMyProgressQuery } from "../../features/settings-onboarding/onboarding/useOnboardingV2Queries";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";

const HelpDrawer = lazyWithRetry(() =>
	import("../common/HelpDrawer").then((m) => ({ default: m.HelpDrawer })),
);

export const ClinicalGuidanceHost: React.FC = React.memo(() => {
	const {
		isShortcutsModalOpen,
		setShortcutsModalOpen,
		isHelpDrawerOpen,
		setHelpDrawerOpen,
		activeHelpDrawerTab,
		setActiveHelpDrawerTab,
	} = useAppStore(useShallow((s) => ({ isShortcutsModalOpen: s.isShortcutsModalOpen, setShortcutsModalOpen: s.setShortcutsModalOpen, isHelpDrawerOpen: s.isHelpDrawerOpen, setHelpDrawerOpen: s.setHelpDrawerOpen, activeHelpDrawerTab: s.activeHelpDrawerTab, setActiveHelpDrawerTab: s.setActiveHelpDrawerTab })));

	const welcomeCheckedRef = useRef(false);
	const workspaceProfile = useWorkspaceProfile();
	const hasStaffSession = Boolean(safeLocalStorageGetItem(DENTE_STAFF_TOKEN_KEY));
	const isDemo = isDemoShowcaseMode();
	const myProgressQuery = useOnboardingMyProgressQuery(hasStaffSession && !isDemo);

	useEffect(() => {
		if (welcomeCheckedRef.current || isDemo || !hasStaffSession) return;
		const progress = myProgressQuery.data;
		if (!progress || progress.status !== "not_started") return;
		const cachedUser = getCachedActiveStaffUser();
		const userRole =
			cachedUser && typeof cachedUser === "object" && "role" in cachedUser && typeof cachedUser.role === "string"
				? cachedUser.role
				: "doctor";
		const userName =
			cachedUser && typeof cachedUser === "object" && "fullName" in cachedUser && typeof cachedUser.fullName === "string"
				? cachedUser.fullName
				: undefined;
		if (userRole === "owner" && !workspaceProfile.onboardingCompleted) {
			return;
		}
		const activeModal = useModalOrchestratorStore.getState().active;
		if (activeModal) return;
		welcomeCheckedRef.current = true;
		useModalOrchestratorStore.getState().open({
			kind: "role_welcome",
			role: userRole,
			clinicMode: workspaceProfile.workspacePreset,
			...(userName ? { staffName: userName } : {}),
		});
	}, [hasStaffSession, isDemo, myProgressQuery.data, workspaceProfile.onboardingCompleted, workspaceProfile.workspacePreset]);

	// Global event listeners (KnowledgeBaseHubModal is mounted once via DirectKnowledgeBaseLauncher in AppShell)
	useEffect(() => {
		const handleOpenShortcuts = () => {
			setHelpDrawerOpen(false);
			setShortcutsModalOpen(true);
		};

		const handleOpenHelp = (detail: unknown) => {
			if (detail && typeof detail === "object" && "tab" in detail && typeof detail.tab === "string") {
				setActiveHelpDrawerTab(detail.tab);
			}
			setShortcutsModalOpen(false);
			setHelpDrawerOpen(true);
		};

		const handleCloseModals = () => {
			setShortcutsModalOpen(false);
			setHelpDrawerOpen(false);
		};

		const unsubClinicEv_0 = onClinicEvent("ui:open-shortcuts", () => { handleOpenShortcuts(); });
		const unsubClinicEv_help = onClinicEvent("ui:open-help", handleOpenHelp);
		const unsubClinicEv_1 = onClinicEvent("ui:close-modals", () => { handleCloseModals(); });

		return () => {
			unsubClinicEv_0();
			unsubClinicEv_help();
			unsubClinicEv_1();
		};
	}, [setShortcutsModalOpen, setHelpDrawerOpen, setActiveHelpDrawerTab]);

	return (
		<>
			<ClinicalGuidanceModal
				isOpen={isShortcutsModalOpen}
				onClose={() => setShortcutsModalOpen(false)}
				onOpenHelpDrawer={(tab) => {
					setShortcutsModalOpen(false);
					if (tab) {
						setActiveHelpDrawerTab(tab);
					}
					setHelpDrawerOpen(true);
				}}
			/>

			{isHelpDrawerOpen ? (
				<Suspense fallback={null}>
					<HelpDrawer
						isOpen={isHelpDrawerOpen}
						onClose={() => setHelpDrawerOpen(false)}
						initialTab={activeHelpDrawerTab || "quick_start"}
						onOpenShortcutsModal={() => {
							setHelpDrawerOpen(false);
							setShortcutsModalOpen(true);
						}}
						onOpenKnowledgeHub={() => {
							setHelpDrawerOpen(false);
							useModalOrchestratorStore.getState().openStudio({
								kind: "knowledge_base",
								initialTab: activeHelpDrawerTab || "quick_start",
							});
						}}
					/>
				</Suspense>
			) : null}

			<DoctorClinicalTrainingTour />
		</>
	);
});

ClinicalGuidanceHost.displayName = "ClinicalGuidanceHost";
