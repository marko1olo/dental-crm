# DENTE Dental CRM — Архитектура Интеграций Стоматологического Оборудования, Рентген-Мостов, ККТ/POS РФ и Zero-IT Windows Deployment («Убийца 80% звонков в техподдержку»)

> **Метаданные документа (SSOT Horizon v2)**
> - **Дата актуального форензик-среза:** `2026-12-04` (ветка `main`, `HEAD = a8290c3294`, поверх слитых волн **`097177414e` [H1+H2]**, **`b0a3415b3b` [B6]**, **`6af0e80ccd` [S5-A]**, **`121953f7fa` [F6]**, **`236a91c06d` [ROT-014 Squash]**, **`V2.9-B/C/D` [`0316`, `1cacea2afd`, `a8290c3294`, `f91f2bd2c4`]**, **`V3-B1` [`0317`]** и **`V3-B2` [`0318`]**; на диске также занят **`0319_v3_b3_*`**)
> - **Автор роли:** Principal Hardware, Medical Imaging Protocols (VDDS-Media / SLIDA / DICOM SCP / TWAIN-WIA), Fiscal/Acquiring (54-ФЗ / ФФД 1.2 / POS / СБП НСПК) & Windows Zero-IT Infrastructure Architect
> - **Назначение документа:** Единый архитектурный чертёж для построения «неубиваемого» аппаратного и инфраструктурного контура частной стоматологии РФ без штатного сисадмина — от 1-файлового `.exe` и автонастройки локальной сети до рентген-систем, безопасного приёма чужих КТ-флешек, Dual-Mode мобильного фотопротокола/2D-сканера, 2-го монитора кресла, ККТ (с 30-дневным монитором ФН/ОФД `tag 1097`), POS-терминалов, автоклавов, 3D-сканеров и самолечения сбоев.
> - **Синхронизация с соседними мастер-планами `v2-horizon/`:**
>   - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — сквозная очередность `Эшелон 0 → Эшелон 5`; актуальная вершина DDL на диске — `0000_canonical_baseline.sql` + `0315..0319` (`V3-B3`), поэтому новая миграция этого чертежа переведена в линейный слот **`0329`** (`H2-Delta..H6`, без коллизий с `0315..0328`);
>   - [`BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) — стык с **`B6`** (`✅ DONE`: Electron staging, DPAPI Vault, PG18 supervisor, atomic updater), **`B3`** (финансовый леджер `*Kopecks`, `fiscal_receipt_queue`, возвраты) и **`B5`** (`OutboundCircuitBreaker`, единый DLQ);
>   - [`ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md) — стык с **`S1-DDL`** (`workstation_profiles`, `clinic_hardware_devices.workstation_id`, `clinic_encrypted_secrets`), **`S4`** (10 живых connection testers из `2a1fc4585d`), **`S5-A`** (`✅ DONE`: IPC parity + `workstation.json`) и **`S6`** (IT-Admin консоль);
>   - [`FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md) — стык с **`F6`** (`✅ DONE`: Android APK / Tablet Chairside + `TabletPatientHandoffOverlay` + `ChairsidePhotoQrBridgeModal`) и **`F5`** (`✅ DONE`: голосовой Copilot, требующий Secure Context / HTTPS в LAN);
>   - [`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md) — стык с 4-режимным Мастером сети (`Step 0`), устранением `http://:4100` vs `https://:4443` разрыва (`G-01..G-03`), `Warm LAN Standby` и 4-тирным хранением медиа (`Tier 1` скаут-превью `<= 1 МБ` + `Cold Media Offload`).
> - **Принцип верификации (T.A.R.S. 100% честность / 80% скепсис):**
>   - Каждый вывод по живой кодовой базе проверен прямым чтением `[ФАЙЛ:СТРОКА]` после `HEAD = a8290c3294` (`2026-12-04`).
>   - Протокольные и нормативные требования РФ (ФФД 1.2 2025–2026, УСН НДС 5%/7%, Разрешительный режим ЧЗ/МДЛП, АТОЛ ДТО 10, Штрих-М, `sb_pilot`, Inpas `DualConnector`, СБП НСПК, VDDS-Media, SLIDA, Authenticode/SmartScreen) верифицированы по официальной документации с маркировкой **`[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]`** vs **`[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]`**.

---

## Мастер-Оглавление (TOC)

