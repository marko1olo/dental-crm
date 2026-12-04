# 🔬 DENTE Dental CRM — Живой Форензик-Аудит Backend (`B1–B8`, `Horizon-B`) & Omni-Migrator (`M1–M6`) и Архитектурная Стратегия `Horizon v3`

> **Метаданные инструментального среза:**
> - **Дата аудита и ветка:** `2026-12-03`, ветка `main`, `HEAD = 2a1fc4585d` (`feat(api,shared): land Horizon-B bootstrap, ETag catalogs, keyset/409 conflicts, 10 connection testers, and sandbox isolation`) + живой незакоммиченный worktree (**`319` путей** в `git status --porcelain`, из них **`62` файла** в контуре `apps/api` / `packages/shared` / `scripts` — без изменений боевого кода в рамках этого аудита).
> - **Динамика репозитория (`02.12 → 03.12`):** после прошлого аудита [`01_EXISTING_PLANS_PROGRESS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/01_EXISTING_PLANS_PROGRESS_AUDIT.md) (`HEAD = 6efc5d7477`) в `main` влилось **45+ крупных коммитов** (`0a2539fb89`, `3d443a3d97`, `14c7076c6a`, `6f0f0e8ba8`, `f8737fce53`, `b0a3415b3b`, `a71d031fbe`, `ce851989b8`, `bd6372c83e`, `848aeece42`, `4a4bc00354`, `702350f885`, `236a91c06d`, `f4ba35aff5`, `7c5c88237a`, `e05df1ffe4`, `a6fb6084cb`, `097177414e`, `eba5c6b80c`, `2a1fc4585d`), закрывших ядро волн `B1–B8`, `Horizon-B`, `H1+H2`, `L1`, `R1`, `S1/S2-A/S5-A`, `M1–M4`, `M6` и сквош `ROT-014`.
> - **Методология (T.A.R.S. 100% честность / 80% скепсис):** каждый вывод подтверждён прямым запуском read-only инспекторов (`check-route-factories.mjs`, `check-backend-rot.mjs`, `check-migration-drift.mjs`, `check-single-doors.mjs`, `quality-ratchet.mjs --no-tighten`, `check-superuser-bypass.mjs`, `generate-openapi.mjs --check`, `smoke-schema-duplicate-ddl.mjs`, `check-fetch-response-guard.mjs`, `check-dynamic-imports.mjs`, `check-encoding.mjs`), структурным графом `codebase-memory` (`103 671` узлов, `325 650` рёбер) и чтением живого кода `[ФАЙЛ:СТРОКА]`.
> - **Архитектурная оптика:** фиксируются **системные разрывы, структурные полумеры и сквозные инварианты**, влияющие на коммерческую эксплуатацию клиник (4 ГБ ОЗУ / HDD, 152-ФЗ, 54-ФЗ, Multi-Branch SaaS), а не микроскопическая пыль.
> - **Синхронизированные карты:** [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | [`BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) | [`UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md) | [`01_EXISTING_PLANS_PROGRESS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/01_EXISTING_PLANS_PROGRESS_AUDIT.md).

---

## Раздел 0. Executive Summary — Беспощадная Сводка (`B1–B8`, `Horizon-B`, `M1–M6`) на `03.12.2026`

За 48 часов серверная и миграционная платформа DENTE совершила **качественный рывок от сырого MVP к зрелому ядру Release 1.0**: все 22 AST-правила `check:backend-rot` выведены в **`0`** (`3 433` файлов), `check:doors` = **`0`**, `check:fetch-response` = **`0`**, `check:dynamic-imports` = **`0`**, `check:encoding` = **`0`** (`19 948` файлов), `withTenantCtx` / `accessGuard` / `permission: "public"` / `tenantTxSelfManaged` в `routes/**` выведены в **`0`**, закрыты `ROT-015` (`0 *_rub` колонок в Drizzle) и `ROT-014` (сквош `303` SQL → `2` файла), заработали `AiPrivacyFirewall`, `OutboundCircuitBreaker`, `sync_change_log`, `Media Vault DR`, `apps/cloud-relay` (`DCR1` `64 KiB`), `DmsClaimsRegistry`, `LicensingService` (Ed25519 Grace), `Horizon-B` (`bootstrap`, `ETag catalogs`, `keyset/409`, `10 testers`) и `100K` бенчмарк мигратора за `37.65s`.

**Однако беспощадный инструментальный аудит вскрыл 8 системных «бумажных DONE» и структурных разрывов**, которые необходимо честно зафиксировать и закрыть перед промышленным масштабированием:

1. **DDL-сквош `ROT-014` протащил `32` внесхемные таблицы (`18` мёртвых сирот + `14` неучтённых в Drizzle)** и **`11` лишних enum** прямо в `0000_canonical_baseline.sql` (`265` DDL-таблиц против `213` Drizzle + `18` партиций + `1` `_dente_migrations`), потому что `check:migration-drift` проверяет только одностороннее включение `Drizzle ⊆ DDL`, а не симметрию.
2. **Коннекторы БД и парсеры `M1`/`M4` собраны без боевых npm-драйверов в поставке (`package.json = null`):** `mssqlConnector` (`tedious`), `firebirdConnector` (`node-firebird`), `mysqlConnector` (`mysql2`) работают в тестах через `executorFactory`/`driverLoader`, но в реальном `.exe`/API на ПК клиники упадут с ошибкой отсутствующего драйвера; форматы `.7z`, `.rar`, `.mdb`/`.accdb`, `.docx`, `.pdf` не реализованы (`accessReader.ts`/`officeExtractors.ts` не существуют).
3. **Фантомная зависимость `require("sax")` в `commerceMl.ts:73` (`B8`) и протухший OpenAPI 3.1 SDK:** `sax` отсутствует в `apps/api/package.json` (берётся случайно из транзитивных `node_modules` — сломает pruned Electron build!); `node scripts/generate-openapi.mjs --check` **уже падает (Exit 1)** после `Horizon-B` и worktree-правок.
4. **Недоделанная нормализация `routeFactories` (`B2`) и `withTenantCtx` вне `routes/`:** `718` из `1 428` (`50.3%`!) маршрутов API остаются обёртками `defineStreamRoute` (из них лишь `121` имеет реальный сетевой/файловый I/O, а `403` даже не используют `runReadTx`/`runWriteTx` — теряются автоматический `BEGIN READ ONLY` и Single-TX Idempotency!); при этом вне `routes/**` устаревший `withTenantCtx` (`READ WRITE` по умолчанию) всё ещё является **3-м главным хотспотом всего API (`fan_in = 298` по `codebase-memory`)**!
5. **`withSuperuserBypass` (`B7`) переупакован, а не устранён:** вместо non-RLS индексной таблицы `public_route_index(token_hash, kind, org_id)` 20 вызовов просто перенесены в один фасад `publicTokenResolver.ts` (`total = 35`: `20 inResolver + 15 outsideResolver`), сохраняя прямые запросы без RLS по тенант-таблицам с ПДн.
6. **14 441 строка Legacy-импортов (`35` файлов) всё ещё жива и смонтирована в боевом сервере:** `registerSmartImportRoutes` (`routeRegistrar.ts`) и `registerExpressImportRoutes` (`routes/migration.ts`) активны, `SettingsImportsTab.tsx` лежит на диске, а сама волна `M5` (~82% реализована в worktree, включая `file.slice(0, 65536)` и `fetch` SSE-стрим) имеет **`0%` в `HEAD`**, при этом новые сервисы `M5` (`bundleEngine.ts`, `bundleInteractiveService.ts`, `bundleQuarantineService.ts`) продолжают использовать write-by-default `withTenantCtx`.
7. **Недобитые системные хвосты `B1`/`B6`/`B8`:** PG SQLSTATE `57014` (`query_canceled` от `statement_timeout`) до сих пор не маппится в HTTP `504` (`0` совпадений по API); корневой `package.json:197` и `electron/scripts/stage-desktop-resources.mjs:96` всё ещё завязаны на `@embedded-postgres/windows-x64` (в котором отсутствует `pg_dump.exe`); в `apps/api/src/routes/` остаётся смешанная адресация `/api/v1/*` vs `/api/*` и дублирующиеся маршруты `agentProactiveAndNudgeRoutes.ts`.
8. **Незакоммиченный worktree из `319` путей (`62` бэкенд/shared/scripts файла):** в нём одновременно смешаны `4` незакоммиченных доменных пласта — **`Horizon-V1` (AI Brain/Vision/BYOK)**, **бэкенд+фронт `M5`**, **`F10-B` (`brandingRoutes.ts`, `publicBudgetShowcaseService.ts`)** и **`POST /api/pricelist/bulk-adjust`** — создавая высокий риск конфликтов и дрейфа OpenAPI/тестов до коммита.

### 0.1. Сводная матрица реального состояния волн (`28.11 → 02.12 → 03.12.2026`)

| Волна | Статус в `00_MASTER` / планах | Честный статус (`03.12`) | Факт % | В `HEAD` (`2a1fc4585d`) | Что висит в `worktree` (`319` путей) | Ключевые системные разрывы (НЕ пыль!) |
|---|---|---|---:|---|---|---|
| **B1** (PG18 Core, Idempotency, DR) | `✅ DONE` | **🟡 DONE-MINUS (95%)** | **95%** | `66b6b9ca18`, `99ffcaf783`, `d460429746` | Точечная правка `idempotencyPlugin.ts` (+19L) и `poolWatchdog.ts` | Отсутствует маппинг PG `57014` (`query_canceled`) → HTTP `504` (`0` совпадений); `DENTE_STRICT_TENANT_DB_TRAP` отключён в test-run (`db/client.ts:267`). |
| **B2** (`routeFactories`, Auth/RBAC, Warden) | `✅ DONE` | **🟡 STRUCTURAL PARTIAL (78%)** | **78%** | `99ffcaf783`, `6f0f0e8ba8`, `a71d031fbe` | `—` | В `routes/**` счётчики `check:route-factories = 0`, НО **`718/1428` (50.3%)** маршрутов всё ещё `defineStreamRoute` (`403` без `runReadTx`/`runWriteTx`, лишь `121` с реальным I/O); вне `routes/` **`withTenantCtx` имеет `fan_in = 298`** (`READ WRITE` по умолчанию!). |
| **B3** (Ledger, `0309`, `ROT-015`, Periods) | `✅ DONE` | **✅ DONE (98%)** | **98%** | `a71d031fbe`, `3080652142`, `d460429746` | `—` | Все `36 *_rub` снесены в Drizzle (`0`), `accounting_periods`, append-only `cash_operations`, `LedgerIntegrityReconciler` в `HEAD`. Остаток: `smoke-finance-ledger-source.mjs` в worktree + ~40 DTO/AI-файлов всё ещё держат внутренние `*Rub` переменные (в т.ч. `createInvoiceDraftTool.ts`, `cashboxPaymentAdapter.ts`). |
| **Horizon-B** (`bootstrap`, `ETag`, `keyset/409`, `10 testers`, `sandbox`) | `✅ DONE` | **🟡 MOSTLY DONE (88%)** | **88%** | `2a1fc4585d` (`35` файлов) | `brandingRoutes.ts`, `clinicBrandingService.ts`, `POST /api/pricelist/bulk-adjust` (`pricelistSeedAndReprice.ts`) | `GET /api/bootstrap`, `ETag /api/catalogs/:kind`, keyset `/patients` & `/invoices`, `409 Conflict`, `10 testers`, `trainingSandboxIsolation` в `HEAD`; **НЕ в `HEAD`:** `/api/settings/branding` и `/api/pricelist/bulk-adjust` (в worktree) + OpenAPI SDK протух (`Exit 1`). |
| **B4** (`0312`, Offline Sync, HLC, LAN, WS) | `✅ DONE` | **✅ DONE (95%)** | **95%** | `0a2539fb89` | `—` | `processCashboxPayment` подтверждён `trace_path` (`SyncAdministrativeHandlers.handlePaymentMutation` → `processCashboxPayment`), `sync_change_log`, HLC, `LISTEN/NOTIFY` в `HEAD`. Долг размера: `lanNetwork.ts` (`1351L`), `syncAdministrativeHandlers.ts` (`1162L`), `syncClinicalHandlers.ts` (`1083L`), `lanMeshService.ts` (`1081L`). |
| **B5** (`0313`, `AiPrivacyFirewall`, CB, OpsQueues) | `✅ DONE` | **🟡 DONE + WORKTREE V1 (92%)** | **92%** | `f8737fce53` | **`Horizon-V1`** (`25` файлов `apps/api/src/ai/**`, `aiPrivacyFirewall.ts`, `rfProviderAdapters.ts`, `copilotByokVault.ts`) | Базовый `B5` в `HEAD`, но критическое развитие 152-ФЗ (обратимая сессия `AiPrivacySession` для SSE, BYOK через `KeyRing`, нативные YandexGPT/GigaChat/Ollama, Vision `bbox`) лежит незакоммиченным в worktree. |
| **B6** (Electron `.exe`, DPAPI, PG18, Updater) | `✅ DONE` | **✅ DONE (`95%`, `V2.9-D` в `main`)** | **95%** | `b0a3415b3b`, `6af0e80ccd`, `097177414e`, + `V2.9-D` | `—` | `resolvePg18BinPaths` в `pg18ProcessManager.cjs` + `stage-desktop-resources.mjs --require-portable-pg18` (обязательные `pg_dump.exe`/`pg_restore.exe`, строгий бан `dev_embedded_fallback` на релизе); `@embedded-postgres` оставлен в корневых `devDependencies` для dev-скриптов `start-local-db`/`test-db`. |
| **B7** (`0314`, `pg_trgm`, Audit Part., Media DR, `ROT-014`, **`0316 V2.9-B`**) | `✅ DONE` | **✅ DONE (98%, `0316` закрыл 3 хвоста)** | **98%** | `702350f885`, `4a4bc00354`, `236a91c06d`, + `V2.9-B` (`0316`) | `—` | **Закрыты 3 разрыва в `V2.9-B`:** (1) `DDL 0316` удалил 30 лишних таблиц + 11 enum + `appointments.source`, двусторонний `check:migration-drift = 0`; (2) `public_route_index` (`withSuperuserBypass 35 → 14`, `0` inResolver); (3) `4→0` `.offset(`, `audit_partition_lifecycle`, `PG 57014→504`. |
| **B8** (`0315`, DMS, CloudRelay, Licensing, OpenAPI, `/api/v1`) | `✅ DONE` | **🟡 OPENAPI & `/api/v1` TAIL (90%)** | **90%** | `848aeece42`, `f4ba35aff5`, `7c5c88237a` | `—` | `sax` + `@types/sax` установлены в `apps/api/package.json` (`V2.9-B`). **Остаток:** `openapi:generate -- --check` перегенерировать после коммита `F10B` & `M5`, подчистить дубли в `agentProactiveAndNudgeRoutes.ts`. |
| **M1** (`0311`, Bundles, Streaming Core, `D-04..09/14/15`) | `✅ DONE` | **✅ DONE (`92%`, `V2.9-D` закрыл `D-08`)** | **92%** | `66b6b9ca18`, `3d443a3d97`, + `V2.9-D` | `—` | `DDL 0311`, `archiveUnpacker` (ZIP), `archiveContainers` (`.7z`/`.rar`), `accessReader` (`.mdb`/`.accdb`), `officeExtractors` (`.docx`/`.pdf`), `sqlDumpLexer`, keyset SQLite, `routeFactories` в `HEAD` (`55/55 PASS`). Мелкий долг размера: потоковый `structured.ts` (`1325L`). |
| **M2** (16 CRM, FK Graph, 3-Tier LLM, Quiz, Teeth) | `✅ DONE` | **✅ DONE (94%)** | **94%** | `14c7076c6a` | Правка `migration/llmClient.ts` | `15` файлов профилей (покрывающих 16 CRM), `fkGraphInference`, `piiAnonymizer`, `humanClarificationEngine`, `universalDentalFormulaConverter`, `rtfStripper` в `HEAD`. |
| **M3** (14 Loaders, Savepoints, Reconcile v2, Delta, Rollback) | `✅ DONE` | **✅ DONE + WORKTREE EXT (95%)** | **95%** | `ce851989b8` | Расширения `bundleEngine.ts` (+138L) и `reconcile.ts` (+287L → `1155L`) | `18` файлов загрузчиков, `deltaCutover`, 8-инвариантный `reconcile`, обратный откат в `HEAD`. Долг размера: 4 монолита `> 1090L` (`reconcile`, `rowTransform`, `migrationHistory`, `entityLoaderAppointments`). |
| **M4** (Electron Local Bridge, DB & Cloud API Connectors) | `✅ DONE` | **✅ DONE (`98%`, `V2.9-D` в `main`)** | **98%** | `bd6372c83e`, + `V2.9-D` | `—` | `pg`, `tedious`, `node-firebird`, `mysql2`, `sax` добавлены в `electron/package.json` `dependencies` и резолвятся в staged `node_modules` (`stage-desktop-resources.mjs`, `migrationDbProbeHelpers.cjs`, `29/29 PASS` без моков). |
| **M5** (MigrationWizard 2.0, SSE, Quarantine, Legacy Purge) | `✅ DONE (UI/API)` | **✅ CORE DONE / 🟡 LEGACY CLEANUP (`92%`, `M5` в `main`)** | **92%** | Этот коммит `M5` (`42` файла + `8` PNG) | `SettingsSectionContent.tsx` (`S4-A`!) + legacy `smartImports*` | **Сдано и принято `VisualQA-M5 R2 ACCEPT`:** `file.slice` + SSE + 5 UI-экранов + `migrationBundleRoutes` разбит (`836L → 400L+491L`). **Остаток в `M5-Cleanup`/`V2.9-C`:** (1) `2FP git rm` `35` legacy-файлов (`14 441L`: `smartImports*`, `expressImportRoutes`, `SettingsImportsTab`) + `SettingsSectionContent.tsx` после `S4-A`; (2) `15` `withTenantCtx` в `bundle*.ts`; (3) `openapi:generate` после `F10B`! |
| **M6** (100K Bench, DICOM Ingest, 13 Fixtures) | `✅ DONE` | **✅ DONE (92%)** | **92%** | `a6fb6084cb` | `—` | `100K` за `37.65s`, RSS `406.7 МБ`, `deltaKopecks = 0`, DICOM потоковый инджест в `HEAD`. Замечание: матрица фикстур `dirtyClinicsFixtures.ts` синтезирует JSON/CSV/XML/ZIP программно, а не покрывает реальные бинарные `.mdb`/`.7z`/`.rar`/`.bak`/`.fdb` (т.к. драйверы/распаковщики отсутствуют). |

