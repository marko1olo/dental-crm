/**
 * @file ItAdminMcpInspectorAndTasks.tsx
 * @description Дочерние вкладки IT-Admin MCP Hub:
 * - Инспектор MCP-сервера (инструменты Eager/Lazy, ресурсы, промпты, instructionsMd)
 * - Кастомные навыки SKILL.md и хуки clinic_agent_hooks
 * - Регламентные задания (SQL Pre-Check) и учёт расхода по ведрам (DenteMoney)
 */

import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	BookOpen,
	CalendarClock,
	Coins,
	FileCode2,
	FolderOpen,
	MessageSquareCode,
	Play,
	Plus,
	Save,
	Wrench,
} from "lucide-react";
import {
	SQL_PRECHECK_ALLOWLIST_KEYS,
	SqlPrecheckKeySchema,
	type SqlPrecheckKey,
} from "@dental/shared";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteMoney,
	DenteSelect,
	DenteTextarea,
	DenteVirtualTable,
} from "../../../../components/ui";
import {
	callMcpServerTool,
	createAgentHook,
	createScheduledAgentTask,
	patchAgentHook,
	patchAgentSkill,
	patchMcpServer,
	patchScheduledAgentTask,
	readMcpResource,
	getMcpPrompt,
	runAgentSkillScript,
	runScheduledAgentTaskNow,
	upsertAgentSkill,
	type AgentHookDto,
	type AgentScheduledTaskDto,
	type AgentSkillDto,
	type AiUsageBucketDto,
	type ClinicMcpServerDto,
} from "../../../../components/copilot/client/c1c4ConfiguratorApi";

const HOOK_EVENT_LABELS_RU: Readonly<Record<string, string>> = {
	pre_tool_call: "Перед вызовом инструмента",
	post_tool_call: "После вызова инструмента",
	on_visit_draft: "При черновике приёма",
	on_schedule_event: "При событии расписания",
};

const HOOK_ACTION_LABELS_RU: Readonly<Record<string, string>> = {
	inject_context: "Добавить контекст",
	run_skill_read_only: "Запустить навык (чтение)",
	block_with_message: "Запретить с пояснением",
};

const PRECHECK_LABELS_RU: Readonly<Record<string, string>> = {
	"precheck.missing_ids_today": "Незаполненные ИДС на сегодня",
	"precheck.unclosed_cash_shifts": "Незакрытые кассовые смены",
	"precheck.overdue_lab_orders_24h": "Просроченные наряды лаборатории",
	"precheck.unbilled_rvg_or_anesthesia": "Невыставленные снимки и анестезия",
};

const TASK_STATUS_LABELS_RU: Readonly<Record<string, string>> = {
	skipped_no_anomalies: "Без отклонений",
	ok: "Выполнено",
	failed: "Сбой запуска",
	paused_budget: "Лимит бюджета",
	paused_rbac: "Ограничение прав",
};

const COST_BUCKET_LABELS_RU: Readonly<Record<string, string>> = {
	chat: "Диалог ассистента",
	configurator: "Настройка клиники",
	scheduled_task: "Регламентные задания",
	skill_script: "Скрипты навыков",
	mcp_tool: "Подключённые серверы",
	voice: "Голосовая диктовка",
	vision: "Анализ снимков",
};

const SCHEDULE_PRESET_LABELS_RU: Readonly<Record<string, string>> = {
	"0 9 * * 1-5": "Каждый будний день в 09:00",
	"0 21 * * *": "Каждый день в 21:00",
	"0 9 * * 1": "Каждый понедельник в 09:00",
};

const SCHEDULE_PRESET_OPTIONS = [
	{ value: "0 9 * * 1-5", label: "Каждый будний день в 09:00" },
	{ value: "0 21 * * *", label: "Каждый день в 21:00" },
	{ value: "0 9 * * 1", label: "Каждый понедельник в 09:00" },
	{ value: "custom", label: "Своё расписание" },
] as const;

export function resolveSchedulePreset(cronExpression: string): string {
	const normalized = cronExpression.trim();
	if (normalized in SCHEDULE_PRESET_LABELS_RU) {
		return normalized;
	}
	return "custom";
}

export function formatScheduleHumanLabel(cronExpression: string): string {
	const normalized = cronExpression.trim();
	const presetLabel = SCHEDULE_PRESET_LABELS_RU[normalized];
	if (presetLabel) {
		return presetLabel;
	}
	return `Своё расписание (${normalized})`;
}

