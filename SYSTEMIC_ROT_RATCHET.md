# 🚨 SYSTEMIC ROT RATCHET — ЖИВОЙ РЕЕСТР СИСТЕМНОЙ ГНИЛИ 🚨

> СТАТУС ДОКУМЕНТА: БОЕВОЙ РЕЕСТР. Каждый агент и субагент ОБЯЗАН свериться с этим файлом перед работой.
> Единый Диспетчер: [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | Стратегия Будущего (`PILOT-0 → Horizon v4`): [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) | Реестр 36 мин: [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md)
> Починил пункт → лично обнови статус (✅ FIXED + дата + коммит + инструментальное доказательство).
> Нашёл новую гниль → впиши сюда.
> Последнее обновление: **2026-12-14** (`HEAD = 6f4148b65e`, `321` Drizzle / `322` PG18 таблиц / `DDL 0344` в `main` (`W18` закрыт!) / `20 962+` тестов / `services/**+lib/** = 0` / `check:backend-rot 24/24 = 0` / `MINE-37..43` зафиксированы / `api tsc = 0`). `16` завершённых исторических планов `v1/v2` — в `_archive/` ([`README_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/README_ARCHIVE.md)); 65-волновой мастер-план (13 томов `08A..08M`): [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md), обойма Hydrogen (`H-1..H-46`): [`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md). В этом файле хранятся только активные `🔒` Claim-замки и незакрытый технический долг.
> ⚠️ **`ROT-016` (P0):** на `2026-12-14` в worktree `677` незакоммиченных путей (`39` untracked) от 6 активных замков — сдавать L1 пофайлово по мере закрытия.

> 📦 **АРХИВ ЗАКРЫТЫХ ОТЧЁТОВ:** Все закрытые `Claim`-замки (`до 08.12.2026`, в т.ч. `Horizon-Sapper-Batch13`), закрытые пункты `ROT-001/003/004/005/006/012/013/014` и отчёты разделов `## 9..36` перенесены 1:1 без сокращений в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md). В рутинной работе архив **НЕ читать** (Закон №0 `1..EOF` на него НЕ распространяется) — открывать только для исторической справки.
---

## 🔒 АКТИВНЫЕ CLAIM-ЗАМКИ (`2026-12-14`, 3 активных Neon + 4 на паузе Hydrogen)

- 🔒 `[Neon-OmniOffline-W21-DDL0345-MobileBrowserExeSync]` (`834b22a9`) — `W21` + `HYB-05` (`DDL 0345`, `syncEngine` pull + `TempIdResolver` в живой Outbox, `PgOfflineReconcilerStore`, снос `tx.delete` в `syncEntityHandlers`, `12/12` upcasters, `07B_OMNI_OFFLINE_*` + `08O_*`)
- 🔒 `[Neon-DeepMines-MINE37-38-42-QueuesSpeechPrivacyAndPool]` (`10c0e7fa`) — разминирование `MINE-37` (мёртвые очереди + `daemonScheduler`), `MINE-38` (152-ФЗ и квоты в `speech*` + `aiPrivacyFirewall`), `MINE-42` (`mdlp`, `aestheticOrthoPerio`, N+1, `tar`) + `05B_DEEP_MINES_*`
- 🔒 `[Neon-ElectronLanMobile-HYB01-03-4443StandbyAndCapacitor]` (`00d66436`) — `HYB-GAP-3..4` (`electron/**` порт `:4443`, бан PG18 на `client_workstation`, демоны `Warm LAN Standby` & `Branch Cache Node`, `native/mobile/**`, `pwa/**`, `omniPlatform/**`) + `08N_ELECTRON_LAN_*`
- ⏸️ *(На паузе `idle`, worktree не трогать!)*: `[Hydrogen-H10-W11]` (`6353420a`), `[Hydrogen-H11-W12A]` (`7e4fb59e`)

### ✅ Свежезакрытые Волны (`09–14.12.2026`, в `origin/main` `HEAD` актуален):
- ✅ `Shell 150% Fix` (`ba0db4fca7`, **`flash ACCEPT`** `a774abe3`): фикс левого `.sidebar` на `150%`/`<=840px` (`flex-shrink: 0` + `padding: 5px 10px` вместо `1.5px`, `navScrollX: 16 -> 0`, 100% видимость «Планшет пациенту»), `.topbar` (`52px`, `cmdTextClipped: false` на 100%/150%/1280x720, `+ Запись` без обрезки), `390x844 @ 150%` `ExecutiveDashboard` + `AnalyticsHeaderBar` (`flex-wrap`, `0` обрезания `О...`/`Гра`), `check:buttons/css-tokens/react-hooks/encoding = 0`, `62/63` аналитика+топбар (1 внешний тест `PnlActionFooter` из H-33P1).
- ✅ `W12B / Documents UI Kit 2.0 & ZG-NEON-03` (`Hydrogen-W12B` `ae1946db`, **`2× flash ACCEPT`** `77a0024d` + L1 `777d2156`): 90+ файлов `components/documents/**` + `consentForms.test.ts` + 10 PNG `docs/proofs/w12b-documents-uikit/`: `documentsApiClient.ts` (`7->0` прямых `fetch`), `check:ui-purity documents` `~370->0`, `documents` `tsc=0`, `186/186 + 12/12` тестов PASS, сжатая шапка (каталог от `y=307px`, ~66% рабочей зоны), 1-строчные мобильные чипы `>=44px` (`4-5` карточек сразу), нейтральный бейдж пациента без зелёной галочки, 0 `____`/канцелярита на бланках А4.
- ✅ `H-33 Phase 2 / W61 Settings CSV, 150% Scale & Branches` (`ccb5c8622a`, **`2× flash ACCEPT`** `66092a81` + `aa5aa015`): `31` файл кода/тестов + `12` PNG + `metrics.json` в `docs/proofs/h33p2-settings-csv-scale/`: единый `escapeCsvCell` в `pricesExportPrintHelpers.ts`, `data-density`/`data-reduced-motion` + `150%` `--dente-font-scale` + `<ProfileAppearanceScaleCard>` с таблицей-образцом без скролла на `390x844`, починен `BranchesCrudCard.tsx` (распаковка массива кэша `useSettingsV2`, перенос и TZ `Самара (UTC+4)`), `SovereignPresetCardItem.tsx` без разрыва слова при `150%`, `settings` `tsc = 0`, `ui-purity` в скоупе `= 0`, `49/49` тестов в 6 сьютах PASS, `12/12` PNG `docOverflowPx = 0` (`check:buttons/css-tokens/react-hooks = 0`). *(Глобальный `.topbar` при 150% закрыт в `ba0db4fca7`.)*
- ✅ `W57C / H-30 Hybrid 3D Odontogram` (`5cd7c9eea7` + Mobile Gingival Fix `777176f58c`, **`2× flash ACCEPT`** `81b1d9ec`): `55+` файлов вкл. 32 WebP `3d-v1/t11..t48.webp`, единые ширины/мидлайн и live `ResizeObserver` DOM-проекция `ArchGingivalMarginOverlay` (`<=0.84px` PC / `<=0.52px` Mobile `390x844` / `0.00px` `vector25d`), разблокирован скролл 18..15/48..45, `24/24` мобильных кнопок `>=44px`, `ODONTOGRAM_ERRS=0`, `ui-purity odontogram=0`, `12/12` `node:test` PASS, `9` свежих PNG в `docs/proofs/w57c-odontogram-raster3d/` (`w57c_odontogram_*`, `ACCEPT`)
- 📋 `08P` (`W66–W67` / `H-47..H-48`, `DDL 0372–0373`) — **Авто-подхват КТ/РГ и Ролевой Центр Задач:** создан чертёж [`.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md`](.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md), добавлены слоты `0372` (`imaging_watch_folders`, `imaging_ingest_fingerprints`, `unmatched_imaging_inbox`) и `0373` (`clinical_ops_tasks`, `clinic_task_routing_rules`) в `00_MASTER_EXECUTION_ORDER.md`, карточки `H-47`/`H-48` в `07_HYDROGEN_READY_TASK_CARDS.md`, `08_RELEASE_MASTERPLAN_42_WAVES.md` и `.agents/rules/MANDATE.md` (`check:encoding = 0`). **Вскрытые дыры для `H-47`/`H-48`:** `ingestPipeline.ts:153,321` плодит авто-дубли пациентов (`autoCreateDraftIfNotFound: true`), `bindingOrchestrator.ts:115` выгружает всех пациентов в RAM, `twainWiaScannerBridge.cjs:399` без 2-проходной стабилизации `400ms × 2`, `scheduleIntelligence.ts:257` покрывает 4 роли из 12 без `solo_doctor`, а `ShiftTodoListSection.tsx` без End-of-Shift Sweep и авто-резолва «счёт/план ↔ зуб в одонтограмме».
- ✅ `H-7 / W08 Settings & Onboarding UI Kit 2.0` (`d7ec64b3c7`) `[Hydrogen-H7-W08-SettingsUiKitAndApiConsolidation]` (`211` файлов вкл. `18` PNG + `xray-report.json` в `docs/proofs/w08-settings-uikit/`: `~80→0` прямых `fetch` в `settingsApi.ts`, `301+34→0` raw контролов UI Kit 2.0, `console.* 6→0`, `solo_doctor` изоляция Маркетинга и филиалов, мобильный `DenteSegmented >=44px` без обрезаний, единый канон оборудования без `(МФУ)` дублей, `TOTAL_ERRS=0 H7_ERRS=0`, `check:buttons/css-tokens/react-hooks/ui-purity=0`, `17/17 + 28/28` node:test + `5/5` Vitest PASS, `18/18` X-Ray `0` блокеров + **`2× flash ACCEPT`** `d337a981` + `cb65469d`; разблокирует `H-33 Phase 2`)
- ✅ `ROT-020 / Red-Team UI Audit & 15 Fixes` `[Neon-Inquisitor-UiFakesAndPotemkinAudit]` (`08E §5` 8 Zero-Guessing карточек `ZG-NEON-01..08` + `08A` разбор `1 216` UI Kit пунктов + 15 фиксов: удалены 168B фейки `vita_a2_*.jpg` + фейк-кнопка «Образец», реальный просмотр в `TimelineAttachmentsSection`, `EgiszCertificatesHubModal` `070_egisz` `2× flash ACCEPT` `6ddf63a8`+`1053ebcb`, `mdlpApiClient` без silent catch, снос фейк-ИНН `7701`/`1980-01-01`, `66/66` node:test + `8/8` Vitest PASS; остаточный долг `ZG-NEON-01..08` для Гидрогенов: `modalOrchestratorStore.ts:381`, `/radiology/sample_*.jpg`, `images.unsplash.com`, `CopilotSettingsModal` dev-понты, `Dsd2`/`Gnatho` silent-catch, 5 этажей `#marketing`, `clinical_admin_secret_leak: 1`)
- ✅ `W07-R / #schedule Redesign + W62 UI` (`65b691fb2b`) `[Neon-W07R-ScheduleCalendarArtisanRedesign]` (`143` файла + `19` PNG + `xray_report.json` в `docs/proofs/w07r-schedule-artisan/`: единый канон карточек ПК/Мобайл, пустая причина без `*`/`·`, мульти-зубы `16, 17, 26` + любые процедуры без ложных зубов (`Снятие 12 швов`), строгая хронологическая сортировка `startsAt`, очищенный инспектор с `text-right`, мобильные тач-цели `>=44px` + воздух в `QuickBookingDrawer`, сдвиг пунктира оси времени, `ScheduleSwapPreviewModal`, `SCHEDULE_TS_ERRORS=0`, `check:ui-purity schedule=0`, `20/20` node:test `90/90` + `9/9` Vitest `49/49` PASS, `19/19` DOM X-Ray `0` блокеров + **`2× flash ACCEPT`** `d8eb1296` + `17c30dc2`)
- ✅ `W18 / DDL 0344` (`6f4148b65e`) `[Neon-W18-FiscalSagaClearingAndAcquiring0344]` (`31` файл + `6` PNG `docs/proofs/w18-fiscal-clearing/`: 2FP `hamiltonAllocator→hamiltonFiscalAdapter` 5/5 на 10 000 корзин, `DDL 0344` + `FORCE RLS` `initPlan` `check:migration-drift=0`, `PaymentFiscalSaga` + `MINE-27` 23ч55м + `10531<701`, 3-филиальный клиринг `A→B→C` без искажения Z-отчётов, потоковый CSV/XLSX/JSON эквайринг, `OpenAPI --check=0`, `shared/api/web-billing tsc=0`, `10/10` PG18 + `w18FiscalArmorWorkspace` PASS, `2× flash ACCEPT` `a8966ec1` + `29a9e823`)
- ✅ `Red-Team Audit MINE-37..43 & 6 API Rot Fixes` `[Neon-Architect-BackendMinesPlansAndSlipperyAudit]` (`10` планов `v2-horizon/*.md` + `6` API-файлов: сняты 6 «бумажных DONE», занесены `MINE-37..43` и `BE-08..11`/`INFRA-01..02`, `aiModelsSyncRoutes` `Mutation→Stream`, снос 5 `silent-catch` + `runReadTx/runWriteTx`, `TOTAL DEBT 5172→5167`, `api tsc=0`, `check:backend-rot=0/24`, `check:doors=PASS`, `28/28 PASS`)
- ✅ `H-17 / W23-A` (`f5a3cb83cf`) `[Hydrogen-H17-W23A-ApiMonolithDecomposer]` (`21` путь + `OpenAPI` `1161` route / `1689` ops: `taxDeductionBatchService.ts` `1814L→40L` + 10 подмодулей `<=400L`, `routes/commerceMl.ts` `1201L→199L` + потоковый SAX с блоком XXE на границах чанков и Billion Laughs -> `400`, `api tsc = 0`, `openapi:check = 0`, **`62/62 PASS`** под `DENTE_STRICT_TENANT_DB_TRAP=1`, `check:backend-rot/doors/route-factories/fetch-response/encoding = 0`)
- ✅ `H-33 P1 / W61 Phase 1` (`5b3fc66f05` + `92cf754e87`) `[Hydrogen-H33P1-CsvSecurityChartsBrushAndFinancePdf]` (`69` файлов + `9` PNG `docs/proofs/h33-csv-charts-pdf/`: единый `escapeCsvCell` против CSV Formula Injection во всех экспортах вне `settings/`, живой Brush + Hatch в `DenteChartCard`, кириллический A4 PDF для Финансов/P&L/Ведомости/Студии, `data-density`/`data-reduced-motion`/`--dente-font-scale` `150%` без `!important`, 100% непрозрачный `.studio-footer`, **`WEB_TSC_8192_EXIT=0` (`0` errors)**, **`42/42` node:test + `12/12` Vitest PASS**, `shared` build/tsc = `0`, `check:buttons/css-tokens/react-hooks/ui-purity/fetch-response/encoding = 0`, **`2× flash ACCEPT` (`534c06e6` + `ebf8a4a6`)**; `Phase 2` в `settings/` ждёт закрытия `H-7`)
- ✅ `H-26 / W52` (`aa1e601fcb`) `[Hydrogen-H26-W52-CaldavAcquiringOpenPlatform6G]` (`32` файла + `OpenAPI/SDK` `1161` routes / `1689` ops, `48/48` unit/6Г + `5/5` PG18 Open Platform PASS, `@dental/shared` build & tsc = `0`, `@dental/api tsc = 0`, `n8n-nodes-dente tsc = 0`, `openapi:check = 0`, `check:backend-rot = 0`, `check:doors = OK`, `check:route-factories = OK`, `check:fetch-response = OK`): двусторонний Google/Apple CalDAV Zero-PHI + `ETag`/`412` + `TX-split`, адаптеры `Stripe`/`Kaspi`/`Payme`/`Click` (17-зн. ИКПУ `soliq.uz`), `SSRF 403` в `openPlatformRoutes.ts` + `GET /dlq`, пакет `packages/n8n-nodes-dente` и рецепты `amoCRM`/`Битрикс24`/`Roistat`
- ✅ `Dentist-Chats-Verbatim-Miner` (`36f695a9`) — полный `READ-ONLY` verbatim-дайджест `223 306` сообщений + `4 338` ЛС (`stomat_bot.db` + `endo_bot.db`), полное досье ветки Татьяны и 11-раздельная матрица болей (`docs/competitive-audit/DENTIST_CHATS_PAIN_MINING_VERBATIM_DOSSIER.md` + `DENTIST_CHATS_PAIN_MINING_223K_MESSAGES.md`, `check:encoding = 0`)
- ✅ `H-24 / W50` (`823fd25130`) `[Hydrogen-H24-W50-AggregatorsMapsYmlBooking6G]` (`19` путей + `OpenAPI/SDK` `1160` routes / `1679` ops, `aggregatorsBooking6G.test.ts` **`5/5 PASS`** с гонкой 10 броней `1×201 + 9×409 SLOT_TAKEN`, Zero-PHI `yandex-medicine.yml`, SSRF `403`, 6 каналов `HMAC` + `TX-split`, `@dental/api tsc = 0`, `@dental/shared tsc = 0`, `openapi:check = 0`, `check:backend-rot = 0`, `check:doors = OK`, `check:route-factories = OK`, `check:fetch-response = OK`)
- ✅ `H-9 / W10` (`299d27fe2f`) `[Hydrogen-H9-W10-PatientsUiKitAnd6Defects]` (`99` файлов + `8` PNG, **`244/244` тестов PASS**, **`apps/web tsc = 0`**, `check:ui-purity components/patients = 0/0/0/0/0`, `check:buttons/css-tokens/react-hooks/fetch-response/diff = OK`, `8/8` DOM X-Ray `0` блокеров + `2× flash ACCEPT` `docs/proofs/w10-patients-uikit/`): SSOT `patientsApi.ts` (`51→0` прямых `fetch`), полный UI Kit 2.0 (`124→0` raw контролов), фикс `usePatientRepresentativesLogic.ts(63,59)`, ДД.ММ.ГГГГ дата + `+7 (...)` телефон + скрытие `0 ₽` + сохранение грязного черновика, закрыты все 6 дефектов `#patients` из W22
- ✅ `H-25 / W51` (`525e4b6ec9`) `[Hydrogen-H25-W51-CloudKkt1cEnterpriseDataAndEdo6G]` (`20` файлов + `OpenAPI/SDK` sync, `6/6` + `9/9` тестов PASS, `@dental/shared` build = `0`, `@dental/api tsc = 0`, `openapi:check = 0`, `createDenteApiApp()` OK, `check:backend-rot = 0`, `check:doors = OK`, `check:route-factories = OK`)
- ✅ `H-22 / W49B` (`9ed56f4d8f`) `[Hydrogen-H22-W49B-TelephonyVpbxRf6G]` + Отчёт по 223k сообщениям ботов (`docs/competitive-audit/DENTIST_CHATS_PAIN_MINING_223K_MESSAGES.md`) (`29` файлов + `OpenAPI/SDK` `1142` route / `1657` ops, `@dental/shared` build = `0`, `@dental/api` `tsc = 0`, `openapi:check = 0`, `9/9 PASS` `rfVpbxAdapters6G.test.ts`, `check:backend-rot = 0`, `check:doors = OK`, `check:route-factories = OK`)
- ✅ `H-29 / W57AB` (`a37acea503`, `4b4cb9b777`) `[Neon-W57AB-OdontogramWarmVitaPaletteAnatomy20And8LayerRealign]` (`269` файлов, `506/506` node:test по 121 сьюту одонтограммы + `10/10` Vitest PASS, `check:react-hooks/css-tokens/buttons = 0`, 6 свежих PNG `docs/proofs/w57ab-odontogram-wheeler2/` + `2× flash ACCEPT`)
- ✅ `H-23 / W49C` (`51f7c33267`) `[Hydrogen-H23-W49C-MessengerBridgesRf6G]` (`24` файла + `OpenAPI/SDK` sync, `46/46` 6Г/юнит тестов PASS, `@dental/api tsc = 0`, `openapi:check = 0`, `check:backend-rot 24/24 = 0`, `check:doors = OK`)
- ✅ `H-27 / W54+W56` (`f1a72eb497`) `[Hydrogen-H27-W54W56-MigrationTortureAndTrojanPdf]` (`9` файлов + `OpenAPI/SDK` sync, `16/16` + `5/5` тестов PASS, `api tsc = 0`, `openapi:check = 0`)
- ✅ `H-21 / W49A` (`492da9a137`) `[Hydrogen-H21-W49A-AcquiringRfAdapters]` (`12` файлов, `7/7` 6Г-тестов PASS, `api tsc = 0`, `check:backend-rot = 0`, `check:doors = OK`)
- ✅ `W07` `[Neon-W07-ScheduleUiKitAndLastSecretPurge]` (`208` файлов кода/тестов + `12` PNG, `vitest 36/36` + `node:test 44/44` PASS, `check:buttons/css-tokens/react-hooks = 0`, `clinical_admin_secret_leak 5→0` в клинике, `inline_style_token_bypass 1→0`, прямые `fetch 44→0` → `apps/web/src/services/scheduleApi.ts`, `check-ui-purity 522→45 (-91.4%)`, `12/12` DOM X-Ray PASS + `2× flash ACCEPT` по `docs/proofs/w07-schedule-uikit/`): полный UI Kit 2.0 + пространственный рефакторинг `#schedule` (сетка `~68%` ширины, свёрнутый инспектор, `<=2` полос шапки, красная линия `10:30` под карточкой) и `QuickBookingDrawer` (4 чистых зоны, 100% видимый футер PC/Mobile, 0 дублей `Приоритет/Зуб 16/(____)`)
- 🟡 `99f8030520` `W21 (H-15, код/UI/сервис DONE; DDL 0345 sync_tombstones остаётся открыт)` `[Neon-W21-Distributed3WayToothMergeTempIdResolverAndQuotaGuard]` (`15` файлов кода/тестов + `4` PNG, `21/21` 6Г-тестов: `10` shared + `4` api + `7` web, `apps/api tsc = 0`, `check:backend-rot 24/24 = 0`, `2× flash ACCEPT` по 4-State PNG `docs/proofs/w21-offline-conflict/`): `Per-Tooth 3-Way Merge` (аллергии строго Grow-Only Set, непересекающиеся зубы без конфликта), топологический `TempIdResolver` (`Patient→Visit→ToothChart→Invoice`), `StorageQuotaGuard`, `offlineMergeReconcilerService`, `OfflineConflictResolutionDialog` (`PC/Mobile Light/Dark`, BottomSheet, Zero Dev-Jargon) + интеграция в `NetworkStatusIndicator`/`TopBarContinuitySection`
- ✅ `a433cb1b36` `W17 + W09` `[Neon-W17W09-Ddl0343CisI18nKnd1151156PdnAndSwissPrint]` (`37` файлов + `16` PNG/X-Ray пруфов, `57/57` 6Г-тестов, `db:migrate` ×2, `check:migration-drift = 0`, `check:backend-rot 24/24 = 0`, `2× flash ACCEPT` по 8 PNG): `W17` `DDL 0343` (`country_code`, 6 валют СНГ `RUB/KZT/UZS/BYN/AMD/KGS` в `BIGINT`, `translations JSONB`, `country_fiscal_codes` с `FORCE RLS` + `ON DELETE RESTRICT`, 2-pass mod11 БИН/ИИН РК, 17-зн. ИКПУ РУз) + `W09` (`Swiss Print Kit A4`, КНД `1151156` Код 1 лимит 150 000 ₽ vs Код 2 без лимита + XML ФНС, отдельное согласие ПДн `420-ФЗ`, отказ ЕГИСЗ без блокировки CTA, UI Kit 2.0 `documents/**` `raw_modal_overlay 2→0`)
- ✅ `4dcbe4af9c` `W22` `[Neon-W22-AppLogicTo5ZustandV5StoresAndZeroRerender]` (`29` файлов + `5` PNG-пруфов, `48/48` тестов, `0` лишних ре-рендеров под 25 тиками, `web tsc = 0`, `check:stub-overrides = 0`, `check:react-hooks = 0`, `2× flash ACCEPT` по 4-State AppShell): распил `AppLogicContext` (`128` свойств / `19` модулей → 5 изолированных Zustand v5 сторов с `useShallow`: `useClinicShellStore`, `useActivePatientWorkspaceStore`, `useClinicalDialogsStore`, `useRealtimeSyncAndToastStore`, `useScheduleSurfaceStore` + `domainStoresBridge`), починены 16 битых сеттеров в `appLogicLegacyBridge.ts` и WCAG AAA контраст Dark Mode `AppTopBar`/`AppSidebar`/`MobileTabBar`
- ✅ `d2882cb881` `W19 + W20` `[Neon-W19W20-Mine36PgBouncerRlsDenteTb2AndSec6Dlp]` (`13` файлов, `35/35` живых PG18 6Г-тестов, `scoped tsc = 0`, `check:backend-rot 24/24 = 0`, `check:route-factories = OK`): `MINE-36` PgBouncer transaction pooling (`PGBOUNCER_TRANSACTION_MODE=1` + `plan_cache_mode = force_custom_plan`), `Stream 295→291`, `onRoute=0`, `withTenantCtx=0`, `DENTETB2` потоковый Pass-0 `AES-256-GCM AuthTag` до `BEGIN`/`DELETE` + 2-pass FK-DAG без `session_replication_role` + `setval()` sync, `SEC-6 DLP` bulk `limit >= 200` + WORM `audit_events`
- ✅ `c10203ed19` `W04 + W05` `[Neon-W04W05]` (`45` файлов, `12/12 cloud-relay` + `5/5 api` + `3/3 electron` + `20/20 web` PASS, `check:model-licenses=0`, `8 PNG 2× flash ACCEPT`): `Sealed AI Gateway Relay` + `ModelManifestV2` (Ed25519/ETag/anti-rollback/`MINE-24` CMOS/`rf_only` 403/4-tier caps/SSE abort/Zero-PHI logger) + Голосовая ОС 2026 (Gemini Live BiDi №1 + `Silero VAD v5`/`GigaAM-v3/v4`/`Parakeet TDT v3`/`Canary 1B v2`/`Moonshine v2`/`SenseVoice`/`Whisper Turbo`, `dentalHotwordsRu.txt >=400`) + `OfflineVoiceSettingsCard` + `PhotoTriageBadge` (`triageGenerationRef` + `AbortController` против race condition)
- ✅ `71e279d51a` `W01` `[L1-OpenApiSync]` (`apps/api/openapi.generated.json` + `packages/shared/src/apiClient/generatedClient.ts`: `1 138` route-файлов, `1 638` операций, `1 392` уникальных пути, `0` validation warnings, `openapi:generate -- --check` EXIT 0, `@dental/shared` build EXIT 0)
- ✅ `2835045fb4` `[Neon-W24W26]` (`44` файла, `36/36 + 30/30` тестов, `2× flash ACCEPT`): `W26` КЛКТ Darkroom (физически удалена верхняя полоса `CbctBalanceAndColorBar.tsx` → левый бок `56px`, шапка `48px`, вьюпорт `92%`, Intel UHD `webglcontextlost/restored`, `64 MiB` LRU, 0-ML Автодуга v2, `MINE-25`) + `W24` Electron (`embeddedServerSupervisor` `1115→376L`, `kktProtocolFramingCjs` `644→265L`, `DiskSpaceSentinel`, `ProcessJobObjectGuard`, `kktTlvEncoder` ФФД 1.2)
- ✅ `d516ca6c2a` `[Neon-Deminer-W06A-W18]` (`86` файлов, `126/126` тестов): `W18` чистый BigInt `hamiltonAllocator.ts` (10 000 корзин PASS, ФФД 1.2 + РК), `MINE-26/27` (`137/138 ТК РФ`, `24ч` ФН вне PG TX) + `W06A` `services/** + lib/**` ratchet debt **`182 → 0`** (`TOTAL DEBT 5 384 → 5 202`)
- ✅ `2a088633f3` `[Neon-W15W16]` (`44` файла, `10/10` PG18 6Г-тестов): `W15` (`🟡 PARTIAL / DB-01 DONE`) `DDL 0341` (`38→0` `ON DELETE CASCADE→RESTRICT` + `moneyBigint.ts`) + `W16` (`✅ DONE`) `DDL 0342` (`31→0` `TEXT`-дат → `DATE`/`TIMESTAMPTZ` + `clinicTime.ts`) + `check:backend-rot` `24/24 = 0`
- ✅ `68902be389` `[Neon-W27W28]` (`21` файл, `10/10` тестов): `W27` кластер РФ `deploy/rf-prod/**` (`<= 25k ₽/мес`, `0` внешних CDN) + `W28` `Zero-Brick A/B` обновлятор Ed25519 + 30с Watchdog + `MINE-36` + монотонная DDL `0341..0360` + сжатие правил `-257` токенов
- ✅ `c0655accd9` `[Horizon-UK3-V3F1F2UiWiring]` (`172` файла, `377/377` тестов, `34 PNG ACCEPT`)
- ✅ `fa9d015d0d` `[Neon-Pilot0-MinesDetoxMemoryGovernorAndRatchet]` (`37` файлов: снесены 134.8 МБ AGPL `.onnx` + `check:model-licenses=0`, `MemoryTier`, РФ `GigaChat/YandexGPT` failover, `check:med-device-redlines=0`, `test-early-return-guard 970→963`, `TOTAL DEBT = 5 420`)
- ✅ `ca18003dc8` `[Neon-P0SlipperyArmor]` (`35` файлов: `FE-01 ChairsideSessionBarrier`, `I18N-02` `FDI/Universal/Palmer` + KV-lock, `I18N-03/10` `StructuredApiError` + `PluralRules`, `BE-01` `OutboxUpcasterRegistry`)
- ✅ `2a9fada7bb` `[Neon-RouteFactoriesStreamAuditAndStrictDbTrap]` (`180` файлов: `MINE-30` `Stream 644→295` `-349`, `Query 388→522`, `Mutation 456→675`, `DENTE_STRICT_TENANT_DB_TRAP=1` default, `TOTAL DEBT 5 440→5 384`)
- ✅ `b173ca5dc1` `[Horizon-FoundationTopBarPickerAndRotFixes]` (`25` файлов, `9 PNG 2× ACCEPT`: TopBar HIG, выжжен `• Линия 1`, `HonestStudioPatientPicker` loop fix, `outboundCircuitBreaker` redaction)
- ✅ `d73d3d4910` `[Neon-ChromeOverhaul-VisitPatientHeaderAndSecretPurge]` (`81` файл, `14 PNG ACCEPT`: `MINE-33` Visit `127→87–91px`, PatientCard `227→90–93px`, `admin_secret 41→6`, `inline_style 20→1`, `framer-motion 2→0`)
- ✅ `d106d7b345` `[Neon-HYB-PreLoginTopologyLanTlsAndWarmStandby]` (`47` файлов, `10 PNG ACCEPT`: `HYB-01..04`, `dente.local:4443`, 6-зн. PIN, `0334` Leases UI `0px` solo, `Warm LAN Standby`)
- ✅ `4df04f2869` `[Horizon-UxLocaleMemoryAndKpiDrilldown]` (`55` файлов, `12 PNG 2× ACCEPT`: `patient.preferredLocale` в `DocumentsStudio` & Напоминаниях + KPI `<65%` drill-down в расписание)
- ✅ `d1d34f61fc` `[Horizon-V3A1A4-PerioVoiceDsdOrthoCockpitAndGnatho]` (`103` файла, `38 PNG 2× ACCEPT`: `DDL 0340` PerioVoice, DSD, Ortho Cockpit & Gnathology)

> 📦 *Все закрытые `✅ DONE` замки (`20.11–08.12.2026`, включая `Horizon-PrintGuestLocaleAndKpiNormPresets`, `Horizon-Sapper-Batch13 d054b8f7a2`) вынесены 1:1 в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md).*

