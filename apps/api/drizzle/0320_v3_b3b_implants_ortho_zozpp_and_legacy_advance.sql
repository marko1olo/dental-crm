-- Wave V3-B3B (DDL 0320):
-- 1. MINE-19: payments.legacy_advance_already_fiscalized (anti-double fiscalization for migrated tag-1215 advances)
-- 2. Inter-branch warranty remake clearing (warranty_remake_recharge + lab_revision_id + responsible_doctor_user_id)
-- 3. Digital Implant Passport (GS1 UDI DataMatrix, partial unique active serial, public_route_index QR, osseointegration checkpoints)
-- 4. Orthodontic treatment courses, milestones & ст. 32 ЗоЗПП termination ledger

ALTER TABLE "payments"
	ADD COLUMN IF NOT EXISTS "legacy_advance_already_fiscalized" boolean NOT NULL DEFAULT false;

--> statement-breakpoint

ALTER TABLE "inter_branch_clearing_entries"
	DROP CONSTRAINT IF EXISTS "inter_branch_clearing_entries_kind_check";

--> statement-breakpoint

ALTER TABLE "inter_branch_clearing_entries"
	ADD CONSTRAINT "inter_branch_clearing_entries_kind_check"
	CHECK ("kind" IN ('advance_transfer', 'central_supply_charge', 'royalty_accrual', 'warranty_remake_recharge'));

--> statement-breakpoint

ALTER TABLE "inter_branch_clearing_entries"
	ADD COLUMN IF NOT EXISTS "lab_revision_id" uuid REFERENCES "lab_order_revisions"("id") ON DELETE SET NULL;

--> statement-breakpoint

ALTER TABLE "inter_branch_clearing_entries"
	ADD COLUMN IF NOT EXISTS "responsible_doctor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_inter_branch_clearing_lab_rev"
	ON "inter_branch_clearing_entries" ("organization_id", "lab_revision_id");

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "patient_implant_passports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
	"visit_id" uuid REFERENCES "visits"("id") ON DELETE SET NULL,
	"installed_by_doctor_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"tooth_number" integer NOT NULL,
	"stock_item_id" uuid REFERENCES "inventory_items"("id") ON DELETE SET NULL,
	"stock_batch_id" uuid REFERENCES "stock_batches"("id") ON DELETE SET NULL,
	"raw_gs1_datamatrix" text,
	"gtin" text NOT NULL,
	"lot_number" text NOT NULL,
	"serial_number" text,
	"catalog_article" text,
	"expiry_date" text,
	"manufacturer_name" text,
	"system_name" text,
	"diameter_mm" numeric(5, 2),
	"length_mm" numeric(5, 2),
	"bone_density_type" text CHECK ("bone_density_type" IN ('D1', 'D2', 'D3', 'D4')),
	"sinus_lift_performed" boolean NOT NULL DEFAULT false,
	"primary_torque_ncm" numeric(5, 1),
	"primary_isq" numeric(5, 1),
	"secondary_isq" numeric(5, 1),
	"installed_at" timestamp with time zone NOT NULL DEFAULT now(),
	"expected_loading_date" text,
	"loaded_at" timestamp with time zone,
	"explanted_at" timestamp with time zone,
	"explantation_reason" text,
	"status" text NOT NULL DEFAULT 'osseointegrating' CHECK ("status" IN ('osseointegrating', 'ready_for_loading', 'loaded', 'explanted')),
	"passport_public_token_hash" text NOT NULL,
	"warranty_certificate_id" uuid REFERENCES "warranty_certificates"("id") ON DELETE SET NULL,
	"manufacturer_claim_json" jsonb,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_implant_passports_org_gtin_lot_serial"
	ON "patient_implant_passports" ("organization_id", "gtin", "lot_number", "serial_number")
	WHERE "serial_number" IS NOT NULL AND "status" <> 'explanted';

--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_patient_implant_passports_token_hash"
	ON "patient_implant_passports" ("passport_public_token_hash");

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_patient_implant_passports_org_patient"
	ON "patient_implant_passports" ("organization_id", "patient_id");

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_patient_implant_passports_org_visit"
	ON "patient_implant_passports" ("organization_id", "visit_id");

