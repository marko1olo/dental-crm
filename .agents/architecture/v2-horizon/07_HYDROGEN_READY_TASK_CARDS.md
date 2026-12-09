# ⚡ DENTE CRM — Готовые Карточки Задач для Субагентов уровня Hydrogen (`Zero-Guessing Execution Cards`)

> **Дата:** `2026-12-10` | **Назначение:** Когда архитектуру уже спроектировали Неоны, **Гидрогены (`Medium`)** выполняют задачи быстро и без брака, **если** у задачи есть: (1) точные пути файлов и DDL-слот, (2) чёткая граница стоп-зон, (3) готовый список инвариантов и (4) конкретные команды/тесты приёмки.
> Этот файл — готовая «обойма» промптов-карточек для следующих волн, чтобы Гидрогены не угадывали архитектуру и не плодили `test-phantom-no-sut`.

---

## Как запускать Гидрогенов, чтобы они не косячили (Правила для L1)
1. **1 слот = 1 чёткий контракт (не смешивать 3 разных домена в 1 Гидроген):** Неон тянет 5–6 разнородных систем за раз; Гидроген работает идеальнее всего на **1–2 связных контурах** с явным списком файлов.
2. **Обязательный чеклист против типовых промахов Гидрогена:**
   - В тестах: **0 `fs.readFileSync().includes()` (`test-source-grep`)**, **0 `createRequire` + `assert.ok(x.includes(...))` (`test-phantom-no-sut`)**, **0 `if (!x) return` (`test-early-return-guard`)**.
   - В коде: `check:diff` банит даже в комментариях слова `indexeddb`, `1 клик`, `54-ФЗ`, `804н`, `* 100`, `/ 100`, `setTimeout(..., 1000|1500|2000|3000|5000)`!
   - Для UI: 4-State PNG строго внутри `AppShell` (`http://127.0.0.1:5173/`) + свой `flash`-критик до сдачи L1.

---

## ОБОЙМА A — Оставшиеся P0/P1 Хвосты `PILOT-0` (Без новых DDL или 1 патч)

### Карточка `H-1` · Аудит `ON DELETE CASCADE` (`DB-01`) + `DiskSpaceSentinel` (`DB-07`)
- **Цель:** Исключить случайное каскадное удаление фискальных/медицинских записей (`54-ФЗ`/`323-ФЗ`) и падение PG18 от переполнения диска (`ENOSPC WAL`).
- **Точные файлы:**
  - Схемы БД (`14` файлов из живого рентгена): `apps/api/src/db/schema/v3F1F2FiscalAndFleet.ts` (11), `outpatientCore.ts` (4), `egiszSyncSchema.ts` (4), `billingModules/billingPaymentsAndFiscalSchema.ts` (3), `billingModules/billingInvoicesSchema.ts` (2), `clinical/visitsSchema.ts` (2), `documents.ts` (2), `clinical/documents/prescriptionsAndDrugsSchema.ts` (2), `loyaltyBonusesTable.ts` (2), `referralsAndCertificatesTable.ts` (2), `familyGroupsTable.ts` (2), `inventorySupplierInvoicesTable.ts` (1), `patientMedicalData.ts` (1), `patientDuplicateDecisionsTable.ts` (2).
  - Electron: `electron/src/embeddedServerSupervisor.cjs` (добавить периодический `DiskSpaceSentinel`: `<15 GiB warn`, `<5 GiB critical` стоп DICOM/DENTETB2 без стопа кассы/PG18, `<2 GiB emergency` чистка `scratch/.trash`).
- **Контракт:**
  - Всё, что является юридическим/фискальным фактом (`payments`, `fiscal_*`, `patient_invoices`, `visits`, `outpatient_records`, `documents`, `egisz_outbox`, `prescriptions`, `gift_certificates`), перевести с `onDelete: "cascade"` на **`"restrict"`**.
  - Написать честный тест `electron/src/__tests__/diskSpaceSentinel.test.ts` (DI `statfsFn`, проверяет все 4 порога и что касса/PG18 не блокируются).
- **Приёмка:** `check:migration-drift` (если добавлена миграция) / `api tsc = 0`, `check:backend-rot`, `check:diff`, `diskSpaceSentinel.test.ts PASS`.

### Карточка `H-2` · `UI Toolkit 2.0` Финальный Бёрн-Даун (`UK-2` + `UK-4` + `UK-5` → `0`)
- **Цель:** Сжечь оставшиеся ~`2 776` сырых `<button>/<input>/<select>/<textarea>/modal` из `check:ui-purity` до `0`, разбив строго по доменам (1 Гидроген = 1 домен):
  - **Слот `UK-2A`:** `apps/web/src/components/schedule/**` + `apps/web/src/components/patients/**`
  - **Слот `UK-2B`:** `apps/web/src/components/visit/**` + `apps/web/src/components/emr/**` + `apps/web/src/components/copilot/**`
  - **Слот `UK-4`:** `apps/web/src/components/documents/**` + `apps/web/src/components/radiology/**` + `apps/web/src/components/imaging/**`
