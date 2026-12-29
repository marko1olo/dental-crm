/**
 * DENTE CRM — Clinical Guidance Host Container
 *
 * Authority: .agents/THE_HAMMER_MASTER_PROMPT.md & Wave 08T (W81/W82 Onboarding 2.0 + KB 2.0)
 *
 * Orchestrates:
 * 1. Global Keyboard Shortcuts Modal Overlay (? / F1)
 * 2. Contextual Clinical Help Drawer (Slide-Over Tier 2 Warm Context, React.lazy)
 * 3. Welcome Slideshow Modal (Layer 1 — skippable visual overview on real WebP screens, React.lazy)
 * 4. Soft Screen Beacon (Layer 3a — non-blocking gentle highlight without dark backdrop)
 * 5. Contextual Screen Hint (Layer 3b — compact non-intrusive screen tip, suppressed when Beacon/Copilot/Modal/Drawer open)
 */

import React, { Suspense, useEffect, useRef, useState } from "react";
import { lazyWithRetry } from "../../lib/lazyWithRetry";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore";
import { DoctorClinicalTrainingTour } from "../workspace/DoctorClinicalTrainingTour";
import { ClinicalGuidanceModal } from "./ClinicalGuidanceModal";
import { useShallow } from "zustand/react/shallow";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { DENTE_STAFF_TOKEN_KEY, safeLocalStorageGetItem } from "../../lib/safeLocalStorage";
import { extractStaffTokenClaims } from "../../lib/denteRequestHeaders";
import { getCachedActiveStaffUser } from "../../services/offline/offlineStorage";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { useOnboardingMyProgressQuery } from "../../features/settings-onboarding/onboarding/useOnboardingV2Queries";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import {
	getClinicHashRouteSnapshot,
	subscribeClinicHashRoute,
} from "../../router/hashRouteBus";
import type { AppView } from "../../utils/routeUtils";
import {
	SoftScreenBeacon,
	getActiveSoftScreenBeacon,
	subscribeSoftScreenBeacon,
} from "../onboarding/SoftScreenBeacon";
import { ContextualScreenHint } from "../onboarding/ContextualScreenHint";

const HelpDrawer = lazyWithRetry(() =>
	import("../common/HelpDrawer").then((m) => ({ default: m.HelpDrawer })),
);

const WelcomeSlideshowModal = lazyWithRetry(() =>
	import("../onboarding/WelcomeSlideshowModal").then((m) => ({
		default: m.WelcomeSlideshowModal,
	})),
);

function isCopilotSurfaceVisibleInDom(): boolean {
	if (typeof document === "undefined") return false;
	return (
		document.body.classList.contains("copilot-open") ||
		document.body.classList.contains("copilot-studio-open")
	);
}

export interface ResolvedWelcomeGuidanceIdentity {
	readonly role: string;
	readonly staffName?: string | undefined;
}

export function resolveWelcomeGuidanceIdentity(
	cachedUser: unknown,
	staffToken: string | null | undefined,
): ResolvedWelcomeGuidanceIdentity | null {
	const cachedRole =
		cachedUser &&
		typeof cachedUser === "object" &&
		"role" in cachedUser &&
		typeof cachedUser.role === "string" &&
		cachedUser.role.trim().length > 0
			? cachedUser.role.trim().toLowerCase()
			: null;
	const tokenRole = cachedRole ? null : extractStaffTokenClaims(staffToken).role;
	const role = cachedRole ?? tokenRole;
	if (!role) return null;

	const staffName =
		cachedUser &&
		typeof cachedUser === "object" &&
		"fullName" in cachedUser &&
		typeof cachedUser.fullName === "string" &&
		cachedUser.fullName.trim().length > 0
			? cachedUser.fullName.trim()
			: undefined;

	return {
		role,
		...(staffName ? { staffName } : {}),
	};
}

export function isMobileTouchGuidanceViewport(): boolean {
	if (typeof document !== "undefined" && document.documentElement.classList.contains("mobile-touch-shell")) {
		return true;
	}
	if (typeof window === "undefined") return false;
	if (typeof window.innerWidth === "number" && window.innerWidth > 0 && window.innerWidth < 768) {
		return true;
	}
	if (typeof window.matchMedia === "function") {
		return window.matchMedia("(max-width: 767.98px)").matches;
	}
	return false;
}