--> statement-breakpoint

ALTER TABLE "patient_implant_passports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_implant_passports" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON "patient_implant_passports";
CREATE POLICY tenant_isolation ON "patient_implant_passports"
	USING (
		current_setting('app.bypass_rls', true) = 'true'
		OR "organization_id"::text = current_setting('app.current_tenant', true)
	)
	WITH CHECK (
		current_setting('app.bypass_rls', true) = 'true'
		OR "organization_id"::text = current_setting('app.current_tenant', true)
	);

--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_patient_implant_passports()
	RETURNS trigger
	LANGUAGE plpgsql
	SECURITY DEFINER
	SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
	IF TG_OP = 'DELETE' THEN
		PERFORM public.dente_remove_public_route_index('implant_passport_qr', OLD.passport_public_token_hash, OLD.organization_id);
		RETURN OLD;
	END IF;

	IF TG_OP = 'UPDATE' AND (
		OLD.passport_public_token_hash IS DISTINCT FROM NEW.passport_public_token_hash
		OR OLD.organization_id IS DISTINCT FROM NEW.organization_id
	) THEN
		PERFORM public.dente_remove_public_route_index('implant_passport_qr', OLD.passport_public_token_hash, OLD.organization_id);
	END IF;

	PERFORM public.dente_upsert_public_route_index(
		'implant_passport_qr',
		NEW.passport_public_token_hash,
		NEW.organization_id,
		NEW.id,
		jsonb_build_object('toothNumber', NEW.tooth_number),
		NULL
	);

	RETURN NEW;
END;
$function$;

--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_sync_pri_patient_implant_passports ON "patient_implant_passports";
CREATE TRIGGER trg_sync_pri_patient_implant_passports
	AFTER INSERT OR UPDATE OR DELETE ON "patient_implant_passports"
	FOR EACH ROW
	EXECUTE FUNCTION public.dente_sync_pri_patient_implant_passports();

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "implant_osseointegration_checkpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"passport_id" uuid NOT NULL REFERENCES "patient_implant_passports"("id") ON DELETE CASCADE,
	"milestone_type" text NOT NULL CHECK ("milestone_type" IN ('suture_removal', 'control_xray_1m', 'isq_healing_abutment', 'prosthetic_handoff')),
	"due_date" text NOT NULL,
	"completed_at" timestamp with time zone,
	"isq_value" numeric(5, 1),
	"torque_ncm" numeric(5, 1),
	"clinical_notes" text,
	"status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'completed', 'skipped', 'failed')),
	"completed_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_implant_checkpoints_org_passport_milestone"
	ON "implant_osseointegration_checkpoints" ("organization_id", "passport_id", "milestone_type");

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_implant_checkpoints_org_passport"
	ON "implant_osseointegration_checkpoints" ("organization_id", "passport_id");

--> statement-breakpoint

