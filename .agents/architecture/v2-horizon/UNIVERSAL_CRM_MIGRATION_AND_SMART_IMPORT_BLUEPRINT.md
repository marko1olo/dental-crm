# DENTE OMNI-MIGRATOR 2.0 — АРХИТЕКТУРНЫЙ ЧЕРТЁЖ И БИБЛИЯ УНИВЕРСАЛЬНОЙ МИГРАЦИИ ДАННЫХ ИЗ ЛЮБЫХ CRM И СУБД «В ДВА ЩЕЛЧКА»

> **Статус документа:** Канонический архитектурный чертёж и справочник реверс-инжиниринга (v2-horizon) для поэтапной реализации (Волны `M1 → M6`).  
> **Базовый срез проектирования:** `28.11.2026` (`d5da9f89de`) — все исходные разделы `1–5` ниже сохранены без удаления.  
> **🔄 LIVE-СРЕЗ АКТУАЛИЗАЦИИ (`2026-12-04`, `HEAD = a8290c3294`, после `V2.9-B` `6b1ce82745`, `M5` `03a86da32f`, `F10-B` `50b748de8e`, `V2.9-D` `f91f2bd2c4`, `V3-B1/B2` `cecc8c26af`, `V2.9-C` `a8290c3294`):**
> Базовый контур `M1–M6` + `V2.9-D` **развёрнут в `HEAD`**: все бинарные форматы (`D-08`: `.mdb/.accdb`, `.7z`, `.rar`, `.docx`, `.pdf`) и все боевые драйверы СУБД (`D-17`: `pg`, `tedious`, `node-firebird`, `mysql2`, `sax`) установлены и покрыты тестами; `100K Bench` проходит за `37.65s` (пик RSS `406.7 МБ`, `deltaKopecks = 0`). Актуальная вершина DDL на диске — **`0319_v3_b3_unit_margin_supply_and_edo.sql`**, поэтому все новые структурные расширения мигратора (`M7`: Dual-Source Merge, Fiscalized Advance Tag 1215, Trojan Revenue Audit, Night Media Throttling) закреплены в линейном слоте **`0332`** (совместно с `G1–G4` в `00_MASTER_EXECUTION_ORDER.md`).
>
> | Волна | Честный статус (`04.12.2026`) | Факт % | В `HEAD` | Что закрыто и точные незакрытые хвосты |
> |---|---|---:|---|---|
> | **M1 + V2.9-D** | ✅ DONE | 98% | `66b6b9ca18`, `3d443a3d97`, `f91f2bd2c4` | `DDL 0311`, ZIP (`yauzl`), `.7z` (`7zip-bin@5.2.0`), `.rar` (`node-unrar-js@2.0.2`), `.mdb/.accdb` (`accessReader.ts` + `mdb-reader@3.2.2`), `.docx/.pdf` (`officeExtractors.ts` + `mammoth@1.13.0` + `unpdf@2.2.3`), `binaryFormatStage.ts`, `sqlDumpLexer`, keyset SQLite, `routeFactories` ✅. Мелкий техдолг: декомпозиция `structured.ts` (`> 800L`). |
> | **M2** | ✅ DONE | 98% | `14c7076c6a` | 16 CRM-профилей, FK Graph, `piiAnonymizer`, 3-ур. `OmniLlmGateway`, `humanClarificationEngine`, `universalDentalFormulaConverter`, `rtfStripper` ✅. |
> | **M3** | ✅ DONE | 98% | `ce851989b8` | 14 загрузчиков (`sp` fix, `linkResolver`, `batchPipeline`), 8-инв. `reconcile`, `deltaCutover`, обратный откат `110→10` ✅. Мелкий техдолг: нарезка `bundleEngine.ts` (`934L`) и `reconcile.ts` (`> 900L`) + выжигание `withTenantCtx` в `bundleEngine.ts:17`. |
> | **M4 + V2.9-B/D** | ✅ DONE | 100% | `bd6372c83e`, `6b1ce82745`, `f91f2bd2c4` | Electron IPC (5 каналов), `sqlReadOnlyGuard`, 5 Cloud API (`cursor.json`/NDJSON/429) + 1С OData ✅. **Боевые драйверы установлены в `HEAD`:** `apps/api/package.json` (`tedious@^20.4.3`, `node-firebird@^2.21.0`, `mysql2@^3.26.1`, `sax@^1.1.4`) и `electron/package.json` (`pg`, `tedious`, `node-firebird`, `mysql2`)! |
> | **M5** | ✅ CORE DONE / 🟡 `M5-Cleanup` | 94% (`main`) | `03a86da32f` | В `main`: `migrationBundleRoutes.ts` (`400L`) + `migrationBundleInteractiveRoutes.ts` (`491L`), `clinicPublicLookupRoutes.ts` (`49L`), `MigrationWizard.tsx` + 5 экранов (`Autopilot`, `Quiz`, `Expert`, `Quarantine`, `ReconcileAct`), `file.slice(0, 65536)` + SSE + `8/8` `docs/proofs/m5-migrator/*.png` (`VisualQA R2 ACCEPT`). **Остаток `M5-Cleanup` (см. Раздел 6):** (1) сначала вынести `buildClinicPublicLookup` + `parseSmartImportPayload` и `csvParser` из `services/imports/`, чтобы **НЕ сломать `clinicPublicLookupRoutes.ts`** (`POST /api/imports/smart/clinic-public-lookup`) и `ai/dentalTools/databaseModules/csvParser.ts`; (2) отвязать `useMigrationQueries` (`597L`) от `useAppLogic`; (3) выжечь `git rm` legacy `smartImports*`, `expressImportRoutes.ts`, `SettingsImportsTab.tsx` и `components/settings/imports/**` (`38` файлов) + убрать `5` `*Rub` полей в `packages/shared/src/migration.ts:203,270,455-457` + перегенерировать OpenAPI 3.1. |
> | **M6** | ✅ DONE | 98% | `a6fb6084cb` | `100K` за `37.65s`, RSS `406.7 МБ`, `deltaKopecks = 0`, `perRowLlmCalls = 0`, DICOM потоковый инджест ✅. |
> | **M7 (v3 Real-World)** | **✅ Backend/Shared/PG18 DONE (`DDL 0332`, `Horizon-G1G3G4-M7`)** | 95% | Разделы 6–7 + `0332` | **Закрыты и проверены на PG18 (`waveG1G3G4AndM7 8/8 PASS`, `check:migration-drift = 0`):** (1) `dualSourceMergeService` (E.164 мульти-телефоны + `FamilyCollisionGuard` + `SharedPhoneQuarantine` + очередь ручного разбора); (2) `payments` Tag `1215` carryover (`entityLoaderPayments` delta_cutover); (3) `mediaBackfillSchedulerService` (hot-14d + ночное окно в `clinics.timezone`); (4) `trojanRevenueAuditPdfService` (`*Kopecks BIGINT`, 152-ФЗ `%PDF-1.4`). UI-подключение кнопок `M7` поверх `MigrationWizard` — при финальном UI-прогоне. |
> - **Реестр 19 багов `D-01..D-19` (`04.12.2026`):** **`17/19` ПОЛНОСТЬЮ ЗАКРЫТЫ В `HEAD`** (включая `D-08` и `D-17` коммитом `V2.9-D` `f91f2bd2c4`!), осталось ровно **`2` финальных хвоста**: **`D-12`** (`5` устаревших `*Rub` полей в `packages/shared/src/migration.ts:203,270,455-457`) и **`D-18`** (2FP-снос `M5-Cleanup` с сохранением `clinicPublicLookupRoutes.ts`).
> **Методология (T.A.R.S. 100% честность / 80% скепсис):** Каждый тезис о коде DENTE подтверждён точными ссылками `[ФАЙЛ:СТРОКА]`; каждый формат внешней CRM и каждая внешняя библиотека подтверждены документацией, живыми дампами реверс-инжиниринга и веб-исследованием (`search_web`), с жёстким разделением на *подтверждённые факты* и *гипотезы/требует полевой проверки*.  
> **Целевые системные инварианты DENTE:** PostgreSQL 18.4 (`127.0.0.1:5432`, `FORCE ROW LEVEL SECURITY` на всех тенант-таблицах, `pg.Pool max: 10 / LOW_SPEC: 5`), железо клиники **`4 ГБ ОЗУ` / `5400 RPM HDD`** (V8 heap `<= 1536–2048 МБ`, ноль `readFileSync`/`JSON.parse` на крупных файлах, батчи `<= 250` строк), целочисленные копейки (`*Kopecks BIGINT`), строгое соблюдение **152-ФЗ** (нулевая утечка ПДн в облачные LLM), 100% автономный офлайн-режим, приоритет соло-врача и клиник `1–3` кресел (Мандаты `8e`, `8n`, `8ap`, `8bg`, `8bm`, `8bo`, `8zp`).

---

## БИЗНЕС-МИССИЯ: ПОЧЕМУ OMNI-MIGRATOR 2.0 — КИЛЛЕР-ФИЧА №1 ДЛЯ ЗАХВАТА РЫНКА