export const ClinicalGuidanceHost: React.FC = React.memo(() => {
	const {
		isShortcutsModalOpen,
		setShortcutsModalOpen,
		isHelpDrawerOpen,
		setHelpDrawerOpen,
		activeHelpDrawerTab,
		setActiveHelpDrawerTab,
		selectedWorkspaceRole,
	} = useAppStore(
		useShallow((s) => ({
			isShortcutsModalOpen: s.isShortcutsModalOpen,
			setShortcutsModalOpen: s.setShortcutsModalOpen,
			isHelpDrawerOpen: s.isHelpDrawerOpen,
			setHelpDrawerOpen: s.setHelpDrawerOpen,
			activeHelpDrawerTab: s.activeHelpDrawerTab,
			setActiveHelpDrawerTab: s.setActiveHelpDrawerTab,
			selectedWorkspaceRole: s.selectedWorkspaceRole,
		})),
	);

	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const activeModal = useModalOrchestratorStore((s) => s.active);
	const activeDrawer = useUiSurfaceStore((s) => s.activeDrawer);
	const primaryModal = useUiSurfaceStore((s) => s.primaryModal);
	const [isSlideshowOpen, setIsSlideshowOpen] = useState(false);
	const [isBeaconActive, setIsBeaconActive] = useState(() => Boolean(getActiveSoftScreenBeacon()));
	const [isCopilotOpen, setIsCopilotOpen] = useState(() => isCopilotSurfaceVisibleInDom());
	const [isMobileViewport, setIsMobileViewport] = useState(() => isMobileTouchGuidanceViewport());
	const [slideshowRoleOverride, setSlideshowRoleOverride] = useState<string | undefined>(undefined);
	const [slideshowClinicModeOverride, setSlideshowClinicModeOverride] = useState<string | undefined>(
		undefined,
	);
	const [activeView, setActiveView] = useState<AppView>(() => getClinicHashRouteSnapshot().appView);

	const welcomeCheckedRef = useRef(false);
	const workspaceProfile = useWorkspaceProfile();
	const hasStaffSession = Boolean(safeLocalStorageGetItem(DENTE_STAFF_TOKEN_KEY));
	const isDemo = isDemoShowcaseMode();
	const myProgressQuery = useOnboardingMyProgressQuery(hasStaffSession && !isDemo);

	useEffect(() => {
		return subscribeClinicHashRoute((snapshot) => {
			setActiveView(snapshot.appView);
		});
	}, []);

	useEffect(() => {
		return subscribeSoftScreenBeacon((req) => {
			setIsBeaconActive(Boolean(req));
		});
	}, []);

	useEffect(() => {
		const updateMobileState = () => {
			setIsMobileViewport(isMobileTouchGuidanceViewport());
		};
		updateMobileState();
		if (typeof window !== "undefined") {
			window.addEventListener("resize", updateMobileState);
		}
		let rootObserver: MutationObserver | null = null;
		if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
			rootObserver = new MutationObserver(updateMobileState);
			rootObserver.observe(document.documentElement, {
				attributes: true,
				attributeFilter: ["class"],
			});
		}
		return () => {
			if (typeof window !== "undefined") {
				window.removeEventListener("resize", updateMobileState);
			}
			rootObserver?.disconnect();
		};
	}, []);

	useEffect(() => {
		const unsubOpen = onClinicEvent("copilot:open", () => setIsCopilotOpen(true));
		const unsubClose = onClinicEvent("copilot:close", () => setIsCopilotOpen(false));
		let observer: MutationObserver | null = null;
		if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
			observer = new MutationObserver(() => {
				setIsCopilotOpen(isCopilotSurfaceVisibleInDom());
			});
			observer.observe(document.body, {
				attributes: true,
				attributeFilter: ["class"],
			});
		}
		return () => {
			unsubOpen();
			unsubClose();
			observer?.disconnect();
		};
	}, []);

	useEffect(() => {
		if (welcomeCheckedRef.current || isDemo || !hasStaffSession) return;
		const progress = myProgressQuery.data;
		if (!progress || progress.status !== "not_started") return;
		const identity = resolveWelcomeGuidanceIdentity(
			getCachedActiveStaffUser(),
			safeLocalStorageGetItem(DENTE_STAFF_TOKEN_KEY),
		);
		if (!identity) return;
		if (identity.role === "owner" && !workspaceProfile.onboardingCompleted) {
			return;
		}
		const currentActiveModal = useModalOrchestratorStore.getState().active;
		if (currentActiveModal) return;
		welcomeCheckedRef.current = true;
		useModalOrchestratorStore.getState().open({
			kind: "role_welcome",
			role: identity.role,
			clinicMode: workspaceProfile.workspacePreset,
			...(identity.staffName ? { staffName: identity.staffName } : {}),
		});
	}, [hasStaffSession, isDemo, myProgressQuery.data, workspaceProfile.onboardingCompleted, workspaceProfile.workspacePreset]);

	useEffect(() => {
		const handleOpenShortcuts = () => {
			setHelpDrawerOpen(false);
			setIsSlideshowOpen(false);
			setShortcutsModalOpen(true);
		};

		const handleOpenHelp = (detail: unknown) => {
			if (detail && typeof detail === "object" && "tab" in detail && typeof detail.tab === "string") {
				setActiveHelpDrawerTab(detail.tab);
			}
			setShortcutsModalOpen(false);
			setIsSlideshowOpen(false);
			setHelpDrawerOpen(true);
		};

		const handleOpenSlideshow = (detail: { readonly role?: string | undefined; readonly clinicMode?: string | undefined } | undefined) => {
			setShortcutsModalOpen(false);
			setHelpDrawerOpen(false);
			setSlideshowRoleOverride(detail?.role);
			setSlideshowClinicModeOverride(detail?.clinicMode);
			setIsSlideshowOpen(true);
		};

		const handleCloseModals = () => {
			setShortcutsModalOpen(false);
			setHelpDrawerOpen(false);
			setIsSlideshowOpen(false);
		};

		const unsubClinicEv_0 = onClinicEvent("ui:open-shortcuts", () => { handleOpenShortcuts(); });
		const unsubClinicEv_help = onClinicEvent("ui:open-help", handleOpenHelp);
		const unsubClinicEv_slideshow = onClinicEvent("ui:open-welcome-slideshow", handleOpenSlideshow);
		const unsubClinicEv_1 = onClinicEvent("ui:close-modals", () => { handleCloseModals(); });

		return () => {
			unsubClinicEv_0();
			unsubClinicEv_help();
			unsubClinicEv_slideshow();
			unsubClinicEv_1();
		};
	}, [setShortcutsModalOpen, setHelpDrawerOpen, setActiveHelpDrawerTab]);

	const hintsSuppressed = Boolean(
		isMobileViewport ||
			activeModal ||
			primaryModal ||
			activeDrawer ||
			isShortcutsModalOpen ||
			isHelpDrawerOpen ||
			isSlideshowOpen ||
			isBeaconActive ||
			isCopilotOpen,
	);

	return (
		<>
			<ClinicalGuidanceModal
				isOpen={isShortcutsModalOpen}
				isMobileViewport={isMobileViewport}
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

			{isSlideshowOpen ? (
				<Suspense fallback={null}>
					<WelcomeSlideshowModal
						open={isSlideshowOpen}
						onClose={() => setIsSlideshowOpen(false)}
						role={slideshowRoleOverride ?? selectedWorkspaceRole ?? "doctor"}
						clinicMode={slideshowClinicModeOverride ?? clinicMode ?? workspaceProfile.workspacePreset}
					/>
				</Suspense>
			) : null}

			<SoftScreenBeacon />
			<ContextualScreenHint activeView={activeView} suppressed={hintsSuppressed} />

			<DoctorClinicalTrainingTour />
		</>
	);
});

ClinicalGuidanceHost.displayName = "ClinicalGuidanceHost";
