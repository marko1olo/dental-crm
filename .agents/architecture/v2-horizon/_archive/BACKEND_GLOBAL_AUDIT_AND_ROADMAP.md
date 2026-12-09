# DENTE Dental CRM — Глобальный архитектурный аудит бэкенда и мастер-план развития (Horizon v2 / Release 1.0+)

> **Метаданные документа**
> - **Базовый срез аудита:** `2026-11-28` (`d5da9f89de`, ветка `main`) — исходные разделы `0–8` ниже сохранены без удаления как исторический и проектный канон.
> - **🔄 LIVE-СРЕЗ АКТУАЛИЗАЦИИ (`2026-12-04`, `HEAD = a8290c3294` + `467` путей worktree):** волны **`B1–B8`**, **`Horizon-B`**, **`Horizon-V1`** (`6547c804fd`), **`V2.9-B/C/D`** (`6b1ce82745`, `f91f2bd2c4`, `1cacea2afd`, `a8290c3294`) и первые две волны **`Horizon v3` — `V3-B1` (`0317`) и `V3-B2` (`0318`)** (`cecc8c26af`) закрыты в `main`! Подробный форензик и детальные спецификации `V3-B3A..B6 + SEC-6` — в **[`02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md)** и **[`01_EXISTING_PLANS_PROGRESS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/01_EXISTING_PLANS_PROGRESS_AUDIT.md)**:
>   - **Закрыто в `HEAD = a8290c3294` (`✅`):** `check:backend-rot = 0/22` (`3 479`f), `check:doors = 0`, `check:migration-drift = 0` (**двусторонний паритет `231` табл. / `3 357` кол. / `49` enums**, `6` SQL-файлов `0000`, `0315..0319`!), `check:superuser-bypass = 14` (`0` inResolver через `public_route_index`!), `PG 57014 → 504`, `0 .offset(`, `auditPartitionLifecycle`, `test-env-sniff = 0`, Portable PG18 (`--require-portable-pg18` с `pg_dump.exe`) + реальные npm-драйверы (`pg`, `tedious`, `node-firebird`, `mysql2`, `sax`), нарезка `lanNetwork.ts` и `streamingSnapshotRestorer.ts`, **`V3-B1`** (`0317`) и **`V3-B2`** (`0318`). На диске в worktree активно строится **`V3-B3A` (`0319_v3_b3_unit_margin_supply_and_edo.sql`)**.
>   - **Реальные системные остатки (`V2.9-E` + `Horizon v3`, блок ядра `DDL 0320..0324` из сквозной линейной шкалы `0320..0343` в `00_MASTER_EXECUTION_ORDER.md`):**
>     1. **`B8` (OpenAPI 3.1 SDK):** `node scripts/generate-openapi.mjs --check` → **`EXIT 1`** после `F10-B`/`M5`/`V3-B1`/`V3-B2` — перегенерировать и зашить в `check:ready`.
>     2. **`B2` / `V2.9-E` (`routeFactories` & `FORCE RLS` trap):** `603/1 466` (`41.1%`) остаются `defineStreamRoute`; вне `routes/**` устаревший `withTenantCtx` всё ещё имеет **`fan_in = 298`** (`codebase-memory`); в `db/client.ts:267` нужно включить `DENTE_STRICT_TENANT_DB_TRAP=1` безусловно и в тестах (полный 7-шаговый чеклист — в `§8.5` и `02_BACKEND §6.0`).
>     3. **`M5-Cleanup` (`V2.9-E`):** физический `2FP git rm` `35` legacy-файлов (`smartImports*`, `expressImportRoutes`, `SettingsImportsTab`).
>     4. **Worktree (`14` API-файлов):** активный `V3-B3A` (`0319`) + `POST /api/pricelist/bulk-adjust` (`6`f) + 4 точечных фикса.
>
> | Волна | Честный статус (`04.12.2026`) | Факт % | Главные коммиты (`HEAD`) | Оставшийся системный хвост / Следующий горизонт |
> |---|---|---:|---|---|
> | **B1** | ✅ DONE | 100% | `66b6b9ca18`, `99ffcaf783`, `6b1ce82745`, `ebc1c2f907` | Закрыто (`57014→504`, `PoolWatchdog`, `pg_advisory_lock`). В `V2.9-E`: включить `DENTE_STRICT_TENANT_DB_TRAP=1` в тестах. |
> | **B2** | 🟡 CORE DONE + `V2.9-E` | 88% | `99ffcaf783`, `6f0f0e8ba8`, `1cacea2afd`, `a8290c3294` | В `routes/` всё `0`; добить `603` `defineStreamRoute` и `withTenantCtx` вне `routes/` (`fan_in = 298`). |
> | **B3** | ✅ DONE | 99% | `a71d031fbe`, `3080652142` | `0 *_rub` в БД; развитие (`Adjustment Notes`, передача смены, авто-сверка терминала) → `V3-B6` (`0323`). |
> | **Horizon-B** | 🟡 MOSTLY DONE | 95% | `2a1fc4585d`, `50b748de8e` | Закоммитить `POST /api/pricelist/bulk-adjust` (`6`f в worktree) + OpenAPI sync. |
> | **B4** | ✅ DONE | 98% | `0a2539fb89`, `a8290c3294` | `lanNetwork.ts` разбит; остаточный размерный долг: `sync*Handlers` / `lanMeshService`. |
> | **B5** | ✅ DONE | 100% | `f8737fce53`, `6547c804fd` | Закрыто вместе с `Horizon-V1` (152-ФЗ обратимый SSE, BYOK `KeyRing`, Vision `bbox`, РФ-адаптеры). |
> | **B6** | ✅ DONE | 100% | `b0a3415b3b`, `097177414e`, `f91f2bd2c4` | Portable PG18 SSOT (`--require-portable-pg18` + `pg_dump.exe`) и prod БД-драйверы в `HEAD`. |
> | **B7** | ✅ DONE | 100% | `702350f885`, `236a91c06d`, `6b1ce82745`, `a8290c3294` | `0316` cleanup (`0` extra tables), `public_route_index` (`14`), `0 .offset(`, `auditPartitionLifecycle`, `streamingSnapshotRestorer` split. |
> | **B8** | 🟡 OPENAPI SYNC | 92% | `848aeece42`, `7c5c88237a`, `6b1ce82745` | `sax` установлен; прогнать `openapi:generate` + встроить `--check` в `check:ready`; деплой `cloud-relay` → `V3-B5`. |
> | **V3-B1 / V3-B2** | ✅ DONE (`0317`, `0318`) | 100% | `cecc8c26af` | Multi-Branch HQ + 54-ФЗ клиринг (`0317`) и Dental Lab B2B Exchange (`0318`) в `HEAD`. |
> | **V3-B3A (`0319`)** | 🔒 IN PROGRESS | ~45% | worktree | `0319_v3_b3_unit_margin_supply_and_edo.sql` + `supplyEdo.ts` уже на диске. |
> | **V3-B3B..B6 + SEC-6** | ⏳ OPEN (`0320..0324`) | 0% | `—` | `0320` Implant/Ortho ЗоЗПП · `0321` Aggregators/Corporate/CIS · `0322` Fleet/Restore Drill/Relay · `0323` Financial Armor/Fraud · `0324` DLP Shield. |
> - **Автор роли:** Principal Backend Systems Architect / Staff PostgreSQL 18 Engineer / Red Team Инквизитор
> - **Область:** Весь серверный, транзакционный, инфраструктурный, офлайн/LAN, интеграционный, ИИ-бэкенд и нативный контур доставки (`apps/api`, `packages/shared`, `electron`, `apps/api/drizzle`, `scripts`), в связке со сквозным реестром критических сбоев [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md). Глубокий аудит универсального импорта из чужих CRM вынесен в отдельный смежный документ (здесь затрагивается только граница интеграции).
> - **Режим документа:** Стратегический + инженерно-операционный SSOT для будущих волн реализации (моделей-исполнителей). Все выводы подтверждены живым кодом `[ФАЙЛ:СТРОКА]`, живыми замерами и T.A.R.S. (100% честность / 80% скепсис).
> - **Целевые профили эксплуатации DENTE 1.0+:**
>   1. **Соло-врач / кабинет 1–3 кресла (приоритет №1, Мандат 8n/8t):** Локальный Windows ПК с **4 ГБ ОЗУ и 5400 RPM HDD**, локальный Electron + встроенный PostgreSQL 18, ноль внешних зависимостей (никаких Redis / Kafka / RabbitMQ / Kubernetes / Docker).
>   2. **Клиника 3–10 кресел в локальной сети (LAN Mesh):** Главный ПК-сервер + 3–8 рабочих станций/планшетов по LAN/Wi-Fi с периодическими обрывами сети и параллельной работой врачей/администраторов.
>   3. **Гибридное облако и коммерческая сеть клиник (Hybrid Cloud / Multi-Branch SaaS):** Локальные серверы за CGNAT, подключённые к облачному Relay/Edge для Портала пациента, Telegram/WhatsApp-ботов, СБП/эквайринг вебхуков и мобильного кабинета врача, плюс полноценное облачное мульти-тенантное размещение с контрольной плоскостью лицензирования.

---

## Мастер-оглавление (TOC)

- **[Раздел 0. Executive Summary и честная дельта Плана Карбона (Волны 0–10)](#раздел-0-executive-summary-и-честная-дельта-плана-карбона-волны-010)**
  - 0.1. Что реально закрыто за 48 часов (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ ЛОМАТЬ]`)
  - 0.2. Что осталось недоделанным / полумерами после Волн 0–10 (живые метрики)
  - 0.3. Карта 8 глобальных архитектурных разрывов до коммерческой платформы DENTE 1.0+
- **[Раздел 1. PostgreSQL 18, схема данных, масштабирование 1–5 лет, 4 ГБ ОЗУ/HDD и DR](#раздел-1-postgresql-18-схема-данных-масштабирование-15-лет-4-гб-озуhdd-и-dr)**
- **[Раздел 2. Поверхность API (1 221 маршрут), контракты, финализация `routeFactories` и пересборка Idempotency](#раздел-2-поверхность-api-1-221-маршрут-контракты-финализация-routefactories-и-пересборка-idempotency)**
- **[Раздел 3. Сквозной финансово-клинический и юридический леджер (Аудит целостности)](#раздел-3-сквозной-финансово-клинический-и-юридический-леджер-аудит-целостности)**
- **[Раздел 4. Offline-First, LAN Mesh, синхронизация и защита от Split-Brain](#раздел-4-offline-first-lan-mesh-синхронизация-и-защита-от-split-brain)**
- **[Раздел 5. Интеграции, фоновые демоны, единый движок очередей и ИИ-периметр (152-ФЗ)](#раздел-5-интеграции-фоновые-демоны-единый-движок-очередей-и-ии-периметр-152-фз)**
- **[Раздел 6. Промышленная доставка: Electron `.exe`, безопасное автообновление + миграции PG18, Hybrid Cloud Relay и SaaS Control Plane](#раздел-6-промышленная-доставка-electron-exe-безопасное-автообновление--миграции-pg18-hybrid-cloud-relay-и-saas-control-plane)**
- **[Раздел 7. Периметр безопасности (152-ФЗ / ФСТЭК-21), унификация RBAC/Auth, `withSuperuserBypass` и Observability](#раздел-7-периметр-безопасности-152-фз--фстэк-21-унификация-rbacauth-withsuperuserbypass-и-observability)**
- **[Раздел 8. Стратегическая дорожная карта развития бэкенда (Волны B1–B8) и протоколы для агентов-исполнителей](#раздел-8-стратегическая-дорожная-карта-развития-бэкенда-волны-b1b8-и-протоколы-для-агентов-исполнителей)**

---

## Раздел 0. Executive Summary и честная дельта Плана Карбона (Волны 0–10)

### 0.1. Что реально закрыто (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ ЛОМАТЬ]`)

За 48 часов интенсивной работы по прошлому плану (`GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md`, Волны 0–10) команда проделала колоссальную работу и устранила целый ряд критических угроз уровня P0/P1. Следующие подсистемы проверены по живому коду и имеют статус **`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ ЛОМАТЬ]`** — будущим исполнителям **запрещено** ломать или переписывать их ради абстрактного рефакторинга (Мандат 8g/8j):

| Подсистема | Живой код (SSOT) | Что реально сделано и проверено |
|---|---|---|
| **Отключение глобального `onRoute` + Strict DB Trap** | `apps/api/src/serverModules/lifecycleHooks.ts:124-125`, `apps/api/src/db/client.ts:159-174`, `apps/api/src/core/routeFactories.ts:1-699` | Глобальная обёртка `onRoute`, которая держала PG-транзакцию на весь HTTP-запрос (включая LLM `fetch` и загрузку DICOM), **отключена**. В non-test runtime по умолчанию включён `DENTE_STRICT_TENANT_DB_TRAP` на Proxy `db`, перехватывающий обращения к БД вне `transactionStorage` (защита от тихих `[]` под `FORCE RLS`). |
| **Ядро `rls.ts` (Read/Write разделение + Savepoint + Post-Commit)** | `apps/api/src/db/rls.ts:1-506` | Реализованы `withTenantReadCtx` (`BEGIN READ ONLY` без XID), `withTenantWriteCtx`, `onTenantTxCommit` (отправка WS/ККТ/SMS строго после `COMMIT`), защита от вложенных `SET LOCAL` и повторных `SELECT current_setting`. |
| **Движок DR-схемы `schemaBackupRegistry.ts`** | `apps/api/src/services/backup/schemaBackupRegistry.ts:1-865` | Динамическая интроспекция 100% таблиц Drizzle через `getTableConfig`, Tarjan SCC + Kahn топологическая сортировка, 2-проходная вставка циклов через `deferredNullableColumns` (без `SET session_replication_role = 'replica'`, который падал с `42501`), keyset-пагинация, WORM-защита `audit_events`, расчёт лимита multi-row INSERT под потолок 65 535 bind-параметров PG. |
| **Кэширование RBAC-матрицы и защита от утечки памяти** | `apps/api/src/security/permissionsModules/permissionGuards.ts`, `apps/api/src/lib/boundedTtlMap.ts` | `fetchRoleMatrixOverrides` кэшируется в `BoundedTtlMap` (TTL 60s, max 500 записей). Введён единый примитив `BoundedTtlMap` с жёстким потолком ключей. |
| **Удаление 24 мёртвых таблиц и 1-й эшелон `ROT-015`** | `apps/api/drizzle/0303_drop_dead_tables.sql` .. `0308_rot015_echelon1_drop_rub.sql` | Снесены 24 неиспользуемые таблицы, очищен 1-й эшелон `*Rub` колонок, добавлены `UNIQUE`-индексы эквайринга, консолидирована FEFO/BOM логика склада. |
| **Безопасные парсеры денег PostgreSQL** | `apps/api/src/db/moneyTypeParsers.ts:1-107` | Парсеры `NUMERIC` (OID 1700) и `BIGINT` (OID 20) без `parseFloat`, с возвратом строки при выходе за `Number.MAX_SAFE_INTEGER` и нормализацией `-0.00 -> 0`. |
| **Самовосстанавливающийся retry-движок PG** | `apps/api/src/db/resilientTransaction.ts:1-294` | Авто-ретраи `40001` / `40P01` / `08006` / `57P01` с экспоненциальным backoff + jitter и сохранением `SET LOCAL app.current_tenant` / `app.current_clinic` на каждой попытке. |
| **Охрана `dbRaw`/`dbSystemRaw`** | `apps/api/src/db/{client,clinicalQuery,resilientTransaction,rls}.ts` | Прямые необрамлённые хендлы БД изолированы ровно в 4 ядровых файлах (0 утечек по роутам). |

---

### 0.2. Честный рентген на базовую точку (`2026-11-28`, исторический baseline до волн `B1–B8` / `V2.9-B..D`)

> **Примечание для исполнителей:** таблица ниже фиксирует исходный baseline `28.11.2026`, от которого отталкивались волны `B1–B8`. Актуальный прогресс (закрытие `rawHttpRoutes` в `routes/**`, `DENTE_STRICT_TENANT_DB_TRAP`, `ROT-014`, `OpenAPI 3.1 SDK`, `V3-B1/B2`) см. в шапке выше и в `02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md`.

Несмотря на впечатляющие результаты Волн 0–10, переход от «технически вычищенного MVP» к неубиваемой коммерческой платформе DENTE 1.0+ упирается в **реальные незавершённые полумеры и структурные архитектурные дефекты**, подтверждённые прямым замером кода на диске:

