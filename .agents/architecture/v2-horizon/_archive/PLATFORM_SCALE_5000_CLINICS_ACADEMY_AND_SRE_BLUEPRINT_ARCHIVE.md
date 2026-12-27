# Архив PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT

> **Дата архивации:** `2026-12-27` (`HEAD = 837b4754ac`, ветка `main`). Источник: [`PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`](../PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md).
> **Правило сохранности:** все разделы ниже перенесены **дословно 1:1 без потери строк**. В рутинной работе архив не читать — открывать только при сверке деталей исторических срезов, DDL или полных листингов.

---

<!-- ARCHIVED_FROM: PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md:519-813 -->
> **Архивный фрагмент:** `PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`, строки `519–813` — Разделы 5.1–5.2. SQL DDL dente_control_plane и тенантная миграция 0343

### 5.1. Расширение отдельной Control-Plane БД (`dente_control_plane` — строго ВНЕ медБД, `0` ПДн пациентов!)

Согласно архитектурному инварианту **`MINE-02` Zero-PHI Split** ([00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md#L72) и [GTM_WEBSITE... §9.1](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md#L632)), следующие 6 таблиц создаются **строго в отдельной базе данных `dente_control_plane`** (пакет `apps/control-plane/drizzle/`, НЕ в `apps/api/drizzle/`!):

```sql
-- =============================================================================
-- dente_control_plane: Cell Topology, Live Migration, AI Support Triage & Fintech
-- ИНВАРИАНТ: 0 байт ПДн пациентов и 0 медицинских диагнозов!
-- =============================================================================

-- 1. Реестр изолированных ячеек (Cell Pods) в ДЦ РФ
CREATE TABLE cell_shards (
  cell_id               TEXT PRIMARY KEY,               -- 'cell-ru-msk-01', 'cell-ru-spb-02', 'cell-ent-01'
  dc_region             TEXT NOT NULL,                  -- 'selectel-msk-1' | 'selectel-spb-1' | 'yc-ru-central1-a'
  tier                  TEXT NOT NULL CHECK (tier IN ('standard', 'enterprise_dedicated', 'canary')),
  pg_pooler_dsn_ref     TEXT NOT NULL,                  -- Ссылка на секрет в Vault/KeyRing (PgBouncer :6432)
  pg_direct_dsn_ref     TEXT NOT NULL,                  -- Прямой PG18 :5432 (только migrate / DENTETB2 / watchdog)
  valkey_dsn_ref        TEXT NOT NULL,                  -- Cell Valkey (WS PubSub, WFQ, Rate-Limit)
  s3_media_bucket       TEXT NOT NULL,                  -- 'dente-media-hot-ru'
  s3_backup_bucket      TEXT NOT NULL,                  -- 'dente-backups-cold-ru'
  relay_region          TEXT NOT NULL DEFAULT 'msk',
  max_clinics           INTEGER NOT NULL DEFAULT 350 CHECK (max_clinics BETWEEN 1 AND 500),
  current_clinics       INTEGER NOT NULL DEFAULT 0 CHECK (current_clinics >= 0),
  status                TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('provisioning', 'active', 'draining', 'readonly_maintenance', 'retired')),
  health_status         TEXT NOT NULL DEFAULT 'healthy'
    CHECK (health_status IN ('healthy', 'degraded', 'critical')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Справочник маршрутизации клиники -> Ячейка (кэшируется в Edge Valkey TTL 60s)
CREATE TABLE tenant_cell_directory (
  organization_id       UUID PRIMARY KEY,
  clinic_slug           TEXT NOT NULL UNIQUE,
  deployment_mode       TEXT NOT NULL CHECK (deployment_mode IN ('cloud_cell', 'local_electron_hybrid', 'local_electron_only')),
  cell_id               TEXT REFERENCES cell_shards(cell_id) ON DELETE RESTRICT,
  migration_state       TEXT NOT NULL DEFAULT 'steady'
    CHECK (migration_state IN ('steady', 'copying_snapshot', 'catching_up', 'quiescing_writes', 'cutover_done', 'failed')),
  target_cell_id        TEXT REFERENCES cell_shards(cell_id) ON DELETE RESTRICT,
  quota_profile_json    JSONB NOT NULL DEFAULT '{"apiRps":30,"apiBurst":120,"maxConcurrentJobs":2,"storageQuotaGb":50}'::jsonb,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tenant_cell_dir_cell_id ON tenant_cell_directory (cell_id);

-- 3. Аудит живых переездов клиник между ячейками (<30 сек read-only)
CREATE TABLE cell_migration_jobs (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id           UUID NOT NULL REFERENCES tenant_cell_directory(organization_id) ON DELETE RESTRICT,
  source_cell_id            TEXT NOT NULL REFERENCES cell_shards(cell_id),
  target_cell_id            TEXT NOT NULL REFERENCES cell_shards(cell_id),
  state                     TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'copying_snapshot', 'catching_up', 'quiescing_writes', 'verifying_parity', 'cutover_done', 'rolled_back', 'failed')),
  snapshot_watermark_seq_id BIGINT,
  final_watermark_seq_id    BIGINT,
  parity_checksum_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
  readonly_window_ms        INTEGER,
  quarantine_until          TIMESTAMPTZ,                -- 7 дней удержания на Source Cell для rollback (Source переводится в read-locked на этот organization_id — 0 write Split-Brain!)
  error_message             TEXT,
  started_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at              TIMESTAMPTZ
);

-- 4. Тикеты Zero-Touch AI Support Triage (строго 0 ПДн пациентов!)
CREATE TABLE support_triage_tickets (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id           UUID NOT NULL,
  cell_id                   TEXT REFERENCES cell_shards(cell_id),
  severity                  TEXT NOT NULL CHECK (severity IN ('sev1_blocker', 'sev2_degraded', 'sev3_normal', 'sev4_question')),
  root_cause_code           TEXT,                       -- 'KKT_SHIFT_24H_EXCEEDED', 'PG_57014_TIMEOUT', ...
  user_symptom_text         TEXT NOT NULL,              -- Очищено scrubDiagnosticsText() ДО отправки
  self_heal_summary_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  diagnostics_bundle_s3_key TEXT,                       -- Шифрованный ZIP V2 (TTL 30 дней)
  ai_triage_summary         TEXT,                       -- 3-строчный диагноз для инженера (0 ПДн)
  status                    TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'auto_replied', 'in_progress', 'waiting_clinic', 'resolved', 'closed')),
  assigned_engineer_code    TEXT,
  first_response_at         TIMESTAMPTZ,
  resolved_at               TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_support_triage_org_status ON support_triage_tickets (organization_id, status, created_at DESC);

-- 5. Учёт партнёрского агентского дохода DENTE (СБП / Рассрочки / Comms / B2B)
CREATE TABLE fintech_partner_settlements (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id           UUID NOT NULL,
  legal_inn                 TEXT NOT NULL DEFAULT '',   -- учёт филиалов/франчайзи с разными ИНН в 1 организации
  stream_kind               TEXT NOT NULL CHECK (stream_kind IN ('acquiring_sbp', 'installment_broker', 'comms_gateway', 'b2b_supply')),
  partner_code              TEXT NOT NULL,              -- 'tbank' | 'sber' | 'yookassa' | 'tochka' | 'vsegdada' | 'stomatortg'
  period_month              DATE NOT NULL,              -- Первое число месяца (YYYY-MM-01)
  gmv_kopecks               BIGINT NOT NULL DEFAULT 0 CHECK (gmv_kopecks >= 0),
  gross_commission_kopecks  BIGINT NOT NULL DEFAULT 0 CHECK (gross_commission_kopecks >= 0),
  net_revenue_kopecks       BIGINT NOT NULL DEFAULT 0,
  settlement_status         TEXT NOT NULL DEFAULT 'accrued'
    CHECK (settlement_status IN ('accrued', 'act_signed', 'paid', 'disputed')),
  external_act_number       TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, legal_inn, stream_kind, partner_code, period_month)
);

-- 6. Журнал сжигания Error Budget (SLO 99.95%) и заморозки релизов
CREATE TABLE platform_slo_burn_events (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  cell_id                   TEXT REFERENCES cell_shards(cell_id),
  service_name              TEXT NOT NULL,              -- 'clinical_core' | 'cloud_relay' | 'patient_portal'
  window_minutes            INTEGER NOT NULL CHECK (window_minutes IN (5, 60, 360, 43200)),
  error_rate_ppm            INTEGER NOT NULL CHECK (error_rate_ppm >= 0),
  burn_rate_x100            INTEGER NOT NULL CHECK (burn_rate_x100 >= 0), -- 1440 = 14.4x Fast Burn
  release_freeze_triggered  BOOLEAN NOT NULL DEFAULT false,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Подписанный Ed25519 динамический реестр AI-моделей и эндпоинтов для 5 000+ клиник (CLINICAL_AI_BRAIN §6.4)
CREATE TABLE ai_model_manifest_releases (
  id                UUID PRIMARY KEY DEFAULT uuidv7(),
  manifest_seq      INTEGER NOT NULL UNIQUE,           -- защита от отката (Anti-Downgrade)
  schema_version    INTEGER NOT NULL DEFAULT 2,
  manifest_json     JSONB NOT NULL,                    -- роли, каскады (gpt-6.2-sol и др.), эндпоинты, статусы
  signature_ed25519 TEXT NOT NULL,                     -- проверяется публичным ключом в .exe / API
  is_active         BOOLEAN NOT NULL DEFAULT false,
  published_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_one_active_ai_manifest ON ai_model_manifest_releases (is_active) WHERE is_active = true;
```

---

### 5.2. Тенантная миграция медБД — слот `0343` (`apps/api/drizzle/0343_platform_scale_academy_support_and_fintech.sql`)

> **Арбитражная чистота DDL:** слоты `0315..0339` заняты текущим реестром `00_MASTER_EXECUTION_ORDER.md`, слоты `0340..0342` зарезервированы под параллельные стратегические чертежи. Данный чертёж занимает ровно один чистый слот **`0343`** (`0` коллизий). Все 6 таблиц имеют `organization_id`, `*Kopecks BIGINT`, `uuidv7()`, `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` + fail-closed RLS policy!

```sql
-- =============================================================================
-- 0343_platform_scale_academy_support_and_fintech.sql
-- Тенантные сущности: DENTE Academy, Local Self-Heal Audit, Embedded Fintech & Comms Wallet
-- =============================================================================

-- 1. Попытки прохождения симулятора DENTE Academy и микро-курсов
CREATE TABLE academy_simulation_attempts (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scenario_code             TEXT NOT NULL CHECK (scenario_code IN (
    'admin_price_objection_45k',
    'admin_cancel_implant_2h',
    'admin_tax_deduction_spouse',
    'admin_acute_pain_no_slots',
    'admin_negative_review_1star',
    'micro_doctor_90s',
    'micro_assistant_chairside',
    'micro_nurse_backoffice',
    'micro_accountant_cashbox'
  )),
  sandbox_patient_id        UUID REFERENCES patients(id) ON DELETE SET NULL,
  status                    TEXT NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'passed', 'needs_practice', 'abandoned')),
  dialog_turns_json         JSONB NOT NULL DEFAULT '[]'::jsonb,
  action_verification_json  JSONB NOT NULL DEFAULT '{}'::jsonb, -- Детерминированные SQL-факты (0 токенов!)
  score_communication       SMALLINT NOT NULL DEFAULT 0 CHECK (score_communication BETWEEN 0 AND 100),
  score_crm_actions         SMALLINT NOT NULL DEFAULT 0 CHECK (score_crm_actions BETWEEN 0 AND 100),
  score_protocol            SMALLINT NOT NULL DEFAULT 0 CHECK (score_protocol BETWEEN 0 AND 100),
  total_score               SMALLINT NOT NULL DEFAULT 0 CHECK (total_score BETWEEN 0 AND 100),
  feedback_summary          TEXT,
  ai_cost_kopecks           BIGINT NOT NULL DEFAULT 0 CHECK (ai_cost_kopecks >= 0),
  started_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at              TIMESTAMPTZ
);

CREATE INDEX idx_academy_attempts_org_user ON academy_simulation_attempts (organization_id, user_id, started_at DESC);

-- 2. Сертификаты допуска сотрудника к самостоятельной работе (видны владельцу в карточке сотрудника)
CREATE TABLE academy_certifications (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_track_id             TEXT NOT NULL,
  average_score             SMALLINT NOT NULL CHECK (average_score BETWEEN 0 AND 100),
  passed_scenarios_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  certificate_number        TEXT NOT NULL,
  issued_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at                TIMESTAMPTZ NOT NULL,
  revoked_at                TIMESTAMPTZ,
  UNIQUE (organization_id, user_id, role_track_id)
);

-- 3. Лог локальных прогонов Self-Heal (12 авто-проб + быстрые безопасные исправления)
CREATE TABLE self_heal_runs (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  triggered_by_user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  workstation_id            UUID,
  overall_status            TEXT NOT NULL CHECK (overall_status IN ('healthy', 'warning', 'critical')),
  probes_json               JSONB NOT NULL DEFAULT '[]'::jsonb,
  remediations_applied_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  escalated_ticket_id       UUID,                       -- ID тикета в dente_control_plane.support_triage_tickets
  duration_ms               INTEGER NOT NULL CHECK (duration_ms >= 0),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_self_heal_runs_org_created ON self_heal_runs (organization_id, created_at DESC);

-- 4. Подключения клиники к встроенным финтех- и B2B-контурам (ключи строго в clinic_encrypted_secrets!)
CREATE TABLE clinic_fintech_enrollments (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  stream_kind               TEXT NOT NULL CHECK (stream_kind IN ('acquiring_sbp', 'installment_broker', 'comms_gateway', 'b2b_supply')),
  partner_code              TEXT NOT NULL,
  status                    TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'submitted', 'kyc_review', 'active', 'suspended', 'rejected')),
  merchant_external_id      TEXT,
  tariffs_snapshot_json     JSONB NOT NULL DEFAULT '{}'::jsonb, -- Фиксация ставки MCC 8021 (напр. 40 bps = 0.4%)
  consent_signed_at         TIMESTAMPTZ,
  activated_at              TIMESTAMPTZ,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, stream_kind, partner_code)
);

-- 5. Заявки пациентов на мультибанковскую рассрочку / POS-кредит / BNPL (1 анкета -> 5 банков)
CREATE TABLE patient_installment_applications (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  patient_id                UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
  treatment_plan_id         UUID REFERENCES treatment_plans(id) ON DELETE SET NULL,
  invoice_id                UUID REFERENCES patient_invoices(id) ON DELETE SET NULL,
  requested_amount_kopecks  BIGINT NOT NULL CHECK (requested_amount_kopecks > 0),
  term_months               SMALLINT NOT NULL CHECK (term_months BETWEEN 2 AND 36),
  product_kind              TEXT NOT NULL CHECK (product_kind IN ('pos_installment', 'pos_credit', 'bnpl_split')),
  status                    TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent_to_banks', 'approved_pending_sign', 'signed_funded', 'declined', 'cancelled', 'expired')),
  approved_bank_code        TEXT,
  approved_amount_kopecks   BIGINT CHECK (approved_amount_kopecks IS NULL OR approved_amount_kopecks > 0),
  pdn_bank_consent_signed_at TIMESTAMPTZ,               -- Подписывается перед отправкой в банки (152-ФЗ); nullable только для draft/cancelled!
  external_broker_ref       TEXT,
  idempotency_key           TEXT NOT NULL,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key),
  CONSTRAINT chk_installment_bank_requires_pdn_consent
    CHECK (status IN ('draft', 'cancelled') OR pdn_bank_consent_signed_at IS NOT NULL)
);

CREATE INDEX idx_installment_apps_org_patient ON patient_installment_applications (organization_id, patient_id, created_at DESC);

-- 6. Append-only леджер лицевого счёта связи клиники (DENTE Comms: SMS / WABA / АТС; запись строго под pg_advisory_xact_lock на orgId для линейного расчёта balance_after_kopecks!)
CREATE TABLE clinic_comms_wallet_ledger (
  id                        UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entry_kind                TEXT NOT NULL CHECK (entry_kind IN ('topup_bank', 'topup_sbp', 'sms_charge', 'waba_charge', 'pbx_charge', 'refund_adjustment')),
  amount_kopecks            BIGINT NOT NULL CHECK (amount_kopecks <> 0),
  balance_after_kopecks     BIGINT NOT NULL,
  channel                   TEXT CHECK (channel IN ('sms', 'waba', 'pbx', 'billing')),
  reference_id              TEXT,                       -- ID сообщения outbox или платёжки
  idempotency_key           TEXT NOT NULL,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key)
);

CREATE INDEX idx_comms_wallet_org_created ON clinic_comms_wallet_ledger (organization_id, created_at DESC);

-- =============================================================================
-- ЖЁСТКАЯ ИЗОЛЯЦИЯ FORCE RLS НА ВСЕХ 6 ТАБЛИЦАХ СЛОТА 0343 (FAIL-CLOSED)
-- =============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'academy_simulation_attempts',
    'academy_certifications',
    'self_heal_runs',
    'clinic_fintech_enrollments',
    'patient_installment_applications',
    'clinic_comms_wallet_ledger'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (current_setting(''app.superuser_bypass'', true) = ''on'' OR organization_id = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid) WITH CHECK (current_setting(''app.superuser_bypass'', true) = ''on'' OR organization_id = NULLIF(current_setting(''app.current_tenant'', true), '''')::uuid);',
      tbl || '_tenant_isolation_policy',
      tbl
    );
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO dente_rls_tester;', tbl);
    END IF;
  END LOOP;
END $$;
```

---


