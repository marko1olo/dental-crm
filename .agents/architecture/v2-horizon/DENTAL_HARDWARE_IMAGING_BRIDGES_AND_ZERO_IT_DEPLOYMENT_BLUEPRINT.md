# DENTE Dental CRM — Архитектура Интеграций Стоматологического Оборудования, Рентген-Мостов, ККТ/POS РФ и Zero-IT Windows Deployment («Убийца 80% звонков в техподдержку»)

> **Метаданные документа (SSOT Horizon v2)**
> - **Дата инструментального среза:** `2026-12-02` (ветка `main`, baseline commit `6efc5d7477`)
> - **Актуализация исполнения (`03.12.2026`, `Horizon-H1H2-DicomScpKktSbpAndHardwareBridges ✅ DONE`):** Закрыты **HW-01..HW-18** по контурам **`H1+H2`** (`49` файлов `Shared ⇄ API ⇄ Electron`): (1) `FiscalReceiptFactory` Tag 1055 (`esxn=16, psn=32`), НДС 5%/7%, АТОЛ ДТО 10 `POST/GET /api/v2/requests`, Штрих-М `CP1251` + `ENQ/NAK/ACK`, `FiscalQueueManager` на `withTenantReadCtx/WriteCtx` + `amountKopecks`; (2) реальные `spawn`/INI рентген-мосты (VDDS `VDDS_MMI.INI`/`PATDATIMPORT`, SLIDA `sifiledb.ini`/`siomin.sdx` `dd.MM.yyyy`, Vatech `linkage.xml`, Carestream `FILEDATA.txt`, Genoray `import.ini`, Digora `$$DFWIN$$ OPEN`, WIA), RAW Win32 печать & USB `VID/PID`, допуск легитимных корней `ProgramData`/`Program Files` (с блоком UNC `\\`/`//`) + `routeFactories` в `hardware.ts` & `dicomReceiverRoutes.ts`, снос хардкода `barabash` в `ctDownloadsScanner.cjs`; (3) DICOM SCP backpressure (`socket.pause()`/`resume()`) + потоковый Part 10 `WriteStream` + MWL `C-FIND` (`1.2.840.10008.5.1.4.31`) + `studyIngestCore` вне PG TX (`copyConcurrency=1`); (4) честный СБП (`501 SbpNotConfiguredError` в prod без провайдера) + `SberbankClient` через `ClinicSecretVaultService`. **Верификация L1:** `shared` build & `api tsc` = `0`, `129/129` тестов PASS (`64+26` API/shared + `39` Electron), `check:{route-factories,backend-rot,ratchet,encoding}` & `audit:dice --strict` PASS.
> - **Автор роли:** Principal Dental Hardware Integration Engineer, Medical Imaging Protocols Architect (VDDS-Media / SLIDA / DICOM SCP / TWAIN-WIA) & Windows Desktop Zero-IT Deployment Architect
> - **Область документа:** Полный аппаратный, рентген-диагностический, фискальный (54-ФЗ / ФФД 1.2), эквайринговый (POS / СБП НСПК) и нативно-инсталляционный (`electron/` Windows `.exe`, Authenticode, Windows Firewall, авто-диагностика периферии) контур DENTE CRM.
> - **Синхронизация с соседними мастер-планами `v2-horizon/`:**
>   - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — сквозная очередность `Эшелон 0 → Эшелон 5` и график DDL `0309..0314 → ROT-014`;
>   - [`BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) — стык с **`B6`** (Electron `.exe`, Portable PG18, Windows DPAPI `safeStorage`, Atomic Auto-Update), **`B3`** (единый финансовый леджер, `fiscal_receipt_queue`, возвраты) и **`B5`** (Circuit Breakers, единый DLQ);
>   - [`ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md) — стык с **`S1-DDL`** (`0310_*`: `workstation_profiles`, расширение `clinic_hardware_devices` колонками `clinic_id` / `workstation_id` / `chair_id`, `clinic_encrypted_secrets` + `KeyRing`) и **`S5`** (12/12 IPC-каналов `electron/preload.cjs` и локальный `workstation.json`).
> - **Принцип верификации (T.A.R.S. 100% честность / 80% скепсис):**
>   - Все оценки живого кода подтверждены прямым чтением `[ФАЙЛ:СТРОКА]`.
>   - Все внешние протоколы рентген-систем, ККТ, POS-терминалов и Windows API верифицированы по официальным спецификациям через веб-поиск с явной маркировкой: **`[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]`** vs **`[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]`**.
>   - Никакого C++ `node-gyp` ада там, где вендоры дают чистый HTTP/TCP/CLI/INI/DLL-wrapper протокол, и абсолютный запрет на фейковые «всегда online» ответы (Мандаты 8aj, 8bf, 8bi).

---

## Мастер-Оглавление (TOC)

