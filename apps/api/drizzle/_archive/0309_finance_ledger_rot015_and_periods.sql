-- Migration 0309: Wave B3-B Financial Ledger Integrity, Accounting Periods, Append-Only cash_operations, FK Backfill, and ROT-015 Echelon 2 Drop *_rub
-- PostgreSQL 18 / Drizzle ORM

-- 1. Таблица отчётных периодов (закрытие периода с защитой от мутаций задним числом)
CREATE TABLE IF NOT EXISTS "accounting_periods" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"period_month" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"closed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"closed_at" timestamp with time zone,
	"reopened_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"reopened_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "accounting_periods_org_period_month_uidx"
	ON "accounting_periods" ("organization_id", "period_month");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "accounting_periods_org_status_dates_idx"
	ON "accounting_periods" ("organization_id", "status", "start_date", "end_date");--> statement-breakpoint

ALTER TABLE "accounting_periods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accounting_periods" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "accounting_periods";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "accounting_periods"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- 2. Таблица корректировок комиссии врача (clawback) при возврате за закрытый прошлый период
CREATE TABLE IF NOT EXISTS "payroll_clawback_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"doctor_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"original_payment_id" uuid NOT NULL REFERENCES "payments"("id") ON DELETE CASCADE,
	"refund_payment_id" uuid REFERENCES "payments"("id") ON DELETE SET NULL,
	"invoice_id" uuid REFERENCES "patient_invoices"("id") ON DELETE SET NULL,
	"source_period_id" uuid REFERENCES "accounting_periods"("id") ON DELETE SET NULL,
	"target_period_id" uuid REFERENCES "accounting_periods"("id") ON DELETE SET NULL,
	"source_period_month" text NOT NULL,
	"target_period_month" text NOT NULL,
	"refund_amount_kopecks" bigint DEFAULT 0 NOT NULL,
	"clawback_amount_kopecks" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"applied_statement_id" uuid REFERENCES "doctor_payroll_statements"("id") ON DELETE SET NULL,
	"reason" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "payroll_clawback_adjustments_org_idx"
	ON "payroll_clawback_adjustments" ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_clawback_adjustments_org_target_period_idx"
	ON "payroll_clawback_adjustments" ("organization_id", "target_period_month");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_clawback_adjustments_org_doctor_period_idx"
	ON "payroll_clawback_adjustments" ("organization_id", "doctor_id", "target_period_month");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_clawback_adjustments_refund_payment_idx"
	ON "payroll_clawback_adjustments" ("refund_payment_id");--> statement-breakpoint

ALTER TABLE "payroll_clawback_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payroll_clawback_adjustments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "payroll_clawback_adjustments";--> statement-breakpoint
CREATE POLICY tenant_isolation ON "payroll_clawback_adjustments"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- 3. Реляционные внешние ключи payments, installment_contracts и fiscal_receipt_queue.client_mutation_id
ALTER TABLE "installment_contracts"
	ADD COLUMN IF NOT EXISTS "invoice_id" uuid REFERENCES "patient_invoices"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "installment_contracts_invoice_id_idx"
	ON "installment_contracts" ("invoice_id");--> statement-breakpoint

ALTER TABLE "payments"
	ADD COLUMN IF NOT EXISTS "parent_payment_id" uuid REFERENCES "payments"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_parent_payment_id_idx"
	ON "payments" ("parent_payment_id");--> statement-breakpoint

ALTER TABLE "payments"
	ADD COLUMN IF NOT EXISTS "invoice_id" uuid REFERENCES "patient_invoices"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_invoice_id_idx"
	ON "payments" ("invoice_id");--> statement-breakpoint

ALTER TABLE "payments"
	ADD COLUMN IF NOT EXISTS "installment_contract_id" uuid REFERENCES "installment_contracts"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_installment_contract_id_idx"
	ON "payments" ("installment_contract_id");--> statement-breakpoint

ALTER TABLE "fiscal_receipt_queue"
	ADD COLUMN IF NOT EXISTS "client_mutation_id" text;--> statement-breakpoint

