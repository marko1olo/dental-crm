import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileText, History, RotateCcw } from "lucide-react";
import {
	buildConfigAuditSummaryLineRu,
	formatBranchNameLabelRu,
	formatConfigAuditSnapshotMarkdown,
	formatConfigSettingValueRu,
	isConfigAuditSensitiveKey,
	SETTINGS_BY_KEY,
	type ConfigAuditSnapshot,
	type ConfigAuditSnapshotDiffItem,
} from "@dental/shared/settings";
import { showToast } from "../../../components/GlobalToast";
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
	readonly auditSnapshots?: readonly ConfigAuditSnapshot[] | undefined;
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

const ROLE_MATRIX_SETTING_KEY = "team.rbac.role_matrix_overrides";

function resolveSettingTitleRu(settingKey: string): string {
	if (settingKey === ROLE_MATRIX_SETTING_KEY) {
		return "Матрица прав ролей";
	}
	return SETTINGS_BY_KEY.get(settingKey)?.titleRu ?? settingKey;
}

function formatAuditValue(
	val: unknown,
	isSecret: boolean,
	settingKey: string,
): string {
	if (isSecret || isConfigAuditSensitiveKey(settingKey)) return "Скрыто";
	if (settingKey === ROLE_MATRIX_SETTING_KEY) {
		return val === null || val === undefined ? "Прежние правила" : "Обновлена";
	}
	return formatConfigSettingValueRu(val, {
		isSecret: false,
		emptyLabel: "По умолчанию",
	});
}

function formatMomentRu(iso: string): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return parsed.toLocaleString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

type HistoryDisplayItem =
	| {
			readonly kind: "single";
			readonly entry: SettingsAuditLogEntryDto;
	  }
	| {
			readonly kind: "clone_batch";
			readonly batchId: string;
			readonly entries: readonly SettingsAuditLogEntryDto[];
			readonly snapshot: ConfigAuditSnapshot;
	  };

function buildCloneBatchSnapshot(
	batchId: string,
	groupEntries: readonly SettingsAuditLogEntryDto[],
): ConfigAuditSnapshot {
	const first = groupEntries[0];
	const targetScope: "org" | "branch" =
		first?.scopeType === "branch" ? "branch" : "org";
	const targetClinicId = targetScope === "branch" ? (first?.scopeId ?? null) : null;

	const added: ConfigAuditSnapshotDiffItem[] = [];
	const changed: ConfigAuditSnapshotDiffItem[] = [];
	let roleMatrixUpdated = false;
	let revertedAt: string | null = null;
	let revertBatchId: string | null = null;

	for (const entry of groupEntries) {
		if (entry.revertedAt && !revertedAt) {
			revertedAt = entry.revertedAt;
			revertBatchId = entry.revertBatchId ?? null;
		}
		if (entry.settingKey === ROLE_MATRIX_SETTING_KEY) {
			roleMatrixUpdated = true;
			continue;
		}
		if (entry.isSecret || isConfigAuditSensitiveKey(entry.settingKey)) {
			continue;
		}
		const def = SETTINGS_BY_KEY.get(entry.settingKey);
		const item: ConfigAuditSnapshotDiffItem = {
			key: entry.settingKey,
			titleRu: def?.titleRu ?? entry.settingKey,
			section: def?.section ?? "clinic",
			subsection: def?.subsection ?? "general",
			riskLevel:
				def &&
				(def.section === "team" ||
					def.section === "finance" ||
					def.section === "clinical" ||
					def.section === "it_admin" ||
					Boolean(def.impactWarningRu))
					? "critical"
					: "safe",
			beforeValue: entry.oldValueJson,
			afterValue: entry.newValueJson,
			beforeTextRu: formatAuditValue(entry.oldValueJson, entry.isSecret, entry.settingKey),
			afterTextRu: formatAuditValue(entry.newValueJson, entry.isSecret, entry.settingKey),
		};
		if (entry.oldValueJson === null) {
			added.push(item);
		} else {
			changed.push(item);
		}
	}

	const summaryLineRu = buildConfigAuditSummaryLineRu({
		targetScope,
		targetBranchName: null,
		added,
		changed,
		roleMatrixUpdated,
	});

	return {
		batchId,
		targetScope,
		targetClinicId,
		targetBranchName: null,
		sourceOrganizationName: "Текущая организация",
		sourceBranchName: null,
		actorUserId: first?.actorUserId ?? null,
		actorDisplayName: first?.actorDisplayName ?? null,
		appliedAt: first?.createdAt ?? new Date().toISOString(),
		appliedCount: added.length + changed.length,
		roleMatrixUpdated,
		revertedAt,
		revertBatchId,
		reason: first?.reason ?? null,
		summaryLineRu,
		added,
		changed,
		skippedProtectedCount: 0,
	};
}

