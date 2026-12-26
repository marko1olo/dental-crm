# 🚨 SYSTEMIC ROT RATCHET — ЖИВОЙ РЕЕСТР СИСТЕМНОЙ ГНИЛИ 🚨

> СТАТУС ДОКУМЕНТА: БОЕВОЙ РЕЕСТР. Каждый агент и субагент ОБЯЗАН свериться с этим файлом перед работой.
> Единый Диспетчер: [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | Стратегия Будущего (`PILOT-0 → Horizon v4`): [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) | Реестр 36 мин: [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md)
> Починил пункт → лично обнови статус (✅ FIXED + дата + коммит + инструментальное доказательство).
> Нашёл новую гниль → впиши сюда.
> Последнее обновление: **2026-12-26** (`HEAD = a067383d51`, **`DDL 0355`** в `main`, **`08X` 18/18 DONE**, **`08W` A+B DONE**, **`08Y-1/2/5` + Route Waves 1/2/3A DONE**, `check:migration-drift = 0`, `check:superuser-bypass = 0`, `check:backend-rot = 0`, `check:route-factories = 0/0 finOptIdemp`, `check:test-safety = 0/0`, **`ZERO_UI_CALLER_API_EXPORTS = 0 из 665`**, **`OUTSIDE_SERVICES_ZERO_UI (*Api*.ts) = 0 из 1 115`**, `48` дублей/мёртвых/8y роутов снесено по 2FP, `test-unsafe-double-cast = 489` (`495→489`), `check:scripts-budget = 205/205`, **`296+` живых 4-State PNG** отсмотрены Flash-критиками, заведены системные классы `ROT-036..ROT-040`). В этом файле хранятся **только актуальные замки (`2026-12-23..26`) и открытый техдолг**; история закрытых волн `20.11–22.12.2026` перенесена 1:1 в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md).
> ⚠️ **`ROT-016` (P0):** на `2026-12-14` пофайловая зачистка worktree: `H-10/W11`, `W12D`, `W12A`, `H-49 P1`, `HYB-01..04`, `MINE-37/38/42`, `H-57A/58`, `05C/RBAC`, `W21/0345 + H-54/0346` (`bb4a54e09a`), `P0UiRoutingCopilot` (`f6eb6349c8`), `W11-Radiology` (`719f262904`), **`H-57AB`** (`157253017b`), **`H-17 W23-B`** (`6c2aa58974`), **`H-53 A..D`** (`342ae9b425`), **`showcase`** (`8719790ca6`), **`H-49P2 + H-42`** (`f36c07a14b`), **`ACCESSIBILITY.md`** (`0fe1c93aed`), **`H-58B`** (`2d21c81853`), **`H-2 / W02`** (`3a094ae26b`), **`H-17 W23-C`** (`ab3037a2c6`), фикс возвратов `invoiceMixedFiscalBuilder` (`08d546c09a`), **`W12B2`** (`a1ad8ae33c`), **`H-5A W06C`** (`85c29989`) слиты L1 в `origin/main`; в работе 4 слота: `W12C` (`6bf1d34a`), **`H-62` (`a142fdc5`)**, **`H-17 W23-D` (`e00f5cff`)**, **`H-17 W23-E` (`0d1a2235`)**.

> 📦 **АРХИВ ЗАКРЫТЫХ ОТЧЁТОВ:** Все закрытые `Claim`-замки (`до 08.12.2026`, в т.ч. `Horizon-Sapper-Batch13`), закрытые пункты `ROT-001/003/004/005/006/012/013/014` и отчёты разделов `## 9..36` перенесены 1:1 без сокращений в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md). В рутинной работе архив **НЕ читать** (Закон №0 `1..EOF` на него НЕ распространяется) — открывать только для исторической справки.
---

## 🔒 АКТИВНЫЕ CLAIM-ЗАМКИ (`2026-12-23 — 08S Agent Harness v2, CBCT R1–R7, Dead Routes Batch 10A/B/C, Iron Guards & 08T`)

- ✅ **Опубликовано на локальном `main` (`HEAD = 20ec0d02ea`, `PASSED WITH SKIPS: gitleaks`):**
  - `bfc0941c47` (`Fixer-Desktop`, 51 файл, `+3638/-286`): `dente-hw-agent` TLS loopback, `win32DesktopWorker.cjs`, `osControlBridge.cjs`, 6 Windows OS тулов, `37/37` Electron + `35/35` API + `26/26` Web PASS.
  - `1ded7371f9` (`Fixer-Harness`, 39 файлов, `+3039/-712`): Frozen Core `24/25/32`, `discovery/` + `resilience/`, opt-in privacy (`maskPatientPhi=false`), `buildDeterministicActionReport`, mobile History button.
  - `b9a63fd334` (L1 stitch, 10 файлов): `desktop_native = 38` тулов, cold prefix `-72%`, `HARD_LOCK` на `desktop_processes(kill)` + `TAINT_LOCKED_DESKTOP_ACTIONS`.
  - `05d0dbf49c` (L1 rules/skills, 13 файлов): Суверенный L1 + автономный само-пропиздон субагентов + восстановление флагов MCP.
  - `fc2466c84b` + `718740bcc8` (`Fixer-Security-W71`, 33 файла): починен `cohortRoutes`/UUID билд, SSOT `demoMode`, заблокирован demo-auth bypass, DDL **`0353_public_route_index_hmac_pepper.sql`** (чистый SQL RFC-2104 HMAC-SHA256, `check:migration-drift = 0`), `speechLive.ts` WS hardening, разблокирован `solo_doctor` в `dicomRoutes.ts`, fail-closed `deploy/`.
  - `8b32f38e93` (`Fixer-Frontend-UX`, 67 файлов, `+1481/-893`): `D-08`, `D-09`, `D-14` (`90→73`), `D-15` (`LeadFormModal`→`DenteDrawer`, z-index `20..200`), `AppBootSplash`, `<DenteVirtualList>` на мобильных списках (`207/207 PASS`).
  - `6246e7266f` (`Neon-1` CBCT R1–R7, 40 файлов, `+11796/-1313`): универсальная FOV-aware Viterbi выпуклая дуга, подавление металл-бликов, film-grade OPG (`82/82 PASS`, слепой критик пройден).
  - `84d6c97cd9` (`Batch 10A`, 20 файлов, `+3455/-86`): **`apps/api tsc = 0`** + подключены **19/19** живых маршрутов аналитики/отчётов (`ExecutiveDashboard`, `AnalyticsInsightsPanel`, `RebookingConversionPanel`, `79/79 PASS`).
  - `c35754f290` (`Batch 10B`, 19 файлов, `+4460/-13`): подключены **29/29** живых маршрутов PG18 (Perio v2 `10`, Loyalty/Abonements/Referrals `11`, Calendar Sync `5`, Booking Channels `3`, `98/98 PASS`).
  - `64542146a9` (`docs(08S,ratchet)`, 3 файла): полная Mermaid-схема агентного контура + Мины 13–20 в `08S` / `08S-SYNC`.
  - `958e46d4fd` (`Batch 10C`, 67 файлов, `+2933/-743`): снос **38** `--live` 2FP-алиасов + **5** мёртвых роутов, проводка **19** живых маршрутов PG18 (SanPin/Supply/Mobile-App/Surgery), дедуп `H-57C` (`321→310`).
  - `8557c501d3` (`Fixer-RedTests-Boot-And-Demining`, 4 файла): починены 6/6 красных подтестов (`AppBootState`/`OverlayLoadingFallback`/`TopBarClinicSelector` + `deepBackendUuidDemining` на живых staff-сессиях, `57/57 PASS`).
  - `1f96c88cb6` (`Fixer-Agent-Sync-08S`, 18 файлов, **DDL `0354`**): `0354_copilot_event_log_and_cross_device_sync.sql` (`FORCE RLS`, `runtime_mode`, atomic `last_seq`, `tainted_labels` union), WS-комнаты post-commit, `GET /events?afterSeq=`, `POST /runs/:runId/stop`, `dente_clinic_outbox_v1`, `check:migration-drift = 0`.
  - `8fdd0dcbba` (`Fixer-Agent-LiveUX-Anim`, 22 файла, `+2985/-289`): `copilotToolHumanLabels.ts` + SSOT `stripTechnicalJargon` в `apiResponseHandler.ts`, живой ReAct-степпер `CopilotThinkingIndicator.tsx`, `.low-spec-mode` анимации, сворачиваемая сводка `executedSteps`, кнопка Stop (`6/6` + `71/71 PASS`).
  - `1f7082af2a` (`Guard-Hardener-IronGate-And-BackendRot`, 4 файла, `+1073/-96`): `check-superuser-bypass.mjs` (SQL RLS сканер 37 миграций + обходы конкатенации/алиасов), `check-staged-safety.mjs` (Baseline Inflation + `allowAdminSecretBypass` + raw `x-organization-id` + скрытые `catch` + I/O casts + фикс FP на блок-комментарии и non-UI JSDoc `IndexedDB`), `backend-rot-rules.mjs` (`48/48` + `11/11 PASS`, `check:scripts-budget = 205/205`).
  - `20ec0d02ea` (`Fixer-Agent-Complete-P0P1`, 31 файл, `+3445/-2573`): `jsonrepair` + синхронизированный `package-lock.json`, `crm_call` `.strict()` `repair_hint` + `allowedKeys`, 10 конфиг/C1-C4 тулов + `mcp_gateway`, `confirmAction` 3 среды + `undoBatchId`, `buildDeviceSwitchContextNote` 3 режима + `previousRuntimeMode` из PG18, History Tool-Call Folding с сохранением `ok:false`/`TAINT_LOCKED`, SSE 1-в-1 с `08S LiveUX` (`callId`/`domain`/`action`/`summaryRu`/`durationMs`), `rfPolicyRouter` SSOT (`63/63` api + `51/51` relay + `34/34` web PASS, `tsc 0`).
