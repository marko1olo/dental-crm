import React from "react";
import type { SettingDefinition, SettingScopeType, SettingsSectionId } from "@dental/shared/settings";
import { ErrorBoundary } from "../../../components/ErrorBoundary";
import { SettingsSourcesTab } from "../../../components/settings/SettingsSourcesTab";
import { DenteSegmented, DenteSelect } from "../../../components/ui/index.js";
import { useIsMobile } from "../../../hooks/useIsMobile";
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
import { ItAdminConsoleSection, type ItAdminTabId } from "../sections/it-admin/ItAdminConsoleSection.js";
import { ProfileSection } from "../sections/profile/ProfileSection.js";
import { TeamAndRbacSection } from "../sections/team/TeamAndRbacSection.js";
import { SettingsRegistryFieldList } from "./SettingsRegistryFieldList.js";
import {
	getVisibleSubTabsForSection,
	type SettingsBranchOption,
	type SettingsSectionNavigateFn,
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
	readonly onNavigateToSection?: SettingsSectionNavigateFn | undefined;
	readonly requestedHardwareDomain?: string | undefined;
	readonly requestedChannelTab?: string | undefined;
	readonly channelTabSyncNonce?: number | undefined;
	readonly visibility: SettingsVisibilityContext;
	readonly settingsProps: Record<string, unknown>;
	readonly logic: SettingsViewLogicBag;
	readonly flags: SettingsViewFeatureFlags;
	readonly scopeType: SettingScopeType;
	readonly selectedBranchId?: string | null | undefined;
	readonly branches?: readonly SettingsBranchOption[] | undefined;
	readonly highlightedKey: string | null;
	readonly getEffectiveEntry: (key: string) => EffectiveSettingEntryDto;
	readonly onChangeRegistryValue: (key: string, value: unknown) => void;
	readonly onResetRegistrySetting: (key: string) => void;
	readonly auditEntries: readonly SettingsAuditLogEntryDto[];
	readonly isAuditLoading: boolean;
	readonly isRollingBack: boolean;
	readonly onRollbackBatch: (batchId: string) => void | Promise<void>;
	readonly showItAdminMeta: boolean;
	readonly fieldErrors?: Readonly<Record<string, string>> | undefined;
	readonly hasDirtySaveBar?: boolean | undefined;
	readonly itAdminActiveTab?: ItAdminTabId | undefined;
	readonly onSelectItAdminTab?: ((tab: ItAdminTabId) => void) | undefined;
}

