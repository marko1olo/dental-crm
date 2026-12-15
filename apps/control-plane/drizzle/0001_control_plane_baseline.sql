-- ============================================================================
-- DENTE CRM — Zero-PHI Control Plane Baseline Schema (PostgreSQL 18)
-- Database: dente_control_plane (physically isolated from clinical PG18!)
-- NEVER place these tables inside apps/api/drizzle/!
--
-- Invariants:
--   1. Zero-PHI: strictly B2B legal-entity/IP billing, licensing, fleet & app
--      registry records. Zero patient names, phones, diagnoses, or EMR data.
--   2. Native PG18 UUIDv7 primary keys: DEFAULT uuidv7().
--   3. Exact BIGINT kopecks for all monetary amounts (no float / numeric drift).
--   4. Strictly ON DELETE RESTRICT on every financial, legal DPA & fleet FK.
-- ============================================================================

CREATE TABLE IF NOT EXISTS "control_plane_tenants" (
	"tenant_id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"clinic_slug" text UNIQUE,
	"android_package_id" text UNIQUE,
	"deployment_mode" text NOT NULL DEFAULT 'cloud_saas' CHECK ("deployment_mode" IN ('cloud_saas', 'desktop_relay', 'air_gapped')),
	"tunnel_public_key_ed25519" text,
	"relay_cell_id" text NOT NULL DEFAULT 'ru-msk-1',
	"apk_download_url" text,
	"apk_sha256" text,
	"cached_public_manifest_json" jsonb,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "control_plane_plans" (
	"plan_code" text PRIMARY KEY CHECK ("plan_code" IN ('solo', 'clinic', 'network')),
	"display_name" text NOT NULL,
	"monthly_base_kopecks" bigint NOT NULL CHECK ("monthly_base_kopecks" >= 0),
	"included_chairs" integer NOT NULL CHECK ("included_chairs" >= 1),
	"extra_chair_monthly_kopecks" bigint NOT NULL CHECK ("extra_chair_monthly_kopecks" >= 0),
	"monthly_ai_token_quota" bigint NOT NULL CHECK ("monthly_ai_token_quota" >= 0),
	"features_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now()
);

INSERT INTO "control_plane_plans" (
	"plan_code",
	"display_name",
	"monthly_base_kopecks",
	"included_chairs",
	"extra_chair_monthly_kopecks",
	"monthly_ai_token_quota",
	"features_json"
) VALUES
	('solo', 'DENTE Solo', 290000, 3, 100000, 1000000, '["ai_cloud"]'::jsonb),
	('clinic', 'DENTE Clinic', 790000, 5, 150000, 5000000, '["ai_cloud", "revenue_autopilot", "whitelabel_pwa"]'::jsonb),
	('network', 'DENTE Network', 1990000, 12, 120000, 25000000, '["ai_cloud", "revenue_autopilot", "multi_branch", "whitelabel_pwa"]'::jsonb)
ON CONFLICT ("plan_code") DO NOTHING;

CREATE TABLE IF NOT EXISTS "fleet_nodes_global" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"tenant_id" uuid NOT NULL REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
	"node_fingerprint" text NOT NULL,
	"app_version" text NOT NULL,
	"pg_version" text,
	"ram_tier" text CHECK ("ram_tier" IN ('potato', 'standard', 'pro')),
	"last_dr_drill_status" text,
	"last_heartbeat_at" timestamptz NOT NULL DEFAULT now(),
	UNIQUE ("tenant_id", "node_fingerprint")
);

CREATE TABLE IF NOT EXISTS "clinic_mobile_apps_global" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"tenant_id" uuid NOT NULL REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
	"clinic_slug" text NOT NULL UNIQUE,
	"android_package_id" text NOT NULL UNIQUE,
	"app_display_name" text NOT NULL,
	"apk_version_code" integer NOT NULL DEFAULT 1 CHECK ("apk_version_code" >= 1),
	"apk_download_url" text,
	"apk_sha256" text,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "b2b_clinic_referrals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"partner_code" text NOT NULL UNIQUE,
	"partner_name" text NOT NULL,
	"partner_inn" text NOT NULL,
	"partner_access_token_hash" text NOT NULL,
	"commission_bps" integer NOT NULL DEFAULT 2000 CHECK ("commission_bps" BETWEEN 100 AND 5000),
	"total_accrued_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("total_accrued_kopecks" >= 0),
	"total_paid_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("total_paid_kopecks" >= 0),
	"referred_tenants_count" integer NOT NULL DEFAULT 0 CHECK ("referred_tenants_count" >= 0),
	"created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS "control_plane_invoice_seq" START WITH 1001 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS "website_checkout_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"tenant_id" uuid NOT NULL REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
	"clinic_name" text NOT NULL,
	"inn" text NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text NOT NULL,
	"plan_code" text NOT NULL REFERENCES "control_plane_plans"("plan_code") ON DELETE RESTRICT,
	"chairs_count" integer NOT NULL CHECK ("chairs_count" >= 1),
	"months" integer NOT NULL CHECK ("months" >= 1),
	"payment_method" text NOT NULL CHECK ("payment_method" IN ('sbp', 'yookassa', 'invoice_inn', 'trade_in')),
	"gross_amount_kopecks" bigint NOT NULL CHECK ("gross_amount_kopecks" >= 0),
	"trade_in_discount_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("trade_in_discount_kopecks" >= 0),
	"net_amount_kopecks" bigint NOT NULL CHECK ("net_amount_kopecks" >= 0),
	"partner_reward_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("partner_reward_kopecks" >= 0),
	"referral_code" text REFERENCES "b2b_clinic_referrals"("partner_code") ON DELETE RESTRICT,
	"order_access_token_hash" text NOT NULL,
	"invoice_number" text UNIQUE,
	"status" text NOT NULL CHECK ("status" IN ('pending_payment', 'paid', 'failed', 'refunded')),
	"payment_url" text,
	"license_token" text,
	"idempotency_key" uuid UNIQUE,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"paid_at" timestamptz
);

