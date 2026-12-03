# DENTE Dental CRM — Глобальный архитектурный аудит бэкенда и мастер-план развития (Horizon v2 / Release 1.0+)

> **Метаданные документа**
> - **Дата среза живого кода:** `2026-11-28` (baseline commit `d5da9f89de`, ветка `main`)
> - **Автор роли:** Principal Backend Systems Architect / Staff PostgreSQL 18 Engineer / Red Team Инквизитор
> - **Область:** Весь серверный, транзакционный, инфраструктурный, офлайн/LAN, интеграционный, ИИ-бэкенд и нативный контур доставки (`apps/api`, `packages/shared`, `electron`, `apps/api/drizzle`, `scripts`). Глубокий аудит универсального импорта из чужих CRM вынесен в отдельный смежный документ (здесь затрагивается только граница интеграции).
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

### 0.2. Честный рентген: что осталось полумерами и системной гнилью (живые метрики `2026-11-28`)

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
> 7. **Стык 152-ФЗ / ФСТЭК-21 и Observability (Раздел 7):** Split-Brain авторизации (`313` `accessGuard.ts` vs `4` `unifiedAuthPerimeter.ts`) + эскалация `owner -> superadmin`; `112` вызовов `withSuperuserBypass`; двойной `JSON.parse` в `medicalSecrecyWarden.ts`; отсутствие ротации ключей (`KeyRing kid`) и хэш-цепочки `audit_events`; неработающий `dbQueryCount = 0`, слепой к 6 очередям `ServerHealthWatchdog` и отсутствие 1-Click Sanitized Support Diagnostics Bundle.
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
  - Утвердить единый стандарт `ROT-015 Эшелон 2`: все суммы в БД — **только `BIGINT` (`*_kopecks`)**, стандартный Drizzle mode — `bigint("...", { mode: "number" })` (в JavaScript `Number.MAX_SAFE_INTEGER` = `90 071 992 547 409.91 ₽` — 90 триллионов рублей с абсолютной копеечной точностью, без падений `JSON.stringify` и без костыля `BigInt.prototype.toJSON`!).
  - Закрывать 2-й эшелон строго поэтапно (1. добавить недостающие `*_kopecks` в ДМС/документы/склад + backfill SQL; 2. переключить 100% чтений/записей и отчётов `cronAnalyticsWorker.ts` на `*_kopecks`; 3. `DROP COLUMN *_rub` + `check:migration-drift = 0`).

#### Дефект DB-5 [P1 — Неполнота DR клиники]: `DENTETB2` не бэкапит медиа/DICOM/PDF, не сверяет `migrationHead` и не делает `fsync` перед `rename`
- **Статус базового ядра:** `schemaBackupRegistry.ts`, `tenantSnapshotSerializer.ts` и `streamingSnapshotRestorer.ts` — **`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ ЛОМАТЬ]`**.
- **Три реальных пробела коммерческого DR:**
  1. **Потеря снимков и документов при смерти HDD:** `DENTETB2` архивирует 100% строк PostgreSQL, но **0 байт бинарного хранилища** (рентген DICOM/КЛКТ, фотопротоколы, STL-сканы, подписанные PDF-договоры/ИДС). После восстановления БД на новом ПК таблицы `imaging_studies` и `patient_attachments` будут указывать на несуществующие файлы.
     - **Архитектура решения (`DENTE Media Vault Sync`):** НЕ запихивать гигабайты КЛКТ в один `.dentalbackup` (это убьёт 5400 RPM HDD и V8!). Разделить DR на 2 контура: (а) **Hot DB Snapshot (`DENTETB2`)** — ежедневно/перед миграцией; (б) **Content-Addressable Media Sync (SHA-256 manifest + инкрементальная репликация файлов)** — манифест хешей всех файлов клиники пишется в зашифрованный backup vault (внешний USB-диск / NAS / S3-совместимое облако), дозаливаются только новые/изменённые блобы.
  2. **Отсутствие проверки `migrationHead` в `streamingSnapshotRestorer.ts:398-408`:** `tenantSnapshotSerializer.ts:229` пишет `migrationHead`, но реставратор его игнорирует. Нужно сравнивать `frame.migrationHead` с текущей головой `_dente_migrations`: если архив новее схемы БД — жёсткий отказ с понятной инструкцией «Обновите DENTE перед восстановлением»; если архив старше — разрешать восстановление только при прохождении schema-compatibility check (все колонки архива присутствуют или маппятся).
  3. **Риск 0-байтового бэкапа при отключении питания на Windows HDD (`tenantSnapshotSerializer.ts:363-364`):** после `fsp.appendFile(partPath, authTag)` обязательно открывать дескриптор, вызывать `await fh.sync()` (`FlushFileBuffers` на Windows) и только потом `await fsp.rename(partPath, finalPath)`. Также в `streamingSnapshotRestorer.ts:345` явно выставить `SET LOCAL statement_timeout = '0'` и `SET LOCAL lock_timeout = '30000'`, чтобы новый глобальный `statement_timeout` пула не оборвал восстановление большой клиники на середине.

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
   - Для `defineStreamRoute` с внешним I/O (фискализация ККТ, LLM, загрузка файла) сохранить явный 2-фазный режим (`claimInFlight` -> external I/O -> `finalizeInSameTx`), но через ту же единую таблицу `idempotency_keys` (без дубля `sync_idempotency_records`).
   - Добавить фоновую очистку `DELETE FROM idempotency_keys WHERE expires_at < now() LIMIT 1000` (батчами по 1000 строк, чтобы не создавать длинные блокировки на HDD) с TTL 24 часа для обычных мутаций и 7 дней для финансовых.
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
- При снижении глобального `bodyLimit` до `2 MiB` обязательно проверить маршруты пакетного импорта JSON/миграций (`routes/migration*.ts`, `routes/smartImports.ts`, `routes/sync/*.ts`, `routes/dicomweb/*`) и выставить им явный route-level `bodyLimit` (или перевести на NDJSON/multipart stream).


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
     - В `hard_closed` периоде запрещены любые изменения/вставки задним числом; возвраты по услугам прошлых месяцев допускаются **строго текущей датой** (с автоматическим созданием отрицательной корректировки `payroll_clawback_adjustments` в **текущем открытом расчётном периоде врача**, без переписывания прошлой выплаченной ведомости!).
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
  2. **Клинический инвариант (НЕ отбрасывать пациента молча!):** при обнаружении офлайн-коллизии двух разных пациентов на 1 слот **НЕ удалять запись**, а сохранять вторую запись с флагом `hasScheduleConflict: true` (или `conflictGroupId`) + ставить высокоприоритетную задачу администратору + слать WS-алерт `SCHEDULE_OVERLAP_CONFLICT`, чтобы администратор перезвонил пациенту и сдвинул время.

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
- **Решение (0 Redis! Pure PG18):**
  - Ввести легковесный **PG18 `LISTEN/NOTIFY` Pub/Sub Bridge** (`dente_realtime_events` канал + короткий payload `{ orgId, branchId, seqId, type }`, < 1 КБ; при превышении лимита 8 КБ — ссылка на `sync_change_log.seq_id`): работает и на 1 ПК (0 лишних процессов), и на 10 репликах в облаке!
  - Добавить `wsBroker.disconnectUser(orgId, userId)` и вызывать его при logout / смене пароля / блокировке сотрудника (также пробрасывать через `PG NOTIFY dente_session_revoked` на все реплики).
  - При `AUTH` принимать опциональный `lastSeqId` -> клиент автоматически подтягивает дельту из `sync_change_log` без ручного F5.

### 4.3. Анти-косячная памятка для агентов-исполнителей (Раздел 4)
- **НЕ ПЕРЕПИСЫВАТЬ** `resolveOdontogramToothConflict` (Surface Union Merge) и `resolveAppointmentStatusConflict` (клинические ранги) — это выверенное ядро; его нужно лишь перевести с сырого `Date.now()` на HLC!
- **НИКОГДА** не вставлять `payments` в `SyncAdministrativeHandlers` напрямую минуя `processCashboxPayment` — иначе ломаются 54-ФЗ, кассовый баланс и статусы счетов.
- **НЕ ВВОДИТЬ** Redis для WebSocket pub/sub (нарушает требование 4 ГБ ОЗУ / 0 внешних зависимостей у соло-врача) — использовать нативный PostgreSQL 18 `LISTEN/NOTIFY` на одном выделенном клиенте с авто-переподключением.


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
     - **Переключатель `clinic.aiPrivacyMode`**: `"disabled" | "rf_only" | "anonymized_cloud"` (по умолчанию для РФ-клиник — `"anonymized_cloud"` с принудительным `AiPrivacyFirewall` на шлюзе `agentRouterCore.ts`, без возможности обойти его из отдельных фич вроде `visitDraft.ts` или `treatmentPlanPersonalize.ts`!).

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
     - **Отказаться от нестабильного npm-пакета `embedded-postgres:^18.4.0-beta.17`** и поставлять проверенный минимальный оффлайн-комплект бинарников **PostgreSQL 18 Portable Windows x64** в `resources/pg18/` (управляемый напрямую через `pg_ctl.exe start -D <userData>/pgdata -o "-p <port> -h 127.0.0.1"` и `initdb.exe --encoding=UTF8 --locale=C`, с `postgresql.conf` тюнингом под 4 ГБ ОЗУ / 5400 RPM HDD: `shared_buffers = 256MB`, `work_mem = 4MB`, `maintenance_work_mem = 64MB`, `max_connections = 25`, `synchronous_commit = on`, `checkpoint_completion_target = 0.9`).
     - Бандлить `apps/api` в компактный production-артефакт (`esbuild` / `pnpm deploy` / pruned `api/node_modules`) + копировать `apps/api/drizzle/` в `resources/api/drizzle/`.

