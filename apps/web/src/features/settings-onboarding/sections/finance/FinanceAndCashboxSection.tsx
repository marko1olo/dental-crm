import React from "react";
import { ErrorBoundary } from "../../../../components/ErrorBoundary";
import { InsuranceContractsPanel } from "../../../../components/settings/InsuranceContractsPanel";
import { SettingsReportingTab } from "../../../../components/settings/SettingsReportingTab";
import { StaffCommissionsPanel } from "../../../../components/settings/StaffCommissionsPanel";
import { TaxationAndFiscalizationCard } from "../../../../components/settings/clinic/TaxationAndFiscalizationCard";
import type { SettingsViewFeatureFlags } from "../../../../views/settingsView/types.js";

export interface FinanceAndCashboxSectionProps {
	readonly resolvedSubTab: string;
	readonly flags: SettingsViewFeatureFlags;
	readonly renderRegistryList: () => React.ReactNode;
}

/**
 * Домен 5 (S4-A): Единый контур финансов, комиссий врачей (SSOT), ДМС,
 * отчётности, СНО и кассового оборудования.
 */
export const FinanceAndCashboxSection: React.FC<FinanceAndCashboxSectionProps> = ({
	resolvedSubTab,
	flags,
	renderRegistryList,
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
				<SettingsReportingTab />
			</div>
		);
	}

	if (resolvedSubTab === "cashbox") {
		return (
			<div className="space-y-6" data-testid="settings-domain-finance-cashbox">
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