- **[Раздел 0. Executive Summary: почему 80% внедрений горят на железе и архитектура `DENTE Local Hardware Bus`](#раздел-0-executive-summary-почему-80-внедрений-горят-на-железе-и-архитектура-dente-local-hardware-bus)**
- **[Раздел 1. Форензик-аудит живого аппаратного, DICOM, фискального, эквайрингового и Electron-кода DENTE (AS-IS)](#раздел-1-форензик-аудит-живого-аппаратного-dicom-фискального-эквайрингового-и-electron-кода-dente-as-is)**
  - 1.1. Количественная перепись аппаратного контура
  - 1.2. Что работает честно (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`)
  - 1.3. Реестр 18 доказанных аппаратных симуляций, протокольных ошибок и разрывов (`[ФАЙЛ:СТРОКА]`)
- **[Раздел 2. Энциклопедия и архитектура рентген-мостов РФ (7 ключевых систем, VDDS-Media, SLIDA, DICOM C-STORE/MWL SCP, Hot-Folder и `<50 мс` кэш миниатюр)](#раздел-2-энциклопедия-и-архитектура-рентген-мостов-рф)**
- **[Раздел 3. Полная карта Касс 54-ФЗ, Облачных касс и Банковского Эквайринга / POS / СБП НСПК РФ (2025–2026)](#раздел-3-полная-карта-касс-54-фз-облачных-касс-и-банковского-эквайринга--pos--сбп-нспк-рф-20252026)**
- **[Раздел 4. Zero-IT Windows `.exe` Инсталлятор, Подпись кода против SmartScreen/Касперского, 1-Click Firewall LAN и Авто-диагностика периферии](#раздел-4-zero-it-windows-exe-инсталлятор-подпись-кода-против-smartscreenкасперского-1-click-firewall-lan-и-авто-диагностика-периферии)**
- **[Раздел 5. Единые TypeScript / Zod / IPC / HTTP / SQL контракты `HardwareBridgeEngine` и стыковка с `B6`/`S5`](#раздел-5-единые-typescript--zod--ipc--http--sql-контракты-hardwarebridgeengine-и-стыковка-с-b6s5)**
- **[Раздел 6. Мастер-Дорожная Карта волн `H1 → H6`, Программные Эмуляторы для 6Г-тестов и Блок «Защита от дурака»](#раздел-6-мастер-дорожная-карта-волн-h1--h6-программные-эмуляторы-для-6г-тестов-и-блок-защита-от-дурака)**

---

## Раздел 0. Executive Summary: почему 80% внедрений горят на железе и архитектура `DENTE Local Hardware Bus`

### 0.1. Физическая реальность частной стоматологии РФ (1–5 кресел)

В типовой частной стоматологии РФ (соло-врач на 1 кресле или клиника на 2–5 кресел, Мандат 8n) **нет штатного системного администратора**. Парк техники выглядит предельно приземлённо:
- **ПК на ресепшене:** Windows 10/11 (часто старый моноблок или офисный ПК с 4–8 ГБ ОЗУ и HDD/SATA SSD), к которому по USB/LAN подключены: фискальный регистратор **АТОЛ 11Ф/22ПТК/27Ф/30Ф** или **Штрих-М**, банковский пинпад **Сбербанка (PAX/Verifone/Ingenico)** или **Inpas / Т-Банк**, принтер А4 для договоров/ИДС, опционально 2D-сканер штрихкодов (для МДЛП/Честный ЗНАК) и термопринтер этикеток.
- **ПК у кресел врачей (1–5 кабинетов):** Windows 10/11 с локально установленным рентген-ПО (**Vatech EzDent-i / Ez3D-i**, **Dentsply Sirona Sidexis 4**, **Planmeca Romexis**, **Carestream CS Imaging**, **MyRay iRYS**, **Genoray**, **Digora/KaVo**) и USB-визиографом, плюс доступ по локальному Wi-Fi/Ethernet к серверному ПК клиники.
- **Антивирусная реальность РФ 2025–2026:** на 70%+ ПК клиник стоят **Windows Defender + SmartScreen** либо **Kaspersky Standard / Endpoint Security** (реже Dr.Web). Любой неподписанный `.exe`, который распаковывает и запускает `postgres.exe` и открывает TCP-порты, мгновенно улетает в карантин или пугает администратора красным экраном «Windows защитила ваш компьютер».

**Пять смертельных отказов, порождающих 80% обращений в поддержку в первую неделю:**
1. **Рентген-разрыв:** врач жмёт в карте «Сделать снимок», а рентген-программа не открывается с уже выбранным пациентом — приходится руками набивать ФИО и дату рождения в EzDent-i/Sidexis (и плодить дубли карт), а затем руками экспортировать JPEG на рабочий стол и загружать в CRM.
2. **Кассово-эквайринговый разрыв:** администратор на ресепшене пробивает оплату в CRM, затем руками вбивает сумму на банковском пинпаде (ошибка на ноль = возврат и скандал!), а при сбое АТОЛ/Штрих-М окно кассы зависает или не печатает чек 54-ФЗ.
3. **Разрыв СБП / онлайн-оплат:** клиника хочет принимать СБП с комиссией 0.4–0.7% и оплаты в Портале пациента, но локальный QR не принимается банками (нужен реальный банк-эквайер НСПК) и нет облачной кассы 54-ФЗ для автоматического электронного чека.
4. **Сетевой разрыв LAN (Windows Firewall):** на главном ПК поставили DENTE, всё работает локально, но ноутбук врача в Кабинете 2 по `http://192.168.1.50:4100` получает бесконечный таймаут, потому что Windows Defender Firewall заблокировал входящие порты TCP `4100`, UDP `4101` и TCP `11112`.
5. **Инсталляционный и драйверный разрыв:** неподписанный `.exe` режет SmartScreen/Касперский, COM-порт ККТ переехал с `COM3` на `COM5` после перетыкания USB, а администратор видит сырой `ECONNREFUSED` вместо человеческой диагностики и кнопки «Починить».

### 0.2. Целевая архитектура: единая шина `DENTE Local Hardware Bus`

Ключевой архитектурный принцип: **браузер НЕ умеет напрямую работать с COM-портами, `sb_pilot.exe`, VDDS-Media, Windows Spooler и локальным `C:\EzDent-i`**. Вся работа с локальным железом конкретного кресла/ресепшена централизуется в **едином локальном агенте `DENTE Hardware Bridge`** (встроенном прямо в Electron Main Process, а для браузерных рабочих мест на Windows — доступном как опциональный лёгкий tray-мост на `127.0.0.1:4190`), привязанном к паспорту машины **`workstation_id`** (`workstation_profiles` из волны `S1-DDL` / `S5`).

```mermaid
flowchart TB
    subgraph CLOUD_OR_LAN["Сервер клиники (Fastify API + PG18 · Главный ПК или Облако)"]
        API["Fastify API (:4100)<br/>routeFactories + unifiedAuthPerimeter"]
        PG["PostgreSQL 18 (FORCE RLS)<br/>clinic_hardware_devices (workstation_id)<br/>fiscal_receipt_queue · imaging_studies"]
        DICOM_SCP["Встроенный DICOM SCP (:11112)<br/>C-ECHO + C-STORE (Streaming) + MWL C-FIND"]
        CLOUD_FISC["Cloud Fiscal & Acquiring Adapters<br/>АТОЛ Онлайн · Ferma · CloudKassir<br/>Сбер/Т-Банк/Точка СБП НСПК"]
        THUMB["Thumbnail & Preview Cache<br/>WebP/PNG 512px + LRU (<50 мс в карту!)"]
    end

    subgraph WORKSTATION["Конкретный ПК (Кабинет врача / Ресепшен · workstation_id)"]
        UI["DENTE React UI (Electron Renderer / Browser)"]
        subgraph BRIDGE["DENTE Local Hardware Bus (Electron Main / Local Agent 127.0.0.1)"]
            DIAG["Zero-IT Self-Diagnostics Engine<br/>USB VID/PID · COM · Spooler · Firewall · X-Ray"]
            XRAY["Imaging Bridge Router<br/>VDDS-Media · SLIDA · Vendor CLI · Hot-Folder · TWAIN"]
            KKT["Local KKT Router<br/>АТОЛ ДТО 10 Web-Server (:16732 v2)<br/>Штрих-М HTTP/TCP · Эвотор · KkmServer"]
            POS["Local POS Terminal Router<br/>Сбербанк sb_pilot.exe / pilot_nt<br/>Inpas DualConnector · Т-Банк POS"]
            PRINT["Native Print Spooler<br/>Silent A4 PDF · Raw Win32 ESC/POS · TSPL/ZPL"]
        end
    end

    UI <-->|"Electron IPC (preload.cjs)<br/>или Signed Localhost WS/HTTP"| BRIDGE
    UI <-->|"HTTPS/HTTP + WS (:4100)"| API
    API <--> PG
    API <--> CLOUD_FISC
    DICOM_SCP -->|"Streaming File + Micro-TX"| THUMB --> PG
    DICOM_SCP -.->|"WS IMAGING_STUDY_INGESTED (<50ms)"| UI
    XRAY -->|"1. Launch Patient (VDDS/SLIDA/CLI)<br/>2. Capture Return / Hot-Folder"| THUMB
    KKT -->|"Fiscal Result (FN/FD/FPD)"| API
    POS -->|"RRN / AuthCode / Slip"| API
```

**Пять железных законов `DENTE Local Hardware Bus`:**
1. **Zero C++ `node-gyp` Hell:** там, где вендор предоставляет официальный HTTP/REST, CLI или локальный сервис (**АТОЛ Web-сервер ДТО 10**, **KkmServer**, **`sb_pilot.exe`**, **Inpas DualConnector HTTP/TCP**, **VDDS-Media INI**, **SLIDA**, **pure-JS DICOM SCP**), мы используем чистый Node.js (`fetch`, `net.Socket`, `child_process.execFile`/`spawn`) — 0 сборок нативных `.node`-аддонов под каждую версию Electron и 0 падений `ABI mismatch`!
2. **Строгий скоуп `workstation_id` (`S5`):** касса АТОЛ и пинпад Сбербанка на Ресепшене #1 **никогда** не мешают визиографу Vatech в Кабинете #2 и MacBook владельца дома.
3. **Неблокируемая касса (2-Phase Resilience, Мандат 8e):** если ККТ потеряла бумагу или USB-кабель выдернули посреди оплаты, платёж и визит **НЕ зависают и НЕ откатываются** — чек атомарно падает в `fiscal_receipt_queue` с автоповтором и понятной плашкой администратору («Вставьте ленту и нажмите Повторить чек»).
4. **Рентген `< 50 мс` до глаз врача:** при поступлении снимка из DICOM SCP / Hot-Folder / VDDS немедленно генерируется WebP/PNG превью и кэшируется локально на диске + шлётся WS-событие `IMAGING_STUDY_INGESTED` — карточка пациента открывает снимок за `< 50 мс` без парсинга 16-bit сырого DICOM на каждый клик и без блокировки на ИИ!
5. **100% честная телеметрия (Zero Fake Online):** ни один драйвер не имеет права возвращать `online: true` или `success: true` без реального протокольного ответа устройства/процесса.

---

## Раздел 1. Форензик-аудит живого аппаратного, DICOM, фискального, эквайрингового и Electron-кода DENTE (AS-IS)

### 1.1. Количественная перепись аппаратного контура (`2026-12-02`)

| Подсистема / Директория | Файлов (прод / тесты) | Строк | Текущее фактическое состояние |
|---|---:|---:|---|
| `electron/` (`main.cjs`, `preload.cjs`, `electron-builder.json`, `src/*.cjs`, `scripts/`) | **21 / 4** | **~5 200** | Зрелая 16-модульная структура и loopback HTTP, но 12 IPC-каналов не проброшены в `preload.cjs`, `launchCliBridge` — симуляция, ККТ-фреймы несовместимы с реальным АТОЛ 10 / Штрих-М, `electron-builder.json` не пакует API deps/SQL/PG18 и не подписывает `.exe`. |
| `apps/api/src/services/dicom/**` (`cstoreScp/`, `ingest/`, `crawler/`, `vatechDirectBridgeService.ts`) | **22 / 3** | **~5 100** | Есть настоящий pure-JS DICOM C-STORE/C-ECHO SCP и потоковый `ingestSeriesFolder`, но в SCP есть критический race-condition на `socket.on('data', async)`, OOM на Multi-Frame CBCT, нет MWL C-FIND, нет генерации `<50мс` миниатюр, а `ingestSeriesFolder` копирует 400 файлов внутри PG TX! |
| `apps/api/src/services/hardware/**` + `services/fiscalResilience/**` + `services/kkt/` | **16 / 2** | **~3 400** | Есть `FiscalQueueRetryWorker` (`SKIP LOCKED`) и `FiscalReceiptFactory` (ФФД 1.2 + тег 2000 маркировки), но 2 параллельных менеджера очередей, неверный URL АТОЛ `/operations/sync`, UTF-8 вместо CP1251 в Штрих-М, ошибка битов СНО 1055 (`esxn`/`psn`) и **0%** облачных касс / Эвотор / KkmServer. |
| `apps/api/src/routes/hardware.ts` + `services/hardwareDiscoveryService.ts` + `scripts/hardware-probe.ps1` | **3** | **~1 740** | Живая TCP-9100 проба и `Win32_Printer`/`Win32_PnPEntity` скрипт, но `queryDeviceStatus` врёт `online: true` для USB-принтеров, `BLOCKED_HOT_FOLDER_ROOTS` блокирует `ProgramData`/`Program Files (x86)` реальных визиографов, `hardware-probe.ps1` не упакован в `.exe`, нет `workstation_id` в `clinic_hardware_devices`. |
| `apps/api/src/routes/sberbankRoutes/**` + `services/sberbankClient.ts` + `routes/sbp/**` + `shared/src/fiscal/sberPosTypes.ts` + `shared/src/messaging/sbpPaymentEngine.ts` | **26+** | **~4 200** | Живой интернет-эквайринг Сбербанка (`register.do`), но **0%** реального физического POS-терминала (`pilot_nt`/`sb_pilot.exe`, `DualConnector`, Т-Банк POS — в `sberPosTypes.ts` лежат выдуманные CSV/JSON строки без транспорта!), а СБП QR генерирует **локальный фейк-URL `qr.nspk.ru` без вызова API банка**! |
| `packages/shared/src/hardware/dentalHardware/**` | **9** | **~2 180** | Дублирует `electron/src/dentalHardwarePresets.cjs` и `imagingExchangeProtocols.cjs`, содержит те же неверные форматы VDDS-Media / SLIDA. |

---

### 1.2. Что работает честно (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`)

По доктрине T.A.R.S. и Мандату 8ak эти узлы проверены прямым чтением кода и сохраняются как опора для развития волн `H1–H6`:

1. **`apps/api/src/services/dicom/cstoreScp/pduParser.ts:1-364` + `dicomProtocolConstants.ts:1-95` + `dicomPart10Wrapper.ts`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: корректный низкоуровневый разбор/сборка DICOM PS 3.8 PDU (`A-ASSOCIATE-RQ/AC`, `P-DATA-TF`, `C-ECHO-RQ/RSP`, `C-STORE-RQ/RSP`) и упаковка в Part 10 без тяжёлых C++ зависимостей. Требует починки потоковой очереди в `scpServerEngine.ts` и добавления `C-FIND` (MWL).
2. **`apps/api/src/services/hardware/queueModules/fiscalQueueWorker.ts:1-677` + `routes/fiscal/receiptRoutes/receiptKktSender.ts:1-308`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: правильный паттерн Outbox (`Claim FOR UPDATE SKIP LOCKED` → сетевой вызов ККТ вне PG TX → `Commit` с `withSavepoint` на синхронизацию `payments`, экспоненциальный backoff с jitter, `dead_letter` после 10 попыток, композитная идемпотентность `<uuid>#<sha256>`). Требует консолидации со вторым дублем `fiscalQueueManager.ts` и подключения реальных драйверов ККТ + облачных касс.
3. **`apps/api/src/services/dicom/vatechDirectBridgeService.ts:1-560`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: рекурсивный `fs.watch` с проверкой стабильности размера файла (защита от чтения недописанных файлов визиографа), `BoundedStringSet`/`BoundedTtlMap`, парсер `.tag` файлов и WS-рассылка `IMAGING_STUDY_INGESTED`. Нужно обобщить под всех вендоров Hot-Folder, убрать жёсткую привязку к `DICOM_DEFAULT_ORG_ID` и перенести привязку к `workstation_id`.
4. **`apps/api/src/services/sberbankClient.ts:1-214` + `apps/api/src/routes/sberbankRoutes/sberbankPayRoute.ts:1-242`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: честный REST-клиент интернет-эквайринга Сбербанка (`register.do`, `getOrderStatusExtended.do`, `reverse.do`, `refund.do`) с `AbortSignal.timeout(15_000)`, проверкой `Idempotency-Key`, preflight-чтением вне TX и `pg_advisory_xact_lock`. Требует перевода учётных данных с `process.env` на `ClinicSecretVaultService` (`S1-B`).
5. **`electron/src/lanBeaconDesktopBridge.cjs:1-207`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: чистая фильтрация виртуальных адаптеров (WSL, Hyper-V, Docker, VPN, Radmin, ZeroTier), приоритет Ethernet > Wi-Fi, UDP 4101 LAN-маяк и `AbortController` для HTTP-пробы `/api/health/discovery`.
6. **`electron/src/printerAndSerialBridge.cjs:107-283`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: честная тихая печать А4 и термоэтикеток через скрытый `BrowserWindow.webContents.print({ silent: true })` с таймаутами и гарантированным `destroy()`.
7. **`apps/api/src/routes/imaging/pacsModules/pacsExternalViewerLaunch.ts:32-215`** — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: жёсткий whitelist медицинских просмотрщиков (защита от RCE через `cmd.exe`/`powershell.exe`), `child.on("error")` до `child.unref()` и tenant-изоляция пути исследования.

---

### 1.3. Реестр 18 доказанных аппаратных симуляций, протокольных ошибок и разрывов (`[ФАЙЛ:СТРОКА]`)

| ID | Приоритет | Подсистема | Точная локация `[ФАЙЛ:СТРОКА]` | Суть доказанного дефекта / симуляции и клинический вред |
|---|---|---|---|---|
| **HW-01** | **P0** | Рентген CLI Bridge | `electron/src/imagingExchangeProtocols.cjs:333-347` | **`launchCliBridge` — чистая симуляция!** Функция форматирует строку `commandLine` и возвращает `{ success: true, commandLine, launchedAt }`, **НИКОГДА не вызывая `child_process.spawn`/`execFile`!** Нажатие «Открыть в рентген-ПО» физически ничего не запускает. |
| **HW-02** | **P0** | Рентген VDDS / SLIDA | `electron/src/imagingExchangeProtocols.cjs:44-118, 206-301` + `packages/shared/src/hardware/dentalHardware/{vddsBridge.ts,slidaBridge.ts}` | **Несоответствие реальным спецификациям VDDS-Media и SLIDA + отсутствие запуска!** Пишет выдуманный `vdds_media.ini` с секциями `[VDDS]`/`[XRay]`/`RUECKGABE` в `os.tmpdir()` вместо чтения системного реестра `vdds_inf.ini` (`[MMI]`, `MMI_EXPORT`, Stage 1–6) и передачи файла в реальный `.exe` вендора; для Sidexis пишет произвольный `sidexis.ini` вместо реального SLIDA (`si-sidexis.ini` + `SLIDA` mailbox / `StartParams` `N`-токены). |
| **HW-03** | **P0** | ККТ АТОЛ ДТО 10 | `electron/src/kktHardwareDriver.cjs:125-131, 165-173` + `kktProtocolFramingCjs.cjs:61-75` + `apps/api/src/services/hardware/kktModules/kktProtocolFraming.ts:237` | **Несовместимость с реальным АТОЛ Web-сервером ДТО 10!** 1) `kktHardwareDriver.cjs:128` на порт `16732` шлёт выдуманный бинарный префикс `0x02 0x30 0x30 "ATOL"` + JSON прямо в TCP-сокет — настоящий HTTP Web-сервер АТОЛ 10 сбросит это как мусор (`400 Bad Request`); 2) `kktProtocolFraming.ts:237` и `kktStatusChecker.ts:103` бьют в `/operations/sync` — тогда как официальный API АТОЛ Web-сервера ДТО 10 использует **`POST /api/v2/requests`** (`{ uuid, request: [...] }`) + `GET /api/v2/requests/{uuid}` (или `POST /requests` в v1); 3) в `formatAtolJsonTask:143,189` СНО сводится только к `osn`/`usnIncome` (теряется `usnIncomeOutcome` УСН Д-Р и `patent` ПСН!) и нет ставок НДС УСН 5% / 7% (2025+). |
| **HW-04** | **P0** | ККТ Штрих-М TCP | `apps/api/src/services/hardware/kktModules/kktReceiptPrinter.ts:48-83` + `kktProtocolFraming.ts:279-375` + `electron/src/kktHardwareDriver.cjs:126-130` | **Сломанный протокол Штрих-М!** 1) `kktReceiptPrinter.ts:51` кодирует наименование услуги в `utf8` вместо обязательной **Windows-1251 (CP1251)** -> кракозябры на чеке; 2) использует дореформенные команды `0x80`/`0x85` без ФФД 1.2 TLV-тегов (`0xFF46`/`0xFF45`); 3) `sendShtrikhCommand` не выполняет обязательный handshake `ENQ (0x05) -> NAK (0x15) -> Frame -> ACK (0x06)`; 4) `electron/src/kktHardwareDriver.cjs:127` шлёт команду `0x11` («запрос состояния») + JSON вместо печати чека! |
| **HW-05** | **P0** | ФФД 1.2 Тег 1055 (СНО) | `apps/api/src/services/kkt/FiscalReceiptFactory.ts:206-221` | **Ошибка битовой маски ФНС в теге 1055!** Код задаёт `esxn: 8`, `psn: 16`, тогда как по Приказу ФНС № ЕД-7-20/662@ (ФФД 1.2) бит `8` — упразднённый ЕНВД, а **ЕСХН = `16`**, **ПСН (Патент) = `32`**! У ИП-стоматолога на патенте ККТ выдаст ошибку СНО или пробьёт чек с налоговым нарушением. |
| **HW-06** | **P0** | POS-терминалы РФ (`pilot_nt`, `DualConnector`, Т-Банк) | `packages/shared/src/fiscal/sberPosTypes.ts:273-328` (и `git grep` по `apps/api`, `electron`) | **0% реального транспорта банковских пинпадов + выдуманные протоколы!** В `sberPosTypes.ts` лежат выдуманные CSV-строки для `pilot_nt` (`CMD,AMOUNT,RRN...`) и выдуманный JSON для `DualConnector`, которые **нигде не отправляются на физический терминал**. Нет интеграции с реальным **`sb_pilot.exe` / `pilot_nt.dll`**, **Inpas `DualConnector` / `DCService`**, **Т-Банк POS**. |
| **HW-07** | **P0** | СБП НСПК QR | `packages/shared/src/messaging/sbpPaymentEngine.ts:380-398, 667-800` + `apps/api/src/routes/sbp/sbpQrService.ts:13-47` | **Потёмкинский СБП QR без регистрации в банке!** Система локально склеивает фейковый `https://qr.nspk.ru/SBP-ORD-...` с захардкоженным `bank=100000000111` и фейковым счётом `40702810938000123456` / MCC `8011`. В реальной клинике ни один мобильный банк РФ такой QR не оплатит, т.к. `qrcId` обязан регистрироваться через API банка-агента НСПК! |
| **HW-08** | **P0** | Облачные кассы 54-ФЗ | `git grep` по `apps/api/src` (`atol.ru`, `ferma.ofd`, `cloudkassir`, `evotor`, `kkmserver` = 0 хитов) | **0% поддержки облачных касс (АТОЛ Онлайн, OFD.ru Ferma, CloudKassir), Эвотор и KkmServer!** Без облачной кассы клиника не может законно принимать онлайн-оплаты через Портал пациента, ссылки СБП в Telegram или работать на 1 кресле без покупки физической ККТ за 40 000 ₽. |
| **HW-09** | **P0** | DICOM C-STORE SCP Race & OOM | `apps/api/src/services/dicom/cstoreScp/scpServerEngine.ts:163-368, 303, 383-417` | **Гонка данных при потоке КЛКТ (400+ срезов) и OOM!** `socket.on("data", async ...)` без паузы сокета и без сериализации промисов повреждает `rxBuffer`/`dataChunks` на 2-м и последующих срезах в одной ассоциации; весь DataSet копится в RAM (`dataChunks`); не поддерживается **DICOM MWL (`C-FIND`)**; захардкожено `sourceName: "Vatech SCP"`; `calledAe` матчится к UUID/имени вместо 16-символьного AE Title; SCP не стартует автоматически по конфигурации клиники. |
| **HW-10** | **P0** | DICOM Ingest PG TX & `<50 мс` кэш | `apps/api/src/services/dicom/ingest/studyIngestCore.ts:345-353, 614-698` + `electron/src/twainWiaScannerBridge.cjs:308-317` | **Дисковый I/O внутри PG TX + отсутствие прегенерации миниатюр!** `ingestSeriesFolder` копирует сотни МБ КЛКТ (`COPY_CONCURRENCY = 4` — трэшинг 5400 RPM HDD!) **внутри открытой PG-транзакции** (`withTenantCtx`), рискуя падением по `idle_in_transaction_session_timeout` и блокируя пул `pg.Pool`. При инжесте не создаётся 2D WebP/PNG миниатюра (`<50 мс`), а в Electron `twainWiaScannerBridge.cjs:316` для файлов `>4 МБ` подсовывает фейковую SVG-картинку `getAnatomicalDentalPreviewDataUri`! |
| **HW-11** | **P0** | Electron Packaging, Signing, Firewall | `electron/electron-builder.json:18-73`, `electron/src/embeddedServerSupervisor.cjs:277,331-373`, `electron/src/windowLifecycleAndUpdater.cjs:58-61`, `electron/src/loopbackHttpServer.cjs:51,143-150` | **Собранный `.exe` мёртв на чистом ПК клиники и не защищён от SmartScreen/Касперского/Firewall!** Нет `api/node_modules`, `drizzle/*.sql`, Portable PG18; нет Authenticode подписи (`win.signtoolOptions` / `certificateFile`); нет NSIS-скрипта автопроброса Windows Firewall (`Private` LAN порты `4100/4101/11112`); `startupTimeoutMs = 3000ms` (HDD падает); `loopbackHttpServer.cjs` не проксирует WebSocket `upgrade` и рубит длинные стримы через `15s`; 0% `electron.safeStorage` (DPAPI); слепой `quitAndInstall()` без бэкапа и остановки PG18. |
| **HW-12** | **P0** | Electron IPC & `workstation_id` | `electron/preload.cjs:26-80` vs `electron/src/ipcHandlers.cjs:79-90`; `apps/api/src/db/schema/hardware.ts:20-54`; `apps/api/src/routes/hardware.ts:732-734` | **12 готовых IPC-каналов отрезаны от UI + потеря настроек соседних кресел!** `preload.cjs` не экспортирует 12 каналов `dente:detect-dental-hardware`..`parse-hot-folder-metadata` и не имеет `pickDirectoryDialog`/`firewall`/`diagnostics`. В `clinic_hardware_devices` нет `workstation_id`, а `POST /api/hardware/devices/sync` делает `DELETE WHERE organization_id = orgId`, **стирая оборудование всех остальных кабинетов клиники!** |
| **HW-13** | **P1** | TWAIN / WIA Capture | `electron/src/twainWiaScannerBridge.cjs:199-253` | **Псевдо-TWAIN:** `acquireTwainImage` не вызывает ни TWAIN DSM, ни WIA `ShowAcquireImage`, а просто читает последний файл из `C:\DenteHotFolder\<vendor>` — не работает для прямых USB-визиографов с TWAIN-драйвером и планшетных/потоковых документ-сканеров WIA. |
| **HW-14** | **P1** | Блокировка штатных папок вендоров | `apps/api/src/routes/hardware.ts:154-167` | **`BLOCKED_HOT_FOLDER_ROOTS` блокирует `C:\ProgramData`, `C:\Program Files`, `C:\Program Files (x86)`**, где по умолчанию лежат папки обмена Carestream (`CSImaging\Data`), Vatech (`EasyDent4`), Sirona (`ProgramData\Sirona`), XVSensor — в результате настройка половины реальных визиографов падает с `400 InvalidHotFolderPath`. |
| **HW-15** | **P1** | Честная телеметрия USB/Spooler и Raw-печать | `apps/api/src/services/hardwareDiscoveryService.ts:352, 543-559, 676` + `electron/src/printerAndSerialBridge.cjs:24-54` | 1) `queryDeviceStatus` при отсутствии `ipAddress` **врёт `online: true, paperPresent: true`** без опроса ОС; 2) `sendTestPrint` на Windows шлёт ESC/POS/TSPL через `Out-Printer` (GDI-текст вместо Win32 `RAW` `WritePrinter` -> печатает мусор); 3) `hardware-probe.ps1` ищется в `repo/scripts/`, которой нет в `.exe`; 4) `getWindowsSerialPorts` не извлекает USB `VID/PID` (`ATOL 0x2912`, `FTDI 0x0403`, `CH340 0x1A86`, `CP210x 0x10C4`). |
| **HW-16** | **P1** | Двойная дверь фискальной очереди | `apps/api/src/services/fiscalResilience/fiscalQueueManager.ts:124,193` vs `services/hardware/queueModules/fiscalQueueWorker.ts` | Две параллельных реализации очереди 54-ФЗ; `fiscalQueueManager.ts` хардкодит `taxationSystem: "usn_income"` и пишет legacy `amountRub` (`ROT-015`). |
| **HW-17** | **P2** | Хардкод фамилии в сканере КТ | `electron/src/ctDownloadsScanner.cjs:177,201` | Утечка тестовой фамилии `barabash|барабаш` в продакшен-регулярку сканера папок КТ. |
| **HW-18** | **P2** | Legacy Auth/Permissions на аппаратных роутах | `apps/api/src/routes/hardware.ts:266,338,382,457` + `apps/api/src/routes/radiology/dicomReceiverRoutes.ts:87-443` | 11 аппаратных и DICOM-роутов всё ещё используют `@deprecated` `defineStreamRoute(..., permission: "public")` + `accessGuard.ts` вместо `unifiedAuthPerimeter` (`B2`). |

