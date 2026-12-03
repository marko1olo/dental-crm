import React from "react";
import { SettingsProfileTab } from "../../../../components/settings/SettingsProfileTab";

export interface ProfileSectionProps {
	readonly resolvedSubTab: string;
	readonly settingsProps: Record<string, unknown>;
	readonly renderRegistryList: () => React.ReactNode;
}

/**
 * Домен 1 (S4-A): Личный профиль, безопасность входа, календарь и параметры интерфейса.
 */
export const ProfileSection: React.FC<ProfileSectionProps> = ({
	resolvedSubTab,
	settingsProps,
	renderRegistryList,
}) => {
	if (resolvedSubTab === "parameters") {
		return <div className="space-y-6">{renderRegistryList()}</div>;
	}

	return (
		<div className="space-y-6" data-testid="settings-domain-profile">
			<SettingsProfileTab props={settingsProps} />
			{renderRegistryList()}
		</div>
	);
};
