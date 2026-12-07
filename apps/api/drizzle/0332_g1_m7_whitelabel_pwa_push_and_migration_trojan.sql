-- Migration 0332: Horizon G1 White-Label PWA/Push/APK & M7 Dual-Source Merge, Media Backfill, Trojan Revenue Audit

-- 1. White-Label Mobile App Config per Clinic (Zero PHI)
CREATE TABLE IF NOT EXISTS "public"."clinic_mobile_apps" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"clinic_slug" text NOT NULL,
	"app_name" text NOT NULL,
	"short_name" text NOT NULL,
	"theme_color" text NOT NULL DEFAULT '#0D9488',
	"background_color" text NOT NULL DEFAULT '#F8FAFC',
	"icon_source_storage_key" text,
	"icons_generated_at" timestamptz,
	"manifest_version" integer NOT NULL DEFAULT 1,
	"android_package_id" text,
	"rustore_url" text,
	"apk_build_status" text NOT NULL DEFAULT 'not_built',
	"apk_version_code" integer NOT NULL DEFAULT 1,
	"apk_version_name" text NOT NULL DEFAULT '1.0.0',
	"apk_artifact_key" text,
	"apk_sha256" text,
	"apk_last_error" text,
	"signing_keystore_encrypted" text,
	"signing_key_alias" text,
	"signing_key_password_encrypted" text,
	"vapid_public_key" text,
	"vapid_private_key_encrypted" text,
	"is_enabled" boolean NOT NULL DEFAULT true,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT "uq_clinic_mobile_apps_org" UNIQUE ("organization_id"),
	CONSTRAINT "uq_clinic_mobile_apps_slug" UNIQUE ("clinic_slug"),
	CONSTRAINT "chk_clinic_mobile_apps_slug" CHECK ("clinic_slug" ~ '^[a-z][a-z0-9_-]{1,40}$'),
	CONSTRAINT "chk_clinic_mobile_apps_apk_status" CHECK ("apk_build_status" IN ('not_built', 'queued', 'building', 'ready', 'failed', 'signing_key_missing'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinic_mobile_apps_org"
	ON "public"."clinic_mobile_apps" ("organization_id", "is_enabled");--> statement-breakpoint

-- 2. WebPush & FCM/RuStore Push Subscriptions (Zero PHI, auto-revoked on logout)
CREATE TABLE IF NOT EXISTS "public"."push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"user_id" uuid REFERENCES "public"."users"("id") ON DELETE CASCADE,
	"platform" text NOT NULL DEFAULT 'webpush',
	"endpoint" text,
	"p256dh" text,
	"auth_secret" text,
	"fcm_token" text,
	"user_agent" text,
	"is_active" boolean NOT NULL DEFAULT true,
	"revoked_at" timestamptz,
	"revoke_reason" text,
	"last_pushed_at" timestamptz,
	"failure_count" integer NOT NULL DEFAULT 0,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT "chk_push_subscriptions_subject" CHECK ("patient_id" IS NOT NULL OR "user_id" IS NOT NULL),
	CONSTRAINT "chk_push_subscriptions_platform" CHECK ("platform" IN ('webpush', 'fcm', 'rustore')),
	CONSTRAINT "uq_push_subscriptions_org_endpoint" UNIQUE ("organization_id", "endpoint"),
	CONSTRAINT "uq_push_subscriptions_org_fcm" UNIQUE ("organization_id", "fcm_token")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_push_subscriptions_org_patient_active"
	ON "public"."push_subscriptions" ("organization_id", "patient_id", "is_active");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_push_subscriptions_org_user_active"
	ON "public"."push_subscriptions" ("organization_id", "user_id", "is_active");--> statement-breakpoint

-- 3. PRI trigger for public clinic_slug lookup (Manifest & PWA Icons without withSuperuserBypass)
CREATE OR REPLACE FUNCTION public.dente_sync_pri_clinic_mobile_apps()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('clinic_mobile_app_slug', OLD.clinic_slug, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.is_enabled = true THEN
		PERFORM public.dente_upsert_public_route_index(
			'clinic_mobile_app_slug',
			NEW.clinic_slug,
			NEW.organization_id,
			NEW.id,
			jsonb_build_object('appName', NEW.app_name, 'manifestVersion', NEW.manifest_version),
			NULL
		);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_sync_pri_clinic_mobile_apps" ON "public"."clinic_mobile_apps";--> statement-breakpoint
CREATE TRIGGER "trg_sync_pri_clinic_mobile_apps"
	AFTER INSERT OR UPDATE OR DELETE ON "public"."clinic_mobile_apps"
	FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_clinic_mobile_apps();--> statement-breakpoint

-- 4. M7 Tag 1215 / Legacy Advance Carryover Columns on payments (legacy_advance_already_fiscalized already exists from 0320)
ALTER TABLE "public"."payments" ADD COLUMN IF NOT EXISTS "legacy_fiscal_doc_number" text;--> statement-breakpoint
ALTER TABLE "public"."payments" ADD COLUMN IF NOT EXISTS "legacy_fiscal_receipt_date" timestamptz;--> statement-breakpoint
ALTER TABLE "public"."payments" ADD COLUMN IF NOT EXISTS "legacy_advance_remaining_kopecks" bigint;--> statement-breakpoint

-- 5. M7 Dual-Source Merge Ledger
CREATE TABLE IF NOT EXISTS "public"."migration_source_merges" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"primary_bundle_id" uuid NOT NULL REFERENCES "public"."migration_bundles"("id") ON DELETE CASCADE,
	"secondary_bundle_id" uuid NOT NULL REFERENCES "public"."migration_bundles"("id") ON DELETE CASCADE,
	"secondary_source_type" text NOT NULL,
	"matched_exact_phone_count" integer NOT NULL DEFAULT 0,
	"matched_fuzzy_name_birthdate_count" integer NOT NULL DEFAULT 0,
	"family_collision_guarded_count" integer NOT NULL DEFAULT 0,
	"shared_phone_quarantined_count" integer NOT NULL DEFAULT 0,
	"queued_for_manual_review_count" integer NOT NULL DEFAULT 0,
	"new_patients_created_count" integer NOT NULL DEFAULT 0,
	"survivorship_policy_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"merge_details_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"status" text NOT NULL DEFAULT 'completed',
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT "uq_migration_source_merges_pair" UNIQUE ("organization_id", "primary_bundle_id", "secondary_bundle_id"),
	CONSTRAINT "chk_migration_source_merges_type" CHECK ("secondary_source_type" IN ('primary_mis', 'secondary_crm', 'excel_pricelist', 'accounting_1c')),
	CONSTRAINT "chk_migration_source_merges_status" CHECK ("status" IN ('completed', 'completed_with_warnings', 'failed'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_source_merges_org_primary"
	ON "public"."migration_source_merges" ("organization_id", "primary_bundle_id", "created_at" DESC);--> statement-breakpoint

-- 6. M7 Priority Media Backfill Scheduler Jobs
CREATE TABLE IF NOT EXISTS "public"."migration_media_backfill_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"bundle_id" uuid NOT NULL REFERENCES "public"."migration_bundles"("id") ON DELETE CASCADE,
	"mode" text NOT NULL DEFAULT 'night_window',
	"status" text NOT NULL DEFAULT 'queued',
	"hot_window_days" integer NOT NULL DEFAULT 14,
	"night_window_start_hour" integer NOT NULL DEFAULT 22,
	"night_window_end_hour" integer NOT NULL DEFAULT 7,
	"max_throughput_kbps" integer NOT NULL DEFAULT 4096,
	"hot_total_files" integer NOT NULL DEFAULT 0,
	"hot_copied_files" integer NOT NULL DEFAULT 0,
	"cold_total_files" integer NOT NULL DEFAULT 0,
	"cold_copied_files" integer NOT NULL DEFAULT 0,
	"total_bytes_copied" bigint NOT NULL DEFAULT 0,
	"last_cursor" text,
	"last_error" text,
	"started_at" timestamptz,
	"completed_at" timestamptz,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT "uq_migration_media_backfill_bundle" UNIQUE ("organization_id", "bundle_id"),
	CONSTRAINT "chk_migration_media_backfill_mode" CHECK ("mode" IN ('hot_14d_only', 'night_window', 'continuous_throttled')),
	CONSTRAINT "chk_migration_media_backfill_status" CHECK ("status" IN ('queued', 'running_hot', 'running_cold', 'paused_business_hours', 'paused_manual', 'completed', 'failed'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_media_backfill_org_status"
	ON "public"."migration_media_backfill_jobs" ("organization_id", "status", "updated_at" DESC);--> statement-breakpoint

-- 7. M7 Trojan Revenue Audit Reports (*Kopecks BIGINT)
CREATE TABLE IF NOT EXISTS "public"."migration_revenue_audit_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"bundle_id" uuid NOT NULL REFERENCES "public"."migration_bundles"("id") ON DELETE CASCADE,
	"orphan_completed_work_kopecks" bigint NOT NULL DEFAULT 0,
	"uncollected_plans_kopecks" bigint NOT NULL DEFAULT 0,
	"unclosed_advances_kopecks" bigint NOT NULL DEFAULT 0,
	"unbilled_consumables_delta_kopecks" bigint NOT NULL DEFAULT 0,
	"phantom_appointments_delta_kopecks" bigint NOT NULL DEFAULT 0,
	"total_frozen_revenue_kopecks" bigint NOT NULL DEFAULT 0,
	"top_cases_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"data_completeness_warnings_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"anonymized_export_only" boolean NOT NULL DEFAULT true,
	"pdf_storage_key" text,
	"generated_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"generated_at" timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT "uq_migration_revenue_audit_bundle" UNIQUE ("organization_id", "bundle_id")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_migration_revenue_audit_org_bundle"
	ON "public"."migration_revenue_audit_reports" ("organization_id", "bundle_id");--> statement-breakpoint

-- 8. Mandatory Tenant Isolation (ENABLE + FORCE RLS + Regex-UUID + dente_rls_tester)
DO $$
DECLARE
	tbl text;
	g1_m7_tables text[] := ARRAY[
		'clinic_mobile_apps',
		'push_subscriptions',
		'migration_source_merges',
		'migration_media_backfill_jobs',
		'migration_revenue_audit_reports'
	];
BEGIN
	FOREACH tbl IN ARRAY g1_m7_tables LOOP
		EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
		EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation" ON "public".%I', tbl);
		EXECUTE format(
			'CREATE POLICY "tenant_isolation" ON "public".%I USING (NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' AND organization_id = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid) WITH CHECK (NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' AND organization_id = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid)',
			tbl
		);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public".%I TO dente_rls_tester', tbl);
		END IF;
	END LOOP;
END $$;
