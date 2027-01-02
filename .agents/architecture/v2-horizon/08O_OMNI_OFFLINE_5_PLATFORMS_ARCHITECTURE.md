# `08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md` — Архитектура Omni-Offline: 5 платформ × 4 сетевых режима и Дельта-движок DENTE CRM

> **Срез синхронизации `2027-01-02` (`HEAD = 3d9be9f536`, `DocsSync-Wave60` — `B619` `3d9be9f536` ✅, `B611` `76d6691bd7` ✅, `B612` `b561fa5292` ✅ + `Audit59-RO A59-06..09,23,24,25,31,32` + `Audit60-RO F-11`):**
> - **✅ В `HEAD = 3d9be9f536` (`Wave60`):** **`B619` (`3d9be9f536`, `14` ф.)** — закрыты **`A59-01..05`** (атомарный откат `workstation.json`+`runtime.json`, `0` `.passthrough()`, vault-backup, hw-agent); **`B611` (`76d6691bd7`)** — закрыт `F-11` (`warmLanStandbyRoutes`); **`B612` (`b561fa5292`)** — `idbClinicDashboard.ts` `one_chair` и web `pending_retry`.
> - **🔴 Открыто:** **`A59-23` [Major, `Hard Lock`]** split-brain `electron/updater/*`, **`A59-24` [Major]** `28/34` мёртвых методов `preload.cjs`, **`F-11` [Major]** `electron/src` → `0` вызовов `control-plane` (`updates/check`, `fleet/heartbeat`), **`desktopControlR4aRedTeam.test.mjs:96`** (`Batch626`), Android **`A59-06..09,25,31,32`** (`MainActivity.java` TLS pinning `BLOCKED SDK`, `64 MiB` OOM `SecureStoragePlugin`, missing plugins, `Keyboard.resize: "body"`), сверка `"syncing"` в `idbMutationRecovery.ts`.
>
> *Предыдущий срез `2027-01-02` (`HEAD = 1d7b753c91`, `DocsSync-Wave59` — `B595/B597/B603` ✅):* боевой эмитент **`POST /api/sync/replication-token/issue`** (`B595` `8cccc21763`) + 7 явных sync-проекций в `syncStreamTransport.ts` + Electron secret wiring; **`DENTE_LOW_SPEC`** синхронизирован в `service-bootstrap-core.mjs` и `windowLifecycleAndUpdater.cjs` (`B597` `1c35741d99`); Ed25519 offsite signing (`B603`).
>
> **Срез синхронизации `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B576` `a7a6a42a73` ✅, `B583` `a075257be3` ✅ + `Audit51/53-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B576`** — cursor outbox (`idbDatabase.ts`, `idbMutationCrud.ts`, `idbQueueDedup.ts`, `syncBatchProcessor.ts`); **`B583`** — `lanMeshSyncRoutes.ts` (`verifyClinicBridgeAccess`).
> - **🔴 Открыто (`Audit51/53-RO`):** **[Blocker]** `GET /api/sync/pull` (`routes/sync/index.ts:79-81,187-212`) отдаёт ПДн/ЭМК/финансы по pre-PIN `clinic_token`; **[Critical P1]** `DENTE_LOW_SPEC_MODE` vs `DENTE_LOW_SPEC` (Electron↔API на 4 ГБ ОЗУ); **[Major P1]** `backupRoutes`/`backupSnapshotRoutes`/`pruneOldBackups`/`DENTETB1` 256 MiB RAM, `rf-prod` `DENTE_BACKUP_MODE=off`, `lanMeshOrchestrator.ts:189-203` overlap.
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — `B550` `da60af9aff` ✅, `B551` `b658e85987` ✅):**
> **Срез синхронизации `2027-01-02` (`HEAD = 01cd9c9e81`, `DocsSync-Wave58` — `B581/B587/B590/B592` ✅ + `SHARED_BUILD_EXIT=0` + `Audit55-RO`):**
> - **✅ В `HEAD = 01cd9c9e81` (`Wave58`):** `B587` (`4b33af7955`) — `GET /api/sync/pull` закрыт от pre-PIN `clinic_token`; `B581` (`a1e5d14602`) — строгие outbox-даты; `B590` (`dadd75de89`) — `lanMesh` flush lock; `B592` (`d3bd1bbd56`) — `DENTE_LOW_SPEC` в `resourceLeaseArbitrator.cjs`; **`packages/shared/dist` пересобран (`SHARED_BUILD_EXIT=0`).**
> - **🔴 Открыто (`Audit55-RO`):** `0` прод-эмитентов `sync_replicate` в Electron/API; `service-bootstrap-core.mjs:374` без `DENTE_LOW_SPEC`; сверить восстановление `"syncing"` в `idbMutationRecovery.ts` (`PENDING_STATUSES = ["pending", "failed"]`).
>
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B550` (`da60af9aff`, `11/11 mut`)** — закрыт **`A40-23`**: смонтирован защищённый **`dente://` `appUrlOpen`** listener (`apps/web/src/native/mobile/deepLinkListener.ts`, `AppShell.tsx`, `shareAndDeepLinkBridge.ts`, `deepLinkListener.test.ts`); **`B551` (`b658e85987`)** — `helium182ResilienceAndAuth.test.mjs` (`lastSeqId`/`mediaDeltaDegraded`) и очистка Win32 sidecar pipes.
> - **🔒 `BLOCKED` / Открыто:** `A40-01`/`A40-19` (Ed25519 split-brain), `A40-10`/`A40-11`/`A40-27` (Android `BLOCKED SDK`), `DDL 0365+`.
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B544` `23424b2e89` ✅, `B546` `448d06edde` ✅, `B537` `1f34e9ba31` ✅ + `Audit41-RO`):**
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B544` (`23424b2e89`)** — `CLOUD_RELAY_OFFSITE_VAULT_TOKEN` + `wx`, блок shared-bearer WS takeover и `4MiB maxPayload`, убран `/api/offsite-vault` (`A40-22`), HTTPS `updates.dentecrm.ru` + `wss` CSP; **`B546` (`448d06edde`)** — `.dentalbackup` (`A40-31`) и Electron-харденинг (`A40-03..08`); **`B537` (`1f34e9ba31`)** — `chairId`/`assistantUserId` в `aiUndoLedger`.
> - **🟡 В WT (`B547`/`B548`/`B549`) & 🔒 `BLOCKED`:** `ROT-AUDIT41-12` (mid-turn `tainted_labels` `Batch547`), `ROT-AUDIT41-07` (`fiscalQueueWorker` `Batch548`); **`A40-01`/`A40-19`** (Ed25519 split-brain), **`A40-10`/`A40-11`** (**Android `BLOCKED SDK`**), **`A40-23`** (мёртвый deep-link `dente://`), **`DDL 0365+`** (`auth_recovery_tokens` partial `UNIQUE`, `schedule_time_reservations.chair_id`, `stock_batches.expiration_date NULLABLE`, `doctor_shift_rosters.doctor_id text->uuid`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52` — `B532` ✅ + `Audit38/39/40-RO`):*
> - **✅ Закрыто в `Wave52` (`B532` `e946c20853`, `9/9 mut`):** **`branchCacheNodeDaemon`** (`32 MiB` + debounce) и watchdog активных фискальных/KKT/lease-блокеров.
> - **🔴 Открыто (`Audit38/39/40-RO` + `DDL 0365+`):** **`Audit40-RO`**: `A40-01`/`A40-19` (Ed25519 split-brain + мёртвый откат `NO_SLOT_STATE`), `A40-10`/`A40-11` (**Android 256MB OOM + release LAN TLS `:4443` `BLOCKED SDK`**), `A40-12`/`A40-13` (cloud-relay offsite-vault/WS takeover/`maxPayload` — **`Batch544`**), `A40-21`/`A40-22` (стык `booking-server ↔ cloud-relay ↔ apps/api` JWT/env, `/api/offsite-vault` — **`Batch544`**), `A40-23` (мёртвый `dente://`). RAM **`sessionTaintMap`** и **`aiUndoLedger`** (`chairId`, `Audit38-RO`); `auth_recovery_tokens` partial `UNIQUE` и `schedule_time_reservations.chair_id` (**`DDL 0365+`**, `Audit39-RO`, **`Batch543`/`Batch545`**).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B518`, `B524`, `B526`, `B527` ✅):*
> - **✅ `B524`/`B526`/`B527`:** закрыты `ROT-SYNC-RECONCILE-CASHBOX-BYPASS`, `ROT-SYNC-INVOICE-PAID-STATUS-INJECTION`, `ROT-SYNC-HLC-FUTURE-60S-POISON`, `ROT-RECONCILE-TOMBSTONE-GAP`, `ROT-IDB-CROSS-ORG-CLEAR-AND-SYNC-GAPS`, `stress27StorageEstimate.test.ts` и `clinicalStorage.test.ts`.
> - **✅ Закрыто в `Wave51` (`B518` `1200f21131`, `8/8 mut`, APK `BLOCKED SDK`):** видимая вкладка **«Карантин»** (`quarantined_ui_refs = 3/4`, `0px` когда пусто) + `clinicTimezone` в `OfflineSyncGuardModal`/`Viewer`, разделение `409` vs idempotent replay + `Idempotency-Key` последним + check abort, снос фейк-«50 ГБ», `ConflictResolutionSheet` TZ/`accept_server`/`merge_both`, честные push/camera/unmigrated, хэш PIN, зашифрованные файлы черновиков Android без wipe XML. *(Хвост: `stress27` [`offlineSyncStress.test.ts`], `clinicalStorage`.)*
> - **🔴 Открыто (`Audit36-RO + Addendum`):** **`ROT-SYNC-RECONCILE-CASHBOX-BYPASS` [Critical]**, **`ROT-SYNC-INVOICE-PAID-STATUS-INJECTION` [Critical]**, **`ROT-IDB-CROSS-ORG-CLEAR-AND-SYNC-GAPS`** (`idbClinicalCache.ts:530` `store.clear()` всех org + `:200-243`, `lanMeshSyncRoutes.ts:358-399`, `syncStreamTransport.ts:747-845`, `loadTreatmentPlan` unbounded `syncTombstones`), **`ROT-SYNC-HLC-FUTURE-60S-POISON`** (`tooth_states.updated_at +60s`), **`ROT-RECONCILE-TOMBSTONE-GAP`** (`offlineMergeReconcilerService.ts:392-430`), `MainActivity.java:1-13` (`BLOCKED SDK`). *Примечание `8zp`:* JSON-синк outbox шлёт до `16 MB` (`batchSize=25`), `4MB` чанки — в `chunkedUploadRoutes.ts`.
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 0d63a15986`, `DocsSync-Wave47` — `B450` `9018aa0b5f` ✅, `B463` `80fe67cbd5` ✅, `B462` `61ccccfdbc` ✅ + `Audit27/28/29-RO`):**
> - **✅ Закрыто в `Wave47`:** **`B450` (`9018aa0b5f`)** — DLQ `"quarantined"`, `requiresFullSnapshot` + `1000`-page pull, `extracted→implant` & clamped HLC resolver; **`B463` (`80fe67cbd5`)** — org-scoped LRU + `completedFullSnapshot` в `branchCacheNodeDaemon`, Android manifest, `RECORD_DIARY_DRAFT`; **`B462` (`61ccccfdbc`)** — `192`/`512` PWA-иконки и манифесты.
> - **🔴 Открыто (`Audit27/28/29-RO`):** **`EmergencyRestoreWizard.tsx:58-72,94`** (пустой `"{}"` при выборе локального снимка Vault, рассинхрон `.dente` vs `.dentalbackup`); **`MainActivity.java:1-13` release TLS pinning (`BLOCKED (SDK)`)** + отсутствуют нативные плагины `PushNotifications`/`Badge`/`BluetoothLe`/`BiometricPlugin.java`; `localStorage` без `orgId` (`hardwarePresets.ts:410`, `useInventoryLogic.ts:32`, `doctorWorkbenchApi.ts:68`, `portalApi.ts:49`, `useMigrationHistoryState.ts:45`); **`DIARY_043_DRAFT`** ещё пишется в `24+` ф. (перевести писателей на `RECORD_DIARY_DRAFT`, оставить читателей).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B437` `60bf0c3d8e` ✅ code, `B438` `26302e1b09` ✅, `B436` `7459eb43dd` ✅ + `Audit13`/`18`/`19`/`21`/`22`/`23`):**
> - **✅ Закрыто в `Wave44`:** `B437` (`60bf0c3d8e`, `12/12 mut` — code/commit ✅, ждёт `4-State PNG` для `8` UI-ф.: `syncStreamTransport`, `syncClinicalHandlers`/`syncAdministrativeHandlers`); `B438` (`26302e1b09`: инверсия v1 `isRefund → "refunded"`, персист `"quarantined"` в `syncIdempotencyRecords`, замки дневника и `5` `PROTECTED_INVOICE_STATUSES`, `TENANT_ENTITY_ID_COLLISION`, `STANDBY_STATE_CORRUPTED`); `B436` (`VoiceOfflineQueue` `wavBlob`/`pcmChunks` + fail-closed `orgId`).
> - **🔴 Открыто (`Audit13`/`18`/`19`/`21`/`22`/`23` + `B438`):** `DOCUMENT_DRAFT → "visit"` потеря офлайн-очереди (`Audit22`); `patient/sw.js:24-35` кэширует PHI `/api/portal/data` без logout wipe (`Audit21`); `syncAdminRouteHandlers.ts:112` (пропускает `"quarantined"`) + `syncStreamTransport.ts` (`requiresFullSnapshot: true` после `0n`); `baseSnapshot` обходит замки + `HLC +2h` skew + `TempId` collision (`Audit18`); `voiceOfflineQueueCore`/`offlineDictationSpool` (`targetOrgId===null`, `0` `.processQueue()`, `0` `shredAll()`, `Audit19`); **`MainActivity.java:1-13` без TLS-пиннинга vs `H-61 DONE`** (`Audit23 F-05`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B423` `e0849a7426` ✅, `B425` `6d5187e039` ✅, `B433` `7d9972d529` ✅ + `Audit09-Full-RO` `93.1 KB`):**
> - **✅ Закрыто в `Wave43`:** `B423` (`DenteSecureStorage` multi-org wipe в `offlineStorageBridge.ts`); `B425` (Ed25519 в `branchCacheLeaseDaemon.cjs` + `DENTE_LEASE_SIGNING_PUBLIC_KEY_PEM`, AES-256-GCM `DENTECV1` кэш в `branchCacheNodeDaemon.cjs`); **`B433` (`7d9972d529`, `13/13 mut`: org scope в тесте `SyncNetworkWatcher`)**.
> - **🔴 Открыто из `Audit09-Full-RO` (`B435–B437` в работе, `НЕ DONE`):** `syncStreamTransport.ts:649-656,690-750` (нет верхней границы `pageMaxSeq`); `syncClinicalHandlers.ts:420-430,570,685` и `syncAdministrativeHandlers.ts:103,268,440,476,604` (перезапись подписанных дневников, искажение `toothStateHistory`, тихие `0n`, откат `partially_paid`/`refunded`, неизвестный `method → "card"`, пустой `fullName`); **`lanMeshReplicationService.ts` + `clearSyncedOfflineMutations()` без `orgId`**; **`offlineQueueNetworkSync.ts` потеря `wavBlob`/`pcmChunks`**; `syncServiceCore.ts:20,57` (побочный эффект при импорте, `errors: []`); `capacitor.config.json:6-16,40-58` vs `capacitor.plugins.json:1-38`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B406` `036636fcd5` ✅ + `B410` `297cf81545` ✅ + `Audit11`):*
> - **✅ `036636fcd5` (`B406`, `13/13 mut`):** fail-closed `organizationId`, полный межарендаторный вайп IDB/голоса, `syncTombstones` и курсор `changedVectors`.
> - **✅ `297cf81545` (`B410`, `16/16 mut`):** `DENTETB2 dr_restore` flag, проверка footer и `EXISTS tenantClause`.
> - **🔴 Остаток `Audit11`:** `offlineStorageBridge.ts:69-88,167-218` (`Preferences` вместо `DenteSecureStorage` и неполный logout wipe по всем `orgId`), `branchCacheLeaseDaemon.cjs:163,234-243` (без проверки Ed25519), `branchCacheNodeDaemon.cjs:190-219` (открытый PHI JSON на диске).
>
> **Статус:** Каноническая инженерная библия (`W21 + HYB-05 + MINE-39`, `DDL 0345`; **предыдущее обновление `2026-12-30`, `HEAD = 9664fc8c80`, `B104+105 d09fcf79e3` ✅, `B101 6371a71c6f` ✅, `B113 216b985d79` ✅, `Batch78 ✅ b9db03cc9b`, `Batch63 ✅ a7f7e7bedf`, `ROT-UPD-003 Web/SW ✅ 5a9a3364f4`, `08AA-W6/W7/W8 ✅ 0407f7f18a`**).
> - **✅ `d09fcf79e3` (`Batch104+105`) + `6371a71c6f` (`Batch101`) + `216b985d79` (`Batch113`):** SSOT **`buildMediaVaultDeltaUrl`** + `deltaLimit` в `warmStandbySyncDaemon.cjs`; fail-closed **`MissingMeshLeaseSecretError`** в `lanMeshSync/leaseSecurity.ts` и `lanMeshOrchestrator.ts` (следить за propagation **`DENTE_MESH_SECRET`** across LAN и пересборкой stale `packages/shared/dist/`); убраны фейковый ФН `9960440301849210` и пустой `fn=&` в `offlineBatch/{batchProcessor,zReportExtractor}.ts`.
> - **✅ `b9db03cc9b` (`Batch78`, `24` ф., `+942/-89`, `8/8 mut`):** Warm Standby `hasMore` пагинация (`warmStandbySyncDaemon.cjs`), сериализованная очередь сканирования TWAIN/WIA IPC (`twainWiaScannerBridge.cjs`), общий `apps/web/src/lib/abortError.ts` в `8` web-вызывающих (и `@dental/shared/src/utils/abortError.ts` с `8ad597dfd3` для `useCbctDicomLoader`/`agentRouterCore`). **`sync_tombstones` FK:** `0000_canonical_baseline.sql:7379` (`organization_id ON DELETE CASCADE`), `clinic_id` `RESTRICT` (`23001` при удалении клиники в тестах/очистке).
> - **✅ `08AA-W6/W7/W8` (`0407f7f18a`, Electron updater + перф):** в `electron/src/windowLifecycleAndUpdater.cjs` добавлены **`Range 206/416/ETag`** докачка, `If-Range`/`Content-Range` валидация и **`slowFirstLaunchNotice >= 5s`** (`embeddedServerSupervisor.cjs` + `DesktopResilienceSection.tsx`, `5/5 mut`, `×2 PASS`). **В работе (`1d2352f4`, локальная правка `electron/src/windowLifecycleAndUpdater.cjs`):** `skip_version`, перехват `Win32 ERROR_CANCELLED (1223)` (подсказка UAC), `install_on_quit` и человекочитаемый перевод ошибок TLS/системных часов (по `ee1c480513` `oxupdates.pyd`).
> - **🔴 P0 DR-риск (`ROT-DDL-0365`, ждёт ОК владельца):** `17/338` таблиц PG18 без `PRIMARY KEY` вызывают `42P10` при **`DENTETB2` restore** (`schemaBackupRegistry.ts:421-424,785-801`, `10` непустых таблиц / `1 351` строка) — черновик `scratch/proposed_restore_missing_pks.sql`.
> - **✅ `ROT-UPD-003` (Web/PWA/SW закрыто в `5a9a3364f4`, `24` ф., `6/6` мутантов, `19/19 ×2` + `7/7 ×3` SW):** из `apps/web/public/sw.js` убран безусловный `skipWaiting()` (перехват живой вкладки посреди визита); 2FP **`git rm apps/web/src/service-worker.ts`**; `lazyWithRetry.ts` получил `hasDirtyVisitDraft()` guard; `bootErrorBoundary.tsx` шлёт `DENTE_SHELL_CACHE_CLEARED` ack; введён `X-Dente-Client-Version` (`denteRequestHeaders.ts` + CORS `allowedHeaders`/`exposedHeaders`); `pwaUpdateReload.ts` ограничивает авто-перезагрузки с `clientLogger.warn` (`silent-catch = 0`). *Открыто:* `mobileOta.ts:294-308` (signed Ed25519 OTA + Android `U5`), `workspaceRouteErrorBoundary.tsx:126`, `AppBootState.tsx:63`, `outboxEnvelope.ts:24` (`"2.5.0"` vs `0.1.0`), `scripts/lib/ui-purity-rules.mjs:2927,2932` (подробнее — [`08V §7`](./08V_CLINIC_DEPLOYMENT_TOPOLOGY_UX_MIGRATION_AND_HEALTH_SPEC.md)).
> - **Закрыты multi-tenant утечки (`2f0e33561c` + `837b4754ac` + `17636c9f4f` + whitelist wipe `2026-12-27`):** `buildOrgScopedOfflineDraftKey` (`:`-разделитель) на 6 парах IDB-черновиков; `OfflineSyncGuardModal.tsx`; `offlineVisitDrafting.ts`; **строгий whitelist не-PII справочников `isNonPiiClinicalCacheKey()`** (`constants.ts`, разрешены только `pricelist*`, `service_catalog*`, `icd10*`) в `clearOfflineClinicCaches()` и `purgePatientClinicalCacheFromIdb()` — на logout и смене `organizationId` вычищаются **все 10 sync PHI-префиксов** (`patient_*`, `visit_*`, `visit_diary_*`, `payment_*`, `appointment_*`, `tooth_state_*`, `invoice_*`, `treatment_plan_*`, `treatment_item_*`, `clinical_task_*`), `vault_snap_*` (`backupExportEngine.ts:366`), `conflict_audit_trail:*`, любые будущие неизвестные ключи, `__chunk_manifest__`/чанки и `dente_{schedule,patient,odontogram}_cache_v1:*`, **не затрагивая outbox `dente_clinic_outbox_v1` / `dente_offline_mutations_v1` и справочники**; `branchSwitchBarrier.ts` сохраняет IDB PHI при смене `branchId` одной клиники (`wipedOfflinePhi: false`) и запускает полный wipe PHI при смене `organizationId` (`wipedOfflinePhi: true`, даже при `branchId = null`). *Хвост:* `TopBarNotices.tsx:78` (`clearDemoSession()`) перед reload вызывает только синхронный `clearOfflineClinicCaches()` без ожидания async-очистки IDB.  
> **Связанные документы:** [`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](./HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md), [`08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md`](./08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md), [`07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md`](./07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md), [`WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md`](./WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md) *(сброс кэша SW по `brand_revision`, отдельные `scope` `/p/:slug/` и `/staff/:slug/`, офлайн-кэш логотипа клиники в Electron)*.

---

## 1. Назначение и 5x4 Матрица Гарантий

DENTE CRM обязана сохранять **нулевую потерю клинических и финансовых записей**, предсказуемое время отклика на 4 ГБ ОЗУ / 5400 RPM HDD и детерминированное схождение без ручного вмешательства на пересечении **5 платформ** и **4 сетевых режимов**:

| Платформа \ Режим | 1. Solo Offline (нет WAN, 1 ПК) | 2. LAN Wi-Fi без интернета (1 клиника) | 3. Cloud SaaS (HTTPS WAN) | 4. Branch Hybrid (сеть филиалов) |
|---|---|---|---|---|
| **1. Desktop Browser (Chrome/Edge/Safari)** | Работа с локальным API + Outbox v5 (`dente_clinic_outbox_v1`) | Стабильный HTTPS Origin (`*.lan.dentecrm.ru:4443` / `dente.local:4443`) + Local Root CA -> `server_host` | Прямой `SyncEngine.syncBidirectional` (`sinceSeq` + `tombstones`) + WS `lastSeq` catch-up | Стриминг дельт к региональному/главному контуру с `sinceSeq` + эскроу `0334` |
| **2. PWA (`vite-plugin-pwa`)** | App Shell из Workbox + офлайн-чтение кэша + Outbox v5 | Workbox `NetworkFirst` на LAN Origin + `navigator.storage.persist()` | Фоновый дренаж + `online`/`focus`/`visibilitychange` триггеры | Маршрутизация к активному `clinic_id` + отсечение чужих тенантов (`FORCE RLS`) |
| **3. iOS / iPadOS (Safari / WebKit)** | Обход 7-day ITP eviction (`persist()` + компактный JSON/OPFS) + 44px Touch | Требует доверенного TLS Root CA (`.mobileconfig`) для сохранения `Origin` + `getUserMedia` | Автосинхронизация при возврате из фона (`visibilitychange`) | Тонкий клиент к центральному API/LAN шлюзу, без локального PG |
| **4. Android Capacitor APK (v8)** | Защита от Doze/App Standby: нативное сохранение в IDB/SQLite + ручной/reconnect drain | mDNS / LAN PIN-pairing (`lanPairingStoreAndRoutes`) на HTTPS `:4443` | Foreground/Visibility drain + `online` + FCM/WS пробуждение | Филиальная привязка через `branchId` + квотный сброс тяжёлых кэшей |
| **5. Windows Electron `.exe`** | Встроенный PG18 + локальный Fastify + нативный `DENTETB2` | `server_host` держит PG18, остальные `.exe` = `client_workstation` (без локального PG write-конфликта) | Облачный апстрим через `sync/push` + `sync/pull?sinceSeq=...` | `Branch Cache Node` + `Warm LAN Standby` + Cold Media Offload |

---

## 2. Поток данных, HLC / UUIDv7, `sinceSeq` и Tombstones (`DDL 0345`)

```mermaid
flowchart LR
    UI["UI / Form 043 / Wheeler / Cashbox"] -->|"1. Enqueue tmp_* + UUIDv7 Idempotency-Key + SHA256"| Outbox["IndexedDB Outbox v5 (dente_clinic_outbox_v1)"]
    Outbox -->|"2. TempIdChainCoordinator (Kahn FIFO + Hash Rebuild)"| Drain["syncDrainQueue + syncBatchProcessor"]
    Drain -->|"3. POST /api/sync/gateway"| Gateway["Fastify SyncGatewayService (defineTenantMutation)"]
    Gateway -->|"4. OutboxUpcaster (12/12) -> PG18 FORCE RLS + Savepoints"| PG["PG18: tables + sync_change_log (seq_id) + sync_tombstones"]
    Gateway -->|"5. baseSnapshot? -> OfflineMergeReconcilerService"| Reconciler["PgOfflineReconcilerStore (3-Way Per-Tooth / Diary / Union)"]
    Reconciler --> PG
    PG -->|"6. DELETE -> Soft-Cancel + sync_tombstones (hlc_ts, seq_id)"| Pull["GET /api/sync/pull?sinceSeq=N"]
    Pull -->|"7. Cursor seq_id + tombstones + latestSeqId"| SyncEngine["SyncEngine.syncBidirectional"]
    SyncEngine -->|"8. Hydrate + Delete Tombstones + Invalidate QueryClient"| Cache["idbClinicalCache + RAM L1 + TanStack Query"]
    WS["WS clinical:entity-sync (seqId)"] -->|"seqId > lastSyncedSeqId"| SyncEngine
```

### 2.1. Контракты времени и монотонности
1. **RFC 9562 UUIDv7 + HLC:** Все клиентские `mutationId` и композитные `idempotencyKey` (`${mutationId}#${payloadHash}`) строятся с миллисекундной калибровкой (`calibrateClockSkew` / `clampIsoWithHlc`, окно дрейфа `HLC_MAX_DRIFT_MS`). Перевод часов на планшете вперёд/назад не ломает порядок в PG18, так как серверный порядок определяет монотонный `BIGSERIAL sync_change_log.seq_id`.
2. **Атомарный курсор `sinceSeq`:** Вместо неточного сравнения по настенным часам `since` ISO (где миллисекундные коллизии или clock skew теряли записи), клиент сохраняет `lastSyncedSeqId` в разрезе `organizationId` (`dente_last_sync_seq_v1:<orgScope>`). При `pull`:
   - Запрос идёт на `/api/sync/pull?sinceSeq=<lastSyncedSeqId>` (или `?cursor=seq:v2:...` при `hasMore=true`).
   - Сервер возвращает `latestSeq` / `latestSeqId`, изменённые сущности 15 доменов и `tombstones` с `seqId > sinceSeq`.
   - При наличии WebSocket-события `clinical:entity-sync` с `seqId > lastSyncedSeqId`, `SyncEngine.notifyServerSeq(seqId)` немедленно запускает догоняющий `syncBidirectional()`.
3. **Запрет физического `DELETE` (`MINE-39`):**
   - `SyncEntityHandlers.handleDeleteMutation` **никогда** не делает `tx.delete` на `tooth_states`, `clinical_tasks`, `treatment_items`, `patients`, `appointments`, `visits`.
   - `treatment_items` с `visitId !== null || invoiceId !== null || status === "completed"` жёстко защищены от удаления (`status: "rejected"`).
   - Открытые позиции переводятся в `cancelled` / `archived` / `voided` / `healthy` (для зуба — с обязательной записью в `tooth_state_history`), после чего пишется `sync_change_log` + `sync_tombstones (organization_id, clinic_id, entity_kind, entity_id, hlc_ts, seq_id)`.
   - **✅ `DDL 0364` (`f61a05f008`, `2026-12-28`):** `AFTER DELETE` триггер `dente_sync_record_change()` теперь реально захватывает `v_seq_id` (`RETURNING "seq_id"`), безопасно пишет `clinic_id` для таблиц с этой колонкой (`chairs`, `patient_invoices`, `payments`) и UTC ISO `hlc_ts` (`ON CONFLICT DO UPDATE` с `COALESCE`); а `syncStreamTransport.ts:657-754` выполняет двухфазный fallback для исторических `seq_id IS NULL` строк через `sync_tombstones_org_deleted_id_idx` (`0.223 ms`, `0` seq scan по `"Prof"` `876k`), закрывая тихую потерю удалений после 7-дневной чистки `sync_change_log`!
   - Клиент в `SyncEngine` при получении `tombstones` очищает `idbClinicalCache`, `patients_cache`, `clinicalCacheStorage` и вызывает `invalidateApiCache` + `denteQueryClient.invalidateQueries()`.

### 2.2. Цепочки временных ID (`TempIdChainCoordinator`) и Карантин
При создании офлайн-цепочки `Patient(tmp_pat_1) -> Visit(tmp_vis_1, patientId: tmp_pat_1) -> ToothChart(visitId: tmp_vis_1, patientId: tmp_pat_1) -> Invoice(tmp_inv_1, patientId: tmp_pat_1, visitId: tmp_vis_1)`:
1. **На клиенте (`syncDrainQueue.ts` + `idbMutationCrud.ts`):**
   - Если в очереди есть хотя бы один `tmp_*`, включается `TempIdChainCoordinator` (алгоритм Кана с детерминированным FIFO). Циклы изолируются в `quarantined` с кодом `TEMP_ID_DEPENDENCY_CYCLE`.
   - Каждая готовая мутация отправляется строго последовательно; после получения `resolvedEntityId` / `resolvedTempIds` от шлюза, `rewriteTempIdsInPendingMutations()` переписывает `tmp_* -> serverUuid` в оставшихся записях IDB Outbox, пересчитывает `payloadHash` и композитный `idempotencyKey`, а `migrateLocalCacheTempId()` переносит локальные кэши карточки/клиники на постоянный UUID.
   - При HTTP `400/404/409/422` (`NonRetryableSyncHttpError`) или `status: "quarantined"` мутация **НЕ удаляется (`clear()` запрещён)** и **НЕ крутится в бесконечных ретраях**, а переводится в `quarantined` с сохранением `lastError`. Все зависимые потомки `tmp_*` блокируются транзитивно (`blockedByMutationId`, `blockedByTempId`).
2. **На сервере (`SyncGatewayService` + `PgOfflineReconcilerStore` + `OfflineMergeReconcilerService`):**
   - Даже если клиент послал пачку `tmp_*` целиком в одном `POST /api/sync/gateway`, сервер сам запускает `TempIdChainCoordinator`, переписывает `tmp_* -> generateUuidV7()`, валидирует хэш до переписывания (`preVerifiedHashes`), выполняет мутации в savepoint-транзакции и возвращает `resolvedTempIds` в ответе.
   - Мутации с `baseSnapshot` на `odontogram_state` / `tooth_state` / `visit` / `visit_diary` / `patient` проходят через `PgOfflineReconcilerStore` + `OfflineMergeReconcilerService`: 3-Way Per-Tooth Facet Merge, неразрушающее добавление дневника (`[Дополнение · HH:MM]`), Grow-Only Set для аллергий/стоп-факторов и append-only кассовый леджер.

---

## 3. Защита от сетевых и аппаратных сбоев (6 критических сценариев)

1. **`F5` / Перезагрузка без сети:**
   - При перезагрузке браузер загружает приложение из Workbox Cache (PWA) или локального сервера (Electron/LAN).
   - `prewarmOfflineCachesToRam()` + `hydrateCatalogsFromPersistentStorage()` поднимают справочники (804н, МКБ-10, шаблоны) и черновики из `dente_clinic_outbox_v1` в L1 RAM без блокировки UI.
   - `recoverStaleSyncingMutations(60000)` автоматически возвращает мутации, зависшие в статусе `syncing` перед падением вкладки, обратно в `pending`.
2. **Обрыв Wi-Fi посреди HTTP-запроса (`TypeError` / таймаут / 503 / 429):**
   - Повторная попытка идёт с тем же батчевым и элементным `Idempotency-Key` + экспоненциальным backoff с jitter.
   - На сервере `sync_idempotency_records` проверяет ключ в той же PG18 транзакции; повторный запрос с тем же хэшем возвращает `duplicate` без повторного списания денег или дубля пациента.
3. **Смена DHCP IP / Origin в локальной сети:**
   - IndexedDB и LocalStorage жёстко привязаны к браузерному **Origin**. Привязка через голый `http://192.168.1.42:4100` при смене IP DHCP стирает доступ к Outbox и отключает `navigator.mediaDevices.getUserMedia`.
   - Канон: единый доменный HTTPS Origin (`*.lan.dentecrm.ru:4443` / `dente.local:4443`) с Local Root CA и Auto-SAN обновлением без смены URL для клиента.
4. **iOS Safari 7-day ITP Eviction & iPadOS ограничения:**
   - Safari может очистить кэш сайта через 7 дней простоя без пользовательского взаимодействия и без `navigator.storage.persist()`.
   - Защита: при открытии IDB и в `StorageQuotaGuard` вызывается `requestPersistentOfflineStorage()` (`navigator.storage.persist()`); установка PWA на домашний экран + периодический пинг активности сбрасывают таймер ITP; тяжёлые превью вынесены под LRU-очистку (`>= 75%` квоты -> до `60%`), но `PROTECTED_OFFLINE_QUEUE_STORES` (`mutations`, `drafts`, `pendingVisitSaves`, `pending_transcriptions`, `pending_studies`, `staff_events`) **никогда не вытесняются**.
5. **Android Doze / App Standby (Capacitor v8):**
   - В режиме Doze фоновые таймеры JS замораживаются ОС.
   - Защита: триггер синхронизации вешается на `visibilitychange`, `window.online`, `desktop:network-online` и нативный lifecycle Capacitor `AppStateChange`, а при наличии FCM push — на `desktop:fcm-wake-up`.
6. **4 ГБ RAM / HDD 5400 RPM (`Low-Spec` ПК клиник):**
   - Пакетная запись кэшей (`idbBatchBuffer` через `requestIdleCallback` и `yieldToMainThread`), ограничение L1 RAM-карт `MAX_IN_MEMORY_MAP_ENTRIES = 500`, `concurrency = 1` для тяжёлых бинарных операций, `TOAST COMPRESSION lz4` (`DDL 0345`) для `visit_diaries`, `ai_jobs`, `audit_events` в PG18 и watermark-индексы очистки `sync_change_log` / `sync_idempotency_records`, чтобы база не деградировала на медленном шпиндельном диске.

---

## 4. Защита денег, чеков 54-ФЗ, расписания, 50k+ пациентов и Cold Media Offload

1. **Деньги и чеки (`payments`, `cash_operations`, `fiscal_receipt_queue`):**
   - LWW **запрещён**. Оплаты и возвраты — строго **append-only** по UUIDv7 `Idempotency-Key`.
   - Повторный ключ или попытка изменить оплаченный счёт переводятся сервером (`PgOfflineReconcilerStore.checkFinancialAppendPreconditions`) в `quarantined` (`DUPLICATE_FINANCIAL_IDEMPOTENCY_KEY`, `FINANCIAL_OVERWRITE_FORBIDDEN`, `INVOICE_ALREADY_PAID`).
   - Расход сетевого семейного/авансового депозита в офлайне допускается только в пределах подписанного эскроу-лизинга (`0334`), фискализация на ККТ откладывается в `fiscal_receipt_queue` с гарантией допробития после выхода из офлайна.
2. **Расписание (защита от двойных записей на кресло):**
   - При создании записи в офлайне оптимистически отображается слот с меткой ожидания; при синхронизации коллизия слота даёт HTTP `409` / конфликт и переводит запись в `quarantined` + открывает сверку (`ConflictResolutionSheet` / `calculateAppointmentConflictDiff`) с предложением перенести на ближайшее окно, не теряя телефон и комментарий администратора.
3. **Масштабирование до 50 000+ пациентов и прайсов, и Cold Media Offload:**
   - **Cold Media Offload (`migration_media_backfill_queue` из `DDL 0345`):** тяжёлые оригиналы КЛКТ/ОПТГ/фото переносятся в `DENTEMV1` (`Tier 2`) / S3-архив с шифрованием URL (`external_url_encrypted`) и проверкой `sha256`, оставляя на рабочем ПК компактный скаут-снимок `<= 1 МБ` (`Tier 1`) и метаданные в PG18 (`Tier 0`). При обращении к старому исследованию фоновая очередь докачивает оригинал с экспоненциальным backoff (`attempts`, `next_retry_at`).
   - **OPFS + SQLite-WASM (горизонт `H-48`):** для клиник с базой `>= 50 000` пациентов и прайсом `> 10 000` позиций `O(N)` `getAll()` в IndexedDB заменяется на индексированный локальный движок SQLite-WASM поверх OPFS с FTS5-поиском за `< 5 мс` и дельта-инкрементальным обновлением через `sinceSeq`.

---

## 5. Карта реализованных в `W21 + DDL 0345` контуров vs Открытые Гидроген-волны

| Компонент | Статус на `2026-12-14` | Артефакт / Точка входа |
|---|---|---|
| `DDL 0345`: `sync_tombstones`, `migration_media_backfill_queue`, `sync_device_watermarks`, `lz4` TOAST, watermark-индексы | ✅ Реализовано (`0` drift) | `apps/api/drizzle/0345_sync_outbox_tombstones_and_backfill.sql`, `apps/api/src/db/schema/sync.ts` |
| `MINE-39`: Запрет `tx.delete` -> soft-cancel + защита оплаченных/визитных позиций | ✅ Реализовано + PG18 6G тест | `apps/api/src/services/sync/syncGateway/syncEntityHandlers.ts` |
| `PgOfflineReconcilerStore` + `OfflineMergeReconcilerService` в `SyncGateway` и `/api/sync/reconcile` | ✅ Реализовано + PG18 6G тест | `apps/api/src/services/sync/pgOfflineReconcilerStore.ts`, `apps/api/src/services/sync/syncGateway/index.ts`, `apps/api/src/routes/sync/index.ts` |
| `OutboxUpcasterRegistry` на `12/12` `entityKind` + strict Zod v2 | ✅ Реализовано + 6G тест | `apps/api/src/services/sync/outboxUpcasterRegistry.ts` |
| `HYB-GAP-1` + `HYB-GAP-2`: `TempIdChainCoordinator` в `syncDrainQueue` + `sinceSeq` pull & tombstones в `SyncEngine` + `useOfflineSync` + `4xx` карантин | ✅ Реализовано + 6G тест | `apps/web/src/services/offline/sync/syncDrainQueue.ts`, `syncBatchProcessor.ts`, `apps/web/src/services/sync/syncEngine.ts`, `apps/web/src/hooks/useOfflineSync.ts` |
| `HYB-GAP-5` (частично): Унификация `OpgModelStorage` в `dente_clinic_outbox_v1` + `StorageQuotaGuard` в `persistentStorage.ts` | ✅ Реализовано | `apps/web/src/services/offline/opgModelStorage.ts`, `apps/web/src/lib/apiCache/persistentStorage.ts` |
| Финализация Cold Media Offload, SQLite-WASM 50k+, полная унификация оставшихся IDB, Electron LAN/Standby демоны, Multi-Platform Network E2E | 📋 Карточки Гидрогенам | См. `07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md` (`H-47 .. H-52`) |
