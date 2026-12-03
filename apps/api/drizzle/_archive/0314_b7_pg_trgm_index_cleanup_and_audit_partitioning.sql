-- Wave B7A (DDL 0314):
-- 1. Enable pg_trgm and replace dead patient search GIN / redundant indexes across patients, appointments, payments, cash_operations
-- 2. Partition audit_events & clinical_audit_logs declaratively by quarter (PARTITION BY RANGE (created_at)) with composite PK (id, created_at)
-- 3. Add SHA-256 cryptographic hash-chain columns (prev_hash, entry_hash), backfill history, and attach BEFORE INSERT triggers preserving 0161 append-only + merge guard

CREATE EXTENSION IF NOT EXISTS "pg_trgm";--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 1. Redundant / unused index cleanup (preserving active idx_scan > 0 names)
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS "idx_patients_org_created";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_patients_merged_into";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_patients_search_tsv_gin";--> statement-breakpoint

DROP INDEX IF EXISTS "appointments_assistant_user_id_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "appointments_chair_id_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "appointments_doctor_user_id_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "appointments_patient_id_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "appointments_org_patient_starts_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_appointments_org_patient";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_appointments_org_starts_at";--> statement-breakpoint

DROP INDEX IF EXISTS "payments_patientId_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "payments_visitId_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "payments_org_patient_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_payments_org_patient";--> statement-breakpoint

DROP INDEX IF EXISTS "cash_operations_org_patient_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "cash_operations_org_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "cash_operations_created_at_idx";--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. pg_trgm GIN indexes for O(log N) Bitmap Index Scan patient search
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "idx_patients_full_name_trgm"
	ON "patients" USING gin ("full_name" gin_trgm_ops);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_patients_phone_trgm"
	ON "patients" USING gin ("phone" gin_trgm_ops);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_patients_phone_digits_trgm"
	ON "patients" USING gin ((regexp_replace(coalesce("phone", ''), '\D', '', 'g')) gin_trgm_ops);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_patients_search_trgm_gin"
	ON "patients" USING gin (
		(
			coalesce("full_name", '') || ' ' ||
			coalesce("phone", '') || ' ' ||
			regexp_replace(coalesce("phone", ''), '\D', '', 'g') || ' ' ||
			coalesce("email", '') || ' ' ||
			coalesce("birth_date", '') || ' ' ||
			coalesce("administrative_profile"->>'snils', '') || ' ' ||
			coalesce("administrative_profile"->>'insurancePolicyNumber', '') || ' ' ||
			coalesce("administrative_profile"->>'cardNumber', '') || ' ' ||
			cast("id" as text)
		) gin_trgm_ops
	);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. SHA-256 hash-chain columns + canonical hash functions
-- ---------------------------------------------------------------------------
ALTER TABLE "audit_events" ADD COLUMN IF NOT EXISTS "prev_hash" text;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN IF NOT EXISTS "entry_hash" text;--> statement-breakpoint
ALTER TABLE "clinical_audit_logs" ADD COLUMN IF NOT EXISTS "prev_hash" text;--> statement-breakpoint
ALTER TABLE "clinical_audit_logs" ADD COLUMN IF NOT EXISTS "entry_hash" text;--> statement-breakpoint

