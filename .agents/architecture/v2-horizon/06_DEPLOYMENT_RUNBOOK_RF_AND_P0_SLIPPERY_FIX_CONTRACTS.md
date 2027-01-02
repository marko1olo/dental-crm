# 🛠️ DENTE CRM — Боевой Runbook Развёртывания РФ (`<= 25 000 ₽/мес`) и Инженерные Контракты Закрытия P0-Бомб (`FE/BE/DB/i18n`)

> **Актуализация `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61`):** **`B622` (`4b6eed8ad2`)** закрыл `Audit60-RO F-01/03/06..09/12/13/16` + `F-02` Caddy isolation в `deploy/rf-prod/{Caddyfile,docker-compose.*,scripts/preflight-env-check.mjs}` и `deploy/docker-compose.prod.yml`; **`B623` (`1ee700d507`)** закрыл `F-05/F-10(queue)/F-14/F-15` в `deploy/services/booking-server`. Осталось: `A61-14` (`bookingQueue.js` Redis tombstones), `F-04` миграция `booking-server ↔ portalAuthRoutes/technicianPortalRoutes`, `gitleaks` skipped (нет в `PATH`).
>
> **Дата составления:** `2026-12-09` | **Актуализация среза:** `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42`, ветка `main`, `DDL 0364`)
> **✅ `75070b2510` (`B407`) + `d3b10d678a` (`B422`, `Audit11` P0):** Caddy COEP bypass на портале и nginx SSE buffering; `DATABASE_MIGRATE_URL` вместо runtime `DATABASE_DIRECT_URL`, Valkey `noeviction`, `cloud-relay /edge` fail-closed и `RES_END` SHA-256, `booking-server` Zero-PHI Telegram и `501` SMS OTP.
> **🔴 Остаток `Audit11` (deploy / infra):** `deploy/rf-prod/Caddyfile:291-319` (allowlist вместо catch-all на `relay.dentecrm.ru`, закрыть `/internal/*`, `/api/offsite-vault/ingest`, `/api/control-plane/*`); `docker-compose.control-plane.yml:171-194` (`coredns-lan` без Corefile/volume); `docker-compose.prod.yml:310,386` (PgBouncer `|| nc -z`, WAL-G absent marker в `dente-wal-push.sh:10-25`); `Dockerfile.pg18-walg:11-12,33-37` (удалённый `.sha256`), `booking-server/Dockerfile:15` (`npm install`); `deploy/docker-compose.prod.yml:26,65-72` + `deploy/Caddyfile:7,21,35,46-57` + `deploy/deploy.sh:241-244` (порт `4000` vs `4050`, отсутствует `telegram-bot-api`, `/ws/clinic → /edge`); `deploy/telegram-bot.service:11-30` (монолит на `0.0.0.0:4000`); `controlPlaneTypes.ts:15-37` (`https://pay.dentecrm.ru` отсутствует в Caddyfile).
>
> *Предыдущий срез:* `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23`, ветка `main`, `DDL 0364 APPLIED`)
> **✅ `3423bb5d44` (`B215`, `9/9 mut`, `relay tsc OK`) + `3d1ffcc4c9` (`B223`, `9/9 mut`, `shared+relay tsc OK`) + `3c59e743d5` (`B221`, `8/8 mut`):** все **`14`** прод `AbortSignal.any` в `apps/api` переведены на `combineAbortSignals`, **`2`** в `apps/web` — на `combinedAbortSignal.ts`, `httpClient.ts:221,378` — на `combineRequestAbortSignal` (**`0` вне 3 SSOT**); `scrubSecretErrorText` SSOT (`keyPoolManager.ts:106`, raw+urlEncoded); сохранён приоритет `spec.fallbackRoles` и ограничен `keptDefaultLead` только `primaryRoutes` (`manifestSigner.ts`). *Открытые хвосты:* `AbortSignal.timeout` (`api = 22` ф. / `42` хита, `web = 3` ф. / `5` хитов), `raw.once("close")` в `8` прод-файлах / `10` хитах `apps/api/src` (`B232`), `AUTH_SECRET` вместо `AUTH_TOKEN_SECRET` (`labPortalTokenSecurity:37`, `labScanDirectUpload:83`).
> *Предыдущий срез (`HEAD = 59f8aefa34`, `DocsSync-Wave22`):*
> **✅ `06829fa3b2` (`Batch210`, `9/9 mut`, `relay tsc OK`) + `e804716e80` (`Batch202`, `6/6 mut`):** единый SSOT `RELAY_RF_CLOUD_PROVIDERS` в `apps/cloud-relay/src/services/rfPolicyRouter.ts` + `manifestSigner.ts` (исключает local-подсказки из RF-слотов, `sber → gigachat`), `clearTimeout` + `scrubValidationErrorText` в `modelAdapters.ts`, `removeEventListener` в `agentRouterCore.ts`, fallback `AbortSignal.any` в `outboundCircuitBreaker.ts`, фильтрация `deprecatedModels`/`recordedUnavailable` в `resolveSealedAiGatewayRoute`. *(Хвост `14` `AbortSignal.any` закрыт в `B215 3423bb5d44`.)*
> **🔴 DR-блокер (`ROT-DDL-0365`, ждёт ОК владельца):** `17/338` таблиц PG18 без `PRIMARY KEY` (из `0176`/`0000`) вызывают **`42P10`** при **`DENTETB2` restore** (`schemaBackupRegistry.ts:421-424,785-801`, `10` непустых таблиц / `1 351` строка) и на `egisz_outbox`. До применения согласованной миграции `0365` (`scratch/proposed_restore_missing_pks.sql`, `46` чистых FK / `5` сиротских тестовых FK) аварийное восстановление из `DENTETB2` считать частично заблокированным! *(Также см. `0407f7f18a` — HTTP `Range 206/416/ETag` обновлятор и `slowFirstLaunchNotice >= 5s`.)*
> **Свежий статус продакшн-готовности (`2026-12-27`):** `8/8` облачных ККТ и `26/26` Vault переведены в fail-closed; готов потоковый `electron/bin/dente-migrate.cjs`; подключено `7` локалей включая `es-ES`; `0/0` `804н` AST. **Важно для Caddy/Nginx/Fastify при встраивании виджетов и своих доменов клиник (`lk.myclinic.ru`):** сейчас все 3 слоя жёстко ставят `frame-ancestors 'none'` и `X-Frame-Options: DENY`, а `on_demand_tls` отсутствует (`0` совпадений) — полные контракты безопасного `allowlist` и проверки `TXT/CNAME` см. в [`WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md`](./WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md).
> **Назначение:** Перевести стратегию из [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) и [`05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md) в **точные, готовые к немедленному исполнению инженерные контракты и операционный Runbook запуска первых 5–50 клиник РФ + первого экспортного рынка (`KZ`)**.

---

## ЧАСТЬ 1. БОЕВОЙ RUNBOOK РАЗВЁРТЫВАНИЯ РФ (`152-ФЗ`, `<= 25 000 ₽/мес`, `1 → 50` клиник)

### 1.1. Минимальная Производственная Топология в РФ (Selectel / Yandex Cloud, Строгая Изоляция `0 PHI` vs `PHI`)
Нельзя сажать `dente_control_plane`, `apps/website`, `relay.dentecrm.ru` и боевую медБД на один общий инстанс PG без границ — это ломает `MINE-02` и `152-ФЗ`. При этом на старте (`1–50` клиник) не нужен дорогой Kubernetes за `150 000 ₽/мес`. Оптимальная **2-узловая архитектура** (с бесшовным переходом в `Cell-Shards P1`):

| Узел / Сервис | Хостинг РФ (Selectel / YC) | Конфигурация | Что крутится | Оценка ₽/мес |
|---|---|---|---|---:|
| **Узел 1 — Edge, Control Plane & Relay (`0 PHI at rest`!)** | 1 Cloud VM (Москва / СПб, `ru-msk-1`) | `4 vCPU / 8 ГБ RAM / 80 ГБ NVMe` | `Caddy` (auto TLS + `flush_interval -1` для SSE/WS), `apps/website` (SSG `dentecrm.ru`), `apps/cloud-relay` (`relay.dentecrm.ru` + `Sealed AI Gateway Relay` + Ed25519 `ModelManifestV2` CDN), `dente_control_plane` PG18 (малый кластер, `0` ПДн!), `CoreDNS` авторитетная зона `*.lan.dentecrm.ru` | `~4 500 ₽` |
| **Узел 2 — Cell #1 Cloud SaaS (`PHI`, `152-ФЗ` УЗ-2/УЗ-3)** | 1 Cloud VM (в приватной VPC, доступ только с Узла 1 по WireGuard/VPC!) | `4–8 vCPU / 16 ГБ RAM / 200 ГБ NVMe` | `PostgreSQL 18` (`FORCE RLS`, `pg_trgm`, квартальные партиции), `PgBouncer` (transaction mode), `Valkey` (Pub/Sub + WFQ + rate-limits), `apps/api` (2 воркера), `demo.dentecrm.ru` (изолированный тенант с 2ч сбросом) | `~9 500 ₽` |
| **Объектное хранилище РФ (3-2-1)** | Selectel S3 / Yandex Object Storage | 2 раздельных бакета (`dente-releases-public` для `.exe`/`.apk`/`ModelManifestV2`/STT-весов + `dente-backups-encrypted` для шифрованных `DENTETB2` и Media Vault) | `~1 500 ₽` |
| **Внешний офсайт-бэкап** | Второй независимый ДЦ РФ (СПб ↔ Москва) | Ежедневная репликация шифрованных WAL-G / `DENTETB2` (защита от пожара/потери 1 ДЦ) | `~1 000 ₽` |
| **Связь, Домены, Мониторинг & `/demo` LLM Cap** | REG.RU / Selectel DNS + Uptime Kuma / Telegram+MAX алерт + жесткий потолок `/demo` LLM (`<= 500 ₽/д`) | DNS + алерты + базовый пул ИИ на демо | `~5 000 ₽` |
| **ИТОГО ежемесячный OPEX (`1–50` клиник)** | | | **Окупается уже с 4–5 платящих клиник!** | **`~21 500 ₽/мес`** |

*(Разовые pre-launch затраты: EV Code Signing сертификат для Windows `.exe` против SmartScreen `MINE-32`, регистрация ТЗ ФИПС 42/44 класс `MINE-23`, аккаунт разработчика RuStore.)*

### 1.2. Карта Доменов и DNS-Контрактов
- `dentecrm.ru` / `www.dentecrm.ru` → `A` Узел 1 (`apps/website` SSG, калькулятор потерь, Wheeler Hero, SEO-кластеры).
- `app.dentecrm.ru` → `A` Узел 1 (`Caddy` → приватный VPC Узел 2 `apps/web` + `apps/api`).
- `demo.dentecrm.ru` → `A` Узел 1 (изолированный демо-тенант, сброс каждые 2ч, жёсткий лимит `3` живых LLM-запроса/сессию и `500 ₽/день` глобально).
- `relay.dentecrm.ru` → `A` Узел 1 (`apps/cloud-relay` + `Sealed AI Gateway Relay` + `/manifests/model-manifest-v2.json` с Ed25519 подписью).
- `releases.dentecrm.ru` → `CNAME` Selectel S3 (`.exe`, `latest.yml`, `.apk`, `Apache-2.0` STT/Vision веса — **0 зависимости от GitHub при блокировках РКН `MINE-13`**!).
- `*.lan.dentecrm.ru` → `NS` делегировано на `CoreDNS` Узла 1: динамический A-ответ `192-168-1-50.<clinicHexId>.lan.dentecrm.ru → 192.168.1.50` + ACME DNS-01 выпуск реального Let's Encrypt wildcard-сертификата на клинику (`MINE-14` — работает на iPhone Safari без `.mobileconfig`!).

### 1.3. Release Pipeline & Canary Rollout (Защита от «Кирпича на Апдейте»)
1. **CI Build (Windows `.exe`):** `npm run typecheck` (`0`) + `check:migration-drift` (`0`) + `check:model-licenses` (`0` AGPL) + `check:med-device-redlines` (`0`) + `openapi:generate --check` (`0`) → сборка Electron NSIS → подпись **EV Code Signing** → публикация в `releases.dentecrm.ru` с `sha512` и Ed25519 подписью.
2. **Канареечная раскатка:** `dente_control_plane` отдаёт `latest.yml` по кольцам:
   - `Ring 0 (Internal / Dev ПК)` → 24ч soak;
   - `Ring 1 (1% / 2–3 дружественные клиники)` → 48ч мониторинга `crash_rate` и `kkt_error_rate`;
   - `Ring 2 (10%)` → `Ring 3 (100%)`. При росте `crash_rate > 1%` или `kkt_error_rate > 0.5%` — **автоматический стоп раскатки** и автооткат на `slot_a` (`zeroBrickFleetGuard.cjs`).
3. **Android `.apk`:** сборка release keystore + `RuStore Push SDK` primary + публикация в **RuStore** (базовое приложение; для собственных приложений клиник/сетей — строго в developer-аккаунтах самих клиник по правилам Apple `4.2.6`/`4.3`, см. [`WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md`](./WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md)).

### 1.4. Аварийный Runbook «Суббота 10:00 Утра» (5 Критических Сценариев)
| Сценарий | Автоматическая реакция системы (`0` звонков!) | Ручной Runbook если не помогло (`RTO <= 15 мин`) |
|---|---|---|
| **1. Упал интернет в клинике (`.exe`)** | Приём, расписание, одонтограмма, АТОЛ ККТ и локальная печать A4 продолжают работать на 100% в LAN; SMS/ЕГИСЗ встают в Outbox (`FE-05`). | Ничего делать не нужно — после возврата интернета Outbox сам дренируется. |
| **2. Повисла ККТ / сменился USB COM / истекла 24ч смена** | Платёж принимается в PG18 без блокировки (`8e`), чек падает в `fiscal_receipt_queue`; в кассе кнопка `Saturday Cashbox Medic` (поиск USB по VID:PID, 1-клик закрытие 24ч смены, рестарт Print Spooler). | Кнопка «Собрать обезличенный отчёт поддержки» → диагностика L0 (`V4-1`). |
| **3. РКН заблокировал Telegram / Gemini / Groq** | `OutboundCircuitBreaker` за `< 3 сек` переключает `StaffCockpit` на **MAX / VK + PWA Push**, LLM — на **YandexGPT / GigaChat**, голос — на локальный **On-Device STT** + `Tier 0`. | Обновить приоритеты провайдеров в `ModelManifestV2` на `relay.dentecrm.ru` (подтягивается клиниками за 5 мин без апдейта `.exe`!). |
| **4. Умер диск / переустановили Windows на главном ПК клиники** | На чистый Windows ставится `.exe` → ввод бумажного `Recovery Key Kit` (24-зн. Base32/QR A4, `MINE-17`) → автоскачивание последнего `DENTETB2` из Selectel S3 → полная база восстановлена за `5–10 минут`! | При наличии `Warm LAN Standby` (`HYB-04`) резервный ПК кабинета подхватывает роль сервера за `60 секунд`! |
| **5. Упал Узел 2 (Cloud SaaS PG18)** | `Caddy` отдаёт статусную страницу без 502-мусора; локальные `.exe` клиники вообще не замечают сбоя. | Восстановление из WAL-G / S3 офсайт-копии в ДЦ-2 (`RPO <= 5 мин`, `RTO <= 15 мин`). |

---

## ЧАСТЬ 2. ТОЧНЫЕ ИНЖЕНЕРНЫЕ КОНТРАКТЫ ЗАКРЫТИЯ 6 P0-БОМБ (`05_DEEP_SLIPPERY_EDGES`)

Каждый контракт ниже оформлен так, чтобы любой Неон-воркер мог взять его в 1 слот без угадывания архитектуры и довести до `100% DONE`:

### Контракт P0-1 (`FE-01`): `ChairsideSessionBarrier` при Смене Врача по PIN ([`ChairsideQuickSwitchModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/auth/ChairsideQuickSwitchModal.tsx))
- **Проблема:** `0` вызовов сброса React Query / Zustand / изоляции черновиков при смене оператора на общем ПК кабинета → утечка P&L/зарплат главврача ассистенту и риск подписания чужого черновика ЭМК!
- **Обязательный атомарный пайплайн `switchChairsideOperator(nextStaffToken, nextUser)`:**
  1. **До подмены токена (под токеном уходящего врача А):** проверить наличие `isDirty` черновика ЭМК/визита → выполнить `flushDirtyDraftToServerOrParkInIdb({ orgId, staffId: prevUser.id, visitId })` (`timeout <= 2500ms`; если офлайн — припарковать в IndexedDB под ключом с `staffId: prevUser.id`, чтобы врач Б его никогда не увидел!).
  2. **Смена токена + `ChairsideSessionBarrier` (`resetRoleScopedClientState`):**
     - `setCachedAuthTokens({ staffToken: nextStaffToken, ... })`;
     - `clinicQueryClient.cancelQueries()` + `clinicQueryClient.clear()` (100% сброс кэша предыдущей роли — P&L, DLP, зарплаты, списки!);
     - сброс чувствительных Zustand-слайсов (`analytics`, `finance`, `settings`, `activeVisitDraft`, `selectedPatient` если новая роль не имеет права `patients.read`);
     - `emitClinicEvent("dente:staff-session-switched", { prevUserId, nextUserId, nextRole })`;
     - если текущий `window.location.hash` запрещён для `nextRole` (проверка через канонический `canRoleAccessRoute` из `routeUtils.ts`) → немедленный `navigate("#schedule")`.
  3. **Обязательный 6Г-тест (`chairsideQuickSwitchIsolation6G.test.tsx`):** доказать, что после переключения `owner → assistant`: (а) кэш `["analytics","pnl"]` пуст (`undefined`), (б) черновик врача А сохранён/припаркован под `prevUser.id` и не доступен врачу Б, (в) экран `#analytics` автоматически переключён на `#schedule`.

