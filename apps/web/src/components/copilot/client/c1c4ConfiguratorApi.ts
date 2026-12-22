/**
 * c1c4ConfiguratorApi.ts — Типизированный API-клиент для контура C1–C4:
 * - ИИ-Конфигуратор клиники (preview-diff, apply-batch, rollback, search settings)
 * - Безопасная запись секретов напрямую в Vault (/api/settings/v2/secrets)
 * - Навыки (SKILL.md), Иерархические Правила, Хуки, MCP Hub и Регламентные задачи
 *
 * Инварианты: 0 any / 0 as T / unwrapApiEnvelope + Zod safeParse / Idempotency-Key UUIDv7.
 */

import {
	AgentHookEventSchema,
	AgentRuleLayerSchema,
	AgentRuleSourceSchema,
	AgentSkillActivationModeSchema,
	AgentSkillFileCategorySchema,
	AutoWiringRuleSchema,
	McpToolModeSchema,
	McpTransportTypeSchema,
	RunSkillScriptResultSchema,
	ScheduledTaskRunStatusSchema,
	Tier0RouteResultSchema,
	generateUuidV7,
	type CreateAgentHookInput,
	type CreateAgentRuleInput,
	type CreateMcpServerInput,
	type CreateScheduledTaskInput,
	type ImportMcpConfigJsonInput,
	type PatchAgentHookInput,
	type PatchAgentRuleInput,
	type PatchAgentSkillInput,
	type PatchMcpServerInput,
	type PatchScheduledTaskInput,
	type RunSkillScriptResult,
	type Tier0RouteResult,
	type UpsertAgentSkillInput,
} from "@dental/shared";
import { z } from "zod";
import {
	parseJsonEnvelope,
} from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";

export const configuratorSettingSearchItemSchema = z.object({
	key: z.string(),
	titleRu: z.string(),
	descriptionRu: z.string(),
	section: z.string(),
	domain: z.string(),
	allowedScopes: z.array(z.enum(["org", "branch", "workstation", "user"])),
	currentValue: z.unknown(),
	effectiveScope: z.string(),
	defaultValue: z.unknown(),
	saveMode: z.string(),
	score: z.number(),
});
export type ConfiguratorSettingSearchItemDto = z.infer<
	typeof configuratorSettingSearchItemSchema
>;

export const configuratorDiffEntrySchema = z.object({
	key: z.string(),
	titleRu: z.string(),
	scopeType: z.enum(["org", "branch", "workstation", "user"]),
	scopeId: z.string().nullable(),
	oldValue: z.unknown(),
	newValue: z.unknown(),
	changed: z.boolean(),
	isSecret: z.boolean(),
	saveMode: z.string(),
});
export type ConfiguratorDiffEntryDto = z.infer<typeof configuratorDiffEntrySchema>;

export const configuratorPreviewDiffResponseSchema = z.object({
	diffs: z.array(configuratorDiffEntrySchema),
	changedCount: z.number().int().nonnegative(),
});
export type ConfiguratorPreviewDiffResponseDto = z.infer<
	typeof configuratorPreviewDiffResponseSchema
>;

export const configuratorApplyBatchResponseSchema = z.object({
	batchId: z.string(),
	updatedCount: z.number().int().nonnegative(),
	updatedKeys: z.array(z.string()),
	diffs: z.array(configuratorDiffEntrySchema),
});
export type ConfiguratorApplyBatchResponseDto = z.infer<
	typeof configuratorApplyBatchResponseSchema
>;

export const configuratorRollbackResponseSchema = z.object({
	revertedCount: z.number().int().nonnegative(),
	revertBatchId: z.string(),
	revertedKeys: z.array(z.string()),
});
export type ConfiguratorRollbackResponseDto = z.infer<
	typeof configuratorRollbackResponseSchema
>;

export const skillBundleFileViewSchema = z.object({
	path: z.string(),
	category: AgentSkillFileCategorySchema,
	content: z.string(),
	sha256: z.string().optional(),
});

