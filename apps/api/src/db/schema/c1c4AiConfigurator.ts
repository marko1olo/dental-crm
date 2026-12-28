import type {
	AutoWiringRule,
	SkillBundleFileEntry,
} from "@dental/shared";
import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth.js";
import { workstationProfiles } from "./settingsV2.js";

export interface McpCachedToolSummary {
	name: string;
	description?: string | undefined;
	inputSchema?: Record<string, unknown> | undefined;
}

export interface McpCachedResourceSummary {
	uri: string;
	name: string;
	description?: string | undefined;
	mimeType?: string | undefined;
}

export interface McpCachedPromptSummary {
	name: string;
	description?: string | undefined;
	arguments?: Array<{
		name: string;
		description?: string | undefined;
		required?: boolean | undefined;
	}> | undefined;
}

export const agentSkills = pgTable(
	"agent_skills",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: org AI skill configuration
			.references(() => organizations.id, { onDelete: "cascade" }),
		slug: text("slug").notNull(),
		title: text("title").notNull(),
		description: text("description").notNull(),
		scopeType: text("scope_type").notNull().default("organization"),
		scopeId: text("scope_id"),
		activationMode: text("activation_mode")
			.notNull()
			.default("context_matched"),
		instructionMd: text("instruction_md").notNull(),
		bundleFilesJson: jsonb("bundle_files_json")
			.$type<SkillBundleFileEntry[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		autoWiringRuleJson: jsonb("auto_wiring_rule_json")
			.$type<AutoWiringRule>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		isBuiltin: boolean("is_builtin").notNull().default(false),
		isEnabled: boolean("is_enabled").notNull().default(true),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		unique("agent_skills_org_slug_scope_uniq")
			.on(table.organizationId, table.slug, table.scopeType, table.scopeId)
			.nullsNotDistinct(),
		index("agent_skills_org_enabled_idx").on(
			table.organizationId,
			table.isEnabled,
			table.activationMode,
		),
	],
);

export const agentRules = pgTable(
	"agent_rules",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: org AI rule configuration
			.references(() => organizations.id, { onDelete: "cascade" }),
		layer: text("layer").notNull().default("org"),
		scopeId: text("scope_id"),
		title: text("title").notNull(),
		ruleMarkdown: text("rule_markdown").notNull(),
		activationMode: text("activation_mode").notNull().default("always_on"),
		contextMatchersJson: jsonb("context_matchers_json")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		source: text("source").notNull().default("owner_custom"),
		isEnabled: boolean("is_enabled").notNull().default(true),
		reviewedByOwner: boolean("reviewed_by_owner").notNull().default(false),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("agent_rules_org_layer_idx").on(
			table.organizationId,
			table.layer,
			table.isEnabled,
		),
	],
);

export const clinicAgentHooks = pgTable(
	"clinic_agent_hooks",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: org AI hook configuration
			.references(() => organizations.id, { onDelete: "cascade" }),
		hookEvent: text("hook_event").notNull(),
		matcherToolOrTopic: text("matcher_tool_or_topic").notNull(),
		actionSkillId: uuid("action_skill_id").references(() => agentSkills.id, {
			onDelete: "set null",
		}),
		actionSkillSlug: text("action_skill_slug"),
		actionType: text("action_type").notNull().default("inject_context"),
		actionPayloadJson: jsonb("action_payload_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		priority: integer("priority").notNull().default(100),
		isEnabled: boolean("is_enabled").notNull().default(true),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("clinic_agent_hooks_org_event_idx").on(
			table.organizationId,
			table.hookEvent,
			table.isEnabled,
			table.priority,
		),
	],
);

export const clinicMcpServers = pgTable(
	"clinic_mcp_servers",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: org MCP server configuration
			.references(() => organizations.id, { onDelete: "cascade" }),
		slug: text("slug").notNull(),
		title: text("title").notNull(),
		transportType: text("transport_type").notNull(),
		workstationId: uuid("workstation_id").references(
			() => workstationProfiles.id,
			// SAFE CASCADE: workstation-scoped MCP server configuration
			{ onDelete: "cascade" },
		),
		endpointUrl: text("endpoint_url"),
		command: text("command"),
		argsJson: jsonb("args_json")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		envSecretKeysJson: jsonb("env_secret_keys_json")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		allowedEgressHosts: text("allowed_egress_hosts")
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		binarySha256: text("binary_sha256"),
		toolMode: text("tool_mode").notNull().default("lazy"),
		isPrivateLanAllowed: boolean("is_private_lan_allowed")
			.notNull()
			.default(false),
		instructionsMd: text("instructions_md"),
		autoWiringRuleJson: jsonb("auto_wiring_rule_json")
			.$type<AutoWiringRule>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		cachedToolsJson: jsonb("cached_tools_json")
			.$type<McpCachedToolSummary[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		cachedResourcesJson: jsonb("cached_resources_json")
			.$type<McpCachedResourceSummary[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		cachedPromptsJson: jsonb("cached_prompts_json")
			.$type<McpCachedPromptSummary[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		isEnabled: boolean("is_enabled").notNull().default(true),
		lastHealthOk: boolean("last_health_ok"),
		lastHealthCheckedAt: timestamp("last_health_checked_at", {
			withTimezone: true,
		}),
		lastHealthError: text("last_health_error"),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		unique("clinic_mcp_servers_org_slug_uniq").on(
			table.organizationId,
			table.slug,
		),
		check(
			"clinic_mcp_servers_stdio_ws_chk",
			sql`${table.transportType} <> 'desktop_stdio' OR ${table.workstationId} IS NOT NULL`,
		),
		index("clinic_mcp_servers_org_enabled_idx").on(
			table.organizationId,
			table.isEnabled,
			table.transportType,
		),
	],
);

export const agentScheduledTasks = pgTable(
	"agent_scheduled_tasks",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		ownerUserId: uuid("owner_user_id")
			.notNull()
			.references(() => users.id, { onDelete: "restrict" }),
		title: text("title").notNull(),
		cronExpression: text("cron_expression").notNull(),
		sqlPrecheckKey: text("sql_precheck_key"),
		promptTemplate: text("prompt_template").notNull(),
		skillId: uuid("skill_id").references(() => agentSkills.id, {
			onDelete: "set null",
		}),
		maxCostKopecksPerRun: integer("max_cost_kopecks_per_run")
			.notNull()
			.default(500),
		maxDailyCostKopecks: integer("max_daily_cost_kopecks")
			.notNull()
			.default(5000),
		spentTodayKopecks: integer("spent_today_kopecks").notNull().default(0),
		spentTodayDate: date("spent_today_date", { mode: "string" }),
		isEnabled: boolean("is_enabled").notNull().default(true),
		consecutiveFailures: integer("consecutive_failures").notNull().default(0),
		lastRunAt: timestamp("last_run_at", { withTimezone: true }),
		nextRunAt: timestamp("next_run_at", { withTimezone: true }),
		lastStatus: text("last_status"),
		lastSummaryRu: text("last_summary_ru"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("agent_scheduled_tasks_due_idx").on(
			table.organizationId,
			table.isEnabled,
			table.nextRunAt,
		),
		index("agent_scheduled_tasks_owner_user_id_idx").on(table.ownerUserId),
		index("agent_scheduled_tasks_skill_id_idx")
			.on(table.skillId)
			.where(sql`${table.skillId} IS NOT NULL`),
	],
);
