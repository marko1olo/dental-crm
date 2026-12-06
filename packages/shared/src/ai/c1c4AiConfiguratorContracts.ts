import { z } from "zod";
import {
	calculatePercentDiscountKopecks,
	kopecksToRubles,
	rublesToKopecks,
} from "../money.js";

export const C1C4_MAX_HOOK_EXECUTION_DEPTH = 1;
export const C1C4_MIN_CRON_INTERVAL_MINUTES = 60;
export const C1C4_SEMANTIC_PRUNER_MAX_TOKENS = 600;
export const C1C4_TIER0_MAX_PROMPT_CHARS = 280;
export const C1C4_TIER0_CONFIDENCE_THRESHOLD = 0.92;
export const C1C4_SCRIPT_TIMEOUT_MS = 20_000;
export const C1C4_MCP_CALL_TIMEOUT_MS = 15_000;

export const AGENT_SKILL_ACTIVATION_MODES = [
	"always_on",
	"context_matched",
	"model_decision",
	"manual",
] as const;

export const AgentSkillActivationModeSchema = z.enum(
	AGENT_SKILL_ACTIVATION_MODES,
);
export type AgentSkillActivationMode = z.infer<
	typeof AgentSkillActivationModeSchema
>;

export const AGENT_SKILL_SCOPE_TYPES = [
	"platform",
	"organization",
	"role",
] as const;

export const AgentSkillScopeTypeSchema = z.enum(AGENT_SKILL_SCOPE_TYPES);
export type AgentSkillScopeType = z.infer<typeof AgentSkillScopeTypeSchema>;

export const AGENT_SKILL_FILE_CATEGORIES = [
	"skill_md",
	"reference",
	"example",
	"resource",
	"script",
] as const;

export const AgentSkillFileCategorySchema = z.enum(
	AGENT_SKILL_FILE_CATEGORIES,
);
export type AgentSkillFileCategory = z.infer<
	typeof AgentSkillFileCategorySchema
>;

export const SkillBundleFileEntrySchema = z
	.object({
		path: z.string().trim().min(1).max(200),
		category: AgentSkillFileCategorySchema,
		content: z.string().max(120_000),
		sha256: z
			.string()
			.trim()
			.regex(/^[a-f0-9]{64}$/i)
			.optional(),
	})
	.strict();
export type SkillBundleFileEntry = z.infer<typeof SkillBundleFileEntrySchema>;

export const AutoWiringRuleSchema = z
	.object({
		requiredSettingKeys: z.array(z.string().trim().min(1)).optional(),
		requiredClinicModes: z
			.array(z.enum(["solo", "team", "enterprise"]))
			.optional(),
		requiredHardwareKinds: z.array(z.string().trim().min(1)).optional(),
		requiredFeatureFlags: z.array(z.string().trim().min(1)).optional(),
		requiredRoles: z.array(z.string().trim().min(1)).optional(),
	})
	.strict();
export type AutoWiringRule = z.infer<typeof AutoWiringRuleSchema>;

export const EXECUTABLE_SKILL_EXTENSIONS = [
	".mjs",
	".js",
	".cjs",
	".ts",
	".mts",
	".cts",
	".sh",
	".bash",
	".ps1",
	".bat",
	".cmd",
	".exe",
	".py",
] as const;

export function isExecutableSkillFilePath(rawPath: string): boolean {
	const normalized = rawPath.trim().replace(/\\/g, "/").toLowerCase();
	if (
		normalized.startsWith("scripts/") ||
		normalized.includes("/scripts/") ||
		normalized === "scripts"
	) {
		return true;
	}
	return EXECUTABLE_SKILL_EXTENSIONS.some((ext) => normalized.endsWith(ext));
}

export const UpsertAgentSkillInputSchema = z
	.object({
		slug: z
			.string()
			.trim()
			.min(2)
			.max(80)
			.regex(/^[a-z0-9][a-z0-9_-]*$/),
		title: z.string().trim().min(2).max(160),
		description: z.string().trim().min(4).max(500),
		scopeType: z.enum(["organization", "role"]).default("organization"),
		scopeId: z.string().trim().min(1).max(80).nullable().default(null),
		activationMode: AgentSkillActivationModeSchema.default("context_matched"),
		instructionMd: z.string().trim().min(10).max(40_000),
		bundleFiles: z.array(SkillBundleFileEntrySchema).max(40).default([]),
		autoWiringRule: AutoWiringRuleSchema.default({}),
		isEnabled: z.boolean().default(true),
	})
	.strict();
export type UpsertAgentSkillInput = z.infer<typeof UpsertAgentSkillInputSchema>;