---

## 🚫 СТОП. ПРОЧИТАЙ ЭТО ДО ТОГО КАК ТРОГАТЬ СТАТУСЫ.

> # НЕ ПИЗДИ.
>
> ЕСЛИ ТЫ ЗАКРЫЛ 5 ФАЙЛОВ ИЗ 274 — ЭТО НЕ `✅ FIXED`. ЭТО `🔄 IN PROGRESS (269 ОСТАЛОСЬ)`.
>
> ЕСЛИ ТЫ ПОКРЫЛ "КРИТИЧЕСКИЕ ДОМЕНЫ" — ЭТО НЕ `✅ FIXED`. ЭТО ЧАСТИЧНЫЙ ПРОГРЕСС.
>
> `✅ FIXED` = МЕТРИКА РАВНА НУЛЮ. ПРОВЕРЕНО ИНСТРУМЕНТАЛЬНО. ЦИФРА В СКОБКАХ.
>
> НИКАКИХ ДРУГИХ ТРАКТОВОК. `verified` В ЖУРНАЛЕ БЕЗ ЧИСЛА ДО И ПОСЛЕ — ЭТО ЛОЖЬ.
>
> ПРОТОКОЛ ОБНОВЛЕНИЯ СТАТУСА — 3 ШАГА, ВСЕ ОБЯЗАТЕЛЬНЫ:
> 1. ЗАПУСТИ GREP/TSC ДО: зафиксируй число (например, `274 хита`)
> 2. ПОЧИНИ
> 3. ЗАПУСТИ GREP/TSC ПОСЛЕ: зафиксируй новое число (например, `241 хит`)
> 4. ПИШИ В РЕЕСТР: `🔄 IN PROGRESS (241 осталось, было 274)` — И БОЛЬШЕ НИЧЕГО
>
> ТОЛЬКО КОГДА ЧИСЛО = 0 — ПИШЕШЬ `✅ FIXED` И ВСТАВЛЯЕШЬ КОМАНДУ КОТОРАЯ ДАЛА НОЛЬ.
>
> ВСЁ. БОЛЬШЕ НИКАКИХ ПРАВИЛ. НЕ ПИЗДИ — И ВСЁ БУДЕТ ХОРОШО.

