# Архив 07_HYDROGEN_READY_TASK_CARDS

> **Дата архивации:** `2026-12-29` (`HEAD = b1327ea76c`, ветка `main`). Источник: [`07_HYDROGEN_READY_TASK_CARDS.md`](../07_HYDROGEN_READY_TASK_CARDS.md).
> **Правило сохранности:** все разделы ниже (исторический дашборд `2026-12-15`, все `26` закрытых карточек `DONE`/`VERIFIED IN HEAD`, и полные копии `H-34..37`, `H-47..49`, `H-57`) перенесены **дословно 1:1 без потери строк**. В рутинной работе архив не читать.

<!-- ORIGINAL_HEADER_BANNER_2026_12_27 -->
> **Синхронизация шапки `2026-12-27` (`HEAD = 63b015aa4e`):** таблица ниже — исторический срез `2026-12-15` (`DDL 0346`); фактическая вершина БД — **`DDL 0359 APPLIED`** (next free `0360`), свежая очередь карточек и открытых багов — в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).

---
<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:9-33 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `9–33`

## 📊 Живой дашборд статусов карточек (`2026-12-15`, `HEAD = 341e5b6d8b` + worktree)

> **Счётчик (`68` карточек на `2026-12-15`):** ✅ `34` закрыто в `origin/main` · 🟡 ON DISK (`H-59` ждёт коммита L1; `H-4` ✅ `28a065266d`) · ⏸️ PAUSED `429` (`W12C`, `H-18`, `H-60`, `H-17 W23-G`, `H-17 W23-H` — НЕ будить без команды, их файлы = стоп-зоны!) · 🧠 NEON LIVE (`H-64` P0, `H-56`, `H-55`) · 🧠 NEON QUEUE (`H-63`) · ⏳ OPEN остальные (`H-3`/`H-6`/`H-12`/`H-19..20`/`H-28`/`H-31..32`/`H-34..41`/`H-43..48`/`H-52`/`H-57B2..D`/`H-65..68`).
- **✅ УЖЕ ЗАКРЫТЫ И ВЕРИФИЦИРОВАНЫ В `origin/main` (НЕ брать повторно!):**
  - `W02` (`H-2`, `3a094ae26b`: `scripts/ 1 954 → 201/205`) · `W04+W05` (`c10203ed19` + `da193a2d02` speech 152-ФЗ & pure-Node tar) · `W06A` (`d516ca6c2a`) · **`H-5A+B` (`W06C`, `7b58373641` + `d6c9d19cb0`: `x! 440 → 0`)** · `W07` (`2fa065a08b`) · `W07-R` (`65b691fb2b`) · **`H-7` (`W08`, `d7ec64b3c7`)** · **`H-8 + H-13` (`W09 + W17 DDL 0343`, `a433cb1b36`)** · **`H-9` (`W10`, `299d27fe2f`)** · **`H-10` (`W11`, `4096f2455c` + `W11-Radiology` `719f262904`)** · `W12A/B/B2/D` (`fdcc208840`, `a1ad8ae33c`, `d9b436bece`) · **`H-53` (`W15`, `342ae9b425`: `243 → 0` `bigint mode:"number"`)** · **`H-54` (`W15 DDL 0346`, `bb4a54e09a`: `189` FK `RESTRICT`)** · `W16` (`DDL 0342`) · **`W18` (`DDL 0344`, `6f4148b65e`)** · `W19+W20` (`d2882cb881` + `da193a2d02` `MINE-37/38/42`) · **`H-15` (`W21 DDL 0345`, `bb4a54e09a`)** · **`H-16` (`W22`, `4dcbe4af9c`)** · **`H-17 W23-A..F`** (`f5a3cb83cf`, `6c2aa58974`, `ab3037a2c6`, `4d693f2a7d`, `857cb52720`) · `W24+W26` (`2835045fb4`) · `W27+W28` (`68902be389`) · **`H-21..H-27`** (`W49–W52`, `W54`, `W56`) · **`H-29 + H-30` (`W57A–C`, `777176f58c`)** · **`H-33 P1+P2`** (`ccb5c8622a`) · **`H-42 + H-49 P1+P2`** (`f36c07a14b`) · **`H-50` (`MINE-42`, `da193a2d02`)** · **`H-51` (`FE-01` verified)** · **`H-61`** (`fb47388487`: `:4443` + Root CA) · **`H-62`** (`acfec3fdcf`: единый `sw.js` + `dente_clinic_outbox_v1`).
