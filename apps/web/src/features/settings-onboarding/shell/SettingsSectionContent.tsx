import React from "react";
import type { SettingDefinition, SettingScopeType, SettingsSectionId } from "@dental/shared/settings";
import { ErrorBoundary } from "../../../components/ErrorBoundary";
import { SettingsSourcesTab } from "../../../components/settings/SettingsSourcesTab";
import { DenteCard, DenteSegmented } from "../../../components/ui/index.js";
import { isPlainRecord } from "../../../lib/apiResponseHandler.js";
import type {
	SettingsViewFeatureFlags,
	SettingsViewLogicBag,
} from "../../../views/settingsView/types.js";
import { AiAndVoiceSection } from "../sections/ai/AiAndVoiceSection.js";
import { ClinicAndBranchesSection } from "../sections/clinic/ClinicAndBranchesSection.js";
import { ClinicalSection } from "../sections/clinical/ClinicalSection.js";
import { DataBackupAuditSection } from "../sections/data/DataBackupAuditSection.js";
import { FinanceAndCashboxSection } from "../sections/finance/FinanceAndCashboxSection.js";
import { HardwareAndWorkstationSection } from "../sections/hardware/HardwareAndWorkstationSection.js";
import { IntegrationsSection } from "../sections/integrations/IntegrationsSection.js";
import { ProfileSection } from "../sections/profile/ProfileSection.js";
import { TeamAndRbacSection } from "../sections/team/TeamAndRbacSection.js";
import { ConnectionTestersOverviewCard } from "../shared/index.js";
import { SettingsAuditHistoryPanel } from "./SettingsAuditHistoryPanel.js";
import { SettingsRegistryFieldList } from "./SettingsRegistryFieldList.js";
import {
	getVisibleSubTabsForSection,
	type SettingsVisibilityContext,
} from "./types.js";
import type {
	EffectiveSettingEntryDto,
	SettingsAuditLogEntryDto,
} from "./useSettingsV2.js";

export interface SettingsSectionContentProps {
	readonly sectionId: SettingsSectionId;
	readonly activeSubTab: string;
	readonly onSelectSubTab: (subTabId: string) => void;
	readonly visibility: SettingsVisibilityContext;
	readonly settingsProps: Record<string, unknown>;
	readonly logic: SettingsViewLogicBag;
	readonly flags: SettingsViewFeatureFlags;
	readonly scopeType: SettingScopeType;
	readonly highlightedKey: string | null;
	readonly getEffectiveEntry: (key: string) => EffectiveSettingEntryDto;
	readonly onChangeRegistryValue: (key: string, value: unknown) => void;
	readonly onResetRegistrySetting: (key: string) => void;
	readonly auditEntries: readonly SettingsAuditLogEntryDto[];
	readonly isAuditLoading: boolean;
	readonly isRollingBack: boolean;
	readonly onRollbackBatch: (batchId: string) => void | Promise<void>;
	readonly showItAdminMeta: boolean;
}