---

## 🧠 МАНДАТ ОРКЕСТРАТОРУ (СИСТЕМНОЕ МЫШЛЕНИЕ И СКВОЗНЫЕ ЗАЧИСТКИ)

> ГЛАВНОМУ ОРКЕСТРАТОРУ И КООРДИНАТОРУ РОЯ:
> Прекрати мыслить узкими изолированными «доменами» (сегодня только склад, завтра только ортодонтия). Доменный бункер порождает опаснейшую иллюзию порядка: субагент вылизывает пару кнопок в своей песочнице, снимает скриншот и рапортует победу, пока сквозная системная гниль разъедает кодовую базу. Ты — Архитектор, и обязан мыслить ГОРИЗОНТАЛЬНО. Регулярно поднимай взгляд над локальными фичами и направляй субагентов на сквозные рейды по подозрительным классам проблем во ВСЕХ модулях сразу:
> 1. Сквозная денежная ревизия: везде, где есть расчёты, сметы, скидки, зарплаты, остатки, налоги или балансы — тотальный запрет float-арифметики и ручных делений, строго канонический `money.ts` и копейки в БД.
> 2. Сквозная транзакционность и защита от повторов: любая мутация двух и более сущностей обязана быть обёрнута в атомарную ACID-транзакцию, любой эндпоинт изменения данных — закрыт клиентским `Idempotency-Key`.
> 3. Сквозная мультитенантность: обязательная проверка `organizationId` из контекста токена на входе КАЖДОГО эндпоинта без исключений.
> 4. Сквозная гигиена кодовой базы: глобальный `tsc` с нулевым допуском к ошибкам компиляции во всех пакетах монорепозитория, чистый структурированный логгер вместо мусорных `console.*`, ноль брошенных одноразовых скриптов и строгие пофайловые коммиты без брошенных свалок в worktree.
> Категорический запрет на скольжение «по верхушкам»: если агент берётся за класс дефекта, он обязан грепать весь проект целиком, а не прятаться в границах одного каталога. Домен не может считаться «готовым», если компилятор сломан или в соседнем файле осталась мина!

