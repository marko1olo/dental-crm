/**
 * AppTopBar — Главная шапка CRM и системные полосы состояния (Мандат 8b, <= 120 строк).
 * Декомпозирован в подмодули apps/web/src/components/appLayout/topBarModules/
 */

import React from "react";
import type { StaffRole } from "@dental/shared";
import { Volume2, VolumeX } from "lucide-react";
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
import { useAudioFeedback } from "../../hooks/useAudioFeedback";
import { DenteButton } from "../ui/DenteButton";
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

	const { isEnabled: isSoundEnabled, toggleEnabled: toggleSoundEnabled } =
		useAudioFeedback();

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
				rightUtilitySlot={
					<DenteButton
						variant="ghost"
						size="sm"
						className="w-8 h-8 min-h-[32px] px-0"
						onClick={toggleSoundEnabled}
						aria-pressed={!isSoundEnabled}
						aria-label={
							isSoundEnabled
								? t("nav.topbarSoundMute")
								: t("nav.topbarSoundUnmute")
						}
						title={
							isSoundEnabled
								? t("nav.topbarSoundOnTitle")
								: t("nav.topbarSoundOffTitle")
						}
						data-testid="topbar-sound-mute-btn"
						leftIcon={isSoundEnabled ? <Volume2 /> : <VolumeX />}
					/>
				}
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
