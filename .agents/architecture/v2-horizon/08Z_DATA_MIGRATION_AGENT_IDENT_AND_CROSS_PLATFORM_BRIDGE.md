# Том 08Z — Агент переноса данных (`IDENT` и `18` других МИС): честный аудит кодовой базы, кросс-платформенный мост (`Windows / macOS / Linux`) и интеграция с AI-агентом

> **Срез `2027-01-02` (`HEAD = 3d9be9f536`, `DocsSync-Wave60` — `Batch619` `3d9be9f536` ✅: `Audit59-RO A59-03` ЗАКРЫТ):**
> - **✅ В `HEAD = 3d9be9f536` (`Batch619`, `14` ф., `98/98 PASS`, `11/11 mut`):** закрыт **`A59-03` [Major]** в `electron/src/migrationLocalBridge.cjs` (`UNC` / `userData` / `ingestUrl` проверки + `0` `.passthrough()` в `ipcSchemas.cjs`).
> - **🔴 Попутный хвост `Audit60` (`F-16`):** на витрине (`apps/website`) осталось расхождение срока переезда StomX **`15 мин vs 2 ч`** (`PLACEHOLDERS_CHECKLIST.md` в стоп-зоне `Batch622`).
>
> **Статус:** АКТУАЛЬНО (`2026-12-30`, **`Wave32`, `HEAD = 4b672721c6`** — **`eabea4e95e` (`B311`):** `money.ts` `assertIntegerKopecks → RangeError`, `pricelistApi.ts` exact BOM kopecks; **`8d73db0ca5` (`B312`):** дедуп `requireSafeKopecksNumber`, прямой `bigint` в `kopecksToNumericString`; **🟡 WT `B320`/`B321` (`не запушено`):** `cashbox`/`lab` `kopecksToNumericString` BigInt, `money.ts` `calculatePercentDiscountKopecksBigInt`/`formatDiscountPercent`/`assertWholeKopecks` и отклонение пустого `clinicName` в `clinicProfileOnboardingSchema`; **Hard Locks:** **`DDL 0365`** [`DENTETB2` restore], `backups/`, `gitleaks MISSING`; базовый срез `2026-12-29` **`HEAD = 53503f2cf8`** — **`53503f2cf8` + `55f80a2039`:** паритет `showKopecks` и прямой `calculatedTotalKopecks` в экспорте 1С `OneCExportHeader`/`OneCExportItemsTable`/`Billing1CExportModal`, **`263b1bab8b` + `c0522137a6`:** X.690 `derInt` + parity-тест инсталлятора; базовый аудит мигратора — `2026-12-27 16:55`, **`HEAD = addd782fdb`**, **`Wave M8` ✅ PUSHED `e32ea5b656`** + **`MIG-GAP-2` ✅** + **`MIG-GAP-6` синтетика `IDENT` ✅ `837b4754ac`** + **`MIG-GAP-5` AI-слой ✅ `5e86eafbb8` (`7` инструментов `settings_ops.migration_*` вне Frozen Core `24/25/38`)** + **`MIG-GAP-5` CLI ✅ `5dee8b63` / `17636c9f4f`** + **`51704ab856` (`e0b1505e`): OpenAPI `1598→1497` (`65` вхождений `/api/migration/`) + 7 реальных маршрутов в `domainCatalog.ts:2380-2470`** + **`addd782fdb`: `yauzl`/`yazl` объявлены в `electron/package.json`**).
> - **7 реальных маршрутов `migration_*` в `domainCatalog.ts:2380-2470`:** `migration_discover_sources` (`POST /api/migration/discover`), `migration_probe_readonly` (`GET /api/migration/bundles/{bundleId}`), `migration_prepare_bundle_plan` (`POST /api/migration/bundles/{bundleId}/probe`), `migration_apply_clarification` (`POST /api/migration/bundles/{bundleId}/clarify`), `migration_dry_run_reconcile` (`POST /api/migration/bundles/{bundleId}/execute`, `/api/migration/bundles/{bundleId}/reconciliation` — *уточнить метод `GET` на `/reconciliation`!*), `migration_commit_bundle` (`POST /api/migration/bundles/{bundleId}/execute`), `migration_delta_cutover` (`POST /api/migration/bundles/{bundleId}/execute`, `/api/migration/watermarks`).
> **Осталось:** сверить метод `GET .../reconciliation` в `domainCatalog.ts:2439`, E2E `.dente-mig` → `POST /api/migration/bundles`, ZIP64 `>2 ГБ`, `--sql` для не-SQLite и 3 реальных пилотных дампа (`DopSum`/`BonusBal`).
> **Связанные документы:** [`08I_COLD_SHOWER_ANTI_FAILURE_DEPLOYMENT_MIGRATION_AND_GTM_PLAYBOOK.md`](./08I_COLD_SHOWER_ANTI_FAILURE_DEPLOYMENT_MIGRATION_AND_GTM_PLAYBOOK.md) (`W54`), [`08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md`](./08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md) (`§6.1` + `§8`), [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md), [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md)

---

## 1. Честный ответ: есть ли у нас исходники `IDENT` и конкурентов?

