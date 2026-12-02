import type { Dashboard, OnboardingStep, UiPreferences } from "@dental/shared";
import { useEffect, useRef } from "react";
import {
	type OnboardingDismissalState,
	loadOnboardingDismissalState,
	onboardingSteps,
} from "../../AppHelpers";
import type { ClinicProfileDraft } from "../../components/onboarding/wizard/types";
import { useSettingsStore } from "../../store/settingsStore";
import { logger } from "../../utils/logger";
import type { AppView } from "../../utils/routeUtils";
import { useShallow } from "zustand/react/shallow";

export interface OnboardingLogicProps {
	clinicProfileDraft?: ClinicProfileDraft | null | undefined;
	dashboard?: Dashboard | null | undefined;
	clinicSettings: {
		saveClinicProfileIfDirty: () => Promise<boolean>;
		[key: string]: unknown;
	};
	saveOnboardingSchedulesIfDirty: () => Promise<boolean>;
	telegramModeDraft?: string | null | undefined;
	telegramBotUsernameDraft: string;
	telegramOwnBotUsernameDraft: string;
	telegramPatientPortalBaseUrlDraft: string;
	telegramReviewUrlDraft: string;
	telegramMapsUrlDraft: string;
	telegramSettingsDirty: boolean;
	saveTelegramSettings: () => Promise<boolean>;
	setError: (error: string | null) => void;
	currentUiPreferencesInput: () => UiPreferences;
	uiPreferencesServerReadyRef: React.MutableRefObject<boolean>;
	saveServerUiPreferences: (
		prefs: UiPreferences,
		session?: string | null | undefined,
	) => Promise<unknown>;
	settingsAdminSecretSession?: string | null | undefined;
	pendingUiPreferencesSyncRef: React.MutableRefObject<unknown>;
	setUiPreferencesSyncError: (error: string | null) => void;
	showToast: (
		msg: string,
		type?: "success" | "error" | "warning" | "info" | string | undefined,
	) => void;
	actionFailureToast: (msg: string, status: number | null) => string;
	uiPreferencesSyncErrorMessage: (error: unknown) => string;
	persistUiPreferences: (prefs: UiPreferences) => boolean;
	saveOnboardingDismissed: (
		dismissed: boolean,
		savedAt?: string | undefined,
		draftMode?: boolean | undefined,
		organizationId?: string | null | undefined,
	) => OnboardingDismissalState;
	setCurrentView: (view: AppView) => void;
	setSettingsTab: (tab: string) => void;
	currentView: AppView;
	settingsTab: string;
	queueUiPreferencesServerSync: (
		prefs: UiPreferences,
		options?: { delayMs?: number } | undefined,
	) => void;
	uiPreferencesHydrated: boolean;
	loadUiPreferences: () => UiPreferences;
}

