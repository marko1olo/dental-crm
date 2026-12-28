import React from "react";
import { YandexCalendarSyncsWidget } from "../../../../components/integrations/YandexCalendarSyncsWidget";
import { SettingsClinicTab } from "../../../../components/settings/SettingsClinicTab";
import { SettingsModulesTab } from "../../../../components/settings/SettingsModulesTab";
import { SovereignScalePresetsCard } from "../../../../components/onboarding/SovereignScalePresetsCard";
import { useSettingsStore } from "../../../../store/settingsStore";
import { ConnectionTesterCard } from "../../shared";
import { BranchesCrudCard } from "./BranchesCrudCard";
import { ClinicBrandingUploadCard } from "./ClinicBrandingUploadCard";
import { ClinicLocalizationSettingsCard } from "./ClinicLocalizationSettingsCard";

export interface ClinicAndBranchesSectionProps {
	readonly resolvedSubTab: string;
	readonly settingsProps: Record<string, unknown>;
	readonly renderRegistryList: (predicate?: (def: { readonly key: string }) => boolean) => React.ReactNode;
	readonly isSoloDoctor?: boolean | undefined;
}

/**
 * Домен 2 (S4-A): Профиль клиники, профили масштаба, филиалы (КПП/лицензия),
 * загрузка логотипа/печати/подписи, юридические реквизиты, расписание и кресла.
 */
export const ClinicAndBranchesSection: React.FC<ClinicAndBranchesSectionProps> = ({
	resolvedSubTab,
	settingsProps,
	renderRegistryList,
	isSoloDoctor,
}) => {
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveSoloDoctor = isSoloDoctor ?? clinicMode === "solo_doctor";
	if (resolvedSubTab === "modules") {
		return (
			<div className="space-y-6" data-testid="settings-domain-clinic-modules">
				<SettingsModulesTab />
				<YandexCalendarSyncsWidget />
				{renderRegistryList((d) => d.key.startsWith("schedule.modules."))}
			</div>
		);
	}

	if (resolvedSubTab === "parameters") {
		return (
			<div className="space-y-6" data-testid="settings-domain-clinic-parameters">
				{renderRegistryList()}
			</div>
		);
	}

	const orgId =
		typeof settingsProps.organizationId === "string"
			? settingsProps.organizationId
			: undefined;

	const rawDraft = settingsProps.clinicProfileDraft;
	const clinicProfileDraft: Record<string, unknown> | undefined =
		typeof rawDraft === "object" && rawDraft !== null
			? Object.fromEntries(Object.entries(rawDraft))
			: undefined;

	const updateClinicProfileDraft =
		typeof settingsProps.updateClinicProfileDraft === "function"
			? (field: string, value: unknown) => {
					const fn = settingsProps.updateClinicProfileDraft;
					if (typeof fn === "function") {
						fn(field, value);
					}
				}
			: undefined;

	return (
		<div className="space-y-6" data-testid="settings-domain-clinic">
			<SovereignScalePresetsCard compactMode={false} hideHeader={false} />
			<ClinicLocalizationSettingsCard organizationId={orgId} />
			{!effectiveSoloDoctor && <BranchesCrudCard organizationId={orgId} />}
			<ConnectionTesterCard target="dadata" compact />
			<ClinicBrandingUploadCard
				clinicProfileDraft={clinicProfileDraft}
				updateClinicProfileDraft={updateClinicProfileDraft}
			/>
			<SettingsClinicTab
				props={{
					...settingsProps,
					hideScalePresets: true,
					hideTaxationCard: true,
				}}
				settingsTab="clinic"
			/>
		</div>
	);
};
