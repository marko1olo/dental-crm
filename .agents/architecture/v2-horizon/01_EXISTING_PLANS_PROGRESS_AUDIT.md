# 🔎 DENTE CRM v2-Horizon — Инструментальный Аудит Реального Прогресса Существующих Планов (Live Cut `2026-12-02`)

> **Метаданные среза:**
> - **Дата и ветка:** `2026-12-02`, ветка `main`, `HEAD = 6efc5d7477` (`feat(web,f1-c): unify outbox queue and build ConflictResolutionSheet`) + живой незакоммиченный worktree (**`1 119` путей** в `git status --short`).
> - **Базовый срез планов v2-horizon:** `2026-11-28` (`d5da9f89de` → `879e9327cd`), после которого ушли 8 боевых коммитов: `34933f2727`, `098fabbc6c`, `022b36e102`, `66b6b9ca18`, `99ffcaf783`, `626b19533f`, `879e9327cd`, `843a3ed4de`, `6efc5d7477`.
> - **Методология (T.A.R.S. 100% честность / 80% скепсис):** Все цифры получены прямым запуском read-only инспекторов (`check-route-factories.mjs`, `check-backend-rot.mjs`, `check-migration-drift.mjs`, `check-ui-purity.mjs`, `git grep`, `git log`, `git status`) и чтением живого кода. **Золотое правило честности:** волна НЕ получает `✅ DONE`, если часть её ядра лежит незакоммиченной в worktree или не доведена до `0` по машинным метрикам.
> - **Назначение:** Единый достоверный срез ДО (`28.11`) → СЕЙЧАС (`02.12`, `HEAD` vs `worktree`) → ОСТАТОК для пользователей, работников Эшелона 0–5 и финального `Chief Synthesis & Master Execution Arbiter`.

---

## Раздел 0. Executive Summary — Сводная Матрица Прогресса по 31 Волне (`B1–B8`, `F1–F11`, `S1–S6`, `M1–M6`)

> *Инкрементальная сборка аудита: Раздел 1 (`BACKEND B1–B8`) инструментально верифицирован; Разделы 2–6 дополняются последовательно после инструментальной сверки каждого контура.*

### 0.1. Легенда честных статусов (Zero-Sugar Protocol)
- **`✅ DONE (<hash>)`** — 100% скоупа закоммичено в `main`, машинные метрики в нуле/целевом бюджете, без незакрытых хвостов.
- **`🟡 PARTIAL / COMMITTED + WORKTREE`** — ядро реализовано (часть в `HEAD`, часть в worktree) ИЛИ закрыт первый срез, но остаются существенные незакрытые хвосты (точная доля и список хвостов указаны).
- **`🟠 WORKTREE ONLY (UNCOMMITTED)`** — код физически написан на диске (в `1 119` грязных файлах), но **не закоммичен в `HEAD`** и требует дожима/фикса регрессий + коммита в Эшелоне 0!
- **`⏳ OPEN`** — реализация не начиналась (`0%`).

*(Итоговая сводная таблица 31 волны и счётчик `DONE / PARTIAL / WORKTREE / OPEN` будут финализированы сразу после завершения сверки Разделов 2–5.)*

---

## Раздел 1. Поволновой Инструментальный Аудит `BACKEND (B1–B8)`

**Источник плана:** [BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) (базовый срез `2026-11-28`, `d5da9f89de`).

### 1.1. Сводная матрица `B1 → B8` (`2026-12-02`)