export const SettingsSectionContent: React.FC<SettingsSectionContentProps> = ({
	sectionId,
	activeSubTab,
	onSelectSubTab,
	visibility,
	settingsProps,
	logic,
	flags,
	scopeType,
	highlightedKey,
	getEffectiveEntry,
	onChangeRegistryValue,
	onResetRegistrySetting,
	auditEntries,
	isAuditLoading,
	isRollingBack,
	onRollbackBatch,
	showItAdminMeta,
}) => {
	const subTabs = getVisibleSubTabsForSection(sectionId, visibility);
	const resolvedSubTab = subTabs.some((t) => t.id === activeSubTab)
		? activeSubTab
		: (subTabs[0]?.id ?? "");

	const renderRegistryList = (keysFilter?: (def: SettingDefinition) => boolean) => (
		<SettingsRegistryFieldList
			sectionId={sectionId}
			visibility={visibility}
			scopeType={scopeType}
			highlightedKey={highlightedKey}
			getEffectiveEntry={getEffectiveEntry}
			onChangeValue={onChangeRegistryValue}
			onResetToInherited={onResetRegistrySetting}
			showItAdminMeta={showItAdminMeta}
			keysFilter={keysFilter}
		/>
	);

	const renderBody = () => {
		switch (sectionId) {
			case "profile":
				return (
					<ProfileSection
						resolvedSubTab={resolvedSubTab}
						settingsProps={settingsProps}
						renderRegistryList={renderRegistryList}
					/>
				);

			case "clinic":
				return (
					<ClinicAndBranchesSection
						resolvedSubTab={resolvedSubTab}
						settingsProps={settingsProps}
						renderRegistryList={renderRegistryList}
					/>
				);

			case "team":
				return (
					<TeamAndRbacSection
						resolvedSubTab={resolvedSubTab}
						settingsProps={settingsProps}
						renderRegistryList={renderRegistryList}
					/>
				);

			case "clinical":
				return (
					<ClinicalSection
						resolvedSubTab={resolvedSubTab}
						settingsProps={settingsProps}
						logic={logic}
						renderRegistryList={renderRegistryList}
					/>
				);

			case "finance":
				return (
					<FinanceAndCashboxSection
						resolvedSubTab={resolvedSubTab}
						flags={flags}
						renderRegistryList={renderRegistryList}
					/>
				);

			case "hardware":
				if (resolvedSubTab === "sources") {
					return <SettingsSourcesTab />;
				}
				return (
					<ErrorBoundary moduleName="Оборудование и рентген">
						<HardwareAndWorkstationSection
							resolvedSubTab={resolvedSubTab}
							renderRegistryList={renderRegistryList}
						/>
					</ErrorBoundary>
				);

			case "integrations": {
				const rawClinic = settingsProps.clinicSettings;
				const clinicName =
					isPlainRecord(rawClinic) && typeof rawClinic.name === "string"
						? rawClinic.name
						: undefined;
				return (
					<ErrorBoundary moduleName="Мессенджеры и интеграции">
						<IntegrationsSection
							resolvedSubTab={resolvedSubTab}
							flags={flags}
							clinicName={clinicName}
							getEffectiveSettingValue={(key) => getEffectiveEntry(key).value}
							onChangeRegistryValue={onChangeRegistryValue}
							renderRegistryList={renderRegistryList}
						/>
					</ErrorBoundary>
				);
			}

			case "ai":
				return (
					<ErrorBoundary moduleName="ИИ-ассистент и голос">
						<AiAndVoiceSection
							resolvedSubTab={resolvedSubTab}
							getEffectiveSettingValue={(key) => getEffectiveEntry(key).value}
							onChangeRegistryValue={onChangeRegistryValue}
							renderRegistryList={renderRegistryList}
						/>
					</ErrorBoundary>
				);

			case "data":
				return (
					<ErrorBoundary moduleName="Данные, копии и аудит">
						<DataBackupAuditSection
							resolvedSubTab={resolvedSubTab}
							settingsProps={settingsProps}
							auditEntries={auditEntries}
							isAuditLoading={isAuditLoading}
							isRollingBack={isRollingBack}
							onRollbackBatch={onRollbackBatch}
							renderRegistryList={renderRegistryList}
						/>
					</ErrorBoundary>
				);

			case "it_admin":
				return (
					<div className="space-y-6">
						<DenteCard
							title="Инженерная консоль администратора"
							subtitle="Системные параметры, пулы соединений и диагностика"
						>
							<p className="m-0 text-sm text-[var(--ink-muted)]">
								Здесь отображаются технические настройки сервера, сетевого транспорта и сводная диагностика всех 10 внешних контуров.
							</p>
						</DenteCard>
						<ConnectionTestersOverviewCard />
						{renderRegistryList()}
						<SettingsAuditHistoryPanel
							entries={auditEntries}
							isLoading={isAuditLoading}
							isRollingBack={isRollingBack}
							onRollbackBatch={onRollbackBatch}
						/>
					</div>
				);
		}
	};

	const useGridMobileSubtabs = sectionId === "data" || sectionId === "integrations";
	const subTabsAriaLabel =
		sectionId === "data"
			? "Подразделы данных и безопасности"
			: sectionId === "integrations"
				? "Подразделы каналов и интеграций"
				: "Подразделы настроек";

	return (
		<div className="space-y-4 min-w-0" data-testid={`settings-section-${sectionId}`}>
			{subTabs.length > 1 ? (
				<div
					className={[
						"max-w-full pb-0.5 dente-settings-subtabs-wrap",
						useGridMobileSubtabs ? "dente-settings-subtabs-grid2x2" : "",
					]
						.filter(Boolean)
						.join(" ")}
				>
					<DenteSegmented
						size="sm"
						className={useGridMobileSubtabs ? "max-md:w-full" : "max-md:flex-wrap max-md:w-full"}
						ariaLabel={subTabsAriaLabel}
						value={resolvedSubTab}
						onChange={onSelectSubTab}
						options={subTabs.map((t) => ({
							value: t.id,
							label: t.label,
							testId: `settings-subtab-${sectionId}-${t.id}`,
						}))}
					/>
				</div>
			) : null}

			<div className="min-w-0 space-y-6">{renderBody()}</div>
		</div>
	);
};
