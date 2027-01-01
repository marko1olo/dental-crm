import type { AuditEvent } from "@dental/shared";
import React, { Suspense, lazy, useState } from "react";
import { MigrationWizard } from "../../../../components/settings/MigrationWizard";
import { OfflineBackupVaultPanel } from "../../../../components/settings/OfflineBackupVaultPanel";
import { StaffActionJournalSection } from "../../../../components/settings/audit/StaffActionJournalSection";
import { SecurityAudit152FzPanel } from "../../../../components/settings/auditModules/AuditLogEventsTable";
import { AuditPersistencePanel } from "../../../../components/settings/auditModules/AuditPersistencePanel";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { SettingsAuditHistoryPanel } from "../../shell/SettingsAuditHistoryPanel";
import {
	canRoleViewAuditJournal,
	type SettingsSectionNavigateFn,
	type SettingsVisibilityContext,
} from "../../shell/types";
import type { SettingsAuditLogEntryDto } from "../../shell/useSettingsV2";
import { useConfigBundleAuditSnapshotsQuery } from "../it-admin/itAdminApi";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";
import { BranchOfflineLeaseAndStandbyCard } from "./BranchOfflineLeaseAndStandbyCard";
import { OffsiteCloudBackupCard } from "./OffsiteCloudBackupCard";
import { ClinicDiagnosticsPanel } from "../system/ClinicDiagnosticsPanel";

const MedLegalShieldStudio = lazy(() =>
	import("../../../medlegal/studio/MedLegalShieldStudio").then((m) => ({
		default: m.MedLegalShieldStudio,
	})),
);

const DlpProtectionPanel = lazy(() =>
	import("../../../../components/settings/DlpProtectionPanel").then((m) => ({
		default: m.DlpProtectionPanel,
	})),
);

const AuditTrailHubModal = lazy(() =>
	import("../../../../components/security/AuditTrailHubModal").then((m) => ({
		default: m.AuditTrailHubModal,
	})),
);

const DataAuditHistoryPanelWithSnapshots: React.FC<{
	readonly entries: readonly SettingsAuditLogEntryDto[];
	readonly isLoading: boolean;
	readonly isRollingBack: boolean;
	readonly onRollbackBatch: (batchId: string) => void | Promise<void>;
}> = ({ entries, isLoading, isRollingBack, onRollbackBatch }) => {
	const hasCloneEntries = entries.some(
		(entry) => entry.changeSource === "branch_clone",
	);
	const snapshotsQuery = useConfigBundleAuditSnapshotsQuery(30, {
		enabled: hasCloneEntries,
	});
	return (
		<SettingsAuditHistoryPanel
			entries={entries}
			isLoading={isLoading}
			isRollingBack={isRollingBack}
			onRollbackBatch={onRollbackBatch}
			auditSnapshots={snapshotsQuery.data}
		/>
	);
};

export interface DataBackupAuditSectionProps {
	readonly resolvedSubTab: string;
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly settingsProps: Record<string, unknown>;
	readonly clinicTimezone?: string | null | undefined;
	readonly onNavigateToSection?: SettingsSectionNavigateFn | undefined;
	readonly auditEntries: readonly SettingsAuditLogEntryDto[];
	readonly isAuditLoading: boolean;
	readonly isRollingBack: boolean;
	readonly onRollbackBatch: (batchId: string) => void | Promise<void>;
	readonly renderRegistryList: () => React.ReactNode;
}

function extractAuditEvents(settingsProps: Record<string, unknown>): AuditEvent[] {
	const dash = settingsProps.dashboard;
	if (!isPlainRecord(dash) || !Array.isArray(dash.auditEvents)) {
		return [];
	}
	return dash.auditEvents.filter(
		(item): item is AuditEvent =>
			isPlainRecord(item) &&
			typeof item.id === "string" &&
			typeof item.createdAt === "string",
	);
}

/**
 * Домен 9 (S4-B): Единый контур данных:
 * Миграция (`MigrationWizard`) | Бэкапы (`DENTETB2` + S3 Vault) | Аудит действий | История настроек с Undo.
 */
