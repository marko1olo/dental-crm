# 📦 Архив Завершённых Архитектурных Планов (`v1 / v2-Horizon / v3-Core`)

> **Дата архивации:** `2026-12-09` (`HEAD = c4edc6c5bf`, ветка `main`)
> **Зачем этот архив:** Все перечисленные ниже документы реализованы в `HEAD` (90–100% объёма). Чтобы не сжигать 2.3+ МБ контекстного окна и не вводить агентов в заблуждение устаревшими таблицами от ноября — начала декабря, они перенесены сюда без потери git-истории (`git mv`).
> **Правило Закона №0:** Архивные файлы в рутинной работе **НЕ читать** — обращаться к ним только для исторической справки по деталям уже внедрённых контрактов. Все реальные незакрытые хвосты из этих документов перенесены в живой диспетчер [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md), аудит [`01_EXISTING_PLANS_PROGRESS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/01_EXISTING_PLANS_PROGRESS_AUDIT.md), реестр мин [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md) и стратегию [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md).

## 1. Архив корневых планов v1 (`.agents/architecture/_archive/`)

| Файл | Что содержал | Статус закрытия | Куда перенесены остатки |
|---|---|---|---|
| `GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md` (258 КБ) | Волны 0–7 перестройки Карбона | `✅ 100% DONE` (`20.11–01.12`) | `SYSTEMIC_ROT_RATCHET.md` |
| `GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN_ARCHIVE.md` | Логи ранних волн | `✅ ARCHIVED` | — |
| `GLOBAL_ARCHITECTURAL_PROBLEMS.md` | Исходный ноябрьский реестр гнили | `✅ SUPERSEDED` | `GLOBAL_ARCHITECTURAL_MINES` (`MINE-01..35`) |

## 2. Архив завершённых планов v2/v3 (`.agents/architecture/v2-horizon/_archive/`)

| Файл | Контур / Волны | Статус в `HEAD` (`2026-12-09`) | Где живут оставшиеся хвосты |
|---|---|---|---|
| `02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md` (202 КБ) | Аудит `03.12` + `V3-B1..B6` (`DDL 0317..0323`) | `✅ DONE` (`cecc8c26af..2e101f6385`) | `01_EXISTING_PLANS_PROGRESS_AUDIT.md` |
| `03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md` (223 КБ) | Аудит `03.12` + `V3-F3..F10` (КЛКТ, HQ/ЗТЛ UI, Atmosphere, Portal, Одонтограмма/Планы) | `✅ DONE` (`23598ca263`, `b5191c17fb`, `f20bea7791`, `c4edc6c5bf`) | `01_EXISTING_PLANS_PROGRESS_AUDIT.md`, `04_HORIZON_V4` |
| `BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md` (167 КБ) | `B1–B8`, `SEC-6` (`DDL 0309..0316, 0324`) | `✅ CORE DONE` (`backend-rot=0`, `drift=0`) | `defineStreamRoute` (`644`), `OpenAPI CI`, `DENTE_STRICT_TENANT_DB_TRAP` в тестах → `04_HORIZON_V4` (`PILOT-0`) |
| `FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md` (305 КБ) | `F1–F13` (Query, CSS DAG, UI Kit, Charts, Craft, Print, Darkroom, RBAC) | `✅ CORE DONE` | `F1-D` остаточные `fetch()`, `framer-motion` (`10`f), `F7/F8` (`1.76 ГБ` proofs / `1719` scripts) → `04_HORIZON_V4` (`PILOT-0`) |
| `ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md` (206 КБ) | `S1–S6` (`DDL 0310`, LaunchWizard, SettingsShell, IT-Admin) | `✅ 100% DONE` | `SettingsSourcesTab.tsx:17` (`localStorage` → PG18) → `MINE-18` / `PILOT-0` |
| `UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md` (282 КБ) | `M1–M7` (`DDL 0311, 0332`, Omni-Migrator 2.0, 100K bench, Tag 1215, Trojan Audit) | `✅ 100% DONE` (`03a86da32f`, `a6fb6084cb`, `953b9cc5a2`, `54b1b0742b`) | — |
| `AI_CONFIGURATOR_SKILLS_RULES_AND_MCP_BLUEPRINT.md` (90 КБ) | `C1–C4` (`DDL 0328`, Backend + UI + IT-Admin MCP Hub) | `✅ 100% DONE` (`d1453b028e`) | — |
| `RF_MEDLEGAL_SHIELD_AND_PATIENT_PROTECTION_BLUEPRINT.md` (233 КБ) | `L1–L6` (`DDL 0330..0331`, Backend + UI Shield Studio) | `✅ 100% DONE` (`348646da3c`, `b5b80943f0`) | — |
| `AI_REVENUE_RETENTION_AND_OMNICHANNEL_AUTOPILOT_BLUEPRINT.md` (261 КБ) | `R1–R6` (`DDL 0325..0326`, Revenue Autopilot, Call AI, Loyalty 2.0, Cockpit UI) | `✅ 98% DONE` | Mini App владельца/пациента → при боевом деплое `G1/G3` (`PILOT-0`) |
| `DIGITAL_DENTISTRY_3D_CBCT_IMPLANT_CRITIC_AND_STL_BLUEPRINT.md` (140 КБ) | `V3-3D-1..4` (`DDL 0335`, DICOM+STL ICP, All-on-4/6, Endo/Sinus, Guides) | `✅ 100% DONE` (`6e96eaa505`) | — |
| `DENTAL_HARDWARE_IMAGING_BRIDGES_AND_ZERO_IT_DEPLOYMENT_BLUEPRINT.md` (201 КБ) | `H1–H6` (`DDL 0329`, ККТ, DICOM AE, Dual QR Фотомост, Автоклав, UI) | `✅ CODE DONE` (`097177414e`, `f8a1ff4061`) | EV Code Signing `.exe`, физический HIL тест АТОЛ/Сбер/4 ГБ ноутбук → `04_HORIZON_V4` (`PILOT-0`) |
| `FINANCE_FISCAL_HYBRID_SYNC_AND_UPGRADE_SAFETY_BLUEPRINT.md` (116 КБ) | `V3-F1/F2` (`DDL 0333..0334`, НДС 5/7/22%, PaymentFiscalSaga, Branch Leases, Zero-Brick) | `✅ BACKEND+ELECTRON DONE` (`6fd2ed11c5`, UI `UK3` на диске) | `embeddedServerSupervisor.cjs:539` (`MemoryTier` на 4 ГБ) → `MINE-15` / `PILOT-0`; `HYB-02` UI → `HYBRID_OFFLINE...md` |
| `GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md` (130 КБ) | `G1–G4` (`DDL 0332`, `apps/website`, `/demo`, PWA/APK, Control Plane Billing) | `✅ CODE DONE` (`953b9cc5a2`, `54b1b0742b`) | Боевой деплой Selectel/YC, ФИПС ТЗ, РКН, Реестр ПО Минцифры, RuStore → `04_HORIZON_V4` (`PILOT-0`) |
| `*_ARCHIVE.md` (3 файла) | Старые выжимки из `BACKEND`/`FRONTEND`/`MIGRATION` | `✅ ARCHIVED` | — |

## 3. Архив оперативных конвейеров и закрытых срезов (`09.12–15.12.2026`, перенесено 1:1 из `00_MASTER_EXECUTION_ORDER.md` `2026-12-23`)

- **Закрытые слоты `2026-12-15`:** `Neon-OmniOffline-W21` (`bb4a54e09a`, DDL `0345`), `Neon-DeepMines` (`da193a2d02`, `MINE-37/38/42`), `Neon-ElectronLanMobile` (`aab11ed8ac`, `:4443`, `Warm Standby`), `H-64`/`MINE-46` (`85d22be040`), `H-4` (`28a065266d`), `H-63`/`MINE-45` (`b588315fba`).
- **Закрытые слоты `2026-12-09` (`b173ca5dc1`, `4df04f2869`, `fa9d015d0d`, `d106d7b345`, `d73d3d4910`, `2a9fada7bb`):** `Horizon-FoundationTopBarPickerAndRotFixes` (`0a6f7d58`), `Horizon-UxLocaleMemoryAndKpiDrilldown` (`bde4432d`), `Neon-Pilot0-MinesDetoxMemoryGovernorAndRatchet` (`MINE-10/11/13/15/18`), `Neon-HYB-PreLoginTopologyLanTlsAndWarmStandby` (`HYB-01..04`), `Neon-ChromeOverhaul-VisitPatientHeaderAndSecretPurge` (`MINE-33`), `Neon-RouteFactoriesStreamAuditAndStrictDbTrap` (`MINE-30`).
