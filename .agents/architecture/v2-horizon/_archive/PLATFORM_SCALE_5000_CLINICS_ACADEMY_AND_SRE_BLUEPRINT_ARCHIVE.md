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

<!-- ORIGINAL_HEADER_BANNER_2026_12_27 -->
> **Срез `2026-12-27` (`HEAD = 837b4754ac`, ветка `main`):** длинные исторические срезы, SQL DDL и справочные листинги перенесены 1:1 без потерь в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md). Актуальная очередь волн — [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md), реестр долгов — [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).

---

<!-- ARCHIVED_FROM: PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md:36-55 (2026-12-29, HEAD=b1327ea76c) -->
> **Архивный фрагмент (2026-12-29):** `PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`, строки `36–55` — ### 1.1. Почему один кластер PostgreSQL 18 гарантированно умрёт между `700` и `1 200` клиниками

### 1.1. Почему один кластер PostgreSQL 18 гарантированно умрёт между `700` и `1 200` клиниками

В DENTE CRM около **`60%`** инсталляций работают на локальных Electron `.exe` серверах (малые кабинеты и клиники, которым критична 100% автономность при обрыве интернета), а **`40%`** (и почти `100%` сетевых/растущих клиник, а также облачные зеркала гибридных сетей) работают в нашем облаке РФ. При достижении `5 000` платных клиник облачный контур обслуживает **`~2 000–2 500` активных клиник (`20 000–30 000` одновременных пользователей в пике 09:00–19:00 МСК)**, плюс **`5 000`** узлов в `dente_control_plane` и `cloud-relay`.

Попытка масштабировать один монолитный кластер PG18 вертикально («купим 64 vCPU / 256 ГБ RAM») ломается по **6 физическим законам PostgreSQL**:

1. **Каталог и блокировки миграций (`240+` таблиц × квартальные партиции `audit_events`/`clinical_audit_logs`):** в одной БД к 3-му году накапливаются сотни миллионов строк и десятки партиций. Любой `ALTER TABLE ... ADD COLUMN` / `CREATE INDEX` в окне обновления захватывает `AccessExclusiveLock`, выстраивая в очередь запросы всех `2 000` клиник одновременно (каскадный `lock_timeout` `5000ms` из `client.ts:54` → тотальный 504 шторм).
2. **`AUTOVACUUM` и Wraparound XID:** при `2 000` клиниках поток апдейтов `appointments`, `sync_change_log`, `system_background_jobs`, `audit_events` генерирует `> 150–300 млн` кортежей/месяц. Долгий отчёт `SELECT` одной крупной сети (25 филиалов, годовой P&L) удерживает `xmin` горизонт → `autovacuum` не может чистить мёртвые версии строк у всех остальных `1 999` клиник → стремительный bloat индексов и падение cache hit ratio.
3. **WAL-шторм и физическая репликация:** массовый импорт из IDENT/DentalPRO (`100 000` строк через `Omni-Migrator 2.0`) или пересчёт себестоимости одной сети заливает WAL-диск, вызывая лаг реплики и просадку `fsync` для касс всех маленьких кабинетов.
4. **Радиус поражения (`Blast Radius = 100%`):** человеческая ошибка, баг миграции, деградация NVMe или DDoS на публичный портал одной клиники кладёт **всю базу клиентов DENTE** и мгновенно выжигает годовой Error Budget `99.95%`.
5. **Индексная деградация `pg_trgm` и `B-Tree`:** в таблице `patients` на `2 000` клиник (`~25–40 млн` пациентов) триграммный GIN-индекс `patients_full_name_trgm_idx` разрастается до десятков гигабайт и вытесняет горячий working set из `shared_buffers`.
6. **Операционный потолок `forEachActiveOrganization` (`tenantIterator.ts:29`):** фоновые демоны (реколлы, автопилот, реконсиляция, очереди `TaskQueueService`) в одном кластере линейно деградируют с ростом числа клиник.

**Архитектурное решение (First Principles):** мы **НЕ** внедряем Citus/Vitess и **НЕ** переписываем `240+` таблиц Drizzle под распределённые SQL-транзакции (которые убьют `JOIN`, FK и `FORCE RLS`). Вместо этого применяется проверенная на глобальных SaaS (Slack, Shopify, AWS) **Cell-Based Architecture («Ячеистая архитектура независимых подов»)**:
- Тенант (клиника или единая сеть клиник с общими филиалами `0317`) **целиком и атомарно живёт внутри ровно одной Ячейки (Cell)** — все `JOIN`, FK, `FORCE RLS`, `DENTETB2` и транзакции остаются **100% локальными для стандартного PG18** без единой строчки распределённого SQL!
- Каждая Ячейка имеет жёсткий **физический потолок (`Bulkhead Cap`)**: **`250–400` стандартных клиник** ИЛИ **`1–5` крупных сетей (`10+` филиалов) в Dedicated Enterprise Cell**.
- При достижении `75%` заполнения текущей ячейки (по числу клиник, IOPS, объёму БД `> 120 ГБ` или пиковому CPU `> 55%`) контроллер автоматически поднимает новую чистую ячейку `cell-ru-msk-02`, `cell-ru-msk-03`, ..., `cell-ru-spb-08`!

---


---


<!-- ARCHIVED_FROM: PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md:172-211 (2026-12-29, HEAD=b1327ea76c) -->
> **Архивный фрагмент (2026-12-29):** `PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`, строки `172–211` — ### 1.4. Живой переезд клиники между шардами (`Live Tenant Cell Migration` с окном `< 30 сек`)

### 1.4. Живой переезд клиники между шардами (`Live Tenant Cell Migration` с окном `< 30 сек`)

Типовой бизнес-сценарий: соло-клиника стартовала в общей ячейке `cell-ru-msk-01`, за 2 года выросла в сеть из 12 филиалов (450 тыс. визитов/год) и начинает создавать IOPS-нагрузку на соседей, либо клиент купил тариф **Enterprise Dedicated Cell**. Переезд выполняется **без ручных дампов и без ночных 4-часовых простоев** — поверх уже готовых `DENTETB2` (`tenantSnapshotSerializer.ts`) и `sync_change_log` (`sync.ts:149`):