**Нет исходников `IDENT`, `Инфодент`, `DentalPRO`, `Renovatio` или `МЕДИАЛОГ` в репозитории.** *(По `StomX` у владельца есть исходники и в нашем `stomxApiConnector.ts` / `stomx.ts` уже собрана глубокая карта внутренних эндпоинтов — её сохраняем и развиваем!)* Для `IDENT`/`Infodent` опираемся на легальные read-only SQL-доступы и выгрузки, плюс мастер `dente-migrate`.

**Правильная инженерная модель — `Schema Introspection + Read-Only Streaming + Zero-PII LLM Mapping + Копеечная сверка 0,00 ₽`.** Она работает на **любой** версии `IDENT` и на неизвестных самописных базах, потому что каждый шаг опирается на реальную схему конкретной клиники (`INFORMATION_SCHEMA` / `RDB$RELATIONS` / `sqlite_master` / `$metadata`), а не на угадывание.

### Что УЖЕ реально построено и установлено в репозитории (`[ФАЙЛ:СТРОКА]`)

| Слой | Реальный статус на диске (`2026-12-26`) | Ключевые файлы |
|---|---|---|
| **Профили вендоров (`19` систем)** | Есть словарные профили и хинты колонок (наблюдаемые таблицы/алиасы экспорта, **НЕ** гарантированный 1:1 клон всех сборок!) | `apps/api/src/migration/vendorProfiles/profiles/allProfiles.ts:20-40` (`IDENT`, `DentalPRO`, `Infodent`, `StomX`, `1C`, `Dental4Windows`, `Renovatio`, `Medlok`, `ArchiMed+`, `iStom`, `MEDIALOG`, `KlinikaOnline`, `SQNS`, `Universe-Denta`, `MacDent`, `YCLIENTS`, `Altegio`, `OpenDental`, `Dentrix`) |
| **Профиль `IDENT`** | Алиасы `Persons`, `Patients`, `Receptions`, `Orders`, `Bills`, `Payments`, `Services` (вкл. `SalaryPrice`, `FormulaRTF`) | `apps/api/src/migration/vendorProfiles/profiles/ident.ts:1-99` + парсер JSON/API `apps/api/src/services/imports/identParser.ts`, `identMappers.ts` |
| **Реальные SQL-драйверы** | **Уже установлены** в обоих `package.json`! | `apps/api/package.json:45-47,54` и `electron/package.json:18-19,22`: `tedious ^20.4.3` (MS SQL), `node-firebird ^2.21.0` (Firebird/InterBase), `mysql2 ^3.26.1` (MySQL/MariaDB), `mdb-reader 3.2.2` (Access, только API) + встроенный `node:sqlite` + `pg` + `1C OData` |
| **Локальный мост Electron (`Wave M4`)** | 5 IPC-функций: авто-поиск, read-only проба, `.bak` → temp LocalDB (`READ_ONLY` + `finally DROP`), `.fbk` → `gbak -c` (пароль через `ISC_PASSWORD` env), DICOM/EXIF скан `256 KB` | `electron/src/migrationLocalBridge.cjs` (`738L`), `electron/src/migrationDbProbeHelpers.cjs` (`624L`), `electron/src/migrationImagingScanner.cjs`, подключён в `electron/src/ipcHandlers.cjs:124` |
| **6-стадийный `Omni-Migrator 2.0`** | Определение форматов по magic bytes (`4096 B`), FK-граф, дельта-выгрузка, 3-уровневый Zero-PII маппер (`LLM_CONFIDENCE_CEILING = 0.80`, порог парсинга `>= 75%`), квиз уточнений, карантин, Акт сверки и Trojan Revenue Audit PDF | `apps/api/src/migration/` (`discovery.ts`, `bundleEngine.ts`, `bundleInteractiveService.ts`, `fkGraphInference.ts`, `deltaCutover.ts`, `llmMapper.ts`, `humanClarificationEngine.ts`, `reconcile.ts`, `streamStage.ts`), `apps/api/src/services/imports/trojanRevenueAuditPdf.ts` |
| **UI-мастер миграции** | Готовые шаги выбора источника, маппинга, квиза, карантина, слияния 2 источников, догрузки снимков и Акта сверки | `apps/web/src/components/settings/MigrationWizard.tsx`, `migrationModules/{AutopilotTrustScreen,HumanClarificationQuizCard,ExpertColumnMappingDrawer,DualSourceMergePanel,QuarantineResolverDrawer,ReconciliationActView,TrojanRevenueAuditPanel}.tsx` |

---

## 2. Реальные дыры и разрывы (найдены прямым `read_file` `2026-12-26`)

