# 🧭 DENTE CRM — Единая Сквозная Последовательность Исполнения (`Master Sequencer v2-Horizon`)

> **Назначение:** Связать 4 стратегических плана (`BACKEND`, `FRONTEND`, `ONBOARDING_AND_SETTINGS`, `UNIVERSAL_CRM_MIGRATION`), `Visual Audit Pipeline` (~70 целей `SCREEN_TARGETS`), `Quality Ratchet (6Г / any / ui-purity)` и финальный сквош `ROT-014` в **единую непротиворечивую очередность от Эшелона 0 до Эшелона 5** — чтобы ни один узел не бросался на полпути, не возникало deadlocks между DDL-волнами и разные агенты не клонировали один и тот же компонент под разными именами.
> **Синхронизированные карты SSOT:**
> - [SYSTEMIC_ROT_RATCHET.md](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md) — живой оперативный трекер Claim-замков и счётчиков гнили
> - [BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) (`B1–B8`)
> - [FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md) (`F1–F11`)
> - [ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md) (`S1–S6`)
> - [UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md) (`M1–M6`)

---

## 1. Реестр Унифицированных Владельцев Контрактов (Single-Door SSOT Across Plans)

Чтобы исключить расхождение между документами и плодение дубликатов:

| Сущность / Контракт | Каноническое имя и место (SSOT) | Волна-владелец | Как стыкуются остальные планы |
|---|---|---|---|
| **Мастер первого запуска клиники** | **`ClinicLaunchWizard.tsx`** (`features/settings-onboarding/onboarding/`) | `S2-B` | В `F4` ссылаться строго на `ClinicLaunchWizard.tsx` (запрещён клон `RapidLaunchWizard`). Сносит `OnboardingWizardModal.tsx` (8 шагов). |
| **Реестр настроек и секций UI** | `packages/shared/src/settings/` (`143` ключа, `SETTINGS_SECTIONS`) | `S1-A` (`✅ DONE 098fabbc6c`) | `Omnibar` (`F4`/`S3`), `routeUtils` и `SettingsWorkspaceShell` (`S3-A`) читают единый `SETTINGS_REGISTRY` / `SETTINGS_SECTIONS`. |
| **Сейф секретов и `KeyRing` (`v1:<kid>:`)** | `apps/api/src/security/keyRing.ts` + `services/settings/clinicSecretVaultService.ts` | **`S1-B` (Tier 1! `✅ DONE`)** | Перенесён вперёд из `B7`, чтобы `S1-B` и `B2/B3` (эквайринг-секреты) не ждали `B7`; `B7` добавляет плановую ротацию/UI-аудит поверх готового `KeyRing`. |
| **Визард импорта из других CRM** | `MigrationWizard.tsx` (`components/settings/migrationModules/` -> далее `features/settings-onboarding/sections/data/`) | `M5` | `S4-B` встраивает точку входа Omni-Migrator 2.0 без создания второго импортера и сносит legacy `SettingsImportsTab.tsx` / `smartImports*`. |
| **UI Примитивы (15 шт.) и Графики** | `apps/web/src/components/ui/` + `ui/charts/` | `F2-B` (`✅ DONE 098fabbc6c`), `F9-A` (`✅ DONE 098fabbc6c`) | Все новые экраны `F4–F11`, `S2–S6`, `M5` строятся **только** поверх `components/ui/` (никаких новых сырых `<button>` / `<table>`). |
| **6-слойный CSS DAG** | `apps/web/src/styles/index.css` + `styles/layers/01-tokens.css` | `F2-A` (`✅ DONE 022b36e102`) | Строится **ДО** массового переноса экранов `F2-C`, чтобы legacy CSS не ломал компоненты UI Kit. |
| **Серверные API-контракты для `F1/F3/F9/F10/F11`** | `GET /api/bootstrap`, keyset `/api/patients` & `/invoices`, `409 Conflict { serverEntity, serverUpdatedAt }`, `GET /api/catalogs/*` (`ETag`), `timeseries[]`, `my-earnings?range=30d`, `/api/settings/branding`, `POST /api/pricelist/bulk-adjust` | `B2` / `B3` / `B4` / `S4` | Поддержаны на бэкенде в соответствующих волнах `B2–B4` до запуска зависимых фронтовых пакетов (`F1-C`, `F3`, `F9-B`, `F10-B`, `F11-B`). |

