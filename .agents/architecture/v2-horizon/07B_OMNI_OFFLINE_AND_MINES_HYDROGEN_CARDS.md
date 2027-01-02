# `07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md` — Zero-Guessing Task Cards (`H-65 .. H-77`, Omni-Offline, DI/URL/08K & Эшелон XVII)

> **Актуализация `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61`):** в `main` закрыт **`B624` (`ee0f759563`)** (`offlineStorageBridge.ts`, `secureTokenStorageCore.ts`, `shareAndDeepLinkBridge.ts` — `A59-09/31`); открыты `Audit61-RO A61-03/04/06` (`B632`), `A61-19` (`pending_retry`), `A61-20` (`B628`).
>
> **Синхронизация шапки `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44`):** `B438` (`26302e1b09`, `16/16 mut`: `PgOfflineReconcilerStore` замки, `"quarantined"`, `TENANT_ENTITY_ID_COLLISION`, `STANDBY_STATE_CORRUPTED`, `expectedFencingEpoch`, `LIKE ESCAPE` + `orphanCutoff`), `B437` (`60bf0c3d8e`, `12/12 mut`: `syncStreamTransport`, `syncClinicalHandlers`/`syncAdministrativeHandlers`, ждёт `4-State PNG` для `8` ф.), `B436` (`7459eb43dd`, `26/26 mut`: `VoiceOfflineQueue` `wavBlob`/`pcmChunks` + fail-closed `orgId`). Открыто: `H-70` (`Audit23`: `routeResolver.ts` теряет `#patients/<uuid>/finance` и `STUDIO_QUERY_FLAGS`; `#marketing ≠ analytics` чисто), `syncAdminRouteHandlers.ts:112`, `requiresFullSnapshot` в `syncStreamTransport.ts`, `expectedFencingEpoch` (`B444`), **`MainActivity.java:1-13` без TLS-пиннинга vs `H-61 DONE` (`Audit23 F-05`)**, `Audit22` (`0` `autoCreateDraftIfNotFound: true` в прод `dicom/`+`imaging/` — `[ПРОВЕРЕНО: ЧИСТО]`).
> *Предыдущая синхронизация шапки `2026-12-29 22:18Z` (`HEAD = d7f513ded5`):* актуальная вершина **`DDL 0364 APPLIED`** (next free `0365`, прежняя запись `DDL 0359` устарела); по актуальному статусу `onDeviceStt` vs `DEFAULT_RELAY_STT_PACKAGES` (`0/13`), `D-08` (`domainStoresBridge.ts` живой мост `82c103c3a6`) и открытым карточкам см. [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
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

---

# Эшелон XVII — «Правда, Целостность и Приёмка» (`W71–W76`, `H-72..H-77`, `0` DDL)

> **Основание:** [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) §2.1, [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) (`ROT-022`, `ROT-023`, `ROT-027`, `ROT-029`, `ROT-030`, `ROT-032`, `ROT-033`) и [`.agents/rules/MANDATE.md`](../../rules/MANDATE.md) §4. Все 6 карточек ниже имеют **`0` DDL** и проверяются живыми гейтами без ручной амнезии.

---

## H-72 (`W71`) · 🔄 IN PROGRESS *(в worktree `ingestPipeline.ts:153,326` уже `false`, ждёт `--only` коммита L1)* — Hotfix `MANDATE §4`: Запрет Автосоздания Пациентов-Дублей при Фоновом Инжесте КТ/РГ (`autoCreateDraftIfNotFound = false`)

- **Приоритет:** P1 (первой в Эшелоне XVII, до любых DDL; закрывает `ROT-032`; НЕ ждёт `DDL 0372` / `H-47`)
- **Точный скоуп (все 6 реальных точек DICOM-инжеста + тест):**
  - `apps/api/src/services/dicom/crawler/ingestPipeline.ts` (`L153, L326` — было `true`, перевести в `false`)
  - `apps/api/src/services/dicom/dicomPatientAutoBinder.ts` (`L43, L77, L206, L272, L283` — дефолт строго `= false`)
  - `apps/api/src/services/dicom/ingest/studyIngestCore.ts` (`L87, L375, L381, L708, L714` — дефолт строго `?? false` / `= false`)
  - `apps/api/src/services/dicom/vatechDirectBridgeService.ts` (`L425, L480, L494` — строго `autoCreateDraftIfNotFound: false`)
  - `apps/api/src/services/dicom/cstoreScp/scpServerEngine.ts` (`L79, L83, L668` — строго `readonly autoCreateDraftIfNotFound: false`)
  - `apps/api/src/services/dicom/externalCtMediaService.ts` (`L646` — строго `autoCreateDraftIfNotFound: false`)
  - *(Для справки: `apps/api/src/migration/imagingMigrationPipeline.ts:460` уже использует `autoCreateDraftIfNotFound: false`.)*
  - Тест: `apps/api/src/tests/dicom/dicomNoAutoDraftPatients.test.ts` (и обновление устаревших ожиданий в `cstoreScpIngest.test.ts` / `picassoIngestStress.test.ts`, где передаётся явный флаг)
- **Техконтракт (`MANDATE.md` §4):**
  1. Ни один фоновый канал авто-подхвата (Watch Folder crawler, C-STORE SCP, Vatech Direct Bridge, External CT Media, Study Ingest Core) не имеет права молча создавать чернового пациента-дубля в `patients` при несовпадении ФИО/ДР.
  2. Снимок без совпавшего пациента НЕ теряется: сохраняется в `imaging_studies` со статусом непривязанного (`unassigned` / `needs_review`) до последующего внедрения `unmatched_imaging_inbox` в `DDL 0372` (`H-47`).
  3. Явное `autoCreateDraftIfNotFound: true` допустимо только при ручной интерактивной команде оператора или в изолированных тестовых фикстурах, никогда как дефолт.
- **6G Acceptance & DoD:**
  - `node --max-old-space-size=2048 --test-timeout=10000 --import tsx --test apps/api/src/tests/dicom/dicomNoAutoDraftPatients.test.ts` = **`PASS`** (мутационная проверка: входящий DICOM без совпавшего пациента → `0` новых строк в `patients`, исследование сохранено в `imaging_studies`).
  - `npm run typecheck -w @dental/api = 0`, `npm run check:backend-rot = 0`, `ROT-032` → `✅ FIXED`.

---

## H-73 (`W72`) · ⏳ OPEN — Гигиена Worktree (`363 → 0`), S3-Манифест `neon-ui-audit` (`77` PNG) и Разбор Конфликтных Файлов

- **Приоритет:** P0 гигиена (выполняется Single-Writer L1 строго после остановки активных параллельных сессий; закрывает `ROT-016`)
- **Точный скоуп файлов:**
  - Инвентаризация всего `git status --porcelain` (на срезе `2026-12-20`: `363` пути — `265 M` + `98 ??`, включая `apps/web/src/**`, `apps/api/src/**`)
  - `docs/proofs/neon-ui-audit/` (`77` неотслеженных PNG) → загрузка/манифест через [`scripts/upload-proofs-s3.mjs`](../../../scripts/upload-proofs-s3.mjs) + [`docs/proofs/PROOFS_MANIFEST.json`](../../../docs/proofs/PROOFS_MANIFEST.json) (связка с `H-52`)
  - `sanitary-baseline.json` (проверить происхождение мутации `check:ratchet` без `--no-tighten` и зафиксировать честный baseline)
  - `scripts/check-route-callers.mjs` (проверено: `GET /api/bots/configs` и `POST /api/messengers/test-connection` уже отсутствуют в `KNOWN_DEAD_ROUTES`; контролировать отсутствие новых записей)
- **Техконтракт:**
  1. Составить манифест владельца для каждого пути в worktree; запрещены `git add .` и массовый `git checkout -- .`.
  2. Разложить готовые и проверенные изменения логическими `--only` коммитами на `main` (ветвление запрещено, `8an`), прогоняя `npm run check:diff` и профильные тесты на каждом коммите.
  3. Незавершённые черновики/мусор не коммитить вслепую — либо довести до DoD, либо согласовать снятие с владельцем слота.
- **6G Acceptance & DoD:**
  - `git status --porcelain` возвращает `0` строк.
  - `npm run typecheck` (`0/0/0`), `npm run check:route-callers = EXIT 0`, `npm run check:ready = EXIT 0`, `ROT-016` → `✅ FIXED`.

---

## H-74 (`W73`) · 🔄 IN PROGRESS — Правда Планов, Авто-Сверка Доков (`docsDriftAndMasterCardsGate.test.ts`) и `commit-msg` Гейт Канонических ID

- **Приоритет:** P1 (закрывает `ROT-033`; выполняется параллельно с `W74 / H-75`)
- **Точный скоуп файлов:**
  - `.agents/architecture/v2-horizon/07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md` (дополнение карточек `H-72..H-77`, 0 коллизий с `07`)
  - `.agents/DATABASE.md` (живой срез PG18 + машиночитаемый маркер `DOCS_DRIFT_METRICS`: `105` файлов схем, `324` `pgTable`, `49` enum, `5091` колонка, `333` SQL, вершина `0348`)
  - `.agents/API_ROUTES_CATALOG.md` (живой срез + `DOCS_DRIFT_METRICS`: `1472` маршрутов `/api`, `1416` OpenAPI paths / `1634` ops, `1696` вызовов `routeFactories` в `apps/api/src/routes`)
  - `.agents/FRONTEND_VIEWS_MAP.md` (все `16 AppView` из `apps/web/src/utils/routeUtils.ts:11-28`, `15 PrimaryWorkspaceView`, `0` битых путей `apps/web/src/**`)
  - `apps/api/src/tests/infra/docsDriftScanner.ts` + `apps/api/src/tests/infra/docsDriftAndMasterCardsGate.test.ts` (машинный гейт против дрейфа доков, `H-72..H-77` уникальности и относительных ссылок, DDL-вершины, `schema_files`, `pgTable`, `scripts/check-*.mjs`, `AppView`, существования путей `apps/web/src/**` + негативные фикстуры в `os.tmpdir()`; `0` новых файлов в `scripts/` до разбора бюджета `208/205`)
  - `scripts/hooks/commit-msg` *(на диске пока отсутствует — ожидает освобождения бюджета `scripts/` `208/205`)*: в пару к `scripts/hooks/pre-commit` / `scripts/pre-commit.mjs` требовать канонический ID (`W\d{2}`, `H-\d+`, `ROT-\d+`, `DF-BUG-\d+`), банить голое `Wave N`
- **Техконтракт:**
  1. Каждая метрика в `.agents/DATABASE.md`, `.agents/API_ROUTES_CATALOG.md` и `.agents/FRONTEND_VIEWS_MAP.md` снимается инструментально с живого дерева (никаких ручных оценок по памяти).
  2. Гейт `docsDriftAndMasterCardsGate.test.ts` автоматически валит CI/прогон при: (a) отсутствии любой карточки `H-\d+` из `00_MASTER_EXECUTION_ORDER.md` в `07` ∪ `07B` или дублировании ID, (b) расхождении вершины DDL (`max(apps/api/drizzle/*.sql)`) с `00_MASTER`/`DATABASE.md`, (c) отставании `pgTable` в `DATABASE.md` более чем на `±5`, (d) любом несуществующем пути `apps/web/src/**` или пропущенном `AppView` в `FRONTEND_VIEWS_MAP.md`.
  3. Дополнительно (L1 на посадке): сверить `00_MASTER_EXECUTION_ORDER.md`, `01_EXISTING_PLANS_PROGRESS_AUDIT.md`, `08_RELEASE_MASTERPLAN_42_WAVES.md` и `SYSTEMIC_ROT_RATCHET.md` с `git log` и подключить `commit-msg` хук.
- **6G Acceptance & DoD:**
  - `node --max-old-space-size=1024 --test-timeout=10000 --import tsx --test apps/api/src/tests/infra/docsDriftAndMasterCardsGate.test.ts` = **`PASS` (`3/3`)** (живой репо + негативные фикстуры парсера).
  - `npm run check:encoding = 0`, `npm run check:ratchet -- --no-tighten = 0` (без регрессий `test-source-grep`/`test-phantom-no-sut`), `ROT-033` → `✅ FIXED` после посадки `commit-msg` и L1 `--only` коммита.

---

## H-75 (`W74`) · ⏳ OPEN — Сквозной Гейт Системной Гигиены (`scripts/check-systemic-hygiene.mjs`: `check:clinic-time` + `check:fake-requisites`) и Единый `ClinicRequisitesDto`

- **Приоритет:** P1 (выполняется параллельно с `W73 / H-74`; пресекает ручную доменную охоту на даты и фейковые реквизиты)
- **Точный скоуп файлов:**
  - `scripts/check-systemic-hygiene.mjs` (единый скрипт уже на диске; живой замер `--all --no-tighten`: `utc_date_slice: 78/124`, `indirect_utc_date_slice: 0`, `local_date_year_or_parts: 148/224`, `hardcoded_year_array_or_default: 2/27`, `fake_russian_inn_kpp_ogrn_snils: 28/49`, `fake_clinic_address_or_phone: 10/23`, `fake_phone_495_zeros: 0`, `phantom_nil_uuid_fallback: 0`, `raw_navigator_clipboard: 0`; **текущий `check:scripts-budget` = `210/205`**, нужно вернуть `<= 205`) + unit-тест в `apps/api/src/tests/infra/w74SystemicHygieneGates.test.ts`
  - `package.json` (скрипты `check:clinic-time`, `check:fake-requisites` → вызов единого `scripts/check-systemic-hygiene.mjs`, подключение в `check:ready`)
  - `packages/shared/src/time/clinicTime.ts` (канонический SSOT работы с датами/годом в `clinicTimezone` — убрать остаточные `new Date().getFullYear()` и `.toISOString().slice(0, 10)` по всему репо)
  - Единый `ClinicRequisitesDto` из `organizations` (сливается с `AddressDto` из `H-70` / `W69` в `packages/shared/src/addresses/`): убрать хардкодные ИНН/ОГРН/СНИЛС, адреса «Тверская»/«Долгоруковская» и телефоны `+7 (999)` из прод-кода `apps/api/src/**` и `apps/web/src/**` (строго изолировать в `isDemoShowcaseMode()` и тестах)
- **Техконтракт:**
  1. Режим `check:clinic-time` ловит по всему прод-коду `apps/api/src/**`, `apps/web/src/**`, `packages/shared/src/**` (не по одной папке!) голые `.toISOString().slice(0, 10)` / `.getFullYear()` на бизнес-датах мимо `packages/shared/src/time/clinicTime.ts`.
  2. Режим `check:fake-requisites` ловит зашитые тестовые реквизиты (`7701...`, «Долгоруковская», «Тверская», `+7 (999)`) вне `isDemoShowcaseMode()` и `*.test.*`, с храповиком строго вниз до `0`.
  3. Число файлов в `scripts/` не превышает `MAX_SCRIPTS_CEILING = 205` (`npm run check:scripts-budget = EXIT 0`).
- **6G Acceptance & DoD:**
  - `npm run check:fake-requisites = 0`, `npm run check:clinic-time = 0`, `npm run check:scripts-budget = EXIT 0`, unit-тест обоих детекторов с позитивными/негативными кейсами = **`PASS`**, `typecheck 0/0/0`.

---

## H-76 (`W75`) · ⏳ OPEN — Пакетное Закрытие Накопленных ROT (`ROT-022`, `ROT-023`, `ROT-027`, `ROT-029`, `ROT-030`)

- **Приоритет:** P2 (закрывает 5 незавершённых ROT из `SYSTEMIC_ROT_RATCHET.md` после освобождения занятых файлов)
- **Точный скоуп файлов (по подпакетам):**
  - **`ROT-022` (`check:test-safety` `23 → 0`):** `scripts/check-test-safety.mjs` (НЕ раздувать `TEST_SAFETY_ALLOWLIST`!) и 4 старых тест-файла (`w07rScheduleRedesignAndSwap6G.test.tsx`, `w07ScheduleApiAndDraftIntegrity6G.test.tsx`, `doctorShiftRoleSeparation.test.tsx`, `denteChartsSystem.test.tsx`) → перевод на чистую логику / `renderToStaticMarkup`.
  - **`ROT-023` (Web `typecheck` heap + 4 ошибки):** `apps/web/package.json:9` (выровнять `--max-old-space-size` по замеренному минимуму без OOM Exit 134) + фикс 4 ошибок в `LostPatientsPanel`, `MarketingView`, `useOnlineBookingData`, `useMarketingRomiChannels`.
  - **`ROT-027` (AI/152-ФЗ дефолт):** `apps/api/src/ai/privacy/aiPrivacyFirewall.ts:151,155,175,218,223` — закрыть остаток `anonymized_cloud` + `gemini_live` как дефолта до явного согласия клиники (`rf_only` / локальный STT; **требуется явное подтверждение владельца продукта** перед сменой дефолта).
  - **`ROT-029` (PWA/Android хвост):** `apps/web/package.json:60` (удалить неиспользуемую зависимость `vite-plugin-pwa`) + пересинхронизация Android-ассетов (`cap sync`) из свежего `apps/web/dist` (снести ghost `sw.js`/`workbox`/`registerSW`).
  - **`ROT-030` (`*Rub` float-детектор + остатки):** добавить детектор `*Rub`-арифметики в `scripts/lib/` и закрыть зафиксированные остатки в `billing`/`warranty`/`showcase` (`newTotalRubles`, `newServicePriceRub`, `roundKopecksToWholeRubles`).
- **Техконтракт:**
  1. Запрещено закрывать ROT расширением allowlist или ослаблением проверок — каждый счётчик доводится до честного `0`.
  2. Для каждого из 5 пунктов фиксируется точная команда проверки, вернувшая `0` (по протоколу «3 шага» в `SYSTEMIC_ROT_RATCHET.md:118-126`).
- **6G Acceptance & DoD:**
  - `npm run check:test-safety = 0`, `npm run typecheck` (`0/0/0`, без OOM), `npm run check:backend-rot = 0`, `npm run check:ui-purity = 0`, обновлённые тесты по каждому подпакету = **`PASS`**, все 5 ROT → `✅ FIXED`.

---

## H-77 (`W76`) · ⏳ OPEN — Пакетная 4-State Визуальная Приёмка Долга «PNG Отложены» Перед `W30`

- **Приоритет:** P1 (обязательный барьер перед `W30` 70-Screen E2E и `W31` 15 DoD; закрывает визуальный долг `ROT-026` / `MANDATE.md` §1)
- **Точный скоуп:**
  - Все домены `F*-Revived` и `L1-Solo-*` из `SYSTEMIC_ROT_RATCHET.md:17`, помеченные «визуальная приёмка НЕ заявляется» (`workspace`, `boot/visit`, `odontogram`, `ctPlanning`, `documents`, `prescriptions`, `shift`, `surgery`, `knowledge`, `mdlp`, `chat`, `inventory`, `telephony`, `network-hq`, `catalog`, `billing`, `warranty`, `booking`, `showcase`, `clinical`, `analytics`, `orthopedics`, `gnathology`, `recalls`, `dsd`, `scanner`, `integrations`, `pediatric`, `demo`, `layout`, `pwa/pages`, `mobile`, `onboarding`, `workspaceActions`, `views/handoff`, `lanQr`; *`schedule` уже принят с `ACCEPT` в `docs/proofs/schedule/`*)
  - Инструментарий съёмки: [`scripts/visual-harness.mjs`](../../../scripts/visual-harness.mjs) + [`scripts/visual-presets.json`](../../../scripts/visual-presets.json) (`npm run proof:capture`) + `npm run check:ui-xray`
- **Техконтракт (`MANDATE.md` §1, 4-State Proof):**
  1. Съёмка выполняется на чистом живом стенде (`http://127.0.0.1:4100` API + `http://127.0.0.1:5173` Vite + реальный PG18) в 4 состояниях: `1440×900` Light/Dark + `390×844` Light/Dark.
  2. Проверка DOM X-Ray (`0` блокеров: `0px` x-scroll, `>= 44×44px` тач-цели `<= 768px`, `1` Primary CTA, `0` обрезаний `...`, `0` дублей SVG ID, Darkroom для КЛКТ).
  3. Каждый набор PNG инспектируется свежим лёгким субагентом-критиком `flash` (при контексте L1 `>= 150k` действует **жёсткий бан на прямой `read_file(*.png)`**). При `REJECT` дефект чинится и переснимается до `ACCEPT`.
- **6G Acceptance & DoD:**
  - `0` записей «визуальная приёмка НЕ заявляется» в `SYSTEMIC_ROT_RATCHET.md` без прикреплённого пути к свежим PNG и вердикта `flash ACCEPT`.
  - `npm run check:ui-xray` = `0` блокеров по всем принятым пресетам, `docs/proofs/PROOFS_MANIFEST.json` обновлён.
