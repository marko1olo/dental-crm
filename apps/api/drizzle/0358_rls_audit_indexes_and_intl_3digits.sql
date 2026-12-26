-- 0358_rls_audit_indexes_and_intl_3digits.sql
-- DDL 0358 (PG18 Security, Audit Slow-Query Index, Drizzle/PG18 Index Parity, Global ISO & 3-Digit Currencies):
--   1. P1 Global Intl & 3-digit currencies (KWD/BHD/OMR):
--      - `organizations`: widen `chk_organizations_minor_unit_digits` and `chk_organizations_display_fraction_digits`
--        from ARRAY[0, 2] to ARRAY[0, 2, 3].
--      - `country_fiscal_codes`: loosen `chk_country_fiscal_codes_country` from 6 CIS codes to `^[A-Z]{2}$`.
--   2. P1 Remove DDL brand defaults from `patient_implant_installations`:
--      - `ALTER COLUMN implant_brand DROP DEFAULT` (removes 'osstem', keeps NOT NULL)
--      - `ALTER COLUMN connection_type DROP DEFAULT` (removes 'internal_hex', stays nullable)
--   3. P0 Security: Enable ENABLE + FORCE ROW LEVEL SECURITY on `money_check_violations_0348`
--      with canonical PG18 initPlan policy `money_check_violations_0348_tenant_isolation`
--      (USING permits app.superuser_bypass = 'on' for admin/DR reads; WITH CHECK is strictly tenant-only;
--      supports both app.current_organization_id and app.current_tenant with UUID guard to prevent 22P02).
--      Preserves all existing rows (zero DELETE). Also materializes missing Drizzle indexes on
--      (organization_id) and (constraint_name).
--   4. P1 Drizzle/PG18 index parity (`smoke-schema.ts`):
--      - `clinical_knowledge_embeddings`: `clinical_knowledge_embeddings_org_idx`, `clinical_knowledge_embeddings_org_category_idx`
--        (NOTE: `embedding` column stays `jsonb` — `pgvector` extension is not installed on Windows PG18 binary.)
--      - `bi_analytics_snapshots`: `bi_analytics_snapshots_organization_id_idx`, `bi_analytics_snapshots_snapshot_date_idx`
--   5. P1 Slow Query (`clinical_audit_logs` relkind='p', ~888k rows across partitions):
--      Add composite index `idx_clinical_audit_org_entity_created_desc` on
--      (organization_id, entity_id, created_at DESC) — PG18 propagates to all existing & future partitions.
--      Ordered LAST to avoid lock-order inversion (40P01) against concurrent requests reading `organizations`
--      before inserting into `clinical_audit_logs`.
--
-- Idempotent for repeated execution (`npm run db:migrate` x2).

-- 1. P1 Global ISO country codes on country_fiscal_codes + 3-digit currency support (KWD/BHD/OMR) on organizations
ALTER TABLE "public"."organizations"
	DROP CONSTRAINT IF EXISTS "chk_organizations_minor_unit_digits";
--> statement-breakpoint

ALTER TABLE "public"."organizations"
	ADD CONSTRAINT "chk_organizations_minor_unit_digits"
	CHECK ("minor_unit_digits" = ANY (ARRAY[0, 2, 3]));
--> statement-breakpoint

ALTER TABLE "public"."organizations"
	DROP CONSTRAINT IF EXISTS "chk_organizations_display_fraction_digits";
--> statement-breakpoint

ALTER TABLE "public"."organizations"
	ADD CONSTRAINT "chk_organizations_display_fraction_digits"
	CHECK ("display_fraction_digits" = ANY (ARRAY[0, 2, 3]));
--> statement-breakpoint

ALTER TABLE "public"."country_fiscal_codes"
	DROP CONSTRAINT IF EXISTS "chk_country_fiscal_codes_country";
--> statement-breakpoint

ALTER TABLE "public"."country_fiscal_codes"
	ADD CONSTRAINT "chk_country_fiscal_codes_country"
	CHECK (("country_code")::text ~ '^[A-Z]{2}$');
--> statement-breakpoint

-- 2. P1 Remove hardcoded implant brand/connection defaults on patient_implant_installations
ALTER TABLE "public"."patient_implant_installations"
	ALTER COLUMN "implant_brand" DROP DEFAULT;
--> statement-breakpoint

ALTER TABLE "public"."patient_implant_installations"
	ALTER COLUMN "connection_type" DROP DEFAULT;
--> statement-breakpoint

-- 3. P0 Security: FORCE RLS + initPlan policy + Drizzle indexes on money_check_violations_0348
DO $$
BEGIN
	IF to_regclass('public.money_check_violations_0348') IS NOT NULL THEN
		ALTER TABLE "public"."money_check_violations_0348" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."money_check_violations_0348" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."money_check_violations_0348";
		DROP POLICY IF EXISTS "money_check_violations_0348_tenant_isolation" ON "public"."money_check_violations_0348";
		CREATE POLICY "money_check_violations_0348_tenant_isolation"
			ON "public"."money_check_violations_0348"
			AS PERMISSIVE
			FOR ALL
			TO PUBLIC
			USING (
				(SELECT current_setting('app.superuser_bypass', true)) = 'on'
				OR "organization_id" = (
					SELECT COALESCE(
						CASE
							WHEN NULLIF(current_setting('app.current_organization_id', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
							THEN current_setting('app.current_organization_id', true)::uuid
							ELSE NULL
						END,
						CASE
							WHEN NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
							THEN current_setting('app.current_tenant', true)::uuid
							ELSE NULL
						END
					)
				)
			)
			WITH CHECK (
				"organization_id" = (
					SELECT COALESCE(
						CASE
							WHEN NULLIF(current_setting('app.current_organization_id', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
							THEN current_setting('app.current_organization_id', true)::uuid
							ELSE NULL
						END,
						CASE
							WHEN NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
							THEN current_setting('app.current_tenant', true)::uuid
							ELSE NULL
						END
					)
				)
			);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."money_check_violations_0348" TO dente_rls_tester';
		END IF;
	END IF;
END $$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "money_check_violations_0348_org_idx"
	ON "public"."money_check_violations_0348" ("organization_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "money_check_violations_0348_constraint_idx"
	ON "public"."money_check_violations_0348" ("constraint_name");
--> statement-breakpoint

ANALYZE "public"."money_check_violations_0348";
--> statement-breakpoint

-- 4. P1 Drizzle/PG18 index parity on clinical_knowledge_embeddings and bi_analytics_snapshots
CREATE INDEX IF NOT EXISTS "clinical_knowledge_embeddings_org_idx"
	ON "public"."clinical_knowledge_embeddings" ("organization_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "clinical_knowledge_embeddings_org_category_idx"
	ON "public"."clinical_knowledge_embeddings" ("organization_id", "category");
--> statement-breakpoint

ANALYZE "public"."clinical_knowledge_embeddings";
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "bi_analytics_snapshots_organization_id_idx"
	ON "public"."bi_analytics_snapshots" ("organization_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "bi_analytics_snapshots_snapshot_date_idx"
	ON "public"."bi_analytics_snapshots" ("snapshot_date");
--> statement-breakpoint

ANALYZE "public"."bi_analytics_snapshots";
--> statement-breakpoint

-- 5. P1 Slow Query fix: composite index on partitioned clinical_audit_logs (propagates to all child partitions)
CREATE INDEX IF NOT EXISTS "idx_clinical_audit_org_entity_created_desc"
	ON "public"."clinical_audit_logs" ("organization_id", "entity_id", "created_at" DESC);
--> statement-breakpoint

ANALYZE "public"."clinical_audit_logs";