export const ItAdminMcpInspectorView: React.FC<{
	readonly servers: readonly ClinicMcpServerDto[];
	readonly selectedSlug: string;
	readonly onSelectSlug: (slug: string) => void;
}> = ({ servers, selectedSlug, onSelectSlug }) => {
	const queryClient = useQueryClient();
	const activeServer =
		servers.find((s) => s.slug === selectedSlug) ?? servers[0] ?? null;

	const [instructionsDraft, setInstructionsDraft] = useState(
		activeServer?.instructionsMd ?? "",
	);
	const [resourcePreview, setResourcePreview] = useState<{
		readonly uri: string;
		readonly text: string;
	} | null>(null);
	const [toolPreview, setToolPreview] = useState<{
		readonly name: string;
		readonly isError: boolean;
		readonly text: string;
	} | null>(null);
	const [promptPreview, setPromptPreview] = useState<{
		readonly name: string;
		readonly text: string;
	} | null>(null);

	useEffect(() => {
		setInstructionsDraft(activeServer?.instructionsMd ?? "");
		setResourcePreview(null);
		setToolPreview(null);
		setPromptPreview(null);
	}, [activeServer?.slug, activeServer?.instructionsMd]);

	const patchServerMutation = useMutation({
		mutationFn: (input: {
			readonly slug: string;
			readonly toolMode?: "lazy" | "eager" | undefined;
			readonly instructionsMd?: string | null | undefined;
		}) =>
			patchMcpServer(input.slug, {
				...(input.toolMode ? { toolMode: input.toolMode } : {}),
				...(input.instructionsMd !== undefined ? { instructionsMd: input.instructionsMd } : {}),
			}),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "mcp", "servers"] });
			showToast("Настройки MCP-сервера обновлены", "success");
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось сохранить настройки сервера. Изменения остались в форме — попробуйте снова.", "error");
		},
	});

	const readResourceMutation = useMutation({
		mutationFn: (uri: string) => readMcpResource(activeServer?.slug ?? "", uri),
		onSuccess: (res) => {
			setResourcePreview({ uri: res.uri, text: res.wrappedOutput || "(Пустое содержимое)" });
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось прочитать ресурс сервера. Проверьте связь на вкладке серверов и повторите.", "error");
		},
	});

	const runPromptMutation = useMutation({
		mutationFn: (promptName: string) => getMcpPrompt(activeServer?.slug ?? "", promptName, {}),
		onSuccess: (res) => {
			setPromptPreview({ name: res.promptName, text: res.wrappedOutput || "(Пустой ответ)" });
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось загрузить подсказку сервера. Проверьте связь и повторите.", "error");
		},
	});

	const callToolMutation = useMutation({
		mutationFn: (toolName: string) =>
			callMcpServerTool(activeServer?.slug ?? "", { toolName, arguments: {} }),
		onSuccess: (res) => {
			setToolPreview({
				name: res.toolName,
				isError: res.isError,
				text: res.rawPrunedText || res.wrappedOutput || "(Пустой ответ)",
			});
			showToast(
				res.isError
					? `Инструмент «${res.toolName}» вернул предупреждение`
					: `Тестовый запуск «${res.toolName}» завершён`,
				res.isError ? "warning" : "success",
			);
		},
		onError: (err: unknown) => {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось выполнить инструмент подключённого сервера. Проверьте связь и повторите.",
				"error",
			);
		},
	});

	if (!activeServer) {
		return (
			<DenteCard padding="md">
				<div className="text-xs text-[var(--ink-muted)] py-4 text-center">
					Сначала добавьте или импортируйте хотя бы один MCP-сервер.
				</div>
			</DenteCard>
		);
	}

	return (
		<div className="space-y-4" data-testid="it-admin-mcp-inspector-view">
			<DenteCard padding="md" className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<div className="min-w-[220px] flex-1">
						<DenteSelect
							ariaLabel="Выберите MCP-сервер для инспекции"
							value={activeServer.slug}
							onChange={onSelectSlug}
							options={servers.map((s) => ({
								value: s.slug,
								label: `${s.title} (${s.slug})`,
							}))}
						/>
					</div>
					<div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
					<DenteBadge tone={activeServer.toolMode === "eager" ? "info" : "neutral"}>
						Режим инструментов: {activeServer.toolMode === "eager" ? "Всегда активен" : "По запросу"}
					</DenteBadge>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="max-md:min-h-[44px]"
						loading={patchServerMutation.isPending}
						onClick={() =>
							patchServerMutation.mutate({
								slug: activeServer.slug,
								toolMode: activeServer.toolMode === "eager" ? "lazy" : "eager",
							})
						}
					>
						<span>
							Переключить в режим «{activeServer.toolMode === "eager" ? "По запросу" : "Всегда активен"}»
						</span>
					</DenteButton>
					</div>
				</div>

				<div className="space-y-2">
					<label className="text-xs font-medium text-[var(--ink)] flex items-center gap-1.5">
						<BookOpen className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>Системная инструкция для сервера</span>
					</label>
					<DenteTextarea
						value={instructionsDraft}
						onChange={(e) => setInstructionsDraft(e.target.value)}
						rows={3}
						placeholder="Правила использования инструментов этого MCP-сервера"
					/>
					<div className="flex justify-end">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="max-md:min-h-[44px]"
							loading={patchServerMutation.isPending}
							onClick={() =>
								patchServerMutation.mutate({
									slug: activeServer.slug,
									instructionsMd: instructionsDraft.trim() || null,
								})
							}
							leftIcon={<Save className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Сохранить инструкцию</span>
						</DenteButton>
					</div>
				</div>
			</DenteCard>

			<div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
				<DenteCard padding="md" className="space-y-2.5">
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
							<Wrench className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<span>Инструменты</span>
						</div>
						<DenteBadge tone="neutral">{activeServer.cachedToolsJson.length}</DenteBadge>
					</div>
					{activeServer.cachedToolsJson.length === 0 ? (
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Инструменты ещё не загружены. Откройте вкладку серверов и нажмите «Проверить связь».
						</p>
					) : (
						<div className="space-y-2 max-h-72 overflow-y-auto pr-1">
							{activeServer.cachedToolsJson.map((tool) => (
								<div
									key={tool.name}
									className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5"
								>
									<div className="text-xs font-mono font-semibold text-[var(--ink)] break-all">
										{tool.name}
									</div>
									{tool.description ? (
										<div className="text-xs text-[var(--ink-muted)] leading-snug">
											{tool.description}
										</div>
									) : null}
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="max-md:min-h-[44px]"
										data-testid={`it-admin-mcp-call-tool-${tool.name}`}
										loading={callToolMutation.isPending && callToolMutation.variables === tool.name}
										onClick={() => callToolMutation.mutate(tool.name)}
										leftIcon={<Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
									>
										<span>Тестовый запуск</span>
									</DenteButton>
								</div>
							))}
						</div>
					)}
					{toolPreview ? (
						<div className="rounded-lg border border-[var(--primary)]/30 bg-[var(--paper-soft)] p-2.5 space-y-1">
							<div className="flex items-center justify-between gap-2">
								<span className="text-xs font-mono text-[var(--primary-text)] break-all">
									{toolPreview.name}
								</span>
								<DenteBadge tone={toolPreview.isError ? "danger" : "success"}>
									{toolPreview.isError ? "Ошибка" : "Готово"}
								</DenteBadge>
							</div>
							<pre className="text-xs font-mono text-[var(--ink)] whitespace-pre-wrap max-h-36 overflow-y-auto m-0">
								{toolPreview.text}
							</pre>
						</div>
					) : null}
				</DenteCard>

				<DenteCard padding="md" className="space-y-2.5">
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
							<FolderOpen className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<span>Ресурсы</span>
						</div>
						<DenteBadge tone="neutral">{activeServer.cachedResourcesJson.length}</DenteBadge>
					</div>
					{activeServer.cachedResourcesJson.length === 0 ? (
						<p className="text-xs text-[var(--ink-muted)] m-0">Этот сервер не передаёт ресурсы. После обновления подключения они появятся здесь, если сервер их поддерживает.</p>
					) : (
						<div className="space-y-2 max-h-72 overflow-y-auto pr-1">
							{activeServer.cachedResourcesJson.map((res) => (
								<div
									key={res.uri}
									className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5"
								>
									<div className="text-xs font-semibold text-[var(--ink)]">{res.name}</div>
									<div className="text-xs font-mono text-[var(--ink-muted)] break-all">
										{res.uri}
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="max-md:min-h-[44px]"
										loading={readResourceMutation.isPending}
										onClick={() => readResourceMutation.mutate(res.uri)}
									>
										<span>Прочитать ресурс</span>
									</DenteButton>
								</div>
							))}
						</div>
					)}
					{resourcePreview ? (
						<div className="rounded-lg border border-[var(--primary)]/30 bg-[var(--paper-soft)] p-2.5 space-y-1">
							<div className="text-xs font-mono text-[var(--primary-text)] break-all">
								{resourcePreview.uri}
							</div>
							<pre className="text-xs font-mono text-[var(--ink)] whitespace-pre-wrap max-h-36 overflow-y-auto m-0">
								{resourcePreview.text}
							</pre>
						</div>
					) : null}
				</DenteCard>

				<DenteCard padding="md" className="space-y-2.5">
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
							<MessageSquareCode
								className="w-4 h-4 text-[var(--primary-text)] shrink-0"
								aria-hidden="true"
							/>
							<span>Подсказки</span>
						</div>
						<DenteBadge tone="neutral">{activeServer.cachedPromptsJson.length}</DenteBadge>
					</div>
					{activeServer.cachedPromptsJson.length === 0 ? (
						<p className="text-xs text-[var(--ink-muted)] m-0">У этого сервера пока нет готовых подсказок. Если они появятся, нажмите «Проверить связь» на вкладке серверов.</p>
					) : (
						<div className="space-y-2 max-h-72 overflow-y-auto pr-1">
							{activeServer.cachedPromptsJson.map((prompt) => (
								<div
									key={prompt.name}
									className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5"
								>
									<div className="text-xs font-mono font-semibold text-[var(--ink)]">
										{prompt.name}
									</div>
									{prompt.description ? (
										<div className="text-xs text-[var(--ink-muted)]">{prompt.description}</div>
									) : null}
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="max-md:min-h-[44px]"
										loading={runPromptMutation.isPending}
										onClick={() => runPromptMutation.mutate(prompt.name)}
									>
										<span>Вызвать промпт</span>
									</DenteButton>
								</div>
							))}
						</div>
					)}
					{promptPreview ? (
						<div className="rounded-lg border border-[var(--primary)]/30 bg-[var(--paper-soft)] p-2.5 space-y-1">
							<div className="text-xs font-mono text-[var(--primary-text)]">{promptPreview.name}</div>
							<pre className="text-xs font-mono text-[var(--ink)] whitespace-pre-wrap max-h-36 overflow-y-auto m-0">
								{promptPreview.text}
							</pre>
						</div>
					) : null}
				</DenteCard>
			</div>
		</div>
	);
};

export const ItAdminSkillsAndHooksView: React.FC<{
	readonly skills: readonly AgentSkillDto[];
	readonly hooks: readonly AgentHookDto[];
}> = ({ skills, hooks }) => {
	const queryClient = useQueryClient();
	const [slug, setSlug] = useState("");
	const [title, setTitle] = useState("");
	const [description, setDescription] = useState("");
	const [instructionMd, setInstructionMd] = useState("# Навык клиники\n\nОпишите инструкцию...");
	const [activationMode, setActivationMode] = useState<
		"manual" | "always_on" | "context_matched" | "model_decision"
	>("context_matched");

	const [hookEvent, setHookEvent] = useState<
		"pre_tool_call" | "post_tool_call" | "on_visit_draft" | "on_schedule_event"
	>("pre_tool_call");
	const [hookMatcher, setHookMatcher] = useState("*");
	const [hookMessage, setHookMessage] = useState("");

	const saveSkillMutation = useMutation({
		mutationFn: () =>
			upsertAgentSkill({
				slug: slug.trim(),
				title: title.trim(),
				description: description.trim() || title.trim(),
				scopeType: "organization",
				scopeId: null,
				activationMode,
				instructionMd: instructionMd.trim(),
				bundleFiles: [],
				autoWiringRule: {},
				isEnabled: true,
			}),
		onSuccess: (saved) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "skills"] });
			showToast(`Навык «${saved.title}» сохранён`, "success");
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось сохранить инструкцию — черновик остался в редакторе. Проверьте поля и повторите.", "error");
		},
	});

	const toggleSkillMutation = useMutation({
		mutationFn: (skill: AgentSkillDto) => {
			if (skill.id) {
				return patchAgentSkill(skill.id, { isEnabled: !skill.isEnabled });
			}
			return upsertAgentSkill({
				slug: skill.slug,
				title: skill.title,
				description: skill.description,
				scopeType: "organization",
				scopeId: skill.scopeId ?? null,
				activationMode: skill.activationMode,
				instructionMd: skill.instructionMd,
				bundleFiles: skill.bundleFiles.map((f) => ({
					path: f.path,
					category: f.category,
					content: f.content,
				})),
				autoWiringRule: skill.autoWiringRule,
				isEnabled: !skill.isEnabled,
			});
		},
		onSuccess: (updated) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "skills"] });
			showToast(
				updated.isEnabled
					? `Навык «${updated.title}» включён`
					: `Навык «${updated.title}» отключён`,
				"success",
			);
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось переключить навык — состояние не изменилось. Повторите попытку.", "error");
		},
	});

	const runScriptMutation = useMutation({
		mutationFn: (input: { readonly skillId: string; readonly scriptPath: string }) =>
			runAgentSkillScript(input.skillId, { scriptPath: input.scriptPath }),
		onSuccess: (res) => {
			showToast(
				res.exitCode === 0 ? "Скрипт навыка выполнен" : `Код завершения: ${res.exitCode}`,
				res.exitCode === 0 ? "success" : "warning",
			);
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Скрипт навыка не выполнился. Проверьте его содержимое и повторите запуск.", "error");
		},
	});

	const createHookMutation = useMutation({
		mutationFn: () =>
			createAgentHook({
				hookEvent,
				matcherToolOrTopic: hookMatcher.trim() || "*",
				actionSkillId: null,
				actionSkillSlug: null,
				actionType: "inject_context",
				actionPayload: { contextText: hookMessage.trim() },
				priority: 100,
				isEnabled: true,
			}),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "hooks"] });
			setHookMessage("");
			showToast("Правило перехвата добавлено", "success");
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось добавить правило перехвата. Текст остался в поле — попробуйте снова.", "error");
		},
	});

	const toggleHookMutation = useMutation({
		mutationFn: (hook: AgentHookDto) =>
			patchAgentHook(hook.id, { isEnabled: !hook.isEnabled }),
		onSuccess: (updated) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "hooks"] });
			showToast(
				updated.isEnabled ? "Правило перехвата включено" : "Правило перехвата отключено",
				"success",
			);
		},
		onError: (err: unknown) => {
			showToast(
				err instanceof Error ? err.message : "Не удалось переключить правило перехвата — попробуйте снова.",
				"error",
			);
		},
	});

	return (
		<div className="space-y-4" data-testid="it-admin-skills-hooks-view">
			<DenteCard padding="md" className="space-y-3">
				<div className="flex items-center gap-2">
					<FileCode2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
						Редактор инструкций навыков
					</h4>
				</div>
				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
					<DenteInput
						value={slug}
						onChange={(e) => setSlug(e.target.value)}
						placeholder="Код навыка (например, night-check)"
					/>
					<DenteInput
						value={title}
						onChange={(e) => setTitle(e.target.value)}
						placeholder="Название навыка"
					/>
					<DenteSelect
						ariaLabel="Режим активации навыка"
						value={activationMode}
						onChange={(v) => {
							if (
								v === "manual" ||
								v === "always_on" ||
								v === "context_matched" ||
								v === "model_decision"
							) {
								setActivationMode(v);
							}
						}}
						options={[
							{ value: "context_matched", label: "По контексту" },
							{ value: "always_on", label: "Всегда активен" },
							{ value: "model_decision", label: "По ситуации" },
							{ value: "manual", label: "Вручную" },
						]}
					/>
				</div>
				<DenteInput
					value={description}
					onChange={(e) => setDescription(e.target.value)}
					placeholder="Краткое описание назначения навыка"
				/>
				<DenteTextarea
					value={instructionMd}
					onChange={(e) => setInstructionMd(e.target.value)}
					rows={4}
					placeholder="Текст инструкции навыка"
				/>
				<div className="flex justify-end">
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						className="max-md:min-h-[44px]"
						loading={saveSkillMutation.isPending}
						onClick={() => {
							if (!slug.trim() || !title.trim() || !instructionMd.trim()) {
								showToast("Укажите код, название и текст инструкции", "warning");
								return;
							}
							saveSkillMutation.mutate();
						}}
						leftIcon={<Save className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Сохранить инструкцию</span>
					</DenteButton>
				</div>

				<div className="space-y-2 pt-2 border-t border-[var(--line)]">
					{skills.map((sk) => (
						<div
							key={sk.id ?? sk.slug}
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
						>
							<div className="flex-1 min-w-0">
								<div className="flex flex-wrap items-center gap-2">
									<span className="text-xs font-semibold text-[var(--ink)]">{sk.title}</span>
									<span className="text-xs font-mono text-[var(--ink-muted)]">{sk.slug}</span>
									<DenteBadge tone={sk.isBuiltin ? "neutral" : "info"}>
										{sk.isBuiltin ? "Встроенный" : "Кастомный"}
									</DenteBadge>
								</div>
								<div className="text-xs text-[var(--ink-muted)] mt-0.5">{sk.description}</div>
							</div>
							<div className="flex flex-wrap items-center gap-2 shrink-0">
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									className="max-md:min-h-[44px]"
									onClick={() => {
										setSlug(sk.slug);
										setTitle(sk.title);
										setDescription(sk.description);
										setInstructionMd(sk.instructionMd);
										setActivationMode(sk.activationMode);
									}}
								>
									<span>В редактор</span>
								</DenteButton>
								{sk.id && sk.bundleFiles.some((f) => f.category === "script") ? (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="max-md:min-h-[44px]"
										loading={runScriptMutation.isPending}
										onClick={() => {
											const firstScript = sk.bundleFiles.find(
												(f) => f.category === "script",
											);
											if (sk.id && firstScript) {
												runScriptMutation.mutate({
													skillId: sk.id,
													scriptPath: firstScript.path,
												});
											}
										}}
									>
										<span>Запустить скрипт</span>
									</DenteButton>
								) : null}
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="max-md:min-h-[44px]"
									onClick={() => toggleSkillMutation.mutate(sk)}
								>
									<span>{sk.isEnabled ? "Отключить" : "Включить"}</span>
								</DenteButton>
							</div>
						</div>
					))}
				</div>
			</DenteCard>

			<DenteCard padding="md" className="space-y-3" data-testid="it-admin-hooks-card">
				<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
					Правила перехвата событий
				</h4>
				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
					<DenteSelect
						ariaLabel="Событие перехвата"
						value={hookEvent}
						onChange={(v) => {
							if (
								v === "pre_tool_call" ||
								v === "post_tool_call" ||
								v === "on_visit_draft" ||
								v === "on_schedule_event"
							) {
								setHookEvent(v);
							}
						}}
						options={[
							{ value: "pre_tool_call", label: "Перед вызовом инструмента" },
							{ value: "post_tool_call", label: "После вызова инструмента" },
							{ value: "on_visit_draft", label: "При черновике приёма" },
							{ value: "on_schedule_event", label: "При событии расписания" },
						]}
					/>
					<DenteInput
						value={hookMatcher}
						onChange={(e) => setHookMatcher(e.target.value)}
						placeholder="Шаблон инструмента (* или имя)"
					/>
					<DenteInput
						value={hookMessage}
						onChange={(e) => setHookMessage(e.target.value)}
						placeholder="Контекст или пояснение при срабатывании"
					/>
				</div>
				<div className="flex justify-end">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="max-md:min-h-[44px]"
						loading={createHookMutation.isPending}
						onClick={() => {
							if (!hookMessage.trim()) {
								showToast("Укажите сообщение или контекст для хука", "warning");
								return;
							}
							createHookMutation.mutate();
						}}
						leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Добавить хук</span>
					</DenteButton>
				</div>
				{hooks.length === 0 ? (
					<div className="text-xs text-[var(--ink-muted)]">Правил перехвата пока нет. Заполните поля выше и нажмите «Добавить хук».</div>
				) : (
					<div className="space-y-2">
						{hooks.map((h) => (
							<div
								key={h.id}
								className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2"
							>
								<div className="text-xs space-y-0.5 min-w-0">
									<div className="font-medium text-[var(--ink)]">
										{HOOK_EVENT_LABELS_RU[h.hookEvent] ?? h.hookEvent} · {h.matcherToolOrTopic} (
										{HOOK_ACTION_LABELS_RU[h.actionType] ?? h.actionType})
									</div>
									<div className="text-[var(--ink-muted)] truncate">
										Приоритет: {h.priority}
									</div>
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="max-md:min-h-[44px]"
									onClick={() => toggleHookMutation.mutate(h)}
								>
									<span>{h.isEnabled ? "Отключить" : "Включить"}</span>
								</DenteButton>
							</div>
						))}
					</div>
				)}
			</DenteCard>
		</div>
	);
};

