-- Horizon C1-C4: AI Configurator, True SKILL.md Bundles, Rules, Hooks, MCP Hub, Scheduled Heartbeat & Vault Egress Pinning
-- Idempotent PostgreSQL 18 DDL with ENABLE + FORCE ROW LEVEL SECURITY and regex-UUID tenant isolation

ALTER TABLE "public"."clinic_encrypted_secrets"
	ADD COLUMN IF NOT EXISTS "allowed_egress_hosts" text[] NOT NULL DEFAULT '{}';

ALTER TABLE "public"."ai_usage_ledger"
	DROP CONSTRAINT IF EXISTS "ai_usage_ledger_cost_bucket_check";

ALTER TABLE "public"."ai_usage_ledger"
	ADD CONSTRAINT "ai_usage_ledger_cost_bucket_check"
	CHECK ("cost_bucket" IN (
		'clinical_copilot',
		'ambient_scribe',
		'vision_critic',
		'voice_stt',
		'chairside_clinical',
		'configurator_manual',
		'scheduled_automation',
		'vision_implant_critic',
		'subagent_offload'
	));

CREATE TABLE IF NOT EXISTS "public"."agent_skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"scope_type" text NOT NULL DEFAULT 'organization'
		CHECK ("scope_type" IN ('platform', 'organization', 'role')),
	"scope_id" text,
	"activation_mode" text NOT NULL DEFAULT 'context_matched'
		CHECK ("activation_mode" IN ('always_on', 'context_matched', 'model_decision', 'manual')),
	"instruction_md" text NOT NULL,
	"bundle_files_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"auto_wiring_rule_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"is_builtin" boolean NOT NULL DEFAULT false,
	"is_enabled" boolean NOT NULL DEFAULT true,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT "agent_skills_org_slug_scope_uniq"
		UNIQUE NULLS NOT DISTINCT ("organization_id", "slug", "scope_type", "scope_id")
);

CREATE INDEX IF NOT EXISTS "agent_skills_org_enabled_idx"
	ON "public"."agent_skills" ("organization_id", "is_enabled", "activation_mode");

CREATE TABLE IF NOT EXISTS "public"."agent_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"layer" text NOT NULL DEFAULT 'org'
		CHECK ("layer" IN ('org', 'branch', 'role', 'user')),
	"scope_id" text,
	"title" text NOT NULL,
	"rule_markdown" text NOT NULL,
	"activation_mode" text NOT NULL DEFAULT 'always_on'
		CHECK ("activation_mode" IN ('always_on', 'context_matched', 'model_decision', 'manual')),
	"context_matchers_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"source" text NOT NULL DEFAULT 'owner_custom'
		CHECK ("source" IN ('builtin', 'owner_custom', 'style_learning_auto')),
	"is_enabled" boolean NOT NULL DEFAULT true,
	"reviewed_by_owner" boolean NOT NULL DEFAULT false,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "agent_rules_org_layer_idx"
	ON "public"."agent_rules" ("organization_id", "layer", "is_enabled");

CREATE TABLE IF NOT EXISTS "public"."clinic_agent_hooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"hook_event" text NOT NULL
		CHECK ("hook_event" IN ('pre_tool_call', 'post_tool_call', 'on_visit_draft', 'on_schedule_event')),
	"matcher_tool_or_topic" text NOT NULL,
	"action_skill_id" uuid REFERENCES "public"."agent_skills"("id") ON DELETE SET NULL,
	"action_skill_slug" text,
	"action_type" text NOT NULL DEFAULT 'inject_context'
		CHECK ("action_type" IN ('inject_context', 'run_skill_read_only', 'block_with_message')),
	"action_payload_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"priority" integer NOT NULL DEFAULT 100,
	"is_enabled" boolean NOT NULL DEFAULT true,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "clinic_agent_hooks_org_event_idx"
	ON "public"."clinic_agent_hooks" ("organization_id", "hook_event", "is_enabled", "priority");

