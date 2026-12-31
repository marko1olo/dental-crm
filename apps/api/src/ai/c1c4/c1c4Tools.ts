import {
	CreateAgentHookInputSchema,
	CreateAgentRuleInputSchema,
	CreateMcpServerInputSchema,
	McpToolCallRequestSchema,
	ReadSkillFileRequestSchema,
	ReadSkillRequestSchema,
	RunSkillScriptRequestSchema,
	UpsertAgentSkillInputSchema,
} from "@dental/shared";
import { z } from "zod";
import { roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/index.js";
import { zodToJsonSchema, type DentalToolContext, type DentalToolEntry } from "../dentalTools/types.js";

async function assertAgentWritePermission(
	context: DentalToolContext,
	messageRu: string,
): Promise<void> {
	const rawRole = context.userRole?.trim().toLowerCase() ?? "";
	if (
		rawRole === "owner" ||
		rawRole === "system_admin" ||
		(context.clinicMode === "solo_doctor" && rawRole === "doctor")
	) {
		return;
	}
	if (rawRole !== "") {
		const overrides = await fetchRoleMatrixOverrides(context.organizationId);
		if (roleHasPermissionWithOverrides(rawRole, "agent.write", overrides)) {
			return;
		}
	}
	throw new McpSecurityError(403, "ERR_AGENT_FORBIDDEN", messageRu);
}

async function assertVisibleMcpServerForContext(
	context: DentalToolContext,
	serverSlug: string,
): Promise<void> {
	const servers = await listAutoWiredMcpServers({
		organizationId: context.organizationId,
		userRole: context.userRole,
		branchId: context.branchId,
	});
	if (!servers.some((s) => s.slug === serverSlug)) {
		throw new McpSecurityError(
			403,
			"ERR_MCP_FORBIDDEN",
			`MCP сервер '${serverSlug}' недоступен для текущей роли или филиала.`,
		);
	}
}
import { McpSecurityError } from "./mcpClientPool.js";
import {
	callMcpToolOnHub,
	createOrUpsertMcpServer,
	getMcpPromptOnHub,
	listAutoWiredMcpServers,
	readMcpResourceOnHub,
	syncAndDiscoverMcpServer,
} from "./mcpHubService.js";
import { offloadResearchTask } from "./offloadAndMarginShield.js";
import {
	createAgentRule,
	createClinicAgentHook,
	listClinicAgentHooks,
} from "./rulesAndHooksService.js";
import { runBuiltinSkillScript } from "./skillScriptRunner.js";
import {
	readSkillBundleFileForAgent,
	readSkillBundleForAgent,
	upsertCustomAgentSkill,
} from "./skillService.js";

export const readSkillTool: DentalToolEntry<typeof ReadSkillRequestSchema> = {
	name: "read_skill",
	description:
		"Читает полную инструкцию SKILL.md и перечень файлов выбранного клинического или административного навыка.",
	titleRu: "Чтение инструкции навыка",
	schema: ReadSkillRequestSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "read_skill",
			description:
				"Читает полную инструкцию SKILL.md и перечень файлов выбранного клинического или административного навыка.",
			parameters: zodToJsonSchema(ReadSkillRequestSchema),
		},
	},
	async handler(args, context) {
		const skill = await readSkillBundleForAgent({
			organizationId: context.organizationId,
			userRole: context.userRole,
			sessionId: context.copilotSessionId,
			slug: args.slug,
		});
		if (!skill) {
			return { found: false, slug: args.slug };
		}
		return { found: true, skill };
	},
};

export const readSkillFileTool: DentalToolEntry<
	typeof ReadSkillFileRequestSchema
> = {
	name: "read_skill_file",
	description:
		"Читает дополнительный справочник или пример (`references/*`, `examples/*`, `resources/*`) внутри пакета навыка.",
	titleRu: "Чтение файла навыка",
	schema: ReadSkillFileRequestSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "read_skill_file",
			description:
				"Читает дополнительный справочник или пример (`references/*`, `examples/*`, `resources/*`) внутри пакета навыка.",
			parameters: zodToJsonSchema(ReadSkillFileRequestSchema),
		},
	},
	async handler(args, context) {
		const file = await readSkillBundleFileForAgent({
			organizationId: context.organizationId,
			userRole: context.userRole,
			sessionId: context.copilotSessionId,
			slug: args.slug,
			filePath: args.filePath,
		});
		if (!file) {
			return { found: false, slug: args.slug, filePath: args.filePath };
		}
		return { found: true, file };
	},
};

