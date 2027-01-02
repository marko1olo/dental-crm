# ⚙️ Том 08F — Глубокие Технические Контракты, Низкоуровневые Протоколы, Броня Масштабирования PG18/PgBouncer, Карта Распила Zustand v5 и Железо Клиники 2026/2027

> **Срез `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B576/B577/B578/B580/B583` ✅ + `Audit50/51/53-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** `B583` (`lanMeshSyncRoutes.ts` `verifyClinicBridgeAccess`, `workstationsRoutes.ts:78 requireStaffToken`), `B578` (close replay/refunds/SBP), `B577` (WebTruth acquiring + tenant `circuitKey`), `B576` (cursor outbox), `B580` (`AutoclaveNotFound`).
> - **🔴 Открыто (`Audit50/51/53-RO`):** **[Blocker]** `GET /api/sync/pull` (pre-PIN дамп); **[P0]** `rf-prod` `DENTE_BACKUP_MODE=off` + `Dockerfile`; **[P1]** `DENTE_LOW_SPEC_MODE → DENTE_LOW_SPEC`, `backupRoutes`/`backupSnapshotRoutes`/`pruneOldBackups`/`DENTETB1`, unbounded `SELECT` + `O(n²)` (`shiftReconciliationEngine`/`appointmentsNextFreeSlotsRoutes`/`bankStatements`/`labOrderQueryDb`/`insuranceAnalyticsHandlers`/`bonusBalanceService`), `lanMeshOrchestrator:189-203` overlap, `DDL 0365+` (`public_route_index` join-table, `cash_box_shifts` partial unique idx, `sterilization_packaging_type_check`, `trade_in_credits`, `proactive_clinical_alerts` GIN/`text_pattern_ops`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B560` `a53421d5e5` ✅, `B562` `89d7f07ff5` ✅, `B563` `f85764219c` ✅, `B565` `9e3d120ea6` ✅, `B568` `8bc3756549` ✅, `B572` `663ac1bdd8` ✅, `B575` `f035f0fa28` ✅, `B579` `abdbd9bcef` ✅):**
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B579` (`abdbd9bcef`)** — `billingPaymentsHandler` tie-breaker/`truncated`, `advisory lock` сессий персонала; **`B572` (`663ac1bdd8`)** — `5` `NODE_ENV` через `bypass.ts`, `scopedBridgeAuth.ts`; **`B575` (`f035f0fa28`)** — 4KB tail stdout pipe, `PRINT_CSP_META`, `[::1]`/`lstat`/abort/atomic PID, KKT/vault fail-closed; **`B565` (`9e3d120ea6`)** — `A-ASSOCIATE-RQ`/`P-DATA-TF` auth, MWL `orderBy(startsAt,id)`, rebind idempotency; **`B560` (`a53421d5e5`)** — `externalRequestId`/`offlineAttempts` backoff/`try-catch` Phase 2, `lost_lock` dispatcher, `250B/64KiB` ШТРИХ-М; **`B568` (`8bc3756549`)** — `4` AST-гарда (`budget 205/205`).
> - **🔴 Открыто (`Wave56`):** **`public_route_index`** (`apps/api/src/security/publicRouteIndex.ts:75,170,257`) — JSONB-бомба `dente_sync_pri_organizations` (**`812` `candidateOrgIds` / `32 520 B`** на горячем имени!); **`packages/shared/dist`** (**`123` устаревших, `82` сиротских `.js`** — срочный rebuild в Quiet Window!); `lanMeshSyncRoutes.ts` (`lanAuthOptions`); `DDL 0365+` (`4` склад + `2` автоклав/ЗТЛ + `kraft_*`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — статусы `B560/B565/B572/B575/B579` закрыты в `Wave56` выше):*
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B543+B548` (`5d9eb29bed`)** — `fiscalQueueWorker` `offlineAttempts` backoff (`15s → 300s`), `CashBoxNotFoundError 404`, `proactiveAlerts` `ELSE false`, `budgetLink`/`pep*`/`recovery*`/`invitation*` (`isValidUuid`); **`B550` (`da60af9aff`)** — `resolvePerOrgEnvBotToken`/`resolveSingleOrgTelegramEnvBotToken` (`10` точек), `DEFAULT_CLINIC_TIMEZONE` (`15` точек); **`B551` (`b658e85987`)** — Win32 Job Object sidecar pipes + `helium182` `lastSeqId`/`mediaDeltaDegraded`.
> - **🔴 Открыто (`Audit42-RO`, `B554/B555/B557/B558`):** **`FiscalReceiptFactory.ts:165-177`** (дрейф `packages/shared/dist`: `20/21/22` vs `70/71/72` — нужен rebuild в тихом окне!), **`cloudKktFactory.ts:824,861,881,897`** (вечный `pending_print` при throw, слепой `as`), **`dualSourceMergeService.ts:287-320`** (вся картотека в RAM — OOM 4 ГБ), **`patientMergeAndArchiveQuery.ts:61,127,155,190`** (двойной escape `е/ё` + `LIKE '%tail%'` seq scan + `slice(-10)` advisory lock), **`analyticsApiSchemas.ts:253,256,264`** (`| null` Zod рассинхрон), **`clinicalWorkloadReportsRoutes:18` & `hardware.ts:353,437,557`** (`allowClinicTokenWithoutStaff: true`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B536+540` `18064bed05` ✅, `B537` `1f34e9ba31` ✅, `B538` `d410e18425` ✅, `B544` `23424b2e89` ✅, `B545` `9656ce1cf8` ✅, `B528` `1417602878` ✅ + `Audit41-RO`):**
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B528` (`1417602878`) + `B536+540` (`18064bed05`)** — атомарный `patchClinicScalePresetRequest` (`409 ExtraChairsConfirmRequired`, `[0..6] workingDays`, `parseStrictRublesToKopecks`, `expirationUnknown`); **`B537` (`1f34e9ba31`)** — `/setup/init`, `owner ORDER BY`, `settingsGuards`, `404 no-active-visit`; **`B545` (`9656ce1cf8`)** — `409 NoActiveChair`, `OR`-delete/`ScheduleShiftRouteError`/`clinicSchedule`, `DESC+limit` резервов, `resolveIsSoloPractice`, FSM/consumables/perio; **`B544` (`23424b2e89`)** — `egressProxy`, `releaseManager`, убран `/api/offsite-vault`.
> - **🟡 Сдано в WT (`Batch543`) / 🔵 В работе (`B548`):** `budgetLinkHandler`/`budgetSigningService` (nested TX `max:5/10`, `Batch543`), `loyaltyFamilyRoutes` (`403/404` внутри `defineTenantMutation`, `B548`), `clinicFiscalQueries:366,437` (lost-update `organizations` без `FOR NO KEY UPDATE`, тихая мутация `"main"`, `B548`), `fiscalQueueWorker` (`logger=null`, без `.limit()`/`.orderBy(createdAt,id)`, `retryCount++` на offline/paper_out, `B548`).
> - **🔒 `DDL 0365+` (макс. сейчас `0364`):** `stock_batches.expiration_date NULLABLE`, `schedule_time_reservations.chair_id`, partial `UNIQUE auth_recovery_tokens(organization_id, token_hash) WHERE channel='local_uac'`, `doctor_shift_rosters.doctor_id text->uuid` *(+ прежний список ниже; также перепроверить `helium182 #1` и `waveB6` open handle)*.
>
> *Предыдущий срез `2027-01-01` (`HEAD = 67e8dad8bb`, `DocsSync-Wave51`):*
> - **✅ Закрыто в `Wave51`:** **`B514` (`9994431d1e`):** fail-closed `409` в `paymentFiscalSaga` (`KKT_DISPATCHING`/`KKT_UNKNOWN_TIMEOUT` + `AbortSignal`), `6/6` адаптеров + Komtet `webhookUrlForVerify`, Сбер per-org `circuitKey`; **`B517` (`21fa6dec80`):** **`vaultLoopbackAuth.ts`** (`internal_backup_vault`) + throttle `pgdata` + `hwToken`/`osControlToken`; **`B518` (`1200f21131`):** `409` vs replay и `Idempotency-Key` последним; **`B511`/`B512`/`B513`/`B516`/`B522`** (`withSavepoint` `VisitWorkOrderService`, STOW atomic, `LIMIT 50` накладных, HMAC `bookingOtpProofToken`, `resolveAlertVisibilityPolicy`). **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit36-RO`):** `standbyHmacAuth.ts ↔ warmLanStandbyDaemon.cjs ↔ backupSnapshotRoutes.ts` (`±60s`, replay после проверки подписи, заголовки 1:1) и `branchCacheLeaseDaemon.cjs` (Ed25519, `CROSS_INN_ESCROW_FORBIDDEN`).
> - **🔴 Открыто (`Audit36-RO + Addendum`):** **`ROT-SYNC-RECONCILE-CASHBOX-BYPASS`** (`pgOfflineReconcilerStore.ts:996-1160`), **`ROT-SYNC-INVOICE-PAID-STATUS-INJECTION`** (`syncAdministrativeHandlers.ts:378,440` + `:340,360`), **`ROT-SYNC-HLC-FUTURE-60S-POISON`** (`syncConflictResolver.ts:446,480,524-530` + `syncClinicalHandlers.ts:499-504`), **`ROT-RECONCILE-TOMBSTONE-GAP`** (`offlineMergeReconcilerService.ts:392-430`), **`ROT-BACKUP-DELTA-REBUILD-PER-PAGE`** (`backupSnapshotRoutes.ts:368-375`), `syncStreamTransport.ts:747-845` (усечение `tombstones`/`vectors`), `loadTreatmentPlan` unbounded `syncTombstones`, **`clinicScalePresetQueries.ts:156`** (игнор `_confirmResetExtraChairs` — см. [`08U`](./08U_ORTHOGONAL_CLINIC_CAPABILITIES_AND_PRESETS.md)).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B494..B507` ✅ + `Audit33-RO`/`Audit34-RO`):*
> - **✅ Закрыто в `Wave50`:**
>   * **`B497` (`c5e5543f73`) + `B507` (`686958148d`):** **`idempotencySelfManaged`** на Public/Webhook (`routeFactories.ts:45,209,244,287,613,710,782`, `warmLanStandbyRoutes.ts:183,234,276`, `aestheticOrthoPerioRoutes.ts:470,510,552`) и `cryptoProNativeRoutes.ts:899` (**`_idempotencyContext` = `0` вне `idempotencyPlugin.ts`**); **единый advisory lock `retail_placeholder_patient` в `3` точках** (`refundExecutionEngine`, `billingLookups`, `acquireLockAndReplayStage`); булев `isMedicalWorker` в auth/demo/login JWT; `RangeError` при `data.length > 254` + `[ЗАКРЫТАЯ СПЕКА — WebTruth]` в `shtrihMDriver.ts:7`.
>   * **`B494` (`9de9be3846`) + `B495` (`3163c0c318`) + `B504` (`3b3846b4d5`) + `B496` (`a0998958c5`):** **FNS ED-7-20/662 Table 114 (`70/71/72/255`)**, сняты фантомные МДЛП-теги `10531`/`701` из ФФД 1.2 и `paymentFiscalSaga`, **Сбер `code === 4`**, **`vat_22` 2026**, **`7/7` облачных ККТ** с per-org `circuitKey` и `hasCompleteFiscalTriplet` (`6/6` + `cloudKktRoutes.ts`), `BoundedTtlMap` токен-кэша Ferma, `Evotor COMBO_PAY`/paging/Hamilton, `LifePay` без query-секретов, `onConflictDoNothing` (`CLOUD_KKT_DEDUP_PENDING`).
>   * **`B503` (`597f499139`):** проброс Warm Standby HMAC env-переменных в `electron/src/ipcHandlers.cjs`.
> - **🟡 `DDL 0365+` (макс. сейчас `0364`) & `OPEN`/`WT`:** `auth.ts:217` (`is_medical_worker DEFAULT true`), `system.ts:121-122,143` (`prodoctorov_sync_exports UNIQUE(organization_id)`), `xray_scans.study_id`, `unmatched_imaging_inbox`, `clinical_ops_tasks` *(Phase A пока пишет в `proactive_clinical_alerts`!)*, `imaging_instances UNIQUE`, `inventory_supplier_invoices UNIQUE`, `stock_batches.expiration_date NULLABLE`, `lab_orders.{clinic_id,treatment_item_id}`, `payment_execution_sagas.fiscalization_owner`, `payment_refund_item_allocations`, `doctor_salary_advances`. **`OPEN`:** `ROT-FISCAL-SAGA-DOUBLE-CHECK` (`paymentFiscalSaga.ts` двойной чек/`23505`/`AbortSignal`/JSONB overwrite).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B480` ✅, `B484` ✅, `B489` ✅, `B491` ✅ + `Audit32-RO`):**
> - **✅ Закрыто в `Wave49`:**
>   * **`B484` (`578507e2e4`, `7/7 mut`)** + **`B491` (`211fefe778`, `8/8 mut`):** реализован **`standbyHmacAuth` SSOT** (`±60s`, replay `409`, `timingSafeEqual` len guard, блок primary и `forceEmergency` для HMAC, legacy compat) + полный HMAC-SHA256 клиент и `forceEmergency===true` в `warmLanStandbyDaemon.cjs`; кэш-`Map` чанков бэкапа, **fail-closed `503` без Ed25519 ключа в prod**, `snapshotSigningEnabled` (и строка статуса в UI), чистка сирот `*.part >24h`.
>   * **`B489` (`c0e7294a1c`, `12/12 PG18, 6/6 mut`):** добавлен флаг **`idempotencySelfManaged?: true`** (`routeFactories.ts:45,209,244,287,613,710,782`, `idempotencyPlugin.ts:155`, `onboardingV2Routes.ts:200`) для атомарного `executeIdempotentMutationTx`. *(В WT `B497` **`IN PROGRESS`**: перевод `warmLanStandbyRoutes.ts:183,234,276` и `aestheticOrthoPerioRoutes.ts:470,510,552`.)*
>   * **`B480` (`6dbd1d6103`, `8/8 mut`):** `GREATEST(last_value, MAX(col))` sequence restore guard в `pgRestorerSchemaAndDag.ts`, `sync_tombstones` `ORDER BY seq_id` + лимит `deletedIds` в `syncStreamTransport.ts`, `FOR UPDATE` + `withSavepoint` (`mdlpOutboxService`/интерком/`importDataHelpers`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 6a81e864dc`, `DocsSync-Wave48` — `Audit31-RO` `53.9 KB` + `B472` `f18d322bca` ✅ + `B473` `ca5757ffbb` ✅):*
> - **🔐 Проект контракта HMAC Standby Token (`Audit31-RO §3`, zero-DDL, вместо мёртвого `DENTE_VAULT_SERVICE_TOKEN` = `0` читателей в `apps/api/src`):**
>   1. **Секрет-якорь:** переиспользовать `DENTE_WARM_STANDBY_PULL_TOKEN` или выделенный `DENTE_WARM_STANDBY_HMAC_SECRET` (min 32B CSPRNG в `DesktopSecretVault`/env primary). `DENTE_VAULT_SERVICE_TOKEN` (`managedProcessLifecycle.cjs:424`) либо убрать по 2FP, либо привязать к loopback.
>   2. **Заголовки:** `x-dente-standby-node-id` (`^[a-zA-Z0-9._-]{2,128}$`), `x-dente-standby-timestamp` (unix sec, **`±60 s`**), `x-dente-standby-nonce` (`uuidv7`, `BoundedTtlMap` TTL `180 s`, `maxEntries: 4096`), `x-dente-standby-signature: sha256=<base64url(HMAC-SHA256(secret, canonical))>`. Каноническая строка: `${METHOD}\n${PATH_WITH_QUERY}\n${ORG_ID_OR_EMPTY}\n${NODE_ID}\n${TIMESTAMP}\n${NONCE}\n${SHA256_HEX_OF_RAW_BODY}`.
>   3. **Верификатор (`standbyHmacAuth.ts`):** `timingSafeEqual`, проверка `role === 'warm_standby'`, повтор nonce → `409 STANDBY_REPLAY`. Строгий лимит **6 операций своего `organizationId`**: `GET /api/backup/snapshot`, `GET /api/backup/media-vault/delta`, `GET /api/backup/media-vault/chunks/:sha256`, `POST /api/network/lan-standby/{register(role="warm_standby"),heartbeat(own nodeId),promote(!primaryAlive && expectedFencingEpoch)}` (`forceEmergency: true` — строго человеку с `requireStaffToken: true` + `settings.write`!).
>   4. **Подпись снапшота (fail-closed в prod):** `x-dente-snapshot-signature` (Ed25519) обязательна по умолчанию (`503 SNAPSHOT_SIGNING_KEY_MISSING`, убрать тихий пропуск в `backupSnapshotRoutes.ts:346-354`).
>   5. **Потоковый `DENTEMV1` манифест:** заменить `JSON.parse(fsp.readFile(manifestPath))` (`64 MB` → `>300 MB RAM`, `backupSnapshotRoutes.ts:159`) на потоковый парсер/индекс, убрать синхронную пересборку vault на `/delta` (`:399`) и `O(N)` `.find` (`:523`).
> - **⚠️ `T.A.R.S.` сверка `lifecycleHooks.ts → routeFactories.ts`:** `apps/api/src/serverModules/lifecycleHooks.ts` **существует (`559 L`)**, строки `:241-242` корректно фиксируют перевод всех HTTP-роутов на `routeFactories.ts` (`0` сырых HTTP-роутов, `3` WS upgrade). Также открыты `pgRestorerSchemaAndDag.ts:510` (`GREATEST` для shared `sync_change_log_seq_id_seq`), `onboardingV2` атомарный `schedule` + `Idempotency-Key`, `dayConfirmations/queryHandler.ts:160` (`reminder:%`).

