import React from "react";
import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	type SettingScopeType,
} from "@dental/shared/settings";
import { ErrorBoundary } from "../../../../components/ErrorBoundary";
import { MaterialBomsSettingsPanel } from "../../../../components/inventory/MaterialBomsSettingsPanel";
import { DoctorClinicalPreferencesSection } from "../../../../components/settings/DoctorClinicalPreferencesSection";
import { SettingsProtocolsTab } from "../../../../components/settings/SettingsProtocolsTab";
import { SettingsRulesTab } from "../../../../components/settings/SettingsRulesTab";
import { DoctorAssistantsCard } from "../../../../components/settings/doctor/DoctorAssistantsCard";
import { SettingsPricesTabContent } from "../../../../views/settingsView/tabRenderers/SettingsPricesTabContent.js";
import type { SettingsViewLogicBag } from "../../../../views/settingsView/types.js";
import type { SettingsBranchOption, SettingsVisibilityContext } from "../../shell/types.js";
import { ClinicalAutonomySection } from "./ClinicalAutonomySection";
import { ClinicMaterialStackCard } from "./ClinicMaterialStackCard.js";

export interface ClinicalSectionProps {
	readonly resolvedSubTab: string;
	readonly settingsProps: Record<string, unknown>;
	readonly logic: SettingsViewLogicBag;
	readonly renderRegistryList: (
		predicate?: (def: { readonly key: string }) => boolean,
	) => React.ReactNode;
	readonly scopeType?: SettingScopeType | undefined;
	readonly selectedBranchId?: string | null | undefined;
	readonly branches?: readonly SettingsBranchOption[] | undefined;
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly highlightedKey?: string | null | undefined;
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
	scopeType = "org",
	selectedBranchId = null,
	branches = [],
	visibility,
	highlightedKey = null,
}) => {
	const orgId =
		typeof settingsProps.organizationId === "string"
			? settingsProps.organizationId
			: undefined;
	const effectiveBranchId =
		scopeType === "branch" ? (selectedBranchId ?? branches[0]?.id ?? null) : null;
	const effectiveBranchName = effectiveBranchId
		? (branches.find((b) => b.id === effectiveBranchId)?.name ?? null)
		: null;
	const materialStackScope: "org" | "branch" =
		scopeType === "branch" && effectiveBranchId ? "branch" : "org";
	const materialStackKey = `${orgId ?? "org"}:${materialStackScope}:${effectiveBranchId ?? "org"}`;

	if (resolvedSubTab === "preferences") {
		const soundMuted = Boolean(
			settingsProps.soundNotificationsMuted ?? logic.soundNotificationsMuted,
		);
		return (
			<ErrorBoundary moduleName="Профиль и шаблоны врача">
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
					<ClinicMaterialStackCard
						key={materialStackKey}
						organizationId={orgId}
						scopeType={materialStackScope}
						branchId={effectiveBranchId}
						branchName={effectiveBranchName}
						userRole={visibility?.role}
						isHighlighted={highlightedKey === CLINIC_MATERIAL_STACK_SETTING_KEY}
					/>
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
					{renderRegistryList(
						(d) =>
							!d.key.includes(".warehouse.") &&
							d.key !== CLINIC_MATERIAL_STACK_SETTING_KEY,
					)}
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