-- 4. Безопасный идемпотентный backfill реляционных FK (с очисткой висячих ссылок через NULL)
DO $$
BEGIN
	PERFORM set_config('app.superuser_bypass', 'on', true);

	-- 4.1 payments.invoice_id из document_id, [invoice:<uuid>] или fiscal_receipt->>'invoiceId'
	UPDATE "payments" p
	SET "invoice_id" = COALESCE(
		(
			SELECT pi.id
			FROM "patient_invoices" pi
			WHERE pi.id = p.document_id
				AND pi.organization_id = p.organization_id
			LIMIT 1
		),
		CASE
			WHEN p.note ~ '\[invoice:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\]' THEN
				(
					SELECT pi.id
					FROM "patient_invoices" pi
					WHERE pi.id = (substring(p.note FROM '\[invoice:([0-9a-fA-F-]{36})\]'))::uuid
						AND pi.organization_id = p.organization_id
					LIMIT 1
				)
			ELSE NULL
		END,
		CASE
			WHEN COALESCE(p.fiscal_receipt->>'invoiceId', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
				(
					SELECT pi.id
					FROM "patient_invoices" pi
					WHERE pi.id = (p.fiscal_receipt->>'invoiceId')::uuid
						AND pi.organization_id = p.organization_id
					LIMIT 1
				)
			ELSE NULL
		END
	)
	WHERE p.invoice_id IS NULL;

	-- 4.2 payments.parent_payment_id из [ref:<uuid>] или fiscal_receipt->>'originalPaymentId'
	UPDATE "payments" p
	SET "parent_payment_id" = COALESCE(
		CASE
			WHEN p.note ~ '\[ref:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\]' THEN
				(
					SELECT parent.id
					FROM "payments" parent
					WHERE parent.id = (substring(p.note FROM '\[ref:([0-9a-fA-F-]{36})\]'))::uuid
						AND parent.organization_id = p.organization_id
						AND parent.id <> p.id
					LIMIT 1
				)
			ELSE NULL
		END,
		CASE
			WHEN COALESCE(p.fiscal_receipt->>'originalPaymentId', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
				(
					SELECT parent.id
					FROM "payments" parent
					WHERE parent.id = (p.fiscal_receipt->>'originalPaymentId')::uuid
						AND parent.organization_id = p.organization_id
						AND parent.id <> p.id
					LIMIT 1
				)
			ELSE NULL
		END
	)
	WHERE p.parent_payment_id IS NULL;

	-- 4.3 payments.installment_contract_id из cash_operations -> installment_tranches или fiscal_receipt
	UPDATE "payments" p
	SET "installment_contract_id" = COALESCE(
		(
			SELECT ic.id
			FROM "cash_operations" co
			JOIN "installment_tranches" it ON it.id = co.installment_tranche_id
			JOIN "installment_contracts" ic ON ic.id = it.contract_id
			WHERE co.organization_id = p.organization_id
				AND co.metadata->>'paymentId' = p.id::text
				AND ic.organization_id = p.organization_id
			ORDER BY co.created_at ASC
			LIMIT 1
		),
		CASE
			WHEN COALESCE(p.fiscal_receipt->>'installmentContractId', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
				(
					SELECT ic.id
					FROM "installment_contracts" ic
					WHERE ic.id = (p.fiscal_receipt->>'installmentContractId')::uuid
						AND ic.organization_id = p.organization_id
					LIMIT 1
				)
			ELSE NULL
		END
	)
	WHERE p.installment_contract_id IS NULL;

	-- 4.4 installment_contracts.invoice_id по treatment_plan_id (если ещё не заполнен)
	UPDATE "installment_contracts" ic
	SET "invoice_id" = (
		SELECT pi.id
		FROM "patient_invoices" pi
		WHERE pi.organization_id = ic.organization_id
			AND pi.treatment_plan_id = ic.treatment_plan_id
		ORDER BY pi.created_at DESC
		LIMIT 1
	)
	WHERE ic.invoice_id IS NULL
		AND ic.treatment_plan_id IS NOT NULL;

	-- 4.5 fiscal_receipt_queue.client_mutation_id из payload_json->>'clientMutationId' (дедупликация коллизий)
	WITH ranked AS (
		SELECT
			id,
			organization_id,
			NULLIF(BTRIM(payload_json->>'clientMutationId'), '') AS cm,
			ROW_NUMBER() OVER (
				PARTITION BY organization_id, NULLIF(BTRIM(payload_json->>'clientMutationId'), '')
				ORDER BY created_at ASC, id ASC
			) AS rn
		FROM "fiscal_receipt_queue"
		WHERE "client_mutation_id" IS NULL
			AND NULLIF(BTRIM(payload_json->>'clientMutationId'), '') IS NOT NULL
	)
	UPDATE "fiscal_receipt_queue" q
	SET "client_mutation_id" = ranked.cm
	FROM ranked
	WHERE q.id = ranked.id
		AND ranked.rn = 1
		AND NOT EXISTS (
			SELECT 1
			FROM "fiscal_receipt_queue" existing_q
			WHERE existing_q.organization_id = ranked.organization_id
				AND existing_q.client_mutation_id = ranked.cm
		);

	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint
		WHERE conname = 'fiscal_receipt_queue_org_client_mutation_unique'
	) THEN
		ALTER TABLE "fiscal_receipt_queue"
			ADD CONSTRAINT "fiscal_receipt_queue_org_client_mutation_unique"
			UNIQUE ("organization_id", "client_mutation_id");
	END IF;
END $$;--> statement-breakpoint

-- 5. ROT-015 Эшелон 2: Безопасная досверка *_rub -> *_kopecks до DROP COLUMN
DO $$
BEGIN
	PERFORM set_config('app.superuser_bypass', 'on', true);

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'patient_invoices' AND column_name = 'total_amount_rub')
	   OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'patient_invoices' AND column_name = 'total_rub') THEN
		UPDATE "patient_invoices"
		SET "total_price_kopecks" = ROUND(COALESCE(
			NULLIF(total_amount_rub, 0),
			total_rub,
			0
		) * 100)::bigint
		WHERE "total_price_kopecks" = 0
			AND (COALESCE(total_amount_rub, 0) <> 0 OR COALESCE(total_rub, 0) <> 0);
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'amount_rub') THEN
		UPDATE "payments"
		SET "amount_kopecks" = ROUND("amount_rub" * 100)::bigint
		WHERE "amount_kopecks" = 0 AND "amount_rub" <> 0;
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'cash_boxes' AND column_name = 'balance_rub') THEN
		UPDATE "cash_boxes"
		SET "balance_kopecks" = ROUND("balance_rub" * 100)::bigint
		WHERE "balance_kopecks" = 0 AND "balance_rub" <> 0;
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'cash_box_shifts' AND column_name = 'start_balance_rub') THEN
		UPDATE "cash_box_shifts"
		SET
			"start_balance_kopecks" = CASE WHEN "start_balance_kopecks" = 0 AND "start_balance_rub" <> 0 THEN ROUND("start_balance_rub" * 100)::bigint ELSE "start_balance_kopecks" END,
			"closing_balance_kopecks" = CASE WHEN "closing_balance_kopecks" IS NULL AND "closing_balance_rub" IS NOT NULL THEN ROUND("closing_balance_rub" * 100)::bigint ELSE "closing_balance_kopecks" END,
			"income_total_kopecks" = CASE WHEN "income_total_kopecks" = 0 AND "income_total_rub" <> 0 THEN ROUND("income_total_rub" * 100)::bigint ELSE "income_total_kopecks" END,
			"expense_total_kopecks" = CASE WHEN "expense_total_kopecks" = 0 AND "expense_total_rub" <> 0 THEN ROUND("expense_total_rub" * 100)::bigint ELSE "expense_total_kopecks" END
		WHERE ("start_balance_kopecks" = 0 AND "start_balance_rub" <> 0)
			OR ("closing_balance_kopecks" IS NULL AND "closing_balance_rub" IS NOT NULL)
			OR ("income_total_kopecks" = 0 AND "income_total_rub" <> 0)
			OR ("expense_total_kopecks" = 0 AND "expense_total_rub" <> 0);
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'cash_operations' AND column_name = 'amount_rub') THEN
		UPDATE "cash_operations"
		SET
			"amount_kopecks" = CASE WHEN "amount_kopecks" = 0 AND "amount_rub" <> 0 THEN ROUND("amount_rub" * 100)::bigint ELSE "amount_kopecks" END,
			"balance_before_kopecks" = CASE WHEN "balance_before_kopecks" = 0 AND "balance_before_rub" <> 0 THEN ROUND("balance_before_rub" * 100)::bigint ELSE "balance_before_kopecks" END,
			"balance_after_kopecks" = CASE WHEN "balance_after_kopecks" = 0 AND "balance_after_rub" <> 0 THEN ROUND("balance_after_rub" * 100)::bigint ELSE "balance_after_kopecks" END
		WHERE ("amount_kopecks" = 0 AND "amount_rub" <> 0)
			OR ("balance_before_kopecks" = 0 AND "balance_before_rub" <> 0)
			OR ("balance_after_kopecks" = 0 AND "balance_after_rub" <> 0);
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'installment_contracts' AND column_name = 'total_amount_rub') THEN
		UPDATE "installment_contracts"
		SET
			"total_amount_kopecks" = CASE WHEN "total_amount_kopecks" = 0 AND "total_amount_rub" <> 0 THEN ROUND("total_amount_rub" * 100)::bigint ELSE "total_amount_kopecks" END,
			"down_payment_kopecks" = CASE WHEN "down_payment_kopecks" = 0 AND "down_payment_rub" <> 0 THEN ROUND("down_payment_rub" * 100)::bigint ELSE "down_payment_kopecks" END,
			"paid_amount_kopecks" = CASE WHEN "paid_amount_kopecks" = 0 AND "paid_amount_rub" <> 0 THEN ROUND("paid_amount_rub" * 100)::bigint ELSE "paid_amount_kopecks" END,
			"remaining_amount_kopecks" = CASE WHEN "remaining_amount_kopecks" = 0 AND "remaining_amount_rub" <> 0 THEN ROUND("remaining_amount_rub" * 100)::bigint ELSE "remaining_amount_kopecks" END
		WHERE ("total_amount_kopecks" = 0 AND "total_amount_rub" <> 0)
			OR ("down_payment_kopecks" = 0 AND "down_payment_rub" <> 0)
			OR ("paid_amount_kopecks" = 0 AND "paid_amount_rub" <> 0)
			OR ("remaining_amount_kopecks" = 0 AND "remaining_amount_rub" <> 0);
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'installment_tranches' AND column_name = 'amount_rub') THEN
		UPDATE "installment_tranches"
		SET "amount_kopecks" = ROUND("amount_rub" * 100)::bigint
		WHERE "amount_kopecks" = 0 AND "amount_rub" <> 0;
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'insurance_contracts' AND column_name = 'annual_limit_rub') THEN
		UPDATE "insurance_contracts"
		SET "annual_limit_kopecks" = ROUND("annual_limit_rub" * 100)::bigint
		WHERE "annual_limit_kopecks" = 0 AND COALESCE("annual_limit_rub", 0) <> 0;
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'dms_guarantee_letters' AND column_name = 'max_coverage_rub') THEN
		UPDATE "dms_guarantee_letters"
		SET
			"max_coverage_kopecks" = CASE WHEN "max_coverage_kopecks" = 0 AND "max_coverage_rub" <> 0 THEN ROUND("max_coverage_rub" * 100)::bigint ELSE "max_coverage_kopecks" END,
			"used_amount_kopecks" = CASE WHEN "used_amount_kopecks" = 0 AND "used_amount_rub" <> 0 THEN ROUND("used_amount_rub" * 100)::bigint ELSE "used_amount_kopecks" END,
			"franchise_fixed_kopecks" = CASE WHEN "franchise_fixed_kopecks" = 0 AND "franchise_fixed_rub" <> 0 THEN ROUND("franchise_fixed_rub" * 100)::bigint ELSE "franchise_fixed_kopecks" END
		WHERE ("max_coverage_kopecks" = 0 AND "max_coverage_rub" <> 0)
			OR ("used_amount_kopecks" = 0 AND "used_amount_rub" <> 0)
			OR ("franchise_fixed_kopecks" = 0 AND "franchise_fixed_rub" <> 0);
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'generated_documents' AND column_name = 'total_amount_rub') THEN
		UPDATE "generated_documents"
		SET "total_amount_kopecks" = ROUND("total_amount_rub" * 100)::bigint
		WHERE "total_amount_kopecks" IS NULL AND "total_amount_rub" IS NOT NULL;
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'service_catalog_items' AND column_name = 'price_rub') THEN
		UPDATE "service_catalog_items"
		SET
			"price_kopecks" = CASE WHEN "price_kopecks" = 0 AND "price_rub" <> 0 THEN ROUND("price_rub" * 100)::bigint ELSE "price_kopecks" END,
			"base_price_kopecks" = CASE WHEN "base_price_kopecks" = 0 AND "base_price_rub" <> 0 THEN ROUND("base_price_rub" * 100)::bigint ELSE "base_price_kopecks" END,
			"materials_cost_kopecks" = CASE WHEN "materials_cost_kopecks" = 0 AND COALESCE("materials_cost_rub", 0) <> 0 THEN ROUND("materials_cost_rub" * 100)::bigint ELSE "materials_cost_kopecks" END,
			"lab_cost_kopecks" = CASE WHEN "lab_cost_kopecks" = 0 AND COALESCE("lab_cost_rub", 0) <> 0 THEN ROUND("lab_cost_rub" * 100)::bigint ELSE "lab_cost_kopecks" END
		WHERE ("price_kopecks" = 0 AND "price_rub" <> 0)
			OR ("base_price_kopecks" = 0 AND "base_price_rub" <> 0)
			OR ("materials_cost_kopecks" = 0 AND COALESCE("materials_cost_rub", 0) <> 0)
			OR ("lab_cost_kopecks" = 0 AND COALESCE("lab_cost_rub", 0) <> 0);
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'treatment_items' AND column_name = 'price_rub') THEN
		UPDATE "treatment_items"
		SET
			"price_kopecks" = CASE WHEN "price_kopecks" = 0 AND "price_rub" <> 0 THEN ROUND("price_rub" * 100)::bigint ELSE "price_kopecks" END,
			"unit_price_kopecks" = CASE WHEN "unit_price_kopecks" = 0 AND "unit_price_rub" <> 0 THEN ROUND("unit_price_rub" * 100)::bigint ELSE "unit_price_kopecks" END,
			"discount_kopecks" = CASE WHEN "discount_kopecks" = 0 AND "discount_rub" <> 0 THEN ROUND("discount_rub" * 100)::bigint ELSE "discount_kopecks" END
		WHERE ("price_kopecks" = 0 AND "price_rub" <> 0)
			OR ("unit_price_kopecks" = 0 AND "unit_price_rub" <> 0)
			OR ("discount_kopecks" = 0 AND "discount_rub" <> 0);
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'portal_budget_tokens' AND column_name = 'total_price_rub') THEN
		UPDATE "portal_budget_tokens"
		SET
			"total_price_kopecks" = CASE WHEN "total_price_kopecks" = 0 AND "total_price_rub" <> 0 THEN ROUND("total_price_rub" * 100)::bigint ELSE "total_price_kopecks" END,
			"discount_kopecks" = CASE WHEN "discount_kopecks" = 0 AND "discount_rub" <> 0 THEN ROUND("discount_rub" * 100)::bigint ELSE "discount_kopecks" END,
			"net_total_kopecks" = CASE WHEN "net_total_kopecks" = 0 AND "net_total_rub" <> 0 THEN ROUND("net_total_rub" * 100)::bigint ELSE "net_total_kopecks" END
		WHERE ("total_price_kopecks" = 0 AND "total_price_rub" <> 0)
			OR ("discount_kopecks" = 0 AND "discount_rub" <> 0)
			OR ("net_total_kopecks" = 0 AND "net_total_rub" <> 0);
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'treatment_plans' AND column_name = 'total_price_rub') THEN
		UPDATE "treatment_plans"
		SET
			"total_price_kopecks" = CASE WHEN "total_price_kopecks" = 0 AND COALESCE("total_price_rub", 0) <> 0 THEN ROUND("total_price_rub" * 100)::bigint ELSE "total_price_kopecks" END,
			"plan_discount_kopecks" = CASE WHEN "plan_discount_kopecks" = 0 AND COALESCE("plan_discount_rub", 0) <> 0 THEN ROUND("plan_discount_rub" * 100)::bigint ELSE "plan_discount_kopecks" END
		WHERE ("total_price_kopecks" = 0 AND COALESCE("total_price_rub", 0) <> 0)
			OR ("plan_discount_kopecks" = 0 AND COALESCE("plan_discount_rub", 0) <> 0);
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inventory_items' AND column_name = 'unit_cost_rub') THEN
		UPDATE "inventory_items"
		SET "unit_cost_kopecks" = ROUND("unit_cost_rub" * 100)::bigint
		WHERE "unit_cost_kopecks" = 0 AND COALESCE("unit_cost_rub", 0) <> 0;
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'inventory_transactions' AND column_name = 'unit_cost_rub') THEN
		UPDATE "inventory_transactions"
		SET "unit_cost_kopecks" = ROUND("unit_cost_rub" * 100)::bigint
		WHERE "unit_cost_kopecks" = 0 AND COALESCE("unit_cost_rub", 0) <> 0;
	END IF;

	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mdlp_items' AND column_name = 'cost_rub') THEN
		UPDATE "mdlp_items"
		SET "cost_kopecks" = ROUND("cost_rub" * 100)::bigint
		WHERE "cost_kopecks" IS NULL AND "cost_rub" IS NOT NULL;
	END IF;
