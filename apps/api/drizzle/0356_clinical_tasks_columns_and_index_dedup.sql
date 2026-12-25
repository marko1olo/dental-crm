-- 0356_clinical_tasks_columns_and_index_dedup.sql
-- Align live PG18 `clinical_tasks` table with `0000_canonical_baseline.sql` and Drizzle schema:
--   1. Add missing `completed_at` (timestamptz) and `updated_at` (timestamptz NOT NULL DEFAULT now())
--      so `tx.select().from(clinicalTasks)` never fails with SQLSTATE 42703.
--   2. Backfill `completed_at = created_at` for existing `status = 'completed'` rows with NULL `completed_at`
--      (tenant-scoped loop so it also works under NOSUPERUSER NOBYPASSRLS table owners with FORCE RLS).
--   3. Drop 2 exact duplicate single-column btree indexes verified against pg_indexes:
--        - `idx_clinical_tasks_assigned_doctor` (duplicates `clinical_tasks_assigned_doctor_id_idx`)
--        - `idx_clinical_tasks_treatment_plan` (duplicates `clinical_tasks_treatment_plan_id_idx`)
--   4. Refresh planner stats via ANALYZE.
--
-- Idempotent for repeated execution (`npm run db:migrate` x2).
-- FORCE ROW LEVEL SECURITY and `tenant_isolation` policy remain untouched.

ALTER TABLE "public"."clinical_tasks"
	ADD COLUMN IF NOT EXISTS "completed_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "public"."clinical_tasks"
	ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone NOT NULL DEFAULT now();
--> statement-breakpoint

DO $$
DECLARE
	v_prev_bypass text := current_setting('app.superuser_bypass', true);
	v_prev_tenant text := current_setting('app.current_tenant', true);
	v_org uuid;
BEGIN
	PERFORM set_config('app.superuser_bypass', 'on', true);
	FOR v_org IN
		SELECT DISTINCT "organization_id"
		FROM "public"."clinical_tasks"
		WHERE "status" = 'completed'::clinical_task_status
		  AND "completed_at" IS NULL
	LOOP
		PERFORM set_config('app.current_tenant', v_org::text, true);
		UPDATE "public"."clinical_tasks"
		SET "completed_at" = "created_at"
		WHERE "organization_id" = v_org
		  AND "status" = 'completed'::clinical_task_status
		  AND "completed_at" IS NULL;
	END LOOP;
	PERFORM set_config('app.superuser_bypass', COALESCE(v_prev_bypass, ''), true);
	PERFORM set_config('app.current_tenant', COALESCE(v_prev_tenant, ''), true);
END $$;
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_clinical_tasks_assigned_doctor";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_clinical_tasks_treatment_plan";
--> statement-breakpoint

ANALYZE "public"."clinical_tasks";
