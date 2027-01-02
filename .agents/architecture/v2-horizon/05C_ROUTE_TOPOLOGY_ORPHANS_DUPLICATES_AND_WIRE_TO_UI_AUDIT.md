# 🕸️ Том 05C — Топология Маршрутов, Живой `--live` Аудит Fastify, Сироты (`665 → 0`), Динамические `fetch(url)` (`314 → 14`), Клиентские Дубли (`231`) и `Wire to UI` (`H-57` / `MINE-44`)

> **Срез `2027-01-02` (`HEAD = 9f8685d622`, `DocsSync-Wave60` — `B611/609/612/613/614/617` ✅ + `Audit59-RO A59-20` + `Audit60-RO F-04/F-07`):**
> - **✅ В `HEAD = 9f8685d622`:** `bootstrapRoutes.ts:213` (`solo_doctor`), `workstationsRoutes`, `lanPairingStoreAndRoutes`, `warmLanStandbyRoutes`, `mobileCompanionHandler` закрыты в **`Batch611` (`76d6691bd7`)**; **`Batch609` (`bb54ba5ea4`)** закрыл Payroll P0 роуты; **`Batch612` (`b561fa5292`, `30` ф.)** закрыл `F-15/F-17..F-20/F-22..F-24/F-26/F-27` (`onboarding`/`workspaceProfileHandlers`/`pending_retry` web); **`Batch613` (`0cffb694be`)** подключил живой прайс-лист в `QuickCreateInvoiceModal`; **`Batch617` (`9f8685d622`, `34` ф.)** закрыл `selectedTier: null` & `countryCode` в web-портале/бронировании.
> - **Живой скан `allowClinicTokenWithoutStaff: true` non-test (`HEAD = 9f8685d622`):** **`18` эффективных роут-файлов** (`16` литералов в `apps/api/src/routes/**` + `lanMeshSyncRoutes.ts` & `warmLanStandbyRoutes.ts` через импорт `lanAuthOptions`; плюс комментарий `scopedBridgeAuth.ts:52`).
> - **🔴 Открыто (`Audit59 A59-20`, `Audit60 F-04/F-07`, хвосты `B612/B617`):**
>   * **`GET /api/imaging/daemon/pending`** (`dicomRoutes.ts:415-465`): жёсткий `.limit(100)` без keyset-курсора/`totalCount`; **`POST /api/imaging/daemon/dismiss`** (`:573-616`): нет `ensureClinicalImagingAccess` и ставит `status: "failed"`; **`POST /api/imaging/daemon/scan-now`** (`:270-325`): нет `rejectDoctorImagingAction`/`ensureClinicalImagingAccess`.
>   * **`booking-server ↔ apps/api` (`Audit60 F-04` [Critical]):** маршрута **`/api/portal/data`** в `apps/api/src/routes/portal/` **не существует** (JWT `booking-server` несовместим с `extractPortalPatientFromRawToken`); для лаборатории канон — **`/api/portal/lab-order/:token` + `POST .../status`** (не staff `PATCH /api/lab/orders/:id`).
>   * **`POST /api/control-plane/checkout/:id/trade-in/review` (`F-07`):** не перекрыт regex-блоками в `deploy/rf-prod/Caddyfile` и `deploy/Caddyfile:27` (в коде защищён admin auth).
>   * **Попутные хвосты `B612` (`b561fa5292`) / `B617` (`9f8685d622`):** `pricelist/routeHandlers.ts:211,222` (алиасы `seed-baseline-804n` / `seed`), `onboardingV2Routes.ts:57` (`mode: "clinic"` алиас), `egiszVkBody.test.ts:266` (ждёт `400` с `clinic_token`, сервер честно отдаёт `401 StaffAuthRequired`), отсутствие backend retry-воркера для `pending_retry` (`F-22`), **`apps/api/src/routes/portal/portalUtils.ts:327`** и **`loadPublicClinicInfo`** (`apps/api/src/routes/publicBooking/publicBookingHandlers.ts`) без `countryCode`.
>
> *Предыдущий срез `2027-01-02` (`HEAD = 1d7b753c91`, `DocsSync-Wave59` — `B595/B597/B600/B603/B606/B608/B610` ✅ + `18` `allowClinicTokenWithoutStaff: true` + `Audit58-RO F-24`):*
> - **✅ Новые / замкнутые маршруты (`HEAD = 1d7b753c91`):**
>   * **`POST /api/sync/replication-token/issue`** (`apps/api/src/routes/v3b5/fleetRoutes.ts:101`, `B595` `8cccc21763`) — боевой эмитент `sync_replicate` для Electron `branchCacheNodeDaemon.cjs`.
>   * **`POST /api/control-plane/checkout/:orderId/trade-in/review`** (`apps/cloud-relay/src/server.ts:1832`, `B603` `606c26c3b3`) — review заявки Trade-In без DDL.
>   * **`POST /api/licensing/offline-certificate`** (`apps/api/src/routes/licensingRoutes.ts:110`, `B597`/`B606`) — сквозной **`DENTE2.`** HTTP+UI контур (`ClinicOfflineLicenseSection.tsx`).
>   * **`egiszApi.ts`** (`B600` `e89361869a`) — убраны ручные UUID/таймауты из `EgiszMonitor.tsx`; **`export const StudioModalHeader`** удалён (`-143L`, `B608` `a81079fc33`; сам `StudioModalHeader.tsx` остался для `StudioDoctorDiscountBar`).
> - **Живой скан `allowClinicTokenWithoutStaff: true` non-test (`HEAD = 1d7b753c91`):** **`18` эффективных роут-файлов** (`16` литералов + **`lanMeshSyncRoutes.ts`** и **`warmLanStandbyRoutes.ts`** через импорт `lanAuthOptions` из `lanPairingStoreAndRoutes.ts:32-40` + коммент `scopedBridgeAuth.ts`).
> - **🔴 Открыто (`Audit58-RO`, `B611/B612`):** битые `href` чеклиста Дня 1 **`/settings/pricelist`**, **`/settings/cashbox`**, **`/settings/chairs`** (`onboardingV2Routes.ts:596-635` → молча падают на `"clinic"` вместо `"prices"`/`"hardware"`/`"clinic"`, `F-24`); `3` дубля `POST /api/pricelist/seed*` (`F-23`); `snapshotStatus: "pending_retry"` (`0` UI в `HEAD`, `8` ф. в WT `batch612*`, `F-22`).
>
> 📦 **Архив 1:1 (`DocsSync-Wave59`, `2027-01-02`):** срезы `Wave58` и `Wave57` (`L3..L15`, `13 L`) перенесены без потерь (`missingNonEmptyLines = 0`) в [`05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT_ARCHIVE.md).
> 📦 **Архив 1:1 (`DocsSync-Wave58`, `2027-01-02`):** срезы `Wave56..Wave20` (`L8..L196`, `189 L`) перенесены без потерь в [`05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT_ARCHIVE.md) (`missingNonEmptyLines = 0`).
> **Статус:** 🟢 **Храповик `check:route-callers` — `EXIT=0`, `0` внутренних сирот и `0/0` пустых `*Api.ts` экспортов (`2026-12-31`, `25c52460bd` / `B381`, `MAX_MULTIPLE_IMPLEMENTATIONS = 222`; ранее `227` на `2026-12-28` `a911ff8a72`, `1587` `/api`-роутов)**; исторические срезы `H-57` / `Neon-5` ниже сохранены как журнал. Остаток полировки: `222` маршрутов с несколькими реализациями и `15` неразобранных runtime-URL (`blob`/presigned/audio/`apiAuthFetch`).
> **Диспетчер:** [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | [`05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md#L239-L261) | Карточка: [`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) (`H-57`) | Реестр: [`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md).

---

## 1. Живой машинный срез (`node scripts/check-route-callers.mjs --live`, 2026-12-15)

| Метрика | Было (`2647f6cb` → `fb018d25`) | Стало (`MINE-44`) | Комментарий и первопричина |
|---|---:|---:|---|
| Файлов сервера просмотрено | `1 165 → 1 183` | **1 195** | Сканирование `apps/api/src/routes/**` + `server.ts` (`Helium-158`: удалён `analytics/cohortRoutes.ts`) |
| Статических маршрутов `/api/*` (+ вне `/api`) | `1 542 → 1 504` | **1 441** (+ **136**) | Актуальный статический прогон `check-route-callers.mjs` (`1 444 → 1 441` после `-3` 2FP-дублей `Helium-158`) |
| **Живых маршрутов Fastify `--live` (без auto-HEAD)** | *не измерялось (dist устарел)* | **2 009** *(2 770 с `HEAD`, срез `2026-12-15`)* | Реальный `createDenteApiApp()` / `printRoutes()`, `0` фантомных файлов! |
| Живых маршрутов вне статики (`onlyLive`) | *неизвестно* | **518** *(срез `2026-12-15`)* | `183` вызываются UI, `83` внешние, **`293`** внутренние uncalled (циклы `for (const path of [...])` и `registerX(path)`) |
| Фантомных/неподключённых файлов (`onlyStatic`) | *70 ложных из-за бага `:a\|:b`* | **0 фантомов** *(3 wildcard/шаблона)* | `GET /api/models/*`, `GET /api/radiology/*` (смонтированы в `routeRegistrar.ts:345`, сворачиваются `find-my-way`) + шаблон `/api/portal/:slug/${asset}` |
| Файлов клиента просмотрено | `10 004 → 10 076` | **10 323** | `web=10 206`, `electron=83`, `android=10` (нативные без `assets/public`), `cloud-relay=20`, `cli/packages=4` |
| Вызовов `fetch` (+ вне `fetch`) | `1 324` (+ `529`) | **1 508** (+ **594**) | `+52` тестовых; статический прогон `check-route-callers.mjs` |
| Легитимных внешних/служебных поверхностей (`classifySurface`) | `91` | **110** *(без вызывающего в статике)* | Полная раскладка по 14 честным категориям (Класс A ниже; ранее `113` в `MINE-44`) |
| **Внутренних маршрутов без вызывающего (`KNOWN_DEAD_ROUTES`)** | `665 → … → 246 → 212 → 201` | **159** | Потолок в `routeTopologyAndLiveCallers6G.test.mjs` затянут `201 → 159` (`Neon-5` Batch 9: `-42` живых маршрутов подключены через `*Api.ts` + боевой UI). |
| **`fetch(url)` с неразобранным адресом (`dynFetchCount`)** | `314 → 19` | **16** (`-95%`) | Добиты default-param wrapper (`opgModelStorage.ts:179`), `useClinicMutation` (`useStaffChairScheduleDrafts.ts:64`), и внешние не-API зонды (`networkDeviceScanner`, 1C OData) |
| Вызовов с неразобранным HTTP-методом | `7 → 0` | **0** | `100%` чистота |
| Маршрутов с мульти-вызовами на клиенте (`H-57C`) | `302 → 313 → 324 → 323` | **321** (`MAX_MULTIPLE_IMPLEMENTATIONS = 321`) | `-2` после консолидации ДМС-вызовов в `apps/web/src/services/insuranceApi.ts` |

---

## 2. Исчерпывающая 5-классовая архитектура всех маршрутов (Классы A / B / C / D / E)

### Класс A — Ложные сироты: реально живые маршруты вне `apps/web/src` (закрыто `-39` в `MINE-44`, всего `113` поверхностей)

1. **Реальные вызывающие в репозитории вне `apps/web/src` (переведены из «мёртвых» в живые, `-6`):**
   - **LAN Mesh CLI-узел [`bin/clinic-lan-node.mjs`](file:///C:/Clinic_MVP/dental-crm/bin/clinic-lan-node.mjs#L241-L471) (`-3`):** `GET /api/network/lan-mesh/handshake`, `POST /api/network/lan-mesh/handshake`, `POST /api/network/lan-mesh/mutations`.
   - **Официальная нода n8n [`packages/n8n-nodes-dente/nodes/Dente/Dente.node.ts`](file:///C:/Clinic_MVP/dental-crm/packages/n8n-nodes-dente/nodes/Dente/Dente.node.ts#L293-L337) (`-3`):** `POST /api/acquiring/payments`, `POST /api/integrations/calendar-sync/push`, `POST /api/integrations/calendar-sync/pull`.
   - **Cloud Relay [`apps/cloud-relay/src/chunkProtocol.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/chunkProtocol.ts#L379-L429) и [`apps/cloud-relay/src/server.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/server.ts#L145-L154):** подключён read-only скан (проксируемые `ALLOWED_RELAY_ROUTES` и вебхуки).
   - **Android Capacitor (`android/app/src/main/**` без `assets/public`):** подключён парсер `extractNonJsApiReferences` для `.java`/`.kt`/`.xml`/`.json` (`MainActivity.java` — тонкий `BridgeActivity`, все UI-вызовы Android живут в `apps/web/src`).
2. **Честно переклассифицированные не-UI поверхности в `classifySurface()` (`-33` из `KNOWN_DEAD_ROUTES`, итого `113`):**
   - `29` — вебхуки чужих систем (`/webhook`, `/webhooks`, `/receipts/`)
   - `16` — S2S-интеграции (`1C CommerceML`, `OpenAPI BI`, партнёры ЗТЛ `/api/lab-exchange/partner/*`)
   - `13` — Telegram Mini App / Bot / короткие ссылки (`/api/telegram/webapp/*`, `/api/telegram/family/*` & `/api/telegram/loyalty/(nps|process-referral|referral-link)` — подтверждено `allowTelegramWebApp: true` в [`telegramReferralActionHandlers.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/telegramBotLoyalty/telegramReferralActionHandlers.ts#L484-L683), `/api/p/*`, `/api/g/*`)
   - `11` — публичный виджет записи (`/api/public/*`, `/api/v1/public/*`)
   - `11` — служебные health/metrics/diagnostics (`GET /api/system/health/detailed`, `metrics`, `local-bridges/readiness`, `resource-governor/*`, `single-session-enforcements`, `POST /api/system/support-bundle`, `GET /api/hardware/health`, `GET /api/telegram/health` — вызывается из [`deploy/docker-compose.telegram-bot.yml:21`](file:///C:/Clinic_MVP/dental-crm/deploy/docker-compose.telegram-bot.yml#L21), `GET /api/pharmacology/warmup-status`)
   - `7` — портал пациента (`/api/portal/*`)
   - `6` — демо/песочница (`/api/demo/*`, `POST /api/auth/demo/seed`)
   - `6` — Zero-Brick Fleet daemon (`/api/fleet/nodes`, `heartbeat`, `releases/check`, `upgrade-events`)
   - `4` — внешний календарь CalDAV / iCal
   - `3` — DICOMweb (внешние КТ/RVG-станции)
   - `3` — мобильный OTA + CI/CD publish (`POST /api/mobile/publish` — `requireSuperadmin` в [`mobileOta.ts:543`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/mobileOta.ts#L543-L553))
   - `2` — Photo Bridge смартфон-камера (`POST /api/photo-bridge/barcode/:param`, `presign-put` — в `ALLOWED_RELAY_ROUTES` [`chunkProtocol.ts:383`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/chunkProtocol.ts#L383))
   - `1` — Warm Standby heartbeat (`POST /api/network/lan-standby/heartbeat`)
   - `1` — публичные статические ассеты (`GET /api/radiology/*`, `GET /api/models/*` — [`publicAssetsRoutes.ts:376-392`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/publicAssetsRoutes.ts#L376-L392))

---

### Класс B — Реальный мусор сервера: 2FP path-alias дубли (снесено `49`, остаток к зачистке)

#### ✅ Выполнено в `H-57B ч.1` (`fb018d25`, `-37`) + `H-57B ч.2` (`MINE-44`, `-12` = итого `-49` алиасов):
- **Радиология (`-4` в ч.2):** удалены `GET /api/radiology/studies`, `POST /api/imaging/studies/:id/measurements`, `PATCH /api/imaging/studies/:id/bind-tooth`, `PATCH /api/imaging/studies/:id/bind-visit` из [`studiesRegistration.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/modules/studiesRegistration.ts); удалены 2 мёртвых fallback-вызова в [`useRadiologyArchiveLogic.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/archive/modules/useRadiologyArchiveLogic.ts).
- **Стерилизация / СанПиН (`-2` + `1` канонизация в ч.2):** удалены `POST /api/sanpin/autoclave/cycles` и `GET /api/sanpin/sterilization/cycles` из [`sterilizationRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/sanpin/sterilizationRoutes.ts); переключены [`SanPinSterilizationJournal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sanpin/SanPinSterilizationJournal.tsx), [`useSanPinCyclesFetch.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sanpin/journalModules/useSanPinCyclesFetch.ts); `POST /api/sterilization/autoclave-import` канонизирован в `POST /api/sanpin/sterilization/autoclave-import` ([`AutoclaveLogImportCard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sanpin/AutoclaveLogImportCard.tsx) + [`waveH2DeltaH6HardwareBridges.test.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/tests/routes/waveH2DeltaH6HardwareBridges.test.ts)).
- **Прейскурант (`-2` в ч.2):** удалены 0-caller алиасы `GET /api/pricelists` и `POST /api/services/batch-reprice` из [`pricelist/routeHandlers.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/pricelist/routeHandlers.ts).
- **ЗТЛ / Наряды (`-4` в ч.2):** удалены 0-caller алиасы `PATCH/POST /api/clinical/lab-orders/batch-status` и `PUT /api/{clinical/lab-orders,lab/orders}/:id/status` из [`orderStatusPatchRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lab/orderStatusPatchRoutes.ts).

#### 🗑️ Оставшиеся 2FP-алиасы на снос (Транш `H-57B ч.3` — ✅ ч.3a `-23` `lab/*`+`egisz/outbox/*` DONE; в ч.3b остаётся ~21 статический дубль):
1. **В статическом списке `494` (`~21` оставшийся 2FP-алиас в ч.3b):**
   - **✅ Снесено в `H-57B ч.3a` (`23` 2FP-алиаса):** `routes/lab/*` (`19`: `17` `/api/clinical/lab-orders*` + `2` `/api/lab-orders/:id/(pay|mark-installed)` — мигрированы `14` API-тестов + `dentalLabSSOT.test.tsx`) и `routes/egisz/outboxRoutes.ts` (`4`: `/api/clinical/egisz/outbox/*`, кроме `GET /api/clinical/egisz/outbox`, который реально вызывается `egiszApi.ts:36`).
   - `routes/appointments/appointmentsMutationRoutes.ts` (`4`): `GET /api/schedule`, `PUT /api/appointments/:id`, `PUT/PATCH /api/schedule/appointments/:id` (канон: `GET /api/appointments`, `PATCH /api/appointments/:id`).
   - `routes/odontogram/` (`4`): `GET /api/odontogram/patient/:id`, `GET /api/patients/:id/odontogram`, `GET /api/odontogram/tooth-history/:p/:t`, `GET /api/patients/:id/tooth-states/history`.
   - `routes/telephony/index.ts` (`4`): алиасы с `:organizationId` в URL (`/:orgId/outbound`, `/:orgId/outbound-call`, `/:orgId/calls/:id/transcript`).
   - Прочие дубли (`10`): `GET /api/my-earnings` (дубль `/api/doctor/my-earnings`), `POST /api/billing/sbp/verify-payload` (дубль `/api/sbp/verify-payload`), `POST /api/patients/recall-candidates/:id/status` (дубль `/api/recalls/:id/status`), `DELETE /api/staff/:id` (дубль `/api/settings/staff/:id`), `PUT /api/clinical/tasks/:id` (дубль `/api/tasks/:id`), `GET /api/documents/templates*` (дубль `/api/document-templates*`), `POST /api/cash/refund` (дубль `/api/fiscal/refund`).
2. **Вскрытые `--live` в циклах `for (const path of [...])` (`293` внутренних uncalled live-only роутов):**
   - **НЕ мусор (`25`):** `POST/PUT/PATCH/DELETE` 403-блокеры иммутабельности 152-ФЗ в [`audit.ts:472-505`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/audit.ts#L472-L505).
   - **2FP-алиасы `/api/v1/*` (`~68`):** параллельные `/api/v1/` к `/api/` в `treatmentPlanRoutes.ts`, `clinicalBundlesRoutes.ts`, `agentSessionRoutes.ts` (`/api/copilot/sessions` vs `/api/v1/copilot/sessions` vs канонический `/api/agent/sessions`), `billingRoutes`, `expenses`, `finance`, `orthodontics`, `patients/relationships`, `schedule/leases`.
   - **2FP-алиасы Кассы/Фискала (`~42`):** 4-кратное размножение `/api/cash/*` ⇄ `/api/cashbox/*` ⇄ `/api/fiscal/*` ⇄ `/api/finance/*` в `shiftLifecycleRoutes.ts`, `receiptRoutes/index.ts`, `cashboxPaymentRoutes.ts`.
   - **2FP-алиасы Склада (`~56`):** дублирование `/api/inventory/:orgId/*` vs `/api/inventory/*` vs `/api/treatment-consumables/*`.
   - **Прочие `--live` алиасы (`~48`):** `/api/telephony/:organizationId/*`, `/api/crypto/*` (дубль `/api/cryptopro/native/*`), `/api/settings/clinic-profile` (дубль `/api/settings/clinic/profile`), `/api/perio/:id` (дубль `/api/periodontogram/:id`), `/api/dsd/*` (дубль `/api/aesthetic/dsd/*`), `/api/installments/contracts` (дубль `/api/installments`).
   - **Реальные неподключённые `Wire to UI` внутри `--live` (`~54`):** `POST /api/agent/proactive/(approve|reject|dismiss-alert)`, `POST /api/imaging/cbct/stl-registration`, `POST /api/patients/:id/treatment-plans/:planId/(price-freeze|discount-mode)`, `POST /api/schedule/(day-confirmations|tomorrow-reminders)/dispatch`, `POST /api/orthodontics/:id/(aligners/issue-set|stages/advance)`.

---

### Класс C — Живой готовый Backend без UI-проводов (`~473` из `517` статических маршрутов)

Честное разделение на **`PILOT-0` (`H-57D`, нужно подключить в боевой UI до пилота)** и **`future_horizon_api` (`V3/V4`, не блокирует пилот и НЕ является гнилью)**:

#### 1. Приоритет `PILOT-0` / `H-57D` (`~125` маршрутов — реальные пробелы UI)
| Бизнес-домен | Кол-во | Ключевые маршруты | Целевое место в UI |
|---|---:|---|---|
| **Авторизация и сессии** | **8** | `GET /api/auth/sessions`, `POST /api/auth/sessions/revoke-all`, `POST /api/auth/logout`, `GET /api/auth/status`, `POST /api/auth/clinic/set-password`, `POST /api/auth/staff/set-pin`, `POST /api/auth/setup/init`, `GET /api/staff/:id/sessions` | `Настройки → Безопасность и сессии` + кнопка «Выйти на всех устройствах» |
| **Касса, ККТ и авансы** | **18** | `GET /api/fiscal/queue`, `POST /api/fiscal/queue/:id/retry`, `retry-all`, `POST /api/fiscal/correction*` (`3`), `GET /api/fiscal/x-report`, `POST /api/fiscal/devices/test-connection`, `POST /api/fiscal/validate`, `GET /api/cashbox/patients/:id/balance`, `POST .../advance/(credit|debit)`, `POST .../retry-fiscalize`, `GET /api/cash/expense-reasons`, `GET /api/billing/fiscal-queue/pending` | `Касса → Очередь чеков ККТ / Коррекция / X-отчёт` + `Карта пациента → Баланс и аванс` |
| **Семейный счёт** | **4** | `GET/PUT/DELETE /api/finance/family*` | `Карта пациента → Семейный депозит` |
| **ЭМК, приём и техкарты (BOM)** | **16** | `GET/PUT /api/pricelist/:id/bom`, `GET /api/pricelist/(categories|export)`, `GET/POST /api/visits/:id/consumables`, `POST /api/visits/:id/(apply-plan-items|complete-work-order)`, `GET/POST /api/visits/:id/photo-protocol`, `GET/POST/PUT /api/visits/:id/perio`, `GET /api/appointments/:id/visit`, `GET /api/outpatient/verify*` (`3`) | `Приём / ЭМК` (вкладки Расходники, Фотопротокол, Пародонтограмма) + `Прейскурант → BOM` |
| **Карта пациента и рекламации** | **12** | `GET/POST/PUT/DELETE /api/patients/:id/tickets*`, `PUT/DELETE /api/patients/:id/reclamations/:id`, `POST .../formal-response`, `POST .../vkk-invitation`, `GET /api/patients/archive-reasons`, `POST /api/patients/:id/unarchive`, `POST /api/patients/:id/reveal-phone`, `POST /api/patients/:id/consents/share-link` | `Карта пациента → Архив / Рекламации / Согласия` |
| **СанПиН и ЦСО (индикаторы/журналы)** | **16** | `GET/POST /api/sanpin/sterilization/daily-tests`, `POST .../pso-tests`, `scan`, `link`, `generate-barcode`, `unseal`, `GET/POST /api/registers/temperature-humidity/*` (`4`), `GET/POST /api/registers/emergency-biohazard`, `GET/POST /api/registers/(sanpin|regulatory-export|sanpin/shift-close)`, `DELETE .../bactericidal|pso` | `СанПиН / ЦСО` (доподключить кнопки «Ежедневный тест», «Сканер пакетов», «Температурный журнал», «Экспорт») |
| **Настройки, бэкапы, шаблоны, чат** | **15** | `GET /api/settings/backup/list`, `POST /api/settings/backup/restore`, `CRUD /api/settings/message-templates` (`4`), `POST /api/staff-chat/read`, `GET/PATCH /api/workspace/(chairs|profile)`, `DELETE /api/waitlist/:id`, `GET/POST /api/document-templates/(variables|:id|:id/render)`, `GET /api/documents/:id/treatment-plan-pdf`, `POST /api/documents/pep-sms/(send|verify)` | `Настройки → Резервные копии / Шаблоны`, `Чат персонала` (`W12B2`), `Документы` |
| **AI Copilot (режимы и проактивность)** | **5** | `GET /api/agent/tools`, `GET /api/agent/proactive/pending`, `POST /api/agent/tier0/route`, `POST /api/agent/mcp/:id/call`, `POST /api/agent/offload-research` *(`POST /api/agent/sentinel/analyze` удалён в `Helium-158` как 2FP-дубль `8y`)* | `DentaAssistantDrawer` + `Настройки ИИ` |
| **Оборудование, ресепшен и экспорт** | **12** | `PUT/DELETE /api/hardware/devices/:id`, `GET /api/hardware/devices/probe-tcp`, `GET /api/export/(leads|patients|pricelist)`, `GET /api/schedule/(slots|workplaces)`, `GET /api/shifts/status`, `GET /api/attachments/:id/download`, `GET/POST /api/communications/chats/:id/(lock|unlock|heartbeat|lock-status)` | `Настройки → Оборудование`, `Омниканальный чат`, `Экспорт CSV` |
| **Остальные мелкие CRUD-хвосты** | **18** | `PATCH/DELETE /api/clinical/rules/:id`, `DELETE /api/anesthesia/logs/:id`, `GET /api/tasks/presets`, `DELETE/PATCH/PUT /api/tasks/:id`, `POST /api/audit/events`, `GET /api/staff/(extended|:id/profile)`, `POST /api/staff/(evaluate-password|validate-duplicates)`, `GET /api/speech/chunks`, `GET /api/v1/speech/live/status`, `GET /api/ai/recognition-jobs`, `POST /api/invoices/validate-plan`, `GET /api/catalogs/(teeth|tooth-defects/tree|mkb/categories/tree)` | По профильным экранам (задача `H-57D`) |

#### 2. Горизонт `V3 / V4` — `future_horizon_api` (`~348` маршрутов: готовый сервер, не нужен в `PILOT-0`)
- **Снабжение и ЭДО/УПД (`supplyEdoRoutes.ts` `12` + `edoGatewayRoutes.ts` `5` = `17`):** прогнозы закупок, поставщики, УПД-парсинг/генерация, ЭДО-шлюз.
- **ДМС-клиринг и корпоративные B2B-договоры (`dmsAndCorporateRoutes.ts` `7` + `dmsRegistries` `6` + `claimApproval` `3` + `policyQuery` `3` + `guaranteeLetters` `4` = `23`):** реестры ДМС, МЭЭ-дефекты, гарантийные письма, ежемесячные акты.
- **Финансовая броня, Fraud Audit, Analytics Warehouse и доп. отчёты (`financialArmor` `6` + `fraudAudit` `3` + `warehouseAnalytics` `3` + `reports/*` `8` + `analytics/*` `5` + `reconciliation/integrity` `1` = `26`):** корректировочные записки, сверка эквайринга, когорты/LTV, кассовый прогноз.
- **Агрегаторы записи, СНГ-мультивалютность, CalDAV-синхронизация, DaData (`aggregators` `7` + `currency` `5` + `calendarSync` `5` + `bookingHub` `3` + `dadata` `3` + `yandex-calendar` `1` + `cis-fiscal-codes` `2` = `26`).**
- **ЕГИСЗ N3.Health PIX/EMK/EventLog/NSI + РЭМД + DSS (`n3/*` `10` + `egisz/outbox` `4` + `visitCdaExport` `1` + `medlegal/dss-sign` `1` = `16`).**
- **Омниканальные боты, Telegram Account/Billing/Supervisor/Presets и WABA (`telegram/*` `22` + `omnichannelBots` `8` + `whatsapp/*` `3` + `communications/bridges|campaigns|templates` `4` = `37`).**
- **Специализированные студии V3: Пародонтограмма v2 (`10`), Ортодонтия и курсы ЗоЗПП (`8`), Импланты ISQ/паспорта (`6`), Педиатрия (`4`), Рецепты и Фармакология (`10`), Хирургия (`2`), 3D/Интраоральные сканы/DICOM-сервер и offline-буфер (`17`) = `57`.**
- **Лояльность, Маркетинг, Лиды, Revenue Autopilot (`loyalty/*` `12` + `marketing/*` `6` + `leads/*` `4` + `revenue/*` `3` + `recalls` `2` = `27`).**
- **Миграция данных из старых CRM, Torture-импорты, Sync Admin DLQ/Replay (`migration/*` `10` + `imports/*` `5` + `onboarding/import` `2` + `sync/admin|push|reconcile` `7` = `24`).**
- **Приложение под брендом клиники (`4`), Open Platform API Keys (`3`), Лицензирование (`3`), DLP Shield (`6`), МДЛП (`6`), Эквайринг/Сбербанк POS/Cloud ККТ (`14`), Сеть филиалов (`2`), ЗТЛ SLA/items/events/pipeline (`17`), Индикаторные/сервисные хвосты (`30`) = `85`.**

---

### Класс D — `322` маршрута с клиентскими дублями (`H-57C` Zero-Guessing план консолидации)

> **Ключевой архитектурный инсайт:** из `322` маршрутов с >1 обращением **только `181`** имеют >1 прямой `fetch(...)`. Топ-7 позиций по общему числу обращений (`804n`, `icd10`, `emr/templates`, `templates`, `nomenclature`, `ws/schedule`) имеют `0–1` `fetch` и `11–15` строковых ключей в 4 файлах кэша (`apiCache/*`, `statutoryCatalogCache.ts`, `wsUrlResolver.ts`) — их нужно свести к **единым константам `API_ENDPOINTS`** без переписывания сети!

**Топ-20 целей консолидации `H-57C` (`181` реальных `fetch`-дублей → `<= 30`):**

| # | Маршрут | Всего (`fetch` / `ref`) | Текущие разбросанные клиенты | Целевой SSOT фасад (`H-57C`) |
|---:|---|---:|---|---|
| 1 | `GET /api/clinical/804n` | **16** (`1` / `15`) | `apiCache/{cacheEngineCore,catalogWarmup,persistentStorage}.ts`, `statutoryCatalogCache.ts` | Единый `STATUTORY_CATALOG_URLS` в `services/storage/statutoryCatalogCache.ts` |
| 2 | `GET /api/clinical/icd10` | **16** (`1` / `15`) | Те же 4 файла кэша | Единый `STATUTORY_CATALOG_URLS` |
| 3 | `GET /api/emr/templates` | **14** (`0` / `14`) | Те же 4 файла кэша | Единый `STATUTORY_CATALOG_URLS` |
| 4 | `GET /api/templates` + `POST /api/templates` | **13** / **12** (`1` / `12`) | Те же 4 файла кэша | Единый `STATUTORY_CATALOG_URLS` |
| 5 | `GET /api/ws/schedule` | **13** (`0` / `13`) | `wsUrlResolver.ts` + 7 прямых хуков (`NotificationBell`, `useOdontogramSync`, `useScheduleRealtime`, `useSoftPresence` и др.) | Всегда `resolveScheduleWsUrl()` из `lib/wsUrlResolver.ts` |
| 6 | `GET /api/clinical/nomenclature` | **11** (`0` / `11`) | 4 файла кэша | Единый `STATUTORY_CATALOG_URLS` |
| 7 | **`GET /api/imaging/studies`** | **11** (`9` / `2`) | `useToothScanThumbnail`, `useRadiologyArchiveLogic`, `useCtSelector`, `useRadiationSafetyRegistry`, `useImagingQueries`, `odontogramApiClient`, `patientsApi`, `visitApi` | **`services/imagingApi.ts` (`fetchImagingStudies`)** |
| 8 | **`POST /api/patients/:param/tooth-states/batch`** | **11** (`9` / `2`) | `odontogramApiBatchSync` (`3×`), `formulaSyncService`, `visitCompletionPipeline`, `useImagingQueries`, `imagingApi`, `visitApi`, `demoInteractiveSimulation` | **`services/odontogramApiClient.ts` (`batchSaveToothStates`)** |
| 9 | **`GET /api/patients`** | **11** (`8` / `3`) | `Omnibar`, `StudyPatientBindControlModal`, `usePatientIntake`, `dicomAndCtApi`, `shiftClosingApi`, `surgeryHubApi`, `usePatientsQuery`, `patientsApi` | **`services/patientsApi.ts` (`searchPatients` / `usePatientsQuery`)** |
| 10 | **`POST /api/patients`** | **11** (`8` / `3`) | `usePatientIntake`, `useDrawerPatientIntake`, `useIncomingCallPopupController`, `CitoEmergencyIntakeModal` (`2×`), `usePatientCoreSave`, `patientsApi`, `scheduleApi` | **`services/patientsApi.ts` (`createPatient`)** |
| 11 | `GET /api/health` | **10** (`5` / `5`) | `environmentDetector`, `lanProbeCore`, `systemStatusApi`, `networkConnectivity`, `electron/*`, `cloud-relay` | `services/systemStatusApi.ts` (Web) |
| 12 | **`POST /api/imaging/studies`** | **9** (`7` / `2`) | `directRvgFileValidation`, `useHotFolderEmrDispatcher`, `radiologyExportService`, `useSensorViewerExportProtocol`, `useImagingQueries`, `imagingApi`, `mediaSyncQueue` | **`services/imagingApi.ts` (`uploadImagingStudy`)** |
| 13 | **`POST /api/documents`** | **7 → 3** *(ч.1 ✅)* | `useDocumentStudioSignAndIssue`, `blankPrintActions`, `medlegalApi`, `useDocumentCreation`, `useTreatmentContractActions` | **`services/documentsApi.ts` (`createClinicDocument`)** ✅ |
| 14 | `GET /api/imaging/studies/:param/file` | **7** (`0` / `7`) | 6 компонентов строят URL вручную (`ToothDrawerRvgAccordion`, `DicomViewerModal`, `useToothScanThumbnail`, `useVisitDiagnosticsTab` и др.) | `buildImagingStudyFileUrl(id)` в `services/imagingApi.ts` |
| 15 | **`POST /api/patients/:param/tooth-states/:param/endo`** | **7** (`4` / `3`) | `OdontogramModalsLayer`, `endoClinicalIntegrationBridge`, `endoApi`, `visitApi` | **`services/endoApi.ts`** |
| 16 | **`GET` & `PUT /api/settings/preferences`** | **7 → 2** *(ч.1 ✅)* | `preferenceHelpers.ts`, `uiRenderHelpers.tsx`, `themePreferences.ts`, `uiPreferencesConstants.ts`, `PreferencesHelpers.ts` | Единый `services/uiPreferencesApi.ts` ✅ |
| 17 | **`POST /api/settings/staff`** | **6** (`6` / `0`) | `useScheduleChairDoctorOps`, `useStaffAddForm`, `useStaffSettingsLogic`, `scheduleApi` | **`components/settings/staffMutationRequest.ts`** |
| 18 | **`PUT /api/sanpin/sterilization/equipments/:param`** | **6 → <=1** *(ч.1 ✅)* | `sterilizerDecommissionActions`, `sterilizerEquipmentFormApi`, `SterilizerFleetManager`, `useRetroactiveSterilizers`, `sanpinConsolidatedFetcher` | **`components/sanpin/sterilizerEquipment/sterilizerEquipmentFormApi.ts`** ✅ |
| 19 | **`PATCH /api/appointments/:param`** | **5 → 2** *(ч.1 ✅)* | `PendingOnlineBookingsModal`, `useQuickBookingSubmit`, `useAppointmentMutations`, `scheduleApi` (`communicationsApi` вне скоупа) | **`services/scheduleApi.ts` (`patchAppointment`)** ✅ |
| 20 | **`GET /api/lab/orders` & `PATCH .../status`** | **5** / **5** (`4–5` / `0–1`) | `DentalLabOrdersView`, `useLabOrdersData`, `useDentalLabStudioState`, `patientsApi`, `scheduleApi` | **`services/labOrdersApi.ts`** |

> **Сверка `PATCH` vs `PUT /api/lab/orders/:id` (`2026-12-28`, `#5 f37a3186`):** гипотеза `PATCH 409` на `in_progress → cancelled` **опровергнута на живой PG18** (оба возвращают `200`). Выровнены 4 реальных расхождения контракта: `cancelled → cancelled` (`200` на обоих), `cancelled → isWarranty:true` (`409` на обоих вместо тихого обнуления `priceKopecks` в `PUT`), неизвестный `bogus_status` (`409` вместо тихого фолбэка в `"sent"`), и `PUT → completed` ставит `isLockedInstalled = true` / `installedAt`. Остаток расхождения: при гарантийной переделке на `completed` `PATCH` создаёт сателлитный наряд (`labOrderPatchDb.ts:78-246`), а `PUT` (`labOrderMutateDb.ts:119-121`) разблокирует исходный (плюс разные коды `LabOrderLockedInstalled` vs `locked_installed`).
> **Диагноз `403 GET /api/medlegal/visits/:visitId/evidence-score` (`2026-12-28`, `#5 f37a3186`):** `checkDoctorVisitOwnershipInTx` (`medlegalRbac.ts:650-748`) **исправен** (не-соло врач в `small_clinic` не должен видеть чужой визит `...0137` владельца `...0004`); шторм `×4` на `#visit` создаётся двойным монтированием `ClinicalEvidenceChip` (`VisitViewHeader.tsx:40` + `MobileChairsideVisitWorkspace.tsx:87` + StrictMode) без проверки владельца и без dedupe/тихого `return null` на `403 PermissionDenied` в `ClinicalEvidenceChip.tsx:53-70`.

---

### Класс E — Вскрытые архитектурные дефекты роутинга и безопасности

1. **Баг обрезки Fastify radix-параметров `:a|:b` в `normalizeRoutePath()` — ✅ ПОЧИНЕН (`MINE-44`):**
   - `printRoutes()` склеивает параметры с разными именами на одном уровне дерева как `:patientId|:id`. Старый `normalizeRoutePath` резал такой путь на `:param|:param` → обрубал хвост, создавая `70` ложных `onlyStatic` и `~190` ложных коллизий. Исправлено регулярным выражением `/:[A-Za-z_][A-Za-z0-9_]*(?:\|:[A-Za-z_][A-Za-z0-9_]*)*/g` + добавлен регрессионный тест.
2. **Нерабочий `--live` при устаревшем `apps/api/dist` — ✅ ПОЧИНЕН (`MINE-44`):**
   - `scripts/check-route-callers.mjs --live` теперь автоматически подхватывает живой `apps/api/src/server.ts` через read-only `tsx` без перезаписи `dist` и отфильтровывает авто-`HEAD` Fastify.
3. **Несогласованные имена URL-параметров Fastify (9 объединённых radix-узлов `P2`):**
   - Живой `printRoutes()` вскрыл `9` веток с разными именами одного параметра в одном префиксе:
     - `/api/inventory/:organizationId|:itemId` (**повышенный риск:** `GET /api/inventory/:organizationId` и `DELETE /api/inventory/:itemId` делят один параметр!)
     - `/api/treatment-consumables/:id|:organizationId` (тот же риск!)
     - `/api/patients/:patientId|:id`
     - `/api/finance/family/:familyGroupId|:id`
     - `/api/clinical/implants/:installationId|:patientId|:id`
     - `/api/ortho/courses/:patientId|:id`
     - `/api/warranty/certificates/:patientId|:id`
     - `/api/schedule/ical/doctor/:doctorId|:token`
     - `/api/inventory/:organizationId|:itemId/rules/:serviceId|:ruleId`
   - **Рекомендация:** при чистке `inventory`/`treatment-consumables` убрать устаревший `:organizationId` из URL (тенант всегда берётся из `principal.organizationId` по мандату `8bo`!) и унифицировать `:id` vs `:patientId`.
4. **Конфликты `method + path` в Fastify:** **`0` реальных конфликтов** (`3` безобидных trailing-slash дубля `/api/public/booking[/]` и `/api/treatment-consumables[/]` `GET`/`POST`).
5. **Покрытие `routeFactories` и аудит `definePublicRoute`:**
   - `npm run check:route-factories = EXIT 0` (100% роутов на 5 фабриках, 0 потерянных `routeFactories`).
   - Проверенные `definePublicRoute` вне `public/`/`portal/`/`auth/`/`health` обоснованы: статические справочники без ПДн (`outpatient.ts`, `pharmacology.ts`, `clinicalDiagnosisHandlers.ts`), 403-блокеры иммутабельности 152-ФЗ (`audit.ts`), `requireSuperadmin` (`mobileOta.ts:547`) и `resolveAuthorizedOrg({ allowTelegramWebApp: true })` (`telegramReferralActionHandlers.ts`).
   - **Точечный флаг внимания (`P2`):** в [`outpatient.ts:33`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/outpatient.ts#L33) задано `allowUnverifiedHeaderRead: true` для read-ручек верификации ЭМК — перепроверить на закрытие в волне RBAC hardening.
6. **Оставшиеся `16` динамических `fetch(url)` (`НЕИЗВЕСТНО`):**
   - `13` — честные runtime-URL (бинарные/blob/presigned/аудио/внешние скачивания моделей: `activeAvifUrl`, `uploadUrl`, `att.url`, `sensorAcq.capturedImage`, `cleanUrl`, `raw16BitUrl`, `study.previewUrl`, `thumbnailUrl`, `streamUrl`, `nextTrack.streamUrl`, `dental3dSceneEngine.ts url`, `sttDownloader.cjs url`);
   - `1` — сам глобальный перехватчик [`apiAuthFetch.ts:487`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/apiAuthFetch.ts#L487) (`resilientFetch(rewritten.nextInput)`);
   - `2` — внешние 1C OData зонды в `electron/src/migrationDbProbeHelpers.cjs:521` и `migrationLocalBridge.cjs:183`.

---

## 3. План разборки на 4 волны (`H-57A` → `H-57D`)

| Поднаправление | Цель и точный скоуп | Критерий приёмки (DoD) |
|---|---|---|
| **`H-57A` ✅ DONE (`fb018d25` + `MINE-44`)** | AST-парсер [`scripts/lib/route-topology.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/lib/route-topology.mjs) доучен на `web` + `electron` + `android` + `cloud-relay` + `bin` + `n8n`, `normalizeRoutePath` `:a\|:b`, `--live` через `tsx`, + [`routeTopologyAndLiveCallers6G.test.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/tests/routeTopologyAndLiveCallers6G.test.mjs) | `dynFetchCount` **`314 → 16`**, `unparsedMethod` **`7 → 0`**, `--live` работает на живом `createDenteApiApp()`, `check:route-callers = EXIT 0` |
| **`H-57B` 🟡 PARTIAL (ч.1 ✅ `-37`, ч.2 ✅ `-12`, ч.3a ✅ `-23` = `-72` алиаса; ч.3b — остаток `appointments`/`odontogram`/`telephony`)** | Снесено **`72`** 2FP-алиаса (`37` ч.1 + `12` ч.2 + **`23` ч.3a** в `lab/*` и `egisz/outbox/*` с миграцией `14` старых API-тестов); **ч.3b:** дочистить оставшиеся `~21` статических (`appointments`, `odontogram`, `telephony`, `my-earnings`, `sbp`) + `~214` `--live` алиасов | `69/69` (ч.2) + `156/156` (ч.3a) PG18 PASS; после ч.3b — `0` 2FP-алиасов и `0` опасных `:organizationId\|:itemId` узлов |
| **`H-57C` (Консолидация `181` прямых `fetch`-дублей из `322`)** | Свести Топ-20 дублей (см. таблицу Класса D) в единые `*Api.ts` фасады и `STATUTORY_CATALOG_URLS` (Strict Type Contract, `staffToken \|\| clinicToken`, UUIDv7 `Idempotency-Key`) | `multiFetchOnly` **`181 → <= 30`** |
| **`H-57D` (`Wire to UI` для `~125` `PILOT-0` эндпоинтов)** | Подключить к UI реальные пробелы `PILOT-0` (сессии/logout, очередь ККТ/коррекция/X-отчёт, аванс/семейный счёт, BOM, фотопротокол/расходники приёма, СанПиН daily-tests, `staff-chat/read`, бэкапы); `~348` маршрутов `V3/V4` зафиксированы как `future_horizon_api` | `KNOWN_DEAD_ROUTES` **`665 → 517 → <= 350 (V3/V4 only) → 0`** |

---

## 4. Сопутствующий системный инвариант (RBAC-порядок и закрытый `PERMISSIONS`)

Вскрыто в живой проверке при разборе [`signUkep.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/documents/signUkep.ts#L141-L275) (ранее также проверялся `routes/anesthesia/logsListRoute.ts`, позднее удалённый вместе с `routes/anesthesia.ts`):
1. **Порядок `403` ДО криптографии / тяжёлой валидации:** проверка `404` существования документа и `403` RBAC (`evaluateClinicalAccess` / `assertRoutePermission`) обязана выполняться **до** `validateGostCmsPkcs7Signature` / `validateCertificateStatus` / парсинга вложений, чтобы бесправная роль не получала `400/422` до отсечения доступом (`403`) и не тратила CPU на подписи. Тяжёлая криптография выполняется **вне** транзакции БД.
2. **Закрытый enum `PERMISSIONS` (`permissionMatrix.ts`):** `permission` в фабриках обязан строго совпадать с [`PERMISSIONS`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/security/permissionsModules/permissionMatrix.ts).

---

## 5. Жёсткие предохранители против ложной «зелени» (`MINE-44`)

1. **`EXIT 0` ≠ «0 мёртвых роутов» (`KNOWN_DEAD_ROUTES` = `218`, live после правок пира `egiszApi.ts` = `215`):** храповик запрещает рост долга и требует удаления каждого закрытого маршрута. Цель `H-57C..D` — довести `PILOT-0` хвост до `0` и держать `V3/V4` под явной маркировкой `future_horizon_api`.
2. **Мультиплатформенная проверка + `--live` обязательны перед любым сносом 2FP-алиаса:** [`route-topology.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/lib/route-topology.mjs) сканирует `web`, `electron`, `android`, `apps/cloud-relay/src`, `bin`, `packages/n8n-nodes-dente/nodes`, а [`check-route-callers.mjs --live`](file:///C:/Clinic_MVP/dental-crm/scripts/check-route-callers.mjs) сверяется с реальным `createDenteApiApp()`.
3. **Сквозной пост-волновой `tsc` монорепо:** локальные коммиты воркеров проверяются скоуповым `tsc`, финальная приёмка L1 — полным `npm run typecheck:raw` (`0` ошибок в `@dental/shared`, `@dental/api` и `@dental/web`).
4. **Двусторонний Iron Gate на каждом коммите (`pre-commit` / `check:diff`) + дубли вызовов (`MAX_MULTIPLE_IMPLEMENTATIONS = 323`):**
   - [`check-staged-safety.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/check-staged-safety.mjs) (`checkRouteOrphanDiffRegression`) на каждом коммите блокирует: (а) пополнение `KNOWN_DEAD_ROUTES` и рост `MAX_MULTIPLE_IMPLEMENTATIONS`, (б) пополнение `KNOWN_MISSING`/`KNOWN_METHOD_MISMATCH` (`knownDebtLists.ts`), (в) новые внутренние сироты в затронутых `apps/api/src/routes/**`, (г) обратные перебитые провода (`Client -> 404/405`) в затронутых `apps/web/src/**`, и выводит Бойскаут-наряд по сиротам внутри открытого роут-файла.
   - ✅ **Закрыто (`H-65` + Reverse Wires + `H-57D ч.1` + срез `439 → 433 → 418 → 400 → 374 → 328 → 283`):** (1) 3 ручки `H-65` подключены в `imagingApi.ts` + `RadiologyStudiesArchive.tsx`; (2) вычищены обратные провода `VkChannelPanel.tsx` (`/api/vk/callback` -> `/api/vk/bot/settings` & `test-message`), `TelegramChannelPanel.tsx`, `CallAudioPlayer.tsx`, `atmospherePreferences.ts` (`/api/public/atmosphere/`), `useConsumablesBatchWriteoff.ts`, `useAppUpdate.ts` (`/api/mobile/version.json`), `generateAppointmentWhatsAppMessage.ts`, `statutoryCatalogCache.ts`/`apiCache/*`, `routeCallExtractor.ts` + `KNOWN_METHOD_MISMATCH = []` (`MAX_KNOWN_METHOD_MISMATCH = 0`, вычищен `GET /api/settings/staff`); (3) 7 `/api/auth/*` подключены в `authApi.ts` + `ProfileSecuritySessionsCard.tsx` (`KNOWN_DEAD_ROUTES: 477 -> 470`); (4) вычеркнуты `6` уже подключённых в `*Api.ts` маршрутов (`DELETE/PUT /api/finance/family/:param`, `GET /api/bots/:param/status`, `GET /api/export/leads`, `GET /api/export/patients`, `GET /api/finance/reconciliation/integrity`; `439 -> 433`); (5) вычеркнуты ещё **`15`** закрытых маршрутов (`GET /api/appointments/:param/visit`, `GET /api/documents/:param/treatment-plan-pdf`, `GET /api/finance/family`, `GET /api/odontogram/patient/:param`, `GET /api/patients/:param/odontogram`, `GET /api/patients/:param/tooth-states/:param/history`, `GET /api/patients/:param/tooth-states/history`, `GET /api/schedule/slots`, `GET /api/settings/backup/list`, `GET /api/visits/:param/consumables`, `GET /api/visits/:param/photo-protocol`, `POST /api/patients/:param/reveal-phone`, `POST /api/patients/:param/unarchive`, `POST /api/visits/:param/apply-plan-items`, `POST /api/visits/:param/consumables`; `KNOWN_DEAD_ROUTES: 433 -> 418`, потолок в `routeTopologyAndLiveCallers6G.test.mjs` снижен `433 -> 418`); (6) вычеркнуты ещё **`18`** закрытых маршрутов Batch D3 (`5`) + Batch 4 (`13`) (`GET /api/cash/expense-reasons`, `GET /api/cashbox/patients/:param/balance`, `GET /api/document-templates/variables`, `GET /api/fiscal/queue`, `GET /api/lab/orders/:param/events`, `GET /api/lab/orders/:param/items`, `GET /api/lab/orders/:param/scans/download-url`, `GET /api/orthodontics/:param/activations`, `GET /api/orthodontics/:param/ceph-analyses`, `GET /api/orthodontics/:param/timelapse`, `GET /api/patients/archive-reasons`, `GET /api/pricelist/:param/bom`, `GET /api/pricelist/categories`, `GET /api/schedule/workplaces`, `GET /api/supply/procurement/forecast`, `GET /api/supply/purchase-orders`, `GET /api/supply/suppliers`, `POST /api/cashbox/patients/:param/advance/credit`; `KNOWN_DEAD_ROUTES: 418 -> 400`, потолок в `routeTopologyAndLiveCallers6G.test.mjs` снижен `418 -> 400`); (7) вычеркнуты ещё **`26`** закрытых маршрутов Batch 5 + 2FP-алиасов (`DELETE /api/templates/:param`, `GET /api/agent/proactive/pending`, `GET /api/agent/tools`, `GET /api/catalogs/teeth`, `GET /api/clinical/egisz/visits/:param/receipt`, `GET /api/document-templates/:param`, `GET /api/fiscal/x-report`, `GET /api/outpatient/verify`, `GET /api/outpatient/verify/visit/:param/lock-status`, `GET /api/patients/:param/tickets`, `GET /api/patients/recall-candidates`, `GET /api/pricelist/export`, `GET /api/registers/temperature-humidity/equipments`, `GET /api/sanpin/sterilization/daily-tests`, `GET /api/staff/:param/profile`, `GET /api/staff/extended`, `GET /api/tasks/presets`, `GET /api/templates/:param`, `POST /api/imaging/studies/:param/bind-tooth`, `POST /api/odontogram/tooth-state`, `POST /api/registers/sanpin/shift-close`, `POST /api/sanpin/sterilization/pso-tests`, `POST /api/sberbank/status/:param`, `POST /api/v1/payroll/close-settlement`, `PUT /api/tasks/:param`, `PUT /api/visits/:param/perio`; `KNOWN_DEAD_ROUTES: 400 -> 374`, потолок в `routeTopologyAndLiveCallers6G.test.mjs` снижен `400 -> 374`, `unparsedMethod: 9 -> 0` за счёт поддержки `{ ...init, signal }` в `inferMethodSpecFromInit`); (8) Batch 6: `374 -> 328`; (9) Batch 7 (`deadRoutesApiClientsBatch7.test.ts`): вычеркнуты **`45`** маршрутов, подключённых в `anesthesiaApi.ts`, `authApi.ts`, `cashboxApi.ts`, `communicationsApi.ts`, `documentsApi.ts`, `emrApi.ts`, `imagingApi.ts`, `patientsApi.ts`, `scheduleApi.ts`, `settingsApi.ts`, `systemStatusApi.ts`, `visitApi.ts` (`KNOWN_DEAD_ROUTES: 328 -> 283`, потолок в `routeTopologyAndLiveCallers6G.test.mjs` снижен `328 -> 283`); (10) Batch 8 (`deadRoutesApiClientsBatch8.test.ts`): вычеркнуты **`37`** маршрутов, подключённых в `telegramApi.ts` (`22`), `communicationsApi.ts` (`6`), `marketingApi.ts` (`8`), `useLabExchangeApi.ts` (`1`) (`KNOWN_DEAD_ROUTES: 283 -> 246`, потолок в `routeTopologyAndLiveCallers6G.test.mjs` снижен `283 -> 246`); `5` 2FP-дублей отмечены `[READY FOR L1 DELETE]` (`GET /api/settings/telegram`, `GET /api/telegram/status/:organizationId`, `GET /api/marketing/campaigns`, `POST /api/leads/:id/convert-to-patient`, `PUT /api/leads/:id`); (11) `Helium-158` (`221 -> 218`, live `215` с учётом `3` `egisz/outbox/*` от пира `egiszApi.ts`): удалены 3 доказанных 2FP-дубля (`GET /api/analytics/cohorts` + `analytics/cohortRoutes.ts`, `GET /api/pharmacology/prescriptions/patient/:patientId`, `POST /api/agent/sentinel/analyze`), потолок в `routeTopologyAndLiveCallers6G.test.mjs` снижен `221 -> 218`; `GET /api/reports/revenue` (7 тестовых/пруф-файлов) и `GET /api/reports/financial-summary` (уникальный контракт `financialExecutiveSummary` с `paymentBreakdown`) оставлены. В работе: `H-49 P3` (`odontogramApiClient.ts` / `portalApi.ts` в `webCallsExistingRoutes`) и остаток `H-57C/D`.

---

## 6. ✅ Итог Анти-Потёмкинского Аудита `ROT-034 v2` (`2026-12-27`, `aed570b1` W12): `181/639 → 0 / 61 *Api*.ts + 2 *Api*.tsx`

> **Актуализация `2026-12-27` (`HEAD = 5e86eafbb8`):** исторический срез `2026-12-24` (`181 / 639` нулевых `*Api.ts` экспортов в `37` файлах) полностью погашен. По живому аудиту `aed570b1` W12:
> - `isApiServiceModulePath()` находится в **`scripts/lib/route-topology.mjs:4543-4551`** (а не `:2979`), **`scope = "all"`** уже включён в `check-route-callers.mjs` и `check-staged-safety.mjs`.
> - **`TOTAL_TRUE_ZERO = 0`** по всем **`61` `*Api*.ts`** (`50 STD + 11 EXT`) и **`2` `*Api*.tsx`**: все `32` экспорта без внешних импортёров имеют `selfHits >= 2` (внутреннее использование внутри собственного модуля).
> - **Единственный опциональный хвост:** расширить regex `/(?:Api|ApiClient)\.ts$/` на `11` `EXT`-суффиксов после завершения `826dbb3d` W10.
> - **Железный закон остаётся активным:** `check-staged-safety.mjs` блокирует любой новый `0`-UI экспорт в `*Api.ts` и любое пополнение `KNOWN_DEAD_ROUTES`. *(Историческая таблица топ-10 от `2026-12-24` сохранена в git-истории `5e86eafbb8`.)*