export const agentSkillDtoSchema = z.object({
	id: z.string().nullable(),
	slug: z.string(),
	title: z.string(),
	description: z.string(),
	scopeType: z.enum(["platform", "organization", "role"]),
	scopeId: z.string().nullable(),
	activationMode: AgentSkillActivationModeSchema,
	instructionMd: z.string(),
	bundleFiles: z.array(skillBundleFileViewSchema).default([]),
	autoWiringRule: AutoWiringRuleSchema.default({}),
	isBuiltin: z.boolean(),
	isEnabled: z.boolean(),
	autoWiredActive: z.boolean(),
});
export type AgentSkillDto = z.infer<typeof agentSkillDtoSchema>;

export const agentRuleDtoSchema = z.object({
	id: z.string().nullable(),
	layer: AgentRuleLayerSchema,
	title: z.string(),
	ruleMarkdown: z.string(),
	activationMode: AgentSkillActivationModeSchema,
	contextMatchers: z.array(z.string()).default([]),
	source: AgentRuleSourceSchema,
	isEnabled: z.boolean(),
	reviewedByOwner: z.boolean(),
});
export type AgentRuleDto = z.infer<typeof agentRuleDtoSchema>;

export const agentHookDtoSchema = z.object({
	id: z.string(),
	hookEvent: AgentHookEventSchema,
	matcherToolOrTopic: z.string(),
	actionSkillId: z.string().nullable().optional(),
	actionSkillSlug: z.string().nullable().optional(),
	actionType: z.enum(["inject_context", "run_skill_read_only", "block_with_message"]),
	actionPayloadJson: z.record(z.string(), z.unknown()).default({}),
	priority: z.number().int(),
	isEnabled: z.boolean(),
});
export type AgentHookDto = z.infer<typeof agentHookDtoSchema>;

export const mcpCachedToolSummarySchema = z.object({
	name: z.string(),
	description: z.string().optional(),
	inputSchema: z.record(z.string(), z.unknown()).optional(),
});
export type McpCachedToolSummaryDto = z.infer<typeof mcpCachedToolSummarySchema>;

export const mcpCachedResourceSummarySchema = z.object({
	uri: z.string(),
	name: z.string(),
	description: z.string().optional(),
	mimeType: z.string().optional(),
});
export type McpCachedResourceSummaryDto = z.infer<typeof mcpCachedResourceSummarySchema>;

export const mcpCachedPromptSummarySchema = z.object({
	name: z.string(),
	description: z.string().optional(),
	arguments: z
		.array(
			z.object({
				name: z.string(),
				description: z.string().optional(),
				required: z.boolean().optional(),
			}),
		)
		.optional(),
});
export type McpCachedPromptSummaryDto = z.infer<typeof mcpCachedPromptSummarySchema>;

export const clinicMcpServerDtoSchema = z.object({
	id: z.string(),
	slug: z.string(),
	title: z.string(),
	transportType: McpTransportTypeSchema,
	workstationId: z.string().nullable().optional(),
	endpointUrl: z.string().nullable().optional(),
	command: z.string().nullable().optional(),
	argsJson: z.array(z.string()).default([]),
	envSecretKeysJson: z.array(z.string()).default([]),
	allowedEgressHosts: z.array(z.string()).default([]),
	binarySha256: z.string().nullable().optional(),
	toolMode: McpToolModeSchema.default("lazy"),
	isPrivateLanAllowed: z.boolean().default(false),
	instructionsMd: z.string().nullable().optional(),
	autoWiringRuleJson: AutoWiringRuleSchema.default({}),
	cachedToolsJson: z.array(mcpCachedToolSummarySchema).default([]),
	cachedResourcesJson: z.array(mcpCachedResourceSummarySchema).default([]),
	cachedPromptsJson: z.array(mcpCachedPromptSummarySchema).default([]),
	isEnabled: z.boolean().default(true),
	lastHealthOk: z.boolean().nullable().optional(),
	lastHealthCheckedAt: z.string().nullable().optional(),
	lastHealthError: z.string().nullable().optional(),
});
export type ClinicMcpServerDto = z.infer<typeof clinicMcpServerDtoSchema>;

