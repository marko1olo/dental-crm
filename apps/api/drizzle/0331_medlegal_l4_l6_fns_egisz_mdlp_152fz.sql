-- ============================================================================
-- Migration 0331: Horizon L4 + L5 + L6 — FNS KND 1151156 / 1184043,
-- EGISZ Order 209n SLA & DSS, MDLP 10531/531/552, 152-FZ/420-FZ/RKN 179,
-- and VKK Order 785n
-- ============================================================================

-- 1. Tax Deduction Submissions (FNS KND 1151156 / XML 1184043 v5.01)
CREATE TABLE IF NOT EXISTS "public"."tax_deduction_submissions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"document_id" uuid REFERENCES "public"."generated_documents"("id") ON DELETE SET NULL,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"tax_year" integer NOT NULL,
	"certificate_number" text NOT NULL,
	"correction_number" integer NOT NULL DEFAULT 0,
	"payer_full_name" text NOT NULL,
	"payer_inn" text,
	"patient_kinship_code" text NOT NULL DEFAULT '1',
	"code1_kopecks" bigint NOT NULL DEFAULT 0,
	"code2_kopecks" bigint NOT NULL DEFAULT 0,
	"xml_encoding" text NOT NULL DEFAULT 'windows-1251',
	"xml_file_name" text,
	"xml_sha256" text,
	"mo_signature_pkcs7" text,
	"submission_channel" text NOT NULL DEFAULT 'paper_and_xml_zip',
	"submission_status" text NOT NULL DEFAULT 'draft',
	"fns_receipt_id" text,
	"fns_error_details" text,
	"supersedes_submission_id" uuid REFERENCES "public"."tax_deduction_submissions"("id") ON DELETE SET NULL,
	"refund_trigger_payment_id" uuid REFERENCES "public"."payments"("id") ON DELETE SET NULL,
	"calculation_basis_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"submitted_at" timestamp with time zone,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_tax_submissions_year" CHECK ("tax_year" BETWEEN 2020 AND 2100),
	CONSTRAINT "chk_tax_submissions_corr_num" CHECK ("correction_number" BETWEEN 0 AND 999),
	CONSTRAINT "chk_tax_submissions_code1_nonneg" CHECK ("code1_kopecks" >= 0),
	CONSTRAINT "chk_tax_submissions_code2_nonneg" CHECK ("code2_kopecks" >= 0),
	CONSTRAINT "chk_tax_submissions_xml_encoding" CHECK ("xml_encoding" IN ('windows-1251', 'UTF-8')),
	CONSTRAINT "chk_tax_submissions_channel" CHECK ("submission_channel" IN ('paper_and_xml_zip', 'tks_kontur', 'tks_saby', 'tks_astral', 'lk_ul_manual')),
	CONSTRAINT "chk_tax_submissions_status" CHECK ("submission_status" IN ('draft', 'validated', 'signed_ukep', 'exported_or_sent', 'fns_accepted', 'fns_rejected', 'correction_required_after_refund', 'superseded_by_correction', 'cancelled_999')),
	CONSTRAINT "uq_tax_submissions_org_year_cert_corr" UNIQUE ("organization_id", "tax_year", "certificate_number", "correction_number")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_tax_submissions_org_status"
	ON "public"."tax_deduction_submissions" ("organization_id", "tax_year", "submission_status", "created_at", "id");--> statement-breakpoint

-- 2. Tax Submission Payment Links (Hardware guard against double-claiming a payment in a tax year)
CREATE TABLE IF NOT EXISTS "public"."tax_submission_payment_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"submission_id" uuid NOT NULL REFERENCES "public"."tax_deduction_submissions"("id") ON DELETE CASCADE,
	"payment_id" uuid NOT NULL REFERENCES "public"."payments"("id") ON DELETE RESTRICT,
	"tax_year" integer NOT NULL,
	"financing_kind" text NOT NULL DEFAULT 'direct_cash_card_sbp',
	"allocated_code1_kopecks" bigint NOT NULL DEFAULT 0,
	"allocated_code2_kopecks" bigint NOT NULL DEFAULT 0,
	"is_active" boolean NOT NULL DEFAULT true,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_tax_payment_links_financing_kind" CHECK ("financing_kind" IN ('direct_cash_card_sbp', 'bank_pos_credit', 'bank_subsidized_installment', 'clinic_internal_installment')),
	CONSTRAINT "chk_tax_payment_links_code1_nonneg" CHECK ("allocated_code1_kopecks" >= 0),
	CONSTRAINT "chk_tax_payment_links_code2_nonneg" CHECK ("allocated_code2_kopecks" >= 0)
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_tax_payment_active_per_year"
	ON "public"."tax_submission_payment_links" ("organization_id", "payment_id", "tax_year")
	WHERE "is_active" = true;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_tax_payment_links_org_sub"
	ON "public"."tax_submission_payment_links" ("organization_id", "submission_id");--> statement-breakpoint

