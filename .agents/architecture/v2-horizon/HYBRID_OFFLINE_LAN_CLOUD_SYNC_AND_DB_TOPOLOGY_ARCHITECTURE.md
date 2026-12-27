# 🌐 DENTE CRM — Единая Архитектура Гибридного Хранения, Офлайн/LAN/Cloud Синхронизации, Мастера Сети и Топологии/Веса БД PG18

> **Срез синхронизации `2026-12-27 (HEAD = 7357a2bceb)`:** вершина DDL выросла до **`0359 APPLIED`** (следующий свободный `0360`); `hash ratchet` закрыт **`9 → 2 → 0`** (`306a92a9b3` → `866ea8bee8`), `11 ssrfSafe*Fetch -> 1 SSOT` (`306a92a9b3`), `4` HTTP-семейства клонов `-552L` (`909972f5da`), `Guard-Hardener V18` (`7357a2bceb`). Закрытие `HYB-GAP-1..6` (`syncBidirectional`, `TempIdResolver`, `:4443`, `Warm LAN Standby` демоны) остаётся в очереди.
> **Статус:** `📐 MASTER ARCHITECTURE BLUEPRINT` | **Дата среза:** `2026-12-07` | **Базовая ветка:** `main`
> **Автор:** `Architect-HybridOfflineLanCloudAndDbSizing`
> **Связанные SSOT-чертежи (без коллизий по DDL `0315..0343`):**
> - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — диспетчер эшелонов и линейный реестр миграций;
> - [`FINANCE_FISCAL_HYBRID_SYNC_AND_UPGRADE_SAFETY_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FINANCE_FISCAL_HYBRID_SYNC_AND_UPGRADE_SAFETY_BLUEPRINT.md) (`0333..0334`: `Branch Offline Lease`, `PaymentFiscalSaga`, `Zero-Brick Fleet Upgrade`, `Memory Governor`);
> - [`PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md) (`P1–P5`, `dente_control_plane` + `0343`: Cell-Pod архитектура, `PgBouncer × FORCE RLS`, `Live Cell Migration < 30s`);
> - [`DENTAL_HARDWARE_IMAGING_BRIDGES_AND_ZERO_IT_DEPLOYMENT_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTAL_HARDWARE_IMAGING_BRIDGES_AND_ZERO_IT_DEPLOYMENT_BLUEPRINT.md) (`H1–H6`: `0329`, Zero-IT `.exe`, LAN HTTPS `Local Root CA` + Auto-SAN, Dual-Mode Photo Bridge, `dente-hw-agent`);
> - [`CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md) (`O6` / `0339`: протокол «Локальный Ковчег» и «Анти-Блокировка»).

---

## 0. Аудит живого кода (AS-IS vs Реальные пробелы на стыках `[ФАЙЛ:СТРОКА]`)

До проектирования проверена фактическая кодовая база (`apps/api`, `apps/web`, `apps/cloud-relay`, `electron`, `apps/api/drizzle/0000..0334`). В репозитории уже заложен сильный фундамент (`sync_change_log`, `sync_idempotency_records`, `sync_entity_vectors`, `sync_tombstones`, `DENTETB2`, `DENTEMV1`, `0334` эскроу-лизинги, `lanTlsAndDiscovery.cjs`), но **на стыках подсистем обнаружены 8 реальных архитектурных разрывов**, из-за которых система пока не работает как единый неубиваемый контур:

