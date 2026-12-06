import React, { useState } from "react";
import { Activity, GitBranch, KeyRound, Stethoscope } from "lucide-react";
import { DenteCard, DenteSegmented } from "../../../../components/ui";
import { SettingsAuditHistoryPanel } from "../../shell/SettingsAuditHistoryPanel";
import type { SettingsBranchOption } from "../../shell/types";
import type { SettingsAuditLogEntryDto } from "../../shell/useSettingsV2";
import { ItAdminBranchCloneTab } from "./ItAdminBranchCloneTab";
import { ItAdminDiagnosticsTab } from "./ItAdminDiagnosticsTab";
import { ItAdminQueuesTab } from "./ItAdminQueuesTab";
import { ItAdminSecretsTab } from "./ItAdminSecretsTab";

export type ItAdminTabId = "vault" | "clone" | "queues" | "diagnostics";

export interface ItAdminConsoleSectionProps {
	readonly branches: readonly SettingsBranchOption[];
	readonly auditEntries: readonly SettingsAuditLogEntryDto[];
	readonly isAuditLoading: boolean;
	readonly isRollingBack: boolean;
	readonly onRollbackBatch: (batchId: string) => void | Promise<void>;
	readonly renderRegistryList: () => React.ReactNode;
	readonly initialTab?: ItAdminTabId | undefined;
}

/**
 * Инженерная консоль администратора (S6):
 * 1) Сейф секретов (маски, статусы и ротация без plaintext)
 * 2) Клон филиала и JSON (экспорт, 2-панельный Diff, атомарный apply и Undo)
 * 3) Очереди и вебхуки (сводка, Retry DLQ, тестовые вебхуки)
 * 4) Диагностика и рабочие места (Support Bundle, Restore Drill, паспорта ПК)
 */
export const ItAdminConsoleSection: React.FC<ItAdminConsoleSectionProps> = ({
	branches,
	auditEntries,
	isAuditLoading,
	isRollingBack,
	onRollbackBatch,
	renderRegistryList,
	initialTab = "vault",
}) => {
	const [activeTab, setActiveTab] = useState<ItAdminTabId>(initialTab);

	return (
		<div className="space-y-4" data-testid="it-admin-console-section">
			<DenteCard
				title="Инженерная консоль администратора"
				subtitle="Крипто-сейф интеграций, клонирование конфигурации филиалов, очереди и системная диагностика"
			>
				<div className="max-w-full dente-settings-subtabs-wrap dente-settings-subtabs-grid2x2">
					<DenteSegmented
						size="sm"
						ariaLabel="Вкладки инженерной консоли"
						value={activeTab}
						onChange={setActiveTab}
						options={[
							{
								value: "vault",
								label: "Сейф секретов",
								shortLabel: "Сейф",
								icon: <KeyRound className="w-3.5 h-3.5 shrink-0" />,
								testId: "it-admin-tab-vault",
							},
							{
								value: "clone",
								label: "Клон филиала и JSON",
								shortLabel: "Клон",
								icon: <GitBranch className="w-3.5 h-3.5 shrink-0" />,
								testId: "it-admin-tab-clone",
							},
							{
								value: "queues",
								label: "Очереди и вебхуки",
								shortLabel: "Очереди",
								icon: <Activity className="w-3.5 h-3.5 shrink-0" />,
								testId: "it-admin-tab-queues",
							},
							{
								value: "diagnostics",
								label: "Диагностика и ПК",
								shortLabel: "Диагностика",
								icon: <Stethoscope className="w-3.5 h-3.5 shrink-0" />,
								testId: "it-admin-tab-diagnostics",
							},
						]}
					/>
				</div>
			</DenteCard>

			{activeTab === "vault" ? <ItAdminSecretsTab /> : null}

			{activeTab === "clone" ? (
				<>
					<ItAdminBranchCloneTab
						branches={branches}
						onRollbackBatch={onRollbackBatch}
						isRollingBack={isRollingBack}
					/>
					<SettingsAuditHistoryPanel
						entries={auditEntries}
						isLoading={isAuditLoading}
						isRollingBack={isRollingBack}
						onRollbackBatch={onRollbackBatch}
					/>
				</>
			) : null}

			{activeTab === "queues" ? <ItAdminQueuesTab /> : null}

			{activeTab === "diagnostics" ? (
				<ItAdminDiagnosticsTab renderRegistryList={renderRegistryList} />
			) : null}
		</div>
	);
};