---

## 🎲 МАНДАТ НА КУБИК ТИМАЭРТА (МАШИННЫЙ + НЕЙРОСЕТЕВОЙ RED TEAM)

> 🏛️ ФИЛОСОФИЯ ЖИРНЯКА (ТИМАЭРТА / ЦАРЯ-КРЕСТЬЯНИНА) И МАНДАТ СОЗДАТЕЛЯ:
> *«Если у вас большой код проекта... хороший способ проверить говносраки — пишите агенты сгенери случайные числа (кинь кубик) и посмотри что там в тех строках и опиши в рамках архитектуры и системности... если всё под контролем, то ожидается 0 говносралов. Если хотя бы один или больше, то у вас ПРОБЛЕМЫ с агентами...»*
>
> ⚠️ СУТЬ ДАЙСА — ЭТО НЕ ТУПЫЕ РЕГУЛЯРКИ. Регулярка и так найдёт `as any`. Смысл кубика — в случайном срезе архитектурной реальности, который АНАЛИЗИРУЕТСЯ МОЗГАМИ, а не синтаксическим парсером!
>
> ОБЯЗАТЕЛЬНЫЙ ДВУХУРОВНЕВЫЙ РЕГЛАМЕНТ ПРИЁМКИ:
> 1. Уровень 1 (Субагенты перед коммитом): обязательный прогон `npm run audit:dice` (175 точек проверки: 100 строк с блочным окном ±15 строк, 25 дверей API, 25 полей схем, 25 кнопок UI). **СТРОГО с рандомными сидами** (запуск без `--seed 42`, минимум 1–2 случайных прогона `npm run audit:dice -- --strict`, чтобы не затачиваться под один сид!). Любая мутация без `Idempotency-Key`, транзакции или `organizationId` — это КРАСНЫЙ ДЕФЕКТ.
> 2. Уровень 2 (Оркестратор при приёмке домена): Оркестратор НЕ ВЕРИТ скриптам на слово. Оркестратор обязан запустить Нейросетевого Инквизитора (Timaert Neural Dice Auditor). Инквизитор берёт случайные координаты, сгенерированные кубиком, открывает файлы ПОЛНОСТЬЮ через `read_file` и отвечает на 3 Вопроса Тимаэрта:
>    - Вопрос 1 (Система): Зачем этот код существует? Не муляж ли это? Какую клиническую задачу решает?
>    - Вопрос 2 (Дверь): Через какую официальную дверь пишет? Нет ли второй тайной двери в обход Fastify/Drizzle/Zustand?
>    - Вопрос 3 (Контракт): Закон или говносрал? Нет ли колонки без читателя, гонки в стейте, разрыва транзакции или фейкового setTimeout?

