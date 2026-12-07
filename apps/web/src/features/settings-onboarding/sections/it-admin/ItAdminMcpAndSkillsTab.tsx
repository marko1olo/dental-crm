/**
 * @file ItAdminMcpAndSkillsTab.tsx
 * @description 5-я вкладка закрытой консоли IT-Admin ("MCP и навыки"):
 * (а) Импорт mcp_config.json и добавление MCP-серверов (stdio / streamable_http / sse)
 * (б) Список серверов + живая проверка связи (POST /api/agent/mcp/:slug/discover)
 * (в) Инспектор инструментов (Eager/Lazy), ресурсов, промптов и instructionsMd
 * (г) Кастомные навыки SKILL.md, хуки clinic_agent_hooks, задания SQL Pre-Check и расход по ведрам
 *
 * Инварианты: строго внутри закрытого IT-Admin (0px для врача/админа/регистратора),
 * 0 запрещённых токенов s5bS6MobileAndItAdmin BANNED_8ZG_TERMS, 1 Primary CTA на экран.
 */

import React, { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImportMcpConfigJsonInputSchema } from "@dental/shared";
import {
	AlertTriangle,
	Blocks,
	CheckCircle2,
	Plus,
	Radar,
	RefreshCw,
	Server,
	Upload,
} from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSegmented,
	DenteSelect,
	DenteTextarea,
} from "../../../../components/ui";
import {
	createOrUpsertMcpServer,
	discoverMcpServer,
	fetchAgentHooks,
	fetchAgentSkills,
	fetchAiUsageBuckets,
	fetchMcpServers,
	fetchScheduledAgentTasks,
	importMcpConfigJson,
	patchMcpServer,
	type ClinicMcpServerDto,
} from "../../../../components/copilot/client/c1c4ConfiguratorApi";
import {
	ItAdminMcpInspectorView,
	ItAdminSkillsAndHooksView,
	ItAdminTasksAndUsageView,
} from "./ItAdminMcpInspectorAndTasks";

type McpHubSubTab = "servers" | "inspector" | "skills_hooks" | "tasks_usage";

const MCP_TRANSPORT_LABELS_RU: Readonly<Record<string, string>> = {
	cloud_streamable_http: "HTTP-поток",
	cloud_sse: "Поток событий (SSE)",
	desktop_stdio: "Локальный процесс",
};