| ID | Приоритет | Файл и строка | Реальная проблема | Как чинить (First Principles) |
|---|---|---|---|---|
| **MIG-GAP-1** | **P0** | `electron/src/migrationLocalBridge.cjs:648-655` | **`extractToLocalNdjson` нативно стримит ТОЛЬКО SQLite!** Для `mssql_ro` (`IDENT`, `МЕДИАЛОГ`), `firebird_ro` (`Инфодент`, `D4W`, `ArchiMed+`), `postgres_ro` и `mysql_ro` без DI-заглушки `deps.streamTableFn` падает: *«Потоковое чтение таблиц для ... требует адаптер streamTableFn или SQLite.»* Хотя драйверы `tedious`, `node-firebird`, `mysql2` уже стоят в `electron/package.json`! | Вынести общий keyset/cursor стриминг-адаптер поверх существующих коннекторов `apps/api/src/migration/connectors/{mssql,firebird,mysql,postgres,odata1c}Connector.ts` (либо единый CJS/ESM-бандл при упаковке Electron), с `batchSize <= 250`, backpressure и `AbortSignal`. **Не плодить вторые реализации коннекторов!** |
| **MIG-GAP-2** | **P0** | `apps/api/src/ai/dentalTools/databaseModules/importClinicDataFileTool.ts:42,93` | AI-инструмент `import_clinic_data_file` **полностью оторван** от `Omni-Migrator`: читает файл целиком через `fs.promises.readFile(normalizedPath, "utf8")` (нет лимита размера → OOM на 4 ГБ ПК, нет `Windows-1251`/`cp866`, нет `XLSX/DBF/SQLite/Firebird/MSSQL/ZIP`), и **врёт в `supportedModes`**, указывая `["web_browser", "desktop_native", "android_capacitor"]` для локального пути ПК! | Перевести AI-инструмент на тонкую обёртку над `Omni-Migrator` (`bundleEngine` + `bundleInteractiveService`) с честным `supportedModes: ["desktop_native"]` для путей ПК (в браузере — загрузка через UI/bundleId) и жёстким `HARD_LOCK` перед боевым `commit`. |
| **MIG-GAP-3** | **P1** | `electron/src/migrationLocalBridge.cjs:450-510` | `restoreBakLocalDb` зовёт `sqlcmd` напрямую, возвращает пустые `columns: []` и `estimatedRows: 0`, и не имеет сквозного хендоффа в `tedious` для пробы колонок и keyset-экспорта. При отсутствии LocalDB на ПК клиники нет понятной подсказки, что делать. | Связать `restoreBakLocalDb` → `probe`/`stream` через `MsSqlReadOnlyConnector` (строго `READ_ONLY`), возвращать реальные `columns` + `estimatedRows`, а при отсутствии LocalDB предлагать понятный обход (выгрузка из IDENT в `.xlsx`/`.csv` или запуск экстрактора на сервере IDENT). |
| **MIG-GAP-4** | **P1** | `electron/src/migrationLocalBridge.cjs:265,335-380` | `discoverLocalCrms` сканирует службы и папки **только на `win32`** (`sc query`, `C:\IDENT` и т.п.). На **macOS / Linux** пропускает и службы, и каталоги (Docker-контейнеры `pg`/`mysql`/`firebird`, `/opt/firebird`, `~/Downloads` с `.bak`/`.fbk`/`.xlsx`/`.zip`). | Добавить кросс-платформенные провайдеры обнаружения: `win32` (`sc query` + реестр/папки + порты), `darwin` (`brew services`/launchd + порты + `~/Downloads`/`~/Desktop` + Docker), `linux` (`systemd`/Docker + `/var/lib/firebird` + порты + выбранная оператором папка). |
| **MIG-GAP-5** | **P1** | `electron/` + `apps/api/src/migration/` | Нет **отдельного портативного Read-Only экстрактора** для админов клиник, которые справедливо боятся ставить полную новую CRM прямо на боевой сервер старой `IDENT` до тестовой сверки. | Собирать из тех же общих коннекторов компактный режим **`dente-migrate` (CLI + переносимый `dente-extractor.exe` / macOS / Linux)** с нулевой записью в чужую БД и выходным архивом `migration_bundle_<date>.dente-mig` (NDJSON + `manifest.json` с `SHA-256`, опционально шифрование ключом клиники). |
| **MIG-GAP-6** | **P1** | `apps/api/src/migration/vendorProfiles/profiles/ident.ts` | Профиль `IDENT` покрывает стандартные/наблюдаемые названия таблиц, **но не подтверждён на 3+ реальных обезличенных бэкапах разных версий `IDENT`** (у клиник бывают пользовательские поля, разные схемы авансов/бонусов/сертификатов и старые `FormulaRTF`). | Построить обезличенный тестовый стенд (`migrationTorture6G.test.ts` + синтетика `IDENT` v1/v2/кастомные колонки), а в первых 3 пилотах `W54` прогонять схему реальной клиники (под `SELECT`-логином как для BI/Битрикс24!) через `probe → Zero-PII LLM → Quiz → Act 0,00 ₽` и пополнять профиль строго подтверждёнными алиасами. |
| **MIG-GAP-7** | **P1** | `electron/src/migrationLocalBridge.cjs:52-53` | **Подозреваемые неверные предположения по СУБД (`search_web` `2026-12-26`):** `d4w` (Dental4Windows) прописан как `firebird_ro`, хотя классический D4W работает на **Sybase / SQL Anywhere** (+ ODBC/Web API/Excel); `archimed` прописан как `firebird_ro`, тогда как `ArchiMed Suite / Imaging` использует **MS SQL Server** + DICOM (РФ `ArchiMed+` проверить на живом стенде!). | Не хардкодить один движок на бренд: в `discoverLocalCrms` опираться на реальные открытые порты/службы и magic bytes файлов, а для `D4W` добавить честный fallback ODBC/CSV/XLSX/Web API (до проверки живого дистрибутива РФ). |

---

## 2.1. Где реально «присосаться» к каждой МИС (проверено по публичным докам `2026-12-26`)

