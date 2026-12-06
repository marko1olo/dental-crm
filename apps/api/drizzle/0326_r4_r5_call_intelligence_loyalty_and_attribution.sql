-- ============================================================================
-- Migration 0326: R4 & R5 Call Intelligence, Loyalty 2.0 (Inter-branch Abonements),
-- Revenue Attribution, Internal Clinical Handoffs, and 0-PHI Offline Conversion Exports
-- ============================================================================

CREATE TABLE IF NOT EXISTS "public"."call_ai_analyses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id"),
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"communication_event_id" uuid NOT NULL REFERENCES "public"."communication_events"("id") ON DELETE CASCADE,
	"patient_id" uuid REFERENCES "public"."patients"("id") ON DELETE SET NULL,
	"phone_e164" text NOT NULL,
	"call_direction" text DEFAULT 'inbound' NOT NULL,
	"duration_seconds" integer DEFAULT 0 NOT NULL,
	"stt_status" text DEFAULT 'pending' NOT NULL,
	"skip_reason" text,
	"ai_privacy_masked_used" boolean DEFAULT true NOT NULL,
	"transcript_text" text,
	"call_intent" text,
	"outcome" text,
	"requested_service_category" text,
	"requested_service_label" text,
	"estimated_lost_kopecks" bigint DEFAULT 0 NOT NULL,
	"coaching_score_total" smallint,
	"coaching_checklist_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"loss_reason_summary" text,
	"rescue_draft_text" text,
	"rescue_status" text DEFAULT 'none' NOT NULL,
	"rescued_appointment_id" uuid REFERENCES "public"."appointments"("id") ON DELETE SET NULL,
	"analyzed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "call_ai_analyses_duration_chk" CHECK ("duration_seconds" >= 0),
	CONSTRAINT "call_ai_analyses_lost_kopecks_chk" CHECK ("estimated_lost_kopecks" >= 0),
	CONSTRAINT "call_ai_analyses_stt_status_chk" CHECK (
		"stt_status" IN (
			'pending',
			'skipped_short',
			'skipped_staff',
			'skipped_spam',
			'skipped_silence',
			'skipped_too_large',
			'skipped_quota',
			'transcribed_native',
			'transcribed_gemini',
			'failed'
		)
	),
	CONSTRAINT "call_ai_analyses_rescue_status_chk" CHECK (
		"rescue_status" IN ('none', 'suggested', 'sent', 'booked', 'dismissed')
	)
);

CREATE UNIQUE INDEX IF NOT EXISTS "call_ai_analyses_org_event_uidx"
	ON "public"."call_ai_analyses" ("organization_id", "communication_event_id");

CREATE INDEX IF NOT EXISTS "call_ai_analyses_org_outcome_created_idx"
	ON "public"."call_ai_analyses" ("organization_id", "outcome", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "call_ai_analyses_org_rescue_created_idx"
	ON "public"."call_ai_analyses" ("organization_id", "rescue_status", "created_at" DESC);

-- ============================================================================
-- Table 2: revenue_attribution_events (Zero Double-Counting by payment_id)
-- ============================================================================

CREATE TABLE IF NOT EXISTS "public"."revenue_attribution_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id"),
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"payment_id" uuid REFERENCES "public"."payments"("id") ON DELETE CASCADE,
	"appointment_id" uuid REFERENCES "public"."appointments"("id") ON DELETE SET NULL,
	"treatment_plan_id" uuid REFERENCES "public"."treatment_plans"("id") ON DELETE SET NULL,
	"source_channel" text NOT NULL,
	"attribution_kind" text DEFAULT 'autopilot_sequence' NOT NULL,
	"sequence_id" uuid REFERENCES "public"."autopilot_sequences"("id") ON DELETE SET NULL,
	"waitlist_offer_id" uuid REFERENCES "public"."waitlist_slot_offers"("id") ON DELETE SET NULL,
	"call_ai_analysis_id" uuid REFERENCES "public"."call_ai_analyses"("id") ON DELETE SET NULL,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"yclid" text,
	"vk_click_id" text,
	"gross_amount_kopecks" bigint DEFAULT 0 NOT NULL,
	"refunded_kopecks" bigint DEFAULT 0 NOT NULL,
	"attributed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "revenue_attribution_events_amounts_chk" CHECK (
		"gross_amount_kopecks" >= 0 AND "refunded_kopecks" >= 0
	),
	CONSTRAINT "revenue_attribution_events_kind_chk" CHECK (
		"attribution_kind" IN (
			'autopilot_sequence',
			'gap_filler',
			'missed_call_rescue',
			'call_ai_rescue',
			'marketing_utm',
			'referral'
		)
	)
);

