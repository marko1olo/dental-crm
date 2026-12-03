/**
 * @file apps/web/src/views/settingsView/index.tsx
 * @description Master Coordinator facade for SettingsView configuration hub (Wave S3-A).
 * Mandates 8b, 8e: Thin facade <= 80 lines.
 */

import React from "react";
import { useShallow } from "zustand/react/shallow";
import "../../styles/modules/settings.css";
import "../../styles/modules/mobile-settings.css";
import { settingsTabs } from "../../AppConstants";
import { buildSettingsProps } from "../../components/settings/settingsPropsBuilder";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { SettingsWorkspaceShell } from "../../features/settings-onboarding/shell/SettingsWorkspaceShell.js";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { useSettingsStore } from "../../store/settingsStore";
import { useSettingsDerivations } from "../../useSettingsDerivations";
import type { SettingsTabItem, SettingsViewProps } from "./types.js";
import { buildSettingsViewLogicBag } from "./useSettingsViewLogic.js";

export function SettingsView({ activeStaffUser }: SettingsViewProps) {
	const appLogic = useAppLogicContext();
	const selectedSettingsState = useSettingsStore(
		useShallow((s) => ({
			clinicMode: s.clinicMode,
			telegramChatLinks: s.telegramChatLinks,
			telegramLinkCodes: s.telegramLinkCodes,
			telegramOutbox: s.telegramOutbox,
			telegramEnabledFeaturesDraft: s.telegramEnabledFeaturesDraft,
			telegramPostVisitCheckupDelayDrafts: s.telegramPostVisitCheckupDelayDrafts,
		})),
	);
	const derivations = useSettingsDerivations();
	const logic = buildSettingsViewLogicBag(appLogic);
	const settingsProps = buildSettingsProps(
		logic,
		selectedSettingsState,
		derivations,
		activeStaffUser,
	);
	const flags = useWorkspaceProfile();

	let typedSettingsTabs: SettingsTabItem[] = [...settingsTabs];
	if (!flags.hasMarketingModule) typedSettingsTabs = typedSettingsTabs.filter((t) => t.id !== "marketing");
	if (!flags.hasAnalyticsModule) typedSettingsTabs = typedSettingsTabs.filter((t) => t.id !== "reporting");
	if (!flags.hasBpmWorkflows) typedSettingsTabs = typedSettingsTabs.filter((t) => t.id !== "bpmn");
	if (!flags.hasClinicalRules) typedSettingsTabs = typedSettingsTabs.filter((t) => t.id !== "rules");
	if (!flags.hasInsuranceCoPay) typedSettingsTabs = typedSettingsTabs.filter((t) => t.id !== "insurance");

	const orgId =
		typeof settingsProps.organizationId === "string"
			? settingsProps.organizationId
			: null;

	return (
		<SettingsWorkspaceShell
			activeStaffUser={activeStaffUser}
			settingsProps={settingsProps}
			logic={logic}
			flags={flags}
			reopenOnboarding={appLogic.reopenOnboarding}
			organizationId={orgId}
		/>
	);
}

export default SettingsView;
export * from "./types.js";
export { SettingsClinicGeneralTab } from "./SettingsClinicGeneralTab.js";
export { SettingsTabRenderer } from "./settingsTabRenderer.js";