export const agentScheduledTaskDtoSchema = z.object({
	id: z.string(),
	title: z.string(),
	cronExpression: z.string(),
	sqlPrecheckKey: z.string().nullable().optional(),
	promptTemplate: z.string(),
	skillId: z.string().nullable().optional(),
	maxCostKopecksPerRun: z.number().int(),
	maxDailyCostKopecks: z.number().int(),
	spentTodayKopecks: z.number().int().default(0),
	isEnabled: z.boolean(),
	consecutiveFailures: z.number().int().default(0),
	lastRunAt: z.string().nullable().optional(),
	nextRunAt: z.string().nullable().optional(),
	lastStatus: z.string().nullable().optional(),
	lastSummaryRu: z.string().nullable().optional(),
});
export type AgentScheduledTaskDto = z.infer<typeof agentScheduledTaskDtoSchema>;

export const scheduledTaskExecutionOutcomeSchema = z.object({
	taskId: z.string(),
	status: ScheduledTaskRunStatusSchema,
	tokensSpent: z.number().int().nonnegative(),
	costKopecks: z.number().int().nonnegative(),
	anomalyCount: z.number().int().nonnegative(),
	summaryRu: z.string(),
});
export type ScheduledTaskExecutionOutcomeDto = z.infer<
	typeof scheduledTaskExecutionOutcomeSchema
>;

export const aiUsageBucketDtoSchema = z.object({
	costBucket: z.string(),
	requestsCount: z.number().int().nonnegative(),
	promptTokens: z.number().int().nonnegative(),
	completionTokens: z.number().int().nonnegative(),
	costKopecks: z.number().int().nonnegative(),
});
export type AiUsageBucketDto = z.infer<typeof aiUsageBucketDtoSchema>;

const searchSettingsResponseSchema = z.object({
	settings: z.array(configuratorSettingSearchItemSchema),
});

const skillsListResponseSchema = z.object({
	skills: z.array(agentSkillDtoSchema),
});

const skillSingleResponseSchema = z.object({
	skill: agentSkillDtoSchema,
});

const rulesListResponseSchema = z.object({
	rules: z.array(agentRuleDtoSchema),
});

const rawRuleRowSchema = z.object({
	id: z.string(),
	layer: AgentRuleLayerSchema,
	title: z.string(),
	ruleMarkdown: z.string(),
	activationMode: AgentSkillActivationModeSchema,
	contextMatchersJson: z.array(z.string()).default([]),
	source: AgentRuleSourceSchema,
	isEnabled: z.boolean(),
	reviewedByOwner: z.boolean(),
});

const ruleSingleResponseSchema = z.object({
	rule: rawRuleRowSchema,
});

const hooksListResponseSchema = z.object({
	hooks: z.array(agentHookDtoSchema),
});

const hookSingleResponseSchema = z.object({
	hook: agentHookDtoSchema,
});

const mcpServersListResponseSchema = z.object({
	servers: z.array(clinicMcpServerDtoSchema),
});

const mcpServerSingleResponseSchema = z.object({
	server: clinicMcpServerDtoSchema,
});

const mcpImportConfigResponseSchema = z.object({
	importedCount: z.number().int().nonnegative(),
	servers: z.array(
		z.object({
			slug: z.string(),
			transportType: McpTransportTypeSchema,
			migratedSecretKeys: z.array(z.string()),
		}),
	),
});

const mcpDiscoverResponseSchema = z.object({
	server: clinicMcpServerDtoSchema,
	discovery: z.object({
		tools: z.array(mcpCachedToolSummarySchema).default([]),
		resources: z.array(mcpCachedResourceSummarySchema).default([]),
		prompts: z.array(mcpCachedPromptSummarySchema).default([]),
		instructions: z.string().nullable().default(null),
	}),
});

const mcpReadResourceResponseSchema = z.object({
	serverSlug: z.string(),
	uri: z.string(),
	estimatedTokens: z.number().int().nonnegative(),
	truncated: z.boolean(),
	wrappedOutput: z.string(),
});