- ✅ **Дополнительно посажено на `main` (`2026-12-23`, `HEAD = afda87393d`, `PASSED WITH SKIPS: gitleaks`):**
  - `82f75cae12` (`docs(08T,08U)`, 7 файлов): спецификации `W78–W82` и `W83–W84`.
  - `94e080440b` (`Fixer-ProdRuntimeMines`, 18 файлов): fail-closed T-Bank/СБП `Amount`, снос `applyLocalFallback` в `useRegister.ts`, `DemoSeedForbiddenError`, откат Telegram-кода при сбое БД.
  - `8b1176b3c1` (`Fixer-D16-D01 Wave 1`, 19 файлов): `requireStaffToken: true` на 15 фин/аналитик роутах + `required_header` на 12 мутациях (`134/134 PG18 PASS`).
  - `12b61d6a8c` (`Guard-Hardener-AntiFakeTests`, 6 файлов): усиление `code-health-ast`, `check-test-safety`, `check-route-factories` и `dice-audit` (`29/29 PASS`, `scripts = 205/205`).
  - `6255da81b3` (`Fixer-08T v1`, 16 файлов): базовая lazy БЗ и 5 ролевых треков (`82/82 PASS`, `copy-slop = 0`).
  - `a150e0919a` (`Fixer-H57C` + L1 Route Ratchet, 62 файла): дедуп клиентских `fetch()` в SSOT `*Api.ts`, закручены `KNOWN_DEAD_ROUTES 159 → 85` и `MAX_MULTIPLE_IMPLEMENTATIONS 321 → 290` (`288` факт), `5/5` красных сьютов (`99/99 PASS`).
  - `362c904d3a` (`Fixer-08U`, 28 файлов, `+4291/-1604`): `DenteRingGauge`, `DenteProgressBar`, прокачанные `DenteStatTile`/`DenteCard`/`DenteTooltip`, распил `DenteRechartsImpl 1335L → 43L` + 5 модулей, Chart System 2.0 (`66/66 PASS`).
  - `2c225fdf16` (`Fixer-UiPurityZero`, 61 файл): выжжено `60/65` нарушений `check:ui-purity` и `52` монстр-`z-index` в шкалу `20..200`, починены `DoctorClinicalTrainingTour` (`8/8`) + `onboardingFinishAutonomy` (`4/4`, итого `71/71 PASS`) + `7` `web tsc` ошибок (`36 → 27`).
  - `afda87393d` (`Fixer-D01D16 Wave 2`, 37 файлов): `requireStaffToken` + `required_header` на 15 маршрутных файлах (`277/277 PG18 PASS`, `api tsc = 0`), **оба бэкенд-храповика закручены в чистый `0/0`**: `financialOptionalIdempotency: 2 → 0` (`check-route-factories.mjs`) и `test-source-grep: 3 → 0` (`check-test-safety.mjs`, все 6 анти-фейк правил `0/0`).
- 🔍 **Визуальная Комиссия (`3f9a1620`, завершена и убита `2026-12-23`):** сняты и отсмотрены глазами **64/64 PNG** в `docs/proofs/visual-commission-2026-12-23/` (`1/8 ACCEPT`, `7/8 REJECT`, `21` дефект `VC-01..VC-24`, временные `:4100`/`:5173` остановлены). По постоянному правилу дефекты розданы обратно оригинальным авторам (полный леджер — в [`08T` §5](./.agents/architecture/v2-horizon/08T_PRE_RELEASE_MULTI_WAVE_AUDIT_ONBOARDING_AND_ILLUSTRATED_KB.md)).
- ✅ **Посажено и запушено в `origin/main` (`2026-12-24`, `cb867ce1b1..c812cf5b86` + `a049f038`, `PASSED WITH SKIPS: gitleaks`):**
  - `cb867ce1b1` (`42283801`, 59 файлов): `HM-04..HM-17` — `unloadMutationId` UUIDv7 + 60 KiB keepalive cap, `resolveRealVisitId`, гонки смены пациента, `clinicTimezone` полночь (`8/8 PASS`, `web tsc = 0`).
  - `6164e6c092` (L1, 3 файла): снос мёртвого `sendBeacon` алиаса `POST /api/visits/:visitId/draft/autosave`, закрутка `MAX_MULTIPLE_IMPLEMENTATIONS = 289` (`visits.test.ts 27/27 PASS`).
  - `86d735842a` (`f83f5f84`, 9 файлов, **`2× flash ACCEPT`** `833178fd`): закрыты `SanPin` mobile HIG (`chr 301→122px`), `Loyalty` `<DenteSelect>`, `Integrations` 1-row (`75/75 PASS`, `ui-purity=0`, `buttons=0`).
  - `d470be7bf7` (`4366fb68`, 16 файлов): `08V` Master-PC → Cloud `AES-256-GCM` offsite backup (`DENTETB2`) & delta push (`DENTEDL1`), Shrink Guard, BIP-39 DR + починен корень `waveB4OfflineSyncLanAndWsStress` (`51/51 PASS`).
  - `cbbb0f3a01` (`1036677e`, 23 файла): `08V` Cross-OS macOS `:4443` + Linux `systemd`/`ufw`/`firewalld` + `electron-builder` mac/linux (`19/19 PASS`).
  - `c812cf5b86` (L1, 1 файл): `08R` §7 Modular Cloud (`deepseek/deepseek-v4.1-flash-1214`, 13-key sticky pool) + Cloptima AI Gateway (16 Gemini моделей, 0 секретов).
  - `a049f038` (`Fixer-AgentHarness-R3`): 2026 `1M` реестр окон (`workingContextBudget=160k`), KV-cache гистерезис (`65%`), Tier-2 Lite LLM + Tier-3 HTTP 400 recovery, `cached_prompt_tokens` SQL-квота, маскировка `clop_vk_*` (`65/65 PASS`, `shared+api tsc = 0`).
