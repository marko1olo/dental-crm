# Архив AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT

> **Дата архивации:** `2026-12-27` (`HEAD = 5e86eafbb8`, ветка `main`). Источник: [`AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md`](../AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md).
> **Правило сохранности:** все разделы ниже перенесены **дословно 1:1 без потери строк**. В рутинной работе архив не читать — открывать только при сверке исторических срезов, DDL или закрытых досье.

---

<!-- ARCHIVED_FROM: AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md:360-585 -->
> **Архивный фрагмент:** `AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md`, строки `360–585` — Раздел 5.1. SQL DDL 0340 (0340_aesthetic_ortho_perio_gnatho_studio.sql, уже в apps/api/drizzle/)

### 5.1. PostgreSQL 18 `FORCE RLS` DDL — Свободный Слот `0340` (`apps/api/drizzle/0340_aesthetic_ortho_perio_gnatho_studio.sql`)

> **Контроль коллизий DDL (`00_MASTER_EXECUTION_ORDER.md`, `MINE-01`):**
> - Слоты `0315..0319` — на диске; `0320..0339` — заняты линейной очередью (`0320` = `ortho_treatment_courses`, `0327` = `radiology_ai_findings`, `0330` = `SigningEngine`, `0332` = `push_subscriptions`, `0339` = базовый `patient_aligner_home_checkins`).
> - Слот **`0340`** свободен и не создаёт дублей: расширяет `periodontogram_snapshots` (ADR 0013), `radiology_ai_findings` (`0327`) и `patient_aligner_home_checkins` (`0339`), а новые сущности кладёт в 5 нормализованных таблиц с `ENABLE` + `FORCE ROW LEVEL SECURITY` и `uuidv7()`.

