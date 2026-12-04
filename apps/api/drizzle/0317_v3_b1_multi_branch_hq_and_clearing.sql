-- Wave V3-B1 (DDL 0317): Multi-Branch Network, Clinic Price Overrides,
-- Inter-Branch Clearing (54-FZ INN Shield), 2-Phase FEFO Stock Transfers,
-- Franchise Network Links, and 152-FZ Cross-Org EMR Consents.

-- ---------------------------------------------------------------------------
-- 1. BRANCH-LEVEL ATTRIBUTION COLUMNS ON CORE TABLES (NULLABLE, BACKWARD-SAFE)
-- ---------------------------------------------------------------------------
ALTER TABLE "clinics" ADD COLUMN IF NOT EXISTS "legal_inn" text;--> statement-breakpoint
ALTER TABLE "warehouses" ADD COLUMN IF NOT EXISTS "clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_warehouses_org_clinic" ON "warehouses" ("organization_id", "clinic_id");--> statement-breakpoint

ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payments_org_clinic_paid" ON "payments" ("organization_id", "clinic_id", "paid_at");--> statement-breakpoint

ALTER TABLE "patient_invoices" ADD COLUMN IF NOT EXISTS "clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_patient_invoices_org_clinic" ON "patient_invoices" ("organization_id", "clinic_id", "created_at");--> statement-breakpoint

ALTER TABLE "cash_operations" ADD COLUMN IF NOT EXISTS "clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cash_operations_org_clinic" ON "cash_operations" ("organization_id", "clinic_id", "created_at");--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. CLINIC SERVICE PRICE OVERRIDES (MASTER PRICELIST + BRANCH OVERRIDES)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "clinic_service_price_overrides" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid NOT NULL REFERENCES "public"."clinics"("id") ON DELETE CASCADE,
	"service_id" uuid NOT NULL REFERENCES "public"."service_catalog_items"("id") ON DELETE CASCADE,
	"price_kopecks" bigint,
	"salary_price_kopecks" bigint,
	"is_active" boolean DEFAULT true NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_clinic_service_price_overrides_org_clinic_service"
		UNIQUE ("organization_id", "clinic_id", "service_id"),
	CONSTRAINT "chk_clinic_service_price_overrides_non_negative"
		CHECK (
			("price_kopecks" IS NULL OR "price_kopecks" >= 0)
			AND ("salary_price_kopecks" IS NULL OR "salary_price_kopecks" >= 0)
		)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinic_service_price_overrides_org_clinic"
	ON "clinic_service_price_overrides" ("organization_id", "clinic_id");--> statement-breakpoint