Главный барьер перехода частной стоматологии или соло-врача со старой, дорогой или тормозной CRM (`IDENT`, `DentalPRO`, `Инфодент`, `StomX`, `1С:Медицина`, `Dental4Windows`, `Renovatio`, `МедЛок`, `ArchiMed+`, `iStom`, `МЕДИАЛОГ`, `YCLIENTS/Altegio` или самописной базы в Excel/Access/SQLite) на DENTE — **парализующий страх потери данных**:
1. **Память клиники (3–10 лет):** база пациентов, телефоны, родственные/семейные связи, история визитов и дневников, зубная формула, незавершённые планы лечения и прейскурант.
2. **Деньги до копейки:** остатки на депозитах (авансы), долги пациентов, история оплат и возвратов, незакрытые счета — потеря даже `500 ₽` аванса превращается в конфликт на ресепшене.
3. **Снимки и рентген:** гигабайты DICOM (КЛКТ/ОПТГ/визиограф) и папок фотопротокола, разбросанных по дискам `C:\` и сетевым шарам.
4. **Неприемлемый простой:** ручная перекладка Excel или платная миграция у подрядчиков занимает `1–3` недели и стоит `30 000 – 150 000 ₽`, причём за выходные клиника всё равно продолжает принимать пациентов, и нужен безопасный **доперенос дельты (Delta Cutover)** без дубликатов.

**Целевой пользовательский опыт «В два щелчка»:**
- **Щелчок 1 (Источник):** Клиника либо нажимает *«Найти базу на этом компьютере»* (Electron Auto-Discovery находит локальный MS SQL IDENT/StomX, Firebird Инфодент/D4W, OData 1С, папки визиографов), либо перетаскивает **любой** набор файлов/архив/папку (`.zip`, `.7z`, `.rar`, `.xlsx`, `.xls`, `.csv`, `.dbf+.fpt`, `.sqlite`, `.mdb/.accdb`, `.fdb`, `.bak/.bacpac`, `.sql`, `.xml`, `.json`, `.dcm`), либо вводит токен API облачной CRM (`DentalPRO`, `Renovatio`, `МедЛок`, `SQNS`, `YCLIENTS`, `1С OData`).
- **Автомагия между щелчками:** DENTE сама распаковывает контейнеры потоком, определяет кодировку (`UTF-8`/`CP1251`/`CP866`/`KOI8-R`/double-encoded mojibake), опознаёт вендора или строит граф связей (FK) **незнакомой самописной БД**, профилирует колонки, мапит поля (100% без отправки ПДн в LLM, либо в полном офлайне), строит сухой прогон (**Dry-Run**) и показывает понятную **Сводку сверки до копейки** (*«Найдено 4 812 пациентов, 18 420 приёмов, авансы 412 350,00 ₽, долги 89 100,00 ₽ — сходится до копейки, 14 записей требуют уточнения»*).
- **Щелчок 2 (Перенос):** Нажатие одной Primary-кнопки *«Перенести данные»* заливает весь граф сущностей в правильном топологическом порядке, привязывает снимки, выпускает Акт сверки и оставляет безопасный **быстрый Откат** и кнопку **«Догрузить изменения за выходные» (Delta Cutover)**.

---

## ОГЛАВЛЕНИЕ

- **Раздел 1.** Исчерпывающий форензик-аудит текущей подсистемы миграции и импорта DENTE CRM
  - 1.1. Количественный рентген и диагноз архитектурного раскола (4 параллельные системы импорта)
  - 1.2. Инвентаризация «Здорового зерна» (`apps/api/src/migration/**`) vs «Гнилого зерна» (`smartImports*.ts` / `expressImportRoutes.ts`)
  - 1.3. Реестр 19 верифицированных багов, фактологических ошибок и архитектурных дыр текущего движка (`[ФАЙЛ:СТРОКА]`)
  - 1.4. Карта целевых таблиц PostgreSQL 18 DENTE и критические ловушки при записи (`GIST`, `FORCE RLS`, дубли колонок денег)
- **Раздел 2.** Энциклопедия форматов рынка CRM, произвольных СУБД и файловых свалок
  - 2.1. Группа 1 — Главные российские стоматологические CRM (`IDENT`, `DentalPRO`, `Инфодент`, `StomX`)
  - 2.2. Группа 2 — Российские и СНГ медицинские/стоматологические CRM (`1С:Медицина`, `Dental4Windows`, `Renovatio`, `МедЛок`, `ArchiMed+`, `iStom`, `МЕДИАЛОГ`, `Клиника Онлайн`, `SQNS`, `Universe-Дента`, `MacDent`, `YCLIENTS / Altegio`)
  - 2.3. Произвольные и самописные СУБД, архивы, офисные документы, полуструктурированные свалки и DICOM/фотопротокол
- **Раздел 3.** Архитектура «DENTE Omni-Migrator 2.0» (6-стадийный потоковый конвейер)
  - 3.1. Общая топология и схема данных (Mermaid + DDL/Drizzle расширения под `FORCE RLS`)
  - 3.2. Стадия 1 — Поглощение, распаковка контейнеров, Electron Auto-Discovery, локальные Read-Only коннекторы и Cloud API Pull
  - 3.3. Стадия 2 — Мультитабличный Fingerprinting, граф автоматического поиска FK и профайлер колонок v2
  - 3.4. Стадия 3 — 3-Уровневый Встроенный LLM-Контур (`OmniLlmGateway` + `clinicalModelRouter`), 152-ФЗ Zero-PII, 3-Путевая Воронка Уверенности, Адаптивный Человеческий Квиз и Zero-Data-Loss
  - 3.5. Стадия 4 — Доменные нормализаторы, Универсальный Конвертер Зубных Формул, 804н/МКБ-10 и Entity Resolution
  - 3.6. Стадия 5 — Топологический мультитабличный загрузчик (14+ сущностей), Сверка копеек, Карантин, Откат и Delta Cutover
  - 3.7. Стадия 6 — UX «3 Бесшовных Пути в два щелчка» (Автопилот / Человеческий Квиз / Режим Эксперта + Desktop 1440×900 & Mobile 390×844)
- **Раздел 4.** Верифицированный стек библиотек, лицензии и жёсткий бюджет `4 ГБ ОЗУ / 5400 RPM HDD`
- **Раздел 5.** Пошаговая дорожная карта реализации (Волны `M1 → M6`), матрица 13 синтетических фикстур и блок «Защита от дурака»

---

## РАЗДЕЛ 1. ИСЧЕРПЫВАЮЩИЙ ФОРЕНЗИК-АУДИТ ТЕКУЩЕЙ ПОДСИСТЕМЫ МИГРАЦИИ И ИМПОРТА DENTE CRM

### 1.1. Количественный рентген и диагноз архитектурного раскола (4 параллельные системы)

Прямой анализ репозитория на срезе `HEAD = d5da9f89de` выявил классический **архитектурный Split-Brain**: в DENTE параллельно существуют **4 слабо связанные системы импорта**, из которых две дублируют друг друга прямо в пользовательском интерфейсе настроек:

```mermaid
flowchart TD
    UI_Settings["Настройки клиники<br/>OwnerSettingsSection.tsx:426-437<br/>SettingsOperationsTabContent.tsx:61-73"]
    UI_Settings --> WIZ["1. MigrationWizard.tsx (238L)<br/>+ useMigrationWizardController.ts (492L)"]
    UI_Settings --> LEG["2. SettingsImportsTab.tsx (460L)<br/>внутри spoiler &lt;details&gt;"]

    WIZ -->|"POST /api/migration/upload,/map,/execute,/rollback"| SYS1["СИСТЕМА 1 (ЗДОРОВОЕ ЗЕРНО)<br/>apps/api/src/migration/** (18 782L)<br/>PG Queue + Staging + Savepoint + Reconcile"]
    LEG -->|"POST /api/imports/smart/*"| SYS2["СИСТЕМА 2 (ГНИЛОЕ ЗЕРНО)<br/>routes/smartImports.ts (604L)<br/>+ 17 файлов smartImports*.ts (8 904L)"]
    SYS2 -->|"commit только patients + imaging"| IMP["routes/imports.ts (591L)<br/>прямая запись в patients мимо staging"]

    EXT["Внешние / Legacy вызовы"] -->|"POST /api/migration/import"| SYS3["СИСТЕМА 3 (ОТРЕЗАННЫЙ ЭКСПРЕСС)<br/>expressImportRoutes.ts (403L)<br/>CSV regex -> patients / price_list<br/>пишет баланс в notes!"]
    EXT -->|"Изолированные парсеры"| PARSERS["d4wParser.ts (315L)<br/>identParser.ts (541L)<br/>infodentParser.ts (620L)<br/>streaming/{patient,pricelist}ImportStream.ts"]

    DOM["СИСТЕМА 4 (ДОМЕННЫЕ ГЕМЫ)"] --> P804["nomenclature804nMatcher.ts<br/>AI + Levenshtein 804н прайс"]
    DOM --> DICOM["dicomStudyIngestService.ts<br/>+ electron/ctDownloadsScanner.cjs"]
    DOM --> CML["services/finance/commerceMl/<br/>1С CommerceML"]

    SYS1 -.->|"НЕ подключены!"| PARSERS
    SYS1 -.->|"НЕ подключены!"| DOM
```

| Контур | Ключевые файлы `[ФАЙЛ]` | Объём (строк) | Что реально делает | Вердикт |
|---|---|---:|---|---|
| **Система 1: Ядро миграции v1** | [`apps/api/src/migration/**`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/engine.ts), [`packages/shared/src/migration.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/migration.ts), [`routes/migration.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/migration.ts), [`routes/migrationRuns.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/migrationRuns.ts), [`MigrationWizard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/MigrationWizard.tsx) | **18 782** (API prod) + **529** (shared) + **730** (web) | Потоковый upload на диск, определение кодировки и сигнатур, стейджинг в PG18, воркер с `SKIP LOCKED` и heartbeat, savepoint-изоляция, сверка копеек, откат, privacy-safe LLM маппер | **✅ ЗДОРОВОЕ ЗЕРНО** — развивать в Omni-Migrator 2.0, устранив 18 конкретных багов/дыр (см. §1.3) |
| **Система 2: Театр «Smart Imports / Bridge Kit»** | [`routes/smartImports.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/smartImports.ts) (604L) + 17 файлов `services/imports/smartImports*.ts` + [`routes/imports.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imports.ts) (591L) + [`SettingsImportsTab.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/SettingsImportsTab.tsx) (460L) | **8 904** (services) + **1 195** (routes) + **460** (web) | Строит «оценки вероятности», «bridge kits» и текстовые чеклисты без вскрытия БД; на `/api/imports/smart/commit` ([smartImports.ts:557-576](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/smartImports.ts#L557-L576)) реально коммитит только `patients` и `imaging` через legacy-функцию, **полностью обходя** `migration_runs`, карантин, сверку и откат | **🔴 ГНИЛОЕ ЗЕРНО** — вывести из эксплуатации и удалить (`git rm`) после переноса полезных эвристик поиска путей и imaging-ingest в Систему 1 |
| **Система 3: Отрезанные экспресс- и вендор-парсеры** | [`expressImportRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/migrationRoutes/expressImportRoutes.ts) (403L), [`d4wParser.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/imports/d4wParser.ts) (315L), [`identParser.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/imports/identParser.ts) (541L), [`infodentParser.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/imports/infodentParser.ts) (620L), `services/import/streaming/*` | **~2 500** | Дублируют парсинг CSV/XML/JSON в памяти; `expressImportRoutes.ts:261-262` записывает финансовый баланс пациента текстом в поле `notes` вместо финансового леджера; не связаны с `migration_runs` | **🟠 ДОНОРЫ / НА УДАЛЕНИЕ** — перенести полезные алиасы колонок и XML-экстракторы D4W в профили/парсеры Системы 1, затем вырезать дубликаты |
| **Система 4: Доменные гемы** | [`nomenclature804nMatcher.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/ai/pricelistIngest/nomenclature804nMatcher.ts), `dicomStudyIngestService.ts`, `services/finance/commerceMl/`, [`electron/src/ctDownloadsScanner.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/ctDownloadsScanner.cjs) | Доменные модули | Реальный AI+Levenshtein матчер прейскуранта 804н, рабочий приёмник DICOM, обмен 1С CommerceML, сканер папок КТ в Electron | **✅ ПЕРЕИСПОЛЬЗОВАТЬ** — встроить напрямую в стадии 1, 4 и 5 Omni-Migrator 2.0 |

---

### 1.2. Инвентаризация «Здорового зерна» (`apps/api/src/migration/**`) — что ОБЯЗАТЕЛЬНО сохранить

Внутри `apps/api/src/migration/**` уже заложена зрелая, инженерно сильная база, созданная с пониманием PostgreSQL 18 `FORCE RLS`, 152-ФЗ и слабого железа. Будущие агенты **НЕ ДОЛЖНЫ** переписывать эти модули с нуля — их нужно сохранять и эволюционировать:

1. **Очередь на чистом PostgreSQL 18 без Redis/Bull ([`worker.ts:20-58`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/worker.ts#L20-L58), [`runStore.ts:353-485`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/runStore.ts#L353-L485)):**
   - Двухшаговый RLS-совместимый захват прогона (`withSuperuserBypass` строго на чтение `(id, organizationId)` → `transactionStorage.exit()` + `withTenantCtx` + `FOR UPDATE SKIP LOCKED` с немедленным коммитом).
   - Heartbeat (`HEARTBEAT_STALE_MS = 2 мин`) в независимой короткой транзакции через `transactionStorage.exit()` ([`runStore.ts:247-271`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/runStore.ts#L247-L271)) и автоматический crash-resume осиротевших прогонов через `migration_staging_records.status = 'ready'`.
2. **Потоковый приём файлов на диск с подсчётом SHA-256 на лету ([`uploadStore.ts:103-161`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/uploadStore.ts#L103-L161)):**
   - Потоковая запись `pipeline(source, chunkCheck, createWriteStream)` без base64 и без загрузки 300–512 МБ в память; защита от path traversal (`safeUploadFileName`), автоудаление ПДн-файлов старше 24 ч (`cleanupExpiredUploads`, `:264-306`).
3. **Байтовый детектор русских кодировок + ремонт двойного mojibake ([`encoding.ts:182-538`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/encoding.ts#L182-L538)):**
   - Строгий RFC 3629 валидатор UTF-8 до декодирования (`isValidUtf8`), частотный анализ русских букв и невозможных биграмм (`cp1251`, `cp866`, `koi8-r`, `iso-8859-5`, `utf-16le/be` без BOM), ремонт двойной порчи `UTF-8 → CP1251 → UTF-8` (`repairCp1251DoubleEncoding`, `:418-443`) и защита от записи `U+FFFD` в карточку (`hasEncodingDamage`).
4. **Настоящие потоковые парсеры без OOM:**
   - **CSV/TSV** (`streamDelimitedRows` в `parsers/delimited.ts`);
   - **XLSX** через `yauzl` + потоковый XML-сканер (`parsers/spreadsheet.ts:316-477`) с `ByteLimitTransform` против zip-бомб и чтением `sharedStrings.xml` (нужен лимит на размер `sharedStrings` — см. §1.3);
   - **DBF + Memo (`.fpt`/`.dbt`)** (`parsers/dbf.ts:1-419` + `formats/dbfMemo.ts`) — полностью нативный потоковый разбор dBase III/IV и Visual FoxPro с учётом codepage byte (29-й байт заголовка);
   - **SQLite** на встроенном в Node.js `node:sqlite` (`formats/sqlite.ts:1-271`) — без нативной компиляции C++ `better-sqlite3` под Windows!
   - **DICOM Part 10** (`formats/dicom.ts:1-494`) — читает только первые `256 КБ` файла без пиксельного массива, поддерживает `ISO_IR 144` (кириллица) и `ISO_IR 192` (UTF-8), группирует срезы КТ по `StudyInstanceUID` и `SeriesInstanceUID`.
5. **152-ФЗ Zero-PII профайлер колонок + 5-барьерный анти-галлюцинационный LLM-маппер ([`columnProfile.ts:15-284`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/columnProfile.ts#L15-L284), [`llmMapper.ts:10-43, 197-368`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/llmMapper.ts#L10-L43), [`llmClient.ts:68-288`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/llmClient.ts#L68-L288)):**
   - `maskValueShape` заменяет все буквы на `Я`/`A`, цифры на `9`, отправляя в LLM **только имена колонок, распределения форматов и маски формы** — ноль ФИО, телефонов и дат рождения!
   - 5 жёстких барьеров: закрытый enum `migrationTargetFieldSchema`, запрет дублирующих назначений и несуществующих колонок, проверка `parseRate >= 75%` на реальной выборке, потолок `confidence <= 0.80` (LLM не может пометить поле как «100% проверенное»), ротация провайдеров/ключей через `speech/keyPool.ts`.
6. **Точная копеечная арифметика без float ([`financialAndClinicalNormalizers.ts:19-126`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/normalizers/financialAndClinicalNormalizers.ts#L19-L126), [`sourceMoney.ts:36-70`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/sourceMoney.ts#L36-L70), [`reconcile.ts:177-430`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/reconcile.ts#L177-L430)):**
   - Regex-парсинг строк денег сразу в целые копейки без `parseFloat * 100`, 5-проверочный акт сверки (`row_conservation`, `money_parse_completeness_kopecks`, `money_load_conservation_kopecks`, `patient_identity_completeness`, `blocking_quarantine`), хранение в `BIGINT` (`migration_reconciliations`).
7. **Entity Resolution с защитой от карантина тёзок ([`recordResolution.ts:35-299`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/recordResolution.ts#L35-L299), [`entityLoaderPatients.ts:218-271`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/loader/entityLoaderPatients.ts#L218-L271)):**
   - Blocking-ключи (`phone`, `birthDate`, `surname+initial`) + 2-строчный Левенштейн (`SAME_THRESHOLD = 0.88`, `REVIEW_THRESHOLD = 0.62`); умная обработка `needs_review` при наличии уникального `externalId` (не кладёт в карантин однофамильцев).
8. **Частично-безопасный откат переноса ([`migrationHistory.ts:143-387`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/engineModules/migrationHistory.ts#L143-L387)):**
   - Удаляет строго те записи, которые созданы данным `runId` (по `migration_entity_links`), в обратном порядке зависимостей, **сохраняя** пациентов, к которым клиника уже успела привязать новые визиты или оплаты после миграции.

---

### 1.3. Реестр 19 верифицированных багов, фактологических ошибок и архитектурных дыр текущего движка

Ниже — полный, инструментально подтверждённый список дефектов текущей Системы 1, каждый из которых обязан быть закрыт в Omni-Migrator 2.0:

| # | Класс дефекта | Точная ссылка `[ФАЙЛ:СТРОКА]` | Суть проблемы и реальные последствия для клиники |
|---|---|---|---|
| **D-01** | **Критический пробел сущностей (4 из 15)** | [`loader/index.ts:34-52`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/loader/index.ts#L34-L52) | Загрузчик умеет писать **только 4 сущности**: `patient`, `appointment`, `visit`, `payment`. Для `doctor`, `service` (прейскурант), `tooth_state` (зубная формула), `treatment_plan`, `patient_invoices`, `invoice_items`, `advances/debts`, `family_groups`, `inventory`, `document`, `imaging` возвращается `null`, и все строки молча уходят в `skipped`! |
| **D-02** | **Сломанный Savepoint-хендл в загрузчиках** | [`entityLoaderAppointments.ts:87,179,200,215,303,359,427,442`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/loader/entityLoaderAppointments.ts#L87), [`entityLoaderPayments.ts:173,200,215`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/loader/entityLoaderPayments.ts#L173) | `loadRowInSavepoint` передаёт внутрь callback транзакцию сейвпойнта `sp`, но загрузчики визитов/записей/оплат принимают `(_sp)` и пишут напрямую в внешний `tx` (`tx.insert`/`tx.update`). При откате savepoint на одной битой строке поведение изоляции становится ненадёжным и нарушает контракт Drizzle nested TX. |
| **D-03** | **Потеря связей `doctorId` и падение FK без `externalId`** | [`entityLoaderAppointments.ts:90-92,306-308`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/loader/entityLoaderAppointments.ts#L90-L92), [`entityLoaderPayments.ts:79-81`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/loader/entityLoaderPayments.ts#L79-L81), [`rowTransform.ts:514-520`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/rowTransform.ts#L514-L520) | 1) `doctorRef`, `appointmentRef`, `visitRef` парсятся в `rowTransform.ts`, но **нигде не записываются** в БД (`doctorUserId` у `appointments` и `doctorId` у `visit_diaries` всегда `NULL`!). 2) Пациент ищется строго по `patientLinks.get("id:" + patientRef)` — если в файле оплат/визитов пациент указан по ФИО, телефону или номеру карты без `externalId`, 100% записей улетают в `broken_reference`. |
| **D-04** | **Отключена сверка денег на потоковом воркере** | [`phases.ts:646`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/phases.ts#L646) | `finishRunPhase` передаёт `sourceMoneyTotalKopecks: null` на асинхронном потоковом пути, из-за чего главная финансовая проверка `money_parse_completeness_kopecks` **не работает ни на одном большом прогоне через UI-мастер**! Нужен инкрементальный подсчёт `sourceMoneyTotalKopecks` (`BigInt`) прямо в `stagePipeline.ts` из сырых строковых значений до трансформации с сохранением в `migration_runs.source_money_total_kopecks`. |
| **D-05** | **Однотабличность прогона (нет графа связей)** | [`stagePipeline.ts:79-170`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/streamStageModules/stagePipeline.ts#L79-L170), [`worker.ts:121-123`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/worker.ts#L121-L123) | Один `migration_run` обрабатывает **строго 1 файл и 1 таблицу/лист** (`sheetIndex: 0`, игнорируя остальные листы XLSX и остальные таблицы SQLite/архива!). Кроме того, `stageRunPhase` вызывает `detectSourceShape` заново и теряет `selectedTable`. Реальная миграция клиники — это всегда **пакет (Bundle) из 5–40 связанных таблиц** (`patients` + `doctors` + `services` + `visits` + `teeth` + `invoices` + `payments` + `dicom`). |
| **D-06** | **Фактологические ошибки по СУБД конкурентов** | [`signatures.ts:179,201`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/formats/signatures.ts#L179), [`infodent.ts:6`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/vendorProfiles/profiles/infodent.ts#L6), [`stomx.ts:6`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/vendorProfiles/profiles/stomx.ts#L6) | Грубые неточности в живом коде: 1) `signatures.ts:179` приписывает Firebird системе **IDENT** (IDENT работает на **MS SQL Server**, а Firebird — это **Инфодент** и **Dental4Windows**!); 2) `signatures.ts:201` приписывает MS SQL `.bak` системе **DentalPRO** (DentalPRO — веб-приложение на PHP/MySQL/MariaDB!); 3) `infodent.ts:6` утверждает, что Инфодент — это FoxPro DBF cp866 (Инфодент работает на Firebird/InterBase `.fdb`/`.gdb` `WIN1251`); 4) `stomx.ts:6` называет StomX «чистым облаком», игнорируя десктопный Electron-клиент и реальную структуру JSON/API дампов. |
| **D-07** | **Угаданные колонки в профилях и отсутствие 12 CRM** | [`vendorProfiles/profiles/*.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/vendorProfiles/profiles/allProfiles.ts) | Все 5 русских профилей (`ident`, `dentalpro`, `infodent`, `stomx`, `onec`) заполнены абстрактными догадками (`kod`, `fio`, `summa`) вместо реальных имён таблиц и столбцов (напр., `CLIENTS`/`TREAT`/`JPRICE` Инфодента или `Persons`/`Patients`/`Receptions`/`Bills` IDENT). Полностью отсутствуют профили `Dental4Windows`, `Renovatio`, `МедЛок`, `ArchiMed+`, `iStom`, `МЕДИАЛОГ`, `Клиника Онлайн`, `SQNS`, `Universe-Дента`, `MacDent`, `YCLIENTS/Altegio`. |
| **D-08** | **Архивы `.zip/.7z/.rar` и бинарные БД не читаются** | [`signatures.ts:129-247, 335, 410-424`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/formats/signatures.ts#L335) | Обычный `.zip` (как и `.7z`/`.rar`) помечен `readable: false`! Не читаются `.mdb`/`.accdb` (MS Access), `.fdb`/`.fbk` (Firebird), `.bak`/`.bacpac` (MS SQL), `.sql`/`.dump` (PostgreSQL/MySQL), `.xls` (BIFF8), `.ods`, `.docx`/`.pdf`. Клиника, сбросившая ZIP-архив из выгрузки или бэкап, получает отказ. |
| **D-09** | **Квадратичное `OFFSET` чтение SQLite** | [`formats/sqlite.ts:194`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/formats/sqlite.ts#L194) | `streamSqliteTable` читает таблицу через `SELECT ... LIMIT ? OFFSET ?`. На таблице `500 000` строк на `5400 RPM HDD` это $O(N^2)$ сканирование страниц. Должен использоваться keyset-курсор `WHERE rowid > ? ORDER BY rowid ASC LIMIT ?` (или `WITHOUT ROWID` fallback по PK). |
| **D-10** | **Нерабочая ветка Universal 1–32 и отсутствие конвертера зубных формул** | [`financialAndClinicalNormalizers.ts:302-354`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/normalizers/financialAndClinicalNormalizers.ts#L302-L354) | **Подтверждённый мёртвый код:** для зубов `11–32` ветка Universal (`:333-349`) **никогда не выполняется**, потому что проверка `digits.length === 2` (`:313-325`) перехватывает `11–18`, `21–28`, `31–32` как FDI! Нет дисамбигуации нотации на уровне всей таблицы (наличие `1–10` или `19/20/29/30` доказывает Universal!), нет Palmer/Zsigmondy, нет парсера русской буквенной формулы (`C`, `P`, `Pt`, `R`, `O`, `П`, `К`, `И`, `ИМ`, `В`, `ВК`), нет поверхностей `MODBL` и челюстей `100/101/102` (DentalPRO) / `JU/JL/C` (StomX). |
| **D-11** | **Возвраты (отрицательные суммы) летят в карантин, авансов/долгов нет** | [`rowTransform.ts:750-764`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/rowTransform.ts#L750-L764), [`packages/shared/src/migration.ts:154-205`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/migration.ts#L154-L205) | Любой платёж со знаком «минус» (`-3500.00`, т.е. возврат пациенту) жёстко блокируется как ошибка `invalid_money` вместо создания записи возврата (`status = "refunded"`). В словаре `MigrationTargetField` вообще нет полей `patient.advanceBalanceKopecks`, `patient.debtBalanceKopecks`, `invoice.*`, `treatmentPlan.*`, `tooth.condition`, `tooth.surfaces`. |
| **D-12** | **Построчный INSERT вместо батчей + legacy `*Rub` поля** | [`entityLoaderPatients.ts:282-295`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/loader/entityLoaderPatients.ts#L282-L295), [`entityLoaderPayments.ts:173-192`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/loader/entityLoaderPayments.ts#L173-L192), [`packages/shared/src/migration.ts:176,202,337-339`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/migration.ts#L176) | Строки вставляются по 1 штуке внутри `for (const row of batch)` с отдельным `SAVEPOINT` на каждую строку даже на чистом батче (вместо оптимистического батча `<= 250` строк с fallback на поштучный savepoint только при ошибке батча — ускорение в `15–40×` на `5400 RPM HDD`!). В shared-схеме остались устаревшие поля `service.priceRub`, `payment.amountRub`, `sourceMoneyTotalRub`. |
| **D-13** | **OOM в браузере при выборе большого CSV + хардкод `"legacy"` + поллинг** | [`useMigrationWizardController.ts:166,330,346-375,439`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/migrationModules/useMigrationWizardController.ts#L166) | 1) `:166` вызывает `await file.text()` на ВЕСЬ CSV-файл в оперативку браузера (150 МБ CSV вешает вкладку на 4 ГБ ПК) — нужно читать только `file.slice(0, 65536).text()`! 2) `:330` хардкодит `sourceSystem: "legacy"` вместо опознанного вендора. 3) `:346` использует `setInterval` 1с с отсечкой 180с (большая база грузится >3 мин!) вместо SSE-стрима прогресса. 4) `:439` `runDiscovery` сканирует диск сервера, а не локальный ПК пользователя (нет Electron IPC моста). |
| **D-14** | **Нарушение `routeFactories` и `permission: "public"` на роутах миграции** | [`migrationExecutionRoutes.ts:39-118`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/migrationRoutes/migrationExecutionRoutes.ts#L39-L118), [`migrationRunHandlers.ts:29,96,143`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/migrationRunRoutes/migrationRunHandlers.ts#L29) | `/api/migration/analyze` и `/api/migration/run` всё ещё на голом `app.post` (держат транзакцию PG из глобального `onRoute` во время долгого парсинга и LLM-запросов — риск исчерпания пула из 5–10 коннектов!); `migrationRunHandlers` ставят `permission: "public"` и дублируют ручной `requireClinicalMutationContext`. |
| **D-15** | **JSON/XML-парсеры читают весь файл в RAM (`JSON.parse`)** | [`parsers/structured.ts:188-250`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/parsers/structured.ts#L188-L250), [`uploadStore.ts:210-219`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/uploadStore.ts#L210-L219) | `parseJsonSource` и `readUploadFully` загружают JSON/JSONL/XML целиком в строку в RAM. Для 100 МБ JSON/XML выгрузки из 1С или DentalPRO это `600–900 МБ` V8 heap и гарантированный OOM на `LOW_SPEC` (`1536 МБ`). Требуется потоковый SAX/JSON-токен-парсер и `readline`-стрим для NDJSON. |
| **D-16** | **Отсутствует Delta Cutover (доперенос изменений за выходные)** | Весь `apps/api/src/migration/**` | Нельзя безопасно сделать тестовый перенос в пятницу вечером, поработать выходные в старой CRM и в понедельник утром за 2 минуты долить дельту новых записей/оплат, не затерев тестовые правки, уже внесённые в DENTE. |
| **D-17** | **Отсутствует Electron Auto-Discovery локальных СУБД и Cloud API Pull** | [`electron/src/ipcHandlers.cjs:1-147`](file:///C:/Clinic_MVP/dental-crm/electron/src/ipcHandlers.cjs#L1-L147) | В Electron уже есть отличные модули для КТ-папок, ККТ и LAN, но **ноль IPC-каналов** для обнаружения установленных локальных стоматологических CRM/СУБД (реестр Windows, службы `MSSQL$*`/`FirebirdServer*`, локальные файлы `.fdb`/`.mdb`/`.sqlite`, 1С OData) и прямого read-only чтения без ручной выгрузки Excel. |
| **D-18** | **UI Split-Brain в Настройках** | [`OwnerSettingsSection.tsx:426-437`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/OwnerSettingsSection.tsx#L426-L437), [`SettingsOperationsTabContent.tsx:61-73`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/views/settingsView/tabRenderers/SettingsOperationsTabContent.tsx#L61-L73) | В обоих экранах настроек одновременно живут `<MigrationWizard />` и спрятанный в `<details>` старый `<SettingsImportsTab />`, причём мастер умеет загружать только 1 одиночный файл, не умеет показывать предпросмотр многотабличного пакета, дерево снимков DICOM, человеческий квиз уточнений и интерактивный разбор карантина. |
| **D-19** | **LLM миграции оторван от встроенного `OmniLlmGateway` и `clinicalModelRouter` (BYOK / SOTA)** | [`migration/llmClient.ts:1-18, 68-77, 196`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/llmClient.ts#L1-L18) vs [`ai/omniGateway.ts:63-122`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/omniGateway.ts#L63-L122), [`ai/clinicalModelRouter.ts:18-204`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/clinicalModelRouter.ts#L18-L204), [`ai/router/agentRouterCore.ts:41-250`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/agentRouterCore.ts#L41-L250) | `migration/llmClient.ts` завязан на устаревший `createAIPlanNeuralConfig()` из `treatmentPlanPersonalize.ts` (`DENTAL_SPEECH_POLISH_*`), полностью игнорируя наш мощный встроенный LLM-контур `OmniLlmGateway` + `clinicalModelRouter` (`SOTA_SMART_CASCADE`, `SOTA_FAST_CASCADE`, ротация пула `AgentRouterClient`, `stripReasoning()` для DeepSeek R1 и клинические BYOK-ключи Anthropic/OpenAI/DeepSeek/Groq/Gemini)! В результате в клинике, где ИИ Copilot уже настроен и работает, миграция рапортует «модель отключена». |

---

### 1.4. Карта целевых таблиц PostgreSQL 18 DENTE и критические ловушки при записи

Будущие агенты-загрузчики обязаны учитывать реальную физическую схему PostgreSQL 18 DENTE (195 таблиц под `ENABLE + FORCE ROW LEVEL SECURITY` с `organization_id = current_setting('app.current_tenant')::uuid`). Ниже — точный маппинг сущностей миграции на живые таблицы и **4 смертельные ловушки БД**, обнаруженные при чтении схем:

| # | Сущность Omni-Migrator | Целевая таблица(ы) PG18 DENTE | Файл схемы | Критические ограничения и ловушки |
|---:|---|---|---|---|
| 1 | Филиалы / Кабинеты | `clinics`, `chairs` | [`auth.ts:76-96`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/auth.ts#L76-L96), `schedule/chairsTable.ts` | `clinics.timezone` (по умолчанию `Europe/Samara`) задаёт таймзону разбора наивных дат/времени из старой CRM! |
| 2 | Врачи / Сотрудники | `users`, `doctor_commissions` | [`auth.ts:98-170`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/auth.ts#L98-L170), [`billingInvoicesSchema.ts:112-158`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/billingModules/billingInvoicesSchema.ts#L112-L158) | Мигрированным архивным/бывшим врачам ставить `isActive: false`, `passwordHash: null` (чтобы никто не вошёл под ними), заполнять `specialties` и `role = 'doctor'`. |
| 3 | Прейскурант | `service_catalog_items` (SSOT, алиас `services`) | [`treatmentPlanItemsTable.ts:34-83`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/clinical/treatmentPlans/treatmentPlanItemsTable.ts#L34-L83) | **⚠️ КАНОН КОПЕЕК (`DDL 0309 ROT-015`):** колонки `priceRub`/`basePriceRub` снесены в пользу `BIGINT` `priceKopecks` и `basePriceKopecks` (+ `salaryPriceKopecks` для ЗП IDENT, `order804nCode` через `matchOrder804nNomenclature`). |
| 4 | Семейные группы | `family_groups` | [`familyGroupsTable.ts:18`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/patientsSchema/loyaltyModules/familyGroupsTable.ts#L18) | Создаются ДО пациентов (`balance` + `balanceKopecks`), затем линк в `patients.familyGroupId`. |
| 5 | Пациенты | `patients`, `patient_duplicate_merge_queues` | [`patientCore.ts:20-120`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/patientsSchema/patientCore.ts#L20-L120) | Паспорт/СНИЛС/аллергии/номер карты старой CRM (`legacyExternalId`, `legacyCardNumber`, `legacyMetadata`, `discountPercent`, `referralSource`) — в структурированный `administrative_profile` (`PatientAdministrativeProfile`), **НИКОГДА** не сливать баланс в `notes`! Пограничные дубли (`0.62–0.88`) класть в `patient_duplicate_merge_queues`. |
| 6 | Расписание (Записи) | `appointments` | [`appointmentsTable.ts:20-137`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/schedule/appointmentsTable.ts#L20-L137) | **🛑 СМЕРТЕЛЬНАЯ ЛОВУШКА #1 (4D GIST EXCLUSION):** В БД действуют 4 exclusion-ограничения (`appointments_doctor_overlap_excl`, `appointments_chair_overlap_excl`, `appointments_assistant_overlap_excl`, `appointments_patient_overlap_excl`) с условием `WHERE is_overbooking = false` и `CHECK (starts_at < ends_at)`! Для **прошлых завершённых** приёмов при конфликте `23P01` загрузчик повторяет вставку с `isOverbooking: true` + `hasScheduleConflict: true` и предупреждением, а не теряет историю в карантине! |
| 7 | Клинические приёмы и Дневники | `visits`, `visit_diaries`, `egisz_multiple_diagnoses` | [`visitsSchema.ts:22-181`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/clinical/visitsSchema.ts#L22-L181) | `visits` хранит сводку приёма (`complaint`, `anamnesis`, `objectiveStatus`, `diagnosis`, `treatmentPlan`, `signedAt`), а `visit_diaries` — структурированный протокол с `doctorId`, `authorId`, `diagnosisIcd10`, `diagnosisTooth`, `statusLocalis`, `treatmentDescription`. Исторические закрытые дневники переносить с `isLocked: true` и `doctorId`. |
| 8 | Зубная формула (Одонтограмма) | `tooth_states`, `tooth_state_history` | [`odontogramSchema.ts:17-118`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/clinical/odontogramSchema.ts#L17-L118) | Уникальный индекс `(organization_id, patient_id, tooth_number)` на `tooth_states`! Все хронологические снимки пишутся в `tooth_state_history` (`changedAt`, `visitId`, `changedByUserId`), а актуальное состояние — в `tooth_states` (`ON CONFLICT DO UPDATE`). |
| 9 | Планы лечения | `treatment_plans`, `treatment_plan_stages`, `treatment_plan_items_new`, `treatment_items` | [`treatmentPlansTable.ts:28-157`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/clinical/treatmentPlans/treatmentPlansTable.ts#L28-L157), [`treatmentPlanItemsTable.ts:95-226`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/clinical/treatmentPlans/treatmentPlanItemsTable.ts#L95-L226) | Этапы (`treatment_plan_stages`), позиции (`treatment_plan_items_new`, `treatment_items`), синхронные `totalPriceKopecks` + `totalPrice` (0 `*_rub`), привязка `toothNumber`/`toothCode`. |
| 10 | Счета и Позиции нарядов | `patient_invoices`, `invoice_items` | [`billingInvoicesSchema.ts:19-79, 183-230`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/billingModules/billingInvoicesSchema.ts#L19-L79) | **🛑 КАНОН `DDL 0309 ROT-015` (0 `*_rub`):** В `patient_invoices` осталась единственная каноническая денежная колонка `totalPriceKopecks` (`BIGINT`, `totalAmountRub`/`totalRub` снесены!). Загрузчик пишет строго `totalPriceKopecks` + `invoice_items` (`unitPriceKopecks`, `totalPriceKopecks`) и связывает `visitId`/`treatmentPlanId`. |
| 11 | Платежи, Возвраты, Авансы и Долги | `payments`, `advance_deposit_taggings`, `patient_invoices` | [`billingPaymentsAndFiscalSchema.ts:27-115, 185-214`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/billingModules/billingPaymentsAndFiscalSchema.ts#L27-L115) | **🛑 СМЕРТЕЛЬНАЯ ЛОВУШКА #3 (САЛЬДО АПЕРТУРЫ):** 1) В `payments` писать строго `amountKopecks` (`BIGINT`, `amountRub` снесён в `DDL 0309`), уникальный `clientMutationId = "mig:<runId>:<sourceSystem>:..."` гарантирует идемпотентность! 2) Возвраты нормализовать через `buildCanonicalRefundPaymentAmounts` (`status = "refunded"`, отрицательный `amountKopecks`), безнал — мимо наличного ящика `"main"`. 3) **Открывающие остатки:** `opening_advance` → `payments` + `advance_deposit_taggings`, `opening_debt` → `patient_invoices` (`status = "unpaid"`, `totalPriceKopecks`), строго сверяемые в Акте сверки! |
| 12 | Склад / Расходники | `inventory_items` | `inventory/inventoryItemsTable.ts` | Перенос номенклатуры материалов (`pricePerUnitKopecks`, `unitCostKopecks`), остатков и порогов (при отсутствии склада — мягкий пропуск без ошибок). |
| 13 | Снимки (DICOM / Фотопротокол) и Документы | `imaging_studies`, `visit_examination_photo_links`, `generated_documents`, `attachments` | `imaging.ts:33-115`, `clinical/visitsSchema.ts:247`, `clinical/documents/generatedDocumentsTable.ts:29` | Метаданные DICOM индексируются чтением только первых 256 КБ заголовка (без пикселей в RAM) + потоковый SHA-256 при `concurrency = 1`; несопоставленные снимки попадают в `bindingStatus = "unassigned"`. |

> **🛑 СМЕРТЕЛЬНАЯ ЛОВУШКА #4 (`BigInt` JSON & `FORCE RLS` & Таймзоны):**
> 1. Все суммы в копейках (`bigint mode: "bigint"`) перед `reply.send()` и сохранением в `jsonb` ОБЯЗАНЫ сериализоваться в строку или безопасный `number` (`kopecksToJson`), иначе Fastify упадёт с `TypeError: Do not know how to serialize a BigInt`.
> 2. Вся фоновая работа загрузчика и воркера идёт вне HTTP-запроса — каждый батч обязан оборачиваться в короткий `withTenantWriteCtx(organizationId, ...)` (или `withTenantReadCtx` на чтение) — **никогда** голый `db` (молча отдаёт `[]` под `FORCE RLS`) и **никогда** одна длинная TX на весь прогон!
> 3. Все наивные даты без часового пояса из Excel/DBF/Firebird/MS SQL (`"2025-04-12 14:30:00"`) интерпретируются строго в `clinics.timezone` (уже заложено в `loader/timezonePolicy.ts`), без UTC-сдвига `toISOString().slice(0, 10)`.


---

## РАЗДЕЛ 2. ЭНЦИКЛОПЕДИЯ ФОРМАТОВ РЫНКА CRM, ПРОИЗВОЛЬНЫХ СУБД И ФАЙЛОВЫХ СВАЛОК

> **Принцип строгой честности (T.A.R.S.):** Для закрытых коммерческих МИС (где вендоры защищают физическую схему БД коммерческой тайной) в досье ниже жёстко разделены:
> - **[ПОДТВЕРЖДЕНО]** — факты, подтверждённые официальной документацией, живыми API-дампами из `docs/competitive-audit/` или проверенным реверс-инжинирингом;
> - **[ИНТРОСПЕКЦИЯ В РАНТАЙМЕ]** — схемы, имена таблиц/колонок которых меняются от версии к версии и **обязаны** извлекаться динамически через системные каталоги СУБД (`INFORMATION_SCHEMA`, `RDB$RELATIONS`, `sqlite_master`) + граф FK + профайлер Omni-Migrator 2.0, без хардкода одного-единственного имени колонки.

---

### 2.1. Группа 1 — Лидеры рынка российских стоматологических CRM (`IDENT`, `DentalPRO`, `Инфодент`, `StomX`)

#### 2.1.1. IDENT (ООО «Айдент», `dent-it.ru`)

| Параметр | Верифицированные данные |
|---|---|
| **Тип развёртывания и СУБД** | **[ПОДТВЕРЖДЕНО]** Локальный Windows-клиент (`IDENT.exe`, WPF/.NET) + фоновый рентген-демон (`IDENT.Xray.exe`) + локальный сервер **Microsoft SQL Server** (`.mdf`/`.ldf`, бэкапы `.bak`, служба Windows `MSSQL$*` / `MSSQLSERVER`). *Важно: текущая пометка в [`signatures.ts:179`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/formats/signatures.ts#L179) о Firebird — **ошибка** и подлежит исправлению.* |
| **Кодировка и даты** | MS SQL `NVARCHAR` (UTF-16LE / UCS-2) и `VARCHAR` (`Cyrillic_General_CI_AS`, CP1251); Excel-выгрузки отчётов — `.xlsx` (UTF-8) / `.csv` (часто CP1251 с `;`). Даты в БД — локальный `DATETIME`/`DATETIME2` без часового пояса (интерпретировать в `clinics.timezone`). |
| **Официальные каналы экспорта и «враждебность»** | **[ПОДТВЕРЖДЕНО]** Штатной кнопки «Выгрузить всю базу в другую CRM» нет. Публичного облачного REST API «из коробки» нет (доступ к БД/партнёрскому интеграционному шлюзу выдаётся поддержкой по запросу). Доступные пути для клиники: **(А)** прямой Read-Only доступ к локальному MS SQL (через Electron коннектор `tedious` под правами `db_datareader` или Windows Integrated Auth); **(Б)** файл бэкапа `.bak` / отсоединения `.mdf+.ldf` (разворачивание во временный SQL Server Express / LocalDB в Electron); **(В)** выгрузка отчётов и реестров в `.xlsx` из интерфейса IDENT (пациенты, счета, наряды, прайс-лист, остатки авансов/долгов). |
| **Ключевые сущности и специфика схемы** | **[ПОДТВЕРЖДЕНО]** Официальные интеграционные таблицы (`EXTERNAL_CRMS_REVERSE_ENGINEERING_REPORT.md:195-240`): `IDENT_FinishedCalls`, `IDENT_OngoingCalls`, `IDENT_Tickets`, `IDENT_Intervals`. **[ИНТРОСПЕКЦИЯ В РАНТАЙМЕ]** Внутри `dbo.*` сущности разделены на: `Persons` (физлица: пациенты + сотрудники + законные представители) → `Patients` (номер карты, скидка, ответственный врач, статус лояльности) → `Receptions` (записи и состоявшиеся приёмы) → `Orders` (**Наряды** — услуги, зубы, диагнозы, цена для ЗП `SalaryPrice`, скидки) → `Bills` (**Счета**) → `Payments` (**Оплаты**, авансы, внутренний лицевой счёт, фискализация 54-ФЗ). Физические имена таблиц в разных версиях IDENT различаются — коннектор **обязан** читать `INFORMATION_SCHEMA.TABLES`, `INFORMATION_SCHEMA.COLUMNS` и `sys.foreign_keys`! |
| **Зубная формула** | FDI (`11–48`, молочные `51–85`) + привязка к наряду/осмотру; в печатных тегах `{ПервичныйОсмотр.ЗубнаяФормула}` встречаются русские буквенные сокращения (`C`, `P`, `Pt`, `R`, `П`, `К`, `О`, `И`). |
| **Деньги, ЗП и критические ловушки** | 1. **Наряд != Счёт != Платёж:** сумма оказанных услуг лежит в Наряде, выставление к оплате — в Счёте, фактический кэшфлоу и авансы — в Платежах. Нельзя суммировать Наряды и Платежи вместе! 2. **Лицевой счёт пациента (Аванс/Долг):** критично сверять итоговое сальдо на дату среза. 3. **Прайс для ЗП (`SalaryPrice`):** у каждой услуги в IDENT отдельная база расчёта зарплаты врача — переносить прямо в `service_catalog_items.salary_price_kopecks`! 4. **Снимки:** хранятся вне MS SQL в базах визиографов (Sidexis, Romexis, EzDent-i, Owandy) через `IDENT.Xray.exe` — подхватывать отдельным DICOM/папочным сканером Electron. |
| **Пайплайн переноса в DENTE** | **Путь 1 (2 щелчка в Electron):** Auto-Discovery находит службу `MSSQL$*` и БД с таблицами `IDENT_*` / `Persons+Patients` → Read-Only интроспекция `INFORMATION_SCHEMA` + `sys.foreign_keys` → потоковое чтение keyset-батчами `250` строк → Dry-Run сверка → Load. **Путь 2 (Web/архив):** Приём `.bak` (через локальный LocalDB-мост Electron) или набора `.xlsx`/`.csv` отчётов IDENT + папки снимков. |

---

#### 2.1.2. DentalPRO (`dental-pro.online`, PHP Mivio/MVGen + React `expo26`)

| Параметр | Верифицированные данные |
|---|---|
| **Тип развёртывания и СУБД** | **[ПОДТВЕРЖДЕНО]** Облачная SaaS-система (`https://app.dental-pro.online`, `*.dm.dental-pro.online`), бэкенд PHP (Mivio/MVGen) + **MySQL / MariaDB** + React SPA расписания (`expo26`) + Capacitor Mobile APK. *Важно: пометка в [`signatures.ts:201`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/formats/signatures.ts#L201) о MS SQL `.bak` — **ошибка** и подлежит исправлению.* |
| **Кодировка и даты** | UTF-8 (`utf8mb4` в MySQL-дампах и JSON API); Excel-выгрузки — `.xlsx` (UTF-8) / `.csv` (UTF-8 BOM или CP1251). Даты в API строго `"YYYY-MM-DD HH:mm:ss"` в локальном времени клиники (`mvcfg.timezone_offset`). |
| **Каналы экспорта и извлечения данных** | **[ПОДТВЕРЖДЕНО]** 1. **Штатный экспорт в `.xlsx`/`.csv`** списков пациентов, отчётов кассы, прайс-листа, остатков склада из веб-интерфейса. 2. **Официальный `.sql` дамп MySQL** по запросу клиники в техподдержку при переезде (разбирается потоковым MySQL SQL-лексером Omni-Migrator 2.0 без разворачивания MySQL!). 3. **Cloud API Pull (авторизованная сессия/ключ клиники):** верифицированные маршруты из `ENTITIES_DATA_MODELS.ts` и `EXTERNAL_CRMS_REVERSE_ENGINEERING_REPORT.md:93-131`:<br>- Пациенты и балансы: `/api/mobile/client/search`, `/api/mobile/client/info`, `/api/grandbazar/client/balance`, `/cbase/search.json`, `/medblock/cardnumbers/get`<br>- Расписание/Врачи/Кресла: `/schedule/staticData`, `/api/mobile/schedule`, `/api/mobile/chairs`, `/visits/schedule/api`<br>- Зубная формула: `/api/mobile/appointments/dentitionVariantList`, `/api/mobile/appointments/dentitionVariantDetail`, `/medblock/toothsmap/inject`<br>- Планы лечения: `/medblock/simpleplan/*`, `/medblock/finplan/*`, `/api/mobile/client/variants`<br>- Медиа/Снимки: `/api/mobile/client/mediafiles/files`, `/api/mobile/client/mediafiles/folders`, `/api/mobile/client/mediafiles/filesBulkDownload`<br>- Склад и ЗТЛ: `/api/mobile/owner/warehouse/left`, `/orders/orders/*`. |
| **Специфика схемы и сущностей** | **[ПОДТВЕРЖДЕНО]** (`ENTITIES_DATA_MODELS.ts:143-368`):<br>- **Пациент:** единый `id`, но `cardNumbers: Record<branchId, string>` (разные номера карт 043/у в разных филиалах!), массив `phones[]`, `snils`, `passport`, `discountPercentage`, `referralSource`, раздельные `personalBalance` (аванс), `debtTotal` (долг), `availableBonus` (бонусы).<br>- **Расписание:** 17 статусных флагов (`schi-1..schi-17`: `critical_disease`, `first_record`, `insurance`, `credit`, `unpayed`, `pays`, `workorder`) и типы записей `record` vs `service` (обед/планёрка — **не переносить как приёмы пациентов!**).<br>- **Планы лечения:** разделены на `SimplePlan` (клинические этапы) и `FinPlan` (финансовый план/рассрочка/ДМС) — при миграции в DENTE сливать в единый `treatment_plans` + `treatment_plan_stages` + `treatment_plan_items_new` с дедупликацией по `planId`, чтобы не задвоить смету! |
| **Зубная формула** | **[ПОДТВЕРЖДЕНО]** FDI `11–48`, молочные `51–85`, **спецкоды челюстей `100` (Обе челюсти), `101` (Верхняя), `102` (Нижняя)** (`toTooth()`). Поверхности: `vestibular`, `oral`, `occlusal`, `mesial`, `distal`, `cervical`, `root`. Статусы: `healthy`, `caries`, `pulpitis`, `periodontitis`, `filling`, `crown`, `implant`, `extracted`, `absent`, `mobility`, `root_remnant`, `temporary_filling` + `diagnosisCodesMkb10[]`. |
| **Критические ловушки** | 1. **Слитые ручные корректировки в наряде:** поля `cost` vs `manuallyCost` vs `manuallyDiscount` (см. `TOOTHMAP_AND_ODONTOGRAM_REVERSE.md:33-39`) — итоговую сумму позиции считать по `manuallyCost ?? cost`. 2. **Дубль SimplePlan + FinPlan:** обязательно проверять связь `finplan -> simpleplan`, чтобы не удвоить планируемую выручку. 3. **Служебные блоки расписания (`popover.type === "service"` / `type === "blocked"`):** отфильтровывать от клиентских `appointments`. |

---

#### 2.1.3. Инфодент / Инфоклиника (Smart Delta Systems, `sdsys.ru` / `infoclinica.ru`)

| Параметр | Верифицированные данные |
|---|---|
| **Тип развёртывания и СУБД** | **[ПОДТВЕРЖДЕНО]** Локальный Windows-клиент (Delphi/C++) + СУБД **Firebird / InterBase** (обычно **Firebird 2.5** `ODS 11.2` или **Firebird 3.0** `ODS 12.0`). Файлы базы: **`.fdb`** / **`.gdb`**, транспортные бэкапы `gbak`: **`.fbk`**. *Важно: текущее описание в [`infodent.ts:6`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/vendorProfiles/profiles/infodent.ts#L6) о FoxPro DBF cp866 — **фактическая ошибка** и подлежит замене!* |
| **Кодировка и даты** | **[ПОДТВЕРЖДЕНО]** В базе данных Firebird почти всегда **`WIN1251`** (`CP1251`). При любом подключении (через `node-firebird` / `fbclient` / ODBC) ОБЯЗАТЕЛЬНО задавать `CHARSET=WIN1251`, иначе все кириллические `VARCHAR`/`CHAR` и текстовые `BLOB SUB_TYPE 1` придут битыми! Экспорт из FastReport в CSV/Excel часто в `CP1251` с `;`. |
| **Каналы экспорта и извлечения данных** | **[ПОДТВЕРЖДЕНО]** 1. **Прямой Read-Only коннект к Firebird (Electron):** подключение к локальной службе `FirebirdServer*` (порт `3050`, `localhost` или LAN-IP) под `SYSDBA` (или read-only учёткой) — пароль `SYSDBA` в установках Инфоклиники/Инфодента обычно изменён с `masterkey` на клиникальный (мастер просит его у администратора или предлагает скормить `.fbk`/`.fdb` копию). 2. **Файл `.fdb` / `.fbk` напрямую (Electron Embedded Firebird):** восстановление `.fbk` локальной утилитой `gbak -c` во временную `.fdb` (снимает конфликт версий ODS 11.2 vs 12.0 и гарантирует 0 блокировок боевой базы клиники!) либо открытие `.fdb` в read-only режиме через встроенный `fbclient.dll`. 3. **Выгрузки отчётов FastReport** в `.xlsx`/`.csv` (уже есть донорские алиасы в [`infodentAliases.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/imports/infodentAliases.ts) — перенести в `vendorProfiles/profiles/infodent.ts`). |
| **Ключевые сущности и интроспекция схемы** | **[ПОДТВЕРЖДЕНО]** Системный каталог Firebird даёт 100% точную карту таблиц, колонок и FK: `RDB$RELATIONS` (`RDB$SYSTEM_FLAG = 0 AND RDB$VIEW_BLR IS NULL`), `RDB$RELATION_FIELDS`, `RDB$RELATION_CONSTRAINTS`, `RDB$REF_CONSTRAINTS`. **[ТИПИЧНЫЕ СЕМЕЙСТВА ТАБЛИЦ ИНФОДЕНТ/ИНФОКЛИНИКА]** (подлежат автоматической верификации по каталогу и графу FK): `CLIENTS` (ключ `PCODE`, ФИО `FAM`/`IM`/`OTCH` или `LASTNAME`/`FIRSTNAME`/`MIDNAME`, `BDATE`), `DOCTOR` (ключ `DCODE`), `FILIALS`/`FILIAL`, `SCHEDULE`/`SCHED`, `WLIST` (лист ожидания), `TREAT` (оказанное лечение, `TREATCODE`), `CLHIST` (история болезни/дневники, `BLOB SUB_TYPE 1` — часто RTF или текст в `WIN1251`!), `JPRICE` (прайс-листы), `SCHET` (счета), `KASSA`/`PAYMENTS` (оплаты), `TREATPLAN` (планы лечения), зубная формула (`TFORMULA`/`DFORMULA` и родственные таблицы). |
| **Зубная формула и RTF-дневники** | 1. **RTF в `BLOB SUB_TYPE 1` (вкл. вырезание `{\pict...}` бинарников!):** в Delphi-системах вроде Инфодента дневники осмотров в `CLHIST` нередко хранятся как **RTF** (`{\rtf1\ansi\ansicpg1251...\'cf\'e0...}`), порой с вшитыми hex-дампами `{\pict...}` WMF/BMP на 300 КБ! Конвертер обязан детектировать префикс `{\rtf`, сначала **удалять/заменять бинарные группы `{\pict...}` / `{\object...}`**, затем стриппить RTF-теги с декодированием `\'xx` из `CP1251` в чистый UTF-8 текст! 2. Зубная формула в БД — реляционные строки `(PCODE, TOOTH_NUM, STATE_CODE, DATE)` по FDI + классическая русская буквенная символика (`C/P/Pt/R/П/К/О/И`). |
| **Критические ловушки** | 1. **Блокировка живого `.fdb`:** никогда не копировать активный `.fdb` файловой копией на лету (риск коррупции транзакций) — использовать либо Read-Only SQL-подключение к запущенному Firebird (`ISOLATION LEVEL READ COMMITTED READ ONLY`), либо `gbak -b` (онлайн-бэкап без остановки клиники!). 2. **ODS несовместимость:** FB 2.5 (`ODS 11.2`) нельзя открыть напрямую сервером FB 3.0/4.0 — для сырого `.fdb` проверять байты ODS в заголовке файла (смещение `0x12`, `uint16le`: `11` = FB 2.x, `12` = FB 3.0, `13` = FB 4.0) и подбирать совместимый движок или просить `.fbk`. 3. **Снимки вне `.fdb`:** рентген и фотопротоколы лежат в `Storage`/`Images`/`DICOM` на сервере, а в `.fdb` только относительные пути — сопоставлять при пакетном импорте папки. 4. **Многофилиальные префиксы генераторов:** ID могут быть составными `(FILIAL_ID, PCODE)` — учитывать составной PK в `migration_entity_links.source_entity_id` (`"<filialId>:<pcode>"`). |

---

#### 2.1.4. StomX (`stomx.ru`, Yandex Cloud + Electron 31 / Angular 20)

| Параметр | Верифицированные данные |
|---|---|
| **Тип развёртывания и СУБД** | **[ПОДТВЕРЖДЕНО]** Облачная SaaS-платформа (серверы в Яндекс.Облаке, 152-ФЗ) с нативным кроссплатформенным десктопным клиентом **Electron 31 + Angular 20** (Windows/macOS/Linux) и веб-доступом. Прямой SQL-доступ к облачной БД для клиник закрыт. |
| **Кодировка и даты** | UTF-8 (JSON API, `.xlsx` отчёты); локальные консольные утилиты (КриптоПро) в CP1251, сами клинические данные — UTF-8. Даты в ISO-8601 / `"YYYY-MM-DD HH:mm:ss"`. |
| **Каналы экспорта и извлечения данных** | **[ПОДТВЕРЖДЕНО]** (`STOMX_REVERSE_ENGINEERING_BIBLE.md:403-750`):<br>1. **Cloud API Pull (партнёрский/клиентский токен StomX):** верифицированный каталог REST-эндпоинтов:<br>- Персонал и пациенты: `GET /api/users/clients`, `GET /api/users/doctors`, `GET /api/users`, `GET /api/users/dismissed`<br>- Расписание и визиты: `GET /api/calendar/appointments/`, `GET /api/planned-appointments`, `GET /api/real-appointments`, `GET /api/calendar/workplace`<br>- ЭМК и одонтограмма: `GET /api/outpatient/card/{id}`, `GET /api/outpatient/teeth`, `GET /api/outpatient/history`, `GET /tooth-formula`, `GET /api/outpatient/somatic-safety`, `GET /api/outpatient/perio-chart`<br>- Планы лечения: `GET /api/medplans?expand=doctor,medplanProcedures,procedures`<br>- Финансы и прайс: `GET /api/invoices`, `GET /api/invoices/procedures/tree`, `GET /api/invoices/receivable` (долги!), `GET /api/cash/operation-list`, `GET /api/installments`, `GET /balance`<br>- Склад и ЗТЛ: `GET /api/stock/items`, `GET /api/stock/balances`, `GET /api/stock/techno-cards`, `GET /api/dental/orders`.<br>2. **Экспорт отчётов в `.xlsx`/`.csv`** из кабинета руководителя + JSON-выгрузки. |
| **Зубная формула (89 дефектов + 3 слоя)** | **[ПОДТВЕРЖДЕНО]** (`STOMX_REVERSE_ENGINEERING_BIBLE.md:84-142`):<br>- Взрослые `11–48` (`is_child: 0, type: "T"`), молочные `51–85` (`is_child: 1, type: "T"`), **челюстные сущности: `JU (id:54)` верхняя, `JL (id:55)` нижняя, `C (id:53)` окклюзия (`type: "J"`)**.<br>- Точная таблица ID дефектов (`catalogs/tooth-defects`): `1=Отсутствует(О)`, `3=Пломба(П)`, `4=Коронка(К)`, `5=Искусственный зуб(И)`, `6=Кариес(С)`, `7=Пульпит(Р)`, `8=Периодонтит(Pt)`, `9=Корень(R)`, `10..12=Пародонтит AI..AIII`, `13=Имплантат(ИМ)`, `14=Винир(В)`, `15=Вкладка(ВК)`, `58=Кариес корня(CR)`, `60=Дефект пломбы(Дп)`, `61=Клиновидный дефект(Кд)`, `76=Дефект коронки(Дк)`, `90=Каналы лечены(Кл)`, `91=Накладка(НК)`.<br>- Поверхности: `O, M, D, V, L` (эндпоинт `/teeth-meta`).<br>- Отдельный прозрачный рентген-слой `rg_klkt` (не затирает терапевтический статус!) и ортодонтический слой `anomaly`. |
| **Критические ловушки** | 1. **6 изолированных кассовых счетов** (`Основная касса`, `Эквайринг`, `Р/с`, `ДМС`, `Доп. касса`, `Касса расходов`) — корректно мапить метод оплаты (`cash` / `card` / `bank_transfer` / `insurance`) и не путать внутренние перемещения/инкассацию с оплатами пациентов! 2. **Рассрочки (`/api/installments`):** переносить вместе с `treatment_plans` (`isInstallment: true`) и графиком платежей. 3. **Локальные пути КТ:** StomX Electron хранит локальные ссылки `outpatient_kt_file` / `outpatient_kt_dir` — при миграции на том же ПК через DENTE Electron можно автоматически подхватить и проиндексировать локальные КТ-папки без ручного поиска! |


---

### 2.2. Группа 2 — Российские и СНГ медицинские и стоматологические CRM (12 систем)

#### 2.2.1. 1С:Медицина. Стоматологическая клиника / БИТ.Управление медцентром (`1c.ru`, `stoma1c.ru`)
- **Архитектура и СУБД [ПОДТВЕРЖДЕНО]:** Платформа `1С:Предприятие 8.3`: файловый вариант (`1Cv8.1CD`, проприетарный бинарный контейнер) или клиент-серверный (`MS SQL Server` / `PostgreSQL`, где таблицы обфусцированы в технические имена вида `_Reference123`, `_Document456` — прямой SQL-доступ без словаря метаданных 1С хрупок и не рекомендуется).
- **Канонический путь извлечения («2 щелчка»):**
  1. **Стандартный интерфейс OData (`1С:Предприятие 8.3`) [ПОДТВЕРЖДЕНО]:** `http://<host>/<base>/odata/standard.odata/` с ответами в `JSON` (`?$format=json`) или `Atom XML` (`?$format=xml`), фильтрацией `$filter=DeletionMark eq false` и keyset/skip пагинацией (`$top=250&$skip=...`). **Суперсила OData:** запрос `GET /odata/standard.odata/$metadata` автоматически возвращает полную XML-схему **любой** допиленной конфигурации 1С (включая `БИТ`, `1С-Рарус`, `1С:Медицина. Поликлиника` и самописные доработки клиники)! Типовые объекты: `Catalog_ФизическиеЛица`, `Catalog_Пациенты`, `Catalog_Сотрудники`, `Catalog_Номенклатура`, `Catalog_Склады`, `Document_ПриемПациента` / `Document_ОказаниеУслуг`, `Document_ПриходныйКассовыйОрдер`, `AccumulationRegister_ВзаиморасчетыСПациентами`.
  2. **План обмена XML (`EnterpriseData` / `CommerceML 2.09 / 3.1`)** — переиспользовать существующий модуль DENTE `apps/api/src/services/finance/commerceMl/` для прайсов, номенклатуры и актов.
  3. **Выгрузки табличных документов в `.xlsx`/`.xls`/`.csv`** (часто `CP1251` или UTF-8 BOM, с «шапками» отчёта на первых 3–8 строках и итоговой строкой «Итого» внизу — потоковый детектор заголовков и фильтр итоговых строк обязательны!).
  4. **Локальный Windows-мост (резерв):** COM-коннектор `V83.COMConnector` при наличии установленного клиента 1С без веб-публикации OData (опциональный скрипт-экспортёр).
- **Критические ловушки:** `DeletionMark = true` (помеченные на удаление объекты **обязаны** фильтроваться, иначе в DENTE попадут удалённые дубли и отменённые оплаты!); `Ref_Key` в формате GUID (`00000000-0000-0000-0000-000000000000` означает `NULL`-ссылку в 1С!).

#### 2.2.2. Dental4Windows (D4W, Centaur Software) / Dental4Web
- **Архитектура и СУБД [ПОДТВЕРЖДЕНО]:** Современный On-Premise D4W работает на **Firebird / InterBase** (`.fdb`/`.gdb`), исторические/архивные версии — на **Paradox** (`.db` + BDE), облачная редакция **Dental4Web** — через партнёрский REST API (`x-api-key`, экосистема Halo Connect).
- **Каналы извлечения:** 1) Прямой Read-Only Firebird коннектор или `.fbk`/`.fdb` (как у Инфодента, через `RDB$RELATIONS` + `CHARSET=WIN1251`/`UTF8`); 2) Структурированный **XML-экспорт D4W** (в DENTE уже есть донорский модуль [`d4wParser.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/imports/d4wParser.ts) + `d4wExtractors.ts` — перевести на потоковый XML-сканер `streamingXmlRowScanner.ts` и интегрировать в Систему 1!); 3) CSV/XLSX выгрузки отчётов.
- **Зубная формула и ловушки:** Нормализованные таблицы состояний/поверхностей зубов по FDI + в международных сборках возможна нотация Palmer/Universal (обязательна автодетекция нотации на уровне таблицы!). Устаревшие файлы Paradox `.db` помечать честной диагностикой с инструкцией конвертации в CSV/SQLite, если BDE недоступен.

#### 2.2.3. Renovatio Clinica (`app.rnova.org`, `rnova.ru`)
- **Архитектура и СУБД [ПОДТВЕРЖДЕНО]:** Облачная SaaS-платформа + коробочная версия **On-Premise на PostgreSQL**.
- **Канонический путь извлечения («2 щелчка»):**
  1. **Официальный публичный REST API [ПОДТВЕРЖДЕНО]:** `POST https://app.rnova.org/api/public/{METHOD_NAME}` с параметром `api_key` (генерируется администратором клиники в «API ключи»), JSON-конверт `{ "error": 0, "data": [...] }`. Верифицированные методы: `getPatients` / `getPatient` (включает СНИЛС, ИНН, полисы ОМС/ДМС, `has_account`), `getAppointments` (визиты, врачи, кабинеты, филиалы, статусы), `getInvoices` / v2 (счета, детализация услуг, оплаты, плательщики).
  2. **Для On-Premise:** прямой Read-Only коннектор к PostgreSQL (`information_schema.tables` + `pg_constraint`) или `.sql`/`.dump`.
  3. **Встроенный экспорт реестров** в `.xlsx`/`.csv`.
- **Ловушки:** HTTP-метод — **строго `POST` даже для чтения** (`getPatients`), ошибки приходят внутри `200 OK` с `"error": 1` (обязательно проверять `body.error === 0`, а не только `res.ok`!).

#### 2.2.4. МедЛок (`medlock.ru`, экосистема МедРокет / ПроДокторов / МедФлекс)
- **Архитектура и «враждебность» [ПОДТВЕРЖДЕНО]:** Облачная МИС без открытого публичного REST API для сторонних CRM. Внешний обмен реализован через медицинскую шину **МедФлекс (`medflex.ru`)** (расписание, врачи, прайсы, история приёмов в регламентированном объёме).
- **Критическая ловушка экспорта [ПОДТВЕРЖДЕНО]:** Встроенная кнопка «Пациенты → Экспорт для рекламы» **хеширует/шифрует персональные данные** для таргета и непригодна для переноса медкарты!
- **Канонический путь извлечения:** 1) Выгрузка отчётов в `.xlsx`/`.csv` из аналитических и реестровых экранов МедЛок; 2) Запрос полной выгрузки базы клиники в машиночитаемом виде (`.xlsx`/`.csv` пакет) через поддержку `help@medrocket.ru` по праву оператора ПДн (152-ФЗ); 3) Подключение шины МедФлекс (если клиника уже активировала интеграцию) для прайс-листа, врачей и актуального расписания.

#### 2.2.5. ArchiMed+ / АрхиМед+ (`archimed.pro`)
- **Архитектура и СУБД [ПОДТВЕРЖДЕНО]:** Коробочная/сетевая МИС на **Firebird** (`.fdb`, включая выделенные базы снимков вроде `IMAGE_0001.FDB`, `DICOMDB.FDB`), плюс модули Web-API (REST/SOAP) и поддержка HL7/DICOM.
- **Каналы извлечения:** 1) Прямой Read-Only Firebird коннектор / `.fbk` (идентичный конвейер с Инфодентом, `CHARSET=WIN1251`/`UTF8`, автоинтроспекция `RDB$RELATIONS`); 2) Специальный обработчик `DICOMDB.FDB` / `IMAGE_*.FDB` (извлечение метаданных и ссылок/BLOB снимков потоком без загрузки всех картинок в RAM!); 3) Выгрузка `.xlsx`/`.csv`/`.xml` и DICOM-папок.

#### 2.2.6. iStom
- **Архитектура и каналы извлечения [ПОДТВЕРЖДЕНО]:** Специализированная стоматологическая CRM/МИС (облачная и локальная редакции). Доступные каналы: 1) JSON REST API (пациенты, расписание, статусы лечения, прайс-листы) при получении токена клиники; 2) Штатный экспорт отчётов в `.xlsx`/`.csv`; 3) При локальной редакции — Read-Only СУБД-интроспекция.

#### 2.2.7. МЕДИАЛОГ (Post Modern Technology)
- **Архитектура и СУБД [ПОДТВЕРЖДЕНО]:** Тяжёлая корпоративная МИС на **Microsoft SQL Server** или **Oracle Database**.
- **Каналы извлечения [ПОДТВЕРЖДЕНО]:**
  1. **Встроенный экспорт из любых «гридов» (таблиц) интерфейса:** поддерживает выгрузку напрямую в **`.xls` (Excel)**, **`.dbf` (dBASE!)**, **`.xml` (с XSD-схемой)** и текстовые файлы — Omni-Migrator 2.0 уже имеет потоковый DBF-парсер и получит потоковые XLS/XML парсеры!
  2. **Прямой Read-Only SQL коннектор** к MS SQL Server (`.bak` / `tedious`) или выгрузка через SSIS/CSV из Oracle.
- **Ловушка:** В МЕДИАЛОГ электронная медкарта часто хранится в динамических пользовательских формах/таблицах (`MEDECINS`, `PATIENTS`, `PLANNING`, кастомные таблицы протоколов) — универсальный граф FK + ИИ-маппер по названиям колонок критически важен.

#### 2.2.8. SQNS / Клиника Онлайн / Арника / Дента (`sqns.ru`)
- **Архитектура и API [ПОДТВЕРЖДЕНО]:** Облачная SaaS-экосистема (`crm3.sqns.ru` — стоматология/Дента, `crm2.sqns.ru` — медцентры/Клиника Онлайн) с открытой **Swagger-документацией** (`/docs/swagger/`).
- **Канонический путь извлечения («2 щелчка»):**
  1. **Cloud API Pull [ПОДТВЕРЖДЕНО]:** Авторизация по `API Key` + логин/пароль → получение Bearer `token` → пагинированный `GET` сбор пациентов (до 100 записей/запрос), визитов, сотрудников, номенклатуры услуг, товаров склада и способов оплаты в JSON.
  2. **Встроенный экспорт в `.xlsx`** реестра пациентов и финансовых отчётов.

#### 2.2.9. Universe-Дента (`universe-soft.ru`) и MacDent
- **Архитектура и каналы извлечения [ПОДТВЕРЖДЕНО]:** Стоматологические МИС (локальные/гибридные редакции). Канонические пути: 1) Штатные экспорты отчётов (пациенты, визиты, финансы, прайс, склад) в `.xls`/`.xlsx`/`.csv`; 2) Интеграционный API-модуль Universe-Дента (при подключении); 3) Локальный Read-Only коннектор к СУБД (при On-Premise установке — автодетекция СУБД и графа таблиц).

#### 2.2.10. YCLIENTS (`api.yclients.com/api/v1`) и Altegio (`api.alteg.io/api/v1|v2`)
- **Почему критически важны для DENTE:** Огромная доля **соло-врачей и мини-стоматологий 1–3 кресла** (наш стратегический приоритет №1 по Мандату `8n`!) начинали в YCLIENTS/Altegio и перерастают его из-за отсутствия зубной формулы и ЭМК.
- **Канонический путь извлечения («2 щелчка») [ПОДТВЕРЖДЕНО]:**
  - **Cloud API Pull:** `Authorization: Bearer <partner_token>, User <user_token>` с честным rate-limiter **`<= 4 req/sec`** (лимит платформы `5 req/sec`, `200 req/min`, с exponential backoff на `429`).
  - **Эндпоинты:** `/clients/{company_id}` (пациенты, телефоны, балансы/скидки/депозиты, заметки), `/staff/{company_id}` (врачи), `/services/{company_id}` (прайс-лист), `/records/{company_id}` (`appointments` в Altegio — визиты за периоды с услугами и суммами), `/goods/{company_id}` (склад), `/transactions/{company_id}` (финансовые транзакции: оплаты, возвраты, депозиты, с фильтром `real_money`).
  - **Запасной путь:** стандартный экспорт в `.xlsx` из веб-кабинета YCLIENTS/Altegio.
- **Специфика стоматологии в YCLIENTS:** Нет структурированной одонтограммы — врачи пишут номера зубов и диагнозы текстом в поле `records[].comment` (напр. *«36 глубокий кариес, пломба Estelite, анестезия Ультракаин»*). Наш доменный экстрактор Стадии 4 автоматически извлекает из комментариев `toothNumber` и черновые пометки зубной формулы!

---

#### 2.2.11. Сводная матрица всех 16 CRM рынка и стратегия «2 щелчка» в DENTE

| # | CRM / МИС | Основная СУБД / Тип | Главный канал «2 щелчка» | Резервные каналы | Кодировка | Зубная формула | Враждебность экспорта |
|---:|---|---|---|---|---|---|---|
| 1 | **IDENT** | On-Prem **MS SQL Server** | Electron Read-Only MS SQL (`tedious`) / `.bak` | Excel отчёты + папки визиографов | UTF-16 / CP1251 | FDI + рус. буквы | 🔴 Высокая (нет 1-click export) |
| 2 | **DentalPRO** | Cloud PHP + **MySQL** | Cloud API Pull / `.sql` дамп | `.xlsx`/`.csv` отчёты | UTF-8 | FDI + `100/101/102` + surfaces | 🟠 Средняя (дамп через ТП) |
| 3 | **Инфодент / Инфоклиника** | On-Prem **Firebird 2.5/3.0** | Electron Read-Only Firebird / `.fbk` (`gbak`) | FastReport `.xlsx`/`.csv` + папки снимков | **`WIN1251`** (+ RTF BLOB!) | FDI + рус. буквы | 🔴 Высокая (`SYSDBA` пароль, ODS) |
| 4 | **StomX** | Cloud (Yandex) + Electron | Cloud API Pull (REST 479 endpoints) | `.xlsx`/`.csv`/JSON + локальные пути КТ | UTF-8 | FDI + `JU/JL/C` + 89 ID + 3 слоя | 🟠 Средняя (ключ через ТП) |
| 5 | **1С:Медицина / БИТ** | `.1CD` / MS SQL / PG | **OData `/odata/standard.odata/`** (`$metadata`) | `EnterpriseData`/CommerceML XML, `.xlsx` | UTF-8 / CP1251 | Справочники/документы 1С | 🟢 Низкая (стандарт OData) |
| 6 | **Dental4Windows (D4W)** | **Firebird** (старые: Paradox) / Cloud API | Electron Read-Only Firebird / XML-дамп | Cloud API (`x-api-key`), `.xlsx`/`.csv` | WIN1251 / UTF-8 | FDI / Palmer / Universal | 🟠 Средняя |
| 7 | **Renovatio** | Cloud / On-Prem **PG** | **Public REST API** (`POST /api/public/*`) | On-Prem PG Read-Only, `.xlsx`/`.csv` | UTF-8 | API / ЭМК поля | 🟢 Низкая (открытый API) |
| 8 | **МедЛок** | Cloud (МедРокет) | Пакет `.xlsx`/`.csv` (+ запрос по 152-ФЗ) | Шина МедФлекс (расписание/прайс) | UTF-8 | Текстовые/ЭМК выгрузки | 🔴 Высокая (рекламный экспорт шифрует ПДн!) |
| 9 | **ArchiMed+** | On-Prem **Firebird** | Electron Read-Only Firebird (`.fdb`/`.fbk`) | Web-API, `.xlsx`/`.csv`/`.xml`, `DICOMDB.FDB` | WIN1251 / UTF-8 | Реляционная + DICOM | 🟠 Средняя |
| 10 | **iStom** | Cloud / Local | Cloud API JSON / `.xlsx` | Локальный SQL Read-Only | UTF-8 | FDI | 🟡 Умеренная |
| 11 | **МЕДИАЛОГ** | On-Prem **MS SQL / Oracle** | Electron Read-Only MS SQL / Грид **`.dbf`/`.xml`/`.xls`** | SQL-дампы, ODBC | CP1251 / UTF-8 | Пользовательские ЭМК-таблицы | 🟠 Средняя |
| 12 | **SQNS / Клиника Онлайн** | Cloud SaaS | **Swagger REST API** (`crm3/crm2.sqns.ru`) | `.xlsx` реестры | UTF-8 | FDI (в стоматологии `crm3`) | 🟢 Низкая (Swagger API) |
| 13 | **Universe-Дента** | On-Prem / Hybrid | `.xlsx`/`.xls` отчёты / API-модуль | Локальный SQL Read-Only | CP1251 / UTF-8 | FDI / отчёты | 🟠 Средняя |
| 14 | **MacDent** | On-Prem / Hybrid | `.xlsx`/`.xls` отчёты / API | Локальный SQL Read-Only | UTF-8 / CP1251 | FDI | 🟠 Средняя |
| 15 | **YCLIENTS** | Cloud SaaS | **REST API v1** (`api.yclients.com`) | `.xlsx` экспорт | UTF-8 | Нет (парсинг комментариев!) | 🟢 Низкая (открытый API) |
| 16 | **Altegio** | Cloud SaaS | **REST API v1/v2** (`api.alteg.io`) | `.xlsx` экспорт | UTF-8 | Нет (парсинг комментариев!) | 🟢 Низкая (открытый API) |
| 17 | **МИС 32top / Medods / Medesk / Cliniccards / DentApp** | Cloud SaaS / СНГ | Облачный экспорт `.xlsx`/`.csv` + REST API (где доступно) | Парсинг отчётов/смет/склада через профили Стадии 4 | UTF-8 / CP1251 | FDI | 🟢–🟡 Умеренная |
| 18 | **amoCRM / Битрикс24 (Воронка лидов клиники)** | Cloud CRM (не МИС!) | **REST API / экспорт сделок `.xlsx` + вебхуки этапов** | Прямая выгрузка воронки в **Матрицу лидов (`LeadJourneyMatrixView`)** | UTF-8 | Нет (только лиды, источники, задачи, отказы!) | 🟢 Низкая (открытый API) |

> **Зачем в матрице #18 (`amoCRM / Битрикс24`):** в РФ до 40% частных клиник вели первичных лидов, переписки и причины отказов в `amoCRM`/`Битрикс24`, а расписание и приёмы — в `IDENT`/Excel. Без переноса этой воронки прямо в `LeadJourneyMatrixView` клиника теряет сотни тёплых лидов, источники (`UTM`/каналы) и историю задач администраторов при переезде на DENTE!


---

### 2.3. Произвольные и самописные СУБД, архивы, офисные документы и DICOM/фотопротоколы (Zero-Vendor-Knowledge)

В реальности до 25–30% клиник и соло-врачей переходят не из «чистой» коммерческой CRM, а из **зоопарка файлов**: самописной базы в MS Access или SQLite, SQL-дампов от бывшего подрядчика, папок с сотнями Excel-таблиц за 7 лет, архивов `.zip`/`.7z`/`.rar`, Word/PDF-выписок и хаотичных каталогов рентген-снимков. Omni-Migrator 2.0 обязан «переваривать» каждый из этих форматов по единому потоковому контракту `UniversalTableStream` с памятью $O(1)$ (или жёстким лимитом на буфер):

| Категория и формат | Магические байты / сигнатура | Механизм чтения (без OOM на `4 ГБ ОЗУ`) | Извлечение схемы и связей (FK) | Подводные камни и защита |
|---|---|---|---|---|
| **SQLite 3** (`.sqlite`, `.sqlite3`, `.db`) | `53 51 4C 69 74 65 20 66 6F 72 6D 61 74 20 33 00` | Встроенный `node:sqlite` (`DatabaseSync` read-only) + **keyset-курсор `WHERE rowid > ? ORDER BY rowid ASC LIMIT 250`** (заменить текущий `OFFSET` в [`formats/sqlite.ts:194`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/formats/sqlite.ts#L194)!) | `sqlite_master` (`type='table'`), `PRAGMA table_info(...)`, `PRAGMA foreign_key_list(...)` — 100% нативный граф FK! | Таблицы `WITHOUT ROWID` (fallback на PK-курсор); игнорировать `sqlite_*` системные таблицы; открывать с `{ readOnly: true }`, при наличии `.wal`/`.shm` предупреждать, если скопирован один `.db` без WAL. |
| **PostgreSQL** (`.sql`, `.dump` `PGDMP`, Live TCP) | `50 47 44 4D 50` (`PGDMP`) или текст `COPY ... FROM stdin;` / `PostgreSQL database dump` | **Live:** драйвер `pg` + `pg-cursor` (`250` строк/фетч, `READ ONLY`). **`PGDMP`:** субпроцесс `pg_restore --file=-` (уже есть рядом с PG18 DENTE!) → поток в SQL-лексер. **Plain `.sql`:** конечный автомат $O(1)$ RAM для блоков `COPY ... FROM stdin;` (разбор `\t`, `\N`→`null`, `\\`, `\n` до маркера `\.`) + потоковый токенизатор `INSERT INTO`. | **Live:** `information_schema.columns` + `pg_constraint` (`contype='f'`). **Dump:** парсинг `CREATE TABLE` и `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY` из заголовка дампа. | Игнорировать DDL-мусор (`SET`, `SELECT pg_catalog.set_config`, `CREATE INDEX`, `COMMENT ON`); никогда не выполнять чужой `.sql` напрямую в БД DENTE (строго парсинг текста/потока, защита от SQL-инъекций!). |
| **MySQL / MariaDB** (`.sql` `mysqldump`, Live TCP) | Текст `MySQL dump` / `MariaDB dump` / ``CREATE TABLE `...` `` | **Live:** `mysql2` (MIT) с `.query(...).stream()` (backpressure). **`.sql` дамп:** потоковый байтовый SQL-лексер (не regex по строкам!), отслеживающий строковые литералы `'...'`, экранирование `\'` и `\\`, вложенные скобки кортежей `(v1,v2),(v3,v4)` и кодировку `SET NAMES cp1251/utf8mb4`. | **Live:** `information_schema.KEY_COLUMN_USAGE`. **Dump:** `CREATE TABLE` (колонки + `FOREIGN KEY (...) REFERENCES ...`). | В `mysqldump` одна строка `INSERT INTO` часто весит `1–16 МБ` (extended-insert) — лексер обязан отдавать каждый кортеж `( ... )` потоком, не копя всю строку в массив! Также учитывать нулевые даты MySQL `'0000-00-00'` → `null`. |
| **MS SQL Server** (Live TDS, `.bak`, `.mdf`, `.bacpac`) | `.bak`: `54 41 50 45` (`TAPE` MTF); `.mdf`: `01 0F 00 00`; `.bacpac`: ZIP + `Origin.xml` + `model.xml` | **Live:** `tedious` (MIT), потоковые события `request.on('row', ...)` + keyset-пагинация; поддержка Windows Auth и SQL Auth. **`.bacpac`:** потоковая распаковка ZIP через `yauzl` → схема и FK из `model.xml` (`saxes`) → бинарный ридер `/Data/<schema.table>/*.BCP`. **`.bak`/`.mdf`:** только через Electron-мост с локальным SQL Server Express / `(localdb)\MSSQLLocalDB` (`RESTORE FILELISTONLY` → `RESTORE DATABASE ... WITH MOVE` → чтение `tedious` → `DROP DATABASE` + cleanup), предварительно проверив `fs.statfs` (`>= 3x` от размера `.bak` под `.mdf/.ldf` и tempdb) и предупреждая о потолке 10 ГБ в Express/LocalDB. | `INFORMATION_SCHEMA.TABLES`, `INFORMATION_SCHEMA.COLUMNS`, `sys.foreign_keys` + `sys.foreign_key_columns` (или `model.xml` в `.bacpac`). | **Честный отказ в Web-облаке для сырого `.bak`:** `.bak` (MTF) — проприетарный страничный формат MS SQL, не парсится чистым JS без потери целостности; в веб-режиме мастер предлагает быстрый запуск десктопного DENTE Electron на ПК клиники либо выгрузку `.bacpac`/`.xlsx`. |
| **Firebird / InterBase** (Live TCP, `.fdb`/`.gdb`, `.fbk`) | `.fdb`: `01 00 39 30` (ODS header at `0x12`); `.fbk`: `01 09` (`gbak`) | **Live TCP (порт `3050`):** `node-firebird` (MIT, pure-JS wire protocol, `charset: 'WIN1251'` / `'UTF8'`). **Offline `.fdb` в Electron:** `node-firebird-driver-native` (MIT) + локальный `fbclient.dll` (Embedded mode, read-only). **`.fbk`:** `gbak -c` во временный `.fdb` (решает несовместимость ODS 11.2 / 12.0 / 13.0!). | `RDB$RELATIONS`, `RDB$RELATION_FIELDS`, `RDB$RELATION_CONSTRAINTS`, `RDB$REF_CONSTRAINTS` (`WHERE RDB$SYSTEM_FLAG = 0`). | Обязательно читать байт версии ODS в `.fdb`, учитывать `WireCrypt = Required` в FB 3.0+, декодировать `BLOB SUB_TYPE 1` (`WIN1251`) и автоматически очищать RTF-обёртку (`{\rtf1...}`). |
| **MS Access** (`.mdb`, `.accdb`) | `00 01 00 00 53 74 61 6E 64 61 72 64 20 4A 65 74` (`Standard Jet DB`) / `Standard ACE DB` | **`mdb-reader`** (MIT, pure JS/TS — Jet 3, Jet 4, ACE 12–17, без ODBC/COM-зависимостей!). **Лимит памяти:** жёсткий предохранитель **`<= 150 МБ`** на `4 ГБ ОЗУ` (т.к. `mdb-reader` держит буфер в RAM); для `.mdb/.accdb > 150 МБ` Electron Windows сначала проверяет наличие провайдера `Microsoft.ACE.OLEDB.12.0/16.0` в реестре; если он установлен — запускает потоковый PowerShell/OLEDB-экспорт во временный CSV, если нет — честно выдаёт ссылку на Access Database Engine Runtime или инструкцию выгрузки таблиц в CSV/XLSX без падения по COM-ошибке! | `reader.getTableNames()`, `table.getColumns()`, системная таблица связей `MSysRelationships` (если доступна для чтения — иначе граф FK-инференса Стадии 2!). | Пароли на `.mdb` (старый Jet XOR-пароль поддерживается `mdb-reader` через опцию `password`); OLE-объекты и вложения (`Attachment`) пропускать с предупреждением. |
| **dBase / FoxPro** (`.dbf` + `.fpt` / `.dbt`) | `0x03`, `0x30`, `0x31`, `0x83`, `0xF5` + проверка длины заголовка | **Уже реализован в DENTE!** Потоковый [`parsers/dbf.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/parsers/dbf.ts) + [`formats/dbfMemo.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/formats/dbfMemo.ts) (поддерживает 29-й байт LDID cp866/cp1251, флаг удалённых строк `0x2A`, привязку мемо-полей `.fpt`/`.dbt`). | Имена колонок до 10–11 байт (часто транслит `KOD_PAC`, `DAT_ROJD`, `SUM_OPL`) + FK-инференс по совпадающим значениям ключей между несколькими `.dbf` в одной папке/архиве. | Всегда сцеплять `.dbf` с одноимённым `.fpt`/`.dbt` из того же архива/папки (в текущем однофайловом аплоадере DENTE мемо-файл теряется!). |
| **Таблицы** (`.xlsx`, `.ods`, `.xls`, `.csv`, `.tsv`, `.txt`) | `.xlsx`/`.ods`: `PK\x03\x04` (различать по `xl/workbook.xml` vs `content.xml`); `.xls`: `D0 CF 11 E0 A1 B1 1A E1` (OLE2 BIFF8) | **`.xlsx`:** расширить существующий [`parsers/spreadsheet.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/parsers/spreadsheet.ts) (`yauzl` + `saxes`) на **ВСЕ листы книги** (сейчас читается только `sheetIndex: 0`!) + кэш `sharedStrings` со сбросом на SQLite/диск при `> 200 000` строк. **`.ods`:** аналогичный `yauzl` + `saxes` по `content.xml` (`table:table-row` + `table:number-columns-repeated`!). **`.xls` (BIFF8):** **БАН на `xlsx@0.18.5` с npm (CVE)!** Использовать минимальный безопасный OLE2/BIFF8-ридер или в Electron автоматическую потоковую конвертацию через локальный Excel/LibreOffice/Python-конвертер; для малых файлов — изолированный воркер-процесс. **`.csv`/`.tsv`:** существующий `streamDelimitedRows` + `encoding.ts`. | Автопоиск реальной строки заголовка (пропуск шапок отчётов 1С/Excel до 25 строк сверху!) + фильтр строк «Итого / Всего / Сумма» в конце листа! | **Ловушка Excel-дат:** серийные числа `45123` (эпоха 1900 с багом високосного 1900 года vs 1904 Mac); **Ловушка телефонов:** `7.91612E+10` (научная нотация) — детектировать и отправлять в карантин с понятным предупреждением, не записывая мусорный номер! **Ловушка `.ods`:** `number-columns-repeated="1024"` на пустых хвостовых ячейках — жёстко отсекать пустой хвост (защита от OOM!). |
| **Структурированные** (`.json`, `.jsonl`/`.ndjson`, `.xml`) | `{` / `[` / `<?xml` | **`.json`:** заменить `JSON.parse` в `structured.ts` на **`stream-json`** (BSD-3-Clause) для $O(1)$ потокового обхода массивов любых размеров! **`.jsonl`/`.ndjson`:** `readline.createInterface` построчно. **`.xml`:** **`saxes`** (ISC) в потоковом сканере `streamingXmlRowScanner.ts` (автовыделение повторяющихся дочерних тегов записей, поддержка `1C CommerceML` / `EnterpriseData` / `D4W XML`). | Flattening вложенных объектов до глубины 6 (`patient.contacts.phone`); вложенные массивы объектов (напр. `invoice.items[]` или `patient.teeth[]`) автоматически выделяются в **виртуальные дочерние таблицы** с синтетическим FK на родителя! | Защита от XXE (в `saxes` внешние сущности не резолвятся по дизайну) и лимит глубины вложенности `<= 32`. |
| **Архивы** (`.zip`, `.7z`, `.rar`, `.tar.gz`) | `PK\x03\x04`, `37 7A BC AF 27 1C`, `52 61 72 21 1A 07`, `1F 8B` | **`.zip`:** `yauzl` (MIT, уже в DENTE) — потоковая распаковка во временную папку `runDir`. **`.7z`:** `7zip-bin` (LGPL v2.1+ внешний CLI `7za.exe` в дочернем процессе). **`.rar`:** `node-unrar-js` (WASM) с потоковым извлечением файлов на диск. | Индексирует всё дерево файлов как **единый пакет (MigrationBundle)**, связывая `.dbf+.fpt`, многолистовые `.xlsx` и папки DICOM/фото в один граф! | **Жёсткие лимиты безопасности:** max глубина вложенности архивов `<= 3`, max коэффициент сжатия `<= 100:1` (zip-bomb guard через `ByteLimitTransform`), max суммарный распакованный объём `<= 4 ГБ` (настраиваемо), строгая проверка path traversal (`../` / symlinks = бан), автоудаление временной папки после завершения/через 24 ч. |
| **Полуструктурированные и офисные документы** (`.docx`, `.rtf`, `.html`, `.pdf`) | `.docx`: ZIP + `word/document.xml`; `.rtf`: `{\rtf`; `.pdf`: `%PDF-` | **`.docx`:** `mammoth >= 1.11.0` (BSD-2-Clause, фикс `CVE-2025-11849`) → извлечение HTML `<table>` в табличный поток + параграфов анамнеза. **`.rtf`:** легковесный потоковый стриппер RTF-команд с декодером `\ansicpg1251` и `\'xx` / `\uN` (жизненно нужен и для `CLHIST` Инфодента!). **`.html`:** `saxes`/легковесный парсер `<table><tr><td>` (частый «псевдо-Excel» `.xls` отчёт старых CRM — файл с расширением `.xls`, внутри которого HTML-таблица!). **`.pdf`:** `unpdf` / `pdfjs-dist` (MIT / Apache-2.0) — извлечение текстового слоя и кластеризация колонок по X/Y-координатам; для сканов без текстового слоя — честная пометка «скан-PDF, прикрепляется как документ пациента». | Таблицы Word/HTML/PDF конвертируются в `UniversalTableStream`; неструктурированные выписки/анкеты прикрепляются в `patient_documents` + опциональное извлечение ключевых полей (ФИО, дата рождения, МКБ-10, формула). | **Трюк старых CRM:** многие старые МИС (1С, DentalPRO, МЕДИАЛОГ) сохраняют HTML-таблицу или TSV с расширением `.xls`! Детектор обязан смотреть **на магические байты, а не на расширение** (уже заложено в `signatures.ts`, расширить на HTML-таблицы!). |
| **DICOM и фотопротоколы** (`.dcm`, `.ima`, `DICOMDIR`, `.jpg`/`.png`/`.heic`/`.tif`) | `DICM` на смещении `128`, JPEG `FF D8 FF`, PNG `89 50 4E 47`, HEIC `ftypheic` | **DICOM:** существующий потоковый [`formats/dicom.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/formats/dicom.ts) (читает только первые `256 КБ`, `ISO_IR 144/192`, группирует по `StudyInstanceUID`/`SeriesInstanceUID`) + привязка через `dicomStudyIngestService.ts`. **Фотопротокол:** EXIF `DateTimeOriginal` + эвристика имени папки/файла (`Иванов_ИИ_1985_03_12/2025-05-10_OPG.jpg`, переиспользовать `parseHotFolderFilenameMetadata` из `electron/src/dentalHardwareCatalog.cjs`!). | Автоматическая привязка каждого исследования/снимка к мигрированному `patientId` по 3-ступенчатому матчингу: (1) точный `PatientID` из DICOM / пути БД старой CRM; (2) `PatientName` + `PatientBirthDate` через `recordResolution.ts`; (3) папка с ФИО + датой рождения → нераспознанные в очередь ручной привязки (0 потерянных снимков!). | **Никогда не гнать гигабайты КТ через HTTP multipart JSON!** В Electron файлы КТ/снимков копируются/линкуются локально с проверкой SHA-256 и `concurrency = 1` (чтобы не положить `5400 RPM HDD`); в Web — чанкованный аплоад по `4 МБ` (`concurrency = 1`). |


---

## РАЗДЕЛ 3. АРХИТЕКТУРА «DENTE OMNI-MIGRATOR 2.0» (6-СТАДИЙНЫЙ ПОТОКОВЫЙ КОНВЕЙЕР)

### 3.1. Общая топология конвейера и расширение схемы PostgreSQL 18

**Ключевой архитектурный сдвиг от v1 к v2:** переход от модели *«1 файл = 1 таблица = 1 прогон»* к модели **«Единый Пакет Миграции (`MigrationBundle`) = Граф из $N$ таблиц + Снимки + Коннекторы»**, при полном сохранении сильных сторон Системы 1 (очередь на PG18 `SKIP LOCKED`, `migration_staging_records`, `migration_entity_links`, `migration_reconciliations`, `FORCE RLS`, откат по `runId`).

```mermaid
flowchart LR
    subgraph S1["Стадия 1: Поглощение (0 RAM Bloat)"]
        A1["Drop-зона Web/Electron<br/>ZIP/7z/RAR, XLSX/ODS/CSV/DBF<br/>SQLite, MDB, SQL/PGDMP, DICOM"]
        A2["Electron Auto-Discovery<br/>MS SQL / Firebird / 1C OData<br/>Локальные папки визиографов"]
        A3["Cloud API Pull<br/>DentalPRO / StomX / Renovatio<br/>SQNS / YCLIENTS / Altegio"]
    end

    subgraph S2["Стадия 2: Интроспекция и Граф"]
        B1["Детектор сигнатур и кодировок<br/>(encoding.ts + magic bytes)"]
        B2["Vendor Fingerprinting v2<br/>(16 профилей + Zero-Vendor)"]
        B3["Профайлер колонок v2<br/>+ FK Graph Inference"]
    end

    subgraph S3["Стадия 3: 152-ФЗ Маппинг"]
        C1["Zero-PII Анонимизатор<br/>(только имена, гистограммы, маски)"]
        C2["Hybrid AI Spec Planner<br/>(UniversalMigrationSpec + 6 барьеров)"]
        C3["100% Offline Fallback<br/>(правила + граф FK + эвристики)"]
    end

    subgraph S4["Стадия 4: Трансформация"]
        D1["Нормализаторы: ФИО, E.164, TZ,<br/>Signed BIGINT Kopecks"]
        D2["Universal Dental Formula Converter<br/>(FDI/Univ/Palmer/RU/100-102/StomX)"]
        D3["804н/МКБ-10 + Entity Resolution<br/>(Пациенты, Семьи, Врачи, Услуги)"]
    end

    subgraph S5["Стадия 5: ACID Загрузка и Сверка"]
        E1["Топологический батч-загрузчик<br/>(14 сущностей, <=250 строк, sp)"]
        E2["Сверка до копейки + Карантин<br/>(Source vs Staged vs Loaded)"]
        E3["Атомарный откат & Delta Cutover<br/>(доперенос за выходные)"]
    end

    subgraph S6["Стадия 6: UX «В два щелчка»"]
        F1["Unified MigrationWizard 2.0<br/>(SSE прогресс, 1 Primary CTA)"]
    end

    A1 & A2 & A3 -->|"UniversalTableStream<br/>(NDJSON / Stream)"| B1 --> B2 --> B3
    B3 --> C1 --> C2
    B3 --> C3
    C2 & C3 --> D1 --> D2 --> D3
    D3 -->|"migration_staging_records"| E1 --> E2 --> E3
    E2 <-->|"SSE + REST"| F1
    F1 -->|"Щелчок 1: Источник<br/>Щелчок 2: Перенести"| A1
```

#### Расширения схемы PostgreSQL 18 (Drizzle ORM + миграция с `ENABLE + FORCE ROW LEVEL SECURITY`)

Существующие 5 таблиц в [`apps/api/src/db/schema/system.ts:198-475`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/system.ts#L198-L475) (`migration_runs`, `migration_staging_records`, `migration_quarantine_records`, `migration_entity_links`, `migration_reconciliations`) **НЕ удаляются**, а эволюционируют добавлением 3 таблиц и 9 колонок (строго с `organization_id UUID NOT NULL` и политикой `tenant_isolation` под `FORCE RLS`):

```sql
-- 1. Пакет миграции (объединяет архив / несколько файлов / БД / API-коннектор / снимки в 1 переезд)
CREATE TABLE migration_bundles (
  id                     UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id        UUID NOT NULL REFERENCES organizations(id),
  title                  TEXT NOT NULL,
  detected_vendor_code   TEXT,                          -- 'ident' | 'dentalpro' | 'infodent' | ... | 'generic_unknown'
  connector_kind         TEXT NOT NULL,                 -- 'file_bundle' | 'mssql_ro' | 'firebird_ro' | 'postgres_ro' | 'mysql_ro' | 'odata_1c' | 'cloud_api'
  sync_mode              TEXT NOT NULL DEFAULT 'initial', -- 'initial' | 'delta_cutover'
  parent_bundle_id       UUID REFERENCES migration_bundles(id) ON DELETE SET NULL,
  spec_json              JSONB,                         -- Утверждённый UniversalMigrationSpec
  fk_graph_json          JSONB,                         -- Обнаруженные реляционные/эвристические связи таблиц
  confidence_route       TEXT NOT NULL DEFAULT 'human_quiz', -- 'autopilot' (>=92%) | 'human_quiz' (<92%) | 'expert_table'
  overall_confidence     REAL NOT NULL DEFAULT 0,       -- Агрегированная уверенность 0..1
  clarification_answers_json JSONB,                     -- Ответы админа на квиз (переиспользуются в Delta Cutover!)
  llm_telemetry_json     JSONB,                         -- Модель, токены, уровни (L1/L2/L3), отвергнутые гипотезы
  status                 TEXT NOT NULL DEFAULT 'draft', -- 'draft' | 'analyzing' | 'needs_clarification' | 'ready_for_commit' | 'running' | 'completed' | 'completed_with_quarantine' | 'failed' | 'rolled_back'
  started_by_user_id     UUID REFERENCES users(id),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Отдельные источники (таблицы/листы/файлы/эндпоинты) внутри пакета
CREATE TABLE migration_bundle_sources (
  id                     UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id        UUID NOT NULL REFERENCES organizations(id),
  bundle_id              UUID NOT NULL REFERENCES migration_bundles(id) ON DELETE CASCADE,
  run_id                 UUID REFERENCES migration_runs(id) ON DELETE SET NULL,
  source_key             TEXT NOT NULL,                 -- напр. 'backup.zip::patients.xlsx#Лист1' или 'mssql::dbo.Patients'
  source_kind            TEXT NOT NULL,                 -- 'table' | 'imaging_study' | 'document_blob'
  detected_entity_kind   TEXT NOT NULL DEFAULT 'unknown',
  load_order             INTEGER NOT NULL DEFAULT 100,  -- Топологический порядок загрузки (10..110)
  estimated_rows         INTEGER NOT NULL DEFAULT 0,
  profile_json           JSONB,                         -- Zero-PII профиль колонок (AnonymizedTableProfile)
  upload_path            TEXT,                          -- Путь к извлечённому файлу / NDJSON кэшу
  sha256                 TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (bundle_id, source_key)
);

-- 3. Вотермарки для Delta Cutover (доперенос за выходные без дублей)
CREATE TABLE migration_delta_watermarks (
  id                     UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id        UUID NOT NULL REFERENCES organizations(id),
  source_system          TEXT NOT NULL,                 -- 'ident' | 'dentalpro' | 'custom_sqlite_...'
  source_table           TEXT NOT NULL,
  entity_kind            TEXT NOT NULL,
  last_bundle_id         UUID REFERENCES migration_bundles(id) ON DELETE SET NULL,
  high_watermark_ts      TIMESTAMPTZ,                   -- Макс. updated_at / created_at источника
  high_watermark_id      TEXT,                          -- Макс. монотонный ID источника
  synced_row_count       INTEGER NOT NULL DEFAULT 0,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, source_system, source_table)
);

-- 4. Точечные дополнения к существующим таблицам migration_*
ALTER TABLE migration_runs
  ADD COLUMN IF NOT EXISTS bundle_id                   UUID REFERENCES migration_bundles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sync_mode                   TEXT NOT NULL DEFAULT 'initial',
  ADD COLUMN IF NOT EXISTS source_money_total_kopecks  BIGINT,   -- FIX D-04: инкрементальный подсчёт на потоке!
  ADD COLUMN IF NOT EXISTS source_advances_kopecks     BIGINT,   -- Сумма авансов в источнике
  ADD COLUMN IF NOT EXISTS source_debts_kopecks        BIGINT;   -- Сумма долгов в источнике

ALTER TABLE migration_entity_links
  ADD COLUMN IF NOT EXISTS last_synced_hash            TEXT,     -- SHA-256 последней перенесённой строки (для Delta Diff)
  ADD COLUMN IF NOT EXISTS last_synced_at              TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_updated_by_run_id      UUID REFERENCES migration_runs(id) ON DELETE SET NULL;

-- Обязательный RLS на всех 3 новых таблицах (по образцу миграций 0157/0159):
-- ALTER TABLE ... ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE ... FORCE ROW LEVEL SECURITY;
-- CREATE POLICY tenant_isolation ON ... USING (organization_id = current_setting('app.current_tenant', true)::uuid OR current_setting('app.superuser_bypass', true) = 'on') WITH CHECK (organization_id = current_setting('app.current_tenant', true)::uuid);
```

---

### 3.2. Стадия 1 — Поглощение, распаковка, Electron Auto-Discovery, локальные Read-Only коннекторы и Cloud API Pull

Все источники данных — локальный файл, архив, живая локальная БД или облачный API — приводятся к **единому потоковому интерфейсу `UniversalSourceConnector`**:

```typescript
// packages/shared/src/migration/connectorContracts.ts (exactOptionalPropertyTypes: true)

export type SourceConnectorKind =
	| "file_bundle"
	| "mssql_ro"
	| "firebird_ro"
	| "postgres_ro"
	| "mysql_ro"
	| "sqlite_ro"
	| "access_ro"
	| "odata_1c"
	| "cloud_api_dentalpro"
	| "cloud_api_stomx"
	| "cloud_api_renovatio"
	| "cloud_api_sqns"
	| "cloud_api_yclients"
	| "cloud_api_altegio";

export interface SourceForeignKeyMeta {
	fromTable: string;
	fromColumn: string;
	toTable: string;
	toColumn: string;
	origin: "db_constraint" | "inferred_inclusion";
	confidence: number; // 1.0 для db_constraint, 0.55..0.95 для inferred
}

export interface SourceTableDescriptor {
	sourceKey: string;            // Уникальный ключ внутри бандла
	tableName: string;
	columns: Array<{
		name: string;
		declaredType?: string | undefined;
		nullable?: boolean | undefined;
		isPrimaryKey?: boolean | undefined;
	}>;
	estimatedRows: number;
	supportsDeltaWatermark: boolean;
	watermarkColumn?: string | undefined;
	detectedEncoding?: string | undefined;
}

export interface UniversalRowChunk {
	sourceKey: string;
	startRowNumber: number;
	/** Строго плоские строковые значения (или null) для неизменяемого сырого стейджинга */
	rows: Array<Record<string, string | null>>;
}