| Волна | Статус в доках ДО | Честный статус СЕЙЧАС (`02.12`) | % факта | Коммиты (`HEAD`) | Что лежит в `worktree` (НЕ в `HEAD`!) | Главные недобитые хвосты |
|---|---|---|---:|---|---|---|
| **B1** | `✅ DONE [pending commit]` | **🟡 PARTIAL (~90% — 2 ядровых файла НЕ закоммичены!)** | **~90%** | `66b6b9ca18`, `99ffcaf783` | `apps/api/src/db/client.ts` (PG pool таймауты!), `apps/api/src/db/migrate.ts` (`pg_advisory_lock`!) | 1) Закоммитить `db/client.ts` + `db/migrate.ts`; 2) Добавить маппинг PG `57014` (`query_canceled`) → HTTP `504 Gateway Timeout` (сейчас `0` хитов). |
| **B2** | `🔄 IN PROGRESS (Phase 1 + Batch 1-4)` | **🟡 PARTIAL (~45% общей волны)** | **~45%** | `99ffcaf783` (Phase 1 + Batch 1–4 non-cashbox + P0 reply deadlock) | Batch 3 cashbox/fiscal/sberbank/sbp/family/settings (~40+ файлов) | 1) Закоммитить Batch 3 cashbox; 2) Остаток **`rawHttpRoutes = 16`** (`4` файла: `chunkedUploadRoutes.ts`, `smartImports.ts` [11], `speechLive.ts` [2], `websocket.ts` [2]); 3) **Главный долг B2:** **`605`** `defineStreamRoute(permission: "public")` (`167` файлов, закрыто лишь `7.1%` от `651`!), **`170`** `withTenantCtx` в `routes/` (`276` прод-файлов по API!), **`259`** импортов `accessGuard` в `routes/` (`271` по API vs `19` `unifiedAuthPerimeter`); 4) **0%** API-контрактов B2 для F1/F3/F10/F11 (`/api/bootstrap`, keyset `/patients` & `/invoices`, `ETag /api/catalogs/*`, `/api/settings/branding`, `/api/pricelist/bulk-adjust`). |
| **B3** | `B3-A ✅ DONE`, `B3-B OPEN` | **🟠 WORKTREE ONLY (~85% написано на диске, 0% в `HEAD`, 3 регрессии `backend-rot`!)** | **~85% (uncommitted)** | `—` (всё `B3-A` и `B3-B` лежит в worktree!) | `0309_finance_ledger_rot015_and_periods.sql` (494L!), `accountingPeriodsService.ts`, `ledgerIntegrityReconciler.ts`, `financialPnl.ts`, `managerReportsRoutes.ts`, `doctorMyEarningsHandler.ts`, `db/schema/*` (`0 *_rub`!), `cashbox/**`, `payroll*`, `billingRoutes/*`, `commerceMl/*` | 1) **БЛОКЕР коммита (`check:backend-rot` FAIL!):** 3 пробоя `utc_date_slice_shift`: `doctorMyEarningsHandler.ts:56`, `financialTimeseriesBuilder.ts:43,52` (`dt.toISOString().slice(0, 10)`)! 2) Убедиться что `0309` накачена на живой PG18 и закоммитить единым батчем `B3-A + B3-B` (`check:migration-drift = 0` уже подтверждён: `198` таблиц / `2838` колонок!). 3) Проверить отсутствие регрессий по `*Rub` в старых читателях и `FIN-4` (ДМС реестры — отнесено к `B8`). |
| **B4** | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `sync_change_log` (`DDL 0312`), `handlePaymentMutation -> processCashboxPayment`, overlap-lock расписания, HLC + снос 3 лишних CRDT, PG `LISTEN/NOTIFY` WS + `disconnectUser`. |
| **B5** | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `AiPrivacyFirewall` (152-ФЗ ПДн/DICOM), `ai_usage_ledger` (`DDL 0313`), `DENTE_PROCESS_ROLE`, `OutboundCircuitBreaker`, единый ops-контроллер 7 очередей/DLQ. |
| **B6** | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | Portable PG18 в `electron-builder`, `desktopSecretVault.cjs` (DPAPI `safeStorage`), `startupTimeoutMs = 45s`, атомарный auto-update + удаление `embedded-postgres` из `package.json:195`. |
| **B7** | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `DDL 0314` (`pg_trgm` на `patients`, партиции + хэш-цепочка `audit_events`, обрезка индексов), `25` `OFFSET` → keyset, `Media Vault Sync`, `withSuperuserBypass` (`113 → <=15`), расширение `KeyRing`, `diagnostics-bundle`, финальный сквош **`ROT-014`** строго ПОСЛЕ `0309..0314`. |
| **B8** | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `DmsClaimsRegistry`, `apps/cloud-relay` + потоковый `cloudRelayClient`, `LicensingService` (Ed25519 Grace), OpenAPI 3.1 SDK, снос `/api/v1` дублей, SAX для `commerceMl.ts`. |

### 1.2. Инструментальная сверка ключевых метрик Backend (ДО `28.11` → СЕЙЧАС `02.12`)