- **Контракт:** Менять ТОЛЬКО сырые контролы на `@/components/ui` (`DenteButton`, `DenteInput`, `DenteSelect`, `DenteTextarea`, `ResponsiveModalSurface`) и закручивать `scripts/config/ui-purity-baseline.json` (или проверять снижение счётчика через `node scripts/check-ui-purity.mjs`).
- **Приёмка:** `npm run check:ui-purity`, `check:buttons`, `check:css-tokens`, `check:react-hooks`, `4-State PNG` ключевых экранов + `flash`-критик `ACCEPT`.

### Карточка `H-3` · `12-Hour Shift` Soak-Test + `check-bundle-budget` + `AppLogicContext` Слайс (`FE-02/03/06`)
- **Цель:**
  1. Создать `scripts/check-bundle-budget.mjs` (после `vite build` проверяет, что initial entry chunk `<= 250 КБ gz`, и в него не протекли `recharts`, `cornerstone`, `3D`, `pdf/print`).
  2. Создать `scripts/soak-shift-memory.mjs` (50 переключений между 6 главными экранами в Chromium, падает при утечке `JSHeapUsedSize > +40 МБ`).
  3. Вынести из `apps/web/src/hooks/appLogic/index.ts` (`128` свойств) первый изолированный Zustand-слайс `useUiOverlayStore` с совместимым прокси-фолбэком, проверив `npm run check:stub-overrides`.

### Карточка `H-4` · Снос `1 719` мусорных скриптов & вынос `1.76 ГБ` `docs/proofs/` (`MINE-28`)
- **Цель:** Облегчить репозиторий перед передачей партнёрам / CI:
  1. Проверить по `package.json` и `rg`, какие из `1 719` файлов в `scripts/` реально используются (`~50–60` штук + `visual-harness.mjs`), остальные одноразовые захватчики PNG сложить в список `git rm` для L1.
  2. Настроить `scripts/upload-proofs-s3.mjs` + `.gitignore` для массовых PNG `docs/proofs/` (оставив в git только эталонные `docs/screenshots/showcase/`).

---

## ОБОЙМА B — Волны `Horizon v3 ROI` (Строго по Зарезервированным DDL `0336..0346`)

### Карточка `H-5` · `MA-3` Фоновая музыка клиники и `Mic-Lock` (`DDL 0346`)
- **Опора:** [`AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md) (`MA-1/2` стрим `HTTP 206` уже в `HEAD`!).
- **Скоуп:** `0346_ambient_music_zones_and_playlists.sql` (`ambient_music_playlists`, `ambient_music_tracks`, `workstation_audio_zone_configs` + `FORCE RLS`), `POST /api/audio/tracks`, `POST /api/audio/zone-command`, дакинг на вызов пациента/телефонию, `Mic-Lock` автопауза в `useUnifiedDictation.ts`, настройки + `WaitingLoungeSignage` UI.
- **Приёмка:** `check:migration-drift = 0`, `openapi:generate --check = 0`, `4-State PNG` настроек аудио + `flash`-критик `ACCEPT`.

### Карточка `H-6` · `O1–O2` Живая нервная система кресла и `₽/кресло-час` (`DDL 0336..0337`)
- **Опора:** [`CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md).
- **Разбить на 2 Гидрогена (Backend + Frontend):**
  - **Backend (`DDL 0336..0337`):** `chair_live_states`, `chair_intercom_signals`, `appointment_delay_ripples`, `clinic_fixed_cost_allocations`, `cashflow_scheduled_obligations`, `supplier_pricebook_quotes` + `defineTenantQuery`/`Mutation` роуты + `openapi:generate` + PG18 тесты.
  - **Frontend:** компактный виджет статуса кресла/интеркома у кресла (`0px` навязчивых попапов `8e`), уведомление очереди `Delay Ripple` и дашборд `₽/кресло-час` + `60-дневный Cashflow` на `DenteChart` (`0px` в `solo_doctor` если не включено `8n`) + `4-State PNG`.

### Карточка `H-7` · `V3-LAB` (`DDL 0341`) и `V3-FRANCHISE` (`DDL 0342`)
- **Опора:** [`DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md).
- **Разбить строго на 2 независимые волны:** сперва `V3-LAB` (`0341` поверх `0318`: сдельная ЗП техников, диски ZrO2, CAD-инспектор, Box QR, УПД 5.03), затем `V3-FRANCHISE` (`0342` поверх `0317`: Multi-INN роялти Zero-PHI, 8 KPI лиги, `8-800` + CPA, E2E ЭМК).

### Карточка `H-8` · Первый экспортный рынок **`I3-KZ` Казахстан за 30 дней** (`DDL 0345 INTL-01`)
- **Опора:** [`GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md) + [`06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md) (Контракт `P0-6`).
- **Скоуп:** `0345_intl_country_compliance_and_i18n_json.sql` (`organizations.{country_code,default_locale,tooth_notation,...}`, `i18n_json` на справочники, `organization_tax_identities`), адаптер `CountryCompliancePack("KZ")` (`ИИН/БИН`, `Webkassa/ОФД КЗ`, `Kaspi QR`, скрытие РФ-вкладок ЕГИСЗ/МДЛП/1151156 в `0px`, переключение `ru`/`kk`).