export interface UniversalSourceConnector {
	readonly kind: SourceConnectorKind;
	/** Read-only проверка соединения и метаданных (без мутаций в источнике!) */
	probe(): Promise<{
		ok: boolean;
		vendorHint?: string | undefined;
		serverVersion?: string | undefined;
		tables: SourceTableDescriptor[];
		foreignKeys: SourceForeignKeyMeta[];
		warnings: string[];
	}>;
	/** Потоковое чтение одной таблицы батчами <= 250 строк с поддержкой AbortSignal и Delta Watermark */
	streamTable(params: {
		sourceKey: string;
		batchSize: number; // жёсткий потолок <= 250
		sinceTimestamp?: string | undefined;
		sinceId?: string | undefined;
		signal: AbortSignal;
	}): AsyncGenerator<UniversalRowChunk, void, void>;
	close(): Promise<void>;
}
```

#### Архитектура Electron Local Auto-Discovery & Read-Only Connectors (`electron/src/migrationLocalBridge.cjs`)

В отличие от облачных конкурентов, DENTE имеет нативный Electron-клиент прямо на ПК администратора/сервера клиники. Это даёт нам киллер-преимущество для **IDENT, Инфодент, Dental4Windows, ArchiMed+, 1С и МЕДИАЛОГ** — пользователь вообще не открывает SSMS, IBExpert или Excel!

**Новые IPC-каналы для регистрации в [`electron/src/ipcHandlers.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/ipcHandlers.cjs):**
1. `dente:migration-discover-local-crms` — неинвазивное read-only сканирование локальной машины (таймаут `<= 8 сек`):
   - **Службы Windows** (`sc query` / WMI Read-Only): поиск `MSSQL$*` / `MSSQLSERVER` (IDENT, МЕДИАЛОГ, 1С), `FirebirdServer*` / `InterBase*` (Инфодент, D4W, ArchiMed+), `postgresql*` (Renovatio On-Prem, 1С), `MySQL*`/`MariaDB*`.
   - **Локальные порты (TCP connect timeout 250ms, строго `127.0.0.1` + локальная подсеть по явному согласию):** `1433` (MS SQL), `3050` (Firebird), `5432` (PG), `3306` (MySQL), `80/443/8080` проверка `/odata/standard.odata/$metadata` (1С).
   - **Реестр и типовые каталоги программ (read-only `stat`):** `C:\Program Files*\IDENT\`, `C:\IDENT\`, `C:\Infodent\`, `C:\Infoclinica\`, `C:\D4W\`, `C:\ArchiMed\`, папки визиографов (`Sidexis`, `Romexis`, `EzDent-i`, `Owandy`, `Storage\DICOM` — переиспользовать `dentalHardwareCatalog.cjs`!).
   - Возвращает список готовых карточек: *«Найдена локальная база IDENT (MS SQL Server `.\SQLEXPRESS`) и папка снимков EzDent-i (1 420 файлов)»*.
2. `dente:migration-probe-connection` — тест read-only подключения (`tedious`, `node-firebird`, `node-firebird-driver-native`, `pg`, `mysql2`, `1C OData`) + выгрузка `SourceTableDescriptor[]` + `SourceForeignKeyMeta[]` (защита `SET TRANSACTION READ ONLY` / `db_datareader` — **абсолютный запрет любых `INSERT/UPDATE/DELETE/DDL` в чужую БД!**). Обязательная проверка кодировки источника (`WIN1251` для старых Firebird `ODS 11.2/12` Инфодент/D4W и MS SQL `Cyrillic_General_CI_AS` → потоковый транскодинг через `iconv-lite` до записи в NDJSON, `0` `U+FFFD` кракозябр!).
3. `dente:migration-restore-bak-localdb` — для `.bak` файлов MS SQL (IDENT/МЕДИАЛОГ): до запуска `RESTORE` проверяет **`fs.statfs` свободного места (`>= 3 × sizeOfBak`)** и читает `RESTORE HEADERONLY` (`DatabaseVersion`, `CompressedBackupSize`). Если база `> 10 ГБ` (потолок SQL Express/LocalDB — типично, если внутри `.bak` лежат сканы/BLOB) или версия `.bak` выше локального LocalDB → сразу предлагает потоковую выгрузку напрямую с живого SQL Server или режим `Direct Read-Only`, не забивая диск клиники! Иначе делает `RESTORE FILELISTONLY` → `RESTORE DATABASE [dente_mig_tmp_<uuid>] ... WITH MOVE ..., RECOVERY, READ_ONLY`, стримит таблицы в loopback API, а в `finally` гарантированно выполняет `DROP DATABASE` и чистит временные `.mdf`/`.ldf`.
4. `dente:migration-extract-to-local-ndjson` — потоковая выгрузка из локальной БД (или распакованного `.fbk` через `gbak -c` с проверкой версии `Firebird 2.5 vs 3.0/4.0` ODS!) в локальный NDJSON-буфер на диске + передача потоком в `http://127.0.0.1:<port>/api/migration/bundles/:id/ingest-stream` (нулевое потребление RAM браузера, полная устойчивость к разрыву UI!).
5. `dente:migration-scan-imaging-root` — потоковый обход выбранной папки рентген-снимков/фотопротокола (рекурсивно, без чтения пикселей в RAM, только DICOM 256 КБ заголовки + EXIF + пути) и сопоставление с мигрированными пациентами.

