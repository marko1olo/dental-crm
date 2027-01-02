# 💻 CLI Commands, Smoke Tests & Test Suite Architecture

> **Срез синхронизации `2027-01-02` (`HEAD = 1d7b753c91`, `DocsSync-Wave59` — тесты `batch593..batch610` + `--import ./apps/web/testCssStub.mjs` + `check-staged-safety --files`):**
> - **✅ Новые 6Г-тесты в `HEAD = 1d7b753c91` (`Wave59`):**
>   * **API (`apps/api/src/tests/`):** `perf/batch593ReservationsBiAndStaleFiscalTests6G.test.ts`, `routes/batch594DisjointTails6G.test.ts`, `security/batch595BranchSyncProjections6G.test.ts`, `routes/batch596Audit53And51Fixes6G.test.ts`, `routes/batch597Audit55LicenseOnboardingLowSpecPortal6G.test.ts`, `finance/batch598Audit53And55DeployPayroll6G.test.ts`, `routes/batch602Audit56TBankSberPlans6G.test.ts`, `routes/batch603Audit55To57Hardening6G.test.ts`, `routes/batch604Audit57BackendP06G.test.ts`, `routes/batch606Dente2HttpAndReservations6G.test.ts` *(плюс `batch609*`, `batch611*` в грязном WT — не в `HEAD`)*.
>   * **Web (`apps/web/src/tests/`, запуск с `--import ./apps/web/testCssStub.mjs`):** `batch594HardwareLanCopilotTails6G.test.tsx`, `batch599Audit54UiLayer0AndRaces6G.test.tsx`, `batch600Audit54SurgeryMobileShiftEgisz6G.test.tsx`, `batch601InlineBlurLowSpecAndLocaleCta6G.test.tsx`, `batch605Audit57FrontendP0P1Fixes6G.test.tsx`, `components/settings/__tests__/batch606ClinicOfflineLicenseSection.test.tsx` *(плюс `batch612*` в грязном WT)*.
>   * **Deploy (`B610` `1d7b753c91`):** `deploy/rf-prod/deploy.test.mjs`, `deploy/rf-prod/scripts/preflight-env-check.test.mjs`, `deploy/services/booking-server/batch610BookingAndSms.test.mjs`.
> - **Флаги гейтов (Single-Writer L1):** `node scripts/check-staged-safety.mjs --files <f...>` и `node scripts/check-encoding.mjs --files <f...>` (при пустом индексе `--staged` видит `0` файлов!); `gitleaks MISSING` в `PATH` (обязательно раскрывать `PASSED WITH SKIPS: gitleaks`).
>
> **Срез синхронизации `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `+18` код-коммитов `5124504956..f202bd9dd6` [`B560..B568`, `B572..B575`, `B579`, `B530 r5/r6`, `B552 r5`, `waveC_r6`] + `check:scripts-budget 205/205`):**
> - **✅ Новые 6Г-тесты и гарды `Wave56`:** `batch560Audit43CriticalFixes6G.test.ts` (`8/8 PG18, 23/23 mut`), `batch561PhoneE164AndDocType6G.test.ts` + `batch561WebTaxDocType6G.test.ts` (`12/12 API, 8/8 b541, 6/6 b525, 14/14 mut`), `batch562Audit44AutoclaveLab6G.test.ts` (`6/6 PG18, 13/13 mut`), `batch563Audit44WarehouseSupplyForecast6G.test.ts` (`128/128, 14/14 mut`), `batch564Audit44AiOneChairTaintAndDicomPurge6G.test.ts` + `batch564Audit44DicomPurgeAndCtSelector.test.ts` (`12/12 mut`), `batch565Audit44DicomScpIngest6G.test.ts` (`18/18, 12/12 mut`), `batch566` (`9/9 mut`: `batch97` & `marketingAndLoyaltyFirstPrinciples`), `batch567` (`8/8 mut, 115/115 shared`: `documentIssueSignatureAttestation`, `patientRelationships`, `batch129:782`), **`batch568`** (`140/140 guard tests, 4/4 mut, budget 205/205`: `Europe/Moscow`, `dente_button_max_md_override_trap`, `phone_slice_last_10_truncation`, `guessed_bigint_unit_multiplier`), `batch572Audit48NodeEnvAndClinicToken6G.test.ts` (`5/5 PG18, 10/10 mut`), `batch573Audit48RouteResolverDeepLinks6G.test.ts` (`11/11, 32/32, 11/12 mut`), `batch575Audit47ElectronHardening.test.mjs` (`59/59, 16/16 mut`), `batch579Audit45PayrollAndAuth6G.test.ts` (`9/9 PG18, 47/47 regress, 16/16 mut`), `waveC_r6` (`23/23`), `waveD_r6` (`45/45`). *(В WT: `batch559WaveBR5Fixes6G.test.tsx`, `batch569TopbarAtsIndicator6G.test.tsx`.)*
> - **Живые счётчики non-test (`HEAD = f202bd9dd6`):** **`allowClinicTokenWithoutStaff: true`** = **`17f/18h`** (`16` роут-ф./`17` х. + коммент `scopedBridgeAuth.ts:47`); **`resolveValidIanaTimeZone(..., "Europe/Moscow")`** = **`0f/0h`** (`API`/`WEB`); **`Europe/Moscow`** = `API 18f/24h | WEB 7f/8h | shared 11f/16h`; **`.slice(-10)`** = `API 28f/36h | WEB 10f/10h | shared 6f/7h` (`B568` ratchet: `41` в `32` ф.); **`dente_button_max_md_override_trap`** = `89` в `43` ф.; **`scripts-budget`** = **`205/205`** (`186` `.mjs`, `refs=143`, `missing=0`, `disposable=0`).
> - **🔴 Попутные падения сторонних тестов (очередь):** `batch139:563`, `chairsideSurgeryHub:219`, `localLanHardwareResilience:333`, `m5CleanupAndClinicLookup6G:274`, `loyaltySSOTSuite:247`, `helium200CoreImagingSecurity #6` (+ `batch429:744 ↔ PnlMobileCards.tsx:179`). **Quiet Window:** `packages/shared/dist` rebuild (`123` устаревших, `82` сиротских `.js`!), `openapi:generate`, `4096 MB tsc`, `check-route-callers --live`, `codebase-memory full`.
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B505`, `B508..B522`, `B524`, `B526`, `B527`, `0d325fb654`, `954b0ebc09` ✅, `+21` коммит):*
> - **✅ Новые и обновлённые тесты `B524`/`B526`/`B527` (`67e8dad8bb..81c128f16e`):**
>   * **API:** `tests/routes/batch524SyncReconcilePortalConsentPep6G.test.ts`, `tests/routes/batch526SyncTombstonesCountsBackupDelta6G.test.ts`, `tests/routes/batch527OpsQueueRetryAndSbp5006G.test.ts`; обновлены `portalConsentsAutonomy`, `portalRoutes`, `portalSecurityAnd152FzAudit`, `batch438OfflineReconcilerStandbyWatermark6G`, `databaseModules`, `neon13DicomWatchAndZipRedTeam`, `neon10AiCopilotVoiceHardening6G`, `neon12FullCrmAgentCoverage6G`, `role6SysadminStaffSecurityBackupOps6G`.
>   * **Web:** `tests/batch524PortalTreatmentPlanPepAndTax6G.test.tsx`, `tests/batch526IdbClinicalCacheCrossOrg6G.test.ts`; обновлены `patientCabinetModalAutonomy`, `offlineSyncOutbox`, `marketingRecallsAndAppleHig`, **`stress27StorageEstimate.test.ts`**, **`clinicalStorage.test.ts`**, **`batch449Audit24Web6G.test.tsx`**.
>   * **Electron:** `electron/__tests__/batch526PeripheralsSecurityAndHonesty.test.mjs`, `desktopLoopbackKktAndScanner.test.mjs`.
> - **✅ Новые и обновлённые 6Г-тесты в `69cb4f1d46..67e8dad8bb`:**
>   * **API (`apps/api/src/`):** `tests/routes/batch505Recall152FzBomRbac6G.test.ts`, `tests/routes/batch508MixedRefundMethod6G.test.ts`, `tests/routes/batch511ActionTasksAiLeakSavepoint6G.test.ts`, `tests/routes/batch512DicomBinderCrawlerStow6G.test.ts`, `tests/routes/batch513StornoQuarantineInvoices6G.test.ts`, `tests/routes/batch514PaymentSagaFactoryScopes6G.test.ts`, `tests/routes/batch516BookingOtpKioskWarranty6G.test.ts`, `tests/routes/batch517VaultLoopbackBackup6G.test.ts`, `tests/routes/batch521SanpinTargetRoles6G.test.ts`, `tests/routes/batch522OpsAlertsHttpApi6G.test.ts`; обновлены `batch116PaymentsInvoiceIdCoalesce6G`, `batch277ArchiveBadgesDebtIsolationInventoryKopecks6G`, `patientRecall`, `pricelistCatalogInquisition`, `domain56CommunicationsFixer`, `waveMedLegalShieldPepConsentsAndWarranties`, `w18FiscalSagaClearingAcquiring6G`, `batch414Mine10EmrSaviorActionTasksDicom6G`, `dicomwebStow`, `watchFolderAndBinding6G`, `desktopOsControlAndGuards`.
>   * **Web (`apps/web/src/tests/`):** `batch505LoyaltyStateAndRecallApi6G.test.tsx`, `batch508ScheduleTruncatedAndMoneyTails6G.test.tsx`, `batch510MoneyDW3bFinancePayrollShift6G.test.tsx`, `batch513CashShiftSectionMoney6G.test.tsx`, `batch515MoneyDW3b2InsuranceLoyaltyCatalog6G.test.tsx`, `batch516BookingOtpProofUi6G.test.tsx`, `batch518OutboxDlq409QuotaBridges6G.test.tsx`, `batch519VisitContractNdflScheduleTz6G.test.tsx`, `batch520StudioDeeplinksAndRenderFix6G.test.tsx`, `batch521DW3cInventoryLabSettingsMoney6G.test.tsx`, `batch522OpsAlertsInboxUi6G.test.tsx` *(+ в uncommitted WT: `batch528FlexibleClinicProfileAndSettingsUx6G.test.tsx`)*; обновлены `batch503OrthoHashRtlCopy6G`, `batch283CallerCardNullBalance6G`, `mixedFiscalReceiptWeb`, `invoicesViewServerSyncAndFinanceIntegrationWave61`, `appointmentCardBadges`, `appointmentCardChipsSSOT`, `treatmentPlanMissingPriceAlert`, `dentalLabOrderPresetsAndAutonomy`.
>   * **Electron / Shared / Deploy:** `electron/__tests__/batch517VaultHwWorkerThrottle.test.mjs`, `batch503IpcStandbyEnv`, `waveW24SupervisorKktTlvAndDiskSentinel`, `desktopControlR4aRedTeam`, `desktopOsControlAndLoopbackTls`, `helium188MainLifecycle`, `helium99AsyncResilience`, `packages/shared/src/finance/__tests__/hamiltonAllocator6G.test.ts`, `deploy/services/booking-server/{batch422Audit11BookingP0,server.auth,server}.test.mjs`.
> - **Живые счётчики (`HEAD = 67e8dad8bb`):** `rub_inventory = 0/0`, `rub_lab = 0/0`, `rub_settings = 3/4`, `rub_treatment_plans = 23/35`, `rub_visit = 20/35`, `rub_schedule = 10/27`, `rub_web_all = 190/424`, `rub_or_loc_shared_finance = 0/0`, `speechkit_v1_api = 0/0`, `saving_dots_web` / `fixing_dots_web = 0/0`, `idempotency_ctx_api = 1/6` (`idempotencyPlugin.ts` only = `0` outside), `allowClinicTokenWithoutStaff: true` non-test = `18 ф. / 21 х.`, `one_chair` (`api = 22/34`, `web = 21/26`, `shared = 8/11`), `dente_pro` (`deploy = 0/0`, `web = 0/0`, `api = 3/3`), `diary_043_web = 6/7`, `pouchCodes_web = 5/7`, `quarantined_ui_refs = 3/4`, `phantom_10531_api = 6/20` (MDLP 10531 + guard `FORBIDDEN_NON_FFD12_TAGS`).
> - **⏳ Очередь Quiet Window (L1):** `tsc -p packages/shared/tsconfig.json`, `npm run openapi:generate`, полный `4096 MB tsc`, `node scripts/check-route-callers.mjs --live` (`MAX_MULTIPLE_IMPLEMENTATIONS 222 → 221`), `codebase-memory index_repository(mode:"full")`.
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B494..B507` ✅, `+13` коммитов):*
> - **✅ Новые и обновлённые 6Г-тесты в `386d948f2b..69cb4f1d46`:**
>   * **API (`apps/api/src/tests/routes/`):** `batch494SberCode4Ffd12Qty6G.test.ts`, `batch495CloudKktTenantIsolation6G.test.ts`, `batch496MixedVatCertificatesBonus6G.test.ts`, `batch497RefundFifoDmsShtrihIdemp6G.test.ts`, `batch498InstallmentPaymentMethod6G.test.ts`, `batch500MedSecrecyTzSharedMoney6G.test.ts`, `batch504CloudKkt6AdaptersSecurity6G.test.ts`, `batch507BlastRadiusTails6G.test.ts`; обновлены `batch247EgiszLimit1VkkAndAcquiringDup6G`, `helium175AuditFixes`, `tenantMutationRollbackBatch5`, `clinicalAccessContextMatrix`, `insuranceGuaranteeLetterSafety`, `loyaltyCertificates`, `mines/mine42PoolRoutesNPlus1AndTar6G`, `acquiringWebhooksAndDepositCertRaces6G`, `installmentsAndDmsLimits6G`, `routes/cashInstallmentsPartialPay`, `services/finance/__tests__/w18FiscalSagaClearingAcquiring6G`, `services/kkt/__tests__/cloudKkt1cEdo6G`.
>   * **Web (`apps/web/src/tests/`):** `batch498InstallmentsNoFakeSbp6G.test.tsx`, `batch501MoneyTails6G.test.tsx`, `batch502MoneyDW3aCashboxBilling6G.test.tsx`, `batch503OrthoHashRtlCopy6G.test.tsx`, `batch506PdfTranslitCssCleanup6G.test.ts`; обновлены `components/help/__tests__/knowledgeBaseAndRoleOnboarding08T.test.tsx` (`B499`), `batch481CssPointerToastDropdown6G.test.tsx` (`B506`), `cashShiftClosingEngine.test.ts`, `cashboxSsotScreens.test.tsx`, `funnelEngineMathAndStages.test.ts`, `AuditTrailHubModal.test.ts`, `pricesCatalogModularStylesAndDom.test.tsx`, `authDepStabilityAndAbort6G.test.tsx`, `wave6PatientFlatStackAndEmrDrawer.test.tsx`.
>   * **Electron & Shared:** `electron/__tests__/batch503IpcStandbyEnv.test.mjs`, `packages/shared/src/tests/fiscal54fz.test.ts` (и `.dentalbackup` в `electron/electron-builder.json:72,132`, `B506`).
> - **🟡 Активный WT (срез на момент `69cb4f1d46`, НЕ часть `386d948f2b..69cb4f1d46`!):** API — `batch505Recall152FzBomRbac6G.test.ts`, `batch508MixedRefundMethod6G.test.ts`, `batch511ActionTasksAiLeakSavepoint6G.test.ts`, `batch512DicomBinderCrawlerStow6G.test.ts`, `batch513StornoQuarantineInvoices6G.test.ts`, `batch514PaymentSagaFactoryScopes6G.test.ts`; Web — `batch505LoyaltyStateAndRecallApi6G.test.tsx`, `batch508ScheduleTruncatedAndMoneyTails6G.test.tsx`, `batch510MoneyDW3bFinancePayrollShift6G.test.tsx`, `batch513CashShiftSectionMoney6G.test.tsx`, `batch515MoneyDW3b2InsuranceLoyaltyCatalog6G.test.tsx`. *(За время синхронизации поверх `69cb4f1d46` в `main` также зашёл `1358a6c04b` `B505` — будет учтён в следующем `DocsSync`.)*
> - **Живые счётчики (`HEAD = 69cb4f1d46`):** **`"Сохранение..."`/`"Фиксация..."` non-test = `0`/`0`** (тесты `13`/`1` ф.); **`_idempotencyContext` вне `idempotencyPlugin.ts` = `0`**; **`toLocaleString("ru-RU")` в `packages/shared/src/finance/` = `0`**; `DIARY_043_DRAFT` = **`6` прод / `30` всего**; `allowClinicTokenWithoutStaff: true` non-test = **`18 ф. / 21 х.`**.
> - **⏳ Очередь Quiet Window (L1):** `tsc -p packages/shared/tsconfig.json`, `npm run openapi:generate`, полный `4096 MB tsc`, `node scripts/check-route-callers.mjs --live` (`MAX_MULTIPLE_IMPLEMENTATIONS 222 → 221`), `codebase-memory index_repository(mode:"full")`.
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B470`..`B493` ✅, `+18` коммитов):*
> - **✅ Новые и обновлённые 6Г-тесты в `HEAD` (`ee3efdd801..086724dfbe`):**
>   * **API (`apps/api/src/tests/`):** `batch470PcmAndAuthTail6G.test.ts`, `batch473Audit28MigrationP06G.test.ts`, `batch478DemoOrgAndOneChair6G.test.ts`, `batch480Audit30And31TxRacesOom6G.test.ts`, `batch483MarketingPromosAuth6G.test.ts`, `batch484StandbyHmacBackupAndProdoctorov6G.test.ts`, `batch487ApptLimitRowFieldAndAudio6G.test.ts`, `batch488RebookingHeapDedup6G.test.ts`, `batch489AtomicOnboardingV26G.test.ts`, `batch491CallcenterEgiszAggregators6G.test.ts`, `batch492BotsLeadsVkClinicians6G.test.ts`; обновлены `audit.test.ts` (`B493`: `CrossTenantContextError` vs FK `23503`), `diContainerAndHooksIsolation6G.test.ts`, `apiRecordGuardsSlot3.test.ts`, `wave9LeadsPatientsSecurityAndResilience.test.ts` (`B490`: `403` doctor / `400` receptionist).
>   * **Web (`apps/web/src/`):** `batch470ToKopecksBigInt6G.test.ts`, `batch474SettingsInventoryScoping6G.test.tsx`, `batch478OneChairRbacParity6G.test.tsx`, `batch479MoneyDW1Sweep6G.test.tsx`, `batch481CssPointerToastDropdown6G.test.tsx`, `batch482RawModalsRecallsWaitlistTelephony6G.test.tsx`, `batch483ClinicalSimulatorsAndLabMenu6G.test.tsx`, `batch485MoneyDW2Sweep6G.test.tsx`, `batch486ModelManifestPatientModalPlan6G.test.tsx`, `batch487PosAmbiguousOrthoBackup6G.test.tsx`, `batch488SafeKopecks6G.test.ts`; обновлены `sanpinSsotThreeComponents.test.tsx`, `hygieneSSOTSuite.test.tsx` (`B490`), `productionUiPurity.test.ts` (`B488`), `omniPlatformAdaptor.test.ts` (`B492`).
>   * **Electron (`electron/__tests__/`):** `batch491WarmStandbyHmacClient.test.mjs`, `slot10ZeroBrickTempAndWatch.test.mjs` (`B487`: `resolveDesktopAppVersion`).
> - **🟡 Неотслеживаемые тесты в активном WT (`IN PROGRESS (WT)`, НЕ `HEAD`!):** `apps/api/src/tests/routes/batch494SberCode4Ffd12Qty6G.test.ts`, `batch495CloudKktTenantIsolation6G.test.ts`, `batch497RefundFifoDmsShtrihIdemp6G.test.ts`, `batch498InstallmentPaymentMethod6G.test.ts`, `batch500MedSecrecyTzSharedMoney6G.test.ts`, `apps/web/src/tests/batch498InstallmentsNoFakeSbp6G.test.tsx`, `batch503OrthoHashRtlCopy6G.test.tsx`, `electron/__tests__/batch503IpcStandbyEnv.test.mjs`.
> - **Живые счётчики остатков (`HEAD = 086724dfbe`):** `DIARY_043_DRAFT` = **`6` прод / `30` всего** (`apps/web/src`); `"Сохранение..."` (`git grep -F`) = **`0` прод / `12` тест-файлов**; `pricesCatalogModularStylesAndDom.test.tsx` (`createPortal` SSR) и `wave6PatientFlatStackAndEmrDrawer.test.tsx` отмечены в хвостах `RATCHET`.
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = bb3a7fc591`, `DocsSync-Wave48` — `B471` `d01e6fb2a8` ✅, `B472` `f18d322bca` ✅, `B473` `ca5757ffbb` ✅, `B476` `6a81e864dc` ✅, `B475` `bb3a7fc591` ✅ + `Audit29/30/31-RO`):*
> - **✅ Новые 6Г-тесты `Wave48`:** `B471` (`batch471DoctorWalletParity6G.test.tsx`, `wave8ApiRoutesDeepHardening.test.ts` `11/11 PG18`, `7/7 mut`), `B472` (`batch472Audit28ElectronP0.test.mjs`, `7/7 mut`), `B473` (`batch473Audit28MigrationP06G.test.ts`, `batch473EmergencyRestoreAndMigrationUi6G.test.tsx`, `5/5 mut`), `B476` (`6a81e864dc`, `8/8 mut KILLED`: `batch476CbctAxialAndParity6G.test.ts`, `medflexIntegration.test.ts`, `batch264PhantomClinicNameWave26G.test.ts`), **`B475` (`bb3a7fc591`, `5/5 mut KILLED`):** `clinicalImplantsSeedCostHygiene.test.ts`, `marketingRomiChannelsPersist.test.ts`, `photoBridgeRoutes.test.ts`, `copilotLiveUxAnim.test.tsx`, `batch451Audit25AuthWave36G.test.ts`, `patientRegistryAutonomy.test.tsx`, `helium156SecurityMoneyFixes.test.ts`, **`silentZeroBatch2MarketingOrthoSanpinShift6G.test.ts` (`ROT-059` зачищен)**.
> - **🟡 Открытые тестовые и миграционные хвосты (`Audit27/29/31-RO` + `B463/B465/B475`):**
>   * **`21` UTC-зависимый тест (`Audit29-RO` `W-TZ-TESTS`):** `13` в `apps/api/src` (вкл. `batch420AcquiringNdflSigningClinicToken6G.test.ts:633` `slice(0,7)`) + `8` в `apps/web/src` (+ `sampleData/organizations.ts:207`, `demoClinicalCases.ts:310-312,339`, `demoScheduleAndStaffBuilder.ts:111`).
>   * **`electron/__tests__/slot10ZeroBrickTempAndWatch.test.mjs:193`:** фиксирует хардкод `activeVersion === "1.0.0"` (см. `Audit27-RO` `initOrReadBootSlotState`).
>   * **Нет live HTTP SSE теста на `taintedLabels` (`B475` хвост);** ссылка на `bactericidalPrintHelper` остаётся в `apps/web/src/components/print/__tests__/f11aPrintEngineCutover6G.test.tsx`.
>   * **`DIARY_043_DRAFT`:** **`40` файлов** в `apps/web/src` (счёт диска `batch_search`) — перевести писателей на `RECORD_DIARY_DRAFT`, оставить читателей.
>   * **`packages/shared/dist/**` stale** (`byteCommands.js` `2026-12-22`) и **`codebase-memory` `index_repository(mode:"full")`** (`toKopecksBigInt` = `0` после `B458`).

