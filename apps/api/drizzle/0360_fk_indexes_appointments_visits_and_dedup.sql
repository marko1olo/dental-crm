-- 0360_fk_indexes_appointments_visits_and_dedup.sql
-- DDL 0360 (PG18 FK Indexes for appointments/visits & Exact Duplicate Index Cleanup):
--   1. Create 28 missing leading non-partial B-tree indexes covering all remaining
--      unindexed foreign keys referencing `appointments.id` (10) and `visits.id` (18),
--      verified live via `pg_constraint` + `pg_index` (51 total FKs: 23 -> 51 covered).
--      Includes composite index `generated_documents_visit_patient_org_idx` matching
--      exact column order of `generated_documents_visit_patient_organization_fk`
--      `(visit_id, patient_id, organization_id)`.
--   2. Drop 11 bitwise-identical duplicate non-constraint B-tree indexes (verified via
--      `pg_index` on `indkey`, `indcollation`, `indclass`, `indoption`, `indisunique=false`,
--      `indpred IS NULL`, `indexprs IS NULL`, `amname='btree'`, `used_by_con=false`),
--      keeping the exact index names declared in Drizzle schema:
--        - `visits` (4): drop `idx_visits_{appointment_id,organization_id,patient_id}` + `visits_org_patient_idx`
--        - `generated_documents` (5): drop `idx_generated_documents_{organization_id,patient_id,visit_id,issued_by_user_id,voided_by_user_id}`
--        - `patient_invoices` (2): drop `idx_patient_invoices_{organization_id,patient_id}`
--      Duplicate FK `patient_invoices_treatment_plan_id_fkey` is NOT dropped here pending Drizzle alignment.
--   3. Refresh planner statistics with ANALYZE across touched tables.
--
-- Note: Plain `CREATE INDEX IF NOT EXISTS` (no CONCURRENTLY) because `apps/api/src/db/migrate.ts`
-- executes migrations without `-- no-transaction` inside `BEGIN ... COMMIT` (PG18 raises 25001 otherwise).
-- 100% idempotent for repeated execution (`npm run db:migrate` x2).