---

## Раздел 1. Инструментальный Форензик Backend (`B1–B8` + `Horizon-B`) на `03.12.2026`

### 1.1. Сквозная динамика машинных метрик (`28.11 → 02.12 → 03.12.2026`)

| Метрика / Инспектор | `28.11.2026` (Baseline) | `02.12.2026` (`6efc5d7477`) | `03.12.2026` (`2a1fc4585d` + WT) | Честный архитектурный вердикт |
|---|---:|---:|---:|---|
| `check:backend-rot` (`22` AST-правила) | `33` | 🔴 FAIL (`3` `utc_date_slice`) | **✅ `0 / 22`** (`3 433` файлов) | **Здоровое ядро** — регрессий нет даже в `319` dirty файлах. |
| `check:doors` (Single-Door SSOT) | `0` | `0` | **✅ `0`** | 0 клонов модалок, 0 сирот, 100% мутаций Fastify со схемами. |
| `check:fetch-response` / `check:dynamic-imports` / `check:encoding` | `—` | `—` | **✅ `0` / `0` / `0`** (`19 948`f) | Полная чистота границ I/O, динамических импортов (`574`) и UTF-8. |
| `check:route-factories`: `rawHttpRoutes` | `340` (`70`f) | `16` (`4`f) | **✅ `3` (`2`f)** | Остались строго 3 WS-upgrade (`speechLive.ts:627`, `websocket.ts:633,638`). |
| `check:route-factories`: `tenantTxSelfManaged` / `permission:"public"` | `179` / `651` | `15` / `605` | **✅ `0` / `0`** | Формально закрыто в `routes/**`; `LegacyPublicStreamPermission` удалён. |
| `check:route-factories`: `defineStreamRoute` доля | `780 / 1106` (`70.5%`) | `913 / 1372` (`66.5%`) | **⚠️ `718 / 1428` (`50.3%`)** | **Системная полумера:** только `121` в файлах с I/O, **`403` не вызывают `runReadTx`/`runWriteTx`** (`Query=239`, `Mutation=261`, `Public=179`, `Webhook=31`). |
| `withTenantCtx` в `routes/**` vs **весь `apps/api/src`** | `234` / `280`f | `170` / `276`f | **`0` в `routes/` / `fan_in = 298` по API!** | **Крупный разрыв:** в `db/`, `services/`, `ai/`, `migration/`, `audit.ts` `withTenantCtx` (`READ WRITE` TX!) остаётся 3-м хотспотом всего бэкенда (`codebase-memory`). |
| `accessGuard` в `routes/**` vs весь `apps/api/src` | `305` / `313` | `259` / `271` | **`0` в `routes/` / `11` prod-файлов** | Снят Split-Brain в `routes/`; остаток в `services/`/`security/`/`helpers.ts` — точечный техдолг. |
| `apps/api/drizzle/*.sql` / `check:migration-drift` | `297`f / `196` табл. | `298`f / `198` табл. | **✅ `3`f / `216` Drizzle = DDL (`0` extra, `0` missing!)** | **Закрыто `V2.9-B` (`DDL 0316`):** удалены 30 лишних таблиц + 11 enum + `appointments.source`, `check:migration-drift` переведён в двусторонний режим, усилен RLS 15 таблиц (`8az`). |
| `smoke:schema-duplicate-ddl` | `8` | `8` | **✅ `0`** (`duplicateDdlDebt = 0`, `266` табл.) | Дублей DDL нет. |
| `db/schema/` колонок `*_rub` (`ROT-015` Эшелон 2) | `36` (`7`f) | `0` (WT) | **✅ `0`** (в `HEAD`) | Полностью закрыто на уровне БД. |
| `withSuperuserBypass` (`check:superuser-bypass`) | `112` | `113` | **✅ `14` (`8`f: `0` inResolver + `14` out)** | **Закрыто `V2.9-B` (`public_route_index`):** `35 → 14` (ниже цели `<= 15`), `publicTokenResolver.ts` полностью на non-RLS `public_route_index`. |
| `.offset(` в прод-коде `apps/api/src` | `25` | `25` | **✅ `0`** | **Закрыто `V2.9-B`:** все 4 остатка заменены на keyset cursor-пагинацию. |
| `BigInt.prototype.toJSON` мутация | Есть (`client.ts`) | Удалено (WT) | **✅ `0`** (`core/safeJson.ts`) | Полностью удалена глобальная мутация прототипа. |
| PG `57014` (`query_canceled`) → HTTP `504` | `0` | `0` | **✅ `504 QUERY_TIMEOUT` (`lifecycleHooks.ts`)** | **Закрыто `V2.9-B`:** доказано живым тестом с `statement_timeout = 20ms`. |
| `openapi:generate --check` (`B8`) | `0` OpenAPI | `0` OpenAPI | **🔴 FAIL (Exit 1, дрейф!)** | `openapi.generated.json` (`63 374L`) и `@dental/shared/api-client` устарели после `Horizon-B` (`2a1fc4585d`) и worktree! |
| `quality-ratchet --no-tighten` (всё монорепо) | `~8 339` | `~7 880` (`>10K` на 02.12 v2) | **🟡 `8 875` (`any=0, phantom=0, source-grep=0, weak=0`)** | Zero-tolerance (`any`, `z.any`, `as unknown as`, `phantom`, `source-grep`, `weak-only`) = **`0`**! Остаток долга: `4796 as T`, `772 x!`, `213 as Record`, `351` тихих catch, `5 test-env-sniff`, `2738` в тестах. |
| `apps/api/src` прод-файлы / монолиты `>500L` / `>600L` | `2 195` / `243` / `—` | `—` | **`2 341` / `296` / `190`** (макс. `1 351L`) | Количество монолитов `>500L` **выросло с `243` до `296` (+22%)** за счёт новых волн! |

---

### 1.2. Глубокая ревизия критических системных разрывов Backend (`B1–B8` + `Horizon-B`)

#### Разрыв BE-1 [P1 — Архитектура БД & DR]: Скрытые `32` внесхемные таблицы в сквоше `0000_canonical_baseline.sql` (`ROT-014`)
- **Инструментальный факт:** `node scripts/check-migration-drift.mjs` отчитывается `Drizzle schema: 213 tables, 49 enums, 3115 columns`, `Parsed DDL: 254 tables, 60 enums` (`smoke-schema-duplicate-ddl`: `tablesCreated: 265`). Прямой diff множества `CREATE TABLE` из `apps/api/drizzle/{0000_canonical_baseline,0315_b8_dms_claims_and_licensing}.sql` против `pgTable(...)` в `apps/api/src/db/schema/**` выявляет **`50` реальных лишних таблиц**:
  - **`18` легитимных партиций `B7-A`:** `audit_events_{default,y2026q1..y2027q4}` (9) + `clinical_audit_logs_{default,y2026q1..y2027q4}` (9) и `1` служебная `_dente_migrations`.
  - **`18` полностью мёртвых фантомных таблиц (`0` упоминаний во всём прод-коде `apps/api/src`):** `alternative_treatment_plans`, `analytics_snapshots`, `clinic_chairs`, `dental_lab_orders`, `doctor_assistants`, `doctor_payrolls`, `ingested_patients_mapping`, `ingestion_sources`, `inventory_transfer_items`, `inventory_transfers`, `migration_templates`, `patient_tooth_defects`, `payment_installments`, `perio_charts`, `previous_chat_dialog_histories`, `shift_discrepancy_reports`, `signed_outpatient_cards`, `ztl_lab_orders`.
  - **`14` таблиц вне Drizzle, но встречающихся в raw SQL / комментариях / legacy-модулях:** `appointment_action_codes`, `cash_ledger`, `cash_shifts`, `crm_leak_detector_leads`, `doctor_payment_rewards`, `drill_protocols`, `patient_anamnesis`, `patient_communication_timelines`, `patient_duplicate_decisions`, `scheduler_reservations`, `services`, `treatment_plan_print_odontograms`, `treatment_plan_stages_auto_archive`, `visit_templates`.
- **Системный риск:**
  1. `schemaBackupRegistry.ts` строит план DR-бэкапа `DENTETB2` **исключительно по Drizzle-схеме (`213` таблиц)**. Если хоть одна из `14` внесхемных таблиц реально хранит рабочие данные (например, `appointment_action_codes` или `patient_duplicate_decisions`), **они теряются при DR-восстановлении!**
  2. `18` мёртвых таблиц-клонов (`cash_ledger` рядом с `cash_operations`, `dental_lab_orders`/`ztl_lab_orders` рядом с `lab_orders`, `clinic_chairs` рядом с `chairs`, `doctor_payrolls` рядом с `doctor_payroll_statements`) создают ловушку для новых агентов и раздувают системный каталог `pg_class` на слабых ПК.
  3. **`check-migration-drift.mjs` требует двустороннего режима:** проверять не только `Drizzle ⊆ DDL`, но и `DDL \ (Drizzle ∪ Partitions ∪ _dente_migrations) == ∅`.

#### Разрыв BE-2 [P1 — Транзакции, WAL и Single-TX Idempotency]: `50.3%` `defineStreamRoute` + `withTenantCtx` (`fan_in = 298`)
- **Инструментальный факт:**
  - `check-route-factories.mjs` показал `0` нарушений в `routes/**`, однако структура `1 428` фабрик крайне перекошена: **`defineStreamRoute = 718` (`50.3%`)** против `defineTenantQuery = 239` (`16.7%`) и `defineTenantMutation = 261` (`18.3%`). Из `718` вызовов `defineStreamRoute` лишь **`121`** (`16.9%`) находится в файлах с реальным сетевым/файловым I/O (`fetch`, `multipart`, SSE, `LanKkt`, `OmniLlmGateway`, `CloudRelay`), а **`403`** даже не используют переданные `runReadTx`/`runWriteTx`!
  - По графу `codebase-memory` (`get_architecture`), устаревший `apps/api/src/db/rls.ts:withTenantCtx` (который по умолчанию открывает **`READ WRITE` транзакцию с аллокацией XID**) остаётся **3-м самым вызываемым символом всего бэкенда (`fan_in = 298`)** — обгоняя канонический `withTenantWriteCtx` (`275`)! Основные очаги: `db/*Query.ts`, `ai/copilotActionManager.ts`, `audit.ts`, `migration/bundle*.ts`, `db/settings/*Queries.ts`.
- **Системный риск:**
  1. Все обычные JSON-мутации, оставленные внутри `defineStreamRoute`, **не получают Single-TX Atomic Idempotency из `defineTenantMutation`** и возвращаются к 2-фазной обёртке `idempotencyPlugin` (лишние `COMMIT` + `fsync` на 5400 RPM HDD!).
  2. Все обычные JSON-чтения в `defineStreamRoute` + сервисные `withTenantCtx` сжигают XID, нагружают `VACUUM` и не имеют аппаратной защиты `BEGIN READ ONLY`.
  3. **Вывод:** глобальный `onRoute` действительно безопасно отключён (`lifecycleHooks.ts:135`), и критические денежные пути уже защищены (`trace_path(processCashboxPayment)` подтверждает, что все 9 входящих путей, включая `SyncAdministrativeHandlers.handlePaymentMutation` из B4, сходятся в единый `processCashboxPayment`), но до реальной чистоты B2 необходимо перевести ~597 non-IO `defineStreamRoute` на `defineTenantQuery`/`defineTenantMutation` и выжечь `withTenantCtx` вне `routes/` (`298 → 0`).

#### Разрыв BE-3 [P1 — 152-ФЗ / Multi-Tenant Isolation]: `withSuperuserBypass = 35` и отсутствие `public_route_index`
- **Инструментальный факт:** `check-superuser-bypass.mjs` и `codebase-memory trace_path(withSuperuserBypass)` подтверждают **`35` точек обхода RLS в `10` файлах** (`20` внутри `apps/api/src/security/publicTokenResolver.ts` [617L] + `15` в `tenantIterator`, `migration/runStore`, `idempotencyStorageEngine`, `auth/tokenHelpers`, `telegramOutboxScope`, `security/identity`, `appointmentActionLinks`, `ServerHealthWatchdog`, `TaskQueueService`).
- **Системный анализ:** вынос 20 публичных резолверов из роутов в `publicTokenResolver.ts` — безусловный шаг вперёд по сравнению со `113` размазанными вызовами, но **архитектурно это фасад, а не устранение bypass**: каждый из 20 методов (`resolveBudgetTokenTenant`, `resolvePatientTenantById`, `resolvePhotoBridgeSessionJobRow`, `resolveSberOrderOrganizationId` и т.д.) продолжает открывать `SET LOCAL app.superuser_bypass = 'on'` и делать `SELECT` напрямую по тенант-таблицам с ПДн/деньгами. В мульти-тенантном облаке SaaS (Horizon v3) правильный целевой слой — **единая узкая таблица `public_route_index (token_hash PRIMARY KEY, kind, organization_id, resource_id, expires_at)` без ПДн** (1 `withSuperuserBypass` вместо 20, плюс `O(1)` PK-lookup без 20 сканов!).

#### Разрыв BE-4 [P0-Build / P1-Contract]: Фантомная зависимость `sax` в `commerceMl.ts`, дрейф OpenAPI 3.1 и упаковка Electron B6
- **Инструментальные факты:**
  1. **`apps/api/src/routes/commerceMl.ts:73`:** вызывает `requireNode("sax")`, но пакет **`sax` НЕ объявлен ни в `apps/api/package.json`, ни в корневом `package.json`**! Это классическая фантомная зависимость из транзитивного дерева `node_modules` — в pruned production-сборке Electron (`stage-desktop-resources.mjs`) или изолированном Docker-контейнере 1С CommerceML импорт гарантированно упадёт с `SAX XML parser dependency ('sax') is unavailable`.
  2. **`node scripts/generate-openapi.mjs --check` → `EXIT 1`:** `apps/api/openapi.generated.json` (`63 374` строк) и `packages/shared/src/apiClient/*` уже отстают от реального API (после `2a1fc4585d` `Horizon-B` и новых маршрутов в worktree). Кроме того, в `routes/**` сохранилась **двойная схема путей**: часть доменов живёт на `/api/v1/*` (`accountingPeriodsRoutes.ts`, `bankStatements.ts`, `billingRouteHandlers.ts`, `clinicalBundlesRoutes.ts`, `commerceMl.ts`, `expenses.ts`, `managerReportsRoutes.ts`, `payroll.ts`), часть — на `/api/*`, а `agentProactiveAndNudgeRoutes.ts:89,187,232,447,606,657,714` всё ещё регистрирует по 2 дубля в цикле (`["/api/agent/...", "/api/v1/copilot/..."]`).
  3. **Electron B6 (`electron/`):** `embeddedServerSupervisor.cjs` успешно переписан на `pg18ProcessManager.cjs` (`0` прямых `require("embedded-postgres")`!), работают `desktopSecretVault.cjs` (DPAPI `safeStorage`), `45_000ms` таймаут и атомарный апдейтер с `update-in-progress.flag`. **НО** источник бинарников PG18 в `electron/scripts/stage-desktop-resources.mjs:96` и `pg18ProcessManager.cjs:48` всё ещё завязан на `node_modules/@embedded-postgres/windows-x64/native` (и корневой `package.json:197` держит `"embedded-postgres": "^18.4.0-beta.17"`), где **нет `pg_dump.exe`**, а значит без внешнего `DENTE_PG18_BIN_DIR` в `.exe` недоступен бинарный `pg_dump` (хотя Node-контур `DENTETB2` работает штатно).
  4. **Таймаут `57014` (`B1`):** `apps/api/src/db/client.ts:80-82` исправно передаёт `statement_timeout`, `lock_timeout` и `idle_in_transaction_session_timeout` в `pg.Pool`, а `resilientTransaction.ts` ретраит `55P03`, однако SQLSTATE **`57014` (`query_canceled`)** по-прежнему имеет **`0`** упоминаний в `apps/api/src` — при таймауте тяжёлого отчёта на HDD врач получает сырой `500` вместо понятного `504 Gateway Timeout`.