| Метрика / Срез | Текущее живое значение (`28.11.2026`) | Почему это стратегическая проблема (не мелочь!) |
|---|---|---|
| **Объём кодовой базы API + Shared** | `2 195` prod TS файлов в `apps/api/src` (**243 файла > 500 строк**, макс. `1 349L`), `1 121` файл в `packages/shared`, `1 929` файлов в `scripts/` | Крайне высокий когнитивный порог и риск регрессий при изменении ядра. Ряд критических сервисов (`lanNetwork.ts` 1349L, `syncClinicalHandlers.ts` 1084L, `MdlpDisposalService.ts` 976L, `lanMeshService.ts` 965L) остаются монолитами. |
| **Недоделанная миграция на `routeFactories`** | **`1 106`** вызовов фабрик, НО из них **`780` (70.5%) — `defineStreamRoute`** (**`651` с `permission: "public"`** и **`769` без `runReadTx`/`runWriteTx`**!), всего `82` `defineTenantQuery` + `124` `defineTenantMutation` (из них лишь `3` с Zod `bodySchema`); **плюс `336` сырых маршрутов в `69` файлах** (`67` с заплаткой `tenantTxSelfManaged: true`) | Массовый перевод на `routeFactories` был выполнен формальной обёрткой в `defineStreamRoute(permission: "public")` в обход декларативного RBAC и `READ ONLY`/`READ WRITE` контракта фабрик, а 336 маршрутов (включая `fiscal/receiptRoutes`, `cashbox/shiftLifecycleRoutes`, `cashbox/balanceRoutes`, `auth/loginRoutes`, `telegram/webhookIngress`, `imaging/studiesRegistration`) вообще не переведены! |
| **Split-Brain Auth/RBAC периметра** | **`313` импортов** старого `accessGuard.ts` vs **`4` импорта** `unifiedAuthPerimeter.ts`; `requireSuperadmin` пропускает `owner` при отсутствии `DENTE_SUPERADMIN_SECRET` (`accessGuard.ts:175-181`); `112` вызовов `withSuperuserBypass` | Фактически единый периметр не внедрён; в SaaS есть риск эскалации `owner -> superadmin`, а 112 блоков с выключенным RLS расширяют поверхность cross-tenant IDOR. |
| **Устаревший `withTenantCtx` (Write TX by default)** | **`280` prod-файлов** всё ещё вызывают `withTenantCtx` (против `230` `withTenantReadCtx` и `222` `withTenantWriteCtx`) | Каждый верхнеуровневый вызов `withTenantCtx` (`rls.ts:451`) делегирует в `withTenantWriteCtx` (открывает `READ WRITE` TX с XID и нагрузкой на WAL/MVCC), даже на чистых `SELECT`. |
| **Раздутая поверхность API без OpenAPI** | **`1 221` `/api/*` маршрут** (+138 не-`/api`), **`~560` (~46%) не вызываются фронтендом**; **`64` `/api/v1/*`** с **`19` парами дублей** (`/api/v1/X <-> /api/X`) + 4-кратный маунт `inventoryRoutes`; **`0` OpenAPI / response JSON Schema** | 4 несовместимых формата JSON-ответа, дублирующие алиасы и мёртвые ветки расширяют поверхность атак и ломают предсказуемость контрактов. |
| **Катастрофа производительности и атомарности в `idempotencyPlugin.ts`** | **5–6 отдельных PG-транзакций (с `fsync` на HDD)** на КАЖДУЮ мутацию + двойная запись в `idempotency_keys` И `sync_idempotency_records` + **0 фоновой очистки БД** | 1) На 5400 RPM HDD 6 транзакций на 1 клик врача/кассира — убийца латентности и износа диска; 2) Краш между TX мутации и TX `onSend` оставляет `in_flight`, который через 60с перезахватывается и **повторно списывает деньги/создаёт дубль**; 3) Таблицы с полными JSONB-телами ответов растут бесконечно; 4) `sync_idempotency_records` хардкодит `entityKind: "payment"` для всех запросов! |
| **Отсутствие PG18 pool-таймаутов** | `statement_timeout` найден в **1 файле** (`tenantSnapshotSerializer.ts:210`), `lock_timeout` и `idle_in_transaction_session_timeout` — **0 раз** в `db/client.ts` | `hddPerformanceConfig.ts:21` объявляет `HDD_STATEMENT_TIMEOUT_MS = 20_000`, но `db/client.ts:80-86` его **НЕ передаёт** в `pg.Pool`! На пуле из 5 слотов на HDD 5 зависших отчётов навсегда вешают всю клинику (а `PoolWatchdog` сам использует этот же забитый пул и не может прибить висящие транзакции!). |
| **Глобальный `bodyLimit: 1 GiB` в Fastify** | `apps/api/src/serverModules/index.ts:61`: `bodyLimit: 1024 * 1024 * 1024` | Любой JSON/text маршрут на ПК с 4 ГБ ОЗУ принимает до 1 ГБ в RAM одним запросом (тривиальный OOM/DoS вектор). |
| **Двойной учёт возвратов в P&L, остаток `*Rub` и отсутствие закрытия периодов** | `financialPnl.ts:313-332` учитывает возвраты 2×; **`36` `numeric(*_rub)` колонок** (`ROT-015` Эшелон 2); **`0` закрытия финансовых периодов**; строковые `[ref:]`/`[invoice:]` вместо FK; хардкод `usn_income` в возвратах 54-ФЗ | Реальное искажение управленческой прибыли в 2× на возвратах, возможность править закрытый и сданный в 1С месяц задним числом, штрафной риск ФНС по тегу СНО 1055. |
| **SQL-миграции, индексы и гонка `migrate.ts`** | **`297` `.sql` файлов** (`0000` на `0204` + `181` legacy + `114` инкрементальных `0205..0308`); **0 `pg_advisory_lock`** в `migrate.ts`; **`0` партиций**; **`0` `pg_trgm` индексов** на `patients`; **`25` `OFFSET` запросов** | DDL-гонка при старте 2 инстансов; Seq Scan при поиске пациента по последним 4 цифрам телефона; index bloat на HDD (`appointments` 16, `cash_operations` 13); неограниченный рост `audit_events` и `idempotency_keys`. |
| **Зоопарк очередей, ИИ под 152-ФЗ и 0 Circuit Breakers** | **`55` queue/worker файлов**, **`18` `setInterval`**, **`0` Circuit Breakers**; **`193` AI/Speech файла** шлют данные в США **без `AiPrivacyFirewall` (деперсонализации ПДн)** и с **`0` учётом/квотами токенов** | Прямое нарушение ст. 10/12 152-ФЗ (трансграничная передача специальных категорий ПДн) и ст. 13 323-ФЗ; риск неконтролируемых расходов API в SaaS и каскадного зависания при падении ЕГИСЗ/МДЛП/Сбера. |
| **Нерабочая сборка Electron `.exe`, 0% DPAPI и слепой Auto-Updater** | `electron-builder.json:18-31` НЕ упаковывает `node_modules` API, `drizzle/*.sql` и бинарники PG18; **`0` использования `safeStorage` (DPAPI)**; `startupTimeoutMs = 3000ms` (HDD падает!); `embedded-postgres:^18.4.0-beta.17` в корневом `package.json` | Текущий `.exe` не запустится на чистом ПК клиники; секреты ожидаются в открытом `process.env`; автообновление делает `quitAndInstall()` без бэкапа и остановки PG18. |
| **Ограниченный `CloudRelayClient` и 0% SaaS Licensing** | `cloudRelayClient.ts:97-105, 487-547` (только лаборатория + booking, Base64 в RAM); **0% серверного Edge Relay**, **0% тарифов/лицензий** | Невозможно подключить портал пациента, ботов, СБП-вебхуки и мобильного врача к локальной клинике за CGNAT без OOM и без коммерческой плоскости лицензирования. |

---

### 0.3. Восемь глобальных архитектурных разрывов до DENTE 1.0+

> **Главный стратегический диагноз CTO:**
> Сегодня бэкенд DENTE CRM представляет собой **богатейший, но перегруженный и неравномерно зрелый вертикальный монолит** (196 таблиц, 1 221 эндпоинт, 2 195 файлов API), в котором отдельные ядровые механизмы уже выполнены на уровне Senior/Staff (`schemaBackupRegistry.ts`, `rls.ts`, `resilientTransaction.ts`, `moneyTypeParsers.ts`, `TaskQueueService` SKIP LOCKED, `resolveOdontogramToothConflict`), но **системные стыки между доменами** всё ещё работают по логике «MVP на одном компьютере»:
> 1. **Стык БД и долгоживущей эксплуатации (1–5 лет, Раздел 1):** нет пул-таймаутов (`statement_timeout`/`lock_timeout`/`idle_in_transaction_session_timeout`) и самоблокируется `PoolWatchdog`; нет `pg_advisory_lock` в `migrate.ts`; нет `pg_trgm` на `patients`, партиционирования `audit_events` и TTL-чистки `idempotency_keys`; 36 `*Rub` колонок и 25 `OFFSET`-запросов; DR-бэкап `DENTETB2` не страхует медиа/DICOM/PDF, не проверяет `migrationHead` и не делает `fsync`.
> 2. **Стык HTTP-периметра и транзакций (Раздел 2):** 336 сырых маршрутов + 651 `defineStreamRoute(permission:"public")` + 280 файлов с `withTenantCtx` + 6-транзакционный неатомарный `idempotencyPlugin` (Гнилое Зерно с окном double-spend!) + глобальный `1 GiB` `bodyLimit` + ~560 невызываемых маршрутов и 0 OpenAPI/SDK.
> 3. **Стык денег, клиники и налогов (Раздел 3):** двойной учёт возвратов в `financialPnl.ts` (занижение прибыли в 2×!), 0 закрытия финансовых периодов (`accounting_periods`), мутация исторических `cash_operations` при пересчёте ЗП, доверие клиентским суммам в `closeSettlementHandler` при 0 услугах, строковые `[ref:]`/`[invoice:]` вместо FK, хардкод СНО `usn_income` в возвратах 54-ФЗ, риск двойного Z-отчёта, отсутствие реестров ДМС/актов МЭЭ и автоматического `LedgerIntegrityReconciler`.
> 4. **Стык Offline-First, LAN Mesh и Split-Brain (Раздел 4):** офлайн-платежи вставляются в `payments` в обход `processCashboxPayment` (теряя кассу, счёт, BOM и чеки 54-ФЗ!), нет детекции пересечения слотов расписания при офлайн-реконнекте, курсор `pullChanges` пропускает правки `appointments`/`patient_invoices` и игнорирует `sync_tombstones`, в `lanMeshService` захардкожен `schemaVersion=182` + in-memory ring buffer сгорает при ребуте, 4 конкурирующих CRDT-движка без HLC, а `wsBroker` не работает между репликами и не рвёт сокет при logout.
> 5. **Стык фоновых демонов, очередей и ИИ под 152-ФЗ (Раздел 5):** 8 независимых подсистем очередей и 14+ фоновых лупов в одном HTTP-процессе на 5 слотах PG при `0` Circuit Breakers и `0` единой консоли DLQ; **критический юридический блокер** — 193 файла ИИ/голоса отправляют данные на зарубежные LLM/STT без `AiPrivacyFirewall` (деперсонализации ПДн/DICOM) и без учёта/квот токенов.
> 6. **Стык коммерческой доставки — Electron `.exe`, Hybrid Cloud и SaaS (Раздел 6):** `electron-builder.json` не упаковывает `node_modules` API, `drizzle/*.sql` и бинарники PG18; `startupTimeoutMs = 3s` убивает запуск на HDD; `0` Windows DPAPI (`safeStorage`); `quitAndInstall()` без пре-миграционного бэкапа и остановки PG18; `CloudRelayClient` ограничен лабораторией и буферизует Base64 в RAM без серверной части `apps/cloud-relay`; 0% SaaS Licensing.
> 7. **Стык 152-ФЗ / ФСТЭК-21 и Observability (Раздел 7):** Split-Brain авторизации (`313` `accessGuard.ts` vs `4` `unifiedAuthPerimeter.ts`) + эскалация `owner -> superadmin`; `112` вызовов `withSuperuserBypass`; двойной `JSON.parse` в `medicalSecrecyWarden.ts`; отсутствие ротации ключей (`KeyRing kid`) и хэш-цепочки `audit_events`; неработающий `dbQueryCount = 0`, слепой к 6 очередям `ServerHealthWatchdog` и отсутствие быстрого экспорта Sanitized Support Diagnostics Bundle.
> 8. **Стык управляемости эволюции — Мастер-план Волн B1–B8 (Раздел 8):** 3 эшелона (Tier 1 Release 1.0: `B1, B2, B3, B6`; Tier 2 Operational & 152-FZ Scale: `B4, B5, B7`; Tier 3 Commercial Ecosystem: `B8`), граф зависимостей Mermaid, непересекающиеся границы владения файлами, анти-косячные инварианты и жёсткие машинные DoD-гейты.


---

## Раздел 1. PostgreSQL 18, схема данных, масштабирование 1–5 лет, 4 ГБ ОЗУ/HDD и DR

### 1.1. Состояние ядра PostgreSQL 18 на `2026-11-28`

Проверена живая конфигурация БД (`apps/api/src/db/client.ts`, `rls.ts`, `migrate.ts`, `resilientTransaction.ts`, `poolWatchdog.ts`, `hddPerformanceConfig.ts`, `moneyTypeParsers.ts`, `schemaBackupRegistry.ts`, `tenantSnapshotSerializer.ts`, `streamingSnapshotRestorer.ts`, `apps/api/drizzle/*`).

**Инвентарь живой схемы:**
- **196** таблиц (`pgTable`) в **79** файлах `apps/api/src/db/schema/**`.
- **297** SQL-файлов в `apps/api/drizzle/*.sql`: `0000_canonical_baseline.sql` (436 КБ, срез до миграции `0204`), **181** старый файл `0001..0204` (оставленный рядом в репозитории) и **114** инкрементальных миграций `0205..0308`.
- **0** партиционированных таблиц (`PARTITION BY` отсутствует в DDL; единственное совпадение в `0307` — оконная функция дедупликации).
- **25** живых запросов с `OFFSET` (`apps/api/src/db/patientsQueryModules/patientSearchCore.ts:304`, `db/inventoryQuery.ts:107,190,548`, `routes/documents/query.ts:184`, `routes/outbox/outboxQueries.ts:149`, `services/tasks/TaskQueueService.ts:645`, `routes/sync/syncAdministrativeHandlers.ts:139,252`, `routes/export.ts:259` и др.).
- **36** живых денежных колонок `numeric(*_rub)` в центральных таблицах (остаток `ROT-015` Эшелон 2).

---

### 1.2. Критические структурные дефекты уровня БД

#### Дефект DB-1 [P0 — Риск зависания клиники на HDD]: Полное отсутствие пул-таймаутов PG18 и самоблокировка `PoolWatchdog`
- **Факты в коде:**
  - `apps/api/src/lib/hddPerformanceConfig.ts:21,135` декларирует `HDD_STATEMENT_TIMEOUT_MS = 20_000` и возвращает `statementTimeoutMs`, однако **`apps/api/src/db/client.ts:80-86` вообще НЕ передаёт в `new pg.Pool(...)` ни `statement_timeout`, ни `lock_timeout`, ни `idle_in_transaction_session_timeout`**.
  - По всему `apps/api/src` `statement_timeout` выставляется ровно **в одном месте** (`tenantSnapshotSerializer.ts:210` для бэкапа); `lock_timeout` и `idle_in_transaction_session_timeout` не заданы нигде (`0` вхождений).
  - `apps/api/src/db/poolWatchdog.ts:328-349` пытается компенсировать это через `setInterval` каждые 10 секунд (`terminateHungIdleTransactions`), но делает `SELECT pg_terminate_backend($1)` **через тот же самый `this.targetPool` (`poolWatchdog.ts:328,346`)!** Если на ПК с HDD (`max: 5` слотов) 5 запросов повисли в `idle in transaction` или в долгой блокировке `FOR UPDATE`, **watchdog встаёт в очередь `waitingCount` за слотом и не может выполнить `pg_terminate_backend`** — клиника встаёт колом до перезапуска службы.
  - `apps/api/src/db/client.ts:28-32` глобально мутирует прототип `(BigInt.prototype as ...).toJSON = function () { return Number(this); }`, что молча теряет точность при `> 2^53 - 1` и создаёт скрытый побочный эффект импорта.
- **Обязательное целевое решение (Волна B1):**
  1. Настроить нативные PG18-таймауты на уровне каждого соединения пула через `options` в `new pg.Pool(...)` (`apps/api/src/db/client.ts:80-86`):
     ```ts
     // apps/api/src/db/client.ts
     const statementTimeoutMs = isLowSpecMode ? 20_000 : 15_000;
     const lockTimeoutMs = 5_000;
     const idleInTxTimeoutMs = 25_000;
     const pgOptions = [
       `-c statement_timeout=${statementTimeoutMs}`,
       `-c lock_timeout=${lockTimeoutMs}`,
       `-c idle_in_transaction_session_timeout=${idleInTxTimeoutMs}`,
     ].join(" ");
     export const pool = new pg.Pool({
       connectionString: requireDatabaseUrl(),
       max: poolMax,
       idleTimeoutMillis: 30_000,
       connectionTimeoutMillis: 5_000,
       options: pgOptions,
     });
     ```
  2. Для законных длинных операций (миграции, `restoreNdjsonSnapshotStreamToPg`, тяжёлый экспорт/отчёт) явно выставлять `SET LOCAL statement_timeout = '300000'` (или `'0'` только для `migrate.ts` и выделенного `pg.Client` в `streamingSnapshotRestorer.ts:345`!).
  3. В `PoolWatchdog` при `waitingCount > 0` открывать **выделенный аварийный 1-разовый `new pg.Client()`** для диагностики/терминации зависших PID, а не ждать слот из забитого `targetPool`.
  4. **Функциональный предохранитель для исполнителей:** при включении `lock_timeout = 5000` PG начнёт возвращать код `55P03` (`lock_not_available`). Добавить `55P03` в `RETRYABLE_PG_CODES` (`resilientTransaction.ts:30-35`) для коротких ретраев с backoff и настроить маппинг `57014` (`query_canceled`) в HTTP `504 Gateway Timeout` с понятным сообщением врачу, а не `500 Internal Server Error`.

#### Дефект DB-2 [P0 — Риск краха SaaS/Electron]: DDL-гонка в `migrate.ts` и полусквошенная история из 297 миграций
- **Факты в коде:**
  - `apps/api/src/db/migrate.ts:135-315` выполняет `CREATE TABLE IF NOT EXISTS _dente_migrations` и прогон `.sql` файлов **без `pg_advisory_lock`**. При старте двух реплик в облаке (Kubernetes/Docker rolling update) или двойном рестарте Electron supervisor оба процесса одновременно выполняют DDL -> падение с `42P07` / `40P01` и полуприменённой схемой.
  - `migrate.ts:28-29` держит `SQUASHED_THRESHOLD = 204` (`0000_canonical_baseline.sql` = 436 КБ). При этом: (а) все 181 файл `0001..0204` всё ещё лежат в `apps/api/drizzle/`; (б) на новой клинике сначала создаются 24 уже мёртвые таблицы и `*Rub` колонки из `0000`, а затем 114 инкрементальных файлов (`0205..0308`) их правят и сносят!
  - Корневой `package.json` до сих пор держит `"embedded-postgres": "^18.4.0-beta.17"`, противореча `DATABASE.md` и создавая риск конфликта при `npm ci` и сборке Electron.
- **Обязательное целевое решение:**
  1. В `apps/api/src/db/migrate.ts` обернуть весь цикл `runMigrations()` в транзакционно-сессионную блокировку `SELECT pg_advisory_lock(hashtext('dente_schema_migrations_v1'))` с гарантированным `pg_advisory_unlock` в `finally`, и явным `SET statement_timeout = '0'` и `SET lock_timeout = '30000'` на клиенте мигратора.
  2. После закрытия 2-го эшелона `ROT-015` (см. DB-4) выполнить **Release 1.0 Canonical Squash** (поднять `0000_canonical_baseline.sql` до `0315+` из живого `pg_dump --schema-only`, поднять `SQUASHED_THRESHOLD` и перенести исторические `0001..0315` в архив `apps/api/drizzle/_archive/`, сохранив совместимость с существующими БД через проверку `EXISTS _dente_migrations`!).
  3. Удалить `"embedded-postgres"` из корневого `package.json` (если ни один живой скрипт его не импортирует — предварительно проверить `git grep embedded-postgres`).