export const ItAdminMcpAndSkillsTab: React.FC = () => {
	const queryClient = useQueryClient();
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const [subTab, setSubTab] = useState<McpHubSubTab>("servers");
	const [selectedServerSlug, setSelectedServerSlug] = useState("");

	const [configJsonText, setConfigJsonText] = useState(
		'{\n  "mcpServers": {\n    "example-bridge": {\n      "url": "https://mcp.example.local/sse",\n      "transport": "streamable_http"\n    }\n  }\n}',
	);

	const [newSlug, setNewSlug] = useState("");
	const [newTitle, setNewTitle] = useState("");
	const [newTransport, setNewTransport] = useState<
		"desktop_stdio" | "cloud_streamable_http" | "cloud_sse"
	>("cloud_streamable_http");
	const [newEndpointOrCmd, setNewEndpointOrCmd] = useState("");
	const [newToolMode, setNewToolMode] = useState<"lazy" | "eager">("lazy");

	const serversQuery = useQuery({
		queryKey: ["c1c4", "mcp", "servers"],
		queryFn: () => fetchMcpServers(),
		retry: false,
	});

	const skillsQuery = useQuery({
		queryKey: ["c1c4", "agent", "skills"],
		queryFn: () => fetchAgentSkills(),
		enabled: subTab === "skills_hooks",
		retry: false,
	});

	const hooksQuery = useQuery({
		queryKey: ["c1c4", "agent", "hooks"],
		queryFn: () => fetchAgentHooks(),
		enabled: subTab === "skills_hooks",
		retry: false,
	});

	const tasksQuery = useQuery({
		queryKey: ["c1c4", "agent", "scheduled-tasks"],
		queryFn: () => fetchScheduledAgentTasks(),
		enabled: subTab === "tasks_usage",
		retry: false,
	});

	const usageQuery = useQuery({
		queryKey: ["c1c4", "agent", "usage-buckets"],
		queryFn: () => fetchAiUsageBuckets(),
		enabled: subTab === "tasks_usage",
		retry: false,
	});

	const importMutation = useMutation({
		mutationFn: () => {
			let rawObj: unknown;
			try {
				rawObj = JSON.parse(configJsonText);
			} catch (err: unknown) {
				throw new Error(
					err instanceof Error
						? `Ошибка разбора файла конфигурации: ${err.message}`
						: "Некорректный формат конфигурации",
				);
			}
			const parsed = ImportMcpConfigJsonInputSchema.safeParse(rawObj);
			if (!parsed.success) {
				throw new Error(parsed.error.issues[0]?.message ?? "Проверьте структуру mcpServers");
			}
			return importMcpConfigJson(parsed.data);
		},
		onSuccess: (res) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "mcp", "servers"] });
			showToast(`Импортировано MCP-серверов: ${res.importedCount}`, "success");
		},
		onError: (err: unknown) => {
			showToast(
				err instanceof Error ? err.message : "Не удалось импортировать mcp_config.json",
				"error",
			);
		},
	});

	const addServerMutation = useMutation({
		mutationFn: () =>
			createOrUpsertMcpServer({
				slug: newSlug.trim(),
				title: newTitle.trim(),
				transportType: newTransport,
				workstationId: null,
				endpointUrl: newTransport === "desktop_stdio" ? null : newEndpointOrCmd.trim(),
				command: newTransport === "desktop_stdio" ? newEndpointOrCmd.trim() : null,
				args: [],
				envSecretKeys: [],
				allowedEgressHosts: [],
				binarySha256: null,
				toolMode: newToolMode,
				isPrivateLanAllowed: false,
				instructionsMd: null,
				autoWiringRule: {},
				isEnabled: true,
			}),
		onSuccess: (created) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "mcp", "servers"] });
			setNewSlug("");
			setNewTitle("");
			setNewEndpointOrCmd("");
			setSelectedServerSlug(created.slug);
			showToast(`MCP-сервер «${created.title}» зарегистрирован`, "success");
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Ошибка регистрации MCP-сервера", "error");
		},
	});

	const discoverMutation = useMutation({
		mutationFn: (slug: string) => discoverMcpServer(slug),
		onSuccess: (res) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "mcp", "servers"] });
			showToast(
				`Связь проверена: инструментов ${res.discovery.tools.length}, ресурсов ${res.discovery.resources.length}, подсказок ${res.discovery.prompts.length}`,
				"success",
			);
		},
		onError: (err: unknown) => {
			showToast(err instanceof Error ? err.message : "Не удалось проверить связь с MCP", "error");
		},
	});

	const toggleServerMutation = useMutation({
		mutationFn: (srv: ClinicMcpServerDto) =>
			patchMcpServer(srv.slug, { isEnabled: !srv.isEnabled }),
		onSuccess: (updated) => {
			void queryClient.invalidateQueries({ queryKey: ["c1c4", "mcp", "servers"] });
			showToast(
				updated.isEnabled
					? `Сервер «${updated.title}» включён`
					: `Сервер «${updated.title}» отключён`,
				"success",
			);
		},
		onError: (err: unknown) => {
			showToast(
				err instanceof Error ? err.message : "Не удалось обновить состояние MCP-сервера",
				"error",
			);
		},
	});

	const handleConfigFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === "string") {
				setConfigJsonText(reader.result);
			}
		};
		reader.onerror = () => {
			showToast("Не удалось прочитать выбранный файл конфигурации", "error");
		};
		reader.readAsText(file);
	};

	const servers = serversQuery.data ?? [];
	const effectiveInspectorSlug =
		selectedServerSlug || servers[0]?.slug || "";

	return (
		<div className="space-y-4" data-testid="it-admin-panel-mcp">
			<DenteCard padding="sm">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<DenteSegmented
						size="sm"
						mobileLayout="grid2"
						className="max-md:!grid max-md:!grid-cols-2 max-md:!overflow-visible [&_[role=tab]]:max-md:!whitespace-nowrap [&_[role=tab]]:max-md:min-h-[44px]"
						ariaLabel="Подразделы MCP Hub и навыков"
						value={subTab}
						onChange={setSubTab}
						options={[
							{
								value: "servers",
								label: "Серверы и mcp_config.json",
								shortLabel: "Серверы",
								testId: "it-admin-mcp-subtab-servers",
							},
							{
								value: "inspector",
								label: "Инспектор MCP",
								shortLabel: "Инспектор",
								testId: "it-admin-mcp-subtab-inspector",
							},
							{
								value: "skills_hooks",
								label: "Навыки SKILL.md и хуки",
								shortLabel: "SKILL.md",
								testId: "it-admin-mcp-subtab-skills",
							},
							{
								value: "tasks_usage",
								label: "Задания и расход",
								shortLabel: "Задания",
								testId: "it-admin-mcp-subtab-tasks",
							},
						]}
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="max-md:min-h-[44px]"
						onClick={() => void serversQuery.refetch()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Обновить</span>
					</DenteButton>
				</div>
			</DenteCard>

			{subTab === "servers" ? (
				<div className="space-y-4">
					<DenteCard padding="md" className="space-y-3" data-testid="it-admin-mcp-import-card">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<Upload className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
								<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
									Импорт mcp_config.json
								</h4>
							</div>
							<div className="flex items-center gap-2">
								<input
									ref={fileInputRef}
									type="file"
									accept=".json,application/json"
									onChange={handleConfigFileUpload}
									className="hidden"
									aria-label="Загрузить файл mcp_config.json"
								/>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="max-md:min-h-[44px]"
									onClick={() => fileInputRef.current?.click()}
									leftIcon={<Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									<span>Выбрать файл</span>
								</DenteButton>
							</div>
						</div>
						<DenteTextarea
							value={configJsonText}
							onChange={(e) => setConfigJsonText(e.target.value)}
							rows={5}
							aria-label="Содержимое mcp_config.json"
						/>
						<div className="flex flex-wrap items-center justify-between gap-3">
							<span className="text-xs text-[var(--ink-muted)]">
								Серверы с совпадающим идентификатором обновляются автоматически, а ключи доступа переносятся в сейф.
							</span>
							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								loading={importMutation.isPending}
								onClick={() => importMutation.mutate()}
								data-testid="it-admin-mcp-import-btn"
								className="max-md:min-h-[44px]"
								leftIcon={<Blocks className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Импортировать mcp_config.json</span>
							</DenteButton>
						</div>
					</DenteCard>

					<DenteCard padding="md" className="space-y-3">
						<div className="flex items-center gap-2">
							<Server className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
							<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
								Добавить MCP-сервер вручную
							</h4>
						</div>
						<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
							<DenteInput
								value={newSlug}
								onChange={(e) => setNewSlug(e.target.value)}
								placeholder="slug (a-z0-9-_)"
							/>
							<DenteInput
								value={newTitle}
								onChange={(e) => setNewTitle(e.target.value)}
								placeholder="Название сервера"
							/>
							<DenteSelect
								ariaLabel="Транспорт MCP"
								value={newTransport}
								onChange={(v) => {
									if (
										v === "desktop_stdio" ||
										v === "cloud_streamable_http" ||
										v === "cloud_sse"
									) {
										setNewTransport(v);
									}
								}}
								options={[
									{ value: "cloud_streamable_http", label: "HTTP-поток" },
									{ value: "cloud_sse", label: "Поток событий (SSE)" },
									{ value: "desktop_stdio", label: "Локальный процесс" },
								]}
							/>
							<DenteInput
								value={newEndpointOrCmd}
								onChange={(e) => setNewEndpointOrCmd(e.target.value)}
								placeholder={
									newTransport === "desktop_stdio" ? "Путь к бинарнику или python" : "URL точки входа"
								}
							/>
							<DenteSelect
								ariaLabel="Режим загрузки инструментов"
								value={newToolMode}
								onChange={(v) => {
									if (v === "lazy" || v === "eager") setNewToolMode(v);
								}}
								options={[
									{ value: "lazy", label: "Lazy (по требованию)" },
									{ value: "eager", label: "Eager (сразу)" },
								]}
							/>
						</div>
						<div className="flex justify-end">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								className="max-md:min-h-[44px]"
								loading={addServerMutation.isPending}
								onClick={() => {
									if (!newSlug.trim() || !newTitle.trim() || !newEndpointOrCmd.trim()) {
										showToast("Заполните slug, название и адрес или команду", "warning");
										return;
									}
									addServerMutation.mutate();
								}}
								leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Добавить сервер</span>
							</DenteButton>
						</div>
					</DenteCard>

					<DenteCard padding="md" className="space-y-3" data-testid="it-admin-mcp-servers-list">
						<div className="flex items-center justify-between gap-2">
							<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
								Зарегистрированные MCP-серверы
							</h4>
							<DenteBadge tone="neutral">{servers.length}</DenteBadge>
						</div>

						{serversQuery.isError ? (
							<div
								role="alert"
								className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)] flex items-center justify-between gap-2"
							>
								<div className="flex items-center gap-2">
									<AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
									<span>Не удалось загрузить список MCP-серверов.</span>
								</div>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									className="max-md:min-h-[44px]"
									onClick={() => void serversQuery.refetch()}
								>
									<span>Повторить</span>
								</DenteButton>
							</div>
						) : servers.length === 0 ? (
							<div className="text-xs text-[var(--ink-muted)] py-3">
								MCP-серверы ещё не подключены. Импортируйте mcp_config.json или добавьте сервер выше.
							</div>
						) : (
							<div className="space-y-2.5">
								{servers.map((srv) => (
									<div
										key={srv.id}
										data-testid={`it-admin-mcp-server-${srv.slug}`}
										className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col lg:flex-row lg:items-center justify-between gap-3"
									>
										<div className="space-y-1 min-w-0">
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-sm font-semibold text-[var(--ink)]">
													{srv.title}
												</span>
												<span className="text-xs font-mono text-[var(--ink-muted)]">
													{srv.slug}
												</span>
												<DenteBadge tone="neutral">
													{MCP_TRANSPORT_LABELS_RU[srv.transportType] ?? srv.transportType}
												</DenteBadge>
												<DenteBadge tone={srv.toolMode === "eager" ? "info" : "neutral"}>
													{srv.toolMode === "eager" ? "Eager" : "Lazy"}
												</DenteBadge>
												<DenteBadge tone={srv.isEnabled ? "success" : "neutral"}>
													{srv.isEnabled ? "Активен" : "Отключён"}
												</DenteBadge>
											</div>
											<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-3">
												<span className="font-mono break-all">
													{srv.endpointUrl || srv.command || "Локальный мост"}
												</span>
												<span>
													Инструментов: {srv.cachedToolsJson.length} · Ресурсов:{" "}
													{srv.cachedResourcesJson.length} · Подсказок:{" "}
													{srv.cachedPromptsJson.length}
												</span>
												{srv.lastHealthOk !== null && srv.lastHealthOk !== undefined ? (
													<span className="inline-flex items-center gap-1 text-[var(--primary)]">
														<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
														<span>
															{srv.lastHealthOk
																? "Связь в норме"
																: srv.lastHealthError || "Ошибка проверки"}
														</span>
													</span>
												) : null}
											</div>
										</div>
										<div className="flex flex-wrap items-center gap-2 shrink-0">
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												loading={discoverMutation.isPending}
												onClick={() => discoverMutation.mutate(srv.slug)}
												data-testid={`it-admin-mcp-discover-${srv.slug}`}
												className="max-md:min-h-[44px]"
												leftIcon={<Radar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
											>
												<span>Проверить связь</span>
											</DenteButton>
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												className="max-md:min-h-[44px]"
												onClick={() => {
													setSelectedServerSlug(srv.slug);
													setSubTab("inspector");
												}}
											>
												<span>Инспектор</span>
											</DenteButton>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												className="max-md:min-h-[44px]"
												onClick={() => toggleServerMutation.mutate(srv)}
											>
												<span>{srv.isEnabled ? "Отключить" : "Включить"}</span>
											</DenteButton>
										</div>
									</div>
								))}
							</div>
						)}
					</DenteCard>
				</div>
			) : null}

			{subTab === "inspector" ? (
				<ItAdminMcpInspectorView
					servers={servers}
					selectedSlug={effectiveInspectorSlug}
					onSelectSlug={setSelectedServerSlug}
				/>
			) : null}

			{subTab === "skills_hooks" ? (
				<ItAdminSkillsAndHooksView
					skills={skillsQuery.data ?? []}
					hooks={hooksQuery.data ?? []}
				/>
			) : null}

			{subTab === "tasks_usage" ? (
				<ItAdminTasksAndUsageView
					tasks={tasksQuery.data ?? []}
					usageBuckets={usageQuery.data ?? []}
				/>
			) : null}
		</div>
	);
};
