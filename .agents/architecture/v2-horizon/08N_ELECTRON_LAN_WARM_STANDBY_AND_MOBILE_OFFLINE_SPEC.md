# 🖥️ DENTE CRM — Спецификация Windows `.exe`, LAN HTTPS `:4443`, Warm LAN Standby и Мобильного PWA / Android Capacitor Офлайна (`HYB-01..HYB-04`)

> **Срез синхронизации `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B576` `a7a6a42a73` ✅, `B583` `a075257be3` ✅ + `Audit51/53-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B583`** — `lanMeshSyncRoutes.ts` (`verifyClinicBridgeAccess`), `workstationsRoutes.ts:78` (`requireStaffToken: true`), `scopedBridgeAuth.ts`, `lanMeshEnvelope.pure.ts`; **`B576`** — cursor outbox (`idbDatabase`/`idbMutationCrud`/`idbQueueDedup`/`syncBatchProcessor`).
> - **🔴 Открыто (`Audit51/53-RO`):** **[Critical P1]** `electron/src/resourceLeaseArbitrator.cjs:149` ставит **`DENTE_LOW_SPEC_MODE: "1"`**, а API читает **`DENTE_LOW_SPEC`** (`hddPerformanceConfig.ts:87`, `daemonJobRegistry.ts:55`); **[Major P1]** `backupSnapshotRoutes.ts:273,315-352` (снапшот до `clusterMeta`, утечка файла), `lanMeshOrchestrator.ts:189-203` (`flushTimer` overlap без `isFlushing`), `GET /api/sync/pull` Blocker (`clinic_token`); `A40-01/19` (`electron/updater/*`), `A40-10/11/27` (`BLOCKED SDK`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B560` `a53421d5e5` ✅, `B572` `663ac1bdd8` ✅, `B573` `f202bd9dd6` ✅, `B575` `f035f0fa28` ✅):**
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B575` (`f035f0fa28`, `59/59, 16/16 mut`)** — `Audit47` Electron hardening (4KB tail stdout pipe, strip foreign CSP/refresh/embed + `PRINT_CSP_META` + PS UTF-8, `allowPna` за origin/auth, GS1 `0x1D` FNC1, `print-label` host guard, proto-key checks, fail-closed KKT qty/SNO/payments/`totalKopecks`/clinicTZ QR, vault `clinicEncryptionKey` + 64-hex raw key, win32 ROI/ReparsePoint/MouseBtn, `[::1]`/`lstat`/abort/atomic PID); **`B560` (`a53421d5e5`)** — изоляция LAN `pair/verify` сессий и `requireStaffToken` на `discover`/`standby`, лимиты ШТРИХ-М `250B/64KiB` + `win1251` warn; **`B572` (`663ac1bdd8`)** — `scopedBridgeAuth.ts` (`mobile-companion/event` & `asterisk/ami-event`); **`B573` (`f202bd9dd6`)** — `deepLinkListener → hashRouteBus`.
> - **🔴 Открыто (`Wave56`):** **`lanMeshSyncRoutes.ts:22,67,90,130,154,297`** (`lanAuthOptions` M2M); **`electron/main.cjs:1277-1281`** (darwin stop); `DENTE_MOBILE_COMPANION_SECRET` / `DENTE_PBX_BRIDGE_SECRET` в `deploy/`; `A40-01/19` (`electron/updater/*`), `A40-10/11/27` (`BLOCKED SDK`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — статусы `B560/B572/B575` закрыты в `Wave56` выше):*
> - **🔴 Открыто из `Audit43-RO` (`ROT-AUDIT43-01` [Critical], `Batch560`):** `allowClinicTokenWithoutStaff: true` non-test снизился с **`18/21` → `16 ф. / 17 х.`** (`hardware.ts` и `clinicalWorkloadReportsRoutes.ts` **УЖЕ переведены на `requireStaffToken: true`**, старая пометка `Audit42-RO` ниже закрыта!), **но** `unifiedAuthPerimeter.ts:292-295` обходит `permission` при `clinic_token`: **`lanAuthOptions`** (`lanPairingStoreAndRoutes.ts:32`) открывает запись `POST /api/network/lan-mesh/mutations` (`500` мутаций), `/sync/mesh/exchange`, `/lan-mesh/handshake`, `/lan-mesh/discover`, `/lan-standby/heartbeat`; **`GET /api/network/lan-info` (`:471,579-586`)** выпускает `doctor` pairing-токен на GET; **`pair/verify` (`:759-765,813-825`)** шарит `currentSessionId`; **`clinicPublicLookupRoutes.ts:59`** (DaData Vault); **`workstationsRoutes.ts:69` + `clinicSettingsEngine.ts:836-875`** (перезапись станций без проверки владельца `clinicId`/`chairId`); **`photoBridgeSessionRoutes.ts:104-110`** (нет `eq(visits.patientId, patientId)`).
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B551` (`b658e85987`)** — корректное закрытие Win32 Job Object sidecar pipes (`processJobObjectGuard.cjs`, `managedProcessLifecycle.cjs`) и обновлённый `helium182ResilienceAndAuth.test.mjs` (`lastSeqId`/`mediaDeltaDegraded`); **`B550` (`da60af9aff`)** — смонтирован hardened **`dente://` `appUrlOpen`** listener в `AppShell.tsx` (`A40-23` закрыт!).
> - **🔴 Открыто (`Audit42-RO` `ROT-AUDIT42-13`, `B555`):** `apps/api/src/routes/hardware.ts:353,437,557` (обнаружение оборудования, **LAN TCP port probe** и `sensor-status` всё ещё разрешают `allowClinicTokenWithoutStaff: true` → перевести на `requireStaffToken: true`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B546` `448d06edde` ✅, `B544` `23424b2e89` ✅ + `Audit40/41-RO`):**
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B546` (`448d06edde`, `10/10 mut`)** — харденинг `lanTlsAndDiscovery` (`*SID`/`GeneralizedTime`/IPv6/pin), `windowLifecycleAndUpdater` (`lstat`/ETag/3-field health/`strictActiveOpsGate`), `printerAndSerialBridge` (sandbox/temp/CP866/POSIX), `denteHwAgentServer` (allowlist/`rawBase64`/PNA/redacted `500`), `ctViewerBridge` (`wx`/PHI cleanup/`orgId`), `osControlBridge` (fail-closed close/bounds/POSIX), `.dente → .dentalbackup` (`A40-31`); **`B544` (`23424b2e89`, `10/10 mut`)** — HTTPS `updates.dentecrm.ru` + `wss` CSP + compose + `CLOUD_RELAY_OFFSITE_VAULT_TOKEN` + `DENTE_RELEASE_ALLOWED_ARTIFACT_HOSTS` + убран `/api/offsite-vault`.
> - **🔒 `BLOCKED` / Открыто (`A40-01/19`, `A40-10/11/27`, `A40-23`, `A40-25/26/28`):** **`A40-01`/`A40-19`** (`electron/updater/*` split-brain Ed25519 + `NO_SLOT_STATE`), **`A40-10`/`A40-11`/`A40-27` [`BLOCKED (SDK)`]** (Android 256MB OOM + release LAN TLS `:4443` + разрешения без плагинов), **`A40-23`** (мёртвый deep-link `dente://`), **`A40-25`/`A40-26`/`A40-28`** (`pos/cancel` `501`, пустой лист POSIX, `sttCatalog` `PENDING_RELEASE_SHA256`), `A40-20` (macOS `activate`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52` — `B532` ✅ + `Audit38/39/40-RO`):*
> - **✅ Закрыто в `Wave52` (`B532` `e946c20853`, `9/9 mut`):** харденинг **`sb_pilot`** (`lstat`/`O_NOFOLLOW`/`1 MiB` лимит), **`branchCacheNodeDaemon`** (`32 MiB` + debounce), watchdog отслеживает активные фискальные/KKT/lease-блокеры.
> - **🔴 Открыто (`Audit38/39/40-RO` — `A40-01..11,17,19..28`):** **`A40-01`/`A40-19` [Blocker/Critical]** (две несовместимые схемы Ed25519 + мёртвый ручной откат `NO_SLOT_STATE` в `electron/updater/*` vs `windowLifecycleAndUpdater.cjs`); **`A40-02`** (`manifestVerifier.cjs` `stat` vs `lstat`); **`A40-03`** (`lanTlsAndDiscovery.cjs` кириллица `icacls`, plaintext `ca-key.pem`, `UTCTime`, IPv6, optional pin); **`A40-04`** (`strictActiveOpsGate`/ETag/`lstat`/pgdata); **`A40-05`** (`printerAndSerialBridge.cjs` `sandbox: true`, 2MB `data:`, CP866, таймауты PS); **`A40-06`** (`denteHwAgentServer.cjs` allowlist/`rawBase64`/PNA/`err.message`); **`A40-07`** (`ctViewerBridge.cjs` `wx`, `%TEMP%\DenteCT` PHI, `"default"` org); **`A40-08`** (`osControlBridge.cjs` fail-open close, coords, POSIX ports); **`A40-09`** (`win32DesktopWorker.cjs` ReparsePoint/`roi`/limit/`oversized`); **`A40-10`/`A40-11`/`A40-27` [`BLOCKED (SDK)`]** (Android 256MB OOM + TLS `:4443` + `compile/targetSdk 34` + разрешения без плагинов); **`A40-17`** (`updates.dentecrm.ru` **plain HTTP S3** — **`Batch544`**); **`A40-20`** (macOS `activate` без backend); **`A40-23`** (мёртвый deep-link `dente://`); **`A40-25`/`A40-26`/`A40-28`** (`pos/cancel` `501`, пустой лист POSIX, `sttCatalog` `PENDING_RELEASE_SHA256`); **`tunnel.ts:21-31,82-84,94,120`** (`StrictHostKeyChecking=no`, `NUL`, **`Batch545`**).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B509`, `B517`, `B518`, `B526` ✅ + `Audit35/36-RO`):*
> - **✅ `B526` (`c89eebbe1e`, `11/11 mut`):** закрыты `ROT-BACKUP-DELTA-REBUILD-PER-PAGE` и `ROT-ELECTRON-PERIPHERAL-FAKE-CONNECTED-AND-PRINT-INJ` (честный TWAIN статус, `ctViewer` без `windowId: 999`, харденинг print/POS схем, `DENTEMV1`/`mediaDeltaDegraded`/CA keypair/prod signing).
> - **✅ Закрыто в `Wave51`:** **`B517` (`21fa6dec80`, `9/9 mut`):** **`vaultLoopbackAuth.ts`** (`internal_backup_vault` scope) + алерт `401/403`, throttle холодного `pgdata` (ENOSPC/symlink/atomic rename), разделение `hwToken` vs opt-in `osControlToken` + `closeAllConnections` + IPv6/printer, `win32DesktopWorker` `try/finally`/`SendInput`/tmp-PNG/`0x00c3`/`CloseDesktop`/mutex, `osControlBridge` PID/ротация; **`B518` (`1200f21131`, APK `BLOCKED SDK`):** хэш PIN, изоляция Android черновиков в зашифрованных файлах без wipe XML; **`B509` (`f27a4c7b80`):** проброс HMAC env в `main.cjs`.
> - **🔴 Открыто (`Audit35/36-RO + Addendum`):** **`electron/updater/*` split-brain** (`0` прод-вызовов в `main.cjs:518-555`, несовместимые форматы Ed25519), **`ROT-ANDROID-LAN-TLS-PINNING`** (`MainActivity.java:1-13` `BLOCKED (SDK)`, плагины `capacitor.config.json`), **`ROT-ELECTRON-PERIPHERAL-FAKE-CONNECTED-AND-PRINT-INJ`** (`twainWiaScannerBridge`, `printerAndSerialBridge`/`ipcSchemas`, `ctViewerBridge:701` `windowId:999`, `branchCacheNodeDaemon:246` `readFileSync`, `warmStandbySyncDaemon:561` silent `ok: true` delta), **`ROT-BACKUP-DELTA-REBUILD-PER-PAGE`** (`backupSnapshotRoutes.ts:368-375`), `warmLanStandbyDaemon.cjs:176-178` (`requireSignedSnapshot` default off). *Примечание `8zp`:* JSON-синк outbox отправляет до `16 MB` (`batchSize=25` в `syncDrainQueue.ts:132`), `4MB`-чанки живут в `chunkedUploadRoutes.ts`.
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B497`, `B503`, `B506` ✅ + `Audit33-RO`):*
> - **✅ Закрыто в `Wave50`:** **`B506` (`d76d3a0d3a`):** добавлена файловая ассоциация **`.dentalbackup`** для Win/macOS в **`electron/electron-builder.json:72,132`**; **`B503` (`597f499139`):** проброс Warm Standby HMAC env-переменных в **`electron/src/ipcHandlers.cjs`**; **`B497` (`c5e5543f73`):** `RangeError` при `data.length > 254` и метка **`[ЗАКРЫТАЯ СПЕКА — WebTruth]`** в **`packages/shared/src/hardware/shtrihMDriver.ts:7`**, **`idempotencySelfManaged`** на `warmLanStandbyRoutes.ts:183,234,276`.
> - **🟡 `IN PROGRESS (WT)`:** `deploy/Caddyfile:8` (`ops@dente.pro`), `deploy/services/booking-server/server.js:55,...` (`dente.pro` — сверить `.env.example`, `docker-compose.prod.yml`, `staffPinSessionTokens.ts`, `builtinSkillBundles.ts`, `fiscal_z_report_proposal.mjs`), правки `electron/main.cjs`. `electron/updater/*` по-прежнему НЕ подключены в боевом `main.cjs:518-555`.
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B484` `578507e2e4` ✅, `B487` `54912773ee` ✅, `B491` `211fefe778` ✅ + `Audit32-RO`):**
> - **✅ Закрыто в `Wave49`:** **`B484` (`578507e2e4`, `7/7 mut`):** `standbyHmacAuth` (`±60s`, replay `409`, `timingSafeEqual`, блок primary и `forceEmergency` для HMAC, legacy compat), кэш-`Map` чанков, fail-closed `503` без Ed25519 в prod, чистка сирот `*.part >24h`; **`B491` (`211fefe778`, `8/8 mut`):** полный HMAC-SHA256 клиент и `forceEmergency===true` в `warmLanStandbyDaemon.cjs`, строка статуса `snapshotSigningEnabled` в UI; **`B487` (`54912773ee`, `7/7 mut`):** `organizationId` в `openCbctPopoutWindow`, `resolveDesktopAppVersion` в `slot10`, middle-truncate checksum бэкапа.
> - **🟡 `IN PROGRESS (WT)` (`B497`/`B503`):** `packages/shared/src/hardware/shtrihMDriver.ts` (проверка `data.length <= 254` и пометка `[ЗАКРЫТАЯ СПЕКА]`), `electron/src/ipcHandlers.cjs`. `electron/updater/*` всё ещё НЕ подключены в боевом `main.cjs:518-555`.
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 6a81e864dc`, `DocsSync-Wave48` — `B472` `f18d322bca` ✅, `B473` `ca5757ffbb` ✅ + `Audit31-RO`):*
> - **✅ Закрыто в `B472` (`f18d322bca`, `13` ф., `7/7 mut`):** allowlist `.exe` для POS + `isAllowedKktHost` SSRF; `ambiguous`/`requiresReconciliation` при таймауте `sb_pilot`/`arcus2`; снят авто-аппрув `INPAS hostCode==="1"` + XML entity decode `[closed spec]`; строгие `STX`/`LEN+3`/`XOR-CRC` ККТ (отказ на голом `0x06`/пустом JSON); строгие IPv4 `lanIps`, проверка срока CA, first-PEM, IPv6, **`icacls` ACL на Windows NTFS (шифрование DPAPI отложено отдельным шагом)**; реальный disk safety-gate и сохранение `update-in-progress.flag` при `recovery_failed` в `windowLifecycleAndUpdater.cjs`; containment `tempDir` TWAIN и org-scoped `cbctPopoutWindows`.
> - **⚠️ Честный статус prod-обновлений (`B472`):** `electron/updater/{index,manifestVerifier,upgradeWatchdog}.cjs` + `downloadUpdateArtifactWithResume` **НЕ подключены к боевому `main.cjs:518-555`** (там работает голый `electron-updater` — иллюзия подключённого модуля снята до отдельной волны интеграции).
> - **✅ `B473` (`ca5757ffbb`):** расширение экспорта унифицировано на **`.dentalbackup` с read-совместимостью старых `.dente`** (остаточные комменты `.dente` добить); `EmergencyRestoreWizard` блокирует пустой `{}`. **`Audit31-RO`:** см. точный контракт HMAC Standby Token и потокового `DENTEMV1` в [`08F`](./08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md).

*Предыдущий срез синхронизации `2027-01-01` (`HEAD = 0d63a15986`, `DocsSync-Wave47` — `B463` `80fe67cbd5` ✅, `B462` `61ccccfdbc` ✅, `B458` `111324f497` ✅ + `Audit27/28-RO`):**
> - **✅ Закрыто в `Wave47`:** **`B463` (`80fe67cbd5`, `6/6 mut`)** — idempotent `shutdownOnce()` с таймаутами и безопасным `will-navigate`, общий `isAllowedKktHost` на все TCP KKT IPC и containment `userData/backups`, реальная OS-проверка PID-reuse (lock-file) и ожидание win32-воркера, org-scoped LRU + `completedFullSnapshot` в `branchCacheNodeDaemon`, ШТРИХ-М `0x88` после `0x8d`, паритет `DesktopStartupProgress`, гард гонки буфера обмена, Android `maxSdkVersion`/`POST_NOTIFICATIONS`/без wildcard, `RECORD_DIARY_DRAFT` и честные флаги мобильных мостов; **`B462` (`61ccccfdbc`)** — `192`/`512` PWA-иконки и манифесты; **`B458` (`111324f497`)** — `localLanHardwareResilience` `1.1/1.5` (`12/12`).
> - **🔴 КРИТИЧЕСКИЕ ОТКРЫТЫЕ БЛОКЕРЫ (`Audit27/28-RO`):**
>   * **`electron/updater/{index,manifestVerifier,upgradeWatchdog}.cjs` + `downloadUpdateArtifactWithResume` (`:961`) НЕ подключены к prod-обновлению (`main.cjs:518-555`)** — в бою идёт голый `electron-updater` без Ed25519/watchdog! **`windowLifecycleAndUpdater.cjs:664-677,440,590,882,1012-1042`** — `MAX_SAFE_INTEGER`/`0` обход safety-gate, `fs.promises.cp` без лимита, сброс флага при провале отката, `206` без `ETag`/лимита.
>   * **`posTerminalBridge.cjs` + `ipcHandlers.cjs:864-869` + `arcus2TerminalBridge.cjs`:** произвольный `.exe` path, SSRF `http://`, таймаут `sb_pilot` без `ambiguous: true` (риск двойного списания!), `INPAS hostCode==="1"` (`[ЗАКРЫТАЯ СПЕКА]`).
>   * **`kktResponseParsers.cjs:160-189,282-346`:** пустой `{}` = `ready`/`printed`, ACK `0x06` = `printed`, нет `STX`/`LEN+3`/XOR CRC.
>   * **`lanTlsAndDiscovery.cjs:137-143,156,351-354,546-595,634-635`:** plaintext `ca-key.pem` на Windows NTFS, невалид `lanIps`, нет проверки срока CA, multi-cert PEM, IPv6.
>   * **`MainActivity.java:1-13` vs `H-61 DONE` (`BLOCKED (SDK)`):** release Android APK не доверяет Local Root CA на `:4443`; отсутствуют нативные плагины `PushNotifications`/`Badge`/`BluetoothLe`/`BiometricPlugin.java` (`B463` выставил честные флаги). **`DENTE_VAULT_SERVICE_TOKEN` = `0` читателей в `apps/api/src`** (нужен HMAC standby token для `register`/`promote`). **`packages/shared/dist/hardware/escpos/byteCommands.js`** устарел (`2026-12-22`).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B445` `68242e9c26` ✅, `B452` `89e69ff5b0` ✅ + `Audit26-RO`):*
> - **✅ Закрыто в `Wave46`:** **`B445` (`68242e9c26`, `10/10 mut`)** — префикс орг. в `.dentalbackup`, гарды LAN UDP spoof и SSRF приватных хостов в `p2pPeerRelay`, DR `RESTRICT` гарды; **`B452` (`89e69ff5b0`)** — сохранён парный Android `/mobile-companion/event` и АТС `/asterisk/ami-event`.
> - **🧪 Тест-примечание & `[ПРОВЕРЕНО: ЧИСТО]` (`Audit26-RO`):** `localLanHardwareResilience.test.ts` `1.1` (`:216`) / `1.5` (`:352`) требуют `x-dente-staff-token` вместе с `x-dente-clinic-token`; **`100%` `setInterval` в `electron/src` (`4` ф.) и `apps/api/src` (`19+` ф.) используют `.unref()`**; `readFileSync` в `lanMeshEnvelope.pure.ts:50` ограничен `package.json <= 256 KB` с запретом symlink.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B439` `89d98433e1` ✅, `B444` `078eff533b` ✅, `B443` `58209cc9f0` ✅ + `Audit25-RO`):**
> - **✅ Закрыто в `Wave45`:** `B439` (`89d98433e1`: LAN `#fragment`/`meshToken`/MAC/rate-limit/`requireStaffToken`, `hybLan 4/4`; хвосты: `warmLanStandbyDaemon.cjs` `promoteViaApi` нужен machine/standby HMAC token, `"upsert"` в `meshMutationActionSchema`); `B444` (`078eff533b`, `7/7 electron mut`: `branchCacheLeaseDaemon ↔ mixedVatContracts .strict()` + PEM propagation, ШТРИХ-М `frameLen+3` + tz, `lanMeshRoleSchema "assistant"` + fail-closed HTTPS pinning, `expectedFencingEpoch` & split media `mtime` vs db `seqId`, offsite порт `443`, print SSRF, Android debug `network_security_config.xml`/`file_paths.xml`; открыт флак `batch425 #6` Win32 Job Object); `B443` (`58209cc9f0`: `ctViewerBridge` auth+Idemp).
> - **🔒 `F-05` `MainActivity.java` release TLS pinning (`B444`):** честно зафиксирован как **`BLOCKED (SDK)`** (release pinning не реализован; debug `network_security_config.xml` и `file_paths.xml` закрыты в `B444`).
> - **🔴 Открыто из `Audit25-RO` (`→ B450` WT):** `syncAdminRouteHandlers.ts:107-125` (`"quarantined"`), `syncStreamTransport.ts` + `syncEngine.ts` (`requiresFullSnapshot`), `syncConflictResolver.ts:413-453,567` (`extracted→implant`, `buildOdontogramVector` `+2h` clamp).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B437` `60bf0c3d8e` ✅ code, `B438` `26302e1b09` ✅, `B436` `7459eb43dd` ✅ + `Audit13`/`18`/`23`):*
> - **⚠️ КРИТИЧЕСКАЯ ФАКТ-КОРРЕКЦИЯ `H-61 DONE` (`Audit23 F-05`, перепроверено на диске!):** `android/app/src/main/java/ru/dente/crm/MainActivity.java:1-13` содержит только `registerPlugin(SecureStoragePlugin.class); super.onCreate(...)` — **Android release TLS pinning ОТСУТСТВУЕТ**, тогда как `android/app/src/main/res/xml/network_security_config.xml:17-24` запрещает user CAs в release (а `:27-31` допускает cleartext на `10.0.2.2` вне `<debug-overrides>`). Статус **`H-61 DONE`** требует ревизии / отдельной задачи (Hard Lock)!
> - **✅ Закрыто в `Wave44`:** **`B437` (`60bf0c3d8e`, `34` ф., `12/12 mut` — code/commit ✅, ждёт `4-State PNG` для `8` UI-ф.)** (`syncStreamTransport`, `syncClinicalHandlers`/`syncAdministrativeHandlers`); **`B438` (`26302e1b09`, `16/16 mut`)** (`STANDBY_STATE_CORRUPTED` fail-closed + `expectedFencingEpoch` + проверка лага, персист `"quarantined"` в `syncIdempotencyRecords`, `TENANT_ENTITY_ID_COLLISION`; хвосты: `expectedFencingEpoch` в `warmStandbyRegisterRequestSchema` → **`B444`**, `syncAdminRouteHandlers.ts:112`, `requiresFullSnapshot` в `syncStreamTransport.ts`; сверить после `B439`: `hybLanPinTlsAndWarmStandby.test.ts` `401` на `clinicToken`); `B436` (`VoiceOfflineQueue` `wavBlob`/`pcmChunks` + fail-closed `orgId`).
> - **🔴 Открыто из `Audit13`/`18`/`23`:** `lanConnectionHelpers.ts:532` (`if (false && ...)` на 64-hex CA, `Audit13`); `branchCacheLeaseDaemon ↔ mixedVatContracts` (`.strict()` 100% `400` + ephemeral keypair + не проброшены env); `kktResponseParsers` (`frameLen+2` vs `len+3`, `0x85`, UTC QR); `lanMeshRoleSchema` без `"assistant"`; `warmLanStandby` `5` дефектов (`PRIMARY_FENCING_EPOCH=1`, `mtimeMs` vs `seqId`, silent overwrite); `lanMeshLifecycle:102` (шлёт токен на чужой UDP beacon IP) + `getLanMeshService` singleton + `pair/verify`/`auto-join/status` PIN/`meshToken`; `autoBackupVaultRunner` порт `4443` вместо `443`; `denteHwAgentServer` SSRF; `AndroidManifest`/`file_paths.xml`.
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit13`/`23`):** `lanCaRoutes` crypto/XML, `warmLanStandbyRoutes`, `lanMeshDiscoveryAndAutoJoinRoutes`, `ipcSchemas`/`ipcHandlers` 64-hex, `SecureStoragePlugin.java`, `allowBackup="false"`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B423` `e0849a7426` ✅, `B425` `6d5187e039` ✅, `B432` `9abc0bebd2` ✅, `B433` `7d9972d529` ✅ + `Audit09-Full-RO` `93.1 KB`):**
> - **✅ Закрыто в `Wave43` (поверх `Wave42`):** `B425` (`14/14 mut`: экранирование XML/INI/CLI/symlink/`exePath` в `imagingExchangeProtocols.cjs`, проверка Ed25519 в `branchCacheLeaseDaemon.cjs` с **`DENTE_LEASE_SIGNING_PUBLIC_KEY_PEM`** в `electron/main.cjs` и `ipcHandlers.cjs`, AES-256-GCM `DENTECV1` кэш в `branchCacheNodeDaemon.cjs`, X.509 `keyUsage`+`EKU` в `lanTlsAndDiscovery.cjs`, реальный Win32 Job Object sidecar в `processJobObjectGuard.cjs`, строгие IPC-схемы + 64-hex CA fingerprint, отказ на неизвестном KKT-протоколе); `B423` (`10/10 mut`: SemVer updater guard, `DenteSecureStorage` multi-org wipe в `offlineStorageBridge.ts`, `flushSync` отзыва); **`B433` (`7d9972d529`, `13/13 mut`: `lanConnectionHelpers.ts` 64-hex `caFingerprintSha256` перед IPC, URL+redirect error в `autoBackupVaultRunner.cjs`, org scope в тесте `SyncNetworkWatcher`)**.
> - **🔴 Открыто из `Audit09-Full-RO` (`B435–B437` в работе, `НЕ DONE`):** **`win32DesktopWorker.cjs:295-330`** (кэш `.ps1` по `size` вместо SHA-256 при `-ExecutionPolicy Bypass`); **`processExecutionTools.ts:68-73` + `securityConstants.ts:72-98`** (`shell: true` поверх denylist); **`lanMeshReplicationService.ts:109,125,349,378,409` + `idbMutationCrud.ts:672-739`** (`clearSyncedOfflineMutations()` без `orgId` + отправка Bearer-токена пиру без проверки `orgId`, RAM vector clock); **`offlineQueueNetworkSync.ts:122,124,176,224` + `audioStreamTransport.ts:591`** (**потеря `wavBlob`/`pcmChunks`**, относительные URL на Electron/Android); `sttCatalog.cjs:19` (`PENDING_RELEASE_SHA256`); `capacitor.config.json:6-16,40-58` vs `capacitor.plugins.json:1-38`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = aad1a8953b`, `DocsSync-Wave42` — `B422` `d3b10d678a` ✅, `B426` `aad1a8953b` ✅, `B406` `036636fcd5` ✅ + `Audit11`):*
> - **✅ `d3b10d678a` (`B422`, `20/20 mut`) · `aad1a8953b` (`B426`, `12/12 mut`):** закрыт P0-пакет `Audit11` — `SecureStoragePlugin.java:39` (`getContext()`), `network_security_config.xml`, `sb_pilot STALE_FILE_LOCKED`, обязательная Ed25519-подпись updater и anti-downgrade, `denteHwAgentServer.cjs` (`95s`, узкий origin, KKT SSRF/Zod), UX `.7z`/`.rar` в `ctViewer`.
> - **✅ `036636fcd5` (`B406`, `13/13 mut`):** fail-closed `organizationId` и полный межарендаторный вайп IDB/голоса.
> - **🔴 Остаток `Audit11` P1/P2:** `processJobObjectGuard.cjs:18,57,248-261` (нет реальных вызовов Win32 Job Object); `branchCacheLeaseDaemon.cjs:163,234-243` (не проверяет Ed25519); `branchCacheNodeDaemon.cjs:190-219` (PHI JSON на диске); `offlineStorageBridge.ts:69-88,167-218` (`Preferences` и неполный logout wipe по `orgId`); `imagingExchangeProtocols.cjs:154-189,228-252,326-336,365-372,644-720,890-905` (Planmeca XML/INI/symlink/CLI/`exePath`); `lanTlsAndDiscovery.cjs:190-218` (`keyUsage`/`EKU`); `main.cjs:1032-1040` (`window-all-closed` race); `ipcHandlers.cjs:984-995` (nullable CA fingerprint); `workstationIdentityBridge.cjs:287-301`; `ipcSchemas.cjs:389-401`; `autoBackupVaultRunner.cjs:717-760`; `osControlBridge.cjs:27-34`; `kktHardwareDriver.cjs:519-525,650`; `ctViewerBridge.cjs:593-608` (нет `.7z`/`.rar`); `AndroidManifest.xml:70-75`, `file_paths.xml:1-6`, `build.gradle:19-23`.
>
> **Статус:** `📐 HYDROGEN-READY SPECIFICATION` | **Предыдущая дата среза:** `2026-12-30` (**`HEAD = 9664fc8c80`**; **`d09fcf79e3` (`Batch104+105`, `20/21 mut`):** SSOT **`buildMediaVaultDeltaUrl`** + `deltaLimit` в `electron/src/warmStandbySyncDaemon.cjs` [`GET /api/backup/media-vault/delta`, `4x→3x`]; **`6371a71c6f` (`Batch101`, `12/12 mut`):** fail-closed **`MissingMeshLeaseSecretError`** в `leaseSecurity.ts`/`lanMeshOrchestrator.ts` — **требуется `DENTE_MESH_SECRET` propagation across LAN** и пересборка stale `packages/shared/dist/`!; **`b9db03cc9b` (`Batch78`, `24` ф., `+942/-89`, `8/8 mut`):** **Warm Standby `hasMore` пагинация** в `warmStandbySyncDaemon.cjs`, **сериализованная очередь сканирования TWAIN/WIA IPC** в `twainWiaScannerBridge.cjs` (`ipcHandlers.cjs`, `ipcSchemas.cjs`, `main.cjs`, `preload.cjs`), общий **`apps/web/src/lib/abortError.ts`** в `8` web-вызывающих [`useCtSelector`, `useCbctTunerData`, `useRecallHubState`, `useMigrationHistoryState`, `useClinicalTasksFetch`, `EmkPerioSection`, `useRecentPatients`, `pediatricApi`]; **`5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`):** **`electron/src/imagingFilenameParser.cjs`** (`650L`, **`35/35` CJS parity** против `@dental/shared`, подключён в `ctDownloadsScanner.cjs` и `package-desktop.mjs`). *Хвосты:* `DicomHotFolderPanel.tsx` уже **удалён (`3ace3ec242` `B100`)**, `constants.ts` оставлен для `DicomServerConfigPanel`. **Ранее `HEAD = 720592d4ef`:** **`a7f7e7bedf` (`Batch63`, `8` ф., `+680/-66`, `7/7 mut KILLED`, `check:route-callers EXIT 0`):** общие **`BACKUP_*` константы**, харденинг `/api/backup/media-vault/delta` и `/chunks` (`backupSnapshotRoutes.ts`, `warmLanStandbyDaemon.cjs`, `warmStandbySyncDaemon.cjs`, тест `warmStandbySnapshotProducer 6/6`). **Ранее `2026-12-29 21:00Z` (`HEAD = 2d89e376a4`):** **`2d89e376a4` (`Batch32`, `19` ф., `+969/-120`, `118/118 ×2`, `10/10 mut`):** **`ROT-ELEC-IPC-SENDER` ✅ FIXED (P0)** — `requireTrustedSender = true` по умолчанию (`electron/src/ipcValidation.cjs:173`) на **87/88 `dente:*` + 5/5 `stt:*`** [единственное исключение `false` — splash `dente:get-startup-progress` в `electron/src/ipcHandlers.cjs:474`], `assertTrustedIpcSender` `mainFrame`, SSRF/credentials гарды для `clinicServerUrl`, `run-vault-backup`, `trigger-ai-manifest-sync`, `branch-lease-*`, `warm-standby-sync-now`, `KNOWN_CT_VIEWER_CANDIDATES` + `lstatSync` в `electron/src/ctViewerBridge.cjs`. **Оставшиеся `6` хвостов `Batch32`:** (1) `dente:list-vault-backups` [`ipcHandlers.cjs:561`, `ipcSchemas.cjs:332` — containment в `userData/backups` + убрать `.passthrough()`]; (2) `dente:migration-probe-connection` [`ipcHandlers.cjs:680`, `ipcSchemas.cjs:383` — `baseUrl` 1C OData, `filePath` containment]; (3) `dente:launch-cli-bridge` [`ipcHandlers.cjs:283`, `ipcSchemas.cjs:156` — allowlist `exePath`]; (4) `dente:warm-standby-sync-now/promote` [`ipcHandlers.cjs:1002,1008`, `ipcSchemas.cjs:585,594` — `.passthrough()` + `redirect: "error"`]; (5) `triggerOffsiteBackupAndDeltaPush` [`autoBackupVaultRunner.cjs:640` — нет вызова `isLoopbackOrPrivateUrl`]; (6) `electron/src/stt/index.cjs:27-43` [`V3`, при подключении передать `getMainWindow` + `getAllowedOrigins`]. **Ранее `c178900ea1` (`Batch28`, `7` ф., `+1377/-39`, `23/23+39/39 ×2`, `9/9 mut`):** подключены `DesktopResilienceSection.tsx ↔ updatesBridge.ts ↔ electron/main.cjs before-quit` [`autoInstallOnAppQuit=false`, `Win32 1223`, `re-entrancy`], splash `window.denteDesktopNative` + фильтр credentials в `getAllowedAppOrigins()` — *хвост:* дрейф типов `getStartupProgress` [`progressPercent/messageRu` vs `progress/message`]; **`ff6e28ac00` (`Batch26`, `9` ф., `35/35 ×2`, `8/8 mut`):** `3` IPC-канала `update-prefs` с `requireTrustedSender: true`; **ранее `HEAD = da0bf17d77`:** **`d48ea49c9b` `Oraxis P0 + W4b`:** в [`electron/src/windowLifecycleAndUpdater.cjs:208-235,251-255,310-348,599-603`](file:///C:/Clinic_MVP/dental-crm/electron/src/windowLifecycleAndUpdater.cjs) добавлены **`skipVersion`**, **`installOnQuit`**, перехват **`Win32 1223`** `ERROR_CANCELLED` и человекочитаемый перевод ошибок TLS/системных часов + `diagnosticsAndWebglGuard.test.mjs`; **`0407f7f18a` `08AA-W6/W7/W8`:** `downloadUpdateArtifactWithResume` [строгий HTTPS, HTTP `Range` `206`/`416`/`Content-Range`/`ETag`/`If-Range`, потоковый SHA-256 + Ed25519 до `rename`], `!isLowSpec` guard на GPU-флагах [`--disable-gpu-process-crash-limit` осознанно выключен — работает `gpu-crash-state.json`!], `slowFirstLaunchNotice >= 5s`; **инфра-закон хоста:** dev-API строго `DENTE_BACKUP_MODE=off` + `DENTE_LOW_SPEC=1` против `161 GB` чтений `backupRetentionWorker`; `9682e8801c`: fail-closed `idbClinicDashboard` + `NotificationBell` через `resolveClinicWsUrl`; ранее **`HEAD = 53503f2cf8`**, Batch 11: **`263b1bab8b`** — **✅ X.690 `derInt` + `serial > 0`** в [`installer/shared/lan-tls-bootstrap.mjs`](file:///C:/Clinic_MVP/dental-crm/installer/shared/lan-tls-bootstrap.mjs) и [`installer/windows/lan-tls-bootstrap.mjs`](file:///C:/Clinic_MVP/dental-crm/installer/windows/lan-tls-bootstrap.mjs) (`1000× X509`); **`c0522137a6`** — поведенческий parity-тест `shared ↔ windows` `derInt` в [`installer/tests/crossOsInstallerParity08V.test.ts`](file:///C:/Clinic_MVP/dental-crm/installer/tests/crossOsInstallerParity08V.test.ts) (`+90L`); *ограничение упаковки:* [`installer/windows/DenteSetup.iss:97`](file:///C:/Clinic_MVP/dental-crm/installer/windows/DenteSetup.iss#L97) копирует `lan-tls-bootstrap.mjs` standalone в `{app}\scripts`; *открыто (в работе `ac0df818`):* `installer/windows/lan-tls-bootstrap.mjs:310,328,376`; Batch 10: **`f2ae5688cf` + `5d421a8460` + `dc964d0838` + `7fe9bc791b`** — **SSOT `writeBufferDurableSync` (`EBUSY` retry, `0o600`, `lstatSync`)** внедрён в **11** писателях Electron [`desktopSecretVault`, `aiSecretsAndConnectivityBridge`, `lanTlsAndDiscovery`, `supervisorRuntimeHelpers`, `workstationIdentityBridge`, `zeroBrickFleetGuard` + `journalRing`, `imagingExchangeProtocols`, `pg18ProcessManager`, `printerAndSerialBridge` и др.] + `desktopLogger lstatSync` + `ctViewerBridge` symlink guard + `ipcValidation 85/90`, `193/193` elec; **X.690 `derInt` + `serial > 0`** в [`lanTlsAndDiscovery.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/lanTlsAndDiscovery.cjs) — **`0/1000` стресс**; ранее **`HEAD = 16f39c65ab`**, **`c239ea05d6`:** сняты `x-organization-id` схемы в `lanMeshDiscoveryAndAutoJoinRoutes.ts` и `lanMeshSyncRoutes.ts` + `xOrgHeaderSpoofGuard.test.ts`; **`7ad467bd2f`:** очищены `sanpin_kraft`/бренды в `packages/shared/src/hardware/{scannerProtocol,labelPrinterGenerator,hardwareTypes}.ts`, `HardwareScannerSection`, `ScannerResultCard`, `hardwareBridgeMultiPlatform.test.ts`; ранее **`HEAD = e6d81b4b5b`**, **100% 1:1 паритет Electron IPC**, **`27eb2e02c4`: `90` handlers, `98/98` preload** — добавлены opt-in `dente:start-auto-hardware-watchers` и `dente:stop-auto-hardware-watchers` в `ipcSchemas.cjs`/`.strict()`, `ipcHandlers.cjs`, `preload.cjs`, `main.cjs` + мост `desktopHardwareWatchBridge.ts` в `clinicEventBusBridge.ts`, `0` дублей; ранее `aed570b1` W13: `88`/`96`; **`51704ab856` (`e0b1505e`): санитизация ошибок `ipcValidation.cjs` (`sanitizeUnexpectedIpcError` + `scrubSupportText().slice(0, 300)` + regex кода ошибки) и `desktop:new-appointment` в `clinicEventBusBridge.ts`**; **`addd782fdb`: `yauzl`/`yazl` объявлены в `electron/package.json`**, `0` `"Кассир"`/`ФН`/`fake-CA` в `mcpFiscalHandlers.ts` и `kktModules/*`; аудит `5` оставшихся `desktop:*` событий закрыт: `2` подключены в `clinicEventBusBridge.ts` — `desktop:media-synced` → `radiology:xray-updated` + `odontogram:photo-captured` и `desktop:fcm-wake-up` → `schedule:refresh`; `3` оставлены без заглушек как внутренние broadcast-хуки — `desktop:shortcut` (`useDesktopShortcuts.ts:111`), `desktop:procedural-audio-played` (`clinicalProceduralAudio.ts:182`), `desktop:emergency-flush` (`idbAutosaveManager.ts:297`); **`5dee8b63` W11 ✅ `electron/bin/dente-migrate.cjs` + `build-dente-migrate.mjs`, `DENTEMIG` отдельно от `DENTEVL2`, `5/5+10/10 ×2`**) | **Ветка:** `main`
> **Связанные документы:**
> - [`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md) (`§1`, `§2`, `§6`, `§6.1` `HYB-GAP-1..6`)
> - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)
> - [`08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md)
> - [`MOBILE_DESIGN_APPLE_HIG.md`](file:///C:/Clinic_MVP/dental-crm/.agents/MOBILE_DESIGN_APPLE_HIG.md)

---

## 0. Карта реализованных узлов (`HEAD`) vs целевой Zero-IT контур

В ходе закрытия `HYB-GAP-3` и `HYB-GAP-4` в слое `electron/src/**` и `apps/web/src/**` уже зафиксированы следующие боевые контракты:

| Узел | Реализованный файл и контракт | Что гарантирует в проде |
|---|---|---|
| **Изоляция 4 ролей + Pre-Login Шаг 0** | [`workstationIdentityBridge.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/workstationIdentityBridge.cjs), [`supervisorRuntimeHelpers.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/supervisorRuntimeHelpers.cjs), [`managedProcessLifecycle.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/managedProcessLifecycle.cjs), [`embeddedServerSupervisor.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/embeddedServerSupervisor.cjs) | Чистый первый старт (`nodeRole === null`) возвращает `needsTopologySetup: true` и не запускает PG18/API; тонкие роли (`client_workstation`, `cloud_saas`, `warm_standby`) аппаратно заблокированы от старта PG18/Fastify (`0` МБ лишней RAM) и поднимают только `dente-hw-agent` (`127.0.0.1:4190`); `server_host` прибивает PG18 строго к `127.0.0.1:5432` и поднимает LAN-шлюз на HTTPS `:4443`. |
| **LAN HTTPS `:4443`, Auto-SAN Root CA & `.mobileconfig`** | [`lanTlsAndDiscovery.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/lanTlsAndDiscovery.cjs), [`lanBeaconDesktopBridge.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/lanBeaconDesktopBridge.cjs), [`denteHwAgentServer.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/denteHwAgentServer.cjs) | Генерация ECDSA P-256 `Local Root CA` + Auto-SAN Leaf (`*.<clinicHex>.lan.dentecrm.ru`, `server.<clinicHex>.lan.dentecrm.ru`, `dente.local`, текущие RFC1918 IP) без `openssl.exe`; перевыпуск Leaf при смене DHCP без ротации Root CA; `.mobileconfig` для iPad/iPhone; CORS allowlist на `https://dente.local:4443` и `https://*.lan.dentecrm.ru:4443`. |
| **Warm LAN Standby (ПК-2)** | [`warmStandbySyncDaemon.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/warmStandbySyncDaemon.cjs) | Периодический фоновый pull `DENTETB2` + `DENTEMV1` раз в 15–30 мин с ограничением диска `<= 15 MB/s` (`TokenBucketThrottleTransform`), приоритетным арбитражем (`ElectronResourceLeaseArbitrator`), SHA-256 проверкой до атомарного rename и `promoteToMainHost` с `fencingEpoch += 1`. |
| **Branch Offline Lease (`0334`)** | [`branchCacheLeaseDaemon.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/branchCacheLeaseDaemon.cjs) | Фоновый `POST /api/sync/branch-lease/refresh`, локальное хранение подписанной квоты с `expires_at`, строгая изоляция по `sourceLegalInn` (Cross-INN 54-ФЗ Shield), идемпотентный `consumeOfflineEscrow` и автоматический `POST /api/sync/branch-lease/settle` при восстановлении WAN. |
| **Мобильный / PWA / Capacitor офлайн** | [`pwaServiceWorkerManager.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/omniPlatform/pwaServiceWorkerManager.ts), [`environmentDetector.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/omniPlatform/environmentDetector.ts), [`offlineStorageBridge.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/native/mobile/offlineStorageBridge.ts), [`patientOfflineStorage.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pwa/patientOfflineStorage.ts), [`components/network/*`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/network/LanQrConnectionModal.tsx) | Разделение стратегий кэша SW (`resolveSwCacheStrategy`), `navigator.storage.persist()` + детектор iOS Safari 7-day ITP + экспорт черновиков, детерминированный `detectClinicNetworkMode` (`lan_wifi <-> cloud_wan <-> offline`), `Capacitor Preferences` для черновиков APK и единый UI Kit в `LanQrConnectionModal` / `LanClientJoinWizard` со ссылками на Root CA / `.mobileconfig`. |

---

## 1. Чертёж Windows `.exe` Zero-IT инсталлятора и службы

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ WINDOWS HOST (Windows 10/11 x64, 4 GB RAM, 5400 RPM HDD — "Tier 0 Potato")  │
├─────────────────────────────────────────────────────────────────────────────┤
│ 1. Binaries (Read-Only): C:\Program Files\DenteCRM\                         │
│    ├─ electron\ (DENTE.exe + resources\{pg18, api, web/dist, shared})       │
│    └─ service\DenteClinicServerSvc.exe (WinSW v3 x64, LocalSystem, Auto)    │
│                                                                             │
│ 2. Persistent Clinic Data: C:\ProgramData\DenteCRM\ (или userData)          │
│    ├─ workstation.json (nodeRole, fencingEpoch, clinicHexId, lowSpecOverride)│
│    ├─ runtime.json (engine, loopbackPort, clinicServerUrl)                  │
│    ├─ lan-tls\ (ca-cert.pem, ca-key.pem, leaf-cert.pem, leaf-key.pem)       │
│    ├─ pgdata\ (PG18 cluster + dente-hdd.conf, ТОЛЬКО 127.0.0.1:5432!)       │
│    ├─ warm-standby\ (latest.dentetb2, state.json, media-vault/*.dentemv1)   │
│    ├─ branch-lease\ (lease-state.json для филиальных branch_cache узлов)    │
│    └─ vault\ (DPAPI sealed secrets: pgPassword, org-dek-v1, AI keys)        │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 1.1. Windows Firewall и сетевые порты (обязательный инвариант `server_host`)

Скрипт инсталлятора и встроенная самодиагностика (`Setup-DenteLanNetwork.ps1` / `selfHealingEngine.cjs`) **строго соблюдают границу периметра**:

1. **Перевод активного физического сетевого профиля клиники из `Public` в `Private`:**
   - Выполняется только для активных не-виртуальных адаптеров (`Ethernet` / `Wi-Fi`), исключая Hyper-V, WSL, Docker, ZeroTier, Tailscale, WireGuard.
   - Без перевода профиля из `Public` в `Private` Windows Firewall блокирует входящие LAN-подключения даже при созданных правилах.
2. **Разрешённые входящие правила (СТРОГО `Profile = Private`):**
   - `TCP 4443` — единый LAN HTTPS/WSS шлюз Fastify (`DENTE Clinic LAN HTTPS`).
   - `UDP 4101` — DENTE LAN Beacon (`probeLanServersViaUdp`).
   - `UDP 5353` — mDNS (`_dente._tcp.local`, `dente.local`).
   - `TCP 11112` — опциональный DICOM SCP приёмник снимков (`DicomScpReceiver`), включается только при активном рентген-мосте.
3. **Запрещённые порты (0 правил, принудительный бинд `127.0.0.1`):**
   - **PG18 `TCP 5432` (или `5438`) НИКОГДА не открывается в Windows Firewall** и в `managedProcessLifecycle.cjs` / `pg18ProcessManager.cjs` всегда принудительно привязан к `listen_addresses = '127.0.0.1'`.
   - **`dente-hw-agent` `TCP 4190` всегда привязан к `127.0.0.1`** и проверяет заголовок `Origin` (`127.0.0.1`, `localhost`, `https://dente.local:4443`, `https://*.dentecrm.ru`) + `X-Dente-Agent-Token`.
4. **Конфликт порта 5432 (если на ПК уже стоит 1С / сторонний PostgreSQL):**
   - `db-preflight.ps1` и `pg18ProcessManager.cjs` проверяют занятость `127.0.0.1:5432` до запуска; при конфликте с чужим процессом локальный PG18 переводится на порт **`5438`** без ручного вмешательства сисадмина.

### 1.2. Исключения Windows Defender (и антивирусов РФ)

Без исключений Windows Defender проверяет каждый `fsync` файла WAL и бэкапа, снижая производительность PG18 на HDD 5400 RPM в 4–8 раз:
- Автоматическое добавление (при запуске инсталлятора с правами администратора, идемпотентно через `Add-MpPreference`):
  - Пути (`ExclusionPath`): `%ProgramData%\DenteCRM\pgdata`, `%ProgramData%\DenteCRM\media-vault`, `%ProgramData%\DenteCRM\warm-standby`, `%ProgramData%\DenteCRM\backups`, папка временных распаковок КЛКТ.
  - Процессы (`ExclusionProcess`): `postgres.exe`, `pg_ctl.exe`, `pg_dump.exe`, `pg_restore.exe`, `DENTE Dental CRM.exe`, `DenteClinicServerSvc.exe`.
- Для **Kaspersky Endpoint Security / Dr.Web** (где WMI Defender недоступен): инсталлятор/UI диагностики выводит точную 3-строчную памятку исключений папок `pgdata` и `media-vault` без дев-жаргона.

### 1.3. Системная служба `DenteClinicServerSvc` (автостарт до логина в Session 0)

На Главном ПК клиники (`nodeRole === "server_host"`) база и LAN API **не имеют права падать**, если регистратор нажал `Win+L` или перезагрузил компьютер после обновления Windows:
- Обёртка **WinSW v3.0 x64** (`DenteClinicServerSvc.xml`) регистрируется как `Automatic (Delayed Start = false)`, учётная запись `LocalSystem` (или выделенный сервисный аккаунт с правом записи в `%ProgramData%\DenteCRM`).
- **Жизненный цикл UI vs Службы:** при запуске десктопного окна `DENTE.exe` на `server_host` супервизор (`ensureManagedPostgresStarted` / `ensureManagedApiStarted`) видит уже поднятый сервис через `probePostgresTcpSocket` / `probeApiHealth` (`external: true`) и подключается как клиент без запуска второго дубля PG18.
- При закрытии окна `DENTE.exe` крестиком служба `DenteClinicServerSvc` **продолжает работать**, чтобы врачи в соседних кабинетах и на планшетах не потеряли связь.

### 1.4. `ProcessJobObjectGuard`, профиль `Tier 0 Potato` (4 ГБ RAM + HDD 5400 RPM) и защита от потери питания

1. **Защита от зомби-процессов (`processJobObjectGuard.cjs`):**
   - Все дочерние процессы (`postgres.exe`, `dente-api`, локальный STT `sherpa-onnx`, внешние CLI-мосты КТ) запускаются строго с `windowsHide: true`, `shell: false` (жёсткий `SECURITY_BAN_SHELL_TRUE`) и флагом `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`.
   - При старте вызывается `cleanupStalePidFiles()`, удаляющий осиротевшие `.pid`-файлы после аварийного обесточивания.
2. **Аппаратные профили памяти (`resourceLeaseArbitrator.cjs`):**
   - **`potato` (`<= 4.5 ГБ RAM`):**
     - `apiMaxOldSpaceMb = 640`, `DENTE_LOW_SPEC_MODE = "1"`, `pg.poolMax = 5`, `resourcePoolBudgetMb = 448`.
     - PG18 `dente-hdd.conf`: `shared_buffers = 128MB`, `max_connections = 15`, `work_mem = 2MB`, `maintenance_work_mem = 32MB`, `effective_cache_size = 512MB`, `wal_buffers = 4MB`, `random_page_cost = 4.0`, `synchronous_commit = on`.
   - **`standard` (`4.5–10 ГБ RAM`):** `apiMaxOldSpaceMb = 1024`, `shared_buffers = 256MB`, `max_connections = 25`, `poolMax = 8`.
   - **`pro` (`> 10 ГБ RAM`):** `apiMaxOldSpaceMb = 1536`, `shared_buffers = 256MB`, `max_connections = 25`, `poolMax = 10`.
3. **Иерархия приоритетов на 4 ГБ ПК (`ElectronResourceLeaseArbitrator`):**
   - `Priority 0`: `kkt_fiscal` (касса 54-ФЗ — никогда не вытесняется).
   - `Priority 1`: `api_pg18` (256 МБ бюджет).
   - `Priority 2`: `stt_on_device`, `ai_vision`.
   - `Priority 3`: `cbct_slicer`, `backup_vault`, `media_backfill` (включая `WarmStandbySyncDaemon`!).
   - При открытии кассы/КЛКТ или падении свободной RAM ОС `< 400 MiB` (`evaluateOsMemoryPressure`) все фоновые потоки `Priority 3` немедленно получают `onEvict` -> `AbortController.abort()` и освобождают RAM/IOPS за `< 200 мс`.
   - Вся фоновая запись файлов (`WarmStandbySyncDaemon`, `autoBackupVaultRunner`) ограничена `TokenBucketThrottleTransform` (`<= 15 MB/s`), чтобы не душить 5400 RPM HDD во время `fsync` транзакций PG18.
4. **Crash Recovery при выключении электричества:**
   - **PG18 Crash Recovery:** при запуске проверяется `postmaster.pid`; если указанный PID мёртв или принадлежит другому образу, lock-файл удаляется, после чего `pg_ctl start` штатно проигрывает WAL-журнал (`synchronous_commit = on` гарантирует сохранность всех закоммиченных чеков и дневников).
   - **Атомарность конфигов (`writeJsonDurableSync`):** запись в `.tmp-<pid>` → `fsync()` → `close()` → `rename()`. Нулевых (`0-byte`) файлов `workstation.json`, `boot-slot-state.json`, `warm-standby/state.json`, `branch-lease/lease-state.json` после сбоя питания не бывает.
   - **Zero-Brick A/B слоты (`zeroBrickFleetGuard.cjs`):** обновление `.exe` идёт строго после `evaluateUpdateSafetyGate` (диск `>= max(2 GiB, 3 * pgdataSizeBytes)`, 0 активных фискальных саг и печати ККТ), с `runShadowPreMigrationDryRun` до боевой БД и автоматическим откатом + карантином версии при провале `/api/health/ready`.
   - **Факт-сверка обновляемости (`2026-12-27`, `Scout 76c9f4d8`, `ROT-UPD-001/002/005`, `U1 ✅ 895d97c896`):** (1) `electron/electron-builder.json` теперь включает `updater/**/*.cjs`, `bin/dente-migrate.cjs`, `publish: generic` (`https://updates.dentecrm.ru/desktop/`), `nsis.differentialPackage: true` и `win.verifyUpdateCodeSignature: true` (в CI потребуется `win.publisherName` + `-c.win.verifyUpdateCodeSignature=false` для неподписанных dev-сборок; sandboxed `preload.cjs` получает `--dente-app-version=` из `main.cjs`); (2) в Desktop 3 конкурирующих автомата (`active_slot.json`, `boot-slot-state.json`, `update-in-progress.flag`) и двойной бэкап (`cp pgdata` + `.dt2`) → слить в единый `active_slot.json` + внешний `<3 МБ` `DenteLauncher` (**`U4`**); (3) `DenteSetup.iss` переведён на CSPRNG (7 уникальных секретов + `icacls` + `dentecrm.ru`; *хвост U1b:* `"dental"` дефолты в `db-preflight.{ps1,sh}` и `service-bootstrap-core.mjs`); (4) `server_host` обязан стать **LAN Update Mirror** (`/api/updates/mirror/*`), а `Warm Standby` обновляется строго *после* подтверждённого `/api/health/ready` на `server_host` (подробнее — [`08V §7`](./08V_CLINIC_DEPLOYMENT_TOPOLOGY_UX_MIGRATION_AND_HEALTH_SPEC.md)).

---

## 2. Чертёж LAN-сети клиники (`HTTPS :4443`, Trust Store и `dente-hw-agent`)

```mermaid
sequenceDiagram
    participant Host as Главный ПК (server_host :4443)
    participant ClientWin as Кабинет Windows (.exe / Chrome)
    participant ClientIpad as Планшет iPad (Safari PWA)
    participant ClientApk as Планшет Android (.apk)

    Host->>Host: ensureClinicLanTlsFiles(): Local Root CA + Auto-SAN Leaf
    Note over Host: SAN: *.hex.lan.dentecrm.ru, dente.local, RFC1918 IPs
    ClientWin->>Host: UDP :4101 / mDNS _dente._tcp -> 6-зн. PIN
    Host-->>ClientWin: clinicToken + caCertPem + caFingerprintSha256
    ClientWin->>ClientWin: certutil / Import-Certificate -> Cert:\LocalMachine\Root
    ClientIpad->>Host: Сканирует QR / скачивает /api/network/lan-ca.mobileconfig
    ClientIpad->>ClientIpad: Настройки -> Профиль загружен -> Доверие корневому сертификату
    ClientApk->>Host: Android APK читает caCertPem / Network Security Config
    Note over ClientWin,ClientApk: Стабильный HTTPS Origin https://dente.local:4443 -> WebSocket WSS + getUserMedia() + IndexedDB без сброса!
```

### 2.1. Доверие Local Root CA по платформам

1. **Windows (`.exe` / Chrome / Edge):**
   - `lanTlsAndDiscovery.cjs` генерирует `DENTE Clinic Local Root CA` один раз в `lan-tls/ca-cert.pem` (срок 10 лет) и хранит в защищённой директории.
   - На клиентском Windows-ПК при первом вводе 6-значного PIN инсталлятор или однократный UAC-помощник импортирует `ca-cert.pem` в системное хранилище **`Cert:\LocalMachine\Root`** (либо `Cert:\CurrentUser\Root` без UAC, если пользователь без прав локального администратора):
     ```powershell
     Import-Certificate -FilePath "$env:ProgramData\DenteCRM\lan-ca.crt" -CertStoreLocation "Cert:\CurrentUser\Root"
     ```
   - При смене DHCP IP роутером на Главном ПК `ensureClinicLanTlsFiles()` за `< 50 мс` перевыпускает только `leaf-cert.pem` с новым IP в `SubjectAltName`, **не меняя Root CA** → ни один клиентский браузер и планшет не теряет доверие.
2. **Apple iPadOS / iOS Safari PWA:**
   - Прямой эндпоинт отдаёт профиль **`generateIosMobileConfigProfile()`** (`Content-Type: application/x-apple-aspen-config`, расширение `.mobileconfig`), встроенный в кнопку *«Профиль для iPad / iPhone»* в [`LanConnectionActions.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/network/lanQrModal/LanConnectionActions.tsx).
   - Простая 3-шаговая памятка для медсестры/врача (0 дев-терминов): (1) Нажать *«Профиль для iPad»* → «Разрешить»; (2) Настройки → «Профиль загружен» → Установить; (3) Настройки → Основные → Об этом устройстве → Доверие сертификатам → включить переключатель для клиники.
   - После этого `https://dente.local:4443` открывается с зелёным замком, работают **голосовая диктовка `getUserMedia()`**, Service Worker и постоянный `IndexedDB`.
3. **Android Capacitor APK (`network_security_config.xml`):**
   - В [`android/app/src/main/res/xml/network_security_config.xml`](file:///C:/Clinic_MVP/dental-crm/android/app/src/main/res/xml/network_security_config.xml) для внешнего трафика `cleartextTrafficPermitted="false"`.
   - Требуется добавить `<certificates src="user" />` в `<base-config>` (или в `<domain-config>` для `dente.local` и `lan.dentecrm.ru`), чтобы Android >= 7 доверял установленному пользователем сертификату клиники (`ca-cert.pem`), а также проверять `caFingerprintSha256` на уровне пиннинга при спаривании через PIN.

### 2.2. Локальный аппаратный агент `dente-hw-agent` (`127.0.0.1:4190`) на клиентском ПК

На компьютере в кабинете врача (`nodeRole === "client_workstation"`) при запуске Electron `.exe` (или лёгкого фонового агента при работе из браузера Chrome/Edge):
- **PG18 и Fastify API НЕ запускаются (`0` МБ RAM, `0` дисковых конфликтов).**
- Поднимается только [`denteHwAgentServer.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/denteHwAgentServer.cjs) (`~25 МБ RAM`) на `127.0.0.1:4190`.
- Обеспечивает работу локального USB-оборудования этого кабинета прямо из браузера, открытого на `https://dente.local:4443`:
  - `/api/hw/devices` — список локальных принтеров, COM-портов (сканеры МДЛП/ККТ), TWAIN/WIA визиографов;
  - `/api/hw/print-escpos`, `/api/hw/print-label`, `/api/hw/pos`, `/api/hw/kkt` — локальная печать/терминал/ККТ;
  - `/api/hw/second-display` — управление вторым экраном пациента в этом же кабинете.
- Безопасность: строгий bind `127.0.0.1`, обязательный `X-Dente-Agent-Token` на все запросы кроме `/health`, и `isAllowedOrigin()` с допуском `https://dente.local:4443` и `https://*.dentecrm.ru`.

---

## 3. Протокол `Warm LAN Standby` (ПК-2) и `Branch Cache Node` (`0334`)

### 3.1. `Warm LAN Standby` (резервный ПК локальной клиники)

1. **Штатный режим (`nodeRole === "warm_standby"`):**
   - Врач или второй администратор работает на ПК-2 как на обычном тонком клиенте (подключён к Главном ПК по `https://dente.local:4443`, локальный write-PG18 отключён).
   - `warmStandbySyncDaemon.cjs` каждые 15 минут запрашивает ресурс `backup_vault` (48 МБ, Priority 3) у `ElectronResourceLeaseArbitrator`:
     - если на ПК-2 запущен КЛКТ-просмотрщик или касса, цикл откладывается/прерывается через `AbortController` без тормозов UI;
     - поток `GET /api/backup/snapshot` (`DENTETB2`) и инкрементальные чанки `GET /api/backup/media-vault/delta?sinceSeq=...` (`DENTEMV1`) пишутся со скоростью `<= 15 MB/s` в `warm-standby/latest.dentetb2` через `.tmp -> fsync -> rename`.
     - перед коммитом состояния `state.json` проверяется заголовок `x-dente-snapshot-sha256` и минимальный размер заголовка `DENTETB2`.
2. **Аварийное переключение (`promoteToMainHost` за `< 90 сек`):**
   - При поломке Главного ПК администратор нажимает кнопку переключения на ПК-2.
   - `promoteToMainHost()`:
     1. Перечитывает и проверяет `SHA-256` локального файла `latest.dentetb2` (отказ `STANDBY_SNAPSHOT_CORRUPTED`, если файл повреждён).
     2. Увеличивает **`fencingEpoch += 1`** и переписывает `workstation.json` на `nodeRole: "server_host"`.
     3. Разворачивает `DENTETB2` в локальный `pgdata` и запускает локальный PG18 (`127.0.0.1:5432`) + LAN HTTPS `:4443`.
   - **Защита от Split-Brain (`checkFencingEpochConflict`):** если старый Главный ПК с `fencingEpoch = 1` позже включат в сеть и узел увидит у пира/релея `epoch = 2 > 1`, старый ПК автоматически уходит в `standby_reconcile` и не принимает записи от врачей.

### 3.2. `Branch Cache Node` (`nodeRole === "branch_cache"` + DDL `0334`)

1. **Онлайн-режим филиала:**
   - Локальный `branchCacheLeaseDaemon.cjs` каждые 5 минут (и сразу при восстановлении WAN через `onWanRecovered()`) вызывает `POST /api/sync/branch-lease/refresh` с `Idempotency-Key`.
   - Получает подписанный `0334` эскроу-лизинг (`leaseId`, `leaseEpoch`, `expiresAtIso <= 24h`, `signatureEd25519`, `escrowReserves[]`) и сохраняет атомарно в `branch-lease/lease-state.json`.
2. **Офлайн-режим при обрыве WAN в филиале:**
   - При оплате с общего сетевого/семейного депозита касса вызывает `consumeOfflineEscrow({ walletSourceType, walletId, sourceLegalInn, amountKopecks, clientMutationId })`.
   - Проверяется: (а) срок действия лизинга (`nowMs < expiresAtIso`); (б) **Cross-INN 54-ФЗ Shield** (`sourceLegalInn === lease.legalInn`); (в) остаток квоты (`reservedKopecks - spentOfflineKopecks >= amountKopecks`); (г) идемпотентность по `clientMutationId`.
   - Если квота исчерпана или лизинг истёк, **кнопка оплаты не блокируется (`8e`)**: чек спокойно проводится наличными, картой или СБП в локальный ФН ККТ (который хранит чеки до 30 дней без ОФД).
3. **Возврат WAN (`settlePendingOnReconnect`):**
   - `onWanRecovered()` сначала отправляет накопленные `pendingSettlements` в `POST /api/sync/branch-lease/settle`, очищает их только при `200 OK` (при `409` переводит статус в `overdraft_reconciliation` для сверки с HQ) и сразу обновляет квоту через `refreshLease()`.

---

## 4. Чертёж мобильной (`Android Capacitor` / `iOS Safari PWA`) и браузерной неубиваемости

### 4.1. Service Worker: разделение стратегий (0 белых экранов на `F5`, 0 кэшированных чеков)

Контракт реализован в [`resolveSwCacheStrategy()`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/omniPlatform/pwaServiceWorkerManager.ts):

| Класс запросов | Стратегия SW | Поведение при офлайне / `F5` |
|---|---|---|
| Навигация (`/`, `/mobile`, `/schedule`) | `precache_app_shell` | Мгновенная отдача кэшированного `index.html` из App Shell Cache — **0 белых экранов при `F5` в подвале или метро**. |
| Версионированные бандлы (`/assets/*.js`, `.css`, `.woff2`, `.svg`, `.webp`) | `cache_first_immutable_assets` | Мгновенный рендер UI и Wheeler SVG без сети. |
| Клиническое чтение (`GET /api/patients`, `/api/appointments`, `/api/services`) | `network_first_clinical_api` | В сети — свежий ответ PG18 + обновление кэша; при обрыве сети — последняя консистентная копия из `IndexedDB` с явной индикацией `Автономный режим`. |
| Деньги, авторизация, лизинг и мутации (`POST/PUT/PATCH/DELETE`, `/api/auth/*`, `/api/fiscal/*`, `/api/cash/*`, `/api/payments/*`, `/api/sync/branch-lease/*`) | `network_only_fiscal_and_auth` | **Никогда не кэшируются в SW CacheStorage.** Мутации без сети идут строго через `dente_clinic_outbox_v1` с `UUIDv7 Idempotency-Key`. |

### 4.2. Android Capacitor APK: хранение, фотопротокол и защита от выгрузки WebView

1. **Постоянное хранилище без потери черновиков при убийстве процесса Android:**
   - Все токены и клинические/приёмные черновики дублируются через [`offlineStorageBridge.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/native/mobile/offlineStorageBridge.ts) (`saveMobileOfflineDraft` / `loadMobileOfflineDraft` / `exportMobileOfflineDraftsJson`) в нативный **`@capacitor/preferences`** (Android `SharedPreferences`), а тяжёлые структуры — в единый `IndexedDB` Outbox (и целевой `@capacitor-community/sqlite` в APK-сборке).
2. **Офлайн-фотопротокол с камеры:**
   - В [`cameraScannerBridge.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/native/mobile/cameraScannerBridge.ts) снимок делается через `@capacitor/camera` во временный локальный файл (`Uri` / WebP сжатие на клиенте), привязывается к 12-слотовому протоколу (`DENTAL_PHOTO_PROTOCOL_12`) и ставится в очередь фоновой досылки чанками по **4 МБ** с `SHA-256` и `concurrency = 1` при восстановлении `LAN Wi-Fi` или `4G/Cloud`.
3. **Детерминированный роутер сети (`detectClinicNetworkMode`):**
   - В [`environmentDetector.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/omniPlatform/environmentDetector.ts) реализован ограниченный по таймауту (`300–5000 мс`) переход:
     1. Если `navigator.onLine === false` → мгновенно `offline`.
     2. Сначала проба `lanOrigin` (`https://dente.local:4443/api/health`, `< 1500 мс`) → `lan_wifi`.
     3. Если ПК клиники вне досягаемости → проба `cloudOrigin` → `cloud_wan`.
     4. Если оба не отвечают → `offline` без вечных спиннеров.

### 4.3. Apple iOS / iPadOS Safari PWA (защита от 7-day ITP и HIG)

1. **Защита от 7-дневного сброса Safari ITP (`requestPersistentStorageGuard`):**
   - На каждом старте вызывается `navigator.storage.persist()`; если обнаружен `iOS/iPadOS Safari` **не** в режиме `standalone` (`isIosSafariItpRisk === true`), UI показывает спокойное предупреждение с двумя действиями: *«Добавить на экран Домой»* (`A2hsPromptModal`) и *«Сохранить резервный файл черновиков»* (`exportOfflineDraftsSnapshot()` / `exportPatientOfflineBackupJson()`).
2. **Apple HIG вёрстка:**
   - Тач-цели `>= 44×44px` строго в `@media (max-width: 768px)` / `html.mobile-touch-shell` (без `@media (pointer: coarse)` на ПК), `BottomSheetSurface` (`rounded-t-[24px]`), `0px` горизонтального скролла.

### 4.4. Защита от двойных чеков и дублей записей

- **Идентификация:** каждая офлайн-операция получает клиентский **`UUIDv7`** (`Idempotency-Key`) до постановки в очередь.
- **Дедупликация двойного тапа:** [`idbBatchOperations.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/offline/storage/syncQueue/idbBatchOperations.ts) проверяет совпадение `(entityType, entityId, action, payloadHash)` в очереди `pending` до записи в `IndexedDB`.
- **Серверный замок:** PG18 проверяет `sync_idempotency_records` строго внутри той же транзакции, что и `payments`/`appointments`; для фискальных чеков действует Append-Only Ledger (`OVERPAYMENT_OFFLINE_DUPLICATE`, без LWW).

---

## 5. Пошаговые карточки для Гидрогенов (`H-59..H-62`)

| Карточка | Цель и точный скоуп файлов | Критерий приёмки (Definition of Done) |
|---|---|---|
| **H-59 ✅ DONE (`cac7f60f`)** | **Windows Zero-IT Installer & Service (`DenteClinicServerSvc` + Firewall + Defender)**<br>Скоуп: `installer/windows/DenteSetup.iss`, `installer/windows/Setup-DenteLanNetwork.ps1`, `installer/windows/DenteService.xml`, `installer/windows/db-preflight.ps1` | 1. Замена устаревших портов `4000/4100` в `Setup-DenteLanNetwork.ps1` и `DenteService.xml` на единый **HTTPS `:4443`** + `UDP :4101` + `UDP :5353` (`TCP 5432/5438` блокированы).<br>2. Автоматический импорт `ca-cert.pem` (`lan-tls-bootstrap.mjs` + `Import-DenteLocalRootCa`) в `Cert:\LocalMachine\Root` (или `CurrentUser\Root`) и `Add-MpPreference` исключения Defender.<br>3. `DenteClinicServerSvc` Session 0 без задержки + crash recovery watchdog (`13/13` 6Г-тестов + PS1 AST + XML PASS). |
| **H-60** | **Подключение Pre-Login Шага 0 и `Warm LAN Standby` / `Branch Cache` в UI Настроек и AuthHub**<br>Скоуп: `apps/web/src/features/settings-onboarding/onboarding/*`, `apps/web/src/components/settings/hardware/WorkstationPassportAndSelfHealCard.tsx`, `apps/web/src/components/sync/BranchOfflineLeaseAndStandbyCard.tsx` | 1. На чистом запуске `.exe` (`getWorkstationIdentity().needsTopologySetup === true`) `AuthHub` автоматически открывает `PreLoginTopologyStep` (4 карточки: `solo_local` / `server_host` / `client_workstation` / `cloud_saas`+`branch_cache`).<br>2. В `WorkstationPassportAndSelfHealCard` и `BranchOfflineLeaseAndStandbyCard` подключены IPC-методы `warmStandbyGetStatus`, `warmStandbySyncNow`, `warmStandbyPromoteToMainHost`, `branchLeaseGetStatus`, `branchLeaseRefresh`, `branchLeaseSettle` + 4-State PNG Proof. |
| **H-61 ✅ DONE (`c90d24e7`)** | **Серверная раздача Root CA (`.crt` / `.mobileconfig`) и единый LAN TLS Fastify listener `:4443`**<br>Скоуп: `apps/api/src/routes/lanNetworkModules/*`, `apps/api/src/server.ts`, `android/app/src/main/res/xml/network_security_config.xml` | 1. На `server_host` Fastify читает `DENTE_LAN_TLS_CERT_PATH` / `DENTE_LAN_TLS_KEY_PATH` и поднимает HTTPS/WSS на `:4443` (без поломки dev `:4100`).<br>2. Реализованы `GET /api/network/lan-ca.crt` (DER/PEM Root CA + ETag 304) и `GET /api/network/lan-ca.mobileconfig` (iOS профиль доверия), совпадающие с `useLanConnection.ts:251-252`.<br>3. В `network_security_config.xml` разрешено доверие `<certificates src="user" />` для работы APK с локальным Root CA. **(`15/15` PG18 API + `5/5` Electron PASS, `api tsc = 0`, `check:route-factories/backend-rot/doors = 0`)** |
| **H-62 ✅ DONE (`a142fdc5`)** | **Единый Service Worker (`sw.js`) + Склейка `IndexedDB` Outbox (закрытие `HYB-GAP-5`)**<br>Скоуп: `apps/web/public/sw.js`, `apps/web/src/pwa/patientOfflineStorage.ts`, `apps/web/src/services/offline/*`, `apps/web/src/components/sync/NetworkStatusIndicator.tsx` | 1. `public/sw.js` реализует 4 стратегии из `resolveSwCacheStrategy` (`precache_app_shell`, `cache_first_immutable_assets`, `network_first_clinical_api`, `network_only_fiscal_and_auth`).<br>2. `NetworkStatusIndicator` интегрирует `detectClinicNetworkMode` (`В сети клиники · X мс` / `Облако` / `Автономный режим · в очереди: N`) и `requestPersistentStorageGuard` с кнопкой экспорта черновиков для iOS Safari.<br>3. Миграция разрозненных `indexedDB.open()` (`patientOfflineStorage.ts:85`, `persistentStorage.ts:33`, `opgModelStorage.ts:519`, `offlineDictationSpool.ts:124`) в единый `dente_clinic_outbox_v1` без потери данных. **(`49/49` тестов + `sw/pwa smoke` + `8` PNG `2× flash ACCEPT`)** |

---

## 6. Архитектурный выбор оболочки (`Electron` vs `Tauri v2`), опциональный локальный STT и защита `.exe` от ИИ-декомпиляции (`2026-12-28`)

### 6.1. Electron vs Tauri v2 (решение отложено до релиза, граница закладывается сейчас)
- **Факт о скорости:** на ПК 4 ГБ ОЗУ интерфейс тормозит **не** сам Chromium, а тяжёлые рендеры React, GPU blur и неочищенные текстуры КЛКТ. `.low-spec-mode` + ленивые чанки + `purgeDicomImageLoader` закрывают главный источник лагов.
- **Сравнение для клиник РФ (Win10/11 офлайн):**
  - **Electron** (текущий): одинаковый встроенный Chromium (нет проблем со старым/вырезанным WebView2), Node.js рядом для LAN `:4443`, PG18, ККТ/COM/USB, Watch Folder и печати. Минус: `+120–150 МБ` установщик, `+150–250 МБ` фоновой ОЗУ.
  - **Tauri v2 (Rust + WebView2):** экономит `~100–150 МБ` ОЗУ, прячет маленькое Rust-ядро в нативный бинарь. Минус: зависимость от системного WebView2 (Fixed Runtime снова `+150 МБ`), а Fastify/PG18/ККТ всё равно едут рядом как sidecar.
- **Архитектурный контракт (swap-ready):** весь доступ `apps/web` к ОС/железу идёт **строго через единый тонкий фасад `window.denteDesktopNative`** (0 прямых импортов Electron внутри `apps/web`). Ближе к релизу можно выбрать либо отполированный Electron, либо Tauri v2 поверх того же `apps/web` без переписывания UI.

### 6.2. Опциональный скачиваемый локальный STT для `.exe` (`GigaAM-v3/v4`, `V3 / PENDING RELEASE`)
- **Серверный голос остаётся каноном онлайн-MVP** (`76299c64fd` снёс дубль серверного `onDeviceStt`, сохранив `tarGzExtractor.ts` и контракт `model-manifest`).
- **Локальный STT в Electron НЕ зашивается в `.exe`:** пользователь скачивает его опционально кнопкой *«Скачать пакет для диктовки без интернета (~230 МБ)»* (реестр [`electron/src/stt/sttCatalog.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/stt/sttCatalog.cjs), 8 открытых моделей MIT / Apache-2.0: `Silero VAD v5`, `GigaAM-v3 E2E CTC INT8`, `GigaAM-v4 Zapformer INT8`, `Moonshine v2`, `SenseVoiceSmall`, `Parakeet TDT v3`, `Canary 1B v2`, `Whisper Large-v3-Turbo INT8`).
- **Обязательные ворота перед включением (сейчас все `sha256` = нули):** (1) проверить живые URL на HuggingFace / GitHub (`8bs`, `GigaAM-v4` и др.); (2) скачать 1–2 лучших кандидата локально в кэш (не в git) и замерить на реальной стоматологической диктовке **пик ОЗУ, `RTF` на слабом CPU, точность по зубам/диагнозам** vs облачный Gemini; (3) запинить реальные `SHA-256`, выложить на CDN и подключить `electron/src/stt/` к `main.cjs` и `window.denteDesktopNative`.

### 6.3. Честная 4-уровневая защита `.exe` от ИИ-декомпиляции (без иллюзий)
| Уровень | Механизм | Реальный эффект против ИИ-агента |
|---|---|---|
| **S (`100%`)** | **Не класть IP/секреты/промпты на диск клиента:** ключи моделей, роутинг, биллинг, `Revoke` и **демо-версия для проспектов** (`08L §6`) живут только на сервере (`apps/cloud-relay/`, `demo.dentecrm.ru`). | Атакующему с любым роем агентов нечего декомпилировать — на диске нет секретов и бизнес-ядра ИИ. |
| **A (гигиена)** | `0` `*.map`, `tests/`, `docs/`, dev-ключей в `asar`; **Electron Fuses** (отключить `RunAsNode`, `NODE_OPTIONS`, `--inspect`, DevTools, включить `asar` integrity validation); короткие Ed25519 `DGT1.` токены с `deviceId` и удалённым отзывом (`licenseAuthGuard.ts`). | Закрывает тривиальный дамп/подмену ресурсов и отладку запущенного процесса. |
| **B (ядро)** | **Точечно для `<5%` кода** (проверка лицензии, крипто, узкие эвристики): `bytenode` (`.jsc` V8 bytecode) или нативный **Rust/C++ (`napi-rs`)** модуль. | Удорожает реверс в `10–50×` **без** тормозов и ложных срабатываний Defender. |
| **C (юридический)** | Чистый коммерческий EULA / лицензия с запретом реверс-инжиниринга в установщике и шапках файлов. | Юридическая защита; против локальной/нецензурированной модели и `strip comments` сама по себе не работает (`0%` тех. барьер). |

> **Два жёстких запрета:** (1) **НЕ обфусцировать весь `apps/web` через `javascript-obfuscator`** (`webcrack`/Babel разворачивают строки/control-flow за минуты, а клиника получает `2–5×` тормоза на 4 ГБ ОЗУ и ложные срабатывания Windows Defender / Касперского); (2) **НЕ пихать в код «предупреждения/prompt-injection для нейросетей»** (триггерит корпоративную ИБ/антивирусы и тривиально вырезается скриптом до анализа).
