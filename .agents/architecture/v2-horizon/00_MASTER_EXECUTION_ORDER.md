# 🧭 DENTE CRM — Единый Мастер-Диспетчер Исполнения (`Master Sequencer v3 → v4`, Live `2026-12-09`)

> **Актуальный срез:** `2026-12-09` (`HEAD = c4edc6c5bf`, ветка `main`)
> **Назначение:** Единая точка правды по порядку исполнения волн, владельцам SSOT-контрактов и линейной очереди DDL (`PG18` `FORCE RLS` vs Zero-PHI `dente_control_plane`).
> **📦 Архив завершённых планов (`16` документов `v1/v2` на 2.3+ МБ перенесены в `_archive/`):** см. [`_archive/README_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/README_ARCHIVE.md). В рутинной работе архив **НЕ читать**!

---

## 0. Активная Полка Стратегических Документов (13 живых файлов вместо 31)

### Управление, Аудит, Безопасность и Будущее (`Core Command`)
1. **[`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)** — этот диспетчер (очередь, DDL-арбитраж `0315..0354`, SSOT-владельцы, DoD).
2. **[`01_EXISTING_PLANS_PROGRESS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/01_EXISTING_PLANS_PROGRESS_AUDIT.md)** — инструментальный аудит реального `HEAD` (`2026-12-09`: `315` табл., `14 719` TS, `20 741` тест, `TOTAL DEBT = 5 440`).
3. **[`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md)** — **главная стратегия будущего**: `PILOT-0` (Detox + Live Mines + Deploy РФ + 5 клиник) → ROI-ядро `Horizon v3` → **`Horizon v4` (`V4-1..V4-8`, `DDL 0347..0354`)**.
4. **[`05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md)** — **34 слепые зоны и скользкие места** (Фронт: `ChairsideQuickSwitch` утечка, `AppLogicContext 128`, 12-часовая смена; Бэк: Outbox schema evolution, 3-way merge, Orphan Blob GC, WS catch-up; БД: `ON DELETE CASCADE` в 14 схемах, `ENOSPC WAL`, Expand-and-Contract; **12 бомб глобальной мультиязычности `I18N-01..12`**).
5. **[`06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md)** — **Боевой Runbook деплоя РФ за `<= 25 000 ₽/мес`** (2-узловая архитектура `Selectel/YC`, DNS/Plex-Direct, EV `.exe` Canary, Runbook «Суббота 10:00») + **6 готовых инженерных P0-контрактов** (`ChairsideSessionBarrier`, аудит `ON DELETE CASCADE`, `DiskSpaceSentinel`, `Outbox Upcasters`, `FDI/Universal` в голосе + `Structured ApiError`, и план первого экспорта **`KZ за 30 дней`**).
6. **[`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md)** — **Обойма готовых Zero-Guessing карточек для Hydrogen-субагентов** (`H-1..H-8`: `DB-01/07`, `UI Kit = 0`, `Soak/Bundle`, `Scripts/Proofs Detox`, `MA-3`, `O1–O2`, `V3-LAB/FRANCHISE`, `I3-KZ`).
7. **[`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md)** — **Генеральный Поволновой План к Релизу (`W01 → W42`)** по всем 7 эшелонам (`Гигиена/CI → UI Kit 0 → Броня БД/Sync/i18n → Монолиты/12ч Память/E2E → Деплой РФ/EV .exe/5 пилотов → Horizon v3 ROI → Horizon v4 2027–2028`) с точными путями файлов и DoD для Гидрогенов.
8. **[`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md)** — живой Red-Team реестр **`35` системных мин (`MINE-01..35`)** со статусом `✅ DEFUSED` vs `🔴 ARMED` на `09.12`.
9. **[`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md)** — оперативные `🔒` Claim-замки и трекер метрик гнили.