---

## 2. Единый График DDL-Миграций PostgreSQL 18 (После `0308`)

> **Жёсткое правило против DDL Deadlock:** Финальный сквош миграций **`ROT-014` (`0000_canonical_baseline.sql` в `B7`) НЕ блокирует Tier 1–2 разработку**, а выполняется **строго ПОСЛЕ закрытия всех структурных DDL (`0309..0314`)**! Вся команда добавляет миграции строго в отведённой последовательности:

1. **`0309_*` (`B3-B ✅ DONE`, ждёт коммит в этом проходе)**: `accounting_periods`, `payroll_clawback_adjustments`, триггер append-only `cash_operations`, FK (`payments.{parent_payment_id,invoice_id,installment_contract_id}`, `installment_contracts.invoice_id`), `fiscal_receipt_queue.client_mutation_id`, **ROT-015 Эшелон 2** (`36 *_rub -> *_kopecks BIGINT` + `DROP COLUMN *_rub`, снос `BigInt.prototype.toJSON`).
2. **`0310_*` (`S1-DDL + S1-B` — `✅ DONE`, `0310_staff_sessions_revocation_and_keyring.sql`)**: `staff_sessions` (`FORCE RLS` + отзыв сессий + `POST /api/auth/logout` + `wsBroker.disconnectUser`), `clinic_settings_v2`, `clinic_encrypted_secrets` (с `'user'` в `scope_type` для `profile.calendar.yandex_ical_token`!), `workstation_profiles`, `settings_audit_log` (не `APPEND_ONLY` из-за rollback-полей), `user_onboarding_progress` (все с `FORCE RLS`), `workstation_id` на `clinic_hardware_devices`, `is_training_sandbox`, плюс RBAC-права `system.it_admin`/`system.secrets.*`.
3. **`0311_*` (`M1-DDL 🔒 Scout M1DDL`)**: `migration_bundles`, `migration_bundle_sources`, `migration_delta_watermarks`, `migration_runs.source_money_total_kopecks BIGINT`.
4. **`0312_*` (`B4 ✅ DONE`, `0312_b4_offline_sync_changelog_and_conflicts.sql`)**: `sync_change_log (seq_id BIGSERIAL, FORCE RLS)`, `updated_at` + триггеры по 15 таблицам, `has_schedule_conflict`/`conflict_group_id` на `appointments`, `updated_at` на `patient_invoices`.
5. **`0313_*` (`B5 ✅ DONE`, `0313_b5_ai_privacy_usage_and_ops_queues.sql`)**: `ai_usage_ledger`, `proactive_clinical_alerts`, индекс `idempotency_key` в `system_background_jobs`.
6. **`0314_*` (`B7-A ✅ DONE`, `0314_b7_pg_trgm_index_cleanup_and_audit_partitioning.sql`)**: `pg_trgm` индексы на `patients`, партиционирование (9 партиций) + SHA-256 хэш-цепочка `audit_events` и `clinical_audit_logs`, обрезка лишних индексов.
7. **`0000_canonical_baseline.sql` (`B7` / `ROT-014` — РАЗБЛОКИРОВАН после `0314`!)**: однократный сквош всей созревшей схемы с архивацией `0000..0314` и `check:migration-drift = 0` как на чистой БД, так и при апгрейде.

---

## 3. Непрерывная Последовательная Очередь (Эшелон 0 → Эшелон 5)

