import React from "react";
import type { SettingDefinition, SettingScopeType, SettingsSectionId } from "@dental/shared/settings";
import { AuditLogsPanel } from "../../../AuditLogsPanel";
import { ErrorBoundary } from "../../../components/ErrorBoundary";
import { HardwareSettingsTab } from "../../../components/settings/HardwareSettingsTab";
import { MigrationWizard } from "../../../components/settings/MigrationWizard";
import { OfflineBackupVaultPanel } from "../../../components/settings/OfflineBackupVaultPanel";
import { SettingsAiTab } from "../../../components/settings/SettingsAiTab";
import { SettingsAuditTab } from "../../../components/settings/SettingsAuditTab";
import { SettingsBpmnTab } from "../../../components/settings/SettingsBpmnTab";
import { SettingsMarketingTab } from "../../../components/settings/SettingsMarketingTab";
import { SettingsMessengersTab } from "../../../components/settings/SettingsMessengersTab";
import { SettingsSourcesTab } from "../../../components/settings/SettingsSourcesTab";
import { AdminCadenceCard } from "../../../components/settings/admin/AdminCadenceCard";
import { MedflexSettingsTab } from "../../../components/settings/integrations/MedflexSettingsTab";
import { DenteCard, DenteSegmented } from "../../../components/ui/index.js";
import type {
	SettingsViewFeatureFlags,
	SettingsViewLogicBag,
} from "../../../views/settingsView/types.js";
import { ClinicAndBranchesSection } from "../sections/clinic/ClinicAndBranchesSection.js";
import { ClinicalSection } from "../sections/clinical/ClinicalSection.js";
import { FinanceAndCashboxSection } from "../sections/finance/FinanceAndCashboxSection.js";
import { ProfileSection } from "../sections/profile/ProfileSection.js";
import { TeamAndRbacSection } from "../sections/team/TeamAndRbacSection.js";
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
				if (resolvedSubTab === "parameters") {
					return renderRegistryList();
				}
				return (
					<ErrorBoundary moduleName="Оборудование и рентген">
						<div className="space-y-6">
							<HardwareSettingsTab />
							{renderRegistryList()}
						</div>
					</ErrorBoundary>
				);

			case "integrations":
				if (resolvedSubTab === "marketing") {
					return <SettingsMarketingTab />;
				}
				if (resolvedSubTab === "medflex") {
					return <MedflexSettingsTab />;
				}
				if (resolvedSubTab === "bpmn" && flags.hasBpmWorkflows) {
					return <SettingsBpmnTab />;
				}
				if (resolvedSubTab === "parameters") {
					return renderRegistryList();
				}
				return (
					<ErrorBoundary moduleName="Мессенджеры и рассылки">
						<div className="space-y-6">
							<AdminCadenceCard />
							<SettingsMessengersTab
								props={settingsProps}
								settingsTab="messengers"
							/>
							{renderRegistryList()}
						</div>
					</ErrorBoundary>
				);

			case "ai":
				return resolvedSubTab === "parameters" ? (
					renderRegistryList()
				) : (
					<div className="space-y-6">
						<SettingsAiTab />
						{renderRegistryList()}
					</div>
				);

			case "data": {
				const orgId =
					typeof settingsProps.organizationId === "string"
						? settingsProps.organizationId
						: undefined;
				const clinicSettingsObj =
					typeof settingsProps.clinicSettings === "object" &&
					settingsProps.clinicSettings !== null
						? settingsProps.clinicSettings
						: undefined;
				const clinicName =
					clinicSettingsObj &&
					"name" in clinicSettingsObj &&
					typeof clinicSettingsObj.name === "string"
						? clinicSettingsObj.name
						: undefined;

				if (resolvedSubTab === "backup") {
					return (
						<div className="space-y-6">
							<OfflineBackupVaultPanel
								organizationId={orgId}
								clinicName={clinicName}
							/>
							<SettingsAuditTab {...settingsProps} settingsTab="backup" />
						</div>
					);
				}
				if (resolvedSubTab === "audit") {
					return (
						<div className="space-y-6">
							<AuditLogsPanel />
							<SettingsAuditTab {...settingsProps} settingsTab="audit" />
						</div>
					);
				}
				if (resolvedSubTab === "history") {
					return (
						<div className="space-y-6">
							<SettingsAuditHistoryPanel
								entries={auditEntries}
								isLoading={isAuditLoading}
								isRollingBack={isRollingBack}
								onRollbackBatch={onRollbackBatch}
							/>
							{renderRegistryList()}
						</div>
					);
				}
				return (
					<div className="space-y-6">
						<MigrationWizard />
					</div>
				);
			}

			case "it_admin":
				return (
					<div className="space-y-6">
						<DenteCard
							title="Инженерная консоль администратора"
							subtitle="Системные параметры, пулы соединений и диагностика"
						>
							<p className="m-0 text-sm text-[var(--ink-muted)]">
								Здесь отображаются технические настройки сервера, сетевого транспорта и аварийного режима.
							</p>
						</DenteCard>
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

	return (
		<div className="space-y-4 min-w-0" data-testid={`settings-section-${sectionId}`}>
			{subTabs.length > 1 ? (
				<div className="max-w-full pb-0.5">
					<DenteSegmented
						size="sm"
						className="max-md:flex-wrap max-md:w-full"
						ariaLabel="Подразделы настроек"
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