const mcpGetPromptResponseSchema = z.object({
	serverSlug: z.string(),
	promptName: z.string(),
	estimatedTokens: z.number().int().nonnegative(),
	truncated: z.boolean(),
	wrappedOutput: z.string(),
});

export const mcpCallToolResponseSchema = z.object({
	serverSlug: z.string(),
	toolName: z.string(),
	isError: z.boolean(),
	estimatedTokens: z.number().int().nonnegative(),
	truncated: z.boolean(),
	wrappedOutput: z.string(),
	rawPrunedText: z.string(),
});
export type McpCallToolResponseDto = z.infer<typeof mcpCallToolResponseSchema>;

export const offloadResearchResponseSchema = z.object({
	ok: z.boolean(),
	model: z.string(),
	provider: z.string(),
	mode: z.enum(["lite_model", "offline_extractive_summary"]),
	summaryText: z.string(),
	estimatedTokens: z.number().int().nonnegative(),
	truncated: z.boolean(),
	promptTokens: z.number().int().nonnegative(),
	completionTokens: z.number().int().nonnegative(),
	costKopecks: z.number().int().nonnegative(),
	costKopecksExact: z.string(),
	fallbackReason: z.string().optional(),
});
export type OffloadResearchResponseDto = z.infer<typeof offloadResearchResponseSchema>;

const scheduledTasksListResponseSchema = z.object({
	tasks: z.array(agentScheduledTaskDtoSchema),
});

const scheduledTaskSingleResponseSchema = z.object({
	task: agentScheduledTaskDtoSchema,
});

const usageBucketsResponseSchema = z.object({
	buckets: z.array(aiUsageBucketDtoSchema),
});

const vaultSecretSaveResponseSchema = z.object({
	ok: z.boolean().optional(),
	secret: z.object({
		id: z.string(),
		secretKey: z.string(),
		providerGroup: z.string(),
		maskedHint: z.string().nullable().default(null),
	}),
});

export type VaultRouteProviderGroup =
	| "ai"
	| "messengers"
	| "telephony"
	| "acquiring"
	| "backup"
	| "gov"
	| "lookup"
	| "network";

function normalizeVaultProviderGroup(raw: string): VaultRouteProviderGroup {
	if (
		raw === "ai" ||
		raw === "messengers" ||
		raw === "telephony" ||
		raw === "acquiring" ||
		raw === "backup" ||
		raw === "gov" ||
		raw === "lookup" ||
		raw === "network"
	) {
		return raw;
	}
	return "network";
}

export async function searchConfiguratorSettings(
	query?: string,
	limit = 15,
	apiBaseUrl?: string | null,
): Promise<readonly ConfiguratorSettingSearchItemDto[]> {
	const params = new URLSearchParams();
	if (query && query.trim()) params.set("q", query.trim());
	params.set("limit", String(limit));
	const url = resolveApiUrl(
		`/api/agent/configurator/settings?${params.toString()}`,
		apiBaseUrl,
	);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	const parsed = await parseJsonEnvelope(
		res,
		searchSettingsResponseSchema,
		"Не удалось загрузить каталог настроек для ассистента",
	);
	return parsed.settings;
}

export async function previewConfiguratorDiff(
	input: {
		readonly patches: ReadonlyArray<{
			readonly key: string;
			readonly value: unknown;
			readonly scopeType?: "org" | "branch" | "workstation" | "user" | undefined;
			readonly scopeId?: string | null | undefined;
		}>;
		readonly reason?: string | undefined;
	},
	apiBaseUrl?: string | null,
): Promise<ConfiguratorPreviewDiffResponseDto> {
	const url = resolveApiUrl("/api/agent/configurator/preview-diff", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalReadHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
		}),
		body: JSON.stringify({
			patches: input.patches.map((p) => ({
				key: p.key,
				value: p.value,
				scopeType: p.scopeType ?? "org",
				...(p.scopeId !== undefined ? { scopeId: p.scopeId } : {}),
			})),
			...(input.reason ? { reason: input.reason } : {}),
		}),
	});
	return parseJsonEnvelope(
		res,
		configuratorPreviewDiffResponseSchema,
		"Не удалось построить предпросмотр изменений настроек",
	);
}