```mermaid
flowchart TD
  E0["ЭШЕЛОН 0: Завершение текущих сдвигов + Visual Round 2 + 70-Screen X-Ray"]
  E1A["ЭШЕЛОН 1A (Фундамент): B2.2 + B3-B + S1-B + M1-DDL/Routes + F2-A (CSS DAG) + F1-B/C"]
  E1B["ЭШЕЛОН 1B (Примитивы): F2-C Срез 1 -> 2 -> 3 + 4-State Proof на КАЖДОМ шаге"]
  E2["ЭШЕЛОН 2 (Tier 2 Поток): F3 + B4/B5 + S2/F4 + F5 + S3/S4 + M2->M5 + F9-B + F10 + F11"]
  E3["ЭШЕЛОН 3 (Платформы): B6 (.exe) + S5 (Electron IPC & HIG) + F6 (.apk & Tablet)"]
  E4["ЭШЕЛОН 4 (Scale & Squash): B7 (pg_trgm, Media DR, ROT-014 Squash) + M6 (100K) + S6 (IT-Admin)"]
  E5["ЭШЕЛОН 5 (Иммунитет & Релиз): F7/F8 (70-Screen E2E, Burn-Down) + B8 (Cloud Relay, OpenAPI)"]

  E0 --> E1A --> E1B --> E2 --> E4 --> E5
  E1A --> E3 --> E5
```

### ЭШЕЛОН 0 — Закрыть начатое прямо сейчас (0 брошенных полумер)
- Завершить стартовый Эшелон 0: ✅ `M1-A` (`66b6b9ca18`), ✅ `B1 DR` (`66b6b9ca18`), ✅ `F9-A` & `F1-A` & `F2-B` & `S1-A` (`098fabbc6c`), ✅ `F2-A` (`022b36e102`), ✅ `B3-A`, ✅ `B2-A` & `B2-B Batch 1-4` non-cashbox (`99ffcaf783`), ✅ `Sapper-PreCommit` `check:backend-rot = 0/19` (`626b19533f`), ✅ `Sapper-Tests-6G-BatchE` (`626b19533f`), ✅ `Cleaner + Batch2` (`843a3ed4de`, `e34eb4378c`, `88931b3047`, `df636eaafb`, `test-phantom-no-sut: 299 -> 49`); в работе — `Sapper-List4 (ApiAndShared + WebTailAndCombat)` до `0` List 4.
- ✅ Починен битый путь `FinanceView.tsx` в `scripts/smoke-workspace-shell-source.mjs` (`Exit Code 0`).
- **✅ Visual Audit Round 2 (`001..008`) & Расширение на ALL 70 `SCREEN_TARGETS`:**
  - Round 2 (`001..008`, `32/32` PNG Light/Dark × Desktop/Mobile, `blank=0, dup=0, failed=0`, `ovf=0px`): `verify_round_diff --prev 1 --curr 2` → **38 улучшений, 59 регрессий, 76 остаточных DOM-сигналов**; 9-осевая критика → **`95/101` дефектов R1 закрыты**, `6` `REOPENED` + `33` `OPEN` (`39` активных по `001..008`: `P0:4, P1:13, P2:13, P3:9`, см. [ROUND_2_REPORT.md](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/ROUND_2_REPORT.md)).
  - Полный 70-Screen DOM X-Ray (`check:ui-xray --all`, **`70/70` целей / `276/276` кадров**): **`1/70` цель полностью зелёная** (`081 PatientCabinetPortal`), **`23/276` зелёных кадров / `253/276` с блокерами**; `236` уникальных дефектов по целям `009..093` внесены в [`DEFECT_LEDGER.json`](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/DEFECT_LEDGER.json) (`VAP-XRAY-0001..0236`) и привязаны к `F2-C` / `F9-B` / `F10-B` / `F11-A/B`.