| Метрика Backend | ДО (`28.11.2026`) | СЕЙЧАС (`02.12.2026`, диск) | Дельта | Статус и источник замера |
|---|---:|---:|---:|---|
| `apps/api/drizzle/*.sql` / `check:migration-drift` | `297` файлов / `196` таблиц | **`298`** (`+0309`, uncommitted) / **`198` таблиц, `2838` кол., `49` enums** | `+2` табл., `0` drift | `node scripts/check-migration-drift.mjs` → **ZERO DRIFT** |
| `schema *_rub` колонок (`ROT-015` Эшелон 2) | `36` колонок в 7 файлах | **`0`** в `apps/api/src/db/schema/` (uncommitted `0309`!) | **`-36` (`-100%`)** | `git grep -n "_rub\b" -- apps/api/src/db/schema/` = `0` (НО не закоммичено!) |
| `BigInt.prototype.toJSON` мутация в `db/client.ts` | Есть (`client.ts:28-32`) | **`0`** (удалено в uncommitted `db/client.ts`) | `-1` | `git diff apps/api/src/db/client.ts` (НЕ в `HEAD`!) |
| PG18 Pool timeouts (`statement`/`lock`/`idle_in_tx`) | `0` в `db/client.ts` | Есть в `db/client.ts:75-77` (uncommitted!) | `+3` | `PG_POOL_SESSION_OPTIONS` в worktree, **НЕ в `HEAD`!** |
| `migrate.ts` `pg_advisory_lock` | `0` | Есть в `db/migrate.ts:165` (uncommitted!) | `+1` | В worktree, **НЕ в `HEAD`!** |
| `PoolWatchdog` аварийный `new pg.Client` | `0` | Есть в `poolWatchdog.ts:380` (`66b6b9ca18`) | `+1` | ✅ В `HEAD` |
| `resilientTransaction.ts` код `55P03` | `0` | Есть в `resilientTransaction.ts:33` (`66b6b9ca18`) | `+1` | ✅ В `HEAD` |
| `serverModules/index.ts` глобальный `bodyLimit` | `1 GiB` | **`2 MiB`** (`99ffcaf783`) | `-99.8%` | ✅ В `HEAD` (`index.ts:61`) |
| `tenantSnapshotSerializer.ts` `fh.sync()` | `0` | Есть (`:366`, `66b6b9ca18`) | `+1` | ✅ В `HEAD` |
| `streamingSnapshotRestorer.ts` `migrationHead` | `0` | Есть (`:381,479`, `66b6b9ca18`) | `+1` | ✅ В `HEAD` |
| `idempotencyPlugin` Single-TX + `BoundedTtlMap` + TTL purge | 5–6 TX, `new Map`, 0 purge | Single-TX в `routeFactories.ts:455` + `BoundedTtlMap` + `purgeExpiredIdempotencyKeysBatch` (`66b6b9ca18`/`99ffcaf783`) | Исправлено | ✅ В `HEAD` |
| `rawHttpRoutes` (`app.get/post/...` в `routes/`) | `340` (`70` файлов) | **`16`** (`4` файла) | **`-324` (`-95.3%`)** | `check-route-factories.mjs` (остаток: `chunkedUploadRoutes`, `smartImports` [11], `speechLive` [2], `websocket` [2]) |
| `tenantTxSelfManaged` флаги | `179` (`70` файлов) | **`15`** (`4` файла) | **`-164` (`-91.6%`)** | `check-route-factories.mjs` |
| `permission: "public"` в tenant-фабриках | `651` (`180` файлов) | **`605`** (`167` файлов) | `-46` (`-7.1%`) | 🔴 **Крупнейший хвост B2!** |
| `withTenantCtx` в `routes/` / всего в `apps/api/src` | `234` (`116`f) / `280`f | **`170`** (`93`f) / **`276`f** | `-64` / `-4`f | 🟡 Много работы осталось |
| `accessGuard` импорты в `routes/` / всего в API prod | `305` / `313` | **`259`** / **`271`** (`unifiedAuthPerimeter`: `4 → 19`) | `-46` / `-42` | 🟡 Split-Brain ещё не снят |
| `withSuperuserBypass(` вызовов (prod API) | `112` | **`113`** | `+1` | Ожидает `B7` (`<= 15`) |
| `.offset(` вызовов (prod API) | `25` | **`25`** | `0` | Ожидает `B7` (`→ 0`) |
| `check:backend-rot` (`19` правил) | `33 → 0` | **🔴 FAIL (`3` пробоя `utc_date_slice_shift`)** | **`+3` регрессия** | Сломано в worktree (`doctorMyEarningsHandler.ts:56`, `financialTimeseriesBuilder.ts:43,52`)! |

