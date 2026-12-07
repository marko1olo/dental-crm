-- ============================================================================
-- Migration 0329: Hardware Bridges, Multi-Station DICOM AE Routing,
-- CRPT 1260 Marking Validation, Crash-Safe Payment Sagas,
-- USB Rebind Self-Healing, Autoclave Batch Import & LAN Workstation Endpoints
-- Scope: Horizon H2-Delta, H3, H4, H5, H6
-- ============================================================================

-- 1. Multi-station & branch DICOM AE routing (H2-Delta / GAP-03)
CREATE TABLE IF NOT EXISTS "public"."dicom_ae_routes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"default_workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE SET NULL,
	"called_ae_title" text NOT NULL,
	"calling_ae_title" text,
	"display_label" text NOT NULL,
	"charset_profile" text NOT NULL DEFAULT 'utf8',
	"modality_override" text,
	"auto_bind_policy" text NOT NULL DEFAULT 'patient_id_then_name_dob',
	"is_active" boolean NOT NULL DEFAULT true,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_dicom_ae_routes_charset"
		CHECK ("charset_profile" IN ('utf8', 'cyrillic_iso', 'latin_translit')),
	CONSTRAINT "chk_dicom_ae_routes_bind_policy"
		CHECK ("auto_bind_policy" IN ('patient_id_only', 'patient_id_then_name_dob', 'unassigned_inbox'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_dicom_ae_routes_called_calling"
	ON "public"."dicom_ae_routes" ("called_ae_title", COALESCE("calling_ae_title", '*'));

CREATE INDEX IF NOT EXISTS "idx_dicom_ae_routes_org"
	ON "public"."dicom_ae_routes" ("organization_id");

-- 2. Off-TX <50ms WebP preview cache columns on existing imaging tables (H2-Delta)
ALTER TABLE "public"."imaging_studies"
	ADD COLUMN IF NOT EXISTS "preview_thumb_path" text,
	ADD COLUMN IF NOT EXISTS "preview_view_path" text,
	ADD COLUMN IF NOT EXISTS "preview_generated_at" timestamp with time zone;

ALTER TABLE "public"."imaging_instances"
	ADD COLUMN IF NOT EXISTS "preview_thumb_path" text,
	ADD COLUMN IF NOT EXISTS "preview_view_path" text;

-- 3. Deterministic fiscal idempotency, provider routing & CRPT metadata on fiscal_receipt_queue (H3 / GAP-01)
ALTER TABLE "public"."fiscal_receipt_queue"
	ADD COLUMN IF NOT EXISTS "workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "fiscal_provider" text NOT NULL DEFAULT 'atol_dto10',
	ADD COLUMN IF NOT EXISTS "external_request_id" text,
	ADD COLUMN IF NOT EXISTS "next_retry_at" timestamp with time zone NOT NULL DEFAULT now(),
	ADD COLUMN IF NOT EXISTS "marking_validation_json" jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_fiscal_receipt_queue_org_ext_req"
	ON "public"."fiscal_receipt_queue" ("organization_id", "external_request_id")
	WHERE "external_request_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_fiscal_receipt_queue_retry"
	ON "public"."fiscal_receipt_queue" ("status", "next_retry_at");

-- 4. CRPT Chestny Znak Permissive Mode checks log (PP RF 1944, Tag 1260) (H3)
CREATE TABLE IF NOT EXISTS "public"."fiscal_marking_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"fiscal_queue_id" uuid REFERENCES "public"."fiscal_receipt_queue"("id") ON DELETE SET NULL,
	"kiz_sha256" text NOT NULL,
	"req_id" text NOT NULL,
	"req_timestamp" bigint NOT NULL,
	"check_mode" text NOT NULL DEFAULT 'online_cdn',
	"is_allowed" boolean NOT NULL,
	"block_reason" text,
	"tag_1260_json" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_fiscal_marking_mode" CHECK ("check_mode" IN ('online_cdn', 'local_module'))
);

CREATE INDEX IF NOT EXISTS "idx_fiscal_marking_checks_org_queue"
	ON "public"."fiscal_marking_checks" ("organization_id", "fiscal_queue_id");

-- 5. Crash-Safe Payment Execution Saga: POS/SBP -> PG18 Ledger -> KKT (H4 / GAP-02)
CREATE TABLE IF NOT EXISTS "public"."payment_execution_sagas" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE SET NULL,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"invoice_id" uuid REFERENCES "public"."patient_invoices"("id") ON DELETE SET NULL,
	"visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL,
	"client_mutation_id" text NOT NULL,
	"operation_kind" text NOT NULL DEFAULT 'sale',
	"payment_channel" text NOT NULL,
	"amount_kopecks" bigint NOT NULL,
	"state" text NOT NULL DEFAULT 'INITIATED',
	"provider_order_id" text,
	"qrc_id" text,
	"provider_trx_id" text,
	"rrn" text,
	"auth_code" text,
	"card_mask" text,
	"slip_text" text,
	"payment_id" uuid REFERENCES "public"."payments"("id") ON DELETE SET NULL,
	"fiscal_queue_id" uuid REFERENCES "public"."fiscal_receipt_queue"("id") ON DELETE SET NULL,
	"last_error" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_payment_sagas_org_mutation" UNIQUE ("organization_id", "client_mutation_id"),
	CONSTRAINT "chk_payment_sagas_op_kind" CHECK ("operation_kind" IN ('sale', 'refund', 'void')),
	CONSTRAINT "chk_payment_sagas_state" CHECK ("state" IN (
		'INITIATED', 'TERMINAL_PENDING', 'TERMINAL_APPROVED', 'TERMINAL_DECLINED',
		'RECONCILING_CRASH', 'NEEDS_MANUAL_RECONCILIATION',
		'LEDGER_COMMITTED', 'FISCAL_PRINTING', 'FISCAL_DEFERRED', 'COMPLETED'
	)),
	CONSTRAINT "chk_payment_sagas_amount_positive" CHECK ("amount_kopecks" > 0)
);

