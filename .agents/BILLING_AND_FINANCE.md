# 💰 Billing, 54-FZ Fiscal Cashiering & Integrations Highway

> **Срез синхронизации `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B570` `6ed7393b52` ✅, `B578` `0c5c082795` ✅, `B576` `a7a6a42a73` ✅, `B577` `f07d75d0d6` ✅, `B580` `d751204c2d` ✅, `B585` `b7ae3a4c66` ✅, `B583` `a075257be3` ✅ + `Audit50/51/53-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B570` (`6ed7393b52`)** — `treatmentPlanStatusMachine.ts` (`494 L`), процентные скидки в `treatmentPlanTotalsCalculator`/`upsert`/`update`, `planApprovedInvoiceService`, `stageTransitionHandler`; **`B578` (`0c5c082795`)** — close replay и защита от поглощения безнала (`shiftCloseHandler`, `shiftReconciliationEngine`), split-возвраты и валидация (`refundExecutionEngine`, `refundLookupAndValidation`, `cashboxRefundRoutes`), SBP-гард (`receiptSbpStatusHandlers`), честный `501` и `cloudKktRoutes`/`receiptRefundHandler`, рассрочки (`installmentContractsRoutes`/`installmentTranchePayRoutes`), `shiftAutoCloseService`; **`B577` (`f07d75d0d6`)** — fail-closed env fallback, WebTruth-адаптеры (`alfaBank`, `clickUz`, `kaspiPay`, `paymeUz`, `sberbankEcom`, `stripe`, `tbankEacq`, `tochkaBank`, `yookassaV3`), tenant `circuitKey`, refund guards (`sberWebhook/idempotencyHandler`, `paymentStateTransition`, `resourceGovernorService`); **`B576` (`a7a6a42a73`)** — `control-plane` trade-in/licenseTokenV2 и `SelfServiceCheckoutIsland`; **`B580` (`d751204c2d`)** — `cashboxPaymentRoutes.ts`, `slotLeaseAndBookingService.ts`; **`B585` (`b7ae3a4c66`)** — SSOT-цены `surgeryCatalogData.ts`, честная сводка закрытия смены (`useDoctorShiftCloseModalLogic.ts`), `FamilyMemberAddSection.tsx`; **`B583` (`a075257be3`, `HEAD`)** — `receiptCorrectionPrescription.ts` / `receiptSelfCorrectionHandler.ts` паритет. *(На диске `B582` тест `batch582BookingChannelsCommission6G.test.tsx` — конверсия комиссии `100× bps` в `BookingChannelsSettingsCard`.)*
> - **🔴 Открыто (`Audit50/51/53-RO`, `B581..B592` в работе):** **[Blocker P0, ст. 137/138 ТК РФ]** `payrollSettlementHandlers.ts:282,307,311,517-519` + `manageStaffAnalyticsTool.ts:671-692` пишут/выплачивают `signedNetBalanceKop` вместо **`mainPayoutKop`** (двойное удержание долга при `laborCode137CapApplied === true`; расходится с `financialExecutiveReports.ts:495`); **[Major P1]** `payrollSettlementDbQueries.ts:366` (split-month clawback по `periodKey` вместо `toStr.slice(0,7)`), `payrollTypesAndQueries.ts:519-520,540-546` (уволенный врач `=` вместо `<=`); **[Major P1]** `networkConsolidatedPnlService.ts:331-382,458,490-491,637` (full-scan `cashOperations`, двойной счёт `reasonCode=4` + списаний, `createdAt`, `12h/day`), `5`-отчётный дрейф P&L (`financialPnl`/`executiveKpiQuery`/`utilizationRoutes`/`dashboardRoutes` без `'certificate'`), `networkHelpers.ts:296-306` (`toExactIntKopecks -> 0`), `doctorStornoHelper.ts:42-44`, `payrollDatasetAssembly.ts:780-835`, `doctorReports.ts:173,217-218`, `networkPnlAndClearingRoutes.ts:39-48` (мимо `roleMatrixOverrides`); **[Major]** `canSpendFamilyWallet` 5× fail-open (`patientSearchCore.ts:804`, `familyFinanceTypes.ts:75`, `familyGroupWriteRoutes.ts:378,409,422,909`, `managePatientTool.ts:92`, `balanceQueryService.ts:116-140` `or isLegalRepresentative` + `relRows[0]`); `shiftReconciliationEngine.ts:101-111,266-277,624-627` (unbounded `SELECT`, нет `isNotSandbox*Sql()`, `Math.max` income), `shiftCloseHandler.ts:255-261,390`, `bankStatements.ts:246-263`, `insuranceAnalyticsHandlers.ts:171-234,304-312`, `bonusBalanceService.ts:457-468`, `rebookingRoutes.ts:395-467`, `3` клона `parseDecimalRub*ToKopecksBigInt`. **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit53-RO`):** `F13` изоляция `analytics.pnl`.
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B560` `a53421d5e5` ✅, `B561` `620c5b86e4` ✅, `B567` `9810500fea` ✅, `B575` `f035f0fa28` ✅, `B579` `abdbd9bcef` ✅, `B568` `8bc3756549` ✅, `B572` `663ac1bdd8` ✅):*
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B579` (`abdbd9bcef`, `9/9 PG18, 47/47 regress, 16/16 mut`)** — `Audit45` атрибуция ЗП по `COALESCE(appt,plan)` + `payments.paidAt` + `NOT EXISTS clawback` (3 периода `P1→P2→P3`), платные доп. услуги в абонементах, `formatShortEntityCode` `rkoNumber` + replay `markPaid=false`, tie-breaker и `truncated` в `billingPaymentsHandler`; **`B560` (`a53421d5e5`, `8/8 PG18, 23/23 mut`)** — `canSpend=false` на `3` путях, `externalRequestId`/`offlineAttempts` backoff/`try-catch` Phase 2 фискализации, лимиты ШТРИХ-М `250B/64KiB` + `win1251` warn, `balanceKopecks` в `rowToPatient`; **`B567` (`9810500fea`, `8/8 mut, 115/115 shared`)** — `canSpendFamilyWallet=false` и снос `isPrimaryPayer`-алиаса в create/patch схемах, `doctorPayrollControls.css` в `@layer components` (`767.98px` + `6` dark тем); **`B575` (`f035f0fa28`, `59/59, 16/16 mut`)** — fail-closed KKT qty/SNO/payments/`totalKopecks`/clinicTZ QR; **`B568` (`8bc3756549`)** — AST-гард `guessed_bigint_unit_multiplier` (`slotLeaseAndBookingService.ts:56-59` в `B580`); **`B572` (`663ac1bdd8`)** — `spentRub: 0` в `QUICK_CHANNEL_PRESETS`, убрано «ЦСО» в CommerceML.
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Wave56`):** `apps/api/src/routes/analytics/curatorQuery.ts:38-41` (`parseStrictDecimalRubToKopecksBigInt` fail-closed на `typeof value === "bigint"`).
> - **🔴 Открыто (`Wave56`):** `packages/shared/dist` протух (`123` устаревших, `82` сиротских `.js`, вкл. `ffd12Types.{js,d.ts}`, `B560/B561/B563`); `packages/shared/src/documents/ndfl/xmlBuilderCore.ts:204,242,655,723` (`|| "21"`) + `ndflXmlGenerator.ts:179,194` (`docTypeCode: "21"`); `loyaltyCatalogData.ts:338` (`HYGIENE3500`, `3` теста); `slotLeaseAndBookingService.ts:56-59` (`B580`); `batch429:744 ↔ PnlMobileCards.tsx:179` (`показать все`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — статусы `B560/B567/B575/B579` закрыты в `Wave56` выше):*
> - **🔴 Открыто из `Audit43-RO` (`Batch560` P0/Critical):** **`ROT-AUDIT43-02` [Critical]** (`familyGroupWriteRoutes.ts:818-827` — удаление главы семьи молча ставит `canSpend: true` всем `remainingMembers`, вкл. детей и ранее запрещённых! + `useFamilyWalletData.ts:247-249,282-292,472`); **`ROT-AUDIT43-03` [Critical]** (`packages/shared/dist/fiscal/ffd12Types.{js,d.ts}` протух: `20/21/22` vs `src` `70/71/72`, нужен rebuild `@dental/shared`); **`ROT-AUDIT43-05` [Major]** (`receiptKktSender.ts:294` пишет `retryCount: 1` на первичном offline без `offlineAttempts`/`nextRetryAt`; `receiptFiscalizeHandlers.ts:190` без `try/catch` и без `externalRequestId` — риск вечного `pending_print` и двойного чека ATOL; мёртвый `amountRub:227`); **`ROT-AUDIT43-10` [Major]** (`kktProtocolFraming.ts:183-194,711,946` — нет лимита `dataBuffer <= 250`, нет потолка `rx`-буфера, немая потеря CP1251 → `?`); **`ndflTaxService.ts:440-459,906,1003-1007,1388`** (пропуск `country_fiscal_codes` без `tx`, `.toFixed(2) ₽`); **`controlPlaneRowMappers.ts:276,362`** (нет `"pending_verification"`, хардкод `legalBasis`). *(Счётчик `allowClinicTokenWithoutStaff: true` non-test: **`18/21 → 16 ф. / 17 х.`** — `clinicalWorkloadReportsRoutes` и `hardware.ts` переведены на `staffToken`!)*
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B548` (`5d9eb29bed`, `11/11 mut`)** — `fiscalQueueWorker` растущий backoff `offlineAttempts` (`15s → 300s`), `CashBoxNotFoundError` `404` в `clinicFiscalQueries` + без тихой мутации `"main"`, `settings.write` на `marketing`, `LoyaltyFamilyHttpError`, честная nullable аналитика без `services804nCount` (`1` тест-хит остался); **`B549` (`4c31c142a5`, `9/9 mut`)** — fail-closed `FamilyWallet` (`dirtyPermissionsRef`/`historySeqRef`), `QuickExpenseModal` (без РФ-догм, `font-mono` и Cancel bypass), `AnalyticsReportsOverviewSubtab` (честный partial-error + `Intl`); **`B551` (`b658e85987`, `6/8 mut, M5/M8 defense-in-depth`)** — `taxCertificateEngine` (`docTypeCode`/`signatoryRole`/`requireSafeKopecksNumber`/null snapshot); **`B533` (`4bf644b547`, `M17 killed`)** — `.dente-pill-active` контраст `4.86 → 7.88:1` на `5` светлых темах (dark `6.94:1` не тронут); **`B550` (`da60af9aff`)** — `DEFAULT_CLINIC_TIMEZONE` в `cashDaySummary`/`DoctorWalletOverlayModal`/`fiscalReceiptGenerator`/`escPosReceiptBuilder`/`ledgerIntegrityReconciler`.
> - **🔴 Открыто (`Audit42-RO`, `B554`/`B555`/`B557`):** **Cloud KKT WebTruth** (`evotorCloudAdapter.ts:357-371` плоский JSON вместо `receipt: {}`; `cloudKassirAdapter.ts:157-162` ФФД `2108` вместо ОКЕИ `796` и base64 вместо `CodeProductNomenclature` HEX; `ofdRuFermaAdapter.ts:703,707` пропуск `StatusCode === 3` и `"printed"` на `1`; `cloudFiscalProviders.ts:347,474-485,551-580,680` нет SSRF/circuit/`cfg.signal` на ATOL, ISO UTC `timestamp`, `callback_url: ""`, потеря `markingCode`/`clinicTimeZone`; `orangeDataAdapter.ts:550,557,590,690-695` фантомный `{ type: 2 }`, `docId.slice(0,64)`, рассинхрон `circuitKey`; `komtetKassaAdapter.ts` **`[ЗАКРЫТАЯ СПЕКА]`** JSON `"22"`/`"122"` vs `RATE_22/122`; **`cloudKktFactory.ts:824,861,881,897`** вечный `pending_print` при throw; `cloudKktTypes.ts:411,901` `2` знака и `Math.round(qty)`; `kktReceiptPrinter.ts:265,347,376-380,388,402` фейк `"printed"` на `0 ₽` и `"kkm-"+Date.now()`; `FiscalReceiptFactory.ts:165-177` дрейф `packages/shared/dist` `20/21/22` vs `70/71/72`; `crptMarkingService.ts:255,273-309` индексный матч вместо `cis` и `9s+`; `fnOfdWatchdogService.ts:16` `fnValidityEndsAt`); **`B557`** — `analyticsApiSchemas.ts:253,256,264` (`| null` Zod рассинхрон), `rebookingRoutes`, `curatorQuery`/`curatorStageHandler`, `marketingFunnelCalculator`/`marketingSchemas`/`marketingPromoSchemas`; `fiscalReceiptRoutes.ts` (`15L` фасад `./receiptRoutes/index.js` — сверить `retryCount: 1`). **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit42-RO`):** `modulKassaAdapter` (`1102..1114`), `orangeDataAdapter` (`tax: 1/3`, `useTax20`), `resolveCashierFullName`, `cloudKktRoutes`.
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B533` `e5ba655dac` ✅, `B536+540` `18064bed05` ✅, `B537` `1f34e9ba31` ✅, `B538` `d410e18425` ✅, `B545` `9656ce1cf8` ✅, `B546` `448d06edde` ✅ + `Audit41-RO`):*
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B533` (`e5ba655dac`, `16/16 mut`)** — `032 Cashbox` (убран 3-й дубль итога, контраст Split в dark, единые лейблы ПК/моб., снят `opaqueBackdrop`); **`B536+540` (`18064bed05`)** — `payrollLabAllocation`, `0`-chair `null` метрики, `parseStrictRublesToKopecks`; **`B537` (`1f34e9ba31`)** — `payoutAccess` overrides, `wallet ≠ payer`; **`B538` (`d410e18425`)** — `400 CommissionRateRequired` + история комиссий; **`B545` (`9656ce1cf8`)** — void неоплаченных черновиков и блок отката оплаченных; **`B546` (`448d06edde`)** — юр-гейт чекаута сайта (`A40-29`).
> - **🔵 В работе (`B548`/`B549`):** **`ROT-AUDIT41-06`** (`familyGroupWriteRoutes:725-757` + `useFamilyWalletData`), **`ROT-AUDIT41-07`** (`fiscalQueueWorker`), **`ROT-AUDIT41-09`** (аналитика: `utilizationRoutes`, `cohortLtvCalculator`, `dashboardRoutes`, `executiveDoctorsQuery`, `executiveKpiDateUtils`, `executiveKpiQuery`, `doctorProfitabilityCalculator`), **`ROT-AUDIT41-11`** (`clinicFiscalQueries:366,437`, `loyaltyFamilyRoutes`), `QuickExpenseModal` (`onClose` vs `handleSafeClose`, `font-mono`, `"Europe/Moscow"`), `AnalyticsReportsOverviewSubtab` (частичный сбой под нулями). **`ledgerIntegrityReconciler.ts:204`** — единственный API `resolveValidIanaTimeZone(..., "Europe/Moscow")`.
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52` — `7354c170fa` `Batch535` уже в `HEAD`!):*
> - **🟡 `Batch535` (сдан, `17/17 mut KILLED`, коммитится L1):** `analytics/*`, `marketingModules/*`, `documents/{issue,signUkep,taxCertificateEngine}.ts`; **новые хвосты:** `revenueKpiAggregator.ts:104`, `marketingSources.ts:184`, `invitesAndEmptyClinicColdStart6G` (`after` FK). **`Audit40-RO`:** `A40-29` (`SelfServiceCheckoutIsland` позволяет заказы при `LEGAL_OPERATOR_CONFIG === null`).
> - **✅ Закрыто в `Wave52` (`d86fd0204f..f59bebb2c6`):** **`B525` (`f59bebb2c6`, `16/16 mut`):** `createCardOrder` резерв, динамический НДС и **`static_requisites` SBP QR**, черновик КНД 1151156 + `validateRussianInn` + adult/relationship guard, не-`RUB` `CabinetTaxSheet/Tab`; **`B531` (`12a65f2d19`, `11/11 mut`):** `BigInt` `actFinancialCalculations`, `negativeCarryOverKopecks` в `calculateDoctorPayrollSummary`, `null` в `DmsRegistryExportTab`, мультивалютные `MissingPrice`/`ReceiptPrint`/`Roadmap`/`ScheduleGridFooter`/`PriceDiff`; **`B533` (`11e98c9df0`, `11/11 mut`):** `032 CashRegisterStudioModal` (`3` зоны, честная закрытая смена, `52px` моб. CTA, не-`RUB` скрытие РФ НДФЛ/НДС/ИНН), `#finance` `trimWholeFraction`, плоский `FamilyWalletModal` → **`waveA_r3`**; **`B534` (`384a064e9a`, `13/13 mut`):** **`isPrimaryPayer ≠ canSpendFamilyWallet`**, **`fiscalReceiptQueue FOR UPDATE 409`**.
> - **🔴 Открыто (`Audit38/39-RO` + `formatKopecksHumanRu`):** **`payoutAccessService`**, **`staffMutationRoutes`**, **`statusTreatmentPlanHandler`** (`"optimum"`), **`FunnelChannelsTableExpanded`** (`Audit38-RO`, `B535..B542`); **`pipelineDataAggregator.ts:50,69-90,127-143,192-194,301`** (`classifyStage`), **`stageTransitionHandler.ts:90,124-184`** (сиротский счёт), **`planApprovedInvoiceService.ts:105,140,218-221`**, **`staffQueryRoutes.ts:55,60-66,124-135,180,241-246`** (stale `doctorCommissions`) (`Audit39-RO`, `Batch544+`); **`formatKopecksHumanRu`** (`24` ф. в `apps/` + `3` ф. в `packages/shared/src/`).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B508`, `B509`, `B510`, `B513`, `B514`, `B515`, `B519`, `B521`, `B524`, `B527` ✅ + `Audit35/36/37-RO`):*
> - **✅ Дополнительно (`B524`/`B527`):** `B524` (`6a77866270`) закрыл **`ROT-SYNC-RECONCILE-CASHBOX-BYPASS`**, **`ROT-SYNC-INVOICE-PAID-STATUS-INJECTION`** и `150k` НДФЛ в `TreatmentPlanTab`; `B527` (`81c128f16e`) закрыл хвосты `B514` (`opsQueuesRoutes` `409` + `sbpWebhookSuccess` `500`).
> - **🔴 Новое `Audit37-RO`:** **`ROT-PATIENT-REL-PRIMARY-PAYER-LEAK` [Critical]** (`familyGroupWriteRoutes.ts:84,102,696`, `patientRelationships.ts:390,550`, `portalTaxCertRoutes.ts:299-316`), `labOrderPayDb.ts:105-120` (расход без открытой смены), `labOrderPatchDb.ts:134,382-395` (`patient_fault` → `0 ₽`), `cohortLtvCalculator.ts:154-159` (`"Month 12"`), `utilizationRoutes.ts:302`/`dashboardRoutes.ts:87` (`last_month` без `endDate`), `executiveKpiDateUtils`/`executiveDoctorsQuery` догмы (`3 500`, `6k..15k ₽/ч`).
> - **✅ Закрыто в `Wave51` (`69cb4f1d46..67e8dad8bb`):**
>   * **`B514` (`9994431d1e`, `9/9 mut`):** **`ROT-FISCAL-SAGA-DOUBLE-CHECK` закрыт** — fail-closed `409` при `KKT_DISPATCHING`/`KKT_UNKNOWN_TIMEOUT`, PG18 saga state + `AbortSignal`, `organizationId` во всех `6/6` облачных адаптерах + Komtet `webhookUrlForVerify`, сняты `10531`/`701` (в пользу `1020`), per-org `circuitKey` Сбера + `clientMutationId`.
>   * **`B510` (`c698b28002`, `6/6 mut`) + `B515` (`a2718ec9b9`, `7/7 mut`) + `B521` (`0e80277114`, `8/8 mut`):** закрыты **`D-W3b` и `D-W3c`** (`15` ф. finance/payroll/shift + `16` ф. insurance/loyalty/catalog + `52` ф. inventory/lab/settings; `null` вместо `0`, `KWD 3dp`/`UZS 0-display`/`JPY` integer, `RU_MONEY_MINUS`, `labExpressPresetsData` без фантомных цен).
>   * **`B519` (`0430c8ca99`, `8/8 mut`):** `splitKopecks` для пакетов (`1000/3=334+333+333`), **потолок НДФЛ код 01 = `150 000 ₽`** (скрыт для не-RUB), снос дубля `basisPointsFromPercent`, `clinicTimezone`+`BigInt` в `chairDoctorOccupancyTally`, `17` ф. visit/contract/act/schedule.
>   * **`B508` (`26a006c047`), `B509` (`f27a4c7b80`), `B513` (`2d65988630`):** метод/FFD/audit per-allocation в смешанных FIFO-возвратах; `receiptItemMapper`/`ReceiptPrint` → `vat_22` 2026 & `VAT_RATE_LABELS_RU`; `CashRegisterShiftSection` → `formatMinorDisplayMoney`.
> - **🔴 Открыто (`Audit36-RO` + хвосты `B510/B514/B515/B519` + `D-W4/D-W5`):** **`ROT-SYNC-RECONCILE-CASHBOX-BYPASS` [Critical]** (`pgOfflineReconcilerStore.ts:996-1160` мимо `processCashboxPayment` + безлимитный `refund`), **`ROT-SYNC-INVOICE-PAID-STATUS-INJECTION` [Critical]** (`syncAdministrativeHandlers.ts:378,440` + `:340,360`), `TreatmentPlanTab.tsx:194-200` (13% без лимита 150к), `createCardOrderHandler.ts:248` / `sbpQrAndStatusHandlers.ts:219`; хвосты: `B514` (`opsQueuesRoutes` retry + Сбер `500`), `B510` (`CashReceiptPrintModal`/`ServiceReceiptPrintDocument`/`ReceiptPrintFiscalFooter`, `PayrollSummaryTable`, `payrollCatalogData`), `B515` (`DmsRegistryExportTab`, `usePriceDiffPanesState`), `B519` (`MissingPriceInlineEditor`, `TreatmentPlanContractSignatures`, `actFinancialCalculations`, `treatmentRoadmapLayout`, `AppointmentCardContainer`, `ScheduleGridFooter`); `rub_web_all = 190/424` (`treatment-plans=23/35`, `visit=20/35`, `schedule=10/27`, `settings=3/4`).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B494..B498`, `B502`, `B504`, `B506`, `B507` ✅ + полные `Audit33-RO`/`Audit34-RO`):*
> - **✅ Закрыто в `Wave50` (`386d948f2b..69cb4f1d46`):**
>   * **`B494` (`9de9be3846`, `10/10 mut`):** Сбер **`code === 4`** строго до `forceReverse` (идемпотентный леджер возврата + `REVERSED`/unknown `rawStatus`); убраны фантомные МДЛП-теги `10531`/`701` из ФФД 1.2 чеков и `paymentFiscalSaga`; **FNS ED-7-20/662 Table 114 (`day=70`, `hour=71`, `minute=72`, `other=255`)** в `ffd12Types`/`FiscalReceiptFactory`/`kktProtocolFraming`; fail-closed `tag1199`; дробный `quantity` BigInt и `scopeId` в `fiscalTaxation.ts`.
>   * **`B495` (`3163c0c318`, `7/7 mut`) + `B504` (`3b3846b4d5`, `9/9 mut`):** cloud KKT fail-closed env fallback (`allowEnvFallback`), детерминированный `orderBy`/scope, `onConflictDoNothing` (`CLOUD_KKT_DEDUP_PENDING`), обязательные `webhookSecret`/`webhookUrlForVerify` (`ModulKassa`/`LifePay`/`Komtet`), **`hasCompleteFiscalTriplet` во всех `6/6` адаптерах + `cloudKktRoutes.ts` webhook (+ `payments.fiscalReceipt*`)**, per-org `circuitKey` во всех **`7/7`** адаптерах (с OrangeData), phone/email split в `ModulKassa`, убраны query-секреты `LifePay` (`email` mode документирован), `BoundedTtlMap` + zero-sum в `Ferma`, `Evotor` `COMBO_PAY` + paging + Hamilton, `Table 114`.
>   * **`B496` (`a0998958c5`, `10/10 mut`):** **`vat_22` 2026 по умолчанию** в `mixedFiscalReceipt.ts` без подстрочного матчинга сертификатов + изоляция `certificatesKopecks`; безнальные анонимные продажи сертификатов в `cashOperations`; fail-closed `400` на списании без пациента/счёта; полный ФФД 1.2 payload + replay + `clinicTimezone`; `maxCoverage`, lock order (`patients → balances → TTL`) и `remainingPoolPoints` replay в бонусах.
>   * **`B497` (`c5e5543f73`, `9/9 mut`) + `B507` (`686958148d`, `7/7 mut`):** смешанные FIFO-возвраты (`fiscalizedRefundPaymentId`/`originalPaymentId`, `clientMutationId` replay); **единый advisory lock `retail_placeholder_patient` в `3` точках** (`refundExecutionEngine`, `billingLookups`, `acquireLockAndReplayStage`); fail-closed ДМС `release` (`409 cancelled/zero/exceeds`); `partialRefundEngine`/`treatmentBudgetEngine`/`treatmentPlanStages` → `formatMinorMoney` (`toLocaleString("ru-RU")` в `packages/shared/src/finance/` = **`0`**!).
>   * **`B498` (`69cb4f1d46`, `8/8 mut`, `HEAD`):** `installmentTranchePayRoutes` (`paymentMethod` vs `cashBox`, реальный `tag1008` контакт, сессионный `operatorId`, сохранение частичных `paidAt`/`cashOperationId`, аудит/replay), удалены фейковый `sbpQrUrl`/пресеты/`boxes[0]`, проводка через `cashboxApi` (DTO/`clinicTimezone`/`Idempotency-Key`), `monthlyPaymentKopecks` и `FISCAL_RECEIPT_NOT_ISSUED`.
>   * **`B502`/`D-W3a` (`636c9b9abf`, `6/6 mut`) + `B506` (`d76d3a0d3a`, `6/6 mut`):** `23` ф. кассы/биллинга/счетов на `formatDisplayMoney`/`DenteMoney`/`getCurrencyInputMeta`/`parseNonNegativeMajorDraft` + `formatMinorUnitsForInput` (`0/2/3`, `BigInt > 2^53`), ASCII CP866 лента, транслитерация CP1251 в `financialReportPdfExporter.ts` без `?`, 2FP-удалён `#payment-checkout-bar` (`0` non-test).
> - **🔴 Открыто (`Audit33-RO` / `Audit34-RO` / `WT`):** **`ROT-FISCAL-SAGA-DOUBLE-CHECK` [Critical, `OPEN`]** (`paymentFiscalSaga.ts:102-130,166,227,236-248,274,302-315,393-438,473,545,582-607`: двойной чек при `KKT_DISPATCHING`/`KKT_UNKNOWN_TIMEOUT`/`DEAD_LETTER`, `23505`, мёртвый `AbortSignal`, `kktRegNumber: cfg.host`, `"Автозакрытие смены 24ч"`, `patientId=paymentId||clinicId`, `usn_income`, `randomUUID()`, `fnSerial`, перезапись JSONB, полночь); **`B508` WT** (`refundExecutionEngine`, `cashbox`); **`B510`/`D-W3b` WT** (`26+` ф. finance/payroll/shift); **`D-W3c` `OPEN`** (`inventory=9`, `lab=22`, `settings=13`, `CorporateContractsPanel.tsx:544`, `PieceRateDeductionInputs.tsx:52,75,98,99`); `B505` WT (`useLoyaltyStudioState.ts`). *`VisualQA Waves A..D` в работе (`docs/proofs/` последн. PNG `2026-12-30`).*
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B470` ✅, `B478` ✅, `B479`/`D-W1` ✅, `B485`/`D-W2` ✅, `B487` ✅, `B488` ✅, `B493` ✅ + полный `Audit32-RO`):*
> - **✅ Закрыто в `Wave49` (`ee3efdd801..086724dfbe`):**
>   * **`B487` (`54912773ee`, `7/7 mut`):** fail-closed `ambiguous`/`requiresReconciliation` в Sber POS и `ShiftSberPosSection`; **`doctorRefundProcessor.ts` переведён на `formatKopecksToRub` SSOT**; неизвестный метод в `rowFieldDispatcher` → `"other"`.
>   * **`B488` (`d9df84bd25`, `6/6 mut`):** `requireSafeKopecksNumber` в `fastCheckoutPresetEngine` и `cashRegisterSplitsData`; keyset `rebookingRoutes`. **`B470` (`b62ab094bb`):** fail-closed `RangeError` в `toKopecksBigInt` и `rubToKopecks`.
>   * **`B479` / `D-W1` (`79d8b5bb2a`, `23` ф., `6/6 mut`)** & **`B485` / `D-W2` (`dd101134c3`, `24` ф., `5/5 mut`)** & **`B493` (`2e9bc244d8`, `5/5 mut`):** `formatDisplayMoney`/`DenteMoney`/`getCurrencyInputMeta` (`KWD step 0.001`, `JPY step 1`, `UZS step 0.01` vs display `0`), точный `BigInt`-остаток в `CabinetTreatmentPlansTab`, `PriceItemEditModal` и `StrictNumericDraftInput`.
> - **🟡 `Audit32-RO` (`IN PROGRESS (WT)` — пиры правят, НЕ `DONE`!):**
>   * **`B494` WT:** `ROT-SBER-CANCEL-RECONCILE-CODE4` [Blocker] (`sberbankCancelReconcileRoute.ts:108-114,273,279-283,385`), `ROT-FFD12-PHANTOM-TAG-10531` [Critical] (`FiscalReceiptFactory.ts:158,195` + `paymentFiscalSaga.ts` + `resolveTag2108`/`resolveTag1199`), `fiscalTaxation.ts:227,333` (`parseInt` на дробном `quantity`).
>   * **`B495` WT:** `ROT-CLOUD-KKT-ENV-TENANT-LEAK` [Critical] (`cloudKktFactory.ts:239-252,281-584,668-684`, `orangeDataAdapter.ts:654,764`), `ROT-CLOUD-KKT-DISPATCH-LOSS` [Critical] (`cloudFiscalProviders.ts:193-209,267,273,451,464-468,495`), `ROT-MIXED-RECEIPT-VAT20-AND-CERT` [Critical] (`mixedFiscalReceipt.ts:51-234,479,515,541-542,572` — **VAT `22%/5%/7%` в 2026 г.!**), `ROT-CERT-LEDGER-AND-REPLAY` (`certificateIssuance.ts`/`certificateRedemption.ts`), `ROT-LOYALTY-FAMILY-CAP-AND-RACE` (`bonusRedemptionFamily.ts`/`Single.ts`/`bonusBalanceService.ts`).
>   * **`B497` WT:** `ROT-REFUND-FIFO-FISCAL-LINK` (`refundExecutionEngine.ts:760-769,1004-1022`), `ROT-DMS-RELEASE-NO-LEDGER` (`guaranteeLetterUsageHandlers.ts`). **`B498` WT:** `ROT-INSTALLMENTS-METHOD-AND-FAKE-SBP` (`usePatientInstallmentsState.ts`/`Api.ts`, `InstallmentsPresetCreatorSubView.tsx`, `installmentTranchePayRoutes.ts`). **`B500` WT:** `commerceMl209/{xmlUtils,catalogBuilder}.ts` & `estimateHtmlRenderer.ts` (`ru-RU`/`₽`).
> - **🔴 Открыто (`D-W3` T.A.R.S. переоценка):** **`D-W3a` (`23` ф. Касса/Биллинг/Рассрочки)** + **`D-W3b` (`26` ф. Финансы/ЗП/Смена/ДМС/Лояльность/Каталог, CP1251 `financialReportPdfExporter.ts`)** + **`D-W3c` (`39` ф. Склад/ЗТЛ/Настройки)** = **`88` ф. ядра + `>100` вне ядра** (`D-W4/D-W5`). `HistoryFinancialSummary.tsx:29-30`, `useFamily{Topup,Spend}Mutation.ts`. *UI-волны `B417..B492` ждут `4-State PNG` + `flash`-критика.*
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 6a81e864dc`, `DocsSync-Wave48` — `B471` `d01e6fb2a8` ✅, `B473` `ca5757ffbb` ✅, `B472` `f18d322bca` ✅ + `Audit30/31-RO`):*
> - **✅ Закрыто в `Wave48`:**
>   * **`B471` (`d01e6fb2a8`, `12` ф., `7/7 mut`, `11/11 PG18`):** строгий RBAC в `wave8 D3/D8`; `doctorMyEarningsHandler.ts` сериализует `paidAmountKop`/`unpaidAmountKop`/`unpaidOrdersCount`; `DoctorPieceRateWalletView` (`pieceRateWallet/{WalletKpiLedger,WalletAdjustmentsSection,ReconciliationModal}`, `@layer` CSS) отображает `stornoItems`/`refundDeductions`/`ndflBreakdownByRateKop`/`chairRentalKop`/`netPayoutToDoctorKop` через `<DenteMoney>` и серверный НДФЛ YTD.
>   * **`B473` (`ca5757ffbb`, `27` ф., `5/5 mut KILLED`):** `istomAndMedialog.ts:31` больше не маппит `bonus_balance` в `advanceBalanceKopecks`; починены `parseFiscalizedFlag || true` и `legacyAdvanceAlreadyFiscalized` дефолты; неизвестный способ оплаты маппится в `"other"`; дельты `outcome` применяются строго после выхода из `SAVEPOINT`.
> - **🔴 Открытые хвосты (`B471` / `B473` / `Audit30/31-RO`):**
>   * **`doctorRefundProcessor.ts:63-64` (`packages/shared/src/finance/payrollModules/`):** остаточный `kopecksToRubles(clawbackKop).toLocaleString("ru-RU")` + зашитый `₽` в `labelRu` (рядом `:65`).
>   * **`rowFieldDispatcher.pure.ts:289` (`B473` хвост):** `normalizeEnumValue(rawValue, PAYMENT_METHOD_SYNONYMS, "card")` вместо `"other"` (рядом `:294`).
>   * **`Audit30-RO` / `Audit31-RO`:** `rebookingRoutes.ts:57-59,173-186,393-402,547-557` (`100k×2` heap, `"target_met"` при `0` и пустом `staffName: ""`, строковый дедуп однофамильцев); `executiveKpiQuery.ts:274-281,403-404` (seq scan без `startDate`, мёртвые переменные `cashLabExpensesKopBig`/`cashMaterialsExpensesKopBig`); `doctorProfitabilityCalculator.ts:49,103,183`; `cohortLtvCalculator.ts:55-96`; `marketingPromoHandlers.ts:166` (`POST`/`PATCH` на голом `clinicToken`); `sbpQrService.ts:221-223` (`B478` WT); `pnlRevenueModel.ts:78-83` (`one_chair`).

*Предыдущий срез синхронизации `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B440` `2bc469605c` ✅, `B441` `6bee23dd7d` ✅, `B445` `68242e9c26` ✅ + `Audit26-RO`):*
> - **✅ Закрыто в `Wave46`:**
>   * **`B440` (`2bc469605c`, `50` ф., `7/7 mut`):** `sbp:operationId → clientMutationId` (защита от двойной оплаты), cross-path refund saga lock (`409 RefundInProgress` в `cashboxRefundRoutes.ts:146`), T-Bank `Receipt` вне `Token` + Vault (`tbankEacqAdapter.ts`), Tochka `202 refund_pending`, partial vs full `sbpWebhookRefund`, SSOT `fiscalizationOwner`, точные `BigInt` `refundedItemAllocations` (`refundExecutionEngine.ts:170,988`), `sbpQrService` через адаптер + advisory lock, `depositSource` + порядок `familyWallet`, **`BigInt` JSON фикс**, **`cashboxLedgerStage.ts:21` `ReferenceError` закрыт**, lock-order закрытия смены + `kktWarning`, `emrApi` код ошибки + `sbpOperationId` в ленте + UI-оси.
>   * **`B441` (`6bee23dd7d`, `51` ф., `4/4 mut`):** zero-DDL `clinic.legal.tax_office_code`, **системный баг Drizzle `jsonb` leading-zero**, 5-ступ. прогрессивный `BigInt` НДФЛ (0-drift балансировка + межгодовые предупреждения), RBAC-гард прибыли в `GET /api/expenses/summary`, keyset `networkConsolidatedPnl` и сторно/TZ в `executiveKpiQuery`, `assistantPayroll` `422` потолок и `BigInt`, ТК ст.137 `applied_partial`, изоляция ЗП `solo_doctor`, `leads` CSV-экранирование.
>   * **`B445` (`68242e9c26`, `64` ф., `10/10 mut`):** блок фейк-оплаты в `labComments`, проверка периода/идемпотентности/Гамильтона/аудита в AI-тулах кассы, `createInvoiceDraft` (`"draft"` + откат `treatment_items`).
> - **🔴 Открыто из `Audit26-RO` & Hard Locks:**
>   * **Фискальные воркеры:** `fiscalHealthChecker.ts:97-130` (`orgWorkers`, мёртвый `_unusedExecutor:104`, глобальный `LanKktDriverService.checkDeviceStatus():112`) и `fiscalQueueWorker.ts:777-808` (`orgTimers` — без лимита/idle eviction).
>   * **Float `.toFixed(2) ₽` и `"ru-RU"` мимо `formatMinorMoney`:** `shiftClosingActTemplate.ts:41-64` (`12` вызовов, без `ё`), `escPosReceiptBuilder.ts:232-385`, `KktReceiptFeedbackCard.tsx:54`, `kktFiscalPipeline.ts:176,206`, `cashRegisterSplitsData.ts:132-139`.
>   * **Клон `toKopecksBigInt` ×3 (`return 0n`):** `fiscalTaxation.ts:144`, `acquiringGatewayService.ts:799`, `invoiceMixedFiscalBuilder.ts:109`. `CashBoxHardwareSummary` в `clinicFiscalQueries.ts:44` уже содержит `balanceKopecks: number` (уточнение к `Audit26-RO`).
>   * **Конфликты/Hard Locks:** **`C2b (в)` / `S12-02`** (`depositAndFamilyStage.ts:432-436` — списывать ли с кошелька его собственное пополнение); **`cashboxAccessGuard.ts:23-26`** (`{"solo_doctor", "one_chair"}`) vs **`medlegalRbac.ts:294`** (`=== "solo_doctor"`); **`localLanHardwareResilience.test.ts` `1.1` (`:216`) / `1.5` (`:352`)** (требуют `staffToken`); **`waveB3` новогодний UTC-сдвиг** (`waveB3BAccountingPeriodsAndLedgerRot015.test.ts:401,501,575,643,722`, `waveB3FinancialLedgerIntegrity.test.ts:270-274`); `DDL 0365+` (`payment_execution_sagas.fiscalization_owner`, `payment_refund_item_allocations`, `tax_office_code`, `doctor_salary_advances`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B443` `58209cc9f0` ✅, `B444` `078eff533b` ✅, `B439` `89d98433e1` ✅ + `Audit25-RO`; в WT `B440`/`B449`/`B451`):*
> - **🚨 P0 находка пира в `HEAD = 58209cc9f0` (`→ B440` WT):** `apps/api/src/routes/cashbox/paymentStages/cashboxLedgerStage.ts:292` вызывает `requireSafeKopecksNumber` **без импорта** (`ReferenceError` при безнале картой!); в текущем WT импорт уже добавлен на `:21` (`B440`, ждёт коммита).
> - **✅ Закрыто в `Wave45`:** `B444` (`078eff533b`: `branchCacheLeaseDaemon ↔ mixedVatContracts .strict()`, ШТРИХ-М `frameLen+3` + tz, `0x85` `[ЗАКРЫТАЯ СПЕКА]`, `payments.css` `2×48px`/`88dvh`); `B443` (`58209cc9f0`: waybill advisory lock & BigInt НДС, `outerTx storno EXISTS`, BOM non-returnable refund + DMS `guaranteeLetterId` fallback); `B439` (`89d98433e1`: payroll/chat RBAC; хвосты: нет `payroll.write` в `PERMISSIONS`, нет таблицы `doctor_salary_advances`).
> - **🔴 Новое из `Audit25-RO`:** **`ROT-FISCAL-AGENT-SIGN-DROPPED` (`→ B451` WT)** (`useClinicFiscalSettings.ts:75-82,121-133` + `FiscalAgentSettings.tsx:86-99`: `agentSign` загружается, но НЕ уходит в `putClinicFiscal`); **`ROT-AI-UNDO-FISCAL-WT`** (`aiUndoLedgerService.ts:350-369`: в `HEAD` нет проверки `fiscalReceiptQueue`, в WT стоит внутри `if (paymentRows.length > 0)` и с `.limit(10)` → SQL `EXISTS` без лимита); **`ROT-SETTINGS-HARDCODES-AND-PCTA` (`→ B452`)** (`taxationPresets.ts:46-59` `BRANCH_OPTIONS`/`"Симулятор ККТ"`, `CloudKktSection.tsx:51` синтетический локальный email, `useKktActions.ts:78-89` `shiftNumber:142`, `SettingsPricesCategoryGroup.tsx:157-162` `"Без НДС (ст.149)"` на УСН, `pCTA=2` в `TaxationCardHeader:55`); **`loyaltyModules/*`:** в `HEAD = 58209cc9f0` `5/5` всё ещё `allowClinicTokenWithoutStaff: true`, в WT (`B449`) уже `5/5 false`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B438` `26302e1b09` ✅, `B420` `e44641004f` ✅, `B430` `73ce368a5d` ✅, `B431` `a8adaa7b80` ✅, `B428` `2b36a6033f` ✅ + `Audit16`/`17`/`24-RO`; фиксер `Batch449`):**
> - **🔴 Открыто из `Audit24-RO` (`Batch449`):**
>   - **`ROT-BANK-INSTALLMENT-WEBTRUTH-PII`:** `bankInstallmentEngine.ts:294-319` (`4` неподтверждённых URL Сбер/Т-Банк/Подели/Яндекс Сплит, утечка `patientId`/`clientPhone`/`stage`/`clinicInn` в query string, `Date.now().slice(-6)`).
>   - **`ROT-LOYALTY-HARDCODES-AND-UUID-UX` (`6.0/10`):** противоречие `loyaltyCatalogData.ts:44` (`5%`) vs `:61` (`7%`); `LoyaltyStudioModal.tsx:231,442,456,503,527,546,588,606` (`1 бонус = 1 ₽`, `1 000`, `7701-XXXX`, `+7`, `slice(0,4/10)` теряют `50 000 ₽` и 11-й+ сертификат); `3` ручных UUID-инпута (`LoyaltyReferralActionsCard.tsx:100,119`, `LoyaltyAdvancedBonusPanel.tsx:39-44,206,259` + `selectedWorkspaceRole`); `LoyaltyAbonementsTab.tsx:104,113-116` (`staff[0]`, `16000`/`4500`); `useLoyaltyStudioState.ts:198-272,330,366,397` (`?? 0`, `tx-${Date.now()}`); `POST /api/loyalty/accrue` (`loyaltyBalanceRoutes.ts:58`) разрешает `clinicToken` + `patients.write`.
>   - **Маркетинг & дубли (`Audit24-RO`):** `MarketingCampaignAnalytics.tsx:20,218` (ложный `0`, float), `MarketingCampaignDetail.tsx:29-33,62,91` (float-тарифы `SMS/WA/TG`, `{Клиника}`); клон `toKopecksBigInt` (`acquiringGatewayService:507 ↔ invoiceMixedFiscalBuilder:109`); `useBankInstallmentLogic.ts:282`; `listInvoicesHandler.ts:445`. **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit24-RO`):** `CashRegisterStudioFooter`/`InvoicesToolbar`/`CashRegisterTapeSection` (**`9.2/10`**), `B431` `501` manual refund стык, `B430` `refundExecutionEngine`, `B438` `outboxUpcasterRegistry`.
>
> - **✅ Закрыто в `Wave44`:** **`B438` (`26302e1b09`, `16/16 mut`, `HEAD`)** (исправлена инверсия v1 `isRefund → "refunded"` и защита `5` `PROTECTED_INVOICE_STATUSES` в `PgOfflineReconcilerStore`); `B420` (`15/15 mut`: 3-фазная acquiring refund saga с `fiscalizationOwner` merge, межгодовой гард НДФЛ, топ-5 `requireStaffToken`); `B430` (`14/14 mut`: signed refund flow в settlement, `family_group_not_found` fail-closed, `coveredAgg` SQL + C2b, удалён `ASSISTANT_SHIFT_RULE`, `rateConfigured: false`); `B431` (`16/16 mut`: walk-in SBP QR `patientId`, manual refund UX `501`, WebTruth T-Bank EACQ v2 & Sber Plati QR v3, `parseSafeHttpUrl`/`requireSafeKopecksNumber`); `B428` (`publicBudgetRoutes` strict `requireSafeKopecksNumber`). *(В работе **`B445`**: `createInvoiceDraftTool.ts:138,176-188` `"pending"` невидим в `pendingInvoicesHandler`/`listInvoicesHandler`; хвост `B417` `taxOfficeCode` в `familyTaxBatchEngine.ts:98` → `B441`.)*
> - **🔴 Открыто из `Audit16` (Касса, СБП, Эквайринг, Возвраты, ККТ):**
>   - **Blocker:** `CheckoutPaymentMethods.tsx:355 ↔ useCashRegisterStudioState.ts:735` (разрыв `operationId → clientMutationId` → двойная оплата или `404` при SBP-возврате); `refundExecutionEngine.ts:122,687-694` vs `acquiringGatewayService.ts:1774,2574` (ручной возврат кассы обходит `sber_tx` lock & `PENDING_REFUND_SAGA_STATES`; вебхук не закрывает saga).
>   - **Critical:** `sbpRefundRouteHandler.ts:390-398` (не передаёт `Receipt` в `TBankSbpAdapter.createRefund` для частичного возврата ККТ, читает `process.env` мимо Vault, коммитит Tochka `"accepted"` как финальный возврат, передаёт `lockedPay.id` вместо `insertedRefundRow.id` в `applyAcquiringCashboxLedgerInTx`, удаляет `inflightKey` при таймауте `:401-422`); `sbpWebhookRefund.ts:125-257` (частичный → полный `"refunded"`, `paymentId = original`); `sbpWebhookSuccess.ts:251-315` (без `clinicId`/`fiscalReceipt`/`fiscalizationOwner`); `.includes("fiscalizationOwner:...")` (`limit(1)` в 3 файлах — нужна колонка в `DDL 0365+`!); `refundExecutionEngine.ts:960-996` (`coveredAgg` subset — нужна `payment_refund_item_allocations` в `DDL 0365+`!) + `:843-870` (перетирает `reconcileInvoiceBalanceInDb`).
>   - **Major:** `sbpQrService.ts:126-140` мимо `sbpBankAdapters.ts`; `sbpQrRouteHandlers.ts:154-198,299-310` (`onConflictDoUpdate` затирает `in_flight`, нет `<= remainingInvoiceKopecks`); `sbpQrEngine.ts:108-111` (UUID `orderId` в `invoiceId`); `useSbpPolling.ts` (нет `AbortController`, `operationIdRef` не сбрасывается, `Enter` вызывает `confirm_manual` без проверки банка); `SbpDynamicQrCard.tsx:45-49`; `CashRegisterTapeSection.tsx:76,281` (`cash_operations.id` вместо `orderId`/`clientMutationId` → `404`); `emrApi.ts:320` глотает `err.code`; `cashboxApi.ts:986`; `validatePaymentInputStage`/`depositAndFamilyStage`/`splitAllocationStage` (C2b тихий redirect, `topup+spend`, `relHead` без `canSpendFamilyWallet`/`ORDER BY`); `invoiceBalanceReconciler.ts:347` (ДМС release при `documentId === invoice.id`, `1000`-row `RangeError`); `QuickClinicalInsertBar.tsx:112,148,200` (прямой `fetch`, `"2500"`); `shiftCloseHandler.ts:171-212,296-298,563-586`; `shiftLifecycleRoutes.ts:72,295`; `shiftReconciliationEngine.ts:575-687` (float); `updateInvoiceHandler.ts` (без status FSM); `CashRegisterStudioModal.tsx:167` `truncate`; `CheckoutPaymentMethods.tsx:388` банки.
> - **🔴 Открыто из `Audit17` (ЗП IDENT, НДФЛ 22%, PnL, Расходы, Сеть, Вычет ФНС):**
>   - **P0:** `GET /api/expenses/summary` (`expenses.ts:450`) закрыт лишь `finance.read` → утечка прибыли/маржи мимо `analytics.pnl`; `revenueAndDebtReportsRoutes.ts:25-27` + `clinicalWorkloadReportsRoutes.ts:17-19` (`allowClinicTokenWithoutStaff: true`); **`tax_office_code` нет в PG18** (`DENTE_TAX_OFFICE_CODE` vs `DENTE_FNS_TAX_OFFICE_CODE`, `inn.slice(0,4)`/`"0000"`/`"7700"`); `ndflTaxService.ts:588-611,819-862` (возврат 2026 по оплате 2025, нет фильтра `isPersonalAdvanceTopup`/`advance_offset`, `taxDeductionPrepareService` пропускает ДМС/бонус/сертификат, `useDocumentsStudioModel:430-450` смешивает прошлые годы); `assistantPayrollReports.ts:242-246` (`RangeError → 500`), `rateConfigured: false` (`0` читателей в `apps/web/src`), `unitEconomicsMaterializer.ts:696` (остался `ASSISTANT_SHIFT_RULE`), `assistantPayrollEngine.ts:49-51` (13% float).
>   - **Major:** `doctorMyEarningsHandler.ts:220-238` (нет `cumulativeYtdGrossKop`/`pendingClawbackKop`/возвратов); `payrollDatasetQuery.ts:303,387` (`clawback`, `cancelled`, абонемент); `payrollSettlementDbQueries.ts:334-347,624-696` (`applied` при 20% ТК, тихий skip `reopen`); `payrollSettlementHandlers.ts:249,263,286` (`advancePayoutKop: 0` на `all`); `expenses.ts:264,310-335,475` (безлимитный `cash_operations`, без `clinicId`/`branchId`); `networkConsolidatedPnlService.ts` (`storno`/keyset/payroll/`isNotVoidedOrCancelledInvoicePaymentSql`/`parseFloat`, нужна колонка **`lab_orders.clinic_id`**); `executiveKpiQuery.ts:327-411`; `leadsFunnelExport.ts` (`LTV`, `"CRM ДЕНТЕ"`, `100%` Day-1 в `funnelStagesCalculator.ts:28-29`); `DoctorPayrollReport.tsx` (`isSoloDoctor`); `doctorPayslipHtmlExporter.ts:30`; `categoryCardComputer.ts` (`"curaprox"`, `"e.max"`, `?? 100`); `AnalyticsForecastLtvSubtab.tsx:86,174`; `taxCertificateEngine.ts:212,439`; `useFnsTaxState.ts:103` (`10 000 ₽`); `W64` (`payroll_adjustments`/`doctor_installment_payout_tails`/`patient_reclamations`).
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit16`/`17`):** `TochkaSbpAdapter`, `TBankSbpAdapter` SHA-256 `Token`, `SberSbpAdapter`, `sbpWebhookProcessor` `PENDING`, `resolveEffectiveCashierFullName`, `cashlessAcquiringLedger`, `solo_doctor` без ИНН, `shiftCloseHandler` Phase 3 lock, `familySpendAuthorization`, `invoiceCrudHandlers`, `expenses/summary` payments keyset `LIMIT 500`, `payroll.ts` `routeFactories`, `progressiveNdflCalculator`, `identSalaryModelHelper`/`doctorServiceItemCalculator`, `escapeCsvCell`, `networkPnlAndClearingRoutes` RBAC, `taxXml.ts`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B408` `ecaaeac9c4` ✅, `B421` `4ac9f67c0c` ✅, `B424` `f459b7e121` ✅, `B429` `8794e7c7ea` ✅ + `B431` в работе):*
> - **✅ Закрыто в `Wave43` (поверх `Wave42`):** `B424` (`9/9 mut`: 3-TZ `expenses/summary` с keyset `LIMIT 500` и вычетом песочницы/возвратов в `expenses.ts`, `4` лога `silent-catch` вкл. `mcpFiscalHandlers.ts`, `taxOfficeCode` проброшен по UI/batch); `B421` (`BigInt` `null`-цены живого счёта в `odontogramLiveInvoiceCalculations.ts`/`LiveInvoice*`/`treatmentEstimatorBundles.ts`); **`B429` (`8794e7c7ea`, `10/10 mut`: честный прогрессивный НДФЛ в `doctorPayslipHtmlExporter.ts`, сняты `LTV`/`?? 0` в `AnalyticsForecastLtvSubtab.tsx`, раскрытие `>6` строк в `PnlMobileCards.tsx`)**.
> - **🔴 Новые хвосты `Wave43` / `B424` / `B421`:**
>   - **Layer-0 `taxOfficeCode` gap:** `taxDeductionPrepareService.ts:51-58` бросает `409 TaxOfficeCodeMissing`, `packages/shared/src/documents/ndflXmlGenerator.ts:149-151` режет `cleanClinicInnDigits.slice(0, 4) : "0000"`, `taxDeductionCorrectionService.ts:78-82` держит `"7700"`.
>   - **RBAC drift (`roleMatrixConstants.ts` vs API):** `billing.discounts_unlimited` (`roleMatrixConstants.ts:154,185,211,228,245,304,331`), `billing.cashbox` (`:158,210,227,244,339`), `settings.manage` (`:190,215,232,249`) и `team.rbac.*_overrides` имеют **`0` читателей в `apps/api/src`** (в `clinicBranches.ts:142,152` только `strict_owner_secrecy_mode` и `mask_patient_phones_for_frontdesk`).
>   - **WebTruth-блокер `ШТРИХ-М 0x85`:** в `kktProtocolFraming.ts:153` код `0x85` — только Win-1251 `…`; разбор `creditKopecks` в `kktReceiptPrinter.ts` заблокирован до официальной спеки протокола.
>   - **Ожидают `B431` (в работе, `НЕ DONE`):** `sbpQrEngine.ts:71-101`, `CashRegisterTapeSection.tsx:100-116`, `SberSbpAdapter`/`TBankSbpAdapter`/`sbpWebhookContext.ts`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = aad1a8953b`, `DocsSync-Wave42` — `B408` `ecaaeac9c4` ✅, `B410` `297cf81545` ✅, `B413` `adf6da6f53` ✅, `B416` `3e2f496476` ✅, `B419` `ddf11ecbb9` ✅ + `Audit12`):*
> - **✅ Закрыто в `Wave42`:** `B408` (`17/17 mut`: `TochkaSbpAdapter` возврат в рублях / QR в копейках с WebTruth и `501` fail-closed, 3-фазная saga возврата `status: "refunded"` / `paymentId = refundRow.id` / `cloud_kkt` guard, `PENDING` на неизвестных вебхуках, pre-bank QR idempotency, идемпотентное освобождение дельты ДМС); `B410` (проверка периода до Z-отчёта ККТ, порядок локов `cash_boxes → shifts`); `B413` (advisory lock против двойного счёта); `B416` (`16/16 mut`: уволенные врачи с активностью в ЗП, вычет pending `clawback` 20%, `advancePayoutKopecks`, YTD НДФЛ 15%+, откат locked cashbox `409`, CSV `9 vs 10`); `B419` (`14/14 mut`: FIFO-возвраты по счетам с `409`, тег `1021`, `reconcileInvoiceBalance`, `sbp → sbpBox`).
> - **🔴 Открыто (`B431` + `Audit12` + хвосты):** **`B431`**: `sbpQrEngine.ts:71-101` (walk-in без `patientId → 400`), `CashRegisterTapeSection.tsx:100-116` (`manualConfirmation` UX), `SberSbpAdapter`/`TBankSbpAdapter`/`sbpWebhookContext.ts`; **`ROT-ACQ-TOCTOU` (P0):** `acquiringGatewayService.ts:977,1098-1375,1670-1676,1888-2065` (`fiscalizationOwner` в `lastError`, TOCTOU двойной возврат, нет `providerRefundId` → дубль частичного возврата YooKassa `refund.succeeded`, нет `assertAccountingPeriodOpen`, потеря смешанного НДС); **`ROT-NDFL-XARY` (P0):** `ndflTaxService.ts:622,812,829-838` (межгодовой возврат без PFLA); `publicBudgetRoutes.ts:268-270,422` (`4× Number(*Kopecks)`); `doctorPayslipHtmlExporter.ts`/`payrollCsvFormatter.ts` (18–22% НДФЛ); дубль `escapeCsvCell` (`exportCsvTsvFormatter.ts:12-26`); `family_wallet_refund`/`refundedItemIds`; `warrantyStage.ts:43-92`, `dmsStage.ts:62-66,121,132-160`, `settlementAndBomStage.ts:108-137,171-173`, `loyaltyBonusStage.ts:121,127`, `validatePaymentInputStage.ts:154-227`, `giftCertificateStage.ts:28,118`, `CashRegisterStudioModal.tsx:167` (`truncate`), `InvoicesView.tsx` (прямой `fetch`, `localStorage`, `window.print()`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = cb8a86cb03`, `DocsSync-Wave41` / `Batch412` — `Audit03` + `Audit04` `READ-ONLY`):*
> - **🟡 (а) В активном фиксе роя `B416` (`Audit04`, `НЕ запушен`):** уволенные врачи (`isActive = false`) теряются в `fetchActiveDoctorProfiles` (`payrollTypesAndQueries.ts:448-455`) вместе с хвостами рассрочек/возвратов/clawback; `payroll_clawback_adjustments` отмечаются `applied` (`payrollSettlementDbQueries.ts:294-308`), но **не вычитаются**; `payrollSettlementHandlers.ts:220,428` хардкодит `advancePayoutKop: 0` (двойная выплата); `cumulativeYtdGrossKop` не передаётся (прогрессивный НДФЛ 15/18/20/22% мёртв); `O(N²)` `payrollLabAllocation.ts:207,233`; `financialExecutiveReports.ts:360-385` без `resolveDoctorCommissionContext`; `financialTimeseriesBuilder.ts:281` без `isNotSandboxCashOperationSql()`; `payrollCsvExporter.ts:138-149` (**9 ячеек vs 10 колонок**); `useNetworkHqApi.ts:132-151` (`selectActiveClinic` мимо `switchActiveBranchWithIsolation`).
> - **🔴 (б) Очередь `P0/P1` (`Audit03` — касса, СБП, возвраты, ДМС, ККТ, смены, НДФЛ):**
>   * **P0:** **`TochkaSbpAdapter.createRefund`** (`sbpBankAdapters.ts` — шлёт `amount` в **копейках вместо рублей**, 100×!); `sbpRefundRouteHandler.ts` (внешний вызов банка ДО TX/локов/проверок, игнор `rejected`, `stub_manual`, `status: "paid"` вместо `"refunded"`, `fiscalReceiptQueue.paymentId` = оригинал, нет period-check/НДФЛ/audit/clawback); **`invoiceBalanceReconciler.ts`** (при `hasAnyRefund` повторно освобождает лимит ДМС на каждом `reconcile`); `sbpWebhookProcessor.ts` + `sbpWebhookSuccess.ts` (неизвестный статус → терминальный `"failed"` → потеря оплаты); `sbpQrRouteHandlers.ts` (skip insert без `patientId`, без проверки `bodyPatientId === invoice.patientId`/статуса/idempotency до банка; *гипотеза `payment_channel` на `:228` опровергнута — колонка только в `hardware.ts:186`!*); `refundExecutionEngine.ts` + `refundLookupAndValidation.ts` (`inferredPayment = paidRows[0]` без учёта прошлых возвратов, `status !== "paid"`, нет `reconcileInvoiceBalanceInDb`, `InsufficientFunds` для безнала, `family_wallet` → личный аванс, `payerFullName` в тег 1021 кассир, `opByNote`-replay).
>   * **P0 (`Audit04` вне `B416`):** `expenses.ts:380-445` (`GET /api/expenses/summary` открыт `registrar`/`administrator`/`curator` мимо `analytics.pnl`, выручка в UTC без фильтра песочницы/возвратов); `clinicalWorkloadReportsRoutes.ts:17-149` + `revenueAndDebtReportsRoutes.ts:22-24` (`allowClinicTokenWithoutStaff: true`).
>   * **P1:** `cloudFiscalProviders.ts` (ATOL v5 ISO `timestamp`, пустой `callback_url`, потеря `tag1214`, `kkm_server` без `CashierName`/QR/`Status: 1`); `kktProtocolFraming.ts`/`FiscalReceiptFactory.ts`/`kktReceiptPrinter.ts` (пустой тег 1021, нет `kkm_server` в `getDefaultKktConfig`, `unknown → ok: true`, ШТРИХ-М 4001 vs 5555, `0x85 creditKopecks = 0`); `shiftCloseHandler.ts` (`assertAccountingPeriodOpen` ПОСЛЕ Z-отчёта, нет `kktWarning`, **ABBA deadlock `cash_box_shifts → cash_boxes`**); `shiftLifecycleRoutes.ts` (`incomeCashRub = total`, скрытие `"closing"`); `shiftReconciliationEngine.ts` (float round-trip, `startsWith("возврат")`, `advanceDepositsRub` в `income_total_kopecks`, клиентский `kktReportData`); `validatePaymentInputStage`/`depositAndFamilyStage`/`settlementAndBomStage`/`cashboxLedgerStage` (1 тендер+`method`, микс личный+семейный, `status="refunded"`, 24ч смена чужого ящика, SBP мимо `sbpBox`); `ndflTaxService.ts` *(дочитан L1–800, L801–1360 — доскан!)* (межгодовая асимметрия, `.limit(500)`, отдельные READ TX, `xml` без `staffToken`); `balanceQueryService.ts` vs `familySpendAuthorization.ts` (`canSpend`); `reopenSettlementPeriodInDb` (`isFinalized`/`isLocked`); `financialPnl.ts` (7 типов склада/`storno`, `payrollDegraded → 0`); `networkConsolidatedPnlService.ts` (`parseFloat * unitKop`, без ФОТ/keyset, `unpaidLabs → primaryClinicId`); CSV/PDF экспорт (`staffPayrollLedgerHtmlExporter`, `financialReportPdfExporter`, `doctorPayrollExportUtils`, `payrollCsvFormatter`, `doctorPayslipHtmlExporter`, `doctorPayslipMessengerExporter`).
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Audit03`/`04`):** `packages/shared/src/money.ts`; `cashlessAcquiringLedger.ts`; `paymentRefundSql.ts`; `resolveCashierFullName.ts`; `cashboxRefundRoutes.ts`; `posTerminalBridge.cjs` (INPAS NDA / T-Bank fail-closed / `sb_pilot` mutex); `receiptCashBoxLedger.ts` (нет `/100`); `progressiveNdflCalculator.ts` (`BigInt` математика); `identSalaryModelHelper.ts`; `doctorServiceItemCalculator.ts`; `doctorPayrollCalculator.ts`; `payroll.ts` `routeFactories`; `LEFT JOIN visits`; `timezone.ts`; `cashboxAccessGuard.ts`; `pnlRevenueModel.canAccessManagerialPnl`; `ExecutiveDashboard` `solo_doctor`; `escapeCsvCell`/BOM.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = d537a48410`, `DocsSync-Wave38` / `Batch383` — `B361`, `B369`, `B372`, `B374` ✅ поверх `Wave36`):*
> - **✅ `88c1befc87` (`B372`, `12/12 mut`, `5/5+4/4 ×2`) · `d537a48410` (`B374`, `10/10 mut`, `6/6 ×2`, `HEAD`) · `c7e894d67b` (`B369`, `10/10 mut`, `5/5+5/5 ×2`) · `0dcf01c0e8` (`B361`, `8/8 mut`, `5/5 ×2`):** pure-`BigInt` НДФЛ п.6 ст.225 НК РФ в `progressiveNdflCalculator.ts` (**`kopecksToRub*(Number(` глобально прод `0/0`**); `financialTimeseriesBuilder.ts` целиком на `BigInt` + TZ-безопасный ISO `expenseDate` (**`Number(formatKopecksToRubles(` → `0/0`**); `requireSafeKopecksNumber` (`RangeError` с `(field: ${field})`) и строгий разбор рублей в `shift`/`advance`/`installment` хелперах; nullable overflow DTO и точные `BigInt` копейки в `treatmentPlansApi.ts`/`useStudioPlanLifecycle.ts` (черновик сохраняется при `4xx`/overflow).
> - **🟡 Открыто (`Wave38`, `HEAD = d537a48410`):** `financialPnl.ts:483-484` & `expenses.ts:229,234` ISO `expenseDate` TZ (в работе `B382`); `documentTabularParser.ts:112,145` асимметрия Regex 1 (`kopecks > 0` пропускает `< 50 ₽` vs Regex 3 `MIN_VALID_PRICE_KOPECKS`); `packages/shared/src/finance/managerialPnlEngine.ts:322,345,368,381,398,405,421` (`grossRevenueKop > 0 ? ... : 0` — возвращает `0%` вместо `null`); `PatientDetailsPanel.tsx:35` (`?? 0` маскирует `null`); `ShiftStudioModal.tsx:313` (`"Кассир клиники"`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = d1feb2c019`, `DocsSync-Wave36` / `Batch358` — `B342`, `B343`, `B346`, `B353`, `B354` ✅ поверх `Wave35`):**
> - **✅ `493daf6b7a` (`B346`, `9` ф., `11/11 mut`, `9/9 ×2`) · `1b33178102` (`B343`, `11` ф., `10/10 mut`, `@dental/shared` rebuilt) · `fc020bcff3` (`B342`, `8` ф., `8/8+1/1 mut`) · `3a5b14eec0` (`B354`, `11` ф., `9/9 mut`) · `be9851db1b` (`B353`, `10` ф., `10/10 mut`):** `kopecksToRubles(bigint)` бросает `RangeError` при потере точности (`money.ts:375-384`); `shift`/`digest`/`pep`/`budget`/`treatmentPlan`/`workOrder` переведены на `BigInt` + `requireSafeKopecksNumber` (`29` хитов, SHA-256 PEP/budget compat; `WT api kopecksToRub*(Number( → 0/0` в паре с `B352`); `acquiringGatewayService` валидирует `failUrl`/`notificationUrl` через `parseSafeHttpUrl` (`400`) + CRLF/NUL reject в `publicOrigin.ts`; `balanceQueryService` без фантомного имени клиники; `clinicalBundlesRoutes` overflow-safe exact Kopecks DTO; web-рассрочки/гарантии → `addCalendarMonths*` + `clinicTimezone`.
> - **🟡 Открыто (`Wave36`, `HEAD = d1feb2c019`):** `kopecksToRub*(Number(` (`HEAD 25f/42h`, `WT all = 1f/1h` `progressiveNdflCalculator.ts`; `B347` в WT + **`CashRegisterShiftSection.tsx:20` относительный импорт `strictNumberParsing.js`**!); `FiscalReceiptStatusBadge.tsx:61,64` (сверить `8x`); `cashBoxes.branchId` отсутствует в `shift/open` и `x-report`; `api_plus_180` (`1f/1h` `reputationShieldEngine.ts`); `api_auth_secret` (`2f/2h`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 19923c1e2f`, `DocsSync-Wave35` / `Batch349` — поверх `Wave34` `B332`/`B339`/`B330`/`B326`/`B329`: `B338`, `B335`, `B336`, `B337`, `B333` ✅):*
> - **✅ `19923c1e2f` (`B338`, `14` ф., `6/6 mut`, `6/6 ×2`, `HEAD`) · `e8d2550b2a` (`B335`, `10` ф., `6/6 mut`) · `0f22bacca3` (`B337`, `11` ф., `8/8 mut`) · `677c6be572` (`B336`, `18` ф., `11/11 mut`, `21/21 shared`) · `487e12fc01` (`B332`, `17/17 mut`) · `07de4f8908` (`B339`, `8/8 mut`) · `93b890930c` (`B330`, `6/6 mut`) · `c6bf69a78e` (`B326`, `12/12 mut`) · `454a65a697` (`B329`, `14/14 mut`):** в `B338` очищены реквизиты и случайные `DENTE`-строки в `patientInvoiceDocuments.ts`, `documentsDetailedReceipt.ts`, `documentsCompletedWorksAct.ts` и `useClinicProfileAndRulesLogic.ts`; в `8` файлах `cashbox/{balanceModules,paymentStages}` сырые `Number()` на `BigInt` копейках заменены на прямой `bigint` или `requireSafeKopecksNumber` (`13 → 0` `kopecksToRubles(Number`); single+multiline guard `kopecksTo*(Number(...))` в `check-staged-safety.mjs` (`api`/`web`/`shared` = **`0/0/0`**); приоритет `DENTE_PUBLIC_ORIGIN` в `sberbankUtils.ts:72` и валидация `returnUrl`/`failUrl`/`notificationUrl` через `parseSafeHttpUrl` (`400`) в `acquiringRoutes.ts:22,197`; `useEffectiveClinicName` SSOT (`5f/9h`) для `4` PDF/CSV экспортов финансов/ЗП/P&L; `BigInt` `calculateKopecksSharePercent` в `@dental/shared/src/money.ts`; `StudioWarrantyPassportTab.tsx:108,473` переведён на `"Реестр гарантий"` и `addCalendarMonthsInClinicTz`; в `B337` убрана последняя заглушка `var(--success,)` в `DentalLabOrdersKanbanBoard` (глобально `0/0` после `B335`).
> - **🟡 Открыто (`Wave35`, `HEAD = 19923c1e2f`):** `cashBoxes.branchId` отсутствует в `shift/open` и `x-report`; `receiptCashBoxLedger.ts:172..481` (`|| "б/н"`); `api_plus_180` (`HEAD 5f/6h` / `WT 1f/1h` `reputationShieldEngine.ts`); `api_setUTCMonth` (`HEAD 1f/1h` `warrantyCycleService.ts:545` / `WT 0/0`); `api_auth_secret` (`2f/2h`); таблица спорных кодов `804н` (`clinicalPricelistOrthopedicsData.ts:45,93-102`, `#667..#707` — в архиве 1:1 ниже).
> - **🟡 В WT (НЕ `HEAD`):** `B342` (`batch342WarrantyCalendarAndAcquiringServiceUrls6G`), `B351`.
>
> 📦 **Архив 1:1 (`Wave35` / `Batch349`, `2026-12-31`):** исторические срезы `Wave33..2026-12-27` (бывш. `L7..L234`, `228` строк, включая таблицу спорных кодов `804н` `#667..#707`, `missingNonEmptyLines = 0`) перенесены без потерь в [`.agents/_archive/BILLING_AND_FINANCE_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/BILLING_AND_FINANCE_ARCHIVE.md). В рутинной работе архив НЕ читать.

> 🧭 **Navigation:** [🗺️ Master Documentation Index (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Documentation Knowledge Hub (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
> Canonical Authority: Mandates 8, 8b, 8c, 8e, 8n in [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md) and [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md).  
> Related Documents: [INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) • [ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md) • [API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md) • [DATABASE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md) • [TELEPHONY_AND_PORTAL.md](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md) • [WAREHOUSE_AND_SUPPLY.md](file:///C:/Clinic_MVP/dental-crm/.agents/WAREHOUSE_AND_SUPPLY.md) • [CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md) • [DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md) • [API_ROUTES_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/API_ROUTES_DEEP_MAP.md) • [FRONTEND_COMPONENTS_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/FRONTEND_COMPONENTS_DEEP_MAP.md).

---

## 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1: СОЛО-ВРАЧ И НЕБОЛЬШАЯ КЛИНИКА (1–3 КРЕСЛА, МАНДАТ 8n)

> 🎯 ДО БОЛЬШИХ СЕТЕВЫХ КЛИНИК НАМ ЕЩЁ РАСТИ И РАСТИ!
> 
> Наш главный пользователь — соло-врач на аренде кресла (ИП, самозанятый) и небольшая частная клиника на 1–3 кресла.
> 1. Полная финансовая автономия врача: 1-клик касса клиники без ввода ИНН физлица, мгновенный приём нал/карта/СБП, свобода применения персональных скидок (до 100% на переделки и персонал) без согласований с администратором.
> 2. Закон отсутствия тупиков (Zero Dead-Ends): программа никогда не блокирует оплату или закрытие чека из-за отсутствия необязательных полей. Сетевые модули (филиальные счета, сложная инкассация) закладываются «на вырост» без тупиков.

---

## 📐 1. Точные математические правила: целочисленные копейки (Zero Float Drift)

Все финансовые операции, начисления, скидки, остатки счетов, кассовые чеки и расчеты вычетов в DENTE ведутся строго в целочисленных копейках (`integer` в TypeScript / `bigint` / `numeric` в PostgreSQL). Использование чисел с плавающей запятой (`float` / `double`) для хранения и сложения денег категорически запрещено (Мандат 8b, The Hammer Часть 8 п. 2).

### 1.1. Базовые функции конвертации и финансовые контракты (`@dental/shared`):
* `export type Kopecks = number` — фундаментальный тип целочисленных копеек (SSOT: `@dental/shared`, `@dental/shared/finance`). Любые локальные переобъявления запрещены (Мандат 8d, 8s).
* `export type GeneratedDocument` — канонический Zod DTO контракт документов (SSOT: `@dental/shared`, `@dental/shared/documents`).
* `export type ToothState / ToothClinicalState / ToothStatus` — канонический клинический контракт зубной формулы (SSOT: `@dental/shared`, `@dental/shared/clinical`).
* `rubToKopecks(rub: number): number` — строгий перевод рублей в целые копейки через `packages/shared/src/money.ts` (`parseKopecks` / `Math.round`) без float-арифметики накопления
* `kopecksToRub(kop: number): number` — обратная граница конвертации в число рублей для DTO через `packages/shared/src/money.ts`
* `kopecksToNumericString(kop: number): string` — целочисленное строковое форматирование `numeric(12, 2)` через `packages/shared/src/money.ts` (без деления `float`)
* `formatMoneyRu(rub: number): string => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(rub)`

### 1.2. Округление без потерь при Split Tender (Комбинированная оплата):
При разбиении чека на несколько способов оплаты (наличные, карта, СБП, аванс, семейный кошелек, сертификат) сумма составляющих обязана с точностью до копейки равняться общей стоимости позиций:
$$\sum \text{AllocatedKopecks} \equiv \text{TotalBillKopecks}$$
Если кассир указывает суммы в рублях, движок `fiscal54fzEngine.ts` и `fastCheckoutEngine.ts` транслируют их в копейки и проверяют баланс:
```typescript
const remainingKopecks = totalBillKop - (cashKop + cardKop + sbpKop + advanceKop + familyKop + certKop);
if (remainingKopecks !== 0) {
  // Вычисляется точный остаток/переплата без потерь
}
```
Сдача по наличным рассчитывается без погрешности:
```typescript
const changeKopecks = Math.max(0, receivedCashKopecks - requiredCashKopecks);
const shortageKopecks = Math.max(0, requiredCashKopecks - receivedCashKopecks);
```

---

## 🧾 2. Касса и Единый чекаут (Ликвидация птичьего языка законов, Мандаты 8ap, 8x, 8am)

Кассовый контур DENTE очищен от канцелярского дев-сленга и сырых регуляторных аббревиатур.
В пользовательском интерфейсе используются живые клинические термины:
* Вместо «54-ФЗ» -> «Кассовый чек» / «Касса»
* Вместо «804н» -> «Прайс-лист услуг» / «Каталог процедур» / «Акт услуг»
* Вместо «043/у» -> «Медицинская карта приёма» / «Номер карты»
* Вместо «ФФД 1.2» -> «Кассовый чек»
* Вместо «Постановление 659» -> «Освобождение от НДС по медицинским услугам»

### 2.0. Канонические компоненты Единого чекаута и кассы:
1. **`CashRegisterStudioModal.tsx` (через `WorkspaceStudioOverlayHost.tsx`)**: Каноническая Студия кассы, чеков и смены DENTE CRM (Cashier Studio SSOT). Прежний `DirectCashboxLauncher.tsx` удалён в ходе консолидации 3-Shell роутера (`routeResolver.ts`). Полноценный тест-сьют `cashierSSOTSuite.test.tsx` на нативном `node:test`.
2. **`CashReceiptPrintModal.tsx`**: Каноническое модальное окно предпросмотра и печати кассового товарного чека.
3. **`ServiceReceiptPrintDocument.tsx`**: Товарный чек / Акт оказанных стоматологических услуг и печать фискального чека (ранее `Order804nFiscalReceiptPrint.tsx`).
4. **`TaxExemptionBanner.tsx`**: Информационный баннер освобождения от НДС медицинских услуг и согласования манипуляций у кресла (ранее `InvoiceDecree659Banner.tsx` / `InvoiceTaxDecreeBanner.tsx`).
5. Единый чекаут и запрет карнавала кнопок (Мандат 8am):
   * Ровно ОДНА Primary CTA кнопка стиля `var(--teal, #0d9488)` в нижней трети экрана (Natural Thumb Zone).
   * Оплата принимается в 1 клик (Наличные, Терминал, СБП, Смешанная оплата) без обязательного требования ИНН с физлиц.
   * Свобода врача: скидки до 100% (гарантийные переделки, коллеги) без блокировки мастер-паролями (Мандат 8e).

### 2.1. Законное отсутствие требования ИНН у физических лиц (Zero Barrier Law):
* Физические лица (пациенты розницы): По ст. 4.7 Федерального закона № 54-ФЗ реквизит «ИНН покупателя (клиента)» (Тег 1228) НЕ ТРЕБУЕТСЯ при наличных и безналичных расчетах с физическими лицами!
* **Кодовая гарантия (`validateBuyerInn` в `fastCheckoutEngine.ts` и `CashRegisterStudioModal.tsx`)**:
  ```typescript
  // Note: Buyer INN is strictly NOT required for physical persons (FFD 1.2 tag 1228 only applies to B2B legal entities).
  export function validateBuyerInn(params: { clientType?: ClientLegalType; buyerInn?: string }) {
    const clientType = params.clientType ?? "physical_person";
    if (clientType === "physical_person") {
      // ИНН строго опционален. Поле пустое — 100% валидно, кассир НЕ блокируется!
      return { isValid: true, isRequired: false };
    }
    // Юрлица (10 цифр) и ИП (12 цифр) — валидация контрольной суммы
    return validateCorporateInn(params.buyerInn);
  }
  ```
* Запрещено делать кнопку «Пробить чек» неактивной (`disabled`) из-за отсутствия ИНН пациента (Мандат 8e).

### 2.2. Комбинированная оплата в 1 клик (Split Tender):
Поддерживается единовременный расчет чека любой комбинацией 6 платежных инструментов:
1. Наличные (Тег 1031) — сумма наличных средств в чеке.
2. Безналичные / Карта (Тег 1081) — эквайринг (Сбербанк, Тинькофф, POS-терминал).
3. СБП (Система быстрых платежей / QR-код) — безналичный платеж с динамическим QR.
4. Зачет аванса (Тег 1215) — списание ранее внесенной предоплаты пациента.
5. Семейный баланс / кошелек — оплата со счета объединенной семейной группы.
6. Подарочный сертификат / Бонусы (Тег 1217) — встречное предоставление.

### 2.3. Признаки способа и предмета расчета (Теги 1214 и 1212):
* Тег 1214 (Признак способа расчета):
  * `1` — Предоплата 100%
  * `2` — Частичная предоплата (например, 30% или 50% аванс перед операцией)
  * `3` — Аванс
  * `4` — Полный расчет (включая зачет аванса по Тегу 1215)
* Тег 1212 (Признак предмета расчета):
  * `4` — Медицинская услуга (по Номенклатуре 804н)
  * `10` — Платеж / Внесение аванса
  * `1` — Товар (средства гигиены, ортодонтические щетки)
* Честный ЗНАК (Маркировка лекарств и имплантов): Тег 1162 / 1163 для маркированных позиций с валидацией DataMatrix криптохвоста.

### 2.4. Предотвращение дублирования (Idempotency Gating):
Каждая операция фискализации отправляет уникальный составной ключ `clientMutationId` / `idempotencyKey`:
```typescript
const idempotencyKey = `${orgId}:${orderId}:${totalKopecks}:${timestamp}`;
```
На бэкенде `POST /api/fiscal/receipts` и `POST /api/billing/payments` сверяют хэш полезной нагрузки. При совпадении возвращается существующий чек со статусом `200 OK`, предотвращая двойное списание денег у пациента.

### 2.5. Банковский POS-терминал и единый чекаут (Мандаты 8k, 8s, 8am, 8ap):
* Ликвидация псевдо-ЖК экранчиков: Тотальный отказ от процедурных симуляторов винтажных LCD-дисплеев терминалов и дампов протокола Pilot-NT в интерфейсе кассира. Банковский терминал отображается как чистая статусная карточка в дизайн-системе DENTE (`SberPosLcdDisplay.tsx`, `SberPosTerminalModal.tsx`).
* Строго 1 Primary CTA кнопка: В модалках быстрой оплаты и предпросмотра чека (`FastCheckoutReceiptPreview.tsx`) присутствует ровно одна Primary CTA кнопка (`execute-fast-checkout-btn`). Вспомогательные шлюзы (автономный терминал) стилизуются как `secondary-button`.
* Защита автономии персонала и врача (Мандат 8e): Валидация ИНН (`cashboxInnValidation.ts`) гарантирует `isValid: true, isRequired: false` для физлиц, исключая блокировку проведения чека. Скидки врача до 100% применяются без административных преград.

### 2.6. Единый кассовый транзакционный процессор SSOT (Мандаты 8bf, 8bm, 8bo):
* Канонический движок проведения платежей: Все платежи клиники (касса, инвойсы, визиты, сплиты, гарантии, сертификаты, ДМС, депозиты) проводятся строго через единый сервис `processCashboxPayment` (`apps/api/src/routes/cashbox/cashboxPaymentProcessor.ts`).
* Устранение легаси-клонов и дублирующих пайплайнов:
  * Ликвидированы 4 устаревших файла-клона: `paymentCreationPipeline.ts`, `paymentSplitValidation.ts`, `paymentRecordExecutor.ts`, `paymentVisitSettlement.ts`.
  * Создан канонический фасад-адаптер `cashboxPaymentAdapter.ts`, делегирующий вызовы `createPaymentInDb` и `validateAndResolvePaymentSplit` в единый кассовый процессор с сохранением обратной совместимости для сервисных тестов.
  * `paymentCreateHandler.ts` переведен с `createPaymentInDb` на прямой вызов `processCashboxPayment`.
* Тотальная ликвидация Float-бомб (Мандат 8bm):
  * Все операции с деньгами ведутся через `@dental/shared/src/money.ts` (`rublesToKopecks`, `kopecksToRubles`, `kopecksToNumericString`, `sumKopecks`).
  * Полностью искоренены опасные конструкции `Math.round(x * 100)` и `x / 100` в `cashboxPaymentProcessor.ts`, `cashboxRefundRoutes.ts`, `createTreatmentPlanHandler.ts` и `useFinanceLogic.ts`.
* Автоматическое зачисление наличной сдачи на авансовый депозит (Мандат 8e):
  * При внесении наличных свыше остатка по визиту (до 5 000 ₽ сдачи) излишек автоматически фиксируется в `advanceDepositTaggings` со статусом `unallocated` и меткой `patient_deposit`.
* Устранение 4-кратного дублирования модалки кассы во фронтенде (Мандат 8aq, 8bi):
  * В `InvoicesView.tsx` / `InvoicesModalsLayer.tsx` устранены 4 параллельных монтирования `CashRegisterStudioModal`.
  * Создан хук `useInvoicesCashboxConfig.ts`, централизующий конфигурацию модалки. В DOM монтируется строго ОДИН экземпляр `{activeCashboxConfig && <CashRegisterStudioModal {...activeCashboxConfig} />}`.
* Ликвидация фантомных ручных полей в чекауте:
  * Из `CashboxQuickCard.tsx` и `FinanceCashboxSection.tsx` удален мертвый шеврон ручной формы.
  * В `useFinanceLogic.ts` удалена отправка фейковых регуляторных полей `fiscalReceipt: { fn, fd, fpd }`, платежи направляются напрямую в `POST /api/cashbox/payments`.

---

## 👨‍👩‍👧‍👦 3. Семейный баланс и кошельки (Family Finance)

Позволяет семье объединять баланс и оплачивать лечение близких с единого счета с прозрачным аудитом.

### 3.1. Структура данных (`apps/api/src/db/schema.ts`):
* Таблица `family_groups`:
  * `id` — UUID первичный ключ
  * `name` — Название группы (например, «Семья Смирновых»)
  * `walletBalanceRub` — Общий доступный остаток в рублях/копейках
  * `organizationId` — Изоляция филиала
* Таблица `patients`:
  * `familyGroupId` — Внешний ключ на `family_groups.id`
  * `familyRole` — Роль (`head`, `spouse`, `child`, `relative`)

### 3.2. Операции и транзакционная безопасность (`apps/api/src/routes/finance_family.ts`):
* `GET /api/finance/family/patient/:patientId` — получение группы и баланса.
* `POST /api/finance/family/payment` — списание средств со счета семьи:
  1. Блокировка строки кошелька в транзакции: `FOR UPDATE`.
  2. Проверка доступного остатка: списание суммы `amountRub`.
  3. Создание платежа в таблице `payments` с привязкой к конкретному члену семьи.
  4. Моментальная рассылка события по WebSocket через `wsBroker.broadcastToOrganization` для обновления кассовых экранов регистратуры.
* **Red Team ACID Concurrency Proof (`apps/api/src/tests/concurrency/billingDoubleSpendDefense.test.ts`)**:
  - Защита от Double-Spend: 15 параллельных запросов по 4 000 ₽ при балансе 10 000 ₽ дают ровно 2 успешных списания и 13 отказов `402 Insufficient Funds`, остаток в БД строго 2 000.00 ₽ (200 000 копеек).
  - Multi-Tap Storm: 20 параллельных запросов с одинаковым `clientMutationId` исполняют ровно 1 списание, 19 идемпотентных повторов.
  - Exact Kopecks: 20 параллельных пополнений по 133.37 ₽ дают точную сумму 2 667.40 ₽ без ошибок floating-point.

---

## 🏛️ 4. Справка об оплате медицинских услуг для ФНС (КНД 1151156)

Выдача справок для получения социального налогового вычета 13% НДФЛ в соответствии с Приказом ФНС России от 08.11.2023 № ЕА-7-11/824@ (форма по КНД 1151156, формат версии 5.01).

### 4.1. Разделение по кодам услуг (Код 1 vs Код 2):
* Код услуги «1» (Обычное лечение):
  * Стандартная терапия, гигиена, несложное удаление зубов, рентгенография.
  * Законодательный лимит: с 1 января 2024 года совокупный лимит составляет 150 000 ₽ в год (максимальный возврат НДФЛ 13% = 19 500 ₽). До 2024 года лимит составлял 120 000 ₽ (возврат 15 600 ₽).
* Код услуги «2» (Дорогостоящее лечение):
  * Хирургическая имплантация, костная пластика, синус-лифтинг, сложное челюстно-лицевое и ортодонтическое протезирование в соответствии с Перечнем, утвержденным Постановлением Правительства РФ от 08.04.2020 № 458.
  * Лимит отсутствует: налоговый вычет 13% рассчитывается со всей фактически уплаченной суммы без ограничений в 150 000 ₽.

### 4.2. Автоматическая классификация услуг по Номенклатуре 804н:
Канонический движок `@dental/shared/src/fiscal/fnsTaxDeductionEngine.ts` и `taxCertificateEngine.ts` на лету анализируют чеки пациента и автоматически группируют суммы по кодам 1 и 2:
```typescript
export function classifyTaxDeduction804n(code804n: string): "1" | "2" {
  if (EXPENSIVE_TREATMENT_804N_CODES.includes(code804n)) {
    return "2"; // Дорогостоящее лечение
  }
  return "1"; // Обычное лечение
}
```

### 4.3. Семейные справки и коды родства (Приказ № 824@):
Если плательщиком выступает родственник (муж за жену, родитель за ребенка), в справке фиксируется:
* `01` — Супруг (супруга)
* `02` — Родитель
* `03` — Сын (дочь) в возрасте до 18 лет (до 24 лет при очном обучении)
* `04` — Подопечный

### 4.4. Экспорт и форматы:
* Печатная форма бланка КНД 1151156 с двухмерным штрихкодом PDF417 / QR-кодом и линейным Code 128.
* Электронный реестр XML в формате `NO_MEDOPL` (версия 5.01) для прямой пакетной передачи в налоговые органы через операторов ЭДО / ТКС.

---

## 🏢 5. Экспорт в 1С:Предприятие 8.3 (CommerceML 2.09)

Передаёт данные о выручке, медицинских услугах, списании медикаментов и зарплате в 1С:Бухгалтерию предприятия 8.3 и 1С:Медицина.

### 5.1. План счетов бухгалтерского учета РФ:
* Счет 50.01 — Касса организации (наличные платежи регистратуры).
* Счет 57.03 — Переводы в пути (эквайринг по банковским картам и терминалам Сбербанка).
* Счет 51 — Расчетные счета (безналичная оплата от юридических лиц и СБП).
* Счет 62.01 / 62.02 — Расчеты с покупателями / Авансы полученные (учет предоплат пациентов).
* Счет 10.01 / 10.06 -> 20.01 — Списание медикаментов, анестетиков и расходников со склада в производство.
* Счета 70, 68.01, 69 — Начисление заработной платы врачам (расчёт сдельной оплаты), удержание НДФЛ и страховые взносы.

### 5.2. Налоговая льгота по НДС:
Все медицинские услуги в пакете CommerceML помечаются признаком «Без НДС» на основании пп. 2 п. 2 ст. 149 Налогового кодекса РФ (медицинские услуги, оказываемые медицинскими организациями, не подлежат налогообложению НДС).

### 5.3. Эндпоинты интеграции (`apps/api/src/routes/commerceMl.ts`):
* `GET /api/v1/integrations/1c/commerceml/export` — выгрузка XML-пакета CommerceML 2.09.
* `POST /api/v1/integrations/1c/commerceml/check-double-posting` — проверка SHA-256 хэша пакета, чтобы избежать повторного проведения в 1С.
* `POST /api/v1/integrations/1c/commerceml/sync` — прием входящих остатков номенклатуры и статусов проводок из 1С.

---

## 🔗 6. Карта файлов и компонентов

| Назначение | Frontend компонент | Backend маршрут |
| :--- | :--- | :--- |
| **Печать чека / Товарный чек** | [`CashReceiptPrintModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/finance/CashReceiptPrintModal.tsx) | [`fiscalReceiptRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/fiscal/fiscalReceiptRoutes.ts) |
| **Единый SSOT Кассы (Кассовая студия)** | [`CashRegisterStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/cashbox/CashRegisterStudioModal.tsx) | `POST /api/cashbox/payments`, `POST /api/fiscal/receipts` |
| **Хост оверлея кассы (Диплинки `#cashbox`, `#checkout`)** | [`WorkspaceStudioOverlayHost.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/WorkspaceStudioOverlayHost.tsx) | Единый перехват алиасов `#cashbox`, `#cashbox_ssot`, `#cash_register`, `#shift_closing` (прежний `DirectCashboxLauncher.tsx` снесён) |
| **Журнал счетов (UI SSOT)** | [`InvoicesView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/billing/InvoicesView.tsx) | `GET /api/invoices`, `POST /api/invoices` (UUIDv7 в `patient_invoices`) |
| **Канонический менеджер очереди печати ККТ** | [`FiscalReceiptQueueManager.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/hardware/fiscalReceiptQueueManager.ts) | `fiscalReceiptQueue` в БД (PostgreSQL 18), ACID транзакции |
| **Офлайн-очередь платежей** | [`offlinePaymentQueue.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/offline/offlinePaymentQueue.ts) | Сквозная синхронизация с `/api/cashbox/payments` |
| **Кассовая смена и Z-отчёт SSOT** | [`CashShiftClosingModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/CashShiftClosingModal.tsx) | `POST /api/cashbox/shifts/close`, `POST /api/cash/cash-box-all-closing` |
| **Журнал кассовых смен SSOT** | [`CashShiftJournalView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/CashShiftJournalView.tsx) | `GET /api/cashbox/shifts` |
| **Комбинированная оплата семьи (Мульти-тендер SSOT)** | [`CashRegisterStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/cashbox/CashRegisterStudioModal.tsx) | `POST /api/cashbox/payments` (единый атомарный мульти-тендер) |
| **Кассовый мульти-сплит и экспресс-чекаут** | [`cashRegisterSplitsData.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/cashbox/cashRegisterSplitsData.ts) | `POST /api/cashbox/payments` |
| **Семейный кошелек** | [`FamilyWalletModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/family/FamilyWalletModal.tsx) | [`finance_family.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/finance_family.ts) |
| **Справка ФНС КНД 1151156**| [`DocumentsStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/documents/DocumentsStudioModal.tsx) | [`taxCertificateEngine.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/documents/taxCertificateEngine.ts) |
| **Экспорт 1С CommerceML** | [`Billing1CExportModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/finance/Billing1CExportModal.tsx) | [`commerceMl.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/commerceMl.ts) |
| **Управленческая аналитика SSOT** | [`ExecutiveAnalyticsStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/analytics/ExecutiveAnalyticsStudioModal.tsx) | [`reports.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/reports.ts) |
| **Ведомость зарплат Net Revenue** | [`DoctorPayrollReport.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/analytics/DoctorPayrollReport.tsx) | `GET /api/reports/doctor-payroll` |
| **Загрузка кресел (Норма 65–85%)** | [`ChairOccupancyReport.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/analytics/ChairOccupancyReport.tsx) | `GET /api/reports/chairs` |
| **Хост оверлея аналитики клиники** | [`WorkspaceStudioOverlayHost.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/WorkspaceStudioOverlayHost.tsx) | Диплинки `#analytics`, `#dashboard`, `#executive-studio` (прежний `DirectAnalyticsLauncher.tsx` снесён) |

---

## 📚 7–10, 12–16. Архив закрытых журналов Red Team (`DEF-FIN / DEF-PAYROLL / DEF-DMS / DEF-LOYALTY / DEF-CASHBOX / DEFECT-BILL / DEF-23 / DEF-21`)

> Вынесено 1:1 без потерь (2026-12-27, правило `>700L`) в [`.agents/_archive/BILLING_AND_FINANCE_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/BILLING_AND_FINANCE_ARCHIVE.md) (406 строк исторических записей: разделы 7 `DEF-FIN-01..18`, 8 `DEF-PAYROLL-01..16`, 8.1 `DEF-DMS-01..06`, 8.2 `DEF-LOYALTY-01..06`, 8.3 `DEF-CASHBOX-01..06`, 10 `DEFECT-BILL-01..06`, 12 `DEF-1..7` рассрочки/сертификаты/семья, 13 `DEF-PAYROLL-01..07`, 14 `DEF-1..7` касса/54-ФЗ, 15 `DEF-23-01..08` прейскурант/804н/BOM, 16 `DEF-21-01..07` лояльность).

---

## 🔗 11. Связанные документы архитектуры

* **[INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md)** — Центральный реестр документации проекта.
* **[AGENTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md)** — Главная конституция и операционный мандат.
* **[UI_STANDARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/UI_STANDARDS.md)** — 3-уровневая архитектура, Mandate 8e и эргономика кассы.
* **[FRONTEND_VIEWS_MAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/FRONTEND_VIEWS_MAP.md)** — Карта представлений фронтенда, модалок и кассовых шторок.
* **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** — Исчерпывающий каталог Fastify API эндпоинтов финансового контура.
* **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** — Движок клинических правил и валидации приёма.

---

## 🧹 17. ROT-015 (Wave 9) и `§3.3 DEAD_INTERNAL`: вывод `*Rub` колонок БД и зачистка мёртвых роутов

- **ROT-015 1B (DDL миграция `apps/api/drizzle/_archive/0308_rot015_echelon1_drop_rub.sql`)**: физически удалены 17 legacy `*Rub` колонок, полностью дублировавших `*Kopecks BIGINT`:
  - `uis_sms_chat_quotas.cost_rub` (1 колонка -> `cost_kopecks` в `uisSmsChatQuotasQuery.ts`);
  - `migration_reconciliations.{source,loaded,quarantined}_money_total_rub` (3 колонки -> `*Kopecks` в `reconcile.ts`, `migrationStatusRoutes.ts`, `migrationProgressHandlers.ts`);
  - `doctor_payroll_statements` (все 12 `*Rub` колонок: `gross_revenue_rub`, `lab_cost_rub`, `materials_cost_rub`, `net_base_revenue_rub`, `calculated_piecework_rub`, `fixed_salary_rub`, `service_salary_price_rub`, `bonuses_total_rub`, `penalties_total_rub`, `total_accrued_rub`, `ndfl_13_rub`, `net_payout_rub` + снос сиротского PG view `staff_payroll_settlements`, расчёты и запросы переведены на `*Kopecks`);
  - `advance_deposit_taggings.deposit_amount_rub` (1 колонка -> `deposit_amount_kopecks` в `advanceCreditOp.ts`, `advanceDebitOp.ts`, `advanceRefundOp.ts`, `balanceQueryService.ts`, `depositAndFamilyStage.ts`, `settlementAndBomStage.ts`, `refundExecutionEngine.ts`).
  - Отложенный блокер Эшелона 1: `cash_operations.{balance_before_rub, balance_after_rub}` сохранены в схеме до синхронного обновления raw SQL в стоп-зонном тесте `apps/api/src/tests/backupSchemaParity.test.ts:309`.
- **`§3.3 DEAD_INTERNAL` (2FP консолидация роутов)**: удалены 36 мёртвых/дублирующих `/api` маршрутов (`1273 -> 1237`), включая заглушки `403`/`410` (`POST /api/whatsapp/qr/session/simulate-auth`, `POST /api/settings/reset-demo`, `POST /api/settings/reset-zero`), невызываемые одиночные роуты (`POST /api/billing/refunds/partial`, `POST /api/clinical/dental-lab/express-order`, `POST /api/clinical/dental-lab/check-plan-continuity`, `POST /api/finance/family/refund`, `POST /api/imaging/decode-heic`, `POST /api/services/batch-update`, `POST /api/visits/fast`, `POST /api/visits/:visitId/work-order/complete`, `POST /api/v1/message-templates/seed`, `GET /api/analytics/chairs-utilization`, `GET /api/analytics/diagnocat`, `GET /api/lan/status`, `POST /api/lan/token`) и неиспользуемые алиасы кассовых смен, X-отчётов, коррекции, retry-fiscalize, справочника статей расхода и черновика приёма (`/api/v1/visits/:visitId/diary`, `/api/visits/:visitId/emk`), с синхронизацией `scripts/config/single-doors-allowlist.json`, `scripts/check-route-callers.mjs` и `scripts/smoke-clinical-mutation-guard.mjs`.


---

## 18. Реестр закрытых дефектов Red Team: Финансы, Касса, Депозиты, ЗП IDENT и 1С (P0-1..P2)

- **P0-1 & P0-2 (Личный аванс, сальдо пациента и изоляция от семейного депозита):**
  - Введены `isPersonalAdvanceOffsetPayment` (`packages/shared/src/finance/paymentRefundNormalization.ts`) и `calculationMethod: "advance_offset"` + `isPersonalAdvanceOffset` / `isPersonalAdvanceTopup` / `isFamilyWallet` (`packages/shared/src/fiscal/fiscalReceiptSchemas.ts`).
  - `apps/api/src/routes/cashbox/paymentStages/{depositAndFamilyStage.ts, splitAllocationStage.ts}` и `balanceModules/advanceDebitOp.ts`: сначала проверяются личные `advanceDepositTaggings` (убран захват личного депозита семейным пулом при `familyGroupId`), удалено `Math.max(advanceTotalKop, ledgerOverpaidKop)`, личные авансовые зачёты пишутся с `method: "other"` и `calculationMethod: "advance_offset"` + `isPersonalAdvanceOffset: true`.
  - `apps/api/src/money/patientDebtLedger.ts` и `apps/api/src/services/reports/managerReports/debtReports.ts` исключают строки зачёта личного аванса из суммарных оплат пациента (исключён двойной учёт оплаты `paidKopecks`), сохраняя их учёт в `buildVisitLedger` и `reconcileInvoiceBalanceInDb`.
- **P1-1, P1-2, P1-8 & P2 (Возвраты 54-ФЗ, сверка счетов, гарантия и блокировка переплаты):**
  - `apps/api/src/routes/billingRoutes/invoiceBalanceReconciler.ts`: при полном/частичном возврате счёт получает статус `"refunded"` / `"partially_refunded"` (без отката в `"draft"`), поддерживается откат позиций `treatment_items` при in-place возврате.
  - `apps/api/src/routes/cashbox/refundModules/{refundExecutionEngine.ts, refundLookupAndValidation.ts}`, `cashboxSchemas.ts`, `cashboxRefundRoutes.ts`: поддержка `"sbp"`, `refundedItemIds`, пометка исходного платежа `status = "refunded"` + `fiscalReceipt.refundedInPlace = true` при 100% возврате (при проверке доступного остатка в `lockAndValidateRefundTargets` учитываются оригинальные положительные строки с `refundedInPlace = true`).
  - `apps/api/src/routes/cashbox/paymentStages/{warrantyStage.ts, acquireLockAndReplayStage.ts}`: запрет оплаты/гарантии на `voided`/`cancelled`/`refunded` (`409 InvoiceVoidedConflict`) и переплаты (`400 InvoiceOverpaymentError`).
  - UI `RefundServiceModal` (`refundServiceModalModules/{types.ts, RefundPaymentMethodSelector.tsx, refundUtils.ts, useRefundServiceModalController.ts}`): добавлен выбор `"sbp"`, передача UUID `refundedItemIds`, убран дубль локальной `FiscalReceiptQueueManager.enqueueReceipt` при `hardware_offline`.
- **P1-3, P1-4, P1-5, P1-7 (Рассрочки, разнесение по кассам, Z-отчёт/смены, ККТ-очередь):**
  - `apps/web/src/components/cashbox/studioModules/cashRegisterApi.ts`: убрано лишнее поле `totalAmountKopecks` из payload `POST /api/installments`.
  - `apps/api/src/routes/fiscal/receiptRoutes/receiptCashBoxLedger.ts`: раздельное зачисление наличных (`chosenBox`) и безналичных карта+СБП (`cashlessBox`) даже при явно переданном `cashBoxId`.
  - `apps/api/src/routes/cashbox/cashboxShiftModules/{shiftCloseHandler.ts, shiftReconciliationEngine.ts}` и `apps/web/src/components/shift/CashShiftClosingModal.tsx`: раздельный учёт РКО и возвратов (`expenseTotalRub`), зачисление безнала/СБП/ДМС на `main` в соло-режиме при отсутствии открытой безналичной смены, сохранение `countedCashRub` от сброса при редактировании.
  - `apps/api/src/services/hardware/queueModules/fiscalQueueWorker.ts` и `receiptQueueHandlers.ts`: `withSavepoint` на обновлении статуса платежа при ретрае очереди и флаг `ignoreBackoff: true` для ручного `/api/fiscal/queue/retry-all`.
- **P1-6 & P1-9 (ЗП IDENT и 1С CommerceML 2.09):**
  - `apps/api/src/routes/payrollModules/{payrollTypesAndQueries.ts, payrollDatasetQuery.ts, payrollCalculationsHandler.ts, payrollSettlementHandlers.ts, payrollSchemas.ts, doctorMyEarningsHandler.ts}` и фронт `apps/web/src/components/payroll/{payrollCatalogData.ts, doctorPayrollModalUtils.ts, DoctorPayrollTabPanel.tsx, DoctorPayrollStudioModal.tsx}` + `useDoctorWalletLogic.ts`: атрибуция оплат с `payments.visitId IS NULL` через `LEFT JOIN patient_invoices`, хронологическая сортировка `priorDebtCarryOverKop`, детерминированный `ORDER BY` для `storno`, загрузка профиля врача и категорий IDENT вместо хардкода `400000`/`"employee"`, границы дат по `clinicTimeZone`, корректные заголовки `Authorization` и единые `computePayrollPeriodKey`.
  - `apps/api/src/services/finance/commerceMl/modules/{packageBuilder.ts, materialsAndPayrollReconciliation.ts, paymentReconciliation.ts}`: таймзона клиники для границ выгрузки, фильтрация складских списаний без приходных накладных (`receipt`), исключение 30% взносов при `ndfl13Kopecks === 0` (`self_employed`/`chair_rental`), перенос отрицательного сальдо ЗП и выгрузка дней с возвратами (`!== 0`).
- **Верификация и переписанные честные тесты (Правило 6Г):**
  - Новый PG18 интеграционный suite `apps/api/src/tests/routes/redteamFinancePayroll1cRegression.test.ts` (4/4 PASS).
  - Переписаны на реальный SUT без `readFileSync`/`typeof`-пустышек: `settlementPeriodCloseIntegration.test.ts` (3/3), `doctorPayrollFixerRegression.test.ts` (4/4), `canonicalPayrollHubSsot.test.ts` (8/8), `soloDoctorInvoicingAndTelephonyAutonomy.test.tsx` (14/14).
  - Суммарные таргетные прогоны после финальных правок: backend+settlement 161/161 PASS (36 suites, 0 skip) + redteam PG18 4/4 PASS + web UI/payroll/refund 29/29 PASS (8 suites, 0 skip).
