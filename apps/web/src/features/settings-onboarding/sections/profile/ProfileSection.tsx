import React from "react";
import { SettingsProfileTab } from "../../../../components/settings/SettingsProfileTab";
import type { SettingsVisibilityContext } from "../../shell/types.js";
import { ProfileAppearanceScaleCard } from "./ProfileAppearanceScaleCard";
import { ProfileSecuritySessionsCard } from "./ProfileSecuritySessionsCard";

export interface ProfileSectionProps {
	readonly resolvedSubTab: string;
	readonly settingsProps: Record<string, unknown>;
	readonly renderRegistryList: () => React.ReactNode;
	readonly tableDensity?: string | undefined;
	readonly reducedMotion?: boolean | undefined;
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly clinicTimezone?: string | undefined;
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
	visibility,
	clinicTimezone,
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
			<SettingsProfileTab props={{ ...settingsProps, ...(clinicTimezone ? { clinicTimezone } : {}) }} />
			<ProfileSecuritySessionsCard
				visibility={visibility}
				settingsProps={settingsProps}
				clinicTimezone={clinicTimezone}
			/>
			<ProfileAppearanceScaleCard
				tableDensity={tableDensity}
				reducedMotion={reducedMotion}
			/>
			{renderRegistryList()}
		</div>
	);
};
