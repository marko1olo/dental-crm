-- 0361_public_duplicate_indexes_cleanup.sql
-- DDL 0361 (PG18 Public Schema Bitwise-Identical Duplicate Index Cleanup):
--   1. Drop 130 bitwise-identical duplicate non-constraint, non-unique B-tree indexes
--      across 78 tables (125 groups), verified live against PG18
--      `pg_index` + `pg_constraint` + `pg_depend` on exact tuple:
--      (indrelid, indkey, indcollation, indclass, indoption, indisunique=false,
--       indpred, indexprs, amname='btree', indnkeyatts, indnullsnotdistinct, reloptions).
--   2. Strict safety invariants verified 100%:
--      - 0 constraint-backed indexes dropped (`pg_constraint.conindid` / `pg_depend`).
--      - 0 UNIQUE / PRIMARY / partition indexes dropped.
--      - 125/125 kept indexes are declared in Drizzle (`apps/api/src/db/schema/**`);
--        0/130 dropped indexes are declared in Drizzle or referenced in runtime code.
--      - Duplicate FK `patient_invoices_treatment_plan_id_fkey` is NOT touched.
--   3. Estimated direct index bytes reclaimed: 11034624 bytes (10.52 MiB).
--   4. Refresh planner statistics via ANALYZE on all 78 affected tables.
--
-- Note: Plain `DROP INDEX IF EXISTS` (no CONCURRENTLY) because `apps/api/src/db/migrate.ts`
-- executes migrations without `-- no-transaction` inside `BEGIN ... COMMIT` (PG18 25001 otherwise).
-- 100% idempotent for repeated execution (`npm run db:migrate` x2).

-- advance_deposit_taggings (1): keeps advance_deposit_taggings_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_advance_deposit_taggings_organization_id";
--> statement-breakpoint

-- ai_jobs (3): keeps ai_jobs_imagingStudyId_idx, ai_jobs_patientId_idx, ai_jobs_visitId_idx
DROP INDEX IF EXISTS "public"."idx_ai_jobs_imaging_study_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_ai_jobs_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_ai_jobs_visit_id";
--> statement-breakpoint

-- appointment_waitlists (2): keeps appointment_waitlists_organizationId_idx, appointment_waitlists_patientId_idx
DROP INDEX IF EXISTS "public"."idx_appointment_waitlists_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_appointment_waitlists_patient_id";
--> statement-breakpoint

-- attachments (3): keeps attachments_organization_id_idx, attachments_patient_id_idx, attachments_visit_id_idx
DROP INDEX IF EXISTS "public"."idx_attachments_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_attachments_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_attachments_visit_id";
--> statement-breakpoint

-- chairs (2): keeps chairs_clinic_id_idx, chairs_organization_id_idx
DROP INDEX IF EXISTS "public"."idx_chairs_clinic_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_chairs_organization_id";
--> statement-breakpoint

-- clinical_rules (1): keeps clinical_rules_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_clinical_rules_organization_id";
--> statement-breakpoint

-- clinics (1): keeps clinics_organization_id_idx
DROP INDEX IF EXISTS "public"."idx_clinics_organization_id";
--> statement-breakpoint

-- collaborative_chat_processing_states (1): keeps collaborative_chat_processing_states_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_collaborative_chat_processing_states_organization_id";
--> statement-breakpoint

-- communication_events (5): keeps communication_events_actor_user_id_idx, communication_events_clinic_id_idx, communication_events_organization_id_idx, communication_events_patient_id_idx, communication_events_task_id_idx
DROP INDEX IF EXISTS "public"."idx_communication_events_actor_user_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_events_clinic_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_events_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_events_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_events_task_id";
--> statement-breakpoint

-- communication_outbox (4): keeps communication_outbox_clinicId_idx, communication_outbox_patientId_idx, communication_outbox_taskId_idx, communication_outbox_templateId_idx
DROP INDEX IF EXISTS "public"."idx_communication_outbox_clinic_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_outbox_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_outbox_task_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_outbox_template_id";
--> statement-breakpoint

