-- Wave W18 (DDL 0344): Финансовая броня 2.0 — Two-Phase PaymentFiscalSaga (MINE-27 + 10531<701),
-- 3-branch interbranch clearing ledger + monthly mutual settlement acts (zero Z-report distortion),
-- and streaming bank acquiring reconciliation (RRN + Amount +-0 kop + Date +-1d).
-- Idempotent for repeated execution (npm run db:migrate x2), PG18 native uuidv7(), ON DELETE RESTRICT,
-- BIGINT *kopecks, native DATE/TIMESTAMPTZ, and ENABLE + FORCE ROW LEVEL SECURITY with initPlan.

-- 1. Two-phase PaymentFiscalSaga jobs (Phase 1 local TX -> Phase 2 off-TX KKT/OFD -> Phase 3 short TX commit)
CREATE TABLE IF NOT EXISTS "fiscal_saga_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
	"clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"payment_id" uuid REFERENCES "payments"("id") ON DELETE RESTRICT,
	"invoice_id" uuid REFERENCES "patient_invoices"("id") ON DELETE RESTRICT,
	"idempotency_key" varchar(128) NOT NULL,
	"operation_type" varchar(32) NOT NULL DEFAULT 'income',
	"state" varchar(40) NOT NULL DEFAULT 'LOCAL_RESERVED',
	"attempts" integer NOT NULL DEFAULT 0,
	"last_kkt_error" text,
	"fd_number" varchar(64),
	"fpd" varchar(64),
	"fn_serial" varchar(64),
	"kkt_reg_number" varchar(64),
	"fiscal_receipt_number" varchar(64),
	"receipt_total_kopecks" bigint NOT NULL DEFAULT 0,
	"receipt_payload_jsonb" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"tlv_tags_order_jsonb" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"shift_opened_at" timestamp with time zone,
	"shift_auto_rotated" boolean NOT NULL DEFAULT false,
	"fiscalized_at" timestamp with time zone,
	"next_retry_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_fiscal_saga_jobs_org_idem"
		UNIQUE ("organization_id", "idempotency_key"),
	CONSTRAINT "chk_fiscal_saga_jobs_op"
		CHECK ("operation_type" IN ('income', 'income_return', 'income_correction', 'income_return_correction')),
	CONSTRAINT "chk_fiscal_saga_jobs_state"
		CHECK ("state" IN ('LOCAL_RESERVED', 'KKT_DISPATCHING', 'KKT_UNKNOWN_TIMEOUT', 'FISCAL_CONFIRMED', 'SHIFT_ROTATION_REQUIRED', 'FAILED_REVERSIBLE', 'DEAD_LETTER')),
	CONSTRAINT "chk_fiscal_saga_jobs_total_nonneg"
		CHECK ("receipt_total_kopecks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_fiscal_saga_jobs_org_clinic_state"
	ON "fiscal_saga_jobs" ("organization_id", "clinic_id", "state", "next_retry_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_fiscal_saga_jobs_payment"
	ON "fiscal_saga_jobs" ("organization_id", "payment_id");--> statement-breakpoint

-- 2. Monthly mutual settlement acts (Акт взаимозачёта между филиалами)
CREATE TABLE IF NOT EXISTS "interbranch_clearing_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
	"clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"period_ym" varchar(7) NOT NULL,
	"from_clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"to_clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"act_number" varchar(64) NOT NULL,
	"total_cleared_kopecks" bigint NOT NULL DEFAULT 0,
	"entries_count" integer NOT NULL DEFAULT 0,
	"status" varchar(32) NOT NULL DEFAULT 'draft',
	"settled_at" timestamp with time zone,
	"settled_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
	"notes" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_interbranch_clearing_batches_period"
		CHECK ("period_ym" ~ '^[0-9]{4}-[0-9]{2}$'),
	CONSTRAINT "chk_interbranch_clearing_batches_clinics_diff"
		CHECK ("from_clinic_id" <> "to_clinic_id"),
	CONSTRAINT "chk_interbranch_clearing_batches_status"
		CHECK ("status" IN ('draft', 'settled', 'cancelled')),
	CONSTRAINT "chk_interbranch_clearing_batches_total_nonneg"
		CHECK ("total_cleared_kopecks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_interbranch_clearing_batches_org_period"
	ON "interbranch_clearing_batches" ("organization_id", "period_ym", "status");--> statement-breakpoint

-- 3. Paired A->B->C interbranch clearing ledger (zero distortion to cashbox Z-reports)
CREATE TABLE IF NOT EXISTS "interbranch_clearing_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
	"clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"settlement_group_id" uuid NOT NULL,
	"leg_direction" varchar(16) NOT NULL,
	"from_clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"to_clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"patient_id" uuid REFERENCES "patients"("id") ON DELETE RESTRICT,
	"payment_id" uuid REFERENCES "payments"("id") ON DELETE RESTRICT,
	"amount_kopecks" bigint NOT NULL,
	"kind" varchar(48) NOT NULL,
	"business_date" date NOT NULL,
	"affects_cashbox_z_report" boolean NOT NULL DEFAULT false,
	"settlement_status" varchar(32) NOT NULL DEFAULT 'unsettled',
	"settlement_batch_id" uuid REFERENCES "interbranch_clearing_batches"("id") ON DELETE RESTRICT,
	"settled_at" timestamp with time zone,
	"idempotency_key" varchar(128),
	"memo" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_interbranch_clearing_entries_dir"
		CHECK ("leg_direction" IN ('debit', 'credit')),
	CONSTRAINT "chk_interbranch_clearing_entries_clinics_diff"
		CHECK ("from_clinic_id" <> "to_clinic_id"),
	CONSTRAINT "chk_interbranch_clearing_entries_amount_pos"
		CHECK ("amount_kopecks" > 0),
	CONSTRAINT "chk_interbranch_clearing_entries_kind"
		CHECK ("kind" IN ('cross_branch_advance', 'cross_branch_treatment', 'chain_clearing_hop', 'mutual_offset')),
	CONSTRAINT "chk_interbranch_clearing_entries_no_z_report"
		CHECK ("affects_cashbox_z_report" = false),
	CONSTRAINT "chk_interbranch_clearing_entries_status"
		CHECK ("settlement_status" IN ('unsettled', 'settled', 'reversed'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_interbranch_clearing_entries_org_clinic_date"
	ON "interbranch_clearing_entries" ("organization_id", "clinic_id", "business_date", "settlement_status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_interbranch_clearing_entries_group"
	ON "interbranch_clearing_entries" ("organization_id", "settlement_group_id");--> statement-breakpoint

-- 4. Bank acquiring reconciliation batches (CSV / XLSX / JSON streaming intake)
CREATE TABLE IF NOT EXISTS "acquiring_reconcile_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
	"clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"bank_provider" varchar(64) NOT NULL,
	"source_format" varchar(16) NOT NULL,
	"source_filename" varchar(255) NOT NULL,
	"source_sha256" varchar(64) NOT NULL,
	"reconciliation_date" date NOT NULL,
	"total_rows" integer NOT NULL DEFAULT 0,
	"matched_count" integer NOT NULL DEFAULT 0,
	"missing_in_crm_count" integer NOT NULL DEFAULT 0,
	"missing_in_bank_count" integer NOT NULL DEFAULT 0,
	"gross_total_kopecks" bigint NOT NULL DEFAULT 0,
	"fee_total_kopecks" bigint NOT NULL DEFAULT 0,
	"net_total_kopecks" bigint NOT NULL DEFAULT 0,
	"discrepancy_total_kopecks" bigint NOT NULL DEFAULT 0,
	"status" varchar(32) NOT NULL DEFAULT 'completed',
	"uploaded_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_acquiring_reconcile_batches_org_clinic_sha"
		UNIQUE ("organization_id", "clinic_id", "source_sha256"),
	CONSTRAINT "chk_acquiring_reconcile_batches_format"
		CHECK ("source_format" IN ('csv', 'xlsx', 'json')),
	CONSTRAINT "chk_acquiring_reconcile_batches_status"
		CHECK ("status" IN ('processing', 'completed', 'failed'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_acquiring_reconcile_batches_org_clinic_date"
	ON "acquiring_reconcile_batches" ("organization_id", "clinic_id", "reconciliation_date");--> statement-breakpoint

-- 5. Bank acquiring reconciliation row-level matches & discrepancies (RRN + Amount +-0 kop + Date +-1d)
CREATE TABLE IF NOT EXISTS "acquiring_reconcile_rows" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
	"clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
	"batch_id" uuid NOT NULL REFERENCES "acquiring_reconcile_batches"("id") ON DELETE RESTRICT,
	"row_index" integer NOT NULL,
	"external_rrn" varchar(128),
	"auth_code" varchar(64),
	"terminal_id" varchar(64),
	"gross_kopecks" bigint NOT NULL DEFAULT 0,
	"fee_kopecks" bigint NOT NULL DEFAULT 0,
	"net_kopecks" bigint NOT NULL DEFAULT 0,
	"transacted_at" timestamp with time zone,
	"transacted_date" date,
	"matched_payment_id" uuid REFERENCES "payments"("id") ON DELETE RESTRICT,
	"crm_amount_kopecks" bigint,
	"amount_delta_kopecks" bigint NOT NULL DEFAULT 0,
	"discrepancy_status" varchar(40) NOT NULL,
	"details" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_acquiring_reconcile_rows_status"
		CHECK ("discrepancy_status" IN ('matched', 'missing_in_crm_bank_has_money', 'missing_in_bank_crm_fake_paid', 'amount_mismatch'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_acquiring_reconcile_rows_batch_status"
	ON "acquiring_reconcile_rows" ("organization_id", "batch_id", "discrepancy_status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_acquiring_reconcile_rows_rrn"
	ON "acquiring_reconcile_rows" ("organization_id", "clinic_id", "external_rrn");--> statement-breakpoint

-- 6. Mandatory ENABLE + FORCE ROW LEVEL SECURITY (initPlan + LEAKPROOF PG18 tenant isolation) + dente_rls_tester grants
DO $$
DECLARE
	tbl text;
	pol text;
	tables_list text[] := ARRAY[
		'fiscal_saga_jobs',
		'interbranch_clearing_batches',
		'interbranch_clearing_entries',
		'acquiring_reconcile_batches',
		'acquiring_reconcile_rows'
	];
BEGIN
	FOREACH tbl IN ARRAY tables_list LOOP
		EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
		pol := tbl || '_tenant_isolation';
		EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', pol, tbl);
		EXECUTE format(
			'CREATE POLICY %I ON "public".%I ' ||
			'USING ("organization_id" = (SELECT CASE ' ||
			'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
			'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END)) ' ||
			'WITH CHECK ("organization_id" = (SELECT CASE ' ||
			'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
			'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END))',
			pol,
			tbl
		);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public".%I TO dente_rls_tester', tbl);
		END IF;
	END LOOP;
END $$;
