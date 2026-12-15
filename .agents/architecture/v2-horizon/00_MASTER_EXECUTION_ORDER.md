# 🧭 DENTE CRM — Единый Мастер-Диспетчер Исполнения (`Master Sequencer v3 → v4`, Live `2026-12-10`)

> **Актуальный срез:** `2026-12-14` (`HEAD = bb4a54e09a`, ветка `main`; вершина DDL в `main` = **`0346`** `W21/0345 ✅ + H-54/0346 ✅`; следующий свободный монотонный слот = **`0347`**; в схеме **`323` Drizzle / `324` PG18 таблиц** в `105` файлах `apps/api/src/db/schema`, `0` drift).
> **Назначение:** Единая точка правды по порядку исполнения **67 волн (`08A..08P`)**, владельцам SSOT-контрактов и **строго монотонной очереди DDL (`0341..0373`)** (`PG18` `FORCE RLS` vs Zero-PHI `dente_control_plane`). Правило анти-коллизии DDL: 1 DDL-воркер в моменте, либо следующий свободный номер присваивается строго по порядку коммита на L1 без дырок в `_journal.json`.
> **📦 Архив завершённых планов (`16` документов `v1/v2` на 2.3+ МБ перенесены в `_archive/`):** см. [`_archive/README_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/README_ARCHIVE.md). В рутинной работе архив **НЕ читать**!

---

## 0. Активная полка стратегических документов (9 командных + 9 профильных чертежей; 16 закрытых планов — в `_archive/`)

### Управление, Аудит, Безопасность и Будущее (`Core Command`)
1. **[`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)** — этот диспетчер (очередь, DDL-арбитраж `0315..0373`, SSOT-владельцы, DoD).
2. **[`01_EXISTING_PLANS_PROGRESS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/01_EXISTING_PLANS_PROGRESS_AUDIT.md)** — инструментальный аудит реального среза (`2026-12-14`: `321` табл., `14 932` TS, `20 961` тест, `TOTAL DEBT = 5 172` FAIL).
3. **[`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md)** — **главная стратегия будущего**: `PILOT-0` (Detox + Live Mines + Deploy РФ + 5 клиник) → ROI-ядро `Horizon v3` → **`Horizon v4` (`V4-1..V4-8`, `DDL 0347..0354`)**.
4. **[`05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md)** — **40+ слепых зон и скользких мест** (`BE-01..11`, `INFRA-01..02`, `I18N-01..12`: `243` `mode:"number"`, `237` `onDelete:"cascade"`, `TaskQueueService` мёртвые очереди, 152-ФЗ в `speech`, физический `DELETE` в `SyncEntityHandlers`, RAM-Control-Plane).
- **`05C` Топология Маршрутов (`665` сирот, `314` `fetch(url)`, `302` дублей):** [`05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md) (`H-57A..H-57D`: трассировка `*Api.ts` + `electron/`, снос 2FP alias-клонов, консолидация UI, `Wire to UI`).
6. **[`06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md)** — **Боевой Runbook деплоя РФ за `<= 25 000 ₽/мес`** (2-узловая архитектура `Selectel/YC`, DNS/Plex-Direct, EV `.exe` Canary, Runbook «Суббота 10:00») + **6 готовых инженерных P0-контрактов** (`ChairsideSessionBarrier`, аудит `ON DELETE CASCADE`, `DiskSpaceSentinel`, `Outbox Upcasters`, `FDI/Universal` в голосе + `Structured ApiError`, и план первого экспорта **`KZ за 30 дней`**).
6. **[`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md)** — **Полная обойма Zero-Guessing карточек для Hydrogen (`H-1..H-58`)** — 58 готовых автономных ТЗ (включая `08H`, анти-холодные-души `08I`, 3D-одонтограмму `08K` + Одонтограмму 3.0 `H-49`, Control Plane / Chairside OS `08L`, конкурентный рывок `08M`, фидбек 223k врачей `H-38..H-46`, авто-подхват КТ/РГ + Центр Задач `08P` `H-47..H-48`, и глубокие мины/W15/гигиену `05B` `H-50..H-58`).
7. **[`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md)** — **Генеральный 67-Волновой План к Релизу (`08A..08P`)** + [`05B`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md): `08A..08D` (`W01–W42`), `08E`, `08F`, `08G`, `08H`, `08I`, `08J`, `08K` (`W57A–W57C` + Одонтограмма 3.0 `H-49`), `08L` (`W58–W60`), `08M` (`W61–W65`), **`08P`** (`W66–W67`, `H-47..H-48`).
8. **[`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md)** — живой Red-Team реестр **`43` системных мин (`MINE-01..43`)** со статусом `✅ DEFUSED` vs `🔴 ARMED` на `14.12`.
9. **[`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md)** — оперативные `🔒` Claim-замки и трекер метрик гнили.

### Открытые боевые чертежи `Horizon v3` (9 профильных чертежей)

> ⚠️ **Сверка DDL (2026-12-14):** номера миграций внутри самих чертежей исторические. Действует ТОЛЬКО таблица §1.2 ниже: `HYB-05` → `0345`, `MA-3` → `0346`, `O1–O6` / Lab OS / Franchise / `P3–P5` → `0357–0360`, `I3–I5` (`INTL`) — без собственного слота (база `0343` уже в `main`), Platform `P1–P2` — Zero-PHI `dente_control_plane` (вне `apps/api/drizzle/`).

10. **[`CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md)** — живой хвост `V2–V5`: `relay.dentecrm.ru` Sealed AI Gateway + `ModelManifestV2` CDN + нативный `sherpa-onnx`/`whisper-cli` + UI `photo_triage_vision` + `Apache-2.0 D-FINE`.
11. **[`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md)** — `HYB-01..04` ✅ `d106d7b345`; открыты `HYB-05..06` (`DDL 0345` вместе с `W21`): Pre-Login Шаг 0, `https://dente.local:4443`, `Warm LAN Standby`, UI `0334` Leases/Escrow, `lz4` & Cold Media Offload.
12. **[`UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md)** — `UK-2, UK-4, UK-5` (добив `2 776 → 0` сырых контролов в `check:ui-purity`).
13. **[`CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md)** — `O1–O6` (`DDL 0357–0360`, перенос с исторических `0336..0339`): Live Chairside Nervous System, `Delay Ripple`, `₽/кресло-час`, 60д Cashflow, Off-Peak Yield, Retention Radar, Smile Passport, Local Ark.
14. **[`AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md)** — `V3-A1..A4` (`DDL 0340` — **✅ IN MAIN `d1d34f61fc`**).
15. **[`DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md)** — `V3-LAB` + `V3-FRANCHISE` (монотонные слоты `0358..0359`).
16. **[`AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md)** — `MA-3` (`DDL 0346`, зональный UI + дакинг + `Mic-Lock`).
17. **[`GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md)** — `I3–I5` (база `INTL-01` уже в `main` через `DDL 0343` / `W17`; СНГ/MENA/EU-расширения — без отдельного слота до нового арбитража).
18. **[`PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md)** — `P1–P2` (Zero-PHI `dente_control_plane`) + `P3–P5` (`DDL 0357–0360`).
19. **[`08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md)** — **`W66–W67` (`H-47..H-48`, `DDL 0372–0373`)**: потоковый авто-подхват КТ/Рентгенов (`Watch Folder` + `.zip/.7z/.rar` + RVG), `MatchConfidenceEngine`, `Unmatched Radiology Inbox` и единый Ролевой Центр Задач Клиники (`12` ролей + `solo_doctor`, Auto-Resolve & End-of-Shift Sweep).

---

## 1. Единый монотонный арбитражный реестр DDL (`PG18 FORCE RLS`, `0000` + `0315..0373`)

> **Жёсткий закон против коллизий (`MINE-01`):** актуальная вершина в `apps/api/drizzle/` в `main` = **`0346`** (`bb4a54e09a`: `0340`..`0346`). **ЗАПРЕЩЕНО вставлять новые миграции с номерами `<= 0346`** (`0336..0339` исторически пропущены и перенесены на монотонную вершину `0357..0360`, чтобы не ломать порядок Drizzle `_journal.json`!). Любой новый SQL-файл обязан брать **строго свой номер (`>= 0347`)** из таблицы ниже и проходить `npm run check:migration-drift` (`0` drift).

### 1.1. Уже в `HEAD` (`0000` + `0315..0335` + `0340..0346`, `0` drift)
- **`0000`** (`ROT-014` baseline) | **`0315..0335`** (`B8..V3-3D`) | **`0340..0344`** (`V3-A1..A4`, `W15/DB-01`, `W16`, `W17`, `W18`) | **`0345`** (`✅ APPLIED bb4a54e09a` — `W21` + `HYB-05`: `sync_tombstones`, `migration_media_backfill_queue`, `sync_device_watermarks`, `lz4`, soft-cancel, `PgOfflineReconcilerStore`, `TempIdResolver`) | **`0346`** (`✅ APPLIED bb4a54e09a` — `H-54`/`W15`: `189` FK `CASCADE→RESTRICT` + `// SAFE CASCADE:` AST-гейт).

### 1.2. Строго монотонная очередь миграций (`0341..0373`)
| Слот | Волна | Статус (`14.12`) | Основные таблицы / изменения (`FORCE RLS` + `uuidv7()` + `*Kopecks BIGINT`) |
|---|---|---|---|
| **`0341`** | `W15` (`DB-01`) | **🟡 PARTIAL / DB-01 DONE (`5cc4dfe7`)** | `restrict_fk_finance_clinical`: `38→0` в 13 фин/клин. схемах + `moneyBigint.ts` (остаток `W15`: **`243` `bigint mode:"number"`** и **`237` `onDelete:"cascade"`** во всей `db/schema/**`!) |
| **`0342`** | `W16` | **✅ DONE (`5cc4dfe7`)** | `normalize_text_dates_and_tz`: `31→0` `TEXT`-дат (`30 DATE` + `1 TIMESTAMPTZ`) + `dente_date_iso_immutable` GIN + VIEW + `clinicTime.ts` + `check:backend-rot=0` |
| **`0343`** | `W17` (`H-13`) | **✅ DONE (`W17+W09`)** | `i18n_currency_and_cis_profiles`: `country_code`, 6 валют (`RUB..KGS`), `translations JSONB`, `country_fiscal_codes` (17-зн. ИКПУ РУз + КНД 1151156 Код 1/2, `FORCE RLS`, `RESTRICT`) |
| **`0344`** | `W18` | **✅ DONE (`6f4148b65e`)** | `fiscal_saga_clearing_and_acquiring`: `fiscal_saga_jobs`, `interbranch_clearing_entries`, `acquiring_reconcile_*` + Hamilton 2FP + Billing UI (`2× flash ACCEPT`) |
| **`0345`** | `W21` (`H-15`) + `HYB-05` | **✅ DONE (`bb4a54e09a`)** | `sync_outbox_tombstones_and_backfill`: `sync_tombstones`, `migration_media_backfill_queue`, `sync_device_watermarks`, `HYB-05` `lz4` + `syncEngine` pull + `TempIdResolver` + `PgOfflineReconcilerStore` + снос физического `tx.delete` (`MINE-39`) |
| **`0346`** | `W15` (`H-54`, `MINE-40A`) | **✅ DONE (`bb4a54e09a`)** | `restrict_remaining_clinical_finance_fk`: `189` FK (`237→48` с `44 // SAFE CASCADE:` + `4 sync.ts`) переведены на `RESTRICT` + AST-гейт + 203 `pg_constraint` `confdeltype='r'` (`05B` §1.2) |
| **`0347–0348`** | `W38` | ⏳ OPEN | `v4_case_coordinator_cadence` + `v4_slot_gap_filler_claims` (`SKIP LOCKED`) |
| **`0349–0350`** | `W39` | ⏳ OPEN | `v4_longitudinal_perio_endo` (PG-триггер неизменяемости) + `v4_radiology_comparison_pairs` |
| **`0351–0352`** | `W40` | ⏳ OPEN | `v4_vk_quality_control_audit` (Приказ `785н`, протоколы ВК) + `v4_qms_samd_traceability` |
| **`0353`** | `W41` | ⏳ OPEN | `v4_open_platform_sdk_and_webhooks` (`integration_api_keys`, `integration_webhook_*`) |
| **`0354`** | `W42` | ⏳ OPEN | `v4_cfo_data_room_and_benchmarks` (`cfo_data_room_sessions`, `cfo_monthly_kpi_snapshots`) |
| **`0355`** | `W44` | ⏳ OPEN | `v4_telephony_ai_call_intelligence` (транскрипция `GigaAM-v3` + 5-точечный скоринг звонков) |
| **`0356`** | `W47` + `W63` (`H-35`) | ⏳ OPEN | `v4_inventory_fefo_and_auto_replenishment`: FEFO-партии, локации `MAIN` / `CHAIR`, `transfer_group_id` с `BigInt costBasis`, смешанные наборы, 5-триггерные BOM (`firstVisitOnly`) |
| **`0357–0360`** | `O1–O6` + `Lab OS` + `Franchise` + `P3–P5` | ⏳ OPEN | Перенесённые из исторически пропущенных `0336..0339` модули Live Chairside, расширенный Lab OS, Multi-INN Franchise и DENTE Academy/Fintech |
| **`0361`** | `W62` (`H-34` / `W07-R`) | ⏳ OPEN | `schedule_breaks_swaps_and_absences`: `clinic_weekly_schedule_rules`, `clinic_schedule_exceptions`, `staff_weekly_schedule_templates`, `staff_absences`, `staff_assistant_links`, `appointment_reschedule_history`, `waiting_reschedule` |
| **`0362`** | `W64` (`H-36`) | ⏳ OPEN | `payroll_adjustments_history_employer_tax_calendar_and_trash`: `payroll_adjustments` (CRUD + `voided_at`), `staff_payroll_rate_history`, `payroll_tax_rules` (`employee` vs `employer`), `clinic_tax_obligations` |
| **`0363`** | `W65` (`H-37`) | ⏳ OPEN | `doctor_service_overrides_routes_and_authority`: `doctor_service_price_overrides`, `service_stage_templates` (`target_tooth_state`), `custom_tooth_stamps` / палитра, временное `И.о.` и алиас-должности |
| **`0364`** | `08E` §4.1 (`H-38`) | ⏳ OPEN | `visit_diary_cosign_requests`: делегирование со-подписи смежного специалиста (`visits.co_signed_by_user_id` реальный workflow) + 1-экранный конструктор `043/у` от МКБ-10 |
| **`0365`** | `08E` §4.2 (`H-39`) | ⏳ OPEN | `treatment_plan_patient_groups_and_branches`: `patient_group_key`/`title` («Листик 1-2-3» + группировка по зубу), `scenario_branch` («пульпит vs живой зуб»), двусторонняя синхронизация `invoice → plan_items + tooth_states`, избирательный отказ |
| **`0366`** | `08E` §4.3–4.4 (`H-40`) | ⏳ OPEN | `visit_audio_confirmations`: аудиофиксация согласований/оттенка у зеркала + 2-экз. «Лист рекомендаций + 4 фотопротокола» + заметки и фильтр фотогалереи |
| **`0367`** | `08E` §4.5 (`H-41`) | ⏳ OPEN | `lab_implant_compatibility_and_mpa_guards`: `implant_compatibility_snapshot`, `material_flexural_mpa` (`5Y-TZP` vs `>=1100 МПа` на мосты/вертипреп), `warranty_fault_code` + фикс `LabExchangeCadRevisionsPanel` (`"clinic" → "clinic_doctor"`) |
| **`0368`** | `08J` §5.2 (`H-43`) | ⏳ OPEN | `clinic_speech_glossary`: омофонная коррекция (`такси такси → токсины`), тихий транскрипт «Консультация → План», `antiSpamConcisenessGuard` в `agent`-режиме, артефакт-бейджи коронок/штифтов/пигментации в Vision |
| **`0369`** | `08M` `W62-bis` (`H-44`) | ⏳ OPEN | `curator_rbac_clinical_windows_memos_referrals_and_blacklist`: закрытие дыры `curator` (`packages/shared/src/security/rbacMatrix.ts:531` `clinical.treatment_plans.manage`), `clinical_schedule_windows` (48–72ч немедленная нагрузка), `plan_adjustment_memos`, `referring_partners` + `clinical_referral_cases`, персональный ЧС (`scope`, `blocked_doctor_id`) в портал и агрегаторы |
| **`0370`** | `08M` `W63+` (`H-45`) | ⏳ OPEN | `equipment_assets_and_maintenance_logs`: журнал ТО/поломок наконечников и EMS, живой UI `/reorder-suggestions` + `onOrder`/`supplierId`, аналитика перерасхода ассистентов |
| **`0371`** | `08M` `W64+/W61+` (`H-46`) | ⏳ OPEN | `doctor_installment_payout_tails_dms_iropz_and_egisz_probe`: заморозка хвоста рассрочки 24 мес при увольнении, связка `patient_reclamations → payrollDatasetQuery` (10% доведение), эквайринг/налоги в `chair_rental`, пред-чек ДМС (`ИРОПЗ > 0.4` + нерентабельность), `MAX→VK→SMS` авто-фоллбэк, честный ViPNet/N3 зонд ЕГИСЗ |
| **`0372`** | `08P` `W66` (`H-47`) | ⏳ OPEN | `auto_imaging_ingest_and_unmatched_inbox`: `imaging_watch_folders`, `imaging_ingest_fingerprints` (`sha256`), `unmatched_imaging_inbox` (`FORCE RLS` + `initPlan`, `RESTRICT`), GIN `pg_trgm` индекс на `patients.full_name` и `MatchConfidenceEngine` |
| **`0373`** | `08P` `W67` (`H-48`) | ⏳ OPEN | `clinical_ops_tasks_and_shift_sweep`: `clinic_task_routing_rules` + `clinical_ops_tasks` (`BIGINT` `*kopecks`, `FORCE RLS`, `initPlan`, `RESTRICT`) для `ActionTaskMaterializer`, авто-резолва (дневник, зуб в формуле, снимок, счёт), 12 ролей + `solo_doctor` и End-of-Shift Sweep |
| **`0374`** | `W33–W37` (`H-19`) + `MA-3` | ⏳ OPEN | `v3_ztl_udi_aggregators_signage_kz`: ЗТЛ `stlHeaderScrubber`, `implant_passports`, `ortho_stage_ledgers`, ДМС/агрегаторы, `MA-3` музыка, `KZ` WebKassa *(перенесено с `0346`, отданного `H-54`)* |

### 1.3. Правило выдачи слота
1. Взять первый `⏳ OPEN` слот своей волны из §1.2; номер `<= 0343` запрещён.
2. Отметить `🔒` в этой таблице и в `SYSTEMIC_ROT_RATCHET.md` в том же коммите, что и SQL.
3. `npm run db:migrate` ×2 (идемпотентность) → `npm run check:migration-drift` = `0` → коммит `--only` вместе с `meta/_journal.json`.
4. Если волна отменена — слот не переиспользуется молча: пометить `❌ VOID` и сдвинуть очередь явно.

### 1.4. Отдельная Zero-PHI БД `dente_control_plane` (ВНЕ `apps/api/drizzle/`!)
- Хранит глобальные реестры без единого байта ПДн пациентов (`0 PHI at rest`, подробная SQL-схема в томе [`08L`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08L_SAAS_CONTROL_PLANE_LICENSING_PARTNER_REVSHARE_AND_CHAIRSIDE_TABLET_OS.md)): `cp_tenants`, `cp_plans`, `cp_subscriptions`, `cp_invoices`, `cp_license_tokens` (`LicenseTokenV2` Ed25519), `cp_partners`, `cp_partner_ledger`, `clinic_mobile_apps_global`, `fleet_nodes_global`, `website_checkout_orders`, `legal_dpa_acceptances`, `ai_model_manifest_releases` (`ModelManifestV2`), `lab_os_*_global`, `franchise_*_global`, `cell_shards`, `tenant_cell_directory`, `support_triage_tickets`.

---

## 2. Актуальная последовательность исполнения (`2026-12-14 → 2028`)

```mermaid
flowchart TD
  L1["ШАГ 0 (сейчас): закрыть 6 активных замков W07R, W57C, H-7, H-10, W18 (0344), H-11 и закоммитить грязный worktree пофайлово"]
  A["ЭШЕЛОН A — PILOT-0: UI Kit 2.0 до 0 (W08, W11, W12), W13 первый день, W25 rot, W30 70-Screen E2E, W31 15 DoD + 5 пилотных клиник"]
  B1["ЭШЕЛОН B1 (ROI): W21 DDL 0345 + HYB-05..06, W61–W65 конкурентный рывок (0356, 0361–0363), H-38..H-46 (0364–0371)"]
  B2["ЭШЕЛОН B2 (Рост): W33–W37 (0346), O1–O6 + Lab OS + Franchise (0357–0360)"]
  B3["ЭШЕЛОН B3 (Масштаб): Platform P1–P2 (control plane) + P3–P5 (0357–0360), W58–W60"]
  C["ЭШЕЛОН C — HORIZON v4 (2027–2028): V4-1 L0 Support -> V4-2 Eval Flywheel -> V4-3 Supply -> V4-4 DMS -> V4-5 Oral Twin -> V4-6 РУ РЗН -> V4-7 SDK -> V4-8 CFO"]

  L1 --> A --> B1 --> B2 --> B3 --> C
```

### Оперативный 6-слотовый конвейер (`2026-12-14`, `Disjoint File Scopes`)

| Слот | Замок | Скоуп | Следующий шаг |
|---|---|---|---|
| 1 | *(закрыт `bb4a54e09a`)* `Neon-OmniOffline-W21` (`834b22a9`) | `0345`, `services/sync/**`, `services/offline/**`, `07B_*`, `08O_*` | **✅ DONE (`bb4a54e09a`)** |
| 2 | *(закрыт `da193a2d02`)* `Neon-DeepMines` | `MINE-37/38/42`, `speech*`, `mdlp`, `05B_*` | **✅ DONE (`da193a2d02`)** |
| 3 | *(закрыт `aab11ed8ac`)* `Neon-ElectronLanMobile` | `electron/**`, `:4443`, `Warm Standby`, `08N_*` | **✅ DONE (`aab11ed8ac`)** |
| ⏸️ | Активные волны (`W21/0345` ✅ `bb4a54e09a`, `H-54/0346` ✅ `bb4a54e09a`, `05C` + OpenAPI + RBAC `faf8cc1d2d`, `P0UiRoutingCopilot` ✅ `f6eb6349c8`, `W11-Radiology` ✅ `719f262904`, **`H-57AB ✅`** `157253017b`, **`H-17 W23-B ✅`** `6c2aa58974`, **`H-53 A..D ✅`** `342ae9b425`, **`H-49P2 + H-42 ✅`** `f36c07a14b`, **`H-58B ✅`** `2d21c81853`, **`H-2 / W02 ✅`** `3a094ae26b`, **`H-17 W23-C ✅`** `ab3037a2c6`, **`W12B2 ✅`** `a1ad8ae33c`, **`H-5A ✅`** `7b58373641`, **`H-51 ✅ HEAD`**, **`H-17 W23-D+E ✅`** `4d693f2a7d`, **`H-62 ✅`** `acfec3fdcf`, **`H-5B ✅`** `d6c9d19cb0`, **`H-17 W23-F ✅`** `857cb52720`, **`H-61 ✅`** `c90d24e7`) | В работе 6 слотов: `W12C` (`6bf1d34a`), **`H-18`** (`cfc5b849`), **`H-4 / MINE-38`** (`7cc8dea3`), **`H-60`** (`8044aba6`), **`H-59`** (`cac7f60f`), **`H-17 W23-G`** (`migrationHistory.ts`/`entityLoaderAppointments.ts`/`linkResolver.ts`) | Далее: `openapi:generate` (после `H-4`), `H-28`, `H-49` Фаза 3 (после `W12C`), `H-57B ч.2/C/D`, `H-55/H-56` |

**Очередь на освободившийся слот:** `H-10` (коммит L1) → `H-11 / W12A` (досъём `01-visit` X-Ray и коммит) → `W11-Radiology` → `W12D` → `H-49` (Одонтограмма 3.0) + `W12C` + `H-53` (`243 mode:"number"` Батчи A–D) + `H-54` (`DDL 0346`) + `H-52` (финал `.gitignore`/S3) + `H-57` (UI-провода/2FP дублей); сложные мины **`H-55` (Control Plane)** & **`H-56` (`offloadResearchTask`)** & **`MINE-37/38/39/42`** → строго **Неонам**!

#### История среза `2026-12-09` (все слоты закрыты, оставлено для трассировки)
1. **Дожиг слотов (закрыты: `b173ca5dc1`, `4df04f2869`):**
   - `0a6f7d58` (`Horizon-FoundationTopBarPickerAndRotFixes`) — TopBar `390px`, `HonestStudioPatientPicker` loop, `orthopedicCatalogData.ts` float, `outboundCircuitBreaker.ts`.
   - `bde4432d` (`Horizon-UxLocaleMemoryAndKpiDrilldown`) — `patient.preferredLocale` + KPI drill-down в `components/schedule/**`.
2. **4 слота Неон (закрыты: `fa9d015d0d`, `d106d7b345`, `d73d3d4910`, `2a9fada7bb`):**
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
- **ИИ & Голос:** `ModelManifestV2` + `Sealed AI Gateway Relay` (`0` ключей в `.exe`/`.apk`) + `useUnifiedDictation` (`Gemini` / `On-Device STT` / `Tier 0`) + **`aiPrivacyFirewall` + `aiQuotaService` в `speechLive.ts`/`speech.ts`** (`MINE-38`).
- **Control Plane (`Zero-PHI`):** `apps/control-plane/` пока **НЕ создан** (текущий `apps/cloud-relay/src/saasBilling` в RAM — переносится в PG18 `dente_control_plane` по `08L` / `MINE-40`).
- **Финансы & Фискалка:** `@dental/shared/src/money.ts` (`*Kopecks BIGINT`), `mixedReceiptAllocator` (Гамильтон), `PaymentFiscalSaga` (`0333`), `Branch Offline Leases` (`0334`).

---

## 4. Правило Приёмки Каждой Волны (Anti-Paper-Done & Double Verification)

1. Живые замеры **ДО → ПОСЛЕ** (`tsc`, `check:ratchet`, `check:backend-rot` / `check:ui-purity`, `check:migration-drift`, `openapi:generate --check`, `audit:dice`).
2. Реальные 6Г-тесты против PG18 / DOM (0 `phantom-no-sut`, 0 `source-grep`, 0 пустых `catch`).
3. Для UI: `check:ui-xray` + `Tab-by-Tab` 4-State PNG (Darkroom для КЛКТ) + **Двойная Перепроверка** (критик воркера `flash` → финальный критик L1 `flash` до коммита).
4. **Anti-Loop Sync:** обновление статусов в `00_MASTER_EXECUTION_ORDER.md`, `01_EXISTING_PLANS_PROGRESS_AUDIT.md`, профильном чертеже и `SYSTEMIC_ROT_RATCHET.md` в том же коммите на `main`.
5. **Кросс-плановые инварианты `MINE-01..44`:** 0 `AGPL` весов, 0 СППВР-формулировок без РУ, 0 `1536 МБ` хардкода на 4 ГБ ПК, 0 `.ru`-TLD/Relay-URL обходов 152-ФЗ (`da193a2d02` ✅), 0 обходов `HARD_LOCK_TOOLS`, 0 `GET`-мутаций публичных ссылок, 0 мёртвых очередей `TaskQueueService` (`da193a2d02` ✅), 0 RAM-биллинга SaaS в бою, `0px` корпоративных модулей в `solo_doctor` (`8n`), `plan_cache_mode = force_custom_plan` + `initPlan` `FORCE RLS` под PgBouncer (`MINE-36`), **и `MINE-44`: обязательный `--live` + `android/`/`cloud-relay/` аудит перед сносом маршрутов, опустошение `565` `KNOWN_DEAD_ROUTES` + сведение `313` UI-дублей и глобальный `npm run typecheck:raw = 0` после сдачи `H-53`/`H-17`**.
