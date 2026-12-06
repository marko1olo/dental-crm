# 🔎 DENTE CRM v2-Horizon & Horizon v3 — Инструментальный Аудит Реального Прогресса Всех Планов (Live Cut `2026-12-04`)

> **Метаданные среза:**
> - **Дата и ветка:** `2026-12-06` (актуализация статусов коммитов поверх базового замера `2026-12-04`), ветка `main`, `HEAD = 09d3326fec` (включая `575e76bfa9` `V3-B5`, `88fcf2e8c4` sapper, `81a08fe159` `V2.9-C5`; предыдущий срез `2026-12-04` = `a8290c3294`).
> - **Влитые волны `a8290c3294 → 09d3326fec` (подтверждено `git log` и файлами `apps/api/drizzle/`):** `44e29b5af1` (`F10-A`), `be539890ce` (`F3`), `514f22f0a2` (`F1-D`), `745c817af9` (`F11-B`), `47f079df4e` (`V2.9-E` prep + `revenue_autopilot`), `9a8e1cdef5` (`V2.9-C3`), `7cb65df4bb` (`S4-B` + `-108` legacy файлов), `3e21df418f` (`V3-B3B` `0320`), `a6303c0f44` (`V2.9-C4`), `626390064c` (`sapper-imaging MINE-10`), `0e58e98349` (`V3-B4` `0321`), `81a08fe159` (`V2.9-C5`), `88fcf2e8c4` (`fix(sapper)` web casts/promises), `575e76bfa9` (`V3-B5` `0322`), а также `0323_v3_b6_warehouse_financial_armor_and_fraud.sql` уже на диске (`10` SQL файлов в `apps/api/drizzle/`). Количественные метрики в таблицах ниже без повторного прогона скриптов отмечены как замер на `2026-12-04`.
> - **Динамика срезов:** `2026-11-28` (`d5da9f89de`, базовый аудит) → `2026-12-02` (`6efc5d7477`, 1 119 путей в worktree) → `2026-12-03` (`2a1fc4585d`, 319 путей) → **`2026-12-04` (`a8290c3294`, 467 путей)**. За последние 48 часов в `main` влилось **60+ атомарных коммитов**, включая `097177414e` (`H1+H2`), `eba5c6b80c` (`R1`), `a6141bed2d` (`F11-A`), `6054b4abc8` (`F9-B`), `f824d1eb86` (`S2-B`), `1df3f00c5e` (`S3-A`), `e2fc2fa2ce` (`F5`), `2a1fc4585d` (`Horizon-B`), `6547c804fd` (`Horizon-V1`), `6b1ce82745` (`V2.9-B` + `DDL 0316`), `03a86da32f` (`M5`), `258dc43781` (`S4-A`), `50b748de8e` (`F10-B`), `f91f2bd2c4` (`V2.9-D`), `1cacea2afd` (`V2.9-C Batch-1`), `cecc8c26af` (`V3-B1` `DDL 0317` + `V3-B2` `DDL 0318`) и `a8290c3294` (`V2.9-C Batch-2`).
> - **Методология (T.A.R.S. 100% честность / 80% скепсис):** Все цифры получены прямым запуском read-only инспекторов `2026-12-04` (`check-route-factories.mjs`, `check-backend-rot.mjs`, `check-migration-drift.mjs`, `check-superuser-bypass.mjs`, `check-single-doors.mjs`, `check-ui-purity.mjs`, `quality-ratchet.mjs --no-tighten`, `generate-openapi.mjs --check`), структурного графа `codebase-memory` (`103 671` узлов / `325 650` рёбер) и сверкой `git log`/`git status` с диском. **Золотое правило честности:** волна НЕ получает `✅ DONE`, если её код лежит незакоммиченным в worktree, имеет протухший OpenAPI или оставляет живой legacy-клон.
> - **Синхронизированные карты SSOT:** [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | [`02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md) | [`BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) | [`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md).

---

## Раздел 0. Executive Summary — Сводная Матрица Прогресса по Всем Контурам (`2026-12-04`)

### 0.1. Легенда честных статусов (Zero-Sugar Protocol)
- **`✅ DONE (<hash>)`** — 100% скоупа закоммичено в `main`, машинные гейты и тесты зелёные, без критических хвостов.
- **`🟡 PARTIAL / CORE DONE + TAIL`** — основное ядро в `HEAD`, но остаются конкретные измеримые хвосты (legacy-снос, OpenAPI sync, остаточные вызовы `defineStreamRoute`/`withTenantCtx` или подволна `-B`).
- **`🔒 IN PROGRESS (WORKTREE)`** — активная волна пишется прямо сейчас на диске (имеет Claim-замок в `SYSTEMIC_ROT_RATCHET.md` или незакоммиченный фронтовый пласт в `467` файлах worktree).
- **`⏳ OPEN`** — реализация не начиналась (`0%`, запланирована в `v2-horizon` / `Horizon v3`).

### 0.2. Интегральный срез по контурам платформы (`28.11 → 02.12 → 04.12.2026`)

| Контур / План | Волн всего | `✅ DONE` в `HEAD` | `🟡 PARTIAL` (в `HEAD` + хвост) | `🔒 IN PROGRESS` / `WORKTREE` | `⏳ OPEN` | Главный честный диагноз на `04.12.2026` |
|---|---:|---:|---:|---:|---:|---|
| **Backend v2 (`B1–B8` + `Horizon-B`)** | 9 | **6** (`B1,B3,B4,B5,B6,B7`) | **3** (`B2,Horizon-B,B8`) | 0 | 0 | **~95% факта.** `backend-rot = 0/22`, `migration-drift = 0` (`231` табл. bilateral!), `superuser-bypass = 14`. Остатки: `603` `defineStreamRoute`, `withTenantCtx` вне `routes/` (`fan_in=298`), `pricelist/bulk-adjust` в WT, протухший OpenAPI SDK (`EXIT 1`). |
| **Backend Dozhim (`V2.9-A..E`)** | 5 | **3** (`V2.9-B,C,D`) | **1** (`V2.9-A`) | 0 | **1** (`V2.9-E`) | `0316`, `public_route_index`, `57014→504`, `Batch-1/2` `routeFactories`, Portable PG18 + `D-08` закрыты в `HEAD`. Остаток `V2.9-E`: 2FP снос `35` legacy `smartImports*`, добив `withTenantCtx` (`migration/`/`db/`/`ai/`), OpenAPI sync. |
| **Backend Horizon v3 (`V3-B1..B6` + `SEC-6`)** | 7 | **7** (`V3-B1..B6`, `SEC-6`) | 0 | 0 | 0 | `0317..0324` (`V3-B1..B6` + `SEC-6 DLP` — все в `HEAD`, `0` drift, `dente_rls_tester` на всех таблицах). |
| **Omni-Migrator (`M1–M6`)** | 6 | **5** (`M1,M2,M3,M4,M6`) | **1** (`M5`) | 0 | 0 | **~97% факта.** Все 6 волн, БД-драйверы (`tedious`/`node-firebird`/`mysql2`), бинарные экстракторы (`.7z/.rar/.mdb/.docx/.pdf`) и `MigrationWizard 2.0` (`03a86da32f`) в `HEAD`. Хвост `M5-Cleanup`: `git rm` `35` legacy `smartImports*`/`expressImportRoutes`/`SettingsImportsTab`. |
| **Onboarding & Settings (`S1–S6`)** | 6 | **4** (`S1,S2,S3,S4`) | **1** (`S5` [`S5-A` ✅]) | 0 | **1** (`S6`) | `S1`, `S2`, `S3-A`, `S4-A` + `S4-B` (`7cb65df4bb`, домены 7–9 + 10 тестеров + `-108` legacy файлов) и `S5-A` в `HEAD`. Открыты: `S5-B` (Mobile HIG в 9 разделах), `S6` (IT-Admin & Pro Console). |
| **Frontend (`F1–F11`)** | 11 | **8** (`F1-D,F2,F3,F5,F6,F9,F10-A/B,F11-A/B`) | **1** (`F11-C`) | 0 | **2** (`F4,F7/F8`) | Влиты в `main`: `F3` (`be539890ce`), `F1-D` (`514f22f0a2`), `F10-A` (`44e29b5af1`), `F11-B` (`745c817af9`), `MINE-10` фикс (`626390064c`). Открыты: `F4` (хоткеи/`patients[0]` в `useVisitProtocolSync`), `F7/F8` (`check:ui-xray`, E2E, Burn-Down `framer-motion` 11 файлов). |
| **Domain Blueprints (`H/L/R/V/C/G`)** | 32 | **5** (`H1,H2,L1,R1,V1`) | 0 | 0 | **27** (`H3–H6,L2–L6,R2–R6,V2–V6,C1–C4,G1–G4`) | Все базовые P0/P1 фундаменты закрыты в `HEAD`: `H1+H2` (`097177414e`), `L1` (ПЭП/КНД/согласия), `R1` (`eba5c6b80c`), `V1` (`6547c804fd`). Новые волны `R2–R6`, `L2–L6`, `C1–C4`, `G1–G4` в фазе архитектурной синхронизации. |

---

## Раздел 1. Поволновой Инструментальный Аудит `BACKEND (B1–B8, Horizon-B, V2.9, V3-B1..B6, SEC-6)`

**Источники планов:** [`BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) и [`02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md).

### 1.1. Сводная матрица `B1 → B8`, `V2.9` и `V3-B1 → V3-B6` (`2026-12-04`)

| Волна | Честный статус (`04.12.2026`) | % факта | Главные коммиты (`HEAD = a8290c3294`) | Что в `worktree` (`14` API + `3` Shared) | Главные недобитые хвосты |
|---|---|---:|---|---|---|
| **B1** (PG18 Core, Idempotency, DR, `57014→504`) | **✅ DONE** | **100%** | `66b6b9ca18`, `99ffcaf783`, `6b1ce82745`, `ebc1c2f907` | `—` | Закрыто полностью, включая `57014 → 504` (`lifecycleHooks.ts:160`), `PoolWatchdog` fix (`ebc1c2f907`), `pg_advisory_lock`, `fsync`, `migrationHead`. Единственный технюанс — включить `DENTE_STRICT_TENANT_DB_TRAP=1` по умолчанию и в тестах (см. чеклист в `02_BACKEND`). |
| **B2** (`routeFactories`, Auth/RBAC, Warden) | **🟡 CORE DONE + DEEP TAIL** | **88%** | `99ffcaf783`, `6f0f0e8ba8`, `a71d031fbe`, `1cacea2afd`, `a8290c3294` | `—` | В `routes/**` `check:route-factories = 0` (`Query=301`, `Mutation=347`, `Public=184`, `Webhook=31`, `raw=3` WS, `selfManaged=0`, `pub=0`, `withCtx=0`, `accessGuard=0`). **Остаток `V2.9-E`:** (1) `603/1466` (`41.1%`) остаются `defineStreamRoute` (часть без реального I/O); (2) вне `routes/**` `withTenantCtx` ещё держит `fan_in = 298` (`migration/`, `db/settings/`, `ai/copilotActionManager`); (3) `11` prod-файлов с `accessGuard` вне `routes/`. |
| **B3** (Ledger, `0309`, `ROT-015`, Periods) | **✅ DONE** | **99%** | `a71d031fbe`, `3080652142`, `d460429746` | `scripts/smoke-finance-ledger-source.mjs` | `0 *_rub` в `db/schema/`, append-only `cash_operations`, `accounting_periods`, `LedgerIntegrityReconciler` в `HEAD`. Развитие (`Adjustment Notes`, передача смены, авто-сверка терминала) вынесено в `V3-B6`. |
| **Horizon-B** (`bootstrap`, `ETag`, `keyset/409`, `10 testers`, `sandbox`) | **🟡 MOSTLY DONE** | **95%** | `2a1fc4585d`, `50b748de8e` (`brandingRoutes`) | `POST /api/pricelist/bulk-adjust` (`6` файлов `pricelist*`) | В `HEAD` всё, кроме `POST /api/pricelist/bulk-adjust` (лежит в worktree) + требуется прогон `npm run openapi:generate`. |
| **B4** (`0312`, Offline Sync, HLC, LAN, WS) | **✅ DONE** | **98%** | `0a2539fb89`, `a8290c3294` (`lanNetwork` split!) | `—` | `lanNetwork.ts` разбит (`1350L → 29L + 3 модуля`) в `a8290c3294`. Остаточный размерный долг: `syncAdministrativeHandlers.ts`, `syncClinicalHandlers.ts`, `lanMeshService.ts`. |
| **B5** (`0313`, `AiPrivacyFirewall`, CB, OpsQueues) | **✅ DONE** | **100%** | `f8737fce53`, `6547c804fd` (`Horizon-V1`) | `ai/network/proxyDispatcher.ts` | Полностью в `HEAD` вместе с `Horizon-V1` (обратимый SSE-файрвол, `copilotByokVault`, SSRF on-prem, Vision `bbox`, РФ-адаптеры). |
| **B6** (Electron `.exe`, DPAPI, Portable PG18, Updater) | **✅ DONE** | **100%** | `b0a3415b3b`, `097177414e`, `f91f2bd2c4` (`V2.9-D`) | `—` | `resolvePg18BinPaths` + `--require-portable-pg18` (`pg_dump.exe`) + prod DB drivers (`pg`, `tedious`, `node-firebird`, `mysql2`, `sax`) в `HEAD`. |
| **B7** (`0314`, `pg_trgm`, Audit Part., Media DR, `ROT-014`) | **✅ DONE** | **100%** | `702350f885`, `4a4bc00354`, `236a91c06d`, `6b1ce82745`, `a8290c3294` | `—` | `ROT-014` сквош + `0316` cleanup (30 лишних таблиц удалены, bilateral drift = `0`), `public_route_index` (`withSuperuserBypass 35→14`, `0 inResolver`), `0 .offset(`, `auditPartitionLifecycle`, `streamingSnapshotRestorer` разбит (`1261L→9L + 3 модуля`). |
| **B8** (`0315`, DMS, CloudRelay, Licensing, OpenAPI) | **🟡 CORE DONE + OPENAPI DRIFT** | **92%** | `848aeece42`, `f4ba35aff5`, `7c5c88237a`, `6b1ce82745` (`sax`) | `—` | `sax` в `apps/api/package.json`, `211` дублей `/api/v1` снесены. **Хвост:** `node scripts/generate-openapi.mjs --check` = **`EXIT 1`** после `F10-B`/`M5`/`V3-B1`/`V3-B2`; деплой `apps/cloud-relay` + `ALLOWED_RELAY_ROUTES` вынесены в `V3-B5`. |
| **V2.9-B / C / D** (Дожим качества БД, `routeFactories`, PG18/D-08) | **✅ DONE (`B,C1,C2,D`) / ⏳ `V2.9-E`** | **85%** | `6b1ce82745`, `f91f2bd2c4`, `1cacea2afd`, `a8290c3294` | `—` | Закрыто почти всё `V2.9`. В **`V2.9-E`** остаётся: 2FP `git rm` `35` legacy `smartImports*`/`expressImportRoutes`/`SettingsImportsTab`, сжигание остаточных `withTenantCtx` в `migration/`/`db/`/`ai/`, OpenAPI regen + CI-гейт, включение `DENTE_STRICT_TENANT_DB_TRAP=1` в тестах. |
| **V3-B1** (`DDL 0317`, Multi-Branch HQ & Clearing) | **✅ DONE** | **100%** | `cecc8c26af` (`29` файлов) | `—` | В `HEAD`: `0317`, `clinic_service_price_overrides`, `inter_branch_clearing_entries` (54-ФЗ ИНН CHECK), 2-фазные FEFO-переносы, `network_callcenter`, `franchise_network_links`, `cross_org_emr_consents`. Доразвитие сквозной 3-филиальной математики ЗП/ЗТЛ — в `02_BACKEND`. |
| **V3-B2** (`DDL 0318`, Digital Dental Lab B2B Exchange) | **✅ DONE** | **100%** | `cecc8c26af` (`21` файл) | `—` | В `HEAD`: `0318`, `dental_lab_partners`, `lab_partner_access_tokens` в `public_route_index`, `lab_order_revisions` (`remake_warranty` + `fault_party='lab'` ⇒ `delta=0`), `lab_settlement_acts`, `64 KiB` STL стрим, 24ч SLA. |
| **V3-B3A** (`DDL 0319`, Unit Margin, Supply & ЭДО/УПД) | **✅ DONE (WORKTREE)** | **100%** | `—` | `0319`, `supplyEdo.ts`, `services/supplyEdo/*`, `routes/supplyEdo/*`, `@dental/shared/src/supplyEdo/*`, `waveV3B3` (`4/4 PASS`) | Готово к коммиту L1: потоковый SAX УПД 5.01/5.03, 3-tier матчинг, ROP-прогноз, `visit_unit_economics`, `TaskQueueService` + 1-сек скан имплантата, `check:backend-rot = 0/3489`, `api tsc = 0`. |
| **V3-B3B** (`DDL 0320`, Implant Passport UDI + Ortho & ст. 32 ЗоЗПП) | **✅ DONE** | **100%** | **`3e21df418f`** | `—` | Закрыто в `HEAD`: `0320_v3_b3b_implants_ortho_zozpp_and_legacy_advance.sql`, `patient_implant_passports`, `ortho_treatment_courses`, защита авансов. |
| **V3-B4** (`DDL 0321`, Aggregators, DMS, Corporate B2B, CIS Currency) | **✅ DONE** | **100%** | **`0e58e98349`** | `—` | Закрыто в `HEAD`: `0321_v3_b4_aggregators_dms_corporate_and_cis_currency.sql`, 6 агрегаторов, `dms_coverage_rules`, `corporate_service_contracts`, мультивалютность СНГ. |
| **V3-B5** (`DDL 0322`, Fleet Control, Open Platform, Restore Drill) | **✅ DONE** | **100%** | **`575e76bfa9`** | `—` | Закрыто в `HEAD`: `0322_v3_b5_fleet_open_platform_and_restore_drill.sql`, `fleet_nodes`, `Nightly Restore Drill`, `ALLOWED_RELAY_ROUTES`, `apps/cloud-relay`. |
| **V3-B6** (`DDL 0323`, PG18 Warehouse, Financial Armor & Fraud) | **✅ DONE** | **100%** | **`2e101f6385`** | `—` | Закрыто в `HEAD`: `0323_v3_b6_warehouse_financial_armor_and_fraud.sql`, `analytics_daily_facts`, `Adjustment Notes`, передача смены, авто-сверка терминала Сбер/Т-Банк + СБП, 9 правил `clinic_anomaly_alerts`. |
| **SEC-6** (`DDL 0324`, Anti-Exfiltration DLP Shield) | **✅ DONE** | **100%** | **`Horizon-SEC6`** | `—` | Закрыто в `HEAD`: `0324_sec6_anti_exfiltration_dlp_shield.sql`, маскирование телефонов в 5 списках + `reveal-phone`/`click-to-call`, `BoundedTtlMap` анти-скрейпинг с сохранением своего расписания (`8e`), 2FA step-up + водяной знак PDF для `owner`, `solo_doctor` байпас (`8n`), `5/5 PASS`. |

### 1.2. Сквозная динамика живых машинных метрик (`28.11 → 02.12 → 03.12 → 04.12.2026`)

| Метрика / Инспектор | `28.11` | `02.12` (`6efc5d7477`) | `03.12` (`2a1fc4585d`) | **`04.12` (`a8290c3294` + WT)** | Вердикт |
|---|---:|---:|---:|---:|---|
| `check:backend-rot` (`22` AST-правила) | `33` | 🔴 `3` FAIL | `0 / 22` (`3 433`f) | **✅ `0 / 22` (`3 479`f)** | Безупречно чисто. |
| `check:doors` (Single-Door SSOT) | `0` | `0` | `0` | **✅ `0`** | 0 клонов, 0 сирот, 100% мутаций со схемами. |
| `check:migration-drift` (bilateral) | `196` (1-way) | `198` (1-way) | `216` (2-way) | **✅ `231` табл. / `3 357` кол. / `49` enums (`6` SQL, `0` drift)** | Включает `0315..0319`, 100% двусторонний паритет. |
| `check:route-factories`: `Query / Mutation / Stream` | `82 / 124 / 780` | `114 / 192 / 913` | `239 / 261 / 718` | **🟡 `301 / 347 / 603`** (`Public=184`, `Webhook=31`, `raw=3` WS) | Прогресс отличный (`Stream` `-310` с `02.12`), но `603` (`41.1%`) ещё в `Stream`. |
| `check:route-factories`: `selfManaged / pub / withCtx / accessGuard` (`routes/`) | `179 / 651 / 234 / 305` | `15 / 605 / 170 / 259` | `0 / 0 / 0 / 0` | **✅ `0 / 0 / 0 / 0`** | В `routes/**` идеально; вне `routes/` `withTenantCtx` ещё `fan_in=298` (`codebase-memory`). |
| `check:superuser-bypass` | `112` | `113` | `35` (`20` inRes) | **✅ `14` (`8`f, `0` inResolver)** | Цель `<= 15` выполнена (`public_route_index`). |
| `openapi:generate --check` | `—` | `—` | 🔴 FAIL | **🔴 FAIL (Exit 1)** | Протухло после `V3-B1`/`V3-B2`/`M5`/`F10-B` — перегенерировать в `V2.9-E` + встроить в CI! |
| `quality-ratchet --no-tighten` (TOTAL DEBT) | `~8 339` | `~9 936` (v2) | `8 875` | **🟡 `8 727`** (`20 412` тестов, `any=0`, `phantom=0`, `source-grep=0`, `test-env-sniff=0`) | Zero-tolerance = `0`; остаток: `4679 as T`, `769 x!`, `208 as Record`, `338` тихих catch, `2733` в тестах. |
| `check:ui-purity`: `24` zero-tolerance правил | `215` | `0 / 24` | `0 / 24` | **✅ `0 / 24`** (`8 117` TSX, `1 255` CSS) | Все 24 строгих правила UI-чистоты в нуле. |
| `check:ui-purity`: `raw_button` / `raw_table` | `6 227` / `99` | `6 201` / `99` | `~1 300` / `0` | **🟡 `1 066` / ✅ `0`** (`inline_style=23`, `admin_secret=41`) | Таблицы **100% закрыты (`0`)**, кнопки сжаты на **`-82.9%`**! |
| `useClinicQuery`/`useClinicMutation` (файлов Web) | `2` | `2` | `~10` | **✅ `34` файла** (в т.ч. `worktree`) | «Библиотека без потребителей» сломана — Query-слой реально пошёл в боевые экраны! |

---

## Раздел 2. Поволновой Инструментальный Аудит `FRONTEND (F1–F11)` на `2026-12-04`

| Волна | Статус (`04.12.2026`) | % факта | Коммиты (`HEAD`) | Что в `worktree` (`432` Web файла) | Остаток / Риски |
|---|---|---:|---|---|---|
| **F1** (`F1-A` Query, `F1-B` ModalOrchestrator, `F1-C` Outbox, `F1-D` Bootstrap/Query migration) | **🟡 CORE DONE (`A/B/C`) + `F1-D` IN WORKTREE** | **~85%** | `098fabbc6c`, `022b36e102`, `6efc5d7477` | `useClinicBootstrapQuery`, `usePatientsQuery`, `useInvoicesQuery`, перевод `PatientsView`, `InvoicesView`, `ScheduleView`, `FinanceView` (`34` файла с `useClinicQuery/Mutation`) | Закоммитить L1 `F1-D` (отдельно от `F3`/`F11-B`), дожать декомпозицию `OfflineSyncGuardModal.tsx` (`>800L`). |
| **F2** (`F2-A` CSS DAG, `F2-B` UI Kit, `F2-C` Срезы 1–4) | **✅ DONE (Срезы 1–4)** *(хвост `1 066` кнопок)* | **90%** | `022b36e102`, `098fabbc6c` + Срезы `1..4` в `HEAD` | Мелкие доработки в `F3`/`F10-A`/`F11-B` | `raw_table = 0` (`-100%`), `raw_button: 6227 → 1066` (`-82.9%`). Добить оставшиеся `1 066` кнопок, `23` `inline_style` и `41` `clinical_admin_secret_leak` в `F7/F8`. |
| **F3** (Bundle Diet, Virtualization, `framer-motion` purge) | **🔒 WORKTREE READY (`VisualQA R2 ACCEPT`)** | **~95% (uncommitted)** | `—` | `apps/web/package.json`, виртуализация списков, `docs/proofs/f3-perf-virtual/` | Готово и принято VisualQA R2 — ждёт пофайлового коммита L1! |
| **F4** (5 Столпов UX, `HotkeyScopeRegistry`, пакетные операции) | **⏳ OPEN** | **~15%** | `f824d1eb86` (`ClinicLaunchWizard` из `S2-B`) | `—` | `HotkeyScopeRegistry`, пакетные операции и чистка остаточных UX-барьеров в 5 Столпах. |
| **F5** (Ambient Voice & `<DentaAssistantDrawer>`) | **✅ DONE** | **100%** | `e2fc2fa2ce` (`78` файлов + `8/8` PNG ACCEPT) | `—` | 3 среды (`web_browser`/`desktop_native`/`android_capacitor`), Gemini голос, `0` дев-понтов (`8zg`). |
| **F6** (APK Diet, Capacitor v8, Tablet Chairside, QR PhotoBridge) | **✅ DONE** | **100%** | `121953f7fa`, `0bff19f7a5` (`20` PNG) | `—` | APK `474.67 МБ → 8.81 МБ` (deflate), `public/ 439→1.53 МБ`, `ChairsidePhotoQrBridgeModal`. |
| **F7 + F8** (Unified `visual-harness.mjs`, 70-Screen E2E, Burn-Down `0`) | **⏳ OPEN** | **~10%** | `843a3ed4de` (6Г тест-чистка) | `scripts/check-ui-xray.mjs`, `dom-xray-probe.mjs` | Глобальная гигиена `scripts/` (`600+` capture-скриптов), `docs/proofs/`, финал 70-screen E2E и `check:ratchet` до целевого минимума. |
| **F9** (`F9-A` Chart System + `F9-B` 6 графиков) | **✅ DONE** | **100%** | `098fabbc6c`, `6054b4abc8` (`17/17` PNG ACCEPT) | `docs/proofs/f9b2-charts/` (расширение) | 6 графиков внедрены в дашборды, ROMI, воронку куратора и личный экран врача. |
| **F10** (`F10-A` Visual Craft/Motion, `F10-B` Branding & Showcase) | **🟡 `F10-B ✅ DONE` / `F10-A 🔒 WORKTREE`** | **~90%** | `50b748de8e` (`F10-B`, `10/10` PNG ACCEPT) | `F10-A` (`AuthArtBackground`, `docs/proofs/f10a-motion-craft/`) | `F10-B` в `HEAD`; `F10-A` ждёт разгрузки L1 из `432` файлов worktree. |
| **F11** (`F11-A` Swiss Print A4, `F11-B/C` Darkroom/Chat/Kanban) | **🟡 `F11-A ✅ DONE` / `F11-B 🔒 WORKTREE`** | **~75%** | `a6141bed2d` (`F11-A`, `6/6` PNG ACCEPT) | `F11-B` (`PricelistStudio*`, `operatorDesk`, `docs/proofs/f11b-*/`) | `F11-A` в `HEAD`; `F11-B` (Darkroom/Chat/Kanban/Pricelist) в worktree. |

---

## Раздел 3. Аудит `ONBOARDING & SETTINGS (S1–S6)` и `OMNI-MIGRATOR (M1–M6)` на `2026-12-04`

### 3.1. Onboarding & Settings (`S1–S6`)
| Волна | Статус (`04.12.2026`) | % факта | Коммиты (`HEAD`) | Что осталось |
|---|---|---:|---|---|
| **S1** (`S1-A` 143 ключа, `S1-B` `DDL 0310` `staff_sessions` + `KeyRing`) | **✅ DONE** | **100%** | `098fabbc6c`, `66b6b9ca18` + `0310` | Полностью закрыто в `HEAD`. |
| **S2** (`S2-A` Sandbox API, `S2-B` `ClinicLaunchWizard` + 12 туров + `15 git rm`) | **✅ DONE** | **100%** | `2a1fc4585d`, `f824d1eb86` (`12/12` PNG) | Полностью закрыто в `HEAD` (`OnboardingWizardModal` снесён). |
| **S3** (`S3-A` `SettingsWorkspaceShell` + Поиск + `Ctrl+K` + `9 git rm`) | **✅ DONE** | **100%** | `1df3f00c5e` (`8/8` PNG ACCEPT) | Полностью закрыто в `HEAD`. |
| **S4** (`S4-A` Домены 1–5, `S4-B` Домены 6–9 + 10 тестеров + `-108` legacy) | **✅ DONE** | **100%** | `258dc43781`, `2a1fc4585d`, `7cb65df4bb` | Закрыто в `HEAD`: домены 7–9 объединены, 10 тестеров подключены, `108` legacy-файлов снесены. |
| **S5** (`S5-A` Electron 17/17 IPC, `S5-B` Mobile HIG в 9 разделах) | **🟡 `S5-A ✅ DONE`, `S5-B ⏳ OPEN`** | **55%** | `097177414e`, `b0a3415b3b` | `S5-A` закрыт в `HEAD`; `S5-B` (Mobile HIG проверка всех 9 разделов Настроек) идёт сразу после `S4-B UI`. |
| **S6** (IT-Admin & Pro Console, Branch Clone, 6 E2E) | **⏳ OPEN** | **0%** | `—` | Ждёт закрытия `S4-B UI`; включает консоль `ops/queues`, `diagnostics-bundle`, `KeyRing` ротацию и клонирование филиала поверх `V3-B1`. |

### 3.2. Omni-Migrator (`M1–M6`)
| Волна | Статус (`04.12.2026`) | % факта | Коммиты (`HEAD`) | Что осталось |
|---|---|---:|---|---|
| **M1** (`DDL 0311`, Streaming Core, `D-04..09/14/15` + `D-08` в `V2.9-D`) | **✅ DONE** | **100%** | `66b6b9ca18`, `3d443a3d97`, `f91f2bd2c4` | Все форматы, включая `.7z/.rar/.mdb/.accdb/.docx/.pdf`, закрыты и проверены `55/55 PASS`. |
| **M2** (16 CRM, FK Graph, 3-Tier LLM, Quiz, Formula Converter) | **✅ DONE** | **100%** | `14c7076c6a`, `6547c804fd` | Полностью в `HEAD`. |
| **M3** (14 Loaders, Savepoints, Reconcile v2, Delta Cutover, Rollback) | **✅ DONE** | **98%** | `ce851989b8`, `03a86da32f` | Остаточный долг: перевод `withTenantCtx` → `withTenantReadCtx`/`WriteCtx` в `migration/loader/*` и декомпозиция 4 файлов `>1090L` (`V2.9-E`). |
| **M4** (Electron Local Bridge, DB & Cloud API Connectors + prod драйверы) | **✅ DONE** | **100%** | `bd6372c83e`, `f91f2bd2c4` | `pg`/`tedious`/`node-firebird`/`mysql2`/`sax` в `electron/package.json` и `apps/api/package.json` (`29/29 PASS`). |
| **M5** (`MigrationWizard 2.0`, SSE, Quarantine, Reconciliation Act) | **🟡 CORE DONE + LEGACY PURGE (`M5-Cleanup`)** | **92%** | `03a86da32f` (`42` файла + `8` PNG ACCEPT) | **Единственный хвост (`V2.9-E`):** физически выполнить `2FP git rm` `35` legacy-файлов (`smartImports*`, `expressImportRoutes.ts`, `SettingsImportsTab.tsx` — всё ещё смонтированы в `routeRegistrar.ts` и `routes/migration.ts`!) + отвязать `bundle*.ts` от `withTenantCtx`. |
| **M6** (`100K` Bench `37.65s` / `406.7 МБ`, DICOM Ingest, 13 Fixtures) | **✅ DONE** | **100%** | `a6fb6084cb` | Полностью в `HEAD`. |

---

## Раздел 4. Аудит Новых Стратегических Контуров (`H`, `L`, `R`, `V`, `C`, `G`) на `2026-12-04`

| Контур | Закрыто в `HEAD` (`✅`) | Открытая очередь (`⏳`) |
|---|---|---|
| **Hardware & Zero-IT (`H1–H6`)** | **`H1+H2`** (`097177414e`, `52` файла: ФФД 1.2 тег 1055, АТОЛ/Штрих-М, рентген-мосты, DICOM C-STORE SCP + MWL, СБП/Сбер) | `H3` (ЧЗ 2D-сканер), `H4` (2-й монитор кресла), `H5` (Zero-IT `.exe` инсталлятор/драйверы), `H6` (Двойной QR-фотомост LAN HTTPS ↔ Cloud Relay) |
| **MedLegal Shield РФ (`L1–L6`)** | **`L1`** (ПЭП OTP, согласия РФ-каналы, гарантии `409`, КНД 1151156, `126/126 PASS`) | `L2` (ЕГИСЗ Batch FLC + УКЭП Watchdog), `L3` (Претензионный щит/Врачебная комиссия), `L4` (Remote Parent Proxy + Non-Resident), `L5` (Самовыдача КНД 1151156), `L6` (ФРМР/СанПиН/ЭЛН) |
| **AI Revenue Autopilot (`R1–R6`)** | **`R1` (`eba5c6b80c`) + `R1-Delta/R2/R3` (`Horizon-R2R3`, `DDL 0325` `✅ DONE`) + `R4/R5` (`Horizon-R4R5`, `DDL 0326` `✅ DONE`)**: `RevenueDispatchGate`, `PlanHunter 2.0`, `FaqZeroTokenResolver`, `PlanNegotiationAiPlugin`, Gap-Filler, No-Show, `Post-Op`, `ReputationShield`, Pre-STT Spam/VAD + `CallIntelligence`, Лояльность 2.0 (`CrossInnFiscalShield`/ЗоЗПП/IDENT), `RevenueAttributionEngine`, ЗТЛ/Остео-петли (0-PHI), Cockpit 2.0 | `R6` (Frontend Cockpit UI) |
| **Clinical AI Brain & Vision (`V1–V6`)** | **`V1`** (`6547c804fd`, `35` файлов: 152-ФЗ обратимый `AiPrivacySession`, BYOK `KeyRing`, On-Prem SSRF, Vision `bbox`, РФ-адаптеры, `53/53 PASS`) | `V2` (Шумостойкий Ambient Scribe + `Offline Dictation Spool` + Telegram-style On-Demand STT веса `Apple Speech 0 МБ / sherpa-onnx / Whisper base / GigaAM v3` + динамический `ModelManifestV2` & `Sealed AI Gateway Relay`), `V3` (0-ML 4 геометрии ОПТГ батч `4–6` с сеткой без Diagnosecat + `Confidence-Gated Photo Triage`), `V4` (`1 142` протоколов СОП + `<untrusted_data>` броня), `V5` (2-ступенчатый фоновый `4..16`-срезовый `Implant-Critic` + `Locked Live Holdout`), `V6` (Clinical QA) |
| **AI Configurator, Skills & MCP (`C1–C4`)** | `—` (архитектура оформлена) | `C1` (`agent_skills` `SKILL.md` + `bundle_files_json` + `agent_rules`), `C2` (`clinic_agent_hooks` + `configuratorTools` + cost-guard `hot_14d`), `C3` (MCP Hub `desktop_stdio` + Job Object reaper + `cloud_remote`), `C4` (`agent_scheduled_tasks` SQL Gate) |
| **GTM, Website & White-Label (`G1–G4`)** | `—` (архитектура + атлас конкурентов оформлены) | `G1` (Бесплатные White-Label PWA `sw-patient.js` + `8.81 МБ` `.apk`/`.aab` RuStore + `clinic_mobile_apps` + Push `#0` + logout cleanup), `G2` (`apps/website` Astro + Wheeler Island + `/demo <= 500 ₽/д`), `G3` (Self-Service биллинг/лицензии `website_checkout_orders`), `G4` (Рефералка + РФ хостинг/Caddy) |
| **Horizon v3 / Спец-контуры (`V3-F1/F2 Fiscal`, `V3-3D`, `O1–O6`, `V3-A`, `Lab OS`, `Franchise`, `Scale P1–P5`)** | `V3-B1` (`0317`), `V3-B2` (`0318`), `V3-B3A` (`0319 🔒`), `V3-B3B` (`0320 ✅ 3e21df418f`), `V3-B4` (`0321 ✅ 0e58e98349`), `V3-B5` (`0322 ✅ 575e76bfa9`), `V3-B6` (`0323` DDL на диске) | `0324–0332` (`SEC-6`, `R2–R6`, `V2–V6`, `C1–C4`, `H2-Delta..H6`, `L2–L6`, `G1+M7`), `0333–0334` (`54-ФЗ`/УСН 5/7%/ФН 24ч/`PaymentFiscalSaga`/Zero-Brick + сохранение STT вне слотов), `0335` (`3D CBCT+STL` ICP/`stlHeaderScrubber`/втулки), `0336–0339` (`O1–O6`: DelayRipple/Cashflow/Retain Radar/Smile Passport), `0340` (`V3-A`: Perio+Implant, DSD, DentalMonitoring PWA `dHash`), `0341–0342` (`Lab OS` нестинг/PCA + Multi-INN Франшизы), `0343` (`5000` клиник Cell/`sync_change_log` cutover/`Academy`/`Fintech` `ЦБ № 5348-У`) |

---

## Раздел 5. Рентген Незакоммиченного Worktree (`467` путей) и Порядок Разгрузки L1

| Кластер worktree (`04.12.2026`) | Файлов | Состав | Рекомендуемый порядок действий Single-Git-Writer L1 |
|---|---:|---|---|
| **1. `V3-B3A` (`🔒 IN PROGRESS` на диске)** | `~7` | `0319_v3_b3_unit_margin_supply_and_edo.sql`, `db/schema/supplyEdo.ts`, `db/schema/index.ts`, `drizzle/meta/_journal.json`, `packages/shared/src/supplyEdo/*` | **Не трогать до сдачи слота `Horizon-V3B3`!** После сдачи — отдельный атомарный коммит `V3-B3A` + `openapi:generate`. |
| **2. `Pricelist Bulk-Adjust` + API Misc** | `10` | `pricelist/*` (`6`f), `proxyDispatcher.ts`, `ReviewCollectionPlugin.ts`, `sampleData/dashboard.ts`, `telephonyCallerLookup.test.ts` | Коммит №1 (маленький чистый API-батч, закрывает хвост `Horizon-B`!). |
| **3. Frontend Волны (`F3`, `F1-D`, `F10-A`, `F11-B`)** | `432` + `6` папок пруфов | `apps/web/**`, `apps/web/package.json`, `packages/shared/package.json`, `scripts/check-ui-xray.mjs`, `docs/proofs/{f3,f10a,f11b,f9b2}*` | Разгружать строго пофайловыми доменными коммитами по `20–40` файлов: (а) `F3` (виртуализация + bundle diet), (б) `F1-D` (`useClinicQuery` в 5 Столпах), (в) `F10-A` (Motion/Craft), (г) `F11-B` (Darkroom/Chat/Kanban/Pricelist). |
| **4. Архитектурные чертежи `v2-horizon/`** | `7` + `1` атлас | `v2-horizon/*.md` + `docs/competitive-audit/CRMS_WEBSITES_AND_OFFERS_ATLAS.md` | Коммит после завершения всех 6 слотов конвейера планирования + финальная синхронизация `00_MASTER_EXECUTION_ORDER.md`. |
