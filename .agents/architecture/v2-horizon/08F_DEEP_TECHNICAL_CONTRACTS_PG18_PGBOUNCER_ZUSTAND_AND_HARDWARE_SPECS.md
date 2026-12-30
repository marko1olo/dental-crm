# ⚙️ Том 08F — Глубокие Технические Контракты, Низкоуровневые Протоколы, Броня Масштабирования PG18/PgBouncer, Карта Распила Zustand v5 и Железо Клиники 2026/2027

> **Срез `2026-12-30` (`HEAD = 413804c5ab` — `B95/92/84/B81/B77/B93/B91` + `B69/65/63/55`):**
> - **✅ `413804c5ab` (`Batch95`, `81` ф., `9/9 mut`) + `17f0abef24` (`Batch92`, `141` ф., `9/9 mut`):** дедуп `quick-writeoff-package` SSOT (`check:route-callers PASS`), изоляция `orgId` и честный `0n` счёт; 7-локальный ключ и честный Day-1/offline статус кассы и телефонии.
> - **✅ `e8f1d555e4` (`Batch84`, `5` ф., `+1244/-267`, `9/9 mut`):** `-2X` + `COALESCE(invoice_id, document_id)` + `isNotSandboxPaymentSql` в `marketingCohortService` (1-pass SQL agg O(1) RAM), `dailyFactsWarehouseService` (фикс PG `42702` `k.resolved_clinic_id`), `fraudDetectionEngine`; `agentC1C4Routes.ts:118-123` осознанно оставлен `solo_doctor`-only.
> - **✅ `260ad594c4` (`Batch81`, `19` ф., `9/9 mut`):** `safeReadJsonRecord`/`toPlainRecordOrNull` SSOT в `apiResponseHandler`, `isEnabled`/`isActive` на VK connect и сброс stale `lastVerify*` в Vault.
> - **✅ `258f62e18a` (`Batch77`, `13` ф., `8/8 assert-killed`) + `e9c5e7ed5c` (`Batch93`, `14` ф., `10/10 mut`):** `ROLE_LABELS` из `ROLE_REGISTRY`, разделение `OWNER_ADMIN_ROLES` vs `CLINIC_ADMIN_ROLES`, `taskAssigneeRoleSchema`, fail-closed `normalizeStaffRole*` и `canViewManagementNotes` (без `admin→owner`).
> - **✅ `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`):** единый `isAbortError` в `@dental/shared/src/utils/abortError.ts` + дебренд `24` shared-модулей.
> - **✅ `c50dfc4691` (`Batch69`, `18` ф., `+614/-77`, `9/9 mut KILLED`):** zod-only SSOT **`packages/shared/src/security/roleRegistry.ts`** (`345L`, `16+2`, `admin.executivePnl=false`), дедуп `system_admin`/`marketer`, удалён `"superadmin"` из `DICOM_ADMIN_ROLES`, закрыты `3` fail-open нормализатора (`rbacMatrix.ts`, `shell/types.ts`, `sanitizers.ts`) и `cockpitService` fallback.
> - **✅ `0ae91d9a5e` (`Batch65`, `7/7 mut`):** **`9 → 0`** `dente_whatsapp_bot_configs` `.limit(1)` → SSOT `whatsappBotConfigSelector.ts` (`updated_at DESC NULLS LAST, id ASC`); DDL `UNIQUE (organization_id, provider)` ждёт `0365`.
> - **✅ `a7f7e7bedf` (`Batch63`, `7/7 mut KILLED`):** общие `BACKUP_*` константы, харденинг `/delta` & `/chunks` (`backupSnapshotRoutes.ts`), `check:route-callers EXIT 0` (`0` сирот, `226/226` дублей). *В работе `Batch78`: `hasMore` цикл, `twainWiaScannerBridge` очередь, `isAbortError` SSOT.*
> - **✅ `a0ed963427` (`Batch55`, `12/12 mut`, `RSS=367MB`, `SHARED_TSC_EXIT=0`):** 1:1 прод-порт `W0b-R4 R4_SYNTH`, снесены `compressMetalHuForOpg` и `24/255` air fog из CPU/shared.
> **Предыдущий срез (`2026-12-29 21:00Z`, `HEAD = 2d89e376a4`):**
> - **✅ `2d89e376a4` (`Batch32`, `19` ф., `118/118 ×2`, `10/10 mut`):** **`ROT-ELEC-IPC-SENDER` ✅ FIXED** — default-on `requireTrustedSender = true` (`ipcValidation.cjs:173`) на **87/88 `dente:*` + 5/5 `stt:*`** (только splash `dente:get-startup-progress` `ipcHandlers.cjs:474` = `false`), SSRF/creds гарды, `KNOWN_CT_VIEWER_CANDIDATES` + `lstatSync`. **Остаток (`6` хвостов → `08N`):** `list-vault-backups` (`:561`/`ipcSchemas:332`), `migration-probe-connection` (`:680`/`:383`), `launch-cli-bridge` (`:283`/`:156`), `warm-standby-sync-now/promote` (`:1002,1008`/`:585,594`), `triggerOffsiteBackupAndDeltaPush` (`autoBackupVaultRunner.cjs:640`), `stt/index.cjs:27-43`.
> - **✅ `bfe27a51ac` (`Batch29`, `8` ф., `5/5+6/6 ×2`, `8/8 mut`):** `CbctMprGridWorkspaceRenderer` `WeakMap` `volume3d` `key`, ortho `«—»`/`«Не измерено»` при `trgValues===null` (сохранён `0°`), `exactOptionalPropertyTypes` *(хвост `Batch38`: `AlignerCaseTracker`, `overjetMm`/`overbitePercent`, `несъёмн`)*.
> - **🔍 `Batch37` (`f57bc3ca`) техконтракты:** `users.role` / `user_invitations.role` (`apps/api/src/db/schema/auth.ts:160,323`) = свободный `text NOT NULL` (нет `pgEnum`/`CHECK`), `system_admin → null` (`normalizeStaffRoleStrict`) vs `"unknown"` (`normalizeStaffRoleToCanonical`) — детали в `DATABASE.md`; `apps/api/src/tests/totipotencyAndIdempotencyStress.test.ts:119` (`P2`) = синтетический локальный stub Fastify для `idempotencyPlugin` (`0` прод-ссылок); `#egisz-certificates` и Часть 20 (`systemPromptBuilder.ts`, `CopilotSettingsModelRouting.tsx`) **`[ПРОВЕРЕНО: ЧИСТО]`**; заведены `ROT-BUNDLES-DAY1-LAYER0`, `ROT-BRANDS-CLASS-B`, `ROT-ORPHAN-BOT-WIZARD` (`useBotOnboardingState.ts:64-104`, `/api/bots/configs` & `/api/telegram/bot/verify`), `ROT-API-OVERDRAFT-COPY` (`13` прод API ф. + `treatmentConsumablesService.test.ts:150`).
>
> **Предыдущий срез `2026-12-29 20:18Z` (`HEAD = c178900ea1` — `Batch20..28` + `R4` + `Batch31`):**
> - **✅ `c178900ea1` (`Batch28`, `7` ф., `9/9 mut`) + `d7ee8a825a` (`Batch20`, `9` ф., `9/9 mut`):** `DesktopResilienceSection ↔ updatesBridge ↔ before-quit` (`autoInstallOnAppQuit=false`, `Win32 1223`, `re-entrancy`), `getAllowedAppOrigins()` credentials filter + splash `denteDesktopNative` (хвост `getStartupProgress` типов); `TreatmentPlanStudioModal` `scrollIntoView`, `stripBundleTitlePrefix`, `WhatsappChannelPanel` `"Параметры каналов"`, полный `seriesInstanceUid` (хвосты: `10` `"Пакет: ..."` в `shared/clinical/bundles/`, `Estelite` в `endoClinicalIntegrationBridge.ts:264`, Day-1 цены `StudioClinicalBundlesTab.tsx:299,324`, `OmnichannelOperatorDeskView.tsx:232` без `key`).
> - **✅ `2ef7c116ca` (`Batch23`) + `47fc187ccb` (`Batch25`) + `c5c38617d8` (`R4 ACCEPT 9.7/10`):** RU fiscal errors (`v3F1F2FiscalAndFleetRoutes.ts`), org-safe `clinicId` writeoff (`useConsumablesBatchWriteoff.ts`), BOM `null-vs-zero` (`MaterialBomItemRow.tsx`/`MaterialBomServiceCard.tsx`); `computeAutoCameraWindowLevel` flat/NaN/overflow→`null`, SSOT `getCachedAdaptiveTissueLevels` (`5` копий `buildGaussianKernel1D`, `sigma=0→NaN` в `cbctHistogramLevels:286`/`cbctTmjCondyleMath:621`); **`Batch30`/`32` в очереди коммита L1 (без хешей)**.
> - **✅ `ff6e28ac00` (`Batch26`, `9` ф.):** `3` IPC-канала `update-prefs` с `requireTrustedSender: true` (`35/35 ×2`, `8/8 mut`); **`ROT-ELEC-IPC-SENDER` закрыт в `2d89e376a4` (`Batch32`, `6` хвостов см. выше и `08N`)**.
> - **✅ `249bfa4752` (`Batch21`, `9` ф., `4/4 ×2`, `8/8 mut`):** стабилизированы `useOfflineSyncLogic.ts`, `useVisitSpeechGateway.ts`, `useVisitSpeechTranscription.ts`, `useDicomPreviewLifecycle.ts`, `CbctMprGridWorkspaceRenderer.tsx` `compare` key.
> - **🔴 `ROT-SURG-DAY1-PRICES` (P0):** `surgeryHubApi.ts:487-506` + `apps/api/src/routes/surgery/index.ts:182-265` (пишут хардкод-цены в прод `patient_invoices`/`treatment_items`!); Layer-0 `packages/shared/src/types/surgeryModules/surgeryNormsCatalog*.ts`; `implantFixtureDrillCatalog.ts` (`_catalogCache` не разделён demo/prod); `radiologyPriceFallback.ts` (`?? 2000000`).
> - **🔴 `ROT-PRICELIST-SSOT-DRIFT`:** `33` API vs `31` Web (`28` общих `PRICE_DIFFS: []`, конфликт `A16.07.053` `baselinePricelistCatalogSuite.test.ts:39` vs `baseline804nStatutorySuite.test.ts:48-53`, дубли `A16.07.006.004` `orthoProstheticPresets.ts:106-141` `26k vs 4.5k` и `A16.07.051.001` `hygienePresets.ts:13-44` `6.5k vs 3.8k`); `pricelistSeedAndReprice.ts:27` (`30`) + `useSettingsPricesLogic.ts:421-442` / `catalogSyncHelper.ts:213-230` (`503` → `31` POST + `synced-${Math.random()}`) + `App.tsx:87` / `useDashboardLoaderLogic.ts:154-171` (`loadingShift`) — **`Batch30` в работе**.
> - **⚙️ Инфра:** `language_server.exe PID 28664` = `296% CPU / 243.89 MB/s Rd / 3.67 GB RAM` на `12` слотах; `npm test` в `apps/{api,web}/package.json` = `--test-concurrency=6`, `apps/api dev` = `tsx watch` → правило в `PROMT_DOLBEZHKI_COMPACT.txt` (прямой `tsx src/server.ts`, бан `npm test` у воркеров).
>
> **Предыдущий срез `2026-12-29 18:25Z` (`HEAD = b9701d7ffe`):**
> - **✅ `9682e8801c` (`Day-1 P0`):** единый SSOT `queryKey` `["clinic", orgId, "network", "branches"]` + `networkBranchesResponseSchema`, `/api/v1/speech/` в `OPTIONAL_SUBSYSTEM_API_PREFIXES`, `recordFailure` ДО ретраев (10 параллельных `503` = 10 запросов вместо 40), `NotificationBell` через `resolveClinicWsUrl`.
> - **🔴 P0 `DENTETB2` restore `42P10` (`f10d919e`):** `schemaBackupRegistry.ts:421-424,785-801` строит `ON CONFLICT ("id")` из Drizzle PK, но на `17` таблицах из `0176`/`0000` в живой PG18 нет PK (`10` непустых / `1 351` строка) + нет `UNIQUE` на `egisz_outbox(organization_id, dedupe_key)` (`outboxQueueProcessor.ts:173`). Черновик `scratch/proposed_restore_missing_pks.sql` готов, ждёт ОК владельца на `DDL 0365`; расширение `scripts/check-migration-drift.mjs` на `PK/UQ/FK` в работе `95f32f34`.
>
> **Предыдущий срез `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `79999bd408` + `9310636db2` + `5d29405c8f` + `4ee938317f` + `527ca08adc` + `ccb6a03272`):**
> - **✅ `79999bd408` (P0 152-ФЗ + DTO):** очистка IDB `clinical_cache` при staff logout (`chairsideSessionBarrier.ts`, `wave13 6/6`); добавлен **`ExecutiveTopDoctorItem.rebookingPercent`** (`executiveDoctorsQuery.ts:475,508`, `payrollTypesAndQueries.ts`); SSOT `doctorSpecialtyLabels.ts`; demo-gate `LOT-` в имплантах.
> - **✅ `5d29405c8f` + `9310636db2`:** **все 3 API тест-шарда `tsconfig.tests.{routes,domains,rest}.json` = `0 / 0 / 0`** (`routes 1→0`, `rest 32→0`).
> - **✅ `4ee938317f` + `527ca08adc`:** nullable `finance.fiscal.ofd_provider` (`defaultValue: null`, разворот `ZodNullable`), SSOT `orgScope`, единый ключ темы `dente_theme_mode`/`dente_theme` (переживает reload/logout).
> - **✅ `ccb6a03272` (`VitestBatch3` `07475336`):** `apps/web/src` `from "vitest"` **`54 → 39`** (`43` tok.), `apps/api/src` динамический `import("vitest")` **`2 → 0`** (`116/116 ×2 PASS`). **Открытые теххвосты:** `apps/api/src/env/requiredEnv.ts:188,194` (`env.VITEST` / `/vitest/`), фейковый `apps/web/src/types/vitest.d.ts`, `surgeryRoutes.test.ts:165-248` (`test-phantom-no-sut`), `patientOfflineStorage.test.ts:21,176,178,184-185` (`as any`), `stock_batches.expiration_date NOT NULL` (DDL-блокер), `moneyBigint.ts:143-173` (`unknown`).
>
> **Предыдущий срез `2026-12-29` (`HEAD = 16f39c65ab`, Batch 3: `c239ea05d6` + `28c3d946e3` + `f28dfcde6d` + `16f39c65ab`, `eb1764d859` ✅, `428329f18b` ✅, `d40cf95168` ✅, `3e661ce2b8` ✅, `b1327ea76c` ✅, `DDL 0364 APPLIED` `f61a05f008`, next free `0365`, `api tsc = 0 @ 4096 MB`, `tsconfig.tests` 3-шард: `416` старых ошибок типов, `check-backend-rot = 0 / 3965`, `dente:doctor: 9/0/0`):**
> - **✅ Закрыто в Batch 3 (`2026-12-29`):** **`c239ea05d6`** (`manifestSigner.ts` новые слоты `Wave2B`, убраны `x-organization-id` схемы в `lanMesh*`/`fiscal/receiptRoutes` + `xOrgHeaderSpoofGuard.test.ts`); **`28c3d946e3`** (санитизация XML-ошибок ЭДО/УПД `upd503Parser`/`edoUpdSaxParser`/`edoGatewayRoutes`, `settingsGuards` nil-UUID, **3-шард `apps/api/tsconfig.tests.{routes,domains,rest}.json` против OOM — выявлено `416` старых ошибок типов в тестах**); **`f28dfcde6d`** (`nginx.conf`/`Caddyfile` `/embed` iframe + COEP-free порталы, `/p/:slug/` резолвер, APK fail-close); **`16f39c65ab`** (`backupRetentionWorker.ts` пропуск стартового лога/таймера при `DENTE_BACKUP_MODE=off`; `backups/*.dentalbackup`: **`118 438` в сессии / `118 402` на диске / `7 012` брошенных орг.**).
> - **🔴 Новые открытые техконтракты (`2026-12-29`, проверено на диске):** `apps/api/src/services/edo/edoModules/diadocEdoAdapter.ts:199` и `sbisEdoAdapter.ts:206` (сырой `err.message` в `errorCode`), `apps/cloud-relay/src/routes/aiGateway.ts:437` (`allowedModels` снэпшот в конструкторе без hot-refresh), `apps/web/src/components/dicom/archiveUploader/dicomZipExtractor.ts:34` (`fflate.unzip` в RAM), `P0-1 createOfflineFallbackDashboard` (`idbClinicDashboard.ts:137`), `P0-2 503 storm` (`643` HTTP 4xx-5xx на `day1-zero-seed-r1`).
> - **✅ `KKT/1C 502/400 + BE DICOM + Backup Prune` (`eb1764d859`, `11` ф., `+436/-37`):** `cloudKktRoutes 502`, `enterpriseData1cRoutes 400` (+ `enterpriseData1cXmlParser.pure.ts`), BE DICOM (`firstFramePixelParser.ts` + `dicomTagCoreReader.ts` PS3.10 §7.1), пакетный `pruneOldBackups()` (`backupRetentionWorker.ts` + `tenantSnapshotSerializer.ts`) + `DENTE_BACKUP_MODE=off`; **`backups/` `117 506` ф. / `7 012` брошенных орг**; `tsconfig.tests.json` OOM (`1 069` API-тестов, `4085.2 MB`).
> - **✅ `Dual-Stream Log + 14 nil-UUID + 4 Stale API Tests` (`428329f18b`, `18` ф., `+199/-64`):** `silent-catch: 1 → 0` (`cbctDualStreamOrchestrator.ts:132`), `nil-UUID: 15 → 0` в `apps/api/src/tests/`, `4` красных теста → **`×2 PASS`**.
> - **✅ `Wave2B ModelManifestV2 + speechLive` (`d40cf95168`, `11` ф., `+542/-52`):** слоты `tts_cloud`/`stt_live_translate`/`thirdPartyStt`/`providerDefaults`, live `getActiveDefaultGeminiBidiModel()`, фикс `buildModelAvailabilitySummary`, **`109/109 ×2 PASS`, мут. `KILLED`**.
> - **✅ `Sanitize 500 Leaks (10 API Routes)` (`b1327ea76c`, `14` ф., `+442/-71`, `9/9` сьютов `×2 PASS`, мут. `KILLED`):** `publicApiErrorMessage(err, 500)` на `10` роутах + починка `3` старых тестов + `dentalLabRoutes.test.ts`.
> - **✅ `ApiDicom + 6 Web LUT + WebGL Pano Isotropy` (`3e661ce2b8`, `18` ф., `+1441/-67`, `3/3` мут. `KILLED`, `25/25 ×2` API/shared, `93/93 ×2` web):** SSOT `packages/shared/src/imaging/dicomSampleDecode.ts`.
> - **🔴 Открытые техконтрактные хвосты `2026-12-29`:** `apps/api/tsconfig.tests.json` OOM (`1 069` API-тестов, `4085.2 MB`); `dicomParser.ts:199-200,207` (`isLittleEndian=true` хардкод); `settingsGuards:143`, `upd503Parser:123`, `edoUpdSaxParser:183` (у `d48a7dd5`); `manifestSigner.ts` (ждёт новых слотов `Wave2B`); `x-organization-id` в схемах `lanMesh*`/`fiscal/receiptRoutes:62`; `nginx.conf:21,52,65,75,85` `COEP: require-corp` на `portal.*`; `Caddyfile`/`nginx` `DENY` на `<iframe>`. Активные слоты (`47c3a68d` `V11.2`, `d48a7dd5`, `fc9c4595`, `f4c4d118`, `d52d2d98`, `V11.2 VLM Blind`, `ClinicMaterialStack UiWiring`) — в работе!
> - **✅ `AuditNestedTx 28/28 + 3 PG18 Tests` (`7083cd8d06`, `6` ф., `3/3` мут. `KILLED`, `api tsc = 0`, `check-backend-rot = 0 / 3965`):** `warrantyPassportIssueHandler.ts` (`tx` внутрь `runIssueTx` + `publicApiErrorMessage` без `details: err.message` на `500`) и `prescriptionCreateHandler.ts` (явный `tx` — обязательно для raw-tx/non-ALS вызовов, где `withTenantWriteCtx` иначе берёт 2-й `pool.connect`!); `26/28` + `websocket.ts:815` `[ПРОВЕРЕНО: ЧИСТО]`. Сняты хвосты `61102cf80c` (`helium210BypassBatch3 6/6 ×2`, `revenueAutopilotAndCockpit6G:1002 7/7 ×2`, `endoRoutesInquisition 11/11 ×2 fixtureUuid`).
> - **✅ `Diary500Leak + PG SQL Sanitizer` (`61102cf80c`, `11` ф., `5/5` мут. `KILLED`, `api tsc = 0`, `check-backend-rot = 0 / 3965`):** `diaryLockHandler.ts` / `signingRoutes.ts` / `handleSigningError.ts` перенесены на `WeakMap` + `onHandlerError` (rollback TX до `DiarySigningError`, без `externalTx`/`25P02`, `PinRejected → 403`), SSOT `sendDiaryNotSavedReply(reply)` в `handleSigningError.ts` и `diaryUpsertHandler.ts`; `lifecycleHooks.ts` `publicApiErrorMessage()` fail-closed маскирует PG `SQLSTATE`/RU-ограничения/`Failed query:`/`idempotency_keys`/`sync_tombstones`/SQL на `>=500`. `24` файла `.delete(payments)` проверены на живой PG18: `0` падений FK на `payment_fiscal_line_allocations`.
> - **✅ `PostWrite404 + EndoNestedTx` (`ab010e4301`, `7` ф., `4/4 ×2 + 11/11 ×2 + 2/2 ×2`, `3/3` мут. `KILLED`):** перестроены `procedureRuleRoutes` / `revenueAutopilotRoutes` (38-ФЗ) / `leadCrudRoutes` на `throw → onHandlerError` + порядок «родитель до дочернего»; `endoRoutes.ts:385,406` передаёт `tx` в `auditMedicalAccessFromRequest` (`pool.connect === 1`). Правило `routeFactories`: внутри write-TX всегда передавать `tx` в `auditMedicalAccessFromRequest` и выбрасывать ошибки при post-write `404`.
> - **✅ `V31 Catch-3` (`ad7f34fe`, `4` ф., `3/3 ×2 PASS`, `3/3` мут. `KILLED`):** **`V31_FINAL_CATCH = 0`, `V31_FINAL_DIRECT = 329`**! Переведены на `onHandlerError` `endoRoutes.ts` (вкл. `PatientNotFound`), `photoRoutes.ts`, `yandexCalendar.ts` (`:608,651` помечены `// dente-allow-tx-reply`). Аудит `shouldEvictIdempotencyStatus` (`idempotencyStorageEngine.ts:41-50`): `0` тестов требуют кэш `400/404/422`, выселение не лечит partial-commit.
> - **✅ `Batch 4` (`6436dfbf`, `14` ф., `11/11 ×2` + `20/20 ×2 = 40/40`, `4/4` мут. `KILLED`):** `11` роут-файлов + `bundleQuarantineService.ts`/`bundleInteractiveService.ts` (`bookingHubRoutes.ts:272` `[ПРОВЕРЕНО: ЧИСТО]`). Закрыты `4` P0/P1 бага: `waitlist.ts` (сирота `patients`), `appointmentsMutationRoutes.ts` (rollback `reverseAbonementUsageOnVisitCancel` + `handleAppointmentMutationError` проброшен в `appointmentsStatusRoutes.ts`), `migrationBundleInteractiveRoutes.ts` (blanket `catch → 400` после `UPDATE migration_bundles`), `clinicalDiagnosisHandlers.ts` (`DELETE` без отката + `isValidUuid`). *Находки:* `scheduleRealtimeIntercomIntegration.test.ts:153`, `nextCastsBody.test.ts`, `wave8ApiRoutesDeepHardening.test.ts` `[D3]/[D4]`, `tsconfig.tests.json` OOM @ `4096 MB`.
> - **✅ `Batch 5` (`977f3272`, `12` ф., `+526/-344`, `7/7 ×2` + `11` сьютов `×2`, `3/3` мут. `KILLED`):** `11` файлов (`whitelabel`, `pediatricDiploma`, `marketingChannel`, `marketingPromo`, `agentProactiveAndNudge`, `agentSettingsAndMemory`, `curator`, `rebooking`, `chat`, `consents`, `reclamationRoutes:95,107,122,255,297`). Закрыты partial-commit в `chat.ts`, `pediatricDiplomaRoutes.ts`, `agentProactiveAndNudgeRoutes.ts`. *Находки:* `consents/index.ts:198` `POST /share-link` (`defineTenantQuery`), `curatorRoutes.ts:46` `fetchRoleMatrixOverrides` вне TX под `FORCE RLS`.
> - **✅ `2aad203c0d` (`4f92ad53`, `check-backend-rot = 0 / 3962 ф.`, `12` ф., `8×2` PG18, `4/4` мут. `KILLED`, `API tsc = 0`):** закрыты `duplicate_escape_like_pattern_clone: 1→0` (`bindingOrchestrator.ts:12,63` → SSOT `sqlLike.ts`), `eq_uuid_col_unvalidated_non_uuid: 3→0` (`crmUiNavigationTool.ts:279-299` + `escapeLikePattern`, `bundleEngine.ts:692-720,929-957`), `reclamationRoutes.ts:193` (`500 → 404 DoctorNotFound / PatientNotFound`, `idempotency_keys = 0`), мёртвый `UPDATE status='expired'` в `abonementPurchaseAndRedeemService.ts:183-191` (`updateCalls === 0` PG18 `tx Proxy`), **pre-write `400/404` poisoning** в `financialArmorRoutes.ts` (4 мут.), `fraudAuditRoutes.ts`, `planPriceFreezeRoutes.ts` (6 точек, 2 POST). *Blast-radius:* `1649` `return reply.code(400|404|422)` в `358` файлах `routes/` (требует AST-отбора только для `defineTenantMutation` + `idempotency !== 'none'`).
> - **✅ `Batch 3` `spec.onHandlerError` (`9d2160c606`, `15` ф., `-40L` прод, `10` доменных сьютов `×2` + `tenantMutationRollbackBatch3 6/6 ×2` + `concurrencyRaceCondition 4/4 ×2`, `2/2` мут. `KILLED`, `API tsc = 0`):** **`+12` файлов** (`labExchangeClinicRoutes.ts` 10 мут., `aestheticOrthoPerioRoutes.ts` 5 мут., `patients/{crud,ticket,reclamation}Routes.ts`, `periodontogram/{routesPatient,routesSnapshots}.ts`, `m7Routes.ts` 4 мут., `clinicalRoutes/{clinicalProtocolHandlers,clinicalTreatmentHandlers}.ts`, `documents/statutoryForms.ts` + `statutoryLegalFormsService.ts`, `imaging_planning.ts`; `routesLifecycle`, `routesMutationsSites`, `routesMutationsTeeth` = `[ПРОВЕРЕНО: ЧИСТО]`). **Закрыты реальные баги:** (1) `statutoryForms.ts` blanket `catch` маскировал PG `23503` под `422 FiscalCodeValidationError`; (2) `routesPatient.ts` silent `Number(... ?? 0)` на `psrCode` → `parseStrictPsrCode` (`0..4 | null`); (3) `crudRoutes.ts` `POST /api/patients` PG `23505` → `WeakMap` post-rollback `withTenantReadCtx` (`0` `25P02`); (4) **`concurrencyRaceCondition.test.ts:277`**. *В очереди `Batch 4`:* `6436dfbf` (`12` роут-файлов).
> - **✅ `Batch 2` `spec.onHandlerError` (`4f7f5393c0`, `12` ф., `+988/-362`, `218/218 PASS`, `5/5 ×2` PG18, `2/2` мут. `KILLED`):** **`+11` файлов** + `currencyRoutes.ts = [ПРОВЕРЕНО: ЧИСТО]`. **Закрыты 2 реальных partial-commit бага:** `POST /api/corporate-contracts` и `POST /api/loyalty/abonements/:id/redeem`, плюс утечка `err.message` на `500` в `familyWallet*`.
> - **✅ Контракт `spec.onHandlerError` против partial-commit в `defineTenantMutation` (`e094b77198`, `14` роутов в `7` файлах, `3/3` мут. `KILLED`):** **НЕ** добавлять слепой `if (reply.statusCode >= 400) throw` в `executeIdempotentMutationTx` — законное исключение **`yandexCalendar.ts:569-649`** сознательно пишет `syncStatus` до `401/501`! Канон — **`spec.onHandlerError(err, reply)`** (`routeFactories.ts:148,579`, строго после rollback TX + очистки буфера/кэша; внутри вызывать `await reply.code(...).send(...)` и возвращать `true`). `idempotencyStorageEngine.ts:44-53` не выселяет `400/404/422`, поэтому пойманный `400` кэшировался; `recordAuditWithMetaInTx` (`auditQuery.ts:183`) уже оборачивает вставки в `withSavepoint`. Бэклог ~50 оставшихся `catch`-роутов зафиксирован в `SYSTEMIC_ROT_RATCHET.md`.
> - **✅ `DDL 0364` (`f61a05f008`, `idx: 108`):** починен `dente_sync_record_change()` (`RETURNING seq_id`, safe `to_jsonb(OLD)->>'clinic_id'` для 15 таблиц, UTC `hlc_ts`, `COALESCE`) + двухфазный fallback `syncStreamTransport.ts:657-754` (`0.223 ms`, `54` hit, `0` seq scan по `"Prof"` `876k`) + **`12` горячих FK-индексов** (`user_onboarding_progress` **`30.1×`/`2.9×`**, `cash_box_shifts` **`2.9×`**, `periodontogram_snapshots` `3` FK, `agent_scheduled_tasks`, `clinic_settings_v2`, `mdlp_outbox`, `crm_lead_stage_history`). Глобально: `900` FK, `covered_full=535` / `covered_any=544`, `missing_any_nonempty=163`, `dup_groups=0`, `invalid=0`, `drift=0`, `smoke 5/5`, мутация `oldQueryCount=0`.
> - **✅ `DDL 0363` (`671d22e101`, `idx: 107`):** `13` горячих FK-индексов (`proactive_clinical_alerts` **`282×`/`62×`**, `cash_operations(reason_id)` **`17×`**, `payments(clinic_id)` **`14×`**, partial `sync_tombstones(clinic_id)` **`8 kB` vs `6.06 MB` = `757×` компактнее**, `patients(merged_into_patient_id)` пропущен — уже оптимальный partial), **`syncWatermarkMaintenanceService.ts` 180d watermark-safe TTL retention** (`LIMIT <= 1000`, `FOR UPDATE SKIP LOCKED`, `5/5 ×2`, `cloudMultiTenant 5/5`). **`public` FK:** `532 covered / 368 missing` (`371` non-partial). **В работе `DDL 0364`:** P0/P1 баг **`dente_sync_record_change` → `syncStreamTransport.ts:666,671`** (`891 684 / 891 684` `sync_tombstones` имеют `seq_id IS NULL`, теряются в `explicitSinceSeq` после 7-дневной чистки `sync_change_log`!) + кандидаты `agent_scheduled_tasks`, `clinic_settings_v2`, `user_onboarding_progress`, `cash_box_shifts`, `periodontogram_snapshots`, `mdlp_outbox`, `crm_lead_stage_history`. **`"Prof"` (`dce70000-1901-...`):** `0` ссылок в коде, `876k` tombstones (`98.2%`), `18.8k` append-only `audit_events`.
> - **✅ `DDL 0362` (`0362_drop_duplicate_fks_and_sync_autovacuum.sql`, `idx: 106`, `when: 1798931000000`) + Block A `REINDEX` + `VACUUM (ANALYZE)`:**
>   - Удалены **`2` побитово идентичных legacy-дубля FK** (fail-closed проверка валидированного канона Drizzle; `0` внешних `pg_depend`, `0` ссылок в коде/тестах): `patient_invoices_treatment_plan_id_fkey` → канон `_treatment_plans_id_fk`, `family_groups_organization_id_fk` → канон `_organizations_id_fk` (**дубли FK `2 → 0`**).
>   - Настроен per-table `autovacuum` на `public.sync_tombstones` (`autovacuum_vacuum_scale_factor = 0.02`, `autovacuum_analyze_scale_factor = 0.01`): нативный `autovacuum` сам сработал сразу после DDL (`autovacuum_count: 0 → 1`, `n_dead_tup: 105 627 → 0`); затем выполнен `VACUUM (ANALYZE)` вне TX (`371 ms`, `heap: 115 261 440 → 114 229 248 B`, `891 684` живых строк сохранено).
>   - **`REINDEX TABLE CONCURRENTLY` (вне TX, `0.21 s`, `−45.96 MiB`, `17/17` валидных, `0` потерь строк):** `migration_entity_links` (`28.92 → 0.08 MiB`, `925.50× → 2.50×`), `egisz_multiple_diagnoses` (`5.73 → 0.02 MiB`, `733.00× → 3.00×`), `periodontogram_sites` (`1.16 → 0.06 MiB`, `149.00× → 8.00×`), `visit_diaries` (`10.48 → 0.16 MiB`, `28.53× → 0.45×`). **`dente:doctor` = `9 passed, 0 warnings, 0 failures`!**
>   - **Исправленный FK-аудит (`int2vector` 0-based bug):** `(i.indkey::int2[])[1:N]` давал ложный сдвиг (`743` missing). Правильный срез `(string_to_array(i.indkey::text, ' ')::int2[])[1:N]` + `indnkeyatts >= N`: **`902` FK (`519` покрыты, `383` без ведущего B-tree, `189` на непустых таблицах)**. Пруфы `0362`: `db:migrate:check` + `db:migrate` ×2 (`0.09s`/`0.10s`), raw SQL replay (`3` выражения) PASS, `check:migration-drift` Exit 0 (`45` DDL/`313` табл./`4932` кол./`49` enum), `smoke-schema.ts` **5/5 PASS**, `api tsc` = **0**.
>   - **Находка по `sync_tombstones` retention:** `98.2%` (`876 000 / 891 684`) строк принадлежит бенчмарк-орг `dce70000-1901-40e3-8b57-dd296fa1b8f4` (`"Prof"`, `2026-12-03`); `syncWatermarkMaintenanceService.ts` чистит только `sync_change_log` и `sync_idempotency_records`, **TTL-очистки `sync_tombstones` нет**.
> - **✅ `DDL 0361` (`0361_public_duplicate_indexes_cleanup.sql`, `idx: 105`, `when: 1798930000000`) + `schemaTenantIntegrity.test.ts`:**
>   - По живой PG18 (`indrelid, indkey, indcollation, indclass, indoption, indisunique, indpred, indexprs, amname` + `indnkeyatts`/`indnullsnotdistinct`/`reloptions`, `strictMismatches = 0`) удалены **`130` лишних B-tree дублей** в **`78` таблицах (`125 → 0` групп дублей)**. `0` задетых `pg_constraint.conindid`/`pg_depend`, `0` `UNIQUE`/`PRIMARY`/партиций, сохранены `125/125` имён Drizzle (`0/130` жертв в Drizzle или рантайм-коде; `scripts/smoke-db-runtime-contract.mjs` читает только исторический `0034`). Дубль FK `patient_invoices_treatment_plan_id_fkey` не тронут.
>   - **Пруфы PG18:** `db:migrate` ×2 (`1.41s` / `0.09s`), повтор raw SQL (`208` выражений в `BEGIN ... ROLLBACK`) PASS, `idx_count`: **`1577 → 1447` (`−130`)**, `SUM(pg_relation_size)` индексов: **`1 423 089 664 → 1 412 055 040 B` (`−10.52 MiB`)**, `SUM(pg_indexes_size)`: **`1 428 914 176 → 1 417 486 336 B` (`−10.90 MiB`)**, `125/125` keepers `valid+ready`.
>   - **`schemaTenantIntegrity.test.ts`:** вместо сломанного поиска архивного `0208` в top-level `drizzle/` проверяет `0000_canonical_baseline.sql`, архивный `_archive/0208_hardened_indexes_and_fk_cascades.sql`, а также на **живой PG18** `14` актуальных индексов (`0` из `2` снятых `0302`/`0314` узких) и `confdeltype` всех `8` FK из `0208` (`7` `SET NULL`, `1` `RESTRICT`).
> - **✅ `DDL 0360` (`0360_fk_indexes_appointments_visits_and_dedup.sql`, `idx: 104`, `when: 1798929000000`) + `timelineDbWriter.ts:369` (`TS2339 → 0`):**
>   - Созданы все **`28`** недостающих ведущих не-частичных B-tree индексов на FK к `appointments.id` (`10`) и `visits.id` (`18`): покрытие **`51 / 51` (`28 → 0` missing)**, включая составной `generated_documents_visit_patient_org_idx (visit_id, patient_id, organization_id)`. Обычный `CREATE INDEX IF NOT EXISTS` (без `CONCURRENTLY`, т.к. `apps/api/src/db/migrate.ts` оборачивает файлы без `-- no-transaction` в `BEGIN ... COMMIT`).
>   - Удалены **`11` побитово идентичных** не-констрейнт дублей (`pg_index`-сверка `indkey`/`indcollation`/`indclass`/`indoption`/`indisunique=false`/`indpred IS NULL`/`indexprs IS NULL`/`amname='btree'`/`used_by_con=false`, сохранены имена Drizzle): `visits` (`4`, `indexes_bytes`: `42 729 472 → 34 668 544 B`, `−7.69 MiB`), `generated_documents` (`5`), `patient_invoices` (`2`). Дубль FK `patient_invoices_treatment_plan_id_fkey` рядом с `patient_invoices_treatment_plan_id_treatment_plans_id_fk` **оставлен** до отдельной сверки Drizzle.
>   - В Drizzle синхронизированы `appointments_rebooking_source_visit_id_idx` (`appointmentsTable.ts`) и `generated_documents_visit_patient_org_idx` (`generatedDocumentsTable.ts`).
>   - **Пруфы PG18:** `db:migrate` ×2 (`0.27s` / `0.07s`), повторный прогон сырого SQL (`67` выражений) PASS, `EXPLAIN ANALYZE DELETE FROM visits` (`ROLLBACK`, default planner): **`61.788 ms → 24.488 ms` (`−60.4%`, `2.52×`)**; `appointments(rebooking_source_visit_id)`: **`Seq Scan 3 778 rows / 159 hits / 0.581 ms → Index Only Scan / 2 hits / 0.033 ms` (`17.6×`)**; `smoke-schema.ts` **5/5 PASS** (`313` табл., `49` enum, `299/299` FORCE RLS); `check:migration-drift` **Exit 0** (`105` ф., `313` табл., `4932` кол., `49` enum, `44` top-level SQL).
>   - **Фикс `timelineDbWriter.ts:369` (`TS2339`):** в `clinicalHistoryGenerator.ts` добавлен явный `treatmentPlanId: null` для позиций пациентов 2 и 4 (0 кастов); `npx tsc -p apps/api/tsconfig.json --noEmit` = **Exit 0**; `demoTreatmentPlanItemsSeeder.test.ts` ×2 PASS, `rot015ReadersKopecksMigration.test.ts` 5/5 PASS.
>   - **Read-only проверка `org 4a625530-d5c9-486b-b520-60aa329abd64`:** брошенный тестовый мусор `sanpin-1792742835576@dente.local` (`2026-10-23`, `0` ссылок в коде; `4` `inventory_items` включая дубль-пару `"Пакеты комбинированные термосвариваемые (стерилизация)"` с одинаковым `created_at`, `18` `inventory_transactions`, `16` `bi_analytics_snapshots`, `9` `sterilization_logs`, `3` `public_route_index`, `2` `chairs`, `2` `proactive_clinical_alerts`, `1` `clinics`/`users`/`sterilizer_equipments`/`audit_events`). В канонической демо-орг `01a00000-...` дублей **`0`**. Данные не трогались.
>   - **✅ `REINDEX TABLE CONCURRENTLY` (вне TX, `2026-12-28`, `−282.99 MiB` за `2.8 s`, `34/34` валидны, `0` потерь строк):** `migration_staging_records` **`187.91 → 0.25 MiB` (`859.00× → 1.14×`)**, `visits` **`33.06 → 0.58 MiB` (`62.24× → 1.09×`)**, `patients` **`65.91 → 3.06 MiB` (`7.61× → 0.35×`)**; **запрещено** класть `REINDEX TABLE CONCURRENTLY` внутрь транзакционного `db:migrate`! В `npm run dente:doctor` встроен `checkIndexBloat()`.
>   - **Остаточный долг `public` (после `DDL 0362`, `2026-12-28`):** **`383 / 902` FK** (`189` непустых; исправлено с ошибочных `743` из-за 0-based `int2vector`!) без ведущего B-tree — топ-20 для `DDL 0363` в `.agents/DATABASE.md`; **`0` дублей FK** (закрыто в `DDL 0362`); **`0` bloat-таблиц** (`dente:doctor: 9/0/0`); ретеншен `sync_tombstones` (`891 684` live / `0` dead / `autovac=1` / `98.2%` = бенчмарк `"Prof"`, нет TTL-очистки в `syncWatermarkMaintenanceService.ts`), `sync_change_log` (`190 143` / `127.48 MiB` idx), `audit_events_y2026q3/q4` (`469 330`/`549 787`), `clinical_audit_logs_y2026q3/q4` (`468 429`/`421 518`). Роль `.env` `dental` локально имеет `rolsuper=true, rolbypassrls=true` (в прод-префлайте обязателен `NOSUPERUSER NOBYPASSRLS`).
> - **✅ `e1f01f034c` + `Fixer-ApiBrands-DemoDoctors-Pg18FkAudit-Docs` (demo/seeders & PG18 FK audit):**
>   - `demoStaffAndChairsSeeder.ts:124-125`: дочерняя `treatment_items` удаляется строго ДО родительской `treatment_plan_items_new` (FK-safe `cleanDemoShowcaseTables`, покрыто `demoStaffAndChairsSeeder.test.ts`).
>   - `demoAnalyticsHistorySeeder.ts`: сплит-оплаты переведены на `percentageOfKopecksBigInt` (`cash + card === amountKopecks`, `0` float `* 0.4`), `doctorName` в `doctor_shift_rosters`/`lab_orders` читается из реального `users.fullName` через `inArray`, комментарий расхода `:1005` обезличен (`"Оплата наряда ЗТЛ"`).
>   - `crmWarehouseLabSeederModule.ts` + `clinicalScheduleSeeder.ts`: `doctorName` подтягивается из `users.fullName` (при отсутствии — `null`/`""`), обезличены `actorName`/`notes` и 5 демо-товаров (`OptiBond`/`Ceram.x`/`INPUL`/`Vicryl`/`Straumann`/`Roxolid`/`Винар`/`МедИС`/`ИнТест`), устранена неидемпотентность повторного запуска `seedWarehouseAndInventory` (advisory lock + поиск склада `MAIN` + миграция старых брендов с FK-reparent и дедупликацией).
>   - **Закрыто в `DDL 0360`:** исходные **`28/51`** FK без индекса (`10` на `appointments.id`, `18` на `visits.id`, `seq_scan` до `129.7k` на `waitlist_slot_offers`, `124.3k` `warranty_claims`, `123.7k` `patient_abonement_usages`, `121.7k` `nps_feedback_responses`, `113.4k` `payment_execution_sagas`, `113.2k` `revenue_attribution_events`, `100.0k` `call_ai_analyses`, `98.9k` `signing_packets`, `88.4k` `ai_action_undo_ledger`, `88.1k` `warranty_checkup_cycles`, `87.9k` `warranty_certificates`, `85.3k` `ai_usage_ledger`) — полностью закрыты.
> - **✅ `d1c6b1744b` (`11` ф.):** `apps/api/src/ai/session/copilotSessionTypes.ts:101-103` — `UUID_REGEX` теперь принимает канонический PG-формат, включая seeded UUID `01a00000-0000-0000-...` с нулевыми version/variant nibbles; `apps/api/src/ai/session/copilotSessionDb.ts:493-508` — **fail-closed** проверка `userId`/`patientId` (`!UUID_REGEX.test(...) → return []`, предотвращает тихую утечку чужих сессий!).
> - **✅ `GET /api/settings/clinic/fiscal` RBAC-контракт (`clinicProfileRoutes.ts:89-90`):** сервер требует `"settings.read"`; клиент в `useCashRegisterStudioState.ts:30,54,70` проверяет роль через `extractStaffTokenClaims(readDenteStaffToken()).role` перед запросом (0 ложных `403` в консоли кассира/врача).
> - **✅ `306a92a9b3` (`16` ф.):** `11 ssrfSafe*Fetch → 1 SSOT (-540L)` поверх `ssrfGuard.ts`, `sberbankEcomAdapter` strict `Amount`. **✅ `34cd795c56`:** `memberRoutes.ts` 17-польный `offboardingSummary` + `StaffOffboardingSummaryBanner` (`ACCEPT 9.6/10`, `0` orphan routes). **✅ `b564b30d9d` + `0bd2ca989b`:** strict `Amount` fail-closed (`?? 0n` выжжен), `apiResponseHandler.ts` `LEGACY_ERROR_CODE_RE`, `check:test-safety V9 = 0/2, 0/3`.
> - **🔴 Открытый радиологический техдолг (`crossSection/rasterFallback.ts`, `45L` + `cbctPanoramicCpuEngine.ts:221,553-555,571,752-771`):** пробросить `slabThicknessMm` и `useFilmShoulder` в CPU-рендер и убрать жёсткий `airCutoffHU: -500`, чтобы не проваливать пазухи в `#000` при широком `WW`.
> *Ранее `19:40` (`HEAD = 6e61d6b042`):* **`6e61d6b042`** добавил в Zero-PHI `dente_control_plane` инкрементальный ledger `_cp_migrations(filename, sha256, applied_at)` (`pg_advisory_lock`, 1 TX/файл, fail-closed `ControlPlaneMigrationChecksumError`, `controlPlaneMigrations.test.ts 5/5`) и `ETag`/`Cache-Control: private, max-age=60, must-revalidate`/`If-None-Match → 304` на `GET /api/ai/model-manifest` (`aiModelsSyncRoutes.ts` + `modelManifestClient.ts` с `unwrapApiEnvelope` и forward-compatible Zod). *Ранее (`18:27`, `3540bff43b`):* `rebookingRoutes.ts` границы 12м/3г + `LIMIT` (`5000`/`100_000`) + `O(V+A)` `matchRebookingCandidates`; `priceFreezeTokensQuery.ts` `isValidUuid` против PG `22P02` + `BIGINT` приоритет; `planApprovedInvoiceService.ts` fallback для legacy `priceKopecks = 0n` (`.notNull().default(0n)` в `treatmentPlanItemsTable.ts:213-214`). *Ранее (`9bb6dc645a`):* добавлены `payrollDatasetAssembly.ts` + `payrollDatasetBatchQuery.ts` (пакетный `fetchDoctorPayrollDatasetBatch` вместо N+1 в `closeSettlementHandler`, fail-closed **`PAYROLL_BATCH_HARD_CAP = 50_000`** → HTTP `422 PayrollDatasetTooLarge` без тихого усечения ЗП, `uniqueDoctorIds` против `22P02`, empty-list `0 SQL`), транзакционный `pg_advisory_xact_lock('lead_dedup')` (`409 LeadDuplicateError`) и fail-closed wipe IDB PHI при `prevOrgId === null && nextOrgId !== null` (`branchSwitchBarrier.ts` + `useClinicBootstrapQuery.ts`).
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
