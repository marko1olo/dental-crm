-- Migration 0325: Wave R2+R3 Revenue Autopilot Core, Gap-Filler Auction & Reputation Shield
-- Scope: communication_outbox extensions, autopilot_sequences, waitlist_slot_offers,
--        waitlist_slot_offer_claims (+ public_route_index trigger), nps_feedback_responses, FORCE RLS.

-- 1. Персистентные inline-кнопки, SMS fallback, приоритет и атрибуция в communication_outbox
ALTER TABLE "public"."communication_outbox"
	ADD COLUMN IF NOT EXISTS "reply_markup_json" jsonb,
	ADD COLUMN IF NOT EXISTS "fallback_sms_body" text,
	ADD COLUMN IF NOT EXISTS "priority_tier" text NOT NULL DEFAULT 'P1'
		CHECK ("priority_tier" IN ('P0', 'P1', 'P2', 'P3')),
	ADD COLUMN IF NOT EXISTS "attribution_kind" text,
	ADD COLUMN IF NOT EXISTS "attribution_entity_id" uuid,
	ADD COLUMN IF NOT EXISTS "experiment_id" text,
	ADD COLUMN IF NOT EXISTS "experiment_variant" text;--> statement-breakpoint

-- 2. Долговечные многошаговые цепочки Автопилота
CREATE TABLE IF NOT EXISTS "public"."autopilot_sequences" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"sequence_kind" text NOT NULL CHECK (
		"sequence_kind" IN (
			'plan_proposal',
			'plan_stage_gap',
			'plan_price_freeze',
			'warranty_recall',
			'hygiene_recall',
			'sleeping_reactivation',
			'tax_deduction_13',
			'birthday_congrats',
			'birthday_gift_burn',
			'bonus_expiry',
			'abonement_expiry',
			'gift_certificate_nudge',
			'missed_visit_followup',
			'missed_call_instant',
			'dormant_deposit',
			'ztl_ready_fixation',
			'implant_osseointegration',
			'post_op_care_d1',
			'post_op_suture_d7'
		)
	),
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"status" text NOT NULL DEFAULT 'active' CHECK (
		"status" IN (
			'active',
			'paused_ai',
			'waiting_human',
			'snoozed',
			'converted',
			'stopped_opt_out',
			'stopped_manual',
			'completed_no_reply'
		)
	),
	"current_step" integer NOT NULL DEFAULT 0,
	"next_step_at" timestamptz,
	"snooze_until" timestamptz,
	"stop_reason" text,
	"experiment_id" text,
	"experiment_variant" text,
	"metadata_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "autopilot_sequences_active_entity_uniq"
	ON "public"."autopilot_sequences" ("organization_id", "sequence_kind", "entity_id")
	WHERE "status" IN ('active', 'paused_ai', 'waiting_human', 'snoozed');--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "autopilot_sequences_due_idx"
	ON "public"."autopilot_sequences" ("organization_id", "status", "next_step_at")
	WHERE "status" = 'active';--> statement-breakpoint

-- 3. Smart Waitlist Gap-Filler: офферы освободившихся слотов и race-safe заявки
CREATE TABLE IF NOT EXISTS "public"."waitlist_slot_offers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"source_appointment_id" uuid NOT NULL REFERENCES "public"."appointments"("id") ON DELETE CASCADE,
	"cancelled_patient_id" uuid REFERENCES "public"."patients"("id") ON DELETE SET NULL,
	"doctor_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"chair_id" uuid REFERENCES "public"."chairs"("id") ON DELETE SET NULL,
	"slot_starts_at" timestamptz NOT NULL,
	"slot_ends_at" timestamptz NOT NULL,
	"source_trigger" text NOT NULL CHECK (
		"source_trigger" IN ('crm_mutation', 'public_action', 'bot_reschedule', 'no_show_same_day')
	),
	"status" text NOT NULL DEFAULT 'pending_match' CHECK (
		"status" IN (
			'pending_match',
			'awaiting_approval',
			'open',
			'claiming',
			'claimed',
			'filled_externally',
			'expired',
			'cancelled'
		)
	),
	"current_wave" integer NOT NULL DEFAULT 0,
	"max_waves" integer NOT NULL DEFAULT 3,
	"next_wave_at" timestamptz,
	"expires_at" timestamptz NOT NULL,
	"winner_claim_id" uuid,
	"booked_appointment_id" uuid REFERENCES "public"."appointments"("id") ON DELETE SET NULL,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"updated_at" timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT "waitlist_slot_offers_org_source_uniq" UNIQUE ("organization_id", "source_appointment_id")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "waitlist_slot_offers_open_idx"
	ON "public"."waitlist_slot_offers" ("organization_id", "status", "next_wave_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."waitlist_slot_offer_claims" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"offer_id" uuid NOT NULL REFERENCES "public"."waitlist_slot_offers"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"waitlist_entry_id" uuid REFERENCES "public"."appointment_waitlists"("id") ON DELETE SET NULL,
	"move_from_appointment_id" uuid REFERENCES "public"."appointments"("id") ON DELETE SET NULL,
	"candidate_pool" text NOT NULL CHECK (
		"candidate_pool" IN ('waitlist', 'move_earlier', 'treatment_plan', 'recall')
	),
	"priority_score" integer NOT NULL DEFAULT 0,
	"wave_number" integer NOT NULL DEFAULT 1,
	"short_code" text NOT NULL,
	"channel" text NOT NULL,
	"outbox_id" uuid REFERENCES "public"."communication_outbox"("id") ON DELETE SET NULL,
	"provider_message_id" text,
	"status" text NOT NULL DEFAULT 'sent' CHECK (
		"status" IN ('queued', 'sent', 'won', 'lost_race', 'declined', 'expired', 'failed')
	),
	"responded_at" timestamptz,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT "waitlist_slot_offer_claims_short_code_uniq" UNIQUE ("short_code"),
	CONSTRAINT "waitlist_slot_offer_claims_offer_patient_uniq" UNIQUE ("organization_id", "offer_id", "patient_id")
);--> statement-breakpoint