2. **Блокер DEL-2 [P0 — Гарантированный провал холодного старта и автобэкапа в standalone]:**
   - `embeddedServerSupervisor.cjs:331-337` при запуске `apiChildProcess` **НЕ передаёт** `DATABASE_URL`, `AUTH_TOKEN_SECRET`, `CLINIC_ENCRYPTION_KEY`, `WEB_ORIGIN` и `DENTE_MIGRATIONS_DIR` — а `corsAndSecurity.ts:18,125` в production мгновенно роняет процесс без `AUTH_TOKEN_SECRET` и `WEB_ORIGIN`!
   - `embeddedServerSupervisor.cjs:373`: `startupTimeoutMs` = **3 000 мс (3 секунды!)** — на ПК с 5400 RPM HDD холодный старт PG18 + прогон миграций + старт Fastify занимает 8–30 секунд; супервайзер всегда будет отбивать по таймауту! Нужно увеличить до `45 000 мс` с отображением честного сплэш-экрана прогресса («Запуск БД… -> Проверка схемы… -> Готово»).
   - `electron/main.cjs:222-228` + `autoBackupVaultRunner.cjs:32,136`: `backupScheduler` берёт `authToken` и `CLINIC_ENCRYPTION_KEY` из пустых `process.env` и зовёт `pg_dump` из системного `PATH` -> в реальном `.exe` автобэкапы **не работают вообще**!
   - `electron/main.cjs:165-167`: `enable-gpu-rasterization` и `ignore-gpu-blocklist` включены безусловно — на старых ПК клиник со старыми Intel HD / Windows 10 драйверами это вызывает чёрный экран; нужен авто-детект crash-loop GPU с fallback на `--disable-gpu`.

3. **Блокер DEL-3 [P0 — Хранение секретов на ПК врача]: 0% Windows DPAPI (`safeStorage`) и захардкоженный пароль `postgres`:**
   - `embeddedServerSupervisor.cjs:282`: дефолтный пароль `postgres`.
   - `safeStorageHits = 0`: ни один файл в `electron/` не использует `electron.safeStorage` (нативный Windows DPAPI, привязанный к учётной записи ОС).
   - **Решение (`DesktopSecretVault`):** При первом запуске `.exe` на ПК клиники генерировать криптостойкие 32-байтные случайные `pgPassword`, `authTokenSecret`, `clinicEncryptionKey` и `vaultServiceToken`, шифровать их через **`electron.safeStorage.encryptString(...)`** и сохранять в `userData/vault.secrets.bin` (а мастер-ключ восстановления показывать врачу 1 раз в виде бумажного QR/Recovery-листа для распечатки в сейф — чтобы при смерти ПК бэкап `DENTETB2` можно было расшифровать на новом ПК!). Передавать секреты дочернему процессу `apiChildProcess` строго через `env`/pipe, никогда не писать в открытый `.env` или `runtime.json`.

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
  - Захардкожены `clinicId = "default-clinic"` (`:159`) и `appVersion = "0.1.0"` (`:259`), а **самого серверного компонента Cloud Relay (`apps/cloud-relay`) в репозитории вообще нет**.
- **Целевая архитектура `DENTE Hybrid Cloud Edge` (Волна B7):**
  - **Топология:** Локальный сервер клиники за CGNAT/роутером (без белого IP!) держит 1 исходящее **mTLS + Ed25519-подписанное WebSocket/HTTP2-соединение** к легковесному российскому Edge Relay (`relay.dente.ru`, размещён в РФ по 152-ФЗ!).
  - **Бинарный фрейминг с потоковой передачей (Zero Base64 OOM):** протокол мультиплексированных потоков (`streamId`, `HEADERS`, `DATA` чанки по `64 KiB` с backpressure, `END_STREAM`, `RST_STREAM`) — PDF/снимки/голос текут потоком с константным расходом ОЗУ < 2 МБ.
  - **Поверхность проброса (строго по настраиваемой политике клиники):**
    1. Входящие вебхуки с проверкой подписи (Telegram, WhatsApp, СБП/Сбербанк, ProDoctorov) -> доставляются на локальный сервер даже за NAT!
    2. Портал пациента (`/api/portal/*`, `/api/public/booking/*`, `/api/public/budget/*`, `/api/warranty/verify/*`).
    3. Удалённый мобильный кабинет владельца/врача (с обязательным `staffToken` + 2FA/PIN + E2E TLS).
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
  - Инвалидацию `staffSessionCache` и `roleMatrixCache` пробрасывать между репликами через `PG NOTIFY dente_security_invalidate`.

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
  4. Нет **1-Click Sanitized Support Diagnostics Bundle** (`POST /api/system/diagnostics-bundle` -> ZIP без ПДн и секретов: логи API/Electron за 48ч, срез `ServerHealthWatchdog`, сводка всех 7 очередей/DLQ, состояние `pg_stat_activity`/пула/свободного диска, версия `_dente_migrations`, топ медленных эндпоинтов).
- **Решение (0 тяжёлой инфры на ПК врача!):**
  - Подключить лёгкий счётчик запросов и таймер медленных SQL (`> 500 мс`) в Proxy-обёртку Drizzle / `pg.Pool` с привязкой к `AsyncLocalStorage` (`correlationId`) -> `request.dbQueryCount` оживёт, а медленные запросы появятся в structured-логах!
  - Расширить `ServerHealthWatchdog` на **все 7 очередей**, свободное место на диске (`fs.statfs`), статус последнего успешного `DENTETB2` бэкапа и статус подключения ККТ/ЕГИСЗ/Cloud Relay.
  - Добавить `POST /api/system/diagnostics-bundle` (только `owner`/`admin`, строгий `sanitizePayload`) для мгновенной диагностики клиник техподдержкой; для облачного SaaS — опциональный экспорт OpenTelemetry OTLP (выключен по умолчанию на ПК клиники, 0 оверхеда на 4 ГБ ОЗУ!).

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

#### Волна B1 — Неубиваемое ядро PG18, Single-TX Atomic Idempotency и защита от OOM [Tier 1 / P0] — ✅ DONE (`Wave-B1-Agent`, `2026-12-01` `[pending commit by L1]`)
- **Связанные дефекты:** `DB-1`, `DB-2` (advisory lock), `DB-5` (fsync + migrationHead), `API bodyLimit`, `Idempotency Rotten Seed`.
- **Граница владения файлами (Exclusive Ownership):**
  - `apps/api/src/db/{client.ts,migrate.ts,poolWatchdog.ts,resilientTransaction.ts}`
  - `apps/api/src/serverModules/index.ts`
  - `apps/api/src/core/routeFactories.ts` (добавление Single-TX idempotency hook внутрь `defineTenantMutation`)
  - `apps/api/src/plugins/idempotencyPlugin.ts` & `apps/api/src/plugins/idempotencyModules/*`
  - `apps/api/src/services/backup/{tenantSnapshotSerializer.ts,streamingSnapshotRestorer.ts}`
- **Точный порядок шагов:**
  1. В `db/client.ts:80-86` добавить `options: "-c statement_timeout=... -c lock_timeout=5000 -c idle_in_transaction_session_timeout=25000"`. В `resilientTransaction.ts` добавить `"55P03"` в `RETRYABLE_PG_CODES`. В `poolWatchdog.ts` при `waitingCount > 0` использовать отдельный короткоживущий `new pg.Client()` для `pg_terminate_backend`.
  2. В `db/migrate.ts` обернуть `runMigrations()` в `pg_advisory_lock(hashtext('dente_schema_migrations_v1'))` + `SET statement_timeout = '0'`.
  3. В `streamingSnapshotRestorer.ts:345` выставить `SET LOCAL statement_timeout = '0'` и добавить валидацию `frame.migrationHead` относительно `_dente_migrations`. В `tenantSnapshotSerializer.ts:363` добавить `fh.sync()` перед `fsp.rename()`.
  4. В `serverModules/index.ts:61` снизить глобальный `bodyLimit` с `1 GiB` до `2 * 1024 * 1024`, выставив явные route-level лимиты для миграций/импортов/DICOM.
  5. Пересобрать `idempotencyPlugin.ts` + `idempotencyStorageEngine.ts`: убрать запись в `sync_idempotency_records` (хардкод `entityKind: "payment"`), перенести идемпотентность `defineTenantMutation` внутрь **одной** PG-транзакции (`INSERT ... ON CONFLICT DO NOTHING` -> business write -> `UPDATE completed` -> `COMMIT`), заменить `new Map` на `BoundedTtlMap` (или убрать in-memory кэш), добавить TTL-очистку просроченных `idempotency_keys` батчами по 1000 строк.
- **Машинные DoD-гейты волны B1:**
  - Интеграционный тест: при искусственном падении/откате внутри `defineTenantMutation` запись `idempotency_keys` откатывается атомарно; при успехе выполняется **ровно 1 PG-транзакция** (замер счётчиком `BEGIN`/`COMMIT` на mock/live pool); при одновременных 2 запросах с одним `Idempotency-Key` второй получает replay/409 без двойного исполнения.
  - Тест гонки `migrate.ts`: два параллельных `Promise.all([runMigrations(), runMigrations()])` завершаются с 0 ошибками.
  - Тест `streamingSnapshotRestorer`: архив с будущей версией `migrationHead` отклоняется до `BEGIN`/`DELETE`.
  - `check:diff`, `check:ratchet`, `check:migration-drift`, `typecheck`, `test:infra` = 0.

---

