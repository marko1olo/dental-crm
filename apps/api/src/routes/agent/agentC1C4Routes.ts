import {
	ConfiguratorApplyBatchInputSchema,
	ConfiguratorPreviewDiffInputSchema,
	ConfiguratorRollbackInputSchema,
	CreateAgentHookInputSchema,
	CreateAgentRuleInputSchema,
	CreateMcpServerInputSchema,
	CreateScheduledTaskInputSchema,
	ImportMcpConfigJsonInputSchema,
	McpToolCallRequestSchema,
	PatchAgentHookInputSchema,
	PatchAgentRuleInputSchema,
	PatchAgentSkillInputSchema,
	PatchMcpServerInputSchema,
	PatchScheduledTaskInputSchema,
	RunSkillScriptRequestSchema,
	Tier0RouteRequestSchema,
	UpsertAgentSkillInputSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { withTenantReadCtx } from "../../db/rls.js";
import { copilotSessions, organizations } from "../../db/schema.js";
import { isForeignUserSession } from "../../ai/session/copilotSessionTypes.js";
import {
	fetchRoleMatrixOverrides,
	permissionRefusalMessage,
	roleHasPermissionWithOverrides,
} from "../../security/permissionsModules/index.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { resolveRuntimeMode } from "./agentChatRoutes.js";
import {
	applySettingsDiffBatch,
	ConfiguratorRbacError,
	previewSettingsDiff,
	rollbackConfiguratorBatch,
	searchClinicSettingsForActor,
} from "../../ai/c1c4/configuratorService.js";
import {
	callMcpToolOnHub,
	createOrUpsertMcpServer,
	getMcpPromptOnHub,
	importMcpConfigJson,
	listAutoWiredMcpServers,
	patchMcpServer,
	readMcpResourceOnHub,
	syncAndDiscoverMcpServer,
} from "../../ai/c1c4/mcpHubService.js";
import { McpSecurityError } from "../../ai/c1c4/mcpClientPool.js";
import {
	getAiUsageBucketSummary,
	offloadResearchTask,
} from "../../ai/c1c4/offloadAndMarginShield.js";
import {
	createAgentRule,
	createClinicAgentHook,
	listClinicAgentHooks,
	listEffectiveRulesForContext,
	patchAgentRule,
	patchClinicAgentHook,
	RuleAndHookValidationError,
} from "../../ai/c1c4/rulesAndHooksService.js";
import {
	createScheduledTask,
	executeScheduledTaskNow,
	listScheduledTasks,
	patchScheduledTask,
	ScheduledTaskValidationError,
} from "../../ai/c1c4/scheduledTasksService.js";
import {
	runBuiltinSkillScript,
	SkillScriptSecurityError,
} from "../../ai/c1c4/skillScriptRunner.js";
import {
	listEffectiveSkillsForTenant,
	patchCustomAgentSkill,
	SkillSecurityError,
	upsertCustomAgentSkill,
} from "../../ai/c1c4/skillService.js";
import { routeTier0DeterministicWithDb } from "../../ai/c1c4/tier0DeterministicRouter.js";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { createResponseCloseAbortScope } from "../../lib/outboundCircuitBreaker.js";
import { SettingsEngineValidationError } from "../../services/settings/clinicSettingsEngine.js";

const C1C4_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const MCP_ADMIN_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

const MCP_ADMIN_PERMISSION = {
	customCheck: async (
		principal: VerifiedPrincipal,
		_request: FastifyRequest,
		reply: FastifyReply,
	): Promise<boolean> => {
		const role = principal.role.trim().toLowerCase();
		if (role === "owner" || role === "system_admin") {
			return true;
		}
		const overrides = await fetchRoleMatrixOverrides(principal.organizationId);
		if (roleHasPermissionWithOverrides(role, "settings.write", overrides)) {
			return true;
		}
		if (role === "doctor") {
			const [orgRow] = await withTenantReadCtx(principal.organizationId, (tx) =>
				tx
					.select({ clinicMode: organizations.clinicMode })
					.from(organizations)
					.where(eq(organizations.id, principal.organizationId))
					.limit(1),
			);
			// Только в явном solo_doctor врач управляет внешними MCP-серверами (settings.write).
			// DEFAULT_CLINIC_MODE = "one_chair" не должен молча открывать MCP-админку наёмному врачу в новой клинике
			// (единый контракт с c1c4Tools.ts:550, tier0 :375 и dicomRoutes.ts:65-67).
			if (orgRow?.clinicMode === "solo_doctor") {
				return true;
			}
		}
		reply.code(403).send({
			error: "PermissionDenied",
			permission: "settings.write",
			role: principal.role,
			message: permissionRefusalMessage(principal.role, "settings.write"),
		});
		return false;
	},
} as const;

const searchSettingsQuerySchema = z
	.object({
		q: z.string().trim().max(120).optional(),
		limit: z.coerce.number().int().min(1).max(30).optional(),
	})
	.strict();

const listSkillsQuerySchema = z
	.object({
		includeInactive: z.enum(["true", "false"]).optional(),
	})
	.strict();

const slugParamsSchema = z
	.object({
		slug: z.string().trim().min(2).max(80),
	})
	.strict();

const ruleIdParamsSchema = z
	.object({
		ruleId: z.string().uuid(),
	})
	.strict();

const hookIdParamsSchema = z
	.object({
		hookId: z.string().uuid(),
	})
	.strict();

const taskIdParamsSchema = z
	.object({
		taskId: z.string().uuid(),
	})
	.strict();

const runSkillScriptBodySchema = RunSkillScriptRequestSchema.omit({
	slug: true,
})
	.extend({
		sessionId: z.string().uuid().optional(),
	})
	.strict();

const mcpToolCallBodySchema = McpToolCallRequestSchema.extend({
	sessionId: z.string().uuid().optional(),
}).strict();

const mcpReadResourceQuerySchema = z
	.object({
		uri: z.string().trim().min(1).max(500),
		sessionId: z.string().uuid().optional(),
	})
	.strict();

const mcpGetPromptBodySchema = z
	.object({
		promptName: z.string().trim().min(1).max(160),
		arguments: z.record(z.string(), z.string()).optional(),
		sessionId: z.string().uuid().optional(),
	})
	.strict();

const offloadResearchBodySchema = z
	.object({
		topic: z.string().trim().min(2).max(200),
		rawContext: z.string().trim().min(10).max(80_000),
		maxSummaryTokens: z.number().int().min(64).max(600).default(600),
	})
	.strict();

const usageBucketsQuerySchema = z
	.object({
		days: z.coerce.number().int().min(1).max(365).optional(),
	})
	.strict();

async function handleC1C4Error(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof ConfiguratorRbacError) {
		await reply.code(403).send({ error: err.code, message: err.message });
		return true;
	}
	if (err instanceof SettingsEngineValidationError) {
		await reply
			.code(400)
			.send({ error: "ERR_SETTINGS_VALIDATION", message: err.message });
		return true;
	}
	if (
		err instanceof SkillSecurityError ||
		err instanceof SkillScriptSecurityError ||
		err instanceof RuleAndHookValidationError ||
		err instanceof McpSecurityError ||
		err instanceof ScheduledTaskValidationError
	) {
		await reply
			.code(err.statusCode)
			.send({ error: err.code, message: err.message });
		return true;
	}
	return false;
}

