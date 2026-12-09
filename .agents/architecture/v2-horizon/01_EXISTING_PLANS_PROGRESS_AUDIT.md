# 🔎 DENTE CRM — Инструментальный Аудит Реального Прогресса Всех Планов (Live Cut `2026-12-09`)

> **Метаданные живого среза:**
> - **Дата и ветка:** `2026-12-09`, ветка `main`, `HEAD = c4edc6c5bf` (`UX-V3F10AB` Одонтограмма & 3-Tier Планы; `54bfd11991` `UX-DefectLedger`; `6e96eaa505` `V3-3D` `0335`; `b5b80943f0` `MedLegal L2–L6 UI`; `23598ca263` `V3-F7.2` КЛКТ; `9ef65b304a` `UK-1`; `9188f87537` `I2`; `d256f78975` `PrintLocale+KPI`).
> - **Методология (T.A.R.S. `100/80` + Anti-Paper-Done):** Все цифры сняты прямым запуском инспекторов `2026-12-09` (`check:migration-drift`, `check:route-factories`, `check:backend-rot`, `check:ui-purity`, `check:ratchet -- --no-tighten`, `check:encoding`, `check:fetch-response`, `check:dynamic-imports`, live PowerShell census). **Правило честности:** «каркас без встройки» или «файл в репо с живой миной» НЕ получает `✅ DONE`.
> - **Синхронизированные SSOT-документы:**
>   - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — Единый диспетчер и DDL-арбитраж (`0315..0354`)
>   - [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) — Стратегия `PILOT-0 → Horizon v3 ROI → Horizon v4 (2027–2028)`
>   - [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md) — Живой реестр `35` системных мин (`MINE-01..35`)
>   - [`_archive/README_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/README_ARCHIVE.md) — `16` завершённых исторических чертежей (`v1/v2`)

---

## 1. Живая Телеметрия Монорепозитория (`28.11 → 04.12 → 09.12.2026`)

| Метрика / Машинный Гейт | `28.11` | `04.12` | **`09.12` (`HEAD = c4edc6c5bf`)** | Диагноз и цель |
|---|---:|---:|---:|---|
| **PG18 + Drizzle (`check:migration-drift`)** | `196` табл. | `231` табл. / `3 357` кол. | **✅ `315` табл. / `4 942` кол. / `49` enums (`23` SQL, `0` drift)** | 100% bilateral parity (`0000`, `0315..0335` в `HEAD`, `0340` ready на диске). |
| **Объём кодовой базы (`TS/TSX`)** | — | — | **`14 719` файлов** (`web: 9 914`, `api: 3 343`, `shared: 1 462`) | `12 010` prod / `2 712` test files / **`20 741` автотест**. |
| **`check:backend-rot` (`22` AST-правила)** | `33` | `0 / 22` (`3 725`f) | **✅ `0 / 22` (`3 754` файлов)** | Чисто. |
| **`check:route-factories`** | `82/124/780` | `301/347/603` | **🟡 `Query=388 / Mut=456 / Stream=644 / Pub=216 / Wh=34`** (`1 738` роутов, `withTenantCtx=0`, `accessGuard=0`, `selfManaged=0`, `raw=3` WS) | Периметр идеален, но **`644` (37%) в `defineStreamRoute`** нужно сжать до `<= 120` реальных стримов (`MINE-30`). |
| **`check:superuser-bypass`** | `112` | `14` | **✅ `15` (`9` файлов, `inResolver=0`)** | В рамках целевого потолка (`<= 15`). |
| **`quality-ratchet --no-tighten`** | `~8 339` | `8 727` | **🟡 `5 440` TOTAL DEBT** (`any=0`, `double-cast=0`, `as Record=94`, `as T=2752`, `!=443`, `empty-catch=72`, `test-casts=1031`) | Сжато на **`-45%`** с `9 936`! Но сейчас глобальный **FAIL (`+1`)** по `test-early-return-guard: 970 > 969` — чинить немедленно! |
| **`check:ui-purity` (24 строгих правила)** | `215` | `0 / 24` | **✅ `0 / 24`** (`8 256` TSX, `1 259` CSS) | 0 цирка, 0 дев-жаргона, 0 двойных Primary CTA/крестиков. |
| **`check:ui-purity` (UI Kit миграция)** | `6 227` btn / `99` tbl | `1 066` btn / `0` tbl | **🟡 `2 776` контролов** (`btn: 1056`, `tbl: 0`, `input: 665`, `chk: 258`, `sel: 255`, `ta: 194`, `slider/date: 177`, `modal: 110`, `inline_style: 20`, `admin_secret: 41`) | Таблицы `= 0`; `UK-3` уже сносит ещё пласт; добивать `UK-2/4/5` и `admin_secret 41→0` в `PILOT-0`. |
| **`openapi:generate --check`** | — | 🔴 FAIL | **🔴 FAIL (`EXIT 1`, дрейф от 07.12)** | Перегенерировать после коммита `0340` и зашить в CI (`MINE-30`). |
| **Вес `docs/proofs/` и `scripts/`** | — | — | **🔴 `1 761.5 МБ` (`9 219` файлов) / `1 719` скриптов** | Критический балласт репозитория (`MINE-28`) — вынос в S3 + санация до `<= 60` скриптов в `PILOT-0`! |
| **Токсичные `.onnx` (`AGPL-3.0`) на диске** | `2` (134.8 МБ) | `2` (134.8 МБ) | **🔴 `2` файла всё ещё на диске** (хотя `publicAssetsRoutes.ts:192` уже возвращает `403`) | Немедленный `git rm` (`MINE-11`) — блокер Реестра ПО Минцифры! |
| **`useClinicQuery` vs прямые `fetch()`** | `2` файла | `34` файла | **🟡 `24` файла `useClinicQuery` vs сотни прямых `fetch()`** | Перевести 5 главных экранов (`Schedule/Patients/Visit/Finance/Analytics`) в `PILOT-0` (`MINE-18`). |
| **`framer-motion` в `apps/web/src`** | `11` файлов | `11` файлов | **🟡 `10` файлов** (`Omnibar`, `SmartParsePreview`, `leads/*`, `02-motion.css`) | Снести полностью до `0` в `PILOT-0`. |

---

## 2. Сводная Матрица Статуса Всех Контуров (`v1 / v2-Horizon / Horizon v3`) на `2026-12-09`

### 2.1. Закрытые и Сданные в `HEAD` Контуры (Архивированы в `_archive/`)
| Контур | Волны / DDL | Честный статус (`09.12`) | Ключевые коммиты / доказательства | Реальный остаток (вынесен в `PILOT-0`) |
|---|---|---|---|---|
| **Core Backend & Scale** | `B1–B8`, `V2.9-A..E`, `SEC-6` (`0000`, `0315..0316`, `0324`) | **✅ CORE DONE** | `6b1ce82745`, `038b5c58a1`, `86e2a1afa9`, `8ff4d42365` | `defineStreamRoute` (`644→<=120`), `OpenAPI CI`, `STRICT_DB_TRAP=1` в тестах |
| **Backend Horizon v3 Core** | `V3-B1..B6` (`0317..0323`: HQ, ЗТЛ, UDI/ЗоЗПП, Агрегаторы/ДМС/СНГ, Fleet/OpenAPI/DR, Warehouse/Fraud) | **✅ 100% DONE** | `cecc8c26af`, `3e21df418f`, `0e58e98349`, `575e76bfa9`, `2e101f6385` | — |
| **Onboarding & Settings** | `S1–S6` (`0310`) | **✅ 99% DONE** | `f824d1eb86`, `1df3f00c5e`, `7cb65df4bb` | `SettingsSourcesTab.tsx:17` (`localStorage` → PG18) |
| **Omni-Migrator 2.0** | `M1–M7` (`0311`, `0332`, `100K` bench, Tag `1215`, Trojan Audit) | **✅ 100% DONE** | `03a86da32f`, `a6fb6084cb`, `953b9cc5a2`, `54b1b0742b` | `apps/api/src/routes/smartImports*` и `components/imports/` уже удалены! |
| **Frontend Core & Visual** | `F1–F6`, `F9–F13`, `V3-F7..F10`, `UX-DefectLedger` | **✅ CORE DONE** | `23598ca263`, `b5191c17fb`, `f20bea7791`, `54bfd11991`, `c4edc6c5bf` | `F1-D` остаток `fetch()`, `F7/F8` (`docs/proofs`, `scripts/`), `framer-motion` (10f), `VisitTabNav`/`PatientCardModalHeader` (`MINE-33`) |
| **Hardware & Zero-IT** | `H1–H6` (`0329`, Backend + Electron + UI `32 PNG`) | **✅ CODE DONE** | `097177414e`, `f8a1ff4061` | EV Code Signing `.exe`, `MemoryTier` (`MINE-15`), физический HIL АТОЛ/4 ГБ |
| **RF MedLegal Shield** | `L1–L6` (`0330..0331`, Backend + UI `40 PNG`) | **✅ 100% DONE** | `348646da3c`, `b5b80943f0` | — |
| **AI Revenue Autopilot** | `R1–R6` (`0325..0326`, Backend + Cockpit UI) | **✅ 98% DONE** | `eba5c6b80c`, `Horizon-R2R3/R4R5/UX-R6` | Mini App при боевом деплое `G1` |
| **AI Configurator & MCP** | `C1–C4` (`0328`, Backend + UI `37 PNG`) | **✅ 100% DONE** | `d1453b028e` | — |
| **3D Digital Dentistry** | `V3-3D-1..4` (`0335`, DICOM+STL ICP, All-on-4/6, Endo/Sinus, Guides, Darkroom Dock) | **✅ 100% DONE** | `6e96eaa505` | — |
| **Fiscal & Hybrid Core** | `V3-F1/F2` (`0333..0334`: НДС 5/7/22%, PaymentFiscalSaga, Branch Leases, Zero-Brick) | **✅ BACKEND DONE / 🔒 UI READY** | `6fd2ed11c5` (Backend), `35478333` (`UK-3` UI ready на диске) | `embeddedServerSupervisor.cjs:539` (`1536 МБ` хардкод → `MINE-15`), `HYB-02` UI |
| **GTM, Website & White-Label** | `G1–G4` (`0332`, `apps/website`, `/demo`, PWA/APK, Control Plane Billing) | **✅ CODE DONE** | `953b9cc5a2`, `54b1b0742b` | Боевой деплой Selectel/YC, ФИПС, РКН, Реестр ПО Минцифры, RuStore (`PILOT-0`) |

### 2.2. Активные / Частичные / Открытые Контуры (`HEAD` → Очередь Исполнения)
| Контур / Чертёж | DDL | Честный статус (`09.12`) | Что уже сделано | Что реально открыто |
|---|---|---|---|---|
| **Aesthetic, Ortho, Perio & Gnatho (`V3-A1..A4`)** | `0340` | **🟢 READY ON DISK (`21a0b982`)** | Полный стек + `38 PNG` + `2× flash ACCEPT` + все тесты PASS | Коммит L1 + `openapi:generate` |
| **UI Toolkit 2.0 (`UK-1..UK-5`)** | — | **🟡 PARTIAL (`UK-1 ✅`, `UK-3` ready `35478333`)** | `UK-1` (`9ef65b304a`), `UK-3` (`cashbox/finance/leads/lab/sanpin` готов на диске) | `UK-2` (`schedule/patients/visit/emr`), `UK-4` (`documents/radiology/imaging`), `UK-5` (`2 776 → 0`) |
| **Clinical AI Brain & Vision (`V1–V6`)** | `0327` | **🟡 CORE DONE + LIVE TAIL** | `V1`, `V2–V5` каркас, `V6` (`2100582976`), `ModelManifestV2` sync (`d7fb4e24a3`) | Живой деплой `relay.dentecrm.ru` Sealed AI Gateway + CDN, нативный `sherpa-onnx`/`whisper-cli`, UI `photo_triage_vision`, снос `diagnosisOrFinding` (`MINE-10`), `neuralCommentaryCascade` РФ-фолбэк (`MINE-13`), `git rm *.onnx` (`MINE-11`) |
| **Hybrid Offline / LAN / Cloud (`HYB-01..06`)** | `0344` | **⏳ OPEN** | Фундамент `0312` + `0334` в `HEAD` | Pre-Login Шаг 0, `https://dente.local:4443`, 6-зн. LAN PIN, `Warm LAN Standby`, `0344` retention/`lz4`/Cold Media |
| **Clinic Operations & Revenue Moat (`O1–O6`)** | `0336..0339` | **⏳ OPEN** | Спецификация готова | `O1` Live Chairside & Delay Ripple, `O2` `₽/кресло-час` & 60д Cashflow, `O3–O6` Yield/Retention/Smile Passport/Local Ark |
| **`DENTE Lab OS` & Franchise (`V3-LAB`, `V3-FRANCHISE`)** | `0341..0342` | **⏳ OPEN** | Базовые `0317`/`0318` в `HEAD` | Вирусная `Lab OS` (нестинг, ЗП, Box QR, УПД 5.03), Multi-INN Франшизы |
| **Ambient Clinic Music (`MA-1..3`)** | `0346` | **🟡 `MA-1/2` CORE (`81e19b000a`) / ⏳ `MA-3`** | `HTTP 206` стрим и аудио-ядро в `HEAD` | `DDL 0346`, зональный UI, дакинг и `Mic-Lock` при диктовке |
| **Global i18n & Multi-Jurisdiction (`I1–I5`)** | `0345` | **🟡 `I1–I2 ✅` (`609ba73e34`, `9188f87537`, `d256f78975`) / ⏳ `I3–I5`** | `CURRENCY_SPECS`, нотации `FDI/Universal/Palmer`, 6 локалей + RTL, A4 print locales | `DDL 0345 INTL-01`, СНГ (Казахстан/Узбекистан/Беларусь), MENA (`ZATCA`), EU (`FHIR R4/GDPR`) |
| **Platform Scale `5000`, Academy & SRE (`P1–P5`)** | `0343` + `control_plane` | **⏳ OPEN** | Спецификация готова | Cell-шарды, `PgBouncer`/Valkey/WFQ, `DENTE Academy`, Self-Heal/Chaos, Embedded Fintech |
| **Horizon v4 (`V4-1..V4-8`)** | `0347..0354` | **🆕 STRATEGIC ROADMAP** | Зафиксировано в [`04_HORIZON_V4...md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) | Стартует строго ПОСЛЕ `PILOT-0` и 5 живых клиник! |

---

## 3. Активные Uncommitted Волны в Worktree на `2026-12-09` (Для Single-Writer L1)

| Слот / Волна | Статус на диске | Готовность к коммиту |
|---|---|---|
| **`35478333` (`Horizon-UK3-V3F1F2UiWiring`)** | 100% проверено (`377/377` тестов, `BlindCritic ACCEPT` по всем PNG) | **🟢 READY TO COMMIT NOW** |
| **`21a0b982` (`Horizon-V3A1A4`, `DDL 0340`)** | 100% проверено (`38 PNG`, `2× flash ACCEPT`, `api/shared/scoped web tsc = 0`, все тесты PASS) | **🟢 READY TO COMMIT NOW** (+ `openapi:generate` сразу после!) |
| **`bde4432d` (`Horizon-UxLocaleMemoryAndKpiDrilldown`)** | Phase 1 DONE; Phase 2 (`schedule/**`) возрождён | **🔄 IN PROGRESS** |
| **`0a6f7d58` (`Horizon-FoundationTopBarPickerAndRotFixes`)** | Код на диске; возрождён для 4-State PNG и критиков | **🔄 IN PROGRESS** |