-- communication_settings (1): keeps communication_settings_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_communication_settings_organization_id";
--> statement-breakpoint

-- communication_tasks (6): keeps communication_tasks_appointment_id_idx, communication_tasks_clinic_id_idx, communication_tasks_document_id_idx, communication_tasks_organization_id_idx, communication_tasks_patient_id_idx, communication_tasks_visit_id_idx
DROP INDEX IF EXISTS "public"."idx_communication_tasks_appointment_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_tasks_clinic_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_tasks_document_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_tasks_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_tasks_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_tasks_visit_id";
--> statement-breakpoint

-- communication_templates (2): keeps communication_templates_clinic_id_idx, communication_templates_organization_id_idx
DROP INDEX IF EXISTS "public"."idx_communication_templates_clinic_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_communication_templates_organization_id";
--> statement-breakpoint

-- crm_leads (2): keeps crm_leads_organizationId_idx
DROP INDEX IF EXISTS "public"."crm_leads_organization_idx";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_crm_leads_organization_id";
--> statement-breakpoint

-- custom_crm_task_types (1): keeps custom_crm_task_types_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_custom_crm_task_types_organization_id";
--> statement-breakpoint

-- dente_max_bot_configs (1): keeps dente_max_bot_configs_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_dente_max_bot_configs_organization_id";
--> statement-breakpoint

-- dente_telegram_chat_links (1): keeps dente_telegram_chat_links_clinicId_idx
DROP INDEX IF EXISTS "public"."idx_dente_telegram_chat_links_clinic_id";
--> statement-breakpoint

-- dente_telegram_link_codes (2): keeps dente_telegram_link_codes_clinicId_idx, dente_telegram_link_codes_createdByUserId_idx
DROP INDEX IF EXISTS "public"."idx_dente_telegram_link_codes_clinic_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_dente_telegram_link_codes_created_by_user_id";
--> statement-breakpoint

-- dente_telegram_outbox_delivery_receipts (3): keeps dente_telegram_outbox_delivery_receipts_clinicId_idx, dente_telegram_outbox_delivery_receipts_eventId_idx, dente_telegram_outbox_delivery_receipts_taskId_idx
DROP INDEX IF EXISTS "public"."idx_dente_telegram_outbox_delivery_receipts_clinic_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_dente_telegram_outbox_delivery_receipts_event_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_dente_telegram_outbox_delivery_receipts_task_id";
--> statement-breakpoint

-- dente_telegram_webhook_events (1): keeps dente_telegram_webhook_events_clinicId_idx
DROP INDEX IF EXISTS "public"."idx_dente_telegram_webhook_events_clinic_id";
--> statement-breakpoint

-- dente_whatsapp_bot_configs (1): keeps dente_whatsapp_bot_configs_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_dente_whatsapp_bot_configs_organization_id";
--> statement-breakpoint

-- dicom_workbench_bundles (2): keeps dicom_workbench_bundles_organization_id_idx, dicom_workbench_bundles_patient_id_idx
DROP INDEX IF EXISTS "public"."idx_dicom_workbench_bundles_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_dicom_workbench_bundles_patient_id";
--> statement-breakpoint

-- doctor_commissions (1): keeps doctor_commissions_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_doctor_commissions_organization_id";
--> statement-breakpoint

-- egisz_blank_permissions (1): keeps egisz_blank_permissions_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_egisz_blank_permissions_organization_id";
--> statement-breakpoint

-- egisz_logs (3): keeps egisz_logs_organizationId_idx, egisz_logs_patientId_idx, egisz_logs_visitId_idx
DROP INDEX IF EXISTS "public"."idx_egisz_logs_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_egisz_logs_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_egisz_logs_visit_id";
--> statement-breakpoint

-- egisz_multiple_diagnoses (1): keeps egisz_multiple_diagnoses_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_egisz_multiple_diagnoses_organization_id";
--> statement-breakpoint

-- external_schedule_action_logs (1): keeps external_schedule_action_logs_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_external_schedule_action_logs_organization_id";
--> statement-breakpoint