*Предыдущий срез синхронизации `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `+7` коммитов `B446`, `B441`, `B445`, `B447`, `B452`, `B440`, `B453` ✅ + `Audit26-RO`):*
> - **✅ Мутационные доказательства `Wave46` (`58209cc9f0..c84856343a`):** `B446` (`5/5`, `batch446Audit20ClinicalUiSafety6G.test.tsx`), `B441` (`4/4`, `batch441Audit17PayrollNdflPnl6G.test.ts`), `B445` (`10/10`, `batch445Audit141518AuthDrToolsLan6G.test.ts`), `B447` (`7/7`, `copy-slop 0/0`), `B452` (`4/4`, `batch452Audit25AuthWave3b6G.test.ts` + `mobileCompanionEvent6G.test.ts`), `B440` (`7/7`, `batch440Audit16BillingSbp6G.test.ts` + `batch440Audit16SbpCheckout6G.test.tsx`), **`B453` (`10/10`, `17` сьютов, `batch453Audit25AuthWave3c6G.test.ts`, `HEAD`)**.
> - **🧪 Тест-примечания и открытые хвосты (`Wave46` + `Audit26-RO`):**
>   * **`localLanHardwareResilience.test.ts` `1.1` (`:216`) / `1.5` (`:352`):** `GET /api/fiscal/devices/status` и `POST /api/fiscal/queue/auto-retry/start|stop` требуют `x-dente-staff-token` вместе с `x-dente-clinic-token`.
>   * **`waveB3` новогодний UTC-сдвиг:** `waveB3BAccountingPeriodsAndLedgerRot015.test.ts:401,501,575,643,722` и `waveB3FinancialLedgerIntegrity.test.ts:270-274` строят период через `new Date().toISOString().slice(0, 7/10)` вместо `clinicTimezone` (расходятся на стыке `31.12 21:00Z..23:59Z`).
>   * **`wave8ApiRoutesDeepHardening.test.ts`:** `[D3]` (`:306`, `egisz/outbox tenantTxSelfManaged`) и `[D8]` (`:588`, strict UUID в `documents`). **`wave10RoutesAndStrictSchemas.test.ts:374`:** `pairVerify` выдаёт `clinicToken` при `staffToken === null`.
>   * **Мега-монолиты `scripts/` (`Audit26-RO`):** `scripts/check-staged-safety.mjs` (`7 585 L`, `checkRouteOrphanDiffRegression cognitive=305`), `scripts/lib/route-topology.mjs` (`5 645 L`, `cognitive=601/390/370`); **`gitleaks MISSING` в `PATH`**; **`.git/config`: `PLAINTEXT_PAT_PRESENT`**.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `+9` коммитов `B408..B433` поверх `1e70494c89` ✅):*
> - **✅ Мутационные доказательства `Wave43` (`1e70494c89..7d9972d529`):** `B408` (`17/17`), `B426` (`12/12`), `B425` (`14/14`, `batch425Audit11ElectronSecurity6G.test.mjs`), `B423` (`10/10`, `batch423Audit11Hardening.test.ts` + `offlineStorageBridgeSecure.test.ts`), `B421` (`13/14, 1 equiv`, `batch421StudyIngestAndScpSecurity.test.ts` + `batch421ClinicalBundlesOrthoMobile6G.test.tsx`), `B424` (`9/9`, `batch424ExpensesTzCockpitTaxOfficeSanpin6G.test.ts` + `batch424CockpitTaxOfficeSanpinWeb6G.test.tsx`; **починен `branchSwitchIsolationAndIntegrationsHealth6G.test.tsx` `8/8`!**), `B432` (`19/19`, `server.auth.test.mjs`), `B429` (`10/10`, `batch429RequiresResignLabTel44NdflAnalytics6G.test.tsx`), **`B433` (`13/13`, `batch433LanCaOffsiteDpaSync6G.test.mjs` + `crossPlatformThreeRuntimeParity6G.test.ts` `SyncNetworkWatcher` org scope)**.
> - **🔴 Открытые тестовые хвосты `Wave43`:** `apps/api/src/tests/sanpinFixerSurgeon.test.ts:358,372` (`"Melag Vacuklav 23B+"` + `assert.match(..., /Idempotency-Key/i)`); `wave8OfflineAuthLeakDemining.test.ts` (нет `bactericidalShiftActions`); `wave8ApiRoutesDeepHardening.test.ts` hang (`B409` хвост); `batch116PaymentsInvoiceIdCoalesce6G.test.ts` (залипший PG18 fixture); `neon6` #7 (`98 <= 105`); `gitleaks MISSING` в `PATH`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = aad1a8953b`, `DocsSync-Wave42` — `+15` коммитов `B405..B426` ✅ + тестовые хвосты):*
> - **✅ Свои мутационные доказательства `Wave42` (`5f66c64d36..aad1a8953b`):** `B405` (`14/14`), `B415` (`15/15`), `B407` (`15/15`), `B414` (`15/15`), `B410` (`16/16`), `B418` (`16/16`), `B406` (`13/13`), `B413` (`14/14`), `B411` (`15/15`), `B416` (`16/16`), `B419` (`14/14`), `B422` (`20/20`), `B409` (`15/15`), `B408` (`17/17`), `B426` (`12/12`).
> - **🔴 Открытые тестовые хвосты:** `branchSwitchIsolationAndIntegrationsHealth6G.test.tsx` (мок `put`, в сдаче `B424`); `wave8OfflineAuthLeakDemining.test.ts` (отсутствует `bactericidalShiftActions`); `wave8ApiRoutesDeepHardening.test.ts` hang (`B409` хвост); `batch116PaymentsInvoiceIdCoalesce6G.test.ts` (залипший PG18 fixture `dce70000-...-0001`); `neon6` #7 (`98 <= 105`); `gitleaks MISSING` в `PATH`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 92c845d5c4`, `DocsSync-Wave39` / `Batch392` — `B375`, `B378`, `B381`, `B384`, `B385` ✅ поверх `Wave34`):*
> - **✅ Новые 6Г-тесты `Wave39` (`22fb30845f..92c845d5c4`, `origin/main`):**
>   * **Web (`apps/web/src/tests/`, с `--import ./apps/web/testCssStub.mjs`):** `batch375ScheduleSemanticBadgesZero6G.test.tsx` (`B375`, `16/16 mut`, `6/6 ×2`, `66/66 regress`), `batch378SemanticSoftAlertsPart2MobileChip6G.test.tsx` (`B378`, `12/12 mut`, `330/330 AA`), `batch381RadZincCtPlanningCssZeroAndYo6G.test.tsx` (`B381`, `12/12 mut`; **`MAX_MULTIPLE_IMPLEMENTATIONS` затянут `224 → 222`** в `scripts/check-route-callers.mjs:1053`), `batch384OdontogramTokenFallbacksAndLiveInvoiceSemantic6G.test.tsx` (`B384`, `12/12 mut`, `27/27 regress`), `batch385HandoffChipsStageFooterCssYoSettings6G.test.tsx` (`B385`, `16/16 mut`, `11/11 suites`, `HEAD`).
>   * **CLI-флаги сторожей (`проверено по коду`):** `scripts/check-encoding.mjs` **поддерживает `--files`** (`:376,385,463-467,710`); `scripts/check-staged-safety.mjs` **поддерживает `--files`** (`:142-160,7440-7488`); `scripts/quality-ratchet.mjs` по-прежнему без `--files`.
> - **🟡 Открытые тестовые хвосты (`Wave40`):** `batch376VisitSettingsStagePipelineBadgesZero6G.test.tsx:377-380` (strip `handoff-stage-chips-selector` можно снять после `B385` `92c845d5c4`); в грязном WT замечен новый тест `batch389CbctHistBorderCtPanelsDicomCssPurple6G.test.tsx` (проверяет снятие `border-zinc-850`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 487e12fc01`, `DocsSync-Wave34` / `Batch340` — `B322`, `B328`, `B323`, `B329`, `B327`, `B326`, `B334`, `B330`, `B339`, `B332` ✅):*
> - **✅ Новые 6Г-тесты и сторожа `Wave34` (`06482af4f6..487e12fc01`, `origin/main`):**
>   * **API (`apps/api/src/tests/routes/`):** `batch322CrossTenantSelectDistinctFairness6G.test.ts` (`B322`, `13/13 mut`, `4/4 ×2`; `cbctCoronalSagittalBuffer.test.ts` выходит `EXIT=0` без `--test-force-exit`), `batch330PaymentOriginAndWebcalNull6G.test.ts` (`B330`, `6/6 mut`, `4/4 ×2`), `batch332CashboxKopecksToRublesBigInt6G.test.ts` (`B332`, `17/17 mut`, `8/8 ×2`, `HEAD`).
>   * **Shared (`packages/shared/src/tests/`):** `batch329BeforeAfterAndSharePercentBigInt6G.test.ts` (`B329`, `14/14 mut`, `56/56 shared`, `@dental/shared` rebuilt).
>   * **Web (`apps/web/src/tests/`, с `--import ./apps/web/testCssStub.mjs`):** `batch328SuccessSoftFallbacksAndWcag6G.test.tsx` (`B328`, `10/10 mut`, `4/4 ×2`), `batch323LabTzPatientNullTaskDeadlinesOdontoGhost6G.test.tsx` (`B323`, `10/10 mut`, `5/5 ×2`, обновлён `ClinicalTasksHubRedTeam.test.tsx`, `batch300`, `patientReliabilityScore.test.ts`), `rot034Wave2bSettingsDocsWiring.test.tsx` (`B329`, `2` устаревших ассерта), `batch327SelfCheckinPrintInkConsentAbortJawTokens6G.test.tsx` (`B327`, `8/8 mut`, `4/4 ×2`, убран `as any` в `domain70OrthopedicsFixerSurgeon.test.tsx`), `batch326PrintEmptyClinicHeadersAndBrandingWiring6G.test.tsx` (`B326`, `12/12 mut`, `6/6 ×2`, из `w74ClinicTimeAndRequisites.test.ts` убраны `3` мёртвых 2FP SanPiN-теста `875a8a1f18` `ROT-059` — при `quality-ratchet` учесть `--accept-test-removal`), `YandexCalendarSyncsWidget.test.ts` (`B330`, `10/10 ×2`).
>   * **Scripts (`07de4f8908`, `B339`, `scripts/check-staged-safety.mjs` + `scripts/tests/check-staged-safety.test.mjs`):** diff-only сторожа `ANTI_BLIND_HOST_HEADER_POISONING`, single+multiline `kopecksTo*(Number(...))` precision guard и ghost `var(--token, #hex)` guard (`8/8 mut`, `82/82 tests`, `103/103 self-test`, `scripts-budget = 205/205`, `186` `.mjs` в `scripts/**`).
> - **🟡 Активные WT-тесты (`НЕ запушены` на `HEAD = 487e12fc01`):** `batch333DarkroomGreenHexZeroAndYo6G.test.tsx` (`??`), `batch335TelephonyFairness6G.test.ts` (`??`), `batch335ViewerCabinetContractCityAndWarranty6G.test.tsx` (`??`), `batch336AmberEmeraldGhostsAndOdontoCssZero6G.test.tsx` (`A` staged), `batch337LabSuccessClinicalCastPatientDropdownCopilotRgba6G.test.tsx` (`??`), `batch338ProfileNoDenteAnalyticsCsvRosterTzWave2C6G.test.tsx` (`??`).
>
> 📦 **Архив 1:1 (`Batch392` / `DocsSync-Wave39`, `2026-12-31`):** закрытые исторические срезы `Wave33..2026-12-27 W9` перенесены без потерь (`missingNonEmptyLines = 0`) в [`_archive/COMMANDS_AND_TESTS_ARCHIVE.md`](./_archive/COMMANDS_AND_TESTS_ARCHIVE.md). В рутинной работе архив НЕ читать.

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