### 1.3. Доказанные полумеры и критические предупреждения Backend для Эшелона 0
1. **Ложный «`B1 ✅ DONE`» в `HEAD`:** Две опорные доработки `B1` — таймауты `PG_POOL_SESSION_OPTIONS` (`apps/api/src/db/client.ts:75-77`) и `pg_advisory_lock` (`apps/api/src/db/migrate.ts:165`) — **до сих пор не попали ни в один коммит** и лежат в worktree! Без их коммита свежий клон `HEAD = 6efc5d7477` остаётся без таймаутов пула и без блокировки гонки миграций.
2. **Огромный незакоммиченный пласт `B3-A + B3-B` + `B2 Batch 3 (cashbox)` с 3 багами `utc_date_slice_shift`:** На диске уже написана полноценная миграция `0309_finance_ledger_rot015_and_periods.sql` (с 0 drift и `0` `*_rub` в `db/schema/`), `accountingPeriodsService.ts`, `ledgerIntegrityReconciler.ts` и `timeseries[]` для `F9-B`. Но 3 вызова `dt.toISOString().slice(0, 10)` в `doctorMyEarningsHandler.ts:56` и `financialTimeseriesBuilder.ts:43,52` прямо сейчас валят `npm run check:backend-rot` (Exit 1). Их нужно перевести на `formatDateIsoInTimeZone` и закоммитить весь `B3 + B2 Batch 3` до старта `0310` (`S1-DDL`)!
3. **Иллюзия «почти закрытого `B2`»:** Снижение `rawHttpRoutes` с `340 → 16` создаёт опасную иллюзию, что `B2` на финише. По факту `605` маршрутов в `167` файлах всё ещё висят на `defineStreamRoute(permission: "public")`, `276` файлов всё ещё используют write-by-default `withTenantCtx`, `271` файл импортирует старый `accessGuard.ts`, а клиентские API-контракты `F1/F3/F10/F11` (`/api/bootstrap`, keyset `/patients` & `/invoices`, `ETag /api/catalogs/*`, `/api/settings/branding`, `/api/pricelist/bulk-adjust`) вообще не начаты.

---

## Раздел 2. Поволновой Инструментальный Аудит `FRONTEND (F1–F11)`

**Источник плана:** [FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md) (базовый срез `2026-11-28`, `d5da9f89de`).

### 2.1. Сводная матрица `F1 → F11` (`2026-12-02`)