export async function applyConfiguratorBatch(
	input: {
		readonly patches: ReadonlyArray<{
			readonly key: string;
			readonly value: unknown;
			readonly scopeType?: "org" | "branch" | "workstation" | "user" | undefined;
			readonly scopeId?: string | null | undefined;
		}>;
		readonly reason?: string | undefined;
		readonly confirmToken?: string | undefined;
	},
	apiBaseUrl?: string | null,
): Promise<ConfiguratorApplyBatchResponseDto> {
	const url = resolveApiUrl("/api/agent/configurator/apply-batch", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			patches: input.patches.map((p) => ({
				key: p.key,
				value: p.value,
				scopeType: p.scopeType ?? "org",
				...(p.scopeId !== undefined ? { scopeId: p.scopeId } : {}),
			})),
			reason: input.reason ?? "Настройка клиники через ассистента",
			...(input.confirmToken ? { confirmToken: input.confirmToken } : {}),
		}),
	});
	return parseJsonEnvelope(
		res,
		configuratorApplyBatchResponseSchema,
		"Не удалось применить изменения настроек",
	);
}

export async function rollbackConfiguratorBatch(
	input: {
		readonly auditId: string;
		readonly reason?: string | undefined;
	},
	apiBaseUrl?: string | null,
): Promise<ConfiguratorRollbackResponseDto> {
	const url = resolveApiUrl("/api/agent/configurator/rollback", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			auditId: input.auditId,
			reason: input.reason ?? "Откат изменений из карточки предпросмотра",
		}),
	});
	return parseJsonEnvelope(
		res,
		configuratorRollbackResponseSchema,
		"Не удалось откатить применённые настройки",
	);
}

export async function saveSecretDirectToVault(
	input: {
		readonly secretKey: string;
		readonly providerGroup: string;
		readonly plaintextValue: string;
		readonly scopeType?: "org" | "branch" | "workstation" | "user" | undefined;
		readonly scopeId?: string | undefined;
		readonly reason?: string | undefined;
	},
	apiBaseUrl?: string | null,
): Promise<{ readonly id: string; readonly secretKey: string; readonly maskedHint: string | null }> {
	const url = resolveApiUrl("/api/settings/v2/secrets", apiBaseUrl);
	const res = await fetch(url, {
		method: "PUT",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			scopeType: input.scopeType ?? "org",
			...(input.scopeId ? { scopeId: input.scopeId } : {}),
			secretKey: input.secretKey,
			providerGroup: normalizeVaultProviderGroup(input.providerGroup),
			plaintextValue: input.plaintextValue,
			changeSource: "ai_copilot",
			reason: input.reason ?? "Безопасный ввод через форму защищённого сейфа",
		}),
	});
	const parsed = await parseJsonEnvelope(
		res,
		vaultSecretSaveResponseSchema,
		"Не удалось сохранить секретный ключ в хранилище клиники",
	);
	return parsed.secret;
}

export async function fetchAgentSkills(
	includeInactive = true,
	apiBaseUrl?: string | null,
): Promise<readonly AgentSkillDto[]> {
	const url = resolveApiUrl(
		`/api/agent/skills?includeInactive=${includeInactive ? "true" : "false"}`,
		apiBaseUrl,
	);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	const parsed = await parseJsonEnvelope(
		res,
		skillsListResponseSchema,
		"Не удалось загрузить навыки ассистента",
	);
	return parsed.skills;
}

export async function upsertAgentSkill(
	input: UpsertAgentSkillInput,
	apiBaseUrl?: string | null,
): Promise<AgentSkillDto> {
	const url = resolveApiUrl("/api/agent/skills", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		skillSingleResponseSchema,
		"Не удалось сохранить навык ассистента",
	);
	return parsed.skill;
}