> **Стратегия без судов и без иллюзий:** реверсить закрытые бинарники `IDENT`/`Инфодент` ради встраивания чужого кода — прямой риск иска на 20-й платящей клинике (плюс ломается при апдейтах вендора). **Вместо этого используем 100% законные двери к собственным данным клиники** (по 152-ФЗ база принадлежит клинике!), которыми уже пользуются официальные партнёры BI, Bitrix24, amoCRM и 1С:

| МИС | Публичный API | Где реально забирать данные («точка присасывания») | Статус в репо DENTE CRM | Подводный камень / риск |
|---|---|---|---|---|
| **`IDENT` (Айдент)** | Нет открытого REST API | **Стандартный путь BI/Bitrix24/amoCRM:** клиника запрашивает у поддержки `IDENT` **`SELECT`-only логин MS SQL** (либо отдаёт `.bak` копию!). Для звонков/заявок есть documented views (`IDENT_FinishedCalls`, `IDENT_OngoingCalls`, `IDENT_Tickets`) | `tedious ^20.4.3` + `mssqlConnector.ts` + `ident.ts` + `restoreBakLocalDb` (нужно закрыть `MIG-GAP-1` и `MIG-GAP-3`) | Нет публичной ER-диаграммы — дожимать алиасы `ident.ts` строго на 3 первых пилотах (`white-glove`) |
| **`StomX`** | Публичного API нет (`soware.ru`) | **Внутренние эндпоинты и экспорт уже описаны в нашем коде** (`/api/users/clients`, `/api/users/doctors`, `/api/real-appointments`, `/api/outpatient/teeth` `89 defect_id` + `JU/JL/C`, `/api/medplans`, `/api/invoices`, `/api/cash/operation-list`) + Excel/кэш | `stomxApiConnector.ts` + `stomx.ts` (самая глубокая проработка из всех облачных!) | Нестабильность недокументированных эндпоинтов при апдейтах StomX → держать версионный smoke и XLSX-резерв |
| **`1С:Медицина. Стоматологическая клиника`** | **Да — встроенный стандарт `OData`** | Публикация базы на IIS/Apache с OData (JSON/XML по всем справочникам, документам и регистрам) + штатный XML/XLSX/DBF | `odata1cConnector.ts` + `onec.ts` | Нужна публикация OData на стороне клиники (сделать 1-страничную памятку со скринами) |
| **`Renovatio`** | **Да — открытый REST API** (`app.rnova.org/api/public/*`) | API-ключ в «Интеграции → API-ключи» (`getPatients`, `getAppointments`, `getPatientBalance`, `getDocuments`, `getDocumentServices`) + вебхуки; под капотом PostgreSQL | `renovatioApiConnector.ts` + `renovatio.ts` + `postgresConnector.ts` | Проверить лимиты rate-limit и полноту медкарты/снимков на живом ключе |
| **`Инфодент / Инфоклиника`** | В новых сборках — Web API (REST/SOAP) | Firebird `.fdb`/`.fbk` (**строго `READ ONLY`**, никогда не писать из-за триггеров!; интроспекция `RDB$RELATIONS`, `CHARSET=WIN1251`) + API / обмен 1С (XML/CSV/JSON) | `node-firebird ^2.21.0` + `firebirdConnector.ts` + `gbak -c` + `infodent.ts` | Схема сильно плавает по мажорным версиям → `probe` + `Zero-PII LLM` + квиз обязательны |
| **`МЕДИАЛОГ` (РТ МИС)** | Шина «Телемедиалог» (REST) | MS SQL Server (префиксы `CP_` планы, `FM_` финансы, пользовательские `DATA*`) + встроенный экспорт гридов XML(XSD)/XLS/dBASE/TXT | `mssqlConnector.ts` + `istomAndMedialog.ts` | Разнородные пользовательские таблицы `DATA*` |
| **`DentalPRO`** | Закрытый партнёрский API (ключи через менеджера) | Запрос API-ключа клиникой + штатные отчёты/выгрузки (вкл. сценарии для Bitrix24/F.Doc) | `dentalproApiConnector.ts` + `dentalpro.ts` | Нет публичной спеки → сверить пути `/api/mobile/...` на 1-м живом ключе |
| **`Dental4Windows` (D4W)** | Фирменный Web API / ODBC | Встроенные отчёты Excel/CSV, ODBC/Web API | `d4w.ts` + `Dental4WindowsXmlParser.ts` (**ошибка предположения `firebird_ro` → `MIG-GAP-7`!**) | Исторически **Sybase / SQL Anywhere**, а не Firebird |
| **`ArchiMed` / `ArchiMed+`** | `Archimed API / eDMS` | DICOM-архив (`.dcm`/`.jpg`/`.png`) + SQL (в `Suite/Imaging` — MS SQL; проверить локальную РФ-сборку!) | `medlokAndArchimed.ts` + `migrationImagingScanner.cjs` (`MIG-GAP-7`) | Не путать РФ `ArchiMed+` и международный `ArchiMed Suite` |
| **Любая закрытая МИС (резервный вход)** | Нет | Обмен с `1С:Бухгалтерия` + Excel/CSV/XML (пациенты, авансы, долги, прайс, записи) + папки снимков `EzDent-i` / `Ez3D-i` / `Romexis` / `Sidexis` | `Omni-Migrator` + `migrationImagingScanner.cjs` + Watch Folder (`08P`) | Даже если вендор закрыл API и БД, бухучёт и 152-ФЗ обязывают отдать выгрузку клинике |

