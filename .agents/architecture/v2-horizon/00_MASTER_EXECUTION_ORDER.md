# 🧭 DENTE CRM — Единый Мастер-Диспетчер Исполнения (`Master Sequencer v3 → v4`, Live `2026-12-10`)

> **Актуальный срез:** `2026-12-15` (`HEAD = 341e5b6d8b`, ветка `main`; вершина DDL в `main` = **`0346`** `W21/0345 ✅ + H-54/0346 ✅`; следующий свободный монотонный слот = **`0347`**; в схеме **`323` Drizzle / `324` PG18 таблиц** в `105` файлах `apps/api/src/db/schema`, `0` drift, **`0` `bigint mode:"number"`**, **`0` `x!`**, **`scripts/ = 201/205`**).
> **Аудит-поправка 2026-12-15 (глубокий аудит `e23b883948`):** `MINE-46/H-64` **закрыт в HEAD** (глобальный BigInt `preSerialization`, `pluginRegistrar.ts:49`) — прежние пометки «открыт P0» в строках ниже и в `08_RELEASE` устарели; `H-55` «control-plane не создан» — **создан в HEAD** (деплой — ROT-024). Новый P0 верификации: typecheck OOM Exit 134 на 4 ГБ (ROT-023). Полный отчёт: `scratch/audit-2026-12-15/REPORT-FINAL.md`.
> **Назначение:** Единая точка правды по порядку исполнения **67 волн (`08A..08P`)**, владельцам SSOT-контрактов и **строго монотонной очереди DDL (`0341..0374`)** (`PG18` `FORCE RLS` vs Zero-PHI `dente_control_plane`). Правило анти-коллизии DDL: 1 DDL-воркер в моменте, либо следующий свободный номер присваивается строго по порядку коммита на L1 без дырок в `_journal.json`.
> **📦 Архив завершённых планов (`16` документов `v1/v2` на 2.3+ МБ перенесены в `_archive/`):** см. [`_archive/README_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/README_ARCHIVE.md). В рутинной работе архив **НЕ читать**!

---

## 0. Активная полка стратегических документов (9 командных + 9 профильных чертежей; 16 закрытых планов — в `_archive/`)

### Управление, Аудит, Безопасность и Будущее (`Core Command`)
1. **[`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)** — этот диспетчер (очередь, DDL-арбитраж `0315..0374`, SSOT-владельцы, DoD).
2. **[`01_EXISTING_PLANS_PROGRESS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/01_EXISTING_PLANS_PROGRESS_AUDIT.md)** — инструментальный аудит реального среза (`2026-12-15`: `HEAD = 341e5b6d8b`, `323/324` табл., `0` `bigint mode:"number"`, `0` `x!`, `scripts/ 201/205`, `TOTAL DEBT = 4 340` в `HEAD` / `4 037` с `H-4` на диске).
3. **[`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md)** — **главная стратегия будущего**: `PILOT-0` (Detox + Live Mines + Deploy РФ + 5 клиник) → ROI-ядро `Horizon v3` → **`Horizon v4` (`V4-1..V4-8`, `DDL 0347..0354`)**.
4. **[`05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md)** — **40+ слепых зон и скользких мест** (`BE-01..11`, `INFRA-01..02`, `I18N-01..12`; `W15` `mode:"number"` и `CASCADE`, `MINE-37/38/39/42` закрыты в `main`; открыты RAM Control Plane `H-55`, `offloadResearchTask` `H-56`, `MINE-45..47`).
- **`05C` Топология Маршрутов (`494` сирот, `16` `fetch(url)`, `324` дублей):** [`05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md) (`H-57A ✅`, `H-57B ч.1-3a ✅` `-72` алиаса; открыты `H-57B ч.3b`, `H-57C`, `H-57D`).
6. **[`06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md)** — **Боевой Runbook деплоя РФ за `<= 25 000 ₽/мес`** (2-узловая архитектура `Selectel/YC`, DNS/Plex-Direct, EV `.exe` Canary, Runbook «Суббота 10:00») + **6 готовых инженерных P0-контрактов** (`ChairsideSessionBarrier`, аудит `ON DELETE CASCADE`, `DiskSpaceSentinel`, `Outbox Upcasters`, `FDI/Universal` в голосе + `Structured ApiError`, и план первого экспорта **`KZ за 30 дней`**).
7. **[`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md)** + **[`07B`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md)** — **Полная обойма Zero-Guessing карточек (`H-1..H-68`)** без коллизий ID (`H-63` SSOT денег `21` файл, `H-64` P0 `BigInt` JSON `preSerialization` + 5 API/8 Radiology регрессий, `H-65..H-68` перенумерованные Omni-Offline хвосты из `07B`).
8. **[`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md)** — **Генеральный 67-Волновой План к Релизу (`08A..08P`, 16 томов)** + [`05B`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md): `08A..08D` (`W01–W42`), `08E..08M`, **`08N`** (Electron LAN/Warm Standby), **`08O`** (Omni-Offline 5 платформ), **`08P`** (`W66–W67`, `H-47..H-48`).
9. **[`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md)** — живой Red-Team реестр **`47` системных мин (`MINE-01..47`)** со статусом `✅ DEFUSED` vs `🔴 ARMED` на `15.12`.
10. **[`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md)** — оперативные `🔒` Claim-замки и трекер метрик гнили.

### Открытые боевые чертежи `Horizon v3` (9 профильных чертежей)

> ⚠️ **Сверка DDL (2026-12-15):** номера миграций внутри самих чертежей исторические. Действует ТОЛЬКО таблица §1.2 ниже: `HYB-05` → `0345 ✅`, `H-54` → `0346 ✅`, `W33–W37 (H-19) + MA-3` → **`0374`**, `O1–O6` / Lab OS / Franchise / `P3–P5` → `0357–0360`, `I3–I5` (`INTL`) — без собственного слота (база `0343` уже в `main`), Platform `P1–P2` — Zero-PHI `dente_control_plane` (вне `apps/api/drizzle/`).

10. **[`CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md)** — живой хвост `V2–V5`: `relay.dentecrm.ru` Sealed AI Gateway + `ModelManifestV2` CDN + нативный `sherpa-onnx`/`whisper-cli` + UI `photo_triage_vision` + `Apache-2.0 D-FINE`.
11. **[`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md)** — `HYB-01..04` ✅ `d106d7b345`; открыты `HYB-05..06` (`DDL 0345` вместе с `W21`): Pre-Login Шаг 0, `https://dente.local:4443`, `Warm LAN Standby`, UI `0334` Leases/Escrow, `lz4` & Cold Media Offload.
12. **[`UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md)** — `UK-2, UK-4, UK-5` (добив `2 776 → 0` сырых контролов в `check:ui-purity`).
13. **[`CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md)** — `O1–O6` (`DDL 0357–0360`, перенос с исторических `0336..0339`): Live Chairside Nervous System, `Delay Ripple`, `₽/кресло-час`, 60д Cashflow, Off-Peak Yield, Retention Radar, Smile Passport, Local Ark.
14. **[`AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AESTHETIC_ORTHO_PERIO_AND_VISUAL_CASE_ACCEPTANCE_BLUEPRINT.md)** — `V3-A1..A4` (`DDL 0340` — **✅ IN MAIN `d1d34f61fc`**).
15. **[`DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md)** — `V3-LAB` + `V3-FRANCHISE` (монотонные слоты `0358..0359`).
16. **[`AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md)** — `MA-3` (**`DDL 0374`** вместе с `H-19`, перенесено с `0346`, отданного `H-54`; зональный UI + дакинг + `Mic-Lock`).
17. **[`GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md)** — `I3–I5` (база `INTL-01` уже в `main` через `DDL 0343` / `W17`; СНГ/MENA/EU-расширения — без отдельного слота до нового арбитража).
18. **[`PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md)** — `P1–P2` (Zero-PHI `dente_control_plane`) + `P3–P5` (`DDL 0357–0360`).
19. **[`08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md)** — **`W66–W67` (`H-47..H-48`, `DDL 0372–0373`)**: потоковый авто-подхват КТ/Рентгенов (`Watch Folder` + `.zip/.7z/.rar` + RVG), `MatchConfidenceEngine`, `Unmatched Radiology Inbox` и единый Ролевой Центр Задач Клиники (`12` ролей + `solo_doctor`, Auto-Resolve & End-of-Shift Sweep).

---

## 1. Единый монотонный арбитражный реестр DDL (`PG18 FORCE RLS`, `0000` + `0315..0373`)

> **Жёсткий закон против коллизий (`MINE-01`):** актуальная вершина в `apps/api/drizzle/` в `main` = **`0347`** (`payroll_statement_carry_over_columns`, `902a229f`), в ветке `task/f15-0348-check-r22-KhrhnvS9` добавлена **`0348`** (`F15`, `5d5ee595`, squash-PR). **ЗАПРЕЩЕНО вставлять новые миграции с номерами `<= 0346`** (`0336..0339` исторически пропущены и перенесены на монотонную вершину `0357..0360`, чтобы не ломать порядок Drizzle `_journal.json`!). Любой новый SQL-файл обязан брать **строго свой номер (`>= 0347`)** из таблицы ниже и проходить `npm run check:migration-drift` (`0` drift).

### 1.1. Уже в `HEAD` (`0000` + `0315..0335` + `0340..0346`, `0` drift)
- **`0000`** (`ROT-014` baseline) | **`0315..0335`** (`B8..V3-3D`) | **`0340..0344`** (`V3-A1..A4`, `W15/DB-01`, `W16`, `W17`, `W18`) | **`0345`** (`✅ APPLIED bb4a54e09a` — `W21` + `HYB-05`: `sync_tombstones`, `migration_media_backfill_queue`, `sync_device_watermarks`, `lz4`, soft-cancel, `PgOfflineReconcilerStore`, `TempIdResolver`) | **`0346`** (`✅ APPLIED bb4a54e09a` — `H-54`/`W15`: `189` FK `CASCADE→RESTRICT` + `// SAFE CASCADE:` AST-гейт).

### 1.2. Строго монотонная очередь миграций (`0341..0373`)
| Слот | Волна | Статус (`14.12`) | Основные таблицы / изменения (`FORCE RLS` + `uuidv7()` + `*Kopecks BIGINT`) |
|---|---|---|---|
| **`0341`** | `W15` (`DB-01`) | **✅ DONE (`5cc4dfe7` + `342ae9b425` `H-53` + `bb4a54e09a` `H-54`)** | `restrict_fk_finance_clinical`: `38→0` в 13 схемах + добито в `H-53` (`243→0` `bigint mode:"number"`) и `H-54` (`DDL 0346`, `189` FK `CASCADE→RESTRICT`)! *(Следствие `H-53`: закрыть `MINE-46` — глобальный `preSerialization` для `BigInt` в Fastify, иначе `500` на `/api/portal/me`!)* |
| **`0342`** | `W16` | **✅ DONE (`5cc4dfe7`)** | `normalize_text_dates_and_tz`: `31→0` `TEXT`-дат (`30 DATE` + `1 TIMESTAMPTZ`) + `dente_date_iso_immutable` GIN + VIEW + `clinicTime.ts` + `check:backend-rot=0` |
| **`0343`** | `W17` (`H-13`) | **✅ DONE (`W17+W09`)** | `i18n_currency_and_cis_profiles`: `country_code`, 6 валют (`RUB..KGS`), `translations JSONB`, `country_fiscal_codes` (17-зн. ИКПУ РУз + КНД 1151156 Код 1/2, `FORCE RLS`, `RESTRICT`) |
| **`0344`** | `W18` | **✅ DONE (`6f4148b65e`)** | `fiscal_saga_clearing_and_acquiring`: `fiscal_saga_jobs`, `interbranch_clearing_entries`, `acquiring_reconcile_*` + Hamilton 2FP + Billing UI (`2× flash ACCEPT`) |
| **`0345`** | `W21` (`H-15`) + `HYB-05` | **✅ DONE (`bb4a54e09a`)** | `sync_outbox_tombstones_and_backfill`: `sync_tombstones`, `migration_media_backfill_queue`, `sync_device_watermarks`, `HYB-05` `lz4` + `syncEngine` pull + `TempIdResolver` + `PgOfflineReconcilerStore` + снос физического `tx.delete` (`MINE-39`) |
| **`0346`** | `W15` (`H-54`, `MINE-40A`) | **✅ DONE (`bb4a54e09a`)** | `restrict_remaining_clinical_finance_fk`: `189` FK (`237→48` с `44 // SAFE CASCADE:` + `4 sync.ts`) переведены на `RESTRICT` + AST-гейт + 203 `pg_constraint` `confdeltype='r'` (`05B` §1.2) |
| **`0347`** | (вне реестра; занята до реслота) | **✅ APPLIED в main (`902a229f`)** | `payroll_statement_carry_over_columns`: `labor_code_137_deferred_kop` + `negative_carry_over_kop` (ТК РФ ст. 137, перенос долга по закрытым ведомостям) |
| **`0348`** | `F15` (CHECK-CONSTRAINTS R22 + LG-1) | **✅ DONE (`5d5ee595`, squash-PR)** | `money_check_violations`: 17 CHECK-бэкстопов `>= 0` на наличные (`cash_boxes`, `cash_operations`, `cash_box_shifts`, `patient_bonus_balances`, `installment_contracts`), все **NOT VALID** + эскалация нарушителей в `money_check_violations_0348` (SET LOCAL `app.superuser_bypass` против FORCE-RLS-слепоты), VALIDATE — runbook оператора; замеры 0→17 констрейнтов, минус-вставка ДО persist/ПОСЛЕ reject |
| **`след. свободный`** | `W38` (реслот с `0347–0348`) | ⏳ OPEN — нужен ре-арбитраж номера L1 | `v4_case_coordinator_cadence` + `v4_slot_gap_filler_claims` (`SKIP LOCKED`) — оба слота `0347/0348` заняты до этой строки; W38 берёт первый свободный монотонный номер поверх вершины |
| **`0349–0350`** | `W39` | ⏳ OPEN | `v4_longitudinal_perio_endo` (PG-триггер неизменяемости) + `v4_radiology_comparison_pairs` |
| **`0349` (фиксер-волна)** | R22 P1 | 🔒 IN PROGRESS (`F42`) | `fk_indexes`: 73 `CREATE INDEX` на FK-колонки горячих целей (patients/clinics/visits/users/payments), каталог-верифицировано против `pg_index` (дубли исключены). Строго после merge `0348` (F15). Заложено в `apps/api/drizzle/_staged/0349_fk_indexes.staged.sql`. |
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
1. Взять первый `⏳ OPEN` слот своей волны из §1.2; **номер `<= 0346` запрещён** (вершина в `main` = `0346`).
2. Отметить `🔒` в этой таблице и в `SYSTEMIC_ROT_RATCHET.md` в том же коммите, что и SQL.
3. `npm run db:migrate` ×2 (идемпотентность) → `npm run check:migration-drift` = `0` → коммит `--only` вместе с `meta/_journal.json`.
4. Если волна отменена — слот не переиспользуется молча: пометить `❌ VOID` и сдвинуть очередь явно.

### 1.4. Отдельная Zero-PHI БД `dente_control_plane` (ВНЕ `apps/api/drizzle/`!)
- Хранит глобальные реестры без единого байта ПДн пациентов (`0 PHI at rest`, подробная SQL-схема в томе [`08L`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08L_SAAS_CONTROL_PLANE_LICENSING_PARTNER_REVSHARE_AND_CHAIRSIDE_TABLET_OS.md)): `cp_tenants`, `cp_plans`, `cp_subscriptions`, `cp_invoices`, `cp_license_tokens` (`LicenseTokenV2` Ed25519), `cp_partners`, `cp_partner_ledger`, `clinic_mobile_apps_global`, `fleet_nodes_global`, `website_checkout_orders`, `legal_dpa_acceptances`, `ai_model_manifest_releases` (`ModelManifestV2`), `lab_os_*_global`, `franchise_*_global`, `cell_shards`, `tenant_cell_directory`, `support_triage_tickets`.

---

## 2. Актуальная последовательность исполнения (`2026-12-15 → 2028`)

```mermaid
flowchart TD
  L1["ШАГ 0 (P0 сейчас): MINE-46 (H-64) и H-4 уже закрыты в main (85d22be040, 28a065266d); закоммитить готовое на диске H-59, пересобрать OpenAPI и закрыть 5 паузнутых Hydrogen (W12C, H-18, H-60, W23-G, W23-H)"]
  A["ЭШЕЛОН A — PILOT-0: H-63 (SSOT денег 21 файл), H-55/H-56 (Неон Control Plane + LLM offload), H-12 (W13+W14), H-28, H-49 P3, H-52 (S3 proofs), H-57B ч.2..D, W30 70-Screen E2E, W31 15 DoD + 5 пилотных клиник"]
  B1["ЭШЕЛОН B1 (ROI): H-65..H-68 (Omni-Offline хвосты 07B), W61–W65 конкурентный рывок (0356, 0361–0363), H-38..H-46 (0364–0371), H-47..H-48 (0372–0373)"]
  B2["ЭШЕЛОН B2 (Рост): W33–W37 + MA-3 (0374), O1–O6 + Lab OS + Franchise (0357–0360)"]
  B3["ЭШЕЛОН B3 (Масштаб): Platform P1–P2 (dente_control_plane) + P3–P5 (0357–0360), W58–W60"]
  C["ЭШЕЛОН C — HORIZON v4 (2027–2028): V4-1 L0 Support -> V4-2 Eval Flywheel -> V4-3 Supply -> V4-4 DMS -> V4-5 Oral Twin -> V4-6 РУ РЗН -> V4-7 SDK -> V4-8 CFO"]

  L1 --> A --> B1 --> B2 --> B3 --> C
```

### Оперативный 6-слотовый конвейер (`2026-12-15`, `Disjoint File Scopes`)

| Слот | Замок | Скоуп | Следующий шаг |
|---|---|---|---|
| 1 | *(закрыт `bb4a54e09a`)* `Neon-OmniOffline-W21` (`834b22a9`) | `0345`, `services/sync/**`, `services/offline/**`, `07B_*`, `08O_*` | **✅ DONE (`bb4a54e09a`)** |
| 2 | *(закрыт `da193a2d02`)* `Neon-DeepMines` | `MINE-37/38/42`, `speech*`, `mdlp`, `05B_*` | **✅ DONE (`da193a2d02`)** |
| 3 | *(закрыт `aab11ed8ac`)* `Neon-ElectronLanMobile` | `electron/**`, `:4443`, `Warm Standby`, `08N_*` | **✅ DONE (`aab11ed8ac`)** |
| ⏸️ | **В `origin/main` (`341e5b6d8b`):** `W21/0345`, `H-54/0346`, `H-53 A..D`, `H-5A+B`, `H-2/W02`, `H-7..H-10`, `W07R`, `W11-Radiology`, `W12A/B2/D`, `W18/0344`, `H-17 W23-A..F`, `H-49 P1+P2`, `H-42`, `H-50` (`MINE-42`), `H-51`, `H-57A/B1`, `H-58B`, `H-61`, `H-62`. **Готово на диске (ожидают коммита L1):** `H-59` (`installer/windows/**`, 1 фикс `test-source-grep`), `H-4` (`7cc8dea3`, `46` файлов). **На паузе квоты 429 (НЕ будить без команды):** `W12C` (`6bf1d34a`), `H-18` (`cfc5b849`), `H-60` (`8044aba6`), `W23-G` (`52909d7b`), `W23-H` (`20bdd9eb`). | 5 Hydrogen-слотов на паузе `429` (`Disjoint Stop-Zones` сохранять неприкосновенными!) | **Приоритет Неон/L1:** (1) ~~`H-64`~~ ✅ (`MINE-46`, `85d22be040`); (2) Докоммитить `H-59` + `openapi:generate` (`H-4` ✅ `28a065266d`); (3) **`H-63`** (`MINE-45` SSOT денег `21` файл); (4) Неон-задачи **`H-55`** (PG18 `apps/control-plane/`) & **`H-56`** (реальный LLM `offloadResearchTask`). |

**Очередь на свободные слоты (`0` DDL сначала → `0347+` строго по 1 DDL-слоту):** ~~`H-64`~~ ✅ (`85d22be040`) → ~~`H-63`~~ ✅ (`b588315fba`) → **`H-55` / `H-56`** (строго Неон) → `H-12` (`W13+W14`) → ~~`H-28`~~ ✅ → `H-49 P3` (в работе) → `H-52` (`.gitignore`/S3 `docs/proofs`) → `H-57B ч.3b/4a/4b/C/D` (`494→0` сирот / `324→<=30` дублей) → **`H-69` (`W68` `DenteApiContainer` + финал `05C`)** → **`H-70` (`W69` Единый URL/Deep-Link кодек + `AddressDto`/`ClinicAddressField`)** → **`H-71` (`W70` Выдрочка 9 модулей до планки `08K` + сквозные связи)** → `H-65..H-68` (Omni-Offline хвосты `07B`) → DDL-волны `0347..0374` (`H-20`, `H-34..H-48`, `H-19+MA-3`).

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
- **Control Plane (`Zero-PHI`):** `apps/control-plane/` **существует в HEAD** (проверено 2026-12-15 аудитом; прежняя строка «пока НЕ создан» устарела), подключён через `apps/cloud-relay` (`saasBillingService`), PG-пул fail-closed. НО деплой его не собирает: RF-прод compose целит в `deploy/services/cloud-relay` (туннель `server.js`) — см. ROT-024 в `SYSTEMIC_ROT_RATCHET.md`.
- **Финансы & Фискалка:** `@dental/shared/src/money.ts` (`*Kopecks BIGINT`), `mixedReceiptAllocator` (Гамильтон), `PaymentFiscalSaga` (`0333`), `Branch Offline Leases` (`0334`).

---

## 4. Правило Приёмки Каждой Волны (Anti-Paper-Done & Double Verification)

1. Живые замеры **ДО → ПОСЛЕ** (`tsc`, `check:ratchet`, `check:backend-rot` / `check:ui-purity`, `check:migration-drift`, `openapi:generate --check`, `audit:dice`).
2. Реальные 6Г-тесты против PG18 / DOM (0 `phantom-no-sut`, 0 `source-grep`, 0 пустых `catch`).
3. Для UI: `check:ui-xray` + `Tab-by-Tab` 4-State PNG (Darkroom для КЛКТ) + **Двойная Перепроверка** (критик воркера `flash` → финальный критик L1 `flash` до коммита).
4. **Anti-Loop Sync:** обновление статусов в `00_MASTER_EXECUTION_ORDER.md`, `01_EXISTING_PLANS_PROGRESS_AUDIT.md`, профильном чертеже и `SYSTEMIC_ROT_RATCHET.md` в том же коммите на `main`.
5. **Кросс-плановые инварианты `MINE-01..47`:** 0 `AGPL` весов, 0 СППВР-формулировок без РУ, 0 `1536 МБ` хардкода на 4 ГБ ПК, 0 `.ru`-TLD/Relay-URL обходов 152-ФЗ (`da193a2d02` ✅), 0 обходов `HARD_LOCK_TOOLS`, 0 `GET`-мутаций публичных ссылок, 0 мёртвых очередей `TaskQueueService` (`da193a2d02` ✅), 0 RAM-биллинга SaaS в бою (`H-55`), `0px` корпоративных модулей в `solo_doctor` (`8n`), `plan_cache_mode = force_custom_plan` + `initPlan` `FORCE RLS` под PgBouncer (`MINE-36`), **`MINE-44`**: `--live` + `android/`/`cloud-relay/` аудит до сноса маршрутов (`565 → 0`) + `typecheck:raw = 0`, **`MINE-45`**: 1 SSOT денег (`packages/shared/src/money.ts` без float `Number(bigint)/100`, 0 клонов `formatKopecks*` в `21` файле, `H-63`), **`MINE-46`**: глобальный `preSerialization` BigInt-сериализатор в Fastify против HTTP `500` на `/api/portal/me` & `/treatment-plans` (`H-64`), **`MINE-47`**: 0 дублей ID карточек `H-*` между `07` и `07B` и 0 расхождений DDL (`0346` vs `0374`).