---

## ⚡ ПОСЛАНИЕ КАЖДОМУ АГЕНТУ И СУБАГЕНТУ (КОПИРУЙ В ПРОМПТ ПАРОВОЗИКОМ)

ФОКУС ПОМИМО ОСНОВНОЙ ЗАДАЧИ. Ребята, когда работаете над любой фичей или фиксом — держите в голове и попутно чините (или хотя бы не усугубляйте) следующие системные проблемы, которые мы систематически игнорируем:

1. ДЕНЬГИ — FLOAT-БОМБА. Старый долг по UI закрыт (`check:ratchet`: 0 `/ 100` в UI); остаток на отдельную DDL-волну `ROT-015`: legacy `*Rub` поля в `clinicalProtocolsTables.ts` (`price_rub`, `lab_cost_rub`) и `referralsAndCertificatesTable.ts` (`qualifying_amount_rub` для обратной совместимости ботов). Всегда использовать `formatKopecksToRub` / `rublesToKopecks` из `@dental/shared/src/money.ts`.

2. ТРАНЗАКЦИИ И ИДЕМПОТЕНТНОСТЬ (`ROT-005`/`ROT-006`). Критические домены закрыты и защищены `idempotencyPlugin` + `withTenantCtx` + `withSavepoint`; при этом по статическому AST-скану в ряде прочих legacy-хендлеров вне волн 3–4 остаются прямые `database` вызовы без явного `tx` (требуется плановая проверка вне горячего контура).

