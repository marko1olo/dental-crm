-- Wave 08S-SYNC (DDL 0354): Cross-device Copilot event log, session state projection,
-- direct organization_id + runtime_mode on copilot_messages, keyset indexes,
-- PG18 lz4 TOAST compression, and mandatory ENABLE + FORCE ROW LEVEL SECURITY.
-- Idempotent for repeated execution (`npm run db:migrate` x2).

-- 1. Extend copilot_sessions for cross-device metadata, HLC LWW, run status, draft & persistent taint
ALTER TABLE "copilot_sessions"
	ADD COLUMN IF NOT EXISTS "title" text,
	ADD COLUMN IF NOT EXISTS "pinned" boolean NOT NULL DEFAULT false,
	ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "last_seq" bigint NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "hlc_ts" text,
	ADD COLUMN IF NOT EXISTS "run_status" text NOT NULL DEFAULT 'idle',
	ADD COLUMN IF NOT EXISTS "active_run_id" uuid,
	ADD COLUMN IF NOT EXISTS "pending_draft_json" jsonb,
	ADD COLUMN IF NOT EXISTS "tainted_labels" jsonb NOT NULL DEFAULT '[]'::jsonb,
	ADD COLUMN IF NOT EXISTS "last_device_id" text,
	ADD COLUMN IF NOT EXISTS "last_runtime_mode" text;--> statement-breakpoint

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_copilot_sessions_last_seq_nonneg') THEN
		ALTER TABLE "copilot_sessions"
			ADD CONSTRAINT "chk_copilot_sessions_last_seq_nonneg" CHECK ("last_seq" >= 0);
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_copilot_sessions_run_status') THEN
		ALTER TABLE "copilot_sessions"
			ADD CONSTRAINT "chk_copilot_sessions_run_status"
			CHECK ("run_status" IN ('idle', 'running', 'awaiting_confirmation', 'stopped', 'cancelled', 'failed'));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_copilot_sessions_runtime_mode') THEN
		ALTER TABLE "copilot_sessions"
			ADD CONSTRAINT "chk_copilot_sessions_runtime_mode"
			CHECK ("last_runtime_mode" IS NULL OR "last_runtime_mode" IN ('web_browser', 'desktop_native', 'android_capacitor'));
	END IF;
END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_sessions_org_user_updated_id"
	ON "copilot_sessions" ("organization_id", "user_id", "updated_at" DESC, "id" DESC)
	WHERE "deleted_at" IS NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_sessions_org_user_pinned_updated"
	ON "copilot_sessions" ("organization_id", "user_id", "pinned" DESC, "updated_at" DESC, "id" DESC)
	WHERE "deleted_at" IS NULL;--> statement-breakpoint

-- 2. Extend copilot_messages with direct organization_id, monotonic seq, device_id and runtime_mode
ALTER TABLE "copilot_messages"
	ADD COLUMN IF NOT EXISTS "organization_id" uuid REFERENCES "organizations"("id") ON DELETE CASCADE,
	ADD COLUMN IF NOT EXISTS "seq" bigint,
	ADD COLUMN IF NOT EXISTS "device_id" text,
	ADD COLUMN IF NOT EXISTS "runtime_mode" text;--> statement-breakpoint

-- Chunked backfill of organization_id from parent copilot_sessions (safe for HDD and repeated runs)
DO $$
DECLARE
	rows_updated integer;
BEGIN
	LOOP
		WITH batch AS (
			SELECT m."id", s."organization_id"
			FROM "copilot_messages" m
			JOIN "copilot_sessions" s ON s."id" = m."session_id"
			WHERE m."organization_id" IS NULL
			ORDER BY m."id" ASC
			LIMIT 500
		)
		UPDATE "copilot_messages" m
		SET "organization_id" = b."organization_id"
		FROM batch b
		WHERE m."id" = b."id";

		GET DIAGNOSTICS rows_updated = ROW_COUNT;
		EXIT WHEN rows_updated = 0;
	END LOOP;
