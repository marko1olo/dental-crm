-- Migration 0310: S1-DDL + S1-B Staff Sessions Revocation, KeyRing Support, Settings V2 Cascade, Encrypted Secrets Vault, Workstations, Settings Audit, Onboarding Progress, Training Sandbox
-- PostgreSQL 18 / Drizzle ORM

-- ============================================================================
-- 1. ЖУРНАЛ АКТИВНЫХ И ОТОЗВАННЫХ СЕССИЙ ПЕРСОНАЛА (S1-B)
-- ============================================================================
CREATE TABLE IF NOT EXISTS "staff_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"session_key" text NOT NULL,
	"token_hash" text NOT NULL,
	"key_id" text,
	"device_label" text,
	"ip_address" text,
	"user_agent" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_staff_sessions_org_token_hash" UNIQUE ("organization_id", "token_hash")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_staff_sessions_org_user_active"
	ON "staff_sessions" ("organization_id", "user_id", "revoked_at", "expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_staff_sessions_org_session_key"
	ON "staff_sessions" ("organization_id", "session_key");--> statement-breakpoint

ALTER TABLE "staff_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "staff_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "staff_sessions";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "staff_sessions"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ============================================================================
-- 2. ЕДИНОЕ 4-УРОВНЕВОЕ ХРАНИЛИЩЕ НАСТРОЕК (Org -> Branch -> Workstation -> User)
-- ============================================================================
CREATE TABLE IF NOT EXISTS "clinic_settings_v2" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"scope_type" text NOT NULL CHECK ("scope_type" IN ('org', 'branch', 'workstation', 'user')),
	"scope_id" uuid NOT NULL,
	"setting_key" text NOT NULL,
	"value_json" jsonb NOT NULL,
	"value_version" integer NOT NULL DEFAULT 1,
	"updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_clinic_settings_v2_scope_key"
		UNIQUE ("organization_id", "scope_type", "scope_id", "setting_key")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinic_settings_v2_org_scope"
	ON "clinic_settings_v2" ("organization_id", "scope_type", "scope_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clinic_settings_v2_org_key"
	ON "clinic_settings_v2" ("organization_id", "setting_key");--> statement-breakpoint

ALTER TABLE "clinic_settings_v2" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "clinic_settings_v2" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "clinic_settings_v2";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "clinic_settings_v2"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ============================================================================
-- 3. ШИФРОВАННЫЙ СЕЙФ СЕКРЕТОВ КЛИНИКИ (AES-256-GCM + KeyRing kid + AAD)
-- ============================================================================
CREATE TABLE IF NOT EXISTS "clinic_encrypted_secrets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"scope_type" text NOT NULL CHECK ("scope_type" IN ('org', 'branch', 'workstation', 'user')),
	"scope_id" uuid NOT NULL,
	"secret_key" text NOT NULL,
	"provider_group" text NOT NULL,
	"encrypted_payload" text NOT NULL,
	"encryption_kid" text NOT NULL,
	"masked_hint" text NOT NULL,
	"last_verified_at" timestamp with time zone,
	"last_verify_ok" boolean,
	"last_verify_message" text,
	"updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_clinic_encrypted_secrets_scope_key"
		UNIQUE ("organization_id", "scope_type", "scope_id", "secret_key")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinic_encrypted_secrets_org_group"
	ON "clinic_encrypted_secrets" ("organization_id", "provider_group");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clinic_encrypted_secrets_kid"
	ON "clinic_encrypted_secrets" ("encryption_kid");--> statement-breakpoint

ALTER TABLE "clinic_encrypted_secrets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "clinic_encrypted_secrets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "clinic_encrypted_secrets";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "clinic_encrypted_secrets"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ============================================================================
-- 4. ПАСПОРТА КОНКРЕТНЫХ ПК / КАБИНЕТОВ / ПЛАНШЕТОВ (Scope: workstation)
-- ============================================================================
CREATE TABLE IF NOT EXISTS "workstation_profiles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
	"chair_id" uuid REFERENCES "chairs"("id") ON DELETE SET NULL,
	"device_fingerprint" text NOT NULL,
	"display_name" text NOT NULL,
	"platform" text NOT NULL CHECK ("platform" IN ('electron_win', 'electron_mac', 'electron_linux', 'web_desktop', 'android_apk', 'ios_web')),
	"node_role" text NOT NULL DEFAULT 'client_workstation'
		CHECK ("node_role" IN ('server_host', 'client_workstation', 'kiosk', 'lounge_display', 'second_monitor')),
	"hardware_tier" text NOT NULL DEFAULT 'balanced'
		CHECK ("hardware_tier" IN ('potato', 'low', 'balanced', 'ultra')),
	"low_spec_override" text NOT NULL DEFAULT 'auto'
		CHECK ("low_spec_override" IN ('auto', 'force_low_spec', 'force_full')),
	"peripherals_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"local_bridges_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"lan_ip" text,
	"app_version" text,
	"is_active" boolean NOT NULL DEFAULT true,
	"last_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_workstation_org_fingerprint" UNIQUE ("organization_id", "device_fingerprint")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_workstation_profiles_org_clinic"
	ON "workstation_profiles" ("organization_id", "clinic_id");--> statement-breakpoint

ALTER TABLE "workstation_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workstation_profiles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "workstation_profiles";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "workstation_profiles"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ============================================================================
-- 5. ВЕРСИОННЫЙ ЖУРНАЛ ИЗМЕНЕНИЙ НАСТРОЕК С ОТКАТОМ
-- ============================================================================
CREATE TABLE IF NOT EXISTS "settings_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"batch_id" uuid NOT NULL,
	"scope_type" text NOT NULL CHECK ("scope_type" IN ('org', 'branch', 'workstation', 'user')),
	"scope_id" uuid NOT NULL,
	"setting_key" text NOT NULL,
	"is_secret" boolean NOT NULL DEFAULT false,
	"old_value_json" jsonb,
	"new_value_json" jsonb,
	"change_source" text NOT NULL CHECK ("change_source" IN ('ui', 'onboarding', 'ai_copilot', 'json_import', 'branch_clone', 'rollback', 'api')),
	"actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"actor_display_name" text,
	"reason" text,
	"reverted_at" timestamp with time zone,
	"reverted_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"revert_batch_id" uuid,
	"created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_settings_audit_log_org_time"
	ON "settings_audit_log" ("organization_id", "created_at" DESC, "id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_settings_audit_log_org_key"
	ON "settings_audit_log" ("organization_id", "setting_key", "created_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_settings_audit_log_batch"
	ON "settings_audit_log" ("organization_id", "batch_id");--> statement-breakpoint

ALTER TABLE "settings_audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "settings_audit_log" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "settings_audit_log";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "settings_audit_log"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ============================================================================
-- 6. ПЕРСОНАЛЬНЫЙ ПРОГРЕСС ОНБОРДИНГА СОТРУДНИКА (12 РОЛЕЙ + УЧЕБНАЯ КАРТОЧКА)
-- ============================================================================
CREATE TABLE IF NOT EXISTS "user_onboarding_progress" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"role_track_id" text NOT NULL,
	"status" text NOT NULL DEFAULT 'not_started'
		CHECK ("status" IN ('not_started', 'in_progress', 'completed', 'dismissed')),
	"completed_steps_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"checklist_dismissed_keys" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"training_sandbox_patient_id" uuid REFERENCES "patients"("id") ON DELETE SET NULL,
	"training_sandbox_expires_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_user_onboarding_org_user" UNIQUE ("organization_id", "user_id")
);--> statement-breakpoint

ALTER TABLE "user_onboarding_progress" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_onboarding_progress" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "user_onboarding_progress";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "user_onboarding_progress"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ============================================================================
-- 7. ТОЧЕЧНЫЕ РАСШИРЕНИЯ СУЩЕСТВУЮЩИХ ТАБЛИЦ
-- ============================================================================
ALTER TABLE "clinics"
	ADD COLUMN IF NOT EXISTS "kpp" text,
	ADD COLUMN IF NOT EXISTS "medical_license_annex" text,
	ADD COLUMN IF NOT EXISTS "brand_logo_url" text,
	ADD COLUMN IF NOT EXISTS "stamp_image_url" text,
	ADD COLUMN IF NOT EXISTS "signature_image_url" text,
	ADD COLUMN IF NOT EXISTS "portal_accent_hex" text,
	ADD COLUMN IF NOT EXISTS "working_hours_json" jsonb;--> statement-breakpoint

ALTER TABLE "clinic_hardware_devices"
	ADD COLUMN IF NOT EXISTS "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "workstation_id" uuid REFERENCES "workstation_profiles"("id") ON DELETE CASCADE,
	ADD COLUMN IF NOT EXISTS "chair_id" uuid REFERENCES "chairs"("id") ON DELETE SET NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_hardware_devices_workstation"
	ON "clinic_hardware_devices" ("organization_id", "workstation_id");--> statement-breakpoint

ALTER TABLE "users"
	ADD COLUMN IF NOT EXISTS "permission_overrides_json" jsonb NOT NULL DEFAULT '{"allow":[],"deny":[]}'::jsonb,
	ADD COLUMN IF NOT EXISTS "is_medical_worker" boolean NOT NULL DEFAULT true;--> statement-breakpoint

ALTER TABLE "patients" ADD COLUMN IF NOT EXISTS "is_training_sandbox" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "is_training_sandbox" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN IF NOT EXISTS "is_training_sandbox" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "patient_invoices" ADD COLUMN IF NOT EXISTS "is_training_sandbox" boolean NOT NULL DEFAULT false;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_patients_training_sandbox"
	ON "patients" ("organization_id") WHERE is_training_sandbox = true;