END $$;--> statement-breakpoint

-- 6. Удаление 36 legacy *_rub колонок (ROT-015 Эшелон 2 — чистый SSOT *_kopecks BIGINT)
ALTER TABLE "patient_invoices" DROP COLUMN IF EXISTS "total_rub";--> statement-breakpoint
ALTER TABLE "patient_invoices" DROP COLUMN IF EXISTS "total_amount_rub";--> statement-breakpoint
ALTER TABLE "payments" DROP COLUMN IF EXISTS "amount_rub";--> statement-breakpoint
ALTER TABLE "cash_boxes" DROP COLUMN IF EXISTS "balance_rub";--> statement-breakpoint
ALTER TABLE "cash_box_shifts" DROP COLUMN IF EXISTS "start_balance_rub";--> statement-breakpoint
ALTER TABLE "cash_box_shifts" DROP COLUMN IF EXISTS "closing_balance_rub";--> statement-breakpoint
ALTER TABLE "cash_box_shifts" DROP COLUMN IF EXISTS "income_total_rub";--> statement-breakpoint
ALTER TABLE "cash_box_shifts" DROP COLUMN IF EXISTS "expense_total_rub";--> statement-breakpoint
ALTER TABLE "cash_operations" DROP COLUMN IF EXISTS "amount_rub";--> statement-breakpoint
ALTER TABLE "cash_operations" DROP COLUMN IF EXISTS "balance_before_rub";--> statement-breakpoint
ALTER TABLE "cash_operations" DROP COLUMN IF EXISTS "balance_after_rub";--> statement-breakpoint
ALTER TABLE "installment_contracts" DROP COLUMN IF EXISTS "total_amount_rub";--> statement-breakpoint
ALTER TABLE "installment_contracts" DROP COLUMN IF EXISTS "down_payment_rub";--> statement-breakpoint
ALTER TABLE "installment_contracts" DROP COLUMN IF EXISTS "paid_amount_rub";--> statement-breakpoint
ALTER TABLE "installment_contracts" DROP COLUMN IF EXISTS "remaining_amount_rub";--> statement-breakpoint
ALTER TABLE "installment_tranches" DROP COLUMN IF EXISTS "amount_rub";--> statement-breakpoint
ALTER TABLE "insurance_contracts" DROP COLUMN IF EXISTS "annual_limit_rub";--> statement-breakpoint
ALTER TABLE "dms_guarantee_letters" DROP COLUMN IF EXISTS "max_coverage_rub";--> statement-breakpoint
ALTER TABLE "dms_guarantee_letters" DROP COLUMN IF EXISTS "used_amount_rub";--> statement-breakpoint
ALTER TABLE "dms_guarantee_letters" DROP COLUMN IF EXISTS "franchise_fixed_rub";--> statement-breakpoint
ALTER TABLE "generated_documents" DROP COLUMN IF EXISTS "total_amount_rub";--> statement-breakpoint
ALTER TABLE "service_catalog_items" DROP COLUMN IF EXISTS "base_price_rub";--> statement-breakpoint
ALTER TABLE "service_catalog_items" DROP COLUMN IF EXISTS "price_rub";--> statement-breakpoint
ALTER TABLE "service_catalog_items" DROP COLUMN IF EXISTS "materials_cost_rub";--> statement-breakpoint
ALTER TABLE "service_catalog_items" DROP COLUMN IF EXISTS "lab_cost_rub";--> statement-breakpoint
ALTER TABLE "treatment_items" DROP COLUMN IF EXISTS "price_rub";--> statement-breakpoint
ALTER TABLE "treatment_items" DROP COLUMN IF EXISTS "unit_price_rub";--> statement-breakpoint
ALTER TABLE "treatment_items" DROP COLUMN IF EXISTS "discount_rub";--> statement-breakpoint
ALTER TABLE "portal_budget_tokens" DROP COLUMN IF EXISTS "total_price_rub";--> statement-breakpoint
ALTER TABLE "portal_budget_tokens" DROP COLUMN IF EXISTS "discount_rub";--> statement-breakpoint
ALTER TABLE "portal_budget_tokens" DROP COLUMN IF EXISTS "net_total_rub";--> statement-breakpoint
ALTER TABLE "treatment_plans" DROP COLUMN IF EXISTS "total_price_rub";--> statement-breakpoint
ALTER TABLE "treatment_plans" DROP COLUMN IF EXISTS "plan_discount_rub";--> statement-breakpoint
ALTER TABLE "inventory_items" DROP COLUMN IF EXISTS "unit_cost_rub";--> statement-breakpoint
ALTER TABLE "inventory_transactions" DROP COLUMN IF EXISTS "unit_cost_rub";--> statement-breakpoint
ALTER TABLE "mdlp_items" DROP COLUMN IF EXISTS "cost_rub";--> statement-breakpoint

