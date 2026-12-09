-- Wave V3-A1..A4 (DDL 0340): Aesthetic DSD 2.0, Ceph Collage Critic, Voice Perio 2.0,
-- Ortho Cockpit 2.0 + Home Aligner/Bracket Check-ins + 152.1 GK RF Timelapse, Gnathology/TMJ

CREATE OR REPLACE FUNCTION "dente_is_valid_fdi_array"(arr text[]) RETURNS boolean
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
	SELECT COALESCE(
		bool_and(elem ~ '^(1[1-8]|2[1-8]|3[1-8]|4[1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])$'),
		true
	)
	FROM unnest(arr) AS elem;
$$;--> statement-breakpoint

-- 1. Extend document_signatures with revoked_at for st. 152.1 GK RF revocation enforcement
ALTER TABLE "document_signatures"
	ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone;--> statement-breakpoint

-- 2. Extend radiology_ai_findings critic_modality constraint with 'ceph_lateral_v1'
ALTER TABLE "radiology_ai_findings"
	DROP CONSTRAINT IF EXISTS "radiology_ai_findings_critic_modality_check";--> statement-breakpoint

ALTER TABLE "radiology_ai_findings"
	ADD CONSTRAINT "radiology_ai_findings_critic_modality_check"
	CHECK (
		"critic_modality" IS NULL
		OR "critic_modality" IN ('radiograph_2d', 'cbct_implant', 'cbct_endo', 'cbct_sinus_gbr', 'ceph_lateral_v1')
	);--> statement-breakpoint

-- 3. Extend periodontogram_snapshots for Voice Tier 0 + Healing Chart + 3-mo SPT Recall
ALTER TABLE "periodontogram_snapshots"
	ADD COLUMN IF NOT EXISTS "capture_mode" text NOT NULL DEFAULT 'manual',
	ADD COLUMN IF NOT EXISTS "voice_audit_transcript" text,
	ADD COLUMN IF NOT EXISTS "bop_percent" numeric(5, 2) NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "plaque_index_percent" numeric(5, 2) NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "pi_score" numeric(5, 2),
	ADD COLUMN IF NOT EXISTS "pocket_gte5_count" integer NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "recession_gte3_count" integer NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "mobility_count" integer NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "recall_recommended_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "recall_sequence_id" uuid REFERENCES "autopilot_sequences"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "showcase_published" boolean NOT NULL DEFAULT false;--> statement-breakpoint

ALTER TABLE "periodontogram_snapshots"
	DROP CONSTRAINT IF EXISTS "chk_periodontogram_snapshots_capture_mode";--> statement-breakpoint

ALTER TABLE "periodontogram_snapshots"
	ADD CONSTRAINT "chk_periodontogram_snapshots_capture_mode"
	CHECK ("capture_mode" IN ('manual', 'voice_stream', 'mixed'));--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_perio_snapshots_healing_timeline"
	ON "periodontogram_snapshots" ("organization_id", "patient_id", "recorded_at" DESC);--> statement-breakpoint