-- 3b. Триггер синхронизации short_code в non-RLS public_route_index (0 новых withSuperuserBypass)
CREATE OR REPLACE FUNCTION public.dente_sync_pri_waitlist_offer_claims()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
	IF TG_OP = 'DELETE' THEN
		PERFORM public.dente_remove_public_route_index('gap_offer_claim', OLD.short_code, OLD.organization_id);
		RETURN OLD;
	END IF;
	IF NEW.status IN ('won', 'declined', 'expired', 'failed') THEN
		PERFORM public.dente_remove_public_route_index('gap_offer_claim', NEW.short_code, NEW.organization_id);
	ELSE
		PERFORM public.dente_upsert_public_route_index(
			'gap_offer_claim',
			NEW.short_code,
			NEW.organization_id,
			NEW.id,
			jsonb_build_object('offerId', NEW.offer_id),
			now() + interval '72 hours'
		);
	END IF;
	RETURN NEW;
END;
$function$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_sync_pri_waitlist_offer_claims" ON "public"."waitlist_slot_offer_claims";--> statement-breakpoint
CREATE TRIGGER "trg_sync_pri_waitlist_offer_claims"
	AFTER INSERT OR UPDATE OR DELETE ON "public"."waitlist_slot_offer_claims"
	FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_waitlist_offer_claims();--> statement-breakpoint

-- 4. Персистентный реестр NPS 1–5★ и Белого Репутационного Щита
CREATE TABLE IF NOT EXISTS "public"."nps_feedback_responses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"appointment_id" uuid REFERENCES "public"."appointments"("id") ON DELETE SET NULL,
	"patient_id" uuid REFERENCES "public"."patients"("id") ON DELETE SET NULL,
	"doctor_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"channel" text NOT NULL,
	"rating" integer NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
	"comment" text,
	"shield_outcome" text NOT NULL CHECK (
		"shield_outcome" IN ('escalated_private', 'routed_public', 'routed_referral', 'thanked_no_links')
	),
	"routed_platform" text CHECK (
		"routed_platform" IS NULL
		OR "routed_platform" IN ('yandex_maps', '2gis', 'prodoctorov', 'sberhealth', 'napopravku', 'referral')
	),
	"escalation_task_id" uuid REFERENCES "public"."communication_tasks"("id") ON DELETE SET NULL,
	"escalation_sla_due_at" timestamptz,
	"acknowledged_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"acknowledged_at" timestamptz,
	"resolved_at" timestamptz,
	"resolution_note" text,
	"created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "nps_feedback_org_created_idx"
	ON "public"."nps_feedback_responses" ("organization_id", "created_at" DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "nps_feedback_org_platform_day_idx"
	ON "public"."nps_feedback_responses" ("organization_id", "routed_platform", "created_at" DESC)
	WHERE "routed_platform" IS NOT NULL;--> statement-breakpoint

-- 5. FORCE ROW LEVEL SECURITY + tenant_isolation + GRANT TO dente_rls_tester
ALTER TABLE "public"."autopilot_sequences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."autopilot_sequences" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."autopilot_sequences";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."autopilot_sequences"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		COALESCE(current_setting('app.superuser_bypass', true), '') = 'on'
		OR CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

ALTER TABLE "public"."waitlist_slot_offers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."waitlist_slot_offers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."waitlist_slot_offers";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."waitlist_slot_offers"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		COALESCE(current_setting('app.superuser_bypass', true), '') = 'on'
		OR CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

ALTER TABLE "public"."waitlist_slot_offer_claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."waitlist_slot_offer_claims" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."waitlist_slot_offer_claims";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."waitlist_slot_offer_claims"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		COALESCE(current_setting('app.superuser_bypass', true), '') = 'on'
		OR CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

ALTER TABLE "public"."nps_feedback_responses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."nps_feedback_responses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."nps_feedback_responses";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."nps_feedback_responses"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		COALESCE(current_setting('app.superuser_bypass', true), '') = 'on'
		OR CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN COALESCE(current_setting('app.current_tenant', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
			THEN organization_id = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."autopilot_sequences" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."waitlist_slot_offers" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."waitlist_slot_offer_claims" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."nps_feedback_responses" TO dente_rls_tester;
	END IF;
END $$;
