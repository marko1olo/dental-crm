# Архив CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT

> **Дата архивации:** `2026-12-27` (`HEAD = 837b4754ac`, ветка `main`). Источник: [`CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`](../CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md).
> **Правило сохранности:** все разделы ниже перенесены **дословно 1:1 без потери строк**. В рутинной работе архив не читать — открывать только при сверке деталей исторических срезов, DDL или полных листингов.

---

<!-- ARCHIVED_FROM: CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md:445-751 -->
> **Архивный фрагмент:** `CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`, строки `445–751` — Раздел 7.1. Полные SQL DDL слотов 0336..0339

### 7.1. Неконфликтная карта DDL-слотов (`0336..0339` — 0 пересечений с `0315..0335`!)

> **Сверка по [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md):** слоты `0315..0335` полностью распределены. Ниже приведены **4 чистых инкрементальных файла миграций (`0336..0339`)** со 100% соблюдением инвариантов PG18: `UUIDv7` PK, `BIGINT *_kopecks`, `_bps` (`0..10000`), `ENABLE + FORCE ROW LEVEL SECURITY` с `tenant_isolation` policy, и `GRANT ... TO dente_rls_tester`.

#### Миграция `0336_o1_chairside_nervous_system_and_delay_ripple.sql` (Ров 1)
```sql
-- Wave O1 (DDL 0336): Live Chairside Nervous System, Silent Intercom & Dynamic Delay Ripple
-- 100% PG18 + FORCE RLS + zero collision with 0315..0335

ALTER TABLE "appointments"
  ADD COLUMN IF NOT EXISTS "actual_started_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "actual_ended_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "delay_notified_at" timestamp with time zone;

CREATE TABLE IF NOT EXISTS "chair_live_states" (
  "chair_id" uuid PRIMARY KEY REFERENCES "chairs"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
  "operational_status" text NOT NULL DEFAULT 'free'
    CHECK ("operational_status" IN ('free', 'patient_seated', 'finishing_5m', 'needs_cleaning', 'disinfection', 'quartz')),
  "active_appointment_id" uuid REFERENCES "appointments"("id") ON DELETE SET NULL,
  "active_doctor_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "status_started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "expected_free_at" timestamp with time zone,
  "estimated_delay_minutes" integer NOT NULL DEFAULT 0 CHECK ("estimated_delay_minutes" >= 0 AND "estimated_delay_minutes" <= 480),
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_chair_live_states_org_clinic"
  ON "chair_live_states" ("organization_id", "clinic_id", "operational_status");

CREATE TABLE IF NOT EXISTS "chair_intercom_signals" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
  "chair_id" uuid NOT NULL REFERENCES "chairs"("id") ON DELETE CASCADE,
  "signal_kind" text NOT NULL CHECK ("signal_kind" IN (
    'needs_cleaning', 'need_kit_radiovisiograph', 'finishing_in_5m',
    'call_curator', 'call_xray_assistant', 'call_chief_consult', 'cito_help'
  )),
  "target_role" text NOT NULL CHECK ("target_role" IN ('assistant', 'registrar', 'curator', 'radiology_assistant', 'doctor', 'chief_doctor', 'all')),
  "preset_label" text,
  "priority" text NOT NULL DEFAULT 'normal' CHECK ("priority" IN ('normal', 'urgent', 'cito')),
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'acked', 'done', 'expired')),
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "acked_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "acked_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_chair_intercom_signals_org_active"
  ON "chair_intercom_signals" ("organization_id", "clinic_id", "status", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "appointment_delay_ripples" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
  "source_appointment_id" uuid NOT NULL REFERENCES "appointments"("id") ON DELETE CASCADE,
  "affected_appointment_id" uuid NOT NULL REFERENCES "appointments"("id") ON DELETE CASCADE,
  "patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
  "shift_minutes" integer NOT NULL CHECK ("shift_minutes" > 0 AND "shift_minutes" <= 360),
  "suggested_arrival_at" timestamp with time zone NOT NULL,
  "notification_status" text NOT NULL DEFAULT 'draft'
    CHECK ("notification_status" IN ('draft', 'dispatched', 'patient_acknowledged', 'in_lobby_verbal', 'skipped')),
  "outbox_message_id" uuid,
  "idempotency_key" text NOT NULL,
  "dispatched_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "dispatched_at" timestamp with time zone,
  "patient_acknowledged_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_delay_ripples_org_idempotency" UNIQUE ("organization_id", "idempotency_key")
);
CREATE INDEX IF NOT EXISTS "idx_delay_ripples_org_affected"
  ON "appointment_delay_ripples" ("organization_id", "affected_appointment_id", "created_at" DESC);
-- + ENABLE & FORCE ROW LEVEL SECURITY + tenant_isolation + GRANT TO dente_rls_tester на всех 3 таблицах.
```

