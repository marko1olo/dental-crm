import React from "react";
import type { SettingDefinition, SettingScopeType, SettingsSectionId } from "@dental/shared/settings";
import { AuditLogsPanel } from "../../../AuditLogsPanel";
import { ErrorBoundary } from "../../../components/ErrorBoundary";
import { YandexCalendarSyncsWidget } from "../../../components/integrations/YandexCalendarSyncsWidget";
import { EgiszBlankPermissionsWidget } from "../../../components/integrations/egiszModules/EgiszBlankPermissionsWidget";
import { MaterialBomsSettingsPanel } from "../../../components/inventory/MaterialBomsSettingsPanel";
import { DeepClinicalSettingsSection } from "../../../components/settings/DeepClinicalSettingsSection";
import { DoctorClinicalPreferencesSection } from "../../../components/settings/DoctorClinicalPreferencesSection";
import { HardwareSettingsTab } from "../../../components/settings/HardwareSettingsTab";
import { InsuranceContractsPanel } from "../../../components/settings/InsuranceContractsPanel";
import { MigrationWizard } from "../../../components/settings/MigrationWizard";
import { OfflineBackupVaultPanel } from "../../../components/settings/OfflineBackupVaultPanel";
import { SettingsAccessTab } from "../../../components/settings/SettingsAccessTab";
import { SettingsAiTab } from "../../../components/settings/SettingsAiTab";
import { SettingsAuditTab } from "../../../components/settings/SettingsAuditTab";
import { SettingsBpmnTab } from "../../../components/settings/SettingsBpmnTab";
import { SettingsImportsTab } from "../../../components/settings/SettingsImportsTab";
import { SettingsMarketingTab } from "../../../components/settings/SettingsMarketingTab";
import { SettingsMessengersTab } from "../../../components/settings/SettingsMessengersTab";
import { SettingsModulesTab } from "../../../components/settings/SettingsModulesTab";
import { SettingsProfileTab } from "../../../components/settings/SettingsProfileTab";
import { SettingsProtocolsTab } from "../../../components/settings/SettingsProtocolsTab";
import { SettingsReportingTab } from "../../../components/settings/SettingsReportingTab";
import { SettingsRulesTab } from "../../../components/settings/SettingsRulesTab";
import { SettingsSourcesTab } from "../../../components/settings/SettingsSourcesTab";
import { SettingsStaffTab } from "../../../components/settings/SettingsStaffTab";
import { StaffCommissionsPanel } from "../../../components/settings/StaffCommissionsPanel";
import { AdminCadenceCard } from "../../../components/settings/admin/AdminCadenceCard";
import { DoctorAssistantsCard } from "../../../components/settings/doctor/DoctorAssistantsCard";
import { MedflexSettingsTab } from "../../../components/settings/integrations/MedflexSettingsTab";
import { DenteCard, DenteSegmented } from "../../../components/ui/index.js";
import { SettingsClinicGeneralTab } from "../../../views/settingsView/SettingsClinicGeneralTab.js";
import { SettingsPricesTabContent } from "../../../views/settingsView/tabRenderers/SettingsPricesTabContent.js";
import type {
	SettingsViewFeatureFlags,
	SettingsViewLogicBag,
} from "../../../views/settingsView/types.js";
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
				return resolvedSubTab === "parameters" ? (
					renderRegistryList()
				) : (
					<div className="space-y-6">
						<SettingsProfileTab props={settingsProps} />
						{renderRegistryList()}
					</div>
				);

			case "clinic":
				if (resolvedSubTab === "modules") {
					return (
						<div className="space-y-6">
							<SettingsModulesTab />
							<YandexCalendarSyncsWidget />
							{renderRegistryList((d) => d.key.startsWith("schedule.modules."))}
						</div>
					);
				}
				if (resolvedSubTab === "parameters") {
					return renderRegistryList();
				}
				return (
					<div className="space-y-6">
						<SettingsClinicGeneralTab props={settingsProps} settingsTab="clinic" />
					</div>
				);

			case "team":
				if (resolvedSubTab === "access") {
					return (
						<div className="space-y-6">
							<SettingsAccessTab props={settingsProps} settingsTab="access" />
							<EgiszBlankPermissionsWidget />
						</div>
					);
				}
				if (resolvedSubTab === "parameters") {
					return renderRegistryList();
				}
				return <SettingsStaffTab props={settingsProps} />;

			case "clinical":
				if (resolvedSubTab === "preferences") {
					const soundMuted = Boolean(
						settingsProps.soundNotificationsMuted ?? logic.soundNotificationsMuted,
					);
					return (
						<ErrorBoundary moduleName="Клинические пресеты врача">
							<div className="space-y-6">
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
											settingsProps.testSlotEndSound ??
											logic.testSlotEndSound;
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
							<div className="space-y-6">
								<MaterialBomsSettingsPanel />
								{renderRegistryList((d) => d.key.includes(".warehouse."))}
							</div>
						</ErrorBoundary>
					);
				}
				if (resolvedSubTab === "deep-clinical") {
					return (
						<ErrorBoundary moduleName="Автономия и карта">
							<div className="space-y-6">
								<DeepClinicalSettingsSection />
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

			case "finance":
				if (resolvedSubTab === "insurance") {
					return <InsuranceContractsPanel />;
				}
				if (resolvedSubTab === "reporting" && flags.hasAnalyticsModule !== false) {
					return <SettingsReportingTab />;
				}
				if (resolvedSubTab === "cashbox") {
					return renderRegistryList();
				}
				return (
					<ErrorBoundary moduleName="Комиссии и зарплата врачей">
						<div className="space-y-6">
							<StaffCommissionsPanel />
							{renderRegistryList()}
						</div>
					</ErrorBoundary>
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
						<details className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden">
							<summary className="px-4 py-3 cursor-pointer text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] select-none">
								Дополнительные инструменты переноса данных
							</summary>
							<div className="p-4 border-t border-[var(--line)]">
								<ErrorBoundary moduleName="Разбор выгрузки">
									<SettingsImportsTab {...settingsProps} settingsTab="imports" />
								</ErrorBoundary>
							</div>
						</details>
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
