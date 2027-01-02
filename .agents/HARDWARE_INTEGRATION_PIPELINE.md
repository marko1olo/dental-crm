# ПЛАН И РУКОВОДСТВО ПО ВНЕДРЕНИЮ 3D-СКАНЕРОВ RUNYES И ВИЗИОГРАФОВ XVSENSOR В DENTE CRM

> **Срез `2027-01-02` (`HEAD = 3d9be9f536`, `DocsSync-Wave60` — `Batch619` `3d9be9f536` ✅: `Audit59-RO A59-02/A59-05` ЗАКРЫТЫ):**
> - **✅ В `HEAD = 3d9be9f536` (`Batch619`, `14` ф., `98/98 PASS`, `11/11 mut KILLED`):** закрыты **`A59-02`** (`imagingExchangeProtocols.cjs` / `ipcHandlers.cjs` / `ipcSchemas.cjs`: `0` `NODE_ENV`, `0` `.passthrough()`, защита SLIDA/VDDS/CLI путей, allowlist `.exe`/вывода) и **`A59-05`** (`denteHwAgentServer.cjs`: allowlist портов/принтеров для `/api/hw/print-label`). *(Попутно из `Batch619`: `electron/__tests__/desktopControlR4aRedTeam.test.mjs:96` / `win32DesktopWorker.cjs` → `Batch626`.)*
>
> *Предыдущий срез `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B564` `b9c3706c6b` ✅, `B565` `9e3d120ea6` ✅, `B572` `663ac1bdd8` ✅, `B575` `f035f0fa28` ✅):*
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B565` (`9e3d120ea6`, `18/18 DICOM, 12/12 mut`)** — `A-ASSOCIATE-RQ`/`P-DATA-TF` auth + orphan cleanup, MWL `orderBy(startsAt,id)`, rebind idempotency + non-zip cleanup, проба до `5` кандидатов архива, `ISO_IR 144` в анонимайзере; **`B564` (`b9c3706c6b`, `12/12 mut`)** — связаны `cbctMemoryPurge ↔ dicomStowUploader`, фикс `useCtSelector` URL handoff/modality; **`B572` (`663ac1bdd8`)** — гидратация `getDigitalPlan` в `CbctV33dDigitalLabPanel.tsx:123` (`reqSeqRef` + Error/Retry; `radiology3dApiClient` = `6` прод-ф. / `9/9` вызовов!); **`B575` (`f035f0fa28`, `59/59, 16/16 mut`)** — Electron hardening (pipe 4KB, `PRINT_CSP_META`, `allowPna`, GS1 `0x1D`, `print-label` host guard, KKT fail-closed, vault 64-hex, win32 ROI/ReparsePoint/MouseBtn, `[::1]`/lstat/PID).
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Wave56`):** `dicom_ae_routes` (`apps/api/src/db/schema/hardware.ts:82-122`) без колонки `allowedIps` — ранний check `scpServerEngine.ts:769,813,994,1155` по `this.mwlAllowedIps` легитимен.
> - **🔴 Открыто (`Wave56`):** `ToothDrawerRvgAccordion.tsx:101` (ждёт multipart в `POST /api/imaging/studies`); `electron/main.cjs:1277-1281` (darwin stop); `B580` (`CtSelectorDownloadsSection:86`, `ScannerViewCockpit.test.tsx:35`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 67e8dad8bb`, `DocsSync-Wave51` — `B512`, `B514`, `B517` ✅ + `Audit35/36-RO`):*
> - **✅ Закрыто в `Wave51`:** **`B512` (`9fa3b09466`, `8/8 mut`):** сверка г.р. на `chartNumber`/UUID, `xray_scans.id=studyId`, `resolveUnmatchedImagingTaskInTx` на `3` путях, advisory locks + `onConflictDoNothing`, streaming sha256 UID + `DICM`, `BoundedTtlMap` retry/backoff + `activeChairId`, STOW exclusive atomic write; **`B514` (`9994431d1e`, `9/9 mut`):** `organizationId` во всех `6/6` облачных адаптерах + Komtet `webhookUrlForVerify`, Сбер per-org `circuitKey`; **`B517` (`21fa6dec80`, `9/9 mut`):** разделение `hwToken` vs opt-in `osControlToken`, `closeAllConnections`, IPv6/printer validation, `win32DesktopWorker` `try/finally`/`SendInput`/tmp-PNG/`CloseDesktop`/mutex, `osControlBridge` PID guard & ротация.
> - **🔴 Открыто (`Audit36-RO` + `Audit35-RO`):** **`twainWiaScannerBridge.cjs:592-614`** (фейк `connected: true` для `.ds` и папок ПО), **`printerAndSerialBridge.cjs:309-313,365-374,477` + `ipcSchemas.cjs`** (CSS/HTML injection `widthMm`/`pageSize`/`pdfBase64`, нет `isAllowedKktHost` в самом бридже), **`ctViewerBridge.cjs:701`** (фейк `windowId: 999`), `electron/updater/*` split-brain (`main.cjs:518-555`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B494`, `B495`, `B497`, `B503`, `B504`, `B506` ✅ + `Audit33-RO`/`Audit34-RO`):*
> - **✅ Закрыто в `Wave50`:** **`B497` (`c5e5543f73`):** `RangeError` при `data.length > 254` и метка **`[ЗАКРЫТАЯ СПЕКА — WebTruth]`** в `packages/shared/src/hardware/shtrihMDriver.ts:7`; **`B504` (`3b3846b4d5`) + `B495` (`3163c0c318`):** **`7/7` облачных ККТ-адаптеров** с per-org `circuitKey` и `hasCompleteFiscalTriplet` (`6/6` + `cloudKktRoutes.ts`), обязательными `webhookSecret`/`webhookUrlForVerify`, `Evotor COMBO_PAY`/paging, `Ferma BoundedTtlMap`, `LifePay` без query-секретов, `FNS ED-7-20/662 Table 114` (`B494`); **`B503` (`597f499139`):** проброс Warm Standby HMAC env-переменных в `electron/src/ipcHandlers.cjs`; **`B506` (`d76d3a0d3a`):** `.dentalbackup` в `electron/electron-builder.json:72,132`.
> - **🟡 `IN PROGRESS (WT)` (`B512`, `Audit34-RO`):** DICOM/crawler/STOW (`dicomPatientAutoBinder`, `bindingOrchestrator`, `studiesBindingHandler`, `archiveInspector.ts:314,576`, `nonZipArchiveInspector.ts:182,249`, `ingestPipeline.ts`, `directoryWatcher.ts:490,500`, `crawlerDaemon.ts:363` `activeChairId`, `stowHandler.ts:242,292`, бренд `"EzSensor"`). `electron/updater/*` всё ещё не подключены к боевому `main.cjs:518-555`.
>
> *Предыдущий срез `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B484` `578507e2e4` ✅, `B487` `54912773ee` ✅, `B491` `211fefe778` ✅ + `Audit32-RO`):*
> - **✅ Закрыто в `Wave49`:** **`B487` (`54912773ee`):** `organizationId` передаётся в `openCbctPopoutWindow`, fail-closed `ambiguous`/`requiresReconciliation` в Sber POS (`ShiftSberPosSection`); **`B484` (`578507e2e4`):** SSOT `standbyHmacAuth` (`±60s`, replay `409`, `timingSafeEqual`, блок primary и `forceEmergency` для HMAC); **`B491` (`211fefe778`):** полный HMAC-SHA256 клиент и `forceEmergency===true` в `warmLanStandbyDaemon.cjs`.
> - **🟡 `IN PROGRESS (WT)` (`B497`) / `[ЗАКРЫТАЯ СПЕКА]`:** `packages/shared/src/hardware/shtrihMDriver.ts` (нет проверки `data.length <= 254` и явной метки `[ЗАКРЫТАЯ СПЕКА]`); закрытые протоколы **`ШТРИХ-М 0x85`**, **`INPAS`**, **`Sber v3`** требуют партнёрских спецификаций (`[ЗАКРЫТАЯ СПЕКА]`). `electron/updater/*` не подключены в `main.cjs:518-555`.
>
> *Предыдущий срез `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B421` `4ac9f67c0c` ✅, `B424` `f459b7e121` ✅, `B425` `6d5187e039` ✅, `B426` `aad1a8953b` ✅):*
> - **✅ Закрыто в `Wave43`:** `B425` (`imagingExchangeProtocols.cjs` XML/INI/CLI/symlink/`exePath`, `branchCacheLeaseDaemon.cjs` Ed25519 + env **`DENTE_LEASE_SIGNING_PUBLIC_KEY_PEM`** в `electron/main.cjs` и `electron/src/ipcHandlers.cjs`, `kktHardwareDriver.cjs` отказ на неизвестном KKT-протоколе, `processJobObjectGuard.cjs` Win32 Job Object sidecar); `B424` (чистка брендов/`SsrfBlocked`/`AbortSignal` в `useCockpitActions.ts`, TZ в `HardwareDevicesList.tsx`, `mcpFiscalHandlers.ts` silent-catch логи); `B421` (атомарный DICOM-инжест `realpath`/symlink + очередь превью, SCP `127.0.0.1`/Calling AE); `B426` (`.7z`/`.rar` UX в `ctViewerBridge.cjs`).
> - **🔴 Открыто:** **WebTruth-блокер `ШТРИХ-М 0x85`** (`kktProtocolFraming.ts:153` держит `0x85` лишь как Win-1251 `…`; разбор `creditKopecks` в `kktReceiptPrinter.ts` ждёт официальной спеки протокола); `imaging_instances` без `UNIQUE (organization_id, series_id, dicom_sop_instance_uid)` DDL (`imaging.ts:218-272`).
>
> **Сверка путей (`2026-12-30`, `HEAD = d134816f1d`):** `apps/api/src/services/scanner/scannerLodGenerator.ts`, `apps/api/src/routes/intraoralScansRoutes.ts` и `apps/web/src/components/imaging/dental3d/` (`dental3dSceneEngine.ts`, `Dental3dToolbar.tsx` и др., вместо несуществующего `DentalJaw3DViewer.tsx`) **уже существуют в репозитории**; `rvgViewerEngine.ts` находится в `apps/web/src/components/imaging/rvgViewerEngine.ts` (а не в `components/radiology/`).

> ДОКУМЕНТ: Пошаговая инженерная дорожная карта и руководство по интеграции аппаратных данных интраорального сканирования и радиовизиографии в кодовую базу монорепозитория DENTE CRM (`packages/shared`, `apps/api`, `apps/web`).  
> ОСНОВАНО НА РЕАЛЬНЫХ ДАННЫХ: Извлеченные базы данных `workspace2.0.db` и `xvsensor_XPECT.Mammo.db`, CLI-утилиты `AssbinTool.exe` и `MeshSimplify.exe`, доменные модели `dental_domain_models.cs`.

---

## 1. АРХИТЕКТУРА СКВОЗНОГО КОНВЕЙЕРА (DATA FLOW)

```mermaid
flowchart LR
    A["Рабочее место врача<br>(ПК со сканером Runyes)"] -->|1. Завершение сканирования| B["Фоновый демон клиники<br>(dental-sync-daemon)"]
    B -->|2. HTTP POST multipart/zip| C["Fastify API CRM<br>(/api/clinical/scans/ingest)"]
    C -->|3. Распаковка JSON метаданных| D["PostgreSQL / Drizzle<br>(intraoral_scan_sessions)"]
    C -->|4. AssbinTool.exe: .ro -> .ply| E["Конвертер формата"]
    E -->|5. MeshSimplify.exe: 500k -> 50k| F["Генератор WebGL превью"]
    F -->|6. Сохранение в MinIO / S3| G["Облачное хранилище клиники"]
    G -->|7. Асинхронный стриминг| H["React 19 / Three.js<br>(DentalJawViewer.tsx)"]
    D -->|8. FDI зубная карта| I["Интерактивная Одонтограмма<br>и Ортопедия (ЗТЛ наряд)"]
```

---

## 2. ЭТАПЫ РЕАЛИЗАЦИИ

### ЭТАП 1: ОБЩИЕ СХЕМЫ И ТИПЫ (`packages/shared`)

1. Создание доменных контрактов сканирования:
   - Путь: `packages/shared/src/hardware/intraoralScannerTypes.ts`
   - Описание интерфейсов: `IntraoralScanSession`, `IntraoralToothPlan`, `ToothPreparationType`, `ProstheticMaterialType`, `ImplantRetentionCode`.
   - Zod-схемы валидации входящих пакетов: `scanIngestPayloadSchema`.

2. Маппинг номенклатуры протезирования (FDI 11–48):
   - Перенос энумов из `dental_enums.json`:
     - Подготовка: `CROWN_ANATOMIC`, `VENEER`, `INLAY`, `ONLAY`, `IMPLANT`, `PONTIC`.
     - Материалы: `ZIRCONIA`, `E_MAX`, `TITANIUM`, `PMMA`, `COMPOSITE`.
     - Оттенки: Vita Classical (`A1`..`D4`, `BL1`..`BL4`).
     - Фиксация имплантов: `SCREW_RETAINED` (винтовая), `CEMENT_RETAINED` (цементная).

---

### ЭТАП 2: БЭКЕНД И ФОНОВАЯ ОБРАБОТКА МЕШЕЙ (`apps/api`)

1. Размещение скомпилированных CLI-утилит:
   - Создать папку сервиса: `apps/api/bin/mesh-tools/`
   - Поместить туда извлеченные:
     - `AssbinTool.exe` (конвертер закрытого формата `.ro`)
     - `MeshSimplify.exe` (децимация сеток)
   - Создать кроссплатформенный TypeScript-модуль `apps/api/src/services/scanner/scannerLodGenerator.ts` (канон в коде; `meshProcessingService.ts` не существует):
     - Метод `convertRoToPly(inputPath: string): Promise<string>`
     - Метод `decimateMesh(inputPly: string, targetFaces: number = 50000): Promise<string>`

2. Fastify Роут приёма сканирований:
   - Путь: `apps/api/src/routes/intraoralScansRoutes.ts` (`clinicalScans.ts` не существует)
   - Эндпоинт: `POST /api/clinical/scans/ingest`
   - Логика обработчика:
     1. Принимает multipart ZIP-файл или папку кейса.
     2. Извлекает `profile.json` и `3ds_output.json`.
     3. Находит файлы верхней и нижней челюсти (`implant_upper.ply`, `implant_lower.ply`) и прикуса (`implant_buccal_1.stl`).
     4. Если файлы в формате `.ro` $\to$ запускает `AssbinTool.exe`.
     5. Запускает `MeshSimplify.exe`: создает легковесные копии `preview_upper.ply` (2–3 МБ) и `preview_lower.ply`.
     6. Сохраняет оригиналы и превью в локальное хранилище/S3 (`apps/api/src/services/imaging/localPacsStorageService.ts`).
     7. Делает транзакционную запись в БД:
        - Создаёт сессию сканирования `intraoral_scan_sessions`.
        - Проставляет в зубную карту пациента активные зубы с кодами подготовки и материалами `intraoral_tooth_plans`.
        - Привязывает готовый наряд лаборатории `Сесссс_order.pdf`.

3. База данных (Drizzle миграция):
   - Добавить миграцию Drizzle: `apps/api/drizzle/XXXX_intraoral_scans_and_rvg.sql` с таблицами:
     - `intraoral_scan_sessions`
     - `intraoral_tooth_plans`
     - `radiology_dicom_studies`

---

### ЭТАП 3: ФРОНТЕНД — 3D ВЬЮЕР И ИНТЕГРАЦИЯ В ОРТОПЕДИЮ (`apps/web`)

1. Компонент 3D-просмотрщика челюстей на Three.js:
   - Путь: `apps/web/src/components/imaging/dental3d/` (`DentalJaw3DViewer.tsx` не существует)
   - Технологии: `@react-three/fiber` или чистый Three.js + `OrbitControls` + `PLYLoader`.
   - Ключевые требования:
     - Вершинные цвета (Vertex Colors): `vertexColors: true` в материале `MeshStandardMaterial` для фотореалистичного цвета десны и эмали.
     - Режим окклюзии (Bite Alignment): Одновременный показ верхней и нижней челюсти в положении смыкания с выравниванием по матрице прикуса `implant_buccal_1.stl`.
     - Послойные тумблеры: Скрыть/Показать верхнюю челюсть, нижнюю челюсть, скан-боди маркеры имплантов.
     - 0px задержки: Сначала мгновенный рендер 2D-превью `screen_shot_front.png`, пока в фоне асинхронно гидратируется 3D-сцена.

2. **Интеграция в модуль ортопедии (`apps/web/src/components/orthopedics`):**
   - Встроить кнопку «3D Скан челюсти» в `OrthopedicsChairsidePanel.tsx`.
   - Автоматическая синхронизация с `OrthopedicsVitaShadePicker.tsx`: при выборе цвета в сканере оттенок Vita подставляется в наряд зубного техника.
   - Вывод PDF-наряда зуботехнической лаборатории в `OrthopedicPassportA4Modal.tsx`.

3. **Интеграция калибровок визиографа в `apps/web/src/components/imaging/rvgViewerEngine.ts`:**
   - Применить аппаратные параметры из `xvsensor_XPECT.Mammo.db`:
     - Динамический диапазон серого: `Window Width = 10`
     - Яркость/уровень: `Window Level = 5`
     - Фильтр резкости костной ткани корней (Unsharp Masking для выявления скрытых апикальных очагов).

---

### ЭТАП 4: КЛИНИЧЕСКИЙ ЭДЖ-ДЕМОН (ZERO-CLICK WORKFLOW)

1. Создание фонового агента для ПК врача:
   - Исходник: `C:\Users\Admin\Desktop\_runyes_extract\Dental_Clinic_Extract\crm_ready_modules\crm_ingest_watcher.py`
   - Упаковка в автономный исполняемый файл:
     ```powershell
     pyinstaller --onefile --noconsole --name "dental-sync-daemon" crm_ingest_watcher.py
     ```
2. Установка на кресельный моноблок сканера:
   - Отслеживает папку: `C:\Users\Dentalia\Desktop\Сканы пациентов\`
   - Автоматический запуск при старте Windows через автозагрузку или службу `sc.exe`.
   - При завершении сканирования файл отправляется в CRM без единого клика со стороны врача.

---

## 3. СТАТУС ВНЕДРЕНИЯ И ДАЛЬНЕЙШИЕ ДЕЙСТВИЯ (STATUS & NEXT STEPS)

1. Шаг 1 (ВЫПОЛНЕНО 100%): Созданы типы, Zod-контракты и 3D-математика в `@dental/shared`:
   - `packages/shared/src/hardware/intraoralScannerTypes.ts` (контракты вендоров, ролей, окклюзии, поднутрений).
   - `packages/shared/src/hardware/intraoralScannerClassifier.ts` (классификатор файлов и группировщик сессий).
   - `packages/shared/src/geometry/dentalMeshMath.ts` (CAD $\leftrightarrow$ WebGL координаты, воксельный расчет окклюзии в микронах, ICP выравнивание).
   - Покрытие тестами: `packages/shared/src/hardware/__tests__/intraoralScannerEngine.test.ts` (40/40 тестов зелёные, `tsc` Exit Code 0).
2. Шаг 2: Создать сервис обработки 3D-файлов `apps/api/src/services/scanner/scannerLodGenerator.ts` с вызовом `MeshSimplify.exe`.
3. Шаг 3: Реализовать Fastify роут `apps/api/src/routes/intraoralScansRoutes.ts`.
4. Шаг 4: Создать компонент `DentalJaw3DViewer.tsx` в `apps/web/src/components/imaging/`.
5. Шаг 5: Прогнать сквозной тест на реальном клиническом сэмпле `sample_3d_patient\11111111`.
