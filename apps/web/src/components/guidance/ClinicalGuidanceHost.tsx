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

import React, { useEffect } from "react";
import { useAppStore } from "../../store/appStore";
import { HelpDrawer } from "../common/HelpDrawer";
import type { ClinicalGuideTab } from "../help";
import { DoctorClinicalTrainingTour } from "../workspace/DoctorClinicalTrainingTour";
import { ClinicalGuidanceModal } from "./ClinicalGuidanceModal";
import { useShallow } from "zustand/react/shallow";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";

export const ClinicalGuidanceHost: React.FC = React.memo(() => {
	const {
		isShortcutsModalOpen,
		setShortcutsModalOpen,
		isHelpDrawerOpen,
		setHelpDrawerOpen,
		activeHelpDrawerTab,
		setActiveHelpDrawerTab,
	} = useAppStore(useShallow((s) => ({ isShortcutsModalOpen: s.isShortcutsModalOpen, setShortcutsModalOpen: s.setShortcutsModalOpen, isHelpDrawerOpen: s.isHelpDrawerOpen, setHelpDrawerOpen: s.setHelpDrawerOpen, activeHelpDrawerTab: s.activeHelpDrawerTab, setActiveHelpDrawerTab: s.setActiveHelpDrawerTab })));

	// Global event listeners (KnowledgeBaseHubModal is mounted once via DirectKnowledgeBaseLauncher in AppShell)
	useEffect(() => {
		const handleOpenShortcuts = () => {
			setHelpDrawerOpen(false);
			setShortcutsModalOpen(true);
		};

		const handleOpenHelp = (detail: unknown) => {
			if (detail && typeof detail === "object" && "tab" in detail && typeof detail.tab === "string") {
				setActiveHelpDrawerTab(detail.tab as ClinicalGuideTab);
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

			<HelpDrawer
				isOpen={isHelpDrawerOpen}
				onClose={() => setHelpDrawerOpen(false)}
				initialTab={activeHelpDrawerTab as ClinicalGuideTab}
				onOpenShortcutsModal={() => {
					setHelpDrawerOpen(false);
					setShortcutsModalOpen(true);
				}}
				onOpenKnowledgeHub={() => {
					setHelpDrawerOpen(false);
					useModalOrchestratorStore.getState().openStudio({
						kind: "knowledge_base",
						initialTab: (activeHelpDrawerTab as ClinicalGuideTab) || "schedule",
					});
				}}
			/>

			<DoctorClinicalTrainingTour />
		</>
	);
});

ClinicalGuidanceHost.displayName = "ClinicalGuidanceHost";