#### Архитектура Cloud API Pull (`apps/api/src/migration/connectors/cloudApi/`)
Для `DentalPRO`, `StomX`, `Renovatio`, `SQNS`, `YCLIENTS`, `Altegio` и `1С OData`:
- **Персистентный NDJSON-кэш на диске (Crash-Resumable Pull):** Cloud API Pull **НЕ льёт напрямую в целевые таблицы DENTE**! Он скачивает сущности постранично с честным **Token Bucket Rate Limiter** (например, `4 req/sec` для YCLIENTS/Altegio, `2 req/sec` для DentalPRO/StomX/Renovatio, exponential backoff на `429`/`503`) в локальные файлы `bundleDir/<entity>.ndjson` с сохранением курсора страницы (`cursor.json`). Если на 12 000-м пациенте моргнул Wi-Fi клиники — загрузка продолжается с 12 001-го пациента!
- **Шифрование токенов в памяти:** API-ключ старой CRM хранится в памяти процесса только на время Pull (либо зашифрованным `AES-256-GCM` при включённом режиме Delta Cutover с явным чекбоксом пользователя) и **никогда не логируется** (`safeLogError` + redaction).
- **100% вне PG-транзакций (Мандат `8bo`):** весь сетевой Pull работает строго в фоновом воркере (`defineStreamRoute` / `worker.ts`), не удерживая ни одного соединения из пула PostgreSQL 18 (`max: 5–10`)!

---

### 3.3. Стадия 2 — Мультитабличный Fingerprinting v2, Автоматический Граф FK и Профайлер Колонок v2

Когда клиника приносит **незнакомую самописную БД** (например, 14 CSV/XLSX-файлов или безымянный SQLite/Access без объявленных `FOREIGN KEY`), Omni-Migrator 2.0 обязан сам разобраться, какая таблица — пациенты, какая — оплаты, и по каким колонкам они связаны.

#### 1. Мультитабличный Vendor Fingerprinting v2
Расширяем [`vendorProfiles/matcher.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/vendorProfiles/matcher.ts) от одиночной таблицы на **весь бандл (`MigrationBundle`)**:
- Сигналы уровня пакета: (а) набор имён таблиц (`IDENT_*`, `CLIENTS+TREAT+JPRICE+CLHIST`, `Catalog_ФизическиеЛица`, `toothsmap`, `medplans`); (б) форматы ID (UUID 1С с нулевым `00000000-...`, числовые `PCODE`/`DCODE`, строковые `branchId:cardNumber`); (в) тип коннектора и кодировка (`Firebird + WIN1251` сразу поднимает priors для `Инфодент` / `D4W` / `ArchiMed+`; `MS SQL + Orders + Bills` — для `IDENT` / `МЕДИАЛОГ`).
- Если пакет не узнан ни одним из 16 профилей (coverage `< 0.45`), включается режим **`generic_unknown`** (Zero-Vendor-Knowledge): работает граф FK + статистический профайлер v2 + ИИ-планировщик.

#### 2. Алгоритм автоматического восстановления графа связей (`ForeignKeyGraphInference`)
Для бандлов без метаданных FK (Excel/CSV/DBF/Access без `MSysRelationships`):
1. **Отбор кандидатов на PK (Primary Key) в каждой таблице $T$:** колонки с уникальностью `distinctRatio >= 0.98`, `nullRatio <= 0.01`, не являющиеся датой/суммой/длинным текстом (тип `ID_INT`, `UUID`, `CODE`, `PHONE_RU`).
2. **Подсчёт Inclusion Dependency (включения значений) между любой колонкой $c \in T_{child}$ и PK $k \in T_{parent}$:**
   - Из выборки `<= 2 000` строк каждой таблицы строятся компактные `Set<string>` непустых нормализованных значений (в памяти `<= 5 МБ` на весь бандл!).
   - Вычисляется коэффициент включения:
     $$\text{inclusion}(T_{child}.c \subseteq T_{parent}.k) = \frac{|V(c) \cap V(k)|}{|V(c)|}$$
   - Если `inclusion >= 0.80` (допускаем до 20% «битых» исторических ссылок в старой базе!), при этом `|V(c)| >= 3` и имя колонки $c$ лексически коррелирует с именем таблицы $T_{parent}$ или $k$ (напр., `patient_id` / `pcode` / `client_kod` / `пациент` → `patients.id` / `clients.pcode`), создаётся ребро графа `SourceForeignKeyMeta { origin: 'inferred_inclusion', confidence }`.
3. **Разрешение циклов и топологическая сортировка (алгоритм Кана):** таблицы ранжируются строго по слоям зависимостей: `clinics/branches` (10) → `doctors` (20) → `services` (30) → `family_groups` (35) → `patients` (40) → `appointments` (50) → `visits` (60) → `tooth_states` (70) → `treatment_plans` (80) → `invoices` (90) → `payments/refunds/advances` (100) → `inventory/documents/imaging` (110).

#### 3. Статистический Профайлер Колонок v2 (расширение [`columnProfile.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/columnProfile.ts))
К существующим детекторам (`phone`, `email`, `date`, `money`, `tooth`, `fio`, `integer`, `uuid`) добавляются 9 критических стоматологических/российских сигнатур:
- `ICD10` (`/^K0[0-9](\.[0-9])?$/i` — стоматологические коды `K00–K14` и `S02.5`!);
- `ORDER_804N` (`/^[AB]\d{2}\.\d{2}\.\d{3}(\.\d{3})?$/` — номенклатура Минздрава, напр. `A16.07.002`);
- `FORMULA_RU_COMPACT` (строки вида `16:C, 36:П, 46:Отс` или `18-О 17-П 16-С`);
- `TOOTH_NOTATION_TABLE_CLASS` — **табличный** классификатор нотации зубов (`fdi` vs `universal_1_32` vs `palmer` vs `mixed_with_jaws`), принимающий решение по **всему множеству** уникальных значений колонки (исправляет баг `D-10`!);
- `SNILS` (`\d{3}-\d{3}-\d{3}\s\d{2}` + проверка контрольной суммы СНИЛС!);
- `INN_RU` (`10` или `12` цифр + проверка контрольных цифр ИНН);
- `PASSPORT_RU` (`\d{2}\s?\d{2}\s?\d{6}`);
- `MONEY_SIGNED` (отдельно считает долю отрицательных сумм и скобочной бухгалтерской записи `(1 500,00)` — сразу отличает колонку **баланса/сальдо/возвратов** от цены услуги!);
- `RTF_OR_HTML_BLOB` (`{\rtf` или `<table`/`<p>` — автоматически включает стриппер при трансформации).