export const PatchAgentSkillInputSchema = z
	.object({
		title: z.string().trim().min(2).max(160).optional(),
		description: z.string().trim().min(4).max(500).optional(),
		activationMode: AgentSkillActivationModeSchema.optional(),
		instructionMd: z.string().trim().min(10).max(40_000).optional(),
		bundleFiles: z.array(SkillBundleFileEntrySchema).max(40).optional(),
		autoWiringRule: AutoWiringRuleSchema.optional(),
		isEnabled: z.boolean().optional(),
	})
	.strict();
export type PatchAgentSkillInput = z.infer<typeof PatchAgentSkillInputSchema>;

export const ReadSkillRequestSchema = z
	.object({
		slug: z.string().trim().min(2).max(80),
	})
	.strict();

export const ReadSkillFileRequestSchema = z
	.object({
		slug: z.string().trim().min(2).max(80),
		filePath: z.string().trim().min(1).max(200),
	})
	.strict();

export const RunSkillScriptRequestSchema = z
	.object({
		slug: z.string().trim().min(2).max(80),
		scriptPath: z
			.string()
			.trim()
			.min(1)
			.max(200)
			.default("scripts/run.mjs"),
		args: z.record(z.string(), z.unknown()).default({}),
		confirmToken: z.string().trim().min(1).max(200).optional(),
	})
	.strict();
export type RunSkillScriptRequest = z.infer<
	typeof RunSkillScriptRequestSchema
>;

export const RunSkillScriptResultSchema = z
	.object({
		ok: z.boolean(),
		skillSlug: z.string(),
		scriptPath: z.string(),
		exitCode: z.number().int(),
		durationMs: z.number().int().nonnegative(),
		stdoutPruned: z.string(),
		resultData: z.unknown().nullable(),
		proposedMutation: z
			.object({
				actionType: z.string(),
				summaryRu: z.string(),
				payload: z.unknown(),
				pendingActionId: z.string().uuid().optional(),
			})
			.nullable()
			.default(null),
		errorCode: z.string().optional(),
		errorMessage: z.string().optional(),
	})
	.strict();
export type RunSkillScriptResult = z.infer<typeof RunSkillScriptResultSchema>;

export const AGENT_RULE_LAYERS = [
	"platform_immutable",
	"org",
	"branch",
	"role",
	"user",
] as const;

export const AgentRuleLayerSchema = z.enum(AGENT_RULE_LAYERS);
export type AgentRuleLayer = z.infer<typeof AgentRuleLayerSchema>;

export const AGENT_RULE_SOURCES = [
	"builtin",
	"owner_custom",
	"style_learning_auto",
] as const;

export const AgentRuleSourceSchema = z.enum(AGENT_RULE_SOURCES);
export type AgentRuleSource = z.infer<typeof AgentRuleSourceSchema>;

export const CreateAgentRuleInputSchema = z
	.object({
		layer: z.enum(["org", "branch", "role", "user"]).default("org"),
		scopeId: z.string().trim().min(1).max(80).nullable().default(null),
		title: z.string().trim().min(2).max(160),
		ruleMarkdown: z.string().trim().min(5).max(12_000),
		activationMode: AgentSkillActivationModeSchema.default("always_on"),
		contextMatchers: z.array(z.string().trim().min(1).max(80)).max(25).default([]),
		source: AgentRuleSourceSchema.default("owner_custom"),
		isEnabled: z.boolean().default(true),
		reviewedByOwner: z.boolean().default(false),
	})
	.strict();
export type CreateAgentRuleInput = z.infer<typeof CreateAgentRuleInputSchema>;

export const PatchAgentRuleInputSchema = z
	.object({
		title: z.string().trim().min(2).max(160).optional(),
		ruleMarkdown: z.string().trim().min(5).max(12_000).optional(),
		activationMode: AgentSkillActivationModeSchema.optional(),
		contextMatchers: z.array(z.string().trim().min(1).max(80)).max(25).optional(),
		isEnabled: z.boolean().optional(),
		reviewedByOwner: z.boolean().optional(),
	})
	.strict();
export type PatchAgentRuleInput = z.infer<typeof PatchAgentRuleInputSchema>;

export const AGENT_HOOK_EVENTS = [
	"pre_tool_call",
	"post_tool_call",
	"on_visit_draft",
	"on_schedule_event",
] as const;

export const AgentHookEventSchema = z.enum(AGENT_HOOK_EVENTS);
export type AgentHookEvent = z.infer<typeof AgentHookEventSchema>;

export const CreateAgentHookInputSchema = z
	.object({
		hookEvent: AgentHookEventSchema,
		matcherToolOrTopic: z.string().trim().min(1).max(120),
		actionSkillId: z.string().uuid().nullable().default(null),
		actionSkillSlug: z.string().trim().min(2).max(80).nullable().default(null),
		actionType: z
			.enum(["inject_context", "run_skill_read_only", "block_with_message"])
			.default("inject_context"),
		actionPayload: z.record(z.string(), z.unknown()).default({}),
		priority: z.number().int().min(1).max(1000).default(100),
		isEnabled: z.boolean().default(true),
	})
	.strict();