-- 1A. 10 missing FK indexes referencing appointments(id)
CREATE INDEX IF NOT EXISTS "call_ai_analyses_rescued_appointment_id_idx"
	ON "public"."call_ai_analyses" ("rescued_appointment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "external_booking_links_appointment_id_idx"
	ON "public"."external_booking_links" ("appointment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "internal_clinical_handoffs_linked_appointment_id_idx"
	ON "public"."internal_clinical_handoffs" ("linked_appointment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_orders_linked_appointment_id_idx"
	ON "public"."lab_orders" ("linked_appointment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "nps_feedback_responses_appointment_id_idx"
	ON "public"."nps_feedback_responses" ("appointment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_abonement_usages_appointment_id_idx"
	ON "public"."patient_abonement_usages" ("appointment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "revenue_attribution_events_appointment_id_idx"
	ON "public"."revenue_attribution_events" ("appointment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "waitlist_slot_offer_claims_move_from_appointment_id_idx"
	ON "public"."waitlist_slot_offer_claims" ("move_from_appointment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "waitlist_slot_offers_booked_appointment_id_idx"
	ON "public"."waitlist_slot_offers" ("booked_appointment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "waitlist_slot_offers_source_appointment_id_idx"
	ON "public"."waitlist_slot_offers" ("source_appointment_id");
--> statement-breakpoint

-- 1B. 18 missing FK indexes referencing visits(id)
CREATE INDEX IF NOT EXISTS "ai_action_undo_ledger_visit_id_idx"
	ON "public"."ai_action_undo_ledger" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "ai_usage_ledger_visit_id_idx"
	ON "public"."ai_usage_ledger" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "appointments_rebooking_source_visit_id_idx"
	ON "public"."appointments" ("rebooking_source_visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "ceph_analyses_visit_id_idx"
	ON "public"."ceph_analyses" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dsd_aesthetic_designs_visit_id_idx"
	ON "public"."dsd_aesthetic_designs" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "generated_documents_visit_patient_org_idx"
	ON "public"."generated_documents" ("visit_id", "patient_id", "organization_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "gnatho_tmj_assessments_visit_id_idx"
	ON "public"."gnatho_tmj_assessments" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "ortho_activation_logs_visit_id_idx"
	ON "public"."ortho_activation_logs" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "ortho_course_milestones_visit_id_idx"
	ON "public"."ortho_course_milestones" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_abonement_usages_visit_id_idx"
	ON "public"."patient_abonement_usages" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_implant_passports_visit_id_idx"
	ON "public"."patient_implant_passports" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "payment_execution_sagas_visit_id_idx"
	ON "public"."payment_execution_sagas" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "signing_packets_visit_id_idx"
	ON "public"."signing_packets" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "visit_ambient_evidence_visit_id_idx"
	ON "public"."visit_ambient_evidence" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "visit_legal_evidence_snapshots_visit_id_idx"
	ON "public"."visit_legal_evidence_snapshots" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "warranty_certificates_visit_id_idx"
	ON "public"."warranty_certificates" ("visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "warranty_checkup_cycles_completed_visit_id_idx"
	ON "public"."warranty_checkup_cycles" ("completed_visit_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "warranty_claims_visit_id_idx"
	ON "public"."warranty_claims" ("visit_id");
--> statement-breakpoint

-- 2. Drop 11 bitwise-identical duplicate non-constraint B-tree indexes (keeping Drizzle names)
-- 2A. visits (4): keeps visits_appointment_id_idx, idx_visits_org_patient, visits_organization_id_idx, visits_patient_id_idx
DROP INDEX IF EXISTS "public"."idx_visits_appointment_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."visits_org_patient_idx";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_visits_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_visits_patient_id";
--> statement-breakpoint

-- 2B. generated_documents (5): keeps generated_documents_{organization_id,patient_id,visit_id,issued_by,voided_by}_idx
DROP INDEX IF EXISTS "public"."idx_generated_documents_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_generated_documents_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_generated_documents_visit_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_generated_documents_issued_by_user_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_generated_documents_voided_by_user_id";
--> statement-breakpoint

-- 2C. patient_invoices (2): keeps patient_invoices_{organizationId,patientId}_idx
DROP INDEX IF EXISTS "public"."idx_patient_invoices_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_patient_invoices_patient_id";
--> statement-breakpoint

-- 3. Refresh planner statistics
ANALYZE "public"."ai_action_undo_ledger";
--> statement-breakpoint
ANALYZE "public"."ai_usage_ledger";
--> statement-breakpoint
ANALYZE "public"."appointments";
--> statement-breakpoint
ANALYZE "public"."call_ai_analyses";
--> statement-breakpoint
ANALYZE "public"."ceph_analyses";
--> statement-breakpoint
ANALYZE "public"."dsd_aesthetic_designs";
--> statement-breakpoint
ANALYZE "public"."external_booking_links";
--> statement-breakpoint
ANALYZE "public"."generated_documents";
--> statement-breakpoint
ANALYZE "public"."gnatho_tmj_assessments";
--> statement-breakpoint
ANALYZE "public"."internal_clinical_handoffs";
--> statement-breakpoint
ANALYZE "public"."lab_orders";
--> statement-breakpoint
ANALYZE "public"."nps_feedback_responses";
--> statement-breakpoint
ANALYZE "public"."ortho_activation_logs";
--> statement-breakpoint
ANALYZE "public"."ortho_course_milestones";
--> statement-breakpoint
ANALYZE "public"."patient_abonement_usages";
--> statement-breakpoint
ANALYZE "public"."patient_implant_passports";
--> statement-breakpoint
ANALYZE "public"."patient_invoices";
--> statement-breakpoint
ANALYZE "public"."payment_execution_sagas";
--> statement-breakpoint
ANALYZE "public"."revenue_attribution_events";
--> statement-breakpoint
ANALYZE "public"."signing_packets";
--> statement-breakpoint
ANALYZE "public"."visit_ambient_evidence";
--> statement-breakpoint
ANALYZE "public"."visit_legal_evidence_snapshots";
--> statement-breakpoint
ANALYZE "public"."visits";
--> statement-breakpoint
ANALYZE "public"."waitlist_slot_offer_claims";
--> statement-breakpoint
ANALYZE "public"."waitlist_slot_offers";
--> statement-breakpoint
ANALYZE "public"."warranty_certificates";
--> statement-breakpoint
ANALYZE "public"."warranty_checkup_cycles";
--> statement-breakpoint
ANALYZE "public"."warranty_claims";