-- family_groups (2): keeps family_groups_organizationId_idx
DROP INDEX IF EXISTS "public"."family_groups_organization_idx";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_family_groups_organization_id";
--> statement-breakpoint

-- fiscal_receipt_queue (2): keeps idx_fiscal_receipt_queue_payment_id, idx_fiscal_receipt_queue_visit_id
DROP INDEX IF EXISTS "public"."idx_fiscal_receipt_queue_payment";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_fiscal_receipt_queue_visit";
--> statement-breakpoint

-- imaging_annotations (4): keeps imaging_annotations_organizationId_idx, imaging_annotations_patientId_idx, imaging_annotations_seriesId_idx, imaging_annotations_studyId_idx
DROP INDEX IF EXISTS "public"."idx_imaging_annotations_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_imaging_annotations_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_imaging_annotations_series_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_imaging_annotations_study_id";
--> statement-breakpoint

-- imaging_instances (1): keeps imaging_instances_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_imaging_instances_organization_id";
--> statement-breakpoint

-- imaging_series (1): keeps imaging_series_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_imaging_series_organization_id";
--> statement-breakpoint

-- imaging_studies (3): keeps imaging_studies_organization_id_idx, imaging_studies_patient_id_idx, imaging_studies_visit_id_idx
DROP INDEX IF EXISTS "public"."idx_imaging_studies_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_imaging_studies_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_imaging_studies_visit_id";
--> statement-breakpoint

-- import_batches (1): keeps import_batches_organization_id_idx
DROP INDEX IF EXISTS "public"."idx_import_batches_organization_id";
--> statement-breakpoint

-- inventory_items (1): keeps inventory_items_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_inventory_items_organization_id";
--> statement-breakpoint

-- inventory_transactions (1): keeps inventory_transactions_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_inventory_transactions_organization_id";
--> statement-breakpoint

-- lab_orders (2): keeps lab_orders_organizationId_idx, lab_orders_patientId_idx
DROP INDEX IF EXISTS "public"."idx_lab_orders_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_lab_orders_patient_id";
--> statement-breakpoint

-- messenger_inbound_events (1): keeps messenger_inbound_events_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_messenger_inbound_events_organization_id";
--> statement-breakpoint

-- migration_quarantine_records (3): keeps migration_quarantine_records_organizationId_idx, migration_quarantine_records_resolvedByUserId_idx, migration_quarantine_records_stagingRecordId_idx
DROP INDEX IF EXISTS "public"."idx_migration_quarantine_records_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_migration_quarantine_records_resolved_by_user_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_migration_quarantine_records_staging_record_id";
--> statement-breakpoint

-- migration_reconciliations (1): keeps migration_reconciliations_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_migration_reconciliations_organization_id";
--> statement-breakpoint

-- migration_runs (1): keeps migration_runs_startedByUserId_idx
DROP INDEX IF EXISTS "public"."idx_migration_runs_started_by_user_id";
--> statement-breakpoint

-- migration_staging_records (1): keeps migration_staging_records_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_migration_staging_records_organization_id";
--> statement-breakpoint

-- patient_archive_reasons_and_blacklists (1): keeps patient_archive_reasons_and_blacklists_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_patient_archive_reasons_and_blacklists_organization_id";
--> statement-breakpoint

-- patient_communication_consents (1): keeps patient_communication_consents_decidedByUserId_idx
DROP INDEX IF EXISTS "public"."idx_patient_communication_consents_decided_by_user_id";
--> statement-breakpoint

-- patient_consents (2): keeps patient_consents_organization_id_idx, patient_consents_patient_id_idx
DROP INDEX IF EXISTS "public"."idx_patient_consents_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_patient_consents_patient_id";
--> statement-breakpoint

-- patient_ct_plannings (2): keeps patient_ct_plannings_organizationId_idx, patient_ct_plannings_patientId_idx
DROP INDEX IF EXISTS "public"."idx_patient_ct_plannings_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_patient_ct_plannings_patient_id";
--> statement-breakpoint