### Контракт P0-2 (`DB-01`): Аудит и Бронирование `38` `ON DELETE CASCADE` в `14` Финансово-Клинических Схемах
- **Жёсткое правило классификации всех 38 каскадов в `14` файлах (`v3F1F2FiscalAndFleet`, `billingPaymentsAndFiscalSchema`, `billingInvoicesSchema`, `visitsSchema`, `documents`, `outpatientCore`, `egiszSyncSchema`, `prescriptionsAndDrugsSchema`, `loyaltyBonusesTable`, `referralsAndCertificatesTable`, `familyGroupsTable`, `inventorySupplierInvoicesTable`, `patientMedicalData`, `patientDuplicateDecisionsTable`):**
  - **Оставить `onDelete: "cascade"` ТОЛЬКО** для чистых технических/эфемерных строк черновиков и таблиц-связок (напр. `patient_duplicate_decisions`, незафиксированные `draft` строки).
  - **Перевести на `onDelete: "restrict"` + `archived_at` (soft-archive)** ВСЕ ссылки от юридически и фискально значимых записей: `payments`, `fiscal_receipt_queue`, `payment_fiscal_line_allocations`, `fiscal_saga_attempts`, `patient_invoices`, `visits`, `outpatient_records`, `documents`, `egisz_outbox`, `prescriptions`, `loyalty_transactions`, `gift_certificates`!
  - Добавить **SQL-триггер `prevent_hard_delete_legal_records()`** в ближайшую свободную миграцию (`0347` или security-патч), запрещающий `DELETE` для `status IN ('paid','fiscalized','issued','signed','sent_to_egisz')` даже при ошибке в API (защита `54-ФЗ` 5 лет / `323-ФЗ` 25 лет).

