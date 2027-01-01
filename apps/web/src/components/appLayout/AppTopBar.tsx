/**
 * AppTopBar — Главная шапка CRM и системные полосы состояния (Мандат 8b, <= 120 строк).
 * Декомпозирован в подмодули apps/web/src/components/appLayout/topBarModules/
 */

import React from "react";
import { WorkspaceTopbar } from "../../workspaceShell";
import { preloadWorkspaceView } from "../../workspacePreload";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { viewFromHash } from "../../utils/routeUtils";
import {
	TopBarContinuitySection,
	TopBarEmergencyBell,
	TopBarNotices,
} from "./topBarModules";
import { staffRoleLabels as defaultStaffRoleLabels } from "../../workspaceUiLabels";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { TopAmbientCallCapsule } from "../telephony/headerCapsule/TopAmbientCallCapsule";
import { useTranslation } from "../../i18n";
import type { AppTopBarProps } from "./types";

export const AppTopBar = React.memo(function AppTopBar(props: AppTopBarProps) {
	const { t } = useTranslation("nav");
	const {
		dashboard,
		defaultClinicNoticeHidden,
		setDefaultClinicNoticeHidden,
		reopenOnboarding,
		goToVisitDictation,
		setSelectedWorkspaceRole,
		selectedWorkspaceRole,
		roleFocusOrder,
		showAdministrationTopActions,
		showDoctorVisitShortcut,
		staffRoleLabels,
		handleLockSession,
		openDoctorShiftCockpit,
		setIsCbctDirectModalOpen,
		activeCitoAlerts,
		dismissCitoAlert,
		currentView,
	} = props;

	return (
		<>
			<TopBarNotices
				clinicName={dashboard?.clinicName}
				currentView={currentView}
				defaultClinicNoticeHidden={defaultClinicNoticeHidden}
				setDefaultClinicNoticeHidden={setDefaultClinicNoticeHidden}
				reopenOnboarding={reopenOnboarding}
				error={props.error}
				setError={props.setError}
				uiPreferencesSyncError={props.uiPreferencesSyncError}
				setUiPreferencesSyncError={props.setUiPreferencesSyncError}
				telegramHandoffNotice={props.telegramHandoffNotice}
				setTelegramHandoffNotice={props.setTelegramHandoffNotice}
			/>

			<WorkspaceTopbar
				clinicName={dashboard?.clinicName || t("common.clinicFallback")}
				onGoToDictation={goToVisitDictation ?? (() => {})}
				onGoToSchedule={() => {
					const isSchedule =
						currentView === "schedule" ||
						(typeof window !== "undefined" && viewFromHash(window.location.hash) === "schedule");
					if (isSchedule) {
						useModalOrchestratorStore.getState().openStudio({ kind: "quick_booking" });
					} else {
						navigateClinicHash({ view: "schedule", preserveParams: true });
					}
				}}
				onGoToVisit={() => {
					navigateClinicHash({ view: "visit", preserveParams: true });
				}}
				onReopenOnboarding={reopenOnboarding ?? (() => {})}
				onRoleChange={setSelectedWorkspaceRole ?? (() => {})}
				onViewIntent={preloadWorkspaceView}
				roleFocusOrder={roleFocusOrder ?? []}
				selectedWorkspaceRole={selectedWorkspaceRole ?? "doctor"}
				showAdministrationTopActions={showAdministrationTopActions ?? false}
				showDoctorVisitShortcut={showDoctorVisitShortcut ?? false}
				staffRoleLabels={
					staffRoleLabels && Object.keys(staffRoleLabels).length > 0
						? staffRoleLabels
						: defaultStaffRoleLabels
				}
				todayIso={dashboard?.todayIso || props.todayIso || ""}
				onLockSession={handleLockSession ?? (() => {})}
				onOpenDoctorShiftCockpit={
					openDoctorShiftCockpit ??
					(() => useModalOrchestratorStore.getState().open({ kind: "doctor_mobile_shift" }))
				}
				onOpenCbctDemo={() => {
					if (typeof setIsCbctDirectModalOpen === "function") {
						setIsCbctDirectModalOpen(true);
					} else {
						useModalOrchestratorStore.getState().open({ kind: "cbct_direct" });
					}
				}}
				currentView={currentView}
			/>

			<TopBarContinuitySection {...props} />
			<TopBarEmergencyBell
				activeCitoAlerts={activeCitoAlerts}
				dismissCitoAlert={dismissCitoAlert}
				showSosButton={false}
			/>
			<TopAmbientCallCapsule
				selectedWorkspaceRole={selectedWorkspaceRole}
				currentView={currentView}
			/>
		</>
	);
});