3. КОМПИЛЯЦИЯ TSC ВО ВСЕХ ПАКЕТАХ: **0 / 0 / 0 (Exit Code 0)** (`@dental/shared` build+typecheck = 0, `@dental/api` typecheck = 0, `@dental/web` typecheck = 0 после Wave 4 + фикса `MobilePhotoUploadPage.tsx:202`).

4. **`console.log` ВМЕСТО ЛОГГЕРА (`ROT-008`):** По замерам 25.11 13:18 (`live_metrics.mjs`, prod без тестов): **`169` осталось (было `896` ➔ `528` в Wave 5 ➔ `332` в Wave 6 ➔ `169` в Wave 7)** — в `packages/shared/src` **0**, в `apps/api/src` вне `scripts/` **7 строковых литералов** (`env/requiredEnv.ts: 1` CLI-подсказка, `services/bots/BotSourceExporter.ts: 6` строк ZIP-шаблона) и **0 фактических runtime-вызовов `console.*`**, в CLI `apps/api/src/scripts/**` **152**, в `apps/web/src` **10** (`components/settings`: 6, `services/logging/clientLogger.ts`: 4 внутренних вызова синка). Запрещено добавлять новые `console.*`.

5. **`organizationId` — ИЗОЛЯЦИЯ АРЕНДАТОРОВ (`ROT-007`):** BOLA/SSRF и RLS-дыры закрыты в Wave 3–7; по текстовому скану 320 файла с хендлерами остаётся **30** файлов без явной строки `organizationId`/`withTenantCtx`/`requireClinical` — из них ~25 подтверждены Scout в Wave 7 как `[ПРОВЕРЕНО: ЧИСТО]` (`reclamationRoutes`, `patientRiskRoutes`, `ticketRoutes`, `invoiceCrudHandlers`, `outpatient`, `curatorQueueBuilder`, `stowRegistration`, `doctorPreferencesRoutes` и др. через `requireClinicalReadContext`/делегацию или публичный auth/rateLimiter).

6. **`as any` В БОЕВОМ КОДЕ (`ROT-010`):** **0 реальных `any`** (`check:ratchet = 0`, `check:diff = 0`).

7. **WORKTREE (`ROT-016`):** **0 грязных Wave 7 файлов** после коммитов Wave 7 (`f3d8cf596a`, `d3da1e6375`, `9ae9e7f953`, `191f7907ad`) и обновления этого реестра (в worktree сохраняются предсуществующие правки `package.json`, `scripts/*` и удаления `.data/*`/`scripts/*` вне скоупа Wave 7).
8. МАНИФЕСТЫ ПАДЕНИЙ И СТЕГАНИЕ АГЕНТОВ (ROT-017 / FAILURE MANIFESTOS). Любой упавший тест или проверка выдаёт подробное клиническое и архитектурное наставление (`docs/quality/FAILURE_MANIFESTOS.md`). Запрещено ориентироваться на красный крестик: чинить первопричину по Первым Принципам!

---

## 🔴 SEV-1: КРИТИЧЕСКОЕ (БЛОКЕРЫ ПРОДАКШЕНА)

> 📦 *Закрытые `✅ FIXED` пункты (`ROT-001`, `ROT-003`, `ROT-004`, `ROT-005`, `ROT-006`, `ROT-012`, `ROT-013`, `ROT-014`) перенесены 1:1 в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md).*

### ROT-002: Компиляция Web (ошибки tsc) — в мониторинге при волновых правках
- Статус: 🔄 В МОНИТОРИНГЕ (`0` в `HEAD` после `Sapper #8`, поддерживается на каждом `--only` коммите через `scoped tsc` и периодический полный `npm run typecheck -w @dental/web`)

### ROT-015: `numeric(...)Rub` поля в Drizzle-схемах (деньги как NUMERIC в Postgres, не BIGINT)
- Статус: 🔄 IN PROGRESS — **закрыты и физически удалены legacy `*Rub` колонки (`0305_rot015_drop_legacy_rub_lab_loyalty.sql`, commit `7c49ceecda`) в `clinicalProtocolsTables.ts` (`lab_orders`, `lab_items`), `referralsAndCertificatesTable.ts` (`referral_campaigns`, `patient_referrals`, `gift_certificates`) и `billingInvoicesSchema.ts` (`pricelist_doctor_payrolls`); остаточные `*Rub` колонки сохранены только на фронтенд-зависимых таблицах (`service_catalog_items`, `treatment_items`, `patient_invoices`, `payments`, `cash_boxes`) до отдельной волны депрекации UI.**
- **Проверено:** `npm run check:migration-drift` → Exit Code 0 ([PARITY CONFIRMED: 100% SYNCHRONIZED — ZERO DRIFT], 195 таблиц, 49 enum, 2845 колонок, 294 DDL).
- Что сделано: В `patient_invoices` внедрена колонка `totalPriceKopecks: bigint` (.notNull().default(0n)), в `patient_payments` поле `amountKopecks` сделано строго обязательным (.notNull().default(0n)), в `insurance_contracts` и `dms_guarantee_letters` (`clinicalStopFactorsTables.ts`) `*Kopecks` переведены на `.notNull().default(0n)` (`0295`). В `7c49ceecda` (`0305`) выполнен backfill и `DROP COLUMN` для `lab_orders.{price_rub,lab_cost_rub}`, `lab_items.price_rub`, `referral_campaigns.min_first_spend_threshold_rub`, `patient_referrals.qualifying_amount_rub`, `gift_certificates.{nominal_rub,initial_balance_rub,current_balance_rub}`, `pricelist_doctor_payrolls.{price_rub,doctor_payroll_rub,clinic_margin_rub}`, а все читатели/писатели API, сидеры и тесты переведены на `*Kopecks` (`BIGINT`) и `@dental/shared/src/money.ts`.