### Контракт P0-3 (`DB-07`): `DiskSpaceSentinel` в [`electron/src/embeddedServerSupervisor.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/embeddedServerSupervisor.cjs)
- **Проблема:** Переполнение диска `C:` КЛКТ-томами и бэкапами роняет PG18 в `PANIC` при записи WAL!
- **Контракт:**
  - Фоновая проверка `fs.promises.statfs(dataDir)` каждые `5 минут` (с `.unref()`):
    - `freeBytes >= 15 GiB` → `tier: "ok"`;
    - `5 GiB <= freeBytes < 15 GiB` → `tier: "warn"` (тихий баннер владельцу/админу + совет включить Cold Media Offload в S3);
    - `2 GiB <= freeBytes < 5 GiB` → `tier: "critical"` (**жёсткий стоп** новых DICOM/STL импортов и фоновых локальных копий `DENTETB2` с честной ошибкой `507 InsufficientStorageDiskGuard`, но **приём, касса и PG18 WAL продолжают работать!**);
    - `freeBytes < 2 GiB` → `tier: "emergency"` (авто-очистка временного кэша `scratch/` / `.trash/` / старых логов > 7д + громкий алерт ИТ-админу).
  - Экспозиция статуса через `GET /api/system/disk-health` и Electron IPC `dente:disk-health` + реальный unit-тест `diskSpaceSentinel.test.ts` (mock `statfsFn` DI).