| Волна | Подпакет | Статус в доках ДО | Честный статус СЕЙЧАС (`02.12`) | % факта | Коммиты (`HEAD`) | Что лежит в `worktree` (НЕ в `HEAD`!) | Главные недобитые хвосты |
|---|---|---|---|---:|---|---|---|
| **F1** | `F1-A` (Query Foundation) | `✅ DONE [pending commit]` | **🟡 PARTIAL (~30% от цели F1-Data: библиотека в `HEAD`, внедрение в 5 Столпах = `0%`)** | **~30%** | `098fabbc6c` | `—` | `lib/query/*` создан и протестирован, но вне `lib/query/` ровно **`0`** вызовов `useClinicQuery`/`useClinicMutation` (`1` `useQuery` в `useTaxDeduction.ts:32`, `1` `useMutation` в `useDocumentStudioSignAndIssue.ts:824`) против **`913`** прямых `fetch()` и **`52`** вызовов `loadDashboard()` в `30` файлах! Ждёт `GET /api/bootstrap` и keyset API от `B2`. |
| **F1** | `F1-B` (ModalOrchestrator & Zustand) | `⏳ OPEN` | **🟠 WORKTREE ONLY (~88% написано на диске, 0% в `HEAD`, 1 монолит `1 239L`)** | **~88% (uncommitted)** | `—` | `apps/web/src/app/ModalOrchestrator.tsx` (`1 239L`), `store/modalOrchestratorStore.ts` (`375L`), снос `AppDirectModals`/`AppDirectSpecialtyModals`/`AppModalsContainer`/`DirectShiftLauncher`, правки `AppShell`/`AppNavigationShell`/`hooks/appLogic/*`, фикс 79 неселективных Zustand (`79 → 0`!) | 1) **НЕ закоммичено в `HEAD`!** 2) **`ModalOrchestrator.tsx` = `1 239` строк** (нарушает лимит `<= 500–800L`, Мандат `8b/8zi` — нужна декомпозиция на реестр/адаптеры до или сразу после коммита!); 3) Остался `1` файл `StandaloneClinicalBundlesHost.tsx` и `6` сырых `dente*` событий в `4` файлах (`DentalLabStudioModal`, `useScheduleShortcuts`, `questProgressStateMachine`, `globalUndoRollbackStack`). |
| **F1** | `F1-C` (Outbox & ConflictSheet) | `✅ DONE` | **✅ DONE (`6efc5d7477`)** *(1 долг размера)* | **100%** | `6efc5d7477` | `—` | `ConflictResolutionSheet.tsx` (`572L`), единая очередь, 8 PNG 4-State Proof в `HEAD`. **Минор-долг:** `OfflineSyncGuardModal.tsx` = **`883` строк** (`> 800L`, пометить на декомпозицию в `F7/F8`). |
| **F2** | `F2-A` (6-Layer CSS DAG & Tokens) | `✅ DONE [pending commit]` | **✅ DONE (`022b36e102`)** | **100%** | `022b36e102` | `—` | `styles/index.css` (`@layer tokens, base, legacy, components, utilities, overrides;`), `layers/01-tokens.css` + `02-base.css`, `1` CSS-импорт в `main.tsx`, `16` глобальных legacy CSS в `layer(legacy)`, 8 дублей + `public/dente-preview.css` снесены, **`24/24` zero-tolerance правил `ui-purity` = `0`**! Остаток `5 992 !important` и `1 284` локальных CSS уходит по мере `F2-C` и `F3`. |
| **F2** | `F2-B` (UI Kit 15 примитивов) | `✅ DONE [pending commit]` | **✅ DONE (`098fabbc6c`)** | **100%** | `098fabbc6c` | `—` | Все 15 примитивов (`DenteButton`, `ResponsiveModalSurface`, `DenteMoney`, `DenteVirtualTable`, `DenteEmptyState`, `DenteSegmented`, `DenteInput`, `DenteTextarea`, `DenteSelect`, `DenteBadge`, `DenteCard`, `DentePopover`, `DenteDrawer`, `DenteSkeleton`, `DenteStatusBanner` + `uiPrimitives.css`) созданы и в `HEAD`. |
| **F2** | `F2-C` (Миграция ~70 экранов на UI Kit) | `⏳ OPEN` | **🟡 STARTED (~0.5% — подключено лишь в 5 файлах!)** | **~0.5%** | `6efc5d7477` (`sync/*`) | `ModalOrchestrator.tsx`, `DoctorWalletOverlayModal.tsx` | **Критическая полумера к фокусу:** вне `components/ui/` примитивы импортируются лишь в **5** прод-файлах из `8 100`. Остаток в `check:ui-purity`: **`6 201 / 6 227` сырых `<button>`** (`-0.4%`) и **`99 / 99` сырых `<table>`** (`0%`)! |
| **F3** | Bundle Diet & Virtualization | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `@tanstack/react-virtual` не установлен; `framer-motion` (`^12.42.2`), `decimal.js`, `react-rnd`, `hammerjs` на месте; `index-*.css` `1.47 МБ`; `workspace-ui-labels` чанк и `WebGlContextLeaseManager` не тронуты. |
| **F4** | 5 Столпов UX, Onboarding & Hotkeys | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `HotkeyScopeRegistry.ts` отсутствует, `OnboardingWizardModal.tsx` на месте (стык с `S2-B`), `VisitView` `patients[0]` и `Omnibar` быстрые действия открыты. |
| **F5** | Ambient Voice & DENTA AI | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `DentaAssistantDrawer.tsx` и `AmbientVisitBar` отсутствуют; `ChairsideCopilotHUD` + `CopilotStudioModal` всё ещё разделены. |
| **F6** | APK Diet, Capacitor v8, Tablet & Порталы | `⏳ OPEN` | **⏳ OPEN (~1%)** | **~1%** | `022b36e102` (удалён `dente-preview.css` `1.53 МБ`) | `—` | `apps/web/public/` всё ещё **`438.9 МБ`** (`radiology` `220 МБ`, `models` `135.86 МБ`, `auth-art` `78.5 МБ`, `proofs` `3.18 МБ`); `@capacitor/app` и `@capacitor/haptics` не установлены (`null`). |
| **F7** | Visual Harness, 10 E2E & Hygiene | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `visual-harness.mjs` отсутствует; `scripts/` всё ещё содержит **`614`** одноразовых скриптов `capture_*/take_*/recapture_*/snap_*`; `docs/proofs/` = **`1 637.41 МБ` (`8 320` файлов)**. |
| **F8** | Final Burn-Down & Release 2.0 | `⏳ OPEN` | **🟡 IN PROGRESS (6Г тесты `843a3ed4de`)** | **~10%** | `843a3ed4de` (`-52 phantom`, `-27 weak-only`) | `Sapper-Dice-List4-Batch3` | Ведётся чистка грязных 6Г тестов, но основной Burn-Down монолитов `>450L`, `check:ratchet` (`TOTAL DEBT ~7880`) и финальный 70-screen X-Ray впереди. |
| **F9** | `F9-A` (Chart System 1.0 Foundation) | `✅ DONE [pending commit]` | **✅ DONE (`098fabbc6c`)** *(минус дубль `recharts` в корне)* | **95%** | `098fabbc6c` | `—` | Все 8 компонентов `components/ui/charts/` созданы, `recharts ^3.10.1` добавлен в `apps/web/package.json` (но всё ещё продублирован в корневом `package.json`). |
| **F9** | `F9-B` (Внедрение 6 графиков в дашборды) | `⏳ OPEN` | **⏳ OPEN (`0%` — 0 экранов подключено!)** | **0%** | `—` | `—` | **Классический «компонент без потребителя»:** ровно **`0`** прод-файлов вне `components/ui/` импортируют `ui/charts`! При том что бэкенд `timeseries[]` уже почти готов в worktree `B3-B`. |
| **F10** | Visual Craft, Motion, Branding & Showcase | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `02-motion.css`, `ClinicBrandingProvider.tsx`, `PatientShowcaseStudio.tsx` отсутствуют; `public/auth-art/` = `78.5 МБ` (`699` файлов). |
| **F11** | Swiss Print Kit A4, Darkroom, Chat, Kanban & Craft | `⏳ OPEN` | **⏳ OPEN** | **0%** | `—` | `—` | `06-print-a4.css`, `DentePrintEngine.ts`, `DenteContextMenu.tsx`, `smartClinicSearch.ts` отсутствуют. |