#### Разрыв BE-5 [P1 — Зрелость `Horizon-B` (`2a1fc4585d`)]: Что реально в `HEAD` vs что застряло в worktree
- **Подтверждено в `HEAD` (`2a1fc4585d`, `35` файлов, `+3 915/-45`):**
  - `GET /api/bootstrap` (`apps/api/src/routes/bootstrapRoutes.ts`, `347L`, `defineTenantQuery` `READ ONLY`, `packages/shared/src/settings/bootstrapContracts.ts`).
  - `GET /api/catalogs/:catalogKind` с `ETag` / `304` (`apps/api/src/routes/catalogsRoutes.ts`, `65L` + `staticCatalogRegistry.ts`, `182L`).
  - Keyset-пагинация и честный `409 Conflict` на `/api/patients` (`crudRoutes.ts`, `patientSearchCore.ts`) и `/api/invoices` (`listInvoicesHandler.ts`, `updateInvoiceHandler.ts`).
  - `10` живых тестеров подключений (`apps/api/src/routes/settingsV2/connectionTestersRoutes.ts` [302L], `hardwareAndStorageTesters.ts` [597L], `networkIntegrationTesters.ts` [650L], `testerUtils.ts` [294L] — `defineStreamRoute`, без удержания PG TX).
  - Сквозная изоляция учебной песочницы (`trainingSandboxIsolation.ts`, 12 SQL-фильтров + встроено в ЕГИСЗ и МДЛП!).
- **Застряло в незакоммиченном worktree (НЕ в `HEAD`!):**
  - `GET/PATCH /api/settings/branding` (`apps/api/src/routes/settings/brandingRoutes.ts`, `services/settings/clinicBrandingService.ts`, тест `waveF10bBrandingAndPublicBudget.test.ts`).
  - `POST /api/pricelist/bulk-adjust` (`routes/pricelist/routeHandlers.ts:265`, `db/pricelistModules/pricelistSeedAndReprice.ts`).
  - **`Horizon-V1` AI Brain & Vision** (`25` файлов `apps/api/src/ai/**` + `speech/polish.ts` + `routes/agent/copilotByokVault.ts` + `ai/router/rfProviderAdapters.ts`).
- **Важно по `B8` (`apps/cloud-relay` + `DmsClaimsRegistry` + `LicensingService`):** все три подсистемы физически существуют в `HEAD` и архитектурно зрелы (`apps/cloud-relay/src/` — 7 чистых TS-файлов с `DCR1` 64 KiB чанками и Ed25519; `0315_b8_dms_claims_and_licensing.sql` + `dmsClaimsRegistry.ts` [229L] + `licensing.ts` [84L] + `licensingRoutes.ts` [123L]). Главный риск эксплуатации — `apps/cloud-relay` пока не интегрирован в общий deployment/Caddy/systemd (`deploy/`) и не имеет контрольной плоскости выдачи/отзыва ключей клиник (переходит в `Horizon v3`).

---

---

## Раздел 2. Инструментальный Форензик Omni-Migrator (`M1–M6`) на `03.12.2026`

Ядро универсального мигратора (`apps/api/src/migration/**`) выросло с `18 782` строк (`28.11`) до **`119` прод-файлов / `43 494` строк** (`03.12`) и по праву является одним из самых проработанных подсистем репозитория (`15` модулей профилей на 16 CRM, `18` модулей загрузчиков, `14` модулей коннекторов, `100K` строк за `37.65s` при RSS `406.7 МБ` и `deltaKopecks = 0`). Однако прямой форензик вскрыл **три крупных структурных разрыва**, из-за которых на реальных дампах клиник часть заявленных сценариев `M1–M6` ещё не сработает «из коробки».

### 2.1. Ревизия всех 19 исторических багов `D-01..D-19` (`28.11 → 03.12.2026`)

| Код | Исходный дефект (`28.11`) | Реальный статус (`03.12`) | Инструментальное доказательство `[ФАЙЛ]` и остаток |
|---|---|---|---|
| **D-01** | Только 4 сущности из 15 в загрузчике | **✅ CLOSED (`M3` в `HEAD`)** | `apps/api/src/migration/loader/` — 18 модулей покрывают все 14 сущностей (`clinics`, `doctors`, `services`, `family_groups`, `patients`, `appointments`, `visits`, `odontogram`, `treatment_plans`, `invoices`, `payments`, `inventory`, `documents`, `imaging`). |
| **D-02** | Сломанный savepoint-хендл `(_sp)` в загрузчиках | **✅ CLOSED (`M1/M3` в `HEAD`)** | `0` неиспользуемых `_sp` в `entityLoaderAppointments.ts` и `entityLoaderPayments.ts`; введён `batchPipeline.ts`. |
| **D-03** | Потеря `doctorId` и падение FK без `externalId` | **✅ CLOSED (`M3` в `HEAD`)** | `loader/linkResolver.ts` реализует 5-ступенчатый каскад поиска ссылок (`extId → cardNumber → phone → fio+dob → uniqueFio`). |
| **D-04** | `sourceMoneyTotalKopecks: null` на потоковом воркере | **✅ CLOSED (`M1/M3` в `HEAD`)** | `DDL 0311` добавил `source_money_total_kopecks`, `source_advances_kopecks`, `source_debts_kopecks` (`BIGINT`) в `migration_runs`; `reconcile.ts` считает 8 инвариантов. |
| **D-05** | Однотабличный прогон (нет `MigrationBundle`) | **✅ CLOSED (`M1` в `HEAD` + `M5` в WT)** | `DDL 0311` (`migration_bundles`, `migration_bundle_sources`, `migration_delta_watermarks`), `bundleEngine.ts`, `bundleDependencyGraph.ts`. |
| **D-06** | Ложная фактология СУБД (`IDENT=Firebird`, `DentalPRO=.bak`, `Инфодент=FoxPro`) | **✅ CLOSED (`M1/M2` в `HEAD`)** | В `signatures.ts`, `infodent.ts`, `stomx.ts` ложные привязки устранены (`0` хитов). |
| **D-07** | 5 угаданных профилей вместо 16 CRM | **✅ CLOSED (`M2` в `HEAD`)** | `15` файлов в `vendorProfiles/profiles/` покрывают все 16 CRM (`ident`, `dentalpro`, `infodent`, `stomx`, `onec`, `d4w`, `renovatio`, `medlokAndArchimed`, `istomAndMedialog`, `klinikaOnlineAndSqns`, `universeAndMacdent`, `yclientsAltegio`, `genericRu`, `foreignVendors`). |
| **D-08** | `.zip/.7z/.rar` и бинарные БД не читаются | **✅ CLOSED (`V2.9-D` в `HEAD`: `.zip/.7z/.rar/.mdb/.accdb/.docx/.pdf`)** | `archiveUnpacker.ts` (`yauzl`), `archiveContainers.ts` (`7zip-bin`, `node-unrar-js` WASM), `accessReader.ts` (`mdb-reader`), `officeExtractors.ts` (`mammoth`, `unpdf`), `binaryFormatStage.ts` (`stagePipeline.ts` `1050L→743L`), `waveD08BinaryExtractors.test.ts` (`55/55 PASS`, лимит глубины `3`, ZipSlip/Bomb защита). |
| **D-09** | `OFFSET` в SQLite (`O(N^2)`) | **✅ CLOSED (`M1` в `HEAD`)** | `formats/sqlite.ts` переведён на keyset `WHERE rowid > ?` (с легитимным fallback `OFFSET` только для таблиц `WITHOUT ROWID`). |
| **D-10** | Мёртвый код Universal 1–32 и нет конвертера формул | **✅ CLOSED (`M2` в `HEAD`)** | `universalDentalFormulaConverter.ts` + табличная дисамбигуация FDI / Universal / Palmer / DentalPRO `100–102` / StomX 89 ID + `JU/JL/C` / русские буквы / `MODBL`. |
| **D-11** | Возвраты в карантин, нет авансов/долгов | **✅ CLOSED (`M2/M3` в `HEAD`)** | Знаковые `*Kopecks BIGINT`, `status = "refunded"`, открывающие остатки авансов/долгов в `entityLoaderPayments.ts` и `reconcile.ts`. |
| **D-12** | Построчный INSERT + legacy `*Rub` в `shared/migration.ts` | **🟡 MOSTLY CLOSED (`M3` в `HEAD`, 5 `*Rub` хвостов)** | Внедрён `batchPipeline.ts` (`<= 250` строк + fallback на `sp`), но в `packages/shared/src/migration.ts` осталось `5` упоминаний `*Rub`. |
| **D-13** | OOM `file.text()` в браузере + `setInterval` 180s | **🟠 FIXED IN WORKTREE ONLY (`M5`, 0% in `HEAD`)** | `useMigrationWizardController.ts` (`499L`) и `migrationWizardApi.ts` (`408L`) в worktree используют `file.slice(0, 65536)` и потоковый `ReadableStream` по `/api/migration/bundles/:bundleId/events` (без `setInterval`!). В `HEAD` ещё старая версия! |
| **D-14** | `app.post` и `permission: "public"` на роутах миграции | **✅ CLOSED (`B2/M1` в `HEAD`)** | `0` `rawHttpRoutes` / `permission: "public"` / `accessGuard` в `routes/migration*` (вкл. `migrationBundleRoutes.ts` в worktree). |
| **D-15** | `JSON.parse` целиком в RAM (`structured.ts`) | **✅ CLOSED (`M1` в `HEAD`, монолит `1 325L`)** | `parsers/structured.ts` переведён на потоковый `createReadStream` + `streamXmlTagElements` (без `stream-json`/`saxes`, что раздуло файл до `1 325L`). |
| **D-16** | Нет Delta Cutover за выходные | **✅ CLOSED (`M1/M3` в `HEAD`)** | `migration_delta_watermarks`, `deltaWatermarkStore.ts`, `deltaCutover.ts`, `last_synced_hash` и 3-way `delta_conflict`. |
| **D-17** | Нет Electron Auto-Discovery и Cloud API Pull | **🟠 PARTIAL-RUNTIME (`M4` в `HEAD`, 0 БД-драйверов!)** | Cloud API (`dentalpro`, `stomx`, `renovatio`, `sqns`, `yclients/altegio`, `odata1c`) + `cursor.json` + `ndjsonPullCache` + Electron IPC `5` каналов работают на нативном `fetch`/OS. **НО локальные БД-коннекторы (`IDENT` MS SQL, `Инфодент/D4W/ArchiMed` Firebird, `DentalPRO` MySQL) НЕ имеют установленных драйверов `tedious`/`node-firebird`/`mysql2`!** |
| **D-18** | UI Split-Brain (`MigrationWizard` + `SettingsImportsTab`) | **🟠 HALF-CLOSED IN WORKTREE (`0%` delete!)** | `OwnerSettingsSection.tsx` и `SettingsOperationsTabContent.tsx` уже отвязали `<SettingsImportsTab />`, **НО** сам `SettingsImportsTab.tsx` и **`14 441` строка legacy API (`35` файлов `smartImports*`, `expressImportRoutes`, `d4w/ident/infodentParser`) всё ещё живы и смонтированы!** |
| **D-19** | LLM миграции оторван от `OmniLlmGateway` | **✅ CLOSED (`M2` в `HEAD` + WT)** | `migration/llmClient.ts` переключён на `OmniLlmGateway` / `clinicalModelRouter`. |

### 2.2. Три главных системных разрыва Omni-Migrator (`M1–M6`) на реальных клиниках

1. **Разрыв MIG-1 [P0-Commercial — Живые локальные СУБД конкурентов]: Отсутствующие драйверы `tedious`, `node-firebird`, `mysql2` и форматы `.7z`/`.rar`/`.mdb`/`.docx`/`.pdf`:**
   - **Факт в коде:** `apps/api/src/migration/connectors/mssqlConnector.ts:95` (`loadOptionalDriver("tedious")`), `firebirdConnector.ts:89` (`loadOptionalDriver("node-firebird")`), `mysqlConnector.ts` (`loadOptionalDriver("mysql2")`) — чистые, безопасные Read-Only адаптеры с защитой `sqlReadOnlyGuard.ts`, однако **`apps/api/package.json` (`22` зависимости) и `electron/package.json` содержат `null` по всем трём драйверам!**
   - **Последствие:** для 3 главных локальных стоматологических CRM России (**IDENT** на MS SQL, **Инфодент/Инфоклиника** и **Dental4Windows/ArchiMed+** на Firebird) коннектор `M4` в продакшене **не сможет подключиться ни к одной живой базе**, пока драйверы не будут включены в `dependencies` (в первую очередь в `electron/package.json` и `apps/api/package.json` для desktop-моста) и проверены не на моках `driverLoader`, а на реальных/контейнерных инстансах. Аналогично отсутствуют `7zip-bin`, `node-unrar-js`, `mdb-reader`, `mammoth >= 1.11.0`, `unpdf` (форматы `accessReader.ts` и `officeExtractors.ts` не созданы).
2. **Разрыв MIG-2 [P1 — Архитектурная гигиена и 14.4К мёртвого кода]: Недобитый Legacy-контур (`smartImports*` + `expressImportRoutes`) и незакоммиченная волна `M5`:**
   - **Факт (`codebase-memory trace_path`):** `registerSmartImportRoutes` (`apps/api/src/routes/smartImports.ts`, `482L`, `11` маршрутов `/api/imports/smart/*`) по-прежнему смонтирован в `routeRegistrar.ts`, а `registerExpressImportRoutes` (`expressImportRoutes.ts`, `443L`) — в `routes/migration.ts`. Всего на диске остаются **`35` legacy-файлов на `14 441` строк** (`services/imports/*`, включая `17` файлов `smartImports*.ts` и старые парсеры `d4wParser`/`identParser`/`infodentParser`) + `SettingsImportsTab.tsx`. В `codebase-memory` `smartImports*` всё ещё образует целый изолированный кластер №62 (`166` узлов)!
   - **Готовность бэкенда к `M5`:** бэкенд `M5` на самом деле **уже готов на 100% в worktree** (`migrationBundleRoutes.ts` содержит все 17 REST + SSE маршрутов: `/bundles`, `/upload`, `/ingest-stream`, `/probe`, `/clarify`, `/spec`, `/execute`, `/events` SSE, `/reconciliation`, `/reconciliation.html`, `/quarantine`, `/quarantine/resolve`, `/rollback`, `/watermarks`, плюс 4 новых сервиса `bundleInteractiveService`, `bundleProbeSignals`, `bundleProgressBus`, `bundleQuarantineService` и тест `waveM5BundleRoutesAndQuarantine.test.ts`), а на фронте созданы все 5 экранов `M5` (`AutopilotTrustScreen`, `HumanClarificationQuizCard`, `ExpertColumnMappingDrawer`, `QuarantineResolverDrawer`, `ReconciliationActView`) и `docs/proofs/m5-migrator/`. **До коммита `M5` необходимо:** (а) перевести 17 вызовов `withTenantCtx` в `bundleEngine.ts`/`bundleInteractiveService.ts`/`bundleQuarantineService.ts` на `withTenantReadCtx`/`withTenantWriteCtx`; (б) разбить `migrationBundleRoutes.ts` (`836L`) на 2–3 модуля `<= 350L`; (в) физически выжечь (`git rm`, 2FP) `35` legacy-файлов (`14 441L`) и перегенерировать OpenAPI 3.1.