- **[Раздел 0. Executive Summary: физическая реальность клиники РФ и архитектура `DENTE Local Hardware Bus`](#раздел-0-executive-summary-физическая-реальность-клиники-рф-и-архитектура-dente-local-hardware-bus)**
- **[Раздел 1. Форензик-вердикт AS-IS (`2026-12-04`): честная ревизия слитых волн `H1+H2`, `B6`, `S5-A`, `F6`, `V2.9-B/C` и 6 открытых системных пробелов](#раздел-1-форензик-вердикт-as-is-2026-12-04-честная-ревизия-слитых-волн-h1h2-b6-s5-a-f6-v29-bc-и-6-открытых-системных-пробелов)**
- **[Раздел 2. Энциклопедия и архитектура рентген-мостов РФ (8 систем, VDDS-Media, SLIDA, DICOM C-STORE/MWL SCP, кодировки, `<50 мс` кэш и 32-bit TWAIN)](#раздел-2-энциклопедия-и-архитектура-рентген-мостов-рф)**
- **[Раздел 3. Боевой конвейер ККТ РФ, Облачных Касс и ФФД 1.2 (2025–2026): идемпотентность, УСН НДС 5%/7%, авансы и Разрешительный режим](#раздел-3-боевой-конвейер-ккт-рф-облачных-касс-и-ффд-12-20252026)**
- **[Раздел 4. Прямой банковский эквайринг (POS-терминалы), СБП НСПК и Сага Атомарности Оплаты](#раздел-4-прямой-банковский-эквайринг-pos-терминалы-сбп-нспк-и-сага-атомарности-оплаты)**
- **[Раздел 5. Прочая периферия и следующий горизонт стоматологического железа (`H5`)](#раздел-5-прочая-периферия-и-следующий-горизонт-стоматологического-железа-h5)**
- **[Раздел 6. Zero-IT Windows Deployment (`.exe` NSIS/WiX), LAN-топология, локальный HTTPS и Антивирусный Иммунитет](#раздел-6-zero-it-windows-deployment-exe-nsiswix-lan-топология-локальный-https-и-антивирусный-иммунитет)**
- **[Раздел 7. «Убийца 80% звонков в техподдержку»: Plug-and-Play Мастер Оборудования, Self-Healing и Автосбор пакета диагностики](#раздел-7-убийца-80-звонков-в-техподдержку-plug-and-play-мастер-оборудования-self-healing-и-автосбор-пакета-диагностики)**
- **[Раздел 8. Мастер-План Исполнения `H1–H2 (Delta) → H3 → H4 → H5 → H6`, DDL `0329`, Контракты, HIL-Эмуляторы и Чеклист Анти-Ошибок](#раздел-8-мастер-план-исполнения-h1h2-delta--h3--h4--h5--h6-ddl-0329-контракты-hil-эмуляторы-и-чеклист-анти-ошибок)**

---

## Раздел 0. Executive Summary: физическая реальность клиники РФ и архитектура `DENTE Local Hardware Bus`

### 0.1. Физическая реальность частной стоматологии РФ (1–5 кресел, 0 штатных сисадминов)

Целевой заказчик DENTE Dental CRM (Мандат 8n / 8t) — частная стоматологическая клиника на 1–5 кресел или соло-врач. В 90% таких клиник **нет штатного системного администратора**, а ИТ-ландшафт состоит из разнородного, часто ненового «зоопарка»:

- **Ресепшен (обычно главный ПК / сервер клиники):** Windows 10/11 x64 (4–8 ГБ ОЗУ, нередко 5400 RPM HDD или бюджетный SATA SSD), к которому по USB/COM/LAN подключены фискальный регистратор (**АТОЛ 11Ф/22ПТК/27Ф/30Ф**, **Штрих-М/Poscenter** или смарт-терминал **Эвотор**), банковский пинпад (**Сбербанк PAX/Verifone/Ingenico**, **Inpas**, **Т-Банк**), лазерный принтер А4, опционально термопринтер чеков/этикеток и 2D-сканер DataMatrix.
- **Кабинеты врачей (1–5 кресел):** ПК на Windows 10/11 с локально установленным рентген-ПО (**Vatech EzDent-i/Ez3D-i**, **Dentsply Sirona Sidexis 4**, **Planmeca Romexis**, **Carestream CS Imaging**, **MyRay iRYS**, **Genoray**, **Digora**, **Dürr VistaSoft**) и USB-визиографом, плюс планшеты врачей/пациентов (iPad / Android APK `F6`) по клиник-Wi-Fi.
- **Стерилизационная (ЦСО) и зуботехнический контур:** автоклав класса B (**Melag**, **Euronda**, **W&H Lisa**) с USB/LAN-логами, термопринтер бирок ЦСО (TSPL/ZPL) и интраоральный 3D-сканер (**3Shape TRIOS**, **Medit**, **Shining 3D**, **iTero**).
- **Антивирусная и сетевая среда РФ 2025–2026:** Windows Defender + SmartScreen (где EV-сертификат больше не даёт мгновенного байпаса!), **Kaspersky Standard / Endpoint Security**, **Dr.Web**, динамические IP от офисного роутера (без белого IP и без доменного AD) и жёсткое требование браузеров iOS/Android/Chrome на **HTTPS (Secure Context)** для работы микрофона голосовой диктовки (`getUserMedia`).

**Пять корневых причин, порождающих 80% обращений в техподдержку при внедрении CRM:**
1. **Рентген-разрыв:** нажатие «Сделать снимок» не открывает карту нужного пациента (или ломает кириллицу в `linkage.xml` / `siomin.sdx` / `VDDSPAT.INI`), либо возврат КЛКТ/RVG требует ручного экспорта на Рабочий стол.
2. **Фискально-эквайринговый разрыв:** двойное пробитие чека при сетевом обрыве, рассинхрон суммы между POS-терминалом и CRM, падение оплаты при обрыве питания между «Банк одобрил» и «ККТ пробила», либо невозможность принять СБП/онлайн-оплату без облачной кассы.
3. **Сетевой и SSL-разрыв LAN:** сервер клиники слушает только `127.0.0.1`, Windows Firewall режет порты `4443/4101/11112`, а при открытии с планшета по незащищённому `http://192.168.x.x` блокируются микрофон (`getUserMedia`) и PWA/WebCrypto. Для LAN без интернета используется fallback `Local Clinic CA`, а при наличии интернета/DNS приоритетен Wildcard HTTPS **`*.<clinicHexId>.lan.dentecrm.ru:4443`** (Let's Encrypt без ручной установки профиля на iPad).
4. **Драйверный и COM-дрейф:** переткнули USB-кабель ККТ или сканера → Windows переназначила `COM3 → COM5`, спулер печати завис, 24-часовая смена истекла, а браузерная вкладка вообще не видит локальные COM/USB устройства.
5. **Антивирусный и инсталляционный разрыв:** неподписанный `.exe`, отсутствие VC++ Runtime для PG18, карантин Kaspersky/SmartScreen на распаковке `postgres.exe` и паника персонала перед «сырой» ошибкой `ECONNREFUSED`.

---

### 0.2. Целевая системная архитектура: сквозная шина `DENTE Local Hardware Bus`

Фундаментальная архитектурная истина: **веб-браузер изолирован от операционной системы и никогда не сможет надёжно работать с `sb_pilot.exe`, 32-битным TWAIN `.ds`, `VDDS_MMI.INI`, Win32 `WritePrinter`, USB `VID:PID` и Windows Firewall**. При этом в реальной клинике часть рабочих мест запускает нативный **DENTE Desktop (Electron)**, а часть (например, второй компьютер ресепшена или браузер врача) может открывать CRM по LAN-URL сервера.

Поэтому вся периферия рабочего места унифицируется через **единый локальный транспортный слой `DENTE Local Hardware Bus`**, который имеет **две равноправные точки входа** с идентичным JSON/Zod контрактом:
1. **Встроенный в Electron Main Process** (нулевой оверхед: вызов через `window.denteDesktopNative.*` IPC).
2. **Опциональный локальный агент `DENTE Hardware Bridge` (`127.0.0.1:4190`, WSS/HTTPS + одноразовый токен спаривания рабочего места)** — один и тот же код драйверов `electron/src/*.cjs`, упакованный как лёгкий tray-сервис для браузерных рабочих мест на Windows. Это закрывает структурный разрыв между `apps/api/src/routes/settingsV2/testers/hardwareAndStorageTesters.ts` (который ждёт `KKT_BRIDGE_URL` / `LOCAL_PRINT_BRIDGE_URL`) и Electron!

```mermaid
flowchart TB
    subgraph SERVER["Сервер клиники (Главный ПК Windows или Облако · API :4100 / HTTPS :4443)"]
        API["Fastify API (routeFactories + unifiedAuthPerimeter)<br/>Unified Fiscal Router · Payment Saga · Settings V2 Testers"]
        PG["PostgreSQL 18 (FORCE RLS · dente-hdd.conf)<br/>workstation_profiles · clinic_hardware_devices<br/>fiscal_receipt_queue · payment_sagas · dicom_ae_routes"]
        DICOM_SCP["Встроенный DICOM SCP (:11112 · Auto-Start)<br/>C-ECHO + Streaming C-STORE + Filtered MWL C-FIND<br/>(ISO_IR 192 / ISO_IR 144 / Translit per AE)"]
        THUMB["Off-TX Preview Pipeline<br/>320px thumb.webp + 1600px view.webp (<50ms UI)"]
        CLOUD_ADAPT["Cloud Adapters (OutboundCircuitBreaker + KeyRing Vault)<br/>АТОЛ Онлайн v5 · Ferma · OrangeData · CloudKassir<br/>СБП НСПК (Т-Банк · Сбер · Точка) · ЧЗ CDN codes/check"]
        LAN_TLS["Zero-IT LAN HTTPS & Discovery<br/>*.clinic.lan.dentecrm.ru :4443 · Local CA fallback · UDP :4101 · mDNS"]
    end

    subgraph WORKSTATION["Конкретный ПК (Ресепшен / Кабинет / ЦСО · workstation_id)"]
        UI["DENTE Web/Desktop UI (Renderer / Browser)"]
        subgraph BUS["DENTE Local Hardware Bus (Electron Main IPC  ИЛИ  Tray Agent 127.0.0.1:4190)"]
            SELF["Self-Healing & PnP Discovery Engine<br/>USB VID:PID+Serial COM Rebind · Registry Scan · Firewall · Spooler"]
            XRAY["Imaging & 3D Bridge Router<br/>VDDS-Media · SLIDA · Vendor CLI (CP1251/UTF8) · Hot-Folder<br/>32-bit TWAIN Sidecar · WIA · 3Shape/Medit/Shining STL"]
            KKT["Local KKT Router (Deterministic UUID Idempotency)<br/>АТОЛ ДТО 10 (/api/v2/requests) · Штрих-М (FF46/FF45)<br/>KkmServer · Эвотор Local"]
            POS["Physical POS Terminal Router<br/>Сбербанк sb_pilot.exe · Inpas DCService XML · Т-Банк POS"]
            PERI["Peripherals & Sterilization Router<br/>Win32 RAW ESC/POS & TSPL/ZPL · Virtual COM 2D Scanner<br/>Melag/Euronda/W&H Autoclave Log Importer"]
        end
    end

    subgraph MOBILE["Планшет врача / Пациент (iPad / Android APK F6)"]
        TAB["Chairside Tablet & Patient Handoff<br/>HTTPS LAN (getUserMedia OK) · Подпись ИДС · Показ СБП QR"]
    end

    UI <-->|"Electron IPC / Signed Localhost :4190"| BUS
    UI <-->|"HTTPS/WSS (Loopback WS Upgrade / LAN)"| API
    TAB <-->|"HTTPS :4443 (Wildcard DNS / Local CA fallback) / Relay"| API
    API <--> PG
    API <--> CLOUD_ADAPT
    DICOM_SCP -->|"Streaming Part 10 -> Off-TX"| THUMB --> PG
    DICOM_SCP -.->|"WS IMAGING_STUDY_INGESTED (<50ms)"| UI
    XRAY -->|"Launch Patient / Capture Return / STL"| THUMB
    KKT -->|"Fiscal Result (FN/FD/FPD)"| API
    POS -->|"POS Approved (RRN/AuthCode/Slip)"| API
    PERI -->|"SanPiN Cycles / DataMatrix / Labels"| API
```

**Шесть нерушимых архитектурных инвариантов `DENTE Local Hardware Bus`:**
1. **Zero C++ `node-gyp` Hell:** все локальные протоколы реализуются на чистом Node.js (`fetch`, `net.Socket`, `execFile`/`spawn`) и крошечных подписанных out-of-process sidecar-утилитах (только там, где Windows физически требует Win32/32-bit x86 — например, `dente-twain-helper.exe` для 32-битных `.ds`-драйверов). Ноль пересборок нативных `.node` модулей при обновлении Electron и полная краш-изоляция: падение кривого драйвера визиографа никогда не роняет DENTE.
2. **Строгий скоуп `workstation_id`:** каждое физическое устройство привязано к `workstation_profiles.id` (кабинет/ресепшен) либо явно помечено `workstation_id = NULL` (сетевое устройство клиники: LAN-принтер, DICOM SCP, облачная касса).
3. **Атомарная Сага Оплаты без блокировки кресла (Мандат 8e):** обрыв связи с ККТ или отсутствие бумаги **никогда** не откатывают подтверждённый платёж в PG18 и не вызывают двойное списание/двойной чек — все ретраи защищены детерминированным `client_mutation_id` (UUIDv7) на всех слоях (`POS → PG18 → АТОЛ uuid / Cloud KKT external_id`).
4. **Рентген до глаз врача `< 50 мс`:** декодирование 16-bit DICOM и генерация WebP-превью происходят **один раз** при инжесте вне PG TX; карта пациента открывает снимок мгновенно как immutable-кеш без автозапуска ИИ.
5. **100% честная телеметрия (Zero Fake Online, Мандат 8bi):** ни один драйвер, тестер или IPC-канал не возвращает `online: true` / `success: true` без верифицированного ответа устройства/ОС.
6. **Zero-IT Self-Healing by Default:** если сбой имеет стандартную причину (переехал COM-порт, протухла 24ч смена ККТ, закрыт порт Firewall, повис спулер печати), система не кидает код ошибки, а предлагает действие «Исправить сейчас» или чинит привязку автоматически.

---

## Раздел 1. Форензик-вердикт AS-IS (`2026-12-04`): честная ревизия слитых волн `H1+H2`, `B6`, `S5-A`, `F6`, `V2.9-B/C` и 6 открытых системных пробелов

За `02.12 → 04.12.2026` в `main` были интегрированы крупнейшие аппаратно-инфраструктурные волны: **`097177414e` (`H1+H2`)**, **`b0a3415b3b` (`B6`)**, **`6af0e80ccd` (`S5-A`)**, **`121953f7fa` (`F6`)**, **`2a1fc4585d` (`Horizon-B` 10 connection testers)** и **`V2.9-B/C/D` (`0316`, `a8290c3294`)**. Ниже приведён **беспристрастный T.A.R.S.-вердикт по живому коду**, отделяющий реально закрытый фундамент от оставшихся корневых архитектурных разрывов.

### 1.1. Что уже реально построено на боевом уровне (`✅ VERIFIED IN LIVE CODE`)

| Волна / Коммит | Проверенные модули `[ФАЙЛ:СТРОКА]` | Фактический инженерный статус (Здоровое ядро — развивать без сноса) |
|---|---|---|
| **`B6`** (`b0a3415b3b`) | `electron/scripts/stage-desktop-resources.mjs:1-424`<br/>`electron/src/desktopSecretVault.cjs:1-452`<br/>`electron/src/pg18ProcessManager.cjs:1-341`<br/>`electron/src/embeddedServerSupervisor.cjs:1-806`<br/>`electron/src/windowLifecycleAndUpdater.cjs:1-498` | **Зрелый каркас Standalone Desktop.** Воспроизводимый staging PG18 + pruned API `node_modules` + `drizzle/*.sql` + `web/dist`; честный Windows DPAPI (`electron.safeStorage`) с запретом plaintext и одноразовым Recovery Key Sheet; прямой запуск `initdb`/`pg_ctl` с HDD-профилем `dente-hdd.conf` (`shared_buffers=256MB`, `max_connections=25`, `synchronous_commit=on`); таймаут старта API `45 000 мс` + прогресс `dente:startup-progress`; GPU crash-loop fallback (`--disable-gpu` после 2 падений); атомарный пре-апдейт бэкап + `pg_ctl stop -m fast` + холодная копия PGDATA + 60s health-check с автооткатом. |
| **`S5-A`** (`6af0e80ccd`) | `electron/preload.cjs:1-122`<br/>`electron/src/ipcHandlers.cjs:1-223`<br/>`electron/src/workstationIdentityBridge.cjs:1-448`<br/>`apps/api/src/routes/hardware.ts:365-390,837-967`<br/>`apps/api/src/db/schema/hardware.ts:22-70` | **Полный паритет IPC и изоляция рабочих мест.** Все 60+ IPC-каналов проброшены в `window.denteDesktopNative`; стабильный паспорт машины `workstation.json` (`HKLM\...\MachineGuid` → SHA-256 fingerprint); колонки `workstation_id`/`clinic_id`/`chair_id` в `clinic_hardware_devices` (`DDL 0310`); `POST /api/hardware/devices/sync` изолирован строго по `workstation_id` (больше не стирает оборудование соседних кабинетов); SVG-заглушка зуба и хардкод фамилии в сканере КТ физически удалены. |
| **`H1+H2`** (`097177414e`) | `apps/api/src/services/kkt/FiscalReceiptFactory.ts:170-231`<br/>`apps/api/src/services/hardware/kktModules/kktProtocolFraming.ts:141-665`<br/>`apps/api/src/services/fiscalResilience/fiscalQueueManager.ts:57-326`<br/>`electron/src/kktHardwareDriver.cjs:1-437`<br/>`electron/src/imagingExchangeProtocols.cjs:1-890`<br/>`electron/src/printerAndSerialBridge.cjs:16-552`<br/>`apps/api/src/services/dicom/cstoreScp/{scpServerEngine.ts,pduParser.ts}`<br/>`apps/api/src/services/dicom/ingest/studyIngestCore.ts:633-974`<br/>`apps/api/src/routes/sbp/sbpQrService.ts:53-124`<br/>`apps/api/src/services/sberbankClient.ts:95-290` | **Закрыты критические баги HW-01..HW-18 на базовом уровне.** Исправлены биты СНО тег 1055 (`esxn=16, psn=32`) и добавлены ставки НДС 5%/7%/5/105/7/107; АТОЛ ДТО 10 переведён на `POST/GET /api/v2/requests`; Штрих-М получил `ENQ/NAK/ACK` handshake и `encodeWindows1251`; `FiscalQueueManager` объединён с `FiscalQueueRetryWorker`; `launchCliBridge` реально вызывает `spawn(..., { shell: false })` и формирует файлы `linkage.xml` / `VDDSPAT.INI` / `siomin.sdx` / `FILEDATA.txt` / `import.ini` / `$$DFWIN$$ OPEN`; добавлены Win32 `WritePrinter` RAW-печать, извлечение USB `VID/PID`, честный статус `Win32_Printer`, допуск подпапок `ProgramData`/`Program Files` (с блоком UNC и системных каталогов) и `routeFactories` на `hardware.ts` & `dicomReceiverRoutes.ts`; в DICOM SCP убрана гонка `socket.on("data")` через `socket.pause()/resume()`, добавлен потоковый Part 10 `WriteStream`, базовый MWL `C-FIND`, а копирование срезов в `studyIngestCore.ts` вынесено из PG TX (`copyConcurrency=1`); `SberbankClient` переведён на `ClinicSecretVaultService` + `OutboundCircuitBreaker`, а СБП честно возвращает `501 SbpNotConfiguredError` в prod без провайдера. |
| **`Horizon-B` + `V2.9-B/C` + `F6`** (`2a1fc4585d`, `121953f7fa`, `a8290c3294`) | `apps/api/src/routes/settingsV2/testers/hardwareAndStorageTesters.ts:1-597`<br/>`apps/api/src/routes/photoBridgeRoutes.ts:113-200`<br/>`apps/api/src/routes/lanNetworkModules/*.ts`<br/>`apps/web/src/components/photography/ChairsidePhotoQrBridgeModal.tsx:1-402` | **Живые тестеры, `public_route_index` в Photo Bridge и модульный `lanNetwork`.** 10 тестеров подключений (`S4`) с 5s таймаутом и `OutboundCircuitBreaker`. В `photoBridgeRoutes.ts:132-193` уже подключён `public_route_index` (`upsertPublicRouteIndex` / `resolvePhotoBridgeSessionJobRow` / `deletePublicRouteIndex` — 0 `withSuperuserBypass`!), лимит 25 МБ и `validateUploadMagicBytes`. `lanNetwork.ts` разбит в `V2.9-C Batch-2` (`a8290c3294`) на 3 модуля в `lanNetworkModules/`. **НО открыты 3 конкретных бага в живом коде:** (1) `ChairsidePhotoQrBridgeModal.tsx:54-56` всё ещё строит QR как `${window.location.origin}/#photo-bridge?token=...` (мёртвый `127.0.0.1` в `.exe`!) и поллит каждые 2с (`L153, L178`); (2) `apps/cloud-relay/src/chunkProtocol.ts:379-400` не включает `/api/photo-bridge` в `ALLOWED_RELAY_ROUTES`; (3) `kktStatusChecker.ts:1-200` не читает `tag 1097/1098` ОФД, а `ctDownloadsScanner.cjs:142-227` сканирует только `Downloads` по именам без `DICOMDIR`/`DICM` magic и без карантина чужих `.exe` с флешек. |

---

### 1.2. Шесть корневых системных пробелов, остающихся открытыми (`GAP-01..GAP-06` → цель волн `H3–H6`)

Вместо списка мелких косметических придирок — **6 фундаментальных архитектурных разрывов**, каждый из которых в одиночку способен сорвать боевое внедрение в реальной клинике:

| ID | Системный разрыв | Доказательство в живом коде `[ФАЙЛ:СТРОКА]` | Бизнес- и клинический удар в реальной клинике | Целевая волна |
|---|---|---|---|---|
| **GAP-01** | **Фискальный контур не завершён для боя:** отсутствие детерминированной идемпотентности АТОЛ `uuid`, устаревшие команды Штрих-М, 0% облачных касс и 0% Разрешительного режима ЧЗ | `kktProtocolFraming.ts:348` (свежий `randomUUID()` на каждый retry!); `kktHardwareDriver.cjs:268-297` (команды `0x80`/`0x85` вместо ФФД 1.2 `FF46/FF45/FF4D`); 0 адаптеров АТОЛ Онлайн v5 / Ferma / OrangeData / CloudKassir / Эвотор / KkmServer; нет тега `1260` (`codes/check` CDN) и 24ч сторожа смены | **Риск двойного пробития чека** при обрыве HTTP-ответа АТОЛ; отказ печати ФФД 1.2 на новых прошивках Штрих-М; невозможность законных онлайн-оплат Портала и работы соло-клиник на облачной кассе; штрафы при продаже маркированных медизделий/препаратов. | **`H3`** |
| **GAP-02** | **0% физических банковских POS-терминалов, 0% реальных СБП-адаптеров банков и нет Crash-Safe Саги Оплаты** | `packages/shared/src/fiscal/sberPosTypes.ts` (только типы без транспорта); нет `sb_pilot.exe`, Inpas `DCService`, Т-Банк POS; `sbpQrService.ts:63-124` (абстрактный `fetch`, 0 конкретных банковских адаптеров Т-Банк/Сбер/Точка и 0 возвратов СБП); нет таблицы/автомата Саги «POS → Ledger → ККТ» | Администратор продолжает руками вбивать суммы на пинпаде (ошибки на порядок, возвраты, скандалы); СБП не работает «из коробки» ни с одним банком РФ; при моргании света между «Банк списал» и «ККТ пробила» деньги теряются из учёта или чек не выходит. | **`H4`** |
| **GAP-03** | **Рентген/DICOM контур не доведён до `<50 мс` и реального парка аппаратов РФ** | `scpServerEngine.ts:175-246,471,541` (MWL игнорирует фильтры запроса и всегда шлёт `ISO_IR 192` + `Sex="O"`, `resolveTargetOrganizationId` использует `this.calledAeTitle` вместо `calledAe` из ассоциации, нет таблицы `dicom_ae_routes` и автостарта SCP); `studyIngestCore.ts` не генерирует `thumb.webp`/`view.webp`; `imagingExchangeProtocols.cjs:731` пишет `linkage.xml` в `tmpdir` (а `VTE2Loader32.exe` ждёт его рядом с `.exe`!) и пишет INI в UTF-8 вместо CP1251 для ANSI-софта; нет 32-bit x86 TWAIN sidecar | Старые аппараты Sirona/Vatech/Digora ломают кириллицу в Worklist; нет маршрутизации нескольких томографов по AE Title; открытие снимка в карте тормозит на декодировании 16-bit DICOM на лету; 32-битные USB-визиографы TWAIN не работают под 64-битным Electron. | **`H2-Delta`** + **`H5`** |
| **GAP-04** | **Инфраструктурный разрыв LAN, Loopback WS/SSE и Zero-IT Packaging** | `electron/src/loopbackHttpServer.cjs:43-57,142-151` (**нет WebSocket `upgrade` прокси**, жёсткий `timeout: 15000` рубит SSE ИИ и загрузку КЛКТ!); `embeddedServerSupervisor.cjs:485` жёстко прибивает `API_HOST: "127.0.0.1"` (другие ПК не могут подключиться к серверу!); `electron-builder.json` без Authenticode подписи, без NSIS-мастера «Сервер / Клиент», без правил Windows Firewall, без VC++ Runtime и без `hardware-probe.ps1`; нет решения локального HTTPS в LAN | WebSocket уведомления и голосовой Gemini Live BiDi рвутся через loopback; врачи в Кабинете 2 и на iPad/Android не видят сервер клиники; браузеры на планшетах **блокируют микрофон `getUserMedia`** по `http://192.168.x.x`; SmartScreen и Касперский режут инсталлятор. | **`H6`** |
| **GAP-05** | **Отсутствует контур периферии следующего поколения (`H5`)** | Нет импортера логов автоклавов (Melag/Euronda/W&H), нет автозахвата STL/PLY/OBJ из 3D-сканеров (3Shape/Medit/Shining 3D) в карту и лаб-наряд, нет Virtual COM / HID-перехвата 2D-сканеров без потери фокуса врача, нет единого агента `127.0.0.1:4190` для браузерных рабочих мест | Медсестра вручную переписывает десятки циклов автоклава в журнал; ортопед вручную таскает 3D-сканы флешкой в лабораторию; сканирование DataMatrix пачки перчаток печатает мусор прямо в дневник приёма врача. | **`H5`** |
| **GAP-06** | **Отсутствует слой Zero-IT Onboarding Железа, Self-Healing и быстрый Support Bundle** | `hardwareAndStorageTesters.ts` изолирован от Electron IPC; нет авто-перепривязки уехавшего COM-порта по USB Serial/VID:PID, нет авто-диагностики Firewall/Spooler/Смены и мгновенного анонимизированного пакета диагностики | Поддержка продолжает тратить часы на AnyDesk для поиска переехавшего COM-порта, застрявшей очереди печати и закрытого порта брандмауэра. | **`H6`** |

---

## Раздел 2. Энциклопедия и архитектура рентген-мостов РФ

### 2.1. Двунаправленный клинический цикл («мгновенно туда — `<50 мс` обратно»)

Работа врача с диагностикой состоит из двух неразрывных плеч:
- **Плечо А (Outbound Patient Launch):** врач в карте пациента или визите нажимает «Сделать снимок» / «Открыть КТ» → локальная шина `workstation_id` передаёт идентификатор карты, ФИО, дату рождения, пол (и опционально номер зуба FDI) в установленное на этом ПК рентген-ПО. Программа открывается сразу на карте пациента — **0 ручного ввода, 0 дублей карт**.
- **Плечо Б (Inbound Capture `< 50 мс`):** после экспозиции снимок возвращается в DENTE без ручного экспорта на Рабочий стол через иерархию каналов (от самого надёжного к универсальному):
  1. **Встроенный DICOM C-STORE + MWL SCP (`DENTE_PACS:11112`)** — основной промышленный канал для всех КЛКТ, ОПТГ и современных RVG-комплексов.
  2. **VDDS-Media Stage 3–6 / Return-файл** — двусторонний стандарт европейского ПО (Sidexis, Romexis, VistaSoft, Digora, iRYS).
  3. **Hot-Folder Watcher** (рекурсивный `fs.watch` + проверка стабильности размера) — универсальный безотказный перехват для бюджетных USB-визиографов (Woodpecker, Eighteeth, Handy, Xpect Vision) и legacy-инсталляций.
  4. **Прямой захват WIA / 32-bit TWAIN Sidecar** — для датчиков без собственного ПО и документ-сканеров.

---

### 2.2. Верифицированная матрица 8 рентген-систем РФ и критические системные нюансы

| Вендор / ПО (рынок РФ) | Плечо А (Запуск из DENTE) | Точный формат / критические системные требования | Плечо Б (Возврат в DENTE) | Верификация |
|---|---|---|---|---|
| **1. Vatech EzDent-i / Ez3D-i / EasyDent** *(лидер РФ)* | `linkage.xml` + запуск `VTE2Loader32.exe` (v3.0+) / `VTEzDent-iLoader32.exe` (v2.3.6-) / **CleverOne** | **КРИТИЧНО:** `VTE2Loader32.exe` читает `linkage.xml` **из своей собственной рабочей папки** (`C:\Program Files (x86)\VATECH\EzDent-i\Bin\`), а не из `%TEMP%`! Нужна проверка прав записи на эту папку в Мастере (`H6`), либо автоматический fallback на `VTEzBridge` / `CleverOne`. Обязательны все 4 поля (`LastName`, `FirstName`, `Birthday` `dd/MM/yyyy`, `Gender` `Male\|Female`) — без них EzDent-i отклоняет привязку! | **DICOM C-STORE Auto-Send** → `DENTE_PACS:11112` + Hot-Folder `Common\FM\FMData\Files\Sub<YYMMD>\` (`.dcm`, `.bmp`, `.tag`). Для 3D КЛКТ — запуск `Ez3D-i.exe` на локальной папке / `DICOMDIR`. | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (`linkage.xml` / `VTE2Loader32.exe`); CleverOne параметры — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` |
| **2. Dentsply Sirona Sidexis 4 / XG** *(Orthophos / XIOS)* | **SLIDA** mailbox (`sifiledb.ini` → `siomin.sdx`) **ИЛИ** **VDDS-Media** | 1) Читать `sifiledb.ini`: `[FromStation0] File=<path>\siomin.sdx` + проверить `[OfficeManagement] OffManConnected=1`; 2) Писать `[U]` в кодировке **Windows-1251 (ANSI)** (UTF-8 ломает русские ФИО на части версий Sidexis!), дата строго `dd.MM.yyyy`; 3) В Sidexis 4: *Multistation → Orders can be accepted here*. | **DICOM C-STORE** + **VDDS-Media Stage 4/6** + Hot-Folder (`C:\PDATA\...`). | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (`sifiledb.ini` / `siomin.sdx` / `dd.MM.yyyy`); ключи `[U]` на Sidexis 4.3+ — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` |
| **3. Planmeca Romexis** *(ProMax / ProSensor)* | **PMBridge** (`DxStartW_64.exe`) **ИЛИ** **VDDS-Media** | `DxStartW_64.exe "<PatientID>" "<FamilyName>" "<FirstName>" "<BirthDate>" ["<Doctor>"]`. Фоновый режим самого Romexis: `Romexis.exe /PMBRIDGE`. | **DICOM C-STORE** + **DICOM MWL (`C-FIND`)** + **VDDS-Media** + Hot-Folder. | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` |
| **4. Carestream / Kodak / Trophy CS Imaging v7/v8** | `TW.exe -P<Dir>` (без пробела после `-P`!) + `FILEDATA.txt` (CP1251); для v8 — `-D<PatNum>` / VDDS | `FILEDATA.txt` внутри папки пациента: `[Patient file]`, `NUMERO=`, `NOM=`, `PRENOM=`, `DATE=YYYYMMDD` строго в ANSI/CP1251. | **DICOM C-STORE** (CS Imaging 8) + Hot-Folder (`.dcm`, `.jpg`, `.tif`; настройка автоэкспорта `.rvg` → DICOM/PNG в CS Imaging). | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (`TW.exe -P/-D`, `FILEDATA.txt`) |
| **5. MyRay iRYS / NewTom NNT (Cefla)** | `NNTBridge.exe /PATID "<id>" /NAME "<first>" /SURNAME "<last>" /BDATE "dd,MM,yyyy" /SEX "M\|F"` | Дата строго через запятые (`dd,MM,yyyy`). Поддержка VDDS-Media как надёжный fallback для нестабильных сборок iRYS v8.0. | **DICOM C-STORE** + **DICOM MWL** + Hot-Folder (`C:\iRYS\Data`, `C:\NNT\Data`). | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` |
| **6. Genoray (Triana / Theia / PortView)** | `import.ini` (CP1251) + `triana.exe -F<path>\import.ini` | `EXECUTE=3`, `PATIENTID=`, `FIRSTNAME=`, `LASTNAME=`, `BIRTHDAY=YYYYMMDD`, `GENDER=M\|F`. | **DICOM C-STORE** + Hot-Folder (`C:\Triana\Data`, `C:\Genoray`). | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (Triana); Theia — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` |
| **7. Soredex Digora (DfW) & KaVo CliniView** | Windows Clipboard Protocol **ИЛИ** VDDS-Media | `$$DFWIN$$ OPEN -n"<Last>, <First>" -c"<id>" -r -a` с немедленным восстановлением предыдущего буфера врача через `1 500 мс` (чтобы не стирать скопированный текст!). | **DICOM C-STORE** + **VDDS-Media** + Hot-Folder. | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` |
| **8. Dürr Dental VistaSoft** | **VDDS-Media** (`C:\Windows\VDDS_MMI.INI`) + `PatientBridge.exe` | Обнаружение BVS автоматически из `VDDS_MMI.INI` (read-only, UAC не нужен), `PATID <= 12` символов с персистентной таблицей маппинга `external_patient_key`. | **VDDS-Media Stage 4–6** + **DICOM C-STORE**. | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` |

> **Системное правило кодировок (Корень 50% проблем с русскими ФИО в рентген-ПО):**
> Старые и средние версии Windows-программ для рентгена (Sidexis, Carestream, Genoray Triana, VDDS-Media BVS) читают INI-файлы через Win32 API `GetPrivateProfileStringA` (ANSI — на русской Windows это **`Windows-1251 / CP1251`**!). Запись `VDDSPAT.INI`, `siomin.sdx`, `FILEDATA.txt` или `import.ini` в UTF-8 без перекодировки порождает кракозябры (битая кириллица при чтении UTF-8 как CP1251/ANSI). В адаптерах `imagingExchangeProtocols.cjs` вводится единый параметр профиля **`encoding: "cp1251" | "utf8" | "ascii_translit"`** (по умолчанию: `utf8` для XML `linkage.xml`, `cp1251` для всех ANSI `.ini`/`.sdx`/`.txt` на Windows, с опцией ГОСТ-транслитерации для «капризных» корейских сборок).

---

### 2.3. Архитектурная доработка встроенного DICOM SCP (`H2-Delta`: Multi-Station Routing, MWL Фильтрация, Кодировки и Автостарт)

После волны `H2` (`097177414e`) ядро `scpServerEngine.ts` уже имеет честный TCP backpressure (`socket.pause()/resume()`), потоковую запись Part 10 `WriteStream` и базовый MWL `C-FIND`. Для промышленной эксплуатации в клинике на 2–5 кресел и нескольких рентген-аппаратах (RVG + ОПТГ + КЛКТ) закрываются **4 системных архитектурных узла**:

1. **Маршрутизация по таблице `dicom_ae_routes` (DDL `0320`):**
   - Вместо резолвинга по `this.calledAeTitle` в `scpServerEngine.ts:471,541` передаётся реальный `negotiatedCalledAe` и `callingAe` из `A-ASSOCIATE-RQ`.
   - Таблица `dicom_ae_routes` связывает пару `(called_ae_title, calling_ae_title?) → (organization_id, clinic_id, default_workstation_id, charset_profile, modality_override, auto_bind_policy)`. Это позволяет одному серверу DENTE обслуживать несколько филиалов/аппаратов с разными AE Title (`VATECH_CBCT`, `ORTHOPHOS_XG`, `RVG_CAB2`) без конфликтов BOLA и без привязки к `process.env.DICOM_DEFAULT_ORG_ID`.
2. **Конфигурируемая кодировка кириллицы (`Specific Character Set (0008,0005)`):**
   - Каждый `dicom_ae_routes` задаёт `charset_profile`:
     - `"utf8"` (`ISO_IR 192`) — современные аппараты Vatech Green, Planmeca Romexis 6+, Sidexis 4;
     - `"cyrillic_iso"` (`ISO_IR 144`, ISO-8859-5) — классические российские/европейские DICOM-консоли;
     - `"latin_translit"` (ASCII / `ISO_IR 100`, транслитерация `Иванов^Иван` → `Ivanov^Ivan`) — аппараты со старой прошивкой, падающие на любом не-ASCII байте в `PatientName`.
   - На приёме (`C-STORE`) метапарсер корректно декодирует `ISO_IR 192`, `ISO_IR 144`, `ISO_IR 100`, отсутствующий `(0008,0005)` (эвристика UTF-8 vs CP1251 без кракозябр!) и `ISO 2022 IR 144`.
   - **Матрица `TransferSyntaxUID` без падений на сжатых снимках:** в `A-ASSOCIATE-AC` сервер согласует `Implicit/Explicit VR Little Endian` (`1.2.840.10008.1.2` / `.1.2.1`) + passthrough хранение `JPEG Lossless SV1 (.1.2.4.70)`, `JPEG 2000 Lossless (.1.2.4.90)`, `JPEG Baseline (.1.2.4.50)` и `RLE (.1.2.5)`. Потоковый `Off-TX Preview Generator` проверяет `TransferSyntaxUID`: несжатые 16-bit кадры рендерятся напрямую, сжатые — через выделенный WebAssembly/native декодер строго вне PG TX (`<= 32 МБ` лимит кадра, при неизвестном кодеке сохраняется валидный `.dcm` оригинал + честная заглушка открытия во внешнем вьюере без падения ингеста!).
3. **Честная фильтрация DICOM MWL `C-FIND` (`queryMwlEntries`):**
   - Парсинг входящего C-FIND Identifier DataSet (`(0040,0002)` диапазон дат `YYYYMMDD-YYYYMMDD`, `(0008,0060)` `Modality`, `(0010,0010)` wildcard `PatientName*`, `(0040,0001)` `ScheduledStationAETitle`) → фильтрация в SQL (`withTenantReadCtx`) с реальным полом пациента `(0010,0040)` (`M`/`F`/`O`) из таблицы `patients` и `clinicTimezone` вместо `Date.getFullYear()` сервера.
4. **Автостарт и Hot-Reload SCP:**
   - При старте Fastify-сервера клиники `serverModules/lifecycleHooks.ts` читает `hardware.dicom.scp_enabled` / `dicom_ae_routes` и автоматически поднимает `DicomCStoreScpServer` на настроенном порту (по умолчанию `11112`) + экспонирует статус в `ServerHealthWatchdog`.

---

### 2.4. Конвейер «Снимок у врача в карте за `< 50 мс`» (Off-TX Pre-Generated Preview Cache)

В текущем `studyIngestCore.ts` копирование срезов уже вынесено из PG TX, но превью всё ещё декодируется на лету при открытии карты. **Целевой сквозной пайплайн:**

```mermaid
sequenceDiagram
    participant MOD as Визиограф / ОПТГ / КЛКТ
    participant ING as DENTE Ingest (SCP / Hot-Folder / VDDS)
    participant PREV as Off-TX Preview Generator (16-bit W/L -> WebP)
    participant PG as PG18 (Micro-TX <5 мс)
    participant UI as Карта пациента (React)

    MOD->>ING: Потоковый DICOM (.dcm) / PNG / BMP / JPG
    ING->>ING: 1. Запись оригинала в PACS Tenant Dir (concurrency=1 на HDD)
    ING->>PREV: 2. Однократное декодирование центрального среза / RVG (<25 мс)
    PREV-->>ING: <sopUid>.thumb.webp (320px, ~25 КБ) + <sopUid>.view.webp (1600px, ~150 КБ)
    ING->>PG: 3. Короткая TX: INSERT imaging_studies/instances (preview_thumb_path, preview_view_path)
    PG-->>ING: COMMIT OK
    ING->>UI: 4. WS IMAGING_STUDY_INGESTED { studyId, patientId, thumbUrl, viewUrl }
    UI->>UI: 5. Рендер из immutable HTTP-кэша (<50 мс, 0 автозапуска ИИ!)
```

- **Инвариант производительности:** для КЛКТ (400+ срезов) превью строится строго для **одного** репрезентативного среза (центрального по `InstanceNumber`) + панорамной проекции при наличии, не блокируя приём остальных срезов. Отдача превью идёт с `Cache-Control: private, max-age=31536000, immutable` + `ETag`. Полный 16-bit DICOM подгружается лениво только при входе в режим измерений плотности Хаунсфилда / 3D MPR / внешнего вьюера (`Ez3D-i`, `Romexis`, `OnDemand3D`).

---

### 2.5. Изолированный 32-bit TWAIN Sidecar и многостанционная LAN-топология рентгена

1. **Проблема 32-bit vs 64-bit TWAIN на Windows:** 95% драйверов стоматологических USB-визиографов (`C:\Windows\twain_32\*.ds`) скомпилированы под **32-bit `x86`**, тогда как DENTE Desktop (Electron) работает в **64-bit `x64`** и физически не может загрузить 32-bit DLL в своё адресное пространство.
   - **Системное решение:** крошечная подписанная консольная утилита **`dente-twain-helper.exe` (Win32 x86, <150 КБ, чистый C/WinAPI + `TWAINDSM.dll`)** в `extraResources/bin/`, запускаемая через `execFile`:
     - `--list` → JSON-список реальных `TW_IDENTITY` источников;
     - `--acquire --source "<name>" --out "<temp.png>" [--show-ui]` → захват снимка с таймаутом `60s` и возвратом метаданных в stdout.
   - **Двойная выгода:** полная совместимость со старыми 32-битными RVG-датчиками **плюс** краш-изоляция (зависший драйвер китайского датчика убивается `child.kill()`, не роняя DENTE и не теряя несохранённый дневник приёма!).
2. **Многостанционная LAN-топология (Кабинет 2 → Сервер на ресепшене):**
   - На ПК врача в Кабинете 2 (режим `client_workstation`) визиограф подключён локально по USB → `DENTE Local Hardware Bus` в Кабинете 2 запускает локальный EzDent-i/Sidexis и слушает локальный Hot-Folder (`C:\EzDent-i\...`) → при появлении нового снимка потоково загружает его на главный сервер клиники (`POST /api/imaging/chunked-upload` или `POST /api/radiology/dicom/server/ingest` с `workstationId` и `Idempotency-Key`) → сервер генерирует WebP-превью, сохраняет в PACS и рассылает WS-событие всем окнам клиники!
   - Врач в Кабинете 3 или ортопед на планшете видит снимок из Кабинета 2 мгновенно, без настройки расшаренных SMB-папок Windows (`\\CAB2\Scans`), которые постоянно отваливаются после обновлений Windows 11!

---

### 2.6. Безопасный Авто-Импортер чужих КТ-флешек и CD/DVD-дисков пациентов на ресепшене («Zero-Ransomware DICOM Vault Importer»)

> **Реальная ежедневная угроза клиник РФ:** 30–40% первичных пациентов на имплантацию, удаление ретинированных «восьмёрок» и ортодонтию приходят с **чужой USB-флешкой или CD/DVD-диском** из стороннего диагностического центра («Пикассо», «Вокси», соседние клиники). На каждом таком носителе рядом с DICOM-срезами лежат автозапускаемые вьюеры (`RomexisViewer.exe`, `Ez3D-i.exe`, `GalileosViewer.exe`, `OnDemand3DApp.exe`, `PicassoViewer.exe`, `Start.exe`, `autorun.inf`). Запуск чужих `.exe` на компьютере ресепшена (где крутится PostgreSQL 18 с базой ПДн и подключена касса) — **главный вектор заражения клиник шифровальщиками-вымогателями**, а ручной поиск нужной папки с `.dcm` среди 15 вложенных каталогов занимает у администратора 5–10 минут!

**Живой аудит (`electron/src/ctDownloadsScanner.cjs:142-227`):** текущий сканер просматривает только `Downloads` и `hotFolderPath` по регуляркам имён файлов, не отслеживает подключаемые USB/CD носители, не проверяет бинарную сигнатуру `DICOMDIR` / `DICM` magic и не изолирует чужие исполняемые файлы.

**Целевая 5-ступенчатая архитектура `ExternalCtMediaSafeImporter` (за 10 секунд, 0 запуска чужих `.exe`):**

```mermaid
flowchart LR
    USB["USB-флешка / CD-DVD пациента\n(Romexis / Ez3D-i / Galileos / OnDemand3D)"] --> DET["1. USB/CD Volume Detector\n(Win32_LogicalDisk DriveType 2,5\nбез автозапуска!)"]
    DET --> QUAR["2. Hard Zero-Exec Filter\n(Игнор .exe/.dll/.bat/.ps1/.lnk/.scr/.inf\n+ Anti-Symlink/Junction Traversal)"]
    QUAR --> SCAN["3. Pure Binary DICOM Scanner\nПриоритет 1: DICOMDIR\nПриоритет 2: Magic 'DICM' @ offset 128\n+ PixelSpacing (0028,0030)"]
    SCAN --> MATCH["4. Patient Identity Guard\n(ISO_IR 192/144/CP1251/Translit\nЯвная сверка ФИО/ДР — 0 слепого .limit(1)!)"]
    MATCH --> ING["5. Streaming Off-TX Ingest\n(4 МБ чанки, concurrency=1 для HDD,\nтолько .dcm -> PACS + thumb/view.webp)"]
    ING --> CARD["КЛКТ в карте пациента за ~10 сек\n(чужие .exe остались на флешке!)"]
```

1. **Обнаружение сменного носителя без автозапуска (`electron/src/externalCtMediaImporter.cjs`):**
   - Подписка Electron Main на Windows-событие подключения тома (`WM_DEVICECHANGE` / лёгкий опрос `DriveType IN (2 [Removable], 5 [CD-ROM])` через `wmic`/`Get-Volume` без `powershell -EncodedCommand`) + ручная кнопка на ресепшене **«Загрузить КТ с флешки или диска»** (в т.ч. выбор папки или `.zip` из почты/облака пациента).
   - При обнаружении DICOM-структуры в интерфейсе администратора появляется спокойный неблокирующий баннер: *«На диске E: найдено 3D-исследование (Иванов И.И., 412 срезов) — прикрепить к карте?»* (`8e`, `8zg`).
2. **Абсолютный запрет исполнения (`ZERO_EXEC_POLICY` — защита от шифровальщиков):**
   - Сканер работает строго в **read-only режиме чтения данных** (`fs.promises.open(..., 'r')`).
   - Любые `.exe`, `.dll`, `.bat`, `.cmd`, `.msi`, `.ps1`, `.vbs`, `.js`, `.hta`, `.scr`, `.pif`, `.lnk`, `.inf`, `.com` физически пропускаются на уровне `Dirent` (без чтения содержимого) и никогда не передаются в `spawn`, `execFile`, `shell.openPath` или `PACS`. В отчёте импорта для ИТ-аудита фиксируется лишь счётчик `skippedExecutableFilesCount`.
   - Защита от `Symlink / NTFS Junction` обхода: для каждой директории проверяется `lstat` (`isSymbolicLink() === true` → пропуск), исключая выход сканера за пределы корня флешки.
3. **Чистая бинарная верификация DICOM-серий (`DICOMDIR` + Magic `DICM` + `PixelSpacing`):**
   - **Проход А (`DICOMDIR`):** если в корне или на глубине `<= 2` найден файл `DICOMDIR`, парсер потоково читает Directory Record Sequence `(0004,1220)` (без загрузки всего диска в RAM), мгновенно собирая `StudyInstanceUID`, `SeriesInstanceUID`, `Modality`, `PatientName`, `PatientBirthDate` и относительные пути `ReferencedFileID (0004,1500)` (нормализуя `\` и `/` и проверяя `path.resolve` внутри корня тома!).
   - **Проход Б (без `DICOMDIR` или повреждённый индекс — частый кейс урезанных экспортов):** потоковый обход файлов с чтением строго **первых 2 КБ заголовка** (`fileHandle.read(buf, 0, 2048, 0)`):
     - Проверка 4-байтовой сигнатуры **`DICM` (`0x44 0x49 0x43 0x4D`) на смещении `128..131`** (отсекает мусор, превью, скрытые файлы и битые переименованные `.exe`!).
     - Извлечение ключевых тегов без загрузки пиксельных данных: `(0008,0016) SOPClassUID`, `(0008,0060) Modality`, **`(0008,0070) Manufacturer`**, `(0020,000D) StudyInstanceUID`, `(0020,000E) SeriesInstanceUID`, `(0028,0010/0011) Rows/Columns`, **`(0028,0030) PixelSpacing`**, **`(0018,0050) SliceThickness`**, и критичные для HU-масок **`(0028,1052) RescaleIntercept` / `(0028,1053) RescaleSlope`** (если теги калибровки отсутствуют или томограф пишет raw unsigned без сдвига `-1000`, `cbctIntraVolumeHuCalibrator` принудительно калибрует воздушный пик до 0-ML запуска 4 геометрий Автодуги и масок «бусин» эмали `1600–2800 HU`; при отсутствии `PixelSpacing` ставится `calibrationWarning: true`).
     - Если на флешке лежит `.zip`-архив из диагностического центра — потоковая проверка через `yauzl` (0 `readFileSync`, лимит zip-bomb: `uncompressed / compressed <= 20` и `<= 2 ГБ`, распаковка строго чистых `DICM`-файлов во временный кэш, все `.exe` внутри ZIP отбрасываются!).
4. **Защита от перепутанного пациента (Anti-Wrong-Patient Guard):**
   - Декодирование `(0010,0010) PatientName` через единый кодер (`ISO_IR 192` UTF-8, `ISO_IR 144` ISO-8859-5, битый `CP1251` и ГОСТ-транслит `IVANOV^IVAN` → `Иванов Иван`).
   - Сопоставление с базой PG18 по `ФИО + дата рождения (0010,0030)` возвращает топ-3 кандидата — **никакого слепого `.limit(1)` автопривязывания!** Если открыта карта Петрова, а на флешке КТ Иванова — UI чётко показывает предупреждение *«В снимке указан Иванов И.И. (12.04.1985), а открыта карта Петрова П.П.»* и даёт переключить пациента одним подтверждением.
5. **Потоковый Off-TX инжест (`< 10–25 с` на 5400 RPM HDD):**
   - Только прошедшие `DICM`-проверку срезы отправляются потоково (локальный copy при `server_host` или чанковый `POST /api/imaging/chunked-upload` по `4 МБ`, `concurrency = 1`, `Idempotency-Key`) в `studyIngestCore.ts` с флагом `ingestSource: "external_removable_media"`, сохраняя дедупликацию по `StudyInstanceUID` (повторная вставка той же флешки не плодит дублей!).
   - После завершения генерации `thumb.webp`/`view.webp` (центральный срез) администратор видит статус *«Снимок загружен в карту, флешку можно извлечь»*.

**Точный IPC/API контракт (`packages/shared/src/hardware/externalCtMediaContracts.ts`):**
- `ExternalCtScanRequest`: `{ rootPath: string; allowZipInspection: boolean; maxDepth: number }`
- `ExternalCtDetectedSeries`: `{ studyInstanceUid: string; seriesInstanceUid: string; modality: string; slicesCount: number; totalBytes: number; pixelSpacingMm: [number, number] | null; sliceThicknessMm: number | null; calibrationWarning: boolean; patientNameRaw: string; patientNameDecoded: string; patientBirthDate: string | null; studyDate: string | null; sourceKind: "dicomdir" | "raw_dicm_scan" | "zip_stream"; verifiedFilePaths: string[] }`
- `ExternalCtScanResult`: `{ rootPath: string; scannedAtIso: string; series: ExternalCtDetectedSeries[]; skippedExecutableFilesCount: number; skippedSymlinksCount: number; durationMs: number }`
- **Анти-грабли для исполнителей:** (1) НИКОГДА не вызывать `shell.openPath` / `spawn` на файлах с флешки; (2) НИКОГДА не читать `DICM`-срезы через `fs.readFileSync` (300–600 МБ положат 4 ГБ ПК!); (3) НИКОГДА не доверять расширению `.dcm` без проверки 4 байт `DICM` на смещении `128`.

---

## Раздел 3. Боевой конвейер ККТ РФ, Облачных Касс и ФФД 1.2 (2025–2026)

### 3.1. Архитектура маршрутизации `FiscalTransportRouter` (Локальный ФР vs Облачная касса)

В реальной стоматологии РФ фискализация никогда не сводится к одному кабелю USB:
- **На ресепшене клиники (1–5 кресел)** стоит физический фискальный регистратор (**АТОЛ**, **Штрих-М / Poscenter**, реже **Эвотор**), привязанный к конкретному ПК (`workstation_id`), при этом в клинике могут работать два администратора или две кассы (например, основной ресепшен + касса ортодонтии).
- **При оплате в Портале пациента / по удалённой СБП-ссылке** и у **соло-врача без бумажного ФР (Мандат 8n)** чек должен уйти в электронном виде через **Облачную ККТ** (АТОЛ Онлайн, Ferma, OrangeData, CloudKassir, ЮKassa 54-ФЗ), даже если ПК ресепшена выключен на ночь.

Поэтому весь фискальный трафик проходит через единую системную точку маршрутизации — **`FiscalTransportRouter`**:

1. **Атомарная постановка в очередь внутри микро-TX PG18 (`< 10 мс`):** в той же транзакции, где создаётся запись в `payments`, создаётся строка в `fiscal_receipt_queue` с уникальным `client_mutation_id` и **детерминированным `external_request_id` (UUIDv7)**, рассчитанным ДО первого обращения к внешнему миру.
2. **Строго Off-TX исполнение:** ни один HTTP/TCP/COM вызов ККТ не имеет права удерживать транзакцию PostgreSQL (`pg.Pool max: 10`). Исполнение запускается строго после `COMMIT` через `onTenantTxCommit` (для мгновенной печати за `0.8–2 с`) и страхуется фоновым `FiscalQueueRetryWorker` (экспоненциальный backoff с `FOR UPDATE SKIP LOCKED`).
3. **Детерминированный выбор маршрута (`resolveFiscalRoute`):**
   - `paymentOrigin === "online_portal" | "remote_sbp_link"` → **Облачная ККТ клиники** (если подключена), иначе постановка в очередь локальной ККТ с пометкой `awaiting_workstation_print`.
   - `paymentOrigin === "chairside_cashbox"` → локальная ККТ текущего `workstation_id` (через `DENTE Local Hardware Bus`) → если у рабочего места нет своей ККТ, перенаправление на сетевую ККТ клиники (`LAN АТОЛ Web-сервер / Штрих-М TCP / KkmServer`) или настроенную облачную кассу.
   - **Инвариант автономии (Мандат 8e):** если ККТ выключена, кончилась лента или пропал интернет — платёж в PG18 **уже сохранён**, визит закрыт, а чек переходит в `offline_pending` / `hardware_offline` с прозрачным счётчиком в статус-баре ресепшена и автоматической допечатью при восстановлении связи.

---

### 3.2. Верифицированная матрица локальных и облачных ККТ РФ (2025–2026)

| Класс / Вендор | Целевой транспорт | Точный протокольный контракт и ключ идемпотентности | Статус AS-IS (`03.12`) → Цель `H3` | Верификация |
|---|---|---|---|---|
| **1. АТОЛ ДТО 10 (Web-сервер)** *(~65% рынка РФ: АТОЛ 11Ф/22ПТК/27Ф/30Ф/55Ф/77Ф)* | HTTP JSON к локальному или LAN Web-серверу ДТО 10 (`:16732`, `deviceID`) | `POST /api/v2/requests` + polling `GET /api/v2/requests/{uuid}`. **Ключевой фикс `GAP-01`:** поле `uuid` = детерминированный `fiscal_receipt_queue.external_request_id` (фиксируется в БД ДО запроса; запрет свежего `randomUUID()` при ретрае!). Ставки НДС Platform 5.0 / ДТО 10.10.6+ (с учётом реформы НДС `22%` 2026 года): `none`, `vat5`, `vat7`, `vat105`, `vat107`, `vat10`, `vat20`, `vat22`, `vat110`, `vat120`, `vat122`. Маркировка: `imcParams` (`imcType: "auto"`, `imc`, `imcModeProcessing`, `itemEstimatedStatus: "itemPieceSold"`). | Базовый `/api/v2/requests` есть (`kktProtocolFraming.ts:339-439`), но `uuid` перегенерируется при каждом retry! → **Перевод на детерминированный `external_request_id` + `GET`-проверка до повтора `POST` + полные теги ФФД 1.2.** | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` |
| **2. Штрих-М / Poscenter / Ритейл-01Ф** *(~20% рынка РФ)* | TCP (`:7778`) или COM/USB-CDC через `DENTE Local Hardware Bus` | Кадрирование `STX (0x02) / LEN / CMD / DATA / LRC` + `ENQ (0x05) / NAK (0x15) / ACK (0x06)` + кодировка **`CP1251`**. **Ключевой фикс `GAP-01`:** переход с устаревших команд `0x80`/`0x85` (`kktHardwareDriver.cjs:268-297`) на протокол ФФД 1.2: **`0xFF 0x4D`** (предзагрузка TLV-тегов позиции: `1199`, `1212`, `1214`, `2108`, `1260`), **`0xFF 0x46`** (Операция V2 в копейках) и **`0xFF 0x45`** (Закрытие чека V2). Защита от дубля: чтение статуса и номера последнего документа ФД (`0x11` / `0xFF 0x01`) перед ретраем + отмена незакрытого чека (`0x88`) при обрыве в середине позиций. | Есть `ENQ/NAK/ACK` и `CP1251`, но команды до-ФФД-1.2 → **Полный переход на `FF4D/FF46/FF45` + recovery незакрытого чека.** | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (команды `FF46/FF45/FF4D` TLV; точные байты редких прошивок — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]`) |
| **3. KkmServer** *(универсальный шлюз для редких ФР: Дримкас, Меркурий, Инкотекс, старые Штрих-М)* | HTTP JSON (`http://127.0.0.1:5893/Execute`, Basic Auth из DPAPI Vault) | Единый JSON-контракт `RegisterCheck` с нативным полем идемпотентности **`IdCommand = external_request_id`** (KkmServer сам кэширует результат и не пробивает дубль!), поддержка `TaxVariant`, `CheckStrings`, `GoodCodeData` (ЧЗ) и встроенных команд POS-терминалов. | `0%` → **Добавить адаптер `KkmServerTransportAdapter` как промышленный универсальный fallback для «экзотических» ФР.** | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` |
| **4. Эвотор (смарт-терминал)** | Облачный Push API (`api.evotor.ru`) или локальный LAN-агент на терминале | Постановка задания на чек по `storeUuid`/`deviceUuid` с `externalId = client_mutation_id`, возврат `fnNumber`/`fiscalDocumentNumber` по webhook или polling. | `0%` → **Добавить адаптер `EvotorCloudAdapter` поверх `OutboundCircuitBreaker`.** | `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` (зависит от платного приложения-драйвера Эвотор в клинике) |
| **5. Облачные ККТ (`CloudFiscalProvider`)** *(АТОЛ Онлайн v5, OFD.ru Ferma, OrangeData, CloudKassir, ЮKassa 54-ФЗ)* | HTTPS REST на сервере API (`OutboundCircuitBreaker` + `ClinicSecretVaultService`) | Единый интерфейс `CloudFiscalProvider`: `submitReceipt(canonicalReceipt, externalId)` → `pollReceiptStatus(providerTaskId)`. Ключи/токены/RSA-ключи OrangeData хранятся строго в `clinic_encrypted_secrets`. АТОЛ Онлайн v5: `POST /possystem/v5/{group_code}/sell` + `GET .../report/{uuid}` (`external_id`); Ferma: `POST /api/kkt/cloud/receipt` (`InvoiceId`); OrangeData: `POST /api/v2/documents/` + клиентская подпись; CloudKassir: `POST /kkt/receipt` (`InvoiceId`). | `0%` → **Единый `CloudFiscalProvider` с первыми боевыми адаптерами: АТОЛ Онлайн v5 + OFD.ru Ferma + OrangeData + CloudKassir.** | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` |

---

### 3.3. Каноническая матрица ФФД 1.2 (2025–2026): налоги, УСН НДС 5%/7%, авансы/депозиты и коррекции

Вся фискальная математика в DENTE строго целочисленная (`*Kopecks BIGINT`, Мандат 8bm) и строится на едином каноническом контракте `CanonicalFiscalReceiptPayload` (`FiscalReceiptFactory.ts`), который транслируется в любой локальный или облачный драйвер без расхождения сумм.

1. **Система налогообложения (Тег `1055`):** `osn = 1`, `usn_income = 2`, `usn_income_outcome = 4`, `esn = 16`, `patent = 32` *(уже исправлено в `FiscalReceiptFactory.ts:170-185`)*.
2. **Ставки НДС 2025–2026 (Тег `1199`) и стоматологическая специфика:**
   - **Медицинские услуги стоматологии** освобождены от НДС по **пп. 2 п. 2 ст. 149 НК РФ** → по умолчанию **`none` (тег `6` — «Без НДС»)** независимо от того, на ОСН клиника или на УСН!
   - **Сопутствующие товары в клинике** (щётки, ирригаторы, пасты, капы-аксессуары, нематериальные товары) при превышении порога выручки УСН (налоговая реформа 2025–2026) облагаются **УСН НДС `5%` (`vat5`, тег `7`), `7%` (`vat7`, тег `8`), расчётными `5/105` (`vat105`, тег `9`), `7/107` (`vat107`, тег `10`)** либо актуальными общими ставками (`10%` / `20%` / `22%` через конфигурируемый словарь ставок в `clinic_tax_profiles`, без жёсткого хардкода).
   - **Архитектурное правило:** ставка НДС (`taxRate`) задаётся **на уровне позиции прайса/товара** с наследованием дефолта категории («Медуслуги → `none`», «Розничные товары → дефолт клиники `none | vat5 | vat7 | vat20`»). Один чек легально содержит смешанные позиции: пломба (`Без НДС`) + ирригатор (`НДС 5%`)!
3. **Двухшаговый жизненный цикл авансов и семейных депозитов (Критично для ортодонтии и имплантации):**
   - **Шаг 1 — Внесение аванса / пополнение депозита:** пробивается чек на фактически внесённые деньги (`cashKopecks` / `electronicallyKopecks`) с **`tag 1214 = 3` (Аванс)** (или `1/2` — Предоплата, если услуги уже зафиксированы в плане), **`tag 1212 = 10` (Платёж/Аванс)**; для позиций с НДС применяется расчётная ставка (`5/105`, `7/107`, `20/120`), для медуслуг — `none`.
   - **Шаг 2 — Закрытие этапа лечения и списание с депозита:** при проведении визита в счёт депозита пробивается **чек «Зачёт аванса»** с **`tag 1214 = 4` (Полный расчёт)**, номенклатурой реально оказанных услуг (`tag 1212 = 4`), и суммой оплаты в **теге `1215` (`advancePaymentKopecks` — предварительная оплата/аванс)**, при этом `cash = 0` и `electronically = 0` на зачтённую долю!
   - **Эффект:** налоговая база не удваивается, остаток наличных в денежном ящике `"main"` совпадает до копейки, а пациент получает законный закрывающий чек с перечнем услуг для справки на налоговый вычет (НДФЛ).
4. **Смешанные оплаты, рассрочка, возвраты и чеки коррекции:**
   - **Смешанная оплата** (например: `2 000 ₽` нал + `3 000 ₽` карта/СБП + `5 000 ₽` с депозита) уходит **одним фискальным чеком** (`cash = 200000`, `electronically = 300000`, `prepaid = 500000`, сумма позиций строго `= 1000000`).
   - **Рассрочка клиники / частичная оплата:** передача услуги с остатком долга → `tag 1214 = 5` (частичный расчёт и кредит) с отражением долга в `tag 1216` (`creditKopecks`); последующее погашение долга → `tag 1214 = 7` (оплата кредита).
   - **Возврат прихода (`sell_refund`):** всегда привязан к `parentPaymentId`, ставит `payments.status = "refunded"` (никогда `"draft"`!), безналичный возврат никогда не уменьшает наличные в ящике `"main"` (Мандат 8bm), а 100% возврат откатывает статус позиций `treatment_items`.
   - **Чеки коррекции ФФД 1.2 (`sell_correction` / `sell_refund_correction`):** обязательный сценарий на случай, если чек был пробит с неверной СНО/НДС или мимо кассы — поддержка тегов `1173` (тип коррекции: `0` самостоятельно / `1` по предписанию ФНС) и `1174` (дата + номер документа основания) и в АТОЛ ДТО 10, и в облачных ККТ.

---

### 3.4. Разрешительный режим «Честный ЗНАК» и МДЛП (ПП РФ № 1944, 2025–2026)

> **Инвариант «Ноль трения у кресла» (Мандат 8e / 8v):** на **99% стоматологических чеков** (приёмы, пломбы, коронки, гигиена) контур маркировки **вообще не активируется** (`hasMarkedItems === false` → 0 сетевых задержек). Проверка включается строго для позиций номенклатуры с признаком `marking_regime != 'none'` (розничная продажа маркированных медизделий — обязательна с `01.03.2025`; лекарственные препараты — онлайн-режим с `01.06.2025`, офлайн локальный модуль с `01.09.2025`, `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]`). Списание ампул/расходников внутри приёма (не продажа в чек) продолжает работать асинхронно в фоне через уже существующую таблицу `mdlp_outbox` (`apps/api/src/db/schema/inventory/mdlpOutboxTable.ts`).

**Системный конвейер для маркированной позиции в чеке:**
1. Сканирование DataMatrix (через Virtual COM / HID-перехватчик из Раздела 5.2, с сохранением разделителя `GS 0x1D` и **декодером `KeyboardLayout-Agnostic`**, который автоматически исправляет DataMatrix, вбитый на русской раскладке `ЙЦУКЕН` в `QWERTY`, чтобы кассир не ловил отказ из-за `RU` раскладки в Windows!).
2. **Онлайн-проверка в CDN ЦРПТ (вне PG TX):** `POST /api/v4/true-api/codes/check` на ближайшую CDN-площадку (кэшируемый список площадок обновляется раз в 6 часов, таймаут запроса **`1 500 мс`** через `OutboundCircuitBreaker`, токен ЧЗ из `ClinicSecretVaultService`).
3. **Аварийный офлайн-фолбэк:** при таймауте/недоступности CDN (>1.5 с) запрос автоматически переводится на локальный модуль «Честный ЗНАК» (если настроен на сервере клиники) с признаком офлайн-проверки `inst` + `ver`.
4. **Запись аудита и проброс тега `1260` в ККТ:**
   - Результат (`reqId`, `reqTimestamp`, `isBlocked`, `blockReason`, `mode: "online" | "local_module"`) сохраняется в `fiscal_marking_checks` (DDL `0320`).
   - Если код разрешён — `FiscalReceiptFactory` автоматически прикрепляет к позиции отраслевой реквизит **Тег `1260`**: `1262 = "030"`, `1263 = "21.11.2023"`, `1264 = "1944"`, `1265 = "UUID=<reqId>&Time=<reqTimestamp>"` + сырой код маркировки `imc` для ФН-М.
   - Если код заблокирован (просрочен / выбыл из оборота / отозван) — касса показывает понятное предупреждение с причиной и предлагает заменить упаковку, не ломая остальной чек.

---

### 3.5. Защита от двойного чека, 24-часовой сторож смены и контроль ФН/ОФД

Главная боль любой клиники при нестабильном Wi-Fi или USB-питании — **двойной чек** (когда АТОЛ пробил чек, но HTTP-ответ не дошёл до CRM, и повторная отправка пробивает чек второй раз).

```mermaid
sequenceDiagram
    participant PG as PG18 (fiscal_receipt_queue)
    participant W as FiscalTransportRouter / Worker
    participant BUS as DENTE Local Hardware Bus
    participant KKT as АТОЛ ДТО 10 (:16732) / Облачная ККТ

    PG-->>W: Строка очереди с external_request_id = U (UUIDv7)
    W->>BUS: 1. GET /api/v2/requests/U (проверка перед ретраем!)
    alt Задание U уже выполнено в ККТ (предыдущий ответ потерялся)
        KKT-->>BUS: 200 OK { status: "ready", fiscalDocumentNumber, fpd }
        BUS-->>W: Готовые фискальные реквизиты (0 повторной печати!)
        W->>PG: UPDATE status='printed', fiscal_receipt=...
    else Задание U не найдено (404) — первая отправка
        KKT-->>BUS: 404 Not Found
        W->>BUS: 2. POST /api/v2/requests { uuid: U, request: [...] }
        alt Штатный ответ
            KKT-->>BUS: 201 Created -> Poll GET /U -> status: "ready"
            W->>PG: UPDATE status='printed', fiscal_receipt=...
        else Обрыв сети / таймаут / пропал свет
            BUS--xW: ECONNRESET / Timeout
            W->>PG: UPDATE status='offline_pending', next_retry_at=now()+backoff
            Note over W,KKT: Следующий retry начнёт с шага 1 (GET /U)<br/>и гарантированно НЕ пробьёт второй чек!
        end
    end
```

**Три проактивных сторожа кассы (0 внезапных стопов на приёме пациента):**
1. **24-часовой сторож смены ККТ:** фоновый опрос `queryShiftStatus` каждые 10 мин на активном рабочем месте ресепшена. За **60 минут** до лимита 24 ч в шапке кассы появляется мягкий баннер «Смена кассы скоро завершится» с кнопкой **«Закрыть и открыть новую смену»** (1 последовательный вызов `closeShift` → `openShift`). Если смена уже истекла при попытке печати чека — автоматическое предложение переоткрыть смену и тут же допечатать чек.
2. **Контроль ресурса ФН (Фискального Накопителя):** чтение `fnValidityDate` и процента заполнения памяти при открытии смены → уведомление владельцу клиники за **30 / 14 / 3 дня** до замены ФН (иначе касса встанет колом в разгар рабочего дня).
3. **30-дневный аварийный монитор очереди ОФД (`tag 1097` / `tag 1098` — защита от внезапной субботней блокировки ФН!):**
   - **Живая дыра (`apps/api/src/services/hardware/kktModules/kktStatusChecker.ts:1-200`):** сейчас запрашивается только базовый `getDeviceStatus` (`paperPresent`, `coverClosed`, `fnPresent`), но **вообще не опрашиваются `tag 1097` (число непереданных в ОФД документов) и `tag 1098` (дата/время первого непереданного документа)**! В реальной стоматологии просроченный договор с ОФД или отвалившийся `EoU` часто незаметно копят очередь 29 дней, и на 30-й день (обычно в субботу утром при полной записи!) ФН аппаратно блокирует пробитие всех чеков.
   - **Точные протокольные команды опроса (`kktStatusChecker.ts` + `kktHardwareDriver.cjs`):**
     - **АТОЛ ДТО 10:** `{ type: "ofdExchangeStatus" }` → `status.notSentCount` (`tag 1097`), `status.firstUnsentDateTime` (`tag 1098`), `status.ofdMessageRead`, плюс `{ type: "getFnInfo" }` → `fnInfo.validityDate`, `fnInfo.memoryOverflow`.
     - **Штрих-М / Poscenter:** команда `0xFF 0x39` (запрос статуса информационного обмена ФН с ОФД: 2 байта `notSentCount` + 5 байт `firstUnsentDateTime` `YY MM DD hh mm`).
     - **KkmServer:** команда `GetDataKKT` → `Info.OFD_NumErrorDoc`, `Info.OFD_DateErrorDoc`, `Info.DateEndFN`, `Info.SessionState`.
   - **4-ступенчатая лестница эскалации с учётом выходных дней (`FnOfdLockWatchdog`, проверка при открытии смены + каждые 4 часа + перед выходными в пятницу в 15:00 по `clinicTimezone`):**
     - `notSentCount === 0` или задержка `< 24 ч`: **0px шума** (`status = 'ok'`).
     - **Уровень 1 (`1–7 дней` простоя ОФД, `warn_ofd_lag`):** тихий индикатор в статус-баре кассы *«Чеки не уходят в ОФД: N шт. (с ДД.ММ)»* + автоматическая проверка интернета и порта ОФД в Мастере.
     - **Уровень 2 (`8–20 дней`, `urgent_ofd_backlog`):** ежедневный дайджест владельцу/управляющему (Telegram-кокпит `R1` + кабинет кассы) с перечнем 3 типовых причин (истёк договор ОФД, зависла служба передачи EoU/EoT, сбились часы ККТ).
     - **Уровень 3 (`>= 21 дня` ИЛИ до 30-дневного порога осталось `<= 3 рабочих дня`, захватывая субботу/воскресенье, `critical_fn_lock_imminent`):** приоритетное предупреждение владельцу и ресепшену *«Через X дн. фискальный накопитель заблокирует кассу — срочно восстановите связь с ОФД (неотправлено N чеков с ДД.ММ)»* — при этом кнопки приёма и кассы **НЕ блокируются (`8e`)** до фактической аппаратной блокировки самого ФН!
   - **Расширение контракта `KktDeviceStatus` (`apps/api/src/services/hardware/types.ts`):**
     `ofdNotSentCount?: number | null`, `ofdFirstUnsentAt?: string | null`, `daysUntilFnOfdBlock?: number | null`, `ofdAlertTier?: 'ok' | 'warn_ofd_lag' | 'urgent_ofd_backlog' | 'critical_fn_lock_imminent'`, `fnValidityEndsAt?: string | null`, `fnMemoryUsedPercent?: number | null`, `shiftOpenedAt?: string | null`, `shiftExpiresAt?: string | null`.

---

## Раздел 4. Прямой банковский эквайринг (POS-терминалы), СБП НСПК и Сага Атомарности Оплаты

### 4.1. Унифицированный транспорт `PosTerminalAdapter` и физические протоколы банков РФ

Ручной ввод суммы на банковском пинпаде — источник 3–5% кассовых ошибок («вбили 1500 вместо 15000», забыли провести оплату в CRM, перепутали тип оплаты). В `DENTE Local Hardware Bus` вводится единый интерфейс **`PosTerminalAdapter`** с тремя критическими инвариантами:
- **Операционная сериализация (`WorkstationPosMutex`):** в один момент времени на одном физическом терминале выполняется строго **одна** транзакция (при попытке двойного клика возвращается статус активной операции, 0 гонок на COM-порту).
- **Честное окно ожидания (`90 с`) и отмена:** UI кассы показывает понятный статус «Приложите карту к терминалу» с таймером и кнопкой отмены, не замораживая остальные вкладки CRM.
- **Неблокирующий fallback (Мандат 8e):** если физический терминал не подключён или временно не отвечает, администратор всегда может переключиться на «Провести через терминал вручную» (опционально вписав RRN со слипа) — касса **никогда** не парализует клинику.

| Протокол / Банк РФ | Механизм интеграции в `DENTE Local Hardware Bus` | Поддерживаемые операции и парсинг ответа | Особые инженерные риски и защита | Верификация |
|---|---|---|---|---|
| **1. Сбербанк (`sb_pilot.exe` / `pilot_nt.dll`)** *(>60% пинпадов РФ: PAX, Verifone, Ingenico, Kozen)* | Out-of-process запуск `sb_pilot.exe` через `execFile` в рабочем каталоге `pinpad.ini` (без `node-gyp` и без загрузки 32-bit DLL в 64-bit Electron!). Перед запуском очищаются старые файлы `e` и `p` под файловым мьютексом. | `1 <kop>` — оплата;<br/>`3 <kop> <rrn>` — возврат по RRN;<br/>`8 <kop>` — отмена операции текущего дня (до сверки итогов);<br/>`7` — сверка итогов (закрытие банковской смены);<br/>`9 1` / `9 2` — краткий/полный отчёт.<br/>Чтение файла **`e`** (`0`/`00` = одобрено; коды `41xx`/`2000`/`9000+` → человеческая причина отказа) и файла **`p`** (строго декодировать из **`CP866`**! Извлечение 12-значного `RRN`, `AuthCode`, маски карты и текста слипа для печати на ККТ/ESC-POS). | **Ловушка #1:** `sb_pilot.exe` требует записи файлов `e`/`p` в свою папку — Мастер `H6` проверяет права записи (`C:\sc552\` / `C:\Sberbank\`).<br/>**Ловушка #2:** зависание COM при выдернутом USB → жёсткий `AbortController` + проверка журнала перед повтором. | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` (команды `1/3/7/8/9`, `e`/`p` `CP866`; точные regex слипа под конкретные сборки `pinpad.ini` — `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]`) |
| **2. Inpas `DualConnector 2.0` (`DCService`)** *(мультибанк: ВТБ, Альфа-Банк, Газпромбанк, РСХБ, Открытие, Сбер)* | Локальный HTTP `POST http://127.0.0.1:<port>` с XML-конвертом (`DualConnector.xml`) + прямой TCP fallback (`net.Socket`). | `OperationCode = 1` (Продажа), `2` (Возврат с `RRN`), `3` / `26` (Сверка итогов), **`53` (Оплата СБП QR прямо на экране пинпада!)**, **`59` (Возврат СБП на терминале)**. Успех строго при `[39] === "0"` (или `"00"`), извлечение `RRN`, `AuthCode`, `PAN`, `ReceiptData` (слип). | Один адаптер закрывает сразу **6+ крупнейших банков РФ** с единым тестом доступности `DCService` в Мастере `H6`. | `[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]` |
| **3. Т-Банк / SmartPOS (PAX A930 / Kozen P12 / терминалы с локальным API)** | Локальный HTTP/REST мост терминала в LAN (по IP терминала + токен спаривания из `ClinicSecretVaultService`) либо через `KkmServer` POS-модуль. | Продажа, отмена дня, возврат по RRN, сверка итогов, печать слипа встроенным принтером терминала или на ККТ. | При динамическом IP Wi-Fi терминала — привязка по DHCP-резервации либо быстрый поиск терминала в LAN-подсети из Мастера. | `[ТРЕБУЕТ ПОЛЕВОЙ ПРОВЕРКИ НА СТЕНДЕ]` (зависит от модели SmartPOS-прошивки банка) |

---

### 4.2. Динамический СБП НСПК (`SbpBankAdapter`): 4 канала показа QR и C2B-возвраты

Комиссия СБП в стоматологии (`0.4%–0.7%` против `1.8%–2.5%` эквайринга) экономит клинике на 3 кресла **300 000 – 700 000 ₽ в год** — это сильнейший коммерческий драйвер внедрения DENTE. В волне `H4` текущий абстрактный `sbpQrService.ts` переводится на модульную архитектуру **`SbpBankAdapter`** (все секреты строго в `ClinicSecretVaultService`, вызовы через `OutboundCircuitBreaker`, хранение состояния в `sbp_transactions` + `payment_execution_sagas`):

1. **Конкретные боевые адаптеры банков РФ (Tier-1 для стоматологий):**
   - **Т-Банк (EACQ API v2):** `POST /v2/Init` (`OrderId = sagaId`, `Amount` в копейках, подпись `Token` SHA-256) → `POST /v2/GetQr` (`DataType: "PAYLOAD"` для генерации векторного SVG-QR без сетевых картинок) → проверка `POST /v2/GetQrState` + webhook → C2B-возврат `POST /v2/Cancel` (`[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]`).
   - **Сбербанк СБП:** `register.do` (`DYNAMIC_QR_SBP`, `amount` в копейках) → `qrcId` + `qrPayload` + `sbolDeepLink` → `getOrderStatusExtended.do` → C2B-возврат `refund.do` (`[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]`).
   - **Точка Банк (Open API — лидер среди ИП и малых клиник):** `POST /sbp/v1.0/qr-code/merchant/{merchantId}/{accountId}` (OAuth2 JWT, сумма в копейках, TTL) → polling `/sbp/v1.0/qr-code/{qrcId}/payment-status` + webhook → C2B-возврат `/sbp/v1.0/refund` (`[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]`).
   - **ВТБ / Альфа-Банк:** прямое API НСПК/банка либо через `DualConnector OperationCode = 53/59` прямо на экране банковского терминала!
2. **Архитектура доставки статуса в локальной клинике за NAT (Anti-Webhook-Loss):**
   - В 90% клиник сервер DENTE стоит в локальной сети за офисным роутером и **не имеет публичного IP для входящих вебхуков банка**.
   - **Системное решение:** гибридный протокол подтверждения. Пока открыт QR-код оплаты (TTL по умолчанию `5 мин`), сервер клиники ведёт адаптивный **Active Polling** (`2 с` первые 30 с → `3 с` до 2 мин → `5 с` до TTL, строго через `AbortController` и вне PG TX). В облачной инсталляции или при включённом `Cloud Relay` параллельно принимается подписанный **Webhook** банка, мгновенно закрывающий поллинг (`< 1 с` после нажатия «Оплатить» в банке пациента!).
3. **4 бесшовных канала предъявления СБП QR пациенту:**
   - **Канал 1 — Планшет пациента у стойки/кресла (`TabletPatientHandoffOverlay`, уже построен в `F6`!):** администратор жмёт «Показать на планшете» → на iPad/Android-планшете открывается чистый крупный QR с суммой и логотипом клиники.
   - **Канал 2 — Второй монитор ресепшена (`/display/payment`):** лёгкое окно клиента, слушающее WS-событие `SBP_QR_DISPLAY`.
   - **Канал 3 — Печать QR на термопринтере чеков (ESC/POS `GS ( k`):** если нет ни второго монитора, ни планшета — предчек с крупным СБП QR выходит за `0.5 с` на бумаге.
   - **Канал 4 — Удалённая ссылка в мессенджер/SMS:** для дистанционной предоплаты ортодонтии, элайнеров или имплантации.
4. **Автоматический C2B-возврат СБП:** при оформлении возврата по оплате СБП DENTE использует сохранённые `qrc_id` / `provider_trx_id`, отправляет команду C2B-возврата в банк и после подтверждения автоматически ставит в очередь фискальный чек `sell_refund` (`electronically`).

---

### 4.3. Crash-Safe Payment Saga (`payment_execution_sagas`, DDL `0320`): неубиваемая атомарность «POS/СБП → PG18 → ККТ»

Самый разрушительный баг кассы в стоматологии — **расхождение трёх независимых систем** (Банк списал деньги с карты, в этот момент моргнуло электричество или завис ПК → в базе CRM оплата не записалась, либо записалась, но фискальный чек не вышел, либо повторная попытка списала деньги с карты второй раз).

Эту проблему навсегда решает персистентный конечный автомат **`payment_execution_sagas`** (DDL `0320`), где каждая попытка оплаты привязана к неизменному `client_mutation_id` (UUIDv7) и проходит строго линейные идемпотентные фазы:

```mermaid
stateDiagram-v2
    [*] --> INITIATED: 1. Запись Саги в PG18 (client_mutation_id, amount_kopecks)
    INITIATED --> TERMINAL_PENDING: 2. Отправка суммы на POS / генерация СБП QR
    TERMINAL_PENDING --> TERMINAL_DECLINED: Отказ банка / Отмена / Истёк TTL
    TERMINAL_PENDING --> TERMINAL_APPROVED: Банк подтвердил (RRN, AuthCode / qrcId, trxId)
    TERMINAL_PENDING --> RECONCILING_CRASH: Обрыв питания или связи во время ожидания
    RECONCILING_CRASH --> TERMINAL_APPROVED: Запрос статуса СБП / журнала POS подтвердил списание
    RECONCILING_CRASH --> TERMINAL_DECLINED: Списания в банке нет (безопасно повторить)
    RECONCILING_CRASH --> NEEDS_MANUAL_RECONCILIATION: Банк/пинпад недоступен (ручная сверка по слипу)
    TERMINAL_APPROVED --> LEDGER_COMMITTED: 3. Атомарная TX PG18: INSERT payments + INSERT fiscal_receipt_queue (external_request_id)
    LEDGER_COMMITTED --> FISCAL_PRINTING: 4. Off-TX отправка в ККТ с детерминированным UUID
    FISCAL_PRINTING --> COMPLETED: ККТ вернула ФН/ФД/ФПД
    FISCAL_PRINTING --> FISCAL_DEFERRED: ККТ офлайн / нет бумаги (платёж СОХРАНЁН!)
    FISCAL_DEFERRED --> COMPLETED: FiscalQueueRetryWorker допечатал чек (0 дублей)
    TERMINAL_DECLINED --> [*]
    COMPLETED --> [*]
```

**Протокол выживания при отключении электричества на КАЖДОМ шаге:**
1. **Свет пропал на шаге `TERMINAL_PENDING` (пациент приложил карту, ПК погас):** при включении DENTE находит незакрытую Сагу в статусе `TERMINAL_PENDING`. Для СБП автоматически запрашивается `GetQrState` по `qrcId`; для POS проверяется последний чек смены/слип или показывается баннер «Незавершённая оплата на 12 500 ₽ — подтвердить по слипу или отменить». **Ноль двойных списаний!**
2. **Свет пропал между `TERMINAL_APPROVED` и `LEDGER_COMMITTED`:** `DENTE Local Hardware Bus` сохраняет подтверждение терминала (`rrn`, `authCode`, `sagaId`) в локальный журнал `pos-approved-journal.jsonl` ДО отправки ответа в API. При перезапуске узел автоматически докатывает шаг `LEDGER_COMMITTED` с ключом `payments_org_client_mutation_unique` — **деньги никогда не теряются из учёта клиники!**
3. **Свет пропал между `LEDGER_COMMITTED` и `COMPLETED`:** платёж уже в PG18, а строка в `fiscal_receipt_queue` уже имеет детерминированный `external_request_id`. При перезапуске `FiscalQueueRetryWorker` сначала спрашивает `GET /api/v2/requests/{uuid}` и допечатывает чек ровно один раз — **ноль двойных чеков!**
4. **Единое закрытие дня (`CashShiftClosingModal` — пошаговая идемпотентность):** в конце смены администратор нажимает закрытие смены — система последовательно прогоняет: `(1)` сверку итогов на физическом POS (`sb_pilot 7` / `DCService 3`) с **мгновенным сохранением результата и слипа в PG18 (`pos_settlement_batches`) ДО шага ККТ**, `(2)` автосверку сумм безнала и СБП между отчётом банка и таблицей `payments` (подсвечивая расхождение до копейки), `(3)` снятие Z-отчёта на ККТ с архивацией фискальных итогов в PG18. Если шаг `(3)` упал (напр., закончилась лента в ККТ), повторный запуск НЕ гоняет `sb_pilot 7` второй раз с обнулённым итогом, а возобновляет строго незавершённый шаг `(3)`!

---

## Раздел 5. Прочая периферия и следующий горизонт стоматологического железа (`H5`)

За пределами рентгена и кассы в стоматологии ежедневно работают ещё **пять классов оборудования**, ручное обслуживание которых съедает часы работы медсестёр, ортопедов и администраторов. Все они подключаются в ту же шину **`DENTE Local Hardware Bus`** и интегрируются напрямую в уже существующие PG18-таблицы без создания дублирующих схем.

---

### 5.1. Термопринтеры чеков (ESC/POS) и принтеры этикеток ЦСО/лаборатории (TSPL / ZPL)

Оба класса используют единый низкоуровневый RAW-транспорт поверх уже созданного в `H2` **Win32 `WritePrinter`** (`electron/src/printerAndSerialBridge.cjs`) для USB-принтеров **плюс прямой TCP-сокет `:9100`** для сетевых LAN-принтеров (работает вообще без установки Windows-драйвера!).

1. **Термопринтеры чеков 58/80 мм (`EscPosBuilder` — АТОЛ, Xprinter, Rongta, Epson TM):**
   - Применение: печать банковских слипов `sb_pilot`/`DualConnector`, **предчеков со СБП QR-кодом**, талонов записи и нефискальных квитанций.
   - Системный контракт команд: инициализация `ESC @` (`0x1B 0x40`) → выбор кодовой страницы кириллицы (`ESC t 17` для `CP866` либо `ESC t 73` для `CP1251` — настраивается в профиле устройства и проверяется тестовой строкой в Мастере) → **нативная печать QR-кода командой `GS ( k`** (Model 2, коррекция ошибок `M`, размер точки `6–8` для безотказного считывания камерой смартфона) → импульс открытия денежного ящика (`ESC p 0 25 250`) → автоотрез (`GS V 66 0`).
2. **Принтеры этикеток ЦСО и зуботехнических нарядов (`LabelBuilder` — TSPL: Xprinter XP-365B, TSC, Godex; ZPL: Zebra ZD220):**
   - Форматы `40×30 мм` и `58×40 мм`:
     - **Бирка стерильного пакета ЦСО:** название/номер автоклава, цикл №, дата и время стерилизации, дата окончания срока годности (`expires_at`), класс химического индикатора, инициалы медсестры и **DataMatrix / Code128** с привязкой к `sterilization_logs.id`.
     - **Бирка на бокс зуботехнической лаборатории:** номер наряда (`lab_orders.id`), ФИО пациента (или код), врач, зубы FDI, оттенок VITA, дедлайн примерки/сдачи.
   - **Инженерная гарантия кириллицы:** вместо хрупкой зависимости от прошитых внутри китайского принтера кириллических шрифтов `LabelBuilder` поддерживает режим **растрового рендера этикетки (`BITMAP` для TSPL / `^GFA` для ZPL)** — 100% идеальный русский текст, жирный шрифт и чёткий QR/DataMatrix на любой модели принтера с первой попытки!

---

### 5.2. 2D-сканеры штрихкодов / DataMatrix (Честный ЗНАК, МДЛП, Склад, Лояльность)

Главная проблема 2D-сканеров (Honeywell, Mindeo, Mertech, АТОЛ Impulse) в стоматологии — режим клавиатуры (`HID Keyboard Wedge`): если администратор или медсестра забыли переключить раскладку на английскую или курсор в этот момент стоял в поле «Жалобы» дневника врача, сканер впечатывает мусор прямо в медкарту и теряет управляющий символ **`GS (0x1D)`**, без которого код маркировки GS1 DataMatrix становится невалидным!

**Двухрежимная архитектура (Virtual COM первым, умный HID резервом):**
1. **Золотой стандарт — Virtual COM (`USB-CDC`) через `DENTE Local Hardware Bus`:**
   - В Мастере `H6` встроен настроечный 2D-штрихкод перевода популярных сканеров в режим USB-CDC (Virtual COM) + автопривязка по `USB VID:PID+Serial`.
   - Сканер читается фоновым потоком в `DENTE Local Hardware Bus` через **побайтовый `80 ms` фрейм-аккумулятор на сыром `Buffer`** (длинный 85+ байтный DataMatrix часто прилетает по COM в 2–3 фрагментах — запрещено резать строку по первому `data`-чанку или прогонять `.trim()`/`UTF-8`, стирающий `0x1D`) и шлёт структурированное событие `HARDWARE_BARCODE_SCANNED { rawBytesBase64, normalizedText, symbology, hasGsSeparator }` → **0 воровства фокуса клавиатуры**, **0 зависимости от раскладки Windows**, **100% сохранность байта `0x1D` (`GS`)** для «Честного ЗНАКа» и МДЛП!
2. **Универсальный fallback — Умный HID-перехватчик (`useGlobalBarcodeWedge`):**
   - Для клиник, где сканер оставлен в режиме клавиатуры: перехват серии нажатий с межсимвольным интервалом `< 35 мс`, завершающейся `Enter`/`Tab`, с автоматической обратной транслитерацией ошибочной русской раскладки (`ЙЦУКЕН → QWERTY`), автоопределением типа кода (`GS1 DataMatrix 01...21...` → маркировка/склад; `DENTE-STERIL-...` → бирка ЦСО; `EAN-13` → товар; код карты → поиск пациента).

---

### 5.3. Автоклавы с USB/LAN-логами (ЦСО — тихий пакетный бэк-офис, Мандат 8v)

В строгом соответствии с Мандатом 8v (0 блокировок у кресла врача, автоматизация рутины ЦСО пакетно в бэк-офисе) логи автоклавов класса B импортируются напрямую в **уже существующие таблицы PG18** `sterilization_logs` и `autoclave_daily_tests` (`apps/api/src/db/schema/inventory/inventorySterilizationTable.ts`):

- **Источники поступления:**
  1. Авто-папка сетевого автоклава (LAN FTP / SMB-дроп / локальная папка MELAtrace) — мониторится `Hot-Folder` наблюдателем на ПК ЦСО или сервере клиники.
  2. USB-флешка / SD-карта из автоклава — медсестра вставляет флешку в ПК → всплывает ненавязчивое уведомление «Найдено 14 новых циклов автоклава Melag — импортировать и напечатать бирки?».
- **Единый модульный парсер `AutoclaveCycleLogParser` (3 лидера рынка РФ):**
  - **Melag (Vacuklav / Cliniklave / MELAflash / MELAtrace):** разбор текстовых файлов `.PRO` / `.STR` / `.LOG` (серийный номер, номер цикла, режим программы, фактические `T °C`, `P bar`, длительность плато, результат `OK / FAIL`, авто-выделение тестов Боуи-Дик и Вакуум-теста в `autoclave_daily_tests`).
  - **W&H Lisa / Lara / Lina (`eLog` USB / Wi-Fi / Ethernet):** разбор структурированных файлов циклов (`.txt` / `.xml`) с сохранением оригинального протокола во вложениях.
  - **Euronda E9 / E10 / Pro System:** разбор `.txt` / `.csv` журналов циклов.
- **Идемпотентность импорта:** таблица **`autoclave_import_batches`** (DDL `0321`) хранит `source_file_sha256` и `(autoclave_serial, cycle_number)` → повторное подключение той же флешки с 500 старыми циклами за 200 мс импортирует **строго только новые циклы** (0 дублей в журнале стерилизации!).
- **Замкнутая автоматизация ЦСО:** сразу после пакетного импорта успешного цикла медсестра одним действием отправляет на TSPL/ZPL-принтер серию наклеек для крафт-пакетов с авторасчётом `expires_at` по типу упаковки (`крафт-пакет 20 сут` / `комбинированный 180–365 сут`).
- **Граница прав Windows (`Session 0` vs `User Session`):** служба `DenteClinicServerSvc` (LocalSystem) отвечает только за PG18, Fastify, DICOM SCP и сетевые SMB-папки (строго через UNC `\\server\share`, а не буквы сетевых дисков `Z:\` из пользовательского профиля), а GUI-вьюеры КТ (`Ez3D-i`/`Romexis`), USB-флешки, UVC-камеры и Wacom работают строго в пользовательском процессе `DENTE.exe` / `DenteHardwareAgent.exe`!

---

### 5.4. Интраоральные 3D-сканеры, внешние 3D КЛКТ-вьюеры, DSLR-фотопротокол и UVC-камеры

1. **Интраоральные 3D-сканеры (`3Shape TRIOS`, `Medit Link`, `Shining 3D Aoralscan`, `iTero`):**
   - Интегрируются напрямую поверх **уже существующей таблицы `intraoral_scan_sessions`** (`apps/api/src/db/schema/intraoralScans.ts`) с привязкой к `patient_id`, `visit_id` и `lab_order_id`!
   - **Двусторонний поток и анти-обрыв при записи (`File-Stability Debounce`):** запуск ПО сканера с данными пациента (или deep-link) → фоновый мониторинг папки открытого экспорта `.stl` / `.ply` / `.obj` (`Medit Link` export folder, `3Shape` export folder; для **Shining 3D Aoralscan** — важное техническое ограничение: внутренние файлы `.beb` проприетарно зашифрованы, поэтому Мастер `H6` инструктирует включить авто-экспорт открытого `.stl`/`.ply`!). Перед захватом воркер ждёт стабилизации размера файла (`2` замера через `500 мс` + тест отсутствия write-lock), чтобы не загрузить недописанный 0-байтовый/битый STL во время экспорта из Medit/3Shape!
   - **Оптимизация под 4 ГБ ОЗУ (Мандат 8t):** сканы загружаются на сервер чанками по 4 МБ (`concurrency = 1`), при инжесте классифицируются челюсти (`Upper/Maxilla`, `Lower/Mandible`, `Bite/Occlusion`), сохраняются лёгкие превью-проекции (`screenshotUpperUrl` / `LowerUrl` / `OcclusionUrl`), а тяжёлый 3D-меш (30–80 МБ) открывается строго по требованию врача или прикрепляется одним действием к зуботехническому наряду (`lab_orders`).
2. **Запуск внешних 3D КЛКТ-вьюеров (`ctViewerBridge.cjs`):** для томограмм большого объёма врач может в 1 действие открыть локально кэшированный DICOM-каталог в привычном нативном 3D-вьюере (`Ez3D-i`, `Romexis 3D`, `OnDemand3D`, `Sidexis 4`) без ручного поиска папок.
3. **DSLR-фотопротокол и интраоральные UVC-камеры:**
   - **DSLR (Canon / Nikon / Sony Wi-Fi / Tether):** папка автовыгрузки камеры мониторится локальным Hot-Folder → свежие кадры сразу появляются в 12-слотовом фотопротоколе текущего визита (а при отсутствии DSLR работает уже построенный в `F6` QR-мост `ChairsidePhotoQrBridgeModal` со смартфона!).
   - **USB интраоральные камеры (UVC / DirectShow):** живое видео через `getUserMedia` (гарантированно работает благодаря локальному LAN HTTPS из Раздела 6.3!) + перехват аппаратной кнопки/педали стоп-кадра через HID-событие в `DENTE Local Hardware Bus` → мгновенное сохранение фото к выбранному зубу на одонтограмме.

---

### 5.5. Подпись ИДС и договоров пациента (Zero-Cost Tablet First + Wacom STU / Topaz)

- **Уровень 1 (Приоритет по умолчанию — 0 ₽ на спецжелезо):** использование уже построенного в волне `F6` **`TabletPatientHandoffOverlay`** на обычном iPad/Android-планшете клиники. Администратор или врач нажимает «Дать на подпись пациенту» → на планшете открывается чистый документ (ИДС, договор, план лечения) без доступа к остальной CRM → пациент ставит векторную подпись пальцем/стилусом → в `generated_documents` сохраняются векторный SVG-росчерк, `SHA-256` текста документа, timestamp и метаданные устройства.
- **Уровень 2 (Профессиональные стойки ресепшена):** опциональный HID-адаптер в `DENTE Local Hardware Bus` для графических планшетов подписи **Wacom STU-430/540** и **Topaz** (прямой поток координат без устаревших браузерных плагинов NPAPI/ActiveX).

---

### 5.6. Единый `DenteLocalHardwareAgent` (`127.0.0.1:4190`) для браузерных рабочих мест

Если один ПК в клинике запускает DENTE в обычном Chrome/Edge по LAN-ссылке (например, дополнительная стойка администратора), ему тоже нужны локальная ККТ, POS-терминал и рентген-мост.

**Архитектурный принцип «Один код — две оболочки»:**
- Все аппаратные модули (`kktHardwareDriver`, `posTerminalRouter`, `imagingExchangeProtocols`, `printerAndSerialBridge`, `autoclaveImport`, `barcodeSerialReader`, `selfHealingProbe`) выделяются в чистую библиотеку без привязки к `electron.BrowserWindow`.
- В **DENTE Desktop (Electron)** эта библиотека работает напрямую в Main-процессе через `ipcMain` (`0 мс` оверхеда).
- Для **браузерных рабочих мест** эта же библиотека собирается в лёгкий Windows Tray-агент **`DenteHardwareAgent.exe`**, слушающий строго **`127.0.0.1:4190`** (HTTPS/WSS с доверенным локальным сертификатом, строгим `Origin` whitelist сервера клиники и одноразовым токеном спаривания `workstation_id` в Windows DPAPI).
- Тот же HTTP-контракт закрывает разрыв с серверными тестерами `apps/api/src/routes/settingsV2/testers/hardwareAndStorageTesters.ts`, позволяя проверять локальные мосты с единым форматом ответа.

---

### 5.7. Мобильная камера как 2D DataMatrix/ЧЗ-сканер, 2-й монитор у кресла и связка с `MCP Hub` (`H5`)

1. **Камера смартфона/планшета как замена проводного 2D-сканера на приёмке и стерилизации (`BarcodeDetector` / ZXing WASM):**
   - В маленьких клиниках (`8n`) не покупают 3 проводных сканера штрихкодов по `8 000 ₽`. В мобильной/планшетной оболочке `F6` (и через `ChairsidePhotoQrBridgeModal`) камера телефона считывает GS1 DataMatrix (МДЛП Честный Знак + срок годности коробки анестетика/импланта) и передаёт на сервер по тем же эндпоинтам, что и аппаратный HID-сканер.
2. **Аппаратное управление 2-м монитором кресла (`second_monitor`, `kiosk`, `lounge_display`) — Два равноправных транспорта (`Electron` + Браузер):**
   - В современных кабинетах над креслом или напротив пациента висит второй экран/ТВ (HDMI / DisplayPort), на котором врач показывает пациенту снимок КТ/RVG, фото «До/После» и варианты плана лечения (поднимая конверсию дорогих планов на 20–35%), а на ресепшене — крупный СБП QR.
   - **Транспорт А — DENTE Desktop (`electron/src/secondDisplayController.cjs` — Multi-Display `BrowserWindow`):**
     - Использует нативный `electron.screen.getAllDisplays()` + подписку на события `display-added` / `display-removed` / `display-metrics-changed` (горячее подключение кабеля HDMI без перезапуска CRM!).
     - Открывает безрамочное полноэкранное окно `BrowserWindow({ x: target.bounds.x, y: target.bounds.y, width: target.bounds.width, height: target.bounds.height, frame: false, fullscreen: true, skipTaskbar: true, backgroundColor: '#090d0c' })` строго на выбранном внешнем дисплее (`workstation_profiles.second_monitor_display_id` сохраняется в `workstation.json` и PG18). Если в Windows включён режим «Дублировать экраны» (1 логический дисплей), в настройке выводится понятная подсказка переключить дисплеи в режим «Расширить».
     - Переключение сцен идёт через лёгкий IPC-мост `dente:second-display:sync-state` (`< 8 мс`, без перезагрузки страницы!). При отключении второго монитора окно корректно уничтожается без утечки памяти и без «убегания» главного окна CRM за край экрана.
   - **Транспорт Б — Браузерное рабочее место (Chrome/Edge без `.exe`):**
     - Кнопка врача «Показать на экране пациента» открывает выделенную вкладку/окно `/#chairside-display?channel=<workstationId>` (при доступности Window Management API `window.getScreenDetails()` сразу позиционирует его на 2-й монитор; иначе открывает чистое окно для однократного перетаскивания на ТВ).
     - Мгновенная локальная синхронизация **без сетевой задержки (`< 16 мс`)** через **`BroadcastChannel("dente_chairside_display_v1")`** (синхронный zoom/pan снимка, лазерная указка, переключение фото «До/После» и тарифов плана!).
     - **Сетевой fallback через WebSocket (`wsBroker` событие `chairside_display:sync`):** позволяет использовать в качестве 2-го экрана отдельный Android-планшет `F6`, iPad или Smart-TV с браузером по LAN Wi-Fi!
   - **Железный инвариант приватности (`Zero-Leak Patient Privacy Shield`):**
     - На 2-м экране физически монтируется изолированный read-only компонент `ChairsidePatientDisplaySurface.tsx` с **5 каноническими сценами**: (1) `clinic_brand_idle` (логотип и приветствие клиники, автоматически включается при закрытии карты/смене пациента — **0 чужих ФИО/снимков!**); (2) `radiology_showcase` (снимок + синхронный зум и указка врача — **строгий запрет выводить на 2-й монитор пациента сырые врачебные сомнения `uncertainQuestionsRu[]` из ОПТГ-чтения, пиксельную сетку `0..1000` или уверенность `confidence` без подтверждения врача!**); (3) `photo_before_after` (`BeforeAfterSplitSlider` из `F10-B`, обновляется в реальном времени из Dual-Mode Photo Bridge §6.7); (4) `treatment_options` (сравнение планов без себестоимости, маржи и ЗП врача); (5) `sbp_payment_qr` (крупный векторный QR СБП с суммой).
     - Контракт состояния (`packages/shared/src/hardware/secondDisplayContracts.ts`): `ChairsideDisplaySceneState = { mode: 'clinic_brand_idle' | 'radiology_showcase' | 'photo_before_after' | 'treatment_options' | 'sbp_payment_qr'; clinicBranding: { name: string; logoUrl?: string | undefined }; payload: ...; viewport?: { zoom: number; panX: number; panY: number; pointer?: { x: number; y: number } | null } }`.
3. **Экспорт всех драйверов в расширяемый `MCP Hub` (`AI_CONFIGURATOR_SKILLS_RULES_AND_MCP_BLUEPRINT.md` `C3`):**
   - Драйверы `kktHardwareDriver`, `imagingExchangeProtocols`, `autoclaveImport`, `barcodeSerialReader` и локальные пробы регистрируются в едином каталоге `clinic_mcp_servers` (`transport_type: 'desktop_ipc_builtin'`), чтобы ИИ-ассистент умел сам диагностировать сбой ККТ/визиографа и запускать живой тест `ConnectionTestResult` по просьбе администратора.

---

## Раздел 6. Zero-IT Windows Deployment (`.exe` NSIS/WiX), LAN-топология, локальный HTTPS и Антивирусный Иммунитет

Главная продуктовая цель этого раздела: **главный врач или администратор скачивает один `.exe` файл, нажимает «Далее → Установить» — и через 2 минуты в клинике на 3 кресла и 2 планшетах работают база PG18, локальная сеть, микрофон голосовой диктовки, рентген-приёмник и касса без единого звонка сисадмину.**

---

### 6.1. Инсталлятор Windows (NSIS + опциональный WiX v4 MSI) и 2 роли узла

| Критерий | **NSIS (`electron-builder`) — Основной выбор Zero-IT** | **WiX v4 `.msi` — Enterprise / Сетевые клиники** |
|---|---|---|
| Сценарий | 95% частных стоматологий (1–5 кресел, нет AD/SCCM) | Крупные сети клиник (10+ филиалов, Active Directory GPO) |
| UX и обновления | 1 файл `.exe`, кастомный 2-ролевой мастер, бесшовный дельта-апдейт `electron-updater` с откатом (`B6`) | Тихая массовая раскатка `msiexec /i DENTE.msi /qn NODE_ROLE=client` |

**Что обязан делать инсталлятор на этапе установки (`electron-builder.json` + `installer.nsh` + `stage-desktop-resources.mjs`):**
1. **Выбор роли ПК (1 понятный экран с двумя крупными карточками):**
   - **`server_host` («Главный компьютер / Сервер клиники»):** устанавливает клиент + локальный **PostgreSQL 18** (`dente-hdd.conf`) + Fastify API + DICOM SCP + создаёт `DENTE Clinic Local CA` + настраивает Windows Firewall (`Private`) + регистрирует системную службу **`DenteClinicServerSvc`** (автозапуск базы и сервера после ночной перезагрузки Windows ещё ДО входа пользователя в систему!).
   - **`client_workstation` («Кабинет врача / Дополнительный ресепшен»):** устанавливает только клиент + `DENTE Local Hardware Bus` (**не запускает PG18 и не расходует 500 МБ ОЗУ на 4 ГБ ПК в кабинетах!**), автообнаруживает главный ПК по LAN Beacon и импортирует его публичный Root CA.
2. **Устранение критического пробела чистой Windows 10/11 — VC++ Runtime:** инсталлятор проверяет наличие `vcruntime140_1.dll` / ключа реестра `VC\Runtimes\x64` и при отсутствии тихо ставит встроенный **Microsoft Visual C++ 2015–2022 Redistributable (x64)** (`/install /quiet /norestart`), исключая фатальное падение `postgres.exe` (`0xC0000135`) на свежих компьютерах.
3. **Полная комплектация `extraResources`:** PG18 binaries, `drizzle/*.sql`, pruned API, `web/dist`, подписанный `hardware-probe.ps1` и подписанный 32-bit `dente-twain-helper.exe`.

---

### 6.2. Закрытие критических сетевых багов `GAP-04` (`loopbackHttpServer.cjs` & `embeddedServerSupervisor.cjs`)

Два точечных, но системно критических узла в текущем коде `B6`:

1. **`electron/src/loopbackHttpServer.cjs:43-57,142-151`:**
   - **Проблема:** отсутствует обработчик `server.on("upgrade")` (WebSocket не проходит через loopback-прокси!), а на все проксируемые HTTP-запросы жёстко навешены `timeout: 15000` и `connection: "close"`, что обрывает SSE-стримы Copilot, голосовой Gemini Live BiDi, загрузку 3D КЛКТ и экспорт бэкапов `DENTETB2`.
   - **Системное исправление:** добавить полноценный TCP-туннель `server.on("upgrade", ...)` (перенаправление `Upgrade: websocket` с сохранением auth-заголовков на локальный/удалённый API) и дифференцированную политику таймаутов: обычные CRUD REST — `30 с`, потоковые/файловые маршруты (`/api/copilot/*`, `/api/speech/*`, `/api/imaging/*`, `/api/backup/*`, `/api/events/*`) — `timeout: 0` (контроль через keep-alive и `AbortSignal`).
2. **`electron/src/embeddedServerSupervisor.cjs:485`:**
   - **Проблема:** `API_HOST: "127.0.0.1"` захардкожен для всех установок, физически отрезая соседние кабинеты и планшеты от сервера клиники.
   - **Системное исправление:** считывать `nodeRole` из `workstation.json`:
     - `solo_local` → `API_HOST = "127.0.0.1"` (максимальная изоляция);
     - `server_host` → `API_HOST = "0.0.0.0"` (порты `4100` HTTP redirect/fallback и `4443` HTTPS/WSS);
     - **Нерушимый инвариант безопасности:** `pg18ProcessManager.cjs` **ВСЕГДА** биндит PostgreSQL 18 строго на **`127.0.0.1:5432`** (никогда `0.0.0.0`!), поэтому база данных недоступна из сети напрямую даже при компрометации гостевого Wi-Fi!

---

### 6.3. Zero-IT LAN Discovery и Локальный HTTPS без «красного экрана» (решение блокировки микрофона `getUserMedia`)

**Почему это критический архитектурный узел, а не «косметика»:**
Chrome, Edge, Safari (iPadOS) и Android WebView жёстко блокируют **`navigator.mediaDevices.getUserMedia`** (голосовая диктовка Copilot, USB интраоральная камера), `crypto.subtle` и установку PWA, если CRM открыта по `http://192.168.1.50:4100` (не-Secure Context). Самоподписанный сертификат без CA вызывает пугающий красный экран браузера, от которого персонал впадает в панику.

```mermaid
flowchart LR
    subgraph HOST["Главный ПК клиники (server_host)"]
        CA["DENTE Clinic Local Root CA<br/>(ECDSA P-256 · Ключ в Windows DPAPI)"]
        CERT["Auto-SAN TLS Cert (:4443)<br/>dente.local + текущий LAN IPv4<br/>(Hot-Reload при смене DHCP IP <50 мс)"]
        BEACON["LAN Discovery Service<br/>UDP Beacon :4101 + mDNS _dente._tcp"]
    end

    subgraph WIN_CLI["ПК врача (Кабинет 2 · Windows)"]
        WIN_TRUST["Автодоверие Root CA<br/>Cert:\\LocalMachine\\Root (при установке)"]
        WIN_APP["DENTE Desktop / Chrome<br/>HTTPS + WSS + getUserMedia ✅"]
    end

    subgraph TABLET["Планшет врача / пациента (iPad / Android F6)"]
        QR_CA["QR-профиль доверия<br/>.mobileconfig (iOS) / .crt (Android)"]
        TAB_APP["Chairside + Голос + Подпись ИДС<br/>HTTPS + WSS + getUserMedia ✅"]
    end

    CA -->|"Подписывает"| CERT
    BEACON -.->|"Автопоиск клиники (0 ручных IP)"| WIN_APP
    CA -->|"Публичный .crt"| WIN_TRUST --> WIN_APP
    CA -->|"Публичный .crt / .mobileconfig"| QR_CA --> TAB_APP
```

**Ключевые детали реализации:**
1. **Локальный Удостоверяющий Центр клиники (`DENTE Clinic Local Root CA`):** генерируется 1 раз при первичной инициализации `server_host` (ECDSA P-256, срок 10 лет). Приватный ключ **никогда не покидает `desktopSecretVault.cjs` (Windows DPAPI)**; наружу отдаётся только публичный сертификат `.crt`.
2. **Стабильный hostname `dente.local` против потери `IndexedDB Outbox` при смене DHCP IP (`Anti-Origin-Loss`):** если планшет или ПК подключён по голому IP (`https://192.168.1.50:4443`), а роутер после отключения света выдал серверу `.62`, смена HTTPS Origin моментально **обнуляет локальный `IndexedDB Outbox` и сессию** в браузере! Поэтому LAN Discovery (`mDNS _dente._tcp` + встроенный мини-резолвер для Windows `hosts` / mDNS) закрепляет постоянный локальный домен **`https://dente.local:4443`** (или `<clinicSlug>.dente.local:4443`), а сетевой монитор в `server_host` каждые `30 с` при смене IPv4 за `< 50 мс` обновляет SAN листового сертификата и payload mDNS/UDP `:4101` — без смены Origin и без разрыва черновиков!
3. **Правда про iOS 17+/Android 14+ TLS Trust и публичный `Cloud Relay`:** для iPad после установки `.mobileconfig` мастер выводит 2-шаговую фотоподсказку (*«Настройки → Основные → Об этом устройстве → Доверие сертификатам»*), а при наличии интернета предпочтительнее публичный валидный Let's Encrypt через `Cloud Relay` (`0` установок CA на планшеты и 100% работа `getUserMedia` / WebPush).

---

### 6.4. Автонастройка правил Windows Firewall (строго профиль `Private`)

90% жалоб «На ресепшене работает, а в Кабинете 2 не открывается» имеют две причины в Windows 10/11: `(1)` порт закрыт Брандмауэром Windows, `(2)` Windows по умолчанию пометила офисную сеть клиники как **`Public` (Общедоступная)**, заблокировав весь входящий LAN-трафик.

**Идемпотентный PowerShell-контур (вызывается инсталлятором для `server_host` и кнопкой «Починить сеть» в Мастере `H6`):**
1. Проверяет `Get-NetConnectionProfile`: если активный Ethernet/Wi-Fi адаптер клиники стоит в `NetworkCategory = Public`, явно предупреждает пользователя человеческим языком и по подтверждению переводит профиль в `Private`.
2. Создаёт строго **3 точечных правила исключительно для профиля `Private`** (никогда `Public`!):
   - `DENTE-CRM-API-LAN` — входящий `TCP 4100, 4443` строго для бинарника сервера DENTE;
   - `DENTE-CRM-Discovery` — входящий `UDP 4101` (LAN Beacon);
   - `DENTE-CRM-DICOM-SCP` — входящий `TCP 11112` (создаётся/включается при активации приёмника снимков).
3. Проверяет, что порт **`5432` (PG18)** **НЕ** открыт в Firewall (инвариант безопасности).

---

### 6.5. Антивирусный иммунитет РФ 2025–2026 (SmartScreen, Kaspersky, Dr.Web, Defender)

> **Критическая честная поправка 2025–2026 (`[ПОДТВЕРЖДЕНО СПЕЦИФИКАЦИЕЙ]`):** покупка дорогого EV-сертификата **больше не даёт мгновенного обхода Windows Defender SmartScreen** — Microsoft унифицировала политику репутации для OV, EV и Azure Trusted Signing. Одновременно типичный Electron+NSIS установщик со встроенным PostgreSQL 18 регулярно ловит ложные срабатывания (False Positives) в **Kaspersky** и **Dr.Web** на российских ПК.

**Обязательный 5-ступенчатый стандарт релизного конвейера (`H6`):**
1. **Сквозная Authenticode-подпись всех бинарников:** подписывается не только `DENTE-Setup.exe`, но и `DENTE.exe`, `dente-twain-helper.exe`, `DenteHardwareAgent.exe` и скрипт `hardware-probe.ps1` одним стабильным сертификатом издателя (OV/EV или Azure Trusted Signing + RFC 3161 Timestamp) — только стабильный `Publisher` накапливает репутацию SmartScreen между релизами.
2. **Анти-эвристическая гигиена:** запрет UPX/нестандартных пакеров; запрет `powershell -EncodedCommand` и скрытого дропа `.exe` в `%TEMP%`; строгий `asInvoker` в манифесте самого приложения (UAC — только при установке и явном действии администратора).
3. **Обязательный Pre-Release Gate для РФ-антивирусов:** перед переключением канала автообновлений `stable` CI-конвейер прогоняет подписанный билд через **VirusTotal** и заблаговременно (за 24 ч до массовой раскатки) отправляет SHA-256/дистрибутив в **Kaspersky OpenTIP (Allowlist Program)** и **Dr.Web White-List**.
4. **Zero-IT исключения антивирусов РФ (Windows Defender автонастройка + памятка Kaspersky / Dr.Web для `PGDATA` и локального порта):**
   - Антивирус в реальном времени, сканирующий каждый WAL-сегмент PostgreSQL 18 (`PGDATA`) и каждый из 400 DICOM-срезов КЛКТ, замедляет слабый ПК с 5400 RPM HDD на **40–60%** и провоцирует ложную блокировку локального сервера.
   - **Автоматическая детекция активного антивируса (`electron/scripts/configure-av-exclusions.ps1`, строго подписан Authenticode, 0 `-EncodedCommand`):**
     - Читает WMI `Get-CimInstance -Namespace root\SecurityCenter2 -ClassName AntiVirusProduct` и определяет активный продукт (`Windows Defender` vs `Kaspersky` vs `Dr.Web` vs иной).
   - **Ветка А — Активен Windows Defender (штатный AV на 60%+ клиник РФ):**
     - На шаге установки `server_host` в `installer.nsh` (прозрачная галочка «Оптимизировать скорость базы данных в Защитнике Windows», включена по умолчанию — без скрытых обходов!) выполняются строго 4 узких исключения через `Add-MpPreference`:
       - `-ExclusionPath`: `%PROGRAMDATA%\DENTE\pgdata`, `%PROGRAMDATA%\DENTE\pacs`, `%PROGRAMDATA%\DENTE\backups`;
       - `-ExclusionProcess`: `%PROGRAMFILES%\DENTE\resources\pg18\bin\postgres.exe`, `%PROGRAMFILES%\DENTE\DENTE.exe`.
     - Результат проверяется через `Get-MpPreference` и сохраняется в `workstation_profiles.firewall_status_json.avExclusions` (`applied | skipped_third_party_av | failed_permission`).
   - **Ветка Б — Обнаружен Kaspersky Standard / Endpoint Security или Dr.Web (сторонние AV не разрешают скриптам менять свои списки):**
     - Установщик и ИТ-раздел `S6` автоматически показывают **3-шаговую визуальную памятку с кнопкой «Скопировать все пути»** и PDF-версией:
       1. *Исключения файлового антивируса (Доверенная зона):* `%PROGRAMDATA%\DENTE\pgdata\*`, `%PROGRAMDATA%\DENTE\pacs\*`, `%PROGRAMFILES%\DENTE\resources\pg18\bin\postgres.exe`;
       2. *Исключения сетевого экрана (только локальная сеть клиники / Доверенная сеть):* разрешить входящие `TCP 4100, 4443`, `UDP 4101`, `TCP 11112` (DICOM) — и **НЕ открывать `TCP 5432`**;
       3. *Доверенная программа:* добавить `DENTE.exe` и `DenteHardwareAgent.exe` в группу «Доверенные» (Kaspersky: *Настройки безопасности → Угрозы и исключения → Настроить исключения*; Dr.Web: *Центр безопасности → Исключения → Файлы и папки*).

---

### 6.6. Безопасные автообновления, ночное окно и Windows Service Watchdog (развитие `B6`)

Опираясь на уже реализованный в `B6` (`windowLifecycleAndUpdater.cjs`) холодный бэкап `PGDATA` + 60-секундный health-check автооткат, волна `H6` закрывает последние 3 эксплуатационных риска:
1. **Окно безопасного обновления (`UpdateSafetyGate`):** `server_host` **никогда** не инициирует перезапуск для апдейта, если в PG18 есть активная `payment_execution_sagas` в состоянии `TERMINAL_PENDING`, идёт приём КЛКТ в DICOM SCP или открыт незавершённый визит — обновление скачивается в фоне и применяется при закрытии смены или по явному подтверждению.
2. **Поэтапная раскатка (Canary Rollout `5% → 25% → 100%`):** критическая страховка от регрессии на разнородном парке Windows 10/11 и антивирусов.
3. **Системная служба `DenteClinicServerSvc`:** для роли `server_host` супервизор PG18 + Fastify API + DICOM SCP может работать как системная служба Windows (с автоматическим перезапуском при падении `sc failure ... reset= 86400 actions= restart/5000`), чтобы после ночного обновления Windows врачи в 08:30 утра сразу начинали приём, даже если администратор на ресепшене ещё не разблокировал рабочий стол!

---

### 6.7. Неубиваемый Dual-Mode Mobile Photo & DataMatrix Bridge (Локально LAN HTTPS ↔ Через Cloud Relay / S3) `[USER-DIRECTIVE]`

> **Прямая директива владельца (`[USER-DIRECTIVE]`):** Фотографирование с телефона, скан бумаг и считывание 2D DataMatrix должны работать **неубиваемо двумя равноправными путями** — либо полностью **локально внутри клиники по Wi-Fi** (`0 ₽`, работает при полностью выключенном интернете!), либо **автоматически прозрачно через нашу инфраструктуру (`relay.dentecrm.ru` `DCR1` `64 KiB` чанки ИЛИ `Presigned PUT` в `Selectel/Yandex S3` с авто-скачиванием клиникой и удалением после `SHA-256`)**, если телефон врача на 4G/LTE или на гостевом Wi-Fi с `Client Isolation`!

#### Живой аудит кода (`HEAD = a8290c3294`, проверено `read_file` на `2026-12-04`):
- **Что УЖЕ работает (сохранить и опираться):** [`apps/api/src/routes/photoBridgeRoutes.ts:113-200`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/photoBridgeRoutes.ts#L113-L200) уже переведён в `V2.9-B` на **`public_route_index`** (`upsertPublicRouteIndex` на `L132-137`, `resolvePhotoBridgeSessionJobRow` на `L174`, `deletePublicRouteIndex` на `L161-167, L187-193` — **0 `withSuperuserBypass`**!), имеет лимит `MAX_PHOTO_UPLOAD_BYTES = 25 * 1024 * 1024` (`L32`) и `validateUploadMagicBytes` (`L28`). Модуль `lanNetwork.ts` разбит в `V2.9-C Batch-2` (`a8290c3294`) на `apps/api/src/routes/lanNetworkModules/*.ts`.
- **Три реальных бага в живом коде (цель исправления в `H6`):**
  1. [`apps/web/src/components/photography/ChairsidePhotoQrBridgeModal.tsx:54-56`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/ChairsidePhotoQrBridgeModal.tsx#L54-L56) строит URL QR-кода как `` `${window.location.origin}/#photo-bridge?token=${token}` `` → в Electron `.exe` (`loopbackHttpServer.cjs`) это порождает **мёртвый для смартфона `http://127.0.0.1:<port>/#photo-bridge?token=...`**!
  2. [`ChairsidePhotoQrBridgeModal.tsx:153,178`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/ChairsidePhotoQrBridgeModal.tsx#L153) делает слепой HTTP-поллинг `/api/photo-bridge/poll/${token}` каждые `2 000 мс` вместо WebSocket push.
  3. [`apps/cloud-relay/src/chunkProtocol.ts:379-400`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/chunkProtocol.ts#L379-L400) (`ALLOWED_RELAY_ROUTES`) **всё ещё не содержит `/api/photo-bridge`**!

#### Целевая сквозная архитектура (`Dual-Mode Signed QR + 600ms Parallel Race-Check`):

```mermaid
sequenceDiagram
    autonumber
    participant DOC as Экран врача (ChairsidePhotoQrBridgeModal)
    participant API as Сервер клиники (Fastify + lanNetworkModules)
    participant MOB as Смартфон врача/ассистента (#photo-bridge)
    participant REL as relay.dentecrm.ru (DCR1 64 KiB)
    participant S3 as Selectel / Yandex S3 (РФ, 152-ФЗ, TTL 1ч)

    DOC->>API: POST /api/photo-bridge/session (mode, patientId, visitId, presetId)
    API-->>DOC: { signedDualQrToken, lanOrigin, lanProbeUrl, relayOrigin, s3FallbackEnabled }
    Note over DOC: QR содержит подписанный dual-токен (НИКОГДА 127.0.0.1!)

    MOB->>MOB: Сканирование QR -> запуск 600ms Race-Check!
    par Ветка A: Локальный Wi-Fi клиники (таймаут 600ms, строго HTTPS — без Mixed Content!)
        MOB->>API: GET https://<lan-ip>:4443/health (timeout=600ms, Local Root CA с SAN IP+dente.local)
    and Ветка B: Резерв (4G/LTE или Wi-Fi с Client Isolation)
        MOB->>REL: Проверка доступности relay.dentecrm.ru / app.dentecrm.ru
    end

    alt LAN ответил <= 600ms (Телефон в Wi-Fi клиники, работает без интернета!)
        MOB->>API: Прямой POST /api/photo-bridge/upload/:token (LAN HTTPS Local Root CA, 0 ₽)
    else LAN таймаут 600ms / AP Isolation (4G/LTE или гостевой Wi-Fi)
        alt Активен туннель Cloud Relay (локальный .exe за NAT)
            MOB->>REL: HTTPS upload -> DCR1 64 KiB чанки -> прямой стрим на ПК клиники (0 PHI на диске релея!)
            REL-->>API: Потоковая запись + проверка SHA-256
        else Релейный буфер S3 / Облачная клиника
            MOB->>API: POST /api/photo-bridge/presign-put (через relay/cloud) -> Presigned PUT URL + sha256
            MOB->>S3: Прямой PUT зашифрованного блоба (минуя RAM API!)
            API->>S3: Auto-Pull -> проверка SHA-256 === expected -> сохранение в UPLOADS_DIR
            API->>S3: Немедленный DELETE транзитного блоба (+ S3 Lifecycle 1ч)
        end
    end

    API-->>DOC: WebSocket push photo_bridge:item_received (<300 мс) -> Экран врача + 2-й монитор кресла!
```

1. **Двойной подписанный QR-токен и исправление `127.0.0.1` (`PhotoBridgeDualOriginResolver`):**
   - `POST /api/photo-bridge/session` в `photoBridgeRoutes.ts` возвращает структурированный `DualBridgeSessionBundle`:
     - `token`: CSPRNG session token (регистрируется в `public_route_index`, TTL `15 мин`);
     - `lanProbeOrigin`: верифицированный LAN IPv4 из `lanNetworkModules/*` (`https://<lan-ip>:4443`, probe строго `https://<lan-ip>:4443/health` по Local Root CA с SAN `DNS:dente.local` + `IP:<lan-ip>` — **без Mixed Content с HTTPS-страницы на HTTP `:4100`** и с обходом роутеров с DNS Rebinding Protection; **строгий запрет `127.0.0.1` / `localhost`!**);
     - `cloudRelayOrigin`: `https://relay.dentecrm.ru/portal/<clinicSlug>` (или `https://app.dentecrm.ru` для облачных тенантов);
     - `qrPayloadUrl`: в зависимости от режима (`auto_dual` по умолчанию): если клиника онлайн с релеем → единая короткая HTTPS-ссылка с параметром `&lan=<base64url(https://<lan-ip>:4443)>&sig=<hmacSha256_16>` (телефон мгновенно открывается даже на 4G и сразу делает **`600ms` race-check** до LAN IP, переключаясь на прямой LAN HTTPS, если в Wi-Fi клиники!); если интернета в клинике нет вообще (режим `lan_only_offline`) → QR сразу ведёт на `https://<lan-ip>:4443/#photo-bridge?token=...`!
     - `HMAC-SHA256` подпись параметра `lan` в URL гарантирует, что злоумышленник не сможет подсунуть сторонний LAN-адрес (анти-SSRF / анти-фишинг токена!).
2. **Бесшовный `600ms` Race-Check и 3-уровневый транспорт (`LAN HTTPS` → `Cloud Relay DCR1` → `Presigned S3 + Verify & Delete`):**
   - **Уровень 1 — LAN HTTPS (Local Root CA, `0 ₽`, 0 зависимости от интернета):** при ответе `https://<lan-ip>:4443/health` за `<= 600ms` все фото/PDF/штрихкоды летят напрямую на сервер клиники.
   - **Уровень 2 — Cloud Relay (`relay.dentecrm.ru`, `DCR1` `64 KiB` чанки):** в [`apps/cloud-relay/src/chunkProtocol.ts:379`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/chunkProtocol.ts#L379) добавляется `{ path: "/api/photo-bridge", exact: false }`. При обрыве/изоляции LAN (4G/LTE или гостевой Wi-Fi с `Client Isolation`) телефон без пересканирования QR прозрачно льёт чанки через релей прямо в локальный Fastify клиники (**0 байт фото сохраняется на диске релея!**).
   - **Уровень 3 — Прямой `Presigned PUT` в `Selectel / Yandex Object Storage (РФ, 152-ФЗ)`:** для облачных клиник (разгрузка RAM API-ноды на 10–20 МБ файлах) и как гарантированный буфер при кратковременном моргании туннеля:
     1. Телефон считает `SHA-256` очищенного файла на клиенте (`crypto.subtle.digest("SHA-256", buf)`) и запрашивает одноразовый `Presigned PUT` (`max 25 МБ`, `TTL 5 мин`).
     2. Загружает файл напрямую в S3-бакет РФ (`transit/photo-bridge/<orgId>/<sessionId>/<itemId>`).
     3. Клинический сервер (`PhotoBridgeS3PullWorker`, вне PG TX, `concurrency = 1`) скачивает файл потоково, **сверяет `SHA-256` с контрольной суммой клиента** (при несовпадении — отбрасывает!), сохраняет в локальный `UPLOADS_DIR` / `MediaVault` и **немедленно вызывает `DeleteObject` в S3** (плюс страховочное S3 Bucket Lifecycle Rule: жёсткое автоудаление префикса `transit/photo-bridge/` через `1 час`, чтобы транзитные ПДн никогда не копились в облаке!).
3. **Четыре встроенных клинико-хозяйственных режима в мобильном интерфейсе `#photo-bridge` (0 авторизации, 0 дев-жаргона `8zg`):**
   - **Режим 1 — Стоматологические трафареты съёмки (SVG Viewfinder Guides):**
     - Настраиваемые полупрозрачные маски-контуры поверх живого видео камеры (`getUserMedia` rear camera, автофокус, кнопка вспышки/фонарика): **`Улыбка`**, **`Ретрактор` (прямая / левая / правая боковые)**, **`Верхняя и Нижняя дуги` (зеркало с быстрой кнопкой горизонтального отзеркаливания!)**, **`Зуб FDI`** (подпись номера зуба прямо на сетке кадра). Автопереход к следующему слоту пресета после каждого кадра.
   - **Режим 2 — Авто-EXIF Strip и умная компрессия на телефоне:**
     - Перед отправкой каждый кадр прогоняется через `OffscreenCanvas` / `Canvas` (`chairsidePhotoCompressor.ts`): применяет правильный поворот, **полностью стирает EXIF-метаданные** (GPS-координаты, модель и серийный номер личного телефона врача — соблюдение 152-ФЗ и гигиены данных!) и сжимает в `WebP` / `JPEG` (`<= 2560px`, `~300–600 КБ`).
   - **Режим 3 — Многостраничный скан паспорта, полиса ДМС и бумажного ИДС в компактный PDF:**
     - Кнопка в том же мосту *«Скан документа (1..N стр.)»*: серия снимков страниц с фильтром контрастности («Документ»), перестановкой/удалением страниц и сборкой в **единый компактный PDF (`<= 3 МБ`)** с вычислением `paper_scan_sha256` → ложится прямо в `generated_documents` (закрывая `TIER_1_PAPER_SCAN` в `RF_MEDLEGAL`!) или `attachments` пациента.
   - **Режим 4 — Камера-сканер 2D DataMatrix (Наклейки имплантатов + коробки «Честного Знака» без покупки USB-сканера!):**
     - Встроенный живой декодер GS1 DataMatrix (`BarcodeDetector` на Android Chrome + локальный WASM `@zxing/wasm` Apache-2.0/MIT для iOS Safari, `0` внешних API-вызовов!) с сохранением управляющего разделителя **`GS (0x1D)`** и разбором GS1 Application Identifiers: `(01)` GTIN, `(21)` Serial, `(17)` Срок годности, `(10)` LOT/партия.
     - **Сценарий А (Хирургия/Имплантология):** ассистент наводит телефон на стикер коробки имплантата (Straumann / Osstem / Nobel / Dentium) → LOT, размер и срок годности мгновенно заполняют протокол `implant_installations` (и паспорт имплантата в `RF_MEDLEGAL`!).
     - **Сценарий Б (Тихий бэк-офис склада / МДЛП, `8v`):** приёмка или пакетное списание коробок анестетиков/медизделий «Честного Знака» камерой смартфона по тому же API-контракту, что и проводной USB 2D-сканер (§5.2) — **экономия `8 000–24 000 ₽` для соло-клиник `8n`**, при строгом запрете навязывать поштучное сканирование карпул врачу у кресла!
4. **Мгновенная доставка на экран врача и 2-й монитор (`WebSocket Push`) + Тихий фоновый AI-конвейер (`[USER-DIRECTIVE]`):**
   - В `photoBridgeRoutes.ts` после успешного сохранения снимка/PDF/DataMatrix вызывается `wsBroker.emitToOrg(orgId, "photo_bridge:item_received", { tokenHash, patientId, visitId, mode, item })`.
   - `ChairsidePhotoQrBridgeModal.tsx` подписывается на WS-событие (2-секундный поллинг заменяется на тихий страховочный fallback раз в `8 с` только при `wsState !== 'connected'`) — снимок появляется у врача и на **2-м мониторе перед пациентом** за **`< 300 мс`** после нажатия затвора!
   - **Фоновый триаж без блокировки врача (`CLINICAL_AI_BRAIN §7.3.1`):** сразу после сохранения и EXIF-зачистки фото/прицельные тихо проходят через `photo_triage_vision` (`>= 0.85` — авто-тег ракурса/FDI/комментария с `Undo`; `0.55..0.84` — тихий чип вопроса; `< 0.55` — `0px` шума), а входящие КЛКТ с HotFolder/DICOM-моста с `concurrency = 1` в фоне прогревают 0-ML классификацию 4 геометрий + расчёт `T_opt` (`4–6` ОПТГ-вариантов готовы к моменту открытия вьюера!).

**Анти-грабли Dual-Mode Photo Bridge для будущих исполнителей:**
1. **НИКОГДА не собирать QR-URL через `window.location.origin` в Electron** — в `.exe` это `127.0.0.1` и QR на телефоне гарантированно мёртв!
2. **НИКОГДА не оставлять транзитные фото в S3 без `SHA-256` проверки и немедленного `DeleteObject`** (+ обязательное 1-часовое S3 Lifecycle Rule).
3. **НИКОГДА не доверять неподписанному `?lan=` параметру из URL** — обязательна проверка HMAC-подписи сессии и RFC1918-валидация (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`).
4. **НИКОГДА не терять байт `0x1D` (`GS`) при сканировании DataMatrix с камеры** и **НИКОГДА не показывать в UI мобильной страницы техжаргон** (`DCR1`, `Presigned PUT`, `SHA-256`, `UUID`, `AP Isolation`).

---

## Раздел 7. «Убийца 80% звонков в техподдержку»: Plug-and-Play Мастер Оборудования, Self-Healing и Анонимный Отчёт Поддержки

Самое совершенное аппаратное ядро провалится на рынке частной стоматологии, если для подключения кассы АТОЛ или визиографа Vatech нужно открывать Диспетчер устройств Windows, искать номер COM-порта и редактировать INI-файлы в Блокноте. Задача этого слоя (стык волн `S4` + `S5` + `S6` + `H6`) — превратить настройку и эксплуатацию всего парка оборудования в понятный 2-минутный сценарий для администратора или главного врача.

---

### 7.1. Двухминутный Plug-and-Play Мастер Оборудования (`SettingsWorkspaceShell`)

> **Жёсткий UX-инвариант (Мандат 8zg — Zero UI Dev-Jargon):** на основном экране Мастера персонал видит **только спокойный клинический и хозяйственный язык** («Касса АТОЛ 22ПТК — готова к работе», «Рентген Vatech EzDent-i — подключён», «Приёмник снимков клиники — включён», «Проверьте бумагу в кассе»). Никаких `COM3 115200`, `ECONNREFUSED`, `54-ФЗ`, `UUID`, `VID_2912` или «1 клик» в видимых карточках! Все низкоуровневые параметры (порты, AE Titles, кодировки, JSON-логи, исключения антивируса) вынесены под сворачиваемую панель **«Техническая диагностика (ИТ-режим)»** (`S6`).

**4-канальный конвейер автообнаружения (`HardwareAutoDiscoveryEngine`):**
1. **Сканирование установленного рентген- и 3D-ПО Windows (read-only, 0 UAC):**
   - `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall` и `WOW6432Node` + `C:\Windows\VDDS_MMI.INI` + `sifiledb.ini` + стандартные каталоги Vatech / Sidexis / Romexis / Carestream / MyRay / Genoray / VistaSoft / Medit Link / 3Shape.
   - Сразу на этапе обнаружения проверяется **право записи** на рабочие папки (`VTE2Loader32.exe` для `linkage.xml`, `siomin.sdx`, папка `sb_pilot.exe`) — если Windows запретила запись в `Program Files (x86)`, Мастер прямо здесь предупреждает об этом и предлагает исправление прав в одно действие!
2. **USB `VID:PID+Serial` аппаратный классификатор:**
   - Автоматически распознаёт класс подключённого USB-устройства без гадания по номерам COM-портов:
     - **ККТ АТОЛ** (`VID 0x2912`), **Штрих-М / Poscenter** (`STM32 VCP 0x0483` / `CP210x 0x10C4` / `FTDI 0x0403` + дескриптор устройства);
     - **2D-сканеры DataMatrix** (`Honeywell 0x0C2E`, `Mindeo 0x2DD6`, `Zebra/Symbol 0x05E0`, `Mertech 0x28E9`);
     - **Банковские терминалы** (`PAX 0x2FB8`, `Verifone 0x11CA`, `Ingenico 0x0B00`);
     - **Принтеры чеков и этикеток** (`Epson 0x04B8`, `Zebra 0x0A5F`, `TSC 0x1203`, `Godex 0x195F`, `Xprinter 0x0416/0x1FC9`).
3. **Быстрый LAN-сканер клиники (строго текущая `/24` подсеть, таймаут `400 мс`, ограниченный concurrency):**
   - Находит сетевые АТОЛ Web-сервер (`:16732`), KkmServer (`:5893`), Штрих-М TCP (`:7778`), сетевые термопринтеры (`:9100`), Inpas `DCService` и DICOM-аппараты (`:104`, `:11112`).
4. **Живая проверка (Live Probe в 1 действие):**
   - Каждая карточка устройства в Мастере объединяет локальную пробу `DENTE Local Hardware Bus` и серверный тестер `hardwareAndStorageTesters.ts`: «Проверить кассу» (реальный `queryDeviceInfo` + статус смены/ФН), «Пробная этикетка/слип», «Пробный запуск рентгена» (открытие тестовой карточки), «Проверка СБП/Облачной кассы».

---

### 7.2. Пять автономных контуров самолечения (`Self-Healing Loops`)

Более 80% реальных обращений клиник в техподдержку приходятся всего на **5 повторяющихся эксплуатационных сбоев**. Для каждого из них в `DENTE Local Hardware Bus` закладывается замкнутый контур автоматического или одношагового самолечения:

| # | Типовой сбой в клинике | Корневая причина в Windows / железе | Автоматическое действие Self-Healing в DENTE | Результат для клиники |
|---|---|---|---|---|
| **1** | **«Отвалилась касса / сканер / пинпад после уборки»** | Кабель воткнули в соседний USB-порт → Windows переназначила `COM3 → COM5` | При настройке сохраняется неизменный ключ `(usb_vid, usb_pid, usb_serial_number)` в `workstation_usb_bindings` (DDL `0321`). При ошибке открытия `COM3` драйвер мгновенно находит то же устройство на `COM5`, прозрачно перепривязывает порт (а для пинпада Сбера — атомарно обновляет `ComPort=` в `pinpad.ini` с `.bak`) и повторяет команду! | **0 звонков в поддержку** — администратор даже не замечает сбой. |
| **2** | **«Принтер молчит / не печатаются договоры и этикетки»** | Зависла служба `Print Spooler` Windows или битое `.SPL`-задание заблокировало очередь | При таймауте печати `> 10 с` диагностика проверяет статус `Spooler` и возраст заданий в очереди → в UI появляется кнопка **«Перезапустить очередь печати»** (чистка зависших заданий + перезапуск службы). | Починка за **4 секунды** без перезагрузки ПК. |
| **3** | **«Касса не пробивает чек утром / ошибка смены»** | Истекли 24 часа кассовой смены либо скопилась очередь ОФД / кончается ресурс ФН | Проактивный сторож за 60 мин до истечения 24ч + в момент отказа предлагает **«Закрыть и открыть новую смену»** и сразу допечатывает чек (Раздел 3.5). | **0 простоев очереди** пациентов на ресепшене. |
| **4** | **«Кабинет 2 и планшет перестали видеть сервер клиники»** | Роутер после мигания света выдал новый DHCP IP либо обновление Windows сбросило сеть в `Public` | Сервер автоматически за `< 50 мс` перевыпускает SAN-сертификат на новый IP и обновляет UDP Beacon `:4101`; при сетевом профиле `Public` или отсутствующем правиле Firewall Мастер предлагает **«Восстановить сетевой доступ кабинетов»**. | Восстановление LAN и микрофона на планшетах за **10 секунд**. |
| **5** | **«Снимки перестали прилетать с визиографа / КТ»** | Упал или занят порт `11112` DICOM SCP, либо слетел наблюдатель Hot-Folder | Встроенный Watchdog перезапускает SCP/Watcher с экспоненциальным backoff; при `EADDRINUSE` определяет и показывает имя процесса, занявшего порт `11112`. | Прозрачная диагностика вместо «чёрного ящика». |

---

### 7.3. Пакет Анонимной Диагностики Поддержки (нулевой AnyDesk, 100% соблюдение 152-ФЗ)

Если случилась нетривиальная проблема, администратор нажимает **«Собрать отчёт для поддержки»** (`POST /api/system/support-bundle` + локальная сборка через Electron IPC) и за `2 секунды` получает компактный `.zip` (`< 2 МБ`):
- **Что внутри:** `staging-manifest.json`, версии ОС / Electron / PG18 / `workstation_profiles`, карта оборудования (`VID:PID`, роли, последние задержки и статусы), состояние Firewall и сетевого профиля, сводка очередей `fiscal_receipt_queue` / `payment_execution_sagas` (только статусы, счётчики и коды ошибок), телеметрия ФН/ОФД/смены, последние `500` строк структурированных логов API, Electron Main, DICOM SCP и PG18.
- **Жёсткий инвариант безопасности (`PiiAndSecretSanitizer`):** каждый файл перед упаковкой проходит потоковый санитайзер — гарантированно **0 ФИО пациентов**, **0 телефонов/email/ИНН/СНИЛС**, **0 паролей/токенов/ключей из `ClinicSecretVaultService` и DPAPI**, **0 медицинских записей и снимков**. Инженер поддержки видит точную первопричину за 30 секунд без вторжения в персональные данные клиники.

---

## Раздел 8. Мастер-План Исполнения `H1–H2 (Delta) → H3 → H4 → H5 → H6`, DDL `0320..0321`, Контракты, HIL-Эмуляторы и Чеклист Анти-Ошибок

### 8.1. Канонический PostgreSQL 18 DDL (`0320` и `0321`, поверх `0000` + `0315..0319`)

Все миграции следуют канону `0315_b8_dms_claims_and_licensing.sql` (и сдвинуты на **`0320..0321`**, чтобы гарантировать **0 коллизий** с уже занятыми `0315..0319` и `0322..0325` в `RF_MEDLEGAL...`): `uuidv7()`, `BIGINT *_kopecks`, `ENABLE + FORCE ROW LEVEL SECURITY` с политикой `tenant_isolation`, `ON DELETE CASCADE/SET NULL` и **строгое расширение существующих таблиц без дублирования** (`imaging_studies`, `imaging_instances`, `fiscal_receipt_queue`, `workstation_profiles`, `sterilization_logs`, `intraoral_scan_sessions`).

#### Миграция 1: `apps/api/drizzle/0320_hardware_dicom_routes_and_payment_sagas.sql` (`H2-Delta + H3 + H4`)

```sql
-- 1. Маршрутизация нескольких рентген-аппаратов / филиалов по AE Title и кодировке (GAP-03)
CREATE TABLE IF NOT EXISTS "dicom_ae_routes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "public"."clinics"("id") ON DELETE SET NULL,
	"default_workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE SET NULL,
	"called_ae_title" text NOT NULL,
	"calling_ae_title" text,
	"display_label" text NOT NULL,
	"charset_profile" text NOT NULL DEFAULT 'utf8',
	"modality_override" text,
	"auto_bind_policy" text NOT NULL DEFAULT 'patient_id_then_name_dob',
	"is_active" boolean NOT NULL DEFAULT true,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_dicom_ae_routes_charset"
		CHECK ("charset_profile" IN ('utf8', 'cyrillic_iso', 'latin_translit')),
	CONSTRAINT "chk_dicom_ae_routes_bind_policy"
		CHECK ("auto_bind_policy" IN ('patient_id_only', 'patient_id_then_name_dob', 'unassigned_inbox'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_dicom_ae_routes_called_calling"
	ON "dicom_ae_routes" ("called_ae_title", COALESCE("calling_ae_title", '*'));
CREATE INDEX IF NOT EXISTS "idx_dicom_ae_routes_org" ON "dicom_ae_routes" ("organization_id");
ALTER TABLE "dicom_ae_routes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "dicom_ae_routes" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON "dicom_ae_routes";
CREATE POLICY "tenant_isolation" ON "dicom_ae_routes"
	USING (current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid)
	WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid);

-- 2. Кэш превью <50 мс для существующих таблиц рентген-снимков (GAP-03)
ALTER TABLE "imaging_studies"
	ADD COLUMN IF NOT EXISTS "preview_thumb_path" text,
	ADD COLUMN IF NOT EXISTS "preview_view_path" text,
	ADD COLUMN IF NOT EXISTS "preview_generated_at" timestamp with time zone;
ALTER TABLE "imaging_instances"
	ADD COLUMN IF NOT EXISTS "preview_thumb_path" text,
	ADD COLUMN IF NOT EXISTS "preview_view_path" text;

-- 3. Детерминированная идемпотентность, маршрут и маркировка в существующей fiscal_receipt_queue (GAP-01)
ALTER TABLE "fiscal_receipt_queue"
	ADD COLUMN IF NOT EXISTS "workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "fiscal_provider" text NOT NULL DEFAULT 'atol_dto10',
	ADD COLUMN IF NOT EXISTS "external_request_id" text,
	ADD COLUMN IF NOT EXISTS "next_retry_at" timestamp with time zone NOT NULL DEFAULT now(),
	ADD COLUMN IF NOT EXISTS "marking_validation_json" jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS "uq_fiscal_receipt_queue_org_ext_req"
	ON "fiscal_receipt_queue" ("organization_id", "external_request_id")
	WHERE "external_request_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_fiscal_receipt_queue_retry"
	ON "fiscal_receipt_queue" ("status", "next_retry_at");

-- 4. Журнал проверок Разрешительного режима Честный ЗНАК (ПП РФ №1944, Тег 1260)
CREATE TABLE IF NOT EXISTS "fiscal_marking_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"fiscal_queue_id" uuid REFERENCES "public"."fiscal_receipt_queue"("id") ON DELETE SET NULL,
	"kiz_sha256" text NOT NULL,
	"req_id" text NOT NULL,
	"req_timestamp" bigint NOT NULL,
	"check_mode" text NOT NULL DEFAULT 'online_cdn',
	"is_allowed" boolean NOT NULL,
	"block_reason" text,
	"tag_1260_json" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "chk_fiscal_marking_mode" CHECK ("check_mode" IN ('online_cdn', 'local_module'))
);
CREATE INDEX IF NOT EXISTS "idx_fiscal_marking_checks_org_queue"
	ON "fiscal_marking_checks" ("organization_id", "fiscal_queue_id");
ALTER TABLE "fiscal_marking_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fiscal_marking_checks" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON "fiscal_marking_checks";
CREATE POLICY "tenant_isolation" ON "fiscal_marking_checks"
	USING (current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid)
	WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid);

-- 5. Crash-Safe Сага атомарности оплаты «POS/СБП -> PG18 Леджер -> ККТ» (GAP-02)
CREATE TABLE IF NOT EXISTS "payment_execution_sagas" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE SET NULL,
	"patient_id" uuid NOT NULL REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	"invoice_id" uuid REFERENCES "public"."patient_invoices"("id") ON DELETE SET NULL,
	"visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL,
	"client_mutation_id" text NOT NULL,
	"operation_kind" text NOT NULL DEFAULT 'sale',
	"payment_channel" text NOT NULL,
	"amount_kopecks" bigint NOT NULL,
	"state" text NOT NULL DEFAULT 'INITIATED',
	"provider_order_id" text,
	"qrc_id" text,
	"provider_trx_id" text,
	"rrn" text,
	"auth_code" text,
	"card_mask" text,
	"slip_text" text,
	"payment_id" uuid REFERENCES "public"."payments"("id") ON DELETE SET NULL,
	"fiscal_queue_id" uuid REFERENCES "public"."fiscal_receipt_queue"("id") ON DELETE SET NULL,
	"last_error" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_payment_sagas_org_mutation" UNIQUE ("organization_id", "client_mutation_id"),
	CONSTRAINT "chk_payment_sagas_op_kind" CHECK ("operation_kind" IN ('sale', 'refund', 'void')),
	CONSTRAINT "chk_payment_sagas_state" CHECK ("state" IN (
		'INITIATED', 'TERMINAL_PENDING', 'TERMINAL_APPROVED', 'TERMINAL_DECLINED',
		'RECONCILING_CRASH', 'NEEDS_MANUAL_RECONCILIATION',
		'LEDGER_COMMITTED', 'FISCAL_PRINTING', 'FISCAL_DEFERRED', 'COMPLETED'
	)),
	CONSTRAINT "chk_payment_sagas_amount_positive" CHECK ("amount_kopecks" > 0)
);
CREATE INDEX IF NOT EXISTS "idx_payment_sagas_org_state"
	ON "payment_execution_sagas" ("organization_id", "state", "updated_at");
ALTER TABLE "payment_execution_sagas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_execution_sagas" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON "payment_execution_sagas";
CREATE POLICY "tenant_isolation" ON "payment_execution_sagas"
	USING (current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid)
	WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid);
```

#### Часть 2 линейного слота `0329`: `apps/api/drizzle/0329_hardware_bridges_autoclave_and_self_healing.sql` (`H5 + H6`, объединённый DDL с частью 1 выше без коллизий со слотами `0320..0328`; добавить `GRANT SELECT, INSERT, UPDATE, DELETE ... TO dente_rls_tester` на все таблицы 0329!)

```sql
-- 1. Устойчивые USB-привязки для автоматического Self-Healing мигрировавших COM-портов (GAP-06)
CREATE TABLE IF NOT EXISTS "workstation_usb_bindings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"workstation_id" uuid NOT NULL REFERENCES "public"."workstation_profiles"("id") ON DELETE CASCADE,
	"hardware_device_id" uuid REFERENCES "public"."clinic_hardware_devices"("id") ON DELETE CASCADE,
	"device_role" text NOT NULL,
	"usb_vid" text NOT NULL,
	"usb_pid" text NOT NULL,
	"usb_serial_number" text NOT NULL DEFAULT '',
	"pnp_instance_prefix" text NOT NULL DEFAULT '',
	"last_com_port" text,
	"baud_rate" integer NOT NULL DEFAULT 115200,
	"rebind_count" integer NOT NULL DEFAULT 0,
	"last_rebound_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_ws_usb_binding" UNIQUE ("workstation_id", "usb_vid", "usb_pid", "usb_serial_number", "device_role")
);
ALTER TABLE "workstation_usb_bindings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "workstation_usb_bindings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON "workstation_usb_bindings";
CREATE POLICY "tenant_isolation" ON "workstation_usb_bindings"
	USING (current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid)
	WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid);

-- 2. Идемпотентный журнал пакетного импорта логов автоклавов Melag / W&H / Euronda (GAP-05)
CREATE TABLE IF NOT EXISTS "autoclave_import_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	"workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE SET NULL,
	"vendor" text NOT NULL,
	"autoclave_serial" text NOT NULL DEFAULT '',
	"source_file_name" text NOT NULL,
	"source_file_sha256" text NOT NULL,
	"imported_cycles_count" integer NOT NULL DEFAULT 0,
	"imported_tests_count" integer NOT NULL DEFAULT 0,
	"labels_printed_count" integer NOT NULL DEFAULT 0,
	"imported_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_autoclave_import_org_sha256" UNIQUE ("organization_id", "source_file_sha256"),
	CONSTRAINT "chk_autoclave_vendor" CHECK ("vendor" IN ('melag', 'wh_lisa', 'euronda', 'generic'))
);
ALTER TABLE "autoclave_import_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "autoclave_import_batches" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON "autoclave_import_batches";
CREATE POLICY "tenant_isolation" ON "autoclave_import_batches"
	USING (current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid)
	WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid);

-- 3. Сетевой LAN HTTPS / Firewall / AV / 2-й монитор / Self-Healing статус в существующем workstation_profiles (GAP-04/06)
ALTER TABLE "workstation_profiles"
	ADD COLUMN IF NOT EXISTS "lan_https_port" integer NOT NULL DEFAULT 4443,
	ADD COLUMN IF NOT EXISTS "local_agent_port" integer NOT NULL DEFAULT 4190,
	ADD COLUMN IF NOT EXISTS "ca_fingerprint_sha256" text,
	ADD COLUMN IF NOT EXISTS "second_monitor_display_id" text,
	ADD COLUMN IF NOT EXISTS "firewall_status_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	ADD COLUMN IF NOT EXISTS "last_self_heal_at" timestamp with time zone;
```

---

### 8.2. Сквозные контракты `packages/shared`, Electron IPC и Fastify `routeFactories`

Все контракты описываются Zod-схемами в `packages/shared/src/hardware/` и `packages/shared/src/fiscal/` (строго 0 `any`, 0 `!`, совместимость с `exactOptionalPropertyTypes: true`), а каждый Fastify-маршрут регистрируется строго через `defineTenantQuery` / `defineTenantMutation` / `defineStreamRoute` с обязательным UUIDv7 `Idempotency-Key` на мутациях:

- **Shared Типы (`packages/shared`):**
  - `FiscalTransportRouteDecision`: `{ mode: "local_workstation" | "lan_kkt" | "cloud_kkt"; provider: "atol_dto10" | "shtrikh_m" | "kkm_server" | "evotor" | "atol_online_v5" | "ofd_ferma" | "orange_data" | "cloud_kassir"; workstationId: string | null; externalRequestId: string }`
  - `PosTerminalCommand` / `PosTerminalResult`: `{ sagaId: string; operation: "sale" | "refund" | "void" | "settlement"; amountKopecks: number; rrn?: string | undefined; timeoutMs: number }` → `{ approved: boolean; rrn?: string | undefined; authCode?: string | undefined; cardMask?: string | undefined; slipText?: string | undefined; hostCode?: string | undefined; humanMessage: string }`
  - `SbpBankAdapter`: `{ createDynamicQr(req): Promise<SbpQrIssued>; pollStatus(req): Promise<SbpPaymentStatus>; createRefund(req): Promise<SbpRefundResult> }`
  - `SelfHealAction`: `"rebind_usb_com" | "restart_print_spooler" | "rotate_kkt_shift" | "repair_lan_firewall" | "restart_dicom_scp"`
- **Ключевые API-маршруты (все Off-TX для внешнего I/O):**
  - `GET/PUT /api/radiology/dicom/ae-routes` — CRUD маршрутов `dicom_ae_routes` с hot-reload SCP;
  - `POST /api/radiology/external-media/scan` & `POST /api/radiology/external-media/import` — безопасный авто-импорт чужих КТ-флешек/дисков (`DICOMDIR` + `DICM` magic, `0` запуска `.exe`);
  - `GET /api/photo-bridge/transport-info`, `POST /api/photo-bridge/session`, `POST /api/photo-bridge/presign-put` — Dual-Mode Photo & DataMatrix Bridge (`600ms` race-check `LAN HTTPS ↔ Cloud Relay DCR1 / Presigned S3` + `SHA-256` verify & delete);
  - `POST /api/payments/sagas/initiate`, `POST /api/payments/sagas/:id/confirm-terminal`, `POST /api/payments/sagas/:id/reconcile` — конечный автомат `payment_execution_sagas`;
  - `POST /api/fiscal/marking/validate` — проверка кода DataMatrix в CDN ЦРПТ / локальном модуле (`< 1500 мс`) с записью в `fiscal_marking_checks`;
  - `POST /api/sbp/qr/create`, `GET /api/sbp/qr/:id/status`, `POST /api/sbp/qr/:id/refund` — провайдерный СБП НСПК;
  - `POST /api/sterilization/autoclave-import` — идемпотентный импорт логов Melag/W&H/Euronda;
  - `POST /api/hardware/self-heal` + `POST /api/system/support-bundle` — самолечение и анонимизированный архив диагностики.

---

### 8.3. Пошаговая дорожная карта волн `H2-Delta → H3 → H4 → H5 → H6`

| Волна | Закрываемые пробелы | Точные границы владения (Disjoint File Scopes) | Стыки и зависимости | Критерии готовности (DoD) |
|---|---|---|---|---|
| **`H2-Delta` (`✅ DONE Backend/Electron`, `DDL 0329`)** *(Рентген, DICOM `<50 мс` и Безопасный Импорт КТ-флешек)* | **`GAP-03`** | `apps/api/drizzle/0329_*` (часть DICOM), `apps/api/src/services/dicom/cstoreScp/*`, `dicomAeRoutesService.ts`, `dicomPreviewCacheGenerator.ts`, `externalCtMediaService.ts`, `studyIngestCore.ts`, `dicomReceiverRoutes.ts`, `electron/src/imagingExchangeProtocols.cjs`, `electron/src/ctDownloadsScanner.cjs`, `twainWiaScannerBridge.cjs` | Независима от фискального контура; расширяет уже слитый `097177414e` | `✅ DONE (Backend/Electron)`: `dicom_ae_routes`, MWL `ISO_IR 192/144/translit`, off-TX WebP кэш, CP1251 `siomin/VDDS/FILEDATA/import.ini`, `linkage.xml` у `VTE2Loader32.exe`, `scanExternalCtMediaDirectory` (`0` `.exe`); остаётся 32-bit sidecar бинарник `dente-twain-helper.exe`. |
| **`H3` (`✅ DONE Backend/Electron`, `DDL 0329`)** *(Боевой контур ККТ + Облачные кассы + ЧЗ + 30-дн. Монитор ФН)* | **`GAP-01`** | `apps/api/drizzle/0329_*` (часть `fiscal_*`), `apps/api/src/services/kkt/{crptMarkingService,cloudFiscalProviders,fnOfdWatchdogService}.ts`, `services/hardware/kktModules/*`, `services/fiscalResilience/*`, `electron/src/kktHardwareDriver.cjs`, `kktProtocolFramingCjs.cjs` | Стык с `B3` (леджер/депозиты), `B5` (`OutboundCircuitBreaker`), `S4` (тестер ККТ) | `✅ DONE`: детерминированный `external_request_id` + `GET /api/v2/requests/{uuid}`, Штрих-М `FF4D/FF46/FF45` + `0x88`, облачные ККТ (ATOL Online v5/OFD.ru/OrangeData/CloudKassir/KkmServer/Evotor), ЧЗ `1260` + `vat22`/`vat122`, 30д монитор ФН `tag 1097/1098`. |
| **`H4` (`✅ DONE Backend/Electron`, `DDL 0329`)** *(POS-эквайринг, СБП НСПК и Сага Оплаты)* | **`GAP-02`** | `apps/api/drizzle/0329_*` (`payment_execution_sagas`), `apps/api/src/routes/{sbp,payments/paymentSagaRoutes}/*`, `services/{sbp/sbpBankAdapters,payments/paymentSagaEngine}.ts`, `electron/src/posTerminalBridge.cjs` (UI `apps/web/src/components/cashbox/*` отдельно) | Стык с `H3` (очередь чеков), `F6` (`TabletPatientHandoffOverlay` для показа QR), `CashShiftClosingModal` | `✅ DONE (Backend/Electron)`: `sb_pilot.exe` `CP866` + Inpas `DCService` XML + Т-Банк SmartPOS, СБП Т-Банк/Сбер/Точка + C2B возвраты, Crash-Safe `payment_execution_sagas`; остаётся UI кассовой сверки. |
| **`H5` (`✅ DONE Backend/Electron`, `DDL 0329`)** *(Периферия нового горизонта, 2-й Монитор и Единый Tray Agent)* | **`GAP-05`** | `apps/api/drizzle/0329_*` (`autoclave_import_batches`), `apps/api/src/services/sterilization/autoclaveLogParser.ts`, `packages/shared/src/hardware/labelPrinterGenerator.ts`, `electron/src/{barcodeSerialBridge,secondDisplayController,denteHwAgentServer}.cjs` | Стык с `sterilization_logs`, `intraoral_scan_sessions`, `lab_orders`, `F6` | `✅ DONE (Backend/Electron)`: TSPL/ZPL растровые бирки, 2D-сканер `GS 0x1D` + RU->EN recovery, пакетный импорт Melag/W&H/Euronda, `secondDisplayController`, `dente-hw-agent` `127.0.0.1:4190`. |
| **`H6` (`✅ DONE Backend/Electron/Relay`, `DDL 0329`)** *(LAN HTTPS, Dual-Mode Photo Bridge, Self-Healing, Support Bundle)* | **`GAP-04`**, **`GAP-06`** | `apps/api/drizzle/0329_*` (`workstation_usb_bindings` + `workstation_profiles`), `electron/src/{loopbackHttpServer,embeddedServerSupervisor,lanTlsAndDiscovery,selfHealingEngine,supportBundleBuilder}.cjs`, `apps/api/src/routes/{photoBridgeRoutes,hardware,systemRoutes/diagnosticsBundleRoutes}.ts`, `apps/cloud-relay/tests/cloudRelayStreamingAndAuth.test.ts` (`apps/web` Мастер/QR UI и Authenticode CI отдельно) | Финализирует `B6`, `S4`, `S5`, `S6`, `F6`, разблокирует `F5` голос на планшетах `F6` | `✅ DONE (Backend/Electron/Relay)`: `9/9` API HIL + `3/3` Electron HIL + `6/6` CloudRelay PASS, `0` drift (`280` табл.), `openapi = 0`; остаётся `apps/web` UI Мастера/`ChairsidePhotoQrBridgeModal` и сборка подписанного `.exe` CI. |

---

### 8.4. Матрица программных Hardware-in-the-Loop (HIL) Эмуляторов для 6Г-тестов в CI

В соответствии с Мандатом 8bq (запрет `source-grep` и фантомных моков) все аппаратные и фискальные протоколы доказываются в CI реальным обменом байтами/пакетами против локальных HIL-стендов (`127.0.0.1:0`, прогон `< 10 с`):

1. **HIL-1 (`VirtualAtolDto10Server`):** полноценный HTTP v2 сервер (`/api/v2/requests`), проверяющий детерминированный `uuid`, симулирующий разрыв TCP-соединения **после** фискализации чека и доказывающий, что повторный retry возвращает исходный ФД (`receiptCount === 1`, **0 дублей**), а также валидирующий `vat5`/`vat7`/`1260`/`advanceOffset`.
2. **HIL-2 (`VirtualShtrikhTcpServer`):** TCP-сервер с реальным `ENQ/NAK/ACK`, проверкой контрольной суммы `LRC`, декодированием `CP1251` и разбором TLV-кадров `FF4D/FF46/FF45` + recovery незакрытого чека `0x88`.
3. **HIL-3 (`VirtualCloudKktAndCrptServer`):** эмулятор АТОЛ Онлайн v5 / Ferma и CDN `codes/check` (разрешённый код → тег `1260`, заблокированный код → отказ позиции, таймаут `> 1.5 с` → переключение на локальный модуль).
4. **HIL-4 (`VirtualPosAndSagaCrashHarness`):** виртуальный `mock-sb-pilot` (генерирует реальные файлы `e` и `p` в `CP866` со слипом и RRN) + виртуальный `DCService` XML HTTP (`Op 1/2/3/53/59`) + **симулятор отключения питания** (жёсткое прерывание между каждым шагом `payment_execution_sagas` с проверкой чистого восстановления при рестарте).
5. **HIL-5 (`VirtualSbpBankServer`):** эмулятор Т-Банк EACQ / Сбер / Точка с проверкой SHA-256 подписи, переходом `PENDING → PAID` при поллинге и сквозным C2B-возвратом.
6. **HIL-6 (`VirtualDicomScuClient`):** реальный DICOM SCU, отправляющий RVG и 400-срезовую КЛКТ + фильтрованные MWL `C-FIND` под `ISO_IR 192`, `ISO_IR 144` и `latin_translit`, проверяющий маршрутизацию `dicom_ae_routes`, время генерации WebP-превью и 0 утечек файловых дескрипторов.
7. **HIL-7 (`AutoclaveAnd3dCorpus`):** фикстуры реальных (обезличенных) логов Melag/W&H/Euronda (проверка 0 дублей при повторном импорте) + тестовые `.stl` челюстей → `intraoral_scan_sessions` + проверка `PiiAndSecretSanitizer` на Support Bundle (контрольные ФИО/телефоны/ключи гарантированно `0` вхождений в итоговом `.zip`).
8. **HIL-8 (`ExternalCtFlashSecurityHarness`):** синтетическая «грязная» КТ-флешка с `RomexisViewer.exe`, `autorun.inf`, symlink-ловушкой, `DICOMDIR` и валидными `DICM`-срезами + `PixelSpacing` — доказывает `skippedExecutableFilesCount > 0`, `0` вызовов `spawn`/`execFile`, 100% импорт чистых серий и предупреждение при несовпадении ФИО пациента.
9. **HIL-9 (`DualModePhotoBridgeAndFnWatchdogHarness`):** (а) тест `600ms` race-check (LAN отвечает → прямой путь; LAN в таймауте → автоматический fallback на `DCR1` Relay / локальный S3-мок с проверкой `SHA-256` и немедленным `DELETE` объекта + проверка EXIF-strip и `0x1D GS` в DataMatrix); (б) эмулятор `ofdExchangeStatus` (`tag 1097 = 14`, `tag 1098 = now - 22d`) → доказывает срабатывание `critical_fn_lock_imminent` до субботней блокировки ФН при незаблокированной кассе (`8e`).

---

### 8.5. Матрица совместимости Windows (4 ГБ ОЗУ / 5400 RPM HDD) и Чеклист Анти-Ошибок для исполнителей

**Операционные лимиты целевого железа клиники (Мандат 8t / 8wx):**
- ОС: Windows 10 (21H2+) и Windows 11 (22H2–24H2) x64; ОЗУ `>= 4 ГБ` (на 4 ГБ активируется `.low-spec-mode`: без GPU-блюра, V8 heap `<= 1536 МБ` API / `<= 2048 МБ` CLI, PG18 `shared_buffers = 128MB`, `max_connections = 15` по `dente-hdd.conf`).
- Диск: 5400 RPM HDD — **все операции копирования КЛКТ, генерации превью, загрузки 3D-сканов и бэкапов идут со строгим `concurrency = 1`** и чанками по `4 МБ`, без `fs.readFileSync` больших файлов!

**10 абсолютных запретов (Anti-Trap Checklist для будущих субагентов-исполнителей):**
1. **Никогда не генерировать новый `randomUUID()` при ретрае ККТ** — `external_request_id` фиксируется в `fiscal_receipt_queue` ДО первого запроса, и повтор всегда начинается с проверки статуса существующего `uuid`.
2. **Никогда не писать `siomin.sdx`, `VDDSPAT.INI`, `FILEDATA.txt` и `import.ini` в UTF-8 без перекодировки** — ANSI-программы Windows читают их как **`CP1251`**; а `linkage.xml` обязан писаться в рабочую папку `VTE2Loader32.exe`, а не в `%TEMP%`.
3. **Никогда не тянуть C++ `node-gyp` и не загружать 32-bit DLL (TWAIN `.ds`, `pilot_nt.dll`) в 64-bit Electron** — только чистый Node.js протокол или подписанный out-of-process sidecar (`dente-twain-helper.exe`, `sb_pilot.exe`).
4. **Никогда не держать транзакцию PG18 во время сетевого/аппаратного I/O** (ККТ, POS, СБП, ЦРПТ CDN, копирование КЛКТ) — строго короткая микро-TX (`< 15 мс`) + `onTenantTxCommit` / фоновый воркер через `OutboundCircuitBreaker`.
5. **Никогда не биндить PostgreSQL 18 на `0.0.0.0` и не открывать порт `5432` в Windows Firewall** — LAN-доступ идёт исключительно к Fastify HTTPS (`:4443`) с аутентификацией; PG18 всегда строго `127.0.0.1:5432`.
6. **Никогда не открывать правила Windows Firewall для профиля `Public`** — только `Private`, с проверкой `Get-NetConnectionProfile`.
7. **Никогда не дублировать существующие таблицы БД** — опираться на `clinic_hardware_devices`, `workstation_profiles`, `fiscal_receipt_queue`, `sterilization_logs`, `autoclave_daily_tests`, `intraoral_scan_sessions`, `imaging_studies`, `mdlp_outbox`, и всегда включать `ENABLE + FORCE ROW LEVEL SECURITY`.
8. **Никогда не блокировать Primary CTA кассы или врача** из-за офлайн-ККТ, отсутствия POS-терминала, сбоя CDN ЧЗ или незаполненного ИНН физлица (Мандат 8e / 8n).
9. **Никогда не использовать `powershell -EncodedCommand` и неподписанные временные `.exe`** — прямой триггер карантина Kaspersky/Dr.Web/Defender.
10. **Никогда не показывать дев-жаргон в UI врача/администратора (Мандат 8zg) и не допускать PII/секреты в Support Bundle** — все технические коды строго в ИТ-панели `S6`, все отчёты строго через `PiiAndSecretSanitizer`.