---

---

## Раздел 2. Энциклопедия и архитектура рентген-мостов РФ (7+ систем, VDDS-Media, SLIDA, DICOM C-STORE/MWL SCP, Hot-Folder и `<50 мс` кэш миниатюр)

### 2.1. Двунаправленная задача рентген-интеграции («1 клик туда — `<50 мс` обратно»)

Идеальный рабочий цикл врача у кресла состоит из **двух плеч**:
- **Плечо А (Outbound Launch — Передача контекста пациента из DENTE в рентген-ПО):** врач в карточке пациента или в визите нажимает `Сделать снимок` / `Открыть КТ` → DENTE мгновенно передаёт `patientId` (номер карты), ФИО, дату рождения, пол (и при необходимости номер зуба FDI) в установленное на этом ПК (`workstation_id`) рентген-ПО → программа открывается **сразу на карте этого пациента** (или создаёт её без ручного ввода), 0 дублей карт!
- **Плечо Б (Inbound Capture — Автовозврат снимка в карту пациента за `<50 мс`):** как только врач/ассистент делает выстрел датчиком RVG, ОПТГ или КЛКТ, снимок без ручного «Экспорт на Рабочий стол → Загрузить» прилетает в DENTE через один из 3 каналов (в порядке надёжности):
  1. **Встроенный DICOM C-STORE SCP (`DENTE_PACS:11112`)** — золотой стандарт для всех ОПТГ, КЛКТ и современных RVG (Vatech EzDent-i/Ez3D-i, Sirona Sidexis 4, Planmeca Romexis, Carestream CS Imaging 8, MyRay iRYS, Genoray, VistaSoft).
  2. **VDDS-Media Stage 3–6 / Return-файл** — стандарт двустороннего обмена для немецкого/европейского ПО (Sidexis, Romexis, VistaSoft, Digora, iRYS).
  3. **Hot-Folder Watcher (рекурсивный `fs.watch` + стабильность размера)** — безотказный универсальный перехват для бюджетных USB-визиографов (Woodpecker i-Sensor, Eighteeth NanoPix, Handy, Xpect Vision) и legacy-инсталляций, плюс прямой **TWAIN / WIA** захват.

