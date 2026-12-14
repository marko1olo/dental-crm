# 🔎 DENTE CRM — Инструментальный Аудит Реального Прогресса Всех Планов (Live Cut `2026-12-14`)

> **Метаданные живого среза:**
> - **Дата и ветка:** `2026-12-14`, ветка `main`, `HEAD = b8efdf752d` (вершина DDL в `main` = **`0343`**; `0344` в dirty worktree под `🔒 W18`; свободный слот = **`0345`**; на диске `check:backend-rot=0`, `check:doors=PASS`, `audit:dice=200/200`).
> - **Методология (T.A.R.S. `100/80` + Anti-Paper-Done):** Все цифры сняты прямым запуском инспекторов `2026-12-14` (`check:migration-drift`, `check:route-factories`, `check:route-callers`, `check:backend-rot`, `check:ui-purity`, `check:ratchet -- --no-tighten`, `check:doors`, `audit:dice`, `openapi:generate -- --check`). **Правило честности:** «каркас без встройки», RAM-стаб или «файл в репо с живой миной» НЕ получает `✅ DONE` (переводится в `🔴 P1 OPEN` / `🟡 PARTIAL`).
> - **Синхронизированные SSOT-документы:**
>   - [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) — Генеральный 65-волновой Мастер-План + UI/UX Библия + Техконтракты (`08A..08M`)
>   - [`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) — Полная обойма боевых карточек для Hydrogen (`H-1..H-46`)
>   - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — Единый диспетчер и монотонный DDL-арбитраж (`0341..0371`)
>   - [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) — Стратегия `PILOT-0 → Horizon v3 ROI → Horizon v4 (2027–2028)`
>   - [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md) — Живой реестр системных мин (`MINE-01..43`)
>   - [`_archive/README_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/README_ARCHIVE.md) — `16` завершённых исторических чертежей (`v1/v2`)

---

## 1. Живая Телеметрия Монорепозитория (`28.11 → 09.12 → 14.12.2026`)

| Метрика / Машинный Гейт | `28.11` | `09.12` | **`14.12` (Живой замер worktree)** | Диагноз и цель |
|---|---:|---:|---:|---|
| **PG18 + Drizzle (`check:migration-drift`)** | `196` табл. | `315` / `4 942` кол. | **✅ `321` Drizzle (`5 055` кол.) / `322` PG (`18` парт.) / `49` enums (`27` SQL, `0` drift)** | `0340..0343` в `main`; `0344` в worktree (`🔒 W18`); осталось **`243` `mode:"number"`** и **`237` `onDelete:"cascade"`** в `db/schema/**`. |
| **Объём кодовой базы (`TS/TSX`)** | — | `14 719` файлов | **`14 932` файлов** (`12 170` prod / `2 762` test / **`20 961` тест**) | `39+` API-файлов `>700L` (пик `aggregatorSlotCoordinator.ts` `1 347L`), `11` Electron `>400L`. |
| **`check:backend-rot` (`24` AST-правила)** | `33` | `0 / 22` | **✅ `0 / 24` (`3 867` файлов)** | Чисто (но вне `24` правил вскрыты `MINE-37..43`: мёртвые очереди, обход firewall в `speech`, RAM Control Plane). |
| **`check:route-factories`** | `82/124/780` | `522/675/295` | **🟡 `Query=537 / Mut=681 / Stream=326 / Pub=219 / Wh=40`** (`1 162`f, `1 803` вызова; `raw=3`, `withTenantCtx=0`, `selfManaged=0`) | Откат с `295 → 326` Stream (`speechLive.ts:627` + `websocket.ts:633,638` raw); `mdlp.ts:627` `POST` в `READ ONLY`; `aestheticOrthoPerioRoutes.ts:386-478` manual TX в `Public`. |
| **`check:route-callers` & `check:doors`** | — | — | **🔴 `route-callers = FAIL` (`679` dead + `53` ext) / ✅ `check:doors = PASS`** | Живой UI не дёргает `679` внутренних роутов (требует сверки в `W25/W30`). |
| **`quality-ratchet --no-tighten`** | `~8 339` | `5 384` | **🔴 FAIL `5 172` TOTAL DEBT** (`x! 440>438`, `silent-catch 81>77`, `test-double-cast 1022>1020` в dirty `apps/web`) | Регресс в dirty `apps/web` (`gs1Scanner:43`, `escPosReceiptBuilder:361`, `idbBatchOperations:45`, `staffActionAuditService:58`, `clientLogger:75`). `audit:dice = 200/200`. |
| **`check:ui-purity`** | `215` | `0 / 24` | **✅ `0 / 26` safety / `1 216` UI Kit backlog** (`btn=294`, `inp=353`, `chk=164`, `sel=116`, `txt=144`, `other=87`, `modal=57`, `admin_secret=1`) | В прогрессе (`H-7`, `H-10`, `H-11`, `W07R`). |
| **`openapi:generate --check`** | — | 🔴 FAIL | **🔴 FAIL (`EXIT 1`)** | Дрифт спецификации в worktree; нужна пересборка и CI lock. |
| **Вес `docs/proofs/` и `scripts/`** | — | `1 761.5 МБ` / `1 713` | **🔴 `1 794.5 МБ` (`9 457` файлов) / `1 954` скрипта** | Разрослось! Карточки `H-2` (`W02`) и `H-3` (`W03`) критичны. |
| **Токсичные `.onnx` (`AGPL-3.0`) на диске** | `2` (134.8 МБ) | `0` | **✅ `0` (`check:model-licenses = EXIT 0`)** | Удержано чисто. |
| **`useClinicQuery` vs прямые `fetch()`** | `2` файла | `24` файла | **🟡 В миграции (`H-10`/`H-11`)** | Зависит от закрытия волн `W10–W13`. |
| **`framer-motion` в `apps/web/src`** | `11` файлов | `10` файлов | **🟡 Остаток в `apps/web`** | Добить в `W25`. |