### ЭШЕЛОН 1 — Несущий каркас (Tier 1, до фичевых волн и до DDL-сквоша)
1. **Бэкенд:**
   - ✅ **`B2 Phase 2` + `B3-B RouteFactoriesFinals` (`✅ DONE`, `2026-12-02`):** `check:route-factories` выведен в **0** по всему `apps/api/src/routes/**` (`1064` файлов, `1408` фабрик [`Query=230, Mutation=245, Stream=726, Public=176, Webhook=31`]; `rawHttpRoutes 340→4` [только WS upgrade в `speechLive.ts`/`websocket.ts`], `tenantTxSelfManaged 179→0`, `permission:"public" 651→82→0`, `withTenantCtx 234→40→0`, `accessGuard 305→36→0`), удалён `LegacyPublicStreamPermission` в `core/routeFactories.ts` (сервер готов к выключению глобального `onRoute`), Boy-Scout чистка `unvalidated_req_input_cast 74→69/85` и `drizzle_for_update_without_order 212→209/212`, `check:doors = 0`, `check:encoding = 0`, `check:ratchet -- --no-tighten = EXIT 0 [9936]`, `audit:dice --strict --seed 20261202 = 200/200`, PG18 `214/214 PASS` (вкл. `waveB2B3BRouteFactoriesFinals 5/5`); далее — додобавить API-эндпоинты `F1/F3` (`/api/bootstrap`, keyset `/patients` & `/invoices`, `ETag /api/catalogs/*`, `409 Conflict`).
   - Добить **`B3-B` (`✅ DONE`)** (`DDL 0309` на живом PG18, `check:migration-drift = 0` [`198/2838/49`], `ROT-015` Эшелон 2 до `0 *_rub` в БД, вкл. читатели `commerceMl/*`, `accounting_periods` + `409 AccountingPeriodClosed`, append-only `cash_operations`, `LedgerIntegrityReconciler` 7 инвариантов, вынос `BigInt.prototype.toJSON` -> `safeJson.ts`, `timeseries[]` & `my-earnings?range=30d` для `F9-B`).
   - Добить **`S1-DDL + S1-B` (`✅ DONE`)** (`DDL 0310_staff_sessions_revocation_and_keyring.sql` на живом PG18, `check:migration-drift = 0` [`204/2940/49`], `staff_sessions` + `POST /api/auth/logout` + `wsBroker.disconnectUser`, `KeyRing v1:<kid>:...`, `ClinicSecretVaultService`, `permissionMatrix.ts` +3 роли/права `system.*`, 4-скоуповый каскад и 1-клик rollback) + **`M1-DDL + M1-Routes` (`✅ DONE`)** (`DDL 0311_omni_migrator_v2_bundles.sql` на живом PG18, `check:migration-drift = 0` [`207/2988/49`], `backupSchemaParity 3/3 PASS`, D-05/D-16 Multi-Table Bundle & Delta Watermark Engine, `0` `accessGuard`/`permission:"public"` в `routes/migration*`, `waveM1BundlesAndDelta.test.ts 5/5 PASS`).