---

### 3.4. Стадия 3 — 3-Уровневый Встроенный LLM-Контур (`OmniLlmGateway`), 152-ФЗ Zero-PII, 3-Путевая Воронка Уверенности, Адаптивный Человеческий Квиз и Zero-Data-Loss

> **🎯 ФИЛОСОФИЯ СОЗДАТЕЛЯ:** У нас в DENTE уже встроены умные LLM-модели с каскадом и BYOK (`OmniLlmGateway` + `clinicalModelRouter` + `AgentRouterClient`). Их нужно **грамотно запрягать там, где они в 10× умнее жёсткого парсера** (разбор незнакомых схем, грязных словарей и генерация понятных человеческих вопросов), **НИКОГДА не сжигая токены построчно на 500 000 строк**, и при этом гарантировать **3 бесшовных пути** — от 0-вопросного автопилота до пошагового квиза *«понятно даже самому неподготовленному админу»* и режима эксперта, со 100% офлайн-работой и принципом **«ни один байт не пропадёт даже при ошибке человека»**.

#### 1. Подключение к встроенному LLM-контуру DENTE (фикс `D-19`)
Вместо изолированного `treatmentPlanPersonalize.ts` в [`migration/llmClient.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/llmClient.ts) миграция подключается напрямую к единому промышленному шлюзу DENTE:
- **Единый шлюз:** [`OmniLlmGateway.generateStructuredJson()`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/omniGateway.ts#L63-L122) — встроенный `stripReasoning()` (чистит `<think>` блоки DeepSeek R1 / reasoning-моделей), надёжный парсер JSON и жёсткая валидация через Zod `safeParse`.
- **Умный роутер, `ModelManifestV2` и BYOK:** [`clinicalModelRouter.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/clinicalModelRouter.ts#L18-L204) + [`AgentRouterClient`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/agentRouterCore.ts#L41-L250) берут список актуальных моделей и эндпоинтов **строго из динамически обновляемого Ed25519 `ModelManifestV2` через `Sealed AI Gateway Relay`** (0 хардкоженных версий и 0 зашитых ключей на диске!), поддерживают `custom_byok` (без скрытого отката к платформенным ключам `MINE-08`) и честный кулдаун `402`/`429` с уведомлением о доступности.

#### 2. Три уровня разумного применения встроенных LLM (максимум интеллекта, копеечный расход токенов)

| Уровень LLM | Когда вызывается | Что отправляется (100% 152-ФЗ Zero-PII!) | Что возвращает LLM | Каскад / Бюджет токенов |
|---|---|---|---|---|
| **Уровень 1: Архитектор схемы неизвестной БД** | Когда вендор не узнан (`generic_unknown`) или уверенность правил `< 0.92` | `AnonymizedBundleProfile`: имена таблиц/колонок, статистика, `shapeMasks`, `safeDomainTokens`, граф FK (0 ФИО/телефонов/дат рождения!) | Детерминированный `UniversalMigrationSpec` (сущности, связи FK, маппинг колонок, гипотеза знака долга/аванса, нотация формулы) — далее локальный движок перемалывает `500 000` строк **за 0 токенов**! | `SOTA_SMART_CASCADE` (`1` вызов на бандл, `<= 4 000` output tokens) |
| **Уровень 2: Разбор уникальных грязных словарей и «свалки в комментариях»** | Когда найдены: (а) `50–300` уникальных кодов/обозначений зубной формулы (`Pt`, `Кд`, `Пл/к`, `Удален*`); (б) `50–500` уникальных названий услуг прайса без точного совпадения в 804н; (в) колонка «Примечание/История», где вперемешку зубы, аллергии и диагнозы | **СТРОГО уникальные значения справочника** (дедуплицированные, очищенные от ФИО/телефонов/дат regex-фильтром ПДн — `50–300` строк вместо миллиона!) либо 15 обезличенных шаблонов комментариев (`[ИМЯ] зуб 36 пульпит...`) | (а) Словарь `sourceToken -> CanonicalToothState` для локального конвертера; (б) Классификация услуг в `order804nCode` + `category` + `taxDeductionCode`; (в) Декларативные regex-правила извлечения (не построчная генерация!) с проверкой точности на локальной выборке | `SOTA_FAST_CASCADE` (пачками по `50` уникальных терминов, `<= 6` вызовов на весь переезд!) |
| **Уровень 3: Переводчик на тёплый человеческий язык клиники (Генератор карточек Квиза)** | Только для `<= 7` спорных вопросов, где `confidence < 0.92` (Путь 2) | Структура спорной колонки/символа + обезличенная роль + детерминированные варианты ответов (примеры реальных строк подставляются **локально на бэкенде/клиенте ПОСЛЕ ответа LLM**, никогда не уходя в облако!) | Понятная, дружелюбная формулировка вопроса без единого ИТ-термина + человеческая подсказка для кнопки *«Не знаю, что это»* (например: *«В старой программе так часто обозначают остаток на лицевом счёте — посмотрите на 5 карточек ниже, чтобы вспомнить, что значит минус»*) | `SOTA_FAST_CASCADE` (`1` батч-вызов на все `<= 7` вопросов, `<= 1 500` tokens) |

> **🛑 ЖЕЛЕЗНЫЙ ЗАКОН 152-ФЗ (ZERO PII TO LLM) + 100% OFFLINE FALLBACK:**
> 1. **Локальная подстановка живых примеров (Template Injection):** LLM Уровня 3 генерирует шаблон вопроса с плейсхолдерами (`"Мы нашли колонку {{columnName}}, где записано {{sample1}}, {{sample2}}. Это ФИО пациента?"`), а реальные строки из файла (`"Смирнова Елена Викторовна"`) подставляются **строго локально внутри клиники** при отдаче карточки в браузер админа! Ни одно ФИО, телефон, паспорт, СНИЛС, адрес или диагноз конкретного пациента **никогда** не покидают периметр клиники!
> 2. **100% Автономный Офлайн-режим (`allowLlm: false` или нет сети/ключей):** все 3 уровня имеют встроенный локальный детерминированный эквивалент: Уровень 1 → 16 вендор-профилей + `ForeignKeyGraphInference` + Профайлер v2; Уровень 2 → словарь 89 дефектов StomX/043у + `nomenclature804nMatcher` Levenshtein + regex-экстрактор; Уровень 3 → библиотека готовых тёплых русских шаблонов вопросов для каждого типа сомнения!

#### 3. Контракт Zero-PII пакета (`AnonymizedBundleProfile`) и `UniversalMigrationSpec` (Zod `.strict()`)
1. **Имена таблиц и колонок** (с санитизацией от случайно попавших телефонов/ФИО).
2. **Статистика по колонке:** `nonEmptyRatio`, `distinctRatio`, `minLen`, `maxLen`, распределение сигнатур (`{ PHONE_RU: 0.94 }`), числовые квантили (наличие минусов, кратность `100`).
3. **Маски формы (`shapeMasks`, top-5):** `maskValueShape` (`Яяяяяя Яяяя Яяяяяяяя`, `+9 (999) 999-99-99`, `99.99.9999`, `A99.99.999`).
4. **Белый список безопасных справочных токенов (`safeDomainTokens`):** при `distinctCount <= 25 && distinctRatio < 0.05` передаются только совпавшие со словарём мед/фин-терминов токены; всё прочее заменяется на `<ENUM_TOKEN_N>`.
5. **Граф FK (`foreignKeys`):** обнаруженные связи между таблицами.

```typescript
// packages/shared/src/migration/universalSpec.ts (exactOptionalPropertyTypes: true)
import { z } from "zod";

export const migrationEntityKindV2Schema = z.enum([
	"clinic",
	"doctor",
	"service",
	"family_group",
	"patient",
	"appointment",
	"visit",
	"tooth_state",
	"treatment_plan",
	"treatment_plan_item",
	"invoice",
	"invoice_item",
	"payment",
	"opening_balance",
	"inventory_item",
	"document",
	"imaging_study",
	"ignore",
]);

export const toothNotationModeSchema = z.enum([
	"auto",
	"fdi",
	"universal_1_32",
	"palmer",
	"dentalpro_fdi_jaws",
	"stomx_id_catalog",
	"ru_letter_formula",
]);

export const moneyUnitModeSchema = z.enum([
	"rubles_decimal",    // 1500.50 -> 150050 kop
	"kopecks_integer",   // 150050 -> 150050 kop
]);

/** Политика сохранения нераспознанных / помеченных «Не знаю» колонок (Zero Data Loss) */
export const unmappedColumnPolicySchema = z.enum([
	"archive_to_legacy_metadata", // По умолчанию! В administrative_profile.legacyMetadata (ни 1 байт не потерян)
	"append_to_patient_notes",    // Дописать читаемой строкой в заметки карточки
	"explicitly_ignore",          // Только если админ/эксперт явно нажал «Не переносить»
]);

export const tableMappingSpecSchema = z.object({
	sourceKey: z.string().min(1),
	entityKind: migrationEntityKindV2Schema,
	primaryKeyColumn: z.string().nullable(),
	watermarkColumn: z.string().nullable(),
	moneyUnit: moneyUnitModeSchema.default("rubles_decimal"),
	toothNotation: toothNotationModeSchema.default("auto"),
	/** Знак суммы для возвратов и сальдо (обязателен к уточнению в квизе при неоднозначности!) */
	negativeAmountMeans: z.enum(["refund", "patient_debt", "clinic_advance", "invalid"]).default("refund"),
	/** Словарь нестандартных обозначений формулы зубов (например {"Pt": "periodontitis"}) */
	customToothCodeMap: z.record(z.string(), z.string()).default({}),
	/** Если 1 строка содержит и пациента, и визит, и оплату (широкий Excel-отчёт!) */
	splitCompositeEntities: z.array(migrationEntityKindV2Schema).default([]),
	columns: z.array(
		z.object({
			sourceColumn: z.string().min(1),
			targetField: z.string().min(1), // закрытый migrationTargetFieldV2Schema или "__legacy_metadata__"
			confidence: z.number().min(0).max(1),
			origin: z.enum(["vendor_profile", "generic_rule", "fk_graph", "llm_verified", "human_quiz", "operator"]),
			unmappedPolicy: unmappedColumnPolicySchema.default("archive_to_legacy_metadata"),
			transformHint: z.enum([
				"none",
				"strip_rtf",
				"strip_html",
				"excel_serial_date",
				"split_fio",
				"parse_formula_inline",
				"extract_teeth_from_text",
				"invert_sign",
			]).default("none"),
			rationale: z.string().max(240),
		}).strict(),
	),
	joinEdges: z.array(
		z.object({
			localColumn: z.string().min(1),
			referencesSourceKey: z.string().min(1),
			referencesColumn: z.string().min(1),
			targetEntityKind: migrationEntityKindV2Schema,
			verifiedByHuman: z.boolean().default(false),
		}).strict(),
	).default([]),
}).strict();

export const universalMigrationSpecSchema = z.object({
	specVersion: z.literal(2),
	detectedVendorCode: z.string().nullable(),
	clinicTimezone: z.string().min(1),
	openingBalancePolicy: z.enum([
		"skip",
		"create_opening_documents_if_no_ledger",
		"reconcile_against_imported_ledger",
	]).default("create_opening_documents_if_no_ledger"),
	tables: z.array(tableMappingSpecSchema).min(1),
}).strict();
```

#### 4. Трёхрежимная воронка уверенности (`ConfidenceRoutingPolicy`) и Адаптивный Человеческий Квиз (`AdaptiveQuestionDeductionEngine`)

Ключевой принцип удобства: **не спрашивать очевидное, но мгновенно и по-человечески уточнить критически опасное (знак долга/аванса, ФИО пациента vs врача, чужие коды формулы, склейку файлов)**.

```typescript
// packages/shared/src/migration/humanClarification.ts (exactOptionalPropertyTypes: true)
import { z } from "zod";

export const confidenceRouteSchema = z.enum([
	"autopilot",     // Путь 1: >= 92% уверенности И 0 критических рисков (знак сальдо/пациент vs врач однозначны)
	"human_quiz",    // Путь 2: < 92% ИЛИ есть хотя бы 1 критическая развилка -> 1..7 карточек-вопросов простым языком
	"expert_table",  // Путь 3: переключение по желанию ИТ-админа в полную таблицу сопоставления
]);

export interface ConfidenceRoutingPolicy {
	/** Порог полного автопилота без единого вопроса */
	readonly autopilotMinOverallConfidence: 0.92;
	/** Критические поля, которые ВСЕГДА требуют вопроса при confidence < 0.95 (цена ошибки = перевёрнутые деньги/ФИО) */
	readonly criticalConfirmationTriggers: readonly [
		"signed_balance_polarity",     // Минус — это долг пациента или аванс?
		"patient_vs_doctor_fullname",  // В таблице 2 колонки ФИО: какая пациент, какая врач?
		"ambiguous_tooth_notation",    // Зубы 11..32 без маркеров: FDI или Universal?
		"unknown_tooth_symbol_frequent", // Неизвестный код формулы (напр. Pt) встречается >= 10 раз
		"inferred_multi_file_join",    // Неподтверждённая склейка двух файлов Excel/CSV
		"money_unit_rub_vs_kopecks",   // Все суммы кратны 100 и похожи на копейки
	];
	/** Максимум вопросов в квизе, чтобы не утомить администратора */
	readonly maxQuizQuestions: 7;
	/** Всё, что не попало в топ-7 или получило ответ «Не знаю», гарантированно идёт в Zero-Data-Loss хранилище */
	readonly zeroLossDefault: "archive_to_legacy_metadata";
}

export const clarificationQuestionKindSchema = z.enum([
	"column_identity",        // «Это ФИО пациента или врача?»
	"money_sign_polarity",    // «Минус (-4 500) — это долг пациента или аванс?»
	"tooth_symbol_meaning",   // «Что значит Pt у зуба 36 (142 раза)?»
	"table_join_confirm",     // «id_pac = 4081 из priemy.xlsx — это Смирнова Е.В. из baza.xlsx?»
	"date_format_disambiguate", // «04/07/2025 — это 4 июля или 7 апреля?»
	"money_unit_confirm",     // «150000 — это 1 500 ₽ или 150 000 ₽?»
]);

export const clarificationOptionSchema = z.object({
	optionId: z.string().min(1),
	label: z.string().min(1),                  // Простой русский текст: «Да, это ФИО пациента»
	isAiRecommended: z.boolean().default(false),
	/** Детерминированная мутация UniversalMigrationSpec при выборе этого варианта */
	specPatch: z.object({
		targetField: z.string().optional(),
		negativeAmountMeans: z.enum(["refund", "patient_debt", "clinic_advance", "invalid"]).optional(),
		customToothMapping: z.record(z.string(), z.string()).optional(),
		confirmJoinEdge: z.boolean().optional(),
		unmappedPolicy: z.enum(["archive_to_legacy_metadata", "append_to_patient_notes", "explicitly_ignore"]).optional(),
	}).strict(),
}).strict();

export const clarificationQuestionCardSchema = z.object({
	questionId: z.string().min(1),
	kind: clarificationQuestionKindSchema,
	impactScore: z.number().min(0).max(100),   // Сортировка от самых важных (деньги/пациенты -> формула -> прочее)
	sourceKey: z.string().min(1),
	sourceColumn: z.string().optional(),
	/** Понятный вопрос БЕЗ ИТ-терминов (для стандартных триггеров 0-token шаблон; LLM только для редких неясных колонок) */
	title: z.string().min(1),
	/** Человеческое пояснение для кнопки «Не знаю, что это» */
	humanHint: z.string().min(1),
	/** Живые примеры из локального файла (подставлены ЛОКАЛЬНО, никогда не уходили в LLM!) */
	inlineExamples: z.array(z.string()).max(4),
	/** 3–5 полных строк файла для кнопки «Показать карточки целиком, чтобы я вспомнила» */
	fullRowPeek: z.array(z.record(z.string(), z.string())).max(5),
	options: z.array(clarificationOptionSchema).min(2).max(5),
	/** Безопасный выход при нажатии «Не знаю»: заметки для нефинансовых полей ИЛИ карантин бухгалтеру (`needs_accountant_review`) для полярности долга/рубля-копейки! */
	dontKnowSafeFallback: z.object({
		label: z.string(), // «Не знаю — сохранить в заметки карты» или «Отложить в финансовый карантин для сверки бухгалтером»
		unmappedPolicy: z.enum(["archive_to_legacy_metadata", "append_to_patient_notes", "quarantine_for_accountant_review"]),
	}).strict(),
}).strict();

export interface AdaptiveQuestionDeductionEngine {
	/**
	 * Вычисляет маршрут ('autopilot' | 'human_quiz') и формирует отсортированную очередь
	 * максимум из 7 самых влиятельных карточек-вопросов.
	 */
	planClarifications(params: {
		spec: z.infer<typeof universalMigrationSpecSchema>;
		profiles: readonly unknown[];
		sampleRowsBySource: Record<string, Array<Record<string, string>>>;
	}): {
		route: z.infer<typeof confidenceRouteSchema>;
		overallConfidence: number;
		questions: Array<z.infer<typeof clarificationQuestionCardSchema>>;
		autoArchivedLowImpactColumns: string[];
	};

	/**
	 * Мгновенный дедуктивный пересчёт после КАЖДОГО ответа админа:
	 * 1) Применяет specPatch;
	 * 2) Дедуктивно закрывает зависимые вопросы (например: подтверждение «CL_FIO = ФИО пациента»
	 *    автоматически повышает уверенность «DOC_FIO = ФИО врача» до 0.96 и снимает вопрос с врача;
	 *    подтверждение «минус = долг» снимает все вопросы по полярности сальдо в остальных листах;
	 *    подтверждение «Pt = Периодонтит» мгновенно идентифицирует русскую нотацию 043/у для C/P/R/П/К!);
	 * 3) Сохраняет ответы в `migration_bundles.clarification_answers_json` и профиль клиники для Delta Cutover.
	 */
	applyAnswerAndDeduce(params: {
		currentSpec: z.infer<typeof universalMigrationSpecSchema>;
		questionId: string;
		selectedOptionId: string | "dont_know_safe_archive";
	}): {
		updatedSpec: z.infer<typeof universalMigrationSpecSchema>;
		resolvedQuestionIds: string[]; // Вопросы, автоматически снятые дедукцией!
		remainingQuestions: Array<z.infer<typeof clarificationQuestionCardSchema>>;
		readyForCommit: boolean;
	};
}
```

#### 5. 6 барьеров анти-галлюцинационной верификации LLM + Принцип «Zero Data Loss»
Каждый ответ LLM из встроенного `OmniLlmGateway` проходит 6 жёстких проверок ДО показа оператору:
1. **Strict Schema & Closed Enum:** `universalMigrationSpecSchema.safeParse()` + проверка каждого `targetField` по закрытому словарю `migrationTargetFieldV2Schema`.
2. **Real Column Existence & No Duplicate Target:** каждая `sourceColumn` реально существует в заголовках таблицы; две колонки не назначены в одно скалярное поле.
3. **Sample Parse-Rate Verification (`>= 75%`):** каждая предложенная LLM пара `(sourceColumn -> targetField)` прогоняется через реальный нормализатор Стадии 4 на 200 реальных строках выборки; если `parseRate < 0.75` — предложение отвергается и пишется в `llm_rejected_suggestions`.
4. **Money Unit Sanity Check:** если LLM предложила `kopecks_integer`, но значения содержат десятичную точку/запятую (`1500.50`) — принудительно отклоняется!
5. **FK Join Hit-Rate & Acyclicity (`>= 60%`):** каждое `joinEdge`, предложенное LLM, проверяется по пересечению реальных значений; цикл отвергается.
6. **Confidence Ceiling (`<= 0.80`):** LLM не может в одиночку перевести неизвестную базу в Автопилот (`>= 0.92`) — для незнакомых/спорных полей сработает дружелюбный Путь 2 (Квиз), где живой человек за 30 секунд подтверждает 3–5 ключевых догадок!

**Принцип «Ни один байт не пропадёт даже при ошибке юзера» (`ZeroLossUnmappedPolicy`):**
- Любая нераспознанная колонка, а также любая колонка, где админ нажал *«Не знаю»*, **никогда не выбрасывается молча**: она сохраняется в структурированное поле `patients.administrative_profile.legacyMetadata` (или в читаемый блок заметок карты — по выбору) с сохранением исходного названия колонки.
- Полная копия каждой исходной строки навсегда сохраняется в `migration_staging_records.raw_json` (под тем же `FORCE RLS` и правами доступа, что и медкарты).
- Если админ ошибся в ответе квиза (например, перепутал знак долга с авансом и заметил это уже в карточках пациентов) — он нажимает **«Откатить этот перенос»** (по `bundleId`/`runId`), исправляет 1 ответ в сохранённом `clarification_answers_json` и перезапускает перенос за 20 секунд!


---

### 3.5. Стадия 4 — Доменные нормализаторы, Универсальный Конвертер Зубных Формул, 804н/МКБ-10 и Multi-Entity Resolution

#### 1. Универсальный Конвертер Зубных Формул (`apps/api/src/migration/normalizers/universalDentalFormulaConverter.ts`)

Главная клиническая гордость Omni-Migrator 2.0 и исправление бага **`D-10`** (`financialAndClinicalNormalizers.ts:302-354`). Конвертация строго **двухфазная**:

- **Фаза A — Табличная дисамбигуация нотации (`detectTableToothNotation(sampleValues: string[])`):**
  По одному зубу `"16"` невозможно понять — это FDI `16` (верхний правый первый моляр) или Universal `#16` (верхний левый зуб мудрости, т.е. FDI `28`)! Решение принимается **на уровне всей колонки/таблицы**:
  1. Если есть хотя бы один код в `{1..10, 19, 20, 29, 30}` или молочные буквы `A..T` → **`universal_1_32`** (100% доказано, в FDI этих чисел нет!).
  2. Если есть символы квадрантов Palmer (`UR`, `UL`, `LR`, `LL`, `┘`, `└`, `┐`, `┌`, `⏌`, `⎿`, `+6`, `6+`, `-6`, `6-`) → **`palmer`**.
  3. Если есть `100`, `101`, `102` вместе с `11–48` → **`dentalpro_fdi_jaws`**.
  4. Если есть `JU`, `JL`, `C` или JSON со структурой `defect_id`/`is_child` → **`stomx_id_catalog`**.
  5. Если все коды укладываются в `{11..18, 21..28, 31..38, 41..48, 51..55, 61..65, 71..75, 81..85}` или точечный формат `1.6`, `4.8` → **`fdi`**.
  6. Если в ячейке строка вида `18-О 17-П 16-С(MO) 36-К 46-ИМ` или `16: кариес, 26: пломба` → **`ru_letter_formula`** (1 строка раскрывается в массив записей `CanonicalToothState[]`!).

- **Фаза B — Каноническая таблица трансляции в модель `tooth_states` DENTE:**

| Исходное обозначение | Источник | Целевой `toothNumber` (FDI) / `state` / `surfaces` в DENTE |
|---|---|---|
| Universal `1..8` → `18..11`; `9..16` → `21..28`; `17..24` → `38..31`; `25..32` → `41..48` | Open Dental, Dentrix, D4W (US/AU) | Точное биективное отображение в FDI `11–48`; молочные `A..E → 55..51`, `F..J → 61..65`, `K..O → 75..71`, `P..T → 81..85` |
| Palmer `UR1..8 / +1..8`, `UL1..8 / 1..8+`, `LL1..8 / 1..8-`, `LR1..8 / -1..8` (и `A..E`) | D4W, зарубежные клиники | `UR` → квадрант `1`/`5`, `UL` → `2`/`6`, `LL` → `3`/`7`, `LR` → `4`/`8` |
| Челюсти: `100` (обе), `101` (верх), `102` (низ) / StomX `JU(54)`, `JL(55)`, `C(53)` | DentalPRO, StomX | Хранить как челюстной маркер (`scope: "upper_jaw" | "lower_jaw" | "both_jaws"`) в `treatment_items.toothCode` (`"JU"`/`"JL"`/`"ALL"`) и в `visit_diaries`, **НЕ раздувая** одонтограмму в 32 дублирующие строки `tooth_states`! |
| Русская буквенная формула (Форма 043/у, IDENT, Инфодент, StomX, 1С) | Все российские МИС | `С`/`C` → `caries` (`K02`); `Р`/`P` → `pulpitis` (`K04.0`); `Pt`/`Пт` → `periodontitis` (`K04.5`); `R`/`Кр` → `root_remnant`; `О`/`O`/`Отс`/`У`/`0`/`X` → `missing`; `П`/`F` → `filling`; `К`/`Cr` → `crown`; `И`/`Мост` → `pontic`; `ИМ`/`Imp` → `implant`; `В`/`Вин` → `veneer`; `ВК`/`НК` → `inlay_onlay`; `Дп`/`Дк` → `defective_restoration`; `Кл` (леч. каналы) → `endo_treated` (`clinicalData.endoTreated = true`); `AI`/`AII`/`AIII`/`I`/`II`/`III` → `mobilityGrade: 1|2|3`; `Пг`/`Г`/`Фл`/`Кд` → `non_carious_lesion` |
| Поверхности (`M, O, D, B/V/В, L/P/О/Я, I, C`) | DentalPRO, StomX, IDENT, D4W | Нормализация в канонический набор DENTE `["mesial", "occlusal", "distal", "vestibular", "oral"]` (где `B`/`V`/`В` → `vestibular`, `L`/`P`/`Я` → `oral`, `MO`/`MOD`/`MODBL` расщепляются посимвольно!) |
| Свободный текст комментария визита (*«36 зуб глубокий кариес, пломба», «удалили 4.8»*) | **YCLIENTS / Altegio / Excel** | Контекстный regex-экстрактор пар `(зуб FDI + клинический триггер)` с `confidence: 0.70`, создающий черновую пометку в `tooth_states` (если зуб ещё не заполнен более точным источником) и фиксирующий исходный текст в `notes` |

#### 2. Точные деньги (`Signed BIGINT Kopecks`), возвраты и открывающие остатки (Opening Balances)
- **Единый парсер `normalizeSignedMoneyKopecks(raw, moneyUnit)`:**
  - Без `parseFloat`, строго через целочисленную строковую арифметику (`BigInt`).
  - Понимает `1 500,50 ₽`, `1500.5`, `-3 200,00`, бухгалтерский минус `(3 200.00)` → `-320000n`.
  - Если `moneyUnit === "kopecks_integer"`, валидирует отсутствие дробной части и переводит напрямую в `BigInt`.
- **Обработка возвратов (исправление `D-11`):** отрицательные суммы в таблице платежей при `negativeAmountMeans === "refund"` создают запись в `payments` с `amountKopecks = abs(value)` (или со знаком согласно канону леджера DENTE `BILLING_AND_FINANCE.md` — строго проверить текущий знак возврата в `cashbox.ts` на этапе реализации!), `status = "refunded"`, и с флагом безналичного возврата мимо ящика `"main"`.
- **Политика Открывающих Остатков (Авансы и Долги пациентов):**
  - *Сценарий А (клиника перенесла ТОЛЬКО пациентов с колонкой «Баланс / Аванс / Долг», без полной истории счетов за 10 лет):* для каждого `advanceBalanceKopecks > 0n` создаётся выверенная проводка переноса аванса (`payments` с `note = "Перенос остатка аванса при миграции"`, `clientMutationId = "mig-open-adv:<runId>:<patientExtId>"` + `advance_deposit_taggings`); для каждого `debtBalanceKopecks > 0n` создаётся открытый счёт переноса долга (`patient_invoices` со `status = "unpaid"`, синхронно во все 3 колонки суммы!).
  - *Сценарий Б (клиника перенесла полную историю счетов и оплат + файл сальдо):* `openingBalancePolicy = "reconcile_against_imported_ledger"` **сравнивает** вычисленное сальдо `(сумма оплат - сумма счетов)` с сальдо из карточки старой CRM! При расхождении `!= 0 коп.` разница выводится в отчёт сверки и (по выбору владельца) закрывается корректировочной проводкой `opening_balance_adjustment`, чтобы на 1-й день работы в DENTE баланс каждого пациента сошёлся до копейки!

#### 3. Классификация прейскуранта 804н, МКБ-10 и Multi-Entity Resolution
- **Прейскурант (`service`):** для каждой импортируемой услуги прогоняется существующий [`nomenclature804nMatcher.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/ai/pricelistIngest/nomenclature804nMatcher.ts) (точное совпадение по коду `A16.07.*` → Levenshtein + словарный матчер) — автоматически заполняются `order804nCode`, `category`, `specialty`, `taxDeductionCode` (Код 1 / Код 2 для справки ФНС КНД 1151156!), `salaryPriceKopecks`.
- **Нормализация дат и ФИО:**
  - Даты: поддержка `DD.MM.YYYY`, `YYYY-MM-DD`, `MM/DD/YYYY` (табличная дисамбигуация по значениям `> 12`!), Excel serial dates (`1900`/`1904`), MySQL `'0000-00-00'` → `null`, локальные даты-время интерпретируются строго в `clinics.timezone`.
  - ФИО: отделение девичьей фамилии в скобках (`Иванова (Петрова) Анна`), нормализация `ё/е` для ключей поиска (но сохранение оригинала в карточке!), автоопределение пола по отчеству (`-ович/-евич` → `male`, `-овна/-евна` → `female`) если колонка пола пуста.
- **Multi-Entity Resolution (без карантина тёзок!):**
  1. **Пациенты:** индекс существующих + загруженных в этом бандле пациентов по `(sourceSystem + sourceEntityId)`, `phone E.164`, `snils`, `(normalizedFio + birthDate)`, `(surname+initial + phone)`. Пороговая матрица: `>= 0.88` → автослияние (обновление пустых полей без затирания заполненных в DENTE); `0.62..0.88` при разных `externalId` → создание отдельной карточки + добавление пары в таблицу **`patient_duplicate_merge_queues`** для спокойного разбора администратором после переезда (ноль срывов переноса!).
  2. **Семьи (`family_groups`):** группировка по общему номеру телефона родителя + разнице возраста `>= 18` лет либо по явному `familyRef`/`representativeRef` из старой CRM (IDENT, StomX, DentalPRO).
  3. **Врачи (`users`):** сначала сопоставление по ФИО / СНИЛС / телефону с уже заведёнными сотрудниками DENTE; ненайденные исторические врачи создаются с `role = "doctor"`, `isActive = false`, `passwordHash = null` (чтобы история приёмов и выручка по врачам сохранились на 100%, но архивный врач не мешал в активном расписании!).
  4. **Многоключевой поиск ссылок (`resolvePatientLink` — исправление бага `D-03`):** при загрузке визитов/оплат/формул ссылка ищется каскадом: `extId` → `cardNumber` → `phone E.164` → `(normalizedFio + birthDate)` → `unique normalizedFio`! Только если все 5 ключей не дали однозначного пациента — строка идёт в карантин `broken_reference` с подсказкой ближайших кандидатов.

---

### 3.6. Стадия 5 — Топологический мультитабличный загрузчик (14 сущностей), Сверка копеек, Карантин, Откат и Delta Cutover

#### Топологический порядок загрузки 14 сущностей (все в `apps/api/src/migration/loader/`)

| Порядок | Сущность | Целевые таблицы PG18 | Обязательные правила записи (анти-косяки) |
|---:|---|---|---|
| `10` | `clinic` | `clinics`, `chairs` | Матчинг по имени филиала с существующими `clinics`; сохранение `timezone`. |
| `20` | `doctor` | `users`, `doctor_commissions` | Историческим врачам `isActive: false`, `passwordHash: null`; ставка % в `doctor_commissions`. |
| `30` | `service` | `service_catalog_items` | Строго `*Kopecks BIGINT` (`priceKopecks`, `basePriceKopecks`, `salaryPriceKopecks`, 0 `*_rub`), `order804nCode`. |
| `35` | `family_group` | `family_groups` | Создание семейных узлов (`balance` + `balanceKopecks`) до привязки пациентов. |
| `40` | `patient` | `patients`, `patient_duplicate_merge_queues` | Паспорт/СНИЛС/аллергии/номер карты старой CRM — в `administrative_profile`; обновление `familyGroupId`/`homeClinicId`. |
| `50` | `appointment` | `appointments` | Привязка `patientId` + `doctorUserId` + `chairId`; **для прошлых записей при `23P01` (4D GIST overlap) авто-ретрай с `isOverbooking: true` + предупреждение в отчёте!** |
| `60` | `visit` | `visits`, `visit_diaries`, `egisz_multiple_diagnoses` | Привязка `patientId` + `appointmentId` + `doctorId`; закрытые исторические дневники `isLocked: true`; очистка RTF/HTML. |
| `70` | `tooth_state` | `tooth_states`, `tooth_state_history` | Сортировка по дате осмотра: ранние снимки → `tooth_state_history`, финальный срез → `tooth_states` (`ON CONFLICT (organization_id, patient_id, tooth_number) DO UPDATE`). |
| `80` | `treatment_plan` & `items` | `treatment_plans`, `treatment_plan_stages`, `treatment_plan_items_new`, `treatment_items` | `totalPriceKopecks` + `totalPrice` (0 `*_rub`), этапы и позиции плана. **Анти-фейк реконсиляция выполненных этапов:** если на тот же зуб/услугу в `invoices` / `visits` / `tooth_states` (`implant` / `crown` позже даты создания плана) уже зафиксировано выполнение или оплата, но старая МИС оставила строку в статусе `planned`, при импорте этап авто-закрывается как `completed_historical` — 0 ложного спама в «Охотник за планами `R2`» и 0 дутой суммы в `Trojan Revenue Audit`! |
| `90` | `invoice` & `invoice_item` | `patient_invoices`, `invoice_items` | Строго `totalPriceKopecks` (`BIGINT`, 0 `*_rub` после `DDL 0309`) + привязка `visitId`/`treatmentPlanId`. |
| `100` | `payment` & `opening_balance` | `payments`, `advance_deposit_taggings`, `patient_invoices` | `clientMutationId = "mig:<runId>:<sourceSystem>:..."`, возвраты `status = "refunded"` (`buildCanonicalRefundPaymentAmounts`), строго `amountKopecks BIGINT`, открывающие остатки авансов/долгов. |
| `110` | `inventory_item`, `document`, `imaging_study` | `inventory_items`, `generated_documents`, `attachments`, `imaging_studies`, `visit_examination_photo_links` | Складские остатки с мягким пропуском; DICOM/фото потоково (256 КБ заголовок + SHA-256, `concurrency = 1`). |

#### Оптимистический батч + Savepoint (`sp`) Fallback (исправление `D-02` и `D-12`)
Для достижения скорости **`>= 5 000 строк/сек`** даже на `5400 RPM HDD` без потери поштучной изоляции ошибок:
1. Внутри короткой транзакции `withTenantWriteCtx(orgId, async (tx) => ...)` берётся батч **`<= 250` строк** (всегда `< 65 535` bind-параметров PG18!).
2. **Быстрый путь (99% чистых батчей):** внутри одного `tx.transaction(async (sp) => ...)` выполняется массовый multi-row `sp.insert(table).values(rows).returning(...)` + массовый `sp.insert(migrationEntityLinks).values(links).onConflictDoNothing()`.
3. **Fallback при любой ошибке батча (SQLSTATE `23505`, `23503`, `23P01`, `22P02`):** внешний savepoint откатывается автоматически, и только этот 1 батч прогоняется построчно через `tx.transaction(async (sp) => ...)` с **ОБЯЗАТЕЛЬНЫМ использованием `sp` (а не `tx`!)** внутри коллбэка, переводом проблемной строки в `migration_quarantine_records` с человеческим русским пояснением из `explainDatabaseError`.
4. **Сердцебиение (`heartbeat`)** коммитится строго после каждого батча через `transactionStorage.exit()` — остальные пользователи клиники не блокируются ни на секунду.

#### Сверка до копейки v2 (исправление `D-04`)
Расширяем [`reconcile.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/reconcile.ts) 8 обязательными инвариантами (Акт сверки получает `balanced = true` ТОЛЬКО если пройдены все):
1. `row_conservation`: `sourceRows === loaded + updated + duplicate + quarantined + skipped` (по каждой таблице пакета).
2. `money_parse_completeness_kopecks`: `run.sourceMoneyTotalKopecks === stagedMoneyKopecks + quarantinedMoneyKopecks` (**теперь работает и на потоковом воркере**, т.к. `stagePipeline.ts` аккумулирует `BigInt` прямо из сырых строк источника и сохраняет в `migration_runs.source_money_total_kopecks`!).
3. `money_load_conservation_kopecks`: `stagedReadyMoneyKopecks === actualDbPaymentsSumKopecks` (прямой `SUM(amount_kopecks)` из целевой таблицы `payments` по `migration_entity_links` этого прогона!).
4. `refunds_conservation_kopecks`: `sourceRefundsKopecks === loadedRefundsKopecks`.
5. `opening_advances_conservation_kopecks`: `sourceAdvancesKopecks === loadedAdvancesKopecks` (точность `0` копеек!).
6. `opening_debts_conservation_kopecks`: `sourceDebtsKopecks === loadedDebtsKopecks` (точность `0` копеек!).
7. `patient_identity_completeness`: `0` загруженных пациентов с пустым ФИО или повреждённой кодировкой (`U+FFFD`).
8. `imaging_integrity_check`: `discoveredStudies === linkedStudies + unassignedQueueStudies` (ни один DICOM-снимок не пропал бесследно!).

#### Безопасный Атомарный Откат + Delta Cutover (доперенос изменений за выходные)

```mermaid
sequenceDiagram
    actor Owner as Владелец клиники
    participant UI as MigrationWizard 2.0
    participant API as Omni-Migrator Engine
    participant Old as Старая CRM (IDENT / API / Файл)
    participant PG as PostgreSQL 18 (DENTE)

    Note over Owner,PG: ПЯТНИЦА ВЕЧЕРОМ — Тестовый / Первичный перенос (Initial)
    Owner->>UI: Щелчок 1: Выбор источника (локальная БД / архив / API)
    UI->>API: Probe + Zero-PII Profile + Dry-Run
    API-->>UI: Сводка: 4 812 пац., авансы 412 350,00 ₽ (0 коп. расхождения)
    Owner->>UI: Щелчок 2: «Перенести данные»
    API->>PG: Топологический батч-импорт (L10..L110) + сохранение last_synced_hash + watermarks
    PG-->>UI: Акт сверки ✅ + кнопка «Откатить перенос»

    Note over Owner,PG: СУББОТА–ВОСКРЕСЕНЬЕ — Клиника работает в старой CRM + тестирует DENTE
    Note over Owner,PG: ПОНЕДЕЛЬНИК 08:30 — Delta Cutover за 2 минуты
    Owner->>UI: «Догрузить изменения за выходные» (syncMode = delta_cutover)
    API->>Old: Чтение строк > high_watermark_ts (или полный hash-diff нового архива)
    API->>PG: Проверка migration_entity_links (sourceEntityId + last_synced_hash)
    alt Новая запись (нет в entity_links)
        API->>PG: INSERT + новая ссылка entity_link
    else Изменилась в старой CRM, НЕ трогали в DENTE (target.updated_at <= link.last_synced_at)
        API->>PG: Safe UPDATE + обновление last_synced_hash
    else Изменилась И в старой CRM, И в DENTE (конфликт 3-way!)
        API->>PG: НЕ затирать DENTE! -> migration_quarantine_records (reason='delta_conflict')
    end
    PG-->>UI: Догружено +47 визитов, +38 оплат, 0 дублей, 1 конфликт на выбор
```

- **Откат по бандлу (`rollbackBundle`):** расширяет [`migrationHistory.ts:143-387`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/engineModules/migrationHistory.ts#L143-L387) на все 14 сущностей в строго обратном топологическом порядке (`110 → 10`). Сущности и пациенты, к которым уже успели привязать живые пострелизные визиты, оплаты, фискальные чеки `54-ФЗ` или подписанные дневники (созданные **не** этим бандлом), бережно сохраняются и помечаются как `detached_from_migration` (`0` ошибок `23503` FK и сохранность всех денег/чеков) с честным отчётом (`retainedPatientsCount`).
- **Интерактивный разбор карантина (Zero Dead-Ends):** оператор может прямо в экране отчёта поправить битую строку (например, выбрать правильного пациента для `broken_reference`, исправить сломанную дату или разрешить 3-way `delta_conflict` кнопкой *«Оставить версию DENTE»* / *«Принять из старой CRM»*) и нажать **«Догрузить исправленные»** (создаёт микро-повтор только по исправленным `quarantine` строкам с пересчётом Акта сверки!).

#### Единый контракт REST + SSE маршрутов Omni-Migrator 2.0 (`apps/api/src/routes/migrationRoutes/migrationBundleRoutes.ts`)

Все маршруты регистрируются строго через `routeFactories.ts` (ноль голых `app.post`, ноль `permission: "public"` на защищённых методах, `Idempotency-Key` UUIDv7 на мутациях, сериализация `bigint` в строку/безопасный JSON):

| Метод и URL | Фабрика (`routeFactories.ts`) | Право RBAC | Назначение и контракт |
|---|---|---|---|
| `POST /api/migration/bundles` | `defineTenantMutation` | `settings.imports` | Создать пустой пакет `MigrationBundle` (`connectorKind`, `syncMode`, `parentBundleId?`). |
| `POST /api/migration/bundles/:id/upload` | `defineStreamRoute` | `settings.imports` | Потоковый приём файла/архива/папки (мультивызов для N файлов) на диск с SHA-256 без удержания PG TX. |
| `POST /api/migration/bundles/:id/probe` | `defineStreamRoute` | `settings.imports` | Распаковка контейнеров → кодировка → Vendor Fingerprinting v2 → FK Graph → 3-уровневый Zero-PII LLM (или offline) → возврат `{ route, overallConfidence, spec, questions[], dryRunPreview }`. |
| `POST /api/migration/bundles/:id/clarify` | `defineStreamRoute` | `settings.imports` | Принять 1 ответ админа на `ClarificationQuestionCard` (или `"dont_know_safe_archive"`), прогнать `AdaptiveQuestionDeductionEngine`, вернуть `{ resolvedQuestionIds, remainingQuestions, readyForCommit, updatedPreview }`. |
| `PUT /api/migration/bundles/:id/spec` | `defineTenantMutation` | `settings.imports` | Сохранить ручные правки из Режима Эксперта (Путь 3) со строгой валидацией `universalMigrationSpecSchema`. |
| `POST /api/migration/bundles/:id/execute` | `defineTenantMutation` | `settings.imports` | Поставить пакет в очередь PG18 (`dryRun: boolean`, `syncMode: "initial" | "delta_cutover"`). |
| `GET /api/migration/bundles/:id/events` | `defineStreamRoute` | `settings.imports` | **SSE-поток прогресса** (события: `phase`, `table_progress`, `reconciliation_ready`, `completed`, `error`; `heartbeat` каждые 15 с; 0 удержанных PG TX!). |
| `GET /api/migration/bundles/:id/reconciliation` | `defineTenantQuery` (`READ ONLY`) | `settings.imports` | Получить 8-проверочный Акт сверки до копейки + сводку по 14 сущностям + URL печати PDF/HTML. |
| `GET /api/migration/bundles/:id/quarantine` | `defineTenantQuery` (`READ ONLY`) | `settings.imports` | Виртуализированная keyset-выборка спорных строк и `delta_conflict` (`limit <= 100`). |
| `POST /api/migration/bundles/:id/quarantine/resolve` | `defineTenantMutation` | `settings.imports` | Применить ручное исправление/выбор 3-way конфликта к выбранным строкам карантина и догрузить их микро-батчем. |
| `POST /api/migration/bundles/:id/rollback` | `defineStreamRoute` | `settings.imports` | Безопасный откат всех 14 сущностей бандла в обратном топологическом порядке (`110 → 10`) с сохранением пост-миграционных пациентов. |

---

### 3.7. Стадия 6 — UX «3 Бесшовных Пути в два щелчка» (Автопилот / Человеческий Квиз / Режим Эксперта) и План ликвидации Legacy

**Соответствие DENTE HIG & 46 Мандатам (`GEMINI.md §10`, `mobile_hig.md`):**
- **Ровно 1 залитая Primary CTA (`bg-[var(--primary)] text-white`, `#0d9488`) на экран** — никаких заборов из 5 зелёных кнопок и никакого кислотного `#2dd4bf`!
- **Живой клинический русский язык:** в видимом UI запрещены дев-жаргон (`staging`, `quarantine`, `checksum`, `FK`, `NDJSON`, `modeFit`, «1 клик», `varchar`) и коды приказов (`043/у`, `804н`, `54-ФЗ`) — заменять на *«Проверка данных»*, *«Требуют уточнения»*, *«Сверка до копейки»*, *«Медкарта приёма»*, *«Прейскурант»*. *(Названия исходных CRM вроде «IDENT», «Инфодент», «1С» разрешены строго внутри выбора источника миграции по Мандату `8ap`.)*
- **Max Modal Depth = 1:** мастер работает как встроенный экран Настроек (`Settings -> Перенос данных`) с плоской боковой шторкой (`380px` на ПК / `BottomSheetSurface` на `<= 768px`) для Режима Эксперта и разбора спорных записей.
- **Никакого `file.text()` в браузере (исправление `D-13`):** предпросмотр CSV/TSV читает максимум первые `64 КБ` через `file.slice(0, 65536).text()`; прогресс выполнения приходит через **SSE (`GET /api/migration/bundles/:id/events`)** вместо `180`-секундного `setInterval`.

#### Визуальная карта 3 Бесшовных Путей (Desktop `1440×900` + Mobile `390×844` + Electron)

1. **Экран 1 — «Выберите источник» (Щелчок 1):**
   - **В Electron (карточка-автодетект сверху):** если `dente:migration-discover-local-crms` нашёл на ПК локальную базу — сразу плашка доверия: *«На этом компьютере найдена база IDENT и папка рентген-снимков EzDent-i»* + единственная Primary-кнопка **«Проверить базу»**.
   - **3 вкладки Segmented Control (`p-1 bg-[var(--paper-soft)] rounded-xl`):** `Файлы и архивы` | `Локальная база (ПК)` | `Облачная CRM (API)`.
   - Тихий тумблер внизу (включён по умолчанию): *«Умный помощник для незнакомых таблиц (без передачи личных данных пациентов)»* — выключение гарантирует 100% офлайн-разбор.
2. **Авто-анализ (3–15 сек, SSE-прогресс) → Маршрутизация по уверенности (`ConfidenceRoutingPolicy`):**

   - **🚀 ПУТЬ 1 — Полный Автопилот (уверенность `>= 92%` и 0 критических развилок):**
     Для опознанных IDENT / DentalPRO / Инфодент / StomX / 1С / D4W / Renovatio / YCLIENTS и кристально ясных Excel-выгрузок мастер **НЕ задаёт админу НИ ОДНОГО вопроса!** Сразу открывается **Экран доверия и сверки**:
     - Заголовок: *«Найдена база IDENT — всё понятно на 99%»*.
     - Карточки сверки (Sentence case, `.dente-money`): `Пациенты: 4 218`, `Врачи: 9`, `Услуги прайса: 418`, `Приёмы и медкарты: 18 430`, `Зубная формула: 3 910 карт`, `Оплаты: 42 180 500,00 ₽`, `Авансы пациентов: 1 240 500,00 ₽`, `Долги: 89 100,00 ₽`, `Снимки: 1 420`.
     - Зелёный щит: *«Суммы сходятся до копейки. Дублей объединено: 63. Спорных записей: 14 (перенесём сейчас, разберёте позже)»*.
     - Единственная Primary CTA (`#0d9488`, mobile `sticky bottom-0 min-h-[52px]`): **«Перенести всю клинику»** (Щелчок 2!).
     - Тихая вторичная кнопка (Secondary): *«Показать все поля (режим специалиста)»* → мгновенный переход в Путь 3.

   - **💬 ПУТЬ 2 — Человеческий Квиз (уверенность `< 92%` или незнакомая самописная БД — «понятно даже неподготовленному админу»):**
     **КАТЕГОРИЧЕСКИЙ ЗАПРЕТ** показывать администратору техническую таблицу на 60 колонок! Вместо этого — **ровно ОДИН понятный вопрос на экран** (прогресс-бар `Вопрос 1 из 4`, максимум `3–7` вопросов от критичных к второстепенным; каждый ответ дедуктивно снимает остальные вопросы!):

     > **Карточка-вопрос А (Идентификация колонки):**  
     > *«Мы нашли в файле колонку `CL_FIO`, где записано: **«Смирнова Елена Викторовна»**, **«Иванов П.С.»**. Это **ФИО пациента**?»*  
     > - `[ ✓ Да, это ФИО пациента ]` *(Primary `#0d9488` — умная догадка ИИ)*  
     > - `[ Это ФИО врача ]` *(Secondary)* | `[ Другое поле… ]` *(Secondary)* | `[ Не переносить ]` *(Ghost)*  
     > - Внизу спокойная ссылка: *«Не знаю / Показать 5 строк целиком»* → раскрывает 5 реальных строк таблицы, человеческую подсказку ИИ и безопасную кнопку *«Оставить в заметках пациента, чтобы ничего не пропало»* (**Zero Data Loss!**).

     > **Карточка-вопрос Б (Критичный знак денег — защита от перевёрнутых долгов!):**  
     > *«В колонке `SALDO` у Смирновой Е.В. стоит **-4 500**, а у Козлова А.И. — **+12 000**. В вашей старой программе минус означает, что **пациент должен клинике**?»*  
     > - `[ ✓ Да, минус — это долг пациента ]` *(Primary)*  
     > - `[ Нет, минус — это аванс (клиника должна пациенту) ]` *(Secondary)*  
     > - `[ Показать 5 карточек целиком, чтобы я вспомнила ]` *(Ghost)*

     > **Карточка-вопрос В (Нестандартная зубная формула):**  
     > *«У зуба 36 в вашей базе часто стоит отметка **`Pt`** (встречается 142 раза). Что это значит у вас?»*  
     > - `[ ✓ Периодонтит ]` *(Primary)* | `[ Пульпит ]` | `[ Пломба ]` | `[ Сохранить как заметку ]`

     > **Карточка-вопрос Г (Склейка связанных файлов):**  
     > *«Файл `priemy.xlsx` ссылается на `id_pac = 4081`. Это тот же пациент, что `Код = 4081` (**Смирнова Е.В.**) из файла `baza.xlsx`?»*  
     > - `[ ✓ Да, всё верно ]` *(Primary)* | `[ Нет, это разные номера ]` *(Secondary)*

     После последнего вопроса (обычно за 20–40 секунд!) мастер автоматически переходит на **Экран доверия и сверки** (как в Пути 1) с одной Primary-кнопкой **«Перенести всю клинику»**.

   - **🛠️ ПУТЬ 3 — Режим Эксперта (тумблер «Показать все поля» доступен на любом шаге):**
     Боковая панель/полноэкранный режим для ИТ-специалиста или продвинутого управляющего:
     - Полная таблица сопоставления колонок по каждому файлу/таблице с бейджами уверенности (`Профиль` / `ИИ проверено` / `Уточнено`);
     - Живой предпросмотр **«Было в старой базе → Станет в DENTE»** на 10 реальных строках;
     - Настройка правил дедупликации, выбор отдельных таблиц/листов и политика открывающих остатков.

3. **Экран 3 — «Готово: Акт сверки, Карантин, Откат и Доперенос»:**
   - Кнопка скачивания **Акта сверки (PDF/HTML)** с копеечными итогами;
   - Вторичная кнопка **«Разобрать N спорных записей»** (интерактивная правка и микро-догрузка);
   - Вторичная кнопка **«Догрузить изменения (Delta)»** (доперенос за выходные без дублей);
   - Destructive-кнопка **«Откатить этот перенос»** (мгновенный безопасный откат даже если админ перепутал знак долга/аванса — с возможностью исправить 1 ответ в квизе и повторить!).

#### План вывода из эксплуатации и удаления Legacy (Системы 2 и 3)
После завершения Волны `M5` подлежат полному удалению (`git rm`, принцип 2FP):
1. `apps/web/src/components/settings/SettingsImportsTab.tsx` (460L) и `<details>`-спойлеры в `OwnerSettingsSection.tsx:431-439` и `SettingsOperationsTabContent.tsx:67-76`.
2. `apps/api/src/routes/smartImports.ts` (604L) + все 17 файлов `apps/api/src/services/imports/smartImports*.ts` (**8 904L** мёртвого театра!).
3. `apps/api/src/routes/migrationRoutes/expressImportRoutes.ts` (403L) — заменить тонким 30-строчным редиректом/адаптером поверх `MigrationBundle` (или удалить, если нет внешних вызовов).
4. Дублирующие парсеры `apps/api/src/services/imports/{d4wParser,identParser,infodentParser,csvParser}.ts` — **после** переноса их полезных алиасов колонок и D4W XML-правил в `apps/api/src/migration/vendorProfiles/` и `parsers/`.
5. Устаревшие поля `*Rub` в `packages/shared/src/migration.ts:176,202,337-339` → унифицировать на `*Kopecks`.


---

## РАЗДЕЛ 4. ВЕРИФИЦИРОВАННЫЙ СТЕК БИБЛИОТЕК, ЛИЦЕНЗИИ И БЮДЖЕТ `4 ГБ ОЗУ / 5400 RPM HDD`

### 4.1. Матрица верифицированных библиотек (только проверенные лицензии и пакеты)

Каждая библиотека ниже проверена на лицензионную чистоту, совместимость с Windows x64/Electron без боли компиляции C++ (`node-gyp`) и потоковую работу в рамках `LOW_SPEC`:

| Библиотека / Рантайм | Статус в DENTE | Лицензия | Назначение в Omni-Migrator 2.0 | Потоковость / Оценка RAM | Особые требования и ограничения |
|---|---|---|---|---|---|
| **`node:sqlite`** (built-in Node.js) | ✅ Уже есть (`formats/sqlite.ts`) | MIT (Node.js) | Чтение `.sqlite`/`.sqlite3`/`.db` без C++ сборки | Keyset `WHERE rowid > ? LIMIT 250` (`< 15 МБ`) | Исправить `OFFSET` → keyset (`D-09`); всегда `{ readOnly: true }`. |
| **`yauzl`** | ✅ Уже в `apps/api/package.json` | MIT | Потоковое чтение `.zip`, `.xlsx`, `.ods`, `.bacpac` | Потоковое (`< 20 МБ`) + `ByteLimitTransform` | Защита от zip-бомб (`<= 100:1`) и `../` path traversal. |
| **`dicom-parser`** + [`formats/dicom.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/formats/dicom.ts) | ✅ Уже в `apps/api/package.json` | MIT | Чтение DICOM Part 10 метаданных (только первые `256 КБ`) | Потоковое (`< 5 МБ`) | Никогда не декодировать пиксельный массив при индексации! |
| **`pg`** (+ `pg-cursor`) | ✅ `pg` уже установлен | MIT | Live Read-Only коннектор к PostgreSQL (Renovatio On-Prem, 1С PG, самописные) | Курсор по `250` строк (`< 15 МБ`) | Строго `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`. |
| **`pg_restore`** (CLI PG18) | ✅ В поставке PG18 DENTE | PostgreSQL License | Потоковая распаковка бинарных дампов `PGDMP` (`--file=-`) в SQL-лексер | Поток stdout (`< 30 МБ`) | Использовать только флаг `--file=-` (НИКОГДА не лить напрямую в боевую БД DENTE!). |
| **`saxes`** | ➕ Добавить (Wave M1) | **ISC** | Строгий потоковый SAX XML-парсер для `.xlsx`, `.ods`, D4W XML, 1С CommerceML/EnterpriseData, `.bacpac/model.xml` | Push-поток чанками (`< 10 МБ`) | Заменяет наивный DOM/regex в XML; иммунитет к XXE по дизайну. |
| **`stream-json`** (+ `stream-chain`) | ➕ Добавить (Wave M1) | **BSD-3-Clause** | Потоковый SAX-разбор больших JSON-выгрузок (`100–500 МБ`) | $O(1)$ (`< 20 МБ`) | Заменяет `JSON.parse` в `parsers/structured.ts` (`D-15`). |
| **`tedious`** | ➕ Добавить в Electron/API (Wave M4) | **MIT** | Pure-JS драйвер MS SQL Server (IDENT, МЕДИАЛОГ, LocalDB `.bak`) | Событийный поток `request.on('row')` (`< 25 МБ`) | Без `node-gyp`! Поддерживает `rowCollectionOnRequestCompletion: false`. |
| **`mysql2`** | ➕ Добавить в Electron/API (Wave M4) | **MIT** | Pure-JS драйвер MySQL/MariaDB | `.query(...).stream()` (`< 20 МБ`) | Нативный backpressure через Node Readable stream. |
| **`node-firebird`** | ➕ Добавить в Electron/API (Wave M4) | **MIT** | Pure-JS TCP wire-protocol для живых серверов Firebird 2.5/3.0/4.0 (Инфодент, D4W, ArchiMed+) | `sequentially` / keyset (`< 20 МБ`) | Явно передавать `charset: 'WIN1251'` и учитывать `WireCrypt` для FB 3.0+. |
| **`node-firebird-driver-native`** (опц. Electron) | ➕ Опц. в Electron (Wave M4) | **MIT** (Firebird: IDPL/MPL) | Прямое Embedded-открытие офлайн `.fdb` через `fbclient.dll` + `gbak` для `.fbk` | Потоковый fetch курсора (`< 40 МБ`) | Строго внутри Electron Windows-клиента (не ломать Linux/Docker API сборку!). |
| **`mdb-reader`** | ➕ Добавить (Wave M1) | **MIT** | Pure-JS чтение MS Access `.mdb` (Jet 3/4) и `.accdb` (ACE 12–17) | Буфер в RAM: **жёсткий лимит `<= 150 МБ`** | При файле `> 150 МБ` — честное предупреждение или Electron OLEDB-стрим во временный CSV. |
| **`7zip-bin`** | ➕ Добавить в Electron/API (Wave M1) | **LGPL v2.1+** (внешний CLI) | Распаковка `.7z` (и сложных архивов) через дочерний `7za.exe` | Внешний процесс (`< 50 МБ` RSS) | Запуск строго как отдельный процесс `execFile` (compliance LGPL + изоляция крашей + без shell injection!). |
| **`node-unrar-js`** | ➕ Добавить (Wave M1) | **RARLab unRAR** (free extract) | Распаковка `.rar` через WebAssembly без нативных зависимостей | Файловый/чанковый (`< 60 МБ`) | Соблюдать лимит распакованного размера и глубины архива `<= 3`. |
| **`mammoth >= 1.11.0`** | ➕ Добавить (Wave M1) | **BSD-2-Clause** | Извлечение таблиц и текста из `.docx` | Буфер документа (`<= 25 МБ` лимит на файл) | **ОБЯЗАТЕЛЬНО `>= 1.11.0`** (закрыт `CVE-2025-11849` directory traversal!). |
| **`unpdf`** / **`pdfjs-dist`** | ➕ Добавить (Wave M1) | **MIT** / **Apache-2.0** | Извлечение текстового слоя и таблиц по `(x, y)` из PDF-выписок | Постранично (`< 40 МБ`) | Не требует `node-canvas` / C++ библиотек. |

#### 🛑 ЧЁРНЫЙ СПИСОК БИБЛИОТЕК (АБСОЛЮТНЫЙ ЗАПРЕТ НА УСТАНОВКУ)
1. **`xlsx` (SheetJS) с публичного npm (`<= 0.18.5`)** — заморожен с 2022 года, содержит критические неисправленные CVE (`CVE-2023-30533` Prototype Pollution, `CVE-2024-22363` ReDoS/DoS), полностью ломает `npm audit`!
2. **`better-sqlite3` / `odbc` / `node-adodb` в основном API** — требуют C++ компилятора (`Visual Studio Build Tools`) или 32/64-bit ODBC-драйверов Windows и постоянно ломают сборку Electron/API; вместо них используем встроенный `node:sqlite`, pure-JS `mdb-reader`, `tedious`, `node-firebird`, `mysql2`.
3. **`adm-zip` / `jszip` для архивов миграции** — читают архив целиком в память (`readFileSync`), гарантированно роняют процесс на 300 МБ архиве; использовать строго потоковый `yauzl` / `7za`.

---

### 4.2. Жёсткий аппаратный бюджет для ПК клиники (`4 ГБ ОЗУ` / Celeron / `5400 RPM HDD`)

Обычный компьютер на ресепшене небольшой клиники имеет `4 ГБ ОЗУ` (из которых Windows + Chrome + PostgreSQL 18 + Electron уже занимают `~2.4 ГБ`). Воркеру миграции остаётся строго контролируемый коридор:

| Ресурс | Жёсткий потолок в Omni-Migrator 2.0 | Инженерный механизм соблюдения |
|---|---|---|
| **V8 Heap API / Electron API** | **`<= 1 536 МБ`** (`LOW_SPEC`) / `<= 2 048 МБ` (Desktop); пиковый прирост от миграции **`<= 250 МБ`** | Ноль `readFileSync` и `JSON.parse` на файлах `> 1 МБ`; `yauzl`/`saxes`/`stream-json`/`readline`; сброс `sharedStrings.xml` XLSX во временный SQLite, если уникальных строк `> 200 000`; `BoundedTtlMap` на всех кэшах resolution (`maxEntries <= 50 000`). |
| **Память вкладки браузера** | **`<= 60 МБ`** | Удалить `await file.text()` (`D-13`) → строго `file.slice(0, 65536).text()`; виртуализация таблицы карантина/маппинга (`<= 35` DOM-строк в окне). |
| **Пул PostgreSQL 18 (`pg.Pool`)** | **Максимум `1` активный воркер миграции на клинику** (`<= 1` коннект из пула `5–10`) | Короткие транзакции по `<= 250` строк (`< 500 мс` каждая); `0` удержанных PG-соединений во время распаковки архивов, сетевого Cloud API Pull, чтения локальной БД конкурента и запросов к LLM! |
| **Диск `5400 RPM HDD`** | **Строго `concurrency = 1`** для файловых операций (распаковка, копирование DICOM, SQL-батчи) | Последовательные батч-вставки `<= 250` строк (уменьшают число `fsync` WAL в `50×` по сравнению с поштучным `INSERT`!); автоматический `VACUUM ANALYZE` не запускать в рабочие часы; очистка временных файлов распаковки сразу после стейджинга (и cron `24 ч`). |
| **Защита живой работы клиники** | **`p95` расписания/кассы не деградирует во время миграции** | Межбатчевая пауза `setImmediate` / `25 мс` в `LOW_SPEC`-режиме между пачками `250` строк, чтобы Event Loop Fastify мгновенно обслуживал запросы врачей у кресла. |

---

## РАЗДЕЛ 5. ПОШАГОВАЯ ДОРОЖНАЯ КАРТА РЕАЛИЗАЦИИ (`M1 → M6`), МАТРИЦА ФИКСТУР И «ЗАЩИТА ОТ ДУРАКА»

### 5.1. Шесть волн реализации (`M1 → M6`) с чёткими границами владения файлами

Каждая волна спроектирована так, чтобы её можно было безопасно отдать отдельному агенту/мини-рою с полным прохождением всех 15 машинных гейтов DENTE (`typecheck`, `check:ratchet`, `check:migration-drift`, `check:ui-purity`, `check:ui-xray`, честные SUT-тесты без `source-grep`/фантомов):

> ✅ **Волны `M1–M6` реализованы в `HEAD`** (актуальный статус см. в сводной таблице в шапке документа). Подробные пофайловые отчёты и замеры `M1–M6` (§5.1) перенесены 1:1 в [`_archive/UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT_ARCHIVE.md) (в рутинной работе **НЕ читать**).

---

### 5.2. Матрица 13 обязательных синтетических фикстур («грязные реальные клиники»)

Ни одна волна `M1–M6` не может быть принята на «чистых игрушечных» CSV из 3 строк! В `apps/api/src/migration/tests/fixtures/` должен жить детерминированный синтетический набор (100% вымышленные ПДн, Мандат `8af`):

| # | Фикстура | Что именно проверяет (грязная реальность) |
|---:|---|---|
| **F-01** | `ident_dirty_bundle.zip` | Набор таблиц IDENT (`Persons`, `Patients`, `Receptions`, `Orders`, `Bills`, `Payments`), раздельные `SalaryPrice`, отрицательные возвраты, аванс `+12 500,50 ₽`, долг `-4 300,00 ₽`, наложения времени у прошлых приёмов (`23P01` GIST!). |
| **F-02** | `dentalpro_api_and_dump.json` | JSON DentalPRO: зубы `16`, `36` + челюсти `100`/`101`/`102`, дублирующиеся `SimplePlan` + `FinPlan`, `manuallyCost`, служебные блоки `type: "service"` (обед — не должен стать визитом!), несколько `cardNumbers` по филиалам. |
| **F-03** | `infodent_win1251_rtf.zip` | Файлы в `CP1251` + двойная порча mojibake (`UTF-8→CP1251→UTF-8`), RTF-дневники `{\rtf1\ansi\ansicpg1251...\'cf\'e0...}` в `CLHIST`, составной ключ `FILIAL_ID:PCODE`, русская формула `16-С(MO) 36-П 46-Отс`. |
| **F-04** | `stomx_89defects_medplans.json` | Формула StomX с ID дефектов `1,3,4,6,7,8,13,90`, челюсти `JU(54)/JL(55)`, прозрачный слой `rg_klkt`, рассрочка (`installments`) и 6 кассовых счетов (включая внутреннюю инкассацию, которая НЕ является оплатой пациента!). |
| **F-05** | `onec_odata_commerceml.xml` | 1С OData JSON + XML с `DeletionMark: true` (должны отсеиваться!), нулевыми GUID `00000000-0000-0000-0000-000000000000` (`→ null`), прайс-лист с кодами `A16.07.002` (804н) и шапкой отчёта на строках 1–7. |
| **F-06** | `yclients_freetext_teeth.json` | Экспорт YCLIENTS/Altegio без одонтограммы, но с комментариями врача (*«4.6 пульпит, каналы, пломба», «удалили 18 зуб»*) + проверка rate-limiter `429` retry. |
| **F-07** | `universal_vs_fdi_palmer.csv` | Две таблицы формул: таблица А с Universal `1–32` (включая `16`, `19`, `32` — `16` обязан стать FDI `28`!), таблица Б с FDI `11–48` (`16` остаётся `16`!) и таблица В с Palmer `UR6 / └6 / 55`. |
| **F-08** | `zero_vendor_custom_sqlite.db` + `custom_access.mdb` + `legacy_foxpro.dbf+.fpt` | Безымянные самописные базы с таблицами `t_kl`, `t_viz`, `t_den` БЕЗ объявленных `FOREIGN KEY` — проверка `ForeignKeyGraphInference` + 100% офлайн-маппинга (`allowLlm: false`). |
| **F-09** | `excel_nightmares.xlsx` + `pseudo_xls_html.xls` + `calc.ods` | Многолистовой XLSX, Excel serial dates `45123`, научная нотация телефона `7.916E+10` (обязана уйти в карантин!), строка «Итого» внизу (не должна удвоить сумму!), `.ods` с `number-columns-repeated="1024"`, HTML-таблица под расширением `.xls`. |
| **F-10** | `security_and_152fz_trap.zip` | Zip-бомба (`> 100:1`), путь `../../evil.txt`, вложенность архивов 5 уровней, XSS/SQLi в ФИО, + перехват исходящего промпта LLM на всех 3 уровнях (L1/L2/L3) с жёстким `assert` на отсутствие **любой** подстроки ФИО/телефона/паспорта/СНИЛС. |
| **F-11** | `delta_cutover_weekend.json` | Первичный перенос → живая правка карточки пациента №42 в DENTE → догрузка дельты выходного дня: новые строки вставлены, нетронутые обновлены, пациент №42 **не затёрт** и попал в `delta_conflict`, повторный прогон идемпотентен (`0` дублей). |
| **F-12** | `scale_100k_lowspec_bench` | Генератор `100 000` строк (`20К` пациентов + `40К` визитов + `40К` платежей с копейками `.01/.33/.99`) — проверка времени, `0` копеек расхождения, `0` построчных вызовов LLM и пика памяти под `--max-old-space-size=1536`. |
| **F-13** | `human_quiz_deduction_and_zero_loss.zip` | Неизвестная клиника с `CL_FIO`, `DOC_FIO`, `SALDO` (`-4500` / `+12000`), формулой `Pt`, 2 связанными файлами и загадочной колонкой `EXTRA_7`: проверяет Путь 2 (`confidence < 0.92`), дедуктивное снятие зависимых вопросов за 2–3 ответа, сохранение `EXTRA_7` при нажатии «Не знаю» в `administrative_profile.legacyMetadata` (`0` потерянных байт), и чистый откат + повторный перенос при исправлении знака `SALDO`. |

---

### 5.3. Блок «Защита от дурака» (18 железных правил для будущих агентов-исполнителей)

Любое нарушение любого пункта ниже приравнивается к **браку приёмки (Zero-Trust Reject)**:

1. **НЕ переписывай Систему 1 с нуля и НЕ развивай Систему 2!** Основа — [`apps/api/src/migration/**`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/engine.ts). Любой новый код в `smartImports*.ts`, `SettingsImportsTab.tsx` или `expressImportRoutes.ts` = немедленный откат PR!
2. **Внутри `tx.transaction(async (sp) => ...)` пиши ТОЛЬКО в `sp`, НИКОГДА во внешний `tx` или глобальный `db`!** (Урок бага `D-02` + self-deadlock пула PG18).
3. **НИ ОДНОЙ длинной PG-транзакции на распаковку, LLM-запрос, Cloud API Pull или чтение чужой БД!** Под `pg.Pool max: 5–10` это мгновенно повесит всю клинику. Роуты миграции — строго `defineStreamRoute` с короткими `withTenantReadCtx` / `withTenantWriteCtx` (Мандат `8bo`).
4. **НИ ОДНОГО сырого `db` в фоновом воркере!** Все 8 таблиц `migration_*` стоят под `FORCE RLS` — запрос без `withTenantCtx` молча вернёт `0` строк. Межарендное чтение очереди — строго 2-шаговое по канону [`runStore.ts:353-421`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/runStore.ts#L353-L421).
5. **Всегда заполняй ВСЕ денежные колонки синхронно через `money.ts` (`BIGINT` копейки, `0` float `/ 100`)!** До завершения `B3` (`ROT-015` Эшелон 2) заполняй синхронно `totalPriceKopecks` и legacy `*Rub`, а после удаления `*_rub` в `B3` пиши исключительно в `*_kopecks` (`BIGINT` / `mode: "number"`). Сериализуй `bigint` перед `reply.send()` и `jsonb`!
6. **Не теряй историю приёмов из-за 4D GIST exclusion `23P01`!** В `appointments` для исторических завершённых записей при конфликте пересечения времени ставь `isOverbooking: true` с предупреждением в отчёт, а не выбрасывай годы истории в карантин.
7. **Не сравнивай стейджинг сам с собой в Акте сверки!** `sourceMoneyTotalKopecks` считается строго из **исходных сырых значений источника** до загрузки и пишется в `migration_runs.source_money_total_kopecks` (урок комментария [`runStore.ts:759-775`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/migration/runStore.ts#L759-L775) и бага `D-04`).
8. **152-ФЗ — нулевая терпимость к утечке ПДн в LLM!** В промпт LLM уходят только `AnonymizedBundleProfile` (Уровень 1), дедуплицированные словари без ПДн (Уровень 2) и структурные плейсхолдеры вопросов (Уровень 3); живые примеры строк подставляются **строго локально** после ответа LLM! Обязателен автотест `F-10`.
9. **Ноль `readFileSync`, ноль `JSON.parse` на файлах `> 1 МБ`, ноль `await file.text()` на фронте!** В браузере читай только `file.slice(0, 65536).text()`, на сервере — только стримы (`yauzl`, `saxes`, `stream-json`, `readline`, keyset SQLite `WHERE rowid > ?`, батчи `<= 250` строк).
10. **НИКОГДА не ставь `xlsx` (SheetJS `0.18.5`) из npm и НЕ используй `mammoth < 1.11.0`!** Проверяй уязвимости перед добавлением любой зависимости.
11. **Никогда не выполняй `INSERT`/`UPDATE`/`DELETE`/`DDL` в базе-источнике и никогда не исполняй чужой `.sql` файл в БД DENTE!** Все коннекторы к старым CRM — строго `READ ONLY`, а `.sql` дампы читаются безопасным потоковым лексером как данные.
12. **Никогда не пиши баланс/аванс/долг пациента текстом в `patients.notes`!** Балансы переносятся исключительно структурированными проводками/счетами переноса остатков с жёсткой проверкой сходимости `0` копеек в Акте сверки.
13. **Никогда не затирай живые правки DENTE при Delta Cutover!** Если `target.updated_at > link.last_synced_at` — строка обязана уйти в `delta_conflict` для осознанного выбора оператора.
14. **Дисциплина TypeScript, UI и честных тестов (Мандаты `8be`, `8bk`, `8bl`, `8bq`):** ноль `as any`/`as unknown as`/`as Record`/`!`, ноль тихих `catch`, строго `exactOptionalPropertyTypes: true` (`prop?: T | undefined`), ровно 1 Primary CTA `#0d9488`, ноль дев-жаргона и кодов `043/804н/54-ФЗ` в видимом UI, ноль `source-grep`/`phantom`/`typeof`-пустышек в тестах.
15. **Никаких зашитых «единственно верных» таблиц для закрытых МИС (IDENT / Инфодент / МЕДИАЛОГ)!** Все SQL-коннекторы обязаны сначала прочитать системный каталог СУБД (`INFORMATION_SCHEMA` / `RDB$RELATIONS` / `sqlite_master`) и сматчить живую схему через профили + `ForeignKeyGraphInference` — тогда перенос не сломается ни на старой версии 2018 года, ни на обновлении 2026 года.
16. **НИКОГДА не сжигай токены встроенной LLM построчно на 500 000 строках!** Подключайся к нашему [`OmniLlmGateway`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/omniGateway.ts) + [`clinicalModelRouter`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/clinicalModelRouter.ts) (BYOK + SOTA-каскад) строго на 3 уровнях: схема (`1` вызов) → уникальные словари `<= 300` терминов (`<= 6` вызовов) → формулировка `<= 7` вопросов квиза (`1` вызов). Саму миграцию строк всегда гонит локальный потоковый движок за `0` токенов!
17. **НИКОГДА не вываливай неподготовленному админу таблицу из 60 технических колонок при `confidence < 92%`!** Показывай максимум `3–7` пошаговых карточек по **1 человеческому вопросу на экран** с живыми примерами, кнопкой *«Показать 5 карточек целиком»* и обязательной дедукцией после каждого ответа; полную таблицу держи в опциональном Пути 3 (*«Показать все поля»*).
18. **НИ ОДИН байт данных не должен пропасть молча при «Не знаю»!** Нераспознанные колонки и колонки с ответом «Не знаю» обязаны аккуратно сохраняться в `administrative_profile.legacyMetadata` (и `migration_staging_records.raw_json`), а при любой ошибке админа (перепутал долг с авансом) обязан безотказно работать **быстрый откат переноса** с правкой 1 ответа без повторной заливки файлов!
19. **Полный доменный и экранный охват миграции (`M1–M6`):** помимо пациентов, визитов и смет переносить `lab_orders` (наряды ЗТЛ), `inventory_items` (остатки склада), правила ЗП и потоковый импорт фото/DICOM в рамках бюджета `4 ГБ ОЗУ / 5400 RPM HDD`; все экраны и состояния Omni-Migrator 2.0 (Автопилот, Человеческий Квиз, Таблица Эксперта на `DenteVirtualTable`, Карантин, Акт сверки и Откат) строятся на примитивах `components/ui/`, регистрируются в `screen-targets.mjs` и проходят `check:ui-xray` и `check:ui-purity` в 4 состояниях.

---

### 5.4. Два сквозных усиления из GTM и Инфраструктуры (`Trojan Audit` + Ночная заливка 200 ГБ медиа) `[ARCHITECT-ADDITIONS]`
1. **`Trojan Revenue Audit` в режиме `Dry-Run` (`GTM_WEBSITE...` §4.3):** при прогоне базы новой клиники (IDENT / DentalPRO / Excel) без записи в боевую БД `Omni-Migrator 2.0` дополнительно формирует 1-страничный **PDF «Аудит замороженной выручки»** (сколько незакрытых планов лечения > 60 дней, потерянных пациентов без повторного визита > 6 мес и замороженных депозитов лежит прямо сейчас в старой программе в `₽`). Главный инструмент закрытия сделок без холодных продаж!
2. **Фоновая ночная миграция тяжёлых медиа-архивов (`10–200 ГБ` снимков/ОПТГ/фото) с троттлингом HDD (`M4/M6`):**
   - Пациенты, визиты и прайс переключаются за `15–40 минут`, чтобы клиника работала уже с утра;
   - Многогигабайтный архив фото и DICOM старой МИС догружается отдельным фоновым потоком `concurrency = 1` (в локальный `MediaVault` / NAS ИЛИ через presigned `Selectel/Yandex S3` для облака) преимущественно в нерабочие часы клиники (`clinicTimezone`), не тормозя `5400 RPM HDD` во время приёма!


---

## РАЗДЕЛ 6. ПОСТ-`V2.9-D` РЕВИЗИЯ, ПОФАЙЛОВАЯ 2FP-КАРТА `M5-CLEANUP` И СДВИГ DDL (`0332`)

> **Контекст среза (`04.12.2026`, `HEAD = a8290c3294`):** после коммитов `V2.9-B` (`6b1ce82745`), `M5` (`03a86da32f`), `S4-A` (`258dc43781`), `F10-B` (`50b748de8e`), `V2.9-D` (`f91f2bd2c4`), `V3-B1/B2` (`cecc8c26af`) и `V2.9-C` (`a8290c3294`) ядро Omni-Migrator 2.0 (`M1–M6`) полностью работоспособно в `HEAD`, включая все форматы `D-08` и боевые БД-драйверы `D-17`. Ниже зафиксирована **точная 2FP-карта закрытия оставшихся 2 хвостов (`M5-Cleanup` + `D-12`)** и актуальный реестр DDL-слотов.

### 6.1. Фактическая ревизия `M1–M6 + V2.9-D` в `HEAD`

| Компонент | Подтверждённое состояние в `HEAD` (`04.12.2026`) | Доказательство `[ФАЙЛ / ЗАВИСИМОСТЬ]` |
|---|---|---|
| **Бинарные форматы (`D-08`)** | ✅ **Закрыт 100%** (`V2.9-D` `f91f2bd2c4`) | `apps/api/src/migration/formats/accessReader.ts` (`346L`, `mdb-reader@3.2.2`), `archiveContainers.ts` (`685L`, `7zip-bin@5.2.0` + `node-unrar-js@2.0.2`), `officeExtractors.ts` (`427L`, `mammoth@1.13.0` + `unpdf@2.2.3` + HTML-таблицы), `streamStageModules/binaryFormatStage.ts` (`362L`), тесты `waveD08BinaryExtractors.test.ts` (`592L`). |
| **Боевые драйверы СУБД (`D-17`)** | ✅ **Закрыт 100%** (`V2.9-B` + `V2.9-D`) | `apps/api/package.json`: `tedious@^20.4.3`, `node-firebird@^2.21.0`, `mysql2@^3.26.1`, `sax@^1.1.4` (`@types/sax@^1.2.7`), `sharp@^0.35.3`; `electron/package.json`: `pg@^8.15.6`, `tedious@^20.4.3`, `node-firebird@^2.21.0`, `mysql2@^3.26.1`. |
| **Стресс-производительность (`M6`)** | ✅ **Закрыт 100%** (`a6fb6084cb`) | `100 000` строк (`20K` пациентов + `40K` визитов + `40K` платежей) за **`37.65s`** (`reconcile = 2.64s`), пик RSS **`406.7 МБ`** под `--max-old-space-size=1536`, `deltaKopecks = 0`, `perRowLlmCalls = 0`. |
| **Мастер 2.0 UI (`M5` Core)** | ✅ **Закрыт 100%** (`03a86da32f`) | `MigrationWizard.tsx` + 13 модулей в `apps/web/src/components/settings/migrationModules/*`, `AutopilotTrustScreen`, `HumanClarificationQuizCard`, `ExpertColumnMappingDrawer`, `QuarantineResolverDrawer`, `ReconciliationActView`, `8/8` PNG `VisualQA R2 ACCEPT`. |
| **Актуальная вершина DDL** | **`0319`** на диске | В `apps/api/drizzle/` уже лежат `0000_canonical_baseline.sql`, `0315` (`B8`), `0316` (`V2.9-B`), `0317` (`V3-B1`), `0318` (`V3-B2`), `0319` (`V3-B3`). **Все новые DDL мигратора `M7` закреплены в линейном слоте `0332` (совместно с `G1–G4`)** (под арбитражем `00_MASTER_EXECUTION_ORDER.md`). |
| **Остаток `D-12` (`*Rub` в `shared`)** | 🟡 **5 полей к удалению** | `packages/shared/src/migration.ts:203` (`"service.priceRub"`), `:270` (`"payment.amountRub"`), `:455-457` (`sourceMoneyTotalRub`, `loadedMoneyTotalRub`, `quarantinedMoneyTotalRub`). |
| **Остаток `V2.9-C` в `bundleEngine.ts`** | 🟡 **1 legacy import** | `apps/api/src/migration/bundleEngine.ts:17` всё ещё импортирует `withTenantCtx` рядом с `withTenantReadCtx` (`934L` — нарезать на `bundleEngine.ts` + `bundleExecutionRunner.ts` + перевести запись на `withTenantWriteCtx`). |

---

### 6.2. Точная пофайловая 2FP-карта `M5-Cleanup` (с защитой живого `clinicPublicLookupRoutes.ts`!)

Графовый аудит `codebase-memory` (`search_graph` + `trace_path`) и сквозной `batch_search` по всему монорепозиторию вскрыли **3 критические скрытые привязки**, из-за которых слепое `git rm apps/api/src/services/imports/**` сломало бы онбординг, настройки реквизитов и ИИ-инструменты:

```mermaid
flowchart LR
    subgraph LIVE["✅ ЖИВЫЕ ПОТРЕБИТЕЛИ (НЕ ЛОМАТЬ!)"]
        WIZ["ClinicLaunchWizard<br/>onboardingV2Api.ts:237"]
        STAFF["StaffSettings<br/>useStaffSettingsLogic.ts:366"]
        AI["AI DB Tool<br/>ai/dentalTools/databaseModules/csvParser.ts:16"]
    end

    subgraph ROUTE["✅ ЖИВОЙ РОУТ (СОХРАНИТЬ!)"]
        CPLR["routes/clinicPublicLookupRoutes.ts (49L)<br/>POST /api/imports/smart/clinic-public-lookup"]
    end

    subgraph LEGACY["🔴 LEGACY НА СНОС (M5-Cleanup)"]
        L1["services/imports/smartImportsClinicLookup.ts (510L)"]
        L2["services/imports/smartImportsReports.ts (636L)"]
        L3["services/imports/csvParser.ts"]
        L4["routes/smartImports.ts (462L) + 15 smartImports*.ts"]
        L5["routes/migrationRoutes/expressImportRoutes.ts (443L)"]
        L6["web/components/settings/SettingsImportsTab.tsx (460L)<br/>+ web/components/settings/imports/** (38 файлов)"]
        L7["web/hooks/domains/useMigrationQueries.ts (597L)"]
    end

    WIZ & STAFF -->|"POST"| CPLR
    CPLR -->|"Шаг 1: Extract & Port!"| L1 & L2
    AI -->|"Шаг 1: переключить на migration/parsers/delimited.ts"| L3
```

#### Строгий 4-шаговый порядок выполнения `M5-Cleanup` (любое нарушение порядка ломает `tsc` / прод-онбординг!):

| Шаг | Действие | Точные файлы | Инженерное правило безопасности |
|---:|---|---|---|
| **1** | **Extract & Port (ДО любого `git rm`!)** | 1) Вынести `buildClinicPublicLookup` + `parseSmartImportPayload` из `apps/api/src/services/imports/smartImportsClinicLookup.ts` и `smartImportsReports.ts` в новый чистый сервис **`apps/api/src/services/clinic/clinicPublicLookupService.ts`** (`<= 380L`, `defineStreamRoute`-safe, 0 ссылок на `smartImports*`).<br>2) Переключить импорты в **`apps/api/src/routes/clinicPublicLookupRoutes.ts:11-12`** на `clinicPublicLookupService.js` (URL `POST /api/imports/smart/clinic-public-lookup` и опциональный чистый алиас `POST /api/clinic/public-lookup` — сохранить обратную совместимость с `onboardingV2Api.ts:237` и `useStaffSettingsLogic.ts:366`!).<br>3) Перевести **`apps/api/src/ai/dentalTools/databaseModules/csvParser.ts:7-16`** напрямую на канонический `apps/api/src/migration/parsers/delimited.ts` (или локальный helper в `databaseModules/`). | Проверить, что `D4W_PROFILE` (`migration/vendorProfiles/profiles/d4w.ts:5`) упоминает `d4wExtractors.ts` только в комментарии — реального `import` нет. |
| **2** | **Отвязка мёртвых регистраций и фронтового хука** | 1) `apps/api/src/serverModules/routeRegistrar.ts`: удалить импорт и вызов `registerSmartImportRoutes(app)`, **оставить `registerClinicPublicLookupRoutes(app)`**!<br>2) `apps/api/src/routes/migration.ts:17,30`: удалить импорт и вызов `registerExpressImportRoutes(app)`.<br>3) `apps/web/src/hooks/appLogic/index.ts`, `types.ts` и `tests/utils/appLogicAstInspector.ts`: удалить подключение **`useMigrationQueries`** (`597L` — вызывает 13 мёртвых `/api/imports/smart/*` эндпоинтов, `trace_path` подтвердил единственного вызывающего `useAppLogic`). | Предварительно проверить `batch_search` по всем методам, возвращаемым `useMigrationQueries`, чтобы убедиться, что `SettingsView` и `MigrationWizard` их не используют (`MigrationWizard` ходит строго в `migrationWizardApi.ts` → `/api/migration/bundles*`). |
| **3** | **Физический `git rm` legacy-слоя (Backend + Frontend)** | **Backend (`34` файла, `~14 500` строк):**<br>- `apps/api/src/routes/smartImports.ts` (`462L`)<br>- `apps/api/src/routes/migrationRoutes/expressImportRoutes.ts` (`443L`)<br>- Весь каталог `apps/api/src/services/imports/**` (`32` файла: `SmartImportEngine.ts`, `smartImports*.ts` [17 файлов], `d4w*.ts`, `ident*.ts`, `infodent*.ts`, `csvParser.ts`, `Dental4WindowsXmlParser.ts`, `IdentJsonParser.ts`, `InfodentCsvParser.ts`, `index.ts`, `parsers.test.ts`).<br>**Frontend (`40` файлов):**<br>- `apps/web/src/components/settings/SettingsImportsTab.tsx` (`460L`, `in=0` по графу!)<br>- Весь каталог `apps/web/src/components/settings/imports/**` (`38` файлов, включая `migrationAutopilot/*`, `migrationProbe/*`, `logic/*`, старые тесты `settingsImportsDecomposition.test.tsx`, `migrationAutopilot.test.tsx`)<br>- `apps/web/src/hooks/domains/useMigrationQueries.ts` (`597L`).<br>**Устаревшие поля `D-12`:** удалить 5 `*Rub` полей в `packages/shared/src/migration.ts:203,270,455-457` (и их потребителей в API/Web, заменив строго на `*Kopecks BIGINT`). | Переписать/очистить ссылки в `wave10RoutesAndStrictSchemas.test.ts`, `waveB2B3BRouteFactoriesFinals.test.ts`, `settingsAndSchemasFixerSurgeon.test.ts`, `moduleErrorBoundary.test.ts`, `visitSoapTemplatesAutonomy.test.tsx`, `scripts/lib/route-topology.mjs`, `scripts/lib/web-surface-source.mjs`. |
| **4** | **Финализация OpenAPI, Ratchet и Нарезка монолитов** | 1) `npm run openapi:generate` + `npm run openapi:generate -- --check` (удалит мёртвые `/api/imports/smart/*` пути из `openapi.generated.json`, сохранив `/api/imports/smart/clinic-public-lookup`).<br>2) Декомпозиция оставшихся монолитов мигратора `> 800L`: `bundleEngine.ts` (`934L`, заменить `withTenantCtx` → `withTenantWriteCtx`), `reconcile.ts` (`> 900L`), `parsers/structured.ts` (`> 1000L`). | Полный прогон `typecheck`, `check:doors`, `check:route-factories`, `check:ratchet -- --no-tighten`, `audit:dice --strict` + живой тест `clinicPublicLookupRoutes` (`POST /api/imports/smart/clinic-public-lookup` с ИНН и названием клиники). |