---

### 2.2. Сводная верифицированная матрица 8 рентген-систем РФ (`search_web` 2026)

| Вендор / ПО (доля в клиниках РФ) | Плечо А (Запуск пациента из DENTE) | Точный верифицированный формат / команда | Плечо Б (Возврат снимка в DENTE) | Статус верификации |
|---|---|---|---|---|
| **1. Vatech EzDent-i / Ez3D-i / EasyDent** *(бестселлер РФ #1)* | XML-файл `linkage.xml` в папке загрузчика + запуск **`VTE2Loader32.exe`** (v3.0+) / `VTEzDent-iLoader32.exe` (v2.3.6-) / `VTEzBridge.exe` / **CleverOne** | `C:\Program Files (x86)\VATECH\EzDent-i\Bin\VTE2Loader32.exe` читает локальный `linkage.xml` (`<LinkageParameter><Patient LastName="..." FirstName="..." ChartNumber="..."><Birthday>dd/MM/yyyy</Birthday><Gender>Male\|Female</Gender></Patient></LinkageParameter>`). | **DICOM C-STORE Auto-Send** на `DENTE_PACS:11112` + Hot-Folder `Common\FM\FMData\Files\Sub<YYMMD>\` (`.dcm`, `.bmp`, `.tag`). Для 3D КЛКТ — запуск `Ez3D-i.exe` на локальной папке/DICOMDIR. | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (`linkage.xml` / `VTE2Loader32.exe`); авто-экспорт Ez3D-i пути — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` |
| **2. Dentsply Sirona Sidexis 4 / XG** *(премиум РФ, Orthophos / XIOS)* | Протокол **SLIDA** (mailbox `siomin.sdx` через `sifiledb.ini` / `si-sidexis.ini`) **ИЛИ** **VDDS-Media** (`VDDS_MMI.INI`) | 1) Читать `sifiledb.ini`: секция `[FromStation0] File=<path>\siomin.sdx` + выставить `[OfficeManagement] OffManConnected=1`; 2) Дописать в `siomin.sdx` секцию `[U]` с `PatNum/ChartNum`, `LastName`, `FirstName`, датой строго **`dd.MM.yyyy`**; 3) В Sidexis 4: *Multistation → Orders can be accepted here*. | **DICOM C-STORE Auto-Send** + **VDDS-Media Stage 4/6** + SLIDA return / Hot-Folder (`C:\PDATA\...`). | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (SLIDA `sifiledb.ini` / `siomin.sdx` / `dd.MM.yyyy`); точный набор ключей `[U]` для Sidexis 4.3+ — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` |
| **3. Planmeca Romexis** *(ProMax / ProSensor)* | **PMBridge** (`DxStartW_64.exe` / `DxStart.exe`) **ИЛИ** **VDDS-Media** | `C:\Program Files\Planmeca\Romexis\pmbridge\Program\DxStartW_64.exe "<PatientID>" "<FamilyName>" "<FirstName>" "<BirthDate>" ["<Doctor>"]`. Фоновый режим самого Romexis: `Romexis.exe /PMBRIDGE` (или `/PMBRIDGE_MAXIMIZED`). | **DICOM C-STORE** + **DICOM MWL (`C-FIND`)** + **VDDS-Media** + Hot-Folder экспорта. | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (`DxStartW_64.exe` + `/PMBRIDGE`) |
| **4. Carestream / Kodak / Trophy CS Imaging v7/v8** *(RVG 5200/6200, CS 8100/9600)* | **`TW.exe`** (v7 / совместимость v8) с флагом `-P` / `-D` + `FILEDATA.txt`; для свежих v8 — `CSD.Phoenix.AcquisitionLauncher` / VDDS | `"C:\Program Files (x86)\Common Files\Trophy\TW.exe" -P<Root>\<L>.rvg\<PatDir>` (без пробела после `-P`!) или `-D<PatNum>` (CS Imaging 8). Метафайл `FILEDATA.txt`: `[Patient file]`, `NUMERO=`, `NOM=`, `PRENOM=`, `DATE=YYYYMMDD`. | **DICOM C-STORE** (CS Imaging 8) + Hot-Folder watcher по папке пациента (`.dcm`, `.rvg`/`.jpg`/`.tif` — конвертация проприетарного `.rvg` через встроенный экспорт CS Imaging в DICOM/PNG). | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (`TW.exe -P/-D`, `FILEDATA.txt`); API `AcquisitionLauncher` v8 — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` |
| **5. MyRay iRYS / NewTom NNT (Cefla)** *(Hyperion X9, GiANO)* | CLI **`NNTBridge.exe`** / iRYS CLI **ИЛИ** **VDDS-Media** | `"C:\NNT\NNTBridge.exe" /PATID "<id>" /NAME "<firstName>" /SURNAME "<lastName>" /BDATE "dd,MM,yyyy" /SEX "M\|F"` *(внимание: дата через запятые!)* | **DICOM C-STORE** + **DICOM MWL** + Hot-Folder (`C:\iRYS\Data`, `C:\NNT\Data`). | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (ключи `/PATID /NAME /SURNAME /BDATE /SEX`); нюансы iRYS 8.0+ — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` |
| **6. Genoray (Triana / Theia / PortView)** *(Papaya 3D)* | Файл `import.ini` + запуск **`triana.exe -F<path>\import.ini`** | В `import.ini`: `EXECUTE=3`, `PATIENTID=<id>`, `FIRSTNAME=`, `LASTNAME=`, `BIRTHDAY=YYYYMMDD`, `GENDER=M\|F`. Для нового **Theia** — совместимый INI/CLI-мост + DICOM. | **DICOM C-STORE** (Papaya 3D / Triana / Theia) + Hot-Folder (`C:\Triana\Data`, `C:\Genoray`). | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (Triana `-F import.ini`); параметры нового Theia/PortView — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` |
| **7. Soredex Digora (DfW / Optime) & KaVo CliniView** | **Windows Clipboard Protocol** (Digora DfW) **ИЛИ** **VDDS-Media** / CliniView CLI | При запущенном DfW запись в буфер обмена: `$$DFWIN$$ OPEN -n"<Last>, <First>" -c"<id>" -r -a` (`-r` создать если нет, `-a` фокус окна). Для новых сборок — VDDS-Media. | **DICOM C-STORE** + **VDDS-Media** + Hot-Folder (`C:\Digora`, `C:\CliniView`). | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (`$$DFWIN$$ OPEN`) |
| **8. Dürr Dental VistaSoft** *(VistaScan / VistaPano)* | **VDDS-Media** (`VDDS_MMI.INI`) + **VistaSoft PatientBridge** | Регистрация DENTE как PVS в `C:\Windows\VDDS_MMI.INI` + вызов `PatientBridge.exe` / VDDS `PATDATIMPORT`. | **VDDS-Media Stage 4–6** + **DICOM C-STORE**. | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (PatientBridge + VDDS) |

