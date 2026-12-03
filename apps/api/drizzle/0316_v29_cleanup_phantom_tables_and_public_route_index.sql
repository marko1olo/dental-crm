-- Wave V2.9-B (DDL 0316):
-- 1) Drop 30 unused legacy/phantom tables & 11 unused enums (+ unused appointments.source column)
--    for 100% bilateral Drizzle <-> PG18 schema parity.
-- 2) Create zero-PII non-RLS `public_route_index` table + automatic trigger sync & backfill
--    so public token/webhook lookups never read PII tables with `app.superuser_bypass`.

-- ---------------------------------------------------------------------------
-- 1. DROP UNUSED LEGACY TABLES & DEAD ENUMS
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS "inventory_transfer_items" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "inventory_transfers" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "ingested_patients_mapping" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "ingestion_sources" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "shift_discrepancy_reports" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "cash_shifts" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "cash_ledger" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "alternative_treatment_plans" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "analytics_snapshots" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "clinic_chairs" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "crm_leak_detector_leads" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "dental_lab_orders" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "doctor_assistants" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "doctor_payment_rewards" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "doctor_payrolls" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "drill_protocols" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "migration_templates" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "patient_anamnesis" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "patient_communication_timelines" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "patient_tooth_defects" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "payment_installments" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "perio_charts" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "previous_chat_dialog_histories" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "scheduler_reservations" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "services" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "signed_outpatient_cards" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "treatment_plan_print_odontograms" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "treatment_plan_stages_auto_archive" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "visit_templates" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "ztl_lab_orders" CASCADE;--> statement-breakpoint

ALTER TABLE "appointments" DROP COLUMN IF EXISTS "source";--> statement-breakpoint

DROP TYPE IF EXISTS "appointment_source" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "crm_lead_status" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "drill_protocol_status" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "implant_system" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "ingestion_source_type" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "ingestion_status" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "invoice_status" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "lab_order_status" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "misch_bone_class" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "scheduler_reservation_status" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "tooth_state_enum" CASCADE;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. NON-RLS ZERO-PII PUBLIC ROUTE INDEX
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "public_route_index" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"resource_id" uuid,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_public_route_index_org_kind_resource"
	ON "public_route_index" ("organization_id", "kind", "resource_id");--> statement-breakpoint

DO $$ BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."public_route_index" TO "dente_rls_tester";
	END IF;