export async function patchAgentSkill(
	slug: string,
	patch: PatchAgentSkillInput,
	apiBaseUrl?: string | null,
): Promise<AgentSkillDto> {
	const url = resolveApiUrl(`/api/agent/skills/${encodeURIComponent(slug)}`, apiBaseUrl);
	const res = await fetch(url, {
		method: "PATCH",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(patch),
	});
	const parsed = await parseJsonEnvelope(
		res,
		skillSingleResponseSchema,
		"Не удалось обновить навык ассистента",
	);
	return parsed.skill;
}

export async function runAgentSkillScript(
	slug: string,
	body: {
		readonly scriptPath?: string | undefined;
		readonly args?: Record<string, unknown> | undefined;
		readonly confirmToken?: string | undefined;
		readonly allowPrivateLanForAllowedHost?: boolean | undefined;
	},
	apiBaseUrl?: string | null,
): Promise<RunSkillScriptResult> {
	const url = resolveApiUrl(
		`/api/agent/skills/${encodeURIComponent(slug)}/run-script`,
		apiBaseUrl,
	);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			scriptPath: body.scriptPath ?? "scripts/run.mjs",
			args: body.args ?? {},
			...(body.confirmToken ? { confirmToken: body.confirmToken } : {}),
			...(body.allowPrivateLanForAllowedHost !== undefined
				? { allowPrivateLanForAllowedHost: body.allowPrivateLanForAllowedHost }
				: {}),
		}),
	});
	return parseJsonEnvelope(
		res,
		RunSkillScriptResultSchema,
		"Не удалось выполнить сценарий навыка",
	);
}

export async function fetchAgentRules(
	apiBaseUrl?: string | null,
): Promise<readonly AgentRuleDto[]> {
	const url = resolveApiUrl("/api/agent/rules", apiBaseUrl);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	const parsed = await parseJsonEnvelope(
		res,
		rulesListResponseSchema,
		"Не удалось загрузить правила ассистента",
	);
	return parsed.rules;
}

export async function createAgentRule(
	input: CreateAgentRuleInput,
	apiBaseUrl?: string | null,
): Promise<AgentRuleDto> {
	const url = resolveApiUrl("/api/agent/rules", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		ruleSingleResponseSchema,
		"Не удалось создать правило ассистента",
	);
	return {
		id: parsed.rule.id,
		layer: parsed.rule.layer,
		title: parsed.rule.title,
		ruleMarkdown: parsed.rule.ruleMarkdown,
		activationMode: parsed.rule.activationMode,
		contextMatchers: parsed.rule.contextMatchersJson,
		source: parsed.rule.source,
		isEnabled: parsed.rule.isEnabled,
		reviewedByOwner: parsed.rule.reviewedByOwner,
	};
}

export async function patchAgentRule(
	ruleId: string,
	patch: PatchAgentRuleInput,
	apiBaseUrl?: string | null,
): Promise<AgentRuleDto> {
	const url = resolveApiUrl(`/api/agent/rules/${encodeURIComponent(ruleId)}`, apiBaseUrl);
	const res = await fetch(url, {
		method: "PATCH",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(patch),
	});
	const parsed = await parseJsonEnvelope(
		res,
		ruleSingleResponseSchema,
		"Не удалось обновить правило ассистента",
	);
	return {
		id: parsed.rule.id,
		layer: parsed.rule.layer,
		title: parsed.rule.title,
		ruleMarkdown: parsed.rule.ruleMarkdown,
		activationMode: parsed.rule.activationMode,
		contextMatchers: parsed.rule.contextMatchersJson,
		source: parsed.rule.source,
		isEnabled: parsed.rule.isEnabled,
		reviewedByOwner: parsed.rule.reviewedByOwner,
	};
}

export async function fetchAgentHooks(
	apiBaseUrl?: string | null,
): Promise<readonly AgentHookDto[]> {
	const url = resolveApiUrl("/api/agent/hooks", apiBaseUrl);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	const parsed = await parseJsonEnvelope(
		res,
		hooksListResponseSchema,
		"Не удалось загрузить перехватчики событий",
	);
	return parsed.hooks;
}