#### Волна B2 — 100% финализация `routeFactories`, Единый Периметр Auth/RBAC и оптимизация 152-ФЗ Warden [Tier 1 / P0] — ✅ `[Horizon-B2-Phase2]` + `[Horizon-B2-B3B-RouteFactoriesFinals]` DONE (`2026-12-02`, `committing --only in main`: `check:route-factories` `1064` файлов / `1408` фабрик [`Query=230, Mutation=245, Stream=726, Public=176, Webhook=31`], `rawHttpRoutes 340→15→4` [строго 4 WS upgrade `speechLive.ts`/`websocket.ts`], `tenantTxSelfManaged 179→11→0`, `permission:"public" 651→82→0`, `withTenantCtx 234→40→0`, `accessGuard 305→36→0`, удалён `@deprecated LegacyPublicStreamPermission` в `core/routeFactories.ts`; `check:backend-rot`: `unvalidated_req_input_cast 74→69/85`, `drizzle_for_update_without_order 212→209/212`, все 14+8 базовых правил = `0`; `check:doors = 0`, `check:encoding = 0`, `check:ratchet -- --no-tighten = EXIT 0 [9936]`, `audit:dice --strict --seed 20261202 = 200/200`, PG18 `214/214 PASS` [в т.ч. `waveB2B3BRouteFactoriesFinals 5/5`])
- **Статус `B2-B3B-RouteFactoriesFinals` ✅ DONE (`committing --only in main`, `2026-12-02`):**
  - Закрыты все 18 файлов `permission: "public"` (`82→0`), все 24 файла `withTenantCtx` (`40→0`), все 36 импортов `accessGuard` в `routes/**` (`36→0`, перенос в `security/{clinicalReadGuard,tenantContext}.ts`), все 11 `raw`/`tenantTxSelfManaged` маршрутов `smartImports.ts` (`11→0`), а также удалены `LegacyPublicStreamPermission` / `"public"`-ветка `defineStreamRoute` в `core/routeFactories.ts` и починены невалидные RBAC-литералы в `integrations/diagnocat.ts` (`"imaging.read"→"workstation.read"`) и `shifts/index.ts` (`"cashbox.*"→"finance.*"`).
  - Добавлен `missingOrgStatusCode?: 401 | 403` в `unifiedAuthPerimeter.ts` (для `/api/v1/doctors` `401 AuthRequired`), убраны Boy-Scout `unvalidated_req_input_cast` (`invoicePayWrapper.ts`, `commerceMl.ts`, `createInvoiceHandler.ts`, `getInvoiceByIdHandler.ts`), raw `db` в `validatePlanHandler.ts` и неупорядоченные `.for("update")` (`payrollSettlementDbQueries.ts:429`, `generateInvoiceTransaction.ts:48`, `sbpWebhookProcessor.ts:29`).
  - Написан 6Г-сьют `apps/api/src/tests/routes/waveB2B3BRouteFactoriesFinals.test.ts` (`5/5 PASS`, живой PG18 + Mandate `8n` `solo_doctor` + отзыв сессии + BOLA + AST) и пройдены доменные PG18-пакеты (`214/214 PASS`, 0 fail, 0 skip).
- **Статус B2 Phase 2 — Final Non-Stop-Zone Sweep ✅ DONE (`committing --only in main`, `2026-12-02`):**
  - Переведены все оставшиеся не-стоп-зоновые домены (`speech`, `imaging_planning`, `hardware`, `health`, `max`, `telegramTreatmentPlanCloser`, `mdlp`, `mobileOta`, `photoBridgeRoutes`, `pharmacology`, `templates`, `waitlistMatches`, `yandexCalendar` + `agentSessionRoutes` / `copilot{Session,Message}Db`), добавлены перегрузки `defineStreamRoute` + `PublicRouteSpec.reason` + дефолты дженериков в `core/routeFactories.ts` и `createPatientSafeInDb<TDup>`; исправлены невалидные RBAC-права (`recognitionRoutes`, `dashboard`, `dicomReceiverRoutes`, `staffQueryRoutes`, `marketing`, `claimApprovalHandlers`, `policyQueryHandlers`), `evaluateClinicalAccess(staffRole, { isMedicalWorker })`, явные `runReadTx`/`runWriteTx`/`TenantDb` (`max`, `visitDraftCompleteHandler`, `botConfigs`, `channelOverview`, `yandexCalendar`, `pricelist/routeHandlers`, `egiszRoutes`); закрыты все 4 находки инквизитора (`pharmacology.ts:26` `.strict()`, `lab/pipelineRoutes.ts:67,75` + `warrantyPassportHandler.ts` GET строго `READ ONLY` + идемпотентный `POST .../warranty-passport`, `agentSessionRoutes.ts:348,600` отказ вместо fake 201 RAM fallback, `domain58CloudSyncAndWebSocketFixer.test.ts:226`), обновлены `wave10PerimeterAndMedicalSecrecyPenetration.test.ts` (под канонический внешний отказ `clinical.read`/`clinical.write`), `wave16SpecialtyWarrantyFixer.test.ts` (`W16-SPEC-04`) и `persistenceFlagDomainBoundary.test.ts` (`scheduleReservationLockHelpers.ts`).
  - Пруфы ПОСЛЕ: targeted `tsc` (API prod & tests вне стоп-зон) = `0`; `SERVER_BOOT_OK function`; `check:backend-rot` (`0` в скоупе, `savepoint_catch_returns_ok 2→0`, `unsealed_mutation_zod_schema 0`, `unvalidated_req_input_cast 74/85`; 2 `unbounded_memory_cache` в чужой `B5` `aiPrivacyFirewall.ts:407-408`); `check:doors = 0`; `check:encoding = 0` (`19731`); `audit:dice --strict` **`200/200 (100%, 0 дефектов)`**; `quality-ratchet --no-tighten` (`as Record 404→343`, `as T 5837→5475`, `empty catch 241→206`, `silent catch 284→257`, `.catch() 64→62`, `weak-only 28→3` [`0` API], `phantom 11→0`); PG18 + Fastify `526/526 PASS` по `58` сьютам (`238/238` + `279/279` + `9/9 persistenceFlagDomainBoundary`) + пост-фиксовый прогон `wave10` + `wave16` + `labOrderMoney` (`37/37 PASS`). (Остаток `raw/pub/withTenantCtx/accessGuard` строго в стоп-зоне `B3-B` и WS/M2 — финальное закрытие с выключением `LegacyPublicStreamPermission` переходит на финализацию `B3-B`.)
- **Статус B2 Phase 1 ✅ DONE (`99ffcaf783`, `2026-12-01`):**
  - Закрыта эскалация `owner -> superadmin` в `accessGuard.ts:154-169` (токен `owner` без валидного `DENTE_SUPERADMIN_SECRET` всегда получает `403`, в prod без секретов — `503`; `superadmin` проходит с проверкой `verifyActiveStaffSession`).
  - Удалена утечка `x-dente-admin-secret` из браузерного CORS `allowedHeaders` (`corsAndSecurity.ts:163-173`).
  - Оптимизирован `medicalSecrecyWarden.ts:688-768` через `WeakSet<FastifyRequest>` (ровно 1 `stripDiagnosisPayload` без повторного `JSON.parse` в `onSend`), dev-секреты и demo-токены консолидированы в `security/bypass.ts:68-107`, добавлен флаг `isMedicalWorker` для роли `owner` (`medicalSecrecyWarden.ts:192-212`, `identity.ts:122-124,189-203`, `unifiedAuthPerimeter.ts:61,246,320,350,388`).
  - В `routeFactories.ts:67,101,150` запрещён `permission: "public"` на уровне типов в `defineTenantQuery`/`defineTenantMutation` (`TenantPermissionRequirement = Exclude<PermissionRequirement, "public">`), а в `StreamRouteSpec` вынесен явный `@deprecated LegacyPublicStreamPermission`.
  - Создан AST-инспектор `scripts/check-route-factories.mjs` + `package.json` `"check:route-factories"` (базовый срез для Phase 2: `1053` файла роутов, `1106` фабрик [Query=82, Mutation=124, Stream=780, Public=104, Webhook=16]; остаток: `rawHttpRoutes=340` в 70 файлах, `tenantTxSelfManaged=179` в 70 файлах, `permission: "public"`=651 в 180 файлах, `withTenantCtx`=234 в 116 файлах, `accessGuard` imports=305).
  - Написан интеграционный сьют `apps/api/src/tests/security/waveB2AuthPerimeterCore.test.ts` (`5/5 PASS`); `99/99` в 8 смежных сьютах PASS; `tsc -p apps/api/tsconfig.json --noEmit` = `0`, `check:backend-rot` = `0/14`, `check:doors` = `0`, `check:ratchet -- --no-tighten` `8339 -> 8285`.
- **Статус B2 Phase 2 — Batch 1 ✅ DONE (`99ffcaf783`, `2026-12-01`):**
  - Переведены все `16` роут-файлов Batch 1 (`auth/{loginRoutes,registrationRoutes}.ts`, `staff/staffMutationRoutes.ts`, `staffChat/{intercomRoutes,messageRoutes}.ts`, `telephony/{telephonyCallLifecycleHandler,telephonyRecordingStreamHandler}.ts`, `communicationReceipts.ts`, `telegramBotLoyalty/telegramReferralActionHandlers.ts`, `telegram/webhookIngress.ts`, `vk/webhookRoute.ts`, `whatsappModules/{mediaHandlerRoutes,messageSenderRoutes,templateManagerRoutes}.ts`, `whatsappWebhookRoutes.ts`, `cryptoProNativeRoutes.ts`) с `rawHttpRoutes` (`55 → 0`), `tenantTxSelfManaged` (`33 → 0`), `permission:"public"` (`1 → 0`), `withTenantCtx` (`16 → 0`) и `accessGuard` (`9 → 0`) на канонические `routeFactories.ts` (`defineTenantQuery`, `defineTenantMutation`, `defineStreamRoute`, `definePublicRoute`, `defineWebhookRoute`).
  - В `staffMutationRoutes.ts` закрыта уязвимость устаревшей роли в JWT: при `isDeactivating || isRoleChanged || isAuthorityChanged` сбрасывается `currentSessionId = null` и вызывается `onTenantTxCommit(() => invalidateStaffSessionCache(...))`. В `templateManagerRoutes.ts` / `messageRoutes.ts` устранён дедлок Fastify 5 `reply` thenable внутри `executeIdempotentMutationTx` (зафиксирована проблема в `unifiedAuthPerimeter.ts:554` / `tasks.ts:242`).
  - Написан 6Г-сьют `apps/api/src/tests/routes/waveB2RouteFactoriesBatch1.test.ts` (`5/5 PASS`) + пройдено `15` смежных доменных API-сьютов (`194/194 PASS`, `0` ошибок `tsc` и `0` долга `ratchet`/`backend-rot` в скоупе Batch 1). Общий срез `check:route-factories`: `rawHttpRoutes 340→156 (27 файлов)`, `tenantTxSelfManaged 179→61 (27 файлов)`, `permission:"public" 651→641`, `withTenantCtx 229→177`, `accessGuard 305→273`.