---

### 6.3. Закрепление новых DDL мигратора в линейном слоте `0332`

Поскольку в `apps/api/drizzle/` уже заняты слоты до **`0319_v3_b3_unit_margin_supply_and_edo.sql`** включительно, все дальнейшие расширения БД для **Волны `M7` (Раздел 7 ниже)** выносятся в отдельную координируемую миграцию **`0332_g1_g4_m7_dual_source_fiscal_advances_and_trojan_audit.sql`** (совместно с `G1–G4` под арбитражем `00_MASTER_EXECUTION_ORDER.md`, строго под `ENABLE + FORCE ROW LEVEL SECURITY`):
1. Расширение `payments` и `advance_deposit_taggings`: колонки фискализации перенесённых авансов (`legacy_advance_already_fiscalized BOOLEAN NOT NULL DEFAULT false`, `legacy_fiscal_doc_number TEXT`, `legacy_fiscal_receipt_date TIMESTAMPTZ`, `legacy_advance_remaining_kopecks BIGINT`) — защита от двойного чека ККТ 54-ФЗ (см. §7.2.1!).
2. Таблица `migration_source_merges` (`FORCE RLS`) — журнал кросс-системной склейки нескольких источников (`primary_bundle_id`, `secondary_bundle_id`, `merge_strategy`, `matched_patients_count`, `quarantined_ambiguous_count`, `conflict_policy`).
3. Таблица `migration_media_backfill_jobs` (`FORCE RLS`) — очередь ночной/фоновой догрузки `10–200 ГБ` медиа/DICOM с окнами троттлинга по `clinics.timezone`, курсором файлов, SHA-256 и `concurrency = 1`.
4. Таблица `migration_revenue_audit_reports` (`FORCE RLS`) — персистентный снапшот `Trojan Revenue Audit` (вычисленный за 60 сек в режиме `dry_run` без записи в боевые таблицы клиники), включая разбивку замороженной выручки в `*Kopecks BIGINT` и обезличенный экспорт PDF.


