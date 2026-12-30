# 🏗️ ПЛАТФОРМЕННОЕ МАСШТАБИРОВАНИЕ (`500 → 5 000+` КЛИНИК), `DENTE ACADEMY`, ZERO-TOUCH SRE / CHAOS И EMBEDDED FINTECH DENTE CRM

> **Срез `2026-12-30` (`Wave32`, `HEAD = 4b672721c6`, ветка `main`):**
> - **✅ `8d73db0ca5` (`B312`) & `4b672721c6` (`B317`):** `assertNonBannedSecret` в `budgetTokenManager` и `lanMesh*`, дедуп `budget getSecretKey` и `requireSafeKopecksNumber`; `radiology/` `#0f151b|#1e2933|#090d11 → 0/0`.
> - **🟡 Очереди / БД / WT (`не запушено`):** в WT `B322` уже снял `selectDistinct` в `4/5` сервисов (`outboxRetryQueue.ts`, `planHunterEngine.ts`, `syncWatermarkMaintenanceService.ts`, `TaskQueueService.ts`; остаётся `messengerBridgeService.ts:561`); в `campaignsSchema.ts:83-92` отсутствует составной индекс `(status, due_at, organization_id)` для `communication_tasks`; в `inventoryTechCardsTable.ts:23` `organization_id` остаётся nullable.
> - **Hard Locks:** **`DDL 0365`**, `backups/`, `DEFAULT_CLINIC_MODE`, `DeepSeek 4.1`, `MINE-11`, PAT rotation, `gitleaks MISSING`.
>
> **Срез `2026-12-29` (`HEAD = d40cf95168`, ветка `main`, `7` коммитов локально ждут восстановления TLS `schannel`/`openssl`; `eb1764d859`: пакетный `pruneOldBackups()` + `DENTE_BACKUP_MODE=off`, `backups/` `117 506` ф. / `7 012` брошенных орг):** SQL DDL (`5.1–5.2`), а также детальные справочные разделы `1.1`, `1.4`, `2.2`, `3.2`, `3.4`, `4.2`, `4.3`, `5.4` перенесены 1:1 без потерь в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md). Актуальная очередь волн — [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md), реестр долгов — [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).