```sql
-- 0340_aesthetic_ortho_perio_gnatho_studio.sql
-- Сквозная схема: Voice Perio, DSD 2.0, Ceph 24 + HITL Critic, Ortho Cockpit 2.0,
-- Free PWA Monitoring + Timelapse (ст. 152.1 ГК РФ), Gnathology / TMJ Studio.
-- Инварианты: PG18 uuidv7(), FORCE RLS, 0 float-денег, 0 дублирования 0318/0320/0327/0330/0339.

-- 1. Расширение periodontogram_snapshots (ADR 0013) под Voice-First и 3-мес. SPT-реколл R2
ALTER TABLE "periodontogram_snapshots"
  ADD COLUMN IF NOT EXISTS "entry_mode" text NOT NULL DEFAULT 'manual'
    CHECK ("entry_mode" IN ('manual', 'voice_stream', 'psr_express', 'hybrid')),
  ADD COLUMN IF NOT EXISTS "voice_session_meta_json" jsonb,
  ADD COLUMN IF NOT EXISTS "recommended_recall_days" smallint
    CHECK ("recommended_recall_days" IS NULL OR "recommended_recall_days" BETWEEN 14 AND 365),
  ADD COLUMN IF NOT EXISTS "recall_sequence_id" uuid,
  ADD COLUMN IF NOT EXISTS "showcase_published_at" timestamptz;

-- 2. DSD 2.0: версионированный эстетический дизайн улыбки (заменяет потерю калибровки в photo_protocol JSONB)
CREATE TABLE IF NOT EXISTS "dsd_aesthetic_designs" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
  "visit_id" uuid REFERENCES "visits"("id") ON DELETE SET NULL,
  "treatment_plan_id" uuid REFERENCES "treatment_plans"("id") ON DELETE SET NULL,
  "lab_order_id" uuid REFERENCES "lab_orders"("id") ON DELETE SET NULL,
  "source_photo_attachment_id" uuid REFERENCES "attachments"("id") ON DELETE SET NULL,
  "preview_render_attachment_id" uuid REFERENCES "attachments"("id") ON DELETE SET NULL,
  "slot_id" text NOT NULL DEFAULT 'portrait_smile',
  "stage" text NOT NULL DEFAULT 'consultation'
    CHECK ("stage" IN ('consultation', 'wax_up', 'mock_up', 'final_veneers')),
  "natural_width_px" integer NOT NULL CHECK ("natural_width_px" > 0),
  "natural_height_px" integer NOT NULL CHECK ("natural_height_px" > 0),
  "rotation_degrees" real NOT NULL DEFAULT 0,
  "calibration_json" jsonb NOT NULL, -- { p1:{x,y}, p2:{x,y}, knownMm, mmPerImageWidthUnit } в Image-Space [0..1] (обязательный гард hypot(p2-p1) > 0.01 && knownMm > 0 от деления на ноль!)
  "landmarks_json" jsonb NOT NULL,   -- нормализованные [0..1] + teethArchWidth + teethArchHeight + lipMaskPolygon
  "proportion_model" text NOT NULL DEFAULT 'golden_62'
    CHECK ("proportion_model" IN ('golden_62', 'red_70', 'red_78', 'custom')),
  "tooth_style" text NOT NULL DEFAULT 'natural'
    CHECK ("tooth_style" IN ('natural', 'hollywood', 'soft_oval', 'dominant_rect')),
  "selected_teeth_fdi" smallint[] NOT NULL DEFAULT ARRAY[13,12,11,21,22,23]::smallint[],
  "vita_shade" text NOT NULL DEFAULT 'A1',
  "translucency_level" text NOT NULL DEFAULT 'HT' CHECK ("translucency_level" IN ('HT', 'LT', 'MO', 'HO')),
  "recommended_material" text NOT NULL DEFAULT 'emax_lithium_disilicate'
    CHECK ("recommended_material" IN ('emax_lithium_disilicate', 'zirconia_multilayer', 'feldspathic_ceramic', 'composite')),
  "teeth_metrics_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "doctor_notes" text,
  "published_to_showcase" boolean NOT NULL DEFAULT false,
  "published_to_public_budget" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_dsd_designs_org_patient"
  ON "dsd_aesthetic_designs" ("organization_id", "patient_id", "updated_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_dsd_designs_org_plan"
  ON "dsd_aesthetic_designs" ("organization_id", "treatment_plan_id")
  WHERE "treatment_plan_id" IS NOT NULL;

-- 3. ТРГ (Боковая Цефалометрия): реляционная таблица вместо JSONB patients.administrative_profile
CREATE TABLE IF NOT EXISTS "ceph_analyses" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
  "ortho_course_id" uuid REFERENCES "ortho_treatment_courses"("id") ON DELETE SET NULL,
  "imaging_study_id" uuid REFERENCES "imaging_studies"("id") ON DELETE SET NULL,
  "ai_finding_id" uuid REFERENCES "radiology_ai_findings"("id") ON DELETE SET NULL, -- critic_modality='ceph_lateral_v1' (0327)
  "timepoint_kind" text NOT NULL DEFAULT 'initial'
    CHECK ("timepoint_kind" IN ('initial', 'progress', 'pre_debond', 'final', 'retention')),
  "scale_mm_per_pixel" real NOT NULL CHECK ("scale_mm_per_pixel" > 0),
  "landmarks_json" jsonb NOT NULL DEFAULT '{}'::jsonb,     -- до 24 точек (ядро 18 + 6 Björk/Downs)
  "measurements_json" jsonb NOT NULL DEFAULT '[]'::jsonb,  -- Steiner / Ricketts / McNamara / Wits / E-Line (строго детерминированный локальный расчёт из landmarks_json, никогда углы из VLM!)
  "summary_json" jsonb NOT NULL DEFAULT '{}'::jsonb,       -- снапшот SNA/SNB/ANB/Wits/GoGnSN/IMPA/U1SN/ELine
  "placed_count" smallint NOT NULL DEFAULT 0 CHECK ("placed_count" BETWEEN 0 AND 24),
  "doctor_verified_at" timestamptz,
  "doctor_verified_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "clinical_notes" text,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_ceph_analyses_org_patient"
  ON "ceph_analyses" ("organization_id", "patient_id", "created_at" DESC);

-- 4. Ортодонтический Cockpit 2.0: журнал активаций, дуг, IPR на Wheeler, аттачментов, TAD и эластиков
CREATE TABLE IF NOT EXISTS "ortho_activation_logs" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
  "ortho_course_id" uuid NOT NULL REFERENCES "ortho_treatment_courses"("id") ON DELETE CASCADE,
  "visit_id" uuid REFERENCES "visits"("id") ON DELETE SET NULL,
  "milestone_id" uuid REFERENCES "ortho_course_milestones"("id") ON DELETE SET NULL,
  "performed_at" timestamptz NOT NULL DEFAULT now(),
  "performed_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "appliance_mode" text NOT NULL CHECK ("appliance_mode" IN ('brackets', 'aligners', 'plate', 'retention')),
  "upper_archwire_spec" text,   -- напр. '014 NiTi', '19x25 SS'
  "lower_archwire_spec" text,
  "aligner_step_from" smallint,
  "aligner_step_to" smallint,
  "wear_days_per_aligner" smallint CHECK ("wear_days_per_aligner" IS NULL OR "wear_days_per_aligner" BETWEEN 3 AND 30),
  "ipr_entries_json" jsonb NOT NULL DEFAULT '[]'::jsonb,         -- [{ contact:'11-21', plannedMm:0.3, doneMm:0.3, status:'done' }]
  "attachments_state_json" jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ toothFdi:23, kind:'vertical', status:'bonded'|'debonded' }]
  "tad_miniscrews_json" jsonb NOT NULL DEFAULT '[]'::jsonb,      -- [{ site:'15-16', zone:'IZC', sizeMm:'1.6x8', status:'active' }]
  "elastics_scheme_json" jsonb,                                  -- { nameRu:'Кенгуру 3/16', vectors:['13-46','23-36'], hoursPerDay:22 }
  "retention_protocol_json" jsonb,                               -- { upperFixed:'13-23', lowerFixed:'33-43', nightTray:true }
  "next_recommended_visit_date" date,
  "action_summary_ru" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_ortho_activations_org_course"
  ON "ortho_activation_logs" ("organization_id", "ortho_course_id", "performed_at" DESC);

-- 5. Расширение patient_aligner_home_checkins (из 0339) до бесплатного DentalMonitoring + 60-сек Свайп-Инбокса
-- Пересъёмка размытого фото (ON CONFLICT DO UPDATE) допускается строго пока review_verdict = 'pending' AND reviewed_at IS NULL.
ALTER TABLE "patient_aligner_home_checkins"
  ADD COLUMN IF NOT EXISTS "appliance_mode" text NOT NULL DEFAULT 'aligners'
    CHECK ("appliance_mode" IN ('aligners', 'brackets')),
  ADD COLUMN IF NOT EXISTS "front_bare_photo_asset_id" uuid,
  ADD COLUMN IF NOT EXISTS "right_bite_photo_asset_id" uuid,
  ADD COLUMN IF NOT EXISTS "left_bite_photo_asset_id" uuid,
  ADD COLUMN IF NOT EXISTS "review_verdict" text NOT NULL DEFAULT 'pending'
    CHECK ("review_verdict" IN ('pending', 'advance_next_tray', 'extend_current_tray', 'schedule_correction')),
  ADD COLUMN IF NOT EXISTS "extend_days" smallint CHECK ("extend_days" IS NULL OR "extend_days" BETWEEN 1 AND 21),
  ADD COLUMN IF NOT EXISTS "doctor_zoom_annotations_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "doctor_feedback_ru" text,
  ADD COLUMN IF NOT EXISTS "correction_appointment_id" uuid REFERENCES "appointments"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "push_notified_at" timestamptz;

CREATE INDEX IF NOT EXISTS "idx_aligner_checkins_inbox_pending"
  ON "patient_aligner_home_checkins" ("organization_id", "review_verdict", "created_at" ASC)
  WHERE "review_verdict" = 'pending';

-- 6. Хронологический Фото-Таймлапс ортодонтии с юридическим замком ст. 152.1 ГК РФ (0330)
CREATE TABLE IF NOT EXISTS "ortho_timelapse_exports" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
  "ortho_course_id" uuid REFERENCES "ortho_treatment_courses"("id") ON DELETE SET NULL,
  "audience_scope" text NOT NULL CHECK ("audience_scope" IN ('patient_private', 'clinic_portfolio_public')),
  "consent_signature_id" uuid REFERENCES "document_signatures"("id") ON DELETE RESTRICT,
  "eye_blur_applied" boolean NOT NULL DEFAULT true,
  "smile_only_crop" boolean NOT NULL DEFAULT false,
  "frames_json" jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{ attachmentId, capturedAt, labelRu, commissureLeft, commissureRight }]
  "exported_attachment_id" uuid REFERENCES "attachments"("id") ON DELETE SET NULL,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_timelapse_portfolio_requires_152_1_consent"
    CHECK ("audience_scope" <> 'clinic_portfolio_public' OR "consent_signature_id" IS NOT NULL)
);
-- Обязательная проверка при публикации портфолио: связанная запись document_signatures не должна быть отозвана (revoked_at IS NULL по ст. 152.1 ГК РФ).
CREATE INDEX IF NOT EXISTS "idx_ortho_timelapse_org_patient"
  ON "ortho_timelapse_exports" ("organization_id", "patient_id", "created_at" DESC);

-- 7. Гнатология и ВНЧС-карта (0px в solo_doctor терапевта, 0 анкет 8y)
CREATE TABLE IF NOT EXISTS "gnatho_tmj_assessments" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
  "visit_id" uuid REFERENCES "visits"("id") ON DELETE SET NULL,
  "treatment_plan_id" uuid REFERENCES "treatment_plans"("id") ON DELETE SET NULL,
  "splint_lab_order_id" uuid REFERENCES "lab_orders"("id") ON DELETE SET NULL,
  "assessment_stage" text NOT NULL DEFAULT 'initial'
    CHECK ("assessment_stage" IN ('initial', 'splint_control', 'stabilized_ready_for_prosthetics', 'post_rehab')),
  "muscle_palpation_json" jsonb NOT NULL DEFAULT '{}'::jsonb, -- { temporalis_r:0..3, masseter_l:0..3, ... }
  "muscle_pain_index" smallint NOT NULL DEFAULT 0 CHECK ("muscle_pain_index" BETWEEN 0 AND 36),
  "mouth_opening_active_mm" smallint CHECK ("mouth_opening_active_mm" IS NULL OR "mouth_opening_active_mm" BETWEEN 5 AND 75),
  "mouth_opening_max_mm" smallint CHECK ("mouth_opening_max_mm" IS NULL OR "mouth_opening_max_mm" BETWEEN 5 AND 80),
  "opening_trajectory" text NOT NULL DEFAULT 'straight'
    CHECK ("opening_trajectory" IN ('straight', 'deflection_right', 'deflection_left', 's_deviation')),
  "tmj_noise_right" text NOT NULL DEFAULT 'none'
    CHECK ("tmj_noise_right" IN ('none', 'click_open', 'click_close', 'reciprocal_click', 'crepitation', 'locking')),
  "tmj_noise_left" text NOT NULL DEFAULT 'none'
    CHECK ("tmj_noise_left" IN ('none', 'click_open', 'click_close', 'reciprocal_click', 'crepitation', 'locking')),
  "occlusiogram_json" jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{ toothFdi, contactKind:'premature'|'interference'|'wear_facet'|'bruxism' }]
  "cr_registration_method" text
    CHECK ("cr_registration_method" IS NULL OR "cr_registration_method" IN (
      'bimanual_dawson', 'lucia_jig', 'kois_deprogrammer', 'facebow_articulator', 'digital_cr_scan'
    )),
  "vertical_dimension_increase_mm" real CHECK ("vertical_dimension_increase_mm" IS NULL OR "vertical_dimension_increase_mm" BETWEEN 0 AND 12),
  "splint_kind" text
    CHECK ("splint_kind" IS NULL OR "splint_kind" IN ('michigan_relaxation', 'repositioning', 'deprogrammer', 'bruxism_nightguard')),
  "splint_arch" text CHECK ("splint_arch" IS NULL OR "splint_arch" IN ('upper', 'lower')),
  "vas_pain_score" smallint CHECK ("vas_pain_score" IS NULL OR "vas_pain_score" BETWEEN 0 AND 10),
  "vas_subscores_json" jsonb, -- { joint:0..10, headache:0..10, muscleTension:0..10, morningStiffness:0..10 }
  "clinical_notes" text,
  "recorded_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "recorded_at" timestamptz NOT NULL DEFAULT now(),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  -- Все 3 новые таблицы (ortho_activation_logs, ortho_timelapse_exports, gnatho_tmj_assessments) обязаны иметь ENABLE + FORCE ROW LEVEL SECURITY, политику tenant_isolation и GRANT TO dente_rls_tester.
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_gnatho_tmj_org_patient"
  ON "gnatho_tmj_assessments" ("organization_id", "patient_id", "recorded_at" DESC);

-- 8. Единое включение FORCE RLS и грантов на все 5 новых таблиц слота 0340
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'dsd_aesthetic_designs',
    'ceph_analyses',
    'ortho_activation_logs',
    'ortho_timelapse_exports',
    'gnatho_tmj_assessments'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (organization_id = current_setting(''app.current_tenant'', true)::uuid) WITH CHECK (organization_id = current_setting(''app.current_tenant'', true)::uuid)',
      tbl
    );
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO dente_rls_tester', tbl);
    END IF;
  END LOOP;
END $$;
```