-- 7. Append-only триггер на cash_operations (запрет UPDATE/DELETE/TRUNCATE; сторно только новой строкой INSERT)
CREATE OR REPLACE FUNCTION "cash_operations_append_only_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		RAISE EXCEPTION 'cash_operations is append-only: UPDATE forbidden (id=%) — use compensating storno INSERT', OLD.id
			USING ERRCODE = '42501';
	END IF;

	IF TG_OP = 'TRUNCATE' THEN
		RAISE EXCEPTION 'cash_operations is append-only: TRUNCATE forbidden'
			USING ERRCODE = '42501';
	END IF;

	IF TG_OP = 'DELETE' THEN
		IF current_setting('app.dente_dr_restore', true) = 'on' THEN
			RETURN OLD;
		END IF;
		IF current_setting('app.allow_fixture_cash_ops_purge', true) = 'on'
		   AND (
				OLD.organization_id::text LIKE 'dce70000-%'
				OR OLD.organization_id = '01a00000-0000-0000-0000-000000000000'::uuid
			) THEN
			RETURN OLD;
		END IF;
		RAISE EXCEPTION 'cash_operations is append-only: DELETE forbidden (id=%) — use compensating storno INSERT', OLD.id
			USING ERRCODE = '42501';
	END IF;

	RETURN NULL;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_cash_operations_append_only_row" ON "cash_operations";--> statement-breakpoint
CREATE TRIGGER "trg_cash_operations_append_only_row"
	BEFORE UPDATE OR DELETE ON "cash_operations"
	FOR EACH ROW
	EXECUTE FUNCTION "cash_operations_append_only_guard"();--> statement-breakpoint
ALTER TABLE "cash_operations" ENABLE ALWAYS TRIGGER "trg_cash_operations_append_only_row";--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_cash_operations_append_only_truncate" ON "cash_operations";--> statement-breakpoint
CREATE TRIGGER "trg_cash_operations_append_only_truncate"
	BEFORE TRUNCATE ON "cash_operations"
	FOR EACH STATEMENT
	EXECUTE FUNCTION "cash_operations_append_only_guard"();--> statement-breakpoint
ALTER TABLE "cash_operations" ENABLE ALWAYS TRIGGER "trg_cash_operations_append_only_truncate";