### Контракт P0-4 (`BE-01` + `BE-02`): `Outbox Schema Evolution` & `Field-Level 3-Way Merge`
- **Outbox Envelope v2 (`packages/shared/src/sync/outboxEnvelope.ts`):**
  - Каждая мутация в `dente_clinic_outbox_v1` включает `{ mutationId, payloadSchemaVersion: 2, clientAppVersion, entityType, entityId, baseEntityVersion, patchFields, idempotencyKey }`.
  - На сервере (`apps/api/src/services/sync/outboxUpcasterRegistry.ts`): чистая цепочка `upcastPayload(entityType, fromVersion, payload)` вызывается **ДО** `.strict()` Zod-валидации!
  - При неисправимом `4xx` мутация никогда не удаляется молча — переходит в статус `"quarantined"` в `OfflineSyncGuardModal` с показом точного поля ошибки и кнопкой «Исправить и отправить».
- **Field-Level Merge (`409 Conflict`):**
  - Для одонтограммы: мутации всегда гранулярны по `toothFdi` (а не перезапись всего массива 32 зубов).
  - Для `visits` и `treatment_plans`: если `baseEntityVersion < server.rowVersion`, сервер сравнивает `changedKeys(base, client)` vs `changedKeys(base, server)`: при пустом пересечении — **тихий автоматический 3-way merge** и `200 OK` с новым `rowVersion`; при пересечении одного поля — честный `409 Conflict { serverEntity, conflictingFields }` → `ConflictResolutionSheet`.

