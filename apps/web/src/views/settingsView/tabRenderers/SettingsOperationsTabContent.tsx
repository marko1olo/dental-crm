/**
 * @file apps/web/src/views/settingsView/tabRenderers/SettingsOperationsTabContent.tsx
 * @description Tab content renderer for integrations, AI, modules, analytics and audit.
 */

import React from "react";
import { YandexCalendarSyncsWidget } from "../../../components/integrations/YandexCalendarSyncsWidget";
import { MigrationWizard } from "../../../components/settings/MigrationWizard";
import { OfflineBackupVaultPanel } from "../../../components/settings/OfflineBackupVaultPanel";
import { SettingsBpmnTab } from "../../../components/settings/SettingsBpmnTab";
import { SettingsMarketingTab } from "../../../components/settings/SettingsMarketingTab";
import { SettingsModulesTab } from "../../../components/settings/SettingsModulesTab";
import { SettingsReportingTab } from "../../../components/settings/SettingsReportingTab";
import { SettingsSourcesTab } from "../../../components/settings/SettingsSourcesTab";
import { MedflexSettingsTab } from "../../../components/settings/integrations/MedflexSettingsTab";
import { AiAndVoiceSection } from "../../../features/settings-onboarding/sections/ai";
import { DataBackupAuditSection } from "../../../features/settings-onboarding/sections/data";

import type { SettingsViewFeatureFlags } from "../types.js";

export interface SettingsOperationsTabContentProps {
	settingsTab: string;
	settingsProps: Record<string, unknown>;
	flags: SettingsViewFeatureFlags;
}

export const SettingsOperationsTabContent: React.FC<SettingsOperationsTabContentProps> = ({
	settingsTab,
	settingsProps,
	flags,
}) => {
	if (settingsTab === "sources") return <SettingsSourcesTab />;
	if (settingsTab === "medflex" || settingsTab === "prodoctorov") return <MedflexSettingsTab />;
	if (settingsTab === "ai") {
		return <AiAndVoiceSection resolvedSubTab="assistant" renderRegistryList={() => null} />;
	}

	if (settingsTab === "modules") {
		return (
			<div className="space-y-6">
				<SettingsModulesTab />
				<YandexCalendarSyncsWidget />
				<MedflexSettingsTab />
			</div>
		);
	}

	if (settingsTab === "marketing" && flags.hasMarketingModule) return <SettingsMarketingTab />;
	if (settingsTab === "bpmn" && flags.hasBpmWorkflows) return <SettingsBpmnTab />;
	if (settingsTab === "reporting" && flags.hasAnalyticsModule) return <SettingsReportingTab />;

	if (settingsTab === "imports") {
		const orgId = typeof settingsProps.organizationId === "string" ? settingsProps.organizationId : undefined;
		const clinicSettings = typeof settingsProps.clinicSettings === "object" && settingsProps.clinicSettings !== null ? settingsProps.clinicSettings : undefined;
		const clinicName = clinicSettings && "name" in clinicSettings && typeof clinicSettings.name === "string" ? clinicSettings.name : undefined;

		return (
			<div className="space-y-6">
				<MigrationWizard />
				<OfflineBackupVaultPanel
					organizationId={orgId}
					clinicName={clinicName}
				/>
			</div>
		);
	}

	if (settingsTab === "backup" || settingsTab === "audit") {
		return (
			<DataBackupAuditSection
				resolvedSubTab={settingsTab}
				settingsProps={settingsProps}
				auditEntries={[]}
				isAuditLoading={false}
				isRollingBack={false}
				onRollbackBatch={() => {}}
				renderRegistryList={() => null}
			/>
		);
	}

	return null;
};