export const runSkillScriptTool: DentalToolEntry<
	typeof RunSkillScriptRequestSchema
> = {
	name: "run_skill_script",
	description:
		"Выполняет проверенный встроенный скрипт навыка в изолированном процессе с поддержкой сейфа секретов и SSRF-контролем.",
	titleRu: "Запуск скрипта навыка",
	schema: RunSkillScriptRequestSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "run_skill_script",
			description:
				"Выполняет проверенный встроенный скрипт навыка в изолированном процессе с поддержкой сейфа секретов и SSRF-контролем.",
			parameters: zodToJsonSchema(RunSkillScriptRequestSchema),
		},
	},
	async handler(args, context) {
		await assertAgentWritePermission(
			context,
			"Запуск скриптов навыков доступен только ролям с правом изменения настроек ассистента.",
		);
		return runBuiltinSkillScript({
			organizationId: context.organizationId,
			userId: context.userId,
			sessionId: context.copilotSessionId,
			skillSlug: args.slug,
			scriptPath: args.scriptPath,
			args: args.args,
			confirmToken: args.confirmToken,
		});
	},
};

export const upsertAgentSkillTool: DentalToolEntry<
	typeof UpsertAgentSkillInputSchema
> = {
	name: "upsert_agent_skill",
	description:
		"Создаёт или обновляет декларативный навык клиники (только текст SKILL.md, references/, examples/, resources/; загрузка исполняемых скриптов запрещена).",
	titleRu: "Сохранение навыка клиники",
	schema: UpsertAgentSkillInputSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "upsert_agent_skill",
			description:
				"Создаёт или обновляет декларативный навык клиники (только текст SKILL.md, references/, examples/, resources/; загрузка исполняемых скриптов запрещена).",
			parameters: zodToJsonSchema(UpsertAgentSkillInputSchema),
		},
	},
	async handler(args, context) {
		await assertAgentWritePermission(
			context,
			"Создание и изменение навыков ассистента недоступно для текущей роли.",
		);
		return upsertCustomAgentSkill({
			organizationId: context.organizationId,
			actorUserId: context.userId ?? null,
			payload: args,
		});
	},
};

export const proposeAgentRuleTool: DentalToolEntry<
	typeof CreateAgentRuleInputSchema
> = {
	name: "propose_agent_rule",
	description:
		"Создаёт правило поведения ассистента для клиники, филиала, роли или врача (правила автообучения требуют одобрения).",
	titleRu: "Создание правила ассистента",
	schema: CreateAgentRuleInputSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "propose_agent_rule",
			description:
				"Создаёт правило поведения ассистента для клиники, филиала, роли или врача (правила автообучения требуют одобрения).",
			parameters: zodToJsonSchema(CreateAgentRuleInputSchema),
		},
	},
	async handler(args, context) {
		await assertAgentWritePermission(
			context,
			"Создание правил ассистента недоступно для текущей роли.",
		);
		return createAgentRule({
			organizationId: context.organizationId,
			actorUserId: context.userId ?? null,
			payload: args,
		});
	},
};

const manageAgentHooksSchema = z
	.object({
		action: z.enum(["list", "create"]),
		hook: CreateAgentHookInputSchema.optional(),
	})
	.strict();

export const manageAgentHooksTool: DentalToolEntry<
	typeof manageAgentHooksSchema
> = {
	name: "manage_agent_hooks",
	description:
		"Просмотр и настройка событийных хуков ассистента (`pre_tool_call`, `post_tool_call`, `on_visit_draft`, `on_schedule_event`).",
	titleRu: "Управление хуками ассистента",
	schema: manageAgentHooksSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "manage_agent_hooks",
			description:
				"Просмотр и настройка событийных хуков ассистента (`pre_tool_call`, `post_tool_call`, `on_visit_draft`, `on_schedule_event`).",
			parameters: zodToJsonSchema(manageAgentHooksSchema),
		},
	},
	async handler(args, context) {
		if (args.action === "list") {
			const hooks = await listClinicAgentHooks({
				organizationId: context.organizationId,
			});
			return { hooks };
		}
		if (!args.hook) {
			throw new Error("Для создания хука требуется поле hook.");
		}
		await assertAgentWritePermission(
			context,
			"Создание хуков ассистента недоступно для текущей роли.",
		);
		const created = await createClinicAgentHook({
			organizationId: context.organizationId,
			actorUserId: context.userId ?? null,
			payload: args.hook,
		});
		return { created };
	},
};