> **Критическая поправка к текущему коду DENTE (`HW-01`, `HW-02`):**
> Вся таблица `VENDOR_CLI_TEMPLATES` в `electron/src/imagingExchangeProtocols.cjs:9-42` и `packages/shared/src/hardware/dentalHardware/presets.ts` **должна быть переведена на верифицированные адаптеры выше** (`VatechLinkageXmlAdapter`, `SironaSlidaMailboxAdapter`, `PlanmecaPmBridgeAdapter`, `CarestreamTwAdapter`, `MyRayNntBridgeAdapter`, `GenorayTrianaIniAdapter`, `DigoraClipboardAdapter`, `VddsMediaMmiAdapter`) с **реальным `child_process.spawn` / `execFile` + `child.on("error")` + `child.unref()`** и запретом возвращать `{ success: true }` без реального запуска процесса или записи подтверждённого mailbox-файла!

---

### 2.3. Архитектура настоящего протокола VDDS-Media (Stufen 1–6)

**Почему VDDS-Media — главный мультипликатор Zero-IT:** один раз корректно реализовав сторону PVS в стандарте **VDDS-Media** (*Verband Deutscher Dental-Software Unternehmen e.V.*), DENTE автоматически получает совместимость сразу с **6+ европейскими и корейскими рентген-системами** (Sidexis 4, Romexis, VistaSoft, Digora/KaVo, iRYS, Owandy QuickVision), которые сами прописывают свои модули в **`C:\Windows\VDDS_MMI.INI`** при установке!

