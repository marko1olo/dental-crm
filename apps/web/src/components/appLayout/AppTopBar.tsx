/**
 * AppTopBar — Главная шапка CRM и системные полосы состояния (Мандат 8b, <= 120 строк).
 * Декомпозирован в подмодули apps/web/src/components/appLayout/topBarModules/
 */

import React from "react";
import type { StaffRole } from "@dental/shared";
import { WorkspaceTopbar } from "../../workspaceShell";
import { preloadWorkspaceView } from "../../workspacePreload";
import {
	TopBarContinuitySection,
	TopBarEmergencyBell,
	TopBarNotices,
} from "./topBarModules";
import { staffRoleLabels as defaultStaffRoleLabels } from "../../workspaceUiLabels";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { TopAmbientCallCapsule } from "../telephony/headerCapsule/TopAmbientCallCapsule";
import type { AppTopBarProps } from "./types";

export function AppTopBar(props: AppTopBarProps) {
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

			<div className="w-full min-w-0 flex items-center bg-[var(--paper)] border-b border-[var(--line)]">
				<div className="flex-1 min-w-0">
					<WorkspaceTopbar
						clinicName={dashboard?.clinicName || "Стоматология"}
						onGoToDictation={goToVisitDictation ?? (() => {})}
						onGoToSchedule={() => {
							if (typeof window !== "undefined") {
								const isSchedule = window.location.hash === "#schedule" || window.location.hash === "schedule";
								if (isSchedule) {
									useModalOrchestratorStore.getState().openStudio({ kind: "quick_booking" });
								} else {
									window.location.hash = "schedule";
								}
							}
						}}
						onGoToVisit={() => {
							if (typeof window !== "undefined") window.location.hash = "visit";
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
								? (staffRoleLabels as Record<StaffRole, string>)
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
				</div>
				<div className="hidden md:flex items-center gap-1.5 pr-2 shrink-0">
					<TopBarContinuitySection {...props} />
					<TopBarEmergencyBell
						activeCitoAlerts={activeCitoAlerts}
						dismissCitoAlert={dismissCitoAlert}
						showSosButton={false}
					/>
				</div>
			</div>
			<TopAmbientCallCapsule
				selectedWorkspaceRole={selectedWorkspaceRole}
				currentView={currentView}
			/>
		</>
	);
}