-- patient_duplicate_merge_queues (1): keeps patient_duplicate_merge_queues_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_patient_duplicate_merge_queues_organization_id";
--> statement-breakpoint

-- patient_photo_protocols (1): keeps patient_photo_protocols_visit_id_idx
DROP INDEX IF EXISTS "public"."patient_photo_protocols_visit_idx";
--> statement-breakpoint

-- patient_reclamations (1): keeps patient_reclamations_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_patient_reclamations_organization_id";
--> statement-breakpoint

-- patient_task_tickets (1): keeps patient_task_tickets_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_patient_task_tickets_organization_id";
--> statement-breakpoint

-- pricelist_doctor_payrolls (1): keeps pricelist_doctor_payrolls_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_pricelist_doctor_payrolls_organization_id";
--> statement-breakpoint

-- procedure_material_rules (1): keeps procedure_material_rules_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_procedure_material_rules_organization_id";
--> statement-breakpoint

-- prodoctorov_sync_exports (1): keeps prodoctorov_sync_exports_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_prodoctorov_sync_exports_organization_id";
--> statement-breakpoint

-- protocol_templates (1): keeps protocol_templates_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_protocol_templates_organization_id";
--> statement-breakpoint

-- radiology_ai_findings (2): keeps radiology_ai_findings_organizationId_idx
DROP INDEX IF EXISTS "public"."diagnocat_ai_findings_organizationId_idx";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_diagnocat_ai_findings_organization_id";
--> statement-breakpoint

-- radiology_ai_reports (1): keeps radiology_ai_reports_organization_id_idx
DROP INDEX IF EXISTS "public"."diagnocat_reports_organization_id_idx";
--> statement-breakpoint

-- rebooking_conversion_rules (1): keeps rebooking_conversion_rules_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_rebooking_conversion_rules_organization_id";
--> statement-breakpoint

-- recent_patient_history (2): keeps recent_patient_history_organization_id_idx, recent_patient_history_patient_id_idx
DROP INDEX IF EXISTS "public"."idx_recent_patient_history_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_recent_patient_history_patient_id";
--> statement-breakpoint

-- schedule_clipboard_items (1): keeps schedule_clipboard_items_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_schedule_clipboard_items_organization_id";
--> statement-breakpoint

-- schedule_time_reservations (1): keeps schedule_time_reservations_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_schedule_time_reservations_organization_id";
--> statement-breakpoint

-- single_session_enforcements (1): keeps single_session_enforcements_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_single_session_enforcements_organization_id";
--> statement-breakpoint

-- sterilization_logs (2): keeps sterilization_logs_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_sterilization_logs_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."sterilization_logs_organization_idx";
--> statement-breakpoint

-- system_ram_watchdogs (1): keeps system_ram_watchdogs_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_system_ram_watchdogs_organization_id";
--> statement-breakpoint

-- tooth_state_history (1): keeps tooth_state_history_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_tooth_state_history_organization_id";
--> statement-breakpoint

-- tooth_states (2): keeps tooth_states_organizationId_idx, tooth_states_patientId_idx
DROP INDEX IF EXISTS "public"."idx_tooth_states_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_tooth_states_patient_id";
--> statement-breakpoint

-- treatment_items (7): keeps treatment_items_organization_id_idx, treatment_items_patient_id_idx, treatment_items_planned_chair_id_idx, treatment_items_planned_doctor_user_id_idx, treatment_items_service_id_idx, treatment_items_visit_id_idx, idx_treatment_items_org_patient
DROP INDEX IF EXISTS "public"."idx_treatment_items_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_treatment_items_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_treatment_items_planned_chair_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_treatment_items_planned_doctor_user_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_treatment_items_service_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_treatment_items_visit_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."treatment_items_org_patient_idx";
--> statement-breakpoint

-- treatment_plan_stages (2): keeps treatment_plan_stages_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_treatment_plan_stages_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."treatment_plan_stages_organization_id_idx";
--> statement-breakpoint