CREATE TABLE IF NOT EXISTS "control_plane_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"tenant_id" uuid NOT NULL UNIQUE REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
	"plan_code" text NOT NULL REFERENCES "control_plane_plans"("plan_code") ON DELETE RESTRICT,
	"latest_order_id" uuid NOT NULL REFERENCES "website_checkout_orders"("id") ON DELETE RESTRICT,
	"chairs_limit" integer NOT NULL CHECK ("chairs_limit" >= 1),
	"status" text NOT NULL CHECK ("status" IN ('active', 'grace', 'expired', 'suspended')),
	"starts_at" timestamptz NOT NULL,
	"expires_at" timestamptz NOT NULL,
	"grace_until" timestamptz NOT NULL,
	"monthly_ai_token_quota" bigint NOT NULL CHECK ("monthly_ai_token_quota" >= 0),
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "license_tokens_v2" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"tenant_id" uuid NOT NULL REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
	"order_id" uuid NOT NULL REFERENCES "website_checkout_orders"("id") ON DELETE RESTRICT,
	"kid" text NOT NULL,
	"schema_version" integer NOT NULL DEFAULT 2 CHECK ("schema_version" = 2),
	"token_sha256" text NOT NULL UNIQUE,
	"token_raw" text NOT NULL,
	"issued_at" timestamptz NOT NULL,
	"expires_at" timestamptz NOT NULL,
	"grace_until" timestamptz NOT NULL,
	"monthly_ai_token_quota" bigint NOT NULL CHECK ("monthly_ai_token_quota" >= 0),
	"features_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"revoked_at" timestamptz,
	"created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "legal_dpa_acceptances" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"tenant_id" uuid NOT NULL REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
	"order_id" uuid NOT NULL REFERENCES "website_checkout_orders"("id") ON DELETE RESTRICT,
	"inn" text NOT NULL,
	"dpa_version" text NOT NULL,
	"dpa_text_sha256" text NOT NULL,
	"legal_basis" text NOT NULL DEFAULT '152-ФЗ ч. 3 ст. 6',
	"accepted_by_email" text NOT NULL,
	"ip_hash" text NOT NULL,
	"accepted_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "trade_in_credits" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"order_id" uuid NOT NULL REFERENCES "website_checkout_orders"("id") ON DELETE RESTRICT,
	"tenant_id" uuid NOT NULL REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
	"source_crm" text NOT NULL,
	"proof_ref" text NOT NULL,
	"discount_kopecks" bigint NOT NULL CHECK ("discount_kopecks" >= 0),
	"status" text NOT NULL CHECK ("status" IN ('applied', 'verified', 'rejected')),
	"created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "partner_payouts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"partner_code" text NOT NULL REFERENCES "b2b_clinic_referrals"("partner_code") ON DELETE RESTRICT,
	"amount_kopecks" bigint NOT NULL CHECK ("amount_kopecks" > 0),
	"bank_bik" text NOT NULL,
	"account_masked" text NOT NULL,
	"status" text NOT NULL CHECK ("status" IN ('requested', 'paid', 'rejected')),
	"idempotency_key" uuid UNIQUE,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"paid_at" timestamptz
);

CREATE INDEX IF NOT EXISTS "idx_cp_orders_tenant_id" ON "website_checkout_orders" ("tenant_id");
CREATE INDEX IF NOT EXISTS "idx_cp_orders_referral_code" ON "website_checkout_orders" ("referral_code");
CREATE INDEX IF NOT EXISTS "idx_cp_dpa_order_id" ON "legal_dpa_acceptances" ("order_id");
CREATE INDEX IF NOT EXISTS "idx_cp_trade_in_order_id" ON "trade_in_credits" ("order_id");
CREATE INDEX IF NOT EXISTS "idx_cp_payouts_partner_code" ON "partner_payouts" ("partner_code");
CREATE INDEX IF NOT EXISTS "idx_cp_license_v2_tenant_id" ON "license_tokens_v2" ("tenant_id");
CREATE INDEX IF NOT EXISTS "idx_cp_fleet_nodes_tenant_id" ON "fleet_nodes_global" ("tenant_id");