END $$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_public_route_hash(p_kind text, p_token text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
AS $function$
	SELECT encode(sha256(convert_to(p_kind || ':' || btrim(p_token), 'UTF8')), 'hex');
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_upsert_public_route_index(
	p_kind text,
	p_raw_token text,
	p_organization_id uuid,
	p_resource_id uuid DEFAULT NULL,
	p_metadata jsonb DEFAULT '{}'::jsonb,
	p_expires_at timestamp with time zone DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
	v_clean text := btrim(coalesce(p_raw_token, ''));
	v_hash text;
	v_meta jsonb := coalesce(p_metadata, '{}'::jsonb);
BEGIN
	IF v_clean = '' OR p_organization_id IS NULL THEN
		RETURN;
	END IF;
	v_hash := public.dente_public_route_hash(p_kind, v_clean);
	INSERT INTO public.public_route_index (
		token_hash,
		kind,
		organization_id,
		resource_id,
		metadata_json,
		expires_at
	)
	VALUES (
		v_hash,
		p_kind,
		p_organization_id,
		p_resource_id,
		v_meta,
		p_expires_at
	)
	ON CONFLICT (token_hash) DO UPDATE SET
		resource_id = CASE
			WHEN public.public_route_index.organization_id = EXCLUDED.organization_id
				THEN COALESCE(EXCLUDED.resource_id, public.public_route_index.resource_id)
			ELSE public.public_route_index.resource_id
		END,
		expires_at = CASE
			WHEN public.public_route_index.organization_id = EXCLUDED.organization_id
				THEN COALESCE(EXCLUDED.expires_at, public.public_route_index.expires_at)
			ELSE public.public_route_index.expires_at
		END,
		metadata_json = CASE
			WHEN public.public_route_index.organization_id = EXCLUDED.organization_id THEN
				(public.public_route_index.metadata_json - 'ambiguous' - 'candidateOrgIds') || EXCLUDED.metadata_json
			ELSE
				(
					public.public_route_index.metadata_json ||
					jsonb_build_object(
						'ambiguous', true,
						'candidateOrgIds', (
							SELECT jsonb_agg(DISTINCT elem)
							FROM jsonb_array_elements_text(
								COALESCE(
									public.public_route_index.metadata_json->'candidateOrgIds',
									jsonb_build_array(public.public_route_index.organization_id::text)
								) || jsonb_build_array(EXCLUDED.organization_id::text)
							) AS elem
						)
					)
				)
		END;
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_remove_public_route_index(
	p_kind text,
	p_raw_token text,
	p_organization_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
	v_clean text := btrim(coalesce(p_raw_token, ''));
	v_hash text;
	v_row record;
	v_remaining jsonb;
	v_remaining_count int;
BEGIN
	IF v_clean = '' OR p_organization_id IS NULL THEN
		RETURN;
	END IF;
	v_hash := public.dente_public_route_hash(p_kind, v_clean);
	SELECT organization_id, metadata_json INTO v_row
	FROM public.public_route_index
	WHERE token_hash = v_hash;
	IF NOT FOUND THEN
		RETURN;
	END IF;

	IF v_row.metadata_json ? 'candidateOrgIds' THEN
		SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
		INTO v_remaining
		FROM jsonb_array_elements_text(v_row.metadata_json->'candidateOrgIds') AS elem
		WHERE elem <> p_organization_id::text;

		v_remaining_count := jsonb_array_length(v_remaining);
		IF v_remaining_count = 0 THEN
			DELETE FROM public.public_route_index WHERE token_hash = v_hash;
		ELSIF v_remaining_count = 1 THEN
			UPDATE public.public_route_index
			SET
				organization_id = (v_remaining->>0)::uuid,
				metadata_json = (metadata_json - 'ambiguous' - 'candidateOrgIds')
			WHERE token_hash = v_hash;
		ELSE
			UPDATE public.public_route_index
			SET
				organization_id = (v_remaining->>0)::uuid,
				metadata_json = jsonb_set(metadata_json, '{candidateOrgIds}', v_remaining)
			WHERE token_hash = v_hash;
		END IF;
	ELSIF v_row.organization_id = p_organization_id THEN
		DELETE FROM public.public_route_index
		WHERE token_hash = v_hash AND organization_id = p_organization_id;
	END IF;
END;
$function$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. TRIGGER SYNC FUNCTIONS FOR TOKEN / PUBLIC ROUTING TABLES
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dente_sync_pri_portal_budget_tokens()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('budget_token', OLD.token, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index('budget_token', NEW.token, NEW.organization_id, NEW.plan_id, '{}'::jsonb, NEW.valid_until);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_warranty_certificates()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('warranty_certificate', OLD.certificate_number, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', NEW.certificate_number, NEW.organization_id, NEW.id, '{"matchedSource":"warranty_certificates"}'::jsonb, NEW.expires_at);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_implant_installations()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('warranty_certificate', OLD.id::text, OLD.organization_id);
		PERFORM public.dente_remove_public_route_index('warranty_certificate', 'IMP-PASSPORT-' || OLD.tooth_number_fdi::text || '-' || upper(substring(OLD.id::text, 1, 8)), OLD.organization_id);
		IF OLD.serial_number IS NOT NULL THEN
			PERFORM public.dente_remove_public_route_index('warranty_certificate', OLD.serial_number, OLD.organization_id);
		END IF;
		IF OLD.lot_number IS NOT NULL THEN
			PERFORM public.dente_remove_public_route_index('warranty_certificate', OLD.lot_number, OLD.organization_id);
		END IF;
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', NEW.id::text, NEW.organization_id, NEW.id, '{"matchedSource":"implant_installations"}'::jsonb, NULL);
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', 'IMP-PASSPORT-' || NEW.tooth_number_fdi::text || '-' || upper(substring(NEW.id::text, 1, 8)), NEW.organization_id, NEW.id, '{"matchedSource":"implant_installations"}'::jsonb, NULL);
		IF NEW.serial_number IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('warranty_certificate', NEW.serial_number, NEW.organization_id, NEW.id, '{"matchedSource":"implant_installations"}'::jsonb, NULL);
		END IF;
		IF NEW.lot_number IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('warranty_certificate', NEW.lot_number, NEW.organization_id, NEW.id, '{"matchedSource":"implant_installations"}'::jsonb, NULL);
		END IF;
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_lab_orders()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		IF OLD.secure_token IS NOT NULL THEN
			PERFORM public.dente_remove_public_route_index('lab_order_token', OLD.secure_token, OLD.organization_id);
		END IF;
		PERFORM public.dente_remove_public_route_index('warranty_certificate', OLD.id::text, OLD.organization_id);
		PERFORM public.dente_remove_public_route_index('warranty_certificate', OLD.order_number, OLD.organization_id);
		PERFORM public.dente_remove_public_route_index('warranty_certificate', 'WP-' || upper(substring(replace(OLD.organization_id::text, '-', ''), 1, 6)) || '-' || OLD.order_number, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		IF NEW.secure_token IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('lab_order_token', NEW.secure_token, NEW.organization_id, NEW.id, '{}'::jsonb, NULL);
		END IF;
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', NEW.id::text, NEW.organization_id, NEW.id, '{"matchedSource":"lab_orders"}'::jsonb, NULL);
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', NEW.order_number, NEW.organization_id, NEW.id, '{"matchedSource":"lab_orders"}'::jsonb, NULL);
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', 'WP-' || upper(substring(replace(NEW.organization_id::text, '-', ''), 1, 6)) || '-' || NEW.order_number, NEW.organization_id, NEW.id, '{"matchedSource":"lab_orders"}'::jsonb, NULL);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_appointment_action_codes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('appointment_action_code', OLD.code, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index('appointment_action_code', NEW.code, NEW.organization_id, NEW.appointment_id, jsonb_build_object('action', NEW.action), NEW.expires_at);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_sberbank_transactions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('sber_order', OLD.order_id, OLD.organization_id);
		PERFORM public.dente_remove_public_route_index('sbp_operation', OLD.order_id, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index('sber_order', NEW.order_id, NEW.organization_id, NEW.id, '{"source":"sberbankTransactions"}'::jsonb, NULL);
		PERFORM public.dente_upsert_public_route_index('sbp_operation', NEW.order_id, NEW.organization_id, NEW.id, '{"source":"sberbankTransactions"}'::jsonb, NULL);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_sbp_payments()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.client_mutation_id IS NOT NULL THEN
		PERFORM public.dente_remove_public_route_index('sbp_operation', OLD.client_mutation_id, OLD.organization_id);
		IF OLD.client_mutation_id LIKE 'sbp:%' THEN
			PERFORM public.dente_remove_public_route_index('sbp_operation', substring(OLD.client_mutation_id FROM 5), OLD.organization_id);
		END IF;
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.client_mutation_id IS NOT NULL THEN
		IF NEW.client_mutation_id LIKE 'sbp:%' THEN
			PERFORM public.dente_upsert_public_route_index('sbp_operation', NEW.client_mutation_id, NEW.organization_id, NEW.id, '{"source":"payments"}'::jsonb, NULL);
			PERFORM public.dente_upsert_public_route_index('sbp_operation', substring(NEW.client_mutation_id FROM 5), NEW.organization_id, NEW.id, '{"source":"payments"}'::jsonb, NULL);
		END IF;
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_medflex_integrations()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('medflex_clinic', OLD.clinic_external_id, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index('medflex_clinic', NEW.clinic_external_id, NEW.organization_id, NEW.id, '{}'::jsonb, NULL);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_max_bots()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.bot_id IS NOT NULL THEN
		PERFORM public.dente_remove_public_route_index('max_bot', OLD.bot_id, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.bot_id IS NOT NULL THEN
		PERFORM public.dente_upsert_public_route_index('max_bot', NEW.bot_id, NEW.organization_id, NEW.id, '{}'::jsonb, NULL);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_whatsapp_bots()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		IF OLD.webhook_verify_token IS NOT NULL THEN
			PERFORM public.dente_remove_public_route_index('whatsapp_verify_token', OLD.webhook_verify_token, OLD.organization_id);
		END IF;
		IF OLD.phone_number_id IS NOT NULL THEN
			PERFORM public.dente_remove_public_route_index('whatsapp_phone_number_id', OLD.phone_number_id, OLD.organization_id);
		END IF;
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		IF NEW.webhook_verify_token IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('whatsapp_verify_token', NEW.webhook_verify_token, NEW.organization_id, NEW.id, '{}'::jsonb, NULL);
		END IF;
		IF NEW.phone_number_id IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('whatsapp_phone_number_id', NEW.phone_number_id, NEW.organization_id, NEW.id, '{}'::jsonb, NULL);
		END IF;
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_organizations()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		IF OLD.login_id IS NOT NULL AND OLD.login_id IS DISTINCT FROM NEW.login_id THEN
			PERFORM public.dente_remove_public_route_index('dicom_ae', lower(btrim(OLD.login_id)), OLD.id);
		END IF;
		IF OLD.name IS NOT NULL AND OLD.name IS DISTINCT FROM NEW.name THEN
			PERFORM public.dente_remove_public_route_index('dicom_ae', btrim(OLD.name), OLD.id);
		END IF;
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index('org_directory', NEW.id::text, NEW.id, NEW.id, '{}'::jsonb, NULL);
		IF NEW.login_id IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('dicom_ae', lower(btrim(NEW.login_id)), NEW.id, NEW.id, '{}'::jsonb, NULL);
		END IF;
		IF NEW.name IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('dicom_ae', btrim(NEW.name), NEW.id, NEW.id, '{}'::jsonb, NULL);
		END IF;
	END IF;
	RETURN NEW;
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_clinics()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
DECLARE
	v_digits text;
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.phone IS NOT NULL THEN
		v_digits := regexp_replace(OLD.phone, '[^0-9]', '', 'g');
		PERFORM public.dente_remove_public_route_index('clinic_phone', lower(btrim(OLD.phone)), OLD.organization_id);
		IF length(v_digits) >= 10 THEN
			PERFORM public.dente_remove_public_route_index('clinic_phone', right(v_digits, 10), OLD.organization_id);
		END IF;
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.phone IS NOT NULL THEN
		v_digits := regexp_replace(NEW.phone, '[^0-9]', '', 'g');
		PERFORM public.dente_upsert_public_route_index('clinic_phone', lower(btrim(NEW.phone)), NEW.organization_id, NEW.id, '{}'::jsonb, NULL);
		IF length(v_digits) >= 10 THEN
			PERFORM public.dente_upsert_public_route_index('clinic_phone', right(v_digits, 10), NEW.organization_id, NEW.id, '{}'::jsonb, NULL);
		END IF;
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_patients()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('patient_id', OLD.id::text, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index('patient_id', NEW.id::text, NEW.organization_id, NEW.id, '{}'::jsonb, NULL);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_portal_revoked_tokens()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		PERFORM public.dente_remove_public_route_index('portal_revoked_token', OLD.token_hash, OLD.organization_id);
	END IF;
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM public.dente_upsert_public_route_index('portal_revoked_token', NEW.token_hash, NEW.organization_id, NEW.id, jsonb_build_object('revokedTokenHash', NEW.token_hash), NEW.expires_at);
	END IF;
	RETURN COALESCE(NEW, OLD);
END;
$function$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_portal_budget_tokens" ON "portal_budget_tokens";--> statement-breakpoint
CREATE TRIGGER "trg_pri_portal_budget_tokens" AFTER INSERT OR UPDATE OR DELETE ON "portal_budget_tokens" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_portal_budget_tokens();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_warranty_certificates" ON "warranty_certificates";--> statement-breakpoint
CREATE TRIGGER "trg_pri_warranty_certificates" AFTER INSERT OR UPDATE OR DELETE ON "warranty_certificates" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_warranty_certificates();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_implant_installations" ON "patient_implant_installations";--> statement-breakpoint
CREATE TRIGGER "trg_pri_implant_installations" AFTER INSERT OR UPDATE OR DELETE ON "patient_implant_installations" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_implant_installations();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_lab_orders" ON "lab_orders";--> statement-breakpoint
CREATE TRIGGER "trg_pri_lab_orders" AFTER INSERT OR UPDATE OR DELETE ON "lab_orders" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_lab_orders();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_appointment_action_codes" ON "appointment_action_codes";--> statement-breakpoint
CREATE TRIGGER "trg_pri_appointment_action_codes" AFTER INSERT OR UPDATE OR DELETE ON "appointment_action_codes" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_appointment_action_codes();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_sberbank_transactions" ON "sberbank_transactions";--> statement-breakpoint
CREATE TRIGGER "trg_pri_sberbank_transactions" AFTER INSERT OR UPDATE OR DELETE ON "sberbank_transactions" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_sberbank_transactions();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_sbp_payments" ON "payments";--> statement-breakpoint
CREATE TRIGGER "trg_pri_sbp_payments" AFTER INSERT OR UPDATE OR DELETE ON "payments" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_sbp_payments();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_medflex_integrations" ON "medflex_integrations";--> statement-breakpoint
CREATE TRIGGER "trg_pri_medflex_integrations" AFTER INSERT OR UPDATE OR DELETE ON "medflex_integrations" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_medflex_integrations();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_max_bots" ON "dente_max_bot_configs";--> statement-breakpoint
CREATE TRIGGER "trg_pri_max_bots" AFTER INSERT OR UPDATE OR DELETE ON "dente_max_bot_configs" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_max_bots();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_whatsapp_bots" ON "dente_whatsapp_bot_configs";--> statement-breakpoint
CREATE TRIGGER "trg_pri_whatsapp_bots" AFTER INSERT OR UPDATE OR DELETE ON "dente_whatsapp_bot_configs" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_whatsapp_bots();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_organizations" ON "organizations";--> statement-breakpoint
CREATE TRIGGER "trg_pri_organizations" AFTER INSERT OR UPDATE ON "organizations" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_organizations();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_clinics" ON "clinics";--> statement-breakpoint
CREATE TRIGGER "trg_pri_clinics" AFTER INSERT OR UPDATE OR DELETE ON "clinics" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_clinics();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_patients" ON "patients";--> statement-breakpoint
CREATE TRIGGER "trg_pri_patients" AFTER INSERT OR UPDATE OR DELETE ON "patients" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_patients();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_pri_portal_revoked_tokens" ON "portal_revoked_tokens";--> statement-breakpoint
CREATE TRIGGER "trg_pri_portal_revoked_tokens" AFTER INSERT OR UPDATE OR DELETE ON "portal_revoked_tokens" FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_portal_revoked_tokens();--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. ONE-TIME BACKFILL INTO public_route_index FROM EXISTING ROWS
-- ---------------------------------------------------------------------------
DO $$
DECLARE
	r record;
	v_digits text;
BEGIN
	FOR r IN SELECT id, login_id, name FROM organizations LOOP
		PERFORM public.dente_upsert_public_route_index('org_directory', r.id::text, r.id, r.id, '{}'::jsonb, NULL);
		IF r.login_id IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('dicom_ae', lower(btrim(r.login_id)), r.id, r.id, '{}'::jsonb, NULL);
		END IF;
		IF r.name IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('dicom_ae', btrim(r.name), r.id, r.id, '{}'::jsonb, NULL);
		END IF;
	END LOOP;

	FOR r IN SELECT id, organization_id, phone FROM clinics WHERE phone IS NOT NULL LOOP
		v_digits := regexp_replace(r.phone, '[^0-9]', '', 'g');
		PERFORM public.dente_upsert_public_route_index('clinic_phone', lower(btrim(r.phone)), r.organization_id, r.id, '{}'::jsonb, NULL);
		IF length(v_digits) >= 10 THEN
			PERFORM public.dente_upsert_public_route_index('clinic_phone', right(v_digits, 10), r.organization_id, r.id, '{}'::jsonb, NULL);
		END IF;
	END LOOP;

	FOR r IN SELECT id, organization_id FROM patients LOOP
		PERFORM public.dente_upsert_public_route_index('patient_id', r.id::text, r.organization_id, r.id, '{}'::jsonb, NULL);
	END LOOP;

	FOR r IN SELECT token, organization_id, plan_id, valid_until FROM portal_budget_tokens LOOP
		PERFORM public.dente_upsert_public_route_index('budget_token', r.token, r.organization_id, r.plan_id, '{}'::jsonb, r.valid_until);
	END LOOP;

	FOR r IN SELECT id, organization_id, order_number, secure_token FROM lab_orders LOOP
		IF r.secure_token IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('lab_order_token', r.secure_token, r.organization_id, r.id, '{}'::jsonb, NULL);
		END IF;
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', r.id::text, r.organization_id, r.id, '{"matchedSource":"lab_orders"}'::jsonb, NULL);
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', r.order_number, r.organization_id, r.id, '{"matchedSource":"lab_orders"}'::jsonb, NULL);
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', 'WP-' || upper(substring(replace(r.organization_id::text, '-', ''), 1, 6)) || '-' || r.order_number, r.organization_id, r.id, '{"matchedSource":"lab_orders"}'::jsonb, NULL);
	END LOOP;

	FOR r IN SELECT id, organization_id, tooth_number_fdi, serial_number, lot_number FROM patient_implant_installations LOOP
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', r.id::text, r.organization_id, r.id, '{"matchedSource":"implant_installations"}'::jsonb, NULL);
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', 'IMP-PASSPORT-' || r.tooth_number_fdi::text || '-' || upper(substring(r.id::text, 1, 8)), r.organization_id, r.id, '{"matchedSource":"implant_installations"}'::jsonb, NULL);
		IF r.serial_number IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('warranty_certificate', r.serial_number, r.organization_id, r.id, '{"matchedSource":"implant_installations"}'::jsonb, NULL);
		END IF;
		IF r.lot_number IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('warranty_certificate', r.lot_number, r.organization_id, r.id, '{"matchedSource":"implant_installations"}'::jsonb, NULL);
		END IF;
	END LOOP;

	FOR r IN SELECT id, organization_id, certificate_number, expires_at FROM warranty_certificates LOOP
		PERFORM public.dente_upsert_public_route_index('warranty_certificate', r.certificate_number, r.organization_id, r.id, '{"matchedSource":"warranty_certificates"}'::jsonb, r.expires_at);
	END LOOP;

	FOR r IN SELECT code, organization_id, appointment_id, action, expires_at FROM appointment_action_codes LOOP
		PERFORM public.dente_upsert_public_route_index('appointment_action_code', r.code, r.organization_id, r.appointment_id, jsonb_build_object('action', r.action), r.expires_at);
	END LOOP;

	FOR r IN SELECT id, organization_id, order_id FROM sberbank_transactions LOOP
		PERFORM public.dente_upsert_public_route_index('sber_order', r.order_id, r.organization_id, r.id, '{"source":"sberbankTransactions"}'::jsonb, NULL);
		PERFORM public.dente_upsert_public_route_index('sbp_operation', r.order_id, r.organization_id, r.id, '{"source":"sberbankTransactions"}'::jsonb, NULL);
	END LOOP;

	FOR r IN SELECT id, organization_id, client_mutation_id FROM payments WHERE client_mutation_id LIKE 'sbp:%' LOOP
		PERFORM public.dente_upsert_public_route_index('sbp_operation', r.client_mutation_id, r.organization_id, r.id, '{"source":"payments"}'::jsonb, NULL);
		PERFORM public.dente_upsert_public_route_index('sbp_operation', substring(r.client_mutation_id FROM 5), r.organization_id, r.id, '{"source":"payments"}'::jsonb, NULL);
	END LOOP;

	FOR r IN SELECT id, organization_id, clinic_external_id FROM medflex_integrations LOOP
		PERFORM public.dente_upsert_public_route_index('medflex_clinic', r.clinic_external_id, r.organization_id, r.id, '{}'::jsonb, NULL);
	END LOOP;

	FOR r IN SELECT id, organization_id, bot_id FROM dente_max_bot_configs WHERE bot_id IS NOT NULL LOOP
		PERFORM public.dente_upsert_public_route_index('max_bot', r.bot_id, r.organization_id, r.id, '{}'::jsonb, NULL);
	END LOOP;

	FOR r IN SELECT id, organization_id, webhook_verify_token, phone_number_id FROM dente_whatsapp_bot_configs LOOP
		IF r.webhook_verify_token IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('whatsapp_verify_token', r.webhook_verify_token, r.organization_id, r.id, '{}'::jsonb, NULL);
		END IF;
		IF r.phone_number_id IS NOT NULL THEN
			PERFORM public.dente_upsert_public_route_index('whatsapp_phone_number_id', r.phone_number_id, r.organization_id, r.id, '{}'::jsonb, NULL);
		END IF;
	END LOOP;

	FOR r IN SELECT id, organization_id, token_hash, expires_at FROM portal_revoked_tokens WHERE expires_at > now() LOOP
		PERFORM public.dente_upsert_public_route_index('portal_revoked_token', r.token_hash, r.organization_id, r.id, jsonb_build_object('revokedTokenHash', r.token_hash), r.expires_at);
	END LOOP;
END $$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. HARDEN FORCE RLS + tenant_isolation ON 15 LEGACY TENANT TABLES
--    (Matches 0000_canonical_baseline.sql on pre-squash upgraded PG18 DBs)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
	v_tbl text;
	v_tables text[] := ARRAY[
		'cash_box_shifts',
		'cash_boxes',
		'cash_expense_reasons',
		'cash_operations',
		'doctor_payroll_statements',
		'installment_contracts',
		'installment_tranches',
		'procedure_tech_cards',
		'stock_batches',
		'sync_entity_vectors',
		'sync_idempotency_records',
		'treatment_consumable_deductions',
		'treatment_consumables',
		'treatment_plan_price_freeze_tokens',
		'warehouses'
	];
BEGIN
	FOREACH v_tbl IN ARRAY v_tables LOOP
		EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_tbl);
		EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', v_tbl);
		EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation" ON %I', v_tbl);
		EXECUTE format(
			'CREATE POLICY "tenant_isolation" ON %I USING (current_setting(''app.superuser_bypass'', true) = ''on'' OR "organization_id" = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid) WITH CHECK ("organization_id" = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid)',
			v_tbl
		);
	END LOOP;
END $$;