function downloadSnapshotMarkdown(snapshot: ConfigAuditSnapshot): void {
	const markdown = formatConfigAuditSnapshotMarkdown(snapshot);
	const fileName = `dente-config-diff-${snapshot.appliedAt.slice(0, 10)}.md`;
	if (typeof window !== "undefined" && typeof document !== "undefined") {
		const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		try {
			const link = document.createElement("a");
			link.href = url;
			link.download = fileName;
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
		} finally {
			URL.revokeObjectURL(url);
		}
	}
	showToast(`Отчёт изменений сохранён: ${fileName}`, "success");
}

export const SettingsAuditHistoryPanel: React.FC<SettingsAuditHistoryPanelProps> = ({
	entries,
	isLoading,
	isRollingBack,
	onRollbackBatch,
	auditSnapshots = [],
}) => {
	const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);

	const snapshotByBatchId = useMemo(() => {
		const map = new Map<string, ConfigAuditSnapshot>();
		for (const s of auditSnapshots) {
			map.set(s.batchId, s);
		}
		return map;
	}, [auditSnapshots]);

	const displayItems = useMemo<readonly HistoryDisplayItem[]>(() => {
		const items: HistoryDisplayItem[] = [];
		const cloneGroups = new Map<string, SettingsAuditLogEntryDto[]>();
		const cloneInserted = new Set<string>();

		for (const entry of entries) {
			if (entry.changeSource === "branch_clone") {
				const bucket = cloneGroups.get(entry.batchId);
				if (bucket) {
					bucket.push(entry);
				} else {
					cloneGroups.set(entry.batchId, [entry]);
				}
			}
		}

		for (const entry of entries) {
			if (entry.changeSource === "branch_clone") {
				if (cloneInserted.has(entry.batchId)) continue;
				cloneInserted.add(entry.batchId);
				const groupEntries = cloneGroups.get(entry.batchId) ?? [entry];
				const resolvedSnapshot =
					snapshotByBatchId.get(entry.batchId) ??
					buildCloneBatchSnapshot(entry.batchId, groupEntries);
				items.push({
					kind: "clone_batch",
					batchId: entry.batchId,
					entries: groupEntries,
					snapshot: resolvedSnapshot,
				});
			} else {
				items.push({ kind: "single", entry });
			}
		}

		return items;
	}, [entries, snapshotByBatchId]);

	return (
		<DenteCard
			title="История изменений настроек"
			subtitle="Журнал правок параметров клиники и клонирования конфигурации с возможностью отката"
		>
			{isLoading ? (
				<div className="py-8 text-sm text-[var(--ink-muted)] text-center">
					Загрузка истории изменений...
				</div>
			) : displayItems.length === 0 ? (
				<DenteEmptyState
					icon={<History className="w-10 h-10" />}
					title="История изменений пока пуста"
					description="После изменения параметров здесь появятся записи с возможностью быстрого отката."
				/>
			) : (
				<div className="space-y-2.5" data-testid="settings-audit-history-list">
					{displayItems.map((item) => {
						if (item.kind === "clone_batch") {
							const { batchId, entries: groupEntries, snapshot } = item;
							const canRollback = groupEntries.some(
								(e) => e.revertedAt === null && !e.isSecret,
							);
							const allReverted = groupEntries.every((e) => e.revertedAt !== null);
							const isExpanded = expandedBatchId === batchId;
							const detailItems = [...snapshot.changed, ...snapshot.added];

							const targetBadgeLabel =
								snapshot.targetScope === "branch" && snapshot.targetBranchName
									? formatBranchNameLabelRu(snapshot.targetBranchName)
									: "Вся организация";

							return (
								<div
									key={`clone-${batchId}`}
									className="rounded-xl bg-[var(--paper-soft)]/70 p-3.5 space-y-2.5"
									data-testid={`history-clone-batch-${batchId}`}
								>
									<div className="flex flex-wrap items-start justify-between gap-2">
										<div className="min-w-0 flex-1 space-y-1">
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-sm font-semibold text-[var(--ink)]">
													{snapshot.reason ?? targetBadgeLabel}
												</span>
												<DenteBadge tone="neutral">{targetBadgeLabel}</DenteBadge>
												<DenteBadge tone="accent">
													Изменений: {snapshot.appliedCount + (snapshot.roleMatrixUpdated ? 1 : 0)}
												</DenteBadge>
												{snapshot.roleMatrixUpdated ? (
													<DenteBadge tone="neutral">Права ролей</DenteBadge>
												) : null}
												{allReverted ? (
													<DenteBadge tone="warning">Откачено</DenteBadge>
												) : null}
											</div>
											<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
												<span>{formatMomentRu(snapshot.appliedAt)}</span>
												{snapshot.actorDisplayName ? (
													<>
														<span>•</span>
														<span>{snapshot.actorDisplayName}</span>
													</>
												) : null}
											</div>
										</div>
									</div>

									<p
										className="m-0 text-xs text-[var(--ink)] leading-relaxed break-words"
										data-testid={`history-clone-summary-${batchId}`}
									>
										{snapshot.summaryLineRu}
									</p>

									{isExpanded ? (
										<div
											className="pt-2 border-t border-[var(--line)] space-y-1.5"
											data-testid={`history-clone-details-${batchId}`}
										>
											{detailItems.map((diff) => (
												<div
													key={diff.key}
													className="rounded-lg bg-[var(--paper)] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
												>
													<div className="flex flex-wrap items-center gap-2 min-w-0">
														<span className="font-medium text-[var(--ink)]">
															{diff.titleRu}
														</span>
														<DenteBadge
															tone={diff.riskLevel === "critical" ? "warning" : "success"}
														>
															{diff.riskLevel === "critical"
																? "Критическое"
																: "Безопасное"}
														</DenteBadge>
													</div>
													<span className="text-[var(--ink-muted)] break-words">
														Было: {diff.beforeTextRu} → Стало:{" "}
														<strong className="text-[var(--ink)]">
															{diff.afterTextRu}
														</strong>
													</span>
												</div>
											))}
											{snapshot.roleMatrixUpdated ? (
												<div className="rounded-lg bg-[var(--paper)] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
													<div className="flex flex-wrap items-center gap-2 min-w-0">
														<span className="font-medium text-[var(--ink)]">
															Матрица прав ролей
														</span>
														<DenteBadge tone="warning">Критическое</DenteBadge>
													</div>
													<span className="text-[var(--ink-muted)]">
														Было: Прежние правила → Стало:{" "}
														<strong className="text-[var(--ink)]">
															Обновлена
														</strong>
													</span>
												</div>
											) : null}
										</div>
									) : null}

									<div className="flex flex-wrap items-center gap-2">
										{detailItems.length > 0 || snapshot.roleMatrixUpdated ? (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() =>
													setExpandedBatchId((prev) =>
														prev === batchId ? null : batchId,
													)
												}
												data-testid={`btn-toggle-history-clone-${batchId}`}
												leftIcon={
													isExpanded ? (
														<ChevronDown className="w-3.5 h-3.5 shrink-0" />
													) : (
														<ChevronRight className="w-3.5 h-3.5 shrink-0" />
													)
												}
											>
												{isExpanded ? "Скрыть детали" : "Детали"}
											</DenteButton>
										) : null}

										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => downloadSnapshotMarkdown(snapshot)}
											data-testid={`btn-export-history-clone-${batchId}`}
											leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />}
										>
											Скачать отчёт
										</DenteButton>

										{canRollback ? (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												loading={isRollingBack}
												onClick={() => void onRollbackBatch(batchId)}
												data-testid={`btn-rollback-batch-${batchId}`}
												leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
											>
												Откатить
											</DenteButton>
										) : null}
									</div>
								</div>
							);
						}

						const { entry } = item;
						const title = resolveSettingTitleRu(entry.settingKey);
						const canRollback = entry.revertedAt === null && !entry.isSecret;
						return (
							<div
								key={entry.id}
								className="rounded-xl bg-[var(--paper-soft)]/50 p-3 flex flex-wrap items-center justify-between gap-3"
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
											Было: {formatAuditValue(entry.oldValueJson, entry.isSecret, entry.settingKey)}
										</span>
										<span>•</span>
										<span>
											Стало: {formatAuditValue(entry.newValueJson, entry.isSecret, entry.settingKey)}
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