export async function createAgentHook(
	input: CreateAgentHookInput,
	apiBaseUrl?: string | null,
): Promise<AgentHookDto> {
	const url = resolveApiUrl("/api/agent/hooks", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		hookSingleResponseSchema,
		"Не удалось создать перехватчик событий",
	);
	return parsed.hook;
}

export async function patchAgentHook(
	hookId: string,
	patch: PatchAgentHookInput,
	apiBaseUrl?: string | null,
): Promise<AgentHookDto> {
	const url = resolveApiUrl(`/api/agent/hooks/${encodeURIComponent(hookId)}`, apiBaseUrl);
	const res = await fetch(url, {
		method: "PATCH",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(patch),
	});
	const parsed = await parseJsonEnvelope(
		res,
		hookSingleResponseSchema,
		"Не удалось обновить перехватчик событий",
	);
	return parsed.hook;
}

export async function fetchMcpServers(
	apiBaseUrl?: string | null,
): Promise<readonly ClinicMcpServerDto[]> {
	const url = resolveApiUrl("/api/agent/mcp/servers", apiBaseUrl);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	const parsed = await parseJsonEnvelope(
		res,
		mcpServersListResponseSchema,
		"Не удалось загрузить список MCP-серверов",
	);
	return parsed.servers;
}

export async function createOrUpsertMcpServer(
	input: CreateMcpServerInput,
	apiBaseUrl?: string | null,
): Promise<ClinicMcpServerDto> {
	const url = resolveApiUrl("/api/agent/mcp/servers", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		mcpServerSingleResponseSchema,
		"Не удалось сохранить MCP-сервер",
	);
	return parsed.server;
}

export async function patchMcpServer(
	slug: string,
	patch: PatchMcpServerInput,
	apiBaseUrl?: string | null,
): Promise<ClinicMcpServerDto> {
	const url = resolveApiUrl(`/api/agent/mcp/servers/${encodeURIComponent(slug)}`, apiBaseUrl);
	const res = await fetch(url, {
		method: "PATCH",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(patch),
	});
	const parsed = await parseJsonEnvelope(
		res,
		mcpServerSingleResponseSchema,
		"Не удалось обновить настройки MCP-сервера",
	);
	return parsed.server;
}

export async function importMcpConfigJson(
	input: ImportMcpConfigJsonInput,
	apiBaseUrl?: string | null,
) {
	const url = resolveApiUrl("/api/agent/mcp/import-config", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	return parseJsonEnvelope(
		res,
		mcpImportConfigResponseSchema,
		"Не удалось импортировать конфигурацию mcp_config.json",
	);
}

export async function discoverMcpServer(
	slug: string,
	apiBaseUrl?: string | null,
) {
	const url = resolveApiUrl(`/api/agent/mcp/${encodeURIComponent(slug)}/discover`, apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({}),
	});
	return parseJsonEnvelope(
		res,
		mcpDiscoverResponseSchema,
		"Не удалось проверить связь и возможности MCP-сервера",
	);
}

export async function readMcpResource(
	slug: string,
	uri: string,
	apiBaseUrl?: string | null,
) {
	const url = resolveApiUrl(
		`/api/agent/mcp/${encodeURIComponent(slug)}/resources?uri=${encodeURIComponent(uri)}`,
		apiBaseUrl,
	);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	return parseJsonEnvelope(
		res,
		mcpReadResourceResponseSchema,
		"Не удалось прочитать ресурс MCP-сервера",
	);
}

export async function getMcpPrompt(
	slug: string,
	promptName: string,
	args?: Record<string, string>,
	apiBaseUrl?: string | null,
) {
	const url = resolveApiUrl(`/api/agent/mcp/${encodeURIComponent(slug)}/prompts`, apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			promptName,
			...(args ? { arguments: args } : {}),
		}),
	});
	return parseJsonEnvelope(
		res,
		mcpGetPromptResponseSchema,
		"Не удалось получить подсказку MCP-сервера",
	);
}