#### Миграция `0337_o2_chair_hour_overhead_cashflow_and_pricebook.sql` (Ров 2, поверх `0319`)
```sql
-- Wave O2 (DDL 0337): True Chair-Hour Overhead, 60-Day Cashflow Runway & Supplier Pricebook Quotes

ALTER TABLE "visit_unit_economics"
  ADD COLUMN IF NOT EXISTS "allocated_overhead_kopecks" bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "true_net_profit_kopecks" bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "net_profit_per_chair_hour_kopecks" bigint NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "clinic_fixed_cost_allocations" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
  "period_ym" text NOT NULL CHECK ("period_ym" ~ '^\d{4}-\d{2}$'),
  "rent_and_utilities_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("rent_and_utilities_kopecks" >= 0),
  "fixed_staff_payroll_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("fixed_staff_payroll_kopecks" >= 0),
  "equipment_depreciation_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("equipment_depreciation_kopecks" >= 0),
  "fixed_marketing_and_ops_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("fixed_marketing_and_ops_kopecks" >= 0),
  "other_fixed_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("other_fixed_kopecks" >= 0),
  "productive_chair_minutes_month" integer NOT NULL CHECK ("productive_chair_minutes_month" > 0), -- авторасчёт из активного графика кресел филиала на месяц (без статичного 15600 на 4 кресла!)
  "chair_minute_overhead_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("chair_minute_overhead_kopecks" >= 0),
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_fixed_cost_alloc_org_clinic_ym" UNIQUE NULLS NOT DISTINCT ("organization_id", "clinic_id", "period_ym")
);

CREATE TABLE IF NOT EXISTS "cashflow_scheduled_obligations" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
  "category" text NOT NULL CHECK ("category" IN ('rent', 'payroll_fixed', 'equipment_lease', 'tax_ens', 'supplier_contract', 'marketing', 'other')),
  "title" text NOT NULL,
  "amount_kopecks" bigint NOT NULL CHECK ("amount_kopecks" > 0),
  "recurrence_kind" text NOT NULL DEFAULT 'monthly' CHECK ("recurrence_kind" IN ('once', 'monthly', 'quarterly')),
  "due_day_of_month" integer CHECK ("due_day_of_month" BETWEEN 1 AND 31), -- при расчёте февраля/30-дн. месяцев ограничивается последним днём месяца (clamp)
  "next_due_date" date NOT NULL,
  "is_mandatory" boolean NOT NULL DEFAULT true,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_cashflow_obligations_org_due"
  ON "cashflow_scheduled_obligations" ("organization_id", "clinic_id", "is_active", "next_due_date");

CREATE TABLE IF NOT EXISTS "supplier_pricebook_quotes" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "supplier_id" uuid NOT NULL REFERENCES "inventory_suppliers"("id") ON DELETE CASCADE,
  "inventory_item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE CASCADE,
  "supplier_sku" text NOT NULL,
  "pack_price_kopecks" bigint NOT NULL CHECK ("pack_price_kopecks" >= 0),
  "pack_multiplier" numeric(12, 4) NOT NULL DEFAULT 1 CHECK ("pack_multiplier" > 0),
  "normalized_base_unit_cost_kopecks" bigint NOT NULL CHECK ("normalized_base_unit_cost_kopecks" >= 0),
  "lead_time_days" integer NOT NULL DEFAULT 3 CHECK ("lead_time_days" >= 0),
  "in_stock_at_supplier" boolean NOT NULL DEFAULT true,
  "quote_source" text NOT NULL DEFAULT 'xlsx_upload' CHECK ("quote_source" IN ('xlsx_upload', 'pdf_ai_parse', 'edo_upd', 'manual')),
  "valid_until" date,
  "imported_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_supplier_pricebook_org_supp_sku" UNIQUE ("organization_id", "supplier_id", "supplier_sku") -- 1 поставщик может иметь малую и оптовую фасовку одного материала!
);
CREATE INDEX IF NOT EXISTS "idx_supplier_pricebook_best_cost"
  ON "supplier_pricebook_quotes" ("organization_id", "inventory_item_id", "normalized_base_unit_cost_kopecks" ASC);
-- + ENABLE & FORCE ROW LEVEL SECURITY + tenant_isolation + GRANT TO dente_rls_tester на всех 3 таблицах.
```

