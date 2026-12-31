# 🛡️ DENTE CRM — Чертёж Разминирования Глубинных Системных Мин и Zero-PHI Control Plane (`MINE-40A/B`, `MINE-41`, `MINE-43`, Карточки `H-53..H-58`)

> **Срез синхронизации `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44`):** поверх `0364 APPLIED` (`0364_sync_tombstone_seq_trigger_and_hot_fks.sql`) зафиксирован **`Audit15 MIG-01`** (MVCC `BIGSERIAL seq_id` gap + `COALESCE` вместо `GREATEST` → `DDL 0365+`), **`Audit21`** (`cloud-relay /health?clinicId=` oracle без rate-limit & `GET /api/control-plane/{checkout,partner}`), **`Audit23`** (`control-plane` `DISTINCT tenant_id` kill-switch `[ПРОВЕРЕНО: ЧИСТО]`, `control-plane/drizzle/0003_*` kill-switch audit), и **`Audit14`** (`allowClinicTokenWithoutStaff: true` = `316` х. / `221` ф., `46` `false`/`40` ф., `6` defs; `B420` `e44641004f` закрыл топ-5, `B448` закрывает Auth/RBAC Wave 2). `B436` (`7459eb43dd`) + `B437` (`60bf0c3d8e`) + `B438` (`26302e1b09`) в `origin/main`.
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6b78c07c4b`):* актуальная вершина DDL — **`0364 APPLIED`** (`0364_sync_tombstone_seq_trigger_and_hot_fks.sql`, следующий свободный слот **`0365`**; ранее `2026-12-27` было `0359`). **`apps/control-plane/` существует в репозитории** (`23` git-tracked файла / `24` файла без `node_modules`/`dist`, включая `drizzle/0001_control_plane_baseline.sql` и `0002_fleet_releases.sql`, PG-пул `controlPlanePool.ts`, `licenseTokenV2.ts`, `releaseManager.ts`, `saasBillingStore.ts`, `trustedProxyIp.ts` и `4` теста). *Исторический срез `2026-12-27 (HEAD = 7357a2bceb)` сохранён ниже:* `H-53` (`243→0` `bigint mode:"number"`), `H-54` (`DDL 0346`, `189` FK `RESTRICT`), `H-58` (`scripts/` **`205/205`**, `Guard-Hardener V18` `7357a2bceb`, `7/7` мутантов), `11 ssrfSafe*Fetch -> 1 SSOT` (`306a92a9b3`), `Ferma/OrangeData` `-249L` (`866ea8bee8`), `4` HTTP-семейства клонов `-552L` (`909972f5da`), `memberRoutes` 17-польный `offboarding` + `StaffOffboardingSummaryBanner` (`34cd795c56`, `ACCEPT 9.6/10`), `ratchet-4` + `StandaloneClinicalBundlesHost` (`22a31ff50d`). Открытые хвосты: подключение деплой-пайплайна `apps/control-plane/` (см. `ROT-024`), `H-56` (`offloadResearchTask`), `H-52` (S3 `docs/proofs/`).
> **Дата составления:** `2026-12-14` (`main`, вершина DDL на диске = `0345_sync_outbox_tombstones_and_backfill.sql`)
> **Автор:** `Neon-DeepMines-MINE37-38-42-QueuesSpeechPrivacyAndPool` (Red-Team Сапёр-Архитектор, T.A.R.S. `100/80`)
> **Статус предшествующих мин (`MINE-37`, `MINE-38`, `MINE-42`):** Разминированы в коде и закрыты 6Г-тестами под `DENTE_STRICT_TENANT_DB_TRAP=1` (см. [`mine37QueuesAndDaemonRace6G.test.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/tests/mines/mine37QueuesAndDaemonRace6G.test.ts), [`mine38SpeechPrivacyAndQuota6G.test.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/tests/mines/mine38SpeechPrivacyAndQuota6G.test.ts), [`mine42PoolRoutesNPlus1AndTar6G.test.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/tests/mines/mine42PoolRoutesNPlus1AndTar6G.test.ts)).
> **Назначение документа:** Исчерпывающий, самодостаточный Zero-Guessing чертёж для Гидрогенов (`H-53..H-58`) по обезвреживанию оставшихся системных мин **`MINE-40A`**, **`MINE-40B`**, **`MINE-41`** и **`MINE-43`**, выявленных в [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md#L596-L606) и [`05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md#L15-L272).
> **Правило DDL-очереди:** Любая новая тенантная миграция строго занимает следующий свободный номер **выше `0345`** (`0346+`), а таблицы `dente_control_plane` **НИКОГДА** не кладутся в `apps/api/drizzle/`.

---

## Оглавление и Матрица Карточек `H-53 .. H-58`

| Карточка | Мина | Severity | Суть задачи | DDL / Слой |
|---|---|---|---|---|
| **`H-53`** | `MINE-40A` (Часть 1) | 🟠 HIGH | Перевод `243` вхождений `bigint(..., { mode: "number" })` в `37` файлах `apps/api/src/db/schema/**` на безопасный `mode: "bigint"` + `safeJson`/сериализация в DTO без потери точности (`UZS`, сетевые агрегаты, ID) | Shared + Schema (`0` DDL) |
| **`H-54`** | `MINE-40A` (Часть 2) | 🔴 CRIT | Аудит и санация `237` вхождений `onDelete: "cascade"` (`40+` файлов схем): жёсткое разделение `CASCADE` (эфемерные кэши/токены/индексы) vs **`RESTRICT`** (финансы, ДМС, ЭМК, аудит, банки) + миграция **`0346`** | `DDL 0346` + `db/schema` |
| **`H-55`** | `MINE-40B` | 🔴 CRIT | Реальный Zero-PHI **`apps/control-plane/`** поверх PG18 `dente_control_plane` (взамен RAM-заглушки `BoundedTtlMap` + `payouts[]` в `apps/cloud-relay`), Ed25519 `LicenseTokenV2`, DPA `152-ФЗ ч. 3 ст. 6`, `X-Forwarded-For` trust-proxy rate-limit и устранение `NODE_ENV === "test"` | `apps/control-plane/` + `apps/cloud-relay/` |
| **`H-56`** | `MINE-41` (Часть 1) | 🟠 HIGH | Перевод декоративного `offloadResearchTask` (`apps/api/src/ai/c1c4/offloadAndMarginShield.ts:55-108`) на реальный вызов `agentRouterClient` / `ModelManifestV2` (`lite_model`) с честным fallback `offline_extractive_summary` только при обрыве/отсутствии ключа | `apps/api/src/ai/c1c4/` |
| **`H-57`** | `MINE-41` (Часть 2) | 🟠 HIGH | **🟡 PARTIAL (L1 Этап А DONE `14.12`):** `check:route-callers` обновлён (`58` закрытых снесено, `classifySurface` отделил `91` внешнюю поверхность `681→643`, удалён `POST /api/anesthesia/calculate-safety` `8y`). Осталось: UI-провода (`agent/*`, `ai/models/*`, `acquiring/*`) и 2FP-слияние дублей | `scripts/check-route-callers.mjs` + `api` + `web` |
| **`H-58`** | `MINE-43` | 🟡 MED | **🟡 PARTIAL (L1 Backend + `scripts/` DONE `14.12`):** закрыты все **`8` `silent-catch`** в `acquiring/*` & `cloudKktRoutes.ts`, добавлен `verifySignature` в `rfVpbxRoutes.ts:293` (`audit:dice = 200/200`), снесено **`1 620+`** одноразовых скриптов (`scripts/` `1 954→~337` + `check:scripts-budget`), создан [`upload-proofs-s3.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/upload-proofs-s3.mjs) + `PROOFS_MANIFEST.json` (`1 822.98 МБ`). Осталось: `.gitignore`/`S3` перенос `docs/proofs/` + `docs/screenshots/` и финал `scripts/` до `<=75` | `acquiring` + `fiscal` + `telephony` + Repo Infra |

---

## Раздел 1. `MINE-40A` — Полная Санация `243` `bigint({ mode: "number" })` и `237` `onDelete: "cascade"` (`H-53`, `H-54`)

### 1.1. Карта `243` вхождений `bigint(..., { mode: "number" })` в `apps/api/src/db/schema/**` (`H-53`)

**Почему это мина:**
- В инфляционных валютах СНГ/Азии (`UZS`, `VND`, `IDR` — где чек клиники за полную реабилитацию `100 000 000 UZS` в `tiyin` = `10 000 000 000`, а 5-летний оборот сети из 100 клиник легко уходит за `2^53 - 1 = 9 007 199 254 740 991`), а также на 3-значных валютах (`KWD/BHD/OMR/JOD` ×1000 `fils`) и при `tx_seq` / `cursor_seq` `bigint` идентификаторах **`mode: "number"` молча теряет младшие разряды**.
- Кроме того, в [`packages/shared/src/money.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/money.ts) и новых схемах `v3b6WarehouseArmorFraud.ts` (`20` вхождений), `finance.ts` (`27`), `supplyEdo.ts` (`17`), `treatmentPlanItemsTable.ts` (`16`) смешаны `mode: "number"` и `mode: "bigint"`.

**Точный инвентарь всех `37` файлов схем (`243` вхождения, подтверждено AST/regex поиском):**

| Батч | Файлы (`apps/api/src/db/schema/...`) | Кол-во | Целевой тип & Правило миграции |
|---|---|---|---|
| **Батч A (Деньги / Леджер / Возвраты — P0)** | `finance.ts` (`27`), `billingModules/billingInvoicesSchema.ts` (`6`), `billingModules/billingPaymentsAndFiscalSchema.ts` (`6`), `clinical/treatmentPlans/treatmentPlanItemsTable.ts` (`16`), `clinical/treatmentPlans/treatmentPlansTable.ts` (`5`), `dmsClaimsRegistry.ts` (`12`), `v3F1F2FiscalAndFleet.ts` (`21`) | **93** | Строго `mode: "bigint"` для всех `*Kopecks`, `amountMinor`, `balanceKopecks`, `clearingAmount`. На JSON-выходе Fastify использовать `serializeKopecksField()` (строка или безопасный `number` только после `Number.isSafeInteger` при UI-контракте `Rub/Kop` без потерь). |
| **Батч B (ЗТЛ / Склад / ЭДО / Юнит-экономика — P1)** | `supplyEdo.ts` (`17`), `v3b6WarehouseArmorFraud.ts` (`20`), `labExchange.ts` (`5`), `inventory/inventoryItemsTable.ts` (`2`), `inventory/inventorySupplierInvoicesTable.ts` (`4`), `inventory/inventoryTransactionsTable.ts` (`2`) | **50** | Строго `mode: "bigint"` для всех денежных полей и `unitMarginKopecks` / `cogsKopecks` / `purchasePriceKopecks`. Проверить `unitEconomicsMaterializer.ts` и `v3b6/dailyFactsWarehouseService.ts` на `BigInt` арифметику. |
| **Батч C (Медлегал / Пациенты / Лояльность / Сеть — P1)** | `medlegalL2L3.ts` (`16`), `medlegalL4L6.ts` (`4`), `r4r5LoyaltyAndCalls.ts` (`12`), `patientsSchema/loyaltyModules/familyGroupsTable.ts` (`2`), `patientsSchema/loyaltyModules/referralsAndCertificatesTable.ts` (`5`), `patientsSchema/patientPassportAndLegal.ts` (`1`), `network.ts` (`4`), `v3b4AggregatorsAndCis.ts` (`6`), `v3b5FleetAndOpenPlatform.ts` (`1`), `g1M7WhiteLabelAndMigration.ts` (`7`), `licensing.ts` (`1`) | **59** | Все налоговые вычеты КНД `1151156`, лимиты сертификатов, бонусные баллы, роялти франшизы и прайс-ограничения → `mode: "bigint"`. |
| **Батч D (Клиника / Коммуникации / Инфра — P2)** | `implantsAndOrtho.ts` (`11`), `clinical/clinicalRulesModules/clinicalStopFactorsTables.ts` (`10`), `clinical/clinicalRulesModules/clinicalProtocolsTables.ts` (`3`), `clinical/documents/egiszSyncSchema.ts` (`1`), `clinical/documents/generatedDocumentsTable.ts` (`2`), `v3AestheticOrthoPerio.ts` (`3`), `v3DigitalDentistry3d.ts` (`2`), `imaging.ts` (`3`), `hardware.ts` (`2`), `aiOps.ts` (`1`), `communications/channelsSchema.ts` (`1`), `communications/messagesSchema.ts` (`1`), `sync.ts` (`1`) | **41** | Денежные (`milestoneFeeKopecks`, `costKopecks`) и монотонные счётчики (`seqId`, `sizeBytes`) → `mode: "bigint"`; мелкие `durationMs` / `count` до `2^31` разрешено перевести на `integer` (вместо ложного `bigint mode:"number"`), где реально хватает `INT4`. |

**Протокол безопасного выполнения `H-53`:**
1. Переводить по **1 батчу за раз** (начиная с Батча A).
2. После правки схемы в батче немедленно прогонять `npm run typecheck -w @dental/api`, чтобы компилятор TypeScript подсветил **каждый** вызов, ожидающий `number` вместо `bigint`.
3. На границах JSON-ответов (Fastify `reply.send`) **НИКОГДА** не отдавать голый `bigint` (иначе `TypeError: Do not know how to serialize a BigInt`) — использовать централизованный хелпер `kopecksToApiContract()` / `BigInt` → `string` или проверенный `safeIntegerFromBigInt()` (строго с `Number.isSafeInteger`).
4. Обязательный 6Г-тест: проверка записи/чтения суммы `> Number.MAX_SAFE_INTEGER` (например `9_500_000_000_000_000n` в UZS) через Drizzle + PG18 с нулевой потерей точности.

---

### 1.2. Аудит `237` вхождений `onDelete: "cascade"` (`H-54`, `DDL 0346`)

**Главный архитектурный принцип (`54-ФЗ` 5 лет, `323-ФЗ` 25 лет, `152-ФЗ`):**
- `0341_restrict_fk_finance_clinical.sql` сняла 38 каскадов, но в схеме осталось **`237` `onDelete: "cascade"`** в `40+` файлах!
- Ошибочное удаление организации, пациента, визита, банка или счёта каскадно стирает первичные бухгалтерские, фискальные и медицинские документы.

**Таблица классификации оставшихся `onDelete: "cascade"` по критерию «Эфемерный кэш vs Юридический/Финансовый/Клинический След»:**

| Категория | Файлы схем (`apps/api/src/db/schema/...`) | Вердикт | Конкретное действие (`DDL 0346`) |
|---|---|---|---|
| **🔴 СМЕРТЕЛЬНО (`RESTRICT` ОБЯЗАТЕЛЕН)** — Финансы, банки, ДМС, планы лечения, складские акты, КЛКТ, ЭМК, аудит | `bankStatementsTables.ts` (3), `dmsClaimsRegistry.ts` (3), `clinical/treatmentPlans/treatmentPlansTable.ts` (1), `clinical/treatmentPlans/treatmentPlanItemsTable.ts` (1), `clinical/clinicalRulesModules/clinicalProtocolsTables.ts` (4), `clinical/clinicalRulesModules/clinicalStopFactorsTables.ts` (1), `medlegalL2L3.ts` (19 — отделить подписанные согласия/ИДС/1151156!), `medlegalL4L6.ts` (8 — отделить акты/журналы!), `supplyEdo.ts` (9 — ЭДО УПД/юнит-маржа!), `v3AestheticOrthoPerio.ts` (активации, чек-ины, ВНЧС), `v3DigitalDentistry3d.ts` (3D-хирургические шаблоны), `implantsAndOrtho.ts` (8 — паспорта имплантов/UDI!), `inventory/inventoryTransactionsTable.ts` (1), `labExchange.ts` (6 — наряды ЗТЛ и расчёты), `imaging.ts` (4 — снимки/КЛКТ), `periodontogram.ts` (3), `treatmentConsumables.ts` (3) | **Заменить на `onDelete: "restrict"`** | Выпустить `0346_restrict_remaining_clinical_finance_fk.sql`: для каждого FK сделать `ALTER TABLE ... DROP CONSTRAINT ...; ADD CONSTRAINT ... FOREIGN KEY (...) REFERENCES ... ON DELETE RESTRICT;`. Добавить `archived_at` soft-archive там, где требуется сокрытие из UI. |
| **🟠 ПРОВЕРИТЬ ПО КОЛОНКАМ** — Смешанные таблицы (справочники vs события) | `network.ts` (12), `r2r3RevenueAutopilot.ts` (8), `r4r5LoyaltyAndCalls.ts` (9), `g1M7WhiteLabelAndMigration.ts` (11), `sec6Dlp.ts` (8), `v2v5ClinicalAiBrain.ts` (7), `c1c4AiConfigurator.ts` (7), `hardware.ts` (9), `licensing.ts` (1) | **Разделить построчно** | Финансовые/аудит/журнальные FK (`dl_events`, `audit`, `call_ai_analyses`, `migration_quarantine`, `loyalty_ledger`) → **`RESTRICT`**. Привязки эфемерных сессий/токенов/черновиков → оставить `CASCADE`. |
| **🟢 ДОПУСТИМО (`CASCADE` ОК)** — Эфемерные кэши, токены, сессии, временные буферы | `auth.ts` (`staff_sessions` → `users`), `idempotency.ts` (истекающие ключи идемпотентности), `doctorPreferences.ts` (UI-преференсы), `settingsV2.ts` (кроме политик `sec6`), `copilot.ts` (черновики чата, если не подписанный протокол), `rag.ts` (эмбеддинг-индексы), `sync.ts` (watermark курсоры устройств), `system.ts` (эфемерные background jobs), `communications/appointmentActionCodesTable.ts` (одноразовые токены действий) | **Оставить `CASCADE`** | Документировать в комментарии `// SAFE CASCADE: ephemeral token/cache`, чтобы будущий AST-гейт `check:schema-cascade-audit` отличал осознанный кэш от финансовой дыры. |

**Машинный гейт (`H-54`):**
- Добавить правило в `scripts/check-migration-drift.mjs` (или `check:backend-rot`): любой **новый** FK с `onDelete: "cascade"` на таблице с финансовым/клиническим/аудит-суффиксом (`invoice`, `payment`, `fiscal`, `ledger`, `visit`, `consent`, `signature`, `dms`, `edo`, `audit`, `checkin`, `implant`, `lab_order`, `imaging`) **без комментария `// SAFE CASCADE:`** валит CI с Exit 1!

---

## Раздел 2. `MINE-40B` — Реальный Zero-PHI `apps/control-plane/` Вместо RAM-Заглушки в `cloud-relay` (`H-55`)

### 2.1. Диагноз текущей дыры (подтверждено `[ФАЙЛ:СТРОКА]`)

1. **Актуализация (`2026-12-30`):** директория `apps/control-plane/` **уже создана** (`23` git-tracked / `24` non-`node_modules`/non-`dist` файла, миграции `0001_control_plane_baseline.sql` + `0002_fleet_releases.sql`, PG-репозиторий и тесты). Ниже сохраняется исходный диагноз `2026-12-14`, когда она отсутствовала; открытая часть — полная сборка/подключение `apps/control-plane/` в RF-прод `docker-compose` (`ROT-024`).
2. В [`apps/cloud-relay/src/saasBilling/saasBillingService.ts:180-189`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/saasBilling/saasBillingService.ts#L180-L189) все заказы (`orders`), партнёры (`partners`), акцепты DPA (`dpaAcceptances`), трейд-ин скидки (`tradeInCredits`), токены доступа и выплаты (`payouts: PartnerPayoutRecord[]`) хранятся **исключительно в RAM** (`BoundedTtlMap` + JS-массив). Любой рестарт процесса или деплой обнуляет все оплаченные заказы и начисления партнёров!
3. В [`apps/cloud-relay/src/saasBilling/saasBillingService.ts:21`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/saasBilling/saasBillingService.ts#L21) присутствует запрещённый храповиком `process.env.NODE_ENV === "test"` (`test-env-sniff`).
4. В [`apps/cloud-relay/src/controlPlane/controlPlaneSchema.ts:48,59,70`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/controlPlane/controlPlaneSchema.ts#L48-L70) в строковом DDL присутствуют `ON DELETE CASCADE` на `legal_dpa_acceptances`, `trade_in_credits` и `partner_payouts` (уничтожает юридический след DPA и финансовых выплат!), нет `DEFAULT uuidv7()` и нет `clinic_slug` / `android_package_id` / `fleet_nodes_global` таблиц.
5. В [`apps/cloud-relay/src/server.ts:776-781`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/server.ts#L776-L781) `isControlPlaneRateLimited` берёт `req.socket.remoteAddress` — за Caddy/Nginx **все клиники делят один бакет `127.0.0.1` (`30 req/min`)** и взаимно блокируют друг друга `429`!

### 2.2. Целевая архитектура `apps/control-plane/` + `dente_control_plane` (PG18, строго `0 PHI`)

**Жёсткое правило изоляции (`Zero-PHI`):**
- Отдельная БД `dente_control_plane` (отдельный `CONTROL_PLANE_DATABASE_URL`, **запрещено** хранить ФИО/телефоны/медкарты/снимки пациентов).
- В `legal_dpa_acceptances` и `website_checkout_orders` хранятся **только B2B-реквизиты юрлица/ИП клиники** (`tenant_id`, `clinic_name`, `inn`, `b2b_contact_email`, `b2b_contact_phone`, `dpa_version`, `legal_basis = '152-ФЗ ч. 3 ст. 6'`, `dpa_text_sha256`, `ip_hash`).

**Полная схема таблиц `apps/control-plane/drizzle/0001_control_plane_baseline.sql`:**

```sql
-- Strictly separate Zero-PHI database: dente_control_plane (PostgreSQL 18)
-- NEVER place inside apps/api/drizzle/!

CREATE TABLE IF NOT EXISTS "control_plane_tenants" (
  "tenant_id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "clinic_slug" text UNIQUE,
  "android_package_id" text UNIQUE,
  "deployment_mode" text NOT NULL CHECK ("deployment_mode" IN ('cloud_saas', 'desktop_relay', 'air_gapped')),
  "tunnel_public_key_ed25519" text,
  "relay_cell_id" text NOT NULL DEFAULT 'ru-msk-1',
  "apk_download_url" text,
  "apk_sha256" text,
  "cached_public_manifest_json" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "fleet_nodes_global" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "tenant_id" uuid NOT NULL REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
  "node_fingerprint" text NOT NULL,
  "app_version" text NOT NULL,
  "pg_version" text,
  "ram_tier" text CHECK ("ram_tier" IN ('potato', 'standard', 'pro')),
  "last_dr_drill_status" text,
  "last_heartbeat_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("tenant_id", "node_fingerprint")
);

CREATE TABLE IF NOT EXISTS "website_checkout_orders" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "tenant_id" uuid NOT NULL,
  "clinic_name" text NOT NULL,
  "inn" text NOT NULL,
  "contact_email" text NOT NULL,
  "contact_phone" text NOT NULL,
  "plan_code" text NOT NULL CHECK ("plan_code" IN ('solo', 'clinic', 'network')),
  "chairs_count" integer NOT NULL CHECK ("chairs_count" >= 1),
  "months" integer NOT NULL CHECK ("months" >= 1),
  "payment_method" text NOT NULL CHECK ("payment_method" IN ('sbp', 'yookassa', 'invoice_inn', 'trade_in')),
  "gross_amount_kopecks" bigint NOT NULL CHECK ("gross_amount_kopecks" >= 0),
  "trade_in_discount_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("trade_in_discount_kopecks" >= 0),
  "net_amount_kopecks" bigint NOT NULL CHECK ("net_amount_kopecks" >= 0),
  "partner_reward_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("partner_reward_kopecks" >= 0),
  "referral_code" text,
  "order_access_token_hash" text NOT NULL,
  "invoice_number" text UNIQUE,
  "status" text NOT NULL CHECK ("status" IN ('pending_payment', 'paid', 'failed', 'refunded')),
  "payment_url" text,
  "license_token" text,
  "idempotency_key" uuid UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "paid_at" timestamptz
);

CREATE SEQUENCE IF NOT EXISTS "control_plane_invoice_seq" START WITH 1001 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS "b2b_clinic_referrals" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "partner_code" text NOT NULL UNIQUE,
  "partner_name" text NOT NULL,
  "partner_inn" text NOT NULL,
  "partner_access_token_hash" text NOT NULL,
  "commission_bps" integer NOT NULL DEFAULT 2000 CHECK ("commission_bps" BETWEEN 100 AND 5000),
  "total_accrued_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("total_accrued_kopecks" >= 0),
  "total_paid_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("total_paid_kopecks" >= 0),
  "referred_tenants_count" integer NOT NULL DEFAULT 0 CHECK ("referred_tenants_count" >= 0),
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "legal_dpa_acceptances" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "tenant_id" uuid NOT NULL,
  "order_id" uuid NOT NULL REFERENCES "website_checkout_orders"("id") ON DELETE RESTRICT,
  "inn" text NOT NULL,
  "dpa_version" text NOT NULL,
  "dpa_text_sha256" text NOT NULL,
  "legal_basis" text NOT NULL DEFAULT '152-ФЗ ч. 3 ст. 6',
  "accepted_by_email" text NOT NULL,
  "ip_hash" text NOT NULL,
  "accepted_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "trade_in_credits" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "order_id" uuid NOT NULL REFERENCES "website_checkout_orders"("id") ON DELETE RESTRICT,
  "tenant_id" uuid NOT NULL,
  "source_crm" text NOT NULL,
  "proof_ref" text NOT NULL,
  "discount_kopecks" bigint NOT NULL CHECK ("discount_kopecks" >= 0),
  "status" text NOT NULL CHECK ("status" IN ('applied', 'verified', 'rejected')),
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "partner_payouts" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "partner_code" text NOT NULL REFERENCES "b2b_clinic_referrals"("partner_code") ON DELETE RESTRICT,
  "amount_kopecks" bigint NOT NULL CHECK ("amount_kopecks" > 0),
  "bank_bik" text NOT NULL,
  "account_masked" text NOT NULL,
  "status" text NOT NULL CHECK ("status" IN ('requested', 'paid', 'rejected')),
  "idempotency_key" uuid UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "paid_at" timestamptz
);
```

### 2.3. Контракт миграции `saasBillingService`, `LicenseTokenV2`, DPA и `X-Forwarded-For` (`H-55`)

1. **Ed25519 `LicenseTokenV2` (`DENTE2.<payloadB64>.<sigB64>`):**
   - К текущим полям `Ed25519SaasLicenseClaims` (`tenantId`, `orderId`, `clinicName`, `inn`, `planCode`, `chairsLimit`, `issuedAt`, `expiresAt`) добавить:
     - `schemaVersion: 2`
     - `kid: string` (идентификатор ключа Ed25519 для бесшовной ротации `KeyRing`)
     - `graceUntil: string` (`expiresAt + 14 дней` для межбанковских безналичных платежей/праздников, **`MINE-22`**!)
     - `features: readonly ("ai_cloud" | "revenue_autopilot" | "multi_branch" | "whitelabel_pwa")[]`
     - `monthlyAiTokenQuota: number` (квота токенов ИИ из тарифа в подписанной лицензии — чтобы клиника не могла подкрутить себе безлимит через настройки!).
   - Клиент (`apps/api` и Electron) обязан проверять `DENTE2` **100% офлайн** вшитым публичным ключом Ed25519 и **НИКОГДА не блокировать чтение/печать/кассу/экспорт `DENTETB2`** по истечении срока (`323-ФЗ` / `8e`).
2. **Атомарный перенос `ControlPlaneSaasBillingService` на `pg.Pool`:**
   - Все вычисления (`gross`, `tradeInDiscount`, `net`, `partnerReward`) перевести полностью на `BigInt` (`*Kopecks`), убрать `Math.floor((net * bps) / 10_000)` и `number` риск на длинных контрактах.
   - `confirmOrderPaidAndIssueLicense` оборачивается в `BEGIN ... COMMIT` с `SELECT ... FOR UPDATE` на `website_checkout_orders` + атомарным инкрементом `b2b_clinic_referrals.total_accrued_kopecks` и `referred_tenants_count`.
   - `requestPartnerPayout` делает `SELECT ... FROM b2b_clinic_referrals WHERE partner_code = $1 FOR UPDATE` и проверяет `total_accrued_kopecks - total_paid_kopecks >= amount_kopecks` внутри той же TX + `idempotency_key`.
   - Убрать `process.env.NODE_ENV === "test"` из `saasBillingService.ts:21` → передавать `silentLogs?: boolean` через DI.
3. **Защита Rate-Limit за Reverse Proxy (`server.ts:776-781`):**
   - Ввести явную конфигурацию `TRUST_PROXY_CIDRS` / `CONTROL_PLANE_TRUST_PROXY=1`.
   - Хелпер `resolveTrustedClientIp(req, trustProxy)`:
     - Если `trustProxy === false`: возвращать `req.socket.remoteAddress ?? "unknown"` (игнорировать поддельные `X-Forwarded-For`!).
     - Если `trustProxy === true` и `req.socket.remoteAddress` принадлежит доверенному локальному прокси (`127.0.0.1`, `::1`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`): брать **правый недоверенный** IP из `X-Forwarded-For` (или `X-Real-IP` от Caddy/Nginx), чтобы клиент не мог подменить заголовок добавлением фейкового левого IP!
4. **Атомарное бронирование `clinic_slug` / `android_package_id` (`MINE-02`):**
   - В `apps/control-plane/` реализовать `POST /api/control-plane/tenants/reserve-slug` (с подписью Ed25519 от ноды клиники). При коллизии возвращать `409 SLUG_ALREADY_TAKEN` с готовыми свободными вариантами (`${slug}-2`, `${slug}-clinic`).

---

## Раздел 3. `MINE-41` — Честный `offloadResearchTask` (`C4`) и План Зачистки `679` Роутов (`check:route-callers`) (`H-56`, `H-57`)

### 3.1. Ремонт `offloadResearchTask` (`apps/api/src/ai/c1c4/offloadAndMarginShield.ts:55-108`) (`H-56`)

**Текущий дефект (`[ФАЙЛ:СТРОКА]`):**
- [`offloadResearchTask`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/c1c4/offloadAndMarginShield.ts#L55-L108) вызывает `prepareAiOutboundGuard` (тратя TX), получает `route` из `resolveSealedAiGatewayRoute`, но **ни разу не вызывает LLM** — всегда возвращает первые 12 строк (`buildExtractiveBriefSummary`) с `mode: "offline_extractive_summary"` и пишет нули в `ai_usage_ledger` (`promptTokens: 0, completionTokens: 0`)!

**Точный контракт исправления (`H-56`):**
1. Использовать `withAiOutboundGuard` (1 короткая TX с `reserve: true`, автоматический `releaseReservation` в `finally` при падении!).
2. Сформировать `sanitizedTopic` и `sanitizedContext` через `guard.session.sanitizeText(...)` (100% обезличивание 152-ФЗ до отправки).
3. Если политика **`privacyMode === "disabled"`**: НЕ бросать ошибку UX-блокировкой при локальном контексте, а возвращать честный `mode: "offline_extractive_summary"` без сетевого вызова (или следовать `guard`, если явно запрещён и локальный режим — проверить `assertAiPrivacyAllowsOutbound` vs `route.provider`).
4. При разрешённом сетевом вызове (`anonymized_cloud` / `rf_only` с доступным РФ-шлюзом):
   - Вызвать реальный `agentRouterClient.createChatCompletion({ organizationId, userId, model: route.model, provider: route.provider, baseUrl: route.baseUrl, messages: [...], max_tokens: maxSummaryTokens, temperature: 0.1, feature: "subagent_offload", routingTier: "chairside_fast", costBucket: "subagent_offload" })` **СТРОГО ВНЕ PG-транзакции**!
   - Убедиться, что `agentRouterClient` не делает двойного `prepareAiOutboundGuard` или передавать уже зарезервированную `reservationId` / флаг, чтобы не резервировать квоту дважды!
   - Восстановить токены ПДн через `guard.session.restoreText(llmSummary)`, вернуть **`mode: "lite_model"`**, реальные `estimatedTokens` и реальный `ai_usage_ledger` с ненулевыми `promptTokens` и `completionTokens`.
   - **Честный fallback:** если `agentRouterClient` недоступен (нет ключей / сетевой таймаут / `503`), **освободить резерв квоты** (`guard.releaseReservation()`) и вернуть `buildExtractiveBriefSummary` с `mode: "offline_extractive_summary"` + предупреждением.
5. **6Г-тест:**
   - Happy path с mock `fetchFn` в `AgentRouterClient`: подтверждает `0` байт ПДн на проводе, реальный HTTP-вызов, `mode === "lite_model"`, восстановление ФИО в результате и реальные `promptTokens > 0` в `ai_usage_ledger`.
   - Failure path (сеть упала / `503`): подтверждает честный откат на `mode: "offline_extractive_summary"` и `0` зависших `__quota_reservation__` в БД.

### 3.2. Стратегия разбора `665` неподключённых роутов (`check:route-callers`) (`H-57` → детализирован в томе [`05C`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md))

**Живой срез `node scripts/check-route-callers.mjs` (проверено `2026-12-14`):**
- Всего сервером зарегистрировано: `1 542` маршрутов `/api/*` (в `1 163` файлах).
- Клиентом (`9 984` файлов) напрямую разобрано: `621` `fetch()`, `824` упоминания вне `fetch`, и **`253` динамических `fetch(url)` с собранным вне вызова адресом** (не ложно-мёртвые, а требующие проверки!).
- **`55` маршрутов уже закрыты** в UI, но всё ещё висят в `KNOWN_DEAD_ROUTES` (блокируя exit 0 скрипта `check:route-callers` — их нужно немедленно удалить из `KNOWN_DEAD_ROUTES`!).

**4-корзинная сортировка всех оставшихся неподключённых маршрутов (без слепого сноса!):**

| Корзина | Признак и примеры из `check:route-callers` | Действие |
|---|---|---|
| **1. Уже живые через динамический `fetch(url)` (`253` места)** | `useAppSessionAuth.ts:197`, `w18FiscalClearingApi.ts:178`, `atmospherePreferences.ts:135,261`, маршруты, вызываемые через обёртки SDK или `OpenAPI` клиент | Доучить `check:route-callers` (или перевести динамический URL на явный шаблон `/api/...`), чтобы не маскировать реальные мёртвые роуты. |
| **2. Внешние / S2S / Вебхуки / Интеграции (`0` UI-вызовов по дизайну)** | `POST /api/telegram/webapp/*`, `POST /api/v1/integrations/1c/*`, `GET /api/schedule/ical/:param`, `POST /api/clinical/egisz/outbox/*` | Перенести в `EXTERNAL_OR_WEBHOOK_ROUTES` / `CLI_OR_INTEGRATION_ROUTES` внутри `check-route-callers.mjs`, не смешивая со «сломанными экранными роутами». |
| **3. Ценные бэк-эндпоинты без UI-провода (`Wire to UI` — высокий приоритет!)** | `PUT /api/agent/memory`, `PUT /api/agent/settings`, `GET /api/agent/proactive/pending`, `POST /api/agent/tier0/route`, `GET /api/ai/models/availability`, `acquiring/payments/*`, `PUT /api/settings/clinic/currency`, `PUT /api/settings/mobile-app` | Доподключить в `apps/web/src` (панель настроек Copilot, индикатор доступности моделей, настройки валюты/мобильного кабинета, шлюз эквайринга) в рамках UI-волн. |
| **4. Настоящие трупы и legacy-дубли (`2FP git rm`)** | Дублирующие роуты старых версий (`POST /api/anesthesia/calculate-safety` — противоречит мандату `8y`!, старые `/api/migration/worker/status` если вытеснены V2, дублирующиеся `/api/telephony/*` с `:organizationId` и без, если один из алиасов не используется) | **Протокол 2FP:** `codebase-memory search_graph` + `batch_search` по `apps/web`, `electron`, `tests`, `docs` → перенос недостающей логики в SSOT → `git rm` роута и регенерация `openapi:generate`. |

**Выполнено на L1 (`2026-12-14`, Этап A):**
1. Удалены все **`58`** уже закрытых маршрутов из `KNOWN_DEAD_ROUTES`, снесён нарушавший мандат `8y` маршрут `POST /api/anesthesia/calculate-safety` (`logsCreateRoute.ts`, `schemas.ts` — подтверждён `0` вызовов в UI через `codebase-memory trace_path`), и `classifySurface` отделил `91` внешнюю/интеграционную поверхность (внутренний список `681 → 643`, `check:route-callers = EXIT 0`).
2. **Оставшийся backlog для будущих волн Hydrogen:** (а) 2FP-консолидация дублей семейств (`/api/clinical/lab-orders/*` vs `/api/lab/orders/*`, `/api/perio/*` vs `/api/periodontogram/*`, `/api/sanpin/sterilization*` vs `/api/sterilization*`, `/api/patients/:param/imaging|radiology|studies`); (б) подключение к живому UI (`agent/memory`, `agent/settings`, `ai/models/availability`, `acquiring/*`, `orthodontics/*`); (в) замена `254` неразобранных динамических `fetch(url)`.

---

## Раздел 4. `MINE-43` — Зачистка `8` `silent-catch` в Acquiring/CloudKKT, Вебхук `rfVpbxRoutes.ts:293` (`audit:dice`) и Гигиена Репозитория (`H-58`)

### 4.1. Точный список `8` оставшихся `silent-catch` в `acquiring/*` и `cloudKktRoutes.ts`

Подтверждено живым запуском `node scripts/quality-ratchet.mjs --list silent-catch`:

1. [`apps/api/src/routes/fiscal/cloudKktRoutes.ts:147`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/fiscal/cloudKktRoutes.ts#L147) — `toParsedWebhookBody`: `catch { return {}; }` (глушит битый JSON от облачной ККТ!).
   - **Лечение:** логировать `logger.warn({ err: safeLogError(err), rawLength: rawBuffer.length }, "[cloudKkt] Malformed JSON webhook payload")` (без ПДн) и явно возвращать `{}` или `400` в вызывающем обработчике, если тело не прошло верификацию.
2. [`apps/api/src/services/acquiring/alfaBankAdapter.ts:532`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/acquiring/alfaBankAdapter.ts#L532) — `catch { payloadOrgId = undefined; }`.
   - **Лечение:** логировать `logger.debug({ err: safeLogError(err) }, "[alfaBankAdapter] Failed to parse returnUrl metadata for orgId hint")`.
3. [`apps/api/src/services/acquiring/tochkaBankAdapter.ts:155`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/acquiring/tochkaBankAdapter.ts#L155) — `catch { return null; }` (декодирование JWT/JWS payload вебхука Точка Банка).
4. [`apps/api/src/services/acquiring/tochkaBankAdapter.ts:177`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/acquiring/tochkaBankAdapter.ts#L177) — `catch { sigOk = false; }` (верификация RS256 подписи вебхука Точка Банка!).
5. [`apps/api/src/services/acquiring/tochkaBankAdapter.ts:188`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/acquiring/tochkaBankAdapter.ts#L188) — `catch { return null; }` (парсинг JSON тела вебхука Точка Банка).
6. [`apps/api/src/services/acquiring/tochkaBankAdapter.ts:406`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/acquiring/tochkaBankAdapter.ts#L406) — `catch { paidKop = 0n; }` (парсинг суммы платежа!). **КРИТИЧНО:** глушение ошибки парсинга суммы как `0n` маскирует несовпадение форматов!
7. [`apps/api/src/services/acquiring/tochkaBankAdapter.ts:579`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/acquiring/tochkaBankAdapter.ts#L579) — `catch { amountKop = 0n; }` (парсинг суммы возврата/статуса!).
   - **Лечение (`tochkaBankAdapter.ts` ×5):** во всех 5 местах добавить явный `logger.warn({ err: safeLogError(err) }, ...)` (а на парсинге суммы в `L406`/`L579` — бросать явную ошибку формата суммы `AcquiringGatewayError("INVALID_AMOUNT_FORMAT", ...)` вместо молчаливого `0n`!).
8. [`apps/api/src/services/acquiring/yookassaV3Adapter.ts:195`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/acquiring/yookassaV3Adapter.ts#L195) — `catch { return undefined; }` (парсинг суммы/метаданных ЮKassa).
   - **Лечение:** явный `logger.warn({ err: safeLogError(err) }, ...)` через `observability/logger.js` + типизированный guard без молчаливого проглатывания.

### 4.2. Аудит вебхука `rfVpbxRoutes.ts:293` (триггер `audit:dice`)

**Почему `audit:dice` (`scripts/dice-audit.mjs:643-645, 1227`) ругается на [`apps/api/src/routes/telephony/rfVpbxRoutes.ts:293`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/telephony/rfVpbxRoutes.ts#L293):**
- В `rfVpbxRoutes.ts:293-330` `defineWebhookRoute` вызван **БЕЗ опции `verifySignature` на уровне декларации маршрута** — вся криптографическая проверка подписи убрана внутрь `processRfVpbxWebhookService(...)`!
- Статический аудитор `dice-audit.mjs` проверяет наличие `verifySignature` или маркера (`authenticatePbxWebhook|hmac|timingSafeEqual|webhookSecret|signature`) **непосредственно в теле маршрута**.
- **Риск в коде:** пока проверка спрятана внутри сервиса, маршрут не отклоняет заведомо неподписанный мусор до чтения/разбора или обвязки, а также допускает риск регрессии при рефакторинге сервиса.
- **Точный фикс:**
  1. Проверить `processRfVpbxWebhookService` (в `apps/api/src/services/telephony/providers/rfVpbxOrchestrator.ts`) — убедиться, что для **каждого** провайдера (`mango`, `uis`, `zadarma`, `mts_exolve`, `beeline`, `megafon`, `sipuni`) при отсутствии/несовпадении подписи возвращается жёсткий **`401 / 403` fail-closed** (и 0 fallback-приёма при пустом секрете в prod!).
  2. Вынести pre-check заголовков/секрета или явный адаптер `verifySignature` прямо в `defineWebhookRoute` в `rfVpbxRoutes.ts:293` (передавая `rawVpbxWebhookBuffers` + провайдер) либо документировать и верифицировать единым `verifyRfVpbxWebhookSignature` на границе `defineWebhookRoute`.
  3. Покрыть 6Г-тестом каждый провайдер на невалидную/пустую подпись (`401`/`403` без записи в БД).

### 4.3. План похудения репозитория (`docs/proofs` `1.79 ГБ` + `scripts/` `1 954` файлов)

1. **`docs/proofs/` (`1 794.5 МБ`, `9 457` файлов — `H-3`):**
   - Оставить в git **только компактный текстовый индекс / манифест** `docs/proofs/PROOFS_MANIFEST.json` (`sha256`, `route`, `viewport`, `theme`, `timestamp`, `s3Url`).
   - Все исторические PNG `> 30` дней или архивные серии выгрузить в S3-бакет (`s3://dente-ci-artifacts/proofs/<commit>/`), добавить `docs/proofs/**/*.png` в `.gitignore` (кроме актуального golden-набора `< 20` ключевых экранов `< 15 МБ`, либо 100% артефактов CI с локальным `scratch/proofs/`).
   - Для уменьшения размера `.git` — предупредить команду об обязательном `git filter-repo` (только по отдельному согласованному окну с Создателем, НЕ в обычном рабочем коммите!).
2. **`scripts/` (`1 954` файлов → целевой бюджет `<= 75` постоянных скриптов — `H-2`):**
   - Классификация:
     - **Оставить (`~45–60` шт.):** все скрипты, привязанные к `package.json` (`check:*`, `audit:dice`, `openapi:generate`, `verify:*`, `dente:*`, `capture_all_screens.mjs`, `visual-audit/*`).
     - **Архивировать / `git rm` (`~1 880+` одноразовых `fix_*.mjs`, `patch_*.cjs`, `check_tmp_*.mjs`, `probe_*.mjs`):** автоматический инвентарь всех файлов в `scripts/`, на которые **0 ссылок** в `package.json`, `.github/`, `scripts/hooks/`, `Makefile` и `README` → проверка через `batch_search` и массовый `git rm` батчами по доменам.
   - Установить pre-commit гейт: `check:scripts-budget` — запрет добавления новых одноразовых скриптов в `scripts/` (все одноразовые диагностики строго в `scratch/`).

---

## Раздел 5. Обязательный Чеклист Приёмки для Исполнителей `H-53..H-58`

1. Любая правка схем (`H-53`, `H-54`) сопровождается `npm run check:migration-drift` = `0`, `npm run typecheck -w @dental/api` = `0` и живым PG18 тестом под `DENTE_STRICT_TENANT_DB_TRAP=1`.
2. Никаких таблиц `dente_control_plane` в `apps/api/drizzle/` (`H-55`) — строгий физический раздел БД (`0 PHI` в Control Plane).
3. При закрытии `H-56`/`H-57` (особенно удалении мёртвых роутов по 2FP) обязателен прогон `npm run openapi:generate -- --check` и `node scripts/check-route-callers.mjs`.
4. При закрытии `H-58` обязательны `npm run check:ratchet -- --no-tighten` (Exit 0) и `npm run audit:dice` с нулевыми замечаниями по `rfVpbxRoutes.ts`.