- ✅ **Посажено и запушено в `origin/main` (`2026-12-24`, `e4a2050cff..d8b33617fd`, `15` коммитов, `PASSED WITH SKIPS: gitleaks`):**
  - `e4a2050cff` (`DeadRoutes-Batch11`, `2× flash ACCEPT 9.4/10`): `KNOWN_DEAD_ROUTES: 85 → 63`, 22 роута 1:1 в живой UI + 2FP снос 5 сирот.
  - `e72b5156c0` (`AgentHarness-R4B`, `2× flash ACCEPT 9.5/10`): контекст-телеметрия, single-CTA confirm, CRM sync, `?date=` deep-link + `08S §13`.
  - `66c2290547` (`ROT-034 Wave 2A`, `2× flash ACCEPT 9.4/10`): Cashbox/TreatmentPlans/Lab `29 → 0`, dedup `x-report`.
  - `6a1c5a7891` (`ROT-034 Wave 0 / H-57E-Gate`): AST zero-UI API храповик (`181 → 50`, `1.5s`), staged `ANTI_POTEMKIN_ZERO_UI_API_EXPORT`, классификация V3/Control-Plane (`48/48 PASS`).
  - `bdf05de99a` (`ROT-034 Wave 2B`, `2× flash ACCEPT 9.4/10`): Settings/Docs/Schedule/Imaging `27 → 0`, 2FP снос 2 календарных дублей.
  - `67666938c9` (`ROT-034 Wave 3A`, `2× flash ACCEPT 9.2/10`): Comms/Telegram/Marketing/Tasks `32 → 0`, RFM dark contrast & mobile tasks.
  - `5d879b5416` (`GuardHardener-PhantomFallbacks`, 20 файлов): 3 AST-правила (`phantom-clinical-default`, `phantom-actor-fallback`, `silent-number-zero-fallback`) + чистка 13 P1 бэкенд-роутов (`49/49` + `17/17` + `5/5 PASS`).
  - `559c8aa2eb` (`ROT-034 Wave 1`, 91 файл, `2× flash ACCEPT 9.5/10`): ClinicalCore `patients/emr/visit/anesthesia/photography` `34 → 0`, 2FP дедуп + фикс `isDirty` черновика.
  - `e135a037b9` (`08V LAN Topology + Red-Team`, 40 файлов, `2× flash ACCEPT 9.3/10`): PIN rate-limit `429`, DHCP `.102→.105` auto-rebind, Split-Brain детектор, CMOS `-24ч`, атомарный `DENTETB2`, 8-проверочный `LanHealthWatchdogCard` (`60/60 PASS`).
  - `871845e5d9` (`Web PhantomFallbacks`, 30 файлов): SSOT `strictNumberParsing.ts`, `72 → 0` нарушений в кассе/биллинге/складе/лаборатории/согласиях (`12/12` + `155/155 PASS`).
  - `b6d3827372` (`AgentHarness-R4C`, 40 файлов, `2× flash ACCEPT 9.6/10`): 4-слойная прозрачность `08S §13` (`reason_ru`, `step_note`, `stepOutcome`, `CopilotTurnSummaryCard`), 0 дублей, SSOT `sanitizeClinicalAiOutput` (`76/76 PASS`).
  - `2bbb2717e2` (`ROT-034 Final Free-11 + ClinicalTails`, 41 файл, `2× flash ACCEPT 9.5/10`): финальные 11 свободных экспортов (`50 → 39`, `only_unmounted_ui_callers: 1 → 0`, `EgiszMonitor` смонтирован), `LostPatientsPanel` на `navigateClinicHash`, Кресло 2 split-shift `09:00–15:00` / `15:00–21:00`, `ClinicalGuidanceHost` mobile HIG.
  - `d0c3188423` (`ClinicalModals PhantomTooth Purge`, 20 файлов): `41 → 0` фантомных зубов `16/11/36/55`, актёров и тихих нулей в `endo`/`imaging`/`diagnostics`/`emr`/`orchestrator` (`87/87 PASS`).
  - `ff577eeb52` (`Shared+API PhantomFallbacks`, 191 файл): SSOT `parseStrictFiniteNumber`/`parseStrictInteger`/`parseStrictRublesToKopecks` в `money.ts`, фикс `importDataHelpers.ts` (`"15 000"→15000`), `282` выжженных нарушения в `packages/shared + apps/api` (`3710/3710 PASS`).
  - `78fb10df9f` (`GuardHardener-AntiBypass-V2`, 9 файлов `scripts/**`): закрыты 10+ обходов халтурщиков (`swallowed-promise` блоком, `ts.isBindingElement`, ленивый `useState`, `+raw || 0` + замаскированные тернарники, денежные `parseFloat`/`parseInt`, голый `<div />`, SUT `verify*` без `assert`, `masked-silent-catch`, `Object.assign`/I/O касты, потёмкинские `void apiFn`/`if(false)` в `route-topology`), закручены `MAX_ZERO_UI_CALLER_API_EXPORTS: 50 → 39`, `MAX_MULTIPLE_IMPLEMENTATIONS: 289 → 286`, `scripts = 205/205` (`82/82 PASS`).
  - `f447292510` (`DocumentsAndPrint`, 50 файлов): выжжены фантомные актёры (`16 → 0` + 30+ семантических), тихие нули (`2 → 0`) и 4 XSS-дыры в печатных A4-генераторах через SSOT `escapeHtml` (`232/232 PASS`).
  - `79876ebfb9` (`PayrollAndSettings`, 37 файлов): SSOT `StrictNumericDraftInput.tsx`, `51 → 0` тихих нулей и `12 → 0` фантомов в `staffPayrollEngine.ts`, сделке, депозитах, планах лечения и расписании (`76/76 PASS`).
  - `fa64f57b34` (`W74 / H-75 Api ClinicTimezone & FakeRequisites`, 43 файла): `clinicTime: 23 → 0`, `locale_date_missing_timezone: 9 → 0`, 12 скрытых UTC-багов + 4 продовых фантома реквизитов + 3-поясные полночные 6Г-тесты (`6/6 PASS`).
  - `d8b33617fd` (`AntiBypassV2-ZeroNewLegacyDebt`, 21 файл): все 4 новых правила `AntiBypass-V2` обнулены по всему репо (`masked-silent-catch 3→0`, `test-phantom-html-only 1→0`, `test-sut-verify-as-assertion 2→0`, `test-masked-weak-only 13→0`) + последние 4 хвоста (`silent-number-zero-fallback` в `shared+api = 0`, `236/236 PASS`).