*Предыдущий срез `2027-01-01` (`HEAD = 0d63a15986`, `DocsSync-Wave47` — `B457` `b267ad9e76` ✅, `B451` `9fc519c54d` ✅, `B462` `61ccccfdbc` ✅, `B460` `d1fe419c99` ✅, `B454` `1583c8c576` ✅, `B455` `de7238521b` ✅, `B458` `111324f497` ✅ + `Audit28/29-RO`):*
> - **✅ Закрыто в `Wave47`:** Auth Wave 3 (`B451` `35` ф., `B457` `45` ф. → живой скан non-test **`allowClinicTokenWithoutStaff: true` = `19 ф. / 22 х.`** внутри `routes/`; коммит `B457` указывал `20f/25h`); **`B462` (`61ccccfdbc`)** — фикс холодного `DELETE /api/photo-bridge/session/:token` nested TX `500`; **`B454` (`1583c8c576`)** — All-on-4 `99 → 28 warm / 32 cold HTTP`; **`B460` (`d1fe419c99`)** — `fetchDoctorPayrollDatasetBatch` (`76 → 21/22` SQL); **`B458` (`111324f497`)** — `parseStrictKopecksBigInt` SSOT (вместо `3` клонов `toKopecksBigInt`); **`B455` (`de7238521b`)** — TTL на `inMemoryBlacklist`/`modelHealthByName`/`memoryFiscalSettings` и idle eviction `fiscalHealthChecker`/`fiscalQueueWorker`.
> - **🔴 Открыто (`Audit28/29-RO`):** `0364` MVCC `seq_id` gap (`MIG-01`); `DENTE_VAULT_SERVICE_TOKEN` = `0` читателей в `apps/api/src`; **`dirtyDataSanitizer.ts:299` / `entityLoaderPayments.ts:387,227-239,436-441,520,639-702` / `entityLoaderPatients.ts:570-595,635`** (SAVEPOINT rollback double-count); `packages/shared/dist/hardware/escpos/byteCommands.js` stale (`2026-12-22`); `one_chair` вне Hard Lock (`marketingChannelRoutes:91`, `pnlRevenueModel:81`, `rebookingRoutes:223,713`, `appointmentsCreateQuery:300`, `onboarding/index:204`, `onboardingV2Routes:483`); `5+1` demo-org утечек (`deduct*`, `photoBridgeSessionRoutes`, `sbpQrService`, `omnichannelBots`, `telegramRuntimeDefaults`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B440` `2bc469605c` ✅, `B441` `6bee23dd7d` ✅, `B445` `68242e9c26` ✅, `B452` `89e69ff5b0` ✅, `B453` `c84856343a` ✅ + `Audit26-RO`):*
> - **✅ Закрыто в `Wave46`:** **`B445`** (удалены `dbRaw`/`hasDirectDbMocks`, `runDetachedWithoutTx` в `rls.ts:147`, `PublicRouteIndexNestedTxError` в `publicRouteIndex.ts`, `wsBroker` инвалидация, fail-closed `one_chair != solo_doctor`, eviction `4xx` из идемпотентности); **`B441`** (фикс бага Drizzle `jsonb` сериализации строк с ведущими нулями); **`B440`** (`BigInt` JSON фикс, `cashboxLedgerStage.ts:21` импорт `requireSafeKopecksNumber`, SSOT `fiscalizationOwner`, `409 RefundInProgress`); **`B452`/`B453`** (`allowClinicTokenWithoutStaff: true` non-test: **`HEAD = 101 ф. / 127 х.`**, **`WT = 20 ф. / 26 х.`**).
> - **🔴 Открыто (`Audit26-RO` & Hard Locks):** `toKopecksBigInt` ×3 (`fiscalTaxation.ts:144`, `acquiringGatewayService.ts:799` [индекс графа сдвинут `:507 → :799`, нужен `mode:"full"` reindex!], `invoiceMixedFiscalBuilder.ts:109`); `inMemoryBlacklist` (`patientArchiveReasonsAndBlacklistsQuery.ts:10`), `modelHealthByName` (`modelHealthEngine.ts:16`), `orgWorkers`/`orgTimers` (`fiscalHealthChecker.ts:97-130`, `fiscalQueueWorker.ts:777-808`); `scripts/lib/route-topology.mjs` (`5 645 L`) и `scripts/check-staged-safety.mjs` (`7 585 L`); **`cashboxAccessGuard.ts:23-26`** (`{"solo_doctor", "one_chair"}`) vs **`medlegalRbac.ts:294`** (`=== "solo_doctor"`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B439` `89d98433e1` ✅, `B444` `078eff533b` ✅, `B443` `58209cc9f0` ✅, `B448` `da5cd24a94` ✅ + `Audit25-RO`):**
> - **✅ Закрыто в `Wave45`:** `B444` (`078eff533b`: `branchCacheLeaseDaemon ↔ mixedVatContracts .strict()` + PEM propagation, ШТРИХ-М `frameLen+3` + tz, `0x85` `[ЗАКРЫТАЯ СПЕКА]`, `expectedFencingEpoch`, split media `mtime` vs db `seqId`, print SSRF, `routeResolver` deep-links); `B439` (`89d98433e1`: DNS-always SSRF + `allowTestLoopback`, vault allowlist & `2 MB`, `tx` passthrough); `B443` (`58209cc9f0`: `yauzl` ZIP64 + Zip-Slip abort, `hashtextextended` & `16 MB` preview, waybill advisory lock & BigInt НДС, `outerTx storno EXISTS`).
> - **🔴 Новое из `Audit25-RO`:** **`ROT-IMPLANT-ALLON4-98-SQL` (`→ B454`)** — точный разбор `~94–98` PG-запросов (дубль `FOR UPDATE` на `inventory_items`/`tooth_states`, `5× clinicTimeZone`, поштучный цикл) → цель `<=30–35` SQL; **`ROT-SYNC-DLQ-AND-SNAPSHOT` (`→ B450` WT)** — `syncAdminRouteHandlers.ts:109` (`"quarantined"`), `0` `requiresFullSnapshot`, `syncConflictResolver.ts:413-453,567` (`buildOdontogramVector` пишет не-clamped `+2h` ISO; уточнён `crdt.ts:416-425` вместо `:465-485`); **`cashboxLedgerStage.ts:292`** (`ReferenceError` в `HEAD`, фикс в WT `B440`); **`allowClinicTokenWithoutStaff: true`** `HEAD = 180/256` non-test (`WT = 111/129`, `B448` узкий фильтр `165/209`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 26302e1b09`, `DocsSync-Wave44` — `B438` `26302e1b09` ✅, `B436` `7459eb43dd` ✅, `B434` `d90f4e5777` ✅, `B417` `ebb07e337f` ✅ + `Audit14`/`15`/`23`):*
> - **✅ Закрыто в `Wave44`:** `B438` (`PgOfflineReconcilerStore` замки, `TENANT_ENTITY_ID_COLLISION`, `STANDBY_STATE_CORRUPTED`, `expectedFencingEpoch`, `LIKE ESCAPE` + `orphanCutoff`); `B436` (атомарный fingerprint `keyRotationEngine`, pinned keyset cursor); `B434` (3-фазный CryptoPro sign idempotency строго вне PG TX, `UUID_REGEX` wave2 `17` ф.+`3`); `B417` (advisory lock СанПиН). *(Pre-existing perf-долг из `B417`: **`neon6BatchSqlPerformance.test.ts` #7 `All-on-4` = `98` PG-запросов вместо `<= 75`**.)*
> - **🔴 Открыто из `Audit14`/`15`/`23`:** **P0 `MIG-01` (`0364` MVCC `BIGSERIAL seq_id` gap + `COALESCE` вместо `GREATEST`)**; `allowClinicTokenWithoutStaff: true` (`316` х. / `221` ф., `46` `false`/`40` ф., `6` defs — `Audit14`); `prodoctorovRouteHandlers` `dbRaw`, `hasDirectDbMocks`, `publicRouteIndex`/`websocketBroker` мимо ALS, `idempotency` `4xx` commit+evict, `DELETE FROM users` `RESTRICT` в `DENTETB2` (`Audit15`); `branchCacheLeaseDaemon ↔ mixedVatContracts` `.strict()` `400`, `kktResponseParsers` `frameLen+2`/`0x85`/UTC QR, `denteHwAgentServer` SSRF, `wal-g` digest (`Audit23`); **DDL `0365+` `stop_factors`** (`B438`), `7 919` orgs в dev PG18; `syncAdminRouteHandlers.ts:112` и `requiresFullSnapshot` (`syncStreamTransport.ts`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B410` `297cf81545` ✅, `B406` `036636fcd5` ✅, `B422` `d3b10d678a` ✅ + `Audit11`):*
> - **✅ `297cf81545` (`B410`, `16/16 mut`):** хэш `method+path+query+Buffer` в `idempotency_keys` + `stale in_flight reclaim` + вытеснение `400/404/422`, порядок локов `cash_boxes → shifts` (ABBA), флаг `DENTETB2 dr_restore` + проверка footer + `EXISTS tenantClause`.
> - **✅ `036636fcd5` (`B406`, `13/13 mut`):** `syncTombstones` и курсор `changedVectors`.
> - **✅ `d3b10d678a` (`B422`, `20/20 mut`):** `DATABASE_MIGRATE_URL`, Valkey `noeviction`, `denteHwAgentServer` `95s`/origin/KKT SSRF.
> - **🔴 Остаток `Audit11`:** `dente-wal-push.sh:10-25` (отсутствие маркера считается нормой), `docker-compose.prod.yml:310` (`pgbouncer || nc -z`), `migrate.ts:389-422` (тихий checksum drift), `coredns-lan` Corefile.
>
> *Предыдущий срез `2026-12-31` (`HEAD = cb8a86cb03`, `DocsSync-Wave41` / `Batch412` — `Audit01`, `Audit02`, `Audit06`, `Audit08` `READ-ONLY`):*
> - **Факт-коррекция `Audit01`:** глобальный `onRoute` в `lifecycleHooks.ts:241-242` уже снят (5 `routeFactories`, 2 WS-хендлера). **Новые контракты/риски `P0/P1`:** `idempotency_keys` (`payloadHash` без method/url/params/query/Buffer, `stale lock reclaim` без `FOR UPDATE`, кэш `400/404/422` на 24ч); ABBA deadlock `shiftCloseHandler.ts:358-372` (`cash_box_shifts → cash_boxes`); `DENTETB2` `pgRestorerSchemaAndDag.ts:242,273` (`app.dente_dr_restore='off'` ДО Pass 1 → шторм `0364` `sync_change_log`, нет `tenantClause` в `flushDeferredUpdateBatch`); `agent_scheduled_tasks.*_kopecks` `integer → bigint`; `idempotency_keys.clinic_id` (хранит `organization_id`); `planApprovedInvoiceService` / `UNIQUE` против двойного счёта; `archiveInspector.ts` (`.part-*`, без ZIP64/pre-unpack SHA-256); `4` ГБ OOM (`scannerZipExtractor`, `stowStreamWriter`, `hardwareDiscoveryService` `execFileSync`). **Hard Locks / `DDL 0365+`:** см. `DATABASE.md` и `SYSTEMIC_ROT_RATCHET.md` (`105` schema files, `349` SQL до `0364`, `109` journal entries; dev-роль `dental` `rolsuper=true`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 0b4f8d0325`, `DocsSync-Wave37` / `Batch370` — `B352`, `B355`, `B360`, `B363`, `B362`, `B347` ✅ поверх `Wave33`):*
> - **✅ `0b4f8d0325` (`B347`, `10/10 PASS`, `HEAD`) · `92bf8b4f97` (`B352`, `15/15 mut`) · `009d50b3bf` (`B360`, `3/6 mut + 3 equiv`) · `87746ac51f` (`B355`, `5/5 mut`) · `5337a9f9af` (`B363`, `13/13 mut`, `@dental/shared` rebuilt) · `4b58956af6` (`B362`, `10/10 mut`):** **`apps/api/src` и `apps/web/src` `kopecksToRub*(Number(` → `0/0`** (`24 → 0` в `B347`, реэкспорт `formatKopecksForInput` из `@dental/shared`; глобально во всём монорепо ровно `1` хит `progressiveNdflCalculator.ts:82`, в работе `B372`), закрыты последние `3` `typeof === "bigint" ? Number(` в печати; leap-year `pdnComplianceAndLnaService` (`addCalendarMonthsInClinicTz`), снят `.default(0)` discount-wipe в `treatmentPlanUpsertSchema`; **P1 Split-Brain `ClinicalTasksPanel` закрыт** (`/api/clinical/tasks*` `GET/POST/PATCH/DELETE` + `evaluateClinicalAccess` + `idempotency` + `ROT-058 404`); SSOT `extractCityFromAddress` и `BigInt` `formatKopecksForInput` в `@dental/shared`.
> - **🔴 Открыто (`Wave37`):** `progressiveNdflCalculator.ts:82` (`kopecksToRubles(Number(payoutTaxKop))`); `documentTabularParser.ts:114,147` (`Number(formatKopecksToRubles(kopecks))`); `packages/shared/src/lab/labScheduleIntegration.ts:79,108` (`ROT-037` `id.slice(0,6)` + host TZ); `packages/shared/src/schedule/iCalGenerator.ts` (`1f/3h` `webcal://`); `reputationShieldEngine.ts` (`1f/1h` `+180 * 24`); `syncWatermarkMaintenanceService.ts` (`1f/1h` `setUTCFullYear`); **`rolsuper=true, rolbypassrls=true` у локальной dev-роли `dental`**; `3` хвоста `check-route-callers.mjs` (`B367`); `inventoryTechCardsTable.ts:23`; `campaignsSchema.ts:83-92`; `cashBoxes.branchId`; `2` legacy `AUTH_SECRET`; **`DDL 0365`**, `DEFAULT_CLINIC_MODE`, `backups/`, `gitleaks MISSING`.
>
> *Предыдущий срез `2026-12-31` (`HEAD = 54e0e3bfa2`, `DocsSync-Wave33` — `B318`, `B319`, `B321`, `B316`, `B317` ✅):*
> - **✅ `54e0e3bfa2` (`B319`, `12/12 mut`, `HEAD`) · `54570ff029` (`B318`, `11/11 mut`) · `345615ddab` (`B321`, `12/12 mut`, `@dental/shared` rebuilt) · `217de19966` (`B316`, `10/10 mut`) · `4b672721c6` (`B317`, `10/10 mut`):** P0 Host-header poisoning закрыт в `yandexCalendar.ts` и `vk/botRoutes.ts` через `resolveSafePublicOrigin` (`crm.dente.app → 0/0`, `api webcal:// → 0/0`), fail-closed `503` на отсутствующем VK confirmation (`webhookAuth.ts`, `channelVk.ts`); SSOT `calculatePercentDiscountKopecksBigInt` перенесён в `packages/shared/src/money.ts` (`kopecksToNumericString(Number(` → `0/0`), `formatDiscountPercent` BigInt, `assertWholeKopecks → RangeError`, снят `.default("Стоматология")` в `packages/shared/src/onboarding/schemas.ts:76`; `labOrderMarkInstalledDb` и `warrantyPassportHandler` переведены на `calculateWarrantyTerms` + `addCalendarMonths*` (убит `setUTCMonth` overflow); серверный SSOT `buildConsentShareLegalCopy` (`15` видов согласий); `DARKROOM_TOKEN_SCOPE` подключён на `6` корней / `8` порталов (`radiology/` blue hex `14f/25h → 0/0`).
> - **🔴 Открыто (`Wave33`):** `packages/shared/src/schedule/iCalGenerator.ts` (`1f/3h` `webcal://`); `warrantyCycleService.ts:545` (`setUTCMonth`); `api_plus_180_prod` (`5f/6h`, incl. `warrantyPassportHandler.ts:285`, `createCertificateRoute.ts:170`, `readCertificateRoutes.ts:84,203`); `inventoryTechCardsTable.ts:23` (`organization_id` nullable); `campaignsSchema.ts:83-92` (нет индекса `(status, due_at, organization_id)`); `cashBoxes.branchId` отсутствует в `cashboxShiftModules`; `2` legacy `AUTH_SECRET` (`labPortalTokenSecurity.ts:62`, `labScanDirectUpload.ts:102`); **`DDL 0365`**, `DEFAULT_CLINIC_MODE`, `backups/`, `gitleaks MISSING`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30` — `B277`, `B284`, `B287`, `B288`, `B289`, `B290`, `B292` ✅):*
> - **✅ `10bb5f43f8` (`B292`, `7/7 mut`, `43/43` regress, `HEAD`) · `7263cbec99` (`B290`, `10/10 mut`) · `671a3904be` (`B277`, `11/11 mut`) · `e9ea5efdfe` (`B288`, `8/8 mut`) · `9a1664d932` (`B287`, `14/14 mut`) · `a402589d44` (`B289`, `8/8 mut`) · `43d3f6b3d6` (`B284`, `10/10 mut`):** кросс-тенантный fairness `dispatchDueCareTasks` (`dispatchWorker.ts:120-138`, `MIN(due_at) ASC, organization_id ASC`, `clampSweepLimit`); **`ofdVerificationUrl ?? null|undefined` → `0/0`** + `clinicTimeZone` в non-QR ККТ + `ORDER BY` в `managerReports/timezone.ts`; **`routes/inventory/` + `services/inventory/` + `db/` `\bNumber\([^)]*Kopecks` → `0/0`**; SSOT `resolveVerifiedActorUserId.ts` + `TreatmentPlanRouteError 404` (`8` веток, стоп 24ч отравления `idempotency_keys`); `CbctMprViewportsGrid` sanitize + `styles/ var(--(?:warn-line|danger),) → 0/0` + `web_7tok_fallbacks → 0/0`; `PublicImplantPassportPage.tsx` (`/implant-passport/<code>`).
> - **🔴 Blast-Radius кросс-тенантных воркеров и DB (`Wave30`):** (1) `autopilot.general.master_enabled` (`dispatcherCore.ts:102-117,382-385`) вызывает head-of-line blocking в `dispatchDueCareTasks`; (2) `communication_tasks` (`campaignsSchema.ts:83-94`) без частичного индекса `(status, due_at, organization_id)`; (3) проверить `selectDistinct` fairness в **`outboxQueueProcessor`**, **`statusSyncer`**, **`ephemeralRecordsRetentionService`**, **`syncWatermarkMaintenanceService`**; (4) проверить лимиты/пагинацию в **`outboxRetryQueue`**, **`planHunterEngine`**, **`TaskQueueService`**; (5) **`calendarSyncRoutes.ts:245,279`** (`webcal://${host}`); (6) `cashBoxes.branchId` отсутствует в `cashboxShiftModules` (`shift/open`, `x-report`); (7) `cbctCoronalSagittalBuffer.test.ts:141,314,315` `cwd`. **Hard Locks:** `DDL 0365`, `DEFAULT_CLINIC_MODE`, `backups/`, `gitleaks MISSING`.
>
> 📦 **Архив 1:1 (`DocsSync-Wave37` / `Batch370`, `2026-12-31`):** исторические срезы `Wave29..DDL 0360` перенесены без потерь (`missingNonEmptyLines=0`) в [`_archive/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS_ARCHIVE.md`](./_archive/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS_ARCHIVE.md). В рутинной работе архив **НЕ читать**.
>
> **Навигация:** [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) | **Тома:** [`08A`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) · [`08B`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) · [`08C`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08C_RELEASE_WAVES_ECHELON_5_6_DEPLOY_PILOT_AND_V3_ROI.md) · [`08D`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08D_RELEASE_WAVES_ECHELON_7_HORIZON_V4_ECOSYSTEM.md) · [`08E`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md) · **08F (Технические Контракты)**
> **Назначение тома:** Готовые эталонные низкоуровневые спецификации (SQL, TypeScript, байтовые протоколы, схемы железа и архитектуры памяти), чтобы субагенты **Hydrogen (`Medium`)** и **Neon (`High`)** не изобретали велосипеды и не наступали на скрытые мины продакшена на 1 000–5 000 клиниках.

---

## ЧАСТЬ 1. БРОНЯ МАСШТАБИРОВАНИЯ: PostgreSQL 18 + PgBouncer (Transaction Pooling) + Drizzle ORM + `FORCE RLS` (`MINE-36`)

Когда облачный кластер DENTE CRM вырастает с 20 до 500–5 000 клиник, перед PostgreSQL 18 неизбежно встаёт **PgBouncer в режиме `pool_mode = transaction`**. В этой связке существуют **4 смертельные архитектурные ловушки**, проверенные на практике в 2026 году:

### 1.1. Ловушка 1 — `SET LOCAL` вне явной транзакции (`Silent Cross-Tenant Leak!`)
- В `pool_mode = transaction` PgBouncer **не выполняет `DISCARD ALL`** между запросами, возвращая физический коннект в пул сразу после `COMMIT`.
- Если код выполнил `SET LOCAL app.current_clinic_id = '...'` вне явного блока `BEGIN ... COMMIT` (в режиме autocommit), PostgreSQL применяет `SET LOCAL` только к самому оператору `SET` и **молча сбрасывает его до следующего `SELECT`**!
- А если кто-то по ошибке написал `SET` вместо `SET LOCAL`, переменная прилипает к бэкенд-соединению, и следующая клиника на этом коннекте получает чужой контекст!
- **Инвариант DENTE:** 100% запросов идут строго через `routeFactories.ts` (`defineTenantQuery` = `BEGIN READ ONLY; SELECT set_config('app.current_clinic_id', $1, true); ...; COMMIT;`; `defineTenantMutation` = `BEGIN READ WRITE; SELECT set_config(..., true); ...; COMMIT;`), плюс `DENTE_STRICT_TENANT_DB_TRAP=1` (уже включено по умолчанию в `2a9fada7bb`!) физически валит любой вызов голого `db.*` вне транзакции!

### 1.2. Ловушка 2 — Prepared Statement Plan Poisoning под PgBouncer + RLS
- PgBouncer v1.21+ поддерживает `max_prepared_statements` в transaction mode, но кэширует планы по тексту SQL-запроса.
- Поскольку `clinic_id` подставляется неявно через `FORCE RLS` (`current_setting(...)`), SQL-строка `SELECT * FROM appointments WHERE starts_at >= $1` **байт-в-байт идентична** для гигантской сети на 500 000 записей и для соло-кабинета на 120 записей!
- Через 5 выполнений PostgreSQL строит общий generic plan на статистике первой клиники, и у других клиник запросы деградируют в **10–30×**!
- **Инвариант DENTE (`deploy/rf-prod/postgres/postgresql.conf` + `apps/api/src/db/client.ts`):**
  1. На кластере с PgBouncer transaction pooling выставлять **`plan_cache_mode = force_custom_plan`** (или `{ prepare: false }` в конфиге драйвера при `PGBOUNCER_TRANSACTION_MODE=1`) — планировщик PG18 строит идеальный план с учётом статистики конкретной клиники за `< 0.2ms`!
  2. Все составные B-tree индексы на мультитенантных таблицах **обязаны начинаться с `clinic_id`** (`(clinic_id, status, starts_at)`, `(clinic_id, created_at DESC)`). Благодаря нативному **PG18 B-tree Skip Scan** один такой индекс обслуживает сразу запросы с фильтром по `status` и без него!
  3. Политики одиночной клиники строго `LEAKPROOF`:
     ```sql
     CREATE POLICY tenant_isolation ON <table_name>
       USING (clinic_id = NULLIF(current_setting('app.current_clinic_id', true), '')::uuid)
       WITH CHECK (clinic_id = NULLIF(current_setting('app.current_clinic_id', true), '')::uuid);
     ```
  4. Политики сетевого `HQ` (`W32`) строго через кэшируемый **`initPlan`**:
     ```sql
     CREATE OR REPLACE FUNCTION public.get_current_org_clinic_ids()
     RETURNS SETOF uuid
     LANGUAGE sql
     SECURITY DEFINER
     STABLE
     SET search_path = public
     AS $$
       SELECT id FROM public.clinics
       WHERE organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid;
     $$;

     -- В политике ОБЯЗАТЕЛЬНА обёртка (SELECT ...) — иначе per-row evaluation 100x медленнее!
     CREATE POLICY hq_org_read ON public.appointments
       FOR SELECT
       USING (clinic_id IN (SELECT public.get_current_org_clinic_ids()));
     ```

### 1.3. Нативные Ускорители PostgreSQL 18 (Обязательный Стандарт Новых Миграций `0341+`)
- **Primary Keys append-only таблиц (`ledger_entries`, `audit_logs`, `fiscal_saga_jobs`, `sync_tombstones`, `coordinator_follow_up_tasks`):** строго `id UUID PRIMARY KEY DEFAULT uuidv7()` (встроенная функция PG18! Последовательная вставка по времени без фрагментации B-tree страниц — в 2–3× быстрее `gen_random_uuid()`!).
- **Атомарный аудит без двойного запроса:** `UPDATE payments SET status = $1 WHERE id = $2 RETURNING OLD.status AS prev_status, NEW.status AS next_status, OLD.amount_kop, NEW.amount_kop;` — нативный PG18 `OLD`/`NEW` в `RETURNING`!
- **Дисковый ввод-вывод и защита данных:** `io_method = 'io_uring'` (Linux VPS РФ) / `io_method = 'worker'` (Windows `.exe`) + `initdb --data-checksums` (раннее выявление битого HDD/NVMe до тихой порчи базы!).

---

## ЧАСТЬ 2. КАРТА РАСПИЛА `AppLogicContext` (`128` Свойств / `29` Модулей → `5` Изолированных Zustand v5 Сторов, `W22`)

Сейчас `apps/web/src/hooks/appLogic/index.ts` собирает `128` свойств из `29` модулей в гигантский объект контекста, из-за чего изменение любого поля (например, флага модалки или текста поиска) перерисовывает десятки несвязанных компонентов.

### 2.1. Точное Распределение 5 Доменных Zustand v5 Сторов
1. **`useAuthSessionStore`** (`apps/web/src/stores/useAuthSessionStore.ts`):
   - **Владеет:** `staffSession`, `clinicProfile`, `activeBranchId`, `clinicCapabilities` (`solo_doctor` vs `network_clinic`), `permissionsSet`, `runtimeMode` (`web_browser | desktop_native | android_capacitor`), `currencyCode`, `clinicTimezone`, `toothNotation`.
   - **Действия:** `setSession`, `switchBranch`, `clearSessionForBarrier` (вызывается из `ChairsideSessionBarrier` `ca18003dc8`!).
   - **Частота изменений:** Сверхнизкая (логин / смена смены / смена филиала).
2. **`useActivePatientVisitStore`** (`apps/web/src/stores/useActivePatientVisitStore.ts`):
   - **Владеет:** `activePatientId`, `activeVisitId`, `isVisitDraftDirty`, `activeEmkTab`, `selectedTeethFdi[]`, `voiceDictationState` (`idle | listening | processing | offline_fallback`), `parkedDraftBanner`.
   - **Инвариант:** Сброс всех полей строго при `clearSessionForBarrier()` (BOLA-защита на общем планшете!) и `key={patientId}` на `PatientCardModal`.
3. **`useScheduleViewportStore`** (`apps/web/src/stores/useScheduleViewportStore.ts`):
   - **Владеет:** `selectedDateYmd`, `viewMode` (`day | week | feed`), `selectedDoctorIds[]`, `selectedCabinetIds[]`, `clipboardAppointment`, `freeSlotsModalState` (параметры drill-down с KPI `<65%` из `4df04f2869`!).
   - **Частота изменений:** Высокая на экране расписания — полностью изолирована, чтобы клик по дате в расписании **никогда** не перерисовывал TopBar, Кассу или Ассистента!
4. **`useModalOverlayStackStore`** (`apps/web/src/stores/useModalOverlayStackStore.ts`):
   - **Владеет:** `modalStack: Array<{ id: ModalId; key: string; payload?: unknown; canCloseOnEsc: boolean }>`, `activeStudioOverlay` (`WorkspaceStudioOverlayHost`), `omnibarOpen`, `assistantDrawerOpen`, `toastQueue[]`.
   - **LIFO `Esc` Инвариант (`W25`):** Единственный глобальный `keydown` слушатель (`event.code === 'Escape'`) вызывает `popTopOverlay()`, закрывая **строго верхний** открытый слой (поповер → модалка → шторка), никогда не закрывая два слоя сразу и проверяя `isDirty` черновика!
5. **`useClinicSettingsUiStore`** (`apps/web/src/stores/useClinicSettingsUiStore.ts`):
   - **Владеет:** `themeMode` (`light | dark`), `lowSpecMode`, `workspaceComplexityMode` (`first_day_5_screens | full` из `W13`), `activeSettingsScope` (`clinic | branch | staff | it_admin`), `pendingOfflineOutboxCount`, `lanStandbyHealth`.

### 2.2. Жёсткий Стандарт Селекторов React 19 Compiler + Zustand v5
```ts
// ❌ ЗАПРЕЩЕНО (подписка на весь стор даже с React 19 Compiler!):
const { activePatientId, isVisitDraftDirty } = useActivePatientVisitStore();

// ❌ ЗАПРЕЩЕНО (в Zustand v5 новый массив/объект без useShallow = бесконечный цикл getSnapshot!):
const doctorIds = useScheduleViewportStore((s) => s.selectedDoctorIds.filter(Boolean));

// ✅ КАНОН 1 — примитив (строгое ===):
const selectActivePatientId = (s: ActivePatientVisitState) => s.activePatientId;
const activePatientId = useActivePatientVisitStore(selectActivePatientId);

// ✅ КАНОН 2 — объект/массив строго через useShallow + стабильный EMPTY_ARRAY уровня модуля:
import { useShallow } from "zustand/shallow";
const EMPTY_IDS: readonly string[] = Object.freeze([]);
const { selectedDateYmd, viewMode } = useScheduleViewportStore(
  useShallow((s) => ({ selectedDateYmd: s.selectedDateYmd, viewMode: s.viewMode }))
);
```

---

## ЧАСТЬ 3. ПОБАЙТОВЫЙ ПРОТОКОЛ `DENTETB2` (2-PASS FK-DAG БЕЗ `session_replication_role`) И `SEC-6 DLP` (`W20`)

### 3.1. Бинарный Формат Контейнера `DENTETB2` (Zero OOM на 4 ГБ ПК)
Архив `.dt2` является стандартным потоковым ZIP-контейнером (читается строго через `yauzl` по одной записи, **0 `fs.readFileSync`**!), внутри которого лежат:
1. `manifest.json` (незашифрованный мета-заголовок **без ПДн**, подписанный HMAC/Ed25519): `{ format: "DENTETB2", version: 2, keyId: "kek-2026-01", createdAtUtc, schemaMigrationTop: "0346", tableOrder: [...], totalRows, cipher: "aes-256-gcm", ivHex, authTagHex, sha256OfCiphertext }`.
2. `payload.ndjson.enc` — зашифрованный потоком `crypto.createCipheriv('aes-256-gcm', dek, iv)` NDJSON-файл, где каждая строка имеет вид `{"t":"patients","r":{...}}`.

### 3.2. Алгоритм Безопасного Восстановления (`BackupRestorer` — 2 Прохода без Суперюзера!)
- **Этап 0 (Проверка целостности ДО открытия транзакции БД):** Потоковая прогонка `payload.ndjson.enc` через `Decipheriv` с проверкой `decipher.final()` (`AES-256-GCM AuthTag`) и `SHA-256` во временный зашифрованный/удаляемый поток (или двойной проход `yauzl`). Если побит хоть 1 байт или неверный `keyId` — мгновенный отказ `ERR_BACKUP_INTEGRITY_FAILED` без единого касания рабочей БД!
- **Этап 1 (Топологический FK-DAG сортёр `fkDagTopology.ts`):** Строит граф всех таблиц из `pg_constraint (contype = 'f')`. Все циклические и самоссылающиеся FK (`patients.referred_by_patient_id`, `service_categories.parent_id`, `visits.follow_up_of_visit_id`, `vk_commission_protocols.addendum_of_protocol_id`) автоматически регистрируются в списке `DEFERRED_PASS2_COLUMNS`.
- **Этап 2 (Транзакция PG18, Pass 1 — Корни батчами `<= 250` строк):** Вставляет строки всех таблиц в топологическом порядке батчами `<= 250` строк (гарантированно `< 65 535` bind-параметров PG!), временно выставляя `NULL` в `DEFERRED_PASS2_COLUMNS` и сохраняя пары `(table, id, col, targetVal)` в компактный temp-файл. Оригинальные `password_hash` / `pin_hash` сохраняются 1-в-1!
- **Этап 3 (Pass 2 — Восстановление отложенных FK + `setval()` + `COMMIT`):** Пробегает отложенные ссылки, проставляет реальные UUID, синхронизирует `pg_sequences` через `setval(...)` и делает `COMMIT`. Никакого `SET session_replication_role = 'replica'` (который запрещён в облачном Managed PostgreSQL)!

### 3.3. Матрица Порогов `SEC-6 Anti-Exfiltration DLP Shield`
| Сигнал аномалии | Порог (скользящее окно 5 мин) | Исключения (0 ложных срабатываний!) | Реакция системы |
|---|---|---|---|
| Массовый обход карточек `GET /api/patients/:id` | `> 50` уникальных карточек за 5 мин | `role === 'owner'` при активном экспорте; загрузка дневного расписания (`GET /schedule`) НЕ считается! | `429 DLP_STEP_UP_REQUIRED` + запись в `security_dlp_events` + мгновенный алерт владельцу в Telegram / `IT-Admin` |
| Массовый поиск с лимитом `limit >= 200` подряд | `> 5` пачек за 5 мин | Мигратор / сид / отчёт бухгалтера по явному праву `reports.export` | Блокировка выдачи телефонов + требование 2FA-подтверждения владельца |
| Экспорт CSV/XLSX/PDF базы пациентов | Любой экспорт `> 100` строк | Только с правом `patients.export` | Автоматический невидимый `watermarkAudit` (`staffId + timestamp`) в файле + журнал выгрузки |

---

## ЧАСТЬ 4. ПОЛНАЯ ПРОТОКОЛЬНАЯ СПЕЦИФИКАЦИЯ ЖЕЛЕЗА И РЕГУЛЯТОРИКИ КЛИНИКИ 2026/2027 (`W18 / W24 / W34 / W37`)

### 4.1. Таблица Обязательных Тегов ФФД 1.2 (РФ — 176-ФЗ + Приказ ФНС № ЕД-7-20/1038@)
| Тег | Назначение в чеке стоматологии | Строгое правило DENTE (`kktTlvEncoder.cjs` + `hamiltonAllocator.ts`) |
|---|---|---|
| **`1105` / `1183`** | Сумма расчёта по чеку **Без НДС** | Все лицензированные медуслуги клиники (пп. 2 п. 2 ст. 149 НК РФ) |
| **`1199`** | Ставка НДС конкретной позиции | Сопутствующие товары (щётки/ирригаторы/косметика) на УСН >60 млн: **`5%`**, **`7%`**, расчётные **`5/105`**, **`7/107`** (или `10%`/`20%`) |
| **`1115` / `1119` / `1120`** | Общие суммы НДС чека / по ставке / значение | Рассчитываются строго в `BIGINT` через `hamiltonAllocator.ts`, `SUM(items) === payment.amountKop` до `0n` копеек! |
| **`1215`** | Сумма по чеку предоплатой (зачёт аванса) | Обязательно при закрытии ранее внесённого аванса, семейного депозита (`W36`) или перенесённого из старой МИС аванса (`W43`)! |
| **`10531` перед `701`** | Порядок передачи реквизитов ККТ | Строгая последовательность TLV-фреймов (иначе прошивки АТОЛ/Штрих-М отвергают пакет!) |
| **Смена ФН `24ч`** | Лимит открытой смены (ст. 4.3 54-ФЗ) | Считается строго по `UTC instant` (не локальной дате!): предупреждение в `23h 45m`, мягкий блок/авто-Z в `23h 55m`! |

### 4.2. Разделение Маркировки РФ (2026) и Нормализация USB-Сканера GS1 DataMatrix
- **Лекарства (Анестетики `Артикаин / Ультракаин / Убистезин / Мепивастезин`, антибиотики):** обязательный **МДЛП «Честный ЗНАК»** (ПП РФ № 1556) — штатное выбытие через **Регистратор выбытия по схеме `10531`**; ручной XML **схемы `531`** разрешён строго при поломке/ожидании РВ или освобождённом удалённом кабинете (с записью причины в аудит!).
- **Медизделия (Имплантаты Straumann/Osstem/Nobel/Dentium, костные графты, мембраны):** НЕ идут в МДЛП! Учитываются по **GS1 DataMatrix / UDI** (`(01) GTIN 14 цифр`, `(17) Expiry YYMMDD`, `(10) LOT`, `(21) Serial`) + авто-списание со склада + печать «Паспорта имплантата».
- **Хардкорная реальность клиник Windows — Русская раскладка USB-сканера:** USB-сканер штрихкодов работает как HID-клавиатура. Если у ассистента в Windows включена русская раскладка `RU`, сканер вместо латинских букв в `LOT/Serial` (например `LOT AB12X`) вбивает в инпут **`ФИ12Ч`**! Поэтому `packages/shared/src/inventory/gs1UdiParser.ts` обязан содержать детерминированную таблицу обратной транслитерации QWERTY (`ЙЦУКЕН → QWERTY` по физическому скан-коду символов: `Ф→A`, `И→B`, `С→C`, `В→D`, `У→E`, ..., `Ч→X`) и нормализовывать строку ДО разбора GS1 Application Identifiers!

### 4.3. Мосты к Рентген-Аппаратам и 3D-Сканерам (`electron/src/imaging/**`)
1. **`Vatech EzDent-i / Ez3D-i`:** Приём по `DICOM C-STORE` (C-SCU → локальный приёмник Electron `127.0.0.1` / LAN) + запуск из карты пациента по HL7/VDDS-мосту с передачей `PatientID`.
2. **`Planmeca Romexis` & `Dentsply Sirona Sidexis 4.3+`:** Поддержка нативного `STL/PLY/OBJ` экспорта/импорта + `DICOM` сопоставление.
3. **`Medit Link (App Box)` & `3Shape Dental System` (Watch Folder / Hot Folder):**
   - Фоновый наблюдатель `watchFolderScanner.cjs` отслеживает выбранную папку на диске/NAS.
   - **Защита от полузаписанного 300-МБ файла:** аппарат пишет КЛКТ/STL 3–15 секунд. Сканнер **никогда** не читает файл по первому событию `fs.watch` — он ждёт **стабильности `(fileSize, mtimeMs)` в 2 прохода с шагом `400ms`** + проверяет возможность эксклюзивного чтения (`fs.open`), после чего прогоняет `.stl`/`.ply` через `stlHeaderScrubber` (`152-ФЗ`!) перед отправкой в ЗТЛ и привязывает к активному пациенту!

### 4.4. Специфика СНГ (`KZ` + `UZ`)
- **Казахстан (`KZ`):** `WebKassa API v2` (протокол ОФД `2.0.3+`, КГД МФ РК), интеграция `Kaspi QR` (сверка платежей), 12-значный БИН/ИИН (двухпроходный модуль 11), Форма Р-1, ИС ЭСФ, скрытие российских разделов ЕГИСЗ/МДЛП/КНД 1151156 в **`0px`**!
- **Узбекистан (`UZ`):** обязательный **17-значный код ИКПУ (MXIK из `tasnif.soliq.uz`)** + код упаковки в `services.country_fiscal_codes.UZ` для онлайн-ККМ и ЭСФ (без валидного 17-значного ИКПУ у пациентов ломается 1% гос-кешбэк и клинике выписывается штраф!).

---

## ЧАСТЬ 5. АРХИТЕКТУРА DI-КОНТЕЙНЕРА, ЕДИНЫХ АДРЕСОВ И DEEP-LINK РОУТИНГА (`W68 + W69`)

> **Приказ Создателя (`16.12.2026`):** «Адреса — это должно быть там, где нужно, удобно, продумано в деталях ДО кода. DI-контейнеры, плохие роуты — всё вычистить; как одонтограмму выдрочили, так же выдрочить и связать всю программу целиком».

### 5.1. Диагноз текущей гнили DI, Роутов и Адресов (`[ФАЙЛ:СТРОКА]`)
1. **Сервер без явного DI-контейнера (`apps/api/src/serverModules/routeRegistrar.ts:151-401`):**
   - Более 115 функций `registerXRoutes(app)` вызываются плоским списком напрямую на `FastifyInstance`, а модули внутри тянут глобальные синглтоны, модульные `Map`/`Set`, скрытые ветки `process.env.NODE_ENV === "test"` (`test-env-sniff`), либо локально инстанцируют клиенты БД/ККТ/ИИ.
   - Без явного DI-контейнера невозможны предсказуемая подмена зависимостей в тестах (`allowSyntheticDemoIds`, `kktPrinter`, `clock`, `storage`, `aiGateway`, `dadataClient`), изоляция хуков модулей (`app.register(...)` vs корневой `app`) и единый жизненный цикл shutdown (`onClose`).
2. **Раздробленный Front-End Router и Потеря Контекста Адреса (`routeResolver.ts` vs `modalOrchestratorStore.ts`):**
   - `apps/web/src/router/routeResolver.ts:760-773` (`appViewToPrimaryView`) ошибочно сворачивает `"marketing" -> "analytics"`, `"scanner" -> "imaging"`, `"pricelist" -> "settings"` — из-за чего `#marketing` в адресной строке подсвечивает в сайдбаре «Аналитика».
   - `apps/web/src/router/routeResolver.ts:790-796` (`clearStudioFromBrowserUrl`) при закрытии оверлея **стирает все query-параметры** (`cleanUrl = ...#${nextView}`), сбрасывая открытых `patientId` и `subTab`!
   - `apps/web/src/store/modalOrchestratorStore.ts:216-273` держит второй дублирующий парсер `resolveModalSurfaceFromLocation()` поверх `resolveClinicRoute()`, с разнобоем параметров (`patientId` vs `patient_id` vs `id`) и алиасов хэшей.
   - Потребители до сих пор дёргают legacy `useAppLogicContext()` (~16 файлов в `08E §5.4`) и разрозненные `window.dispatchEvent` вместо типизированного навигатора.
3. **Разрозненные и зашитые физические/юридические адреса (`08E §5.3` + `OverviewNextAppointmentActions.tsx`):**
   - Клинические/юридические адреса разбросаны несогласованными строками (`address`, `legalAddress`, `clinicAddressRu`) с хардкодами в дефолтах/печати (`"ул. Долгоруковская, д. 21, стр. 1"`, `"Невский 140"`, `"ООО «ДЕНТЕ КЛИНИК»"`, `"г.Москва ул. Стоматологов, д.15"`), при этом в одних формах адрес пациента требуют там, где он мешает быстрой записи (`8e`), а в других (Договор А4, КНД 1151156, Заявление о возврате/ВКК, выписка 789н, Портал пациента «Маршрут» + `.ics`) — теряется или подменяется заглушкой.

### 5.2. Контракт Серверного DI-Контейнера (`apps/api/src/di/createApiContainer.ts`, `W68`)
- **Единый Composition Root:**
  ```ts
  export interface DenteApiContainer {
    readonly db: DenteDbClient;
    readonly clock: SystemClock;
    readonly logger: FastifyBaseLogger;
    readonly security: {
      readonly permissionMatrix: typeof PERMISSIONS;
      readonly verifyActiveStaffSession: VerifyStaffSessionFn;
      readonly allowSyntheticDemoIds: boolean; // строго из DI (false в prod!), 0 NODE_ENV-хаков
    };
    readonly infra: {
      readonly auditService: AuditService;
      readonly eventBus: DomainEventBus;       // WS + ККТ + уведомления строго onTenantTxCommit
      readonly storageDriver: MediaStorageDriver;
      readonly kktPrinter: KktTransportPort;
      readonly aiGateway: SealedAiGatewayPort;
      readonly dadataAddressClient: AddressSuggestPort;
      readonly outboxWorker: OutboxDispatcherPort;
    };
    dispose(): Promise<void>;
  }
  ```
- **Правила регистрации маршрутов (`routeRegistrar.ts`):**
  1. Каждый доменный модуль экспортирует чистую фабрику `create<Domain>Routes(container: DenteApiContainer)` (или регистрируется через `app.register((scoped) => registerX(scoped, container), { prefix })`).
  2. Никаких скрытых модульных синглтонов с состоянием: любой in-memory кэш (`BoundedTtlMap`) создаётся внутри `container` и гарантированно очищается в `container.dispose()` при `app.onClose`.
  3. **0-Orphan Route Parity (`05C`):** на 1 бизнес-операцию — 1 канонический путь (`/api/<domain>/...`), подключённый к OpenAPI SDK / `*Api.ts` и защищённый через 5 `routeFactories` (`READ ONLY` для GET, `defineTenantMutation` для записей, `defineStreamRoute` без удержанной PG TX во время стрима/LLM).

### 5.3. Единый Кодек Адресов & Типизированный Навигатор Фронтенда (`W69`)
1. **Единый SSOT Адресации Приложения (`apps/web/src/router/clinicNavigation.ts`):**
   - Удаляется дублирующий `resolveModalSurfaceFromLocation()` из `modalOrchestratorStore.ts` — оба опираются на **один двусторонний кодек** `parseClinicLocation(url) ⇄ serializeClinicLocation(state)`.
   - Структура адреса строго разделена на 3 ортогональных слоя:
     - **Основной экран (`view`):** чёткое 1:1 соответствие с сайдбаром (`schedule`, `patients`, `visit`, `treatment_plans`, `cashbox`, `documents`, `lab`, `warehouse`, `imaging`, `communications`, `analytics`, `marketing`, `settings`, `shift`) — `marketing` никогда не подменяется `analytics`!
     - **Рабочий контекст (`context`):** `branchId`, `patientId`, `visitId`, `toothNumber`, `invoiceId`, `subTab` — передаются детерминированно в query **и сохраняются** при открытии/закрытии любой студии (`clearStudioFromBrowserUrl({ preserveContext: true })`).
     - **Поверхностный оверлей (`studio`):** закрывается автоматически в `syncFromLocation()`, когда пользователь ушёл на другой базовый `view` или публичный портал (`ZG-NEON-01`).
   - **Typed Cross-Module Navigator (`useClinicNavigator()`):** все переходы между модулями (из расписания в зубную формулу зуба `36`, из одонтограммы в план/КТ/счёт, из графика аналитики `<65%` в свободные слоты кабинета, из карты пациента в ВKK/выписку/документы, из кассы в чек/возврат) идут через типизированный навигатор поверх Zustand, а не через ручную склейку строк `#...` или `window.dispatchEvent`.
2. **Продуманная Схема Физических/Юридических Адресов (`@dental/shared/src/addresses/addressContracts.ts`):**
   - **Где нужен адрес и как устроен (без бюрократии у кресла!):**
     | Сущность | Когда запрашивается | Структура SSOT (`AddressDto`) | Где используется в сквозной связке |
     |---|---|---|---|
     | **Клиника / Филиал** | 1 раз при настройке филиала (`Настройки → Клиника и филиалы`) | `legalAddress`, `actualAddress`, `postalCode`, `city`, `streetLine`, `entranceOrHowToFind` («Вход со двора, домофон 12»), `lat`/`lon`, `timezone` | Шапки Договоров/А4, ККТ/ОФД адрес расчётов, ФНС КНД `1151156`, Портал пациента («Маршрут» на Яндекс/2ГИС + `.ics` `LOCATION` + «Как нас найти») |
     | **Пациент** | **НЕ блокирует** быструю запись по телефону/имени (`8e`); запрашивается одной умной строкой **только** при оформлении Договора А4 / КНД / Возврата / Выписки 789н / Претензии | `fullAddress`, `postalCode`, `regionCode`, `city`, `street`, `house`, `flat`, `isSameAsRegistration`, `mailingAddress` | Подстановка в Договор А4, Заявление на возврат, ИДС/789н, Рецепт, Справку ФНС — 0 повторного ручного ввода! |
     | **Законный представитель / Плательщик** | Опциональный блок «Налогоплательщик — другое лицо» / ребёнок < 15 лет | `representativeAddress`, `relationshipType` | Справка ФНС КНД `1151156` (супруг/родитель), выписка ЭМК 789н (доверенность + адрес доставки/вручения) |
     | **Сетевой / Оборудование** | Только в `IT-Admin Console` и Мастере подключения | `lanOrigin` (`dente.local:4443`), `kktHostPort` (`COM4` / `192.168.x.x:9100`), `lastProbeStatus`, `lastProbeAt` | Печать чеков, Watch Folder КТ, статус локальной сети — `0px` в рабочем интерфейсе врача |
   - **Единый UX-компонент `<ClinicAddressField />`:** 1 строка свободного ввода с автоподсказкой (DaData / локальный КЛАДР при офлайне) + аккуратный бейдж-раскрытие индекса/квартиры по клику, копирование юридического/фактического адреса «как фактический» в 1 клик (программно, без текста «в 1 клик» в UI!), валидация и 0 хардкодных `"ул. Долгоруковская..."` или `"г.Москва ул. Стоматологов"` в проде.