export const ItAdminTasksAndUsageView: React.FC<{
	readonly tasks: readonly AgentScheduledTaskDto[];
	readonly usageBuckets: readonly AiUsageBucketDto[];
}> = ({ tasks, usageBuckets }) => {
	const queryClient = useQueryClient();
	const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
	const [title, setTitle] = useState("");
	const [cron, setCron] = useState("0 9 * * 1-5");
	const [sqlPreCheckKey, setSqlPreCheckKey] = useState<SqlPrecheckKey>(
		SQL_PRECHECK_ALLOWLIST_KEYS[0],
	);
	const [promptTemplate, setPromptTemplate] = useState("");

	const schedulePreset = resolveSchedulePreset(cron);

	const resetTaskDraft = () => {
		setEditingTaskId(null);
		setTitle("");
		setCron("0 9 * * 1-5");
		setSqlPreCheckKey(SQL_PRECHECK_ALLOWLIST_KEYS[0]);
		setPromptTemplate("");
	};

	const saveTaskMutation = useMutation({
		mutationFn: () => {
			if (editingTaskId) {
				return patchScheduledAgentTask(editingTaskId, {
					title: title.trim(),
					cronExpression: cron.trim(),
					sqlPrecheckKey: sqlPreCheckKey,
					promptTemplate: promptTemplate.trim(),
				});
			}
			return createScheduledAgentTask({
				title: title.trim(),
				cronExpression: cron.trim(),
				sqlPrecheckKey: sqlPreCheckKey,
				promptTemplate: promptTemplate.trim(),
				skillId: null,
				maxCostKopecksPerRun: 500,
				maxDailyCostKopecks: 5000,
				isEnabled: true,
			});
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "scheduled-tasks"] });
			const wasEditing = Boolean(editingTaskId);
			resetTaskDraft();
			showToast(
				wasEditing ? "Регламентное задание обновлено" : "Регламентное задание создано",
				"success",
			);
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось сохранить задание — введённые данные сохранились в форме. Повторите попытку.", "error");
		},
	});

	const runTaskMutation = useMutation({
		mutationFn: (taskId: string) => runScheduledAgentTaskNow(taskId),
		onSuccess: (outcome) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "scheduled-tasks"] });
			showToast(
				`${outcome.status}: ${outcome.summaryRu}`,
				outcome.status === "failed" ? "error" : "success",
			);
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Задание не запустилось. Проверьте подключение и попробуйте снова.", "error");
		},
	});

	const toggleTaskMutation = useMutation({
		mutationFn: (task: AgentScheduledTaskDto) =>
			patchScheduledAgentTask(task.id, { isEnabled: !task.isEnabled }),
		onSuccess: (updated) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "agent", "scheduled-tasks"] });
			showToast(
				updated.isEnabled
					? `Задание «${updated.title}» включено`
					: `Задание «${updated.title}» приостановлено`,
				"success",
			);
		},
		onError: (err: unknown) => {
			showToast(
				err instanceof Error ? err.message : "Не удалось переключить задание — попробуйте снова.",
				"error",
			);
		},
	});

	return (
		<div className="space-y-4" data-testid="it-admin-tasks-usage-view">
			<DenteCard padding="md" className="space-y-3">
				<div className="flex items-center gap-2">
					<CalendarClock className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
						Регламентные задания и проверка условий
					</h4>
				</div>
				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
					<DenteInput
						label="Название задания"
						value={title}
						onChange={(e) => setTitle(e.target.value)}
						placeholder="Например: Ночная проверка смен"
					/>
					<div className="space-y-2 min-w-0">
						<DenteSelect
							label="Расписание запуска"
							ariaLabel="Расписание запуска"
							value={schedulePreset}
							onChange={(val) => {
								if (val === "custom") {
									if (schedulePreset !== "custom") {
										setCron("15 14 * * 1-5");
									}
									return;
								}
								setCron(val);
							}}
							options={SCHEDULE_PRESET_OPTIONS.map((opt) => ({
								value: opt.value,
								label: opt.label,
							}))}
						/>
						{schedulePreset === "custom" ? (
							<DenteInput
								value={cron}
								onChange={(e) => setCron(e.target.value)}
								placeholder="Например: 0 9 * * 1-5"
								aria-label="Своё расписание запуска"
							/>
						) : null}
					</div>
					<DenteSelect
						label="Условие проверки"
						ariaLabel="Условие проверки"
						value={sqlPreCheckKey}
						onChange={(val) => {
							const parsed = SqlPrecheckKeySchema.safeParse(val);
							if (parsed.success) {
								setSqlPreCheckKey(parsed.data);
							}
						}}
						options={SQL_PRECHECK_ALLOWLIST_KEYS.map((k) => ({
							value: k,
							label: PRECHECK_LABELS_RU[k] ?? k,
						}))}
					/>
				</div>
				<DenteTextarea
					value={promptTemplate}
					onChange={(e) => setPromptTemplate(e.target.value)}
					rows={2}
					placeholder="Текст задания для ассистента — запускается, только если проверка нашла отклонения"
				/>
				<div className="flex flex-wrap justify-end gap-2">
					{editingTaskId ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="max-md:min-h-[44px]"
							onClick={resetTaskDraft}
						>
							<span>Отмена</span>
						</DenteButton>
					) : null}
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						className="max-md:min-h-[44px]"
						loading={saveTaskMutation.isPending}
						onClick={() => {
							if (!title.trim() || !cron.trim() || !promptTemplate.trim()) {
								showToast("Укажите название, расписание и текст задания", "warning");
								return;
							}
							saveTaskMutation.mutate();
						}}
						leftIcon={editingTaskId ? <Save className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>{editingTaskId ? "Сохранить изменения" : "Создать задание"}</span>
					</DenteButton>
				</div>

				<div className="space-y-2 pt-2 border-t border-[var(--line)]">
					{tasks.map((task) => (
						<div
							key={task.id}
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-2.5"
						>
							<div className="space-y-1 flex-1 min-w-[240px]">
								<div className="flex flex-wrap items-center gap-2">
									<span className="text-xs font-semibold text-[var(--ink)]">{task.title}</span>
									<DenteBadge tone="neutral">{formatScheduleHumanLabel(task.cronExpression)}</DenteBadge>
									<DenteBadge tone="info" className="max-w-full whitespace-normal text-left">
										Проверка:{" "}
										{task.sqlPrecheckKey
											? (PRECHECK_LABELS_RU[task.sqlPrecheckKey] ?? task.sqlPrecheckKey)
											: "Без проверки"}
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
											{TASK_STATUS_LABELS_RU[task.lastStatus] ?? task.lastStatus}
										</DenteBadge>
									) : null}
								</div>
								<div className="text-xs text-[var(--ink-muted)] break-words">
									{task.lastSummaryRu || task.promptTemplate}
								</div>
							</div>
							<div className="flex flex-wrap items-center gap-2 shrink-0">
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									className="max-md:min-h-[44px]"
									data-testid={`it-admin-task-edit-${task.id}`}
									onClick={() => {
										setEditingTaskId(task.id);
										setTitle(task.title);
										setCron(task.cronExpression);
										const parsedKey = SqlPrecheckKeySchema.safeParse(task.sqlPrecheckKey);
										if (parsedKey.success) {
											setSqlPreCheckKey(parsedKey.data);
										}
										setPromptTemplate(task.promptTemplate);
									}}
								>
									<span>Изменить</span>
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="max-md:min-h-[44px]"
									loading={runTaskMutation.isPending}
									onClick={() => runTaskMutation.mutate(task.id)}
									leftIcon={<Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									<span>Запустить</span>
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="max-md:min-h-[44px]"
									onClick={() => toggleTaskMutation.mutate(task)}
								>
									<span>{task.isEnabled ? "Отключить" : "Включить"}</span>
								</DenteButton>
							</div>
						</div>
					))}
				</div>
			</DenteCard>

			<DenteCard padding="md" className="space-y-3" data-testid="it-admin-usage-buckets-card">
				<div className="flex items-center gap-2">
					<Coins className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
						Расход ресурсов по контурам
					</h4>
				</div>
				{usageBuckets.length === 0 ? (
					<div className="text-xs text-[var(--ink-muted)]">
						Расходов за выбранный период пока нет. Данные появятся после первых запросов к ассистенту, голосу или регламентным заданиям.
					</div>
				) : (
					<DenteVirtualTable
						rows={usageBuckets}
						getRowKey={(b, idx) => `${b.costBucket}:${idx}`}
						rowHeightPx={44}
						containerHeightPx={320}
						ariaLabel="Расход ресурсов по контурам"
						columns={[
							{
								key: "contour",
								header: "Контур",
								align: "left",
								render: (b) => (
									<span className="font-medium text-[var(--ink)]">
										{COST_BUCKET_LABELS_RU[b.costBucket] ?? b.costBucket}
									</span>
								),
							},
							{
								key: "requests",
								header: "Запросов",
								align: "right",
								render: (b) => (
									<span className="font-mono tabular-nums">{b.requestsCount}</span>
								),
							},
							{
								key: "tokens",
								header: "Токенов (вход / выход)",
								align: "right",
								render: (b) => (
									<span className="font-mono tabular-nums">
										{b.promptTokens} / {b.completionTokens}
									</span>
								),
							},
							{
								key: "cost",
								header: "Оценка расхода",
								align: "right",
								render: (b) => (
									<DenteMoney kopecks={b.costKopecks} showKopecks={true} size="sm" />
								),
							},
						]}
						renderMobileCard={(b) => (
							<div className="space-y-1.5 min-w-0">
								<div className="flex items-center justify-between gap-2 min-w-0">
									<span className="text-sm font-semibold text-[var(--ink)] truncate">
										{COST_BUCKET_LABELS_RU[b.costBucket] ?? b.costBucket}
									</span>
									<DenteMoney kopecks={b.costKopecks} showKopecks={true} size="sm" />
								</div>
								<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
									<span>
										Запросов:{" "}
										<span className="font-mono tabular-nums text-[var(--ink)]">
											{b.requestsCount}
										</span>
									</span>
									<span>
										Токенов:{" "}
										<span className="font-mono tabular-nums text-[var(--ink)]">
											{b.promptTokens} / {b.completionTokens}
										</span>
									</span>
								</div>
							</div>
						)}
					/>
				)}
			</DenteCard>
		</div>
	);
};