CREATE OR REPLACE FUNCTION compute_audit_events_entry_hash(
	p_prev_hash text,
	p_id uuid,
	p_organization_id uuid,
	p_actor_user_id uuid,
	p_entity_type text,
	p_entity_id text,
	p_action text,
	p_reason text,
	p_created_at timestamptz
) RETURNS text
LANGUAGE sql IMMUTABLE AS $fn$
	SELECT encode(
		sha256(
			convert_to(
				coalesce(p_prev_hash, 'GENESIS') || '|' ||
				p_id::text || '|' ||
				p_organization_id::text || '|' ||
				coalesce(p_actor_user_id::text, '') || '|' ||
				p_entity_type || '|' ||
				p_entity_id || '|' ||
				p_action || '|' ||
				coalesce(p_reason, '') || '|' ||
				to_char(date_trunc('milliseconds', p_created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
				'UTF8'
			)
		),
		'hex'
	);
$fn$;--> statement-breakpoint

-- Excludes patient_id intentionally so patientMergeExecutor patient_id updates
-- remain compatible with 0161 clinical_audit_logs_merge_guard().
CREATE OR REPLACE FUNCTION compute_clinical_audit_logs_entry_hash(
	p_prev_hash text,
	p_id uuid,
	p_organization_id uuid,
	p_actor_user_id uuid,
	p_user_id uuid,
	p_action text,
	p_event_type text,
	p_entity_type text,
	p_entity_id text,
	p_resource_type text,
	p_resource_id uuid,
	p_created_at timestamptz
) RETURNS text
LANGUAGE sql IMMUTABLE AS $fn$
	SELECT encode(
		sha256(
			convert_to(
				coalesce(p_prev_hash, 'GENESIS') || '|' ||
				p_id::text || '|' ||
				p_organization_id::text || '|' ||
				coalesce(p_actor_user_id::text, '') || '|' ||
				coalesce(p_user_id::text, '') || '|' ||
				coalesce(p_action, '') || '|' ||
				coalesce(p_event_type, '') || '|' ||
				coalesce(p_entity_type, '') || '|' ||
				coalesce(p_entity_id, '') || '|' ||
				coalesce(p_resource_type, '') || '|' ||
				coalesce(p_resource_id::text, '') || '|' ||
				to_char(date_trunc('milliseconds', p_created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
				'UTF8'
			)
		),
		'hex'
	);
$fn$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION audit_events_hash_chain_bi_trigger() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
	v_guc_name text;
	v_prev_hash text;
BEGIN
	IF NEW."id" IS NULL THEN
		NEW."id" := uuidv7();
	END IF;
	IF NEW."created_at" IS NULL THEN
		NEW."created_at" := now();
	END IF;

	PERFORM pg_advisory_xact_lock(hashtext('audit_chain:ae:' || NEW."organization_id"::text));
	v_guc_name := 'app.at_ae_' || replace(NEW."organization_id"::text, '-', '');
	v_prev_hash := NULLIF(current_setting(v_guc_name, true), '');

	IF v_prev_hash IS NULL THEN
		SELECT "entry_hash"
		INTO v_prev_hash
		FROM "audit_events"
		WHERE "organization_id" = NEW."organization_id"
		ORDER BY "created_at" DESC, "id" DESC
		LIMIT 1;
	END IF;

	IF NEW."prev_hash" IS NULL THEN
		NEW."prev_hash" := v_prev_hash;
	END IF;
	IF NEW."entry_hash" IS NULL THEN
		NEW."entry_hash" := compute_audit_events_entry_hash(
			NEW."prev_hash",
			NEW."id",
			NEW."organization_id",
			NEW."actor_user_id",
			NEW."entity_type",
			NEW."entity_id",
			NEW."action",
			NEW."reason",
			NEW."created_at"
		);
	END IF;

	PERFORM set_config(v_guc_name, NEW."entry_hash", true);
	RETURN NEW;
END $fn$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION clinical_audit_logs_hash_chain_bi_trigger() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
	v_guc_name text;
	v_prev_hash text;
BEGIN
	IF NEW."id" IS NULL THEN
		NEW."id" := uuidv7();
	END IF;
	IF NEW."created_at" IS NULL THEN
		NEW."created_at" := now();
	END IF;

	PERFORM pg_advisory_xact_lock(hashtext('audit_chain:cal:' || NEW."organization_id"::text));
	v_guc_name := 'app.at_cal_' || replace(NEW."organization_id"::text, '-', '');
	v_prev_hash := NULLIF(current_setting(v_guc_name, true), '');

	IF v_prev_hash IS NULL THEN
		SELECT "entry_hash"
		INTO v_prev_hash
		FROM "clinical_audit_logs"
		WHERE "organization_id" = NEW."organization_id"
		ORDER BY "created_at" DESC, "id" DESC
		LIMIT 1;
	END IF;

	IF NEW."prev_hash" IS NULL THEN
		NEW."prev_hash" := v_prev_hash;
	END IF;
	IF NEW."entry_hash" IS NULL THEN
		NEW."entry_hash" := compute_clinical_audit_logs_entry_hash(
			NEW."prev_hash",
			NEW."id",
			NEW."organization_id",
			NEW."actor_user_id",
			NEW."user_id",
			NEW."action",
			NEW."event_type",
			NEW."entity_type",
			NEW."entity_id",
			NEW."resource_type",
			NEW."resource_id",
			NEW."created_at"
		);
	END IF;

	PERFORM set_config(v_guc_name, NEW."entry_hash", true);
	RETURN NEW;
END $fn$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. Declarative quarterly partitioning of audit_events (PARTITION BY RANGE)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
	IF EXISTS (
		SELECT 1
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relname = 'audit_events' AND c.relkind = 'r'
	) THEN
		EXECUTE 'ALTER TABLE "audit_events" RENAME CONSTRAINT "audit_events_pkey" TO "audit_events_legacy_pkey"';
		EXECUTE 'ALTER TABLE "audit_events" RENAME TO "audit_events_legacy"';
	END IF;
END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"reason" text,
	"prev_hash" text,
	"entry_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id", "created_at"),
	CONSTRAINT "audit_events_organization_id_organizations_id_fk"
		FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
	CONSTRAINT "audit_events_actor_user_id_users_id_fk"
		FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
) PARTITION BY RANGE ("created_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_y2026q1" PARTITION OF "audit_events" FOR VALUES FROM ('2026-01-01 00:00:00+00') TO ('2026-04-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_events_y2026q2" PARTITION OF "audit_events" FOR VALUES FROM ('2026-04-01 00:00:00+00') TO ('2026-07-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_events_y2026q3" PARTITION OF "audit_events" FOR VALUES FROM ('2026-07-01 00:00:00+00') TO ('2026-10-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_events_y2026q4" PARTITION OF "audit_events" FOR VALUES FROM ('2026-10-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_events_y2027q1" PARTITION OF "audit_events" FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-04-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_events_y2027q2" PARTITION OF "audit_events" FOR VALUES FROM ('2027-04-01 00:00:00+00') TO ('2027-07-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_events_y2027q3" PARTITION OF "audit_events" FOR VALUES FROM ('2027-07-01 00:00:00+00') TO ('2027-10-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_events_y2027q4" PARTITION OF "audit_events" FOR VALUES FROM ('2027-10-01 00:00:00+00') TO ('2028-01-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_events_default" PARTITION OF "audit_events" DEFAULT;--> statement-breakpoint

DO $$
DECLARE
	v_prev_org uuid := NULL;
	v_prev_hash text := NULL;
	v_entry_hash text;
	r record;
BEGIN
	IF to_regclass('public.audit_events_legacy') IS NOT NULL THEN
		PERFORM set_config('app.superuser_bypass', 'on', true);
		FOR r IN
			SELECT "id", "organization_id", "actor_user_id", "entity_type", "entity_id", "action", "reason", "created_at"
			FROM "audit_events_legacy"
			ORDER BY "organization_id" ASC, "created_at" ASC, "id" ASC
		LOOP
			IF v_prev_org IS DISTINCT FROM r."organization_id" THEN
				v_prev_org := r."organization_id";
				v_prev_hash := NULL;
			END IF;
			v_entry_hash := compute_audit_events_entry_hash(
				v_prev_hash,
				r."id",
				r."organization_id",
				r."actor_user_id",
				r."entity_type",
				r."entity_id",
				r."action",
				r."reason",
				r."created_at"
			);
			INSERT INTO "audit_events" (
				"id", "organization_id", "actor_user_id", "entity_type", "entity_id",
				"action", "reason", "prev_hash", "entry_hash", "created_at"
			) VALUES (
				r."id", r."organization_id", r."actor_user_id", r."entity_type", r."entity_id",
				r."action", r."reason", v_prev_hash, v_entry_hash, r."created_at"
			);
			v_prev_hash := v_entry_hash;
		END LOOP;
		EXECUTE 'DROP TABLE "audit_events_legacy"';
	END IF;
END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_audit_org_created"
	ON "audit_events" ("organization_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_audit_events_org_created_id_desc"
	ON "audit_events" ("organization_id", "created_at" DESC, "id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_audit_events_actor_user_id"
	ON "audit_events" ("actor_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_audit_events_org_entity_created_desc"
	ON "audit_events" ("organization_id", "entity_type", "entity_id", "created_at" DESC);--> statement-breakpoint

ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "audit_events";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "audit_events"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

DROP TRIGGER IF EXISTS audit_events_hash_chain_bi ON "audit_events";--> statement-breakpoint
CREATE TRIGGER audit_events_hash_chain_bi
	BEFORE INSERT ON "audit_events"
	FOR EACH ROW EXECUTE FUNCTION audit_events_hash_chain_bi_trigger();--> statement-breakpoint
ALTER TABLE "audit_events" ENABLE ALWAYS TRIGGER audit_events_hash_chain_bi;--> statement-breakpoint

DROP TRIGGER IF EXISTS audit_events_append_only ON "audit_events";--> statement-breakpoint
CREATE TRIGGER audit_events_append_only
	BEFORE UPDATE OR DELETE ON "audit_events"
	FOR EACH ROW EXECUTE FUNCTION audit_log_append_only_guard();--> statement-breakpoint
ALTER TABLE "audit_events" ENABLE ALWAYS TRIGGER audit_events_append_only;--> statement-breakpoint

DROP TRIGGER IF EXISTS audit_events_no_truncate ON "audit_events";--> statement-breakpoint
CREATE TRIGGER audit_events_no_truncate
	BEFORE TRUNCATE ON "audit_events"
	FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only_guard();--> statement-breakpoint
ALTER TABLE "audit_events" ENABLE ALWAYS TRIGGER audit_events_no_truncate;--> statement-breakpoint

REVOKE UPDATE, DELETE, TRUNCATE ON "audit_events" FROM dental;--> statement-breakpoint
GRANT UPDATE ("organization_id", "actor_user_id") ON "audit_events" TO dental;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. Declarative quarterly partitioning of clinical_audit_logs
-- ---------------------------------------------------------------------------
DO $$
BEGIN
	IF EXISTS (
		SELECT 1
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relname = 'clinical_audit_logs' AND c.relkind = 'r'
	) THEN
		EXECUTE 'ALTER TABLE "clinical_audit_logs" RENAME CONSTRAINT "clinical_audit_logs_pkey" TO "clinical_audit_logs_legacy_pkey"';
		EXECUTE 'ALTER TABLE "clinical_audit_logs" RENAME TO "clinical_audit_logs_legacy"';
	END IF;
END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"patient_id" uuid,
	"actor_user_id" uuid,
	"user_id" uuid,
	"actor_login" text,
	"event_type" text,
	"action" text,
	"resource_type" text,
	"entity_type" text,
	"resource_id" uuid,
	"entity_id" text,
	"ip_address" text,
	"user_agent" text,
	"meta" jsonb,
	"prev_hash" text,
	"entry_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_audit_logs_pkey" PRIMARY KEY ("id", "created_at"),
	CONSTRAINT "clinical_audit_logs_organization_id_organizations_id_fk"
		FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
) PARTITION BY RANGE ("created_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2026q1" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2026-01-01 00:00:00+00') TO ('2026-04-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2026q2" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2026-04-01 00:00:00+00') TO ('2026-07-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2026q3" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2026-07-01 00:00:00+00') TO ('2026-10-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2026q4" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2026-10-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2027q1" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-04-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2027q2" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2027-04-01 00:00:00+00') TO ('2027-07-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2027q3" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2027-07-01 00:00:00+00') TO ('2027-10-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2027q4" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2027-10-01 00:00:00+00') TO ('2028-01-01 00:00:00+00');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clinical_audit_logs_default" PARTITION OF "clinical_audit_logs" DEFAULT;--> statement-breakpoint

DO $$
DECLARE
	v_prev_org uuid := NULL;
	v_prev_hash text := NULL;
	v_entry_hash text;
	r record;
BEGIN
	IF to_regclass('public.clinical_audit_logs_legacy') IS NOT NULL THEN
		PERFORM set_config('app.superuser_bypass', 'on', true);
		FOR r IN
			SELECT
				"id", "organization_id", "patient_id", "actor_user_id", "user_id",
				"actor_login", "event_type", "action", "resource_type", "entity_type",
				"resource_id", "entity_id", "ip_address", "user_agent", "meta", "created_at"
			FROM "clinical_audit_logs_legacy"
			ORDER BY "organization_id" ASC, "created_at" ASC, "id" ASC
		LOOP
			IF v_prev_org IS DISTINCT FROM r."organization_id" THEN
				v_prev_org := r."organization_id";
				v_prev_hash := NULL;
			END IF;
			v_entry_hash := compute_clinical_audit_logs_entry_hash(
				v_prev_hash,
				r."id",
				r."organization_id",
				r."actor_user_id",
				r."user_id",
				r."action",
				r."event_type",
				r."entity_type",
				r."entity_id",
				r."resource_type",
				r."resource_id",
				r."created_at"
			);
			INSERT INTO "clinical_audit_logs" (
				"id", "organization_id", "patient_id", "actor_user_id", "user_id",
				"actor_login", "event_type", "action", "resource_type", "entity_type",
				"resource_id", "entity_id", "ip_address", "user_agent", "meta",
				"prev_hash", "entry_hash", "created_at"
			) VALUES (
				r."id", r."organization_id", r."patient_id", r."actor_user_id", r."user_id",
				r."actor_login", r."event_type", r."action", r."resource_type", r."entity_type",
				r."resource_id", r."entity_id", r."ip_address", r."user_agent", r."meta",
				v_prev_hash, v_entry_hash, r."created_at"
			);
			v_prev_hash := v_entry_hash;
		END LOOP;
		EXECUTE 'DROP TABLE "clinical_audit_logs_legacy"';
	END IF;
END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinical_audit_logs_organization_id"
	ON "clinical_audit_logs" ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clinical_audit_org_created"
	ON "clinical_audit_logs" ("organization_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clinical_audit_org_created_id_desc"
	ON "clinical_audit_logs" ("organization_id", "created_at" DESC, "id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clinical_audit_logs_patient_id"
	ON "clinical_audit_logs" ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clinical_audit_logs_actor_user_id"
	ON "clinical_audit_logs" ("actor_user_id");--> statement-breakpoint

ALTER TABLE "clinical_audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "clinical_audit_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "clinical_audit_logs";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "clinical_audit_logs"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

DROP TRIGGER IF EXISTS clinical_audit_logs_hash_chain_bi ON "clinical_audit_logs";--> statement-breakpoint
CREATE TRIGGER clinical_audit_logs_hash_chain_bi
	BEFORE INSERT ON "clinical_audit_logs"
	FOR EACH ROW EXECUTE FUNCTION clinical_audit_logs_hash_chain_bi_trigger();--> statement-breakpoint
ALTER TABLE "clinical_audit_logs" ENABLE ALWAYS TRIGGER clinical_audit_logs_hash_chain_bi;--> statement-breakpoint

DROP TRIGGER IF EXISTS clinical_audit_logs_no_delete ON "clinical_audit_logs";--> statement-breakpoint
CREATE TRIGGER clinical_audit_logs_no_delete
	BEFORE DELETE ON "clinical_audit_logs"
	FOR EACH ROW EXECUTE FUNCTION audit_log_append_only_guard();--> statement-breakpoint
ALTER TABLE "clinical_audit_logs" ENABLE ALWAYS TRIGGER clinical_audit_logs_no_delete;--> statement-breakpoint

DROP TRIGGER IF EXISTS clinical_audit_logs_append_only ON "clinical_audit_logs";--> statement-breakpoint
CREATE TRIGGER clinical_audit_logs_append_only
	BEFORE UPDATE ON "clinical_audit_logs"
	FOR EACH ROW EXECUTE FUNCTION clinical_audit_logs_merge_guard();--> statement-breakpoint
ALTER TABLE "clinical_audit_logs" ENABLE ALWAYS TRIGGER clinical_audit_logs_append_only;--> statement-breakpoint

DROP TRIGGER IF EXISTS clinical_audit_logs_no_truncate ON "clinical_audit_logs";--> statement-breakpoint
CREATE TRIGGER clinical_audit_logs_no_truncate
	BEFORE TRUNCATE ON "clinical_audit_logs"
	FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only_guard();--> statement-breakpoint
ALTER TABLE "clinical_audit_logs" ENABLE ALWAYS TRIGGER clinical_audit_logs_no_truncate;--> statement-breakpoint

REVOKE UPDATE, DELETE, TRUNCATE ON "clinical_audit_logs" FROM dental;--> statement-breakpoint
GRANT UPDATE ("patient_id") ON "clinical_audit_logs" TO dental;--> statement-breakpoint

DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON "audit_events" TO "dente_rls_tester"';
		EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON "clinical_audit_logs" TO "dente_rls_tester"';
	END IF;
END $$;--> statement-breakpoint

-- Helper for future automated quarterly partition provisioning
CREATE OR REPLACE FUNCTION ensure_audit_quarter_partitions(p_target_ts timestamptz) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE
	v_q_start timestamptz := date_trunc('quarter', p_target_ts AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	v_q_end timestamptz := v_q_start + interval '3 months';
	v_year int := extract(year FROM v_q_start AT TIME ZONE 'UTC')::int;
	v_quarter int := extract(quarter FROM v_q_start AT TIME ZONE 'UTC')::int;
	v_suffix text := format('_y%sq%s', v_year, v_quarter);
	v_tbl text;
BEGIN
	FOREACH v_tbl IN ARRAY ARRAY['audit_events', 'clinical_audit_logs'] LOOP
		IF to_regclass('public.' || quote_ident(v_tbl || v_suffix)) IS NULL THEN
			EXECUTE format(
				'CREATE TABLE IF NOT EXISTS %I PARTITION OF %I FOR VALUES FROM (%L) TO (%L)',
				v_tbl || v_suffix,
				v_tbl,
				v_q_start,
				v_q_end
			);
		END IF;
	END LOOP;
END $fn$;--> statement-breakpoint

ANALYZE "patients";--> statement-breakpoint
ANALYZE "appointments";--> statement-breakpoint
ANALYZE "payments";--> statement-breakpoint
ANALYZE "cash_operations";--> statement-breakpoint
ANALYZE "audit_events";--> statement-breakpoint
ANALYZE "clinical_audit_logs";