- **Статус B2 Phase 2 — Batch 2 + `D-14` ✅ DONE (`99ffcaf783`, `2026-12-01`):**
  - Переведены все `18` роут-файлов Batch 2 (`migrationRoutes/migrationExecutionRoutes.ts`, `migrationRunRoutes/migrationValidationHandlers.ts`, `dicomweb/{modules/dicomwebRegistration,stowModules/stowRegistration}.ts`, `egisz/{n3HealthRoutes,n3/n3EmkRoutes,n3/n3EventLogAndNsiRoutes,n3/n3PixRoutes}.ts`, `fileModules/{fileUploadHandlers,patientAttachmentsHandlers,visitAttachmentsHandlers}.ts`, `insuranceRoutes/{guaranteeLetterModules/guaranteeLetterMutationHandlers,guaranteeLetterModules/guaranteeLetterUsageHandlers,insuranceAnalyticsHandlers,policyModules/policyMutationHandlers}.ts`, `integrations/prodoctorov/prodoctorovRouteHandlers.ts`, `omnichannelBots/index.ts`, `outbox/outboxAndCampaignRoutes.ts`) с `rawHttpRoutes` (`91→0`), `tenantTxSelfManaged` (`72→0`), `permission:"public"` (`3→0`), `withTenantCtx` (`26→0`) и `accessGuard` (`15→0`) на канонические `routeFactories.ts` (`defineTenantQuery=9`, `defineTenantMutation=17`, `defineStreamRoute=50`, `defineWebhookRoute=8`).
  - Исключено удержание PG18-транзакций во время внешнего `fetch`/стриминга в `n3/*`, `dicomweb/*`, `fileModules/*`, `migration*`, `omnichannelBots/index`, `outboxAndCampaignRoutes`; устранены `reply.code().send()` дедлоки Fastify 5 в `defineTenantMutation`; закрыт `D-14`.
  - Написан 6Г-сьют `apps/api/src/tests/routes/waveB2RouteFactoriesBatch2.test.ts` (`6/6 PASS`) + пройдены профильные PG18-сьюты (`0` ошибок `tsc` по скоупу prod/tests, `0` долга `check:ratchet` и `check:backend-rot` в 18 файлах, `check:ratchet -- --no-tighten` `as Record 417→409`, `as T 5990→5916`, `x! 865→863`). Общий срез `check-route-factories`: `rawHttpRoutes 16 (4 файла)`, `tenantTxSelfManaged 15 (4 файла)`, `permission:"public" 605`, `withTenantCtx 170`, `accessGuard 259`.
- **Статус B2 Phase 2 — Batch 3 ✅ DONE (`[pending commit by L1]`, `2026-12-01`):**
  - Переведены все `18` роут-файлов Batch 3 (`cashbox/balanceModules/balanceRoutes.ts`, `cashbox/cashboxShiftModules/{shiftLifecycleRoutes,shiftReconciliationRoutes}.ts`, `cashbox/installmentModules/{installmentContractsRoutes,installmentTranchePayRoutes}.ts`, `family/familyGroupWriteRoutes.ts`, `fiscal/receiptRoutes/index.ts`, `payments/sberWebhook/index.ts`, `sberbankRoutes/{sberbankCancelReconcileRoute,sberbankPayRoute,sberbankStatusRoute}.ts`, `sbp/sbpRouteHandlers.ts`, `scheduleModules/{scheduleClipboardRoutes,scheduleTimeReservationsRoutes}.ts`, `patientDuplicates.ts`, `patientRelationships.ts`, `settings/clinicProfileRoutes.ts`, `settings/staff/memberRoutes.ts`) с `rawHttpRoutes` (`89→0`), `tenantTxSelfManaged` (`25→0`), `permission:"public"` (`21→0`), `withTenantCtx` (`10→0`) и `accessGuard` (`12→0`) на канонические `routeFactories.ts` (`defineTenantQuery`, `defineTenantMutation`, `defineStreamRoute`, `defineWebhookRoute`, `definePublicRoute`).
  - Устранён баг записи `ensureOrganizationCashBoxes` на `GET` (`/api/cash/shift-reconciliation`, `/api/cashbox/shift`, `/api/fiscal/x-report`) в PG18 `READ ONLY`; вынесен `wsBroker.broadcastToOrganization` в `onTenantTxCommit` в `familyGroupWriteRoutes.ts` и `scheduleTimeReservationsRoutes.ts`; проброшен `txClient: tx` и явный `tx` в `clinicProfileRoutes.ts` / `familyGroupWriteRoutes.ts`; устранены `return reply.code().send()` / `return reply` thenable в `defineTenantMutation`/`defineTenantQuery` (`balanceRoutes`, `installmentContractsRoutes`, `familyGroupWriteRoutes`, `scheduleClipboardRoutes`, `scheduleTimeReservationsRoutes`, `patientRelationships`) и пробельный `name` в `familyGroupWriteRoutes`; убраны слепые `as` касты в `shiftLifecycleRoutes.ts`, `sbpRouteHandlers.ts`, `patientDuplicates.ts`, `patientRelationships.ts`; закрыт обход `patientReferenceColumns()` под `strictUnscopedDbTrapStorage` в `patientDuplicates.ts`.
  - Написан 6Г-сьют `apps/api/src/tests/routes/waveB2RouteFactoriesBatch3.test.ts` (`8/8 PASS`: `401/403`, `409/422` конфликт `Idempotency-Key`, строгая `.strict()` валидация, `SET LOCAL ROLE` + `FORCE RLS`) + обновлены auth-заголовки `staffCredentialsBody.test.ts` (`6/6 PASS`) + пройдены `20` профильных PG18-сьютов (`132/132 PASS`, `0` ошибок `tsc` prod/tests по скоупу, `check:backend-rot` `0/19`, `check:doors = 0`, `check:encoding = 0`, `check:diff = 0`, `check:ratchet -- --no-tighten` = `0` регрессий, `TOTAL DEBT: 8111`). Общий срез `check-route-factories`: `1054` файлов, `1369` фабрик (`Query=114, Mutation=192, Stream=913, Public=119, Webhook=31`), остаток: `rawHttpRoutes 16 (4 файла)`, `tenantTxSelfManaged 15 (4 файла)`, `permission:"public" 605 (167 файлов)`, `withTenantCtx 170 (93 файла)`, `accessGuard 259 (259 файлов)`.
- **Статус B2 Phase 2 — Batch 4 ✅ DONE (`99ffcaf783`, `2026-12-01`):**
  - Переведены все `14` роут-файлов Batch 4 (`agent/agentSettingsAndMemoryRoutes.ts`, `audit.ts`, `imaging/{aiAnalysisRoutes,modules/studiesRegistration,pacsRoutes,sensorOfflineRoutes}.ts`, `ingestion.ts`, `intraoralScansRoutes.ts`, `leadsModules/leadCrudRoutes.ts`, `loyaltyModules/loyaltyReferralRoutes.ts`, `marketingModules/promos/{marketingChannelRoutes,marketingPromoHandlers}.ts`, `messageTemplates.ts`, `outbox/templateAndSettingsRoutes.ts`): в скоупе Batch 4 `rawHttpRoutes 89→0`, `tenantTxSelfManaged 34→0`, `permission:"public" 21→0`, `withTenantCtx 7→0`, `accessGuard 10→0`, `check:ratchet` касты `32→0`.
  - Внешний AI/PACS/FS I/O и ленивые сидеры на `GET` (`/api/referrals/my-code/:patientId`, `/api/*/message-templates`, `/api/audit/*`) переведены на `defineStreamRoute` (`runReadTx`/`runWriteTx`) без удержания TX при внешнем I/O; в `leadCrudRoutes.ts` WS-рассылка вынесена в `onTenantTxCommit`; сохранено отклонение `400` для невалидного опционального `Idempotency-Key`.
  - Написан честный 6Г-сьют `apps/api/src/tests/routes/waveB2RouteFactoriesBatch4.test.ts` (`5/5 PASS`) + пройдены `16` смежных доменных API-сьютов (`113/113 PASS`, `0` fail, `0` skip, `0` ошибок `tsc` prod/tests в скоупе, `check:backend-rot = 0` в Batch 4, `check:doors = 0`, `check:encoding = 0`, `check:ratchet -- --no-tighten` `8231→8149`, `check:route-factories`: `rawHttpRoutes 246→16 [4 stop-zone files]`, `tenantTxSelfManaged 115→15 [4 files]`, `permission:"public" 647→605`, `withTenantCtx 201→170`, `accessGuard 283→259`, `Total factory calls 1183→1369`).
- **Статус P0 Fix — Защита от `FastifyReply.then` Deadlock в TX (`unifiedAuthPerimeter.ts` / `routeFactories.ts` / `tasks.ts`) ✅ DONE (`99ffcaf783`, `2026-12-01`):**
  - Устранён круговой deadlock Fastify 5 (`FastifyReply.prototype.then` + `eos(this.raw)`) внутри открытой PG18 TX в `apps/api/src/security/unifiedAuthPerimeter.ts:406-746` (`executeWithBufferedReplyInTx`, `flushBufferedReplyAfterTx`, `runDirectMutationWithoutIdempotency`) и `apps/api/src/core/routeFactories.ts:19-28,281-300,357-376,454-480,563-585,725-745` (`defineTenantQuery`, `defineTenantMutation`, `runScopedTxWithBufferedReply` для `defineStreamRoute`/`defineWebhookRoute`).
  - Переведены `apps/api/src/routes/tasks.ts:180-356` и `16` чистых не-стоп-зоновых роут-файлов (`clinicalImplants/installationRoute.ts`, `surgery/index.ts`, `treatmentPlanRoutes.ts`, `clinicalBundlesRoutes.ts`, `periodontogram/{routesMutationsSites,routesMutationsTeeth}.ts`, `clinicWorkflows.ts`, `waitlist.ts`, `orthodontics/{alignerRoutes,archwireRoutes,stageRoutes}.ts`, `patientRecall/{candidateRoutes,inviteRoutes,statusRoutes}.ts`, `schedule/slotLeaseRoutes.ts`, `expenses.ts`) на канонический возврат и Zod-схемы (`0` оставшихся `return reply.*`).
  - Регресс-тесты в `p1RoutesIdempotencyAndAuth.test.ts` и `rlsRouteFactoriesAndPerimeter.test.ts` (`12/12 PASS`, `< 500ms`, `idle in transaction = 0`) + `51/51 PASS` в `14` смежных сьютах, `check:backend-rot` `19/19 = 0`, `check:route-factories = 0`, `check:doors = 0`, `check:encoding = 0`, `check:ratchet -- --no-tighten` `8157→8141` (`-16`).