CREATE UNIQUE INDEX IF NOT EXISTS "revenue_attribution_events_org_payment_uidx"
	ON "public"."revenue_attribution_events" ("organization_id", "payment_id")
	WHERE "payment_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "revenue_attribution_events_org_attributed_idx"
	ON "public"."revenue_attribution_events" ("organization_id", "attributed_at" DESC);

CREATE INDEX IF NOT EXISTS "revenue_attribution_events_org_channel_attributed_idx"
	ON "public"."revenue_attribution_events" ("organization_id", "source_channel", "attributed_at" DESC);

-- ============================================================================
-- Table 3: patient_abonements (Inter-branch Loyalty 2.0 Prepaid Packages)
-- ============================================================================

CREATE TABLE IF NOT EXISTS "public"."patient_abonements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id"),
	"selling_clinic_id" uuid NOT NULL REFERENCES "public"."clinics"("id"),
	"selling_legal_inn" text NOT NULL,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"family_group_id" uuid REFERENCES "public"."family_groups"("id") ON DELETE SET NULL,
	"service_catalog_item_id" uuid REFERENCES "public"."service_catalog_items"("id") ON DELETE SET NULL,
	"title" text NOT NULL,
	"total_units" integer NOT NULL,
	"remaining_units" integer NOT NULL,
	"purchase_price_kopecks" bigint NOT NULL,
	"unit_allocated_kopecks" bigint NOT NULL,
	"last_unit_allocated_kopecks" bigint NOT NULL,
	"list_price_per_unit_kopecks" bigint NOT NULL,
	"payment_method" text DEFAULT 'card' NOT NULL,
	"cash_box_id" uuid REFERENCES "public"."cash_boxes"("id") ON DELETE SET NULL,
	"purchase_payment_id" uuid REFERENCES "public"."payments"("id") ON DELETE SET NULL,
	"earned_bonus_points" bigint DEFAULT 0 NOT NULL,
	"refunded_kopecks" bigint DEFAULT 0 NOT NULL,
	"refund_payment_id" uuid REFERENCES "public"."payments"("id") ON DELETE SET NULL,
	"allow_family_members" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_abonements_units_chk" CHECK (
		"total_units" > 0 AND "remaining_units" >= 0 AND "remaining_units" <= "total_units"
	),
	CONSTRAINT "patient_abonements_price_chk" CHECK (
		"purchase_price_kopecks" > 0
		AND "unit_allocated_kopecks" >= 0
		AND "last_unit_allocated_kopecks" >= 0
		AND "list_price_per_unit_kopecks" >= 0
		AND "refunded_kopecks" >= 0
	),
	CONSTRAINT "patient_abonements_allocation_sum_chk" CHECK (
		("unit_allocated_kopecks" * ("total_units" - 1)) + "last_unit_allocated_kopecks" = "purchase_price_kopecks"
	),
	CONSTRAINT "patient_abonements_status_chk" CHECK (
		"status" IN ('active', 'exhausted', 'expired', 'refunded')
	)
);

CREATE INDEX IF NOT EXISTS "patient_abonements_org_patient_status_idx"
	ON "public"."patient_abonements" ("organization_id", "patient_id", "status");

CREATE INDEX IF NOT EXISTS "patient_abonements_org_family_status_idx"
	ON "public"."patient_abonements" ("organization_id", "family_group_id", "status");

-- ============================================================================
-- Table 4: patient_abonement_usages (Redemption + 54-FZ INN Shield + Clearing)
-- ============================================================================

CREATE TABLE IF NOT EXISTS "public"."patient_abonement_usages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id"),
	"abonement_id" uuid NOT NULL REFERENCES "public"."patient_abonements"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"redeeming_clinic_id" uuid NOT NULL REFERENCES "public"."clinics"("id"),
	"selling_legal_inn" text NOT NULL,
	"redeeming_legal_inn" text NOT NULL,
	"visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL,
	"appointment_id" uuid REFERENCES "public"."appointments"("id") ON DELETE SET NULL,
	"doctor_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"units_deducted" integer DEFAULT 1 NOT NULL,
	"allocated_revenue_kopecks" bigint NOT NULL,
	"list_price_snapshot_kopecks" bigint DEFAULT 0 NOT NULL,
	"clearing_entry_id" uuid REFERENCES "public"."inter_branch_clearing_entries"("id") ON DELETE SET NULL,
	"is_reversed" boolean DEFAULT false NOT NULL,
	"reversed_at" timestamp with time zone,
	"reversed_reason" text,
	"redeemed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_abonement_usages_units_chk" CHECK ("units_deducted" > 0),
	CONSTRAINT "patient_abonement_usages_amounts_chk" CHECK (
		"allocated_revenue_kopecks" >= 0 AND "list_price_snapshot_kopecks" >= 0
	),
	CONSTRAINT "patient_abonement_usages_inn_match_chk" CHECK (
		"selling_legal_inn" = "redeeming_legal_inn"
	)
);

