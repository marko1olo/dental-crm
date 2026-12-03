-- ============================================================================
-- Migration 0311: Omni-Migrator 2.0 Multi-Table Bundles & Delta Watermarks
-- Scope: D-05 (migration_bundles, migration_bundle_sources, migration_delta_watermarks),
--        D-04 (direct BigInt money columns on migration_runs),
--        D-16 (delta hash tracking columns on migration_entity_links).
-- Safety: Idempotent DDL, strict FORCE RLS tenant_isolation on all new tables.
-- ============================================================================

CREATE TABLE IF NOT EXISTS "migration_bundles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"title" text NOT NULL,
	"detected_vendor_code" text,
	"connector_kind" text NOT NULL
		CHECK ("connector_kind" IN (
			'file_bundle',
			'mssql_ro',
			'firebird_ro',
			'postgres_ro',
			'mysql_ro',
			'odata_1c',
			'cloud_api'
		)),
	"sync_mode" text NOT NULL DEFAULT 'initial'
		CHECK ("sync_mode" IN ('initial', 'delta_cutover')),
	"parent_bundle_id" uuid REFERENCES "migration_bundles"("id") ON DELETE SET NULL,
	"spec_json" jsonb,
	"fk_graph_json" jsonb,
	"confidence_route" text NOT NULL DEFAULT 'human_quiz'
		CHECK ("confidence_route" IN ('autopilot', 'human_quiz', 'expert_table')),
	"overall_confidence" real NOT NULL DEFAULT 0,
	"clarification_answers_json" jsonb,
	"llm_telemetry_json" jsonb,
	"status" text NOT NULL DEFAULT 'draft'
		CHECK ("status" IN (
			'draft',
			'analyzing',
			'needs_clarification',
			'ready_for_commit',
			'running',
			'completed',
			'completed_with_quarantine',
			'failed',
			'rolled_back'
		)),
	"started_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_bundles_org_created"
	ON "migration_bundles" ("organization_id", "created_at" DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_bundles_org_status"
	ON "migration_bundles" ("organization_id", "status");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_bundles_parent"
	ON "migration_bundles" ("parent_bundle_id");--> statement-breakpoint

ALTER TABLE "migration_bundles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "migration_bundles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "migration_bundles";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "migration_bundles"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_bundle_sources" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"bundle_id" uuid NOT NULL REFERENCES "migration_bundles"("id") ON DELETE CASCADE,
	"run_id" uuid REFERENCES "migration_runs"("id") ON DELETE SET NULL,
	"source_key" text NOT NULL,
	"source_kind" text NOT NULL
		CHECK ("source_kind" IN ('table', 'imaging_study', 'document_blob')),
	"detected_entity_kind" text NOT NULL DEFAULT 'unknown',
	"load_order" integer NOT NULL DEFAULT 100,
	"estimated_rows" integer NOT NULL DEFAULT 0,
	"profile_json" jsonb,
	"upload_path" text,
	"sha256" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_migration_bundle_sources_bundle_key" UNIQUE ("bundle_id", "source_key")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_bundle_sources_org"
	ON "migration_bundle_sources" ("organization_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_bundle_sources_bundle_order"
	ON "migration_bundle_sources" ("bundle_id", "load_order");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_bundle_sources_run"
	ON "migration_bundle_sources" ("run_id");--> statement-breakpoint

ALTER TABLE "migration_bundle_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "migration_bundle_sources" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "migration_bundle_sources";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "migration_bundle_sources"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_delta_watermarks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"source_system" text NOT NULL,
	"source_table" text NOT NULL,
	"entity_kind" text NOT NULL,
	"last_bundle_id" uuid REFERENCES "migration_bundles"("id") ON DELETE SET NULL,
	"high_watermark_ts" timestamp with time zone,
	"high_watermark_id" text,
	"synced_row_count" integer NOT NULL DEFAULT 0,
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_migration_delta_watermarks_org_src_tbl"
		UNIQUE ("organization_id", "source_system", "source_table")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_delta_watermarks_org_sys"
	ON "migration_delta_watermarks" ("organization_id", "source_system");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_delta_watermarks_bundle"
	ON "migration_delta_watermarks" ("last_bundle_id");--> statement-breakpoint

ALTER TABLE "migration_delta_watermarks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "migration_delta_watermarks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "migration_delta_watermarks";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "migration_delta_watermarks"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

ALTER TABLE "migration_runs"
	ADD COLUMN IF NOT EXISTS "bundle_id" uuid REFERENCES "migration_bundles"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "sync_mode" text NOT NULL DEFAULT 'initial'
		CHECK ("sync_mode" IN ('initial', 'delta_cutover')),
	ADD COLUMN IF NOT EXISTS "source_money_total_kopecks" bigint,
	ADD COLUMN IF NOT EXISTS "source_advances_kopecks" bigint,
	ADD COLUMN IF NOT EXISTS "source_debts_kopecks" bigint;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_runs_bundle_id"
	ON "migration_runs" ("bundle_id");--> statement-breakpoint

ALTER TABLE "migration_entity_links"
	ADD COLUMN IF NOT EXISTS "last_synced_hash" text,
	ADD COLUMN IF NOT EXISTS "last_synced_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "last_updated_by_run_id" uuid REFERENCES "migration_runs"("id") ON DELETE SET NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_entity_links_last_updated_run"
	ON "migration_entity_links" ("last_updated_by_run_id");
