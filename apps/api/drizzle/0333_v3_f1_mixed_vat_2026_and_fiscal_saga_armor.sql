-- Horizon-V3F1: Mixed VAT 2026 (5%/7%/22%), 54-FZ Line Allocations & PaymentFiscalSaga Armor
-- Strictly PG18, BIGINT kopecks, ENABLE + FORCE ROW LEVEL SECURITY, GRANT to dente_rls_tester

CREATE TABLE IF NOT EXISTS "clinic_tax_profiles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "clinics"("id") ON DELETE CASCADE,
	"tax_system" text NOT NULL,
	"usn_vat_regime" text DEFAULT 'exempt' NOT NULL,
	"medical_vat_exempt" boolean DEFAULT true NOT NULL,
	"retail_default_vat_rate" text DEFAULT 'vat_none' NOT NULL,
	"rounding_policy" text DEFAULT 'hamilton_hare_kopecks' NOT NULL,
	"effective_from" date DEFAULT CURRENT_DATE NOT NULL,
	"effective_to" date,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ctp_tax_system" CHECK ("tax_system" IN ('osn', 'usn_income', 'usn_income_expense', 'eshn', 'patent')),
	CONSTRAINT "chk_ctp_usn_vat_regime" CHECK ("usn_vat_regime" IN ('exempt', 'usn_5', 'usn_7', 'standard_10_22', 'standard_10_20')),
	CONSTRAINT "chk_ctp_retail_vat_rate" CHECK ("retail_default_vat_rate" IN ('vat_none', 'vat_0', 'vat_5', 'vat_7', 'vat_10', 'vat_20', 'vat_22', 'vat_5_105', 'vat_7_107', 'vat_10_110', 'vat_20_120', 'vat_22_122')),
	CONSTRAINT "chk_ctp_effective_window" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clinic_tax_profiles_lookup" ON "clinic_tax_profiles" ("organization_id", "clinic_id", "effective_from" DESC);
--> statement-breakpoint
ALTER TABLE "clinic_tax_profiles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "clinic_tax_profiles" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "clinic_tax_profiles";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "clinic_tax_profiles"
	USING (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	)
	WITH CHECK (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	);
--> statement-breakpoint
ALTER TABLE "service_catalog_items" ADD COLUMN IF NOT EXISTS "fiscal_category" text DEFAULT 'medical_service' NOT NULL;
--> statement-breakpoint
ALTER TABLE "service_catalog_items" ADD COLUMN IF NOT EXISTS "vat_rate_override" text;
--> statement-breakpoint
ALTER TABLE "service_catalog_items" ADD COLUMN IF NOT EXISTS "allow_check_discount" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "service_catalog_items" ADD COLUMN IF NOT EXISTS "is_medical_tax_deductible" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "fiscal_category" text DEFAULT 'medical_service' NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "allow_check_discount" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "is_medical_tax_deductible" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "tax_deduction_code" text;
--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "marking_code" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payment_fiscal_line_allocations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"payment_id" uuid NOT NULL REFERENCES "payments"("id") ON DELETE CASCADE,
	"invoice_id" uuid REFERENCES "patient_invoices"("id") ON DELETE SET NULL,
	"invoice_item_id" uuid REFERENCES "invoice_items"("id") ON DELETE SET NULL,
	"fiscal_receipt_queue_id" uuid REFERENCES "fiscal_receipt_queue"("id") ON DELETE SET NULL,
	"receipt_role" text NOT NULL,
	"item_name" text NOT NULL,
	"fiscal_category" text DEFAULT 'medical_service' NOT NULL,
	"is_medical_tax_deductible" boolean DEFAULT true NOT NULL,
	"tax_deduction_code" text,
	"vat_rate" text NOT NULL,
	"quantity_milli" integer DEFAULT 1000 NOT NULL,
	"unit_price_kopecks" bigint NOT NULL,
	"line_gross_kopecks" bigint NOT NULL,
	"line_discount_kopecks" bigint DEFAULT 0 NOT NULL,
	"line_bonus_kopecks" bigint DEFAULT 0 NOT NULL,
	"line_net_kopecks" bigint NOT NULL,
	"vat_amount_kopecks" bigint DEFAULT 0 NOT NULL,
	"cash_kopecks" bigint DEFAULT 0 NOT NULL,
	"card_kopecks" bigint DEFAULT 0 NOT NULL,
	"sbp_kopecks" bigint DEFAULT 0 NOT NULL,
	"advance_kopecks" bigint DEFAULT 0 NOT NULL,
	"credit_kopecks" bigint DEFAULT 0 NOT NULL,
	"refunded_cash_kopecks" bigint DEFAULT 0 NOT NULL,
	"refunded_card_kopecks" bigint DEFAULT 0 NOT NULL,
	"refunded_sbp_kopecks" bigint DEFAULT 0 NOT NULL,
	"refunded_advance_kopecks" bigint DEFAULT 0 NOT NULL,
	"refunded_credit_kopecks" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pfla_receipt_role" CHECK ("receipt_role" IN ('sell', 'sell_return', 'sell_correction', 'sell_return_correction')),
	CONSTRAINT "chk_pfla_fiscal_category" CHECK ("fiscal_category" IN ('medical_service', 'retail_goods', 'marked_goods', 'advance_deposit', 'lab_work')),
	CONSTRAINT "chk_pfla_vat_rate" CHECK ("vat_rate" IN ('vat_none', 'vat_0', 'vat_5', 'vat_7', 'vat_10', 'vat_20', 'vat_22', 'vat_5_105', 'vat_7_107', 'vat_10_110', 'vat_20_120', 'vat_22_122')),
	CONSTRAINT "chk_pfla_tenders_equal_net" CHECK ("cash_kopecks" + "card_kopecks" + "sbp_kopecks" + "advance_kopecks" + "credit_kopecks" = "line_net_kopecks"),
	CONSTRAINT "chk_pfla_refund_within_paid" CHECK (
		"refunded_cash_kopecks" <= "cash_kopecks"
		AND "refunded_card_kopecks" <= "card_kopecks"
		AND "refunded_sbp_kopecks" <= "sbp_kopecks"
		AND "refunded_advance_kopecks" <= "advance_kopecks"
		AND "refunded_credit_kopecks" <= "credit_kopecks"
	),
	CONSTRAINT "chk_pfla_non_negative" CHECK (
		"quantity_milli" > 0
		AND "unit_price_kopecks" >= 0
		AND "line_gross_kopecks" >= 0
		AND "line_discount_kopecks" >= 0
		AND "line_bonus_kopecks" >= 0
		AND "line_net_kopecks" >= 0
		AND "vat_amount_kopecks" >= 0
		AND "cash_kopecks" >= 0
		AND "card_kopecks" >= 0
		AND "sbp_kopecks" >= 0
		AND "advance_kopecks" >= 0
		AND "credit_kopecks" >= 0
		AND "refunded_cash_kopecks" >= 0
		AND "refunded_card_kopecks" >= 0
		AND "refunded_sbp_kopecks" >= 0
		AND "refunded_advance_kopecks" >= 0
		AND "refunded_credit_kopecks" >= 0
	)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pfla_org_payment" ON "payment_fiscal_line_allocations" ("organization_id", "payment_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pfla_org_invoice" ON "payment_fiscal_line_allocations" ("organization_id", "invoice_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pfla_org_invoice_item" ON "payment_fiscal_line_allocations" ("organization_id", "invoice_item_id");