### Открытые Боевые Чертежи `Horizon v3` (8 профильных чертежей)
6. **[`CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md)** — живой хвост `V2–V5`: `relay.dentecrm.ru` Sealed AI Gateway + `ModelManifestV2` CDN + нативный `sherpa-onnx`/`whisper-cli` + UI `photo_triage_vision` + `Apache-2.0 D-FINE`.
7. **[`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md)** — `HYB-01..06` (`DDL 0344`): Pre-Login Шаг 0, `https://dente.local:4443`, `Warm LAN Standby`, UI `0334` Leases/Escrow, `lz4` & Cold Media Offload.
8. **[`UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md)** — `UK-2, UK-4, UK-5` (добив `2 776 → 0` сырых контролов в `check:ui-purity`).
9. **[`CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md)** — `O1–O6` (`DDL 0336..0339`): Live Chairside Nervous System, `Delay Ripple`, `₽/кресло-час`, 60д Cashflow, Off-Peak Yield, Retention Radar, Smile Passport, Local Ark.
10. **[`AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md)** — `V3-A1..A4` (`DDL 0340` — **🟢 READY ON DISK `21a0b982`**, ждёт коммита L1).
11. **[`DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md)** — `V3-LAB` (`0341`) + `V3-FRANCHISE` (`0342`).
12. **[`AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md)** — `MA-3` (`DDL 0346`, зональный UI + дакинг + `Mic-Lock`).
13. **[`GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md)** — `I3–I5` (`DDL 0345 INTL-01`, СНГ/MENA/EU).
14. **[`PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md)** — `P1–P5` (`DDL 0343` + `dente_control_plane`).

---

## 1. Единый Арбитражный Реестр DDL (`PG18 FORCE RLS`, `0000` + `0315..0354`)

> **Жёсткий закон против коллизий (`MINE-01`):** актуальная вершина в `apps/api/drizzle/` = `0335` (`HEAD`) + `0340` (ready on disk). Любой новый SQL-файл обязан брать **строго свой утверждённый номер** из таблицы ниже и проходить `npm run check:migration-drift` (`0` drift).

### 1.1. Уже в `HEAD` (`0000` + `0315..0335`, `315` Drizzle tables, `0` drift)
- **`0000`** (`ROT-014` baseline, поглощает `0001..0314` в `drizzle/_archive/`).
- **`0315`** (`B8` DMS/Licensing) | **`0316`** (`V2.9-B` cleanup + `public_route_index`) | **`0317`** (`V3-B1` HQ & Clearing) | **`0318`** (`V3-B2` Lab Exchange) | **`0319`** (`V3-B3A` Unit Margin / ЭДО) | **`0320`** (`V3-B3B` Implants UDI / Ortho / Tag 1215) | **`0321`** (`V3-B4` Aggregators / DMS / CIS) | **`0322`** (`V3-B5` Fleet / Open API / Restore Drill) | **`0323`** (`V3-B6` Warehouse / Fraud) | **`0324`** (`SEC-6` DLP) | **`0325`** (`R2–R3` Autopilot) | **`0326`** (`R4–R5` Call AI / Loyalty 2.0) | **`0327`** (`V2–V5` Clinical AI & Undo) | **`0328`** (`C1–C4` Configurator / Skills / MCP) | **`0329`** (`H2–H6` Hardware / KKT / Autoclave) | **`0330`** (`L2–L3` Signing / Warranty / Vault) | **`0331`** (`L4–L6` FNS / EGISZ / MDLP / 152-ФЗ) | **`0332`** (`G1 + M7` White-Label / Push / Trojan Audit) | **`0333`** (`V3-F1` Mixed VAT 2026 / Fiscal Saga) | **`0334`** (`V3-F2` Branch Offline Leases / Zero-Brick) | **`0335`** (`V3-3D` DICOM+STL ICP / All-on-4 / Guides).

### 1.2. Ready on Disk и Свободные Слоты `Horizon v3` (`0336..0346`)
| Слот | Волна | Статус (`09.12`) | Основные таблицы (`FORCE RLS` + `*Kopecks BIGINT`) |
|---|---|---|---|
| **`0336`** | `O1` | ⏳ OPEN | `chair_live_states`, `chair_intercom_signals`, `appointment_delay_ripples`, `appointments.{actual_started_at,actual_ended_at,delay_notified_at}` |
| **`0337`** | `O2` | ⏳ OPEN | `visit_unit_economics` overhead/chair-hour, `clinic_fixed_cost_allocations`, `cashflow_scheduled_obligations`, `supplier_pricebook_quotes` |
| **`0338`** | `O3 + O4` | ⏳ OPEN | `off_peak_yield_rules`, `off_peak_yield_applications`, `doctor_retention_drift_snapshots` |
| **`0339`** | `O5 + O6` | ⏳ OPEN | `pediatric_eruption_milestones`, `chief_doctor_morning_briefs`, `communication_channel_failover_policies`, `local_ark_outage_sessions` |
| **`0340`** | `V3-A1..A4` | **🟢 READY (`21a0b982`)** | `dsd_aesthetic_designs`, `ceph_analyses`, `ortho_activation_logs`, `ortho_timelapse_exports` (`152.1 ГК`), `gnatho_tmj_assessments` |
| **`0341`** | `V3-LAB` | ⏳ OPEN | `lab_b2b_client_clinics`, `lab_production_cases`/`stage_runs`, `lab_technician_rates`/`payroll`, `lab_nesting_disks`, `lab_cad_inspection_reports`, `lab_box_shipments` |
| **`0342`** | `V3-FRANCHISE` | ⏳ OPEN | `franchise_local_memberships`, `franchise_applied_standard_bundles`, `franchise_telemetry_snapshots`, `franchise_inbound_lead_handoffs`, `cross_org_emr_transfer_packets` |
| **`0343`** | `P3–P5` | ⏳ OPEN | `academy_simulation_attempts`/`certifications`, `self_heal_runs`, `clinic_fintech_enrollments`, `patient_installment_applications`, `clinic_comms_wallet_ledger` |
| **`0344`** | `HYB-05` | ⏳ OPEN | `sync_change_log` retention/partitioning, `TOAST COMPRESSION lz4`, Cold Media Offload (`cold_offloaded_at`, `scout_preview_key`) |
| **`0345`** | `I3–I5 (INTL-01)` | ⏳ OPEN | `organizations.{country_code,default_locale,tooth_notation,...}`, `organization_tax_identities`, `service_catalog_coding_mappings` (CDT/GOZ/CCAM/NHS/804н) |
| **`0346`** | `MA-3` | ⏳ OPEN | `ambient_music_playlists`, `ambient_music_tracks`, `workstation_audio_zone_configs` |

### 1.3. Зарезервированные Слоты `Horizon v4` (`0347..0354` — старт СТРОГО после `PILOT-0`!)
- **`0347`** (`V4-1` Zero-PHI Fleet Heartbeat & L0 AI Support Runbooks) | **`0348`** (`V4-2` Clinical AI Eval Flywheel & Hands-Free Chairside) | **`0349`** (`V4-3` Dental Supply Marketplace & Distributor EDI) | **`0350`** (`V4-4` Autonomous DMS Claims Clearinghouse 2.0) | **`0351`** (`V4-5` Patient Oral Health Twin & Preventive Subscriptions) | **`0352`** (`V4-7` Signed Plugin SDK Marketplace) | **`0353..0354`** (`V4-8` Autonomous Clinic CFO & M&A Data Room).

### 1.4. Отдельная Zero-PHI БД `dente_control_plane` (ВНЕ `apps/api/drizzle/`!)
- Хранит глобальные реестры без единого байта ПДн пациентов (`0 PHI at rest`): `clinic_mobile_apps_global`, `fleet_nodes_global`, `website_checkout_orders`, `b2b_clinic_referrals`, `legal_dpa_acceptances`, `ai_model_manifest_releases` (`ModelManifestV2`), `lab_os_*_global`, `franchise_*_global`, `cell_shards`, `tenant_cell_directory`, `support_triage_tickets`, `fintech_partner_settlements`.

---

## 2. Актуальная Последовательность Исполнения (`2026-12-09 → 2028`)

```mermaid
flowchart TD
  L1["ШАГ 0 (Сегодня): Докоммитить UK-3 (35478333), V3-A1..A4 (0340, 21a0b982), Locale/KPI (bde4432d), TopBar/Rot (0a6f7d58) + OpenAPI sync"]
  A["ЭШЕЛОН A — PILOT-0 (Приоритет №1): Detox (ONNX/proofs/scripts) + Live Mines (10/11/13/15/18/30/33) + UI Kit 0 + Deploy РФ + EV .exe + 5 Пилотных Клиник"]
  B1["ЭШЕЛОН B1 (ROI): HYB-01..06 (0344) + O1–O6 (0336..0339)"]
  B2["ЭШЕЛОН B2 (Рост): DENTE Lab OS (0341) + Franchise (0342) + MA-3 (0346)"]
  B3["ЭШЕЛОН B3 (Масштаб): Platform 5000 P1–P5 (0343) + СНГ/Global I3–I5 (0345)"]
  C["ЭШЕЛОН C — HORIZON v4 (2027–2028): V4-1 L0 Support -> V4-2 Eval Flywheel -> V4-3 Supply -> V4-4 DMS -> V4-5 Oral Twin -> V4-6 РУ РЗН -> V4-7 SDK -> V4-8 CFO"]

  L1 --> A --> B1 --> B2 --> B3 --> C
```

### Оперативный 6-Слотовый Конвейер (`2026-12-09`, `Disjoint File Scopes`)
1. **Дожиг текущих слотов (возрождены):**
   - `0a6f7d58` (`Horizon-FoundationTopBarPickerAndRotFixes`) — TopBar `390px`, `HonestStudioPatientPicker` loop, `orthopedicCatalogData.ts` float, `outboundCircuitBreaker.ts`.
   - `bde4432d` (`Horizon-UxLocaleMemoryAndKpiDrilldown`) — `patient.preferredLocale` + KPI drill-down в `components/schedule/**`.
2. **4 новых боевых слота Неон (`PILOT-0` + `HYB` + `MINE-30/33`):**
   - **Неон #1 (`Neon-Pilot0-MinesDetoxMemoryGovernorAndRatchet`):** `MINE-11` (снос `.onnx` + `check-model-licenses.mjs`), `MINE-15` (`embeddedServerSupervisor.cjs` `MemoryTier` + `zeroBrickFleetGuard`), `MINE-13` (`neuralCommentaryCascade.ts` РФ-фолбэк), `MINE-10` (`aiAnalysisRoutes.ts:259` `visualRegionNote` + `check-med-device-redlines.mjs`), `MINE-18` (`SettingsSourcesTab.tsx` PG18), фикс `test-early-return-guard 970→<=969`.
   - **Неон #2 (`Neon-HYB-PreLoginTopologyLanTlsAndWarmStandby`):** `HYB-01..04` — Pre-Login Мастер топологии Шаг 0 (`Соло/LAN/Cloud/Sync`), `https://dente.local:4443`, 6-зн. LAN PIN, `Warm LAN Standby` + UI `0334` Branch Leases/Escrow.
   - **Неон #3 (`Neon-ChromeOverhaul-VisitPatientHeaderAndSecretPurge`):** `MINE-33` (`VisitTabNav.tsx` `220→<=110px`, 1 CTA; `PatientCardModalHeader.tsx` `227→<=110px`, 0 `0,00 ₽` бейджа), `clinical_admin_secret_leak 41→0`, `inline_style_token_bypass 20→0`, снос `framer-motion` (`Omnibar`/`SmartParsePreview`).
   - **Неон #4 (`Neon-RouteFactoriesStreamAuditAndStrictDbTrap`):** `MINE-30` — перевод `>=250` не-IO роутов из `defineStreamRoute` (`644`) в `defineTenantQuery`/`defineTenantMutation`, включение `DENTE_STRICT_TENANT_DB_TRAP=1` в тестах + Boy-Scout ratchet burn.

---

## 3. Единые Владельцы SSOT-Контрактов (Zero-Clone Invariants)

- **Запуск / Топология:** `ClinicLaunchWizard.tsx` (запрещён `RapidLaunchWizard`) + Pre-Login Step 0 (`HYB-01`).
- **Настройки & Секреты:** `packages/shared/src/settings/` (`SETTINGS_REGISTRY`) + `apps/api/src/security/keyRing.ts` + `clinicSecretVaultService.ts` (0 `localStorage` настроек).
- **Миграция:** `MigrationWizard.tsx` (Omni-Migrator 2.0, `smartImports*` снесён).
- **UI Kit & Charts:** `apps/web/src/components/ui/` + `ui/charts/` + 6-слойный CSS DAG (`styles/index.css`).
- **Печать A4:** `DentePrintEngine` (`F11-A`) + `DentePatientLocaleQuickSwitcher` (6 локалей + RTL).
- **КЛКТ / 3D:** `UnifiedCbctSharedGlEngine` + `cbctAutoArchEngine.ts` + `CbctMprImplantStudioModal` (строго Darkroom).
- **ИИ & Голос:** `ModelManifestV2` + `Sealed AI Gateway Relay` (`0` ключей в `.exe`/`.apk`) + `useUnifiedDictation` (`Gemini` / `On-Device STT` / `Tier 0`).
- **Финансы & Фискалка:** `@dental/shared/src/money.ts` (`*Kopecks BIGINT`), `mixedReceiptAllocator` (Гамильтон), `PaymentFiscalSaga` (`0333`), `Branch Offline Leases` (`0334`).

---

## 4. Правило Приёмки Каждой Волны (Anti-Paper-Done & Double Verification)

1. Живые замеры **ДО → ПОСЛЕ** (`tsc`, `check:ratchet`, `check:backend-rot` / `check:ui-purity`, `check:migration-drift`, `openapi:generate --check`, `audit:dice`).
2. Реальные 6Г-тесты против PG18 / DOM (0 `phantom-no-sut`, 0 `source-grep`, 0 пустых `catch`).
3. Для UI: `check:ui-xray` + `Tab-by-Tab` 4-State PNG (Darkroom для КЛКТ) + **Двойная Перепроверка** (критик воркера `flash` → финальный критик L1 `flash` до коммита).
4. **Anti-Loop Sync:** обновление статусов в `00_MASTER_EXECUTION_ORDER.md`, `01_EXISTING_PLANS_PROGRESS_AUDIT.md`, профильном чертеже и `SYSTEMIC_ROT_RATCHET.md` в том же коммите на `main`.
5. **Кросс-плановые инварианты `MINE-01..35`:** 0 `AGPL` весов, 0 СППВР-формулировок без РУ, 0 `1536 МБ` хардкода на 4 ГБ ПК, 0 `.ru`-TLD обходов 152-ФЗ, 0 обходов `HARD_LOCK_TOOLS`, 0 `GET`-мутаций публичных ссылок, `0px` корпоративных модулей в `solo_doctor` (`8n`).