export type CreateAgentHookInput = z.infer<typeof CreateAgentHookInputSchema>;

export const PatchAgentHookInputSchema = z
	.object({
		matcherToolOrTopic: z.string().trim().min(1).max(120).optional(),
		actionSkillId: z.string().uuid().nullable().optional(),
		actionType: z
			.enum(["inject_context", "run_skill_read_only", "block_with_message"])
			.optional(),
		actionPayload: z.record(z.string(), z.unknown()).optional(),
		priority: z.number().int().min(1).max(1000).optional(),
		isEnabled: z.boolean().optional(),
	})
	.strict();
export type PatchAgentHookInput = z.infer<typeof PatchAgentHookInputSchema>;

export const MCP_TRANSPORT_TYPES = [
	"desktop_stdio",
	"cloud_streamable_http",
	"cloud_sse",
] as const;

export const McpTransportTypeSchema = z.enum(MCP_TRANSPORT_TYPES);
export type McpTransportType = z.infer<typeof McpTransportTypeSchema>;

export const MCP_TOOL_MODES = ["eager", "lazy"] as const;
export const McpToolModeSchema = z.enum(MCP_TOOL_MODES);
export type McpToolMode = z.infer<typeof McpToolModeSchema>;

const BANNED_MCP_STDIO_EXECUTABLES = new Set([
	"npx",
	"npx.cmd",
	"npx.exe",
	"uvx",
	"uvx.exe",
	"npm",
	"npm.cmd",
	"pnpm",
	"pnpm.cmd",
	"yarn",
	"yarn.cmd",
	"cmd",
	"cmd.exe",
	"powershell",
	"powershell.exe",
	"pwsh",
	"pwsh.exe",
	"sh",
	"bash",
	"wsl",
]);