export const DataBackupAuditSection: React.FC<DataBackupAuditSectionProps> = ({
	resolvedSubTab,
	visibility,
	settingsProps,
	clinicTimezone,
	onNavigateToSection,
	auditEntries,
	isAuditLoading,
	isRollingBack,
	onRollbackBatch,
	renderRegistryList,
}) => {
	const [isAuditTrailOpen, setIsAuditTrailOpen] = useState(false);

	const orgId =
		typeof settingsProps.organizationId === "string"
			? settingsProps.organizationId
			: undefined;

	const rawClinic = settingsProps.clinicSettings;
	const clinicName =
		isPlainRecord(rawClinic) && typeof rawClinic.name === "string"
			? rawClinic.name
			: undefined;
	const clinicId =
		typeof settingsProps.clinicId === "string"
			? settingsProps.clinicId
			: isPlainRecord(rawClinic) && typeof rawClinic.id === "string"
				? rawClinic.id
				: undefined;

	const formatDateTime =
		typeof settingsProps.formatDateTime === "function"
			? (iso: string | number | Date) => {
					const fn = settingsProps.formatDateTime;
					return typeof fn === "function" ? String(fn(iso)) : String(iso);
				}
			: undefined;

	if (resolvedSubTab === "backup") {
		const persistenceHealth = isPlainRecord(settingsProps.persistenceHealth)
			? settingsProps.persistenceHealth
			: undefined;

		return (
			<div className="space-y-6" data-testid="settings-domain-data-backup">
				<ConnectionTesterCard target="backup_storage" compact />
				<BranchOfflineLeaseAndStandbyCard
					visibility={visibility}
					clinicId={clinicId}
					clinicName={clinicName}
					formatDateTime={formatDateTime}
				/>
				<OfflineBackupVaultPanel
					organizationId={orgId}
					clinicName={clinicName}
				/>
				<OffsiteCloudBackupCard
					visibility={visibility}
					clinicTimezone={clinicTimezone}
				/>
				<ClinicSecretVaultInput
					secretKey="data.backup.s3_access_key"
					providerGroup="backup"
					label="Ключ доступа к облачному хранилищу"
					description="Для Яндекс Диска укажите ключ приложения, для облачного хранилища S3 — идентификатор ключа."
					placeholder="Ключ доступа"
					saveButtonLabel="Сохранить ключ"
					updateButtonLabel="Обновить ключ"
				/>
				<ClinicSecretVaultInput
					secretKey="data.backup.s3_secret_key"
					providerGroup="backup"
					label="Секретный ключ облачного хранилища"
					description="Нужен для подписи выгрузок в хранилище S3. Для Яндекс Диска оставьте поле пустым."
					placeholder="Секретный ключ"
					saveButtonLabel="Сохранить секрет"
					updateButtonLabel="Обновить секрет"
				/>
				<AuditPersistencePanel
					hideVaultPanel={true}
					organizationId={orgId}
					clinicSettings={isPlainRecord(rawClinic) ? rawClinic : undefined}
					persistenceHealth={persistenceHealth}
					formatDateTime={formatDateTime}
				/>
			</div>
		);
	}

	if (resolvedSubTab === "diagnostics") {
		return (
			<div className="space-y-6" data-testid="settings-domain-data-diagnostics">
				<ClinicDiagnosticsPanel
					visibility={visibility}
					clinicTimezone={clinicTimezone}
					onNavigateToSection={onNavigateToSection}
				/>
			</div>
		);
	}

	if (resolvedSubTab === "audit") {
		if (visibility && !canRoleViewAuditJournal(visibility)) {
			return null;
		}
		const auditEvents = extractAuditEvents(settingsProps);
		return (
			<div className="space-y-4 scroll-mt-20" data-testid="settings-domain-data-audit">
				<StaffActionJournalSection
					visibility={visibility}
					clinicTimezone={clinicTimezone}
				/>
				<SecurityAudit152FzPanel
					auditEvents={auditEvents}
					formatDateTime={formatDateTime}
					onOpenAuditTrailModal={() => setIsAuditTrailOpen(true)}
				/>
				<Suspense fallback={null}>
					<DlpProtectionPanel
						userRole={visibility?.role ?? undefined}
						isSoloDoctor={visibility?.isSoloDoctor}
					/>
				</Suspense>
				{isAuditTrailOpen ? (
					<Suspense fallback={null}>
						<AuditTrailHubModal
							isOpen={isAuditTrailOpen}
							onClose={() => setIsAuditTrailOpen(false)}
						/>
					</Suspense>
				) : null}
			</div>
		);
	}

	if (resolvedSubTab === "medlegal") {
		return (
			<div className="space-y-6" data-testid="settings-domain-data-medlegal">
				<Suspense fallback={null}>
					<MedLegalShieldStudio
						userRole={visibility?.role}
						clinicMode={visibility?.clinicMode ?? (visibility?.isSoloDoctor ? "solo_doctor" : null)}
					/>
				</Suspense>
			</div>
		);
	}

	if (resolvedSubTab === "history") {
		return (
			<div className="space-y-6" data-testid="settings-domain-data-history">
				<DataAuditHistoryPanelWithSnapshots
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
		<div className="space-y-6" data-testid="settings-domain-data-imports">
			<MigrationWizard clinicTimezone={clinicTimezone} organizationId={orgId} />
		</div>
	);
};
