-- Forward RLS fix: convert idempotency_keys_tenant_isolation from AS RESTRICTIVE
-- to AS PERMISSIVE.
--
-- PostgreSQL evaluates RLS policies as:
--   (OR of all PERMISSIVE policies) AND (AND of all RESTRICTIVE policies)
-- When a table has ONLY RESTRICTIVE policies and zero PERMISSIVE policies, every
-- non-superuser role without BYPASSRLS is silently denied ALL rows (SELECT returns
-- 0 rows, INSERT/UPDATE/DELETE fail with 42501 — even for the row's own tenant
-- and even under app.superuser_bypass = 'on').
--
-- This mirrors the prior fix in _archive/0214_fix_vk_rls_permissive.sql while
-- preserving the exact S11-03 invariant from 0349_s11_rls_policies_forward_fix.sql:
--   - USING keeps app.superuser_bypass = 'on' for cross-tenant purge jobs
--     (purgeExpiredIdempotencyKeysBatch via withCrossTenantInfra).
--   - WITH CHECK has NO bypass escape (tenant-only clinic_id check).
--
-- Verified against live PG18 (dental_crm): idempotency_keys was the ONLY table
-- with relrowsecurity = true and zero PERMISSIVE policies (zero-policy tables = 0).

DO $$
BEGIN
	IF to_regclass('public.idempotency_keys') IS NOT NULL THEN
		ALTER TABLE "public"."idempotency_keys" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."idempotency_keys" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "idempotency_keys_tenant_isolation" ON "public"."idempotency_keys";
		CREATE POLICY "idempotency_keys_tenant_isolation" ON "public"."idempotency_keys"
			AS PERMISSIVE
			FOR ALL
			TO PUBLIC
			USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (clinic_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
			WITH CHECK ((clinic_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));
	END IF;
END
$$;
