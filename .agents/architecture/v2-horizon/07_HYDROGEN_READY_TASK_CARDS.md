# ⚡ DENTE CRM — Полная Обойма Боевых Карточек для Субагентов Hydrogen (`H-1 → H-20`, Zero-Guessing Execution Pack)

> **Дата актуализации:** `2026-12-10` | **Синхронизировано с:** `HEAD = 8ce8003e8f+` и Мастер-Планом [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) (`08A..08F`, 48 волн + UI/UX Библия + Техконтракты)
> **Главная идея:** Неоны (`High`) спроектировали архитектуру, закрыли самые тяжёлые системные мины (`FE-01`, `BE-01`, `I18N-02/03/10`, `MINE-30`, `MINE-33`, `HYB-01..04`, `DDL 0340–0342`, `W04/W05`, `W07`, `W18`, `W24/W26`, `W27/W28`) и описали каждый миллиметр контрактов в томах `08A–08F`. **Гидрогены (`Medium`)** берут любую карточку ниже (`H-1..H-20`), читают указанный раздел тома `08A–08F` целиком и доводят её до `100% DONE` с первого прохода — без угадывания, без пересечений по файлам и без фейк-тестов!

---

## 🛡️ Инструктаж перед запуском любого Hydrogen (Вставлять в каждый промпт!)
1. **1 Hydrogen = 1 чёткий Disjoint File Scope (не смешивать 3 разных домена в 1 слот!).**
2. **Анти-брак в тестах (`6Г`):** **0** `fs.readFileSync().includes(...)` (`test-source-grep`), **0** локальных фейк-объектов (`test-phantom-no-sut`), **0** `if (!res.ok) return;` (`test-early-return-guard`), **0** `as unknown as T`. Только вызов реального SUT (сервиса / роута / React-компонента / PG18)!
3. **Анти-брак в `check:diff`:** даже в **комментариях** кода запрещены слова `indexeddb`, `1 клик`, `54-ФЗ`, `804н`, `043/у`, `* 100`, `/ 100`, `setTimeout(..., 1000|1500|2000|3000|5000)`!
4. **Анти-брак в UI (`4-State Proof`):** скриншоты строго на живом `http://127.0.0.1:5173/` (`1440×900` Light/Dark + `390×844` Light/Dark) + независимый `flash`-критик до `ACCEPT`!
5. **Single-Writer L1:** Hydrogen **НИКОГДА** не делает `git add`/`commit`/`push`/`stash`/`rebase` — сдаёт L1 точный список путей, замеры ДО→ПОСЛЕ и вывод проверок!

---

## ОБОЙМА I — Гигиена Репозитория, OpenAPI и Прожиг Долга (Параллельно 4–6 слотов)

