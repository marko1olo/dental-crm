# 📦 GLOBAL ARCHITECTURAL REMEDIATION PLAN — ARCHIVE (ЗАКРЫТЫЕ ВОЛНЫ 0–10 И ИСТОРИЧЕСКИЕ ДИАГНОЗЫ AS-IS)

> **НАЗНАЧЕНИЕ:** 1:1 перенос закрытых отчётов исполнения Волн 0–10, триажа 648 грязных путей worktree (`HEAD = c545be1f`) и исторических диагнозов AS-IS из [`GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md). Все архитектурные аксиомы, инварианты, контракты «Анти-Идиот» / «Защита от дурака», Тома D/E/F и актуальные задачи (`Волна 7 -> B7`) оставлены в основном файле.
> **ПРАВИЛО ЧТЕНИЯ:** В рутинной работе этот файл **НЕ читать** (Закон №0 `read_file 1..EOF` на него НЕ распространяется). Открывать только при явной исторической справке.

---

## 📦 LIVE EXECUTION TRACKER — ЗАКРЫТЫЕ ВОЛНЫ 0–10 ПЛАНА КАРБОНА (L14–L58)

| Раздел / Волна Плана | Скоуп и ключевые модули | Статус | Коммит(ы) / Активный агент и заметки L1 |
|---|---|---|---|
| **Волна 0** (P0 Unblock & W4-A..D) | Разборка 648 путей worktree, `fetch-response`, `logsDeleteRoute`, `publicBudgetRoutes`, стриминг-RAM, LAN discovery, Low-Spec CSS/SVG | ✅ **DONE** (остаток worktree добивается точечно в L1) | `1f51f8b0f7`, `cafa05ed7b`, `7f278ecae4`, `58aecfe055`, `dd0c91d5ce` |
| **Волна 1-A** (DR Backup & Parsers) | Потоковый DR `DENTETB2` на **100% (195/195)** таблиц, FK-DAG без `session_replication_role`, keyset, AEAD до `COMMIT`, `yauzl`/SAX без `inflateRawSync`/`readZipEntries` | ✅ **DONE** | `7c9b5693cc` (`28` файлов, Zero-Trust принят) |
| **Волна 1-B** (Auth / `onRoute` / Dead Tables) | `verifyActiveStaffSession`, `clinicalAiRoutes`, `audit:dice` (`175/175`), `check:doors` strict allowlist, `DROP TABLE` 24 мёртвых таблиц (`219->195`) | ✅ **DONE** (часть) | `58aecfe055` (`0303_drop_24_dead_tables.sql`) |
| **Волна 1-B2** (`onRoute` TX & Factories) | `withTenantReadCtx`/`withTenantWriteCtx` (`rls.ts`), 5 фабрик `routeFactories.ts` под `FORCE RLS`, `unifiedAuthPerimeter.ts`, `verifyActiveStaffSession`, миграция Волна 1.1–1.2 (`clinicalAiRoutes`, `export`, `diary`, `scans`/`files`) | ✅ **DONE** | `48a091d668`, `26e81b5d35` (`28` файлов, Zero-Trust принят) |
| **Волна 1-B3** (`onRoute` P1/P2 Routes Migration) | Перевод P1/P2 маршрутов (`systemRoutes`, `telegram`, `mobileOta`, `hardware`, `lanNetwork`, `patients`, `billingRoutes`, `cashbox`, `analytics`, `reports`, `commerceMl`) на `routeFactories.ts` + live `txid`/`pool`/`FORCE RLS` тест | ✅ **DONE** | `f76b152be1`, `71e79160dc`, `e7e0889eec` (`selfManaged 41->79`, `legacyOnRoute 209->170`, `api tsc=0`, `4/4` `wave6ApiRoutes13Migration` + `217/217` [37 сьютов] PASS) |
| **Волна 1-B4** (`onRoute` Clinical Domain Migration) | Перевод клинического контура (`documents`, `sanpin`, `visits`, `lab`, `clinicalImplants`, `odontogram`, `periodontogram`, `clinicalRoutes`, `pediatric`, `orthodontics`, `diary`, `anesthesia`, `warranty`, `consents`, `surgery`, `outpatient`, `prescriptions`, `pharmacology`) на `routeFactories.ts` + live `wave7OnRouteClinicalMigration.test.ts` | ✅ **DONE** | `b8104eeaa5` (`165` файлов: ДО `70` legacy clinical route-файлов / `4` self-managed -> ПОСЛЕ `0` legacy / `100%` self-managed `routeFactories`, `withTenantCtx` -> `0`, `0` `any`/`as unknown as`; P0 `batchToothStateSchema`; `wave7OnRouteClinicalMigration.test.ts` `5/5` + `rlsRouteFactoriesAndPerimeter.test.ts` `7/7` PASS; targeted `api`/`shared`/`test` `tsc`=0, `check:encoding`/`check:doors`/`audit:dice`=0) |
| **Волна 1-B4 (Ops/CRM/Settings)** (`onRoute` Ops Domain Migration) | Перевод Ops/CRM/Settings/Integrations/Auth роутов (`settings`, `auth`, `staff`, `schedule*`, `appointments`, `communicationRoutes`, `egisz*`, `integrations`, `payments`, `sbp`, `sberbankRoutes`, `sync`, `imaging`, `migration*`, и др.) на `routeFactories.ts` + live PG18 тест `wave7OnRouteOpsMigration.test.ts` | ✅ **DONE** | `1f04159ac6` (`142` файла: ДО `opsLegacy=115`, `opsSelf=18`, `totalLegacy=190`, `totalSelf=87` -> ПОСЛЕ `opsLegacy=0 HTTP` [`1` `websocket.ts` с `{ websocket: true }`], `opsSelf=133`, `totalLegacy=23`, `totalSelf=274`; `api tsc=0`; `verifyActiveStaffSession` в `settingsGuards`/`staffHelpers`/`accessGuard`; `guaranteeLetterFormatters` `*Kopecks`; `26/26` PASS [`wave7OnRouteOpsMigration` `5/5` + `wave6ApiRoutes13Migration` `4/4` + 4 доменных сьюта] + `69/69` в 10 доменных сьютах; `check:encoding`/`doors`/`dynamic-imports`/`type-ratchet`/`mock-defaults`=`0`) |
| **Волна 1-C** (DDL `salary_price_kopecks` + `ROT-015`) | DDL `salary_price_kopecks BIGINT` на `service_catalog_items`, снос `*Rub` в `lab_orders`/`lab_items`/`referral_campaigns`/`patient_referrals`/`gift_certificates`/`pricelist_doctor_payrolls`, `LEFT JOIN visits`, `clinics.timezone`, IDENT end-to-end | ✅ **DONE** | `7c49ceecda` (`40` файлов, `0304`+`0305`, `drift=0`, `api/shared tsc=0`, `200/200` тестов PASS) |
| **Волна 2-A** (Ledger, Refunds, Surgery Batch & IDENT) | Откат `treatmentItems` при 100% возврате, карточный возврат мимо кассы, `ChairsideSurgeryHub` + `installationRoute` batch, `doctorMyEarningsHandler` + `priorDebtCarryOverKop` | ✅ **DONE** (основное) | `58aecfe055`, `a3a95b3736`, `dd0c91d5ce` |
| **Волна 2-A2** (Plan Batch `VALUES` & Audit Gaps) | `UPDATE ... FROM (VALUES ...)` в `planCompletionRoutes`/`planLedgerSync`/`upsertPlanStagesAndItems`, фиксы `scheduleAuthGuard`/`appointments`/`deliveryReceipts`/`inventoryUnitsSsot` | ✅ **DONE** | `3fcd884bdd` (`21` файл, `68/68` + `14/14` PASS, `shared`/scope `tsc=0`, `check:diff`/`encoding`/`doors`/`ratchet`=0) |
| **Волна 2-B** (LAN Discovery & Sync Outbox) | mDNS `_dente._tcp.local`, UDP `4101`, pairing CSPRNG + `BoundedTtlMap`, SHA-256 чанки, `pullChanges` cursor, консолидация legacy queues в 1 IDB SSOT + `sync_tombstones` | ✅ **DONE** | `cafa05ed7b`, `7f278ecae4`, `0ade4a6c12`, `f76b152be1` (1 IDB SSOT v4, `4MB/1x`, `0306_sync_tombstones.sql`, tuple keyset) |
| **Волна 3** (3-Shell Router, TopBar, CSS DAG, Low-Spec) | `routeResolver.ts`, `WorkspaceStudioOverlayHost`, `clinicEventBus`, снос 35 `Direct*Launcher`, `AppTopBar`, 1 Shift SSOT, 6-слойный CSS DAG, `.low-spec-mode`, отмена `(pointer: coarse)` на ПК | ✅ **DONE** | `293bcdb686`, `dd0c91d5ce` (`package.json` `--max-old-space-size` проверен `2048`) |
| **Волна 4-A & 4-C** (`EmkToolbar`, Surgery/Cashbox, Wheeler `#id`) | `EmkToolbar` (`createPortal`, 1 «Норма»), `ChairsideSurgeryHubModal`, `CashRegisterStudioModal` (`*Kopecks`), Wheeler `useId()` `#id` на 32/20 зубах, UI 91 дефекта одонтограммы | ✅ **DONE** | `293bcdb686`, `a3a95b3736`, `dd0c91d5ce`, `0ade4a6c12`, `43376f4702` (`4/4` live 4-State PNG, `39/39` web tests PASS) |
| **Волна 4-B** (`PatientCard` Flat-Stack & Drawer) | Снос `PatientCardModalSubModals` матрёшки + двойного бара сохранения + `#hash`-выбросов, `MedicalRecordStudioModal` без матрёшек, `cbctCanvasCapture` | ✅ **DONE** | `41114dddab`, `e7e0889eec`, `64a45cd4aa` (L1 visual polish: 380px drawer, flat mobile sheet, 1 Primary CTA, Secondary dark tokens, Copilot FAB hidden; `5/5` сьютов PASS, targeted `tsc=0`, 8 live PNG 4-State Visual Proof осмотрены лично) |
| **Волна 5** (Mobile HIG, RBAC 12, MedCardHeader, AI Copilot) | `ScheduleMobileAgendaView` `<=2` полосы, `TreatmentPipeline`, `PatientCardModalHeader` 1 `[X]` + без клиппинга, RBAC 12 + Solo, `CopilotStudioModal` + `staffToken` + Gemini-first голос | ✅ **DONE** | `4504925bb2`, `28faf7b90a`, `b7ebd3a4b1`, `eb2eba000e` |
| **Волна 6-A** (Electron Windows `.exe` + ККТ/WIA) | Декомпозиция `electron/main.cjs` на 16 модулей, loopback `http://127.0.0.1:<port>` вместо `file://`, честный ATOL/Shtrikh-M ККТ и TWAIN/WIA/HotFolder | ✅ **DONE** | `a70806082a` (`23` файла, `23+7 = 30/30` тестов PASS, Zero-Trust принят) |
| **Волна 6-B** (Capacitor Android `.apk`) | Единый `capacitor.config.ts` в корне (✅ `dd0c91d5ce`); `@capacitor/*` v8 (`core/cli/android/camera/network/preferences/filesystem`), Gradle-каркас `android/`, `CHANGE_WIFI_MULTICAST_STATE`, LAN `/api/*` rewrite и Bearer `staffToken \|\| clinicToken` в `apiAuthFetch.ts`, синхронизация бандла (`build-mobile-assets.mjs` / `sync-mobile.mjs`); честная диагностика среды (хост с Java 1.8 и без `ANDROID_HOME` не компилирует APK локально — билд `.apk` на CI/Android Studio с JDK 17+) | ✅ **DONE** (конфиг, зависимости, нативный слой и рантайм готовы; билд `.apk` — в CI с JDK 17 + Android SDK) | `dd0c91d5ce` + Wave 6-B финализация (`6/6` `apiAuthFetch.test.ts`, `5/5` `universalPortabilityAndOfflineSpeed.test.ts`, `build:mobile`/`sync-mobile`/`build:pwa` PASS) |
| **Волна 7** *(P3 Final Hygiene — перенесено в `B7`)* | Baseline-сквош миграций (`ROT-014`: `0000_canonical_baseline.sql` строго ПОСЛЕ DDL `0309..0314` в `B3/S1/M1/B4/B5`), ревизия API (`B8`) и `scripts/` (`F7/F8`) | ⏭️ **DEFERRED (`B7 / Эшелон 4` в `00_MASTER_EXECUTION_ORDER.md`)** | Строго после закрытия структурных DDL `0309..0314` |
| **Санитарный Сапёр** *(Wave 6 Ratchet)* | Зачистка `as never`, `@ts-expect-error`, `any`, `as unknown as T`, `as T`, `x!`, `empty/silent catch`, `prod-imports-test-code` в `packages/shared/src/**` и чистых узлах | ✅ **DONE** | `3f1313c0ff` (`32` файла; `as never` `1->0`, `@ts-ignore` `5->0`, `prod-imports-test` `3->0`, `any` `24->18`, `as T` `6977->6796`, `!` `1520->1492`, `empty-catch` `566->520`, `TOTAL DEBT 12717->12405`) |
| **Санитарный Сапёр** *(Wave 7 Ratchet & Dice)* | Зачистка `18` `any` (вне `routes/**`), `1` UI `/ 100`, `1` UI `uppercase`, `double-cast`/`empty-catch`, `romiMetricsAggregator.ts:56`, `documentTabularParser.ts:120`, 5 тестов `audit:dice` (Часть 6Г) | ✅ **DONE** | `Wave7-Sanitary-Deminer-Ratchet-And-DiceDefects` (`explicit-any 18->0`, `float-money-division 1->0`, `uppercase-button 1->0`, `double-cast 113->87`, `empty-catch 519->513`, `swallowed-promise 409->406`, `TOTAL DEBT 12362->12192`; `shared`/scope `api` & `web tsc=0`; `107/107` + `60/60` + `61/61` PASS; `check:doors`/`buttons`/`css-tokens`/`react-hooks`/`encoding` = 0) |
| **Волна 7 (Frontend UI Polish & ToothChart)** | Вычистка `043/у`/`54-ФЗ`/`SOAP` в манифестах и UI-метках; снос `bg-gradient-to-` CTA и экранных `bg-white`; `.flex-1` в `@layer utilities`, снос глобального `(pointer: coarse)` на ПК, `z-[10000+]`, `DentalLabStudioModal` depth=1 + `LabOrdersFilterBar`, `ToothChart` фиксы, снос `*Rub` пропсов, переписывание 19 слабых UI-тестов | ✅ **DONE** | `Wave7-Fixer-FrontendUI-Labels-Css-And-ToothChart` (`web tsc=0`, `check:buttons/css-tokens/encoding/doors/build:pwa=0`, `phantom 689→636`, `source-grep 777→696`, `24/24` + `cashRegisterAndSplitModals` `7/7` + `dentalLabMarketCatalogCodeQuality` `2/2` + `dentalLabOrdersModalSSOT` `4/4` PASS, 6 live 4-State PNG `docs/proofs/wave7-ui-polish/*.png` проверены лично) |
| **Волна 7 (E2E Clinical-Financial Chain Fixes)** | Фикс 5 сквозных E2E-разрывов: `odontogramApiBatchSync` (4xx/body), `RefundServiceModal` + `cashbox/refund` method/cashBoxId/paymentId + UI-полировка, `PublicBooking` `effectiveOrgId` + `portalAuthStore` OTP тенант-изоляция, `settingsHardening` #3 (`hardware`), LAN WS URLs | ✅ **DONE** | `Wave7-Fixer-E2E-ClinicalFinancial-ChainFixes` (`30` прод-файлов + `47/47` тестов в `8/8` сьютах PASS; targeted `api` & `web tsc`=0; `check:buttons/css-tokens/react-hooks/fetch-response/encoding`=0; 8 свежих 4-State PNG `docs/proofs/wave7-e2e-fixes/` проверены лично) |
| **Волна 1-C2** (`ROT-015` Services & Readers -> `*Kopecks`) | Перевод оставшихся читателей/сервисов Секции 1А (`serviceCatalogItems`, `payments`, `treatmentItems`, `treatmentPlans`, `inventoryItems/Transactions`, `generatedDocuments`) на `*Kopecks` первично + починка `check-migration-drift.test.mjs` | ✅ **DONE** | `Wave7-Fixer-ROT015-Services-Kopecks-Migration` (`23` прод-файла + `check-migration-drift.test.mjs` `3/3` + `rot015ReadersKopecksMigration.test.ts` `5/5` + `inventoryDataMappersKopecks.test.ts` `1/1`; targeted `tsc`=0, `drift`=0, `check:diff/encoding/doors`=0) |
| **Волна 7 (Fiscal, Shifts, Advances, Installments & SBP UI)** | Фикс P0 `useSbpPolling`/`SbpQrControls`, `fiscalHealthChecker`/`fiscalQueueWorker`/`receiptQueueHandlers`, `receiptRefundHandler`/`receiptCashBoxLedger`, `shiftReconciliationEngine`/`advanceDebitOp`/`cashTransferRoutes`/`CashFlowModal`, рассрочки `usePatientInstallments*`/`installmentContractsRoutes`, UI/RBAC/таймзоны и 7 честных тестов 6Г | ✅ **DONE** | `Wave7-Fixer-Fiscal-Shifts-Advances-SbpUi` (`c735be44ef`; `60` файлов; API `9/9` + Web `66/66` PASS; targeted `tsc`=0; `check:encoding/buttons/css-tokens/react-hooks/fetch-response/doors/audit:dice`=0; 12 PNG `docs/proofs/wave7-finance-fiscal/*.png` проверены лично) |
| **Волна 7 (Inventory, FEFO, BOM, P&L Cost & MDLP)** | Консолидация списания вокруг `deductFefo`+`deductForVisit`+`unifiedStockDeductionEngine`, снос 6 дублей (`manualDeduction*`, `applyProcedureConsumablesDeduction`, `procedureDeduction`, `toothDeductionHandler`), `resolveCostKopecks`, `doctorProfitabilityCalculator`/`payrollDatasetQuery`, имплант<->BOM коллизия, `stornoBatchRestoration`/возврат, `MdlpDisposalService`/WS post-commit/дедлоки/память, UI `inventory`/`mdlp` (`MdlpHeader` `[X]`), тесты 6Г + 4-State PNG | ✅ **DONE** | `10a5c47429` (`Wave7-Fixer-Inventory-FEFO-BOM-And-Mdlp`: `88` файлов, дубли движков `6→0`, scope `tsc=0`, `check:doors/buttons/css-tokens/react-hooks/fetch-response/encoding=0`, API `38/38` + Web `17/17` PASS, `9` PNG `docs/proofs/wave7-inventory/`) |
| **Волна 7 (Server Uploads, RateLimit, BI RBAC, OOM & Imports)** | `@fastify/multipart`, `rateLimit`+`portalAuthRoutes`, `cacheHeaders` role key, `permissionGuards` `BoundedTtlMap`, RBAC `executiveAccessGuard`+`revenueAndDebtReports`, `FORCE RLS`/OOM/N+1/`tx`/TZ в `biAnalytics*`/`import/streaming`/`localPacsStorage`/`smartImports`/`spreadsheet`/`marketing`/`analytics`/`managerReports`, `Imports`/`Analytics` UI + 4 теста 6Г + 4-State PNG | ✅ **DONE** | `1866935569` (`Wave7-Fixer-Server-Uploads-Imports-BiRbac-Oom`: `59` файлов, scope API/Web `tsc=0`, `44/44` тестов [`12/12` сьютов] PASS, `check:encoding/buttons/css-tokens/react-hooks/doors/fetch-response/dynamic-imports/audit:dice=0`, 8 PNG `docs/proofs/wave7-bi-imports/*.png` проверены лично) |
| **Волна 7 (Schedule, Bots, Telephony, Marketing & Timezones)** | `slotLease`/`appointments`/`bookingMutation`/`scheduleTimeReservations`/`scheduleDoctorShifts`/TZ, `ServiceReminder`/`OnlineBooking`/`PriceFaq` BOLA+tx, `dispatcherCore` TX-split, `diagnocat`/`flexbe`/`telephonySecurity`/`max`/`vk`/`omnichannelBots`/`telegram`/`inbox*`, `waitlist` N+1, UI `Schedule*`/`TelephonyStudioModal`/`MarketingCampaignDetail`/`QuickBookingDrawer`, тесты 6Г + 4-State PNG | ✅ **DONE** | `a8a9d19a2b` (`Wave7-Fixer-Schedule-Bots-Telephony-Timezones`: API `29/29` [`Wave7` `8/8` + `outbox` `16/16` + `inbox` `5/5`], Web `6/6` + `12` очищенных сьютов, `shared`/`api`/`web tsc=0`, `check:diff`/`encoding`/`migration-drift`/`fetch-response`/`buttons`/`css-tokens`/`react-hooks`/`doors`/`ratchet`=0, `8` PNG `docs/proofs/wave7-schedule-telephony/` проверены лично) |
| **Волна 7 (Acquiring `[BUG-02]` & `[BUG-03]`)** | `UNIQUE (organization_id, order_id)` DDL `0307` на `sberbank_transactions`, `pg_advisory_xact_lock` + `.onConflictDoNothing` во всех 3 эквайринг-контурах, `refund`/`void` short-circuit, откат `treatment_items` по `visitId` без `invoiceId`, `sbpWebhookContext`/`Success` `documentId`, per-clinic секреты и anti-query+body tampering, тесты 6Г | ✅ **DONE** | `10145c1fa4` (`Wave7-Fixer-Acquiring-UniqueLock-And-RefundLedger`: `20` файлов, `0307` на PG18, `check:migration-drift=0`, scope `tsc=0`, `wave7AcquiringUniqueLockAndRefundLedger` `8/8` + `83/83` PASS, `check:encoding/doors/diff=0`, BACKEND FOCUS OVERRIDE) |
| **Волна 8 (Batch B: Loyalty, Docs, Styles, FakeSuccess & Tests 6Г)** | `loyalty/`, `useDocumentStudioSignAndIssue`, `useDepositOperations`, `EgiszCertificatesHubModal`, `ExecutiveReceivablesPanel`, `InvoicesView`/`InvoiceCardItem`, `warehouseStudio.css`, `useStudioPlanLifecycle`, `useConsumablesBatchWriteoff`, 20+ тестов Batch B (`Static Import` / `SSR` / `2FP delete`), `sanitary-baseline.json` | ✅ **DONE** | `b20c245966` (`Wave8-Fixer-BatchB-LoyaltyDocsStyles-And-Tests`: `59` файлов, Web `107/107` [`16` сьютов] + Vitest `10/10` PASS, targeted Web & API test `tsc=0`, `check:diff/encoding/buttons/css-tokens/react-hooks/fetch-response=0`, 8 дублей 2FP снесены [`testFiles 2553→2550`, `tests 20320→20120` в ledger], 12 PNG `docs/proofs/wave8-batch-b/` проверены лично; `wave10`/`tier1`/`tier2` Batch B прошли до внешней поломки `tenantTestApp.ts:14`) |
| **Волна 8 (`onRoute` Switch-Off, Last 43/256 Routes, `photoBridge` Multipart & `STRICT_TRAP`)** | Перевод 43 файлов (`256` маршрутов) на `routeFactories.ts`, `@fastify/multipart` в `photoBridgeRoutes.ts`, фикс голых `db.*` в демонах/сидах/сервисах, демонтаж `onRoute` в `lifecycleHooks.ts`/`tenantTestApp.ts`, `DENTE_STRICT_TENANT_DB_TRAP`, `dice-audit.mjs:1247` | ✅ **DONE** | `cffd8e606c` (`Wave8-Fixer-LastRoutes-PhotoMultipart-OnRouteSwitchOff`: `106` файлов; `43/256 -> 0/0` legacy HTTP роутов; `onRoute=OFF`; `api tsc=0`; `86/86` + `47/47` + `40/40` + Telephony/Inventory/SanPiN/BI PASS; `check:diff`/`encoding`/`doors`/`dynamic-imports`=0; `audit:dice` `0` API-дефектов; BACKEND FOCUS OVERRIDE) |
| **Волна 8-A (Clinical UI, Imaging SSOT & 24 Tests 6Г)** | Баги одонтограммы (`useGlobalVoiceListener`, `OdontogramToolbarMoreMenu` portal, `odontogramToolbar.css`, `DisplayModesToggles`, `ClinicalDiaryAndVoiceButtons`), `visitPlanStageHandoff` (`treatmentPlanId` + копейки), `DentalLabStudioModal` (catches/`AbortController`/копейки), `VisitEmkModals` (CTA order + копейки), `patientSearchAutocomplete` (44px mobile), `PatientsMasterList`, SSOT `draftStorageManager` + `clinicalToothSurfaceAliases`, XSS `consentTextRenderer`, `visitDraftStorage`, перепись 25 тестов по 6Г + 4-State Proof | ✅ **DONE** | `71cd8622d1`, `71121a21f9` (`Wave8-Fixer-BatchA-ClinicalUI-Tests-And-ImagingSSOT`: `69` + `4` файла; `262/262` node + `15/15` Vitest `imagingDraft` PASS; полный `npm run typecheck -w @dental/web` = `0`; `check:diff`/`encoding`/`buttons`/`css-tokens`/`react-hooks`/`fetch-response` = 0; `phantom 631→472`, `source-grep 654→467`; `8` живых PNG `docs/proofs/wave8-batch-a/01..08.png` проверены лично) |
| **Волна 8-Infra (Electron, APK Bloat, LAN Pairing & Route Topology)** | Снос 304 PNG в `apps/web/public/screenshots/`, снос дубля `web/dist` + валидная `.ico`/`.png` иконка + embedded PG/API в `electron/`, фикс выбивания ПК-сессии при `POST /api/network/pair/verify` (`lanNetwork.ts`), `BoundedTtlMap` в `lanMeshAutoJoinService.ts`, `typecheck` `--max-old-space-size=2048`, 5 фабрик `routeFactories` в `scripts/lib/route-topology.mjs` + тесты 6Г | ✅ **DONE** | `dc7096bc70` (`Wave8-Fixer-Electron-ApkBloat-LanPair-And-Topology`: `public/screenshots` `304 PNG / 72.18 MiB -> 0`, `route-topology` `517 -> 1493` роутов, Electron `31/31` + `package-desktop` + `route-topology.test` `2/2` + LAN `39/39` PASS, `build:pwa`/`build:mobile`/`check:diff`/`encoding`/`doors`/`dynamic-imports`=0, 0 ошибок TS в скоупе API, BACKEND/INFRA FOCUS) |
| **Волна 8 (Sanitary Deminer: Offline Outbox, Auth Priority, Leaks & `!`/`double-cast`/`catch`)** | `sanpin/**` (18) + `radiology`/`formulaSync`/`batchTransport`/`installmentsApi`/`WS AUTH`, `visitCompletionPipeline`/`usePatientCardDraftSync`/`useOfflineSync`/`OfflineSyncGuardModal`/`voice/offlineQueue`/`"default_org"`, `URL.revokeObjectURL` + `AbortController`, зачистка `double-cast`/`non-null !`/`empty-catch` в `radiology`/`shared`/`store`/`offline` + `streamingSnapshotRestorer.ts` | ✅ **DONE** (`baa76edb0d`: `as unknown as` 84→37, `!` 1448→1017, `empty catch` 509→418, `TOTAL DEBT` 12028→11075, 4-State PNG + тесты 7/7 & 94/94) | `Wave8-Fixer-OfflineOutbox-AuthPriority-Leaks-And-Demining` (`01:02 28.11`) |
| **Волна 9 (`ROT-015` 1B Эшелон 1/2 + `§3.3 DEAD_INTERNAL` 2FP)** | Снесены `17` legacy `*Rub` колонок (`uis_sms_chat_quotas`, `migration_reconciliations`, 12 колонок `doctor_payroll_statements` + view `staff_payroll_settlements`, `advance_deposit_taggings`) + `0308_rot015_echelon1_drop_rub.sql` (`cash_operations.{balance_before_rub, balance_after_rub}` отложены за стоп-зоной `backupSchemaParity.test.ts:309`); 2FP снос `36` мёртвых `/api` роутов (`1273→1237`) | ✅ **DONE** (`f75d68e859`: `2855→2838` колонок, `drift=0`, `tsc` shared/api/web `=0`, `check:doors/encoding/diff=0`, `99/99 + 3/3 + 3/3 + 2/2` PASS) | `Wave9-Fixer-Rot015-DeadRoutes` (`01:48 28.11`) |
| **Волна 9 (Слот 2: API Tests, `3072` Typecheck & 10-File Dirty Tail)** | Починка `backupSchemaParity.test.ts` (round-trip `current_session_id` + `invalidateStaffSessionCache`), `clinicalProtocolHandlers.ts` (явный `tx` + `-2` `as T`), `clinical.test.ts` (живой PG18), `clinicalRuleDelete.test.ts` & `clinicalRulesGet.test.ts` (`dbRaw.transaction`), `apps/api/package.json` `3072` для `typecheck`/`typecheck:tests` (+ Приложение B), коммит 10 dirty-tail файлов §1.3А | ✅ **DONE** (`5e7a872b2a` + Слот 2: `backupSchemaParity` `3/3`, `clinical` `12/12`, `clinicalRuleDelete` `8/8`, `clinicalRulesGet` `3/3`, `63/63` + `16/16` PASS; `tsc` `shared`/`api`/`web` `= 0`; `check:diff`/`encoding`/`doors`/`buttons`/`css-tokens`/`react-hooks`/`ratchet -- --no-tighten` `= 0`) | `Wave9-Fixer-Slot2-ApiTests-And-DirtyTail` (`01:52 28.11`) |
| **Волна 10 (Sapper-Backend-Shared-BatchA)** | Батч А (`37` файлов в `apps/api/src/**` и `packages/shared/src/**`): снос фейкового БД-фолбэка `284 500 ₽` (`digestBuilders`), `test-env-sniff` -> DI (`publicBookingMutations`, `smsVerificationAndSpamGate`, `telegramBotLoyalty`, `telegramDbSync`/`webhookIngress`/`telegramRuntimeResolver`, `acquisitionOrchestrator`, `telephonySecurity`, `kktModules`, `cockpitService`), `BoundedTtlMap` (`hardwareDiscoveryService`, `slotAvailabilityEngine`, `sanitizers`), silent/empty/dot `.catch`, Zod `safeParse` + guards (`inventory/*`, `chunkedUploadRoutes`, `visits/visitOpenRoutes`, `prescriptions`, `staffMutationRoutes`, `dmsGuaranteeSplitEngine`, `expressImportRoutes`, `campaigns`, `publicBookingHandlers`), clinic timezone вместо UTC slice, регресс-тесты 6Г | ✅ **DONE** (working tree verified; commit `--only` blocked by `.git/index.lock` & external Iron Gate `floor: prodFiles/tests`, external `check:backend-rot`, `audit:dice`; scope `check:backend-rot` & `quality-ratchet` 13 rules `= 0`, global `TOTAL DEBT 10378→9859`; `tsc` shared/api main `= 0`, api tests scope `= 0`; `check:doors`/`encoding` `= 0`; Shared `25/25`, API `69/69 + 54/54 + 16/16 + 48/48` PASS) | `Sapper-Backend-Shared-BatchA` (`18:01 28.11`) |
| **Волна 10 (Sapper-Tests-6G-BatchC)** | Батч В (38 тестовых файлов V1–V4 переписаны на живой вызов SUT по Части 6Г; 0 `readFileSync`/`typeof`/`size`/пустых `catch`; V1+V2 203/203, API 20/20, Web 32/32 + 84/84 + 2/2, таргетный `tsc = 0`; `--no-tighten`: `phantom 465->302`, `source-grep 466->256`, `size 108->55`, `weak-only 225->209`, порог `tests 19990 < 20129` оставлен для L1; `git commit --only` заблокирован внешним Iron Gate на `ctPlanningTaskBoardPanel.tsx:55` и `audit:dice` 196/200) | ✅ **DONE** (working tree verified; commit blocked by external Iron Gate) | `Sapper-Tests-6G-BatchC` (`17:55 28.11`) |
| **Волна 10 (Sapper-Tests-6G-BatchC/D)** | Батч В/Г (`38+` тестовых файлов Части 6Г: переписаны на реальный SUT; снос `test-size-assertion`, `test-source-grep`, `test-phantom-no-sut`, `test-weak-only`, `as any`/`!`, чистка `audit:dice`) | ✅ **DONE** (`02718649`, pending commit by L1) | `Sapper-Tests-6G-BatchC/D` (`test-size-assertion 26→0`, `test-source-grep 40→11`, `weak-only 182→171`, `phantom 201→184`, `empty-catch 253→251`, `TOTAL DEBT 8287`, `tests 20040 >= 19997`, `audit:dice --strict --seed 42 = 200/200`) (`22:18 01.12`) |
| **Волна 10 (Sapper-Tests-6G-BatchE)** | Добивание `test-source-grep` (`11→0` в 7 файлах) + фиксы `audit:dice` в 2 прод-файлах (`serverHeicDecoder.ts`, `braveryDiplomaGenerator.ts`) и 11 тест-файлах (6Г + Бойскаут) | ✅ **DONE** (`working tree verified`, TEST/BACKEND FOCUS OVERRIDE) | `Sapper-Tests-6G-BatchE` (`test-source-grep 11→0`, `weak-only 170→144`, `phantom 183→158`, `empty-catch 248→245`, scope `tsc=0`, `165+` targeted tests PASS, `check:encoding/diff=0`) (`23:46 01.12`) |
| **Волна 10 (UI-RootFixer-Shell-Shift-Schedule-Finance)** | Корневой фикс живого DOM X-Ray (`001,002,006`): `AppShell`/Sidebar/`ClinicControlPill` (`CR`, `.copilot-trigger-btn` safe zone, `rectLeft<0`), `ShiftView`/`CashShiftJournalView`, десктоп `ScheduleView`/тулбар/модалки, `financeView` CTA и контраст табов | ✅ **DONE** (working tree verified; `commit --only` blocked by global `audit:dice` `197/200`) | `UI-RootFixer-Shell-Shift-Schedule-Finance` (`53` прод/тест-файлов + `12` PNG `docs/proofs/ui-shell-shift-schedule-finance/*.png`; живой DOM X-Ray `001`/`002`/`006` `12/12` состояний: `0` визуальных блокеров, остался внешний `400/404` `RUNTIME_CONSOLE_OR_HTTP_ERROR` в стоп-зоне `speech.ts:234` / `familyGroupReadRoutes.ts:102`; targeted `web tsc=0`, `check:ui-purity/buttons/css-tokens/react-hooks/encoding/diff=0`; `45/45` node + `7/8` vitest `:332` стоп-зона `ScheduleMobileAgendaView`) (`20:08 28.11`) |
| **Волна 10 (UI-Purity-RootFixer-Remaining)** | Зачистка `008 LabOrdersPage` + `003 PatientsView` + `005 TreatmentPipeline`, `table_row_primary_fence`, `duplicate_modal_close`, `monster_zindex_override`, `ui_reg_code_leak`, `ui_dev_jargon`, `duplicate_primary_cta_jsx`, `unthemed_light_control`, фиксы `web tsc` (`labOrderActions`, `MessengersOverviewCard`, `useDrawerConfirmationActions`, `demoInteractiveSimulation`) | ✅ **DONE** (working tree verified; без коммита по инструкции L1 / `.git/index.lock`) | `UI-Purity-RootFixer-Remaining` (`check:ui-purity` `627→0/24`, `npm run typecheck -w @dental/web` = `0`, `check:buttons`/`css-tokens`/`react-hooks`/`fetch-response`/`encoding` = `0`, `65/65` node PASS, `12/12` PNG `docs/proofs/wave10-ui-purity/` проверены лично через `read_file`: `005` `4/4` & `008` `4/4` = `0` блокеров, `003` `4/4` = `0` визуальных блокеров [внешние стоп-зоны: `422 /api/ai/predict-no-show`, кнопка `familyWidget/*`]) (`19:57 01.12`) |
| **Волна 10 (TechDebt-Web-TestRunner-SilentCatch-Inquisitor)** | Ликвидация `test-env-sniff` (`odontogramStorage`, `safeStorageModules`), `hardwareSettingsStudio.test.ts:208`, `empty-catch` / `silent-catch` / `swallowed-promise` / `record-cast` / `x!` в разрешённых доменах `apps/web/src/**` (`76` файлов) | ✅ **DONE** (working tree verified; `web tsc=0`, `check:ui-purity=0/24`, `check:encoding`/`fetch-response`/`react-hooks`/`diff`=0, `TOTAL DEBT 9560→8599`, таргетные сьюты PASS; зафиксированы `2` внешних pre-existing падения `fastCheckout:157` & `demoShowcaseHotPathInquisition:76`) | `TechDebt-Web-TestRunner-SilentCatch-Inquisitor` (`15:26 30.11`) |


---

## 📦 ЧАСТЬ 0 — ТРИАЖ-МАТРИЦА `c545be1f` И ПРОТОКОЛ РАЗБОРКИ 648 ПУТЕЙ WORKTREE (L102–L159)

## ЧАСТЬ 0. ЧЕСТНАЯ ТРИАЖ-МАТРИЦА РЕАЛЬНОСТИ (`MAIN` VS ДИСК ВОЛНЫ 4 VS ОТКРЫТЫЕ ПЛАСТЫ)

Прежде чем планировать хотя бы один шаг, разведём с абсолютной математической точностью (Мандат 8g/8j — «Работает — не трогай, сделанное дважды не переделывай»):
1. что **уже закоммичено в `main`** в Волнах 1–3;
2. что **прямо сейчас лежит незакоммиченным на диске** (`648` путей в `git status --short`: `597` изменённых + `51` новых/удалённых файлов от остановленных пользователем 4 фиксеров Волны 4);
3. что **остаётся нерешённым или требует глубокой архитектурной перестройки**.

### 0.1. Сводная матрица статуса всех 16 пунктов `GLOBAL_ARCHITECTURAL_PROBLEMS.md` + новых находок Главного Архитектора

| № | Пласт из `GLOBAL_ARCHITECTURAL_PROBLEMS.md` + Находки рентгена | Статус на сейчас | Закрыто на `main` | Текущий остаток / кто держит замок |
|---|---|---|---|---|
| **1** | **Frontend State Split-Brain** (`useAppLogic`, `patientId`, React Query, `CustomEvent`) | ✅ **DONE** (293bcdb686) | Единый `<QueryClientProvider>`, `new Proxy` снесены, `clinicEventBus.ts` заменил `dente:*`/`dente-*` (`293bcdb686`) | Снос остаточных матрёшечных `useEffect`/черновиков карточки — в `e417ec6c` |
| **2** | **Оболочка, роутинг и 35 `<Direct*Launcher />`** (`main.tsx` + `AppShell.tsx` + `AppTopBar.tsx`) | ✅ **DONE** (`293bcdb686`) | `main.tsx` 131L без `Node.prototype`-патча, `routeResolver.ts` + `WorkspaceStudioOverlayHost.tsx`, снесены 35 `Direct*Launcher`, `AppTopBar` <= 48px | Проверено PNG 4-State в `docs/proofs/wave5-router-shell/` |
| **3** | **Приём у кресла (`VisitView` + `VisitEmkTab` + `EmkToolbar`)** | ✅ **DONE** (`293bcdb686`, `a3a95b3736`) | `EmkToolbar` (`createPortal`, без `overflow-hidden` / `043/у` / `1 142`, личные макросы), `ChairsideSurgeryHubModal` батч-импланты <-> `installationRoute.ts` | Мелкая доводка тач-отступа на `visit_pc_light` в финальном аудите |
| **4** | **Карточка пациента и Студии (Матрёшки)** | 🟡 **PARTIAL** (Header ✅ `b7ebd3a4b1`, Stack 🔒 `e417ec6c`) | `PatientCardModalHeader` 9->2+Ещё, 1 `[X]` без клиппинга (`b7ebd3a4b1`, `4504925bb2`); `MedicalRecordStudioModal` 380px встроенная панель (`4504925bb2`) | Плоский стек вместо `PatientCardModalSubModals` + 1 бар сохранения + `cbctCanvasCapture` — 🔒 `e417ec6c` |
| **5** | **Одонтограмма Wheeler 2.5D (`odontogram/`, `gate0/`)** | 🟡 **MOSTLY DONE** (`dd0c91d5ce`) | Изоляция `#id` через `useId()` (`Tooth11..18`, `41..48`, `pediatric`, `gate0` — 2964 IDs / 0 коллизий, `dd0c91d5ce`) | Допроверить ⏳ `ToothChart.tsx:handleFastCaries` batch, `useSharedViewProps.ts` и UI 89 дефектов |
| **6** | **Соло-режим (Мандат 8n), дубли Смены, Портал, Mobile HIG и 32 CSS-файла** | ✅ **DONE** (`dd0c91d5ce`, `4504925bb2`, `293bcdb686`) | 1 `CashShiftClosingModal` на копейках (`dd0c91d5ce`), 6-слойный CSS DAG + `.low-spec-mode` + без `(pointer: coarse)` на ПК, `ScheduleMobileAgendaView <=2` полос (`4504925bb2`), `package.json` `<=2048` | Готово (скриншоты проверены лично в `docs/proofs/`) |
| **7** | **Финансово-клинический леджер возвратов и ЗП IDENT** | 🟡 **PARTIAL** (`58aecfe055`, `dd0c91d5ce`, `3fcd884bdd`, 🔒 `c645a69d`) | Возвраты `treatment_items` (`58aecfe055`), `CashRegisterStudio` `*Kopecks` (`a3a95b3736`), IDENT `priorDebtCarryOverKop` + `doctorMyEarningsHandler` (`dd0c91d5ce`), `planCompletion`/`planLedgerSync` `UPDATE FROM VALUES` + `deliveryReceipts`/`scheduleAuthGuard` (`3fcd884bdd`) | DDL `salary_price_kopecks` + `ROT-015` — 🔒 `c645a69d` |
| **8** | **Производительность PG18, N+1, бэкапы и парсеры** | ✅ **DONE** (`1f51f8b0f7`, `7c9b5693cc`) | DR `DENTETB2` покрывает **195/195** таблиц + keyset + AEAD до `COMMIT` + хэши входа; `yauzl`/SAX парсеры без `inflateRawSync`/`readZipEntries` (`7c9b5693cc`) | Выборочная проверка завершена |
| **9** | **Глобальная транзакция `onRoute` + Auth/RLS Split-Brain** | ✅ **DONE (Ядро + Волна 1.1–1.2)** (`58aecfe055`, `48a091d668`) | `routeFactories.ts`, `rls.ts` READ ONLY/WRITE + ALS, `unifiedAuthPerimeter.ts`, `verifyActiveStaffSession` TTL, `clinicalAiRoutes`/`export`/`diary` переведены (`48a091d668`) | Остальная миграция legacy роутов на `routeFactories` идёт планово (глобальный `onRoute` сохранён до 100% перевода!) |
| **10** | **Демоны, Офлайн/LAN/Wi-Fi Auto-Discovery, PACS Chunks и Схема БД** | 🟡 **MOSTLY DONE** (`cafa05ed7b`, `58aecfe055`) | mDNS `_dente._tcp.local`, `BoundedTtlMap`, SHA-256 чанки, `pullChanges` cursor (`cafa05ed7b`/`7f278ecae4`), снос 24 мёртвых таблиц (`58aecfe055`) | ⏳ Проверить/досвести legacy офлайн-очереди фронта в 1 IDB SSOT + ⏭️ P3 `ROT-014` DDL squash |
| **11** | **Поверхность API (`1077` route-файлов), Desktop EXE / Mobile APK, Worktree** | 🟡 **IN PROGRESS** (✅ Electron `a70806082a`, ⏳ Mobile APK, ⏭️ P3) | Корневой `capacitor.config.ts` (`dd0c91d5ce`), полная декомпозиция `electron/main.cjs` -> loopback HTTP + честный ККТ/WIA/TWAIN (`a70806082a`) | `@capacitor/android` APK билд — ⏳ OPEN; ревизия `1077` route-файлов (`apps/api/src/routes/**`) и `scripts/` — ⏭️ P3 |
| **12–14** | **RBAC 12 ролей, Паритет конкурентов, Крючки удержания врача и ИИ Копайлот** | ✅ **DONE** (`eb2eba000e`, `4504925bb2`, `dd0c91d5ce`) | RBAC 12 ролей (`4504925bb2`), `CopilotStudioModal` де-спагетти + `staffToken` + живой контекст + Gemini-first голос (`eb2eba000e`) | Готово (проверить `helpDrawer` mobile chip в финальной приёмке) |

---

### 0.2. Протокол Нулевого Шага: хирургическая стабилизация и разблокировка 648 грязных путей Worktree (P0 Gate)

> [!CAUTION]
> **ЗАПРЕТ РАЗРУШАЮЩИХ КОМАНД:** В рабочем дереве сейчас находятся **648 незакоммиченных путей** (`597 modified`, `51 untracked/deleted`), включая готовую 44-файловую работу `Fixer-Part11-Streaming-RAM-And-Timers` и полузавершённые правки трёх других фиксеров Волны 4. Любой `git reset --hard`, `git checkout -- .` или слепой `git add .` уничтожит дни инженерной работы или смешает сырой код со стабильным.

Перед запуском любых новых архитектурных волн выполняется **Фаза 0 — Инвентаризация, Доводка Прекоммита и Подоменная Фиксация Worktree**:

1. **Инструментальная раскладка 648 путей на 5 изолированных корзин** (одноразовым read-only скриптом в `scratch/classify_worktree.mjs`):
   - **Корзина W4-A (`Streaming / RAM / Timers`, ~45 файлов):** полностью завершённый скоуп (`studyIngestCore`, `tenantSnapshotSerializer`, `backupRoutes`, `s3VaultAdapter`, `intraoralScansRoutes`, `photoBridgeRoutes`, `fileUploadHandlers`, `stowStreamWriter`, `yazl`/`yauzl` адаптеры, `export.ts`, `BoundedTtlMap`, `gracefulShutdown`, `kktProtocolFraming.ts`, `part11StreamingRamAndTimers.test.ts`).
   - **Корзина W4-B (`P1 AuditDoors / AccessGuard / Dead Tables / Gates`, ~90 файлов):** `identity.ts`, `accessGuard.ts`, `scheduleAuthGuard.ts`, `scansLocalStorageHandlers.ts`, `clinicalAiRoutes.ts`, `diaryUpsertHandler.ts`, `refundExecutionEngine.ts`, `installationRoute.ts`, `sbpQrRouteHandlers.ts`, `publicBudgetRoutes.ts`, `dice-audit.mjs`, `check-single-doors.mjs`, `single-doors-allowlist.json`, снос 24 мёртвых таблиц + миграция DDL.
   - **Корзина W4-C (`LAN / Wi-Fi / Pairing / Chunked Upload / Offline Sync`, ~65 файлов):** `lanDiscoveryService.ts`, `lanNetwork.ts`, `lanMeshService.ts`, `lanMeshAutoJoinService.ts`, `LanQrConnectionModal.tsx`, `lanConnectionHelpers.ts`, `chunkedImagingUpload.ts`, `LanMeshGuide.tsx`, `StatusBlockOfflineSync.tsx`, `apiAuthFetch.ts`.
   - **Корзина W4-D (`Low-Spec / CSS Cascade / Wheeler SVG #id / Shift SSOT`, ~75 файлов):** `theme.css`, `tokens.css`, `dente/tokens.css`, `token-aliases.css`, `canonicalButtons.css`, `low-spec-hardware.css`, `domAdapter.ts`, `hardwareDetector.ts`, `Tooth11..18ShaderDefs.tsx`, `Tooth41..48`, `DirectShiftLauncher.tsx`, `doctorMyEarningsHandler.ts`, `DoctorPayrollReport.tsx`.
   - **Корзина EXT (`Предсуществующие изменения вне Волны 4`):** `package.json`, удаления устаревших `scripts/*` / `.data/*`, внешние правки настроек (`SettingsAccessTab.tsx` CRLF -> LF нормализация).
2. **Устранение 2 точечных блокеров прекоммит-хука (`scripts/pre-commit.mjs`):**
   - **Блокер 1 (`check:fetch-response` — 8 сырых `await res.json()`):** в файлах `apps/web/src/components/help/LanMeshGuide.tsx` (строки 58, 59), `apps/web/src/components/imaging/upload/chunkedImagingUpload.ts` (строки 61, 105, 148) и `apps/web/src/components/network/lanQrModal/lanConnectionHelpers.ts` (строки 47, 61, 81) заменить прямое чтение JSON на канонический безопасный анпакер конверта API (Мандат 8bm):
     ```ts
     const rawJson: unknown = await res.json().catch(() => null);
     const payload =
       rawJson !== null && typeof rawJson === "object" && "data" in rawJson
         ? (rawJson as { data: unknown }).data
         : rawJson;
     ```
   - **Блокер 2 (`check:doors` — 2 срабатывания):**
     - В `apps/api/src/routes/anesthesia/logsDeleteRoute.ts:21` обернуть удаление лога анестезии в канонический `requireClinicalMutationContext` + `withTenantCtx` с проверкой `and(eq(anesthesiaLogs.id, params.id), eq(anesthesiaLogs.organizationId, ctx.organizationId))`.
     - В `apps/api/src/routes/publicBudgetRoutes.ts:92-119, 259` разделить чтение бюджета по токену (`GET /api/public/budget/:token` — строго чистый `SELECT` без записи в БД) и фиксацию факта открытия пациентом (`POST /api/public/budget/:token/view` — идемпотентный `UPDATE portal_budget_tokens SET viewed_at = COALESCE(viewed_at, NOW()), status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END` + WS-уведомление куратору/врачу).
   - **Блокер 3 (2 рассинхронизированных теста):**
     - `apps/api/src/speech/tests/tunnel.test.ts:263`: обновить шпион с удалённого `console.error` на структурированный Pino-логгер (согласно закрытому `ROT-008`).
     - `apps/api/src/tests/routes/settingsHardening.test.ts:216`: изолировать сетевой сокет тестового принтера через локальный ephemeral `net.createServer` в `beforeEach`/`afterEach` (Мандат 8af — запрет зависимости тестов от живого внешнего оборудования).
3. **Пошаговая пофайловая фиксация (`git add <file1> <file2> ... && git commit`):** каждая из корзин W4-A..W4-D доводится до `tsc = 0`, прогоняется через `npm run check:ready` и фиксируется отдельным атомарным коммитом в `main` до начала глубинной перестройки оболочки из Части I.

---


---

## 📦 ЧАСТЬ I §1.1 — ИСТОРИЧЕСКИЙ ДИАГНОЗ AS-IS `main.tsx`/`AppShell` (L162–L181)

### 1.1. Диагноз корневой патологии (`main.tsx` + `AppShell.tsx` + `appRoutingHelpers.ts`) — почему это Гнилое Зерно №1

Инструментальное чтение трёх корневых файлов вскрывает архитектурную катастрофу, которую невозможно вылечить точечными подпорками:

1. **Монолитный условный свитч на 1370 строк при холодном старте ([main.tsx:337-1283](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L337-L1283)):**
   - В `main.tsx` вручную прописаны **18 гигантских веток `if / else if`** (`publicPortalRoute`, `cbctStudioRoute`, `cephStudioRoute`, `isPatientPresentationRoute`, `lounge`, `endo`, `perio`, `hygiene`, `orthopedics`, `surgery`, `ortho`, `waitlist`, `quick-booking`, `odontogram`, `cashbox`, `dms`, `loyalty`, `emr`, `payroll`, `chairside-hud`, `copilot-studio`, `rvg`, `hardware`, `settings`).
   - Если врач или администратор находится на `#settings`, `#cashbox`, `#payroll`, `#emr` или `#odontogram` и нажимает `F5` (или открывает закладку), `main.tsx` **вообще не монтирует `<AppShell />`**! Сотрудник оказывается заперт в полноэкранной модалке без левого сайдбара, без глобального поиска `Ctrl+K`, без верхней панели смены и без возможности вернуться в расписание иначе как правкой URL руками.
   - Прямо в боевом `main.tsx` без единой проверки `isDemoShowcaseMode()` зашиты фальшивые пациенты и суммы (прямое нарушение Мандата 8z):
     - [main.tsx:97](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L97): `const selectedPatientId = usePatientStore.getState().selectedPatientId || "demo-patient-1";`
     - [main.tsx:155-160](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L155-L160): `patientId="01a00000-0000-0000-0000-000000000001" patientName="Воронова Светлана Николаевна" medicalCardNumber="№ 4821-Л" initialPointsBalance={2500} currentInvoiceAmountKop={500000}`
     - [main.tsx:224-225](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L224-L225): `patientName={patientNameFromQuery || "Кузнецов М.П."} patientId="pat-36" activeTooth={toothFromQuery ?? 36}`
2. **Уничтожение рабочего стола в рантайме при смене хэша ([AppShell.tsx:113-180](file:///C:/Clinic_MVP/dental-crm/apps/web/src/AppShell.tsx#L113-L180) + [appRoutingHelpers.ts:32-227](file:///C:/Clinic_MVP/dental-crm/apps/web/src/appModules/appRoutingHelpers.ts#L32-L227)):**
   - В `appRoutingHelpers.ts` объявлен `STANDALONE_HASH_TOKENS` на **125 строк**, куда попали обычные рабочие разделы клиники: `"documents"`, `"warehouse"`, `"inventory"`, `"analytics"`, `"reports"`, `"leads"`, `"communications"`, `"pricelist"`, `"telephony"`, `"cashbox"`, `"odontogram"`, `"treatment-plan"`, `"payroll"`, `"access"`, `"staff"`.
   - В `AppShell.tsx:130` написано: `{!standalone && <DentalWorkspace />}`. Стоит любому компоненту (например, [PatientCardModal.tsx:279,285](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/PatientCardModal.tsx#L279-L285)) выполнить `window.location.hash = "#treatment-plan?..."` или `"#checkout?..."`, как `isStandaloneActive()` возвращает `true`, **React полностью уничтожает дерево `<DentalWorkspace />`** (сбрасывая скролл расписания, открытые фильтры, состояние вкладок визита!), а взамен всплывает один из **35 постоянно смонтированных `<Direct*Launcher />`** (`AppShell.tsx:143-177`), каждый из которых держит собственные `hashchange`/`popstate`/`CustomEvent` слушатели!
3. **Глобальный monkey-patch DOM-прототипов ([main.tsx:308-323](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L308-L323)) и дубль `<QueryClientProvider>`:**
   - Переопределение `Node.prototype.removeChild` и `Node.prototype.insertBefore` маскирует гонки между ручными манипуляциями DOM и React 19 Concurrent Reconciler, вызывая «призрачные» ноды, которые остаются висеть на экране после размонтирования компонентов.
   - `<QueryClientProvider client={denteQueryClient}>` обёрнут дважды: в `main.tsx:426` и повторно внутри `AppShell.tsx:125`.

---


---

## 📦 ЧАСТЬ II §2.1 — ИСТОРИЧЕСКИЙ ДИАГНОЗ AS-IS CSS-ВОЙНЫ (L354–L375)

### 2.1. Анатомия текущей CSS-войны в репозитории

Прямое чтение корневого входа [main.tsx:257-302](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L257-L302) и [AppShell.tsx:54](file:///C:/Clinic_MVP/dental-crm/apps/web/src/AppShell.tsx#L54), а также файлов токенов [tokens.css](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/tokens.css), [dente/tokens.css](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/modules/dente/tokens.css), [token-aliases.css](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/token-aliases.css), [canonicalButtons.css](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/canonicalButtons.css) и [theme.css](file:///C:/Clinic_MVP/dental-crm/apps/web/src/theme.css) выявляет **пять структурных патологий CSS-архитектуры**, из-за которых интерфейс систематически рассыпается между экранами и темами:

1. **Последовательный импорт 32+ глобальных CSS-файлов без `@layer` DAG:**
   - В `main.tsx` подряд подключаются десятки таблиц стилей (Tailwind v4 base + `tokens.css` + `dente/tokens.css` + `token-aliases.css` + `canonicalButtons.css` + `theme.css` + десятки доменных токенов и стилей модалок: `documentsThemeTokens.css`, `scheduleThemeTokens.css`, `inventoryThemeTokens.css`, `marketingThemeTokens.css`, `operationsThemeTokens.css`, `payoutThemeTokens.css`, `clinicalDiaryTokens.css`, `odontogramThemeTokens.css`, `egiszRemdThemeTokens.css`, `telegramMiniAppThemeTokens.css` и т.д.).
   - Поскольку отсутствуют явные каскадные слои CSS `@layer`, итоговый внешний вид кнопки или инпута определяется **случайным порядком инъекции бандла Vite** и войной специфичности селекторов.
2. **Тройное расщепление токенов и мутация палитрового имени `--teal` в не-тиловые цвета:**
   - В [dente/tokens.css:105-128](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/modules/dente/tokens.css#L105-L128) (Dark Mode) `--teal` становится `#2dd4bf`, тогда как `--primary` остаётся `#0f766e`.
   - Одновременно в [token-aliases.css](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/token-aliases.css) селекторы `:root[data-theme="dark"]` (специфичность `(0, 2, 0)`) конфликтуют с `[data-theme="dark"]` `(0, 1, 0)` в других файлах, из-за чего в одной карточке акцент остаётся `#2dd4bf`, а в соседней сбрасывается в `#0f766e` или дефолтный `light`.
   - Ещё тяжелее архитектурный абсурд в атмосферных темах [dente/tokens.css:397-755](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/modules/dente/tokens.css#L397-L755): в `sakura` (`:409`) `--teal` переопределён на розовый `#db2777`, в `cyber_xray` (`:625`) — на неоновый циан `#00f0ff`, в `warm_sand` (`:697`) — на коричнево-янтарный `#b45309`, в `ocean` (`:481`) — на голубой `#38bdf8`. Переменная с **физическим именем цвета** (`--teal`) мутирует в малиновый или коричневый! Любой компонент, написавший `var(--teal)` в ожидании клинического бирюзового цвета (например, маркер живого зуба или гигиены), непредсказуемо меняет медицинскую семантику при переключении темы.
   - Кроме того, [dente/tokens.css:73-100](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/modules/dente/tokens.css#L73-L100) подменяет глобальные переменные вида `--slate-800` и `--surface-900` с разными значениями между темами, но в Dark Mode (`:153-173`) `--slate-900` становится `var(--ink)` (почти белый!), а `--surface-900` становится `var(--paper)` (почти чёрный!). Имена с числовыми шкалами яркости перестают означать яркость.
3. **Катастрофа гибридного тач-моноблока в `canonicalButtons.css:194-201`:**
   - Глобальный медиа-запрос `@media (max-width: 768px), (pointer: coarse) { .dente-btn { height: 48px; min-height: 48px; } }` убивает всю плотность рабочего стола на современных клинических моноблоках и ноутбуках с Windows 11 Touchscreen (`1440×900` / `1920×1080`), у которых браузер Chromium сообщает `pointer: coarse` (или при наличии сенсорного экрана / стилуса).
   - В итоге врач за креслом на ПК получает **раздутые 48-пиксельные «детские подушки»** прямо в тулбарах, из-за чего кнопки сбиваются в две строки, а шапка ломает лимит высоты `<= 160px`.
4. **Грязные CSS-хаки через `!important` и селекторы по подстрокам классов:**
   - В [canonicalButtons.css:292-306](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/canonicalButtons.css#L292-L306) используется правило уровня `body:not(.odontogram-view) button[class*="bg-emerald-600"] { ... !important }`. Такой костыль скрывает реальные хардкодные Tailwind-цвета в TSX вместо их выкорчёвывания, ломается при добавлении любого нового утилитного класса и делает отладку невозможной.
5. **Утечка неканонических цветов и слепящих поверхностей в Dark Mode:**
   - В компонентах и таблицах стилей встречаются прямые Tailwind-палитры (`bg-rose-500/10`, `text-amber-600`, `bg-emerald-50`, `bg-white`, `border-slate-300`, синие рамки `#334155`), жёстко пришитые обводки рамок поверх рамок («матрёшка») и отсутствие гарантированной минимальной контрастности $\ge 4.5:1$ для вторичного текста (`--muted`).

---


---

## 📦 ЧАСТЬ III §3.1 — ИСТОРИЧЕСКИЙ ДИАГНОЗ AS-IS ПРОИЗВОДИТЕЛЬНОСТИ (L665–L678)

### 3.1. Диагноз текущих проблем производительности клиента

1. **Призрачный CSS-класс в `low-spec-hardware.css` vs `hardwareDetector.ts`:**
   - Детектор железа выставляет на `<html>` класс `.low-spec-mode` (или проверяется в CSS), тогда как в таблицах стилей встречались мёртвые правила под несуществующий `.low-end-hardware-mode`. Необходимо единое имя режима `data-hardware-tier="potato" | "standard"` + класс `.low-spec-mode` на `document.documentElement` из одного SSOT.
2. **Утечки Heap Memory сборщика/компилятора в `package.json`:**
   - В `apps/web/package.json:7-9` и `apps/api/package.json:12` выставлены `--max-old-space-size=8192` и `4096`. На офисных ПК клиники с **4 ГБ ОЗУ** попытка Node.js раздуть V8 heap до 4–8 ГБ вызывает лавинообразный своп на диск (thrashing) и зависание Windows 10/11. Требуется жёсткий потолок `<= 2048` МБ (`apps/api`, скрипты) и `<= 3072` МБ (сборка `@dental/web` на машине разработчика, `<= 1536` МБ в продакшен-сборке локального сервера клиники Electron).
3. **Неуправляемые гонки запросов (`useEffect` без `AbortController`) и кэш Cornerstone DICOM:**
   - Быстрое переключение пациентов/зубов/вкладок порождает параллельные `fetch()` без отмены предыдущих, что на слабом канале и 2-ядерном Celeron перегружает главный поток.
   - При просмотре срезов КТ (DICOM / Cornerstone3D) декодированные объёмы и кэш текстур WebGL остаются в RAM после закрытия вкладки снимков.
4. **Тяжёлые DOM-таблицы и рендеринг без виртуализации:**
   - Длинные списки пациентов (`2 000–10 000+` карточек), журнал смен, `FinanceLedger` и `DoctorPayrollReport` с сотнями начислений в месяц рендерят все `<tr>` в DOM одновременно + вешают `backdrop-filter: blur(12px)` на оверлеи и карточки, сажая софтварный GPU Intel HD Graphics до 5–10 FPS.

---


---

## 📦 ТОМ A §1.1–1.3 — ИСТОРИЧЕСКИЙ ДИАГНОЗ AS-IS `onRoute` / `FORCE RLS` (L988–L1117)

### 1.1. Вскрытие первопричины: почему глобальный `onRoute` — это бомба замедленного действия на пуле из 10 соединений

Откроем реальные боевые файлы и проследим жизненный цикл любого HTTP-запроса от сокета до диска 5400 RPM HDD:

1. **Жёсткий потолок пула соединений PostgreSQL 18:**
   - В [`hddPerformanceConfig.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/lib/hddPerformanceConfig.ts#L17-L29) константа `HDD_PG_POOL_CONFIG` задаёт `max: 10` соединений (`connectionTimeoutMillis: 15_000`), а `LOW_SPEC_PG_POOL_CONFIG` (`DENTE_LOW_SPEC=1`) сужает пул до **`max: 5` соединений** (`connectionTimeoutMillis: 20_000`).
   - В [`client.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/client.ts#L60-L78) `export const pool = new pg.Pool(...)` создаёт единственный пул на весь процесс Fastify, разделяемый между пользовательскими HTTP-запросами, WebSocket-хэндлерами и фоновыми демонами (`daemonScheduler`, ЕГИСЗ outbox, фискальная очередь ККТ, рассылки).
   - Это ограничение (`max: 10`) физически оправдано: на механическом HDD 5400 RPM запуск 40 параллельных бэкендов `postgres.exe` вызывает лавину случайных перемещений головок (seek storm), роняя пропускную способность диска с 90 МБ/с до <1.5 МБ/с.

2. **Что делает глобальный хук `onRoute` в [`lifecycleHooks.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/serverModules/lifecycleHooks.ts#L126-L157):**
   ```typescript
   // apps/api/src/serverModules/lifecycleHooks.ts:126-156 (ТЕКУЩИЙ ГНИЛОЙ ПАТТЕРН)
   app.addHook("onRoute", (routeOptions) => {
     if (routeOptions.websocket) return;
     const cfg = routeOptions.config as { tenantTxSelfManaged?: boolean } | undefined;
     if (cfg?.tenantTxSelfManaged) return;

     const origHandler = routeOptions.handler;
     if (typeof origHandler !== "function") return;

     routeOptions.handler = function wrappedTenantHandler(this, request, reply) {
       const tenantId = request.tenantId;
       if (!tenantId || !UUID_RE.test(tenantId)) {
         return origHandler.call(this, request, reply);
       }
       return withTenantCtx(tenantId, () =>
         Promise.resolve(origHandler.call(this, request, reply)),
       );
     };
   });
   ```
   Смотрим, во что превращается вызов `withTenantCtx(tenantId, fn)` в [`rls.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/rls.ts#L197-L238):
   - Открывается `dbRaw.transaction(async (tx) => ...)` — из `pg.Pool` захватывается и **монопольно удерживается** 1 из 10 физических TCP-коннектов к PostgreSQL.
   - На коннекте выполняются `BEGIN` + `SELECT set_config('app.current_tenant', $1, true)` + `SELECT set_config('app.superuser_bypass', 'off', true)`.
   - Транзакция остаётся открытой (`idle in transaction` во время любых асинхронных пауз Node.js!) на протяжении **всего времени выполнения `origHandler`**: пока рендерится JSON, пока читается файл с диска, пока идёт внешний HTTP `fetch()` к OpenAI/Gemini/Groq или пока клиент по медленному мобильному 3G выкачивает бинарный STL-скан челюсти!
   - В конце вызывается `COMMIT` (даже если это был чистый `GET /api/chairs`, не изменивший ни одного байта!).

3. **Как именно это взрывается в реальной клинике (3 конкретных боевых пробоя в текущем коде):**
   - **Пробой А — ИИ-маршруты держат открытую PG-транзакцию во время 20-секундного ожидания LLM:** В [`clinicalAiRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/ai/clinicalAiRoutes.ts#L142-L379) ВСЕ 6 маршрутов (`/api/clinical/ai/parse-dictation`, `/visit-note-draft`, `/visit-flow`, `/treatment-plan-personalize`, `/treatment-plan-validate-and-comment`, `/post-visit-personalize`) зарегистрированы **без** `config: { tenantTxSelfManaged: true }`. Когда 3 врача диктуют дневник приёма голосом, 3 соединения из 5 (в `LOW_SPEC`) или из 10 висят в состоянии `idle in transaction` по 10–25 секунд, удерживая снимок `xmin` (блокируя `VACUUM` мёртвых кортежей во всей БД!) и парализуя кассу на ресепшене.
   - **Пробой Б — Раздача локальных 3D-сканов и рентгенов внутри PG-транзакции:** В [`scansLocalStorageHandlers.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lab/scansLocalStorageHandlers.ts#L238-L279) `handleLocalStorageDownload` не имеет `tenantTxSelfManaged: true`, вообще не обращается к PostgreSQL (читает файл с диска через `fs.createReadStream(fullPath)`), но из-за `onRoute` захватывает транзакцию БД! Хуже того: Fastify `reply.send(stream)` возвращает управление из `origHandler` до завершения чтения потока или, при `await`, держит коннект открытым на всё время прокачки 80 МБ STL по Wi-Fi.
   - **Пробой В — Паразитный двойной SQL-раундтрип на вложенных `withTenantCtx`:** Хэндлеры, написанные добросовестно (например, [`diaryUpsertHandler.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/diary/crud/diaryUpsertHandler.ts#L73)), сами вызывают `withTenantCtx(orgCtx.organizationId, async (tx) => ...)` внутри уже открытой `onRoute`-транзакции. В [`rls.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/rls.ts#L204-L224) повторный вход в `withTenantCtx` обнаруживает `existingTx` в `transactionStorage`, но на **каждый** вложенный вызов гоняет лишний запрос в БД:
     ```sql
     SELECT current_setting('app.current_tenant', true) AS tenant,
            current_setting('app.superuser_bypass', true) AS bypass;
     ```
     В сложных пайплайнах (визит $\to$ прейскурант $\to$ списание BOM $\to$ счёт) эта перепроверка срабатывает по 3–5 раз за один HTTP-запрос!

---

### 1.2. Анатомия `FORCE ROW LEVEL SECURITY` + `AsyncLocalStorage` `db` Proxy: почему НЕЛЬЗЯ просто удалить `onRoute`

Если наивный исполнитель просто удалит блок `app.addHook("onRoute", ...)` из [`lifecycleHooks.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/serverModules/lifecycleHooks.ts#L126-L157), **клиника мгновенно ослепнет и упадёт**:

1. **Механика `FORCE ROW LEVEL SECURITY` в PostgreSQL 18:**
   - Приложение подключается к PostgreSQL под ролью `dental`, которая является владельцем (`OWNER`) всех таблиц схемы `public`.
   - По стандарту PostgreSQL владелец таблицы игнорирует `ENABLE ROW LEVEL SECURITY`, поэтому миграциями `0159` и `0160` на всех таблицах тенанта включён флаг **`FORCE ROW LEVEL SECURITY`** (`relforcerowsecurity = true`).
   - Каждая политика `tenant_isolation` проверяет:
     - `USING`: `organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid OR current_setting('app.superuser_bypass', true) = 'on'`
     - `WITH CHECK`: `organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid` (асимметрично: даже суперюзер-байпас не имеет права вставить или обновить строку без выставленного `app.current_tenant`!).

2. **Механика `db` Proxy в [`client.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/client.ts#L80-L135):**
   - В `client.ts` экспортируются три объекта: `pool`, `dbRaw = drizzle(pool, { schema })` и `db = new Proxy(dbRaw, ...)`.
   - Когда `transactionStorage.getStore()` возвращает активный `tx`, любой вызов `db.select(...)`, `db.insert(...)`, `db.execute(...)` прозрачно перенаправляется в этот `tx` (где уже выполнен `set_config('app.current_tenant', tenantId, true)`).
   - Когда `transactionStorage.getStore()` равен `undefined` (вне `withTenantCtx` / `withSuperuserBypass`), `db` Proxy делегирует вызов напрямую в `dbRaw`!
   - `dbRaw.select()` берёт случайное соединение из `pool` в автокоммит-режиме. В этом соединении `current_setting('app.current_tenant', true)` равен `''`, `NULLIF('', '')` даёт `NULL`, и условие `organization_id = NULL` вычисляется в `UNKNOWN` (false)!
   - **Катастрофический эффект:** Любой `GET`-хэндлер, использующий `await db.select().from(chairs)` без явной обёртки контекста тенанта, **не выбросит ошибку SQL**! Он молча вернёт `200 OK` с пустым массивом `[]`! Расписание покажет «0 кресел, 0 записей», картотека покажет «0 пациентов», а любая попытка `db.insert()` рухнет с `42501: new row violates row-level security policy for table ...`!

```mermaid
sequenceDiagram
    autonumber
    participant Client as Browser / Mobile App
    participant Hook as Fastify Route Factory
    participant ALS as AsyncLocalStorage (transactionStorage)
    participant Pool as pg.Pool (max=10 on HDD)
    participant PG as PostgreSQL 18 (FORCE RLS)

    Note over Client,PG: ❌ СТАРЫЙ ПОРОЧНЫЙ ПУТЬ (onRoute Global Write-TX)
    Client->>Hook: GET /api/clinical/ai/visit-flow (LLM 18 sec)
    Hook->>Pool: checkout client #1 + BEGIN + set_config(current_tenant)
    Hook->>ALS: run(tx)
    Hook-->>Hook: External HTTP fetch to LLM (18,000 ms!)
    Note right of Pool: Client #1 LOCKED "idle in transaction" for 18s!<br/>xmin horizon frozen -> VACUUM blocked!
    Hook->>Pool: COMMIT + release client #1
    Hook-->>Client: 200 OK

    Note over Client,PG: ✅ ЦЕЛЕВОЙ КАНОНИЧЕСКИЙ ПУТЬ (Typed Route Factories)
    Client->>Hook: defineAiRoute / defineStreamRoute
    Hook->>Hook: Phase 1: Auth + Active Session Cache Check (0ms RAM)
    Hook->>Pool: Phase 2: Read-Only Snapshot TX (<8ms) -> load patient context -> RELEASE!
    Hook-->>Hook: Phase 3: External LLM / File Stream (0 PG connections held!)
    Hook->>Pool: Phase 4 (if mutation): Short ACID Write TX (<12ms) -> COMMIT + RELEASE!
    Hook-->>Client: 200 OK
```

---

### 1.3. Смертельная ловушка двойного `withTenantCtx` и фальшивого `200 OK` при откате `withSavepoint` (Реальная находка в `diaryUpsertHandler.ts`)

При чтении [`diaryUpsertHandler.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/diary/crud/diaryUpsertHandler.ts#L70-L135) и [`saveOrSignDiaryTx.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/diary/crud/saveOrSignDiaryTx.ts#L50-L250) обнаружен **критический дефект потери клинических данных врача**, порождённый непониманием того, как работают `withSavepoint` и вложенный `withTenantCtx`:

1. В [`saveOrSignDiaryTx.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/diary/crud/saveOrSignDiaryTx.ts#L248) вся функция `executeSaveOrSignDiaryTx` целиком обёрнута в `withSavepoint(tx, async (sp) => { ... })`:
   - Внутри `sp` сначала вставляется или обновляется черновик `visitDiaries` (строки 78–137).
   - Затем, если `data.signNow === true`, вызывается `signVisitDiaryInDb` (строки 171–204).
   - Если списание со склада кидает ошибку нехватки остатка, строка 196 выбрасывает `throw new DiarySigningError("InsufficientStock", ...)`.
2. Что происходит при выбросе `DiarySigningError` из `withSavepoint`?
   - `tx.transaction()` в Drizzle выполняет **`ROLLBACK TO SAVEPOINT`** — откатывая **и подпись, и само сохранение текста дневника `visitDiaries`**, набранного врачом!
   - Исключение летит наружу из `withTenantCtx` в [`diaryUpsertHandler.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/diary/crud/diaryUpsertHandler.ts#L73-L133).
3. А теперь смотрим строки 123–133 в [`diaryUpsertHandler.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/diary/crud/diaryUpsertHandler.ts#L123-L133):
   ```typescript
   // apps/api/src/routes/diary/crud/diaryUpsertHandler.ts:123-133 — КАТАСТРОФА!
   } catch (err: unknown) {
     if (err instanceof DiarySigningError) {
       if (err.code === "InsufficientStock") {
         return reply.code(200).send({
           success: true,
           id: data.visitId, // <-- ПОДДЕЛЬНЫЙ ID ВИЗИТА ВМЕСТО ОТКАЧЕННОГО DIARY ID!
           stockOverdraftWarning: true,
           details: err.details,
           message: "Дневник приёма сохранён. Недостающие материалы списаны в мягкий овердрафт склада.",
         });
       }
   ```
   **Клинический ужас:** Транзакция **откатила** дневник приёма в PostgreSQL (в таблице `visit_diaries` записи НЕТ!), но хэндлер перехватил ошибку снаружи транзакции, подсунул `data.visitId` вместо `diaryId` и соврал врачу `200 OK: «Дневник приёма сохранён»`! Врач закрывает вкладку, уверенный, что 20 минут надиктованного текста сохранены, а в базе — ноль! Более того, по Мандату 8v/8aa склад вообще не имеет права бросать `InsufficientStock` при сохранении/подписании дневника — списание обязано уходить в мягкий овердрафт (`quantity < 0`) внутри той же транзакции без отката!

**Правильный архитектурный закон Savepoint'ов:**
- Если вторичный побочный шаг (например, внешнее логирование или неблокирующее действие) оборачивается в `withSavepoint`, `try / catch` ОБЯЗАН стоять **внутри родительской транзакции вокруг `withSavepoint`**, чтобы перехватить откат только дочернего savepoint'а, а основную запись (`visit_diaries`) закоммитить честно!
- А для списания материалов по техкарте при подписании дневника `signVisitDiaryInDb` вообще НЕ должен выбрасывать `InsufficientStock`: он обязан фиксировать `stockOverdraftWarning: true` в возвращаемом DTO и коммитить и дневник, и отрицательный остаток склада в одной неделимой ACID-транзакции.

---


---

## 📦 ТОМ A §1.5 — ПОШАГОВЫЙ ПРОТОКОЛ МИГРАЦИИ ВОЛН 1.1–1.3 (L1465–L1482)

### 1.5. Пошаговый протокол бесконфликтной миграции с `onRoute` на Фабрики Маршрутов

Поскольку `config: { tenantTxSelfManaged: true }` **уже поддерживается** в [`lifecycleHooks.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/serverModules/lifecycleHooks.ts#L130-L133), миграция выполняется **подоменно, с нулевым простоем и без единого большого взрыва**:

1. **Волна 1.1 (Немедленная разгрузка пула соединений — P0):** Перевод на `defineStreamRoute` всех маршрутов с долгим I/O, которые сейчас держат открытую PG-транзакцию в `onRoute`:
   - Все 6 LLM-маршрутов в [`clinicalAiRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/ai/clinicalAiRoutes.ts#L142-L379) (`parse-dictation`, `visit-note-draft`, `visit-flow`, `treatment-plan-personalize`, `treatment-plan-validate-and-comment`, `post-visit-personalize`);
   - Потоковая отдача и загрузка локальных сканов в [`scansLocalStorageHandlers.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lab/scansLocalStorageHandlers.ts#L168-L279), `attachments`, `intraoralScans`, `dicomwebConnector`;
   - Экспорт/импорт файлов (`export.ts`, `commerceMl.ts`, `smartImports.ts`, `speech`, `ingestion`);
   - Фоновые проверки внешних каналов (`channelOverview`, `systemHealthHandlers`, сетевые пинги ККТ и LAN).
2. **Волна 1.2 (Починка сломанных вложенных Savepoint'ов и двойных `withTenantCtx`):**
   - В [`saveOrSignDiaryTx.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/diary/crud/saveOrSignDiaryTx.ts#L171-L249) и [`diaryUpsertHandler.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/diary/crud/diaryUpsertHandler.ts#L73-L133): убрать обёртку всего сохранения дневника в откатывающийся `withSavepoint` при нехватке склада; перевести списание техкарты на безусловный Soft Negative Stock внутри одной транзакции `defineTenantMutation`, возвращая настоящий `result.diaryId`!
   - Прогнать поиск `git grep -n "withSavepoint"` и `git grep -n "withTenantCtx"` по `apps/api/src/routes/**`: везде, где маршрут переведён на `defineTenantMutation` / `defineTenantQuery`, внутренние сервисы принимают явный `tx: DbTransaction` первым аргументом вместо повторного вызова `withTenantCtx`.
3. **Волна 1.3 (Перевод остальных маршрутов по 14 доменам и демонтаж `onRoute`):**
   - После перевода всех маршрутов `apps/api/src/routes/**` на 5 фабрик добавляется прекоммит-проверка `scripts/check-route-factories.mjs`, запрещающая сырые `app.get/post/put/patch/delete` вне `routeFactories.ts`.
   - Глобальный хук `onRoute` в [`lifecycleHooks.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/serverModules/lifecycleHooks.ts#L126-L157) удаляется окончательно, а в `client.ts` включается жёсткий `UnscopedTenantDbAccessError`.

---


---

## 📦 ТОМ A §2.1 — ИСТОРИЧЕСКИЙ ДИАГНОЗ AS-IS AUTH/PERIMETER (L1496–L1509)

### 2.1. Доказанные дыры текущего периметра (по прямому чтению `accessGuard.ts` и `identity.ts`)

1. **`requireClinicalReadAccess` (`accessGuard.ts:194-246`) и `requireClinicalMutationAccess` (`:80-132`) не проверяют `verifyActiveStaffSession`:**
   - Оба гарда проверяют `identity.verified && identity.organizationId && (identity.userId || identity.role)` и сразу пускают запрос.
   - Условие `|| identity.role` пропускает запрос с одним токеном кабинета (`role: "clinic"`, `userId: null`) даже без входа сотрудника, а главное — **уволенный сотрудник или украденный планшет после отзыва `users.current_session_id` продолжает проходить во все маршруты, использующие эти два гарда**, в отличие от `requireResolvedStaffOrAdminOrganizationId` (`:279-330`), где `verifyActiveStaffSession` вызывается!
2. **Внутренний обход `verifyActiveStaffSession` (`identity.ts:230-260, 323-372`):**
   - Когда `sessionId === null`, при любом сбое БД в `namedDevelopmentModeActive()` строка `identity.ts:363-369` логирует предупреждение и возвращает `true` (fail-open).
   - Когда `sessionId` передан, КАЖДЫЙ запрос на `requireStaffIdentity` / `requireResolvedStaffOrAdminOrganizationId` лезет в PostgreSQL `SELECT current_session_id FROM users` (`identity.ts:291-310`), создавая лишние SQL-обращения к диску.
3. **Половинчатая изоляция и ошибки в маршрутах вне Волны 3 (`GLOBAL_ARCHITECTURAL_PROBLEMS.md §15`):**
   - `clinicalAiRoutes.ts` (3 LLM-роута без `organizationId` + `parse-dictation` выполняет мутацию под `ReadAccess`);
   - `scansLocalStorageHandlers.ts` (ручной парсинг `getRequestIdentity` в обход единого контекста + стриминг внутри `onRoute` TX);
   - `scheduleAuthGuard.ts`, `appointmentsStatusRoutes.ts:235`, `communicationReceipts.ts:94,131`;
   - Дыры `unverifiedOrganizationUsable` в `tokenSignerAndVerifier.ts` вне `app.inject()` синтетических тестов.


---

## 📦 ТОМ B §1.1 — ИСТОРИЧЕСКИЙ ДИАГНОЗ AS-IS БЭКАПА (L1609–L1644)

### 1.1. Вскрытие катастрофы текущего бэкапа (`tenantSnapshotSerializer.ts` + `restoreDisasterRecovery.ts`)

Прямое чтение [`tenantSnapshotSerializer.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/backup/tenantSnapshotSerializer.ts#L1-L623) и [`restoreDisasterRecovery.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/scripts/restoreDisasterRecovery.ts#L1-L616) вскрывает **6 фатальных архитектурных дефектов класса Sev-0 (гарантированная потеря бизнеса клиники при аварии диска)**:

1. **Потеря ~80% таблиц базы данных при создании бэкапа!**
   - В [`tenantSnapshotSerializer.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/backup/tenantSnapshotSerializer.ts#L130-L537) массив таблиц забит руками (`emitTableChunked("clinics", ...)`, `emitTableChunked("users", ...)` и т.д.) и включает **всего 39 таблиц** (плюс строку `organizations` = 40 сущностей из ~219 таблиц схемы!).
   - При восстановлении из такого «Disaster Recovery» бэкапа клиника **безвозвратно теряет**:
     - Все позиции новых 3-уровневых планов лечения (`treatment_plan_items_new`, `treatment_plan_stages`) — остаются пустые заголовки планов без единого зуба и цены!
     - Все кассовые ящики, кассовые смены и ордера РКО/ПКО (`cash_boxes`, `cash_box_shifts`, `cash_operations`, `cash_expense_reasons`)!
     - Все позиции счетов (`invoice_items` — миграция `0244`, без которой счета превращаются в пустые оболочки!), договоры и графики рассрочек (`installment_contracts`, `installment_tranches`)!
     - Все семейные балансы и авансовые депозиты пациентов (`family_groups`, `advance_deposit_taggings`, `patient_bonus_balances`, `bonus_transactions`, `referrals_and_certificates`)!
     - Все складские партии FEFO, техкарты процедур и маркировку МДЛП (`warehouses`, `stock_batches`, `procedure_tech_cards`, `procedure_tech_card_items`, `treatment_consumables`, `mdlp_items`)!
     - Всю реляционную пародонтограмму (`periodontogram_snapshots`, `periodontogram_teeth`, `periodontogram_sites`), ортодонтические карты, рецепты, гарантийные сроки (`warranties`), расчётные листки зарплаты врачей (`doctor_payroll_statements`, `pricelist_doctor_payrolls`), интраоральные 3D-сканы и чаты с пациентами!

2. **Тотальный локаут всего персонала клиники после восстановления (`users` без хэшей паролей и PIN-кодов):**
   - В [`tenantSnapshotSerializer.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/backup/tenantSnapshotSerializer.ts#L155-L172) выгрузка таблицы `users` намеренно перечисляет урезанный `select({ id, organizationId, fullName, role, ... })`, **пропуская `passwordHash` и `pinCodeHash`**, а в строке `144` выгрузка `organizations` **пропускает `loginId` и `passwordHash` организации**!
   - Последствие: когда у клиники сгорает ноутбук и владелец разворачивает зашифрованный AES-256-GCM бэкап со своим мастер-ключом на новом ПК, либо `INSERT INTO organizations / users` падает по `NOT NULL` на `password_hash`, либо **ни один врач, администратор и сам владелец не могут войти в систему**! Бэкап уже зашифрован `AES-256-GCM` (`DENTETB1`/`DENTETB2`) — вырезать из Disaster Recovery дампа захэшированные bcrypt/argon2 учётные записи означает сделать DR-бэкап непригодным для восстановления! (Опция обезличивания нужна только для отдельного режима `--sanitize-for-support`, но НИКОГДА не для боевого ночного DR-бэкапа!).

3. **Недетерминированный скан кучи (`OFFSET` без `ORDER BY`) и разрыв целостности снимка (`READ COMMITTED`):**
   - В [`tenantSnapshotSerializer.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/backup/tenantSnapshotSerializer.ts#L120-L128) функция `emitChunkedQuery` делает `queryFactory(CHUNK_SIZE, offset)` (`.limit(500).offset(offset)`) **без единого `.orderBy(...)`**!
   - В PostgreSQL порядок строк `SELECT ... LIMIT 500 OFFSET 500` без `ORDER BY` зависит от текущего физического расположения страниц кучи и синхронизированных seqscan'ов (`synchronize_seqscans = on`). Если во время фонового бэкапа врач обновляет карту пациента (HOT/non-HOT tuple relocation в конец файла таблицы на диске), одна и та же строка либо **пропускается вообще**, либо **попадает в два чанка подряд** (ломая `PRIMARY KEY` при восстановлении)!
   - Кроме того, `OFFSET 100000 LIMIT 500` заставляет 5400 RPM HDD на каждом из 200 шагов заново вычитывать с начала все 100 000 строк ($O(N^2)$ деградация I/O!), удерживая соединение из основного 10-слотового HTTP-пула в `withTenantCtx`.
   - А поскольку уровень изоляции в `withTenantCtx` — `READ COMMITTED`, таблица `patients` дампится в момент $T_0$, а таблица `payments` — в момент $T_0 + 45\text{ с}$, когда уже создан новый пациент и его платёж! При восстановлении `payments.patient_id` ссылается на несуществующего в дампе пациента и взрывается с `23503: insert or update on table "payments" violates foreign key constraint`!

4. **Гарантированный краш `restoreDisasterRecovery.ts` по `ERR_STRING_TOO_LONG` / V8 Heap OOM на 4 ГБ ОЗУ:**
   - Смотрим строки 307–309 в [`restoreDisasterRecovery.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/scripts/restoreDisasterRecovery.ts#L307-L309):
     ```typescript
     // apps/api/src/scripts/restoreDisasterRecovery.ts:307-309 — ГАРАНТИРОВАННЫЙ OOM!
     const contentStr = await fsPromises.readFile(sqlFilePath, "utf8");
     const parsedSnapshot = JSON.parse(contentStr) as Record<string, unknown>;
     ```
   - Дамп клиники за 2 года работы (дневники приёма, история аудита, чаты, одонтограммы, логи коммуникаций) в распакованном JSON весит 600 МБ – 1.8 ГБ. В V8 строка UTF-16 (`contentStr`) на 600 МБ UTF-8 занимает ~1.1 ГБ, плюс дерево объектов `JSON.parse(contentStr)` занимает ещё ~2.5–3.2 ГБ кучи (или падает на лимите строки V8 `0x1fffffe8` $\approx 512\text{ МБ}$ с фатальным `ERR_STRING_TOO_LONG`)! На машине с 4 ГБ ОЗУ скрипт аварийного восстановления физически не способен поднять реальную клинику!
   - Вдобавок строки 470–519 в [`restoreDisasterRecovery.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/scripts/restoreDisasterRecovery.ts#L470-L519) вставляют записи **по одной строке за запрос** (`for (const row of tableRows) { await client.query('INSERT ...') }`): на 300 000 строк это 300 000 последовательных сетевых вызовов к PostgreSQL ($\approx 25$ минут треска диска).

---


---

## 📦 ТОМ B §1.6.1 — ИСТОРИЧЕСКИЙ ДИАГНОЗ AS-IS ПАРСЕРОВ (L1927–L1936)

#### 1.6.1. Вскрытие первопричины фриза Event Loop и OOM при импорте прайсов и баз конкурентов

Смотрим реальный код парсеров импорта документов:
- В [`zipReader.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ingestion/docExtractor/zipReader.ts#L123-L278) синхронная функция `readZipEntries(buffer)` принимает **весь ZIP-файл в `Buffer`**, синхронно в главном потоке Node.js гоняет `zlib.inflateRawSync(compressedSlice)` для каждого файла внутри архива и складывает распакованные `Buffer` в память!
- При этом в том же файле [`zipReader.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ingestion/docExtractor/zipReader.ts#L291-L378) **УЖЕ написана** асинхронная функция `readZipEntriesAsync` на базе установленного в проекте пакета `yauzl` (`lazyEntries: true`), НО:
  1) Ни [`spreadsheet.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/parsers/spreadsheet.ts#L185) (строки 185 и 326), ни [`officeParsers.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ingestion/docExtractor/officeParsers.ts#L81) (строки 81, 144, 185, 208), ни [`extractorPipeline.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ingestion/docExtractor/extractorPipeline.ts#L202) (строки 202, 586) её **даже не вызывают** — все они продолжают дергать блокирующий `readZipEntries`!
  2) Сама `readZipEntriesAsync` в строках 348–359 всё равно делает `chunks.push(chunk)` и собирает `Buffer.concat(chunks)` в ОЗУ для каждого XML-листа!
- В [`spreadsheet.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/parsers/spreadsheet.ts#L76-L288) выгруженный из мигрируемой клиники `patients_export.xlsx` (где `xl/worksheets/sheet1.xml` легко весит 120–250 МБ на 80 000 пациентов/визитов!) конвертируется целиком в гигантскую строку `.toString("utf8")` и скармливается регулярным выражениям с жадным/ленивым квантификатором `xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)` и `cellXml.match(...)`!
  - На 150 МБ XML-файле это блокирует весь Event Loop Fastify на **8–14 секунд кряду** (все запросы всех врачей и вебсокеты замирают!), раздувая кучу V8 на **900+ МБ** из-за миллионов промежуточных подстрок RegExp!


---

## 📦 ТОМ B §2.1 — ИСТОРИЧЕСКИЙ ДИАГНОЗ AS-IS LAN/ОФЛАЙН (L2115–L2127)

### 2.1. Доказанные дефекты сети и офлайна (по чтению `lanNetwork.ts` и `SYSTEMIC_ROT_RATCHET.md`)

1. **`lanNetwork.ts:140, 204-210` (Утечка `usedPairingNonces`):** `usedPairingNonces = new Set<string>()` растёт без границ и никогда не чистится функцией `purgeExpiredPairingNonces()`. Решение: перевод на `BoundedTtlMap<string, true>({ maxEntries: 4096, defaultTtlMs: 15 * 60 * 1000 })`.
2. **`lanNetwork.ts:525` (`sessionId: paired_${Date.now()}`):** при спаривании планшета по QR-коду выдаётся `staffToken` с синтетическим `sessionId`, который НЕ записан в `users.currentSessionId` в БД — при следующем же запросе через `verifyActiveStaffSession` (`identity.ts:279-319`) такой планшет получит `401 invalid_session`!
   - **Решение:** при привязке конкретного `matchedUser` (и отсутствии явного конфликта запрета мульти-устройств) либо обновлять `users.currentSessionId` / создавать запись в `staff_device_sessions` (для поддержки одновременной работы врача с ПК кабинета и планшета у кресла!), либо выдавать при спаривании доверенный `clinicToken` + переходить на стандартный PIN-вход врача на планшете с честной выдачей `staffToken`!
3. **Замыкание 3-уровневого Auto-Discovery без IT-админа:**
   - **Уровень 1 (`bonjour-service` mDNS `_dente._tcp.local`):** сервер клиники анонсирует себя строго на реальных физических интерфейсах RFC1918 (Ethernet/Wi-Fi), игнорируя виртуальные адаптеры WSL, Hyper-V, Docker, VPN.
   - **Уровень 2 (Единый UDP-мультиплексор порта `4101`):** устранение двойного `EADDRINUSE` bind на сокете.
   - **Уровень 3 (`/24` HTTP Probe + Diagnostic Hotspot Guide):** на сетях с роутером в режиме `AP Client Isolation` или Windows `Public Network Firewall` (где mDNS и UDP зарезаны) визард `LanQrConnectionModal` автоматически сканирует `/24` подсеть с `concurrency = 16` по `GET /api/network/ping` или предлагает включение встроенного Windows Mobile Hotspot в 1 шаг.
4. **Устранение чека `check:fetch-response` и фейковых индикаторов статуса:**
   - Вычистить 8 прямых `await res.json()` в `LanMeshGuide.tsx`, `chunkedImagingUpload.ts`, `lanConnectionHelpers.ts` через канонический анпакер конверта `json?.data ?? json`.
   - `StatusBlockOfflineSync` в шапке обязан показывать **реальную** телеметрию (`В сети LAN 12 мс` / `Офлайн: 3 в очереди` / сбой `503`), НИКОГДА не зашивая фейковое подключение к `127.0.0.1:5432`.


---

## 📦 ТОМ В §12.1 — ИСТОРИЧЕСКИЙ ДИАГНОЗ AS-IS ELECTRON/APK (L2214–L2228)

### 12.1. Диагноз текущей бутафории в `electron/` и мобильной сборке

Прямая проверка [electron/package.json:1-24](file:///C:/Clinic_MVP/dental-crm/electron/package.json#L1-L24) и [electron/main.cjs:1-220, 3090-3400](file:///C:/Clinic_MVP/dental-crm/electron/main.cjs#L1-L220) показала, почему текущий Desktop-контур нельзя отдавать клинике:

1. **`electron/package.json` вообще не содержит `electron` и `electron-builder`:** ни `npm run dist`, ни упаковка `.exe`-инсталлятора NSIS не могут быть собраны из-за отсутствия самих зависимостей и конфигурации сборки ресурсов (`extraResources` для PG18/API/Web dist).
2. **Монолит `electron/main.cjs` на `4151` строку с прямым враньём железа и путей:**
   - **Ложь о кассе ККТ ([electron/main.cjs:195-210](file:///C:/Clinic_MVP/dental-crm/electron/main.cjs#L195-L210)):** `checkKktStatusTcpSocket` открывает TCP-соединение к порту, **тут же вызывает `socket.destroy()` не отправив ни одного байта**, и возвращает захардкоженный успех `{ online: true, paperOk: true, coverClosed: true, fnPresent: true, fnFiscalized: true, firmwareVersion: "АТОЛ TCP Ready" }`! При обрыве ленты или открытой крышке касса покажет «всё ОК»!
   - **Статичный мок визиографов ([electron/main.cjs:69-168](file:///C:/Clinic_MVP/dental-crm/electron/main.cjs#L69-L168)):** `getTwainDevices()` возвращает жёсткий массив из 16 выдуманных устройств с `connected: false`, не опрашивая ни Windows WIA (`wiaaut.dll`), ни реестр установленных драйверов TWAIN (`C:\Windows\twain_32`), ни физические PnP-устройства USB!
   - **Поломка `file://` ([electron/main.cjs:3114-3116](file:///C:/Clinic_MVP/dental-crm/electron/main.cjs#L3114-L3116)):** при загрузке фронта вызывается `mainWindow.loadFile(distIndex)`. В режиме `file://` относительные запросы `fetch("/api/...")` улетают в `file:///C:/api/...`, а Service Worker офлайна вообще запрещён браузерной политикой безопасности!
   - **Ложь о локальной БД ([electron/main.cjs:3349-3371](file:///C:/Clinic_MVP/dental-crm/electron/main.cjs#L3349-L3371)):** `getLocalServerStatus` возвращает хардкодные `"mode": "sqlite_standalone"` и `pendingMutationsCount: 0`, хотя в корневом `package.json` подключён `"embedded-postgres"`, а проект работает строго на PostgreSQL 18.
   - **Пустые `catch {}` (`:3190, 3289`):** подавляют ошибки запуска без логирования.
3. **Мобильный APK-контур:** в корне/вебе висят два конфликтующих `capacitor.config.ts`, отсутствуют установленные `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, плагины локального хранения/биометрии/камеры (для фотопротокола прямо из кресла) и скрипты сборки подписанного `.apk`.

---


---

## 📦 ЧАСТЬ XIV §14.2 — ТАБЛИЦА ЗАКРЫТЫХ ВОЛН 0–6 И ПЕРЕНОС ВОЛНЫ 7 В `B7` (L2317–L2331)

### 14.2. Полная таблица волн 0 → 7

| Волна | Цель волны и приоритет | Состав воркеров (`<= 3` в волне, строгий скоуп файлов) | Exit Criteria (Машинные гейты DoD) |
|---|---|---|---|
| **Волна 0** *(P0 Unblock)* ✅ **DONE** | Хирургическая разборка `648` грязных путей worktree в 4 чистых коммита в `main`, закрытие 2 падений `pre-commit` и 2 тестов | **L1 + стабилизация:** `check:fetch-response`, `logsDeleteRoute.ts`, `publicBudgetRoutes.ts`, W4-A..W4-D | Коммиты: `1f51f8b0f7`, `cafa05ed7b`/`7f278ecae4`, `58aecfe055`, `dd0c91d5ce` |
| **Волна 1** *(P0–P1 Backend Hardening)* ✅ **DONE** | Безопасный потоковый бэкап всех 196 живых таблиц, закрытие дыр Auth/`accessGuard`/`onRoute` TX, снос 24 мёртвых таблиц БД + DDL `salary_price_kopecks` | **W1-A (Backup & Streaming) ✅ `7c9b5693cc`**<br>**W1-B (Auth/Doors/24 Dead Tables) ✅ `58aecfe055`**<br>**W1-B2 (`onRoute` + `routeFactories` + Perimeter) ✅ `48a091d668`**<br>**W1-B3 (`onRoute` P1/P2 Routes) ✅ `f76b152be1`, `71e79160dc`, `e7e0889eec`**<br>**W1-C (`salary_price_kopecks` + `ROT-015`) ✅ `7c49ceecda`** | `7c9b5693cc`, `58aecfe055`, `48a091d668`, `f76b152be1`, `71e79160dc`, `e7e0889eec`, `7c49ceecda` приняты (`backupSchemaParity 3/3` PASS) |
| **Волна 2** *(P1 Financial-Clinical Loop & Sync)* ✅ **DONE** | Сквозной финансовый конвейер (IDENT 3 модели, откат `treatment_items` при 100% возврате, per-tooth batch импланты, `tx.update` батчи) + Единая IndexedDB Offline Queue + LAN Auto-Discovery | **W2-A (Ledger/IDENT/Implant) ✅ `58aecfe055`, `a3a95b3736`, `dd0c91d5ce`**<br>**W2-A2 (`planCompletion`/`planLedgerSync` `VALUES` + audit) ✅ `3fcd884bdd`**<br>**W2-B (LAN Discovery, 1 IDB Outbox SSOT v4, `4MB/1x`, `0306_sync_tombstones`, keyset pull) ✅ `cafa05ed7b`, `7f278ecae4`, `0ade4a6c12`, `f76b152be1`** | Все подволны W2 приняты Zero-Trust (`api/web tsc=0`, `14/14` sync PASS) |
| **Волна 3** *(P1 Frontend Shell, State & CSS DAG)* ✅ **DONE** | Снос 35 `<Direct*Launcher />` и `isStandaloneActive()`, внедрение 3-Shell Declarative Router, `AppTopBar <= 48px`, `clinicEventBus`, 6-слойный CSS DAG, фикс `(pointer: coarse)` и `.low-spec-mode` | **W3-A & W3-B ✅ `293bcdb686`** (`routeResolver`, `WorkspaceStudioOverlayHost`, `clinicEventBus`, `AppTopBar`, 35 `Direct*Launcher` deleted)<br>**W3-C ✅ `dd0c91d5ce`** (6-layer CSS DAG, `.low-spec-mode`, 1 Shift SSOT) | Приняты (`docs/proofs/wave5-router-shell/` & `docs/proofs/part11-lowspec-css-svg/`) |
| **Волна 4** *(P1–P2 Chairside, Matryoshka Purge & Odontogram)* ✅ **DONE** | Перестройка `VisitEmkTab`/`EmkToolbar`, снос Матрёшек `PatientCardModal` и `MedicalRecordStudioModal`, разбор `ChairsideSurgeryHubModal`, финишные SVG `#id` Wheeler и 91 дефект одонтограммы | **W4-A (`EmkToolbar` / Visit) ✅ `293bcdb686`**<br>**W4-B (`SurgeryHub` & `Cashbox`) ✅ `a3a95b3736`**<br>**W4-C (Wheeler `useId()` `#id`, 91 дефект `createPortal`) ✅ `dd0c91d5ce`, `0ade4a6c12`, `43376f4702`**<br>**W4-B2 (`PatientCard` Flat-Stack + Drawer + `cbctCanvasCapture`) ✅ `41114dddab`, `e7e0889eec`, `64a45cd4aa`** | Приняты (8x `wave6-patient-flat-stack` + 4x `wave6_91_defects` PNG 4-State Proof осмотрены лично) |
| **Волна 5** *(P2 Solo-Mode, 12-Role RBAC, Mobile HIG & AI Copilot)* ✅ **DONE** | Закрытие дыр Solo-режима и RBAC 12 ролей, уплотнение мобильной повестки (`<=2` полос), `PatientCardModalHeader`, рефакторинг `CopilotStudioModal` и Gemini-голос | **W5-A & W5-B ✅ `4504925bb2` + `28faf7b90a` + `b7ebd3a4b1`**<br>**W5-C ✅ `eb2eba000e`** (`CopilotStudioModal`, `staffToken`, Gemini voice) | Приняты (4-State PNG проверены лично через `read_file`) |
| **Волна 6** *(P2 Native Desktop EXE + Android APK)* ✅ **DONE** | Реальная упаковка Windows `.exe` (`electron-builder` + HTTP loopback + честные драйверы ККТ/WIA) и Android Capacitor (`@capacitor/*` v8 + `CHANGE_WIFI_MULTICAST_STATE` + LAN `apiAuthFetch`) | **W6-A (Electron Desktop) ✅ `a70806082a`** (16 CJS-модулей, loopback `127.0.0.1`, честный ATOL/Shtrikh-M ККТ, TWAIN/WIA/HotFolder, `30/30` PASS)<br>**W6-B (Capacitor Android + LAN Auth) ✅ `dd0c91d5ce` + Wave 6-B финализация** (JDK 17+ / `ANDROID_HOME` отсутствуют на хосте — `.apk` билд делегируется в CI) | Приняты Zero-Trust (`build:mobile`, `sync-mobile`, `build:pwa`, `6/6` `apiAuthFetch` PASS) |
| **Волна 7** *(P3 Final Hygiene, Routes Pruning & DDL Squash)* ⏭️ **DEFERRED (P3)** | Схлопывание ~645 неиспользуемых/алиасных API роутов, снос лишних скриптов, сквош 289+ миграций в baseline 1.0, финальный 40-экранный аудит + full `tsc` | **W7-A & W7-B ⏳ P3** | Строго после закрытия Волн 1–6 |

---

