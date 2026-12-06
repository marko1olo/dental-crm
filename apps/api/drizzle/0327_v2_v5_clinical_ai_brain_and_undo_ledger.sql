-- Horizon V2-V5: Clinical AI Brain, Implant/Endo/Sinus Critic, Doctor Style, Feedback Loop, Action Undo Ledger, Ambient Evidence
-- Slot: 0327 (PG18, ENABLE + FORCE ROW LEVEL SECURITY, idempotent)

ALTER TABLE "ai_usage_ledger"
	ADD COLUMN IF NOT EXISTS "cached_prompt_tokens" integer NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "latency_ms" integer NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "routing_tier" text NOT NULL DEFAULT 'chairside_fast',
	ADD COLUMN IF NOT EXISTS "cost_bucket" text NOT NULL DEFAULT 'clinical_copilot',
	ADD COLUMN IF NOT EXISTS "is_local" boolean NOT NULL DEFAULT false,
	ADD COLUMN IF NOT EXISTS "visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL;
--> statement-breakpoint

ALTER TABLE "ai_usage_ledger"
	DROP CONSTRAINT IF EXISTS "ai_usage_ledger_cost_bucket_check";
--> statement-breakpoint

ALTER TABLE "ai_usage_ledger"
	ADD CONSTRAINT "ai_usage_ledger_cost_bucket_check"
	CHECK ("cost_bucket" IN (
		'clinical_copilot',
		'ambient_scribe',
		'vision_critic',
		'voice_stt',
		'chairside_clinical',
		'configurator_manual',
		'scheduled_automation',
		'vision_implant_critic'
	));
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ai_usage_ledger_org_visit"
	ON "ai_usage_ledger" ("organization_id", "visit_id")
	WHERE "visit_id" IS NOT NULL;
--> statement-breakpoint

ALTER TABLE "radiology_ai_findings"
	ADD COLUMN IF NOT EXISTS "source" text NOT NULL DEFAULT 'vlm_cloud',
	ADD COLUMN IF NOT EXISTS "critic_modality" text,
	ADD COLUMN IF NOT EXISTS "model_version" text,
	ADD COLUMN IF NOT EXISTS "model_sha256" text;
--> statement-breakpoint

ALTER TABLE "radiology_ai_findings"
	DROP CONSTRAINT IF EXISTS "radiology_ai_findings_source_check";
--> statement-breakpoint

ALTER TABLE "radiology_ai_findings"
	ADD CONSTRAINT "radiology_ai_findings_source_check"
	CHECK ("source" IN ('local_onnx', 'vlm_cloud', 'vlm_local_ollama', 'cbct_implant_critic'));
--> statement-breakpoint

ALTER TABLE "radiology_ai_findings"
	DROP CONSTRAINT IF EXISTS "radiology_ai_findings_critic_modality_check";
--> statement-breakpoint