### 2.2. Инструментальная сверка ключевых метрик Frontend (ДО `28.11` → СЕЙЧАС `02.12`)

| Метрика Frontend (`apps/web/src/**`) | ДО (`28.11.2026`) | СЕЙЧАС (`02.12.2026`, диск) | Дельта | Комментарий |
|---|---:|---:|---:|---|
| `useQuery`/`useClinicQuery` + `useMutation` (вне `lib/query/`) | `1` + `1` | **`1` + `1`** (`useTaxDeduction`, `useDocumentStudioSignAndIssue`) | `0` | Фундамент `F1-A` есть, но экраны ещё не переведены |
| Прямые `fetch(...)` в прод-коде | `920` | **`913`** | `-7` | Ждёт `B2` (`/api/bootstrap`, keyset) + перенос экранов |
| Вызовы `loadDashboard()` (файлов) | `51` (`29`f) | **`52`** (`30`f) | `+1` | Без изменений до старта миграции 5 Столпов на `useClinicQuery` |
| Неселективные Zustand `use*Store()` | `79` файлов | **`0` файлов** (в worktree `F1-B`!) | **`-79` (`-100%`)** | 🟠 Не закоммичено в `HEAD`! |
| Сырые `window.dispatchEvent/addEventListener("dente...")` | `177` (`83`f) | **`6`** (`4`f, в worktree `F1-B`!) | **`-171` (`-96.6%`)** | 🟠 Не закоммичено в `HEAD`! |
| Модальные хосты (`AppDirectModals`/`AppModalsContainer`/etc.) | `5` хостов + `15` `Standalone*` | **`1` `ModalOrchestrator` + `1` `StandaloneClinicalBundlesHost`** | `-4` хоста | 🟠 В worktree (`ModalOrchestrator.tsx` = `1 239L` — требует нарезки!) |
| `<GlobalToast />` / `<AppToastPortal>` дубли в активном DOM | `3` (2 одновременно) | **`1` активный** (в 3 взаимоисключающих ветках `main.tsx`) | `-2` дубля | 🟠 Снос из `AppShell`/`AppNavigationShell` в worktree `F1-B` |
| `ui-purity` 24 zero-tolerance правила | `215` долгов в 7 правилах | **`0 / 24` правил!** | **`-215` (`-100%`)** | ✅ `check:ui-purity` подтверждён |
| `raw_button_outside_ui_kit` / `raw_table_outside_ui_kit` | `6 227` / `99` | **`6 201`** / **`99`** (`5` файлов импортируют `components/ui`) | `-26` / `0` | `F2-C` фактически на старте (`~0.5%`) |
| `main.tsx` CSS-импорты / `styles/index.css` `layer(legacy)` | `30` импортов / `0` `layer(legacy)` | **`1` импорт** / **`16` `layer(legacy)`** (`022b36e102`) | `-29` | ✅ `F2-A` в `HEAD` |
| Всего CSS-файлов / `!important` в `apps/web/src` | `1 286` / `6 060` | **`1 284`** / **`5 992`** | `-2` / `-68` | Реальное сжатие `!important` пойдёт в `F2-C` и `F3` |
| `components/ui/charts/` внедрение в дашборды (`F9-B`) | `0` файлов | **`0` файлов** (библиотека `F9-A` создана, но не подключена) | `0` | 🔴 Библиотека готова в `HEAD`, внедрение не начато |
| `apps/web/public/` размер / `docs/proofs/` размер | `474.67 МБ` / `1 636.3 МБ` | **`438.9 МБ`** / **`1 637.41 МБ`** | `-35.8 МБ` / `+1.1 МБ` | Ожидает `F6` и `F7` |