--> statement-breakpoint
ALTER TABLE "payment_fiscal_line_allocations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_fiscal_line_allocations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "payment_fiscal_line_allocations";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "payment_fiscal_line_allocations"
	USING (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	)
	WITH CHECK (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fiscal_saga_attempts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"payment_saga_id" uuid REFERENCES "payment_execution_sagas"("id") ON DELETE SET NULL,
	"invoice_id" uuid REFERENCES "patient_invoices"("id") ON DELETE SET NULL,
	"payment_id" uuid REFERENCES "payments"("id") ON DELETE SET NULL,
	"fiscal_receipt_queue_id" uuid REFERENCES "fiscal_receipt_queue"("id") ON DELETE SET NULL,
	"operation_type" text NOT NULL,
	"attempt_epoch" integer DEFAULT 1 NOT NULL,
	"external_request_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"state" text NOT NULL,
	"expected_fn_serial" text,
	"last_known_fd_before_send" integer,
	"confirmed_fn_number" text,
	"confirmed_fd_number" integer,
	"confirmed_fpd" text,
	"confirmed_fiscal_sign" text,
	"matched_by" text,
	"receipt_total_kopecks" bigint NOT NULL,
	"payload_sha256" text NOT NULL,
	"receipt_payload_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_code" text,
	"error_message" text,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "uq_fiscal_saga_external_request_id" UNIQUE ("external_request_id"),
	CONSTRAINT "chk_fsa_operation_type" CHECK ("operation_type" IN ('sell', 'sell_return', 'sell_correction', 'sell_return_correction')),
	CONSTRAINT "chk_fsa_state" CHECK ("state" IN ('INITIATED', 'LOCAL_RESERVED', 'EXTERNAL_PENDING', 'KKT_UNKNOWN_TIMEOUT', 'FN_ARCHIVE_PROBED', 'FISCAL_CONFIRMED', 'SELF_CORRECTION_ISSUED', 'FAILED_REVERSIBLE', 'DEAD_LETTER_NEEDS_OPERATOR')),
	CONSTRAINT "chk_fsa_matched_by" CHECK ("matched_by" IS NULL OR "matched_by" IN ('atol_uuid_get', 'fn_archive_0xff0a', 'direct_sync_reply', 'manual_operator_correction', 'correction_receipt')),
	CONSTRAINT "chk_fsa_total_non_negative" CHECK ("receipt_total_kopecks" >= 0 AND "attempt_epoch" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_fiscal_saga_active_invoice"
	ON "fiscal_saga_attempts" ("organization_id", "invoice_id", "operation_type")
	WHERE "invoice_id" IS NOT NULL AND "state" IN ('INITIATED', 'LOCAL_RESERVED', 'EXTERNAL_PENDING', 'KKT_UNKNOWN_TIMEOUT');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_fsa_org_state" ON "fiscal_saga_attempts" ("organization_id", "state", "updated_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_fsa_org_payment" ON "fiscal_saga_attempts" ("organization_id", "payment_id");
--> statement-breakpoint
ALTER TABLE "fiscal_saga_attempts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "fiscal_saga_attempts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "fiscal_saga_attempts";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "fiscal_saga_attempts"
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
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "clinic_tax_profiles" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "payment_fiscal_line_allocations" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "fiscal_saga_attempts" TO "dente_rls_tester";
	END IF;
END $$;