- **Связанные дефекты:** `API routeFactories half-measure` (340 сырых в 70 файлах + 651 `defineStreamRoute(public)` + 234 `withTenantCtx`), `SEC-1` (`accessGuard` 305 -> 0 в роутах, `requirePermission` audit storm, `owner -> superadmin` escalation [FIXED B2.1], CORS `x-dente-admin-secret` [FIXED B2.1]), `SEC-3` (`medicalSecrecyWarden` double-parse [FIXED B2.1]).
- **Граница владения файлами:**
  - `apps/api/src/core/routeFactories.ts` (типовой запрет `permission: "public"` в tenant-фабриках)
  - `apps/api/src/security/{unifiedAuthPerimeter.ts,identity.ts,medicalSecrecyWarden.ts,bypass.ts,permissionsModules/permissionGuards.ts}`
  - `apps/api/src/accessGuard.ts`, `apps/api/src/serverModules/corsAndSecurity.ts`
  - Все 70 файлов сырых маршрутов (`340` роутов) + пакетный перевод `651` `defineStreamRoute(public)` (разбивается на 4–5 субагентов по доменным папкам: `auth/staff/telephony/messengers` [Batch 1], `cashbox/fiscal`, `imaging/dicomweb`, `clinical/patients/settings`, `audit/sync/onboarding`).
  - Контракты поддержки `F1`/`F3`/`F10`: лёгкий `GET /api/bootstrap` (`<15 KB` ✅ DONE `bootstrapRoutes.ts`), keyset `(updated_at, id)` на `/api/patients` & `/api/invoices` (✅ DONE), честный `409 Conflict { serverEntity, serverUpdatedAt }` (✅ DONE), `GET /api/catalogs/*` с `ETag` (304) (✅ DONE `catalogsRoutes.ts`), `GET/PATCH /api/settings/branding`, `POST /api/pricelist/bulk-adjust`.
- **Точный порядок шагов:**
  1. Устранить уязвимость `accessGuard.ts` (`owner -> superadmin`) и убрать `x-dente-admin-secret` из `corsAndSecurity.ts` (**`✅ DONE B2 Phase 1`**).
  2. Оптимизировать `medicalSecrecyWarden.ts` через `WeakSet<FastifyRequest>`, консолидировать dev-секреты в `security/bypass.ts`, добавить `isMedicalWorker` для `owner` (**`✅ DONE B2 Phase 1`**).
  3. Запретить `permission: "public"` в `defineTenantQuery`/`defineTenantMutation` и включить `check:route-factories` (**`✅ DONE B2 Phase 1`**, осталось убрать `@deprecated LegacyPublicStreamPermission` в `StreamRouteSpec` после перевода 651 роута).
  4. Перевести все 70 файлов (`340` маршрутов) с сырого `app.get/post/...` на фабрики; удалить `179` флагов `tenantTxSelfManaged`.
  5. Развести `651` `defineStreamRoute(public)` на честные `defineTenantQuery` (`READ ONLY`), `defineTenantMutation` (с Zod `.strict()` `bodySchema`) и `defineStreamRoute` (только реальные стримы/внешний `fetch`, с реальным `permission`).
  6. Заменить оставшиеся `234` вызова `withTenantCtx` (`116` файлов) на явные `withTenantReadCtx`/`withTenantWriteCtx` (удалить алиас `withTenantCtx`), удалить `requirePermission` и свести `305` импортов `accessGuard.ts` → `0`.
- **Машинные DoD-гейты волны B2:**
  - Новый AST-гейт `scripts/check-route-factories.mjs`: `0` сырых `app.get/post/...` в `apps/api/src/routes/**`, `0` `tenantTxSelfManaged`, `0` `permission: "public"` вне `definePublicRoute`/`defineWebhookRoute`, `0` вызовов `withTenantCtx`.
  - Регресс-тесты: `owner` получает `403` на `requireSuperadmin` без `DENTE_SUPERADMIN_SECRET`; `medicalSecrecyWarden` вызывает `stripDiagnosisPayload` ровно 1 раз на JSON-ответ.

---

#### Волна B3 — Непробиваемый финансовый леджер, `ROT-015` Эшелон 2 и закрытие периодов [Tier 1 / P0]
- **Связанные дефекты:** `DB-4` (36 `*Rub` колонок + `bigint` mode), `FIN-1` (PnL 2× возврат), `FIN-2` (Period Freeze + append-only `cash_operations` + ЗП доверие клиенту), `FIN-3` (строковые `[ref:]`/`[invoice:]` -> FK), `FIN-5` (СНО `usn_income` хардкод + двойной Z-отчёт + `fiscal_receipt_queue.client_mutation_id` + пустой `catch` в `invoiceBalanceReconciler`), `FIN-6` (`LedgerIntegrityReconciler`).
- **Граница владения файлами:**
  - `apps/api/src/db/schema/{finance.ts,billingModules/*,clinical/treatmentPlans/*,clinical/clinicalRulesModules/clinicalStopFactorsTables.ts,clinical/documents/generatedDocumentsTable.ts,inventory/*}` + миграции `0309..0313`.
  - `apps/api/src/routes/financialPnl.ts`, `apps/api/src/routes/cashbox/**`, `apps/api/src/routes/payroll*`, `apps/api/src/routes/billingRoutes/invoiceBalanceReconciler.ts`, `apps/api/src/routes/fiscal/**`, `apps/api/src/routes/insuranceRoutes/**`.
  - Новый сервис `apps/api/src/services/finance/ledgerIntegrityReconciler.ts`.
- **Точный порядок шагов:**
  1. **Немедленный фикс FIN-1:** исключить `isRefund`/`isAnnulled`/`isStorno` в `financialPnl.ts:320-327`, сохранять отрицательные нетто-бакеты, добавить флаг `payrollDegraded` вместо молчаливого `0`.
  2. **Схема + миграция (FIN-2, FIN-3, FIN-5):** создать таблицу `accounting_periods` + guard `assertAccountingPeriodOpen`; добавить PG-триггер `append-only` на `cash_operations` (перевести `payrollSettlementDbQueries.ts:351-434` с `UPDATE` на сторно-проводки!); добавить FK-колонки `payments.parent_payment_id`, `payments.invoice_id`, `payments.installment_contract_id`, `installment_contracts.invoice_id`, `fiscal_receipt_queue.client_mutation_id` (+ `UNIQUE`) с backfill из `[ref:]`/`[invoice:]`/`payload_json`.
  3. **Фиксы 54-ФЗ и ЗП:** брать `taxationSystem` в `refundExecutionEngine.ts:491` из настроек клиники; в `shiftCloseHandler.ts` фиксировать `closing` + `idempotencyKey` до вызова `LanKktDriverService.closeShift()`; убрать доверие клиентским суммам в `payrollSettlementHandlers.ts:325-339`; заменить пустой `catch {}` в `invoiceBalanceReconciler.ts:109` на лог + задачу ручной сверки склада.
  4. **Закрыть `ROT-015` Эшелон 2:** мигрировать оставшиеся 36 `*_rub` колонок на `*_kopecks BIGINT` (`mode: "number"` повсеместно, убрать смесь `bigint`/`number` в `finance.ts` и убрать глобальный `BigInt.prototype.toJSON` из `db/client.ts`!), переключить `cronAnalyticsWorker.ts` и все роуты на `*_kopecks`, выполнить `DROP COLUMN *_rub`.
  5. Реализовать `LedgerIntegrityReconciler` (5 инвариантов в `READ ONLY` TX + endpoint `GET /api/finance/reconciliation/integrity`) и обеспечить временные ряды `timeseries[]` (`/api/v1/manager/reports/financial`) + `30d` ряд (`/api/doctor/my-earnings?range=30d`) для `F9-B`.
- **Машинные DoD-гейты волны B3:**
  - `git grep -E "(Rub|_rub)\b" apps/api/src/db/schema/` = **0 реальных колонок**.
  - Интеграционный тест P&L: оплата 10 000 ₽ + возврат 10 000 ₽ -> чистая выручка `0 ₽`, операционные расходы `0 ₽` (а не `-10 000 ₽`!).
  - Интеграционный тест `accounting_periods`: возврат за закрытый прошлый месяц проходит текущей датой с созданием `payroll_clawback_adjustment` в текущем открытом периоде, попытка мутировать прошлый период задним числом возвращает `409 AccountingPeriodClosed`.
  - `LedgerIntegrityReconciler` возвращает `discrepancies: []` на полном E2E-цикле (оплата + сплит + аванс + возврат + ЗП + смена).