CREATE TABLE IF NOT EXISTS "public"."clinic_mcp_servers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"transport_type" text NOT NULL
		CHECK ("transport_type" IN ('desktop_stdio', 'cloud_streamable_http', 'cloud_sse')),
	"workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE CASCADE,
	"endpoint_url" text,
	"command" text,
	"args_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"env_secret_keys_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"allowed_egress_hosts" text[] NOT NULL DEFAULT '{}',
	"binary_sha256" text,
	"tool_mode" text NOT NULL DEFAULT 'lazy'
		CHECK ("tool_mode" IN ('eager', 'lazy')),
	"is_private_lan_allowed" boolean NOT NULL DEFAULT false,
	"instructions_md" text,
	"auto_wiring_rule_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"cached_tools_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"cached_resources_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"cached_prompts_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"is_enabled" boolean NOT NULL DEFAULT true,
	"last_health_ok" boolean,
	"last_health_checked_at" timestamptz,
	"last_health_error" text,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT "clinic_mcp_servers_org_slug_uniq" UNIQUE ("organization_id", "slug"),
	CONSTRAINT "clinic_mcp_servers_stdio_ws_chk"
		CHECK ("transport_type" <> 'desktop_stdio' OR "workstation_id" IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS "clinic_mcp_servers_org_enabled_idx"
	ON "public"."clinic_mcp_servers" ("organization_id", "is_enabled", "transport_type");

CREATE TABLE IF NOT EXISTS "public"."agent_scheduled_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"owner_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
	"title" text NOT NULL,
	"cron_expression" text NOT NULL,
	"sql_precheck_key" text
		CHECK ("sql_precheck_key" IS NULL OR "sql_precheck_key" IN (
			'precheck.missing_ids_today',
			'precheck.unclosed_cash_shifts',
			'precheck.overdue_lab_orders_24h',
			'precheck.unbilled_rvg_or_anesthesia'
		)),
	"prompt_template" text NOT NULL,
	"skill_id" uuid REFERENCES "public"."agent_skills"("id") ON DELETE SET NULL,
	"max_cost_kopecks_per_run" integer NOT NULL DEFAULT 500
		CHECK ("max_cost_kopecks_per_run" > 0),
	"max_daily_cost_kopecks" integer NOT NULL DEFAULT 5000
		CHECK ("max_daily_cost_kopecks" >= "max_cost_kopecks_per_run"),
	"spent_today_kopecks" integer NOT NULL DEFAULT 0
		CHECK ("spent_today_kopecks" >= 0),
	"spent_today_date" text,
	"is_enabled" boolean NOT NULL DEFAULT true,
	"consecutive_failures" integer NOT NULL DEFAULT 0
		CHECK ("consecutive_failures" >= 0),
	"last_run_at" timestamptz,
	"next_run_at" timestamptz,
	"last_status" text
		CHECK ("last_status" IS NULL OR "last_status" IN (
			'skipped_no_anomalies',
			'ok',
			'failed',
			'paused_budget',
			'paused_rbac'
		)),
	"last_summary_ru" text,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "agent_scheduled_tasks_due_idx"
	ON "public"."agent_scheduled_tasks" ("organization_id", "is_enabled", "next_run_at");

DO $$
DECLARE
	tbl text;
BEGIN
	FOREACH tbl IN ARRAY ARRAY[
		'agent_skills',
		'agent_rules',
		'clinic_agent_hooks',
		'clinic_mcp_servers',
		'agent_scheduled_tasks'
	]
	LOOP
		EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
		EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation" ON "public".%I', tbl);
		EXECUTE format(
			$pol$
			CREATE POLICY "tenant_isolation" ON "public".%I
			AS PERMISSIVE FOR ALL TO public
			USING (
				"organization_id" = CASE
					WHEN current_setting('app.current_tenant', true) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
					THEN current_setting('app.current_tenant', true)::uuid
					ELSE NULL::uuid
				END
			)
			WITH CHECK (
				"organization_id" = CASE
					WHEN current_setting('app.current_tenant', true) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
					THEN current_setting('app.current_tenant', true)::uuid
					ELSE NULL::uuid
				END
			)
			$pol$,
			tbl
		);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON "public".%I TO dente_rls_tester', tbl);
		END IF;
	END LOOP;
END
$$;