- ✅ **Тихое окно (`2026-12-24`, `0` активных слотов):** `sanitary-baseline.json` затянут (`masked-silent-catch = 0`, `test-phantom-html-only = 0`, `test-sut-verify-as-assertion = 0`, `test-masked-weak-only = 0`, `phantom-clinical-default 110→62`, `phantom-actor-fallback 539→351`, `silent-number-zero-fallback 308→155`, `test-unsafe-double-cast 868→495`, `floors.tests = 23 119`), `11/11` релизных гейтов PASS, граф `codebase-memory` переиндексируется.
- ✅ **Посажено и запушено в `origin/main` (`2026-12-25`, `b931c98751..828aaa275f`, `20` коммитов, `PASSED WITH SKIPS: gitleaks`):**
  - `b931c98751` + `0474ca295b`: `17/17` keyset sync pagination, выжжены `7` XSS/SVG-синков в `19` `dangerouslySetInnerHTML`, SQL-лимит `GET /api/patients`, shutdown `20` `setInterval` + `BoundedTtlMap`.
  - `340e628d6b` + `be5ed3d5e8` (`DeadRoutes Batch 1+2`, `2× flash ACCEPT 9.2/10`): **`KNOWN_DEAD_ROUTES: 63 → 37`**, **`ZERO_UI_CALLER_API_EXPORTS: 39 → 0`** (`0/665`), `multipleImplementations: 285 → 273`.
  - `08X` **Радар забытых зон — `18/18 DONE`:** `#5/#6` `e67418bf45` (8 эквайринг-адаптеров, монотонная FSM, семейные возвраты), `#14/#18` `f22130b6eb` (гонки онлайн-записи, 152-ФЗ ТВ-зал, дедуп напоминаний), `#11/#12` `d7a837453f` (ЗТЛ переделки `BIGINT`, FEFO/BOM, Soft Negative Stock), `#7/#8` `0fa4ef3a6c` (рассрочки FIFO `BIGINT`, гонки лимитов ДМС), `#13/#15` `0169777a38` + `e590eba06b` (телефония, active caller SSOT, `HEIC` OOM/EXIF, PACS `.tmp`), `#3/#16` `6b48e13229` (`branchSwitchBarrier`, TopBar, stale OAuth, **`2× flash 9.7/10`**), `#1/#2` `9039e08b0f` (атомарные инвайты, пустой старт, `auth.test 40/40`, **`2× flash 9.5/10`**), `#9` `6521906e65` (пагинация A4, `<15/<18`, НДФЛ net `BIGINT`, 4 touch-canvas, **`2× flash 9.5/10`**), `#4` `0034a22418` (атомарный merge, СНГ телефоны, `409` архив, **`2× flash 9.5/10`**), `#17/#10` `ec0ed08ae0` (импорт BOM/кодировки/`money.ts`/семейный телефон, BOLA/FDI/TZ нишевых студий, `6/6` PG18).
  - `08W` **Пароли, PIN, сессии & BIP-39 — `100% DONE`:** `08W-A` `9a9191a2d8` (`2× flash 9.2/10`) + `08W-B` `810c88bd81` (**`DDL 0355`**, `auth_recovery_tokens` `FORCE RLS`+`initPlan`, 12 слов BIP-39 A4, анти-DoS `(ip+id)`, strict loopback, LRU-сессии, `ReauthOverlay`, `clinicSecurityPolicy`, **`2× flash 9.5/10`**, `migration-drift = 0`, `superuser-bypass = 0`).
  - `d6eed7ed1a` (Pricelist `BigInt` & CSV): единый `BigInt` half-up пересчёт, `serviceIds: []` guard, Zod bounds, SSOT `escapeCsvCell` (`6/6` PG18).
  - `020e6d3e57` (`API SSOT`): `marketing` `escapeCsvCell` SSOT, 2FP снос `resolveOrthoInvoiceTotalKopecks`, актуализация `wave8` (`11/11`) и `neon12` (`9/9`).
  - `828aaa275f` (`appointmentConfirmation:501`): `includeExpired: true` для `appointment_action_code` + защита `resolved.expired` в `markActionCodeUsed` (`21/21 PASS`).
- ✅ **Посажено и запушено в `origin/main` (`2026-12-25..26`, `d687041056..a067383d51`, `12` коммитов, `PASSED WITH SKIPS: gitleaks`):**
  - `d687041056` (`shared,ortho`, `50/50 ×2`): снесены фантомные дефолты ортокарты и ложные диагнозы `1.8×/0`, честные null-safe схемы и A4/CDA рендереры.
  - `c433c57c18` (`fiscal,bom`, `89/89 ×2`): убраны фейковые нулевые ФН/ФД/ФПД, сохранены `null` пороги BOM, 2FP-снесён шим `useFiscalOperations`.
  - `2adf86545f` (`sanpin`, 42f, `118/118 ×2` + `29/29`): выжжены фейковые актёры, бренды/серийники (`Дезар-4/7`, `Pozis`, `MEL-2024-*`) и UTC-дрейф в SanPiN API (9f) и 27 Web-генераторах.
  - `befbb27cf5` (`lab,web`, 56f, `146/146 ×2`): очищены фантомные дефолты/UTC в 13 `components/lab/*.ts`, 2FP-снесены 3 дубля-шима (`components/visit/VisitView.tsx`, `lowSpecHddOptimizer.ts`, `native/runtimeRouter.ts`), переключены 35/37 импортов `offlineStorage`.
  - `733a34ef17` (`visit,print,sanpin,storno`, 13f, `48/48 ×2`): закрыты 5 прод-багов — зависание сохранения на HTTP `409` (CRDT-слияние + 1 retry + outbox + защита от дабл-клика), гонка `onload`/`.unref()` печати iframe, предупреждение частичного биндера СанПиН, утечка `err.message` в 500 `stornoOperationHandlers`, RBAC `L05`.
  - `b29bd3c991` (`api,routes`, 30f, `PG18 ×2`): 2FP-снесены **6** мёртвых/alias роутов + 2 сироты (`getInvoiceByIdHandler`, `sberInvoiceLookupHelper`), разблокирован `r1`-сьют.
  - `af6714078a` (`security,imports,routes`, 19f, `95/95 ×2`): закрыт CSV Formula Injection в `dirtyDataFieldSanitizers.ts` через SSOT `@dental/shared` `escapeCsvCell` (с сохранением `+7...`), 2FP-снесены **2** мёртвых роута (`messages`, `sign-ukep` + 2 файла) и 2 шима.
  - `1a38b9310d` (`sanpin,dicom,routes`, 16f, `46/46 API + 67/67 Web ×2`): 2FP-снесены **4** запрещённых `8y/8aa` роута крафт-пакетов (+ 6 хендлеров), добавлен `cbctPlanningMarkupAdapter.ts` и тесты Wave F1 — **`OUTSIDE_SERVICES_ZERO_UI (*Api*.ts)` достиг `0 / 1 115`**!
  - `9f0b1e2539` (`lab,sanpin,tests`, 10f, `49/49 ×2`): единый SSOT `formatRuDate` на `clinicTime`, нейтральные бактерицидные пресеты, синхронизация тестов голоса/кресла.
  - `b8abdaddc4` (`security,print,imports`, 10f, `100/100 ×2`): закрыт **`08Y-5` HTML print XSS** (`warrantyCertificateSections.ts:75`), добавлен `stripExecutablePrintScripts` в `fiscalPrintingBridge.ts` & `hardwareDispatcher.ts`, починен двойной множитель `totalRub * quantity`, фейк-лицензия `ЛО41-01137-77`, `"Кассир-администратор"`, `"г. Москва"`, host TZ в `printableRosterSchedule.ts`, восстановлен `imports.test.ts 4/4 ×2`.
  - `239c96d3b3` (`Route Wave 3A`, 43f, `29/29 PG18 ×2`, `API tsc = 0`): 2FP-снесены **15** мёртвых/alias роутов (10 raw SOAP/FHIR `egisz/n3health/*`, 2 billing, фейк `sip/credentials` + `generateWebRtcSipCredentials`, `PUT /api/staff/:id`, `cryptopro` alias) + `utils/platform.ts`.
  - `a067383d51` (`Route Wave 2`, 20f, `+428/-287`): 2FP-снесены **21** дублирующий alias-роут списаний/накладных/леджера, перенесены 2-уровневые нормы VN/VI в `writeOffAuditTrail.ts`, `test-unsafe-double-cast: 495 → 489` *(итого `48` мёртвых/дублирующих роутов снесено по 2FP!)*.