**Как работает настоящий VDDS-Media (`[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]`):**
1. **Обнаружение BVS без ручного ввода путей:** DENTE Desktop (`Electron Main`) читает `C:\Windows\VDDS_MMI.INI` (read-only — UAC не нужен!). Из секций `[BVS]` / `[MMI]` извлекается список зарегистрированных в Windows рентген-систем, их поддерживаемые стадии (`Stufe 1..6`), и пути к исполняемым модулям (`PATDATIMPORT`, `MMOINFEXPORT`, `MMOEXPORT`, `MMOVIEW`).
2. **Обмен пациентом (Stage 1 — `PATDATIMPORT`):** DENTE формирует временный INI-пакет (в `%TEMP%\dente_vdds\VDDSPAT.INI`, кодировка Windows-1252 / Windows-1251 по локали Windows — с транслитерацией fallback по настройке вендора) с обязательной секцией `[PATIENT]` и ключом **`PATID`** (строго `<= 12` алфавитно-цифровых символов — маппим короткий `patient.chartNumber` или 10-символьный base36-ключ из `patient.id`, сохраняя соответствие в БД!), `NAME`, `VORNAME`, `GEBDAT`, `READY=0 -> 1`, затем реально запускает `PATDATIMPORT` exe из `VDDS_MMI.INI` с путём к файлу обмена и ждёт флага `READY=1` (с таймаутом `5 000 мс`).
3. **Запрос списка и экспорт новых снимков (Stage 3–4 — `MMOINFEXPORT` / `MMOEXPORT`) и обратный вызов (Stage 6):** DENTE регистрирует свой лёгкий CLI-приёмник (или URL-схему `dente-vdds://`) как PVS-приёмник, либо опрашивает `MMOEXPORT` при возврате фокуса окна DENTE после рентген-сессии, автоматически подхватывая новые снимки в локальный кэш миниатюр.