2. **Фронтенд (строгий порядок без CSS-конфликтов):**
   - ✅ **`F2-A` (`022b36e102`)** (6-слойный `styles/index.css`, 1 `01-tokens.css`, снос 30 CSS-импортов и 8 клонов стилей) + ✅ **`F1-B`** (1 `ModalOrchestrator` с `Max Depth = 1`/`draftResetNonce` + снос 5 хостов [`022b36e102`] + `79 → 0` селекторов Zustand + `83 → 0` prod `dente*` событий → `clinicEventBus` + 4-State PNG) + ✅ **`F1-C` (`6efc5d7477`)** (1 Outbox v5 + `ConflictResolutionSheet` + 8 PNG 4-State Proof).
   - **`F2-C` (`Scout Срез 1 ✅ DONE`, `Срез 1 ✅ DONE`, `Срез 2 ✅ DONE`, `Срез 3 ✅ DONE`, `Срез 4 ✅ DONE`):** перевод `6 201` сырых `<button>` и `99` `<table>` (Срез 1 завершён: `Inventory`, `SanPin`, `Documents`, `Lab`, `Copilot/Shell`, `SLICE1_TSC=0`, `1035/1035` тестов, `20` 4-State PNG в `docs/proofs/f2c-slice1/`; Срез 2 завершён: `Analytics`, `Payroll/Wallet`, `Billing/FinanceView`, `Catalog/MDLP/CRM`, `Schedule clipboard/confirmations/freedSlots/roster` переведены на `DenteVirtualTable`/`DenteButton`/`DenteMoney`/`DenteSegmented` со сносом 13 дублей 2FP, выжиганием `denteAdminSecret` в МДЛП и 16 живыми 4-State PNG в `docs/proofs/f2c-slice2/`; Срез 3 завершён: `Clinical`, `Demo`, `Odontogram`, `Patients`, `Radiology`, `Settings`, `Shift`, `Visit`, `Communications` + `Presence` — **`1093` кнопок в `451` файле** на `<DenteButton leftIcon/rightIcon>`, `32/32 PNG ACCEPT`, `apps/web tsc = 0`, **`2349+` тестов PASS**; Срез 4 завершён: 35 доменов включая `orthodontics`/`surgery`/`perio`/`endo`/`hygiene`/`cashbox`/`booking`/`portal`/`recalls`/`warranty`/`prescriptions`/`pages/*` [`196` файлов + `36` 4-State PNG в `docs/proofs/f2c-slice4/`], `check:ui-purity/buttons/css-tokens/react-hooks/ratchet = PASS`, `2069/2069` + `33/33` тестов; в Срезе 1 доказано `926` кнопок и `28` таблиц) по **всем ~70 экранам** на `DenteButton`, `DenteMoney`, `DenteVirtualTable`, `ResponsiveModalSurface`, `DenteEmptyState` с обязательной затяжкой `--ratchet` до `0` и **4-State PNG + `check:ui-xray` на каждом шаге**!

### ЭШЕЛОН 2 — Продуктовая система, Комплаенс 152-ФЗ, Настройки и Мигратор (Tier 2)
- Параллельно поверх закрытого Эшелона 1:
  - Бэкенд: ✅ **`B5`** (`AiPrivacyFirewall` 152-ФЗ, `ai_usage_ledger`, `OutboundCircuitBreaker`, единый DLQ, `DDL 0313`) + ✅ **`B4`** (`sync_change_log`, HLC, 1 CRDT, `LISTEN/NOTIFY`, `DDL 0312`) + ✅ **`L1 MedLegal Shield`** (`pepOtpCore.ts` ПЭП SMS через `communication_outbox` + `429` лимит, `consents` РФ-каналы `sms/telegram/vk/max` + `/public/consents/send-otp`, ПП РФ № 659 / п. 7.4 63-ФЗ / п. 5.3 ЗоЗПП + 156-ФЗ / ст. 10.1 152-ФЗ, `scope: "service"` реколлы, гарантии без CAD/CAM-заглушек + `409`, КНД 1151156 ч/б 2-стр. без моков и `UTF-8`/`windows-1251`; `126/126 PASS`).
  - Фронт: **`F3`** (разрыв `7.9 МБ`, `@tanstack/react-virtual`, освобождение `WebGL/BlobURL`) → **`S2` (`S2-A ✅ DONE`, `S2-B` ждёт `F2-C`) + `F4`** (`ClinicLaunchWizard.tsx`, 12 ролевых туров, `HotkeyScopeRegistry`, пакетные операции) → **`F5`** (`DentaAssistantDrawer` + `AmbientVisitBar`) → **`S3` + `S4`** (`SettingsWorkspaceShell`, `652 → ~105` файлов, 10 живых тестеров) → **✅ `M2` (`✅ DONE`: 16 CRM + FK Graph + 3-ур. LLM + квиз + конвертер формул) → ✅ `M3` (`✅ DONE`: 14 загрузчиков + `sp` + `linkResolver` + `rublesToKopecks` + 8-инв. `reconcile` + `deltaCutover` + откат `110→10`) → ✅ `M4` (`✅ DONE`: 5 Electron IPC + `sqlReadOnlyGuard` + 5 DB/1C + 5 Cloud API `cursor.json`/NDJSON/429/Renovatio + DICOM-скан + `ingest-stream`, `45/45` Electron & `149/149` Migration PASS) → `M5`** (`MigrationWizard 2.0` + снос legacy `smartImports*`) → **`F9-B`** (живые графики) → **`F10-A/B`** (`Visual Craft`, `<ClinicBrandingProvider>`, `PatientShowcaseStudio`) → **`F11-A/B/C`** (`Print Kit A4`, Darkroom `2×1`, 3-кол. чат, Kanban, Delight Layer).

