-- Wave V3-B2: Digital Dental Lab B2B Exchange (ЗТЛ-обмен, 152-ФЗ обезличивание,
-- потоковый CAD-обмен, акты сверки с учётом закрытых периодов и SLA-контроль)
-- 100% PG18 + FORCE ROW LEVEL SECURITY + public_route_index sync

CREATE TABLE IF NOT EXISTS "dental_lab_partners" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"legal_name" text,
	"inn" text,
	"contact_name" text,
	"contact_phone" text,
	"contact_email" text,
	"default_sla_days" integer NOT NULL DEFAULT 5,
	"anonymize_patient_fio" boolean NOT NULL DEFAULT true,
	"catalog_prices_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"status" text NOT NULL DEFAULT 'active',
	"notes" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "dental_lab_partners_sla_days_chk" CHECK ("default_sla_days" >= 0 AND "default_sla_days" <= 365),
	CONSTRAINT "dental_lab_partners_status_chk" CHECK ("status" IN ('active', 'paused', 'archived'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dental_lab_partners_org_idx"
	ON "dental_lab_partners" ("organization_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dental_lab_partners_org_status_idx"
	ON "dental_lab_partners" ("organization_id", "status");--> statement-breakpoint

ALTER TABLE "dental_lab_partners" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dental_lab_partners" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "dental_lab_partners";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "dental_lab_partners"
	USING (
		CASE
			WHEN coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			THEN "organization_id" = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			THEN "organization_id" = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_partner_access_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"lab_partner_id" uuid NOT NULL REFERENCES "dental_lab_partners"("id") ON DELETE CASCADE,
	"token_hash" text NOT NULL UNIQUE,
	"token_prefix" text NOT NULL,
	"label" text NOT NULL,
	"scopes" text[] NOT NULL DEFAULT ARRAY['orders:read', 'orders:write', 'cad:read', 'cad:write']::text[],
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_partner_access_tokens_org_idx"
	ON "lab_partner_access_tokens" ("organization_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_partner_access_tokens_partner_idx"
	ON "lab_partner_access_tokens" ("organization_id", "lab_partner_id");--> statement-breakpoint

ALTER TABLE "lab_partner_access_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lab_partner_access_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "lab_partner_access_tokens";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "lab_partner_access_tokens"
	USING (
		CASE
			WHEN coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			THEN "organization_id" = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			THEN "organization_id" = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_settlement_acts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"lab_partner_id" uuid NOT NULL REFERENCES "dental_lab_partners"("id") ON DELETE RESTRICT,
	"act_number" text NOT NULL,
	"period_ym" text NOT NULL,
	"posting_period_ym" text NOT NULL,
	"status" text NOT NULL DEFAULT 'draft',
	"orders_count" integer NOT NULL DEFAULT 0,
	"warranty_revisions_count" integer NOT NULL DEFAULT 0,
	"gross_cost_kopecks" bigint NOT NULL DEFAULT 0,
	"warranty_deduction_kopecks" bigint NOT NULL DEFAULT 0,
	"net_payable_kopecks" bigint NOT NULL DEFAULT 0,
	"bank_statement_tx_id" uuid REFERENCES "bank_statement_transactions"("id") ON DELETE SET NULL,
	"approved_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"approved_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"dispute_reason" text,
	"notes" text,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "lab_settlement_acts_period_ym_chk" CHECK ("period_ym" ~ '^\d{4}-\d{2}$'),
	CONSTRAINT "lab_settlement_acts_posting_period_ym_chk" CHECK ("posting_period_ym" ~ '^\d{4}-\d{2}$'),
	CONSTRAINT "lab_settlement_acts_status_chk" CHECK ("status" IN ('draft', 'sent_to_lab', 'disputed', 'approved', 'paid')),
	CONSTRAINT "lab_settlement_acts_counts_chk" CHECK ("orders_count" >= 0 AND "warranty_revisions_count" >= 0),
	CONSTRAINT "lab_settlement_acts_amounts_chk" CHECK (
		"gross_cost_kopecks" >= 0
		AND "warranty_deduction_kopecks" >= 0
		AND "net_payable_kopecks" >= 0
		AND "net_payable_kopecks" = ("gross_cost_kopecks" - "warranty_deduction_kopecks")
	)
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "lab_settlement_acts_org_act_number_uniq"
	ON "lab_settlement_acts" ("organization_id", "act_number");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_settlement_acts_org_partner_period_idx"
	ON "lab_settlement_acts" ("organization_id", "lab_partner_id", "period_ym");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_settlement_acts_org_status_idx"
	ON "lab_settlement_acts" ("organization_id", "status");--> statement-breakpoint

ALTER TABLE "lab_settlement_acts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lab_settlement_acts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "lab_settlement_acts";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "lab_settlement_acts"
	USING (
		CASE
			WHEN coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			THEN "organization_id" = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			THEN "organization_id" = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_order_revisions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"lab_order_id" uuid NOT NULL REFERENCES "lab_orders"("id") ON DELETE CASCADE,
	"lab_partner_id" uuid REFERENCES "dental_lab_partners"("id") ON DELETE SET NULL,
	"revision_number" integer NOT NULL,
	"stage" text NOT NULL,
	"fault_party" text NOT NULL DEFAULT 'none',
	"delta_cost_kopecks" bigint NOT NULL DEFAULT 0,
	"cad_file_asset_id" uuid,
	"cad_storage_key" text,
	"cad_file_name" text,
	"cad_file_format" text,
	"cad_file_size_bytes" bigint,
	"cad_sha256" text,
	"comment" text,
	"actor_kind" text NOT NULL DEFAULT 'clinic_staff',
	"actor_id" uuid,
	"settled_act_id" uuid REFERENCES "lab_settlement_acts"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "lab_order_revisions_number_chk" CHECK ("revision_number" >= 1),
	CONSTRAINT "lab_order_revisions_stage_chk" CHECK ("stage" IN ('initial', 'try_in', 'correction', 'remake_warranty')),
	CONSTRAINT "lab_order_revisions_fault_party_chk" CHECK ("fault_party" IN ('none', 'lab', 'clinic_doctor', 'patient')),
	CONSTRAINT "lab_order_revisions_warranty_lab_zero_chk" CHECK (NOT ("stage" = 'remake_warranty' AND "fault_party" = 'lab' AND "delta_cost_kopecks" <> 0)),
	CONSTRAINT "lab_order_revisions_actor_kind_chk" CHECK ("actor_kind" IN ('clinic_staff', 'lab_partner'))
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "lab_order_revisions_order_rev_uniq"
	ON "lab_order_revisions" ("lab_order_id", "revision_number");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_order_revisions_org_order_idx"
	ON "lab_order_revisions" ("organization_id", "lab_order_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_order_revisions_org_act_idx"
	ON "lab_order_revisions" ("organization_id", "settled_act_id");--> statement-breakpoint

ALTER TABLE "lab_order_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lab_order_revisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "lab_order_revisions";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "lab_order_revisions"
	USING (
		CASE
			WHEN coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			THEN "organization_id" = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	)
	WITH CHECK (
		CASE
			WHEN coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
			THEN "organization_id" = current_setting('app.current_tenant', true)::uuid
			ELSE false
		END
	);--> statement-breakpoint

ALTER TABLE "lab_orders"
	ADD COLUMN IF NOT EXISTS "lab_partner_id" uuid REFERENCES "dental_lab_partners"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lab_orders"
	ADD COLUMN IF NOT EXISTS "linked_appointment_id" uuid REFERENCES "appointments"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "lab_orders"
	ADD COLUMN IF NOT EXISTS "settled_act_id" uuid REFERENCES "lab_settlement_acts"("id") ON DELETE SET NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lab_orders_org_lab_partner_idx"
	ON "lab_orders" ("organization_id", "lab_partner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_orders_org_linked_appointment_idx"
	ON "lab_orders" ("organization_id", "linked_appointment_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_orders_org_settled_act_idx"
	ON "lab_orders" ("organization_id", "settled_act_id");--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_lab_partner_access_tokens()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
	IF TG_OP = 'DELETE' THEN
		PERFORM public.dente_remove_public_route_index('lab_partner_token', OLD.token_hash, OLD.organization_id);
		RETURN OLD;
	END IF;

	IF TG_OP = 'UPDATE' AND (OLD.token_hash IS DISTINCT FROM NEW.token_hash OR OLD.organization_id IS DISTINCT FROM NEW.organization_id) THEN
		PERFORM public.dente_remove_public_route_index('lab_partner_token', OLD.token_hash, OLD.organization_id);
	END IF;

	IF NEW.revoked_at IS NOT NULL THEN
		PERFORM public.dente_remove_public_route_index('lab_partner_token', NEW.token_hash, NEW.organization_id);
	ELSE
		PERFORM public.dente_upsert_public_route_index(
			'lab_partner_token',
			NEW.token_hash,
			NEW.organization_id,
			NEW.id,
			jsonb_build_object('labPartnerId', NEW.lab_partner_id),
			NEW.expires_at
		);
	END IF;

	RETURN NEW;
END;
$function$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_sync_pri_lab_partner_access_tokens" ON "lab_partner_access_tokens";--> statement-breakpoint
CREATE TRIGGER "trg_sync_pri_lab_partner_access_tokens"
	AFTER INSERT OR UPDATE OR DELETE ON "lab_partner_access_tokens"
	FOR EACH ROW
	EXECUTE FUNCTION public.dente_sync_pri_lab_partner_access_tokens();--> statement-breakpoint

DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "dental_lab_partners", "lab_partner_access_tokens", "lab_settlement_acts", "lab_order_revisions" TO dente_rls_tester';
	END IF;
END $$;