#### Дефект DB-3 [P1 — Деградация за 1–5 лет и HDD Write Amplification]: Избыточные B-tree индексы, отсутствие `pg_trgm` на ФИО/телефоне и непартиционированные растущие таблицы
- **Факты в коде (масштаб клиники за 5 лет: ~15 000–50 000 пациентов, ~150 000 приёмов, ~400 000 платежей/проводок, ~2 000 000–10 000 000 строк `audit_events` и `idempotency_keys`):**
  1. **Index Bloat на HDD (Write Amplification):**
     - `appointments`: **16** активных индексов!
     - `cash_operations` (`apps/api/src/db/schema/finance.ts:204-235`): **13** активных индексов на одну транзакционную таблицу, включая полностью избыточные префиксные дубли: `cash_operations_org_idx (organization_id)` покрывается `cash_operations_org_created_at_idx (organization_id, created_at)`; `cash_operations_org_patient_idx (organization_id, patient_id)` покрывается `cash_operations_org_patient_created_idx (organization_id, patient_id, created_at)`; `cash_operations_created_at_idx (created_at)` без `organization_id` неэффективен под RLS!
     - `patients` (`patientIndexes.ts:25-32`): одновременно `idx_patients_org_created (organization_id, created_at ASC)` И `idx_patients_org_created_desc (organization_id, created_at DESC)` — в PostgreSQL B-tree сканируется в обе стороны с одинаковой скоростью, второй индекс — чистый дубль!
     - `payments` (`billingPaymentsAndFiscalSchema.ts:94-110`): `payments_patientId_idx (patient_id)` и `idx_payments_org_patient (organization_id, patient_id)` полностью избыточны при наличии `idx_payments_org_patient_created (organization_id, patient_id, created_at)`.
     - На 5400 RPM HDD каждый лишний B-tree индекс кратно увеличивает количество random write IOPS и вымывает рабочие страницы из `shared_buffers` (на ПК с 4 ГБ ОЗУ `shared_buffers` = 256–512 МБ!).
  2. **Поиск пациентов по фрагменту телефона/фамилии без `pg_trgm`:**
     - `0000_canonical_baseline.sql` включает `CREATE EXTENSION IF NOT EXISTS "pg_trgm"`, но `patientIndexes.ts:33-36` использует только `to_tsvector('russian', full_name || ' ' || phone)`. Поиск по последним 4 цифрам телефона (`9991234` / `1234`) или префиксу/опечатке фамилии (`Петр` / `Ивнов`) через `ILIKE '%...%'` не использует `tsvector` и скатывается в Seq Scan по всей таблице `patients`.
     - **Решение:** добавить `CREATE INDEX CONCURRENTLY idx_patients_fullname_phone_trgm ON patients USING gin ((lower(coalesce(full_name,'')) || ' ' || coalesce(phone,'')) gin_trgm_ops)` (или раздельную нормализованную колонку `phone_digits` + trigram GIN) и отказаться от `OFFSET` в `patientSearchCore.ts:304` в пользу keyset `(created_at, id)`.
  3. **Неограниченный рост 4 «мусорных/журнальных» таблиц (`0` партиций, `0` ретеншна):**
     - `idempotency_keys` и `sync_idempotency_records` хранят полные JSONB-ответы API и **никогда не очищаются фоновым кроном** (`cleanupHits` подтверждает 0 задач очистки!). За 1 год активной клиники это сотни тысяч строк и гигабайты TOAST на HDD.
     - `audit_events` (`apps/api/src/db/schema/system.ts`) — WORM-таблица (запрещён `DELETE`), на ней **нет индекса `(organization_id, entity_type, entity_id, created_at DESC)`** (поиск истории конкретной карты пациента/счёта делает range-scan по всей организации!) и **нет декларативного партиционирования по `created_at` (поквартально / помесячно)** с холодной выгрузкой старых партиций (>3 лет) в зашифрованный архив `DENTE_AUDIT_ARCHIVE` (требование 152-ФЗ и скорости VACUUM).
     - `communication_events` / `communication_outbox` / `webhook_events`: нет политики ретеншна/архивации завершённых событий старше 180–365 дней.
  4. **Живой `OFFSET` на 25 точках (`O(N)` деградация):**
     - `patientSearchCore.ts:304`, `inventoryQuery.ts:107,190,548`, `documents/query.ts:184`, `outboxQueries.ts:149`, `TaskQueueService.ts:645`, `syncAdministrativeHandlers.ts:139,252`, `export.ts:259` и др. Особенно опасно `export.ts:259` и `syncAdministrativeHandlers.ts:139,252`: на больших выгрузках и синках `OFFSET` пропускает или дублирует строки при конкурентных вставках и квадратично нагружает диск.
     - `hddPerformanceConfig.ts:246-291` сам экспортирует анти-паттерн `queryInChunks`/`streamQueryChunks` на `OFFSET` — его необходимо переписать на keyset `(created_at, id)` и пометить старую сигнатуру `@deprecated`.

#### Дефект DB-4 [P1 — Финансовый дрейф схемы]: Остаток 36 колонок `*Rub` (`ROT-015` Эшелон 2) и хаос `bigint mode: "number"` vs `mode: "bigint"`
- **Факты в коде:**
  - В 7 ключевых файлах схемы всё ещё живут **36 реальных `numeric(*_rub)` колонок**:
    - `billingInvoicesSchema.ts:37,61` — в `patient_invoices` одновременно **ТРИ** колонки суммы: `total_rub`, `total_amount_rub` И `total_price_kopecks`! Плюс в `doctor_commissions:120-132` — дубли `user_id`/`doctor_id` и `commission_percent`/`commission_pct`.
    - `billingPaymentsAndFiscalSchema.ts:55` (`payments.amount_rub` рядом с `amount_kopecks`).
    - `finance.ts:43,93,99,101,107,182,184,186,253,255,258,262,311` (**13** колонок `*_rub` с `mode: "number"` в `cash_boxes`, `cash_box_shifts`, `cash_operations`, `installment_contracts`, `installment_tranches`!).
    - `clinical/treatmentPlans/treatmentPlanItemsTable.ts` & `treatmentPlansTable.ts` (**12** колонок `*_rub`!).
    - `clinical/clinicalRulesModules/clinicalStopFactorsTables.ts:62,111,117,133` (**4** ДМС-колонки: `annual_limit_rub`, `max_coverage_rub`, `used_amount_rub`, `franchise_fixed_rub` — без копеечных аналогов!).
    - `clinical/documents/generatedDocumentsTable.ts:44` (`total_amount_rub`).
    - `inventory/inventoryItemsTable.ts:50` & `inventoryTransactionsTable.ts:101,165` (`unit_cost_rub`, `cost_rub`).
  - Внутри ОДНОЙ таблицы `cash_operations` (`finance.ts:183-187`) смешаны `amountKopecks: bigint({ mode: "number" })` и `balanceBeforeKopecks: bigint({ mode: "bigint" })`; в `installment_tranches` (`finance.ts:312-313`) — `amountKopecks: bigint({ mode: "bigint" })` и `paidAmountKopecks: bigint({ mode: "number" })`. Это системный генератор `TypeError: Cannot mix BigInt and other types` и багов при сериализации JSON.
- **Обязательное целевое решение:**
  - Утвердить единый стандарт `ROT-015 Эшелон 2`: все суммы в БД — **только `BIGINT` (`*_kopecks`)**, стандартный Drizzle mode для денег — `bigint("...", { mode: "number" })` (в JS `Number.MAX_SAFE_INTEGER` = `90 триллионов ₽`), а для системных 64-битных последовательностей (`sync_change_log.seq_id`, `mode: "bigint"`) обязательна явная сериализация через `safeJson.ts` **без глобальной мутации `BigInt.prototype.toJSON`**!
  - Закрывать 2-й эшелон строго поэтапно (1. добавить недостающие `*_kopecks` в ДМС/документы/склад + backfill SQL; 2. переключить 100% чтений/записей и отчётов `cronAnalyticsWorker.ts` на `*_kopecks`; 3. `DROP COLUMN *_rub` + `check:migration-drift = 0`).

#### Дефект DB-5 [P1 — Неполнота DR клиники]: `DENTETB2` не бэкапит медиа/DICOM/PDF, не сверяет `migrationHead` и не делает `fsync` перед `rename`
- **Статус базового ядра:** `schemaBackupRegistry.ts`, `tenantSnapshotSerializer.ts` и `streamingSnapshotRestorer.ts` — **`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ ЛОМАТЬ]`**.
- **Четыре реальных пробела коммерческого DR:**
  1. **Потеря снимков и документов при смерти HDD:** `DENTETB2` архивирует 100% строк PostgreSQL, но **0 байт бинарного хранилища** (рентген DICOM/КЛКТ, фотопротоколы, STL-сканы, подписанные PDF-договоры/ИДС). После восстановления БД на новом ПК таблицы `imaging_studies` и `patient_attachments` будут указывать на несуществующие файлы.
     - **Архитектура решения (`DENTE Media Vault Sync` + Selectel/Yandex S3 Lifecycle):** НЕ запихивать гигабайты КЛКТ в один `.dentalbackup` (это убьёт 5400 RPM HDD и V8!). Разделить DR на 2 контура: (а) **Hot DB Snapshot (`DENTETB2`)** — ежедневно/перед миграцией (**исключая** публично перекачиваемые веса On-Demand STT из `app_data/models/stt/` и `model_manifest_cache.json`!); (б) **Content-Addressable Media Sync (SHA-256 manifest + инкрементальная репликация блобов)** — манифест хешей всех файлов клиники пишется в шифрованный локальный vault (USB-диск / NAS, AES-256-GCM с ключом клиники) **и/или** в российский S3 (`Selectel / Yandex Cloud` `storage_tier: standard -> cold/ice` для старых КЛКТ `>180 дн.`, бюджетная спецификация в [`GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md §2.4`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md)), дозаливая только новые блобы с `concurrency = 1` на HDD.
  2. **Отсутствие регулярной самопроверки восстановимости (`Nightly Restore Drill`):** бэкап, который ни разу не проверялся тестовым восстановлением, считается битым. Серверный cron раз в неделю (или после ночного `DENTETB2`) в изолированной временной БД/dry-run проверяет `AuthTag`, `migrationHead`, целостность FK и битовых контрольных сумм медиа-манифеста и отправляет телеметрию `last_restore_drill_ok` / `last_restore_drill_at` в `fleet_nodes` (`V3-B5`), а владельцу в «Настройках -> Бэкапы» честно показывает зелёный/красный статус последнего тестового восстановления.
  3. **Отсутствие проверки `migrationHead` в `streamingSnapshotRestorer.ts:398-408`:** `tenantSnapshotSerializer.ts:229` пишет `migrationHead`, но реставратор его игнорирует. Нужно сравнивать `frame.migrationHead` с текущей головой `_dente_migrations`: если архив новее схемы БД — жёсткий отказ с понятной инструкцией «Обновите DENTE перед восстановлением»; если архив старше — разрешать восстановление только при прохождении schema-compatibility check (все колонки архива присутствуют или маппятся).
  4. **Риск 0-байтового бэкапа при отключении питания на Windows HDD (`tenantSnapshotSerializer.ts:363-364`):** после `fsp.appendFile(partPath, authTag)` обязательно открывать дескриптор, вызывать `await fh.sync()` (`FlushFileBuffers` на Windows) и только потом `await fsp.rename(partPath, finalPath)`. Также в `streamingSnapshotRestorer.ts:345` явно выставить `SET LOCAL statement_timeout = '0'` и `SET LOCAL lock_timeout = '30000'`, чтобы новый глобальный `statement_timeout` пула не оборвал восстановление большой клиники на середине.

#### Дефект DB-6 [P2 — Надёжность `clinicalQuery.ts`]: Живой in-memory fallback `DENTAL_STATE_PERSISTENCE === "off"`
- `apps/api/src/db/clinicalQuery.ts:20-22,84-88` и его `withTenantCtx` (write TX на `SELECT`) до сих пор держат аварийный переключатель на `sampleData.js` и мок-детектор `hasDirectDbMocks()` прямо в боевом слое запросов. Перевести чтения на `withTenantReadCtx` и запретить `DENTAL_STATE_PERSISTENCE=off` в production (fail-fast при старте сервера).

```mermaid
flowchart LR
  subgraph PG18["PostgreSQL 18 (4GB RAM / 5400 RPM HDD)"]
    Pool["pg.Pool (max:5 HDD / 10 SSD)<br/>+ statement_timeout=20s<br/>+ lock_timeout=5s<br/>+ idle_in_tx=25s"]
    Hot["Hot Tables (Trimmed Indexes)<br/>patients (+pg_trgm)<br/>appointments, payments, cash_operations"]
    Part["Partitioned & TTL Tables<br/>audit_events (Quarterly PART)<br/>idempotency_keys (TTL 24h purge)"]
    Mig["migrate.ts<br/>pg_advisory_lock + v1.0 Squash"]
  end
  subgraph DR["2-Contour Commercial DR"]
    Snap["Contour A: DENTETB2 DB Snapshot<br/>(fsync + migrationHead check)"]
    Media["Contour B: Content-Addressable<br/>Media/DICOM Incremental Vault"]
  end
  Pool --> Hot
  Pool --> Part
  Mig --> PG18
  PG18 --> Snap
  Media --> DR
```

### 1.3. Анти-косячная памятка для агентов-исполнителей (Раздел 1)
- **НЕ ТРОГАТЬ** `schemaBackupRegistry.ts` Tarjan/Kahn/deferredNullableColumns алгоритм и **НИКОГДА** не возвращать `SET session_replication_role = 'replica'` (ломает non-superuser с `42501`).
- **НЕ УДАЛЯТЬ** `0000_canonical_baseline.sql` без синхронного обновления `SQUASHED_THRESHOLD` и проверки на **обоих** сценариях: (а) пустая БД с нуля и (б) апгрейд существующей БД с уже заполненной `_dente_migrations`.
- При включении `statement_timeout` на `pg.Pool` **ОБЯЗАТЕЛЬНО** прописать `SET LOCAL statement_timeout = '0'` (или расширенный лимит) в `migrate.ts`, `streamingSnapshotRestorer.ts`, `tenantSnapshotSerializer.ts` и тяжёлых экспортных стримах — иначе бэкап/восстановление большой клиники упадёт ровно на 20-й секунде!
- При переключении `bigint({ mode: "bigint" })` -> `bigint({ mode: "number" })` проверять все `0n` дефолты и `BigInt(...)` арифметику в затронутых файлах и прогонять таргетный `tsc` на `apps/api`.


---

## Раздел 2. Поверхность API (1 221 маршрут), контракты, финализация `routeFactories` и пересборка Idempotency

### 2.1. Рентген живой поверхности API (`2026-11-28`)

Живой AST-разбор через `scripts/lib/route-topology.mjs` и прямое сканирование `apps/api/src/routes/**` (`1 053` файла) выявили 4 системные аномалии, которые делают дальнейший рост API без рефакторинга неуправляемым:

1. **Иллюзия завершения миграции на `routeFactories` (Волна 8 — классическая полумера):**
   - Из **1 106** вызовов фабрик:
     - `defineStreamRoute`: **780** (`70.5%` — 344 `GET` и 435 мутаций!), причём **`769` из `780` вообще НЕ вызывают переданные `runReadTx`/`runWriteTx`** и **`651` из `780` выставляют `permission: "public"`**, полностью обходя декларативный RBAC фабрики и вручную дёргая старые гарды внутри handler (эталонный пример — `apps/api/src/routes/audit.ts:80-86,175-182,350-361`)!
     - `defineTenantQuery` (`READ ONLY`): всего **82** вызова.
     - `defineTenantMutation` (`READ WRITE`): **124** вызова, из которых только **3** используют декларативный `bodySchema` на уровне фабрики (остальные **77+** парсят тело вручную или неструктурированно).
     - `definePublicRoute`: **104**, `defineWebhookRoute`: **16**.
   - Кроме того, **336 живых маршрутов в 69 файлах** вообще **НЕ переведены на `routeFactories`** — к сырым `app.get/post/put/patch/delete/route` просто приписали `{ config: { tenantTxSelfManaged: true } }` (67 файлов). Среди них критические денежные и системные контуры: `routes/imaging/modules/studiesRegistration.ts` (29), `routes/fiscal/receiptRoutes/index.ts` (20), `routes/integrations/prodoctorov/prodoctorovRouteHandlers.ts` (20), `routes/omnichannelBots/index.ts` (17), `routes/outbox/outboxAndCampaignRoutes.ts` (13), `routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.ts` (11), `routes/smartImports.ts` (11), `routes/messageTemplates.ts` (10), `routes/cashbox/balanceModules/balanceRoutes.ts` (3 — где `GET /balance` к тому же вызывает write-транзакцию `withTenantCtx` на строке `:111`!), `routes/auth/loginRoutes.ts` (5), `routes/telegram/webhookIngress.ts` (4).
   - **280 prod-файлов** продолжают вызывать устаревший `withTenantCtx` (открывающий `READ WRITE` TX с аллокацией XID даже на чтении).

2. **Раздувание и дублирование поверхности маршрутов (`1 221` `/api/*` + `138` non-`/api`):**
   - В `apps/api/src/serverModules/routeRegistrar.ts:247-273` одни и те же плагины смонтированы по 2–4 раза:
     - `inventoryRoutes` смонтирован **4 раза** (`/api/inventory`, `/api/v1/inventory`, `/api/warehouse`, `/api/v1/warehouse`);
     - `treatmentConsumablesRoutes` — **2 раза** (`/api/treatment-consumables`, `/api/v1/treatment-consumables`);
     - `registerPublicBookingRoutes` — **2 раза** (`/api/public/booking`, `/api/public-booking`);
     - `telephonyRoutes` — **2 раза** (`/api/telephony`, `/api/v1/telephony`);
     - `routes/fiscal/receiptRoutes/index.ts:105-126` регистрирует **3 одинаковых пути** для одного фискального чека (`/api/fiscal/receipts`, `/api/finance/receipts`, `/api/billing/fiscalize-receipt`) и **2** для возврата (`/api/fiscal/refund`, `/api/finance/refund`).
   - В реестре **64** `/api/v1/*` маршрута, из которых **19** — точные дубли пар `/api/v1/X <-> /api/X` (сканы, отчёты руководителя, связи пациентов, ЗП, портал врача).
   - **~560 маршрутов (~46% от 1 221)** не имеют прямых вызовов или упоминаний в `apps/web/src` (даже с учётом 127 динамических `unresolvedFetch` и внешних вебхуков — огромный хвост неподключённых/исторических маршрутов: 32 в `/api/clinical`, 31 в `/api/telegram`, 25 в `/api/patients`, 24 в `/api/radiology`, 18 в `/api/v1/telephony`, 16 в `/api/egisz`, 15 в `/api/fiscal`, 14 в `/api/sanpin`).

3. **Контрактный вакуум и хаос форматов ответа (Envelope Chaos):**
   - **0** генерации OpenAPI 3.1 / Swagger (`openapiHits = 0`), **0** декларативных `response` JSON Schema (`responseSchemaHits = 0`) на 1 221 маршруте.
   - По всему API сосуществуют **4 несовместимых формата ответа**: `{ success: true, data: ... }` (37), `{ ok: true, ... }` (86), `{ data: ... }` (5), плоский доменный объект `{ logs }` (98), и даже гибридные дубли `{ success: true, data: balance, balance }` (`balanceRoutes.ts:122`). Из-за этого на фронтенде живут десятки самописных парсеров и `unwrapEnvelope`.

