-- Wave B8 (DDL 0315): Statutory DMS Claims Billing Registries (`dms_billing_registries`,
-- `dms_registry_items`) with MEE defect tracking & bank statement reconciliation,
-- and Offline Ed25519 Licensing / SaaS Subscriptions (`organization_subscriptions`).

-- 1. Реестры счетов СМО по ДМС (`dms_billing_registries`)
CREATE TABLE IF NOT EXISTS "dms_billing_registries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"clinic_id" uuid,
	"contract_id" uuid,
	"insurer_key" text DEFAULT 'custom' NOT NULL,
	"insurer_name" text NOT NULL,
	"insurer_inn" text DEFAULT '' NOT NULL,
	"registry_number" text NOT NULL,
	"period_start" text NOT NULL,
	"period_end" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"items_count" integer DEFAULT 0 NOT NULL,
	"total_gross_kopecks" bigint DEFAULT 0 NOT NULL,
	"total_patient_paid_kopecks" bigint DEFAULT 0 NOT NULL,
	"total_insurer_claimed_kopecks" bigint DEFAULT 0 NOT NULL,
	"total_mee_deducted_kopecks" bigint DEFAULT 0 NOT NULL,
	"total_insurer_accepted_kopecks" bigint DEFAULT 0 NOT NULL,
	"total_paid_kopecks" bigint DEFAULT 0 NOT NULL,
	"bank_statement_id" uuid,
	"bank_statement_tx_id" uuid,
	"payment_order_number" text,
	"payment_received_at" timestamp with time zone,
	"reconciliation_act_number" text,
	"reconciliation_act_date" text,
	"reconciliation_notes" text DEFAULT '' NOT NULL,
	"submitted_at" timestamp with time zone,
	"reconciled_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dms_billing_registries_status_check"
		CHECK ("status" IN ('draft', 'submitted', 'under_review', 'reconciled', 'disputed', 'paid')),
	CONSTRAINT "uq_dms_billing_registries_org_number"
		UNIQUE ("organization_id", "registry_number"),
	CONSTRAINT "dms_billing_registries_organization_id_organizations_id_fk"
		FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "dms_billing_registries_clinic_id_clinics_id_fk"
		FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	CONSTRAINT "dms_billing_registries_contract_id_insurance_contracts_id_fk"
		FOREIGN KEY ("contract_id") REFERENCES "public"."insurance_contracts"("id") ON DELETE SET NULL,
	CONSTRAINT "dms_billing_registries_bank_statement_id_bank_statements_id_fk"
		FOREIGN KEY ("bank_statement_id") REFERENCES "public"."bank_statements"("id") ON DELETE SET NULL,
	CONSTRAINT "dms_billing_registries_bank_statement_tx_id_bank_tx_id_fk"
		FOREIGN KEY ("bank_statement_tx_id") REFERENCES "public"."bank_statement_transactions"("id") ON DELETE SET NULL,
	CONSTRAINT "dms_billing_registries_created_by_user_id_users_id_fk"
		FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dms_billing_registries_org_status_period"
	ON "dms_billing_registries" ("organization_id", "status", "period_start");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dms_billing_registries_org_contract"
	ON "dms_billing_registries" ("organization_id", "contract_id");--> statement-breakpoint