- 🔒 **Активные слоты & Готовое на диске (`2026-12-26`, 8 слотов на паузе `429` до восполнения квоты — возрождаются `send_message`, НЕ дублировать!):**
  - 🟡 **ГОТОВО НА ДИСКЕ (ожидает Flash-приёмки `631d739c` → `--only` коммит):** `Batch 1 R4` (`3416e4b0` завершён и убит, `135/135 ×2` + `53/53 ×2`, `scoped tsc = 0`, 0 ссылок на удалённый `apps/web/src/lib/offlineStorage.ts`): `08Y-3` тур (`pCTA=1` на `#schedule`), `Surgery R4`, `SanPin` (`SterilizationBatchCycleModal`/`SanPinSterilizationJournal`/`GlobalToast`), `Orthodontics` (`null` старт, `"31,5"`, `Zero-Leak Draft`, карта в `#documents`), `cbctPlanningMarkupAdapter` без `: 36`.
  - 🔒 **`ef1d23e7`** (`scripts/**` — усиление сторожей `ROT-039`, на финишной прямой `scripts/tests/*.test.mjs`): `ANTI_BROKEN_STATIC_NAMED_IMPORT`, `ANTI_5XX_ERR_MESSAGE_LEAK`, TZ/даты, `<input type="month">`, статический SVG `#id` в `odontogram/**`, `Math.random()`/UUIDv7-срез, `window.location.reload()`, фейк-`setTimeout >= 1000ms`, `readFileSync` на DICOM/бэкапах, демо-адреса, `check-copy-slop` + `route-topology.mjs` (`-10` N3, `MAX_MULTIPLE_IMPLEMENTATIONS: 260 → 246`, `OUTSIDE_SERVICES → 0`).
  - 🔒 **`44149dbf`** (Ильяхов `check-copy-slop --all` `82 err / 145 warn → 0` + 4 AST-фантома с проверкой 54-ФЗ KKT + `valkeyPubSubBridge.ts` local-only без спама `127.0.0.1:6379` — на финальном скане).
  - 🔒 **`f5b94514`** (`Route 3B` + `QuickBookingDrawer` + `slotLeaseRoutes.ts` (`leaseId` против гонки `keepalive DELETE` + BOLA) + `TaxSystemSelector` + `TelephonyAndDadataPanel` + `AccountingPeriodsModal` + 5 дефектов Портала + `useTelegramPortalCabinet.ts` + `statutoryCatalogCache.ts` → `webCallsExistingRoutes = 0 fail` — на финальных гейтах).
  - 🔒 **`f149ff62`** (`CoreFlow` по 44 PNG `1ec81014` — **`ROT-036/037/038`**: единый SSOT долга в `*Kopecks` для `#patients`/`#cashbox`/`#finance`/`#shift`, 31 невидимый зуб Wheeler 2.5D, коллизия `СЧ-2026-01A000`, статус смены, `#pricelist` 6-этажный хром/заголовок/4× `A11.07.010`/фейк-маржа, `#visit` таймер `113ч`/шапка, `#schedule` сетка + `fixed bottom-[0-6]` коллизии).
  - 🔒 **`cf404414`** (`Charts/Triggers/Pipeline/Leads/Tasks` по 98 PNG `e6099b90` — **`ROT-037/038/040`**: `ExecutiveDashboard` табы, `Ср. 57K ₽`, обманный 75% бар `CuratorDashboard`, ROMI, Когорты/Тепловая карта, `ЕСЛИ→ТО` Автопилот, шаблоны `в завтра`, 24ч каденция, `Honeypot`, Канбан `#pipeline`, гонка гидратации `#leads`, Центр Задач `#communications` на 1-й экран, `#shift` `K-01a000`, `Открыть офлайн-копию`).
  - 🔒 **`da11553f`** (`Copilot/AI-MCP/Lab/CBCT/Rx` по 88 PNG `0e5dd624` — `DentaAssistantDrawer` & `CopilotStudioActionsTab`, `ItAdminSecretsTab` `Зашифров\nанный`, `ItAdminMcpAndSkillsTab` `Lazy`/`slug`/`mcp_config.json`, `SettingsWorkspaceShell` сброс вкладки `<768px`, `AiAndVoiceSection`, ЗТЛ `[X]`/`390px` клик/просрочка/`GuestLabPortal*`, КТ Darkroom `Захаров Иван` + `3D` таб, `PrescriptionStudioModal` 6-кнопочный футер).
  - 🔒 **`5f33410d`** (Flash-критик: финальный вердикт по `Payroll` / `Offboarding` / `MedLegal` / `ReceiptFooter-BOM` — остановился на последнем PNG `b5_18_receipt_print_mob_dark.png`).
  - 🔒 **`631d739c`** (Flash-критик: повторная 4-State приёмка `Batch 1 R4` в `docs/proofs/flash-visual-batch1-r4-reverify/`).
- 📋 **Следующая очередь L1 (`2026-12-26`, строго после закрытия текущих слотов):**
  1. **Пакет 4 (`СанПиН` — `3.5/10` из `0e5dd624`) + 4 файла `documents/` с хардкодами:** `RetroactiveBatchTab` (4 Primary CTA + наезд на таблицу), `CabinetReadiness` (2 Primary CTA + `Физиологическая норма` + обрезка `Кабинет`), `BactericidalRegisterTab` (`Дезар-4/7`, `ЦСО`), `SanPinMobileCyclesCards` & все floating CTA над `MobileTabBar` + `clinicalPackage`/`primaryIntakePackage`/`surgicalOperationProtocol`/`surgicalPackagePrintEngine`.
  2. **Привязка оставшихся живых серверных маршрутов (0 потёмкинских обёрток!):** 11 отложенных Warehouse-роутов (`batchTrackingRoutes`, `techCardNormHandlers`, `visitWriteOffHandlers`, `itemCatalog*`, `stornoRoutes`) + `POST /api/clinical-bundles/apply` (`clinicalBundlesRoutes.ts`) + 3 роута `TreatmentPlanStudioModal` (`price-freeze`, `discount-mode`).
  3. **Повторная 4-State Flash-приёмка (`>= 9.5/10`) всех починенных волн + отдельный Zero-Seed Flash-аудит «День 1 пустой новой клиники» (`ROT-040`).**
  4. **Тихое окно (`CPU < 45%`, остановить `:4100`/`:5173`):** `npm run build -w @dental/shared` → `npm run typecheck` (`0/0/0`) → обновление `sanitary-baseline.json` (`floors.prodFiles` после 2FP-сносов и затянутые лимиты) → `scripts/generate-openapi.mjs` → **`codebase-memory` `index_repository(mode:"fast", async:true)`**.
  5. **Дальше:** `DDL 0356` (`clinical_tasks`), `apps/website` A/B маркетинг-сайт (структура по лидерам рынка с явными маркерами плейсхолдеров), затем `W78–W80` (`08T`) → `W30/W31` 70-Screen E2E & 15 DoD.

> 📦 *Полная история закрытых Claim-замков (`20.11–22.12.2026`) перенесена 1:1 без потерь в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md).*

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

> 📦 *Закрытые `✅ FIXED` пункты (`ROT-001`, `ROT-003..006`, `ROT-011..014`, `ROT-022..025`, `ROT-028`, `ROT-031`, `ROT-032`) перенесены 1:1 в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md).*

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