ALTER TABLE "radiology_ai_findings"
	ADD CONSTRAINT "radiology_ai_findings_critic_modality_check"
	CHECK ("critic_modality" IS NULL OR "critic_modality" IN (
		'radiograph_2d',
		'cbct_implant',
		'cbct_endo',
		'cbct_sinus_gbr'
	));
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."doctor_clinical_style_profiles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"doctor_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
	"preferred_anesthesia_code" text,
	"preferred_composite_brand" text,
	"preferred_implant_system" text,
	"diary_tone" text NOT NULL DEFAULT 'concise_clinical',
	"diary_brevity" text NOT NULL DEFAULT 'standard',
	"default_materials_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"top_combo_triples_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"preferred_templates_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"learned_summary_text" text NOT NULL DEFAULT '',
	"style_prompt_hint" text NOT NULL DEFAULT '',
	"sample_visits_count" integer NOT NULL DEFAULT 0,
	"is_frozen_by_doctor" boolean NOT NULL DEFAULT false,
	"last_recomputed_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "doctor_clinical_style_profiles_org_doctor_uq" UNIQUE ("organization_id", "doctor_id"),
	CONSTRAINT "doctor_clinical_style_profiles_tone_check" CHECK ("diary_tone" IN ('concise_clinical', 'detailed_academic', 'patient_friendly')),
	CONSTRAINT "doctor_clinical_style_profiles_brevity_check" CHECK ("diary_brevity" IN ('terse', 'standard', 'extended'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_doctor_clinical_style_profiles_org_doctor"
	ON "public"."doctor_clinical_style_profiles" ("organization_id", "doctor_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."radiology_ai_feedback" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"imaging_study_id" uuid NOT NULL REFERENCES "public"."imaging_studies"("id") ON DELETE CASCADE,
	"finding_id" uuid REFERENCES "public"."radiology_ai_findings"("id") ON DELETE SET NULL,
	"doctor_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE RESTRICT,
	"device_model" text NOT NULL DEFAULT 'unknown_device',
	"modality" text NOT NULL DEFAULT 'radiograph_2d',
	"fdi_tooth" text,
	"original_class" text NOT NULL,
	"original_confidence" numeric(4, 3) NOT NULL,
	"clinician_verdict" text NOT NULL,
	"corrected_class" text,
	"corrected_bbox_json" jsonb,
	"clinical_note" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "radiology_ai_feedback_verdict_check" CHECK ("clinician_verdict" IN ('confirmed', 'rejected_false_positive', 'reclassified', 'missed_by_ai'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_radiology_ai_feedback_org_study"
	ON "public"."radiology_ai_feedback" ("organization_id", "imaging_study_id", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_radiology_ai_feedback_org_device"
	ON "public"."radiology_ai_feedback" ("organization_id", "device_model", "original_class");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."ai_action_undo_ledger" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"undo_batch_id" uuid NOT NULL,
	"copilot_session_id" uuid REFERENCES "public"."copilot_sessions"("id") ON DELETE SET NULL,
	"visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL,
	"patient_id" uuid,
	"doctor_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE RESTRICT,
	"tool_name" text NOT NULL,
	"action_summary_ru" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"operation_kind" text NOT NULL DEFAULT 'update',
	"before_snapshot_json" jsonb,
	"after_snapshot_json" jsonb NOT NULL,
	"expected_after_hash" text NOT NULL,
	"status" text NOT NULL DEFAULT 'applied',
	"reverted_at" timestamp with time zone,
	"reverted_by" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"expires_at" timestamp with time zone NOT NULL DEFAULT (now() + interval '24 hours'),
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "ai_action_undo_ledger_entity_type_check" CHECK ("entity_type" IN (
		'tooth_states',
		'visits',
		'treatment_items',
		'patient_invoices',
		'appointments',
		'patient_ct_plannings',
		'cbct_implant_plans'
	)),
	CONSTRAINT "ai_action_undo_ledger_operation_kind_check" CHECK ("operation_kind" IN ('insert', 'update', 'delete')),
	CONSTRAINT "ai_action_undo_ledger_status_check" CHECK ("status" IN (
		'applied',
		'reverted',
		'skipped_manual_override',
		'locked_by_sign',
		'locked_by_payment'
	))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ai_action_undo_ledger_org_batch"
	ON "public"."ai_action_undo_ledger" ("organization_id", "undo_batch_id", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ai_action_undo_ledger_org_visit_active"
	ON "public"."ai_action_undo_ledger" ("organization_id", "visit_id", "created_at" DESC)
	WHERE "status" = 'applied';
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."visit_ambient_evidence" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"visit_id" uuid NOT NULL REFERENCES "public"."visits"("id") ON DELETE CASCADE,
	"diary_field" text NOT NULL,
	"target_entity_type" text,
	"target_entity_id" text,
	"transcript_chunk_id" text NOT NULL,
	"speaker_role" text NOT NULL DEFAULT 'doctor',
	"quote_text" text NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"confidence" numeric(4, 3) NOT NULL DEFAULT 0.900,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "visit_ambient_evidence_speaker_role_check" CHECK ("speaker_role" IN ('doctor', 'patient', 'assistant')),
	CONSTRAINT "visit_ambient_evidence_time_range_check" CHECK ("start_ms" >= 0 AND "end_ms" >= "start_ms")
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_visit_ambient_evidence_org_visit"
	ON "public"."visit_ambient_evidence" ("organization_id", "visit_id", "start_ms" ASC);
--> statement-breakpoint

ALTER TABLE "public"."doctor_clinical_style_profiles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."doctor_clinical_style_profiles" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."doctor_clinical_style_profiles";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."doctor_clinical_style_profiles"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR (
			NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		)
	)
	WITH CHECK (
		current_setting('app.superuser_bypass', true) = 'on'
		OR (
			NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		)
	);
--> statement-breakpoint

ALTER TABLE "public"."radiology_ai_feedback" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."radiology_ai_feedback" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."radiology_ai_feedback";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."radiology_ai_feedback"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR (
			NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		)
	)
	WITH CHECK (
		current_setting('app.superuser_bypass', true) = 'on'
		OR (
			NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		)
	);
--> statement-breakpoint

ALTER TABLE "public"."ai_action_undo_ledger" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."ai_action_undo_ledger" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."ai_action_undo_ledger";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."ai_action_undo_ledger"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR (
			NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		)
	)
	WITH CHECK (
		current_setting('app.superuser_bypass', true) = 'on'
		OR (
			NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		)
	);
--> statement-breakpoint

ALTER TABLE "public"."visit_ambient_evidence" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."visit_ambient_evidence" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."visit_ambient_evidence";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."visit_ambient_evidence"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR (
			NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		)
	)
	WITH CHECK (
		current_setting('app.superuser_bypass', true) = 'on'
		OR (
			NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		)
	);
--> statement-breakpoint

DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."doctor_clinical_style_profiles" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."radiology_ai_feedback" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."ai_action_undo_ledger" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."visit_ambient_evidence" TO "dente_rls_tester";
	END IF;
END
$$;