ALTER TABLE "clinic_service_price_overrides" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "clinic_service_price_overrides" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "clinic_service_price_overrides";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "clinic_service_price_overrides"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. INTER-BRANCH CLEARING ENTRIES (DOUBLE-ENTRY & 54-FZ INN SHIELD)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "inter_branch_clearing_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"from_clinic_id" uuid NOT NULL REFERENCES "public"."clinics"("id"),
	"to_clinic_id" uuid NOT NULL REFERENCES "public"."clinics"("id"),
	"patient_id" uuid REFERENCES "public"."patients"("id") ON DELETE SET NULL,
	"kind" text NOT NULL CHECK ("kind" IN ('advance_transfer', 'central_supply_charge', 'royalty_accrual')),
	"amount_kopecks" bigint NOT NULL CHECK ("amount_kopecks" > 0),
	"source_legal_inn" text NOT NULL,
	"target_legal_inn" text NOT NULL,
	"status" text DEFAULT 'posted' NOT NULL CHECK ("status" IN ('posted', 'reversed')),
	"idempotency_key" text,
	"notes" text,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_inter_branch_clearing_inn_54fz"
		CHECK ("source_legal_inn" = "target_legal_inn" OR "kind" <> 'advance_transfer')
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_inter_branch_clearing_org_from"
	ON "inter_branch_clearing_entries" ("organization_id", "from_clinic_id", "created_at", "id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inter_branch_clearing_org_to"
	ON "inter_branch_clearing_entries" ("organization_id", "to_clinic_id", "created_at", "id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inter_branch_clearing_org_patient"
	ON "inter_branch_clearing_entries" ("organization_id", "patient_id");--> statement-breakpoint

ALTER TABLE "inter_branch_clearing_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inter_branch_clearing_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "inter_branch_clearing_entries";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inter_branch_clearing_entries"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. 2-PHASE INTER-BRANCH STOCK TRANSFERS (FEFO LOTS & DISCREPANCY)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "branch_stock_transfers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"from_clinic_id" uuid NOT NULL REFERENCES "public"."clinics"("id"),
	"to_clinic_id" uuid NOT NULL REFERENCES "public"."clinics"("id"),
	"from_warehouse_id" uuid REFERENCES "public"."warehouses"("id") ON DELETE SET NULL,
	"to_warehouse_id" uuid REFERENCES "public"."warehouses"("id") ON DELETE SET NULL,
	"status" text DEFAULT 'draft' NOT NULL CHECK ("status" IN ('draft', 'in_transit', 'received', 'discrepancy', 'cancelled')),
	"dispatched_by" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"dispatched_at" timestamp with time zone,
	"received_by" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"received_at" timestamp with time zone,
	"notes" text,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_branch_stock_transfers_distinct_clinics"
		CHECK ("from_clinic_id" <> "to_clinic_id")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_branch_stock_transfers_org_status"
	ON "branch_stock_transfers" ("organization_id", "status", "created_at", "id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_branch_stock_transfers_org_clinics"
	ON "branch_stock_transfers" ("organization_id", "from_clinic_id", "to_clinic_id");--> statement-breakpoint

ALTER TABLE "branch_stock_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "branch_stock_transfers";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "branch_stock_transfers"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "branch_stock_transfer_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"transfer_id" uuid NOT NULL REFERENCES "public"."branch_stock_transfers"("id") ON DELETE CASCADE,
	"inventory_item_id" uuid NOT NULL REFERENCES "public"."inventory_items"("id"),
	"source_batch_id" uuid REFERENCES "public"."stock_batches"("id") ON DELETE SET NULL,
	"target_batch_id" uuid REFERENCES "public"."stock_batches"("id") ON DELETE SET NULL,
	"lot_number" text,
	"expires_at" date,
	"unit_cost_kopecks" bigint DEFAULT 0 NOT NULL,
	"qty_dispatched" numeric(12, 3) NOT NULL CHECK ("qty_dispatched" > 0),
	"qty_received" numeric(12, 3),
	"discrepancy_reason" text
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_branch_stock_transfer_items_org_transfer"
	ON "branch_stock_transfer_items" ("organization_id", "transfer_id", "id");--> statement-breakpoint

ALTER TABLE "branch_stock_transfer_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "branch_stock_transfer_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "branch_stock_transfer_items";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "branch_stock_transfer_items"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. FRANCHISE NETWORK LINKS (BPS ROYALTY + CROSS-ORG EMR CONSENT GATE)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "franchise_network_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"hq_organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"franchisee_organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"royalty_rate_bps" integer DEFAULT 0 NOT NULL CHECK ("royalty_rate_bps" BETWEEN 0 AND 10000),
	"allow_cross_org_emr_with_consent" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL CHECK ("status" IN ('active', 'suspended', 'terminated')),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_franchise_network_links_hq_franchisee"
		UNIQUE ("hq_organization_id", "franchisee_organization_id"),
	CONSTRAINT "chk_franchise_network_links_distinct_orgs"
		CHECK ("hq_organization_id" <> "franchisee_organization_id")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_franchise_network_links_franchisee"
	ON "franchise_network_links" ("franchisee_organization_id", "status");--> statement-breakpoint

ALTER TABLE "franchise_network_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "franchise_network_links" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "franchise_network_links";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "franchise_network_links"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "hq_organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		OR "franchisee_organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"hq_organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. 152-FZ CROSS-ORG EMR CONSENTS (FRANCHISE DATA SHARING WITH CONSENT)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "cross_org_emr_consents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"target_organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"scope" text DEFAULT 'full_emr' NOT NULL CHECK ("scope" IN ('full_emr', 'imaging_only', 'allergies_and_formula')),
	"status" text DEFAULT 'active' NOT NULL CHECK ("status" IN ('active', 'revoked', 'expired')),
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_cross_org_emr_consents_org_target_patient"
		UNIQUE ("organization_id", "target_organization_id", "patient_id"),
	CONSTRAINT "chk_cross_org_emr_consents_distinct_orgs"
		CHECK ("organization_id" <> "target_organization_id")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_cross_org_emr_consents_target_patient"
	ON "cross_org_emr_consents" ("target_organization_id", "patient_id", "status");--> statement-breakpoint

ALTER TABLE "cross_org_emr_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cross_org_emr_consents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "cross_org_emr_consents";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cross_org_emr_consents"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		OR (
			"target_organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			AND "status" = 'active'
			AND "revoked_at" IS NULL
		)
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 7. RLS TESTER ROLE GRANTS (WHEN PRESENT)
-- ---------------------------------------------------------------------------
DO $$ BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."clinic_service_price_overrides" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."inter_branch_clearing_entries" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."branch_stock_transfers" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."branch_stock_transfer_items" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."franchise_network_links" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."cross_org_emr_consents" TO "dente_rls_tester";
	END IF;
END $$;