-- 4. DSD 2.0 Aesthetic Designs (Image-Space [0..1] calibration, VITA shade, Lab & Plan export)
CREATE TABLE IF NOT EXISTS "dsd_aesthetic_designs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
	"visit_id" uuid REFERENCES "visits"("id") ON DELETE SET NULL,
	"source_photo_protocol_id" uuid REFERENCES "patient_photo_protocols"("id") ON DELETE SET NULL,
	"source_photo_slot" text NOT NULL DEFAULT 'smile_front',
	"title" text NOT NULL DEFAULT 'Дизайн улыбки',
	"calibration_scale_mm_per_px" numeric(10, 6) NOT NULL,
	"interpupillary_axis_deg" numeric(6, 3) NOT NULL DEFAULT 0,
	"incisal_edge_curve_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"tooth_proportion_template" text NOT NULL DEFAULT 'natural',
	"target_vita_shade" text NOT NULL DEFAULT 'BL2',
	"enamel_translucency" text NOT NULL DEFAULT 'HT',
	"inner_lip_shadow_opacity" numeric(4, 3) NOT NULL DEFAULT 0.250,
	"preview_render_storage_key" text,
	"comparison_mode" text NOT NULL DEFAULT 'split',
	"exported_lab_order_id" uuid REFERENCES "lab_orders"("id") ON DELETE SET NULL,
	"exported_treatment_plan_id" uuid REFERENCES "treatment_plans"("id") ON DELETE SET NULL,
	"estimated_total_kopecks" bigint NOT NULL DEFAULT 0,
	"showcase_published" boolean NOT NULL DEFAULT false,
	"created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_dsd_proportion_template" CHECK ("tooth_proportion_template" IN ('natural', 'hollywood', 'soft_oval', 'dominant_rect')),
	CONSTRAINT "chk_dsd_target_vita_shade" CHECK ("target_vita_shade" IN ('BL1', 'BL2', 'BL3', 'BL4', 'A1', 'A2', 'B1', 'B2')),
	CONSTRAINT "chk_dsd_enamel_translucency" CHECK ("enamel_translucency" IN ('HT', 'LT', 'MO', 'HO')),
	CONSTRAINT "chk_dsd_comparison_mode" CHECK ("comparison_mode" IN ('split', 'side_by_side', 'overlay')),
	CONSTRAINT "chk_dsd_estimated_total_kopecks" CHECK ("estimated_total_kopecks" >= 0),
	CONSTRAINT "chk_dsd_calibration_positive" CHECK ("calibration_scale_mm_per_px" > 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dsd_aesthetic_designs_org_patient"
	ON "dsd_aesthetic_designs" ("organization_id", "patient_id", "created_at" DESC);--> statement-breakpoint

ALTER TABLE "dsd_aesthetic_designs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dsd_aesthetic_designs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "dsd_aesthetic_designs_tenant_isolation" ON "dsd_aesthetic_designs";--> statement-breakpoint
CREATE POLICY "dsd_aesthetic_designs_tenant_isolation" ON "dsd_aesthetic_designs"
	USING (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	)
	WITH CHECK (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	);--> statement-breakpoint

-- 5. Cephalometric Analyses + Advisory Collage Critic (MINE-10)
CREATE TABLE IF NOT EXISTS "ceph_analyses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
	"visit_id" uuid REFERENCES "visits"("id") ON DELETE SET NULL,
	"study_id" uuid REFERENCES "imaging_studies"("id") ON DELETE SET NULL,
	"method" text NOT NULL DEFAULT 'steiner',
	"stage" text NOT NULL DEFAULT 'diagnostic',
	"ruler_mm_per_px" numeric(10, 6),
	"landmarks_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"measurements_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"superposition_baseline_id" uuid,
	"ai_critic_finding_id" uuid REFERENCES "radiology_ai_findings"("id") ON DELETE SET NULL,
	"advisory_notes_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"doctor_verified_at" timestamp with time zone,
	"doctor_verified_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"notes" text,
	"created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_ceph_analyses_method" CHECK ("method" IN ('steiner', 'ricketts', 'bjork', 'mcnamara')),
	CONSTRAINT "chk_ceph_analyses_stage" CHECK ("stage" IN ('diagnostic', 'mid_treatment', 'retention', 'post_treatment')),
	CONSTRAINT "chk_ceph_analyses_ruler_positive" CHECK ("ruler_mm_per_px" IS NULL OR "ruler_mm_per_px" > 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ceph_analyses_org_patient"
	ON "ceph_analyses" ("organization_id", "patient_id", "created_at" DESC);--> statement-breakpoint

ALTER TABLE "ceph_analyses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ceph_analyses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "ceph_analyses_tenant_isolation" ON "ceph_analyses";--> statement-breakpoint
CREATE POLICY "ceph_analyses_tenant_isolation" ON "ceph_analyses"
	USING (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	)
	WITH CHECK (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	);--> statement-breakpoint

-- 6. Orthodontic Activation Logs (Brackets, IPR, TAD, Elastics, Retention, Milestone Fee)
CREATE TABLE IF NOT EXISTS "ortho_activation_logs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
	"course_id" uuid REFERENCES "ortho_treatment_courses"("id") ON DELETE CASCADE,
	"visit_id" uuid REFERENCES "visits"("id") ON DELETE SET NULL,
	"performed_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"arch" text NOT NULL DEFAULT 'both',
	"activation_date" timestamp with time zone NOT NULL DEFAULT now(),
	"upper_wire_spec" text,
	"lower_wire_spec" text,
	"aligner_step_number" integer,
	"elastics_config" text,
	"ipr_performed_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"ipr_total_mm" numeric(6, 2) NOT NULL DEFAULT 0,
	"ipr_soft_warning" boolean NOT NULL DEFAULT false,
	"attachments_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"tad_positions_fdi" text[] NOT NULL DEFAULT '{}'::text[],
	"retention_plan" text,
	"milestone_fee_kopecks" bigint NOT NULL DEFAULT 0,
	"consumables_written_off" boolean NOT NULL DEFAULT false,
	"next_activation_due_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_ortho_activation_arch" CHECK ("arch" IN ('upper', 'lower', 'both')),
	CONSTRAINT "chk_ortho_activation_aligner_step" CHECK ("aligner_step_number" IS NULL OR "aligner_step_number" >= 0),
	CONSTRAINT "chk_ortho_activation_ipr_total" CHECK ("ipr_total_mm" >= 0),
	CONSTRAINT "chk_ortho_activation_milestone_fee" CHECK ("milestone_fee_kopecks" >= 0),
	CONSTRAINT "chk_ortho_activation_tad_fdi" CHECK ("dente_is_valid_fdi_array"("tad_positions_fdi"))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ortho_activation_logs_org_patient"
	ON "ortho_activation_logs" ("organization_id", "patient_id", "activation_date" DESC);--> statement-breakpoint

ALTER TABLE "ortho_activation_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ortho_activation_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "ortho_activation_logs_tenant_isolation" ON "ortho_activation_logs";--> statement-breakpoint
CREATE POLICY "ortho_activation_logs_tenant_isolation" ON "ortho_activation_logs"
	USING (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	)
	WITH CHECK (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	);--> statement-breakpoint

-- 7. Patient Aligner/Bracket Home Check-ins (Creates 0339 base if missing + adds 0340 extensions)
CREATE TABLE IF NOT EXISTS "patient_aligner_home_checkins" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
	"ortho_course_id" uuid REFERENCES "ortho_treatment_courses"("id") ON DELETE SET NULL,
	"aligner_step" integer NOT NULL DEFAULT 1,
	"device_type" text NOT NULL DEFAULT 'aligners',
	"photo_front_key" text,
	"photo_left_key" text,
	"photo_right_key" text,
	"angle_front_storage_key" text,
	"angle_left_storage_key" text,
	"angle_right_storage_key" text,
	"dhash_front" text,
	"dhash_left" text,
	"dhash_right" text,
	"blur_variance_front" numeric(10, 2),
	"blur_variance_left" numeric(10, 2),
	"blur_variance_right" numeric(10, 2),
	"patient_pain_score" integer,
	"fit_status" text NOT NULL DEFAULT 'pending_review',
	"tracking_status" text NOT NULL DEFAULT 'pending_review',
	"doctor_verdict" text,
	"doctor_feedback" text,
	"doctor_comment" text,
	"annotations_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"reviewed_at" timestamp with time zone,
	"verdict_decided_at" timestamp with time zone,
	"verdict_decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"next_stage_unlocked" boolean NOT NULL DEFAULT false,
	"push_outbox_id" uuid,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

ALTER TABLE "patient_aligner_home_checkins"
	ADD COLUMN IF NOT EXISTS "ortho_course_id" uuid REFERENCES "ortho_treatment_courses"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "device_type" text NOT NULL DEFAULT 'aligners',
	ADD COLUMN IF NOT EXISTS "photo_front_key" text,
	ADD COLUMN IF NOT EXISTS "photo_left_key" text,
	ADD COLUMN IF NOT EXISTS "photo_right_key" text,
	ADD COLUMN IF NOT EXISTS "angle_front_storage_key" text,
	ADD COLUMN IF NOT EXISTS "angle_left_storage_key" text,
	ADD COLUMN IF NOT EXISTS "angle_right_storage_key" text,
	ADD COLUMN IF NOT EXISTS "dhash_front" text,
	ADD COLUMN IF NOT EXISTS "dhash_left" text,
	ADD COLUMN IF NOT EXISTS "dhash_right" text,
	ADD COLUMN IF NOT EXISTS "blur_variance_front" numeric(10, 2),
	ADD COLUMN IF NOT EXISTS "blur_variance_left" numeric(10, 2),
	ADD COLUMN IF NOT EXISTS "blur_variance_right" numeric(10, 2),
	ADD COLUMN IF NOT EXISTS "patient_pain_score" integer,
	ADD COLUMN IF NOT EXISTS "fit_status" text NOT NULL DEFAULT 'pending_review',
	ADD COLUMN IF NOT EXISTS "tracking_status" text NOT NULL DEFAULT 'pending_review',
	ADD COLUMN IF NOT EXISTS "doctor_verdict" text,
	ADD COLUMN IF NOT EXISTS "doctor_feedback" text,
	ADD COLUMN IF NOT EXISTS "doctor_comment" text,
	ADD COLUMN IF NOT EXISTS "annotations_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	ADD COLUMN IF NOT EXISTS "reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "reviewed_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "verdict_decided_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "verdict_decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "next_stage_unlocked" boolean NOT NULL DEFAULT false,
	ADD COLUMN IF NOT EXISTS "push_outbox_id" uuid,
	ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone NOT NULL DEFAULT now();--> statement-breakpoint

ALTER TABLE "patient_aligner_home_checkins"
	DROP CONSTRAINT IF EXISTS "chk_aligner_home_checkins_device_type",
	DROP CONSTRAINT IF EXISTS "chk_aligner_home_checkins_tracking_status",
	DROP CONSTRAINT IF EXISTS "chk_aligner_home_checkins_verdict";--> statement-breakpoint

ALTER TABLE "patient_aligner_home_checkins"
	ADD CONSTRAINT "chk_aligner_home_checkins_device_type"
	CHECK ("device_type" IN ('aligners', 'brackets')),
	ADD CONSTRAINT "chk_aligner_home_checkins_tracking_status"
	CHECK ("tracking_status" IN ('pending_review', 'approved_next_stage', 'hold_wear_extra_days', 'urgent_visit_required', 'retake_photo')),
	ADD CONSTRAINT "chk_aligner_home_checkins_verdict"
	CHECK ("doctor_verdict" IS NULL OR "doctor_verdict" IN ('approved_next_stage', 'hold_wear_extra_days', 'urgent_visit_required', 'retake_photo'));--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_aligner_home_checkins_inbox"
	ON "patient_aligner_home_checkins" ("organization_id", "tracking_status", "created_at" DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_aligner_home_checkins_patient"
	ON "patient_aligner_home_checkins" ("organization_id", "patient_id", "created_at" DESC);--> statement-breakpoint

ALTER TABLE "patient_aligner_home_checkins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "patient_aligner_home_checkins" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "patient_aligner_home_checkins_tenant_isolation" ON "patient_aligner_home_checkins";--> statement-breakpoint
CREATE POLICY "patient_aligner_home_checkins_tenant_isolation" ON "patient_aligner_home_checkins"
	USING (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	)
	WITH CHECK (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	);--> statement-breakpoint

-- 8. Orthodontic Photo Timelapse Exports with strict st. 152.1 GK RF consent + non-revocation enforcement
CREATE TABLE IF NOT EXISTS "ortho_timelapse_exports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
	"course_id" uuid REFERENCES "ortho_treatment_courses"("id") ON DELETE SET NULL,
	"audience_scope" text NOT NULL DEFAULT 'patient_private',
	"consent_signature_id" uuid REFERENCES "document_signatures"("id") ON DELETE RESTRICT,
	"consent_revoked_at" timestamp with time zone,
	"eye_blur_applied" boolean NOT NULL DEFAULT true,
	"crop_preset" text NOT NULL DEFAULT 'intraoral_occlusal',
	"frame_ids_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"export_format" text NOT NULL DEFAULT 'mp4',
	"storage_key" text,
	"created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_timelapse_audience_scope" CHECK ("audience_scope" IN ('patient_private', 'clinic_portfolio_public')),
	CONSTRAINT "chk_timelapse_crop_preset" CHECK ("crop_preset" IN ('intraoral_occlusal', 'smile_macro', 'full_face_blurred')),
	CONSTRAINT "chk_timelapse_export_format" CHECK ("export_format" IN ('mp4', 'gif', 'collage_png')),
	CONSTRAINT "chk_timelapse_portfolio_requires_152_1_consent"
		CHECK ("audience_scope" <> 'clinic_portfolio_public' OR ("consent_signature_id" IS NOT NULL AND "consent_revoked_at" IS NULL))
);--> statement-breakpoint

CREATE OR REPLACE FUNCTION "enforce_ortho_timelapse_152_1_consent"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	v_revoked_at timestamp with time zone;
	v_found boolean := false;
BEGIN
	IF NEW."audience_scope" = 'clinic_portfolio_public' THEN
		IF NEW."consent_signature_id" IS NULL OR NEW."consent_revoked_at" IS NOT NULL THEN
			RAISE EXCEPTION 'CONSENT_152_1_GK_RF_REQUIRED_OR_REVOKED'
				USING ERRCODE = '23514';
		END IF;
		SELECT true, ds."revoked_at"
		INTO v_found, v_revoked_at
		FROM "document_signatures" ds
		WHERE ds."id" = NEW."consent_signature_id"
			AND ds."organization_id" = NEW."organization_id"
			AND (ds."patient_id" IS NULL OR ds."patient_id" = NEW."patient_id");
		IF NOT COALESCE(v_found, false) OR v_revoked_at IS NOT NULL THEN
			RAISE EXCEPTION 'CONSENT_152_1_GK_RF_REQUIRED_OR_REVOKED'
				USING ERRCODE = '23514';
		END IF;
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_enforce_ortho_timelapse_152_1_consent" ON "ortho_timelapse_exports";--> statement-breakpoint
CREATE TRIGGER "trg_enforce_ortho_timelapse_152_1_consent"
	BEFORE INSERT OR UPDATE ON "ortho_timelapse_exports"
	FOR EACH ROW
	EXECUTE FUNCTION "enforce_ortho_timelapse_152_1_consent"();--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ortho_timelapse_exports_org_patient"
	ON "ortho_timelapse_exports" ("organization_id", "patient_id", "created_at" DESC);--> statement-breakpoint

ALTER TABLE "ortho_timelapse_exports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ortho_timelapse_exports" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "ortho_timelapse_exports_tenant_isolation" ON "ortho_timelapse_exports";--> statement-breakpoint
CREATE POLICY "ortho_timelapse_exports_tenant_isolation" ON "ortho_timelapse_exports"
	USING (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	)
	WITH CHECK (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	);--> statement-breakpoint

-- 9. Gnathology & TMJ Assessments (8n isolated from solo_doctor & non-specialist therapists)
CREATE TABLE IF NOT EXISTS "gnatho_tmj_assessments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
	"visit_id" uuid REFERENCES "visits"("id") ON DELETE SET NULL,
	"recorded_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"vas_pain_score" integer NOT NULL DEFAULT 0,
	"max_opening_mm" numeric(5, 2),
	"opening_trajectory" text NOT NULL DEFAULT 'straight',
	"tmj_noises_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"muscle_palpation_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"occlusiogram_contacts_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"centric_relation_note" text,
	"splint_type" text,
	"splint_lab_order_id" uuid REFERENCES "lab_orders"("id") ON DELETE SET NULL,
	"prosthetic_plan_id" uuid REFERENCES "treatment_plans"("id") ON DELETE SET NULL,
	"splint_fee_kopecks" bigint NOT NULL DEFAULT 0,
	"notes" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_gnatho_vas_range" CHECK ("vas_pain_score" >= 0 AND "vas_pain_score" <= 10),
	CONSTRAINT "chk_gnatho_max_opening" CHECK ("max_opening_mm" IS NULL OR ("max_opening_mm" >= 0 AND "max_opening_mm" <= 90)),
	CONSTRAINT "chk_gnatho_opening_trajectory" CHECK ("opening_trajectory" IN ('straight', 'deviation_left', 'deviation_right', 'deflection_left', 'deflection_right', 's_curve')),
	CONSTRAINT "chk_gnatho_splint_type" CHECK ("splint_type" IS NULL OR "splint_type" IN ('michigan', 'repositioning', 'deprogrammer', 'night_guard')),
	CONSTRAINT "chk_gnatho_splint_fee_kopecks" CHECK ("splint_fee_kopecks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_gnatho_tmj_assessments_org_patient"
	ON "gnatho_tmj_assessments" ("organization_id", "patient_id", "created_at" DESC);--> statement-breakpoint

ALTER TABLE "gnatho_tmj_assessments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "gnatho_tmj_assessments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "gnatho_tmj_assessments_tenant_isolation" ON "gnatho_tmj_assessments";--> statement-breakpoint
CREATE POLICY "gnatho_tmj_assessments_tenant_isolation" ON "gnatho_tmj_assessments"
	USING (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	)
	WITH CHECK (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	);--> statement-breakpoint

-- 10. Non-superuser RLS grants for dente_rls_tester (idempotent)
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON
			"dsd_aesthetic_designs",
			"ceph_analyses",
			"ortho_activation_logs",
			"patient_aligner_home_checkins",
			"ortho_timelapse_exports",
			"gnatho_tmj_assessments"
		TO "dente_rls_tester";
	END IF;
END
$$;
