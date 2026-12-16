# Досье R41: Конкурентность и блокировки (advisory locks, длинные транзакции, пулы, гонки, дедлоки)

**Скоуп:** конкурентность/блокировки. Скаут-досье, правок ноль.
**Ветка:** `task/r41-advisory-locks-ubQpMAqQ` (свежий origin/main, 902a229f). Все пути от корня `apps/api/src/`.
**Стоп-зоны соблюдены:** `_archive/` не читался; R9 (перф запросов) и R16 (статус-машина визитов) не дублированы — R16 затронута только lock-грань.

---

## 1. ADVISORY

### 1.1. Инвентаризация: кто какой уровень использует

**Session-level (риск R9 подтверждён, но с уточнением):** ровно 3 продовых точки, все — демоны/миграции:

| Точка | Файл:строка | Замечание |
|---|---|---|
| Миграции | `db/migrate.ts:258` (`pg_advisory_lock`), `db/migrate.ts:437` (`pg_advisory_unlock`) | Сериализация конкурентных runMigrations между процессами/репликами. **До захвата локa**: `SET statement_timeout='0'` — `db/migrate.ts:254-255` |
| Планировщик демонов | `services/daemons/daemonScheduler.ts:111` (`pg_try_advisory_lock`), `:153` (`pg_advisory_unlock`) | Служебный клиент `lockPool.connect()`, отдельнаяconnexion; fail-closed при ошибке (`:125-130`) |
| Партиции аудита | `services/daemons/auditPartitionLifecycle.ts:94` (`pg_try_advisory_lock`), `:145` (`pg_advisory_unlock`) | Лидер-элекшн партиций |

В тестах — `tests/support/speechDurableTestLock.ts:130,149` — session-лок **сознательно** (комментарий `:49,102`), прод-код не задет.

**Xact-level (подавляющее большинство — ~40 точек):** `pg_advisory_xact_lock` в:
- `db/imaging/imagingWorkbenchBundles.ts:58`
- `db/patientsQueryModules/patientMergeAndArchiveQuery.ts:211,216,221`
- `db/appointmentsQueryModules/scheduleReservationLockHelpers.ts:51`
- `db/staffChat/channelQueries.ts:44`
- `db/clinicalTasksQuery.ts:203`
- `db/migrate.ts:258` — session (см. выше)
- `ai/privacy/aiQuotaService.ts:213`
- `routes/invoiceRoutes/handlers/createInvoiceHandler.ts:165`
- `routes/whatsappModules/connectionHubRoutes.ts:174`
- `routes/whatsappModules/messageSenderRoutes.ts:137`
- `routes/leadsConversionModules/patientCreationBridge.ts:47`
- `routes/loyaltyModules/bonusRedemptionFamily.ts:26`, `bonusRedemptionSingle.ts:82`, `certificateIssuance.ts:186`, `certificateRedemption.ts:151`, `bonusRedemptionHold.ts:37`
- `routes/patients/crudRoutes.ts:588,593,598,602`
- `routes/patients/administrativeRoutes.ts:277`
- `routes/fiscal/receiptRoutes/correction/receiptCorrectionPrescription.ts:134`, `receiptSelfCorrectionHandler.ts:129`, `receiptRefundHandler.ts:408`
- `routes/fiscal/receiptRoutes/receiptFiscalizeHandlers.ts:80,154`
- `routes/portal/portalPaymentsRoutes.ts:161`
- `routes/communicationRoutes/minventoryRoutes/inboxMessageSender.ts:88`
- `routes/outpatient/…` — нет
- `routes/cashbox/refundModules/refundExecutionEngine.ts:84`
- `routes/cashbox/installmentModules/installmentContractsRoutes.ts:151`, `installmentTranchePayRoutes.ts:86`

### 1.2. Режим пула: PgBouncer transaction mode — флаг есть, сервиса нет