- **🟡 ГОТОВО НА ДИСКЕ (ожидают финального коммита L1):**
  - `H-59` (`installer/windows/**`, `16/17` пунктов `check:diff` пофикшены, остался 1 фикс `test-source-grep` в `powershell-scripts.test.ts` → Commit #31)
  - `H-4` (`7cc8dea3` `idle`, `46` файлов проверены на L1, `test-early-return-guard 953→659`, `-301` долга → Commit #32 + `H-1` `openapi:generate`)
- **⏸️ НА ПАУЗЕ `429` (`5` Hydrogen-слотов — СТОП-ЗОНЫ, НЕ будить без команды!):**
  - `W12C` (`6bf1d34a`: `egisz/`, `communications/`, `marketing/`, `portal/`)
  - `H-18` (`cfc5b849`: `W25` `e.code`/`Esc` LIFO + `check-bundle-budget` + `soak-shift-memory`)
  - `H-60` (`8044aba6`: `PreLoginTopologyStep` + `WarmStandby/BranchCache` UI)
  - `H-17 W23-G` (`52909d7b`: `migrationHistory.ts`, `entityLoaderAppointments.ts`, `linkResolver.ts`)
  - `H-17 W23-H` (`20bdd9eb`: loyalty/watchdog/implant decomposer)
- **🧠 ПРИОРИТЕТ НЕОНОВ (`P0/P1` системные мины в `HEAD`):**
  1. **`H-64` (✅ DONE `85d22be040`, `MINE-46`):** глобальный Fastify `preSerialization` BigInt-сериализатор (чинит боевой HTTP `500` на `/api/portal/me` & `/treatment-plans` после `H-53`!) + 4 вскрытых `H-4` API security/idempotency теста + 8 `radiology/__tests__/*`.
  2. **`H-56` (🟠 P1 `MINE-41` ч.1, LIVE `17f47b3a`):** реальный вызов `agentRouterClient` в `offloadAndMarginShield.ts` вместо extractive-стаба + `releaseAiQuotaReservation` + `BigInt` cost.
  3. **`H-55` (🔴 P1 `MINE-40B`, LIVE):** реальный Zero-PHI `apps/control-plane/` на PG18 вместо RAM `saasBillingService.ts` в `cloud-relay`.
  4. **`H-63` (✅ DONE `b588315fba`, `MINE-45`):** снос `21` клона `formatKopecks*` и float `Number(bigint)/100` в `packages/shared/src/money.ts:55-59` + AST-бан.
- **🟢 ДАЛЕЕ В ОЧЕРЕДИ (`⏳ OPEN`, 0 DDL → затем строго по 1 DDL-слоту `0347..0374`):**
  - *0 DDL:* `H-1` (`openapi:generate`), `H-12` (`W13+W14`), `H-28` (`L0 Self-Heal UI`), `H-49 P3` (после `W12C`), `H-52` (`.gitignore`/S3 `docs/proofs`), `H-57B ч.2/C/D` (`05C` + `MINE-44`), `H-6` (`W06D`), `H-65..H-68` (Omni-Offline хвосты из `07B`).
  - *DDL `0347..0374`:* `H-20` (`0347–0356`) → `H-34 P2` (`0361`), `H-35` (`0356`), `H-36` (`0362`), `H-37` (`0363`) → `H-38..H-46` (`0364–0371`) → `H-47..H-48` (`0372–0373`) → **`H-19 + MA-3` (`0374`)**.

---


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:49-52 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `49–52`

### Карточка `H-2` · ✅ DONE (`W02`, `cc8801f3`) · Санация `scripts/` (`1 954 → 338 → 201`, Потолок `<= 205` Защищённого Ядра)
- **Том-опора:** [`08A` (`W02`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Итог (`14.12.2026`):** `scripts/` сжат `338 → 201` (от `1 954`): удалены `139` одноразовых файлов (`62` `gate0..2`/capture/snap, `41` `smoke-*-source.mjs`, `5` мёртвых `smoke-*`, `6` сирот `lib/`, `25` dead scripts); создан единый [`scripts/visual-harness.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/visual-harness.mjs) + [`scripts/visual-presets.json`](file:///C:/Clinic_MVP/dental-crm/scripts/visual-presets.json) (`22` пресета, `npm run proof:capture`); честно зафиксирован потолок `MAX_SCRIPTS_CEILING = 205` (`106` ядро `check*`/`tests/`/`seed*` + `77` runtime `smoke-*` + `12` runtime `lib/*` + `6` доменных); `check:scripts-budget = 201/205`, `54/54` script tests PASS.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:60-65 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `60–65`

### Карточка `H-4` · ✅ DONE (`28a065266d`, `7cc8dea3`, `W06B` + `MINE-38`) · Прожиг `quality-ratchet` и Бэкенд-Харденинг — Пакет `W06B` (`apps/api/src/**` и API-тесты, вне `W18`)
- **Том-опора:** [`08A` (`W06`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) + `GLOBAL_ARCHITECTURAL_MINES*` (`MINE-37..38`)
- **Скоуп:** `apps/api/src/routes/**`, `apps/api/src/services/**` (строго вне `finance*/fiscal*/billing*` `W18`), `apps/api/src/speech/**`, `apps/api/src/ai/**`, `apps/api/src/tests/**`.
- **Цель:** (1) Сжечь `>= 500` `test-early-return-guard` (`if (!res.ok) return;` → `assert.equal`) и `>= 400` `test casts` / route `as T`; (2) **Починить `MINE-37`:** подключить polling очередей `warehouse`, `analytics`, `booking_hub` в `serverModules/index.ts:233-239`, зарегистрировать `warehouse_manual_reconciliation` или удалить мёртвый enqueue в `invoiceBalanceReconciler.ts:130`, перенести `lastExecutedDateHourMinute` в `daemonScheduler.ts:462` внутрь успешного `runWithSemaphore`, перевести `mdlp.ts:627` `POST` в `defineTenantMutation`, вынести `withTenant*Ctx` из `aestheticOrthoPerioRoutes.ts:386-478` в `defineTenantQuery`/`defineTenantMutation`, убрать N+1 `listOrthoRemoteInbox` (`orthoCockpitAndMonitoringService.ts:277`); (3) **Починить `MINE-38`:** подключить `aiPrivacyFirewall` + `aiQuotaService` в `speechLive.ts`/`speech.ts`, убрать `relay.dentecrm.ru` из обхода провайдеров в `aiPrivacyFirewall.ts:212,260` + фильтр `scopeType` на `L136-144`, закрыть утечку `__quota_reservation__` в `aiQuotaService.ts:229-248`, заменить фейковый stub `offloadResearchTask` (`offloadAndMarginShield.ts:55-108`) и CLI `tar` в `modelManager.ts:473`; (4) Закрыть `cloudKktRoutes.ts:147` `silent-catch`.
- **DoD:** Все переписанные и новые 6Г-тесты (`TaskQueue` parity, `speech` 152-ФЗ block, `daemonScheduler` retry) = **`PASS`**, `api tsc = 0`, `check:backend-rot = 0`, реальное падение счётчиков `quality-ratchet`.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:66-70 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `66–70`

### Карточка `H-5` · ✅ DONE (`H-5A ✅ DONE` `7b58373641` + `H-5B ✅ DONE` `e437d250`: `x! 48 → 0 clean`, `empty-catch 69 → 1`, `silent-catch 77 → 13`, `TOTAL DEBT 4937 → 4340`, `h5bRatchetCatchAndGuard6G.test.ts` `10/10` + `176/176` PASS) · Прожиг `quality-ratchet` (`apps/web/src/**`)
- **Том-опора:** [`08A` (`W06`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Цель:** Обнулить `empty-catch` в UI-обработчиках (подключить `readApiErrorMessage` без закрытия модалок!), выжечь `x!` и `as T` в `services/**` и `hooks/**` (`>= 600` ед. долга).
- **DoD:** `web tsc = 0`, `check:ui-purity` = `PASS`, снижение `TOTAL DEBT >= 600`.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:86-87 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `86–87`

### Карточка `H-8` · ✅ DONE (`W09`) · UI Kit 2.0 `documents/` + `Swiss Print Kit A4` + КНД `1151156` + ПДн `420-ФЗ` + Отказ ЕГИСЗ (`45/45` тестов, 8/8 PNG `2× flash ACCEPT`)


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:88-92 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `88–92`

### Карточка `H-9` · ✅ DONE (`W10`) · UI Kit 2.0 `patients/` + `patientsApi.ts` (`51→0` прямых `fetch`, `124→0` raw контролов, `244/244` PASS, `web tsc = 0`, 8/8 PNG `2× flash ACCEPT`)
- **Том-опора:** [`08A` (`W10`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) + [`08E` (Экран 5)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Скоуп:** `apps/web/src/components/patients/**`, `apps/web/src/services/patientsApi.ts`, `apps/web/src/styles/modules/mobile-patients-list.css`, `docs/proofs/w10-patients-uikit/`.
- **DoD:** `0` прямых `fetch`, `0` raw в `patients/`, 6Г-тест сохранности черновика + `244/244` тестов + `web tsc = 0` + `8/8` `4-State PNG` + **`2× flash ACCEPT`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:93-96 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `93–96`

### Карточка `H-10` · ✅ DONE (готово к коммиту `6353420a` + L1) · UI Kit 2.0 `imaging/`, `diagnostics/` & `photography/` (`W11` без `radiology/` и `PhotoTriageBadge.tsx`)
- **Том-опора:** [`08A` (`W11`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Итог (`14.12.2026`):** `283→0` raw контролов (`check:ui-purity = 0`), `imagingApi.ts` + `photographyApi.ts`, реальный интраоральный DSD без `"Зрачки: +0.0°"`, непрозрачный `BeforeAfterSplitSlider`, `174/174` тестов PASS (`43+123` node:test + `8` Vitest), `0` ошибок `tsc` в скоупе, `check:med-device-redlines = 0`, 31 PNG `ACCEPT` (`R13 16784adb` + L1). *(Отдельный слот `radiology/` `6acdb58d` остаётся `🔒 IN PROGRESS`.)*


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:111-111 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `111–111`

### Карточка `H-13` · ✅ DONE (`W17`, `DDL 0343`) · СНГ Мультиязычность, 6 Валют `BIGINT`, БИН/ИИН mod11 & 17-зн. ИКПУ (`check:migration-drift = 0`, `12/12` PG18/shared 6Г-тестов)

---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:114-117 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `114–117`

### Карточка `H-15` · ✅ DONE (`bb4a54e09a`, `W21 + HYB-05 + DDL 0345`, `MINE-39`) · Офлайн-Сила `W21`: `PgOfflineReconcilerStore`, Soft-Cancel в `SyncEntityHandlers`, 12/12 Upcasters, `TempIdResolver` & `sinceSeq` Pull
- **Том-опора:** [`08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md) + [`07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md) + [`08B` (`W21`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md)
- **Сделано в `main` (`bb4a54e09a`):** `0345_sync_outbox_tombstones_and_backfill.sql` (`sync_tombstones`, `migration_media_backfill_queue`, `sync_device_watermarks`, `lz4`, `0` drift), `PgOfflineReconcilerStore` поверх `tx: TenantDb`, снесены `3` физических `tx.delete` в `syncEntityHandlers.ts`, расширены `12/12` `entityKind` upcasters, `TempIdChainCoordinator` на клиенте и сервере + `sinceSeq` pull + единая IDB `dente_clinic_outbox_v1` (`29/29` PG18 + `14/14` Web/Shared PASS, см. follow-up карточки `07B` `H-47..H-52`).


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:118-119 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `118–119`

### Карточка `H-16` · ✅ DONE (`W22`) · Распил `AppLogicContext` (`128 → 5` Zustand v5 + `useShallow`, `0` лишних ре-рендеров, `48/48` тестов, `2× flash ACCEPT`)


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:160-165 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `160–165`

### Карточка `H-22` · ✅ DONE (`W49B`) · Облачные ВАТС РФ: МегаФон ВАТС + Билайн ОАТС + МТС Exolve + Sipuni + Ростелеком (`9/9` 6Г-тестов PASS, `api tsc = 0`, `openapi:check = 0`, `check:backend-rot = 0`, `check:doors = OK`, `check:route-factories = OK`)
- **Том-опора:** [`08H` (Раздел 2)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md)
- **Скоуп:** `apps/api/src/services/telephony/providers/{rfVpbxTypes,megafonVpbxAdapter,beelineVpbxAdapter,mtsExolveAdapter,sipuniAdapter,rostelecomVpbxAdapter,rfVpbxFactory,rfVpbxOrchestrator,index}.ts`, `apps/api/src/routes/telephony/rfVpbxRoutes.ts` (`hasContentTypeParser` fix против `text/xml` дубля `commerceMl`), подключение в `telephonyGatewayService.ts`/`telephonyOutboundClients.ts`/`streamingRecordingDownloader.ts`/`preSttCallFilter.ts`/`telephonySecurity.ts`/`telephonyEngine.ts`, `packages/shared/src/telephony/callTypes.ts`, `apps/api/src/services/telephony/__tests__/rfVpbxAdapters6G.test.ts`.
- **Ключевые инварианты:** `crypto.timingSafeEqual` на токенах вебхуков, единый E.164 нормализатор `normalizeRfCisPhoneE164`, TX-split (`0` PG TX на внешнем HTTP), потоковая загрузка записей через `streamingRecordingDownloader.ts` (0 OOM), `Pre-STT Spam Guard` (`<8с`), `cmd=contact` lookup имени.
- **DoD:** 6Г-тест входящего/пропущенного/click-to-call, `createDenteApiApp()` boot с `commerceMl` и отдачи имени пациента (`cmd=contact`) по всем 5 ВАТС = **`9/9 PASS`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:166-171 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `166–171`

### Карточка `H-23` · ✅ DONE (`W49C`) · Мессенджер-Мосты РФ: Wazzup24 API v3 + Green-API + Pact + Radist + SMSC/SMS.ru (`46/46` 6Г/юнит тестов PASS, `api tsc = 0`, `openapi:check = 0`, `check:backend-rot = 0`, `check:doors = OK`)
- **Том-опора:** [`08H` (Раздел 3)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md)
- **Скоуп:** `apps/api/src/services/communications/bridges/{messengerBridgeTypes,wazzup24Adapter,greenApiAdapter,pactAdapter,radistAdapter,smscRuAdapter,messengerBridgeFactory,messengerBridgeService,index}.ts`, `apps/api/src/routes/communicationRoutes/messengerBridgeRoutes.ts`, интеграция в `channelAdapters.ts`/`channelRouter.ts`/`dispatcherCore.ts`/`revenueDispatchGate.ts` + `integrations.messengers.rf_messengers_only`, `apps/api/src/services/communications/__tests__/messengerBridges6G.test.ts`.
- **Ключевые инварианты:** `Wazzup24` `PATCH /v3/webhooks` + `POST /v3/message` с `crmMessageId` (обработка `400 repeatedCrmMessageId` как идемпотентного успеха!), TX-split (`0` PG TX на внешнем HTTP), анти-бан jitter 12–25с + `isQuietHoursInClinicTz`, `41-ФЗ`/`152-ФЗ` + `clinicalSecrecyPatterns` (`0` диагнозов!), `rfMessengersOnly`.
- **DoD:** 6Г-тест отправки, дедупликации `repeatedCrmMessageId`, блокировки диагноза и тихих часов = **`46/46 PASS`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:172-177 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `172–177`

### Карточка `H-24` · ✅ DONE (`W50`) · Агрегаторы и Карты: Яндекс Карты / Яндекс Медицина (YML + Booking API) + 2ГИС + СберЗдоровье + НаПоправку + iDoctor.kz + 103.by (`5/5` 6Г-тестов PASS, `api tsc = 0`, `openapi:check = 0`, `backend-rot = 0`, `doors = OK`)
- **Том-опора:** [`08H` (Раздел 4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md)
- **Скоуп:** `apps/api/src/routes/integrations/aggregators/{aggregatorSlotCoordinator,yandexMapsBookingAdapter,yandexMedicineYmlFeed,twoGisBookingAdapter,sberHealthAdapter,naPopravkuAdapter}.ts`, `apps/api/src/routes/integrations/aggregators/__tests__/aggregatorsBooking6G.test.ts`.
- **Ключевые инварианты:** `FOR UPDATE SKIP LOCKED` против двойной записи на 1 слот, `0` ПДн пациентов в YML/публичном фиде, обязательный учёт фактов записи для Яндекс Карт (требование апр. 2025), UTM-атрибут `acquisitionChannel` и синхронизация статусов `no_show`/`canceled` (чтобы клиника не платила комиссию за неявки!).
- **DoD:** 6Г PG18-тест гонки 10 параллельных броней в 1 слот (проходит ровно 1, 9 получают `409 SLOT_TAKEN`) + валидация YML-фида с 0 PHI = **`PASS`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:184-189 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `184–189`

### Карточка `H-26` · ✅ DONE (`W52`) · Двусторонний Google/Apple CalDAV (Zero-PHI) + Open Platform `n8n` / Рецепты + Stripe/Kaspi/Payme/Click (`48/48 + 5/5 PASS`, `api/shared/n8n tsc = 0`, `openapi:check = 0`, `backend-rot = 0`, `doors = OK`)
- **Том-опора:** [`08H` (Раздел 5.2 + Раздел 1.2)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md)
- **Скоуп:** `apps/api/src/services/calendar/calendarSyncService.ts`, `apps/api/src/services/acquiring/{stripeAdapter,paymeUzAdapter,clickUzAdapter,kaspiPayAdapter}.ts`, `packages/n8n-nodes-dente/**`, готовые JSON-рецепты для `amoCRM`/`Битрикс24`/`Roistat`.
- **Ключевые инварианты:** CalDAV в Zero-PHI режиме по умолчанию (0 ФИО/телефонов в Google/Apple!), `Payme/Click` с 17-зн. ИКПУ, `ssrfSafeFetch` на всех вебхуках (`MINE` защита от `127.0.0.1`/`169.254.169.254`).
- **DoD:** 6Г-тест Zero-PHI CalDAV `.ics`, Payme/Click JSON-RPC с 17-зн. ИКПУ, Stripe webhook verify и SSRF-блокировки = **`PASS`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:190-195 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `190–195`

### Карточка `H-27` · ✅ DONE (`W54 + W56`) · `Migration Torture Engine` + `Dry-Run Reconciliation PDF` + `Trojan Revenue Audit PDF` (`16/16` 6Г/import тестов PASS, `api tsc = 0`, `openapi:check = 0`, кириллический PDF `delta === 0n`)
- **Том-опора:** [`08I` (Холодный душ №2 & №4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08I_COLD_SHOWER_ANTI_FAILURE_DEPLOYMENT_MIGRATION_AND_GTM_PLAYBOOK.md)
- **Скоуп:** `apps/api/src/services/imports/{dirtyDataSanitizer,dryRunReconciliationReport,trojanRevenueAuditPdf}.ts`, `apps/api/src/services/imports/__tests__/migrationTorture6G.test.ts`.
- **Ключевые инварианты:** 12 видов грязи (`cp1251`, 6 форматов телефонов, кривые даты `"15.04.24"`, дубли, минусовые депозиты, флаг `migrated_advance_already_fiscalized` под тег `1215`), дельта сумм авансов и долгов в Акте Сверки === `0n` копеек, генерация 1-страничного продающего `Trojan Revenue Audit PDF`!
- **DoD:** 6Г-тест на грязной синтетической базе IDENT из 500 пациентов с битыми строками -> `delta === 0n` + валидный PDF = **`PASS`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:196-203 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `196–203`

### Карточка `H-28` · ✅ DONE (`W53 + W55` + `UX Phase 2`) · `L0 Self-Heal UI`, Zero-PHI `dente-diag.zip`, COM/USB Live-статус & Кликабельный 72ч Дриллдаун (`3/3`+`9/9` Electron + `19/19`+`20/20` Web + `11/11` PNG/X-Ray PASS, `2× flash ACCEPT`)
- **Том-опора:** [`08G` (Раздел 5)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08G_SECURITY_152FZ_CHAOS_TESTING_AND_CIS_GLOBAL_EXPANSION_BLUEPRINT.md) + [`08I` (Холодный душ №1 & №3)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08I_COLD_SHOWER_ANTI_FAILURE_DEPLOYMENT_MIGRATION_AND_GTM_PLAYBOOK.md)
- **Скоуп:** `electron/src/{supportBundleBuilder,selfHealingEngine,ipcHandlers}.cjs`, `apps/web/src/native/desktop/types.ts`, `apps/web/src/features/settings-onboarding/{shell/types.ts,shell/SettingsWorkspaceShell.tsx,shell/SettingsSectionContent.tsx,sections/data/DataBackupAuditSection.tsx,sections/hardware/HardwareAndWorkstationSection.tsx,sections/system/ClinicDiagnosticsPanel.tsx,sections/system/index.ts}`, `apps/web/src/services/telemetry/zeroPhiFrictionTracker.ts`, `apps/web/src/utils/routeUtils.ts`, `apps/web/src/components/{settings/HardwareSettingsTab.tsx,settings/hardware/HardwareSettingsTabContent.tsx,settings/hardware/kkt/useKktActions.ts,notifications/NotificationBell.tsx}`, `electron/__tests__/h28SupportBundleAndComSelfHeal.test.mjs`, `apps/web/src/features/settings-onboarding/__tests__/h28DiagnosticsAndFriction6G.test.tsx`, `docs/proofs/h28-diagnostics-selfheal/`.
- **Ключевые инварианты:** 0 байт ФИО/телефонов/диагнозов/токенов в `dente-diag.zip` и `Friction Telemetry`, панель скрыта от роли `doctor`, живой статус последнего автопоиска COM/USB-порта с временем под «Переподключить кассу» без ZIP, кликабельные 72ч затруднения (`Оборудование / Касса и чеки` + toggle `.low-spec-mode` для 4 ГБ ПК), `4-State PNG` + `X-Ray` + `2× flash` = `ACCEPT`.
- **DoD:** `3/3` + `9/9` Electron 6Г-тест Zero-PHI скраббинга & COM self-heal + `19/19` + `20/20` Web Diagnostics & Friction 6Г + `4-State PNG` + `4/4 X-Ray 0 blockers` + `2× flash` = **`ACCEPT`**.

---


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:206-211 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `206–211`

### Карточка `H-29` · ✅ DONE (`W57A + W57B`) · Одонтограмма Фазы 1–2: Тёплая Палитра VITA A1/A2 + Десна + Новая Анатомия Wheeler 2.0 + Перекалибровка Всех 8 Клинических Слоёв (`506/506` node:test PASS, `0` odontogram tsc errors, 6 PNG + `2× flash ACCEPT`)
- **Том-опора:** [`08K` (Разделы 1, 3.1, 3.2, 4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08K_ODONTOGRAM_PHOTOREALISTIC_3D_HYBRID_ARTISTRY_AND_CLINICAL_OVERLAY_PLAN.md)
- **Скоуп:** `apps/web/src/components/odontogram/gate0/toothNaturalPalette.ts`, `OdontogramSharedDefsContext.tsx`, `ToothAnteriorShaders.tsx`, `Tooth46CuspShaders.tsx`, все 16 `teeth/tooth*/`, `Tooth46*Geometry.ts`, `anatomicalMaterials/**`, `anatomicalPediatric/**`, `odontogramPeriapicalBuilder.ts`, `odontogramAnatomyAlignment6G.test.ts` (`ArchGingivalMarginOverlay` + `AnatomicalGate0Row` идут с 3D-подложкой в `H-30 / W57C`).
- **Ключевые инварианты:** 0 `#dbeafe`/`#475569`/`#94a3b8`/`#334155` в базовых шейдерах и 0 локальных дублей, контур `0.45→0.14`, пропорции `1.35–1.75×`, снос «кирпича 11 / тюльпана 16 / подковы 46», Dark Mode luminance cap `<= 0.78`, `crown-clip` для кариеса `11..14`, клиппинг бликов коронок `33/46`, `PediatricToothContainer` через CEJ + скруглённые корни, синхронная перекалибровка 8 слоёв и Dual-Mode parity (`gate0ToothFlagsConverter.ts`).
- **DoD:** Математический 6Г-валидатор `odontogramAnatomyAlignment6G.test.ts` + 121 сьют одонтограммы (`506/506` PASS) + `check:react-hooks/css-tokens/buttons = 0` + 6 PNG (`docs/proofs/w57ab-odontogram-wheeler2/`) + **2× `flash`-критик = `ACCEPT`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:234-239 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `234–239`

### Карточка `H-33` · ✅ DONE (`Phase 1` `5b3fc66f05` + `Phase 2` `settings/` `2× flash ACCEPT`, `49/49` тестов, `tsc=0`) · CSV Formula Injection Fix, Реальные `table_density` / `reduced_motion`, 150% + Live Preview, Графики Brush/PDF и 1-ZIP Поддержка (`W61`)
- **Том-опора:** [`08M` (Волна `W61`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md) + [`DENTAL_FIRST_COMPETITIVE_DEEP_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/DENTAL_FIRST_COMPETITIVE_DEEP_AUDIT.md)
- **Скоуп (`0` DDL, строго не трогать `features/settings-onboarding/**` пока не закрыт `H-7` `f73732ef`! Можно начать с `shared/ + analytics/ + finance/pnl/ + styles/ + ui/charts/`):** `packages/shared/src/insurance/registryModules/registrySanitizer.ts`, `apps/web/src/components/analytics/{analyticsCsvUtils.ts,ExecutiveAnalyticsStudioModal.tsx}`, `apps/web/src/components/finance/pnl/dashboardModules/PnlActionFooter.tsx`, `apps/web/src/components/payroll/DoctorPayrollReport.tsx`, `apps/web/src/components/ui/charts/DenteChartCard.tsx`, `apps/web/src/styles/contrast-fixes.css`, `apps/web/src/styles/02-*.css`, `apps/web/src/lib/themeClasses.ts`, `apps/web/src/components/headerModules/headerStatus/StatusBlockQuickActions.tsx` (+ после закрытия `H-7`: `useSettingsV2.ts`, `DoctorThemeSelectorCard.tsx`, `ItAdminDiagnosticsTab.tsx`, `OfflineBackupVaultPanel.tsx`).
- **Ключевые инварианты:** 1) Перевести `analyticsCsvUtils.ts`, `PnlActionFooter.tsx` и все остальные CSV-экспорты на единый `escapeCsvCell` против `=`, `+`, `@`, `-` (не портя отрицательные числа `-1500.00` в числовых колонках!); 2) В `syncImmediateClientEffects` прокинуть `data-density="compact"` и `data-reduced-motion="true"` с привязкой к пользователю (на `<=768px` тач-цели остаются `>=44px`, + landscape `max-height:500px` + `16px` на input от автозума iOS!); 3) Убрать `14px/16px !important` в `contrast-fixes.css`, ввести 4-ю ступень `150%` через `--dente-font-scale` + `--schedule-slot-height` + `<AppearanceLivePreviewCard />` + 4 WCAG AAA акцента `--primary`; 4) В `DenteChartCard` добавить `area|line|bar`, drag-brush `onRangeSelect` и SVG-штриховку; 5) Нативный кириллический A4 PDF-экспорт финансов; 6) 1-ZIP обращение в поддержку с проверкой magic bytes PNG/JPEG/WebP и `0` ПДн + напоминание о бэкапе (`1/7/30d`, round-trip check & % сжатия) + 2-шаговый предохранитель сброса + защита открытого `isDirty`-ввода от перезаписи фоновым рефетчем + гомоглиф-проверка логина (`O/0`, `I/l/1`).
- **DoD:** 6Г-тесты (CSV Injection + отрицательные числа, PNG/WebP magic bytes vs подмена, Zero-PHI ZIP, Brush range, `150%` & `compact` CSS DOM) + 4-State PNG (`150%` + `compact`) + **2× `flash`-критик = `ACCEPT`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:240-245 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `240–245`

### Карточка `H-34` · ⏳ OPEN · Расписание 2.0 (`W07-R`), Посуточные Перерывы `Пн–Вс`, Drag-Swap, `Было → Станет`, Отложенные без даты и `Врач ↔ Ассистенты` (`W62` + `DDL 0361`)
- **Том-опора:** [`08M` (Волна `W62`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md) + эталон [`05_schedule_pc_light_1440x900.png`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/wave10-frontend-ui/05_schedule_pc_light_1440x900.png) *(преемник `W07R` `3c58acf5`, сверяться с его прогрессом перед стартом!)*
- **Скоуп:** `apps/api/drizzle/0361_schedule_breaks_swaps_and_absences.sql`, `packages/shared/src/db/schema/**`, `apps/api/src/routes/schedule*.ts`, `apps/api/src/routes/settings*.ts`, `apps/web/src/components/schedule/**`, `apps/web/src/components/settings/SettingsClinicScheduleSection.tsx`, `apps/web/src/components/schedule/roster/DoctorShiftDrawer.tsx`.
- **Ключевые инварианты:** 1) 2-колоночное расписание без дубля мини-календаря (`isCockpitOpen=false` default, `>=68%` ширины сетки), единый ритм `44–48px` слотов; 2) Сплошные `gridRow: start / span N` зоны `Перерыв` и `Нет смены` (по 8e клик предупреждает, не блокирует!), панель `Вне текущих рабочих часов`, Layer-1 кнопка `Свободные окна` (`DoctorFreeSlotsModal`) и реестр `Список приёмов` с живыми счётчиками статусов; 3) Drag-and-Drop **Swap** двух приёмов (`ORDER BY id ASC FOR UPDATE` + `Idempotency-Key` + проверка конфликтов обоих пациентов + `arrived` не увозить на другой день), модалка `Было → Станет`, постоянная `appointment_reschedule_history` + `Отменить перенос`, очередь `Ожидают новой даты` с сохранением `treatmentPlanStageId`, RAF auto-scroll + `480ms` touch меню; 4) `Пн..Вс` график клиники и врача до 4 интервальных перерывов + `Копировать на рабочие дни` + праздники/отпуска (исключают из поиска окон) + пересечение смен `Врач ↔ Ассистенты` (`0px` при `solo_doctor`).
- **DoD:** `db:migrate` ×2 + `check:migration-drift = 0` + 6Г-тест Swap deadlock/конфликтов/Undo и расчёта окон при отпусках/перерывах + 4-State PNG `#schedule` (`day` + `week` + `move_preview` + `mobile`) + **2× `flash`-критик = `ACCEPT`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:246-251 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `246–251`

### Карточка `H-35` · ⏳ OPEN · Склад `Главный склад ⇄ У кресел`, `BigInt costBasis`, Смешанные наборы и 5-триггерные BOM (`W63`, вливается в `W47` / `DDL 0356`)
- **Том-опора:** [`08M` (Волна `W63`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md) + `08E` (`W47`)
- **Скоуп:** `apps/api/drizzle/0356_v4_inventory_fefo_and_auto_replenishment.sql`, `apps/api/src/services/inventory/**`, `apps/api/src/services/treatmentConsumables/**`, `apps/api/src/routes/inventory*.ts`, `apps/web/src/components/inventory/{InventoryToolbarIdentity.tsx,InventoryViewContentRouter.tsx,NetworkStockTransfersTab.tsx,WarehousePackageButtons.tsx,MaterialBomsRuleModal.tsx,MaterialBomsFormSelects.tsx}`.
- **Ключевые инварианты:** 1) Снять замок `isMultiBranch && !isSoloDoctor` в инвентаре клиники для внутриклинического скоупа `Главный склад | У кресел | Весь запас` + чипов кресел; 2) `transferBetweenLocations` по FEFO с `transfer_group_id`, сохранением `expiry`/`batch` и целочисленного остатка `cost_basis_total_kopecks BIGINT` (0 потерь копеек при делении коробки и **0 двойного учёта в расходах/P&L**!); 3) Конструктор смешанных наборов (`Принять набор`) + кратность упаковки при оприходовании; 4) 5 триггеров BOM (`arrival..service_done`) × 4 области × 3 множителя (`per_event|per_tooth|per_unit`) × `firstVisitOnly` + фоллбэк `chair_then_main` + Soft Negative Stock (8v, 0 блокировок приёма!) + очередь `Расход по лечению (Ожидает N)`.
- **DoD:** `db:migrate` + `check:migration-drift = 0` + 6Г-тест `sum(costBasis) === invoiceKop` при 10 перемещениях/возвратах + BOM на 1-й визит и negative stock + 4-State PNG Склада + **2× `flash`-критик = `ACCEPT`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:252-257 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `252–257`

### Карточка `H-36` · ⏳ OPEN · Взносы СФР, CRUD Премий/Штрафов, История Ставок (Backdated), Календарь Налогов Клиники, Маржа Этапа и Корзина (`W64` + `DDL 0362`)
- **Том-опора:** [`08M` (Волна `W64`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md)
- **Скоуп:** `apps/api/drizzle/0362_payroll_adjustments_history_employer_tax_calendar_and_trash.sql`, `packages/shared/src/finance/payrollModules/**`, `apps/api/src/routes/payrollModules/{payrollSettlementHandlers.ts,payrollCalculationsHandler.ts}`, `apps/api/src/routes/expenses.ts`, `apps/api/src/routes/taxObligations*.ts`, `apps/web/src/components/payroll/DoctorPayrollReport.tsx`, `apps/web/src/components/settings/StaffProfilePayrollSection.tsx`, `apps/web/src/components/finance/**`, `apps/web/src/components/treatment/**`.
- **Ключевые инварианты:** 1) Убрать хардкод `bonusesTotalKopecks: 0` (`payrollSettlementHandlers.ts:186`) → реальный `payroll_adjustments` с `voided_at` и запретом правки закрытых ведомостей; 2) `staff_payroll_rate_history` (`effective_from`, подтверждение `backdated`); 3) Правила налогов `employee` vs `employer` (`employerContributionsKop` в P&L без вычета у работника на руки) + поденная пропорция оклада + `fixed | percent | mixed`; 4) `installmentDoctorAccrualMode` (`"immediate_by_clinic" | "as_patient_pays"` в рассрочках клиники); 5) `clinic_tax_obligations` (`pending|paid|overdue`) с оплатой в 1 клик в PG18 TX → `cash_operations` (`taxes_fees`); 6) Inline юнит-маржа этапа только под `analytics.pnl`/`solo_doctor` (8n) + `Корзина` (`deleted_at IS NOT NULL`) этапов/визитов.
- **DoD:** `db:migrate` + `check:migration-drift = 0` + 6Г-тест BigInt расчётов СФР/137 ТК/пропорции/оплаты налога в одной TX + 4-State PNG + **2× `flash`-критик = `ACCEPT`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:258-265 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `258–265`

### Карточка `H-37` · ⏳ OPEN · Ракурс Одонтограммы `Врач ⇄ Пациент`, Палитра + 24 Отметки, `Больные (N)`, 9 Регионов, Тарифы Врача, Карта Пациента, Lab KPI & И.о. (`W65` + `DDL 0363`)
- **Том-опора:** [`08M` (Волна `W65`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md) *(строить поверх `W57AB`/`W57C` строго после их закрытия в `main`!)*
- **Скоуп:** `apps/api/drizzle/0363_doctor_service_overrides_routes_and_authority.sql`, `apps/api/src/routes/{services,pricelist,staff,lab}*.ts`, `apps/web/src/components/odontogram/**`, `apps/web/src/components/patients/PatientDetailsPanel.tsx`, `apps/web/src/components/emr/**`, `apps/web/src/components/lab/{LabOrdersFilterBar.tsx,LabTrackingDrawer.tsx}`, `apps/web/src/components/settings/{StaffAuthorityPanel.tsx,AuditTrailHubModal.tsx}`, `apps/web/src/components/pricelist/**`.
- **Ключевые инварианты:** 1) Переключение `Врач ⇄ Пациент` перестроением FDI-массивов (без `scaleX(-1)`) + закладка многослойности **`concurrentStates[]`** на зубе (коронка + периодонтит + штифт без затирания друг друга); 2) Редактор палитры с WCAG `>=4.5:1` и **запретом дублирующих HEX** + до 24 пользовательских отметок с привязкой к базовому классу; 3) `Больные зубы (N)`, `isExternalWork` (`Д`, без гарантии), орто-дуга на основной формуле, `hidePulp`, `Демо-образец`, 9-регионные жалобы + `Боль 0–10` + 1-экранный поповер `Диагноз → чекбоксы 043/у + счёт` в `Icd10ClinicalSelector`; 4) `doctor_service_price_overrides` (`doctor ?? branch ?? base` в `BIGINT`) + `service_stage_templates` (`requiresVisit`, `priceEffect`, `target_tooth_state`, **`payrollTriggerPct`** для начисления ортопеду за «Препарирование/Скан» до сдачи коронки); 5) **«Режим листика под ключ по зубам»** (группировка 5–6 строк терапии в 1 строку на презентации/печати пациента с двусторонними чекбоксами прогресса) + компактный `WheelerToothArch` и свёрнутые 1-строчные бейджи прямо в `PatientDetailsPanel.tsx` + `Сегодня|Завтра` + структурированные `Постоянные препараты` + `Выписка 4-в-1` + «Скопировать фото в буфер» + опция вотермарки фотопротокола; 6) Снять `hidden 2xl:flex` на KPI Лаборатории + кнопка `Записать на приём` в `LabTrackingDrawer` + `И.о. главврача` (`previous_role_snapshot`) + лёгкий режим `История изменений клиники`.
- **DoD:** `db:migrate` + `check:migration-drift = 0` + 6Г-тесты (FDI mirror, duplicate-HEX reject, `doctorOverride` resolver, service `targetToothState`) + 4-State PNG + **2× `flash`-критик = `ACCEPT`**.

---


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:294-300 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `294–300`

### Карточка `H-42` · ✅ DONE (`b6ecae70`) · Многослойная Одонтограмма (`53+13`, `ISO 3950`, UI-стек слоёв) & Починка `SmartOpgDraftModal` (`08K` §6.1–6.4, `0` DDL)
- **Доказательство:** `SmartOpgDraftModal.tsx` на `ResponsiveModalSurface` подключён в `OdontogramViewModals.tsx` + `odontogramApiClient.ts` (без авто-перезаписи подтверждённых диагнозов), дуальные ячейки `53+13` и `ISO 3950` (`191..498`/`91..98`) с выравненной десной, `ToothRadialLayersPanel` (`concurrentLayers[]`, MODBL+C кисть, 0 авто-закрытия в режиме слоёв), `35/35` L1 (`68/68` прогон) PASS, `4-State PNG` `2× flash ACCEPT`.
- **Том-опора:** [`08K` (§6.1–6.4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08K_ODONTOGRAM_PHOTOREALISTIC_3D_HYBRID_ARTISTRY_AND_CLINICAL_OVERLAY_PLAN.md)
- **Скоуп:** `packages/shared/src/odontogram/dentalFormulaFdi.ts`, `apps/web/src/components/odontogram/{WheelerToothArch,ToothRadialMenu,OdontogramViewModals,OdontogramModalsLayer,useOdontogramDrawersState}.tsx`.
- **Ключевые инварианты:** **Обязательный фикс мёртвой проводки:** `OdontogramViewModals.tsx` / `OdontogramModalsLayer.tsx` получают `isSmartOpgOpen`, но не рендерят модалку черновика по ОПТГ! Плюс дуальные ячейки сменного прикуса (`53+13`), сверхкомплектные (`ISO 3950` `191..498`/`91..98`), управление стеком `concurrentLayers[]` в `ToothRadialMenu` без авто-закрытия и регресс-тест неблокируемости от ЗТЛ.
- **DoD:** `vitest` + 6Г-тест сменного `53+13` и сверхкомплектных + `4-State PNG` = `ACCEPT`.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:329-338 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `329–338`

### Карточка `H-47` · ⏳ OPEN · Авто-подхват КТ/Рентгенов (`Watch Folder`, `.zip/.7z/.rar`, RVG-датчик), `MatchConfidenceEngine` & `Unmatched Radiology Inbox` (`08P` §1 + `DDL 0372`)
- **Том-опора:** [`08P` (§0, §1, §3.2, §4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md) + [`08F` (§4.3)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md)
- **Скоуп:** `apps/api/drizzle/0372_auto_imaging_ingest_and_unmatched_inbox.sql`, `packages/shared/src/imaging/{imagingFilenameParser,autoIngestContracts}.ts`, `apps/api/src/db/schema/imaging.ts`, `apps/api/src/services/dicom/{dicomPatientAutoBinder,crawler/*}.ts`, `apps/api/src/routes/imaging/{fioBinding/*,dicomRoutes,modules/studiesBindingHandler}.ts`, `apps/api/src/routes/dicomweb/stowModules/stowHandler.ts`, `electron/src/{ctDownloadsScanner,twainWiaScannerBridge,dentalHardwareCatalog,ipcHandlers}.cjs`, `apps/web/src/components/imaging/{DicomImportManagerModal,dicomImportModal/*}.tsx`.
- **Ключевые инварианты:**
  1) Убрать `autoCreateDraftIfNotFound: true` из `ingestPipeline.ts:153,321` — полный запрет на тихое автосоздание дублей пациентов; неизвестные/спорные уходят в `unmatched_imaging_inbox`.
  2) В `twainWiaScannerBridge.cjs` внедрить 2-проходную проверку стабильности `400ms × 2` + `fs.open` lock check и чанковый стриминг в API/Loopback (0 потери снимков при закрытой карточке визита); в `archiveInspector.ts` добавить потоковую инспекцию `.7z` (`7zip-bin`) и `.rar` (`node-unrar-js`) с `concurrency = 1`, дедупликацией по `SHA-256` (`imaging_ingest_fingerprints`) и блокировкой Zip-Slip / `.exe` / symlinks.
  3) Заменить `SELECT ... FROM patients` в `bindingOrchestrator.ts:115` на SQL-поиск по `pg_trgm` / нормализованному ключу (`LIMIT 30`), внедрить `imagingFilenameParser.ts` (ФИО + ДР + ID карты + телефон + FDI зуба + модальность из имени архива/папки) и `MatchConfidenceEngine` (`AUTO_ATTACH >= 92` вкл. `chair_id` во время активного визита при отсутствии конфликта ФИО; `CANDIDATE_MATCH 55..91`; `UNMATCHED < 55` с `-45` штрафом на конфликт года рождения).
  4) Убрать `rejectDoctorImagingAction` для `solo_doctor` в `dicomRoutes.ts:32`; перевести не-файловые роуты на `defineTenantQuery` / `defineTenantMutation`; подключить `DicomImportManagerModal` в Darkroom-превью к `/api/imaging/inbox` с 1-тап привязкой и пакетной привязкой RVG.
- **DoD:** `db:migrate` ×2 + `check:migration-drift = 0` + `openapi:generate -- --check = 0` + `autoIngestAndMatcher6G.test.ts` (имена архивов, тёзки с ДР и без, кресло vs конфликт ФИО, `.zip`/`.7z`/`.rar` Zip-Slip/SHA-256, `FORCE RLS`) + `4-State PNG` Darkroom превью & Light/Dark = `ACCEPT`.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:339-350 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `339–350`

### Карточка `H-48` · ⏳ OPEN · Богатейший Ролевой Центр Задач Клиники (`ActionTaskMaterializer`, Auto-Resolve, 12 Ролей + `solo_doctor`, End-of-Shift Sweep, `08P` §2 + `DDL 0373`)
- **Том-опора:** [`08P` (§0, §2, §3.1, §3.3, §4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md) + [`packages/shared/src/security/rbacMatrix.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/security/rbacMatrix.ts)
- **Скоуп:** `apps/api/drizzle/0373_clinical_ops_tasks_and_shift_sweep.sql`, `packages/shared/src/tasks/clinicalOpsTasksContracts.ts`, `apps/api/src/services/tasks/actionTaskMaterializer.ts`, `apps/api/src/services/daemons/{emrSaviorDaemon,ztlLookAheadDaemon,abandonedTreatmentHunterDaemon,proactiveAlertsRepository}.ts`, `apps/api/src/routes/tasks/clinicalOpsTasksRoutes.ts`, `apps/api/src/sampleData/{scheduleSuggestions,scheduleIntelligence}.ts`, `apps/web/src/components/shift/{ShiftTodoListSection,ShiftIntelligenceSection,intelligence/ShiftIntelligenceRoleQueuesGrid}.tsx`, `apps/web/src/shiftViewModules/ShiftDesktopRightColumn.tsx`, `apps/web/src/hooks/appLogic/useNavigationState.ts`.
- **Ключевые инварианты:**
  1) Единый `ActionTaskMaterializer` в PG18 (`clinical_ops_tasks` + `clinic_task_routing_rules`) с детерминированным авто-резолвом (`auto_resolved`) по факту закрытия в БД: заполнение дневника визита, фиксация зуба в `tooth_states` при наличии его лечения в счёте/плане, привязка снимка, выставление счёта за `completed` визит, запись по пришедшему наряду ЗТЛ, согласование плана/ИДС.
  2) Полная **12-ролевая матрица** (`owner`, `head_doctor`, `doctor`, `senior_admin`, `registrar`, `curator`, `assistant`, `senior_nurse`, `accountant`, `call_center_operator`, `marketer`, `dental_technician`) + суверенитет `solo_doctor` (`8n`: `0px` кураторов/сети/чужих ролей, единый 5-пунктовый чеклист дня).
  3) End-of-Shift Sweep («Итог смены») с группировкой по доменам и 1-тап переходами (в дневник визита, на конкретный зуб одонтограммы, в очередь привязки снимка, в кассу), **никогда не блокирующий закрытие смены (`canCloseShiftWithoutBlocking = true`, `8e`)**.
  4) Живой уважительный клинический язык UI (0 грубостей, 0 ведомственных шифров и дев-жаргона), суммы утечек строго в `*Kopecks BIGINT`, 1 Primary CTA `#0d9488`, `0px` шума при закрытых делах.
- **DoD:** `db:migrate` ×2 + `check:migration-drift = 0` + `openapi:generate -- --check = 0` + `clinicalOpsTasks6G.test.ts` (авто-резолв дневника, зуба в одонтограмме, счёта и снимка; изоляция 12 ролей и `solo_doctor`; `FORCE RLS`) + `check:ui-xray` + `4-State PNG` (`1440×900` & `390×844` Light/Dark) + `2× flash ACCEPT`.

---


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:353-368 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `353–368`

### Карточка `H-49` · 🟡 PARTIAL (`Фаза 1 ✅ DONE` `abd298b6`; `Фаза 2 ✅ DONE` `b6ecae70`: покраска `concurrentLayers[]`, Палитра 3/24 WCAG `>=4.5:1`, ракурс `Врач⇄Пациент`, `<OdontogramGlobalSharedDefs>` `0` dup SVG IDs, `WheelerToothArch mode`; `Фаза 3` встраивание в ЛК/Карту/ЗТЛ/Планы ⏳ OPEN после `W12C`) · Одонтограмма 3.0 (`08K` §7, `0` DDL для Фаз 1–3)
- **Том-опора:** [`08K` (Раздел 7, §7.1–7.3)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08K_ODONTOGRAM_PHOTOREALISTIC_3D_HYBRID_ARTISTRY_AND_CLINICAL_OVERLAY_PLAN.md) *(строить строго с сохранением текущих межзубных расстояний из А/Б решения `2026-12-14`!)*
- **Скоуп (разбивается на чистые батчи `Disjoint Scopes`):**
  - *Бэк & Связи:* `apps/api/src/routes/odontogram/{toothHistoryTimeline,historyRoutes,statusRoutes,odontogramStateMerge}.ts`, `apps/api/src/routes/portal/portalOdontogramRoutes.ts` (новый), `apps/web/src/services/odontogramApiClient.ts` (новый), `apps/web/src/components/odontogram/ToothHistoryChronicle.tsx` (снести прямой `fetch`).
  - *Покраска, Слои и Оптимизация:* `apps/web/src/components/odontogram/{ToothRadialMenu,ToothRadialMobileSheet,OdontogramStampPalette,WheelerToothArch}.tsx`, `apps/web/src/components/odontogram/gate0/{OdontogramSharedDefsContext,AnatomicalTooth}.tsx`, `apps/web/src/components/odontogram/gate0/hybrid3d/{Raster3dToothLayer,Raster3dPathologyOverlay}.tsx`.
  - *Сквозное отображение:* `apps/web/src/components/portal/patientCabinet/{PatientPlanDentalFormula,PatientPlanAnatomicalNode,PatientToothDetailBox}.tsx`, `apps/web/src/components/patients/PatientDetailsPanel.tsx`, `apps/web/src/components/treatment-plans/TreatmentPlanStudioModal.tsx`, `apps/web/src/components/lab/LabTrackingDrawer.tsx`, `apps/web/src/components/imaging/**`.
- **Ключевые инварианты (верифицированы по живому коду):**
  1. **Связи и багфикс хроники:** починить сырой `p.priceId` (`toothHistoryTimeline.ts:306`) и английский `[Статус: ...]` (`L342`); добавить в `tooth-connections` счета/долги по зубу (`*Kopecks`), наряды ЗТЛ (`lab_orders`), гарантии (`isExternalWork` исключает гарантию) и кликабельные deep-links; убрать вычитку всех записей пациента в JS-память с переходом на индексный SQL + пагинацию.
  2. **ЛК пациента (`152-ФЗ`):** реализовать `GET /api/portal/odontogram` + `GET /api/portal/odontogram/tooth/:toothNumber` (без заметок врача, комиссий и внутренних кодов); заменить 32 кустарных `<AnatomicalTooth>` в `PatientPlanDentalFormula.tsx` на канонический `<WheelerToothArch mode="patient_portal" renderMode="raster3d" />` с историей зуба, снимками, гарантиями и переключателем ракурса.
  3. **Сквозное монтирование:** встроить компактный `<WheelerToothArch />` (без сжатия базового ритма!) в `PatientDetailsPanel.tsx` (1-й экран карты пациента), `TreatmentPlanStudioModal.tsx` (фильтр сметы по зубу), превью в `LabTrackingDrawer` и прыжок на снимки `imaging/`.
  4. **Покраска и слои:** UI-стек `concurrentLayers[]` в `ToothRadialMenu` без авто-закрытия, 5-поверхностная MODBL-кисть, редактор палитры клиники/врача (`WCAG >= 4.5:1`, бан дублей HEX, до 24 пользовательских отметок) и ракурс `Врач ⇄ Пациент` перестройкой FDI-массивов (без `scaleX(-1)`).
  5. **Оптимизация (120 FPS & `0` SVG-коллизий):** вынести общие SVG-градиенты `Raster3dToothLayer.tsx:479-546` в общий `<OdontogramGlobalSharedDefs>` (`~-280` DOM-узлов `<defs>`), сохранить `O(1)` `React.memo` перерисовки 1 зуба (`odontogram60FpsVectorMesh.test.tsx`), `0` `DUPLICATE_SVG_IDS`, ноль прямых `fetch()` и сохранение текущей А/Б расстановки зубов.
- **DoD:** `node:test` + `vitest` (вкл. `O(1)` re-render, `0` SVG ID collisions 3D/Vector/QuickChips/Portal, 152-ФЗ portal test, WCAG/no-dup-HEX palette test, SQL connections PG18) + `tsc = 0` + `check:ui-purity = 0` + `4-State PNG` (Визит + ЛК Пациента + Карта Пациента + План лечения) + `2× flash ACCEPT`.

---


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:371-374 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `371–374`

### Карточка `H-50` · ✅ VERIFIED IN HEAD (`da193a2d02`, `MINE-42` / `W19`) · API `pg.Pool` TX-Hold, `N+1` Орто-Инбокс & Pure-Node Распаковка STT (`BE-11` / `INFRA-02`)
- **Том-опора:** [`05_DEEP_SLIPPERY_EDGES` (§6 `BE-11`, `INFRA-02`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md) + `apps/api/src/tests/mines/mine42PoolRoutesNPlus1AndTar6G.test.ts`
- **Проверено в `HEAD = 341e5b6d8b` (`15.12`):** `mdlp.ts:627` на `defineTenantMutation`, `orthoCockpitAndMonitoringService.ts:263-315` использует батчевый `row_number()` CTE, `modelManager.ts:471` использует pure-Node `extractTarGzSafely`, `mine42PoolRoutesNPlus1AndTar6G.test.ts` PASS (`aestheticOrthoPerioRoutes.ts:388` — легальный портал пациента через `extractPortalPatient` + `withTenantReadCtx`).


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:375-380 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `375–380`

### Карточка `H-51` · ✅ VERIFIED IN HEAD (`chairsideSessionBarrier.ts` + `ChairsideQuickSwitchModal.tsx` + `chairsideQuickSwitchIsolation6G.test.tsx`, `40/40` PASS) · Мгновенная Зачистка Кэша и Черновиков при Смене Врача по PIN (`FE-01` / Shared-PC Isolation)
- **Том-опора:** [`05_DEEP_SLIPPERY_EDGES` (§0, `FE-01`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md)
- **Скоуп:** `apps/web/src/components/auth/ChairsideQuickSwitchModal.tsx`, 5 Zustand-сторов (`useClinicShellStore`, `useActivePatientWorkspaceStore`, `useClinicalDialogsStore`, `useRealtimeSyncAndToastStore`, `useScheduleSurfaceStore`), `apps/web/src/App.tsx`.
- **Цель:** При переключении сотрудника/выходе принудительно вызывать `queryClient.clear()`, очищать черновики пациентов/финансов между ролями (`0` утечек P&L / медкарт в RAM на общем ПК кабинета).
- **DoD:** 6Г-тест переключения `head_doctor → doctor/assistant` подтверждает `0` остаточных P&L/patient кэшей + `web tsc = 0`.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:386-396 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `386–396`

### Карточка `H-53` · ✅ DONE (`W15` / `MINE-40A`: А+B ✅ `5f1efba0e4` + C+D ✅ `1a27bab4`) · Перевод Всех `bigint`/`bigserial` с `mode: "number"` на `"bigint"` (`243 → 0` `bigint`, Сохранены Строго `13` `numeric`, `0` DDL)
- **Финальный итог (`2026-12-14`):** В `apps/api/src/db/schema/**` осталось **`0`** `bigint`/`bigserial` колонок с `mode: "number"` (сохранены только `13` десятичных `numeric` + 1 комментарий `messagesSchema.ts:159`). Батчи A+B (`5f1efba0e4`: `13` файлов, `136` колонок) и Батчи C+D (`1a27bab4`: `23` файла, `94` колонки + фикс `syncGateway` BigInt JSON + `108` API-файлов + `openapi.generated.json` + `170` тест-файлов + [`w15BigintPrecisionBatchCD6G.test.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/tests/db/w15BigintPrecisionBatchCD6G.test.ts)) полностью закрыты: `@dental/shared & @dental/api tsc = 0`, `openapi:check = 0`, `check:migration-drift/backend-rot/doors/route-factories = 0`, `36/36` L1 (`68/68` worker) PG18 6Г-тестов PASS под `DENTE_STRICT_TENANT_DB_TRAP=1`. *(В `apps/api/tsconfig.tests.json` ошибки снижены `636 → 73` досуществующих не-`bigint`.)*
- **Том-опора:** [`05B` (§1.1)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md#L26-L48) + [`08B` (`W15`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md#L12-L38)
- **Скоуп (строго 4 последовательных батча с прогоном `api tsc` после каждого!):**
  - **Батч A (`93` хита — Деньги/Леджер):** `finance.ts` (`27`), `billingInvoicesSchema.ts` (`6`), `billingPaymentsAndFiscalSchema.ts` (`6`), `treatmentPlanItemsTable.ts` (`16`), `treatmentPlansTable.ts` (`5`), `dmsClaimsRegistry.ts` (`12`), `v3F1F2FiscalAndFleet.ts` (`21`).
  - **Батч B (`50` хитов — ЗТЛ/Склад/ЭДО):** `supplyEdo.ts` (`17`), `v3b6WarehouseArmorFraud.ts` (`20`), `labExchange.ts` (`5`), `inventoryItemsTable.ts` (`2`), `inventorySupplierInvoicesTable.ts` (`4`), `inventoryTransactionsTable.ts` (`2`).
  - **Батч C (`59` хитов — Медлегал/Лояльность/Сеть):** `medlegalL2L3.ts` (`16`), `medlegalL4L6.ts` (`4`), `r4r5LoyaltyAndCalls.ts` (`12`), `familyGroupsTable.ts` (`2`), `referralsAndCertificatesTable.ts` (`5`), `patientPassportAndLegal.ts` (`1`), `network.ts` (`4`), `v3b4AggregatorsAndCis.ts` (`6`), `v3b5FleetAndOpenPlatform.ts` (`1`), `g1M7WhiteLabelAndMigration.ts` (`7`), `licensing.ts` (`1`).
  - **Батч D (`41` хит — Клиника/Коммуникации/Инфра):** `implantsAndOrtho.ts` (`11`), `clinicalStopFactorsTables.ts` (`10`), `clinicalProtocolsTables.ts` (`3`), `egiszSyncSchema.ts` (`1`), `generatedDocumentsTable.ts` (`2`), `v3AestheticOrthoPerio.ts` (`3`), `v3DigitalDentistry3d.ts` (`2`), `imaging.ts` (`3`), `hardware.ts` (`2`), `aiOps.ts` (`1`), `channelsSchema.ts` (`1`), `messagesSchema.ts` (`1`), `sync.ts` (`1`).
- **Инварианты:** Денежные и `seq/bytes` → `mode: "bigint"` + `serializeBigIntsForJson` в `moneyBigint.ts`; малые счётчики (`durationMs` и т.п.) → `integer()`; запрет `BigInt.prototype.toJSON` и `Number(...)` в расчётах; `rg 'mode:\s*["\x27]number["\x27]' apps/api/src/db/schema = 0`.
- **DoD:** `api tsc = 0`, `shared/web tsc = 0`, 6Г-тест записи/чтения `9_500_000_000_000_000n` в PG18 без потери разряда = **`PASS`**.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:397-400 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `397–400`

### Карточка `H-54` · ✅ DONE (`bb4a54e09a`, `W15` / `MINE-40A` Часть 2, `DDL 0346`) · Санация `237` `onDelete: "cascade"` → `RESTRICT` + AST-Гейт (`DDL 0346`)
- **Том-опора:** [`05B` (§1.2)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md#L49-L67)
- **Сделано в `main` (`bb4a54e09a`):** `0346_restrict_remaining_clinical_finance_fk.sql` (`189` FK в `45` файлах схем переведены на `onDelete: "restrict"`, `237 → 48`: `44 // SAFE CASCADE: <причина>` + `4` в `sync.ts`), ужесточён `cascade_delete_in_protected_schema` в `scripts/lib/backend-rot-rules.mjs`, проверено `203` FK (`confdeltype = 'r'`) в PG18 (`restrictForeignKeys6G.test.ts` + `w15W16RestrictFkAndDates6G.test.ts`, `8/8` `backend-rot.test.mjs`, `check:migration-drift = 0`, `check:backend-rot = 0`). *(Примечание: 3 боевых `.delete()` маршрута `periodontogram/routesLifecycle.ts:173`, `imaging/modules/studiesCrudHandler.ts:245`, `onboarding/trainingSandboxService.ts:361` при наличии детей честно вернут `23503` — требуют soft-cancel в следующих волнах).*


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:409-416 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `409–416`

### Карточка `H-57` · 🟡 PARTIAL (`MINE-41` Часть 2, `check:route-callers` + [`05C`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md)) · Триаж `665` Неподключённых Роутов, `314` Динамических `fetch(url)`, Снос `302` Дублей & `Wire to UI`
- **Том-опора:** [`05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md) + [`05B` (§3.2)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md#L239-L261) + `scripts/check-route-callers.mjs`
- **Уже сделано (`14.12`, Этап А `2647f6cbfd` + `H-57A` & `H-57B` ч.1 `fb018d25`):** (1) Снесены мёртвый `POST /api/anesthesia/calculate-safety` и ещё **`37` 0-caller 2FP алиасов** (`studiesRegistration` `-22`, `sterilizationRoutes` `-11`, `visitPerioRoutes` `-3`, `next-stage` `-1`); (2) В `scripts/lib/route-topology.mjs` включён `electron/**` и трассировка обёрток `*Api.ts` → **`dynFetchCount 314 → 19`**, **`unparsedMethod 7 → 0`**, **`uncalledInternal 665 → 565`** (`check:route-callers = EXIT 0`, `7/7` + `59/59` PG18 PASS); (3) Починен **`GET /api/imaging/studies?limit=50&offset=0` (`400 → 200`)** в `studiesQueryHandler.ts`. Разбито в [`05C`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md):
  1. **`H-57A` ✅ DONE** (`314 → 19`, `7 → 0`).
  2. **`H-57B` ч.2 (`-12` ✅) + ч.3a (`-23` `lab/*` + `egisz/outbox/*` ✅, `KNOWN_DEAD_ROUTES 517 → 494`, `156/156` PG18 PASS):** переключены 4 UI-вызова, снесены `lab/*` + `egisz/outbox/*` алиасы; остаток ч.3b (`~21` стат. + `--live`): `appointments`, `odontogram`, `telephony`, `cash/*`, `inventory/*`.
  3. **`H-57C` (Консолидация `302` клиентских мульти-вызовов):** свести `15x 804n/icd10`, `14x emr/templates`, `12x patients/templates`, `9x imaging/studies` к единым SSOT `*Api.ts`.
  4. **`H-57D` (`Wire to UI` V3/V4):** подключить `PUT /api/agent/memory`, `PUT /api/agent/settings`, `GET /api/agent/proactive/pending`, `POST /api/agent/tier0/route`, `GET /api/ai/models/availability`, `supplyEdo`, `whitelabel`, `egisz/outbox`, `dmsAndCorporate`, `aestheticOrthoPerioRoutes`, `financialArmorRoutes`, `staff-chat` до **`0`** в `KNOWN_DEAD_ROUTES`.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:439-443 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `439–443`

### Карточка `H-61` · ✅ DONE (`c90d24e7`) · Раздача Root CA (`.crt` / `.mobileconfig`) & LAN TLS Fastify Listener `:4443` (`15/15` PG18 + `5/5` Electron, `api tsc = 0`)
- **Том-опора:** [`08N` (§2, §5)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08N_ELECTRON_LAN_WARM_STANDBY_AND_MOBILE_OFFLINE_SPEC.md)
- **Скоуп:** `apps/api/src/routes/lanNetworkModules/*`, `apps/api/src/server.ts`, `android/app/src/main/res/xml/network_security_config.xml`.
- **Ключевые инварианты:** На `server_host` Fastify читает `DENTE_LAN_TLS_CERT_PATH` / `DENTE_LAN_TLS_KEY_PATH` и поднимает HTTPS/WSS `:4443`; эндпоинты `GET /api/network/lan-ca.crt` и `GET /api/network/lan-ca.mobileconfig` (для iPad/iPhone и `useLanConnection.ts`); `<certificates src="user" />` в `network_security_config.xml` для Android APK.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:444-451 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `444–451`

### Карточка `H-62` · ✅ DONE (`a142fdc5`) · Единый Service Worker (`sw.js`) & Склейка Разрозненных `IndexedDB` в `dente_clinic_outbox_v1` (`HYB-GAP-5`, `49/49` тестов + `8` PNG `2× flash ACCEPT`)
- **Том-опора:** [`08N` (§4, §5)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08N_ELECTRON_LAN_WARM_STANDBY_AND_MOBILE_OFFLINE_SPEC.md)
- **Скоуп:** `apps/web/public/sw.js`, `apps/web/src/pwa/patientOfflineStorage.ts`, `apps/web/src/services/offline/*`, `apps/web/src/components/sync/NetworkStatusIndicator.tsx`.
- **Ключевые инварианты:** `public/sw.js` с 4 стратегиями `resolveSwCacheStrategy` (0 кэша для `/api/fiscal`, `/api/payments`, `/api/cash`, `/api/auth`), индикация `detectClinicNetworkMode` + iOS Safari ITP (`requestPersistentStorageGuard`), перенос `indexedDB.open()` из `patientOfflineStorage`, `persistentStorage`, `opgModelStorage`, `offlineDictationSpool` в единый Outbox `dente_clinic_outbox_v1`.


---


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:454-458 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `454–458`

### Карточка `H-63` · ✅ DONE `b588315fba` (`MINE-45`, `8bf`/`8bm`, `0` DDL) · Единый SSOT Форматирования Денег: Снос `21` Клона `formatKopecks*`, Убийство Float в `money.ts:55-59` & AST-Бан
- **Контекст:** По живому аудиту `15.12` `formatKopecks*` переобъявлены в **`21` файле** (`14` в `apps/web/src`: `analyticsCatalogData`, `chairHourCalculator`, `cashRegisterCatalogData`, `pricelistCatalogData`, `consentCatalogData`, `paidContract/moneyFormatting`, `acceptanceWaybillMath`, `warehouseAuditMath`, `dentalLabCatalogData`, `loyaltyCatalogData`, `shiftCatalogData`, `pricingFormatters`, `roadmapFormatters`, `utils/formatters`; `5` в `packages/shared/src` вне `money.ts`; `2` в `apps/api/src` — дубль `formatKopecksDecimalString` в `moneyBigint.ts:137` vs `acquiringProviderAdapter.ts:149`). Одинаковые имена дают разные форматы (`"150.00"` vs `"150 ₽"` vs `"12 500,00"`), `consentCatalogData.ts:519` и `loyaltyCatalogData.ts:75` зануляют отрицательные суммы и режут копейки, а канонический `packages/shared/src/money.ts:55-59` сам использует float `Number(kopecks) / 100`!
- **Цель:** (1) Перевести `packages/shared/src/money.ts:55-59` на чистое BigInt string-slicing (0 float `Number(bigint)/100`); (2) Убрать дубль `formatKopecksDecimalString` из `acquiringProviderAdapter.ts:149` → импорт из `moneyBigint.ts`; (3) Свести все `14` web + `5` shared файлов к каноническим экспортам `@dental/shared`, починив отрицательные суммы/копейки в `consentCatalogData` & `loyaltyCatalogData`; (4) Добавить AST-правило в `check:ui-purity` и `check:backend-rot`, запрещающее объявлять `formatKopecks*` вне `packages/shared/src/money.ts` / `apps/api/src/lib/moneyBigint.ts`.
- **DoD:** `@dental/shared`, `@dental/api`, `@dental/web` `tsc = 0`, unit-тест `BigInt` `9_500_000_000_000_000n` и `-15099n` в `money.ts` = `PASS`, `check:ui-purity` + `check:backend-rot` = `0`.


---

<!-- ARCHIVED_FROM: 07_HYDROGEN_READY_TASK_CARDS.md:459-463 -->
> **Архивный фрагмент:** `07_HYDROGEN_READY_TASK_CARDS.md`, строки `459–463`

### Карточка `H-64` · ✅ DONE (`85d22be040`, `018b7330`, P0 `MINE-46`, `0` DDL) · Глобальный Fastify `preSerialization` BigInt-Сериализатор (Фикс Боевого HTTP `500` `/api/portal/me` & `/treatment-plans`) + 4 Вскрытых API-Теста + 8 `radiology/__tests__/*`
- **Контекст:** После `H-53` (`230` `bigint` колонок → `mode:"bigint"`) Fastify роняет HTTP `500 TypeError: Do not know how to serialize a BigInt` на сырых Drizzle-ответах (`apps/api/src/routes/portal/profile/index.ts:75-87`, `portalDocumentsRoutes.ts:402-419`), т.к. `preSerialization` имеет только `medicalSecrecyWarden.ts:708`. Снятие `if (!res.ok) return;` в `H-4` вскрыло 5 провалов: `portalSecurityAnd152FzAudit.test.ts` (2,3,6,10), `medicalPrivacyPenTest.test.ts` (6), `scheduleSlotLeaseStress.test.ts` (1.11), `cashboxFixerSurgeon.test.ts` (6,7,9), `orthodonticsRoutes.test.ts` (12), плюс `8` падений в `apps/web/src/components/radiology/__tests__/*`.
- **Цель:** (1) Зарегистрировать в `apps/api/src/serverModules/` zero-alloc fast-path `preSerialization` хук `registerBigIntSafeSerializationHook` (если в объекте нет `bigint`, возвращает оригинальную ссылку без аллокаций; при наличии `bigint` — вызывает `serializeBigIntsForJson` без мутации `BigInt.prototype`; игнорирует `Buffer`/Stream/string); (2) Явно санитизировать DTO в `routes/portal/profile/` и `portalDocumentsRoutes.ts`; (3) Починить 4 вскрытых API security/idempotency регрессии и 8 `radiology/__tests__/*`.
- **DoD:** Все `5` API сьютов под `DENTE_STRICT_TENANT_DB_TRAP=1` (вкл. `/api/portal/me` с ненулевыми `BigInt` планами/счетами → `200 OK`) + `radiology/__tests__/*` = **`100% PASS`**, `api tsc = 0`.


---
