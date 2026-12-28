-- 0362_drop_duplicate_fks_and_sync_autovacuum.sql
-- DDL 0362 (PG18 Duplicate FK Cleanup & sync_tombstones Autovacuum Tuning):
--   1. Drop 2 legacy duplicate FK constraints verified bitwise-identical in PG18 `pg_constraint`
--      (matching conrelid, confrelid, conkey, confkey, confdeltype, confupdtype, confmatchtype,
--      condeferrable, condeferred, convalidated; zero external `pg_depend` callers, zero code/test refs):
--      - `patient_invoices_treatment_plan_id_fkey` (keeps Drizzle canonical
--        `patient_invoices_treatment_plan_id_treatment_plans_id_fk`)
--      - `family_groups_organization_id_fk` (keeps Drizzle canonical
--        `family_groups_organization_id_organizations_id_fk`)
--   2. Set per-table autovacuum thresholds on `public.sync_tombstones` (891 684 live / 105 627 dead,
--      autovacuum_count=0 under default 0.2 scale factor):
--      - autovacuum_vacuum_scale_factor = 0.02 (~17.9k dead tuples)
--      - autovacuum_analyze_scale_factor = 0.01 (~8.9k changed tuples)
--
-- Note: `REINDEX TABLE CONCURRENTLY` (4 bloated tables) and `VACUUM (ANALYZE) public.sync_tombstones`
-- are intentionally NOT inside this migration because `apps/api/src/db/migrate.ts` executes
-- transactional migrations inside `BEGIN ... COMMIT` (PG18 SQLSTATE 25001 otherwise).
-- 100% idempotent for repeated execution (`npm run db:migrate` x2).

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint c
		JOIN pg_class tc ON tc.oid = c.conrelid
		JOIN pg_namespace tn ON tn.oid = tc.relnamespace
		WHERE tn.nspname = 'public'
		  AND tc.relname = 'patient_invoices'
		  AND c.conname = 'patient_invoices_treatment_plan_id_treatment_plans_id_fk'
		  AND c.contype = 'f'
		  AND c.convalidated = true
	) THEN
		RAISE EXCEPTION 'Canonical validated FK patient_invoices_treatment_plan_id_treatment_plans_id_fk is missing on public.patient_invoices';
	END IF;
	ALTER TABLE "public"."patient_invoices"
		DROP CONSTRAINT IF EXISTS "patient_invoices_treatment_plan_id_fkey";
END $$;
--> statement-breakpoint

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint c
		JOIN pg_class tc ON tc.oid = c.conrelid
		JOIN pg_namespace tn ON tn.oid = tc.relnamespace
		WHERE tn.nspname = 'public'
		  AND tc.relname = 'family_groups'
		  AND c.conname = 'family_groups_organization_id_organizations_id_fk'
		  AND c.contype = 'f'
		  AND c.convalidated = true
	) THEN
		RAISE EXCEPTION 'Canonical validated FK family_groups_organization_id_organizations_id_fk is missing on public.family_groups';
	END IF;
	ALTER TABLE "public"."family_groups"
		DROP CONSTRAINT IF EXISTS "family_groups_organization_id_fk";
END $$;
--> statement-breakpoint

ALTER TABLE "public"."sync_tombstones" SET (
	autovacuum_vacuum_scale_factor = 0.02,
	autovacuum_analyze_scale_factor = 0.01
);