ALTER TABLE "implant_osseointegration_checkpoints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "implant_osseointegration_checkpoints" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON "implant_osseointegration_checkpoints";
CREATE POLICY tenant_isolation ON "implant_osseointegration_checkpoints"
	USING (
		current_setting('app.bypass_rls', true) = 'true'
		OR "organization_id"::text = current_setting('app.current_tenant', true)
	)
	WITH CHECK (
		current_setting('app.bypass_rls', true) = 'true'
		OR "organization_id"::text = current_setting('app.current_tenant', true)
	);

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ortho_treatment_courses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
	"treatment_plan_id" uuid REFERENCES "treatment_plans"("id") ON DELETE SET NULL,
	"doctor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"course_type" text NOT NULL CHECK ("course_type" IN ('aligners', 'self_ligating_braces', 'metal_braces', 'ceramic_braces', 'retention_only')),
	"payment_model" text NOT NULL CHECK ("payment_model" IN ('lump_sum_advance', 'installment_monthly', 'milestone_based')),
	"total_course_price_kopecks" bigint NOT NULL CHECK ("total_course_price_kopecks" >= 0),
	"total_paid_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("total_paid_kopecks" >= 0),
	"recognized_revenue_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("recognized_revenue_kopecks" >= 0),
	"advance_balance_kopecks" bigint NOT NULL DEFAULT 0,
	"diagnostics_cost_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("diagnostics_cost_kopecks" >= 0),
	"manufactured_hardware_cost_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("manufactured_hardware_cost_kopecks" >= 0),
	"activation_unit_price_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("activation_unit_price_kopecks" >= 0),
	"retention_delivered_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("retention_delivered_kopecks" >= 0),
	"planned_steps_count" integer NOT NULL DEFAULT 1 CHECK ("planned_steps_count" >= 1),
	"completed_steps_count" integer NOT NULL DEFAULT 0 CHECK ("completed_steps_count" >= 0),
	"orthodontist_advance_paid_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("orthodontist_advance_paid_kopecks" >= 0),
	"orthodontist_earned_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("orthodontist_earned_kopecks" >= 0),
	"started_at" timestamp with time zone NOT NULL DEFAULT now(),
	"terminated_at" timestamp with time zone,
	"termination_reason" text,
	"termination_act_json" jsonb,
	"status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'retention', 'completed', 'terminated_zozpp')),
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ortho_courses_org_patient"
	ON "ortho_treatment_courses" ("organization_id", "patient_id");

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ortho_courses_org_status"
	ON "ortho_treatment_courses" ("organization_id", "status");

--> statement-breakpoint

ALTER TABLE "ortho_treatment_courses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ortho_treatment_courses" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON "ortho_treatment_courses";
CREATE POLICY tenant_isolation ON "ortho_treatment_courses"
	USING (
		current_setting('app.bypass_rls', true) = 'true'
		OR "organization_id"::text = current_setting('app.current_tenant', true)
	)
	WITH CHECK (
		current_setting('app.bypass_rls', true) = 'true'
		OR "organization_id"::text = current_setting('app.current_tenant', true)
	);

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ortho_course_milestones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"course_id" uuid NOT NULL REFERENCES "ortho_treatment_courses"("id") ON DELETE CASCADE,
	"milestone_no" integer NOT NULL CHECK ("milestone_no" >= 1),
	"title" text NOT NULL,
	"milestone_kind" text NOT NULL CHECK ("milestone_kind" IN ('diagnostics', 'hardware_fabrication', 'installation', 'activation', 'retention_delivery')),
	"milestone_price_kopecks" bigint NOT NULL CHECK ("milestone_price_kopecks" >= 0),
	"lab_order_id" uuid REFERENCES "lab_orders"("id") ON DELETE SET NULL,
	"visit_id" uuid REFERENCES "visits"("id") ON DELETE SET NULL,
	"due_date" text,
	"completed_at" timestamp with time zone,
	"fiscal_receipt_queue_id" uuid REFERENCES "fiscal_receipt_queue"("id") ON DELETE SET NULL,
	"status" text NOT NULL DEFAULT 'planned' CHECK ("status" IN ('planned', 'in_progress', 'completed', 'cancelled_unmanufactured')),
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_ortho_milestones_org_course_no"
	ON "ortho_course_milestones" ("organization_id", "course_id", "milestone_no");

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ortho_milestones_org_course"
	ON "ortho_course_milestones" ("organization_id", "course_id");

--> statement-breakpoint

ALTER TABLE "ortho_course_milestones" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ortho_course_milestones" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON "ortho_course_milestones";
CREATE POLICY tenant_isolation ON "ortho_course_milestones"
	USING (
		current_setting('app.bypass_rls', true) = 'true'
		OR "organization_id"::text = current_setting('app.current_tenant', true)
	)
	WITH CHECK (
		current_setting('app.bypass_rls', true) = 'true'
		OR "organization_id"::text = current_setting('app.current_tenant', true)
	);

--> statement-breakpoint

DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON
			"patient_implant_passports",
			"implant_osseointegration_checkpoints",
			"ortho_treatment_courses",
			"ortho_course_milestones"
		TO dente_rls_tester;
	END IF;
END
$$;
