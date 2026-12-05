-- Волна V3-B4: Агрегаторы записи (6 каналов), Automated DMS Clearinghouse, Корпоративные B2B-договоры и СНГ-мультивалютность

CREATE TABLE IF NOT EXISTS "booking_channel_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE CASCADE,
	"channel_code" text NOT NULL,
	"external_clinic_id" text NOT NULL,
	"secret_vault_key" text,
	"commission_model" text DEFAULT 'none' NOT NULL,
	"commission_value" integer DEFAULT 0 NOT NULL,
	"slot_horizon_days" integer DEFAULT 30 NOT NULL,
	"is_enabled" boolean DEFAULT false NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_booking_channel_connections_code" CHECK ("channel_code" IN ('prodoctorov_medflex', 'sberhealth', 'napopravku', 'yandex_maps', '2gis', 'dente_widget')),
	CONSTRAINT "chk_booking_channel_connections_comm_model" CHECK ("commission_model" IN ('none', 'fixed_per_visit', 'percent_first_visit')),
	CONSTRAINT "chk_booking_channel_connections_comm_val_nonneg" CHECK ("commission_value" >= 0),
	CONSTRAINT "chk_booking_channel_connections_horizon_range" CHECK ("slot_horizon_days" >= 1 AND "slot_horizon_days" <= 365),
	CONSTRAINT "booking_channel_connections_org_clinic_channel_uniq" UNIQUE ("organization_id", "clinic_id", "channel_code")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_booking_channel_connections_org_enabled"
	ON "booking_channel_connections" ("organization_id", "is_enabled", "channel_code");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "external_booking_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"channel_code" text NOT NULL,
	"external_booking_id" text NOT NULL,
	"appointment_id" uuid NOT NULL REFERENCES "appointments"("id") ON DELETE CASCADE,
	"attributed_commission_kopecks" bigint DEFAULT 0 NOT NULL,
	"last_synced_status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_external_booking_links_code" CHECK ("channel_code" IN ('prodoctorov_medflex', 'sberhealth', 'napopravku', 'yandex_maps', '2gis', 'dente_widget')),
	CONSTRAINT "chk_external_booking_links_commission_nonneg" CHECK ("attributed_commission_kopecks" >= 0),
	CONSTRAINT "external_booking_links_org_channel_booking_uniq" UNIQUE ("organization_id", "channel_code", "external_booking_id")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_external_booking_links_org_appointment"
	ON "external_booking_links" ("organization_id", "appointment_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "dms_coverage_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"guarantee_letter_id" uuid NOT NULL REFERENCES "dms_guarantee_letters"("id") ON DELETE CASCADE,
	"rule_kind" text NOT NULL,
	"code_pattern" text,
	"co_pay_bps" integer,
	"max_qty" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_dms_coverage_rules_kind" CHECK ("rule_kind" IN ('allow_804n_prefix', 'exclude_804n_prefix', 'allow_icd10_prefix', 'exclude_icd10_prefix', 'co_pay_bps')),
	CONSTRAINT "chk_dms_coverage_rules_copay_bps" CHECK ("co_pay_bps" IS NULL OR ("co_pay_bps" >= 0 AND "co_pay_bps" <= 10000)),
	CONSTRAINT "chk_dms_coverage_rules_max_qty" CHECK ("max_qty" IS NULL OR "max_qty" > 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dms_coverage_rules_org_letter"
	ON "dms_coverage_rules" ("organization_id", "guarantee_letter_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "corporate_service_contracts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"company_name" text NOT NULL,
	"company_inn" text,
	"deposit_balance_kopecks" bigint DEFAULT 0 NOT NULL,
	"default_employee_limit_kopecks" bigint,
	"default_copay_company_bps" integer DEFAULT 10000 NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_corporate_contracts_deposit_nonneg" CHECK ("deposit_balance_kopecks" >= 0),
	CONSTRAINT "chk_corporate_contracts_copay_bps" CHECK ("default_copay_company_bps" BETWEEN 0 AND 10000),
	CONSTRAINT "chk_corporate_contracts_employee_limit_nonneg" CHECK ("default_employee_limit_kopecks" IS NULL OR "default_employee_limit_kopecks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_corporate_service_contracts_org_active"
	ON "corporate_service_contracts" ("organization_id", "is_active", "valid_to");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "corporate_contract_members" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"contract_id" uuid NOT NULL REFERENCES "corporate_service_contracts"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
	"personal_limit_kopecks" bigint,
	"spent_kopecks" bigint DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_corporate_contract_members_spent_nonneg" CHECK ("spent_kopecks" >= 0),
	CONSTRAINT "chk_corporate_contract_members_limit_nonneg" CHECK ("personal_limit_kopecks" IS NULL OR "personal_limit_kopecks" >= 0),
	CONSTRAINT "corporate_contract_members_org_contract_patient_uniq" UNIQUE ("organization_id", "contract_id", "patient_id")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_corporate_contract_members_org_patient"
	ON "corporate_contract_members" ("organization_id", "patient_id", "is_active");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "currency_exchange_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"base_currency" varchar(3) NOT NULL,
	"quote_currency" varchar(3) NOT NULL,
	"rate_micros" bigint NOT NULL,
	"effective_date" date NOT NULL,
	"source_code" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_currency_exchange_rate_pos" CHECK ("rate_micros" > 0),
	CONSTRAINT "chk_currency_exchange_base_cis" CHECK ("base_currency" IN ('RUB', 'KZT', 'BYN', 'UZS', 'AMD')),
	CONSTRAINT "chk_currency_exchange_quote_cis" CHECK ("quote_currency" IN ('RUB', 'KZT', 'BYN', 'UZS', 'AMD')),
	CONSTRAINT "currency_exchange_snapshots_org_pair_date_uniq" UNIQUE ("organization_id", "base_currency", "quote_currency", "effective_date")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_currency_exchange_snapshots_org_date"
	ON "currency_exchange_snapshots" ("organization_id", "effective_date" DESC);--> statement-breakpoint

-- СНГ-мультивалютность и профиль регулирования на таблице organizations
ALTER TABLE "organizations"
	ADD COLUMN IF NOT EXISTS "currency_code" varchar(3) DEFAULT 'RUB' NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations"
	ADD COLUMN IF NOT EXISTS "minor_unit_digits" smallint DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations"
	ADD COLUMN IF NOT EXISTS "display_fraction_digits" smallint DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations"
	ADD COLUMN IF NOT EXISTS "regulatory_profile" text DEFAULT 'rf_323fz' NOT NULL;--> statement-breakpoint

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_currency_code') THEN
		ALTER TABLE "organizations"
			ADD CONSTRAINT "chk_organizations_currency_code"
			CHECK ("currency_code" IN ('RUB', 'KZT', 'BYN', 'UZS', 'AMD'));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_minor_unit_digits') THEN
		ALTER TABLE "organizations"
			ADD CONSTRAINT "chk_organizations_minor_unit_digits"
			CHECK ("minor_unit_digits" IN (0, 2));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_display_fraction_digits') THEN
		ALTER TABLE "organizations"
			ADD CONSTRAINT "chk_organizations_display_fraction_digits"
			CHECK ("display_fraction_digits" IN (0, 2));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_regulatory_profile') THEN
		ALTER TABLE "organizations"
			ADD CONSTRAINT "chk_organizations_regulatory_profile"
			CHECK ("regulatory_profile" IN ('rf_323fz', 'kz_mz', 'by_mz', 'uz_mz', 'am_mz', 'custom'));
	END IF;
END $$;--> statement-breakpoint

-- Триггер синхронизации booking_channel_connections -> public_route_index (zero superuser bypass на вебхуках)
CREATE OR REPLACE FUNCTION public.dente_sync_pri_booking_channel_connections()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
	v_old_token text;
	v_new_token text;
BEGIN
	IF TG_OP = 'DELETE' THEN
		v_old_token := OLD.channel_code || ':' || btrim(coalesce(OLD.external_clinic_id, ''));
		PERFORM public.dente_remove_public_route_index('booking_channel_clinic', v_old_token, OLD.organization_id);
		RETURN OLD;
	END IF;

	v_old_token := OLD.channel_code || ':' || btrim(coalesce(OLD.external_clinic_id, ''));
	v_new_token := NEW.channel_code || ':' || btrim(coalesce(NEW.external_clinic_id, ''));

	IF TG_OP = 'UPDATE' AND (v_old_token IS DISTINCT FROM v_new_token OR OLD.organization_id IS DISTINCT FROM NEW.organization_id) THEN
		PERFORM public.dente_remove_public_route_index('booking_channel_clinic', v_old_token, OLD.organization_id);
	END IF;

	IF NEW.is_enabled IS TRUE AND btrim(coalesce(NEW.external_clinic_id, '')) <> '' THEN
		PERFORM public.dente_upsert_public_route_index(
			'booking_channel_clinic',
			v_new_token,
			NEW.organization_id,
			NEW.clinic_id,
			jsonb_build_object(
				'channelCode', NEW.channel_code,
				'externalClinicId', btrim(NEW.external_clinic_id),
				'connectionId', NEW.id,
				'clinicId', NEW.clinic_id
			),
			NULL
		);
	ELSE
		PERFORM public.dente_remove_public_route_index('booking_channel_clinic', v_new_token, NEW.organization_id);
	END IF;

	RETURN NEW;
END;
$function$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_dente_sync_pri_booking_channel_connections" ON "public"."booking_channel_connections";--> statement-breakpoint
CREATE TRIGGER "trg_dente_sync_pri_booking_channel_connections"
	AFTER INSERT OR UPDATE OR DELETE ON "public"."booking_channel_connections"
	FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_booking_channel_connections();--> statement-breakpoint

-- ENABLE + FORCE ROW LEVEL SECURITY + tenant_isolation на всех 6 новых таблицах V3-B4
ALTER TABLE "public"."booking_channel_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."booking_channel_connections" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."booking_channel_connections";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."booking_channel_connections"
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

ALTER TABLE "public"."external_booking_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."external_booking_links" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."external_booking_links";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."external_booking_links"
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

ALTER TABLE "public"."dms_coverage_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."dms_coverage_rules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."dms_coverage_rules";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."dms_coverage_rules"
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

ALTER TABLE "public"."corporate_service_contracts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."corporate_service_contracts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."corporate_service_contracts";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."corporate_service_contracts"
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

ALTER TABLE "public"."corporate_contract_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."corporate_contract_members" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."corporate_contract_members";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."corporate_contract_members"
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

ALTER TABLE "public"."currency_exchange_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."currency_exchange_snapshots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."currency_exchange_snapshots";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."currency_exchange_snapshots"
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
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."booking_channel_connections" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."external_booking_links" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."dms_coverage_rules" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."corporate_service_contracts" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."corporate_contract_members" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."currency_exchange_snapshots" TO dente_rls_tester;
	END IF;
END $$;
