import React from "react";
import { ErrorBoundary } from "../../../../components/ErrorBoundary";
import { InsuranceContractsPanel } from "../../../../components/settings/InsuranceContractsPanel";
import { SettingsReportingTab } from "../../../../components/settings/SettingsReportingTab";
import { StaffCommissionsPanel } from "../../../../components/settings/StaffCommissionsPanel";
import { TaxationAndFiscalizationCard } from "../../../../components/settings/clinic/TaxationAndFiscalizationCard";
import type { SettingsViewFeatureFlags } from "../../../../views/settingsView/types.js";
import { ConnectionTesterCard } from "../../shared";

export interface FinanceAndCashboxSectionProps {
	readonly resolvedSubTab: string;
	readonly flags: SettingsViewFeatureFlags;
	readonly renderRegistryList: () => React.ReactNode;
	readonly effectiveKpiPresetValue?: unknown;
	readonly onChangeKpiPresetSetting?: ((value: unknown) => void) | undefined;
}

/**
 * Домен 5 (S4-A): Единый контур финансов, комиссий врачей (SSOT), ДМС,
 * отчётности, СНО и кассового оборудования.
 */
export const FinanceAndCashboxSection: React.FC<FinanceAndCashboxSectionProps> = ({
	resolvedSubTab,
	flags,
	renderRegistryList,
	effectiveKpiPresetValue,
	onChangeKpiPresetSetting,
}) => {
	if (resolvedSubTab === "insurance") {
		return (
			<div className="space-y-6" data-testid="settings-domain-finance-insurance">
				<InsuranceContractsPanel />
			</div>
		);
	}

	if (resolvedSubTab === "reporting" && flags.hasAnalyticsModule !== false) {
		return (
			<div className="space-y-6" data-testid="settings-domain-finance-reporting">
				<SettingsReportingTab
					effectiveKpiPresetValue={effectiveKpiPresetValue}
					onChangeKpiPresetSetting={onChangeKpiPresetSetting}
				/>
			</div>
		);
	}

	if (resolvedSubTab === "cashbox") {
		return (
			<div className="space-y-6" data-testid="settings-domain-finance-cashbox">
				<div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
					<ConnectionTesterCard target="acquiring" compact />
					<ConnectionTesterCard target="kkt" compact />
				</div>
				<TaxationAndFiscalizationCard />
				{renderRegistryList()}
			</div>
		);
	}

	return (
		<ErrorBoundary moduleName="Комиссии и зарплата врачей">
			<div className="space-y-6" data-testid="settings-domain-finance-commissions">
				<StaffCommissionsPanel />
				{renderRegistryList()}
			</div>
		</ErrorBoundary>
	);
};