3. **Разрыв MIG-3 [P2 — Поддерживаемость & 100K Scale]: 5 монолитов `> 1 090L` в ядре мигратора и синтетичность фикстур `M6`:**
   - `parsers/structured.ts` (`1 325L`), `reconcile.ts` (`1 155L`), `rowTransform.ts` (`1 131L`), `engineModules/migrationHistory.ts` (`1 098L`), `loader/entityLoaderAppointments.ts` (`1 094L`) — пять крупнейших файлов в `apps/api/src/migration/`, усложняющих сопровождение и правку краевых случаев.
   - `apps/api/src/migration/tests/fixtures/dirtyClinicsFixtures.ts` (`425L`) покрывает коды `F-01..F-13` программно-синтезированными CSV/JSON/XML/ZIP, но реальные полевые баги клиник (ломаные кодировки Firebird `WIN1251` с RTF-таблицами в `BLOB SUB_TYPE 1`, extended `INSERT` на 8 МБ в `mysqldump`, `1C` отчёты с объединёнными ячейками и промежуточными подитогами, `300 МБ` `.xlsx` с `> 250K` `sharedStrings`) требуют расширения полевого набора регрессий и сброса `sharedStrings` на диск/SQLite (сейчас `sharedStrings` хранятся в RAM-массиве).

---

## Раздел 3. Рентген Незакоммиченного Worktree (`319–326` путей) — Срез Backend / Shared / Migration / AI

На момент аудита в рабочей копии `main` поверх `HEAD = 2a1fc4585d` накопилось **`319–326` незакоммиченных путей** (из них **`62` файла** относятся к `apps/api/`, `packages/shared/` и `scripts/`, остальные `~264` — фронтенд `F3`, `F10-A/B`, `F11-B`, `S3/S4`, пруфы и доки).

### 3.1. Полная раскладка `326` dirty-путей по доменным кластерам (кем и зачем открыты)

| Кластер в worktree | Файлов | Контур | Готовность к коммиту L1 | Главные риски / конфликты перед коммитом |
|---|---:|---|---|---|
| **1. `Horizon-V1` (AI Brain, Vision `bbox`, 152-ФЗ SSE, BYOK Vault, РФ-провайдеры)** | **`32`** | `apps/api/src/ai/**`, `speech/polish.ts`, `routes/agent/*`, `routes/ai/*`, `routes/imaging/aiAnalysisRoutes.ts`, `db/imagingMeasurementsQuery.ts`, `tests/ai/horizonV1AiBrainVaultAndVision.test.ts` | **🟢 Готов к отдельному `--only` коммиту** (`53/53` AI тестов отмечены в `00_MASTER`) | Пересекается с `apps/api/src/migration/llmClient.ts` (использует обновлённый `clinicalModelRouter` / `OmniLlmGateway`). Коммитить **первым** среди API-пластов! `aiPrivacyFirewall.ts` вырос до **`880L`** (кандидат на нарезку). |
| **2. Wave `M5` (Omni-Migrator 2.0 Bundle API + Shared + Wizard 2.0 + Proofs)** | **`25`** | `apps/api/src/migration/bundle*.ts` (5f), `reconcile.ts`, `llmClient.ts`, `routes/migrationRoutes/migrationBundleRoutes.ts`, `tests/migration/waveM5*.ts`, `packages/shared/src/migration/bundleContracts.ts`, `apps/web/src/components/settings/MigrationWizard.tsx` + `migrationModules/*`, `docs/proofs/m5-migrator/` | **🟡 Почти готов — требует 3 правки до финального `DONE`** | (1) Не удалены 35 legacy-файлов `smartImports*`; (2) 17 вызовов `withTenantCtx` в `bundle*.ts`; (3) `migrationBundleRoutes.ts` (`836L`) > 800L; (4) Требует регена OpenAPI 3.1 после коммита! |
| **3. Wave `F10-B` (Clinic Branding & Public Budget Showcase)** | **`14`** | `routes/settings/brandingRoutes.ts`, `services/settings/clinicBrandingService.ts`, `routes/settings/index.ts`, `routes/publicBudgetRoutes.ts`, `routes/publicBooking/publicBookingHandlers.ts`, `services/budget/{budgetTiersSummary,publicBudgetShowcaseService}.ts`, `tests/routes/waveF10b*.ts` + Web `PublicBudgetSignPage.tsx`, `Dsd*`, `BeforeAfter*` | **🟢 Готов к `--only` коммиту** | Добавляет `GET/PATCH /api/settings/branding` -> требует синхронизации OpenAPI 3.1 и `check:doors`. |
| **4. Pricelist Bulk-Adjust (`B2/Horizon-B` + `F11-B`)** | **`11`** | `db/pricelistModules/pricelistSeedAndReprice.ts`, `db/pricelistQuery.ts`, `routes/pricelist/{handlersExportAndReprice,pricelistValidationSchemas,routeHandlers}.ts`, `tests/routes/pricelist.test.ts` + Web `PricelistStudio*` | **🟢 Готов к `--only` коммиту** | Закрывает последний открытый API-контракт `Horizon-B` (`POST /api/pricelist/bulk-adjust`), требует синка OpenAPI 3.1. |
| **5. API Misc (Точечные фиксы в ядре)** | **`5`** | `db/poolWatchdog.ts` (+11L), `plugins/idempotencyPlugin.ts` (+19L), `sampleData/dashboard.ts`, `tests/db/resilientTransactionAndPool.test.ts`, `tests/routes/telephonyCallerLookup.test.ts` | **🟡 Проверить diff перед коммитом** | `idempotencyPlugin.ts` критичен для `B1`/всех мутаций — коммитить строго отдельным атомарным коммитом после прогона `waveB1FoundationAndIdempotency.test.ts`. |
| **6. Frontend-волны (`F10-A`, `S3/S4`, `F3`, `F11-B`, Web Misc, Scripts, Docs)** | **`239`** | `apps/web/src/**`, `apps/web/vite.config.ts`, `apps/web/package.json`, `scripts/`, `.agents/`, `GEMINI.md`, `AGENTS.md`, `SYSTEMIC_ROT_RATCHET.md` | **Вне скоупа бэкенд-аудита** | **Осторожно:** `packages/shared/package.json` (`+6L` в worktree) затрагивает сборку всего монорепо (`@dental/shared`) — его нужно коммитить согласованно с `M5`/`F3`! |

### 3.2. Рекомендуемый безопасный порядок разгрузки бэкенд-части worktree (Single-Writer L1)
1. **Коммит 1 (`Horizon-V1` AI/Vision/BYOK):** 32 файла `apps/api/src/ai/**` + `speech/polish.ts` + `routes/{agent,ai,imaging}` + `db/imagingMeasurementsQuery.ts` + `horizonV1AiBrainVaultAndVision.test.ts`.
2. **Коммит 2 (`API Misc` + `Pricelist Bulk-Adjust` + `F10-B Branding API`):** 5 misc-файлов + 6 API-файлов `pricelist` + 8 API-файлов `branding`/`publicBudget`/`publicBooking`.
3. **Коммит 3 (`Wave M5`):** после перевода `bundle*.ts` с `withTenantCtx` → `withTenantReadCtx`/`withTenantWriteCtx` и `git rm` 35 legacy-файлов `smartImports*`/`expressImportRoutes`/`SettingsImportsTab` (отдельным cleanup-коммитом).
4. **Коммит 4 (`OpenAPI 3.1 & SDK Sync`):** `node scripts/generate-openapi.mjs` (после всех API-коммитов 1–3!), чтобы вернуть `npm run openapi:generate -- --check` в `EXIT 0`!

---

## Раздел 4. Безопасность, Надёжность, Производительность (4 ГБ ОЗУ / HDD) и Остаточный Техдолг до Production 1.0+

### 4.1. Честная карта остаточного технического долга (`quality-ratchet --no-tighten`)

Инструментальный прогон `quality-ratchet.mjs --no-tighten` по `11 589` прод-файлам и `2 634` тест-файлам (`20 369` тестов) зафиксировал **безусловный прорыв по Zero-Tolerance правилам** (все `any`, `z.any`, `as unknown as`, `as never`, `@ts-ignore`, `biome-ignore`, `test-phantom-no-sut`, `test-source-grep`, `test-weak-only`, `.skip`, `.only`, `money/100` в UI = **`0`**!), но выявил остаточный системный долг в **`8 875` findings**:

| Категория долга (`quality-ratchet`) | Текущее значение (`03.12`) | Потолок baseline | Где главный риск для бэкенда и платформы |
|---|---:|---:|---|
| `type-assertion` (`as T`, prod) | **`4 796`** | `5 837` (`-1041`) | Границы I/O (`packages/shared/src/ai/*`, JSONB-колонки PG, сторонние ответы API). |
| `non-null-assertion` (`x!`, prod) | **`772`** | `855` (`-83`) | Скрытые `TypeError` на пустых/частичных данных после миграции клиник. |
| `as Record<string, unknown>` (prod) | **`213`** | `404` (`-191`) | Заменяется на `isPlainRecord()` + Zod `safeParse`. |
| Тихие `catch` всех 3 классов (`146` empty + `187` silent + `18` `.catch(() => null/[])`) | **`351`** | `589` (`-238`) | В бэкенде очаги в `speech/keys/modelHealthEngine.ts:59`, `speech/tunnel.ts:114` и др. — маскируют реальные сбои диктовки/сети. |
| `test-env-sniff` (`NODE_ENV === "test"` / `VITEST` в prod) | **`5`** | `5` (`debt`) | **2 в бэкенде:** `apps/api/src/env/loadServerEnv.ts:57,78` (+ `db/client.ts:267` `isAutomatedRun()`). Убирается через явный DI-конфиг окружения. |
| Тестовый долг (`early-return-guard` `974` + `fake-stub-cast` `1 764`) | **`2 738`** | `2 823` | `974` ранних `if (...) return;` в тестах способны тихо пропускать ветки при изменении фикстур. |

### 4.2. Консолидация монолитов Backend (`296` файлов `> 500L`, `190` файлов `> 600L`)

За 2 дня реализации волн `B4–B8` и `M1–M6` число серверных файлов `> 500L` **выросло с `243` до `296` (+22%)**. Топ системных бэкенд-монолитов `> 1 000L` (вне тестовых файлов `chainReconProof.ts` `2621L` / `moneyChainProof.ts` `1741L`), требующих плановой декомпозиции (`/decomposer`) до масштабного развития `Horizon v3`:
1. `apps/api/src/routes/lanNetwork.ts` (`1 351L`) и `apps/api/src/services/lanMeshService.ts` (`1 081L`)
2. `apps/api/src/migration/parsers/structured.ts` (`1 325L`)
3. `apps/api/src/services/cloudRelayClient.ts` (`1 267L`)
4. `apps/api/src/services/backup/streamingSnapshotRestorer.ts` (`1 262L`)
5. `apps/api/src/routes/commerceMl.ts` (`1 169L`)
6. `apps/api/src/services/sync/syncGateway/syncAdministrativeHandlers.ts` (`1 162L`) и `syncClinicalHandlers.ts` (`1 083L`)
7. `apps/api/src/migration/reconcile.ts` (`1 155L`), `rowTransform.ts` (`1 131L`), `engineModules/migrationHistory.ts` (`1 098L`), `loader/entityLoaderAppointments.ts` (`1 094L`)
8. `apps/api/src/services/telegram/staffCockpit/digestBuilders.ts` (`1 059L`)
9. Растущие узлы `> 800L`: `ai/privacy/aiPrivacyFirewall.ts` (`880L`), `routes/migrationRoutes/migrationBundleRoutes.ts` (`836L`).

### 4.3. Системные пробелы Надёжности, DR, Производительности (`4 ГБ / HDD`) и Наблюдаемости

1. **Бюджет `4 ГБ ОЗУ / 5400 RPM HDD` — скрытые точки давления:**
   - **`50.3%` `defineStreamRoute` + `withTenantCtx` (`fan_in = 298`):** лишние `COMMIT`/`fsync` от 2-фазного `idempotencyPlugin` и write-XID на чтениях.
   - **Индексный/табличный шум в `0000_canonical_baseline.sql`:** `32` внесхемные таблицы в `pg_class` и `4` оставшихся `.offset(` (`outpatientMkbHandlers.ts`, `outpatientTemplatesHandlers.ts`, `recipeQueries.ts`, `telegram/chatLinks.ts`).
   - **Партиционирование `audit_events` (`y2026q1..y2027q4`):** квартальные партиции созданы статически до конца 2027 года, но нет автоматического **Partition Lifecycle Daemon** (автосоздание партиций на `N+2` квартала вперёд и архивация/detach партиций старше 3 лет в `DENTE_AUDIT_ARCHIVE` -> в Q1 2028 записи посыпятся в `audit_events_default`!).
   - **`XLSX sharedStrings` в `parsers/spreadsheet.ts`:** при импорте прайса/реестров с `> 200K` уникальных строк таблица строк держится в V8 Heap без сброса во временный SQLite.
2. **DR & Бэкапы (`DENTETB2` + `Media Vault Sync`):**
   - `14` внесхемных таблиц из `0000_canonical_baseline.sql` не видны для `schemaBackupRegistry.ts` (нужна ревизия: либо вернуть в Drizzle, либо `DROP TABLE`).
   - В `electron/` при сборке без ручного `DENTE_PG18_BIN_DIR` отсутствует `pg_dump.exe` (не критично для `DENTETB2`, но ломает ветку `autoBackupVaultRunner.cjs` с вызовом `pg_dump.exe`!).
   - **Нет автоматического Drill-теста восстановления (Restore Verification Job):** бэкапы создаются и подписываются AEAD, но клиника никогда не получает автоматической проверки «последний архив реально читается, AuthTag сходится, схема совместима с текущим `migrationHead`».
3. **Наблюдаемость, Аудит и CI-иммунитет:**
   - `openapi:generate --check` не встроен в обязательный pre-commit / `check:ready` (поэтому SDK протух за 24 часа!).
   - `check:migration-drift` проверяет только 1 направление (`Drizzle ⊆ DDL`), пропуская мёртвые таблицы в `0000_canonical_baseline.sql`.
   - `apps/cloud-relay` отсутствует в `deploy/docker-compose.prod.yml` и `deploy/Caddyfile` — нет готовой схемы production-развёртывания РФ Edge Relay с TLS/mTLS и ротацией Ed25519 ключей клиник.

---

---

## Раздел 5. Архитектурная Стратегия `HORIZON v3` (Backend, Data & Platform Ecosystem)

> **Принцип проектирования `Horizon v3` (Двойная шкала DENTE):**
> Каждый новый платформенный слой обязан одновременно удовлетворять **двум полярным профилям**:
> 1. **Соло-врач / малая клиника (1–3 кресла, Windows 4 ГБ ОЗУ / 5400 RPM HDD, Мандаты `8n`, `8t`):** `0` внешних демонов (никаких Redis, Kafka, RabbitMQ, ClickHouse, Elasticsearch), все сетевые/франшизные и B2B-модули **выключены по умолчанию через `ClinicCapabilities`**, `0` лишних таблиц в UI, минимальная нагрузка на `pg.Pool (max: 5)`.
> 2. **Коммерческая сеть / франшиза (5–50+ филиалов, Hybrid Cloud или SaaS):** единая сквозная модель данных в PostgreSQL 18 с аппаратной изоляцией `FORCE RLS`, строгим `BIGINT` копеечным леджером, `OutboundCircuitBreaker`, потоковым I/O и версионированными API-контрактами OpenAPI 3.1.

```mermaid
flowchart TB
  subgraph Base["Фундамент v2 (После Эшелона V2.9 Дожима)"]
    PG["PostgreSQL 18 + FORCE RLS + KeyRing + DENTETB2 + Media Vault"]
    Core["routeFactories + Single-TX Idempotency + sync_change_log + AiPrivacyFirewall + CloudRelay DCR1"]
  end

  subgraph V3["HORIZON v3 — 6 Платформенных Направлений (DDL 0317..0322)"]
    B1["V3-B1: Multi-Branch Network & Franchise HQ<br/>Cross-branch EMR + Price Overrides + Inter-Branch Clearing"]
    B2["V3-B2: B2B Digital Dental Lab Exchange<br/>External Lab Portal + STL/DICOM DCR1 + Acts & Margin Link"]
    B3["V3-B3: Unit Margin, Smart Supply & ЭДО/УПД<br/>Real Visit Net Profit + Auto-PO + УПД XML/LLM Intake"]
    B4["V3-B4: Aggregator Hub & DMS Clearinghouse<br/>ProDoctorov/Sber/Yandex/2GIS Slot Lease + e-Guarantees & MEE"]
    B5["V3-B5: Hybrid Fleet Control & Open Platform<br/>Windows .exe Fleet Telemetry + Canary + Public API v2 / Webhooks"]
    B6["V3-B6: PG18 Analytics Warehouse & Fraud Engine<br/>Cohort LTV + Cashflow Forecast + Clinic Leakage/Fraud Detector"]
  end

  Base --> B1 & B2 & B3 & B4 & B5
  B1 & B2 & B3 & B4 --> B6
  B5 -.->|"CloudRelay DCR1 & Fleet Ops"| B1 & B2 & B4
```