#### Миграция `0338_o3_o4_off_peak_yield_and_doctor_drift_radar.sql` (Рвы 3 и 4)
```sql
-- Wave O3 + O4 (DDL 0338): Margin-Guarded Off-Peak Yield & Doctor Retention Drift Radar

CREATE TABLE IF NOT EXISTS "off_peak_yield_rules" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
  "title" text NOT NULL,
  "day_of_week_mask" integer NOT NULL CHECK ("day_of_week_mask" BETWEEN 1 AND 127), -- bitmask Пн=1..Вс=64
  "window_start_hhmm" varchar(5) NOT NULL CHECK ("window_start_hhmm" ~ '^\d{2}:\d{2}$'),
  "window_end_hhmm" varchar(5) NOT NULL CHECK ("window_end_hhmm" ~ '^\d{2}:\d{2}$' AND "window_end_hhmm" > "window_start_hhmm"),
  "protect_prime_time" boolean NOT NULL DEFAULT true,
  "eligible_service_ids" uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  "discount_bps" integer NOT NULL DEFAULT 1000 CHECK ("discount_bps" BETWEEN 0 AND 4000),
  "bonus_description" text,
  "min_margin_floor_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("min_margin_floor_kopecks" >= 0),
  "auto_shutoff_occupancy_pct" integer NOT NULL DEFAULT 65 CHECK ("auto_shutoff_occupancy_pct" BETWEEN 20 AND 100),
  "max_discounted_slots_per_window" integer NOT NULL DEFAULT 2 CHECK ("max_discounted_slots_per_window" BETWEEN 1 AND 20),
  "is_active" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_off_peak_yield_rules_org_active"
  ON "off_peak_yield_rules" ("organization_id", "clinic_id", "is_active");

CREATE TABLE IF NOT EXISTS "off_peak_yield_applications" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "rule_id" uuid NOT NULL REFERENCES "off_peak_yield_rules"("id") ON DELETE CASCADE,
  "appointment_id" uuid NOT NULL REFERENCES "appointments"("id") ON DELETE CASCADE,
  "patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
  "discount_applied_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("discount_applied_kopecks" >= 0),
  "initial_visit_paid_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("initial_visit_paid_kopecks" >= 0),
  "followup_90d_revenue_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("followup_90d_revenue_kopecks" >= 0),
  "booking_source" text NOT NULL DEFAULT 'online_widget' CHECK ("booking_source" IN ('online_widget', 'pwa_passport', 'recall_campaign', 'reception')),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_off_peak_app_appointment" UNIQUE ("organization_id", "appointment_id")
);

CREATE TABLE IF NOT EXISTS "doctor_retention_drift_snapshots" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
  "doctor_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "snapshot_date" date NOT NULL,
  "baseline_conversion_bps" integer NOT NULL DEFAULT 0,
  "rolling_30d_conversion_bps" integer NOT NULL DEFAULT 0,
  "baseline_rebooking_bps" integer NOT NULL DEFAULT 0,
  "rolling_30d_rebooking_bps" integer NOT NULL DEFAULT 0,
  "postponed_plan_delta_bps" integer NOT NULL DEFAULT 0,
  "remake_and_refund_ratio_x100" integer NOT NULL DEFAULT 100,
  "overtime_shifts_pct" integer NOT NULL DEFAULT 0,
  "dlp_off_roster_reveals_48h" integer NOT NULL DEFAULT 0,
  "drift_level" text NOT NULL DEFAULT 'stable' CHECK ("drift_level" IN ('stable', 'watch', 'attention', 'critical')),
  "primary_pattern" text NOT NULL DEFAULT 'none' CHECK ("primary_pattern" IN ('none', 'burnout_overload', 'attrition_conversion_drop', 'exfiltration_risk')),
  "signals_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "owner_acknowledged_at" timestamp with time zone,
  "owner_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_doctor_drift_org_doc_date" UNIQUE ("organization_id", "doctor_user_id", "snapshot_date")
);
CREATE INDEX IF NOT EXISTS "idx_doctor_drift_org_level"
  ON "doctor_retention_drift_snapshots" ("organization_id", "drift_level", "snapshot_date" DESC);
-- + ENABLE & FORCE ROW LEVEL SECURITY + tenant_isolation + GRANT TO dente_rls_tester на всех 3 таблицах.
```

