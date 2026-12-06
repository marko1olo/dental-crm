-- SEC-6: Anti-Exfiltration DLP Shield (4 tables with ENABLE + FORCE ROW LEVEL SECURITY)
CREATE TABLE IF NOT EXISTS "public"."dlp_clinic_policies" (
	"organization_id" uuid PRIMARY KEY REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"enabled" boolean NOT NULL DEFAULT true,
	"auto_bypass_solo_doctor" boolean NOT NULL DEFAULT true,
	"mask_phones_in_lists" boolean NOT NULL DEFAULT true,
	"mask_exempt_roles" text[] NOT NULL DEFAULT ARRAY['owner']::text[],
	"foreign_cards_hourly_limit" integer NOT NULL DEFAULT 45 CHECK ("foreign_cards_hourly_limit" BETWEEN 10 AND 500),
	"keyset_pages_per_minute_limit" integer NOT NULL DEFAULT 8 CHECK ("keyset_pages_per_minute_limit" BETWEEN 3 AND 60),
	"require_owner_stepup_for_export" boolean NOT NULL DEFAULT true,
	"watermark_pdf_exports" boolean NOT NULL DEFAULT true,
	"notify_owner_telegram" boolean NOT NULL DEFAULT true,
	"updated_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."dlp_phone_reveal_logs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"actor_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"reason" text NOT NULL CHECK ("reason" IN ('callback', 'whatsapp', 'reception', 'emergency', 'click_to_call')),
	"was_in_actor_schedule" boolean NOT NULL DEFAULT false,
	"ip_address" text,
	"revealed_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dlp_phone_reveal_org_actor_time"
	ON "public"."dlp_phone_reveal_logs" ("organization_id", "actor_user_id", "revealed_at" DESC);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."dlp_exfiltration_incidents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"actor_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
	"trigger_kind" text NOT NULL CHECK ("trigger_kind" IN ('foreign_cards_hourly_spike', 'keyset_scrape_burst', 'phone_reveal_spike', 'unauthorized_export_attempt')),
	"observed_count" integer NOT NULL,
	"threshold_value" integer NOT NULL,
	"sample_patient_ids" uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
	"soft_blocked_until" timestamptz,
	"status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'acknowledged_benign', 'confirmed_leak', 'resolved')),
	"resolved_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"resolution_note" text,
	"ip_address" text,
	"user_agent" text,
	"detected_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dlp_incidents_org_status"
	ON "public"."dlp_exfiltration_incidents" ("organization_id", "status", "detected_at" DESC);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."dlp_export_approvals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"owner_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
	"export_scope" text NOT NULL CHECK ("export_scope" IN ('patients_csv', 'patients_xlsx', 'patients_pdf', 'finance_registry', 'full_backup_manual')),
	"verification_method" text NOT NULL CHECK ("verification_method" IN ('password_reauth', 'telegram_otp', 'totp')),
	"approval_token_hash" text NOT NULL UNIQUE,
	"expires_at" timestamptz NOT NULL,
	"consumed_at" timestamptz,
	"rows_exported" integer,
	"export_sha256" text,
	"created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dlp_export_approvals_org_created"
	ON "public"."dlp_export_approvals" ("organization_id", "created_at" DESC);--> statement-breakpoint

ALTER TABLE "public"."dlp_clinic_policies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."dlp_clinic_policies" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."dlp_clinic_policies";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."dlp_clinic_policies"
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

ALTER TABLE "public"."dlp_phone_reveal_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."dlp_phone_reveal_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."dlp_phone_reveal_logs";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."dlp_phone_reveal_logs"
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

ALTER TABLE "public"."dlp_exfiltration_incidents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."dlp_exfiltration_incidents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."dlp_exfiltration_incidents";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."dlp_exfiltration_incidents"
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

ALTER TABLE "public"."dlp_export_approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."dlp_export_approvals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."dlp_export_approvals";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."dlp_export_approvals"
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
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."dlp_clinic_policies" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."dlp_phone_reveal_logs" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."dlp_exfiltration_incidents" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."dlp_export_approvals" TO dente_rls_tester;
	END IF;
END $$;