---

### 2.4. Промышленная доработка встроенного DICOM SCP (`C-STORE` + `C-ECHO` + `MWL C-FIND`)

У нас уже есть рабочий pure-JS каркас `apps/api/src/services/dicom/cstoreScp/` (`pduParser.ts` + `scpServerEngine.ts`). Чтобы он **никогда не падал на 400-срезовых КЛКТ на ПК с 4 ГБ ОЗУ / 5400 RPM HDD** и устранил ручной ввод ФИО на томографе, в Волне `H2` обязательны 5 инженерных переделок:

1. **Потоковая очередь сокета (устранение гонки `HW-09`):**
   - Запрещено вешать `async`-коллбек прямо на `socket.on("data")`.
   - Правильный паттерн Node.js: синхронный буфер PDU + **явный `socket.pause()`** на время асинхронной обработки завершённого C-STORE DataSet и `socket.resume()` после отправки `C-STORE-RSP`! Это даёт естественный TCP backpressure к томографу и 100% исключает перемешивание срезов.
2. **Потоковая запись DataSet прямо на диск (0 OOM на 300 МБ Multi-Frame CBCT):**
   - Вместо `dataChunks.push(payload)` в RAM, как только приходит первый Data-PDV для `C-STORE-RQ`, открывается `fs.createWriteStream(tempPart10Path)` с предзаписанным 128-байтным преамбулом + `"DICM"` + File Meta Information (Group `0002`), и каждый PDV-чанк сбрасывается прямо на диск (с паузой сокета при `writeStream.write() === false` -> `drain`).
   - Из сохранённого файла читаются только первые `64 КБ` метаданных (`untilTag: "x7fe00010"`), затем выполняется **короткая микро-транзакция PG18** (0 файлового I/O внутри `tx` — закрывает `HW-10`!).