---

## 2. Сводная Матрица Статуса Всех Контуров (`v1 / v2-Horizon / Horizon v3`) на `2026-12-09`

### 2.1. Закрытые и Сданные в `HEAD` Контуры (Инспекция `14.12` с демайнингом «бумажных DONE»)
| Контур | Волны / DDL | Честный статус (`14.12`) | Ключевые коммиты / доказательства | Реальный остаток / вскрытые наёбы |
|---|---|---|---|---|
| **Core Backend & Scale** | `B1–B8`, `V2.9-A..E`, `SEC-6` (`0000`, `0315..0316`, `0324`) | **🟡 PARTIAL (регресс очереди/стримов)** | `6b1ce82745`, `038b5c58a1`, `86e2a1afa9`, `8ff4d42365` | `Stream=326` (выросло); `TaskQueueService` не опрашивает `warehouse`/`analytics`/`booking_hub` (`MINE-37`); `daemonScheduler.ts:462` теряет тики при busy pool; `OpenAPI` & `route-callers` FAIL |
| **Backend Horizon v3 Core** | `V3-B1..B6` (`0317..0323`) | **🟡 PARTIAL** | `cecc8c26af`, `3e21df418f`, `0e58e98349`, `575e76bfa9`, `2e101f6385` | `mdlp.ts:627` (`POST` в `READ ONLY`), `warehouse_manual_reconciliation` без хендлера, `1 347L` `aggregatorSlotCoordinator` |
| **Onboarding & Settings** | `S1–S6` (`0310`) | **🟡 PARTIAL** | `f824d1eb86`, `1df3f00c5e`, `7cb65df4bb` | `SettingsSourcesTab.tsx:17` и хвосты UI в работе `Hydrogen-H7-W08` |
| **Omni-Migrator 2.0** | `M1–M7` (`0311`, `0332`, `W54`) | **✅ 100% DONE** | `03a86da32f`, `a6fb6084cb`, `953b9cc5a2`, `f1a72eb497` | `smartImports*` и `components/imports/` удалены; Migration Torture Engine сдан |
| **Frontend Core & Visual** | `F1–F6`, `F9–F13`, `V3-F7..F10`, `UX-DefectLedger` | **🟡 PARTIAL** | `23598ca263`, `b5191c17fb`, `f20bea7791`, `54bfd11991`, `c4edc6c5bf` | `W07R/H-7/H-10/H-11` в работе; `docs/proofs 1.79 ГБ`, `scripts 1954f`, `framer-motion` (10f) |
| **Hardware & Zero-IT** | `H1–H6` (`0329`, Backend + Electron + UI) | **✅ CODE DONE** | `097177414e`, `f8a1ff4061`, `2835045fb4` | `supportBundleBuilder.cjs` и `selfHealingEngine.cjs` встроены; ждёт EV Code Signing `.exe` и физический HIL АТОЛ |
| **RF MedLegal Shield** | `L1–L6` (`0330..0331`, Backend + UI) | **✅ VERIFIED IN HEAD** | `348646da3c`, `b5b80943f0`, `a433cb1b36` | `cryptoProSigner.ts` честный DER CMS, `MdlpDisposalService` без стабов (`mdlp.ts:627` перевести в `Mutation`) |
| **AI Revenue Autopilot** | `R1–R6` (`0325..0326`, Backend + Cockpit UI) | **✅ VERIFIED** | `eba5c6b80c`, `Horizon-R2R3/R4R5/UX-R6` | Mini App при боевом деплое `G1` |
| **AI Configurator & MCP** | `C1–C4` (`0328`) | **🔴 PAPER DONE → PARTIAL** | `d1453b028e` | **`offloadResearchTask` (`offloadAndMarginShield.ts:55-108`) — фейковый extractive stub** (`mode: "offline_extractive_summary"`, `promptTokens: 0`, 0 вызовов LLM!); `aiQuotaService:229` течёт бронями |
| **3D Digital Dentistry** | `V3-3D-1..4` (`0335`) | **✅ VERIFIED IN HEAD** | `6e96eaa505`, `2835045fb4` | КЛКТ Darkroom 4 ГБ сдан (`W26`), дожиг 3D-одонтограммы в `W57C` |
| **Fiscal & Hybrid Core** | `V3-F1/F2` (`0333..0334`) | **🔒 W18 IN WORK** | `6fd2ed11c5`, `d106d7b345` | `DDL 0344` в dirty worktree у `W18` (стоп-зона) |
| **GTM, Website & Control Plane** | `G1–G4` (`0332`, `08L`) | **🔴 PAPER DONE → P1 OPEN** | `953b9cc5a2`, `54b1b0742b` | **`apps/control-plane/` НЕ СУЩЕСТВУЕТ**; `apps/cloud-relay/src/saasBilling/saasBillingService.ts` живёт **в RAM** (`BoundedTtlMap` + `payouts[]`), `controlPlaneSchema.ts` с `ON DELETE CASCADE` (`L48/59/70`), `NODE_ENV==="test"`, rate-limit по socket IP (`server.ts:776`) |