---

## РАЗДЕЛ 7. СЛОЖНЫЕ БОЕВЫЕ КЕЙСЫ ПЕРЕЕЗДА КЛИНИК И ГЕНЕРАТОР `TROJAN REVENUE AUDIT PDF` (ВОЛНА `M7`, `DDL 0332`)

> **Миссия Раздела 7:** Базовый движок `M1–M6` уже переносит чистую 1-источниковую базу за `37.65s`. Но в живых частных стоматологиях РФ (`1–15` кресел) реальный переезд упирается в 3 жёстких вызова, на которых ломаются все шаблонные импортёры: (1) **расщеплённые базы** (МИС + amoCRM/Битрикс24 + свежий Excel-прайс), (2) **живые деньги и наряды на выходных** (авансы, по которым УЖЕ пробит чек ККТ по `54-ФЗ` — нельзя пробить второй раз!, рассрочки, гарантии, незакрытые коронки в ЗТЛ, `200 ГБ` КЛКТ на `5400 RPM HDD`), и (3) **как вообще уговорить владельца переехать** без отдела продаж — через 60-секундный `Trojan Revenue Audit PDF` на его реальных цифрах.

---

### 7.1. Dual-Source / Tri-Source Merge (`IDENT / D4W / 1С` + `amoCRM / Битрикс24` + `Excel прайс`)

#### Почему это массовый реальный кейс в РФ
До `40%` частных стоматологий на `2–10` кресел работают в **разорванной связке из 2–3 систем**:
- **Источник A (Клинический + Финансовый SSOT):** `IDENT`, `Dental4Windows`, `Инфодент`, `1С:Медицина` или `StomX` — здесь паспортные ФИО, приёмы, зубная формула, счета, авансы и долги.
- **Источник B (Лиды и продажи — `amoCRM` / `Битрикс24`):** здесь первичные обращения, UTM-метки, записи звонков, переписки, причины отказов от КТ/имплантации, незавершённые сделки и задачи администратора. В сделках имена часто грязные (`"Анна имплант с Инсты"`, `"Сергей (боль 36)"`).
- **Источник C (Актуальный прайс-лист — `Прайс_2026_утверждён.xlsx`):** главный врач часто хочет переехать сразу с новым обновлённым прейскурантом (поднятые цены + коды `804н` + новая база `salary_price_kopecks`), сохранив при этом старые цены в исторических счетах/визитах.

#### Архитектура склейки без плодения дублей (`MultiSourceMergeEngine`)

```mermaid
flowchart TD
    SA["Источник A (Priority 1 — Clinical SSOT)<br/>IDENT / D4W / Инфодент / 1С"] --> NORM["Каноническая нормализация ключей<br/>E.164 Multi-Phone + FIO/Ё + ДР + СНИЛС"]
    SB["Источник B (Priority 2 — Lead/CRM SSOT)<br/>amoCRM / Битрикс24"] --> NORM
    SC["Источник C (Priority 1 для новых цен)<br/>Актуальный Excel Прайс"] --> PM["PriceList Matcher<br/>804н код -> Артикул -> Levenshtein >= 0.90"]

    NORM --> MATCH["5-Pass Graph Resolution + Family Guard<br/>(Защита от склейки «Мать + Ребёнок»!)"]
    MATCH -->|"Score >= 88"| MERGE["Автослияние с Field-Level Survivorship<br/>(ФИО/паспорт из A + UTM/сделки/отказы из B)"]
    MATCH -->|"Score 62..87"| QUEUE["patient_duplicate_merge_queues<br/>(Отдельная карточка + разбор после старта)"]
    MATCH -->|"Score < 62 (только в B)"| LEAD["Новый лид в LeadJourneyMatrixView (V3-F2)<br/>без засорения клинической базы пустышками"]
    PM -->|"Старые счета неизменны"| CAT["service_catalog_items<br/>(Актуальные цены + salaryPriceKopecks из C)"]
```

#### 1. Пятиуровневый детерминированно-вероятностный алгоритм матчинга пациентов (`score 0..100`)

1. **Нормализация мульти-телефонов E.164:**
   - Одна ячейка Excel/amoCRM часто содержит `"8 (916) 123-45-67, +7 926 765-43-21 (муж)"`. Экстрактор вытаскивает **массив всех валидных мобильных номеров** (`+79XXXXXXXXX`, отбрасывая короткие/фиктивные `+79999999999`, `+70000000000`, `8800...` и номер самой клиники из `clinics.phone`!).
   - Все номера индексируются в `phoneIndex: Map<e164, PatientCandidate[]>` (ограничен `BoundedTtlMap` на `LOW_SPEC`).
2. **Нормализация ФИО и дат рождения:**
   - Приведение `ё → е`, удаление служебных приписок amoCRM в скобках и после тире (`"Иванова Анна (КТ, отказ)"` → `surname: "иванова", firstName: "анна"`), отделение девичьей фамилии (`"Смирнова (Петрова)"` индексируется по обеим фамилиям!), нормализация инициалов (`"Иванов И.И."`).