---

## 🟠 SEV-2: АРХИТЕКТУРНАЯ ГНИЛЬ

### ROT-007: Route-файлы без `organizationId` и снос 11 сирот
- Статус: 🔄 IN PROGRESS (`30` из `320` файлов в текстовом скане `live_metrics.mjs`; в Wave 7 ~25 из 30 доказаны Scout как `[ПРОВЕРЕНО: ЧИСТО]`)
- Проверено: `ce868f5b3e`, `bb9c076c32`, `9ae9e7f953`, `191f7907ad`.
- Снос сирот: удалены `fiscal.ts`, `lanMeshService.ts`, `outbox/index.ts`, `integrations/index.ts`, `auth/loginModules/pin/index.ts`, `inventory/writeOffModules/index.ts`, `regulatoryExportTypes.ts`, `executiveCohortMetrics.ts`, `executiveScheduleMetrics.ts`, `dicomPathGuards.ts`, `dicomPixelSampler.ts`. 0 сломанных импортов.

### ROT-008: `console.log` вместо структурного логгера
- Статус: 🔄 IN PROGRESS (**169 осталось**, было `896` ➔ `528` ➔ `332` ➔ `169`) — `packages/shared/src` (**0**), runtime `apps/api/src` вне `scripts/` (**0** фактических вызовов; 7 строковых литералов в `requiredEnv.ts:1` + `BotSourceExporter.ts:6`), CLI `apps/api/src/scripts/` (**152**), `apps/web/src` (**10**: `components/settings:6` + `clientLogger.ts:4`).
- **Проверено:** `live_metrics.mjs` 2026-11-25 13:18 (`shared: 0`, `apiNonScripts: 7` литералов / `0` runtime, `apiScripts: 152`, `web: 10`).
- Что сделано: В Wave 7 (`f3d8cf596a`, `d3da1e6375`) вычищены `74` вызова в Web ClinicalMeta и `92` в Web FinanceOps (`apps/web/src`: `173 -> 10`).

### ROT-009: God-файлы > 500 строк
- Статус: 🔄 IN PROGRESS — декомпозированы монолиты кассы/рассрочек/баланса/ККТ (`cashInstallmentsRoutes.ts` 1113→15L, `patientBalanceService.ts` 996→60L, `lanKktDriverService.ts` 1287→132L, `fiscalReceiptQueueService.ts` 9L, `fiscal54fzService.ts` 206L, `cashboxRefundRoutes.ts` 186L + снесён дубль маршрута возврата), остаются извлечённые модули >500L (`advanceOperationsService.ts` 803L, `installmentContractsRoutes.ts` 661L, `installmentTranchePayRoutes.ts` 502L, `fiscalQueueWorker.ts` 557L) и `main.tsx`.

### ROT-016: Грязных файлов в worktree (uncommitted)
- **Статус:** 🔄 IN PROGRESS — коммитится строго пофайлово `--only` на `Single-Writer L1` по мере завершения 6 параллельных воркеров (`f9e54731`, `6290e81c`, `a98dd0f3`, `541739a0`, `35478333`, `1458132d`).

---

## 🟡 SEV-3: ТЕХНИЧЕСКИЙ ДОЛГ

### ROT-010: Храповик `quality-ratchet` (касты, `!`, `silent-catch`, `6Г`)
- Статус: 🔄 IN PROGRESS — по живому замеру `09.12` после `Horizon-Sapper-Batch14`: **`TOTAL DEBT = 5440`** (`as Record<string, unknown> = 94/158`, `type assertions = 2752/3070`, `non-null assertion = 443/538`, `empty catch = 72/87`, `test casts = 1031/1100`, `any = 0`, `double-cast = 0`; `12006` prod / `2709` test files / `20722` tests). Остаточные цели для следующих сапёров/аудитов: `apps/api/src/lib/outboundCircuitBreaker.ts:218,230-240,334-335` (сырой `reason` в логе без `redactInlineUrlSecrets`/`safeLogError`), `apps/web/src/components/orthopedics/orthopedicCatalogData.ts:335` (`audit:dice` `MANDATE_8bm_CONTEXT_RAW_MONEY_DIVISION` float `*Rub` / `/ 100`).

### ROT-011: Мусорные скрипты в `scripts/`
- Статус: ❌ OPEN — подлежит гигиене в Эшелоне 5 (`F7/F8`).

### ROT-018: Трёхзвенная цепь архитектурной дисциплины и подавление поведения «слепых котят»
- Статус: 🛡️ MITIGATED (Внедрена сквозная защита)
- Суть: Агенты и разработчики при первых трудностях склонны применять косметические заплатки (`!`, `as any`, `// @ts-ignore`, пустые `catch {}`, захардкоженные моки в пропсах), маскируя архитектурные трещины.
- Решение:
  1. Звено А (Барьер нового говна): `scripts/check-staged-safety.mjs` (`npm run check:diff`) блокирует любые попытки протащить костыли в добавляемый дифф. Вызывается автоматически в прекоммите и в любое время `in-flight`.
  2. Звено Б (Истребление старого говна): Санитарный храповик `quality-ratchet.mjs` и `check-type-ratchet.mjs` монотонно закручивают потолки вниз; статус честно рапортует остаток долга («⚠️ НЕ НАСРАНО, НО N КОСЯКОВ ЖДУТ ЗАЧИСТКИ»). Потолок `req.body as any` закручен до строгого 0!
  3. Звено В (Превентивная архитектурная мудрость): 13 уникальных манифестов падений (`docs/quality/FAILURE_MANIFESTOS.md`) стегают агентов при любом сбое, напоминая о клинической угрозе и заставляя решать проблему в корне.