### ЭШЕЛОН 3 — Нативные клиенты `.exe` & `.apk` (Изолированный контур `electron/` и `android/`)
- **✅ `B6` (`✅ DONE`, `2026-12-02`, `Horizon-B6-ElectronDesktopAndDpapi`)** (`stage-desktop-resources.mjs`, `desktopSecretVault.cjs` DPAPI, `pg18ProcessManager.cjs` + `embeddedServerSupervisor.cjs` `45_000ms` + `dente-hdd.conf` 4 ГБ/HDD + `dente:startup-progress`, `autoBackupVaultRunner.cjs`, `windowLifecycleAndUpdater.cjs` + `main.cjs` пре-бэкап/остановка/откат и `--disable-gpu`; `39/39` Electron тестов PASS; удаление `embedded-postgres` из корневого `package.json` оставлено L1 из-за стоп-зоны и `scripts/*-db.mjs`) + **✅ `H1+H2` (`✅ DONE`, `03.12.2026`, `Horizon-H1H2-DicomScpKktSbpAndHardwareBridges`, `49` файлов)**: ФФД 1.2 тег 1055 (`esxn=16, psn=32`), НДС 5%/7%, АТОЛ ДТО 10 (`POST/GET /api/v2/requests`), Штрих-М `CP1251`+`ENQ/NAK/ACK`, реальные `spawn`/INI рентген-мосты (VDDS/SLIDA/Vatech/Planmeca/Carestream/MyRay/Genoray/Digora), Win32 RAW ESC/POS & USB VID/PID, `routes/hardware.ts` & `dicomReceiverRoutes.ts` (`routeFactories` + допуск `ProgramData`/`Program Files` без UNC), DICOM SCP `socket.pause()`+`WriteStream` Part 10+MWL `C-FIND`, `studyIngestCore` вне PG TX (`copyConcurrency=1`), честный СБП (`501 SbpNotConfiguredError` в прод без провайдера) & `SberbankClient` через `ClinicSecretVaultService`; `129/129` тестов PASS (`64+26` API/shared + `39` Electron), `check:{route-factories,backend-rot,ratchet,encoding}` & `audit:dice` PASS + **`S5`** (**`S5-A ✅ DONE`**: 12+5/12+5 IPC каналов `preload`⇄`ipcHandlers` + снос SVG-заглушек и симуляции `launchCliBridge` + `workstationId` в `routes/hardware.ts` & `useHardwareSettings.ts` + `.low-spec-mode`; **`S5-B`** Mobile HIG в 9 разделах Настроек ждёт `S3`) + **`✅ F6` (`✅ DONE`, `121953f7fa`, `03.12.2026`, `Single-Git-Writer L1` — в т.ч. `Fixer-F6` 9/9 QA + `publicAssetsRoutes` + `ChairsidePhotoQrBridgeModal`)** (APK диета `474.67 МБ → 8.81 МБ APK-deflate / 36.32 МБ raw`, `public/ 439.10 → 1.53 МБ`, Capacitor v8 9 плагинов + `cap sync android`, `network_security_config.xml`, Tablet Chairside `768–1180px` + `TabletPatientHandoffOverlay`, `PublicPortalSurfaceContainer` `18.9 КБ` gz, 20 PNG пруфов `docs/proofs/f6-apk-tablet/`).