CREATE INDEX IF NOT EXISTS "idx_payment_sagas_org_state"
	ON "public"."payment_execution_sagas" ("organization_id", "state", "updated_at");

-- 6. Persistent USB VID:PID+Serial bindings for COM-port self-healing (H6 / GAP-06)
CREATE TABLE IF NOT EXISTS "public"."workstation_usb_bindings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"workstation_id" uuid NOT NULL REFERENCES "public"."workstation_profiles"("id") ON DELETE CASCADE,
	"hardware_device_id" uuid REFERENCES "public"."clinic_hardware_devices"("id") ON DELETE CASCADE,
	"device_role" text NOT NULL,
	"usb_vid" text NOT NULL,
	"usb_pid" text NOT NULL,
	"usb_serial_number" text NOT NULL DEFAULT '',
	"pnp_instance_prefix" text NOT NULL DEFAULT '',
	"last_com_port" text,
	"baud_rate" integer NOT NULL DEFAULT 115200,
	"rebind_count" integer NOT NULL DEFAULT 0,
	"last_rebound_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_ws_usb_binding" UNIQUE ("workstation_id", "usb_vid", "usb_pid", "usb_serial_number", "device_role")
);

CREATE INDEX IF NOT EXISTS "idx_workstation_usb_bindings_org_ws"
	ON "public"."workstation_usb_bindings" ("organization_id", "workstation_id");

-- 7. Idempotent batch autoclave log import (Melag / W&H / Euronda) (H5 / GAP-05)
CREATE TABLE IF NOT EXISTS "public"."autoclave_import_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE SET NULL,
	"vendor" text NOT NULL,
	"autoclave_serial" text NOT NULL DEFAULT '',
	"source_file_name" text NOT NULL,
	"source_file_sha256" text NOT NULL,
	"imported_cycles_count" integer NOT NULL DEFAULT 0,
	"imported_tests_count" integer NOT NULL DEFAULT 0,
	"labels_printed_count" integer NOT NULL DEFAULT 0,
	"imported_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_autoclave_import_org_sha256" UNIQUE ("organization_id", "source_file_sha256"),
	CONSTRAINT "chk_autoclave_vendor" CHECK ("vendor" IN ('melag', 'wh_lisa', 'euronda', 'generic'))
);

CREATE INDEX IF NOT EXISTS "idx_autoclave_import_batches_org_imported"
	ON "public"."autoclave_import_batches" ("organization_id", "imported_at");

-- 8. LAN HTTPS, Firewall, 2nd display & Self-Healing columns on workstation_profiles (H5/H6)
ALTER TABLE "public"."workstation_profiles"
	ADD COLUMN IF NOT EXISTS "lan_https_port" integer NOT NULL DEFAULT 4443,
	ADD COLUMN IF NOT EXISTS "local_agent_port" integer NOT NULL DEFAULT 4190,
	ADD COLUMN IF NOT EXISTS "ca_fingerprint_sha256" text,
	ADD COLUMN IF NOT EXISTS "second_monitor_display_id" text,
	ADD COLUMN IF NOT EXISTS "firewall_status_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	ADD COLUMN IF NOT EXISTS "last_self_heal_at" timestamp with time zone;

-- ============================================================================
-- Mandatory Tenant Isolation (ENABLE + FORCE RLS + Regex-UUID + dente_rls_tester)
-- ============================================================================
DO $$
DECLARE
	tbl text;
	h_tables text[] := ARRAY[
		'dicom_ae_routes',
		'fiscal_marking_checks',
		'payment_execution_sagas',
		'workstation_usb_bindings',
		'autoclave_import_batches'
	];
BEGIN
	FOREACH tbl IN ARRAY h_tables LOOP
		EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
		EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation" ON "public".%I', tbl);
		EXECUTE format(
			'CREATE POLICY "tenant_isolation" ON "public".%I USING (NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' AND organization_id = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid) WITH CHECK (NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' AND organization_id = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid)',
			tbl
		);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public".%I TO dente_rls_tester', tbl);
		END IF;
	END LOOP;
END $$;