export function validateMcpStdioCommandSafety(
	command: string | null | undefined,
	args: ReadonlyArray<string> = [],
): { ok: true } | { ok: false; code: string; reason: string } {
	if (!command || command.trim().length === 0) {
		return {
			ok: false,
			code: "ERR_MCP_STDIO_COMMAND_REQUIRED",
			reason: "desktop_stdio transport requires an explicit binary command",
		};
	}
	const trimmed = command.trim();
	const basename = (trimmed.split(/[/\\]/).pop() ?? trimmed).toLowerCase();
	if (BANNED_MCP_STDIO_EXECUTABLES.has(basename)) {
		return {
			ok: false,
			code: "ERR_MCP_UNSAFE_LAUNCHER_BANNED",
			reason: `Launcher '${basename}' is banned for desktop_stdio (MINE-06): use a pinned compiled or local runtime binary without shell wrappers`,
		};
	}
	if (/[;&|`$<>]/.test(trimmed)) {
		return {
			ok: false,
			code: "ERR_MCP_SHELL_METACHAR_BANNED",
			reason: "Shell metacharacters are banned in MCP stdio command",
		};
	}
	for (const arg of args) {
		const lowerArg = arg.trim().toLowerCase();
		if (lowerArg === "-y" || lowerArg === "--yes") {
			return {
				ok: false,
				code: "ERR_MCP_AUTO_INSTALL_FLAG_BANNED",
				reason: "Auto-install flags (-y / --yes) are banned for MCP stdio",
			};
		}
	}
	return { ok: true };
}

export const CreateMcpServerInputSchema = z
	.object({
		slug: z
			.string()
			.trim()
			.min(2)
			.max(80)
			.regex(/^[a-z0-9][a-z0-9_-]*$/),
		title: z.string().trim().min(2).max(160),
		transportType: McpTransportTypeSchema,
		workstationId: z.string().uuid().nullable().default(null),
		endpointUrl: z.string().trim().url().max(500).nullable().default(null),
		command: z.string().trim().min(1).max(300).nullable().default(null),
		args: z.array(z.string().max(400)).max(32).default([]),
		envSecretKeys: z.array(z.string().trim().min(1).max(120)).max(32).default([]),
		allowedEgressHosts: z.array(z.string().trim().min(1).max(255)).max(32).default([]),
		binarySha256: z
			.string()
			.trim()
			.regex(/^[a-f0-9]{64}$/i)
			.nullable()
			.default(null),
		toolMode: McpToolModeSchema.default("lazy"),
		isPrivateLanAllowed: z.boolean().default(false),
		instructionsMd: z.string().max(24_000).nullable().default(null),
		autoWiringRule: AutoWiringRuleSchema.default({}),
		isEnabled: z.boolean().default(true),
	})
	.strict();
export type CreateMcpServerInput = z.infer<typeof CreateMcpServerInputSchema>;

export const PatchMcpServerInputSchema = z
	.object({
		title: z.string().trim().min(2).max(160).optional(),
		endpointUrl: z.string().trim().url().max(500).nullable().optional(),
		command: z.string().trim().min(1).max(300).nullable().optional(),
		args: z.array(z.string().max(400)).max(32).optional(),
		envSecretKeys: z.array(z.string().trim().min(1).max(120)).max(32).optional(),
		allowedEgressHosts: z.array(z.string().trim().min(1).max(255)).max(32).optional(),
		binarySha256: z
			.string()
			.trim()
			.regex(/^[a-f0-9]{64}$/i)
			.nullable()
			.optional(),
		toolMode: McpToolModeSchema.optional(),
		isPrivateLanAllowed: z.boolean().optional(),
		instructionsMd: z.string().max(24_000).nullable().optional(),
		autoWiringRule: AutoWiringRuleSchema.optional(),
		isEnabled: z.boolean().optional(),
	})
	.strict();
export type PatchMcpServerInput = z.infer<typeof PatchMcpServerInputSchema>;

export const McpConfigJsonServerEntrySchema = z
	.object({
		command: z.string().trim().min(1).max(300).optional(),
		args: z.array(z.string().max(400)).max(32).optional(),
		env: z.record(z.string(), z.string()).optional(),
		url: z.string().trim().url().max(500).optional(),
		transport: z.enum(["streamable_http", "sse", "stdio"]).optional(),
		headers: z.record(z.string(), z.string()).optional(),
		workstationId: z.string().uuid().optional(),
		binarySha256: z
			.string()
			.trim()
			.regex(/^[a-f0-9]{64}$/i)
			.optional(),
		toolMode: McpToolModeSchema.optional(),
		isPrivateLanAllowed: z.boolean().optional(),
	})
	.strict();

export const ImportMcpConfigJsonInputSchema = z
	.object({
		mcpServers: z
			.record(z.string().trim().min(2).max(80), McpConfigJsonServerEntrySchema)
			.refine((val) => Object.keys(val).length > 0, {
				message: "mcpServers must contain at least one entry",
			}),
		defaultWorkstationId: z.string().uuid().optional(),
	})
	.strict();
export type ImportMcpConfigJsonInput = z.infer<
	typeof ImportMcpConfigJsonInputSchema
>;

export const McpToolCallRequestSchema = z
	.object({
		toolName: z.string().trim().min(1).max(160),
		arguments: z.record(z.string(), z.unknown()).default({}),
		confirmToken: z.string().trim().min(1).max(200).optional(),
	})
	.strict();
export type McpToolCallRequest = z.infer<typeof McpToolCallRequestSchema>;

export const SQL_PRECHECK_ALLOWLIST_KEYS = [
	"precheck.missing_ids_today",
	"precheck.unclosed_cash_shifts",
	"precheck.overdue_lab_orders_24h",
	"precheck.unbilled_rvg_or_anesthesia",
] as const;

export const SqlPrecheckKeySchema = z.enum(SQL_PRECHECK_ALLOWLIST_KEYS);
export type SqlPrecheckKey = z.infer<typeof SqlPrecheckKeySchema>;

export const SCHEDULED_TASK_RUN_STATUSES = [
	"skipped_no_anomalies",
	"ok",
	"failed",
	"paused_budget",
	"paused_rbac",
] as const;

export const ScheduledTaskRunStatusSchema = z.enum(
	SCHEDULED_TASK_RUN_STATUSES,
);
export type ScheduledTaskRunStatus = z.infer<
	typeof ScheduledTaskRunStatusSchema
>;

function estimateFieldIntervalMinutes(
	field: string,
	maxSpanMinutes: number,
	stepMultiplier: number,
): number | null {
	const trimmed = field.trim();
	if (trimmed === "*") {
		return stepMultiplier;
	}
	if (trimmed.startsWith("*/")) {
		const step = Number.parseInt(trimmed.slice(2), 10);
		if (!Number.isFinite(step) || step <= 0) {
			return null;
		}
		return step * stepMultiplier;
	}
	if (/^\d+(,\d+)*$/.test(trimmed)) {
		const parts = trimmed
			.split(",")
			.map((p) => Number.parseInt(p, 10))
			.filter((n) => Number.isFinite(n))
			.sort((a, b) => a - b);
		if (parts.length === 0) {
			return null;
		}
		if (parts.length === 1) {
			return maxSpanMinutes;
		}
		let minGap = maxSpanMinutes;
		for (let i = 1; i < parts.length; i += 1) {
			const prev = parts[i - 1];
			const curr = parts[i];
			if (prev !== undefined && curr !== undefined) {
				const gap = (curr - prev) * stepMultiplier;
				if (gap > 0 && gap < minGap) {
					minGap = gap;
				}
			}
		}
		return minGap;
	}
	if (/^\d+-\d+$/.test(trimmed)) {
		return stepMultiplier;
	}
	return null;
}

export function parseCronIntervalMinutes(cronExpression: string): {
	valid: boolean;
	intervalMinutes: number;
	reason?: string;
} {
	const fields = cronExpression.trim().split(/\s+/);
	if (fields.length !== 5) {
		return {
			valid: false,
			intervalMinutes: 0,
			reason: "Cron expression must have exactly 5 fields (min hour dom month dow)",
		};
	}
	const [minuteField, hourField] = fields;
	if (!minuteField || !hourField) {
		return {
			valid: false,
			intervalMinutes: 0,
			reason: "Missing minute or hour cron field",
		};
	}
	const minuteInterval = estimateFieldIntervalMinutes(minuteField, 60, 1);
	if (minuteInterval === null) {
		return {
			valid: false,
			intervalMinutes: 0,
			reason: `Unsupported minute cron expression: ${minuteField}`,
		};
	}
	const hourInterval = estimateFieldIntervalMinutes(hourField, 1440, 60);
	if (hourInterval === null) {
		return {
			valid: false,
			intervalMinutes: 0,
			reason: `Unsupported hour cron expression: ${hourField}`,
		};
	}
	const effectiveInterval =
		minuteInterval < 60 ? minuteInterval : Math.max(60, hourInterval);
	if (effectiveInterval < C1C4_MIN_CRON_INTERVAL_MINUTES) {
		return {
			valid: false,
			intervalMinutes: effectiveInterval,
			reason: `Cron interval ${effectiveInterval}m is below minimum ${C1C4_MIN_CRON_INTERVAL_MINUTES}m`,
		};
	}
	return {
		valid: true,
		intervalMinutes: effectiveInterval,
	};
}

export const CreateScheduledTaskInputSchema = z
	.object({
		title: z.string().trim().min(2).max(160),
		cronExpression: z
			.string()
			.trim()
			.min(9)
			.max(80)
			.refine((v) => parseCronIntervalMinutes(v).valid, {
				message:
					"Cron expression must be a valid 5-field schedule with interval >= 60 minutes",
			}),
		sqlPrecheckKey: SqlPrecheckKeySchema.nullable().default(null),
		promptTemplate: z.string().trim().min(5).max(8_000),
		skillId: z.string().uuid().nullable().default(null),
		maxCostKopecksPerRun: z.number().int().positive().max(10_000_000).default(500),
		maxDailyCostKopecks: z.number().int().positive().max(100_000_000).default(5_000),
		isEnabled: z.boolean().default(true),
	})
	.strict()
	.refine((v) => v.maxDailyCostKopecks >= v.maxCostKopecksPerRun, {
		message: "maxDailyCostKopecks must be >= maxCostKopecksPerRun",
	});
export type CreateScheduledTaskInput = z.infer<
	typeof CreateScheduledTaskInputSchema
>;

export const PatchScheduledTaskInputSchema = z
	.object({
		title: z.string().trim().min(2).max(160).optional(),
		cronExpression: z
			.string()
			.trim()
			.min(9)
			.max(80)
			.refine((v) => parseCronIntervalMinutes(v).valid, {
				message:
					"Cron expression must be a valid 5-field schedule with interval >= 60 minutes",
			})
			.optional(),
		sqlPrecheckKey: SqlPrecheckKeySchema.nullable().optional(),
		promptTemplate: z.string().trim().min(5).max(8_000).optional(),
		skillId: z.string().uuid().nullable().optional(),
		maxCostKopecksPerRun: z.number().int().positive().max(10_000_000).optional(),
		maxDailyCostKopecks: z.number().int().positive().max(100_000_000).optional(),
		isEnabled: z.boolean().optional(),
	})
	.strict();
export type PatchScheduledTaskInput = z.infer<
	typeof PatchScheduledTaskInputSchema
>;

export const ConfiguratorSettingPatchItemSchema = z
	.object({
		key: z.string().trim().min(2).max(160),
		value: z.unknown(),
		scopeType: z.enum(["org", "branch", "workstation", "user"]).default("org"),
		scopeId: z.string().trim().max(80).nullable().optional(),
	})
	.strict();
export type ConfiguratorSettingPatchItem = z.infer<
	typeof ConfiguratorSettingPatchItemSchema
>;

export const ConfiguratorPreviewDiffInputSchema = z
	.object({
		patches: z.array(ConfiguratorSettingPatchItemSchema).min(1).max(30),
		reason: z.string().trim().max(400).optional(),
	})
	.strict();
export type ConfiguratorPreviewDiffInput = z.infer<
	typeof ConfiguratorPreviewDiffInputSchema
>;

export const ConfiguratorApplyBatchInputSchema = z
	.object({
		patches: z.array(ConfiguratorSettingPatchItemSchema).min(1).max(30),
		reason: z.string().trim().min(2).max(400).default("Настройка клиники через ассистента"),
		confirmToken: z.string().trim().min(4).max(200).optional(),
	})
	.strict();
export type ConfiguratorApplyBatchInput = z.infer<
	typeof ConfiguratorApplyBatchInputSchema
>;

export const ConfiguratorRollbackInputSchema = z
	.object({
		auditId: z.string().uuid(),
		reason: z.string().trim().min(2).max(400).default("Откат изменения настроек"),
	})
	.strict();
export type ConfiguratorRollbackInput = z.infer<
	typeof ConfiguratorRollbackInputSchema
>;

export const SemanticPruneToolResultSchema = z
	.object({
		prunedText: z.string(),
		estimatedTokens: z.number().int().nonnegative(),
		truncated: z.boolean(),
		totalItems: z.number().int().nonnegative().nullable(),
		omittedCount: z.number().int().nonnegative(),
	})
	.strict();
export type SemanticPruneToolResult = z.infer<
	typeof SemanticPruneToolResultSchema
>;

export function estimateTextTokensConservative(text: string): number {
	if (!text) {
		return 0;
	}
	return Math.ceil(text.length / 3);
}

export function pruneToolResultToBudget(
	rawPayload: unknown,
	maxTokens: number = C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
): SemanticPruneToolResult {
	const safeBudgetTokens = Math.max(64, Math.min(maxTokens, 1200));
	const maxChars = safeBudgetTokens * 3;
	const serialized =
		typeof rawPayload === "string"
			? rawPayload
			: JSON.stringify(rawPayload ?? null, null, 0) ?? "null";

	if (serialized.length <= maxChars) {
		return {
			prunedText: serialized,
			estimatedTokens: estimateTextTokensConservative(serialized),
			truncated: false,
			totalItems: Array.isArray(rawPayload) ? rawPayload.length : null,
			omittedCount: 0,
		};
	}

	if (Array.isArray(rawPayload)) {
		const kept: unknown[] = [];
		for (const item of rawPayload) {
			const candidate = JSON.stringify({
				items: [...kept, item],
				totalItems: rawPayload.length,
				truncated: true,
			});
			if (candidate.length > maxChars && kept.length > 0) {
				break;
			}
			if (candidate.length <= maxChars) {
				kept.push(item);
			} else {
				break;
			}
		}
		const omittedCount = Math.max(0, rawPayload.length - kept.length);
		const summaryJson = JSON.stringify({
			items: kept,
			totalItems: rawPayload.length,
			omittedCount,
			truncated: true,
		});
		const finalSlice =
			summaryJson.length > maxChars
				? summaryJson.slice(0, Math.max(32, maxChars - 3)) + "..."
				: summaryJson;
		return {
			prunedText: finalSlice,
			estimatedTokens: estimateTextTokensConservative(finalSlice),
			truncated: true,
			totalItems: rawPayload.length,
			omittedCount,
		};
	}

	const sliceLen = Math.max(32, maxChars - 40);
	const prunedText = `${serialized.slice(0, sliceLen)}...[truncated:${serialized.length - sliceLen}]`;
	return {
		prunedText,
		estimatedTokens: estimateTextTokensConservative(prunedText),
		truncated: true,
		totalItems: null,
		omittedCount: 1,
	};
}

export const TIER0_INTENT_KINDS = [
	"tooth_status_batch",
	"ndfl_deduction_calc",
	"installment_split_calc",
	"settings_lookup",
	"pricelist_search",
	"schedule_check",
	"undo_last_action",
	"none",
] as const;

export const Tier0IntentKindSchema = z.enum(TIER0_INTENT_KINDS);
export type Tier0IntentKind = z.infer<typeof Tier0IntentKindSchema>;

export const Tier0RouteRequestSchema = z
	.object({
		prompt: z.string().trim().min(1).max(2_000),
	})
	.strict();

export const Tier0RouteResultSchema = z
	.object({
		matched: z.boolean(),
		bypassLlm: z.boolean(),
		intentKind: Tier0IntentKindSchema,
		confidence: z.number().min(0).max(1),
		tokensSpent: z.literal(0),
		parsedPayload: z.record(z.string(), z.unknown()),
		responseTextRu: z.string().nullable(),
	})
	.strict();
export type Tier0RouteResult = z.infer<typeof Tier0RouteResultSchema>;

const VALID_FDI_TOOTH_NUMBERS = new Set<number>([
	11, 12, 13, 14, 15, 16, 17, 18,
	21, 22, 23, 24, 25, 26, 27, 28,
	31, 32, 33, 34, 35, 36, 37, 38,
	41, 42, 43, 44, 45, 46, 47, 48,
	51, 52, 53, 54, 55,
	61, 62, 63, 64, 65,
	71, 72, 73, 74, 75,
	81, 82, 83, 84, 85,
]);

function mapRussianToothConditionToCode(lowerPrompt: string): {
	statusCode: string;
	labelRu: string;
} | null {
	if (/(?<![а-яёa-z0-9])пульпит/i.test(lowerPrompt)) {
		return { statusCode: "pulpitis", labelRu: "пульпит" };
	}
	if (/(?<![а-яёa-z0-9])периодонтит/i.test(lowerPrompt)) {
		return { statusCode: "periodontitis", labelRu: "периодонтит" };
	}
	if (/(?<![а-яёa-z0-9])кариес/i.test(lowerPrompt)) {
		return { statusCode: "caries", labelRu: "кариес" };
	}
	if (/(?<![а-яёa-z0-9])пломб/i.test(lowerPrompt)) {
		return { statusCode: "filling", labelRu: "пломба" };
	}
	if (/(?<![а-яёa-z0-9])имплант/i.test(lowerPrompt)) {
		return { statusCode: "implant", labelRu: "имплантат" };
	}
	if (/(?<![а-яёa-z0-9])коронк/i.test(lowerPrompt)) {
		return { statusCode: "crown", labelRu: "коронка" };
	}
	if (/(?<![а-яёa-z0-9])(удален|отсутств)/i.test(lowerPrompt)) {
		return { statusCode: "missing", labelRu: "удалён" };
	}
	if (/(?<![а-яёa-z0-9])(норма|интакт)/i.test(lowerPrompt)) {
		return { statusCode: "healthy", labelRu: "интактный (норма)" };
	}
	return null;
}

function parsePositiveRubAmountToKopecks(rawDigits: string): number | null {
	const cleaned = rawDigits.replace(/\s+/g, "").replace(",", ".");
	const num = Number(cleaned);
	if (!Number.isFinite(num) || num <= 0 || num > 100_000_000) {
		return null;
	}
	return rublesToKopecks(num);
}

export function formatKopecksHumanRu(kopecks: number): string {
	const rubles = kopecksToRubles(kopecks);
	const hasCents = kopecks % 100 !== 0;
	return `${rubles.toLocaleString("ru-RU", {
		minimumFractionDigits: hasCents ? 2 : 0,
		maximumFractionDigits: hasCents ? 2 : 0,
	})} ₽`;
}

export function parseTier0DeterministicCommand(
	rawPrompt: string,
): Tier0RouteResult {
	const prompt = rawPrompt.trim();
	if (prompt.length === 0 || prompt.length > C1C4_TIER0_MAX_PROMPT_CHARS) {
		return {
			matched: false,
			bypassLlm: false,
			intentKind: "none",
			confidence: 0,
			tokensSpent: 0,
			parsedPayload: {},
			responseTextRu: null,
		};
	}

	const lower = prompt.toLowerCase();

	// 1. Undo command
	if (
		/^(отмени|откатить|откат|верни\s+назад|отмени\s+последнее\s+изменение)/i.test(
			lower,
		) &&
		lower.length <= 70
	) {
		return {
			matched: true,
			bypassLlm: true,
			intentKind: "undo_last_action",
			confidence: 0.96,
			tokensSpent: 0,
			parsedPayload: { action: "undo_latest" },
			responseTextRu:
				"Команда отката последнего изменения распознана. Откройте подтверждение или выберите запись аудита.",
		};
	}

	// 2. NDFL 13% tax deduction deterministic BIGINT kopecks math
	if (
		/(?<![а-яёa-z0-9])(?:ндфл|налогов[а-яё]*\s+вычет[а-яё]*)(?![а-яёa-z0-9])/i.test(
			lower,
		)
	) {
		const amountMatch = lower.match(/(\d[\d\s]{1,12}(?:[.,]\d{1,2})?)/);
		if (amountMatch && amountMatch[1]) {
			const totalKopecks = parsePositiveRubAmountToKopecks(amountMatch[1]);
			if (totalKopecks !== null) {
				const isExpensive = /дорогосто/i.test(lower);
				const socialCapKopecks = rublesToKopecks(150_000);
				const taxableBaseKopecks = isExpensive
					? totalKopecks
					: Math.min(totalKopecks, socialCapKopecks);
				const refundKopecks = calculatePercentDiscountKopecks(
					taxableBaseKopecks,
					13,
				);
				return {
					matched: true,
					bypassLlm: true,
					intentKind: "ndfl_deduction_calc",
					confidence: 0.98,
					tokensSpent: 0,
					parsedPayload: {
						totalKopecks,
						taxableBaseKopecks,
						refundKopecks,
						ratePercent: 13,
						isExpensiveTreatment: isExpensive,
					},
					responseTextRu: `Налоговый вычет 13% (${isExpensive ? "дорогостоящее лечение без лимита" : "стандартный лимит базы 150 000 ₽"}): с суммы ${formatKopecksHumanRu(totalKopecks)} к возврату ${formatKopecksHumanRu(refundKopecks)}.`,
				};
			}
		}
	}

	// 3. Installment split calculation in BIGINT kopecks
	if (
		/(?<![а-яёa-z0-9])(?:рассрочк[а-яё]*|разбей\s+оплату|график\s+платеж[а-яё]*)/i.test(
			lower,
		)
	) {
		const splitMatch = lower.match(
			/(\d[\d\s]{1,12}(?:[.,]\d{1,2})?)\s*(?:₽|руб[а-яё]*)?\s*(?:на|\/|по)\s*(\d{1,2})\s*(?:мес[а-яё]*|платеж[а-яё]*|част[а-яё]*)?/i,
		);
		if (splitMatch && splitMatch[1] && splitMatch[2]) {
			const totalKopecks = parsePositiveRubAmountToKopecks(splitMatch[1]);
			const months = Number.parseInt(splitMatch[2], 10);
			if (totalKopecks !== null && Number.isFinite(months) && months >= 2 && months <= 36) {
				const baseInstallmentKopecks = Math.floor(totalKopecks / months);
				const remainderKopecks = totalKopecks - baseInstallmentKopecks * months;
				const firstInstallmentKopecks = baseInstallmentKopecks + remainderKopecks;
				return {
					matched: true,
					bypassLlm: true,
					intentKind: "installment_split_calc",
					confidence: 0.97,
					tokensSpent: 0,
					parsedPayload: {
						totalKopecks,
						months,
						firstInstallmentKopecks,
						regularInstallmentKopecks: baseInstallmentKopecks,
						remainderKopecks,
					},
					responseTextRu:
						remainderKopecks === 0
							? `Рассрочка на ${months} мес. от ${formatKopecksHumanRu(totalKopecks)}: по ${formatKopecksHumanRu(baseInstallmentKopecks)} в месяц.`
							: `Рассрочка на ${months} мес. от ${formatKopecksHumanRu(totalKopecks)}: 1-й платёж ${formatKopecksHumanRu(firstInstallmentKopecks)}, далее ${months - 1} × ${formatKopecksHumanRu(baseInstallmentKopecks)}.`,
				};
			}
		}
	}

	// 4. FDI tooth status batch intent (single-clause short commands)
	if (/(?<![а-яёa-z0-9])зуб[а-яё]*(?![а-яёa-z0-9])/i.test(lower)) {
		const condition = mapRussianToothConditionToCode(lower);
		if (condition) {
			const numberMatches = Array.from(lower.matchAll(/\b(\d{2})\b/g));
			const teeth: number[] = [];
			for (const match of numberMatches) {
				const num = Number.parseInt(match[1] ?? "", 10);
				if (VALID_FDI_TOOTH_NUMBERS.has(num) && !teeth.includes(num)) {
					teeth.push(num);
				}
			}
			if (teeth.length > 0) {
				return {
					matched: true,
					bypassLlm: true,
					intentKind: "tooth_status_batch",
					confidence: 0.94,
					tokensSpent: 0,
					parsedPayload: {
						targetTeeth: teeth,
						statusCode: condition.statusCode,
						labelRu: condition.labelRu,
					},
					responseTextRu: `Готов пакет для зубной формулы: зубы ${teeth.join(", ")} — ${condition.labelRu}.`,
				};
			}
		}
	}

	// 5. Pricelist lookup keyword
	const priceMatch = lower.match(
		/^(?:сколько\s+стоит|цена|прайс(?:-лист)?|стоимость)\s+([а-яa-z0-9\s-]{3,80})\??$/i,
	);
	if (priceMatch && priceMatch[1]) {
		return {
			matched: true,
			bypassLlm: true,
			intentKind: "pricelist_search",
			confidence: 0.93,
			tokensSpent: 0,
			parsedPayload: { query: priceMatch[1].trim() },
			responseTextRu: null,
		};
	}

	// 6. Settings lookup keyword
	const settingMatch = lower.match(
		/^(?:покажи|найди|открой|какие)\s+настройк[а-яё]*(?:\s+(?:для|по|про))?\s+([а-яёa-z0-9\s._-]{2,80})\??$/i,
	);
	if (settingMatch && settingMatch[1]) {
		return {
			matched: true,
			bypassLlm: true,
			intentKind: "settings_lookup",
			confidence: 0.93,
			tokensSpent: 0,
			parsedPayload: { query: settingMatch[1].trim() },
			responseTextRu: null,
		};
	}

	// 7. Schedule availability quick check
	if (/^(?:кто\s+свободен|свободн[а-яё]*\s+окн[а-яё]*|расписание\s+на\s+сегодня)\??$/i.test(lower)) {
		return {
			matched: true,
			bypassLlm: true,
			intentKind: "schedule_check",
			confidence: 0.93,
			tokensSpent: 0,
			parsedPayload: { scope: "today" },
			responseTextRu: null,
		};
	}

	return {
		matched: false,
		bypassLlm: false,
		intentKind: "none",
		confidence: 0,
		tokensSpent: 0,
		parsedPayload: {},
		responseTextRu: null,
	};
}
