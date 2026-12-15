# `07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md` — Zero-Guessing Task Cards (`H-65 .. H-68`, перенумеровано с `H-47..H-52` против коллизии с `07`)

> **Анти-коллизия (`MINE-47`, `2026-12-15`):** Исторические номера `H-47..H-52` в этом файле конфликтовали с `07_HYDROGEN_READY_TASK_CARDS.md` (`08P` КТ/Задачи, Одонтограмма 3.0, `MINE-42`, `FE-01`, `S3 proofs`).
> - Старые `07B H-49` (унификация `indexedDB.open()`) и `07B H-50` (единый HTTPS `:4443` + Local Root CA) **✅ УЖЕ ЗАКРЫТЫ** в `origin/main` как **`H-62`** (`acfec3fdcf`) и **`H-61`** (`fb47388487`) + `H-59` (на диске).
> - Оставшиеся 4 открытые карточки перенумерованы в канонический диапазон **`H-65 .. H-68`**.
> **Базовая архитектура:** [`08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md`](./08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md), [`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](./HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md)

---

## H-65 *(бывш. 07B H-47)* · ✅ DONE — Cold Media Offload Worker, Tier-1 Scout Fallback & Archive UI Wiring (`migration_media_backfill_queue`)

- **Приоритет:** P1 (`HYB-GAP-6`)
- **Предусловия:** Таблица `migration_media_backfill_queue` (`DDL 0345`) развёрнута с `FORCE RLS` и индексами `(state, next_retry_at)`.
- **Точный скоуп файлов:**
  - `apps/api/src/services/imaging/coldMediaOffloadWorker.ts` (новый)
  - `apps/api/src/services/imaging/mediaVaultService.ts` (интеграция постановки в очередь + чтение скаута `<= 1 МБ` при холодном оригинале)
  - `apps/api/src/routes/imaging/**` (endpoint статуса бэкфилла и on-demand регенерации скаута/гидратации оригинала)
  - `apps/api/src/tests/coldMediaOffload6G.test.ts` (новый 6G PG18 тест)
- **Техконтракт:**
  1. При архивации КЛКТ/ОПТГ старше настраиваемого порога (по умолчанию 90 дней) оригинал выгружается во внешний том / S3-хранилище, в `migration_media_backfill_queue` пишется зашифрованный URL (`external_url_encrypted`), `sha256` и `state = 'archived'`, а на локальном диске сохраняется скаут-превью `<= 1 МБ`.
  2. Воркер обрабатывает батчи с keyset-выборкой и `FOR UPDATE SKIP LOCKED`, проверяет `sha256` после скачивания, использует экспоненциальный backoff (`attempts`, `next_retry_at`), и не держит открытую PG-транзакцию на сетевом скачивании файла (`fetch`/S3 строго вне `tx`).
  3. Запрещён `readFileSync` на DICOM/ZIP > 10 МБ — строго стриминг (`pipeline`).
- **6G Acceptance & DoD:**
  - Тест с `DENTE_STRICT_TENANT_DB_TRAP=1` доказывает: (a) постановку в `migration_media_backfill_queue`, (b) скачивание по mock-объекту с верификацией `sha256` и отказом при подмене хэша, (c) backoff при `503` и изоляцию чужого тенанта под `FORCE RLS`.
  - `npm run typecheck -w @dental/api = 0`, `check:backend-rot = 0`, `check:doors = 0`.

---

## H-66 *(бывш. 07B H-48)* · ⏳ OPEN — OPFS + SQLite-WASM Локальный Индекс на 50 000+ Пациентов и 10 000+ Услуг

- **Приоритет:** P1 (Low-Spec Perf + Large Clinic Scale)
- **Точный скоуп файлов:**
  - `apps/web/src/services/offline/sqliteWasm/sqliteSearchEngine.ts` (новый)
  - `apps/web/src/services/offline/sqliteWasm/sqliteWorker.ts` (новый WebWorker поверх OPFS / fallback IDB)
  - `apps/web/src/services/offline/storage/idbCatalogsCache.ts` и `apps/web/src/services/offline/storage/idbClinicalCache.ts` (роутинг поиска на SQLite-WASM при `recordsCount >= 2000`)
  - `apps/web/src/services/offline/__tests__/sqliteWasm50kBench6G.test.ts` (новый)
- **Техконтракт:**
  1. Загрузка таблицы `patients` и `service_catalog_items` из `/api/sync/pull?sinceSeq=...` инкрементально проливается в SQLite-WASM (OPFS `AccessHandle` в WebWorker, с автоматическим graceful fallback в in-memory / IDB на Safari Private или без COOP/COEP).
  2. Полнотекстовый поиск (FTS5 по `fullName`, `phone`, `code804n`, `title`) выполняется на 50 000+ записей за `<= 15 мс` без фризов UI и без `JSON.parse` всего массива в главном потоке.
  3. Все удалённые через `sync_tombstones` записи мгновенно удаляются из SQLite-индекса.
- **6G Acceptance & DoD:**
  - Бенч-тест на 50 000 синтетических карточках пациентов + 10 000 услугах подтверждает поиск `< 20 мс`, инкрементальное удаление по `tombstones` и fallback при отсутствии `FileSystemDirectoryHandle`.
  - Размер бандла не раздувается (динамический `import()` воркера только при инициализации).

---

## ✅ SUPERSEDED BY `H-62` (`acfec3fdcf`) *(бывш. 07B H-49)* — Финальная Унификация Остаточных `indexedDB.open()` в `dente_clinic_outbox_v1`

- **Приоритет:** P1 (`HYB-GAP-5` остаточный хвост)
- **Контекст:** В `W21` унифицирован `OpgModelStorage` (`media_blobs`) и подключён `StorageQuotaGuard` в `persistentStorage.ts`. Остаются 3 остаточных независимых БД.
- **Точный скоуп файлов:**
  - `apps/web/src/lib/apiCache/persistentStorage.ts` + `apps/web/src/lib/apiCache/catalogWarmup.ts` (перевод `dente-catalog-persistent-cache-v1` в `dente_clinic_outbox_v1` -> `CLINICAL_CACHE_STORE_NAME` с миграцией старых записей)
  - `apps/web/src/pwa/patientOfflineStorage.ts` (перевод отдельного `indexedDB.open()` в `PATIENTS_CACHE_STORE_NAME` / `MUTATIONS_STORE_NAME` единого Outbox v5)
  - `apps/web/src/services/voice/offlineDictationSpool.ts` (перевод в `PENDING_SPEECH_CHUNKS_STORE_NAME` / `VOICE_TRANSCRIPTIONS_STORE_NAME`)
  - `apps/web/src/services/offline/__tests__/unifiedIdbSweep6G.test.ts` (новый)
- **Техконтракт:**
  1. Во всём `apps/web/src/**` (кроме тестов и одноразового legacy-мигратора внутри `idbDatabase.ts`) остаётся **ровно 1** точка вызова `indexedDB.open("dente_clinic_outbox_v1", ...)` внутри `idbDatabase.ts`.
  2. `StorageQuotaGuard` (`>= 75%` -> LRU до `60%`) и `navigator.storage.persist()` охватывают 100% кэшей, никогда не затрагивая `PROTECTED_OFFLINE_QUEUE_STORES`.
  3. Безопасная одноразовая миграция при открытии переносит записи из старых БД без потери несинхронизированной диктовки или карточек.
- **6G Acceptance & DoD:**
  - Тест доказывает: старые записи из legacy БД диктовки и справочников читаются после апгрейда, все записи идут в `dente_clinic_outbox_v1`, а `grep`/`rg "indexedDB\.open"` по `apps/web/src` возвращает только `idbDatabase.ts` (и legacy reader миграции).

---

## ✅ SUPERSEDED BY `H-61` (`fb47388487`) + `H-59` *(бывш. 07B H-50)* — Единый HTTPS Origin `:4443` + Local Root CA + Запрет Локального PG на `client_workstation` (`HYB-GAP-3`)

- **Приоритет:** P0 (`HYB-01`)
- **Точный скоуп файлов:**
  - `electron/src/workstationIdentityBridge.cjs`
  - `electron/src/managedProcessLifecycle.cjs`
  - `electron/src/supervisorRuntimeHelpers.cjs`
  - `electron/src/lanTlsAndDiscovery.cjs`
  - `electron/src/lanBeaconDesktopBridge.cjs`
  - `electron/tests/workstationModeAndTlsOrigin6G.test.cjs` (новый)
- **Техконтракт:**
  1. Устранить рассинхрон портов `:4100` vs `:4443`: на LAN / Electron-контуре клиентский UI всегда обращается к единому HTTPS Origin `https://dente.local:4443` / `https://*.lan.dentecrm.ru:4443`, чтобы смена DHCP IP на сервере не обнуляла браузерный `IndexedDB Outbox` и не блокировала `getUserMedia`.
  2. При роли `client_workstation` категорически запрещён запуск встроенного PostgreSQL 18 (`pg18ProcessManager`) и локального write-API — разрешён только `dente-hw-agent` (ККТ/визиограф/сканер штрихкодов на `127.0.0.1`) и прокси к `server_host`.
  3. Автоматическое обновление SAN-сертификата от Local Root CA при смене подсети/IP `< 50 мс` без переустановки сертификата на iPad/Android.
- **6G Acceptance & DoD:**
  - Тест конфигурации Electron подтверждает: (a) в режиме `client_workstation` PG18 не стартует даже при пустом `remote_api_host` (показывается `PreLoginTopologyStep`), (b) LAN-сервер слушает TLS `:4443`, (c) `Origin` клиентов остаётся неизменным при смене IPv4-адреса.

---

## H-67 *(бывш. 07B H-51)* · ⏳ OPEN — Electron Демоны `Warm LAN Standby` & `Branch Cache Node` + TTL-очистка `sync_change_log`

- **Приоритет:** P1 (`HYB-GAP-4` + `HYB-GAP-6`)
- **Точный скоуп файлов:**
  - `electron/src/daemons/warmLanStandbyDaemon.cjs` (новый)
  - `electron/src/daemons/branchCacheNodeDaemon.cjs` (новый)
  - `apps/api/src/services/sync/syncWatermarkMaintenanceService.ts` (новый: очистка `sync_change_log` / `sync_idempotency_records` строго по минимуму `sync_device_watermarks.last_synced_seq_id` и `>= 7` дней)
  - `apps/api/src/services/daemons/daemonScheduler.ts` (подключение `syncWatermarkMaintenanceService`)
  - `apps/api/src/tests/syncWatermarkPruning6G.test.ts` (новый PG18 6G тест)
- **Техконтракт:**
  1. `Warm LAN Standby` (ПК-2 клиники) по расписанию тянет подписанный слепок `DENTETB2` + инкремент `DENTEMV1` с `server_host`; в случае гибели ПК-1 перевод в Master выполняется через `/api/network/lan-standby/promote`.
  2. `Branch Cache Node` (филиальный `.exe`) реплицирует `sync_change_log` через `sinceSeq` и следит за сроком `0334` эскроу-лизингов филиала.
  3. `syncWatermarkMaintenanceService` использует композитный индекс `sync_change_log_org_seq_idx` / `sync_idempotency_org_expires_idx` из `DDL 0345`: удаляет только записи с `seq_id <= MIN(active device watermarks)` и старше `TTL`, гарантируя, что ни один активный планшет не потеряет дельты.
- **6G Acceptance & DoD:**
  - PG18 6G тест доказывает: при наличии устройства с `last_synced_seq_id = 50` и устройства с `120`, очистка удаляет не выше `50` (а при устаревшем offline >30 дней устройстве не затрагивает активный хвост и маркирует устройство на `full snapshot`), с соблюдением `FORCE RLS`.

---

## H-68 *(бывш. 07B H-52)* · ⏳ OPEN — Multi-Platform Network Chaos & Reconnect E2E Suite (Desktop Chrome + Mobile 390px + Android APK WebView)

- **Приоритет:** P1 (Релизный DoD)
- **Точный скоуп файлов:**
  - `apps/web/tests/e2e/omniOfflineReconnect.spec.ts` (новый Playwright E2E)
  - `apps/api/src/tests/syncMultinodeChaos6G.test.ts` (новый PG18 многоклиентский тест гонок: 2 врача + регистратура)
- **Техконтракт (Real Server `:4100` + Vite `:5173` + Real PG18):**
  1. **Сценарий 1 (Полная автономная цепочка в браузере/мобайле `390x844`):** переход `page.context().setOffline(true)` -> создание пациента (`tmp_*`), приём/дневник 043/у, отметка зуба 36 в одонтограмме, черновик счёта -> `page.reload()` в офлайне (проверка сохранения в IDB, нулевой потери текста и 0px `console.error`) -> `setOffline(false)` -> автодренаж `SyncEngine.syncBidirectional` -> проверка в PG18 через API-ответ всех 4 сущностей с реальными UUIDv7 и исчезновения плашки `Офлайн`.
  2. **Сценарий 2 (Конфликт + 3-Way Per-Tooth Merge):** клиент А меняет зуб `36` (`O`), клиент Б офлайн меняет зуб `36` (`M`) и зуб `16`, при выходе в онлайн объединяются обе поверхности зуба `36` и сохраняется зуб `16`, история пишется в `tooth_state_history`.
  3. **Сценарий 3 (409 Коллизия слота + Мягкое удаление):** попытка занять занятый слот уходит в `quarantined` (не `clear()`), а удаление связанной с визитом услуги отклоняется без потери данных.
- **6G Acceptance & DoD:**
  - Зелёный прогон Playwright (`1440x900` Light/Dark + `390x844` Light/Dark), 0 `console.error` / `pageerror`, визуальный осмотр 4-State PNG, зелёный прогон `syncMultinodeChaos6G.test.ts` под `DENTE_STRICT_TENANT_DB_TRAP=1`.

---

## H-69 (`W68`) · ⏳ OPEN — Явный Серверный DI-Контейнер (`createDenteApiContainer`) + Ноль `NODE_ENV`-Сирот в `routes/`

- **Приоритет:** P1 (`08F Ч.5`, Мандат `8br`; `0` DDL)
- **Зависимости:** ПОСЛЕ сдачи `H-57B` и `H-57D1` / `H-65` (чтобы не конфликтовать с роутами).
- **Точный скоуп файлов:**
  - `apps/api/src/di/createApiContainer.ts` (новый типизированный composition root)
  - `apps/api/src/serverModules/index.ts`, `apps/api/src/serverModules/routeRegistrar.ts`, `apps/api/src/serverModules/types.ts`
  - Пилотный перевод доменных фабрик с наибольшим числом синглтонов/`test-env-sniff` (`publicBooking`, `telegramBotLoyalty`, `periodontogram`, `billing`/`kkt`, `ai`, `medlegal`)
  - 6Г-тест `apps/api/src/tests/diContainerAndHooksIsolation6G.test.ts`
- **Техконтракт (`08F §5.2`):**
  1. Все глобальные/тестовые зависимости (`db`, `clock`, `eventBus`, `kktPrinter`, `aiGateway`, `dadataAddressClient`, `allowSyntheticDemoIds`) собираются в явном `DenteApiContainer` в `createDenteApiApp()` и передаются в `registerAllRoutes(app, container)`.
  2. Скрытые модульные синглтоны/безразмерные `Map` мигрируются в `container` + `container.dispose()` на `app.onClose`; `NODE_ENV === "test"` ветки внутри прод-роутов заменяются на DI-опции контейнера.
  3. Проверить через `codebase-memory trace_path` отсутствие утечки root-хуков между плагинами (`app.register`).
- **6G Acceptance & DoD:** `api tsc = 0`, `check:backend-rot = 0`, `check:route-callers --live` без новых сирот, зелёный `diContainerAndHooksIsolation6G.test.ts` + перезапуск OpenAPI.

---

## H-70 (`W69`) · ⏳ OPEN — Единый URL/Deep-Link Кодек + Типизированный Навигатор + `AddressDto` / `<ClinicAddressField />`

- **Приоритет:** P1 (`08F Ч.5`, Мандат `8br`; `0` DDL)
- **Зависимости:** ПОСЛЕ `H-49` и `H-57D1` (`routeResolver.ts` / `modalOrchestratorStore.ts`).
- **Точный скоуп файлов:**
  - `packages/shared/src/addresses/addressContracts.ts` (новый SSOT-контракт `AddressDto`, форматтеры РФ/KZ/UZ и Zod-схемы)
  - `apps/web/src/router/routeResolver.ts`, `apps/web/src/store/modalOrchestratorStore.ts`, `apps/web/src/router/clinicNavigation.ts` (единый парсер/сериализатор + `useClinicNavigator`)
  - `apps/web/src/components/ui/ClinicAddressField.tsx`, `PatientCardModal`, `DocumentsStudioModal`, `OverviewNextAppointmentActions.tsx`, `patientCabinetAppointments.ts`, `ClinicSettings` (адрес и координаты филиала)
  - 6Г-тесты: `apps/web/src/router/__tests__/routeResolver.test.ts`, `apps/web/src/components/portal/__tests__/patientCabinetCalendarExport.test.ts`
- **Техконтракт (`08F §5.3`):**
  1. Убрать дубль `resolveModalSurfaceFromLocation()` из `modalOrchestratorStore.ts`, оперев оба модуля на единый `parseClinicLocation ⇄ serializeClinicLocation`.
  2. Исправить `appViewToPrimaryView`: `"marketing" -> "marketing"` (`#marketing` подсвечивает «Маркетинг»), `"warehouse"` / `"imaging"` / `"settings"` не подменяют друг друга; `clearStudioFromBrowserUrl({ preserveContext: true })` не теряет `patientId`, `visitId`, `toothNumber`, `subTab`.
  3. Вычистить зашитые фейковые адреса (`ул. Долгоруковская, д. 21`, `Невский 140`, `г.Москва ул. Стоматологов`) в прод-коде; адрес пациента запрашивается одной строкой с подсказкой строго при юридических/печатных формах (0 тормоза быстрой записи!), а адрес филиала (`actualAddress`, `howToFindNote`, `lat`/`lon`) сквозно кормит Договор А4, ККТ, КНД и кнопку «Маршрут» + `.ics` в Портале.
- **6G Acceptance & DoD:** `web tsc = 0`, `check:ui-purity = 0`, `routeResolver.test.ts` + `4-State PNG` + `2× flash ACCEPT` (Портал, Пациент, Маркетинг, Настройки адреса).

---

## H-71 (`W70`) · ⏳ OPEN — Сквозная Полировка Всех 9 Остальных Экранов до Планки `08K` и Живые Связи Модулей

- **Приоритет:** P1 (`08E Ч.6`, Мандат `8br`; распиливается по батчам доменов с Disjoint File Scopes: A — Расписание/ЭМК/Планы; B — Касса/ЗП/Документы; C — КЛКТ/Сканнер/ЗТЛ/Склад; D — Аналитика/Маркетинг/Коммуникации/Настройки/Портал)
- **Точный скоуп (по батчам A..D):** файлы из `08E §5.5–5.6` (`ZG-NEON-01..08`) и `08E §6.1` (вкл. `TimelineAttachmentsSection.tsx:33` -> реальный просмотр снимка/3D, `ScannerView`, `CommunicationsView`, `MarketingView`, `CopilotSettingsModal` без дев-жаргона, `DentalLabPhotoReference` без 168B-пустышек и `/radiology/sample_*`, удаление Unsplash-заглушек и оставшихся 16 потребителей `useAppLogicContext`).
- **Техконтракт (`08E §6`):**
  1. Ни один модуль не остаётся визуальным полуфабрикатом или островом: каждый ключевой объект (зуб, снимок, этап плана, счёт, наряд ЗТЛ, претензия ВКК, просевший слот аналитики) имеет живой переход туда и обратно через `useClinicNavigator()`.
  2. Полная ликвидация дев-жаргона, дублей кнопок/пустых заглушек, фейковых цен/ИНН и светлой засветки в Darkroom КЛКТ/Рентген.
- **6G Acceptance & DoD:** по каждому батчу `web tsc = 0`, `check:ui-purity/buttons/css-tokens/react-hooks = 0`, живой `check:ui-xray`, `Tab-by-Tab` 4-State PNG с `2× flash ACCEPT` и показом ключевых экранов Создателю.
