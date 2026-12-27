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