### 2.3. Доказанные полумеры Frontend для Эшелона 0 и Эшелона 1
1. **`F1-B` полностью завис в worktree (`0%` в `HEAD`) с монолитом `1 239L`:** Огромный, ценнейший пласт (`79 → 0` неселективных Zustand, `177 → 6` сырых событий `dente*`, снос `AppDirectModals`/`AppModalsContainer`, 1 `ModalOrchestrator`) лежит незакоммиченным, а сам `apps/web/src/app/ModalOrchestrator.tsx` раздулся до `1 239` строк (почти в 2.5× выше нормы `200–500L`). Необходимо декомпозировать `ModalOrchestrator.tsx` на 3–4 чистых подмодуля (`<= 400L`), добить последний `StandaloneClinicalBundlesHost.tsx` + `6` сырых `dente*` событий и закоммитить `F1-B`!
2. **«Библиотеки без потребителей» (`F1-A`, `F2-B`, `F9-A`):** В `098fabbc6c` качественно созданы `lib/query/*`, `components/ui/` (15 примитивов) и `components/ui/charts/` (8 чартов), но на `02.12.2026` их реальное покрытие боевого UI равно: `useClinicQuery` = **`0` экранов**, `ui/charts` = **`0` экранов**, `components/ui` = **`5` файлов (`0.4%` кнопок, `0%` таблиц)**. Главная опасность — остановиться на «созданных примитивах» и не дожать `F2-C` (Срез 1→2→3) и `F9-B`!
3. **Эшелон 0 Visual Audit Round 2 (`001..008`) + 70-Screen X-Ray:** Прогон `capture_full_audit.mjs --round 2` и расширение `check-ui-xray --all` на все ~70 `SCREEN_TARGETS` ещё не выполнены; в `scripts/smoke-workspace-shell-source.mjs` по-прежнему есть упоминания `FinanceView` (строки `:197,651` — требует проверки после коммита `F1-B`).

---

*(Разделы 3–6 дописываются инкрементально по мере инструментального аудита Onboarding/Settings, Omni-Migrator и 1 119 файлов worktree...)*