4. **Глобальный DoS/OOM вектор `bodyLimit: 1 GiB` (`apps/api/src/serverModules/index.ts:61`):**
   - `bodyLimit: 1024 * 1024 * 1024` задан глобально на весь Fastify-инстанс! Хотя для файлов в `pluginRegistrar.ts:19-26` уже настроен потоковый `@fastify/multipart` (`fileSize: 256 MiB`), любой обычный JSON-роут принимает до **1 ГБ тела в оперативную память** — один некорректный или злонамеренный запрос мгновенно кладёт Node.js на ПК с 4 ГБ ОЗУ.
   - Кроме того, `apps/api/src/serverModules/index.ts:127-136` глушит `ERR_HTTP_HEADERS_SENT` в глобальном `unhandledRejection` — заплатка, маскирующая реальные баги жизненного цикла ответов.

---

### 2.2. ГНИЛОЕ ЗЕРНО (Мандат 8ak): Катастрофа архитектуры `idempotencyPlugin.ts` (5–6 PG-транзакций на 1 мутацию + Split-Brain Double-Spend!)

> **Вердикт Principal Architect:** Текущий `apps/api/src/plugins/idempotencyPlugin.ts` + `idempotencyModules/idempotencyStorageEngine.ts` — это **Гнилое Зерно**, требующее полного архитектурного перепроектирования, а не косметического тюнинга.

**Что происходит в живом коде на КАЖДЫЙ `POST`/`PUT`/`PATCH`/`DELETE` прямо сейчас:**
1. **`preHandler` (`idempotencyPlugin.ts:213`) — TX №1 (`withTenantCtx` = `READ WRITE`!):** `SELECT` из `idempotency_keys` + `sync_idempotency_records`.
2. **`preHandler` (`idempotencyPlugin.ts:279` -> `idempotencyStorageEngine.ts:214-245`) — TX №2 И TX №3:**
   - TX №2: `INSERT ... in_flight` в `idempotency_keys`;
   - TX №3: отдельный `INSERT` в `sync_idempotency_records` с **захардкоженным `entityKind: "payment"`** даже для создания визита или настройки клиники!
3. **Основной обработчик маршрута — TX №4:** бизнес-мутация (`withTenantWriteCtx` / `withTenantCtx`), где многие модули (касса, авансы, смены) ещё раз вручную проверяют `Idempotency-Key`.
4. **`onSend` (`idempotencyPlugin.ts:343` -> `idempotencyStorageEngine.ts:284-323`) — TX №5 И TX №6:**
   - TX №5: `UPDATE status = 'completed', response_body = ...` в `idempotency_keys`;
   - TX №6: отдельный `UPDATE` в `sync_idempotency_records`.

**Четыре критических последствия:**
- **Убийство 5400 RPM HDD:** 5–6 отдельных `COMMIT` (с синхронным `fsync` WAL) на 1 клик врача/кассира вместо **1 транзакции**.
- **Окно двойного списания (Split-Brain Crash Window):** если сервер/ПК падает или обрывается сеть между **TX №4** (деньги списались, платёж закоммичен!) и **TX №5** (`onSend` не успел обновить `in_flight -> completed`), запись остаётся `in_flight`. Через 60 секунд `reclaimStaleLock` (`idempotencyStorageEngine.ts:335`) удаляет её, и повтор клиента **выполняет TX №4 второй раз**!
- **Бесконечный рост БД:** 0 фоновых задач очистки `idempotency_keys` и `sync_idempotency_records`, а хранятся полные JSONB-ответы.
- **Сырой `new Map` (`idempotencyStorageEngine.ts:40`):** `MAX_IN_MEMORY_CACHE_SIZE = 10_000` вместо `BoundedTtlMap` (и не работает между репликами в облаке).

---

### 2.3. Целевая архитектура HTTP-периметра и Single-TX Atomic Idempotency (Волны B1–B2)

```mermaid
sequenceDiagram
  autonumber
  participant C as Client (Web / Electron / Mobile)
  participant F as Fastify Route Factory (defineTenantMutation)
  participant PG as PostgreSQL 18 (1 Single ACID TX)

  C->>F: POST /api/... + Idempotency-Key: UUIDv7 + Body
  F->>F: 1. Auth + RBAC (unifiedAuthPerimeter) + Zod safeParse (outside TX)
  F->>PG: BEGIN READ WRITE + SET LOCAL app.current_tenant
  F->>PG: INSERT INTO idempotency_keys(org_id, key, req_hash, status='in_flight') ON CONFLICT DO NOTHING
  alt Conflict (Duplicate / Replay)
    PG-->>F: Existing row (completed -> return cached body; req_hash mismatch -> 409; in_flight -> wait/409)
    F->>PG: ROLLBACK (zero business side effects)
    F-->>C: Cached Status + Body (Idempotency-Replayed: true)
  else Claimed in SAME TX
    F->>PG: Execute Business Mutation (uses SAME tx!)
    F->>PG: UPDATE idempotency_keys SET status='completed', status_code=..., response_body=... WHERE org_id=... AND key=...
    F->>PG: COMMIT (Atomic: Business Write + Idempotency Completion committed TOGETHER!)
    F-->>C: Fresh Response + Idempotency-Key
  end
```

**Конкретный TypeScript-контракт пересборки (`apps/api/src/core/routeFactories.ts` + `idempotencyPlugin.ts`):**
1. **Единая таблица `idempotency_keys` (удалить запись в `sync_idempotency_records` из HTTP-плагина!):**
   - `sync_idempotency_records` оставить исключительно за офлайн-шлюзом `/api/sync/*` (если он её использует), полностью убрав двойную запись с хардкодом `entityKind: "payment"` из HTTP-слоя.
   - Убрать глобальные `preHandler`/`onSend` 6-транзакционные перехваты для маршрутов на `defineTenantMutation`: **атомарная идемпотентность переезжает ВНУТРЬ единой транзакции `defineTenantMutation`** (1 `BEGIN` -> `INSERT idempotency_keys ON CONFLICT` -> `handler(tx)` -> `UPDATE idempotency_keys` -> 1 `COMMIT`!).
   - Для `defineStreamRoute` с внешним I/O (фискализация ККТ, LLM, загрузка файла) сохранить явный 2-фазный режим (`claimInFlight` -> external I/O -> `finalizeInSameTx`), но через ту же единую таблицу `idempotency_keys` (без дубля `sync_idempotency_records`, с лимитом размера кэшируемого `response_body <= 64 KB` — тяжёлые экспорты/PDF хранят только метаданные/хэш!).
   - Добавить фоновую очистку в синтаксисе PG18: `DELETE FROM idempotency_keys WHERE id IN (SELECT id FROM idempotency_keys WHERE expires_at < now() LIMIT 1000)` (в PG нет `DELETE ... LIMIT`, батчи по 1000 строк не блокируют HDD) с TTL 24 часа для обычных мутаций и 7 дней для финансовых.
2. **Жёсткое закрытие полумеры `routeFactories` + AST-гейт:**
   - Перевести все **69 файлов (336 маршрутов)** с сырого `app.get/post/...` на типизированные фабрики и **удалить флаг `tenantTxSelfManaged` вообще** (как только счётчик сырых маршрутов = 0).
   - Разгрести **780 вызовов `defineStreamRoute`**:
     - Чистые JSON-чтения (`344 GET`, не стрим и не внешний `fetch`) -> перевести в `defineTenantQuery` (`BEGIN READ ONLY`, 0 аллокации XID).
     - Чистые JSON-мутации (без внешнего I/O и стриминга) -> перевести в `defineTenantMutation` (с реальным `permission`, `bodySchema` Zod и Single-TX Idempotency).
     - **Запретить `permission: "public"` внутри `defineStreamRoute`, `defineTenantQuery` и `defineTenantMutation` на уровне типов TypeScript** (`Exclude<Permission, "public">`)! Для публичных маршрутов существует ровно одна фабрика — `definePublicRoute`, для вебхуков — `defineWebhookRoute`.
   - Заменить `withTenantCtx` в оставшихся **280 файлах** на явные `withTenantReadCtx` / `withTenantWriteCtx` и затем удалить алиас `withTenantCtx`.
3. **Защита от OOM на уровне Fastify (`serverModules/index.ts:61`):**
   - Понизить глобальный `bodyLimit` с `1 GiB` до **`2 * 1024 * 1024` (2 MiB)**!
   - Для конкретных бинарных/импортных/DICOM эндпоинтов выставлять явный route-level `bodyLimit` или использовать потоковый `@fastify/multipart` (`fileSize: 256 MiB`).
4. **Консолидация API-поверхности и контракты:**
   - Ввести политику **1 канонический URL на операцию**: провести ревизию 560 невызываемых маршрутов (отделить живые внешние вебхуки/порталы/DICOMweb от реальных сирот и 19 пар дублей `/api/v1/X <-> /api/X`, 4-кратного `inventoryRoutes`, 3-кратного `/api/fiscal|finance|billing/receipts`), переведя устаревшие алиасы в режим `Deprecation` header -> удаление в 1.0.
   - Подключить генерацию **OpenAPI 3.1** прямо из Zod-схем `routeFactories` (`bodySchema`, `querySchema`, `paramsSchema`, `responseSchema`) с единым каноническим конвертом ошибок `{ error, code, message, correlationId, details? }` и типизированным API-клиентом в `packages/shared` (автогенерация/inference вместо ручного `fetch` + `unwrapEnvelope`).

### 2.4. Анти-косячная памятка для агентов-исполнителей (Раздел 2)
- **НЕ ПЕРЕВОДИТЬ** маршруты с внешним `fetch()` (LLM, Telegram, Сбербанк, ЕГИСЗ, МДЛП, физическая ККТ) или файловыми стримами в `defineTenantMutation` — они обязаны оставаться в `defineStreamRoute` с короткими `runReadTx`/`runWriteTx` ДО и ПОСЛЕ внешнего I/O!
- **НЕ УДАЛЯТЬ** алиасы `/api/v1/*`, `/api/warehouse/*`, `/api/finance/receipts` без предварительного полного grep по `apps/web`, `electron/`, `packages/shared`, мобильному порталу и внешним интеграциям (ProDoctorov, Telegram, Сбер, 1С) + прохода `scripts/check-route-callers.mjs`.
- При переносе идемпотентности внутрь `defineTenantMutation` **СОХРАНИТЬ** обратную совместимость заголовков (`Idempotency-Key` / `X-Idempotency-Key`, ответный `Idempotency-Replayed: true`) и проверку несовпадения хэша тела (`409 IdempotencyKeyPayloadMismatch`).
- При снижении глобального `bodyLimit` до `2 MiB` обязательно проверить маршруты пакетного импорта JSON/миграций, фотопротокола/орто-чекинов и аудио (`routes/migration*.ts`, `routes/smartImports.ts`, `routes/sync/*.ts`, `routes/dicomweb/*`, `routes/photoBridgeRoutes.ts`, `routes/speech*.ts`, `routes/portal/*`) и выставить им явный route-level `bodyLimit` (или перевести на NDJSON/multipart stream).


---

## Раздел 3. Сквозной финансово-клинический и юридический леджер (Аудит целостности)

### 3.1. Что уже работает достойно (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ ЛОМАТЬ]`)

- **10-стадийный кассовый конвейер `processCashboxPayment` (`apps/api/src/routes/cashbox/cashboxPaymentProcessor.ts:1-162`):** корректно изолирован через `withSavepoint` ВНУТРИ родительской транзакции (`try/catch` внутри `runInTx` -> откат всех стадий при ошибке на любой стадии), обрабатывает сплит-тендеры, гарантийные 100% скидки, семейный кошелёк, ДМС Soft Overdraft, списание BOM и буферизацию чека в `fiscal_receipt_queue`.
- **3-фазный паттерн вынесения сетевого I/O ККТ за пределы PG TX** в `receiptSelfCorrectionHandler.ts:124-234` и `shiftCloseHandler.ts:91-128` (правильный принцип — физическая ККТ не держит блокировки PostgreSQL, хотя у `shiftCloseHandler` есть дыра идемпотентности до фазы 2 — см. FIN-5).
- **Сторнирование ведомостей ЗП в `reopenSettlementPeriodInDb` (`payrollSettlementDbQueries.ts:504-622`):** использует `FOR UPDATE` и создаёт компенсирующую проводку (`isStorno: true`), а не удаляет исторические записи.

---

### 3.2. Шесть критических структурных разломов финансового леджера

#### Дефект FIN-1 [P0 — Реальное искажение прибыли в 2×!]: Двойной учёт возвратов и проглатывание ЗП в `financialPnl.ts`
- **Факты в живом коде:**
  1. `apps/api/src/routes/cashbox/refundModules/refundExecutionEngine.ts:208-235` записывает **каждый возврат пациенту** в таблицу `cash_operations` с `operationType: "expense"`, `reasonCode: null`, `metadata: { isRefund: true, ... }`.
  2. `apps/api/src/routes/financialPnl.ts:249-258` сначала **вычитает возвраты из выручки** (`sign = flow.kind === "refund" ? -1 : 1`).
  3. Затем `apps/api/src/routes/financialPnl.ts:313-332` выбирает из `cash_operations` **ВСЕ** строки с `operationType = "expense"` — **НЕ фильтруя `metadata->>'isRefund' = 'true'`, `metadata->>'isAnnulled' = 'true'` и `metadata->>'isStorno' = 'true'`!** В результате каждый возврат на 10 000 ₽ попадает в P&L **второй раз как операционный расход (`reasonId: e.reasonCode || 10` = «Хоз. нужды»)**, занижая прибыль на **20 000 ₽**!
  4. `financialPnl.ts:302-310`: `if (bucket.netKopecks > 0)` молча отбрасывает отделения/кассы, где за период возвратов больше чем выручки, искажая общую выручку.
  5. `financialPnl.ts:455-470`: при ошибке расчёта `doctorPayrollReport` исключение глушится в `catch`, и P&L тихо отдаёт руководителю **`doctorPieceRatePayrollRub = 0`**, рисуя фиктивную сверхприбыль без флага деградации данных.
- **Решение:**
  - Ввести явный `operationType: "refund"` (или жёсткий фильтр `COALESCE(metadata->>'isRefund','false') != 'true' AND COALESCE(metadata->>'isAnnulled','false') != 'true' AND COALESCE(metadata->>'isStorno','false') != 'true'` в `financialPnl.ts:320-327` и в 1С CommerceML!).
  - Сохранять отрицательный нетто-поток в P&L (отдельная строка «Возвраты» и точный `netRevenueKopecks`).
  - При сбое расчёта ФОТ врачей возвращать `payrollDegraded: true` + предупреждение в ответе P&L (или `503`), никогда молчаливый `0`.

#### Дефект FIN-2 [P0 — Отсутствие бухгалтерской неизменяемости]: Ноль защиты закрытых периодов (`Accounting Period Freeze`) и мутация прошлых РКО на месте
- **Факты в живом коде:**
  - По всему `apps/api/src` не существует механизма закрытия финансового периода клиники (`accounting_periods`): после сдачи месяца в 1С, выплаты ЗП врачам и сдачи налоговой отчётности любой сотрудник с доступом к кассе/приёмам может провести возврат, изменить цену услуги или перепровести платёж **задним числом** за закрытый месяц.
  - В `apps/api/src/routes/payrollSettlementDbQueries.ts:351-434` при повторном закрытии ведомости код делает **`UPDATE cash_operations SET amount_kopecks = payoutKop, balance_after_kopecks = ...` прямо по исторической записи РКО**, даже если кассовая смена (`existingOp.shiftId`) уже давно закрыта с Z-отчётом! Цепочка `balance_before_kopecks -> balance_after_kopecks` всех последующих проводок в `cash_operations` навсегда ломается.
  - В `apps/api/src/routes/payrollModules/payrollSettlementHandlers.ts:325-339`: если у врача за период `completedServices.length === 0`, сервер **слепо доверяет суммам из `request.body` (`clientGrossKop`, `clientPayoutKop`, `clientNdflKop`)** и записывает их в `doctor_payroll_statements` (вплоть до автоматического списания РКО из кассы!).
- **Обязательное целевое решение (Волна B3):**
  1. Создать таблицу **`accounting_periods`** (`organization_id`, `period_ym TEXT` `'YYYY-MM'`, `status ENUM('open','soft_closed','hard_closed')`, `closed_by_user_id`, `closed_at`, `reopen_reason`, `locked_before_ts`) и guard-функцию `assertAccountingPeriodOpen(tx, orgId, effectiveTimestamp, { allowAdjustment?: boolean })`:
     - В `hard_closed` периоде запрещены любые изменения/вставки задним числом; возвраты по услугам прошлых месяцев, снятия по актам МЭЭ страховых ДМС и корректировки нарядов ЗТЛ допускаются **строго текущей датой** (с привязкой `original_service_period_ym` и автоматическим созданием отрицательной корректировки `payroll_clawback_adjustments` / кредитовой проводки ДМС в **текущем открытом периоде**, без переписывания прошлой выплаченной ведомости!).
  2. Полностью запретить `UPDATE` сумм в `cash_operations` (сделать `cash_operations` **append-only леджером** через PG-триггер, как `audit_events`!): любая корректировка РКО/ЗП — это строго сторно-проводка + новая корректирующая проводка.
  3. В `payrollSettlementHandlers.ts:325-339` запретить запись клиентских сумм при `completedServices.length === 0` (ручные премии/штрафы — только через явные поля `manualBonusKopecks`/`manualPenaltyKopecks` с обязательной ролью `owner`/`director` и записью в `audit_events`).

#### Дефект FIN-3 [P1 — Хрупкость схемы леджера]: Строковые теги в `notes` вместо реляционных Foreign Keys
- **Факты в живом коде:**
  - `refundExecutionEngine.ts:478,549-561`: привязка возврата к исходному платежу хранится строкой **`[ref:<uuid>]` в `payments.note`** и вычисляется через `WHERE payments.note LIKE '%[ref:uuid]%'` (полный скан по организации, ломается при редактировании комментария!).
  - `invoiceBalanceReconciler.ts:192`: привязка договора рассрочки к счёту ищется через **`installment_contracts.notes LIKE '%[invoice:<uuid>]%'`**!
  - `billingPaymentsAndFiscalSchema.ts:40`: `payments.document_id` — голый `uuid` БЕЗ внешнего ключа и без дискриминатора `document_type`, куда одновременно кладут `patient_invoices.id` и `installment_contracts.id`.
- **Решение:**
  - Добавить типизированные колонки с FK и частичными индексами: `payments.parent_payment_id UUID REFERENCES payments(id)` (для возвратов), `payments.invoice_id UUID REFERENCES patient_invoices(id)`, `payments.installment_contract_id UUID REFERENCES installment_contracts(id)`, `installment_contracts.invoice_id UUID REFERENCES patient_invoices(id)`.
  - Провести одноразовый backfill из `[ref:...]` / `[invoice:...]` / `document_id` и переключить `refundExecutionEngine.ts` и `invoiceBalanceReconciler.ts` на индексные FK-джойны (убрав `LIKE '%...%'`).

