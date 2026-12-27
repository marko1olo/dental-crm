import React, { useState } from "react";
import { Activity, Blocks, GitBranch, KeyRound, Stethoscope } from "lucide-react";
import { DenteCard, DenteSegmented } from "../../../../components/ui";
import { CopilotContextActionButton } from "../../../../components/copilot/CopilotContextActionButton";
import { SettingsAuditHistoryPanel } from "../../shell/SettingsAuditHistoryPanel";
import type {
	SettingsBranchOption,
	SettingsVisibilityContext,
} from "../../shell/types";
import type { SettingsAuditLogEntryDto } from "../../shell/useSettingsV2";
import { ItAdminBranchCloneTab } from "./ItAdminBranchCloneTab";
import { ItAdminDiagnosticsTab } from "./ItAdminDiagnosticsTab";
import { ItAdminMcpAndSkillsTab } from "./ItAdminMcpAndSkillsTab";
import { ItAdminQueuesTab } from "./ItAdminQueuesTab";
import { ItAdminSecretsTab } from "./ItAdminSecretsTab";

export type ItAdminTabId = "vault" | "clone" | "mcp" | "queues" | "diagnostics";

export interface ItAdminConsoleSectionProps {
	readonly branches: readonly SettingsBranchOption[];
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly auditEntries: readonly SettingsAuditLogEntryDto[];
	readonly isAuditLoading: boolean;
	readonly isRollingBack: boolean;
	readonly onRollbackBatch: (batchId: string) => void | Promise<void>;
	readonly renderRegistryList: () => React.ReactNode;
	readonly initialTab?: ItAdminTabId | undefined;
	readonly activeTab?: ItAdminTabId | undefined;
	readonly onActiveTabChange?: ((tab: ItAdminTabId) => void) | undefined;
}

/**
 * Инженерная консоль администратора (S6):
 * 1) Сейф секретов (маски, статусы и ротация без plaintext)
 * 2) Клон филиала и JSON (экспорт, 2-панельный Diff, атомарный apply и Undo)
 * 3) MCP и навыки (импорт mcp_config.json, discover, инспектор ресурсов/промптов, SKILL.md, хуки, задания и расход)
 * 4) Очереди и вебхуки (сводка, Retry DLQ, тестовые вебхуки)
 * 5) Диагностика и рабочие места (Support Bundle, Restore Drill, паспорта ПК)
 */
export const ItAdminConsoleSection: React.FC<ItAdminConsoleSectionProps> = ({
	branches,
	visibility,
	auditEntries,
	isAuditLoading,
	isRollingBack,
	onRollbackBatch,
	renderRegistryList,
	initialTab = "vault",
	activeTab: controlledActiveTab,
	onActiveTabChange,
}) => {
	const [internalActiveTab, setInternalActiveTab] = useState<ItAdminTabId>(initialTab);
	const activeTab = controlledActiveTab ?? internalActiveTab;
	const setActiveTab = (next: ItAdminTabId) => {
		if (controlledActiveTab === undefined) {
			setInternalActiveTab(next);
		}
		onActiveTabChange?.(next);
	};

	return (
		<div className="space-y-4" data-testid="it-admin-console-section">
			<DenteCard
				title="Инженерная консоль администратора"
				subtitle="Крипто-сейф интеграций, клонирование конфигурации филиалов, очереди и системная диагностика"
				headerActions={
					<CopilotContextActionButton
						variant="secondary"
						size="sm"
						label="Проверить систему"
						shortLabel="Ассистент"
						iconOnlyOnMobile
						title="Спросить ассистента по очередям, сети и резервным копиям"
						prompt={`Проанализируй состояние очередей, сети и резервных копий (филиалов: ${branches.length}, активный раздел консоли: ${activeTab}) и подскажи, что требует внимания.`}
						sourceView="settings"
						focusedEntity={{
							kind: "it_ops",
							id: activeTab,
							label: "Инженерная консоль администратора",
							summary: `Вкладка: ${activeTab}, филиалов: ${branches.length}, записей аудита: ${auditEntries.length}`,
						}}
						data-testid="btn-it-admin-ask-copilot"
					/>
				}
			>
				<div className="max-w-full">
					<DenteSegmented
						size="sm"
						mobileLayout="grid2"
						className="max-md:!grid max-md:!grid-cols-2 max-md:!overflow-visible [&_[role=tab]]:max-md:!whitespace-nowrap [&_[role=tab]]:max-md:min-h-[44px]"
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
								label: "Перенос настроек",
								shortLabel: "Перенос",
								icon: <GitBranch className="w-3.5 h-3.5 shrink-0" />,
								testId: "it-admin-tab-clone",
							},
							{
								value: "mcp",
								label: "Навыки помощника",
								shortLabel: "Навыки",
								icon: <Blocks className="w-3.5 h-3.5 shrink-0" />,
								testId: "it-admin-tab-mcp",
							},
							{
								value: "queues",
								label: "Очередь отправки",
								shortLabel: "Очередь",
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

			{activeTab === "vault" ? <ItAdminSecretsTab visibility={visibility} /> : null}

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

			{activeTab === "mcp" ? <ItAdminMcpAndSkillsTab /> : null}

			{activeTab === "queues" ? <ItAdminQueuesTab /> : null}

			{activeTab === "diagnostics" ? (
				<ItAdminDiagnosticsTab
					renderRegistryList={renderRegistryList}
					onOpenQueuesTab={() => setActiveTab("queues")}
				/>
			) : null}
		</div>
	);
};