### Как реально убедить врача/владельца переехать (не скриптами, а снятием страха!)
1. **«Теневой переезд в пятницу за 0 ₽»:** владелец НЕ выключает `IDENT` и НЕ подписывает покупку — даёт `SELECT`-логин MS SQL (как для аналитики) или выгрузку.
2. **В субботу — его реальные деньги на 1 листе PDF:** *Акт сверки (`0,00 ₽` расхождения по авансам и долгам!)* + **«Рентген потерь клиники» (`Trojan Revenue Audit PDF`)**: сколько миллионов ₽ лежит в незакрытых планах и просроченной профгигиене.
3. **Первые 3 пилотные клиники на каждую крупную МИС (`IDENT`, `Инфодент`, `DentalPRO`) — `white-glove` переезд руками инженера + пополнение профилей и регрессионных тестов** → дальше переезд автоматический для всех!
4. **Неделя параллельной страховки (и `6–12` мес. `Read-Only` архив старого сервера):** как в лучших практиках `OpenDental`/`Dentrix`/`Eaglesoft`, старую МИС НЕ сносят — переводят в `READ ONLY` архив, а **мост к снимкам (`imaging bridge`)** проверяют физически *до* понедельника! (Урок `Eaglesoft`: при смене МИС поставщик может закрыть доступ к просмотрщику — поэтому DENTE держит свой 3D Darkroom + прямой импорт `.dcm`/`.jpg` и проверку привязки `patientId`!)

---

## 2.2. Боевые клинья отбора клиентов у конкурентов (`search_web` срез `2026-12-26`)

| Конкурент | Цена и позиционирование | Реальные боли клиентов (почему уходят!) | Ловушка удержания (lock-in) | Наш убийственный клин DENTE |
|---|---|---|---|---|
| **`IDENT` (Айдент)** | Выше среднего; доплаты за места, филиалы, телефонию, мессенджеры | Дорого для 1–3 кресел; слабый конструктор кастомных отчётов и маркетинга; клиники перерастают склад и уходят в 1С; обратный экспорт при уходе не помогают делать | Нет публичного REST API; закрытая ER-схема MS SQL; страх потерять сложные планы и депозиты | **Оплата 1 раз / честная цена без поборов за модули + `SELECT`-логин MS SQL (тот же, что для BI/Bitrix24!) → Акт `0,00 ₽` + встроенные КЛКТ Darkroom, голос и `1C`/склад** |
| **`DentalPRO`** | `8 780 ₽/мес` (Silver 1–2 кр.), `17 580 ₽` (Gold 3–4), `27 380 ₽+` (Platinum 5+ кр.) | Дорогое и долгое внедрение/кастомизация; доплаты за филиалы и места; жалобы на споры по возвратам и изменение тарифов; API закрытый (через менеджера) | Облачная БД недоступна напрямую; отдают только табличные дампы | **Готово «из коробки» за 10 минут (без дорогой кастомизации) + офлайн PG18 (база реально принадлежит клинике!) + экономия `100–250k ₽/год` на 3–5 креслах** |
| **`Инфодент / Инфоклиника`** | Тяжёлая классика для крупных центров | Устаревший интерфейс, долгое обучение персонала, дорогая/громоздкая поддержка, закрытая схема `.fdb` | Сотни таблиц + триггеры Firebird; страх «поплывут формулы и предоплаты» | **Запуск за 15 мин с «5 экранов первого дня» + голосовой дневник (врач уходит домой на час раньше) + `READ ONLY` съём `.fdb`/`.fbk` без записи** |
| **`1С:Медицина. Стоматология`** | Бухгалтерская платформа + платные внедренцы | «Бухгалтерский» перегруженный интерфейс у кресла; любая доработка стоит дорого у 1С-франчайзи | Глубокие кастомизации отчётов | **Официальный `OData` → бесшовный съём за минуты + оставляем 1С для бухучёта, а врачи работают в лёгкой CRM с 3D КЛКТ и голосом!** |
| **`SQNS (Дента)` / `iStom`** | Дёшево (`~1 700–2 000 ₽/мес` старт) | Слишком простая аналитика/склад/роли — выросшие клиники (3+ кресел) упираются в потолок | Выгрузка только в Excel/CSV | **Клиника выросла → перенос из Excel/API + 12 ролей, ЗП IDENT, КЛКТ Darkroom, ИИ-агент и мульти-филиалы** |
| **`МЕДИАЛОГ` (РТ МИС)** | Крупные многопрофильные медцентры | Избыточна, дорога и тяжела по железу для частной стоматологии | Специфичные `DATA*` таблицы в MS SQL | **Работает на обычном ПК `4 ГБ ОЗУ` + экспорт XML(XSD)/dBASE/MS SQL `READ ONLY`** |
| **`StomX`** | Лёгкое облачное решение с ИИ | Нет публичного API и гибкого массового экспорта для сторонних систем (`soware.ru`) | Сложный уход без API | **Уже есть детальный маппинг эндпоинтов в `stomxApiConnector.ts` (`89 defect_id`, `JU/JL/C`, `medplans`, `invoices`, `cash`) + XLSX-резерв + настоящая локальная PG18, где клиника не заложник облака!** |

