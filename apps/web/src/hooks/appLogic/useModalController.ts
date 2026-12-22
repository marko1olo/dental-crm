import { useCallback, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import type { Dashboard } from "@dental/shared";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { useModalOrchestrator } from "../domains/useModalOrchestrator";
import {
	onboardingSteps,
	saveOnboardingDismissed,
	type OnboardingStep,
} from "../../AppHelpers";
import { navigateClinicHash } from "../../router/hashRouteBus";
import type { AppView } from "../../utils/routeUtils";
import type { ModalControllerSlice } from "./types";

const EMPTY_ISSUES: string[] = [];

interface UseModalControllerProps {
	dashboard: Dashboard | null;
	currentView: AppView;
	settingsTab: string;
	setCurrentView: (view: AppView) => void;
	setSettingsTab: (tab: string) => void;
	setError: (err: string | null) => void;
	setUiPreferencesSyncError: (err: string | null) => void;
}

export function useModalController({
	dashboard,
	currentView,
	settingsTab,
	setCurrentView,
	setSettingsTab,
	setError: _setError,
	setUiPreferencesSyncError: _setUiPreferencesSyncError,
}: UseModalControllerProps): ModalControllerSlice {
	const {
		accessUnlockRequired,
		setAccessUnlockRequired,
		accessUnlockMessage,
		setAccessUnlockMessage,
	} = useAppStore(
		useShallow((s) => ({
			accessUnlockRequired: s.accessUnlockRequired,
			setAccessUnlockRequired: s.setAccessUnlockRequired,
			accessUnlockMessage: s.accessUnlockMessage,
			setAccessUnlockMessage: s.setAccessUnlockMessage,
		})),
	);

	const {
		clinicalAdminSecretDraft,
		setClinicalAdminSecretDraft,
		settingsAdminSecretDraft,
		setSettingsAdminSecretDraft,
		settingsAdminSecretSession,
		onboardingDismissed,
		setOnboardingDismissed,
		onboardingDismissedAt,
		setOnboardingDismissedAt,
		onboardingStep,
		setOnboardingStep,
		onboardingDraftMode,
		setOnboardingDraftMode,
		onboardingGuideExpanded,
		setOnboardingGuideExpanded,
	} = useSettingsStore(
		useShallow((s) => ({
			clinicalAdminSecretDraft: s.clinicalAdminSecretDraft,
			setClinicalAdminSecretDraft: s.setClinicalAdminSecretDraft,
			settingsAdminSecretDraft: s.settingsAdminSecretDraft,
			setSettingsAdminSecretDraft: s.setSettingsAdminSecretDraft,
			settingsAdminSecretSession: s.settingsAdminSecretSession,
			onboardingDismissed: s.onboardingDismissed,
			setOnboardingDismissed: s.setOnboardingDismissed,
			onboardingDismissedAt: s.onboardingDismissedAt,
			setOnboardingDismissedAt: s.setOnboardingDismissedAt,
			onboardingStep: s.onboardingStep,
			setOnboardingStep: s.setOnboardingStep,
			onboardingDraftMode: s.onboardingDraftMode,
			setOnboardingDraftMode: s.setOnboardingDraftMode,
			onboardingGuideExpanded: s.onboardingGuideExpanded,
			setOnboardingGuideExpanded: s.setOnboardingGuideExpanded,
		})),
	);

	const modalOrchestrator = useModalOrchestrator();

	const currentOnboardingIndex = Math.max(
		0,
		onboardingSteps.findIndex((step) => step.id === onboardingStep),
	);

	const previousOnboardingStep =
		currentOnboardingIndex > 0
			? onboardingSteps[currentOnboardingIndex - 1]
			: null;

	const nextOnboardingStep =
		currentOnboardingIndex < onboardingSteps.length - 1
			? onboardingSteps[currentOnboardingIndex + 1]
			: null;

	const showFullOnboardingGuide =
		!onboardingDismissed &&
		currentView === "settings" &&
		settingsTab === "clinic" &&
		onboardingGuideExpanded;

	const onboardingFirstAppointmentIssues = EMPTY_ISSUES;
	const onboardingDocumentReadinessIssues = EMPTY_ISSUES;
	const onboardingBlockingIssues = EMPTY_ISSUES;
	const onboardingTelegramRecommendations = EMPTY_ISSUES;
	const onboardingReadyToFinish = true;
	const onboardingDocumentsReady = true;
	const onboardingStaffCreateGuidanceId = "onboarding-staff-create-guidance";
	const onboardingChairCreateGuidanceId = "onboarding-chair-create-guidance";
	const onboardingFinishGuidanceId = "onboarding-finish-guidance";
	const organizationId = dashboard?.clinicSettings?.profile?.organizationId ?? null;

	const dismissOnboarding = useCallback(async () => {
		const dismissalSavedAt = new Date().toISOString();
		saveOnboardingDismissed(true, dismissalSavedAt, false, organizationId);
		setOnboardingDismissed(true);
		setOnboardingDismissedAt(dismissalSavedAt);
		setOnboardingDraftMode(false);
		if (useModalOrchestratorStore.getState().active?.kind === "onboarding_wizard") {
			useModalOrchestratorStore.getState().close();
		}
	}, [organizationId, setOnboardingDismissed, setOnboardingDismissedAt, setOnboardingDraftMode]);

	const continueOnboardingInDraftMode = useCallback(
		async (targetView?: AppView | undefined) => {
			const dismissalSavedAt = new Date().toISOString();
			saveOnboardingDismissed(true, dismissalSavedAt, true, organizationId);
			setOnboardingDismissed(true);
			setOnboardingDismissedAt(dismissalSavedAt);
			setOnboardingDraftMode(true);
			if (useModalOrchestratorStore.getState().active?.kind === "onboarding_wizard") {
				useModalOrchestratorStore.getState().close();
			}
			if (targetView) {
				navigateClinicHash({ view: targetView, preserveParams: true });
			}
		},
		[organizationId, setOnboardingDismissed, setOnboardingDismissedAt, setOnboardingDraftMode],
	);

	const moveOnboardingTo = useCallback(
		async (step: OnboardingStep) => {
			setOnboardingStep(step);
		},
		[setOnboardingStep],
	);

	const reopenOnboarding = useCallback(() => {
		const dismissal = saveOnboardingDismissed(
			false,
			new Date().toISOString(),
			false,
			organizationId,
		);
		setOnboardingDismissed(false);
		setOnboardingDismissedAt(dismissal.savedAt);
		setOnboardingStep("intro");
		setOnboardingDraftMode(false);
		setOnboardingGuideExpanded(true);
		setCurrentView("settings");
		setSettingsTab("clinic");
		useModalOrchestratorStore.getState().open({ kind: "onboarding_wizard" });
		navigateClinicHash({ view: "settings", subTab: "clinic", preserveParams: true });
	}, [
		organizationId,
		setOnboardingDismissed,
		setOnboardingDismissedAt,
		setOnboardingStep,
		setOnboardingDraftMode,
		setOnboardingGuideExpanded,
		setCurrentView,
		setSettingsTab,
	]);

	const openOnboardingGuide = useCallback(
		(step?: OnboardingStep | undefined) => {
			if (step) setOnboardingStep(step);
			setOnboardingGuideExpanded(true);
			setCurrentView("settings");
			setSettingsTab("clinic");
			useModalOrchestratorStore.getState().open({ kind: "onboarding_wizard" });
			navigateClinicHash({ view: "settings", subTab: "clinic", preserveParams: true });
		},
		[setOnboardingStep, setOnboardingGuideExpanded, setCurrentView, setSettingsTab],
	);

	return useMemo(
		() => ({
			modalOrchestrator,
			accessUnlockRequired,
			setAccessUnlockRequired,
			accessUnlockMessage,
			setAccessUnlockMessage,
			clinicalAdminSecretDraft,
			setClinicalAdminSecretDraft,
			settingsAdminSecretDraft,
			setSettingsAdminSecretDraft,
			settingsAdminSecretSession,
			onboardingDismissed,
			setOnboardingDismissed,
			onboardingDismissedAt,
			setOnboardingDismissedAt,
			onboardingStep,
			setOnboardingStep,
			onboardingDraftMode,
			setOnboardingDraftMode,
			onboardingGuideExpanded,
			setOnboardingGuideExpanded,
			dismissOnboarding,
			continueOnboardingInDraftMode,
			moveOnboardingTo,
			reopenOnboarding,
			openOnboardingGuide,
			showFullOnboardingGuide,
			onboardingFirstAppointmentIssues,
			onboardingDocumentReadinessIssues,
			onboardingBlockingIssues,
			onboardingTelegramRecommendations,
			onboardingReadyToFinish,
			onboardingDocumentsReady,
			onboardingStaffCreateGuidanceId,
			onboardingChairCreateGuidanceId,
			onboardingFinishGuidanceId,
			currentOnboardingIndex,
			previousOnboardingStep,
			nextOnboardingStep,
		}),
		[
			modalOrchestrator,
			accessUnlockRequired,
			setAccessUnlockRequired,
			accessUnlockMessage,
			setAccessUnlockMessage,
			clinicalAdminSecretDraft,
			setClinicalAdminSecretDraft,
			settingsAdminSecretDraft,
			setSettingsAdminSecretDraft,
			settingsAdminSecretSession,
			onboardingDismissed,
			setOnboardingDismissed,
			onboardingDismissedAt,
			setOnboardingDismissedAt,
			onboardingStep,
			setOnboardingStep,
			onboardingDraftMode,
			setOnboardingDraftMode,
			onboardingGuideExpanded,
			setOnboardingGuideExpanded,
			dismissOnboarding,
			continueOnboardingInDraftMode,
			moveOnboardingTo,
			reopenOnboarding,
			openOnboardingGuide,
			showFullOnboardingGuide,
			currentOnboardingIndex,
			previousOnboardingStep,
			nextOnboardingStep,
		],
	);
}