#### Дефект FIN-4 [P1 — Пробел коммерческого домена ДМС]: Нет реестров счетов и актов сверки со страховыми компаниями
- **Факты в живом коде:**
  - Модуль страхования (`routes/insuranceRoutes/*`) покрывает справочник полисов и гарантийные письма (`dms_guarantee_letters` — к тому же до сих пор дублирующие `*_rub` и `*_kopecks` в `guaranteeLetterMutationHandlers.ts:145-152,298-326`), но **полностью отсутствует коммерческий цикл расчётов со страховыми ДМС**:
    - Нет таблицы `dms_billing_registries` (ежемесячный реестр оказанных услуг по договору ДМС для отправки в страховую — Excel/XML реестр с кодами услуг, МКБ-10, номерами полисов и гарантийных писем).
    - Нет обработки **актов медико-экономической экспертизы (МЭЭ) / дефектуры**: страховая оплачивает 90% реестра и отклоняет 10% позиций; нет механизма частичного зачёта банковской выписки по реестру и перевода отклонённых позиций в долг пациента или списание клиники (с корректным пересчётом ЗП врача!).
- **Решение (Волна B3):** спроектировать `dms_billing_registries` + `dms_registry_items` (`status: 'draft' | 'submitted' | 'approved' | 'rejected_defect' | 'paid' | 'reassigned_to_patient'`) со связью с `treatment_items`, `payments` и выпиской расчётного счёта (`cash_boxes.type = 'dms'`).

#### Дефект FIN-5 [P1 — Фискальные и кассовые ловушки 54-ФЗ]: Хардкод СНО `usn_income`, риск двойного Z-отчёта и неиндексированный JSONB-поиск
- **Факты в живом коде:**
  1. `refundExecutionEngine.ts:491`: при возврате на ККТ жёстко зашито `taxationSystem: "usn_income"` — клиника на ОСНО, УСН «Доходы-Расходы» или Патенте будет пробивать возвратные чеки с **неверным тегом СНО 1055** (прямой штраф ФНС по ст. 14.5 КоАП РФ!).
  2. `shiftCloseHandler.ts:91-127`: `LanKktDriverService.closeShift()` вызывается **до** проверки идемпотентности и без предварительной записи состояния `closing_in_progress` в БД. При сетевом таймауте клиента или падении фазы 3 повторный клик кассира снова пошлёт `closeShift` на ККТ!
  3. `receiptSelfCorrectionHandler.ts:135`: поиск дубля чека коррекции идёт через неиндексированный `payload_json->>'clientMutationId' = $1` (нужна отдельная колонка `client_mutation_id` + `UNIQUE(organization_id, client_mutation_id)` в `fiscal_receipt_queue`!).
  4. `invoiceBalanceReconciler.ts:99-111`: пустой `catch {}` вокруг `reverseVisitConsumablesTx` молча теряет сбой возврата расходников на склад при полном возврате визита (нарушение Мандата 8zr — нужно логировать + ставить задачу ручной сверки склада!).
  5. `routes/commerceMl.ts:154-170`: входящий XML CommerceML 2.09 парсится хрупкими регэкспами вместо настоящего потокового XML/SAX-парсера (ломается на XML-сущностях, CDATA и вложенных одноимённых тегах).

#### Дефект FIN-6 [P1 — Отсутствие самопроверки денег]: Нет автоматического `LedgerIntegrityReconciler`
- В коммерческой CRM с 6 кассами, семейными авансами, рассрочками, ДМС, бонусами и 54-ФЗ фискализацией **обязателен ежедневный (и запускаемый по кнопке) инвариантный аудитор леджера**, проверяющий 5 математических тождеств по каждой организации в `READ ONLY` транзакции:
  1. `cash_boxes.balance_kopecks == SUM(signed cash_operations)` (по каждой из 6 касс).
  2. `SUM(paid payments by invoice) - SUM(refunded) == patient_invoices.paid_state` (нет «оплаченных» счетов с 0 ₽ платежей и наоборот).
  3. `family_groups.balance_kopecks == SUM(advance ledger entries)` (нет дрейфа авансов).
  4. Все `payments` со `status = 'paid'` и фискальным методом (`cash/card/sbp`) имеют связанную запись в `fiscal_receipt_queue` (`printed` или в активной очереди, без «потерянных» чеков старше 24 часов).
  5. Все `closed` кассовые смены не имеют новых `cash_operations` с `created_at > shift.closed_at`.
- При обнаружении расхождения >= 1 копейки — запись критического алерта в диагностику руководителя (без авто-подгонки чисел!).

### 3.3. Анти-косячная памятка для агентов-исполнителей (Раздел 3)
- **НИКОГДА** не делать `UPDATE` сумм в `cash_operations` — только append-only сторно-проводки (`isStorno: true` + `originalCashOperationId`).
- В `refundExecutionEngine.ts:491` брать `taxationSystem` строго из настроек организации (`organizations` / `clinic_settings`), с безопасным fallback только если не настроено + логированием предупреждения.
- В `shiftCloseHandler.ts` перед вызовом `LanKktDriverService.closeShift()` фиксировать в короткой TX переход смены в `closing` + ключ идемпотентности (или сохранять `kkt_z_report_pending` в outbox), чтобы повторный запрос никогда не пробил второй Z-отчёт.
- Все новые финансовые связки делать **только** через типизированные UUID-колонки с `REFERENCES`, категорически запрещено хранить ID в текстовых тегах `[ref:...]` / `[invoice:...]` внутри `notes`.


---

## Раздел 4. Offline-First, LAN Mesh, синхронизация и защита от Split-Brain

### 4.1. Что в синхронизации уже является Здоровым Зерном (`[ПРОВЕРЕНО: СОХРАНИТЬ И РАЗВИТЬ]`)

- **Доменный `resolveOdontogramToothConflict` (`apps/api/src/services/sync/syncGateway/syncConflictResolver.ts:355-519`):** честная клиническая семантика — терминальные статусы (удалён/адентия) побеждают поверхностные поражения, а параллельный кариес/пломбы на разных поверхностях MODBL объединяются через **Surface Union Merge** без потери находок ни одного из двух врачей, с сохранением полной истории в `tooth_state_history`.
- **Монотонный ранг статусов приёма (`resolveAppointmentStatusConflict`, `syncConflictResolver.ts:22-102`):** прогрессия `planned -> confirmed -> arrived -> in_treatment -> completed` не откатывается назад устаревшим клиентом.
- **Изоляция врачебной тайны в WebSocket (`apps/api/src/services/websocketBroker.ts:13-116,353-395`):** события с диагнозами/одонтограммой физически фильтруются и вырезаются (`stripDiagnosisPayload`) для неклинических ролей и пациентов, а токены передаются первым кадром `AUTH`, а не в URL query (`routes/websocket.ts:173-317`).

---

### 4.2. Стресс-тест «2 администратора + 3 врача офлайн -> реконнект»: шесть системных разломов

#### Дефект SYNC-1 [P0 — Финансовая коррупция]: Офлайн-платежи идут в обход кассы, счетов, авансов, BOM и 54-ФЗ!
- **Факты в живом коде:** `apps/api/src/services/sync/syncGateway/syncAdministrativeHandlers.ts:46-153` (`handlePaymentMutation`) при приёме офлайн-платежа через `/api/sync/gateway` делает **голый `tx.insert(payments)`**, полностью минуя `processCashboxPayment` (`cashboxPaymentProcessor.ts`).
- **Что ломается в реальной клинике:** деньги вставляются в `payments`, но: (1) `cash_boxes.balance_kopecks` не увеличивается; (2) проводка в `cash_operations` не создаётся; (3) статус `patient_invoices` остаётся `"draft"`; (4) аванс/семейный кошелёк не списывается; (5) расходники по техкарте не списываются; (6) **чек 54-ФЗ НЕ попадает в `fiscal_receipt_queue`** (прямое нарушение закона о ККТ!).
- **Решение:** Делегировать `entityKind === "payment"` внутри `SyncAdministrativeHandlers` строго в канонический `processCashboxPayment(organizationId, payload, mutation.idempotencyKey, logger, tx)` (внутри переданного `spTx`), а **денежные списания авансов/возвраты в офлайне** перевести в явный режим «Отложенный черновик оплаты -> подтверждение и фискализация при реконнекте» с проверкой достаточности средств на сервере (никогда слепой `INSERT` в `payments`!).

#### Дефект SYNC-2 [P0 — Двойная запись в одно кресло]: `handleAppointmentMutation` не проверяет пересечение слотов
- **Факты в живом коде:** `syncAdministrativeHandlers.ts:421-635` проверяет конфликт только по совпадающему `mutation.entityId`. Когда Админ 1 и Админ 2 в офлайне записывают **двух разных пациентов** (два разных UUID) к одному врачу/креслу на 10:00–11:00, при реконнекте **обе записи молча вставляются в `appointments` с перекрытием времени**!
- **Решение (Волна B4):**
  1. На уровне PostgreSQL 18 (с расширением `btree_gist`) либо через транзакционную блокировку `pg_advisory_xact_lock(hashtext(orgId || ':slot:' || doctorId || ':' || dateKey))` проверять пересечение активных (`status NOT IN ('cancelled','no_show')`) интервалов `[starts_at, ends_at)` по врачу и креслу.
  2. **Клинический инвариант (НЕ отбрасывать пациента молча!):** при обнаружении офлайн-коллизии двух разных пациентов на 1 слот **НЕ удалять запись**, а сохранять вторую запись с флагом `has_schedule_conflict: true` (при этом 4D `EXCLUDE USING GIST` на `appointments` обязано иметь `WHERE status NOT IN ('cancelled','no_show') AND NOT has_schedule_conflict AND NOT is_overbooking`, иначе `SYNC-2` упадёт с SQLSTATE `23P01`!) + ставить высокоприоритетную задачу администратору + слать WS-алерт `SCHEDULE_OVERLAP_CONFLICT`, чтобы администратор перезвонил пациенту и сдвинул время.

#### Дефект SYNC-3 [P1 — Пропуск изменений и воскресшие удаления]: Баги курсора `pullChanges` и неработающие Tombstones
- **Факты в живом коде:**
  1. `apps/api/src/services/sync/syncGateway/syncStreamTransport.ts:263`: `pullChanges` открывает **`withTenantCtx` (`READ WRITE` TX!)** вместо `withTenantReadCtx` и запускает 9 `Promise.all` запросов поверх одного `tx` (последовательно в протоколе PG + удержание write TX).
  2. `syncStreamTransport.ts:292-315, 322-342`: `appointments` пагинируются по **`startsAt`**, а `patient_invoices` — по **`createdAt`**! Изменение вчерашней записи или оплата счёта, созданного неделю назад, **теряются** при продвижении композитного курсора!
  3. **Неполнота pull-среза:** `pullChanges` отдаёт только 8 сущностей; планы лечения (`treatment_plans`), позиции (`treatment_items`), задачи (`clinical_tasks`), прайс-лист, персонал, кресла, ДМС и балансы авансов вообще не участвуют в `pullChanges`.
  4. **Игнорирование `sync_tombstones`:** `handlePatientMutation`, `handleAppointmentMutation`, `handleClinicalMutation` **не проверяют `sync_tombstones`** перед применением офлайн-патча (удалённый/архивированный пациент тихо мутируется/воскресает); а обычные HTTP `DELETE`-маршруты не записывают в `sync_tombstones`, так что офлайн-клиенты не узнают об онлайн-удалениях!
- **Решение:**
  - Перевести `pullChanges` на единый **монотонный per-tenant `sync_change_log` (sequence `BIGSERIAL` / HLC `seq_id`)**, заполняемый внутри бизнес-транзакций (или PG-триггерами на 12 синхронизируемых таблиц, включая `DELETE -> tombstone`). Тогда `pullChanges(sinceSeq, limit)` превращается из 9 тяжёлых сканов в **1 быстрый индексный `SELECT ... WHERE organization_id = $1 AND seq_id > $2 ORDER BY seq_id ASC LIMIT 500` в `BEGIN READ ONLY`**!
  - Добавить колонку `updated_at` на `appointments` и `patient_invoices` (с триггером обновления).

#### Дефект SYNC-4 [P1 — Split-Brain и сгорание данных в LAN Mesh]: In-Memory очередь, хардкод `schemaVersion = 182` и фиктивный Temporary Master
- **Факты в живом коде:**
  - `apps/api/src/services/lanMeshService.ts:157-160`: захардкожены `clinicId = "clinic-default"`, `appVersion = "2.4.0"`, **`schemaVersion = 182`** (в то время как реальная схема уже `0308` — проверка совместимости схем между ПК в LAN врёт!).
  - `lanMeshService.ts:774,805,827`: офлайн-очередь LAN Mesh (`topologyManager.getMutationQueue()`) — **чистый in-memory ring buffer**. Перезагрузка ПК врача при упавшем сервере = **100% потеря несинхронизированных приёмов**.
  - `lanMeshService.ts:411-444, 726-768`: при включённом `enableLeaseFailover` сателлит может объявить себя `Temporary Master`, но: (а) у сателлита обычно нет локальной реплики БД клиники -> `SyncGatewayService.processPushBatch` падает; (б) если локальная БД есть — **полностью отсутствует fencing token (эпоха/term) и протокол anti-entropy слияния** при возврате прежнего Master -> классический **Split-Brain двух PG18 баз**.
- **Решение (Прагматичная архитектура LAN для клиники 1–10 кресел):**
  1. **Честная модель для LAN-клиники (без иллюзии P2P-кластера PG18):** В клинике есть **1 Primary Server (ПК с PG18)** и **N тонких/толстых рабочих станций (Web/Electron)** с **персистентным IndexedDB Outbox (`dente_clinic_outbox_v1`)** на клиенте (уже предусмотрено Мандатом 8zp!).
  2. **Запретить «слепой» multi-master failover двух PG18:** если Primary Server умер аппаратно, сателлиты переходят в **Survivable Offline Read/Draft Mode** (чтение кэша в IndexedDB + запись дневников/записей/одонтограммы в персистентный IndexedDB Outbox) с явным баннером «Сервер клиники недоступен — черновики сохраняются локально», а при восстановлении Primary (или поднятии нового Primary из свежего `DENTETB2`) автоматически прогоняют Outbox через `/api/sync/gateway`!
  3. Брать `schemaVersion` и `appVersion` динамически из `_dente_migrations` и `package.json`, никогда не хардкодить `182` и `"clinic-default"`.

#### Дефект SYNC-5 [P1 — Сбитые часы Windows ПК и 4 конкурирующих CRDT-движка]: Часы клиента ломают LWW
- **Факты в живом коде:**
  - `syncConflictResolver.ts:41,384` и `mergeFieldLevelCrdt` сравнивают сырой клиентский `mutation.updatedAt` (`Date.now()` на ПК врача) с серверным `updatedAt`. На ПК в клиниках без интернета часы часто сбиты на часы/дни -> машина со спешащими часами **навсегда перетирает правки всех коллег**!
  - В `packages/shared/src/sync/` одновременно лежат **4 независимых CRDT/VectorClock реализации (~4 600 строк)**: `crdt.ts` (769L), `crdtEngine/*` (~1 900L), `mesh/*` (~860L), `vectorClock/*` (~1 100L), из которых в бою `SyncGatewayService` вызывает **только `mergeFieldLevelCrdt` из `crdt.ts`**.
- **Решение:**
  - Внедрить **единый Hybrid Logical Clock (HLC)** с оценкой `clockOffsetMs` при каждом ответе сервера (`X-Server-Time-Ms` / `AUTH_OK.serverTime`): сервер отклоняет/клампит клиентские таймстампы со сдвигом `> 60s` (`maxDriftMs = 60_000`), пересчитывая их в серверное логическое время с сохранением причинного порядка (`causalCounter`).
  - Провести аудит импортов и **вырезать 3 неиспользуемых CRDT-движка** из `packages/shared/src/sync/` (оставить 1 SSOT-движок, покрытый тестами).

#### Дефект SYNC-6 [P1 — WebSocket в мульти-инстансе, реконнект и отзыв сессий]
- **Факты в живом коде:**
  - `apps/api/src/services/websocketBroker.ts:151`: in-memory `BoundedTtlMap` одного Node-процесса — в облаке с >=2 инстансами API события не доходят между репликами.
  - `routes/websocket.ts:226-250`: `sessionId` проверяется только при `AUTH`; при принудительном logout/увольнении открытый WS-сокет **продолжает получать живые события** (нет `wsBroker.disconnectUser(orgId, userId)` при отзыве сессии!).
  - При реконнекте WS после кратковременного разрыва Wi-Fi клиент не догоняет пропущенные за 10–30 сек события.
- **Решение (Чёткое разграничение по топологии: Local `.exe` vs Multi-Pod Cloud Cell с `PgBouncer`):**
  1. **Локальный `.exe` / Single-Instance (`0` Redis на 4 ГБ ОЗУ — `DENTE_REALTIME_TRANSPORT=pg_notify`):** легковесный **PG18 `LISTEN/NOTIFY` Pub/Sub Bridge** (`dente_realtime_events` + короткий payload `{ orgId, branchId, seqId, type }`, `< 1 КБ`; при превышении 8 КБ — ссылка на `sync_change_log.seq_id`), 0 лишних демонов на ПК клиники.
  2. **Облачный Cell-шард с `PgBouncer transaction pooling` (`P1`, >= 300 клиник — `DENTE_REALTIME_TRANSPORT=valkey`):** за `PgBouncer` `LISTEN/NOTIFY` молча ломается (`PLATFORM_SCALE §1.3`), поэтому в Cell-режиме `wsBroker` и `clinicSettingsEngine` переключаются на **Cell Valkey Pub/Sub** (0 ПДн пациентов, только ID событий/сессий!).
  3. Добавить `wsBroker.disconnectUser(orgId, userId)` и вызывать его при logout / смене пароля / блокировке сотрудника (пробрасывая через `PG NOTIFY dente_session_revoked` локально или Valkey Pub/Sub в облаке).
  4. При `AUTH` принимать опциональный `lastSeqId` -> клиент автоматически подтягивает дельту из `sync_change_log` без ручного F5.

### 4.3. Анти-косячная памятка для агентов-исполнителей (Раздел 4)
- **НЕ ПЕРЕПИСЫВАТЬ** `resolveOdontogramToothConflict` (Surface Union Merge) и `resolveAppointmentStatusConflict` (клинические ранги) — это выверенное ядро; его нужно лишь перевести с сырого `Date.now()` на HLC!
- **НИКОГДА** не вставлять `payments` в `SyncAdministrativeHandlers` напрямую минуя `processCashboxPayment` — иначе ломаются 54-ФЗ, кассовый баланс и статусы счетов.
- **НЕ ТЯНУТЬ** Redis внутрь локального `.exe` (4 ГБ ОЗУ) — только PG18 `LISTEN/NOTIFY`; и наоборот, **НИКОГДА** не полагаться на `PG LISTEN` поверх `PgBouncer` в `transaction` mode на облачных Cells (`PLATFORM_SCALE §1.3`)!


---

## Раздел 5. Интеграции, фоновые демоны, единый движок очередей и ИИ-периметр (152-ФЗ)