3. **Унификация `ingestSeriesFolder` (`studyIngestCore.ts:614-698`):**
   - Копирование файлов срезов выполняется **ДО `withTenantWriteCtx`** строго последовательно на HDD (`concurrency = 1` при `.low-spec-mode`, `2` на SSD) в staging-каталог, а внутри короткой PG TX пишутся только строки `imaging_studies` / `imaging_series` / `imaging_instances` батчами по 200 строк! При откате TX staging-файлы удаляются в `catch`.
4. **Добавление DICOM Modality Worklist SCP (`MWL C-FIND`, SOP Class `1.2.840.10008.5.1.4.31`):**
   - В `dicomProtocolConstants.ts` добавить `SOP_CLASS_MODALITY_WORKLIST_FIND = "1.2.840.10008.5.1.4.31"`.
   - В `pduParser.ts` и `scpServerEngine.ts` обработать `COMMAND_C_FIND_RQ (0x0020)`: по `ScheduledProcedureStepStartDate` (тег `(0040,0002)`) и `Modality` (`(0008,0060)`) выбрать из PG18 (`withTenantReadCtx`) пациентов, записанных на сегодня (и ±1 день) в данной клинике, и вернуть серию `C-FIND-RSP` (`STATUS_PENDING = 0xFF00`) с тегами `(0010,0010) PatientName`, `(0010,0020) PatientID`, `(0010,0030) PatientBirthDate`, `(0010,0040) PatientSex`, `(0008,0050) AccessionNumber`, `(0040,0100) ScheduledProcedureStepSequence`, завершив `C-FIND-RSP (STATUS_SUCCESS = 0x0000)`.
   - **Клинический эффект:** лаборант на томографе Vatech / Planmeca / Sirona / Carestream / MyRay жмёт кнопку «Worklist» на пульте аппарата и просто выбирает пациента из сегодняшнего расписания DENTE — 0 ручного ввода ФИО и 100% точная автопривязка при возврате КЛКТ обратно по `PatientID` + `AccessionNumber`!
5. **Привязка AE Title и автостарт SCP:**
   - Ввести таблицу/конфигурацию `dicom_ae_routes(called_ae_title VARCHAR(16), calling_ae_title VARCHAR(16) NULL, organization_id, clinic_id, default_workstation_id)` вместо попыток сматчить 16-байтный AE Title к UUID организации (`scpServerEngine.ts:390-405`).
   - Автоматически стартовать DICOM SCP (порт `11112`, настраивается) при запуске Standalone Electron / LAN-сервера клиники, если в настройках клиники включён `hardware.dicom.scp_enabled = true`.

---

### 2.5. Конвейер «Снимок у врача в карте за `<50 мс`» (Pre-Generated Thumbnail & Progressive Cache)

Почему в текущем коде просмотр снимка тормозит (`HW-10`): при открытии карточки пациента API каждый раз лезет в сырой 16-bit `.dcm` файл (`buildDicomFirstFramePreview`), перебирает файлы папки и кодирует PNG на лету, а в Electron при файле `> 4 МБ` вообще рисует SVG-заглушку (`twainWiaScannerBridge.cjs:316`).

**Целевой `<50 мс` пайплайн:**
```mermaid
sequenceDiagram
    participant XRAY as Визиограф / ОПТГ / КЛКТ
    participant INGEST as DENTE Ingest (DICOM SCP / Hot-Folder / VDDS)
    participant THUMB as Fast Preview Generator (Off-TX Worker)
    participant PG as PG18 (imaging_studies + xray_scans)
    participant UI as Карта пациента (React + Service/Memory Cache)

    XRAY->>INGEST: Новый файл (.dcm / .png / .bmp / .jpg)
    INGEST->>INGEST: 1. Запись оригинала на диск (Staging -> PACS Tenant Dir)
    INGEST->>THUMB: 2. Извлечь 16-bit Window/Level -> WebP/PNG (thumb 320px + view 1600px, <25 мс)
    THUMB-->>INGEST: Сохранить рядом `<sopUid>.thumb.webp` (15-40 КБ) + `<sopUid>.view.webp` (120-250 КБ)
    INGEST->>PG: 3. Короткая TX (<5 мс): INSERT study/instance + preview_path + auto-bind patient
    PG-->>INGEST: COMMIT OK
    INGEST->>UI: 4. WS IMAGING_STUDY_INGESTED { studyId, patientId, thumbUrl, viewUrl }
    UI->>UI: 5. Instant Prefetch & Render в карте (<50 мс от клика, 0 блокировки на ИИ!)
```

- **Жёсткие SLA-ограничения:**
  1. Превью `<sopUid>.thumb.webp` (320px, ~25 КБ) и `<sopUid>.view.webp` (полное 8-bit Windowed разрешение для RVG/ОПТГ, ~150 КБ) отдаются статическим/потоковым роутом с `Cache-Control: private, max-age=31536000, immutable` и `ETag` — браузер/Electron открывает снимок за **5–25 мс**!
  2. Полный 16-bit DICOM (для точных замеров плотности Хаунсфилда, инверсии и 3D MPR) подгружается в фоне или по клику «Измерения / 3D MPR» / «Открыть в Ez3D-i / Sidexis / Romexis» (`launchExternalCtViewer`).
  3. **Никакого автозапуска нейросети на открытии снимка** (Мандат 8e / Часть 7 §5 Конституции): ИИ-анализ рентгена запускается **строго по явной кнопке врача**.
  4. **Уничтожение SVG-заглушки:** `getAnatomicalDentalPreviewDataUri` (`dentalHardwareCatalog.cjs:278`) **удаляется полностью** — если файл ещё декодируется или повреждён, UI честно показывает нейтральный скелетон/иконку с кнопкой «Открыть оригинал», никогда не подсовывая нарисованный зуб!

### 2.6. Настоящий TWAIN / WIA захват без C++ `node-gyp`

- **Для WIA (документ-сканеры, МФУ, USB-камеры Windows 10/11):** нативный PowerShell/COM скрипт через `WIA.CommonDialog.ShowAcquireImage()` (поддерживается из коробки на любой Windows 10/11 без установки внешних DLL!) сохраняет скан во временный файл `%TEMP%\dente_wia\<uuid>.png` и передаёт путь в Electron Main -> API.
- **Для TWAIN 2.x (прямые USB-визиографы без вендорного ПО или с TWAIN-драйвером):** вместо несобираемого `node-gyp` C++ модуля использовать **изолированный крошечный подписанный sidecar-бинарник `dente-twain-helper.exe` (32-bit x86!)** — критический нюанс Windows: **95% стоматологических TWAIN-драйверов `.ds` в `C:\Windows\twain_32\` являются 32-битными (`x86`)**, а Electron работает в 64-битном процессе (`x64`) и физически не может загрузить 32-битный `.ds` в свой процесс! Отдельный 32-битный helper-процесс, запускаемый через `execFile("dente-twain-helper.exe", ["--list" | "--acquire", "--source", name, "--out", filePath])`, решает проблему 32-bit/64-bit thunking раз и навсегда и при падении кривого китайского драйвера визиографа **не роняет DENTE CRM!**

---

*(Разделы 3–6 дописываются инкрементально после верификации следующих доменов через `search_web`.)*