### ROT-019: Подтверждённые баги и недоподключённые фичи из конкурентного аудита (`13.12.2026`, `DF-BUG-01..06` → `W61–W65` / `H-33..H-37`)
- Статус: 🔴 OPEN (подробности и ТЗ в [`DENTAL_FIRST_COMPETITIVE_DEEP_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/DENTAL_FIRST_COMPETITIVE_DEEP_AUDIT.md) и томе [`08M`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md))
  1. `DF-BUG-01` (**CSV Formula Injection**): **🟡 PARTIAL (`H-33 P1 DONE`)** — `analyticsCsvUtils.ts` и `PnlActionFooter.tsx` (+ 18 экспортов) переведены на `escapeCsvCell`; в `H-33 P2` после `H-7` остаются 5 CSV-хвостов в `settings/`.
  2. `DF-BUG-02` (**Мёртвые UI-настройки**): **🟡 PARTIAL (`H-33 P1 DONE`)** — CSS-слой `data-density`/`data-reduced-motion`/`150%` без `!important`, графики, PDF и поповер `150%` внедрены (`9 PNG 2× flash ACCEPT`); подключение `useSettingsV2.ts` / `DoctorThemeSelectorCard` / 1-ZIP поддержки идёт в `H-33 P2` строго после закрытия `H-7`.
  3. `DF-BUG-03` (**Захардкоженные `0`**): `payrollSettlementHandlers.ts:186` хардкодит `bonusesTotalKopecks: 0`, а `DoctorShiftDrawer.tsx:166-194` передаёт `breakMinutes: 0` без UI интервалов → `W62` (`H-34`) и `W64` (`H-36`).
  4. `DF-BUG-04` (**Скрытый Склад у кресел & Перегруз `#schedule`**): `InventoryToolbarIdentity.tsx:37-53` прячет трансферы у кресел в однофилиальных клиниках за `isMultiBranch && !isSoloDoctor` (`W63` / `H-35`), `ScheduleGridDesktopLayout.tsx:49-52` держит 3 колонки (`isCockpitOpen` default `true`, нет Swap/истории переносов/отложенных без даты) (`W62` / `H-34`).
  5. `DF-BUG-05` (**Слепые KPI Лаборатории**): `LabOrdersFilterBar.tsx:32` скрывает 4 счётчика за `hidden 2xl:flex` (не видно на `1366–1440px`) → `W65` (`H-37`).

---

## 📊 ТРЕКЕР МЕТРИК (ОБНОВЛЯЕТСЯ ПРИ КАЖДОМ СРЕЗЕ)

> ⚡ ПРАВИЛО ОБНОВЛЕНИЯ: При любой работе субагент вносит срез с актуальными числами ДО и ПОСЛЕ. Колонка без обновления — устаревшие данные, работать по ним нельзя. Прочитай RATCHET перед стартом!

| Метрика | Исходно (20.11) | Срез (21.11) | Срез (24.11) | Срез (25.11 00:05, Wave 3) | Срез (25.11 00:54, Wave 4 + L1) | Срез (25.11 02:23, Wave 5 P1) | Срез (25.11 03:40, Wave 6 P1) | Срез (25.11 13:18, Wave 7) | Цель |
|---|---|---|---|---|---|---|---|---|---|
| API tsc ошибки | 4 | 2 | **0** ✅ | 0 (5 внешних: `branchesRoutes`,`loyaltyReferralRoutes`) | **0** ✅ (`npm run typecheck -w @dental/api`) | **0** ✅ (`npm run typecheck -w @dental/api`) | **0** ✅ (`npm run typecheck -w @dental/api`) | **0** ✅ (`npm run typecheck -w @dental/api`) | 0 |
| Shared tsc ошибки | — | 0 | **0** ✅ | **0** ✅ | **0** ✅ (`build` + `typecheck -w @dental/shared`) | **0** ✅ (`build` + `typecheck -w @dental/shared`) | **0** ✅ (`build` + `typecheck -w @dental/shared`) | **0** ✅ (`build` + `typecheck -w @dental/shared`) | 0 |
| Web tsc ошибки | 16 | 28 | **1** | **1** (`MobilePhotoUploadPage.tsx:202`) | **0** ✅ (`npm run typecheck -w @dental/web`) | **0** ✅ (`npm run typecheck -w @dental/web`) | **0** ✅ (`npm run typecheck -w @dental/web`) | **0** ✅ (`npm run typecheck -w @dental/web`) | 0 |
| `as any` в UI-ядре (ratchet) | — | — | **0** 💎 | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`) | 0 |
| `as any` в prod (non-test `git grep`) | 134 | 85 | — | — (`check:diff --all=0` по диффу) | **0** в коде (4 hits только в комментариях `api:1, web:3`) | **0** в коде (`check:ratchet=0`, `check:diff=0`) | **0** в коде (`check:ratchet=0`, `check:diff=0`) | **0** в коде (`check:ratchet=0`, `check:diff=0`) | 0 |
| `console.*` в prod без тестов | 828 | 760 | **931** | Зачищены в 5 доменах Wave 3 | **896** (`api:56` + `scripts:154`, `web:673`, `shared:13`) | **528** (`shared:0`, `api:47`+`scripts:152`, `web:329`) | **332** (`shared:0`, `api_runtime:0`+`7` строк+`scripts:152`, `web:173`) | **169** (`shared:0`, `api_runtime:0`+`7` строк+`scripts:152`, `web:10`) | 0 |
| `/ 100` float в UI (ratchet) | >400 | 274 | **0** 💎 | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`, `check:diff=0`) | **0** 💎 (`check:ratchet=0`, `check:diff=0`) | **0** 💎 (`check:ratchet=0`, `check:diff=0`) | **0** 💎 (`check:ratchet=0`, `check:diff=0`) | 0 |
| Route без `organizationId` (AST/файл) | 46* | 387 | 387 | Закрыты в 5 доменах Wave 3 | **23** файла / `178` роутов из 1542 | **34** / `321` файлов без `org/tenantCtx/requireClinical` | **30** / `321` файлов без `org/tenantCtx/requireClinical` | **30** / `320` файлов (~25 `[ПРОВЕРЕНО: ЧИСТО]`) | 0 |
| Route без `db.transaction`/`withTenantCtx` | 88%* | 170 | 170 | Закрыты в 5 доменах Wave 3 | **119** файлов с мутациями | **108** / `231` мутационных файлов без `tx/withTenantCtx` | **94** / `231` мутационных файлов без `tx/withTenantCtx` | **91** / `230` (ручной `idempotencyKeys`: **0**) | 0 |
| Route без `Idempotency-Key` в тексте | 93%* | 197 | 197 | Закрыты в 5 доменах Wave 3 | **107** из 212 (покрыто `idempotencyPlugin`) | **137** / `231` (под защитой `idempotencyPlugin`) | **124** / `231` (под защитой `idempotencyPlugin`) | **124** / `230` (под защитой `idempotencyPlugin`) | 0 |
| Пустые `catch {}` | 3 | 0 ✅ | **0** ✅ | **0** ✅ | В Wave 3–4 вычищено (`check:diff=0`) | В Wave 5 дочищены в Non-UI & Web A/B (`check:diff=0`) | В Wave 6 дочищены в Radiology & DocsPortal (`check:diff=0`) | В Wave 7 дочищены (`check:diff=0`) | 0 |
| Грязных файлов в worktree | — | 774 | 790 | ~449 | **2** (`.data` + `SKILL.md`) | **2** активных файла внешнего `[Fixer-4B]` | **0** ✅ (после коммитов Wave 6 и RATCHET) | **0** по Wave 7 (внешние `package.json`/`scripts`/`.data` оставлены) | 0 |
| DDL-миграции Postgres 18 | 258 | 270 | 276 ✅ | **285** ✅ (`check:migration-drift=0`) | **285** ✅ (`check:migration-drift=0`) | **286** ✅ (`check:migration-drift=0`) | **286** ✅ (`check:migration-drift=0`) | **286** ✅ (`check:migration-drift=0`) | 286+ |
| Таблицы Drizzle ORM | 203 | 214 | 216 ✅ | **219** ✅ (49 enum, 3091 кол.) | **219** ✅ (`3091` колонок, `49` enum) | **219** ✅ (`3091` колонок, `49` enum) | **219** ✅ (`3091` колонок, `49` enum) | **219** ✅ (`3091` колонок, `49` enum) | 219+ |
| Кубик-дефектов (`random`, 175 точек) | — | 28 | 28 | **18** (`seed 42`) | **17** (`seed 42`; **0 Zod**) | **18** (`seed 42`, `157/175`) | **1** (`seed 42`, `174/175`, 99%) | **1–3** (`random`: 98–99%; `--strict`: `174/175`) | 0 |

---
