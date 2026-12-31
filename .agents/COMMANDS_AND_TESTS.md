# 💻 CLI Commands, Smoke Tests & Test Suite Architecture

> **Срез синхронизации `2026-12-31` (`HEAD = 487e12fc01`, `DocsSync-Wave34` / `Batch340` — `B322`, `B328`, `B323`, `B329`, `B327`, `B326`, `B334`, `B330`, `B339`, `B332` ✅):**
> - **✅ Новые 6Г-тесты и сторожа `Wave34` (`06482af4f6..487e12fc01`, `origin/main`):**
>   * **API (`apps/api/src/tests/routes/`):** `batch322CrossTenantSelectDistinctFairness6G.test.ts` (`B322`, `13/13 mut`, `4/4 ×2`; `cbctCoronalSagittalBuffer.test.ts` выходит `EXIT=0` без `--test-force-exit`), `batch330PaymentOriginAndWebcalNull6G.test.ts` (`B330`, `6/6 mut`, `4/4 ×2`), `batch332CashboxKopecksToRublesBigInt6G.test.ts` (`B332`, `17/17 mut`, `8/8 ×2`, `HEAD`).
>   * **Shared (`packages/shared/src/tests/`):** `batch329BeforeAfterAndSharePercentBigInt6G.test.ts` (`B329`, `14/14 mut`, `56/56 shared`, `@dental/shared` rebuilt).
>   * **Web (`apps/web/src/tests/`, с `--import ./apps/web/testCssStub.mjs`):** `batch328SuccessSoftFallbacksAndWcag6G.test.tsx` (`B328`, `10/10 mut`, `4/4 ×2`), `batch323LabTzPatientNullTaskDeadlinesOdontoGhost6G.test.tsx` (`B323`, `10/10 mut`, `5/5 ×2`, обновлён `ClinicalTasksHubRedTeam.test.tsx`, `batch300`, `patientReliabilityScore.test.ts`), `rot034Wave2bSettingsDocsWiring.test.tsx` (`B329`, `2` устаревших ассерта), `batch327SelfCheckinPrintInkConsentAbortJawTokens6G.test.tsx` (`B327`, `8/8 mut`, `4/4 ×2`, убран `as any` в `domain70OrthopedicsFixerSurgeon.test.tsx`), `batch326PrintEmptyClinicHeadersAndBrandingWiring6G.test.tsx` (`B326`, `12/12 mut`, `6/6 ×2`, из `w74ClinicTimeAndRequisites.test.ts` убраны `3` мёртвых 2FP SanPiN-теста `875a8a1f18` `ROT-059` — при `quality-ratchet` учесть `--accept-test-removal`), `YandexCalendarSyncsWidget.test.ts` (`B330`, `10/10 ×2`).
>   * **Scripts (`07de4f8908`, `B339`, `scripts/check-staged-safety.mjs` + `scripts/tests/check-staged-safety.test.mjs`):** diff-only сторожа `ANTI_BLIND_HOST_HEADER_POISONING`, single+multiline `kopecksTo*(Number(...))` precision guard и ghost `var(--token, #hex)` guard (`8/8 mut`, `82/82 tests`, `103/103 self-test`, `scripts-budget = 205/205`, `186` `.mjs` в `scripts/**`).
> - **🟡 Активные WT-тесты (`НЕ запушены` на `HEAD = 487e12fc01`):** `batch333DarkroomGreenHexZeroAndYo6G.test.tsx` (`??`), `batch335TelephonyFairness6G.test.ts` (`??`), `batch335ViewerCabinetContractCityAndWarranty6G.test.tsx` (`??`), `batch336AmberEmeraldGhostsAndOdontoCssZero6G.test.tsx` (`A` staged), `batch337LabSuccessClinicalCastPatientDropdownCopilotRgba6G.test.tsx` (`??`), `batch338ProfileNoDenteAnalyticsCsvRosterTzWave2C6G.test.tsx` (`??`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 54e0e3bfa2`, `DocsSync-Wave33` — `B315`, `B316`, `B317`, `B318`, `B319`, `B321` ✅):*
> - **✅ Новые 6Г-тесты и фиксы тестов `Wave33` (`4b672721c6..54e0e3bfa2`, `origin/main`):**
>   * **API (`apps/api/src/tests/routes/`):** `batch318YandexVkHostAndWebhook6G.test.ts` (`B318`, `11/11 mut`, `4/4+3/3 ×2`), `batch319LabWarrantyApiSsot6G.test.ts` (`B319`, `12/12 mut`, `3/3 ×2`); в `waveS2aOnboardingProvisionerAndSandbox.test.ts` добавлен чистый `endPool()` без `--test-force-exit`, обновлён `vkCommunityAndAccount.test.ts`.
>   * **Shared (`packages/shared/src/tests/`):** `batch321MoneyBigIntAndOnboardingNoPhantom6G.test.ts` (`B321`, `12/12 mut`, `89/89 shared`, `@dental/shared` rebuilt), обновлён `wave8NoFakeRequisitesRegression.test.ts`.
>   * **Web (`apps/web/src/tests/`, с `--import ./apps/web/testCssStub.mjs`):** `batch317RadiologyDarkroomHexZero6G.test.tsx` (`B317`, `10/10 mut`, `4/4 ×2`, обновлён `batch126`), `batch315PhantomClinicWebWave2A6G.test.tsx` (`B315`, `14/14 mut`, `10/10 ×2`), `batch316ConsentKindBudgetPadAndTokens6G.test.tsx` (`B316`, `10/10 mut`, `5/5 ×2`, починен regex `domain70OrthopedicsFixerSurgeon.test.tsx`), `batch318ActRequisitesAndCapsule6G.test.tsx` (`B318`), `batch319PhantomClinicWebWave2B6G.test.tsx` (`B319`, `10/10 ×2`), `batch321ServiceBomExactKopecks6G.test.tsx` (`B321`); восстановлена `ё` в `pkgCPrintsFinancePhantoms6G.test.ts`.
> - **🟡 Активные WT-тесты (`не запушены` в `HEAD = 54e0e3bfa2`):** `batch320CashboxLabBigIntAndCleanup6G.test.ts` (mod), `photoBridgeRoutes.test.ts` (mod), `batch322CrossTenantSelectDistinctFairness6G.test.ts`, `batch323LabTzPatientNullTaskDeadlinesOdontoGhost6G.test.tsx`, `batch325GlobalDarkroomZeroAndImagingScope6G.test.tsx`, `batch326PrintEmptyClinicHeadersAndBrandingWiring6G.test.tsx`, `batch327SelfCheckinPrintInkConsentAbortJawTokens6G.test.tsx`, `batch328SuccessSoftFallbacksAndWcag6G.test.tsx`, `batch329BeforeAfterAndSharePercentBigInt6G.test.ts`. Известные хвосты: `competitorParityUi.test.tsx:93` (`B319`), `api_org_header_eq1_all = 6f/10h` (`accessGuard.ts:1` + `5` тест-ф., долг `0/0`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 4a9d8c10e8`, `DocsSync-Wave31` — `B294`, `B291`, `B295`, `B296`, `B301`, `B299`, `B298`, `B297`, `B300`, `B308`, `B306`, `B309`, `B307`, `B303` ✅):*
> - **✅ Новые 6Г-тесты `Wave31` (`85780882f1..4a9d8c10e8`, точные имена проверены на диске):**
>   * **API (`apps/api/src/tests/routes/`):** `batch294OnboardingName6G.test.ts` (`B294`, `8/8 mut`), `batch291AggregatorsSafeOrigin6G.test.ts` (`B291`, `13/13 mut`), `batch295AuthSecretLabAndSecTests6G.test.ts` (`B295`, `7/7 mut`), `batch296ImplantSetWhereRot058RateLimit6G.test.ts` (`B296`, `10/10 mut`), `batch297AiAndFefoSafeKopecks6G.test.ts` (`B297`, `12/12 mut`, `66/66` regress), `batch299PricelistBomExactKopecks6G.test.ts` (`B299`, `10/10 mut`), `batch301ReceiptLedgerTrim6G.test.ts` (`B301`, `20/20 mut`), `batch308HmacSecretsWarrantyTz6G.test.ts` (`B308`, `10/10 mut`, `5/5 ×2`), `batch307CrossTenantFairness6G.test.ts` (`B307`, `14/14 mut`, `5/5 ×2`), `batch303CalendarOriginOnboardingV26G.test.ts` (`B303`, `17/17 mut`, `4/4 ×2`).
>   * **Web (`apps/web/src/tests/`, с `--import ./apps/web/testCssStub.mjs`):** `batch291CopilotWcagEndoDicomEmrDark6G.test.tsx`, `batch294BrandingLoungeAbortTelephony6G.test.tsx`, `batch296PublicWarrantyPage6G.test.tsx`, `batch298ZeroRawSlateUiCss6G.test.tsx` (`8/8 mut`), `batch299ImplantQrAndLabPhantom6G.test.tsx`, `batch300TelephonyLabRelEndoPerio6G.test.tsx` (`12/12 mut`), `batch301BadLineContrastAnd4TokenWave16G.test.tsx`, `batch306LabShadersRecallsConsent6G.test.tsx` (`B306`, `12/12 mut`, `6/6 ×2`), `batch309DarkroomSsotCopilotEmr6G.test.tsx` (`B309`, `10/10 mut`, `4/4 ×2`), `batch303BrandingOnboardingStoreActHeaders6G.test.tsx` (`B303`, `7/7 ×2`).
> - **✅ `crossTenantReconProof.ts:288,321-330,489` (`B308`) и `cbctCoronalSagittalBuffer.test.ts` (`B307`):** снято ослепление проб `POST /api/waitlist` (`priorityLevel: "high"`) и `POST /api/appointments` (`idempotency-key: generateUuidV7()`); при живом PG18-прогоне ожидаемый диагностический сигнал — проверить **`НАРУШЕНИЙ: 1`** (в ходе `DocsSync-Wave31` скрипт не запускался). В `cbctCoronalSagittalBuffer.test.ts` путь переведён на `import.meta.url` (`process.cwd()` `→ 0f/0h`, `9/9` из обоих `cwd`).
> - **🟡 Сданы, в очереди коммита L1 (`не запушены`) / Живые тест-счётчики:** `B310` (`batch310RefundTrim6G.test.ts`, `batch310GhostTokensTasksWcagCbctBorder6G.test.tsx`), `B311` (`batch311LabFallbackWarrantyAndPassport6G.test.tsx`), `B312` (`batch312AiBigIntDedupAndBudgetMeshSecrets6G.test.ts`); также в WT видны `batch313Status4TokenWave2AndSanpinSlate6G.test.tsx`, `batch315PhantomClinicWebWave2A6G.test.tsx`, `batch316ConsentKindBudgetPadAndTokens6G.test.tsx`, `batch317RadiologyDarkroomHexZero6G.test.tsx`; **известный риск вне MSK:** `ClinicalTasksHubRedTeam.test.tsx:83,100` (`B310` Blast-Radius); `api_dev_header_eq1 = 6f/10h` (`0/0` долга), `tests_clin_unguarded = 54f/105h`, `tests_sched_unguarded = 6f/6h`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30` — `B277`, `B287`, `B289`, `B290`, `B292` + неучтённые в `Wave29` `B284`, `B288` ✅):*
> - **✅ Новые 6Г-тесты и фиксы тестов `Wave30` (`671a3904be..10bb5f43f8`):** `batch292DispatchFairness6G.test.ts` + `batch292CbctGridDangerCssZero6G.test.tsx` + `flashVisualR4ChartsTriggersRecalls6G.test.tsx` (pCTA через `htmlButtonAssertions`, `7/7 mut`, `43/43` regress); `batch290OfdNullNonQrTzClinicTzOrder6G.test.ts` + **`fiscalQueueDisconnectionStress.test.ts`** (авторизация + режимы `KKT_FN_SERIAL`, `10/10 mut`, `6/6 ×2`, `5/5` regress); `batch289` (`8/8 mut`, `5/5 ×2`, `5/6` regress; `b282` ждёт `B291` sync); `batch287WarrantyPassportCdaRecallDup6G.test.ts` + `batch273EgiszWarrantyDicomKkt6G.test.ts` (`14/14 mut`, `5/5 ×2`, `84/84` regress); `batch277ArchiveBadgesDebtIsolationInventoryKopecks6G.test.ts` + `batch239DbSafeKopecksNumberWave16G.test.ts` (`11/11 mut`, `4/4 ×2`, `72/72` regress).
> - **✅ Неучтённые в `Wave29` 6Г-тесты (`e9ea5efdfe`, `43d3f6b3d6`):** `batch288ActorUserIdSsotAndRot0586G.test.ts` + `batch276TreatmentPlanAuditAndDropout6G.test.ts` (`8/8 mut`, `4/4 ×2`, `49/49` regress); `batch284PublicImplantPassportPage6G.test.tsx` (`10/10 mut`, `5/5 ×2`, `41/41` regress; `4-state PNG pending`).
> - **🟡 В очереди коммита WT / Особенности запуска:** `batch294OnboardingName6G.test.ts` (`B294`), `batch291AggregatorsSafeOrigin6G.test.ts` (`B291`); **`cbctCoronalSagittalBuffer.test.ts:141,314,315`** использует `path.resolve(process.cwd(), "apps/api/data/radiology/demo_cbct")` — запускать из корня монорепозитория (как `batch244`). Живые счётчики тест-флагов: `tests_clin_unguarded_eq1 = 54f/105h`, `tests_sched_unguarded_eq1 = 6f/6h`, `api_src_dev_header_eq1 = 6f/10h` (`0/0` долга).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B270..B286` ✅):*
> - **✅ `eq1` Waves 16–17 (`0/0` долг!):** `e96ca989e9` (`B271`, `6` ф., `11/11 mut`, `81/81 ×2`, `AST 0/0/0/0`) и `a4b2351940` (`B285`, `4` ф., `6/6 mut`, `32/32 ×2`, `AST 0/0/0/0`) перевели последние `=` и `:` `DENTE_DEV_ALLOW_HEADER_ORG` сьюты на `issueStaffSession` + `FORCE RLS` + `savedEnv` restore. Живой regex `DENTE_DEV_ALLOW_HEADER_ORG[:=]\s*['"]?1['"]?` в `src/`: **`6f/10h`** (`6` осознанных негативных тест-проб + `4` комм.); `DENTE_CLINICAL_ALLOW_UNGUARDED_[A-Z_]+\s*[:=]\s*['"]?1['"]?`: **`59f/112h`**; `DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS\s*[:=]\s*['"]?1['"]?`: **`6f/6h`**.
> - **✅ Починены `4` устаревших теста (`af2096b913`, `B272`, `6/6 mut`, `31/31 ×2`):** `prescriptions.test.ts`, `waveMedLegalShieldPepConsentsAndWarranties.test.ts`, `patientArchiveReasons323Fz.test.ts` (`withTxLocalRlsTesterRole`), `patientCardBody.test.ts`.
> - **✅ Новые 6Г-тесты `Wave29`:** `batch270Layer0ClinicPhantoms6G`, `batch270WaitingLoungeAndQrDot6G`, `batch274ZeroExtractHttpStatusAndApiErrors6G`, `batch273EgiszWarrantyDicomKkt6G`, `batch276TreatmentPlanAuditAndDropout6G`, `batch280KktTimeZoneBlastRadius6G`, `batch282CssStatusFallbacksWave2A6G`, `batch278NoDenteClinicRuFeeds6G`, `batch278PhantomClinicWebWave16G`, `batch281CbctSizeErrOceanDark2fpCcmWarn6G`, `batch286WebPolishMaxRecallLoungeWarnLine6G`, `batch283MoneyAndTelephonyTypes6G`, `batch283CallerCardNullBalance6G` (`@dental/shared` rebuilt).
> - **🟡 Открыто (`Wave29`):** `pricelistBomQueries.ts:419,442` (`kopecksToRubles` `RangeError`), `routes/inventory/` (`HEAD 6f/16h`, `WT 0h`), `services/inventory/fefoModules/` (`2f/2h`), `telegramCareRequestsAndCallbacks.ts:165,205`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B259..B275` ✅):**
> - **✅ Миграция `eq1` Waves 12–15 (`20` API-сьютов):** `63194a9463` (`B260`, `5/5 mut`, `37/37 ×2`), `f76eb4ae5e` (`B261`, `5/5 mut`, `31/31 ×2`, **`PROSECUTOR_EQ1_LEFT = 0`**), `ee6411744e` (`B265`, `5/5 mut`, `34/34 ×2`), `066e3b86b1` (`B268`, `5/5 mut`, `74/74 ×2`, фикс `globalThis.fetch` leak & overlap collision). Живой `eq1`: **`HEAD = 7f/7h, WT = 5f/5h`** (`eq0`: `HEAD = 112f/116h, WT = 115f/119h`; `protectedApiFileDownloadsNeedToken:301` и `neon2AuthPerimeterRlsAnd152Fz:438` — осознанные негативные пробы флага). **Правило `audit_events` Pass 2:** `onConflictDoNothing` на `organizations` + `onConflictDoUpdate` на `users`.
> - **✅ Новые 6Г-тесты `Wave28`:** `batch259PhantomClinicName6LegalFeeds6G` (`8/8 mut`, `6/6 ×2`), `batch263CampaignDoubleToastHttpStatusSsotSplitTz6G` (`10/10 mut`, `5/5 ×2`), `batch269DicomMaxBytesAuthCopyAndErrCore6G` (`11/11 mut`, `7/7 ×2`, фикс `process.cwd()` в `batch244`), `batch267Archive043uDebtLedgerRuleCost6G` (`9/9 mut`, `4/4 ×2`), `batch264PhantomClinicNameWave26G` (`10/10 mut`, `7/7 ×2`), `batch255KktCorrectionQrTzAndNdflSafeNum6G` (`9/9 mut`, `3/3 ×2`), `batch275CssStatusFallbacksStylesWave16G` (`9/9 mut`, `5/5 ×2`, синхронизированы `3` ассерта `batch246`).
> - **🟡 Открытые тестовые/код хвосты (`Wave28`):** `desktopStockBadges.css:33` (`--warn-line` пропуск `B275`), `apps/web/src/styles/` status fallbacks `= 1f/1h` (`apps/web/src/` вне тестов `= 72f/114h`), `treatmentPlan/*` (`WT`/`B276–B278`), `money.ts:406-412` (`sumKopecks`), `CbctEmptyVolumeDropzone.tsx:16-17`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B258`, `B256`, `B253`, `B257` ✅):*
> - **✅ `3b651afd86` (`B258`, `5/5 mut KILLED`, `48/48 ×2`, `AST 0/0/0/0`):** `5` `prosecutor*` волн 1–5 переведены на `issueStaffSession` + `FORCE RLS` + `AUTH_TOKEN_SECRET`, починен ложно-зелёный `ВЕКТОР 5.8` (`[401×5]` → реальная 5-поточная гонка в PG18). Живой замер: **`HEAD eq1 = 26f/27h, eq0 = 86f/87h`**, `WT eq1 = 16f/17h, eq0 = 96f/97h` (`10` оставшихся `prosecutor*` в работе `B260/B261`).
> - **✅ Новые 6Г-тесты `Wave27`:** `batch256ArchiveDebtCallerBomQty6G.test.ts` (`10/10 mut KILLED`, `4/4 ×2`, `9/10` regress), `batch253RadiologyNetArrayBufAndHotFolder6G.test.tsx` (`13/13 mut KILLED`, `10/10 ×2`, `6/6` regress), `batch257WarrantyBolaPrescriptionLimit16G.test.ts` (`10/10 mut KILLED`, `7/7 ×2`, `warrantyRoutes 8/8`, `route-factories OK`).
> - **🔴 Pre-existing сбои и тестовые хвосты (`Wave27`, НЕ замазывались!):** `apps/api/src/tests/routes/prescriptions.test.ts` (`7/9`, `audit_events` + `.onConflictDoNothing()` оставили регистратора на слоте `DOCTOR_ID` — теперь честно `404 DoctorNotFound`), `apps/api/src/tests/compliance/waveMedLegalShieldPepConsentsAndWarranties.test.ts:705` (устаревший ассерт `"CAD/CAM"` вместо `null`), `apps/api/src/tests/routes/patientCardBody.test.ts:251,253,256` (устаревший коммент про `doctorId: null`), `apps/api/src/tests/routes/patientArchiveReasons323Fz.test.ts` (`UnscopedTenantDbAccessError` в `:235,296,325,383`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 1850ef0ff8`, `DocsSync-Wave26` — `B250`, `B240`, `B251`, `B252` ✅):**
> - **✅ Новые 6Г-тесты `Wave26`:** `batch250ClientLoggerCycleBreakAndFloatEps6G.test.ts` (`4/4 mut KILLED`, `5/5 ×2`, `check-react-hooks 3511 ф. 0`), `batch240AgentChatKeepAliveAndApiAbortZero6G.test.ts` (`12/12 mut KILLED`, `4/4 ×2`, `8` регрессов, `route-factories OK`, обновлён `batch223SharedAbortImagingCloseAndPhotoTriage6G.test.ts`), `batch251GenericErrorCopyWave16G.test.ts` (`12/12 mut KILLED`, `7/7 ×2`, `49/49` regress, `copy-slop 0/0`), `batch252MdlpQueueSharedLogoAndErrW26G.test.ts` (`11/11 mut KILLED`, `6/6 ×2`, `batch234 7/7`, `batch244 8/8`, `6/6` regress).
> - **💡 Запуск web-тестов с CSS-импортами:** обязательно передавать **`--import ./apps/web/testCssStub.mjs`** (при запуске из корня монорепозитория; `batch244PrintHeaderLogoEllipsisInfoBorder6G.test.tsx:40` использует `process.cwd()` и требует запуска из корня репо!).
> - **🟡 Открытые тестовые хвосты (`Wave26`):** `compactionKvCacheAndQuotaR3.test.ts:764` и `waveB8CloudRelaySaxAndOpenApi.test.ts:183` (вызовы `AbortSignal.timeout`), `batch244PrintHeaderLogoEllipsisInfoBorder6G.test.tsx:40` (`process.cwd()` хрупкость), `errorExtractorCore.ts:212-224` (`"Ошибка выполнения API-запроса"` / дефолт `"Ошибка выполнения операции"` — используется в тестах).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 09ee664131`, `DocsSync-Wave25` — `B244`, `B242`, `B248`, `B241`, `B245`, `B249`, `B247` ✅):*
> - **✅ `09ee664131` (`B247`, `12/12 mut`, `4/4 ×2`, `waveL4L6 7/7`, `HEAD`) · `63edbdbbee` (`B249`, `5` `eq1`-тестов, `5/5 mut KILLED`, `54/54 ×2`, `AST 0/0/0/0`) · `b41778f39f` (`B245`, `5` `patient*` тестов, `5/5 mut KILLED`, `62/62 ×2`, `AST 0/0/0/0`):** добавлен `batch247EgiszLimit1VkkAndAcquiringDup6G.test.ts`; `prescriptions`, `pricelist` (`20/26→26/26`), `pricelistBatchImport`, `pricelistScanAndImport`, `warrantyRoutes` + `5` `patient*` → `issueStaffSession` + `FORCE RLS` + `AUTH_TOKEN_SECRET`. Живой замер `HEAD`: **`eq1 = 31f/32h`, `eq0 = 85f/86h`**.
> - **✅ `31b650ce08` (`B241`, `8` ф., `8/8 mut KILLED`, `×2 PASS`, `10/10 lanKkt`, `5/5 batch105`):** обновлены `3` предсуществующих теста — `fiscalReceiptRoutes.test.ts:242` (`1.3`: без/с `KKT_FN_SERIAL`, без фейкового FN/OFD URL), `dicomweb.test.ts:408` (`clinic_token`+секрет → `403`, `staffToken` → `200`, `28/28`, `0` шума `tx.insert`), `v3f7ImplantStudioAndFocus6G.test.tsx:472,609` (`countPrimaryButtons`, `"6,5 мм"`). *(Подсказка: web-тесты с CSS-импортами запускать с `--import ./apps/web/testCssStub.mjs`; `scripts/lib/code-health-ast.mjs:1652` `scanTestSource(text, fileName)` возвращает `{ tests, findings }`.)*
> - **✅ `0066899d97` (`B248`, `7/7 mut`, `5/5 ×2`) · `b880aea576` (`B242`, `10/10 mut`, `9/9 ×2`, `57/57 regress`) · `7f1cad8f96` (`B244`, `9/9 mut`, `8/8 ×2`, `10/10 mdlp`):** добавлены `batch248DbSafeKopecksNumberWave26G.test.ts`, `batch242RadiologyArrayBufferGuardsAndStreamingZip6G.test.tsx`, `batch244PrintHeaderLogoEllipsisInfoBorder6G.test.tsx`; в `deadRoutesSyncLanMdlpAndDupFetch6G.test.tsx` секция 3 переписана под живой пакетный `mdlpApiClient.ts` (`MdlpOfflineDrawer` удалён).
> - **🔴 Открытые тестовые хвосты (`Wave25`):** `deadRoutesSyncLanMdlpAndDupFetch6G.test.tsx:249` (copy-slop warn), `wave14FixerRegression.test.ts:285` (`typeof` фантом), `batch61DarkSlateTealCluster2.test.tsx:429` (`[data-theme="xray"]`), `nextCastsBody.test.ts:321,535`, `orthodonticsRoutes.test.ts:244`, негативный RBAC `admin`/`curator → 403` в `managerReportsSuite`, `check-test-safety.mjs --files` / `quality-ratchet.mjs --files` игнорируют `--files`, `packages/shared/dist` в `.gitignore`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B229`, `B233`, `B228`, `B230`, `B218`, `B232`, `B227`, `B235`, `B234`, `B231`, `B237`, `B236`, `B239`, `B238` ✅):*
> - **✅ Миграция `eq1` (`15` API-тестов в `B229` + `B233` + `B236`):** `ad8e1d8fe3` (`5/5`, `81/81 ×2`), `6059a82fe7` (`5/5`, `36/36 ×2`, сохранён `AUTH_SECRET` для lab portal), **`b95ee555f8` (`B236`, `9` ф., `95/95 ×2`, `8/8 mut KILLED`)** — живой замер: **`eq1 = 41f/42h`, `eq0 = 74f/75h`**.
> - **✅ Прочие `Wave24` прогоны:** `52dafa8885` (`B238`, `10` ф., `10/10 mut KILLED`, `3/3 ×2`, `check-react-hooks 3511 ф. 0`, `HEAD`), `d408a91a86` (`B239`, `7` ф., `6/6 mut KILLED`, `7/7 ×2 PASS`, `8/8` regress), `aac167613b` (`B237`, `waveL4L6TaxEgiszMdlpAndPdnVkk.test.ts` **`7/7 PASS`**, `6/6 mut KILLED`, `batch237 ×2 2/2 PASS`), `B231` (`423a799c02`, `9/9 mut`, `6/6 ×2`, `apps/web/src AbortSignal.timeout → 0/0`), `B234` (`3a43653ced`, `10/10 mut`, `7/7 ×2`, `radiologyErgonomics.test.ts` `SyntaxError → 13/13 PASS`), `B235` (`8a42c34581`, `8/8 mut`, `9/9 ×2`), `B227` (`d87ae14fc0`, `10/10 mut`, `6/6 ×2`), `B232` (`cf5426a173`, `8/8 mut`, `4/4 ×2`), `B218` (`36fae20277`, `8/8 mut`, `5/5 ×2`), `B230` (`9b4f0bf956`, `9/9 mut`, `5/5 ×2`), `B228` (`f1372c28fa`, `8/8 mut`, `54/54 PASS`).
> - **🔴 Открытые тестовые и CLI-хвосты (`Wave24`):** `check-test-safety.mjs --files` и `quality-ratchet.mjs --files` **игнорируют `--files`** и сканируют весь монорепо (`>45s`, быстрый AST-прогон `scripts/lib/code-health-ast.mjs`); `deadRoutesSyncLanMdlpAndDupFetch6G.test.tsx` (`ERR_MODULE_NOT_FOUND: MdlpOfflineDrawer.js`); `dicomweb.test.ts:408` (`403 !== 200`, `B241`); `v3f7ImplantStudioAndFocus6G.test.tsx:472,609` (`B241`); `fiscalReceiptRoutes.test.ts:242` (`1.3` `ofdVerificationUrl: ""`, `B241`); `batch61DarkSlateTealCluster2.test.tsx:429` (`[data-theme="xray"]`); `nextCastsBody.test.ts:321,535` (`401||403` / `401||503`); `orthodonticsRoutes.test.ts:244` (`copy-slop warn`); добавить негативный RBAC-тест `admin`/`curator → 403` в `managerReportsSuite`; `packages/shared/dist` в `.gitignore` (пересобирать после `git pull`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B209`, `B219`, `B222`, `B225`, `B223`, `B224`, `B226`, `B221`, `B220`, `B217`, `B216`, `B214`, `B213`, `B212`, `B211`, `B215`, `B206`, `B203` ✅):*
> - **✅ Миграция `eq1` (`20` API-тестов в `B209` + `B219` + `B222` + `B225`):** `4ea10d088c` (`5/5`, `51/51 ×2`), `4e520f0f51` (`5/5`, `32/32 ×2`, `auth08wB` `/me 200`), `c6eef593a5` (`5/5`, `29/29 ×2`), `5ad81c3afe` (`5/5`, `33/33 ×2`, `clinicWorkflows` реальная PG18). **Живой замер `WT` (`Select-String`):** `DENTE_DEV_ALLOW_HEADER_ORG = "1"` = **`51` ф. / `52` хита** (`= "0"` = **`64` ф. / `65` хитов**; `x-organization-id` в тестах `apps/api/src` = **`112` ф. / `269` хитов**).
> - **✅ Новые 6Г-тесты и декомпозиция:** `batch226CompareFloat32EpsAndMaxBytes6G.test.tsx` (`8/8 mut`, `50/50`), `batch224ImagingPrintXssScanRowAndViewerTz6G.test.tsx` (`12/12 mut`, `64/64`), `batch223SharedAbortImagingCloseAndPhotoTriage6G.test.ts` + `batch223ManifestKeptDefaultLead6G.test.ts` (`9/9 mut`), `batch221WebAbortSignalSsotAndInfoBgZero6G.test.tsx` (`8/8 mut`, `69/69`), `batch220PdfExtractorDecomposer6G.test.ts` (`9/9 mut`, `29/29`), `batch217CbctTools3DActionsDecomposerAndNiiGz6G.test.tsx` (`10/10 mut`, `55/55`), `batch214OkBgTsxZeroPricesAndDicom2FP6G.test.tsx` (`8/8 mut`, `40/40`), `batch212DuplicatePaymentAlertAndCashierSsot6G.test.ts` (`9/9 mut`), `batch211PrivacyShieldWireAndCyberXray6G.test.ts` (`11/11 mut`, `67/67`), `batch215AgentKeyMaskAndAbortSsot6G.test.ts` (`9/9 mut`).
> - **🔴 Открытые тестовые хвосты (`Wave23`, актуализировано в `Wave24` выше):** `process.env.AUTH_SECRET` вместо `AUTH_TOKEN_SECRET` в `7` тестах; `waveL4L6TaxEgiszMdlpAndPdnVkk.test.ts:1326` **починен в `aac167613b` (`B237`)** (`7/7 PASS`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B207` + `B210` + `B189` + `B204` + `B201` + `B208` + `B205` + `B200` + `B199` + `B202` + `B196` + `B193` + `B197` ✅):*
> - **✅ `59f8aefa34` (`B207`, `10/10 mut`, `shared rebuilt`, `FORCE RLS 3/3 ×2`) · `06829fa3b2` (`B210`, `9/9 mut`, `relay tsc OK`) · `1764d1b833` (`B189`, `10/10 mut`, `8/8 ×2`):** добавлены `batch207HamiltonCode2AndFamilySafeNum6G.test.ts`, `batch210AiTimerCleanupAndKeyMask6G.test.ts`, `batch210RelayRfProviderParity6G.test.ts`, `batch189PrintA4FreedSlotsWarrantyOkFgZero6G.test.tsx`; синхронизирован `rot037Uuidv7ShortCodeRegression.test.tsx:675`.
> - **✅ `fdd70630ba` (`B204`, `7/7 mut`, `FORCE RLS 3/3 ×2`) · `8341ddf93a` (`B201`, `5/5 mut`, `2× PASS`):** добавлен `batch204PortalTaxAndSberPreBank6G.test.ts`, восстановлен `APP_URL` в `role9PortalAndPublicBooking6G.test.ts`; `5` API-тестов мигрированы на подписанный `issueStaffSession` + `FORCE RLS` (фикс copy-slop в `messageTemplateEngine:286`). *Живой замер диска (`apps/api/src`):* `DENTE_DEV_ALLOW_HEADER_ORG = "1"` = **`63` ф. / `64` хита** (`= "0"` в `46` ф.); `x-organization-id` в `*.test.*` = **`95` ф. / `223` хита**.
> - **✅ `6cba656f25` (`B208`, `8/8 mut`) · `a48df13491` (`B205`, `8/8 mut`) · `fcfc60ad44` (`B200`, `8/8 mut`) · `8d0a0574d9` (`B197`, `8/8 mut`) · `3f71e01f04` (`B199`, `8/8 mut`) · `e804716e80` (`B202`, `6/6 mut`) · `908614c0da` (`B196`, `8/8 mut`) · `1fe619fd4d` (`B193`, `10/10 mut`, `FORCE RLS 3/3 ×2`):** добавлены `batch208OdontogramShadowCssFallbacksZero6G`, `batch205CssFallbacksPart3AndFastPrintZero6G`, `batch200CbctNiftiIoDecomposer6G`, `batch197CbctMetaNrrdIoDecomposer6G`, `batch199VisitTzPart5BrandsAndEllipsis6G`, `batch202ManifestDeprecatedRfOnly6G`, `batch196LastToTimeStringRadTzCommsAndCancel6G`, `batch193FamilyNdflPflaPartialRefund6G`, `batch193OneCRaceM13a6G`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6e642246e7`, `DocsSync-Wave21` — `B185/198/194/191/195/192` + `Wave20` ✅):**
> - **✅ `6e642246e7` (`B185`, `10/10 mut`, `7/7 ×2 FORCE RLS`) · `272372a4af` (`B198`, `11/11 mut`, `5/5 ×2`):** добавлены `batch185PortalPayments11Bugs6G.test.ts` и `batch198ChairsideToastAndCssFallbacksPart26G.test.ts`.
> - **✅ `d134816f1d` (`B192`, `8/8 mut`, `relay tsc OK`) · `d81bec34c4` (`B195`, `9/9 mut`, `7/7 suites PASS`, `@dental/shared` rebuilt) · `12fab89831` (`B191`, `9/9 mut`, `46/46 regress`) · `0683b50bf1` (`B194`, `6/6 mut`, `29/29 ×2`):** добавлены `batch192SttTesterHonesty6G.test.ts`, `batch192ManifestSlotsAutoSync6G.test.ts`, `batch195AnthropicByokWebTruthAndBudgetTz6G.test.ts`, `batch191DicomMultiFrameDecomposer6G.test.ts`; `mdlp.test.ts` и `sync.test.ts` переведены на подписанный `issueStaffSession` + `DENTE_DEV_ALLOW_HEADER_ORG = "0"` + `FORCE RLS` (`batch181LegacyOrgHeaderCleanup6G.test.ts` обновлён). *Остаток:* `85` не-spoof API-тестов / `180` вхождений `x-organization-id`, `71` ф. / `78` вхождений `DENTE_DEV_ALLOW_HEADER_ORG = "1"` (**в работе `B201` — 5 тестов**).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = d3ecc3352a`, `DocsSync-Wave20` — `B170/174/175/177/178/179/180/181/182/183/184/186/187/190` ✅):*
> - **✅ `d3ecc3352a` (`B190`, `10/10 mut`, `54/54 PASS`) · `a300145a47` (`B187`, `5/5 mut`, `46/46 regress`, `5/5 ×2`) · `db5b0e18ae` (`B180`, `9/9 mut`, `6/6 ×2`):** `batch175:111` переведён на PostCSS AST; `BARE_TEAL_BG_RE`/`RESTING_BARE_TEAL_BG_RE` SSOT в `htmlButtonAssertions.ts` (`3` сьюта), `AppointmentQuickActions.test.ts:12` (`6 → 7`), `batch187CommsEmptyPcta1AndTealRegex6G.test.tsx`; `radiologyPatientSearchAndTimeline.test.tsx` (`11/11`, 3 режима), `batch180RadiologyIsTodayAndLabelWrap6G.test.tsx`.
> - **✅ `472deaafdb` (`B186`, `9/9 mut`, `6/6 ×2`, `@dental/shared` rebuilt):** `batch186AgentRouterByokAndSharedTail6G.test.ts` (`hardcoded_year_array_or_default: 1 → 0`, `#0d9488` `packages/shared/src` non-test `→ 0`). *Хвост:* `apps/web/src/__tests__/f11bWorkspaces.test.tsx:338`.
> - **✅ `734960a86f` (`B181`, `16/16 mut`, `2× PASS`) · `8d3aa0f0b4` (`B179`, `10/10 mut`, `12/12 ×2`, `batch88 843/46 PASS`) · `4e58599dfc` (`B183`, `9/9 mut`, `relay tsc OK`) · `e77c33677c` (`B182`, `8/8 mut`, `116+` PASS):** добавлены `batch181LegacyOrgHeaderCleanup6G.test.ts` (`FORCE RLS` spoof + `n3EmptyKey`, `check-route-factories PASS`; `mdlp.test.ts` и `sync.test.ts` переведены в `B194 0683b50bf1`, `85` не-spoof API-тестов остаются — `B201` в работе), `batch179UseCbctDicomLoaderDecomposer6G.test.ts`, `batch183RelayFailClosedAndManifestFailover6G.test.ts` (**`runnerLayoutDdl.test.ts` ускорен `9.4s → 1.15s`, ~8×**), `batch182DicomSliceHeaderParserDecomposer6G.test.ts`.
> - **✅ `6d4e079218` (`Batch178`, `4` ф., `4/4 PASS ×2`):** починены `4/4` сломанных сьютов из `B171` (`frontendClinicalWorkflowInquisition.test.tsx`, `chairsideCopilotHUD.test.tsx`, `AppointmentQuickActions.test.ts`, `communicationsMarketingAutonomy.test.tsx`: `primary-fg`, `BARE_TEAL_BG_RE 14/14`, `7` `aria-busy`, `pCTA=1` в `CampaignEditor`).
> - **✅ Новые 6Г-тесты и обновления `B170..B184`:** `batch170PortalPaymentsParity6G.test.ts` (`10/11 mut`, `FORCE RLS` M1, `39/39 + 6/6 ×2`), `batch177ByokKeyLeakAndChatSchema6G.test.ts` (`9/9 mut`, `2× PASS`), `batch175DayConfirmationsMenuAndManifest6G.test.tsx` (`9/9 mut`, `5/5 ×2`; `tier1-feature-coverage.test.ts:892` → `#0f766e`, `systemic-hygiene-baseline.json` `224 → 221`), `batch174PrintA4SemanticResetAndWarranty6G.test.ts` (`12/12 mut`, `4/4 ×2`; `prescriptionCoreBehaviors.test.ts:135` `20 → 19` `+solcoseryl` neg), `batch184CssSemanticFallbacksAndToastDedup6G.test.ts` (`8/8 mut`, `5/5 ×2`; `batch27` и `batch36` переведены на PostCSS AST).
> - **🟡 Открытые тестовые хвосты (`Wave20`, в работе):** **`B187`** (`frontendUiInquisition.test.tsx:71,156`, `consentSSOTSuite.test.tsx:195`, `AppointmentQuickActions.test.ts:12`), **`B189`** (`rot037Uuidv7ShortCodeRegression.test.tsx:675`), **`B190`** (`batch175DayConfirmationsMenuAndManifest6G.test.tsx:111` regex `extractRuleBody`), `B180` (`radiologyPatientSearchAndTimeline.test.tsx:155`), `scripts/config/sanitary-baseline.json:47` (`prodFiles: 12048 < 12629`, тихое окно).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6258a17a4e`, `DocsSync-Wave19` — `B161/162/164/166/167/168/169/171/172/173/176`):*
> - **✅ `6258a17a4e` (`Batch176`, `12/12 mut`, `89/89 cloud-relay`, `HEAD`) · `b35fa0e63c` (`Batch169`, `14/15 mut`) · `123985f0c3` (`Batch172`, `14/14 mut`):** добавлены `batch176RelayAllowedModels6G` (`5/5 ×2`), `batch176CssOkFgZeroAndThemes6G`, `createPortal`-хелпер в `reactHookTestRunner.ts`, `batch169FamilyNdflNonMedical6G.test.ts`, `batch169CopilotNeutralAnd1CRetry6G.test.tsx`; `batch61` мигрирован на PostCSS AST (`5` светлых тем). *Хвосты тестов:* `apps/cloud-relay/tests/runnerLayoutDdl.test.ts` (`10.4–13.8s` timeout), `communicationsMarketingAutonomy.test.tsx` (`2 fail`), `flashVisualR4ChartsTriggersRecalls6G.test.tsx` (`1 fail`), `3` теста с regex `extractRuleBody` (`batch27`, `batch36`, `batch175`).
> - **✅ `da32d733e5` (`Batch167`, `13/13 mut`, `2× PASS`, `HEAD`) · `7ba8ae2a6f` (`Batch173`, `9/9 mut`, `4/4 ×2`, `6/6 ×2`) · `723b98ba47` (`Batch164`, `12/12 mut`, `8/8 ×2`):** запечатаны hard-zero потолки `GLOBAL_MUTATION_NO_CLEANUP_MAX_HITS/FILES = 0` и `HTTP_STATUS_BROAD_RANGE_MAX_HITS/FILES = 0` в `scripts/check-test-safety.mjs` (`ROT-062`), очищен `copy-slop` в `migrationTorture6G.test.ts:180-181` (`2 warn → 0`); добавлены `batch167RelayManifestAndPrivacyStt6G.test.ts`, `batch167AiVoiceSttAndChannelLabels6G.test.tsx`, `batch173MedlegalStampsAndEgiszHeader6G.test.ts` (`FORCE RLS` spoof-тест), `batch173RadUtilsNoPhantom6G.test.ts`.
> - **✅ `c295bc0618` (`Batch171`, `20` ф.) · `05adeb624b` (`Batch168`, `8/8 mut`) · `e3f052b40c` (`Batch162`, `11/11 mut`) · `aae88d40d7` (`Batch161`, `14/14 mut`) · `a44f14a606` (`Batch166`, `12/12 mut`):** миграция `20` веб-тестов на `htmlButtonAssertions.ts` (`scan_disabled_fp 28→0`, `16/20 PASS`, `4` старых → `B178`); калибровка `batch88` (`842→843`), nerve darkroom RGBA, `3` теста стерилизации (`10/10`), починены `canonicalDocumentsModalsAndSections` / `w74WebLocalDateParts3Tz6G` / `visiographFindings`.
> - **🟡 Остаточные тестовые/инфра хвосты (`Wave19`):** `~8` файлов с `includes('disabled=""')` / `<button[^>]*\sdisabled`, `prescriptionCoreBehaviors.test.ts:135` (`20→19`, `B174` в работе), `tier1-feature-coverage.test.ts:892` (`B175` в работе), `radiologyPatientSearchAndTimeline.test.tsx:155` (`B180` в работе), `scripts/config/sanitary-baseline.json:47` (`prodFiles: 12048 < 12629`, тихое окно), `scripts/config/systemic-hygiene-baseline.json:198` (`classBWasteIdentifiers.ts`, `B175`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = origin/main = e5b5ff0336`, `DocsSync-Wave17`)*
> - **✅ `e5b5ff0336` (`Batch159`, `10` ф., `+508/-120`, `13/13 mut KILLED`, `4/4 ×2`, `HEAD`):** `batch159TimelessAdaptersAndChannelLabels6G.test.ts` + `settingsRegistry.test.ts`, `@dental/shared` пересобран чисто (`tsc exit 0`), **`wave14MessagingBotsPortalsFixer.test.ts` снова `8/8 PASS`!**
> - **✅ `ca9c9af08d` (`Batch155`, `13` ф., `+610/-376`) — `check-test-safety` обнулён:** по **`3377`** тест-файлам `global_mutation_no_cleanup_debt` **`13/9 → 0/0`**, `http_status_broad_range_debt` **`2/2 → 0/0`** (потолки на `0` запечатывает **`B164`**!); починены 2 битых импорта в `hiddenProdMinesHm04ToHm17.test.tsx`.
> - **✅ Новые 6Г-тесты и миграции `B150..B156`:** `batch150PrimaryWhiteTailWcag6G.test.tsx` (`14/14 mut`, `10/10 ×2`, `buttonMatrix.test.ts:117` Unicode `…`), `batch151SessionLifecycleParity6G.test.ts` (`164` тестов PASS, `7/7 mut`), `batch153ComponentsCssPrimaryFgWcag6G.test.ts` (`13/13 mut`, `4/4 ×2`), `batch154OneCFieldReqBlankPrintUuidV76G.test.tsx` (`14/14 mut`, `7/7 ×2`, `legalDocumentsInquisition.test.ts:43`), `batch156SomaticBoundaryAndEgiszTz6G.test.tsx` (`7/7 mut`, `2× PASS`, **`10` тестов → `htmlButtonAssertions.ts` SSOT**, `copilotEndToEndWiring.test.tsx` тест 3 починен).
> - **⚠️ `quality-ratchet v2` (`floor prodFiles: 12048 < 12629`):** `32/32` правил чисты (кроме `silent-catch: 1` в `HEAD:apps/web/src/utils/formatters.ts:360`, чинит `B157` в WT), `type assertions = 1359/1510 (-151)`; с коммита `65e7f35e54` удалено/консолидировано **`985` файлов (`889` прод-кодовых)** (`git diff --diff-filter=D`), пол `12629` в `scripts/config/sanitary-baseline.json:47` требует честной рекалибровки L1 в тихом окне.
> - **⚠️ Новые хвосты тестов (`Wave17`):** `batch82CopilotWcagAndDarkSlate.test.tsx:883`, `batch88PatientsScheduleWcag.test.tsx:239`, `cbctTwoClickNerveTracing.test.ts:112,136`, `canonicalDocumentsModalsAndSections.test.tsx:82,130`, `w74WebLocalDateParts3Tz6G.test.ts`, `apps/web/src/tests/visiographFindings.test.ts:204`, `sterilizationBatchingAndErgonomicsInquisitor.test.ts:108,133`, `migrationTorture6G.test.ts:180-181`, ~`30` хрупких `disabled`-проверок из `scan_disabled_fp.mjs`.
> - **✅ Ранее (`1c6a43eca6..598a3b7a06`):** `batch137ReferralQrDynamicCountsAndScannerA11y6G.test.tsx` (`8/8 mut`, `51/51 ×2`), `batch135EffectiveTimezonePart16G.test.ts` (`8/8 mut`, `7/7 ×2`), `batch134DiplomaEgiszChannelsFamily6G.test.tsx` + `batch134ChannelPlaceholder6G.test.ts` (`9/10 mut`, `2× PASS`), `batch133PrimaryFgCbct3800BrandsAndSoap6G.test.tsx` (`10/10 mut`), `batch117W0c2bAdaptiveBoneTails6G.test.ts` (`9/10 mut`, `7/7 ×2`).
> - **✅ Запушен новый `8wx` SSOT-раннер (`04d667cc2a`, `Batch124`, `30/30 ×2`, `11/11 mut`):** **`apps/web/src/tests/helpers/reactHookTestRunner.ts` (`511L`)** — Zero-DOM / Zero-`createRoot` раннер хуков и компонентов React 19 для Node-тестов (`setupMockDom`/`createRoot` `16 → 0`; `0` `as unknown as`).
> - **✅ Новые 6Г-тесты на `origin/main` (`37b45109e2..642519b37e`):** `batch131PaymentsTailAndTz6G.test.ts` + `batch131OfflineBatchAndC14nTz6G.test.ts` (`17/17 mut`, `FORCE RLS`), `batch124StylesZero0f172aAnd8wx6G.test.ts` (`11/11 mut`), `batch129*` (`10/12 mut`, `7/7 ×2`), `batch128*` (`16/16 mut`, `8/8 ×2`), `batch126RadiologyWcagDarkroomAndCascade6G.test.tsx` (`10/12 mut`, `6/6 ×2`), `batch123Patients25TealSoap2fpAdmin6G.test.tsx` (`12/12 mut`, `73/73 ×2`), `batch118OdontogramKnowledgeLoyaltyNetworkNotifWcag6G.test.tsx` (`12/12 mut`, `6/6 ×2`), `batch127ChannelLabelsAndAirFlow6G.test.ts` + `batch127VisitWcag11ThemesAndChannel6G.test.tsx` (`10/13 mut`, `2× PASS`).
> - **✅ `844665fdae` (`B130`, `9/9 mut` SHA-verified) · `1c6a43eca6` (`B132`, `10/10 mut`, `2× PASS`):** `apps/web/src/tests/batch130FinalComponentsTealSweep6G.test.tsx` (`test-source-grep = 0`), `batch39` dual token + `rlsTesterRole` (`pg_roles` + `sync_change_log`).
> - **✅ `check-test-safety.mjs --list-debt` (`Scout-Wave14`, `EXIT 0`):** `3351` тест-файлов, `allowlist_debt=0`, **`12/12 anti_fake_tests = 0/0`**, `conditional_db_skip=0/2`, `silent_db_early_return=0/3`, `global_mutation_no_cleanup=13 hits / 9 files`, `http_status_broad_range=2 hits / 2 files`.
> - **⚠️ Предсуществующие фейлы/хвосты тестов (`2026-12-30`):** **`desktopErgonomicsArtisan.test.tsx`** (`2` фейла, `B123`), ~~`imagingEmptyStateHonesty.test.tsx` (`5`) + `scannerAndOnboardingFrictionlessInquisition.test.ts:117`~~ (**✅ `B137 598a3b7a06`**), **`cbctRomexisHud.test.ts:237`** (`'10 mm'` vs `'10 мм'`), **`cbctAutoArchAndNervePath.test.ts:349`** (`84.3ms vs <=80ms` тайминг-флак, `B117`), **`6` сломанных тестов `PediatricAnesthesiaCalculator`** (`apps/web/src/components/pediatric/__tests__/`; прод-код удалён в `05ba906352`), **`apps/web/src/tests/knowledgeBaseHub.test.ts`** (2FP снос в `30d65a6b26`), **`EgiszModulesIntegration.test.ts:84`** + **`wave7ScheduleBotsTelephonyTimezones.test.ts:101`** (в работе `B146`), `EgiszBlankPermissionsWidget.test.tsx` (обновлён в `B134`).
> - **Живой `check-test-safety.mjs` (`2026-12-30`):** `allowlist_debt=0`, **`global_mutation_no_cleanup_debt=13 hits in 9 files`**, **`http_status_broad_range_debt=2 hits in 2 files`**, `conditional_db_skip_debt=0/2`, `silent_db_early_return_debt=0/3`; **`4` `readFileSync` PostCSS-теста** (`batch127..130`).
> - **✅ Новые 6Г-тесты (`origin/main`, `05f63fd76e`..`5c14a5b05f`):** `batch125AiBundleDay1PriceHonestyAnd804n6G.test.ts` (`11/11 mut`, RLS), `batch122LabBatch36HqTzOrthoDarkroomTints6G.test.tsx` (`12/13 mut`, `45/45 ×2`, усилены **`batch83AnalyticsWcag6G.test.tsx`** и **`batch36DarkPrimaryTextSweep.test.tsx`** + `batch108AuthNetworkAutopilotWcag6G.test.tsx`), `batch116PaymentsInvoiceIdCoalesce6G.test.ts` (`943L`, `14/14 mut`, `FORCE RLS`), `batch119W0c2cAffineGainSoftVacDefaults6G.test.ts` (`11/11 mut`), `batch114BookingTopBarClinicalStudiosWcag6G.test.tsx` (`9/9 mut`), `batch121DmsFakeProfileBotQrTz6G.test.ts` (`10/10 mut`, починен `dmsClaimRegistryExport.test.ts`, обновлён `omnichannelBotDialog.test.ts`), `batch120DentalProtocolsDeBrandAndOrtho804n6G.test.ts` (`12/12 mut`, `60/60 ×2`), `batch115DefaultsDeadCssDdiPrintBrands6G.test.tsx` (`11/11 mut`, обновлены `InsuranceContractsPanel.test.tsx`, `doctorCbctSettingsDefaults.test.ts`, `batch100Settings2fpContrastAndCopy6G.test.tsx`), `batch112GlobalStylesAccentFg6G.test.ts` (`9/9 mut`), `patientRecordsDoctorJoinAndAdminLabel6G.test.{ts,tsx}` (`10/10 mut`).
> - **⚠️ Открытые тестовые / инфра хвосты (`2026-12-30`):** **`batch39DarkSlateTokensContrast.test.tsx:296`** (тест ждёт старый `--dbw-primary: var(--primary-text)` под правильный `bookingThemes.css:9-10`), **`confirmationTicketAndNotice.test.tsx:16`** (проверить `.ICS` / `dbw-ticket-pill`), **`apps/api/src/tests/support/rlsTesterRole.ts:41-88`** (транзакционный `NOLOGIN NOSUPERUSER NOBYPASSRLS` helper — проверить область `GRANT`), `scripts/check-encoding.mjs` (**обновление:** `--files` / `--files=` уже поддерживается на `:376,385,463-467`!).
> - **Предыдущий срез (`HEAD = 720592d4ef`, `Batch63 a7f7e7bedf` + `Batch70 720592d4ef` + `Batch69 c50dfc4691`):**
> - **✅ `a7f7e7bedf` (`Batch63`, `8` ф., `+680/-66`, `7/7 mut KILLED`):** **`check:route-callers EXIT 0`** (`0` сирот, `226/226` дублей), **`route-topology 11/11`**, **`warmStandbySnapshotProducer 6/6`**, **`botStudioModal 9/9`** (`PASSED WITH SKIPS: gitleaks(бинарь-не-найден-в-PATH) check:i18n(no-i18n-staged)`). *В работе `Batch78`: `hasMore` цикл, `twainWiaScannerBridge` очередь, `isAbortError` SSOT.*
> - **✅ `720592d4ef` (`Batch70`, `14` ф., `+135/-69`, `9/9 mut KILLED`, `tsc-shared Exit 0`):** `clinicalPricelist`, `clinicalSoapMasterCatalog`, `order804nRegistryDecomposition`, `orthopedicProtocols`, **`clinicalHelpModules.test.ts`** (починен), `check-staged-safety.test.mjs` (`A16.07.011`).
> - **✅ `c50dfc4691` (`Batch69`, `18` ф., `+614/-77`, `9/9 mut KILLED`):** `roleRegistry.test.ts` (`127L`), `securityRbac.test.ts`, `radiologyFixerDefects.test.ts`, `telegramStaffCockpit.test.ts`, `h57d1AuthSessionsSecurity6G`, `settingsWorkspaceShellS3A`.
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = d016582b0d`, `check-migration-drift` + `08AA` + `Batch 11`):**
> - **✅ `d016582b0d` (`scripts/check-migration-drift.mjs` + тест, `1886 ms`, `5/5 ×2`, `3/3 mut`, `205/205`):** ловит новые таблицы без `PK`, missing `UNIQUE` и невалидные `ON CONFLICT` таргеты (`EXIT 1`), предупреждает о `17` legacy PK + `4` UNIQUE до `ROT-DDL-0365` (FK-гард пока в бэклоге).
> - **✅ `bf519632df`:** **`phantom-actor-fallback = 0`** (старый блокер `4 > 2` в `scripts/tests/quality-ratchet.test.mjs:360` снят).
> - **✅ `b27bdd69a3`:** `payrollLaborCode137AndWarranty6G`, `doctorPayrollPieceRate`, `payrollCalculationsRealDb`, `clinicRolesAndAccountantE2E` (`×2 PASS`, `7/7 mut`).
> - **✅ `c0522137a6` (`scheduleMutationGuard`, 2FP снос, parity `derInt`):**
>   * Обновлён контракт **`apps/api/src/tests/routes/scheduleMutationGuard.test.ts`** (`POST /api/appointments`: `401 / 403 / 400 / ok`).
>   * **`git rm apps/web/src/components/inventory/__tests__/autoBomShiftCloseDisposal.test.ts`** (2FP-снос мёртвого теста).
>   * Добавлен поведенческий parity-тест `shared ↔ windows` `derInt` в `installer/tests/crossOsInstallerParity08V.test.ts` (`+90L`).
> - **✅ `53503f2cf8` + `2da1607bd0` (очистка остатков `vitest`):** удалены `apps/web/src/types/vitest.d.ts` (`2da1607bd0`), `312`-строчный `vitest`-шим в `apps/web/testCssStub.mjs` (`-312` строк) и правило `/vitest\.d\.ts$/` в `scripts/lib/code-health-ast.mjs` (`53503f2cf8`).
> - **✅ `d8d979a522`:** починен `apps/api/src/tests/dicom/picassoIngestStress.test.ts` (mock `orderBy` + 4D тест), выровнены `documentsSSOTSuite`, `documentsStudioSSOT`, `hardcodedYearsAndFakeInnRegression` (`7 suites ×2, 5/5 mut`).
> - **🟡 Открытые тестовые/инфра хвосты (`2026-12-29`):**
>   * *(Закрыто в `bf519632df`: `phantom-actor-fallback = 0`, блокер `quality-ratchet.test.mjs:360` снят.)*
>   * **`scripts/check-encoding.mjs:371`** поддерживает только `--staged`, НЕ поддерживает `--files` (в работе `ac0df818`).
>   * **`apps/web/src/components/finance/__tests__/cashierSSOTSuite.test.tsx`** — **`14/18`** (`4` падения устаревших ассертов в HEAD: `#3` checkout heading, `#11` `generateFiscalTapeText`, `#13` `"Оплатить и напечатать чек"`, `#15` `"Студия кассы и чеков"`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 733a39daaf`, Batch 9: `719d3ef625` + `74d840c084` + `6d9fd84c71` + `13b02412ea` + `2005eec6cc`):**
> - **✅ `apps/web/src` — 100% `node:test` (`0` `from "vitest"`!):** `719d3ef625` (`39 → 21`, `129/129 ×2 PASS`) + **`74d840c084` (`21 → 0` + `3` шима `vi`/`expect`, `163/163 ×2 PASS`; сверено `git grep`: `0` файлов `from "vitest"`!)**. `apps/api/src` динамический `import("vitest")` = **`0`**.
> - **✅ `API_TSC_EXIT=0 @ 4096 MB` + 3 API TS-шарда `0 / 0 / 0`:** `tsconfig.tests.{routes,domains,rest}.json` = `0 / 0 / 0` (`5d29405c8f`, `9310636db2`).
> - **✅ `scripts/check-scripts-budget = 205/205` (`missing=0, disposable=0`):** в `6d9fd84c71` учтены `scripts/art/{align,bake}-odontogram-*`, `css_important 1878 → 1873`.
> - **✅ `13b02412ea`:** `pricelistScannerRealWorldBenchmark.test.ts` **`12/12 ×2 PASS`**.
> - **Открытые тестовые/TS хвосты:** `apps/web/src/types/vitest.d.ts` (ждёт `WEB_TSC_EXIT=0` перед `git rm`), `apps/api/src/env/requiredEnv.ts:188,194` (`env.VITEST` / `/vitest/`), `modules.d.ts`, `NotificationBell` Zustand v5 SSR `callHistory`, `14` скрытых `vi`/`expect`-шимов (`237997da`), 2FP `autoBomShiftCloseDisposal.test.ts` + `wave134AutoVisitBomEngine.test.ts` (`3a078cf3`), `coreflowR3Fixes6G`/`coreflowR4FinalFixes6G`/`trainingTourHeaderAndTracks` (`FAIL 4/6, 3/5, 3/4`) + `cbctCurvedViewportHandlersDecomposition.test.ts` (`221a7ee5`), `baseline804nStatutorySuite.test.ts:52` (`"несъемной"`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 8aa72932a5`, Batch 7 `ef7e386bff..8aa72932a5` + Batch 6 `0ad2fed5cf..327eea15e6`, `DDL 0364 APPLIED`, next free `0365`):**
> - **✅ `3b788aa9ba` + `173acb0f5d` + `ef7e386bff` — прогресс 3 шардов `apps/api/tsconfig.tests.{routes,domains,rest}.json` (ОБЯЗАТЕЛЬНО `--max-old-space-size=4096`!):**
>   * **`tsconfig.tests.domains.json`: `145 → 73 → 0` ✅** (`290ce5875a` + `3b788aa9ba`, **`36/37 ×2 PG18 pass`**; `ea7d79606e` закрыл `helium210 #4`!).
>   * **`tsconfig.tests.routes.json`: `89 → 27 → 1`** (`6d2da36985` + `173acb0f5d`, **`23/23 ×2 PG18 pass`**; осталась `1` стоп-зона `apps/api/src/tests/routes/cbctInitialScoutAndOpg.test.ts` у `3b35664a`).
>   * **`tsconfig.tests.rest.json`: `104 → 32`** (`ef7e386bff`, остаток в работе у `b1afd0c3`; суммарно по 3 шардам **`338 → 33` ошибки**!).
> - **🔴 `vitest`-сироты в `apps/web/src` (после перевода `treatmentPipelineDecomposition.test.tsx` в `8ebad7b3fb`):** точным замером диска найдено **`66`** файлов с `from "vitest"` (**`70`** файлов с токеном `\bvitest\b`; `0` в `apps/web/tests`; *в брифе фигурировала оценка `76` — зафиксирован факт диска!*).
> - **⚠️ Ловушка `apps/api/src/tests/support/fixtureOrganizations.ts:303,408`:** таблица `audit_events` append-only (у роли приложения нет `DELETE` с миграции `0161`, `42501`), поэтому тесты со статичным `fixtureUuid`, пишущие в `audit_events`, падают с **`23505 organizations_pkey`** на 2-м прогоне `×2`!
> - **✅ Новые/обновлённые тесты Batch 7 (`ef7e386bff..8aa72932a5`):** `calendarMonthsAndWaybillFefo6G.test.ts` (`06df09817d` + `8aa72932a5`), `visiographManifestPriority.test.ts` + `cashFlowModalFormat.test.ts` + `treatmentPipelineDecomposition.test.tsx` (`8ebad7b3fb`), `warehouseLayer0B3.test.tsx` + `radiologyLayer0B3.test.tsx` (`f355d421f0`), `telegramBotPresetsEngine.test.ts` + `triageService.test.ts` + `mobileDocumentsHub.test.tsx` (`1551d94293`), `telegramReferralLoyalty.test.ts` (`173acb0f5d`), `universalOpgV11Core.test.ts` (`67a3c772ed`, `+123L`), `patientReplyAlertsAndUnlinked6G.test.tsx` + `sqliteWasm50kBench6G.test.ts` (`31704348da`), `publicOriginHardening6G.test.ts` + `loyaltyBonusTtlExpiration.test.ts` (`93532eb647`), `check-copy-slop.test.mjs` (`cdcabd6f28`).
> - **⚠️ Важно про `scripts/check-encoding.mjs` (сверено по коду `:370`, `:349-368`, `:463-497`):** скрипт **игнорирует позиционные аргументы путей**! Флаг — только `--staged` (`process.argv.includes("--staged")`); без него вызывает `filesToCheck()` → `git ls-files --cached --others --exclude-standard -z` и сканирует **всё репо** (из-за чего таймаутил при передаче отдельных файлов!). Для быстрой проверки своих правок используй `--staged`.
> - **✅ Новые и обновлённые тесты Batch 6 (`0ad2fed5cf..c1239ce9ec` + `6f5f15c160`/`ba1b89ba3f`):** `originTailAndWhitelabel6G.test.ts` (`c038bc4abc`), `publicOriginHardening6G.test.ts` (`6f5f15c160`, больше НЕ untracked!), `waveV3B3UnitMarginSupplyAndEdo.test.ts` + `localImagingOrganizerWarn.test.ts` + `useVisitSpeechRecordingWarn.test.ts` + `callAudioPlayerDecomposition.test.ts` + `showcaseHonesty.test.ts` (`e02ff04109`), `invoicesToolbarMobile.test.tsx` (`273ce621d9`), `hardwareServicesFacade.test.ts` + `cbctUiDockControls.test.ts` (`0ad2fed5cf`), `GlobalToast.test.tsx` (`36b0064372`), `workspaceTopbarActions.test.ts` + `warehouseOverdraftAlertAndTransfers.test.ts` + `smartSequentialVisitsEngine.test.ts` (`cf3e954967`), `inventoryRedTeamBOMAndInvoices.test.ts` + `clinicalWriteoff.statutoryActs.test.ts` + `procedureBomEngine.test.ts` (`9849cd8aa8`), `settingsSourcesDicomPg18.test.tsx` + `consumablesBatchWriteoffDecomposition.test.tsx` (`3bdc15c17e`), `i18nSettingsV2Persistence6G.test.ts` + `telegramReferralLoyalty.test.ts` + `telegramPlanCloserRoutes.test.ts` + `settingsWorkspaceShellS3A.test.tsx` (`c1239ce9ec`).
> - **✅ `70c94a3690` (`d.ts` Fastify в 3 шардах), `950be1516e` / `a490b18cd2` / `c435e18f2a`:** см. прежний срез ниже (`validation.test.ts +47`, `neuralCommentaryCascadeRfFailover.test.ts`, `inventoryBatchDeduction.test.ts`, `emrProtocolEngine.test.ts`, `treatmentPlanStagesMining.test.ts`, `brandingQuickWinsAndEmbed6G.test.tsx`, `useEffectiveMaterialStack.test.tsx`).
> - **Открытые тестовые хвосты (`2026-12-29`):** `apps/web/src/tests/bookingPolicyAndPatientState6G.test.tsx:112` (ждёт `"Минимум часов до приёма"`, а в `BookingAntiSpamCard.tsx:60` `"Когда закрывать запись"`); `apps/web/src/components/workspace/__tests__/workspaceRoleSpecialization.test.ts:74-75` (`"043/у"`); `apps/api/src/tests/loyaltyBonusTtlExpiration.test.ts:422` (`created_by_id`, в работе у `49d01aa3`); **`Scout-Wave4`:** `sterilizationAutoclaveBatchReporting.test.ts` (`0` хитов `exportForm257ToCsv`), `FinanceLedger.tsx:67,69` (чисто в `web tsc = 0`).
> - **Предыдущий срез (`HEAD = d40cf95168`, `Wave2B ModelManifestV2 + speechLive`):** `tts_cloud`/`stt_live_translate`/`thirdPartyStt`/`providerDefaults`, live `getActiveDefaultGeminiBidiModel()`, фикс `buildModelAvailabilitySummary` (`idx === 0` deprecated bug); **`109/109 ×2 PASS`, мутант `KILLED`**.
> - **✅ `Dual-Stream Log + 14 nil-UUID + 4 Stale API Tests` (`428329f18b`, `18` ф., `+199/-64`):** **`silent-catch: 1 → 0`** (`cbctDualStreamOrchestrator.ts:132`), **`nil-UUID: 15 → 0`** в `apps/api/src/tests/` (остался лишь коммент `dashboardOrphanClinicSession.test.ts:28`); починены **`4` теста → `×2 PASS`**: `infraP1SecurityAndRlsProof`, `treatmentConsumables`, `billingQuery`, `telegramBotPresetsEngine`.
> - **✅ `KKT/1C 502/400 + BE DICOM + Backup Prune` (`eb1764d859`, `11` ф., `+436/-37`):** `cloudKktRoutes 502`, `enterpriseData1cRoutes 400` (+ `enterpriseData1cXmlParser.pure.ts`), BE DICOM (`firstFramePixelParser.ts` + `dicomTagCoreReader.ts` PS3.10 §7.1 + `dicomBitsAndPaddingParity.test.ts`), пакетный `pruneOldBackups()` + **`DENTE_BACKUP_MODE=off`** (`backups/` накопило **`117 506` ф. / `7 012` брошенных орг**); **`apps/api/tsconfig.tests.json` OOM (`1 069` API-тестов, `4085.2 MB`)**.
> - **✅ `Sanitize 500 Leaks (10 API Routes) + 3 Stale Tests` (`b1327ea76c`, `14` ф., `+442/-71`):** `publicApiErrorMessage(err, 500)` на `10` роутах + `wave7OnRouteClinicalMigration`, `revenueAutopilotAndCockpit6G`, `communicationsOutbox` + новый `dentalLabRoutes.test.ts`; **`9/9` сьютов `×2 PASS`, мут. `KILLED`**.
> - **✅ `ApiDicom + 6 Web LUT + WebGL Pano Isotropy` (`3e661ce2b8`, `18` ф., `+1441/-67`):** SSOT `packages/shared/src/imaging/dicomSampleDecode.ts`; **`3/3` мут. `KILLED`, `25/25 ×2` API/shared, `93/93 ×2` web**. *(Ранее `48ae5078a4`: `hotReloadManifestModels6G 5/5 ×2`, мут. `KILLED`.)*
> - **Открытые тестовые хвосты (`Scout 843faefb`):** `5` nil-UUID тестов вне `apps/api/src/tests/` или свежих сьютов, `sberbankAndScheduleCases:341`, `classBWasteHtmlFormat.js` missing (`helium188HardcodeAndXss.test.ts`).
>
> **Срез синхронизации `2026-12-28` (`HEAD = origin/main = 7c82ddc939` + `V31` guards):**
> - **✅ `GuardHardener V31` (`2dd4103b`, `scripts/` `205/205`, `--self-test 100/100`, `backend-rot 24/24 ×2`, `staged-safety 74/74 ×2`, `cbctRamPerfArmor 6/6 ×2`, `4/4` мут. `KILLED`):**
>   * **`tenant_mutation_returns_4xx_or_catches`** — встроен в `scripts/lib/backend-rot-rules.mjs`, diff-блок **`ANTI_BLIND_TENANT_MUTATION_TX_REPLY`** в `check-staged-safety.mjs` (`// dente-allow-tx-reply: <причина>`, 0 file-allowlists), legacy-счётчик в `check-backend-rot.mjs` (**`77` ф. / `333` хита: `3` `catch` без rollback + `330` direct `400/404/422`**, **`Batch 5 = 0/11`**!).
>   * **`cbctRamPerfArmor.test.ts:627`** (`gl.uniform2f` mock с проверкой `u_huCal` и 4 полей `CbctHuCalibrationResult`) — **`6/6 ×2 PASS`**.
> - **✅ `WebTsc 39→3` + триаж `17` untracked тестов (`7fa9c4ff36` + `39276016ce`):** `apps/web tsc @ 4096 MB` снижен **`39 → 3`** (`cbctCollagePngEncoder:8` закрыт удалением заглушки `fflate` в `modules.d.ts:69-95`). *(Ранее `8d31c513` закоммитил `6` живых зелёных тестов.)*
> - **✅ `GuardHardener V30` (`52f9dec82f`, `0b7b01c9`, `scripts/` `205/205`, `--self-test 99/99`, `backend-rot 23/23 ×2`, `96/96 ×2`, `M2/M3 KILLED`):**
>   * **`eq_uuid_col_unvalidated_non_uuid`** — встроен в `scripts/lib/backend-rot-rules.mjs`, diff-блок в `check-staged-safety.mjs` (`ANTI_BLIND_EQ_UUID_COL_UNVALIDATED_NON_UUID`), `3` legacy `?? ""` в `check-backend-rot.mjs` (`--list eq_uuid_col_unvalidated_non_uuid`; исключены `text clientMutationId` и `varchar(32) mkbCategories`).
>   * **`ZOD_BRAND_DEFAULT_RE`** (`check-staged-safety.mjs:633`) — добавлен латинский **`Septanest`** (`0` FP).
>   * **`route3bPortalR3Fixes6G.test.tsx:265`** — обновлён под живой `BookingSlotGrid` (`8/8 ×2`, дрифт после `491f872110`). *(4 UI-файла `V30`: `DenteSelect` width SSOT + `ExecutiveAnalyticsStudio*` + `MedLegalRisksTab` ждут 4-State PNG `docs/proofs/v30-ui-fixes-r1/`!)*
>   * **Pre-existing блокер `check-backend-rot.mjs`:** `apps/api/src/routes/imaging/fioBinding/bindingOrchestrator.ts:63` (`duplicate_escape_like_pattern_clone: 1/0`).
> - **✅ `GuardHardener V29` (`a808c84880`, `scripts/` `205/205`, `--self-test 99/99`, `103/103 ×2`, `3/3` мут. `KILLED`):**
>   * **`node scripts/check-staged-safety.mjs --check-clean-clone`** — строгий `Exit 1` при любом `tracked → untracked` импорте в прод-коде (default staged блокирует только newly-staged `+import` к незастейдженному untracked).
>   * **`.agents/skills/visual-audit-pipeline/scripts/dom-xray-probe.mjs`** — починен вызов `runDomXrayProbeInPage()` без аргументов (раньше бросал `TypeError`, который маскировался как `xrayBlockersCount: 0`), `overflow-x: clip`, 3-дочерние кнопки, не-обрезанные flex-`<span>`, `::placeholder` и возвращается `ellipsisCount` (dedup).
>   * **`scripts/check-copy-slop.mjs:1079`** — добавлен латинский `Septanest` (`--all`: `errors=0`, `warns=88`).
>   * **Web-тесты с CSS-импортами:** запускать с **`--import ./apps/web/testCssStub.mjs`** (напр. `route3bPortalR5Final6G.test.tsx`, `flashVisual5BlocksFix6G.test.tsx`).
> - **✅ `WarehousePhantoms R2+R3 ACCEPT` (`1e422469ab`, `38` ф., `9.8/9.8/9.7/9.6 | Текст 9.8/10`) + `cbct,inventory` (`4b37493ec1`):** `cbctPanoramicMath.test.ts` (`23/5 → 28/0 ×2`), `cbctInitialScoutAndOpg.test.ts` (`13/13 ×2`, изолированы все 13 `tx.select`), `packageMultiplierFefoInquisition.test.ts` (`criticalThreshold: null` `2/2 ×2`).
> - **✅ `BrandClassB V28` (`74fd2d705c`):** `loyaltyEngine.test.ts:354` (RFC 4180), `demoTreatmentPlanItemsSeeder.test.ts:71` (`fixtureOrganizations.ts` `sweepSyncArtifacts()`), `patientClinicalSafety.test.ts:131` (`121/121 + 12/12 + 20/20 ×2`, `2/2` мут.). **Важно:** `patientAllergySafetyIntegration.test.ts` и `patientPlanView.test.ts` запускать с `--import ./apps/web/testCssStub.mjs`!
> - **✅ `CbctPass2-ProdWiring` (`f4c3255f0f`) + `CbctV5.3` (`3867b47315`):** `cbctPass2ModularOrchestrator.test.ts` (`7/7 ×2`), `cbctInitialScoutAndOpg.test.ts` (`13/13 ×2` последовательно; параллельный флак `:1837,1880` чинит `fe94f555`), `cbctInitialScoutPanel`/`AndSlicer` (`12/12 ×2` с `--import ./apps/web/testCssStub.mjs`), `cbctPanoramicFilmGrade` (`65/65 ×2`).
> - **✅ `BookingAndOrtho R2 ACCEPT` (`9c976e47a6`):** `38/38 ×2`, `12` PNG `docs/proofs/booking-and-ortho-r2/`.
> - **✅ `BrandClassB V27` (`069c2e04c5`) + `onHandlerError` (`e094b77198`):** `phantomIcd10ZeroAndPrintXss6G.test.tsx:21` (`7/7 ×2`), `waveS5bS6SettingsConfigBundle` (`8/8 ×2`), `waveV2V5ClinicalAiBrain` (`7/7 ×2`).
> - *Ранее (`HEAD = 8fc03cef92`):*
> - **✅ `Guard-Hardener V26` (`c63af6c246`, `scripts/` `205/205`, `4/4` мут. `KILLED`, `--self-test 98/98`, `check-staged-safety.test.mjs 71/71`, `check-copy-slop.test.mjs 18/18 ×2`):** `ZrO2` FP снят в `check-copy-slop.mjs` (конфликт SSOT с `ui-purity-rules.mjs:4156`/`check-i18n.mjs:238`), `DEFAULT_ITEMS`/`tags`, `7` Class A путей (`classBFiles=47 / classBFindings=92`), AST `non_404_legacy_fetch_fallback` (4 формы, `1` живой баг `useBookingDoctorsQuery.ts:50`).
> - **✅ `0fc6568d6c` (`ClinicMaterialStack` SSOT):** `clinicMaterialStack.test.ts` + `settingsRegistry.test.ts` (`11/11 ×2`), `clinicMaterialStackIntegration6G.test.ts` (`4/4 ×2`, `3/3` мут.); **стороннее падение `neon12FullCrmAgentCoverage6G.test.ts:1140` (`log_pso_batch`, `8/9`)** взято `#4 e4b6cd50`.
> - **✅ `8fc03cef92` (`CbctInitialScoutPanel` + `cbctVlmSanityGuard`):** `24/24 ×2`, `5/5 ×2`, `7/7`, `4/4` мут. `KILLED`, `check-fetch-response-guard` PASS (`10893` ф.).
> - **✅ `6691186d56` (`BrandClassB` 12 нейтральных ф.):** `135/135 ×2`; **причина падения `clinicalSoapAnesthesiaAndOdontogram.test.ts:10`** — `calculateAnesthesiaCarpulesSafety` удалена в `268414d9ef` (Мандат `8y`), чистка в работе `#1 614a78a0`.
> - *Ранее (`HEAD = 671d22e101`):*
> - **⚠️ Память `tsc` (`2026-12-28`):** **`apps/api tsc --noEmit` вырос выше `3072 MB`** (на `3072` падает OOM `exit 134`, `3063.2/3076.5 MB`) — запускать строго с **`--max-old-space-size=4096`** (как в `apps/api/package.json:11`, `Exit 0`!). **`apps/web tsc --noEmit`** также требует **`4096 MB`** (на `3072` OOM `134`).
> - **✅ Починены тесты (`2026-12-28`):** `batch1R4FixesBehavior.test.tsx:326,570`, `standaloneClinicalBundlesAndFixes6G.test.tsx:188`, `domain60DentalLabFixer.test.ts:180` (`824238bea5`), `baselinePricelistCatalogSuite.test.ts`, `pricesCatalogModularStylesAndDom.test.tsx`, `managerSanitizationAndMessages.test.ts` (`82256de4f5`), `clinicalEvidenceChip.test.tsx` (`f5bd2e0204`, `23/23 ×2`, `5/5` мут.), `syncWatermarkPruning6G.test.ts` (`671d22e101`, `5/5 ×2`). В работе: `baseline804nStatutorySuite.test.ts:8` (`30` vs реальных `33` услуги в `apps/api/.../pricelist.ts`).
> - **✅ `Guard-Hardener V24` (`2b84f08be8`, `scripts/` `205/205`, `4/4` мут. `KILLED`, `100/100 ×2`, `--self-test 97/97`):** закрыт ложно-зелёный баг `--files a.ts,b.ts` / несуществующих путей в `check-staged-safety.mjs` (`--files=`, bare `--files`, `validateExplicitFiles` → строгий **`Exit 2`**) и `check-copy-slop.mjs` (`validateExplicitCopySlopPaths` → **`Exit 2`**; `check-encoding.mjs`/`check-ui-purity.mjs` проверены — не принимают `--files`). В `scripts/dente-cli.mjs` (`npm run dente:doctor`) добавлен `checkIndexBloat()` (`>= 1 MiB` и `ratio >= 20×`). PG18 `REINDEX TABLE CONCURRENTLY` освободил **`−282.99 MiB`** на 3 таблицах (`migration_staging_records 187.91→0.25 MiB`, `visits 33.06→0.58 MiB`, `patients 65.91→3.06 MiB`).
> - **✅ `Guard-Hardener V23` (`4e1ed3613c`, `scripts/` `205/205`, `5/5` мут. `KILLED`):** (1) `VISIBLE_BRAND_PROP_RE` (`scripts/lib/ui-purity-rules.mjs:4181`) расширен на `materialsHeadline|name` с исключением `dentalGrammar` (`7` web + `1` shared legacy); (2) **`duplicate_responsive_span_text`** diff-blocked в `check-staged-safety` (`141` legacy в `77` ф. report-only). Починены **`f11aPrintEngineCutover6G.test.tsx`** (`4/4 ×2`, `44s → 21s` — запускать `apps/web` тесты с `cwd=apps/web --import ./testCssStub.mjs` и чистить таймеры `DentePrintEngine`!), **`printHtmlXssBatch2AndSurgeryNull6G.test.tsx`** (**`18/18 ×2`**), **`flashVisual5BlocksFix6G.test.tsx` `#4/#5`**, **`w08SettingsApiRbacAndDirtyBar6G`** (`5/5 ×2`, не зависает!), **`sterilizationAutoclaveBatchReporting`** (`2/2 ×2`, `exportForm257ToCsv` уже вычищен!).
> - **✅ `Guard-Hardener V22` (`6a65d074fb`, `scripts/` `205/205`, `0` новых `.mjs`):** вшиты `3` детерминированных сторожа — (1) **`css_nav_animation_both`** (brace-aware CSS-парсер `scripts/lib/ui-purity-rules.mjs:4666+` против `animation: ... (both|backwards)` на `.nav-item`/`.sidebar`/`[role="navigation"]`), (2) расширение **`cyrillic_ascii_word_boundary`** (`scripts/lib/backend-rot-rules.mjs:2323+`) на `scripts/`, `electron/src/`, `apps/website/`, `control-plane`, `cloud-relay` (починены `ui-purity-rules.mjs:45,3787`, `build-ssg.tsx:464-465`, `clinicalTriageEngine.ts:351`; остался `1` прод-хит в стоп-зоне `#4` `clinicalProtocolsMatcher.ts:71`), (3) **`case_collision_filename`** (`scripts/check-staged-safety.mjs:5902+`, `O(N)` `Map`). **`4/4` мутанта `KILLED`**, `--self-test` **`97/97`**, `scripts/tests/` **`121/121 ×2`**, `shared` V21 бренды `48 → 4`, `icd10MatchingEngine.test.ts:28-32` починен (`146/146 ×2`).
> - **✅ Зелёные волны `2026-12-28`:** **`65b94f565e`** (`warehouse-storno-invoices` R5 **`ACCEPT 9.6/9.6/9.6`**, `64/64+31/31+26/26 ×2`), **`9da30d0806`** (`doctor-sidebar-sync` R5 **`ACCEPT 9.7/9.6`**, **`8/8` Iron Gate**, `36/36 ×2`), **`8c5bfa2ff7`** (`demoTreatmentPlanItemsSeeder.test.ts` `×2`, `invoicePaymentsAggregation`/`invoiceItemsRestoration` `×2`, `34/34`), **`60b02007e9`** (`medlegalServerRbacParity6G` `7/7 ×2`, `3/3` мут. FDI, `h49P3OdontogramIntegration6G` `10/10 ×2`). *(Старый срез `98bbb7a64d`: `2a5d9cb7e8` `32/32 ×2`, `d1c6b1744b` `A1–A5`, `b5eae6bc4e` `131/131 ×2`, `449cf420ca` `47/47 ×2`, `6169b1e4d2` `52/52 ×2`, `98bbb7a64d` CBCT V3.1 Lab `ACCEPT 9.5/10`.)*
> - **🔴 Честный реестр ЕЩЁ НЕ закрытых красных тестов (`2026-12-28`):** `surgeryProtocols.test.ts:28,107`, `pediatricAndClinicalDocumentsInquisition.test.ts:145,200`, `redteamFixerCopilotInvariants.test.ts` (`#3/#4`), `marketingRomiTable.test.tsx`, `kraftPackage.test.ts` (кандидат на 2FP `git rm`), `doctorShiftRoleSeparation.test.tsx:40`, `i18nShellAndAuthI2A6G` (`#2` vs `DemoTourSelector.tsx`), `cbctAutoArchEngine.test.ts:616`, `f13RoleScreenAuditMatrix`, `horizonV1AiBrainVaultAndVision` (коллизия фиксированного UUID в параллельном запуске), **`apps/web/src/tests/sterilizationAutoclaveBatchReporting.test.ts:7`** (`SyntaxError: @dental/shared does not provide export 'exportForm257ToCsv'`, нашёл `2e0196fa`).
> - *Ранее `2026-12-27 (Wave 3, HEAD = 00f41f7d16 → a9b0f39be8)` (`Guard-Hardener V20`):* **`00a6a84584`** — `--iron-gate` **`5 → 8`** (`check:copy-slop --staged`, `check:ui-purity --staged`, условный `check:i18n`), **`max-[768px]`**, **`rtl transform`**, multiline Zod brand, **`8/8` мутантов `KILLED`**, **`205/205`**; **`a9b0f39be8`** — `copy-slop 28→3`, `max-[768px] 8→0`, `pCTA=1`. **Закрыты Slot #6 (`×2 PASS`, `34/34`):** `clinicChairQuickCreateAndMobileAppGuard6G.test.tsx`, `quickExpenseAndManagerialPnlInquisition.test.ts` (`#4`), `waveF1OutsideZeroUiAndSanpinHygiene.test.ts`, `demoModeIsolationInquisition.test.ts` + `demoShowcaseHotPathInquisition.test.ts`.
> *Ранее (`Wave 2, HEAD = 63b015aa4e`):* `scripts/` **`205/205`**, **`7/7` мутантов `KILLED`**, добавлены: `VISIBLE_PROP_KEYS +code/+full`, `ai_hardcoded_domain_count=0`, `web_font_mono_money_slashed_zero=206/95`, `ANTI_BLIND_ZOD_BRAND_DEFAULT=3`, `MAX_MULTIPLE_IMPLEMENTATIONS 231 → 230`. В очереди **`Guard-Hardener-V20`**: `max-[768px]:` (`3` прод + `2` теста), бан несуществующего Tailwind `rtl:` (`0` живых остатков → `.dente-rtl-mirror-icon`), неслойный CSS vs `hidden sm:flex`. `check-copy-slop --all` legacy: **`28 errors / 140 warns`**. Pre-existing test fails (на контроле): `patientCabinetSheetsAndPrints.test.ts:101`, `flashVisual5BlocksFix6G.test.tsx:10`, `doctorPieceRateWalletView.test.tsx:18`, `demoModeIsolationInquisition.test.ts:342,352` (`"Д-р Соколов А. В."`), `flashVisualR4ChartsTriggersRecalls6G.test.tsx:35` (`cleanTemplateTextAroundChips`), `clinicChairQuickCreateAndMobileAppGuard6G.test.tsx` `#1/#4/#5`. *(На диске починены `rot034Wave1ClinicalWiring6G.test.tsx` `6/6 ×2` и `agentSessionRoutes.test.ts` `7/7 ×2` + мутация `KILLED`.)*
> **Срез синхронизации `2026-12-27 (HEAD = 7357a2bceb)` (`Guard-Hardener V18`):** `scripts/` **`205/205`**, **`7/7` мутантов `KILLED`**, вшиты правила: `acquiring ?? 0n`, `768px 1px-trap`, `navLastItemVisible` и `sticky z-20 occlusion`. **Важно про web-тесты:** использовать `--import ./apps/web/testCssStub.mjs` (НЕ `./apps/web/src/testCssStub.mjs`!). Также в `origin/main`: `909972f5da` (`check:i18n 0/0`, `7` локалей, `4` HTTP-клона `-552L`), `866ea8bee8` (`804н` SSOT, `Ferma/OrangeData -249L`, `hash ratchet 2→0`), `22a31ff50d` (`ratchet-4 → 0`, `4` `anesthesia` 404 теста), `34cd795c56` (`staff-offboarding ACCEPT 9.6/10`).
> **Срез синхронизации `2026-12-27 (20:35)` (`9067a4d8ef` Guard-Hardener V16):** `scripts/tests/dom-xray-probe.test.mjs` + `ui-xray-rules.test.mjs` **`19/19`**, `check-staged-safety.mjs --self-test` **`87/87`**, **`8/8` мутантов `KILLED`**, `check:scripts-budget = 205/205` (`0` новых `.mjs`). В V16 вшиты: (1) **`ui_hardcoded_brand_extended`** (`\b`, `0` FP на `*.max*`, diff-only в `check-staged-safety`; AST видимый долг: `26` web + `17` shared + `6` api = `49`); (2) **`ICON_BUTTON_NO_LABEL`** повышен до **блокера** X-Ray; (3) исправлен баг двойного вычитания padding (`clientW=131→51px`) в `dom-xray-probe.mjs:354-366` (подтверждено в Chromium 159); (4) glassmorphic `.topbar` (`alpha>=0.45` / `backdropFilter`) + `mobile-settings-detail-subheader` в `stickyHeaderSlices`. *В `268414d9ef` закрыты:* `ImplantPassportCard.tsx` (`unsafe_dangerously_set_inner_html: 2 → 0`), `PrescriptionModal` и `signatureSvgSanitize.ts:301` (`silent-catch: 1 → 0`).
> **Срез синхронизации `2026-12-27 (19:27)` (`6090c4e72d` Guard-Hardener V15):** `check-staged-safety.mjs --self-test` **`85/85`**, `check-staged-safety.test.mjs` **`65/65 ×2`**, `dom-xray-probe.test.mjs` **`4/4 ×2`**, **`4/4` мутантов `KILLED`**, `check:scripts-budget = 205/205` (`0` новых `.mjs`). В V15 вшиты: (1) `isOverlayInsideInput` в `dom-xray-probe.mjs:1753-1785` (устраняет FP на `DenteInput.tsx:113` `div.absolute.right-1`); (2) `--worktree` теперь сканирует untracked файлы кода (игнор `scratch/`/`docs/proofs/`/`research/`); (3) новый детектор **`STICKY_HEADER_SLICES_CONTENT`** (`STICKY_PANEL_CLIPPED_BY_BAR` + `HEADER_SLICES_CONTENT`); (4) diff-only мягкое предупреждение **`WARN_TIMELESS_MODEL_HARDCODE`** (Часть 20).
> **Срез синхронизации `2026-12-27 (18:48)` (`69627f0990` Guard-Hardener V14 + `8f42bbf4e1`):** параллельный `Iron Gate` (`scripts/pre-commit.mjs` + `scripts/hooks/pre-commit`, локальный `git config --local core.hooksPath scripts/hooks`, `check-encoding.mjs --staged` из git-индекса): **`pure-docs` `53.0s → 3.1s` (`17.3×`)**, **mixed `53.0s → 30.5s` (`1.83×`, живой коммит `8f42bbf4e1` = `24.9s`)**. **`check-copy-slop.mjs --all`: `errors=0 | warns=104`** (узкий AST carve-out `@BotFather` в `getBotFatherGuideMarkdown`). В `dom-xray-probe.mjs` вшиты `VERTICAL_TEXT_CRUSH`, закрытый `<details:not([open])>` Range fix и фикс FP `CONTROL_HEIGHT_MISMATCH` на внутреннем `onClear`.
> **Срез синхронизации `2026-12-27 (16:00)` (`826dbb3d` W9):** в `scripts/lib/code-health-ast.mjs` + `scripts/check-staged-safety.mjs` (`check:diff`, `check:scripts-budget = 205/205`, 0 новых `.mjs`!) встроен семантический AST-замок 804н **`scanOrder804nSemanticErrors`** (`ANTI_BLIND_ORDER_804N_FAKE_SUBCODE` + `ANTI_BLIND_ORDER_804N_SEMANTIC_MISMATCH`). Самопроверка `node scripts/check-staged-safety.mjs --self-test`: **`78/78`**, `scripts/tests/check-staged-safety.test.mjs`: **`64/64 ×2`**, база долга вне тестов/миграций: `FAKE=13 / SEMANTIC=32`.

> ⚠️ ВЫСШАЯ КОНСТИТУЦИЯ (THE SUPREME LAW): [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md) и [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md).
>
> 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1 И ГЛАВНЫЙ АКЦЕНТ СИСТЕМЫ:
> Соло-врач (1–2 кресла, субаренда, ИП/самозанятый) и небольшая клиника (1–3 кресла).
> До сетевых холдингов нам ещё расти и расти! Все команды сборки, линтеры и смоук-тесты проверяют стабильность монолита и отсутствие трения.
>
> 🛑 СТОП-ЛИНИЯ DEFINITION OF DONE (МАНДАТ 8j) & ZERO DEAD-ENDS (МАНДАТ 8n):
> Код завершен только при: Exit 0 компиляторов, 0 ошибок кодировки (`check:encoding`), 0 нетипизированных моков, пофайловый `git add <file>`, Dual-Push (`origin` + `gitlab`).
>
> 🧭 **Навигация:** [🗺️ Главный Индекс (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Мастер-Архитектура Тестирования (docs/testing/MASTER_TESTING_ARCHITECTURE.md)](file:///C:/Clinic_MVP/dental-crm/docs/testing/MASTER_TESTING_ARCHITECTURE.md) | **[Системный Закон (AGENTS.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md)**

---

## 🚨 КРИТИЧЕСКИЕ ИНВАРИАНТЫ ДЛЯ СУБАГЕНТОВ (SWARM RED TEAM GATES)

1. **Запрет на глобальный `typecheck` для воркеров (Мандат 8t / 8wx):**
   - Субагентам роя КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО параллельно запускать глобальный `npm run typecheck`, `tsc -b --noEmit` или полную сборку `npm run build`.
   - Глобальный компилятор поднимает тяжелые процессы `node.exe` на всех ядрах процессора, сжигает RAM хоста и подвешивает систему пользователя (Compiler Thrashing).
   - Субагенты обязаны проверять код строго точечными тестами (`node --test ...` или локальными юнит-тестами). Полный `npm run typecheck` запускает единолично L1 Оркестратор.
2. Лимит памяти и таймауты (Anti-Pagefile Ballooning Ceiling):
   - Все тестовые команды запускаются со строгим флагом памяти: `--max-old-space-size=2048` (для веб — до 3072 МБ).
   - Таймаут на выполнение любого юнит-теста строго $\le 10$ секунд (`--test-timeout=10000`).
3. Изоляция боевых ключей и окружения (Мандат 8af):
   - Тесты никогда не используют реальные API-ключи из `.env`. Все внешние интеграции перехвачены мок-хэндлерами.
   - При запуске тестов API обязателен импорт модуля зачистки: `--import ./apps/api/src/tests/support/poolTeardown.ts`.
4. Гарантированное закрытие Fastify и пула PostgreSQL (Anti-Hang Law):
   - Каждый тестовый сьют обязан содержать блок `after(async () => { await app.close(); })`.
   - На уровне раннера `poolTeardown.ts` автоматически вызывает `closeAllTenantTestApps()` и закрывает соединение `endPool()`.

---

## 🛠️ Сборка и управление монорепозиторием

Команды запускаются из корневого каталога монорепозитория:

*   `npm run dev` — Запуск Fastify API (`127.0.0.1:4100`) и Vite Web (`127.0.0.1:5173`) серверов параллельно.
*   `npm run build` — Последовательная компиляция рабочих пространств: `shared` ➔ `api` ➔ `web`.
*   `npm run typecheck` — (Только L1 Оркестратор!) Проверка TypeScript компилятора по 5 этапам: `shared` ➔ `shared:tests` ➔ `api` ➔ `api:tests` ➔ `web`.
*   `npx @biomejs/biome check --write .` — Форматирование и базовый линтинг кодовой базы.
*   `npm run check:encoding` — Проверка строгого UTF-8 без BOM по 23 960+ файлам (включая `.md`).
*   `npm run check:react-hooks` — Проверка правил хуков React 19 (ноль условных хуков).
*   `npm run check:stub-overrides` — Проверка целостности контрактов хука `useAppLogic`.
*   `npm run check:dynamic-imports` — Проверка валидности всех путей динамических импортов.
*   `npm run check:sandboxes` — Проверка отсутствия изолированных `*_preview.html` файлов.
*   `npm run check:limits` — Контроль размера модулей по Мандату 8b (200–300 строк, макс 500).
*   `npm run check:scripts-budget` — Контроль канонического ядра `scripts/` (потолок `<= 205`, блок одноразовых `capture-*`/`smoke-*-source.mjs` и целостность ссылок `package.json`/CI).
*   `npm run proof:capture -- --list-presets` — Канонический раннер 4-State PNG (`scripts/visual-harness.mjs` + `scripts/visual-presets.json`; `--preset=<id>`, `--group=lifecycle`, `--all`).
*   `npm run qa:capture -- --preset core --blind` — Единый сбор 4-State PNG с `telemetry.json`, проверкой готовности без экрана загрузки, `--crop`, `--full-scroll`, `--modal` и попиксельным `--diff-baseline` (`.agents/skills/visual-audit-pipeline/scripts/visualCaptureCli.mjs`).
*   `npm run qa:critic:prepare -- --run-dir <dir> --profile ui_4state|cbct_arch_opg --blind` — Сборка `critic_manifest.json` и `critic_prompt.md` без утечки исходных имён.
*   `npm run qa:critic:validate -- --manifest <m> --report <r>` — Строгая проверка отчёта критика (100% слотов, все оси, флаг `DISAGREEMENT` при ложном `ACCEPT`, `critic_summary.md` и `critic_ledger.jsonl`).
*   `npm run qa:critic:diff -- --before <a> --after <b>` — Сравнение оценок ДО/ПОСЛЕ (выход с кодом 1 при регрессии или новом `REJECT`).
*   `npm run qa:inventory` — Инвентаризация старых одноразовых скриптов захвата в `.agents/skills/visual-audit-pipeline/references/ADHOC_CAPTURE_INVENTORY.md`.
*   `npm run check:ratchet` — Санитарный Храповик Качества (Мандат 8ai, 8bk, 8am). Монотонный контроль technical debt (`any`, `biome-ignore`, `/ 100`, `uppercase` на кнопках) против `scripts/config/sanitary-baseline.json`. Опция `--no-tighten` для проверок без обновления.
*   `npm run check:backend-rot` / `npm run check:doors` / `npm run check:buttons` / `npm run check:ui-purity` / `npm run audit:dice -- --strict` — Основные статические и вероятностные гейты приёмки.

---

## 🧰 Инструменты агентов: `agy-fast` (пакетные команды) и `codebase-memory` (граф кода)

> Обязательно для L1 и всех воркеров. Цель — меньше ходов и 0 слепых правок: одна пакетная команда вместо пачки `run_command`, граф вызовов вместо угадывания, кто зависит от символа. Регламент маршрутизации: `C:/Users/Admin/.gemini/config/plugins/agy-fast/rules/AGENTS.md`.

### Когда что использовать

| Ситуация | Инструмент | Запрещено вместо него |
|---|---|---|
| `>=2` независимых команд (гейты, `git`, тесты; до `12`, `concurrency: 1..8`) | `run_checks` (`outputMode: "compact"` по умолчанию, `"full"` только для exit-0 warning; `failFast: true`, **failure-first overflow**, `CI=1`, `<=45 с` / общий `150 с`; сброс: `set "CI=" && <cmd>` / `$env:CI=''` / `CI= <cmd>`) | серия `run_command` по одной или 1 команда в `run_checks` |
| `>=2` поисков (до `20`: текст/regex/`symbol`/`related`/glob/fuzzy/read-only `git`) | `batch_search` (сначала `files_with_matches` / `count`; `enclosing: true` вместо высокого `contextLines <=20`; `multiline`, `sortBy:"mtime"`, автоскип lockfiles/`*.min.*`/`*.map`, `.gitignore`/`.ignore`/`.rgignore`, `<=8.8 KB`) | `Get-ChildItem -Recurse \| Select-String` вслепую |
| Разведка файла `>300` строк или `>=3` незнакомых файлов | `quick_outline` (`mode: "skeleton"` для сигнатур, `5–8` файлов, макс. `40`; **общий outline-кэш**) → `read_slices` (`symbols: ["path::sym,Cls.m"]`, `<=120`L) → полный `read_file` редактируемого | чтение «по 50 строк» или `read_slices >150`L |
| `>=2` правок (до `50` файлов) или правка + `verify` | `apply_edits` (без `startLine`/`endLine` на уникальных блоках — авто-дрейф `<=50`L; `bestEffort: true` при `>=3` файлах + диагностика табов `→`; `diff: true` `+-2`L, `dryRun`, `verify <=45 с` с line-1 `[VERIFY ...]`; граница `cwd`, stale-snapshot guard, UTF-8 only) | цепочка одиночных правок или запись в Plan Mode |
| Перед удалением «сироты» / созданием «нового» модуля (2FP) | `codebase-memory` `search_graph` (`max_degree: 0` — сироты; `name_pattern` — клоны) + `batch_search` | создание дубля без поиска |
| Правка экспорта, сигнатуры, `packages/shared` | `codebase-memory` `trace_path` (`direction: "inbound"`, `depth: 2`) | правка «на авось» |
| Дифф `>=5` файлов перед коммитом | `codebase-memory` `detect_changes` (+ `get_architecture` при смене слоя) | коммит без анализа радиуса |

Ограничения и детали:
- Не запускать два `batch_search`/`run_command` параллельно в одном ходе; `search_code`, `get_file_outline`, `get_code_snippet` из `codebase-memory` запрещены (для текста и одного файла — `agy-fast`/`read_file`); HTTP-вызовы (`fetch`) граф не видит — их ищут через `batch_search`. Индекс обновлять при устаревании: `index_repository` (`mode: "fast"`, `async: true`).
- **Переполнение `8,800 B` (Spill-файлы):** полный необрезанный вывод `run_checks`/`apply_edits(verify)`/`batch_search` автоматически сохраняется в `C:\Users\Admin\.gemini\cache\agy-fast\spills\` (`2 MiB`/файл, FIFO `20`, строка `Full output saved:` в конце) — **читай его через `read_file`**, не перезапускай команду! При `ENOENT` сам предлагает ближайшие пути.
- **Read-only `git` в `batch_search`:** `status`, `diff`, `log`, `show`, `branch`, `rev-parse`, `ls-files`, `ls-tree`, `blame`, `shortlog`, `describe`, `tag --list`, `remote -v`, `grep`, `rev-list`, `cat-file`. Движок: `AGY_FAST_SEARCH_ENGINE=auto|rg|node`, BOM UTF-16 на чтение в `quick_outline`/`read_slices`.
- **Границы `apply_edits`:** по умолчанию блокирует запись вне `cwd` (вкл. `../`, symlink-побеги, `.git/`; отключается `AGY_FAST_ALLOW_OUTSIDE_CWD=1`), отвергает не-UTF-8 и самоперекрывающиеся цели, сохраняет CRLF/BOM/права; при порче вложенных аргументов хостом — fallback на `edit_file`/`write_file`. Не пишет inline diff-карточки `edit_file` (Git diff работает).
- **Медиа и лимит правил:** при контексте `>=150k` — бан `read_file(*.png)` (осмотр только через лёгкого текстового критика). В Antigravity файлы правил обрезаются свыше **`24,000 B`** (`doctor --json` проверяет).

### MCP (основная сессия L1)

```text
codebase-memory → list_projects                      # проект: C-Clinic_MVP-dental-crm
codebase-memory → search_graph { project, name_pattern: "defineTenantMutation", limit: 5 }
codebase-memory → search_graph { project, max_degree: 0, file_pattern: "apps/web/src/components/**", limit: 50 }   # кандидаты в сироты
codebase-memory → trace_path   { project, function_name: "<qualified_name>", direction: "inbound", depth: 2 }
codebase-memory → detect_changes { project }        # радиус влияния текущих изменений (см. схему инструмента: since / base_branch)
```

Если `trace_path` вернул `status: "ambiguous"` — это сигнал о клонах: взять `qualified_name` из `suggestions` и отдельно проверить, не нарушен ли SSOT. Пример реальной находки (`2026-12-15`): `formatKopecksToRub` объявлен в 3 местах — `packages/shared/src/money.ts` (канон) и клоны в `apps/web/src/components/shift/shiftCatalogData.ts`, `apps/web/src/components/analytics/analyticsWidgetModules/chairHourCalculator.ts`; клоны подлежат замене импортом из `@dental/shared` (мандат `8bf`).

### CLI (воркеры без MCP, скрипты)

```powershell
# agy-fast: пакет гейтов одной командой (по умолчанию --compact; --fail-fast обрывает на первом сбое)
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli check --compact --fail-fast "npm run check:encoding" "npm run check:diff" "npm run check:migration-drift" --timeout 45

# agy-fast: поиск (symbol/related/enclosing), skeleton-outline, срез символа/диапазона (позиционно!)
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli search --text "routeFactories" --path apps/api/src/core --enclosing --output-mode files_with_matches
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli search --symbol "defineTenantMutation" --related "apps/api/src/core/routeFactories.ts" --git "status --short"
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli outline --skeleton apps/api/src/core/routeFactories.ts
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli slice apps/api/src/core/routeFactories.ts::defineTenantMutation,runReadTx
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli slice apps/api/src/core/routeFactories.ts:1-80

# agy-fast: inline edit, пакет правок из файла и безопасный --json-b64 для PowerShell 5.1
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli edit --path apps/web/src/a.ts --old "v1" --new "v2" --diff
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli edit --best-effort --diff --from-file <scratch>/edits.json
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('{"commands":["npm run check:encoding","npm run check:diff"],"outputMode":"compact","failFast":true}'))
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli check --json-b64 $b64

# Диагностика плагина и генератор краткого брифа для роя
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/scripts/install.mjs" doctor --json
node "C:/Users/Admin/.gemini/config/plugins/agy-fast/scripts/install.mjs" swarm-brief

# codebase-memory: граф из shell (JSON-аргументы — как у MCP-инструмента)
codebase-memory-mcp cli --quiet search_graph '{"project":"C-Clinic_MVP-dental-crm","name_pattern":"defineTenantMutation","limit":3}'
codebase-memory-mcp cli --quiet trace_path  '{"project":"C-Clinic_MVP-dental-crm","function_name":"formatKopecksToRub","direction":"inbound","depth":1}'
```

> В PowerShell 5.1 используйте `--json-b64 <base64>` (универсально безопасно для кавычек и кириллицы) либо кладите JSON в `scratch/` и передавайте `--from-file` (для `agy-fast`). Позиционные срезы в `--cli slice` — `path:start-end` или `path::sym1,sym2` (не `--lineRanges`; код выхода считается до обрезки вывода). В `--cli search` модификаторы ДО запроса действуют только на него, ПОСЛЕ — на все; один `--path` на скоуп; алиасы `--query`/`-q`, `--paths`.

---

## 🗄️ Команды базы данных PostgreSQL 18 (`127.0.0.1:5432`)

*   `npm run db:generate` — Генерация миграций Drizzle.
*   `npm run db:migrate` — Накатывание миграций на **нативный PostgreSQL 18 по TCP `127.0.0.1:5432`** через раннер `apps/api/src/scripts/migrate.ts`.
*   `npm run db:migrate:check` — Холостой прогон миграций (Dry Run). Показывает, что применится, не изменяя базу данных.
*   `npm run db:reset-seed` — Безопасный сброс и перезаполнение сидами одного тенанта (защищен флагом `DENTAL_ALLOW_DESTRUCTIVE_DB_RESET="YES"`).

---

## 🧪 Пирамида тестирования из 6 колец (Ring 0..Ring 5)

> 🔬 КАНОНИЧЕСКИЙ РЕЕСТР ТЕСТИРОВАНИЯ (SSOT):  
> Полная документация архитектуры тестирования зафиксирована в [`docs/testing/MASTER_TESTING_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/MASTER_TESTING_ARCHITECTURE.md).

```mermaid
graph TD
    Ring0["Ring 0: Pre-Flight L1 Machine Gates"] --> Ring1["Ring 1: Pure Domain Logic (@dental/shared)"]
    Ring1 --> Ring2["Ring 2: Fastify Route Contracts (@dental/api)"]
    Ring2 --> Ring3["Ring 3: React 19 Component & Zustand Hydration (@dental/web)"]
    Ring3 --> Ring4["Ring 4: Security, Multi-Tenant Isolation & RBAC"]
    Ring4 --> Ring5["Ring 5: Playwright E2E & High-Concurrency Chaos"]
```

---

## 🎯 БОЕВЫЕ ТОЧЕЧНЫЕ КОМАНДЫ ТЕСТИРОВАНИЯ ДЛЯ СУБАГЕНТОВ

### Ring 0: Машинные статические гейты (время прогона $\le 3$ с)
```bash
# 1. Проверка кодировки UTF-8 (ноль BOM):
npm run check:encoding

# 2. Проверка хуков React 19:
npm run check:react-hooks

# 3. Проверка стабов useAppLogic:
npm run check:stub-overrides

# 4. Проверка динамических импортов:
npm run check:dynamic-imports

# 5. Проверка дизайн-токенов:
npm run check:css-tokens

# 6. Проверка базовой инфраструктуры тестов:
npm run test:infra
```

### Ring 1: Чистая доменная математика и фаззинг (`packages/shared`)
```bash
# 1. Фаззинг формулы FDI, геометрии Wheeler 2.5D и копеек (300 мс):
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --test packages/shared/src/__tests__/fuzzingToothAndBillingMath.test.ts

# 2. Фильтрация тестов по паттерну имени (например, Гамильтон-Хэр):
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --test packages/shared/src/__tests__/fuzzingToothAndBillingMath.test.ts --test-name-pattern="splitKopecks"

# 3. Анестезия, утилизация карпул СанПиН 3.3686-21 и Soft Negative Stock:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --test packages/shared/src/tests/anesthesiaPkuDisposal.test.ts

# 4. Стоматологический пост-процессор распознавания речи:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --test packages/shared/src/ai/dentalSpeechPostProcessor.test.ts
```

### Ring 2: Fastify API роуты, схемы Zod и обработка ошибок (`apps/api`)
```bash
# 1. Префлайт-валидация UUID (защита от CWE-209 и SQL 22P02, 37 тестов):
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/routes/apiContractsAndErrorHardening.test.ts

# 2. Шторм идемпотентности (UUIDv7 Idempotency-Key) и сетевой хаос:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/chaos/idempotencyAndOfflineStorm.test.ts

# 3. Жизненный цикл ЭМК, дневников приёма SOAP и ПЭП подписи:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/clinical/clinicalEmrLifecycle.test.ts

# 4. Касса 54-ФЗ без ИНН физлиц, сплит и Soft Negative Stock склада:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/routes/cashboxFiscalAndWarehouseDeduction.test.ts

# 5. Омниканальная телефония, мессенджеры и транзакционный Outbox:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/routes/omnichannelTelephonyAndOutbox.test.ts

# 6. Радиология (DICOM PACS <50мс) и наряды ЗТЛ по шкале VITA:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/routes/radiologyAndLabOrdersLifecycle.test.ts

# 7. Планы лечения, 3 тарифа (Эконом/Оптимум/Премиум) и вычет 13% НДФЛ:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/routes/treatmentPlanStudioAndPep.test.ts
```

### Ring 3: React 19 компоненты, Zustand сторы и гидратация (`apps/web`)
```bash
# 1. Поведенческие тесты стора, изоляция сессий 152-ФЗ и анти-амнезия:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/web/testCssStub.mjs --test apps/web/src/store/__tests__/appStoreBehavioral.test.ts

# 2. Реактивная гидратация состояния 0-F5 (Мандат 8zq):
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/web/testCssStub.mjs --test apps/web/src/components/__tests__/clinicalWorkflowStateHydration.test.tsx

# 3. Одонтограмма Wheeler 2.5D, мультиселект и контекстные меню:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/web/testCssStub.mjs --test apps/web/src/components/odontogram/__tests__/odontogramRealBehavioralSuite.test.tsx

# 4. Визит врача, автосохранение черновиков SOAP и разблокированный Primary CTA:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/web/testCssStub.mjs --test apps/web/src/components/visit/__tests__/visitRealBehavioralSuite.test.tsx

# 5. Сплит-касса 54-ФЗ и комбинированные платежи:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/web/testCssStub.mjs --test apps/web/src/components/cashbox/__tests__/cashboxSsotScreens.test.tsx
```

### Ring 4: Безопасность, 152-ФЗ, межклиническая изоляция и RBAC
```bash
# 1. Межклиническая изоляция организаций (организация ➔ 404, неклинические роли ➔ 403):
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/security/deepRoutesPrivacyAudit.test.ts

# 2. Защита персональных данных 152-ФЗ (маскирование телефонов, паспортов РФ, СНИЛС):
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/security/payloadStripping152Fz.test.ts

# 3. Человечные отказы в доступе по Мандату 8zg (ноль латиницы и дев-жаргона):
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/security/roleRefusalText.test.ts
```

### Ring 5: Playwright E2E и ACID-стресс PostgreSQL 18
```bash
# 1. Сквозной 6-фазный мастер-цикл приёма врача у кресла (Playwright E2E):
npx playwright test apps/web/tests/e2e/master-clinical-lifecycle.spec.ts

# 2. Сквозной визит 3+ услуг (терапия, RVG снимок, анестезия, автосейв SOAP, списание со склада):
npx playwright test apps/web/tests/e2e/multi-service-visit-lifecycle.spec.ts

# 3. Семейный баланс, депозит и сплит-чек 54-ФЗ (Hamilton-Hare exact math, сдача с наличных):
npx playwright test apps/web/tests/e2e/family-balance-and-split-payment.spec.ts

# 4. Детский приём (FDI 51-85, смена зубов, шкала Франкла 3, диплом) + Ортодонтия (ТРГ цефалометрия):
npx playwright test apps/web/tests/e2e/pediatric-and-orthodontic-flow.spec.ts

# 5. Кросс-модульные сценарии кассы 54-ФЗ и склада:
npx playwright test apps/web/tests/e2e/cashbox-billing-flow.spec.ts
npx playwright test apps/web/tests/e2e/warehouse-consumption-flow.spec.ts
npx playwright test apps/web/tests/e2e/odontogram-multiselect-flow.spec.ts

# 6. Стресс-тест параллельных транзакций ACID и дедлоков PostgreSQL 18:
node --max-old-space-size=2048 --test-timeout=10000 --import tsx --import ./apps/api/src/tests/support/poolTeardown.ts --test apps/api/src/tests/concurrency/acidTransactionStress.test.ts
```

---

## 🛑 ДОРОЖНАЯ КАРТА ДОМЕННЫХ РЕЕСТРОВ ТЕСТИРОВАНИЯ (`docs/testing/`)

| Доменный стандарт | Путь к реестру | Ключевой охват |
| :--- | :--- | :--- |
| **Мастер-Архитектура (SSOT)** | [`docs/testing/MASTER_TESTING_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/MASTER_TESTING_ARCHITECTURE.md) | Полный свод пирамиды тестирования, команд и контрактов |
| **Сквозной E2E Master Flow** | [`docs/testing/E2E_CLINICAL_TESTING_STANDARD.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/E2E_CLINICAL_TESTING_STANDARD.md) | 6-фазный путь пациента от брони до чека и склада |
| **Сетевой хаос и идемпотентность** | [`docs/testing/CHAOS_AND_IDEMPOTENCY_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/CHAOS_AND_IDEMPOTENCY_TEST_REGISTRY.md) | UUIDv7 `Idempotency-Key`, Double-Spend защита |
| **Контракты роутов Fastify** | [`docs/testing/API_ROUTES_INQUISITION_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/API_ROUTES_INQUISITION_REGISTRY.md) | Защита от CWE-209 и SQL 22P02 во всех 11 доменах |
| **ACID-транзакции и дедлоки** | [`docs/testing/ACID_CONCURRENCY_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/ACID_CONCURRENCY_TEST_REGISTRY.md) | 20 потоков на слот, `SELECT ... FOR UPDATE` |
| **Фаззинг формулы FDI и копеек** | [`docs/testing/CLINICAL_MATH_FUZZING_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/CLINICAL_MATH_FUZZING_REGISTRY.md) | 10k мутаций FDI, Гамильтон-Хэр, Wheeler 2.5D |
| **Жизненный цикл ЭМК и дневников** | [`docs/testing/CLINICAL_EMR_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/CLINICAL_EMR_TEST_REGISTRY.md) | SOAP протоколы, автосейв черновиков, ПЭП SHA-256 |
| **React 19 & Zustand сторы** | [`docs/testing/WEB_COMPONENTS_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/WEB_COMPONENTS_TEST_REGISTRY.md) | Реактивная гидратация 0-F5, изоляция сессий 152-ФЗ |
| **Касса 54-ФЗ и склад** | [`docs/testing/CASHBOX_AND_WAREHOUSE_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/CASHBOX_AND_WAREHOUSE_TEST_REGISTRY.md) | Сплит-оплата в копейках, Soft Negative Stock |
| **Радиология, DICOM и ЗТЛ наряды** | [`docs/testing/RADIOLOGY_LAB_ORDERS_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/RADIOLOGY_LAB_ORDERS_TEST_REGISTRY.md) | Визиограф <50мс, шкала Миша HU, шкала VITA |
| **Телефония, мессенджеры и Outbox** | [`docs/testing/OMNICHANNEL_AND_TELEPHONY_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/OMNICHANNEL_AND_TELEPHONY_TEST_REGISTRY.md) | Транзакционный Outbox, тихий режим врача, DLQ |
| **Безопасность, 152-ФЗ и RBAC** | [`docs/testing/SECURITY_AND_RBAC_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/SECURITY_AND_RBAC_TEST_REGISTRY.md) | Изоляция организаций, маскирование ПДн |
| **ИИ-Копайлот и харнесс** | [`docs/testing/AI_COPILOT_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/AI_COPILOT_TEST_REGISTRY.md) | 3 уровня доверия, ротация ключей, откат мутаций |
| **Реестр очищения тестов** | [`docs/testing/TEST_SUITES_INQUISITION_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/TEST_SUITES_INQUISITION_REGISTRY.md) | Искоренение моков и рантайм-валидация |