---



---

## 📦 Архивный блок (Batch 3, `2026-12-29`) — перенос 1:1 из `.agents/architecture/v2-horizon/AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md`

<!-- archived-range: L48-L60 -->
## Раздел 1. Живой Форензик 4 Доменов (`[ФАЙЛ:СТРОКА]`): Что Работает, Что Сломано и Где Теряются Миллионы

Ниже — результаты живой ревизии `HEAD` (`2026-12-05`) с проверкой каждого файла через `read_file` и граф вызовов `codebase-memory`. **Принцип Зерна (`8ak`):** здоровый фундамент расширяем без дублирования, гнилые заглушки и геометрические дефекты перестраиваем целиком.

| Домен | Здоровое зерно в `HEAD` (берём в опору) | Вскрытые дефекты, разрывы и «оторванные хвосты» (`[ФАЙЛ:СТРОКА]`) | Архитектурный вердикт |
|---|---|---|---|
| **1. Пародонтология (`Perio`)** | • Реляционная схема ADR 0013 в PG18: [`apps/api/src/db/schema/periodontogram.ts:30-156`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/periodontogram.ts#L30-L156) (`periodontogram_snapshots` + `periodontogram_teeth` + `periodontogram_sites`, `uq_perio_snap_one_draft_per_patient`, замороженные `indices`).<br>• Серверный эндпоинт истории снимков уже существует: [`apps/api/src/routes/periodontogram/routesSnapshots.ts:60-94`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/periodontogram/routesSnapshots.ts#L60-L94) (`GET /api/periodontogram/patients/:patientId/snapshots`).<br>• Индексы `BOP`, `O'Leary`, `OHI-S`, `PMA`, `PSR` и клавиатурная навигация работают в [`apps/web/src/components/perio/usePerioStudioState.ts:304-325`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/perio/usePerioStudioState.ts#L304-L325). | 1. **0% связи с голосом:** поиск по `apps/web/src/components/perio/**` подтверждает **0 совпадений** `UnifiedAudioClient`/`useUnifiedDictation`/`extractPerioVoiceMeasurements` — `PerioStudioModal.tsx` полностью «глухой»!<br>2. **Сломанный голосовой парсер:** [`apps/web/src/services/voice/dentalGrammar/grammarModules/perioGrammar.ts:15-16`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/voice/dentalGrammar/grammarModules/perioGrammar.ts#L15-L16) требует номер зуба в КАЖДОЙ реплике (`if (teeth.length === 0) return []`), не знает курсора дуги (`18→11→21→28→38→31→41→48`) и команд «дальше / назад / исправь»; [`L46-51`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/voice/dentalGrammar/grammarModules/perioGrammar.ts#L46-L51) `seqMatch` пишет тройку чисел ТОЛЬКО в `mesioBuccal/midBuccal/distoBuccal`, игнорируя `вестибулярно` vs `орально/нёбно/язычно`; [`L57-60,86-91`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/voice/dentalGrammar/grammarModules/perioGrammar.ts#L57-L91) вешают BOP/налёт глобально на весь зуб и теряют рецессию на язычных сайтах.<br>3. **Нет «Графика Заживления До/После»:** [`usePerioStudioState.ts:398`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/perio/usePerioStudioState.ts#L398) дергает только последний снимок `/api/periodontogram/:patientId`, игнорируя `/snapshots`!<br>4. **Лишние `defineStreamRoute` на чистом SQL** без I/O: [`routesSnapshots.ts:60,118,179`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/periodontogram/routesSnapshots.ts#L60-L185) и [`routesPatient.ts:3`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/periodontogram/routesPatient.ts#L3) (крадут `BEGIN READ ONLY` и единый `idempotency`).<br>5. **Сырая печать и нет 2-го экрана/реколла:** [`usePerioStudioState.ts:607`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/perio/usePerioStudioState.ts#L607) вызывает `window.print()` вместо `DentePrintEngine`; нет публикации графика заживления в `PatientShowcaseStudio` и нет 3-мес. реколла в `R2`. | **Расширяем ADR 0013 + Переписываем потоковый голосовой FSM-парсер с нуля** + приводим роуты к `defineTenantQuery`/`defineTenantMutation` + подключаем график До/После, 2-й экран и реколл `R2`. |
| **2. Эстетика (`DSD` & `Showcase`)** | • `PatientShowcaseStudio.tsx` (`F10-B ✅`, [`L141-161`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/treatment-plans/showcase/PatientShowcaseStudio.tsx#L141-L161)) уже умеет `broadcastPatientDisplayPayload`, 3 тарифа, рассрочку в копейках, НДФЛ 13% и PIN-блокировку планшета.<br>• `BeforeAfterSplitSlider.tsx` (`404L`) готов к показу До/После.<br>• `DsdAestheticStudioModal.tsx` уже сжимает фото в WebP (`1920×1080`) и защищает от утечек `Blob URL` ([`L140-157,277-281`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/dsd/DsdAestheticStudioModal.tsx#L140-L157)).<br>• `photoRoutes.ts` валидирует отсутствие `blob:` в БД ([`L274-289`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/patients/photoRoutes.ts#L274-L289)). | 1. **Критический геометрический баг холста:** [`DsdCanvasOverlay.tsx:188,196`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/dsd/DsdCanvasOverlay.tsx#L188-L198) накладывает `<svg viewBox="0 0 1000 1000" preserveAspectRatio="none">` поверх `<img className="object-contain">` — на любом неквадратном фото (`16:9`/`4:3`) X и Y имеют разный масштаб в мм, а при ресайзе окна все направляющие и зубы съезжают с лица!<br>2. **Потеря калибровки при сохранении:** [`dsdServerSync.ts:155-167`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/dsd/dsdServerSync.ts#L155-L167) НЕ записывает `teethArchWidth`, `teethArchHeight`, `calibration.knownMm`, `rotationDegrees` в `serializedLandmarks`, хотя [`L48-65`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/dsd/dsdServerSync.ts#L48-L65) читает их при загрузке — всё сбрасывается после F5!<br>3. **«Жёлтые прямоугольники» вместо реального DSD:** [`DsdCanvasOverlay.tsx:354-388`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/dsd/DsdCanvasOverlay.tsx#L354-L388) рисует `<rect rx="8">` без форм зубов (`Natural/Hollywood/Soft/Dominant`), без ручек масштабирования ширины/высоты дуги и без живого наложения оттенка VITA (`BL1..A3`) на фото.<br>4. **Хардкоды и обрывы интеграции:** [`DsdAestheticStudioModal.tsx:90`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/dsd/DsdAestheticStudioModal.tsx#L90) (`patientId = 'chairside'` тихо скипает БД), [`L416,420`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/dsd/DsdAestheticStudioModal.tsx#L416-L422) (жёсткие `teeth: [13..23]` и `W/L: 80%`), [`DsdMetricsSidebar.tsx:42,99,102,348`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/dsd/DsdMetricsSidebar.tsx#L42-L364) (5 оттенков VITA, нет селектора `translucency`, неверная ветка копирования для композита/полевой керамики, голый `clipboard.writeText`), нет кнопки захвата через `Dual-Mode Photo Bridge`, нет публикации макета на 2-й экран / `PublicBudgetSignPage` и прямой привязки к ЗТЛ `0318`. | **Перестроить DSD-движок холста и визуализации (DSD 2.0)** в правильных координатах натурального изображения + отдельная реляционная таблица `dsd_aesthetic_designs` (`0340`) + сквозной конвейер `Фотомост → DSD 2.0 → 2-й экран / Смета → ЗТЛ 0318`. |
| **3. ТРГ / Цефалометрия (`Ceph`)** | • Мощная чистая тригонометрия уже написана: [`cephalometricLandmarks.ts:13-129`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/orthodontics/cephalometric/cephalometricLandmarks.ts#L13-L129) содержит **24 ориентира** (включая `S, N, Or, Po, ANS, PNS, A, B, Pog, Gn, Me, Go, Ba, Ar, Pt, Prn, Ls, Li, Pog', U1t, U1a, L1t, L1a, Mo`) и [`cephalometricEngine.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/orthodontics/cephalometric/cephalometricEngine.ts) считает Steiner, Tweed, Downs, Jacobson Wits, McNamara и Ricketts E-Line.<br>• `cephRoutes.ts` уже на `defineTenantMutation`/`defineTenantQuery`. | 1. **Муляж AI-инференса:** [`cephAiInferenceService.ts:40-58`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/orthodontics/cephAiInferenceService.ts#L40-L58) возвращает статичный `DEFAULT_CEPH_LANDMARKS_PRESET` (`latencyMs: 0`) — реального Логического Коллаж-Критика (лист `2048×1536` с калиброванной сеткой + VLM HITL) нет.<br>2. **Хранение в JSONB-свалке:** [`cephRoutes.ts:95,115-135`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/orthodontics/cephRoutes.ts#L95-L135) складывает ТРГ в `patients.administrative_profile.orthodonticProgress.cephHistory` (обрезка до 20 записей, 0 SQL-индексов, утечка устаревшего поля `protocol043Text` на [`L142`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/orthodontics/cephRoutes.ts#L142)).<br>3. **UI-брак и нарушения `8am/8x/F11-A`:** [`CephalometricReportTab.tsx:63`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/CephalometricReportTab.tsx#L63) (голый `window.print()`), [`L156,239,267`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/CephalometricReportTab.tsx#L156-L267) (жёсткий dark-хардкод `bg-slate-900/80 text-white` ломает Light Mode!), [`L243`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/CephalometricReportTab.tsx#L243) (амперсанд `&` и устаревшая цифра `16 точек` при реальных 24!), [`CephalometricAnalysisModalUI.tsx:356`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/cephModal/CephalometricAnalysisModalUI.tsx#L356) (упоминание `043/y`). | **Сохраняем чистую математику `cephalometricEngine.ts`**, переносим персистентность в реляционную `ceph_analyses` (`0340`), добавляем **ТРГ Коллаж-Критик (`2048×1536`, строго по `MINE-10`!)** поверх `0327` и переводим печать на `DentePrintEngine`. |
| **4. Ортодонтия & Удалённый Мониторинг** | • `AlignerCaseTracker.tsx` ([`L20-143`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/orthodontics/AlignerCaseTracker.tsx#L20-L143)) уже считает транши строго в `bigint` копейках, имеет 6 стадий сетапа и заготовку IPR.<br>• `archwireRoutes.ts` ([`L14-250`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/orthodontics/archwireRoutes.ts#L14-L250)) и `alignerRoutes.ts` на `routeFactories`, списывают дуги и линкуют биллинг.<br>• В `0320` запланированы `ortho_treatment_courses`/`milestones`, в `0339` — базовый `patient_aligner_home_checkins`. | 1. **Вся история ортодонтии в одном JSONB-перезаписываемом объекте:** [`archwireRoutes.ts:92-139`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/orthodontics/archwireRoutes.ts#L92-L139) и [`alignerRoutes.ts:103-143`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/orthodontics/alignerRoutes.ts#L103-L143) перезаписывают `administrativeProfile.orthodonticProgress` целиком — нет реляционного журнала активаций (`014 NiTi → 19×25 SS`), нет истории IPR по контактам на одонтограмме Wheeler, нет карты аттачментов и минивинтов `TAD`!<br>2. **Вложенная модалка-матрёшка (`Depth > 1`):** [`OrthodonticsStudioModal.tsx:35-40,82-83,380`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/orthodontics/OrthodonticsStudioModal.tsx#L35-L84) открывает поверх себя `ClinicalPhotoProtocolModal` и `CephAnalysisModal` (нарушение `Max Modal Depth = 1`!).<br>3. **Нет 60-секундного Свайп-Инбокса Ортодонта и 3-ракурсного PWA-контроля:** в `0339` заложены только 2 фото (`front`/`bite`) без трафаретов `в каппе / без каппы`, без авто-зума на край посадки каппы, без вердикта `[✓ На каппу N+1]` / `[⚠️ Коррекция]` → мгновенный Push `#0`, и нет **Фото-Таймлапса** с авто-выравниванием по окклюзионной плоскости, проверкой `ст. 152.1 ГК РФ` и авто-блюром глаз.<br>4. **Гнатология / ВНЧС:** поиск `**/*tmj*`, `**/*gnath*`, `**/*splint*` по `apps/` подтверждает **0 файлов в коде** — домен проектируется с чистого листа, без легаси-балласта! | **Надстраиваем реляционный `ortho_activation_logs` + расширяем `0339` до полноценного `DentalMonitoring за 0 ₽` + Таймлапс + ВНЧС с нуля (`0340`)**; устраняем матрёшку в `OrthodonticsStudioModal` через переключение вкладок/слоя в `ModalOrchestrator`. |

---


<!-- archived-range: L429-L437 -->
### 5.6. `MASTER_ORDER SYNC DELTA` (Готовая Строка Синхронизации для `00_MASTER_EXECUTION_ORDER.md`)

> **Для L1 Оркестратора при обновлении [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md):**
> 1. В шапку «Синхронизированные карты SSOT» добавить:
>    - `[AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md) (`V3-A1..A4`, DDL `0340`: Голосовая 6-точечная Пародонтограмма `Tier 0` 0 токенов + График Заживления + 3-мес. реколл `R2`, Эстетический DSD 2.0 за 60 сек с формами зубов/VITA/ЗТЛ `0318`, ТРГ Коллаж-Критик `2048×1536` строго по `MINE-10`, Орто-Cockpit 2.0 + Бесплатный PWA DentalMonitoring за `0 ₽` + 60-сек Свайп-Инбокс + Таймлапс `ст. 152.1 ГК РФ`, 1-экранная Гнатология/ВНЧС `0px` у `solo_doctor`)`.
> 2. В «Единый Арбитражный Реестр DDL (`0315..0340`)» дописать слот:
>    - `0340` → **`V3-A1..A4`** (`dsd_aesthetic_designs`, `ceph_analyses`, `ortho_activation_logs`, `ortho_timelapse_exports` с замком `ст. 152.1 ГК РФ`, `gnatho_tmj_assessments` + расширения `periodontogram_snapshots` и `patient_aligner_home_checkins` `0339`, все с `FORCE RLS`).
> 3. В таблицу §1 («Единые Владельцы Контрактов») добавить строку:
>    - **Эстетика DSD 2.0, ТРГ-Критик, Voice Perio, Бесплатный PWA-мониторинг & ВНЧС (`V3-A1..A4`)** | `perioVoiceStreamParser`, `dsd_aesthetic_designs`, `ceph_analyses`, `ortho_activation_logs`, `OrthoRemoteInboxView`, `ortho_timelapse_exports`, `gnatho_tmj_assessments` | `V3-A1..A4` (`DDL 0340`) | Стыкуется с `0318` (ЗТЛ), `0320` (`ortho_treatment_courses`), `0325` (`R2` реколл), `0327` (`ceph_lateral_v1` строго по `MINE-10`), `0329` (Фотомост), `0330` (`ст. 152.1 ГК РФ`), `0332` (PWA Push `#0`), `0339` (`patient_aligner_home_checkins`) и `F10-B` (`PatientShowcaseStudio`).

