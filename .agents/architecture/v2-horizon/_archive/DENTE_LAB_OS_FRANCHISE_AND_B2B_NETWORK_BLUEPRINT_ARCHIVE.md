# Архив DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT

> **Дата архивации:** `2026-12-27` (`HEAD = 837b4754ac`, ветка `main`). Источник: [`DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md`](../DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md).
> **Правило сохранности:** все разделы ниже перенесены **дословно 1:1 без потери строк**. В рутинной работе архив не читать — открывать только при сверке деталей исторических срезов, DDL или полных листингов.

---

<!-- ARCHIVED_FROM: DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md:397-1020 -->
> **Архивный фрагмент:** `DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md`, строки `397–1020` — Разделы 5.1–5.3. Полные SQL DDL 0341, 0342 и dente_control_plane

### 5.1 Тенантный DDL `apps/api/drizzle/0341_v3_lab_os_production_qr_and_b2b_network.sql`

```sql
-- Wave V3-LAB-1..4 (DDL 0341): DENTE Lab OS — Production Pipeline, Technician Piecework Payroll,
-- ZrO2 Nesting Disks / Ti-Base / Resin COGS, STL/CAD Mesh Inspector, Box QR Logistics + public_route_index,
-- Guest Intake Bridge (Non-DENTE Clinics), Bilateral B2B Invoicing & EDO UPD 5.03.
-- 100% PG18 + uuidv7() + BIGINT *_kopecks + FORCE ROW LEVEL SECURITY.

-- ---------------------------------------------------------------------------
-- 1. ORGANIZATION KIND & EXTERNAL GUEST CLINICS DIRECTORY (FOR DENTAL LABS)
-- ---------------------------------------------------------------------------
ALTER TABLE "organizations"
	ADD COLUMN IF NOT EXISTS "organization_kind" text NOT NULL DEFAULT 'clinic';--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_kind'
	) THEN
		ALTER TABLE "organizations"
			ADD CONSTRAINT "chk_organizations_kind"
			CHECK ("organization_kind" IN ('clinic', 'dental_lab', 'hybrid_clinic_lab'));
	END IF;
END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_b2b_client_clinics" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"linked_dente_org_id" uuid,
	"name" text NOT NULL,
	"legal_name" text,
	"inn" text,
	"kpp" text,
	"city" text,
	"delivery_address" text,
	"contact_name" text,
	"contact_phone" text,
	"billing_email" text,
	"intake_slug" text,
	"source_crm_hint" text,
	"price_tier_discount_bps" integer NOT NULL DEFAULT 0 CHECK ("price_tier_discount_bps" BETWEEN 0 AND 10000),
	"credit_limit_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("credit_limit_kopecks" >= 0),
	"status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'paused', 'archived')),
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_lab_b2b_client_clinics_intake_slug"
	ON "lab_b2b_client_clinics" ("intake_slug") WHERE "intake_slug" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lab_b2b_client_clinics_org_status"
	ON "lab_b2b_client_clinics" ("organization_id", "status", "id");--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. PRODUCTION ROUTE TEMPLATES, CASES & STAGE RUNS (CONVEYOR + SLA)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "lab_tech_route_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"restoration_category" text NOT NULL,
	"default_sla_hours" integer NOT NULL DEFAULT 96 CHECK ("default_sla_hours" BETWEEN 1 AND 2400),
	"stages_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"is_active" boolean NOT NULL DEFAULT true,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_lab_tech_route_templates_org_code" UNIQUE ("organization_id", "code")
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_production_cases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"source_kind" text NOT NULL CHECK ("source_kind" IN ('in_house_order', 'dente_federated', 'guest_portal', 'manual_intake')),
	"local_lab_order_id" uuid REFERENCES "public"."lab_orders"("id") ON DELETE SET NULL,
	"client_clinic_id" uuid REFERENCES "public"."lab_b2b_client_clinics"("id") ON DELETE SET NULL,
	"external_order_ref" text,
	"lab_case_code" text NOT NULL,
	"patient_cipher" text NOT NULL,
	"doctor_display_name" text,
	"tooth_fdi" text NOT NULL,
	"unit_count" integer NOT NULL DEFAULT 1 CHECK ("unit_count" BETWEEN 1 AND 64),
	"material_code" text NOT NULL,
	"color_vita" text,
	"route_template_id" uuid REFERENCES "public"."lab_tech_route_templates"("id") ON DELETE SET NULL,
	"is_urgent" boolean NOT NULL DEFAULT false,
	"is_warranty_remake" boolean NOT NULL DEFAULT false,
	"parent_case_id" uuid REFERENCES "public"."lab_production_cases"("id") ON DELETE SET NULL,
	"target_fitting_at" timestamp with time zone,
	"due_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL DEFAULT 'intake' CHECK ("status" IN (
		'intake', 'cad_inspection_hold', 'in_production', 'qc_hold',
		'packed_ready', 'in_transit', 'delivered_to_clinic', 'completed', 'cancelled'
	)),
	"billed_price_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("billed_price_kopecks" >= 0),
	"computed_cogs_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("computed_cogs_kopecks" >= 0),
	"notes_sanitized" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_lab_production_cases_org_code" UNIQUE ("organization_id", "lab_case_code")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lab_production_cases_org_status_due"
	ON "lab_production_cases" ("organization_id", "status", "due_at", "id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_production_stage_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"case_id" uuid NOT NULL REFERENCES "public"."lab_production_cases"("id") ON DELETE CASCADE,
	"stage_seq" integer NOT NULL CHECK ("stage_seq" >= 1),
	"stage_code" text NOT NULL CHECK ("stage_code" IN (
		'intake_check', 'model_cast_or_3d', 'cad_design', 'cam_milling_or_cast',
		'sintering', 'ceramic_layering', 'glaze_polish', 'qc_final', 'packing'
	)),
	"assigned_technician_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"status" text NOT NULL DEFAULT 'queued' CHECK ("status" IN ('queued', 'in_progress', 'completed', 'rejected_qc', 'skipped')),
	"stage_due_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"qc_reject_reason" text,
	"notes" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_lab_production_stage_runs_case_seq" UNIQUE ("case_id", "stage_seq")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lab_stage_runs_org_tech_status"
	ON "lab_production_stage_runs" ("organization_id", "assigned_technician_id", "status", "id");--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. TECHNICIAN PIECEWORK PAYROLL (BIGINT KOPECKS) & REMAKE FAULT VERDICTS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "lab_technician_rates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"technician_id" uuid REFERENCES "public"."users"("id") ON DELETE CASCADE,
	"stage_code" text NOT NULL,
	"material_code" text NOT NULL DEFAULT '*',
	"rate_mode" text NOT NULL CHECK ("rate_mode" IN ('fixed_per_unit', 'fixed_per_case', 'percent_of_order_bps')),
	"amount_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("amount_kopecks" >= 0),
	"percent_bps" integer NOT NULL DEFAULT 0 CHECK ("percent_bps" BETWEEN 0 AND 10000),
	"urgent_multiplier_bps" integer NOT NULL DEFAULT 10000 CHECK ("urgent_multiplier_bps" BETWEEN 10000 AND 30000),
	"is_active" boolean NOT NULL DEFAULT true,
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_lab_technician_rates_scope"
	ON "lab_technician_rates" ("organization_id", "technician_id", "stage_code", "material_code") NULLS NOT DISTINCT;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_remake_fault_verdicts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"case_id" uuid NOT NULL REFERENCES "public"."lab_production_cases"("id") ON DELETE CASCADE,
	"lab_order_revision_id" uuid REFERENCES "public"."lab_order_revisions"("id") ON DELETE SET NULL,
	"root_cause" text NOT NULL CHECK ("root_cause" IN (
		'cad_defect', 'ceramic_defect', 'milling_or_equipment',
		'material_defect', 'clinic_impression_defect', 'patient_fault'
	)),
	"responsible_technician_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"fault_stage_run_id" uuid REFERENCES "public"."lab_production_stage_runs"("id") ON DELETE SET NULL,
	"clawback_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("clawback_kopecks" >= 0),
	"evidence_notes" text NOT NULL,
	"decided_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"decided_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_technician_payroll_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"technician_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE RESTRICT,
	"case_id" uuid REFERENCES "public"."lab_production_cases"("id") ON DELETE SET NULL,
	"stage_run_id" uuid REFERENCES "public"."lab_production_stage_runs"("id") ON DELETE SET NULL,
	"remake_verdict_id" uuid REFERENCES "public"."lab_remake_fault_verdicts"("id") ON DELETE SET NULL,
	"posting_period_ym" text NOT NULL CHECK ("posting_period_ym" ~ '^\d{4}-\d{2}$'),
	"entry_kind" text NOT NULL CHECK ("entry_kind" IN (
		'stage_accrual', 'remake_clawback', 'remake_clawback_reversal', 'prior_debt_carryover', 'manual_bonus', 'payout'
	)), -- Жёсткий append-only (0 DELETE), а для stage_accrual — UNIQUE частично по (organization_id, case_id, stage_run_id) WHERE entry_kind = 'stage_accrual', чтобы повторная сдача этапа ОТК не удваивала ЗП!
	"amount_kopecks" bigint NOT NULL,
	"tk_rf_capped_carryover_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("tk_rf_capped_carryover_kopecks" >= 0),
	"status" text NOT NULL DEFAULT 'accrued' CHECK ("status" IN ('accrued', 'approved', 'paid')),
	"created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lab_tech_payroll_org_period_tech"
	ON "lab_technician_payroll_entries" ("organization_id", "posting_period_ym", "technician_id", "id");--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. LAB RAW MATERIALS: ZrO2 NESTING DISKS, E.MAX BLOCKS, TI-BASE (UDI), RESINS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "lab_material_lots" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"material_kind" text NOT NULL CHECK ("material_kind" IN (
		'zirconia_disc', 'pmma_disc', 'wax_disc', 'cobalt_chrome_disc',
		'glass_ceramic_block', 'ti_base_or_abutment', 'resin_3d_bottle', 'ceramic_powder'
	)),
	"brand_and_name" text NOT NULL,
	"shade_vita" text,
	"height_mm" integer CHECK ("height_mm" IS NULL OR "height_mm" BETWEEN 6 AND 40),
	"implant_system" text,
	"lot_number" text NOT NULL,
	"udi_gtin" text,
	"qty_initial_x100" bigint NOT NULL CHECK ("qty_initial_x100" > 0),
	"qty_remaining_x100" bigint NOT NULL, -- допускает < 0 по правилу Soft Negative Stock (8v), не блокируя работу техника/врача
	"unit_measure" text NOT NULL CHECK ("unit_measure" IN ('pcs', 'ml', 'g')),
	"unit_cost_kopecks" bigint NOT NULL CHECK ("unit_cost_kopecks" >= 0),
	"expires_at" date,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lab_material_lots_org_kind"
	ON "lab_material_lots" ("organization_id", "material_kind", "id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_nesting_disks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"material_lot_id" uuid NOT NULL REFERENCES "public"."lab_material_lots"("id") ON DELETE RESTRICT,
	"disk_qr_code" text NOT NULL,
	"shade_vita" text,
	"height_mm" integer NOT NULL CHECK ("height_mm" BETWEEN 8 AND 35),
	"purchase_cost_kopecks" bigint NOT NULL CHECK ("purchase_cost_kopecks" >= 0),
	"rated_units_capacity" integer NOT NULL DEFAULT 20 CHECK ("rated_units_capacity" BETWEEN 1 AND 80),
	"units_milled_so_far" integer NOT NULL DEFAULT 0 CHECK ("units_milled_so_far" >= 0),
	"allocated_cost_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("allocated_cost_kopecks" >= 0),
	"scrap_variance_kopecks" bigint NOT NULL DEFAULT 0,
	"status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'depleted', 'broken_defect')),
	"opened_at" timestamp with time zone NOT NULL DEFAULT now(),
	"closed_at" timestamp with time zone,
	CONSTRAINT "uq_lab_nesting_disks_org_qr" UNIQUE ("organization_id", "disk_qr_code")
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_material_consumptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"case_id" uuid NOT NULL REFERENCES "public"."lab_production_cases"("id") ON DELETE CASCADE,
	"material_lot_id" uuid NOT NULL REFERENCES "public"."lab_material_lots"("id") ON DELETE RESTRICT,
	"nesting_disk_id" uuid REFERENCES "public"."lab_nesting_disks"("id") ON DELETE SET NULL,
	"units_or_qty_x100" bigint NOT NULL CHECK ("units_or_qty_x100" > 0),
	"waste_factor_bps" integer NOT NULL DEFAULT 10000 CHECK ("waste_factor_bps" BETWEEN 10000 AND 25000),
	"allocated_cost_kopecks" bigint NOT NULL CHECK ("allocated_cost_kopecks" >= 0),
	"propagated_udi_lot" text,
	"recorded_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now()
	-- Вставка расхода материала атомарно уменьшает lab_material_lots.qty_remaining_x100 строго под SELECT ... FOR UPDATE ORDER BY id ASC!
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lab_material_consumptions_org_case"
	ON "lab_material_consumptions" ("organization_id", "case_id", "id");--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. CAD/STL MESH INSPECTOR REPORTS & 3D PINS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "lab_cad_inspection_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"case_id" uuid REFERENCES "public"."lab_production_cases"("id") ON DELETE CASCADE,
	"lab_order_revision_id" uuid REFERENCES "public"."lab_order_revisions"("id") ON DELETE CASCADE,
	"cad_sha256" text NOT NULL,
	"chairside_express_requested" boolean NOT NULL DEFAULT false,
	"auto_verdict" text NOT NULL CHECK ("auto_verdict" IN ('pass', 'warnings', 'reject_recommended')),
	"technician_verdict" text CHECK ("technician_verdict" IN ('accepted', 'rescan_requested', 'accepted_with_risk')),
	"metrics_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"pins_3d_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"doctor_override_accepted" boolean NOT NULL DEFAULT false,
	"doctor_override_at" timestamp with time zone,
	"inspected_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lab_cad_inspection_org_case"
	ON "lab_cad_inspection_reports" ("organization_id", "case_id", "created_at");--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. COURIER BOX QR LOGISTICS (ZERO-PHI ON BOX + public_route_index)
-- Курьер сканирует QR без авторизации -> public_route_index (route_kind='lab_box_qr') отдаёт organization_id,
-- после чего сервер открывает TX с SET LOCAL app.current_tenant и пишет событие; ответ курьеру НЕ содержит ФИО/ПДн пациента!
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "lab_box_shipments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"case_id" uuid REFERENCES "public"."lab_production_cases"("id") ON DELETE SET NULL,
	"lab_order_id" uuid REFERENCES "public"."lab_orders"("id") ON DELETE SET NULL,
	"box_qr_token_hash" text NOT NULL UNIQUE,
	"box_code" text NOT NULL,
	"direction" text NOT NULL CHECK ("direction" IN ('clinic_to_lab', 'lab_to_clinic')),
	"contents_summary" text NOT NULL,
	"status" text NOT NULL DEFAULT 'label_printed' CHECK ("status" IN (
		'label_printed', 'picked_up_from_clinic', 'received_at_lab',
		'dispatched_to_clinic', 'received_at_clinic', 'delivery_incident'
	)),
	"courier_name" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lab_box_shipments_org_status"
	ON "lab_box_shipments" ("organization_id", "status", "updated_at", "id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lab_box_scan_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"shipment_id" uuid NOT NULL REFERENCES "public"."lab_box_shipments"("id") ON DELETE CASCADE,
	"event_status" text NOT NULL,
	"actor_kind" text NOT NULL CHECK ("actor_kind" IN ('clinic_staff', 'lab_staff', 'courier')),
	"actor_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	"components_complete" boolean NOT NULL DEFAULT true,
	"incident_notes" text,
	"client_scanned_at" timestamp with time zone NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_lab_box_scan_events_org_idem" UNIQUE ("organization_id", "idempotency_key")
);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 7. BILATERAL B2B BILLING & EDO UPD 5.03 EXTENSIONS ON lab_settlement_acts
-- ---------------------------------------------------------------------------
ALTER TABLE "lab_settlement_acts"
	ADD COLUMN IF NOT EXISTS "vat_mode" text NOT NULL DEFAULT 'exempt_149_nk'
		CHECK ("vat_mode" IN ('exempt_149_nk', 'none_usn', 'usn_5', 'usn_7', 'vat_20', 'vat_22')),
	ADD COLUMN IF NOT EXISTS "vat_amount_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("vat_amount_kopecks" >= 0),
	ADD COLUMN IF NOT EXISTS "gost_qr_payload" text,
	ADD COLUMN IF NOT EXISTS "edo_provider" text CHECK ("edo_provider" IS NULL OR "edo_provider" IN ('diadoc', 'sbis', 'manual_xml')),
	ADD COLUMN IF NOT EXISTS "edo_document_id" text,
	ADD COLUMN IF NOT EXISTS "edo_status" text CHECK ("edo_status" IS NULL OR "edo_status" IN ('pending', 'sent', 'signed', 'rejected')),
	ADD COLUMN IF NOT EXISTS "disputed_order_ids_json" jsonb NOT NULL DEFAULT '[]'::jsonb;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 8. FORCE ROW LEVEL SECURITY ON ALL NEW TABLES (0341)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY[
		'lab_b2b_client_clinics',
		'lab_tech_route_templates',
		'lab_production_cases',
		'lab_production_stage_runs',
		'lab_technician_rates',
		'lab_remake_fault_verdicts',
		'lab_technician_payroll_entries',
		'lab_material_lots',
		'lab_nesting_disks',
		'lab_material_consumptions',
		'lab_cad_inspection_reports',
		'lab_box_shipments',
		'lab_box_scan_events'
	] LOOP
		EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
		EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
		EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation" ON %I', t);
		EXECUTE format($p$
			CREATE POLICY "tenant_isolation" ON %I
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR (
					coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = current_setting('app.current_tenant', true)::uuid
				)
			)
			WITH CHECK (
				coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
				AND "organization_id" = current_setting('app.current_tenant', true)::uuid
			)
		$p$, t);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO dente_rls_tester', t);
		END IF;
	END LOOP;
END $$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 9. public_route_index TRIGGERS FOR BOX QR & GUEST INTAKE SLUGS (0316)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dente_sync_pri_lab_box_shipments()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
BEGIN
	IF TG_OP = 'DELETE' THEN
		PERFORM public.dente_remove_public_route_index('lab_box_qr', OLD.box_qr_token_hash, OLD.organization_id);
		RETURN OLD;
	END IF;
	IF TG_OP = 'UPDATE' AND OLD.box_qr_token_hash IS DISTINCT FROM NEW.box_qr_token_hash THEN
		PERFORM public.dente_remove_public_route_index('lab_box_qr', OLD.box_qr_token_hash, OLD.organization_id);
	END IF;
	IF NEW.status = 'received_at_clinic' THEN
		PERFORM public.dente_remove_public_route_index('lab_box_qr', NEW.box_qr_token_hash, NEW.organization_id);
		RETURN NEW;
	END IF;
	PERFORM public.dente_upsert_public_route_index(
		'lab_box_qr',
		NEW.box_qr_token_hash,
		NEW.organization_id,
		NEW.id,
		jsonb_build_object('boxCode', NEW.box_code, 'direction', NEW.direction),
		NEW.expires_at
	);
	RETURN NEW;
END;
$fn$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_sync_pri_lab_box_shipments" ON "lab_box_shipments";--> statement-breakpoint
CREATE TRIGGER "trg_sync_pri_lab_box_shipments"
	AFTER INSERT OR UPDATE OR DELETE ON "lab_box_shipments"
	FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_lab_box_shipments();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_sync_pri_lab_guest_intake()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
BEGIN
	IF TG_OP = 'DELETE' THEN
		IF OLD.intake_slug IS NOT NULL THEN
			PERFORM public.dente_remove_public_route_index('lab_guest_intake', OLD.intake_slug, OLD.organization_id);
		END IF;
		RETURN OLD;
	END IF;
	IF TG_OP = 'UPDATE' AND OLD.intake_slug IS NOT NULL AND OLD.intake_slug IS DISTINCT FROM NEW.intake_slug THEN
		PERFORM public.dente_remove_public_route_index('lab_guest_intake', OLD.intake_slug, OLD.organization_id);
	END IF;
	IF NEW.intake_slug IS NOT NULL AND NEW.status = 'active' THEN
		PERFORM public.dente_upsert_public_route_index(
			'lab_guest_intake',
			NEW.intake_slug,
			NEW.organization_id,
			NEW.id,
			jsonb_build_object('clientClinicId', NEW.id),
			NULL
		);
	ELSIF NEW.intake_slug IS NOT NULL THEN
		PERFORM public.dente_remove_public_route_index('lab_guest_intake', NEW.intake_slug, NEW.organization_id);
	END IF;
	RETURN NEW;
END;
$fn$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_sync_pri_lab_guest_intake" ON "lab_b2b_client_clinics";--> statement-breakpoint
CREATE TRIGGER "trg_sync_pri_lab_guest_intake"
	AFTER INSERT OR UPDATE OR DELETE ON "lab_b2b_client_clinics"
	FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_lab_guest_intake();
```

