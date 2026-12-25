-- Wave 08W-B (DDL 0355): Auth recovery tokens (FORCE RLS), forced password change,
-- owner BIP-39 recovery key hash, and clinic security_policy JSONB.
-- Idempotent for repeated execution (`npm run db:migrate` x2).

-- 1. One-time password recovery tokens (15-min TTL, SHA-256 hash only, single-use)
CREATE TABLE IF NOT EXISTS "auth_recovery_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
	"token_hash" text NOT NULL,
	"channel" text NOT NULL,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"request_ip" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_auth_recovery_tokens_channel') THEN
		ALTER TABLE "auth_recovery_tokens"
			ADD CONSTRAINT "chk_auth_recovery_tokens_channel"
			CHECK ("channel" IN ('email', 'telegram', 'admin_link', 'owner_bip39', 'local_uac'));
	END IF;
END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_auth_recovery_tokens_org_token_hash"
	ON "auth_recovery_tokens" ("organization_id", "token_hash");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_auth_recovery_tokens_org_user_created"
	ON "auth_recovery_tokens" ("organization_id", "user_id", "created_at" DESC);--> statement-breakpoint

-- 2. Forced personal password change flag on users
ALTER TABLE "users"
	ADD COLUMN IF NOT EXISTS "must_change_password" boolean NOT NULL DEFAULT false;--> statement-breakpoint

-- 3. Owner BIP-39 recovery key hash & clinic security policy on organizations
ALTER TABLE "organizations"
	ADD COLUMN IF NOT EXISTS "owner_recovery_key_hash" text,
	ADD COLUMN IF NOT EXISTS "owner_recovery_key_generated_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "security_policy" jsonb NOT NULL DEFAULT '{"autoLockMinutes":15,"sessionTtlHours":12,"maxConcurrentDevices":5}'::jsonb;--> statement-breakpoint

-- 4. Mandatory ENABLE + FORCE ROW LEVEL SECURITY (PG18 initPlan; superuser_bypass ONLY in USING, NEVER in WITH CHECK)
DO $$
DECLARE
	tbl text := 'auth_recovery_tokens';
	pol text := 'auth_recovery_tokens_tenant_isolation';
BEGIN
	EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
	EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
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
END $$;
