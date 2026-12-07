-- ============================================================================
-- Migration 0330: Horizon L2 + L3 — SigningEngine, Frozen PDF-A, Revision Chain,
-- ClinicalEvidenceScorer, Dual-Contour ZoZPP Warranty, 10d Claims,
-- Orthodontic Handover Acts (art. 32), EMK Copy Tracker (425n/789n),
-- and Streaming Judicial Vault
-- ============================================================================

-- 1. PEP Agreements (63-FZ art. 6, 9, 10)
CREATE TABLE IF NOT EXISTS "public"."pep_agreements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"representative_id" uuid,
	"signer_role" text NOT NULL DEFAULT 'patient',
	"trusted_phone_e164" text NOT NULL,
	"established_via" text NOT NULL DEFAULT 'in_clinic_passport',
	"agreement_version" text NOT NULL DEFAULT 'v1.0-63fz',
	"clinic_document_id" uuid REFERENCES "public"."generated_documents"("id") ON DELETE SET NULL,
	"accepted_at" timestamp with time zone NOT NULL DEFAULT now(),
	"revoked_at" timestamp with time zone,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"metadata_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_pep_agreements_signer_role" CHECK ("signer_role" IN ('patient', 'legal_representative')),
	CONSTRAINT "chk_pep_agreements_established_via" CHECK ("established_via" IN ('in_clinic_passport', 'esia', 'ukep', 'portal_confirmed'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_pep_agreements_org_patient_accepted"
	ON "public"."pep_agreements" ("organization_id", "patient_id", "accepted_at");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_pep_agreements_org_created_id"
	ON "public"."pep_agreements" ("organization_id", "created_at", "id");--> statement-breakpoint

-- 2. Signing Packets (unified patient/representative signing session)
CREATE TABLE IF NOT EXISTS "public"."signing_packets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL,
	"signer_role" text NOT NULL DEFAULT 'patient',
	"representative_id" uuid,
	"signer_age_regime" text NOT NULL DEFAULT 'adult_18_plus',
	"channel" text NOT NULL DEFAULT 'sms_link',
	"status" text NOT NULL DEFAULT 'draft',
	"public_token_hash" text NOT NULL,
	"document_ids_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"content_version" integer NOT NULL DEFAULT 1,
	"packet_sha256" text NOT NULL,
	"superseded_by_packet_id" uuid REFERENCES "public"."signing_packets"("id") ON DELETE SET NULL,
	"pep_agreement_id" uuid REFERENCES "public"."pep_agreements"("id") ON DELETE SET NULL,
	"otp_code_id" uuid REFERENCES "public"."portal_otp_codes"("id") ON DELETE SET NULL,
	"sent_at" timestamp with time zone,
	"otp_verified_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_signing_packets_public_token_hash" UNIQUE ("public_token_hash"),
	CONSTRAINT "chk_signing_packets_signer_role" CHECK ("signer_role" IN ('patient', 'legal_representative')),
	CONSTRAINT "chk_signing_packets_age_regime" CHECK ("signer_age_regime" IN ('minor_under_15', 'minor_15_to_17', 'adult_18_plus')),
	CONSTRAINT "chk_signing_packets_status" CHECK ("status" IN ('draft', 'sent', 'otp_verified', 'partially_signed', 'completed', 'expired', 'superseded', 'voided'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_signing_packets_org_patient_created"
	ON "public"."signing_packets" ("organization_id", "patient_id", "created_at", "id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_signing_packets_org_visit"
	ON "public"."signing_packets" ("organization_id", "visit_id");--> statement-breakpoint

-- 3. Visit Legal Evidence Snapshots (ClinicalEvidenceScorer audit snapshots)
CREATE TABLE IF NOT EXISTS "public"."visit_legal_evidence_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"visit_id" uuid NOT NULL REFERENCES "public"."visits"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"clinical_profile" text NOT NULL,
	"age_regime" text NOT NULL DEFAULT 'adult_18_plus',
	"is_dms_visit" boolean NOT NULL DEFAULT false,
	"refusal_override_applied" boolean NOT NULL DEFAULT false,
	"score_percent" integer NOT NULL,
	"missing_items_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"all_items_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"evaluated_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"evaluated_at" timestamp with time zone NOT NULL DEFAULT now(),
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_visit_evidence_score_range" CHECK ("score_percent" >= 0 AND "score_percent" <= 100)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_visit_evidence_org_visit_eval"
	ON "public"."visit_legal_evidence_snapshots" ("organization_id", "visit_id", "evaluated_at");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_visit_evidence_org_created_id"
	ON "public"."visit_legal_evidence_snapshots" ("organization_id", "created_at", "id");--> statement-breakpoint

-- 4. Warranty Checkup Cycles (Dual-contour ZoZPP warranty maintenance cycles)
CREATE TABLE IF NOT EXISTS "public"."warranty_checkup_cycles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"warranty_certificate_id" uuid NOT NULL REFERENCES "public"."warranty_certificates"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"patient_recall_id" uuid REFERENCES "public"."patient_recalls"("id") ON DELETE SET NULL,
	"cycle_number" integer NOT NULL DEFAULT 1,
	"window_start_date" timestamp with time zone NOT NULL,
	"window_end_date" timestamp with time zone NOT NULL,
	"status" text NOT NULL DEFAULT 'scheduled',
	"notice_1_outbox_id" uuid,
	"notice_1_sent_at" timestamp with time zone,
	"notice_1_delivered_at" timestamp with time zone,
	"notice_2_outbox_id" uuid,
	"notice_2_sent_at" timestamp with time zone,
	"notice_2_delivered_at" timestamp with time zone,
	"delivered_notices_count" integer NOT NULL DEFAULT 0,
	"completed_visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL,
	"completed_at" timestamp with time zone,
	"missed_evaluated_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_warranty_checkup_cycles_org_cert_num" UNIQUE ("organization_id", "warranty_certificate_id", "cycle_number"),
	CONSTRAINT "chk_warranty_checkup_cycles_status" CHECK ("status" IN ('scheduled', 'notified_1', 'notified_2', 'completed_on_time', 'grace_period', 'missed_confirmed'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_warranty_checkup_cycles_org_patient"
	ON "public"."warranty_checkup_cycles" ("organization_id", "patient_id", "window_end_date");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_warranty_checkup_cycles_org_created_id"
	ON "public"."warranty_checkup_cycles" ("organization_id", "created_at", "id");--> statement-breakpoint

-- 5. Warranty Claims (linked to lab_orders & B3 payroll_clawback_adjustments)
CREATE TABLE IF NOT EXISTS "public"."warranty_claims" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"warranty_certificate_id" uuid REFERENCES "public"."warranty_certificates"("id") ON DELETE SET NULL,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL,
	"tooth_number_fdi" integer,
	"defect_description" text NOT NULL,
	"responsibility" text NOT NULL DEFAULT 'undetermined',
	"status" text NOT NULL DEFAULT 'opened',
	"original_doctor_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"rework_doctor_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"lab_order_id" uuid REFERENCES "public"."lab_orders"("id") ON DELETE SET NULL,
	"payroll_clawback_adjustment_id" uuid REFERENCES "public"."payroll_clawback_adjustments"("id") ON DELETE SET NULL,
	"material_loss_kopecks" bigint NOT NULL DEFAULT 0,
	"lab_remake_cost_kopecks" bigint NOT NULL DEFAULT 0,
	"clawback_amount_kopecks" bigint NOT NULL DEFAULT 0,
	"resolution_notes" text,
	"opened_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_warranty_claims_responsibility" CHECK ("responsibility" IN ('original_doctor_fault', 'lab_fault', 'material_defect', 'clinic_system_fault', 'patient_noncompliance', 'undetermined')),
	CONSTRAINT "chk_warranty_claims_status" CHECK ("status" IN ('opened', 'vkk_review', 'rework_assigned', 'resolved_reworked', 'resolved_refunded', 'rejected_patient_fault', 'closed'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_warranty_claims_org_created_id"
	ON "public"."warranty_claims" ("organization_id", "created_at", "id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_warranty_claims_org_cert"
	ON "public"."warranty_claims" ("organization_id", "warranty_certificate_id");--> statement-breakpoint

-- 6. Judicial Dossier Exports (Streaming Judicial Vault)
CREATE TABLE IF NOT EXISTS "public"."judicial_dossier_exports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"case_reference" text,
	"purpose" text NOT NULL DEFAULT 'court_defense',
	"status" text NOT NULL DEFAULT 'ready',
	"zip_storage_path" text NOT NULL,
	"zip_sha256" text NOT NULL,
	"zip_size_bytes" bigint NOT NULL DEFAULT 0,
	"manifest_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"audit_chain_verified" boolean NOT NULL DEFAULT false,
	"audit_chain_checked_rows" integer NOT NULL DEFAULT 0,
	"audit_chain_broken_reason" text,
	"peak_rss_delta_bytes" bigint NOT NULL DEFAULT 0,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_judicial_dossier_org_patient_created"
	ON "public"."judicial_dossier_exports" ("organization_id", "patient_id", "created_at", "id");--> statement-breakpoint

-- 7. Orthodontic Handover Acts (art. 32 ZoZPP, strictly *Kopecks BIGINT)
CREATE TABLE IF NOT EXISTS "public"."orthodontic_handover_acts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"course_id" uuid NOT NULL REFERENCES "public"."ortho_treatment_courses"("id") ON DELETE CASCADE,
	"handover_type" text NOT NULL,
	"reason" text NOT NULL,
	"previous_doctor_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"new_doctor_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"target_clinic_name" text,
	"clinical_snapshot_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"total_course_price_kopecks" bigint NOT NULL DEFAULT 0,
	"total_paid_kopecks" bigint NOT NULL DEFAULT 0,
	"incurred_actual_cost_kopecks" bigint NOT NULL DEFAULT 0,
	"doctor_earned_kopecks" bigint NOT NULL DEFAULT 0,
	"doctor_already_paid_kopecks" bigint NOT NULL DEFAULT 0,
	"refund_due_to_patient_kopecks" bigint NOT NULL DEFAULT 0,
	"patient_additional_due_kopecks" bigint NOT NULL DEFAULT 0,
	"doctor_clawback_or_hold_kopecks" bigint NOT NULL DEFAULT 0,
	"unearned_advance_balance_kopecks" bigint NOT NULL DEFAULT 0,
	"new_doctor_pool_kopecks" bigint NOT NULL DEFAULT 0,
	"document_id" uuid REFERENCES "public"."generated_documents"("id") ON DELETE SET NULL,
	"act_sha256" text NOT NULL,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_ortho_handover_type" CHECK ("handover_type" IN ('doctor_transfer', 'clinic_transfer_art32_zozpp', 'patient_termination_art32_zozpp'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ortho_handover_acts_org_course"
	ON "public"."orthodontic_handover_acts" ("organization_id", "course_id", "created_at", "id");--> statement-breakpoint

-- 8. Medical Record Copy Requests (323-FZ art. 22 / Order 789n / Order 425n)
CREATE TABLE IF NOT EXISTS "public"."medical_record_copy_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"requester_kind" text NOT NULL DEFAULT 'patient',
	"requester_full_name" text NOT NULL,
	"requester_document_ref" text,
	"urgency" text NOT NULL DEFAULT 'standard_30d',
	"delivery_format" text NOT NULL DEFAULT 'pdf_bundle',
	"scope_description" text NOT NULL,
	"include_dicom" boolean NOT NULL DEFAULT false,
	"visit_ids_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"status" text NOT NULL DEFAULT 'requested',
	"requested_at" timestamp with time zone NOT NULL DEFAULT now(),
	"statutory_deadline_at" timestamp with time zone NOT NULL,
	"issued_at" timestamp with time zone,
	"issued_channel" text,
	"watermark_label" text,
	"copy_bundle_path" text,
	"copy_bundle_sha256" text,
	"copy_bundle_size_bytes" bigint,
	"verification_notes" text,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"issued_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_emk_copy_urgency" CHECK ("urgency" IN ('standard_30d', 'urgent_1bd')),
	CONSTRAINT "chk_emk_copy_status" CHECK ("status" IN ('requested', 'assembling', 'ready', 'issued', 'rejected'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_emk_copy_requests_org_created_id"
	ON "public"."medical_record_copy_requests" ("organization_id", "created_at", "id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_emk_copy_requests_org_deadline"
	ON "public"."medical_record_copy_requests" ("organization_id", "statutory_deadline_at");--> statement-breakpoint

-- 9. ALTER TABLE extensions on existing tables
ALTER TABLE "public"."portal_otp_codes"
	ADD COLUMN IF NOT EXISTS "target_entity_type" text,
	ADD COLUMN IF NOT EXISTS "target_entity_id" uuid,
	ADD COLUMN IF NOT EXISTS "outbox_message_id" uuid,
	ADD COLUMN IF NOT EXISTS "purpose" text,
	ADD COLUMN IF NOT EXISTS "verified_at" timestamp with time zone;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_portal_otp_codes_target"
	ON "public"."portal_otp_codes" ("organization_id", "target_entity_type", "target_entity_id");--> statement-breakpoint

ALTER TABLE "public"."generated_documents"
	ADD COLUMN IF NOT EXISTS "frozen_pdf_path" text,
	ADD COLUMN IF NOT EXISTS "frozen_pdf_sha256" text,
	ADD COLUMN IF NOT EXISTS "frozen_pdf_size_bytes" bigint,
	ADD COLUMN IF NOT EXISTS "stamped_pdf_path" text,
	ADD COLUMN IF NOT EXISTS "stamped_pdf_sha256" text,
	ADD COLUMN IF NOT EXISTS "legal_signature_class" text,
	ADD COLUMN IF NOT EXISTS "paper_scan_sha256" text,
	ADD COLUMN IF NOT EXISTS "paper_archive_ref" text;--> statement-breakpoint

ALTER TABLE "public"."document_signatures"
	ADD COLUMN IF NOT EXISTS "frozen_pdf_sha256" text,
	ADD COLUMN IF NOT EXISTS "pep_agreement_id" uuid,
	ADD COLUMN IF NOT EXISTS "sms_outbox_id" uuid,
	ADD COLUMN IF NOT EXISTS "sms_delivery_receipt_json" jsonb,
	ADD COLUMN IF NOT EXISTS "tsa_token_base64" text,
	ADD COLUMN IF NOT EXISTS "patient_cms_pkcs7" text,
	ADD COLUMN IF NOT EXISTS "esia_oid" text,
	ADD COLUMN IF NOT EXISTS "legal_signature_class" text,
	ADD COLUMN IF NOT EXISTS "verification_level" text,
	ADD COLUMN IF NOT EXISTS "signing_channel_origin" text,
	ADD COLUMN IF NOT EXISTS "audit_event_id" uuid;--> statement-breakpoint

ALTER TABLE "public"."visit_diary_revisions"
	ADD COLUMN IF NOT EXISTS "previous_version" integer,
	ADD COLUMN IF NOT EXISTS "previous_diary_hash" text,
	ADD COLUMN IF NOT EXISTS "new_diary_hash" text,
	ADD COLUMN IF NOT EXISTS "previous_crypto_signature_pkcs7" text,
	ADD COLUMN IF NOT EXISTS "previous_cert_serial" text,
	ADD COLUMN IF NOT EXISTS "previous_signed_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "prev_revision_chain_hash" text,
	ADD COLUMN IF NOT EXISTS "revision_chain_hash" text;--> statement-breakpoint

-- Warranty certificates: drop global unique certificate_number constraint, enforce tenant-scoped unique
ALTER TABLE "public"."warranty_certificates"
	DROP CONSTRAINT IF EXISTS "warranty_certificates_certificate_number_key";--> statement-breakpoint
DROP INDEX IF EXISTS "warranty_certificates_certificate_number_key";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_warranty_certificates_org_cert_num"
	ON "public"."warranty_certificates" ("organization_id", "certificate_number");--> statement-breakpoint

ALTER TABLE "public"."warranty_certificates"
	ADD COLUMN IF NOT EXISTS "base_warranty_months" integer NOT NULL DEFAULT 12,
	ADD COLUMN IF NOT EXISTS "extended_warranty_months" integer NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "extended_status" text NOT NULL DEFAULT 'active',
	ADD COLUMN IF NOT EXISTS "checkup_interval_months" integer NOT NULL DEFAULT 6,
	ADD COLUMN IF NOT EXISTS "is_prognostic_no_warranty" boolean NOT NULL DEFAULT false,
	ADD COLUMN IF NOT EXISTS "pep_signature_id" uuid;--> statement-breakpoint

ALTER TABLE "public"."patient_recalls"
	ADD COLUMN IF NOT EXISTS "warranty_certificate_id" uuid,
	ADD COLUMN IF NOT EXISTS "warranty_checkup_cycle_id" uuid;--> statement-breakpoint

ALTER TABLE "public"."patient_reclamations"
	ADD COLUMN IF NOT EXISTS "received_at" timestamp with time zone NOT NULL DEFAULT now(),
	ADD COLUMN IF NOT EXISTS "zozpp_deadline_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "vkk_scheduled_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "vkk_invitation_document_id" uuid,
	ADD COLUMN IF NOT EXISTS "vkk_invitation_sent_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "formal_response_document_id" uuid,
	ADD COLUMN IF NOT EXISTS "formal_response_sent_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "formal_response_decision" text,
	ADD COLUMN IF NOT EXISTS "refund_approved_kopecks" bigint NOT NULL DEFAULT 0;--> statement-breakpoint

-- 10. Public Route Index trigger for signing_packets (Zero-PII non-RLS public lookup)
CREATE OR REPLACE FUNCTION public.dente_sync_pri_signing_packets()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('signing_packet', OLD.public_token_hash, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index(
			'signing_packet',
			NEW.public_token_hash,
			NEW.organization_id,
			NEW.id,
			jsonb_build_object('status', NEW.status, 'channel', NEW.channel),
			NEW.expires_at
		);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_signing_packets" ON "signing_packets";--> statement-breakpoint
CREATE TRIGGER "trg_pri_signing_packets"
	AFTER INSERT OR UPDATE OR DELETE ON "signing_packets"
	FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_signing_packets();--> statement-breakpoint

-- 11. Mandatory Tenant Isolation (ENABLE + FORCE RLS + Regex-UUID + dente_rls_tester)
DO $$
DECLARE
	tbl text;
	l2l3_tables text[] := ARRAY[
		'pep_agreements',
		'signing_packets',
		'visit_legal_evidence_snapshots',
		'warranty_checkup_cycles',
		'warranty_claims',
		'judicial_dossier_exports',
		'orthodontic_handover_acts',
		'medical_record_copy_requests'
	];
BEGIN
	FOREACH tbl IN ARRAY l2l3_tables LOOP
		EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
		EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation" ON "public".%I', tbl);
		EXECUTE format(
			'CREATE POLICY "tenant_isolation" ON "public".%I USING (NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' AND organization_id = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid) WITH CHECK (NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' AND organization_id = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid)',
			tbl
		);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public".%I TO dente_rls_tester', tbl);
		END IF;
	END LOOP;
END $$;