-- treatment_plans (2): keeps treatment_plans_organizationId_idx, treatment_plans_patientId_idx
DROP INDEX IF EXISTS "public"."idx_treatment_plans_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_treatment_plans_patient_id";
--> statement-breakpoint

-- uis_call_speech_transcripts (1): keeps uis_call_speech_transcripts_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_uis_call_speech_transcripts_organization_id";
--> statement-breakpoint

-- uis_sms_chat_quotas (1): keeps uis_sms_chat_quotas_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_uis_sms_chat_quotas_organization_id";
--> statement-breakpoint

-- urgent_schedule_requests (1): keeps urgent_schedule_requests_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_urgent_schedule_requests_organization_id";
--> statement-breakpoint

-- user_invitations (1): keeps user_invitations_organization_id_idx
DROP INDEX IF EXISTS "public"."idx_user_invitations_organization_id";
--> statement-breakpoint

-- users (1): keeps users_organization_id_idx
DROP INDEX IF EXISTS "public"."idx_users_organization_id";
--> statement-breakpoint

-- visit_diaries (1): keeps visit_diaries_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_visit_diaries_organization_id";
--> statement-breakpoint

-- visit_diary_revisions (1): keeps visit_diary_revisions_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_visit_diary_revisions_organization_id";
--> statement-breakpoint

-- visit_examination_photo_links (1): keeps visit_examination_photo_links_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_visit_examination_photo_links_organization_id";
--> statement-breakpoint

-- xray_scans (3): keeps xray_scans_org_idx, xray_scans_patient_idx, xray_scans_visitId_idx
DROP INDEX IF EXISTS "public"."idx_xray_scans_organization_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_xray_scans_patient_id";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_xray_scans_visit_id";
--> statement-breakpoint

-- yandex_calendar_syncs (1): keeps yandex_calendar_syncs_organizationId_idx
DROP INDEX IF EXISTS "public"."idx_yandex_calendar_syncs_organization_id";
--> statement-breakpoint

