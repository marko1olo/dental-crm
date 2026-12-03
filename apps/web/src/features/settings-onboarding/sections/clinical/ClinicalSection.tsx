import React from "react";
import { ErrorBoundary } from "../../../../components/ErrorBoundary";
import { MaterialBomsSettingsPanel } from "../../../../components/inventory/MaterialBomsSettingsPanel";
import { DoctorClinicalPreferencesSection } from "../../../../components/settings/DoctorClinicalPreferencesSection";
import { SettingsProtocolsTab } from "../../../../components/settings/SettingsProtocolsTab";
import { SettingsRulesTab } from "../../../../components/settings/SettingsRulesTab";
import { DoctorAssistantsCard } from "../../../../components/settings/doctor/DoctorAssistantsCard";
import { SettingsPricesTabContent } from "../../../../views/settingsView/tabRenderers/SettingsPricesTabContent.js";
import type { SettingsViewLogicBag } from "../../../../views/settingsView/types.js";
import { ClinicalAutonomySection } from "./ClinicalAutonomySection";

export interface ClinicalSectionProps {
	readonly resolvedSubTab: string;
	readonly settingsProps: Record<string, unknown>;
	readonly logic: SettingsViewLogicBag;
	readonly renderRegistryList: (
		predicate?: (def: { readonly key: string }) => boolean,
	) => React.ReactNode;
}

/**
 * Домен 4 (S4-A): Прейскурант, пресеты врача, протоколы, правила приёма, техкарты и
 * единый PG18-контур клинической автономии (без потёмкинского стора и без калькулятора токсичности).
 */
export const ClinicalSection: React.FC<ClinicalSectionProps> = ({
	resolvedSubTab,
	settingsProps,
	logic,
	renderRegistryList,
}) => {
	const orgId =
		typeof settingsProps.organizationId === "string"
			? settingsProps.organizationId
			: undefined;

	if (resolvedSubTab === "preferences") {
		const soundMuted = Boolean(
			settingsProps.soundNotificationsMuted ?? logic.soundNotificationsMuted,
		);
		return (
			<ErrorBoundary moduleName="Клинические пресеты врача">
				<div className="space-y-6" data-testid="settings-domain-clinical-preferences">
					<DoctorAssistantsCard />
					<DoctorClinicalPreferencesSection
						soundNotificationsMuted={soundMuted}
						onToggleSoundMuted={(muted) => {
							const fn =
								settingsProps.setSoundNotificationsMuted ??
								logic.setSoundNotificationsMuted;
							if (typeof fn === "function") fn(muted);
						}}
						onTestOnlineBookingSound={() => {
							const fn =
								settingsProps.testOnlineBookingSound ??
								logic.testOnlineBookingSound;
							if (typeof fn === "function") fn();
						}}
						onTestSlotEndSound={() => {
							const fn =
								settingsProps.testSlotEndSound ?? logic.testSlotEndSound;
							if (typeof fn === "function") fn();
						}}
					/>
				</div>
			</ErrorBoundary>
		);
	}

	if (resolvedSubTab === "protocols") {
		return <SettingsProtocolsTab />;
	}

	if (resolvedSubTab === "rules") {
		return (
			<ErrorBoundary moduleName="Правила приёма">
				<SettingsRulesTab />
			</ErrorBoundary>
		);
	}

	if (resolvedSubTab === "procedure-boms") {
		return (
			<ErrorBoundary moduleName="Техкарты расхода материалов">
				<div className="space-y-6" data-testid="settings-domain-clinical-boms">
					<MaterialBomsSettingsPanel />
					{renderRegistryList((d) => d.key.includes(".warehouse."))}
				</div>
			</ErrorBoundary>
		);
	}

	if (resolvedSubTab === "deep-clinical") {
		return (
			<ErrorBoundary moduleName="Автономия и карта">
				<div className="space-y-6" data-testid="settings-domain-clinical-autonomy">
					<ClinicalAutonomySection organizationId={orgId} />
					{renderRegistryList((d) => !d.key.includes(".warehouse."))}
				</div>
			</ErrorBoundary>
		);
	}

	return (
		<SettingsPricesTabContent
			pricelistAnalysis={logic.pricelistAnalysis}
			pricelistImageNote={logic.pricelistImageNote}
			pricelistWarningsText={logic.pricelistWarningsText}
			pricelistItemMaterialText={logic.pricelistItemMaterialText}
			pricelistMaterialSummaryText={logic.pricelistMaterialSummaryText}
		/>
	);
};