---

### Направление 1 (`V3-B1` · DDL `0317`): Multi-Branch Network & Franchise HQ Platform

#### 1. Бизнес-рычаг и корневая боль
Когда успешная клиника на 3 кресла открывает 2-й, 3-й и 10-й филиал (или запускает франшизу), классическая МИС ломается в 5 точках: (1) пациент приходит в филиал Б, а его снимки, аллергии и зубная формула застряли в филиале А (или в филиале Б создают дубль карты); (2) у пациента на депозите 50 000 ₽ в филиале А, но оплатить ортопедию в филиале Б нельзя без «бумажного возврата и пробития заново»; (3) прайс в центре Москвы на 25% дороже, чем в спальном районе, и приходится вручную поддерживать 10 копий прайса; (4) имплант кончился в филиале Б, хотя на складе филиала А лежит 12 штук — при переносе остатки рвутся; (5) собственнику нужен **консолидированный P&L / ДДС по всей сети** и сравнение филиалов в реальном времени, а также **единый колл-центр**, видящий расписание всех филиалов без доступа к врачебной тайне.

#### 2. Якорь в текущем коде (НЕ переписывать!) vs Разрыв
- **Уже есть:** `organizations` + `clinics` (`allowedClinicIds` у пользователя, `homeClinicId` у пациента, `kpp`/`brand_logo_url` в `S1`), `app.current_tenant` + `app.current_clinic` в `rls.ts`, `ClinicCapabilities` (`network_clinic`).
- **Разрыв:** текущие RLS-политики фильтруют только по `organization_id` (отлично для единой сети в 1 `organization_id`, но нет гранулярного `branch_access_policy` для изоляции франчайзи и филиальных админов), нет филиальных оверрайдов прайса, нет межфилиального клиринга авансов, нет 2-фазных межфилиальных перемещений склада (таблицы `inventory_transfers` в `0000_canonical_baseline.sql` — мёртвые сироты без Drizzle и бизнес-логики!), и нет роялти/HQ-отчётности франшизы.

#### 3. Целевая системная архитектура и инварианты
- **Модель «1 Сеть = 1 `organization_id`, $N$ `clinics` (филиалы)» + опциональный `franchise_parent_org_id` для независимых юрлиц-франчайзи:**
  1. **Cross-Branch EMR with Consent:** в рамках одного юрлица (`organization_id`) медкарта пациента (`patients`, `tooth_states`, `visits`, `imaging_studies`) едина на всю сеть, а визит/счёт/касса всегда привязаны к конкретному `clinic_id`. Для сети из **разных юрлиц (франшиза / разные ООО с разными ИНН)** передача карты между юрлицами разрешена **строго при наличии подписанного согласия 152-ФЗ (`cross_org_emr_consents`)** с read-only репликацией клинического снимка и записью в WORM `audit_events`.
  2. **Единый Мастер-Прайс + Филиальные Оверрайды (`clinic_service_price_overrides`):** `service_catalog_items` остаётся единым SSOT кодов 804н, категорий и BOM-техкарт; филиал может переопределить только `price_kopecks`, `salary_price_kopecks`, `is_available` и локальный налоговый профиль — массовая индексация HQ (`+10%`) автоматически применяется по формуле `COALESCE(override.price_kopecks, base.price_kopecks)`.
  3. **Межфилиальный Клиринг Авансов (Double-Entry, Zero Append-Only Violation):** перевод 50 000 ₽ аванса пациента из Филиала А в Филиал Б выполняется в 1 ACID-транзакции (`ORDER BY id ASC FOR UPDATE` на двух счетах!): создаётся запись `inter_branch_clearing_entries` (`from_clinic_id`, `to_clinic_id`, `amount_kopecks`, `patient_id`, `status`), уменьшается доступный авансовый лимит в Филиале А и зачисляется в Филиале Б **без разрушения append-only `cash_operations`** и с чётким разделением фискального 54-ФЗ чека (если юрлица разные — система честно блокирует перенос аванса между разными ИНН и предлагает штатный возврат + новый чек!).
  4. **2-Фазное Межфилиальное Перемещение Склада (`stock_transfers`):** `draft → in_transit` (списание в резерв/транзит со склада А с сохранением партий, сроков годности FEFO и серийных номеров/GTIN МДЛП!) → `received` / `received_with_discrepancy` (оприходование на складе Б с автоматическим актом расхождения при недостаче).
  5. **Единый Колл-Центр сети:** роль `network_callcenter` с доступом к расписанию всех `allowedClinicIds`, поиском свободного слота «любой ортопед в 3 ближайших филиалах завтра до 18:00» и жёстким аппаратным усечением врачебной тайны через `medicalSecrecyWarden`.

#### 4. DDL-схема (`0317_v3_b1_multi_branch_hq_and_clearing.sql`, `FORCE RLS`) и API-контракты
```sql
-- 1. Филиальные оверрайды единого прайс-листа
CREATE TABLE clinic_service_price_overrides (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES service_catalog_items(id) ON DELETE CASCADE,
  price_kopecks BIGINT,
  salary_price_kopecks BIGINT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by_user_id UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, clinic_id, service_id)
);

-- 2. Межфилиальный клиринг авансов/взаиморасчётов (внутри 1 юрлица / ИНН)
CREATE TABLE inter_branch_clearing_entries (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  from_clinic_id UUID NOT NULL REFERENCES clinics(id),
  to_clinic_id UUID NOT NULL REFERENCES clinics(id),
  patient_id UUID REFERENCES patients(id),
  kind TEXT NOT NULL CHECK (kind IN ('advance_transfer', 'central_supply_charge', 'royalty_accrual')),
  amount_kopecks BIGINT NOT NULL CHECK (amount_kopecks > 0),
  source_legal_inn TEXT NOT NULL,
  target_legal_inn TEXT NOT NULL,
  CHECK (source_legal_inn = target_legal_inn OR kind <> 'advance_transfer'), -- 54-ФЗ щит!
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'reversed')),
  created_by_user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Двухфазные межфилиальные перемещения склада (FEFO + лоты/серийники)
CREATE TABLE branch_stock_transfers (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  from_clinic_id UUID NOT NULL REFERENCES clinics(id),
  to_clinic_id UUID NOT NULL REFERENCES clinics(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_transit','received','discrepancy','cancelled')),
  dispatched_by UUID REFERENCES users(id),
  dispatched_at TIMESTAMPTZ,
  received_by UUID REFERENCES users(id),
  received_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE branch_stock_transfer_items (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  transfer_id UUID NOT NULL REFERENCES branch_stock_transfers(id) ON DELETE CASCADE,
  inventory_item_id UUID NOT NULL REFERENCES inventory_items(id),
  lot_number TEXT,
  expires_at DATE,
  unit_cost_kopecks BIGINT NOT NULL,
  qty_dispatched NUMERIC(12,3) NOT NULL CHECK (qty_dispatched > 0),
  qty_received NUMERIC(12,3)
);

-- 4. Связь франшизы / головной сети (отдельные юрлица + согласие 152-ФЗ)
CREATE TABLE franchise_network_links (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  hq_organization_id UUID NOT NULL REFERENCES organizations(id),
  franchisee_organization_id UUID NOT NULL REFERENCES organizations(id),
  royalty_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (royalty_rate_bps BETWEEN 0 AND 10000),
  allow_cross_org_emr_with_consent BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hq_organization_id, franchisee_organization_id)
);
-- + ENABLE & FORCE ROW LEVEL SECURITY + tenant_isolation policy на всех таблицах!
```
- **API-контракты (`routeFactories.ts`):**
  - `GET /api/network/branches/pnl-consolidated?from=&to=&clinicIds=` (`defineTenantQuery`, сравнительный P&L/ДДС, клиринг, загрузка кресел).
  - `PUT /api/network/pricelist/overrides/:clinicId` (`defineTenantMutation`, батч-оверрайды прайса с `Idempotency-Key`).
  - `POST /api/network/clearing/advance-transfer` (`defineTenantMutation`, строгий `CHECK` совпадения ИНН по 54-ФЗ).
  - `POST /api/network/stock-transfers` / `POST .../:id/dispatch` / `POST .../:id/receive` (`defineTenantMutation`, `ORDER BY id ASC FOR UPDATE` по партиям).
  - `GET /api/network/schedule/available-slots?specialty=&clinicIds=&from=&to=` (`defineTenantQuery`, движок единого колл-центра).

#### 5. Краевые случаи и подводные камни
- **54-ФЗ ловушка разных ИНН:** никогда не переносить фискализированный аванс между ООО «Клиника А» и ООО «Клиника Б» внутренней проводкой — только через чек возврата аванса + чек нового аванса!
- **Часовые пояса филиалов:** сеть с филиалами в Москве (`+03`) и Владивостоке (`+10`) обязана агрегировать дневные Z-отчёты и смены каждого филиала строго в `clinics.timezone`, а консолидированный HQ-отчёт приводить к выбранной HQ-зоне с явной пометкой.
- **Соло-изоляция (Мандат `8n`):** при `clinics.length <= 1` все маршруты `/api/network/*` остаются доступными для API, но в `/api/bootstrap` флаг `capabilities.hasMultiBranchNetwork = false` — `0px` визуального шума для соло-врача.

---

### Направление 2 (`V3-B2` · DDL `0318`): Digital Dental Lab Exchange & CAD/CAM Portal (B2B-экосистема лабораторий)

#### 1. Бизнес-рычаг и корневая боль
Ортопедия и имплантация дают **40–65% выручки** стоматологии, и 90% клиник работают с 2–5 **внешними зуботехническими лабораториями (ЗТЛ)**. Сегодня обмен идёт в хаосе WhatsApp/Telegram + бумажных нарядов: теряются цвет по шкале VITA, файлы 3D-сканов `.stl`/`.ply` с 3Shape/Medit/Primescan, срываются сроки перед записью пациента, непонятно, кто платит за переделку/рекламацию (врач снял неточный слепок или техник ошибся с окклюзией), а в конце месяца управляющий 2 дня сводит Excel-акты лаборатории с оплаченными нарядами и вручную вычитает стоимость работы техника из зарплаты врача!

#### 2. Якорь в текущем коде vs Разрыв
- **Уже есть:** развитый контур `lab_orders` (`apps/api/src/routes/lab/*`, `42` файла), базовый `technicianPortalRoutes.ts` (просмотр одного заказа по одноразовому токену), `scansUploadRoutes.ts`, `labOrderPaymentRoutes.ts`, `warrantyPassportHandler.ts`, а в `B8` появился потоковый `apps/cloud-relay` (`DCR1` `64 KiB`).
- **Разрыв:** нет полноценной сущности **Внешнего партнёра-лаборатории** с личным кабинетом по всем нарядам от всех врачей клиники, нет **версионирования этапов/примерок/рекламаций (`lab_order_revisions`)**, нет автоматических **ежемесячных Актов сверки с ЗТЛ (`lab_settlement_acts`)**, нет прямого стриминга 3D-сканов `.stl`/`.ply`/`.dcm` в портал техника через `CloudRelay DCR1` без OOM, и себестоимость переделки/рекламации не замкнута автоматически на маржу визита и ЗП врача!

#### 3. Целевая системная архитектура и инварианты
- **B2B Lab Portal (Zero-Friction Auth):** внешняя лаборатория получает партнёрский кабинет (`/portal/lab-partner` через `CloudRelay` для локальных клиник за NAT!) с авторизацией по `lab_partner_tokens` (scoped JWT/magic-link без доступа к ФИО сверх необходимого минимума по 152-ФЗ — наряд передаёт обезличенный шифр карты `П-4812` + пол/возраст/цвет VITA, **без телефона, адреса и диагнозов пациента**!).
- **Жизненный цикл с этапами и рекламациями (`lab_order_revisions`):** `created → stl_uploaded → accepted_by_lab → cad_design → milling_sintering → try_in_sent (примерка) → revision_requested (коррекция/рекламация с причиной fault_party: 'lab' | 'clinic_doctor' | 'patient_change') → final_delivered → installed_in_mouth`.
- **Умный SLA-триггер расписания:** если за **24 часа** до записи пациента на фиксацию коронки (`appointments.linked_lab_order_id`) наряд не в статусе `final_delivered`, система автоматически поднимает проактивный алерт администратору и врачу (экономит 100% холостых часов кресла!).
- **Автоматическая сверка актов и сшивка с P&L/ЗП:** по завершении месяца формируется `lab_settlement_acts` (все принятые работы + вычеты за гарантийные переделки по вине лаборатории `fault_party = 'lab'`), привязывается к банковской выписке (`bank_statement_transactions`), а подтверждённая сумма `final_lab_cost_kopecks` **иммутабельно** фиксируется в базе себестоимости визита (`V3-B3`) и формуле вычета лаборатории в ЗП врача (IDENT-логика).

#### 4. DDL-схема (`0318_v3_b2_dental_lab_b2b_exchange.sql`, `FORCE RLS`) и API-контракты
```sql
CREATE TABLE dental_lab_partners (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  inn TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  default_sla_days INTEGER NOT NULL DEFAULT 7,
  anonymize_patient_fio BOOLEAN NOT NULL DEFAULT true, -- 152-ФЗ защита в ЗТЛ!
  catalog_prices_json JSONB NOT NULL DEFAULT '[]'::jsonb, -- прайс техника в kopecks
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE lab_partner_access_tokens (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  lab_partner_id UUID NOT NULL REFERENCES dental_lab_partners(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, -- индекс в public_route_index!
  technician_name TEXT NOT NULL,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['orders.read','orders.status','scans.rw','acts.read'],
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE lab_order_revisions (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  lab_order_id UUID NOT NULL REFERENCES lab_orders(id) ON DELETE CASCADE,
  revision_no INTEGER NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('initial','try_in','correction','remake_warranty')),
  fault_party TEXT CHECK (fault_party IN ('none','lab','clinic_doctor','patient')),
  delta_cost_kopecks BIGINT NOT NULL DEFAULT 0, -- 0 при гарантийной переделке по вине ЗТЛ!
  cad_file_asset_id UUID, -- ссылка на потоковый STL/PLY/DICOM в Media Vault
  notes TEXT,
  created_by_actor TEXT NOT NULL, -- 'clinic:<userId>' | 'lab:<tokenId>'
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, lab_order_id, revision_no)
);

CREATE TABLE lab_settlement_acts (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  lab_partner_id UUID NOT NULL REFERENCES dental_lab_partners(id),
  period_ym TEXT NOT NULL, -- '2026-12'
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent_to_lab','disputed','approved','paid')),
  gross_cost_kopecks BIGINT NOT NULL DEFAULT 0,
  warranty_deduction_kopecks BIGINT NOT NULL DEFAULT 0,
  net_payable_kopecks BIGINT NOT NULL DEFAULT 0,
  bank_statement_tx_id UUID, -- связь с оплатой по р/с
  approved_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, lab_partner_id, period_ym)
);
-- + ALTER TABLE lab_orders ADD COLUMN IF NOT EXISTS lab_partner_id UUID REFERENCES dental_lab_partners(id),
--   ADD COLUMN IF NOT EXISTS linked_appointment_id UUID REFERENCES appointments(id),
--   ADD COLUMN IF NOT EXISTS settled_act_id UUID REFERENCES lab_settlement_acts(id);
```
- **API-контракты:**
  - `GET /api/lab-exchange/partner/orders` / `PATCH .../:orderId/stage` / `POST .../:orderId/revisions` / `GET|POST .../:orderId/cad-stream` (`defineStreamRoute` — строго потоковый `64 KiB` стрим STL/PLY/OBJ без буферизации в RAM, `public_route_index` резолв по `token_hash`!).
  - `POST /api/lab-exchange/acts/generate` / `POST .../:actId/approve` / `POST .../:actId/reconcile-payment` (`defineTenantMutation`, проверка `assertAccountingPeriodOpen`!).