export const SettingsSectionContent: React.FC<SettingsSectionContentProps> = ({
	sectionId,
	activeSubTab,
	onSelectSubTab,
	onNavigateToSection,
	requestedHardwareDomain,
	requestedChannelTab,
	channelTabSyncNonce,
	visibility,
	settingsProps,
	logic,
	flags,
	scopeType,
	selectedBranchId = null,
	branches = [],
	highlightedKey,
	getEffectiveEntry,
	onChangeRegistryValue,
	onResetRegistrySetting,
	auditEntries,
	isAuditLoading,
	isRollingBack,
	onRollbackBatch,
	showItAdminMeta,
	fieldErrors,
	hasDirtySaveBar = false,
	itAdminActiveTab,
	onSelectItAdminTab,
}) => {
	const isMobile = useIsMobile(768);
	const subTabs = getVisibleSubTabsForSection(sectionId, visibility);
	const resolvedSubTab = subTabs.some((t) => t.id === activeSubTab)
		? activeSubTab
		: (subTabs[0]?.id ?? "");

	const rawTimezoneSetting = getEffectiveEntry("localization.timezone").value;
	const rawClinicRecord = settingsProps.clinicSettings;
	const clinicTimezone =
		typeof rawTimezoneSetting === "string" && rawTimezoneSetting.trim().length > 0
			? rawTimezoneSetting.trim()
			: isPlainRecord(rawClinicRecord) &&
				  typeof rawClinicRecord.timezone === "string" &&
				  rawClinicRecord.timezone.trim().length > 0
				? rawClinicRecord.timezone.trim()
				: undefined;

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
			fieldErrors={fieldErrors}
			hasDirtySaveBar={hasDirtySaveBar}
		/>
	);

	const renderBody = () => {
		switch (sectionId) {
			case "profile": {
				const densityVal = getEffectiveEntry("profile.appearance.table_density").value;
				const reducedMotionVal = getEffectiveEntry("profile.appearance.reduced_motion").value;
				return (
					<ProfileSection
						resolvedSubTab={resolvedSubTab}
						settingsProps={settingsProps}
						renderRegistryList={renderRegistryList}
						tableDensity={typeof densityVal === "string" ? densityVal : undefined}
						reducedMotion={typeof reducedMotionVal === "boolean" ? reducedMotionVal : undefined}
						visibility={visibility}
						clinicTimezone={clinicTimezone}
					/>
				);
			}

			case "clinic":
				return (
					<ClinicAndBranchesSection
						resolvedSubTab={resolvedSubTab}
						settingsProps={settingsProps}
						renderRegistryList={renderRegistryList}
						isSoloDoctor={visibility.isSoloDoctor}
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
						scopeType={scopeType}
						selectedBranchId={selectedBranchId}
						branches={branches}
						visibility={visibility}
						highlightedKey={highlightedKey}
					/>
				);

			case "finance":
				return (
					<FinanceAndCashboxSection
						resolvedSubTab={resolvedSubTab}
						flags={flags}
						visibility={visibility}
						clinicTimezone={clinicTimezone}
						renderRegistryList={renderRegistryList}
						effectiveKpiPresetValue={
							getEffectiveEntry("clinic.kpi.target_norm_presets").value
						}
						onChangeKpiPresetSetting={(nextValue) =>
							onChangeRegistryValue("clinic.kpi.target_norm_presets", nextValue)
						}
					/>
				);

			case "hardware":
				if (resolvedSubTab === "sources") {
					return (
						<SettingsSourcesTab
							getEffectiveSettingValue={(key) => getEffectiveEntry(key).value}
							onChangeRegistryValue={onChangeRegistryValue}
						/>
					);
				}
				return (
					<ErrorBoundary moduleName="Оборудование и рентген">
						<HardwareAndWorkstationSection
							resolvedSubTab={resolvedSubTab}
							visibility={visibility}
							clinicTimezone={clinicTimezone}
							initialHardwareDomain={requestedHardwareDomain}
							onNavigateToSection={onNavigateToSection}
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
				const rawStaffOptions = Array.isArray(settingsProps.staffOptions)
					? settingsProps.staffOptions
					: [];
				const staffOptions = rawStaffOptions.flatMap((entry) => {
					if (!isPlainRecord(entry)) return [];
					if (typeof entry.id !== "string" || typeof entry.fullName !== "string") {
						return [];
					}
					return [
						{
							id: entry.id,
							fullName: entry.fullName,
							...(typeof entry.role === "string" ? { role: entry.role } : {}),
						},
					];
				});
				return (
					<ErrorBoundary moduleName="Мессенджеры и интеграции">
						<IntegrationsSection
							resolvedSubTab={resolvedSubTab}
							initialChannelTab={requestedChannelTab}
							channelTabSyncNonce={channelTabSyncNonce}
							flags={flags}
							visibility={visibility}
							clinicName={clinicName}
							staffOptions={staffOptions}
							onSelectSubTab={onSelectSubTab}
							integrationsSubTabs={subTabs.map((t) => ({ id: t.id, label: t.label }))}
							getEffectiveSettingValue={(key) => getEffectiveEntry(key).value}
							onChangeRegistryValue={onChangeRegistryValue}
							renderRegistryList={renderRegistryList}
						/>
					</ErrorBoundary>
				);
			}

			case "ai":
				return (
					<ErrorBoundary moduleName="Ассистент и голос">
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
							visibility={visibility}
							settingsProps={settingsProps}
							clinicTimezone={clinicTimezone}
							onNavigateToSection={onNavigateToSection}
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
					<ErrorBoundary moduleName="Инженерная консоль администратора">
						<ItAdminConsoleSection
							branches={branches}
							visibility={visibility}
							auditEntries={auditEntries}
							isAuditLoading={isAuditLoading}
							isRollingBack={isRollingBack}
							onRollbackBatch={onRollbackBatch}
							renderRegistryList={renderRegistryList}
							activeTab={itAdminActiveTab}
							onActiveTabChange={onSelectItAdminTab}
						/>
					</ErrorBoundary>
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

	const isCompactPricesMobile = isMobile && sectionId === "clinical" && resolvedSubTab === "prices";
	const isIntegrationsMessengersMobile =
		isMobile && sectionId === "integrations" && resolvedSubTab === "messengers";

	return (
		<div className={isCompactPricesMobile ? "space-y-1.5 min-w-0" : "space-y-2.5 min-w-0"} data-testid={`settings-section-${sectionId}`}>
			{subTabs.length > 1 && !isCompactPricesMobile && !isIntegrationsMessengersMobile ? (
				isMobile ? (
					<div className="w-full max-w-full pb-0.5">
						<DenteSelect
							ariaLabel={subTabsAriaLabel}
							value={resolvedSubTab}
							onChange={onSelectSubTab}
							options={subTabs.map((t) => ({
								value: t.id,
								label: t.label,
							}))}
						/>
					</div>
				) : (
					<div
						className={[
							"max-w-full overflow-x-auto no-scrollbar pb-0.5",
							useGridMobileSubtabs ? "" : "dente-settings-subtabs-wrap",
						]
							.filter(Boolean)
							.join(" ")}
					>
						<DenteSegmented
							size="sm"
							mobileLayout="default"
							className="flex-nowrap w-max max-w-none shrink-0"
							ariaLabel={subTabsAriaLabel}
							value={resolvedSubTab}
							onChange={onSelectSubTab}
							options={subTabs.map((t) => ({
								value: t.id,
								label: t.label,
								shortLabel: t.shortLabel,
								testId: `settings-subtab-${sectionId}-${t.id}`,
							}))}
						/>
					</div>
				)
			) : null}

			<div className="min-w-0 space-y-4">{renderBody()}</div>
		</div>
	);
};