CREATE INDEX IF NOT EXISTS "patient_abonement_usages_org_abonement_rev_idx"
	ON "public"."patient_abonement_usages" ("organization_id", "abonement_id", "is_reversed");

CREATE INDEX IF NOT EXISTS "patient_abonement_usages_org_doctor_redeemed_idx"
	ON "public"."patient_abonement_usages" ("organization_id", "doctor_user_id", "redeemed_at");

-- ============================================================================
-- Table 5: internal_clinical_handoffs (Cross-specialist Handoff Radar)
-- ============================================================================

CREATE TABLE IF NOT EXISTS "public"."internal_clinical_handoffs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id"),
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"treatment_plan_id" uuid REFERENCES "public"."treatment_plans"("id") ON DELETE SET NULL,
	"from_doctor_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
	"to_doctor_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"target_specialty" text NOT NULL,
	"urgency" text DEFAULT 'routine' NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"linked_appointment_id" uuid REFERENCES "public"."appointments"("id") ON DELETE SET NULL,
	"sla_due_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "internal_clinical_handoffs_urgency_chk" CHECK (
		"urgency" IN ('urgent', 'routine', 'planned')
	),
	CONSTRAINT "internal_clinical_handoffs_status_chk" CHECK (
		"status" IN ('pending', 'scheduled', 'completed', 'declined', 'lost')
	)
);

CREATE INDEX IF NOT EXISTS "internal_clinical_handoffs_org_status_created_idx"
	ON "public"."internal_clinical_handoffs" ("organization_id", "status", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "internal_clinical_handoffs_org_to_doctor_status_idx"
	ON "public"."internal_clinical_handoffs" ("organization_id", "to_doctor_id", "status");

-- ============================================================================
-- Table 6: offline_conversion_exports (Strictly 0 PHI, ad platform export outbox)
-- ============================================================================

CREATE TABLE IF NOT EXISTS "public"."offline_conversion_exports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id"),
	"payment_id" uuid NOT NULL REFERENCES "public"."payments"("id") ON DELETE CASCADE,
	"platform" text NOT NULL,
	"external_client_id" text,
	"conversion_target" text DEFAULT 'paid_visit' NOT NULL,
	"amount_kopecks" bigint NOT NULL,
	"currency" text DEFAULT 'RUB' NOT NULL,
	"event_timestamp" timestamp with time zone NOT NULL,
	"export_status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"exported_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offline_conversion_exports_amount_chk" CHECK ("amount_kopecks" >= 0),
	CONSTRAINT "offline_conversion_exports_platform_chk" CHECK (
		"platform" IN ('yandex_metrika', 'vk_ads', 'roistat', 'calltouch')
	),
	CONSTRAINT "offline_conversion_exports_status_chk" CHECK (
		"export_status" IN ('queued', 'exported', 'failed', 'skipped_no_client_id')
	)
);

CREATE UNIQUE INDEX IF NOT EXISTS "offline_conversion_exports_org_payment_platform_uidx"
	ON "public"."offline_conversion_exports" ("organization_id", "payment_id", "platform");

CREATE INDEX IF NOT EXISTS "offline_conversion_exports_org_status_created_idx"
	ON "public"."offline_conversion_exports" ("organization_id", "export_status", "created_at");

-- ============================================================================
-- Mandatory Tenant Isolation (ENABLE + FORCE RLS + dente_rls_tester GRANT)
-- ============================================================================

DO $$
DECLARE
	tbl text;
	r4r5_tables text[] := ARRAY[
		'call_ai_analyses',
		'revenue_attribution_events',
		'patient_abonements',
		'patient_abonement_usages',
		'internal_clinical_handoffs',
		'offline_conversion_exports'
	];
BEGIN
	FOREACH tbl IN ARRAY r4r5_tables LOOP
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
