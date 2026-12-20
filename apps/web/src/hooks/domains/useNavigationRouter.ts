import type { StaffRole } from "@dental/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { getErrorStatus } from "../../lib/apiResponseHandler";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicDomainInvalidation,
	useClinicMutation,
} from "../../lib/query/index";
import { settingsTabFromHash } from "../../AppHelpers";
import { navigateClinicHash, subscribeClinicHashRoute } from "../../router/hashRouteBus";
import { showToast } from "../../components/GlobalToast";
import { resolveClinicMode } from "../../lib/clinicCapabilities";
import { actionFailureToast } from "../../lib/panelStateText";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import {
	type AppView,
	getFallbackAppView,
	getFilteredAppViews,
} from "../../utils/routeUtils";
import { motionSafeScrollIntoView } from "../../motionPreference";

export interface NavigationRouterOptions {
	selectedWorkspaceRole?: StaffRole;
	requestedWorkspaceView?: AppView;
	setCurrentView?: (view: AppView | ((prev: AppView) => AppView)) => void;
	settingsTab?: string;
	setSettingsTab?: (tab: string | ((prev: string) => string)) => void;
	setError?: (error: string | null) => void;
	auth?: {
		denteClinicalMutationHeaders: (
			extra?: Record<string, string>,
			adminSecretOverride?: string,
		) => Record<string, string>;
	};
	setSelectedPatientId?: (id: string | null) => void;
	loadDashboard?: () => Promise<void>;
	scrollToVisitArea?: (selector: string) => void;
}

export function useNavigationRouter(options: NavigationRouterOptions = {}) {
	const {
		selectedWorkspaceRole = "doctor",
		requestedWorkspaceView = "schedule",
		setCurrentView = () => {},
		settingsTab = "profile",
		setSettingsTab = () => {},
		setError = () => {},
		auth = { denteClinicalMutationHeaders: () => ({}) },
		setSelectedPatientId = () => {},
		scrollToVisitArea,
	} = options;
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
	const quickConsultResponseSchema = z
		.object({
			patientId: z.string(),
			appointmentId: z.string().optional(),
		})
		.passthrough();
	const quickConsultMutation = useClinicMutation<void, z.infer<typeof quickConsultResponseSchema>>({
		endpoint: "/api/visits/quick",
		method: "POST",
		responseSchema: quickConsultResponseSchema,
		invalidates: () => [
			clinicQueryKeys.visit.all(activeOrgId),
			clinicQueryKeys.schedule.all(activeOrgId),
			clinicQueryKeys.patients.all(activeOrgId),
		],
		offlinePolicy: "online_only_with_retry_toast",
		headers: auth.denteClinicalMutationHeaders({ "Content-Type": "application/json" }),
	});
	const activeSettingsTabButtonRef = useRef<HTMLButtonElement | null>(null);
	const [isQuickConsultLoading, setIsQuickConsultLoading] = useState(false);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const dashboardClinicMode = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.mode,
	);
	const dashboardLoaded = useAppStore((s) => Boolean(s.dashboard));
	const effectiveClinicMode = resolveClinicMode(
		storeClinicMode ?? dashboardClinicMode,
	);
	const isClinicModeKnown = effectiveClinicMode !== null || dashboardLoaded;

	const allowedWorkspaceViews = useMemo(
		() => getFilteredAppViews(selectedWorkspaceRole, { clinicMode: effectiveClinicMode }),
		[selectedWorkspaceRole, effectiveClinicMode],
	);

	const currentView: AppView = allowedWorkspaceViews.includes(
		requestedWorkspaceView,
	)
		? requestedWorkspaceView
		: getFallbackAppView(selectedWorkspaceRole, { clinicMode: effectiveClinicMode });

	useEffect(() => {
		return subscribeClinicHashRoute(
			({ appView, hash }) => {
				setCurrentView(appView);
				if (appView === "settings") {
					setSettingsTab(settingsTabFromHash(hash));
				}
			},
			{ immediate: true },
		);
	}, [setSettingsTab, setCurrentView]);

	useEffect(() => {
		if (!isClinicModeKnown) return;
		if (requestedWorkspaceView === currentView) return;
		setCurrentView(currentView);
		navigateClinicHash({ view: currentView, preserveParams: true });
	}, [isClinicModeKnown, requestedWorkspaceView, currentView, setCurrentView]);

	const handleQuickConsult = useCallback(async () => {
		if (isQuickConsultLoading) return;
		setIsQuickConsultLoading(true);
		try {
			const outcome = await quickConsultMutation.mutateAsync();
			if (outcome.status !== "synced") {
				return;
			}
			setSelectedPatientId(outcome.data.patientId);
			await invalidateDomains(["visit", "schedule", "patients"]);
			navigateClinicHash({ view: "visit", patientId: outcome.data.patientId });
		} catch (err: unknown) {
			const status = getErrorStatus(err);
			if (status !== null) {
				showToast(actionFailureToast("Быстрый приём не создан", status), "error");
			}
			const message =
				err instanceof Error ? err.message : "Ошибка сети";
			setError(`Быстрый приём: ${message}`);
		} finally {
			setIsQuickConsultLoading(false);
		}
	}, [
		quickConsultMutation,
		invalidateDomains,
		isQuickConsultLoading,
		setError,
		setSelectedPatientId,
	]);

	const goToVisitDictation = useCallback(() => {
		navigateClinicHash({ view: "visit", preserveParams: true });
		const openDictation = () => {
			if (scrollToVisitArea) {
				scrollToVisitArea(".dictation-box");
			} else {
				const el = document.querySelector(".dictation-box");
				motionSafeScrollIntoView(el, { block: "start" });
			}
			document
				.querySelector<HTMLTextAreaElement>(".dictation-box textarea")
				?.focus({ preventScroll: true });
		};
		window.setTimeout(openDictation, 0);
		window.setTimeout(openDictation, 120);
	}, [scrollToVisitArea]);

	const navigateTo = useCallback(
		(view: AppView, tab?: string) => {
			setCurrentView(view);
			if (tab && view === "settings") {
				setSettingsTab(tab);
			}
			navigateClinicHash({
				view,
				subTab: tab,
				preserveParams: true,
			});
		},
		[setCurrentView, setSettingsTab],
	);

	return {
		allowedWorkspaceViews,
		currentView,
		settingsTab,
		setSettingsTab,
		activeSettingsTabButtonRef,
		isQuickConsultLoading,
		handleQuickConsult,
		goToVisitDictation,
		navigateTo,
	};
}