#### 5. Краевые случаи и подводные камни
- **Размер 3D-сканов (50–300 МБ STL/DICOM на 4 ГБ ОЗУ):** строго `pipeline(req.raw, sha256Transform, createWriteStream)` + `CloudRelay DCR1` (`64 KiB` чанки) — запрещён Base64 или `Buffer.concat`!
- **Изменение стоимости после закрытия периода (`accounting_periods`):** если акт лаборатории скорректировал цену работы прошлого закрытого месяца, дельта проводится корректировочной записью в текущем открытом периоде (аналогично `payroll_clawback_adjustments`), не переписывая прошлый P&L.

---

### Направление 3 (`V3-B3` · DDL `0319`): Real-Time Visit Unit Margin, Smart Supply Chain & ЭДО/УПД Auto-Procurement

#### 1. Бизнес-рычаг и корневая боль
95% стоматологий знают свою **выручку**, но **НЕ ЗНАЮТ реальную чистую прибыль по каждой услуге, врачу и креслу**! Клиника ставит имплант за 45 000 ₽: −12 000 ₽ сам имплант/абатмент (по реальной цене закупочной партии, а не устаревшей цифре из справочника!), −8 500 ₽ работа техника, −1 125 ₽ эквайринг 2.5%, −2 700 ₽ налог УСН 6%, −11 250 ₽ ЗП врача и ассистента = **9 425 ₽ (маржа 20.9%)**; а если дали скидку 15% + переделали абатмент — клиника **сработала в убыток на дорогом приёме!** Вторая боль — старшая медсестра 4 часа в неделю вручную перебивает 120-строчные накладные поставщиков (УПД) и заказывает расходники «когда композит уже кончился в середине приёма».

#### 2. Якорь в текущем коде vs Разрыв
- **Уже есть:** `inventory_items`, `inventory_transactions` (FEFO/BOM-списание + Soft Negative Stock, Мандат `8aa`), `service_catalog_items` (`salary_price_kopecks`), `financialPnl.ts` (`B3`), `commerceMl.ts` (1С), `OmniLlmGateway` (`B5`/`Horizon-V1`), `MdlpDisposalService`.
- **Разрыв:** (1) `financialPnl.ts` считает только агрегированный P&L по клинике за месяц, но нет **повизитной/поуслуговой таблицы маржинальности (`visit_unit_economics`)** с реальными партиями закупки, комиссией конкретного платёжного метода (нал 0% / СБП 0.4–0.7% / эквайринг 1.8–2.5% / рассрочка банка 6–12%) и стоимостью лаборатории; (2) нет сущностей **Поставщиков (`suppliers`)**, **Заказов на закупку (`purchase_orders`)** и **автопрогноза дефицита** по расписанию; (3) нет потокового **парсера УПД ФНС XML (5.01 / 5.03 из Контур.Диадок / СБИС)** и ИИ-сопоставления строк накладной поставщика со складом клиники.

#### 3. Целевая системная архитектура и инварианты
- **Event-Driven Unit Economics Materializer (0 нагрузки на кассу у кресла!):**
  - При `onTenantTxCommit` оплаты, закрытия визита, списания BOM или утверждения акта лаборатории ставится лёгкая идемпотентная задача `recompute_visit_unit_margin(visit_id)` в `TaskQueueService` (`maxBackgroundConcurrency = 1`).
  - Считает строго в **`BIGINT` копейках** тождество:
    $$\text{NetContributionKop} = \text{PaidRevenueKop} - \text{BomMaterialsFifoKop} - \text{ImplantLotsKop} - \text{LabCostKop} - \text{AcquiringFeeKop} - \text{TaxEstKop} - \text{DoctorAndAssistantPayrollKop}$$
  - Хранит снимок в `visit_unit_economics` с `margin_bps` (`0..10000` или отрицательный при убытке!) — мгновенные отчёты «Прибыль на 1 час кресла по врачам и категориям услуг» за `< 20 мс` без тяжёлых 7-табличных джойнов!
- **Demand-Driven Auto-Procurement Engine:**
  - Ежедневный расчёт точки дозаказа (**ROP**) = `средний расход за 30д × lead_time_days + расход по BOM подтверждённых записей в расписании на ближайшие 14 дней + страховой запас`.
  - Автоматически группирует дефицитные позиции по предпочтительным поставщикам (`supplier_catalog_links`) и создаёт готовые черновики `purchase_orders` (`status = 'suggested'`), которые старшая медсестра утверждает одним действием и отправляет поставщику (Email / Telegram / PDF / ЭДО).
- **УПД / ЭДО Auto-Intake Pipeline (SAX + Zero-PII LLM):**
  - Принимает официальный **ФНС XML УПД (приказы ММВ-7-15/820@ и ЕД-7-26/970@)** потоковым SAX-парсером (поставщик по ИНН/КПП, номер/дата УПД, строки `СведТов`, НДС, номера партий/серий, коды маркировки МДЛП `КИЗ`!) ИЛИ PDF/фото бумажной накладной.
  - Матчит наименования поставщика (`"Композит Filtek Z250 A2 шпр 4г 3M"`) на номенклатуру `inventory_items` через: (1) сохранённый маппинг `(supplier_id, supplier_sku)` (`100%` hit на 2-й поставке!); (2) нечёткий локальный поиск `pg_trgm`; (3) `OmniLlmGateway` (`SOTA_FAST_CASCADE`, 0 ПДн пациентов — только названия материалов!).
  - В 1 ACID-транзакции создаёт приходную партию с актуальной закупочной ценой `unit_cost_kopecks`, обновляет средневзвешенную/FIFO себестоимость и закрывает `purchase_order`.

#### 4. DDL-схема (`0319_v3_b3_unit_margin_supply_and_edo.sql`, `FORCE RLS`) и API-контракты
```sql
CREATE TABLE inventory_suppliers (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  inn TEXT,
  kpp TEXT,
  edo_operator TEXT CHECK (edo_operator IN ('diadoc','sbis','astral','manual')),
  edo_box_id TEXT,
  lead_time_days INTEGER NOT NULL DEFAULT 3,
  payment_terms_days INTEGER NOT NULL DEFAULT 0,
  contact_email TEXT,
  contact_phone TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE supplier_sku_mappings (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  supplier_id UUID NOT NULL REFERENCES inventory_suppliers(id) ON DELETE CASCADE,
  supplier_sku TEXT NOT NULL,
  supplier_item_name TEXT NOT NULL,
  inventory_item_id UUID NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  pack_multiplier NUMERIC(12,4) NOT NULL DEFAULT 1, -- напр. 1 упаковка = 50 карпул!
  last_unit_cost_kopecks BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, supplier_id, supplier_sku)
);

CREATE TABLE purchase_orders (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  supplier_id UUID NOT NULL REFERENCES inventory_suppliers(id),
  status TEXT NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested','draft','sent','partially_received','received','cancelled')),
  expected_delivery_date DATE,
  total_estimated_kopecks BIGINT NOT NULL DEFAULT 0,
  edo_upd_number TEXT,
  edo_upd_date DATE,
  edo_xml_sha256 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE visit_unit_economics (
  visit_id UUID PRIMARY KEY REFERENCES visits(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  doctor_user_id UUID REFERENCES users(id),
  chair_id UUID REFERENCES chairs(id),
  service_date DATE NOT NULL,
  chair_minutes INTEGER NOT NULL DEFAULT 0,
  gross_billed_kopecks BIGINT NOT NULL DEFAULT 0,
  discount_kopecks BIGINT NOT NULL DEFAULT 0,
  net_paid_kopecks BIGINT NOT NULL DEFAULT 0,
  materials_bom_kopecks BIGINT NOT NULL DEFAULT 0,
  implants_lot_kopecks BIGINT NOT NULL DEFAULT 0,
  lab_cost_kopecks BIGINT NOT NULL DEFAULT 0,
  acquiring_fee_kopecks BIGINT NOT NULL DEFAULT 0,
  estimated_tax_kopecks BIGINT NOT NULL DEFAULT 0,
  payroll_cost_kopecks BIGINT NOT NULL DEFAULT 0,
  net_contribution_kopecks BIGINT NOT NULL DEFAULT 0,
  margin_bps INTEGER NOT NULL DEFAULT 0, -- базисные пункты (2540 = 25.40%)
  recomputed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_visit_unit_econ_org_date ON visit_unit_economics (organization_id, clinic_id, service_date DESC);
CREATE INDEX idx_visit_unit_econ_org_doctor ON visit_unit_economics (organization_id, doctor_user_id, service_date DESC);
```
- **API-контракты:**
  - `POST /api/supply/edo/upd/parse` (`defineStreamRoute`, потоковый SAX разбор УПД XML + авто-матчинг `supplier_sku_mappings` / LLM).
  - `POST /api/supply/edo/upd/commit` (`defineTenantMutation`, атомарное оприходование + партии/МДЛП + обновление `unit_cost_kopecks`).
  - `GET /api/supply/procurement/forecast` / `POST /api/supply/purchase-orders/generate-suggested` (`defineTenantQuery` / `defineTenantMutation`).
  - `GET /api/analytics/unit-economics?from=&to=&groupBy=doctor|chair|category|service` (`defineTenantQuery`, чтение из `visit_unit_economics`).

#### 5. Краевые случаи и подводные камни
- **Коэффициент пересчёта упаковок (`pack_multiplier`):** поставщик продаёт «Коробка анестетика 50 карпул» за 4 500 ₽, а техкарта списывает `1 карпулу` (90 ₽) — без `pack_multiplier` себестоимость визита улетит в 50×! Хранить коэффициент в `supplier_sku_mappings` и подсвечивать на приёмке.
- **Soft Negative Stock (Мандат `8aa`):** если материал списан в минус до прихода УПД, при проведении УПД пересчёт `visit_unit_economics` подхватывает реальную закупочную цену пришедшей партии без блокировки врача у кресла.

---

### Направление 4 (`V3-B4` · DDL `0320`): Omnichannel Aggregator Hub, Real-Time Online Booking & Automated DMS Clearinghouse

#### 1. Бизнес-рычаг и корневая боль
До 40–60% первичных пациентов частных стоматологий РФ приходят через внешние площадки: **ПроДокторов / МедФлекс, Яндекс.Карты, 2ГИС, СберЗдоровье, НаПоправку**, а в среднем/премиум сегменте — через **ДМС (СОГАЗ, АльфаСтрахование, РЕГ, Ингосстрах, ВСК, РЕСО)**. Главные потери клиник: (1) **овербукинг** (пациент записался на Яндекс.Картах на 14:00, а администратор 30 секунд назад отдал это окно по телефону); (2) **потери конверсии** из-за устаревших слотов; (3) **ручной ад с гарантийными письмами ДМС** — администратор переписывает PDF гарантийного письма с почты в карточку, забывает лимит/исключения (напр., «кроме имплантации и эстетики»), врач проводит услугу, а страховая через 45 дней выкатывает отказ по акту МЭЭ!

#### 2. Якорь в текущем коде vs Разрыв
- **Уже есть:** `routes/integrations/prodoctorov/` (`medflexIntegrationService.ts`, `prodoctorovSlotsSync.ts`), `routes/schedule/slotLeaseRoutes.ts`, `B8` `dms_billing_registries` + `dms_registry_items` (`0315`), `OutboundCircuitBreaker` (`B5`), `sync_change_log` (`B4`), `apps/cloud-relay` (`B8`).
- **Разрыв:** интеграция жёстко привязана только к одному каналу (ПроДокторов/МедФлекс) без универсальной шины адаптеров, нет короткого **Distributed Slot Hold Lease** при оформлении внешнего букинга, нет push-инвалидации слотов по `sync_change_log` (вместо тяжёлого перескана всех врачей каждые 5 минут), и в ДМС нет автоматического разбора входящих гарантийных писем + предпроверки лимитов/исключений до проведения услуги!

#### 3. Целевая системная архитектура и инварианты
- **Unified `BookingChannelAdapter` Bus:** единый интерфейс для 6 каналов (`prodoctorov_medflex`, `sberhealth`, `napopravku`, `yandex_maps`, `2gis`, `dente_web_widget`), работающий через `OutboundCircuitBreaker` + `CloudRelay DCR1` (для локальных клиник за NAT!).
- **Delta Slot Publisher + 2-Phase Slot Lease (0% Overbooking):**
  - Вместо периодического опроса всего расписания, любое изменение `appointments` или графика врача (`sync_change_log`) ставит дебаунс-задачу `push_slot_delta(clinic_id, doctor_id, date)` только по затронутому дню конкретного врача.
  - Входящий запрос на бронь с агрегатора проходит через `acquireSlotLease(tx, doctorId, chairId, startsAt, endsAt)` с `pg_advisory_xact_lock` + 4D GIST constraint (`appointments_doctor_overlap_excl`) + строгий `Idempotency-Key` от внешнего `external_booking_id`. При коллизии возвращается честный `409 SlotAlreadyTaken` + `nearestAlternativeSlots[]`, никогда двойная запись!
  - Атрибуция источника (`utm_channel`, `aggregator_booking_id`, `aggregator_commission_kopecks`) сквозно прокидывается в `appointments` → `visits` → `visit_unit_economics` (честный ROMI по агрегаторам!).
- **Automated DMS Clearinghouse (надстройка над `B8 0315`):**
  - Входящий пайплайн гарантийных писем (IMAP/почтовый вебхук/drag-and-drop PDF/API страховой): извлекает номер полиса, ФИО, срок действия, `limit_kopecks`, список разрешённых/исключённых кодов 804н/МКБ-10 (с локальным подтверждением администратором) → записывает в структурированные `dms_guarantee_letters` + `dms_coverage_rules`.
  - **Мягкая подсказка у кресла (Мандат `8e` — без `disabled` CTA!):** при добавлении услуги в приём пациента с активным ДМС система в реальном времени проверяет остаток лимита и стоп-лист программы страховой и показывает тихий бейдж: *«Остаток по ГП: 14 200 ₽ · Эстетическая реставрация не покрывается программой»* — врач и пациент узнают об этом **ДО** лечения, а не через 45 дней из акта дефектуры МЭЭ!

#### 4. DDL-схема (`0320_v3_b4_aggregators_and_dms_clearinghouse.sql`, `FORCE RLS`) и API-контракты
```sql
CREATE TABLE booking_channel_connections (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  channel_code TEXT NOT NULL CHECK (channel_code IN ('prodoctorov_medflex','sberhealth','napopravku','yandex_maps','2gis','dente_widget')),
  external_clinic_id TEXT NOT NULL,
  secret_vault_key TEXT, -- ключ в ClinicSecretVaultService (KeyRing v1:<kid>:...)
  commission_model TEXT NOT NULL DEFAULT 'none' CHECK (commission_model IN ('none','fixed_per_visit','percent_first_visit')),
  commission_value INTEGER NOT NULL DEFAULT 0, -- kopecks или bps
  slot_horizon_days INTEGER NOT NULL DEFAULT 30,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  last_sync_at TIMESTAMPTZ,
  last_error TEXT,
  UNIQUE (organization_id, clinic_id, channel_code)
);

CREATE TABLE external_booking_links (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  channel_code TEXT NOT NULL,
  external_booking_id TEXT NOT NULL,
  appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  attributed_commission_kopecks BIGINT NOT NULL DEFAULT 0,
  last_synced_status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, channel_code, external_booking_id)
);

CREATE TABLE dms_coverage_rules (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  guarantee_letter_id UUID NOT NULL REFERENCES dms_guarantee_letters(id) ON DELETE CASCADE,
  rule_kind TEXT NOT NULL CHECK (rule_kind IN ('allow_804n_prefix','exclude_804n_prefix','allow_icd10_prefix','exclude_icd10_prefix','co_pay_bps')),
  code_pattern TEXT NOT NULL,
  co_pay_bps INTEGER,
  max_qty INTEGER
);

-- 4. Прямые корпоративные договоры обслуживания компаний (НЕ ДМС-страховки!)
CREATE TABLE corporate_service_contracts (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  company_name TEXT NOT NULL,
  company_inn TEXT NOT NULL,
  deposit_balance_kopecks BIGINT NOT NULL DEFAULT 0 CHECK (deposit_balance_kopecks >= 0),
  default_employee_limit_kopecks BIGINT,
  default_copay_company_bps INTEGER NOT NULL DEFAULT 10000 CHECK (default_copay_company_bps BETWEEN 0 AND 10000),
  valid_from DATE NOT NULL,
  valid_to DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE corporate_contract_members (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  contract_id UUID NOT NULL REFERENCES corporate_service_contracts(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  personal_limit_kopecks BIGINT,
  spent_kopecks BIGINT NOT NULL DEFAULT 0 CHECK (spent_kopecks >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (organization_id, contract_id, patient_id)
);
```
- **API-контракты:**
  - `POST /api/webhooks/booking/:channelCode` (`defineWebhookRoute` с HMAC/signature верификацией, `public_route_index` резолв по `external_clinic_id`, 2-фазный lock без овербукинга).
  - `GET /api/integrations/booking-channels` / `PUT .../:channelCode` / `POST .../:channelCode/resync-slots` (`defineTenantQuery`/`defineStreamRoute`).
  - `POST /api/insurance/guarantee-letters/parse-document` (`defineStreamRoute`, PDF/XML разбор ГП вне PG TX) + `POST /api/insurance/coverage-check` (`defineTenantQuery` `READ ONLY`, `< 15 мс`).
  - `GET/POST /api/corporate-contracts` + `POST .../:id/monthly-act` (`defineTenantMutation`, сооплата в кассе + безналичный акт без смешивания с кассой физлиц 54-ФЗ).

