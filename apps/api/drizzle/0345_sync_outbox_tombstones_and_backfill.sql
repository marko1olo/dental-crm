-- Wave W21 + HYB-05 + MINE-39 (DDL 0345):
-- 1. Hardens sync_tombstones with clinic_id, hlc_ts, seq_id, composite HLC/seq indexes and FORCE RLS (initPlan).
-- 2. Adds migration_media_backfill_queue (M6 concurrency=1 encrypted external URL queue, ON DELETE RESTRICT, FORCE RLS).
-- 3. Adds sync_device_watermarks (HYB-05 watermark-safe retention for sync_change_log & sync_idempotency_records).
-- 4. Adds optimistic concurrency row_version to sync_entity_vectors.
-- 5. Enables PG18 TOAST COMPRESSION lz4 on high-volume clinical/AI/audit text columns + watermark cleanup indexes.
-- Idempotent for repeated execution (npm run db:migrate x2).

-- 1. Extend sync_tombstones for clinic-scoped HLC + monotonic seq_id catch-up
ALTER TABLE "sync_tombstones"
	ADD COLUMN IF NOT EXISTS "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "sync_tombstones"
	ADD COLUMN IF NOT EXISTS "hlc_ts" text;--> statement-breakpoint
ALTER TABLE "sync_tombstones"
	ADD COLUMN IF NOT EXISTS "seq_id" bigint;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_sync_tombstones_org_clinic_hlc"
	ON "sync_tombstones" ("organization_id", "clinic_id", "hlc_ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sync_tombstones_org_seq"
	ON "sync_tombstones" ("organization_id", "seq_id");--> statement-breakpoint

-- 2. Optimistic locking version column on sync_entity_vectors
ALTER TABLE "sync_entity_vectors"
	ADD COLUMN IF NOT EXISTS "row_version" integer NOT NULL DEFAULT 1;--> statement-breakpoint

-- 3. M6 Streaming Media Backfill Queue (concurrency=1, opt-in encrypted source URL, zero OOM)
CREATE TABLE IF NOT EXISTS "migration_media_backfill_queue" (
	"job_id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
	"clinic_id" uuid REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"external_url_encrypted" text NOT NULL,
	"target_patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE RESTRICT,
	"sha256" varchar(64),
	"state" varchar(32) NOT NULL DEFAULT 'pending',
	"attempts" integer NOT NULL DEFAULT 0,
	"next_retry_at" timestamp with time zone NOT NULL DEFAULT now(),
	"last_error" text,
	"row_version" integer NOT NULL DEFAULT 1,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_migration_media_backfill_state"
		CHECK ("state" IN ('pending', 'in_progress', 'completed', 'failed', 'quarantined', 'cancelled')),
	CONSTRAINT "chk_migration_media_backfill_attempts_nonneg"
		CHECK ("attempts" >= 0),
	CONSTRAINT "chk_migration_media_backfill_row_version_pos"
		CHECK ("row_version" >= 1)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_media_backfill_org_clinic_state_retry"
	ON "migration_media_backfill_queue" ("organization_id", "clinic_id", "state", "next_retry_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_migration_media_backfill_org_patient"
	ON "migration_media_backfill_queue" ("organization_id", "target_patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_migration_media_backfill_org_sha256"
	ON "migration_media_backfill_queue" ("organization_id", "sha256");--> statement-breakpoint

-- 4. Device Watermarks for HYB-05 watermark-safe sync_change_log & sync_idempotency_records pruning
CREATE TABLE IF NOT EXISTS "sync_device_watermarks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
	"clinic_id" uuid REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"client_id" text NOT NULL,
	"last_synced_seq_id" bigint NOT NULL DEFAULT 0,
	"last_pull_at" timestamp with time zone NOT NULL DEFAULT now(),
	"row_version" integer NOT NULL DEFAULT 1,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_sync_device_watermarks_org_client"
		UNIQUE ("organization_id", "client_id"),
	CONSTRAINT "chk_sync_device_watermarks_seq_nonneg"
		CHECK ("last_synced_seq_id" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_sync_device_watermarks_org_seq"
	ON "sync_device_watermarks" ("organization_id", "last_synced_seq_id");--> statement-breakpoint

-- 5. HYB-05: Watermark pruning indexes on sync_change_log and sync_idempotency_records
CREATE INDEX IF NOT EXISTS "idx_sync_change_log_org_changed_seq"
	ON "sync_change_log" ("organization_id", "changed_at", "seq_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sync_idempotency_records_org_created"
	ON "sync_idempotency_records" ("organization_id", "created_at");--> statement-breakpoint

-- 6. HYB-05: PostgreSQL 18 TOAST COMPRESSION lz4 for long clinical diaries, AI jobs, and audit payloads
DO $$
BEGIN
	ALTER TABLE "visit_diaries" ALTER COLUMN "content" SET COMPRESSION lz4;
	ALTER TABLE "visit_diaries" ALTER COLUMN "complaint" SET COMPRESSION lz4;
	ALTER TABLE "visit_diaries" ALTER COLUMN "anamnesis" SET COMPRESSION lz4;
	ALTER TABLE "visit_diaries" ALTER COLUMN "status_localis" SET COMPRESSION lz4;
	ALTER TABLE "visit_diaries" ALTER COLUMN "treatment_description" SET COMPRESSION lz4;
	ALTER TABLE "ai_jobs" ALTER COLUMN "input_text" SET COMPRESSION lz4;
	ALTER TABLE "ai_jobs" ALTER COLUMN "result_text" SET COMPRESSION lz4;
	ALTER TABLE "ai_jobs" ALTER COLUMN "output_text" SET COMPRESSION lz4;
	ALTER TABLE "audit_events" ALTER COLUMN "reason" SET COMPRESSION lz4;
END $$;--> statement-breakpoint

-- 7. Mandatory ENABLE + FORCE ROW LEVEL SECURITY (initPlan PG18) + dente_rls_tester grants
DO $$
DECLARE
	tbl text;
	pol text;
	tables_list text[] := ARRAY[
		'sync_tombstones',
		'sync_change_log',
		'sync_entity_vectors',
		'sync_idempotency_records',
		'migration_media_backfill_queue',
		'sync_device_watermarks'
	];
BEGIN
	FOREACH tbl IN ARRAY tables_list LOOP
		EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
		pol := tbl || '_tenant_isolation';
		EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', pol, tbl);
		EXECUTE format(
			'CREATE POLICY %I ON "public".%I ' ||
			'USING ("organization_id" = (SELECT CASE ' ||
			'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
			'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END)) ' ||
			'WITH CHECK ("organization_id" = (SELECT CASE ' ||
			'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
			'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END))',
			pol,
			tbl
		);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public".%I TO dente_rls_tester', tbl);
		END IF;
	END LOOP;
END $$;
