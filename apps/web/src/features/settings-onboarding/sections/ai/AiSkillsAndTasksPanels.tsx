/**
 * @file AiSkillsAndTasksPanels.tsx
 * @description Живые панели управления навыками, правилами, автоматическим подключением
 * разделов (Zero-Config Auto-Wiring) и регулярными заданиями ассистента поверх PG18.
 *
 * Инварианты: 0 хардкодных списков в локальном useState, 0 технического жаргона (8zg),
 * 0 MCP-тумблеров для врача, 1 Primary CTA максимум, 0 any / 0 silent catch.
 */

import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	AlertTriangle,
	Brain,
	CalendarClock,
	CheckCircle2,
	Link2,
	Play,
	Plus,
	RefreshCw,
	Search,
} from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
	DenteTextarea,
} from "../../../../components/ui";
import {
	createAgentRule,
	createScheduledAgentTask,
	fetchAgentRules,
	fetchAgentSkills,
	fetchScheduledAgentTasks,
	patchAgentRule,
	patchAgentSkill,
	patchScheduledAgentTask,
	runScheduledAgentTaskNow,
	searchConfiguratorSettings,
	upsertAgentSkill,
	type AgentRuleDto,
	type AgentSkillDto,
	type AgentScheduledTaskDto,
	type ConfiguratorSettingSearchItemDto,
} from "../../../../components/copilot/client/c1c4ConfiguratorApi";

export type AiSkillsPanelView = "skills_rules" | "connections" | "tasks";

export interface AiSkillsAndTasksPanelsProps {
	readonly view: AiSkillsPanelView;
	readonly getEffectiveSettingValue?: ((key: string) => unknown) | undefined;
}

const RULE_LAYER_LABELS_RU: Readonly<Record<AgentRuleDto["layer"], string>> = {
	platform_immutable: "Стандарт системы",
	org: "Правило клиники",
	branch: "Правило филиала",
	role: "Для вашей должности",
	user: "Персональное правило",
};

const TASK_PRESETS = [
	{ value: "30 8 * * 1-5", label: "По будням в 08:30 (перед сменой)" },
	{ value: "0 20 * * 1-5", label: "По будням в 20:00 (итоги дня)" },
	{ value: "0 23 * * *", label: "Ежедневно в 23:00 (вечерняя проверка)" },
	{ value: "0 * * * *", label: "Каждый час в рабочее время" },
] as const;

function formatHumanTaskSchedule(cronExpression: string): string {
	const trimmed = cronExpression.trim();
	const preset = TASK_PRESETS.find((item) => item.value === trimmed);
	if (preset) {
		return preset.label;
	}
	const parts = trimmed.split(/\s+/);
	if (parts.length === 5) {
		const [minute, hour, dom, month, dow] = parts;
		if (minute && hour && /^\d+$/.test(minute) && /^\d+$/.test(hour) && dom === "*" && month === "*") {
			const hh = hour.padStart(2, "0");
			const mm = minute.padStart(2, "0");
			if (dow === "1-5") return `По будням в ${hh}:${mm}`;
			if (dow === "*") return `Ежедневно в ${hh}:${mm}`;
		}
		if (hour && hour.startsWith("*/")) {
			const step = hour.slice(2);
			return `Каждые ${step} ч.`;
		}
	}
	return "По расписанию клиники";
}

function resolveClinicModuleDefinitions(
	getEffectiveSettingValue?: ((key: string) => unknown) | undefined,
): ReadonlyArray<{
	readonly id: string;
	readonly title: string;
	readonly enabledInClinic: boolean;
	readonly flagKeys: readonly string[];
}> {
	const isFlagOn = (key: string, defaultVal = true): boolean => {
		const raw = getEffectiveSettingValue?.(key);
		return typeof raw === "boolean" ? raw : defaultVal;
	};
	return [
		{
			id: "emr",
			title: "Медкарта и одонтограмма",
			enabledInClinic: true,
			flagKeys: ["emr", "odontogram", "clinical"],
		},
		{
			id: "schedule",
			title: "Расписание и кресла",
			enabledInClinic: true,
			flagKeys: ["schedule", "appointments", "recall"],
		},
		{
			id: "billing",
			title: "Прейскурант и смета",
			enabledInClinic: true,
			flagKeys: ["billing", "estimates", "loyalty"],
		},
		{
			id: "inventory",
			title: "Склад и техкарты",
			enabledInClinic: isFlagOn("inventory.enabled", true),
			flagKeys: ["inventory", "warehouse", "bom"],
		},
		{
			id: "imaging",
			title: "Снимки и рентген",
			enabledInClinic: isFlagOn("imaging.enabled", true),
			flagKeys: ["imaging", "radiology", "dicom"],
		},
		{
			id: "cash",
			title: "Касса и возвраты",
			enabledInClinic: isFlagOn("billing.kkt_enabled", true),
			flagKeys: ["cash", "kkt", "refunds"],
		},
	];
}

