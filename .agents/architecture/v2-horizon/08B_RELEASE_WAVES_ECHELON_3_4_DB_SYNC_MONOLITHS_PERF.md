# 📙 Том 08B — Эшелоны III и IV: Броня Базы Данных, Синхронизация, Глобальные Локали, Декомпозиция Монолитов и 12-Часовая Смена (`W15 → W26`)

> **Навигация:** [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) | **Тома:** [`08A (W01–W14)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) · **08B (`W15–W26`)** · [`08C (W27–W37)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08C_RELEASE_WAVES_ECHELON_5_6_DEPLOY_PILOT_AND_V3_ROI.md) · [`08D (W38–W42)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08D_RELEASE_WAVES_ECHELON_7_HORIZON_V4_ECOSYSTEM.md)

---

## ЭШЕЛОН III — Броня Базы Данных, Синхронизации, WebSocket и Локалей (`W15–W20`)

### `W15` · `DB-01`: Аудит `38` `ON DELETE CASCADE` в `14` Финансово-Клинических Схемах + Триггер Защиты (`54-ФЗ / 323-ФЗ`)
1. **Почему это P0-мина (`05_DEEP_SLIPPERY_EDGES`):** Инструментальный рентген показал **`38` каскадных удалений `onDelete: "cascade"` в `14` финансовых и клинических файлах схем**: `v3F1F2FiscalAndFleet.ts` (11), `outpatientCore.ts` (4), `egiszSyncSchema.ts` (4), `billingPaymentsAndFiscalSchema.ts` (3), `billingInvoicesSchema.ts` (2), `visitsSchema.ts` (2), `documents.ts` (2), `prescriptionsAndDrugsSchema.ts` (2), `loyaltyBonusesTable.ts` (2), `referralsAndCertificatesTable.ts` (2), `familyGroupsTable.ts` (2), `inventorySupplierInvoicesTable.ts` (1), `patientMedicalData.ts` (1), `patientDuplicateDecisionsTable.ts` (2). Случайный `DELETE` родителя способен бесследно уничтожить пробитые чеки или подписанные медзаписи.
2. **Инженерный контракт:**
   - Перевести все ссылки от юридически и фискально значимых таблиц (`payments`, `fiscal_receipt_queue`, `payment_fiscal_line_allocations`, `fiscal_saga_attempts`, `patient_invoices`, `visits`, `outpatient_records`, `documents`, `egisz_outbox`, `prescriptions`, `gift_certificates`) с `"cascade"` на **`"restrict"`**.
   - Оставить `"cascade"` исключительно для технических эфемерных строк черновиков (`patient_duplicate_decisions` и др.).
   - Добавить SQL-триггер `prevent_hard_delete_legal_records()` на ключевых таблицах: физический `DELETE` запрещён при `status IN ('paid','fiscalized','issued','signed','sent_to_egisz')` — вместо этого используется `archived_at` (soft-archive).
3. **DoD и тесты:** `check:migration-drift = 0`, `backupSchemaParity = PASS`, PG18-тест подтверждает отказ удаления пациента/счёта с пробитым чеком и сохранность записи.

---

### `W16` · `DB-02 / DB-03 / DB-05`: Санация `24` `text`-Дат, Политика `BIGINT` и `organization_document_sequences`
1. **Проблема:** `24` колонки дат в Drizzle всё ещё объявлены как `text()` (`fiscalReceiptIssuedAt` и др.), что ломает диапазонную сортировку/индексы в разных локалях; `228` `bigint` колонок используют `mode: "number"` vs `14` `mode: "bigint"`; генерация номеров договоров/счетов/актов через `MAX()+1` создаёт hot-row contention при одновременной работе 5–10 врачей/администраторов.
2. **Инженерный контракт:**
   - В `scripts/check-backend-rot.mjs` добавить правило запрета новых `*At`/`*Date: text()` в `apps/api/src/db/schema/**`.
   - По принципу Expand-and-Contract добавить `timestamptz` колонки к критичным `text`-датам с backfill.
   - Внедрить лёгкую таблицу/сервис `organization_document_sequences (organization_id, doc_kind, year, last_seq)` — выделение номера в отдельном коротком `INSERT ... ON CONFLICT DO UPDATE SET last_seq = last_seq + 1 RETURNING last_seq` в конце TX.
3. **DoD и тесты:** 20-поточный конкурентный PG18-тест выпуска договоров: `0` дублей номеров, `0` дедлоков `40P01`.

---

### `W17` · `BE-02`: Per-Tooth Patch и `3-Way Merge` на `409 Conflict` в Визите и Плане Лечения
1. **Клинический сценарий сбоя:** Врач редактирует дневник визита 15 минут, в это время ассистент с планшета отмечает 2 зуба в одонтограмме. Без полевого мержа сохранение врача затирает правки ассистента («тихий Last-Write-Wins»).
2. **Инженерный контракт:**
   - **Одонтограмма:** перевести `PUT/PATCH` на гранулярные `patchTeeth: Array<{ toothFdi, surfaces, diagnosisCode, expectedUpdatedAt }>` — каждый зуб обновляется независимо в `tx` с проверкой `expectedUpdatedAt` только по этому зубу.
   - **Визит и План лечения:** передавать `baseEntityVersion` + `baseSnapshot` (или `changedFields`). При `baseVersion < server.rowVersion` сервер сравнивает множества изменённых полей (`clientChanged ∩ serverChanged`):
     - если пересечение **пустое** → автоматический 3-way merge в `tx`, инкремент `rowVersion`, `200 OK`;
     - если пересекается одно и то же поле → `409 Conflict { serverEntity, conflictingFields }`, который клиент честно открывает в `ConflictResolutionSheet`.
3. **DoD и тесты:** Интеграционный PG18-тест параллельного редактирования дневника и зубной формулы (`0` потерянных данных).

---

### `W18` · `BE-03 + BE-04`: `Orphan Media Blob GC` + WebSocket `lastSeq` Catch-Up
1. **Проблема:** (а) Загрузки КЛКТ/STL/фото делаются до PG `COMMIT` — при сбое или отмене файлы остаются вечным мусором на диске/S3; (б) при 8-секундном моргании Wi-Fi `websocketBroker.ts` (`PG LISTEN`) теряет события за время отключения, и администратор не видит новую онлайн-запись до нажатия `F5`.
2. **Инженерный контракт:**
   - **Blob GC:** все загружаемые медиа сначала попадают в префикс `staging/` (статус `pending_attachment`), при `COMMIT` метаданных переносятся/помечаются `attached`. Ночной `OrphanMediaGcJob` (под `HddIoSemaphore(1)`) находит файлы старше `24ч` без ссылки в БД → переносит в `.trash/` на 7 дней → удаляет.
   - **WS Catch-Up:** каждое событие в `websocketBroker.ts` получает монотонный `orgEventSeq` и хранится в кольцевом `BoundedTtlMap` (окно 5 мин). При переподключении клиент шлёт `{ type: "resume", lastSeq }` — сервер досылает пропущенные события, а при переполнении окна шлёт `{ type: "resync_required" }` для тихой инвалидации React Query.
3. **DoD и тесты:** Тест `OrphanMediaGcJob` (не трогает `attached`, убирает осиротевшие >24ч) + WS reconnect тест (`0` пропущенных событий за 10с разрыва).

---

### `W19` · `BE-06 + BE-07`: Idempotent `Webhook Inbox` + Zero-Downtime Ротация `KeyRing`
1. **Контракт `BE-06` (`Webhook Inbox`):** все `defineWebhookRoute` (АТС, СБП, ЮKassa, WhatsApp, MAX, Telegram) переводятся на 2-шаговый паттерн: в HTTP-хендлере делается только `INSERT INTO webhook_inbox (...) ON CONFLICT (provider, external_event_id) DO NOTHING` + `200 OK < 30ms`; фактическая бизнес-обработка уходит в воркер `TaskQueueService` через `SELECT ... FOR UPDATE SKIP LOCKED`.
2. **Контракт `BE-07` (`KeyRing Auth`):** расширить `apps/api/src/security/keyRing.ts` (`v1:<kid>:...`) на подпись `AUTH_TOKEN_SECRET` (принимать текущий и предыдущий `kid` до истечения 12-часовых смен, выпускать новые токены только под новым `kid`) и `VAPID`-ключи — ротация секретов перестаёт выбивать врачей из активного приёма.
3. **DoD и тесты:** Стресс-тест 20 параллельных дублей вебхука (`1` исполнение) + тест смены активного `kid` без `401` у активных сессий.

---

### `W20` · `I18N-03/05/06/09`: Бэкенд `Structured ApiError` (Топ-15 Доменов) + `Noto Sans Arabic` PDF + `DST` Calendar Math
1. **Проблема:** `1 973` из `2 554` (`77%`) prod-файлов API возвращают захардкоженные русские ошибки; headless Chromium в A4 PDF без встроенных WOFF2 шрифтов `Noto Sans` / `Noto Sans Arabic` рендерит казахские `қ, ң, ғ, ү, ұ, ө, ә` и арабскую вязь квадратами; прибавление `+ 86_400_000 мс` ломает расписание в странах с переходом на летнее время (`DST`).
2. **Инженерный контракт:**
   - Перевести топ-15 роутов API (`appointments`, `patients`, `billing`, `fiscal`, `auth`, `clinical`, `treatmentPlans`, `warehouse`, `labOrders`, `documents`, `portal`, `telephony`, `settings`, `sync`, `ai`) на `sendLocalizedApiError(reply, status, { code, params, retryable, recoveryAction, fallbackMessage })`.
   - Подключить локальные шрифты `Noto Sans` + `Noto Sans Arabic` в `DentePrintEngine.ts` (без внешнего CDN!) + добавить `search_folded_text` (`NFKD` + снятие диакритики + арабские формы `alef/teh` + транслит) в поиске пациентов.
   - Вынести всю календарную арифметику в `packages/shared/src/datetime/` (строго через IANA TZ wall-clock, `0` `+ 86400000`) + добавить режим **Pseudo-Locale (`+40%` длины строк)** в `scripts/check-ui-xray.mjs` для отлова скрытых обрезаний `...`.
3. **DoD:** Тесты локализации ошибок, `DST` (`Europe/Berlin` март/октябрь), `search_folded_text` (арабский/казахский/турецкий `İ/ı`) и рендер 6 алфавитов в A4 PDF.

---

## ЭШЕЛОН IV — Декомпозиция Монолитов, Память 12-Часовой Смены и Бандл (`W21–W26`)

### `W21` · `FE-02`: Расчленение `128`-Свойственного `AppLogicContext` на 5 Изолированных Zustand-Сторов
1. **Живой факт:** `apps/web/src/hooks/appLogic/index.ts` собирает и прокидывает вниз **`128` полей** через единый React Context. На слабых 4 ГБ ПК это провоцирует каскадные ре-рендеры дерева при каждом чихе.
2. **Пошаговый план:**
   - Разнести 128 полей по 5 специализированным Zustand-сторам с точечными селекторами: `useSessionStore` (токен/роль/филиал), `useNavigationStore` (маршрут/таб/фильтры), `useActivePatientStore` (текущий пациент), `useClinicalDraftStore` (черновик визита/одонтограммы), `useUiOverlayStore` (тосты/шторки/модалки).
   - Перевести `AppShell`, `WorkspaceTopBar`, `ScheduleView`, `VisitView`, `PatientsView` на прямые селекторы сторов, сохранив временный тонкий прокси в `useAppLogic` для обратной совместимости.
3. **DoD:** `npm run check:stub-overrides` = `PASS`, `web tsc = 0`, React Profiler подтверждает отсутствие лишних ре-рендеров `Sidebar`/`Schedule` при редактировании зуба.

---

### `W22` · `FE-07A`: Распил Топ-8 Монолитов Фронтенда (`> 900L`) по Навыку `/decomposer`
1. **Точные файлы (из живого замера `09.12`):** `DenteRechartsImpl.tsx` (`1 266L`), `c1c4ConfiguratorApi.ts` (`1 068L`), `ambientAudioEngine.ts` (`1 060L`), `OrthodonticsTabsContent.tsx` (`1 057L`), `medlegalApi.ts` (`1 051L`), `ItAdminMcpInspectorAndTasks.tsx` (`1 019L`), `useHardwareSettings.ts` (`1 005L`), `OfflineSyncGuardModal.tsx` (`943L`). *(Плюс `cephalometricEngine.ts` `967L`, `useStudioPlanLifecycle.ts` `958L`, `consentTemplates.ts` `910L` в `W22B`.)*
2. **Контракт:** Разделить каждый монолит на 3–5 связных модулей (по `200–450L`) с сохранением barrel-экспортов (или обновлением импортов через `codebase-memory trace_path`), без изменения внешнего API.
3. **DoD:** Ни один из 8 файлов не превышает `500L`, `web tsc = 0`, все профильные unit/UI тесты PASS.

---

### `W23` · `DB-08A`: Распил Топ-8 Монолитов Бэкенда (`> 1 100L`)
1. **Точные файлы (из живого замера `09.12`):** `services/medlegal/taxDeductionBatchService.ts` (`1 814L`), `migration/parsers/structured.ts` (`1 325L`), `routes/photoBridgeRoutes.ts` (`1 304L`), `services/cloudRelayClient.ts` (`1 267L`), `services/v3b6/financialArmorService.ts` (`1 259L`), `routes/commerceMl.ts` (`1 169L`), `migration/reconcile.ts` (`1 163L`), `services/sync/syncGateway/syncAdministrativeHandlers.ts` (`1 162L`).
2. **Контракт:** Вынести доменную математику, мапперы и потоковые парсеры в чистые подмодули (`<= 450L`), сохранив строгое прокидывание `tx` и `routeFactories`, попутно закрыв долг `quality-ratchet` в этих файлах.
3. **DoD:** Все 8 файлов `<= 500L`, `api tsc = 0`, `check:backend-rot = 0`, `check:route-factories = PASS`, профильные тесты PASS.

---

### `W24` · `FE-03 + FE-06`: CI-Бюджет Бандла (`<= 250 КБ gz`) + `12-Hour Shift` Memory Soak-Test
1. **Контракт `check-bundle-budget.mjs`:** Запускается после `vite build`; проверяет, что entry JS + CSS суммарно `<= 250 КБ gzip` и ни один тяжёлый chunk (`recharts`, `cornerstone/dicom`, `three/webgl`, `pdf/print`, `migration`, `it-admin`) не попал в initial bundle.
2. **Контракт `soak-shift-memory.mjs`:** Headless Chromium прогоняет `50` циклов переключения `Расписание → Карта пациента → Одонтограмма → КЛКТ Darkroom → Касса → Печать A4`, проверяет автовыгрузку `purgeDicomImageLoader()` и WebGL2-текстур через `30с` после закрытия КЛКТ и падает, если рост `JSHeapUsedSize` после прогрева превысил **`+40 МБ`**.
3. **DoD:** Оба скрипта интегрированы в `package.json` и выходят с **`EXIT 0`**.

---

### `W25` · `FE-04`: «10-Секундный Администратор» (`e.code` Хоткеи + Стек `Esc` + Клавиатурный Поток)
1. **Контракт:**
   - Все глобальные комбинации в `apps/web/src/lib/hotkeys/HotkeyScopeRegistry.ts` перевести строго на физический **`e.code`** (`KeyN`, `KeyK`, `KeyS`), чтобы хоткеи работали идентично на русской, английской, казахской и арабской раскладках.
   - Реализовать предсказуемый стек закрытия по `Esc`: сначала `DenteSelect`/контекстное меню, затем `Omnibar`, затем активный лист `ModalOrchestrator` (с автосохранением черновика при `isDirty`).
   - Отладить клавиатурный маршрут создания записи (`N` → Поиск/ФИО → Телефон → Время → `Enter`) за `<= 5` переходов без касания мыши.
2. **DoD:** Поведенческий тест раскладок + стека `Esc` + 10-сек записи PASS.

---

### `W26` · `F7 + F8`: Глобальный `70-Screen X-Ray + Golden E2E Suite` (`0` P0/P1)
1. **Контракт:**
   - Полный прогон `npm run check:ui-xray -- --all` по всем ~70 экранам `SCREEN_TARGETS` в 4 состояниях (`1440×900` & `390×844` Light/Dark) + Pseudo-Locale `+40%` check (`W20`). Закрыть все оставшиеся `P0` и `P1` дефекты до **`0`**.
   - Прогнать сквозную E2E-матрицу на живом PG18 (включая `?perf_tier=potato` и `offline_network_cut.spec.ts` `FE-05`: приём, одонтограмма, АТОЛ и A4 печать работают 100% при обрыве WAN).
2. **DoD:** `DEFECT_LEDGER` P0/P1 = `0`, `10+` золотых E2E сценариев PASS.