### Контракт P0-5 (`I18N-02/03/04`): Глобальный Фундамент Без Паралича (`Voice Notations + Structured ApiError + i18n_json`)
1. **Закрытие клинической бомбы `Universal #14 vs FDI #14` (`I18N-02`):**
   - В [`apps/web/src/services/voice/dentalGrammar/`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/voice/dentalGrammar) и [`packages/shared/src/clinical/speech/toothSpeechGrammar.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/clinical/speech/toothSpeechGrammar.ts) добавить обязательный параметр `notation: ToothNotation = "fdi"` (`"fdi" | "universal" | "palmer"`).
   - Парсер переводит распознанный номер через канонический `toCanonicalFdi(rawToken, notation)` из `@dental/shared/intl` ДО возврата результата! В `systemPromptBuilder.ts` передаётся активная нотация клиники + строгий запрет путать входную нотацию врача с каноническим FDI при вызове `updateToothStatusTool`.
   - Регресс-тест: `"tooth 14 caries"` при `notation: "universal"` ОБЯЗАН вернуть `fdi: 26`, а при `notation: "fdi"` — `fdi: 14`!
2. **Обратно-совместимый `Structured ApiError` (`I18N-03`):**
   - Единый хелпер `sendLocalizedApiError(reply, status, { code, params, retryable, recoveryAction, fallbackMessage })` на бэке + приоритет `t('apiErrors.' + code, params)` в `apps/web/src/lib/apiResponseHandler.ts` (ломает `0` существующих экранов, позволяет плавно заменить 1 973 русскоязычных файла бэка!).
3. **Мультиязычные справочники (`I18N-04` в `DDL 0345 INTL-01`):**
   - Колонка `i18n_json JSONB NOT NULL DEFAULT '{}'::jsonb` в `service_catalog_items`, `clinical_protocol_templates`, `message_templates`, `document_templates` + `Noto Sans` & `Noto Sans Arabic` WOFF2 в `DentePrintEngine` + Pseudo-Locale `+40%` режим в `check:ui-xray`.

### Контракт P0-6 (`I3-KZ`): «Первый Зарубежный Рынок за 30 Дней — Казахстан (`CountryCompliancePack("KZ")`)»
- **Почему Казахстан — идеальный первый экспортный плацдарм (`2027 Q2`):**
  1. Большинство врачей работают на русском (`ru`) + обязательные гос. бланки/чеки на казахском (`kk`) и русском — **идеальный боевой тест нашего `4-Locale Context` и `i18n_json`!**
  2. Высокие чеки в Алматы/Астане (сравнимы с Москвой/СПб), платежеспособные частные клиники, отсутствие сильного современного конкурента с 3D КЛКТ + ИИ + Local-First `.exe`.
  3. Валюта `KZT` (тенге, `2` знака, уже в `0321`), часовой пояс `Asia/Almaty` (`UTC+5`, без DST), понятный набор адаптеров:
     - `identitySchema`: `ИИН` (12 цифр, контрольная сумма) для физлиц и `БИН` (12 цифр) для юрлиц;
     - `fiscalAdapter`: **`Webkassa` / `ОФД Казахтелеком`** (облачная ККМ по REST API — проще и быстрее, чем USB-драйверы!);
     - `paymentAdapter`: **`Kaspi Pay / Kaspi QR`** (главный платёжный метод в КЗ — 85% оплат в клиниках!);
     - `regulatoryAdapter`: скрытие РФ-вкладок (`ЕГИСЗ`, `МДЛП`, `КНД 1151156` → **`0px`**!) и подключение базовых бланков Минздрава РК + экспорта для `Damumed`.
- После обкатки `KZ` по той же модульной архитектуре `CountryCompliancePack` открываются **Узбекистан (`UZS` + `Soliq` + `Payme/Click`)**, **ОАЭ/КСА (`AED/SAR` + `RTL` + `ZATCA Phase 2` + `NABIDH/Malaffi`)** и **ЕС (`EUR` + `GDPR` + `TSE/Peppol` + `FHIR R4`)**!