### 2.2. Активные / Частичные / Открытые Контуры (`HEAD` → Очередь Исполнения)
| Контур / Чертёж | DDL | Честный статус (`14.12`) | Что уже сделано | Что реально открыто |
|---|---|---|---|---|
| **Aesthetic, Ortho, Perio & Gnatho (`V3-A1..A4`)** | `0340` | **✅ VERIFIED IN HEAD (`d1d34f61fc`)** | Схема `0340` и код в `main` | Точечные фиксы: N+1 `listOrthoRemoteInbox` (`orthoCockpitAndMonitoringService.ts:277`), `aestheticOrthoPerioRoutes.ts:386-478` `withTenant*Ctx` в `Public` |
| **UI Toolkit 2.0 (`UK-1..UK-5`)** | — | **🟡 PARTIAL (`W07/W09/W10 ✅`)** | `W07`, `W09`, `W10` закрыты | `W07R` (`3c58acf5`), `H-7/W08`, `H-10/W11`, `H-11/W12A` в работе (`1 216` raw контролов backlog) |
| **Clinical AI Brain & Vision (`V1–V6`)** | `0327` | **🟡 PARTIAL (дыра 152-ФЗ в Speech!)** | `neuralCommentaryCascade` РФ-фолбэк, `ModelManifestV2`, `photo_triage` | **`speechLive.ts` и `speech.ts` не вызывают `aiPrivacyFirewall` / `aiQuotaService` (`MINE-38`)**; `aiPrivacyFirewall.ts:212,260` пускает `openai` через `relay.dentecrm.ru` в `rf_only` и `.limit(1)` без `scopeType`; `modelManager.ts:473` зовёт CLI `tar` |
| **Hybrid Offline / LAN / Cloud (`HYB-01..06` + `W21`)** | `0345` | **🟡 PARTIAL (`HYB-01..04 ✅`, `W21` код без DDL)** | `HYB-01..04` (`d106d7b345`), `SyncGateway`, `OfflineMergeReconcilerService` | **Нет PG-адаптера для `OfflineMergeReconcilerService` (`0` вызовов)**; `syncEntityHandlers.ts:204-230` физически удаляет `treatmentItems`/`toothStates` (`MINE-39`); `outboxUpcasterRegistry` покрывает 6 из 12 типов; `DDL 0345` не написан |
| **Clinic Operations & Revenue Moat (`O1–O6`)** | `0357–0360` | **⏳ OPEN** | Спецификация готова | `O1` Live Chairside & Delay Ripple, `O2` `₽/кресло-час` & 60д Cashflow, `O3–O6` Yield/Retention/Smile Passport/Local Ark |
| **`DENTE Lab OS` & Franchise (`V3-LAB`, `V3-FRANCHISE`)** | `0358–0359` | **⏳ OPEN** | Базовые `0317`/`0318` в `HEAD` | Вирусная `Lab OS` (нестинг, ЗП, Box QR, УПД 5.03), Multi-INN Франшизы |
| **Ambient Clinic Music (`MA-1..3`)** | `0346` | **🟡 `MA-1/2` CORE / ⏳ `MA-3`** | `HTTP 206` стрим и аудио-ядро в `HEAD` | `DDL 0346` (в слоте `W33–W37`), зональный UI, дакинг и `Mic-Lock` при диктовке |
| **Global i18n & Multi-Jurisdiction (`I1–I5`)** | `0343` (в `main`) | **✅ `I1–I2 + INTL-01 (DDL 0343)` / ⏳ `I3–I5`** | `CURRENCY_SPECS`, `FDI/Universal/Palmer`, 6 локалей + RTL, `DDL 0343` (`W17`) | СНГ-адаптеры (`KZ` WebKassa в `0346`, `UZ`, `BY`), MENA (`ZATCA`), EU (`FHIR R4/GDPR`) |
| **Platform Scale `5000`, Academy & SRE (`P1–P5`)** | `0357–0360` + `control_plane` | **🔴 P1 OPEN (`apps/control-plane/` отсутствует)** | Спецификация в `08L` и RAM-черновик в `apps/cloud-relay/src/saasBilling` | Реальная PG18 БД `dente_control_plane`, B2B СБП/ЭДО, перенос биллинга/лицензий из RAM (`MINE-40`) |
| **Horizon v4 (`V4-1..V4-8`)** | `0347–0354` | **🆕 STRATEGIC ROADMAP** | Зафиксировано в [`04_HORIZON_V4...md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) | Стартует строго ПОСЛЕ `PILOT-0` и 5 живых клиник! |

---

## 3. Активный 6-Слотовый Пул на `2026-12-14` (Single-Writer L1)

| Слот / Волна | Статус | Область работы (Disjoint Scope) |
|---|---|---|
| **`3c58acf5` (`Neon-W07R`)** | **🔄 RUNNING** | `components/schedule/**`, `styles/scheduleStyles/**` — дожиг 4 замечаний L1-критика |
| **`ff22f379` (`Hydrogen-W57C / H-30`)** | **🔄 RUNNING** | `hybrid3d/**`, `ArchGingivalMarginOverlay.tsx` — пересъёмка 4-State + критик |
| **`f73732ef` (`Hydrogen-H7-W08`)** | **🔄 RUNNING** | `components/settings/**`, `services/settingsApi.ts` — X-Ray 18 PNG; разблокирует `H-33 P2` |
| **`6353420a` (`Hydrogen-H10-W11`)** | **🔄 RUNNING** | `components/{imaging,diagnostics,photography}/**` — UI Kit 2.0 до `0` |
| **`Neon-W18` (`0344`)** | **🔄 RUNNING** | `DDL 0344`, `services/finance/{paymentFiscalSaga,…}` — `db:migrate` ×2 + drift `0` |
| **`Hydrogen-H11-W12A`** | **🔄 RUNNING** | `components/{emr,visit,treatment-plans,…}/**` — UI Kit + прямые `fetch` → API-клиенты |