### ROT-033: Планы и коммиты рассинхронизированы — локальные имена волн и врущие доки (P1)
- **Статус:** 🔴 OPEN (`2026-12-20`): `~60` коммитов `16–20.12` под метками `Wave 2..10`, `W40-B/C/D/g`, `solo L1 wave`, `Slot 3` — `W40` занят VKK/785н, `Wave 4` встречается дважды (`76cc7cc610`, `4058952572`); нумерация `DF-BUG-05/06` в коммитах ≠ `DF-BUG-04/05` в `ROT-019`; `00_MASTER`/`01`/`08_RELEASE` стояли на `15–18.12` (DDL `0346`) при факте `0348`. Фикс → `W73`/`H-74` (гейт `commit-msg` + `check:docs-drift`).

### ROT-034: Потёмкинские `*Api.ts` обёртки с 0 UI-вызывающих — псевдофикшенные мёртвые роуты (`181 / 639` экспортов в `37` файлах, P1)
- **Статус:** 🔴 OPEN (`2026-12-24`, вскрыто Red-Team сканом L1 `task-45332`):
  - **Масштаб:** **`181` из `639` (`28.3%`)** экспортированных функций в `37` файлах `apps/web/src/services/*Api.ts` имеют **0 вызывающих** в живом UI `apps/web/src` (вызываются только тестами или вообще никем). Топ-оффендеры: `telegramApi.ts` (`22/33`), `cashboxApi.ts` (`21/30`), `settingsApi.ts` (`18/42`), `communicationsApi.ts` (`17/32`), `patientsApi.ts` (`16/56`), `treatmentPlansApi.ts` (`14/29`), `marketingApi.ts` (`12/27`), `documentsApi.ts` (`9/11`), `emrApi.ts` (`9/24`), `visitApi.ts` (`8/26`).
  - **Первопричина:** `scripts/check-route-callers.mjs` проверял только наличие строки `fetch("/api/...")` где-либо в `apps/web/src`, но НЕ проверял достижимость `*Api.ts` из смонтированных UI-компонентов. Прошлые волны «гасили» `KNOWN_DEAD_ROUTES`, дописывая пустые функции в `*Api.ts` без единой кнопки/контрола в UI.
  - **План ликвидации (3 шага, без косметических припарок):**
    1. **Машинный храповик достижимости UI:** усилить `scripts/check-route-callers.mjs` (и `scripts/check-staged-safety.mjs` для новых экспортов `*Api.ts`) метрикой `ZERO_UI_CALLER_API_EXPORTS` (потолок `181`, монотонно вниз, БАН `+1` нового невызываемого экспорта в `*Api.ts`!).
    2. **Аудит и разборка всех `181` функций волнами (`05C` §6):** для каждой функции — либо (А) честная сквозная проводка в живой смонтированный UI-компонент (`1:1` таблица `[Роут → *Api.ts → Компонент:Строка]` + `2× flash` PNG), либо (Б) если серверный роут реально лишний/дубль — честный 2FP-снос (`git rm` роута и обёртки).
    3. **Правила и промпты:** запрет потёмкинских `*Api.ts` прошит в `GEMINI.md` (`8bf`/`8bq`), `.agents/AGENTS.md`, `PROMT_DOLBEZHKI_COMPACT.txt` и `PROMT_DOLBEZHKI.txt`.

### ROT-035: UI-раздувание десктопной шапки Расписания — пустая дыра `ScheduleChairHeader` и двойной Primary CTA (P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, остаток в `#schedule` добивает `f149ff62` по вердикту `1ec81014` `6.0/10`: пустая дыра `+ Назначить врача` в занятом Кабинете 1, `clip: 10`, красная длинная таблетка должников, `pb-24` на `390x844`).

### ROT-036: Финансовый рассинхрон долга пациента (4–5 разных сумм), статус смены и дубли `#pricelist` (P0/P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, в работе `f149ff62`, вскрыто живыми PNG `1ec81014` + `e6099b90`):
  - **Симптомы:** (1) у одного пациента одновременно 5 разных долгов (`#patients` список `921 290 ₽`, карточка `15 000 ₽`, `#cashbox` `32 700 ₽`, `#finance` `7 700 ₽`, `#shift` `3 405 990 ₽`); (2) `#finance` пишет `Смена закрыта` при активной `Смене №1` в `#cashbox`; (3) в `#pricelist` 4 одинаковых дубля `A11.07.010` подряд, ложная `Маржа 100%` при нулевой себестоимости и мобильный заголовок `Медкарта` вместо `Прайс-лист`.
  - **DoD:** единый SSOT расчёта долга в `*Kopecks` (черновик плана = `0` долга, 100% возврат = `0`, депозит/аванс без задвоения), единый SSOT статуса смены, чистый корень дедупликации `A11.07.010` + `2×` мутационные тесты + `Flash >= 9.5/10`.

### ROT-037: Коллизия обрезки timestamp-префикса UUIDv7 (`.slice(0, 4..8)`) (P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, в работе `f149ff62`, `cf404414`, сторож в `ef1d23e7`):
  - **Симптомы:** разные пациенты (`Воронов`, `Кузнецов`) получают одинаковый номер счёта `СЧ-2026-01A000`, а на `#shift` торчит тех-код `K-01a000` из-за среза общего 48-битного timestamp-префикса UUIDv7 (`40+` файлов с `.slice(0, 4..8)` просканированы L1).
  - **DoD:** реальный номер счёта/карты из БД или энтропийный хвост (никогда префикс UUIDv7!), тест на 2 разных UUIDv7 с одинаковым префиксом, статический сторож в `scripts/**`.

### ROT-038: Системная UI-деградация (31 невидимый зуб Wheeler, `fixed bottom-[0-6]` под `MobileTabBar`, 4–6-этажные шапки, 2–4 Primary CTA) (P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, вскрыто на **296+ живых 4-State PNG** `ee84bee3`/`2b433396`/`1ec81014`/`e6099b90`/`0e5dd624`):
  - **4 сквозных подкласса:** (1) `PatientsView` скрывает 31 естественный зуб (остаётся только имплант 46 — коллизия SVG `#id`/`<defs>` → `f149ff62` + AST-сторож `odontogram/**` в `ef1d23e7`); (2) `fixed bottom-[0-6]` перекрывается `MobileTabBar` в **9** прод-файлах + все floating CTA СанПиН (`f149ff62` + Пакет 4 СанПиН); (3) 4–6-этажный хром (`#pricelist` 77% высоты на `390x844`, `#visit` режет палитру статусов, `#analytics` выталкивает график за сгиб, `Recalls`/`SanPin` → `f149ff62` + `cf404414` + Пакет 4); (4) `2–4` конкурирующих Primary `#0d9488` (`RetroactiveBatchTab`, `CabinetReadiness`, `#finance`, `RevenueAutopilot`, `QuickBookingDrawer`).

### ROT-039: Слепые зоны статических сторожей, Copy-Slop Ильяхова (`82 err / 145 warn`) и локальный шум Valkey (P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, в работе `ef1d23e7` + `44149dbf`):
  - **Симптомы:** сломанный статический импорт `parseViewFromHash` уронил живой Vite в `BootErrorBoundary`; объектный `useState({...})` биометрии, `TemplateLiteral` актёры, `activeProfile.title` в ФИО, `ЦСО`, `100% норма`, `Honeypot`, `в завтра`, `mcp_config.json`, `0 9 * * 1-5`, `<input type="month">`, `.toISOString().split("T")[0]`, `5xx err.message` и `Захаров Иван` в КТ Darkroom проходили старые гейты; `valkeyPubSubBridge` спамил `ECONNREFUSED 127.0.0.1:6379` каждые 1.5с при пустом `VALKEY_URL`.
  - **DoD:** новые правила в `scripts/lib/code-health-ast.mjs` / `check-staged-safety.mjs` / `check-copy-slop.mjs` / `route-topology.mjs` (`2×` негатив/позитив тесты, `<5s` staged), `check-copy-slop --all → 0`, local-only режим Valkey без спама, оба `PROMT_DOLBEZHKI*.txt` уже обновлены (`Часть 14`).