async function runWithC1C4Errors<T>(
	reply: FastifyReply,
	fn: () => Promise<T>,
): Promise<T | undefined> {
	try {
		return await fn();
	} catch (err: unknown) {
		const handled = await handleC1C4Error(err, reply);
		if (handled) {
			return undefined;
		}
		throw err;
	}
}

async function assertOwnedCopilotSession(
	organizationId: string,
	principal: VerifiedPrincipal,
	sessionId: string | undefined,
	reply: FastifyReply,
): Promise<boolean> {
	if (!sessionId) {
		return true;
	}
	const [session] = await withTenantReadCtx(organizationId, (tx) =>
		tx
			.select({
				id: copilotSessions.id,
				userId: copilotSessions.userId,
			})
			.from(copilotSessions)
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
					isNull(copilotSessions.deletedAt),
				),
			)
			.limit(1),
	);
	if (!session) {
		await reply.code(404).send({
			error: "ERR_SESSION_NOT_FOUND",
			message: "Сессия ассистента не найдена.",
		});
		return false;
	}
	if (isForeignUserSession(session.userId, principal.userId, principal.role)) {
		await reply.code(403).send({
			error: "ERR_SESSION_FORBIDDEN",
			message: "Доступ к чужой сессии ассистента запрещён.",
		});
		return false;
	}
	return true;
}