const catalogMcpSchema = z.object({}).strict();

export const catalogMcpEntriesTool: DentalToolEntry<typeof catalogMcpSchema> = {
	name: "catalog_mcp_entries",
	description:
		"Список доступных и автоматически подключённых MCP-серверов клиники с их инструментами, ресурсами и промптами.",
	titleRu: "Каталог MCP-интеграций",
	schema: catalogMcpSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "catalog_mcp_entries",
			description:
				"Список доступных и автоматически подключённых MCP-серверов клиники с их инструментами, ресурсами и промптами.",
			parameters: zodToJsonSchema(catalogMcpSchema),
		},
	},
	async handler(_args, context) {
		const servers = await listAutoWiredMcpServers({
			organizationId: context.organizationId,
			userRole: context.userRole,
			branchId: context.branchId,
		});
		return {
			servers: servers.map((s) => ({
				slug: s.slug,
				title: s.title,
				transportType: s.transportType,
				toolMode: s.toolMode,
				toolsCount: Array.isArray(s.cachedToolsJson)
					? s.cachedToolsJson.length
					: 0,
				resourcesCount: Array.isArray(s.cachedResourcesJson)
					? s.cachedResourcesJson.length
					: 0,
				promptsCount: Array.isArray(s.cachedPromptsJson)
					? s.cachedPromptsJson.length
					: 0,
				instructionsMd: s.instructionsMd,
			})),
		};
	},
};

const searchMcpToolsSchema = z
	.object({
		query: z.string().trim().min(1).max(120),
	})
	.strict();

export const searchMcpToolsTool: DentalToolEntry<typeof searchMcpToolsSchema> = {
	name: "search_mcp_tools",
	description:
		"Поиск отложенных (lazy) инструментов по всем активным MCP-серверам клиники.",
	titleRu: "Поиск инструментов MCP",
	schema: searchMcpToolsSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "search_mcp_tools",
			description:
				"Поиск отложенных (lazy) инструментов по всем активным MCP-серверам клиники.",
			parameters: zodToJsonSchema(searchMcpToolsSchema),
		},
	},
	async handler(args, context) {
		const q = args.query.toLowerCase();
		const servers = await listAutoWiredMcpServers({
			organizationId: context.organizationId,
			userRole: context.userRole,
			branchId: context.branchId,
		});
		const matches: Array<{
			serverSlug: string;
			toolName: string;
			description: string | undefined;
		}> = [];
		for (const s of servers) {
			const tools = Array.isArray(s.cachedToolsJson) ? s.cachedToolsJson : [];
			for (const t of tools) {
				if (
					t.name.toLowerCase().includes(q) ||
					(t.description ?? "").toLowerCase().includes(q)
				) {
					matches.push({
						serverSlug: s.slug,
						toolName: t.name,
						description: t.description,
					});
				}
			}
		}
		return { matches: matches.slice(0, 20) };
	},
};

const inspectMcpToolSchema = z
	.object({
		serverSlug: z.string().trim().min(2).max(80),
		toolName: z.string().trim().min(1).max(160),
	})
	.strict();

export const inspectMcpToolTool: DentalToolEntry<typeof inspectMcpToolSchema> = {
	name: "inspect_mcp_tool",
	description:
		"Загружает полную схему параметров одного инструмента выбранного MCP-сервера.",
	titleRu: "Просмотр схемы инструмента MCP",
	schema: inspectMcpToolSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "inspect_mcp_tool",
			description:
				"Загружает полную схему параметров одного инструмента выбранного MCP-сервера.",
			parameters: zodToJsonSchema(inspectMcpToolSchema),
		},
	},
	async handler(args, context) {
		const servers = await listAutoWiredMcpServers({
			organizationId: context.organizationId,
			userRole: context.userRole,
			branchId: context.branchId,
		});
		const server = servers.find((s) => s.slug === args.serverSlug);
		if (!server) {
			return { found: false };
		}
		const tools = Array.isArray(server.cachedToolsJson)
			? server.cachedToolsJson
			: [];
		const tool = tools.find((t) => t.name === args.toolName);
		return tool ? { found: true, tool } : { found: false };
	},
};

