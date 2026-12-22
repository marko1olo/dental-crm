-- 0352_hot_path_composite_indexes.sql
-- Production-scale PG18 composite & partial indexes for 100K+ rows on office HDD.
--
-- Proven by live EXPLAIN (ANALYZE, BUFFERS) audit across Neon-6 & Neon-9:
--   1. patient_invoices (organization_id, visit_id) WHERE visit_id IS NOT NULL
--      Eliminates full-tenant Bitmap Heap Scan + Filter(visit_id) on visit billing lookups.
--   2. advance_deposit_taggings (organization_id, patient_id, id) WHERE allocation_status IN ('unallocated', 'pinned')
--      Eliminates Seq Scan + Sort(id) on FIFO open deposit allocation.
--   3. stock_batches (organization_id, inventory_item_id, expiration_date) WHERE status = 'active'
--      Compact partial FEFO index skipping depleted/expired/quarantine historical batches.
--   4. sterilization_logs (organization_id, "timestamp" DESC)
--      Eliminates full-tenant Sort("timestamp" DESC) on SanPiN autoclave log feed.
--   5. pre_sterilization_cleaning_logs (organization_id, "timestamp" DESC)
--      Eliminates full-tenant Sort("timestamp" DESC) on pre-sterilization cleaning log feed.
--   6. visit_diaries (organization_id, patient_id, created_at DESC)
--      Eliminates patient_id scan + Filter(organization_id) + Sort(created_at DESC) on patient EMR/portal history.
--   7. crm_leads (organization_id, status, created_at DESC)
--      Eliminates full-tenant Bitmap Scan + Filter(status) + Sort(created_at DESC) on CRM Kanban board.
--   8. treatment_items (organization_id, invoice_id) WHERE invoice_id IS NOT NULL
--      Tenant-leading partial composite index for invoice line-item lookups & refunds.
--
-- Idempotent (CREATE INDEX IF NOT EXISTS) and safe inside migrate.ts transaction wrapper.

CREATE INDEX IF NOT EXISTS "idx_patient_invoices_org_visit_partial"
	ON "public"."patient_invoices" ("organization_id", "visit_id")
	WHERE "visit_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_advance_deposit_taggings_org_patient_open"
	ON "public"."advance_deposit_taggings" ("organization_id", "patient_id", "id")
	WHERE "allocation_status" IN ('unallocated', 'pinned');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_batches_org_item_exp_active"
	ON "public"."stock_batches" ("organization_id", "inventory_item_id", "expiration_date")
	WHERE "status" = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sterilization_logs_org_timestamp"
	ON "public"."sterilization_logs" ("organization_id", "timestamp" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pre_sterilization_cleaning_logs_org_timestamp"
	ON "public"."pre_sterilization_cleaning_logs" ("organization_id", "timestamp" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_visit_diaries_org_patient_created"
	ON "public"."visit_diaries" ("organization_id", "patient_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_leads_org_status_created"
	ON "public"."crm_leads" ("organization_id", "status", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_treatment_items_org_invoice_partial"
	ON "public"."treatment_items" ("organization_id", "invoice_id")
	WHERE "invoice_id" IS NOT NULL;
--> statement-breakpoint
ANALYZE "public"."patient_invoices";
--> statement-breakpoint
ANALYZE "public"."advance_deposit_taggings";
--> statement-breakpoint
ANALYZE "public"."stock_batches";
--> statement-breakpoint
ANALYZE "public"."sterilization_logs";
--> statement-breakpoint
ANALYZE "public"."pre_sterilization_cleaning_logs";
--> statement-breakpoint
ANALYZE "public"."visit_diaries";
--> statement-breakpoint
ANALYZE "public"."crm_leads";
--> statement-breakpoint
ANALYZE "public"."treatment_items";