---

### 5.2 Тенантный DDL `apps/api/drizzle/0342_v3_franchise_multi_inn_federation_and_cpa.sql`

```sql
-- Wave V3-FRANCHISE-1..4 (DDL 0342): Multi-INN Franchise Federation (Local Tenant Projections),
-- Symmetric 152-FZ Cross-Org E2E EMR Packets, Regional Price Corridors & Standards Compliance,
-- Anti-Tamper Zero-PHI Royalty & 8-KPI Snapshots, Federal 8-800 DPA Lead Handoffs & CPA Attribution.
-- 100% PG18 + uuidv7() + BIGINT *_kopecks + FORCE ROW LEVEL SECURITY.

-- ---------------------------------------------------------------------------
-- 1. SYMMETRIC FEDERATION LINK EXTENSION ON 0317 TABLES
-- ---------------------------------------------------------------------------
ALTER TABLE "franchise_network_links"
	ADD COLUMN IF NOT EXISTS "franchise_network_id" uuid,
	ADD COLUMN IF NOT EXISTS "pricing_tier_code" text NOT NULL DEFAULT 'standard',
	ADD COLUMN IF NOT EXISTS "marketing_fund_bps" integer NOT NULL DEFAULT 0 CHECK ("marketing_fund_bps" BETWEEN 0 AND 10000),
	ADD COLUMN IF NOT EXISTS "royalty_min_guarantee_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("royalty_min_guarantee_kopecks" >= 0),
	ADD COLUMN IF NOT EXISTS "royalty_per_chair_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("royalty_per_chair_kopecks" >= 0);--> statement-breakpoint

ALTER TABLE "cross_org_emr_consents"
	ADD COLUMN IF NOT EXISTS "franchise_network_id" uuid,
	ADD COLUMN IF NOT EXISTS "pep_signature_id" uuid,
	ADD COLUMN IF NOT EXISTS "dpa_consent_basis" text NOT NULL DEFAULT 'patient_explicit_152fz',
	ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone; -- Проверка revoked_at IS NULL перед любым cross-org обменом ЭМК (ч. 2 ст. 9 152-ФЗ!)--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. LOCAL FRANCHISE FEDERATION PROFILE & STANDARDS BUNDLES (PULL FROM CONTROL PLANE)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "franchise_local_memberships" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"franchise_network_id" uuid NOT NULL,
	"franchise_brand_name" text NOT NULL,
	"role_in_network" text NOT NULL CHECK ("role_in_network" IN ('franchisor_hq', 'franchisee')),
	"pricing_tier_code" text NOT NULL DEFAULT 'standard',
	"legal_inn" text NOT NULL,
	"dpa_agreement_ref" text,
	"dpa_signed_at" timestamp with time zone,
	"e2e_public_key_x25519" text,
	"control_plane_sync_enabled" boolean NOT NULL DEFAULT true,
	"last_standards_semver" text,
	"last_synced_at" timestamp with time zone,
	"status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'suspended', 'terminated')),
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_franchise_local_memberships_org_net" UNIQUE ("organization_id", "franchise_network_id")
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "franchise_applied_standard_bundles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"franchise_network_id" uuid NOT NULL,
	"release_semver" text NOT NULL,
	"bundle_sha256" text NOT NULL,
	"hq_ed25519_signature" text NOT NULL,
	"price_corridors_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"skills_manifest_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"branding_manifest_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"applied_at" timestamp with time zone NOT NULL DEFAULT now(),
	"applied_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
	CONSTRAINT "uq_franchise_applied_bundles_org_net_ver" UNIQUE ("organization_id", "franchise_network_id", "release_semver")
);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. ANTI-TAMPER ZERO-PHI ROYALTY, COMPLIANCE & 8-KPI OUTBOUND SNAPSHOTS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "franchise_telemetry_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"franchise_network_id" uuid NOT NULL,
	"snapshot_kind" text NOT NULL CHECK ("snapshot_kind" IN ('daily_kpi', 'monthly_royalty_close')),
	"period_key" text NOT NULL,
	"gross_paid_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("gross_paid_kopecks" >= 0),
	"refunded_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("refunded_kopecks" >= 0),
	"net_collected_kopecks" bigint NOT NULL DEFAULT 0,
	"fiscal_receipts_count" integer NOT NULL DEFAULT 0 CHECK ("fiscal_receipts_count" >= 0),
	"fiscal_total_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("fiscal_total_kopecks" >= 0),
	"active_chairs_count" integer NOT NULL DEFAULT 1 CHECK ("active_chairs_count" >= 0),
	"kpi_payload_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"compliance_deviations_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"audit_chain_head_hash" text NOT NULL,
	"accounting_period_closed" boolean NOT NULL DEFAULT false,
	"node_ed25519_signature" text NOT NULL,
	"pushed_to_control_plane_at" timestamp with time zone, -- При пересчёте открытого периода ON CONFLICT DO UPDATE сбрасывает в NULL для повторной доставки в HQ!
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_franchise_telemetry_org_net_kind_period"
		UNIQUE ("organization_id", "franchise_network_id", "snapshot_kind", "period_key")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_franchise_telemetry_org_pending"
	ON "franchise_telemetry_snapshots" ("organization_id", "pushed_to_control_plane_at", "id");--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. FEDERAL 8-800 CALLCENTER INBOUND DPA HANDOFFS & CPA ATTRIBUTION
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "franchise_inbound_lead_handoffs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"franchise_network_id" uuid NOT NULL,
	"lead_attribution_token" uuid NOT NULL,
	"dpa_consent_receipt_id" text NOT NULL,
	"consent_channel" text NOT NULL CHECK ("consent_channel" IN ('web_checkbox', 'voice_8800_recording', 'sms_otp_pep')),
	"consent_proof_sha256" text NOT NULL,
	"local_patient_id" uuid REFERENCES "public"."patients"("id") ON DELETE SET NULL,
	"local_appointment_id" uuid REFERENCES "public"."appointments"("id") ON DELETE SET NULL,
	"attribution_status" text NOT NULL DEFAULT 'accepted_new' CHECK ("attribution_status" IN (
		'accepted_new', 'rejected_existing_patient', 'visited_unpaid', 'cpa_qualified', 'expired'
	)),
	"first_payment_id" uuid REFERENCES "public"."payments"("id") ON DELETE SET NULL,
	"first_payment_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("first_payment_kopecks" >= 0),
	"cpa_ping_sent_at" timestamp with time zone,
	"attribution_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_franchise_inbound_lead_org_token" UNIQUE ("organization_id", "lead_attribution_token")
);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. E2E-ENCRYPTED CROSS-ORG EMR TRANSFER PACKETS (ZERO-KNOWLEDGE TRANSIT)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "cross_org_emr_transfer_packets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"consent_id" uuid NOT NULL REFERENCES "public"."cross_org_emr_consents"("id") ON DELETE RESTRICT, -- До выдачи ключа принимающей клинике обязательна проверка revoked_at IS NULL!
	"direction" text NOT NULL CHECK ("direction" IN ('outbound', 'inbound')),
	"counterparty_org_id" uuid NOT NULL,
	"patient_id" uuid REFERENCES "public"."patients"("id") ON DELETE SET NULL,
	"scope" text NOT NULL CHECK ("scope" IN ('full_emr', 'imaging_only', 'allergies_and_formula')),
	"packet_sha256" text NOT NULL,
	"status" text NOT NULL DEFAULT 'created' CHECK ("status" IN ('created', 'transmitted', 'imported', 'expired', 'revoked')),
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. FORCE ROW LEVEL SECURITY ON ALL NEW TABLES (0342)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY[
		'franchise_local_memberships',
		'franchise_applied_standard_bundles',
		'franchise_telemetry_snapshots',
		'franchise_inbound_lead_handoffs',
		'cross_org_emr_transfer_packets'
	] LOOP
		EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
		EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
		EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation" ON %I', t);
		EXECUTE format($p$
			CREATE POLICY "tenant_isolation" ON %I
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR (
					coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = current_setting('app.current_tenant', true)::uuid
				)
			)
			WITH CHECK (
				coalesce(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
				AND "organization_id" = current_setting('app.current_tenant', true)::uuid
			)
		$p$, t);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO dente_rls_tester', t);
		END IF;
	END LOOP;
END $$;
```