const callMcpToolInputSchema = McpToolCallRequestSchema.extend({
	serverSlug: z.string().trim().min(2).max(80),
}).strict();

export const callMcpTool: DentalToolEntry<typeof callMcpToolInputSchema> = {
	name: "call_mcp_tool",
	description:
		"Выполняет инструмент подключённого MCP-сервера с фильтрацией 152-ФЗ, сжатием ответа и контролем безопасности.",
	titleRu: "Вызов инструмента MCP",
	schema: callMcpToolInputSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "call_mcp_tool",
			description:
				"Выполняет инструмент подключённого MCP-сервера с фильтрацией 152-ФЗ, сжатием ответа и контролем безопасности.",
			parameters: zodToJsonSchema(callMcpToolInputSchema),
		},
	},
	async handler(args, context) {
		await assertAgentWritePermission(
			context,
			"Вызов инструментов внешнего MCP-сервера недоступен для текущей роли.",
		);
		await assertVisibleMcpServerForContext(context, args.serverSlug);
		return callMcpToolOnHub({
			organizationId: context.organizationId,
			slug: args.serverSlug,
			toolName: args.toolName,
			args: args.arguments,
			sessionId: context.copilotSessionId,
			runtimeMode: context.runtimeMode,
		});
	},
};

const listMcpResourcesSchema = z
	.object({
		serverSlug: z.string().trim().min(2).max(80),
	})
	.strict();

export const listMcpResourcesTool: DentalToolEntry<
	typeof listMcpResourcesSchema
> = {
	name: "list_mcp_resources",
	description:
		"Список ресурсов (справочников/файлов) указанного MCP-сервера.",
	titleRu: "Ресурсы MCP-сервера",
	schema: listMcpResourcesSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "list_mcp_resources",
			description:
				"Список ресурсов (справочников/файлов) указанного MCP-сервера.",
			parameters: zodToJsonSchema(listMcpResourcesSchema),
		},
	},
	async handler(args, context) {
		const servers = await listAutoWiredMcpServers({
			organizationId: context.organizationId,
			userRole: context.userRole,
			branchId: context.branchId,
		});
		const server = servers.find((s) => s.slug === args.serverSlug);
		return {
			serverSlug: args.serverSlug,
			resources: server?.cachedResourcesJson ?? [],
		};
	},
};

const readMcpResourceSchema = z
	.object({
		serverSlug: z.string().trim().min(2).max(80),
		uri: z.string().trim().min(1).max(500),
	})
	.strict();

export const readMcpResourceTool: DentalToolEntry<typeof readMcpResourceSchema> =
	{
		name: "read_mcp_resource",
		description: "Чтение ресурса по URI с указанного MCP-сервера.",
		titleRu: "Чтение ресурса MCP",
		schema: readMcpResourceSchema,
		supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
		destructive: false,
		definition: {
			type: "function",
			function: {
				name: "read_mcp_resource",
				description: "Чтение ресурса по URI с указанного MCP-сервера.",
				parameters: zodToJsonSchema(readMcpResourceSchema),
			},
		},
		async handler(args, context) {
			await assertVisibleMcpServerForContext(context, args.serverSlug);
			return readMcpResourceOnHub({
				organizationId: context.organizationId,
				slug: args.serverSlug,
				uri: args.uri,
				sessionId: context.copilotSessionId,
				runtimeMode: context.runtimeMode,
			});
		},
	};

const getMcpPromptSchema = z
	.object({
		serverSlug: z.string().trim().min(2).max(80),
		promptName: z.string().trim().min(1).max(160),
		arguments: z.record(z.string(), z.string()).optional(),
	})
	.strict();

export const getMcpPromptTool: DentalToolEntry<typeof getMcpPromptSchema> = {
	name: "get_mcp_prompt",
	description: "Получение шаблона сценария (Prompt) от MCP-сервера.",
	titleRu: "Загрузка промпта MCP",
	schema: getMcpPromptSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "get_mcp_prompt",
			description: "Получение шаблона сценария (Prompt) от MCP-сервера.",
			parameters: zodToJsonSchema(getMcpPromptSchema),
		},
	},
	async handler(args, context) {
		await assertVisibleMcpServerForContext(context, args.serverSlug);
		return getMcpPromptOnHub({
			organizationId: context.organizationId,
			slug: args.serverSlug,
			promptName: args.promptName,
			args: args.arguments,
			sessionId: context.copilotSessionId,
			runtimeMode: context.runtimeMode,
		});
	},
};

