# Архив 08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT

> **Дата архивации:** `2026-12-27` (`HEAD = 5e86eafbb8`, ветка `main`). Источник: [`08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md`](../08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md).
> **Правило сохранности:** все разделы ниже перенесены **дословно 1:1 без потери строк**. В рутинной работе архив не читать — открывать только при сверке исторических срезов, DDL или закрытых досье.

---

<!-- ARCHIVED_FROM: 08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md:190-335 -->
> **Архивный фрагмент:** `08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md`, строки `190–335` — Раздел 1.6. Полный SQL DDL 0372 (auto_imaging_ingest_and_unmatched_inbox)

### 1.6. Миграция PG18 `DDL 0372`: `0372_auto_imaging_ingest_and_unmatched_inbox.sql`

> **Инварианты:** `id uuid PRIMARY KEY DEFAULT uuidv7()`, `organization_id` + `clinic_id` `NOT NULL` с `ON DELETE RESTRICT`, индексы начинаются с `(organization_id, clinic_id, ...)`, `ENABLE + FORCE ROW LEVEL SECURITY` с `initPlan` + `GRANT ... TO dente_rls_tester`.

```sql
-- Wave W66 (H-47, DDL 0372): Persistent Watch Folders, SHA-256 Ingest Fingerprints & Unmatched Radiology Inbox.
-- Idempotent PG18 DDL with uuidv7(), ON DELETE RESTRICT, and ENABLE + FORCE RLS (initPlan).

CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "imaging_watch_folders" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "workstation_id" uuid REFERENCES "workstation_profiles"("id") ON DELETE RESTRICT,
  "chair_id" uuid REFERENCES "chairs"("id") ON DELETE RESTRICT,
  "vendor_preset" varchar(48) NOT NULL DEFAULT 'generic',
  "display_name" varchar(160) NOT NULL,
  "local_folder_path" text NOT NULL,
  "include_subfolders" boolean NOT NULL DEFAULT true,
  "auto_attach_policy" varchar(40) NOT NULL DEFAULT 'chair_and_confidence',
  "is_active" boolean NOT NULL DEFAULT true,
  "last_scan_at" timestamp with time zone,
  "last_event_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "chk_imaging_watch_folders_policy"
    CHECK ("auto_attach_policy" IN ('confidence_92_plus', 'chair_and_confidence', 'always_inbox_review'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_imaging_watch_folders_org_clinic_active"
  ON "imaging_watch_folders" ("organization_id", "clinic_id", "is_active");--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_imaging_watch_folders_ws_path"
  ON "imaging_watch_folders" ("organization_id", "clinic_id", COALESCE("workstation_id", '00000000-0000-0000-0000-000000000000'::uuid), lower("local_folder_path"));--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "imaging_ingest_fingerprints" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "sha256" varchar(64) NOT NULL,
  "study_instance_uid" text,
  "source_kind" varchar(32) NOT NULL,
  "original_file_name" text NOT NULL,
  "file_size_bytes" bigint NOT NULL DEFAULT 0,
  "imaging_study_id" uuid REFERENCES "imaging_studies"("id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_imaging_ingest_fp_org_sha256"
    UNIQUE ("organization_id", "sha256"),
  CONSTRAINT "chk_imaging_ingest_fp_size_nonneg"
    CHECK ("file_size_bytes" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_imaging_ingest_fp_org_clinic_study_uid"
  ON "imaging_ingest_fingerprints" ("organization_id", "clinic_id", "study_instance_uid");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "unmatched_imaging_inbox" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "watch_folder_id" uuid REFERENCES "imaging_watch_folders"("id") ON DELETE RESTRICT,
  "imaging_study_id" uuid REFERENCES "imaging_studies"("id") ON DELETE RESTRICT,
  "source_kind" varchar(32) NOT NULL,
  "vendor_preset" varchar(48) NOT NULL DEFAULT 'generic',
  "modality" varchar(24) NOT NULL DEFAULT 'UNKNOWN',
  "original_file_name" text NOT NULL,
  "staged_storage_path" text NOT NULL,
  "preview_thumb_path" text,
  "file_size_bytes" bigint NOT NULL DEFAULT 0,
  "sha256" varchar(64) NOT NULL,
  "study_instance_uid" text,
  "parsed_full_name" text,
  "parsed_birth_date" date,
  "parsed_chart_number" text,
  "parsed_tooth_code" varchar(16),
  "parsed_hints_jsonb" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "candidates_jsonb" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "confidence_score" integer NOT NULL DEFAULT 0,
  "detected_chair_id" uuid REFERENCES "chairs"("id") ON DELETE RESTRICT,
  "detected_doctor_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "detected_visit_id" uuid REFERENCES "visits"("id") ON DELETE RESTRICT,
  "assigned_role" varchar(40) NOT NULL DEFAULT 'senior_admin',
  "status" varchar(24) NOT NULL DEFAULT 'unmatched',
  "bound_patient_id" uuid REFERENCES "patients"("id") ON DELETE RESTRICT,
  "resolved_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "resolved_at" timestamp with time zone,
  "dismiss_reason" text,
  "escalated_at" timestamp with time zone,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_unmatched_imaging_org_sha256"
    UNIQUE ("organization_id", "sha256"),
  CONSTRAINT "chk_unmatched_imaging_source"
    CHECK ("source_kind" IN ('watch_folder', 'dicom_cstore', 'dicomweb_stow', 'rvg_sensor', 'usb_media', 'archive_upload')),
  CONSTRAINT "chk_unmatched_imaging_status"
    CHECK ("status" IN ('pending_review', 'unmatched', 'bound', 'dismissed', 'expired')),
  CONSTRAINT "chk_unmatched_imaging_confidence"
    CHECK ("confidence_score" >= 0 AND "confidence_score" <= 100)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_unmatched_imaging_org_clinic_status_captured"
  ON "unmatched_imaging_inbox" ("organization_id", "clinic_id", "status", "captured_at" DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_unmatched_imaging_org_doctor_status"
  ON "unmatched_imaging_inbox" ("organization_id", "detected_doctor_id", "status");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_patients_org_fullname_trgm"
  ON "patients" USING gin ("organization_id", lower("full_name") gin_trgm_ops);--> statement-breakpoint

DO $$
DECLARE
  tbl text;
  pol text;
  tables_list text[] := ARRAY[
    'imaging_watch_folders',
    'imaging_ingest_fingerprints',
    'unmatched_imaging_inbox'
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
```