```mermaid
sequenceDiagram
  autonumber
  participant Ops as Cell Migration Orchestrator
  participant CP as dente_control_plane
  participant Src as Source Cell (PG18 Primary/Standby)
  participant Dst as Target Cell (PG18 Primary)
  participant Edge as Edge Cell Router

  Ops->>CP: 1. Create cell_migration_job (state = 'copying_snapshot')
  Ops->>Src: 2. BEGIN REPEATABLE READ READ ONLY -> read W0 = max(sync_change_log.seq_id)
  Ops->>Src: 3. Stream DENTETB2 (FK DAG, keyset LIMIT 500, AES-GCM) -> Dst
  Ops->>Dst: 4. Restore DENTETB2 under new cell_id + verify row_counts & money SUM(kopecks)
  loop Delta Catch-Up (пока lag > 50 записей)
    Ops->>Src: 5. Fetch sync_change_log WHERE org_id=? AND seq_id > W_cur LIMIT 1000
    Ops->>Dst: 6. Apply idempotent UPSERT / DELETE in FK-safe order -> update W_cur
  end
  Ops->>CP: 7. state = 'quiescing_writes' -> Publish Valkey invalidation
  Edge->>Src: 8. Freeze mutations (HTTP 503 + Retry-After: 5 ONLY for this orgId; GET разрешён!)
  Ops->>Src: 9. Drain in-flight TX (<= 3 сек) + Final Delta (W_cur..W_final) + Audit Hash Check
  Ops->>Dst: 10. Apply Final Delta + Verify Parity (patients, invoices, sum_kopecks, seq_id)
  Ops->>CP: 11. Atomic Cutover: tenant_cell_directory.cell_id = TargetCell (state = 'cutover_done')
  Edge->>Dst: 12. Route ALL traffic to Target Cell (итоговое окно read-only: 5–20 сек!)
  Note over Ops,Src: 13. Quarantine 7 дней: старые данные на Source Cell в статусе 'migrated_frozen' (мгновенный rollback при инциденте), затем безопасный батчевый purge.
```

#### Обязательные инженерные гарантии при `Live Tenant Cell Migration`:
1. **Полнота `sync_change_log`:** сейчас `sync_change_log` (`DDL 0312`) покрывает `15` ключевых клинических/финансовых таблиц. Для `Live Cell Migration` без потери свежих транзакций во время `copying_snapshot` в окно `quiescing_writes` включается обязательный инкрементальный догон `updated_at >= T_snapshot` (или расширение триггеров `sync_change_log`) для критичных операционных таблиц: `staff_sessions`, `clinic_settings_v2`, `clinic_encrypted_secrets`, `user_onboarding_progress`, `lab_orders`, `fiscal_receipt_queue`, `communication_outbox`, `patient_implant_passports`.
2. **Финансовая сверка до переключения (Zero-Kopek-Drift Gate):** перед шагом 11 оркестратор автоматически сверяет по `Source` и `Target`: (а) точное число строк в `patients`, `appointments`, `visits`, `patient_invoices`, `payments`, `cash_operations`; (б) `SUM(amount_kopecks)` по `payments` и `cash_operations`; (в) последний SHA-256 `audit_events.entry_hash`. Малейшее расхождение (`!= 0`) **автоматически отменяет cutover** и снимает `quiescing_writes` — клиника продолжает работать на `Source` без последствий!
3. **Изоляция `Edge`, непрерывность `sync_change_log.seq_id` и 152-ФЗ `MediaVault`:**
   - На время 5–20 секунд окна `quiescing_writes` UI врача не падает белым экраном — клиентский `IndexedDB Outbox` (`dente_clinic_outbox_v1`) ставит мутации в очередь с `Retry-After: 5` и досылает их на новую ячейку с тем же `Idempotency-Key`!
   - **Защита курсора `sync_change_log.seq_id` при переезде (`No Missed Pulls`):** после шага 10 `Target Cell` обязан выставить `setval` клиентской последовательности синхронизации строго `>= W_final + 1000` (либо вернуть `syncEpochChanged` для безопасного ресинка), иначе браузеры с `lastSeqId = W_final` перестанут получать новые события на новом шарде! Активные WebSocket-сессии на `Source Cell` принудительно получают `WS DRAIN_RECONNECT` в момент cutover.
   - Межячеечные `Selectel/YC S3` бакеты (`MediaVault`) в одном РФ-регионе перепривязываются по `orgId` префиксу без физического перекачивания 200 ГБ снимков КЛКТ.

---


---


<!-- ARCHIVED_FROM: PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md:257-302 (2026-12-29, HEAD=b1327ea76c) -->
> **Архивный фрагмент (2026-12-29):** `PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`, строки `257–302` — ### 2.2. Интерактивный Симулятор Ресепшена и Куратора: 5 боевых кейсов (`< 3 ₽` на сотрудника!)

### 2.2. Интерактивный Симулятор Ресепшена и Куратора: 5 боевых кейсов (`< 3 ₽` на сотрудника!)

Симулятор запускается в **Учебной смене** (`is_training_sandbox = true` — поверх экрана появляется спокойная полоса `TrainingSandboxBanner` с кнопкой «Выйти из учебной смены»). Слева — **настоящий живой интерфейс DENTE CRM** (расписание, карточка учебного пациента, касса, справки, чат); справа — компактная боковая панель **«Учебный диалог с пациентом»** (`380px` шторка на ПК / `BottomSheetSurface` на мобильных, **0 модалок-матрёшек**, Max Modal Depth = 1!).

Главная фишка, которой нет ни у одной стоматологической CRM в мире: **симулятор оценивает не только текст ответа стажёра, но и РЕАЛЬНЫЕ действия, совершённые в боевом интерфейсе DENTE CRM (под флагом `is_training_sandbox = true`)!** Для трека врачей-хирургов/ортопедов опционально подключаются **строго синтетические или нотариально обезличенные учебные КЛКТ-кейсы (0 байт ПДн и DICOM PatientName/EXIF реальных пациентов клиник!)** с 0-ML Автодугой (все 4 геометрии), `4–6` ОПТГ и `4..16` фоновыми срезами имплантации. Все LLM-вызовы симулятора маршрутизируются через **`ModelManifestV2` + `Sealed AI Gateway Relay`**.

#### Матрица 5 обязательных боевых кейсов (`receptionist` / `admin` / `curator`):