#### 5. Краевые случаи и подводные камни
- **Дублирование пациентов с агрегаторов:** агрегаторы часто присылают только «Иван + телефон» без фамилии/ДР — использовать `resolvePatientLink` по E.164 телефону с аккуратным флагом `needsProfileCompletion` на ресепшене, не плодя 5 дублей одного человека.
- **Шторм вебхуков при сбое агрегатора:** строгая дедупликация по `UNIQUE (organization_id, channel_code, external_booking_id)` + `OutboundCircuitBreaker` на обратные status-callback'и.
- **Готовность к СНГ и мультивалютности (`RUB | KZT | BYN | UZS | AMD` — для миграций с MacDent KZ / DentApp KZ / Cliniccards и экспансии без переписывания ядра):** благодаря хранению 100% финансов в целых `BIGINT minorUnits` (`*Kopecks`), в `organizations` / `clinic_settings_v2` закладываются параметры `currency_code` (дефолт `'RUB'`, форматтеры UI и печати берут символ/делитель из `currency_code` через единый `money.ts`) и `regulatory_profile` (`'rf_323fz' | 'kz_mz' | 'by_mz' | 'custom'`), отключающие специфичные РФ-контроли (`ЕГИСЗ`/`МДЛП`/`КНД 1151156`) при работе клиники в Казахстане, Беларуси или Узбекистане с подключением локальных фискальных/e-health адаптеров через Скиллы и MCP Контура `C1`.

---

### Направление 5 (`V3-B5` · DDL `0321`): Enterprise Hybrid Fleet Management, Remote Telemetry & Open Ecosystem Platform (Public API v2 / Webhooks)

#### 1. Бизнес-рычаг и корневая боль
DENTE продаётся в гибридном мире: сотни клиник стоят на **локальных Windows `.exe` ПК** (с локальным PG18, ККТ, визиографами) + растущий облачный SaaS. Когда у DENTE становится 100–1 000+ клиник, ручная техподдержка через AnyDesk убивает юнит-экономику компании: никто не знает, что у клиники №47 в Новосибирске осталось 4 ГБ на диске, 5 дней не проходили бэкапы, зависла очередь МДЛП или упал фискальный накопитель ККТ! Одновременно крупные клиники и сети требуют подключать свои внешние инструменты — **Битрикс24, amoCRM, 1С:Бухгалтерия, коллтрекинг Calltouch/Roistat, PowerBI / Yandex DataLens** — без заказной доработки ядра DENTE под каждого клиента.

#### 2. Якорь в текущем коде vs Разрыв
- **Уже есть:** `ServerHealthWatchdog.ts` (8 очередей + `fs.statfs`), `diagnosticsBundleRoutes.ts`, `B6` `windowLifecycleAndUpdater.cjs` + `desktopSecretVault.cjs`, `B8` `apps/cloud-relay` (`DCR1` `64 KiB` + Ed25519), `LicensingService` (`0315`), `scripts/generate-openapi.mjs` (`openapi.generated.json`).
- **Разрыв:** (1) `apps/cloud-relay` не подключён в `deploy/` (там живёт старый `deploy/services/cloud-relay/server.js`) и не имеет реестра узлов/ключей клиник; (2) локальные `.exe` не отправляют обезличенные телеметрические хартбиты здоровья в Control Plane и не поддерживают **канареечные каналы обновлений (`canary` / `stable` / `pinned`)** с централизованным kill-switch при обнаружении регрессии на первых 5% клиник; (3) отсутствует **Open Ecosystem Platform** — нет scoped API-ключей для внешних интеграторов и нет исходящей шины подписанных Webhooks!

#### 3. Целевая системная архитектура и инварианты
- **Hybrid Fleet Control Plane (Zero-PII Telemetry, 152-ФЗ Compliant):**
  - Каждый локальный сервер клиники раз в 5 минут шлёт компактный подписанный Ed25519 хартбит (`< 2 КБ`, **0 байт ПДн пациентов!**): версия приложения, `migrationHead`, свободное место на диске (МБ), RAM/uptime, счётчики DLQ по 8 очередям, время последнего успешного `DENTETB2` + результат автоматического **Restore Drill Verification**, статус ККТ/ФН (дней до истечения ФН!).
  - **Canary Rollout & Remote Kill-Switch:** управляющий реестр релизов (`canary` 5% → `early_access` 20% → `stable` 100% + `pinned` для корпоративных сетей). При всплеске `update-in-progress.flag` откатов на канарейках автовыпуск автоматически ставится на паузу!
  - **Production Unified Edge Relay:** вывод устаревшего `deploy/services/cloud-relay/server.js` и деплой `apps/cloud-relay` в РФ-контуре (Caddy + TLS 1.3 + динамический реестр Ed25519 публичных ключей клиник с мгновенным отзывом), с обязательным расширением `ALLOWED_RELAY_ROUTES` (`apps/cloud-relay/src/chunkProtocol.ts`) под мобильный фотомост `/api/photo-bridge/*`, White-Label PWA манифест и WebPush (`/api/portal/*/manifest.webmanifest`, `/api/portal/push/*`), публичные сметы/рассрочки/согласия (`/api/public/budget/*`, `/api/public/consents/*`, `/api/installments/*`), ЗТЛ-обмен (`/api/lab-exchange/*`) и вебхуки Telegram/MAX/VK/агрегаторов.
- **DENTE Open Platform (Public API v2 + Outbound Webhooks):**
  - **Scoped API Keys (`dnt_live_<prefix>_<secret>`):** хранится только `SHA-256` хэш ключа + гранулярные скоупы (`patients:read`, `schedule:write`, `finance:read`, `analytics:read`, строгий запрет клинических диагнозов без явного флага `emr:read` по 152-ФЗ!) + per-key rate-limit (Token Bucket).
  - **Outbound Webhook Engine:** подписка клиники на доменные события (`appointment.created/status_changed`, `patient.created`, `payment.completed/refunded`, `treatment_plan.approved`, `lead.stage_changed`), генерация событий строго из `onTenantTxCommit` / `sync_change_log`, доставка через `TaskQueueService` + `OutboundCircuitBreaker` с подписью `X-Dente-Signature: sha256=<HMAC>`, экспоненциальными ретраями (`1m, 5m, 30m, 2h, 12h`), защитой от SSRF (`isPrivateBridgeHost` блок на `127.0.0.1`/`169.254.169.254`/`10.0.0.0/8`!) и журналом доставок для отладки интеграторами.
  - **BI Read-Only Export Views:** стабильный версионированный контракт keyset-выгрузки обезличенных финансовых и операционных фактов (`/api/open/v2/bi/facts/*`) для коннекторов PowerBI / Yandex DataLens / Metabase без прямого SQL-доступа к боевой БД клиники!

#### 4. DDL-схема (`0321_v3_b5_fleet_and_open_platform.sql`, `FORCE RLS`) и API-контракты
```sql
-- 1. Fleet Registry (Control Plane / или локальный статус узла в single-tenant)
CREATE TABLE fleet_nodes (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  clinic_id UUID REFERENCES clinics(id),
  node_fingerprint TEXT NOT NULL UNIQUE,
  ed25519_public_key_pem TEXT NOT NULL,
  release_channel TEXT NOT NULL DEFAULT 'stable' CHECK (release_channel IN ('canary','early','stable','pinned')),
  pinned_version TEXT,
  app_version TEXT NOT NULL,
  migration_head TEXT NOT NULL,
  os_platform TEXT NOT NULL,
  disk_free_mb INTEGER,
  last_backup_at TIMESTAMPTZ,
  last_restore_drill_ok BOOLEAN,
  fn_expires_at DATE, -- срок фискального накопителя ККТ!
  dlq_total_count INTEGER NOT NULL DEFAULT 0,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Scoped API Keys для внешних интеграторов клиники (Битрикс24 / amoCRM / BI / 1С)
CREATE TABLE organization_api_keys (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL, -- первые 12 символов для отображения в UI
  key_hash TEXT NOT NULL UNIQUE, -- SHA-256
  scopes TEXT[] NOT NULL,
  rate_limit_rpm INTEGER NOT NULL DEFAULT 120,
  allow_clinical_diagnoses BOOLEAN NOT NULL DEFAULT false, -- по умолчанию medicalSecrecyWarden режет!
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_by_user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Исходящие Webhooks клиники
CREATE TABLE outbound_webhook_subscriptions (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  target_url TEXT NOT NULL,
  signing_secret_vault_key TEXT NOT NULL, -- KeyRing v1:<kid>:...
  event_types TEXT[] NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  disabled_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE outbound_webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  subscription_id UUID NOT NULL REFERENCES outbound_webhook_subscriptions(id) ON DELETE CASCADE,
  event_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','retrying','dead_letter')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_http_status INTEGER,
  last_error TEXT,
  next_retry_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_wh_deliveries_due ON outbound_webhook_deliveries (status, next_retry_at) WHERE status IN ('pending','retrying');
```
- **API-контракты:**
  - `POST /api/fleet/heartbeat` + `GET /api/fleet/releases/check` (Ed25519 auth, Zero-PII).
  - `GET/POST/DELETE /api/platform/api-keys` + `GET/POST/PATCH/DELETE /api/platform/webhooks` + `POST /api/platform/webhooks/:id/test` (`defineTenantMutation`/`defineStreamRoute`).
  - `GET /api/open/v2/bi/facts/{visits,payments,unit-economics}` (scoped API-key auth + keyset `(updated_at, id)` + OpenAPI 3.1 схема).

#### 5. Краевые случаи и подводные камни
- **SSRF через пользовательские Webhooks:** любая `target_url` при создании и при DNS-резолве перед `fetch` обязана отклонять приватные диапазоны (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`) и non-HTTPS в prod!
- **Утечка врачебной тайны в Битрикс24/amoCRM:** по умолчанию `outbound_webhook_deliveries` и `organization_api_keys` проходят через `stripDiagnosisPayload(..., { strict: true })` (ст. 13 323-ФЗ — CRM-маркетологам передаётся факт визита и сумма, но **никогда** диагноз МКБ-10 и зубная формула без явного информированного согласия!).

---

### Направление 6 (`V3-B6` · DDL `0322`): Native PG18 Analytics Warehouse, Predictive Cashflow & Clinic Fraud Detection Engine

#### 1. Бизнес-рычаг и корневая боль
Две самые дорогие слепые зоны собственника стоматологической клиники:
1. **Скрытое воровство и операционные утечки (до 5–12% оборота клиники!):**
   - Врач принял пациента «мимо кассы» (запись отменена как «неявка» или удалена, но **в папке визиографа в это время появился рентген-снимок**, или открывалась ЭМК/дневник, или списались карпулы анестетика!).
   - Администратор пробивает фиктивные ручные скидки `30–50%` или оформляет **возврат наличными** после ухода пациента, забирая разницу себе.
   - Сотрудник списывает дорогие импланты/костный материал на «брак/хознужды» без привязки к пациенту.
2. **Слепое финансовое и клиническое планирование:** владелец узнаёт о кассовом разрыве в день выплаты ЗП и аренды, не видит реального **Cohort LTV** (сколько приносит пациент за 3 / 6 / 12 / 24 месяца и на каком этапе комплексного плана отваливается), и не видит, какие врачи «не долечивают» планы (закрывают 1 кариес вместо санации).

#### 2. Якорь в текущем коде vs Разрыв
- **Уже есть:** `biAnalyticsEngine.ts`, `financialPnl.ts`, `managerReportsRoutes.ts`, `audit_events` (партиционированный WORM с SHA-256 hash-chain в `B7-A`!), `LedgerIntegrityReconciler` (`B3`), `visit_unit_economics` (`V3-B3`), `proactive_clinical_alerts` (`B5`).
- **Разрыв:** `biAnalyticsEngine.ts` пересчитывает тяжёлые агрегаты по сырым таблицам без инкрементальных daily-fact таблиц (риск `statement_timeout = 20s` на 5-летней клинике!), нет **Cohort LTV**, нет **30/60-дневного прогноза Cashflow**, и нет **детерминированного антифрод-движка сопоставления перекрёстных следов (Расписание ↔ ЭМК ↔ DICOM/Снимки ↔ Склад ↔ Касса ↔ Аудит)**!

#### 3. Целевая системная архитектура и инварианты (100% Pure PostgreSQL 18 — 0 ClickHouse!)
- **Incremental Daily Fact Rollup Layer (`analytics_daily_facts`):**
  - Ночной (и инкрементальный по изменению) лёгкий воркер агрегирует сырые транзакции в компактные строки `(organization_id, clinic_id, fact_date, doctor_user_id, service_category)` — 5 лет работы сети из 5 филиалов занимают **< 25 МБ** на диске и отвечают за **`< 10 мс`** на 4 ГБ ОЗУ!
- **Cohort LTV & Funnel Leakage Engine:**
  - Автоматическая когортная матрица по месяцу первого визита (`cohort_ym × month_offset 0..24`): `patients_count`, `active_patients`, `cumulative_net_revenue_kopecks`, `cumulative_net_margin_kopecks` (из `V3-B3`), `plan_conversion_rate_bps` (составлен план → начат → завершён >80%).
- **30/60-Day Cashflow & Capacity Predictor:**
  - Детерминированная модель (без галлюцинаций LLM!):
    - *Ожидаемые поступления:* подтверждённые записи на 14–30д × исторический средний чек категории + плановые транши `installment_tranches` (с поправкой на исторический % просрочки) + отправленные `dms_billing_registries` (с поправкой на средний срок оплаты страховой и % МЭЭ-дефектуры).
    - *Ожидаемые выплаты:* начисленный ФОТ врачей + `lab_settlement_acts` + `purchase_orders` + регулярные расходы (`expenses` аренда/лизинг/налоги по календарю).
    - Результат: **посуточный график прогноза остатка денег и предупреждение о кассовом разрыве за 14–30 дней!**
- **Cross-Signal Clinic Fraud & Leakage Detector (`clinic_anomaly_alerts`):**
  - Детерминированный ночной и real-time движок **7 перекрёстных правил-ловушек** (доступен **СТРОГО ролям `owner` / `director`**, скрыт от `admin`/`registrar`/`doctor` через RBAC `analytics.fraud_audit`!):
    1. **`ghost_visit_with_clinical_trace`:** запись переведена в `cancelled`/`no_show` (или удалена), но по этому пациенту в интервале `±2 ч` создан `imaging_study` (рентген RVG/ОПТГ!), изменена `tooth_state_history`, создан `visit_diary` или списаны расходники!
    2. **`completed_visit_zero_billing`:** визит закрыт в ЭМК (`signed_at IS NOT NULL`), не помечен как гарантийный/бесплатный осмотр, но через `24 ч` сумма счетов/оплат = `0 ₽`.
    3. **`cash_refund_spike`:** у конкретного сотрудника доля наличных возвратов или ручных скидок `> 2.5σ` выше медианы клиники за 90 дней (или возврат оформлен `> 30 мин` после закрытия приёма при отсутствии пациента).
    4. **`unattributed_implant_writeoff`:** списание дорогостоящей позиции (`unit_cost_kopecks >= 300 000`, импланты/мембраны/кость) без связанного `visit_id`/`patient_id`.
    5. **`off_hours_financial_mutation`:** финансовые/кассовые корректировки, сторно или массовое удаление записей вне рабочего графика клиники (с учётом `clinics.timezone`).
    6. **`ledger_drift_detected`:** любое ненулевое расхождение `LedgerIntegrityReconciler` (`>= 1 коп.`).
    7. **`price_override_abuse`:** ручное занижение цены услуги в счёте ниже прайса на `> 20%` без кода акции/скидки.
  - Каждому алерту присваивается `evidence_json` со ссылками на конкретные ID (запись, снимок, лог аудита) и статус разбора (`open → acknowledged_benign | confirmed_incident | resolved`) с обязательным комментарием руководителя — **ноль автоматических обвинений или блокировок работы врачей!**

#### 4. DDL-схема (`0322_v3_b6_analytics_warehouse_and_fraud_engine.sql`, `FORCE RLS`) и API-контракты
```sql
CREATE TABLE analytics_daily_facts (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  fact_date DATE NOT NULL,
  doctor_user_id UUID REFERENCES users(id),
  visits_completed INTEGER NOT NULL DEFAULT 0,
  visits_no_show INTEGER NOT NULL DEFAULT 0,
  new_patients INTEGER NOT NULL DEFAULT 0,
  chair_booked_minutes INTEGER NOT NULL DEFAULT 0,
  chair_available_minutes INTEGER NOT NULL DEFAULT 0,
  gross_revenue_kopecks BIGINT NOT NULL DEFAULT 0,
  refunds_kopecks BIGINT NOT NULL DEFAULT 0,
  net_contribution_kopecks BIGINT NOT NULL DEFAULT 0,
  recomputed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, clinic_id, fact_date, doctor_user_id)
);