---

---

<!-- ARCHIVED_FROM: 08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md:495-613 -->
> **Архивный фрагмент:** `08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md`, строки `495–613` — Раздел 2.4. Полный SQL DDL 0373 (clinical_ops_tasks_and_shift_sweep)

### 2.4. Миграция PG18 `DDL 0373`: `0373_clinical_ops_tasks_and_shift_sweep.sql`

```sql
-- Wave W67 (H-48, DDL 0373): Clinical & Operational Action Inbox + Routing & Escalation Rules.
-- Idempotent PG18 DDL with uuidv7(), BIGINT *kopecks, ON DELETE RESTRICT, and ENABLE + FORCE RLS (initPlan).

CREATE TABLE IF NOT EXISTS "clinic_task_routing_rules" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "task_code" varchar(64) NOT NULL,
  "primary_role" varchar(40) NOT NULL,
  "secondary_role" varchar(40),
  "show_in_realtime" boolean NOT NULL DEFAULT true,
  "show_in_shift_sweep" boolean NOT NULL DEFAULT true,
  "escalate_after_hours" integer NOT NULL DEFAULT 24,
  "escalate_to_role" varchar(40) DEFAULT 'head_doctor',
  "is_enabled" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_clinic_task_routing_org_clinic_code"
    UNIQUE ("organization_id", "clinic_id", "task_code"),
  CONSTRAINT "chk_clinic_task_routing_escalate_hours"
    CHECK ("escalate_after_hours" >= 1 AND "escalate_after_hours" <= 720)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinic_task_routing_org_clinic"
  ON "clinic_task_routing_rules" ("organization_id", "clinic_id", "is_enabled");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_ops_tasks" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "dedupe_key" varchar(180) NOT NULL,
  "task_code" varchar(64) NOT NULL,
  "domain" varchar(40) NOT NULL,
  "target_role" varchar(40) NOT NULL,
  "assignee_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "patient_id" uuid REFERENCES "patients"("id") ON DELETE RESTRICT,
  "visit_id" uuid REFERENCES "visits"("id") ON DELETE RESTRICT,
  "appointment_id" uuid REFERENCES "appointments"("id") ON DELETE RESTRICT,
  "imaging_study_id" uuid REFERENCES "imaging_studies"("id") ON DELETE RESTRICT,
  "unmatched_inbox_id" uuid REFERENCES "unmatched_imaging_inbox"("id") ON DELETE RESTRICT,
  "treatment_plan_id" uuid REFERENCES "treatment_plans"("id") ON DELETE RESTRICT,
  "lab_order_id" uuid REFERENCES "lab_orders"("id") ON DELETE RESTRICT,
  "tooth_code" varchar(16),
  "title" varchar(220) NOT NULL,
  "detail" text NOT NULL DEFAULT '',
  "priority" varchar(16) NOT NULL DEFAULT 'important',
  "visibility_phase" varchar(20) NOT NULL DEFAULT 'realtime',
  "status" varchar(24) NOT NULL DEFAULT 'open',
  "estimated_revenue_kopecks" bigint NOT NULL DEFAULT 0,
  "action_kind" varchar(64) NOT NULL,
  "action_label" varchar(64) NOT NULL,
  "action_payload_jsonb" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "due_at" timestamp with time zone,
  "snoozed_until" timestamp with time zone,
  "escalated_to_role" varchar(40),
  "escalated_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  "resolved_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "resolved_reason" varchar(80),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_clinical_ops_tasks_org_dedupe"
    UNIQUE ("organization_id", "dedupe_key"),
  CONSTRAINT "chk_clinical_ops_tasks_priority"
    CHECK ("priority" IN ('urgent', 'important', 'normal')),
  CONSTRAINT "chk_clinical_ops_tasks_phase"
    CHECK ("visibility_phase" IN ('realtime', 'end_of_shift', 'escalated')),
  CONSTRAINT "chk_clinical_ops_tasks_status"
    CHECK ("status" IN ('open', 'snoozed', 'auto_resolved', 'manual_done', 'dismissed')),
  CONSTRAINT "chk_clinical_ops_tasks_revenue_nonneg"
    CHECK ("estimated_revenue_kopecks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinical_ops_tasks_org_clinic_role_status"
  ON "clinical_ops_tasks" ("organization_id", "clinic_id", "target_role", "status", "priority");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinical_ops_tasks_org_assignee_status"
  ON "clinical_ops_tasks" ("organization_id", "assignee_user_id", "status", "due_at");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinical_ops_tasks_org_patient"
  ON "clinical_ops_tasks" ("organization_id", "patient_id", "status");--> statement-breakpoint

DO $$
DECLARE
  tbl text;
  pol text;
  tables_list text[] := ARRAY[
    'clinic_task_routing_rules',
    'clinical_ops_tasks'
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
```

---


