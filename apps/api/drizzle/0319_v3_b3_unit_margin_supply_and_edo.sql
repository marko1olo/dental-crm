-- Волна V3-B3 (DDL 0319): Real-Time Visit Unit Margin, Smart Supply Chain & ЭДО/УПД Auto-Procurement
-- Идемпотентная миграция PG18 (127.0.0.1:5432) с ENABLE + FORCE ROW LEVEL SECURITY и GRANT для dente_rls_tester.

CREATE TABLE IF NOT EXISTS "inventory_suppliers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"inn" varchar(12),
	"kpp" varchar(9),
	"edo_operator" text DEFAULT 'manual' NOT NULL,
	"edo_box_id" text,
	"lead_time_days" integer DEFAULT 3 NOT NULL,
	"payment_terms_days" integer DEFAULT 0 NOT NULL,
	"phone" text,
	"email" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_inventory_suppliers_edo_operator" CHECK ("edo_operator" IN ('diadoc', 'sbis', 'manual', 'other')),
	CONSTRAINT "chk_inventory_suppliers_lead_time" CHECK ("lead_time_days" >= 0 AND "payment_terms_days" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_inventory_suppliers_org_name"
	ON "inventory_suppliers" ("organization_id", "name");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_inventory_suppliers_org_inn"
	ON "inventory_suppliers" ("organization_id", "inn");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "supplier_sku_mappings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"supplier_id" uuid NOT NULL REFERENCES "inventory_suppliers"("id") ON DELETE CASCADE,
	"supplier_sku" text NOT NULL,
	"supplier_item_name" text NOT NULL,
	"inventory_item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE CASCADE,
	"pack_multiplier" numeric(12, 4) DEFAULT '1' NOT NULL,
	"last_unit_cost_kopecks" bigint DEFAULT 0 NOT NULL,
	"last_matched_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_supplier_sku_mapping" UNIQUE ("organization_id", "supplier_id", "supplier_sku"),
	CONSTRAINT "chk_supplier_sku_pack_positive" CHECK ("pack_multiplier" > 0),
	CONSTRAINT "chk_supplier_sku_cost_nonneg" CHECK ("last_unit_cost_kopecks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_supplier_sku_mappings_org_item"
	ON "supplier_sku_mappings" ("organization_id", "inventory_item_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
	"supplier_id" uuid NOT NULL REFERENCES "inventory_suppliers"("id") ON DELETE RESTRICT,
	"order_number" text NOT NULL,
	"status" text DEFAULT 'suggested' NOT NULL,
	"total_kopecks" bigint DEFAULT 0 NOT NULL,
	"edo_upd_number" text,
	"edo_upd_date" date,
	"edo_xml_sha256" text,
	"notes" text,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"received_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_purchase_orders_status" CHECK ("status" IN ('suggested', 'draft', 'sent', 'partially_received', 'received', 'cancelled')),
	CONSTRAINT "chk_purchase_orders_total_nonneg" CHECK ("total_kopecks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_purchase_orders_org_status_created"
	ON "purchase_orders" ("organization_id", "status", "created_at" DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_purchase_orders_org_upd_sha256"
	ON "purchase_orders" ("organization_id", "edo_xml_sha256");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "purchase_order_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"purchase_order_id" uuid NOT NULL REFERENCES "purchase_orders"("id") ON DELETE CASCADE,
	"inventory_item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE RESTRICT,
	"supplier_sku" text,
	"item_title" text NOT NULL,
	"ordered_packs" numeric(12, 4) DEFAULT '1' NOT NULL,
	"pack_multiplier" numeric(12, 4) DEFAULT '1' NOT NULL,
	"ordered_base_units" integer DEFAULT 1 NOT NULL,
	"received_base_units" integer DEFAULT 0 NOT NULL,
	"unit_cost_kopecks" bigint DEFAULT 0 NOT NULL,
	"line_total_kopecks" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_purchase_order_items_qty_pos" CHECK ("ordered_packs" > 0 AND "pack_multiplier" > 0 AND "ordered_base_units" > 0 AND "received_base_units" >= 0),
	CONSTRAINT "chk_purchase_order_items_cost_nonneg" CHECK ("unit_cost_kopecks" >= 0 AND "line_total_kopecks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_purchase_order_items_org_po"
	ON "purchase_order_items" ("organization_id", "purchase_order_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_purchase_order_items_org_item"
	ON "purchase_order_items" ("organization_id", "inventory_item_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "visit_unit_economics" (
	"visit_id" uuid PRIMARY KEY REFERENCES "visits"("id") ON DELETE CASCADE NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
	"doctor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"chair_id" uuid REFERENCES "chairs"("id") ON DELETE SET NULL,
	"service_date" date NOT NULL,
	"chair_minutes" integer DEFAULT 30 NOT NULL,
	"gross_billed_kopecks" bigint DEFAULT 0 NOT NULL,
	"discount_kopecks" bigint DEFAULT 0 NOT NULL,
	"net_paid_kopecks" bigint DEFAULT 0 NOT NULL,
	"materials_bom_kopecks" bigint DEFAULT 0 NOT NULL,
	"implants_lot_kopecks" bigint DEFAULT 0 NOT NULL,
	"lab_cost_kopecks" bigint DEFAULT 0 NOT NULL,
	"acquiring_fee_kopecks" bigint DEFAULT 0 NOT NULL,
	"estimated_tax_kopecks" bigint DEFAULT 0 NOT NULL,
	"payroll_cost_kopecks" bigint DEFAULT 0 NOT NULL,
	"net_contribution_kopecks" bigint DEFAULT 0 NOT NULL,
	"margin_bps" integer DEFAULT 0 NOT NULL,
	"has_soft_negative_materials" boolean DEFAULT false NOT NULL,
	"recomputed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_visit_unit_economics_chair_minutes" CHECK ("chair_minutes" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_visit_unit_econ_org_clinic_date"
	ON "visit_unit_economics" ("organization_id", "clinic_id", "service_date" DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_visit_unit_econ_org_doctor_date"
	ON "visit_unit_economics" ("organization_id", "doctor_user_id", "service_date" DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_inventory_items_name_trgm"
	ON "inventory_items" USING gin ("name" gin_trgm_ops);--> statement-breakpoint

-- Включаем ENABLE + FORCE ROW LEVEL SECURITY и tenant_isolation на всех 5 таблицах V3-B3
ALTER TABLE "public"."inventory_suppliers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."inventory_suppliers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."inventory_suppliers";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."inventory_suppliers"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		CASE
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

ALTER TABLE "public"."supplier_sku_mappings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_sku_mappings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."supplier_sku_mappings";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."supplier_sku_mappings"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		CASE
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

ALTER TABLE "public"."purchase_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."purchase_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."purchase_orders";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."purchase_orders"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		CASE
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

ALTER TABLE "public"."purchase_order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."purchase_order_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."purchase_order_items";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."purchase_order_items"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		CASE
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

ALTER TABLE "public"."visit_unit_economics" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."visit_unit_economics" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "public"."visit_unit_economics";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "public"."visit_unit_economics"
	AS PERMISSIVE FOR ALL TO PUBLIC
	USING (
		CASE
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
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."inventory_suppliers" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."supplier_sku_mappings" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."purchase_orders" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."purchase_order_items" TO dente_rls_tester;
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."visit_unit_economics" TO dente_rls_tester;
	END IF;
END $$;