### Обязательная «Чек-лист ловушек переезда» (из опыта `OpenDental` / `Dentrix` / `Eaglesoft` + РФ)
1. **За 14–30 дней — гигиена и привязка `patientId` до `Go-Live`:** объединить дубли, проверить `card_number`/`SNILS`/`FIO+DOB` именно для **моста к снимкам (`imaging bridge`)** — смена `patientId` без таблицы соответствий отвязывает годы рентгенов!
2. **Физический тест снимка ДО понедельника:** открыть 1 старый КТ/RVG через `Watch Folder`/Darkroom и сделать 1 тестовый захват с реального визиографа на стенде.
3. **Заморозка в пятницу → `Delta Cutover` в воскресенье (никакого «пишем одновременно в 2 программы»!):** двусторонняя live-синхронизация двух МИС в реальной клинике всегда рвёт балансы и планы. Только **Shadow Dry-Run → Fri Read-Only Freeze → Sun Delta → Mon Go-Live + Hypercare 5 дней**.
4. **Независимость от вендора как главный продающий аргумент:** *«Из DENTE вы в любой день заберёте свою чистую базу PostgreSQL 18 и архив `DENTETB2` целиком — без звонков в поддержку и вымогательства».*

---

## 3. Целевая архитектура: «Агент переноса данных» (`Windows / macOS / Linux + Web`)

> **Главный принцип:** один движок (`apps/api/src/migration/` + `connectors/`), три тонкие оболочки доставки, **нулевая запись** в исходную БД старой МИС и **человеческая работа с владельцем через AI-ассистента** вместо ручного шаманства с Excel.

```mermaid
flowchart LR
    subgraph SRC["Старая МИС клиники (strict READ ONLY)"]
        S1["MS SQL / .bak\n(IDENT, МЕДИАЛОГ, 1С)"]
        S2["Firebird / .fbk\n(Инфодент, D4W, ArchiMed+)"]
        S3["MySQL / PG / OData\n(DentalPRO, Renovatio, 1С)"]
        S4["Файлы: XLSX / CSV / DBF / SQLite / ZIP\n+ папки КТ/ОПТГ/фото"]
    end

    subgraph EXTRACT["Слой съёма (3 режима, 1 код)"]
        E1["Desktop-мост Electron\n(Win / macOS / Linux)"]
        E2["Портативный dente-migrate\n(CLI / одноразовый .exe без установки CRM)"]
        E3["Web Upload / Cloud API\n(DentalPRO, Renovatio, StomX, SQNS, YCLIENTS)"]
    end

    subgraph AI["AI-агент переноса (встроен в Copilot)"]
        A1["discovery + probe (READ ONLY)"]
        A2["Zero-PII llmMapper + Decisions API\n(только маски колонок и словари <=50 ток.)"]
        A3["Квиз-диалог простым языком\n(неоднозначные колонки/авансы/дубли)"]
        A4["HARD_LOCK подтверждение\nдо записи в PG18"]
    end

    subgraph DENTE["DENTE CRM (PG18 FORCE RLS)"]
        D1["Dry-Run + Карантин битых строк"]
        D2["Акт сверки 0,00 ₽ (PDF)\n+ migrated_advance_already_fiscalized (тег 1215)"]
        D3["Боевой пакетный commit (batch<=250)\n+ Delta-Cutover (пт→пн)"]
        D4["Фоновый догруз снимков\n(concurrency=1, 4 ГБ ОЗУ)"]
    end

    SRC --> EXTRACT --> AI --> D1 --> D2 --> D3 --> D4
```

### 3.1. Три режима запуска (под любую ОС и уровень доверия клиники)

| Режим | ОС | Когда использовать | Что делает |
|---|---|---|---|
| **1. Встроенный в DENTE Desktop (`desktop_native`)** | Windows 10/11 (приоритет №1), macOS, Linux | Стандартный переезд на главном ПК клиники | Авто-поиск служб/портов/папок снимков → read-only проба → диалог с AI-агентом прямо в `MigrationWizard` → локальный NDJSON буфер на диск (`<= 250` строк/батч, не в RAM!) →Dry-Run → Акт сверки → `commit` → фоновый `mediaBackfillWorker`. |
| **2. Портативный экстрактор `dente-migrate` (без установки CRM!)** | Windows `.exe` / macOS / Linux CLI | Админ/сисадмин клиники **не хочет ставить новую CRM** на старый боевой сервер `IDENT` или БД лежит на удалённом сервере | Запускается с флешки (read-only), спрашивает путь к `.bak`/`.fbk`/`.xlsx` или реквизиты read-only учётки SQL, делает **локальный dry-profile + выгрузку в шифрованный пакет `.dente-mig` (`NDJSON + SHA-256 manifest`, без отправки в облако)** → переносится в DENTE (локально или по локальной сети) и **сам удаляет временные папки/токены**. |
| **3. Облачный / файловый режим (`web_browser`)** | Любой браузер (включая Mac/Linux/iPad) | Облачные МИС (`DentalPRO`, `Renovatio`, `StomX`, `SQNS`, `YCLIENTS`, `Altegio`) или готовые выгрузки `.xlsx`/`.csv`/`.zip`/`.json` | Загрузка файлов или ввод временного read-only API-ключа (хранится в `ClinicSecretVault` и автоматически затирается после завершения дельта-переноса + `mediaBackfillWorker`). |