const registerOrTestMcpSchema = z
	.object({
		action: z.enum(["register", "discover_and_test"]),
		slug: z.string().trim().min(2).max(80),
		serverConfig: CreateMcpServerInputSchema.optional(),
	})
	.strict();

export const registerOrTestMcpServerTool: DentalToolEntry<
	typeof registerOrTestMcpSchema
> = {
	name: "register_or_test_mcp_server",
	description:
		"Регистрация и проверка подключения MCP-сервера (с контролем безопасности транспорта и SHA-256 бинарников).",
	titleRu: "Настройка и тест MCP-сервера",
	schema: registerOrTestMcpSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "register_or_test_mcp_server",
			description:
				"Регистрация и проверка подключения MCP-сервера (с контролем безопасности транспорта и SHA-256 бинарников).",
			parameters: zodToJsonSchema(registerOrTestMcpSchema),
		},
	},
	async handler(args, context) {
		const rawRole = context.userRole?.trim().toLowerCase() ?? "";
		const isDirectPrivileged =
			rawRole === "owner" ||
			rawRole === "system_admin" ||
			(context.clinicMode === "solo_doctor" && rawRole === "doctor");
		let canManageMcp = isDirectPrivileged;
		if (!canManageMcp && rawRole !== "") {
			const overrides = await fetchRoleMatrixOverrides(context.organizationId);
			canManageMcp = roleHasPermissionWithOverrides(rawRole, "settings.write", overrides);
		}
		if (!canManageMcp) {
			throw new McpSecurityError(
				403,
				"ERR_MCP_FORBIDDEN",
				"Регистрация, изменение и проверка внешних MCP-серверов доступны только владельцу, системному администратору или роли с правом изменения настроек.",
			);
		}
		if (args.action === "register") {
			if (!args.serverConfig) {
				throw new Error("Для регистрации требуется serverConfig.");
			}
			if (args.serverConfig.slug !== args.slug) {
				throw new McpSecurityError(
					400,
					"ERR_MCP_SLUG_MISMATCH",
					`Код сервера в аргументе slug ('${args.slug}') не совпадает с serverConfig.slug ('${args.serverConfig.slug}').`,
				);
			}
			const saved = await createOrUpsertMcpServer({
				organizationId: context.organizationId,
				actorUserId: context.userId ?? null,
				payload: args.serverConfig,
			});
			return { saved };
		}
		return syncAndDiscoverMcpServer({
			organizationId: context.organizationId,
			slug: args.slug,
			runtimeMode: context.runtimeMode,
		});
	},
};

const offloadResearchSchema = z
	.object({
		topic: z.string().trim().min(2).max(200),
		rawContext: z.string().trim().min(10).max(80_000),
		maxSummaryTokens: z.number().int().min(64).max(600).default(600),
	})
	.strict();

export const offloadResearchTaskTool: DentalToolEntry<
	typeof offloadResearchSchema
> = {
	name: "offload_research_task",
	description:
		"Сжимает большой объём текста или справочных материалов через вспомогательную экономичную модель в краткую выжимку (<= 600 токенов).",
	titleRu: "Сжатие исследовательского контекста",
	schema: offloadResearchSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "offload_research_task",
			description:
				"Сжимает большой объём текста или справочных материалов через вспомогательную экономичную модель в краткую выжимку (<= 600 токенов).",
			parameters: zodToJsonSchema(offloadResearchSchema),
		},
	},
	async handler(args, context) {
		return offloadResearchTask({
			organizationId: context.organizationId,
			userId: context.userId,
			topic: args.topic,
			rawContext: args.rawContext,
			maxSummaryTokens: args.maxSummaryTokens,
		});
	},
};

export const c1c4ToolsRegistry: readonly DentalToolEntry[] = [
	readSkillTool,
	readSkillFileTool,
	runSkillScriptTool,
	upsertAgentSkillTool,
	proposeAgentRuleTool,
	manageAgentHooksTool,
	catalogMcpEntriesTool,
	searchMcpToolsTool,
	inspectMcpToolTool,
	callMcpTool,
	listMcpResourcesTool,
	readMcpResourceTool,
	getMcpPromptTool,
	registerOrTestMcpServerTool,
	offloadResearchTaskTool,
];