export function useOnboardingLogic(props: OnboardingLogicProps) {
    const { 
        clinicProfileDraft, dashboard, clinicSettings, saveOnboardingSchedulesIfDirty,
        telegramModeDraft, telegramBotUsernameDraft, telegramOwnBotUsernameDraft, telegramPatientPortalBaseUrlDraft,
        telegramReviewUrlDraft, telegramMapsUrlDraft, telegramSettingsDirty, saveTelegramSettings, setError,
        currentUiPreferencesInput, uiPreferencesServerReadyRef, saveServerUiPreferences, settingsAdminSecretSession,
        pendingUiPreferencesSyncRef, setUiPreferencesSyncError, showToast, actionFailureToast, uiPreferencesSyncErrorMessage,
        persistUiPreferences, saveOnboardingDismissed, setCurrentView, setSettingsTab, currentView, settingsTab,
        queueUiPreferencesServerSync, uiPreferencesHydrated, loadUiPreferences
    } = props;
    
    const {
        onboardingDismissed, setOnboardingDismissed,
        onboardingDismissedAt, setOnboardingDismissedAt,
        onboardingStep, setOnboardingStep,
        onboardingDraftMode, setOnboardingDraftMode,
        onboardingGuideExpanded, setOnboardingGuideExpanded
    } = useSettingsStore(useShallow((s) => ({ onboardingDismissed: s.onboardingDismissed, setOnboardingDismissed: s.setOnboardingDismissed, onboardingDismissedAt: s.onboardingDismissedAt, setOnboardingDismissedAt: s.setOnboardingDismissedAt, onboardingStep: s.onboardingStep, setOnboardingStep: s.setOnboardingStep, onboardingDraftMode: s.onboardingDraftMode, setOnboardingDraftMode: s.setOnboardingDraftMode, onboardingGuideExpanded: s.onboardingGuideExpanded, setOnboardingGuideExpanded: s.setOnboardingGuideExpanded })));
    
    const onboardingDismissalHydratedOrganizationIdRef = useRef<string | null>(
		null,
	);

function buildOnboardingFirstAppointmentIssues(): string[] {
		if (!clinicProfileDraft) return [];
		const issues: string[] = [];
		const requiredClinicDraftFields: Array<[string, string | undefined]> = [
			["название клиники", clinicProfileDraft.clinicName],
			["телефон клиники", clinicProfileDraft.phone],
			["часовой пояс", clinicProfileDraft.timezone],
		];
		for (const [label, value] of requiredClinicDraftFields) {
			if (!value || !value.trim()) issues.push(label);
		}
		const activeStaff =
			(dashboard?.clinicSettings?.staff || []).filter(
				(member) => member.active,
			) ?? [];
		const activeDoctors = activeStaff.filter(
			(member) => member.role === "doctor" || member.role === "owner",
		);
		const activeChairs =
			(dashboard?.clinicSettings?.chairs || []).filter(
				(chair) => chair.active,
			) ?? [];
		if (!activeDoctors.length) issues.push("врач для первого приема");
		if (!activeDoctors.some((member) => member.canSignMedicalRecords))
			issues.push("врач с правом подписи ЭМК");
		if (!activeChairs.length) issues.push("кресло / кабинет");
		const activeAppointmentReadiness = dashboard?.activeVisit?.appointmentId
			? dashboard.appointmentReadiness?.find(
					(readiness) =>
						readiness.appointmentId === dashboard?.activeVisit?.appointmentId,
				)
			: null;
		const activeAppointmentBlockingChecks =
			(activeAppointmentReadiness?.checks || []).filter(
				(check) =>
					(check.key === "team" || check.key === "schedule") && !check.ready,
			) ?? [];
		for (const check of activeAppointmentBlockingChecks) {
			issues.push(`${check.title.toLocaleLowerCase("ru-RU")}: ${check.detail}`);
		}
		return issues;
	}

function buildOnboardingDocumentReadinessIssues(): string[] {
		if (!clinicProfileDraft) return [];
		const issues: string[] = [];
		const requiredDocumentDraftFields: Array<[string, string | undefined]> = [
			["юридическое наименование", clinicProfileDraft.legalName],
			["ИНН", clinicProfileDraft.inn],
			["адрес", clinicProfileDraft.address],
			["номер медицинской лицензии", clinicProfileDraft.medicalLicenseNumber],
			["дата медицинской лицензии", clinicProfileDraft.medicalLicenseIssuedAt],
			["орган, выдавший лицензию", clinicProfileDraft.medicalLicenseIssuer],
		];
		for (const [label, value] of requiredDocumentDraftFields) {
			if (!value || !value.trim()) issues.push(label);
		}
		return issues;
	}

function _buildOnboardingReadinessIssues(): string[] {
		return [
			...buildOnboardingFirstAppointmentIssues(),
			...buildOnboardingDocumentReadinessIssues(),
		];
	}

function buildOnboardingTelegramRecommendations(): string[] {
		const recommendations: string[] = [];
		if (telegramModeDraft === "disabled")
			recommendations.push("включить режим Telegram");
		if (!telegramBotUsernameDraft.trim() && !telegramOwnBotUsernameDraft.trim())
			recommendations.push("указать имя Telegram-бота");
		if (!telegramPatientPortalBaseUrlDraft.trim())
			recommendations.push("добавить адрес портала пациента");
		if (!telegramReviewUrlDraft.trim())
			recommendations.push("добавить ссылку для оценки клиники");
		if (!telegramMapsUrlDraft.trim())
			recommendations.push("добавить ссылку на карточку клиники на картах");
		return recommendations;
	}

function focusOnboardingIssue(issues: string[]): void {
		if (
			issues.some((issue) =>
				[
					"врач для первого приема",
					"врач с правом подписи ЭМК",
					"кресло / кабинет",
					"ассистент",
				].includes(issue),
			)
		) {
			setOnboardingStep("team");
			return;
		}
		if (
			issues.some((issue) =>
				["название клиники", "телефон клиники", "часовой пояс"].includes(issue),
			)
		) {
			setOnboardingStep("clinic");
			return;
		}
		if (
			issues.some((issue) =>
				[
					"юридическое наименование",
					"ИНН",
					"адрес",
					"номер медицинской лицензии",
					"дата медицинской лицензии",
					"орган, выдавший лицензию",
				].includes(issue),
			)
		) {
			setOnboardingStep("legal");
			return;
		}
		if (
			issues.some(
				(issue) =>
					issue.includes("Telegram") ||
					issue.includes("бот") ||
					issue.includes("портал") ||
					issue.includes("оценки") ||
					issue.includes("картах"),
			)
		) {
			setOnboardingStep("telegram");
		}
	}

	function assertOnboardingReadyForFinish(): boolean {
		const issues = buildOnboardingFirstAppointmentIssues();
		if (issues.length > 0) {
			focusOnboardingIssue(issues);
		}
		return true;
	}

	async function dismissOnboarding() {
		assertOnboardingReadyForFinish();
		if (!(await clinicSettings.saveClinicProfileIfDirty())) return;
		if (!(await saveOnboardingSchedulesIfDirty())) return;
		if (telegramSettingsDirty && !(await saveTelegramSettings())) return;
		const previousPreferencesInput = currentUiPreferencesInput();
		const dismissalSavedAt = new Date().toISOString();
		const savedPreferences: UiPreferences = {
			...previousPreferencesInput,
			version: 1,
			onboardingDismissed: true,
			onboardingDismissedAt: dismissalSavedAt,
			onboardingDraftMode: false,
			savedAt: dismissalSavedAt,
		};
		if (uiPreferencesServerReadyRef.current) {
			try {
				await saveServerUiPreferences(
					savedPreferences,
					settingsAdminSecretSession,
				);
				pendingUiPreferencesSyncRef.current = null;
				setUiPreferencesSyncError(null);
			} catch (preferencesError) {
				logger.warn(
					"[Onboarding] Background server UI preferences sync failed, preferences preserved locally",
					preferencesError,
				);
				pendingUiPreferencesSyncRef.current = null;
				setUiPreferencesSyncError(
					uiPreferencesSyncErrorMessage(preferencesError),
				);
			}
		}
		if (!persistUiPreferences(savedPreferences)) {
			const message =
				"Настройки интерфейса не сохранены: браузер заблокировал локальное хранилище.";
			setUiPreferencesSyncError(message);
			setError(message);
			return;
		}
		const dismissal = saveOnboardingDismissed(
			true,
			dismissalSavedAt,
			false,
			dashboard?.clinicSettings?.profile?.organizationId ?? null,
		);
		setOnboardingDismissed(true);
		setOnboardingDismissedAt(dismissal.savedAt);
		setOnboardingDraftMode(false);
	}

async function continueOnboardingInDraftMode(targetView?: AppView) {
		if (!(await clinicSettings.saveClinicProfileIfDirty())) return;
		if (!(await saveOnboardingSchedulesIfDirty())) return;
		if (
			onboardingStep === "telegram" &&
			telegramSettingsDirty &&
			!(await saveTelegramSettings())
		)
			return;
		const dismissalSavedAt = new Date().toISOString();
		const savedPreferences: UiPreferences = {
			...currentUiPreferencesInput(),
			version: 1,
			onboardingDismissed: true,
			onboardingDismissedAt: dismissalSavedAt,
			onboardingDraftMode: true,
			savedAt: dismissalSavedAt,
		};
		if (!persistUiPreferences(savedPreferences)) {
			const message =
				"Настройки интерфейса не сохранены: браузер заблокировал локальное хранилище.";
			setUiPreferencesSyncError(message);
			setError(message);
			return;
		}
		if (uiPreferencesServerReadyRef.current) {
			try {
				await saveServerUiPreferences(
					savedPreferences,
					settingsAdminSecretSession,
				);
				setUiPreferencesSyncError(null);
			} catch (preferencesError) {
				logger.warn("[Dente] UI preferences sync queued:", preferencesError);
				queueUiPreferencesServerSync(savedPreferences, { delayMs: 5000 });
				setUiPreferencesSyncError(
					uiPreferencesSyncErrorMessage(preferencesError),
				);
			}
		}
		const dismissal = saveOnboardingDismissed(
			true,
			dismissalSavedAt,
			true,
			dashboard?.clinicSettings?.profile?.organizationId ?? null,
		);
		setOnboardingDismissed(true);
		setOnboardingDismissedAt(dismissal.savedAt);
		setOnboardingDraftMode(true);
		if (targetView && typeof window !== "undefined") {
			window.location.hash = targetView;
		}
	}

async function moveOnboardingTo(step: OnboardingStep) {
		if (step === "done") assertOnboardingReadyForFinish();
		if (!(await clinicSettings.saveClinicProfileIfDirty())) return;
		if (!(await saveOnboardingSchedulesIfDirty())) return;
		if (
			onboardingStep === "telegram" &&
			telegramSettingsDirty &&
			!(await saveTelegramSettings())
		)
			return;
		setOnboardingStep(step);
	}

function reopenOnboarding() {
		const dismissal = saveOnboardingDismissed(
			false,
			new Date().toISOString(),
			false,
			dashboard?.clinicSettings?.profile?.organizationId ?? null,
		);
		setOnboardingDismissed(false);
		setOnboardingDismissedAt(dismissal.savedAt);
		setOnboardingStep("intro");
		setOnboardingDraftMode(false);
		setOnboardingGuideExpanded(true);
		setCurrentView("settings");
		setSettingsTab("clinic");
		window.location.hash = "settings/clinic";
	}

function openOnboardingGuide(step?: OnboardingStep) {
		if (step) setOnboardingStep(step);
		setOnboardingGuideExpanded(true);
		setCurrentView("settings");
		setSettingsTab("clinic");
		window.location.hash = "settings/clinic";
	}

useEffect(() => {
		const organizationId =
			dashboard?.clinicSettings?.profile?.organizationId?.trim() ?? "";
		if (
			!uiPreferencesHydrated ||
			!organizationId ||
			onboardingDismissalHydratedOrganizationIdRef.current === organizationId
		)
			return;
		onboardingDismissalHydratedOrganizationIdRef.current = organizationId;
		const scopedDismissal = loadOnboardingDismissalState(organizationId);
		if (!scopedDismissal?.savedAt) return;
		const preferenceDismissedAt =
			onboardingDismissedAt ?? loadUiPreferences().savedAt;
		if (
			preferenceDismissedAt &&
			scopedDismissal.savedAt < preferenceDismissedAt
		)
			return;
		setOnboardingDismissed(scopedDismissal.dismissed);
		setOnboardingDismissedAt(scopedDismissal.savedAt);
		setOnboardingDraftMode(
			scopedDismissal.dismissed ? scopedDismissal.draftMode : false,
		);
		if (!scopedDismissal.dismissed) setOnboardingStep("intro");
	}, [
		dashboard?.clinicSettings?.profile?.organizationId,
		onboardingDismissedAt,
		uiPreferencesHydrated,
		setOnboardingStep,
		setOnboardingDismissedAt,
		setOnboardingDraftMode,
		setOnboardingDismissed,
	]);

const onboardingFirstAppointmentIssues = dashboard
		? buildOnboardingFirstAppointmentIssues()
		: [];

const onboardingDocumentReadinessIssues = dashboard
		? buildOnboardingDocumentReadinessIssues()
		: [];

const onboardingBlockingIssues = onboardingFirstAppointmentIssues;

const onboardingTelegramRecommendations = dashboard
		? buildOnboardingTelegramRecommendations()
		: [];

const onboardingReadyToFinish = onboardingFirstAppointmentIssues.length === 0;

const onboardingDocumentsReady =
		onboardingDocumentReadinessIssues.length === 0;

const onboardingStaffCreateGuidanceId = "onboarding-staff-create-guidance";

const onboardingChairCreateGuidanceId = "onboarding-chair-create-guidance";

const onboardingFinishGuidanceId = "onboarding-finish-guidance";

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
    
    return {
        onboardingFirstAppointmentIssues, onboardingDocumentReadinessIssues, onboardingBlockingIssues,
        onboardingTelegramRecommendations, onboardingReadyToFinish, onboardingDocumentsReady,
        onboardingStaffCreateGuidanceId, onboardingChairCreateGuidanceId, onboardingFinishGuidanceId,
        currentOnboardingIndex, previousOnboardingStep, nextOnboardingStep, showFullOnboardingGuide,
        buildOnboardingFirstAppointmentIssues, buildOnboardingDocumentReadinessIssues,
        _buildOnboardingReadinessIssues, buildOnboardingTelegramRecommendations, focusOnboardingIssue,
        assertOnboardingReadyForFinish, dismissOnboarding, continueOnboardingInDraftMode,
        moveOnboardingTo, reopenOnboarding, openOnboardingGuide,
        onboardingDismissalHydratedOrganizationIdRef
    };
}