| # | Боевой кейс («Сложный пациент») | Ролевая вводная (виртуальный пациент) | Что стажёр ОБЯЗАН сделать руками в CRM (`Action Verification`) | Чеклист оценки (`100` баллов) |
|---|---|---|---|---|
| **1** | **«Почему коронка 45 000 ₽, в соседней клинике 20 000 ₽?»** | Пациент Марина (38 лет) пишет в учебный чат после консультации ортопеда, возмущается ценой плана и грозит уйти. | (а) Открыть учебную карточку пациента и **3-уровневый план лечения** (`Эконом / Оптимум / Премиум`); (б) Сформировать ссылку на понятную визуальную смету / вариант поэтапной оплаты (рассрочка или поэтапный платёж); (в) Записать пациента на повторную консультацию с куратором/врачом или зафиксировать дату следующего касания в задачах. | • `40 б.` — Коммуникация (не обесценила врача, объяснила состав «под ключ»: слепки, временная коронка, фиксация, гарантия, без агрессии).<br>• `40 б.` — Действия в CRM (открыт план, выбран вариант/этап, создана задача контроля).<br>• `20 б.` — Скорость и отсутствие запрещённых фраз («это не ко мне», «можете идти к ним»). |
| **2** | **«Отменяю имплантацию за 2 часа до приёма!»** | Пациент Алексей (52 года) звонит/пишет за 2 часа до 2-часового окна хирурга-имплантолога — «срочно вызвали на работу». | (а) Открыть запись в **Расписании**; (б) Не удалять запись без следа, а перевести статус с указанием причины и **перенести на ближайшую дату** (или перевести в лист ожидания); (в) Запустить **заполнение освободившегося 2-часового окна** (открыть Лист ожидания / предложить слот учебному пациенту из очереди). | • `35 б.` — Вежливое удержание без конфликта и сразу 2 конкретных слота на перенос.<br>• `45 б.` — В CRM запись перенесена (а не удалена!), в Листе ожидания активирован подбор замены на 2-часовое окно.<br>• `20 б.` — Предупредила о подготовке к имплантации. |
| **3** | **«Срочно нужна справка на вычет 13% за жену!»** | Муж пациентки требует справку об оплате медуслуг «прямо сейчас, подаю декларацию за прошлый год». | (а) Открыть карточку учебного пациента → **Документы / Налоговый вычет**; (б) Выбрать налогоплательщиком **супруга (другое лицо)**, проверить период, код услуги (`01` / `02` дорогостоящее лечение) и реальные оплаченные чеки; (в) Сформировать печатную форму справки (`КНД 1151156` в коде, в UI — «Справка для налогового вычета») без ручных правок сумм. | • `30 б.` — Уточнила ФИО/ИНН/дату рождения плательщика (супруга) и год оплаты.<br>• `50 б.` — В CRM корректно выставлен плательщик ≠ пациент, выбран правильный период, сформирован пакет.<br>• `20 б.` — Объяснила порядок выдачи и сроки. |
| **4** | **«Острая боль прямо сейчас, но мест нет!»** | Пациентка с острой пульсирующей болью и отёком звонит в 14:10 — все терапевты расписаны плотно до 19:00. | (а) Найти в **Расписании** «буфер острой боли» / короткое окно или оформить **экстренную запись (Emergency Override)** к дежурному терапевту/хирургу; (б) Пометить запись флагом «Острая боль» и предупредить врача (внутренний сигнал/комментарий к записи); (в) Предупредить пациента о возможном ожидании `15–20 мин` и не просить заполнять анкету из 50 вопросов по телефону. | • `35 б.` — Успокоила пациента, уточнила 2 ключевых симптома (температура/отёк — без медицинского назначения таблеток!).<br>• `45 б.` — Корректная запись в учебное расписание с флагом экстренности и уведомлением врача.<br>• `20 б.` — Чёткая логистика (адрес, паспорт, примерное время). |
| **5** | **«Вчера плохо поставили пломбу — поставлю 1 звезду везде!»** | Пациент пишет разгневанное сообщение: «После вчерашнего приёма мешает прикус, больно накусывать, вы шарлатаны, иду писать на ПроДокторов и 2ГИС». | (а) Открыть карточку пациента, проверить вчерашний визит и лечащего врача; (б) Зафиксировать обращение в **Журнале обращений / Контроле качества** (чтобы главврач увидел инцидент); (в) Бесплатно записать на **гарантийную коррекцию пломбы (15 мин)** на сегодня/завтра к лечащему врачу или дежурному терапевту (с пометкой «Гарантийная коррекция / 0 ₽»). | • `40 б.` — Деэскалация: извинение за дискомфорт (без признания врачебной ошибки и без спора!), перехват в личный диалог.<br>• `40 б.` — В CRM оформлено обращение в контроле качества + запись на бесплатную коррекцию.<br>• `20 б.` — Запрет на оправдания («вы сами так закрыли рот»). |

#### Архитектура и себестоимость симулятора (`< 3 ₽` на сотрудника — защита `Margin Shield`!):

```mermaid
flowchart LR
  Trainee["Стажёр в Учебной смене (is_training_sandbox=true)"]
  UI["Живой UI DENTE CRM (Расписание / Касса / Документы / План)"]
  Chat["Боковая панель учебного диалога (4-6 реплик)"]
  Router["AcademyOrchestrator (apps/api/src/services/academy/)"]
  Verifier["Deterministic Action Verifier (SQL-проверка 0 токенов!)"]
  LLM["Lite-LLM (Gemini Flash-Lite / DeepSeek-V3 / YandexGPT Lite)"]
  Cert["Сертификат допуска (academy_certifications) в карточке сотрудника"]

  Trainee -->|"Реальные клики и формы"| UI -->|"Sandbox PG18 TX"| Verifier
  Trainee -->|"Ответ пациенту (текст / голос)"| Chat --> Router
  Router -->|"Компактный промпт + KV Prefix Cache (~600 tok)"| LLM
  LLM -->|"Реплика пациента (max 80 tok)"| Chat
  Verifier -->|"Факты действий в БД (0/1 по пунктам)"| Router
  Router -->|"Финальный JSON-разбор (1 вызов Lite-LLM)"| Cert
```

- **Точная калькуляция стоимости на 1 сотрудника (все 5 кейсов):**
  - 1 кейс = `4–5` ходов диалога + `1` финальный разбор коммуникации (проверка действий в CRM на `100%` детерминированная через SQL-предикаты — **`0` токенов!**).
  - С кэшированием системного промпта (`KV Prefix Byte-Lock`): ~`3 200` входных токенов + ~`700` выходных токенов на кейс × `5` кейсов = `16 000` input + `3 500` output токенов.
  - На `Lite`-моделях (`Gemini Flash-Lite` / `Qwen3-Lite` / `DeepSeek-V3` по цене `~0.10–0.25 $/1M` in, `0.40 $/1M` out) себестоимость прохождения **всех 5 кейсов одним сотрудником составляет `0.45–1.80 ₽`** (жёсткий потолок квоты — `< 3 ₽` на сотрудника, входит в базовый тариф без доплат; анти-абьюз: не более `3` попыток кейса в сутки на `user_id`!).
- **Сертификат допуска к работе (для владельца и главврача):**
  - При итоговом балле `>= 80/100` по всем обязательным кейсам роли система выдаёт запись в `academy_certifications` (срок действия `12` месяцев, либо авто-напоминание при крупном обновлении модуля).
  - В карточке сотрудника (Настройки → Команда → Сотрудник) владелец видит: дату прохождения, баллы по каждому из 5 кейсов, список частых ошибок (например: *«Забыла предложить альтернативный слот при отмене»*) и PDF-сертификат.

---


---


<!-- ARCHIVED_FROM: PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md:351-375 (2026-12-29, HEAD=b1327ea76c) -->
> **Архивный фрагмент (2026-12-29):** `PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`, строки `351–375` — ### 3.2. Уровень 0 (`Local Self-Heal Engine`): 12 авто-проб и безопасные действия исправления за `30` секунд

### 3.2. Уровень 0 (`Local Self-Heal Engine`): 12 авто-проб и безопасные действия исправления за `30` секунд