### ЭШЕЛОН 4 — Масштабирование, SecOps и Итоговый Сквош DDL (`ROT-014`)
- **`B7` (`✅ DONE`, `03.12.2026`):** `B7-A` (`DDL 0314` `pg_trgm` + квартальные партиции/SHA-256 hash-chain `audit_events` & `clinical_audit_logs` + keyset + `dbTelemetry` + `tenantIterator`) + `B7-B` (`Media Vault DR` + `KeyRing kid` + `publicTokenResolver` [`102→35`] + `ServerHealthWatchdog` 8 очередей + `Diagnostics ZIP`) + **`ROT-014 ✅ DONE`** (`303` SQL → `1` `0000_canonical_baseline.sql` + `302` в `drizzle/_archive/`, `SQUASHED_THRESHOLD=314`, Dual-Mode `migrate.ts`, `duplicateDdlDebt: 8→0`, `check:migration-drift = 0`, `waveB7CanonicalSquashRot014 8/8 PASS`) + **`M6` (`✅ DONE`, `03.12.2026`)** (`100K Bench` за `37.65s`, пик RSS `406.7 МБ` под `--max-old-space-size=1536`, `deltaKopecks = 0`, `perRowLlmCalls = 0`, DICOM/фотопротокол инджест, `386/386` тестов PASS). **Следующий шаг Эшелона 4:** **`S6`** (`IT-Admin & Pro Console`, Branch Clone, 6 E2E).

### ЭШЕЛОН 5 — Финальный Иммунитет, Burn-Down 0 и Релиз 1.0+ / v2
- **`F7` + `F8`**: единый `visual-harness.mjs` по всем ~70 целям `SCREEN_TARGETS`, 10+ золотых E2E на PG18, снос 1 047 ручных скриптов, дожиг оставшихся 6Г/долгов до 0, финальный прогон всех 15 DoD-гейтов + `?perf_tier=potato`.
- **`B8`** (`CloudRelay` + SAX `commerceMl` + OpenAPI 3.1 SDK **`✅ DONE`**; `DDL 0315` `DmsClaimsRegistry` + `LicensingService` Ed25519 Grace Period **`✅ DONE`**; **`B8-Part3` ✅ DONE**: физически удалено **`211`** legacy `/api/v1/X <-> /api/X` дублей + перегенерирован OpenAPI 3.1 SDK [`1304` ops / `1107` paths / `0` warnings, остаток `3` дубля в активном `apps/web/src`]).

---

## 4. Правило приёмки каждого шага (Anti-Half-Assed Gate)
Ни одна волна не переводится в `✅ DONE`, пока не закрыты все 4 пункта:
1. Реальные замеры **ДО → ПОСЛЕ** (`tsc`, `check:ratchet`, `check:route-factories` / `check:ui-purity`, `audit:dice`, размер бандла/RAM).
2. Живые 6Г-тесты против реального PG18 / DOM (0 `phantom-no-sut`, 0 `source-grep`).
3. Для любых UI-правок: живой `check:ui-xray` + свежие 4-State PNG (`1440×900` & `390×844` Light/Dark), лично отсмотренные через `read_file` **после финального редактирования**.
4. Синхронизация статусов и обнаруженных деталей сразу в трёх местах: этот файл (`00_MASTER_EXECUTION_ORDER.md`) + профильный `v2-horizon/*.md` + `SYSTEMIC_ROT_RATCHET.md`, и пофайловый коммит на `main`.
