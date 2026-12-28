-- 0363_hot_fk_indexes_and_sync_tombstones_clinic.sql
-- DDL 0363 (PG18 Hot FK Leading B-tree Indexes):
--   1. Create 13 missing leading B-tree indexes across 9 hot tables verified live against
--      `pg_constraint` + `pg_index` (using 0-based-safe `ARRAY(SELECT unnest(i.indkey::int2[]))`),
--      with zero duplication of existing indexes:
--        - proactive_clinical_alerts(patient_id), (acknowledged_by_user_id)
--        - staff_sessions(user_id)
--        - autopilot_sequences(organization_id, patient_id), (patient_id), (clinic_id)
--        - appointments(attributed_user_id)
--        - cash_operations(clinic_id), (reason_id)
--        - payments(clinic_id)
--        - patient_invoices(clinic_id)
--        - stock_batches(inventory_item_id)
--        - sync_tombstones(clinic_id) WHERE clinic_id IS NOT NULL (8 kB partial vs 6.06 MB
--          all-NULL non-partial across 891 684 rows; PG18 proves `=` implies IS NOT NULL)
--   2. Intentionally skipped: `patients(merged_into_patient_id)` — existing partial index
--      `patients_merged_into_idx (WHERE merged_into_patient_id IS NOT NULL)` already serves
--      `Index Only Scan` (0.039 ms, 1 buffer read, Heap Fetches: 0) on live PG18.
--   3. Refresh planner statistics with ANALYZE across all 9 touched tables.
--
-- Note: Plain `CREATE INDEX IF NOT EXISTS` (no CONCURRENTLY/VACUUM/REINDEX) because
-- `apps/api/src/db/migrate.ts` executes transactional migrations inside `BEGIN ... COMMIT`
-- (PG18 SQLSTATE 25001 otherwise). Does NOT drop/modify org `dce70000-1901-40e3-8b57-dd296fa1b8f4`.
-- 100% idempotent for repeated execution (`npm run db:migrate` x2).

CREATE INDEX IF NOT EXISTS "proactive_clinical_alerts_patient_id_idx"
	ON "public"."proactive_clinical_alerts" ("patient_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "proactive_clinical_alerts_acknowledged_by_user_id_idx"
	ON "public"."proactive_clinical_alerts" ("acknowledged_by_user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_sessions_user_id_idx"
	ON "public"."staff_sessions" ("user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "autopilot_sequences_org_patient_idx"
	ON "public"."autopilot_sequences" ("organization_id", "patient_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "autopilot_sequences_patient_id_idx"
	ON "public"."autopilot_sequences" ("patient_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "autopilot_sequences_clinic_id_idx"
	ON "public"."autopilot_sequences" ("clinic_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "appointments_attributed_user_id_idx"
	ON "public"."appointments" ("attributed_user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cash_operations_clinic_id_idx"
	ON "public"."cash_operations" ("clinic_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cash_operations_reason_id_idx"
	ON "public"."cash_operations" ("reason_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "payments_clinic_id_idx"
	ON "public"."payments" ("clinic_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_invoices_clinic_id_idx"
	ON "public"."patient_invoices" ("clinic_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "stock_batches_inventory_item_id_idx"
	ON "public"."stock_batches" ("inventory_item_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "sync_tombstones_clinic_id_idx"
	ON "public"."sync_tombstones" ("clinic_id")
	WHERE "clinic_id" IS NOT NULL;
--> statement-breakpoint

ANALYZE "public"."proactive_clinical_alerts";
--> statement-breakpoint
ANALYZE "public"."staff_sessions";
--> statement-breakpoint
ANALYZE "public"."autopilot_sequences";
--> statement-breakpoint
ANALYZE "public"."appointments";
--> statement-breakpoint
ANALYZE "public"."cash_operations";
--> statement-breakpoint
ANALYZE "public"."payments";
--> statement-breakpoint
ANALYZE "public"."patient_invoices";
--> statement-breakpoint
ANALYZE "public"."stock_batches";
--> statement-breakpoint
ANALYZE "public"."sync_tombstones";