export const AiSkillsAndTasksPanels: React.FC<AiSkillsAndTasksPanelsProps> = ({
	view,
	getEffectiveSettingValue,
}) => {
	const queryClient = useQueryClient();
	const [newRuleTitle, setNewRuleTitle] = useState("");
	const [newRuleBody, setNewRuleBody] = useState("");
	const [showRuleForm, setShowRuleForm] = useState(false);

	const [newTaskTitle, setNewTaskTitle] = useState("");
	const [newTaskPrompt, setNewTaskPrompt] = useState("");
	const [newTaskCron, setNewTaskCron] = useState<string>(TASK_PRESETS[0].value);
	const [showTaskForm, setShowTaskForm] = useState(false);

	const [settingsSearchQuery, setSettingsSearchQuery] = useState("");
	const [settingsSearchResults, setSettingsSearchResults] = useState<
		readonly ConfiguratorSettingSearchItemDto[] | null
	>(null);
	const [settingsSearchError, setSettingsSearchError] = useState<string | null>(null);

	const searchSettingsMutation = useMutation({
		mutationFn: (q: string) => searchConfiguratorSettings(q, 10),
		onSuccess: (items) => {
			setSettingsSearchError(null);
			setSettingsSearchResults(items);
		},
		onError: (err: unknown) => {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось найти параметры клиники. Попробуйте повторить запрос.";
			setSettingsSearchError(msg);
			showToast(msg, "error");
		},
	});

	const skillsQuery = useQuery({
		queryKey: ["c1c4", "agent", "skills"],
		queryFn: () => fetchAgentSkills(),
		enabled: view === "skills_rules" || view === "connections",
		retry: false,
	});

	const rulesQuery = useQuery({
		queryKey: ["c1c4", "agent", "rules"],
		queryFn: () => fetchAgentRules(),
		enabled: view === "skills_rules",
		retry: false,
	});

	const tasksQuery = useQuery({
		queryKey: ["c1c4", "agent", "scheduled-tasks"],
		queryFn: () => fetchScheduledAgentTasks(),
		enabled: view === "tasks",
		retry: false,
	});

	const toggleSkillMutation = useMutation({
		mutationFn: async (skill: AgentSkillDto) => {
			const nextEnabled = !skill.isEnabled;
			if (skill.id) {
				return patchAgentSkill(skill.id, { isEnabled: nextEnabled });
			}
			return upsertAgentSkill({
				slug: skill.slug,
				title: skill.title,
				description: skill.description || skill.title,
				scopeType: "organization",
				scopeId: skill.scopeId ?? null,
				activationMode: skill.activationMode,
				instructionMd: skill.instructionMd || skill.description || skill.title,
				bundleFiles: skill.bundleFiles.map((f) => ({
					path: f.path,
					category: f.category,
					content: f.content,
				})),
				autoWiringRule: skill.autoWiringRule,
				isEnabled: nextEnabled,
			});
		},
		onSuccess: (updated) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "skills"] });
			showToast(
				updated.isEnabled ? `Навык «${updated.title}» включён` : `Навык «${updated.title}» отключён`,
				"success",
			);
		},
		onError: (err: unknown) => {
			showToast(
				err instanceof Error ? err.message : "Не удалось обновить состояние навыка",
				"error",
			);
		},
	});

	const toggleRuleMutation = useMutation({
		mutationFn: (rule: AgentRuleDto) => {
			if (!rule.id) {
				return createAgentRule({
					layer: "org",
					scopeId: null,
					title: rule.title,
					ruleMarkdown: rule.ruleMarkdown,
					activationMode: rule.activationMode,
					contextMatchers: [...rule.contextMatchers],
					source: "owner_custom",
					isEnabled: !rule.isEnabled,
					reviewedByOwner: true,
				});
			}
			return patchAgentRule(rule.id, { isEnabled: !rule.isEnabled });
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "rules"] });
			showToast("Правило ассистента обновлено", "success");
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось изменить правило", "error");
		},
	});

	const createRuleMutation = useMutation({
		mutationFn: () =>
			createAgentRule({
				layer: "org",
				scopeId: null,
				title: newRuleTitle.trim(),
				ruleMarkdown: newRuleBody.trim(),
				activationMode: "always_on",
				contextMatchers: [],
				source: "owner_custom",
				isEnabled: true,
				reviewedByOwner: true,
			}),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "rules"] });
			setNewRuleTitle("");
			setNewRuleBody("");
			setShowRuleForm(false);
			showToast("Новое правило клиники сохранено", "success");
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось сохранить правило", "error");
		},
	});

	const toggleTaskMutation = useMutation({
		mutationFn: (task: AgentScheduledTaskDto) =>
			patchScheduledAgentTask(task.id, { isEnabled: !task.isEnabled }),
		onSuccess: (updated) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "scheduled-tasks"] });
			showToast(
				updated.isEnabled ? "Автозадание включено" : "Автозадание приостановлено",
				"success",
			);
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось обновить задание", "error");
		},
	});

	const runTaskMutation = useMutation({
		mutationFn: (taskId: string) => runScheduledAgentTaskNow(taskId),
		onSuccess: (outcome) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "scheduled-tasks"] });
			showToast(outcome.summaryRu || "Проверка задания выполнена", "success");
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось выполнить задание", "error");
		},
	});

	const createTaskMutation = useMutation({
		mutationFn: () =>
			createScheduledAgentTask({
				title: newTaskTitle.trim(),
				cronExpression: newTaskCron,
				sqlPrecheckKey: null,
				promptTemplate: newTaskPrompt.trim(),
				skillId: null,
				maxCostKopecksPerRun: 500,
				maxDailyCostKopecks: 5000,
				isEnabled: true,
			}),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "scheduled-tasks"] });
			setNewTaskTitle("");
			setNewTaskPrompt("");
			setShowTaskForm(false);
			showToast("Регулярное автозадание создано", "success");
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось создать задание", "error");
		},
	});

	const moduleStatuses = useMemo(() => {
		const skills = skillsQuery.data ?? [];
		const modules = resolveClinicModuleDefinitions(getEffectiveSettingValue);
		return modules.map((mod) => {
			const matchedSkills = skills.filter((s) => {
				if (!s.autoWiredActive) return false;
				const flags = s.autoWiringRule.requiredFeatureFlags ?? [];
				const settingKeys = s.autoWiringRule.requiredSettingKeys ?? [];
				return (
					flags.some((f) => mod.flagKeys.some((k) => f.toLowerCase().includes(k))) ||
					settingKeys.some((sk) => mod.flagKeys.some((k) => sk.toLowerCase().includes(k)))
				);
			});
			return {
				...mod,
				activeSkillsCount: matchedSkills.length,
			};
		});
	}, [getEffectiveSettingValue, skillsQuery.data]);

	if (view === "skills_rules") {
		const skills = skillsQuery.data ?? [];
		const rules = rulesQuery.data ?? [];

		return (
			<div className="space-y-4" data-testid="ai-skills-rules-panel">
				<DenteCard padding="md" className="space-y-3" data-testid="ai-settings-search-panel">
					<div>
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Поиск параметров клиники для ассистента
						</h4>
						<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
							Найдите нужный параметр клиники, чтобы проверить его текущее значение и область действия.
						</p>
					</div>
					<form
						className="flex flex-col sm:flex-row gap-2"
						onSubmit={(e) => {
							e.preventDefault();
							searchSettingsMutation.mutate(settingsSearchQuery);
						}}
					>
						<div className="flex-1 min-w-0">
							<DenteInput
								value={settingsSearchQuery}
								onChange={(e) => setSettingsSearchQuery(e.target.value)}
								placeholder="Например: напоминания, расписание, касса..."
								data-testid="ai-settings-search-input"
							/>
						</div>
						<DenteButton
							type="submit"
							variant="secondary"
							size="sm"
							loading={searchSettingsMutation.isPending}
							data-testid="ai-settings-search-submit"
							className="max-md:min-h-[44px] shrink-0"
							leftIcon={<Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Найти</span>
						</DenteButton>
					</form>
					{settingsSearchError ? (
						<div
							role="alert"
							className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)] flex items-center justify-between gap-2"
						>
							<span>{settingsSearchError}</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => searchSettingsMutation.mutate(settingsSearchQuery)}
							>
								<span>Повторить</span>
							</DenteButton>
						</div>
					) : null}
					{settingsSearchResults !== null ? (
						settingsSearchResults.length === 0 ? (
							<div className="text-xs text-[var(--ink-muted)]">
								Подходящие параметры не найдены — попробуйте другое слово.
							</div>
						) : (
							<div className="space-y-2">
								{settingsSearchResults.map((item) => (
									<div
										key={item.key}
										className="rounded-lg bg-[var(--paper-soft)] px-3 py-2 space-y-0.5"
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="text-xs font-semibold text-[var(--ink)]">
												{item.titleRu}
											</span>
											<DenteBadge tone="neutral">{item.section}</DenteBadge>
										</div>
										<p className="text-xs text-[var(--ink-muted)] m-0 leading-snug">
											{item.descriptionRu}
										</p>
									</div>
								))}
							</div>
						)
					) : null}
				</DenteCard>

				<DenteCard padding="md" className="space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<Brain className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
								Активные навыки и клинические правила ассистента
							</h4>
						</div>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							className="max-md:min-h-[44px]"
							onClick={() => {
								void skillsQuery.refetch();
								void rulesQuery.refetch();
							}}
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Обновить</span>
						</DenteButton>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Настройте, какие клинические задачи ассистент может предлагать у кресла врача.
					</p>

					{skillsQuery.isError ? (
						<div
							role="alert"
							className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)] flex items-center justify-between gap-2"
						>
							<div className="flex items-center gap-2">
								<AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
								<span>Не удалось загрузить навыки клиники из базы.</span>
							</div>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								className="max-md:min-h-[44px]"
								onClick={() => void skillsQuery.refetch()}
							>
								<span>Повторить</span>
							</DenteButton>
						</div>
					) : skillsQuery.isLoading ? (
						<div className="text-xs text-[var(--ink-muted)] py-3">Загружаем каталог навыков...</div>
					) : skills.length === 0 ? (
						<div className="text-xs text-[var(--ink-muted)] py-3">
							Навыки клиники ещё не добавлены.
						</div>
					) : (
						<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
							{skills.map((skill) => (
								<div
									key={skill.id ?? skill.slug}
									data-testid={`ai-skill-card-${skill.slug}`}
									className={[
										"p-3.5 rounded-xl flex flex-col justify-between gap-3 transition-colors",
										skill.isEnabled
											? "bg-[var(--teal-surface,var(--paper-soft))]"
											: "bg-[var(--paper-soft)]",
									].join(" ")}
								>
									<div className="space-y-1.5">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="text-sm font-semibold text-[var(--ink)]">
												{skill.title}
											</span>
											<div className="flex items-center gap-1.5">
												{skill.autoWiredActive ? (
													<DenteBadge tone="info">Автоподключение</DenteBadge>
												) : null}
												<DenteBadge tone={skill.isEnabled ? "success" : "neutral"}>
													{skill.isEnabled ? "Активен" : "Выключен"}
												</DenteBadge>
											</div>
										</div>
										<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
											{skill.description}
										</p>
									</div>
									<div className="flex items-center justify-between gap-2 pt-1">
										<span className="text-xs text-[var(--ink-muted)]">
											{skill.activationMode === "always_on"
												? "Всегда активен"
												: skill.activationMode === "context_matched"
													? "По контексту приёма"
													: skill.activationMode === "model_decision"
														? "По ситуации в приёме"
														: "По запросу врача"}
										</span>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={toggleSkillMutation.isPending}
											onClick={() => toggleSkillMutation.mutate(skill)}
											className="max-md:min-h-[44px]"
										>
											<span>{skill.isEnabled ? "Выключить" : "Включить"}</span>
										</DenteButton>
									</div>
								</div>
							))}
						</div>
					)}
				</DenteCard>

				<DenteCard padding="md" className="space-y-3" data-testid="ai-rules-list-panel">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div>
							<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
								Правила работы ассистента в клинике
							</h4>
							<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
								Стандарты общения, оформления записей и проверки противопоказаний.
							</p>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setShowRuleForm((prev) => !prev)}
							className="max-md:min-h-[44px]"
							leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>{showRuleForm ? "Скрыть форму" : "Добавить правило"}</span>
						</DenteButton>
					</div>

					{showRuleForm ? (
						<div className="rounded-xl bg-[var(--paper-soft)] p-3.5 space-y-2.5">
							<DenteInput
								value={newRuleTitle}
								onChange={(e) => setNewRuleTitle(e.target.value)}
								placeholder="Название правила (например: Краткий формат протокола)"
							/>
							<DenteTextarea
								value={newRuleBody}
								onChange={(e) => setNewRuleBody(e.target.value)}
								rows={3}
								placeholder="Опишите простыми словами, чего придерживаться ассистенту..."
							/>
							<div className="flex justify-end gap-2">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="max-md:min-h-[44px]"
									loading={createRuleMutation.isPending}
									onClick={() => {
										if (!newRuleTitle.trim() || !newRuleBody.trim()) {
											showToast("Укажите название и текст правила", "warning");
											return;
										}
										createRuleMutation.mutate();
									}}
								>
									<span>Сохранить правило</span>
								</DenteButton>
							</div>
						</div>
					) : null}

					{rulesQuery.isLoading ? (
						<div className="text-xs text-[var(--ink-muted)] py-2">
							Загружаем правила клиники...
						</div>
					) : rules.length === 0 ? (
						<div className="text-xs text-[var(--ink-muted)] py-2">
							Действуют базовые стандарты клиники.
						</div>
					) : (
						<div className="space-y-2">
							{rules.map((rule) => (
								<div
									key={rule.id ?? `${rule.layer}:${rule.title}`}
									className="p-3 rounded-xl bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
								>
									<div className="space-y-1 min-w-0">
										<div className="flex flex-wrap items-center gap-2">
											<span className="text-sm font-medium text-[var(--ink)]">
												{rule.title}
											</span>
											<DenteBadge tone="neutral">
												{RULE_LAYER_LABELS_RU[rule.layer]}
											</DenteBadge>
										</div>
										<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
											{rule.ruleMarkdown}
										</p>
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={toggleRuleMutation.isPending}
										onClick={() => toggleRuleMutation.mutate(rule)}
										className="max-md:min-h-[44px] shrink-0"
									>
										<span>{rule.isEnabled ? "Отключить" : "Включить"}</span>
									</DenteButton>
								</div>
							))}
						</div>
					)}
				</DenteCard>
			</div>
		);
	}

	if (view === "connections") {
		return (
			<DenteCard padding="md" className="space-y-3" data-testid="ai-connections-panel">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<Link2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Подключённые разделы клиники
						</h4>
					</div>
					<DenteBadge tone="success">Автоматическая связка</DenteBadge>
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					Навыки и подсказки ассистента подключаются автоматически, когда нужный раздел клиники активен.
					Отдельная ручная настройка связей не требуется.
				</p>
				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
					{moduleStatuses.map((mod) => (
						<div
							key={mod.id}
							data-testid={`ai-autowiring-module-${mod.id}`}
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2"
						>
							<div className="min-w-0">
								<div className="text-xs font-semibold text-[var(--ink)] truncate">
									{mod.title}
								</div>
								<div className="text-xs text-[var(--ink-muted)] mt-0.5">
									{mod.enabledInClinic
										? mod.activeSkillsCount > 0
											? `Подключено · навыков: ${mod.activeSkillsCount}`
											: "Подключено автоматически"
										: "Раздел отключён в настройках"}
								</div>
							</div>
							<CheckCircle2
								className={`w-4 h-4 shrink-0 ${
									mod.enabledInClinic ? "text-[var(--primary-text)]" : "text-[var(--ink-muted)]"
								}`}
								aria-hidden="true"
							/>
						</div>
					))}
				</div>
			</DenteCard>
		);
	}

	const tasks = tasksQuery.data ?? [];
	return (
		<DenteCard padding="md" className="space-y-3" data-testid="ai-scheduled-tasks-panel">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<div className="flex items-center gap-2">
						<CalendarClock className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Регулярные автозадания клиники
						</h4>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
						Выполняются по часовому поясу клиники без отвлечения врача во время приёма.
					</p>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setShowTaskForm((prev) => !prev)}
					className="max-md:min-h-[44px]"
					leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				>
					<span>{showTaskForm ? "Скрыть" : "Новое задание"}</span>
				</DenteButton>
			</div>

			{showTaskForm ? (
				<div className="rounded-xl bg-[var(--paper-soft)] p-3.5 space-y-2.5">
					<DenteInput
						value={newTaskTitle}
						onChange={(e) => setNewTaskTitle(e.target.value)}
						placeholder="Название задания (например: Сводка утренней смены)"
					/>
					<DenteSelect
						ariaLabel="Периодичность выполнения задания"
						value={newTaskCron}
						onChange={setNewTaskCron}
						options={TASK_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
					/>
					<DenteTextarea
						value={newTaskPrompt}
						onChange={(e) => setNewTaskPrompt(e.target.value)}
						rows={2}
						placeholder="Что нужно проверять и присылать администратору или врачу?"
					/>
					<div className="flex justify-end">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="max-md:min-h-[44px]"
							loading={createTaskMutation.isPending}
							onClick={() => {
								if (!newTaskTitle.trim() || !newTaskPrompt.trim()) {
									showToast("Заполните название и описание задания", "warning");
									return;
								}
								createTaskMutation.mutate();
							}}
						>
							<span>Создать автозадание</span>
						</DenteButton>
					</div>
				</div>
			) : null}

			{tasksQuery.isError ? (
				<div
					role="alert"
					className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)] flex items-center justify-between gap-2"
				>
					<span>Не удалось загрузить регулярные задания.</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="max-md:min-h-[44px]"
						onClick={() => void tasksQuery.refetch()}
					>
						<span>Повторить</span>
					</DenteButton>
				</div>
			) : tasksQuery.isLoading ? (
				<div className="text-xs text-[var(--ink-muted)] py-3">Загружаем расписание заданий...</div>
			) : tasks.length === 0 ? (
				<div className="text-xs text-[var(--ink-muted)] py-3">
					Активных регулярных заданий пока нет.
				</div>
			) : (
				<div className="space-y-2.5">
					{tasks.map((task) => (
						<div
							key={task.id}
							data-testid={`ai-scheduled-task-${task.id}`}
							className="p-3.5 rounded-xl bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
						>
							<div className="space-y-1 flex-1 min-w-0">
								<div className="flex flex-wrap items-center gap-2">
									<span className="text-sm font-semibold text-[var(--ink)]">
										{task.title}
									</span>
									<DenteBadge tone="neutral">
										{formatHumanTaskSchedule(task.cronExpression)}
									</DenteBadge>
									{task.lastStatus ? (
										<DenteBadge
											tone={
												task.lastStatus === "ok"
													? "success"
													: task.lastStatus === "failed"
														? "danger"
														: "neutral"
											}
										>
											{task.lastStatus === "ok"
												? "Выполнено"
												: task.lastStatus === "failed"
													? "Требует внимания"
													: task.lastStatus === "skipped_no_anomalies"
														? "Без замечаний"
														: "Приостановлено"}
										</DenteBadge>
									) : null}
								</div>
								<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
									{task.lastSummaryRu || task.promptTemplate}
								</p>
							</div>
							<div className="flex flex-wrap items-center gap-2 shrink-0">
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									loading={runTaskMutation.isPending}
									onClick={() => runTaskMutation.mutate(task.id)}
									className="max-md:min-h-[44px]"
									leftIcon={<Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									<span>Проверить</span>
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={toggleTaskMutation.isPending}
									onClick={() => toggleTaskMutation.mutate(task)}
									className="max-md:min-h-[44px]"
								>
									<span>{task.isEnabled ? "Отключить" : "Включить"}</span>
								</DenteButton>
							</div>
						</div>
					))}
				</div>
			)}
		</DenteCard>
	);
};