> **Статус подпакета `B3-A` (Runtime Ledger Fixes — `✅ DONE`, 2026-12-01):**
> - Закрыты все runtime-пункты `B3-A` без DDL (`0309_*` / `ROT-015` Эшелон 2 / `accounting_periods` / append-only `cash_operations` / FK остаются чётко открытыми для фазы **`B3-DDL / B3-B`**):
>   1. `apps/api/src/routes/financialPnl.ts`: исключены возвраты/сторно (`isRefund`, `isAnnulled`, `isStorno`, `refundId`, `income_return`) из `expenseOps`, учтены оригинальные платежи с `refundedInPlace: true` для исключения 2× возврата в P&L (`10 000 ₽ paid + 10 000 ₽ refunded => netRevenueKopecks=0, operatingExpensesKopecks=0`), сохранены отрицательные нетто-бакеты и добавлен явный флаг `payrollDegraded`.
>   2. `apps/api/src/routes/billingRoutes/invoiceBalanceReconciler.ts`: пустой `catch {}` вокруг savepoint сторно расходников заменён на структурный `reconcilerLogger.warn(...)` + пост-коммит постановку `warehouse_manual_reconciliation` через `onTenantTxCommit` + `TaskQueueService.enqueue`.
>   3. `apps/api/src/routes/cashbox/refundModules/refundExecutionEngine.ts`, `cashboxRefundRoutes.ts`, `refundModules/types.ts`, `services/familyWallet/modules/{familyRefundOperation,familyWalletFacade}.ts`: удалён хардкод `taxationSystem: "usn_income"` (читается из `organizations.workspaceFeatureFlags` через `normalizeTaxationSystem`), введена жёсткая блокировка списания `card`/`sbp`/`online`/`bank_transfer` возвратов из физического ящика `"main"`.
>   4. `apps/api/src/routes/cashbox/cashboxShiftModules/shiftCloseHandler.ts` + `cashbox/types.ts`: реализована 3-фазная защита от двойного Z-отчёта (атомарный claim `status = "closing"` + `closeIdempotencyKey` до вызова `LanKktDriverService.closeShift()`, idempotent replay, `409 ShiftCloseInProgress`).
>   5. `apps/api/src/routes/payrollModules/payrollSettlementHandlers.ts`: убрано доверие клиентским суммам (`clientGrossKop`, `clientPayoutKop` и `carryOverDebtKopecks` больше не перетирают PG18 расчёт и перенос долга), добавлены `ORDER BY id ASC FOR UPDATE` блокировки и аудит-логирование расхождений.
>   6. `apps/api/src/services/finance/ledgerIntegrityReconciler.ts` + endpoint `GET /api/finance/reconciliation/integrity` (`defineTenantQuery`, `READ ONLY` TX): реализованы 5 инвариантов сверки леджера + PG18 интеграционный сьют `apps/api/src/tests/finance/waveB3FinancialLedgerIntegrity.test.ts` (`7/7 PASS`).
>   - **Статус `B3-B` (`✅ DONE`, 2026-12-02, `DDL 0309 / ROT-015 Эшелон 2 / F9-B`):**
>     - Применена DDL-миграция `0309_finance_ledger_rot015_and_periods.sql` на живом PG18 (`127.0.0.1:5432`): таблицы `accounting_periods` и `payroll_clawback_adjustments` (`FORCE RLS`), append-only триггер `cash_operations` (`42501` на `UPDATE`/`DELETE`/`TRUNCATE` с явным scope-исключением `app.allow_fixture_cash_ops_purge = 'on'` только для канонической демо-организации `01a00000-...`), FK (`payments.{parent_payment_id,invoice_id,installment_contract_id}`, `installment_contracts.invoice_id`, `fiscal_receipt_queue.client_mutation_id` + `UNIQUE`), **ROT-015 Эшелон 2** (36 `*_rub` колонок переведены на `*_kopecks BIGINT` `mode: "number"`, `0 *_rub` колонок в `db/schema/`), снесён глобальный `BigInt.prototype.toJSON` из `db/client.ts` (добавлен `core/safeJson.ts`).
>     - Реализованы `accountingPeriodsService.ts` + `accountingPeriodsRoutes.ts` (`409 AccountingPeriodClosed`), сторно вместо `UPDATE`/`DELETE` в `expenses.ts` и `payrollSettlementDbQueries.ts`, `payroll_clawback_adjustments` и фикс `visits.appointmentId -> appointments.doctorUserId` в `refundExecutionEngine.ts`, фикс `*Kopecks` в `createInvoiceHandler.ts`, вынос `reply.send()` за `COMMIT` в `sberbankWebhookHandlers.ts`, удаление утечки `APP_URL` в `sberbankPayRoute.ts`, DTO совместимость `installmentHelpers.ts`/`installmentContractsRoutes.ts`/`installmentTranchePayRoutes.ts`, перевод читателей `commerceMl/*` (`offersXmlGenerator.ts`, `modules/*`), временные ряды `timeseries[]` (`financialTimeseriesBuilder.ts`, `managerReportsRoutes.ts`, `financialPnl.ts`) и `my-earnings?range=30d` (`doctorMyEarningsHandler.ts`), 7 инвариантов `LedgerIntegrityReconciler`.
>     - Пруфы PG18 & Gates: `check:migration-drift = 0` (`198` таблиц, `2838` колонок, `49` enum, `298` SQL-файлов), `check:backend-rot = 0/19`, `check:doors = 0`, `check:encoding = 0`, `check:diff = 0`, `check:ratchet -- --no-tighten` = `EXIT 0` (`TOTAL DEBT: 8263 → 7621`), `GET /api/invoices/pending` = `200 OK` (`createInvoiceEndpoint.test.ts` `5/5 PASS`), все целевые PG18-сьюты `B3-B` (`waveB3BAccountingPeriodsAndLedgerRot015` `4/4`, `tier3-cross-feature-interactions` `10/10`, `demoShowcaseIsolationAndSeeder` `4/4`, `cashboxInstallmentsAndBalanceIntegrity` `3/3`, `wave7Acquiring` `8/8`, `wave9Fiscal` `7/7`, `redTeamPricelistBillingGatewayFamily` `8/8`, `redteamFinancePayroll1cRegression` `4/4`, `invoiceAndCashboxAcidStress` `4/4`, `doctorPayroll` `9/9`, `managerReports*` + `financial*` + `commerceMlDecomposed` + `serverConfigNamesNotLeaked` — `0` ошибок).

---

#### Волна B6 — Коммерческий Windows Electron `.exe`, DPAPI-хранилище и атомарное автообновление [Tier 1 / P0] — ✅ DONE (`2026-12-02`, `Horizon-B6-ElectronDesktopAndDpapi`, `DEL-1..DEL-4`)
- **Связанные дефекты:** `DEL-1`, `DEL-2`, `DEL-3`, `DEL-4`.
- **Граница владения файлами:** `electron/**` (удаление `embedded-postgres` из корневого `package.json` оставлено L1 из-за стоп-зоны и зависимости `scripts/test-db.mjs` / `scripts/start-local-db.mjs`, при `0` импортов `embedded-postgres` внутри `electron/**`).
- **Точный порядок шагов:**
  1. Собрать reproducible pipeline упаковки `electron/scripts/stage-desktop-resources.mjs`: упаковать Portable PG18 Windows x64 (`resources/pg18/`), production API bundle + `node_modules` (`resources/api/`), `apps/api/drizzle/` (`resources/api/drizzle/`), `apps/web/dist/` (`resources/web/dist/`).
  2. Создать `electron/src/desktopSecretVault.cjs` поверх `electron.safeStorage` (Windows DPAPI): автогенерация криптостойких `pgPassword`, `authTokenSecret`, `clinicEncryptionKey`, `vaultServiceToken`, одноразовый экспорт Recovery Key на печать для сейфа врача.
  3. Переписать `embeddedServerSupervisor.cjs` (+ `pg18ProcessManager.cjs`): запуск `pg_ctl.exe` напрямую из `resources/pg18/bin/` с `postgresql.conf` (`dente-hdd.conf`) для 4 ГБ/HDD; передача секретов из `desktopSecretVault` в `apiChildProcess`; увеличение `startupTimeoutMs` до `45 000 мс` + IPC события прогресса запуска (`dente:startup-progress`); `autoBackupVaultRunner.cjs` использует упакованный `resources/pg18/bin/pg_dump.exe` и ключ из `desktopSecretVault`.
  4. Переписать `windowLifecycleAndUpdater.cjs` + `main.cjs`: перед `quitAndInstall()` обязательный пре-миграционный бэкап -> остановка API и `pg_ctl stop -m fast` -> холодный снапшот `pgdata` -> флаг `update-in-progress.flag` -> проверка `/api/health` после перезапуска в течение 60с -> экран/протокол автоматического восстановления из снапшота при сбое миграции.
  5. Добавить GPU crash-loop fallback (`--disable-gpu`) в `electron/main.cjs` и `windowLifecycleAndUpdater.cjs`.
- **Пруфы выполнения (2026-12-02, `BACKEND/DESKTOP FOCUS OVERRIDE`):**
  - `node electron/scripts/stage-desktop-resources.mjs --dry-run` & `node electron/scripts/package-desktop.mjs`: `EXIT 0` (`PG18 auto_discovered`, `115` prod deps, `302` SQL, `18` CJS модулей, `electron-builder.json` на `resources/{pg18,api,web/dist}`).
  - `node --test-timeout=10000 --test electron/test/*.test.mjs electron/__tests__/*.test.mjs`: **`39/39 PASS` (`2.40s`)** (вкл. `waveB6DpapiPg18AndAtomicUpdater.test.mjs`).
  - `check:encoding = 0` (`19743`), `check:doors = 0`, `check:ratchet -- --no-tighten = EXIT 0` (`TOTAL DEBT: 9936`, `0` в `electron/**`), `audit:dice --strict` (`0` дефектов в `electron/**`).
  - *Ограничение живого `.exe` стенда на текущем хосте:* `node_modules/@embedded-postgres/windows-x64/native/bin` на хосте содержит `pg_ctl.exe`/`initdb.exe`/`postgres.exe`, но не содержит `pg_dump.exe` — для release NSIS/portable сборки с локальным `pg_dump.exe` задать `DENTE_PG18_BIN_DIR` на полный дистрибутив PG18 (при этом API `/api/settings/backup/create` `DENTETB2` работает через Node без `pg_dump.exe`).

---

#### Волна B4 — Честный Offline-First, защита от Split-Brain и масштабируемый WebSocket [Tier 2 / P1] — ✅ DONE (`2026-12-02`, `[Horizon-B4-OfflineSyncAndLan]`, `DDL 0312`, `SYNC-1..SYNC-6`)
- **Связанные дефекты:** `SYNC-1..SYNC-6`.
- **Граница владения файлами:**
  - `apps/api/src/services/sync/syncGateway/**`, `apps/api/src/routes/sync/**`
  - `apps/api/src/services/lanMesh*.ts`, `apps/api/src/routes/lanNetwork.ts`
  - `apps/api/src/services/websocketBroker.ts`, `apps/api/src/routes/websocket.ts`
  - `packages/shared/src/sync/**` (консолидация 4 CRDT -> 1 SSOT + HLC).