### 3.2. Матрица кросс-платформенного авто-поиска (`MIG-GAP-4`)

| Платформа | Обнаружение служб и БД | Специфика `.bak` (MS SQL `IDENT`) и `.fbk` (Firebird) |
|---|---|---|
| **Windows 10/11** | `sc query`, TCP `1433/3050/5432/3306/80/443/8080`, `1C OData`, папки `C:\IDENT`, `Infodent`, `D4W`, `ArchiMed`, `Medialog`, `StomX`, папки КТ/визиографов | MS SQL LocalDB / SQL Express (`sqlcmd` + `tedious` strictly `READ_ONLY`), `gbak -c` (если установлен Firebird). Ограничение: без прав локального админа/LocalDB — явный перевод на подключение к существующему `HOST\INSTANCE` с read-only логином или экспорт `XLSX/CSV`. |
| **macOS** | `brew services list` / `pgrep`, TCP `1433/3050/5432/3306`, Docker-контейнеры (опц., read-only `docker ps`), папки `~/Downloads`, `~/Desktop`, выбранная оператором папка | Прямой `LocalDB` на macOS недоступен: для `.bak` предлагается `Docker mcr.microsoft.com/mssql/server` (если есть) **или** честная подсказка «запустите одноразовый `dente-extractor.exe` на Windows-сервере IDENT либо выгрузите CSV/XLSX». `SQLite`, `XLSX`, `CSV (Win-1251/cp866)`, `DBF`, `JSON`, `PG/MySQL/Firebird/OData` работают нативно. |
| **Linux** | `systemctl` / `docker ps` (опц., только с явного флага), `/var/lib/firebird`, TCP порты, выбранная папка | Аналогично macOS: `.bak` через `sqlcmd` в Docker/удалённый MS SQL, `.fbk` через `gbak` (если установлен в `PATH`), все табличные форматы + `SQLite/PG/MySQL/Firebird/OData` нативно. |

---

## 4. Как грамотно подключить AI-агента к переносу (8 правил против галлюцинаций и потерь денег)

**Главное правило:** **LLM НЕ переносит строки пациентов и НЕ считает деньги!** Скрипты делают детерминированный ETL, а AI-агент выступает **умным штурманом** поверх скриптов.

1. **Замена `import_clinic_data_file` на 6 строгих инструментов миграции (`supportedModes` честно разделены!):**
   - `migration_discover_sources` *(read-only, `desktop_native` / CLI)*: находит реальные БД/папки снимков и возвращает факты (размер, формат по magic bytes, кодировка, наличие LocalDB/`gbak`).
   - `migration_probe_readonly` *(read-only)*: снимает схему таблиц, PK/FK, `estimatedRows` и статистический портрет колонок **без единой сырой строки пациента**.
   - `migration_prepare_bundle_plan` *(reversible draft)*: запускает `vendorProfiles` → `fkGraphInference` → Zero-PII `llmMapper` (`Level 1/2`) → формирует список вопросов `humanClarificationEngine`.
   - `migration_apply_clarification` *(reversible draft)*: переводит ответы врача/владельца простым языком (*«Колонка `DopSum` — это депозит пациента»*, *«Одинаковые телефоны — объединять, если совпадает год рождения»*) в жёсткий `MigrationBundleSpec`.
   - `migration_dry_run_reconcile` *(read-only / staging)*: прогоняет теневую миграцию, формирует **Акт сверки (`0,00 ₽`)** и список карантина (сколько пациентов без телефона, какие даты кривые, сколько дублей).
   - `migration_commit_bundle` (**`HARD_LOCK`!**) + `migration_delta_cutover` (**`HARD_LOCK`!**): боевой перенос запускается **ТОЛЬКО** после явного подтверждения владельцем (показ Акта сверки с суммами авансов и долгов!) и `Idempotency-Key`.

2. **152-ФЗ Zero-PII для миграционного LLM (жёстче обычного чата!):**
   - По аналогии с `keenableSearchAdapter` и `cbctImplantCriticService`, при маппинге схемы/колонок **`forceMaskPii = true` всегда** (даже при выключенном глобальном `maskPatientPhi`). В LLM улетают только **имена колонок, типы, доли парсинга и обезличенные маски форматов** (`"+7 (9XX) XXX-XX-XX"`, `"Фамилия И. О."`), никогда реальные ФИО/телефоны/паспорта пациентов.
   - **Блокировка `rf_only`:** при `privacyMode === "rf_only"` маппер использует только словари `vendorProfiles` + `humanClarificationEngine` (или РФ-провайдер), `0` запросов в зарубежные LLM / `Decisions API`.