3. **🛑 АНТИ-ЛОВУШКА «МАТЬ + РЕБЁНОК НА ОДНОМ ТЕЛЕФОНЕ» (`FamilyCollisionGuard`):**
   - В стоматологии `15–25%` детских карточек и `5–8%` семейных пар записаны **на один номер мобильного телефона родителя**! Наивный матчинг *«телефон совпал = один пациент»* необратимо склеивает маму (`1987 г.р.`) и 8-летнего сына (`2018 г.р.`) в одну медкарту с молочными и коренными зубами вперемешку!
   - **Жёсткое правило `FamilyCollisionGuard`:**
     - Если совпал `phone E.164`, **ОБЯЗАТЕЛЬНО** проверяются имя и дата рождения:
       - Если у обеих записей есть `birthDate` и `|birthYearA - birthYearB| >= 15` (или `birthDateA !== birthDateB` при разных именах) → **СЛИЯНИЕ ЗАПРЕЩЕНО (`score = 0`)!** Вместо слияния создаются/сохраняются 2 разные карточки и автоматически предлагается ребро **`family_groups`** (родитель ↔ ребёнок).
       - Если у обеих записей есть `firstName` и `levenshteinSimilarity(firstNameA, firstNameB) < 0.65` (например `Елена` vs `Артём`, не является уменьшительным синонимом из словаря `RU_DIMINUTIVES`: `Александр/Саша`, `Екатерина/Катя`, `Анна/Аня`) → **СЛИЯНИЕ ЗАПРЕЩЕНО!** Перевод в семейную связь или в `patient_duplicate_merge_queues`.
       - Если в `amoCRM` записано только `"Аня (ребёнок 7 лет)"` без фамилии, а на этом телефоне в `IDENT` есть `Иванова Елена (1988)` и `Иванов Артём (2019)` — сделка привязывается строго к `family_group` / ребёнку по совпадению возраста/имени, а при неоднозначности — в карантин с пометкой `family_phone_ambiguous`.
       - **Детектор «мусорных / общих телефонов ДМС и админов» (`SharedPhoneQuarantine`):** если один `phone E.164` в Источнике A/B привязан к **`>= 6` разных пациентов с `distinctSurnames >= 5`** (типичная ошибка старых баз, когда регистратор вписывает свой телефон или телефон куратора ДМС), этот номер исключается из индекса автослияния (`shared_agency_or_staff_phone`) — 0 ложного объединения посторонних людей!
       - **Смена фамилии после брака:** если точно совпали `birthDate` + `firstName` + `phone E.164` при разной фамилии (`Петрова Елена 1992` ↔ `Смирнова Елена 1992`), разрешается мягкое объединение с сохранением прежней фамилии в `previous_last_name` + записью в аудит (при разных именах/поле — строгий запрет!).
4. **Матрица скоринга и пороги:**

| Сигнал совпадения | Баллы | Условие защиты |
|---|---:|---|
| Точный `SNILS` (валидная контрольная сумма) | **`+100`** | Безусловное совпадение (если не конфликт `birthDate` → карантин). |
| Точный `phone E.164` + точное `ФИО` (или `Фамилия + Имя`) | **`+95`** | Пройдена проверка `FamilyCollisionGuard`. |
| Точный `phone E.164` + совпадение `Имя` (вкл. словарь уменьшительных `Катя=Екатерина`) при пустой фамилии в Источнике B (`amoCRM`) | **`+90`** | Если на этом телефоне ровно 1 кандидат с таким именем в Источнике A! |
| Точное `ФИО` + точная `birthDate` (даже если пациент сменил телефон!) | **`+92`** | Новый телефон из Источника B добавляется в `secondaryPhones`, основной из Источника A сохраняется. |
| Точный `phone E.164`, но в Источнике B только `"Лид без имени"` / `"Клиент 916..."` | **`+75`** | Если на телефоне ровно 1 пациент в Источнике A → привязка сделки к нему (`+88`); если `>= 2` (семья) → `62..87` карантин. |
| Похожее `ФИО` (`Levenshtein >= 0.85`) без совпадения телефона и ДР | **`+68`** | Строго `patient_duplicate_merge_queues` (никогда не сливать однофамильцев автоматически!). |

5. **Политика выживания полей (`Field-Level Survivorship Policy`):**
   - **Клинические и паспортные поля** (`lastName`, `firstName`, `middleName`, `birthDate`, `passport`, `snils`, `cardNumber`, `tooth_states`, `visits`, `payments`): побеждает **Источник A (`priority = 1`, МИС)**. Источник B (`amoCRM`) может заполнять **только пустые (`NULL`)** поля (например, `email` или второй телефон).
   - **Маркетинговые и воронковые поля** (`utmSource`, `utmMedium`, `utmCampaign`, `adChannel`, `firstLeadCreatedAt`, `lostReasons[]`, `openSalesTasks[]`, `crmDeals[]` → `LeadJourneyMatrixView`): побеждает **Источник B (`amoCRM/Битрикс24`)**. Если сделка в `amoCRM` была в этапе *«Отказ / Дорого / Думает после КТ»*, а в `IDENT` по этому пациенту уже есть оплаченный имплант позже даты сделки — система автоматически помечает сделку как `converted_in_mis` (не тревожить пациента ложным дожимом!).
   - **Актуальный прайс (Источник C — `Excel`):** матчится к `service_catalog_items` по каскаду `order804nCode` → `vendorSkuCode` → `normalizedTitle (Levenshtein >= 0.90)`. Совпавшие услуги обновляют `price_kopecks`, `base_price_kopecks`, `salary_price_kopecks`, `is_active = true`; старые услуги из Источника A, которых нет в Источнике C, остаются с `is_active = false` (архив), чтобы исторические счета и визиты не потеряли ссылки (`FK`) и оригинальные суммы!

---

### 7.2. Weekend Zero-Downtime Cutover живых финансов, клиники, ЗТЛ (`0318`) и `200 ГБ` медиа

#### 7.2.1. Перенос активных авансов/депозитов БЕЗ повторного чека ККТ (`54-ФЗ` ФФД 1.2 тег `1215`)

> **🛑 КРИТИЧЕСКИЙ ФИСКАЛЬНЫЙ ИНВАРИАНТ (54-ФЗ):**
> Если пациент внёс предоплату `150 000 ₽` за ортодонтию или имплантацию в старой программе (`IDENT` / `DentalPRO` / `1С`) **до дня переезда**, касса клиники **УЖЕ пробила фискальный чек прихода** (признак способа расчёта `1/2/3` — предоплата/аванс) и отправила его в ОФД/ФНС.
> Если при миграции записать эту сумму как обычный платёж DENTE:
> - либо ККТ пробьёт **второй чек прихода** (двойное налогообложение + штраф ФНС по ст. 14.5 КоАП РФ),
> - либо при фактическом закрытии лечения через месяц касса DENTE не сформирует **чек полного расчёта с зачётом аванса (тег `1215`)**, нарушив ФФД 1.2!

**Точный сквозной механизм DENTE (`DDL 0332` поверх `V3-B3B 0320` + Касса + ККТ АТОЛ/Штрих-М `H1`):**

1. **При загрузке открывающего аванса (`entityLoaderPayments.ts` / `opening_balance`):**
   - Для каждой записи `advanceBalanceKopecks > 0n` создаётся проводка в `payments` + `advance_deposit_taggings` со строгим набором атрибутов:
     - `payment_kind = 'opening_advance_migration'`
     - `amount_kopecks = advanceBalanceKopecks` (`BIGINT`)
     - `legacy_advance_already_fiscalized = true` (по умолчанию `true` для всех мигрированных авансов; оператор может явно переключить конкретную строку в `false`, только если это нефискализированный «перевод на карту» под дофискализацию!)
     - `legacy_advance_remaining_kopecks = advanceBalanceKopecks` (`BIGINT`, уменьшается атомарно под `SELECT ... FOR UPDATE ORDER BY id ASC` при каждом зачёте!)
     - `legacy_fiscal_doc_number` / `legacy_fiscal_receipt_date` (если удалось вытащить ФД/дату чека из `IDENT`/`1С`/`DentalPRO`, иначе `NULL`)
     - `fiscal_status = 'externally_fiscalized_legacy'`
     - `client_mutation_id = 'mig-open-adv:<bundleId>:<patientExtId>'`
   - **Жёсткие запреты при вставке:**
     - **0 записей в `fiscal_receipt_queue`** (ККТ молчит, дубль чека физически невозможен!);
     - **0 записей в `cash_operations`** (физический наличный ящик кассовой смены не раздувается деньгами, которые инкассировали 3 месяца назад!).
2. **В момент оказания и закрытия услуги в DENTE (через 1 день или через 10 месяцев после переезда):**
   - Пациент закрывает этап лечения на `80 000 ₽` (из них `60 000 ₽` списывается с перенесённого аванса, `20 000 ₽` доплачивает картой).
   - Финансовый движок DENTE в одной `READ WRITE` транзакции:
     1. Уменьшает `legacy_advance_remaining_kopecks` (`150 000,00 → 90 000,00 ₽`) с записью в `advance_deposit_taggings`;
     2. Ставит в `fiscal_receipt_queue` **один канонический чек ФФД 1.2 «Полный расчёт»** (`paymentMethodType = 4`):
        - `electronicPaymentKopecks` (тег `1081`): `2 000 000n` (`20 000 ₽` — фактическая доплата картой);
        - **`advancePaymentKopecks` (тег `1215` — «Сумма по чеку предоплатой (зачётом аванса)»):** `6 000 000n` (`60 000 ₽`);
        - `cashPaymentKopecks` (тег `1031`): `0n`.
   - **Результат в ФНС и Z-отчёте:** Z-отчёт смены показывает честные `20 000 ₽` эквайринга, а ФНС получает юридически безупречное закрытие ранее пробитого аванса тегом `1215` на `60 000 ₽` без повторного налогообложения!
3. **Если пациент передумал лечиться и просит вернуть перенесённый аванс (полностью или частично):**
   - Касса DENTE видит `legacy_advance_already_fiscalized = true`, проверяет `refundAmountKopecks <= legacy_advance_remaining_kopecks` и формирует честный чек **«Возврат прихода»** (`checkType = 'sellReturn'`) с выбором фактического канала возврата (`cash` из ящика `"main"` с проверкой достаточности наличного остатка — при нехватке предлагает разделение `cash + bank_transfer` или внесение размена, без ухода кассы в минус — ИЛИ `card`/`bank_transfer` мимо ящика `"main"`, мандат `8bm`), после чего атомарно уменьшает `legacy_advance_remaining_kopecks` ровно на `refundAmountKopecks` (при частичном возврате остаток сохраняется для следующих визитов!).

#### 7.2.2. Живые рассрочки, семейные балансы, гарантийные сроки и открытые наряды ЗТЛ (`DDL 0318`)

| Живая сущность клиники | Целевые таблицы DENTE PG18 | Точная логика переноса (без поломок после старта) |
|---|---|---|
| **Открытые рассрочки** | `installment_contracts`, `installment_schedule_items` | Переносятся только активные/недооплаченные договоры (`remainingKopecks > 0n`). Уже погашенные в старой МИС платежи графика пишутся со статусом `paid_legacy` (не генерят новых чеков и не шлют напоминания!), будущие — со статусом `scheduled` и реальной датой `due_at`. Сверка: `SUM(paid_legacy) + SUM(scheduled) === contract.totalKopecks` (до копейки!). |
| **Семейные балансы** | `family_groups` (`balance_kopecks`), `patients.family_group_id` | **Защита от двойного учёта аванса!** В `IDENT`/`DentalPRO` семейный депозит нередко отображается на экране у каждого члена семьи. Профайлер и `Reconcile` проверяют: если `family_group_balance === sum(member_advances)` — аванс переносится строго **1 раз** на уровень `family_groups` (с флагом `legacy_advance_already_fiscalized = true`), а личные дубли у детей обнуляются с записью в Акт сверки! |
| **Гарантийные сроки** | `patient_warranties` (поверх `L1 MedLegal Shield`) | Перенос всех действующих гарантий (`expires_at > now()`, срок `12–60` мес, `tooth_number` FDI, `service_name`, `doctor_id`, условие обязательного профосмотра раз в 6 мес). Врач на приёме видит активную гарантию, а `RecallEngine` (`R1`) автоматически напоминает о сохранении гарантии за 14 дней до 6-месячного срока! |
| **Незакрытые наряды ЗТЛ (`DDL 0318`)** | `lab_orders`, `lab_order_revisions`, `dental_lab_partners` (`V3-B2`) | Переносятся **все незакрытые** (`status IN ('draft', 'sent_to_lab', 'in_production', 'try_in', 'ready_for_delivery')`) наряды в лабораториях: `lab_name` → матчинг в `dental_lab_partners`, `patient_id`, `doctor_id`, `tooth_numbers[]` (FDI), `shade_vita`, `due_date`, `lab_cost_kopecks`, `is_prepaid_to_lab`. Архивные закрытые наряды > 6 мес переносятся опционально (флаг `includeClosedLabOrders`). В понедельник утром врач и техник видят все «едущие» коронки и каппы! |

#### 7.2.3. Регламент Weekend Zero-Downtime Cutover и ночной троттлинг `10–200 ГБ` медиа на `5400 RPM HDD`

```mermaid
gantt
    title Weekend Zero-Downtime Cutover (Клиника 1-10 кресел, 150 ГБ КЛКТ/фото)
    dateFormat  HH:mm
    axisFormat  %H:%M
    section Пятница вечер
    Полный перенос БД (пац/визиты/деньги/ЗТЛ)     :a1, 20:00, 45m
    Акт сверки 0 коп. + Авансы тег 1215            :a2, after a1, 15m
    Приоритет 1 медиа (записанные на 14 дней)      :a3, after a2, 40m
    section Сб-Вс (Ночные окна)
    Работа клиники в старой МИС + обучение DENTE   :b1, 09:00, 12h
    Ночная догрузка медиа (concurrency=1, <=15MB/s):b2, 21:00, 10h
    section Понедельник 08:30
    Delta Cutover (изменения за Сб-Вс, 0 дублей)   :c1, 08:30, 10m
    Разбор 3-way конфликтов + старт приёма в DENTE :c2, after c1, 15m
```

**Двухконтурный планировщик тяжёлых медиа (`migration_media_backfill_jobs`, линейный слот `0332` `G1–G4 + M7`):**
1. **Приоритет 1 (`hot_14d_schedule` — выполняется сразу в вечер переезда за 10–40 мин):**
   - Выборка `SELECT DISTINCT patient_id FROM appointments WHERE starts_at BETWEEN now() AND now() + interval '14 days'`.
   - Снимки ОПТГ, визиографа, КЛКТ и фотопротокола этих пациентов копируются/индексируются **в первую очередь** — в понедельник в `09:00` врач открывает карточку первого пациента, и все его снимки уже готовы!
2. **Приоритет 2 (`cold_archive_night_window` — `10–200 ГБ` архива за прошлые 5 лет):**
   - Работает строго в заданном окне клиники (по умолчанию `21:00–07:30` в `clinics.timezone`, плюс выходные нерабочие часы) через `migration_media_backfill_jobs` с персистентным курсором `last_processed_path` и `bytes_transferred`.
   - **Жёсткие предохранители для `5400 RPM HDD` и `4 ГБ ОЗУ`:**
     - `concurrency = 1` (ровно 1 файл читается/хэшируется/пишется в единицу времени — 0 хаотичного seek-thrashing головок HDD!);
     - **Token-Bucket I/O Throttler:** на `LOW_SPEC` / HDD скорость потокового чтения-записи ограничивается **`<= 15 МБ/с`** (в дневном ручном режиме форсирования — `<= 5 МБ/с`), между файлами пауза `25 мс` (`setImmediate`) для разгрузки Event Loop;
     - **Авто-пауза при живой нагрузке:** если в `clinics.timezone` наступил рабочий час (`07:30`) или серверный монитор фиксирует `eventLoopLagMs > 80ms`, джоба ставит статус `paused_business_hours` и бесшовно продолжает вечером с того же файла (0 повторной перекачки благодаря SHA-256 чекпоинту);
     - **Два назначения:** для локального Electron — потоковая запись в локальный `MediaVault` / NAS без HTTP-прослойки; для облака (`app.dentecrm.ru`) — прямая загрузка чанками по **`4 МБ`** через **`Presigned PUT` в `Selectel/Yandex S3`** (`0` буферизации в RAM API!).
3. **Анти-банкротство ИИ при миграции архивов (`OPT-IN` vs 0-ML прогрев, `MINE-07`):**
   - **Строгий запрет** автоматически прогонять `10–200 ГБ` архивных фото/рентгенов из IDENT/D4W через платный мультимодальный VLM при переезде (`Confidential Photo Triage` запускается **только** на новые входящие снимки или по явному ручному `Opt-In` клиники строго в пределах её квоты!).
   - Входящие КЛКТ-тома приоритета `hot_14d_schedule` в ночном окне (`concurrency = 1`, `<= 64 МБ` по `ResourceLeaseArbitrator`) могут тихо прогревать **локальный 0-ML детектор 4 геометрий + расчёт `T_opt`** (`0 ₽`), чтобы утром первого рабочего дня дуги уже лежали в кэше.

---

### 7.3. Генератор `Trojan Revenue Audit PDF` (60-секундный GTM-конвертер поверх Dry-Run)

> **Стратегическая роль (`GTM_WEBSITE...` §4.3):** Вместо «купите нашу CRM» основатель или партнёр-интегратор предлагает владельцу клиники: *«Дайте на 2 минуты выгрузку из IDENT / DentalPRO / Excel (или подключим Read-Only локально). Без записи в нашу БД мы за 60 секунд распечатаем вам 2-страничный PDF **„Аудит замороженной выручки вашей клиники“** — с точными рублями и реальными номерами карт. Отчёт остаётся у вас бесплатно, даже если не перейдёте».*

#### 1. Точная математика 5 финансовых блоков (100% `*Kopecks BIGINT`, 0 выдуманных чисел!)

Все 5 расчётов выполняются **локально поверх `migration_staging_records` в режиме `dry_run`** (`0` записей в боевые таблицы `patients`/`visits`/`payments`, `0` утечки ПДн в облачные LLM — 152-ФЗ соблюдён на 100%!):

| Блок аудита | Формула расчёта по сырому стейджингу старой МИС | Анти-враньё фильтры (T.A.R.S. — чтобы владелец поверил каждой цифре!) | Консервативный прогноз возврата за 60 дней |
|---|---|---|---|
| **1. Зависшие планы лечения (`stalled_plans_kopecks`)** | Сумма `total_price_kopecks - paid_kopecks` по планам лечения в статусах `draft`/`active`/`proposed`, созданным `30..365` дней назад, без визитов по плану за последние `45` дней и без будущих записей. | Исключить планы `> 365` дней (устарели), планы со статусом `completed`/`cancelled`, и планы, где суммарные оплаты пациента после даты плана `>= 85%` сметы (клиника забыла закрыть статус плана!). | `15–25%` от зависшей суммы (дожим через 3-Tier и `LeadJourneyMatrixView`). |
| **2. Потерянные первичные после консультации/КТ (`lost_primaries_kopecks`)** | Число пациентов за последние `12` мес, у которых ровно `1` визит (консультация / осмотр / КТ / ОПТГ) и `0` последующих лечебных визитов и `0` будущих записей × медианный чек 2-го–3-го визита этой же клиники. | Исключить разовые экстренные удаления/справки (если в описании «справка», «удаление молочного» без плана) и пациентов с возрастом визита `< 14` дней (ещё в процессе записи). | `12–20%` возврата через тёплый каскад (`Push/TG/MAX`). |
| **3. Просроченные 6-мес профосмотры и гигиена (`overdue_recalls_kopecks`)** | Активные пациенты (были `>= 2` раза за `24` мес, последний визит `180..540` дней назад, нет будущих записей) × медианный чек профгигиены / контрольного осмотра клиники (из её же прайса!). | Исключить пациентов без валидного мобильного телефона `E.164` (им невозможно написать!) и архивных/отказавшихся. | `25–35%` возврата на гигиену/контроль гарантии. |
| **4. Забытые авансы и просроченная дебиторка (`frozen_balances_kopecks`)** | (А) Сумма долгов пациентов старше `30` дней (`debt_kopecks > 0n`);<br>(Б) Сумма «спящих» авансов (`advance_kopecks > 0n` без визита `> 90` дней — идеальный бесплатный повод вернуть пациента на долечивание!). | Показывать **раздельно** долги и авансы (никогда не складывать их в одну «выручку»!). | `40–60%` возврата долгов + конверсия авансов в доп. чек `2.5×`. |
| **5. Потери от неявок и поздних отмен (`noshow_leakage_kopecks`)** | Количество записей со статусами `no_show` / `cancelled_late` за последние `90` дней × медианная выручка состоявшегося приёма клиники (пересчёт в месяц и в год). | Если в выгрузке нет статусов отмены — честно выводить `"Недостаточно данных в выгрузке (подключите таблицу расписания)"`, **НИКОГДА не подставлять фейковый процент!** | `-35..50%` потерь за счёт автоподтверждения + листа ожидания `R1`. |

#### 2. Структура 2-страничного `Trojan Revenue Audit PDF` (Swiss Print Kit A4 `F11-A`)
- **Страница 1 (Исполнительная сводка для владельца — 10 секунд на «Вау»):**
  - Шапка: название клиники, источник (`IDENT` / `DentalPRO` / `1С` / `Excel`), дата среза, размер проанализированной базы (`N` пациентов, `M` визитов, `K` планов).
  - Крупная карточка-итог (`.dente-money`): **«Заморожено в вашей базе: X ₽»** + **«Консервативный возврат за первые 60 дней в DENTE: Y ₽»** + автоматический расчёт окупаемости: *«Окупает годовую лицензию DENTE за Z дней»*.
  - 5 прозрачных строк разбивки с честным указанием методики (медианный чек взят из **вашей же базы**, а не с потолка!).
- **Страница 2 (Доказательная выборка — чтобы владелец проверил в своей МИС!):**
  - В локальном отчёте владельцу: **ТОП-10 самых крупных зависших планов и забытых авансов** в формате `Карта №4081 | Смирнова Е.В. | План от 14.08.2026 | Остаток 184 500 ₽ | Последний визит 78 дн. назад`. Владелец открывает карту `№4081` в своём `IDENT`, видит, что Смирнова реально ушла с планом на `184 500 ₽` и про неё забыли — доверие к DENTE взлетает до `100%`!
  - Переключатель **«Обезличенный режим (для презентации / кейса)»**: автоматически маскирует ФИО и телефоны (`Пациент #4081`, `+7 *** ***-45-67`) в строгом соответствии с `152-ФЗ`.
  - В футере (внутри приложения): единственная Primary CTA (`#0d9488`) **«Перенести базу и отправить этих N пациентов в Матрицу лидов DENTE»** — одним щелчком запускает полноценный перенос `M5` и раскладывает найденных «потеряшек» по готовым колонкам `LeadJourneyMatrixView` (`V3-F2`)!

---

### 7.4. Точные схемы БД (`DDL 0332`) и TypeScript-контракты Волны `M7`

#### SQL DDL (линейный слот `0332` `G1–G4 + M7` по `00_MASTER_EXECUTION_ORDER.md`, `FORCE RLS`)

```sql
-- 0332_g1_g4_m7_dual_source_fiscal_advances_and_trojan_audit.sql

-- 1. Фискальная защита перенесённых авансов (54-ФЗ ФФД 1.2 тег 1215, 0 дублей чеков ККТ!)
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS legacy_advance_already_fiscalized BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS legacy_fiscal_doc_number          TEXT,
  ADD COLUMN IF NOT EXISTS legacy_fiscal_receipt_date        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS legacy_advance_remaining_kopecks  BIGINT
    CHECK (legacy_advance_remaining_kopecks IS NULL OR legacy_advance_remaining_kopecks >= 0);

CREATE INDEX IF NOT EXISTS idx_payments_legacy_fiscal_advance_active
  ON payments (organization_id, patient_id)
  WHERE legacy_advance_already_fiscalized = true
    AND legacy_advance_remaining_kopecks > 0;

-- 2. Журнал кросс-системной склейки Dual/Tri-Source (IDENT + amoCRM + Excel)
CREATE TABLE IF NOT EXISTS migration_source_merges (
  id                          UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id             UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  primary_bundle_id           UUID NOT NULL REFERENCES migration_bundles(id) ON DELETE CASCADE,
  secondary_bundle_id         UUID NOT NULL REFERENCES migration_bundles(id) ON DELETE CASCADE,
  secondary_role              TEXT NOT NULL
    CHECK (secondary_role IN ('crm_leads_overlay', 'pricelist_override', 'imaging_supplement', 'branch_archive')),
  survivorship_policy_json    JSONB NOT NULL,
  auto_merged_count           INTEGER NOT NULL DEFAULT 0,
  family_guard_blocked_count  INTEGER NOT NULL DEFAULT 0, -- Сколько раз спасли от склейки «Мать + Ребёнок»!
  queued_ambiguous_count      INTEGER NOT NULL DEFAULT 0,
  new_leads_created_count     INTEGER NOT NULL DEFAULT 0,
  status                      TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'previewed', 'applied', 'rolled_back')),
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT migration_source_merges_pair_uq UNIQUE (organization_id, primary_bundle_id, secondary_bundle_id)
);

-- 3. Очередь ночной фоновой догрузки тяжёлых медиа/DICOM (10–200 ГБ на 5400 RPM HDD)
CREATE TABLE IF NOT EXISTS migration_media_backfill_jobs (
  id                          UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id             UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  bundle_id                   UUID NOT NULL REFERENCES migration_bundles(id) ON DELETE CASCADE,
  priority_tier               TEXT NOT NULL CHECK (priority_tier IN ('hot_14d_schedule', 'cold_archive_night_window')),
  destination_kind            TEXT NOT NULL CHECK (destination_kind IN ('local_media_vault', 's3_presigned_put')),
  source_root_path            TEXT NOT NULL,
  night_window_start_local    TEXT NOT NULL DEFAULT '21:00', -- HH:MM в clinics.timezone
  night_window_end_local      TEXT NOT NULL DEFAULT '07:30',
  max_throughput_kbps         INTEGER NOT NULL DEFAULT 15360 CHECK (max_throughput_kbps BETWEEN 512 AND 102400),
  total_files_discovered      INTEGER NOT NULL DEFAULT 0,
  processed_files_count       INTEGER NOT NULL DEFAULT 0,
  failed_files_count          INTEGER NOT NULL DEFAULT 0,
  total_bytes_discovered      BIGINT NOT NULL DEFAULT 0,
  transferred_bytes           BIGINT NOT NULL DEFAULT 0,
  last_processed_rel_path     TEXT,
  status                      TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'paused_business_hours', 'paused_manual', 'completed', 'failed')),
  last_error                  TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Снапшоты 60-секундного Trojan Revenue Audit (Dry-Run без записи в боевую БД)
CREATE TABLE IF NOT EXISTS migration_revenue_audit_reports (
  id                              UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id                 UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  bundle_id                       UUID NOT NULL REFERENCES migration_bundles(id) ON DELETE CASCADE,
  source_vendor_code              TEXT NOT NULL,
  analyzed_patients_count         INTEGER NOT NULL DEFAULT 0,
  analyzed_visits_count           INTEGER NOT NULL DEFAULT 0,
  median_visit_check_kopecks      BIGINT NOT NULL DEFAULT 0,
  stalled_plans_count             INTEGER NOT NULL DEFAULT 0,
  stalled_plans_kopecks           BIGINT NOT NULL DEFAULT 0,
  lost_primaries_count            INTEGER NOT NULL DEFAULT 0,
  lost_primaries_kopecks          BIGINT NOT NULL DEFAULT 0,
  overdue_recalls_count           INTEGER NOT NULL DEFAULT 0,
  overdue_recalls_kopecks         BIGINT NOT NULL DEFAULT 0,
  aged_debt_kopecks               BIGINT NOT NULL DEFAULT 0,
  sleeping_advances_kopecks       BIGINT NOT NULL DEFAULT 0,
  noshow_90d_count                INTEGER NOT NULL DEFAULT 0,
  noshow_annualized_kopecks       BIGINT NOT NULL DEFAULT 0,
  conservative_60d_recovery_kop   BIGINT NOT NULL DEFAULT 0,
  evidence_top_cases_json         JSONB NOT NULL DEFAULT '[]'::jsonb, -- Топ-10 проверяемых кейсов
  data_completeness_warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb, -- Честные пометки недостающих таблиц
  anonymized_export_only          BOOLEAN NOT NULL DEFAULT false,
  computed_duration_ms            INTEGER NOT NULL DEFAULT 0,
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Обязательный FORCE RLS на всех 3 новых таблицах (по канону 0311/0317/0318):
ALTER TABLE migration_source_merges ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_source_merges FORCE ROW LEVEL SECURITY;
ALTER TABLE migration_media_backfill_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_media_backfill_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE migration_revenue_audit_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_revenue_audit_reports FORCE ROW LEVEL SECURITY;
-- + стандартные CREATE POLICY tenant_isolation USING/WITH CHECK по app.current_tenant
```

#### Контракты маршрутов Волны `M7` (`routeFactories`, строго `0` удержанных PG TX на PDF/диск/I/O)
- `POST /api/migration/bundles/:id/merge-secondary` (`defineTenantMutation`, RBAC `settings.imports`) — запуск предпросмотра/применения Dual-Source склейки с отчётом `familyGuardBlockedCount`.
- `POST /api/migration/bundles/:id/revenue-audit` (`defineStreamRoute`, RBAC `settings.imports`) — вычисление `Trojan Revenue Audit` поверх `migration_staging_records` (<= 60 сек) с сохранением снапшота в `migration_revenue_audit_reports`.
- `GET /api/migration/bundles/:id/revenue-audit.pdf?anonymized=0|1` (`defineStreamRoute`, RBAC `settings.imports`) — генерация 2-страничного PDF (Swiss Print Kit A4 `F11-A`), 0 PHI в логах, строгий `Content-Disposition: attachment`.
- `POST /api/migration/bundles/:id/media-backfill` / `PATCH /api/migration/media-backfill/:jobId` (`defineTenantMutation`) — постановка/пауза/настройка ночного окна троттлинга `migration_media_backfill_jobs`.

#### Чеклист анти-граблей для будущих исполнителей `M7`
1. **Запрет двойного чека ККТ:** автотест обязан доказывать, что миграция аванса `150 000 ₽` создаёт **0 строк** в `fiscal_receipt_queue` и `cash_operations`, а последующее закрытие лечения в кассе формирует чек ФФД 1.2 строго с тегом `1215 = 6 000 000n` (`60 000 ₽`) и уменьшает `legacy_advance_remaining_kopecks` с `15 000 000n` до `9 000 000n` под `FOR UPDATE ORDER BY id ASC`.
2. **Запрет склейки «Мать + Ребёнок»:** обязательный регресс-тест на 2 пациентах с одинаковым `+79161234567`, но разными ДР (`1987-04-12` и `2018-09-03`) → `family_guard_blocked_count = 1`, `merged = 0`, 2 раздельные карточки + связь `family_groups`.
3. **Запрет выдуманных чисел в `Trojan Revenue Audit`:** если в выгрузке нет колонки статусов расписания, `noshow_annualized_kopecks` обязан быть `0n` с честным предупреждением в `data_completeness_warnings_json` (никаких «среднерыночных 15% с потолка»!).
4. **HDD-безопасность ночного медиа-бэкфилла:** строго `concurrency = 1`, чтение потоком (`createReadStream`, 0 `readFileSync`), пауза при наступлении рабочего времени в `clinics.timezone` и приоритетная очередь `hot_14d_schedule` до запуска холодного архива.
5. **Сохранение `clinicPublicLookupRoutes.ts` при `M5-Cleanup`:** сначала перенести `buildClinicPublicLookup` + `parseSmartImportPayload` → `services/clinic/clinicPublicLookupService.ts`, только потом `git rm services/imports/*`!