- **Точный порядок шагов:**
  1. `SyncAdministrativeHandlers.handlePaymentMutation`: полностью заменить голый `tx.insert(payments)` вызовом канонического `processCashboxPayment(..., spTx)` + проверка `sync_tombstones` во всех sync-хендлерах.
  2. `SyncAdministrativeHandlers.handleAppointmentMutation`: добавить проверку пересечения интервалов по врачу/креслу под `pg_advisory_xact_lock`, при коллизии сохранять с `hasScheduleConflict = true` + создавать задачу и WS-алерт (не удалять пациента!).
  3. Создать `sync_change_log (seq_id BIGSERIAL, organization_id, entity_kind, entity_id, op, changed_at)` + `updated_at` на `appointments`/`patient_invoices`; перевести `SyncStreamTransport.pullChanges` на `withTenantReadCtx` + единый keyset по `seq_id` с покрытием всех 15 клинико-финансовых сущностей и tombstones.
  4. Внедрить единый HLC (`maxDriftMs = 60_000`) и вырезать 3 неиспользуемых CRDT-движка из `packages/shared/src/sync/` (сохранив `resolveOdontogramToothConflict` Surface Union Merge!).
  5. В `lanMeshService.ts`: убрать хардкод `schemaVersion = 182` / `clinic-default`, заменить слепой multi-master failover на честный Survivable Offline Mode (IndexedDB Outbox на клиентах), задокументировав запрет двух независимых PG18-мастеров.
  6. Добавить PG18 `LISTEN/NOTIFY` мост в `websocketBroker.ts` + `wsBroker.disconnectUser(orgId, userId)` при logout/отзыве сессии + `lastSeqId` catch-up при реконнекте WS.
- **Пруфы выполнения (2026-12-02, `BACKEND FOCUS OVERRIDE`):**
  - Применена `0312_b4_offline_sync_changelog_and_conflicts.sql` на живой PG18 (`check:migration-drift = 0`: `208` табл., `2999` кол., `49` enum, `301` SQL; `backupSchemaParity.test.ts 3/3 PASS` для `196` табл.).
  - `SYNC-1..6` реализованы: `processCashboxPayment` + отложение офлайн-возвратов/непокрытых авансов в `"planned"` + `insertClinicalTaskCompat`, `findActiveTombstone`, `pg_advisory_xact_lock` в `clinicTimeZone` (`utc_date_slice_shift 1→0`), сохранение пересечений расписания (`isOverbooking=true`, `hasScheduleConflict=true`, `conflictGroupId`) + WS в `onTenantTxCommit`, `withTenantReadCtx` keyset по `sync_change_log.seq_id` на 15 сущностей, runtime-метаданные в `lanMeshService.ts`, единый `hlc.ts` (`60_000 мс`) + 2FP `git rm` 26 дублей CRDT, PG18 `LISTEN/NOTIFY` + кросс-брокерный `disconnectUser` + `SYNC_CATCHUP_DELTA` по `lastSeqId` с 152-ФЗ.
  - Тесты & Гейты: `45/45` (`shared`/`web` sync) + `81/81` (11 API-сьютов, вкл. `waveB4OfflineSyncLanAndWsStress.test.ts 4/4 PASS`) + `backupSchemaParity 3/3`, targeted `tsc = 0`, `check:backend-rot` (`0` базовых правил), `check:route-factories` (`0` в `sync/` и `lanNetwork.ts`), `check:doors = 0`, `check:encoding = 0`, `audit:dice --strict = 200/200 (100%)`, `quality-ratchet --no-tighten` (`TOTAL DEBT: 10104→10002 [-102]`).

---

#### Волна B5 — ИИ-периметр под 152-ФЗ (`AiPrivacyFirewall`), квотирование и единая шина очередей [Tier 2 / P0-Legal / P1] — ✅ DONE (`Horizon-B5-AiPrivacyFirewallAndOpsQueues`, `committing --only in main`, `DDL 0313`)
- **Связанные дефекты:** `AI 152-FZ Legal Blocker`, `AI Token Quota`, `8 Queue Subsystems`, `0 Circuit Breakers`.
- **Граница владения файлами:**
  - `apps/api/src/ai/privacy/aiPrivacyFirewall.ts` (новый SSOT), `apps/api/src/ai/router/agentRouterCore.ts`, `apps/api/src/ai/{clinicalModelRouter,visitDraft,treatmentPlanPersonalize,visiograph}.ts`, `apps/api/src/speech/**`
  - `apps/api/src/lib/outboundCircuitBreaker.ts` (новый SSOT)
  - `apps/api/src/services/tasks/TaskQueueService.ts`, `apps/api/src/services/daemons/**`, `apps/api/src/serverModules/lifecycleHooks.ts`, `apps/api/src/routes/systemRoutes/opsQueuesRoutes.ts`.
- **Точный порядок шагов:**
  1. Реализовать `AiPrivacyFirewall` (детектор и обратимый псевдонимизатор ФИО/телефона/ДР/СНИЛС/паспорта/полиса + вырезание DICOM-тегов перед Vision) и **обязательно** встроить его в центральный шлюз `agentRouterCore.ts`, `clinicalModelRouter.ts` и `speech/gateway/transcriptionEngine.ts` + настройку `clinic.aiPrivacyMode` (`disabled | rf_only | anonymized_cloud`).
  2. Создать таблицу `ai_usage_ledger` и `assertAiQuotaAvailable(orgId)` с поддержкой BYOK.
  3. Внедрить `DENTE_PROCESS_ROLE=all|api|worker` и глобальный HDD-семафор `maxBackgroundConcurrency = 1` (с backpressure при `pool.waitingCount > 0`), перевести `cachedSomaticAlerts`/`cachedZtlAlerts`/`cachedEmrAlerts` из массивов RAM `daemonScheduler.ts` в таблицу БД `proactive_clinical_alerts`, добавить индексированную колонку `idempotency_key` в `system_background_jobs`.
  4. Внедрить `OutboundCircuitBreaker` во все внешние адаптеры (ЕГИСЗ, МДЛП, Telegram, WhatsApp, Сбер, ProDoctorov, LLM/STT) и создать единый ops-контроллер очередей/DLQ `GET /api/system/ops/queues` + `POST .../retry`.
- **Машинные DoD-гейты волны B5:**
  - Red-Team тест `AiPrivacyFirewall`: на 50 синтетических клинических промптах с ФИО/СНИЛС/телефонами/МКБ-10 **0 байт ПДн** доходит до mock-транспорта Gemini/OpenAI/Groq, при этом врач получает ответ с восстановленным ФИО!
  - Тест Circuit Breaker: 5 подряд ошибок 503 внешнего шлюза переводят контур в `OPEN` (мгновенный fail-fast без удержания PG TX и сокетов).
- **Факт закрытия B5 (пруфы ПОСЛЕ финальной правки):**
  - Накачена `0313_b5_ai_privacy_usage_and_ops_queues.sql` на живом PG18 (`check:migration-drift = 0` [`210/3030/49`], `backupSchemaParity 3/3 PASS`), `check:backend-rot = 0`, `check:route-factories = 0` (`opsQueuesRoutes.ts`), `check:doors = 0`, `check:encoding = 0` (`19728`), `check:ratchet -- --no-tighten = 0` (`TOTAL DEBT: 9981`), `tsc` B5-скоупа = `0`.
  - Живые тесты PG18 + Red-Team + Circuit Breaker: `waveB5AiPrivacyFirewallAndQuota.test.ts` (**`5/5 PASS`**), `waveB5CircuitBreakerAndOpsQueues.test.ts` (**`5/5 PASS`**), `daemons.test.ts` (**`20/20 PASS`**), `sanpinAndInventory.test.ts` (**`17/17 PASS`**), транспорты (`sms`+`whatsapp`+`max`+`telegram`, **`32/32 PASS`**).

---

#### Волна B7 — Масштабирование PG18 на 1–5 лет, Media DR Vault, SecOps и Observability [Tier 2 / P1 — `✅ DONE` `03.12.2026`: `B7-A`, `B7-B` & `ROT-014` Squash]
- **Связанные дефекты:** `DB-3` (индексы, `pg_trgm`, партиции `audit_events`, keyset, `ROT-014` v1.0 Squash — ✅ DONE), `DB-5` (Media DR Vault — ✅ DONE), `SEC-2` (`withSuperuserBypass` `102 → 35` / `outsideResolver=15`, `0` в `daemons/biAnalytics/egisz/mdlp` — ✅ DONE), `SEC-4` (KeyRing `kid` в `DENTETB2` + SHA-256 хэш-цепочка `audit_events` & `clinical_audit_logs` — ✅ DONE), `SEC-5` (`ServerHealthWatchdog` 8 очередей + `fs.statfs` + `Diagnostics ZIP` + `dbQueryCount` + Slow Query Logger — ✅ DONE).
- **Граница владения файлами:**
  - ✅ `apps/api/drizzle/0000_canonical_baseline.sql` (`ROT-014` сквош `0000..0314` -> `drizzle/_archive/`, `migrate.ts` Dual-Mode `SQUASHED_THRESHOLD = 314`, `streamingSnapshotRestorer.ts`, `lanMeshService.ts`)
  - ✅ `apps/api/src/services/backup/mediaVaultSync.ts`, ✅ `apps/api/src/security/keyRing.ts` + `backupCryptoUtils.ts`/`streamingSnapshotRestorer.ts`/`tenantSnapshotSerializer.ts`, ✅ `apps/api/src/security/publicTokenResolver.ts`, ✅ `scripts/check-superuser-bypass.mjs`
  - ✅ `apps/api/src/observability/dbTelemetry.ts`, ✅ `apps/api/src/services/system/ServerHealthWatchdog.ts`, ✅ `apps/api/src/routes/systemRoutes/diagnosticsBundleRoutes.ts`
  - ✅ `apps/api/src/db/{auditHashChain,keysetPagination,tenantIterator}.ts` + снос `.offset(` и `withSuperuserBypass` в демонах/би-аналитике/outbox.
