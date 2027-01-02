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



---

<!-- ARCHIVED_FROM: 08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md (DocsSync-Wave37 / Batch370, 2026-12-31, historical logs Wave27..2026-12-28) -->

> *Предыдущий срез `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B253` ✅):*
> - **✅ `eedec32535` (`B253`, `7` ф., `13/13 mut KILLED`, `10/10 ×2`, `6/6` regress):** закрыты `5` сетевых `res.arrayBuffer()`/`fallbackRes.blob()` сайтов + `readResponseArrayBufferWithProgress` (`maxBytes`, `cancelResponseBodyQuietly`); `useCbctTunerData` (`MAX_CBCT_TUNER_VOLUME_BYTES = 512 МБ`, `byteLength === dimX*dimY*dimZ*2`, `minHU = 0`); `radiologyProgressiveLoader` (`loadGeneration` + `abort`); `useHotFolderScanner` (pre-read `0 B`/`256 МБ`/`64 МБ` + фикс тихого `catch`).
> - **🟡 Открыто (`Wave27`):** `realDicomWebClient.ts`, `sourceLoadPipelines.ts`, `cbctHumanErrorMessages.ts` (правятся в WT у `B269`); `useHotFolderScanner.ts:170` (`C:\\DenteDICOM\\Incoming`); `dicomZipExtractor.ts:353,360` + `runStlIcpRegistrationInWorkerOrFallback` (`CbctV33dStlSubpanel.tsx:141`) без `AbortSignal`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 1850ef0ff8`, `DocsSync-Wave26` — `B250`, `B240`, `B252` ✅):**
> - **✅ `7d1ca11461` (`B250`, `6` ф., `4/4 mut KILLED`, `5/5 ×2`, `check-react-hooks 0`) · `a392fc753b` (`B240`, `17` ф., `12/12 mut KILLED`, `4/4 ×2`, `route-factories OK`) · `1850ef0ff8` (`B252`, `17` ф., `@dental/shared` rebuilt, `11/11 mut KILLED`, `6/6 ×2`):** `setDefaultDecompressDebugLogger` подключён строго в ленивом `CbctMprImplantStudioModal.tsx` (НЕ в `main.tsx`, без раздутия cold-start!), добавлен IEEE-754 `TROUGH_TOLERANCE_EPS = 1e-9` в `modalStatePureHelpers.ts` (границы `0.85` / `0.1+1.05`); `imagingHelpers.ts` переведён на `reply?` → `createResponseCloseAbortScope` и `coldMediaOffloadWorker.ts` — на `combineAbortSignals` (**`apps/api/src/` прод `AbortSignal.timeout` → `0/0`** реальных вызовов); `sanitizeClinicLogoUrl` унифицирован поверх `sanitizePrintImageUrl({ allowBlob: false })`, в `PriceImportModal.tsx:216` убрано `"..."`, в `useChairsideErgonomics.ts` удалён `404` `POST /api/mdlp/queue/add`.
> - **🟡 Открыто (`Wave26`):** `B250` top-12 оставшихся runtime `SCC` (`[40, 26, 14, 10, 10, 9, 9, 7, 7, 7, ...]`) + `ALL_STATIC SCC(495)`; `B253` (`5` сетевых `res.arrayBuffer()` + `useHotFolderScanner` + `dicomZipExtractor` + ICP без `AbortSignal`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 09ee664131`, `DocsSync-Wave25` — `B244`, `B242`, `B241`, `B247` ✅):*
> - **✅ `09ee664131` (`B247`, `12/12 mut`, `4/4 ×2`, `HEAD`) · `b880aea576` (`B242`, `7` ф., `10/10 mut KILLED`, `9/9 ×2`, `57/57 regress`) · `7f1cad8f96` (`B244`, `9/9 mut`, `8/8 ×2`) · `31b650ce08` (`B241`, `8/8 mut`):** `resolveDuplicatePaymentAlertInTx` (`proactive_clinical_alerts`) подключён в полные возвраты SberPOS и `acquiringGatewayService`; `CbctV33dStlSubpanel.tsx` (`MAX_SCAN_MESH_BYTES = 100 МБ`, `isSupportedScanMeshFileName`, отмена + без `...`), `sourceLoadPipelines.ts` (потоковый `Blob` ZIP), `directRvgFileValidation.ts` (`MAX_SINGLE_RVG_FILE_BYTES = 64 МБ`, `persistRvgScanToServer` `res.ok` + size) + `useDirectRvgSensorAcquisition.ts` (лог + тост) + `DirectRvgDeviceSelector.tsx` (`maxBytes`/`onReject`), `realDicomZipLoader.ts` (`MAX_SINGLE_DICOM_FILE_BYTES = 256 МБ` / `MAX_TOTAL_DICOM_FILES_BYTES = 1024 МБ` pre-flight, mid-chunk `streamUnzipDicomZip` terminate); `"Анализ..." → 0/0` (`ImagingView`, `DicomQuickAccessActions`, `ImagingViewportControls`) и `ConsultationBottomDock.tsx:45,58,60` `clinicTimezone`; починены `dicomweb.test.ts:408` (`403/staffToken`, `28/28`, `0` шума `tx.insert`) и `v3f7ImplantStudioAndFocus6G.test.tsx:472,609` (`countPrimaryButtons`, `"6,5 мм"`).
> - **🟡 Открыто (`B253` в работе):** `5` сетевых `res.arrayBuffer()` (`useCbctTunerData.ts`, `radiologyProgressiveLoader.ts`, `realDicomTypes.ts`, `demoSliceBatchStreamer.ts`, `demoStreamPipeline.ts:125`) + `useHotFolderScanner.ts:145-166` + `dicomZipExtractor.ts:353,360` + `runStlIcpRegistrationInWorkerOrFallback` (`CbctV33dStlSubpanel.tsx:141`) без `AbortSignal`; `useRadiologyConsultationSplitController.ts:392` (`clinicTimezone`); `dicomwebRegistration.ts:65-71` (устаревший текст ошибки про секрет администратора вместо `staffToken`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B227`, `B228`, `B218`, `B235`, `B234`, `B232`, `B238` ✅):*
> - **✅ `d87ae14fc0` (`B227`, `10/10 mut`, `6/6 ×2`) · `f1372c28fa` (`B228`, `8/8 mut`, `54/54 PASS`):** `resolveDuplicatePaymentAlertInTx` (Zero-DDL `jsonb` merge в `proactiveAlertsRepository.ts`) подключён во все `4` точки полного возврата/реверса Сбер/СБП; все `22` литеральных `alertDomain` из `apps/api/src` покрыты в `PROACTIVE_ALERT_DOMAIN_LABELS_RU` (`+unmatched_imaging`, `+duplicate_payment_conflict`).
> - **✅ `36fae20277` (`B218`, `8/8 mut`) · `8a42c34581` (`B235`, `8/8 mut`, `9/9 ×2`) · `3a43653ced` (`B234`, `10/10 mut`, `7/7 ×2`, `shared` rebuilt) · `cf5426a173` (`B232`, `8/8 mut`):** `/decomposer CbctMprImplantStudioModal.tsx` (`1190L → 351L` + `5` DAG-секций); `MAX_SCAN_MESH_BYTES = 100 МБ`, `pxEps = 1e-4` 2D SDF, `Blob` streaming ZIP (`CbctSecondStudyModal.tsx:261`); SSOT `sanitizePrintImageUrl` (`radiologyErgonomics 13/13`), `filmstripTypes`/`useImagingExport` TZ; SSOT `createResponseCloseAbortScope`/`attachResponseStreamAbortGuard`.
> - **✅ `52dafa8885` (`B238`, `10` ф., `10/10 mut`, `3/3 ×2`, `HEAD`) · открыто (`B240`/`B241`/`B242`):** разорван `#980` (`streamDecompress.ts → clientLogger.ts` `131→2`, `AbortError` при `{ done: true }`) и `/decomposer useCbctStudioModalState.ts` (`753L → 139L` + `4` DAG-модуля). Остаются: внутренний цикл `clientLogger → batchTransport:20 → denteRequestHeaders:15 → clientLogger`, `modalStatePureHelpers.ts:18`, `setDefaultDecompressDebugLogger` в `App.tsx`; `4` OOM-сайта `file.arrayBuffer()` (`CbctV33dStlSubpanel.tsx:75,212-213`, `sourceLoadPipelines.ts:83`, `directRvgFileValidation.ts:494`, `realDicomZipLoader.ts:41` — `B242`) + `5` сетевых `res.arrayBuffer()` без капа; `imagingHelpers.ts:147` (`request.raw.once("close")`, `B240`); `ConsultationBottomDock.tsx:122,241` + `radiologyConsultationSplitModules/*` без `clinicTimezone`; `3` `"Анализ..."` в `imaging/` (`ImagingView.tsx:316`, `DicomQuickAccessActions.tsx:50`, `ImagingViewportControls.tsx:93`); `dicomweb.test.ts:408` (`403 !== 200`, `B241`) и `v3f7ImplantStudioAndFocus6G.test.tsx:472,609` (`B241`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B203`, `B206`, `B212`, `B213`, `B214`, `B217`, `B220`, `B223`, `B224`, `B226` ✅):*
> - **✅ `1f9a74d5df` (`B226`, `8/8 mut`, `50/50 PASS`, `HEAD`) · `7e1590c177` (`B224`, `12/12 mut`, `64/64 PASS`) · `3d1ffcc4c9` (`B223`, `9/9 mut`) · `240b5891a9` (`B220`, `9/9 mut`, `29/29 PASS`):** `cbctVolumeCompare.ts` scale-invariant bound epsilon (`47% → 100%` overlap NIfTI-1 float32, cap `<=0.25*spacing`) + pre-read `MAX_COMPARE_VOLUME_BYTES = 160 MB` и format guard до `file.arrayBuffer` в `CbctTools3DMenu.tsx`; XSS-санитизация `imagingPrintTemplate.ts` (`sanitizePrintStudyImageUrl`, `filterStyle`, `rotationDeg`, `escapeHtml`, снят фантом заголовка клиники), `ScanHistoryRow.tsx` и `DicomViewerModal.tsx` переведены на `clinicTimezone` (`0` local-TZ в `imaging/`), сняты UUID `aria-label` и `substring`; `createImagingRequestAbortScope` с `removeListener` в `finally` (`imagingHelpers.ts:134-155`); `/decomposer` `mpr/pdfEmbeddedImageExtractor.ts` (`1255L → 32L` + `4` DAG-модуля, `maxCog 43`, single-alloc PNG).
> - **✅ `8c37f53799` (`B217`, `10/10 mut`, `55/55 PASS`) · `7634674918` (`B203`, `10/10 mut`, `7/7 ×2`) · `8c11626713` (`B206`, `6/6 mut`, `60/60 ×2`):** `/decomposer` `cbctTools3DActions.ts` (`1614L → 97L` + `6` DAG, `.nii.gz` async `MAX_COMPARE_VOLUME_BYTES = 160 MB`) и `useCbctStudioController.tsx` (`1086L → 337L`, `maxCog 6` + `4` DAG); сняты обратные импорты `dicomHeaderParser`/`dicomSliceHeaderParser` (`TS7022` `cbctArchFocalTrough:235`, `-76L net`).
> - **✅ `c62babbf59` (`B212`, `9/9 mut`, `FORCE RLS 4/4 ×2`) · `3ad5356a25` (`B214`, `8/8 mut`) · `bf768ff0d6` (`B213`, `11/11 mut`):** домен `duplicate_payment_conflict` в живой таблице `proactive_clinical_alerts` (`0` DDL; `clinical_ops_tasks` в PG18 отсутствует); **2FP удалён `DicomImportHeader.tsx`**; починен `DicomImportManagerModal` + TZ.
> - **🟡 Открыто / `WT`:** цикл `#980` (`mpr/niftiIo/streamDecompress.ts:6 → clientLogger.ts:24 → staffTelemetryService.ts`); `raw.once("close")` в `studiesBindingHandler.ts:518`, `studiesFileStreamHandler.ts:118`, `cephRoutes.ts:110` (`B232`); `unmatched_imaging` и `duplicate_payment_conflict` метки в `WT` `patientReplyAlerts.ts:109-110` (`B228`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B200` + `B197` + `B196` + `B199` + `B201` ✅ поверх `B191`):*
> - **✅ `fcfc60ad44` (`Batch200`, `6` ф., `8/8 mut`, `8/8 ×2 + 53/53 regress`) · `8d0a0574d9` (`Batch197`, `6` ф., `8/8 mut`, `6/6 ×2 + 33/33 regress`):** `/decomposer` **`mpr/cbctNiftiIo.ts`** (`839L → 95L` фасад + `4` zero-copy DAG-модуля в `mpr/niftiIo/`, макс. `cog=33`, NIfTI-2 и `vox_offset` bounds guards) и **`mpr/cbctMetaNrrdIo.ts`** (`1050L → 206L` фасад + `4` zero-copy DAG-модуля в `mpr/metaNrrdIo/`, макс. `cog=23`, pre-alloc ASCII и пустые MetaImage header guards).
> - **✅ `908614c0da` (`Batch196`, `8/8 mut`) · `3f71e01f04` (`Batch199`, `8/8 mut`) · `8341ddf93a` (`Batch201`, `5/5 mut`):** `res.body.cancel()` на HTTP-ошибке и abort-гонке в `executeImageIdsCbctLoad` (`sourceLoadPipelines.ts`), `clinicTimezone` в `matchesDatePreset` (`radiologyStudyFilters.ts`); убраны многоточия в статусах скана/импорта (`CtSelectorDownloadsSection`, `HardwareSensorGatewayCard`, `PriceImportModal`), 2FP `DicomImportHeader.tsx` удержан (живой); `xrayStorageAndDicomIndexing.test.ts` мигрирован на подписанный `issueStaffSession` + `FORCE RLS`.
> - **🔎 Факт БД (`rg` на `2026-12-30`):** таблицы **`clinical_ops_tasks` в PG18 / `apps/api/src` НЕ существует (`0` вхождений)**! Живой Zero-DDL SSOT центра задач — **`proactive_clinical_alerts`** (`apps/api/src/db/schema/aiOps.ts:96-153`, уникальность `uq_proactive_clinical_alerts_org_domain_dedupe`, индексы `org_status_domain`, `org_expires`, `patient_id`). Будущий домен **`duplicate_payment_conflict`** (`B212`) подключается сюда без DDL!
> - **🟡 Открытые хвосты:** `/decomposer` `CbctMprImplantStudioModal.tsx` (`1148L`), `cbctTools3DActions.ts` (`1490L`), `pdfEmbeddedImageExtractor.ts` (`1163L`); `08AA-W5b` `R/T` на `panoramic`/`cross_section`; `formatStudyDateKey` TZ (`B213`); обратные импорты `dicomHeaderParser/* → dicomMultiFrameParser.ts`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = d134816f1d`, `DocsSync-Wave21` — `B191` ✅ поверх `B179` + `B180` + `B182` + `B181` + `B188`):*
> - **✅ `12fab89831` (`Batch191`, `6` ф., `9/9 mut`, `46/46 regress`):** `/decomposer` **`dicomMultiFrameParser.ts`** (`762L → 211L` / `212L` с EOF + `4` zero-copy DAG-модуля в `dicomMultiFrame/`: `overlayAndHeaderReaders.ts`, `tagFrameReader.ts`, `types.ts`, `voxelCalibration.ts`, макс. `cog=34`, `0 .slice()`, long-VR bounds guard, nested-`SQ` изоляция с сохранением `FunctionalGroups`). *Хвост:* перевести `dicomHeaderParser/{tagValueReaders,transferSyntaxMeta,voxelSliceDecoder}.ts` на leaf `dicomMultiFrame/*` (сейчас обратные импорты через фасад).
> - **🟡 Хвосты (`B196`/`B197` в работе!):** `res.body.cancel()` на ошибочном HTTP в `executeImageIdsCbctLoad` (`mpr/dicomLoader/sourceLoadPipelines.ts:248`, **в работе `B196`**); `/decomposer` **`mpr/cbctMetaNrrdIo.ts` (`1050L`, в работе `B197`)**; прочие соседи (`mpr/cbctNiftiIo.ts` `839L`, `studioModal/useCbctStudioController.tsx` `1086L`, `CbctMprImplantStudioModal.tsx` `1190L`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 05c5c04813`, `DocsSync-Wave20` — `B179` + `B180` + `B182` + `B181` + `B188` ✅):*
> - **✅ `05c5c04813` (`Batch188`, `9/9 mut`, `81/81 regress`):** сняты коммерческие бренды в `DicomImportManagerModal.tsx:40,53`, `DicomImportHeader.tsx:34` и `ImagingStageButtons.tsx:57` (тех-матчеры `romexis`/`ez3d` сохранены). *В работе `B199`:* 2FP-кандидат `DicomImportHeader.tsx`, `3` кнопки `"Сканирование..."`; остаток `demoPatientStudies*`.
> - **✅ `db5b0e18ae` (`Batch180`, `9/9 mut`, `6/6 ×2`):** `RadiologyPatientResultsList.tsx:55` (`isToday` через `clinicTimezone`), `RadiologyPatientSearchModal.tsx:71`, `matchesDatePreset` TZ, `pluralizeRu`, `radiologyPatientSearchAndTimeline.test.tsx` (`11/11`), `cbctAreaArrowTools.ts` (перенос строк без `...` + bounds clamp), `MedicalRecordStudioModal.tsx:500` (`buildProtocolDiaryEntry`). *Хвосты (`B196`):* `shiftApiUtils.ts:56,58`, `timelineFilterUtils.ts:28`, `radiologyStudyFilters.ts:18`.
> - **✅ `8d3aa0f0b4` (`Batch179`, `7` ф., `10/10 mut`, `12/12 ×2`, `batch88 843/46 PASS`) · `e77c33677c` (`Batch182`, `6` ф., `8/8 mut`, `116+` тестов PASS) · `734960a86f` (`Batch181`, `16/16 mut`):** `/decomposer` **`useCbctDicomLoader.ts`** (`1240L cog 424 / maxFn 404 → 285L` фасад `cog 27` + `5` ациклических DAG-модулей в `mpr/dicomLoader/`, `0` циклов, `0` лишних копий `Int16Array`, `6` edge-фиксов: `activeLoadIdRef += 1` при unmount, fast-exit `fetchWithTimeout` на aborted `outerSignal`, `res.body.cancel()` на ретраях `429/502/503`, `isMounted() && isCurrentLoad()` на `window.__cbctDemoVolume`, superseded-guard в `catch` `executeDemoCbctLoad`, пустой `validBatch` guard в `demoSliceBatchStreamer`); `/decomposer` **`dicomSliceHeaderParser.ts`** (`780L cog 1329 → 109L` фасад + `4` zero-copy DAG-модуля в `dicomHeaderParser/`, max `cog=41`, `0 .slice()`, long-VR bounds-guard против `RangeError`); удалены все `16` оставшихся `organizationid` header-схем в `apps/api/src/routes` (`0` left).
> - **🟡 Хвосты (`B191`/`B196`/`B197` в работе!):** **`apps/web/src/components/radiology/dicomMultiFrameParser.ts` (`762L`, в работе `B191`)** + риск nested-`SQ` в `dicomHeaderParser` при `i += 2`; `res.body.cancel()` на ошибочном HTTP в `executeImageIdsCbctLoad` (`mpr/dicomLoader/sourceLoadPipelines.ts:248`, **в работе `B196`**); `/decomposer` **`mpr/cbctMetaNrrdIo.ts` (`1050L`, в работе `B197`)**; прочие соседи (`mpr/cbctNiftiIo.ts` `839L`, `studioModal/useCbctStudioController.tsx` `1086L`, `CbctMprImplantStudioModal.tsx` `1190L`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = da32d733e5`, `DocsSync-Wave19` — `B166` ✅ + `B173` ✅ + `B161/162` ✅):*
> - **✅ `a44f14a606` (`Batch166`, `31` ф., `12/12 mut`, `6/6 ×2`) · `7ba8ae2a6f` (`Batch173`, `9/9 mut`) · `aae88d40d7` (`B161`, `14/14 mut`) · `e3f052b40c` (`B162`, `11/11 mut`):** `08AA-W1` sidecar `.strict()` Zod (`isManual`), `08AA-W5b` `R`/`T` (`area` Shoelace `мм²`, `arrow_label` `CbctArrowLabelPrompt` Darkroom) на ортогональных MPR-срезах, GLSL-фикс `cbctPanoramicMprShaders.ts:379,407` (`u_airCutoffHU <= -1000`); `radiologyPatientSearch/utils.ts` без фантомных дат/актёров через `@dental/shared` datetime; nerve darkroom RGBA test; `visiographFindings.test.ts` починен. *Хвосты:* `R`/`T` на `panoramic`/`cross_section` (`curvedOverlay`/`curvedViewport`), `cbctAreaArrowTools.ts:225` (`>34` симв. с `...`), `radiologyPatientSearch/utils.ts:107` (`specialty`), `RadiologyPatientResultsList.tsx:55`/`RadiologyPatientSearchModal.tsx:71`/`radiologyPatientSearchAndTimeline.test.tsx:155` (`B180` в работе), бренды в `DicomImport*`, `ImagingStageButtons.tsx:57`, `demoPatientStudies*.ts`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 2d997337c6`, `DocsSync-Wave18`)*
> - **✅ `9664dea5df` (`Batch152`, `17` ф., `10/10 mut`, `2× PASS`) · `2d997337c6` (`Batch160`, `10` ф., `11/11 mut`, `2× PASS`) · `81d3d83285` (`Batch165`, `27` ф., `12/12 mut`):** единый 1-`Int16Array` `clippedVoxelCount` доведён до **`dicomProgressiveLod.ts`**, **`dicomMultiFrameParser.ts`**, **`dicomMultiFrameLoader.ts`**, **`dicomSliceHeaderParser.ts`** и **`CbctDataPanel.tsx`** (хвост `B136` закрыт!); `previewSvg.ts` → `#0f766e`, `DEFAULT_VISIOGRAPHY_VISITS` закрыт за `isDemoShowcaseMode()` (*новый хвост `B173`:* `radiologyPatientSearch/utils.ts:22,41,47` — `"2026-10-03"`, `"Лечащий врач"`/`"Врач-рентгенолог"`, `"2026-10-02"`); в `components/radiology/{rvgStyles,tuner}/*.css` сняты `#2dd4bf` и `var(--ok-fg,#...)`.
> - **Предыдущий срез (`HEAD = 8e9f696c15`, `DocsSync-Wave16` — `B145` ✅ + `B142` ✅ + `B136` ✅ + `B137` ✅ + `B126` ✅ + `B117 W0c-2b` ✅ + `B119 W0c-2c/1b` ✅ + `B115` ✅ + `B90 W0c-1` ✅ + `B104+105 / W0c-2a` ✅ + `B100 git rm DicomHotFolderPanel` ✅ + `B68/83/86/91/93` ✅):**
> - **✅ `0e7b2e68f1` (`B142`, `10/11 mut`, `FORCE RLS`) · `71bfe0ccba` (`B145`, `10/10 mut`, `7/7 ×2`):** `evaluateClinicalAccess` (`152-ФЗ`) на `/photos` и `/photo-protocol`; консолидация `3` WS URL → `resolveClinicWsUrl`. *Связанный открытый хвост:* `radiologyPatientSearch/types.ts:255` (`demoMarkers=0`).
> - **✅ `3402fc31aa` (`Batch136`, `8` ф., `+991/-115`, `10/10 mut`, `4/4 ×2`) · `598a3b7a06` (`Batch137`, `21` ф., `8/8 mut`) · `c90ed9eafa` (`Batch117 / W0c-2b`, `4` ф., `9/10 mut`, `7/7 ×2`):** смонтирован честный darkroom **`cbct-clipped-voxel-badge`** (`>0` only, `15.7:1`) в `CbctMprViewportsGrid.tsx`, проброшена `clippedVoxelCount` через `cbctMprMath.ts` / `dicomMultiFrameLoader.ts` (`1 Int16Array alloc`) / `cbctWorkerDicomHandlers.ts` / `useCbctDicomLoader.ts` / `syncFallbackReslice.ts`, выровнен `cbctRomexisHud.test.ts` (`10 мм`); **`B137`:** `RadiologyReferralPreviewPane:75` QR `p-2 data-preserve-white`, `ImagingStudyListEmptyState:93`, `scanner:117`; **`B117`:** FOV-адаптивные `adaptiveBoneTails` + `ridgeViterbiArchSolver halfU` + connected `H5c` ramus + circular FOV vacuum trim (слепой **`flash 18/20 = 90.0% REAL_DIFF`**; **`DeepSeek 4.1 LOCKED`**). *Открытый хвост **`B136`** (`B152`):* **`dicomProgressiveLod.ts`** + **`mpr/data/CbctDataPanel.tsx`** (`0` хитов `clippedVoxelCount`).
> - **✅ `b87121016c` (`Batch126`, `129` ф., `10/12 mut`, запушено!):** `radiology/` `135 → 3` ф., `cbctTunerStyles.css:10` `@layer components`, `mobileRadiology.css`/`rvgDarkTheme.css` `0` `#0d9488`, `MobileFilterPopover.tsx:45,79,90` `>=44px` (`cbctRomexisHud.test.ts` синхронизирован в `B136`).
> - **✅ `219d825eaa` (`Batch119 / W0c-2c + W0c-1b`, `15` ф., `+847/-168`, `11/11 mut`) + `5c14a5b05f` (`Batch115`):** закрыт **баг #4** (`cbctAutoArchV2Contracts.ts:439` `affineGain [0.02..0.85]/[1.15..5.0]` + finite guards), `resolvePanoramicSoftVacHU` вынесена в leaf `cbctLutMath.ts` + фикс инверсии `hybridEdge1`, добит `W0c-1b` (`12→6.5 мм`, в т.ч. `doctorCbctSettingsDefaults`), добавлена **`Int16 clippedVoxelCount`** телеметрия в `realDicomVoxelIngestion.ts`, `dicomSliceHeaderParser.ts`, `cbctMprMath.ts`, `cbctWorkerBridgeTypes.ts`, `cbctSliceWorkerTypes.ts`, `cbctWorkerDicomHandlers.ts`, `sliceDispatchEngine.ts`, `syncFallbackReslice.ts` *(остаётся подключить в `dicomMultiFrameLoader.ts` и UI-бейдж предупреждения в `useCbctDicomLoader.ts`!)*.
> - **✅ `d09fcf79e3` (`Batch104+105 / W0c-2a`, `20/21 mut`) + `2eefd41dfc` (`Batch90 / W0c-1`, `13/13 mut`) + `3ace3ec242` (`Batch100`, `9/10+1 rm`):** закрыты **баги #1** (`panoThicknessMm` дефолт/сброс/`16` пресетов `12.0 → 6.5 мм`) и **#2** (`minHeightMm` адаптивный + `shouldClampZ > 0`, `F1 9/10`, `F2 8.5/10`, `F6 8.5/10`, `blkRows 35–42% → 0–0.64%`, `C01/C04/C11 maxAbsDiff=0`); `git rm` сироты `DicomHotFolderPanel.tsx` (живой `constants.ts` сохранён для `DicomServerConfigPanel`); `resolvePanoramicSoftVacHU`, `escapePriority+2`. **Открыт 1 оставшийся баг `W0c`:** **#3** `adaptiveBoneTails:47,87,97` (`W0c-2b` `B117` в работе) + `Int16Array C01 calMax=29548/32767` / `clippedVoxelCount` UI-бейдж. **`DeepSeek 4.1 LOCKED` до `W0c-2b`!**
> - **✅ `1065f28663` (`Batch86`, `10` ф., `9/9 mut`) + `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`) + `e9c5e7ed5c` (`Batch93`, `14` ф., `10/10 mut`):** WebGL2 C¹ metal shoulder и `Escape`-стек КТ (`modalBackStack`), единый `isAbortError` в `@dental/shared` (вкл. `useCbctDicomLoader`), `taskAssigneeRoleSchema` вместо коллизии имени `StaffRole`.
> - **🔬 `W0c` КЛКТ (`manifest_w0c.json`, `RSS=693.1 MB`, `clamp16=0`, 152-ФЗ PASS):** `12.0 → 6.5 мм` — `lapRoots 5.53→7.55`, слепой `flash 1/19 → 18/19`, `4` прод-бага (`panoThicknessMm: 12.0`, `minHeightMm: 55.0`, `adaptiveBoneTails:47,87,97`, `cbctAutoArchV2Contracts:439`); `DeepSeek 4.1 LOCKED` до `W0c-2`.
> - **✅ `ff86bba24a` (`Batch68`, `19` ф., `+3259/-197`, `10/10 mut`, `FORCE RLS` verified):** **`08P` Фаза A Zero-DDL** — `packages/shared/src/imaging/imagingFilenameParser.ts` (`771L`), скоринг кресла `+94`/`-45` (`bindingOrchestrator.ts`, `fioMatcher.ts`, `dicomPatientAutoBinder.ts`), **`apps/api/src/services/tasks/actionTaskMaterializer.ts`** (`980L`) поверх `proactive_clinical_alerts`, `dicomRoutes.ts:66` (`=== "solo_doctor"`), чистка `emrSaviorDaemon.ts` / `ztlLookAheadDaemon.ts`.
> - **✅ `5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`):** добавлен `electron/src/imagingFilenameParser.cjs` (`650L`, **`35/35` CJS parity** против `@dental/shared`), подключён в `ctDownloadsScanner.cjs` и `package-desktop.mjs`.
> - **✅ `59fb037712` (`Batch73`, `20` ф., `10/10 mut`):** `15` пропсов `PanoramicWorkspace`, `tilt`/`height`/`offset`/`sharpness` в `R4_SYNTH`, живой `remeasureArchCurveAdaptiveTrough` с сохранением `isManual`.
> - **✅ `f5a7c9e210` (`Batch76`, `13` ф., `9/9 mut`):** `CbctProblemReportModal` смонтирован в шапке и мобильном меню, darkroom-токены в Light/`sakura`/`warm_sand`.
> - **Открытые хвосты:** `DicomHotFolderPanel` (только `index.ts` и тест — 2FP; `dicomCapability/constants.ts:1-74` содержит живые порты и пресеты оборудования); `R`/`T` (`area`/`arrow_label`) без drawing handlers (`CbctMeasurementFlyout.tsx:38,40,55,57`); **`DEFAULT_CLINIC_MODE` конфликт** (`_common.ts:388`/`auth.ts:62` `"one_chair"`: `dicomRoutes.ts:66-67`, `agentC1C4Routes.ts:118-123,378`, `c1c4Tools.ts:550` требуют `=== "solo_doctor"`, а `domainToolGuards.ts:33`/`cashboxAccessGuard.ts:23-26` разрешают `solo_doctor || one_chair`).
>
> **Предыдущий срез `2026-12-30` (`HEAD = 720592d4ef` — `W0b-R4 ACCEPT 8.6/10` + `Batch55 a0ed963427` ✅ + `Batch69 c50dfc4691` + `Batch68/73/76/78` `in-flight`):**
> - **✅ `W0b-R4` `R4_SYNTH ACCEPT 8.6/10` (`07ffd00a` + критик `d1da1829`, `manifest_w0b_r4.json`, `152-ФЗ CLEAN`) + `Batch55` прод-порт ✅ `a0ed963427` (`13` ф., `+3132/-114`, `12/12 mut`, `RSS=367MB`, `SHARED_TSC_EXIT=0`):** `foldCount=0` `11/11`, `halo=0%`, `affine<=1 LSB`; снесены `compressMetalHuForOpg` и `24/255` air fog из CPU/shared. **`W1` в работе `B73`**, **`W5/W6` в работе `B76`**. **`DeepSeek 4.1` СТРОГО ЗАЛОЧЕН!**
> - **✅ `c50dfc4691` (`Batch69`, `9/9 mut KILLED`):** удалён `"superadmin"` из `DICOM_ADMIN_ROLES` (`dicomReceiverRoutes.ts`).
> - **✅ `2b66bf51d6` (`Batch57`):** подчищен `DicomHotFolderPanel.tsx` *(но **`Scout 65f76c3b` подтвердил:** `DicomHotFolderPanel.tsx` + `DEFAULT_HOT_FOLDER_CONFIG` в `constants.ts:79-85` `enabled: true` — **несмонтированный UI-сирота**, `0` прод-импортёров; кандидат `git rm` или монтаж в `08P` с `enabled: false`!)*.
> - **🧭 Актуализация архитектуры и DDL (`Scout b7434746`, заменяет устаревшие строки §0 ниже!):**
>   * **Потоковая обработка (уже на диске):** `.zip/.7z/.rar` стриминг (`yauzl`/`7zip-bin`/`node-unrar-js`), `400ms×2 + fs.open + SHA-256`, **`autoCreateDraftIfNotFound: false`** (`ingestPipeline.ts:166,339`), **`pg_trgm`** (`bindingOrchestrator.ts:156-290`), **`solo_doctor`** (`dicomRoutes.ts:65-67`), **лимит распаковки = `512 MB`** (НЕ `1024 MB`!).
>   * **Вершина миграций PG18 = `0364` → следующая свободная `0365`** (не исторические резервы `0372–0373`!). **Фаза A (в работе `Batch68`, Zero-DDL)** строится поверх существующих `imaging_studies` + `proactive_clinical_alerts`; **Фаза B (ждёт ОК владельца на `DDL 0365`)** = `imaging_watch_folders` + `imaging_ingest_fingerprints` (+ опциональные колонки/таблица `clinical_ops_tasks`).
>   * **Electron-хвост:** `twainWiaScannerBridge.cjs:936-970` (base64 `readFile <=4 MB` + нет серверной очереди при закрытом окне) → отдельная Electron-волна после `Batch68`.
>
> **Предыдущий срез `2026-12-29 22:18Z` (`HEAD = d7f513ded5` — `CBCT-Hist-Forensics` `REG-1..REG-5` + `a83c1857` + `W0b-R3 v2` `4dee24fb REJECT` + `Batch45` + `B24/B36`):**
> - **🔴 Факт `Batch45` (`7082c489`, сверено по диску):** `unmatched_imaging_inbox`, `clinical_ops_tasks`, `ActionTaskMaterializer`, `MatchConfidenceEngine` = **`0` прод-файлов** (сейчас реализована только ручная привязка `StudyPatientBindControlModal.tsx`!).
> - **🔬 `CBCT-Hist-Forensics` (`historical_forensics_report.json`, строгий 152-ФЗ `C01..C11 / CT1..CT11`!):** зафиксированы **`REG-1..REG-5`** (`V11.1→V11.2` `-2.1..-2.3×` `lapVar`, `V11.5e/f` `C01=-47.8 мм` / `C09=-20.0 мм` / `C11 trim=0` без `PAST=12 мм`, `C09 project2DLipschitz` + мыло верха, `velv <1%` от normal smoothing vs `dc`/`sigma(s,z)`, `W0b H3→H4` `-24..-62%` `laplacianVarRoots`, prod `compressMetalHuForOpg` `~2318 HU` + `24/255` toe vs Oraxis linear vs `C1 k=0.78`). **Финальный вердикт слепого критика `a83c1857`:** `V11.2=2.5/10`, `V11.1=5.5/10`, `V11.4b=7.0/10` (эталон 2-челюстной геометрии, полосы/ringing), `V11.5f=6.0/10` (топ-резкость `#38`, но срезы `C01`/угла), `W0_M4p99*=4.5/10` (дыры во фронте от `tilt=0`), `W0b_H3=6.0/10`, `W0b_H4=5.0/10`, `W0b-R2 H4b_135=7.0/10` (предв. по 4 кропам: `0` полос, лучшие `C08/C04`, НО выжигание `255` на `C05/C04`, `#38` мягче `V11.5f`, нет `FULL` по `C01..C11`; сменяет `8.5/10` от `42399dad`); `152-ФЗ`: `0` читаемых утечек на 3 коллажах (микро-хром вьюера убрать). **3 требования приёмки:** (1) 2-челюстной фокус без дыр во фронте, (2) мягкий metal roll-off без `255`/ringing, (3) `#38` микрорезкость без полос + `FULL+ZOOM` по `C01..C11`.
> - **🔬 `W0b-R3 v2` (финальный вердикт слепого критика `4dee24fb`, `152-ФЗ` 100% CLEAN — `0` ФИО/дат/брендов/UI-хрома!):** `Col C: thin15_dej = 7.2/10` (ЛУЧШАЯ: резкие трабекулы/ПДЛ/каналы/`#38` в `C11`!), `Col B: thin15_lin = 6.0/10`, `Col A: slab65_lin = 5.0/10`, `Col D: thin15_gam` (Schlick γ) = `4.5/10` (отвергнут!). `foldCount===0` `11/11`, `CT5 affine <= 1 LSB`, `RSS=770.8 MB`, `C01=175.3mm`, `C11 dH5b=0.3mm`. **Итог: `REJECT`** → переданы **4 изолированных фикса в `CBCT-W0b-R4-FourIsolatedFixes` (`07ffd00a`):** (1) black-floor anchor в `thin15_dej` (`p05=2..9`, `clipLow=0.37%` в `C02`), (2) metal highlight shoulder ВЫШЕ эмали + halo clamp (`C03/C04/C05`), (3) Z-зависимый наклон во фронте (`C09 #12-#22` двоение, `C11 #11-#21` провал), (4) дистальный запас `H5b +4..6mm` + cap `recenterRamus` (`C11 L`/`C09 L`).
> - **✅ `f954b0633b` (`Batch24`) + `6eabe3c947` (`Batch36`):** `BurnedInAnnotation` предупреждение (`0px` при `"NO"`, без `disabled`) + снос `patientId`/`card` суффикса при anon-экспорте; фикс `mobileRadiology.css` darkroom badge (`9/9 ×2`, `5/5 mut`).
>
> **Предыдущий срез `2026-12-29 19:41Z` (`HEAD = da0bf17d77` — `Oraxis P0 Anon 152-ФЗ + W4b`, `Batch15..17`, `V11.5e ACCEPT`):**
> - **✅ `d48ea49c9b` (`Oraxis P0 Anon 152-ФЗ + W4b`):** `dicomAnonymizer.ts:127,718` (`(0008,1048)` `PhysiciansOfRecord`, `SQ`, `(0028,0301)` `BurnedInAnnotation`, private tags), потоковый `>32 MB` `Range 206/416` (`studiesFileStreamHandler.ts:540,590,636`), раздельное `NIfTI` vs `Anon copy` (`CbctHeaderBar.tsx:180,189-214`), `CbctLeftToolDock.tsx` `WL` флайаут + `volume={state.volume}`, `pdfEmbeddedImageExtractor.ts` `FlateDecode` dual zip-bomb guard, `cbctBoneMeshStl.ts` Taubin, `cbctScanMeshLoader.ts` STL vertex dedup (`11/11 mut`).
> - **✅ `e5e703532f` (`Batch16`) + `e9d660dc35` (`Batch17`) + `a9fcaa40e2` (`Batch15`):** `deriveAdaptiveMetalBaselineLevels` (`+1024/×2.5`, `demo_cbct thr=3096 HU`), `cephProfileFilters.ts` (`-240L`), безопасный аффинный `raw*slope+intercept` + airless HU guard (`cbctAutoArchV2Contracts.ts`, `confidence: 0.2`), `CbctCompareWorkspace.tsx` **`994L → 446L`** (`+5` модулей, `registrationRegion`, `Wits=null`, `TS7053`).
> - **✅ `V11.5e ACCEPT` (`0dc21e16`, слепой `flash`-критик):** `11/11` `7.0–9.5/10` (`C09 8.5`, `C11 9.0`, `C03 8.0`, `C05 9.5`), `C01_CURVED_AX_MAND REJECT → V11.4b`, в работе **`V11.5f`**.
> - **Предыдущий срез `2026-12-29` (`HEAD = 733a39daaf`, Batch 9: `P3b` `abea719556` + `P3c` `322a834fa7` + `ACCEPT_V11_3G 19/20 PASS` + `Wave P4` launched):**
> - **✅ `abea719556` (`CBCT Wave P3b`, `12` ф.) + `322a834fa7` (`CBCT Wave P3c`, `7` ф.):** SSOT `resolvePanoProjectionContext` во всех 2D-оверлеях, сохранение `enableVariableTrough`, SSOT `projectWorldMmToPanoSlicePx` / `projectPanoSlicePxToWorldMm`, снос `043/У` из `nerveProtocolFormatter`, HTML и `cprPanoramicEngine.ts`.
> - **✅ `V11.3e fullpack` → `V11.3f` → `V11.3g` (`CBCT_VLM_COLLAGE §13.17`):** `V11.3e fullpack` (`634.4 MB`), `V11.3f` (`Exp B = baseline AVG 2.0mm` победил `wide_window`/`clamped_peak_avg`), `V11.3g` (`cleanRefPeakMod` + `metalPenalty`, `allAffinePass=true`, `dAff=0/0°`, `maxPeakRssMb=640.2 MB`) → **`ACCEPT_V11_3G` (`5bee5254`, слепой врач): `19/20 PASS`, `1/20 BORDERLINE` (`C07 max 6.5/10`), `0/20 FAIL`!** Запущен **`Wave P4` prod-порт** в `packages/shared/src/radiology/`. **`DeepSeek 4.1` СТРОГО ЗАЛОЧЕН!**
>
> **Предыдущий срез `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `5852bf8217` `CBCT Wave P3` + `a04a261fe5` + `527ca08adc` + `CBCT V11.3e` + `Flash VarD 10/10`):**
> - **✅ `5852bf8217` (`CBCT Wave P3`, `20` ф., `+898/-67`, `WEB_TSC_EXIT=0`):** 4-аргументная проекция `curved + tilt` (`< 0.5 мм` на `±10°`), сняты `4` жёстких `12.0` override в `autoDetectDentalArch`, синхронизирован выход из `"variable"` в `handleResetAll`/`CbctContrastPopover`, переименованы `CBCT_CONTRAST_PRESETS`. В работе: **`CBCT Wave P3b` (`95e3f443`)**.
> - **✅ `a04a261fe5` + `527ca08adc`:** чистка `K08.1`/`PATIENT-001`/`Vatech`/`DENTE CLINIC`/`МК-2026`/`vatech`/`Hot Folder`→`"Папка снимков"`/`DENTE` в радиологии и фотопротоколе.
> - **✅ `CBCT V11.3e` mid-root + `C01`/`CT5` воксельная правда + `Flash VarD 10/10` (`CBCT_VLM_COLLAGE §13.16`):** починен баг `ax_max = zMaxC - 1.0` / `ax_mand = zMandC + 1.0` (`run_cbct_v11_3d_quadrants_pack.ts:718,723`), адаптивный mid-root (`5/5 dAff = 0.000 mm`, `maxPeakRssMb = 701.5 MB`), `rubric_p0_p3_all10.json` (`v11_3e_rubric_voxel_verified`: `#15/#25 endo`, `#14/#17/#26/#27/#28/#46/#47` реставрации, `#16/#18/#36/#48` missing, `#37` tilt, `#38` impacted). **`Flash VarD 10/10`** (`C08 Q2` минор -1), **`FlashLite VarD C01` HARD FAIL** → **замок `DeepSeek 4.1` (AgentRouter) СТРОГО ЗАБЛОКИРОВАН!**
>
> **Предыдущий срез `2026-12-29` (`HEAD = 327eea15e6`, Batch 6: `93477db098` + `327eea15e6` + `0ad2fed5cf` + `cf3e954967` + `9849cd8aa8` + `273ce621d9` + `e02ff04109` + `3bdc15c17e` + `ba1b89ba3f` + `CBCT V11.3c M5e`):**
> - **✅ `93477db098` (`a900b4f8`) + `327eea15e6` (`eb154f7f`):** анти-спуфинг `unverified_2d_vlm` + **`requiresClientHuSnap = true`** (`cbctInitialScoutService.ts:484`, `cbctInitialScoutContracts.ts`), восстановление масок до `slice(2000)` + приоритет `manifestSlots` (`visionAnalyzerCore.ts`); вычищены фантомы в `dentalViewerCanvasDraw.ts`, `useDirectRvgEmrActions.ts`, `directRvgFileValidation.ts`, `useHotFolderEmrDispatcher.ts`, `useHotFolderIntakeLogic.ts`, `useHotFolderScanner.ts`, `useRadiologyConsultationSplitController.ts`.
> - **✅ `3bdc15c17e` (`layer0-writeoff-dicom`):** `pacs_port` сделан nullable (убран дефолт `4242` в `packages/shared/src/settings/domains/hardwareLan.ts`, `DicomServerConfigPanel.tsx`, `SettingsSourcesTab.tsx`, тест `settingsSourcesDicomPg18.test.tsx`). *Ждёт 4-State PNG `SettingsSourcesTab`/`DicomServerConfigPanel` (`pacs_port=null`)!*
> - **✅ `0ad2fed5cf` + `cf3e954967` + `9849cd8aa8` + `273ce621d9` + `e02ff04109` + `ba1b89ba3f`:** SSOT `getNextSharpenAmount`, убраны мёртвые quick-панели (`CbctQuickWlPresets.tsx`), фантом `hotFolderTypes.ts`, подписи `54-ФЗ`/`CSO` (`networkDeviceScanner.ts`); сняты `8042`/`DENTE` фолбэки (`DicomOhifBridgePanel.tsx`); очищены `RadiologyClinicalHud.tsx`, `useHotFolderIntakeLogic.ts`, `useHotFolderScanner.ts`; CBCT compare/A4 на `390×844` (`CbctHeaderBar.tsx`, `CbctHeaderStudioMenu.tsx`); убраны тихие `.catch` в `localImagingOrganizer.ts` и `useCbctStudioArchReconstruction.ts`; явный `orgId`/`userId` вне ALS в `visionAnalyzerCore`/`photoTriageVisionService`.
> - **✅ `CBCT V11.3c M5e` (`CBCT_VLM_COLLAGE §13.14`, `2026-12-29T06:26:34Z`):** Symmetric Dual-Arch `22°/22°`, `metalExcludeU=1.32`, `10` уникальных пациентов, `5/5` аффинность `maxAbsDiff=0, mse=0, psnrDb=999, dimsMatch=true` (вкл. `CT10 1600×588`), `metalSpikeCheckCT5 deltaThr1=0, pass=true`, `maxPeakRssMb=771.8 MB`, `stretch=1..1.001`, `STRESS_EXAM 7/7 PASS`. *3 открытых минора:* `mandible_only p50=158 (p05=73)`, `CT9 gt220Pct=2.81%, p95=211`, `CT2 p50=60`. **Замок `DeepSeek 4.1` (AgentRouter) СТРОГО ЗАБЛОКИРОВАН** до визуальной приёмки `M5e` владельцем + слепого `P0→P3` (`flash` + `flash_lite`, `10` пациентов + `5` FOV).
> - **Открытые хвосты (`2026-12-29`):** `apps/api/src/ai/visiograph.ts:94-110` (`GEMINI_VISION_MODEL` до `manifestSlots` — в работе у `83d0a204`); `dentalViewerCanvasDraw.ts:396,482`, `radiologyDicomExporter.ts:288`, `radiologyLegalWatermark.ts:250`, `directRvgFileValidation.ts:345-346`, `useHotFolderEmrDispatcher.ts:76,79`, `useDirectRvgEmrActions.ts:78,81`, `useRadiologyExportConsultationController.ts:124` (в работе у `Fixer-RadWarehouse-BlastRadius3`); `backups/` `--dry-run` (`scratch/cleanup_abandoned_test_orgs_and_backups.mjs`: `7 017` орг., `118 402` `.dentalbackup` / `7.342 GB`, `Tier 1 = 0.901 GB`, `Tier 2 = 0.158 GB`, `keep-10 = 4.310 GB` — ждёт ОК владельца!); `applyAnalyticsGuardToMagneticPoints` (`0` вызовов в `apps/api/src`, только web `cbctOneShotScoutCollageBuilder.ts:393`); `electron/src/zeroBrickFleetGuard.cjs:219` и `embeddedServerSupervisor.cjs:152,397` (`silent-number-zero-fallback`).
> - **✅ `950be1516e` + `a490b18cd2` (Batch 5):** в `electron/src/pathGuard.cjs:44` заблокированы `.lnk` и trailing dot/space; дебрендирован `"DENTE 3D MPR"` (`ctInstalledDetection.ts`, `ctViewerBridge.ts`); очищены PACS Layer-0 дефолты (`8042/3000/127.0.0.1/DENTE_PACS`) в `smartImportAndIngestionSchemas.ts`, `uiPreferencesConstants.ts`, `preferencesUtils.ts`, `SettingsSourcesTab.tsx`, `DicomAeRoutesCard.tsx`, `dicomAndCtApi.ts`, `smoke-settings-persistence-file.mjs`, добавлен `400` на пустой `host`/`port` (`pacsPreviewScanRoutes.ts`).
> - **✅ `Scout-Wave4` закрыл устаревшие претензии по диску:** `cbctMagneticHandles.ts:72,76,80,84` (`18/28/48/38`), `cbctInitialScoutContracts.ts:202-223` (`viewId`/`bboxNorm`/`normalOffsetMm`), `opgMultimodalBatchService.ts:190,223` (`worldPointMm`), `cbctPanoProjectionMath.ts` (вместо несущ. `cbctCoordinateMath.ts`), `cbctAutoArchEngine.ts:624` (`optimalTroughThicknessMm` fallback).
> - **✅ `ce76e653cc` (DICOM ZIP-bomb + BE/Implicit):** в `apps/web/src/components/dicom/archiveUploader/dicomZipExtractor.ts` добавлены проверка Central Directory, Zip-Slip и потоковые лимиты `DICOM_ZIP_LIMITS` (`unzipDicomEntriesBounded`, тест `dicomZipExtractorSafety.test.ts`); в `apps/api/src/routes/imaging/dicomZipReader.ts:374-385,465-475` добавлен `safeLogError(err)` и убран `err.message` из `warning`/`notes`; в `packages/shared/src/imaging/dicomParser.ts` реализовано переключение Transfer Syntax (BE / Implicit LE + undefined-length SQ).
> - **✅ `c57601f6ad` (КЛКТ-фундамент и Darkroom UI):** высажен `packages/shared/src/radiology/universalOpgV11Core.ts` (`672L`, тест `418L`) + **`CBCT Presets R3b ACCEPT 9.7/10 | Текст 10/10`** (`CbctContrastPopover.tsx:442` `block space-y-2.5`, `5` пруфов в `docs/proofs/cbct-v11-1-and-presets-r3/`).
>
> **Предыдущий срез (`HEAD = 16f39c65ab`, Batch 3):**
> - **✅ `85b0cb44cd` (`dental3dMath.ts` ZIP-bomb guard вокруг `unzipSync`), `7ad467bd2f` (`scannerProtocol.ts`/`labelPrinterGenerator.ts`/`hardwareTypes.ts`), `16f39c65ab` (`backupRetentionWorker.ts` skip startup log/timer при `DENTE_BACKUP_MODE=off`; **`backups/` `118 438` в сессии / `118 402` на диске / `7 012` брошенных орг.**).**
> - **🔴 Открытый хвост `dicomZipExtractor.ts:34`:** `apps/web/src/components/dicom/archiveUploader/dicomZipExtractor.ts:34` всё ещё делает `fflate.unzip(initialBuffer, ...)` целиком в RAM (риск OOM/ZIP-bomb на 4 ГБ ПК). **Плюс «Layer-0 Ghost Default Trap» (`PkgD ceb184a3`):** `packages/shared/src/settings/domains/hardwareLan.ts:335-366` хранит `defaultValue: "http://127.0.0.1:8042/dicom-web"` / `"127.0.0.1"` / `"DENTE_PACS"` (`:366`) в `SETTINGS_REGISTRY` (подтягивается обратно в `DicomServerConfigPanel` на пустой клинике!).
> - **✅ Исправление реестра корпуса КТ (`CBCT_VLM_COLLAGE §13.11`):** **`CT2 ≠ CT3` — `10` уникальных КТ, НЕ `9`!** (`CT2` `studyDate=20260718` с зачатками 8-к ≠ `CT3` `studyDate=20251015` с эндо `#21`).
> - **✅ `ApiDicom + 6 Web LUT + WebGL Pano Isotropy` (`3e661ce2b8`) + BE DICOM (`eb1764d859`) + Dual-Stream Log (`428329f18b`):** SSOT [`packages/shared/src/imaging/dicomSampleDecode.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/imaging/dicomSampleDecode.ts) (`3/3` мут. `KILLED`, `25/25 ×2` API/shared, `93/93 ×2` web); в `eb1764d859` закрыты BE DICOM (`firstFramePixelParser.ts` + `dicomTagCoreReader.ts` PS3.10 §7.1); в `428329f18b` `silent-catch: 1 → 0` (`cbctDualStreamOrchestrator.ts:132`).
> - **🟡 `V11.1` → `V11.2` Zero-Hardcode КТ `§0` (`CBCT_VLM_COLLAGE §13.10`, `2026-12-29`):** в `V11.1` (`10/10` сканов, `CT1 I0000313.dcm` → `312` срезов, `maxAbsDiff = 0`, `dentin = 113.0..114.0`, `maxPeakRssMb = 794.5 MB`) **вскрыты 4 дефекта (`06:08+04`) — `V11.1` НЕ финальный, прод-порт остановлен до `V11.2` (`47c3a68d`):** `airRejectU=0.50/0.54` vs `vTrab=0.42`, `halfMm [1.85..4.4]` не вмещает `#37/#38/#47/#48`, `1+d/R` + `80 мм` Z-кроп (`CT8 704→599`), мелкие `370–470 px` без `1:1` кропов. `47c3a68d` делает `M0..M3` + `92 мм` + `zero-stretch 1:1` кропы; VLM blind ждёт `V11.2`, **`DeepSeek 4.1` СТРОГО ЗАКРЫТ!**
> - **Открытые хвосты рядом с `08P` (`Scout 843faefb`):** `packages/shared/src/imaging/dicomParser.ts:199-200,207` (`isLittleEndian=true` хардкод), `cbctLutMath.ts:214-215` (`"DENTE"`), `hotFolderTypes.ts:236` (`hf-05: "Пациент клиники"`), `scannerProtocol:15,82-89`, `CbctMprGridMobileNav:51-54,76,154`, `useHotFolderScanner:54-57` (`silent-catch`), `DicomServerConfigPanel:39` (fake connected), `dental3dMath:265` (`unzipSync` в RAM); **`backups/` `117 506` ф. / `7 012` брошенных орг** (в `eb1764d859` добавлены пакетный `pruneOldBackups()` и `DENTE_BACKUP_MODE=off`); активные слоты (`47c3a68d` `V11.2`, `d48a7dd5`, `fc9c4595`, `f4c4d118`, `d52d2d98`, `V11.2 VLM Blind`, `ClinicMaterialStack UiWiring`) — в работе (НЕ `✅ DONE`).
> - **🔧 Поправка `cbctArchFocalTrough.ts` + `cprPanoramicEngine.ts` + `CLINIC_MATERIAL_STACK_SETTING_KEY`:** `apps/web/src/components/radiology/archSpline/cbctArchFocalTrough.ts:17-19` (`ant=9.0, premolar=13.0, molar=20.0`) **НЕ инвертирован** (классика ОПТГ — узкий фронт / широкие моляры!), но захардкожен, и **`cbctAutoArchEngine.ts:605-624` вычисляет `optimalTroughThicknessMm` и игнорирует его** (передаёт `focalTroughThicknessMm`). В `packages/shared/src/radiology/cprPanoramicEngine.ts:10,48,68`: устаревший коммент `Regulatory Form 043/u`, `min(11).max(48)` (нет молочных `51–85`), `default("MIP")`. **`CLINIC_MATERIAL_STACK_SETTING_KEY = "clinical.materials.clinic_material_stack"`** уже существует в `clinic_settings_v2` (0 DDL; не подключён к `StudioClinicalBundlesTab`, `VisitSurgeryPerioBar`, `ImplantParametersGrid`, `implantBridge`, BOM-списаниям, `cbctLutMath.ts:570`).
>
> **Срез `2026-12-28` (`Scout c0fd10cc` + `V10-RAY R3/R4`, `HEAD = c3060e5cfe`, ветка `main`):**
> - **⛔ ОТДЕЛЬНЫЙ ZERO-HARDCODE МАНДАТ КТ/КЛКТ/ОПТГ/DICOM (`2026-12-28 23:20+04`):** КТ/КЛКТ/DICOM не смешивается с общей чисткой брендов CRM — обязательный полный снос HU-хардкода, фиксированных `0.2 мм`/`120 мм`, `& 0x3FFF` и `fit: "fill"` описан в [`CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md §0`](./CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md) (`u(v)` + тест `v' = a*v + b` `maxAbsDiff <= 2/255`).
> - **🚨 Новые P0/P1 баги DICOM-контура (подробно `RATCHET` + `CBCT_VLM_COLLAGE §13.6–13.8`):** (1) **P0** клон `CT5 & 0x3FFF` на бэкенде в `apps/api/src/routes/imaging/dicomParsingModules/dicomMetadataAndPreview.ts:513-539` (плюс игнор `bigEndian` и `highBit` в `createDicomPixelSampler`); (2) **P0** неучёт `PixelPaddingValue` в `apps/api/src/services/dicom/dicomPreviewCacheGenerator.ts:59-101` и `apps/api/src/routes/imaging/previewModules/previewImageRenderer.ts:55-73`; (3) **P1** `HighBit !== BitsStored - 1` / `MONOCHROME1` / `PixelPaddingValue` в 3D-загрузчиках; (4) **P2** `packages/shared/src/imaging/dicomParser.ts:380,382` (`|| highBit` сбрасывает `0`). *(Не лечить артефакты фильтрами/MAR до проверки сырых байтов DICOM!)*
> **Срез `2026-12-28` (`HEAD = 98bbb7a64d`, ветка `main`):** полные SQL-листинги `DDL 0372` и `DDL 0373` перенесены 1:1 без потерь в [`_archive/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT_ARCHIVE.md`](./_archive/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT_ARCHIVE.md). **Фактический статус Read-Only аудита `485e2ff8` (сверено по диску `2026-12-28`):**
> - **✅ Уже реально работает на диске:** `autoCreateDraftIfNotFound: false` в [`ingestPipeline.ts:166,339`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/crawler/ingestPipeline.ts#L166); потоковая инспекция `.zip` (`yauzl`) и `.7z/.rar` в [`archiveInspector.ts:41`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/crawler/archiveInspector.ts#L41) + [`nonZipArchiveInspector.ts:2,60-63,105,227`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/crawler/nonZipArchiveInspector.ts#L2) (`7zip-bin`/`node-unrar-js` через `migration/formats/archiveContainers.ts`!); 2-проходная стабилизация `400ms × 2` (`crawlerDaemon.ts:52`, `directoryWatcher.ts:18,294`); `SHA-256` дедупликация; `Range 206` стриминг файлов; **`bindingOrchestrator.ts:156-258`** переведён с full-scan на ограниченный SQL-срез (`word_similarity`/`similarity` + `.limit(DICOM_CANDIDATE_NAME_LIMIT)`/`:217` и `birthDate` + `.limit(DICOM_CANDIDATE_DOB_LIMIT)`/`:237,:258` — уточнение к пункту брифа `bindingOrchestrator.ts:234`, где фактически стоит `eq(schema.patients.birthDate, normDob.fullIso)` + `LIMIT`, а не full-table scan!); **`lifecycleHooks.ts:467-492`** уже содержит `onReady` автостарт `dicomCrawlerDaemon` при валидном `resolveDicomCrawlerAutostartConfig(process.env)` (при `disabled` молча пропускается).
> - **🔴 Реальные открытые дыры (`485e2ff8` + срез `2026-12-28`, `HEAD = e6d81b4b5b`):** (1) ~~`setupAutoHardwareWatchers` и `dente:dicom-file-detected` не подключены~~ → **✅ закрыто в `27eb2e02c4`** (`attachConfiguredHardwareWatchers` opt-in + `dente:start/stop-auto-hardware-watchers` + `desktopHardwareWatchBridge.ts` в `clinicEventBusBridge.ts`, дедуп `sha256`, **осталось** дослать события с закрытой карточки в серверный `unmatched_imaging_inbox` после `DDL 0372` и чанкового `<=4 МБ` upload); (2) в `apps/api/drizzle/` **нет `0372–0373`** (вершина миграций — `0359`, таблицы `imaging_watch_folders`, `unmatched_imaging_inbox`, `clinical_ops_tasks` ещё не созданы); (3) ~~в `apps/web/package.json:26-28` `@cornerstonejs/codec-*` и `pako` не объявлены~~ → **сверено `2026-12-28`:** `@cornerstonejs/codec-{charls,libjpeg-turbo-8bit,openjpeg,openjph}` уже объявлены в [`apps/web/package.json:27-30`](file:///C:/Clinic_MVP/dental-crm/apps/web/package.json#L27-L30), `@cornerstonejs/{core,dicom-image-loader,tools}` в `:31-33`, `pako` в `:43`; (4) `lifecycleHooks.ts:469-470` не запускает `dicomCrawlerDaemon`, если env-конфиг не задан (`kind === "disabled"` — нет DB-источника папок из `imaging_watch_folders`); (5) устаревшие строки таблицы §0 ниже (`ingestPipeline.ts:153,321` `true`, `bindingOrchestrator.ts:115` full-scan, «нет `.7z`/`.rar`») относятся к первичному аудиту до правок и оставлены для трассировки.



---

## DocsSync-Wave58 Archive (2027-01-02, HEAD = `01cd9c9e81`) — перенос из `.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md` (строки `L13..L72`)

> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B548` (`5d9eb29bed`, `11/11 mut`)** — `proactiveAlertsRepository` переведён на fail-closed **`ELSE false`** при пустых `targetRoles` (`ROT-AUDIT41-01` закрыт!) и `actionTaskMaterializer` получил `windowStart`, учёт `discountKopecks` и фильтр песочницы (`ROT-AUDIT41-08` закрыт!); **`B543` (`5d9eb29bed`, `9/10 mut`)** — добавлен алерт **`password_recovery_request`** в `recoveryRoutes.ts`; **`B553` (`4026bab1a7`)** — `rvgLayout.css`, `rvgToolbar.css`, `CephalometricAnalysisModal.css` завёрнуты в `@layer components`.
> - **🔒 `DDL 0365+`:** `unmatched_imaging_inbox`, `clinical_ops_tasks` (Phase A пока пишет в `proactive_clinical_alerts`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B539` `c50c7f89aa` ✅, `B546` `448d06edde` ✅, `6915bf61ac` guards ✅ + `Audit41-RO`):**
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B539` (`c50c7f89aa`)** — `createCtFallbackUrlLease` / убран `picasso` / консервативный low GPU в КЛКТ; **`B546` (`448d06edde`)** — `ctViewerBridge` (`wx`/PHI cleanup/`orgId`); **`6915bf61ac`** — усилен `alert_persist_missing_target_roles` (`arg1` + array + `payloadJson` + `[]`) и фикс FP `proactiveAlertsRepository:91`.
> - **🟡 Сдано в WT (`Batch543`) / 🔵 В работе (`B548`):** **`ROT-AUDIT41-01`** (`proactiveAlertsRepository.ts:606,650-652` fail-open `ELSE true` — `B548`), **`ROT-AUDIT41-08`** (`actionTaskMaterializer.ts`: `0` `isNotSandbox*Sql()`, авто-резолв `>30d`, игнор `discountKopecks`, `LIMIT * 5` — `B548`), `admin_request` (`recoveryRoutes.ts`, `Batch543`).
> - **🔒 `DDL 0365+`:** `unmatched_imaging_inbox`, `clinical_ops_tasks` (Phase A пока пишет в `proactive_clinical_alerts`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52` — `B534` ✅ + `Audit38/39-RO`):*
> - **✅ Закрыто в `Wave52` (`B534` `384a064e9a`, `13/13 mut`):** **`ROT-PROACTIVE-ALERTS-MISSING-TARGETROLES`** — явные `targetRoles`, изоляция `emr_savior` (323-ФЗ ст. 13), `manager` `patient_reply_*`, `solo_doctor` `weekly_retention`; убраны «крафт-пакет» и хардкод WhatsApp из `ztl`/`sanpin`.
> - **🔴 Открыто (`Audit38/39-RO`):** **`useCtSelector`** (Blob URLs / `"picasso"`), **`useVolume3DContext`** (GPU default), **`RadiologyModule`** (`Form043`) — `Audit38-RO`; разрыв **`admin_request`** (`recoveryRoutes.ts:104,122,169-256,390` — фейк `200 OK` без реальной задачи в центре задач, **`Batch543`**); **`labOrderAndSterilizationSchemas.ts:14,18`** (`shelfLifeDays: 50/30/180/30/20`, `kraft_*` ключи). *(Отдельной таблицы `clinical_ops_tasks` в PG18 пока нет — Phase A использует `proactive_clinical_alerts`.)*
>
> *Предыдущий срез `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B511`, `B512`, `B521`, `B522` ✅ + `Audit37-RO`):*
> - **🔴 Новое `Audit37-RO`:** **`ROT-PROACTIVE-ALERTS-MISSING-TARGETROLES` [Critical]** (`proactiveAlertsRepository.ts:160-231,282-295,331-383,486`: `persist*` без `targetRoles` → `ELSE true`; `manager` без `patient_reply_*`, `solo_doctor` без `weekly_retention`, `registrar`/`admin` видят `emr_savior`/`duplicate_payment_conflict`), `sanpinCycleRunner.ts:75,88-90,109-111` (`«крафт-пакеты»`, `30/50/20` суток), `ztlLookAheadDaemon.ts:289` (хардкод WhatsApp), `daemonScheduler.ts:409` (проверить UTC `daysOfWeek`).
> - **✅ Закрыто в `Wave51`:** **`B522` (`67e8dad8bb`, `9/9 mut`, `HEAD`):** единый SSOT **`resolveAlertVisibilityPolicy`** (`proactiveAlertsRepository`), добавлены **`GET /api/clinical/ops-alerts` & `POST /:id/acknowledge`** (`FORCE RLS`, expiry, `solo_doctor`, sanitization), подключены `clinicalOpsAlertsApi` и zero-noise **`ShiftOpsAlertsSection`** в десктоп/моб. смене! **`B521` (`0e80277114`):** явные `targetRoles` на `sanpin_inventory` для `solo_doctor` и multi-chair. **`B511` (`57180ab4a0`):** фильтр до `LIMIT` в `get_clinic_operations_snapshot`, 30д lookback `UNBILLED_COMPLETED_VISIT`, `ztl` dual-cap, batch upsert в `actionTaskMaterializer`, `withSavepoint` `VisitWorkOrderService`. **`B512` (`9fa3b09466`):** г.р. при `chartNumber`/UUID, `xray_scans.id=studyId`, `resolveUnmatchedImagingTaskInTx` на `3` путях, advisory locks + `onConflictDoNothing`, streaming sha256 UID + `DICM`, `BoundedTtlMap` retry/backoff + `activeChairId`, STOW exclusive atomic write. *(Отдельной таблицы `clinical_ops_tasks` в PG18 пока нет — Phase A использует `proactive_clinical_alerts`.)*
>
> *Предыдущий срез `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `Audit34-RO` + `B511`/`B512` WT):*
> - **⚠️ Факт-чек `Audit34-RO` (`T.A.R.S.`):** отдельной таблицы **`clinical_ops_tasks`** в коде и PG18 **пока нет** — Phase A пишет в **`proactive_clinical_alerts`** (`actionTaskMaterializer.ts:2-4`)! Подтверждено `[ПРОВЕРЕНО: ЧИСТО]`: `autoCreateDraftIfNotFound: true` вне тестов = **`0`**, `normalizeUid` (`dicomwebHelpers.ts:67-79`), `encodeURIComponent` в `generateMacCommandShortcut`, `fioMatcher` (`92`/`-45`/homonyms/chair `94`), `scpServerEngine`/`studyIngestCore`/`directoryWatcher`.
> - **🟡 `IN PROGRESS (WT)` (`Audit34-RO`):**
>   * **`B511` (`ROT-ACTION-TASKS-NO-UI-AND-AI-LEAK` & `ROT-ACTION-TASKS-MIDNIGHT-AUTORESOLVE` [Critical]):** нет HTTP-роута чтения/закрытия `proactive_clinical_alerts` для персонала; `patientBillingAndClinicOpsTools.ts:395-412` читает без `expiresAt > now`, `alertDomain`, `targetRoles`/`solo_doctor`; `actionTaskMaterializer.ts:425-985` — `UNBILLED_COMPLETED_VISIT` ложно закрывается в `00:00`, `visitByApptId` `Map` теряет мульти-визиты, `ztl_alert_` `limit(maxPerDomain*2)`, нет `orderBy`, `N+1` upsert, `MISSING_EMR_DIARY` ищет только `draft`.
>   * **`B512` (`ROT-DICOM-CHART-DOB-AND-XRAY-ID-DRIFT` [Critical] & `ROT-CRAWLER-SYNTH-UID-SHA256-AND-STOW-RACE`):** `dicomPatientAutoBinder`/`bindingOrchestrator`/`studiesBindingHandler` (сверка г.р. по `chartNumber`, `mirrorIntraoralXrayScan` `id: studyId`, `resolveUnmatchedImagingTaskInTx` в `3` путях, race `ensureStudyRecord`/`ensureSeriesRecord`, бренд `"EzSensor"`); `archiveInspector.ts:314,576` & `nonZipArchiveInspector.ts:182,249` (`archive.study.<basename>`), `directoryWatcher.ts:490,500` (SHA-256 до `handler()`), `crawlerDaemon.ts:363` (`activeChairId`), `stowHandler.ts:242,292` (race + удаление чужого файла), абсолютный `folderPath` в `aiSummary`.
>
> *Предыдущий срез `2027-01-01` (`HEAD = 0d63a15986`, `DocsSync-Wave47` — `B469` `2e383ebea9` ✅, `B461` `c6fdf55553` ✅, `B462` `61ccccfdbc` ✅, `B463` `80fe67cbd5` ✅, `B459` `2a768bbeb4` ✅, `B454` `1583c8c576` ✅ + `Audit28/29-RO`):**
> - **✅ Закрыто в `Wave47`:** **`B469` (`2e383ebea9`, `5/5 mut`)** — `getOrthogonalSliceGeometry` SSOT (`<0.5px` CPU/GL/overlay/slab/ruler), все `implants3DWorld` + per-implant аудит нерва + FDI, `activeAngle` preview, LPS комменты; **`B459` (`2a768bbeb4`)** — `cbctOrthogonalOverlayRenderer` SSOT (`-364L`); **`B461` (`c6fdf55553`)** — `realDicomWebClient` (`buildDicomwebWadoUrl`/`buildCornerstoneWadoImageId`) подключён в живой UI; **`B462` (`61ccccfdbc`)** — `.strict()` `400` в `retroactiveSaveAction` + `retroactiveBatchConfirm`; **`B463` (`80fe67cbd5`)** — `RECORD_DIARY_DRAFT`; **`B450` (`9018aa0b5f`)** — `PhotoTriageBadge` подключён.
> - **🔴 Открыто (`Audit28/29-RO` + `B469`):** **`mpr/cbctAxialOverlayRenderer.ts:147-160`** (берёт глобальный `nerveAuditResult` вместо per-implant `auditMandibularNerveSafety3D`); **`cbctVolumeLifecycleMath.ts:235-261`** (`depthMax - vox.z` мимо `getOrthogonalSliceGeometry`, радиальный `panoCrossX`, `15.0 / csPixelSpacing`); **`cbctObliqueMatrixMath.ts:213,219,225-232`** (асимметрия `pixelSpacingX/Y` при `cHeight !== expectedH`, `Math.abs(cHeight - depth) < 2`); нахлёст `#FDI` бейджей на All-on-4; **`twainWiaScannerBridge.cjs:786-816,834-873,963-965,1130,1244-1299`** (произвольный `parsed.filePath`, `16 MB` base64 IPC, FIFO 256, `mkdirSync`, `lstatSync`); **`ctViewerBridge.cjs:397,759`** (`readdirSync`, `cbctPopoutWindows` без `orgId`); **`DDL 0365+`** (`unmatched_imaging_inbox`, `clinical_ops_tasks`, `imaging_instances UNIQUE`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B443` `58209cc9f0` ✅, `B448` `da5cd24a94` ✅ + `Audit25-RO`):*
> - **✅ Закрыто в `Wave45`:** `B443` (`58209cc9f0`: потоковый `yauzl` ZIP64 + Zip-Slip abort, `hashtextextended` & `16 MB` preview, `actionTaskMaterializer` `maxPerDomain` guard); `B448` (`da5cd24a94`: снят `clinicToken` с роутов `imaging*`/`fileModules*`, остаток тест `diagnocatIntegration.test.ts:32`).
> - **🔴 Открыто (`B443` + `Audit25-RO`):** **`DDL 0365+`** (`unmatched_imaging_inbox`, `clinical_ops_tasks`, `imaging_instances UNIQUE`); подключение **`requestPhotoTriageClassification`** (`modelManifestClient.ts:526` → живой `aiModelsSyncRoutes.ts:112`) + готового **`PhotoTriageBadge.tsx:1-130`** в `ClinicalPhotoProtocolModal.tsx` (`→ B452`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 26302e1b09`, `DocsSync-Wave44` — `Audit22` `78.2 KB`):*
> - **🔴 Открыто из `Audit22`:** **`imaging_instances` без `UNIQUE (organization_id, series_id, dicom_sop_instance_uid)`** (DDL `0365+`); `actionTaskMaterializer` (при `>100` авто-закрывает лишние, только `4/12+` детекторов); `archiveInspector` (нет ZIP64 + `finishOk()` при ошибке); `studyIngestCore` (32 МБ превью).
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit22`):** `scpServerEngine.ts`, `directoryWatcher.ts`, `nonZipArchiveInspector.ts`, `ingestPipeline.ts`, `fioMatcher.ts`, `actionTaskMaterializer` scheduling, `0` `readFileSync` и `0` `autoCreateDraftIfNotFound: true` в прод `dicom/`+`imaging/`.
>
> *Предыдущий срез `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B421` `4ac9f67c0c` ✅, `B424` `f459b7e121` ✅, `B426` `aad1a8953b` ✅):**
> - **✅ Закрыто в `Wave43`:** **`B421` (`13/14 mut, 1 equiv`)** — атомарный DICOM-инжест с `realpath`/symlink-гардом и очередью превью (`studyIngestCore.ts`), SCP `127.0.0.1` + allowlist Calling AE без `generated.sop.*` (`scpServerEngine.ts`); **`B424`** — чистка брендов/`SsrfBlocked`/`AbortSignal` в `useCockpitActions.ts` и TZ в `HardwareDevicesList.tsx`; **`B426`** — UX `.7z`/`.rar` в `ctViewerBridge.cjs`.
> - **🔴 Новый DDL-пробел (`0365+`):** **`apps/api/src/db/schema/imaging.ts:218-272` — `imaging_instances` без `UNIQUE (organization_id, series_id, dicom_sop_instance_uid)`** (сейчас только не-уникальные `index()`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B414` `bd1ab3ad6b` ✅ + `Audit12` `ROT-DICOM-LAN-RACE`):**
> - **✅ `bd1ab3ad6b` (`B414`, `15/15 mut`):** сняты vision/soap redlines (`0/3326`, `MINE-10`), подтянуты `emrSavior` и `daemonScheduler`, усилены `actionTaskMaterializer` и `imagingStudyBinding`/`dicomRoutes`.
> - **🔴 Новое `Audit12` (P0/P1, `ROT-DICOM-LAN-RACE`):** `studyIngestCore.ts:124,244-257,453-456,486-490,545-555,901,950,1027-1030` (`isDuplicate` unlink-гонка удаляет `.dcm` победителя, нет temp+rename и `onConflictDoNothing`), `:612-637,710-725,957-975,1009` (`realpath` после проверки пути, нет `enqueuePreviewGenerationTask` в `ingestSeriesFolder`); `scpServerEngine.ts:126-152,249-253,742-770,785,832-842` (`C-STORE` без IP/AE allowlist, `0.0.0.0` bind, `MWL` доверяет всем RFC1918, `generated.sop.*`), `:311-319,541,681,897-904,941` (UTC MWL, `pause/resume` race, `O(n²)` `Buffer.concat`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = cb8a86cb03`, `DocsSync-Wave41` / `Batch412` — `Audit08` `READ-ONLY` + `B401`/`B402`):*
> - **🟡 (а) В активном фиксе роя `B414` (`Audit08`, `НЕ запушен`):** **`visionPrompts.ts:34-132`** (`MINE-10`: роль рентгенолога, диагнозы и рекомендации ИИ) + **`emrSaviorDaemon.ts:108-165`** (автоподстановка МКБ-10, жалоб, `percussion`/`coldTest`, `validationStatus:"valid"`) + `cbctImplantCriticService.ts:167-187` (хардкод втулки `4.0/9.0 мм`); **`actionTaskMaterializer.ts` НЕ подключён к рантайму** (`daemonJobRegistry.ts`, `0` прод-вызывающих!), только `4/12+` детекторов, `filterRolesForClinicMode` режет `4` роли даже при `!soloMode`, `.limit(500)` стопорит авто-резолв, `UNBILLED_COMPLETED_VISIT` пропускает `completed` без `treatment_items`, `3` расколотых контура задач; **`GET /api/imaging/daemon/status`** (`dicomRoutes.ts:104-126` ⇄ `imagingApi.ts:353-380`) не отдаёт счётчики/пути/интервал (UI всегда `0`) + **`daemon/bind-patient`** (RBAC, `status:"available"`, `xray_scans`, `mergedIntoPatientId`, призрачная доза СанПиН при `unbind`, `dismiss → "failed"`).
> - **🔴 (б) Очередь `P1/P2` (`Audit08`):** 4 ГБ OOM / `*Sync` (`scannerZipExtractor.ts:103-128`, `universalScannerHub.ts:242-243`, `stowStreamWriter.ts:51-67`, `aiAnalysisRoutes.ts:207,438`, `hardwareDiscoveryService.ts:609-646,750,785-824` `execFileSync("powershell.exe")` + `dente_spool_${Date.now()}`, `DicomStoragePackagingService.ts`); **`archiveInspector.ts:132-135,171-226,537-588`** + `ingestPipeline.ts` + `directoryWatcher.ts:624-639` (утечка `.part-*`, частичная распаковка → `finishOk()`, 32 МБ CD в RAM и **нет ZIP64**, нет pre-unpack SHA-256/`pg_advisory_xact_lock`, RAM-хэши, потеря `EBUSY`); RAM single-tenant синглтоны `dicomCrawlerDaemon` / `vatechDirectBridgeService` (второй тенант → `409`, `vatech` мимо `HotFolderWatchController`); `chartNumber` 100% пропускает штраф `-45` за ДР (`fioMatcher.ts` фактически режет даже `1` год разницы ДР, пороги `60/92`); `pending_review` пишет кандидата в `imaging_studies.patient_id`; `DicomStudiesList` тупик для `unassigned`/`pending_review`; **`useCockpitActions.ts:127-130`** (`handleTestPrint` шлёт `127.0.0.1` + `"network_raw_tcp"` → 100% `400 SsrfBlocked`); `hardware.ts:914-929` (`devices/sync` пересоздаёт UUID, нет проверки `clinicId`/`chairId`); `kktStatusChecker.ts:56-71` (`emulator` онлайн); `useDicomImportManager.ts:42-48`; фейк-зелёные `sensor-status`/SIP/spooler/`buildCompactScoutPngBuffer`; отсутствуют `MeshSimplify.exe`/`AssbinTool.exe`; `cbctTunerTypes.ts:249-272` (дубль `classifyBoneDensityMisch`, `NaN → AIR`, нет `D5`); `CbctHistogramPanel:64`, `cbctExportEngine:471,494` (`"МК-46"`), `DicomImportSettingsTab:100-112,128` (`>85%`, `"доступна"`), `getMischBadgeCssClasses` (blur без `.low-spec-mode`), `useVolume3DContext:116-127`, `mediaVaultService:625` (`"hot" : "hot"`). *(Защита `B401` `cb8a86cb03`: `CbctNerveTracingHud`, `RadiologyArchiveFilters`, `CbctTools3DMenu`, `CbctFullArchToothMapPanel` переведены на AA-токены.)*
> - **🔒 (в) `DDL 0365/0372/0373`:** отсутствуют `unmatched_imaging_inbox`, `imaging_watch_folders`, `imaging_ingest_fingerprints`, `clinical_ops_tasks` (живой Zero-DDL SSOT = `proactive_clinical_alerts`).
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Audit08`):** `autoCreateDraftIfNotFound: false` во всех прод-путях авто-ингеста; `HotFolderWatchController` (`400ms×2`, `fs.open`, `.exe` блок, realpath jail, SHA-256, `.unref()`); `nonZipArchiveInspector`; `stowHandler`; `localPacsSanitizer`; `coldMediaOffloadWorker`; `useImagingPreviewBlob`; `dental3dDisposal`; `cbctMemoryPurge`; `ShiftTodoListSection` `0px`; `CbctPanoramicCurvePanel`; `actionTaskMaterializer` `canCloseShiftWithoutBlocking: true`; `bindingOrchestrator`/`fioMatcher` (`-45`); `routes/tasks.ts`.
>
> *Предыдущий срез `2026-12-31` (`HEAD = 4b58956af6`, `DocsSync-Wave37` / `Batch370` — `B355`, `B350`, `B364` ✅ поверх `Wave29`):*
> - **✅ `87746ac51f` (`B355`, `12` ф., `5/5 mut`, `3/3+24/24 ×2`, `AST=0`) — P1 Split-Brain `ClinicalTasksPanel` ЗАКРЫТ:** все `5` операций панели переведены на единый контур **`/api/clinical/tasks*`** (добавлены `POST /api/clinical/tasks` и `DELETE /api/clinical/tasks/:taskId` с `evaluateClinicalAccess`, `idempotency` и `ROT-058 404` в `clinicalTreatmentHandlers.ts:182,225,332,345`); сняты `2 as ImagingStudy` и `clinicalTaskStorage` cast; Unicode-эмблема в `warrantyCertificateHtml.ts`.
> - **✅ `df6d6dfc45` (`B350`, `8/8 mut`) · `b543d9f363` (`B364`, `17` ф., `9/9 mut`, `4/4 ×2`) · `d1feb2c019` (`B356`, `11/11 mut`):** подключён реальный `onConnectRvg`/`detectConnectedSensors` в `ViewerCanvasViewport` (убит фейк-тост `EzSensor`); `DirectRvg` (`5` ф.), `HotFolder`, `CtSelector`, `CbctCompare/Stl/Panoramic/MobileNav` переведены на `DARKROOM_TOKEN_SCOPE` и семантические токены (`imagingStyles/viewer/` → `0` hex/фолбэков). В очереди `B371`: `cbctPanoramicCurvePanel.test.tsx:217,252,464`. *(Внутренний ID `vatech_ezsensor` в `radiology/`: `14f/31h`.)*
> - **🟡 Открыто (`08P`):** `DDL 0365` (`imaging_watch_folders`, `imaging_ingest_fingerprints`, `unmatched_imaging_inbox`, опц. `clinical_ops_tasks` — **ждёт ОК владельца**; живой Zero-DDL SSOT центра задач в PG18 сейчас = `proactive_clinical_alerts`); `3` хвоста `check-route-callers.mjs` (в работе `B367`).
>
> **Срез `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B281`, `B273`, `B286` ✅):**
> - **✅ `1aaf98e0e0` (`B281`, `13` ф., `11/11 mut`, `4/4 ×2`, `49/49` regress) · `26de0f58d0` (`B273`, `10/10 mut`, `101/101` regress) · `8cf8ca06fd` (`B286`, `10/10 mut`, `53/53` regress):** сохранён `ResponseSizeLimitError` в `CbctEmptyVolumeDropzone` и `skipCorruptSlices` (`realDicomWebClient`); тексты `dicomwebRegistration` `403/503` выровнены под личный вход клинической роли; `useRecallHubActions`/`recall*Api` передают `AbortSignal` при размонтировании.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B269`, `B263` ✅):**
> - **✅ `5e4e324f15` (`B269`, `8` ф., `11/11 mut`, `7/7 ×2`, `83/83` regress) · `7e54df82c6` (`B263`, `19` ф., `10/10 mut`, `5/5 ×2`, `30/30` regress):** `maxBytes` + `cancelResponseBodyQuietly` в `realDicomWebClient.ts:147,154` и `sourceLoadPipelines.ts`, `SIZE_LIMIT_EXCEEDED` (`ResponseSizeLimitError`) в pure `cbctHumanErrorMessages.ts:25,119,141`, `cancelSliceResponseBodyQuietly` → `0/0`; `clinicTimezone` проброшен через `RadiologyConsultationSplit*`.
> - **🟡 Открыто (`Wave28`):** `CbctEmptyVolumeDropzone.tsx:16-17` (`RAW_TECHNICAL_ERROR_RE` теряет `ResponseSizeLimitError.name`) и `realDicomWebClient.ts:180` (`skipCorruptSlices` на срезе `>256 МБ`).
>
