# 📗 Том 08C — Эшелоны V и VI: Боевой Деплой РФ, Полевое Железо и Коммерческое Ядро `Horizon v3 ROI` (`W27 → W37`)

> **Навигация:** [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) | **Тома:** [`08A (W01–W14)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) · [`08B (W15–W26)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) · **08C (`W27–W37`)** · [`08D (W38–W42)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08D_RELEASE_WAVES_ECHELON_7_HORIZON_V4_ECOSYSTEM.md)

---

## ЭШЕЛОН V — Боевой Деплой РФ, Подписанный `.exe` / `.apk` и Полевое Железо (`W27–W30`)

### `W27` · `DB-07 + Electron Service`: `DiskSpaceSentinel`, Служба `DenteClinicServerSvc` и Распил `electron/` Монолитов
1. **Физическая проблема в реальной клинике (`MINE-16`, `DB-07`):**
   - Когда клиника импортирует 400–500 КЛКТ-томов (по ~300 МБ каждый = ~150 ГБ), диск `C:` на локальном `.exe` заполняется до отказа. При `0` свободных байт PostgreSQL 18 не может записать WAL-сегмент, падает в **`PANIC`**, и база всей клиники останавливается посреди рабочего дня.
   - При перезагрузке Windows после ночного обновления главный ПК клиники (`server_host`) остаётся на экране входа в систему. Если DENTE запущен как пользовательский Electron-процесс, в 08:30 утра ни один кабинет не может открыть CRM, пока администратор не подойдёт к серверу и не введёт пароль Windows.
   - После обновления Windows 10/11 сбрасывает сетевой профиль Ethernet/Wi-Fi из `Private` в `Public`, из-за чего правила Firewall `DENTE-CRM-*` перестают пропускать соседние кабинеты, а файлы `electron/src/embeddedServerSupervisor.cjs` (`1 116L`) и `imagingExchangeProtocols.cjs` (`933L`) уже раздулись сверх нормы.
2. **Точный скоуп файлов:** `electron/src/embeddedServerSupervisor.cjs` (`1 116L`), `electron/src/imagingExchangeProtocols.cjs` (`933L`), `electron/src/pg18ProcessManager.cjs`, новый `electron/src/diskSpaceSentinel.cjs`, новый `electron/src/windowsServiceManager.cjs`, `electron/src/ipcHandlers.cjs`, `electron/src/__tests__/diskSpaceSentinel.test.ts`.
3. **Инженерный контракт:**
   - **`DiskSpaceSentinel`:** периодическая проверка `fs.promises.statfs(dataDir)` каждые 5 минут (`.unref()`): `< 15 GiB` → статус `warn` (мягкий баннер владельцу), `< 5 GiB` → статус `critical` (`507 InsufficientStorageDiskGuard` на новые тяжелые DICOM/STL импорты и локальные копии `DENTETB2`, при этом **касса, приёмы и PG18 WAL не блокируются!**), `< 2 GiB` → `emergency` (авто-очистка временного кэша `scratch/` / `.trash/` / старых логов >7 дней). Экспозиция через `GET /api/system/disk-health` и IPC `dente:disk-health`.
   - **Служба Windows (`DenteClinicServerSvc`):** для роли `server_host` разделение `Session 0` (фоновая служба запускает `PG18 + Fastify API + DICOM SCP` до входа пользователя!) и обычного GUI-окна Electron, плюс периодическая проверка сетевого профиля Firewall `Public → Private`.
   - **Декомпозиция:** вынести логику `MemoryTier`/`ResourceGovernor`/`DiskSpaceSentinel` из `embeddedServerSupervisor.cjs` (`1 116L → <= 450L`) и парсеры из `imagingExchangeProtocols.cjs` (`933L → <= 450L`).
4. **DoD и тесты:** `diskSpaceSentinel.test.ts` (DI `statfsFn` по всем 4 порогам) + `desktopSupervisorRecovery.test.ts` (`PASS`), `npm run check:encoding`, `node scripts/check-staged-safety.mjs`.

---

### `W28` · Производственная Инфраструктура РФ (`IaC`: Selectel / Yandex Cloud, `<= 25 000 ₽/мес`, 6 Доменов)
1. **Бизнес-задача:** Поднять воспроизводимую инфраструктуру в РФ (`152-ФЗ` УЗ-2/УЗ-3), которая стоит **`~21 500 ₽/мес`** на первые 50 клиник, масштабируется в `Cell-Shards` (`P1`) и строго разделяет Zero-PHI Control Plane и PHI-данные пациентов (`MINE-02`).
2. **Точный скоуп файлов:** `infra/terraform/**` (или `infra/docker-compose.prod.yml`), `infra/caddy/Caddyfile`, `infra/coredns/Corefile`, `infra/pg/pgbouncer.ini`, `infra/backup/walg-s3-sync.sh`, `apps/website/`, `apps/cloud-relay/`.
3. **Инженерный контракт:**
   - **Узел 1 (`Edge + Control Plane`, 4 vCPU / 8 ГБ, `0 PHI at rest`):** `Caddy` (auto TLS + `flush_interval -1` для SSE/WS), `apps/website` (`dentecrm.ru`), `apps/cloud-relay` (`relay.dentecrm.ru` + `Sealed AI Gateway Relay` + `ModelManifestV2` CDN), `dente_control_plane` PG18, `CoreDNS` (`*.lan.dentecrm.ru` для Plex-Direct LAN HTTPS `MINE-14` с ACME DNS-01).
   - **Узел 2 (`Cell #1 Cloud SaaS`, 4–8 vCPU / 16 ГБ, приватная VPC):** `PostgreSQL 18` (`FORCE RLS`), `PgBouncer` (transaction mode), `Valkey`, `apps/api` (2 воркера) + изолированный `demo.dentecrm.ru` (сброс каждые 2 часа, `<= 500 ₽/день` LLM cap).
   - **Бэкапы 3-2-1:** 2 бакета в Selectel/YC S3 (`dente-releases-public` для `.exe`/`.apk`/STT-весов и `dente-backups-encrypted` для `DENTETB2` и WAL-G с репликацией в 2-й ДЦ РФ).
4. **DoD и проверки:** Живой smoke всех 6 доменов (`dentecrm.ru`, `app.`, `demo.`, `relay.`, `releases.`, `*.lan.`), тест восстановления `DENTETB2` с нуля на чистом инстансе.

---

### `W29` · Release Supply Chain: EV-Подписанный `.exe`, Canary Rollout и RuStore `.apk` (`MINE-13 / MINE-32`)
1. **Проблема:** Неподписанный EV-сертификатом `.exe` блокируется красным экраном Windows SmartScreen (`MINE-32`), отпугивая ~60% клиник на установке; загрузка обновлений с GitHub ломается при замедлении/блокировке РКН (`MINE-13`).
2. **Точный скоуп файлов:** `electron/electron-builder.json`, `.github/workflows/release-desktop.yml`, `.github/workflows/release-android.yml`, `android/app/build.gradle`, `apps/cloud-relay` / `dente_control_plane` (Canary release manifest).
3. **Инженерный контракт:**
   - Сборочный пайплайн запускает `typecheck = 0`, `check:migration-drift = 0`, `check:model-licenses = 0`, `check:med-device-redlines = 0`, `openapi:generate --check = 0`.
   - Подпись NSIS/WiX установщика EV Code Signing сертификатом, публикация в `releases.dentecrm.ru` (Selectel S3) с `sha512` и Ed25519 подписью, канареечная раздача `Ring 0 → 1% → 10% → 100%` через `zeroBrickFleetGuard.cjs` (`slot_a` / `slot_b`).
   - Release Android `.apk` (`<= 12 МБ`) с keystore и `RuStore Push SDK` (primary) + `FCM` (fallback) для публикации в RuStore.
4. **DoD:** Установка `.exe` на чистой Windows 10/11 без SmartScreen-предупреждений, тест автоапдейта и принудительного отката `slot_b → slot_a`.

---

### `W30` · Полевой HIL-Полигон, Юридика РФ и Первые 5 Живых Клиник (`PILOT-0 EXIT`)
1. **Цель:** Снять «синдром лабораторного кода» и пройти реальную проверку физическим железом, законом РФ и живыми врачами до начала массового маркетинга.
2. **Обязательный чеклист `W30`:**
   - **HIL-полигон («Картофельный ноутбук + Суббота»):** физический прогон `.exe` на `4 ГБ RAM / 5400 RPM HDD / Win 10 Home` с реальным USB АТОЛ (смена COM-порта, просроченная 24ч смена, сага оплаты), реальным POS-терминалом Сбер/СБП, реальной флешкой КЛКТ (`> 400` срезов Vatech/Planmeca) и реальным iPhone Safari (QR фотомост).
   - **Юридический щит (`MINE-23`):** проверка ФИПС по 42/44 классу МКТУ + заявка на ТЗ `DENTE`, уведомление РКН, подача пакета в **Единый реестр российского ПО Минцифры** (НДС `0%`), публикация Оферты и Поручения ПДн (`152-ФЗ ч. 3 ст. 6`) в `dente_control_plane.legal_dpa_acceptances`.
   - **5 пилотных клиник (2 соло-врача + 3 клиники 3–6 кресел):** миграция баз через `Omni-Migrator 2.0`, 14–30 дней боевой работы с замером `Time-to-First-Receipt <= 15 мин` и ежедневным разбором логов.

---

## ЭШЕЛОН VI — Коммерческий Рост `Horizon v3 ROI` (`W31–W37`)

### `W31` · `HYB-05`: Retention `sync_change_log`, `lz4` TOAST и Cold Media Offload (`DDL 0344`)
1. **Опора:** [`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md) (пробелы `G-07/G-08`).
2. **DDL `0344_hyb05_sync_retention_lz4_and_cold_media.sql`:**
   - Водяные знаки устройств `sync_device_watermarks` + квартальное партиционирование / автоочистка `sync_change_log`, `sync_idempotency_records` и `communication_outbox` (`DB-04` — защита HDD от раздувания на 20–30 ГБ!).
   - `ALTER TABLE ... SET (COMPRESSION lz4)` для длинных JSON/текстовых полей аудита и протоколов.
   - Поля `cold_offloaded_at`, `cold_storage_key`, `scout_preview_key` на таблицах медиа/DICOM.
3. **Сервис и UI:** Ночной `TableRetentionSweeper` + `ColdMediaOffloadWorker` под `HddIoSemaphore(1)` (уносит старые КТ/фото в Selectel S3, оставляя лёгкое превью и 1-клик прозрачное дотягивание при открытии врачом).
4. **DoD:** `check:migration-drift = 0`, PG18 тесты retention (не удаляет записи, пока хотя бы одно активное устройство отстаёт по watermark!), тесты Cold Offload/Restore.

---

### `W32` · `MA-3`: Зональная Фоновая Музыка Клиники, Дакинг и `Mic-Lock` (`DDL 0346`)
1. **Опора:** [`AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md) (ядро `MA-1/2` `HTTP 206` стриминга уже в `HEAD`!).
2. **DDL `0346_ambient_music_zones_and_playlists.sql`:** `ambient_music_playlists`, `ambient_music_tracks`, `workstation_audio_zone_configs` (все `ENABLE + FORCE RLS`, `dente_rls_tester`).
3. **Контракт Бэкенда и Клиента:**
   - Роуты `POST /api/audio/tracks` (потоковая загрузка + пережатие в `-18 LUFS` MP3/Opus вне TX), `POST /api/audio/zone-command` (play/pause/volume/next по зоне `lounge | reception | cabinet_N`).
   - Автоматический **дакинг (`-14 dB`)** при вызове пациента на табло холла или входящем звонке телефонии, и **`Mic-Lock`** (мгновенная пауза музыки в кабинете при старте голосовой диктовки `useUnifiedDictation.ts`).
   - Спокойный UI в Настройках и `WaitingLoungeSignage` (0 дев-понта, `UI Toolkit 2.0`).
4. **DoD:** `check:migration-drift = 0`, `openapi:generate --check = 0`, тест `Mic-Lock` + 4-State PNG `flash`-критик `ACCEPT`.

---

### `W33` · `O1–O2`: Живая Нервная Система Кресла + Юнит-Экономика `₽/кресло-час` и 60д Cashflow (`DDL 0336..0337`)
1. **Опора:** [`CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md). Разбить на **`W33A` (Backend `0336..0337`)** и **`W33B` (Frontend)**.
2. **DDL `0336` (`O1`):** `chair_live_states`, `chair_intercom_signals`, `appointment_delay_ripples`, поля `appointments.{actual_started_at,actual_ended_at,delay_notified_at}`.
3. **DDL `0337` (`O2`):** расширение `visit_unit_economics` (`allocated_overhead_kopecks`, `true_net_profit_kopecks`, `net_profit_per_chair_hour_kopecks`), `clinic_fixed_cost_allocations`, `cashflow_scheduled_obligations`, `supplier_pricebook_quotes` (`FORCE RLS`, `*Kopecks BIGINT`).
4. **Клинико-бизнесовая логика:**
   - Врач в кресле в 1 тап (или голосом) вызывает ассистента/рентген (`chair_intercom_signals`); при задержке приёма `> 15 мин` ресепшен и следующий пациент получают предупреждение `Delay Ripple`.
   - Аллокация аренды/ФОТ/коммуналки клиники по минутам кресла даёт владельцу реальную маржу **`₽/кресло-час`** (у какого врача 200к оборота дают убыток из-за дорогих материалов/переделок!) + **`60-дневный платёжный календарь (Cashflow)`** против кассовых разрывов.
5. **DoD:** `0px` шума в `solo_doctor` (`8n`), `0` float `/ 100`, `check:migration-drift = 0`, PG18 + UI тесты, 4-State PNG `ACCEPT`.

---

### `W34` · `O3–O6`: Off-Peak Yield, Радар Ухода Врача, Семейный Паспорт Улыбки и Локальный Ковчег (`DDL 0338..0339`)
1. **DDL `0338` (`O3 + O4`):** `off_peak_yield_rules`, `off_peak_yield_applications`, `doctor_retention_drift_snapshots`.
2. **DDL `0339` (`O5 + O6`):** `pediatric_eruption_milestones`, `chief_doctor_morning_briefs`, `communication_channel_failover_policies`, `local_ark_outage_sessions`.
3. **Контракты:**
   - `O3` заполняет пустые дневные окна со скидкой, жёстко блокируя прайм-тайм (`HARD_PROTECT_PRIME_TIME`) и не пробивая пол маржи (`Margin Floor`).
   - `O4` отслеживает ранние сигналы выгорания/ухода ведущего врача (снижение загрузки/возврата пациентов), сцеплено с `0324 SEC-6` DLP (`0px` в `solo_doctor`).
   - `O5` — календарь прорезывания зубов и Семейный Паспорт Улыбки в PWA (с жёстким барьером **`15 лет`** `323-ФЗ`!).
   - `O6` — 3-минутный утренний бриф главврача и кнопка «Локальный Ковчег» при массовых блокировках РКН.
4. **DoD:** `check:migration-drift = 0`, 6Г-тесты барьеров `15 лет` / `Margin Floor`, 4-State PNG `ACCEPT`.

---

### `W35` · `V3-LAB` (`DDL 0341`) + `V3-FRANCHISE` (`DDL 0342`): Вирусная ЗТЛ-Биржа и Федерация Франшиз
1. **Опора:** [`DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md). Разбить строго на 2 независимые волны:
2. **`W35A` (`V3-LAB`, `DDL 0341` поверх `0318`):** режим организации `dental_lab`, таблицы `lab_b2b_client_clinics`, `lab_production_cases`/`stage_runs`, `lab_technician_rates`/`payroll_entries` (`ст. 138 ТК`), `lab_nesting_disks` (учёт дисков ZrO2), `lab_cad_inspection_reports`, `lab_box_shipments` (Box QR курьера без ПДн + удаление QR после приёмки!), УПД `5.03`. Одна ЗТЛ бесплатно подключает `20–100` стоматологий (вирусный рост `CAC → 0`).
3. **`W35B` (`V3-FRANCHISE`, `DDL 0342` поверх `0317`):** Multi-INN Федерация (без смешивания ПДн/54-ФЗ), `franchise_local_memberships`, `franchise_telemetry_snapshots` (Zero-PHI роялти и 8 KPI лиги), `franchise_inbound_lead_handoffs` (`8-800` + CPA), `cross_org_emr_transfer_packets` (E2E передача ЭМК между юрлицами с проверкой `revoked_at IS NULL`).
4. **DoD:** `check:migration-drift = 0`, `openapi:generate --check = 0`, 0-PHI изоляция в `dente_control_plane`, `0px` в `solo_doctor`, 4-State PNG `ACCEPT`.

---

### `W36` · `P1–P5`: Масштаб `500 → 5 000` Клиник (`Cell-Shards`, `DENTE Academy`, `Chaos SRE`, `Embedded Fintech`, `DDL 0343`)
1. **Опора:** [`PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md). Разбить на 3 подволны:
   - **`W36A` (`P1–P2` Infra Scale):** полная совместимость с `PgBouncer` transaction mode (`SET LOCAL` таймаутов в `rls.ts`), замена `PG LISTEN` на `Valkey Streams/PubSub` в облачном кластере (`websocketBroker.ts`), WFQ-очереди `dente:wfq:*` против Noisy Neighbor в `TaskQueueService.ts`, таблицы `cell_shards` / `tenant_cell_directory` в `dente_control_plane` и `Live Tenant Cell Migration < 30с`.
   - **`W36B` (`P3–P4` Academy & SRE):** `DDL 0343` (`academy_simulation_attempts`, `academy_certifications`, `self_heal_runs`) — 5 интерактивных кейсов обучения персонала `< 3 ₽` поверх `Training Sandbox` + 12-пробный Zero-Touch Self-Heal + `npm run chaos-inquisition`.
   - **`W36C` (`P5` Embedded Fintech):** `clinic_fintech_enrollments`, `patient_installment_applications`, `clinic_comms_wallet_ledger` (под `advisory_lock`) с `0px` рекламного шума на экране врача.
2. **DoD:** `check:migration-drift = 0`, нагрузочный тест 500 тенантов без просадки `p95`, `chaos-inquisition = PASS`.

---

### `W37` · `I3–I5`: Глобальная Экспансия — **`KZ за 30 дней`**, затем `UZ / MENA / EU` (`DDL 0345 INTL-01`)
1. **Опора:** [`GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md) + `05_DEEP_SLIPPERY_EDGES` (`I18N-01..12`) + `06_...` (Контракт `P0-6`).
2. **Подволна `W37A` (`I3-KZ` — первый экспорт):**
   - `DDL 0345`: `organizations.{country_code,default_locale,tooth_notation,name_order_style,date_format_style,time_format_style}`, `organization_tax_identities`, `service_catalog_coding_mappings`, колонка `i18n_json JSONB` на справочниках (`service_catalog_items`, `clinical_protocol_templates`, `message_templates`, `document_templates`), `patients.search_folded_text` + `ICU Collation`.
   - Адаптер `CountryCompliancePack("KZ")`: валидация `ИИН/БИН`, интеграция `Webkassa` / `ОФД Казахтелеком`, `Kaspi Pay / Kaspi QR`, скрытие РФ-вкладок (ЕГИСЗ/МДЛП/КНД-1151156) в `0px`, 100% перевод пациент-фейсинга + 5 экранов Первого Дня на `kk`/`en`, кнопка 1-клик перевода прайса в `i18n_json`.
3. **Подволна `W37B` (`I4–I5` MENA/EU/US):** адаптеры `ZATCA Phase 2` (ОАЭ/КСА), `MinorUnits=3` (`KWD/BHD`) + двухвалютный расчёт (`fx_rate_micros` для стомат-туризма), `GDPR` крипто-шредирование (`legal_hold_archived` при сохранении 10-летнего медархива), `HIPAA` Read Audit, `HL7 FHIR R4` / `ADA CDT` / `GOZ`.
4. **DoD:** Сквозной E2E-кейс «Астана: врач в `ru`, смета пациенту в `kk`, чек `Webkassa`, оплата `Kaspi QR`» + RTL проверка `ar` (`LTR Island` одонтограммы).
