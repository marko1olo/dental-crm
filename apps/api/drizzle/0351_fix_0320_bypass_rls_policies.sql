-- Forward RLS fix for 4 tables created in 0320_v3_b3b_implants_ortho_zozpp_and_legacy_advance.sql.
--
-- Migration 0320 defined tenant_isolation using the dead non-canonical GUC
-- app.bypass_rls = 'true' in BOTH USING and WITH CHECK, and compared
-- organization_id::text against raw current_setting('app.current_tenant', true).
--
-- This violates the S11-03 / DATABASE.md invariant:
--   - USING keeps canonical app.superuser_bypass = 'on' for cross-tenant
--     read/DR backup jobs (withCrossTenantInfra).
--   - WITH CHECK has NO bypass escape (tenant-only organization_id check).
--   - Both clauses compare organization_id (uuid) against
--     COALESCE(NULLIF(current_setting('app.current_organization_id', true), ''),
--              NULLIF(current_setting('app.current_tenant', true), ''))::uuid.
--
-- Idempotent and guarded by to_regclass so it is safe on full and partial schemas.
-- Affected tables (all 4 non-canonical app.bypass_rls policies in public schema):
--   - patient_implant_passports
--   - implant_osseointegration_checkpoints
--   - ortho_treatment_courses
--   - ortho_course_milestones

DO $$
BEGIN
	IF to_regclass('public.patient_implant_passports') IS NOT NULL THEN
		ALTER TABLE "public"."patient_implant_passports" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."patient_implant_passports" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."patient_implant_passports";
		CREATE POLICY "tenant_isolation" ON "public"."patient_implant_passports"
			AS PERMISSIVE
			FOR ALL
			TO PUBLIC
			USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;

	IF to_regclass('public.implant_osseointegration_checkpoints') IS NOT NULL THEN
		ALTER TABLE "public"."implant_osseointegration_checkpoints" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."implant_osseointegration_checkpoints" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."implant_osseointegration_checkpoints";
		CREATE POLICY "tenant_isolation" ON "public"."implant_osseointegration_checkpoints"
			AS PERMISSIVE
			FOR ALL
			TO PUBLIC
			USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;

	IF to_regclass('public.ortho_treatment_courses') IS NOT NULL THEN
		ALTER TABLE "public"."ortho_treatment_courses" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."ortho_treatment_courses" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."ortho_treatment_courses";
		CREATE POLICY "tenant_isolation" ON "public"."ortho_treatment_courses"
			AS PERMISSIVE
			FOR ALL
			TO PUBLIC
			USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;

	IF to_regclass('public.ortho_course_milestones') IS NOT NULL THEN
		ALTER TABLE "public"."ortho_course_milestones" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."ortho_course_milestones" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."ortho_course_milestones";
		CREATE POLICY "tenant_isolation" ON "public"."ortho_course_milestones"
			AS PERMISSIVE
			FOR ALL
			TO PUBLIC
			USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;
END
$$;