### Карточка `H-1` · OpenAPI 3.1 SDK Sync & CI Contract Lock (`W01`)
- **Том-опора:** [`08A` (`W01`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Когда брать:** Сразу после посадки активных API-волн (`DDL 0340–0342` + `W04`).
- **Скоуп:** `scripts/generate-openapi.mjs`, `apps/api/openapi.generated.json`, `packages/shared/src/apiClient/generatedClient.ts`, проблемные Zod-схемы в `apps/api/src/routes/**`, `scripts/hooks/pre-commit`, `scripts/tests/generate-openapi.test.mjs`.
- **Шаги:** (1) Запустить `node --max-old-space-size=2048 scripts/generate-openapi.mjs` и выписать 100% warnings; (2) Заменить `z.any()` / отсутствующие response-схемы в исходных роутах на строгий `z.object(...).strict()` + `StructuredApiErrorEnvelope`; (3) Перегенерировать SDK + `npm run build -w @dental/shared` + `typecheck` `api` и `web`; (4) Добавить условный `openapi:check` в `pre-commit` и тест `generate-openapi.test.mjs`.
- **Стоп-зоны:** НЕ править `openapi.generated.json` и `generatedClient.ts` руками!
- **DoD:** `node --max-old-space-size=2048 scripts/generate-openapi.mjs --check` = **`EXIT 0 (0 warnings)`**; `shared/api/web tsc = 0`.

### Карточка `H-2` · Санация `scripts/` (`1 713 → <= 75` Канонических Скриптов, `W02`)
- **Том-опора:** [`08A` (`W02`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Скоуп:** `scripts/**`, `package.json`, `.agents/COMMANDS_AND_TESTS.md`, `scripts/visual-presets.json`, `scripts/tests/canonicalScriptsIntegrity.test.mjs`.
- **Шаги:** (1) Построить машинный граф `KEEP_SET` по всем упоминаниям `scripts/` в `package.json`, `.github/workflows/`, `scripts/hooks/`, `scripts/tests/`, `apps/**`, плюс BFS по транзитивным `import`/`require`; (2) Перенести уникальные маршруты из последних 20 `capture-*` в `scripts/visual-presets.json` (`visual-harness.mjs --preset=...`); (3) Удалить ~1 635 одноразовых файлов; (4) Написать тест `canonicalScriptsIntegrity.test.mjs` и обновить `.agents/COMMANDS_AND_TESTS.md`.
- **Стоп-зоны:** НИКОГДА не удалять `check-*`, `audit-*`, `quality-ratchet.mjs`, `dice-audit.mjs`, `generate-openapi.mjs`, `visual-harness.mjs`, `db-*`, `seed-*`, `hooks/**`, `tests/**`!
- **DoD:** В `scripts/` `<= 75` файлов; 100% `check:*` и `audit:dice` = **`EXIT 0`**.

### Карточка `H-3` · Вынос `1.76 ГБ` `docs/proofs/` в S3 & Авторотация (`W03`)
- **Том-опора:** [`08A` (`W03`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Скоуп:** `.gitignore`, `docs/screenshots/showcase/**`, `scripts/upload-proofs-s3.mjs`, `scripts/visual-harness.mjs`, `scripts/tests/upload-proofs-s3.test.mjs`.
- **Шаги:** (1) Сохранить до 30 эталонных PNG в `docs/screenshots/showcase/`; (2) В `.gitignore` игнорировать `docs/proofs/**/*.{png,jpg,webp}`, оставив `!*.json` и `!*.md`; (3) Написать `upload-proofs-s3.mjs` (чистый Node SigV4, ENV `DENTE_PROOFS_S3_*`, `concurrency=4`, `PROOF_LINKS.md`, `--prune-older-days=7`); (4) Проверить unit-тестом на DI-транспорте.
- **Стоп-зоны:** 0 зашитых S3-ключей, 0 `git filter-repo`!
- **DoD:** `upload-proofs-s3.test.mjs` = **`PASS`**; новые PNG в `docs/proofs/` игнорируются `git status`.

### Карточка `H-4` · Прожиг `quality-ratchet` — Пакет `W06B` (`apps/api/src/routes/**` и API-тесты)
- **Том-опора:** [`08A` (`W06`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Скоуп:** `apps/api/src/routes/**`, `apps/api/src/tests/**`, `apps/api/tests/**` (строго вне стоп-зон `services/**`).
- **Цель:** Сжечь `>= 500` `test-early-return-guard` (`if (!res.ok) return;` → честные `assert.equal`) и `>= 400` `test casts` / route `as T`.
- **DoD:** Реальное падение счётчиков `node scripts/quality-ratchet.mjs --no-tighten`; все переписанные тесты = **`PASS`**; `api tsc = 0`.

### Карточка `H-5` · Прожиг `quality-ratchet` — Пакет `W06C` (`apps/web/src/components/**`, `services/**`, `hooks/**`)
- **Том-опора:** [`08A` (`W06`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Цель:** Обнулить `empty-catch` в UI-обработчиках (подключить `readApiErrorMessage` без закрытия модалок!), выжечь `x!` и `as T` в `services/**` и `hooks/**` (`>= 600` ед. долга).
- **DoD:** `web tsc = 0`, `check:ui-purity` = `PASS`, снижение `TOTAL DEBT >= 600`.

### Карточка `H-6` · Прожиг `quality-ratchet` — Пакет `W06D` (`packages/shared/**`, `apps/web/src/features/**` и Web-тесты)
- **Том-опора:** [`08A` (`W06`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Цель:** Обнулить слепые касты в `@dental/shared` и выжечь `test-early-return-guard` / `test casts` во фронтовых `.test.ts(x)`.
- **DoD:** `shared/web tsc = 0`, все переписанные тесты = **`PASS`**, `check:ratchet` = заметное снижение.

---

## ОБОЙМА II — Добивка UI Kit 2.0 до Нуля и Идеальный UX (`W08–W14`, 100% Непересекающиеся Домены!)

### Карточка `H-7` · UI Kit 2.0 `settings/` & `settings-onboarding/` (`323` raw + `80` `fetch`, `W08`)
- **Том-опора:** [`08A` (`W08`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) + [`08E` (Экран 9)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Скоуп:** `apps/web/src/components/settings/**`, `apps/web/src/features/settings-onboarding/**` (КРОМЕ `sections/ai/**` если занято `W05`), `apps/web/src/services/settingsApi.ts`.
- **Цель:** Перевести `80` прямых `fetch` на `settingsApi.ts` (`Idempotency-Key` + `fieldErrors`), заменить `323` raw на `DenteButton`/`DenteSelect`/`DenteInput`, оставить ровно 1 sticky-бар сохранения при `isDirty`, скрыть `IT-Admin` от врача/админа.
- **DoD:** `0` прямых `fetch`, `0` нарушений `check:ui-purity` в `settings/`, `4-State PNG` + `flash` = **`ACCEPT`**.

### Карточка `H-8` · UI Kit 2.0 `documents/` + `Swiss Print Kit A4` + КНД `1151156` (Код 1/2) + ПДн + Отказ ЕГИСЗ (`W09`)
- **Том-опора:** [`08A` (`W09`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) + [`08E` (Экран 6)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Скоуп:** `apps/web/src/components/documents/**`, `apps/web/src/components/print/**`, `apps/web/src/styles/print.css`.
- **Цель:** Заменить `288` raw контролов, добавить 3 юр-бланка 2025–2026 (отдельное Согласие ПДн `152-ФЗ`, Официальный отказ от СНИЛС/ЕГИСЗ, Справка КНД `1151156` с разделением Код 1 / Код 2 и кнопкой XML ФНС), закрепить `@media print` белый лист `#ffffff` даже при Dark Mode и `thead` повтор на 40-позиционных сметах.
- **DoD:** `0` нарушений `check:ui-purity` в `documents/`, тест 5 PDF-бланков + `4-State PNG` + `flash` = **`ACCEPT`**.

### Карточка `H-9` · UI Kit 2.0 `patients/` (`117` raw + `51` `fetch`, `W10`)
- **Том-опора:** [`08A` (`W10`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) + [`08E` (Экран 5)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Скоуп:** `apps/web/src/components/patients/**`, `apps/web/src/services/patientsApi.ts`.
- **Цель:** Перевести `51` `fetch` в `patientsApi.ts`, заменить `117` raw контролов, сохранить шапку `<= 93px` и `0,00 ₽` скрытым, гарантировать `<PatientCardModal key={patientId} />` без потери черновика при переключении табов и видимую строку `⚠️ Аллергии`.
- **DoD:** `0` прямых `fetch`, `0` raw в `patients/`, 6Г-тест сохранности черновика + `4-State PNG` + `flash` = **`ACCEPT`**.

### Карточка `H-10` · UI Kit 2.0 `imaging/`, `diagnostics/` & `photography/` (`W11` без `radiology/`)
- **Том-опора:** [`08A` (`W11`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Скоуп:** `apps/web/src/components/imaging/**`, `apps/web/src/components/diagnostics/**`, `apps/web/src/components/photography/**` (вне `PhotoTriageBadge.tsx` от `W05`).
- **Цель:** Заменить `~280` raw контролов на Darkroom UI Kit 2.0, перевести `fetch` в клиенты с `AbortController`, проверить `URL.revokeObjectURL` на всех unmount и `check:med-device-redlines = EXIT 0`.
- **DoD:** `check:ui-purity` + `check:med-device-redlines` = **`EXIT 0`**; `4-State PNG` + `flash` = **`ACCEPT`**.

### Карточка `H-11` · UI Kit 2.0 Финальный Хвост `W12A / W12B / W12C` (`370` raw → `0` по всему вебу!)
- **Том-опора:** [`08A` (`W12`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Резать на 3 независимых Гидрогена:** `W12A` (`emr/`, `visit/`, `emergency/`, `anesthesia/`, `orthodontics/`, `treatment-plans/`), `W12B` (`copilot/`, `ui/`, `workspace/`, `headerModules/`, `doctor-portal/` + фикс обрезания `"Автономный кабинет врача D..."`), `W12C` (`egisz/`, `communications/`, `marketing/`, `portal/`).
- **DoD:** `npm run check:ui-purity` по всему фронту = **`0` (`EXIT 0`)**; `4-State PNG` по каждому пакету + `flash` = **`ACCEPT`**.

### Карточка `H-12` · «5 Экранов Первого Дня», 12 Ролевых Туров, `Paperless Pre-Visit Intake` & Макросы Дневника (`W13`) + CSS DAG / Apple HIG Финал (`W14`)
- **Том-опора:** [`08A` (`W13`, `W14`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) + [`08E` (Экраны 1, 3, 11)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Цель:** `workspaceComplexityStore` («5 экранов ⇄ Все модули» без unmount визита), `roleTours12.ts`, write-only `PreVisitIntakeLink` (QR/ссылка до приёма + отдельное согласие ПДн!), `ClinicalQuickMacros` (`/` в дневнике), фикс наезда `"Расходники" ∩ "Ещё"` в мобильном нижнем баре `#shift` при `390×844` и бан на глобальный `(pointer: coarse)`.
- **DoD:** E2E первого дня `<= 10` кликов + `PreVisitIntake` security test + `check:css-tokens` + `4-State PNG` (5 вьюпортов!) + `flash` = **`ACCEPT`**.

---

## ОБОЙМА III — БД, Мультиязычность СНГ, `DENTETB2` DR, Монолиты и Производительность (`W17–W25`)

### Карточка `H-13` · СНГ Мультиязычность, `CountryFiscalProfile` (`RU/KZ/UZ/BY/AM/GE`) и 17-зн. ИКПУ (`W17`, `DDL 0343`)
- **Том-опора:** [`08B` (`W17`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) + [`08F` (Часть 4.4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md)
- **Скоуп:** `0343_i18n_currency_and_cis_profiles.sql`, `packages/shared/src/i18n/currencyProfiles.ts`, `services.country_fiscal_codes`, `InvoiceService`/`PaymentService` `422 CURRENCY_MISMATCH` защита, `scripts/check-i18n-coverage.mjs`.
- **DoD:** `0343` накачена; 6 валют СНГ в `.dente-money`; блок оплаты счёта в чужой валюте (`422`); тесты `RU/KZ/UZ` = **`PASS`**.

### Карточка `H-14` · `DENTETB2` 2-Pass FK-DAG Restore Drill + `KeyRing` + `SEC-6 Anti-Exfiltration DLP` (`W20`)
- **Том-опора:** [`08B` (`W20`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) + [`08F` (Часть 3)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md)
- **Скоуп:** `apps/api/src/services/backup/**`, `apps/api/src/services/security/dlpAntiExfiltrationShield.ts`, `apps/api/src/__tests__/denteTb2RestoreDrill.integration.test.ts`.
- **Цель:** Потоковый `yauzl` (0 `readFileSync`), `AuthTag` до `COMMIT`, 2-проходный FK-DAG (0 `session_replication_role = 'replica'`), сохранение `password_hash`, `dynamicTableRegistry` 100% таблиц Drizzle, DLP-щит (`>50` карточек/5 мин без ложных срабатываний на `GET /schedule`).
- **DoD:** Round-trip `Backup → Wipe → Restore → Login` + битый 1 байт откат + DLP тест = **`PASS`**.

### Карточка `H-15` · Офлайн-Сила `W21`: `TempIdResolver`, `Per-Tooth 3-Way Merge`, `Orphan Media Blob GC`, `navigator.storage.persist()` & Ночной Медиа-Бэкфилл (`DDL 0345`)
- **Том-опора:** [`08B` (`W21`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md)
- **Скоуп:** `0345_sync_outbox_tombstones_and_backfill.sql`, `apps/api/src/services/sync/{syncTombstonesService,cellAllocationGuard,mediaBackfillWorker,orphanMediaGc}.ts`, `apps/web/src/services/offline/{outboxReconciler,storageQuotaGuard}.ts`.
- **DoD:** Офлайн-цепочка `Patient(tmp)→Visit→ToothChart→Invoice` после онлайна с 1 реальным UUID; `Per-Tooth 3-Way Merge`; `concurrency = 1` + обнуление токена старой МИС; `PASS`.

### Карточка `H-16` · Распил `AppLogicContext` (`128 → 5` Zustand v5 + `useShallow`) + Топ-Монолиты Фронта (`W22`)
- **Том-опора:** [`08B` (`W22`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) + [`08F` (Часть 2)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md) + скилл `decomposer`!
- **Цель:** Разрезать `apps/web/src/hooks/appLogic/index.ts` на 5 доменных Zustand v5 сторов (проверив `check:stub-overrides`) + распилить топ-8 файлов `> 900L` (`DenteRechartsImpl`, `c1c4ConfiguratorApi`, `ambientAudioEngine`, `OrthodonticsTabsContent`, `medlegalApi`, `ItAdminMcpInspectorAndTasks`, `useHardwareSettings`, `OfflineSyncGuardModal`) до `<= 400L`.
- **DoD:** `vite build` (0 circular warnings), `web tsc = 0`, `check:stub-overrides = OK`, `4-State PNG` = **`ACCEPT`**.

### Карточка `H-17` · Распил Топ-Монолитов Бэкенда (`taxDeductionBatchService` 1814L + КНД `1151156` Код 1/2 + `commerceMl` + `photoBridgeRoutes`, `W23`)
- **Том-опора:** [`08B` (`W23`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) + скилл `decomposer`!
- **Резать на 4 параллельных Гидрогена (`W23A/B/C/D`):** 3-слойная нарезка `Routes (<=250L) -> Service (<=350L) -> Pure/Repo (<=350L)`, XXE-защита в `commerceMlXmlParser`, 0 возвратов в 3-НДФЛ, проверка под `DENTE_STRICT_TENANT_DB_TRAP=1`.
- **DoD:** `api tsc = 0`, `check:backend-rot = 0`, `openapi:check = 0`, тесты всех извлечённых `*.pure.ts` = **`PASS`**.

### Карточка `H-18` · «10-Сек Администратор» (`e.code` + `Esc` LIFO) + `Bundle Budget <= 250 КБ` + `12-Hour Shift` Soak-Test (`W25`)
- **Том-опора:** [`08B` (`W25`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md)
- **Скоуп:** `scripts/check-bundle-budget.mjs`, `scripts/soak-shift-memory.mjs`, глобальный keyboard/LIFO Esc manager в `apps/web/src/hooks/`.
- **DoD:** `check-bundle-budget` (`<= 250 KB gz` initial entry, 0 `recharts`/`cornerstone`/`pdf` в entry!) = **`EXIT 0`**; `soak-shift-memory` (рост `JSHeap < 20%`) = **`PASS`**; тест `e.code` на RU-раскладке + LIFO `Esc` = **`PASS`**.

---

## ОБОЙМА IV — Коммерческие ROI-Волны `Horizon v3 & v4` (`W32–W48`, по 1 Гидрогену на модуль!)

### Карточка `H-19` · Боевые ROI-Модули `V3` (`DDL 0346` — 1 Гидроген на каждый модуль!)
- **`H-19A` (`W32` Сеть HQ & `initPlan` RLS):** `networkAnalyticsService` (`₽/кресло-час`, 60д Cashflow, Off-Peak `<65%`), `get_current_org_clinic_ids()` + `EXPLAIN ANALYZE` тест, `NetworkHqDashboard` + `4-State PNG`.
- **`H-19B` (`W33` Биржа ЗТЛ + `stlHeaderScrubber` `152-ФЗ`):** побитовый скраббер Binary/ASCII STL/PLY/OBJ (не трогая байты `80..83`!), 24ч SLA-бейдж в расписании, `ExternalZtlPortalView` + `4-State PNG`.
- **`H-19C` (`W34` Имплант-паспорт GS1 UDI с `ЙЦУКЕН→QWERTY` + МДЛП `10531`/`531` анестетики + Ортодонтия ЗоЗПП):** `gs1UdiParser.ts`, `implantPassportService`, `orthoZozppLedgerService` (ст. 32 ЗоЗПП) + `4-State PNG`.
- **`H-19D` (`W35` Агрегаторы ПроДокторов/СберЗдоровье + ДМС-сплит + Telegram MiniApp):** фид слотов (0 ПДн), ДМС мимо ККТ физлица, HMAC-SHA256 `initData`, `rfMessengersOnly` + `4-State PNG`.
- **`H-19E` (`W36` Табло Холла `WaitingLoungeSignage` `Zero-PHI` + Семейные Депозиты):** токен `signage_kiosk` (`403` на `/patients`), 0 ФИО/диагнозов на ТВ 16:9, семейный леджер тег `1215`.
- **`H-19F` (`W37` Адаптер Казахстана `KZ` за 30 дней):** `kzIinBinValidator` (модуль 11), `kzWebkassaAdapter` (API v2 ОФД 2.0.3+), `Kaspi QR`, Форма Р-1/ЭСФ, скрытие РФ-вкладок в `0px`.

### Карточка `H-20` · Экосистема `Horizon v4` & Совершенство (`W38–W48`, `DDL 0347–0356`)
- **`H-20A` (`W38`, `DDL 0347–0348`):** `CaseCoordinator` + `SlotGapFiller` (`FOR UPDATE SKIP LOCKED` 10-конкурентный тест) + `Zero-PHI Fleet Telemetry` & `L0 Support Doctor`.
- **`H-20B` (`W39`, `DDL 0349–0350`):** Продольный пародонтальный `6-Point Diff` (PG-триггер неизменяемости) + Darkroom Split-View сравнение снимков (`<= 64 МБ`).
- **`H-20C` (`W40`, `DDL 0351–0352`):** ВКК-аудитор Приказ `785н` + 1-дневный SLA ЕГИСЗ + неизменяемые протоколы ВК (append-only `addendum`).
- **`H-20D` (`W41`, `DDL 0353`):** `packages/dente-sdk` + `/api/v1/ext/*` (SHA-256 ключи, узкие скоупы) + `ssrfGuard.ts` (DNS-pinning + запрет 302-редиректов на `127.0.0.1`/`169.254.169.254`).
- **`H-20E` (`W42`, `DDL 0354`):** `Zero-PHI` CFO / M&A Data Room (`Deferred Revenue Waterfall` + `k >= 10` бенчмаркинг) + финальные 15 ворот `check-15-dod-gates.mjs`.
- **`H-20F` (`W43–W48`, `DDL 0355–0356`):** `Omni-Migrator 3.0` (`Trojan Revenue Audit PDF`), IP-Телефония 2.0 (`GigaAM-v3` разбор звонков), «Паспорт Улыбки» у кресла, ЦСО 1-Тап планшет (крафт-пакет → визит), FEFO-склад и `k6` 5 000 клиник Chaos CI!
