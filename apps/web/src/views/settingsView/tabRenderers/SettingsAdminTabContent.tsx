/**
 * @file apps/web/src/views/settingsView/tabRenderers/SettingsAdminTabContent.tsx
 * @description Tab content renderer for clinic administration, staff, hardware and access.
 */

import React from "react";
import { ErrorBoundary } from "../../../components/ErrorBoundary";
import { SettingsStaffTab } from "../../../components/settings/SettingsStaffTab";
import { StaffCommissionsPanel } from "../../../components/settings/StaffCommissionsPanel";
import { SettingsAccessTab } from "../../../components/settings/SettingsAccessTab";
import { EgiszBlankPermissionsWidget } from "../../../components/integrations/egiszModules/EgiszBlankPermissionsWidget";
import { HardwareSettingsTab } from "../../../components/settings/HardwareSettingsTab";
import { InsuranceContractsPanel } from "../../../components/settings/InsuranceContractsPanel";
import { IntegrationsSection } from "../../../features/settings-onboarding/sections/integrations";
import { SettingsClinicGeneralTab } from "../SettingsClinicGeneralTab.js";

export interface SettingsAdminTabContentProps {
	settingsTab: string;
	settingsProps: Record<string, unknown>;
}

export const SettingsAdminTabContent: React.FC<SettingsAdminTabContentProps> = ({
	settingsTab,
	settingsProps,
}) => {
	if (settingsTab === "clinic") {
		return <SettingsClinicGeneralTab props={settingsProps} settingsTab={settingsTab} />;
	}

	if (settingsTab === "staff") {
		return <SettingsStaffTab props={settingsProps} />;
	}

	if (settingsTab === "commissions") {
		return (
			<ErrorBoundary moduleName="Комиссии и мотивация врачей">
				<StaffCommissionsPanel />
			</ErrorBoundary>
		);
	}

	if (settingsTab === "access") {
		return (
			<div className="space-y-6">
				<SettingsAccessTab props={settingsProps} settingsTab={settingsTab} />
				<EgiszBlankPermissionsWidget />
			</div>
		);
	}

	if (settingsTab === "hardware") {
		return (
			<ErrorBoundary moduleName="Оборудование и рентген">
				<HardwareSettingsTab />
			</ErrorBoundary>
		);
	}

	if (settingsTab === "insurance") {
		return <InsuranceContractsPanel />;
	}

	if (settingsTab === "messengers" || settingsTab === "telegram") {
		return (
			<ErrorBoundary moduleName="Мессенджеры и рассылки">
				<IntegrationsSection
					resolvedSubTab="messengers"
					flags={{}}
					renderRegistryList={() => null}
				/>
			</ErrorBoundary>
		);
	}

	return null;
};