#### Миграция `0339_o5_o6_family_passport_chief_audit_and_resilience.sql` (Рвы 5 и 6)
```sql
-- Wave O5 + O6 (DDL 0339): Family Smile Passport Extensions, Chief Doctor 3-Min Audit & RF Crisis Resilience

CREATE TABLE IF NOT EXISTS "pediatric_eruption_milestones" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
  "fdi_tooth" smallint NOT NULL CHECK (
    ("fdi_tooth" BETWEEN 11 AND 48 AND ("fdi_tooth" % 10) BETWEEN 1 AND 8)
    OR ("fdi_tooth" BETWEEN 51 AND 85 AND ("fdi_tooth" % 10) BETWEEN 1 AND 5)
  ),
  "stage" text NOT NULL CHECK ("stage" IN ('primary_erupted', 'primary_exfoliated', 'permanent_erupting', 'permanent_erupted')),
  "recorded_date" date NOT NULL,
  "recorded_by_kind" text NOT NULL DEFAULT 'doctor' CHECK ("recorded_by_kind" IN ('doctor', 'parent_pwa')),
  "photo_asset_id" uuid,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_pediatric_eruption_patient_tooth_stage" UNIQUE ("organization_id", "patient_id", "fdi_tooth", "stage")
);
CREATE INDEX IF NOT EXISTS "idx_pediatric_eruption_org_patient"
  ON "pediatric_eruption_milestones" ("organization_id", "patient_id", "recorded_date" DESC);

CREATE TABLE IF NOT EXISTS "patient_aligner_home_checkins" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "patient_id" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
  "ortho_course_id" uuid NOT NULL, -- FK на ortho_treatment_courses (0320)
  "tray_number" integer NOT NULL CHECK ("tray_number" >= 1 AND "tray_number" <= 120),
  "switched_at" timestamp with time zone NOT NULL DEFAULT now(),
  "fit_rating" smallint CHECK ("fit_rating" BETWEEN 1 AND 5),
  "front_photo_asset_id" uuid,
  "bite_photo_asset_id" uuid,
  "patient_comment" text,
  "reviewed_by_doctor_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  -- Перезапись разрешена через ON CONFLICT (organization_id, ortho_course_id, tray_number) DO UPDATE пока reviewed_at IS NULL (пересъёмка размытого фото из PWA).
  CONSTRAINT "uq_aligner_checkin_course_tray" UNIQUE ("organization_id", "ortho_course_id", "tray_number")
);

CREATE TABLE IF NOT EXISTS "chief_doctor_morning_briefs" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
  "brief_date" date NOT NULL,
  "exception_code" text NOT NULL CHECK ("exception_code" IN (
    'endo_without_control_rvg', 'repeat_warranty_remake', 'stalled_lab_order',
    'anomalous_discount_or_void', 'unclosed_chart_over_24h'
  )),
  "severity" text NOT NULL DEFAULT 'warning' CHECK ("severity" IN ('info', 'warning', 'critical')),
  "entity_type" text NOT NULL CHECK ("entity_type" IN ('visit', 'lab_order', 'invoice', 'doctor', 'appointment')),
  "entity_id" uuid NOT NULL,
  "doctor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "patient_id" uuid REFERENCES "patients"("id") ON DELETE SET NULL,
  "summary_ru" text NOT NULL,
  "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'followup_sent', 'clinically_justified', 'resolved')),
  "resolution_reason" text,
  "resolved_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_chief_brief_dedupe" UNIQUE ("organization_id", "brief_date", "exception_code", "entity_id")
);
CREATE INDEX IF NOT EXISTS "idx_chief_brief_org_open"
  ON "chief_doctor_morning_briefs" ("organization_id", "clinic_id", "status", "brief_date" DESC);

CREATE TABLE IF NOT EXISTS "communication_channel_failover_policies" (
  "organization_id" uuid PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "auto_failover_enabled" boolean NOT NULL DEFAULT true,
  "error_rate_threshold_pct" integer NOT NULL DEFAULT 60 CHECK ("error_rate_threshold_pct" BETWEEN 20 AND 100),
  "channel_priority_order" text[] NOT NULL DEFAULT ARRAY['webpush', 'max', 'vk', 'telegram', 'whatsapp', 'sms']::text[],
  "manually_disabled_channels" text[] NOT NULL DEFAULT ARRAY[]::text[],
  "pwa_migration_campaign_active" boolean NOT NULL DEFAULT false,
  "last_failover_triggered_at" timestamp with time zone,
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "local_ark_outage_sessions" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
  "started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "ended_at" timestamp with time zone,
  "queued_outbox_events_count" integer NOT NULL DEFAULT 0,
  "dropped_stale_reminders_count" integer NOT NULL DEFAULT 0,
  "kkt_offline_receipts_count" integer NOT NULL DEFAULT 0,
  "reconciled_ok" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
-- + ENABLE & FORCE ROW LEVEL SECURITY + tenant_isolation + GRANT TO dente_rls_tester на всех 5 таблицах.
```

---