---

### 5.3 Control-Plane DDL (`dente_control_plane` — Строго ВНЕ `apps/api/drizzle/`, Zero-PHI Split `MINE-02`)

> **Железный Закон `MINE-02`:** эти таблицы живут **ТОЛЬКО** в отдельной БД `dente_control_plane` на Узле 1 (РФ, рядом с `apps/cloud-relay` и `LicensingService`) и **НИКОГДА** не содержат ФИО, телефонов, дат рождения, диагнозов или ЭМК пациентов!

| Таблица `dente_control_plane` | Назначение | Ключевые колонки и инварианты |
|---|---|---|
| `lab_os_directory_global` | Глобальный реестр ЗТЛ, подключённых к `DENTE Lab OS` (облако и `.exe`), и их публичных `lab_slug` | `lab_org_id PK`, `lab_slug UNIQUE`, `city`, `relay_endpoint_id`, `ed25519_public_key`, `specializations_json`, `sla_median_hours`, `is_public_catalog`. |
| `lab_os_federated_routes` | Маршрутизация B2B-событий `Клиника DENTE ⇄ ЗТЛ DENTE` без хранения ПДн | `id PK`, `clinic_org_id`, `lab_org_id`, `shared_channel_key_id`, `status`, `referral_credited_to_lab_org_id` (связь с `b2b_clinic_referrals`!). |
| `franchise_networks_global` | Реестр стоматологических франшиз Multi-INN | `id PK`, `hq_org_id`, `brand_slug UNIQUE`, `hq_ed25519_public_key`, `default_royalty_formula_json`, `cpa_fee_kopecks BIGINT`, `k_anonymity_min_cluster INT DEFAULT 3`. |
| `franchise_memberships_global` | Список юрлиц-франчайзи (разные ИНН!) в федерации + статус DPA `152-ФЗ` | `(franchise_network_id, member_org_id) UNIQUE`, `legal_inn`, `city`, `pricing_tier_code`, `dpa_acceptance_id FK(legal_dpa_acceptances)`, `royalty_override_json`, `ramp_up_until_ym`, `license_grace_status`. |
| `franchise_standard_releases_global` | Версионированные бандлы стандартов, `agent_skills`, брендбука и ценовых коридоров | `(franchise_network_id, release_semver) UNIQUE`, `bundle_payload_json`, `bundle_sha256`, `hq_ed25519_signature`, `published_at`. |
| `franchise_royalty_statements_global` | Автоматический биллинг роялти + маркетинг-фонда + CPA (`BIGINT *Kopecks`) | `id PK`, `franchise_network_id`, `member_org_id`, `period_ym`, `net_collected_kopecks`, `royalty_kopecks`, `marketing_fund_kopecks`, `cpa_total_kopecks`, `total_payable_kopecks`, `integrity_anomaly_flag`, `gost_qr_payload`, `edo_status`, `paid_at`. |
| `franchise_kpi_benchmarks_global` | Обезличенные 8 KPI «Лиги Клиник Франшизы» | `(franchise_network_id, member_org_id, period_key) UNIQUE`, `pricing_tier_code`, 8 колонок KPI (`*_bps` / `*_kopecks` / `*_sec`), `compliance_score_bps`. |
| `franchise_public_slot_cache` | Обезличенные свободные окна расписания для федерального колл-центра `8-800` | `member_org_id`, `city`, `specialty_code`, `doctor_public_name`, `slot_starts_at`, `duration_min`, `expires_at` (0 ПДн!). |
| `franchise_federal_lead_routing_tokens` | Токены CPA-атрибуции федерального колл-центра (0 ФИО/телефонов!) | `lead_attribution_token PK`, `franchise_network_id`, `target_member_org_id`, `dpa_consent_receipt_id`, `consent_proof_sha256`, `cpa_status`, `qualified_first_payment_kopecks`, `cpa_fee_accrued_kopecks`. |

> **Отдельный РФ-контур `franchise_callcenter_pdn_vault` (НЕ в `dente_control_plane`!):** хранит транзитные контактные данные обратившегося по `8-800` / с сайта франшизы строго до получения `201 Accepted` от клиники-франчайзи + жёсткий cron `scrub_after = now() + 72h` с генерацией Акта уничтожения и выгрузки по Приказу РКН № 179 (хранение 3 года, `152-ФЗ`).

---