END $$;--> statement-breakpoint

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM "copilot_messages" WHERE "organization_id" IS NULL) THEN
		ALTER TABLE "copilot_messages" ALTER COLUMN "organization_id" SET NOT NULL;
	END IF;
END $$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_copilot_messages_fill_org_id()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
	IF NEW."organization_id" IS NULL AND NEW."session_id" IS NOT NULL THEN
		SELECT s."organization_id"
		INTO NEW."organization_id"
		FROM public."copilot_sessions" s
		WHERE s."id" = NEW."session_id";
	END IF;
	RETURN NEW;
END;
$fn$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_copilot_messages_fill_org_id ON "public"."copilot_messages";--> statement-breakpoint
CREATE TRIGGER trg_copilot_messages_fill_org_id
	BEFORE INSERT ON "public"."copilot_messages"
	FOR EACH ROW
	EXECUTE FUNCTION public.dente_copilot_messages_fill_org_id();--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_copilot_messages_session_seq"
	ON "copilot_messages" ("session_id", "seq")
	WHERE "seq" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_messages_org_session_created_id"
	ON "copilot_messages" ("organization_id", "session_id", "created_at", "id");--> statement-breakpoint

-- 3. Append-only copilot_event_log for cross-device live WS fan-out & afterSeq delta catch-up
CREATE TABLE IF NOT EXISTS "copilot_event_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"session_id" uuid NOT NULL REFERENCES "copilot_sessions"("id") ON DELETE CASCADE,
	"user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"seq" bigint NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"device_id" text,
	"runtime_mode" text,
	"client_mutation_id" uuid,
	"run_id" uuid,
	"hlc_ts" text,
	"tainted_labels" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_copilot_event_log_session_seq" UNIQUE ("session_id", "seq"),
	CONSTRAINT "chk_copilot_event_log_seq_pos" CHECK ("seq" >= 1),
	CONSTRAINT "chk_copilot_event_log_runtime_mode"
		CHECK ("runtime_mode" IS NULL OR "runtime_mode" IN ('web_browser', 'desktop_native', 'android_capacitor')),
	CONSTRAINT "chk_copilot_event_log_payload_size" CHECK (octet_length("payload"::text) <= 32768)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_event_log_org_session_seq"
	ON "copilot_event_log" ("organization_id", "session_id", "seq");--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_copilot_event_log_org_client_mutation"
	ON "copilot_event_log" ("organization_id", "client_mutation_id")
	WHERE "client_mutation_id" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_event_log_run_id"
	ON "copilot_event_log" ("organization_id", "run_id")
	WHERE "run_id" IS NOT NULL;--> statement-breakpoint

-- 4. PostgreSQL 18 TOAST COMPRESSION lz4 for HDD economy
DO $$
BEGIN
	ALTER TABLE "copilot_event_log" ALTER COLUMN "payload" SET COMPRESSION lz4;
	ALTER TABLE "copilot_sessions" ALTER COLUMN "pending_draft_json" SET COMPRESSION lz4;
	ALTER TABLE "copilot_sessions" ALTER COLUMN "summary" SET COMPRESSION lz4;
END $$;--> statement-breakpoint

-- 5. Mandatory ENABLE + FORCE ROW LEVEL SECURITY (PG18 initPlan; superuser_bypass ONLY in USING, NEVER in WITH CHECK)
DO $$
DECLARE
	tbl text;
	pol text;
	tables_list text[] := ARRAY[
		'copilot_sessions',
		'copilot_messages',
		'copilot_event_log'
	];
BEGIN
	FOREACH tbl IN ARRAY tables_list LOOP
		EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
		pol := tbl || '_tenant_isolation';
		EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', pol, tbl);
		EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON "public".%I', tbl);
		EXECUTE format(
			'CREATE POLICY %I ON "public".%I ' ||
			'USING (' ||
			'current_setting(''app.superuser_bypass'', true) = ''on'' OR ' ||
			'"organization_id" = (SELECT CASE ' ||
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