export async function registerAgentC1C4Routes(
	server: FastifyInstance,
): Promise<void> {
	// ==================== C1: Configurator + Tier 0 ====================
	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/configurator/settings",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		querySchema: searchSettingsQuerySchema,
		handler: async ({ tx, principal, organizationId, query, reply }) => {
			if (!principal.userId) {
				return reply.code(401).send({
					error: "StaffIdentityRequired",
					message: "Требуется личная авторизация сотрудника.",
				});
			}
			const actorUserId = principal.userId;
			return runWithC1C4Errors(reply, async () => {
				const settings = await searchClinicSettingsForActor({
					actor: {
						organizationId,
						userId: actorUserId,
						userRole: principal.role,
					},
					query: query.q,
					limit: query.limit,
					tx,
				});
				return { settings };
			});
		},
	});

	defineTenantQuery(server, {
		method: "POST",
		path: "/api/agent/configurator/preview-diff",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		bodySchema: ConfiguratorPreviewDiffInputSchema,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			if (!principal.userId) {
				return reply.code(401).send({
					error: "StaffIdentityRequired",
					message: "Требуется личная авторизация сотрудника.",
				});
			}
			const actorUserId = principal.userId;
			return runWithC1C4Errors(reply, () =>
				previewSettingsDiff({
					actor: {
						organizationId,
						userId: actorUserId,
						userRole: principal.role,
					},
					payload: body,
					tx,
				}),
			);
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/configurator/apply-batch",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: ConfiguratorApplyBatchInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			if (!principal.userId) {
				return reply.code(401).send({
					error: "StaffIdentityRequired",
					message: "Требуется личная авторизация сотрудника.",
				});
			}
			return applySettingsDiffBatch({
				actor: {
					organizationId,
					userId: principal.userId,
					userRole: principal.role,
				},
				payload: body,
				tx,
			});
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/configurator/rollback",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: ConfiguratorRollbackInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			if (!principal.userId) {
				return reply.code(401).send({
					error: "StaffIdentityRequired",
					message: "Требуется личная авторизация сотрудника.",
				});
			}
			return rollbackConfiguratorBatch({
				actor: {
					organizationId,
					userId: principal.userId,
					userRole: principal.role,
				},
				payload: body,
				tx,
			});
		},
	});

	defineTenantQuery(server, {
		method: "POST",
		path: "/api/agent/tier0/route",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		bodySchema: Tier0RouteRequestSchema,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			const [orgRow] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			return runWithC1C4Errors(reply, () =>
				routeTier0DeterministicWithDb({
					organizationId,
					userRole: principal.role,
					isSoloDoctor: orgRow?.clinicMode === "solo_doctor",
					prompt: body.prompt,
					tx,
				}),
			);
		},
	});

	// ==================== C2: Skills, Rules, Hooks ====================
	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/skills",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		querySchema: listSkillsQuerySchema,
		handler: async ({ tx, principal, organizationId, query, reply }) => {
			return runWithC1C4Errors(reply, async () => {
				const skills = await listEffectiveSkillsForTenant({
					organizationId,
					userRole: principal.role,
					includeInactive: query.includeInactive === "true",
					tx,
				});
				return { skills };
			});
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/skills",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: UpsertAgentSkillInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, principal, organizationId, body }) => {
			const skill = await upsertCustomAgentSkill({
				organizationId,
				actorUserId: principal.userId,
				payload: body,
				tx,
			});
			return { skill };
		},
	});

	defineTenantMutation(server, {
		method: "PATCH",
		path: "/api/agent/skills/:slug",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: slugParamsSchema,
		bodySchema: PatchAgentSkillInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, organizationId, params, body, reply }) => {
			const updated = await patchCustomAgentSkill({
				organizationId,
				skillIdOrSlug: params.slug,
				payload: body,
				tx,
			});
			if (!updated) {
				await reply.code(404).send({
					error: "ERR_SKILL_NOT_FOUND",
					message: "Навык ассистента не найден.",
				});
				return;
			}
			return { skill: updated };
		},
	});

	defineStreamRoute(server, {
		method: "POST",
		path: "/api/agent/skills/:slug/run-script",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		paramsSchema: slugParamsSchema,
		bodySchema: runSkillScriptBodySchema,
		handler: async ({ principal, organizationId, params, body, reply }) => {
			const ownsSession = await assertOwnedCopilotSession(
				organizationId,
				principal,
				body.sessionId,
				reply,
			);
			if (!ownsSession) {
				return;
			}
			return runWithC1C4Errors(reply, () =>
				runBuiltinSkillScript({
					organizationId,
					userId: principal.userId ?? undefined,
					sessionId: body.sessionId,
					skillSlug: params.slug,
					scriptPath: body.scriptPath,
					args: body.args,
					confirmToken: body.confirmToken,
				}),
			);
		},
	});

	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/rules",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		handler: async ({ tx, principal, organizationId, reply }) => {
			return runWithC1C4Errors(reply, async () => {
				const rules = await listEffectiveRulesForContext({
					organizationId,
					userRole: principal.role,
					userId: principal.userId ?? undefined,
					includeDisabled: true,
					tx,
				});
				return { rules };
			});
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/rules",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: CreateAgentRuleInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, principal, organizationId, body }) => {
			const rule = await createAgentRule({
				organizationId,
				actorUserId: principal.userId,
				payload: body,
				tx,
			});
			return { rule };
		},
	});

	defineTenantMutation(server, {
		method: "PATCH",
		path: "/api/agent/rules/:ruleId",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: ruleIdParamsSchema,
		bodySchema: PatchAgentRuleInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, organizationId, params, body, reply }) => {
			const updated = await patchAgentRule({
				organizationId,
				ruleId: params.ruleId,
				payload: body,
				tx,
			});
			if (!updated) {
				await reply.code(404).send({
					error: "ERR_RULE_NOT_FOUND",
					message: "Правило не найдено.",
				});
				return;
			}
			return { rule: updated };
		},
	});

	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/hooks",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, reply }) => {
			return runWithC1C4Errors(reply, async () => {
				const hooks = await listClinicAgentHooks({ organizationId, tx });
				return { hooks };
			});
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/hooks",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: CreateAgentHookInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, principal, organizationId, body }) => {
			const hook = await createClinicAgentHook({
				organizationId,
				actorUserId: principal.userId,
				payload: body,
				tx,
			});
			return { hook };
		},
	});

	defineTenantMutation(server, {
		method: "PATCH",
		path: "/api/agent/hooks/:hookId",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: hookIdParamsSchema,
		bodySchema: PatchAgentHookInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, organizationId, params, body, reply }) => {
			const updated = await patchClinicAgentHook({
				organizationId,
				hookId: params.hookId,
				payload: body,
				tx,
			});
			if (!updated) {
				await reply.code(404).send({
					error: "ERR_HOOK_NOT_FOUND",
					message: "Хук не найден.",
				});
				return;
			}
			return { hook: updated };
		},
	});

	// ==================== C3: Real MCP Hub ====================
	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/mcp/servers",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		handler: async ({ tx, principal, organizationId, reply }) => {
			return runWithC1C4Errors(reply, async () => {
				const servers = await listAutoWiredMcpServers({
					organizationId,
					userRole: principal.role,
					includeDisabled: true,
					tx,
				});
				return { servers };
			});
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/mcp/servers",
		permission: MCP_ADMIN_PERMISSION,
		authOptions: MCP_ADMIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: CreateMcpServerInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, principal, organizationId, body }) => {
			const mcpServer = await createOrUpsertMcpServer({
				organizationId,
				actorUserId: principal.userId,
				payload: body,
				tx,
			});
			return { server: mcpServer };
		},
	});

	defineTenantMutation(server, {
		method: "PATCH",
		path: "/api/agent/mcp/servers/:slug",
		permission: MCP_ADMIN_PERMISSION,
		authOptions: MCP_ADMIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: slugParamsSchema,
		bodySchema: PatchMcpServerInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, organizationId, params, body, reply }) => {
			const updated = await patchMcpServer({
				organizationId,
				slug: params.slug,
				payload: body,
				tx,
			});
			if (!updated) {
				await reply.code(404).send({
					error: "ERR_MCP_SERVER_NOT_FOUND",
					message: "MCP сервер не найден.",
				});
				return;
			}
			return { server: updated };
		},
	});

	defineStreamRoute(server, {
		method: "POST",
		path: "/api/agent/mcp/import-config",
		permission: MCP_ADMIN_PERMISSION,
		authOptions: MCP_ADMIN_AUTH_OPTIONS,
		bodySchema: ImportMcpConfigJsonInputSchema,
		handler: async ({ principal, organizationId, body, reply }) => {
			return runWithC1C4Errors(reply, () =>
				importMcpConfigJson({
					organizationId,
					actorUserId: principal.userId,
					payload: body,
				}),
			);
		},
	});

	defineStreamRoute(server, {
		method: "POST",
		path: "/api/agent/mcp/:slug/discover",
		permission: MCP_ADMIN_PERMISSION,
		authOptions: MCP_ADMIN_AUTH_OPTIONS,
		paramsSchema: slugParamsSchema,
		handler: async ({ organizationId, params, request, reply }) => {
			return runWithC1C4Errors(reply, async () => {
				const result = await syncAndDiscoverMcpServer({
					organizationId,
					slug: params.slug,
					runtimeMode: resolveRuntimeMode(request),
				});
				if (!result) {
					await reply.code(404).send({
						error: "ERR_MCP_SERVER_NOT_FOUND",
						message: "MCP сервер не найден.",
					});
					return;
				}
				return result;
			});
		},
	});

	defineStreamRoute(server, {
		method: "POST",
		path: "/api/agent/mcp/:slug/call",
		permission: MCP_ADMIN_PERMISSION,
		authOptions: MCP_ADMIN_AUTH_OPTIONS,
		paramsSchema: slugParamsSchema,
		bodySchema: mcpToolCallBodySchema,
		handler: async ({ principal, organizationId, params, body, request, reply }) => {
			const ownsSession = await assertOwnedCopilotSession(
				organizationId,
				principal,
				body.sessionId,
				reply,
			);
			if (!ownsSession) {
				return;
			}
			return runWithC1C4Errors(reply, () =>
				callMcpToolOnHub({
					organizationId,
					slug: params.slug,
					toolName: body.toolName,
					args: body.arguments,
					sessionId: body.sessionId,
					runtimeMode: resolveRuntimeMode(request),
				}),
			);
		},
	});

	defineStreamRoute(server, {
		method: "GET",
		path: "/api/agent/mcp/:slug/resources",
		permission: MCP_ADMIN_PERMISSION,
		authOptions: MCP_ADMIN_AUTH_OPTIONS,
		paramsSchema: slugParamsSchema,
		querySchema: mcpReadResourceQuerySchema,
		handler: async ({ principal, organizationId, params, query, request, reply }) => {
			const ownsSession = await assertOwnedCopilotSession(
				organizationId,
				principal,
				query.sessionId,
				reply,
			);
			if (!ownsSession) {
				return;
			}
			return runWithC1C4Errors(reply, () =>
				readMcpResourceOnHub({
					organizationId,
					slug: params.slug,
					uri: query.uri,
					sessionId: query.sessionId,
					runtimeMode: resolveRuntimeMode(request),
				}),
			);
		},
	});

	defineStreamRoute(server, {
		method: "POST",
		path: "/api/agent/mcp/:slug/prompts",
		permission: MCP_ADMIN_PERMISSION,
		authOptions: MCP_ADMIN_AUTH_OPTIONS,
		paramsSchema: slugParamsSchema,
		bodySchema: mcpGetPromptBodySchema,
		handler: async ({ principal, organizationId, params, body, request, reply }) => {
			const ownsSession = await assertOwnedCopilotSession(
				organizationId,
				principal,
				body.sessionId,
				reply,
			);
			if (!ownsSession) {
				return;
			}
			return runWithC1C4Errors(reply, () =>
				getMcpPromptOnHub({
					organizationId,
					slug: params.slug,
					promptName: body.promptName,
					args: body.arguments,
					sessionId: body.sessionId,
					runtimeMode: resolveRuntimeMode(request),
				}),
			);
		},
	});

	// ==================== C4: Heartbeat, Offload & Margin Shield ====================
	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/scheduled-tasks",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, reply }) => {
			return runWithC1C4Errors(reply, async () => {
				const tasks = await listScheduledTasks({ organizationId, tx });
				return { tasks };
			});
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/scheduled-tasks",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: CreateScheduledTaskInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			if (!principal.userId) {
				await reply.code(403).send({
					error: "ERR_STAFF_USER_REQUIRED",
					message: "Создание регламентных задач доступно только от имени сотрудника.",
				});
				return;
			}
			const task = await createScheduledTask({
				organizationId,
				ownerUserId: principal.userId,
				payload: body,
				tx,
			});
			return { task };
		},
	});

	defineTenantMutation(server, {
		method: "PATCH",
		path: "/api/agent/scheduled-tasks/:taskId",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: taskIdParamsSchema,
		bodySchema: PatchScheduledTaskInputSchema,
		onHandlerError: handleC1C4Error,
		handler: async ({ tx, organizationId, params, body, reply }) => {
			const updated = await patchScheduledTask({
				organizationId,
				taskId: params.taskId,
				payload: body,
				tx,
			});
			if (!updated) {
				await reply.code(404).send({
					error: "ERR_SCHEDULED_TASK_NOT_FOUND",
					message: "Регламентная задача не найдена.",
				});
				return;
			}
			return { task: updated };
		},
	});

	defineStreamRoute(server, {
		method: "POST",
		path: "/api/agent/scheduled-tasks/:taskId/run",
		permission: "agent.write",
		authOptions: C1C4_AUTH_OPTIONS,
		paramsSchema: taskIdParamsSchema,
		handler: async ({ organizationId, params, reply }) => {
			return runWithC1C4Errors(reply, async () => {
				const outcome = await executeScheduledTaskNow({
					organizationId,
					taskId: params.taskId,
				});
				if (!outcome) {
					await reply.code(404).send({
						error: "ERR_SCHEDULED_TASK_NOT_FOUND",
						message: "Регламентная задача не найдена.",
					});
					return;
				}
				return outcome;
			});
		},
	});

	defineStreamRoute(server, {
		method: "POST",
		path: "/api/agent/offload-research",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		bodySchema: offloadResearchBodySchema,
		handler: async ({ principal, organizationId, body, reply }) => {
			const abortScope = createResponseCloseAbortScope(reply.raw);
			try {
				return await runWithC1C4Errors(reply, () =>
					offloadResearchTask({
						organizationId,
						userId: principal.userId ?? undefined,
						topic: body.topic,
						rawContext: body.rawContext,
						maxSummaryTokens: body.maxSummaryTokens,
						signal: abortScope.signal,
					}),
				);
			} finally {
				abortScope.cleanup();
			}
		},
	});

	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/usage-buckets",
		permission: "agent.read",
		authOptions: C1C4_AUTH_OPTIONS,
		querySchema: usageBucketsQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			return runWithC1C4Errors(reply, async () => {
				const buckets = await getAiUsageBucketSummary({
					organizationId,
					sinceDays: query.days,
					tx,
				});
				return { buckets };
			});
		},
	});
}