-- Refresh planner statistics on touched tables
ANALYZE "public"."advance_deposit_taggings";
--> statement-breakpoint
ANALYZE "public"."ai_jobs";
--> statement-breakpoint
ANALYZE "public"."appointment_waitlists";
--> statement-breakpoint
ANALYZE "public"."attachments";
--> statement-breakpoint
ANALYZE "public"."chairs";
--> statement-breakpoint
ANALYZE "public"."clinical_rules";
--> statement-breakpoint
ANALYZE "public"."clinics";
--> statement-breakpoint
ANALYZE "public"."collaborative_chat_processing_states";
--> statement-breakpoint
ANALYZE "public"."communication_events";
--> statement-breakpoint
ANALYZE "public"."communication_outbox";
--> statement-breakpoint
ANALYZE "public"."communication_settings";
--> statement-breakpoint
ANALYZE "public"."communication_tasks";
--> statement-breakpoint
ANALYZE "public"."communication_templates";
--> statement-breakpoint
ANALYZE "public"."crm_leads";
--> statement-breakpoint
ANALYZE "public"."custom_crm_task_types";
--> statement-breakpoint
ANALYZE "public"."dente_max_bot_configs";
--> statement-breakpoint
ANALYZE "public"."dente_telegram_chat_links";
--> statement-breakpoint
ANALYZE "public"."dente_telegram_link_codes";
--> statement-breakpoint
ANALYZE "public"."dente_telegram_outbox_delivery_receipts";
--> statement-breakpoint
ANALYZE "public"."dente_telegram_webhook_events";
--> statement-breakpoint
ANALYZE "public"."dente_whatsapp_bot_configs";
--> statement-breakpoint
ANALYZE "public"."dicom_workbench_bundles";
--> statement-breakpoint
ANALYZE "public"."doctor_commissions";
--> statement-breakpoint
ANALYZE "public"."egisz_blank_permissions";
--> statement-breakpoint
ANALYZE "public"."egisz_logs";
--> statement-breakpoint
ANALYZE "public"."egisz_multiple_diagnoses";
--> statement-breakpoint
ANALYZE "public"."external_schedule_action_logs";
--> statement-breakpoint
ANALYZE "public"."family_groups";
--> statement-breakpoint
ANALYZE "public"."fiscal_receipt_queue";
--> statement-breakpoint
ANALYZE "public"."imaging_annotations";
--> statement-breakpoint
ANALYZE "public"."imaging_instances";
--> statement-breakpoint
ANALYZE "public"."imaging_series";
--> statement-breakpoint
ANALYZE "public"."imaging_studies";
--> statement-breakpoint
ANALYZE "public"."import_batches";
--> statement-breakpoint
ANALYZE "public"."inventory_items";
--> statement-breakpoint
ANALYZE "public"."inventory_transactions";
--> statement-breakpoint
ANALYZE "public"."lab_orders";
--> statement-breakpoint
ANALYZE "public"."messenger_inbound_events";
--> statement-breakpoint
ANALYZE "public"."migration_quarantine_records";
--> statement-breakpoint
ANALYZE "public"."migration_reconciliations";
--> statement-breakpoint
ANALYZE "public"."migration_runs";
--> statement-breakpoint
ANALYZE "public"."migration_staging_records";
--> statement-breakpoint
ANALYZE "public"."patient_archive_reasons_and_blacklists";
--> statement-breakpoint
ANALYZE "public"."patient_communication_consents";
--> statement-breakpoint
ANALYZE "public"."patient_consents";
--> statement-breakpoint
ANALYZE "public"."patient_ct_plannings";
--> statement-breakpoint
ANALYZE "public"."patient_duplicate_merge_queues";
--> statement-breakpoint
ANALYZE "public"."patient_photo_protocols";
--> statement-breakpoint
ANALYZE "public"."patient_reclamations";
--> statement-breakpoint
ANALYZE "public"."patient_task_tickets";
--> statement-breakpoint
ANALYZE "public"."pricelist_doctor_payrolls";
--> statement-breakpoint
ANALYZE "public"."procedure_material_rules";
--> statement-breakpoint
ANALYZE "public"."prodoctorov_sync_exports";
--> statement-breakpoint
ANALYZE "public"."protocol_templates";
--> statement-breakpoint
ANALYZE "public"."radiology_ai_findings";
--> statement-breakpoint
ANALYZE "public"."radiology_ai_reports";
--> statement-breakpoint
ANALYZE "public"."rebooking_conversion_rules";
--> statement-breakpoint
ANALYZE "public"."recent_patient_history";
--> statement-breakpoint
ANALYZE "public"."schedule_clipboard_items";
--> statement-breakpoint
ANALYZE "public"."schedule_time_reservations";
--> statement-breakpoint
ANALYZE "public"."single_session_enforcements";
--> statement-breakpoint
ANALYZE "public"."sterilization_logs";
--> statement-breakpoint
ANALYZE "public"."system_ram_watchdogs";
--> statement-breakpoint
ANALYZE "public"."tooth_state_history";
--> statement-breakpoint
ANALYZE "public"."tooth_states";
--> statement-breakpoint
ANALYZE "public"."treatment_items";
--> statement-breakpoint
ANALYZE "public"."treatment_plan_stages";
--> statement-breakpoint
ANALYZE "public"."treatment_plans";
--> statement-breakpoint
ANALYZE "public"."uis_call_speech_transcripts";
--> statement-breakpoint
ANALYZE "public"."uis_sms_chat_quotas";
--> statement-breakpoint
ANALYZE "public"."urgent_schedule_requests";
--> statement-breakpoint
ANALYZE "public"."user_invitations";
--> statement-breakpoint
ANALYZE "public"."users";
--> statement-breakpoint
ANALYZE "public"."visit_diaries";
--> statement-breakpoint
ANALYZE "public"."visit_diary_revisions";
--> statement-breakpoint
ANALYZE "public"."visit_examination_photo_links";
--> statement-breakpoint
ANALYZE "public"."xray_scans";
--> statement-breakpoint
ANALYZE "public"."yandex_calendar_syncs";
