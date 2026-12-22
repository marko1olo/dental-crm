import { useCallback, useMemo, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import type { Dashboard, StaffRole } from "@dental/shared";
import { useClinicShellStore } from "../../store/useClinicShellStore";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { useNavigationRouter } from "../domains/useNavigationRouter";
import type { AppView } from "../../utils/routeUtils";
import type { NavigationStateSlice } from "./types";

interface UseNavigationStateProps {
	dashboard?: Dashboard | null;
}

export function useNavigationState(props?: UseNavigationStateProps): NavigationStateSlice {
	const dashboard = props?.dashboard ?? null;
	const {
		currentView: requestedWorkspaceView,
		setCurrentView,
		settingsTab,
		setSettingsTab,
		selectedWorkspaceRole,
		setSelectedWorkspaceRole,
	} = useClinicShellStore(
		useShallow((s) => ({
			currentView: s.currentView,
			setCurrentView: s.setCurrentView,
			settingsTab: s.settingsTab,
			setSettingsTab: s.setSettingsTab,
			selectedWorkspaceRole: s.selectedWorkspaceRole,
			setSelectedWorkspaceRole: s.setSelectedWorkspaceRole,
		})),
	);

	const currentView = requestedWorkspaceView as AppView;

	const navigationRouter = useNavigationRouter({
		selectedWorkspaceRole,
		requestedWorkspaceView,
		setCurrentView,
		settingsTab,
		setSettingsTab,
	});
	const activeSettingsTabButtonRef = useRef<HTMLButtonElement | null>(null);

	const activeRolePolicy = useMemo(() => {
		return (
			dashboard?.clinicSettings?.roleAccessPolicies?.find(
				(policy) => policy.role === selectedWorkspaceRole,
			) ??
			dashboard?.clinicSettings?.roleAccessPolicies?.find(
				(policy) => policy.role === "doctor",
			) ??
			dashboard?.clinicSettings?.roleAccessPolicies?.[0]
		);
	}, [dashboard?.clinicSettings?.roleAccessPolicies, selectedWorkspaceRole]);

	const activeQueueRole: StaffRole =
		selectedWorkspaceRole === "owner" ? "manager" : selectedWorkspaceRole;

	const activeRoleQueue = useMemo(() => {
		return (
			dashboard?.shiftIntelligence?.roleQueues?.find(
				(queue) => queue.role === activeQueueRole,
			) ?? dashboard?.shiftIntelligence?.roleQueues?.[0]
		);
	}, [dashboard?.shiftIntelligence?.roleQueues, activeQueueRole]);

	const activeRoleWritableSections = useMemo(
		() => activeRolePolicy?.canWrite ?? [],
		[activeRolePolicy],
	);

	const activeRoleRestrictedSections = useMemo(
		() => activeRolePolicy?.restricted ?? [],
		[activeRolePolicy],
	);

	/**
	 * Роли, которые в клинике никто не занимает. Владелец соло-практики сам себе
	 * и врач, и администратор: если такие дела спрятать «не по его роли», он их
	 * не увидит вообще — сделать их некому. Поэтому владелец получает дела всех
	 * незанятых ролей вдобавок к своим.
	 */
	const uncoveredStaffRoles = useMemo(() => {
		const covered = new Set<string>(
			(dashboard?.clinicSettings?.staff ?? [])
				.filter((member) => member.active && member.role !== "owner")
				.map((member) => String(member.role)),
		);
		const requiredRoles: readonly string[] = ["doctor", "administrator", "assistant", "manager"];
		return requiredRoles.filter((role) => !covered.has(role));
	}, [dashboard?.clinicSettings?.staff]);

	const roleRecommendedActions = useMemo(() => {
		const isOwnerOrSysAdmin =
			selectedWorkspaceRole === "owner" || selectedWorkspaceRole === "admin";
		const roleMatches = (actionRole: string): boolean => {
			if (actionRole === selectedWorkspaceRole) return true;
			if (selectedWorkspaceRole === "head_doctor" && actionRole === "doctor") return true;
			if (
				(selectedWorkspaceRole === "senior_admin" || selectedWorkspaceRole === "registrar") &&
				actionRole === "administrator"
			) {
				return true;
			}
			if (selectedWorkspaceRole === "senior_nurse" && actionRole === "assistant") return true;
			if (
				isOwnerOrSysAdmin &&
				(actionRole === "manager" || uncoveredStaffRoles.includes(actionRole))
			) {
				return true;
			}
			return false;
		};
		return (dashboard?.recommendedActions ?? []).filter((action) => {
			if (!roleMatches(action.role)) return false;
			if (action.section === "settings" && !isOwnerOrSysAdmin) return false;
			return true;
		});
	}, [dashboard?.recommendedActions, selectedWorkspaceRole, uncoveredStaffRoles]);

	const visibleRecommendedActions = useMemo(() => {
		return roleRecommendedActions.slice(0, 4);
	}, [roleRecommendedActions]);

	const roleScheduleSuggestions = useMemo(() => {
		return (dashboard?.scheduleSuggestions ?? []).filter(
			(suggestion) =>
				suggestion.ownerRole === selectedWorkspaceRole ||
				(selectedWorkspaceRole === "owner" && suggestion.ownerRole === "manager") ||
				(selectedWorkspaceRole === "head_doctor" && suggestion.ownerRole === "doctor") ||
				((selectedWorkspaceRole === "senior_admin" || selectedWorkspaceRole === "registrar") &&
					suggestion.ownerRole === "administrator"),
		);
	}, [dashboard?.scheduleSuggestions, selectedWorkspaceRole]);

	const visibleScheduleSuggestions = useMemo(() => {
		return roleScheduleSuggestions.slice(0, 3);
	}, [roleScheduleSuggestions]);

	const showAdministrationTopActions =
		currentView === "settings" ||
		selectedWorkspaceRole === "administrator" ||
		selectedWorkspaceRole === "manager" ||
		selectedWorkspaceRole === "owner";

	const showDoctorVisitShortcut =
		selectedWorkspaceRole === "doctor" && currentView !== "visit";

	const isDoctorShiftCockpitOpen = useModalOrchestratorStore(
		(s) => s.active?.kind === "doctor_mobile_shift",
	);

	const openDoctorShiftCockpit = useCallback(() => {
		useModalOrchestratorStore.getState().open({ kind: "doctor_mobile_shift" });
	}, []);

	const closeDoctorShiftCockpit = useCallback(() => {
		if (useModalOrchestratorStore.getState().active?.kind === "doctor_mobile_shift") {
			useModalOrchestratorStore.getState().close();
		}
	}, []);

	const toggleDoctorShiftCockpit = useCallback(() => {
		const store = useModalOrchestratorStore.getState();
		if (store.active?.kind === "doctor_mobile_shift") {
			store.close();
		} else {
			store.open({ kind: "doctor_mobile_shift" });
		}
	}, []);

	return useMemo(
		() => ({
			currentView,
			setCurrentView,
			settingsTab,
			setSettingsTab,
			selectedWorkspaceRole,
			setSelectedWorkspaceRole,
			activeSettingsTabButtonRef,
			showAdministrationTopActions,
			showDoctorVisitShortcut,
			isDoctorShiftCockpitOpen,
			openDoctorShiftCockpit,
			closeDoctorShiftCockpit,
			toggleDoctorShiftCockpit,
			activeRolePolicy,
			activeRoleQueue,
			activeRoleWritableSections,
			activeRoleRestrictedSections,
			uncoveredStaffRoles,
			roleRecommendedActions,
			visibleRecommendedActions,
			roleScheduleSuggestions,
			visibleScheduleSuggestions,
			navigationRouter,
		}),
		[
			currentView,
			setCurrentView,
			settingsTab,
			setSettingsTab,
			selectedWorkspaceRole,
			setSelectedWorkspaceRole,
			showAdministrationTopActions,
			showDoctorVisitShortcut,
			isDoctorShiftCockpitOpen,
			openDoctorShiftCockpit,
			closeDoctorShiftCockpit,
			toggleDoctorShiftCockpit,
			activeRolePolicy,
			activeRoleQueue,
			activeRoleWritableSections,
			activeRoleRestrictedSections,
			uncoveredStaffRoles,
			roleRecommendedActions,
			visibleRecommendedActions,
			roleScheduleSuggestions,
			visibleScheduleSuggestions,
			navigationRouter,
		],
	);
}