-- 3. 152-FZ PDN Compliance Profiles (IP / OOO + RKN registry tracker)
CREATE TABLE IF NOT EXISTS "public"."pdn_compliance_profiles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL UNIQUE REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"entity_legal_form" text NOT NULL DEFAULT 'ooo',
	"rkn_registered" boolean NOT NULL DEFAULT false,
	"rkn_registry_number" text,
	"rkn_notified_at" timestamp with time zone,
	"dpo_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"dpo_full_name" text,
	"lna_bundle_version" integer NOT NULL DEFAULT 1,
	"last_lna_generated_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_pdn_compliance_legal_form" CHECK ("entity_legal_form" IN ('ip_solo', 'ip_with_staff', 'ooo'))
);--> statement-breakpoint

-- 4. 420-FZ PDN Security Incidents (24h primary / 72h investigation deadlines)
CREATE TABLE IF NOT EXISTS "public"."pdn_security_incidents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"affected_patients_count" integer NOT NULL DEFAULT 0,
	"detected_at" timestamp with time zone NOT NULL DEFAULT now(),
	"primary_rkn_deadline_at" timestamp with time zone NOT NULL,
	"investigation_rkn_deadline_at" timestamp with time zone NOT NULL,
	"rkn_primary_notified_at" timestamp with time zone,
	"rkn_primary_ref_number" text,
	"rkn_final_notified_at" timestamp with time zone,
	"rkn_final_ref_number" text,
	"status" text NOT NULL DEFAULT 'open',
	"audit_excerpt_sha256" text,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_pdn_incidents_severity" CHECK ("severity" IN ('suspected', 'confirmed_non_special', 'confirmed_medical_special')),
	CONSTRAINT "chk_pdn_incidents_status" CHECK ("status" IN ('open', 'primary_sent', 'closed', 'false_positive'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_pdn_incidents_org_created_id"
	ON "public"."pdn_security_incidents" ("organization_id", "created_at", "id");--> statement-breakpoint

-- 5. RKN Order No. 179 PDN Destruction Acts (3-year mandatory retention guard)
CREATE TABLE IF NOT EXISTS "public"."pdn_destruction_acts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"act_number" text NOT NULL,
	"subject_patient_id" uuid REFERENCES "public"."patients"("id") ON DELETE SET NULL,
	"subject_display_masked" text NOT NULL,
	"legal_basis" text NOT NULL,
	"destroyed_categories_json" jsonb NOT NULL,
	"destruction_method" text NOT NULL,
	"audit_log_excerpt_json" jsonb NOT NULL,
	"audit_chain_verified" boolean NOT NULL DEFAULT false,
	"commission_members_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"destroyed_at" timestamp with time zone NOT NULL DEFAULT now(),
	"retain_until" timestamp with time zone NOT NULL,
	"document_id" uuid REFERENCES "public"."generated_documents"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_pdn_destruction_acts_org_num" UNIQUE ("organization_id", "act_number")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_pdn_destruction_acts_org_created_id"
	ON "public"."pdn_destruction_acts" ("organization_id", "created_at", "id");--> statement-breakpoint

-- Retention trigger: forbids DELETE or shortening/altering retain_until before 3-year RKN Order 179 window expires
CREATE OR REPLACE FUNCTION public.dente_guard_pdn_destruction_acts_retention()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF now() < OLD.retain_until
		AND EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.organization_id) THEN
		IF TG_OP = 'DELETE' THEN
			RAISE EXCEPTION 'Акт уничтожения ПДн % защищён сроком хранения Приказа РКН № 179 до %', OLD.act_number, OLD.retain_until
				USING ERRCODE = '42501';
		END IF;
		IF TG_OP = 'UPDATE' AND (NEW.retain_until IS DISTINCT FROM OLD.retain_until OR NEW.organization_id IS DISTINCT FROM OLD.organization_id) THEN
			RAISE EXCEPTION 'Запрещено сокращать или изменять срок хранения Акта уничтожения ПДн % по Приказу РКН № 179 до %', OLD.act_number, OLD.retain_until
				USING ERRCODE = '42501';
		END IF;
	END IF;
	IF TG_OP = 'DELETE' THEN
		RETURN OLD;
	END IF;
	RETURN NEW;
END;
$function$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pdn_destruction_acts_retain_guard" ON "public"."pdn_destruction_acts";--> statement-breakpoint
CREATE TRIGGER "trg_pdn_destruction_acts_retain_guard"
	BEFORE DELETE OR UPDATE ON "public"."pdn_destruction_acts"
	FOR EACH ROW EXECUTE FUNCTION public.dente_guard_pdn_destruction_acts_retention();--> statement-breakpoint

-- 6. VKK Quality Audits (Minzdrav Order 785n + DMS MEE linkage)
CREATE TABLE IF NOT EXISTS "public"."vkk_quality_audits" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"quarter_key" text NOT NULL,
	"audit_mode" text NOT NULL DEFAULT 'committee',
	"status" text NOT NULL DEFAULT 'draft',
	"sampled_visits_count" integer NOT NULL DEFAULT 0,
	"mean_evidence_score" numeric(5, 2) NOT NULL DEFAULT 0,
	"findings_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"dms_mee_summary_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"corrective_plan_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"protocol_document_id" uuid REFERENCES "public"."generated_documents"("id") ON DELETE SET NULL,
	"signed_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"signed_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_vkk_quality_audits_mode" CHECK ("audit_mode" IN ('solo_ip', 'committee')),
	CONSTRAINT "chk_vkk_quality_audits_status" CHECK ("status" IN ('draft', 'signed', 'archived')),
	CONSTRAINT "uq_vkk_quality_audits_org_quarter" UNIQUE ("organization_id", "quarter_key")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_vkk_quality_audits_org_created_id"
	ON "public"."vkk_quality_audits" ("organization_id", "created_at", "id");--> statement-breakpoint

-- 7. EGISZ & MDLP Outbox Extensions (Order 209n SLA, DSS, FLK, MDLP 10531/531/552)
ALTER TYPE "public"."egisz_outbox_status_enum" ADD VALUE IF NOT EXISTS 'skipped_patient_opt_out';--> statement-breakpoint

ALTER TABLE "public"."egisz_outbox"
	ADD COLUMN IF NOT EXISTS "remd_sla_deadline_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "signing_mode" text NOT NULL DEFAULT 'browser_cades',
	ADD COLUMN IF NOT EXISTS "flk_error_code" text,
	ADD COLUMN IF NOT EXISTS "flk_human_hint" text;--> statement-breakpoint

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint WHERE conname = 'chk_egisz_outbox_signing_mode'
	) THEN
		ALTER TABLE "public"."egisz_outbox"
			ADD CONSTRAINT "chk_egisz_outbox_signing_mode"
			CHECK ("signing_mode" IN ('browser_cades', 'server_cli_batch', 'cryptopro_dss_cloud'));
	END IF;
