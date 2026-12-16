-- ============================================================================
-- 0000_canonical_baseline.sql
-- DENTE CRM v1.0 Canonical Unified Baseline Schema (ROT-014 Squash)
-- Target: PostgreSQL 18.x on 127.0.0.1:5432
-- Squashes historical incremental migrations 0000..0314 into 1 canonical baseline.
-- Includes: Extensions (pg_trgm, btree_gist), Enums, Partitioned Audit Tables,
-- SHA-256 Audit Hash-Chains, Sync Triggers, Indexes, Views, FORCE RLS Policies.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. EXTENSIONS
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "pg_trgm";--> statement-breakpoint

CREATE EXTENSION IF NOT EXISTS "btree_gist";--> statement-breakpoint

DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS "vector";
EXCEPTION
  WHEN OTHERS THEN null;
END $$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. ENUM TYPES
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE "ai_job_kind" AS ENUM ('voice_transcription', 'visit_note_draft', 'image_summary', 'document_draft', 'paper_ocr');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "ai_job_status" AS ENUM ('queued', 'running', 'needs_review', 'accepted', 'rejected', 'failed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "ai_recognition_target" AS ENUM ('visit_note', 'patient_import', 'imaging_summary', 'document_draft');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "appointment_source" AS ENUM ('admin', 'online');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "appointment_status" AS ENUM ('planned', 'confirmed', 'arrived', 'in_treatment', 'completed', 'cancelled', 'no_show');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "clinical_rule_action" AS ENUM ('add_required_service', 'block_service', 'show_warning', 'schedule_followup');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "clinical_rule_severity" AS ENUM ('info', 'warning', 'blocker');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "clinical_task_status" AS ENUM ('pending', 'in_progress', 'completed', 'cancelled');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "communication_campaign_status" AS ENUM ('draft', 'scheduled', 'running', 'completed', 'cancelled');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "communication_channel" AS ENUM ('phone', 'sms', 'whatsapp', 'telegram', 'email', 'in_person', 'vk', 'max');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "communication_consent_scope" AS ENUM ('service', 'marketing');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "communication_consent_state" AS ENUM ('granted', 'revoked');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "communication_direction" AS ENUM ('inbound', 'outbound');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "communication_intent" AS ENUM ('appointment_confirmation', 'payment_reminder', 'post_visit_instruction', 'recall', 'document_ready', 'imaging_review', 'general', 'transactional_reply');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "communication_outbox_status" AS ENUM ('queued', 'sending', 'sent', 'delivered', 'failed', 'cancelled', 'suppressed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "communication_priority" AS ENUM ('low', 'normal', 'high', 'urgent');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "communication_status" AS ENUM ('queued', 'scheduled', 'needs_call', 'sent', 'delivered', 'completed', 'failed', 'skipped');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "crm_lead_status" AS ENUM ('new', 'contacted', 'consult_booked', 'no_answer', 'trash');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "dental_specialty" AS ENUM ('therapist', 'orthopedist', 'surgeon', 'orthodontist', 'periodontist', 'hygienist', 'pediatric', 'implantologist', 'radiologist', 'universal');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "dente_telegram_bot_mode" AS ENUM ('disabled', 'shared_dente_bot', 'clinic_owned_bot');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "dente_telegram_chat_link_status" AS ENUM ('active', 'revoked');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "dente_telegram_link_code_status" AS ENUM ('pending', 'used', 'expired', 'revoked');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "dente_telegram_outbox_send_status" AS ENUM ('sent', 'dry_run', 'blocked', 'failed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "dente_telegram_privacy_mode" AS ENUM ('no_phi_by_default', 'limited_admin_only', 'consented_phi_templates');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "dente_telegram_subject_type" AS ENUM ('patient', 'staff');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "dente_telegram_update_kind" AS ENUM ('command', 'message', 'callback_query', 'voice', 'photo', 'document', 'unsupported');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "dente_telegram_webhook_status" AS ENUM ('processing', 'processed', 'duplicate', 'ignored', 'rejected');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "document_kind" AS ENUM ('paid_medical_services_contract', 'completed_works_act', 'tax_deduction_certificate', 'informed_consent', 'procedure_specific_consent_packet', 'treatment_plan', 'treatment_plan_acceptance', 'anesthesia_consent_log', 'prescription_medication_order', 'personal_data_processing_consent', 'minor_legal_representative_consent', 'photo_video_consent', 'medical_intervention_refusal', 'treatment_cost_estimate', 'payment_invoice', 'payment_receipt', 'installment_payment_schedule', 'post_visit_recommendations', 'outpatient_medical_card_025u', 'dental_medical_card_043u', 'medical_record_extract', 'medical_record_copy_request', 'medical_document_release_receipt', 'xray_cbct_referral', 'lab_work_order', 'visit_attendance_certificate', 'warranty_service_memo', 'payment_refund_correction_request', 'tax_deduction_application', 'legacy_tax_deduction_certificate', 'tax_deduction_registry', 'patient_intake_questionnaire', 'orthodontic_medical_card_043_1u', 'daily_dentist_diary_037u', 'summary_dentist_statement_039u', 'radiation_dose_sheet', 'bravery_diploma', 'parent_memo');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "document_status" AS ENUM ('draft', 'issued', 'voided');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "drill_protocol_status" AS ENUM ('draft', 'confirmed', 'completed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "egisz_outbox_status_enum" AS ENUM ('queued', 'validating', 'signing_pending', 'ready_for_dispatch', 'sending', 'registered_in_remd', 'delivered_to_epgu', 'failed', 'rejected_by_remd');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "egisz_status_enum" AS ENUM ('Pending', 'Sent', 'Error', 'Accepted');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "imaging_source_kind" AS ENUM ('manual_upload', 'dicom_file', 'dicomweb', 'pacs', 'twain_wia', 'sensor_bridge', 'folder_watch');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "imaging_study_kind" AS ENUM ('periapical', 'bitewing', 'opg', 'ceph', 'cbct', 'photo', 'other');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "imaging_study_status" AS ENUM ('available', 'needs_review', 'failed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "implant_system" AS ENUM ('osstem', 'straumann', 'nobel', 'bredent', 'mdi', 'other');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "ingestion_source_type" AS ENUM ('database', 'folder', 'csv', 'api');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "ingestion_status" AS ENUM ('pending', 'processing', 'completed', 'failed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "invoice_status" AS ENUM ('unpaid', 'partially_paid', 'paid');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "lab_order_status" AS ENUM ('draft', 'sent', 'in_progress', 'shipped', 'received', 'refitting', 'completed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "ledger_payment_method" AS ENUM ('cash', 'card', 'dms', 'installment_balance', 'family_wallet');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "migration_decision_source" AS ENUM ('vendor_profile', 'deterministic', 'llm', 'manual', 'inferred');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "migration_entity_kind" AS ENUM ('patient', 'doctor', 'service', 'appointment', 'visit', 'payment', 'treatment_plan', 'tooth_state', 'document', 'unknown');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "migration_quarantine_reason" AS ENUM ('missing_required_field', 'unparsable_value', 'encoding_damage', 'broken_reference', 'duplicate_conflict', 'validation_failed', 'ambiguous_mapping', 'low_confidence', 'target_write_failed', 'row_too_large');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "migration_quarantine_resolution" AS ENUM ('open', 'resolved_imported', 'resolved_merged', 'discarded');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "migration_run_status" AS ENUM ('draft', 'staging', 'mapping', 'validated', 'queued', 'loading', 'completed', 'completed_with_quarantine', 'failed', 'rolled_back');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "migration_source_kind" AS ENUM ('delimited', 'spreadsheet', 'json', 'xml', 'dbf', 'sql_dump', 'clipboard', 'free_text', 'api');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "migration_staging_status" AS ENUM ('pending', 'normalized', 'mapped', 'ready', 'loaded', 'updated', 'duplicate', 'quarantined', 'skipped');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "misch_bone_class" AS ENUM ('D1', 'D2', 'D3', 'D4');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "patient_status" AS ENUM ('active', 'archived');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "payment_method" AS ENUM ('cash', 'card', 'bank_transfer', 'online', 'insurance', 'family_wallet', 'other', 'split', 'certificate');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "payment_status" AS ENUM ('planned', 'paid', 'refunded', 'voided');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "scheduler_reservation_status" AS ENUM ('draft', 'proposed', 'confirmed', 'patient_notified', 'arrived', 'no_show', 'cancelled');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "service_category" AS ENUM ('consultation', 'therapy', 'surgery', 'prosthetics', 'orthodontics', 'periodontology', 'hygiene', 'imaging', 'documents', 'other');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "tooth_state_enum" AS ENUM ('Caries', 'Pulpitis', 'Missing', 'Crown', 'Implant', 'Filled', 'Healthy', 'Planned_Implant');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "treatment_plan_item_status" AS ENUM ('proposed', 'approved', 'in_progress', 'completed', 'cancelled');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "treatment_plan_scenario_priority" AS ENUM ('budget', 'balanced', 'clinical');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "treatment_plan_scenario_strategy" AS ENUM ('urgent', 'standard', 'optimal', 'phased', 'maintenance');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "treatment_plan_status" AS ENUM ('Draft', 'Active', 'Approved', 'Completed', 'Rejected');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  CREATE TYPE "visit_status" AS ENUM ('draft', 'signed', 'voided');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. SEQUENCES
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS "sync_change_log_seq_id_seq"
  START WITH 1
  INCREMENT BY 1
  MINVALUE 1
  MAXVALUE 9223372036854775807
  CACHE 1
  NO CYCLE;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. TABLES & PARTITIONS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "_dente_migrations" (
  "name" text NOT NULL,
  "checksum" text NOT NULL,
  "applied_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "_dente_migrations_pkey" PRIMARY KEY (name)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "accounting_periods" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "period_month" text NOT NULL,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "closed_by" uuid,
  "closed_at" timestamp with time zone,
  "reopened_by" uuid,
  "reopened_at" timestamp with time zone,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "accounting_periods_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "advance_deposit_taggings" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "tagged_target_type" text NOT NULL,
  "tagged_target_name" text NOT NULL,
  "allocation_status" text DEFAULT 'pinned'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "patient_id" uuid,
  "deposit_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "advance_deposit_taggings_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ai_jobs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid,
  "visit_id" uuid,
  "imaging_study_id" uuid,
  "kind" ai_job_kind NOT NULL,
  "target" ai_recognition_target DEFAULT 'visit_note'::ai_recognition_target NOT NULL,
  "status" ai_job_status DEFAULT 'queued'::ai_job_status NOT NULL,
  "source_label" text DEFAULT 'manual'::text NOT NULL,
  "input_text" text,
  "result_text" text,
  "confidence" real DEFAULT 0 NOT NULL,
  "warnings" text[],
  "suggested_next_step" text DEFAULT 'review_result'::text NOT NULL,
  "input_storage_path" text,
  "output_text" text,
  "model_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "reviewed_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ai_jobs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ai_usage_ledger" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "feature" text NOT NULL,
  "privacy_mode" text DEFAULT 'anonymized_cloud'::text NOT NULL,
  "is_byok" boolean DEFAULT false NOT NULL,
  "prompt_tokens" integer DEFAULT 0 NOT NULL,
  "completion_tokens" integer DEFAULT 0 NOT NULL,
  "audio_seconds" integer DEFAULT 0 NOT NULL,
  "estimated_cost_kopecks" bigint DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ai_usage_ledger_pkey" PRIMARY KEY (id),
  CONSTRAINT "ai_usage_ledger_privacy_mode_check" CHECK (privacy_mode = ANY (ARRAY['disabled'::text, 'rf_only'::text, 'anonymized_cloud'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "alternative_treatment_plans" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "variant_name" text NOT NULL,
  "total_cost_rub" numeric(12,2) NOT NULL,
  "is_selected_variant" boolean DEFAULT false NOT NULL,
  "auto_archived" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "alternative_treatment_plans_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "analytics_snapshots" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "snapshot_date" timestamp with time zone NOT NULL,
  "metrics" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "analytics_snapshots_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "anesthesia_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "visit_id" uuid,
  "patient_id" uuid NOT NULL,
  "doctor_id" uuid,
  "technique" text DEFAULT 'infiltration'::text NOT NULL,
  "drug" text DEFAULT 'articaine'::text NOT NULL,
  "drug_brand_name" text DEFAULT 'Ультракаин Д-С'::text NOT NULL,
  "concentration_pct" numeric(4,2) DEFAULT 4.00 NOT NULL,
  "vasoconstrictor" text DEFAULT '1:200000'::text NOT NULL,
  "carpule_volume_ml" numeric(4,2) DEFAULT 1.70 NOT NULL,
  "carpules_administered" numeric(4,2) DEFAULT 1.00 NOT NULL,
  "total_dose_mg" numeric(6,2) NOT NULL,
  "max_allowed_dose_mg" numeric(6,2) NOT NULL,
  "epinephrine_mg" numeric(6,4) DEFAULT 0.0000 NOT NULL,
  "max_epinephrine_mg" numeric(6,4) DEFAULT 0.2000 NOT NULL,
  "aspiration_test_positive" boolean DEFAULT false NOT NULL,
  "tooth_numbers" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "injection_site" text,
  "lot_number" text,
  "expiration_date" date,
  "vitals_pre" jsonb,
  "vitals_intra" jsonb,
  "vitals_post" jsonb,
  "notes" text,
  "complications" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "appointment_action_codes" (
  "code" text NOT NULL,
  "organization_id" uuid NOT NULL,
  "appointment_id" uuid NOT NULL,
  "action" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "appointment_action_codes_pkey" PRIMARY KEY (code),
  CONSTRAINT "appointment_action_codes_action_known" CHECK (action = ANY (ARRAY['confirm'::text, 'cancel'::text, 'reschedule'::text])),
  CONSTRAINT "appointment_action_codes_code_shape" CHECK (char_length(code) >= 8 AND char_length(code) <= 32)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "appointment_waitlists" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "patient_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "preferred_doctor_id" uuid,
  "priority_level" text DEFAULT 'medium'::text NOT NULL,
  "preferred_time_ranges" jsonb,
  "status" text DEFAULT 'waiting'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  "patient_name" text,
  "patient_phone" text,
  "preferred_doctor_name" text,
  CONSTRAINT "appointment_waitlists_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "appointments" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid,
  "doctor_user_id" uuid,
  "assistant_user_id" uuid,
  "chair_id" uuid,
  "status" appointment_status DEFAULT 'planned'::appointment_status NOT NULL,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "reason" text,
  "comment" text,
  "source" appointment_source DEFAULT 'admin'::appointment_source NOT NULL,
  "parent_appointment_id" uuid,
  "stage_index" integer DEFAULT 1,
  "clinical_stage" text,
  "tooth_number" integer,
  "diagnosis_mkb10" text,
  "is_overbooking" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "rebooking_source_visit_id" uuid,
  "rebooking_delta_minutes" integer,
  "attributed_role" character varying(32),
  "attributed_user_id" uuid,
  "attribution_reason" text,
  "treatment_plan_id" uuid,
  "stage_id" uuid,
  "is_training_sandbox" boolean DEFAULT false NOT NULL,
  "has_schedule_conflict" boolean DEFAULT false NOT NULL,
  "conflict_group_id" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "appointments_pkey" PRIMARY KEY (id),
  CONSTRAINT "appointments_time_order_check" CHECK (starts_at < ends_at),
  CONSTRAINT "appointments_assistant_overlap_excl" EXCLUDE USING gist (assistant_user_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (assistant_user_id IS NOT NULL AND (status <> ALL (ARRAY['cancelled'::appointment_status, 'no_show'::appointment_status])) AND is_overbooking = false),
  CONSTRAINT "appointments_chair_overlap_excl" EXCLUDE USING gist (chair_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (chair_id IS NOT NULL AND (status <> ALL (ARRAY['cancelled'::appointment_status, 'no_show'::appointment_status])) AND is_overbooking = false),
  CONSTRAINT "appointments_doctor_overlap_excl" EXCLUDE USING gist (doctor_user_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (doctor_user_id IS NOT NULL AND (status <> ALL (ARRAY['cancelled'::appointment_status, 'no_show'::appointment_status])) AND is_overbooking = false),
  CONSTRAINT "appointments_patient_overlap_excl" EXCLUDE USING gist (patient_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (patient_id IS NOT NULL AND (status <> ALL (ARRAY['cancelled'::appointment_status, 'no_show'::appointment_status])) AND is_overbooking = false)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "attachments" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid,
  "visit_id" uuid,
  "file_name" text NOT NULL,
  "mime_type" text NOT NULL,
  "storage_path" text NOT NULL,
  "sha256" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "attachments_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "actor_user_id" uuid,
  "entity_type" text NOT NULL,
  "entity_id" text NOT NULL,
  "action" text NOT NULL,
  "reason" text,
  "prev_hash" text,
  "entry_hash" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "audit_events_pkey" PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "autoclave_daily_tests" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "autoclave_id" text NOT NULL,
  "test_type" text DEFAULT 'bowie_dick'::text NOT NULL,
  "cycle_temperature_celsius" numeric(5,2) NOT NULL,
  "cycle_pressure_bar" numeric(4,2) NOT NULL,
  "vacuum_leak_rate_mbar_per_min" numeric(5,2),
  "color_change_verified" boolean DEFAULT true NOT NULL,
  "test_result" text DEFAULT 'passed'::text NOT NULL,
  "operator_id" uuid,
  "notes" text,
  "timestamp" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "bactericidal_equipments" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "room_name" text NOT NULL,
  "room_volume_m3" numeric(8,2) NOT NULL,
  "room_area_m2" numeric(8,2),
  "device_brand" text NOT NULL,
  "serial_number" text NOT NULL,
  "device_type" text DEFAULT 'recirculator_closed'::text NOT NULL,
  "lamp_type" text DEFAULT 'TUV 15W / 30W'::text NOT NULL,
  "lamp_count" integer DEFAULT 2 NOT NULL,
  "max_lamp_hours" integer DEFAULT 8000 NOT NULL,
  "total_operating_hours" numeric(8,2) DEFAULT 0.00 NOT NULL,
  "lamp_status" text DEFAULT 'normal'::text NOT NULL,
  "last_lamp_replacement_date" date,
  "is_commissioned" boolean DEFAULT true NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "bactericidal_irradiator_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "equipment_id" uuid NOT NULL,
  "date" date NOT NULL,
  "session_start_time" timestamp with time zone NOT NULL,
  "session_end_time" timestamp with time zone NOT NULL,
  "duration_minutes" integer NOT NULL,
  "operating_mode" text DEFAULT 'continuous_presence'::text NOT NULL,
  "cumulative_hours_after_session" numeric(8,2) NOT NULL,
  "operator_id" uuid,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "bank_statement_transactions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "statement_id" uuid NOT NULL,
  "tx_fingerprint" text NOT NULL,
  "document_number" text NOT NULL,
  "document_date" text NOT NULL,
  "direction" text NOT NULL,
  "amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "payer_name" text DEFAULT ''::text NOT NULL,
  "payer_inn" text,
  "receiver_name" text DEFAULT ''::text NOT NULL,
  "receiver_inn" text,
  "payment_purpose" text DEFAULT ''::text NOT NULL,
  "match_status" text DEFAULT 'unmatched'::text NOT NULL,
  "matched_cash_operation_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "bank_statement_transactions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "bank_statements" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "uploaded_by_user_id" uuid,
  "source_filename" text NOT NULL,
  "source_hash" text NOT NULL,
  "bank_account_number" text DEFAULT ''::text NOT NULL,
  "period_start" text,
  "period_end" text,
  "opening_balance_kopecks" bigint DEFAULT 0 NOT NULL,
  "closing_balance_kopecks" bigint DEFAULT 0 NOT NULL,
  "total_incoming_kopecks" bigint DEFAULT 0 NOT NULL,
  "total_outgoing_kopecks" bigint DEFAULT 0 NOT NULL,
  "transaction_count" integer DEFAULT 0 NOT NULL,
  "matched_count" integer DEFAULT 0 NOT NULL,
  "unmatched_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "bank_statements_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "bi_analytics_snapshots" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "snapshot_date" timestamp with time zone NOT NULL,
  "cohort_ltv_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "plan_funnel_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "chair_utilization_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "doctor_profitability_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "bi_analytics_snapshots_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "bonus_transactions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "amount_points" numeric(12,2) NOT NULL,
  "balance_after_points" numeric(12,2) NOT NULL,
  "type" text NOT NULL,
  "related_payment_id" uuid,
  "related_invoice_id" uuid,
  "related_referral_id" uuid,
  "expires_at" timestamp with time zone,
  "unspent_points" numeric(12,2) DEFAULT 0.00,
  "client_mutation_id" text,
  "description" text NOT NULL,
  "created_by_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cash_box_shifts" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "cash_box_id" uuid NOT NULL,
  "shift_number" integer DEFAULT 1 NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "opened_at" timestamp with time zone DEFAULT now() NOT NULL,
  "closed_at" timestamp with time zone,
  "opened_by_user_id" uuid NOT NULL,
  "closed_by_user_id" uuid,
  "z_report_number" text,
  "z_report_data" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "start_balance_kopecks" bigint DEFAULT 0 NOT NULL,
  "closing_balance_kopecks" bigint,
  "income_total_kopecks" bigint DEFAULT 0 NOT NULL,
  "expense_total_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "cash_box_shifts_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cash_boxes" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "type" text NOT NULL,
  "is_main" boolean DEFAULT false NOT NULL,
  "is_cashless" boolean DEFAULT false NOT NULL,
  "kkm_model" text,
  "kkm_serial_number" text,
  "kkm_active" boolean DEFAULT false NOT NULL,
  "is_locked" boolean DEFAULT false NOT NULL,
  "display_order" integer DEFAULT 1 NOT NULL,
  "branch_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "balance_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "cash_boxes_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cash_expense_reasons" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid,
  "code" integer NOT NULL,
  "name" text NOT NULL,
  "is_locked" boolean DEFAULT false NOT NULL,
  "type" text DEFAULT 'expense'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "cash_expense_reasons_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cash_ledger" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "invoice_id" uuid NOT NULL,
  "payment_method" ledger_payment_method NOT NULL,
  "amount_rub" numeric(12,2) NOT NULL,
  "operator_id" uuid,
  "timestamp" timestamp with time zone DEFAULT now() NOT NULL,
  "amount_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "cash_ledger_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cash_operations" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "cash_box_id" uuid NOT NULL,
  "shift_id" uuid,
  "operation_type" text NOT NULL,
  "reason_id" uuid,
  "reason_code" integer,
  "reason_text" text,
  "operator_id" uuid,
  "operator_name" text,
  "patient_id" uuid,
  "invoice_id" uuid,
  "lab_order_id" uuid,
  "installment_tranche_id" uuid,
  "kkm_doc_number" text,
  "kkm_receipt_url" text,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "balance_before_kopecks" bigint DEFAULT 0 NOT NULL,
  "balance_after_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "cash_operations_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cash_shifts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "opened_by_user_id" uuid NOT NULL,
  "opened_at" timestamp with time zone DEFAULT now() NOT NULL,
  "closed_at" timestamp with time zone,
  "starting_balance" numeric(12,2) NOT NULL,
  "expected_closing_balance" numeric(12,2),
  "actual_closing_balance" numeric(12,2),
  "status" text NOT NULL,
  "discrepancy_reason" text,
  CONSTRAINT "cash_shifts_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "chairs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid NOT NULL,
  "name" text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "equipment" text,
  "specializations" text,
  "working_hours" jsonb,
  "room" text,
  "color" text,
  "default_doctor_id" text,
  CONSTRAINT "chairs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinic_chairs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "color" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "clinic_chairs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinic_encrypted_secrets" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "scope_type" text NOT NULL,
  "scope_id" uuid NOT NULL,
  "secret_key" text NOT NULL,
  "provider_group" text NOT NULL,
  "encrypted_payload" text NOT NULL,
  "encryption_kid" text NOT NULL,
  "masked_hint" text NOT NULL,
  "last_verified_at" timestamp with time zone,
  "last_verify_ok" boolean,
  "last_verify_message" text,
  "updated_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "clinic_encrypted_secrets_pkey" PRIMARY KEY (id),
  CONSTRAINT "uq_clinic_encrypted_secrets_scope_key" UNIQUE (organization_id, scope_type, scope_id, secret_key),
  CONSTRAINT "clinic_encrypted_secrets_scope_type_check" CHECK (scope_type = ANY (ARRAY['org'::text, 'branch'::text, 'workstation'::text, 'user'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinic_hardware_devices" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "preset_id" character varying(64) NOT NULL,
  "name" character varying(255) NOT NULL,
  "vendor" character varying(128) NOT NULL,
  "category" character varying(64) NOT NULL,
  "executable_path" text DEFAULT ''::text NOT NULL,
  "hot_folder_path" text DEFAULT ''::text NOT NULL,
  "protocol" character varying(64) DEFAULT 'hot_folder'::character varying NOT NULL,
  "protocol_template" text DEFAULT ''::text NOT NULL,
  "supported_extensions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "auto_attach_to_visit" boolean DEFAULT true NOT NULL,
  "status" character varying(32) DEFAULT 'untested'::character varying NOT NULL,
  "status_message" text DEFAULT 'Нажмите для проверки связи'::text NOT NULL,
  "last_checked_at" timestamp with time zone,
  "latency_ms" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "clinic_id" uuid,
  "workstation_id" uuid,
  "chair_id" uuid,
  CONSTRAINT "clinic_hardware_devices_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinic_settings_v2" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "scope_type" text NOT NULL,
  "scope_id" uuid NOT NULL,
  "setting_key" text NOT NULL,
  "value_json" jsonb NOT NULL,
  "value_version" integer DEFAULT 1 NOT NULL,
  "updated_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "clinic_settings_v2_pkey" PRIMARY KEY (id),
  CONSTRAINT "uq_clinic_settings_v2_scope_key" UNIQUE (organization_id, scope_type, scope_id, setting_key),
  CONSTRAINT "clinic_settings_v2_scope_type_check" CHECK (scope_type = ANY (ARRAY['org'::text, 'branch'::text, 'workstation'::text, 'user'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinic_workflows" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "trigger" text NOT NULL,
  "active" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "definition" jsonb NOT NULL,
  CONSTRAINT "clinic_workflows_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid,
  "actor_user_id" uuid,
  "user_id" uuid,
  "actor_login" text,
  "event_type" text,
  "action" text,
  "resource_type" text,
  "entity_type" text,
  "resource_id" uuid,
  "entity_id" text,
  "ip_address" text,
  "user_agent" text,
  "meta" jsonb,
  "prev_hash" text,
  "entry_hash" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "clinical_audit_logs_pkey" PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_knowledge_embeddings" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "category" text NOT NULL,
  "title" text NOT NULL,
  "content" text NOT NULL,
  "embedding" jsonb,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "clinical_knowledge_embeddings_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_rules" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "title" text NOT NULL,
  "category" service_category DEFAULT 'other'::service_category NOT NULL,
  "specialty" dental_specialty DEFAULT 'universal'::dental_specialty NOT NULL,
  "action" clinical_rule_action NOT NULL,
  "severity" clinical_rule_severity DEFAULT 'warning'::clinical_rule_severity NOT NULL,
  "owner_role" text NOT NULL,
  "trigger_service_ids_json" text DEFAULT '[]'::text NOT NULL,
  "required_service_ids_json" text DEFAULT '[]'::text NOT NULL,
  "requires_completed_service_ids_json" text DEFAULT '[]'::text NOT NULL,
  "blocked_service_ids_json" text DEFAULT '[]'::text NOT NULL,
  "condition" text,
  "warning_text" text NOT NULL,
  "patient_text" text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "clinical_rules_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_tasks" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "treatment_plan_id" uuid,
  "assigned_doctor_id" uuid,
  "task_type" text NOT NULL,
  "status" clinical_task_status DEFAULT 'pending'::clinical_task_status NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "due_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "clinical_tasks_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_teeth_catalog" (
  "id" integer NOT NULL,
  "code" character varying(8) NOT NULL,
  "name_ru" character varying(128) NOT NULL,
  "type" character varying(8) DEFAULT 'T'::character varying NOT NULL,
  "is_child" boolean DEFAULT false NOT NULL,
  "quoter" integer,
  "order" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "clinical_teeth_catalog_pkey" PRIMARY KEY (id),
  CONSTRAINT "clinical_teeth_catalog_code_key" UNIQUE (code)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinics" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "address" text,
  "phone" text,
  "timezone" text DEFAULT 'Europe/Samara'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "marketing_settings" jsonb,
  "reporting_settings" jsonb,
  "kpp" text,
  "medical_license_annex" text,
  "brand_logo_url" text,
  "stamp_image_url" text,
  "signature_image_url" text,
  "portal_accent_hex" text,
  "working_hours_json" jsonb,
  CONSTRAINT "clinics_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "collaborative_chat_processing_states" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "chat_id" uuid NOT NULL,
  "processing_agent" text,
  "lock_acquired_at" timestamp with time zone,
  "lock_expires_at" timestamp with time zone,
  "last_processed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "collaborative_chat_processing_states_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "commerceml_exported_packages" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "package_id" text NOT NULL,
  "package_kind" text DEFAULT 'shift_export'::text NOT NULL,
  "document_count" integer DEFAULT 0 NOT NULL,
  "total_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "exported_by_user_id" uuid,
  "exported_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "commerceml_exported_packages_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "commerceml_sync_journal" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "sync_id" text NOT NULL,
  "package_id" text,
  "direction" text DEFAULT 'inbound'::text NOT NULL,
  "status" text NOT NULL,
  "processed_count" integer DEFAULT 0 NOT NULL,
  "created_count" integer DEFAULT 0 NOT NULL,
  "updated_count" integer DEFAULT 0 NOT NULL,
  "errors_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "summary_text" text DEFAULT ''::text NOT NULL,
  "actor_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "commerceml_sync_journal_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "communication_campaigns" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "title" text NOT NULL,
  "template_id" uuid,
  "channel" communication_channel NOT NULL,
  "scope" communication_consent_scope DEFAULT 'marketing'::communication_consent_scope NOT NULL,
  "status" communication_campaign_status DEFAULT 'draft'::communication_campaign_status NOT NULL,
  "audience_json" text DEFAULT '{}'::text NOT NULL,
  "audience_snapshot_json" text,
  "scheduled_at" timestamp with time zone,
  "launched_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "created_by_user_id" uuid,
  "launched_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "communication_campaigns_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "communication_events" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "bot_config_id" text DEFAULT 'default'::text NOT NULL,
  "task_id" uuid,
  "patient_id" uuid,
  "actor_user_id" uuid,
  "channel" communication_channel NOT NULL,
  "direction" communication_direction NOT NULL,
  "status" communication_status NOT NULL,
  "message" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "read_at" timestamp with time zone,
  "recording_url" text,
  "duration_seconds" integer,
  "audio_format" text DEFAULT 'audio/mpeg'::text,
  "caller_phone" text,
  "provider_call_id" text,
  "provider_name" text,
  "idempotency_key" text,
  CONSTRAINT "communication_events_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "communication_outbox" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "patient_id" uuid,
  "task_id" uuid,
  "template_id" uuid,
  "campaign_id" uuid,
  "channel" communication_channel NOT NULL,
  "intent" communication_intent NOT NULL,
  "scope" communication_consent_scope DEFAULT 'service'::communication_consent_scope NOT NULL,
  "recipient_address" text NOT NULL,
  "subject" text,
  "body" text NOT NULL,
  "status" communication_outbox_status DEFAULT 'queued'::communication_outbox_status NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "max_attempts" integer DEFAULT 5 NOT NULL,
  "scheduled_at" timestamp with time zone DEFAULT now() NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "locked_at" timestamp with time zone,
  "locked_by" text,
  "sent_at" timestamp with time zone,
  "last_error_class" text,
  "last_error_message" text,
  "provider_message_id" text,
  "segments" integer,
  "delivered_at" timestamp with time zone,
  "receipt_detail" text,
  "dedupe_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "communication_outbox_pkey" PRIMARY KEY (id),
  CONSTRAINT "communication_outbox_org_dedupe_unique" UNIQUE (organization_id, dedupe_key),
  CONSTRAINT "communication_outbox_attempts_sane" CHECK (attempts >= 0 AND max_attempts >= 1 AND max_attempts <= 20)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "communication_settings" (
  "organization_id" uuid NOT NULL,
  "timezone" text DEFAULT 'Europe/Moscow'::text NOT NULL,
  "quiet_hours_start_minute" integer DEFAULT 1260 NOT NULL,
  "quiet_hours_end_minute" integer DEFAULT 540 NOT NULL,
  "defer_service_in_quiet_hours" boolean DEFAULT true NOT NULL,
  "block_marketing_in_quiet_hours" boolean DEFAULT true NOT NULL,
  "daily_limit_per_patient" integer DEFAULT 3 NOT NULL,
  "max_attempts" integer DEFAULT 5 NOT NULL,
  "retry_base_seconds" integer DEFAULT 60 NOT NULL,
  "retry_max_seconds" integer DEFAULT 3600 NOT NULL,
  "channel_fallback_json" text DEFAULT '["telegram","whatsapp","sms","email"]'::text NOT NULL,
  "appointment_reminder_enabled" boolean DEFAULT false NOT NULL,
  "appointment_reminder_lead_hours_json" text DEFAULT '[24]'::text NOT NULL,
  "appointment_reminder_window_minutes" integer DEFAULT 90 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "communication_settings_pkey" PRIMARY KEY (organization_id),
  CONSTRAINT "communication_settings_quiet_hours_range" CHECK (quiet_hours_start_minute >= 0 AND quiet_hours_start_minute <= 1439 AND quiet_hours_end_minute >= 0 AND quiet_hours_end_minute <= 1439),
  CONSTRAINT "communication_settings_reminder_window_sane" CHECK (appointment_reminder_window_minutes >= 5 AND appointment_reminder_window_minutes <= 1440)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "communication_tasks" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "bot_config_id" text DEFAULT 'default'::text NOT NULL,
  "patient_id" uuid NOT NULL,
  "appointment_id" uuid,
  "visit_id" uuid,
  "document_id" uuid,
  "assigned_role" text NOT NULL,
  "channel" communication_channel NOT NULL,
  "intent" communication_intent NOT NULL,
  "status" communication_status DEFAULT 'queued'::communication_status NOT NULL,
  "priority" communication_priority DEFAULT 'normal'::communication_priority NOT NULL,
  "due_at" timestamp with time zone NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "workflow_code" text,
  "last_event_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_error_message" text,
  CONSTRAINT "communication_tasks_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "communication_templates" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "title" text NOT NULL,
  "channel" communication_channel NOT NULL,
  "intent" communication_intent NOT NULL,
  "audience_role" text NOT NULL,
  "body" text NOT NULL,
  "variables_json" text DEFAULT '[]'::text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  CONSTRAINT "communication_templates_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "copilot_hitl_cards" (
  "id" text NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" text NOT NULL,
  "patient_name" text NOT NULL,
  "phone" text NOT NULL,
  "intent" text NOT NULL,
  "urgency" text DEFAULT 'NORMAL'::text NOT NULL,
  "incoming_snippet" text NOT NULL,
  "draft_reply" text NOT NULL,
  "channel" text DEFAULT 'whatsapp'::text NOT NULL,
  "confidence_score" text,
  "action_prompt" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "rejection_reason" text,
  "category" text,
  "metadata" jsonb,
  "is_within_24h_window" text,
  "template_required" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone,
  CONSTRAINT "copilot_hitl_cards_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "copilot_messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL,
  "role" text NOT NULL,
  "content" text NOT NULL,
  "tool_calls" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "copilot_messages_pkey" PRIMARY KEY (id),
  CONSTRAINT "copilot_messages_role_check" CHECK (role = ANY (ARRAY['user'::text, 'assistant'::text, 'system'::text, 'tool'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "copilot_pending_actions" (
  "id" text NOT NULL,
  "session_id" text NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid,
  "tool_name" text NOT NULL,
  "arguments" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "rejection_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "resolved_at" timestamp with time zone,
  CONSTRAINT "copilot_pending_actions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "copilot_sessions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid,
  "patient_id" uuid,
  "active_view" text,
  "summary" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "copilot_sessions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "crm_lead_stage_history" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "lead_id" uuid NOT NULL,
  "from_stage" text,
  "to_stage" text NOT NULL,
  "changed_by_user_id" uuid,
  "duration_seconds" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "crm_lead_stage_history_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "crm_leads" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text,
  "phone" text,
  "source" text,
  "status" text DEFAULT 'new'::text NOT NULL,
  "expected_revenue" numeric(12,2),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "patient_name" text,
  "assigned_doctor_id" uuid,
  "notes" text,
  "stage_entered_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_contacted_at" timestamp with time zone,
  "priority" text DEFAULT 'normal'::text NOT NULL,
  "clinical_tags" jsonb DEFAULT '[]'::jsonb,
  "audio_record_url" text,
  "transcription_snippet" text,
  "drop_reason" text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "patient_id" uuid,
  "appointment_id" uuid,
  "expected_revenue_kopecks" bigint,
  CONSTRAINT "crm_leads_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "crm_leak_detector_leads" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "days_since_last_visit" integer NOT NULL,
  "last_visit_date" timestamp with time zone,
  "last_doctor_id" uuid,
  "last_doctor_name" text,
  "last_specialty" text,
  "uncompleted_plan_sum_rub" numeric(12,2) DEFAULT 0 NOT NULL,
  "has_uncompleted_plan" boolean DEFAULT false NOT NULL,
  "clinical_risk_reason" text NOT NULL,
  "lead_status" text DEFAULT 'new'::text NOT NULL,
  "assigned_admin_user_id" uuid,
  "assigned_admin_name" text,
  "contact_attempts_count" integer DEFAULT 0 NOT NULL,
  "last_contact_at" timestamp with time zone,
  "last_contact_channel" text,
  "last_contact_notes" text,
  "rebooked_appointment_id" uuid,
  "rebooked_date" timestamp with time zone,
  "decline_reason" text,
  "decline_comment" text,
  "ai_reactivation_suggestion" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "crm_leak_detector_leads_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "custom_crm_task_types" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "type_code" text NOT NULL,
  "type_label" text NOT NULL,
  "color_hex" text DEFAULT '#3b82f6'::text NOT NULL,
  "requires_patient_binding" boolean DEFAULT true NOT NULL,
  "default_sla_hours" integer DEFAULT 24 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "custom_crm_task_types_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dadata_geocoded_addresses" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "raw_address" text NOT NULL,
  "fias_id" text NOT NULL,
  "qc_geo" integer DEFAULT 0 NOT NULL,
  "geo_lat" text NOT NULL,
  "geo_lon" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dadata_geocoded_addresses_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dental_lab_orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "treatment_plan_item_id" uuid,
  "fdi_tooth" text,
  "work_type" text DEFAULT 'crown'::text NOT NULL,
  "material" text DEFAULT 'zirconia'::text NOT NULL,
  "shade" text,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "sent_date" timestamp with time zone,
  "planned_fitting_date" timestamp with time zone,
  "delivery_date" timestamp with time zone,
  "lab_cost_amount" numeric(12,2) DEFAULT '0'::numeric NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dental_lab_orders_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_max_bot_configs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "bot_id" text,
  "token_secret_ref" text,
  "webhook_url" text,
  "enabled_features_json" jsonb,
  "staff_routing_json" jsonb,
  "is_active" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  "max_bot_token" text,
  "is_enabled" boolean DEFAULT false NOT NULL,
  CONSTRAINT "dente_max_bot_configs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_telegram_account_configs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "user_id" uuid,
  "phone" text NOT NULL,
  "session_string_encrypted" text,
  "token_secret_ref" text,
  "first_name" text,
  "last_name" text,
  "username" text,
  "avatar_url" text,
  "status" text DEFAULT 'connected'::text NOT NULL,
  "is_2fa_enabled" boolean DEFAULT false NOT NULL,
  "connected_at" timestamp with time zone DEFAULT now(),
  "last_active_at" timestamp with time zone,
  "is_active" boolean DEFAULT true NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dente_telegram_account_configs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_telegram_bot_configs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "bot_config_id" text DEFAULT 'default'::text NOT NULL,
  "mode" dente_telegram_bot_mode DEFAULT 'disabled'::dente_telegram_bot_mode NOT NULL,
  "bot_username" text,
  "own_bot_username" text,
  "token_secret_ref" text,
  "webhook_secret_ref" text,
  "webhook_base_url" text,
  "patient_portal_base_url" text,
  "welcome_image_url" text,
  "visual_card_urls" jsonb,
  "clinic_review_url" text,
  "clinic_maps_url" text,
  "enabled_features_json" text DEFAULT '[]'::text NOT NULL,
  "patient_link_token_ttl_minutes" integer DEFAULT 120 NOT NULL,
  "appointment_reminder_lead_times_hours_json" text DEFAULT '[24]'::text NOT NULL,
  "review_request_delay_hours" integer DEFAULT 2 NOT NULL,
  "post_visit_checkup_delay_hours_json" text DEFAULT '{"extraction":24,"implantation":24,"filling_restoration":48,"endo":48,"surgery":24,"local_anesthesia":24,"hygiene":72,"prosthetics":48,"orthodontics":72,"periodontology":72,"other":48}'::text NOT NULL,
  "allow_voice_intake" boolean DEFAULT false NOT NULL,
  "staff_escalation_channel" text,
  "privacy_mode" dente_telegram_privacy_mode DEFAULT 'no_phi_by_default'::dente_telegram_privacy_mode NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dente_telegram_bot_configs_pkey" PRIMARY KEY (id),
  CONSTRAINT "dente_telegram_bot_configs_org_clinic_config_unique" UNIQUE (organization_id, clinic_id, bot_config_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_telegram_chat_links" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "bot_config_id" text DEFAULT 'default'::text NOT NULL,
  "subject_type" dente_telegram_subject_type NOT NULL,
  "subject_id" uuid NOT NULL,
  "chat_fingerprint" text NOT NULL,
  "chat_transport_ref" text,
  "chat_id_last4" text,
  "status" dente_telegram_chat_link_status DEFAULT 'active'::dente_telegram_chat_link_status NOT NULL,
  "linked_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revoked_at" timestamp with time zone,
  "last_update_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dente_telegram_chat_links_pkey" PRIMARY KEY (id),
  CONSTRAINT "dente_telegram_chat_links_org_config_chat_unique" UNIQUE (organization_id, bot_config_id, chat_fingerprint)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_telegram_link_codes" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "bot_config_id" text DEFAULT 'default'::text NOT NULL,
  "subject_type" dente_telegram_subject_type NOT NULL,
  "subject_id" uuid NOT NULL,
  "code_fingerprint" text NOT NULL,
  "code_last4" text NOT NULL,
  "status" dente_telegram_link_code_status DEFAULT 'pending'::dente_telegram_link_code_status NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by_user_id" uuid,
  CONSTRAINT "dente_telegram_link_codes_pkey" PRIMARY KEY (id),
  CONSTRAINT "dente_telegram_link_codes_org_config_fingerprint_unique" UNIQUE (organization_id, bot_config_id, code_fingerprint)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_telegram_outbox_delivery_receipts" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "bot_config_id" text DEFAULT 'default'::text NOT NULL,
  "outbox_item_id" text NOT NULL,
  "status" dente_telegram_outbox_send_status NOT NULL,
  "outbox_item_json" text,
  "task_id" uuid,
  "event_id" uuid,
  "telegram_message_id" integer,
  "client_mutation_id" text DEFAULT ''::text NOT NULL,
  "warnings_json" text DEFAULT '[]'::text NOT NULL,
  "blocked_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dente_telegram_outbox_delivery_receipts_pkey" PRIMARY KEY (id),
  CONSTRAINT "dente_telegram_outbox_receipts_org_item_mutation_unique" UNIQUE (organization_id, bot_config_id, outbox_item_id, client_mutation_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_telegram_webhook_events" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "update_id" integer NOT NULL,
  "bot_config_id" text DEFAULT 'default'::text NOT NULL,
  "chat_fingerprint" text,
  "update_kind" dente_telegram_update_kind NOT NULL,
  "command" text,
  "status" dente_telegram_webhook_status NOT NULL,
  "action" text NOT NULL,
  "warnings_json" text DEFAULT '[]'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dente_telegram_webhook_events_pkey" PRIMARY KEY (id),
  CONSTRAINT "dente_telegram_webhook_events_org_config_update_unique" UNIQUE (organization_id, bot_config_id, update_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_vk_bot_configs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "bot_config_id" text DEFAULT 'default'::text NOT NULL,
  "group_id" text,
  "group_token" text,
  "token_secret_ref" text,
  "secret_key" text,
  "confirmation_code" text,
  "webhook_url" text,
  "is_enabled" boolean DEFAULT false NOT NULL,
  "is_active" boolean DEFAULT false NOT NULL,
  "enabled_features_json" jsonb,
  "staff_routing_json" jsonb,
  "updated_at" timestamp with time zone DEFAULT now(),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dente_vk_bot_configs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_vk_user_accounts" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid,
  "vk_user_id" text NOT NULL,
  "access_token" text,
  "token_secret_ref" text,
  "first_name" text,
  "last_name" text,
  "screen_name" text,
  "photo_url" text,
  "status" text DEFAULT 'connected'::text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "last_sync_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now(),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dente_vk_user_accounts_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dente_whatsapp_bot_configs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "phone_number_id" text,
  "token_secret_ref" text,
  "webhook_verify_token" text,
  "enabled_features_json" jsonb,
  "staff_routing_json" jsonb,
  "is_active" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  "waba_account_id" text,
  "access_token" text,
  "is_enabled" boolean DEFAULT false NOT NULL,
  "provider" text DEFAULT 'cloud_api'::text NOT NULL,
  "green_api_instance_id" text,
  "green_api_token" text,
  CONSTRAINT "dente_whatsapp_bot_configs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dicom_workbench_bundles" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "series_key" text NOT NULL,
  "patient_id" uuid,
  "study_instance_uid" text,
  "series_instance_uid" text,
  "source_name" text NOT NULL,
  "source_kind" imaging_source_kind NOT NULL,
  "pixel_policy" text DEFAULT 'metadata_and_tool_state_only_no_pixels'::text NOT NULL,
  "manifest" jsonb NOT NULL,
  "warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "client_saved_at" timestamp with time zone,
  "server_saved_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dicom_workbench_bundles_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dms_guarantee_letters" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "contract_id" uuid,
  "patient_id" uuid NOT NULL,
  "patient_full_name" text NOT NULL,
  "patient_birth_date" text,
  "policy_number" text NOT NULL,
  "insurer_key" text DEFAULT 'custom'::text NOT NULL,
  "insurer_name" text NOT NULL,
  "letter_number" text NOT NULL,
  "issue_date" text NOT NULL,
  "valid_from" text NOT NULL,
  "valid_until" text NOT NULL,
  "franchise_pct" numeric(5,2) DEFAULT 0 NOT NULL,
  "franchise_type" text DEFAULT 'percent'::text NOT NULL,
  "program_exclusions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "approved_service_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "approved_teeth_fdi" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "approved_diagnosis_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "curator_full_name" text,
  "curator_phone" text,
  "notes" text DEFAULT ''::text NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "max_coverage_kopecks" bigint DEFAULT 0 NOT NULL,
  "used_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "franchise_fixed_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "dms_guarantee_letters_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "doctor_assistants" (
  "doctor_id" uuid NOT NULL,
  "assistant_id" uuid NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "doctor_commissions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid,
  "specialty" text DEFAULT 'universal'::text,
  "service_category" text,
  "commission_pct" numeric(5,2) DEFAULT '25'::numeric NOT NULL,
  "material_cost_deduction_pct" numeric(5,2) DEFAULT '0'::numeric NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "effective_from" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "doctor_id" uuid,
  "commission_percent" numeric(5,2) DEFAULT '25'::numeric NOT NULL,
  "lab_cost_deduction_pct" numeric(5,2),
  CONSTRAINT "doctor_commissions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "doctor_payment_rewards" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "doctor_id" uuid NOT NULL,
  "type" text NOT NULL,
  "amount_rub" numeric(12,2) NOT NULL,
  "reason" text NOT NULL,
  "payroll_period" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "doctor_payment_rewards_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "doctor_payroll_statements" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "doctor_id" uuid NOT NULL,
  "period" text NOT NULL,
  "category_percent" numeric(5,2) DEFAULT 0 NOT NULL,
  "is_finalized" boolean DEFAULT false NOT NULL,
  "paid_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "gross_revenue_kopecks" bigint DEFAULT 0 NOT NULL,
  "lab_cost_kopecks" bigint DEFAULT 0 NOT NULL,
  "materials_cost_kopecks" bigint DEFAULT 0 NOT NULL,
  "net_payout_kopecks" bigint DEFAULT 0 NOT NULL,
  "net_base_revenue_kopecks" bigint DEFAULT 0 NOT NULL,
  "calculated_piecework_kopecks" bigint DEFAULT 0 NOT NULL,
  "fixed_salary_kopecks" bigint DEFAULT 0 NOT NULL,
  "service_salary_price_kopecks" bigint DEFAULT 0 NOT NULL,
  "bonuses_total_kopecks" bigint DEFAULT 0 NOT NULL,
  "penalties_total_kopecks" bigint DEFAULT 0 NOT NULL,
  "total_accrued_kopecks" bigint DEFAULT 0 NOT NULL,
  "ndfl_13_kopecks" bigint DEFAULT 0 NOT NULL,
  "rko_number" text,
  CONSTRAINT "doctor_payroll_statements_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "doctor_payrolls" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "visit_id" uuid,
  "amount_rub" numeric(12,2) DEFAULT '0'::numeric NOT NULL,
  "description" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "doctor_payrolls_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "doctor_preferences" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "doctor_id" uuid,
  "specialty" text DEFAULT 'therapist'::text NOT NULL,
  "preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "doctor_preferences_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "doctor_shift_rosters" (
  "id" text NOT NULL,
  "organization_id" uuid NOT NULL,
  "doctor_id" text NOT NULL,
  "doctor_name" text NOT NULL,
  "cabinet_id" text,
  "chair_id" text,
  "date_iso" text NOT NULL,
  "start_time" text NOT NULL,
  "end_time" text NOT NULL,
  "role" text,
  "specialty" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "clinic_id" uuid,
  CONSTRAINT "doctor_shift_rosters_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "document_signatures" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "document_id" uuid NOT NULL,
  "patient_id" uuid,
  "signer_role" text DEFAULT 'patient'::text NOT NULL,
  "signer_name" text NOT NULL,
  "signature_type" text DEFAULT 'pep_canvas'::text NOT NULL,
  "signature_svg" text,
  "pep_code_hash" text,
  "document_sha256" text NOT NULL,
  "signed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "document_signatures_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "document_template_categories" (
  "id" integer NOT NULL,
  "name" text NOT NULL,
  "order" integer DEFAULT 100 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "document_template_categories_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "document_template_variables" (
  "token" text NOT NULL,
  "domain" text DEFAULT 'custom'::text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "example_value" text,
  "resolver_path" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "document_template_variables_pkey" PRIMARY KEY (token)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "document_templates" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid,
  "title" text,
  "html_content" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "stomx_id" integer,
  "category_id" integer,
  "name" text,
  "system_alias" text,
  "type" text DEFAULT 'common'::text NOT NULL,
  "content_html" text,
  "is_egisz" boolean DEFAULT false NOT NULL,
  "esia_required" boolean DEFAULT false NOT NULL,
  "is_xray_ids" boolean DEFAULT false NOT NULL,
  "is_block" boolean DEFAULT false NOT NULL,
  "print_config" jsonb,
  CONSTRAINT "document_templates_pkey" PRIMARY KEY (id),
  CONSTRAINT "document_templates_stomx_id_unique" UNIQUE (stomx_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "drill_protocols" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "treatment_plan_id" uuid,
  "tooth_fdi" integer NOT NULL,
  "implant_system" implant_system DEFAULT 'osstem'::implant_system NOT NULL,
  "implant_diameter_mm" real DEFAULT 4 NOT NULL,
  "implant_length_mm" real DEFAULT 10 NOT NULL,
  "misch_class" misch_bone_class DEFAULT 'D2'::misch_bone_class NOT NULL,
  "avg_hu_cortical" real,
  "avg_hu_cancellous" real,
  "avg_hu_apical" real,
  "protocol_json" text DEFAULT '[]'::text NOT NULL,
  "angulation_deg" real,
  "status" drill_protocol_status DEFAULT 'draft'::drill_protocol_status NOT NULL,
  "ct_study_instance_uid" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "drill_protocols_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "drug_interactions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "drug_a_inn_latin" text NOT NULL,
  "drug_b_inn_latin" text NOT NULL,
  "severity" text DEFAULT 'warning'::text NOT NULL,
  "interaction_type" text NOT NULL,
  "clinical_effect_ru" text NOT NULL,
  "mechanism_description" text NOT NULL,
  "management_recommendation" text NOT NULL,
  "evidence_level" text DEFAULT 'established'::text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "egisz_audit_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "sequence_number" bigint NOT NULL,
  "previous_hash" text NOT NULL,
  "current_hash" text NOT NULL,
  "event_type" text NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" text NOT NULL,
  "patient_id" uuid,
  "actor_user_id" uuid,
  "actor_ip_address" text,
  "actor_user_agent" text,
  "payload_json" jsonb,
  "payload_sha256" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "egisz_blank_permissions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "doctor_id" uuid NOT NULL,
  "blank_code" text NOT NULL,
  "blank_title" text NOT NULL,
  "is_allowed" boolean DEFAULT true NOT NULL,
  "patient_opt_out_respect" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "egisz_blank_permissions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "egisz_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid NOT NULL,
  "status" egisz_status_enum DEFAULT 'Pending'::egisz_status_enum NOT NULL,
  "transaction_id" text,
  "error_details" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" uuid NOT NULL,
  CONSTRAINT "egisz_logs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "egisz_multiple_diagnoses" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "main_diagnosis_mkb" text NOT NULL,
  "main_diagnosis_name" text NOT NULL,
  "accompanying_diagnoses_mkb" text NOT NULL,
  "cda_validation_status" text DEFAULT 'cda_r2_valid'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "patient_id" uuid,
  CONSTRAINT "egisz_multiple_diagnoses_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "egisz_outbox" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "visit_id" uuid NOT NULL,
  "document_id" uuid,
  "patient_id" uuid NOT NULL,
  "doctor_id" uuid NOT NULL,
  "doc_type_nsi_code" text DEFAULT '108'::text NOT NULL,
  "status" egisz_outbox_status_enum DEFAULT 'queued'::egisz_outbox_status_enum NOT NULL,
  "payload_xml" text NOT NULL,
  "payload_hash_sha256" text NOT NULL,
  "doctor_signature_pkcs7" text NOT NULL,
  "doctor_cert_serial" text NOT NULL,
  "doctor_cert_subject" text NOT NULL,
  "doctor_signed_at" timestamp with time zone,
  "mo_signature_pkcs7" text,
  "mo_cert_serial" text,
  "mo_cert_subject" text,
  "mo_signed_at" timestamp with time zone,
  "remd_document_id" text,
  "remd_transaction_id" text,
  "attempts" integer DEFAULT 0 NOT NULL,
  "max_attempts" integer DEFAULT 5 NOT NULL,
  "scheduled_at" timestamp with time zone DEFAULT now() NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "locked_at" timestamp with time zone,
  "locked_by" text,
  "last_error_class" text,
  "last_error_message" text,
  "gateway_response_json" jsonb,
  "dedupe_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "electronic_prescription_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "prescription_id" uuid NOT NULL,
  "catalog_drug_id" uuid,
  "item_index" integer DEFAULT 1 NOT NULL,
  "inn_latin" text NOT NULL,
  "dosage_form_latin" text NOT NULL,
  "dosage_dose_concentration" text NOT NULL,
  "dispense_instruction_latin" text NOT NULL,
  "signature_direction_russian" text NOT NULL,
  "quantity_packages" integer DEFAULT 1 NOT NULL,
  "duration_days" integer DEFAULT 7 NOT NULL,
  "frequency_times_per_day" integer DEFAULT 3 NOT NULL,
  "meal_relation" text DEFAULT 'after_meal'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "trade_name" text
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "electronic_prescriptions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "prescribing_doctor_id" uuid NOT NULL,
  "prescription_series" character varying(16) DEFAULT '107-1У'::character varying,
  "prescription_number" character varying(32) NOT NULL,
  "form_type" text DEFAULT 'form_107_1_u'::text NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "validity_period" text DEFAULT 'days_60'::text NOT NULL,
  "is_special_chronic_indication" boolean DEFAULT false NOT NULL,
  "chronic_dispense_frequency_notes" text,
  "patient_full_name" text NOT NULL,
  "patient_birth_date" text NOT NULL,
  "patient_card_number" text NOT NULL,
  "doctor_full_name" text NOT NULL,
  "clinical_diagnosis_mkb10" character varying(16),
  "clinical_diagnosis_description" text,
  "safety_audit_passed" boolean DEFAULT false NOT NULL,
  "safety_audit_snapshot_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "crypto_signature_pkcs7" text,
  "issued_at" timestamp with time zone,
  "expires_at" timestamp with time zone NOT NULL,
  "cancelled_at" timestamp with time zone,
  "cancellation_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "emergency_biohazard_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "incident_date_time" timestamp with time zone DEFAULT now() NOT NULL,
  "victim_staff_id" uuid,
  "victim_full_name" text NOT NULL,
  "victim_role" text NOT NULL,
  "patient_id" uuid,
  "patient_full_name" text,
  "patient_card_number" text,
  "patient_infectious_status" text,
  "injury_type" text DEFAULT 'needle_stick'::text NOT NULL,
  "circumstances" text NOT NULL,
  "first_aid_measures" text NOT NULL,
  "anti_hiv_kit_used" boolean DEFAULT true NOT NULL,
  "blood_sampled_for_testing" boolean DEFAULT true NOT NULL,
  "arv_prophylaxis_recommended" boolean DEFAULT false NOT NULL,
  "arv_prophylaxis_started_within_72h" boolean DEFAULT false NOT NULL,
  "arv_drugs_prescribed" text,
  "chief_physician_notified" boolean DEFAULT true NOT NULL,
  "act_sanpin_number" text,
  "responsible_doctor_id" uuid,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "external_schedule_action_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "external_provider" text NOT NULL,
  "action_type" text NOT NULL,
  "patient_name" text NOT NULL,
  "appointment_slot" text NOT NULL,
  "status" text DEFAULT 'success'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "external_schedule_action_logs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "family_groups" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text,
  "head_patient_id" uuid,
  "balance" numeric(12,2) DEFAULT 0.00 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "group_name" text DEFAULT ''::text NOT NULL,
  "primary_patient_id" uuid,
  "updated_at" timestamp with time zone DEFAULT now(),
  "balance_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "family_groups_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "fiscal_receipt_queue" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "payment_id" uuid,
  "visit_id" uuid,
  "receipt_type" character varying(32) NOT NULL,
  "status" character varying(32) DEFAULT 'pending_print'::character varying NOT NULL,
  "payload_json" jsonb NOT NULL,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "printed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "client_mutation_id" text,
  CONSTRAINT "fiscal_receipt_queue_pkey" PRIMARY KEY (id),
  CONSTRAINT "fiscal_receipt_queue_org_client_mutation_unique" UNIQUE (organization_id, client_mutation_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "general_cleaning_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "cleaning_type" text DEFAULT 'general'::text NOT NULL,
  "scheduled_date" date NOT NULL,
  "actual_date_time" timestamp with time zone DEFAULT now() NOT NULL,
  "room_name" text NOT NULL,
  "treated_area_m2" numeric(8,2) NOT NULL,
  "disinfectant_name" text NOT NULL,
  "active_ingredient" text,
  "solution_concentration_percent" numeric(5,2) NOT NULL,
  "application_method" text DEFAULT 'wiping'::text NOT NULL,
  "exposure_time_minutes" integer NOT NULL,
  "uv_irradiation_minutes" integer DEFAULT 30 NOT NULL,
  "ventilation_minutes" integer DEFAULT 15 NOT NULL,
  "operator_id" uuid,
  "inspector_id" uuid,
  "status" text DEFAULT 'completed'::text NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "generated_documents" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "kind" document_kind NOT NULL,
  "status" document_status DEFAULT 'draft'::document_status NOT NULL,
  "title" text NOT NULL,
  "storage_path" text,
  "tax_year" integer,
  "tax_payer_inn" text,
  "payload_json" text,
  "tax_payment_snapshot_json" text,
  "tax_xml_source_snapshot" jsonb,
  "tax_xml_snapshot" jsonb,
  "signature_attestation" jsonb,
  "signature_svg" text,
  "crypto_signature_pkcs7" text,
  "void_attestation" jsonb,
  "release_journal_entry" jsonb,
  "issued_at" timestamp with time zone,
  "issued_snapshot_sha256" text,
  "issued_snapshot_created_at" timestamp with time zone,
  "issued_by_user_id" uuid,
  "voided_at" timestamp with time zone,
  "voided_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "cda_xml_snapshot" text,
  "cda_xml_sha256" text,
  "cda_template_oid" text,
  "cda_document_version" integer DEFAULT 1,
  "doctor_signature_pkcs7" text,
  "doctor_cert_serial" text,
  "doctor_cert_subject" text,
  "doctor_signed_at" timestamp with time zone,
  "mo_signature_pkcs7" text,
  "mo_cert_serial" text,
  "mo_cert_subject" text,
  "mo_signed_at" timestamp with time zone,
  "egisz_outbox_id" uuid,
  "total_amount_kopecks" bigint,
  CONSTRAINT "generated_documents_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "gift_certificates" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "serial_number" text NOT NULL,
  "purchaser_patient_id" uuid,
  "purchaser_name" text,
  "recipient_patient_id" uuid,
  "recipient_name" text,
  "recipient_phone" text,
  "status" text DEFAULT 'active'::text NOT NULL,
  "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "notes" text,
  "related_payment_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "nominal_kopecks" bigint DEFAULT 0 NOT NULL,
  "initial_balance_kopecks" bigint DEFAULT 0 NOT NULL,
  "current_balance_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "gift_certificates_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "idempotency_keys" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "clinic_id" uuid NOT NULL,
  "key" text NOT NULL,
  "status" text DEFAULT 'in_flight'::text NOT NULL,
  "payload_hash" text,
  "response_body" jsonb,
  "response_code" integer DEFAULT 200 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "locked_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "imaging_annotations" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "study_id" uuid NOT NULL,
  "series_id" uuid,
  "patient_id" uuid NOT NULL,
  "tooth_code" text,
  "annotation_type" text NOT NULL,
  "coordinates" jsonb NOT NULL,
  "measurements" jsonb,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "imaging_annotations_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "imaging_instances" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "series_id" uuid NOT NULL,
  "dicom_sop_instance_uid" text NOT NULL,
  "instance_number" integer,
  "sop_class_uid" text,
  "storage_path" text NOT NULL,
  "rows" integer,
  "columns" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "sop_instance_uid" text,
  "slice_location" real,
  "storage_key" text,
  "file_size_bytes" bigint,
  "window_center" real,
  "window_width" real,
  "cols" integer,
  CONSTRAINT "imaging_instances_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "imaging_series" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "study_id" uuid NOT NULL,
  "dicom_series_uid" text NOT NULL,
  "series_number" integer,
  "modality" text,
  "body_part_examined" text,
  "series_description" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "imaging_series_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "imaging_studies" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid,
  "visit_id" uuid,
  "kind" imaging_study_kind NOT NULL,
  "title" text NOT NULL,
  "tooth_code" text,
  "region" text,
  "captured_at" timestamp with time zone NOT NULL,
  "source_kind" imaging_source_kind NOT NULL,
  "source_name" text NOT NULL,
  "status" imaging_study_status DEFAULT 'available'::imaging_study_status NOT NULL,
  "ai_summary" text,
  "storage_path" text,
  "dicom_study_uid" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "doctor_id" uuid,
  "study_instance_uid" text,
  "series_instance_uid" text,
  "modality" text,
  "series_description" text,
  "study_date" text,
  "slice_count" integer,
  "dimensions" text,
  "voxel_spacing" text,
  "file_size_bytes" bigint,
  "binding_status" text DEFAULT 'unassigned'::text NOT NULL,
  "binding_confidence" integer DEFAULT 0 NOT NULL,
  "dicom_patient_name" text,
  "dicom_patient_id" text,
  "dicom_birth_date" text,
  CONSTRAINT "imaging_studies_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "imaging_viewer_sessions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "study_id" uuid NOT NULL,
  "patient_id" uuid,
  "visit_id" uuid,
  "state" jsonb NOT NULL,
  "annotations" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "client_saved_at" timestamp with time zone,
  "server_saved_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "imaging_viewer_sessions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "implant_catalog_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "brand" text DEFAULT 'osstem'::text NOT NULL,
  "line_name" text NOT NULL,
  "platform_diameter_mm" numeric(4,2) NOT NULL,
  "body_diameter_mm" numeric(4,2) NOT NULL,
  "length_mm" numeric(4,2) NOT NULL,
  "connection_type" text DEFAULT 'conical_morse_taper'::text NOT NULL,
  "recommended_max_torque_ncm" integer DEFAULT 45 NOT NULL,
  "smartpeg_type" text DEFAULT 'Type 04'::text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "implant_isq_measurements" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "installation_id" uuid NOT NULL,
  "measured_by_doctor_id" uuid,
  "visit_id" uuid,
  "measured_at" timestamp with time zone DEFAULT now() NOT NULL,
  "days_post_op" integer DEFAULT 0 NOT NULL,
  "isq_mesiodistal" integer NOT NULL,
  "isq_buccolingual" integer NOT NULL,
  "isq_distopalatal" integer,
  "isq_mean" numeric(5,2) NOT NULL,
  "isq_anisotropy_delta" integer DEFAULT 0 NOT NULL,
  "stability_status" text DEFAULT 'primary_mechanical_adequate'::text NOT NULL,
  "recommended_loading_decision" text NOT NULL,
  "is_biological_dip_detected" boolean DEFAULT false NOT NULL,
  "smartpeg_code" text,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "import_batches" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "source_name" text NOT NULL,
  "status" text NOT NULL,
  "total_rows" integer DEFAULT 0 NOT NULL,
  "imported_rows" integer DEFAULT 0 NOT NULL,
  "skipped_rows" integer DEFAULT 0 NOT NULL,
  "warning_rows" integer DEFAULT 0 NOT NULL,
  "blocked_rows" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "import_batches_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ingested_patients_mapping" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "source_id" uuid NOT NULL,
  "external_id" text NOT NULL,
  "local_patient_id" uuid,
  "confidence_score" numeric(5,4),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ingested_patients_mapping_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ingestion_sources" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "type" ingestion_source_type NOT NULL,
  "status" ingestion_status DEFAULT 'pending'::ingestion_status NOT NULL,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ingestion_sources_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "installment_contracts" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "treatment_plan_id" uuid,
  "contract_number" text NOT NULL,
  "months_count" integer NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "signed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "total_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "down_payment_kopecks" bigint DEFAULT 0 NOT NULL,
  "paid_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "remaining_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "invoice_id" uuid,
  CONSTRAINT "installment_contracts_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "installment_tranches" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "contract_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "tranche_number" integer NOT NULL,
  "due_date" timestamp with time zone NOT NULL,
  "paid_at" timestamp with time zone,
  "is_paid" boolean DEFAULT false NOT NULL,
  "cash_operation_id" uuid,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "paid_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "installment_tranches_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "insurance_contracts" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "company_name" text NOT NULL,
  "policy_number_mask" text,
  "coverage_therapy_pct" numeric(5,2) DEFAULT '0'::numeric NOT NULL,
  "coverage_surgery_pct" numeric(5,2) DEFAULT '0'::numeric NOT NULL,
  "coverage_ortho_pct" numeric(5,2) DEFAULT '0'::numeric NOT NULL,
  "coverage_hygiene_pct" numeric(5,2) DEFAULT '0'::numeric NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "patient_franchise_pct" numeric(5,2) DEFAULT 0 NOT NULL,
  "requires_guarantee_letter" boolean DEFAULT true NOT NULL,
  "annual_limit_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "insurance_contracts_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "intraoral_scan_sessions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "lab_order_id" uuid,
  "vendor" text NOT NULL,
  "scanner_model" text,
  "upper_jaw_master_path" text,
  "upper_jaw_master_url" text,
  "upper_jaw_preview_path" text,
  "upper_jaw_preview_url" text,
  "lower_jaw_master_path" text,
  "lower_jaw_master_url" text,
  "lower_jaw_preview_path" text,
  "lower_jaw_preview_url" text,
  "buccal_bite_1_path" text,
  "buccal_bite_2_path" text,
  "pre_op_jaw_path" text,
  "scanbody_path" text,
  "occlusion_matrix" jsonb,
  "is_occlusion_pre_aligned" boolean DEFAULT false NOT NULL,
  "screenshot_front_url" text,
  "screenshot_upper_url" text,
  "screenshot_lower_url" text,
  "screenshot_occlusion_url" text,
  "preparation_teeth_fdi" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "implant_teeth_fdi" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "materials_planned" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "vita_shade" text,
  "status" text DEFAULT 'ready'::text NOT NULL,
  "error_message" text,
  "captured_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "intraoral_scan_sessions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "stock_quantity" numeric(10,3) DEFAULT 0,
  "critical_threshold" numeric(10,3) DEFAULT '0'::numeric,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  "sku" text,
  "barcode" text,
  "category" text DEFAULT 'material'::text NOT NULL,
  "unit" text DEFAULT 'шт'::text NOT NULL,
  "current_qty" numeric(10,3) DEFAULT '0'::numeric NOT NULL,
  "min_qty" numeric(10,3) DEFAULT '0'::numeric NOT NULL,
  "price_per_unit" numeric(10,2),
  "notes" text,
  "lot_number" text,
  "expiration_date" date,
  "package_multiplier" numeric(10,3) DEFAULT 1.000,
  "is_overhead" boolean DEFAULT false NOT NULL,
  "price_per_unit_kopecks" bigint DEFAULT 0 NOT NULL,
  "unit_cost_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "inventory_items_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_supplier_invoice_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "invoice_id" uuid NOT NULL,
  "inventory_item_id" uuid,
  "item_name" text NOT NULL,
  "category" text,
  "unit" text DEFAULT 'шт'::text NOT NULL,
  "quantity" numeric(12,4) DEFAULT 1.0000 NOT NULL,
  "unit_price_kopecks" bigint DEFAULT 0 NOT NULL,
  "vat_rate" integer DEFAULT 0 NOT NULL,
  "line_total_kopecks" bigint DEFAULT 0 NOT NULL,
  "batch_number" text,
  "expiration_date" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "inventory_supplier_invoice_items_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_supplier_invoices" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "invoice_number" text NOT NULL,
  "supplier_name" text NOT NULL,
  "supplier_inn" text,
  "invoice_date" text NOT NULL,
  "status" text DEFAULT 'posted'::text NOT NULL,
  "warehouse_id" uuid,
  "total_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "vat_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "notes" text,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "inventory_supplier_invoices_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_transactions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "visit_id" uuid,
  "inventory_item_id" uuid,
  "quantity_changed" numeric(10,3),
  "transaction_type" text DEFAULT 'receipt'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid,
  "item_id" uuid,
  "qty" numeric(10,3),
  "notes" text,
  "batch_id" uuid,
  "warehouse_id" uuid,
  "is_overdraft" boolean DEFAULT false,
  "metadata" jsonb,
  "unit_cost_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "inventory_transactions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_transfer_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "transfer_id" uuid NOT NULL,
  "inventory_item_id" uuid NOT NULL,
  "quantity_sent" numeric(10,3) NOT NULL,
  "quantity_received" numeric(10,3) DEFAULT '0'::numeric,
  "quantity_damaged" numeric(10,3) DEFAULT '0'::numeric,
  "notes" text,
  CONSTRAINT "inventory_transfer_items_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_transfers" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "sender_organization_id" uuid NOT NULL,
  "receiver_organization_id" uuid NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "inventory_transfers_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "invoice_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "invoice_id" uuid NOT NULL,
  "price_list_item_id" uuid,
  "name" text NOT NULL,
  "quantity" numeric(10,2) DEFAULT '1'::numeric NOT NULL,
  "unit_price_kopecks" bigint DEFAULT 0 NOT NULL,
  "discount_percent" numeric(5,2) DEFAULT '0'::numeric NOT NULL,
  "total_price_kopecks" bigint DEFAULT 0 NOT NULL,
  "service_code" text,
  "tooth_code" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "invoice_items_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "lab_order_id" uuid NOT NULL,
  "tooth_fdi" integer NOT NULL,
  "restoration_type" text DEFAULT 'crown_monolithic'::text NOT NULL,
  "material" text DEFAULT 'zirconia_multilayer_gradient'::text NOT NULL,
  "shade_system" text DEFAULT 'VITA_CLASSICAL'::text NOT NULL,
  "shade_final" text DEFAULT 'A2'::text NOT NULL,
  "shade_stump" text,
  "shade_gingiva" text,
  "translucency_level" text DEFAULT 'HT'::text,
  "cement_gap_microns" integer DEFAULT 30,
  "extra_margin_gap_microns" integer DEFAULT 10,
  "minimal_thickness_mm" numeric(4,2) DEFAULT 0.60,
  "implant_system" text,
  "implant_platform_diameter_mm" numeric(4,2),
  "ti_base_height_mm" numeric(4,2),
  "mesh_triangle_count" integer,
  "mesh_surface_area_mm2" numeric(10,2),
  "mesh_volume_mm3" numeric(10,2),
  "mesh_bbox_mm" jsonb,
  "is_manifold" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "price_kopecks" bigint DEFAULT 0 NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_order_events" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "lab_order_id" uuid NOT NULL,
  "milestone" text NOT NULL,
  "actor_type" text DEFAULT 'clinic_doctor'::text NOT NULL,
  "actor_id" uuid,
  "actor_name" text NOT NULL,
  "notes" text,
  "barcode_scanned" text,
  "photo_urls" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "cad_preview_glb_url" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_orders" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "doctor_id" uuid,
  "secure_token" text NOT NULL,
  "tooth_fdi" text,
  "material" text,
  "color_vita" text,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "due_date" timestamp with time zone,
  "clinical_notes" text,
  "lab_comments" text,
  "attached_image_url" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  "doctor_name" text,
  "sent_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "is_locked_installed" boolean DEFAULT false NOT NULL,
  "installed_at" timestamp with time zone,
  "paid_from_cash_operation_id" uuid,
  "is_warranty" boolean DEFAULT false NOT NULL,
  "laboratory_name" text,
  "treatment_plan_id" uuid,
  "appointment_id" uuid,
  "stage" text,
  "price_kopecks" bigint DEFAULT 0 NOT NULL,
  "lab_cost_kopecks" bigint DEFAULT 0 NOT NULL,
  "order_number" text,
  "fitting_appointment_id" uuid,
  "parent_lab_order_id" uuid,
  "laboratory_id" uuid,
  "warranty_liability_type" text,
  "remake_reason" text,
  CONSTRAINT "lab_orders_pkey" PRIMARY KEY (id),
  CONSTRAINT "lab_orders_secure_token_unique" UNIQUE (secure_token),
  CONSTRAINT "lab_orders_status_check" CHECK (status = ANY (ARRAY['draft'::text, 'sent'::text, 'in_progress'::text, 'ready'::text, 'ready_in_clinic'::text, 'fitting'::text, 'fitted'::text, 'refitting'::text, 'shipped'::text, 'received'::text, 'completed'::text, 'cancelled'::text, 'rejected_remake'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "landing_field_mappings" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "landing_provider" text DEFAULT 'flexbe'::text NOT NULL,
  "form_name" text NOT NULL,
  "incoming_field_key" text NOT NULL,
  "mapped_crm_target" text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "landing_field_mappings_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "mdlp_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "sgtin" text NOT NULL,
  "gtin" text NOT NULL,
  "serial_number" text NOT NULL,
  "raw_barcode" text NOT NULL,
  "trade_name" text NOT NULL,
  "inn" text,
  "series" text,
  "expiration_date" text,
  "status" text DEFAULT 'in_stock'::text NOT NULL,
  "disposed_at" timestamp with time zone,
  "disposal_reason" text,
  "disposal_type" text DEFAULT '13'::text,
  "patient_id" uuid,
  "visit_id" uuid,
  "doctor_id" uuid,
  "crpt_receipt_number" text,
  "schema_10560_xml" text,
  "schema_10560_json" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "warehouse_id" uuid,
  "inventory_item_id" uuid,
  "batch_id" uuid,
  "inventory_transaction_id" uuid,
  "cost_kopecks" bigint
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "mdlp_outbox" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "entity_type" text DEFAULT 'visit'::text NOT NULL,
  "entity_id" uuid,
  "document_type" text DEFAULT '10560'::text NOT NULL,
  "idempotency_key" character varying(128) NOT NULL,
  "payload" jsonb NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "max_attempts" integer DEFAULT 5 NOT NULL,
  "next_retry_at" timestamp with time zone DEFAULT now() NOT NULL,
  "locked_at" timestamp with time zone,
  "locked_by" text,
  "last_error" text,
  "crpt_operation_id" character varying(128),
  "crpt_response_payload" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "mdlp_outbox_pkey" PRIMARY KEY (id),
  CONSTRAINT "mdlp_outbox_idempotency_key_key" UNIQUE (idempotency_key)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "medflex_doctor_mappings" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "staff_id" uuid NOT NULL,
  "external_doctor_id" text NOT NULL,
  "is_sync_enabled" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "medflex_doctor_mappings_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "medflex_integrations" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_external_id" text NOT NULL,
  "api_key" text DEFAULT ''::text NOT NULL,
  "webhook_secret" text DEFAULT ''::text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "auto_confirm_bookings" boolean DEFAULT true NOT NULL,
  "default_chair_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "medflex_integrations_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "medflex_webhook_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "event_type" text NOT NULL,
  "delivery_id" text NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" text DEFAULT 'processed'::text NOT NULL,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "medflex_webhook_logs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "medical_waste_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "operation_type" text DEFAULT 'accumulation'::text NOT NULL,
  "log_date" timestamp with time zone DEFAULT now() NOT NULL,
  "waste_class" text DEFAULT 'class_B'::text NOT NULL,
  "waste_description" text NOT NULL,
  "package_type" text DEFAULT 'yellow_bag'::text NOT NULL,
  "package_count" integer DEFAULT 1 NOT NULL,
  "weight_kg" numeric(8,3) NOT NULL,
  "volume_liters" numeric(8,2),
  "disinfection_method" text DEFAULT 'chemical_soaking'::text NOT NULL,
  "disinfectant_used" text,
  "disposal_company" text,
  "contract_number" text,
  "transfer_act_number" text,
  "responsible_staff_id" uuid,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "messenger_inbound_events" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "channel" text DEFAULT 'telegram'::text NOT NULL,
  "patient_id" uuid,
  "external_chat_id" text NOT NULL,
  "message_text" text,
  "event_kind" text NOT NULL,
  "raw_payload" jsonb,
  "processed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "external_id" text,
  "chat_id" uuid,
  CONSTRAINT "messenger_inbound_events_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_bundle_sources" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "bundle_id" uuid NOT NULL,
  "run_id" uuid,
  "source_key" text NOT NULL,
  "source_kind" text NOT NULL,
  "detected_entity_kind" text DEFAULT 'unknown'::text NOT NULL,
  "load_order" integer DEFAULT 100 NOT NULL,
  "estimated_rows" integer DEFAULT 0 NOT NULL,
  "profile_json" jsonb,
  "upload_path" text,
  "sha256" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "migration_bundle_sources_pkey" PRIMARY KEY (id),
  CONSTRAINT "uq_migration_bundle_sources_bundle_key" UNIQUE (bundle_id, source_key),
  CONSTRAINT "migration_bundle_sources_source_kind_check" CHECK (source_kind = ANY (ARRAY['table'::text, 'imaging_study'::text, 'document_blob'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_bundles" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "title" text NOT NULL,
  "detected_vendor_code" text,
  "connector_kind" text NOT NULL,
  "sync_mode" text DEFAULT 'initial'::text NOT NULL,
  "parent_bundle_id" uuid,
  "spec_json" jsonb,
  "fk_graph_json" jsonb,
  "confidence_route" text DEFAULT 'human_quiz'::text NOT NULL,
  "overall_confidence" real DEFAULT 0 NOT NULL,
  "clarification_answers_json" jsonb,
  "llm_telemetry_json" jsonb,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "started_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "migration_bundles_pkey" PRIMARY KEY (id),
  CONSTRAINT "migration_bundles_confidence_route_check" CHECK (confidence_route = ANY (ARRAY['autopilot'::text, 'human_quiz'::text, 'expert_table'::text])),
  CONSTRAINT "migration_bundles_connector_kind_check" CHECK (connector_kind = ANY (ARRAY['file_bundle'::text, 'mssql_ro'::text, 'firebird_ro'::text, 'postgres_ro'::text, 'mysql_ro'::text, 'odata_1c'::text, 'cloud_api'::text])),
  CONSTRAINT "migration_bundles_status_check" CHECK (status = ANY (ARRAY['draft'::text, 'analyzing'::text, 'needs_clarification'::text, 'ready_for_commit'::text, 'running'::text, 'completed'::text, 'completed_with_quarantine'::text, 'failed'::text, 'rolled_back'::text])),
  CONSTRAINT "migration_bundles_sync_mode_check" CHECK (sync_mode = ANY (ARRAY['initial'::text, 'delta_cutover'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_delta_watermarks" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "source_system" text NOT NULL,
  "source_table" text NOT NULL,
  "entity_kind" text NOT NULL,
  "last_bundle_id" uuid,
  "high_watermark_ts" timestamp with time zone,
  "high_watermark_id" text,
  "synced_row_count" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "migration_delta_watermarks_pkey" PRIMARY KEY (id),
  CONSTRAINT "uq_migration_delta_watermarks_org_src_tbl" UNIQUE (organization_id, source_system, source_table)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_entity_links" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "entity_kind" migration_entity_kind NOT NULL,
  "source_system" text NOT NULL,
  "source_entity_id" text NOT NULL,
  "natural_key" text,
  "target_entity_id" uuid NOT NULL,
  "created_by_run_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_synced_hash" text,
  "last_synced_at" timestamp with time zone,
  "last_updated_by_run_id" uuid,
  CONSTRAINT "migration_entity_links_pkey" PRIMARY KEY (id),
  CONSTRAINT "migration_entity_links_source_unique" UNIQUE (organization_id, entity_kind, source_system, source_entity_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_quarantine_records" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "run_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "staging_record_id" uuid,
  "entity_kind" migration_entity_kind DEFAULT 'unknown'::migration_entity_kind NOT NULL,
  "reason" migration_quarantine_reason NOT NULL,
  "blocking" boolean DEFAULT true NOT NULL,
  "field_path" text,
  "message" text NOT NULL,
  "suggested_fix" text,
  "resolution" migration_quarantine_resolution DEFAULT 'open'::migration_quarantine_resolution NOT NULL,
  "resolved_at" timestamp with time zone,
  "resolved_by_user_id" uuid,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "migration_quarantine_records_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_reconciliations" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "run_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "generated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "balanced" boolean NOT NULL,
  "checks_json" jsonb NOT NULL,
  "entity_breakdown_json" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "source_money_total_kopecks" bigint,
  "loaded_money_total_kopecks" bigint,
  "quarantined_money_total_kopecks" bigint,
  CONSTRAINT "migration_reconciliations_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_runs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "source_name" text NOT NULL,
  "source_kind" migration_source_kind NOT NULL,
  "source_fingerprint" text,
  "source_bytes" integer,
  "detected_encoding" text,
  "encoding_confidence" real,
  "vendor_profile" text,
  "status" migration_run_status DEFAULT 'draft'::migration_run_status NOT NULL,
  "dry_run" boolean DEFAULT true NOT NULL,
  "source_rows" integer DEFAULT 0 NOT NULL,
  "staged_rows" integer DEFAULT 0 NOT NULL,
  "loaded_rows" integer DEFAULT 0 NOT NULL,
  "updated_rows" integer DEFAULT 0 NOT NULL,
  "duplicate_rows" integer DEFAULT 0 NOT NULL,
  "quarantined_rows" integer DEFAULT 0 NOT NULL,
  "skipped_rows" integer DEFAULT 0 NOT NULL,
  "mapping_json" jsonb,
  "llm_calls" integer DEFAULT 0 NOT NULL,
  "llm_rejected_suggestions" integer DEFAULT 0 NOT NULL,
  "started_by_user_id" uuid,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "error_class" text,
  "error_message" text,
  "phase" text,
  "worker_id" text,
  "heartbeat_at" timestamp with time zone,
  "queued_at" timestamp with time zone,
  "upload_path" text,
  "upload_file_name" text,
  "progress_total" integer DEFAULT 0 NOT NULL,
  "progress_done" integer DEFAULT 0 NOT NULL,
  "resume_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "bundle_id" uuid,
  "sync_mode" text DEFAULT 'initial'::text NOT NULL,
  "source_money_total_kopecks" bigint,
  "source_advances_kopecks" bigint,
  "source_debts_kopecks" bigint,
  CONSTRAINT "migration_runs_pkey" PRIMARY KEY (id),
  CONSTRAINT "migration_runs_counters_nonnegative" CHECK (source_rows >= 0 AND staged_rows >= 0 AND loaded_rows >= 0 AND updated_rows >= 0 AND duplicate_rows >= 0 AND quarantined_rows >= 0 AND skipped_rows >= 0 AND llm_calls >= 0 AND llm_rejected_suggestions >= 0),
  CONSTRAINT "migration_runs_progress_sane" CHECK (progress_total >= 0 AND progress_done >= 0 AND progress_done <= progress_total AND resume_count >= 0),
  CONSTRAINT "migration_runs_sync_mode_check" CHECK (sync_mode = ANY (ARRAY['initial'::text, 'delta_cutover'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_staging_records" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "run_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "entity_kind" migration_entity_kind DEFAULT 'unknown'::migration_entity_kind NOT NULL,
  "source_table" text DEFAULT ''::text NOT NULL,
  "source_row_number" integer NOT NULL,
  "raw_json" jsonb NOT NULL,
  "raw_hash" text NOT NULL,
  "natural_key" text,
  "normalized_json" jsonb,
  "lineage_json" jsonb,
  "status" migration_staging_status DEFAULT 'pending'::migration_staging_status NOT NULL,
  "target_entity_id" uuid,
  "confidence" real DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "migration_staging_records_pkey" PRIMARY KEY (id),
  CONSTRAINT "migration_staging_row_unique" UNIQUE (run_id, source_table, source_row_number),
  CONSTRAINT "migration_staging_confidence_range" CHECK (confidence >= 0::double precision AND confidence <= 1::double precision),
  CONSTRAINT "migration_staging_loaded_has_target" CHECK ((status = ANY (ARRAY['loaded'::migration_staging_status, 'updated'::migration_staging_status])) AND target_entity_id IS NOT NULL OR (status <> ALL (ARRAY['loaded'::migration_staging_status, 'updated'::migration_staging_status])))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "migration_templates" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "source_system_name" text NOT NULL,
  "mapping_json" jsonb NOT NULL,
  "is_approved" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "migration_templates_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "mkb_categories" (
  "id" character varying(32) NOT NULL,
  "parent_id" character varying(32),
  "code" character varying(32) NOT NULL,
  "name" text NOT NULL,
  "is_dental_specialty" boolean DEFAULT false NOT NULL,
  "order" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "mkb_categories_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "organizations" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "name" text NOT NULL,
  "login_id" text,
  "password_hash" text,
  "inn" text,
  "kpp" text,
  "ogrn" text,
  "legal_address" text,
  "medical_license_number" text,
  "medical_license_issued_at" text,
  "medical_license_issuer" text,
  "email" text,
  "website" text,
  "bank_details" text,
  "signatory_name" text,
  "signatory_title" text,
  "clinic_mode" text DEFAULT 'one_chair'::text NOT NULL,
  "clinic_schedule" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "has_payroll_module" boolean DEFAULT true NOT NULL,
  "has_marketing_module" boolean DEFAULT true NOT NULL,
  "has_analytics_module" boolean DEFAULT true NOT NULL,
  "has_inventory_module" boolean DEFAULT true NOT NULL,
  "has_orthodontics" boolean DEFAULT true NOT NULL,
  "has_tasks" boolean DEFAULT true NOT NULL,
  "has_reclamations" boolean DEFAULT true NOT NULL,
  "ai_enable_treatment_plan" boolean DEFAULT true NOT NULL,
  "ai_enable_recommendations" boolean DEFAULT true NOT NULL,
  "ai_enable_documents" boolean DEFAULT true NOT NULL,
  "workspace_feature_flags" jsonb,
  "patient_creation_rules" jsonb,
  "has_assistants" boolean DEFAULT true NOT NULL,
  "has_multiple_chairs" boolean DEFAULT true NOT NULL,
  "has_dental_lab" boolean DEFAULT true NOT NULL,
  "has_insurance_co_pay" boolean DEFAULT true NOT NULL,
  "has_installments" boolean DEFAULT true NOT NULL,
  "workspace_preset" text DEFAULT 'enterprise'::text NOT NULL,
  "onboarding_completed" boolean DEFAULT false NOT NULL,
  "sberbank_webhook_secret" text,
  "sbp_webhook_secret" text,
  "sber_pos_webhook_secret" text,
  CONSTRAINT "organizations_pkey" PRIMARY KEY (id),
  CONSTRAINT "organizations_clinic_mode_known" CHECK (clinic_mode = ANY (ARRAY['solo_doctor'::text, 'one_chair'::text, 'small_clinic'::text, 'network_clinic'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "outpatient_template_categories" (
  "id" integer NOT NULL,
  "name" character varying(255) NOT NULL,
  "parent_id" integer,
  "specialty" character varying(64) DEFAULT 'therapy'::character varying NOT NULL,
  "order" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "outpatient_template_categories_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "outpatient_templates" (
  "id" integer NOT NULL,
  "category_id" integer NOT NULL,
  "name" character varying(255) NOT NULL,
  "content_json" jsonb NOT NULL,
  "mkb_code" character varying(32),
  "order" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "outpatient_templates_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "outpatient_verifications" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "visit_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "doctor_id" uuid NOT NULL,
  "cmo_user_id" uuid,
  "status" character varying(32) DEFAULT 'draft'::character varying NOT NULL,
  "rejection_reason" text,
  "submitted_at" timestamp with time zone,
  "verified_at" timestamp with time zone,
  "editable_deadline" timestamp with time zone NOT NULL,
  CONSTRAINT "outpatient_verifications_pkey" PRIMARY KEY (id),
  CONSTRAINT "outpatient_verifications_visit_id_key" UNIQUE (visit_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_anamnesis" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "patient_id" uuid NOT NULL,
  "allergies" jsonb,
  "systemic_diseases" jsonb,
  "has_critical_alerts" boolean DEFAULT false NOT NULL,
  "signature_data" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_anamnesis_pkey" PRIMARY KEY (id),
  CONSTRAINT "patient_anamnesis_patient_id_unique" UNIQUE (patient_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_archive_reasons" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "legal_basis" text NOT NULL,
  "is_booking_blocked" boolean DEFAULT true NOT NULL,
  "requires_documentation" boolean DEFAULT false NOT NULL,
  "is_default" boolean DEFAULT false NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_archive_reasons_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_archive_reasons_and_blacklists" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid,
  "patient_name" text,
  "archive_reason" text,
  "is_blacklisted" boolean DEFAULT false NOT NULL,
  "is_booking_blocked" boolean DEFAULT true NOT NULL,
  "warning_badge" text DEFAULT 'Черный список'::text NOT NULL,
  "blacklist_reason" text,
  "archived_by" uuid,
  "archived_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "reason_code" text,
  "legal_basis" text,
  CONSTRAINT "patient_archive_reasons_and_blacklists_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_bonus_balances" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "active_points" numeric(12,2) DEFAULT 0.00 NOT NULL,
  "pending_points" numeric(12,2) DEFAULT 0.00 NOT NULL,
  "lifetime_earned_points" numeric(12,2) DEFAULT 0.00 NOT NULL,
  "lifetime_spent_points" numeric(12,2) DEFAULT 0.00 NOT NULL,
  "lifetime_expired_points" numeric(12,2) DEFAULT 0.00 NOT NULL,
  "current_loyalty_program_id" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_communication_consents" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "channel" communication_channel NOT NULL,
  "scope" communication_consent_scope NOT NULL,
  "state" communication_consent_state NOT NULL,
  "source" text NOT NULL,
  "evidence" text,
  "decided_at" timestamp with time zone DEFAULT now() NOT NULL,
  "decided_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_communication_consents_pkey" PRIMARY KEY (id),
  CONSTRAINT "patient_communication_consents_unique" UNIQUE (organization_id, patient_id, channel, scope)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_communication_timelines" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "event_type" text DEFAULT 'call'::text NOT NULL,
  "status_color" text DEFAULT 'green'::text NOT NULL,
  "audio_recording_url" text,
  "comment" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_communication_timelines_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_consents" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "granted_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "document_id" uuid,
  CONSTRAINT "patient_consents_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_ct_plannings" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "study_instance_uid" text NOT NULL,
  "spline_points_json" text DEFAULT '[]'::text NOT NULL,
  "nerve_points_json" text DEFAULT '[]'::text NOT NULL,
  "implants_json" text DEFAULT '[]'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "imaging_study_id" uuid,
  "implant_positions" jsonb,
  "plan_status" text DEFAULT 'draft'::text NOT NULL,
  "notes" text,
  CONSTRAINT "patient_ct_plannings_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_drug_allergies" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "allergen_group" text NOT NULL,
  "drug_inn_latin" text,
  "reaction_severity" text NOT NULL,
  "clinical_manifestations" text NOT NULL,
  "diagnosed_date" date,
  "is_confirmed_by_allergist" boolean DEFAULT false NOT NULL,
  "has_samter_triad" boolean DEFAULT false NOT NULL,
  "notes" text,
  "recorded_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_duplicate_decisions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "left_patient_id" uuid NOT NULL,
  "right_patient_id" uuid NOT NULL,
  "decision" text NOT NULL,
  "decided_by_user_id" uuid,
  "decided_at" timestamp with time zone DEFAULT now() NOT NULL,
  "reason" text,
  "moved_rows_json" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_duplicate_decisions_pkey" PRIMARY KEY (id),
  CONSTRAINT "patient_duplicate_decisions_distinct" CHECK (left_patient_id <> right_patient_id),
  CONSTRAINT "patient_duplicate_decisions_known" CHECK (decision = ANY (ARRAY['dismissed'::text, 'merged'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_duplicate_merge_queues" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "source_patient_id" uuid NOT NULL,
  "target_patient_id" uuid NOT NULL,
  "match_score" numeric(5,4),
  "status" text DEFAULT 'pending'::text NOT NULL,
  "resolved_by" uuid,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_duplicate_merge_queues_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_implant_installations" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "surgeon_doctor_id" uuid,
  "visit_id" uuid,
  "catalog_item_id" uuid,
  "tooth_number_fdi" integer NOT NULL,
  "installed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "implant_brand" text DEFAULT 'osstem'::text NOT NULL,
  "implant_diameter_mm" numeric(4,2) NOT NULL,
  "implant_length_mm" numeric(4,2) NOT NULL,
  "lot_number" text,
  "serial_number" text,
  "bone_density_class" text DEFAULT 'D2'::text NOT NULL,
  "average_hounsfield_units" numeric(6,1),
  "final_insertion_torque_ncm" numeric(5,2) NOT NULL,
  "baseline_isq" integer,
  "initial_protocol" text DEFAULT 'delayed_loading'::text NOT NULL,
  "cortical_tap_used" boolean DEFAULT false NOT NULL,
  "underdrilling_used" boolean DEFAULT false NOT NULL,
  "bone_graft_material" text,
  "membrane_used" text,
  "torque_curve_samples_json" text DEFAULT '[]'::text NOT NULL,
  "notes" text,
  "is_archived" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "catalog_article" text,
  "expiration_date" text,
  "connection_type" text DEFAULT 'internal_hex'::text,
  "financials_jsonb" jsonb,
  "is_guided_surgery" boolean DEFAULT false NOT NULL,
  "guided_sleeve_diameter_mm" numeric(4,2),
  "guided_sleeve_offset_mm" numeric(4,2),
  "surgical_guide_template_id" text
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_invoices" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "is_synced" boolean DEFAULT false NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "issued_at" timestamp with time zone,
  "paid_at" timestamp with time zone,
  "treatment_plan_id" uuid,
  "total_price_kopecks" bigint DEFAULT 0 NOT NULL,
  "is_training_sandbox" boolean DEFAULT false NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_invoices_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_photo_protocols" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "preset_id" text DEFAULT 'express_6_slots'::text NOT NULL,
  "slots" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "stage" text DEFAULT 'before'::text,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_photo_protocols_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_recalls" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "doctor_id" uuid,
  "appointment_id" uuid,
  "scheduled_appointment_id" uuid,
  "reason" text DEFAULT 'Плановый профилактический осмотр и гигиена'::text NOT NULL,
  "cohort_type" text DEFAULT 'hygiene_therapy'::text NOT NULL,
  "status" character varying(32) DEFAULT 'pending'::character varying NOT NULL,
  "due_date" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone,
  "channel" text,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_recalls_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_reclamations" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "doctor_id" uuid,
  "complication_details" text NOT NULL,
  "proposed_action" text,
  "status" text DEFAULT 'under_review'::text NOT NULL,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "tooth_number" integer,
  "warranty_certificate_id" uuid,
  "defect_type" character varying(64),
  CONSTRAINT "patient_reclamations_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_referral_codes" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "referral_code" text NOT NULL,
  "referral_token" text NOT NULL,
  "click_count" integer DEFAULT 0 NOT NULL,
  "signup_count" integer DEFAULT 0 NOT NULL,
  "converted_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_referrals" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "campaign_id" uuid,
  "referrer_patient_id" uuid NOT NULL,
  "parent_referrer_patient_id" uuid,
  "referee_patient_id" uuid NOT NULL,
  "status" text DEFAULT 'registered'::text NOT NULL,
  "qualifying_payment_id" uuid,
  "rewarded_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "qualifying_amount_kopecks" bigint
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_relationships" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "related_patient_id" uuid NOT NULL,
  "relationship_type" text NOT NULL,
  "is_legal_representative" boolean DEFAULT false NOT NULL,
  "can_view_medical_record" boolean DEFAULT false NOT NULL,
  "can_sign_consents" boolean DEFAULT false NOT NULL,
  "can_spend_family_wallet" boolean DEFAULT false NOT NULL,
  "document_proof_number" text,
  "is_primary_payer" boolean DEFAULT false NOT NULL,
  "can_view_records" boolean DEFAULT false NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "spend_limit_kopecks" bigint,
  CONSTRAINT "patient_relationships_pkey" PRIMARY KEY (id),
  CONSTRAINT "patient_relationships_no_self_link" CHECK (patient_id <> related_patient_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_task_tickets" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "assigned_to_id" uuid,
  "title" text NOT NULL,
  "description" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "priority" text DEFAULT 'normal'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "patient_task_tickets_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_tooth_defects" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "tooth_code" character varying(8) NOT NULL,
  "defect_id" integer NOT NULL,
  "visit_id" uuid,
  "diagnosed_by_doctor_id" uuid,
  "diagnosed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone,
  "comment" text,
  CONSTRAINT "patient_tooth_defects_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patients" (
  "family_group_id" uuid,
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "status" patient_status DEFAULT 'active'::patient_status NOT NULL,
  "full_name" text NOT NULL,
  "birth_date" text,
  "phone" text,
  "email" text,
  "notes" text,
  "administrative_profile" jsonb,
  "is_synced" boolean DEFAULT false NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "merged_into_patient_id" uuid,
  "weight_kg" numeric(5,2),
  "home_clinic_id" uuid,
  "is_training_sandbox" boolean DEFAULT false NOT NULL,
  CONSTRAINT "patients_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "payment_installments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "treatment_plan_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "amount_rub" numeric(12,2) NOT NULL,
  "due_date" timestamp with time zone NOT NULL,
  "paid_date" timestamp with time zone,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payment_installments_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "payments" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "document_id" uuid,
  "client_mutation_id" text,
  "method" payment_method DEFAULT 'card'::payment_method NOT NULL,
  "status" payment_status DEFAULT 'paid'::payment_status NOT NULL,
  "paid_at" timestamp with time zone DEFAULT now() NOT NULL,
  "fiscal_receipt_number" text,
  "fiscal_receipt_issued_at" text,
  "fiscal_receipt_url" text,
  "fiscal_receipt" jsonb,
  "payer_full_name" text,
  "payer_inn" text,
  "payer_birth_date" text,
  "payer_identity_document" text,
  "payer_relationship" text,
  "tax_deduction_code" text,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "parent_payment_id" uuid,
  "invoice_id" uuid,
  "installment_contract_id" uuid,
  CONSTRAINT "payments_pkey" PRIMARY KEY (id),
  CONSTRAINT "payments_org_client_mutation_unique" UNIQUE (organization_id, client_mutation_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "payroll_clawback_adjustments" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "doctor_id" uuid,
  "original_payment_id" uuid NOT NULL,
  "refund_payment_id" uuid,
  "invoice_id" uuid,
  "source_period_id" uuid,
  "target_period_id" uuid,
  "source_period_month" text NOT NULL,
  "target_period_month" text NOT NULL,
  "refund_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "clawback_amount_kopecks" bigint DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "applied_statement_id" uuid,
  "reason" text,
  "occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payroll_clawback_adjustments_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "perio_charts" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "doctor_id" uuid,
  "chart_date" timestamp with time zone DEFAULT now() NOT NULL,
  "teeth_data" jsonb NOT NULL,
  "summary_data" jsonb NOT NULL,
  "psr_data" jsonb,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "periodontogram_sites" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "snapshot_id" uuid NOT NULL,
  "tooth_id" uuid,
  "tooth_number" integer NOT NULL,
  "site_code" text NOT NULL,
  "probing_depth_mm" integer,
  "gingival_margin_mm" integer,
  "bleeding_on_probing" boolean DEFAULT false NOT NULL,
  "plaque" boolean DEFAULT false NOT NULL,
  "suppuration" boolean DEFAULT false NOT NULL,
  "calculus" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "periodontogram_sites_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "periodontogram_snapshots" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "recorded_by_user_id" uuid,
  "closed_at" timestamp with time zone,
  "closed_by_user_id" uuid,
  "notes" text,
  "indices" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "visit_id" uuid,
  CONSTRAINT "periodontogram_snapshots_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "periodontogram_teeth" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "snapshot_id" uuid NOT NULL,
  "tooth_number" integer NOT NULL,
  "is_present" boolean DEFAULT true NOT NULL,
  "is_implant" boolean DEFAULT false NOT NULL,
  "mobility" integer,
  "prognosis" text,
  "furcation_buccal" text,
  "furcation_lingual" text,
  "keratinized_gingiva_mm" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "periodontogram_teeth_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "portal_budget_tokens" (
  "token" character varying(128) NOT NULL,
  "plan_id" uuid,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "doctor_id" uuid,
  "status" character varying(32) DEFAULT 'sent'::character varying NOT NULL,
  "clinic_name" text NOT NULL,
  "clinic_phone" text,
  "clinic_address" text,
  "doctor_name" text NOT NULL,
  "patient_first_name" text NOT NULL,
  "patient_phone" text,
  "patient_birth_date" text,
  "auth_method" character varying(32) DEFAULT 'phone_last4'::character varying NOT NULL,
  "verbal_pin_hash" text,
  "items" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "currency" character varying(8) DEFAULT 'RUB'::character varying NOT NULL,
  "failed_attempts" integer DEFAULT 0 NOT NULL,
  "total_failures" integer DEFAULT 0 NOT NULL,
  "is_locked" boolean DEFAULT false NOT NULL,
  "locked_until" timestamp with time zone,
  "viewed_at" timestamp with time zone,
  "signed_at" timestamp with time zone,
  "signer_name" text,
  "document_hash" text,
  "signature" jsonb,
  "valid_until" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "total_price_kopecks" bigint DEFAULT 0 NOT NULL,
  "discount_kopecks" bigint DEFAULT 0 NOT NULL,
  "net_total_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "portal_budget_tokens_pkey" PRIMARY KEY (token)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "portal_otp_codes" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid,
  "code_hash" text NOT NULL,
  "channel" text NOT NULL,
  "delivery_status" text DEFAULT 'pending'::text NOT NULL,
  "delivery_error_class" text,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "phone" text,
  CONSTRAINT "portal_otp_codes_pkey" PRIMARY KEY (id),
  CONSTRAINT "portal_otp_codes_attempts_sane" CHECK (attempt_count >= 0),
  CONSTRAINT "portal_otp_codes_channel_known" CHECK (channel = ANY (ARRAY['sms'::text, 'developer_log'::text])),
  CONSTRAINT "portal_otp_codes_delivery_status_known" CHECK (delivery_status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text])),
  CONSTRAINT "portal_otp_codes_hash_shape" CHECK (code_hash ~~ '%:%'::text AND length(code_hash) >= 96)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "portal_revoked_tokens" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "token_hash" text NOT NULL,
  "patient_id" uuid,
  "organization_id" uuid NOT NULL,
  "revoked_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  CONSTRAINT "portal_revoked_tokens_pkey" PRIMARY KEY (id),
  CONSTRAINT "portal_revoked_tokens_token_hash_key" UNIQUE (token_hash)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "pre_sterilization_cleaning_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "test_type" text DEFAULT 'both'::text NOT NULL,
  "batch_item_count" integer NOT NULL,
  "tested_sample_count" integer NOT NULL,
  "is_azopyram_negative" boolean DEFAULT true NOT NULL,
  "is_phenolphthalein_negative" boolean DEFAULT true NOT NULL,
  "is_batch_approved" boolean DEFAULT true NOT NULL,
  "detergent_brand" text,
  "rejection_reason" text,
  "operator_id" uuid,
  "notes" text,
  "timestamp" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "previous_chat_dialog_histories" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "chat_id" uuid NOT NULL,
  "role" text DEFAULT 'user'::text NOT NULL,
  "content" text NOT NULL,
  "tokens_used" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "previous_chat_dialog_histories_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "pricelist_doctor_payrolls" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "service_code" text NOT NULL,
  "service_name" text NOT NULL,
  "doctor_payroll_percent" numeric(5,2) DEFAULT 25.00 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "price_kopecks" bigint DEFAULT 0 NOT NULL,
  "doctor_payroll_kopecks" bigint DEFAULT 0 NOT NULL,
  "clinic_margin_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "pricelist_doctor_payrolls_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "proactive_clinical_alerts" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "alert_domain" text NOT NULL,
  "dedupe_key" text NOT NULL,
  "patient_id" uuid,
  "appointment_id" uuid,
  "visit_id" uuid,
  "severity" text DEFAULT 'warning'::text NOT NULL,
  "title" text NOT NULL,
  "message" text NOT NULL,
  "payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "acknowledged_at" timestamp with time zone,
  "acknowledged_by_user_id" uuid,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "proactive_clinical_alerts_pkey" PRIMARY KEY (id),
  CONSTRAINT "uq_proactive_clinical_alerts_org_domain_dedupe" UNIQUE (organization_id, alert_domain, dedupe_key),
  CONSTRAINT "proactive_clinical_alerts_severity_check" CHECK (severity = ANY (ARRAY['critical'::text, 'warning'::text, 'info'::text])),
  CONSTRAINT "proactive_clinical_alerts_status_check" CHECK (status = ANY (ARRAY['active'::text, 'acknowledged'::text, 'resolved'::text, 'dismissed'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "procedure_material_rules" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "service_id" uuid,
  "inventory_item_id" uuid,
  "quantity_to_deduct" numeric(12,4) DEFAULT 1.0000 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" uuid,
  "service_code" text,
  "material_item_id" uuid,
  "material_name" text,
  "required_qty" numeric(12,4) DEFAULT 1.0000 NOT NULL,
  "is_mdlp_required" boolean DEFAULT false,
  "unit" text DEFAULT 'шт'::text,
  CONSTRAINT "procedure_material_rules_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "procedure_tech_card_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "tech_card_id" uuid NOT NULL,
  "inventory_item_id" uuid NOT NULL,
  "quantity" numeric(12,4) DEFAULT 1.0000 NOT NULL,
  "unit" text DEFAULT 'шт'::text NOT NULL,
  "is_mdlp_required" boolean DEFAULT false NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "alternative_inventory_item_id" uuid,
  "is_optional" boolean DEFAULT false NOT NULL,
  CONSTRAINT "procedure_tech_card_items_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "procedure_tech_cards" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "service_id" uuid,
  "service_code" text,
  "title" text NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "description" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "procedure_tech_cards_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "prodoctorov_sync_exports" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "price_list_sync_status" text DEFAULT 'synced'::text NOT NULL,
  "available_slots_count" integer DEFAULT 120 NOT NULL,
  "medflex_club_badge" boolean DEFAULT true NOT NULL,
  "last_synced_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "prodoctorov_sync_exports_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "protocol_templates" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "specialty" dental_specialty DEFAULT 'universal'::dental_specialty NOT NULL,
  "title" text NOT NULL,
  "visit_reason" text DEFAULT ''::text NOT NULL,
  "default_duration_minutes" integer DEFAULT 30 NOT NULL,
  "complaint_prompt" text DEFAULT ''::text NOT NULL,
  "objective_template" text DEFAULT ''::text NOT NULL,
  "diagnosis_hints" jsonb,
  "treatment_plan_template" text DEFAULT ''::text NOT NULL,
  "required_documents" jsonb,
  "suggested_imaging" jsonb,
  "safety_warnings" jsonb,
  "updated_at" timestamp with time zone DEFAULT now(),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "protocol_templates_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "radiology_ai_findings" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "imaging_study_id" uuid,
  "patient_id" uuid,
  "findings_json" jsonb,
  "confidence_score" numeric(4,3),
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "diagnocat_ai_findings_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "radiology_ai_reports" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "report_url" text NOT NULL,
  "odontogram_data" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "diagnocat_reports_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "rebooking_conversion_rules" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "rebooked_by" text NOT NULL,
  "time_delta_minutes" integer NOT NULL,
  "credited_role" text NOT NULL,
  "appointment_date" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "rebooking_conversion_rules_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "recent_patient_history" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "phone" text,
  "last_viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "recent_patient_history_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "referral_campaigns" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text DEFAULT 'Приведи друга'::text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "referee_welcome_points" numeric(12,2) DEFAULT 500.00 NOT NULL,
  "referrer_tier1_points" numeric(12,2) DEFAULT 1000.00 NOT NULL,
  "referrer_tier2_points" numeric(12,2) DEFAULT 300.00 NOT NULL,
  "share_message_template" text DEFAULT 'Привет! Дарю тебе 500 ₽ на первое лечение в стоматологии {clinicName}. Запишись по ссылке: {inviteLink}'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "min_first_spend_threshold_kopecks" bigint DEFAULT 150000 NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sberbank_transactions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "order_id" text NOT NULL,
  "amount" integer,
  "status" text NOT NULL,
  "patient_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone,
  "visit_id" text,
  "document_id" text,
  "invoice_id" text,
  "amount_kopecks" bigint NOT NULL,
  CONSTRAINT "sberbank_transactions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "schedule_clipboard_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "appointment_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "doctor_name" text NOT NULL,
  "service_title" text NOT NULL,
  "duration_minutes" integer DEFAULT 30 NOT NULL,
  "clipboard_status" text DEFAULT 'copied'::text NOT NULL,
  "copied_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "schedule_clipboard_items_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "schedule_slot_leases" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "chair_id" uuid,
  "doctor_user_id" uuid,
  "patient_id" uuid,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "lease_token" character varying(128) NOT NULL,
  "holder_user_id" uuid,
  "holder_session_id" text NOT NULL,
  "source" text DEFAULT 'dnd'::text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "schedule_slot_leases_pkey" PRIMARY KEY (id),
  CONSTRAINT "schedule_slot_leases_lease_token_key" UNIQUE (lease_token)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "schedule_time_reservations" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "chair_name" text NOT NULL,
  "reservation_type" text DEFAULT 'maintenance'::text NOT NULL,
  "start_time" text NOT NULL,
  "end_time" text NOT NULL,
  "booking_locked" boolean DEFAULT true NOT NULL,
  "hatching_style" text DEFAULT 'diagonal_red'::text NOT NULL,
  "note" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "schedule_time_reservations_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "scheduler_reservations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "treatment_plan_id" uuid,
  "treatment_plan_item_id" uuid,
  "appointment_id" uuid,
  "assigned_doctor_id" uuid,
  "phase" integer DEFAULT 1 NOT NULL,
  "duration_minutes" integer DEFAULT 60 NOT NULL,
  "proposed_starts_at" timestamp with time zone,
  "proposed_ends_at" timestamp with time zone,
  "status" scheduler_reservation_status DEFAULT 'draft'::scheduler_reservation_status NOT NULL,
  "recall_due_at" timestamp with time zone,
  "recall_triggered_at" timestamp with time zone,
  "jaw_location" text,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "scheduler_reservations_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "service_catalog_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "code" text NOT NULL,
  "title" text NOT NULL,
  "category" service_category DEFAULT 'other'::service_category NOT NULL,
  "specialty" dental_specialty DEFAULT 'universal'::dental_specialty NOT NULL,
  "duration_minutes" integer DEFAULT 30 NOT NULL,
  "tax_deductible" boolean DEFAULT true NOT NULL,
  "tax_deduction_code" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "order804n_code" text,
  "uet_adult" numeric(6,2) DEFAULT 0.00 NOT NULL,
  "uet_child" numeric(6,2) DEFAULT 0.00 NOT NULL,
  "is_decree_458_expensive" boolean DEFAULT false NOT NULL,
  "nsi_service_id" text,
  "order_804n_code" text,
  "tier_prices" jsonb DEFAULT '{}'::jsonb,
  "price_kopecks" bigint DEFAULT 0 NOT NULL,
  "base_price_kopecks" bigint DEFAULT 0 NOT NULL,
  "materials_cost_kopecks" bigint DEFAULT 0 NOT NULL,
  "lab_cost_kopecks" bigint DEFAULT 0 NOT NULL,
  "salary_price_kopecks" bigint,
  CONSTRAINT "service_catalog_items_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "services" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "title" text NOT NULL,
  "code" text,
  "category" service_category DEFAULT 'therapy'::service_category NOT NULL,
  "specialty" dental_specialty DEFAULT 'universal'::dental_specialty NOT NULL,
  "base_price_rub" numeric(10,2) DEFAULT 0 NOT NULL,
  "duration_minutes" integer DEFAULT 30 NOT NULL,
  "tax_deductible" boolean DEFAULT true NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "is_expensive" boolean DEFAULT false NOT NULL,
  "salary_price_rub" numeric(10,2) DEFAULT 0 NOT NULL,
  "materials_cost_rub" numeric(10,2) DEFAULT 0 NOT NULL,
  "contractor_id" text,
  "dose_msv" numeric(8,4) DEFAULT 0 NOT NULL,
  CONSTRAINT "services_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "settings_audit_log" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "batch_id" uuid NOT NULL,
  "scope_type" text NOT NULL,
  "scope_id" uuid NOT NULL,
  "setting_key" text NOT NULL,
  "is_secret" boolean DEFAULT false NOT NULL,
  "old_value_json" jsonb,
  "new_value_json" jsonb,
  "change_source" text NOT NULL,
  "actor_user_id" uuid,
  "actor_display_name" text,
  "reason" text,
  "reverted_at" timestamp with time zone,
  "reverted_by_user_id" uuid,
  "revert_batch_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "settings_audit_log_pkey" PRIMARY KEY (id),
  CONSTRAINT "settings_audit_log_change_source_check" CHECK (change_source = ANY (ARRAY['ui'::text, 'onboarding'::text, 'ai_copilot'::text, 'json_import'::text, 'branch_clone'::text, 'rollback'::text, 'api'::text])),
  CONSTRAINT "settings_audit_log_scope_type_check" CHECK (scope_type = ANY (ARRAY['org'::text, 'branch'::text, 'workstation'::text, 'user'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "shift_discrepancy_reports" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "shift_id" uuid NOT NULL,
  "discrepancy_amount" numeric(12,2) NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "signed_outpatient_cards" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "visit_id" uuid NOT NULL,
  "doctor_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "signature_base64" text NOT NULL,
  "thumbprint" text NOT NULL,
  "signature_provider" text NOT NULL,
  "signed_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "signed_outpatient_cards_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "single_session_enforcements" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "user_login" text NOT NULL,
  "active_session_token" text NOT NULL,
  "client_ip" text NOT NULL,
  "user_agent" text NOT NULL,
  "ejected_previous_session" boolean DEFAULT false NOT NULL,
  "last_active_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "single_session_enforcements_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_chat_channels" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "type" text DEFAULT 'channel'::text NOT NULL,
  "slug" text,
  "name" text NOT NULL,
  "description" text,
  "icon" text,
  "is_default" boolean DEFAULT false NOT NULL,
  "direct_user1_id" uuid,
  "direct_user2_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "staff_chat_channels_pkey" PRIMARY KEY (id),
  CONSTRAINT "staff_chat_channels_direct_pair_unique" UNIQUE (organization_id, direct_user1_id, direct_user2_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_chat_messages" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "channel_id" uuid NOT NULL,
  "sender_user_id" uuid,
  "sender_name" text NOT NULL,
  "sender_role" text NOT NULL,
  "message_type" text DEFAULT 'text'::text NOT NULL,
  "content" text NOT NULL,
  "urgency" text DEFAULT 'normal'::text NOT NULL,
  "pinned" boolean DEFAULT false NOT NULL,
  "patient_attachment" jsonb,
  "intercom_preset" text,
  "metadata" jsonb,
  "read_by_staff_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "target_audience" text,
  "intercom_acks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  CONSTRAINT "staff_chat_messages_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_sessions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "session_key" text NOT NULL,
  "token_hash" text NOT NULL,
  "key_id" text,
  "device_label" text,
  "ip_address" text,
  "user_agent" text,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  "revoked_reason" text,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "staff_sessions_pkey" PRIMARY KEY (id),
  CONSTRAINT "uq_staff_sessions_org_token_hash" UNIQUE (organization_id, token_hash)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sterilization_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "barcode" text,
  "autoclave_id" text,
  "operator_id" uuid,
  "status" text DEFAULT 'passed'::text NOT NULL,
  "timestamp" timestamp with time zone DEFAULT now(),
  "device_name" text DEFAULT 'Автоклав 1'::text NOT NULL,
  "cycle_number" integer DEFAULT 1 NOT NULL,
  "temperature_celsius" numeric(5,1),
  "pressure_bar" numeric(4,2),
  "items_description" text,
  "passed_indicator" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "packaging_type" text,
  "expires_at" timestamp with time zone,
  "indicator_type" text,
  "cycle_mode" text,
  "temperature_set" numeric(5,1),
  "pressure_set" numeric(4,2),
  "duration_min" integer,
  CONSTRAINT "sterilization_logs_pkey" PRIMARY KEY (id),
  CONSTRAINT "sterilization_cycle_mode_check" CHECK (cycle_mode IS NULL OR (cycle_mode = ANY (ARRAY['B'::text, 'S'::text, 'N'::text, 'dry_heat_180'::text, 'dry_heat_160'::text, 'plasma_vh2o2'::text, 'ethylene_oxide'::text]))),
  CONSTRAINT "sterilization_indicator_type_check" CHECK (indicator_type IS NULL OR (indicator_type = ANY (ARRAY['class4_multivariable'::text, 'class5_integrating'::text, 'class6_emulating'::text, 'biological'::text, 'bowie_dick'::text]))),
  CONSTRAINT "sterilization_packaging_type_check" CHECK (packaging_type IS NULL OR (packaging_type = ANY (ARRAY['kraft_heat_sealed'::text, 'kraft_self_adhesive'::text, 'laminated_heat_sealed'::text, 'metal_cassette'::text, 'other'::text])))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sterilizer_equipments" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "brand_model" text NOT NULL,
  "serial_number" text NOT NULL,
  "inventory_number" text,
  "device_type" text DEFAULT 'autoclave_steam'::text NOT NULL,
  "device_class" text DEFAULT 'autoclave_class_b'::text NOT NULL,
  "chamber_volume_liters" numeric(8,2) DEFAULT 22.00 NOT NULL,
  "location_room" text DEFAULT 'ЦСО (Стерилизационная)'::text NOT NULL,
  "verification_expiry_date" date,
  "last_maintenance_date" date,
  "next_maintenance_date" date,
  "commissioning_date" date,
  "decommissioning_date" date,
  "status" text DEFAULT 'active'::text NOT NULL,
  "is_commissioned" boolean DEFAULT true NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sterilizer_equipments_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "stock_batches" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "warehouse_id" uuid,
  "inventory_item_id" uuid NOT NULL,
  "batch_number" text NOT NULL,
  "expiration_date" date NOT NULL,
  "manufacture_date" date,
  "initial_qty" numeric(10,3) DEFAULT 0 NOT NULL,
  "remaining_qty" numeric(10,3) DEFAULT 0 NOT NULL,
  "purchase_price_per_unit" numeric(12,2) DEFAULT 0,
  "status" text DEFAULT 'active'::text NOT NULL,
  "barcode" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "purchase_price_per_unit_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "stock_batches_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sync_change_log" (
  "seq_id" bigint DEFAULT nextval('sync_change_log_seq_id_seq'::regclass) NOT NULL,
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "entity_kind" text NOT NULL,
  "entity_id" text NOT NULL,
  "op" text NOT NULL,
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sync_change_log_pkey" PRIMARY KEY (id),
  CONSTRAINT "sync_change_log_op_check" CHECK (op = ANY (ARRAY['upsert'::text, 'delete'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sync_entity_vectors" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "entity_kind" text NOT NULL,
  "entity_id" text NOT NULL,
  "current_version" integer DEFAULT 1 NOT NULL,
  "vector_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "last_mutation_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sync_entity_vectors_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sync_idempotency_records" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "idempotency_key" text NOT NULL,
  "payload_hash" text NOT NULL,
  "entity_kind" text NOT NULL,
  "entity_id" text NOT NULL,
  "action" text NOT NULL,
  "response_status" integer DEFAULT 200 NOT NULL,
  "response_json" jsonb,
  "client_mutation_vector" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sync_idempotency_records_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sync_tombstones" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "entity_kind" text NOT NULL,
  "entity_id" text NOT NULL,
  "deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_by_user_id" uuid,
  "reason" text,
  CONSTRAINT "sync_tombstones_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "system_background_jobs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid,
  "queue_name" character varying(64) NOT NULL,
  "task_name" character varying(128) NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" character varying(32) DEFAULT 'pending'::character varying NOT NULL,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "max_retries" integer DEFAULT 3 NOT NULL,
  "scheduled_for" timestamp with time zone DEFAULT now() NOT NULL,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "idempotency_key" text,
  CONSTRAINT "system_background_jobs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "system_ram_watchdogs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "heap_used_mb" numeric(8,2),
  "heap_total_mb" numeric(8,2),
  "rss_mb" numeric(8,2),
  "external_mb" numeric(8,2),
  "gc_count" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "system_ram_watchdogs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "temperature_humidity_equipments" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "equipment_type" text DEFAULT 'refrigerator_cold'::text NOT NULL,
  "name" text NOT NULL,
  "location" text NOT NULL,
  "meter_device_name" text NOT NULL,
  "meter_serial_number" text,
  "verification_expiry_date" date,
  "target_temp_min_celsius" numeric(5,2) DEFAULT 2.00 NOT NULL,
  "target_temp_max_celsius" numeric(5,2) DEFAULT 8.00 NOT NULL,
  "target_humidity_min_percent" numeric(5,2),
  "target_humidity_max_percent" numeric(5,2),
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "temperature_humidity_logs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "equipment_id" uuid NOT NULL,
  "measurement_date" date NOT NULL,
  "measurement_period" text DEFAULT 'morning'::text NOT NULL,
  "temperature_celsius" numeric(5,2) NOT NULL,
  "relative_humidity_percent" numeric(5,2),
  "is_within_norm" boolean DEFAULT true NOT NULL,
  "deviation_reason" text,
  "corrective_action" text,
  "operator_id" uuid,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "tooth_defects_catalog" (
  "id" integer NOT NULL,
  "name" character varying(255) NOT NULL,
  "alias" character varying(32) NOT NULL,
  "type" character varying(32) NOT NULL,
  "key" character varying(32),
  "color" character varying(32),
  "order" integer DEFAULT 100 NOT NULL,
  "can_delete" boolean DEFAULT false NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  CONSTRAINT "tooth_defects_catalog_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "tooth_state_history" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "tooth_number" integer NOT NULL,
  "previous_state" text,
  "new_state" text NOT NULL,
  "previous_surfaces" jsonb,
  "new_surfaces" jsonb,
  "changed_by_user_id" uuid,
  "visit_id" uuid,
  "reason" text,
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "canal_measurements" jsonb,
  "clinical_data" jsonb,
  CONSTRAINT "tooth_state_history_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "tooth_states" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "patient_id" uuid NOT NULL,
  "tooth_number" integer NOT NULL,
  "state" text DEFAULT 'healthy'::text NOT NULL,
  "is_synced" boolean DEFAULT false NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  "surfaces" jsonb,
  "organization_id" uuid NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "canal_measurements" jsonb,
  "clinical_data" jsonb,
  CONSTRAINT "tooth_states_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "treatment_consumable_deductions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "treatment_reference_id" text NOT NULL,
  "visit_id" uuid,
  "doctor_id" uuid,
  "status" text DEFAULT 'completed'::text NOT NULL,
  "is_overdraft" boolean DEFAULT false NOT NULL,
  "deductions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "treatment_consumable_deductions_pkey" PRIMARY KEY (id),
  CONSTRAINT "treatment_consumable_deductions_org_ref_unique" UNIQUE (organization_id, treatment_reference_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "treatment_consumables" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "catalog_item_code" text NOT NULL,
  "inventory_item_id" uuid NOT NULL,
  "quantity" numeric(12,4) DEFAULT 1.0000 NOT NULL,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "treatment_consumables_pkey" PRIMARY KEY (id),
  CONSTRAINT "treatment_consumables_org_code_item_unique" UNIQUE (organization_id, catalog_item_code, inventory_item_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "treatment_items" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "service_id" uuid,
  "tooth_code" text,
  "title" text NOT NULL,
  "quantity" numeric(10,2) DEFAULT '1'::numeric NOT NULL,
  "status" treatment_plan_item_status DEFAULT 'proposed'::treatment_plan_item_status NOT NULL,
  "planned_doctor_user_id" uuid,
  "planned_chair_id" uuid,
  "notes" text,
  "is_synced" boolean DEFAULT false NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "treatment_plan_id" uuid,
  "invoice_id" uuid,
  "treatment_plan_item_id" uuid,
  "price_kopecks" bigint DEFAULT 0 NOT NULL,
  "unit_price_kopecks" bigint DEFAULT 0 NOT NULL,
  "discount_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "treatment_items_pkey" PRIMARY KEY (id),
  CONSTRAINT "treatment_items_quantity_positive" CHECK (quantity > 0::numeric),
  CONSTRAINT "treatment_items_quantity_whole" CHECK (quantity = trunc(quantity))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "treatment_plan_items_new" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "plan_id" uuid NOT NULL,
  "tooth_number" integer,
  "price_id" text NOT NULL,
  "quantity" integer DEFAULT 1 NOT NULL,
  "price" numeric(12,2) DEFAULT '0'::numeric NOT NULL,
  "discount" numeric(12,2) DEFAULT '0'::numeric NOT NULL,
  "phase" integer DEFAULT 1 NOT NULL,
  "is_bundle" boolean DEFAULT false NOT NULL,
  "commission_amount" numeric(12,2) DEFAULT '0'::numeric NOT NULL,
  "organization_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "doctor_id" uuid,
  "stage_id" uuid,
  "name" text,
  "price_kopecks" bigint DEFAULT 0 NOT NULL,
  "discount_kopecks" bigint DEFAULT 0 NOT NULL,
  "commission_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "treatment_plan_items_new_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "treatment_plan_price_freeze_tokens" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "plan_id" uuid NOT NULL,
  "token" text NOT NULL,
  "policy_kind" text DEFAULT 'standard_30_days'::text NOT NULL,
  "locked_at" timestamp with time zone DEFAULT now() NOT NULL,
  "valid_until" timestamp with time zone NOT NULL,
  "is_expired" boolean DEFAULT false NOT NULL,
  "inflation_threshold_percent" integer DEFAULT 10 NOT NULL,
  "frozen_prices_json" jsonb NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "issued_by_user_id" uuid,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "treatment_plan_price_freeze_tokens_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "treatment_plan_print_odontograms" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "plan_title" text NOT NULL,
  "odontogram_included" boolean DEFAULT true NOT NULL,
  "tooth_formula_snippet" text NOT NULL,
  "print_layout_ready" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "treatment_plan_print_odontograms_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "treatment_plan_stages" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text DEFAULT ''::text,
  "plan_title" text DEFAULT ''::text,
  "stage_order" integer DEFAULT 1 NOT NULL,
  "stage_name" text NOT NULL,
  "completion_percentage" integer DEFAULT 0 NOT NULL,
  "auto_archived" boolean DEFAULT false NOT NULL,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "plan_id" uuid,
  CONSTRAINT "treatment_plan_stages_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "treatment_plan_stages_auto_archive" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "plan_title" text NOT NULL,
  "stage_order" integer DEFAULT 1 NOT NULL,
  "stage_name" text NOT NULL,
  "completion_percentage" integer DEFAULT 0 NOT NULL,
  "auto_archived" boolean DEFAULT false NOT NULL,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "treatment_plan_stages_auto_archive_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "treatment_plans" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "patient_id" uuid NOT NULL,
  "name" text NOT NULL,
  "status" treatment_plan_status DEFAULT 'Draft'::treatment_plan_status NOT NULL,
  "total_price" numeric(12,2) DEFAULT '0'::numeric NOT NULL,
  "patient_signature" text,
  "is_synced" boolean DEFAULT false NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" uuid NOT NULL,
  "doctor_id" uuid,
  "title" text DEFAULT ''::text NOT NULL,
  "approved_at" timestamp with time zone,
  "plan_group_id" uuid,
  "group_name" text,
  "is_alternative" boolean DEFAULT false NOT NULL,
  "alternative_tier" text,
  "alternative_status" text DEFAULT 'proposed'::text NOT NULL,
  "declined_reason" text,
  "active_price_freeze_token_id" uuid,
  "price_freeze_policy" text DEFAULT 'standard_30_days'::text,
  "price_frozen_until" timestamp with time zone,
  "discount_mode" text DEFAULT 'plan_fixed'::text NOT NULL,
  "plan_discount_percent" numeric(5,2) DEFAULT 0,
  "is_installment" boolean DEFAULT false,
  "installment_months" integer,
  "down_payment_kopecks" bigint,
  "monthly_payment_kopecks" bigint,
  "curator_id" uuid,
  "curator_name" text,
  "curator_funnel_stage" text,
  "curator_next_contact_date" text,
  "curator_notes" text,
  "total_price_kopecks" bigint DEFAULT 0 NOT NULL,
  "plan_discount_kopecks" bigint DEFAULT 0 NOT NULL,
  "diagnosis_icd10" text,
  "diagnosis_title" text,
  CONSTRAINT "treatment_plans_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "uis_call_speech_transcripts" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "call_id" text NOT NULL,
  "patient_phone" text,
  "duration_seconds" integer,
  "transcript" text,
  "sentiment" text,
  "ai_summary" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "uis_call_speech_transcripts_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "uis_sms_chat_quotas" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "month_year" text NOT NULL,
  "sms_sent_count" integer DEFAULT 0 NOT NULL,
  "sms_quota_limit" integer DEFAULT 1000 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "cost_kopecks" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "uis_sms_chat_quotas_pkey" PRIMARY KEY (id),
  CONSTRAINT "uis_sms_chat_quotas_org_month_unique" UNIQUE (organization_id, month_year)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "urgent_schedule_requests" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_name" text NOT NULL,
  "request_type" text NOT NULL,
  "urgency_level" text DEFAULT 'high'::text NOT NULL,
  "doctor_name" text NOT NULL,
  "preferred_slot_time" text NOT NULL,
  "is_resolved" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "urgent_schedule_requests_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "user_invitations" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "email" text NOT NULL,
  "role" text NOT NULL,
  "invite_token" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_invitations_pkey" PRIMARY KEY (id),
  CONSTRAINT "user_invitations_invite_token_unique" UNIQUE (invite_token)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "user_onboarding_progress" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role_track_id" text NOT NULL,
  "status" text DEFAULT 'not_started'::text NOT NULL,
  "completed_steps_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "checklist_dismissed_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "training_sandbox_patient_id" uuid,
  "training_sandbox_expires_at" timestamp with time zone,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_onboarding_progress_pkey" PRIMARY KEY (id),
  CONSTRAINT "uq_user_onboarding_org_user" UNIQUE (organization_id, user_id),
  CONSTRAINT "user_onboarding_progress_status_check" CHECK (status = ANY (ARRAY['not_started'::text, 'in_progress'::text, 'completed'::text, 'dismissed'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "users" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "full_name" text NOT NULL,
  "role" text NOT NULL,
  "specialties" jsonb,
  "phone" text,
  "email" text,
  "password_hash" text,
  "pin_code_hash" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "can_sign_medical_records" boolean DEFAULT false NOT NULL,
  "can_manage_money" boolean DEFAULT false NOT NULL,
  "can_manage_imports" boolean DEFAULT false NOT NULL,
  "ui_preferences" jsonb,
  "working_hours" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "snils" text,
  "current_session_id" text,
  "yandex_calendar_id" text,
  "yandex_calendar_token" jsonb,
  "allowed_clinic_ids" jsonb,
  "permission_overrides_json" jsonb DEFAULT '{"deny": [], "allow": []}'::jsonb NOT NULL,
  "is_medical_worker" boolean DEFAULT true NOT NULL,
  CONSTRAINT "users_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "visit_diaries" (
  "instrument_tray_barcode" text,
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "visit_id" uuid NOT NULL,
  "patient_id" uuid,
  "doctor_id" uuid,
  "anamnesis" text,
  "status_localis" text,
  "diagnosis_icd10" text,
  "diagnosis_tooth" text,
  "treatment_description" text,
  "crypto_signature_pkcs7" text,
  "is_locked" boolean DEFAULT false NOT NULL,
  "locked_at" timestamp with time zone,
  "locked_by_user_id" uuid,
  "draft_author_id" uuid,
  "co_signed_by_user_id" uuid,
  "diary_hash" text,
  "is_synced" boolean DEFAULT false NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  "complications" text,
  "comorbidities" text,
  "diagnosis_text" text,
  "author_id" uuid,
  "content" text DEFAULT ''::text NOT NULL,
  "complaint" text,
  CONSTRAINT "visit_diaries_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "visit_diary_revisions" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "diary_id" uuid NOT NULL,
  "previous_anamnesis" text,
  "previous_status_localis" text,
  "previous_diagnosis_icd10" text,
  "previous_treatment_description" text,
  "revised_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revised_by_user_id" uuid,
  "organization_id" uuid NOT NULL,
  "revised_content" text DEFAULT ''::text NOT NULL,
  "previous_diagnosis_tooth" character varying(10),
  "previous_complications" text,
  "previous_comorbidities" text,
  "previous_instrument_tray_barcode" text,
  "revision_reason" text,
  "revised_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "previous_complaint" text,
  CONSTRAINT "visit_diary_revisions_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "visit_examination_photo_links" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "visit_id" text NOT NULL,
  "patient_id" uuid,
  "photo_url" text NOT NULL,
  "caption" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "visit_examination_photo_links_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "visit_templates" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "title" text NOT NULL,
  "category" text,
  "specialty" text DEFAULT 'universal'::text NOT NULL,
  "prefilled_anamnesis" text,
  "prefilled_objective" text,
  "prefilled_treatment" text,
  "default_icd10" text,
  "default_icd10_label" text,
  "suggested_procedure_ids" jsonb,
  "is_built_in" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "template_json" jsonb,
  CONSTRAINT "visit_templates_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "visits" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "appointment_id" uuid,
  "status" visit_status DEFAULT 'draft'::visit_status NOT NULL,
  "revision" integer DEFAULT 1 NOT NULL,
  "complaint" text,
  "anamnesis" text,
  "objective_status" text,
  "diagnosis" text,
  "treatment_plan" text,
  "doctor_summary" text,
  "transcript" text,
  "draft_autosave" jsonb,
  "signed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "quality_control_status" text DEFAULT 'pending'::text,
  "hygiene_indices" jsonb,
  "is_training_sandbox" boolean DEFAULT false NOT NULL,
  CONSTRAINT "visits_pkey" PRIMARY KEY (id),
  CONSTRAINT "visits_id_patient_organization_unique" UNIQUE (id, patient_id, organization_id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "warehouses" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "code" text,
  "mdlp_id" text,
  "status" text DEFAULT 'active'::text NOT NULL,
  "address" text,
  "is_default" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "warehouses_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "warranty_certificates" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "certificate_number" text NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "items_json" jsonb NOT NULL,
  "warranty_months" integer NOT NULL,
  "service_life_months" integer NOT NULL,
  "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "next_recall_date" timestamp with time zone,
  "integrity_sha256" text NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "warranty_certificates_pkey" PRIMARY KEY (id),
  CONSTRAINT "warranty_certificates_certificate_number_key" UNIQUE (certificate_number)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "workstation_profiles" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "clinic_id" uuid,
  "chair_id" uuid,
  "device_fingerprint" text NOT NULL,
  "display_name" text NOT NULL,
  "platform" text NOT NULL,
  "node_role" text DEFAULT 'client_workstation'::text NOT NULL,
  "hardware_tier" text DEFAULT 'balanced'::text NOT NULL,
  "low_spec_override" text DEFAULT 'auto'::text NOT NULL,
  "peripherals_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "local_bridges_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "lan_ip" text,
  "app_version" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "workstation_profiles_pkey" PRIMARY KEY (id),
  CONSTRAINT "uq_workstation_org_fingerprint" UNIQUE (organization_id, device_fingerprint),
  CONSTRAINT "workstation_profiles_hardware_tier_check" CHECK (hardware_tier = ANY (ARRAY['potato'::text, 'low'::text, 'balanced'::text, 'ultra'::text])),
  CONSTRAINT "workstation_profiles_low_spec_override_check" CHECK (low_spec_override = ANY (ARRAY['auto'::text, 'force_low_spec'::text, 'force_full'::text])),
  CONSTRAINT "workstation_profiles_node_role_check" CHECK (node_role = ANY (ARRAY['server_host'::text, 'client_workstation'::text, 'kiosk'::text, 'lounge_display'::text, 'second_monitor'::text])),
  CONSTRAINT "workstation_profiles_platform_check" CHECK (platform = ANY (ARRAY['electron_win'::text, 'electron_mac'::text, 'electron_linux'::text, 'web_desktop'::text, 'android_apk'::text, 'ios_web'::text]))
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "xray_scans" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "visit_id" uuid,
  "image_data_uri" text,
  "storage_path" text,
  "original_filename" text,
  "mime_type" text DEFAULT 'image/jpeg'::text NOT NULL,
  "ai_report" text,
  "ai_summary" text,
  "ai_tooth_states" jsonb,
  "ai_model_name" text,
  "ai_analyzed_at" timestamp with time zone,
  "ai_error" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "kind" text DEFAULT 'periapical'::text NOT NULL,
  "tooth_code" text,
  "notes" text,
  "captured_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "file_url" text,
  "file_size_bytes" bigint,
  "sha256" text,
  CONSTRAINT "xray_scans_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "yandex_calendar_syncs" (
  "id" uuid DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL,
  "doctor_id" uuid NOT NULL,
  "yandex_calendar_id" text,
  "current_session_id" uuid,
  "last_sync_at" timestamp with time zone,
  "sync_status" text DEFAULT 'pending'::text NOT NULL,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "yandex_calendar_syncs_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ztl_lab_orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "visit_id" uuid NOT NULL,
  "doctor_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL,
  "lab_name" text NOT NULL,
  "work_type" text NOT NULL,
  "teeth" text NOT NULL,
  "impression" text NOT NULL,
  "color" text NOT NULL,
  "comment" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ztl_lab_orders_pkey" PRIMARY KEY (id)
);--> statement-breakpoint

ALTER SEQUENCE "sync_change_log_seq_id_seq" OWNED BY "sync_change_log"."seq_id";--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_default" PARTITION OF "audit_events" DEFAULT;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_y2026q1" PARTITION OF "audit_events" FOR VALUES FROM ('2026-01-01 04:00:00+04') TO ('2026-04-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_y2026q2" PARTITION OF "audit_events" FOR VALUES FROM ('2026-04-01 04:00:00+04') TO ('2026-07-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_y2026q3" PARTITION OF "audit_events" FOR VALUES FROM ('2026-07-01 04:00:00+04') TO ('2026-10-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_y2026q4" PARTITION OF "audit_events" FOR VALUES FROM ('2026-10-01 04:00:00+04') TO ('2027-01-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_y2027q1" PARTITION OF "audit_events" FOR VALUES FROM ('2027-01-01 04:00:00+04') TO ('2027-04-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_y2027q2" PARTITION OF "audit_events" FOR VALUES FROM ('2027-04-01 04:00:00+04') TO ('2027-07-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_y2027q3" PARTITION OF "audit_events" FOR VALUES FROM ('2027-07-01 04:00:00+04') TO ('2027-10-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_events_y2027q4" PARTITION OF "audit_events" FOR VALUES FROM ('2027-10-01 04:00:00+04') TO ('2028-01-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_default" PARTITION OF "clinical_audit_logs" DEFAULT;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2026q1" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2026-01-01 04:00:00+04') TO ('2026-04-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2026q2" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2026-04-01 04:00:00+04') TO ('2026-07-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2026q3" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2026-07-01 04:00:00+04') TO ('2026-10-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2026q4" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2026-10-01 04:00:00+04') TO ('2027-01-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2027q1" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2027-01-01 04:00:00+04') TO ('2027-04-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2027q2" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2027-04-01 04:00:00+04') TO ('2027-07-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2027q3" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2027-07-01 04:00:00+04') TO ('2027-10-01 04:00:00+04');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_audit_logs_y2027q4" PARTITION OF "clinical_audit_logs" FOR VALUES FROM ('2027-10-01 04:00:00+04') TO ('2028-01-01 04:00:00+04');--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. FOREIGN KEYS
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_imaging_study_id_imaging_studies_id_fk" FOREIGN KEY (imaging_study_id) REFERENCES imaging_studies(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointment_waitlists" ADD CONSTRAINT "appointment_waitlists_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointment_waitlists" ADD CONSTRAINT "appointment_waitlists_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointments" ADD CONSTRAINT "appointments_assistant_user_id_users_id_fk" FOREIGN KEY (assistant_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointments" ADD CONSTRAINT "appointments_attributed_user_id_fkey" FOREIGN KEY (attributed_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointments" ADD CONSTRAINT "appointments_chair_id_chairs_id_fk" FOREIGN KEY (chair_id) REFERENCES chairs(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointments" ADD CONSTRAINT "appointments_doctor_user_id_users_id_fk" FOREIGN KEY (doctor_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointments" ADD CONSTRAINT "appointments_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointments" ADD CONSTRAINT "appointments_rebooking_source_visit_id_fkey" FOREIGN KEY (rebooking_source_visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "attachments" ADD CONSTRAINT "attachments_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "attachments" ADD CONSTRAINT "attachments_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "attachments" ADD CONSTRAINT "attachments_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_opened_by_user_id_users_id_fk" FOREIGN KEY (opened_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "chairs" ADD CONSTRAINT "chairs_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "chairs" ADD CONSTRAINT "chairs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinical_rules" ADD CONSTRAINT "clinical_rules_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinical_tasks" ADD CONSTRAINT "clinical_tasks_assigned_doctor_id_users_id_fk" FOREIGN KEY (assigned_doctor_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinical_tasks" ADD CONSTRAINT "clinical_tasks_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinical_tasks" ADD CONSTRAINT "clinical_tasks_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinical_tasks" ADD CONSTRAINT "clinical_tasks_treatment_plan_id_treatment_plans_id_fk" FOREIGN KEY (treatment_plan_id) REFERENCES treatment_plans(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinics" ADD CONSTRAINT "clinics_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_events" ADD CONSTRAINT "communication_events_actor_user_id_users_id_fk" FOREIGN KEY (actor_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_events" ADD CONSTRAINT "communication_events_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_events" ADD CONSTRAINT "communication_events_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_events" ADD CONSTRAINT "communication_events_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_events" ADD CONSTRAINT "communication_events_task_id_communication_tasks_id_fk" FOREIGN KEY (task_id) REFERENCES communication_tasks(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_tasks" ADD CONSTRAINT "communication_tasks_appointment_id_appointments_id_fk" FOREIGN KEY (appointment_id) REFERENCES appointments(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_tasks" ADD CONSTRAINT "communication_tasks_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_tasks" ADD CONSTRAINT "communication_tasks_document_id_generated_documents_id_fk" FOREIGN KEY (document_id) REFERENCES generated_documents(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_tasks" ADD CONSTRAINT "communication_tasks_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_tasks" ADD CONSTRAINT "communication_tasks_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_tasks" ADD CONSTRAINT "communication_tasks_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_templates" ADD CONSTRAINT "communication_templates_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_templates" ADD CONSTRAINT "communication_templates_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_appointment_id_fkey" FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dental_lab_orders" ADD CONSTRAINT "dental_lab_orders_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dental_lab_orders" ADD CONSTRAINT "dental_lab_orders_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dental_lab_orders" ADD CONSTRAINT "dental_lab_orders_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_max_bot_configs" ADD CONSTRAINT "dente_max_bot_configs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_bot_configs" ADD CONSTRAINT "dente_telegram_bot_configs_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_bot_configs" ADD CONSTRAINT "dente_telegram_bot_configs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_chat_links" ADD CONSTRAINT "dente_telegram_chat_links_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_chat_links" ADD CONSTRAINT "dente_telegram_chat_links_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_link_codes" ADD CONSTRAINT "dente_telegram_link_codes_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_link_codes" ADD CONSTRAINT "dente_telegram_link_codes_created_by_user_id_users_id_fk" FOREIGN KEY (created_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_link_codes" ADD CONSTRAINT "dente_telegram_link_codes_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_outbox_delivery_receipts" ADD CONSTRAINT "dente_telegram_outbox_delivery_receipts_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_outbox_delivery_receipts" ADD CONSTRAINT "dente_telegram_outbox_delivery_receipts_event_id_communication_" FOREIGN KEY (event_id) REFERENCES communication_events(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_outbox_delivery_receipts" ADD CONSTRAINT "dente_telegram_outbox_delivery_receipts_organization_id_organiz" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_outbox_delivery_receipts" ADD CONSTRAINT "dente_telegram_outbox_delivery_receipts_task_id_communication_t" FOREIGN KEY (task_id) REFERENCES communication_tasks(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_webhook_events" ADD CONSTRAINT "dente_telegram_webhook_events_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_webhook_events" ADD CONSTRAINT "dente_telegram_webhook_events_organization_id_organizations_id_" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_whatsapp_bot_configs" ADD CONSTRAINT "dente_whatsapp_bot_configs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dicom_workbench_bundles" ADD CONSTRAINT "dicom_workbench_bundles_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dicom_workbench_bundles" ADD CONSTRAINT "dicom_workbench_bundles_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_commissions" ADD CONSTRAINT "doctor_commissions_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_payrolls" ADD CONSTRAINT "doctor_payrolls_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_payrolls" ADD CONSTRAINT "doctor_payrolls_user_id_users_id_fk" FOREIGN KEY (user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_payrolls" ADD CONSTRAINT "doctor_payrolls_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_assistants" ADD CONSTRAINT "doctor_assistants_assistant_id_users_id_fk" FOREIGN KEY (assistant_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_assistants" ADD CONSTRAINT "doctor_assistants_doctor_id_users_id_fk" FOREIGN KEY (doctor_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "document_templates" ADD CONSTRAINT "document_templates_category_id_fk" FOREIGN KEY (category_id) REFERENCES document_template_categories(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "document_templates" ADD CONSTRAINT "document_templates_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "drill_protocols" ADD CONSTRAINT "drill_protocols_created_by_user_id_users_id_fk" FOREIGN KEY (created_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "drill_protocols" ADD CONSTRAINT "drill_protocols_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "drill_protocols" ADD CONSTRAINT "drill_protocols_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "drill_protocols" ADD CONSTRAINT "drill_protocols_treatment_plan_id_treatment_plans_id_fk" FOREIGN KEY (treatment_plan_id) REFERENCES treatment_plans(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "egisz_logs" ADD CONSTRAINT "egisz_logs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "egisz_logs" ADD CONSTRAINT "egisz_logs_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "egisz_logs" ADD CONSTRAINT "egisz_logs_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "family_groups" ADD CONSTRAINT "family_groups_organization_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "family_groups" ADD CONSTRAINT "family_groups_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_issued_by_user_id_users_id_fk" FOREIGN KEY (issued_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_visit_patient_organization_fk" FOREIGN KEY (visit_id, patient_id, organization_id) REFERENCES visits(id, patient_id, organization_id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_voided_by_user_id_users_id_fk" FOREIGN KEY (voided_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_annotations" ADD CONSTRAINT "imaging_annotations_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_annotations" ADD CONSTRAINT "imaging_annotations_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_annotations" ADD CONSTRAINT "imaging_annotations_series_id_imaging_series_id_fk" FOREIGN KEY (series_id) REFERENCES imaging_series(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_annotations" ADD CONSTRAINT "imaging_annotations_study_id_imaging_studies_id_fk" FOREIGN KEY (study_id) REFERENCES imaging_studies(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_instances" ADD CONSTRAINT "imaging_instances_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_instances" ADD CONSTRAINT "imaging_instances_series_id_imaging_series_id_fk" FOREIGN KEY (series_id) REFERENCES imaging_series(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_series" ADD CONSTRAINT "imaging_series_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_series" ADD CONSTRAINT "imaging_series_study_id_imaging_studies_id_fk" FOREIGN KEY (study_id) REFERENCES imaging_studies(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_studies" ADD CONSTRAINT "imaging_studies_doctor_id_fkey" FOREIGN KEY (doctor_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_studies" ADD CONSTRAINT "imaging_studies_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_studies" ADD CONSTRAINT "imaging_studies_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_studies" ADD CONSTRAINT "imaging_studies_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_viewer_sessions" ADD CONSTRAINT "imaging_viewer_sessions_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_viewer_sessions" ADD CONSTRAINT "imaging_viewer_sessions_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_viewer_sessions" ADD CONSTRAINT "imaging_viewer_sessions_study_id_imaging_studies_id_fk" FOREIGN KEY (study_id) REFERENCES imaging_studies(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "imaging_viewer_sessions" ADD CONSTRAINT "imaging_viewer_sessions_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "ingested_patients_mapping" ADD CONSTRAINT "ingested_patients_mapping_local_patient_id_patients_id_fk" FOREIGN KEY (local_patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "ingested_patients_mapping" ADD CONSTRAINT "ingested_patients_mapping_source_id_ingestion_sources_id_fk" FOREIGN KEY (source_id) REFERENCES ingestion_sources(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "ingestion_sources" ADD CONSTRAINT "ingestion_sources_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "insurance_contracts" ADD CONSTRAINT "insurance_contracts_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_doctor_id_users_id_fk" FOREIGN KEY (doctor_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_fitting_appointment_id_appointments_id_fk" FOREIGN KEY (fitting_appointment_id) REFERENCES appointments(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_parent_lab_order_id_lab_orders_id_fk" FOREIGN KEY (parent_lab_order_id) REFERENCES lab_orders(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "messenger_inbound_events" ADD CONSTRAINT "messenger_inbound_events_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_templates" ADD CONSTRAINT "migration_templates_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_anamnesis" ADD CONSTRAINT "patient_anamnesis_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_ct_plannings" ADD CONSTRAINT "patient_ct_plannings_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_ct_plannings" ADD CONSTRAINT "patient_ct_plannings_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_invoices" ADD CONSTRAINT "patient_invoices_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_invoices" ADD CONSTRAINT "patient_invoices_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_invoices" ADD CONSTRAINT "patient_invoices_treatment_plan_id_fkey" FOREIGN KEY (treatment_plan_id) REFERENCES treatment_plans(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_invoices" ADD CONSTRAINT "patient_invoices_treatment_plan_id_treatment_plans_id_fk" FOREIGN KEY (treatment_plan_id) REFERENCES treatment_plans(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patients" ADD CONSTRAINT "patients_home_clinic_id_fkey" FOREIGN KEY (home_clinic_id) REFERENCES clinics(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patients" ADD CONSTRAINT "patients_merged_into_patient_id_fkey" FOREIGN KEY (merged_into_patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patients" ADD CONSTRAINT "patients_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payment_installments" ADD CONSTRAINT "payment_installments_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_installment_contract_id_fkey" FOREIGN KEY (installment_contract_id) REFERENCES installment_contracts(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_fkey" FOREIGN KEY (invoice_id) REFERENCES patient_invoices(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_parent_payment_id_fkey" FOREIGN KEY (parent_payment_id) REFERENCES payments(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "procedure_material_rules" ADD CONSTRAINT "procedure_material_rules_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "protocol_templates" ADD CONSTRAINT "protocol_templates_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "scheduler_reservations" ADD CONSTRAINT "scheduler_reservations_appointment_id_appointments_id_fk" FOREIGN KEY (appointment_id) REFERENCES appointments(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "scheduler_reservations" ADD CONSTRAINT "scheduler_reservations_assigned_doctor_id_users_id_fk" FOREIGN KEY (assigned_doctor_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "scheduler_reservations" ADD CONSTRAINT "scheduler_reservations_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "scheduler_reservations" ADD CONSTRAINT "scheduler_reservations_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "scheduler_reservations" ADD CONSTRAINT "scheduler_reservations_treatment_plan_id_treatment_plans_id_fk" FOREIGN KEY (treatment_plan_id) REFERENCES treatment_plans(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "service_catalog_items" ADD CONSTRAINT "service_catalog_items_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "sterilization_logs" ADD CONSTRAINT "sterilization_logs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "tooth_states" ADD CONSTRAINT "tooth_states_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "tooth_states" ADD CONSTRAINT "tooth_states_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_items" ADD CONSTRAINT "treatment_items_invoice_id_patient_invoices_id_fk" FOREIGN KEY (invoice_id) REFERENCES patient_invoices(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_items" ADD CONSTRAINT "treatment_items_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_items" ADD CONSTRAINT "treatment_items_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_items" ADD CONSTRAINT "treatment_items_planned_chair_id_chairs_id_fk" FOREIGN KEY (planned_chair_id) REFERENCES chairs(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_items" ADD CONSTRAINT "treatment_items_planned_doctor_user_id_users_id_fk" FOREIGN KEY (planned_doctor_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_items" ADD CONSTRAINT "treatment_items_service_id_service_catalog_items_id_fk" FOREIGN KEY (service_id) REFERENCES service_catalog_items(id) ON DELETE RESTRICT;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_items" ADD CONSTRAINT "treatment_items_treatment_plan_id_treatment_plans_id_fk" FOREIGN KEY (treatment_plan_id) REFERENCES treatment_plans(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_items" ADD CONSTRAINT "treatment_items_treatment_plan_item_id_treatment_plan_items_new" FOREIGN KEY (treatment_plan_item_id) REFERENCES treatment_plan_items_new(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_items" ADD CONSTRAINT "treatment_items_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_items_new" ADD CONSTRAINT "treatment_plan_items_new_doctor_id_fkey" FOREIGN KEY (doctor_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_items_new" ADD CONSTRAINT "treatment_plan_items_new_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_items_new" ADD CONSTRAINT "treatment_plan_items_new_plan_id_treatment_plans_id_fk" FOREIGN KEY (plan_id) REFERENCES treatment_plans(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "users" ADD CONSTRAINT "users_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "visit_diaries" ADD CONSTRAINT "visit_diaries_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "visit_diary_revisions" ADD CONSTRAINT "visit_diary_revisions_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "visit_templates" ADD CONSTRAINT "visit_templates_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "visits" ADD CONSTRAINT "visits_appointment_id_appointments_id_fk" FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "visits" ADD CONSTRAINT "visits_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "visits" ADD CONSTRAINT "visits_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "xray_scans" ADD CONSTRAINT "xray_scans_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "xray_scans" ADD CONSTRAINT "xray_scans_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "xray_scans" ADD CONSTRAINT "xray_scans_visit_id_visits_id_fk" FOREIGN KEY (visit_id) REFERENCES visits(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_batch_id_fkey" FOREIGN KEY (batch_id) REFERENCES stock_batches(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_warehouse_id_fkey" FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_workflows" ADD CONSTRAINT "clinic_workflows_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "advance_deposit_taggings" ADD CONSTRAINT "advance_deposit_taggings_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "advance_deposit_taggings" ADD CONSTRAINT "advance_deposit_taggings_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "alternative_treatment_plans" ADD CONSTRAINT "alternative_treatment_plans_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_chairs" ADD CONSTRAINT "clinic_chairs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "collaborative_chat_processing_states" ADD CONSTRAINT "collaborative_chat_processing_states_organization_id_organizati" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_outbox" ADD CONSTRAINT "communication_outbox_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES communication_campaigns(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_outbox" ADD CONSTRAINT "communication_outbox_clinic_id_clinics_id_fk" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_outbox" ADD CONSTRAINT "communication_outbox_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_outbox" ADD CONSTRAINT "communication_outbox_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_outbox" ADD CONSTRAINT "communication_outbox_task_id_communication_tasks_id_fk" FOREIGN KEY (task_id) REFERENCES communication_tasks(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_outbox" ADD CONSTRAINT "communication_outbox_template_id_communication_templates_id_fk" FOREIGN KEY (template_id) REFERENCES communication_templates(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_settings" ADD CONSTRAINT "communication_settings_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "custom_crm_task_types" ADD CONSTRAINT "custom_crm_task_types_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dadata_geocoded_addresses" ADD CONSTRAINT "dadata_geocoded_addresses_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "radiology_ai_findings" ADD CONSTRAINT "diagnocat_ai_findings_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "radiology_ai_reports" ADD CONSTRAINT "diagnocat_reports_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "egisz_blank_permissions" ADD CONSTRAINT "egisz_blank_permissions_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "egisz_multiple_diagnoses" ADD CONSTRAINT "egisz_multiple_diagnoses_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "egisz_multiple_diagnoses" ADD CONSTRAINT "egisz_multiple_diagnoses_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "external_schedule_action_logs" ADD CONSTRAINT "external_schedule_action_logs_organization_id_organizations_id_" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "landing_field_mappings" ADD CONSTRAINT "landing_field_mappings_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_entity_links" ADD CONSTRAINT "migration_entity_links_created_by_run_id_migration_runs_id_fk" FOREIGN KEY (created_by_run_id) REFERENCES migration_runs(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_entity_links" ADD CONSTRAINT "migration_entity_links_last_updated_by_run_id_fkey" FOREIGN KEY (last_updated_by_run_id) REFERENCES migration_runs(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_entity_links" ADD CONSTRAINT "migration_entity_links_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_quarantine_records" ADD CONSTRAINT "migration_quarantine_records_organization_id_organizations_id_f" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_quarantine_records" ADD CONSTRAINT "migration_quarantine_records_resolved_by_user_id_users_id_fk" FOREIGN KEY (resolved_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_quarantine_records" ADD CONSTRAINT "migration_quarantine_records_run_id_migration_runs_id_fk" FOREIGN KEY (run_id) REFERENCES migration_runs(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_quarantine_records" ADD CONSTRAINT "migration_quarantine_records_staging_record_id_migration_stagin" FOREIGN KEY (staging_record_id) REFERENCES migration_staging_records(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_reconciliations" ADD CONSTRAINT "migration_reconciliations_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_reconciliations" ADD CONSTRAINT "migration_reconciliations_run_id_migration_runs_id_fk" FOREIGN KEY (run_id) REFERENCES migration_runs(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_runs" ADD CONSTRAINT "migration_runs_bundle_id_fkey" FOREIGN KEY (bundle_id) REFERENCES migration_bundles(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_runs" ADD CONSTRAINT "migration_runs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_runs" ADD CONSTRAINT "migration_runs_started_by_user_id_users_id_fk" FOREIGN KEY (started_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_staging_records" ADD CONSTRAINT "migration_staging_records_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_staging_records" ADD CONSTRAINT "migration_staging_records_run_id_migration_runs_id_fk" FOREIGN KEY (run_id) REFERENCES migration_runs(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_archive_reasons_and_blacklists" ADD CONSTRAINT "patient_archive_reasons_and_blacklists_organization_id_organiza" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_communication_consents" ADD CONSTRAINT "patient_communication_consents_decided_by_user_id_users_id_fk" FOREIGN KEY (decided_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_communication_consents" ADD CONSTRAINT "patient_communication_consents_organization_id_organizations_id" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_communication_consents" ADD CONSTRAINT "patient_communication_consents_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_communication_timelines" ADD CONSTRAINT "patient_communication_timelines_organization_id_organizations_i" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_duplicate_merge_queues" ADD CONSTRAINT "patient_duplicate_merge_queues_organization_id_organizations_id" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_reclamations" ADD CONSTRAINT "patient_reclamations_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_task_tickets" ADD CONSTRAINT "patient_task_tickets_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "portal_otp_codes" ADD CONSTRAINT "portal_otp_codes_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "portal_otp_codes" ADD CONSTRAINT "portal_otp_codes_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "previous_chat_dialog_histories" ADD CONSTRAINT "previous_chat_dialog_histories_organization_id_organizations_id" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "pricelist_doctor_payrolls" ADD CONSTRAINT "pricelist_doctor_payrolls_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "prodoctorov_sync_exports" ADD CONSTRAINT "prodoctorov_sync_exports_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "rebooking_conversion_rules" ADD CONSTRAINT "rebooking_conversion_rules_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "recent_patient_history" ADD CONSTRAINT "recent_patient_history_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "recent_patient_history" ADD CONSTRAINT "recent_patient_history_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "sberbank_transactions" ADD CONSTRAINT "sberbank_transactions_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "schedule_clipboard_items" ADD CONSTRAINT "schedule_clipboard_items_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "schedule_time_reservations" ADD CONSTRAINT "schedule_time_reservations_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "services" ADD CONSTRAINT "services_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "single_session_enforcements" ADD CONSTRAINT "single_session_enforcements_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "system_ram_watchdogs" ADD CONSTRAINT "system_ram_watchdogs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "tooth_state_history" ADD CONSTRAINT "tooth_state_history_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "tooth_state_history" ADD CONSTRAINT "tooth_state_history_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_print_odontograms" ADD CONSTRAINT "treatment_plan_print_odontograms_organization_id_organizations_" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_stages" ADD CONSTRAINT "treatment_plan_stages_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_stages" ADD CONSTRAINT "treatment_plan_stages_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES treatment_plans(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "uis_call_speech_transcripts" ADD CONSTRAINT "uis_call_speech_transcripts_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "uis_sms_chat_quotas" ADD CONSTRAINT "uis_sms_chat_quotas_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "urgent_schedule_requests" ADD CONSTRAINT "urgent_schedule_requests_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "visit_examination_photo_links" ADD CONSTRAINT "visit_examination_photo_links_organization_id_organizations_id_" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "yandex_calendar_syncs" ADD CONSTRAINT "yandex_calendar_syncs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_stages_auto_archive" ADD CONSTRAINT "treatment_plan_stages_auto_archive_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_campaigns" ADD CONSTRAINT "communication_campaigns_clinic_id_fkey" FOREIGN KEY (clinic_id) REFERENCES clinics(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_campaigns" ADD CONSTRAINT "communication_campaigns_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_campaigns" ADD CONSTRAINT "communication_campaigns_launched_by_user_id_fkey" FOREIGN KEY (launched_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_campaigns" ADD CONSTRAINT "communication_campaigns_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "communication_campaigns" ADD CONSTRAINT "communication_campaigns_template_id_fkey" FOREIGN KEY (template_id) REFERENCES communication_templates(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointment_action_codes" ADD CONSTRAINT "appointment_action_codes_appointment_id_fkey" FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "appointment_action_codes" ADD CONSTRAINT "appointment_action_codes_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_duplicate_decisions" ADD CONSTRAINT "patient_duplicate_decisions_decided_by_user_id_fkey" FOREIGN KEY (decided_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_duplicate_decisions" ADD CONSTRAINT "patient_duplicate_decisions_left_patient_id_fkey" FOREIGN KEY (left_patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_duplicate_decisions" ADD CONSTRAINT "patient_duplicate_decisions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_duplicate_decisions" ADD CONSTRAINT "patient_duplicate_decisions_right_patient_id_fkey" FOREIGN KEY (right_patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "fiscal_receipt_queue" ADD CONSTRAINT "fiscal_receipt_queue_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "fiscal_receipt_queue" ADD CONSTRAINT "fiscal_receipt_queue_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "fiscal_receipt_queue" ADD CONSTRAINT "fiscal_receipt_queue_visit_id_fkey" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "system_background_jobs" ADD CONSTRAINT "system_background_jobs_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "mdlp_items" ADD CONSTRAINT "mdlp_items_batch_id_fkey" FOREIGN KEY (batch_id) REFERENCES stock_batches(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "mdlp_items" ADD CONSTRAINT "mdlp_items_inventory_item_id_fkey" FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "mdlp_items" ADD CONSTRAINT "mdlp_items_inventory_transaction_id_fkey" FOREIGN KEY (inventory_transaction_id) REFERENCES inventory_transactions(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "mdlp_items" ADD CONSTRAINT "mdlp_items_warehouse_id_fkey" FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_transfer_items" ADD CONSTRAINT "inventory_transfer_items_inventory_item_id_fkey" FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_transfer_items" ADD CONSTRAINT "inventory_transfer_items_transfer_id_fkey" FOREIGN KEY (transfer_id) REFERENCES inventory_transfers(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "sync_idempotency_records" ADD CONSTRAINT "sync_idempotency_records_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "sync_entity_vectors" ADD CONSTRAINT "sync_entity_vectors_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "copilot_pending_actions" ADD CONSTRAINT "copilot_pending_actions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "copilot_pending_actions" ADD CONSTRAINT "copilot_pending_actions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinical_knowledge_embeddings" ADD CONSTRAINT "clinical_knowledge_embeddings_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "copilot_sessions" ADD CONSTRAINT "copilot_sessions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "copilot_sessions" ADD CONSTRAINT "copilot_sessions_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "copilot_sessions" ADD CONSTRAINT "copilot_sessions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "copilot_messages" ADD CONSTRAINT "copilot_messages_session_id_fkey" FOREIGN KEY (session_id) REFERENCES copilot_sessions(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dms_guarantee_letters" ADD CONSTRAINT "dms_guarantee_letters_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES insurance_contracts(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dms_guarantee_letters" ADD CONSTRAINT "dms_guarantee_letters_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dms_guarantee_letters" ADD CONSTRAINT "dms_guarantee_letters_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_price_freeze_tokens" ADD CONSTRAINT "treatment_plan_price_freeze_tokens_issued_by_user_id_fkey" FOREIGN KEY (issued_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_price_freeze_tokens" ADD CONSTRAINT "treatment_plan_price_freeze_tokens_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_price_freeze_tokens" ADD CONSTRAINT "treatment_plan_price_freeze_tokens_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_plan_price_freeze_tokens" ADD CONSTRAINT "treatment_plan_price_freeze_tokens_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES treatment_plans(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_archive_reasons" ADD CONSTRAINT "patient_archive_reasons_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_tooth_defects" ADD CONSTRAINT "patient_tooth_defects_defect_id_fkey" FOREIGN KEY (defect_id) REFERENCES tooth_defects_catalog(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_tooth_defects" ADD CONSTRAINT "patient_tooth_defects_diagnosed_by_doctor_id_fkey" FOREIGN KEY (diagnosed_by_doctor_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_tooth_defects" ADD CONSTRAINT "patient_tooth_defects_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_tooth_defects" ADD CONSTRAINT "patient_tooth_defects_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_tooth_defects" ADD CONSTRAINT "patient_tooth_defects_tooth_code_fkey" FOREIGN KEY (tooth_code) REFERENCES clinical_teeth_catalog(code);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_tooth_defects" ADD CONSTRAINT "patient_tooth_defects_visit_id_fkey" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "outpatient_templates" ADD CONSTRAINT "outpatient_templates_category_id_fkey" FOREIGN KEY (category_id) REFERENCES outpatient_template_categories(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "outpatient_verifications" ADD CONSTRAINT "outpatient_verifications_cmo_user_id_fkey" FOREIGN KEY (cmo_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "outpatient_verifications" ADD CONSTRAINT "outpatient_verifications_doctor_id_fkey" FOREIGN KEY (doctor_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "outpatient_verifications" ADD CONSTRAINT "outpatient_verifications_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "outpatient_verifications" ADD CONSTRAINT "outpatient_verifications_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "outpatient_verifications" ADD CONSTRAINT "outpatient_verifications_visit_id_fkey" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_box_shifts" ADD CONSTRAINT "cash_box_shifts_cash_box_id_fkey" FOREIGN KEY (cash_box_id) REFERENCES cash_boxes(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_box_shifts" ADD CONSTRAINT "cash_box_shifts_closed_by_user_id_fkey" FOREIGN KEY (closed_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_box_shifts" ADD CONSTRAINT "cash_box_shifts_opened_by_user_id_fkey" FOREIGN KEY (opened_by_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_box_shifts" ADD CONSTRAINT "cash_box_shifts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_expense_reasons" ADD CONSTRAINT "cash_expense_reasons_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_cash_box_id_fkey" FOREIGN KEY (cash_box_id) REFERENCES cash_boxes(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_lab_order_id_fkey" FOREIGN KEY (lab_order_id) REFERENCES lab_orders(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_operator_id_fkey" FOREIGN KEY (operator_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_reason_id_fkey" FOREIGN KEY (reason_id) REFERENCES cash_expense_reasons(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_shift_id_fkey" FOREIGN KEY (shift_id) REFERENCES cash_box_shifts(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "installment_contracts" ADD CONSTRAINT "installment_contracts_invoice_id_fkey" FOREIGN KEY (invoice_id) REFERENCES patient_invoices(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "installment_contracts" ADD CONSTRAINT "installment_contracts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "installment_contracts" ADD CONSTRAINT "installment_contracts_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "installment_contracts" ADD CONSTRAINT "installment_contracts_treatment_plan_id_fkey" FOREIGN KEY (treatment_plan_id) REFERENCES treatment_plans(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "installment_tranches" ADD CONSTRAINT "installment_tranches_cash_operation_id_fkey" FOREIGN KEY (cash_operation_id) REFERENCES cash_operations(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "installment_tranches" ADD CONSTRAINT "installment_tranches_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES installment_contracts(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "installment_tranches" ADD CONSTRAINT "installment_tranches_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_payment_rewards" ADD CONSTRAINT "doctor_payment_rewards_doctor_id_fkey" FOREIGN KEY (doctor_id) REFERENCES users(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_payment_rewards" ADD CONSTRAINT "doctor_payment_rewards_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_payroll_statements" ADD CONSTRAINT "doctor_payroll_statements_doctor_id_fkey" FOREIGN KEY (doctor_id) REFERENCES users(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_payroll_statements" ADD CONSTRAINT "doctor_payroll_statements_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_inventory_item_id_fkey" FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_warehouse_id_fkey" FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "procedure_tech_cards" ADD CONSTRAINT "procedure_tech_cards_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "procedure_tech_cards" ADD CONSTRAINT "procedure_tech_cards_service_id_fkey" FOREIGN KEY (service_id) REFERENCES service_catalog_items(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "procedure_tech_card_items" ADD CONSTRAINT "procedure_tech_card_items_alternative_inventory_item_id_fkey" FOREIGN KEY (alternative_inventory_item_id) REFERENCES inventory_items(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "procedure_tech_card_items" ADD CONSTRAINT "procedure_tech_card_items_inventory_item_id_fkey" FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "procedure_tech_card_items" ADD CONSTRAINT "procedure_tech_card_items_tech_card_id_fkey" FOREIGN KEY (tech_card_id) REFERENCES procedure_tech_cards(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_leak_detector_leads" ADD CONSTRAINT "crm_leak_detector_leads_assigned_admin_user_id_fkey" FOREIGN KEY (assigned_admin_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_leak_detector_leads" ADD CONSTRAINT "crm_leak_detector_leads_last_doctor_id_fkey" FOREIGN KEY (last_doctor_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_leak_detector_leads" ADD CONSTRAINT "crm_leak_detector_leads_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_leak_detector_leads" ADD CONSTRAINT "crm_leak_detector_leads_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_leak_detector_leads" ADD CONSTRAINT "crm_leak_detector_leads_rebooked_appointment_id_fkey" FOREIGN KEY (rebooked_appointment_id) REFERENCES appointments(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_consumables" ADD CONSTRAINT "treatment_consumables_inventory_item_id_fkey" FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_consumables" ADD CONSTRAINT "treatment_consumables_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_consumable_deductions" ADD CONSTRAINT "treatment_consumable_deductions_doctor_id_fkey" FOREIGN KEY (doctor_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "treatment_consumable_deductions" ADD CONSTRAINT "treatment_consumable_deductions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "sterilizer_equipments" ADD CONSTRAINT "sterilizer_equipments_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_preferences" ADD CONSTRAINT "doctor_preferences_doctor_id_fkey" FOREIGN KEY (doctor_id) REFERENCES users(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_preferences" ADD CONSTRAINT "doctor_preferences_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_relationships" ADD CONSTRAINT "patient_relationships_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_relationships" ADD CONSTRAINT "patient_relationships_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_relationships" ADD CONSTRAINT "patient_relationships_related_patient_id_fkey" FOREIGN KEY (related_patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "periodontogram_snapshots" ADD CONSTRAINT "periodontogram_snapshots_closed_by_user_id_fkey" FOREIGN KEY (closed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "periodontogram_snapshots" ADD CONSTRAINT "periodontogram_snapshots_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "periodontogram_snapshots" ADD CONSTRAINT "periodontogram_snapshots_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "periodontogram_snapshots" ADD CONSTRAINT "periodontogram_snapshots_recorded_by_user_id_fkey" FOREIGN KEY (recorded_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "periodontogram_snapshots" ADD CONSTRAINT "periodontogram_snapshots_visit_id_fkey" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "periodontogram_teeth" ADD CONSTRAINT "periodontogram_teeth_snapshot_id_fkey" FOREIGN KEY (snapshot_id) REFERENCES periodontogram_snapshots(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "periodontogram_sites" ADD CONSTRAINT "periodontogram_sites_snapshot_id_fkey" FOREIGN KEY (snapshot_id) REFERENCES periodontogram_snapshots(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "periodontogram_sites" ADD CONSTRAINT "periodontogram_sites_tooth_id_fkey" FOREIGN KEY (tooth_id) REFERENCES periodontogram_teeth(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_lead_stage_history" ADD CONSTRAINT "crm_lead_stage_history_changed_by_user_id_fkey" FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_lead_stage_history" ADD CONSTRAINT "crm_lead_stage_history_lead_id_fkey" FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "crm_lead_stage_history" ADD CONSTRAINT "crm_lead_stage_history_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "staff_chat_channels" ADD CONSTRAINT "staff_chat_channels_direct_user1_id_fkey" FOREIGN KEY (direct_user1_id) REFERENCES users(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "staff_chat_channels" ADD CONSTRAINT "staff_chat_channels_direct_user2_id_fkey" FOREIGN KEY (direct_user2_id) REFERENCES users(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "staff_chat_channels" ADD CONSTRAINT "staff_chat_channels_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "staff_chat_messages" ADD CONSTRAINT "staff_chat_messages_channel_id_fkey" FOREIGN KEY (channel_id) REFERENCES staff_chat_channels(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "staff_chat_messages" ADD CONSTRAINT "staff_chat_messages_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "staff_chat_messages" ADD CONSTRAINT "staff_chat_messages_sender_user_id_fkey" FOREIGN KEY (sender_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_clinic_id_fkey" FOREIGN KEY (clinic_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_vk_bot_configs" ADD CONSTRAINT "dente_vk_bot_configs_clinic_id_fkey" FOREIGN KEY (clinic_id) REFERENCES clinics(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_vk_bot_configs" ADD CONSTRAINT "dente_vk_bot_configs_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_vk_user_accounts" ADD CONSTRAINT "dente_vk_user_accounts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_vk_user_accounts" ADD CONSTRAINT "dente_vk_user_accounts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_account_configs" ADD CONSTRAINT "dente_telegram_account_configs_clinic_id_fkey" FOREIGN KEY (clinic_id) REFERENCES clinics(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_account_configs" ADD CONSTRAINT "dente_telegram_account_configs_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "dente_telegram_account_configs" ADD CONSTRAINT "dente_telegram_account_configs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_recalls" ADD CONSTRAINT "patient_recalls_appointment_id_fkey" FOREIGN KEY (appointment_id) REFERENCES appointments(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_recalls" ADD CONSTRAINT "patient_recalls_doctor_id_fkey" FOREIGN KEY (doctor_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_recalls" ADD CONSTRAINT "patient_recalls_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_recalls" ADD CONSTRAINT "patient_recalls_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_recalls" ADD CONSTRAINT "patient_recalls_scheduled_appointment_id_fkey" FOREIGN KEY (scheduled_appointment_id) REFERENCES appointments(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_document_id_fkey" FOREIGN KEY (document_id) REFERENCES generated_documents(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_shift_rosters" ADD CONSTRAINT "doctor_shift_rosters_clinic_id_fkey" FOREIGN KEY (clinic_id) REFERENCES clinics(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "doctor_shift_rosters" ADD CONSTRAINT "doctor_shift_rosters_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "warranty_certificates" ADD CONSTRAINT "warranty_certificates_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "warranty_certificates" ADD CONSTRAINT "warranty_certificates_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "warranty_certificates" ADD CONSTRAINT "warranty_certificates_visit_id_fkey" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "gift_certificates" ADD CONSTRAINT "gift_certificates_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "gift_certificates" ADD CONSTRAINT "gift_certificates_purchaser_patient_id_fkey" FOREIGN KEY (purchaser_patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "gift_certificates" ADD CONSTRAINT "gift_certificates_recipient_patient_id_fkey" FOREIGN KEY (recipient_patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "gift_certificates" ADD CONSTRAINT "gift_certificates_related_payment_id_fkey" FOREIGN KEY (related_payment_id) REFERENCES payments(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_photo_protocols" ADD CONSTRAINT "patient_photo_protocols_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_photo_protocols" ADD CONSTRAINT "patient_photo_protocols_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "patient_photo_protocols" ADD CONSTRAINT "patient_photo_protocols_visit_id_fkey" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_fkey" FOREIGN KEY (invoice_id) REFERENCES patient_invoices(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "intraoral_scan_sessions" ADD CONSTRAINT "intraoral_scan_sessions_lab_order_id_fkey" FOREIGN KEY (lab_order_id) REFERENCES lab_orders(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "intraoral_scan_sessions" ADD CONSTRAINT "intraoral_scan_sessions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "intraoral_scan_sessions" ADD CONSTRAINT "intraoral_scan_sessions_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "intraoral_scan_sessions" ADD CONSTRAINT "intraoral_scan_sessions_visit_id_fkey" FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_hardware_devices" ADD CONSTRAINT "clinic_hardware_devices_chair_id_fkey" FOREIGN KEY (chair_id) REFERENCES chairs(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_hardware_devices" ADD CONSTRAINT "clinic_hardware_devices_clinic_id_fkey" FOREIGN KEY (clinic_id) REFERENCES clinics(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_hardware_devices" ADD CONSTRAINT "clinic_hardware_devices_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_hardware_devices" ADD CONSTRAINT "clinic_hardware_devices_workstation_id_fkey" FOREIGN KEY (workstation_id) REFERENCES workstation_profiles(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "medflex_integrations" ADD CONSTRAINT "medflex_integrations_default_chair_id_fkey" FOREIGN KEY (default_chair_id) REFERENCES chairs(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "medflex_integrations" ADD CONSTRAINT "medflex_integrations_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "medflex_doctor_mappings" ADD CONSTRAINT "medflex_doctor_mappings_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "medflex_doctor_mappings" ADD CONSTRAINT "medflex_doctor_mappings_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "medflex_webhook_logs" ADD CONSTRAINT "medflex_webhook_logs_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_supplier_invoices" ADD CONSTRAINT "inventory_supplier_invoices_created_by_fkey" FOREIGN KEY (created_by) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_supplier_invoices" ADD CONSTRAINT "inventory_supplier_invoices_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_supplier_invoices" ADD CONSTRAINT "inventory_supplier_invoices_warehouse_id_fkey" FOREIGN KEY (warehouse_id) REFERENCES warehouses(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_supplier_invoice_items" ADD CONSTRAINT "inventory_supplier_invoice_items_inventory_item_id_fkey" FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "inventory_supplier_invoice_items" ADD CONSTRAINT "inventory_supplier_invoice_items_invoice_id_fkey" FOREIGN KEY (invoice_id) REFERENCES inventory_supplier_invoices(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "portal_revoked_tokens" ADD CONSTRAINT "portal_revoked_tokens_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "portal_revoked_tokens" ADD CONSTRAINT "portal_revoked_tokens_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "mdlp_outbox" ADD CONSTRAINT "mdlp_outbox_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "schedule_slot_leases" ADD CONSTRAINT "schedule_slot_leases_chair_id_fkey" FOREIGN KEY (chair_id) REFERENCES chairs(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "schedule_slot_leases" ADD CONSTRAINT "schedule_slot_leases_doctor_user_id_fkey" FOREIGN KEY (doctor_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "schedule_slot_leases" ADD CONSTRAINT "schedule_slot_leases_holder_user_id_fkey" FOREIGN KEY (holder_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "schedule_slot_leases" ADD CONSTRAINT "schedule_slot_leases_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "schedule_slot_leases" ADD CONSTRAINT "schedule_slot_leases_patient_id_fkey" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "commerceml_exported_packages" ADD CONSTRAINT "commerceml_exported_packages_exported_by_user_id_fkey" FOREIGN KEY (exported_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "commerceml_exported_packages" ADD CONSTRAINT "commerceml_exported_packages_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "commerceml_sync_journal" ADD CONSTRAINT "commerceml_sync_journal_actor_user_id_fkey" FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "commerceml_sync_journal" ADD CONSTRAINT "commerceml_sync_journal_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_uploaded_by_user_id_fkey" FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "bank_statement_transactions" ADD CONSTRAINT "bank_statement_transactions_matched_cash_operation_id_fkey" FOREIGN KEY (matched_cash_operation_id) REFERENCES cash_operations(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "bank_statement_transactions" ADD CONSTRAINT "bank_statement_transactions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "bank_statement_transactions" ADD CONSTRAINT "bank_statement_transactions_statement_id_fkey" FOREIGN KEY (statement_id) REFERENCES bank_statements(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "sync_tombstones" ADD CONSTRAINT "sync_tombstones_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_closed_by_fkey" FOREIGN KEY (closed_by) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_reopened_by_fkey" FOREIGN KEY (reopened_by) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payroll_clawback_adjustments" ADD CONSTRAINT "payroll_clawback_adjustments_applied_statement_id_fkey" FOREIGN KEY (applied_statement_id) REFERENCES doctor_payroll_statements(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payroll_clawback_adjustments" ADD CONSTRAINT "payroll_clawback_adjustments_doctor_id_fkey" FOREIGN KEY (doctor_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payroll_clawback_adjustments" ADD CONSTRAINT "payroll_clawback_adjustments_invoice_id_fkey" FOREIGN KEY (invoice_id) REFERENCES patient_invoices(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payroll_clawback_adjustments" ADD CONSTRAINT "payroll_clawback_adjustments_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payroll_clawback_adjustments" ADD CONSTRAINT "payroll_clawback_adjustments_original_payment_id_fkey" FOREIGN KEY (original_payment_id) REFERENCES payments(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payroll_clawback_adjustments" ADD CONSTRAINT "payroll_clawback_adjustments_refund_payment_id_fkey" FOREIGN KEY (refund_payment_id) REFERENCES payments(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payroll_clawback_adjustments" ADD CONSTRAINT "payroll_clawback_adjustments_source_period_id_fkey" FOREIGN KEY (source_period_id) REFERENCES accounting_periods(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "payroll_clawback_adjustments" ADD CONSTRAINT "payroll_clawback_adjustments_target_period_id_fkey" FOREIGN KEY (target_period_id) REFERENCES accounting_periods(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "staff_sessions" ADD CONSTRAINT "staff_sessions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "staff_sessions" ADD CONSTRAINT "staff_sessions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_settings_v2" ADD CONSTRAINT "clinic_settings_v2_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_settings_v2" ADD CONSTRAINT "clinic_settings_v2_updated_by_user_id_fkey" FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_encrypted_secrets" ADD CONSTRAINT "clinic_encrypted_secrets_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinic_encrypted_secrets" ADD CONSTRAINT "clinic_encrypted_secrets_updated_by_user_id_fkey" FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "workstation_profiles" ADD CONSTRAINT "workstation_profiles_chair_id_fkey" FOREIGN KEY (chair_id) REFERENCES chairs(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "workstation_profiles" ADD CONSTRAINT "workstation_profiles_clinic_id_fkey" FOREIGN KEY (clinic_id) REFERENCES clinics(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "workstation_profiles" ADD CONSTRAINT "workstation_profiles_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "settings_audit_log" ADD CONSTRAINT "settings_audit_log_actor_user_id_fkey" FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "settings_audit_log" ADD CONSTRAINT "settings_audit_log_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "settings_audit_log" ADD CONSTRAINT "settings_audit_log_reverted_by_user_id_fkey" FOREIGN KEY (reverted_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "user_onboarding_progress" ADD CONSTRAINT "user_onboarding_progress_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "user_onboarding_progress" ADD CONSTRAINT "user_onboarding_progress_training_sandbox_patient_id_fkey" FOREIGN KEY (training_sandbox_patient_id) REFERENCES patients(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "user_onboarding_progress" ADD CONSTRAINT "user_onboarding_progress_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_bundles" ADD CONSTRAINT "migration_bundles_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_bundles" ADD CONSTRAINT "migration_bundles_parent_bundle_id_fkey" FOREIGN KEY (parent_bundle_id) REFERENCES migration_bundles(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_bundles" ADD CONSTRAINT "migration_bundles_started_by_user_id_fkey" FOREIGN KEY (started_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_bundle_sources" ADD CONSTRAINT "migration_bundle_sources_bundle_id_fkey" FOREIGN KEY (bundle_id) REFERENCES migration_bundles(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_bundle_sources" ADD CONSTRAINT "migration_bundle_sources_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_bundle_sources" ADD CONSTRAINT "migration_bundle_sources_run_id_fkey" FOREIGN KEY (run_id) REFERENCES migration_runs(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_delta_watermarks" ADD CONSTRAINT "migration_delta_watermarks_last_bundle_id_fkey" FOREIGN KEY (last_bundle_id) REFERENCES migration_bundles(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "migration_delta_watermarks" ADD CONSTRAINT "migration_delta_watermarks_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "sync_change_log" ADD CONSTRAINT "sync_change_log_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "ai_usage_ledger" ADD CONSTRAINT "ai_usage_ledger_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "ai_usage_ledger" ADD CONSTRAINT "ai_usage_ledger_user_id_users_id_fk" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "proactive_clinical_alerts" ADD CONSTRAINT "proactive_clinical_alerts_acknowledged_by_user_id_users_id_fk" FOREIGN KEY (acknowledged_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "proactive_clinical_alerts" ADD CONSTRAINT "proactive_clinical_alerts_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "proactive_clinical_alerts" ADD CONSTRAINT "proactive_clinical_alerts_patient_id_patients_id_fk" FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_users_id_fk" FOREIGN KEY (actor_user_id) REFERENCES users(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "clinical_audit_logs" ADD CONSTRAINT "clinical_audit_logs_organization_id_organizations_id_fk" FOREIGN KEY (organization_id) REFERENCES organizations(id);
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. INDEXES
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS accounting_periods_org_period_month_uidx ON accounting_periods USING btree (organization_id, period_month);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS accounting_periods_org_status_dates_idx ON accounting_periods USING btree (organization_id, status, start_date, end_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "advance_deposit_taggings_organizationId_idx" ON advance_deposit_taggings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS advance_deposit_taggings_patient_id_idx ON advance_deposit_taggings USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_advance_deposit_taggings_organization_id ON advance_deposit_taggings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "ai_jobs_imagingStudyId_idx" ON ai_jobs USING btree (imaging_study_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS ai_jobs_organization_storage_path_key ON ai_jobs USING btree (organization_id, input_storage_path);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "ai_jobs_patientId_idx" ON ai_jobs USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "ai_jobs_visitId_idx" ON ai_jobs USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ai_jobs_imaging_study_id ON ai_jobs USING btree (imaging_study_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ai_jobs_patient_id ON ai_jobs USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ai_jobs_visit_id ON ai_jobs USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ai_usage_ledger_org_created ON ai_usage_ledger USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ai_usage_ledger_org_feature_created ON ai_usage_ledger USING btree (organization_id, feature, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alternative_treatment_plans_organizationId_idx" ON alternative_treatment_plans USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_alternative_treatment_plans_organization_id ON alternative_treatment_plans USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS anesthesia_logs_org_patient_idx ON anesthesia_logs USING btree (organization_id, patient_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS anesthesia_logs_visit_idx ON anesthesia_logs USING btree (visit_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS appointment_action_codes_appointment_action_unique ON appointment_action_codes USING btree (appointment_id, action);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS appointment_action_codes_expiry_idx ON appointment_action_codes USING btree (expires_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS appointment_waitlists_org_created_idx ON appointment_waitlists USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS appointment_waitlists_org_status_idx ON appointment_waitlists USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "appointment_waitlists_organizationId_idx" ON appointment_waitlists USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "appointment_waitlists_patientId_idx" ON appointment_waitlists USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS appointment_waitlists_preferred_doctor_idx ON appointment_waitlists USING btree (preferred_doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointment_waitlists_organization_id ON appointment_waitlists USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointment_waitlists_patient_id ON appointment_waitlists USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appt_waitlists_pref_time_gin ON appointment_waitlists USING gin (preferred_time_ranges);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS appointments_org_conflict_idx ON appointments USING btree (organization_id, starts_at) WHERE (has_schedule_conflict = true);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS appointments_org_updated_id_idx ON appointments USING btree (organization_id, updated_at, id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS appointments_parent_appointment_id_idx ON appointments USING btree (parent_appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS appointments_stage_id_idx ON appointments USING btree (stage_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS appointments_treatment_plan_id_idx ON appointments USING btree (treatment_plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_assistant_user_id ON appointments USING btree (assistant_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_attribution ON appointments USING btree (organization_id, attributed_role, attributed_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_chair_id ON appointments USING btree (chair_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_created_at ON appointments USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_doctor_user_id ON appointments USING btree (doctor_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_org_chair_starts_at ON appointments USING btree (organization_id, chair_id, starts_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_org_doctor_time ON appointments USING btree (organization_id, doctor_user_id, starts_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_org_patient_starts_at ON appointments USING btree (organization_id, patient_id, starts_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_org_status ON appointments USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_org_time ON appointments USING btree (organization_id, starts_at, ends_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_appointments_patient_id ON appointments USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS attachments_organization_id_idx ON attachments USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS attachments_patient_id_idx ON attachments USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS attachments_visit_id_idx ON attachments USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_attachments_organization_id ON attachments USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_attachments_patient_id ON attachments USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_attachments_visit_id ON attachments USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_audit_events_actor_user_id ON ONLY public.audit_events USING btree (actor_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_audit_events_org_created_id_desc ON ONLY public.audit_events USING btree (organization_id, created_at DESC, id DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_audit_events_org_entity_created_desc ON ONLY public.audit_events USING btree (organization_id, entity_type, entity_id, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_audit_org_created ON ONLY public.audit_events USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS autoclave_daily_tests_autoclave_idx ON autoclave_daily_tests USING btree (organization_id, autoclave_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS autoclave_daily_tests_org_idx ON autoclave_daily_tests USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS bactericidal_equipments_org_idx ON bactericidal_equipments USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS bactericidal_irradiator_logs_date_idx ON bactericidal_irradiator_logs USING btree (date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS bactericidal_irradiator_logs_equip_idx ON bactericidal_irradiator_logs USING btree (equipment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS bactericidal_irradiator_logs_org_idx ON bactericidal_irradiator_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_bank_statement_tx_statement_id ON bank_statement_transactions USING btree (statement_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_statement_tx_org_fingerprint ON bank_statement_transactions USING btree (organization_id, tx_fingerprint);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_statements_org_source_hash ON bank_statements USING btree (organization_id, source_hash);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_bi_snapshots_chair_util_gin ON bi_analytics_snapshots USING gin (chair_utilization_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_bi_snapshots_cohort_ltv_gin ON bi_analytics_snapshots USING gin (cohort_ltv_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_bi_snapshots_doc_profit_gin ON bi_analytics_snapshots USING gin (doctor_profitability_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_bi_snapshots_plan_funnel_gin ON bi_analytics_snapshots USING gin (plan_funnel_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS bonus_transactions_patient_idx ON bonus_transactions USING btree (organization_id, patient_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS bonus_tx_org_created_idx ON bonus_transactions USING btree (organization_id, created_at);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS bonus_tx_org_mutation_unique ON bonus_transactions USING btree (organization_id, client_mutation_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS bonus_tx_related_invoice_idx ON bonus_transactions USING btree (related_invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS bonus_tx_related_payment_idx ON bonus_transactions USING btree (related_payment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_box_shifts_cash_box_id_idx ON cash_box_shifts USING btree (cash_box_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_box_shifts_opened_at_idx ON cash_box_shifts USING btree (organization_id, opened_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_box_shifts_organization_id_idx ON cash_box_shifts USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_box_shifts_status_idx ON cash_box_shifts USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_boxes_organization_id_idx ON cash_boxes USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_boxes_type_idx ON cash_boxes USING btree (type);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_expense_reasons_code_idx ON cash_expense_reasons USING btree (code);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_expense_reasons_org_idx ON cash_expense_reasons USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_ledger_invoice_id_idx ON cash_ledger USING btree (invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_ledger_timestamp_idx ON cash_ledger USING btree ("timestamp");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_cash_ledger_invoice ON cash_ledger USING btree (invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_cash_ledger_invoice_id ON cash_ledger USING btree (invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_cash_ledger_operator_id ON cash_ledger USING btree (operator_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_box_idx ON cash_operations USING btree (cash_box_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_invoice_id_idx ON cash_operations USING btree (invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_lab_order_id_idx ON cash_operations USING btree (lab_order_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_operator_id_idx ON cash_operations USING btree (operator_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_org_box_created_at_idx ON cash_operations USING btree (organization_id, cash_box_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_org_created_at_idx ON cash_operations USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_org_op_type_idx ON cash_operations USING btree (organization_id, operation_type);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_org_patient_created_idx ON cash_operations USING btree (organization_id, patient_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_patient_idx ON cash_operations USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_operations_shift_idx ON cash_operations USING btree (shift_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_shifts_organization_id_idx ON cash_shifts USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS cash_shifts_status_idx ON cash_shifts USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_cash_shifts_opened_by ON cash_shifts USING btree (opened_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_cash_shifts_org_opened_at ON cash_shifts USING btree (organization_id, opened_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_cash_shifts_org_status ON cash_shifts USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS chairs_clinic_id_idx ON chairs USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS chairs_org_active_idx ON chairs USING btree (organization_id, is_active);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS chairs_organization_id_idx ON chairs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_chairs_clinic_id ON chairs USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_chairs_organization_id ON chairs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_chairs_working_hours_gin ON chairs USING gin (working_hours);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "clinic_chairs_organizationId_idx" ON clinic_chairs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS clinic_chairs_organization_id_idx ON clinic_chairs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinic_chairs_organization_id ON clinic_chairs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinic_encrypted_secrets_kid ON clinic_encrypted_secrets USING btree (encryption_kid);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinic_encrypted_secrets_org_group ON clinic_encrypted_secrets USING btree (organization_id, provider_group);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS clinic_hardware_devices_organization_id_idx ON clinic_hardware_devices USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_hardware_devices_workstation ON clinic_hardware_devices USING btree (organization_id, workstation_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinic_settings_v2_org_key ON clinic_settings_v2 USING btree (organization_id, setting_key);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinic_settings_v2_org_scope ON clinic_settings_v2 USING btree (organization_id, scope_type, scope_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS clinic_workflows_org_idx ON clinic_workflows USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinical_audit_logs_actor_user_id ON ONLY public.clinical_audit_logs USING btree (actor_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinical_audit_logs_organization_id ON ONLY public.clinical_audit_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinical_audit_logs_patient_id ON ONLY public.clinical_audit_logs USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinical_audit_org_created ON ONLY public.clinical_audit_logs USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinical_audit_org_created_id_desc ON ONLY public.clinical_audit_logs USING btree (organization_id, created_at DESC, id DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "clinical_rules_organizationId_idx" ON clinical_rules USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinical_rules_organization_id ON clinical_rules USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS clinical_tasks_assigned_doctor_id_idx ON clinical_tasks USING btree (assigned_doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "clinical_tasks_organizationId_idx" ON clinical_tasks USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "clinical_tasks_patientId_idx" ON clinical_tasks USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS clinical_tasks_treatment_plan_id_idx ON clinical_tasks USING btree (treatment_plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinical_tasks_assigned_doctor ON clinical_tasks USING btree (assigned_doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinical_tasks_treatment_plan ON clinical_tasks USING btree (treatment_plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS clinics_organization_id_idx ON clinics USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_clinics_organization_id ON clinics USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "collaborative_chat_processing_states_organizationId_idx" ON collaborative_chat_processing_states USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_collaborative_chat_processing_states_organization_id ON collaborative_chat_processing_states USING btree (organization_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_commerceml_exported_packages_org_pkg ON commerceml_exported_packages USING btree (organization_id, package_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_commerceml_sync_journal_org_created ON commerceml_sync_journal USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_commerceml_sync_journal_org_sync_id ON commerceml_sync_journal USING btree (organization_id, sync_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_campaigns_due_idx ON communication_campaigns USING btree (scheduled_at) WHERE (status = 'scheduled'::communication_campaign_status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_campaigns_org_created_idx ON communication_campaigns USING btree (organization_id, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_events_actor_user_id_idx ON communication_events USING btree (actor_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_events_caller_phone_idx ON communication_events USING btree (caller_phone);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_events_clinic_id_idx ON communication_events USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_events_idempotency_key_idx ON communication_events USING btree (organization_id, idempotency_key);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_events_org_patient_created_idx ON communication_events USING btree (organization_id, patient_id, created_at DESC);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS communication_events_org_provider_call_id_idx ON communication_events USING btree (organization_id, provider_call_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_events_organization_id_idx ON communication_events USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_events_patient_id_idx ON communication_events USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_events_task_id_idx ON communication_events USING btree (task_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_events_actor_user_id ON communication_events USING btree (actor_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_events_clinic_id ON communication_events USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_events_organization_id ON communication_events USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_events_patient_id ON communication_events USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_events_task_id ON communication_events USING btree (task_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_outbox_campaign_idx ON communication_outbox USING btree (campaign_id) WHERE (campaign_id IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "communication_outbox_clinicId_idx" ON communication_outbox USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_outbox_due_idx ON communication_outbox USING btree (next_attempt_at) WHERE (status = 'queued'::communication_outbox_status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_outbox_org_created_idx ON communication_outbox USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_outbox_org_status_next_attempt_idx ON communication_outbox USING btree (organization_id, status, next_attempt_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "communication_outbox_patientId_idx" ON communication_outbox USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_outbox_patient_idx ON communication_outbox USING btree (organization_id, patient_id, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_outbox_provider_message_idx ON communication_outbox USING btree (provider_message_id) WHERE (provider_message_id IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_outbox_status_next_attempt_idx ON communication_outbox USING btree (status, next_attempt_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_outbox_stuck_idx ON communication_outbox USING btree (locked_at) WHERE (status = 'sending'::communication_outbox_status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "communication_outbox_taskId_idx" ON communication_outbox USING btree (task_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "communication_outbox_templateId_idx" ON communication_outbox USING btree (template_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_outbox_clinic_id ON communication_outbox USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_outbox_patient_id ON communication_outbox USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_outbox_task_id ON communication_outbox USING btree (task_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_outbox_template_id ON communication_outbox USING btree (template_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "communication_settings_organizationId_idx" ON communication_settings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_settings_organization_id ON communication_settings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_tasks_appointment_id_idx ON communication_tasks USING btree (appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_tasks_clinic_id_idx ON communication_tasks USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_tasks_document_id_idx ON communication_tasks USING btree (document_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_tasks_org_channel_status_idx ON communication_tasks USING btree (organization_id, channel, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_tasks_organization_id_idx ON communication_tasks USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_tasks_patient_id_idx ON communication_tasks USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_tasks_visit_id_idx ON communication_tasks USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_tasks_appointment_id ON communication_tasks USING btree (appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_tasks_clinic_id ON communication_tasks USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_tasks_document_id ON communication_tasks USING btree (document_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_tasks_organization_id ON communication_tasks USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_tasks_patient_id ON communication_tasks USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_tasks_visit_id ON communication_tasks USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_templates_clinic_id_idx ON communication_templates USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS communication_templates_organization_id_idx ON communication_templates USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_templates_clinic_id ON communication_templates USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_communication_templates_organization_id ON communication_templates USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_hitl_cards_created_idx ON copilot_hitl_cards USING btree (created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_hitl_cards_org_idx ON copilot_hitl_cards USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_hitl_cards_status_idx ON copilot_hitl_cards USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_messages_session_created_idx ON copilot_messages USING btree (session_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_messages_session_id_idx ON copilot_messages USING btree (session_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_pending_actions_expires_at_idx ON copilot_pending_actions USING btree (expires_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_pending_actions_org_id_idx ON copilot_pending_actions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_pending_actions_session_id_idx ON copilot_pending_actions USING btree (session_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_pending_actions_status_idx ON copilot_pending_actions USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_sessions_org_updated_idx ON copilot_sessions USING btree (organization_id, updated_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_sessions_organization_id_idx ON copilot_sessions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_sessions_patient_id_idx ON copilot_sessions USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS copilot_sessions_user_id_idx ON copilot_sessions USING btree (user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS crm_lead_stage_history_created_at_idx ON crm_lead_stage_history USING btree (created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS crm_lead_stage_history_lead_idx ON crm_lead_stage_history USING btree (lead_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS crm_lead_stage_history_org_idx ON crm_lead_stage_history USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS crm_leads_appointment_id_idx ON crm_leads USING btree (appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "crm_leads_organizationId_idx" ON crm_leads USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS crm_leads_organization_idx ON crm_leads USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS crm_leads_patient_id_idx ON crm_leads USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS crm_leads_stage_entered_at_idx ON crm_leads USING btree (stage_entered_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS crm_leads_status_idx ON crm_leads USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_crm_leads_organization_id ON crm_leads USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_crm_leak_leads_org_days ON crm_leak_detector_leads USING btree (organization_id, days_since_last_visit);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_crm_leak_leads_org_patient ON crm_leak_detector_leads USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_crm_leak_leads_org_status ON crm_leak_detector_leads USING btree (organization_id, lead_status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "custom_crm_task_types_organizationId_idx" ON custom_crm_task_types USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_custom_crm_task_types_organization_id ON custom_crm_task_types USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dadata_geocoded_addresses_organizationId_idx" ON dadata_geocoded_addresses USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dadata_geocoded_addresses_organization_id ON dadata_geocoded_addresses USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_max_bot_configs_organizationId_idx" ON dente_max_bot_configs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_max_bot_configs_organization_id ON dente_max_bot_configs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_account_configs_clinicId_idx" ON dente_telegram_account_configs USING btree (clinic_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS dente_telegram_account_configs_org_phone_unique ON dente_telegram_account_configs USING btree (organization_id, phone);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_account_configs_organizationId_idx" ON dente_telegram_account_configs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dente_telegram_account_configs_phone_idx ON dente_telegram_account_configs USING btree (phone);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_account_configs_userId_idx" ON dente_telegram_account_configs USING btree (user_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS dente_telegram_bot_configs_org_default_unique ON dente_telegram_bot_configs USING btree (organization_id) WHERE (bot_config_id = 'default'::text);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_telegram_bot_configs_clinic_id ON dente_telegram_bot_configs USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tg_bot_configs_visual_cards_gin ON dente_telegram_bot_configs USING gin (visual_card_urls);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_chat_links_clinicId_idx" ON dente_telegram_chat_links USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_telegram_chat_links_clinic_id ON dente_telegram_chat_links USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_link_codes_clinicId_idx" ON dente_telegram_link_codes USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_link_codes_createdByUserId_idx" ON dente_telegram_link_codes USING btree (created_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_telegram_link_codes_clinic_id ON dente_telegram_link_codes USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_telegram_link_codes_created_by_user_id ON dente_telegram_link_codes USING btree (created_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_outbox_delivery_receipts_clinicId_idx" ON dente_telegram_outbox_delivery_receipts USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_outbox_delivery_receipts_eventId_idx" ON dente_telegram_outbox_delivery_receipts USING btree (event_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_outbox_delivery_receipts_taskId_idx" ON dente_telegram_outbox_delivery_receipts USING btree (task_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS dente_telegram_outbox_receipts_org_clinic_bot_item_mutation_uni ON dente_telegram_outbox_delivery_receipts USING btree (organization_id, COALESCE(clinic_id, '00000000-0000-0000-0000-000000000000'::uuid), bot_config_id, client_mutation_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_telegram_outbox_delivery_receipts_clinic_id ON dente_telegram_outbox_delivery_receipts USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_telegram_outbox_delivery_receipts_event_id ON dente_telegram_outbox_delivery_receipts USING btree (event_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_telegram_outbox_delivery_receipts_task_id ON dente_telegram_outbox_delivery_receipts USING btree (task_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_telegram_webhook_events_clinicId_idx" ON dente_telegram_webhook_events USING btree (clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_telegram_webhook_events_clinic_id ON dente_telegram_webhook_events USING btree (clinic_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS dente_vk_bot_configs_org_config_unique ON dente_vk_bot_configs USING btree (organization_id, bot_config_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_vk_bot_configs_organizationId_idx" ON dente_vk_bot_configs USING btree (organization_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS dente_vk_user_accounts_org_vk_user_unique ON dente_vk_user_accounts USING btree (organization_id, vk_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_vk_user_accounts_organizationId_idx" ON dente_vk_user_accounts USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_vk_user_accounts_userId_idx" ON dente_vk_user_accounts USING btree (user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_vk_user_accounts_vkUserId_idx" ON dente_vk_user_accounts USING btree (vk_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dente_whatsapp_bot_configs_organizationId_idx" ON dente_whatsapp_bot_configs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dente_whatsapp_bot_configs_organization_id ON dente_whatsapp_bot_configs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dicom_workbench_bundles_created_at_idx ON dicom_workbench_bundles USING btree (created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dicom_workbench_bundles_organization_id_idx ON dicom_workbench_bundles USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dicom_workbench_bundles_patient_id_idx ON dicom_workbench_bundles USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dicom_workbench_bundles_series_instance_uid_idx ON dicom_workbench_bundles USING btree (series_instance_uid);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dicom_workbench_bundles_study_instance_uid_idx ON dicom_workbench_bundles USING btree (study_instance_uid);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dicom_bundles_manifest_gin ON dicom_workbench_bundles USING gin (manifest);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dicom_bundles_warnings_gin ON dicom_workbench_bundles USING gin (warnings);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dicom_workbench_bundles_organization_id ON dicom_workbench_bundles USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_dicom_workbench_bundles_patient_id ON dicom_workbench_bundles USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dms_guarantee_letters_letter_number_idx ON dms_guarantee_letters USING btree (organization_id, letter_number);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dms_guarantee_letters_organization_id_idx ON dms_guarantee_letters USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dms_guarantee_letters_patient_id_idx ON dms_guarantee_letters USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS dms_guarantee_letters_status_idx ON dms_guarantee_letters USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_doctor_assistants_assistant_id ON doctor_assistants USING btree (assistant_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_doctor_assistants_doctor_id ON doctor_assistants USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_commissions_doctor_id_idx ON doctor_commissions USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "doctor_commissions_organizationId_idx" ON doctor_commissions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_commissions_user_id_idx ON doctor_commissions USING btree (user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_doctor_commissions_organization_id ON doctor_commissions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_payment_rewards_doctor_idx ON doctor_payment_rewards USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_payment_rewards_org_idx ON doctor_payment_rewards USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_payment_rewards_period_idx ON doctor_payment_rewards USING btree (payroll_period);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_payroll_statements_doctor_idx ON doctor_payroll_statements USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_payroll_statements_org_doctor_idx ON doctor_payroll_statements USING btree (organization_id, doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_payroll_statements_org_idx ON doctor_payroll_statements USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_payroll_statements_org_period_idx ON doctor_payroll_statements USING btree (organization_id, period);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_payroll_statements_period_idx ON doctor_payroll_statements USING btree (period);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_preferences_doctor_idx ON doctor_preferences USING btree (organization_id, doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doctor_preferences_org_idx ON doctor_preferences USING btree (organization_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_doctor_preferences_org_doctor ON doctor_preferences USING btree (organization_id, COALESCE(doctor_id, '00000000-0000-0000-0000-000000000000'::uuid));--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_doctor_shift_rosters_org ON doctor_shift_rosters USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_doctor_shift_rosters_org_clinic ON doctor_shift_rosters USING btree (organization_id, clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_doctor_shift_rosters_org_date ON doctor_shift_rosters USING btree (organization_id, date_iso);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_doctor_shift_rosters_org_doc ON doctor_shift_rosters USING btree (organization_id, doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doc_signatures_doc_id_idx ON document_signatures USING btree (document_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doc_signatures_org_created_idx ON document_signatures USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doc_signatures_org_doc_idx ON document_signatures USING btree (organization_id, document_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doc_signatures_org_patient_idx ON document_signatures USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS doc_signatures_patient_id_idx ON document_signatures USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS document_template_categories_order_idx ON document_template_categories USING btree ("order");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS document_template_variables_domain_idx ON document_template_variables USING btree (domain);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS document_templates_alias_idx ON document_templates USING btree (system_alias);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS document_templates_category_idx ON document_templates USING btree (category_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS document_templates_org_idx ON document_templates USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS document_templates_stomx_id_idx ON document_templates USING btree (stomx_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_audit_logs_org_created_idx ON egisz_audit_logs USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_audit_logs_patient_idx ON egisz_audit_logs USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_blank_permissions_doctor_id_idx ON egisz_blank_permissions USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_blank_permissions_org_doctor_idx ON egisz_blank_permissions USING btree (organization_id, doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "egisz_blank_permissions_organizationId_idx" ON egisz_blank_permissions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_egisz_blank_permissions_organization_id ON egisz_blank_permissions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_logs_org_created_idx ON egisz_logs USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_logs_org_status_idx ON egisz_logs USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "egisz_logs_organizationId_idx" ON egisz_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "egisz_logs_patientId_idx" ON egisz_logs USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "egisz_logs_visitId_idx" ON egisz_logs USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_egisz_logs_error_details_gin ON egisz_logs USING gin (error_details);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_egisz_logs_organization_id ON egisz_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_egisz_logs_patient_id ON egisz_logs USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_egisz_logs_visit_id ON egisz_logs USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "egisz_multiple_diagnoses_organizationId_idx" ON egisz_multiple_diagnoses USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_multiple_diagnoses_patient_id_idx ON egisz_multiple_diagnoses USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_egisz_multiple_diagnoses_organization_id ON egisz_multiple_diagnoses USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_outbox_doctor_id_idx ON egisz_outbox USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_outbox_document_id_idx ON egisz_outbox USING btree (document_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_outbox_org_created_idx ON egisz_outbox USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_outbox_patient_idx ON egisz_outbox USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_outbox_poll_idx ON egisz_outbox USING btree (organization_id, status, next_attempt_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_outbox_status_next_attempt_idx ON egisz_outbox USING btree (status, next_attempt_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS egisz_outbox_visit_idx ON egisz_outbox USING btree (organization_id, visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS prescription_items_catalog_drug_id_idx ON electronic_prescription_items USING btree (catalog_drug_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS prescription_items_org_presc_idx ON electronic_prescription_items USING btree (organization_id, prescription_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS prescriptions_doctor_id_idx ON electronic_prescriptions USING btree (prescribing_doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS prescriptions_org_created_idx ON electronic_prescriptions USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS prescriptions_org_patient_idx ON electronic_prescriptions USING btree (organization_id, patient_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS prescriptions_org_status_idx ON electronic_prescriptions USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS prescriptions_visit_id_idx ON electronic_prescriptions USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS emergency_biohazard_logs_incident_idx ON emergency_biohazard_logs USING btree (incident_date_time);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS emergency_biohazard_logs_org_idx ON emergency_biohazard_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "external_schedule_action_logs_organizationId_idx" ON external_schedule_action_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_external_schedule_action_logs_organization_id ON external_schedule_action_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS family_groups_head_patient_idx ON family_groups USING btree (head_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "family_groups_organizationId_idx" ON family_groups USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS family_groups_organization_idx ON family_groups USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS family_groups_primary_patient_idx ON family_groups USING btree (primary_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_family_groups_org ON family_groups USING btree (organization_id, id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_family_groups_organization_id ON family_groups USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_fiscal_receipt_queue_org_created_at ON fiscal_receipt_queue USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_fiscal_receipt_queue_org_status ON fiscal_receipt_queue USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_fiscal_receipt_queue_payment ON fiscal_receipt_queue USING btree (payment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_fiscal_receipt_queue_payment_id ON fiscal_receipt_queue USING btree (payment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_fiscal_receipt_queue_visit ON fiscal_receipt_queue USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_fiscal_receipt_queue_visit_id ON fiscal_receipt_queue USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS general_cleaning_logs_org_idx ON general_cleaning_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS general_cleaning_logs_sched_date_idx ON general_cleaning_logs USING btree (scheduled_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS generated_documents_issued_by_idx ON generated_documents USING btree (issued_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS generated_documents_org_created_idx ON generated_documents USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS generated_documents_org_kind_idx ON generated_documents USING btree (organization_id, kind);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS generated_documents_org_patient_idx ON generated_documents USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS generated_documents_org_status_idx ON generated_documents USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS generated_documents_organization_id_idx ON generated_documents USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS generated_documents_patient_id_idx ON generated_documents USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS generated_documents_visit_id_idx ON generated_documents USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS generated_documents_voided_by_idx ON generated_documents USING btree (voided_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gen_docs_rel_journal_gin ON generated_documents USING gin (release_journal_entry);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gen_docs_sig_attest_gin ON generated_documents USING gin (signature_attestation);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gen_docs_tax_xml_gin ON generated_documents USING gin (tax_xml_snapshot);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gen_docs_tax_xml_src_gin ON generated_documents USING gin (tax_xml_source_snapshot);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gen_docs_void_attest_gin ON generated_documents USING gin (void_attestation);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_generated_documents_issued_by_user_id ON generated_documents USING btree (issued_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_generated_documents_org_patient_created ON generated_documents USING btree (organization_id, patient_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_generated_documents_organization_id ON generated_documents USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_generated_documents_patient_id ON generated_documents USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_generated_documents_visit_id ON generated_documents USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_generated_documents_voided_by_user_id ON generated_documents USING btree (voided_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gift_certificates_org_created ON gift_certificates USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gift_certificates_org_purchaser ON gift_certificates USING btree (organization_id, purchaser_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gift_certificates_org_recipient ON gift_certificates USING btree (organization_id, recipient_patient_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_certificates_org_serial ON gift_certificates USING btree (organization_id, serial_number);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gift_certificates_org_status ON gift_certificates USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_gift_certificates_payment ON gift_certificates USING btree (related_payment_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS idempotency_keys_clinic_key_idx ON idempotency_keys USING btree (clinic_id, key);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idempotency_keys_clinic_locked_at_idx ON idempotency_keys USING btree (clinic_id, locked_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_imaging_annotations_organization_id ON imaging_annotations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_imaging_annotations_patient_id ON imaging_annotations USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_imaging_annotations_series_id ON imaging_annotations USING btree (series_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_imaging_annotations_study_id ON imaging_annotations USING btree (study_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_img_annotations_coords_gin ON imaging_annotations USING gin (coordinates);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_img_annotations_measure_gin ON imaging_annotations USING gin (measurements);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "imaging_annotations_organizationId_idx" ON imaging_annotations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "imaging_annotations_patientId_idx" ON imaging_annotations USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "imaging_annotations_seriesId_idx" ON imaging_annotations USING btree (series_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "imaging_annotations_studyId_idx" ON imaging_annotations USING btree (study_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_imaging_instances_organization_id ON imaging_instances USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_instances_created_at_idx ON imaging_instances USING btree (created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_instances_instance_number_idx ON imaging_instances USING btree (series_id, instance_number);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "imaging_instances_organizationId_idx" ON imaging_instances USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_instances_series_idx ON imaging_instances USING btree (series_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_instances_slice_location_idx ON imaging_instances USING btree (series_id, slice_location);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_instances_sop_uid_idx ON imaging_instances USING btree (sop_instance_uid);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_instances_uid_idx ON imaging_instances USING btree (dicom_sop_instance_uid);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_imaging_series_organization_id ON imaging_series USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_series_created_at_idx ON imaging_series USING btree (created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "imaging_series_organizationId_idx" ON imaging_series USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_series_study_idx ON imaging_series USING btree (study_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_series_uid_idx ON imaging_series USING btree (dicom_series_uid);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_imaging_studies_organization_id ON imaging_studies USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_imaging_studies_patient_id ON imaging_studies USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_imaging_studies_visit_id ON imaging_studies USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_binding_status_idx ON imaging_studies USING btree (binding_status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_created_at_idx ON imaging_studies USING btree (created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_dicom_study_uid_idx ON imaging_studies USING btree (dicom_study_uid);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_doctor_id_idx ON imaging_studies USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_modality_idx ON imaging_studies USING btree (modality);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_org_patient_idx ON imaging_studies USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_organization_id_idx ON imaging_studies USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_patient_id_idx ON imaging_studies USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_study_date_idx ON imaging_studies USING btree (study_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_study_instance_uid_idx ON imaging_studies USING btree (study_instance_uid);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_studies_visit_id_idx ON imaging_studies USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_img_viewer_sessions_annotations_gin ON imaging_viewer_sessions USING gin (annotations);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_img_viewer_sessions_state_gin ON imaging_viewer_sessions USING gin (state);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_img_viewer_sessions_warnings_gin ON imaging_viewer_sessions USING gin (warnings);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_viewer_sessions_organization_id_idx ON imaging_viewer_sessions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_viewer_sessions_patient_id_idx ON imaging_viewer_sessions USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_viewer_sessions_study_id_idx ON imaging_viewer_sessions USING btree (study_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS imaging_viewer_sessions_visit_id_idx ON imaging_viewer_sessions USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS implant_catalog_items_org_brand_idx ON implant_catalog_items USING btree (organization_id, brand);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS implant_isq_measurements_measured_at_idx ON implant_isq_measurements USING btree (installation_id, measured_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS implant_isq_measurements_org_install_idx ON implant_isq_measurements USING btree (organization_id, installation_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_import_batches_organization_id ON import_batches USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS import_batches_organization_id_idx ON import_batches USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ingested_patients_mapping_source_id ON ingested_patients_mapping USING btree (source_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_contracts_invoice_id_idx ON installment_contracts USING btree (invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_contracts_org_created_idx ON installment_contracts USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_contracts_org_idx ON installment_contracts USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_contracts_org_patient_idx ON installment_contracts USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_contracts_org_status_idx ON installment_contracts USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_contracts_patient_idx ON installment_contracts USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_contracts_status_idx ON installment_contracts USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_contracts_treatment_plan_idx ON installment_contracts USING btree (treatment_plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_tranches_cash_op_idx ON installment_tranches USING btree (cash_operation_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_tranches_contract_idx ON installment_tranches USING btree (contract_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_tranches_due_date_idx ON installment_tranches USING btree (due_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_tranches_org_idx ON installment_tranches USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_tranches_org_status_due_idx ON installment_tranches USING btree (organization_id, status, due_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS installment_tranches_status_idx ON installment_tranches USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "insurance_contracts_organizationId_idx" ON insurance_contracts USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS intraoral_scan_sessions_created_at_idx ON intraoral_scan_sessions USING btree (created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS intraoral_scan_sessions_lab_order_id_idx ON intraoral_scan_sessions USING btree (lab_order_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS intraoral_scan_sessions_organization_id_idx ON intraoral_scan_sessions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS intraoral_scan_sessions_patient_id_idx ON intraoral_scan_sessions USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS intraoral_scan_sessions_status_idx ON intraoral_scan_sessions USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS intraoral_scan_sessions_visit_id_idx ON intraoral_scan_sessions USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_inventory_items_organization_id ON inventory_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_items_expiration_idx ON inventory_items USING btree (organization_id, expiration_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_items_org_barcode_idx ON inventory_items USING btree (organization_id, barcode);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_items_org_category_idx ON inventory_items USING btree (organization_id, category);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_items_org_created_idx ON inventory_items USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "inventory_items_organizationId_idx" ON inventory_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_supplier_invoice_items_invoice_id_idx ON inventory_supplier_invoice_items USING btree (invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_supplier_invoice_items_item_id_idx ON inventory_supplier_invoice_items USING btree (inventory_item_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_supplier_invoices_org_date_idx ON inventory_supplier_invoices USING btree (organization_id, invoice_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_supplier_invoices_org_invoice_num_idx ON inventory_supplier_invoices USING btree (organization_id, invoice_number);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_inventory_transactions_organization_id ON inventory_transactions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transactions_batch_idx ON inventory_transactions USING btree (batch_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transactions_org_created_idx ON inventory_transactions USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transactions_org_item_idx ON inventory_transactions USING btree (organization_id, inventory_item_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transactions_org_warehouse_idx ON inventory_transactions USING btree (organization_id, warehouse_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "inventory_transactions_organizationId_idx" ON inventory_transactions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transactions_user_id_idx ON inventory_transactions USING btree (user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transactions_visit_id_idx ON inventory_transactions USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transfer_items_item_idx ON inventory_transfer_items USING btree (inventory_item_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transfer_items_transfer_idx ON inventory_transfer_items USING btree (transfer_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transfers_receiver_org_idx ON inventory_transfers USING btree (receiver_organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transfers_sender_org_idx ON inventory_transfers USING btree (sender_organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS inventory_transfers_sender_status_idx ON inventory_transfers USING btree (sender_organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS invoice_items_invoice_id_idx ON invoice_items USING btree (invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS invoice_items_organization_id_idx ON invoice_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_items_order_idx ON lab_items USING btree (lab_order_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_items_org_idx ON lab_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_items_tooth_idx ON lab_items USING btree (tooth_fdi);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_order_events_created_at_idx ON lab_order_events USING btree (created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_order_events_order_idx ON lab_order_events USING btree (lab_order_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_order_events_org_idx ON lab_order_events USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_lab_orders_organization_id ON lab_orders USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_lab_orders_patient_id ON lab_orders USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_orders_doctor_id_idx ON lab_orders USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_orders_fitting_appointment_id_idx ON lab_orders USING btree (fitting_appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_orders_laboratory_id_idx ON lab_orders USING btree (laboratory_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_orders_org_patient_idx ON lab_orders USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_orders_organizationId_idx" ON lab_orders USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_orders_parent_lab_order_id_idx ON lab_orders USING btree (parent_lab_order_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_orders_patientId_idx" ON lab_orders USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS lab_orders_status_idx ON lab_orders USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_landing_field_mappings_organization_id ON landing_field_mappings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "landing_field_mappings_organizationId_idx" ON landing_field_mappings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_items_batch_id_idx ON mdlp_items USING btree (batch_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_items_doctor_id_idx ON mdlp_items USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_items_inventory_item_idx ON mdlp_items USING btree (inventory_item_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_items_org_sgtin_idx ON mdlp_items USING btree (organization_id, sgtin);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_items_org_status_idx ON mdlp_items USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_items_patient_id_idx ON mdlp_items USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_items_visit_id_idx ON mdlp_items USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_items_warehouse_id_idx ON mdlp_items USING btree (warehouse_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_outbox_org_status_idx ON mdlp_outbox USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS mdlp_outbox_status_retry_idx ON mdlp_outbox USING btree (status, next_retry_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medflex_doctor_mappings_external_doctor_id_idx ON medflex_doctor_mappings USING btree (external_doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medflex_doctor_mappings_organization_id_idx ON medflex_doctor_mappings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medflex_doctor_mappings_staff_id_idx ON medflex_doctor_mappings USING btree (staff_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medflex_integrations_clinic_external_id_idx ON medflex_integrations USING btree (clinic_external_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medflex_integrations_organization_id_idx ON medflex_integrations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medflex_webhook_logs_delivery_id_idx ON medflex_webhook_logs USING btree (delivery_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medflex_webhook_logs_organization_id_idx ON medflex_webhook_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medical_waste_logs_class_idx ON medical_waste_logs USING btree (waste_class);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medical_waste_logs_date_idx ON medical_waste_logs USING btree (log_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS medical_waste_logs_org_idx ON medical_waste_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_messenger_inbound_events_organization_id ON messenger_inbound_events USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_msgr_inbound_events_payload_gin ON messenger_inbound_events USING gin (raw_payload);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS messenger_inbound_events_org_channel_ext_id_uniq ON messenger_inbound_events USING btree (organization_id, channel, external_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "messenger_inbound_events_organizationId_idx" ON messenger_inbound_events USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_bundle_sources_bundle_order ON migration_bundle_sources USING btree (bundle_id, load_order);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_bundle_sources_org ON migration_bundle_sources USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_bundle_sources_run ON migration_bundle_sources USING btree (run_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_bundles_org_created ON migration_bundles USING btree (organization_id, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_bundles_org_status ON migration_bundles USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_bundles_parent ON migration_bundles USING btree (parent_bundle_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_delta_watermarks_bundle ON migration_delta_watermarks USING btree (last_bundle_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_delta_watermarks_org_sys ON migration_delta_watermarks USING btree (organization_id, source_system);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_entity_links_last_updated_run ON migration_entity_links USING btree (last_updated_by_run_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_entity_links_run_idx ON migration_entity_links USING btree (created_by_run_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_entity_links_target_idx ON migration_entity_links USING btree (target_entity_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_quarantine_records_organization_id ON migration_quarantine_records USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_quarantine_records_resolved_by_user_id ON migration_quarantine_records USING btree (resolved_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_quarantine_records_staging_record_id ON migration_quarantine_records USING btree (staging_record_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_quarantine_org_open_idx ON migration_quarantine_records USING btree (organization_id, created_at DESC) WHERE (resolution = 'open'::migration_quarantine_resolution);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "migration_quarantine_records_organizationId_idx" ON migration_quarantine_records USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "migration_quarantine_records_resolvedByUserId_idx" ON migration_quarantine_records USING btree (resolved_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "migration_quarantine_records_stagingRecordId_idx" ON migration_quarantine_records USING btree (staging_record_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_quarantine_run_idx ON migration_quarantine_records USING btree (run_id, resolution, reason);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS migration_quarantine_unique ON migration_quarantine_records USING btree (staging_record_id, reason, field_path) WHERE ((staging_record_id IS NOT NULL) AND (field_path IS NOT NULL));--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_recon_breakdown_gin ON migration_reconciliations USING gin (entity_breakdown_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_recon_checks_gin ON migration_reconciliations USING gin (checks_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_reconciliations_organization_id ON migration_reconciliations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "migration_reconciliations_organizationId_idx" ON migration_reconciliations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_reconciliations_run_idx ON migration_reconciliations USING btree (run_id, generated_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_runs_bundle_id ON migration_runs USING btree (bundle_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_runs_mapping_gin ON migration_runs USING gin (mapping_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_runs_started_by_user_id ON migration_runs USING btree (started_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_runs_fingerprint_idx ON migration_runs USING btree (organization_id, source_fingerprint) WHERE (source_fingerprint IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_runs_org_created_idx ON migration_runs USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_runs_queue_idx ON migration_runs USING btree (queued_at) WHERE (status = 'queued'::migration_run_status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_runs_stale_idx ON migration_runs USING btree (heartbeat_at) WHERE (status = 'loading'::migration_run_status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "migration_runs_startedByUserId_idx" ON migration_runs USING btree (started_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_staging_lineage_gin ON migration_staging_records USING gin (lineage_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_staging_norm_gin ON migration_staging_records USING gin (normalized_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_staging_raw_gin ON migration_staging_records USING gin (raw_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_migration_staging_records_organization_id ON migration_staging_records USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_staging_hash_idx ON migration_staging_records USING btree (run_id, raw_hash);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_staging_natural_key_idx ON migration_staging_records USING btree (organization_id, entity_kind, natural_key) WHERE (natural_key IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "migration_staging_records_organizationId_idx" ON migration_staging_records USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_staging_run_status_idx ON migration_staging_records USING btree (run_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_staging_target_idx ON migration_staging_records USING btree (target_entity_id) WHERE (target_entity_id IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS migration_staging_worker_pick_idx ON migration_staging_records USING btree (run_id, status, source_table, source_row_number);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_mkb_code ON mkb_categories USING btree (code);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_mkb_dental_specialty ON mkb_categories USING btree (is_dental_specialty);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_mkb_parent ON mkb_categories USING btree (parent_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_organizations_clinic_schedule_gin ON organizations USING gin (clinic_schedule);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_organizations_workspace_feature_flags_gin ON organizations USING gin (workspace_feature_flags);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS orgs_workspace_preset_idx ON organizations USING btree (workspace_preset);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_outpatient_templates_category_id ON outpatient_templates USING btree (category_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_outpatient_templates_mkb_code ON outpatient_templates USING btree (mkb_code);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_outpatient_verif_org_status ON outpatient_verifications USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_outpatient_verif_patient ON outpatient_verifications USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_archive_reasons_code_idx ON patient_archive_reasons USING btree (organization_id, code);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_archive_reasons_organizationId_idx" ON patient_archive_reasons USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_archive_reasons_and_blacklists_organization_id ON patient_archive_reasons_and_blacklists USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_archive_reasons_and_blacklists_org_blacklisted_idx ON patient_archive_reasons_and_blacklists USING btree (organization_id, is_blacklisted);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_archive_reasons_and_blacklists_org_patient_idx ON patient_archive_reasons_and_blacklists USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_archive_reasons_and_blacklists_organizationId_idx" ON patient_archive_reasons_and_blacklists USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_archive_reasons_and_blacklists_patient_id_idx ON patient_archive_reasons_and_blacklists USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_archive_reasons_patient_idx ON patient_archive_reasons_and_blacklists USING btree (organization_id, patient_id) WHERE (patient_id IS NOT NULL);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS patient_bonus_balances_org_patient_idx ON patient_bonus_balances USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_communication_consents_decided_by_user_id ON patient_communication_consents USING btree (decided_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_communication_consents_patient_id ON patient_communication_consents USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_communication_consents_decidedByUserId_idx" ON patient_communication_consents USING btree (decided_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_communication_timelines_organization_id ON patient_communication_timelines USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_communication_timelines_organizationId_idx" ON patient_communication_timelines USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_consents_organization_id ON patient_consents USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_consents_patient_id ON patient_consents USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_consents_document_id_idx ON patient_consents USING btree (document_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_consents_organization_id_idx ON patient_consents USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_consents_patient_id_idx ON patient_consents USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_ct_plan_implants_gin ON patient_ct_plannings USING gin (implant_positions);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_ct_plannings_organization_id ON patient_ct_plannings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_ct_plannings_patient_id ON patient_ct_plannings USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_ct_plannings_organizationId_idx" ON patient_ct_plannings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_ct_plannings_patientId_idx" ON patient_ct_plannings USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_drug_allergies_org_patient_idx ON patient_drug_allergies USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_duplicate_decisions_org_idx ON patient_duplicate_decisions USING btree (organization_id, decided_at DESC);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS patient_duplicate_decisions_pair_unique ON patient_duplicate_decisions USING btree (organization_id, left_patient_id, right_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_duplicate_merge_queues_organization_id ON patient_duplicate_merge_queues USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_dup_merge_org_status_idx ON patient_duplicate_merge_queues USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_dup_merge_src_idx ON patient_duplicate_merge_queues USING btree (source_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_dup_merge_tgt_idx ON patient_duplicate_merge_queues USING btree (target_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_duplicate_merge_queues_organizationId_idx" ON patient_duplicate_merge_queues USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_implant_installations_org_patient_idx ON patient_implant_installations USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_implant_installations_patient_tooth_idx ON patient_implant_installations USING btree (patient_id, tooth_number_fdi);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_invoices_organization_id ON patient_invoices USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_invoices_patient_id ON patient_invoices USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_invoices_org_updated_id_idx ON patient_invoices USING btree (organization_id, updated_at, id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_invoices_organizationId_idx" ON patient_invoices USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_invoices_patientId_idx" ON patient_invoices USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_invoices_treatment_plan_id_idx ON patient_invoices USING btree (treatment_plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_photo_protocols_org_patient_idx ON patient_photo_protocols USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_photo_protocols_organizationId_idx" ON patient_photo_protocols USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_photo_protocols_patient_id_idx ON patient_photo_protocols USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_photo_protocols_visit_id_idx ON patient_photo_protocols USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_photo_protocols_visit_idx ON patient_photo_protocols USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_recalls_appointment_id ON patient_recalls USING btree (appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_recalls_doctor_id ON patient_recalls USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_recalls_due_date ON patient_recalls USING btree (organization_id, due_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_recalls_org_created ON patient_recalls USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_recalls_org_patient ON patient_recalls USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_recalls_scheduled_appt_id ON patient_recalls USING btree (scheduled_appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_recalls_status ON patient_recalls USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_reclamations_organization_id ON patient_reclamations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_reclamations_doctor_id_idx ON patient_reclamations USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_reclamations_organizationId_idx" ON patient_reclamations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_reclamations_patient_id_idx ON patient_reclamations USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_reclamations_patient_idx ON patient_reclamations USING btree (organization_id, patient_id, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_reclamations_warranty_certificate_id_idx ON patient_reclamations USING btree (warranty_certificate_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS patient_referral_codes_code_idx ON patient_referral_codes USING btree (organization_id, referral_code);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS patient_referral_codes_patient_idx ON patient_referral_codes USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS patient_referral_codes_token_idx ON patient_referral_codes USING btree (referral_token);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS patient_referrals_referee_idx ON patient_referrals USING btree (organization_id, referee_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_referrals_referrer_idx ON patient_referrals USING btree (organization_id, referrer_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_relationships_org_idx ON patient_relationships USING btree (organization_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS patient_relationships_pair_uniq_idx ON patient_relationships USING btree (patient_id, related_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_relationships_patient_idx ON patient_relationships USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_relationships_related_patient_idx ON patient_relationships USING btree (organization_id, related_patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_task_tickets_organization_id ON patient_task_tickets USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_task_tickets_assigned_to_id_idx ON patient_task_tickets USING btree (assigned_to_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_task_tickets_org_created_idx ON patient_task_tickets USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_task_tickets_org_patient_idx ON patient_task_tickets USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_task_tickets_org_status_idx ON patient_task_tickets USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_task_tickets_organizationId_idx" ON patient_task_tickets USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_task_tickets_patient_id_idx ON patient_task_tickets USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patient_task_tickets_patient_idx ON patient_task_tickets USING btree (organization_id, patient_id, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_tooth_defects_organization_id ON patient_tooth_defects USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_tooth_defects_patient_id ON patient_tooth_defects USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patient_tooth_defects_patient_tooth ON patient_tooth_defects USING btree (organization_id, patient_id, tooth_code);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_administrative_profile_gin ON patients USING gin (administrative_profile);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_family_group_id ON patients USING btree (family_group_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_full_name_trgm ON patients USING gin (full_name gin_trgm_ops);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_home_clinic_id ON patients USING btree (home_clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_org_created_desc ON patients USING btree (organization_id, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_org_phone ON patients USING btree (organization_id, phone);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_org_status ON patients USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_phone_digits_trgm ON patients USING gin (regexp_replace(COALESCE(phone, ''::text), '\D'::text, ''::text, 'g'::text) gin_trgm_ops);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_phone_trgm ON patients USING gin (phone gin_trgm_ops);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_search_trgm_gin ON patients USING gin ((((((((((((((((((COALESCE(full_name, ''::text) || ' '::text) || COALESCE(phone, ''::text)) || ' '::text) || regexp_replace(COALESCE(phone, ''::text), '\D'::text, ''::text, 'g'::text)) || ' '::text) || COALESCE(email, ''::text)) || ' '::text) || COALESCE(birth_date, ''::text)) || ' '::text) || COALESCE((administrative_profile ->> 'snils'::text), ''::text)) || ' '::text) || COALESCE((administrative_profile ->> 'insurancePolicyNumber'::text), ''::text)) || ' '::text) || COALESCE((administrative_profile ->> 'cardNumber'::text), ''::text)) || ' '::text) || (id)::text)) gin_trgm_ops);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_training_sandbox ON patients USING btree (organization_id) WHERE (is_training_sandbox = true);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS patients_merged_into_idx ON patients USING btree (merged_into_patient_id) WHERE (merged_into_patient_id IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_payment_installments_patient_id ON payment_installments USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_payments_fiscal_receipt_gin ON payments USING gin (fiscal_receipt);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_payments_org_created_desc ON payments USING btree (organization_id, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_payments_org_paid_at ON payments USING btree (organization_id, paid_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_payments_org_patient_created ON payments USING btree (organization_id, patient_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_payments_org_status ON payments USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_payments_patient_id ON payments USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_payments_visit_id ON payments USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS payments_installment_contract_id_idx ON payments USING btree (installment_contract_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS payments_invoice_id_idx ON payments USING btree (invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS payments_parent_payment_id_idx ON payments USING btree (parent_payment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS payroll_clawback_adjustments_org_doctor_period_idx ON payroll_clawback_adjustments USING btree (organization_id, doctor_id, target_period_month);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS payroll_clawback_adjustments_org_idx ON payroll_clawback_adjustments USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS payroll_clawback_adjustments_org_target_period_idx ON payroll_clawback_adjustments USING btree (organization_id, target_period_month);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS payroll_clawback_adjustments_refund_payment_idx ON payroll_clawback_adjustments USING btree (refund_payment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS perio_charts_chart_date_idx ON perio_charts USING btree (patient_id, chart_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS perio_charts_doctor_id_idx ON perio_charts USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS perio_charts_org_patient_idx ON perio_charts USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS perio_charts_organization_id_idx ON perio_charts USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS perio_charts_patient_id_idx ON perio_charts USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS perio_charts_visit_id_idx ON perio_charts USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS periodontogram_sites_snapshot_id_idx ON periodontogram_sites USING btree (snapshot_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS periodontogram_sites_tooth_idx ON periodontogram_sites USING btree (snapshot_id, tooth_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_perio_site_snap_tooth_code ON periodontogram_sites USING btree (snapshot_id, tooth_number, site_code);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS periodontogram_snapshots_org_idx ON periodontogram_snapshots USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS periodontogram_snapshots_patient_idx ON periodontogram_snapshots USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS periodontogram_snapshots_patient_status_idx ON periodontogram_snapshots USING btree (patient_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS periodontogram_snapshots_visit_idx ON periodontogram_snapshots USING btree (visit_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_perio_snap_one_draft_per_patient ON periodontogram_snapshots USING btree (organization_id, patient_id) WHERE (status = 'draft'::text);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS periodontogram_teeth_snapshot_id_idx ON periodontogram_teeth USING btree (snapshot_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_perio_tooth_snap ON periodontogram_teeth USING btree (snapshot_id, tooth_number);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_portal_budget_tokens_org_id ON portal_budget_tokens USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_portal_budget_tokens_patient_id ON portal_budget_tokens USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_portal_budget_tokens_plan_id ON portal_budget_tokens USING btree (plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_portal_otp_codes_patient_id ON portal_otp_codes USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS portal_otp_codes_expires_idx ON portal_otp_codes USING btree (expires_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS portal_otp_codes_patient_idx ON portal_otp_codes USING btree (organization_id, patient_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS portal_otp_codes_phone_idx ON portal_otp_codes USING btree (organization_id, phone, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS portal_revoked_tokens_expires_idx ON portal_revoked_tokens USING btree (expires_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS portal_revoked_tokens_patient_idx ON portal_revoked_tokens USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS pre_sterilization_cleaning_logs_org_idx ON pre_sterilization_cleaning_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS pre_sterilization_cleaning_logs_timestamp_idx ON pre_sterilization_cleaning_logs USING btree ("timestamp");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_previous_chat_dialog_histories_organization_id ON previous_chat_dialog_histories USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "previous_chat_dialog_histories_organizationId_idx" ON previous_chat_dialog_histories USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_pricelist_doctor_payrolls_organization_id ON pricelist_doctor_payrolls USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "pricelist_doctor_payrolls_organizationId_idx" ON pricelist_doctor_payrolls USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_proactive_clinical_alerts_org_expires ON proactive_clinical_alerts USING btree (organization_id, expires_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_proactive_clinical_alerts_org_status_domain ON proactive_clinical_alerts USING btree (organization_id, status, alert_domain, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_procedure_material_rules_organization_id ON procedure_material_rules USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "procedure_material_rules_organizationId_idx" ON procedure_material_rules USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS procedure_tech_card_items_alt_item_idx ON procedure_tech_card_items USING btree (alternative_inventory_item_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS procedure_tech_card_items_card_idx ON procedure_tech_card_items USING btree (tech_card_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS procedure_tech_card_items_item_idx ON procedure_tech_card_items USING btree (inventory_item_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS procedure_tech_cards_org_service_idx ON procedure_tech_cards USING btree (organization_id, service_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_prodoctorov_sync_exports_organization_id ON prodoctorov_sync_exports USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "prodoctorov_sync_exports_organizationId_idx" ON prodoctorov_sync_exports USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_protocol_templates_organization_id ON protocol_templates USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_protocol_tpls_diag_hints_gin ON protocol_templates USING gin (diagnosis_hints);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_protocol_tpls_req_docs_gin ON protocol_templates USING gin (required_documents);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_protocol_tpls_safety_warn_gin ON protocol_templates USING gin (safety_warnings);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_protocol_tpls_sug_img_gin ON protocol_templates USING gin (suggested_imaging);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "protocol_templates_organizationId_idx" ON protocol_templates USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "diagnocat_ai_findings_organizationId_idx" ON radiology_ai_findings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_diagnocat_ai_findings_json_gin ON radiology_ai_findings USING gin (findings_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_diagnocat_ai_findings_organization_id ON radiology_ai_findings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "radiology_ai_findings_organizationId_idx" ON radiology_ai_findings USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS diagnocat_reports_organization_id_idx ON radiology_ai_reports USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS radiology_ai_reports_organization_id_idx ON radiology_ai_reports USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_rebooking_conversion_rules_organization_id ON rebooking_conversion_rules USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "rebooking_conversion_rules_organizationId_idx" ON rebooking_conversion_rules USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_recent_patient_history_organization_id ON recent_patient_history USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_recent_patient_history_patient_id ON recent_patient_history USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS recent_patient_history_organization_id_idx ON recent_patient_history USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS recent_patient_history_patient_id_idx ON recent_patient_history USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS recent_patient_history_user_id_idx ON recent_patient_history USING btree (user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS referral_campaigns_org_idx ON referral_campaigns USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_sberbank_transactions_org_created ON sberbank_transactions USING btree (organization_id, created_at);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS sberbank_transactions_org_order_id_uidx ON sberbank_transactions USING btree (organization_id, order_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "sberbank_transactions_organizationId_idx" ON sberbank_transactions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sberbank_transactions_patient_id_idx ON sberbank_transactions USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_schedule_clipboard_items_organization_id ON schedule_clipboard_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS schedule_clipboard_items_appointment_id_idx ON schedule_clipboard_items USING btree (appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "schedule_clipboard_items_organizationId_idx" ON schedule_clipboard_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_schedule_slot_leases_active ON schedule_slot_leases USING btree (organization_id, chair_id, starts_at, ends_at, expires_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_schedule_slot_leases_doctor_active ON schedule_slot_leases USING btree (organization_id, doctor_user_id, starts_at, ends_at, expires_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_schedule_slot_leases_expires ON schedule_slot_leases USING btree (expires_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_schedule_time_reservations_organization_id ON schedule_time_reservations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "schedule_time_reservations_organizationId_idx" ON schedule_time_reservations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_service_catalog_items_organization_id ON service_catalog_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS service_catalog_items_organization_id_idx ON service_catalog_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_services_organization_id ON services USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS services_org_active_idx ON services USING btree (organization_id, active);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS services_org_category_idx ON services USING btree (organization_id, category);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS services_org_code_idx ON services USING btree (organization_id, code);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "services_organizationId_idx" ON services USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS services_organization_id_idx ON services USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_settings_audit_log_batch ON settings_audit_log USING btree (organization_id, batch_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_settings_audit_log_org_key ON settings_audit_log USING btree (organization_id, setting_key, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_settings_audit_log_org_time ON settings_audit_log USING btree (organization_id, created_at DESC, id DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_shift_discrepancy_reports_shift_id ON shift_discrepancy_reports USING btree (shift_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS shift_discrepancy_reports_shift_id_idx ON shift_discrepancy_reports USING btree (shift_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_signed_outpatient_cards_patient_id ON signed_outpatient_cards USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_single_session_enforcements_organization_id ON single_session_enforcements USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "single_session_enforcements_organizationId_idx" ON single_session_enforcements USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS staff_chat_channels_org_slug_idx ON staff_chat_channels USING btree (organization_id, slug);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS staff_chat_channels_org_type_idx ON staff_chat_channels USING btree (organization_id, type);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS staff_chat_messages_org_channel_created_idx ON staff_chat_messages USING btree (organization_id, channel_id, created_at DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS staff_chat_messages_org_sender_idx ON staff_chat_messages USING btree (organization_id, sender_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS staff_chat_messages_target_audience_idx ON staff_chat_messages USING btree (organization_id, target_audience) WHERE (target_audience IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_staff_sessions_org_session_key ON staff_sessions USING btree (organization_id, session_key);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_staff_sessions_org_user_active ON staff_sessions USING btree (organization_id, user_id, revoked_at, expires_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_sterilization_logs_organization_id ON sterilization_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sterilization_logs_operator_id_idx ON sterilization_logs USING btree (operator_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sterilization_logs_org_created_idx ON sterilization_logs USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "sterilization_logs_organizationId_idx" ON sterilization_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sterilization_logs_organization_idx ON sterilization_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sterilizer_equipments_org_idx ON sterilizer_equipments USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sterilizer_equipments_status_idx ON sterilizer_equipments USING btree (status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS stock_batches_org_item_exp_idx ON stock_batches USING btree (organization_id, inventory_item_id, expiration_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS stock_batches_org_item_status_exp_idx ON stock_batches USING btree (organization_id, inventory_item_id, status, expiration_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS stock_batches_warehouse_idx ON stock_batches USING btree (warehouse_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sync_change_log_org_kind_entity_idx ON sync_change_log USING btree (organization_id, entity_kind, entity_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sync_change_log_org_seq_idx ON sync_change_log USING btree (organization_id, seq_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS sync_entity_vectors_org_kind_entity_idx ON sync_entity_vectors USING btree (organization_id, entity_kind, entity_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sync_idempotency_records_org_entity_idx ON sync_idempotency_records USING btree (organization_id, entity_kind, entity_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS sync_idempotency_records_org_key_idx ON sync_idempotency_records USING btree (organization_id, idempotency_key);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS sync_tombstones_org_deleted_id_idx ON sync_tombstones USING btree (organization_id, deleted_at, id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS sync_tombstones_org_kind_entity_idx ON sync_tombstones USING btree (organization_id, entity_kind, entity_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_background_jobs_idempotency_key ON system_background_jobs USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_background_jobs_org_id ON system_background_jobs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_background_jobs_queue_status ON system_background_jobs USING btree (queue_name, status, scheduled_for);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_system_background_jobs_org_queue_task_idempotency ON system_background_jobs USING btree (organization_id, queue_name, task_name, idempotency_key) WHERE (idempotency_key IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_system_ram_watchdogs_organization_id ON system_ram_watchdogs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "system_ram_watchdogs_organizationId_idx" ON system_ram_watchdogs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS temp_humidity_equip_org_idx ON temperature_humidity_equipments USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS temp_humidity_logs_date_idx ON temperature_humidity_logs USING btree (measurement_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS temp_humidity_logs_equip_idx ON temperature_humidity_logs USING btree (equipment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS temp_humidity_logs_org_idx ON temperature_humidity_logs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tooth_state_hist_new_gin ON tooth_state_history USING gin (new_surfaces);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tooth_state_hist_prev_gin ON tooth_state_history USING gin (previous_surfaces);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tooth_state_history_org_changed ON tooth_state_history USING btree (organization_id, changed_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tooth_state_history_organization_id ON tooth_state_history USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tooth_state_history_patient_id ON tooth_state_history USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tooth_state_history_patient_tooth ON tooth_state_history USING btree (patient_id, tooth_number, changed_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS tooth_state_history_changed_by_idx ON tooth_state_history USING btree (changed_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS tooth_state_history_org_patient_idx ON tooth_state_history USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tooth_state_history_organizationId_idx" ON tooth_state_history USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS tooth_state_history_visit_id_idx ON tooth_state_history USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tooth_states_organization_id ON tooth_states USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tooth_states_patient_id ON tooth_states USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_tooth_states_surfaces_gin ON tooth_states USING gin (surfaces);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS tooth_states_org_patient_idx ON tooth_states USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS tooth_states_org_patient_tooth_idx ON tooth_states USING btree (organization_id, patient_id, tooth_number);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS tooth_states_org_patient_tooth_unique_idx ON tooth_states USING btree (organization_id, patient_id, tooth_number);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tooth_states_organizationId_idx" ON tooth_states USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tooth_states_patientId_idx" ON tooth_states USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_consumable_deductions_doctor_id_idx ON treatment_consumable_deductions USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_consumable_deductions_org_created_idx ON treatment_consumable_deductions USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_consumable_deductions_org_status_idx ON treatment_consumable_deductions USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_items_org_patient ON treatment_items USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_items_org_status ON treatment_items USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_items_organization_id ON treatment_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_items_patient_id ON treatment_items USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_items_planned_chair_id ON treatment_items USING btree (planned_chair_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_items_planned_doctor_user_id ON treatment_items USING btree (planned_doctor_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_items_service_id ON treatment_items USING btree (service_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_items_visit_id ON treatment_items USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_invoice_id_idx ON treatment_items USING btree (invoice_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_org_patient_idx ON treatment_items USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_org_visit_idx ON treatment_items USING btree (organization_id, visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_organization_id_idx ON treatment_items USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_patient_id_idx ON treatment_items USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_planned_chair_id_idx ON treatment_items USING btree (planned_chair_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_planned_doctor_user_id_idx ON treatment_items USING btree (planned_doctor_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_service_id_idx ON treatment_items USING btree (service_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_treatment_plan_id_idx ON treatment_items USING btree (treatment_plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_treatment_plan_item_id_idx ON treatment_items USING btree (treatment_plan_item_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_items_visit_id_idx ON treatment_items USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plan_items_new_doctor_id_idx ON treatment_plan_items_new USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plan_items_new_org_doctor_idx ON treatment_plan_items_new USING btree (organization_id, doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plan_items_new_org_plan_idx ON treatment_plan_items_new USING btree (organization_id, plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "treatment_plan_items_new_organizationId_idx" ON treatment_plan_items_new USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plan_items_new_plan_id_idx ON treatment_plan_items_new USING btree (plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plan_items_new_stage_id_idx ON treatment_plan_items_new USING btree (stage_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS price_freeze_tokens_org_idx ON treatment_plan_price_freeze_tokens USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS price_freeze_tokens_patient_idx ON treatment_plan_price_freeze_tokens USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS price_freeze_tokens_plan_idx ON treatment_plan_price_freeze_tokens USING btree (plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS price_freeze_tokens_token_idx ON treatment_plan_price_freeze_tokens USING btree (token);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_plan_print_odontograms_organization_id ON treatment_plan_print_odontograms USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "treatment_plan_print_odontograms_organizationId_idx" ON treatment_plan_print_odontograms USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_plan_stages_organization_id ON treatment_plan_stages USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "treatment_plan_stages_organizationId_idx" ON treatment_plan_stages USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plan_stages_organization_id_idx ON treatment_plan_stages USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plan_stages_plan_id_idx ON treatment_plan_stages USING btree (plan_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_plans_organization_id ON treatment_plans USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_treatment_plans_patient_id ON treatment_plans USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plans_curator_id_idx ON treatment_plans USING btree (curator_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plans_diagnosis_icd10_idx ON treatment_plans USING btree (diagnosis_icd10);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plans_doctor_id_idx ON treatment_plans USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plans_org_created_idx ON treatment_plans USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plans_org_patient_idx ON treatment_plans USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plans_org_status_idx ON treatment_plans USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "treatment_plans_organizationId_idx" ON treatment_plans USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "treatment_plans_patientId_idx" ON treatment_plans USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plans_plan_group_id_idx ON treatment_plans USING btree (plan_group_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS treatment_plans_price_freeze_token_idx ON treatment_plans USING btree (active_price_freeze_token_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_uis_call_speech_transcripts_organization_id ON uis_call_speech_transcripts USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "uis_call_speech_transcripts_organizationId_idx" ON uis_call_speech_transcripts USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_uis_sms_chat_quotas_organization_id ON uis_sms_chat_quotas USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "uis_sms_chat_quotas_organizationId_idx" ON uis_sms_chat_quotas USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_urgent_schedule_requests_organization_id ON urgent_schedule_requests USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "urgent_schedule_requests_organizationId_idx" ON urgent_schedule_requests USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_user_invitations_organization_id ON user_invitations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS user_invitations_organization_id_idx ON user_invitations USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_users_organization_id ON users USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_users_specialties_gin ON users USING gin (specialties);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_users_ui_preferences_gin ON users USING gin (ui_preferences);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_users_working_hours_gin ON users USING gin (working_hours);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS users_org_role_active_idx ON users USING btree (organization_id, role, is_active);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS users_organization_id_idx ON users USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visit_diaries_organization_id ON visit_diaries USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "visit_diaries_organizationId_idx" ON visit_diaries USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS visit_diaries_patient_id_idx ON visit_diaries USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS visit_diaries_visit_id_idx ON visit_diaries USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visit_diary_revisions_org_created ON visit_diary_revisions USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visit_diary_revisions_organization_id ON visit_diary_revisions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visit_diary_revisions_revised_by ON visit_diary_revisions USING btree (revised_by_user_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS visit_diary_revisions_diary_id_idx ON visit_diary_revisions USING btree (diary_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "visit_diary_revisions_organizationId_idx" ON visit_diary_revisions USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visit_examination_photo_links_organization_id ON visit_examination_photo_links USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "visit_examination_photo_links_organizationId_idx" ON visit_examination_photo_links USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS visit_examination_photo_links_patient_id_idx ON visit_examination_photo_links USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS visit_examination_photo_links_visit_id_idx ON visit_examination_photo_links USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visit_templates_organization_id ON visit_templates USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visit_templates_procedure_ids_gin ON visit_templates USING gin (suggested_procedure_ids);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visit_templates_template_json_gin ON visit_templates USING gin (template_json);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "visit_templates_organizationId_idx" ON visit_templates USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visits_appointment_id ON visits USING btree (appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visits_draft_autosave_gin ON visits USING gin (draft_autosave);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visits_org_created_at ON visits USING btree (organization_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visits_org_patient ON visits USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visits_org_patient_created ON visits USING btree (organization_id, patient_id, created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visits_org_status ON visits USING btree (organization_id, status);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visits_organization_id ON visits USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_visits_patient_id ON visits USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS visits_appointment_id_idx ON visits USING btree (appointment_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS visits_org_patient_idx ON visits USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS visits_organization_id_idx ON visits USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS visits_patient_id_idx ON visits USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS warehouses_organization_idx ON warehouses USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_warranty_certificates_cert_num ON warranty_certificates USING btree (certificate_number);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_warranty_certificates_org_patient ON warranty_certificates USING btree (organization_id, patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_warranty_certificates_recall ON warranty_certificates USING btree (organization_id, next_recall_date);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_workstation_profiles_org_clinic ON workstation_profiles USING btree (organization_id, clinic_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_xray_scans_ai_tooth_states_gin ON xray_scans USING gin (ai_tooth_states);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_xray_scans_organization_id ON xray_scans USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_xray_scans_patient_id ON xray_scans USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_xray_scans_visit_id ON xray_scans USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS xray_scans_created_at_idx ON xray_scans USING btree (created_at);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS xray_scans_org_idx ON xray_scans USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS xray_scans_patient_idx ON xray_scans USING btree (patient_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "xray_scans_visitId_idx" ON xray_scans USING btree (visit_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_yandex_calendar_syncs_organization_id ON yandex_calendar_syncs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS yandex_calendar_syncs_doctor_id_idx ON yandex_calendar_syncs USING btree (doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS yandex_calendar_syncs_org_doctor_idx ON yandex_calendar_syncs USING btree (organization_id, doctor_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "yandex_calendar_syncs_organizationId_idx" ON yandex_calendar_syncs USING btree (organization_id);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ztl_lab_orders_patient_id ON ztl_lab_orders USING btree (patient_id);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 7. VIEWS
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW "doctor_shifts" AS
SELECT id,
    organization_id,
    doctor_id,
    doctor_name,
    cabinet_id,
    chair_id,
    date_iso,
    start_time,
    end_time,
    role,
    specialty,
    created_at,
    updated_at
   FROM doctor_shift_rosters;--> statement-breakpoint

CREATE OR REPLACE VIEW "doctors" AS
SELECT id,
    organization_id,
    full_name AS name,
    full_name,
    email,
    role,
    specialties,
    is_active,
    created_at
   FROM users
  WHERE role = ANY (ARRAY['doctor'::text, 'owner'::text]);--> statement-breakpoint

CREATE OR REPLACE VIEW "imaging_measurements" AS
SELECT id,
    organization_id,
    study_id,
    series_id,
    patient_id,
    tooth_code,
    tooth_code AS tooth_number,
    annotation_type,
    coordinates,
    measurements,
    notes,
    created_at,
    updated_at
   FROM imaging_annotations;--> statement-breakpoint

CREATE OR REPLACE VIEW "radiology_studies" AS
SELECT id,
    organization_id,
    patient_id,
    visit_id,
    doctor_id,
    kind,
    title,
    tooth_code,
    tooth_code AS tooth_number,
    region,
    captured_at,
    source_kind,
    source_name,
    status,
    ai_summary,
    storage_path,
    dicom_study_uid,
    study_instance_uid,
    series_instance_uid,
    modality,
    series_description,
    study_date,
    slice_count,
    dimensions,
    voxel_spacing,
    file_size_bytes,
    binding_status,
    binding_confidence,
    dicom_patient_name,
    dicom_patient_id,
    dicom_birth_date,
    created_at
   FROM imaging_studies;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 8. FUNCTIONS
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_events_hash_chain_bi_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
	v_guc_name text;
	v_prev_hash text;
BEGIN
	IF NEW."id" IS NULL THEN
		NEW."id" := uuidv7();
	END IF;
	IF NEW."created_at" IS NULL THEN
		NEW."created_at" := now();
	END IF;

	PERFORM pg_advisory_xact_lock(hashtext('audit_chain:ae:' || NEW."organization_id"::text));
	v_guc_name := 'app.at_ae_' || replace(NEW."organization_id"::text, '-', '');
	v_prev_hash := NULLIF(current_setting(v_guc_name, true), '');

	IF v_prev_hash IS NULL THEN
		SELECT "entry_hash"
		INTO v_prev_hash
		FROM "audit_events"
		WHERE "organization_id" = NEW."organization_id"
		ORDER BY "created_at" DESC, "id" DESC
		LIMIT 1;
	END IF;

	IF NEW."prev_hash" IS NULL THEN
		NEW."prev_hash" := v_prev_hash;
	END IF;
	IF NEW."entry_hash" IS NULL THEN
		NEW."entry_hash" := compute_audit_events_entry_hash(
			NEW."prev_hash",
			NEW."id",
			NEW."organization_id",
			NEW."actor_user_id",
			NEW."entity_type",
			NEW."entity_id",
			NEW."action",
			NEW."reason",
			NEW."created_at"
		);
	END IF;

	PERFORM set_config(v_guc_name, NEW."entry_hash", true);
	RETURN NEW;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.audit_log_append_only_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION
    'Журнал аудита %: операция % запрещена, таблица открыта только на дозапись',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501',
          HINT = 'Записи журнала регистрации событий безопасности не изменяются и не удаляются (мера РСБ.7 приказа ФСТЭК России N 21).';
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.cash_operations_append_only_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		RAISE EXCEPTION 'cash_operations is append-only: UPDATE forbidden (id=%) — use compensating storno INSERT', OLD.id
			USING ERRCODE = '42501';
	END IF;

	IF TG_OP = 'TRUNCATE' THEN
		RAISE EXCEPTION 'cash_operations is append-only: TRUNCATE forbidden'
			USING ERRCODE = '42501';
	END IF;

	IF TG_OP = 'DELETE' THEN
		IF current_setting('app.dente_dr_restore', true) = 'on' THEN
			RETURN OLD;
		END IF;
		IF current_setting('app.allow_fixture_cash_ops_purge', true) = 'on'
		   AND (
				OLD.organization_id::text LIKE 'dce70000-%'
				OR OLD.organization_id = '01a00000-0000-0000-0000-000000000000'::uuid
			) THEN
			RETURN OLD;
		END IF;
		RAISE EXCEPTION 'cash_operations is append-only: DELETE forbidden (id=%) — use compensating storno INSERT', OLD.id
			USING ERRCODE = '42501';
	END IF;

	RETURN NULL;
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.clinical_audit_logs_hash_chain_bi_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
	v_guc_name text;
	v_prev_hash text;
BEGIN
	IF NEW."id" IS NULL THEN
		NEW."id" := uuidv7();
	END IF;
	IF NEW."created_at" IS NULL THEN
		NEW."created_at" := now();
	END IF;

	PERFORM pg_advisory_xact_lock(hashtext('audit_chain:cal:' || NEW."organization_id"::text));
	v_guc_name := 'app.at_cal_' || replace(NEW."organization_id"::text, '-', '');
	v_prev_hash := NULLIF(current_setting(v_guc_name, true), '');

	IF v_prev_hash IS NULL THEN
		SELECT "entry_hash"
		INTO v_prev_hash
		FROM "clinical_audit_logs"
		WHERE "organization_id" = NEW."organization_id"
		ORDER BY "created_at" DESC, "id" DESC
		LIMIT 1;
	END IF;

	IF NEW."prev_hash" IS NULL THEN
		NEW."prev_hash" := v_prev_hash;
	END IF;
	IF NEW."entry_hash" IS NULL THEN
		NEW."entry_hash" := compute_clinical_audit_logs_entry_hash(
			NEW."prev_hash",
			NEW."id",
			NEW."organization_id",
			NEW."actor_user_id",
			NEW."user_id",
			NEW."action",
			NEW."event_type",
			NEW."entity_type",
			NEW."entity_id",
			NEW."resource_type",
			NEW."resource_id",
			NEW."created_at"
		);
	END IF;

	PERFORM set_config(v_guc_name, NEW."entry_hash", true);
	RETURN NEW;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.clinical_audit_logs_merge_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF to_jsonb(NEW) - 'patient_id' IS DISTINCT FROM to_jsonb(OLD) - 'patient_id' THEN
    RAISE EXCEPTION
      'Журнал аудита clinical_audit_logs: содержимое записи изменять запрещено'
      USING ERRCODE = '42501',
            HINT = 'В записи журнала допустима единственная правка — перестановка patient_id при слиянии карточек пациента.';
  END IF;

  IF NEW.patient_id IS NOT DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION
      'Журнал аудита clinical_audit_logs: операция UPDATE запрещена, таблица открыта только на дозапись'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.patient_id IS NULL OR NEW.patient_id IS NULL THEN
    RAISE EXCEPTION
      'Журнал аудита clinical_audit_logs: ссылку patient_id можно переставить, но не стереть и не проставить задним числом'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM patients p
     WHERE p.id = NEW.patient_id
       AND p.organization_id = OLD.organization_id
  ) THEN
    RAISE EXCEPTION
      'Журнал аудита clinical_audit_logs: patient_id можно переставить только на существующего пациента той же организации'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.compute_audit_events_entry_hash(p_prev_hash text, p_id uuid, p_organization_id uuid, p_actor_user_id uuid, p_entity_type text, p_entity_id text, p_action text, p_reason text, p_created_at timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
	SELECT encode(
		sha256(
			convert_to(
				coalesce(p_prev_hash, 'GENESIS') || '|' ||
				p_id::text || '|' ||
				p_organization_id::text || '|' ||
				coalesce(p_actor_user_id::text, '') || '|' ||
				p_entity_type || '|' ||
				p_entity_id || '|' ||
				p_action || '|' ||
				coalesce(p_reason, '') || '|' ||
				to_char(date_trunc('milliseconds', p_created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
				'UTF8'
			)
		),
		'hex'
	);
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.compute_clinical_audit_logs_entry_hash(p_prev_hash text, p_id uuid, p_organization_id uuid, p_actor_user_id uuid, p_user_id uuid, p_action text, p_event_type text, p_entity_type text, p_entity_id text, p_resource_type text, p_resource_id uuid, p_created_at timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
	SELECT encode(
		sha256(
			convert_to(
				coalesce(p_prev_hash, 'GENESIS') || '|' ||
				p_id::text || '|' ||
				p_organization_id::text || '|' ||
				coalesce(p_actor_user_id::text, '') || '|' ||
				coalesce(p_user_id::text, '') || '|' ||
				coalesce(p_action, '') || '|' ||
				coalesce(p_event_type, '') || '|' ||
				coalesce(p_entity_type, '') || '|' ||
				coalesce(p_entity_id, '') || '|' ||
				coalesce(p_resource_type, '') || '|' ||
				coalesce(p_resource_id::text, '') || '|' ||
				to_char(date_trunc('milliseconds', p_created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
				'UTF8'
			)
		),
		'hex'
	);
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_record_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
	v_entity_kind text;
	v_org_id uuid;
	v_entity_id text;
	v_op text;
	v_tenant text;
BEGIN
	IF current_setting('app.dente_dr_restore', true) = 'on' THEN
		RETURN NULL;
	END IF;

	v_tenant := NULLIF(current_setting('app.current_tenant', true), '');
	IF v_tenant IS NULL THEN
		RETURN NULL;
	END IF;

	v_entity_kind := COALESCE(NULLIF(TG_ARGV[0], ''), TG_TABLE_NAME);

	IF TG_OP = 'DELETE' THEN
		v_org_id := OLD."organization_id";
		v_entity_id := OLD."id"::text;
		v_op := 'delete';
	ELSE
		v_org_id := NEW."organization_id";
		v_entity_id := NEW."id"::text;
		v_op := 'upsert';
	END IF;

	IF v_org_id IS NULL OR v_entity_id IS NULL OR v_org_id::text <> v_tenant THEN
		RETURN NULL;
	END IF;

	INSERT INTO "sync_change_log" (
		"organization_id",
		"entity_kind",
		"entity_id",
		"op",
		"changed_at"
	) VALUES (
		v_org_id,
		v_entity_kind,
		v_entity_id,
		v_op,
		now()
	);

	IF TG_OP = 'DELETE' THEN
		INSERT INTO "sync_tombstones" (
			"organization_id",
			"entity_kind",
			"entity_id",
			"deleted_at"
		) VALUES (
			v_org_id,
			v_entity_kind,
			v_entity_id,
			now()
		)
		ON CONFLICT ("organization_id", "entity_kind", "entity_id")
		DO UPDATE SET "deleted_at" = EXCLUDED."deleted_at";
	END IF;

	RETURN NULL;
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
	IF current_setting('app.dente_dr_restore', true) = 'on' THEN
		RETURN NEW;
	END IF;
	IF NEW."updated_at" IS NOT DISTINCT FROM OLD."updated_at" THEN
		NEW."updated_at" := now();
	END IF;
	RETURN NEW;
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.ensure_audit_quarter_partitions(p_target_ts timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
	v_q_start timestamptz := date_trunc('quarter', p_target_ts AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	v_q_end timestamptz := v_q_start + interval '3 months';
	v_year int := extract(year FROM v_q_start AT TIME ZONE 'UTC')::int;
	v_quarter int := extract(quarter FROM v_q_start AT TIME ZONE 'UTC')::int;
	v_suffix text := format('_y%sq%s', v_year, v_quarter);
	v_tbl text;
BEGIN
	FOREACH v_tbl IN ARRAY ARRAY['audit_events', 'clinical_audit_logs'] LOOP
		IF to_regclass('public.' || quote_ident(v_tbl || v_suffix)) IS NULL THEN
			EXECUTE format(
				'CREATE TABLE IF NOT EXISTS %I PARTITION OF %I FOR VALUES FROM (%L) TO (%L)',
				v_tbl || v_suffix,
				v_tbl,
				v_q_start,
				v_q_end
			);
		END IF;
	END LOOP;
END $function$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 9. TRIGGERS
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS "trg_appointments_sync_change" ON "appointments";--> statement-breakpoint

CREATE TRIGGER trg_appointments_sync_change AFTER INSERT OR DELETE OR UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('appointment');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_appointments_touch_updated_at" ON "appointments";--> statement-breakpoint

CREATE TRIGGER trg_appointments_touch_updated_at BEFORE UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION dente_touch_updated_at();--> statement-breakpoint

DROP TRIGGER IF EXISTS "audit_events_append_only" ON "audit_events";--> statement-breakpoint

CREATE TRIGGER audit_events_append_only BEFORE DELETE OR UPDATE ON audit_events FOR EACH ROW EXECUTE FUNCTION audit_log_append_only_guard();--> statement-breakpoint

ALTER TABLE "audit_events" ENABLE ALWAYS TRIGGER "audit_events_append_only";--> statement-breakpoint

DROP TRIGGER IF EXISTS "audit_events_hash_chain_bi" ON "audit_events";--> statement-breakpoint

CREATE TRIGGER audit_events_hash_chain_bi BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION audit_events_hash_chain_bi_trigger();--> statement-breakpoint

ALTER TABLE "audit_events" ENABLE ALWAYS TRIGGER "audit_events_hash_chain_bi";--> statement-breakpoint

DROP TRIGGER IF EXISTS "audit_events_no_truncate" ON "audit_events";--> statement-breakpoint

CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only_guard();--> statement-breakpoint

ALTER TABLE "audit_events" ENABLE ALWAYS TRIGGER "audit_events_no_truncate";--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_cash_operations_append_only_row" ON "cash_operations";--> statement-breakpoint

CREATE TRIGGER trg_cash_operations_append_only_row BEFORE DELETE OR UPDATE ON cash_operations FOR EACH ROW EXECUTE FUNCTION cash_operations_append_only_guard();--> statement-breakpoint

ALTER TABLE "cash_operations" ENABLE ALWAYS TRIGGER "trg_cash_operations_append_only_row";--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_cash_operations_append_only_truncate" ON "cash_operations";--> statement-breakpoint

CREATE TRIGGER trg_cash_operations_append_only_truncate BEFORE TRUNCATE ON cash_operations FOR EACH STATEMENT EXECUTE FUNCTION cash_operations_append_only_guard();--> statement-breakpoint

ALTER TABLE "cash_operations" ENABLE ALWAYS TRIGGER "trg_cash_operations_append_only_truncate";--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_chairs_sync_change" ON "chairs";--> statement-breakpoint

CREATE TRIGGER trg_chairs_sync_change AFTER INSERT OR DELETE OR UPDATE ON chairs FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('chair');--> statement-breakpoint

DROP TRIGGER IF EXISTS "clinical_audit_logs_append_only" ON "clinical_audit_logs";--> statement-breakpoint

CREATE TRIGGER clinical_audit_logs_append_only BEFORE UPDATE ON clinical_audit_logs FOR EACH ROW EXECUTE FUNCTION clinical_audit_logs_merge_guard();--> statement-breakpoint

ALTER TABLE "clinical_audit_logs" ENABLE ALWAYS TRIGGER "clinical_audit_logs_append_only";--> statement-breakpoint

DROP TRIGGER IF EXISTS "clinical_audit_logs_hash_chain_bi" ON "clinical_audit_logs";--> statement-breakpoint

CREATE TRIGGER clinical_audit_logs_hash_chain_bi BEFORE INSERT ON clinical_audit_logs FOR EACH ROW EXECUTE FUNCTION clinical_audit_logs_hash_chain_bi_trigger();--> statement-breakpoint

ALTER TABLE "clinical_audit_logs" ENABLE ALWAYS TRIGGER "clinical_audit_logs_hash_chain_bi";--> statement-breakpoint

DROP TRIGGER IF EXISTS "clinical_audit_logs_no_delete" ON "clinical_audit_logs";--> statement-breakpoint

CREATE TRIGGER clinical_audit_logs_no_delete BEFORE DELETE ON clinical_audit_logs FOR EACH ROW EXECUTE FUNCTION audit_log_append_only_guard();--> statement-breakpoint

ALTER TABLE "clinical_audit_logs" ENABLE ALWAYS TRIGGER "clinical_audit_logs_no_delete";--> statement-breakpoint

DROP TRIGGER IF EXISTS "clinical_audit_logs_no_truncate" ON "clinical_audit_logs";--> statement-breakpoint

CREATE TRIGGER clinical_audit_logs_no_truncate BEFORE TRUNCATE ON clinical_audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only_guard();--> statement-breakpoint

ALTER TABLE "clinical_audit_logs" ENABLE ALWAYS TRIGGER "clinical_audit_logs_no_truncate";--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_clinical_tasks_sync_change" ON "clinical_tasks";--> statement-breakpoint

CREATE TRIGGER trg_clinical_tasks_sync_change AFTER INSERT OR DELETE OR UPDATE ON clinical_tasks FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('clinical_task');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_dms_guarantee_letters_sync_change" ON "dms_guarantee_letters";--> statement-breakpoint

CREATE TRIGGER trg_dms_guarantee_letters_sync_change AFTER INSERT OR DELETE OR UPDATE ON dms_guarantee_letters FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('dms_guarantee_letter');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_family_groups_sync_change" ON "family_groups";--> statement-breakpoint

CREATE TRIGGER trg_family_groups_sync_change AFTER INSERT OR DELETE OR UPDATE ON family_groups FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('family_group');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_patient_invoices_sync_change" ON "patient_invoices";--> statement-breakpoint

CREATE TRIGGER trg_patient_invoices_sync_change AFTER INSERT OR DELETE OR UPDATE ON patient_invoices FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('patient_invoice');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_patient_invoices_touch_updated_at" ON "patient_invoices";--> statement-breakpoint

CREATE TRIGGER trg_patient_invoices_touch_updated_at BEFORE UPDATE ON patient_invoices FOR EACH ROW EXECUTE FUNCTION dente_touch_updated_at();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_patients_sync_change" ON "patients";--> statement-breakpoint

CREATE TRIGGER trg_patients_sync_change AFTER INSERT OR DELETE OR UPDATE ON patients FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('patient');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_payments_sync_change" ON "payments";--> statement-breakpoint

CREATE TRIGGER trg_payments_sync_change AFTER INSERT OR DELETE OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('payment');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_service_catalog_items_sync_change" ON "service_catalog_items";--> statement-breakpoint

CREATE TRIGGER trg_service_catalog_items_sync_change AFTER INSERT OR DELETE OR UPDATE ON service_catalog_items FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('service_catalog_item');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_tooth_states_sync_change" ON "tooth_states";--> statement-breakpoint

CREATE TRIGGER trg_tooth_states_sync_change AFTER INSERT OR DELETE OR UPDATE ON tooth_states FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('odontogram_state');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_treatment_items_sync_change" ON "treatment_items";--> statement-breakpoint

CREATE TRIGGER trg_treatment_items_sync_change AFTER INSERT OR DELETE OR UPDATE ON treatment_items FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('treatment_item');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_treatment_plans_sync_change" ON "treatment_plans";--> statement-breakpoint

CREATE TRIGGER trg_treatment_plans_sync_change AFTER INSERT OR DELETE OR UPDATE ON treatment_plans FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('treatment_plan');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_users_sync_change" ON "users";--> statement-breakpoint

CREATE TRIGGER trg_users_sync_change AFTER INSERT OR DELETE OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('user');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_visit_diaries_sync_change" ON "visit_diaries";--> statement-breakpoint

CREATE TRIGGER trg_visit_diaries_sync_change AFTER INSERT OR DELETE OR UPDATE ON visit_diaries FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('visit_diary');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_visits_sync_change" ON "visits";--> statement-breakpoint

CREATE TRIGGER trg_visits_sync_change AFTER INSERT OR DELETE OR UPDATE ON visits FOR EACH ROW EXECUTE FUNCTION dente_sync_record_change('visit');--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 10. ROW-LEVEL SECURITY & TENANT ISOLATION POLICIES
-- ---------------------------------------------------------------------------
ALTER TABLE "accounting_periods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "accounting_periods" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "accounting_periods";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "accounting_periods" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "advance_deposit_taggings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "advance_deposit_taggings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "advance_deposit_taggings";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "advance_deposit_taggings" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "ai_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "ai_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "ai_jobs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "ai_jobs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "ai_usage_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "ai_usage_ledger" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "ai_usage_ledger";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "ai_usage_ledger" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "alternative_treatment_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "alternative_treatment_plans" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "alternative_treatment_plans";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "alternative_treatment_plans" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "analytics_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "analytics_snapshots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "analytics_snapshots";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "analytics_snapshots" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "anesthesia_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "anesthesia_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "anesthesia_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "anesthesia_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "appointment_action_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "appointment_action_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "appointment_action_codes";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "appointment_action_codes" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "appointment_waitlists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "appointment_waitlists" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "appointment_waitlists";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "appointment_waitlists" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "appointments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "appointments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "appointments";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "appointments" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "attachments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "attachments";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "attachments" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "audit_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "audit_events";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "audit_events" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "autoclave_daily_tests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "autoclave_daily_tests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "autoclave_daily_tests";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "autoclave_daily_tests" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "bactericidal_equipments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "bactericidal_equipments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "bactericidal_equipments";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "bactericidal_equipments" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "bactericidal_irradiator_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "bactericidal_irradiator_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "bactericidal_irradiator_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "bactericidal_irradiator_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "bank_statement_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "bank_statement_transactions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "bank_statement_transactions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "bank_statement_transactions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "bank_statements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "bank_statements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "bank_statements";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "bank_statements" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "bi_analytics_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "bi_analytics_snapshots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "bi_analytics_snapshots";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "bi_analytics_snapshots" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "bonus_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "bonus_transactions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "bonus_transactions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "bonus_transactions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "cash_box_shifts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "cash_box_shifts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "cash_box_shifts";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "cash_box_shifts"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "cash_boxes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "cash_boxes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "cash_boxes";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "cash_boxes"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "cash_expense_reasons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "cash_expense_reasons" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "cash_expense_reasons";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "cash_expense_reasons"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "cash_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "cash_ledger" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "cash_ledger";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "cash_ledger" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM patient_invoices i
  WHERE ((i.id = cash_ledger.invoice_id) AND (i.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM patient_invoices i
  WHERE ((i.id = cash_ledger.invoice_id) AND (i.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))));--> statement-breakpoint

ALTER TABLE "cash_operations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "cash_operations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "cash_operations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "cash_operations"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "cash_shifts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "cash_shifts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "cash_shifts";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "cash_shifts" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "chairs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "chairs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "chairs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "chairs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "clinic_chairs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinic_chairs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinic_chairs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinic_chairs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "clinic_encrypted_secrets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinic_encrypted_secrets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinic_encrypted_secrets";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinic_encrypted_secrets" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "clinic_hardware_devices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinic_hardware_devices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinic_hardware_devices";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinic_hardware_devices" 
  USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "clinic_settings_v2" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinic_settings_v2" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinic_settings_v2";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinic_settings_v2" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "clinic_workflows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinic_workflows" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinic_workflows";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinic_workflows" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "clinical_audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinical_audit_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinical_audit_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinical_audit_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "clinical_knowledge_embeddings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinical_knowledge_embeddings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinical_knowledge_embeddings";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinical_knowledge_embeddings" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "clinical_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinical_rules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinical_rules";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinical_rules" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "clinical_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinical_tasks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinical_tasks";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinical_tasks" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "clinics" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "clinics" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "clinics";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "clinics" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "collaborative_chat_processing_states" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "collaborative_chat_processing_states" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "collaborative_chat_processing_states";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "collaborative_chat_processing_states" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "commerceml_exported_packages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "commerceml_exported_packages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "commerceml_exported_packages";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "commerceml_exported_packages" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "commerceml_sync_journal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "commerceml_sync_journal" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "commerceml_sync_journal";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "commerceml_sync_journal" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "communication_campaigns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "communication_campaigns" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "communication_campaigns";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "communication_campaigns" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "communication_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "communication_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "communication_events";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "communication_events" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "communication_outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "communication_outbox" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "communication_outbox";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "communication_outbox" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "communication_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "communication_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "communication_settings";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "communication_settings" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "communication_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "communication_tasks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "communication_tasks";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "communication_tasks" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "communication_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "communication_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "communication_templates";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "communication_templates" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "copilot_hitl_cards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "copilot_hitl_cards" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "copilot_hitl_cards";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "copilot_hitl_cards" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "copilot_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "copilot_messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "copilot_messages";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "copilot_messages" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM copilot_sessions s
  WHERE ((s.id = copilot_messages.session_id) AND (s.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM copilot_sessions s
  WHERE ((s.id = copilot_messages.session_id) AND (s.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))));--> statement-breakpoint

ALTER TABLE "copilot_pending_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "copilot_pending_actions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "copilot_pending_actions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "copilot_pending_actions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "copilot_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "copilot_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "copilot_sessions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "copilot_sessions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "crm_lead_stage_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "crm_lead_stage_history" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "crm_lead_stage_history";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "crm_lead_stage_history" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "crm_leads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "crm_leads" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "crm_leads";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "crm_leads" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "crm_leak_detector_leads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "crm_leak_detector_leads" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "crm_leak_detector_leads";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "crm_leak_detector_leads"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "custom_crm_task_types" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "custom_crm_task_types" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "custom_crm_task_types";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "custom_crm_task_types" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dadata_geocoded_addresses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dadata_geocoded_addresses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dadata_geocoded_addresses";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dadata_geocoded_addresses" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dental_lab_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dental_lab_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dental_lab_orders";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dental_lab_orders" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dente_max_bot_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_max_bot_configs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_max_bot_configs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_max_bot_configs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dente_telegram_account_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_telegram_account_configs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_telegram_account_configs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_telegram_account_configs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK (((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)));--> statement-breakpoint

ALTER TABLE "dente_telegram_bot_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_telegram_bot_configs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_telegram_bot_configs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_telegram_bot_configs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dente_telegram_chat_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_telegram_chat_links" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_telegram_chat_links";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_telegram_chat_links" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dente_telegram_link_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_telegram_link_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_telegram_link_codes";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_telegram_link_codes" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dente_telegram_outbox_delivery_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_telegram_outbox_delivery_receipts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_telegram_outbox_delivery_receipts";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_telegram_outbox_delivery_receipts" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dente_telegram_webhook_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_telegram_webhook_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_telegram_webhook_events";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_telegram_webhook_events" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dente_vk_bot_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_vk_bot_configs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_vk_bot_configs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_vk_bot_configs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dente_vk_user_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_vk_user_accounts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_vk_user_accounts";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_vk_user_accounts" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dente_whatsapp_bot_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dente_whatsapp_bot_configs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dente_whatsapp_bot_configs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dente_whatsapp_bot_configs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dicom_workbench_bundles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dicom_workbench_bundles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dicom_workbench_bundles";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dicom_workbench_bundles" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "dms_guarantee_letters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "dms_guarantee_letters" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "dms_guarantee_letters";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "dms_guarantee_letters" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "doctor_assistants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "doctor_assistants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "doctor_assistants";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "doctor_assistants" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR ((EXISTS ( SELECT 1
   FROM users u
  WHERE ((u.id = doctor_assistants.doctor_id) AND (u.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))) AND (EXISTS ( SELECT 1
   FROM users u
  WHERE ((u.id = doctor_assistants.assistant_id) AND (u.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))))))
  WITH CHECK (((EXISTS ( SELECT 1
   FROM users u
  WHERE ((u.id = doctor_assistants.doctor_id) AND (u.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))) AND (EXISTS ( SELECT 1
   FROM users u
  WHERE ((u.id = doctor_assistants.assistant_id) AND (u.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))));--> statement-breakpoint

ALTER TABLE "doctor_commissions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "doctor_commissions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "doctor_commissions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "doctor_commissions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "doctor_payment_rewards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "doctor_payment_rewards" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "doctor_payment_rewards";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "doctor_payment_rewards"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "doctor_payroll_statements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "doctor_payroll_statements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "doctor_payroll_statements";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "doctor_payroll_statements"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "doctor_payrolls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "doctor_payrolls" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "doctor_payrolls";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "doctor_payrolls" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "doctor_preferences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "doctor_preferences" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "doctor_preferences";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "doctor_preferences" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "doctor_shift_rosters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "doctor_shift_rosters" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "doctor_shift_rosters";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "doctor_shift_rosters" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "document_signatures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "document_signatures" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "document_signatures";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "document_signatures" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "document_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "document_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "document_templates";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "document_templates" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "drill_protocols" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "drill_protocols" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "drill_protocols";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "drill_protocols" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "drug_interactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "drug_interactions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "drug_interactions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "drug_interactions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "egisz_audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "egisz_audit_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "egisz_audit_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "egisz_audit_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "egisz_blank_permissions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "egisz_blank_permissions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "egisz_blank_permissions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "egisz_blank_permissions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "egisz_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "egisz_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "egisz_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "egisz_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "egisz_multiple_diagnoses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "egisz_multiple_diagnoses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "egisz_multiple_diagnoses";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "egisz_multiple_diagnoses" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "egisz_outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "egisz_outbox" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "egisz_outbox";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "egisz_outbox" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "electronic_prescription_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "electronic_prescription_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "electronic_prescription_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "electronic_prescription_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "electronic_prescriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "electronic_prescriptions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "electronic_prescriptions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "electronic_prescriptions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "emergency_biohazard_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "emergency_biohazard_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "emergency_biohazard_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "emergency_biohazard_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "external_schedule_action_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "external_schedule_action_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "external_schedule_action_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "external_schedule_action_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "family_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "family_groups" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "family_groups";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "family_groups" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "fiscal_receipt_queue" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "fiscal_receipt_queue" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "fiscal_receipt_queue";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "fiscal_receipt_queue" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "general_cleaning_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "general_cleaning_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "general_cleaning_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "general_cleaning_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "generated_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "generated_documents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "generated_documents";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "generated_documents" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "gift_certificates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "gift_certificates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "gift_certificates";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "gift_certificates" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "idempotency_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "idempotency_keys" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "idempotency_keys_tenant_isolation" ON "idempotency_keys";--> statement-breakpoint

CREATE POLICY "idempotency_keys_tenant_isolation" ON "idempotency_keys" AS RESTRICTIVE 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (clinic_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK (((clinic_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)));--> statement-breakpoint

ALTER TABLE "imaging_annotations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "imaging_annotations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "imaging_annotations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "imaging_annotations" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "imaging_instances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "imaging_instances" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "imaging_instances";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "imaging_instances" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "imaging_series" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "imaging_series" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "imaging_series";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "imaging_series" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "imaging_studies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "imaging_studies" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "imaging_studies";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "imaging_studies" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "imaging_viewer_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "imaging_viewer_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "imaging_viewer_sessions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "imaging_viewer_sessions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "implant_catalog_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "implant_catalog_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "implant_catalog_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "implant_catalog_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "implant_isq_measurements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "implant_isq_measurements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "implant_isq_measurements";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "implant_isq_measurements" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "import_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "import_batches" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "import_batches";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "import_batches" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "ingested_patients_mapping" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "ingested_patients_mapping" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "ingested_patients_mapping";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "ingested_patients_mapping" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM ingestion_sources s
  WHERE ((s.id = ingested_patients_mapping.source_id) AND (s.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM ingestion_sources s
  WHERE ((s.id = ingested_patients_mapping.source_id) AND (s.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))));--> statement-breakpoint

ALTER TABLE "ingestion_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "ingestion_sources" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "ingestion_sources";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "ingestion_sources" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "installment_contracts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "installment_contracts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "installment_contracts";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "installment_contracts"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "installment_tranches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "installment_tranches" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "installment_tranches";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "installment_tranches"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "insurance_contracts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "insurance_contracts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "insurance_contracts";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "insurance_contracts" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "intraoral_scan_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "intraoral_scan_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "intraoral_scan_sessions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "intraoral_scan_sessions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "inventory_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "inventory_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "inventory_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "inventory_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "inventory_supplier_invoice_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "inventory_supplier_invoice_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "inventory_supplier_invoice_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "inventory_supplier_invoice_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM inventory_supplier_invoices i
  WHERE ((i.id = inventory_supplier_invoice_items.invoice_id) AND (i.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM inventory_supplier_invoices i
  WHERE ((i.id = inventory_supplier_invoice_items.invoice_id) AND (i.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))));--> statement-breakpoint

ALTER TABLE "inventory_supplier_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "inventory_supplier_invoices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "inventory_supplier_invoices";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "inventory_supplier_invoices" 
  USING (((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid) OR (current_setting('app.superuser_bypass'::text, true) = 'on'::text)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "inventory_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "inventory_transactions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "inventory_transactions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "inventory_transactions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "inventory_transfer_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "inventory_transfer_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "inventory_transfer_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "inventory_transfer_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM inventory_transfers it
  WHERE ((it.id = inventory_transfer_items.transfer_id) AND ((it.sender_organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid) OR (it.receiver_organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM inventory_transfers it
  WHERE ((it.id = inventory_transfer_items.transfer_id) AND ((it.sender_organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid) OR (it.receiver_organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))))));--> statement-breakpoint

ALTER TABLE "inventory_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "inventory_transfers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "inventory_transfers";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "inventory_transfers" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (sender_organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid) OR (receiver_organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK (((sender_organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid) OR (receiver_organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)));--> statement-breakpoint

ALTER TABLE "invoice_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "invoice_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "invoice_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "invoice_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "lab_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "lab_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "lab_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "lab_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "lab_order_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "lab_order_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "lab_order_events";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "lab_order_events" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "lab_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "lab_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "lab_orders";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "lab_orders" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "landing_field_mappings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "landing_field_mappings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "landing_field_mappings";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "landing_field_mappings" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "mdlp_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "mdlp_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "mdlp_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "mdlp_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "mdlp_outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "mdlp_outbox" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "mdlp_outbox";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "mdlp_outbox" 
  USING (((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid) OR (current_setting('app.superuser_bypass'::text, true) = 'on'::text)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "medflex_doctor_mappings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "medflex_doctor_mappings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "medflex_doctor_mappings";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "medflex_doctor_mappings" 
  USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "medflex_integrations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "medflex_integrations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "medflex_integrations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "medflex_integrations" 
  USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "medflex_webhook_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "medflex_webhook_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "medflex_webhook_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "medflex_webhook_logs" 
  USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "medical_waste_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "medical_waste_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "medical_waste_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "medical_waste_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "messenger_inbound_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "messenger_inbound_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "messenger_inbound_events";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "messenger_inbound_events" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "migration_bundle_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "migration_bundle_sources" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "migration_bundle_sources";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "migration_bundle_sources" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "migration_bundles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "migration_bundles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "migration_bundles";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "migration_bundles" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "migration_delta_watermarks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "migration_delta_watermarks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "migration_delta_watermarks";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "migration_delta_watermarks" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "migration_entity_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "migration_entity_links" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "migration_entity_links";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "migration_entity_links" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "migration_quarantine_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "migration_quarantine_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "migration_quarantine_records";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "migration_quarantine_records" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "migration_reconciliations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "migration_reconciliations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "migration_reconciliations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "migration_reconciliations" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "migration_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "migration_runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "migration_runs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "migration_runs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "migration_staging_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "migration_staging_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "migration_staging_records";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "migration_staging_records" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "migration_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "migration_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "migration_templates";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "migration_templates" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "organizations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "organizations" 
  USING (((id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid) OR (current_setting('app.superuser_bypass'::text, true) = 'on'::text)))
  WITH CHECK ((id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "outpatient_verifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "outpatient_verifications" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "outpatient_verifications";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "outpatient_verifications" 
  USING ((current_setting('app.current_tenant'::text, true) = (organization_id)::text))
  WITH CHECK ((current_setting('app.current_tenant'::text, true) = (organization_id)::text));--> statement-breakpoint

ALTER TABLE "patient_anamnesis" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_anamnesis" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_anamnesis";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_anamnesis" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM patients p
  WHERE ((p.id = patient_anamnesis.patient_id) AND (p.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM patients p
  WHERE ((p.id = patient_anamnesis.patient_id) AND (p.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))));--> statement-breakpoint

ALTER TABLE "patient_archive_reasons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_archive_reasons" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_archive_reasons";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_archive_reasons" 
  USING ((current_setting('app.current_tenant'::text, true) = (organization_id)::text))
  WITH CHECK ((current_setting('app.current_tenant'::text, true) = (organization_id)::text));--> statement-breakpoint

ALTER TABLE "patient_archive_reasons_and_blacklists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_archive_reasons_and_blacklists" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_archive_reasons_and_blacklists";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_archive_reasons_and_blacklists" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_bonus_balances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_bonus_balances" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_bonus_balances";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_bonus_balances" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "patient_communication_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_communication_consents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_communication_consents";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_communication_consents" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_communication_timelines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_communication_timelines" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_communication_timelines";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_communication_timelines" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_consents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_consents";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_consents" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_ct_plannings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_ct_plannings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_ct_plannings";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_ct_plannings" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_drug_allergies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_drug_allergies" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_drug_allergies";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_drug_allergies" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "patient_duplicate_decisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_duplicate_decisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_duplicate_decisions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_duplicate_decisions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "patient_duplicate_merge_queues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_duplicate_merge_queues" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_duplicate_merge_queues";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_duplicate_merge_queues" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_implant_installations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_implant_installations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_implant_installations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_implant_installations" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "patient_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_invoices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_invoices";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_invoices" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_photo_protocols" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_photo_protocols" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_photo_protocols";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_photo_protocols" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_recalls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_recalls" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_recalls";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_recalls" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_reclamations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_reclamations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_reclamations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_reclamations" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_referral_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_referral_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_referral_codes";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_referral_codes" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "patient_referrals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_referrals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_referrals";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_referrals" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "patient_relationships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_relationships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_relationships";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_relationships" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "patient_task_tickets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_task_tickets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_task_tickets";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_task_tickets" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "patient_tooth_defects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patient_tooth_defects" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patient_tooth_defects";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patient_tooth_defects" 
  USING ((current_setting('app.current_tenant'::text, true) = (organization_id)::text));--> statement-breakpoint

ALTER TABLE "patients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "patients" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "patients";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "patients" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "payment_installments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "payment_installments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "payment_installments";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "payment_installments" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM patients p
  WHERE ((p.id = payment_installments.patient_id) AND (p.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM patients p
  WHERE ((p.id = payment_installments.patient_id) AND (p.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))));--> statement-breakpoint

ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "payments";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "payments" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "payroll_clawback_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "payroll_clawback_adjustments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "payroll_clawback_adjustments";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "payroll_clawback_adjustments" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "perio_charts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "perio_charts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "perio_charts";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "perio_charts" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "periodontogram_sites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "periodontogram_sites" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "periodontogram_sites";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "periodontogram_sites" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM periodontogram_snapshots s
  WHERE ((s.id = periodontogram_sites.snapshot_id) AND (s.organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM periodontogram_snapshots s
  WHERE ((s.id = periodontogram_sites.snapshot_id) AND (s.organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))));--> statement-breakpoint

ALTER TABLE "periodontogram_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "periodontogram_snapshots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "periodontogram_snapshots";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "periodontogram_snapshots" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "periodontogram_teeth" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "periodontogram_teeth" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "periodontogram_teeth";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "periodontogram_teeth" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM periodontogram_snapshots s
  WHERE ((s.id = periodontogram_teeth.snapshot_id) AND (s.organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM periodontogram_snapshots s
  WHERE ((s.id = periodontogram_teeth.snapshot_id) AND (s.organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))));--> statement-breakpoint

ALTER TABLE "portal_budget_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "portal_budget_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "portal_budget_tokens";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "portal_budget_tokens" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "portal_otp_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "portal_otp_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "portal_otp_codes";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "portal_otp_codes" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "portal_revoked_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "portal_revoked_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "portal_revoked_tokens";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "portal_revoked_tokens" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "pre_sterilization_cleaning_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "pre_sterilization_cleaning_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "pre_sterilization_cleaning_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "pre_sterilization_cleaning_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "previous_chat_dialog_histories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "previous_chat_dialog_histories" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "previous_chat_dialog_histories";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "previous_chat_dialog_histories" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "pricelist_doctor_payrolls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "pricelist_doctor_payrolls" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "pricelist_doctor_payrolls";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "pricelist_doctor_payrolls" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "proactive_clinical_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "proactive_clinical_alerts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "proactive_clinical_alerts";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "proactive_clinical_alerts" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "procedure_material_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "procedure_material_rules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "procedure_material_rules";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "procedure_material_rules" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id IS NULL) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK (((organization_id IS NULL) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)));--> statement-breakpoint

ALTER TABLE "procedure_tech_card_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "procedure_tech_card_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "procedure_tech_card_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "procedure_tech_card_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM procedure_tech_cards tc
  WHERE ((tc.id = procedure_tech_card_items.tech_card_id) AND (tc.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM procedure_tech_cards tc
  WHERE ((tc.id = procedure_tech_card_items.tech_card_id) AND (tc.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))));--> statement-breakpoint

ALTER TABLE "procedure_tech_cards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "procedure_tech_cards" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "procedure_tech_cards";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "procedure_tech_cards"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "prodoctorov_sync_exports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "prodoctorov_sync_exports" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "prodoctorov_sync_exports";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "prodoctorov_sync_exports" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "protocol_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "protocol_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "protocol_templates";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "protocol_templates" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "radiology_ai_findings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "radiology_ai_findings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "radiology_ai_findings";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "radiology_ai_findings" 
  USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "radiology_ai_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "radiology_ai_reports" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "radiology_ai_reports";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "radiology_ai_reports" 
  USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "rebooking_conversion_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "rebooking_conversion_rules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "rebooking_conversion_rules";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "rebooking_conversion_rules" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "recent_patient_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "recent_patient_history" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "recent_patient_history";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "recent_patient_history" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "referral_campaigns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "referral_campaigns" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "referral_campaigns";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "referral_campaigns" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "sberbank_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sberbank_transactions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "sberbank_transactions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "sberbank_transactions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "schedule_clipboard_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "schedule_clipboard_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "schedule_clipboard_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "schedule_clipboard_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "schedule_slot_leases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "schedule_slot_leases" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "schedule_slot_leases";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "schedule_slot_leases" 
  USING (((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid) OR (current_setting('app.superuser_bypass'::text, true) = 'on'::text)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "schedule_time_reservations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "schedule_time_reservations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "schedule_time_reservations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "schedule_time_reservations" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "scheduler_reservations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "scheduler_reservations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "scheduler_reservations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "scheduler_reservations" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "service_catalog_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "service_catalog_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "service_catalog_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "service_catalog_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "services" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "services" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "services";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "services" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "settings_audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "settings_audit_log" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "settings_audit_log";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "settings_audit_log" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "shift_discrepancy_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "shift_discrepancy_reports" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "shift_discrepancy_reports";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "shift_discrepancy_reports" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM cash_shifts cs
  WHERE ((cs.id = shift_discrepancy_reports.shift_id) AND (cs.organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM cash_shifts cs
  WHERE ((cs.id = shift_discrepancy_reports.shift_id) AND (cs.organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))));--> statement-breakpoint

ALTER TABLE "signed_outpatient_cards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "signed_outpatient_cards" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "signed_outpatient_cards";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "signed_outpatient_cards" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM patients p
  WHERE ((p.id = signed_outpatient_cards.patient_id) AND (p.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM patients p
  WHERE ((p.id = signed_outpatient_cards.patient_id) AND (p.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))));--> statement-breakpoint

ALTER TABLE "single_session_enforcements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "single_session_enforcements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "single_session_enforcements";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "single_session_enforcements" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "staff_chat_channels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "staff_chat_channels" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "staff_chat_channels";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "staff_chat_channels" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "staff_chat_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "staff_chat_messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "staff_chat_messages";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "staff_chat_messages" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "staff_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "staff_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "staff_sessions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "staff_sessions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "sterilization_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sterilization_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "sterilization_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "sterilization_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "sterilizer_equipments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sterilizer_equipments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "sterilizer_equipments";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "sterilizer_equipments" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "stock_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "stock_batches" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "stock_batches";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "stock_batches"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "sync_change_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sync_change_log" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "sync_change_log";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "sync_change_log" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "sync_entity_vectors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sync_entity_vectors" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "sync_entity_vectors";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "sync_entity_vectors"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "sync_idempotency_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sync_idempotency_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "sync_idempotency_records";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "sync_idempotency_records"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "sync_tombstones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sync_tombstones" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "sync_tombstones";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "sync_tombstones" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "system_background_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "system_background_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "system_background_jobs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "system_background_jobs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id IS NULL) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK (((organization_id IS NULL) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)));--> statement-breakpoint

ALTER TABLE "system_ram_watchdogs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "system_ram_watchdogs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "system_ram_watchdogs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "system_ram_watchdogs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "temperature_humidity_equipments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "temperature_humidity_equipments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "temperature_humidity_equipments";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "temperature_humidity_equipments" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "temperature_humidity_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "temperature_humidity_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "temperature_humidity_logs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "temperature_humidity_logs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
  WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));--> statement-breakpoint

ALTER TABLE "tooth_state_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "tooth_state_history" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "tooth_state_history";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "tooth_state_history" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "tooth_states" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "tooth_states" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "tooth_states";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "tooth_states" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "treatment_consumable_deductions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "treatment_consumable_deductions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_consumable_deductions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "treatment_consumable_deductions"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "treatment_consumables" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "treatment_consumables" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_consumables";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "treatment_consumables"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "treatment_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "treatment_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_items";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "treatment_items" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "treatment_plan_items_new" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "treatment_plan_items_new" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_plan_items_new";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "treatment_plan_items_new" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "treatment_plan_price_freeze_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "treatment_plan_price_freeze_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_plan_price_freeze_tokens";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "treatment_plan_price_freeze_tokens"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "treatment_plan_print_odontograms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "treatment_plan_print_odontograms" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_plan_print_odontograms";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "treatment_plan_print_odontograms" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "treatment_plan_stages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "treatment_plan_stages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_plan_stages";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "treatment_plan_stages" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "treatment_plan_stages_auto_archive" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "treatment_plan_stages_auto_archive" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_plan_stages_auto_archive";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "treatment_plan_stages_auto_archive" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "treatment_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "treatment_plans" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "treatment_plans";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "treatment_plans" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "uis_call_speech_transcripts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "uis_call_speech_transcripts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "uis_call_speech_transcripts";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "uis_call_speech_transcripts" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "uis_sms_chat_quotas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "uis_sms_chat_quotas" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "uis_sms_chat_quotas";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "uis_sms_chat_quotas" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "urgent_schedule_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "urgent_schedule_requests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "urgent_schedule_requests";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "urgent_schedule_requests" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "user_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "user_invitations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "user_invitations";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "user_invitations" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "user_onboarding_progress" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "user_onboarding_progress" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "user_onboarding_progress";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "user_onboarding_progress" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "users";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "users" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "visit_diaries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "visit_diaries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "visit_diaries";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "visit_diaries" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "visit_diary_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "visit_diary_revisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "visit_diary_revisions";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "visit_diary_revisions" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "visit_examination_photo_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "visit_examination_photo_links" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "visit_examination_photo_links";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "visit_examination_photo_links" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "visit_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "visit_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "visit_templates";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "visit_templates" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "visits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "visits" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "visits";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "visits" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "warehouses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "warehouses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "warehouses";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "warehouses"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

ALTER TABLE "warranty_certificates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "warranty_certificates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "warranty_certificates";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "warranty_certificates" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "workstation_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "workstation_profiles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "workstation_profiles";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "workstation_profiles" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "xray_scans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "xray_scans" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "xray_scans";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "xray_scans" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "yandex_calendar_syncs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "yandex_calendar_syncs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "yandex_calendar_syncs";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "yandex_calendar_syncs" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
  WITH CHECK ((organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid));--> statement-breakpoint

ALTER TABLE "ztl_lab_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "ztl_lab_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_isolation" ON "ztl_lab_orders";--> statement-breakpoint

CREATE POLICY "tenant_isolation" ON "ztl_lab_orders" 
  USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (EXISTS ( SELECT 1
   FROM patients p
  WHERE ((p.id = ztl_lab_orders.patient_id) AND (p.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM patients p
  WHERE ((p.id = ztl_lab_orders.patient_id) AND (p.organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))));--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 11. PRIVILEGES & WORM AUDIT GRANTS
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dental') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "audit_events" FROM "dental";
    GRANT UPDATE ("organization_id", "actor_user_id") ON "audit_events" TO "dental";
    REVOKE UPDATE, DELETE, TRUNCATE ON "clinical_audit_logs" FROM "dental";
    GRANT UPDATE ("patient_id") ON "clinical_audit_logs" TO "dental";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public TO "dente_rls_tester";
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "dente_rls_tester";
  END IF;
END $$;--> statement-breakpoint