ALTER TABLE "dms_billing_registries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dms_billing_registries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "dms_billing_registries";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "dms_billing_registries"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- 2. Позиции реестров ДМС и дефектура МЭЭ (`dms_registry_items`)
CREATE TABLE IF NOT EXISTS "dms_registry_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"registry_id" uuid NOT NULL,
	"patient_id" uuid,
	"treatment_item_id" uuid,
	"invoice_id" uuid,
	"guarantee_letter_id" uuid,
	"doctor_user_id" uuid,
	"source_key" text NOT NULL,
	"service_date" text NOT NULL,
	"patient_full_name" text NOT NULL,
	"policy_number" text DEFAULT '' NOT NULL,
	"letter_number" text DEFAULT '' NOT NULL,
	"service_code_804n" text DEFAULT '' NOT NULL,
	"service_name" text NOT NULL,
	"diagnosis_mkb10" text DEFAULT '' NOT NULL,
	"tooth_code" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price_kopecks" bigint DEFAULT 0 NOT NULL,
	"total_gross_kopecks" bigint DEFAULT 0 NOT NULL,
	"patient_paid_kopecks" bigint DEFAULT 0 NOT NULL,
	"insurer_claimed_kopecks" bigint DEFAULT 0 NOT NULL,
	"mee_deducted_kopecks" bigint DEFAULT 0 NOT NULL,
	"insurer_accepted_kopecks" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'included' NOT NULL,
	"mee_defect_code" text DEFAULT 'NONE' NOT NULL,
	"mee_defect_reason" text DEFAULT '' NOT NULL,
	"mee_recorded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dms_registry_items_status_check"
		CHECK ("status" IN ('included', 'accepted', 'mee_rejected', 'mee_partial', 'disputed', 'paid')),
	CONSTRAINT "uq_dms_registry_items_org_registry_source"
		UNIQUE ("organization_id", "registry_id", "source_key"),
	CONSTRAINT "dms_registry_items_organization_id_organizations_id_fk"
		FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "dms_registry_items_registry_id_dms_billing_registries_id_fk"
		FOREIGN KEY ("registry_id") REFERENCES "public"."dms_billing_registries"("id") ON DELETE CASCADE,
	CONSTRAINT "dms_registry_items_patient_id_patients_id_fk"
		FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE SET NULL,
	CONSTRAINT "dms_registry_items_treatment_item_id_treatment_items_id_fk"
		FOREIGN KEY ("treatment_item_id") REFERENCES "public"."treatment_items"("id") ON DELETE SET NULL,
	CONSTRAINT "dms_registry_items_invoice_id_patient_invoices_id_fk"
		FOREIGN KEY ("invoice_id") REFERENCES "public"."patient_invoices"("id") ON DELETE SET NULL,
	CONSTRAINT "dms_registry_items_guarantee_letter_id_dms_guarantee_letters_id_fk"
		FOREIGN KEY ("guarantee_letter_id") REFERENCES "public"."dms_guarantee_letters"("id") ON DELETE SET NULL,
	CONSTRAINT "dms_registry_items_doctor_user_id_users_id_fk"
		FOREIGN KEY ("doctor_user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_dms_registry_items_org_registry_treatment"
	ON "dms_registry_items" ("organization_id", "registry_id", "treatment_item_id")
	WHERE "treatment_item_id" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dms_registry_items_org_reg_status"
	ON "dms_registry_items" ("organization_id", "registry_id", "status");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_dms_registry_items_org_patient"
	ON "dms_registry_items" ("organization_id", "patient_id");--> statement-breakpoint

ALTER TABLE "dms_registry_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dms_registry_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "dms_registry_items";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "dms_registry_items"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- 3. Подписки и офлайн Ed25519-сертификаты клиник (`organization_subscriptions`)
CREATE TABLE IF NOT EXISTS "organization_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"plan_tier" text DEFAULT 'small_clinic' NOT NULL,
	"status" text DEFAULT 'trial' NOT NULL,
	"license_id" uuid,
	"signing_key_id" text,
	"max_chairs" integer DEFAULT 3 NOT NULL,
	"max_staff" integer DEFAULT 15 NOT NULL,
	"features_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"monthly_price_kopecks" bigint DEFAULT 0 NOT NULL,
	"issued_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"grace_period_days" integer DEFAULT 14 NOT NULL,
	"grace_ends_at" timestamp with time zone,
	"last_verified_at" timestamp with time zone,
	"last_online_sync_at" timestamp with time zone,
	"offline_certificate_json" jsonb,
	"certificate_sha256" text,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_subscriptions_plan_tier_check"
		CHECK ("plan_tier" IN ('solo', 'small_clinic', 'network', 'enterprise')),
	CONSTRAINT "organization_subscriptions_status_check"
		CHECK ("status" IN ('trial', 'active', 'grace_period', 'expired_soft_warning')),
	CONSTRAINT "uq_organization_subscriptions_org"
		UNIQUE ("organization_id"),
	CONSTRAINT "organization_subscriptions_organization_id_organizations_id_fk"
		FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "organization_subscriptions_updated_by_user_id_users_id_fk"
		FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_organization_subscriptions_status_expires"
	ON "organization_subscriptions" ("status", "expires_at");--> statement-breakpoint

ALTER TABLE "organization_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organization_subscriptions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "organization_subscriptions";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "organization_subscriptions"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);