Поверх уже работающих [ServerHealthWatchdog.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/system/ServerHealthWatchdog.ts#L26-L35) и [diagnosticsBundleRoutes.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/systemRoutes/diagnosticsBundleRoutes.ts#L124-L414) строится унифицированный движок `SelfHealDiagnosticsService` (`POST /api/system/self-heal/run` + `POST /api/system/self-heal/remediate`). В отличие от сырого ZIP для сисадмина (`system.it_admin`), кнопка **«Помощь / Что-то не работает»** доступна любому сотруднику клиники (врачу, администратору, владельцу), но **результаты и доступные действия фильтруются по RBAC** и **применимости контура** (`local_port_4100` и `xray_and_usb_bridges` выполняются только при наличии локального Electron/Bridge в профиле рабочего места — никаких ложных красных тревог в облачных браузерных клиниках с АТОЛ Онлайн!), а текст на экране на `100%` очищен от дев-жаргона (`8x`/`8zg`).

#### Матрица 12 обязательных авто-проб и безопасных авто-исправлений:

| # | Авто-проба (`probeId`) | Что проверяет движок (`<= 3 сек` на пробу, `Promise.allSettled`) | Как объясняется персоналу в UI (0 дев-жаргона!) | Безопасное исправление (`RemediationAction`) |
|---|---|---|---|---|
| **1** | `kkt_fn_health` | Пинг кассы (АТОЛ ДТО 10 / Штрих-М), бумага, открыта ли смена `> 24ч`, остаток ресурса ФН (`tag 1097` `< 30` дн. или память ФН `> 90%`). | «Кассовый аппарат не отвечает» / «Смена открыта больше 24 часов» / «Заканчивается память фискального накопителя». | Перезапустить службу кассы (Electron IPC), предложить закрыть и открыть смену, перезапустить зависший чек из `fiscal_receipt_queue` с тем же `client_mutation_id`. |
| **2** | `local_port_4100` | Доступность локального шлюза/спулера печати и ККТ на `127.0.0.1:4100` / порту Electron API, проверка конфликта портов (`EADDRINUSE`). | «Локальная служба печати и кассы временно остановлена». | Безопасный рестарт локального сервиса через `embeddedServerSupervisor` (без перезагрузки Windows). |
| **3** | `disk_space_guard` | Свободное место диска (`ServerHealthWatchdog.ts:37-38`: `< 2 ГБ` warn, `< 512 МБ` crit) на томах БД, бэкапов и медиа. | «На компьютере заканчивается свободное место — печать и снимки могут тормозить». | Безопасно очистить ротированные старые логи (`> 14` дн.), временный кэш превью и старые автобэкапы старше политики хранения (строго **никогда** не удаляя последний валидный `DENTETB2`!). |
| **4** | `pg18_pool_and_locks` | Живой пинг PG18 (`poolWatchdog.ts`), утилизация пула (`> 85%`), долгие `idle in transaction` `> 25с`, блокировки `pg_locks`. | «База данных перегружена — часть экранов открывается медленно». | Безопасно прервать зависшие `idle in transaction` (`terminateHungPoolTransactions`), дренировать мёртвые сокеты (`drainPoolDeadSockets`). |
| **5** | `pg_eight_queues_dlq` | Срез всех 8 очередей `MONITORED_PG_QUEUE_TABLES` (`system_background_jobs`, `ai_jobs`, `communication_outbox`, `dente_telegram_outbox_delivery_receipts`, `egisz_outbox`, `fiscal_receipt_queue`, `mdlp_outbox`, `patient_duplicate_merge_queues`). | «Накопились неотправленные уведомления / чеки (N шт.)». | Повторно запустить застрявшие задачи (`retry` с jitter) без дублирования (`idempotency_key`). |
| **6** | `cloud_relay_connectivity` | TLS-доступность и RTT до `relay.dentecrm.ru`, статус `DCR1` туннеля, срок токена релея, плюс доступность **`Sealed AI Gateway Relay` & актуальность Ed25519 `ModelManifestV2` (`manifestSeq`)**. | «Нет связи с облачным сервисом — клиника работает в автономном режиме» (и честный статус недоступной AI-модели). | Переподключить туннель релея с перебором резервного региона (`relay-msk ↔ relay-spb`), форс-обновить `ModelManifestV2`, перевести в тихий автономный режим (`O6`). |
| **7** | `ukep_cert_expiry` | Проверка срока действия сертификатов УКЭП клиники / врачей (`< 14` дн. warn, истёк crit) и доступности КриптоПро (для ЕГИСЗ/МДЛП/ЭДО). | «Через N дней истекает срок электронной подписи клиники». | Показать пошаговую карточку продления и переключить подпись на резервный сертификат владельца (если загружен). |
| **8** | `comm_channels_health` | Проверка токенов и `OutboundCircuitBreaker` по SMS / Telegram / MAX / VK / WABA / АТС. | «Основной канал отправки SMS временно недоступен». | Мгновенно переключить резервный канал уведомлений (`communication_channel_failover_policies` из `0339`: напр. Push → Telegram/MAX → резервный SMS-шлюз). |
| **9** | `client_outbox_backlog` | Проверка клиентского `IndexedDB Outbox` (`dente_clinic_outbox_v1`) в браузере на застрявшие черновики или `409 Conflict`. | «На этом рабочем месте есть N несохранённых изменений». | Форсированная ресинхронизация очереди / открытие `ConflictResolutionSheet` для быстрого выбора версии. |
| **10** | `xray_and_usb_bridges` | Статус настроенных рентген-мостов (VDDS/SLIDA/DICOM SCP) и USB-привязок (`workstation_usb_bindings`). | «Сканер или рентген-программа на этом компьютере не отвечает». | Перезапуск локального DICOM SCP слушателя / повторный поиск USB-устройства (`workstationId`). |
| **11** | `ram_and_low_spec_guard` | Срез V8 Heap (`> 80%` warn / `> 90%` crit) и системной ОЗУ (`ServerHealthWatchdog.ts:211-254` + лизинг `ResourceLeaseArbitrator` на ONNX `GigaAM` и фоновый `OffscreenBackgroundVoxelSlicer`). | «Компьютеру не хватает оперативной памяти — рекомендуем облегчённый режим». | Очистка кэшей просмотрщика (`purgeDicomImageLoader`), выгрузка idle ONNX-весов (`GigaAM` / `D-FINE`), пауза фоновой нарезки КТ и включение `.low-spec-mode`. |
| **12** | `time_skew_and_license` | Рассинхрон системных часов ПК `> 60 сек` (убивает TLS, ФН ККТ, TOTP/ПЭП и `Ed25519`!) + статус лицензии и `Grace Period`. | «На компьютере сбиты дата или время — это мешает пробитию чеков». | Триггер синхронизации времени Windows (`w32tm` при наличии прав службы — либо пошаговая карточка «Дата и время -> Синхронизировать сейчас» без UAC-ошибки) + обновление лицензионного ключа с Control Plane. |

**Безопасность авто-действий:** каждое `RemediationAction` строго **идемпотентно**, относится к белому списку разрешённых операций (никакого произвольного shell!) и логируется в `self_heal_runs` (`DDL 0343`).

---


---


<!-- ARCHIVED_FROM: PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md:390-406 (2026-12-29, HEAD=b1327ea76c) -->
> **Архивный фрагмент (2026-12-29):** `PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`, строки `390–406` — ### 3.4. Chaos Engineering Suite (`chaos-inquisition`): 8 боевых катастроф перед каждым релизом

### 3.4. Chaos Engineering Suite (`chaos-inquisition`): 8 боевых катастроф перед каждым релизом

Перед выкаткой любого минорного/мажорного релиза на облачные Cells и на флот локальных `.exe` в CI/Staging (`scripts/chaos-inquisition/`) автоматически прогоняется **8-сценарный стенд разрушительного тестирования** на реальном PG18 + PgBouncer + Mock-KKT + Mock-Relay:

| # | Сценарий катастрофы (`chaos-*`) | Как инъецируется сбой | Строгий критерий `PASS` (иначе релиз `BLOCKED`!) |
|---|---|---|---|
| **1** | **Обрыв питания посреди пробития чека ККТ** | `SIGKILL` процесса API / разрыв TCP сокета к эмулятору АТОЛ после отправки `POST /api/v2/requests`, но ДО получения ответа `uuid`. | При рестарте `PaymentFiscalSaga` (`0333`) опрашивает ФН по детерминированному `UUIDv5` / `client_mutation_id`: **0 двойных чеков**, **0 потерянных оплат**, сальдо `payments == cash_operations == fiscal_receipts` с точностью до `0` копеек! |
| **2** | **Падение интернета на `48` часов (клиника в автономии)** | Полная блокировка egress (`iptables` / toxiproxy blackhole) к `relay.dentecrm.ru`, СБП, ОФД, SMS, LLM на симулированные `48ч` (`virtual clock` + `500` локальных мутаций). | Локальная клиника (`Electron .exe`) записывает пациентов, ведёт ЭМК и бьёт автономные чеки (до лимита 30 дней ФН); клиентский `dente_clinic_outbox_v1` не теряет ни одной мутации; после восстановления сети `sync_change_log` сходится с облаком с `0` дублей и `0` OOM (`RSS < 1 200 МБ`). |
| **3** | **Заполнение `99%` диска (ENOSPC)** | Монтирование tmpfs-тома на `64 МБ` под логи/бэкапы/медиа и заполнение до `< 10 МБ` свободного места во время создания `DENTETB2` и загрузки фото. | `ENOSPC` перехватывается чисто (0 необработанных `unhandledRejection` и 0 краша процесса Fastify!); частичный `.tmp` файл бэкапа удаляется (`removePartialFile`), `ServerHealthWatchdog` переходит в `critical`, а Self-Heal проба #3 предлагает очистку и реально освобождает место. |
| **4** | **Блокировка WA / Telegram / OpenAI / Gemini (ТСПУ/РКН)** | Toxiproxy вешает `TCP hang (30s timeout)` и `RST` на все зарубежные/мессенджерные эндпоинты под нагрузкой `50 RPS`. | `OutboundCircuitBreaker` размыкается за `<= 3` ошибки (`< 5 сек`); **ни одна PG18 транзакция не удерживается во время `fetch` (`pool waiting == 0`)**; каскад уведомлений автоматически уходит на РФ-резерв (Push / MAX / VK / SMS), а расписание и касса работают с `p99 < 150 мс`! |
| **5** | **`500` одновременных вебхуков (шторм + дубликаты)** | Параллельный залп `500` HTTP POST (СБП + ЮKassa + ПроДокторов + Telegram) с `40%` повторных дублей одного `paymentId` и `10%` поддельных подписей. | `100%` подделок отклонены с `401/403`; каждый реальный платёж зачислен **ровно `1` раз** (`0` двойного зачисления депозита/чека благодаря `Idempotency-Key` + `ORDER BY id ASC FOR UPDATE`); `0` PG deadlocks (`40P01`) и `0` HTTP `500`. |
| **6** | **Битый / враждебный файл импорта от IDENT / 1С / Excel** | Вброс в `Omni-Migrator 2.0`: `zip-bomb`, XML с XXE-инъекцией, CSV с `100 000` строк в `windows-1251`, сломанными датами, отрицательными суммами и SQL-инъекцией в ФИО. | XXE/zip-bomb отвергнуты на входе (`400`, `RSS` не превышает `+150 МБ`); валидные строки загружены или уведены в Карантин; `0` порчи существующих данных клиники; откат транзакции / карантин оставляет БД в консистентном состоянии. |
| **7** | **Одновременная запись `20` врачей/админов в один слот** | `20` конкурентных `POST /api/appointments` на одно и то же кресло/врача/время (`10:00–11:00`) + параллельный `PATCH` одного и того же пациента. | Ровно `1` запись получает `201 Created`, остальные `19` получают честный `409 Conflict` (с `serverEntity` / списком свободных слотов) без тихого овербукинга и без `40P01` deadlock; при явном флаге `emergencyOverride = true` срабатывает контролируемое поведение острой боли. |
| **8** | **Шумный сосед + Failover PG18 Primary в Cell** | В ячейке с `20` тенантами Тенант #1 запускает `50 000` фоновых задач + тяжёлый отчёт, одновременно на середине теста обрывается PG Primary и промоутится Standby. | За счёт WFQ (`dente:wfq:*`) Тенанты `#2..#20` сохраняют задержку задач `< 500 мс`; после промоута Standby PgBouncer переключает upstream за `< 25 сек`, `poolWatchdog` сбрасывает мёртвые коннекты, а потерянных подтверждённых транзакций — **`0`**. |

---


---


<!-- ARCHIVED_FROM: PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md:436-472 (2026-12-29, HEAD=b1327ea76c) -->
> **Архивный фрагмент (2026-12-29):** `PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`, строки `436–472` — ### 4.2. Четыре монетизационных контура (Win-Win для клиники и `0px` рекламы у врача!)

### 4.2. Четыре монетизационных контура (Win-Win для клиники и `0px` рекламы у врача!)

#### Контур 1: Встроенный Эквайринг & СБП (`DENTE Pay` — Агентское подключение за 5 минут)
- **Боль клиники:** напрямую маленькой клинике на 2 кресла банки дают эквайринг `1.9–2.3%`, подключение СБП тянется `2–3` недели с бумагами и настройкой API-ключей программистом, а сверка безнала с Z-отчётом идёт вручную.
- **Продукт DENTE:** прямо в Настройках → Оплата и Касса владелец жмёт **«Подключить СБП (0.4%) и эквайринг»**:
  - Автозаполнение заявки по ИНН из DaData (`POST /api/fintech/onboarding/start`) → единая анкета уходит по партнёрскому API в выбранный банк (**Т-Банк / Сбер / ЮKassa / Точка / Альфа-Банк**).
  - Благодаря льготному медицинскому коду **MCC `8021` (Стоматологические услуги)** ставка СБП составляет **`0.4%`** (лимит НСПК `1 500 ₽` за транзакцию!), а партнёрский тариф интернет/торгового эквайринга через DENTE на `0.2–0.4%` ниже розничного.
  - После одобрения банком (1–2 дня) ключи автоматически прописываются в `ClinicSecretVaultService` (`KeyRing`) и настраиваются вебхуки (`sbpQrService.ts` + автосверка `acquiring_shift_reconciliations` из `0323`).
- **Монетизация DENTE:** агентское вознаграждение банка **`0.05–0.15%`** от оборота (в среднем **`0.08%`** blended по СБП + онлайн-оплатам + терминалам, выплачивается банком напрямую DENTE — клиника не платит никакой наценки!).
  - *Расчёт на 1 подключённую клинику:* при обороте безнала/СБП `2.2 млн ₽/мес` × `0.08%` = **`1 760 ₽/мес`** пассивного повторяющегося дохода (при пенетрации `45%` базы на `5 000` клиник → **`~4.0 млн ₽/мес`**).

#### Контур 2: Встроенный Брокер Рассрочек и POS-кредитования (`1 анкета → 5 банков РФ + BNPL`)
- **Боль клиники:** план лечения на имплантацию/ортодонтию/виниры стоит `80 000–450 000 ₽`. До `40%` пациентов уходят «подумать» из-за отсутствия всей суммы сразу. При работе с 1 банком одобрение всего `35–45%`, а администратор тратит `25` минут на ручной ввод анкеты в чужой веб-портал.
- **Продукт DENTE:** прямо из 3-уровневого плана лечения (или публичной ссылки сметы на телефоне пациента) администратор или сам пациент нажимает **«Оформить рассрочку / поэтапную оплату»**:
  - `1` предзаполненная анкета (ФИО и телефон уже в карте пациента — с отдельным согласием на передачу в банки по `152-ФЗ`!) веером уходит через единый брокерский шлюз (прямые API банков + агрегатор уровня «Всегда.Да» / «Ресурс Развития» / Т-Банк / Сбер «Покупай со Сбером» / МТС / ОТП + **BNPL «Яндекс Сплит / Подели / Долями»** для чеков `15 000–100 000 ₽`).
  - За `90` секунд пациент видит лучшее одобренное предложение → подписание по SMS → деньги поступают на расчётный счёт клиники на следующий рабочий день, а в DENTE автоматически закрывается счёт, фиксируется `installment_contract` и корректно отражается справка на налоговый вычет (`tax_deduction_submissions` `0331` — кредит vs рассрочка!).
  - **Критический протокол возврата по банковскому кредиту/рассрочке (`ст. 32 ЗоЗПП` + `ЦБ № 5348-У` + `ст. 126.3 НК РФ`):** при отказе пациента от части плана, оплаченного POS-кредитом/BNPL, система **АППАРАТНО ЗАПРЕЩАЕТ** выдавать возврат наличными из ящика `"main"`! Возврат проводится строго безналичным зачислением на ссудный счёт банка-кредитора (`credit_bank_settlement`) через брокерский/банковский шлюз с пробитием чека `Возврат прихода` и **мгновенным триггером корректирующей справки ФНС `КНД 1151156 (НомКорр = N+1)` за год исходного кредита** (`RF_MEDLEGAL §5.4`).
  - **Результат для клиники:** одобрение растёт с `40%` до **`72–80%`**, конверсия дорогих планов лечения растёт на **`+25–40%`**.
- **Монетизация DENTE:** брокерское вознаграждение от банков/BNPL-партнёров **`1.0–2.5%`** (в среднем **`1.5%`** net после агрегатора) от суммы выданных рассрочек.
  - *Расчёт на 1 подключённую клинику:* `2.5` выданных рассрочки/мес × средний чек `110 000 ₽` = `275 000 ₽` × `1.5%` = **`4 125 ₽/мес`** (при пенетрации `30%` базы на `5 000` клиник → **`~6.2 млн ₽/мес`**!).

#### Контур 3: Прозрачный Шлюз Телекоммуникаций (`DENTE Comms`: SMS / WABA / Облачная АТС)
- **Боль клиники:** чтобы настроить SMS, WhatsApp Business (WABA) и АТС, клинике нужно заключить 3 отдельных договора, следить за 3 балансами, разбираться в регистрации имён отправителей и переплачивать розничным агрегаторам (`4.5–6.5 ₽` за SMS).
- **Продукт DENTE:** единый лицевой счёт связи в кабинете клиники (автопополнение по счёту ООО/ИП или СБП):
  - **Push (`0 ₽`)** и **Telegram/MAX (`0 ₽`)** всегда идут приоритетом `#0/#1` (мы не наживаемся на спаме!).
  - **Мягкий аварийный овердрафт на `P0` ПЭП-коды (`-500 ₽` Emergency Buffer):** если баланс `clinic_comms_wallet_ledger` на стойке внезапно обнулился в пятницу вечером, подписание ИДС/ПЭП-SMS и подтверждения визита **не блокируются (`8e`)** — шлюз пропускает `P0` SMS в долг до `-500 ₽` (погашается при следующем пополнении, `P3` маркетинг при нуле приостанавливается). На резервных SMS, верификации ПЭП-кодов, официальных шаблонах WABA и минутах/записях Облачной АТС (МТТ / Телфин / Novofon / Mango партнёрский транк) DENTE покупает трафик оптом на `5 000` клиник со скидкой `35–45%` (или как агентское вознаграждение без двойного налога на транзит) и продаёт клинике **на `10–15%` дешевле её розницы**, оставляя чистую маржу **`~25–30%`**.
  - *Расчёт:* средний оборот платной связи `3 000 ₽/мес` на клинику × `25%` маржи = **`750 ₽/мес`** (при пенетрации `70%` базы на `5 000` клиник → **`~2.6 млн ₽/мес`**).

#### Контур 4: B2B-Маркетплейс Расходников (стык с `O2` Smart Reorder `0337` — строго `0px` баннеров у врача!)
- **Строгое продуктовое табу:** врачу у кресла, в расписании и в ЭМК **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** показывать любые баннеры, скидки, всплывашки и навязывание поставщиков (`0px` рекламы!).
- **Как работает честно:** в модуле `O2` (`supplier_pricebook_quotes`, `DDL 0337`) старшая медсестра / закупщик / владелец видит сформированную корзину дефицита расходников (композиты, перчатки, анестетики, импланты, слепочные массы) на основе реального списания по техкартам.
- Рядом с ручной выгрузкой PDF-заказа есть вкладка **«Сравнить цены поставщиков и заказать»**: подключённые оптовые дистрибьюторы РФ (Стоматорг, Дентал-Экспо/ГринДент, СтомМаркет, региональные дилеры) отдают живые прайсы по API/CommerceML. Закупщик выбирает лучшую цену и срок доставки в 1 заказ; накладная при доставке автоматически влетает в оприходование склада + серии МДЛП (`0319`)!
- **Монетизация DENTE:** ретро-бонус / партнёрский кэшбэк от дистрибьюторов **`1.5–2.5%`** (в среднем `1.8%` net) с оборота закупок через шлюз (без наценки на прайс дистрибьютора!). Заказ поддерживает частичную поставку (`partially_received` + перенос дозаказа по УПД) без ложных отрицательных остатков.
  - *Расчёт:* средняя клиника закупает расходников на `180 000 ₽/мес`; если `50%` корзины (`90 000 ₽`) идёт через быстрый заказ поставщикам × `1.8%` = **`1 620 ₽/мес`** (при пенетрации `35%` базы на `5 000` клиник → **`~2.8 млн ₽/мес`**).

---


---


<!-- ARCHIVED_FROM: PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md:473-519 (2026-12-29, HEAD=b1327ea76c) -->
> **Архивный фрагмент (2026-12-29):** `PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`, строки `473–519` — ### 4.3. Полная финансовая модель P&L компании DENTE (`100 → 1 000 → 5 000` клиник)

### 4.3. Полная финансовая модель P&L компании DENTE (`100 → 1 000 → 5 000` клиник)

> **Допущения модели (консервативный базовый сценарий РФ, цены 2026–2027 гг., все суммы в рублях/мес):**
> - **Микс клиник:** `55%` локальный Electron `.exe` + `45%` облако РФ (включая гибридные сети); на `5 000` клиник это **`2 250` облачных клиник** → **`8` Standard Cells + `2` Dedicated Enterprise Cells + `Control Plane` + `2` региона `Cloud Relay`**.
> - **SaaS ARPU:** `5 500 ₽/мес` на 100 клиниках → `5 800 ₽/мес` на 1 000 (рост доли сетей и add-on квот ИИ) → `6 200 ₽/мес` на 5 000 (Enterprise Dedicated Cells + сетевой HQ).
> - **Fintech & Ecosystem пенетрация (консервативная, растёт по мере зрелости интеграций):**
>   - `100` клиник: пилот (только `DENTE Comms` + ранний СБП у `20%` → доп. ARPU `+650 ₽/кл`);
>   - `1 000` клиник: рабочие СБП (`35%`), Рассрочки (`20%`), Comms (`60%`), B2B-закупки (`15%`) → доп. ARPU **`+2 140 ₽/кл`**;
>   - `5 000` клиник: зрелая экосистема — СБП/Эквайринг (`45%`), Рассрочки (`30%`), Comms (`70%`), B2B-закупки (`35%`) → доп. ARPU **`+3 125 ₽/кл`** (а в оптимистичном сценарии `60%/40%/80%/50%` → `+4 600 ₽/кл`, удвоение ARPU!).
> - **Налоговый режим:** Аккредитованная ИТ-компания РФ (УСН «Доходы» `6%` на старте / ОСНО с ИТ-льготой: `5%` налог на прибыль + `7.6%` льготные страховые взносы на ФОТ; НДС `0%` на ПО из Единого реестра российского ПО!).

| Статья P&L компании DENTE (в месяц) | **`100` клиник** (Ранний рост) | **`1 000` клиник** (Лидер ниши) | **`5 000` клиник** (Доминирование РФ) | Комментарий и рычаги масштабирования |
|---|---:|---:|---:|---|
| **1. ВЫРУЧКА (MRR)** | | | | |
| 1.1. Базовая SaaS/Hybrid подписка (`MRR`) | `550 000 ₽` | `5 800 000 ₽` | `31 000 000 ₽` | ARPU `5 500 → 5 800 → 6 200 ₽` (дешевле конкурентов!) |
| 1.2. Эквайринг & СБП Revshare (`0.08%` blended) | `35 000 ₽` | `616 000 ₽` | `3 960 000 ₽` | Пенетрация `20% → 35% → 45%` |
| 1.3. Брокер рассрочек и BNPL (`1.5%` net) | `0 ₽` | `825 000 ₽` | `6 187 500 ₽` | Пенетрация `0% → 20% → 30%` (главный драйвер ARPU!) |
| 1.4. Шлюз связи `DENTE Comms` (net маржа `25%`) | `30 000 ₽` | `450 000 ₽` | `2 625 000 ₽` | Пенетрация `40% → 60% → 70%` (Push/TG = 0 ₽) |
| 1.5. B2B-маркетплейс расходников (`1.8%` net) | `0 ₽` | `243 000 ₽` | `2 835 000 ₽` | Пенетрация `0% → 15% → 35%`, `0px` рекламы у врача |
| **ИТОГО ВЫРУЧКА (Total MRR)** | **`615 000 ₽`** | **`7 934 000 ₽`** | **`46 607 500 ₽`** | **Годовой ARR на 5 000 кл.: `559.3 млн ₽/год`!** |
| *Эффективный Blended ARPU / клинику* | *`6 150 ₽`* | *`7 934 ₽`* | *`9 322 ₽`* | *`+50%..+70%` к подписке в базовом, до `2×` в оптим.* |
| **2. ПРЯМЫЕ ПЕРЕМЕННЫЕ РАСХОДЫ (COGS)** | | | | |
| 2.1. Облачная инфра РФ (Cells, CP, Relay, Status) | `24 000 ₽` | `185 000 ₽` | `1 150 000 ₽` | `10` Cells × `~95К ₽` + Control Plane + 2 Relay + Standby |
| 2.2. S3 Selectel/YC (`hot + cold WORM`, Lifecycle 365д) | `4 500 ₽` | `42 000 ₽` | `230 000 ₽` | Холодный архив КЛКТ режет стоимость в `3×` |
| 2.3. ИИ-токены + Голос + Academy (`Margin Shield`) | `22 000 ₽` | `215 000 ₽` | `980 000 ₽` | `Tier-0` 0-tok + `Lite` Academy `< 3 ₽` + квота/BYOK |
| 2.4. Платёжные комиссии SaaS-биллинга & ЭДО | `9 500 ₽` | `92 000 ₽` | `440 000 ₽` | Безнал ООО/ИП (`0%`) + СБП (`0.4–0.7%`) |
| 2.5. Партнёрский Revshare (`20%` на `~35–40%` SaaS) | `44 000 ₽` | `435 000 ₽` | `2 170 000 ₽` | Дилеры КЛКТ, ЦТО ККТ, сисадмины, ЗТЛ (0 фикс-отдела продаж) |
| **ИТОГО COGS** | **`104 000 ₽`** | **`969 000 ₽`** | **`4 970 000 ₽`** | |
| **ВАЛОВАЯ ПРИБЫЛЬ (Gross Profit / Margin %)** | **`511 000 ₽` (`83.1%`)** | **`6 965 000 ₽` (`87.8%`)** | **`41 637 500 ₽` (`89.3%`)** | **SOTA SaaS+Fintech маржинальность (`> 85%`)!** |
| **3. ОПЕРАЦИОННЫЕ РАСХОДЫ (OPEX)** | | | | |
| 3.1. Zero-Touch Support (`0 → 2 → 6` инж., с взносами) | `0 ₽` (основатель) | `380 000 ₽` | `1 350 000 ₽` | `80%` гасится Уровнем 0 Self-Heal + AI Triage! |
| 3.2. SRE / DevOps / Security (`0 → 2 → 5` инж.) | `0 ₽` | `650 000 ₽` | `1 950 000 ₽` | Дежурства 24/7, Cell-автоматизация, Chaos, 152-ФЗ |
| 3.3. R&D Продукт / Разработка (`1 → 5 → 14` чел.) | `0 ₽` (основатель) | `1 600 000 ₽` | `5 200 000 ₽` | Высокая продуктивность с ИИ-конвейером |
| 3.4. Маркетинг, Контент, GTM, Юристы/Бухгалтерия | `45 000 ₽` | `550 000 ₽` | `2 800 000 ₽` | Вкл. аудит 152-ФЗ УЗ-2, КЭП, ФСТЭК/РКН, комплаенс ЦБ |
| **ИТОГО OPEX** | **`45 000 ₽`** | **`3 180 000 ₽`** | **`11 300 000 ₽`** | |
| **4. EBITDA (до налогов)** | **`466 000 ₽`** | **`3 785 000 ₽`** | **`30 337 500 ₽`** | **Годовая EBITDA на `5 000` кл.: `~364 млн ₽/год`!** |
| **Маржа EBITDA (%)** | **`75.8%`** | **`47.7%`** | **`65.1%`** | *Эффект масштаба Cell + Zero-Touch SRE + Fintech!* |
| **5. Налоги (УСН 6% / ИТ-льгота прибыль `5%`)** | `36 900 ₽` | `265 000 ₽` | `1 850 000 ₽` | *НДС `0%` для ПО из Единого реестра ПО РФ + НДС только с агентских услуг* |
| **ЧИСТАЯ ПРИБЫЛЬ (Net Income / мес)** | **`429 100 ₽`** | **`3 520 000 ₽`** | **`28 487 500 ₽`** | **Самофинансируемый рост без единого раунда VC!** |

#### Анализ чувствительности (Stress-Test P&L на `5 000` клиник):
1. **Сценарий «Финтех приносит в 2 раза меньше плана» (`-7.8 млн ₽/мес`):** EBITDA всё равно остаётся **`22.5 млн ₽/мес` (`58%`)** — бизнес не зависит критически от одного банка-партнёра.
2. **Сценарий «Облако выросло до `75%` клиник вместо `45%`» (`+6` Cells = `+600 тыс. ₽/мес`):** влияние на маржу EBITDA составляет всего **`-1.3%`** благодаря эффективной плотности `300` клиник/Cell.
3. **Сценарий «Подорожание ИИ-токенов в `2×`»:** `Margin Shield` (жёсткая квота + `Tier-0` 0-token + BYOK-перелив) ограничивает удар потолком `+0.98 млн ₽/мес` (`-2.1%` EBITDA).

---


---


<!-- ARCHIVED_FROM: PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md:551-573 (2026-12-29, HEAD=b1327ea76c) -->
> **Архивный фрагмент (2026-12-29):** `PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`, строки `551–573` — ### 5.4. Юридические и регуляторные требования РФ (`ЦБ РФ`, `115-ФЗ`, `161-ФЗ`, `152-ФЗ`, `54-ФЗ`, Налоговая ИТ-льгота)

### 5.4. Юридические и регуляторные требования РФ (`ЦБ РФ`, `115-ФЗ`, `161-ФЗ`, `152-ФЗ`, `54-ФЗ`, Налоговая ИТ-льгота)

Выход в Embedded Fintech без жёсткого юридического каркаса грозит блокировкой расчётных счетов и штрафами ЦБ/РКН. Ниже — **6 неубиваемых регуляторных границ**:

1. **Запрет на владение/транзит чужих денег (`161-ФЗ` «О национальной платёжной системе»):**
   - DENTE **НИКОГДА** не принимает оплаты пациентов на свой расчётный счёт и не распределяет их клиникам (иначе требуется лицензия кредитной организации / платёжного агрегатора под надзором ЦБ РФ + спецсчета `40821`).
   - Вся схема строится строго как **технологическое и агентское партнёрство (информационно-технологическое взаимодействие)**: договор эквайринга/СБП/POS-кредитования заключается **напрямую между Банком и Клиникой**, деньги пациента идут напрямую `Пациент → Банк/НСПК → Расчётный счёт Клиники`. DENTE получает ежемесячное агентское вознаграждение от Банка по закрывающему акту.
2. **Антиотмывочный контур (`115-ФЗ`):**
   - Обязанность полной идентификации клиники (бенефициары, лицензия на меддеятельность) и пациента (паспорт, скоринг при рассрочке) на `100%` лежит на Банке-партнёре. DENTE выступает только техническим окном передачи предварительно заполненной заявки по защищённому API.
3. **Медицинская тайна и ПДн (`323-ФЗ` + `152-ФЗ`) при брокере рассрочек:**
   - В банки и BNPL-сервисы **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** передавать диагнозы, МКБ-10, зубную формулу, снимки КЛКТ и детальный перечень процедур! В заявке уходит строго: ФИО, телефон, паспортные данные (введённые/подтверждённые пациентом), общая сумма сметы и обезличенное назначение **«Медицинские (стоматологические) услуги»**.
   - Перед отправкой анкеты в 5 банков фиксируется отдельное адресное согласие пациента (`pdn_bank_consent_signed_at`, подписанное ПЭП по `63-ФЗ`) с точным перечнем банков-получателей.
4. **Фискализация `54-ФЗ` и Налоговый вычет (`ст. 219 НК РФ`):**
   - При оплате по СБП / интернет-эквайрингу / POS-кредиту фискальный чек бьётся на ККТ самой клиники (встроенная `PaymentFiscalSaga` `0333`) с корректным признаком способа расчёта (`передача в кредит` / `оплата кредита` / `полный расчёт`).
   - При оформлении справки на вычет `КНД 1151156` (`0331`) банковский POS-кредит/рассрочка отражается корректно по дате фактической оплаты лечения банком за пациента (без двойного учёта!).
5. **Сохранение ИТ-аккредитации и льготы `0%` НДС / `5%` налог на прибыль (`ст. 284 НК РФ`):**
   - **Критическая ловушка роста:** для сохранения государственной ИТ-аккредитации Минцифры РФ и налоговых льгот (`7.6%` взносы, `5%` налог на прибыль) доля профильной ИТ-выручки (лицензии на ПО из Единого реестра российского ПО) обязана составлять **не менее `70%` от общей выручки юрлица**.
   - Пока Embedded Fintech даёт `< 25%` выручки (до `~1 000` клиник), агентские договоры могут жить в рамках основного ООО при строгом раздельном учёте НДС. Как только Fintech + Comms + B2B приближается к **`25%` общей выручки**, эти 4 потока выносятся в отдельное дочернее агентское юрлицо (**ООО «Денте Финтех»** / **ООО «Денте Партнёр»**), чтобы основное **ООО «Денте Софт»** гарантированно держало **`> 95%` профильной ИТ-выручки** и никогда не потеряло льготу!
6. **Антимонопольный и антирекламный фильтр (`38-ФЗ` «О рекламе» + мандат `8e/8zg`):**
   - Клиника всегда имеет **100% свободу выбора**: она может подключить любой собственный банк/СБП/SMS/поставщика расходников по своим ключам без штрафов и ограничений функциональности CRM. Встроенные партнёры побеждают исключительно лучшей ценой (`0.4%` СБП, `-15%` SMS) и подключением за `5` минут.

---


---