END $$;--> statement-breakpoint

ALTER TABLE "public"."mdlp_outbox"
	ADD COLUMN IF NOT EXISTS "mdlp_schema_code" text NOT NULL DEFAULT '10531',
	ADD COLUMN IF NOT EXISTS "registrar_device_id" uuid REFERENCES "public"."clinic_hardware_devices"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "offline_hold_reason" text;--> statement-breakpoint

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint WHERE conname = 'chk_mdlp_outbox_schema_code'
	) THEN
		ALTER TABLE "public"."mdlp_outbox"
			ADD CONSTRAINT "chk_mdlp_outbox_schema_code"
			CHECK ("mdlp_schema_code" IN ('10531', '531', '552'));
	END IF;
END $$;--> statement-breakpoint

-- 8. Mandatory Tenant Isolation (ENABLE + FORCE RLS + Regex-UUID + dente_rls_tester)
DO $$
DECLARE
	tbl text;
	l4l6_tables text[] := ARRAY[
		'tax_deduction_submissions',
		'tax_submission_payment_links',
		'pdn_compliance_profiles',
		'pdn_security_incidents',
		'pdn_destruction_acts',
		'vkk_quality_audits'
	];
BEGIN
	FOREACH tbl IN ARRAY l4l6_tables LOOP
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
