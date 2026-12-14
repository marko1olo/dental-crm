import React from "react";
import { SettingsProfileTab } from "../../../../components/settings/SettingsProfileTab";
import { ProfileAppearanceScaleCard } from "./ProfileAppearanceScaleCard";

export interface ProfileSectionProps {
	readonly resolvedSubTab: string;
	readonly settingsProps: Record<string, unknown>;
	readonly renderRegistryList: () => React.ReactNode;
	readonly tableDensity?: string | undefined;
	readonly reducedMotion?: boolean | undefined;
}

/**
 * Домен 1 (S4-A): Личный профиль, безопасность входа, календарь и параметры интерфейса.
 */
export const ProfileSection: React.FC<ProfileSectionProps> = ({
	resolvedSubTab,
	settingsProps,
	renderRegistryList,
	tableDensity,
	reducedMotion,
}) => {
	if (resolvedSubTab === "parameters") {
		return (
			<div className="space-y-6">
				<ProfileAppearanceScaleCard
					tableDensity={tableDensity}
					reducedMotion={reducedMotion}
				/>
				{renderRegistryList()}
			</div>
		);
	}

	return (
		<div className="space-y-6" data-testid="settings-domain-profile">
			<SettingsProfileTab props={settingsProps} />
			<ProfileAppearanceScaleCard
				tableDensity={tableDensity}
				reducedMotion={reducedMotion}
			/>
			{renderRegistryList()}
		</div>
	);
};
