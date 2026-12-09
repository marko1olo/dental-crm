-- Wave V3-3D (DDL 0335): DICOM+STL Rigid Registration, All-on-4/6 Multi-Implant Plans,
-- Sinus/GBR Volumetric Assessments & DENTE-GUIDE-v1 Surgical Guide Lab Exports
-- Strictly PG18, BIGINT kopecks, valid FDI checks, ENABLE + FORCE ROW LEVEL SECURITY, GRANT to dente_rls_tester

CREATE TABLE IF NOT EXISTS "cbct_stl_registrations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"imaging_study_id" uuid NOT NULL REFERENCES "imaging_studies"("id") ON DELETE CASCADE,
	"patient_id" uuid REFERENCES "patients"("id") ON DELETE SET NULL,
	"jaw" text NOT NULL,
	"scan_format" text NOT NULL,
	"scan_sha256" text NOT NULL,
	"storage_key" text,
	"scrubbed_header" boolean DEFAULT true NOT NULL,
	"rigid_matrix_4x4" jsonb NOT NULL,
	"rms_error_mm" numeric(6, 3) NOT NULL,
	"p95_error_mm" numeric(6, 3) NOT NULL,
	"correspondence_ratio" numeric(5, 4) NOT NULL,
	"landmark_count" integer NOT NULL,
	"registration_mode" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "chk_csr_jaw" CHECK ("jaw" IN ('maxilla', 'mandible')),
	CONSTRAINT "chk_csr_scan_format" CHECK ("scan_format" IN ('stl', 'ply')),
	CONSTRAINT "chk_csr_registration_mode" CHECK ("registration_mode" IN ('three_point_kabsch_icp', 'dual_scan_fiducials', 'manual_kabsch')),
	CONSTRAINT "chk_csr_status" CHECK ("status" IN ('active', 'superseded', 'failed')),
	CONSTRAINT "chk_csr_metrics" CHECK (
		"rms_error_mm" >= 0
		AND "p95_error_mm" >= 0
		AND "correspondence_ratio" >= 0
		AND "correspondence_ratio" <= 1
		AND "landmark_count" >= 0
	)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_csr_org_study" ON "cbct_stl_registrations" ("organization_id", "imaging_study_id", "jaw", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_csr_org_patient" ON "cbct_stl_registrations" ("organization_id", "patient_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "cbct_stl_registrations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "cbct_stl_registrations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "cbct_stl_registrations";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cbct_stl_registrations"
	USING (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	)
	WITH CHECK (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cbct_multi_implant_plans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"imaging_study_id" uuid NOT NULL REFERENCES "imaging_studies"("id") ON DELETE CASCADE,
	"patient_id" uuid REFERENCES "patients"("id") ON DELETE SET NULL,
	"stl_registration_id" uuid REFERENCES "cbct_stl_registrations"("id") ON DELETE SET NULL,
	"protocol_type" text NOT NULL,
	"jaw" text NOT NULL,
	"ap_spread_mm" numeric(6, 2) NOT NULL,
	"cantilever_left_mm" numeric(6, 2) NOT NULL,
	"cantilever_right_mm" numeric(6, 2) NOT NULL,
	"max_cantilever_ratio" numeric(5, 3) NOT NULL,
	"insertion_path_unit_vec" jsonb NOT NULL,
	"max_divergence_deg" numeric(5, 2) NOT NULL,
	"passive_fit_status" text NOT NULL,
	"implants_json" jsonb NOT NULL,
	"biomechanics_audit_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"estimated_prosthetic_cost_kopecks" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "chk_cmip_protocol" CHECK ("protocol_type" IN ('single_implant', 'all_on_4', 'all_on_6', 'zygomatic', 'custom_bridge')),
	CONSTRAINT "chk_cmip_jaw" CHECK ("jaw" IN ('maxilla', 'mandible')),
	CONSTRAINT "chk_cmip_passive_fit" CHECK ("passive_fit_status" IN ('optimal', 'mua_correction_required', 'excessive_cantilever', 'collision_risk')),
	CONSTRAINT "chk_cmip_status" CHECK ("status" IN ('draft', 'approved', 'sent_to_lab', 'archived')),
	CONSTRAINT "chk_cmip_money_and_metrics" CHECK (
		"estimated_prosthetic_cost_kopecks" >= 0
		AND "ap_spread_mm" >= 0
		AND "cantilever_left_mm" >= 0
		AND "cantilever_right_mm" >= 0
		AND "max_cantilever_ratio" >= 0
		AND "max_divergence_deg" >= 0
	)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cmip_org_study" ON "cbct_multi_implant_plans" ("organization_id", "imaging_study_id", "jaw", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cmip_org_patient" ON "cbct_multi_implant_plans" ("organization_id", "patient_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "cbct_multi_implant_plans" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "cbct_multi_implant_plans" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "cbct_multi_implant_plans";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cbct_multi_implant_plans"
	USING (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	)
	WITH CHECK (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cbct_sinus_gbr_assessments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"imaging_study_id" uuid NOT NULL REFERENCES "imaging_studies"("id") ON DELETE CASCADE,
	"patient_id" uuid REFERENCES "patients"("id") ON DELETE SET NULL,
	"side" text NOT NULL,
	"target_tooth_fdi" integer,
	"procedure_type" text NOT NULL,
	"residual_bone_height_mm" numeric(6, 2) NOT NULL,
	"planned_lift_height_mm" numeric(6, 2) NOT NULL,
	"schneiderian_membrane_mm" numeric(5, 2),
	"membrane_status" text NOT NULL,
	"septa_detected" boolean DEFAULT false NOT NULL,
	"septa_count" integer DEFAULT 0 NOT NULL,
	"psa_artery_detected" boolean DEFAULT false NOT NULL,
	"psa_diameter_mm" numeric(4, 2),
	"psa_height_from_crest_mm" numeric(5, 2),
	"estimated_graft_volume_cm3" numeric(6, 3) NOT NULL,
	"recommended_material_volume_cm3" numeric(6, 3) NOT NULL,
	"assessment_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"advisory_disclaimer" text NOT NULL,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "chk_csga_side" CHECK ("side" IN ('right', 'left', 'anterior')),
	CONSTRAINT "chk_csga_tooth_fdi" CHECK (
		"target_tooth_fdi" IS NULL
		OR (
			"target_tooth_fdi" BETWEEN 11 AND 85
			AND ("target_tooth_fdi" % 10) BETWEEN 1 AND 8
			AND ("target_tooth_fdi" / 10) BETWEEN 1 AND 8
			AND (
				"target_tooth_fdi" <= 48
				OR ("target_tooth_fdi" % 10) <= 5
			)
		)
	),
	CONSTRAINT "chk_csga_procedure_type" CHECK ("procedure_type" IN ('lateral_sinus_lift', 'crestal_sinus_lift', 'horizontal_gbr', 'vertical_gbr')),
	CONSTRAINT "chk_csga_membrane_status" CHECK ("membrane_status" IN ('normal', 'mild_thickening', 'moderate_thickening', 'pathology_consult')),
	CONSTRAINT "chk_csga_metrics" CHECK (
		"residual_bone_height_mm" >= 0
		AND "planned_lift_height_mm" >= 0
		AND ("schneiderian_membrane_mm" IS NULL OR "schneiderian_membrane_mm" >= 0)
		AND "septa_count" >= 0
		AND ("psa_diameter_mm" IS NULL OR "psa_diameter_mm" >= 0)
		AND ("psa_height_from_crest_mm" IS NULL OR "psa_height_from_crest_mm" >= 0)
		AND "estimated_graft_volume_cm3" >= 0
		AND "recommended_material_volume_cm3" >= 0
	)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_csga_org_study" ON "cbct_sinus_gbr_assessments" ("organization_id", "imaging_study_id", "side", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_csga_org_patient" ON "cbct_sinus_gbr_assessments" ("organization_id", "patient_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "cbct_sinus_gbr_assessments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "cbct_sinus_gbr_assessments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "cbct_sinus_gbr_assessments";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cbct_sinus_gbr_assessments"
	USING (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	)
	WITH CHECK (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cbct_surgical_guide_exports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"imaging_study_id" uuid NOT NULL REFERENCES "imaging_studies"("id") ON DELETE CASCADE,
	"patient_id" uuid REFERENCES "patients"("id") ON DELETE SET NULL,
	"multi_implant_plan_id" uuid REFERENCES "cbct_multi_implant_plans"("id") ON DELETE SET NULL,
	"stl_registration_id" uuid REFERENCES "cbct_stl_registrations"("id") ON DELETE SET NULL,
	"lab_partner_id" uuid REFERENCES "dental_lab_partners"("id") ON DELETE SET NULL,
	"lab_order_id" uuid REFERENCES "lab_orders"("id") ON DELETE SET NULL,
	"implant_passport_id" uuid REFERENCES "patient_implant_passports"("id") ON DELETE SET NULL,
	"tooth_fdi_list" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"bundle_format" text DEFAULT 'DENTE-GUIDE-v1' NOT NULL,
	"sleeve_system" text NOT NULL,
	"min_sleeve_clearance_mm" numeric(5, 2) NOT NULL,
	"manifest_json" jsonb NOT NULL,
	"bundle_sha256" text NOT NULL,
	"scrubbed_pii_verified" boolean DEFAULT true NOT NULL,
	"guide_fee_kopecks" bigint DEFAULT 0 NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text DEFAULT 'exported' NOT NULL,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "uq_csge_org_idemp" UNIQUE ("organization_id", "idempotency_key"),
	CONSTRAINT "chk_csge_tooth_fdi_list" CHECK (
		array_length("tooth_fdi_list", 1) IS NULL
		OR ("tooth_fdi_list" <@ ARRAY[11,12,13,14,15,16,17,18,21,22,23,24,25,26,27,28,31,32,33,34,35,36,37,38,41,42,43,44,45,46,47,48,51,52,53,54,55,61,62,63,64,65,71,72,73,74,75,81,82,83,84,85]::integer[])
	),
	CONSTRAINT "chk_csge_bundle_format" CHECK ("bundle_format" = 'DENTE-GUIDE-v1'),
	CONSTRAINT "chk_csge_status" CHECK ("status" IN ('exported', 'sent_to_lab', 'printed', 'cancelled')),
	CONSTRAINT "chk_csge_money_and_clearance" CHECK ("guide_fee_kopecks" >= 0 AND "min_sleeve_clearance_mm" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_csge_org_study" ON "cbct_surgical_guide_exports" ("organization_id", "imaging_study_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_csge_org_lab_order" ON "cbct_surgical_guide_exports" ("organization_id", "lab_order_id");
--> statement-breakpoint
ALTER TABLE "cbct_surgical_guide_exports" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "cbct_surgical_guide_exports" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "cbct_surgical_guide_exports";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cbct_surgical_guide_exports"
	USING (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	)
	WITH CHECK (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	);
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "cbct_stl_registrations" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "cbct_multi_implant_plans" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "cbct_sinus_gbr_assessments" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "cbct_surgical_guide_exports" TO "dente_rls_tester";
	END IF;
END $$;