3. **Роль `Google Decisions API` (`gemini-decision-2` #1) в миграции:**
   - Вместо тяжёлой чат-LLM на спорных **обезличенных** колонках (`<= 50` масок за 1 вызов): классификация `choice` («похоже ли на аванс / долг / скидку / зарплатную ставку / дату визита?»), выбор 1 из `19` `vendorProfiles` по списку таблиц (`$0` out!) и проверка полноты ответа владельца в квизе. Всё строго с `LLM_CONFIDENCE_CEILING = 0.80` → любая неоднозначность (`< 0.92`) обязательно идёт в короткий вопрос человеку!

4. **Денежная и фискальная неприкосновенность (`8bm` + `08I W54`):**
   - Деньги — строго `*Kopecks BIGINT` (`sourceMoney.ts`, 0 float `/ 100`, 0 `Number() || 0`).
   - Перенесённые авансы/депозиты маркируются `migrated_advance_already_fiscalized = true`, чтобы при будущей оплате на кассе DENTE бил **зачёт аванса (тег `1215`)**, а не второй раз брал налог!
   - Успешность Dry-Run проверяется автоматическим равенством: `Σ авансов (источник) − Σ авансов (DENTE) = 0 копеек` и `Σ долгов (источник) − Σ долгов (DENTE) = 0 копеек`.

5. **Живой сценарий «Пятница → Понедельник» (без страха и без остановки клиники):**
   - **Пятница вечером:** `dente-migrate` (или Electron) снимает read-only срез + `Dry-Run` → владелец за 5 минут отвечает AI-агенту на 3–5 простых вопросов квиза → получает **Акт сверки PDF `0,00 ₽`**.
   - **Воскресенье вечером:** `deltaCutover` дозабирает только записи, изменившиеся с пятницы (`watermarkColumn`), переключает `commit` (пакеты `<= 250`, 4 ГБ ОЗУ безопасно), **запускает ночную догрузку снимков КТ/ОПТГ (`concurrency = 1`)**.
   - **Понедельник 09:00:** старая `IDENT` остаётся открытой в режиме **только чтение** ещё 7 дней (психологическая и реальная страховка 5-минутного отката!). Временные `.bak`/`.fdb`/токены автоматически стираются в `finally` и после завершения `mediaBackfillWorker`.

6. **Анти-атака и отказоустойчивость:**
   - Только `assertReadOnlySql` (блок `INSERT/UPDATE/DELETE/DROP/ALTER/EXEC/INTO OUTFILE`, составных `;`).
   - `ingestUrl` строго `loopback` или доверенная приватная LAN (запрет утечки дампа наружу!).
   - Защита `sqlcmd -S` (`SQL_SERVER_INSTANCE_RE`), пароль Firebird только через `ISC_PASSWORD` env (не в `argv`!), защита от Zip-Slip/symlink/bomb, запрет `readFileSync` на тяжёлых дампах.
   - Идемпотентность по `(organizationId, sourceSystem, externalId)` → повторный запуск `deltaCutover` или падение сети в середине **никогда не плодит дубликатов пациентов/оплат**.

---

## 5. План реализации и тест-матрица (`Wave M8 — Migration Agent & Extractor`)

| Этап | Объём | Критерий приёмки (`Exit 0`) |
|---|---|---|
| **M8-1 (`MIG-GAP-1` + `MIG-GAP-3`)** | Подключить реальный streaming-адаптер (`tedious`, `node-firebird`, `mysql2`, `pg`, `odata1c`) к `electron/src/migrationLocalBridge.cjs:648` (переиспользовав `apps/api/src/migration/connectors/*` — 0 дублей!) + довести `restoreBakLocalDb` до реальных `columns`/`estimatedRows` + стриминга через `tedious`. | Тест `×2`: потоковый съём `>= 5 000` строк батчами `<= 250` без роста RSS; гарантированный `DROP DATABASE` и `rm` при падении в середине; `assertReadOnlySql` блокирует любые мутации. |
| **M8-2 (`MIG-GAP-2`)** | Переписать `importClinicDataFileTool.ts` на `Omni-Migrator` (`supportedModes: ["desktop_native"]` для локальных путей) + добавить 6 AI-инструментов `migration_*` с `HARD_LOCK` на `commit`/`delta_cutover` и Zero-PII `forceMaskPii = true`. | Тест `×2`: `Windows-1251` / `cp866` / `XLSX` / `ZIP`, 0 утечки ПДн в LLM, `rf_only` = `0` зарубежных вызовов, `commit` без подтверждения блокируется `HARD_LOCK`. |
| **M8-3 (`MIG-GAP-4`)** | Кросс-платформенный `discoverLocalCrms` (`win32` / `darwin` / `linux` + честная подсказка про `.bak` на macOS/Linux). | Юнит-тесты для 3 платформ с моками `sc`/`brew`/FS + 0 необработанных исключений. |
| **M8-4 (`MIG-GAP-5`)** | Портативный `dente-migrate` CLI + сборка одноразового `dente-extractor.exe` (выход `.dente-mig`: NDJSON + `SHA-256` manifest, авто-удаление временных файлов). | E2E на синтетических базах `IDENT` (2 версии схемы), `Infodent`, `D4W`, `1С`: **Акт сверки = `0,00 ₽`**, повторный `deltaCutover` = `0` дублей. |
| **M8-5 (`MIG-GAP-6`, на пилоте `W54`)** | Проверка на `>= 3` реальных обезличенных выгрузках клиник (разные версии `IDENT` и `1С`/Excel), пополнение `ident.ts` строго доказанными алиасами + обновление гайда «Переезд с IDENT за выходные». | Реальная сверка `0,00 ₽` по авансам/долгам + 0 потерянных визитов на 30 дней вперёд + живой видеопрогон AI-мастера миграции. |