### 5.1. Диагноз фоновой подсистемы: 55 файлов очередей/воркеров, 18 `setInterval` и 0 Circuit Breakers

Проверены живые фоновые службы (`TaskQueueService.ts`, `daemons/daemonScheduler.ts`, `daemons/sanpinDaemon/daemonScheduler.ts`, `communications/dispatchWorker.ts`, `egisz/EgiszQueueWorker.ts`, `mdlp/mdlpOutboxDaemon.ts`, `hardware/queueModules/fiscalQueueWorker.ts`, `fiscalResilience/fiscalHealthChecker.ts`, `telegram/telegramOutboxWorker.ts`, `dicom/crawler/crawlerDaemon.ts`, `biAnalytics/biAnalyticsEngine.ts`, `backup/backupRetentionWorker.ts`, `migration/worker.ts`, `serverModules/lifecycleHooks.ts`).

**Что сделано хорошо (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ ЛОМАТЬ]`):**
- `apps/api/src/services/tasks/TaskQueueService.ts:1-300` — зрелая база персистентной PG-очереди `system_background_jobs` с `FOR UPDATE SKIP LOCKED`, exponential backoff + full jitter, `recoverStaleTasks` и DLQ.
- `EgiszQueueWorker.ts` и `dispatchWorker.ts` используют рекурсивный `setTimeout` после завершения тика (защита от наложения тиков) и `FOR UPDATE SKIP LOCKED` (`skipLockedHits` = 11 файлов).
- `daemonScheduler.ts:65-132` корректно захватывает сессионный `pg_try_advisory_lock` на выделенном соединении для предотвращения дублей в кластере.

**Пять системных проблем фонового и интеграционного контура:**

1. **Зоопарк из 8 независимых систем очередей и 14+ фоновых лупов в одном процессе Fastify:**
   - Вместо единой операционной шины существуют параллельные, несогласованные таблицы и циклы: `system_background_jobs`, `communication_outbox` + `communication_tasks`, `telegram_outbox`, `egisz_outbox`, `mdlp_outbox`, `fiscal_receipt_queue`, `migration_runs`, плюс два раздельных `daemonScheduler` (`daemons/daemonScheduler.ts` и `daemons/sanpinDaemon/daemonScheduler.ts`), `dicomCrawlerDaemon`, `biAnalyticsEngine`, `backupRetentionWorker` и `TelegramMultiTenantSupervisor`.
   - Все они работают **внутри одного Node.js процесса HTTP API и конкурируют за те же 5 слотов `pg.Pool` на HDD** с врачом у кресла! Нет единого режима `DENTE_PROCESS_ROLE=all|api|worker` (на локальном ПК с 4 ГБ ОЗУ — `all` с глобальным семафором `maxBackgroundConcurrency = 1` и паузой тяжёлых задач при `pool.waitingCount > 0`; в облаке — независимое масштабирование HTTP и Worker подов).
   - В `TaskQueueService.ts:157` дедупликация `idempotencyKey` ищет по неиндексированному JSONB `payload->>'idempotencyKey' = $1` (нужна выделенная колонка + частичный `UNIQUE`-индекс) и делает `withSuperuserBypass` в 10 точках.
   - В `daemonScheduler.ts:145-153` результаты сканов (`cachedSomaticAlerts`, `cachedZtlAlerts`, `cachedEmrAlerts`, `cachedRetentionSummaries`, `cachedSanpinDigests`) хранятся **в массивах в памяти процесса**, а не в таблице БД -> пропадают при рестарте и невидимы другим репликам!

2. **Полное отсутствие Circuit Breakers во всём бэкенде (`circuitBreakerFiles = 0`):**
   - При деградации ЕГИСЗ/РЭМД, МДЛП, ProDoctorov, Сбербанка, Telegram, WhatsApp, SMS-шлюзов или облачных LLM-провайдеров воркеры продолжают тратить соединения и таймеры.
   - **Решение:** Внедрить легковесный единый `OutboundCircuitBreaker` (per-integration / per-provider, состояния `CLOSED -> OPEN -> HALF_OPEN`, хранение состояния в памяти + синхронизация метрик в health-чек, таймаут-бюджет `AbortSignal.timeout`) на всех исходящих адаптерах.

3. **Разрозненные Dead-Letter Queues (DLQ) без единого центра управления сбоями:**
   - Чеки 54-ФЗ застревают в `fiscal_receipt_queue.status = 'dead_letter'`, документы Минздрава — в `egisz_outbox`, маркировка — в `mdlp_outbox`, сообщения — в `communication_outbox`, задачи — в `system_background_jobs`. У администратора/поддержки нет единого API `GET /api/system/ops/queues` («что зависло и требует внимания прямо сейчас») и единого `POST /api/system/ops/queues/:domain/:id/retry`.

4. **Критическая уязвимость 152-ФЗ (ст. 12 Трансграничная передача ПДн) и 323-ФЗ (ст. 13 Врачебная тайна) в ИИ- и голосовом периметре [P0 — ЮРИДИЧЕСКИЙ БЛОКЕР В РФ]:**
   - **Живые факты:** **193** файла в `apps/api/src/ai/**` и `apps/api/src/speech/**` вызывают зарубежные облачные API (`generativelanguage.googleapis.com`, `api.openai.com`, `api.groq.com`, `api.anthropic.com`, `api.assemblyai.com`, `api.deepseek.com`).
   - Проверено по всему контуру (`agentRouterClient.ts`, `systemPromptBuilder.ts`, `toolDispatcher.ts`, `transcriptionEngine.ts`, `visiograph.ts`, `visitDraft.ts`): **на исходящем шлюзе LLM и STT ОТСУТСТВУЕТ обязательный деперсонализатор ПДн (PII Scrubber / Reversible Pseudonymizer)!**
   - Когда инструмент `get_patient_emr_and_odontogram` возвращает карту пациента (ФИО, дата рождения, телефон, СНИЛС, паспорт, адрес, диагнозы МКБ-10) или врач диктует в микрофон «Пациент Иванов Иван Иванович, 1985 г.р., пульпит 36 зуба», **персональные данные вкупе с медицинским диагнозом (специальная категория ПДн ст. 10 152-ФЗ!) уходят в США без обезличивания и без записи согласия на трансграничную передачу!**
   - **Обязательная целевая архитектура `AiPrivacyFirewall` (Волна B5):**
     ```mermaid
     flowchart LR
       Doc["Doctor Prompt / Tool Output / DICOM"] --> Scrub["AiPrivacyFirewall (Outbound)<br/>1. Regex+NER: ФИО, телефон, СНИЛС, ДР, полис, адрес<br/>2. Reversible Vault Map (per-request RAM only)<br/>   'Иванов И.И.' -> '[ПАЦИЕНТ_1]', '+7999...' -> '[ТЕЛ_1]'<br/>3. DICOM Tag Strip (PatientName/ID/DOB) before Vision"]
       Scrub --> Policy{"Clinic 152-FZ Policy"}
       Policy -->|"RF-Only / Strict"| Local["YandexGPT / GigaChat / Local Ollama / Local Whisper"]
       Policy -->|"Anonymized Cloud OK"| Cloud["Gemini / OpenAI / Groq<br/>(strictly depersonalized payload!)"]
       Local --> Restore["AiPrivacyFirewall (Inbound)<br/>Restore '[ПАЦИЕНТ_1]' -> real name for doctor UI"]
       Cloud --> Restore
     ```
     - **Для Vision (RVG/ОПТГ/КЛКТ):** перед отправкой рентгена в облачную модель обязательно вырезать EXIF/DICOM-метаданные и проверять/маскировать область впечатанного текста с ФИО в углах снимка.
     - **Для Голоса (STT):** режим «152-ФЗ РФ-контур» обязан иметь приоритет российских/локальных STT-провайдеров (**Yandex SpeechKit** / **SaluteSpeech** / локальный `whisper.cpp` на ПК клиники) до зарубежных Gemini/Groq/AssemblyAI.
     - **Переключатель `clinic.aiPrivacyMode`**: `"disabled" | "rf_only" | "anonymized_cloud"` (по умолчанию для РФ-клиник — `"anonymized_cloud"` с принудительным `AiPrivacyFirewall` на шлюзе `agentRouterCore.ts`, без возможности обойти его из отдельных фич вроде `visitDraft.ts` или `treatmentPlanPersonalize.ts`!). При `rf_only` жёстко запрещён тихий фолбэк на зарубежные LLM/STT (`403 PrivacyPolicyRestricted`), а в `custom_byok` запрещён молчаливый перелив на платформенный ключ DENTE без предупреждения!

5. **Ноль квотирования и биллинга ИИ-токенов (`tokenQuotaInAi = 0`):**
   - В `apps/api/src/ai/**` и `speech/**` полностью отсутствует учёт расхода токенов / аудио-минут по организациям (`ai_usage_ledger`) и месячные лимиты по тарифному плану. В коммерческом SaaS это прямой риск неконтролируемых убытков на API-ключах платформы.
   - **Решение:** Создать таблицу `ai_usage_ledger` (`organization_id`, `user_id`, `provider`, `model`, `feature`, `prompt_tokens`, `completion_tokens`, `audio_seconds`, `estimated_cost_kopecks`, `created_at`) + проверку `assertAiQuotaAvailable(orgId)` на входе `AgentRouterClient` и `TranscriptionEngine`, с поддержкой режима BYOK (собственный API-ключ клиники без квоты платформы).

### 5.2. Анти-косячная памятка для агентов-исполнителей (Раздел 5)
- **НЕ ПЛОДИТЬ** новые `setInterval` в `apps/api/src` — любые новые периодические задачи регистрировать строго через единый `BackgroundJobOrchestrator` / `TaskQueueService` с `FOR UPDATE SKIP LOCKED` и поддержкой `DENTE_PROCESS_ROLE`.
- **НЕ ВШИВАТЬ** `AiPrivacyFirewall` только в чат Copilot — пропускать через него **все** 100% точек выхода к внешним LLM (`agentRouterCore.ts`, `clinicalModelRouter.ts`, `visitDraft.ts`, `treatmentPlanPersonalize.ts`, `neuralCommentaryCascade.ts`, `visiograph.ts`, `speech/polish.ts`).
- **НЕ ХРАНИТЬ** карту подстановок псевдонимизации (`[ПАЦИЕНТ_1] <-> Иванов`) в логах или БД — строго эфемерно в памяти одного HTTP-запроса/стрима с немедленным сбросом по завершении!
- **НЕ ТРОГАТЬ** рабочую логику `TaskQueueService` (`SKIP LOCKED` + full jitter) и `EgiszQueueWorker` — развивать и консолидировать на их базе.


---

## Раздел 6. Промышленная доставка: Electron `.exe`, безопасное автообновление + миграции PG18, Hybrid Cloud Relay и SaaS Control Plane

### 6.1. Аудит Electron Desktop Packaging (`electron/`): почему текущий `.exe` не запустится на чистом ПК врача

Проверены все ключевые файлы нативной обёртки (`electron/electron-builder.json`, `electron/main.cjs`, `electron/scripts/package-desktop.mjs`, `electron/src/embeddedServerSupervisor.cjs`, `electron/src/windowLifecycleAndUpdater.cjs`, `electron/src/autoBackupVaultRunner.cjs`, `electron/src/kktHardwareDriver.cjs`).

**Что уже сделано хорошо (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ ЛОМАТЬ]`):**
- Локальный loopback HTTP-сервер (`127.0.0.1:<port>`, никогда `file://`), единая блокировка экземпляра (`requestSingleInstanceLock`), чистая модульная декомпозиция на 16 CJS-модулей (`electron/src/*.cjs`), честный TCP-фрейминг ККТ Атол/Штрих-М (`kktHardwareDriver.cjs`), детектор локального ПО КЛКТ/визиографов и файловые ассоциации `.dcm`/`.dicom`/`.dente`.

**Пять фатальных пробелов до коммерческого `.exe` (Tier 1 Блокеры Релиза 1.0):**

1. **Блокер DEL-1 [P0 — Собранный `.exe` мёртв из коробки]: Нет runtime-зависимостей API, нет SQL-миграций и нет бинарников PG18 в пакете!**
   - `electron/electron-builder.json:18-31` копирует в `extraResources` ТОЛЬКО `../apps/api/dist`, `../apps/web/dist` и `../packages/shared/dist`.
   - **Что отсутствует в установщике:**
     - `apps/api/drizzle/*.sql` — мигратор не найдёт ни одного `.sql` файла;
     - production `node_modules` для `api/dist/server.js` (либо esbuild-бандл API + нативные модули) — `ELECTRON_RUN_AS_NODE=1 resources/api/dist/server.js` мгновенно падает с `ERR_MODULE_NOT_FOUND: Cannot find package 'fastify'`;
     - бинарники **PostgreSQL 18 for Windows x64** (`postgres.exe`, `initdb.exe`, `pg_ctl.exe`, `pg_dump.exe`, `pg_restore.exe`, `psql.exe` + `lib/` + `share/`): `embeddedServerSupervisor.cjs:277` делает `require("embedded-postgres")`, но `embedded-postgres` объявлен только в корневом `package.json`, а НЕ в `electron/package.json`!
     - `publish` провайдер обновлений и подпись кода (Authenticode / EV-сертификат против Windows Defender SmartScreen).
   - **Правильная архитектура сборки `.exe` (Волна B6):**
     - **Отказаться от нестабильного npm-пакета `embedded-postgres:^18.4.0-beta.17`** и поставлять проверенный минимальный оффлайн-комплект бинарников **PostgreSQL 18 Portable Windows x64** в `resources/pg18/` (управляемый напрямую через `pg_ctl.exe start -D <userData>/pgdata -o "-p <port> -h 127.0.0.1"` и `initdb.exe --encoding=UTF8 --locale=C`, с адаптивным профилем `dente-hdd.conf` из `Global Resource Governor`: на `4 ГБ ОЗУ` — `shared_buffers = 128MB`, `work_mem = 2MB`, `max_connections = 15`, на `>= 8 ГБ ОЗУ` — `256–768MB`, `checkpoint_completion_target = 0.9`).
     - Бандлить `apps/api` в компактный production-артефакт (`esbuild` / `pnpm deploy` / pruned `api/node_modules`) + копировать `apps/api/drizzle/` в `resources/api/drizzle/`.

2. **Блокер DEL-2 [P0 — Гарантированный провал холодного старта и автобэкапа в standalone]:**
   - `embeddedServerSupervisor.cjs:331-337` при запуске `apiChildProcess` **НЕ передаёт** `DATABASE_URL`, `AUTH_TOKEN_SECRET`, `CLINIC_ENCRYPTION_KEY`, `WEB_ORIGIN` и `DENTE_MIGRATIONS_DIR` — а `corsAndSecurity.ts:18,125` в production мгновенно роняет процесс без `AUTH_TOKEN_SECRET` и `WEB_ORIGIN`!
   - `embeddedServerSupervisor.cjs:373`: `startupTimeoutMs` = **3 000 мс (3 секунды!)** — на ПК с 5400 RPM HDD холодный старт PG18 + прогон миграций + старт Fastify занимает 8–30 секунд; супервайзер всегда будет отбивать по таймауту! Нужно увеличить до `45 000 мс` с отображением честного сплэш-экрана прогресса («Запуск БД… -> Проверка схемы… -> Готово»).
   - `electron/main.cjs:222-228` + `autoBackupVaultRunner.cjs:32,136`: `backupScheduler` берёт `authToken` и `CLINIC_ENCRYPTION_KEY` из пустых `process.env` и зовёт `pg_dump` из системного `PATH` -> в реальном `.exe` автобэкапы **не работают вообще**!
   - `electron/main.cjs:165-167`: `enable-gpu-rasterization` и `ignore-gpu-blocklist` включены безусловно — на старых ПК клиник со старыми Intel HD / Windows 10 драйверами это вызывает чёрный экран; нужен авто-детект crash-loop GPU с fallback на `--disable-gpu`.

3. **Блокер DEL-3 [P0 — Хранение секретов на ПК врача]: 0% Windows DPAPI (`safeStorage`) и захардкоженный пароль `postgres`:**
   - `embeddedServerSupervisor.cjs:282`: дефолтный пароль `postgres`.
   - `safeStorageHits = 0`: ни один файл в `electron/` не использует `electron.safeStorage` (нативный Windows DPAPI, привязанный к учётной записи ОС).
   - **Решение (`DesktopSecretVault`):** При первом запуске `.exe` на ПК клиники генерировать криптостойкие 32-байтные случайные `pgPassword`, `authTokenSecret`, `clinicEncryptionKey` и `vaultServiceToken`, шифровать их через **`electron.safeStorage.encryptString(...)`** и сохранять в `userData/vault.secrets.bin` (а мастер-ключ восстановления показывать владельцу как бумажный QR/Recovery-лист для сейфа с возможностью **повторного экспорта по паролю владельца** из Настроек `Раздел 9` до аварии диска, чтобы архивы `DENTETB2` не стали нечитаемыми при переустановке Windows!). Передавать секреты дочернему процессу `apiChildProcess` строго через `env`/pipe, никогда не писать в открытый `.env` или `runtime.json`.

4. **Блокер DEL-4 [P0 — Разрушительное автообновление]: Слепой `quitAndInstall()` без бэкапа и отката миграций:**
   - `electron/src/windowLifecycleAndUpdater.cjs:48-66` вызывает `autoUpdater.quitAndInstall()` без остановки `pg_ctl`/`apiChildProcess` и без пре-миграционного бэкапа. На Windows открытые файлы заблокируют установщик, а падение миграции новой версии оставит клинику с неработающей базой в разгар приёма!
   - **Безопасный протокол обновления DENTE Desktop (`Safe Atomic Update Pipeline`):**
     ```mermaid
     flowchart LR
       A["1. Update Downloaded<br/>(Verify SHA-512 + Signature)"] --> B["2. Pre-Update Guard:<br/>Check no active cash payment / print"]
       B --> C["3. Mandatory Pre-Migration Snapshot<br/>DENTETB2 + pg_dump -> backups/pre-update-vX.Y.Z"]
       C --> D["4. Graceful Shutdown:<br/>Stop API -> pg_ctl stop -m fast -> Wait exit"]
       D --> E["5. NSIS Install + Launch vNext<br/>(write update-in-progress.flag)"]
       E --> F{"6. Migration + /api/health<br/>OK within 60s?"}
       F -->|Yes| G["Clear flag, notify clinic: Updated OK"]
       F -->|No| H["AUTO-RECOVERY UI:<br/>Restore pre-update snapshot<br/>+ Rollback / Safe Diagnostics Bundle"]
     ```

---

### 6.2. Архитектура коммерческого Hybrid Cloud Relay (Замена заготовки `cloudRelayClient.ts`)

- **Что есть сегодня (`apps/api/src/services/cloudRelayClient.ts:1-602`):**
  - `ALLOWED_TUNNEL_ROUTES` (`:97-105`) пропускает **только** лабораторию и `/api/public/booking` — **отсутствуют** Портал пациента (`/api/portal/*`), публичные планы лечения (`/api/public/budget/*`), входящие вебхуки (Telegram, WhatsApp, VK, Сбербанк/СБП, ProDoctorov), и удалённый мобильный доступ врача/директора.
  - Бинарные ответы (PDF, DICOM, фото) целиком буферизуются в RAM и кодируются в Base64 внутри одного JSON WS-сообщения (`:487-497,537-547`) -> OOM и разрыв WebSocket при передаче снимков/PDF > 5–10 МБ.
  - Захардкожены `clinicId = "default-clinic"` (`:159`) и `appVersion = "0.1.0"` (`:259`); пакет **`apps/cloud-relay/`** уже заложен в `HEAD` (`server.ts`, `chunkProtocol.ts`, `ed25519Auth.ts`, `relayRegistry.ts`), однако его `ALLOWED_RELAY_ROUTES` пока не включает `/api/photo-bridge`, портальные бюджеты/ортодонтию, внешние вебхуки и `/ai-gateway/v1/*`.
- **Целевая архитектура `DENTE Hybrid Cloud Edge` (Волна B7):**
  - **Топология:** Локальный сервер клиники за CGNAT/роутером (без белого IP!) держит 1 исходящее **mTLS + Ed25519-подписанное WebSocket/HTTP2-соединение** к легковесному российскому Edge Relay (**`relay.dentecrm.ru`**, размещён в РФ по 152-ФЗ!).
  - **Бинарный фрейминг с потоковой передачей (Zero Base64 OOM):** протокол мультиплексированных потоков (`streamId`, `HEADERS`, `DATA` чанки по `64 KiB` с backpressure, `END_STREAM`, `RST_STREAM`) — PDF/снимки/голос текут потоком с константным расходом ОЗУ < 2 МБ.
  - **Поверхность проброса (строго по настраиваемой политике клиники):**
    1. Входящие вебхуки с проверкой подписи (Telegram, WhatsApp, СБП/Сбербанк, ProDoctorov) -> доставляются на локальный сервер даже за NAT!
    2. Портал пациента (`/api/portal/*`, `/api/public/booking/*`, `/api/public/budget/*`, `/api/warranty/verify/*`).
    3. Удалённый мобильный кабинет владельца/врача (с обязательным `staffToken` + 2FA/PIN + E2E TLS).
    4. **`Sealed AI Gateway Relay` & Динамический `ModelManifestV2` (`[USER-DIRECTIVE]`):** маршрутизация `/ai-gateway/v1/*` с хранением всех платформенных API-ключей строго в KMS/HSM релея (`0` байт ключей провайдеров в `.exe`/`.apk`) и раздача подписанного Ed25519 манифеста моделей/эндпоинтов (`GET /api/ai/model-manifest`, Control-Plane таблица `dente_control_plane.ai_model_manifest_releases`, обновление при старте и каждом восстановлении сети — переводит статический [`clinicalModelRouter.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/clinicalModelRouter.ts#L1-L315) на живой реестр с честным трекингом недоступности моделей).
  - **Нулевое хранение медданных на Relay:** Edge Relay работает как **слепой stateless-маршрутизатор** (`zero medical data at rest`), логируя только метаданные доставки, статус-коды и задержки.

---

### 6.3. Отсутствующая коммерческая плоскость: SaaS Control Plane, лицензирование и тарифы

- **Живой факт:** `licensingFiles` подтверждает **0% реализации** тарифных планов, лицензирования, квот кресел/врачей/ИИ и провижининга клиник.
- **Минимально необходимая коммерческая архитектура (без удушения соло-врача офлайн!):**
  - Таблица `organization_subscriptions` / `license_entitlements`: `plan_code` (`solo` | `clinic_3` | `clinic_10` | `network_enterprise`), `max_chairs`, `max_active_staff`, `ai_monthly_tokens_limit`, `cloud_relay_enabled`, `valid_until`, `grace_until`.
  - **Офлайн-подписанный сертификат лицензии (Ed25519 Offline License Token):** для локальных `.exe` клиник без постоянного интернета сервер лицензий выдаёт подписанный JSON-сертификат на 30–365 дней; при истечении срока включается **14-дневный мягкий Grace Period** с баннером продления и **НИКОГДА не блокируется доступ к уже существующим медкартам пациентов, экспорту и кассе** (только ограничение создания новых сверх-лимитных сущностей/облачных функций — железная этика медицинского софта!).

### 6.4. Анти-косячная памятка для агентов-исполнителей (Раздел 6)
- **НЕ ПЕРЕВОДИТЬ** Electron обратно на `file://` — только `http://127.0.0.1:<port>` (`loopbackHttpServer.cjs`).
- **НЕ ХРАНИТЬ** `CLINIC_ENCRYPTION_KEY` или пароль PG18 в `runtime.json` или незашифрованном файле — строго `electron.safeStorage` (DPAPI) + одноразовый Recovery Key для врача.
- **НЕ УДАЛЯТЬ** `embedded-postgres` из корневого `package.json` ДО момента, пока `embeddedServerSupervisor.cjs:277` не переведён на прямой запуск упакованного `resources/pg18/bin/pg_ctl.exe` и не проверен на живом `.exe` стенде.
- В `CloudRelayClient` **ЗАПРЕЩЕНО** ослаблять allowlist до проксирования всех `/api/*` без явной проверки аутентификации — любой проброс административных/клинических маршрутов обязан проверять подписанный токен клиники/сотрудника на локальном сервере!


---

## Раздел 7. Периметр безопасности (152-ФЗ / ФСТЭК-21), унификация RBAC/Auth, `withSuperuserBypass` и Observability

### 7.1. Что в безопасности уже построено сильно (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ ЛОМАТЬ]`)

- **Fail-fast на старте (`apps/api/src/serverModules/corsAndSecurity.ts:16-53`):** в production сервер гарантированно отказывается стартовать без `AUTH_TOKEN_SECRET`, без `WEB_ORIGIN` или с любым из 6 dev-флагов (`DENTE_DEV_ALLOW_HEADER_ORG`, `DENTE_ALLOW_DEMO_LOGIN` и др.).
- **Криптографическая проверка подписи токенов и кэшированный контроль отзыва сессий (`apps/api/src/security/identity.ts:63-199, 263-300`):** `x-organization-id` заблокирован в production; активная `sessionId` проверяется по БД с 30-секундным кэшем в `BoundedTtlMap` и сбросом через `invalidateStaffSessionCache`.
- **Аппаратное усечение врачебной тайны (`apps/api/src/security/medicalSecrecyWarden.ts:1-650`):** концептуально мощная реализация ст. 13 323-ФЗ и ст. 10 152-ФЗ, физически вырезающая диагнозы, МКБ-10 и одонтограмму на бэкенде до отправки маркетологам/регистраторам (включая защиту от inference-поиска `isClinicalSearchQuery`).
- **Сквозной `Correlation ID` и санитизация логов (`apps/api/src/observability/requestLoggingPlugin.ts:1-151`):** `sanitizePayload`/`sanitizeString` на `onResponse`/`onError` и `ServerHealthWatchdog.ts` с Prometheus-форматом.

---

### 7.2. Шесть критических структурных проблем безопасности и наблюдаемости

#### Дефект SEC-1 [P0 — Split-Brain авторизации и эскалация привилегий]: 313 импортов старого `accessGuard.ts` против 4 у `unifiedAuthPerimeter.ts`
- **Живые факты в коде:**
  1. `apps/api/src/security/unifiedAuthPerimeter.ts` (531L) используется всего в **4 файлах**, тогда как старый `apps/api/src/accessGuard.ts` (456L) импортируется в **313 файлах**, плюс 6 файлов дёргают `requirePermission` (`permissionGuards.ts:174-192`, который пишет `INSERT INTO audit_events` на **каждый** `permission_granted` — даже на чтения!), плюс отдельные `executiveAccessGuard.ts` и `marketingAccessGuard.ts`.
  2. **Эскалация привилегий в мульти-тенантном SaaS (`accessGuard.ts:175-181`):** в `requireSuperadmin`:
     ```ts
     if (identity.verified && (identity.role === "superadmin" || (!explicitSuperadminSecret && identity.role === "owner"))) return true;
     ```
     Если в облачной среде не задан отдельный `DENTE_SUPERADMIN_SECRET`, **любой `owner` одной клиники проходит `requireSuperadmin`** и получает доступ к системным кросс-тенантным эндпоинтам!
  3. **Локальная инвалидация `staffSessionCache` (`identity.ts:272-300`):** в облаке с >=2 инстансами API сброс сессии при увольнении или смене пароля на реплике А оставляет токен валидным на реплике Б на 30 секунд (и открытый WebSocket — бессрочно, см. SYNC-6!).
  4. **Поверхность `x-dente-admin-secret` в браузерном CORS (`corsAndSecurity.ts:164`) и хардкод 5 dev-секретов в 2 местах (`identity.ts:255-259`, `medicalSecrecyWarden.ts:344-348`):** заголовок `x-dente-admin-secret` должен быть **удалён** из CORS `allowedHeaders` и приниматься только в server-to-server/CLI запросах (либо заменён короткоживущими подписанными service-JWT), а dev-секреты вынесены в 1 место `security/bypass.ts`.
- **Решение (Волна B2 + B7):**
  - Ввести правило **Единого Периметра**: все роуты на `routeFactories` проходят аутентификацию и RBAC исключительно через `unifiedAuthPerimeter.ts`; по мере закрытия 336 сырых маршрутов и 651 `defineStreamRoute(permission:"public")` свести импорты `accessGuard.ts` с 313 -> 0 и удалить legacy `requirePermission` (убрав шторм записей `permission_granted` в `audit_events`!).
  - В `requireSuperadmin` **навсегда убрать fallback на `identity.role === "owner"`** в production (только явная роль `superadmin` с отдельным доменом подписи или `DENTE_SUPERADMIN_SECRET`).
  - Инвалидацию `staffSessionCache` и `roleMatrixCache` пробрасывать через абстракцию realtime-шины (`PG NOTIFY dente_security_invalidate` на локальном `.exe` / single-instance ИЛИ `Cell Valkey Pub/Sub` на мульти-подных облачных Cells за `PgBouncer`, ср. `SYNC-6`!).

#### Дефект SEC-2 [P0 — Риск cross-tenant утечки]: 112 вызовов `withSuperuserBypass` по всему API
- **Живые факты:** `withSuperuserBypass` вызывается **112 раз** в 38 директориях, включая публичные и клиентские HTTP-роуты (`routes/publicBudgetRoutes.ts` — 6, `routes/outpatient` — 5, `routes/portal` — 5, `routes/photoBridgeRoutes.ts` — 4, `routes/publicBooking` — 4, `routes/telephony` — 3, `routes/integrations` — 3, `routes/consents` — 2, `routes/warranty` — 2, `routes/max.ts` — 2, `routes/whatsappWebhookRoutes.ts` — 2).
- **Почему это опасно:** внутри `withSuperuserBypass` RLS PostgreSQL 18 **полностью отключён (`app.superuser_bypass = 'on'`)**. Одна забытая строчка `eq(table.organizationId, orgId)` в публичном роуте или вебхуке = мгновенный cross-tenant IDOR/утечка чужой клиники в облачном SaaS!
- **Целевой паттерн «2-Step Narrow Resolve»:**
  1. Создать узкий сервисный резолвер `resolveTenantByPublicToken(kind, tokenHash)` (единственное место с `withSuperuserBypass` или выделенная таблица `public_route_index(token_hash PK, kind, organization_id, resource_id, expires_at)` без RLS и без ПДн!).
  2. После получения `organizationId` **немедленно выходить** из lookup-транзакции и выполнять весь остальной хендлер внутри обычного `withTenantReadCtx(orgId)` / `withTenantWriteCtx(orgId)` под полной защитой `FORCE RLS`!
  3. Зафиксировать в CI новый машинный гейт `check:superuser-bypass`: целевой потолок **`<= 15` вызовов** (только резолвер токенов, мигратор, диспетчер очередей `SKIP LOCKED`, кросс-тенантный health/cron).

#### Дефект SEC-3 [P1 — Производительность и 323-ФЗ в `medicalSecrecyWarden.ts`]: Двойной обход и `JSON.parse` на КАЖДОМ ответе + `owner` без медобразования
- **Живые факты:**
  1. `apps/api/src/security/medicalSecrecyWarden.ts:656-695`: на каждом JSON-ответе для неклинической роли сначала срабатывает `preSerialization` (`stripDiagnosisPayload`), затем Fastify сериализует объект в JSON-строку, и затем `onSend` делает `JSON.parse(payload)` -> **повторный полный рекурсивный `stripDiagnosisPayload`** -> `JSON.stringify`! Двойной расход CPU и 2× пик памяти на 4 ГБ ОЗУ!
     - **Фикс:** пометить `request` через `WeakSet<FastifyRequest>` в `preSerialization` и в `onSend` пропускать повторный JSON-парсинг для уже обработанных ответов (оставляя `onSend` как страховку только для сырых `string`/`Buffer`/CSV/XML, прошедших мимо `preSerialization`).
  2. `medicalSecrecyWarden.ts:186-192`: роль `owner` получает `hasClinicalAccess: true` безусловно. Для клиник, где владелец — не врач (инвестор/управляющий), это противоречит ст. 13 323-ФЗ -> добавить флаг профиля `users.isMedicalWorker` / `organizations.strictOwnerSecrecyMode` (соло-врач по умолчанию `isMedicalWorker = true`, владелец-немедик может явно ограничить себе доступ к диагнозам).
  3. `corsAndSecurity.ts:186-188`: `helmet({ contentSecurityPolicy: false })` — в production на API и на loopback UI нужно включить строгий CSP (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`) + `Permissions-Policy`.

#### Дефект SEC-4 [P1 — 152-ФЗ / ФСТЭК №21 Криптография и WORM-аудит]: Нет версионирования/ротации ключей (KMS `kid`) и нет хэш-цепочки `audit_events`
- **Живые факты:**
  1. `CLINIC_ENCRYPTION_KEY`, `AUTH_TOKEN_SECRET`, `speech/audioStorage/audioEncryption.ts`, `services/telegram/hosting/tokenCrypto.ts` используют **один статический ключ без `key_id` (версии ключа)**. Смена ключа по регламенту 152-ФЗ или после инцидента ломает расшифровку всех токенов Telegram, аудиозаписей и старых `DENTETB2` бэкапов.
     - **Решение:** ввести `KeyRing` (`DENTE_ENCRYPTION_KEYS_JSON` / DPAPI keyring с `activeKeyId: "k2"` и историческими `"k1"`), префиксировать зашифрованные значения `v1:<kid>:<iv>:<tag>:<ct>` (и `kid` в заголовке `DENTETB2`) + фоновую команду перешифровки (`re-encrypt` батчами по 200 строк без простоя).
  2. `medicalAuditTrail.ts:142-196` и `routes/audit.ts:337-340` пишут каждую запись одновременно в **две таблицы** (`audit_events` и `clinical_audit_logs`), а `getPatientActiveDiagnosisFromDb` (`:66`) открывает write TX (`withTenantCtx`) для чтения! При этом в `audit_events` **нет криптографической хэш-цепочки (`prev_hash`, `entry_hash = SHA-256(prev_hash || canonical_fields)`)** и нет CLI/API верификатора целостности журнала для проверки Роскомнадзора / ФСТЭК №21.
     - **Решение:** консолидировать запись в единую каноническую партиционированную WORM-таблицу `audit_events` (с `prev_hash` + `entry_hash` per-org через лёгкий `pg_advisory_xact_lock` или батчевое меркл-запечатывание раз в минуту, чтобы не создавать горячую блокировку на HDD!) и перевести `getPatientActiveDiagnosisFromDb` на `withTenantReadCtx`.

#### Дефект SEC-5 [P1 — Слепая эксплуатация]: Неработающий `dbQueryCount`, слепой `ServerHealthWatchdog`, нет Slow-Query Telemetry и Support Bundle
- **Живые факты:**
  1. `requestLoggingPlugin.ts:58,108`: `request.dbQueryCount` всегда логируется как **`0`** (нигде не инкрементируется в `db/client.ts` / `rls.ts`) -> реальные `N+1` запросы в проде невидимы.
  2. `ServerHealthWatchdog.ts:288-305`: собирает метрики **только `system_background_jobs`**, полностью не видя 6 критических очередей (`fiscal_receipt_queue`, `egisz_outbox`, `mdlp_outbox`, `communication_outbox`, `telegram_outbox`, `sync_dlq`)!
  3. Нет логирования медленных SQL-запросов (`> 500 мс`) с `correlationId` и роутом, нет мониторинга свободного места на диске (`PGDATA` / `backups` — на ПК с 250 ГБ HDD переполнение диска от DICOM/бэкапов молча роняет PG18!).
  4. Нет **быстрого экспорта Sanitized Support Diagnostics Bundle** (`POST /api/system/diagnostics-bundle` -> ZIP без ПДн и секретов: логи API/Electron за 48ч, срез `ServerHealthWatchdog`, сводка всех 7 очередей/DLQ, состояние `pg_stat_activity`/пула/свободного диска, версия `_dente_migrations`, топ медленных эндпоинтов).
- **Решение (0 тяжёлой инфры на ПК врача!):**
  - Подключить лёгкий счётчик запросов и таймер медленных SQL (`> 500 мс`) в Proxy-обёртку Drizzle / `pg.Pool` с привязкой к `AsyncLocalStorage` (`correlationId`) -> `request.dbQueryCount` оживёт, а медленные запросы появятся в structured-логах!
  - Расширить `ServerHealthWatchdog` на **все 7 очередей**, свободное место на диске (`fs.statfs`), статус последнего успешного `DENTETB2` бэкапа и статус подключения ККТ/ЕГИСЗ/Cloud Relay.
  - Добавить `POST /api/system/diagnostics-bundle` (только `owner`/`admin`, строгий `sanitizePayload`) для мгновенной диагностики клиник техподдержкой; для облачного SaaS — опциональный экспорт OpenTelemetry OTLP (выключен по умолчанию на ПК клиники, 0 оверхеда на 4 ГБ ОЗУ!).

#### Дефект SEC-6 [P1 — Защита базы пациентов от увода персоналом (`DDL 0324`)]: Отсутствие `Anti-Exfiltration DLP Shield`
- **Клиническая и коммерческая реальность:** главный страх владельца клиники в РФ/СНГ — выгрузка всей базы `patients` (телефоны, ФИО, суммы) или массовое фотографирование карточек увольняющимся администратором/врачом.
- **Решение (4 лёгких механизма без тормозов на работе; полная SQL-схема `0324_sec6_anti_exfiltration_dlp_shield.sql` с `FORCE RLS` и API-контракты — в [`02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md §5 Направление 7`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md)):**
  1. **Серверная маскировка телефонов в общих списках (`+7 (9**) ***-45-67`) + Click-to-Call:** для `admin` / `doctor` / `curator` / `network_callcenter` на общих таблицах поиска сырой номер физически не уходит в JSON (защита от DevTools); явный `POST /api/patients/:id/reveal-phone` (`[Показать номер]`) или `[Позвонить через АТС]` логируется в `dlp_phone_reveal_logs` + WORM `audit_events` с `patient_id` и `actor_user_id`.
  2. **Анти-скрейпинг / Дневной лимит просмотра чужих карточек (`Behavioral DLP Guard` на `BoundedTtlMap`):** скользящий счётчик за 60 мин по `(orgId, userId)` уникальных открытий карточек `patients` **вне собственного расписания врача/смены (`[-7д..+14д]`)** — при аномалии (`>= 45` чужих карт за 1 час ИЛИ `>= 8` последовательных keyset-страниц за 60с) → мягкий блок (`429 DlpForeignCardLimitReached` **только** на чужие карты, без блокировки собственных пациентов врача `8e`!) + запись `dlp_exfiltration_incidents` + мгновенный алерт владельцу в Telegram-пульт.
  3. **2FA Step-Up и Водяной Знак PDF на массовый экспорт (`dlp_export_approvals`):** CSV/XLSX/PDF/ручной бэкап базы разрешён строго `owner` после повторного ввода пароля или Telegram OTP (одноразовый токен TTL 5 мин) с автоматическим диагональным водяным знаком в PDF (`Выгрузил: ФИО · Дата/время TZ · IP · Org`) и записью в WORM `audit_events`.
  4. **Выключатель для соло-врача (`solo_doctor`, Мандат `8n`):** при `clinicMode === 'solo_doctor'` или `staffCount <= 1` маскировка и лимиты отключены автоматически, чтобы владелец-врач не мешал сам себе.

### 7.3. Анти-косячная памятка для агентов-исполнителей (Раздел 7)
- **НЕ ОТКЛЮЧАТЬ** `registerMedicalSecrecyPayloadStripping` — оптимизировать его исключительно через `WeakSet` против двойного обхода, сохраняя fail-closed гарантии 152-ФЗ и все существующие тесты `medicalSecrecyWarden`.
- **НЕ ИСПОЛЬЗОВАТЬ** `withSuperuserBypass` в новых бизнес-маршрутах — только узкий `resolveTenantByPublicToken` -> немедленный вход в `withTenantReadCtx` / `withTenantWriteCtx`.
- В `diagnostics-bundle` **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** включать `.env`, дампы таблиц пациентов, сырые заголовки `Authorization`/`x-dente-*` или тексты жалоб/диагнозов — весь вывод обязан проходить через `sanitizePayload` + `stripDiagnosisPayload(..., { strict: true })`.


---

## Раздел 8. Стратегическая дорожная карта развития бэкенда (Волны B1–B8) и протоколы для агентов-исполнителей

### 8.1. Трёхуровневая приоритизация (Tier 1 -> Tier 2 -> Tier 3)

| Эшелон | Волны | Бизнес-цель | Почему именно этот порядок |
|---|---|---|---|
| **Tier 1: Release 1.0 Production Readiness** | **B1, B2, B3, B6** | Неубиваемый релиз для живых клиник (соло-врач 4 ГБ ОЗУ / HDD и клиника 3–5 кресел): не виснет пул PG, не двоятся деньги/возвраты, работает настоящий `.exe` с безопасным обновлением и DPAPI | Без B1 пул на 5 слотов HDD может зависнуть навсегда, а 6-TX idempotency душит диск и допускает double-spend; без B2 336 сырых маршрутов и `owner -> superadmin` держат дыры RBAC; без B3 P&L занижает прибыль на 2× от возвратов и позволяет править закрытый месяц; без B6 `.exe` не запустится на ПК врача! |
| **Tier 2: Operational Bulletproofing & 152-FZ Scale** | **B4, B5, B7** | Безопасная работа 5+ лет, офлайн/LAN без split-brain, юридический комплаенс 152-ФЗ на ИИ/голосовом контуре, наблюдаемость и техподдержка без AnyDesk | После стабилизации ядра в Tier 1 закрываем юридические риски трансграничного ИИ (B5), реальные коллизии офлайн-синхронизации (B4), деградацию БД на 5-летнем горизонте, DR для DICOM/PDF и сужение `withSuperuserBypass` (B7). |
| **Tier 3: Commercial Ecosystem & Hybrid Cloud** | **B8** | Масштабирование бизнеса: ДМС-реестры, Hybrid Cloud Relay за CGNAT, SaaS-лицензирование и консолидация 1 221 маршрута в OpenAPI 3.1 SDK | Строится поверх чистого, безопасного и наблюдаемого фундамента Tier 1–2 без технического долга. |

---

### 8.2. Граф зависимостей волн и безопасного параллелизма (Mermaid DAG)

```mermaid
flowchart TD
  B1["Волна B1 (Tier 1 — Core Foundation)<br/>PG18 Pool Timeouts + migrate.ts lock<br/>+ Single-TX Idempotency + bodyLimit 2MiB<br/>+ DR fsync & migrationHead"]
  B2["Волна B2 (Tier 1 — Perimeter & Auth)<br/>100% routeFactories (0 raw / 0 stream-public)<br/>+ unifiedAuthPerimeter (0 accessGuard)<br/>+ medicalSecrecy WeakSet + 0 withTenantCtx"]
  B3["Волна B3 (Tier 1 — Money & Ledger)<br/>Fix PnL 2x refund bug + ROT-015 Ech.2 (0 *Rub)<br/>+ accounting_periods + append-only cash_ops<br/>+ FK links + SNO 54-FZ + LedgerReconciler"]
  B6["Волна B6 (Tier 1 — Desktop .exe Delivery)<br/>Portable PG18 + API bundle + drizzle SQL<br/>+ Windows DPAPI safeStorage + 45s boot<br/>+ Atomic Auto-Update + Pre-Migration Backup"]
  B4["Волна B4 (Tier 2 — Offline & LAN Mesh)<br/>Offline pay -> processCashboxPayment<br/>+ Schedule overlap conflict + sync_change_log<br/>+ HLC + 1 CRDT SSOT + PG LISTEN/NOTIFY WS"]
  B5["Волна B5 (Tier 2 — Queues, Daemons & AI 152-FZ)<br/>AiPrivacyFirewall (PII/DICOM scrub + RF STT)<br/>+ ai_usage_ledger + DENTE_PROCESS_ROLE<br/>+ OutboundCircuitBreaker + Unified DLQ Ops"]
  B7["Волна B7 (Tier 2 — 5-Year Scale, DR & SecOps)<br/>pg_trgm + trim HDD indexes + audit_events PART+hash<br/>+ 0 OFFSET + v1.0 Migration Squash + Media Vault DR<br/>+ superuserBypass <=15 + KeyRing + Diagnostics ZIP"]
  B8["Волна B8 (Tier 3 — Commercial Cloud & API v2)<br/>DMS Billing Registries & MEE Acts<br/>+ Streaming E2EE Hybrid Cloud Relay<br/>+ SaaS Licensing (Ed25519 Offline Grace)<br/>+ API Consolidation (OpenAPI 3.1 + Typed SDK)"]

  B1 --> B2
  B1 --> B3
  B1 --> B6
  B2 --> B4
  B3 --> B4
  B2 --> B5
  B1 --> B5
  B3 --> B7
  B2 --> B7
  B5 --> B7
  B4 --> B8
  B5 --> B8
  B6 --> B8
  B7 --> B8
```

> **Правило параллельного запуска роя для L1-оркестратора (синхронизировано с [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)):**
> - **Этап 1:** **B1 (`✅ DONE`)** строго первой. Параллельно в изоляции можно запускать сборку **B6** в `electron/`!
> - **Этап 2 (после B1):** безопасно запускать параллельно **B2 Phase 2** (роуты + auth + API-контракты `F1/F3`: `/api/bootstrap`, keyset `/patients` & `/invoices`, `409 Conflict`, `ETag /api/catalogs/*`), **B3** (финансы/касса/ЗП/P&L + `DDL 0309` + `timeseries[]`/`my-earnings?range=30d` для `F9`), **`S1-B/DDL` (`✅ DONE`)** (`DDL 0310_staff_sessions_revocation_and_keyring.sql` + `staff_sessions` + `KeyRing v1:<kid>:...` перенесённый в Tier 1!) и **`M1-DDL/Routes`** (`DDL 0311`), а затем **B5** (`DDL 0313`).
> - **Этап 3 (после B2+B3):** запускать **B4** (`DDL 0312` Offline/LAN/WS) и **B7** (`DDL 0314` индексы/партиции/Media DR/SecOps -> **финальный `ROT-014` `v1.0 Canonical Migration Squash` строго ПОСЛЕ закрытия всех DDL `0309..0314`**!).
> - **Этап 4:** **B8** (Коммерческая экосистема, Hybrid Cloud Relay, OpenAPI SDK).

---

### 8.3. Детальные спецификации волн B1–B8 (готовые ТЗ для агентов-исполнителей)

> 📦 **АРХИВ ВОЛН `B1–B8` (`§8.3`):** Подробные пофайловые отчёты и логи приёмки полностью закрытых волн `B1–B8` перенесены 1:1 в [`_archive/BACKEND_GLOBAL_AUDIT_AND_ROADMAP_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/BACKEND_GLOBAL_AUDIT_AND_ROADMAP_ARCHIVE.md) (в рутинной работе **НЕ читать**). Инварианты приёмки (§8.4) и мост в `Horizon v3` (§8.5) оставлены ниже без изменений.

| Волна | Статус | Краткий итог / Архив |
|---|---|---|
| **`B1`** *(PG18 Pool, Single-TX Idempotency, OOM/Maps)* | ✅ **DONE** (`Wave-B1-Agent` + `Horizon-B1-PoolAndIdempotency`) | Закрыта 100% — детали в `_archive/` |
| **`B2`** *(`routeFactories`, Auth/RBAC, 152-ФЗ Warden)* | ✅ **DONE** (`Horizon-B2A/B` + `B2-Phase2` + `onRoute OFF`) | Закрыта 100% — детали в `_archive/` |
| **`B3`** *(Финансовый леджер, `ROT-015` Эшелон 2, `0309`)* | ✅ **DONE** (`Horizon-B3A` + `Horizon-B3B`) | Закрыта 100% — детали в `_archive/` |
| **`B6`** *(Electron `.exe`, DPAPI, PG18 Supervisor)* | ✅ **DONE** (`Wave-B6 / Horizon-B6-ElectronDesktopAndDpapi`) | Закрыта 100% — детали в `_archive/` |
| **`B4`** *(Offline-First, Split-Brain, WebSocket)* | ✅ **DONE** (`Wave-B4 / Horizon-B4-OfflineSyncWs`, `0312`) | Закрыта 100% — детали в `_archive/` |
| **`B5`** *(`AiPrivacyFirewall`, квоты ИИ, CircuitBreakers, `0313`)* | ✅ **DONE** (`Wave-B5 / Horizon-B5-AiPrivacyFirewallAndOpsQueues`) | Закрыта 100% — детали в `_archive/` |
| **`B7`** *(PG18 партиции/индексы, `DENTETB2`+Media DR, `ROT-014`)* | ✅ **DONE** (`03.12`, `0314`, `B7-A`+`B7-B`, `ROT-014` pending v3/L1 squash) | Закрыта 100% — детали в `_archive/` |
| **`B8`** *(ДМС-реестры `0315`, Cloud Relay `DCR1`, SaaS, OpenAPI 3.1)* | ✅ **DONE** (`2a1fc4585d`) | Закрыта 100% — детали в `_archive/` |

### 8.4. Глобальная конституция приёмки для всех будущих волн B1–B8 (Anti-Regression Rules)

1. **Никакого нового техдолга (Zero-Regression Ratchet):** каждая волна обязана закрывать свои задачи с падением счётчиков `check:ratchet`, `check:backend-rot`, `check:migration-drift = 0`, `typecheck = 0` (таргетный `tsc | Select-String` у воркеров, глобальный у L1), без `as any`, без тихих `catch` и без фейковых `source-grep`/`typeof` тестов.
2. **Принцип 4 ГБ ОЗУ / 5400 RPM HDD (Мандат 8t):** любая новая подсистема в B1–B8 обязана работать на чистом `Node.js + PostgreSQL 18 + локальный диск` **без Redis, Kafka, RabbitMQ, Elasticsearch, ClickHouse или Docker** в базовой поставке клиники. Облачные надстройки (OTLP, Cloud Relay, multi-replica) включаются строго опциональными флагами окружения.
3. **Запрет на поломку Здорового Ядра:** подсистемы из таблицы `0.1` (`schemaBackupRegistry.ts`, `rls.ts`, `resilientTransaction.ts`, `moneyTypeParsers.ts`, `TaskQueueService` SKIP LOCKED, `resolveOdontogramToothConflict` Surface Union Merge, `processCashboxPayment` savepoint pipeline) модифицируются только точечно и расширяюще, с обязательным прогоном всех существующих регрессионных тестов контура.
4. **Граница с универсальным импортом:** все задачи миграции данных из чужих стоматологических CRM (IDENT, Dental4Windows, Medesk, StomX, 1С:Медицина) ведутся по отдельному смежному документу; настоящий план обеспечивает им чистую платформу: `migration_runs` использует единый `DENTE_PROCESS_ROLE`, явный route-level `bodyLimit` и `accounting_periods` (режим исторического импорта с явным флагом `isHistoricalImport` до первого закрытия периода).
5. **Таймзоны клиник (`clinicTimezone` vs UTC):** категорически запрещено резать даты через `.toISOString().slice(0, 10)` и опираться на локальную зону хоста для слотов расписания, закрытия кассовой смены (`Z-отчёт`), расчёта рабочего дня и триггеров реколлов — вся календарная логика нормализуется строго в `clinics.timezone` с интеграционными тестами полуночного перехода (`23:30–00:30` `Europe/Moscow`, `Asia/Vladivostok`).
6. **Детерминированные блокировки и Post-Commit Effects (`40P01` Zero):** любые массовые/многострочные блокировки в PG18 (`refund_items`, `implant_batches`, `payment_splits`, сдвиги балансов) выполняются строго в порядке `ORDER BY id ASC FOR UPDATE`; любые внешние сайд-эффекты (WebSocket, LAN-синхронизация, ККТ-печать, SMS/Telegram-уведомления) планируются только через `onTenantTxCommit`, никогда внутри незакоммиченной транзакции.
7. **Event Loop, `BigInt` JSON & Bounds:** все фоновые таймеры обязаны вызывать `.unref()`, серверные кэши — использовать ограниченный `BoundedTtlMap`, внешние HTTP-вызовы — иметь `AbortSignal.timeout(...)`, сериализация ответов и `jsonb` — гарантированно конвертировать `BigInt` до `reply.send()`, а любая сдача волны включает обязательный прогон `check:backend-rot`, `check:doors` и `audit:dice`.

---

### 8.5. `[ARCHITECT-ADDITIONS]` Финальный Чеклист `onRoute` / `FORCE RLS` и Мост в `Horizon v3` (`DDL 0317..0324`)

Поскольку фундамент `B1–B8` + `V2.9-B/C/D` завершён в `HEAD = a8290c3294`, дальнейшее развитие серверной платформы фиксируется в 3 жёстких опорах (полные SQL-схемы, математические инварианты и API-контракты детализированы в [`02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md)):

1. **Закрытие `V2.9-E` (Последний километр чистоты `FORCE RLS` и OpenAPI):**
   - Глобальный `onRoute` уже снят (`lifecycleHooks.ts:134-135`), но для 100% гарантии отсутствия тихих `[]` под `FORCE RLS` требуется: (а) включить `DENTE_STRICT_TENANT_DB_TRAP=1` **безусловно и в тестах** (`db/client.ts:267` — убрать `!isAutomatedRun()`-послабление); (б) выжечь `withTenantCtx` вне `routes/` (`298 → 0`) и удалить алиас из `rls.ts`; (в) сжать `defineStreamRoute` (`603 → <=150` строго с реальным I/O); (г) проверить на не-суперпользователе `dente_rls_tester` `0` XID на `defineTenantQuery` (`SHOW transaction_read_only = 'on'`) и `0` утечек на всех `231+` таблицах; (д) `2FP git rm` `35` legacy `smartImports*`/`expressImportRoutes`/`SettingsImportsTab` + зашить `openapi:generate -- --check` в `check:ready`.
2. **Сквозной финансово-клинический леджер `Horizon v3` (`0317..0323`, строго `BIGINT minorUnits`):**
   - **3-филиальный клиринг `0317` × ЗП `B3` × ЗТЛ-переделки `0318`:** `Σ Clearing ≡ 0` в Консолидированном P&L (0 задвоения выручки!), `warranty_remake_recharge` между филиалом-виновником и филиалом-исполнителем (`0320`), жёсткое сохранение `priorDebtCarryOverKop` без `Math.max(0, net)` и 54-ФЗ щит ИНН (`source_legal_inn = target_legal_inn`).
   - **`V3-B3B` (`0320`):** GS1 UDI DataMatrix 1-сек имплантационный паспорт (`public_route_index` QR + остеоинтеграционный трекер ISQ) + Ортодонтия (54-ФЗ зачёт аванса по вехам + детерминированный расчёт возврата по `ст. 32 ЗоЗПП` без незаконных штрафов).
   - **`V3-B6` Финансовая броня (`0323`):** корректировки закрытых `accounting_periods` строго через `accounting_adjustment_notes` (0 мутации прошлого месяца!), акт передачи смены с недостачей/излишком (`cash_shift_handover_discrepancies` + append-only выравнивание) и 3-уровневая авто-сверка Z-отчёта терминала Сбер/Т-Банк + СБП с `payments` за смену (`terminal_only` / `crm_only` / `amount_mismatch`).
3. **Экспансия, DR и Безопасность (`0321`, `0322`, `0324`):**
   - **`V3-B4` (`0321`):** 6 агрегаторов без овербукинга, `dms_coverage_rules`, `corporate_service_contracts` (сооплата без 54-ФЗ и КНД 1151156 на B2B долю), СНГ-мультивалютность (`RUB | KZT | BYN | UZS | AMD` поверх `BIGINT minorUnits` + `regulatory_profile` + `409 CurrencyImmutableAfterTransactions`).
   - **`V3-B5` (`0322`):** `Nightly Restore Drill` (`dr_restore_drill_runs` — AEAD `AuthTag` + `migrationHead` + FK-DAG + 5% SHA-256 выборка `Media Vault`), единый `ALLOWED_RELAY_ROUTES` в `apps/cloud-relay` (`DCR1` `64 KiB`), `fleet_nodes` и Open API v2 / Webhooks (HMAC + SSRF + `medicalSecrecyWarden`).
   - **`SEC-6` (`0324`):** `Anti-Exfiltration DLP Shield` (маскировка телефонов + `[Показать]`/Click-to-Call, `BoundedTtlMap` `>=45` чужих карт/ч без блокировки своих пациентов, 2FA + водяной знак PDF для `owner`, автовыключение при `solo_doctor`).