> **Статус документа:** Мастер-чертёж платформенного горизонта (`P1–P5`, поверх закрытых `B1–B8`, `S1–S6`, `G1–G4`, `O1–O6`, `V3-F1/F2-FISCAL`).
> **Область действия:** Эксплуатационная и бизнес-архитектура платформы DENTE CRM как SaaS/Hybrid-компании масштаба **`5 000+` стоматологических клиник / `50 000+` активных пользователей** в юрисдикции РФ (`152-ФЗ`, `54-ФЗ`, `115-ФЗ`, `161-ФЗ`, `323-ФЗ`).
> **Связанные SSOT-документы:**
> - [00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — единый арбитражный реестр волн и DDL (`0315..0339`, резерв смежных волн `0340..0342`, тенантный слот данного чертежа — **`0343`**);
> - [GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md) (`§9` — Control Plane `dente_control_plane`, Selectel/YC S3, юнит-экономика `10 → 1 000` клиник);
> - [FINANCE_FISCAL_HYBRID_SYNC_AND_UPGRADE_SAFETY_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FINANCE_FISCAL_HYBRID_SYNC_AND_UPGRADE_SAFETY_BLUEPRINT.md) (гибрид `Cloud ⇄ Local .exe`, `Zero-Brick Fleet Upgrade`, `Global Resource & Memory Governor`);
> - [HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md) (единая 4-режимная топология, калькуляция веса PG18, 4-Tier Storage, Multi-AZ Patroni + Dual-S3 `WAL-G`, Anti-Cloud-Lock-In и экономика S3 DR на `100..5 000` клиник);
> - [CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md) (`O2` Smart Reorder поставщиков, `O6` Локальный Ковчег).

---

## §0. Карта живых кирпичей кодовой базы (Fact-Audit ДО проектирования)

Прежде чем проектировать масштаб `5 000+` клиник, зафиксируем реальное состояние несущих подсистем в репозитории (`HEAD = a8290c3294`), чтобы строить строго поверх готовых контрактов без дубликатов и потемкинских деревень:

| Платформенный узел | Живой файл в репозитории (`[ФАЙЛ:СТРОКА]`) | Что уже работает | Узкое место на горизонте `500 → 5 000+` клиник |
|---|---|---|---|
| **Пул PG18 и RLS Proxy** | [client.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/client.ts#L79-L109), [rls.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/rls.ts#L125-L299) | `pg.Pool`, `UnscopedTenantDbAccessError` trap, `withTenantReadCtx`/`withTenantWriteCtx` с `set_config('app.current_tenant', ..., true)`, `onTenantTxCommit`, `withSavepoint`. | `PG_POOL_SESSION_OPTIONS` (`-c statement_timeout=...`) передаётся как startup `options` → **несовместим с дефолтным `PgBouncer` transaction mode**; единый синглтон `pool` не маршрутизирует тенантов по разным Cell-шардам. |
| **Мониторинг пула и сервера** | [poolWatchdog.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/poolWatchdog.ts#L115-L520), [ServerHealthWatchdog.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/system/ServerHealthWatchdog.ts#L26-L35) | `MONITORED_PG_QUEUE_TABLES` (`8` очередей PG18), RAM/Heap/Disk пороги (`2 ГБ` warn / `512 МБ` crit), OpenMetrics `toPrometheusMetrics()`. | Опрашивает один локальный узел/пул; при `5 000` клиник в облаке `withSuperuserBypass` скан по `8` очередям без партиционирования по Cell даёт задержку и шум. |
| **Очередь фоновых задач** | [TaskQueueService.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/tasks/TaskQueueService.ts#L247-L328), [tenantIterator.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/tenantIterator.ts#L29-L73) | `SELECT ... FOR UPDATE SKIP LOCKED`, экспоненциальный backoff с Full Jitter, DLQ, `idempotencyKey`. | **Критическая бомба Noisy Neighbor:** `dequeueNext()` без `targetOrgId` вызывает `forEachActiveOrganization()` в детерминированном порядке `ORDER BY created_at ASC, id ASC` (`tenantIterator.ts:36`)! Первая клиника с 50К задачами полностью замораживает 299 соседей, а пустые клиники генерят `O(N)` пустых `BEGIN READ WRITE` транзакций. |
| **WS Real-Time & Session Revocation** | [websocketBroker.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/websocketBroker.ts#L246-L405) | PG `LISTEN "dente_realtime"` / `"dente_session_revoked"` + `pg_notify` через `pool.query`. | `LISTEN` несовместим с `PgBouncer` transaction pooling; глобальная очередь `pg_notify` (8 КБ payload, общая блокировка транзакционного коммита) захлёбывается при `> 500` событий/сек на Cell. |
| **Потоковый DR-бэкап и дельта** | [tenantSnapshotSerializer.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/backup/tenantSnapshotSerializer.ts#L27-L137), [sync.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/sync.ts#L149-L170) | `DENTETB2` (`44B` header → NDJSON → gzip → AES-256-GCM → `16B` AuthTag), `REPEATABLE READ READ ONLY`, FK DAG, keyset `LIMIT 500`; `sync_change_log` с `(organization_id, seq_id)`. | Готовый кирпич для `Live Tenant Cell Migration`, но отсутствует фаза `watermark → delta catch-up → cell cutover` и переключение маршрута в `dente_control_plane`. |
| **Учебная песочница и онбординг** | [trainingSandboxService.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/onboarding/trainingSandboxService.ts#L41-L432), [trainingSandboxIsolation.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/finance/trainingSandboxIsolation.ts#L32-L98), [settingsV2.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/settingsV2.ts#L213-L252), [RoleWelcomeSheet.tsx](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/settings-onboarding/onboarding/RoleWelcomeSheet.tsx#L24-L70) | Изоляция `is_training_sandbox = true` (пациент, визит, план, счёт, платежи, ККТ, ЕГИСЗ, P&L/ЗП); `user_onboarding_progress` + `12` ролевых туров. | Песочница статична (1 шаблонный пациент без ролевых сценариев и аттестации): новый администратор кликает «Далее» и всё равно ошибается на реальной кассе/расписании. |
| **Диагностика и NAT-релей** | [diagnosticsBundleRoutes.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/systemRoutes/diagnosticsBundleRoutes.ts#L37-L414), [apps/cloud-relay/src/server.ts](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/server.ts#L140-L668) | Потоковый `yazl` ZIP `DENTE_DIAGNOSTICS_BUNDLE_V1` со скраббером ФИО/телефонов/JWT/секретов/МКБ-10; `DCR1` `64 KiB` релей. | ZIP сейчас только скачивается вручную сисадмином (`system.it_admin`); нет локального Self-Heal движка (12 авто-проб + быстрое автоисправление) и авто-триажа тикетов. |
| **Платежи, СБП и деплой** | [sbpQrService.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/sbp/sbpQrService.ts#L46-L80), [sberbankClient.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/sberbankClient.ts), [deploy/docker-compose.prod.yml](file:///C:/Clinic_MVP/dental-crm/deploy/docker-compose.prod.yml) | Честный `SbpNotConfiguredError`, `ClinicSecretVaultService`, базовый Docker Compose на 1 узел. | Клиника подключает СБП/эквайринг вручную неделями; нет встроенного агентского онбординга, мультибанковского брокера рассрочек и cell-маршрутизации. |

---

## Раздел 1. Cell-Based Шардирование Облака РФ (`100 → 500 → 5 000+` клиник без переписывания ядра)

### 1.1. Почему один кластер PG18 упирается в потолок `700–1 200` клиник

> 📦 Детальный разбор 6 физических лимитов PG18 перенесён 1:1 в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md) (раздел `1.1`). Вывод: Cell-Based Architecture (`250–400` клиник/Cell, `1–5` сетей в Enterprise Cell).

### 1.2. Топология Cell-Pod в ДЦ РФ (`Selectel` / `Yandex Cloud`, `152-ФЗ` УЗ-2)

```mermaid
flowchart TD
  Client["Браузер врача / APK / White-Label PWA / Electron Sync"]
  DNS["DNS РФ Selectel / REG.RU без зарубежных прокси"]
  Edge["Edge Gateway L7 Caddy + Cell Router Proxy в ДЦ РФ"]

  subgraph CP["Control Plane (Узел 0 — строго 0 PHI пациентов!)"]
    CPApi["control-plane-api (Licensing Ed25519, SaaS Billing, Cell Directory, ModelManifestV2)"]
    CPDb["PG18: dente_control_plane (tenant_cell_directory, cell_shards, fleet_nodes_global, ai_model_manifest_releases)"]
    CPCache["Valkey Edge Route Cache (org_id / slug -> cell_id, TTL 60s + PubSub invalidation)"]
    Relay["Cloud Relay Cluster (relay-msk, relay-spb — DCR1 64 KiB + Sealed AI Gateway Relay, 0 PHI at rest)"]
  end

  subgraph Cell1["Cell ru-msk-01 (250-400 клиник, Blast Radius <= 8% при 5000)"]
    C1Api1["Fastify API Pod 1 (stateless, V8 2048 MB)"]
    C1Api2["Fastify API Pod 2 (stateless, V8 2048 MB)"]
    C1Worker["Cell Background Worker (Fair-Queueing + Cron)"]
    C1Pgb["PgBouncer 1.23+ (transaction mode, max_prepared_statements=200)"]
    C1Valkey["Cell Valkey (WS PubSub, Token Bucket Rate Limit, Session Cache)"]
    C1PgP["PG18 Primary (NVMe RAID-10, FORCE RLS)"]
    C1PgS["PG18 Async Streaming Standby (WAL PITR 30d + Read-Only DR/BI)"]
  end

  subgraph CellN["Cell ru-spb-0N / Dedicated Enterprise Cell"]
    CNApi["Fastify API Pods x2 + Worker"]
    CNPgb["PgBouncer + Cell Valkey"]
    CNPg["PG18 Primary + Standby"]
  end

  S3["Selectel / YC Object Storage РФ (dente-media-hot-ru, dente-backups-cold-ru WORM)"]

  Client --> DNS --> Edge
  Edge --> CPCache
  Edge --> CPApi
  CPApi --> CPDb
  CPApi --> CPCache
  Edge -->|"cell_id = ru-msk-01"| C1Api1
  Edge -->|"cell_id = ru-msk-01"| C1Api2
  Edge -->|"cell_id = ru-spb-0N"| CNApi
  Client -.->|"Electron .exe NAT"| Relay --> Edge

  C1Api1 --> C1Pgb --> C1PgP
  C1Api2 --> C1Pgb
  C1Worker --> C1Pgb
  C1Api1 --> C1Valkey
  C1Api2 --> C1Valkey
  C1Worker --> C1Valkey
  C1PgP -->|"Streaming WAL"| C1PgS
  C1PgS -->|"WAL-G + DENTETB2"| S3
  CNApi --> CNPgb --> CNPg --> S3
```

#### Характеристики одной стандартной ячейки (`Standard Cell`, `300` облачных клиник):
| Компонент Cell | Спецификация (Selectel / Yandex Cloud РФ) | Резервирование и назначение |
|---|---|---|
| **PG18 Primary** | `8 vCPU / 32 GB RAM / 400 GB NVMe` (`shared_buffers=8GB`, `effective_cache_size=24GB`, `max_connections=150`) | Все боевые `READ WRITE` и `READ ONLY` транзакции; физическая база ~`60–140 ГБ` (вся горячая часть помещается в page cache!). |
| **PG18 Standby (другая зона доступности AZ)** | `4–8 vCPU / 32 GB RAM / 400 GB NVMe` | Async streaming replication (RPO `< 1 сек`, промоут `< 30 сек`), снятие `WAL-G` PITR 30 дней и `DENTETB2` бэкапов без нагрузки на Primary. |
| **PgBouncer (`>= 1.23`) × 2 (HA)** | `2 vCPU / 2 GB RAM` (sidecar или локальный демон перед PG) | `pool_mode = transaction`, `default_pool_size = 40`, `max_client_conn = 1500`, `max_prepared_statements = 200`. |
| **Fastify API Pods × 2** | `2 × (4 vCPU / 4 GB RAM, --max-old-space-size=2048)` | Zero-downtime rolling deploy; каждый под держит `pg.Pool max = 25` к PgBouncer. |
| **Cell Worker Pod × 1** | `2 vCPU / 3 GB RAM` | Исполняет `TaskQueueService` с Fair-Queueing, `communication_outbox`, `egisz_outbox`, `mdlp_outbox`, реколлы и `AutoBackup` строго для клиник своей ячейки. |
| **Cell Valkey (Redis-совм.)** | `2 vCPU / 2 GB RAM` (`maxmemory 1.5GB`, `allkeys-lru`, `no persistence`) | WS Pub/Sub между подами, Token Bucket rate-limiter по `organization_id`, мгновенная инвалидация отозванных `staff_sessions`, координация Fair-Queueing. **0 ПДн пациентов!** |

#### Маршрутизация запроса от входа до нужной Ячейки (`Edge Cell Router`):
1. **Источники ключа маршрутизации (в порядке приоритета):**
   - Авторизованный JWT/session-токен (`staffToken` / `clinicToken`): содержит **подписанный claim `cellId`** (добавляется в payload токена при логине) + `organizationId`. Edge-прокси (тонкий Go/Rust/Fastify L7 router перед ячейками или Caddy custom plugin) валидирует подпись токена **без похода в БД** (`< 0.1 мс`!) и проверяет в локальном `Valkey Edge Route Cache` статус `cell_migration_state` (если клиника не мигрирует прямо сейчас — проксирует напрямую на upstream ячейки).
   - Публичные маршруты `/p/:clinicSlug/*`, `/api/portal/:clinicSlug/*`, вебхуки `/api/sbp/webhook/:orgHash`, `/api/yookassa/...`, логин по email/телефону: резолвятся через `Valkey Edge Route Cache` (`slug / phone_hash / email_hash → cell_id`, промах → чтение из `dente_control_plane.tenant_cell_directory`).
   - **Защита от утреннего шторма на 30 000 клиентах (`ModelManifestV2 Edge Cache`):** `GET /api/ai/model-manifest` и поток `/ai-gateway/v1/*` (`Sealed AI Gateway Relay`) отдают подписанный Ed25519 манифест **прямо из Edge Valkey / CDN в РФ (`0` обращений к `PostgreSQL`!)**, чтобы одновременное включение `5 000` клиник в 09:00 утра не пробило БД даже на 1%.
   - Если у клиента старый токен со старым `cellId` после переезда клиники — **Cell Guard Middleware** внутри принимающей ячейки сверяет `organizationId` с локальным кэшем переехавших тенантов и возвращает внутренний заголовок `X-Dente-Cell-Redirect: <new_cell_id>`, либо Edge Router прозрачно перенаправляет запрос на новую ячейку (с выдачей обновлённого токена при следующем refresh).

---

### 1.3. Критический инженерный узел: `PgBouncer (transaction pooling)` × `FORCE RLS` × живой `apps/api/src/db/client.ts`

Попытка «просто поставить PgBouncer перед текущим `apps/api`» **сломает продакшен в первую же секунду** сразу в 5 точках живого кода. Ниже — точный инженерный протокол совместимости:

| № | Ловушка `PgBouncer` (transaction mode) | Где в живом коде DENTE | Жёсткое архитектурное решение |
|---|---|---|---|
| **1** | **Startup `options=-c ...` отклонён (`unsupported startup parameter`)** | [client.ts:79-83](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/client.ts#L79-L83) (`PG_POOL_SESSION_OPTIONS`) | Убрать `-c statement_timeout=...` из startup-строки в Cloud-режиме (`DENTE_DB_POOLER_MODE=pgbouncer`). Выставить дефолты на уровне роли PG (`ALTER ROLE dente_app SET statement_timeout = '15s'; ALTER ROLE dente_app SET lock_timeout = '5s'; ALTER ROLE dente_app SET idle_in_transaction_session_timeout = '25s';`), а для тяжёлых/спец-транзакций (отчёты, миграции) вызывать `SET LOCAL statement_timeout = ...` строго **внутри** `BEGIN ... COMMIT`! |
| **2** | **`SET LOCAL app.current_tenant` и утечка GUC между транзакциями** | [rls.ts:273-294](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/rls.ts#L273-L294) (`set_config(..., true)`) | **Уже архитектурно совместимо на 99%, НО критично помнить:** в `pool_mode = transaction` `server_reset_query = DISCARD ALL` **НЕ вызывается между транзакциями** (только при закрытии клиентского сокета)! Поэтому: (а) `set_config(..., true)` с `is_local = true` обязателен везде, любой `SET` без `LOCAL` / `set_config(..., false)` банится в `check:backend-rot`; (б) в начале каждой tenant-транзакции явно сбрасывать `SET LOCAL app.superuser_bypass = 'off'` до `app.current_tenant`, исключая наследование `bypass` между запросами! |
| **3** | **Prepared Statements (`unnamed` vs `named`)** | `node-postgres` + `drizzle-orm` | Использовать **PgBouncer `>= 1.23`** с `max_prepared_statements = 200` (нативная поддержка protocol-level prepared statements в `transaction` mode через внутренний маппинг `PgBouncer`!). Дополнительно в `drizzle` и `pg` не плодить динамические имена `name: ...` с пользовательскими переменными (использовать стандартные unnamed/bounded запросы). |
| **4** | **`LISTEN` / `NOTIFY` через PgBouncer ломается молча** | [websocketBroker.ts:260-261,396](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/websocketBroker.ts#L260-L261), [clinicSettingsEngine.ts:315](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/settings/clinicSettingsEngine.ts#L315) | В Cloud Cell-режиме (`DENTE_REALTIME_TRANSPORT=valkey`) `wsBroker` и `clinicSettingsEngine` переключаются на **Cell Valkey Pub/Sub** (`SUBSCRIBE dente:cell:<id>:realtime`, `dente:cell:<id>:session_revoked`, `dente:cell:<id>:settings_changed`). Прямой `PG LISTEN` остаётся только для локального Electron `.exe` (`DENTE_REALTIME_TRANSPORT=pg_notify`), где нет PgBouncer и Redis. |
| **5** | **Долгие потоки (`DENTETB2`, миграции `migrate.ts`, `poolWatchdog` emergency client)** | [tenantSnapshotSerializer.ts:122](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/backup/tenantSnapshotSerializer.ts#L122), [poolWatchdog.ts:363](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/poolWatchdog.ts#L363) | Два раздельных DSN в переменных окружения ячейки: **`DATABASE_URL`** (через PgBouncer `:6432`, transaction mode — для всех HTTP-роутов и воркеров) и **`DATABASE_DIRECT_URL`** (прямо на PG18 Primary/Standby `:5432`, с жёстким лимитом `max = 3` — строго для `db:migrate`, `DENTETB2` `REPEATABLE READ` и `poolWatchdog`). **Важно про Standby:** для `DENTETB2` на `Async Standby` выставлять `max_standby_streaming_delay = 600s` (иначе долгий экспорт получит `40001 conflict with recovery`!). |

#### Эталонный конфиг `pgbouncer.ini` для одной Ячейки (`Standard Cell`):
```ini
[databases]
dente_cell = host=pg-primary.cell.internal port=5432 dbname=dente_medical_prod auth_user=pgbouncer_auth

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
auth_type = scram-sha-256
pool_mode = transaction
max_client_conn = 1500
default_pool_size = 40
min_pool_size = 10
reserve_pool_size = 10
reserve_pool_timeout = 3
max_db_connections = 80
max_prepared_statements = 200
server_idle_timeout = 300
server_lifetime = 3600
query_wait_timeout = 10
client_idle_timeout = 120
# КРИТИЧНО: никаких ignore_startup_parameters = options вслепую (чтобы не потерять таймауты молча!) —
# таймауты заданы на роли dente_app в PG18, а клиент в pgbouncer-режиме не шлёт options.
ignore_startup_parameters = extra_float_digits, search_path
stats_period = 60
log_disconnections = 0
log_connections = 0
```

---

### 1.4. Живой переезд клиники между шардами (`Live Tenant Cell Migration` `< 30 сек`)

> 📦 Последовательность 13 шагов (DENTETB2 + `sync_change_log` delta catch-up + `Zero-Kopek-Drift Gate` + `setval` защита курсора) перенесена 1:1 в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md) (раздел `1.4`).

### 1.5. Noisy Neighbor Shield: защита 299 клиник от 1 «шумного соседа»

Даже внутри одной ячейки на `300` клиник один тенант может запустить импорт `100 000` строк из IDENT, выгрузить годовой акт сверки по `25` филиалам или запустить массовую рассылку на `40 000` пациентов. Щит работает на **4 независимых эшелонах**:

1. **Эшелон 1 — API Token Bucket + Concurrency Cap на `Edge / Cell Valkey` (по `organization_id`):**
   - Стандартная клиника: `burst = 120 req`, устойчивый темп `30 req/sec`, максимум **`12` одновременных тяжёлых запросов** (`POST /api/analytics/*`, `/api/migration/*`, `/api/backup/*`, `/api/ai/*`).
   - Enterprise / Сеть (`10+` филиалов): повышенные квоты из `tenant_cell_directory.quota_profile_json`.
   - При превышении: `HTTP 429 Too Many Requests` с честным заголовком `Retry-After` (касса и запись на приём идут в приоритетном классе `clinical_critical` с отдельной зарезервированной полосой `50%` пула, чтобы импорт или отчёт не замедлили врача у кресла!).
2. **Эшелон 2 — Классы `statement_timeout` в PostgreSQL (3 уровня):**
   - `oltp_chairside` (расписание, карточка, касса): `statement_timeout = 5000ms`, `lock_timeout = 3000ms`;
   - `analytics_export` (сводки, ЗП, акты): `statement_timeout = 20000ms`, выполняется предпочтительно на **Cell Standby** (чтение `READ ONLY`) с защитой от конфликта репликации (`max_standby_streaming_delay = 30s`);
   - `bulk_migration` (импорт `M3/M4`, `DENTETB2`): `statement_timeout = 45000ms`, строго на выделенном воркере с `concurrency = 1` на тенанта.
3. **Эшелон 3 — Перестройка `TaskQueueService` на Weighted Fair-Queueing (WFQ) по `organization_id`:**
   - **Ликвидация дыры в [TaskQueueService.ts:316-328](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/tasks/TaskQueueService.ts#L316-L328):** вместо слепого перебора `forEachActiveOrganization` в фиксированном порядке `created_at ASC` внедряется **двухуровневый Fair-Queueing**:
     * **Индекс-таблица (или денормализованный non-RLS сигнал в `Cell Valkey`):** при `enqueue(orgId, queueName)` воркер кладёт `orgId` в Valkey Sorted Set `dente:wfq:{queueName}` с весом `score = last_served_ts_ms + active_jobs_count * 5000` (Deficit Round-Robin / Virtual Finish Time).
     * Воркер забирает из `dente:wfq:{queueName}` `orgId` с минимальным `score` (**`O(log N)` вместо `300` пустых транзакций PG18!**), проверяет лимит `max_concurrent_jobs_per_org` (по умолчанию `2` для стандартной клиники, `6` для сети) и только для этого конкретного `orgId` открывает ровно **1** `withTenantWriteCtx(orgId)` с `FOR UPDATE SKIP LOCKED`!
     * **Fallback при перезапуске Valkey (Zero-Data-Loss):** раз в `60` секунд reconciliation-запрос `SELECT organization_id, count(*) FILTER (WHERE status = 'pending' AND scheduled_for <= now()) AS pending_cnt, count(*) FILTER (WHERE status = 'running' AND locked_until > now()) AS active_cnt FROM system_background_jobs GROUP BY organization_id` гидрирует как очередь `dente:wfq:*`, так и счётчики `active_jobs_count` обратно из PG18.
     * **Результат:** если Клиника №1 поставила `100 000` задач импорта/рассылки, её `score` мгновенно уходит в хвост, и Клиники №2..300 обрабатывают свои чеки/SMS/напоминания с задержкой **`< 200 мс`** (0 starvation!).
4. **Эшелон 4 — Изоляция памяти/диска Cell Worker (`Global Resource & Memory Governor`):**
   - Крупные файлы (КЛКТ, бэкапы, Excel 100К строк) обрабатываются строго стримингово (`64 KiB` чанки, `highWaterMark`), а `max_storage_quota_gb` по клинике в S3 контролируется мягким алертом владельцу (никогда не блокируя работу врача у кресла — мандат `8e`!).

---

## Раздел 2. `DENTE Academy` — Интерактивный AI-Тренажёр Персонала и Анти-Отток (`Zero-Touch Onboarding & Admin Simulator`)

### 2.1. Бизнес-проблема РФ и почему классические «видеоуроки» не работают

В частных стоматологиях РФ (`1–5` кресел) средняя текучка администраторов ресепшена — **каждые `3–5` месяцев**. Владелец клиники переживает один и тот же сценарий:
1. Старый администратор увольняется; приходит новая сотрудница без опыта в DENTE CRM (или вообще без опыта в стоматологии).
2. Смотреть 3 часа скучных видео на YouTube некогда — её сразу сажают за стойку.
3. В первую же неделю она путает перенос приёма с удалением, принимает аванс мимо кассового чека, не умеет ответить на возражение «почему коронка 45 000 ₽» и не знает, как быстро оформить справку на налоговый вычет `КНД 1151156`.
4. Владелец теряет `150 000–300 000 ₽` выручки за месяц, злится и говорит: *«Ваша программа слишком сложная, вернёмся на Excel/IDENT»* — это **главная причина добровольного оттока (churn) в первые 90–180 дней**.

**Продуктовое решение (`DENTE Academy`):** встроенный прямо в живой интерфейс CRM практический тренажёр, построенный поверх уже реализованных в репозитории кирпичей:
- **`Training Sandbox`** ([trainingSandboxService.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/onboarding/trainingSandboxService.ts#L41-L432)) с полной защитой боевых финансов, ККТ, ЕГИСЗ, ЗП и P&L ([trainingSandboxIsolation.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/finance/trainingSandboxIsolation.ts#L32-L98));
- **`user_onboarding_progress`** ([settingsV2.ts:213-252](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/settingsV2.ts#L213-L252));
- **`12` ролевых профилей** ([RoleWelcomeSheet.tsx](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/settings-onboarding/onboarding/RoleWelcomeSheet.tsx#L24-L70) и `questCatalogTracks.ts`).

**Ключевые UX-заповеди (`8x`, `8zg`, `8n`, `8e`):**
- **Ноль дев-понтов:** в интерфейсе сотрудника нет слов `LLM`, `AI-симулятор`, `sandbox`, `промпт`, `токены`, `1 клик`. Раздел называется спокойно и по-человечески: **«Обучение и практика»** / **«Учебная смена»**.
- **`0px` шума после аттестации:** как только сотрудник прошёл свой 3-минутный курс или сдал практику, баннер и виджет обучения **полностью исчезают** из рабочего экрана (доступны только в меню профиля → «Обучение», если захочется повторить).
- **Никаких блокировок работы (`8e`):** прохождение `DENTE Academy` **никогда** не блокирует кнопки «Сохранить», «Записать», «Оплатить» в боевой CRM. Вместо блокировки владелец видит в карточке сотрудника честный бейдж допуска: `«Практика пройдена (92/100)»` или `«Без аттестации»`.

---

### 2.2. Интерактивный Симулятор Ресепшена и Куратора: 5 боевых кейсов (`< 3 ₽` на сотрудника)

> 📦 Полная матрица 5 кейсов, схема `AcademyOrchestrator` и калькуляция стоимости токенов перенесены 1:1 в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md) (раздел `2.2`). Потолок квоты: `<= 3 ₽`/сотрудник, `>= 80/100` → сертификат `academy_certifications` (`12` мес.).

### 2.3. 3-минутные микро-курсы по ролям (`0px` шума после прохождения)

Каждый микро-курс состоит из `3` коротких практических шагов (по `60` секунд) прямо на реальных элементах интерфейса (подсветка якорей из `questCatalogTracks.ts` + проверка реального действия в песочнице) и сохраняется в `user_onboarding_progress`:

| Роль в `permissionMatrix.ts` | Микро-курс (`3` минуты) | Что сотрудник делает руками в песочнице | Условие скрытия (`0px` шума) |
|---|---|---|---|
| **Врач (`doctor` / `solo_doctor`)** | «Приём за 90 секунд» | 1) Выставить «Физиологическую норму» на зубной формуле Wheeler; 2) Зафиксировать 1 зуб + надиктовать 2 фразы голосом в дневник; 3) Закрыть приём и распечатать памятку/смету. | `status = 'completed'` или кнопка «Я уже умею, скрыть» (`dismissed` — никогда не навязываем!). |
| **Ассистент (`assistant`)** | «Помощь у кресла без лишних кликов» | 1) Загрузить снимок фотопротокола по QR со смартфона; 2) Отметить списание набора расходников по техкарте; 3) Отправить сигнал «Кабинет готов» на ресепшен (`O1`). | Скрыт полностью в режиме `solo_doctor` (`8n`) и после прохождения. |
| **Старшая медсестра (`head_nurse` / `inventory_manager`)** | «Пакетный бэк-офис» | 1) Пакетно оприходовать накладную с сериями/сроками годности; 2) Пакетно закрыть журнал автоклавирования за смену; 3) Проверить дефицит к закупке. | `status = 'completed'` / `dismissed`. |
| **Бухгалтер / Финансист (`accountant`)** | «Касса, смены и зарплата без расхождений» | 1) Проверить сводку закрытия кассовой смены (нал / карта / СБП); 2) Оформить возврат с откатом позиции плана; 3) Проверить расчёт зарплаты врача с учётом переноса долга и аванса. | `status = 'completed'` / `dismissed`. |
| **Администратор / Куратор (`admin` / `registrar` / `curator`)** | «Симулятор 5 сложных пациентов» | Прохождение 5 боевых кейсов из §2.2 + быстрый тур «Запись → Аванс → Справка». | Виджет исчезает после аттестации; бейдж виден только владельцу в карточке сотрудника. |

---

## Раздел 3. Zero-Touch Техподдержка (`AI Support Diagnostician`), Chaos-Инженерия (`chaos-inquisition`) и SLO (`99.95%`)

### 3.1. Экономика поддержки: почему живой AnyDesk убивает SaaS на `5 000` клиниках

Классическая стоматологическая МИС в РФ тратит `25–35%` выручки на колл-центр поддержки: при `5 000` клиник и `0.8` обращения/клинику/месяц это **`4 000` тикетов в месяц** (`~180` обращений в рабочий день). Если каждый тикет разбирать по телефону и через AnyDesk по `35` минут — нужно **`35–45` инженеров поддержки** (`~6–8 млн ₽/мес` ФОТ), которые всё равно будут срывать SLA.

**Целевая архитектура Zero-Touch Support (`80%` автолечение на месте → `15%` авто-триаж с готовым диагнозом → `5%` L2 SRE/инженер):** удерживает команду поддержки на уровне **`4–6` человек даже при `5 000` клиниках** (`< 3%` выручки!).

```mermaid
flowchart TD
  Btn["Кнопка «Помощь / Проверить систему» в UI (спокойный русский, 0 дев-жаргона)"]
  L0["Уровень 0: Local Self-Heal Engine (30 сек, 12 авто-проб в клинике / Cell)"]
  Clean["Всё в норме: зелёный отчёт «Система работает штатно»"]
  Fixable{"Известная локальная причина (~80% обращений)?"}
  Action["Безопасное действие восстановления (с подтверждением + аудит)"]
  Verify["Повторная проба через 5 сек -> проблема снята?"]
  Done["Закрыто на Уровне 0 (0 тикетов, 0 звонков!)"]
  Scrub["PII/Secret Scrubber (diagnosticsBundleRoutes.ts:52 -> 0 ФИО/тел/МКБ/JWT)"]
  L1["Уровень 1: AI Support Triage (dente_control_plane.support_triage_tickets)"]
  Rules["Deterministic Root-Cause Matrix (60+ сигнатур ошибок) + Lite-LLM сводка"]
  L2["Уровень 2: Инженер поддержки / SRE видит корневую причину за 10 сек (0 AnyDesk!)"]

  Btn --> L0
  L0 -->|"12/12 PASS"| Clean
  L0 -->|"FAIL / WARN"| Fixable
  Fixable -->|"Да"| Action --> Verify
  Verify -->|"Да"| Done
  Verify -->|"Нет"| Scrub
  Fixable -->|"Нет"| Scrub
  Scrub --> L1 --> Rules --> L2
```

---

### 3.2. Уровень 0 (`Local Self-Heal Engine`): 12 авто-проб за `30` секунд

> 📦 Полная таблица 12 авто-проб и `RemediationAction` перенесена 1:1 в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md) (раздел `3.2`). Все действия идемпотентны, в белом списке (0 arbitrary shell) и пишутся в `self_heal_runs`.

### 3.3. Уровень 1 (`AI Support Triage Ticket`): корневой диагноз за `10` секунд без `0` байт ПДн

Если после Уровня 0 проблема остаётся (или сотрудник нажал «Отправить в поддержку»):
1. Клиент/сервер формирует санитизированный пакет **`DENTE_DIAGNOSTICS_BUNDLE_V2`** (расширение `diagnosticsBundleRoutes.ts`: `manifest.json` + `health.json` + `queues.json` + `recent-errors.json` + **`self-heal-probes.json`** + **`client-route-context.json`** — только путь экрана, код HTTP-ошибки, `requestId`, браузер/ОС, **0 скриншотов с пациентами по умолчанию**!).
2. **Двойной PII-барьер (`152-ФЗ`):**
   - На стороне клиники/ячейки прогоняется `scrubDiagnosticsValue` ([diagnosticsBundleRoutes.ts:52-94](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/systemRoutes/diagnosticsBundleRoutes.ts#L52-L94)), усиленный правилами вырезания СНИЛС (`\d{3}-\d{3}-\d{3}\s?\d{2}`), полиса ОМС (`\d{16}`), серии/номера паспорта и ИНН физлиц (`\d{12}`).
   - Перед отправкой в `dente_control_plane` пользователь видит прозрачную строку: *«В обращение включены только технические статусы системы — данные пациентов и пароли исключены»*.
3. **Мгновенный Триаж в `dente_control_plane.support_triage_tickets`:**
   - **Шаг А (Детерминированный матчер — `0` токенов):** сверяет коды проб, HTTP-статусы и сигнатуры ошибок (например, `KKT_SHIFT_24H_EXCEEDED`, `PG_57014_TIMEOUT`, `ATOL_ERR_3822`, `RELAY_TLS_CLOCK_SKEW`) с базой из `60+` канонических сигнатур → выставляет `root_cause_code`, `severity` (`SEV-1` касса/приём стоит → авто-пейджер SRE `< 5 мин`; `SEV-2` отчёты/интеграции `< 30 мин`; `SEV-3` вопрос `< 4 ч`).
   - **Шаг Б (Lite-LLM суммаризатор — `< 0.30 ₽` на тикет):** объединяет короткий комментарий администратора («не печатается чек на второй кассе») с результатами 12 проб → выдаёт инженеру поддержки **3-строчную карточку диагноза**: *(1) Корневая причина с доказательством из пробы; (2) Что уже пробовал Self-Heal; (3) Готовый ответ клиенту или команда для L2*.
   - **Проактивный тихий алерт (до звонка клиента!):** если у клиники `fiscal_receipt_queue.dead_letter >= 3` или `disk < 512 МБ` дольше `15` минут, в поддержку автоматически уходит тихий проактивный сигнал — менеджер/бот предупреждает владельца раньше, чем встанет касса!

---

### 3.4. Chaos Engineering Suite (`chaos-inquisition`): 8 боевых катастроф перед релизом

> 📦 Полная матрица 8 сценариев катастроф (`SIGKILL` ККТ, `48ч` офлайн, `ENOSPC`, ТСПУ/РКН hang, `500` дублей вебхуков, zip-bomb/XXE, `20` гонок слота, Noisy Neighbor + PG failover) перенесена 1:1 в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md) (раздел `3.4`).

### 3.5. SLO `99.95%`, Error Budget и независимый статус-пейдж `status.dentecrm.ru`

| Метрика SLO (для Облачных Cells) | Целевой порог | Месячный Error Budget | Что происходит при сжигании бюджета |
|---|---|---|---|
| **Availability (Клиническое ядро: Расписание, ЭМК, Касса, Логин)** | **`99.95%`** | **`21.6` минут/мес** (`4.38` ч/год) | При сжигании `> 50%` за 7 дней (Fast Burn Alert `14.4×` за 1ч) — **автоматическая заморозка фичевых релизов**, 100% инженерного времени уходит в стабилизацию! |
| **Latency `p95` / `p99` (Операции у кресла `oltp_chairside`)** | `p95 <= 120 мс`, `p99 <= 350 мс` | `<= 0.5%` медленных запросов | Авто-профайлинг медленных SQL через `dbTelemetry.ts` + проверка bloat индексов ячейки. |
| **Zero-Data-Loss RPO / RTO (При аварии ДЦ)** | **`RPO <= 60 сек`**, **`RTO <= 15 мин`** | Ежемесячный автоматический DR Restore Drill (`dr_restore_drill_runs` `0322`) | Если автоматический тестовый рестор `DENTETB2` + WAL-G в staging упал — P0 пейджер SRE немедленно. |
| **Cloud Relay Availability (Для локальных `.exe` клиник)** | **`99.95%`** (multi-region `relay-msk` + `relay-spb`) | `21.6` минут/мес | Клиенты `.exe` автоматически переключаются на резервный регион релея за `< 10 сек`. |

- **Независимый статус-пейдж `status.dentecrm.ru`:**
  - Развёрнут на **физически отдельной площадке РФ** (например, второй провайдер: если боевые Cells в `Selectel`, то `status.dentecrm.ru` + внешний синтетический мониторинг в `Yandex Cloud` или `VK Cloud`!) — чтобы при аварии основного ДЦ клиники видели честный статус и ETA восстановления, а не `502 Bad Gateway`.
  - Показывает покомпонентный живой статус без раскрытия имён клиник: *Облако (Ячейки РФ)*, *Облачный релей для локальных серверов*, *Онлайн-запись и приложения пациентов*, *СБП и эквайринг*, *Голосовой ассистент*, *Отправка уведомлений*.
  - Автоматический синтетический пинг каждые `30` секунд (проба логина в canary-организацию + запись/чтение + ping релея) и подписка владельцев на Telegram-канал инцидентов.

---

## Раздел 4. Вторая Выручка Платформы — `Embedded Fintech & Marketplace Revenue` (Удвоение ARPU без поднятия цены подписки!)

### 4.1. Стратегическая логика: «Дешёвая подписка забирает `70%` рынка, Embedded Fintech удваивает маржу»

Конкуренты на рынке РФ (`IDENT`, `DentalPRO`, `1С:Медицина`) монетизируются почти исключительно через дорогую подписку (`8 000–25 000 ₽/мес` + платные модули + платное внедрение). Это создаёт высокий порог входа и постоянное недовольство клиник ценой.

**Асимметричная модель DENTE CRM:**
- Мы держим базовую подписку **в `1.5–2×` доступнее конкурентов** (средний SaaS ARPU `~5 500 ₽/мес`, при этом PWA/APK под брендом клиники, Push, `DENTE Academy`, `Omni-Migrator 2.0` и базовая квота ИИ включены за `0 ₽`).
- Средняя стоматология в РФ (`2–4` кресла) пропускает через кассу **`2.5–4.5 млн ₽/мес`** (`~35–50 млн ₽/год` выручки). При **`5 000`** клиниках совокупный оборот пациентов через DENTE CRM (**GMV**) составляет **`~15–20 млрд ₽/мес` (`~200 млрд ₽/год`)**!
- Получая честный, **взаимовыгодный** агентский/партнёрский доход всего с `0.15–0.25%` от проходящего финансового и закупочного оборота (делая услуги **ДЕШЕВЛЕ** и удобнее для самой клиники!), DENTE **удваивает эффективный ARPU (`5 500 ₽ → 11 000–13 500 ₽/мес`)**, не поднимая цену подписки ни на рубль!

---

### 4.2. Четыре монетизационных контура (Win-Win для клиники и `0px` рекламы у врача)

> 📦 Подробные расчёты 4 контуров (`DENTE Pay` СБП `0.4%`, брокер рассрочек `5` банков + BNPL с безналичным возвратом кредита, `DENTE Comms` с `-500 ₽` буфером P0, B2B-маркетплейс поверх `O2`) перенесены 1:1 в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md) (раздел `4.2`).

### 4.3. Полная финансовая модель P&L (`100 → 1 000 → 5 000` клиник)

> 📦 Полная таблица P&L и stress-test чувствительности перенесены 1:1 в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md) (раздел `4.3`). Ориентир на `5 000` кл.: `MRR 46.6 млн ₽`, валовая маржа `89.3%`, EBITDA `65.1%`.

## Раздел 5. Схемы БД (`dente_control_plane` + слот `0343`), Контракты API/SRE, Комплаенс РФ и Чеклист Анти-Граблей

> 📦 Подразделы `5.1–5.2` (SQL DDL `dente_control_plane` и тенантного слота `0343`) перенесены 1:1 в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md).

### 5.3. Контракты API (`routeFactories`) и Prometheus / OpenMetrics SLO-алерты

#### Ключевые маршруты (строго через 5 фабрик `routeFactories.ts` — `0` внешнего I/O внутри PG TX!):

| Контур | Маршрут | Фабрика `routeFactories` | Инженерные инварианты |
|---|---|---|---|
| **DENTE Academy** | `POST /api/academy/attempts` | `defineTenantMutation` | Автоматически вызывает `ensureTrainingSandboxInTx()`, проверяет анти-абьюз лимит (`<= 3` попытки кейса/день/user). |
| **DENTE Academy** | `POST /api/academy/attempts/:id/turn` | **`defineStreamRoute`** | Короткий `runReadTx` (история + SQL-факты действий в песочнице) → **вне TX** вызов Lite-LLM → короткий `runWriteTx` (сохранение реплики, баллов, `ai_cost_kopecks` и выдача сертификата при `>= 80`). |
| **DENTE Academy** | `GET /api/academy/certifications` | `defineTenantQuery` | `READ ONLY`; владелец/главврач видит статусы допуска всей команды, сотрудник — только свой. |
| **Zero-Touch Support** | `POST /api/system/self-heal/run` | **`defineStreamRoute`** | Прогоняет 12 авто-проб (`Promise.allSettled`, `<= 3s` на пробу) строго **вне** долгой PG TX; пишет итог в `self_heal_runs` короткой `runWriteTx`. |
| **Zero-Touch Support** | `POST /api/system/self-heal/remediate` | **`defineStreamRoute`** | Белый список безопасных `RemediationAction` + RBAC-проверка + повторная верификационная проба через `5` сек. |
| **Zero-Touch Support** | `POST /api/system/support-ticket` | **`defineStreamRoute`** | Скраббинг `DENTE_DIAGNOSTICS_BUNDLE_V2` (`0` ПДн/секретов) → отправка в `dente_control_plane` → возврат номера обращения и первичной рекомендации. |
| **Embedded Fintech** | `POST /api/fintech/enrollments/start` | **`defineStreamRoute`** | Предзаполнение по ИНН (DaData), валидация `owner`, отправка агентской заявки в банк вне PG TX, запись `clinic_fintech_enrollments`. |
| **Embedded Fintech** | `POST /api/fintech/installments/apply` | **`defineStreamRoute`** | Проверяет подписанное согласие пациента (`pdn_bank_consent_signed_at` с явным перечнем банков-получателей по 152-ФЗ), передаёт **0 диагнозов МКБ-10** (только сумму и категорию «Стоматологические услуги»), `Idempotency-Key` UUIDv7. |
| **Embedded Fintech** | `POST /api/fintech/webhooks/:partner` | **`defineWebhookRoute`** | Строгая верификация подписи/IP банка, `ORDER BY id ASC FOR UPDATE`, `0` двойных зачислений; закрытие счёта и триггер фискализации ККТ. |
| **Control Plane (Ops)** | `POST /internal/cells/migrate-tenant` | Control-Plane Admin API (mTLS) | Оркестрация `Live Tenant Cell Migration` с автоматическим откатом при любом расхождении `parity_checksum_json`. |

#### Обязательные метрики Prometheus (расширение `ServerHealthWatchdog.toPrometheusMetrics()`):
- `dente_cell_pgbouncer_waiting_clients{cell_id}` — alert `> 10` в течение `30s` (`SEV-2`), `> 50` (`SEV-1`);
- `dente_cell_pg_replication_lag_seconds{cell_id}` — alert `> 5s` (`SEV-2`), `> 30s` (`SEV-1`);
- `dente_wfq_org_starvation_seconds_max{cell_id, queue}` — максимальное время ожидания задачи любой клиники в Fair-Queueing (`alert > 15s` → проверка шумного соседа!);
- `dente_slo_error_budget_burn_rate{cell_id, window="1h"}` — alert `> 14.4` (`SEV-1` + автоматическая заморозка релизов!);
- `dente_self_heal_resolution_ratio` — доля обращений, закрытых на Уровне 0 без создания тикета (целевой KPI `>= 0.78`);
- `dente_academy_cost_per_employee_kopecks` — контроль `Margin Shield` (потолок `<= 300` копеек / `3 ₽` на сотрудника).

---

### 5.4. Юридические и регуляторные требования РФ (`ЦБ РФ`, `115/161/152/54-ФЗ`, ИТ-льгота)

> 📦 Детальные 6 регуляторных границ (запрет транзита чужих денег `161-ФЗ`, `115-ФЗ` на банке, 0 МКБ-10 в банки, `54-ФЗ` ККТ клиники, вынос fintech в дочернее ООО при приближении к `25%` выручки, свобода выбора `38-ФЗ`) перенесены 1:1 в [`_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md`](./_archive/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT_ARCHIVE.md) (раздел `5.4`).

### 5.5. Пошаговая дорожная карта внедрения (`P1 → P5`) и чеклист анти-граблей

| Волна | Скоуп реализации | Пререквизиты | DoD (Машинный критерий приёмки) |
|---|---|---|---|
| **`P1` (`PgBouncer` + `Valkey` + WFQ)** | Перевод `client.ts` на dual-DSN (`DATABASE_URL` PgBouncer + `DATABASE_DIRECT_URL`), перенос `wsBroker` на Cell Valkey Pub/Sub в Cloud-режиме, перестройка `TaskQueueService.dequeueNext` на Weighted Fair-Queueing (`dente:wfq:*`). | `V2.9-E` (`DENTE_STRICT_TENANT_DB_TRAP=1`), `B4` (`sync_change_log`). | Chaos-сценарий #8 PASS: `50 000` задач Клиники #1 не задерживают Клиники `#2..#20` (`p95 < 500ms`); `0` ошибок `unsupported startup parameter` под `PgBouncer 1.23+`. |
| **`P2` (Cell Router + Live Migration)** | `dente_control_plane` таблицы `cell_shards` / `tenant_cell_directory` / `cell_migration_jobs`, Edge Cell Router, `Live Tenant Cell Migration` поверх `DENTETB2` + `sync_change_log` с `Zero-Kopek-Drift Gate`. | `P1`, `B1` (`DENTETB2`), `G4` (Control Plane). | Автоматический живой переезд тестовой клиники (`50 000` пациентов) между `cell-01` и `cell-02` с окном read-only **`<= 20 сек`** и `parity_drift == 0`. |
| **`P3` (`DENTE Academy` + `DDL 0343`)** | Миграция `0343` (6 таблиц `FORCE RLS`), 5 боевых кейсов симулятора ресепшена/куратора поверх `is_training_sandbox = true`, SQL `Deterministic Action Verifier`, выдача сертификатов, 3-мин микро-курсы по ролям. | `S2-B` (`Training Sandbox`), `F5` (Copilot/Lite-LLM), `0315..0342`. | `check:migration-drift = 0`, 100% изоляция от кассы/ККТ/P&L (`trainingSandboxIsolation`), себестоимость 5 кейсов `<= 3 ₽/сотрудник`, 4-State PNG (`0px` шума после прохождения). |
| **`P4` (Zero-Touch SRE + `chaos-inquisition`)** | `SelfHealDiagnosticsService` (12 авто-проб + быстрые безопасные действия), `DENTE_DIAGNOSTICS_BUNDLE_V2` (`0` ПДн), `support_triage_tickets`, CI-стенд `chaos-inquisition` (8 катастроф) и внешний `status.dentecrm.ru`. | `P3`, `V3-F1/F2-FISCAL` (`PaymentFiscalSaga`). | Все **8/8** Chaos-сценариев зелёные в CI; тест-инъекция ФИО/СНИЛС/МКБ-10/JWT в логи даёт **`0` утечек** в `support_triage_tickets`. |
| **`P5` (`Embedded Fintech & Comms`)** | Агентский онбординг СБП (`0.4%`) и эквайринга, 1-анкетный брокер рассрочек (`5` банков + BNPL), append-only `clinic_comms_wallet_ledger`, стык B2B-закупок с `O2` (`0337`) строго без баннеров у врача. | `P3` (`DDL 0343`), `O2` (`0337`), `L4` (`КНД 1151156`), агентские договоры. | Вебхуки выдерживают Chaos #5 (`500` дублей → `0` двойных проводок), `0` диагнозов в payload банков, `0px` рекламы на экранах врача (`check:ui-xray`). |

#### Чеклист 8 смертельных анти-граблей для будущих исполнителей:
1. **НЕ включать `PgBouncer` без разведения `DATABASE_URL` (pooler) и `DATABASE_DIRECT_URL` (direct) и без выноса `PG_POOL_SESSION_OPTIONS` на уровень роли PG18:** иначе либо отказ коннекта, либо тихая потеря `statement_timeout`, либо падение `LISTEN` и `DENTETB2`.
2. **НЕ оставлять `TaskQueueService.dequeueNext` на линейном `forEachActiveOrganization` (`tenantIterator.ts:36`) в многоклиничной ячейке:** одна клиника с массовым импортом заморозит чеки и SMS всех 299 соседей.
3. **НЕ класть `cell_shards`, `tenant_cell_directory`, `support_triage_tickets` и `fintech_partner_settlements` в тенантную медБД (`apps/api/drizzle/`):** это таблицы Control Plane (`dente_control_plane`, `0` ПДн пациентов, `MINE-02`).
4. **НЕ разрешать `Live Tenant Cell Migration` переключать трафик без `Zero-Kopek-Drift Gate`:** любая разница в `SUM(amount_kopecks)` или числе строк обязана автоматически отменять cutover и оставлять клинику на `Source Cell`.
5. **НЕ передавать медицинские данные (МКБ-10, диагноз, зубную формулу) в банки рассрочек и в тикеты поддержки:** в банки идёт только сумма и «Стоматологические услуги» с отдельным согласием `152-ФЗ`; в тикеты — только скраббированные техстатусы (`0` ФИО/телефонов/СНИЛС/JWT).
6. **НЕ блокировать работу врача/админа из-за непройденной `DENTE Academy` (`8e`) и НЕ показывать рекламные баннеры B2B-поставщиков/банков в ЭМК и расписании (`0px` шума!).**
7. **НЕ забывать про потолок `70%` профильной ИТ-выручки для ИТ-льготы РФ:** при приближении агентского финтех-потока к `25%` выручки вовремя выводить его в отдельное дочернее ООО.
8. **НЕ деплоить `status.dentecrm.ru` внутри того же ДЦ/кластера, что и боевые Cells:** статус-пейдж обязан жить на независимой РФ-площадке и оставаться доступным, когда основной ДЦ лежит.

---

### 5.6. Выход в СНГ и на глобальные рынки (`i18n / l10n` & Multi-Jurisdiction)

Полный инженерный стандарт вынесен в отдельный мастер-чертёж: **[GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md)** (`I1–I5`, слот `DDL 0345 INTL-01`, `CountryCompliancePack`, `MinorUnits` в `money.ts`, проекция зубных нотаций `FDI / Universal / Palmer`, RTL + CSS Logical Properties, `HL7 FHIR R4` + `GDPR / HIPAA` + гео-резидентность `cell_shards.country_code`).
При проектировании Cell-подов Control Plane (`§1.2`) обязательно закладывается `country_code` и `data_residency_zone`, чтобы клиники разных юрисдикций физически изолировались по региональным ДЦ с сохранением единого кода ядра.