- **Точный порядок шагов:**
  1. ✅ (`B7-A DONE`) Добавлены `gin_trgm_ops` на `patients`, индексы аудита и удалены избыточные дубли индексов (`DDL 0314`; `EXPLAIN ANALYZE` 50k строк — `Bitmap Index Scan`, **`2.393 ms`** `< 15 ms`).
  2. ✅ (`B7-A DONE`) `audit_events` и `clinical_audit_logs` переведены на декларативное квартальное партиционирование (`RANGE (created_at)`, 9 партиций) + SHA-256 hash-chain (`prev_hash`, `entry_hash`, `auditHashChain.ts`).
  3. ✅ (`B7-A DONE`) Все критические `OFFSET`-запросы скоупа B7A (`patientSearchCore`, `export`, `documents/query`, `inventoryQuery`, `TaskQueueService`, `hddPerformanceConfig` и др.) переведены на `keysetPagination.ts` (вне скоупа осталось 4 точки).
  4. ✅ (`ROT-014 DONE`) Выполнен **v1.0 Canonical Migration Squash (`ROT-014`)**: `303` SQL -> `1` `0000_canonical_baseline.sql` + `302` в `drizzle/_archive/`, `duplicateDdlDebt: 8 -> 0`, Dual-Mode `migrate.ts`, `waveB7CanonicalSquashRot014` + `backupSchemaParity` + `streamingSnapshotRestorerMigrationHead = 8/8 PASS` (`check:migration-drift = 0`).
  5. ✅ (`B7-B DONE`) Потоковый `DENTE Media Vault Sync` (`mediaVaultSync.ts`).
  6. ✅ (`B7-A + B7-B DONE`) `withSuperuserBypass` сжат до `35` (`outsideResolver=15`, `b7bClearedViolations=0`, `0` в `daemons/biAnalytics/egisz/mdlp`), `npm run check:superuser-bypass`.
  7. ✅ (`B7-A + B7-B DONE`) `KeyRing` `kid` DR-restore (`pg_constraint` `19–48 мс`), `request.dbQueryCount` + Slow Query Logger (`dbTelemetry.ts`), `ServerHealthWatchdog` 8 очередей + `fs.statfs`, `POST /api/system/diagnostics-bundle` (`yazl` ZIP `< 2s`).
- **Машинные DoD-гейты волны B7:**
  - ✅ `EXPLAIN ANALYZE` поиска пациента по последним 4 цифрам на 50k строк: `Bitmap Index Scan`, **`2.393 ms < 15 мс`**; `check:migration-drift = 0`; `smoke:schema-duplicate-ddl = 0` (`duplicateDdlDebt: 0`); `waveB7CanonicalSquashRot014 3/3` + `waveB7ScaleAndPartitioning 4/4` + 25 PG18-сьютов `221/221 PASS`.
  - ✅ `check:superuser-bypass` = `35` (`outsideResolver=15`, `b7bClearedViolations=0`); `apps/api tsc = 0` (`global-api-tsc-zero`).
  - ✅ Тест `diagnostics-bundle` + `Media Vault` + `KeyRing`: `waveB7MediaDrWatchdogAndPublicBypass 5/5`, `ServerHealthWatchdog 16/16`, `backupSchemaParity 3/3`, `check:backend-rot = 0/3394`.

---

#### Волна B8 — Коммерческая экосистема: ДМС-реестры, Hybrid Cloud Edge Relay, SaaS Licensing и OpenAPI 3.1 SDK [Tier 3 / P2 — `✅ DONE` `03.12.2026`: `CloudRelay/SAX`, `DmsClaimsRegistry/Licensing` & `B8-Part3` `/api/v1` Cleanup]
- **Связанные дефекты:** `FIN-4` (ДМС реестры и акты сверки — ✅ DONE), `CloudRelay` Base64 OOM + нет серверной части (`✅ DONE`), `SaaS Control Plane / Licensing` (✅ DONE), `API Surface -> OpenAPI 3.1` (`✅ генерируется SDK`), `CommerceML XML regex -> SAX` (`✅ DONE`).
- **Граница владения файлами:**
  - ✅ `apps/cloud-relay/` + `apps/api/src/services/cloudRelayClient.ts` (`DCR1` `64 KiB` streaming + Ed25519)
  - ✅ `apps/api/drizzle/0315_b8_dms_claims_and_licensing.sql`, `apps/api/src/db/schema/{licensing,dmsClaimsRegistry}.ts`, `apps/api/src/services/licensing/*`, `apps/api/src/services/insurance/dmsClaimsRegistry*.ts`, `apps/api/src/routes/licensingRoutes.ts`, `apps/api/src/routes/insuranceRoutes/dmsRegistries/*`
  - ✅ `apps/api/src/routes/commerceMl.ts` (переведён на потоковый `sax`)
  - ✅ `scripts/generate-openapi.mjs` (`openapi.generated.json`) + `packages/shared/src/apiClient/*` (`@dental/shared/api-client`).
- **Точный порядок шагов:**
  1. ✅ Спроектирован и реализован `DmsClaimsRegistry` (`dms_billing_registries` + `dms_registry_items` + дефектура МЭЭ + привязка выписок `bank_statement_transactions` + экспорт XML/CSV/HTML).
  2. ✅ Создать легковесный stateless `apps/cloud-relay` (РФ-контур) и переписать `cloudRelayClient.ts` на потоковый чанковый протокол (`DCR1` `64 KiB` чанки, 0 Base64 в RAM, Ed25519, backpressure, `BoundedTtlMap`, `AbortSignal.timeout`).
  3. ✅ Реализован `LicensingService` (`organization_subscriptions` + офлайн Ed25519 сертификат с 14-дневным Grace Period без блокировки ЭМК и кассы).
  4. ✅ **`OpenAPI 3.1 + SDK + /api/v1 Cleanup (B8-Part3 DONE)`:** автогенерация OpenAPI 3.1 (`1304` операций, `1107` путей, `0` предупреждений) + `@dental/shared/api-client`; физически снесено **`211`** из `214` дублей `/api/v1/X <-> /api/X` (`routeRegistrar.ts`, `commerceMl.ts`, `intraoralScansRoutes.ts`, `managerReportsRoutes.ts`, `payroll.ts`, `speechLive.ts`, `visitConsumablesRoutes.ts`, `publicBookingLegacyDoctors.ts`), оставлены строго **`3`** алиаса с живыми вызовами в `apps/web/src`; закрыты 2 ROT-015 теста страховой (`dmsGuaranteePersistence.test.ts`, `insuranceRegistry.test.ts`).
  5. ✅ Заменить самописный регэксп-парсер XML в `routes/commerceMl.ts:154-170` на потоковый SAX-парсер (`sax` strict mode, XXE guard).
- **Машинные DoD-гейты волны B8:**
  - ✅ Тест потоковой передачи `50 MiB` через `apps/cloud-relay` + `cloudRelayClient`: пик V8 `heapUsed` **`+1.03 MiB`** (`< +15 МБ`), `16/16 + 5/5 + 35/35 PASS`.
  - ✅ Тест оффлайн-лицензии & ДМС (`waveB8DmsAndLicensing.test.ts` `2/2 PASS` + `31/31` shared): при истёкшем Ed25519 сертификате и отсутствии интернета врач свободно открывает медкарты, сохраняет приём и пробивает чек в кассе в течение Grace Period и после него (`canReadClinical/canWriteClinical/canCheckoutCashbox: true`).
  - ✅ `npm run openapi:generate -- --check` выдаёт валидный OpenAPI 3.1 (`0` предупреждений, `1304` ops / `1107` paths, `3` живых алиаса после удаления `211` дублей); `120+` регрессионных и страховых ROT-015 тестов + `check:doors` + `check:route-factories` + `check:backend-rot = 0/3409` PASS.

---

### 8.4. Глобальная конституция приёмки для всех будущих волн B1–B8 (Anti-Regression Rules)

1. **Никакого нового техдолга (Zero-Regression Ratchet):** каждая волна обязана закрывать свои задачи с падением счётчиков `check:ratchet`, `check:backend-rot`, `check:migration-drift = 0`, `typecheck = 0` (таргетный `tsc | Select-String` у воркеров, глобальный у L1), без `as any`, без тихих `catch` и без фейковых `source-grep`/`typeof` тестов.
2. **Принцип 4 ГБ ОЗУ / 5400 RPM HDD (Мандат 8t):** любая новая подсистема в B1–B8 обязана работать на чистом `Node.js + PostgreSQL 18 + локальный диск` **без Redis, Kafka, RabbitMQ, Elasticsearch, ClickHouse или Docker** в базовой поставке клиники. Облачные надстройки (OTLP, Cloud Relay, multi-replica) включаются строго опциональными флагами окружения.
3. **Запрет на поломку Здорового Ядра:** подсистемы из таблицы `0.1` (`schemaBackupRegistry.ts`, `rls.ts`, `resilientTransaction.ts`, `moneyTypeParsers.ts`, `TaskQueueService` SKIP LOCKED, `resolveOdontogramToothConflict` Surface Union Merge, `processCashboxPayment` savepoint pipeline) модифицируются только точечно и расширяюще, с обязательным прогоном всех существующих регрессионных тестов контура.
4. **Граница с универсальным импортом:** все задачи миграции данных из чужих стоматологических CRM (IDENT, Dental4Windows, Medesk, StomX, 1С:Медицина) ведутся по отдельному смежному документу; настоящий план обеспечивает им чистую платформу: `migration_runs` использует единый `DENTE_PROCESS_ROLE`, явный route-level `bodyLimit` и `accounting_periods` (режим исторического импорта с явным флагом `isHistoricalImport` до первого закрытия периода).
5. **Таймзоны клиник (`clinicTimezone` vs UTC):** категорически запрещено резать даты через `.toISOString().slice(0, 10)` и опираться на локальную зону хоста для слотов расписания, закрытия кассовой смены (`Z-отчёт`), расчёта рабочего дня и триггеров реколлов — вся календарная логика нормализуется строго в `clinics.timezone` с интеграционными тестами полуночного перехода (`23:30–00:30` `Europe/Moscow`, `Asia/Vladivostok`).
6. **Детерминированные блокировки и Post-Commit Effects (`40P01` Zero):** любые массовые/многострочные блокировки в PG18 (`refund_items`, `implant_batches`, `payment_splits`, сдвиги балансов) выполняются строго в порядке `ORDER BY id ASC FOR UPDATE`; любые внешние сайд-эффекты (WebSocket, LAN-синхронизация, ККТ-печать, SMS/Telegram-уведомления) планируются только через `onTenantTxCommit`, никогда внутри незакоммиченной транзакции.
7. **Event Loop, `BigInt` JSON & Bounds:** все фоновые таймеры обязаны вызывать `.unref()`, серверные кэши — использовать ограниченный `BoundedTtlMap`, внешние HTTP-вызовы — иметь `AbortSignal.timeout(...)`, сериализация ответов и `jsonb` — гарантированно конвертировать `BigInt` до `reply.send()`, а любая сдача волны включает обязательный прогон `check:backend-rot`, `check:doors` и `audit:dice`.
