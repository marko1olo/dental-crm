# 🩻📋 Том 08P — Авто-подхват КТ/Рентгенов (`Watch Folder` + `MatchConfidenceEngine` + `Unmatched Radiology Inbox`) и Ролевой Центр Задач Клиники (`Clinical & Operational Action Inbox`)

> **Навигация:** [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) | [`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) (`H-47`, `H-48`) | [`08F` (§4.3 Watch Folder)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md)
> **Связанные волны и DDL:** **`W66` (`H-47` → `DDL 0372`)** и **`W67` (`H-48` → `DDL 0373`)** — строго после слота `0371` в монотонном реестре миграций PG18.
> **Принцип архитектуры (80/20):** Оба контура строятся **поверх уже существующих в репо узлов** без дублирования сервисов, с 2FP-слиянием разрозненных заготовок, защитой 4 ГБ ОЗУ / 5400 RPM HDD (`0 readFileSync`, потоковая инспекция, `concurrency = 1`), `FORCE RLS + initPlan`, `*Kopecks BIGINT` и строгим соблюдением `8e` (нулевая блокировка CTA врача) и `8n` (12-ролевая изоляция + суверенитет `solo_doctor`).

---

## 0. Аудит живого кода репозитория (Что уже есть vs Что сломано / Чего не хватает)

| Узел / Файл в репозитории | Что уже реализовано (ФАКТ) | Вскрытые дефекты, разрывы и «гнилые швы» | Решение в `08P` (`H-47` / `H-48`) |
|---|---|---|---|
| [`electron/src/ctDownloadsScanner.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/ctDownloadsScanner.cjs) (`344L`) | Сканирует `Downloads` и `hotFolderPath` по IPC; `scanExternalCtMediaDirectory` проверяет `DICM` magic и блокирует `.exe/.bat` + symlinks | `extractPatientHint` (`L118-131`) — примитивная регулярка без ДР/ID карты/транслита; нет авто-мониторинга, нет отправки в серверную очередь нераспознанных снимков | Переиспользовать безопасный обход ФС; перенести парсинг имени на единый `extractImagingFilenameHints` (ФИО + ДР + ID + зуб FDI + модальность) |
| [`electron/src/twainWiaScannerBridge.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/twainWiaScannerBridge.cjs) (`525L`) & [`dentalHardwareCatalog.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/dentalHardwareCatalog.cjs) (`287L`) | Ищет TWAIN `.ds`, WIA и HotFolder (`Vatech/Sirona/Planmeca/Carestream/Genoray/Medit/3Shape`); `setupDicomFolderWatch` шлёт `dente:hardware-file-detected` | `L399-459`: дебаунс всего `300ms` **без 2-проходной проверки `(size, mtimeMs)`** и без `fs.open` lock check (`08F` §4.3 нарушен!); читает файлы до 4 МБ через `readFile` в IPC; при закрытом экране визита событие **теряется** (не уходит в серверный `unmatched_imaging_inbox`) | Внедрить 2-проходный стабилизатор `400ms × 2` + `fs.open`; чанковый стриминг в API/Loopback с привязкой к `chairId` / активному визиту или постановкой в `unmatched_imaging_inbox` |
| [`electron/src/migrationImagingScanner.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/migrationImagingScanner.cjs) (`415L`) | Потоковый 256 КБ DICOM (`ISO_IR 144/192`), 64 КБ EXIF, streaming SHA-256 (`concurrency=1`) | Живёт отдельно в миграторе, не переиспользуется в постоянном Watch Folder и инспекции архивов | Выделить единый чистый модуль потоковой инспекции заголовков (256 КБ DICOM / 64 КБ EXIF / SHA-256) |
| [`apps/api/src/services/dicom/crawler/`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/crawler/crawlerDaemon.ts) (`crawlerDaemon.ts` 500L, `archiveInspector.ts` 576L, `ingestPipeline.ts` 396L, `directoryWatcher.ts` 354L) | Потоковый ZIP EOCD/CD парсер (без загрузки архива в RAM!), Zip-Slip/Zip-Bomb защита, фильтрация чужих `.exe` ридеров, `BoundedTtlMap` | 1) **Нет `.7z` и `.rar`** (хотя `7zip-bin` и `node-unrar-js` уже в `apps/api/package.json`); 2) `watchPaths` только в RAM, при `defaultOrganizationId=null` (`L492`) `scanNow()` молча возвращает `0`; 3) `ingestPipeline.ts:153,321` зовёт `autoCreateDraftIfNotFound: true` -> **плодит фантомных пациентов-дублей**! 4) Дедупликация только по `studyInstanceUid` без `SHA-256` файла | Хранить папки в `imaging_watch_folders` (`0372`); добавить `.7z`/`.rar` стриминг и `imaging_ingest_fingerprints` (`sha256`); **запретить** слепое автосоздание пациентов (`autoCreateDraftIfNotFound: false`) -> всё спорное в `unmatched_imaging_inbox` |
| [`apps/api/src/services/dicom/dicomPatientAutoBinder.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/dicomPatientAutoBinder.ts) (`621L`) & [`fioBinding/`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/fioBinding/bindingOrchestrator.ts) (`332L`, `fioMatcher.ts` 358L, `translitUtils.ts` 183L) | Транслит ГОСТ 7.79/ISO-9, Левенштейн, разруливание гомонимов по ДР, поиск по UUID/`chartNumber` | 1) `bindingOrchestrator.ts:115` выгружает **всю таблицу `patients` клиники в RAM** (`O(N)` без `pg_trgm`/префиксов); 2) Не умеет матчить по **имени архива/папки** (когда в DICOM-тегах `Пациент 1`), по **активному визиту в кресле** (для RVG датчика) и по **телефону** в имени файла; 3) Порог авто-привязки `90%` без разделения `>=92% / 55–91% / <55%` | Расширить в `MatchConfidenceEngine`: (а) SQL-кандидаты через `pg_trgm` / нормализованные ключи (`LIMIT 30`, 0 full-table scan); (б) сигналы Имя файла + DICOM + Визит/Кресло + Телефон; (в) пороги `AUTO_ATTACH >= 92`, `CANDIDATE_MATCH 55..91`, `UNMATCHED < 55` |
| [`apps/api/src/routes/imaging/dicomRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/dicomRoutes.ts) (`462L`), [`hardware.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/hardware.ts) (`999L`), [`dicomwebStow.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/dicomwebStow.ts) + [`stowHandler.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/dicomweb/stowModules/stowHandler.ts) (`316L`) | STOW-RS стримит на диск (`128KB` header read, `deduplicated_sop_instance`); `hardware.ts` валидирует `isSafeHotFolderPath` (SSRF/UNC block) и хранит устройства в `clinic_hardware_devices`; `dicomRoutes` отдаёт `/daemon/pending`, `/bind-patient` | `dicomRoutes.ts:32` (`rejectDoctorImagingAction`) **блокирует врача** даже в `solo_doctor`; `dicomRoutes` использует `defineStreamRoute` и читает статус демона из RAM; `DicomImportManagerModal.tsx` работает только с `imaging_studies` (`pending_review`/`unassigned`), пропуская RVG JPG/PNG, STL, 7z/RAR, битые архивы и не ставит задачи ролям | Перевести не-файловые роуты в `defineTenantQuery`/`defineTenantMutation`; уважать `solo_doctor` (`8n`); направлять спорные STOW-RS / C-STORE / RVG / Watch Folder потоки в единый `unmatched_imaging_inbox` |
| [`apps/web/src/components/shift/ShiftTodoListSection.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/ShiftTodoListSection.tsx) (`118L`), [`ShiftIntelligenceSection.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/ShiftIntelligenceSection.tsx) (`67L`), [`ShiftIntelligenceRoleQueuesGrid.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/intelligence/ShiftIntelligenceRoleQueuesGrid.tsx) (`95L`) | Показывают «Что сделать сейчас» и «Задачи по ролям» в `ShiftDesktopRightColumn` | Статичные виджеты поверх `dashboard.recommendedActions.slice(0, 4)` и `roleQueues`; нет фильтров `Сейчас / Итог смены / Срочные`, нет скрытия/откладывания, нет пакетных переходов в дневник с конкретным зубом или к привязке снимка | Преобразовать в **единый Ролевой Центр Задач (`ActionInboxPanel`)** с режимом «Итог смены» (End-of-Shift Sweep), фильтрами, 1-тап действиями и авто-исчезновением при решении |
| [`apps/api/src/sampleData/scheduleSuggestions.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/sampleData/scheduleSuggestions.ts) (`662L`) & [`scheduleIntelligence.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/sampleData/scheduleIntelligence.ts) (`566L`) | Считают `recommendedActions` и `roleQueues` in-memory на основе `DomainState` при `GET /api/dashboard` | 1) Только **4 роли** (`doctor`, `administrator`, `assistant`, `manager`) вместо **12 ролей `rbacMatrix.ts` + `solo_doctor`**; 2) Не видят главные хвосты: пустой дневник при `completed` приёме, **забытые зубы в одонтограмме (счёт/план есть, `tooth_states` пуст/healthy)**, просроченные карты >24/48ч, утечки кассы, ничейные КТ, пришедшие работы ЗТЛ | Заменить генерацию на чтение/синхронизацию из SSOT `clinical_ops_tasks` (`0373`) + `ActionTaskMaterializer` с авто-резолвом по фактам PG18 |
| [`apps/api/src/services/daemons/emrSaviorDaemon.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/daemons/emrSaviorDaemon.ts) (`458L`), [`ztlLookAheadDaemon.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/daemons/ztlLookAheadDaemon.ts) (`289L`), [`proactiveAlertsRepository.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/daemons/proactiveAlertsRepository.ts) (`410L`), [`communicationTasksHandlers.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/communicationRoutes/messagingRoutes/communicationTasksHandlers.ts) (`121L`) | `emrSaviorDaemon` ищет пустые визиты за сегодня; `ztlLookAheadDaemon` проверяет наряды ЗТЛ за 48ч; `proactiveAlertsRepository` пишет в `proactive_clinical_alerts`; `communicationTasks` закрывает задачи обзвона | Живут **разрозненно**: `emrSavior` пишет только в `visits.draftAutosave` и `proactive_clinical_alerts` (в коде остались `043/у` и `804н`), но не имеет **авто-резолва** при подписании карты, не знает про пропущенные зубы в формуле и не связан с UI задач смены; `communication_tasks` оторван от общей очереди администратора | Подключить `emrSavior`, `ztlLookAhead`, `abandonedTreatmentHunter`, `sanpinAndInventory`, `communication_tasks` и `unmatched_imaging_inbox` как провайдеры событий в единый `ActionTaskMaterializer` → `clinical_ops_tasks` |

---

## 1. Контур А — Авто-подхват КТ/Рентгенов/Сканов (`Watch Folder` + `MatchConfidenceEngine` + `Unmatched Radiology Inbox`)

### 1.1. Источники захвата и единая точка входа

Все внешние радиологические и 3D-источники сходятся в единый серверный конвейер `ImagingAutoIngestOrchestrator` (`apps/api/src/services/imaging/ingest/`):

1. **Watch Folder (`chokidar` / `fs.watch` + периодический poll fallback для SMB/NAS):**
   - Поддерживаемые профили программ «из коробки» (расширяют `DENTAL_HARDWARE_PRESETS` и `directoryWatcher.ts`):
     - **Vatech `EzDent-i` / `Ez3D-i` / `Picasso`** (`C:\EzDent-i\Export`, `C:\Ez3D-i\Export`, `Link.ini`, `linkage.xml`).
     - **Planmeca `Romexis`** (`C:\Romexis\Export`, `C:\Romexis\Studies`).
     - **Dentsply Sirona `Sidexis 4` / `Galileos`** (`C:\Sidexis\Export`, `siomin.sdx` SLIDA).
     - **KaVo / `DTX Studio` / `OnDemand3D` / `Cliniview`** (`C:\KaVo\Export`, `C:\OnDemand3D\Export`).
     - **Carestream `CS Imaging` / `CS 3D`** (`C:\Carestream\Export`).
     - **Genoray `Triana` / `Papaya`** (`C:\Triana\Export`), **NewTom `NNT`**, **J. Morita `i-Dixel`**, **Medit Link** (`App Box`), **3Shape `Dental System`**.
     - **Пользовательские папки входящих снимков (режим клиники):** `Downloads` (`Загрузки`), `Telegram Desktop` (`Downloads\Telegram Desktop`), сетевая папка рентген-кабинета (через локального Electron LAN-агента — **без прямых UNC `\\server\share` внутри API-процесса** по соображениям безопасности `hardware.ts:271`), CD/DVD и USB-флешки пациента (через безопасный `scanExternalCtMediaDirectory` с запретом автозапуска `.exe/.bat/.msi` и symlink-escape).
2. **Сетевые протоколы клиники:**
   - **DICOM `C-STORE SCP`** (`dicomCStoreScpServer.ts`) — прямой приём от томографа/ОПТГ.
   - **DICOMweb `STOW-RS`** (`stowHandler.ts`) — загрузка по HTTP/HTTPS из филиалов или сторонних мостов.
3. **Прямой захват в кабинете у кресла (RVG-датчик / интраоральная камера):**
   - `twainWiaScannerBridge.cjs` (TWAIN 32-bit out-of-process helper, WIA `ShowAcquireImage`, или HotFolder конкретного датчика).
   - **Жёсткая привязка к рабочему месту и креслу (`workstation_id`, `chair_id`):** в `imaging_watch_folders` и `clinic_hardware_devices` папка/датчик могут быть привязаны к конкретному `chair_id`.

### 1.2. Защита 4 ГБ ОЗУ / 5400 RPM HDD и потоковая инспекция архивов (`0 readFileSync`)

> **Жёсткий закон железа (08F §4.3 + `8wx`):** Ни один КТ-архив (200–800 МБ) или 3D-скан **никогда** не загружается целиком в V8 Heap.

1. **Защита от недописанного файла (Half-Written File Guard):**
   - Аппарат КТ пишет архив или папку срезов от 3 до 30 секунд. Watch-агент (и `HotFolderWatchController`, и Electron `twainWiaScannerBridge.cjs`) запрещает чтение по первому `fs.watch` событию.
   - Применяется **2-проходный стабилизатор**: опрос `(fileSize, mtimeMs)` с шагом `400ms` (минимум 2 одинаковых замера подряд; для папки — отсутствие изменений числа файлов и суммарного размера в течение `1500ms`) + проверка отсутствия эксклюзивной блокировки Windows (`fs.open(path, "r+")` или `"r"` с последующим немедленным `close()`, при `EBUSY`/`EACCES` — экспоненциальный ретрай до 40 раз / 30 сек).
2. **Потоковая обработка архивов без OOM (`concurrency = 1` на HDD):**
   - **`.zip`:** инспекция Central Directory и чтение первых `256 КБ` первого среза строго через **`yauzl`** (уже в `apps/api/package.json`) / `archiveInspector.ts` — `0` полной распаковки до проверки.
   - **`.7z`:** потоковое чтение заголовков и извлечение строго целевых DICOM/изображений через **`7zip-bin`** (`l -slt` + `e -so` / поток во временную квотированную директорию под `AbortSignal` с лимитом `MAX_UNCOMPRESSED_BYTES = 1024 MB`, проверкой Zip-Slip `..` и фильтрацией `.exe/.dll/.bat`).
   - **`.rar`:** чтение списка файлов и извлечение первого среза / медиафайлов через **`node-unrar-js`** (уже в `apps/api/package.json`, чанковый режим с жёстким лимитом RAM буфера и таймаутом).
   - **Папки / `DICOMDIR`:** чтение `DICOMDIR` (при наличии) либо первых `256 КБ` первого валидного `DICM` среза (`parseDicomHeader256Kb` + `ISO_IR 144` / `ISO_IR 192`), плюс 64 КБ EXIF для фото/RVG JPEG/PNG/TIFF.
   - **Дедупликация до копирования и распаковки:** потоковый расчёт `SHA-256` (для архива/одиночного снимка чанками `64 КБ`, для многофайловой КТ-папки — composite fingerprint `sha256(studyInstanceUid + ":" + sliceCount + ":" + sortedFirstAndMidSliceHashes)`). Сверка с `imaging_ingest_fingerprints` и `imaging_studies.study_instance_uid` (в одной короткой read-транзакции PG18 **без удержания соединения во время дискового I/O**!).
   - **Electron → Server upload:** при обнаружении файла на локальном ПК врача/рентген-кабинета Electron отправляет его на API чанками по `4 МБ` с `concurrency = 1` (и `Idempotency-Key` = UUIDv7, детерминированный от `sha256`) либо при совпадении хоста (Соло-ПК) передаёт локальный верифицированный путь через loopback `127.0.0.1` без лишнего копирования по сети.

### 1.3. Грамматика извлечения подсказок из имени файла, архива и пути (`extractImagingFilenameHints`)

Частая реальность клиники: рентген-лаборант или другой центр прислал архив `Иванов_Иван_1985-04-12.zip`, `Ivanov I.I. 12.04.1985 CBCT.7z`, `Пациент_4512_зуб36.png` или `Петрова МА 1990_ОПТГ.rar`, причём внутри DICOM-тегов `PatientName (0010,0010)` может быть пусто или стоять `Anonymous` / `Patient 1`!

Единый детерминированный парсер `packages/shared/src/imaging/imagingFilenameParser.ts` извлекает (в порядке приоритета без ложных срабатываний на технические коды):
1. **Внешний ID / Номер карты:** явные токены `(?:card|chart|pat|pid|id|карта|№)[_\-\s#:]*([A-Za-z0-9-]{2,24})`, либо UUID карты.
2. **Дата рождения (`birthDate`):**
   - ISO `YYYY-MM-DD` / `YYYY.MM.DD` / `YYYY_MM_DD` (`1985-04-12`).
   - СНГ формат `DD.MM.YYYY` / `DD-MM-YYYY` / `DD_MM_YYYY` (`12.04.1985`).
   - Слитный 8-значный `YYYYMMDD` или `DDMMYYYY` (валидация диапазона года `1915 .. currentYear`, чтобы не спутать с датой самого снимка!).
   - *Эвристика «Дата снимка vs Дата рождения»:* если дата находится в интервале `[today - 365 days .. today + 1 day]`, это почти наверняка **дата исследования (`studyDateHint`)**, а не дата рождения взрослого пациента! Если в имени 2 даты — ранняя (`<= today - 2 years`) идёт в `birthDate`, поздняя — в `studyDateHint`.
3. **Телефон (редко, но бывает в Telegram-выгрузках):** `+7...` / `89...` (10–11 цифр) — нормализуется к последним 10 цифрам для поиска в `patients.phone`.
4. **Зуб по FDI (`toothCode`):** `(?:зуб|tooth|z|t)[_\-\s#]*([1-4][1-8]|[5-8][1-5])\b` (только валидные FDI без путаницы с датами и годами).
5. **Модальность (`detectedModality`):** `CBCT` (`клкт|cbct|3d|ct|кт|picasso|ez3d|galileos|romexis`), `OPG` (`оптг|opg|pan|панорама|orthophos`), `TRG` (`трг|trg|ceph|цефал`), `RVG` (`рвг|rvg|прицел|sensor|ezsensor`), `STL` (`.stl|.ply|.obj`), `PHOTO`.
6. **ФИО / Инициалы (`nameTokens`):** после вырезания стоп-слов (`cbct`, `клкт`, `dicom`, `export`, `study`, `opg`, `оптг`, `archive`, `архив`, `снимок`, `patient`, `пациент`, `anon`, `anonymous`, дат, номеров зубов и расширений) из имени файла **и ближайшей родительской папки** (например `.../Иванов Иван/DICOMDIR`) выделяются 1–3 словесных токена (кириллица и латиница) + флаг инициалов (`И.И.` / `I.I.`). Стоп-слова вида `Patient 1`, `Test`, `Unknown`, `Пациент`, `Новый пациент`, `Безымянный` маркируются флагом `isGenericPlaceholderName = true` (0 баллов за ФИО!).

### 1.4. Движок Умной Привязки (`MatchConfidenceEngine` — Zero Blind `.limit(1)`)

> **Анти-минный инвариант:** Полный отказ от `autoCreateDraftIfNotFound: true` по умолчанию и от `SELECT ... FROM patients` всей таблицы в память (`bindingOrchestrator.ts:115`)!

#### Шаг 1. Быстрый отбор кандидатов в PG18 (без full-table scan)
Внутри короткой `READ ONLY` транзакции с `organization_id` (и учётом `merged_into_patient_id IS NULL`):
1. **Прямой индекс:** по `UUID` или `administrative_profile->>'chartNumber' / 'medicalCardNumber' / 'vatechPatId'` или по нормализованному телефону (если найден в имени файла).
2. **Триграммный / токеновый отбор (`pg_trgm` / `ILIKE`):** берётся первый значимый токен фамилии (в исходном алфавите + транслит RU↔EN из `translitUtils.ts`, `LIMIT 30` на клинику).
3. **Контекст активных визитов и кресел (`Temporal Chairside Window`):** выбираются визиты / приёмы за окно `[capturedAt - 90 min .. capturedAt + 30 min]` в той же `clinic_id` (с приоритетом на `chair_id` источника Watch Folder / RVG датчика!).

#### Шаг 2. Детерминированная матрица уверенности (`0..100` баллов)

| Сигнал совпадения | Вес (баллы) | Жёсткие условия и штрафы (Guardrails) |
|---|---|---|
| Точный `UUID` пациента в `PatientID` / имени файла | `+100` | Мгновенный `AUTO_ATTACH (100)` при `merged_into_patient_id IS NULL` (иначе резолвим в целевую карту слияния) |
| Точный `chartNumber` / `medicalCardNumber` / `vatechPatId` (1:1 уникальный в `organization_id`) | `+96` | Если найдено `> 1` пациента с таким номером или есть конфликт ДР (`> 1` года разницы) -> штраф `-45`, переход в `CANDIDATE_MATCH` |
| Полное ФИО (3 токена, схожесть `>= 0.92` с ГОСТ-транслитом) + точная Дата Рождения (`YYYY-MM-DD`) | `+95` | При наличии тёзки с разрывом скора `< 8` и без точной ДР -> принудительно `CANDIDATE_MATCH` |
| Фамилия + Имя (2 токена, схожесть `>= 0.90`) + точная Дата Рождения | `+92` | Требует отсутствия второго кандидата с тем же ФИО + годом рождения |
| **Chairside Sensor Capture** (RVG / интраоральная камера / датчик с привязанным `chair_id`) во время активного приёма (`status IN ('in_chair','arrived','in_progress')`, окно `[startsAt - 5m .. endsAt + 10m]`) | `+94` | Действует **ТОЛЬКО** если: (а) в этом `chair_id` сейчас ровно 1 активный пациент, (б) в DICOM/имени файла НЕТ противоречащего чужого ФИО (`isGenericPlaceholderName` или пусто). Если есть чужое ФИО -> **БЛОК `AUTO_ATTACH`**, перевод в `CANDIDATE_MATCH` («Снято в кресле №2 у Петрова, но файл подписан как Сидоров!»)! |
| Фамилия + Инициалы + точная Дата Рождения | `+88` | Если в клинике нет других кандидатов с той же фамилией и ДР, и есть визит сегодня -> `+6` = `94` (`AUTO_ATTACH`), иначе `CANDIDATE_MATCH` |
| ФИО без ДР (единственный кандидат в клинике) + визит за последние `±24ч` | `+84` | В `CANDIDATE_MATCH` (подтверждение в 1 тап у врача/админа, чтобы не привязать однофамильца) |
| Совпадение по телефону (если указан в имени архива) + частичное ФИО | `+93` | При 1 уникальной карте с таким телефоном (не семейный дубль без ФИО) |
| Конфликт даты рождения (`|yearA - yearB| > 1`) | `-45` (cap `<= 50`) | Жёсткий запрет авто-привязки, даже при 100% совпадении ФИО (отец и сын с одинаковым ФИО!) |
| Стоп-имя (`Patient 1`, `Test`, `Anonymous`, пусто) без активного кресла | `0` | Прямой перевод в `UNMATCHED` |

#### Шаг 3. Три чётких исхода маршрутизации
1. **`AUTO_ATTACH` (`confidence >= 92`, отсутствие конфликтов и гомонимов):**
   - Тихо в фоне создаётся/обновляется запись в `imaging_studies` (`binding_status = 'auto_bound'`, `patient_id`, при известном визите — `visit_id` и `doctor_id`), для прицельных RVG зеркалируется в `xray_scans` (или единый поток в будущем), записывается доза в журнал СанПиН.
   - **0 всплывающих модалок!** Врач у кресла видит мягкий чип «Новый снимок прикреплён (зуб 36)» прямо в карточке приёма / полосе снимков (или WebSocket-обновление).
2. **`CANDIDATE_MATCH` (`55 <= confidence < 92`, либо гомонимы, либо конфликт «кресло vs имя файла»):**
   - Создаётся запись в `unmatched_imaging_inbox` со статусом `pending_review`, приложенным превью (`.webp` `<= 64 КБ` из центрального среза КТ или миниатюра RVG/ОПТГ), списком до 5 кандидатов (`candidates_jsonb` с указанием причины и % уверенности) и сохранением сырого пути/файла (без потери ни одного байта).
   - Генерируется операционная задача `UNMATCHED_IMAGING` в `clinical_ops_tasks` (для админа/рентген-лаборанта сразу, и для врача активного кресла/смены).
3. **`UNMATCHED` (`confidence < 55` или `Archive_01.zip` / нераспознанный архив без читаемых тегов):**
   - Попадает в `unmatched_imaging_inbox` со статусом `unmatched`, превью среза/снимка (или иконкой нераспознанного пакета с логом содержимого), кнопками **«Привязать к пациенту»** / **«Создать карту пациента»** (ручное создание по нажатию человека, **никогда втихую ботом!**) / **«Отклонить (не снимок клиники)»**.

### 1.5. Контракты TypeScript & Zod (Контур А)

```ts
// packages/shared/src/imaging/autoIngestContracts.ts
import { z } from "zod";

export const imagingWatchVendorSchema = z.enum([
  "vatech",
  "planmeca",
  "sirona",
  "kavo",
  "carestream",
  "cybermed",
  "genoray",
  "newtom",
  "morita",
  "medit",
  "threeshape",
  "downloads",
  "telegram",
  "usb_media",
  "generic",
]);

export const imagingWatchFolderSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  clinicId: z.string().uuid(),
  workstationId: z.string().uuid().nullable(),
  chairId: z.string().uuid().nullable(),
  vendorPreset: imagingWatchVendorSchema,
  displayName: z.string().min(1).max(160),
  localFolderPath: z.string().min(1).max(500),
  autoAttachPolicy: z.enum(["confidence_92_plus", "chair_and_confidence", "always_inbox_review"]),
  isActive: z.boolean(),
  lastEventAt: z.string().datetime().nullable(),
  lastError: z.string().max(500).nullable(),
});

export const unmatchedCandidateSchema = z.object({
  patientId: z.string().uuid(),
  fullName: z.string(),
  birthDate: z.string().nullable(),
  matchScore: z.number().int().min(0).max(100),
  matchReasons: z.array(z.string()),
  hasAppointmentToday: z.boolean(),
  chairName: z.string().nullable(),
});

export const unmatchedImagingInboxItemSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  clinicId: z.string().uuid(),
  sourceKind: z.enum(["watch_folder", "dicom_cstore", "dicomweb_stow", "rvg_sensor", "usb_media", "archive_upload"]),
  vendorPreset: imagingWatchVendorSchema,
  modality: z.enum(["CBCT", "OPG", "TRG", "RVG", "PHOTO", "STL", "UNKNOWN"]),
  originalFileName: z.string(),
  fileSizeBytes: z.number().int().nonnegative(),
  sha256: z.string().length(64),
  previewThumbUrl: z.string().nullable(),
  parsedFullName: z.string().nullable(),
  parsedBirthDate: z.string().nullable(),
  parsedChartNumber: z.string().nullable(),
  parsedToothCode: z.string().nullable(),
  detectedChairId: z.string().uuid().nullable(),
  detectedDoctorId: z.string().uuid().nullable(),
  capturedAt: z.string().datetime(),
  confidenceScore: z.number().int().min(0).max(100),
  status: z.enum(["pending_review", "unmatched", "bound", "dismissed", "expired"]),
  candidates: z.array(unmatchedCandidateSchema),
  boundStudyId: z.string().uuid().nullable(),
  boundPatientId: z.string().uuid().nullable(),
  escalatedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
```

### 1.6. Миграция PG18 `DDL 0372`: `0372_auto_imaging_ingest_and_unmatched_inbox.sql`

> **Инварианты:** `id uuid PRIMARY KEY DEFAULT uuidv7()`, `organization_id` + `clinic_id` `NOT NULL` с `ON DELETE RESTRICT`, индексы начинаются с `(organization_id, clinic_id, ...)`, `ENABLE + FORCE ROW LEVEL SECURITY` с `initPlan` + `GRANT ... TO dente_rls_tester`.

```sql
-- Wave W66 (H-47, DDL 0372): Persistent Watch Folders, SHA-256 Ingest Fingerprints & Unmatched Radiology Inbox.
-- Idempotent PG18 DDL with uuidv7(), ON DELETE RESTRICT, and ENABLE + FORCE RLS (initPlan).

CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "imaging_watch_folders" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "workstation_id" uuid REFERENCES "workstation_profiles"("id") ON DELETE RESTRICT,
  "chair_id" uuid REFERENCES "chairs"("id") ON DELETE RESTRICT,
  "vendor_preset" varchar(48) NOT NULL DEFAULT 'generic',
  "display_name" varchar(160) NOT NULL,
  "local_folder_path" text NOT NULL,
  "include_subfolders" boolean NOT NULL DEFAULT true,
  "auto_attach_policy" varchar(40) NOT NULL DEFAULT 'chair_and_confidence',
  "is_active" boolean NOT NULL DEFAULT true,
  "last_scan_at" timestamp with time zone,
  "last_event_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "chk_imaging_watch_folders_policy"
    CHECK ("auto_attach_policy" IN ('confidence_92_plus', 'chair_and_confidence', 'always_inbox_review'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_imaging_watch_folders_org_clinic_active"
  ON "imaging_watch_folders" ("organization_id", "clinic_id", "is_active");--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_imaging_watch_folders_ws_path"
  ON "imaging_watch_folders" ("organization_id", "clinic_id", COALESCE("workstation_id", '00000000-0000-0000-0000-000000000000'::uuid), lower("local_folder_path"));--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "imaging_ingest_fingerprints" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "sha256" varchar(64) NOT NULL,
  "study_instance_uid" text,
  "source_kind" varchar(32) NOT NULL,
  "original_file_name" text NOT NULL,
  "file_size_bytes" bigint NOT NULL DEFAULT 0,
  "imaging_study_id" uuid REFERENCES "imaging_studies"("id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_imaging_ingest_fp_org_sha256"
    UNIQUE ("organization_id", "sha256"),
  CONSTRAINT "chk_imaging_ingest_fp_size_nonneg"
    CHECK ("file_size_bytes" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_imaging_ingest_fp_org_clinic_study_uid"
  ON "imaging_ingest_fingerprints" ("organization_id", "clinic_id", "study_instance_uid");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "unmatched_imaging_inbox" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "watch_folder_id" uuid REFERENCES "imaging_watch_folders"("id") ON DELETE RESTRICT,
  "imaging_study_id" uuid REFERENCES "imaging_studies"("id") ON DELETE RESTRICT,
  "source_kind" varchar(32) NOT NULL,
  "vendor_preset" varchar(48) NOT NULL DEFAULT 'generic',
  "modality" varchar(24) NOT NULL DEFAULT 'UNKNOWN',
  "original_file_name" text NOT NULL,
  "staged_storage_path" text NOT NULL,
  "preview_thumb_path" text,
  "file_size_bytes" bigint NOT NULL DEFAULT 0,
  "sha256" varchar(64) NOT NULL,
  "study_instance_uid" text,
  "parsed_full_name" text,
  "parsed_birth_date" date,
  "parsed_chart_number" text,
  "parsed_tooth_code" varchar(16),
  "parsed_hints_jsonb" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "candidates_jsonb" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "confidence_score" integer NOT NULL DEFAULT 0,
  "detected_chair_id" uuid REFERENCES "chairs"("id") ON DELETE RESTRICT,
  "detected_doctor_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "detected_visit_id" uuid REFERENCES "visits"("id") ON DELETE RESTRICT,
  "assigned_role" varchar(40) NOT NULL DEFAULT 'senior_admin',
  "status" varchar(24) NOT NULL DEFAULT 'unmatched',
  "bound_patient_id" uuid REFERENCES "patients"("id") ON DELETE RESTRICT,
  "resolved_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "resolved_at" timestamp with time zone,
  "dismiss_reason" text,
  "escalated_at" timestamp with time zone,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_unmatched_imaging_org_sha256"
    UNIQUE ("organization_id", "sha256"),
  CONSTRAINT "chk_unmatched_imaging_source"
    CHECK ("source_kind" IN ('watch_folder', 'dicom_cstore', 'dicomweb_stow', 'rvg_sensor', 'usb_media', 'archive_upload')),
  CONSTRAINT "chk_unmatched_imaging_status"
    CHECK ("status" IN ('pending_review', 'unmatched', 'bound', 'dismissed', 'expired')),
  CONSTRAINT "chk_unmatched_imaging_confidence"
    CHECK ("confidence_score" >= 0 AND "confidence_score" <= 100)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_unmatched_imaging_org_clinic_status_captured"
  ON "unmatched_imaging_inbox" ("organization_id", "clinic_id", "status", "captured_at" DESC);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_unmatched_imaging_org_doctor_status"
  ON "unmatched_imaging_inbox" ("organization_id", "detected_doctor_id", "status");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_patients_org_fullname_trgm"
  ON "patients" USING gin ("organization_id", lower("full_name") gin_trgm_ops);--> statement-breakpoint

DO $$
DECLARE
  tbl text;
  pol text;
  tables_list text[] := ARRAY[
    'imaging_watch_folders',
    'imaging_ingest_fingerprints',
    'unmatched_imaging_inbox'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables_list LOOP
    EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
    pol := tbl || '_tenant_isolation';
    EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', pol, tbl);
    EXECUTE format(
      'CREATE POLICY %I ON "public".%I ' ||
      'USING ("organization_id" = (SELECT CASE ' ||
      'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
      'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END)) ' ||
      'WITH CHECK ("organization_id" = (SELECT CASE ' ||
      'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
      'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END))',
      pol,
      tbl
    );
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public".%I TO dente_rls_tester', tbl);
    END IF;
  END LOOP;
END $$;
```

---
## 2. Контур Б — Богатейший Ролевой Центр Задач Клиники (`Clinical & Operational Action Inbox`)

### 2.1. Базовая философия (Anti-Spam, Auto-Resolve & End-of-Shift Sweep)

1. **Единый источник задач вместо разрозненных списков:** сейчас `ShiftTodoListSection`, `ShiftIntelligenceRoleQueuesGrid`, `proactive_clinical_alerts`, `emrSaviorDaemon` и `communication_tasks` живут раздельно. Новый **`ActionTaskMaterializer`** (`apps/api/src/services/tasks/actionTaskMaterializer.ts`) агрегирует факты из PG18 и материализует их в таблицу `clinical_ops_tasks` (`DDL 0373`).
2. **Детерминированный Auto-Resolve (`0` ручной кликомании):**
   - Как только врач заполнил и сохранил/подписал дневник визита → задача `UNFILLED_VISIT_DIARY` **автоматически переводится в `status = 'auto_resolved'` (`resolved_reason = 'visit_diary_filled'`)** и мгновенно исчезает из списка!
   - Как только зуб 36 переведён в `tooth_states` (или привязана пломба/удаление/коронка в формуле) → задача `MISSING_TOOTH_CHART_UPDATE` **авто-закрывается сама**.
   - Как только снимок из `unmatched_imaging_inbox` привязан к пациенту → `UNMATCHED_IMAGING` **авто-закрывается сама**.
   - Как только выставлен и оплачен счёт за завершённый приём → `UNBILLED_COMPLETED_VISIT` **авто-закрывается сама**.
   - Триггер пересчёта: (а) быстрый инкрементальный хук на событиях `visit.saved`, `odontogram.updated`, `imaging.bound`, `invoice.created`, `payment.completed`, `lab_order.updated`, `treatment_plan.approved` (через `onTenantTxCommit` → фоновая лёгкая ревалидация пациента/визита); (б) полный проход **End-of-Shift Sweep** (за 45 мин до закрытия смены клиники/врача, по кнопке «Подвести итог смены» и по крону `20:30` / `21:00` в `clinicTimezone`).
3. **Защита `8e` (Ноль блокирующих модалок) и Anti-Nanny:**
   - Врач **может** уйти и закрыть рабочий день в любой момент, даже с открытыми хвостами — система мягко показывает «Итог смены» и при пропуске переносит задачи в утреннюю сводку (или эскалирует главврачу после заданного SLA, например `> 24ч`).
   - Если все дела по роли закрыты — экран показывает **`0px` шума** (или одну спокойную строку «На смене всё закрыто» в конце дня), никаких искусственных алертов ради заполнения места!
4. **Живой уважительный клинический язык (0% грубости и дев-жаргона в UI):**
   - Никаких `043/у`, `804н`, `54-ФЗ`, `UUID`, `API`, `ReAct`, `1 клик` в интерфейсе.
   - Вместо грубых черновых фраз — чёткий, живой, деловой русский язык, бьющий точно в проблему:
     - *«Медкарта приёма не заполнена — Иванов И.П. (14:00)»* → `[Заполнить дневник]`
     - *«Отметьте зуб 36 в формуле — в счёте есть лечение кариеса, в схеме зуб чистый»* → `[Открыть зуб 36]`
     - *«Снимок КТ ждёт привязки (Иванов_1985.zip, 3D, 15:20)»* → `[Привязать к пациенту]`
     - *«План лечения на 84 500 ₽ не согласован уже 4 дня — Петрова А.С.»* → `[Согласовать план]`
     - *«Приём завершён без счёта — Сидоров К.М. (11:30, врач Орлов)»* → `[Выставить счёт]`

---

### 2.2. Полный каталог задач (12 ролей `rbacMatrix.ts` + суверенитет `solo_doctor`)

> **Жёсткое правило изоляции (`8n`):** в `solo_doctor` (`clinicMode === 'solo_doctor'`) все задачи корпоративных ролей (`curator`, `marketer`, `call_center_operator`, `dental_technician`, чужие врачи, сеть филиалов) физически **не генерируются и не рендерятся (`0px`)**. Соло-врач видит чистый 5-пунктовый объединённый чеклист дня + «Хвосты перед уходом» (карта, зубы, снимки, оплата, записи на завтра).

#### А. Врач-клиницист (`doctor`)
| `task_code` | Фаза (`visibility_phase`) | Точный SQL/фактический детектор (PG18) | Условие авто-резолва | 1-тап действие в UI |
|---|---|---|---|---|
| `UNFILLED_VISIT_DIARY` | `realtime` + `end_of_shift` | `appointments.status IN ('completed','in_chair')` (или `visits.created_at` сегодня) и `visits.status = 'draft'` ИЛИ пустые `complaint`/`diagnosis`/`doctor_summary` И нет непустого `visit_diaries.content` | `visits.status = 'signed'` ИЛИ заполнены жалоба/диагноз/лечение в дневнике | `open_visit_diary` (сразу открыть дневник + предсобранный голосовой/текстовый черновик) |
| `MISSING_TOOTH_CHART_UPDATE` | `realtime` + `end_of_shift` | В `treatment_items` / `invoice_items` / подписанном `visit_diaries.diagnosis_tooth` за последние 24ч есть лечение по зубу `X` (кариес/пульпит/пломба/удаление/имплант/коронка), а в `tooth_states` для `(patient_id, tooth_number = X)` по-прежнему `state = 'healthy'` или нет записи в `tooth_state_history` за день визита | В `tooth_states` / `tooth_state_history` по зубу `X` зафиксировано изменение | `open_odontogram_tooth` (открыть формулу сразу с выделенным зубом `X` и предложенным статусом) |
| `UNMATCHED_IMAGING_FOR_DOCTOR` | `realtime` + `end_of_shift` | Запись в `unmatched_imaging_inbox` (`status IN ('pending_review','unmatched')`) с `detected_doctor_id = user.id` или снятая в `chair_id` во время его смены сегодня | `unmatched_imaging_inbox.status IN ('bound','dismissed')` | `open_imaging_bind_drawer` (превью + 1-тап выбор пациента) |
| `UNAPPROVED_TREATMENT_PLAN` | `end_of_shift` | В `treatment_plans` (`doctor_id = user.id`) есть план со статусом `'Draft'` / `'Proposed'` и `total_price_kopecks > 0` старше 24ч, без записи на следующий этап | План переведён в `'Approved'` / `'InProgress'` / `'Declined'` | `open_treatment_plan` |
| `MISSING_INFORMED_CONSENT` | `realtime` | Запланирован (сегодня/завтра) или проведён инвазивный приём (удаление, имплантация, эндодонтия), но в `documents` нет подписанного `informed_consent` на текущий план/этап | Подписан или загружен ИДС | `open_documents_consent` |
| `DIARY_COSIGN_OR_LAB_REVIEW` | `realtime` | Входящий запрос со-подписи (`visits.co_signed_by_user_id` / `H-38`) ИЛИ наряд `lab_orders` в статусе `fitting` / `ready_for_doctor_check` (утвердить оттенок/CAD) | Со-подпись поставлена / статус наряда обновлён | `open_cosign_or_lab` |
| `POST_OP_CONTROL_CALL` | `end_of_shift` | Завершено сложное удаление / имплантация / приём по острой боли сегодня → напоминание проконтролировать самочувствие завтра | Создана заметка контроля или закрыта коммуникация | `open_post_op_note` |

#### Б. Администратор и Регистратор (`senior_admin`, `registrar`)
| `task_code` | Фаза | Точный детектор (PG18) | Условие авто-резолва | 1-тап действие в UI |
|---|---|---|---|---|
| `UNBILLED_COMPLETED_VISIT` | `realtime` + `end_of_shift` | `appointments.status = 'completed'` (кроме бесплатных контрольных/осмотров по прайсу 0 ₽ или гарантии), но за этот визит нет `patient_invoices` и нет `payments` (`estimated_revenue_kopecks > 0` из назначенных позиций/среднего чека) | Создан счёт / оплата или отметка «Бесплатный осмотр» | `open_visit_billing` |
| `UNCONFIRMED_TOMORROW_APPTS` | `realtime` + `end_of_shift` | Приёмы на завтра в статусе `planned` без подтверждения (`communication_tasks` / отметки звонка/SMS) | Статус изменён на `confirmed` или отправлено подтверждение | `open_confirm_queue` (пакетная отправка / обзвон) |
| `UNMATCHED_IMAGING_RECEPTION` | `realtime` | Все входящие в `unmatched_imaging_inbox` (`watch_folder` / USB / `Downloads` / `Telegram`) со статусом `unmatched` или `pending_review` | Привязано к пациенту или отклонено | `open_imaging_bind_drawer` |
| `LAB_ORDER_ARRIVED_BOOK_PATIENT` | `realtime` | `lab_orders.status IN ('received','ready_in_clinic')`, но у пациента нет будущей записи на примерку/установку (`fitting_appointment_id IS NULL`) | Создана запись и заполнено `fitting_appointment_id` | `book_lab_fitting` |
| `PATIENT_DATA_COMPLIANCE_GAP` | `realtime` | У пациента сегодняшнего/завтрашнего визита нет телефона ИЛИ отсутствует отдельное согласие на ПДн (420-ФЗ) ИЛИ стоит флаг отказа от СНИЛС без распечатанного отказа ЕГИСЗ | Телефон/согласие/отказ зафиксированы | `open_patient_compliance` |
| `CASH_SHIFT_OR_REFUND_TAIL` | `end_of_shift` | Открытая кассовая смена приближается к 23ч (54-ФЗ таймер из `08F` §4.1) или есть необработанный запрос возврата | Закрыта смена / оформлен возврат | `open_cash_shift_close` |
| `SCHEDULE_GAP_WAITLIST_FILL` | `realtime` | На завтра в сетке есть окно `>= 60` мин при наличии подходящих пациентов в листе ожидания | Слот занят или помечен | `open_waitlist_picker` |

#### В. Куратор лечения (`curator` — `0px` в `solo_doctor`!)
| `task_code` | Фаза | Точный детектор (PG18) | Условие авто-резолва | 1-тап действие |
|---|---|---|---|---|
| `CURATOR_HIGH_VALUE_PLAN_STALLED` | `realtime` | `treatment_plans.total_price_kopecks >= 5000000` (от 50 000 ₽) без записи на лечение `> 5` дней | Создана запись или зафиксирован контакт куратора | `open_curator_followup` |
| `CURATOR_DECLINED_PLAN_ALTERNATIVE` | `realtime` | Отказ от основного плана при отсутствии сохранённой альтернативы («Эконом/Оптимум») | Создана альтернатива / закрыто возражение | `open_plan_alternatives` |

#### Г. Ассистент и Старшая медсестра (`assistant`, `senior_nurse`)
| `task_code` | Фаза | Точный детектор (PG18) | Условие авто-резолва | 1-тап действие |
|---|---|---|---|---|
| `CHAIR_PREP_NEXT_VISIT` | `realtime` | Через `<= 45` мин приём с имплантацией/ортопедией — проверить наличие наряда ЗТЛ и снимков | Подготовка отмечена / наряд в клинике | `mark_chair_prepared` |
| `SANPIN_AUTOCLAVE_OR_STOCK_BATCH` | `end_of_shift` | Открытый суточный пакетный журнал автоклавирования или критичный остаток позиции в локации `MAIN` (только бэк-офис, **0 блокировок у кресла 8v!**) | Закрыт пакетный журнал / оформлен заказ | `open_sanpin_batch` |

#### Д. Руководитель и Главврач (`owner`, `head_doctor`)
| `task_code` | Фаза | Точный детектор (PG18) | Условие авто-резолва | 1-тап действие |
|---|---|---|---|---|
| `OVERDUE_UNSIGNED_EMR_ESCALATION` | `escalated` | Неподписанные/пустые карты врачей старше `24ч` (warning) / `48ч` (critical — риск проверок РЗН и судов!) — группируется по врачу, без спама 100 строк | Врач подписал карту | `open_overdue_emr_table` |
| `ORPHAN_IMAGING_ESCALATION_24H` | `escalated` | Записи в `unmatched_imaging_inbox`, не привязанные `> 24ч` | Привязано / отклонено | `open_imaging_bind_drawer` |
| `REVENUE_LEAKAGE_ANOMALY` | `end_of_shift` | Завершённые приёмы без счёта `> 12ч`, несогласованные скидки `> 15%`, или возвраты за смену (`sum(estimated_revenue_kopecks)`) | Разобрано / счёт выставлен / подтверждено | `open_revenue_audit` |
| `REGULATORY_OR_LOAD_RISK` | `realtime` | Просроченные отправки ЕГИСЗ `> 1` раб. дня, ошибки МДЛП, загрузка кресел на следующую неделю `< 60%` | Устранено в контуре | `open_ops_drilldown` |

#### Е. Специализированные роли (`accountant`, `call_center_operator`, `marketer`, `dental_technician`)
- **`accountant`:** расхождения эквайринга, непривязанные банковские выписки, незакрытые ЗП-ведомости, просрочки налогового календаря.
- **`call_center_operator`:** пропущенные входящие звонки, новые лиды без ответа `> 15` мин, подтверждение записей и обзвон листа ожидания.
- **`marketer`:** кампании с просевшим ROI, запросы отзывов после успешного лечения (при наличии согласия 41-ФЗ).
- **`dental_technician`:** новые наряды ЗТЛ в статусе `sent`, просрочки сроков сдачи `< 24ч`, замечания врача по примерке.

---

### 2.3. Контракты TypeScript & Zod (Контур Б)

```ts
// packages/shared/src/tasks/clinicalOpsTasksContracts.ts
import { z } from "zod";
import { granularStaffRoleSchema } from "../security/rbacMatrix.js";

export const clinicalOpsTaskDomainSchema = z.enum([
  "emr_diary",
  "odontogram_sync",
  "radiology_inbox",
  "treatment_plan",
  "documents_legal",
  "billing_leakage",
  "schedule_waitlist",
  "lab_ztl",
  "curator_funnel",
  "sanpin_inventory",
  "executive_audit",
  "communications",
]);

export const clinicalOpsTaskPrioritySchema = z.enum(["urgent", "important", "normal"]);
export const clinicalOpsTaskPhaseSchema = z.enum(["realtime", "end_of_shift", "escalated"]);
export const clinicalOpsTaskStatusSchema = z.enum([
  "open",
  "snoozed",
  "auto_resolved",
  "manual_done",
  "dismissed",
]);

export const clinicalOpsTaskSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  clinicId: z.string().uuid(),
  taskCode: z.string().min(1).max(64),
  domain: clinicalOpsTaskDomainSchema,
  targetRole: granularStaffRoleSchema,
  assigneeUserId: z.string().uuid().nullable(),
  patientId: z.string().uuid().nullable(),
  patientFullName: z.string().nullable(),
  visitId: z.string().uuid().nullable(),
  appointmentId: z.string().uuid().nullable(),
  unmatchedInboxId: z.string().uuid().nullable(),
  toothCode: z.string().nullable(),
  title: z.string().min(1).max(200),
  detail: z.string().max(600),
  priority: clinicalOpsTaskPrioritySchema,
  visibilityPhase: clinicalOpsTaskPhaseSchema,
  status: clinicalOpsTaskStatusSchema,
  estimatedRevenueKopecks: z.number().int().nonnegative(),
  actionKind: z.string().min(1).max(64),
  actionLabel: z.string().min(1).max(64),
  actionPayload: z.record(z.unknown()),
  dueAt: z.string().datetime().nullable(),
  snoozedUntil: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});

export const endOfShiftSweepResponseSchema = z.object({
  clinicId: z.string().uuid(),
  shiftDateYmd: z.string(),
  isSoloDoctorMode: z.boolean(),
  openTotalCount: z.number().int().nonnegative(),
  urgentCount: z.number().int().nonnegative(),
  estimatedAtRiskKopecks: z.number().int().nonnegative(),
  canCloseShiftWithoutBlocking: z.literal(true), // Mandate 8e: always true!
  tasks: z.array(clinicalOpsTaskSchema),
  roleCounters: z.array(
    z.object({
      role: granularStaffRoleSchema,
      roleTitle: z.string(),
      openCount: z.number().int().nonnegative(),
      urgentCount: z.number().int().nonnegative(),
    }),
  ),
});
```

### 2.4. Миграция PG18 `DDL 0373`: `0373_clinical_ops_tasks_and_shift_sweep.sql`

```sql
-- Wave W67 (H-48, DDL 0373): Clinical & Operational Action Inbox + Routing & Escalation Rules.
-- Idempotent PG18 DDL with uuidv7(), BIGINT *kopecks, ON DELETE RESTRICT, and ENABLE + FORCE RLS (initPlan).

CREATE TABLE IF NOT EXISTS "clinic_task_routing_rules" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "task_code" varchar(64) NOT NULL,
  "primary_role" varchar(40) NOT NULL,
  "secondary_role" varchar(40),
  "show_in_realtime" boolean NOT NULL DEFAULT true,
  "show_in_shift_sweep" boolean NOT NULL DEFAULT true,
  "escalate_after_hours" integer NOT NULL DEFAULT 24,
  "escalate_to_role" varchar(40) DEFAULT 'head_doctor',
  "is_enabled" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_clinic_task_routing_org_clinic_code"
    UNIQUE ("organization_id", "clinic_id", "task_code"),
  CONSTRAINT "chk_clinic_task_routing_escalate_hours"
    CHECK ("escalate_after_hours" >= 1 AND "escalate_after_hours" <= 720)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinic_task_routing_org_clinic"
  ON "clinic_task_routing_rules" ("organization_id", "clinic_id", "is_enabled");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "clinical_ops_tasks" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE RESTRICT,
  "dedupe_key" varchar(180) NOT NULL,
  "task_code" varchar(64) NOT NULL,
  "domain" varchar(40) NOT NULL,
  "target_role" varchar(40) NOT NULL,
  "assignee_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "patient_id" uuid REFERENCES "patients"("id") ON DELETE RESTRICT,
  "visit_id" uuid REFERENCES "visits"("id") ON DELETE RESTRICT,
  "appointment_id" uuid REFERENCES "appointments"("id") ON DELETE RESTRICT,
  "imaging_study_id" uuid REFERENCES "imaging_studies"("id") ON DELETE RESTRICT,
  "unmatched_inbox_id" uuid REFERENCES "unmatched_imaging_inbox"("id") ON DELETE RESTRICT,
  "treatment_plan_id" uuid REFERENCES "treatment_plans"("id") ON DELETE RESTRICT,
  "lab_order_id" uuid REFERENCES "lab_orders"("id") ON DELETE RESTRICT,
  "tooth_code" varchar(16),
  "title" varchar(220) NOT NULL,
  "detail" text NOT NULL DEFAULT '',
  "priority" varchar(16) NOT NULL DEFAULT 'important',
  "visibility_phase" varchar(20) NOT NULL DEFAULT 'realtime',
  "status" varchar(24) NOT NULL DEFAULT 'open',
  "estimated_revenue_kopecks" bigint NOT NULL DEFAULT 0,
  "action_kind" varchar(64) NOT NULL,
  "action_label" varchar(64) NOT NULL,
  "action_payload_jsonb" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "due_at" timestamp with time zone,
  "snoozed_until" timestamp with time zone,
  "escalated_to_role" varchar(40),
  "escalated_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  "resolved_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "resolved_reason" varchar(80),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_clinical_ops_tasks_org_dedupe"
    UNIQUE ("organization_id", "dedupe_key"),
  CONSTRAINT "chk_clinical_ops_tasks_priority"
    CHECK ("priority" IN ('urgent', 'important', 'normal')),
  CONSTRAINT "chk_clinical_ops_tasks_phase"
    CHECK ("visibility_phase" IN ('realtime', 'end_of_shift', 'escalated')),
  CONSTRAINT "chk_clinical_ops_tasks_status"
    CHECK ("status" IN ('open', 'snoozed', 'auto_resolved', 'manual_done', 'dismissed')),
  CONSTRAINT "chk_clinical_ops_tasks_revenue_nonneg"
    CHECK ("estimated_revenue_kopecks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinical_ops_tasks_org_clinic_role_status"
  ON "clinical_ops_tasks" ("organization_id", "clinic_id", "target_role", "status", "priority");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinical_ops_tasks_org_assignee_status"
  ON "clinical_ops_tasks" ("organization_id", "assignee_user_id", "status", "due_at");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_clinical_ops_tasks_org_patient"
  ON "clinical_ops_tasks" ("organization_id", "patient_id", "status");--> statement-breakpoint

DO $$
DECLARE
  tbl text;
  pol text;
  tables_list text[] := ARRAY[
    'clinic_task_routing_rules',
    'clinical_ops_tasks'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables_list LOOP
    EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
    pol := tbl || '_tenant_isolation';
    EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', pol, tbl);
    EXECUTE format(
      'CREATE POLICY %I ON "public".%I ' ||
      'USING ("organization_id" = (SELECT CASE ' ||
      'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
      'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END)) ' ||
      'WITH CHECK ("organization_id" = (SELECT CASE ' ||
      'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
      'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END))',
      pol,
      tbl
    );
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public".%I TO dente_rls_tester', tbl);
    END IF;
  END LOOP;
END $$;
```

---

## 3. UI/UX и Поэкранные Сценарии (`PC 1440×900` + `Mobile 390×844` Apple HIG)

### 3.1. Общие правила интерфейса (8e, 8al, 8am, 8zg)
1. **Запрет дев-жаргона и спама:** на экране нет слов `UUID`, `API`, `SHA-256`, `Watch Folder daemon`, `ReAct`, `043/у`, `804н`, `54-ФЗ`, `1 клик`. В настройках оборудования — спокойный заголовок **«Папки рентгена и КТ»**; в центре задач — **«Задачи смены»** / **«Итог смены»**.
2. **Иерархия кнопок:** ровно 1 залитая Primary CTA `#0d9488` на экран/модалку; все кнопки в строках списка задач и снимков («Открыть дневник», «Отметить зуб 36», «Привязать», «Назначить») — строго Secondary (`var(--paper)` / `rgba(255,255,255,0.05)` + `var(--line)`), без зелёных/синих заборов.
3. **Защита от перегруза 1-го слоя:**
   - В `ShiftDesktopRightColumn` (`ShiftTodoListSection`) по умолчанию показывается компактный Segmented-переключатель: `[ Мои сейчас (N) | Итог смены (M) | Неразобранные КТ (K) ]`.
   - Если `N + M + K === 0` — спокойная 1-строчная карточка «Все приёмы, формулы, снимки и оплаты закрыты» (`0px` шума).
   - На мобильных (`<= 768px`): `BottomSheetSurface` (`rounded-t-[24px]`, тач-цели `>= 44×44px`, `0px` горизонтального скролла), без обрезания названий кнопок и чипов.

### 3.2. Поток «Нераспознанные снимки» (`UnmatchedRadiologyInboxModal` — апгрейд `DicomImportManagerModal`)
- **Единое окно без дублей:** дорабатывается существующий `DicomImportManagerModal.tsx` (не создаётся второй `Modal2`!), который переходит на `/api/imaging/inbox`.
- **Darkroom-превью:** зона предпросмотра среза КТ / RVG / ОПТГ в спокойном тёмном негатоскопе (`#0b1116`), правая панель (>= 360px) — подсказка из имени/DICOM (`Иванов И., 12.04.1985`, `Кресло №2, 14:20`), список 1–3 лучших кандидатов с кнопкой **«Привязать к Иванову И.И.»** (Secondary), поиском по картотеке и кнопкой **«Создать нового пациента»** (открывает предзаполненную форму, без авто-мусора в БД!).
- **Пакетное действие:** при выборе 3–10 прицельных RVG-снимков одного пациента из папки — кнопка **«Привязать пачкой к пациенту»** под единый визит.

### 3.3. Поток «Итог смены» (`EndOfShiftSweepDrawer` / встроенный вид в `#shift`)
- **Для Врача перед уходом:** кнопка **«Подвести итог смены»** в шапке смены (или мягкий бейдж в конце рабочего дня) раскрывает 3 сгруппированные секции:
  1. **Медкарты и зубы** (*«Не заполнена карта: Иванов И.П.»*, *«Зуб 36 не отмечен в формуле»*) — клик переводит прямо на вкладку визита/зуба с предзаполненным черновиком.
  2. **Снимки без пациента** — inline-привязка к пациентам сегодняшних приёмов без выхода со страницы!
  3. **Согласования и документы** — неподписанные планы, запросы со-подписи, ИДС.
  - В футере — **«Закрыть смену и выйти»** (НИКОГДА не `disabled`! Если остались хвосты, спокойный текст: *«2 незакрытых дела останутся в утреннем списке»*).
- **Для Соло-врача (`solo_doctor`):** все его клинические дела + кассовые хвосты + напоминания на завтра в одном 5-пунктовом списке без вкладок ролей и корпоративных очередей.
- **Для Администратора / Руководителя:** группировка по доменам («Неоплаченные приёмы — 14 200 ₽», «Подтвердить на завтра — 7 визитов», «Просроченные карты врачей >24ч — таблица по врачам», «Работы ЗТЛ в клинике — 2»).

---

## 4. Матрица Рисков, Безопасность, 4 ГБ ОЗУ и План 6Г-Тестов

| Риск / Вектор атаки | Митигация в архитектуре `08P` |
|---|---|
| **Ошибочная привязка КТ к тёзке (152-ФЗ / врачебная ошибка!)** | Жёсткий порог `>= 92%` для автопривязки; штраф `-45` (cap `50%`) при конфликте года рождения; при наличии второго похожего кандидата с отрывом `< 8` — принудительный `CANDIDATE_MATCH`; при несовпадении имени файла с пациентом в кресле — запрет автопривязки. |
| **Мусорные дубли пациентов от неизвестных архивов** | Полный запрет `autoCreateDraftIfNotFound: true` в авто-демоне и STOW-RS; неизвестные уходят строго в `unmatched_imaging_inbox`. |
| **OOM / зависание на 4 ГБ ОЗУ и 5400 RPM HDD (архивы `.zip`/`.7z`/`.rar` 500+ МБ)** | 2-проходная проверка стабильности `400ms × 2` + `fs.open`; потоковые `yauzl` / `7zip-bin` / `node-unrar-js` (`concurrency = 1`); чтение только `256 КБ` заголовка; жёсткий лимит распаковки `1024 МБ` и блокировка Zip-Slip (`..`) + `.exe/.bat/.ps1`. |
| **Path Traversal / UNC / SSRF через Watch Folder** | Переиспользование `isSafeHotFolderPath` + `resolveRealHotFolderTarget` из `hardware.ts:234-315` (запрет `\\server\share`, системных папок, symlink escape через `fs.lstat`). |
| **Удержание PG TX на парсинге файлов/архивов (`MINE-36`)** | Дисковый I/O, хэширование и парсинг заголовков выполняются **строго вне PG-транзакции**; короткая `READ ONLY` TX только для поиска кандидатов (`pg_trgm LIMIT 30`) и короткая `READ WRITE` TX для записи результата. |
| **Утечка ПДн между тенантами / ролями (`BOLA`, `8n`)** | Во всех новых таблицах (`0372–0373`) `organization_id` + `clinic_id` с `ON DELETE RESTRICT` + `ENABLE/FORCE RLS` (`initPlan`). Задачи финансов/P&L и чужих врачей скрываются и на API, и в UI (`0px` в `solo_doctor`). |
| **Спам задачами / дублирование уведомлений** | Детерминированный `UNIQUE (organization_id, dedupe_key)` в `clinical_ops_tasks` + авто-перевод в `auto_resolved` при закрытии первопричины + группировка просрочек старше 24ч для главврача по врачам. |

### Обязательный набор 6Г-тестов при реализации `H-47` и `H-48`
1. **`H-47` (`apps/api/src/services/imaging/__tests__/autoIngestAndMatcher6G.test.ts` + PG18):**
   - Парсинг имён `Иванов_Иван_1985-04-12.zip`, `Ivanov I.I. 12.04.1985 CBCT.7z`, `Archive_01.rar`, `Пациент 1` (подтверждение `isGenericPlaceholderName = true`).
   - Тест `MatchConfidenceEngine`: (а) точный UUID/номер карты → `AUTO_ATTACH (100)`; (б) два полных тёзки с разными ДР → правильный `AUTO_ATTACH`; (в) два тёзки без ДР → `CANDIDATE_MATCH`; (г) совпадение ФИО, но год рождения отличается (`1985` vs `1960`) → штраф и блок автопривязки; (д) активный визит в `chair_id` при пустом имени файла → `AUTO_ATTACH`, а при чужом имени файла → конфликт `CANDIDATE_MATCH`.
   - Тест безопасности: архив с `../../evil.exe` и Zip-Bomb лимитом отвергается, symlink на диске пропускается, SHA-256 дубликат дедуплицируется без повторной записи, `FORCE RLS` изолирует `unmatched_imaging_inbox` между двумя `organization_id`.
2. **`H-48` (`apps/api/src/services/tasks/__tests__/clinicalOpsTasks6G.test.ts` + Web UI test + 4-State PNG):**
   - Сценарий End-of-Shift Auto-Resolve в живом PG18: (1) визит `completed` без дневника → создаётся `UNFILLED_VISIT_DIARY`; врач сохраняет дневник → задача сама становится `auto_resolved`; (2) в счёте/плане есть лечение зуба `36`, а `tooth_states` для зуба `36` = `healthy` → создаётся `MISSING_TOOTH_CHART_UPDATE`; врач обновляет зуб `36` в одонтограмме → задача сама закрывается!
   - Сценарий RBAC + `solo_doctor`: для `doctor` не возвращаются кассовые/P&L задачи и чужие пациенты; для `solo_doctor` `curator`-задачи отсутствуют; закрытие смены всегда разрешено (`canCloseShiftWithoutBlocking === true`).
   - UI `4-State PNG` (`1440×900` & `390×844` Light/Dark + Darkroom для превью КТ) для `ShiftTodoListSection` / `EndOfShiftSweep` и `DicomImportManagerModal` + `2× flash`-критик `ACCEPT`.