### ROT-040: «День 1 пустой новой клиники» (Zero-Seed), гонки гидратации и мобильная потеря стейта (P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, в работе `f5b94514`, `cf404414`, `da11553f` + запланированный отдельный Zero-Seed Flash-аудит):
  - **Симптомы:** (1) `useScheduleSlotLease` давал self-lock `409` одному пользователю и гонку `keepalive DELETE` при быстром переоткрытии; (2) `#leads` редиректит на `#shift` до загрузки `hasLeadsKanban`; (3) `ExecutiveDashboard` сбрасывает клик по табам через `initialTab`; (4) `CuratorDashboard` красит 75% бара при `0 шт. · 0 ₽`; (5) `SettingsWorkspaceShell` сбрасывает `activeTab` на `<768px`, мобильные карточки ЗТЛ не открывают детали; (6) отсутствие отдельного 4-State прогона на абсолютно пустой новой клинике (`0` пациентов/счетов/задач/автоклавов).

## 🟡 SEV-3: ТЕХНИЧЕСКИЙ ДОЛГ

### ROT-010: Храповик `quality-ratchet` (касты, `!`, `silent-catch`, `6Г`)
- Статус: 🔄 IN PROGRESS — после волны `H-58B`:
  - `apps/api/src/lib/outboundCircuitBreaker.ts` (`L220,242,285,339`) подтверждён с `redactInlineUrlSecrets` + `safeLogError`, усилен тестом [`waveB5CircuitBreakerAndOpsQueues.test.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/tests/waveB5CircuitBreakerAndOpsQueues.test.ts) (`6/6 PASS` на санитизацию URL/`password=`/`access_token=`/`Basic`).
  - `apps/web/src/components/orthopedics/orthopedicCatalogData.ts` (+ `chairside/`, `selectors/`, `passport/`, `__tests__/`) переведены с float `*Rub` / `kopecksToRubles` на целочисленные `*Kopecks` (`@dental/shared` `money.ts`).
  - Живой замер `node scripts/quality-ratchet.mjs --no-tighten` (`12219` prod / `2781` test / `21055` tests): **`TOTAL DEBT: 5120 → 4952`** (`empty-catch 68→40`, `silent-catch 70→45`, `type-assertion 2496→2420`, `non-null-assertion 431→426`, `record-cast 81→78`, `test-unsafe-double-cast 1020→990`, `test-early-return-guard 954→953`; `explicit-any = 0`, `double-cast = 0`, `swallowed-promise = 0`, `test-phantom-no-sut = 0`, `test-source-grep = 0`). Остаточные долги (`empty-catch 40`, `silent-catch 45`, `type-assertion 2420`, `non-null-assertion 426`, тест-касты/гарды) выжигаются далее по непересекающимся доменам.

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

### ROT-026: Гейты «зелёные на бумаге» (S3-03..07, P1/P2)
- **Статус:** 🔄 PARTIAL (2026-12-15, L1): в `check:ready` даны зубы двум гейтам — `check:ratchet -- --no-tighten` (baseline больше не мутируется ready-прогоном; доказано: Exit 0, хэш `sanitary-baseline.json` неизменен `213DDB93…`) и `audit:dice` заменён на `check:dice` (`--strict`; прогон 200/200 clean, Exit 0). Дверь superuser закрыта (2026-12-16, L1): все 16 вызовов `withSuperuserBypass` перенесены за единственную дверь `withCrossTenantInfra` в `security/publicTokenResolver.ts` (9 файлов: tenantIterator, runStore×3, idempotencyStorageEngine, tokenHelpers, telegramOutboxScope, seedTemplates, identity, watchdogRepo, TaskQueueService×6); `check:superuser-bypass --strict` в `check:ready` — Exit 0 (total=1 inResolver, outside=0); `check:backend-rot` 0/4025; тесты: tenantIteratorScale6G 4/4 (с таймаутом 180с; на контеншнном хосте 10с-магия падает по времени, не по коду), syncAndTaskQueueResilience 7/7 (по ходу починен тест-рот: голый `db.update` в сетапе → `withTenantWriteCtx`). Doors ✅ (2026-12-16, L1): в `check-single-doors.mjs` добавлен настоящий `--strict` (allowlist отключается) + печать `DOORS DEBT=N OPEN` в обычном режиме; strict-прогон доказал, что backlog api=157 и clones=1 полностью протухли (реальных нарушений 0), сирот реальных 15 из 20 — allowlist очищен до честных 15 (api/clones обнулены, 5 stale-orphan записей удалены). Продолжение того же дня (L1): все 15 «реальных сирот» оказались ЛОЖНЫМИ — резолвер гейта не умел NodeNext-спецификаторы `.js`→`.tsx` (и алиас `@/`), а все 15 модалок смонтированы прямыми импортами. Резолвер починен (+тест на .js-спецификатор): strict теперь Exit 0 (clones=0 orphans=0 api=0), orphan-allowlist обнулён за полной ненадобностью, DEBT=0, `check:ready` зовёт doors строго `--strict`; doors-тесты 15/15. Сносить «сирот» было бы катастрофой — граф/поиск по дереву показал входящие импорты у каждой; `check:ui-purity` Exit 0 при долге 433 (скрипт долг печатает — волны W07–W12); `check:model-licenses` scanned=0 вакуумно (models/ пуст — честно пусто). (Файл `sanitary-baseline.json` в worktree грязный от ready-мутации S3-аудита — не закоммичен этим пунктом, нужен отдельный разбор владельца.)

### ROT-027: AI/152 периметр — дефолты и утечки в логи (S3-08..11, P1/P2)
- **Статус:** 🔄 PARTIAL (2026-12-16, L1): фразы «ИИ-диагностика» убраны из кода (`diagnocatRoutes.ts:117,121` → «анализ снимков», `demoFinanceAndWarehouseBuilder.ts:210` → «Анализ КЛКТ»), корни гейта `check:med-device-redlines` расширены (+`routes/analytics`, +`demoModeModules`), гейт PASS 720 файлов Exit 0. Переименование поля ✅ DONE (2026-12-16, L1): канон — `visualRegionNote` (shared Zod `clinicalToothRowSchema` с preprocess-нормализацией legacy-ключа для исторических payloads, `formulaTypes`, экстракторы с приоритетом канона, продюсеры web clinicalAiPersonalize/useDocumentClinicalAreaValues, рендер печатного дока + заголовок «Находка»); legacy-чтение оставлено ТОЛЬКО на границах исторического JSON (vision/visiograph parsers, imagingMeasurementsQuery, threeTier stored-JSON schema, teeth-экстракторы, web imaging normalize) — исторические документы/JSON не теряются. Гейт разделён: фразовые правила по всем расширенным корням (1445 файлов PASS), идентификаторное — только presentation-корни. Прогоны: gate 1445 PASS Exit 0, gate test 3/3, shared dentalFormulaRendering 3/3, visionAnalyzer 5/5, documentGenerators 30/30, backend-rot 0/4026. Логи ЭМК ✅ DONE (2026-12-16, L1): `contextExtractor.ts` больше не пишет raw JSON (формула/диагнозы/аллергии) в `logger.warn` — только `rawLength` + safeLogError (3 сайта); тест `redTeamPatientsAndSwallowedAudit` 7/7 PASS. visitDraft ✅ ОПРОВЕРГНУТО повторной проверкой L1 (2026-12-16): transcript НЕ уходит без маскирования — `agentRouterClient.createChatCompletion` проходит через `agentRouterCore.ts:66-76 sanitizeMessagesWithPrivacy` (все строковые сообщения) + `restoreResponseWithPrivacy`; добавлять sanitize в visitDraft нельзя (двойная квота-резервация guard и двойное маскирование с чужим restore). Остаток 🔴 OPEN: дефолт `anonymized_cloud` + preferred STT `gemini_live` (`aiPrivacyFirewall.ts:151,174`) — голосовое аудио (не маскируется) уходит иностранному провайдеру по умолчанию, `rf_only` не дефолт (нужно явное продуктовое решение клиники, правила проекта при этом мандатят Gemini voice везде). Фикс остатка: дефолт клиники без явного выбора — `rf_only`/local STT по решению владельца.

### ROT-029: Capacitor/PWA стейл и призрак VitePWA (S2-10, P1)
- **Статус:** 🔄 PARTIAL (2026-12-16, F1-Revived, L1 верифицировал лично): дубль `services/portal/patientPushService.ts` снесён (2FP: rg 0 импортёров во всех формах + codebase-memory trace inbound portal=0 callers vs pwa=2; канон `services/pwa/` 613L превосходит дубль по каждой оси — scope-фолбэк/endpoint/браузерная отписка/чистка outbox; L1 повторный прогон теста канона `g1g3WhiteLabelPwaAndPush6G` 7/7 PASS + `check:doors --strict` Exit 0); `capacitor.config.ts:33` webDir `dist`→`apps/web/dist` (vite root=apps/web, outDir-дефолт; корневой dist стейл 08.12, живой apps/web/dist 15.12). VitePWA в коде ОТСУТСТВУЕТ (0 точек: vite.config.ts:47-51 без плагина, main.tsx register `/sw.js`, index.html чист) — H-62 для кода истинен, старая формулировка реестра устарела. Остаток: зависимость `vite-plugin-pwa` в `apps/web/package.json:60` (файл занят параллельным слотом; точный патч в `scratch/rot029-f1fix/report.md` §5) + android resync из `apps/web/dist` (ghost sw.js 2988B/workbox/registerSW от 11.11 в gitignored ассетах; сценарий `cap sync` там же §4). Доказательства и счётчики ДО→ПОСЛЕ: `scratch/rot029-f1fix/report.md`.

### ROT-030: *Rub float-арифметика на фронте/документах мимо детекторов (S2-13/S3-12, P1)
- **Статус:** 🔄 PARTIAL (2026-12-16, L1): две флагманские формулы переведены на целые копейки (`FinanceLedger.tsx`: `kopecksMul(rublesToKopecks(unit), quantity) - rublesToKopecks(discount)`, обратно только `kopecksToRubles` для форматтера; `documentFinancialCalculations.ts` plannedServiceLines — аналогично, payload-форма сохранена). Прогоны: `f3PerformanceAndLeaks.test.tsx` 6/6 PASS, `documentGenerators.test.ts` 30/30 PASS (Exit 0 оба). ✅ Закрыто по чистым файлам `[F2-Revived]` (2026-12-16, L1 лично перечитал оба диффа и перегнал набор 83/83 Exit 0; scoped web-tsc в файлах скоупа 0→0): `tierPricing.ts` — шаги цены и тарифы VIP/DMS/Promo/Night в целых копейках (basisPoints, одно округление к шагу), float `*1.2/*0.85/*0.9/*1.3` и `Math.round(price/step)*step` удалены; `documentFinancialCalculations.ts` — суммы `payment.amountRub`, итог счёта по строкам, остаток и сплит рассрочки на `sumKopecks/kopecksSub/kopecksDiv`, выходные `*Rub: number`/payload сохранены (новые тесты на HEAD-коде падали 5× эмпирически: 0.30000000000000004≠0.3, сплит 51≠50.01). Остаток 🔴: `patientCabinetMapper.ts` float мимо детектора (файл M параллельного слота; досье `scratch/mapper-rot030`), серверное округление `portalProfileMedicalRecords` (тоже M), расширение детектора на `*Rub`-арифметику вне `money.ts`/ввода. ✅ Mapper закрыт соло L1 (2026-12-17 по досье F1 `scratch/mapper-rot030/dossier.md` §5, блоки 1-H-9 применены к живому файлу): инвойсы/позиции/планы/этапы/документы считаются в целых копейках с приоритетом *Kopecks, progress по копейкам; серверный продюсер при этом уже pass-through (`serializeBigIntsForFastifyPayload`, округлений R1 и хардкода paid=0 больше нет — закрыто параллельными волнами); тест §6.3 добавлен, мутация доказана L1 (старый код fail, новый 145/145 по кабинетному набору, web-tsc Exit 0). Остаток ROT-030: детектор *Rub-арифметики + *Rub-места из billing/warranty/showcase-отчётов (стейты newTotalRubles/newServicePriceRub, roundKopecksToWholeRubles) отдельной волной. Хранение в БД чисто (0 колонок `*Rub` — S1), гниль на границе/фронте.

---

## 📊 АКТУАЛЬНЫЙ ТРЕКЕР МЕТРИК (СРЕЗ `2026-12-26`, `HEAD = a067383d51`)

> 📦 *Исторический ноябрьский трекер (`20.11–25.11.2026`) перенесён 1:1 в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md).*

| Метрика / Машинный гейт | Факт `2026-12-26` (`HEAD = a067383d51`) | Цель |
|---|---|---|
| `@dental/shared` + `@dental/api` `tsc` | **0 / 0** ✅ (полный `web tsc` запланирован в тихом окне при `CPU < 45%`) | 0 / 0 / 0 |
| `ZERO_UI_CALLER_API_EXPORTS` (`services/*Api.ts`) | **0 / 665** ✅ (`181 → 0`) | 0 |
| `OUTSIDE_SERVICES_ZERO_UI` (все `*Api*.ts` вне `services/`) | **0 / 1 115** ✅ (`1a38b9310d`, закрутка порога в `ef1d23e7`) | 0 |
| `2FP`-удалено дублей/мёртвых/8y роутов за `25–26.12` | **48 роутов** (`6 + 2 + 4 + 15 + 21` в `b29bd3c991..a067383d51`) | 0 мёртвых |
| `test-unsafe-double-cast` | **489** (`868 → 495 → 489`, `a067383d51`) | 0 |
| `check:route-factories` `financialOptionalIdempotency` | **0 / 0** ✅ | 0 |
| `check:test-safety` (все 6 анти-фейк правил) | **0 / 0** ✅ | 0 |
| `check:backend-rot` / `check:migration-drift` / `check:fetch-response` / `check:encoding` | **0 / 0 / 0 / 0** ✅ | 0 |
| `check:copy-slop --all` (после новых правил `ЦСО`/`100% норма`/`mcp_config`) | **`82 err / 145 warn`** (в зачистке `44149dbf` + `da11553f`) | 0 / 0 |
| Живой 4-State Flash-аудит (`1440×900` + `390×844` Light/Dark) | **`296+ PNG`** отсмотрено (`5` комиссий); 4 волны в ремонте + `Batch 1 R4` на перепроверке `631d739c` | `>= 9.5/10` везде + Zero-Seed |
| `check:scripts-budget` | **205 / 205** ✅ (новые сторожи добавляются внутрь существующих файлов `scripts/**`) | <=205 |
| DDL-вершина PG18 (`apps/api/drizzle/`) | **0355** (`auth_recovery_tokens`, `810c88bd81`) | Монотонно (`0356` next) |