export async function fetchScheduledAgentTasks(
	apiBaseUrl?: string | null,
): Promise<readonly AgentScheduledTaskDto[]> {
	const url = resolveApiUrl("/api/agent/scheduled-tasks", apiBaseUrl);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	const parsed = await parseJsonEnvelope(
		res,
		scheduledTasksListResponseSchema,
		"Не удалось загрузить регулярные задания",
	);
	return parsed.tasks;
}

export async function createScheduledAgentTask(
	input: CreateScheduledTaskInput,
	apiBaseUrl?: string | null,
): Promise<AgentScheduledTaskDto> {
	const url = resolveApiUrl("/api/agent/scheduled-tasks", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		scheduledTaskSingleResponseSchema,
		"Не удалось создать регулярное задание",
	);
	return parsed.task;
}

export async function patchScheduledAgentTask(
	taskId: string,
	patch: PatchScheduledTaskInput,
	apiBaseUrl?: string | null,
): Promise<AgentScheduledTaskDto> {
	const url = resolveApiUrl(
		`/api/agent/scheduled-tasks/${encodeURIComponent(taskId)}`,
		apiBaseUrl,
	);
	const res = await fetch(url, {
		method: "PATCH",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(patch),
	});
	const parsed = await parseJsonEnvelope(
		res,
		scheduledTaskSingleResponseSchema,
		"Не удалось обновить регулярное задание",
	);
	return parsed.task;
}

export async function runScheduledAgentTaskNow(
	taskId: string,
	apiBaseUrl?: string | null,
): Promise<ScheduledTaskExecutionOutcomeDto> {
	const url = resolveApiUrl(
		`/api/agent/scheduled-tasks/${encodeURIComponent(taskId)}/run`,
		apiBaseUrl,
	);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({}),
	});
	return parseJsonEnvelope(
		res,
		scheduledTaskExecutionOutcomeSchema,
		"Не удалось выполнить проверку регулярного задания",
	);
}

export async function fetchAiUsageBuckets(
	days = 30,
	apiBaseUrl?: string | null,
): Promise<readonly AiUsageBucketDto[]> {
	const url = resolveApiUrl(`/api/agent/usage-buckets?days=${days}`, apiBaseUrl);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	const parsed = await parseJsonEnvelope(
		res,
		usageBucketsResponseSchema,
		"Не удалось загрузить статистику расхода по контурам",
	);
	return parsed.buckets;
}

export async function routeTier0Command(
	prompt: string,
	apiBaseUrl?: string | null,
): Promise<Tier0RouteResult> {
	const url = resolveApiUrl("/api/agent/tier0/route", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalReadHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
		}),
		body: JSON.stringify({ prompt }),
	});
	return parseJsonEnvelope(
		res,
		Tier0RouteResultSchema,
		"Не удалось разобрать быструю команду",
	);
}

export async function callMcpServerTool(
	slug: string,
	input: {
		readonly toolName: string;
		readonly arguments?: Record<string, unknown> | undefined;
	},
	apiBaseUrl?: string | null,
): Promise<McpCallToolResponseDto> {
	const url = resolveApiUrl(`/api/agent/mcp/${encodeURIComponent(slug)}/call`, apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			toolName: input.toolName,
			arguments: input.arguments ?? {},
		}),
	});
	return parseJsonEnvelope(
		res,
		mcpCallToolResponseSchema,
		"Не удалось выполнить инструмент подключённого сервера",
	);
}

export async function offloadAgentResearch(
	input: {
		readonly topic: string;
		readonly rawContext: string;
		readonly maxSummaryTokens?: number | undefined;
	},
	apiBaseUrl?: string | null,
): Promise<OffloadResearchResponseDto> {
	const url = resolveApiUrl("/api/agent/offload-research", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalReadHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
		}),
		body: JSON.stringify({
			topic: input.topic,
			rawContext: input.rawContext,
			...(input.maxSummaryTokens !== undefined
				? { maxSummaryTokens: input.maxSummaryTokens }
				: {}),
		}),
	});
	return parseJsonEnvelope(
		res,
		offloadResearchResponseSchema,
		"Не удалось подготовить краткую сводку",
	);
}