| # | Узел | Что уже есть в коде (`[ФАЙЛ:СТРОКА]`) | Доказанный пробел / мина на стыке |
|---|---|---|---|
| **G-01** | **Онбординг топологии сети vs Бизнес-визард** | [`ClinicLaunchWizard.tsx:97-687`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/settings-onboarding/onboarding/ClinicLaunchWizard.tsx#L97-L687) + [`ClinicLaunchWizardForkScreen.tsx:33-227`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/settings-onboarding/onboarding/ClinicLaunchWizardForkScreen.tsx#L33-L227) vs [`LanClientJoinWizard.tsx:13-97`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/network/lanQrModal/LanClientJoinWizard.tsx#L13-L97) | Мастер запуска настраивает только масштаб (`solo_doctor` / клиника) и прайс, **полностью игнорируя сетевую роль ПК** (`Только этот ПК` / `Главный ПК` / `Подключиться к клинике` / `Облако`). А мастер подключения кабинета `LanClientJoinWizard` спрятан внутри `LanQrConnectionModal` в [`WorkspaceTopBar.tsx:147`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/workspaceShellModules/WorkspaceTopBar.tsx#L147) — то есть **только ПОСЛЕ логина**, когда новый компьютер кабинета ещё не может даже достучаться до Главного ПК! |
| **G-02** | **LAN HTTPS `:4443` vs захардкоженный HTTP `:4100`** | [`lanTlsAndDiscovery.cjs:235-276`](file:///C:/Clinic_MVP/dental-crm/electron/src/lanTlsAndDiscovery.cjs#L235-L276) уже генерирует Local Root CA и Auto-SAN TLS-сертификат (`*.<clinicHex>.lan.dentecrm.ru`, `dente.local`, RFC1918 IP). | Клиентские хелперы [`lanConnectionHelpers.ts:57,81,98,122`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/network/lanQrModal/lanConnectionHelpers.ts#L57-L122), [`LanClientJoinWizard.tsx:19,71`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/network/lanQrModal/LanClientJoinWizard.tsx#L19-L71) и [`lanBeaconDesktopBridge.cjs:165`](file:///C:/Clinic_MVP/dental-crm/electron/src/lanBeaconDesktopBridge.cjs#L165) всё ещё формируют незашифрованный `http://<ip>:4100`. На планшетах/браузерах это блокирует микрофон `getUserMedia` (диктовка), PWA и разрушает `IndexedDB` при смене DHCP IP. |
| **G-03** | **Два нестыкованных потока LAN-спаривания** | [`lanPairingStoreAndRoutes.ts:225-241`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lanNetworkModules/lanPairingStoreAndRoutes.ts#L225-L241) (`/api/network/pair/*`) vs [`lanMeshDiscoveryAndAutoJoinRoutes.ts:27`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lanNetworkModules/lanMeshDiscoveryAndAutoJoinRoutes.ts#L27) (`/api/network/mesh/auto-join/*`) | `/pair/generate` выдаёт **4-значный** `pin` и URL `http://<ip>:<webPort>/?pair=...` (`BoundedTtlMap` в RAM, пропадает при рестарте сервера), а `/mesh/auto-join/verify` требует **6-значный** `pin`. Также оба роута и клиент (`LanClientJoinWizard.tsx`) не передают и не устанавливают Local Root CA автоматически. |
| **G-04** | **`0334` Гибридные лизинги без потребителей + дрейф имён колонок** | [`0334_v3_f2_hybrid_branch_leases_and_zero_brick_fleet.sql:1-231`](file:///C:/Clinic_MVP/dental-crm/apps/api/drizzle/0334_v3_f2_hybrid_branch_leases_and_zero_brick_fleet.sql#L1-L231), [`v3F1F2FiscalAndFleet.ts:255-405`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/v3F1F2FiscalAndFleet.ts#L255-L405), [`hybridBranchLeaseService.ts:111-160`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/fiscal/hybridBranchLeaseService.ts#L111-L160), [`v3F1F2FiscalAndFleetRoutes.ts:413-559`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/fiscal/v3F1F2FiscalAndFleetRoutes.ts#L413-L559) | Бэкенд-схема `0334` и эндпоинты `/api/sync/branch-lease/{active,refresh,settle,revoke}` уже реализованы на диске (с триггером `enforce_branch_deposit_escrow_invariant`), НО в `apps/web/src` и `electron/src` **0 потребителей** `branch-lease` (ни касса в офлайне, ни индикатор сети `NetworkStatusIndicator.tsx` о них не знают). Кроме того, имена колонок живой `0334` (`device_id`, `lease_epoch`, `wallet_source_type`, `spent_offline_kopecks`) разошлись с черновиком в `FINANCE_FISCAL...md:689-755`. |
| **G-05** | **Нет Warm LAN Standby при падении Главного ПК** | [`lanMeshSyncRoutes.ts:151-404`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lanNetworkModules/lanMeshSyncRoutes.ts#L151-L404) (`lan-mesh/mutations`, `sync/mesh/exchange`) + [`tenantSnapshotSerializer.ts:130-250`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/backup/tenantSnapshotSerializer.ts#L130-L250) | Текущий `lanMeshSyncRoutes` реализует только push мутаций с сателлитов в Главный ПК. Если на Главном ПК клиники в разгар дня сгорит SSD/блок питания — в локальной сети **нет тёплого резервного узла (`Warm LAN Standby`)** с локальной копией `DENTETB2` + `DENTEMV1` и кнопкой промоута за `< 90 сек`. |
| **G-06** | **Неограниченный рост `sync_change_log` и нет Cold Media Offload** | [`sync.ts:148-172`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/sync.ts#L148-L172), [`auditPartitionLifecycle.ts:33-176`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/daemons/auditPartitionLifecycle.ts#L33-L176), [`imaging.ts:59-250`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/imaging.ts#L59-L250) | `audit_events` и `clinical_audit_logs` уже переведены на квартальное партиционирование (`0000_canonical_baseline.sql:623,971`), но `sync_change_log` (`seq_id BIGSERIAL`) и `sync_idempotency_records` не имеют TTL/партиционирования. В `mediaVaultSync.ts` есть дедуплицированный бэкап, но нет автоматического выноса старых томов КЛКТ (`> 90–180 дн.`) с локального HDD на NAS/S3 с оставлением лёгкого скаут-превью (`<= 1 МБ`). |
| **G-07** | **Облако: `PgBouncer`, `Valkey` и `WFQ` ещё не включены в рантайме** | [`client.ts:79-109`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/client.ts#L79-L109), [`websocketBroker.ts:258-268`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/websocketBroker.ts#L258-L268), [`TaskQueueService.ts:316-327`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/tasks/TaskQueueService.ts#L316-L327) | `pg.Pool` безусловно передаёт `PG_POOL_SESSION_OPTIONS` (`-c statement_timeout=...`), что несовместимо с `PgBouncer` transaction mode; `wsBroker` опирается только на `PG LISTEN`; `TaskQueueService.dequeueNext` без `targetOrgId` сканирует все клиники через `forEachActiveOrganization` (`O(N)` пустых TX). |
| **G-08** | **Electron 4 ГБ RAM / HDD профили не докручены до `zeroBrickFleetGuard.cjs`** | [`pg18ProcessManager.cjs:180-199`](file:///C:/Clinic_MVP/dental-crm/electron/src/pg18ProcessManager.cjs#L180-L199), [`embeddedServerSupervisor.cjs:539`](file:///C:/Clinic_MVP/dental-crm/electron/src/embeddedServerSupervisor.cjs#L539), [`autoBackupVaultRunner.cjs:230,313`](file:///C:/Clinic_MVP/dental-crm/electron/src/autoBackupVaultRunner.cjs#L230-L313) vs [`zeroBrickFleetGuard.cjs:365-493`](file:///C:/Clinic_MVP/dental-crm/electron/src/zeroBrickFleetGuard.cjs#L365-L493) | Модуль защиты `zeroBrickFleetGuard.cjs` (`TokenBucketThrottleTransform <= 15 MB/s`, `ElectronResourceLeaseArbitrator`, `writeJsonDurableSync`, `runShadowPreMigrationDryRun`) уже написан, но `pg18ProcessManager` всё ещё зашит на `shared_buffers = 256MB, max_connections = 25`, `embeddedServerSupervisor` — на `--max-old-space-size=1536`, а `autoBackupVaultRunner` — на `gzip level 6` без троттлинга и арбитража RAM. |

---

## 1. Единая 4-режимная топология хранения и синхронизации

**Главный архитектурный принцип:** один и тот же бинарник (Electron + Fastify + Web/PWA/APK + `DENTETB2`/`DENTEMV1` + `sync_change_log`) покрывает **все 4 режима эксплуатации** — от одиночного врача в подвале без интернета до федеральной сети на 30 клиник — без переписывания прикладного кода и **без взрывного multi-master PG18 между ПК клиники**.

```mermaid
flowchart TB
    subgraph M1["Режим 1: Соло / Автономный ПК (1 кресло, WAN = 0% сутками)"]
        direction TB
        S_UI["Electron / Local Web\nIndexedDB Outbox v5"]
        S_API["Local Fastify (:4443 / 127.0.0.1)\nGigaAM / sherpa-onnx (~240 MB)"]
        S_PG["Local PG18 (127.0.0.1:5432)\ndente-hdd.conf (100-350 MB)"]
        S_MV["Local Media Vault (DENTEMV1)\n+ USB/S3 Backup при появлении сети"]
        S_UI --> S_API --> S_PG
        S_API --> S_MV
    end

    subgraph M2["Режим 2: Локальная клиника (2-15 ПК/планшетов в LAN/Wi-Fi, WAN = 0%)"]
        direction TB
        L_HOST["Главный ПК (server_host + DenteClinicServerSvc)\nPG18 (127.0.0.1:5432) + Fastify HTTPS (:4443)\nmDNS _dente._tcp + UDP :4101 + Local Root CA"]
        L_STBY["Тёплый LAN Standby (ПК-2)\nНет активного write-PG18!\nPull DENTETB2+MV1 каждые 15-30 мин"]
        L_CLI["Кабинеты и планшеты (iPad / APK / Win)\ndente-hw-agent (127.0.0.1:4190)\nIndexedDB Outbox v5 + Read Cache (<100ms LAN)"]
        L_CLI <-->|"LAN HTTPS/WSS :4443\ndente.local / *.lan.dentecrm.ru"| L_HOST
        L_HOST -.->|"Инкрем. DENTETB2 + DENTEMV1"| L_STBY
    end

    subgraph M3["Режим 3: Облачный SaaS / Сеть филиалов (0317 + 0334)"]
        direction TB
        C_POD["Cloud Cell-Pod (ДЦ РФ, 152-ФЗ УЗ-2)\nPatroni PG18 Primary + Standby + PgBouncer + Valkey"]
        C_BR1["Филиал 1: Branch Cache Node (.exe)\nRead-Through + Branch Offline Lease (0334)\nЭскроу депозитов + локальная ККТ"]
        C_BR2["Филиал 2: Branch Cache Node (.exe)\nRead-Through + Branch Offline Lease (0334)"]
        C_THIN["Тонкий браузер / Мобильное PWA"]
        C_BR1 <==>|"sync_change_log seq_id + Ed25519 Lease"| C_POD
        C_BR2 <==>|"sync_change_log seq_id + Ed25519 Lease"| C_POD
        C_THIN <--> C_POD
    end

    subgraph EDGE["Облачный периметр РФ (0 PHI at rest на релее)"]
        RELAY["cloud-relay (DCR1 64 KiB + Sealed AI Gateway)\nSelectel / Yandex S3 (DENTEMV1 + DENTETB2 + WAL-G)"]
    end

    M1 -.->|"При появлении интернета:\nбэкап, ModelManifestV2, ОФД, ЕГИСЗ, Портал"| RELAY
    L_HOST -.->|"WSS Outbound (CGNAT-safe)\nФотомост, Портал, СБП, ЕГИСЗ"| RELAY
    RELAY <--> C_POD
```

### 1.1. Режим 1: Соло / Автономный ПК (`solo_local`, 1 компьютер, без интернета сутками)

- **Что хранится локально на ПК:**
  1. **PostgreSQL 18 (`127.0.0.1:5432`)**: управляется [`pg18ProcessManager.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/pg18ProcessManager.cjs), хранит всю реляционную базу клиники (`~100–350 МБ` за 1–5 лет без снимков). При `<= 4 ГБ ОЗУ` запускается в профиле `Tier 0 Potato` (`shared_buffers = 128MB`, `max_connections = 15` — требует правки хардкода `256MB/25` на `pg18ProcessManager.cjs:187-188`).
  2. **Локальный Media Vault**: файлы `uploads/`, `dicom/`, `scans/` с дедупликацией `SHA-256` и шифрованием резервных копий `DENTEMV1` (`AES-256-GCM`) из [`mediaVaultSync.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/backup/mediaVaultSync.ts).
  3. **Локальные веса диктовки (`app_data/models/stt/`)**: On-Demand пакет (`GigaAM v3 INT8` / `sherpa-onnx`, `~240 МБ`) + закэшированный подписанный Ed25519 `ModelManifestV2` (`SeedManifestFallback` в бинарнике, вне слотов `slot_a`/`slot_b` по [`FINANCE_FISCAL...md:462`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FINANCE_FISCAL_HYBRID_SYNC_AND_UPGRADE_SAFETY_BLUEPRINT.md#L462)).
  4. **Клиентский буфер (`dente_clinic_outbox_v1` v5)**: локальный кэш прайса, МКБ-10, одонтограмм и очередь неподтверждённых правок ([`constants.ts:24-45`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/offline/storage/constants.ts#L24-L45)).
- **Работа при `WAN = 0%` (отсутствие интернета сутками):**
  - Вся клиническая рутина (расписание, ЭМК, Wheeler 2.5D, планы лечения, авто-списание расходников по техкарте, печать договоров/ИДС A4, 0-ML Автодуга КЛКТ и `4–6` ОПТГ, голосовая диктовка `GigaAM`) работает со скоростью локального SSD/HDD.
  - Касса (АТОЛ / Штрих-М) бьёт чеки в локальный ФН (по 54-ФЗ фискальный накопитель автономно хранит чеки **до 30 дней** до передачи в ОФД, с проактивным мониторингом `tag 1097/1098`).
  - Внешние задачи (`communication_outbox`, `egisz_outbox`, `mdlp_outbox`) аккуратно копятся в `system_background_jobs` PG18 со строгим `delivery_ttl`: просроченные SMS-OTP (`> 5 мин`) и напоминания о уже прошедшем приёме сгорают по TTL при возврате сети, чтобы не слать пациенту вчерашние коды (`O6` Локальный Ковчег).
- **Поведение при появлении интернета:**
  1. Фоновый `P2` воркер (с троттлингом `<= 15 MB/s` и паузой `< 200 мс` при открытии КЛКТ/кассы) заливает шифрованный инкрементальный снимок `DENTETB2` + `DENTEMV1` в Selectel/YC Object Storage РФ.
  2. Поднимается исходящий WSS-туннель на `cloud-relay` (`DCR1` `64 KiB`) → оживают портал пациента, WebPush, вебхуки СБП/агрегаторов, ЕГИСЗ/МДЛП, `GET /api/ai/model-manifest` (`ModelManifestV2`) и `dr_restore_drill_runs`.

---

### 1.2. Режим 2: Локальная клиника (`2–15` ПК/планшетов в LAN/Wi-Fi, даже при полном падении интернета)

#### Жёсткий инженерный запрет: почему остальные ПК в клинике НЕ имеют локального write-PG18 (Multi-Master = Катастрофа)
Установка независимых write-инстансов PG18 на каждом компьютере в одной клинике с последующей «склейкой» гарантированно ломает:
1. **Фискальную последовательность 54-ФЗ и двойные списания:** два кабинета одновременно принимают аванс / списывают семейный депозит / пробивают счёт → расходятся сальдо кассы и `advance_deposit_taggings`.
2. **Сетку расписания и ресурсы:** 4D-пересечения кресел (GIST-индекс) и серийные номера лотов склада (FEFO) невозможно честно сериализовать между 5 локальными БД при мигающем Wi-Fi.
3. **Оборудование 4 ГБ ОЗУ (`8t`):** каждый лишний PG18 сжирает `256–512 МБ` RAM и `IOPS` диска 5400 RPM в кабинете врача, где память нужна под браузер и КЛКТ-просмотрщик.

#### Каноническая топология Режима 2 (`Single Clinic Master + Thin LAN Clients + Local Hardware Agent + Warm Standby`)
- **Главный ПК-сервер клиники (`nodeRole = "server_host"`):**
  - Запускается как системная служба **`DenteClinicServerSvc`** (автостарт PG18 + Fastify до логина пользователя в Windows после ночных перезагрузок).
  - **PG18 слушает СТРОГО `127.0.0.1:5432`** (порт `5432` закрыт в Windows Firewall!).
  - **Fastify API + Web слушает `0.0.0.0:4443` (HTTPS/WSS)** с сертификатом, подписанным **Local Clinic Root CA** (`electron/src/lanTlsAndDiscovery.cjs:213-276`), в SAN которого включены `*.<clinicHex>.lan.dentecrm.ru`, `server.<clinicHex>.lan.dentecrm.ru`, `dente.local` и все текущие RFC1918 IPv4. При смене DHCP IP роутером лист-сертификат переподписывается за `< 50 мс`.
  - **LAN Discovery (`lanDiscoveryService.ts`):** анонсирует `_dente._tcp.local` (mDNS) + отвечает на `UDP :4101` (только внутри подсети, приватный профиль Windows Firewall).
- **Рабочие места в кабинетах, второй ресепшен и планшеты (`client_workstation` / iPad / Android APK):**
  - **Не запускают PG18.** Открывают UI по стабильному Origin **`https://server.<clinicHex>.lan.dentecrm.ru:4443`** (при наличии DNS/интернета) или **`https://dente.local:4443`** (локальный mDNS-резолвер без смены Origin при смене IP!).
  - На каждом Windows-ПК кабинета работает только лёгкий **`dente-hw-agent` (`127.0.0.1:4190`, `~25 МБ RAM`)** из [`denteHwAgentServer.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/denteHwAgentServer.cjs) — чтобы браузерная вкладка кабинета напрямую управляла локальным USB-визиографом/TWAIN, принтером, 2D-сканером и 2-м монитором пациента, даже если ККТ физически подключена на ресепшене!
  - **Синхронизация `< 100 мс` внутри клиники:** мутация с рабочего места уходит по LAN HTTPS (`5–15 мс` в проводной сети, `15–40 мс` по Wi-Fi) прямо в PG18 Главного ПК; `onTenantTxCommit` публикует событие через `wsBroker` (`PG LISTEN/NOTIFY`) и `SyncStreamTransport.broadcastToOrganization` → все открытые экраны (расписание ресепшена, статус кресла `O1`, оплата, фотомост `H6`) обновляются за `< 50–100 мс`. При временном обрыве Wi-Fi в дальнем кабинете клиент пишет в `dente_clinic_outbox_v1` (IndexedDB v5) и при возврате сигнала досылает пачку через `POST /api/sync/gateway` с `UUIDv7 Idempotency-Key` и получает дельту `GET /api/sync/pull?sinceSeq=...`.

#### Протокол отказа Главного ПК (`Warm LAN Standby` — защита от смерти диска/БП)
Чтобы падение самого Главного ПК не останавливало клинику на полдня ожидания ИТ-мастера:
1. **Выделенный `Warm LAN Standby` (опция в Мастере для 2+ ПК, обычно второй компьютер ресепшена или ПК главврача):**
   - В штатном режиме работает как обычный `client_workstation` (без работающего write-PG18).
   - Раз в `15–30 минут` (на `P2`-квоте `<= 15 MB/s`, строго без блокировки активного приёма) или сразу при закрытии каждого крупного блока (счёт/КЛКТ) Standby-узел по внутреннему защищённому эндпоинту вытягивает:
     * свежий шифрованный **`DENTETB2`** снимок (или инкрементальную дельту `sync_change_log` поверх базового `DENTETB2` для клиник `> 300 МБ`);
     * инкрементальный кэш ключей (зашифрованный `org-dek-v1` + копия `DENTEMV1` снимков за последние `30–90` дней).
2. **Аварийное переключение (`Promote Standby to Main PC` за `< 90 сек`):**
   - Если Главный ПК не отвечает `> 30 сек`, на Standby-узле открывается кнопка **«Главный компьютер недоступен — перевести работу на этот ПК»**.
   - Шаги промоута: (а) инициализируется/поднимается локальный PG18 (`pg18ProcessManager.cjs`) с потоковым развёртыванием последнего `DENTETB2` (`AuthTag` + `FK-DAG` проверка); (б) инкрементируется `fencing_epoch += 1` (чтобы старый ПК при внезапном оживлении не принял старые записи и не породил split-brain — при конфликте эпох старый узел автоматически уходит в `standby_reconcile`); (в) Standby поднимает `server_host` на `:4443`, перехватывает mDNS `dente.local` и UDP `:4101`, перепривязывает `cloud-relay` WSS-туннель с новым `nodeFingerprint`.
   - Потери данных при самом худшем физическом пожаре SSD Главного ПК: **максимум последние 0–15 минут** (при включённом `sync_change_log` дотягивании в фоне — **RPO < 30 сек**!).

---

### 1.3. Режим 3: Облачный SaaS / Мультифилиальная сеть (`0317`, `Cloud Master PG18` + `Branch Cache Nodes` с `0334`)

Когда у клиники `2–30` филиалов (`0317`), общий колл-центр (`network_callcenter`), общие пациенты, перекрестные сертификаты/авансы/бонусы (`family_groups`, `advance_deposit_taggings`, `patient_abonements`) и межфилиальный клиринг (`inter_branch_clearing_entries`):
- **Cloud Master PG18 (в Cell-Pod ДЦ РФ)** — единственный глобальный источник истины для сети.
- **Тонкие клиенты (браузер/PWA/APK)** работают напрямую с Cloud Cell-Pod через Edge Router.
- **Филиалы с нестабильным интернетом подключают `Local Branch Cache Node` (`.exe` в филиале `k`):**
  - В норме работает как read-through кэш своего филиала (`clinic_id = k`), подтягивая `sync_change_log.seq_id` каждые `5–15 сек`, и локальный шлюз для ККТ/POS/DICOM/GigaAM.
  - Каждые `5 минут` (и при открытии кассовой смены) узел обновляет криптографически подписанный **`Branch Offline Lease`** через `POST /api/sync/branch-lease/refresh` ([`v3F1F2FiscalAndFleetRoutes.ts:446-466`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/fiscal/v3F1F2FiscalAndFleetRoutes.ts#L446-L466), таблица `branch_offline_leases` и `branch_deposit_escrow_reserves` в [`0334`](file:///C:/Clinic_MVP/dental-crm/apps/api/drizzle/0334_v3_f2_hybrid_branch_leases_and_zero_brick_fleet.sql)).
- **Защита от двойного списания общих депозитов при обрыве интернета (Эскроу-разбиение `0334`):**
  - На уровне PostgreSQL 18 триггер `enforce_branch_deposit_escrow_invariant` (`0334:91-182`) захватывает `pg_advisory_xact_lock` по `(wallet_source_type, wallet_id)` + `SELECT ... FOR UPDATE` на `family_groups` / `advance_deposit_taggings` и проверяет **два жёстких закона**:
    1. **Cross-INN 54-ФЗ Shield (`0317`):** `source_legal_inn === lease.legal_inn` (запрещено резервировать и списывать в офлайне аванс, внесённый на другое юрлицо/ИНН сети!).
    2. **Непересекаемость квот:** для каждого кошелька $W$ сумма неиспользованных резервов всех активных филиалов строго ограничена балансом:
       $$\sum_{k \in \text{active}} \big(R_k(W) - \text{spent\_offline\_kopecks}_k(W)\big) \le W.\text{balance\_kopecks}$$
  - При падении WAN филиал `k` списывает с сетевого депозита строго в пределах `R_k(W)` (подпись Ed25519 + `expires_at > now`, max `24ч`), а всё сверх квоты без блокировки кнопки «Оплатить» (`8e`) честно предлагает принять наличными/картой/СБП на локальную ККТ или оформить отсрочкой.
  - При возврате сети вызывается `POST /api/sync/branch-lease/settle` (`settled_mutation_ids` гарантирует идемпотентность при ретраях) → неиспользованный резерв возвращается в общий пул сети. При «зависании» филиала `> 24ч` HQ отзывает лизинг (`POST /api/sync/branch-lease/revoke`) с инкрементом `lease_epoch` (`overdraft_reconciliation` при позднем выходе старого узла).
- **Бесшовный перенос «Local `.exe` ⇄ Cloud Ковчег» (`< 30 сек` read-only окно):**
  1. **Warm Media Pre-Sync (`0` простоя):** фоновая прокачка `DENTEMV1` (`SHA-256` дедупликация, `64 KiB` чанки, `concurrency=1` на HDD) переносит `95–99%` тяжёлых фото/КЛКТ заранее.
  2. **Pre-Flight Gate:** проверка равенства `_dente_migrations` head, свободного места `>= 3×`, `reconcileOrganizationLedgerIntegrity === true`, `0` активных `fiscal_saga_attempts` в `sent_to_kkt_pending`/`fn_probe_required`.
  3. **Freeze Window (`< 30 сек`):** источник переводится в `migration_read_only_freeze` (мутации возвращают `503 MigrationCutoverInProgress` + `Retry-After: 15`, чтение и клиентский Outbox продолжают копить очереди локально).
  4. **Atomic `DENTETB2` + Delta Media:** keyset-экспорт `REPEATABLE READ READ ONLY` (с сохранением `password_hash`, `pin_code_hash`, `staff_sessions`, батчи `<= 250` строк `< 65 535` bind params, 2-проходная вставка без `session_replication_role = 'replica'`, проверка GCM `AuthTag` **до `COMMIT`**).
  5. **Parity Gate:** сверка `COUNT(*)` по всем таблицам, `SUM(amount_kopecks)` по `payments`/`cash_operations`/`patient_invoices`, `audit_events` hash-chain, выборка `SHA-256` 10 файлов `Media Vault`. При любой ошибке — `ROLLBACK` приёмника, источник мгновенно снимает freeze.
  6. **Pointer Flip & Fencing (`fencing_epoch += 1`):** обновление `tenant_cell_directory` / `runtime.json` / `cloud-relay`; старый узел переходит в read-only архив «Ковчег» и отвергает запоздалые записи от старых клиентов кодом `409 NodeFencedMovedToCloud/Local`.

---

### 1.4. Режим 4: Двусторонняя синхронизация «Локально ⇄ Облако» (Детерминированные правила без потерь)

| Инженерный узел / Домен | Каноническое правило синхронизации | Защита от потери и дублей (`[ФАЙЛ:СТРОКА]`) |
|---|---|---|
| **Идентификаторы и время** | Все новые записи, создаваемые офлайн (пациент, визит, платёж, дневник), получают **RFC 9562 `UUIDv7`** на клиенте (`generateUuidV7` в [`constants.ts:3`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/offline/storage/constants.ts#L3)) и монотонный **Hybrid Logical Clock (`HLC`)** с ограничением сдвига часов `HLC_MAX_DRIFT_MS` ([`syncConflictResolver.ts:3-7`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/sync/syncGateway/syncConflictResolver.ts#L3-L7)). | Исключает коллизии PK при одновременном создании записей в разных кабинетах и защищает LWW от сбитой батарейки CMOS на ПК врача (`MINE-24`). |
| **Идемпотентность мутаций** | Каждая мутация несёт `idempotencyKey` (UUIDv7) + `payloadHash`. Проверка и запись `sync_idempotency_records` выполняются строго **внутри той же PG18-транзакции**, что и бизнес-запись ([`syncQueueManager.ts:31-141`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/sync/syncGateway/syncQueueManager.ts#L31-L141)), с `ON CONFLICT DO NOTHING` (`25P02`-safe). | Повторный ретрай с тем же ключом и хэшем возвращает кэшированный результат (`status: "duplicate"`); попытка подсунуть другой payload с тем же ключом жёстко отвергается (`rejected`). |
| **Текстовый дневник (`visit_diaries`)** | Поколоночный вектор часов `sync_entity_vectors.vector_json` (`mergeFieldLevelCrdt` в [`syncClinicalHandlers.ts:68-159`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/sync/syncGateway/syncClinicalHandlers.ts#L68-L159)): поля `anamnesis`, `statusLocalis`, `diagnosisIcd10`, `treatmentDescription` сливаются **независимо**, а при правке одного поля двумя врачами обе версии сохраняются неразрушающе в `visit_diary_revisions` (`0330`). | `0` затёртых жалоб или статуса врача при параллельном заполнении с ассистентом. |
| **Одонтограмма (`tooth_states`)** | `resolveOdontogramToothConflict`: необратимый клинический статус (`extracted`, `implant`, `missing`) доминирует; совместимые поверхности пломб/кариеса объединяются через **Surface Union Merge** (`M + O → MO`). | `0` пропавших пломб и клинических находок на зубе. |
| **Расписание (`appointments`)** | При конкурентной записи двух пациентов на 1 слот (Cloud колл-центр + офлайн-филиал) **обе записи сохраняются** с общим `conflict_group_id` и `has_schedule_conflict = true` (`0312`); статус одного визита разрешается по клиническому рангу `resolveAppointmentStatusConflict` ([`syncConflictResolver.ts:25-106`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/sync/syncGateway/syncConflictResolver.ts#L25-L106)). | Ни один живой пациент не исчезает молча из расписания; регистратор видит красный бейдж в `ConflictResolutionSheet`. |
| **Финансы и чеки (`payments`, `cash_operations`, `fiscal_saga_attempts`)** | **ЗАПРЕТ LWW И ПЕРЕЗАПИСИ (Append-Only Ledger Law):** пробитый чек и принятые деньги не удаляются и не перезаписываются. Двойная оплата одного счёта зачисляется в `payments` по уникальному `clientMutationId`, а превышение `Σ paid > invoice.total` автоматически падает на аванс (`overpayment_kopecks`) + алерт `OVERPAYMENT_OFFLINE_DUPLICATE` (`0323`). Офлайн-возвраты переводятся в безопасный статус `"planned"` + задача `cashbox_offline_review` ([`syncAdministrativeHandlers.ts:254-319`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/sync/syncGateway/syncAdministrativeHandlers.ts#L254-L319)). | `0` расхождений с ФН/ОФД и `0` копеек дрейфа в кассе. |
| **Дубликаты пациентов** | Автосклейка новых офлайн-пациентов допустима **только** при полном совпадении тройки `(phone + lastName + birthDate)`. При совпадении только телефона (мать и ребёнок, муж и жена на 1 номере!) запись уходит в карантин **`patient_duplicate_merge_queues`**. | Исключает смертельную врачебную ошибку склейки чужих медкарт и аллергий на одном семейном телефоне. |
| **Удаления и зависшие мутации** | Удаления фиксируются в `sync_tombstones` (`findActiveTombstone`, [`syncQueueManager.ts:235-261`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/sync/syncGateway/syncQueueManager.ts#L235-L261)) — воскрешение удалённой карточки с офлайн-планшета блокируется (`tombstone_conflict`). Зависшие фоновые пакеты через 5 ретраев падают в DLQ (`/api/sync/admin/dlq` + `replay` + `recover-stale`). | `0` зомби-пациентов и `0` бесконечных retry-штормов на слабой сети. |
| **Защита `IndexedDB` от потери Origin** | Клиенты подключаются к стабильному домену (`https://server.<clinicHex>.lan.dentecrm.ru:4443` или `https://dente.local:4443`), а не к меняющемуся IP `192.168.1.50`. Плюс при закрытии вкладки с непустой очередью срабатывает `beforeunload`-страховка ([`NetworkStatusIndicator.tsx:51-62`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sync/NetworkStatusIndicator.tsx#L51-L62)), а при каждом успешном входе черновики дублируются в локальный файл Electron `userData` при работе из `.exe`. | Смена IP-адреса роутером или перезагрузка окна никогда не обнуляет накопленные за смену черновики и outbox. |

---

## 2. Идеальный Мастер-Визард (Zero-IT Настройка Сети и Режима Клиники за 60 секунд)

### 2.1. Почему текущий UX настройки разорван
1. [`ClinicLaunchWizard.tsx:97-687`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/settings-onboarding/onboarding/ClinicLaunchWizard.tsx#L97-L687) запускается уже внутри залогиненного приложения и спрашивает масштаб клиники, но **не определяет роль данного компьютера** (`solo_local` vs `server_host` vs `client_workstation` vs `cloud`).
2. Логика выбора `nodeRole` размазана по JSON-конфигу [`workstationIdentityBridge.cjs:161-164`](file:///C:/Clinic_MVP/dental-crm/electron/src/workstationIdentityBridge.cjs#L161-L164) (где по умолчанию стоит `"client_workstation"`!) и скрытой кнопке в шапке [`WorkspaceTopBar.tsx:147`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/workspaceShellModules/WorkspaceTopBar.tsx#L147), вызывающей [`LanQrConnectionModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/network/LanQrConnectionModal.tsx).
3. Клиентский [`LanClientJoinWizard.tsx:19,71`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/network/lanQrModal/LanClientJoinWizard.tsx#L19-L71) и [`lanConnectionHelpers.ts:57,81,98`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/network/lanQrModal/lanConnectionHelpers.ts#L57-L98) ищут `http://<ip>:4100`, а не `https://dente.local:4443` / `*.lan.dentecrm.ru:4443`, игнорируют 4-vs-6-значный PIN рассинхрон (G-03) и до сих пор используют сырые `<button>`/`<input>`.

### 2.2. Целевой сценарий Единого Мастера (`Pre-Login Topology Step 0` + `ClinicLaunchWizard`)

```mermaid
flowchart TD
    BOOT["Первый запуск DENTE.exe / Первая настройка"] --> STEP0["Шаг 0: Где и как работает этот компьютер? (4 понятные карточки)"]

    STEP0 -->|"1. Только на этом ПК\n(1 врач, можно без интернета)"| SOLO["solo_local\nСтарт PG18 (127.0.0.1)\nАвто-настройка за 10 сек -> Шаг 1 Бизнес"]
    STEP0 -->|"2. Главный ПК клиники\n(для нескольких кабинетов)"| HOST["server_host\nСтарт PG18 + DenteClinicServerSvc\nFirewall Private (:4443, :4101) + Defender\nLocal Root CA -> Показ 6-зн. PIN + QR -> Шаг 1 Бизнес"]
    STEP0 -->|"3. Подключить кабинет / планшет\nк главному ПК клиники"| JOIN["client_workstation\nPG18 НЕ запускается (0 МБ лишней RAM!)\nmDNS/UDP :4101 поиск Главного ПК\nВвод 6-зн. PIN / QR -> Импорт Local Root CA -> Вход"]
    STEP0 -->|"4. Подключиться к облаку\nклиники / сети филиалов"| CLOUD["cloud_saas / branch_cache\nЛогин в Облако РФ (app.dentecrm.ru)\nОпция: локальный кеш филиала (0334)"]

    SOLO --> BIZ["Шаг 1-3 ClinicLaunchWizard\nИНН / Прайс / Кресла / Куда сохранять копии (Облако + Флешка/NAS)"]
    HOST --> BIZ
```

#### Точный UX-поток без боли и без дев-жаргона (`8zg`):
1. **Шаг 0 (до входа в клинику при чистом `workstation.json` без `clinicServerUrl` и локальной БД):**
   - Экран с **4 крупными карточками** (спокойный человеческий язык, 0 упоминаний `PostgreSQL`, `mDNS`, `CA`, `SSL`, `4443`, `UUID`):
     1. **«Только на этом компьютере»** — *Для одного врача или кабинета. Работает полностью автономно, даже без интернета.*
     2. **«Главный компьютер клиники»** — *Для клиники на 2–15 кабинетов. Этот ПК хранит базу, к нему подключаются врачи и планшеты по Wi-Fi.*
     3. **«Подключить этот компьютер к клинике»** — *Для кабинета врача или второго ресепшена. Найдёт главный компьютер в сети и подключится по 6-значному коду.*
     4. **«Подключиться к облаку клиники»** — *Работа через защищённый сервер DENTE в России или подключение филиала сети.*
2. **Автопоиск, 6-значный PIN/QR и бесшовное доверие сертификату (при выборе №2 и №3):**
   - Единый 6-значный PIN + компактный QR на всех маршрутах (устраняем конфликт 4-зн. `/pair/generate` и 6-зн. `/mesh/auto-join` в `lanPairingStoreAndRoutes.ts:226`!).
   - На Главном ПК (№2) фоново за 2 секунды: (а) проверяется `NetworkCategory` Windows (если `Public`, показывается кнопка «Сделать сеть клиники доверенной» → переводит в `Private` и открывает только `TCP 4443`, `UDP 4101`, `TCP 11112`, строго оставляя `5432` закрытым); (б) применяются исключения Windows Defender на `pgdata`/`pacs`/`backups` (или памятка для Kaspersky/Dr.Web); (в) регистрируется `DenteClinicServerSvc`.
   - На клиентском ПК (№3): автообнаружение находит Главный ПК по `mDNS _dente._tcp` / `UDP :4101` → `/24` HTTPS-пробе (`https://server.<clinicHex>.lan.dentecrm.ru:4443` / `https://dente.local:4443`). После ввода 6-значного PIN сервер отдаёт `clinicToken`, подпись `caCertPem` и `caFingerprintSha256`; клиент в Windows автоматически доверяет Root CA в `Cert:\LocalMachine\Root` (или для iPad открывается QR с `.mobileconfig`), после чего **ни браузер, ни микрофон диктовки никогда не показывают «красный экран»**!
3. **Настройка резервного копирования прямо в финале Мастера (`Шаг 3`):**
   - Понятный выбор без лишних кликов (всё уже включено по умолчанию в фоне):
     - **В защищённое облако РФ** *(при наличии интернета — автоматически по ночам)*;
     - **На второй диск / флешку / сетевую папку клиники (NAS)** *(выбор папки, куда дополнительно льётся шифрованный `DENTETB2`)*;
     - **Сделать один из компьютеров резервным в локальной сети (`Warm Standby`)** *(если в клинике >= 2 ПК — страховка на случай поломки Главного ПК)*.
4. **Живой виджет статуса связи в шапке (`NetworkStatusIndicator` v2):**
   - Заменяет текущую разрозненную индикацию на 1 спокойную кликабельную капсулу (0 дев-жаргона `8zg`):
     - `В сети клиники · 8 мс` (Режим 2 LAN);
     - `Облако · синхр. 2 с назад` (Режим 1/3 онлайн);
     - `Автономный режим · в очереди: N` *(при клике — сколько локальных правок ждут отправки и, для филиала `0334`, остаток лимита депозитов без связи)*.
5. **Смена роли компьютера без переустановки `.exe`:**
   - В разделе *Настройки → Сеть и резервные копии* доступны 3 безопасных перехода через единый контроллер без потери данных:
     - *Соло ПК → Главный ПК клиники*: переключает `nodeRole = "server_host"`, открывает `:4443` + Firewall `Private`, генерирует PIN/QR для новых кабинетов (`0` перезаливки БД!).
     - *Главный ПК → Облако (и обратно в «Локальный Ковчег»)*: запускает 6-фазный протокол `DENTETB2` + `DENTEMV1` (< 30 сек переключения, `fencing_epoch += 1`).
     - *Клиентский ПК → Главный ПК (Аварийный промоут Standby)*: поднимает локальный PG18 из последнего `DENTETB2` за `< 90 сек`.

---

---

## 3. Точный расчёт веса БД PostgreSQL 18 и 4-тирная стратегия разделения данных (`Storage Tiering`)

### 3.1. Инженерная модель расчёта (БЕЗ фото и КТ vs С НИМИ)

На диске в репозитории (`apps/api/drizzle/0000..0334`) на `2026-12-07` зафиксировано **`355` таблиц (`CREATE TABLE`)**: `262` в [`0000_canonical_baseline.sql`](file:///C:/Clinic_MVP/dental-crm/apps/api/drizzle/0000_canonical_baseline.sql) + `93` в инкрементальных миграциях `0315..0334` (с учётом плановых волн `0335..0343` — около `390+` таблиц в тенантной медБД).

#### Базовая формула физического размера таблицы PG18 на диске:
$$\text{TableDiskBytes} = N_{\text{rows}} \times \big(\underbrace{24\text{ Б}}_{\text{HeapTupleHeader}} + \text{NullBitmap} + \text{PayloadBytes} + \text{ToastLZ4}\big) \times \big(1 + K_{\text{index}}\big) \times \big(1 + B_{\text{mvcc}}\big)$$

Где:
- `24 Б` — заголовок кортежа PG18 + `4 Б` line pointer + выравнивание до 8 байт (`~28–32 Б` на строку до данных);
- $K_{\text{index}} \in [0.85,\; 1.35]$ — суммарный вес B-tree, `pg_trgm` GIN (на `patients.full_name/phone`), `GIST` (`appointments` для защиты от наложения времени кресла) и частичных индексов;
- $B_{\text{mvcc}} \approx 0.25$ — установившийся рабочий bloat (`fillfactor` + мёртвые кортежи между циклами `autovacuum`);
- **Стартовый «скелет» пустой БД** (системные каталоги `pg_catalog`, `355+` пустых таблиц/индексов + глобальные каталоги `clinical_teeth_catalog`, `tooth_defects_catalog`, `mkb_categories`, `outpatient_templates`): **`~45–55 МБ`**.

#### Построчная оценка веса ключевых доменов (`1` строка с индексами и `25%` bloat):

| Группа таблиц PG18 | Ср. размер кортежа (Heap + TOAST LZ4) | Индексный множитель $K_{\text{index}}$ | Вес 1 000 строк на диске (с индексами и bloat) |
|---|---:|---:|---:|
| **`patients` + `patient_*` (паспорт, аллергии, согласия)** | `~480 Б` | `1.35×` (`pg_trgm` GIN + телефоны/ФИО) | **`~1.41 МБ`** |
| **`appointments` (сетка записи, каналы, конфликты)** | `~320 Б` | `1.20×` (`GIST` + `org/clinic/start_at`) | **`~0.88 МБ`** |
| **`visits` + `visit_diaries` + `visit_diary_revisions`** | `~1 450 Б` (длинный текст дневника в `LZ4` TOAST) | `0.75×` | **`~3.17 МБ`** |
| **`tooth_states` + `tooth_state_history` (Wheeler 2.5D)** | `~190 Б` | `0.95×` | **`~0.46 МБ`** |
| **`treatment_plans` + `treatment_plan_items` + `treatment_items`** | `~260 Б` | `0.90×` | **`~0.62 МБ`** |
| **`patient_invoices` + `invoice_items` + `payments` + `payment_fiscal_line_allocations` + `fiscal_receipt_queue` + `cash_operations`** | `~380 Б` (строка фискально-финансового узла + JSON тегов) | `1.10×` | **`~1.00 МБ`** |
| **`inventory_transactions` + `stock_batches` (BOM-списания)** | `~220 Б` | `0.95×` | **`~0.54 МБ`** |
| **`lab_orders` + `communication_outbox` + `messages` + `call_ai_analyses`** | `~420 Б` | `0.90×` | **`~1.00 МБ`** |
| **`imaging_studies` + `imaging_instances` + `attachments` (ТОЛЬКО метаданные, без байтов картинок!)** | `~340 Б` | `0.85×` | **`~0.79 МБ`** |
| **`audit_events` + `clinical_audit_logs` + `sync_change_log` + `sync_idempotency_records`** | `~360 Б` | `1.05×` | **`~0.92 МБ`** |

---

### 3.2. Прогноз веса БД PG18 на 1 / 3 / 5 лет для 3 масштабов клиник

#### Таблица А. Объём базы PG18 **БЕЗ фото и КТ** (чистая реляционная БД клиники)

| Масштаб клиники | Горизонт | Пациенты / Визиты / Платежи (накоп.) | Строк в аудите и `sync_change_log` | Hot Данные + Индексы | База схемы + Каталоги | **ИТОГО PG18 (без Tier 3 архива)** | **Hot PG18 (с Tier 3 архивацией > 1 года)** |
|---|---|---|---:|---:|---:|---:|---:|
| **1. Соло-врач (1 кресло)** | **1 год** | `500` пац. · `1 500` виз. · `1 500` чеков | `25 000` | `~60 МБ` | `50 МБ` | **`~110 МБ`** | **`~110 МБ`** |
| *(~500 новых пац./год)* | **3 года** | `1 500` пац. · `4 500` виз. · `4 500` чеков | `75 000` | `~165 МБ` | `50 МБ` | **`~215 МБ`** | **`~170 МБ`** |
| | **5 лет** | `2 500` пац. · `7 500` виз. · `7 500` чеков | `125 000` | `~275 МБ` | `50 МБ` | **`~325 МБ`** | **`~235 МБ`** |
| **2. Средняя клиника (3–5 кресел)** | **1 год** | `3 500` пац. · `9 000` виз. · `10 000` чеков | `150 000` | `~260 МБ` | `50 МБ` | **`~310 МБ`** | **`~310 МБ`** |
| *(~3 500 пац./год, к 5 г. ~17 500–20 000)* | **3 года** | `10 500` пац. · `27 000` виз. · `30 000` чеков | `450 000` | `~770 МБ` | `50 МБ` | **`~820 МБ`** | **`~540 МБ`** |
| | **5 лет** | `17 500` пац. · `45 000` виз. · `50 000` чеков | `750 000` | `~1.28 ГБ` | `50 МБ` | **`~1.33 ГБ`** | **`~830 МБ`** |
| **3. Сеть клиник (15–30 кресел)** | **1 год** | `25 000` пац. · `60 000` виз. · `70 000` чеков | `1 000 000` | `~1.55 ГБ` | `55 МБ` | **`~1.60 ГБ`** | **`~1.60 ГБ`** |
| *(50 000–150 000 пац. за 3–5 лет)* | **3 года** | `75 000` пац. · `180 000` виз. · `210 000` чеков | `3 000 000` | `~4.65 ГБ` | `55 МБ` | **`~4.70 ГБ`** | **`~3.05 ГБ`** |
| | **5 лет** | `135 000` пац. · `300 000` виз. · `350 000` чеков | `5 000 000` | `~7.80 ГБ` | `55 МБ` | **`~7.85 ГБ`** | **`~4.90 ГБ`** |

> **Ключевой инженерный вывод:** при выносе тяжёлых медиа из PG18 **вся база данных соло-врача и средней клиники за 5 лет (`110–830 МБ`) полностью помещается в `shared_buffers` + OS Page Cache даже на бюджетном ПК с `4–8 ГБ ОЗУ`**! Запрос на карточку пациента или расписание отдаётся из RAM за `< 2–5 мс`, а полный шифрованный бэкап `DENTETB2` сжимается `gzip` примерно в `3–3.5×` → **файл бэкапа весит всего `35–260 МБ`**!

#### Таблица Б. Сравнение с тяжёлым клиническим медиаконтентом (ПОЧЕМУ фото и КТ нельзя класть в PG18!)

| Тип медиафайла | Средний размер единицы | Соло-врач / год | Средняя клиника (4 кресла) / год | Сеть (20 кресел) / год |
|---|---|---|---|---|
| **КЛКТ DICOM том (3D CBCT)** | `350–700 МБ` (`~500 МБ` ср.) | `150` КТ → **`~75 ГБ`** | `800` КТ → **`~400 ГБ`** | `4 500` КТ → **`~2.25 ТБ`** |
| **3D Интраоральные сканы (STL/PLY)** | `40–80 МБ` / челюсти | `100` сканов → **`~6 ГБ`** | `600` сканов → **`~36 ГБ`** | `3 500` сканов → **`~210 ГБ`** |
| **Фотопротокол (8–12 снимков WebP/JPEG)** | `5–8 МБ` / визит | `600` сессий → **`~4 ГБ`** | `3 000` сессий → **`~20 ГБ`** | `18 000` сессий → **`~120 ГБ`** |
| **ОПТГ + Прицельные RVG** | `2–12 МБ` | `800` снимков → **`~4 ГБ`** | `5 000` снимков → **`~25 ГБ`** | `28 000` снимков → **`~140 ГБ`** |
| **ИТОГО МЕДИА ЗА 1 ГОД** | — | **`~89 ГБ / год`** | **`~481 ГБ / год`** | **`~2.72 ТБ / год`** |
| **ИТОГО МЕДИА ЗА 5 ЛЕТ** | — | **`~445 ГБ`** | **`~2.4 ТБ`** | **`~13.6 ТБ`** |

Помещение даже `10%` этих бинарников в `bytea`/Large Objects PG18 мгновенно уничтожит: (1) скорость `WAL` и `VACUUM`; (2) `shared_buffers` кэш; (3) бэкапы `DENTETB2` и `Live Cell Migration < 30s`; (4) системный диск `C:\` в клиниках с `256–512 ГБ` SSD.

---

### 3.3. Жёсткая 4-тирная стратегия разбиения данных (`Storage Tiering`)

```mermaid
flowchart LR
    T0["TIER 0: Hot PG18 (100 - 950 MB)\nПациенты · Записи · Дневники (LZ4)\nСчета · Чеки (BIGINT) · storage_key + sha256"]
    T1["TIER 1: Warm Local Preview Cache (<= 1-3 GB LRU)\nWebP/AVIF миниатюры 30-80 KB\n4-6 ОПТГ/скаут-проекции (<= 1 MB на КТ)"]
    T2["TIER 2: Heavy Media Vault DENTEMV1 (100 GB - 14 TB)\nКЛКТ DICOM · STL/PLY · RAW фото\nДедупликация SHA-256 · Чанки 64 KiB / 4 MB\nАвто-вынос >90-180 дн. на NAS / S3 РФ"]
    T3["TIER 3: Cold Partitioning PG18 -> DENTETB2 Archive\nКвартальные партиции audit_events / clinical_audit_logs\n+ sync_change_log TTL-архив с SHA-256 hash-chain"]

    T0 -->|"preview_thumb_path"| T1
    T0 -->|"storage_key + sha256"| T2
    T0 -->|"Холодные партиции > 1 года"| T3
```

1. **Tier 0 — `Hot PG18` (`100–950 МБ` для типичной клиники, `100%` в RAM):**
   - Хранит **только** структурированные реляционные таблицы, финансовые суммы строго в `BIGINT *_kopecks`, тексты дневников, пути `storage_key` / `preview_thumb_path` / `preview_view_path` (`imaging.ts:78-95, 230-240`) и `SHA-256` контрольные суммы.
   - Для длинных текстовых/JSON-колонок (`visit_diaries`, `ai_jobs`, `audit_events`) используется встроенное в PG18 быстрое сжатие **`TOAST COMPRESSION lz4`** (в 3–5× быстрее `pglz` при декомпрессии и на ~15% компактнее).
2. **Tier 1 — `Warm Local Thumbnail & Scout Cache` (жёсткий LRU-лимит `1–3 ГБ`):**
   - Хранит облегчённые `WebP/AVIF` превью фотопротокола (`30–80 КБ`), прицельные RVG и **скелетные превью-коллекции КЛКТ** (4–6 сгенерированных ОПТГ-проекций + ключевые MIP/MPR-срезы **`<= 1 МБ` на 500-МБ КТ**!).
   - На ПК `Tier 0 Potato` (`4 ГБ ОЗУ`) лимит кэша жёстко ограничен **`<= 1 ГБ`** по политике LRU (вытесняет превью, к которым не обращались дольше всего, никогда не трогая `uploads/` без резервной копии!).
3. **Tier 2 — `Heavy Clinical Media Vault` (`DENTEMV1`, `100 ГБ – 14 ТБ`):**
   - Контент-адресуемое шифрованное хранилище в [`mediaVaultSync.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/backup/mediaVaultSync.ts) (дедупликация по `SHA-256`, `AES-256-GCM`, стриминг чанками `64 KiB` / `4 МБ`, `concurrency = 1` и `<= 15 MB/s` на HDD).
   - **Политика авто-выноса холодных КТ (`Cold Media Offload > 90–180 дней`):** если полному `.dcm`-тому КЛКТ (`300–800 МБ`) больше `90–180` дней и его `SHA-256` подтверждён в **Clinic NAS** или **Selectel/YC S3** (`DENTEMV1`), оригинальные тяжёлые DICOM-файлы автоматически удаляются с локального диска регистратуры, оставляя на ПК лишь **Tier 1 скелетный скаут (`<= 1 МБ`)**! При нажатии врача «Открыть старое КТ в 3D» том потоково подкачивается назад с NAS/S3, а на приёме ОПТГ и превью открываются мгновенно за `< 50 мс`.
4. **Tier 3 — `Append-Only Cold Partitioning` в PG18 + Архив в `DENTETB2`:**
   - Таблицы `audit_events` и `clinical_audit_logs` уже используют квартальное `PARTITION BY RANGE (created_at)` ([`0000_canonical_baseline.sql:623,971`](file:///C:/Clinic_MVP/dental-crm/apps/api/drizzle/0000_canonical_baseline.sql#L623) + [`auditPartitionLifecycle.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/daemons/auditPartitionLifecycle.ts)). Партиции старше `12 месяцев` (после фиксации финального `entry_hash` квартала!) отцепляются (`DETACH PARTITION CONCURRENTLY`) и выгружаются в WORM-архив `DENTETB2` с сохранением корневого хэша цепочки в БД (для 152-ФЗ/ФСТЭК-21 проверки).
   - **Новое требование (закрытие пробела `G-06`):** аналогичное квартальное партиционирование / watermark-safe очистка вводится для **`sync_change_log`** (удаление строк старше 90 дней, `seq_id` которых строго меньше `MIN(last_synced_seq_id)` всех активных устройств клиники + `sync_idempotency_records` старше 30 дней с сохранением вечного фискального следа в `payments`/`fiscal_saga_attempts`).

---

## 4. Архитектура облачных серверов в РФ (99.95% SLO, 152-ФЗ, Защита от падений ДЦ)

```mermaid
flowchart TB
    USR["Браузер / APK / PWA / Electron Sync"] --> DNS["DNS РФ (Selectel / REG.RU)"]
    DNS --> EDGE["L7 Edge Proxy (Caddy + Cell Router, TLS 1.3 РФ)\nflush_interval -1 для SSE/WS"]

    subgraph CP["Узел 0: dente_control_plane (Strict Zero-PHI! 0 байт ПДн пациентов)"]
        CP_API["Control Plane API (Лицензии Ed25519 · SaaS Billing · DPA 152-ФЗ)"]
        CP_DB["PG18 Control Plane (cell_shards · tenant_cell_directory · ai_model_manifest_releases)"]
        CP_VAL["Edge Valkey (Маршрутизация slug/org -> cell_id · ModelManifestV2 Cache)"]
        RELAY["cloud-relay (MSK + SPB, 0 PHI at rest, DCR1 64 KiB + Sealed AI Gateway)"]
    end

    subgraph CELL["Cell-Pod (например cell-ru-msk-01: 250-400 клиник, Blast Radius <= 8%)"]
        direction TB
        C_API["Stateless Fastify Pods x2 (V8 2048 MB)"]
        C_WRK["Cell Worker Pod (WFQ dente:wfq:* Fair-Queueing)"]
        C_PGB["PgBouncer >= 1.23 HA (pool_mode=transaction, :6432)"]
        C_VAL["Cell Valkey (WS PubSub · Session Revocation · Rate Limit)"]

        subgraph PG_HA["Patroni + etcd PG18 Cluster (Multi-AZ ДЦ РФ)"]
            PG_P["PG18 Primary (AZ-A, NVMe RAID-10, FORCE RLS)"]
            PG_SYNC["PG18 Sync Standby (AZ-B, RPO = 0, авто-фейловер < 15 сек)"]
            PG_ASYNC["PG18 Async Read-Replica (AZ-C, BI-отчёты + DENTETB2 + Restore Drill)"]
        end

        C_API --> C_PGB --> PG_P
        C_WRK --> C_PGB
        C_API --> C_VAL
        C_WRK --> C_VAL
        C_API -.->|"READ ONLY тяжелые отчёты"| PG_ASYNC
        PG_P -->|"Sync WAL (RPO=0)"| PG_SYNC
        PG_P -->|"Async WAL"| PG_ASYNC
    end

    subgraph S3["Два независимых S3 РФ (152-ФЗ УЗ-1/УЗ-2)"]
        S3_1["Selectel S3 MSK (WAL-G PITR + DENTEMV1 + DENTETB2)"]
        S3_2["Yandex Cloud S3 SPB / WORM Object Lock (Кросс-регион реплика + ночной Restore Drill)"]
    end

    EDGE --> CP_VAL
    EDGE -->|"By signed JWT cellId"| C_API
    USR -.->|"Local .exe NAT"| RELAY --> EDGE
    PG_SYNC -->|"WAL-G непрерывный архив"| S3_1
    PG_ASYNC -->|"DENTETB2 + Media Vault"| S3_1
    S3_1 -->|"Cross-Region Replication (WORM)"| S3_2
```

### 4.1. Жёсткая изоляция `dente_control_plane` (Zero-PHI) vs `Cell-Pods` медБД
- **`dente_control_plane` ([`controlPlaneSchema.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/controlPlane/controlPlaneSchema.ts) + таблицы из `PLATFORM_SCALE...§5.1`):** хранит биллинг SaaS, `legal_dpa_acceptances` (`152-ФЗ ч. 3 ст. 6`), лицензии Ed25519, `cell_shards`, `tenant_cell_directory`, `cell_migration_jobs`, `ai_model_manifest_releases`, скраббированные тикеты поддержки `support_triage_tickets`. **Строго 0 байт ПДн пациентов и диагнозов.**
- **Медицинские Ячейки (`Cell-Pods`, до `250–400` стандартных клиник или `1–5` Enterprise сетей на ячейку):** изолированы в сертифицированных ДЦ РФ (`Selectel` / `Yandex Cloud`, уровень защищённости `УЗ-1 / УЗ-2` по 152-ФЗ и Постановлению № 1119). Падение или ошибка миграции в одной ячейке затрагивает не более `<= 8%` базы при 5 000 клиниках (вместо 100% в монолитном кластере).

### 4.2. Механизмы отказоустойчивости (`SLO 99.95%` — макс. 4.38 ч простоя/год)
1. **Multi-AZ PG18 + Patroni (< 15 сек фейловер, `RPO = 0`):**
   - Внутри каждой ячейки PG18 Primary (`AZ-A`) синхронно (или `remote_write` / `synchronous_commit = on` с быстрым фолбэком по `synchronous_standby_names` при потере AZ-B) реплицируется на **Sync Standby (`AZ-B`)** под управлением **Patroni + 3-нодового etcd**. При гибели ноды или целой зоны доступности `AZ-A`, `Patroni` переключает трафик `PgBouncer` на `AZ-B` за **`< 15 сек`** с нулевой потерей закоммиченных чеков и записей.
   - Третья реплика **Async Read-Replica (`AZ-C`)** забирает на себя тяжёлые аналитические отчёты (`analytics_export`), `DENTETB2`-бэкапы и `Live Tenant Cell Migration` (с `max_standby_streaming_delay = 600s`, чтобы Primary не тормозил из-за длинных транзакций).
2. **`PgBouncer >= 1.23` (Transaction Pooling) × `FORCE RLS`:**
   - Закрытие `G-07` в [`apps/api/src/db/client.ts:79-109`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/client.ts#L79-L109): два раздельных DSN — `DATABASE_URL` (`:6432` PgBouncer, `pool_mode = transaction`, `max_prepared_statements = 200`, без `-c` startup `options` в `client.ts` — таймауты заданы на роли `ALTER ROLE dente_app SET statement_timeout = '15s'`, а внутри TX вызывается `SET LOCAL`) и `DATABASE_DIRECT_URL` (`:5432`, `max = 3`, только для `migrate.ts`, `DENTETB2` и `poolWatchdog`).
   - В начале каждой tenant-транзакции [`rls.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/rls.ts) сбрасывает `SET LOCAL app.superuser_bypass = 'off'` до установки `app.current_tenant`, исключая любую утечку GUC между запросами разных клиник в пуле.
   - В Cloud Cell-режиме [`websocketBroker.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/websocketBroker.ts) переключается с `PG LISTEN` на **Cell Valkey Pub/Sub**, а [`TaskQueueService.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/tasks/TaskQueueService.ts) — на Weighted Fair-Queueing (`dente:wfq:{queueName}`), чтобы 1 импортирующая клиника не тормозила 299 соседей.
3. **`WAL-G` PITR + Двойное S3-резервирование в разных регионах РФ:**
   - Непрерывный архив WAL-сегментов через `WAL-G` в **Selectel S3 MSK** + асинхронная кросс-региональная репликация в **Yandex Cloud S3 SPB** с политикой **WORM (`Object Lock`)** на `30 дней` (защита даже от взлома админ-аккаунта или вируса-шифровальщика!). Это даёт **PITR (восстановление до любой секунды)** за последние 30 суток.
4. **Stateless `cloud-relay` (`DCR1` `64 KiB`):**
   - Балансировщики `cloud-relay` в MSK и SPB не держат состояния и **0 байт ПДн на диске** (стриминг по `ALLOWED_RELAY_ROUTES`). При падении площадки в Москве DNS/Anycast мгновенно переводит туннели локальных клиник на SPB.
5. **Автоматический ночной `Restore Drill` (`0322` `dr_restore_drill_runs`):**
   - По расписанию в изолированном эфемерном PG18-контейнере автоматически разворачивается случайный `DENTETB2` бэкап клиники (или `WAL-G` точка), проверяется `AuthTag`, `FK-DAG`, совпадение `COUNT(*)` / `SUM(*_kopecks)` и `SHA-256` 5% случайных файлов `DENTEMV1` (`dr_restore_drill_runs` в [`v3b5FleetAndOpenPlatform.ts:25-63`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/v3b5FleetAndOpenPlatform.ts#L25-L63)). Непроверенный бэкап считается несуществующим!

---

## 5. Позиционирование «Без заложничества (Anti-Cloud-Lock-In)», 3-2-1 Стратегия Бэкапов, 152-ФЗ/323-ФЗ и Экономика S3 РФ

### 5.1. Принцип «Без заложничества» (Почему клиника никогда не станет пленником DENTE)

Большинство облачных МИС/CRM держат клинику на коротком поводке: истекла оплата подписки, заблокирован РКН внешний шлюз или упал магистральный провайдер — клиника **мгновенно превращается в белый экран**: врач не видит ни карту пациента, ни КТ, ни дневник, ресепшен не может принять оплату.

**Железный продуктово-юридический закон DENTE CRM (подтверждено в [`licensingService.ts:99-107, 135-140, 211-215`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/licensing/licensingService.ts#L99-L215)):**
1. **Локальный контур клиники (`Solo Electron` / `LAN Hub`) суверенен и НЕ блокируется НИКОГДА:**
   - При просрочке облачной подписки (`status: "expired_soft_warning"` после `grace_period`), потере интернета или блокировке внешних каналов:
     * `canReadClinical === true`, `canWriteClinical === true`, `canCheckoutCashbox === true` — **100% локальной работы** (приём, ЭМК, Wheeler 2.5D, печать A4, локальная ККТ 54-ФЗ, локальная диктовка `GigaAM`, локальный просмотр КЛКТ и фото).
     * Ставится на паузу **только** платный облачный контур (`cloudSyncEnabled = false`, `aiCloudEnabled = false`: облачная синхронизация филиалов/портала, облачный ИИ-контур, SMS/маркетинг-рассылки через шлюз, новые обновления и облачное S3-хранилище сверх grace-периода).
2. **Гарантированный выход с данными без выкупа:**
   - В любой момент владелец клиники может экспортировать всю базу в открытый `NDJSON`/`CSV`/`PDF` (ЭМК) или в шифрованный пакет `DENTETB2` + `DENTEMV1` прямо с локального узла или из личного кабинета в облаке — без звонка в отдел удержания.

### 5.2. Двухрежимная стратегия 3-2-1 сохранности данных и комплаенс `152-ФЗ` / `323-ФЗ`

| Критерий | Режим А: **Managed Cloud DR** *(по договору/тарифу с облачным контуром DENTE)* | Режим Б: **Sovereign / Air-Gapped Backup** *(без облака DENTE или `WAN = 0%`)* |
|---|---|---|
| **Юридическое основание (`152-ФЗ`, `323-ФЗ`)** | Обязательный акцепт **Поручения на обработку ПДн (`152-ФЗ ч. 3 ст. 6`)** и договора о конфиденциальности (фиксируется в `dente_control_plane.legal_dpa_acceptances`, [`controlPlaneSchema.ts:45-55`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/controlPlane/controlPlaneSchema.ts#L45-L55)) **ДО** первой отправки ПДн на серверы DENTE. | **Мы как вендор НЕ собираем и НЕ храним ПДн клиники на своих серверах!** Без подписанного поручения 152-ФЗ любая отправка базы/снимков в наше облако аппаратно запрещена. |
| **Реализация правила `3-2-1`** | **3 копии:** (1) Боевой PG18 (локально или Cell Primary); (2) Local Disk/Standby копия + `WAL-G` / `DENTETB2` в **Selectel S3 MSK**; (3) Кросс-регион реплика **Yandex Cloud S3 SPB (WORM Object Lock)**. | **3 копии силами клиники:** (1) Боевой PG18 на Главном ПК; (2) Второй физический диск / USB-накопитель или **Warm LAN Standby** в соседнем кабинете; (3) **Clinic NAS** или личный S3 / Яндекс.Диск клиники (WebDAV/S3 по клиентскому токену из `ClinicSecretVaultService`). |
| **Шифрование и ключи** | `DENTETB2` + `DENTEMV1` (`AES-256-GCM`), обёртывание `org-dek-v1` через KMS РФ / ключ тенанта (`KeyRing` kid). | `AES-256-GCM` локальным ключом клиники (`CLINIC_ENCRYPTION_KEY` / `org-dek-v1`). При первом запуске Мастер печатает **Аварийный бумажный Recovery Key QR** (`workstationIdentityBridge.cjs:7`), чтобы при пожаре ПК данные можно было расшифровать на новом компьютере! |
| **Гарантии `RPO / RTO` и удаление** | **Cloud SaaS:** `RPO = 0` (Multi-AZ), `RTO < 15 сек` (Patroni) / `< 15 мин` (PITR). **Hybrid Local+Cloud:** `RPO <= 15–60 мин` (инкрементальный `DENTETB2` / `WAL`). При расторжении договора: **30 дней** read-only выгрузки → криптографическое затирание бакета и составление **`pdn_destruction_acts`** (`0331` Приказ РКН № 179!). | `RPO = 15 мин – 6 ч` (по расписанию копирования на LAN Standby / второй диск / NAS), `RTO = 2–15 мин` из `DENTETB2`. Полный суверенитет клиники. |

### 5.3. Экономика владения бэкапами на серверах DENTE в РФ (`100 / 1 000 / 5 000` клиник)

Расчёт выполнен по актуальным рыночным тарифам объектных хранилищ и облачной инфраструктуры РФ (`Selectel` / `Yandex Cloud` 152-ФЗ S3 Standard + Cold/Iceberg, `~2.2–2.6 ₽ / ГБ·мес` с учётом WORM-репликации `×2` в двух ДЦ и API-запросов ≈ **`~4.5 ₽ / ГБ·мес` эффективной стоимости за 2 гео-реплики**):

#### Сценарий 1 — Сжатые реляционные бэкапы `DENTETB2` (БЕЗ фото и КТ, глубина: 7 дневных + 4 недельных + 3 месячных + `WAL-G` 14д)
- Средний профиль клиники (смесь 60% малых/соло + 35% средних + 5% сетей):
  - Несжатая PG18 БД: `~450 МБ` ср. (`~120 МБ` соло, `~700 МБ` средняя, `~4 ГБ` сеть).
  - Сжатый `DENTETB2` (`gzip`): **`~135 МБ`** на один полный снимок.
  - Хранение `14` версий (`DENTETB2` + дельта `WAL` за 14–30 дней, с учётом дедупликации неизменных каталогов): **`~1.8 ГБ`** на 1 клинику.

#### Сценарий 2 — База `DENTETB2` + **Tier 1 Прокси-миниатюры** (WebP фотопротокол + скауты 4–6 ОПТГ для КЛКТ, без полных 500-МБ КТ томов)
- На 1 клинику за 2–3 года накапливается `~2.5–4.0 ГБ` дедуплицированных миниатюр и скаут-превью (`SHA-256` в `DENTEMV1`).
- Суммарный объём на 1 клинику (`DENTETB2` + Tier 1 превью): **`~5.5 ГБ`** на клинику.

#### Сценарий 3 — База + Миниатюры + **Тяжёлые КТ/STL (`Tier 2` в облаке DENTE, только платный Media-аддон)**
- За 2–3 года `~300–600 ГБ` на клинику (`~400 ГБ` ср. с `SHA-256` дедупликацией) → поэтому тяжёлые КТ **НИКОГДА** не включаются в базовый тариф бесплатно, а продаются отдельным аддоном хранения либо живут на локальном NAS/диске клиники!

| Масштаб флота DENTE | **Сценарий 1: Только БД `DENTETB2` (без фото/КТ)** | **Сценарий 2: БД + Tier 1 Прокси-миниатюры** | **Сценарий 3: Полный КТ Vault (если 20% клиник купят Media Cloud)** |
|---|---|---|---|
| **100 клиник** | `180 ГБ` → **`~810 ₽ / мес`** (`8.1 ₽` на клинику!) | `550 ГБ` → **`~2 475 ₽ / мес`** (`24.8 ₽` на клинику!) | `20 × 400 ГБ = 8 ТБ` → `~36 000 ₽ / мес` *(перекрывается аддоном `~990–1990 ₽/кл.`)* |
| **1 000 клиник** | `1.8 ТБ` → **`~8 100 ₽ / мес`** | `5.5 ТБ` → **`~24 750 ₽ / мес`** | `200 × 400 ГБ = 80 ТБ` → `~360 000 ₽ / мес` *(маржинальный аддон)* |
| **5 000 клиник** | `9.0 ТБ` → **`~40 500 ₽ / мес`** *(копейки на фоне MRR `25–40 млн ₽`!)* | `27.5 ТБ` → **`~123 750 ₽ / мес`** *(менее `0.5%` от выручки)* | `1 000 × 400 ГБ = 400 ТБ` → `~1.8 млн ₽ / мес` *(только по платному тарифу / лимиту квоты на клинику)* |

> **Стратегический вывод по юнит-экономике:** хранение сжатых реляционных бэкапов **и даже Tier 1 прокси-миниатюр всех снимков** с WORM-репликацией в двух независимых ДЦ РФ стоит нам всего **`~8–25 ₽` в месяц на клинику** (при `5 000` клиник — `40–124 тыс. ₽/мес`), что позволяет **включить автоматический гео-распределённый Cloud DR базы в базовую платную подписку бесплатно для клиента**, а тяжёлые 3D КТ (`Tier 2`, 400+ ГБ/клиника) либо держать на локальном NAS клиники (`0 ₽`), либо монетизировать прозрачным S3-пакетом сверх `10–25 ГБ` бесплатной квоты!

---

## 6. Матрица пробелов AS-IS и План реализации (без коллизий с `0315..0343`)

| ID задачи | Что уже есть в коде (`[ФАЙЛ:СТРОКА]`) | Конкретный пробел / что надо сделать | Целевая волна / DDL-слот |
|---|---|---|---|
| **HYB-01** | `ClinicLaunchWizard.tsx`, `LanClientJoinWizard.tsx`, `workstationIdentityBridge.cjs:24-180` | Вынести **Шаг 0 (4 сетевых режима)** в Pre-Login поток `.exe`, объединить 4-зн. `/pair/*` и 6-зн. `/mesh/auto-join` в единый 6-зн. PIN + QR, перевести `LanClientJoinWizard`/`lanConnectionHelpers`/`lanBeaconDesktopBridge` с `http://:4100` на `https://dente.local:4443` / `*.lan.dentecrm.ru:4443` + авто-импорт Root CA. Заменить сырые `<button>`/`<input>` в `LanClientJoinWizard.tsx` и `LanQrConnectionModal.tsx` на `DenteButton`/`DenteInput`. | **`S2-LAN` / `H6-Web-UI`** *(DDL не нужен — `workstation_profiles` уже в `0310`/`0329`)* |
| **HYB-02** | `0334_v3_f2_hybrid_branch_leases_and_zero_brick_fleet.sql`, `v3F1F2FiscalAndFleetRoutes.ts:413-559` | (1) Синхронизировать имена колонок в `FINANCE_FISCAL...md:689-755` с живой `0334` (`device_id`, `lease_epoch`, `wallet_source_type`, `spent_offline_kopecks`). (2) Подключить **Electron Branch Cache Daemon + Cashbox UI + `NetworkStatusIndicator v2`** к `/api/sync/branch-lease/{refresh,settle,active}` (`0` потребителей в `apps/web/src` и `electron/src` сейчас!). | **`V3-F2-HYBRID-UI`** *(DDL `0334` уже на диске)* |
| **HYB-03** | `lanMeshSyncRoutes.ts:151-404`, `tenantSnapshotSerializer.ts`, `mediaVaultSync.ts` | Реализовать режим **`Warm LAN Standby`** для локальной клиники (2–15 ПК): фоновый pull шифрованного `DENTETB2` + `DENTEMV1` (15–30 мин) на выделенный ПК-2 + кнопка промоута за `< 90 сек` с инкрементом `fencing_epoch`. | **`O6` (`0339` `local_ark_outage_sessions` + расширение `workstation_profiles`)** |
| **HYB-04** | `pg18ProcessManager.cjs:187-191`, `embeddedServerSupervisor.cjs:539`, `autoBackupVaultRunner.cjs:230,313`, `zeroBrickFleetGuard.cjs` | Связать `pg18ProcessManager` (`128MB/15` на 4 ГБ ОЗУ), `embeddedServerSupervisor` (`--max-old-space-size=384` на 4 ГБ) и `autoBackupVaultRunner` (`gzip level 1` + `TokenBucketThrottleTransform <= 15 MB/s` + `ElectronResourceLeaseArbitrator`) с уже написанным `zeroBrickFleetGuard.cjs`. Включить `dente-launcher.exe` A/B слоты + `Shadow Dry-Run`. | **`V3-F3-ZERO-BRICK-GOV`** *(DDL `0334` уже на диске)* |
| **HYB-05** | `sync.ts:148-172`, `auditPartitionLifecycle.ts`, `mediaVaultSync.ts` | (1) Добавить TTL/партиционирование и watermark-безопасную очистку **`sync_change_log`** и `sync_idempotency_records`, плюс `TOAST COMPRESSION lz4` для `visit_diaries`/`ai_jobs`/`audit_events`. (2) Реализовать **Cold Media Offload (`> 90–180 дн.`)** в `mediaVaultSync.ts` с оставлением локального Tier 1 скаут-превью `<= 1 МБ` для КЛКТ. | **`0345_sync_outbox_tombstones_and_backfill.sql`** *(единый монотонный слот с `W21` по `00_MASTER_EXECUTION_ORDER.md` §1.2, после `0344` W18!)* |
| **HYB-06** | `client.ts:79-109`, `websocketBroker.ts:258-268`, `TaskQueueService.ts:316-327`, `controlPlaneSchema.ts` | Перевести `client.ts` на dual-DSN (`DATABASE_URL` PgBouncer + `DATABASE_DIRECT_URL`), `wsBroker` на Cell Valkey Pub/Sub, `TaskQueueService` на `dente:wfq:*`, развернуть `Patroni` + `WAL-G` Dual-S3 РФ + `dr_restore_drill_runs` (`0322`). | **`P1–P2` (`0343` + `dente_control_plane`)** |

### 6.1. Живой аудит стыков (срез `2026-12-14` по реальному `HEAD`) — что уже закрыто vs 6 оставшихся блокеров железобетонности

- **Уже закрыто в коде после `2026-12-07`:**
  - `G-01` (UI): `PreLoginTopologyStep.tsx` создан и подключён в `AuthHub.tsx:172` и `ClinicLaunchWizard.tsx:588` (`d106d7b345`).
  - `G-03`: единый 6-значный PIN на `/api/network/pair/*` и `/api/network/mesh/auto-join/*` (`lanPairingStoreAndRoutes.ts:236-237`).
  - `G-04` (API + UI): UI и API-клиент для `0334` эскроу-лизингов подключены в `CashRegisterFiscalSagaPanel.tsx`, `v3F1F2CashboxApi.ts` и `BranchOfflineLeaseAndStandbyCard.tsx`.
  - `G-05` (API + UI): маршруты `/api/network/lan-standby/promote` (`warmLanStandbyRoutes.ts:91`) и UI-карточка `BranchOfflineLeaseAndStandbyCard.tsx` реализованы.
  - `G-07` (`client.ts` часть): `PGBOUNCER_TRANSACTION_MODE=1` поддержан в `apps/api/src/db/client.ts:61,146`.
  - `G-08` (PG18 memoryTier): `pg18ProcessManager.cjs:183-205` параметризован профилем `memoryProfile`.
  - `W21` (частично): серверный `OutboxUpcasterRegistry` (`apps/api/src/services/sync/outboxUpcasterRegistry.ts` → `syncGateway/index.ts`), клиентский `StorageQuotaGuard` (`idbMaintenance.ts:32`) и библиотека `TempIdResolver`/`Per-Tooth 3-Way Merge` в `packages/shared/src/sync/` уже написаны и покрыты юнит-тестами (`99f8030520`, `ca18003dc8`).

- **6 оставшихся реальных косяков (обязательны к закрытию в `W21` `0345` + `HYB-01..05` `0346` для железобетонной работы Браузер + `.exe` + LAN + Облако):**
  1. **`HYB-GAP-1` (`syncEngine` не подключён в боевой UI — нет дельта-пулла вниз):** `SyncEngine.syncBidirectional` (`apps/web/src/services/sync/syncEngine.ts:204,301`, вызывающий `GET /api/sync/pull?sinceSeq=...`) импортируется только в тестах! Живой `useOfflineSync.ts` делает только push (`executeDrainOutbox -> /api/sync/gateway`), не подтягивая дельты и `sync_tombstones` в IndexedDB-кэш после выхода из офлайна. → **Закрыть в `W21`:** подключить `syncBidirectional` с курсором `sinceSeq` (не только `since` ISO!) + обработку `tombstones` + WS `lastSeq` catch-up в корневой `useOfflineSyncLogic.ts`.
  2. **`HYB-GAP-2` (`TempIdResolver` не подключён в клиентский `syncDrainQueue.ts` + открыт `DDL 0345`):** библиотека `TempIdResolver` существует в `packages/shared/src/sync/`, но в `apps/web/src/**` (`syncDrainQueue.ts` / `offlineStore.ts`) **`0` импортов и вызовов** — боевая выгрузка офлайн-цепочки `создать пациента -> запись -> визит -> счёт` пока не переписывает временные `tmpId` на реальный `serverUuid` между элементами очереди; также открыта миграция `DDL 0345` (`sync_tombstones` / `migration_media_backfill_queue`). → **Закрыть в `W21` (`0345`)**.
  3. **`HYB-GAP-3` (Порт `4100` vs `4443` и дефолт `client_workstation` в Electron `.exe`):** `workstationIdentityBridge.cjs:164` по умолчанию возвращает `"client_workstation"`, а `managedProcessLifecycle.cjs:166,185` и `supervisorRuntimeHelpers.cjs:119` стартуют локальный HTTP API на `:4100` (тогда как LAN TLS / Beacon используют `:4443` в `lanTlsAndDiscovery.cjs:241`, `lanBeaconDesktopBridge.cjs:17`); при незаданном `remote_api_host` `client_workstation` всё равно стартует локальный стек на `127.0.0.1:4100`. → **Закрыть в `HYB-01`**: жёстко запретить старт PG18/API на `client_workstation` и унифицировать `:4443` HTTPS + Root CA.
  4. **`HYB-GAP-4` (Нет Electron-демонов `Warm LAN Standby` и `Branch Cache Node`):** в `electron/src/` `0` фоновых воркеров для периодического pull `DENTETB2`+`DENTEMV1` на ПК-2 Standby и для фоновой репликации `branch-lease` + `sync_change_log` в филиальном `.exe` (`Branch Cache Node`). → **Закрыть в `HYB-02` / `HYB-03`**.
  5. **`HYB-GAP-5` (Остаточные отдельные `indexedDB.open()` вне единой БД `dente_clinic_outbox_v1`):** помимо единого Outbox v5, отдельные БД всё ещё открываются в `persistentStorage.ts:33`, `patientOfflineStorage.ts:85`, `opgModelStorage.ts:519`, `offlineDictationSpool.ts:124`. → **Закрыть в `W21`**.
  6. **`HYB-GAP-6` (Рост `sync_change_log` без watermark TTL и нет Cold Media Offload):** `sync_change_log` растёт бесконечно, а старые КЛКТ не выгружаются с локального диска с оставлением скаута `<= 1 МБ`. → **Закрыть в `HYB-05` (`DDL 0346`)**.

---

## 7. Чеклист анти-граблей для исполнителей (`Architect Guardrails`)

1. **НИКОГДА не ставить независимый write-PG18 на каждый кабинет в локальной клинике (`Mode 2`):** 1 клиника = 1 активный Master PG18 (`server_host`) + опциональный пассивный `Warm LAN Standby`, все остальные ПК и планшеты работают как тонкие клиенты с `IndexedDB Outbox v5` и `dente-hw-agent`.
2. **НИКОГДА не отрывать клиентский `http://192.168.x.x:4100` в LAN:** только стабильный HTTPS Origin (`*.lan.dentecrm.ru:4443` / `dente.local:4443`) с Local Root CA и Auto-SAN обновлением `< 50 мс`, иначе ломается микрофон `getUserMedia` и стирается `IndexedDB Outbox` при смене DHCP IP.
3. **НИКОГДА не применять LWW к деньгам и чекам:** `payments`, `cash_operations`, `fiscal_receipt_queue`, `fiscal_saga_attempts` — строго append-only с проверкой `Idempotency-Key` в той же транзакции PG18; сетевые депозиты в офлайне тратятся строго через подписанный `0334` эскроу-лизинг.
4. **НИКОГДА не класть фото, STL и DICOM КЛКТ в PG18 и не отдавать ПДн в облако без `legal_dpa_acceptances` (`152-ФЗ ч. 3 ст. 6`):** в PG18 живут только метаданные (`Tier 0`), бинарники — в `DENTEMV1` (`Tier 2`) с авто-выносом холодных КТ и оставлением скаут-превью `<= 1 МБ` (`Tier 1`).
5. **НИКОГДА не блокировать локальную работу клиники при просрочке подписки или падении WAN (`Anti-Cloud-Lock-In`):** `canReadClinical`, `canWriteClinical`, `canCheckoutCashbox` и экспорт `DENTETB2` остаются доступны клинике навсегда; на паузу встают только платные облачные сервисы.
