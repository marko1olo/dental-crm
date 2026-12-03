import React from "react";
import { EgiszBlankPermissionsWidget } from "../../../../components/integrations/egiszModules/EgiszBlankPermissionsWidget";
import { SettingsAccessTab } from "../../../../components/settings/SettingsAccessTab";
import { SettingsStaffTab } from "../../../../components/settings/SettingsStaffTab";

export interface TeamAndRbacSectionProps {
	readonly resolvedSubTab: string;
	readonly settingsProps: Record<string, unknown>;
	readonly renderRegistryList: () => React.ReactNode;
}

/**
 * Домен 3 (S4-A): Сотрудники, 12-ролевой RBAC, 3 пресета, индивидуальные исключения
 * и полномочия. Панель комиссий вынесена в домен Финансов (один SSOT).
 */
export const TeamAndRbacSection: React.FC<TeamAndRbacSectionProps> = ({
	resolvedSubTab,
	settingsProps,
	renderRegistryList,
}) => {
	if (resolvedSubTab === "access") {
		return (
			<div className="space-y-6" data-testid="settings-domain-team-access">
				<SettingsAccessTab props={settingsProps} settingsTab="access" />
				<EgiszBlankPermissionsWidget />
			</div>
		);
	}

	if (resolvedSubTab === "parameters") {
		return (
			<div className="space-y-6" data-testid="settings-domain-team-parameters">
				{renderRegistryList()}
			</div>
		);
	}

	return (
		<div className="space-y-6" data-testid="settings-domain-team">
			<SettingsStaffTab props={settingsProps} />
		</div>
	);
};
