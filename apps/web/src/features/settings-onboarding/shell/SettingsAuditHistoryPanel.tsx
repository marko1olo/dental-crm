import React from "react";
import { History, RotateCcw } from "lucide-react";
import { SETTINGS_BY_KEY } from "@dental/shared/settings";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
} from "../../../components/ui/index.js";
import type { SettingsAuditLogEntryDto } from "./useSettingsV2.js";

export interface SettingsAuditHistoryPanelProps {
	readonly entries: readonly SettingsAuditLogEntryDto[];
	readonly isLoading: boolean;
	readonly isRollingBack: boolean;
	readonly onRollbackBatch: (batchId: string) => void | Promise<void>;
}

const SOURCE_LABELS: Readonly<Record<string, string>> = {
	ui: "Интерфейс",
	onboarding: "Быстрый старт",
	ai_copilot: "ИИ-ассистент",
	json_import: "Импорт конфигурации",
	branch_clone: "Клонирование филиала",
	rollback: "Откат изменений",
	api: "Внешний запрос",
};

function formatAuditValue(val: unknown, isSecret: boolean): string {
	if (isSecret) return "Скрыто";
	if (val === null || val === undefined) return "По умолчанию";
	if (typeof val === "boolean") return val ? "Включено" : "Выключено";
	if (typeof val === "string" || typeof val === "number") return String(val);
	return JSON.stringify(val);
}

export const SettingsAuditHistoryPanel: React.FC<SettingsAuditHistoryPanelProps> = ({
	entries,
	isLoading,
	isRollingBack,
	onRollbackBatch,
}) => {
	return (
		<DenteCard
			title="История изменений настроек"
			subtitle="Журнал правок параметров клиники с возможностью отката"
		>
			{isLoading ? (
				<div className="py-8 text-sm text-[var(--ink-muted)] text-center">
					Загрузка истории изменений...
				</div>
			) : entries.length === 0 ? (
				<DenteEmptyState
					icon={<History className="w-10 h-10" />}
					title="История изменений пока пуста"
					description="После изменения параметров здесь появятся записи с возможностью быстрого отката."
				/>
			) : (
				<div className="space-y-2.5" data-testid="settings-audit-history-list">
					{entries.map((entry) => {
						const def = SETTINGS_BY_KEY.get(entry.settingKey);
						const title = def?.titleRu ?? entry.settingKey;
						const canRollback = entry.revertedAt === null && !entry.isSecret;
						return (
							<div
								key={entry.id}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 flex flex-wrap items-center justify-between gap-3"
							>
								<div className="min-w-0 flex-1 space-y-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-sm font-medium text-[var(--ink)]">
											{title}
										</span>
										<DenteBadge tone="neutral">
											{SOURCE_LABELS[entry.changeSource] ?? entry.changeSource}
										</DenteBadge>
										{entry.revertedAt ? (
											<DenteBadge tone="warning">Откачено</DenteBadge>
										) : null}
									</div>
									<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
										<span>
											Было: {formatAuditValue(entry.oldValueJson, entry.isSecret)}
										</span>
										<span>•</span>
										<span>
											Стало: {formatAuditValue(entry.newValueJson, entry.isSecret)}
										</span>
										{entry.actorDisplayName ? (
											<>
												<span>•</span>
												<span>{entry.actorDisplayName}</span>
											</>
										) : null}
									</div>
								</div>

								{canRollback ? (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={isRollingBack}
										onClick={() => void onRollbackBatch(entry.batchId)}
										data-testid={`btn-rollback-batch-${entry.batchId}`}
										leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
									>
										Откатить
									</DenteButton>
								) : null}
							</div>
						);
					})}
				</div>
			)}
		</DenteCard>
	);
};