CREATE TABLE clinic_anomaly_alerts (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  rule_code TEXT NOT NULL CHECK (rule_code IN (
    'ghost_visit_with_clinical_trace','completed_visit_zero_billing','cash_refund_spike',
    'unattributed_implant_writeoff','off_hours_financial_mutation','ledger_drift_detected','price_override_abuse'
  )),
  severity TEXT NOT NULL CHECK (severity IN ('medium','high','critical')),
  estimated_exposure_kopecks BIGINT NOT NULL DEFAULT 0,
  subject_user_id UUID REFERENCES users(id),
  subject_patient_id UUID REFERENCES patients(id),
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  evidence_json JSONB NOT NULL,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged_benign','confirmed_incident','resolved')),
  resolution_note TEXT,
  resolved_by_user_id UUID REFERENCES users(id),
  resolved_at TIMESTAMPTZ,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, dedupe_key)
);
CREATE INDEX idx_anomaly_alerts_org_status ON clinic_anomaly_alerts (organization_id, status, detected_at DESC);
```
- **API-контракты:**
  - `GET /api/analytics/cohorts/ltv?fromYm=&toYm=&clinicId=` (`defineTenantQuery`, `analytics.pnl`).
  - `GET /api/analytics/cashflow/forecast?horizonDays=30|60&clinicId=` (`defineTenantQuery`, `analytics.pnl`).
  - `GET /api/analytics/fraud-audit/alerts` / `PATCH .../:id/resolve` (`defineTenantQuery`/`defineTenantMutation`, строгое право `analytics.fraud_audit` = только `owner`/`director`!).

#### 5. Краевые случаи и подводные камни
- **Изоляция учебной песочницы:** все 3 движка (`analytics_daily_facts`, `cashflow/forecast`, `clinic_anomaly_alerts`) обязаны применять `trainingSandboxIsolation.ts` (`is_training_sandbox = false`), иначе тренировочный пациент вызовет ложный антифрод-алерт!
- **Этика и конфиденциальность:** `clinic_anomaly_alerts` никогда не должны утекать в общий `audit_events` для администраторов или в уведомления Telegram-ботов персонала — только в защищённый канал владельца (`owner` cockpit).

---

## Раздел 6. Единый Action Plan для Агентов-Исполнителей (Эшелон Дожима `V2.9` + Волны `V3-B1 → V3-B6`)

### 6.1. Порядок исполнения, зависимости и реестр DDL-слотов (`0316 → 0322`)

| Очередь | Волна | DDL-слот (строго последовательно!) | Зависимости | Цель, границы файлов и жёсткие машинные DoD-гейты |
|---:|---|---|---|---|
| **0 (Сначала!)** | **V2.9-A: Worktree Unload & Legacy Purge (`✅ V1 + M5 + V29B в main`, остался legacy cleanup)** | `—` | Закрыть хвосты worktree | 1) Закоммичены `Horizon-V1` (`6547c804fd`), `V2.9-B` (`6b1ce82745`), `M5` Core (`42`f); в очереди `S4-A`, `F10-A/B`, `F3`, `F11-B`, `F1-D`.<br>2) **2FP `git rm` 35 legacy-файлов (`14 441L`):** `routes/smartImports.ts`, `services/imports/smartImports*.ts`, `expressImportRoutes.ts`, `SettingsImportsTab.tsx`, старые парсеры + перевод `bundle*.ts` (`withTenantCtx → withTenantReadCtx/WriteCtx`).<br>3) `sax` уже в `apps/api/package.json` (`V2.9-B`), после `F10B` прогнать `npm run openapi:generate` + `--check` в `check:ready`.<br>**DoD:** `git status` чист, `openapi:generate -- --check` = `EXIT 0`, `check:doors/backend-rot/ratchet` = `0` регрессий. |
| **1 (P0/P1)** | **V2.9-B (`✅ DONE`, `04.12.2026`, `Horizon-V29B`, `40` файлов): Baseline Cleanup, `public_route_index`, `57014→504`, Keyset, Partition Daemon & API DB Drivers** | **`0316_v29_cleanup_phantom_tables_and_public_route_index.sql`** | Закрыто на `main` | 1) Дроп 30 лишних таблиц + 11 enum + `appointments.source`, регистрация `appointment_action_codes` + `patient_duplicate_decisions`, `FORCE RLS` на 15 legacy-таблицах (`8az`), двусторонний `check:migration-drift = 0` (`216` Drizzle табл., `0` extra).<br>2) `public_route_index` (`security/publicRouteIndex.ts`, `withSuperuserBypass 35 → 14`, `0` inResolver).<br>3) `PG 57014 → HTTP 504`, `4 → 0` `.offset(`, `auditPartitionLifecycle` (`2028q1..q3`), `loadServerEnv` DI (`test-env-sniff 2→0` в API).<br>4) Установлены **`sax`, `@types/sax`, `tedious`, `node-firebird`, `mysql2`** в `apps/api/package.json` (`electron` CJS 6/6 PASS). |
| **1B (P1)** | **V2.9-D (`✅ DONE`, `04.12.2026`, `Horizon-V29D`, `20` файлов): Portable PG18 (`pg_dump.exe`) & Binary Migration Extractors (`.7z`/`.rar`/`.mdb`/`.docx`/`.pdf`)** | `—` | Закрыто в `main` | Единый SSOT `resolvePg18BinPaths` + `--require-portable-pg18` (`pg_dump.exe`/`pg_restore.exe`, dev `@embedded-postgres` помечен fallback), `electron/package.json` prod драйверы (`pg`/`tedious`/`node-firebird`/`mysql2`/`sax`), `D-08` экстракторы `7zip-bin`/`node-unrar-js`/`mdb-reader`/`mammoth`/`unpdf` (`29/29` Electron + `55/55` migration tests PASS). |
| **2 (P1)** | **V2.9-C (`✅ Batch-1 1cacea2afd`, `✅ Batch-2 DONE`): B2 Deep Normalization & Monolith Split** | `—` | Закрыто в `main` | **Batch-1 (`1cacea2afd`, `67` файлов):** `71→10` `defineStreamRoute`, `afterRead(fn)` + фикс `TS2314`, `292/292 PASS`. **Batch-2 (`Horizon-V29C2`, `52` файла):** `Query=282→301, Mutation=308→347, Stream=628→603`, разбит `lanNetwork.ts` (`1350L→29L + 3 модуля`) и `streamingSnapshotRestorer.ts` (`1261L→9L + 3 модуля`), `viewer-session` без `INSERT` в `READ ONLY` TX, `313/313` тестов PASS, `audit:dice 200/200`, `api tsc = 0`. *(Остаток `withTenantCtx` в `migration/bundle*.ts` / `communications/**` / `copilotActionManager` + снос 35 legacy `smartImports*` вынесен в `V2.9-E / M5-Cleanup`.)* |
| **3 (v3 Tier 1)** | **`V3-B1` (`✅ DONE`, `04.12.2026`, `Horizon-V3B1`, `29` файлов): Multi-Branch Network & Franchise HQ** | **`0317_v3_b1_multi_branch_hq_and_clearing.sql`** | Закрыто в `main` | Филиальные оверрайды (`COALESCE`), межфилиальный клиринг (54-ФЗ щит ИНН), 2-фазные FEFO-перемещения, единый колл-центр `network_callcenter`, P&L сети + `hasMultiBranchNetwork` (`8n`). **DoD:** `7/7` PG18 6G PASS, `0` drift, `drizzle_for_update 3→0`. |
| **4 (v3 Tier 1)** | **`V3-B2` (`✅ DONE`, `04.12.2026`, `Horizon-V3B2`, `21` файл): Digital Dental Lab Exchange & CAD/CAM** | **`0318_v3_b2_dental_lab_b2b_exchange.sql`** | Закрыто в `main` | Партнёры ЗТЛ, `lab_partner_access_tokens` в `public_route_index`, ревизии (`remake_warranty`/`fault_party='lab'` ⇒ `delta=0`), потоковый `64 KiB` STL стрим `<15 МБ`, 152-ФЗ обезличивание, `lab_settlement_acts` + 24ч SLA. **DoD:** `5/5` PG18 PASS, `213` табл. `backupSchemaParity`, `check:backend-rot = 0`. |
| **5 (v3 Tier 1)** | **`V3-B3` (`🔒 IN PROGRESS` `Horizon-V3B3`): Unit Margin, Smart Supply & ЭДО/УПД** | **`0319_v3_b3_unit_margin_supply_and_edo.sql`** | После `V3-B2` (`0318` в `main`) | `visit_unit_economics` (Event-Driven Materializer через `TaskQueueService`), **1-сек контур сканирования имплантата** (`DataMatrix/UDI → ЭМК + Wheeler + списание FEFO/МДЛП + маржа визита + Паспорт имплантата в PWA`), поставщики + `supplier_sku_mappings` (`pack_multiplier`), автопрогноз ROP + `purchase_orders`, потоковый SAX-импорт ФНС УПД XML + Zero-PII LLM-матчер. **DoD:** тест схождения маржи визита до копейки с учётом эквайринга/СНО/BOM/ЗТЛ/ЗП, тест реального XML УПД 5.03. |
| **6 (v3 Tier 2)** | **`V3-B4`: Aggregator Hub, DMS & Corporate B2B** | **`0320_v3_b4_aggregators_and_dms_clearinghouse.sql`** | После `V3-B1` (единый колл-центр/слоты) | Шина `BookingChannelAdapter` (ПроДокторов/Сбер/НаПоправку/Яндекс/2ГИС), дельта-публикация слотов по `sync_change_log`, 2-фазный lock без овербукинга, парсер ГП ДМС + `dms_coverage_rules` + мягкая подсказка у кресла, **прямые B2B-договоры предприятий (`corporate_service_contracts`)**. **DoD:** конкурентный стресс-тест 10 параллельных вебхуков на 1 слот → ровно 1 `201`, 9 `409`; тест сооплаты по корпоративному лимиту; 0 `disabled` CTA у кресла. |
| **7 (v3 Tier 2)** | **`V3-B5`: Hybrid Fleet Control & Open Platform** | **`0321_v3_b5_fleet_and_open_platform.sql`** | После `0316` (параллельно `V3-B4`) | Fleet Control Plane (Zero-PII хартбиты, канареечные релизы, контроль ФН/диска/restore-drill), деплой `apps/cloud-relay` в `deploy/` + расширение `ALLOWED_RELAY_ROUTES` + снос старого `deploy/services/cloud-relay/server.js`, `organization_api_keys`, `outbound_webhook_*` с HMAC + SSRF-щитом + `medicalSecrecyWarden`. **DoD:** тест SSRF-блокировки `169.254.169.254`/`127.0.0.1`, тест 323-ФЗ вырезания диагнозов из вебхуков, canary pause, тест туннеля `/api/photo-bridge` через `DCR1`. |
| **8 (v3 Tier 3)** | **`V3-B6`: PG18 Warehouse, Cashflow & Fraud Engine** | **`0322_v3_b6_analytics_warehouse_and_fraud_engine.sql`** | После `V3-B1`, `V3-B3`, `V3-B4` | `analytics_daily_facts`, Cohort LTV (выручка + чистая маржа), 30/60д прогноз Cashflow, 7-правильный `clinic_anomaly_alerts` (строго право `analytics.fraud_audit` для `owner`/`director`, 0 утечек в общий чат/песочницу). **DoD:** `< 20 мс` на 5-летнем синтетическом объёме, 7/7 перекрёстных антифрод-сценариев на живом PG18, `is_training_sandbox = false`. |

---

### 6.2. Чеклист Анти-Ошибок для Будущих Агентов-Исполнителей (`V2.9` и `V3-B1 → V3-B6`)

Любой воркер, заходящий на задачи дожима `V2.9` или волны `Horizon v3`, обязан соблюдать 10 железных инвариантов (нарушение любого = автоматический отказ приёмки L1):

1. **Никаких фантомных зависимостей и «драйверов только в моках»:** любая библиотека, вызываемая через `import` или `createRequire` (как `sax`, `tedious`, `node-firebird`, `mysql2`), ОБЯЗАНА быть явно объявлена в `dependencies` соответствующего `package.json` (`apps/api` и/или `electron`) и проверена без подмены `driverLoader` (хотя бы на `require.resolve` / staging dry-run).
2. **Двусторонний DDL-паритет и `FORCE RLS` без исключений:** каждая новая таблица `0316..0322` обязана иметь одновременно Drizzle-описание в `apps/api/src/db/schema/`, `ENABLE + FORCE ROW LEVEL SECURITY` с `tenant_isolation`, `backupSchemaParity` покрытие и ноль внесхемных «черновых» таблиц.
3. **Запрет нового кода на `withTenantCtx` и безыдейный `defineStreamRoute`:** все новые чтения — строго `defineTenantQuery` / `withTenantReadCtx` (`BEGIN READ ONLY`), все новые JSON-мутации без внешнего I/O — строго `defineTenantMutation` / `withTenantWriteCtx` (Single-TX Atomic Idempotency + `.strict()` Zod), `defineStreamRoute` — **только** для реальных стримов/файлов/внешних HTTP/LLM вызовов.
4. **Чистый PG18 + 4 ГБ ОЗУ / 5400 RPM HDD (Zero Infra Bloat):** категорически запрещено тянуть Redis, Kafka, ClickHouse, RabbitMQ или тяжёлые синхронные буферы в базовую поставку клиники — вся аналитика, кэши (`BoundedTtlMap`), очереди (`TaskQueueService` `SKIP LOCKED`) и pub/sub (`LISTEN/NOTIFY`) работают на нативном PostgreSQL 18.
5. **Деньги строго в `BIGINT` копейках и базисных пунктах (`bps`):** никаких float рублей (`*_rub`), процентов в `float` (ставки роялти/маржи/комиссий хранить в целых `bps`: `2540` = `25.40%`), и обязательный `assertAccountingPeriodOpen` + append-only сторно для всех финансовых/клиринговых/лабораторных проводок.
6. **54-ФЗ и 152-ФЗ на уровне БД-инвариантов, а не договорённостей:** запрет межфилиального переноса авансов между разными ИНН (`CHECK`), обезличивание ФИО в ЗТЛ-портале по умолчанию, `medicalSecrecyWarden` на всех исходящих вебхуках и API-ключах, 0 ПДн в Fleet-телеметрии и LLM-матчере накладных УПД.
7. **Соло-суверенитет (`8n`) и автономия врача (`8e`):** ни одна фича `V3-B1..V3-B6` не имеет права добавлять обязательные шаги, блокировать (`disabled`) Primary CTA у кресла или показывать сетевой/франшизный/антифрод шум в режиме `solo_doctor`.
8. **Синхронизация OpenAPI 3.1 SDK на КАЖДОЙ API-волне:** после добавления/изменения любого маршрута обязательно запускать `npm run openapi:generate` и проверять `npm run openapi:generate -- --check` = `EXIT 0` (вместе с `check:route-factories`, `check:backend-rot`, `check:doors`, `check:migration-drift`, `check:ratchet`, `audit:dice --strict`).
9. **Контроль размера файлов (`200–500L`, потолок `<= 800L`):** не раздувать существующие 1 000-строчные файлы (`lanNetwork`, `commerceMl`, `reconcile`, `migrationBundleRoutes`) новыми фичами — сначала выделять чистый доменный модуль, затем наращивать функционал.
10. **Честный 6Г-тест и реальный PG18:** ноль `test-phantom-no-sut`, `test-source-grep`, `test-weak-only`, `.skip`, `vi.mock` тестируемого модуля и `test-env-sniff` — каждая волна `V3` сдаётся с живыми интеграционными тестами против PG18 (конкурентность, `FORCE RLS`, изоляция песочницы `is_training_sandbox`, граничные кейсы `409`/`422`/`504`).

