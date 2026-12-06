-- Волна V3-B5: Hybrid Fleet Control Plane, Nightly Restore Drill, Open Platform (API Keys v2 + Outbound Webhooks)

CREATE TABLE IF NOT EXISTS "dr_restore_drill_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"backup_file_name" text NOT NULL,
	"backup_migration_head" text NOT NULL,
	"auth_tag_verified" boolean DEFAULT false NOT NULL,
	"schema_parity_verified" boolean DEFAULT false NOT NULL,
	"fk_dag_restore_verified" boolean DEFAULT false NOT NULL,
	"media_vault_sampled_count" integer DEFAULT 0 NOT NULL,
	"media_vault_verified_count" integer DEFAULT 0 NOT NULL,
	"restored_rows_total" bigint DEFAULT 0 NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"failure_summary" text,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_dr_restore_drill_runs_status" CHECK ("status" IN ('passed', 'failed')),
	CONSTRAINT "chk_dr_restore_drill_runs_counts_nonneg" CHECK (
		"media_vault_sampled_count" >= 0
		AND "media_vault_verified_count" >= 0
		AND "restored_rows_total" >= 0
		AND "duration_ms" >= 0
	)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dr_restore_drill_org_exec"
	ON "dr_restore_drill_runs" ("organization_id", "executed_at" DESC);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "fleet_nodes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
	"node_fingerprint" text NOT NULL,
	"ed25519_public_key_pem" text NOT NULL,
	"release_channel" text DEFAULT 'stable' NOT NULL,
	"pinned_version" text,
	"app_version" text NOT NULL,
	"migration_head" text NOT NULL,
	"os_platform" text NOT NULL,
	"disk_free_mb" integer,
	"last_backup_at" timestamp with time zone,
	"last_restore_drill_ok" boolean,
	"fn_expires_at" date,
	"dlq_total_count" integer DEFAULT 0 NOT NULL,
	"rollback_events_count" integer DEFAULT 0 NOT NULL,
	"last_rollback_at" timestamp with time zone,
	"last_heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fleet_nodes_node_fingerprint_uniq" UNIQUE ("node_fingerprint"),
	CONSTRAINT "chk_fleet_nodes_release_channel" CHECK ("release_channel" IN ('canary', 'early', 'stable', 'pinned')),
	CONSTRAINT "chk_fleet_nodes_dlq_nonneg" CHECK ("dlq_total_count" >= 0 AND "rollback_events_count" >= 0),
	CONSTRAINT "chk_fleet_nodes_disk_nonneg" CHECK ("disk_free_mb" IS NULL OR "disk_free_mb" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_fleet_nodes_org_channel"
	ON "fleet_nodes" ("organization_id", "release_channel", "last_heartbeat_at" DESC);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "organization_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"scopes" text[] NOT NULL,
	"rate_limit_rpm" integer DEFAULT 120 NOT NULL,
	"allow_clinical_diagnoses" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_api_keys_key_hash_uniq" UNIQUE ("key_hash"),
	CONSTRAINT "chk_organization_api_keys_rpm_range" CHECK ("rate_limit_rpm" >= 1 AND "rate_limit_rpm" <= 10000)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_organization_api_keys_org_active"
	ON "organization_api_keys" ("organization_id", "revoked_at", "created_at" DESC);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "outbound_webhook_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"target_url" text NOT NULL,
	"signing_secret_vault_key" text NOT NULL,
	"event_types" text[] NOT NULL,
	"allow_clinical_diagnoses" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"disabled_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_outbound_webhook_subscriptions_failures_nonneg" CHECK ("consecutive_failures" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_outbound_webhook_subscriptions_org_active"
	ON "outbound_webhook_subscriptions" ("organization_id", "is_active");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "outbound_webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"subscription_id" uuid NOT NULL REFERENCES "outbound_webhook_subscriptions"("id") ON DELETE CASCADE,
	"event_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"payload_json" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"last_http_status" integer,
	"last_error" text,
	"next_retry_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_outbound_webhook_deliveries_status" CHECK ("status" IN ('pending', 'delivered', 'retrying', 'dead_letter')),
	CONSTRAINT "chk_outbound_webhook_deliveries_attempts_nonneg" CHECK ("attempt_count" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_wh_deliveries_due"
	ON "outbound_webhook_deliveries" ("status", "next_retry_at")
	WHERE "status" IN ('pending', 'retrying');--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_wh_deliveries_org_sub_created"
	ON "outbound_webhook_deliveries" ("organization_id", "subscription_id", "created_at" DESC);--> statement-breakpoint

-- Триггеры синхронизации Zero-PII -> public_route_index (zero superuser bypass)
CREATE OR REPLACE FUNCTION public.dente_sync_pri_fleet_nodes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
	IF TG_OP = 'DELETE' THEN
		PERFORM public.dente_remove_public_route_index('fleet_node_fingerprint', OLD.node_fingerprint, OLD.organization_id);
		RETURN OLD;
	END IF;

	IF TG_OP = 'UPDATE' AND (OLD.node_fingerprint IS DISTINCT FROM NEW.node_fingerprint OR OLD.organization_id IS DISTINCT FROM NEW.organization_id) THEN
		PERFORM public.dente_remove_public_route_index('fleet_node_fingerprint', OLD.node_fingerprint, OLD.organization_id);
	END IF;

	PERFORM public.dente_upsert_public_route_index(
		'fleet_node_fingerprint',
		NEW.node_fingerprint,
		NEW.organization_id,
		NEW.id,
		jsonb_build_object(
			'nodeId', NEW.id,
			'clinicId', NEW.clinic_id,
			'ed25519PublicKeyPem', NEW.ed25519_public_key_pem
		),
		NULL
	);

	RETURN NEW;
END;
$function$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_dente_sync_pri_fleet_nodes" ON "public"."fleet_nodes";--> statement-breakpoint
CREATE TRIGGER "trg_dente_sync_pri_fleet_nodes"
	AFTER INSERT OR UPDATE OR DELETE ON "public"."fleet_nodes"
	FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_fleet_nodes();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_organization_api_keys()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
	IF TG_OP = 'DELETE' THEN
		PERFORM public.dente_remove_public_route_index('open_api_key_hash', OLD.key_hash, OLD.organization_id);
		RETURN OLD;
	END IF;

	IF TG_OP = 'UPDATE' AND (OLD.key_hash IS DISTINCT FROM NEW.key_hash OR OLD.organization_id IS DISTINCT FROM NEW.organization_id) THEN
		PERFORM public.dente_remove_public_route_index('open_api_key_hash', OLD.key_hash, OLD.organization_id);
	END IF;

	IF NEW.revoked_at IS NULL THEN
		PERFORM public.dente_upsert_public_route_index(
			'open_api_key_hash',
			NEW.key_hash,
			NEW.organization_id,
			NEW.id,
			jsonb_build_object(
				'keyId', NEW.id,
				'allowClinicalDiagnoses', NEW.allow_clinical_diagnoses,
				'rateLimitRpm', NEW.rate_limit_rpm,
				'scopes', to_jsonb(NEW.scopes)
			),
			NEW.expires_at
		);
	ELSE
		PERFORM public.dente_remove_public_route_index('open_api_key_hash', NEW.key_hash, NEW.organization_id);
	END IF;

	RETURN NEW;
END;
$function$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_dente_sync_pri_organization_api_keys" ON "public"."organization_api_keys";--> statement-breakpoint
CREATE TRIGGER "trg_dente_sync_pri_organization_api_keys"
	AFTER INSERT OR UPDATE OR DELETE ON "public"."organization_api_keys"
	FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_organization_api_keys();--> statement-breakpoint

-- ENABLE + FORCE ROW LEVEL SECURITY + tenant_isolation на всех 5 новых таблицах V3-B5
ALTER TABLE "public"."dr_restore_drill_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."dr_restore_drill_runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."dr_restore_drill_runs";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."dr_restore_drill_runs"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		COALESCE(current_setting('app.superuser_bypass', true), '') = 'on'
		OR CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

ALTER TABLE "public"."fleet_nodes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."fleet_nodes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."fleet_nodes";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."fleet_nodes"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		COALESCE(current_setting('app.superuser_bypass', true), '') = 'on'
		OR CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

ALTER TABLE "public"."organization_api_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."organization_api_keys" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."organization_api_keys";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."organization_api_keys"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		COALESCE(current_setting('app.superuser_bypass', true), '') = 'on'
		OR CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

ALTER TABLE "public"."outbound_webhook_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."outbound_webhook_subscriptions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."outbound_webhook_subscriptions";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."outbound_webhook_subscriptions"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		COALESCE(current_setting('app.superuser_bypass', true), '') = 'on'
		OR CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

ALTER TABLE "public"."outbound_webhook_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."outbound_webhook_deliveries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."outbound_webhook_deliveries";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."outbound_webhook_deliveries"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		COALESCE(current_setting('app.superuser_bypass', true), '') = 'on'
		OR CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."dr_restore_drill_runs" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."fleet_nodes" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."organization_api_keys" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."outbound_webhook_subscriptions" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."outbound_webhook_deliveries" TO dente_rls_tester;
	END IF;
END $$;