- **Поддержка в коде есть**: `db/client.ts:61-65` (`PGBOUNCER_TRANSACTION_MODE === "1"` или `DENTE_PGBOUNCER_MODE=transaction`); при tx-режиме startup `-c` опции не отправляются (`db/client.ts:143-149`, тикет MINE-36), вместо них tenant-конфиг применяется транзакционно-локально через `set_config(..., true)` — `db/rls.ts:319-336` (`applyTransactionLocalTenantConfig`).
- **В deploy PgBouncer отсутствует**: `docker-compose.yml` — 0 вхождений; `deploy/rf-prod/.env.prod.example` — 0 вхождений (проверено grep'ом). Прямое чтение `pg_stat_activity`... — не найдено. Уточнение к R9: риск не актуален сегодня (режим выключен по умолчанию, сервиса в топологии нет), но **каждая новая session-лок-точка — мина** при включении tx-pooling. Session-локи демонов/миграций на общем пуле → PgBouncer tx-mode разорвал бы их семантику (unlock на другом соединении).

### 1.3. Новая деталь: session-лок демонов берётся с **общего** пула

- `services/daemons/daemonScheduler.ts:105` — `lockPool: AdvisoryLockPool = pool` (глобальный синглтон из `db/client.ts:137`).
- `services/daemons/daemonScheduler.ts:216` — `advisoryLockPool: options?.advisoryLockPool`, а единственный старт — `serverModules/lifecycleHooks.ts:274-275` (`defaultDaemonScheduler.start({ logger })`) **не передаёт** advisoryLockPool → nullish coalescing оставляет глобальный пул.
- При `skipIfPoolBusy` (`daemonScheduler.ts:436` — `backgroundTaskGovernor.runWithSemaphore(..., { skipIfPoolBusy: true })`) лок может держаться, пока джобa ставится в очередь семафора... — семантика: лок **держится на соединении из общего пула всё время джобы** ( acquire → job.runner → release в finally), т.е. под нагрузкой каждое демоное соединение — это −1 слот общего пула на всю длительность джобы. При `max=5` (HDD-режим) два демона одновременно — 40% пула съедено.

### 1.4. Прочее

- `hashtext(...)` — collision-friendly (32-бит): для per-org ключей вида `hashtext(orgId)` коллизии между org создают cross-tenant serialization (ложное блокирование), но не уязвимость. У pay-потоков ключ включает `clientMutationId` — гранулярность нормальная.
- `apps/api/src/services/daemons/auditPartitionLifecycle.ts:94` — session-лок с явным unlock на том же клиенте (корректно).
- `db/migrate.ts:254-255` — миграции снимают statement_timeout; advisory lock не ограничен lock_timeout: если процесс умрёт под локом, Postgres отпустит его только по обрыву сессии — рисков при idle-in-tx-таймауте (25s, `db/client.ts:54` через `-c idle_in_transaction_session_timeout`, `db/client.ts:103`) нет.

---

## 2. LONG-TX

### 2.1. Хорошие новости: дисциплина TX-split

HTTP/файловый IO **вне** транзакций в ключевых путях:

- **WhatsApp отправка** — `routes/whatsappModules/messageSenderRoutes.ts:44` — короткая tx (адвизори-лок + insert в очередь) → внешний HTTP → короткая tx статуса. Комментарий на :4-6: "external Meta HTTP strictly OUTSIDE PG transactions".
- **WebPush** — `services/whitelabel/webPushService.ts:538` — комментарий "Execute network calls outside PG transactions"; fetch в `:232`, записи через `withTenantWriteCtx` в :314/:500/:598 — до и после, не внутри.
- **CRPT (МДЛП)** — `services/kkt/crptMarkingService.ts:100` (fetch) → `:237` (`withTenantWriteCtx`) после — вне tx.
- **Fiscalize** — `routes/fiscal/receiptRoutes/receiptFiscalizeHandlers.ts:70-73` — KKT offline → буферизация в `fiscal_receipt_queue` без блокировки checkout; HTTP-клиент KKT — не внутри tx.
- **AI/STT** — `ai/vision/opgMultimodalBatchService.ts:4` — "Zero PG TX held during VLM network calls"; `ai/vision/cbctImplantCriticService.ts:469` — "Short WRITE TX".
- **Revenue-демон** — `services/daemons/revenueTaskHandlers.ts:370` (fetch с AbortSignal 25s) → `:410` (`withTenantWriteCtx`) — вне tx.

### 2.2. Риск: 10-стадийная кассовая транзакция

`routes/cashbox/cashboxPaymentProcessor.ts:202` — `withTenantWriteCtx(orgId, runInTx)` или внешний tx: **одна** транзакция на 10 стадий (гарантия → депозиты → бонусы FIFO → сертификаты → ДМС → сплит → сеттлмент инвойса/визита → леджер → 54-ФЗ spool). Все стадии локают строки (`refundExecutionEngine.ts:141,169,183,215,320,364,400` — FOR UPDATE). При споре двух кассиров на одних строках вторая транзакция стоит в очереди до `lock_timeout` (5s, `db/client.ts:53`) → 40P01/40P02 откаты. Это **дизайн**, а не дефект (всё атомарно), но длительность tx при больших чеках (много стадий × много строк) — сантисекунды; под HDD-железом и медленным диском — до секунд. Ограничена per-visit, не per-org.

### 2.3. RowLock на org-строке — НЕ найден

`withTenantWriteCtx` (`db/rls.ts:474-515`) — только `set_config` RLS GUC, никаких FOR UPDATE на `organizations`. Шаблон «блокирует весь org» не обнаружен: все advisory-ключи гранулярнее (per-patient, per-visit, per-mutationId). Исключение — **ai_quota** (`ai/privacy/aiQuotaService.ts:213`): `pg_advisory_xact_lock('ai_quota:' || orgId)` сериализует **все** AI-запросы организации на квоту (принято сознательно — комментарий :210-212), держится дольше всех из-за sweep-фазы (`sweepStaleAiQuotaReservationsInTx`, :216). Узкое место per-org, но без внешнего IO внутри.

### 2.4. idle-in-transaction — тройная защита

- `db/client.ts:54` — `DEFAULT_IDLE_IN_TX_TIMEOUT_MS = 25000` (25с), применяется через `-c` (`db/client.ts:103`).
- `db/rls.ts:325-336` — в PgBouncer tx-режиме таймауты переустанавливаются локально в tx.
- `db/poolWatchdog.ts:414-478` — watchdog: скан `pg_stat_activity` каждые 10с, `pg_terminate_backend` для `idle in transaction` > 30с (`poolWatchdog.ts:141-142`), с emergency-клиентом при waitingCount>0 (`:429-430`).

Вердикт: зомби-транзакции, держащие локи, ликвидируются ≤40с. Риск «долго держим блокировки» купирован механизма́ми, а не отсутствием проблемы.

---

## 3. POOLS

### 3.1. Карта пулов

| Пул | Тип | Max | Файл:строка |
|---|---|---|---|
| Основной pg.Pool | pg.Pool, синглтон | `PG_POOL_MAX` env или 10 (HDD: 5 при `DENTE_LOW_SPEC=1`) | `db/client.ts:137-149`, `lib/hddPerformanceConfig.ts:20-22,125-143` |
| Миграции | временный pg.Pool | без max → default 10 | `db/migrate.ts:208` |
| WebSocket PG LISTEN | pg.Client (1 коннект) | 1 | `services/websocketBroker.ts:236-240` |
| Watchdog emergency | pg.Client | 1 (по требованию) | `db/poolWatchdog.ts:381` |

### 3.2. Суммарный спрос при N инстансах

- 1 инстанс API: 10 (или 5 low-spec) + 1 ws + 1 watchdog = 12 max.
- N инстансов: N×12 коннектов + postgres default `max_connections=100` — при 8+ инстансах впритык. Сегодня single-node топология (compose без pgbouncer, без реплик), не актуально.
- Миграции стартуют отдельным пулом поверх — ок, кратковременно.

### 3.3. Исчерпание пула: очередь, таймауты, демоны

- **Очередь и таймаут** — нативные pg.Pool: `connectionTimeoutMillis: 10000` (`lib/hddPerformanceConfig.ts:29` → `db/client.ts:141`). При исчерпании запросы ждут свободный клиент до 10с → затем `Connection error` — **деградация, а не каскад**.
- **TenantIterator** не усугубляет: `db/tenantIterator.ts:50-51` — concurrency ≤ min(8, poolMax−2) — до 8 при pool≥10.
- **backgroundTaskGovernor** (`lib/backgroundTaskGovernor.ts:73,102-105,150`) — демоны не лезут в пул, если есть waitingCount>0 (skipIfPoolBusy) — защита вытеснения HTTP-трафика фоновиками. Отличная механика, редкая.
- **poolWatchdog** (`db/poolWatchdog.ts:203-231`) — каждые 10с дрены мертвые сокеты, терминируют idle-in-tx > 30с, с emergency-клиентом в обход сатурации.

Вердикт: пула-голодание у HTTP-трафика из-за демонов практически исключено; оставшийся риск — длинная 10-стадийная кассовая tx (см. 2.2) держит клиента, при HDD-режиме max=5 → 4 параллельных оплаты max, 5-й ждёт до 10с.

---

## 4. RACES

### 4.1. Оптимистичная блокировка (expectedUpdatedAt): только 2 сущности

Найдено ровно в:
- **Пациенты** — `routes/patients/crudRoutes.ts` — 9 вхождений (R33 подтвердила).
- **Инвойсы** — `routes/invoiceRoutes/handlers/updateInvoiceHandler.ts` — 8 вхождений + `invoiceRoutes/types.ts:1`; проверка `:95-97`: несоответствие → конфликт.

### 4.2. Где НЕТ (потенциальная потеря обновлений)

| Сущность | Путь записи | Защита сейчас | Риск |
|---|---|---|---|
| Настройки клиники | `routes/settings/clinicProfileRoutes.ts:194-203` → `db/settings/clinicProfileQueries.ts:293` | Только tx; `updatedAt: new Date()` — **last-writer-wins** | Два админа правят профиль клиники параллельно — тихая потеря |
| Кресла | `routes/settings/chairTxOperations.ts:19+` | tx, без version | Аналогично |
| Персонал (комиссии/полномочия) | `routes/settings/staff/*` | tx, без version | Аналогично |
| Визиты (черновики) | `db/visitsQueryModules/protocol/visitSoapQueries.ts:114,121-130` | **Pessimistic**: `FOR UPDATE` на строке визита + идемпотентность по mutationId (:133-140) | Низкий — строка локирована; Но: `baseRevision` сохраняется в draft (`:152`), а эталон пишется из `visit.revision` (`:95`) — сравнение с клиентской версией при записи НЕ выполняется: конфликт автосейвов двух вкладок не детектируется (last-writer-wins для draft — осознанный дизайн, но поле baseRevision фактически декоративно) |
| Платежи | `routes/billingRoutes/handlers/paymentCreateHandler.ts:275` (`withTenantWriteCtx`) | Идемпотентность, advisory-локи лояльности/сертификатов внутри | Создание — append-only, конфликтов редактирования нет; редактирование платежей — не найдено |
| Настройки V2 / rollback | `routes/settingsV2/auditRollbackRoutes.ts` | нет expectedUpdatedAt | Rollback без version-check — двойной rollback идемпотентен по id |

### 4.3. Визиты: open-visit идемпотентность — сильная

`db/visitsQueryModules/visitScheduleQueries.ts:83` — `FOR UPDATE` на строке appointment, идемпотентный возврат существующего визита (комментарий :9-19). Двойное «Открыть приём» безопасно.

### 4.4. Записи расписания: expectedCurrentStatus — CAS-защита

`db/appointmentsQueryModules/appointmentsUpdateQuery.ts:69-77` — статус- precondition (CAS-механика на статусе): «Слот уже занят другим администратором» — гонка создания/переноса закрыта + advisory-локи кресло/врач (`:140`, `scheduleReservationLockHelpers.ts:51`).

Вердикт: критичные деньги/расписание/визиты защищены pessimistic+CAS+idempotency; **пробел — настройки клиники (профиль/кресла/персонал/V2): last-writer-wins без версии**. Приоритет фикса — низкий (не деньги, не PHI), но простой в fix: expectedUpdatedAt как у пациентов.

---

## 5. DEADLOCK-ORDER

### 5.1. Позитивная дисциплина ORDER BY id ASC

Образцы (подтверждение паттерна R33):
- `db/patientsQueryModules/patientMergeAndArchiveQuery.ts:205-221` — merge: advisory-локи по возрастанию (phone→snils→name→patient), SORTED lock keys.
- `db/appointmentsQueryModules/appointmentValidationHelpers.ts:36-110` — иерархия Chair → User → Patient, каждый уровень сортирован по UUID.
- `db/appointmentsQueryModules/appointmentsUpdateQuery.ts:54-60` — осознанный комментарий: чтение исходной записи БЕЗ FOR UPDATE, чтобы избежать инверсии appointments↔chairs/users/patients — образец.
- `routes/portal/portalAppointmentsRoutes.ts:303,318` — Chair → Doctor → Patient канонический порядок.
- `routes/payrollModules/payrollSettlementHandlers.ts:263` — ORDER BY id ASC.
- `routes/expenses.ts:264` — cashBoxes → cashBoxShifts ORDER BY id ASC.
- `routes/cashbox/cashboxShiftModules/cashTransferRoutes.ts:611` — ORDER BY id ASC.
- `routes/treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.ts:83` — ORDER BY id ASC.
- `routes/inventory/writeOffModules/writeOffFefoExecution.ts:32-39` — сортировка по inventoryItemId перед локами.
- `routes/sanpin/sterilizationModules/hedlers/sterilizationConsumablesDeduction.ts:34-53` — resolve-then-sorted-lock.
- `routes/pts...` — не искал дальше; coverage широкий.

### 5.2. Находка: FEFO-партии — порядок по сроку годности, не по id (умеренный риск)

`services/inventory/fefo/batchSelector.ts:60-77` (`selectActiveBatchesForFefo`): `orderBy(asc(expirationDate), asc(createdAt)).for("update")` — блокировка партий в **FEFO-порядке** (по сроку годности), не по id. Два конкурентных списания одного item — совместимый порядок (одинаковый ORDER BY → одинаковый порядок захвата), **дедлок не между двумя FEFO-потребителями**. Но: `fefoDeductionCore.ts:50` сначала `FOR UPDATE` на `inventoryItems` (via `softOverdraftHandler.ts:17-33`), затем блокирует партии. А `stockLedgerRoutes.ts:61-70` — `FOR UPDATE` на `inventoryItems` без связи с партиями. Конфликт порядоков:

- Путь A (fefoDeductionCore): inventoryItems → stockBatches (FEFO order)
- Путь B: если где-то блокируются партии, потом item — не найдено; но **два разных item'а** в одной транзакции: `writeOffFefoExecution.ts:32-39` сортирует items → item locks в отсортированном порядке — консистентно.

Итог: порядок item → batches устойчив; FEFO-порядок партий — единый ORDER BY → нет парного дедлока. **Дедлок-риска не подтверждено**; но приоритезация по `expirationDate, createdAt` vs `id` — два разных порядка для одной таблицы в разных handler'ах: если появится handler с id-порядком на stockBatches — гонка 40P01. Рекомендация: единый канон — партии всегда FEFO-order.

### 5.3. ChatLockService — многострочный FOR UPDATE

`services/communications/ChatLockService.ts:108,132,234` — `SELECT ... ORDER BY id ASC FOR UPDATE` — канонично.

### 5.4. refundExecutionEngine — многоступенчатая блокировка

`routes/cashbox/refundModules/refundExecutionEngine.ts:141,169,183` — cashBoxes (по id ASC), `:215` — shifts (id ASC), `:320,364,400` — прочие. Консистентный порядок cashBoxes → cashBoxShifts → зависимые. OK.

### 5.5. paymentSaga — канонический порядок подтверждён

`services/payments/paymentSagaEngine.ts:180-181` и `:477-478` — `FOR UPDATE` c `orderBy(asc(paymentExecutionSagas.id))` — канонично, дедлок-риска нет.

---

## 6. СВОДКА ПРИОРИТЕТОВ ДЛЯ ФИКСЕРОВ

1. **[Низкий/средний] Настройки клиники без optimistic locking** (§4.2): добавить expectedUpdatedAt по образцу patients/crudRoutes в clinicProfileRoutes / chairsRoutes / staffSettingsRoutes / settingsV2.
2. **[Низкий/средний] Session-локи демонов на общем пуле** (§1.3): выделить `advisoryLockPool` демонов (отдельный мини-пул 1-2 соединения) — устраняет риск съедания слотов при HDD max=5 и семантическую зависимость от будущей PgBouncer tx-mode миграции.
3. **[Низкий] FEFO-порядок партий vs id-порядок** (§5.2): задокументировать канон «stockBatches — только FEFO-порядок FOR UPDATE» (ADR/комментарий в batchSelector), чтобы будущий handler не ввёл второй порядок.
4. **[Инфо] PgBouncer tx-mode: код готов, сервиса нет** (§1.2): при появлении PgBouncer — session-локи (migrate/daemons) потребуют выделенного пула в обход PgBouncer.
5. **[Инфо] 10-стадийная кассовая tx** (§2.2): осознанный дизайн; при росте жалоб на таймауты кассы под нагрузкой — рассмотреть разбиение стадий.
6. **[Инфо] ai_quota advisory-лок per-org** (§2.3): узкое место по дизайну, внешний IO не содержит — оставить.
7. **[Низкий] baseRevision в draft-автосейве визитов сохраняется, но не проверяется** (§4.2) — либо проверять, либо убрать поле.

---

## 7. ЛОЖНЫЕ СРАБАТЫВАНИЯ СКАНА (для следующих скаутов)

- `db/schema/v3AestheticOrthoPerio.ts:212` (`advisoryNotesJson`), `db/schema/v3DigitalDentistry3d.ts:260` (`advisoryDisclaimer`) — колонки, не локи.
- `routes/outpatient/outpatientVerifyQueueHandler.ts:73` (`advisoryNotice`) — поле ответа.
- `routes/medlegal/signingAndEvidenceRoutes.ts:663`, `routes/documents/signature.ts:568` (`advisory_vector_only`) — уровень подписи.
- `routes/consents/index.ts:483` (`qr_link_advisory`) — уровень согласия.
- `routes/outpatient/outpatientVerifyQueueHandler.ts:73` (`advisoryNotice`) — поле ответа, не лок.
- `routes/medlegal/signingAndEvidenceRoutes.ts:663`, `routes/documents/signature.ts:568` (`advisory_vector_only`) — статус подписи, не блокировка.
- `routes/communicationRoutes/messagingRoutes/inboxMessageSender.ts:88` — проверено: advisory-лок, не false positive (см. §1.1).
