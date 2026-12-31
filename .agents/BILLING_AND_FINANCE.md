# 💰 Billing, 54-FZ Fiscal Cashiering & Integrations Highway

> **Срез синхронизации `2026-12-31` (`HEAD = 487e12fc01`, `DocsSync-Wave34` / `Batch340` — `B326`, `B329`, `B330`, `B332`, `B339` ✅):**
> - **✅ `487e12fc01` (`B332`, `9` ф., `17/17 mut`, `8/8 ×2`, `HEAD`) · `07de4f8908` (`B339`, `8/8 mut`) · `93b890930c` (`B330`, `7` ф., `6/6 mut`, `4/4+10/10 ×2`) · `c6bf69a78e` (`B326`, `13` ф., `12/12 mut`, `6/6 ×2`) · `454a65a697` (`B329`, `7` ф., `14/14 mut`, `56/56 shared`, `@dental/shared` rebuilt):** в `8` файлах `cashbox/{balanceModules,paymentStages}` сырые `Number()` на `BigInt` копейках заменены на прямой `bigint` или `requireSafeKopecksNumber` (`13 → 0` `kopecksToRubles(Number`); в `check-staged-safety.mjs` добавлен single+multiline guard `kopecksTo*(Number(...))` (`kopecksToNumericString(Number(` `api`/`web`/`shared` = **`0/0/0`**); приоритет `DENTE_PUBLIC_ORIGIN` в `sberbankUtils.ts:72` (`resolveSberReturnUrl`) и проверка `returnUrl`/`failUrl`/`notificationUrl` через `parseSafeHttpUrl` (`400`) в `acquiringRoutes.ts:22,197`; `useEffectiveClinicName` SSOT (`5f/9h`) для `4` PDF/CSV экспортов финансов/ЗП/P&L (`DoctorPayrollReport`, `ExecutiveAnalyticsStudioModal`, `ExecutiveDashboard`, `PnlActionFooter`); точный `BigInt` `calculateKopecksSharePercent` в `packages/shared/src/money.ts`.
> - **🟡 Открыто (`Wave34`):** `cashBoxes.branchId` отсутствует в `shift/open` и `x-report`; `receiptCashBoxLedger.ts:172..481` (`|| "б/н"`); `api_plus_180` (`5f/6h`); `api_setUTCMonth` (`1f/1h` `warrantyCycleService.ts:545`); `api_auth_secret` (`2f/2h`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 54e0e3bfa2`, `DocsSync-Wave33` — `B321`, `B315`, `B318`, `B316`, `B312` ✅):*
> - **✅ `345615ddab` (`B321`, `7` ф., `12/12 mut`, `89/89 shared`, `@dental/shared` rebuilt) · `a11af6de86` (`B315`, `14/14 mut`) · `54570ff029` (`B318`, `11/11 mut`) · `217de19966` (`B316`, `10/10 mut`) · `8d73db0ca5` (`B312`, `10/10 mut`):** SSOT `calculatePercentDiscountKopecksBigInt` перенесён в `packages/shared/src/money.ts` (дедуп из `manageBillingCashboxTool.ts`), точный `BigInt` `formatDiscountPercent`, `assertWholeKopecks → RangeError`, **`kopecksToNumericString(Number(` → `0/0`**; очищены фантомные названия клиник в ESC/POS (`escPosReceiptBuilder.ts`), `financialReportPdfExporter.ts`, `doctorPayslipMessengerExporter.ts`, `payrollCatalogData.ts`, `CashShiftClosingModal.tsx`, `acquiringReconciliation.ts`, `publicBudgetClient.ts`; очищен `ActRequisitesTable.tsx` и восстановлена `ё` в `pkgCPrintsFinancePhantoms6G.test.ts`; `PublicBudgetSignaturePad.tsx` перекрашивает подпись в тёмный `#0f1e1b` для печати A4 PDF.
> - **🟡 Открыто (`Wave33`):** `cashBoxes.branchId` отсутствует в `shift/open` и `x-report`; `receiptCashBoxLedger.ts:172..481` (`|| "б/н"`); в WT активно `B320` (`batch320CashboxLabBigIntAndCleanup6G.test.ts`) и `B329` (`batch329BeforeAfterAndSharePercentBigInt6G.test.ts`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 4a9d8c10e8`, `DocsSync-Wave31` — `B294`, `B301`, `B297`, `B299`, `B303` ✅):*
> - **✅ `4a9d8c10e8` (`B303`, `21` ф., `17/17 mut`, `4/4 ×2`, `7/7 ×2`, `HEAD`) · `1076a0427b` (`B294`, `10` ф., `8/8 mut`, `5/5 ×2`, `4/4 ×2`) · `5329a80e69` (`B301`, `13` ф., `20/20 mut`) · `04601ff82b` (`B297`, `13` ф., `12/12 mut`, `66/66` regress) · `d5bf8b168c` (`B299`, `8` ф., `10/10 mut`):**
>   * **`B303` (расчётные листки и акты):** сняты фантомные названия клиник в `doctorPayslipHtmlExporter.ts`, `useDoctorPayrollTabData.ts`, `actRequisitesResolver.ts`; убраны висячие разделители в `ActClinicHeader`/`ActClassicAndMinimalHeader`.
>   * **`doctorNetSalaryBridge.ts:308-321` (`B294`):** убран фантомный подзаголовок `"Стоматологическая клиника"`; строка ИНН скрывается при пустом значении (`@dental/shared` пересобран).
>   * **`receiptCashBoxLedger.ts:173..485` (`B301`):** все `12` полей `operatorName` и `kkmReceiptUrl` нормализуются через `.trim() || null`. *Остаток:* на `:172,232,292,353,420,481` сохраняется `|| "б/н"` для пустого номера документа.
>   * **`core/safeJson.ts:51-57` + `mcpFiscalHandlers.ts` (`B297`):** `requireSafeKopecksNumber` вынесен в SSOT (`null/undefined → 0`, `NaN`/`Infinity`/дробные/вне `±MAX_SAFE_INTEGER` → `RangeError`); `mcpFiscalHandlers.ts` строго проверяет аргументы. **Контракт `packages/shared/src/money.ts:108-122` (`assertIntegerKopecks`):** `bigint` и `number` вне `Number.isSafeInteger` → `RangeError`; нечисловое, `NaN`, `Infinity` или дробное → `Error`.
>   * **`pricelistBomQueries.ts:30-90` (`B299`):** отдаёт точные `costKopecks`, `totalMaterialsCostKopecks` и признак `isSafeExactRub`.
> - **🟡 Открыто (`Wave31`):** `cashBoxes.branchId` отсутствует в `shift/open` и `x-report`; **`B310` (`fb542b3f`, сдан, в очереди коммита L1):** `receiptRefundHandler.ts:159,162,225,228` `.trim() || null`; `receiptCashBoxLedger.ts:172..481` (`|| "б/н"`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30` — `B277`, `B287`, `B290`, `B288` ✅):*
> - **✅ `7263cbec99` (`B290`, `10` ф., `10/10 mut`, `6/6 ×2`, `5/5` regress) · `671a3904be` (`B277`, `12` ф., `11/11 mut`, `4/4 ×2`, `72/72` regress) · `9a1664d932` (`B287`, `13` ф., `14/14 mut`) · `e9ea5efdfe` (`B288`, `13` ф., `8/8 mut`):** `ofdVerificationUrl` пустой/пробельный → `null` (**`0/0` по `apps/api/src`** incl. `fiscalRetryPolicy.ts:358`); `clinicTimeZone` проброшен во все non-QR пути ККТ (`shiftLifecycleRoutes`, `shiftReconciliationRoutes`, `kktProtocolFraming`, `fiscalQueueWorker`, `queuePayloadUtils`, `receiptRefundHandler`), `fiscalQueueDisconnectionStress.test.ts` (авторизация + режимы `KKT_FN_SERIAL`); **`apps/api/src/routes/inventory/` (`8` ф.) и `services/inventory/` `\bNumber\([^)]*Kopecks` → `0/0`** (`requireSafeKopecksNumber` + строгий `qty` в накладных) + per-patient изоляция `RangeError` в `patientBalanceAndDebtsQuery.ts`; `TreatmentPlanRouteError 404` (`8` веток, стоп 24ч отравления `idempotency_keys`); локализован offline текст ККТ (`receiptKktSender.ts`).
> - **🟡 Открыто / Blast-Radius `Wave30`:** **`receiptCashBoxLedger.ts:176,236,296,357,424,485`** (в WT уже `.trim() || null` у `B301`; `:172,232,292,353,420,481` `|| "б/н"`); **мультифилиальный `cashBoxes.branchId`** отсутствует (`0` хитов в `apps/api/src/routes/cashbox/cashboxShiftModules/`) в `shift/open` и `x-report` (`shiftReconciliationRoutes.ts:136,230,237`); `pricelistBomQueries.ts:419,442` (`kopecksToRubles` `RangeError` после `B283`); `doctorNetSalaryBridge.ts` — доп. правки не обнаружены в `HEAD` (проверка `git log`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B283`, `B280`, `B273`, `B276`, `B278` ✅):*
> - **✅ `a8ac398881` (`B283`, `10` ф., `9/9 mut`, `11/11 ×2`, `@dental/shared` rebuilt, `HEAD`) · `0297dece7b` (`B280`, `8` ф., `12/12 mut`, `6/6 ×2`, `52/52` regress) · `26de0f58d0` (`B273`, `10/10 mut`, `101/101` regress):** `sumKopecks` переведён на точный `BigInt`-аккумулятор с `RangeError`, в `kopecksToRubles` добавлен guard небезопасных чисел; `PatientFinancialSummary.{balanceRub,debtRub}` widened до `number | null`; филиальный `clinicTimeZone` проброшен во все QR-эмитящие пути ККТ (`paymentFiscalSaga`, `fiscalRetryPolicy`, `fiscalQueueWorker`, `mcpFiscalHandlers`, `shiftCloseHandler`, `kktShiftOperations`, `paymentSagaEngine`) + локализованный fail-fast `UNSUPPORTED_KKT_MODEL`; в `receiptKktSender` унифицированы `ofdVerificationUrl: ""` / `hardwareWarning: string | null`.
> - **✅ `3da7c938ef` (`B276`, `9/9 mut`) · `bc1dc2168e` (`B278`, `15/15 mut`):** `actorUserId` во всех `6` `treatmentPlan/*` + `404` dropout + `orgId innerJoin`; `dente-clinic.ru` в `routes/integrations/` → **`0/0`**.
> - **🟡 Открыто (`Wave29`):** **`pricelistBomQueries.ts:419,442`** (`B283` находка — `kopecksToRubles` может бросить `RangeError` на небезопасной сумме); `routes/inventory/` `Number(*Kopecks)` (`HEAD = 6f/16h`, `WT = 0h` в работе) + `services/inventory/fefoModules/` (`2f/2h`: `batchReceiving.ts:109`, `fefoDeficitResolver.ts:48`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B255`, `B259`, `B264`, `B267` ✅):*
> - **✅ `78fd9f8ca0` (`B255`, `6` ф., `9/9 mut`, `3/3 ×2`, `30/30` regress, `route-factories OK`):** проброшен `clinicTimeZone` в `kktShiftOperations.ts:112,179` (Z-отчёт QR) и `3` хендлера `correction/{receiptRefundHandler,receiptSelfCorrectionHandler,receiptCorrectionPrescription}.ts` без лишних TX; `ndflTaxService.ts` переведён на `toStrictSafeKopecks`/`kopecksFromStrictNumber`.
> - **✅ `139cd206f3` (`B259`, `8/8 mut`) · `585c54076b` (`B264`, `10/10 mut`) · `bf9112e506` (`B267`, `9/9 mut`):** `409 ClinicNameRequired` в `generateInvoiceHandler`, `dmsClaimsRegistryHelpers`, `enterpriseData1cPgRepo`, `financialPnl`, `yandexMedicineYmlFeed`, `prodoctorovSlotsSync`; `MoneyPrecisionError` (`patientDebtLedger.ts`), `toSafeKopecksNumber` (`procedureRuleRoutes.ts`).
> - **🟡 Открыто (`Wave28`):** `packages/shared/src/money.ts:406-412` (`sumKopecks` float loss на `[MAX_SAFE_INTEGER, 2, -2]`, ждёт пересборки `@dental/shared`); `patientBalanceAndDebtsQuery.ts:196-218` (перепроверить `try/catch`); `6` ф. / `16` хитов `Number(*Kopecks)` в `apps/api/src/routes/inventory/` (+ `2` сервиса `batchReceiving.ts:109`, `fefoDeficitResolver.ts:48`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B256` ✅):*
> - **✅ `703e02fd68` (`B256`, `8` ф., `10/10 mut KILLED`, `4/4 ×2`, `9/10` regress):** `PatientArchiveReasonService` переведён на fail-closed `409 PatientArchiveBalanceUnverified` (`canForceArchive: false` даже при `forceArchive: true`), `requireSafeKopecks` и `BigInt`-рассрочки; `CallerLookupService` отдаёт `balanceRub: null` / `"Не рассчитан"` при `null`/ошибке (`BigInt` план + проброс `RangeError`); `pricelistBomQueries` использует чистый `BigInt`-аккумулятор и org-scoped `LEFT JOIN inventory_items`; `uisSmsChatQuotasQuery` бросает `RangeError` на дробные/отрицательные/unsafe `smsCostKopecks`; `patientDebtLedger.ts:176` бросает `MoneyPrecisionError`.
> - **🟡 Открыто (`Wave27`):** `patientDebtLedger.ts:26-52` (`parseStandaloneInvoiceKopecks`), `procedureRuleRoutes.ts:42-45` (`Number(unitCostKopecks)`, в работе `B267`), `packages/shared/src/telephony/patientSummaryTypes.ts` + `IncomingCallerCardCompact` (расширение типа под `balanceRub: null`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 09ee664131`, `DocsSync-Wave25` — `B241`, `B248`, `B244`, `B247` ✅):**
> - **✅ `09ee664131` (`B247`, `12/12 mut`, `4/4 ×2`, `HEAD`) · `31b650ce08` (`B241`, `8` ф., `8/8 mut KILLED`, `×2 PASS`, `10/10 lanKkt`, `5/5 batch105`) · `0066899d97` (`B248`, `7/7 mut`, `5/5 ×2`, `FORCE RLS`) · `7f1cad8f96` (`B244`, `9/9 mut`):** `resolveDuplicatePaymentAlertInTx` подключён в полные возвраты SberPOS (`sberWebhook/{idempotencyHandler,paymentStateTransition}.ts`) и `acquiringGatewayService.ts`; `clinicTimeZone` проброшен в `KktLanConfig.timeZone`, `kktReceiptPrinter.ts:231,336,393` (все 3 ветки) и `generateFnQrCodeString` (`receiptKktSender.ts:63-64`, `resolveClinicTimeZone` + `getClinicWallClockParts`, `"24"→"00"`); `fiscalReceiptRoutes.test.ts:242` (`1.3`: без/с `KKT_FN_SERIAL`, без фейкового FN/OFD URL); `apps/api/src/db/` `\bNumber\([^)]*Kopecks → 0/0`; `"Анализ..." → 0/0` (`PricesImportDropzone`).
> - **🟡 Открыто (`B255` в работе + хвосты `B241`/`B248`):** `kktShiftOperations.ts:105,171` + `routes/fiscal/receiptRoutes/correction/{receiptRefundHandler,receiptSelfCorrectionHandler,receiptCorrectionPrescription}.ts` без `timeZone` + `ndflTaxService.ts:581..1169`; `receiptKktSender.ts:134-139,331-334` (`isZeroAct` `""` vs non-zero `?? null`, replay `existingRow.lastError`/`storedPayload` vs fresh `printResult.errorMessage`/`compiled`); `callerLookupService.ts:448-478` + `PatientArchiveReasonService.ts:426,483` (`?? 0` обход долга + `Number(*Kopecks)`); `pricelistBomQueries.ts:178` (`costRub: 0`); `PriceImportModal.tsx:216` (`"..."`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B227`, `B230`, `B228`, `B233`, `B236`, `B239` ✅):*
> - **✅ `d87ae14fc0` (`B227`, `6` ф., `10/10 mut`, `6/6 ×2`, `19/19 regress`, `route-factories OK`):** добавлен `resolveDuplicatePaymentAlertInTx` (Zero-DDL `jsonb` merge без потери полей) в `proactiveAlertsRepository.ts`, подключён во все `4` точки полного возврата/реверса (`sberbankWebhookHandlers`, `sberbankCancelReconcileRoute` с проверкой полного возврата при `code === 4`, `sbpWebhookRefund` со снятием префикса `sbp:`, `sbpRefundRouteHandler` только при `isFullRefund`).
> - **✅ `9b4f0bf956` (`B230`, `6` ф., `9/9 mut`, `5/5 ×2`, `34/34 regress`) · `f1372c28fa` (`B228`, `8/8 mut`) · `6059a82fe7` (`B233`, `5/5 mut`) · `b95ee555f8` (`B236`, `8/8 mut`):** `normalizeTaxDeductionCode` SSOT внедрён в `FiscalReceiptFactory:493`, `invoiceMixedFiscalBuilder:253-254`, `threeTierPlanSynthesizer:815`; `cashboxPaymentAdapter:241` переведён на `toSafeKopecksNumber`; `PROACTIVE_ALERT_DOMAIN_LABELS_RU` покрывает `duplicate_payment_conflict`; `fefoAndMultiTenderInquisitor` и `refundSplitBrainRegression` на `issueStaffSession`.
> - **🟡 Открыто (`B241`/`B248` / хвосты `B239 d408a91a86`):** `safeJson.ts:34-45` (`toSafeKopecksNumber` без `string`, `0` на `NaN`/`Infinity`, `Math.trunc`), дубль `executiveDoctorsQuery.ts:78` + `hamiltonFiscalAdapter.ts:349`, `priceFreezeTokensQuery.ts` (игнор `planDiscountRub`, `unitPriceKop * qty` без `BigInt`), `CashBoxHardwareSummary` (`clinicFiscalQueries.ts:32-42` без `balanceKopecks`); `apps/api/src/routes/sbp/handlers/sbpQrRouteHandlers.ts:228` vs `notLike("SBPA%")` (нужен `payment_channel` в DDL); `sberWebhook`/`acquiringGatewayService` без `resolveDuplicatePaymentAlertInTx`; `apps/api/src/routes/sbp/handlers/sbpRefundRouteHandler.ts:169-196` (`sberTx`-only partial refund ledger); `generateFnQrCodeString` без `clinicTimezone` + `fiscalReceiptRoutes.test.ts:242` (`1.3` `ofdVerificationUrl: ""`); `5` остатков `Number(*Kopecks)` (`B248`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B212`, `B216`, `B214`, `B222`, `B225` ✅):*
> - **✅ `c62babbf59` (`B212`, `9/9 mut`, `FORCE RLS 4/4 ×2`):** добавлен домен `duplicate_payment_conflict` и `upsertProactiveClinicalAlertInTx` (`0` DDL, `proactive_clinical_alerts`), алерт создаётся только при 409-дубле, подтверждённом банком (`solo_doctor` изоляция, без блокировки смены); `tag1021 cashierFullName` выровнен на `resolveEffectiveCashierFullName`.
> - **✅ `3d630a8d9b` (`B216`, `12/12 mut`, `FORCE RLS 5/5 ×2`) · `3ad5356a25` (`B214`, `8/8 mut`):** `3` клона кода вычета сведены на `normalizeTaxDeductionCode`, `billingLookups` переведён на `BigInt+toSafeKopecksNumber`, сняты фантомные фолбэки клиники/руководителя в `taxDeductionXmlBuilder` (`409` при пустом юрлице); починен `settingsPricesNativeImport` через реальный клик «Ещё».
> - **🟡 В работе `WT` (`B230`, НЕ в `HEAD`!):** `FiscalReceiptFactory.ts:493` переводится на `normalizeTaxDeductionCode`, `cashboxPaymentAdapter.ts:241` — на `toSafeKopecksNumber`, `pdnComplianceAndLnaService.ts` — на `409 PdnClinicNameRequired` и `dpoLabel ?? "не указан"`; `patientReplyAlerts.ts:110` (`B228` `WT`) получает метку `duplicate_payment_conflict`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B207` + `B204` + `B193` + `B189` + `B201` ✅):*
> - **✅ `59f8aefa34` (`Batch207`, `10` ф., `+1651/-35`, `10/10 mut`, `shared rebuilt`, `FORCE RLS 3/3 ×2`, `HEAD`):** экспортированы SSOT `normalizeTaxDeductionCode` и `bigIntKopecksToSafeNumber` (`packages/shared/src/finance/hamiltonFiscalAdapter.ts`, `fiscal/index.ts`); не-семейный `ndflTaxService.ts` читает `payment_fiscal_line_allocations`; проброшен `fallbackTaxDeductionCode` в `fiscalQueueStage.ts` и `invoiceMixedFiscalBuilder.ts`; заменены `11` сырых `Number()` на `toSafeKopecksNumber` в `familyWallet/modules/*`.
> - **✅ `1fe619fd4d` (`Batch193`, `10/10 mut`, `3/3 ×2 FORCE RLS`):** P0 ст. 219 НК РФ — `familyFnsTaxService.ts` читает `payment_fiscal_line_allocations` через SSOT `computeKnd1151156MedicalBaseFromAllocations` (дедуп `refundedInPlace`/`sell_return`, пропорция orphan `sell_return`, код `2`, `toSafeKopecksNumber`), закрыта 1C-гонка `M13a/M13b/catch/finally` (`batch193OneCRaceM13a6G.test.tsx`).
> - **✅ `fdd70630ba` (`Batch204`, `7/7 mut`, `FORCE RLS 3/3 ×2`):** убраны фантомные org/signatory фолбэки в `portalTaxCertRoutes.ts`, добавлен pre-bank `409 CardOrderAlreadyPending` в `sberbankPayRoute.ts` (пропуск открытых `SBPA%` QR), восстановлен `APP_URL` в `role9`.
> - **✅ `1764d1b833` (`Batch189`, `10/10 mut`) · `8341ddf93a` (`Batch201`, `5/5 mut`):** `06-print-a4.css` `#0f766e` без `!important`, очищены гарантийные фантомы; `5` API-тестов мигрированы с dev-header на `issueStaffSession`.
> - **🟡 Открытая очередь `B212`:** (1) домен `duplicate_payment_conflict` в живой таблице `proactive_clinical_alerts` (`aiOps.ts:96-153`, таблицы `clinical_ops_tasks` в PG18 нет); (2) `confirmSbpSettlement.ts:283` (`"Онлайн-оплата СБП (Портал)"`) vs `sberbankUtils.ts:296` (`resolveEffectiveCashierFullName`); (3) `sbpQrRouteHandlers.ts:230` (`status: "pending"` без `SBPA%`-разделения); (4) `taxDeductionXmlBuilder.pure.ts:44-51` (`"Руководитель клиники"` / `"Стоматологическая клиника"`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6e642246e7`, `DocsSync-Wave21` — `B185` + `B195` + `B181` + `B186` + `B170` + `B174` ✅):*
> - **✅ `6e642246e7` (`Batch185`, `10/10 mut`, `7/7 ×2 FORCE RLS`):** закрыты `11` находок `B170` в `portal/payments/*` (`409 DuplicatePaymentConflict + audit`, `paidAmountKopecks` + `"deposited"`, `toSafeKopecksNumber`, `preSberTx.invoiceId !== preInv.id` до банка, `409 CardOrderAlreadyPending`). *В работе `B204`:* `portalTaxCertRoutes`, `sberbankPayRoute:277`, `role9:748`.
> - **✅ `d81bec34c4` (`Batch195`, `9/9 mut`, `7/7 suites PASS`, `@dental/shared` rebuilt):** в `generateStatutoryEstimateA4Html` (`packages/shared/src/finance/treatmentBudgetEngine.ts`) добавлена опция `options.clinicTimezone` (убран жёсткий `DEFAULT_CLINIC_TIMEZONE` на печатной A4-смете).
> - **✅ `472deaafdb` (`Batch186`, `9/9 mut`, `6/6 ×2`, `@dental/shared` rebuilt):** `packages/shared/src/finance/treatmentBudgetEngine.ts:456` (`hardcoded_year_array_or_default: 1 → 0`, `check-systemic-hygiene = 0`).
> - **✅ `734960a86f` (`Batch181`, `16/16 mut`):** снят легаси header `organizationid` в `payments/sberWebhook/index.ts:28` (`0` left в `apps/api/src/routes`).
> - **✅ `d721ba2f0d` (`Batch170`, `10/11 mut`, `FORCE RLS` M1):** `portalPaymentsRoutes.ts` (`1050L → 51L` / `46` non-empty + `5` DAG-модулей в `apps/api/src/routes/portal/payments/`), `computeInvoiceNetPaidKopecks` (`BigInt`, `portalPaymentQueries.ts`), фикс `ROT-058` в `handleGetPaymentStatus`. *`11` находок в работе `B185`.*
> - **✅ `e296cd9f06` (`Batch174`, `12/12 mut`, `4/4 ×2`):** снят последний hex-фолбэк `FinanceToolbarLeft.tsx:73` (`var(--ok-fg)`), сброшены `6` семантических `-fg` токенов для A4-печати.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6258a17a4e`, `DocsSync-Wave19` — `B169/161/162/173` + `Wave18`):*
> - **✅ `b35fa0e63c` (`Batch169`, `14/15 mut`, `2× PASS`, `@dental/shared` rebuilt):** P0 ст. 219 НК РФ — исключены розничные немедицинские товары из семейного налогового вычета КНД 1151156 (`familyFnsTaxService.ts`, `BIGINT`-пропорция смешанных чеков, фикс `ё`/границы слова «нить» в `serviceCodeClassifier.ts`, `taxPaymentSnapshot.ts`); добавлены `Retry`, сброс устаревшего XML и `requestSeqRef` в экспорте 1С (`Billing1CExportModal.tsx`, `useOneCExportModalState.ts`, `createPortal` в `reactHookTestRunner.ts`).
> - **✅ `aae88d40d7` (`Batch161`, `14/14 mut`) · `e3f052b40c` (`Batch162`, `11/11 mut`) · `7ba8ae2a6f` (`Batch173`, `9/9 mut`):** `ReceiptPrintPayments` `print:text-emerald-800`; очищены фантомные названия клиник в гарантийных документах; `apps/api/src` non-test `#0d9488 = 0`.
> - **🟡 Открытые хвосты (`Wave19`):** `payments/sberWebhook/index.ts:28` в списке `16/17` оставшихся `organizationid` OpenAPI/Zod header-схем.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = ce3ffb7ec8`, `DocsSync-Wave18`)*
> - **✅ `8dd0eef119` (`Batch158`, `18` ф., `12/12 mut`, `2× PASS`, `@dental/shared` rebuilt) · `9664dea5df` (`Batch152`, `17` ф., `10/10 mut`, `paidContractEngine 31/31 ×2`) · `2d997337c6` (`Batch160`, `11/11 mut`) · `ce3ffb7ec8` (`Batch163`, `8/8 mut`):** фейк-подписанты 402-ФЗ (`exportReconciliationProtocol.ts`) → `_______________` (plain-text без `escapeHtml`); проброс `organizationId` в `usePaidContractStore` / `primaryVisitPackageGenerator` + `referenceDate` в `buildTaxCertificateHtml` (`FamilyWalletTaxSection.tsx`); усилены `5` fallback-экспортов в `sberWebhook/idempotencyHandler.ts`; `#0f766e` в `reconcileFormatters.pure.ts`. *Новый хвост (`B169`):* `apps/api/src/services/familyWallet/familyFnsTaxService.ts` (`isNonMedicalGood()` — проверка нельготных товаров в налоговом вычете).
> - **Предыдущий срез (`HEAD = origin/main = 567f3a5026`, `DocsSync-Wave17`):**
> - **✅ `17587c5918` (`Batch154`, `16` ф., `+489/-63`, `14/14 mut`, `7/7 ×2`) · `ca9c9af08d` (`Batch155`, `13` ф.) · `567f3a5026` (`Batch156`, `7/7 mut`):** 1С-экспорт очищен от фантомного имени `"Стоматологическая клиника"` (`OneCExportButton.tsx`, `buildOneCExportParams.ts`, `useOneCExportModalState.ts`), `7` мест `Math.random()`/`randomUUID` переведены на RFC 9562 UUIDv7 (безопасно на LAN HTTP); `CitoEmergencyIntakeModal.tsx` → `unwrapApiEnvelope`, `payrollReportsInquisition.test.ts`/`invoiceItemsRestoration.test.ts` закрыты под `test-safety = 0/0`; `soloDoctorInvoicingAndTelephonyAutonomy.test.tsx` мигрирован на `htmlButtonAssertions.ts`.
> - **✅ `067ac347f5` (`Batch149`, `10` ф., `+917/-46`, `10/10 mut`, `FORCE RLS`):** **`23` роута + `4` прямых `handle*` → `FINANCE_CASHBOX_WRITE_PERMISSION`**, фикс Fastify 5 `return reply` double-send, `payrollSettlementHandlers` defense-in-depth, `n8n` тест честно проверяет `500` без `APP_URL` и `501` с `returnUrl`. *Остаток голого `"finance.write"`:* только `accountingPeriodsRoutes.ts:77,119` (`Owner Decision` по `accountant`) + legacy fallback `apps/api/src/routes/payments/sberWebhook/idempotencyHandler.ts` (в работе `B160`). *`[P0]` открыто (`B158`):* `exportReconciliationProtocol.ts:21-22` (`2` ФИО-фолбэка подписантов 402-ФЗ).
> - **✅ `b3ef154fc4` (`Batch143`, `14` ф., `+905/-39`, `14/14 mut`, `HEAD` код) — P0 RBAC кассы на 10 группах роутов:** **`FINANCE_CASHBOX_WRITE_PERMISSION`** (`apps/api/src/security/financeWriteGuard.ts:11-14`, оборачивает `CASHBOX_WRITE_PERMISSION.customCheck` + `basePermission: "finance.write"`, **`39` хитов в `HEAD`**; `CASHBOX_WRITE_PERMISSION` сам по себе без `basePermission`!) защищает `29` финансовых мутаций (`acquiringRoutes`, `bankStatements`, `billingRouteHandlers`, `familyGroupWriteRoutes`, `familyWalletOperationsRoutes`, `familyWalletRoutes`, `fiscalSagaClearingAcquiringRoutes`, `dmsRegistries/index`, `labExchangeClinicRoutes`, `networkPnlAndClearingRoutes`, `paymentSagaRoutes`: team `doctor` → `403`, `solo_doctor` → OK, OpenAPI scope `finance:write` и `DemoWriteForbidden` сохранены!), плюс фикс `OpenApiAuthError` double-send (`unifiedAuthPerimeter.ts`). **Хвосты:** **`8` оставшихся `finance.write` файлов** (`B149` + `accountingPeriodsRoutes.ts:77,119` Owner Decision по `accountant`), `n8nNodeContractMatrix.test.ts:162` (`500 vs 501 ACQUIRING_NOT_CONFIGURED`).
> - **✅ `2b816665fa` (`Batch140`, `13` ф., `+959/-82`, `11/11 mut`, `FORCE RLS`) · `70482698e3` (`Batch138`, `83` ф., `10/10 mut`):** детерминированный `ORDER BY` в `orthoPricelistResolver.ts` (`code>804n`, `>0n`), `listInvoicesHandler.ts` `DISTINCT ON` без 500-eviction (функциональный индекс `coalesce(invoice_id, document_id)` — в план **`DDL 0365`**!), двойной demo-lock + пустой `contractNumber` (`contractDefaultParties.ts:15-21`); `effectiveClinicTimezone` в `DoctorWalletOverlayModal`, `ManagerialPnlModalAssembler`, `useManagerialPnl`, `PatientOpenInvoicesCard`, `useDepositOperations`, `DoctorPayroll*`, `CabinetTaxSheet` (`FamilyWalletTaxSection.tsx:89,452` у `B152`).
> - **✅ `1590511011` (`Batch135`, `26` ф., `8/8 mut`, `7/7 ×2`) · `22aa05ea11` (`Batch134`, `17` ф., `9/10 mut`) · `ac2ca74277` (`Batch133`, `17` ф., `10/10 mut`):** `effectiveClinicTimezone.ts` (`useSyncExternalStore`) внедрён в `analytics/billing/cashbox/catalog/inventory` (`106` импортёров в `HEAD` после `B138`; эталон филиала — `apps/web/src/features/network-hq/useNetworkHqApi.ts`); `FamilyWalletModalHeader.tsx:34` (`--primary-fg`) + `FamilyWalletSpendSection.tsx:47,72` (`.dente-money font-sans tabular-nums`); `DiagnosticsCbctSection.tsx` без хардкода `3 800 ₽`.
> - **✅ `642519b37e` (`Batch131`, `14` ф., `+818/-109`, `17/17 mut`, `FORCE RLS`):** закрыт `ROT-058` unbounded `payments` (O(1) SQL-агрегаты в `installmentHelpers.ts` и `refundExecutionEngine.ts` без слепого `.limit`); `COALESCE(invoice_id, document_id)` + `isNotVoidedOrCancelledInvoicePaymentSql(orgId)` + sandbox в `familyBalanceService`, `payrollDataset{Batch,}Query`, `portalPaymentsRoutes`; `clinicTimezone` + `Tag 1054 1..4` в `offlineBatch/{batchProcessor,types,zReportExtractor}.ts`, `receiptFormatter.ts`.
> - **✅ `3ee9104156` (`Batch128`) + `f52be7b399` (`Batch129`):** A4 `#0f766e` и dark thermal receipt, `0` accent/teal/hex в `pay/`/`shift/`/`warranty/`. *(Хвосты: `FamilyMemberRowItem.tsx:78` `"✓ 100% покрытие"`, `FamilyWalletHistoryRow.tsx:50` `"счета"`.)*
> - **✅ `05f63fd76e` (`Batch125`, `12` ф., `+757/-67`, `11/11 mut`, RLS) — P0 Day-1 честные цены комплексов и `ortho 804н`:** AI `list_bundles`/`apply_bundle` (`manageTreatmentPlansTool.ts`) и `PricelistStudioModal.tsx`/`usePricelistStudioState.ts` переведены на живые `service_catalog_items` + двойной demo-lock (`0n` + `unresolvedServices` на Дне 1); выровнены `orthoProstheticPresets.ts`, `pricelistCatalogPresets.ts`, `orthoPresets.ts` (`A16.07.048/.047/.003`), починен `clinicalProtocolsParityAndDehardcode.test.tsx`. **Открытые хвосты:** `useDiagnosisPackage.ts:83-92`, `alignerRoutes.ts:141` (`A16.07.046`).
> - **✅ `cb75088ffd` (`Batch116`, `13` ф., `+1259/-100`, `14/14 mut`, `FORCE RLS`):** приоритет `coalesce(payments.invoice_id, payments.document_id)` + net refund/sandbox/`orgId` SQL across `12` API-файлов (`invoiceBalanceReconciler`, `refundLookupAndValidation`, `receiptRefundHandler`, `listInvoicesHandler`, `pendingInvoicesHandler`, `bonusRedemptionUtils`, `certificateRedemption`, `sbpRefundRouteHandler`, `sbpWebhook{Context,Refund,Success}`, `revenueAttributionEngine`) с `GROUP BY`.
> - **✅ `5ee9cbadc1` (`Batch121`, `10` ф., `10/10 mut`) + `0c489c4649` (`Batch120`, `12/12 mut`):** очищен `DEFAULT_CLINIC_PROFILE` (`dmsInsurersCatalog.ts:229-236` = `""`), `buildFnsQrString` на `clinicTimezone` SSOT, `escapeHtml` в ДМС-актах, фикс фикстуры `dmsClaimRegistryExport.test.ts`; `BRACES_FIXATION_DIAGNOSIS_BUNDLE` выровнен на `A16.07.048*`.
> - **✅ `3f5f053bc1` (`Batch97`, `15` ф., `11/11 mut`) + `e291377a5b` (`Batch109`, `4` ф., `12/12 mut`):** SSOT `isNotVoidedOrCancelledInvoicePaymentSql(orgId)` + `paymentRefundSql` + `isNotSandboxPaymentSql` в `15` модулях аналитики/отчётов/PnL/маркетинга/`cronAnalyticsWorker.ts`, signed refunds в `biAnalyticsCohorts`, keyset `LIMIT 1000` в `financialPnl`/`timeseries`. (`payments` `inv-only = 19.7%`, `inv!=doc = 3.6%`; `DDL 0365` индексы — в `scratch/proposed_0365_indexes_note.sql`.)
> - **✅ `9664fc8c80` (`Batch106`, `64` ф., `10/10 mut`) + `216b985d79` (`Batch113`, `6` ф., `12/12 mut`) + `65f19ec286` (`Batch107`):** `0` accent fg/тинтов в catalog/payroll/chat/finance (A4 `#0f766e`); убраны фейковый ФН `9960440301849210` и пустой `fn=&` (`offlineBatch/{batchProcessor,zReportExtractor}.ts`); снят хардкод `220000` в ортодонтии.
> - **✅ `e46d43edec` (`Batch96`, `42` ф., `9/10 mut`) + `2af5f7f9cb` (`Batch110`, `11` ф., `10/10 mut`):** нормализованы `17` кириллических кодов хирургии (`plasmolifting → A11.07.011`), выжжены `Air-Flow`/`Woodpecker`/`Kerr`/`Bifluorid`/`Skandonest` в `visit/`.
> - **⚠️ Таблица конфликтов Приказа `804н` (`packages/shared/src/clinical/clinicalPricelistOrthopedicsData.ts:45,93-102`, ждёт юриста/владельца!):**
>   | № (`id`) | Код в файле | Наименование | Причина проверки |
>   |---:|---|---|---|
>   | `#667` | `A23.07.002.050` | Коррекция протеза | Сверить локальное `.050` расширение с `804н` |
>   | `#668` | `A16.07.049.001` | Фиксация коронки, вкладки | Локальное `.001` (база `A16.07.049`) |
>   | `#703` | `A16.07.046.001` | Фиксация металлической брекет-системы | Локальное `.001` под `A16.07.046` |
>   | `#704` | `A16.07.046.002` | Фиксация керамической брекет-системы | Локальное `.002` под `A16.07.046` |
>   | `#706` | `A16.07.047.001` | Снятие брекет-системы | Локальное `.001` под `A16.07.047` |
>   | `#707` | `A16.07.049.002` | Установка несъёмного ретейнера | Локальное `.002` под `A16.07.049` (ортодонтия vs ортопедия) |
> - **✅ `413804c5ab` (`Batch95`, `81` ф., `+1005/-225`, `9/9 mut`):** `0` accent fg/тинтов/dark-only CSS в `billing`/`inventory`/`cashbox`/`split`, честная пометка `0n` счёта и изоляция `orgId`, `check:route-callers PASS`.
> - **✅ `17f0abef24` (`Batch92`, `141` ф., `+930/-308`, `9/9 mut`):** честный Day-1/offline статус кассы.
> - **✅ `e8f1d555e4` (`Batch84`, `5` ф., `+1244/-267`, `9/9 mut`):** `-2X` + `COALESCE(invoice_id, document_id)` + `isNotSandboxPaymentSql` в `marketingCohortService` (1-pass SQL agg O(1) RAM), `dailyFactsWarehouseService` (PG `42702` `k.resolved_clinic_id`), `fraudDetectionEngine`.
> - **✅ `1c05d90889` (`Batch89`, `14` ф., `9/9 mut`):** снят дефолт `unitPriceRub: 1500` и мёртвые ссылки `btn-anes-ultracain-ds`, выровнены коды `804н` (`A16.07.051`/`A11.07.024`) и `55` ортопедических OCR/бренд-строк. *Хвост:* `clinicalPricelistOrthopedicsData.ts:94-102` спорные `A16.07.046/047/048/049`.
> - **✅ `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`):** дебренд `clinicExpensesEngine`, `commerceMl209/types`, `managerialPnlEngine`, `zReportExtractor`, `receiptFormatter`.
> - **✅ `3fbf6cf172` (`Batch71`, `7` ф., `8/8 mut`):** `ledgerIntegrityReconciler` использует `paymentFlowSignSql` + `COALESCE invoice_id`, `fetchRoleMatrixOverrides` бросает `503` (+WS `1011`), починены тесты `sberbank` и `helium221BypassBatch9`.
> - **✅ `10fb211e0a` (`Batch75`, `25` ф., `10/10 mut`):** `4` Day-1 источника цен визита/одонтограммы → `null`/`«—»` в проде, сквозной `requiresManualPricing` в `ChairsideBillingItemRow`, `ChairsidePackageHeader pCTA=1`, `multiline` в `ChairsideExpressGrid`.
> - **✅ `f5a7c9e210` (`Batch76`, `13` ф., `9/9 mut`):** живое чтение `orgScope.ts` + stale race `503` (`pricelistCatalogStorage`, `usePricelistStudioState`, `radiologyPriceSource`).
> - **✅ `452f8107d4` (`Batch79`, `12` ф., `8/8 mut`):** `clinicalPricelistTherapyData:101` `A16.30.032` + `35+` Cyrillic/OCR кодов, комментарии синус-лифта в `tax/constants`, `hygiene` `A16.07.051`, `orthopedicsAutonomyWave41` regex.
> - **Открытые хвосты:** конфликт `DEFAULT_CLINIC_MODE` (`_common.ts:388`/`auth.ts:62` `"one_chair"`: `cashboxAccessGuard.ts:31`/`domainToolGuards.ts:33` vs `dicomRoutes.ts:66`/`agentC1C4Routes.ts:119`); `CashRegisterStudioModal.tsx:205` (`isFreeCheckoutAmountEditable`); `enforcePermissionWhenStaffKnown` (`paymentCreateHandler`, `familyWallet*`, `reportsShared`, `settingsGuards`, `permissionGuards`).
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = 720592d4ef`):**
> - **✅ `720592d4ef` (`Batch70`, `14` ф., `+135/-69`, `9/9 mut KILLED`, `tsc-shared Exit 0`):** выровнены `6` кодов хирургии + OCR + бренды (`clinicalPricelistSurgeryData.ts`), lookahead `A22.07.002` vs `A16.07.020` (`hygieneProphylaxisCatalog.ts`), добавлен `A16.07.059` (`surgicalOperationsCatalog.ts`), `code-health-ast` (`A16.07.011`). *Очередь `B79`: `clinicalPricelistTherapyData:101`, `tax/constants:85-86`, `orthopedicsAutonomyWave41:146`, `hygieneCatalogData:196`/`hygienePresets:15`.*
> - **✅ `38008589d4` (`Batch66`, `15` ф., `+759/-74`, `9/9 mut`):** Day-1 пакеты визита (`clinicalServiceBundles.ts`, `useDiagnosisPackage.ts`, `ChairsideDiagnosisPackageCard.tsx`, `ChairsidePackageServiceList.tsx`, `EmkServicesSection.tsx`) с `«—»` и неблокируемой кнопкой; SSOT **`findCatalogRowByServiceOrCode`** в `invoiceComplianceChecks.ts`; **`order804nCode`** в `planHelpers.ts` под `RLS`. *Очередь `B75`:* `BASE_QUICK_PRICE_SERVICES` (`EmkServicesSection:35-42`), `CHAIRSIDE_EXPRESS_SERVICES` (`completedServicesAggregator:30-80`), `Cashier54FzItemPayload.requiresManualPricing` + `StandaloneClinicalBundlesHost:125-179`, `ChairsidePackageHeader:48-61` `pCTA`.
> - **✅ `20f3f583d8` (`Batch67`, `17` ф., `+780/-68`, `8/8 mut`):** **`loadCanonicalPricelist()`** + пустой `GET /api/pricelist` → `[]` в проде + Empty State «Загрузить типовой прайс» (`PricelistStudioModal`, `PricelistStudioTableView`, `pricelistCatalogStorage.ts`, `usePricelistStudioState.ts`), `radiologyPriceFallback.ts`. *Очередь `B76`:* `orgScope` в `fetchPricelistFromBackend`.
> - **✅ `c50dfc4691` (`Batch69`, `9/9 mut`):** `admin.executivePnl = false` в новом zod-only SSOT `roleRegistry.ts`.
> **Предыдущий срез (`2026-12-30`, `HEAD = 0f31cb579d`):**
> - **✅ `0f31cb579d` (`Batch56`, `25` ф., `+858/-146`, `12/12 mut`):** **`35` финансовых REST-роутов** (cloud KKT, `receiptRoutes`, `v3F1F2`, `lab/orders/:id/pay`, `sberbank*`, `sbp/*` с `requireStaffToken: true`) переведены на `CASHBOX_*_PERMISSION`; дедуплицирован `executiveAccessGuard.ts`; закрыта эскалация `roleMatrixOverrides.unknown` (`permissionChecks.ts:175`). *В работе `Batch71`: `ledgerIntegrityReconciler.ts:420-457` (`invSettlementMismatchRes` `-2X`), `sberbank.test.ts`.*
> - **✅ `a10aa29965` (`Batch62`, `12` ф., `+344/-81`, `10/10 mut`):** исправлены `clinicalPricelistSurgeryData.ts:89,92` (`A16.07.059 → A15.07.004`, `A16.07.017 → A16.07.059`), `order804nCodeValidation.ts:163,176`, `serviceCategoryDetector.ts:69,80`; списание эндо сведено в `endoMaterialsSync.ts` (`generateUuidV7()`, `inventory:reload` + RQ invalidation). *В работе `Batch70`: остатки `clinicalPricelistSurgeryData.ts`, `surgicalExtractionsCatalog:62`, `hygieneProphylaxisCatalog:34-54`, `orthopedicProtocolApplier:113`.*
> - **✅ `00a7cb07f6` (`Batch59`, `21` ф., `+1301/-158`, `106/106 ×2`, `10/10 mut`):** fail-closed ценообразование каталога (`bundleRegistry.ts +145`, `bundleTypes.ts`, `bundlePriceCalculator.ts +114`, `bundlePlanItemsBuilder.ts`), двойной demo-lock (`isDemoShowcaseMode() && isDemoOrganizationId(orgId)`) в `orthoPricelistResolver.ts +117`, регистронезависимый resolve кодов `804н` в `planLedgerSync.ts`, `planApprovedInvoiceService.ts`, `invoiceItemsDbBuilder.ts`, `planItemsValidationBuilder.ts`, `generateInvoiceTransaction.ts`, `invoiceCalculationHelpers.ts`, `alignerRoutes.ts`, `archwireRoutes.ts`, `materialParamsResolver.ts`, `orthoBillingService.ts`. **Открытые хвосты:** `apps/api/src/routes/invoiceRoutes/helpers/invoiceComplianceChecks.ts:56-68,84-94` (`priceId` `===`/`startsWith`/`includes(nameRu)` и `Number(matchingDbPlanItem.price || 0)`), `apps/api/src/routes/odontogram/planHelpers.ts:95-130` (уже разделяет UUID и код через `upper(btrim(...))`).
> - **✅ `2442fe9bf0` (`Batch52`, `10` ф., `+846/-100`, `59/59 ×2`, `8/8 mut`):** `POST /api/clinical-bundles/apply` переведён на SQL-матчинг каталога + двойной demo-lock; `bundleInvoiceExporter.ts` выровнен 1:1 с `Batch40`; дебренд `manipulations804n.ts`.
> - **✅ `abd98dcf65` (`Batch53`):** убраны `0/0n` денежные дефолты в `createDefaultPassportRecord` (`implantQuickPresets.ts`, 10 денежных полей опущены в prod).
> - **✅ `d360033497` (`Batch48`, `31` ф., `9/9 mut`):** новый `loadStoredCanonicalPricelist()` в `pricelistCatalogStorage.ts` + Day-1 `null` цены во всех радио/имплант/эндо мостах (`radiologyPriceFallback`, `radiologyPriceSource`, `implantSafetyEngine`, `implantFinanceBridge` с сохранёнными 3 JSDoc `B54`, `implantLibrary`, `implantClinicalGeometry`, `implantPlanBuilder`, `endoClinicalIntegrationBridge`, `cbctExportEngine`, `cbctReportGenerator`, `cbctTreatmentPlanExport`).
> - **🔴 Внутренние конфликты SSOT Приказа `804н` (`Scout 65f76c3b`):** `hygieneProphylaxisCatalog.ts:34-54` держит `A16.07.020` = «ультразвуком» и не содержит `A22.07.002` (расхождение с `Batch43` API!); конфликт `clinicalSoapMasterCatalog.test.ts:158` vs `order804n.ts:251` (`A16.07.051.001`); `baseline804nStatutorySuite:91` / `baselinePricelistCatalogSuite:95` vs `radiologyCatalog:82` (`A06.07.012` vs `A06.07.003`); `A16.07.004.002` (`18` дрейфов постоянная коронка + `5` постоянная цементировка `A16.07.049` + инверсия `.001/.002` в `protocolsTryInAndTemp:4,13`); `orthoProstheticPresets:134-135` (`id` vs `code804n`); `economyTherapyItems:17` (`3500 ₽` за RVG).
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = 2965c01f0a`):**
> - **✅ `2965c01f0a` (`Batch47`, `18` ф., `+1739/-571`, `9/9 mut`):** закрыты утечки `Batch45` — новый `apps/api/src/security/cashboxAccessGuard.ts` (`148L`) блокирует не-соло врача (`8n`) в `routes/cashbox/*` и `expenses.ts`; `ledgerIntegrityReconciler.ts` переведён на SQL+keyset без unbounded `SELECT *` + exec RBAC в `financialPnl.ts`; `system_admin` без `analytics.pnl`; fail-closed `staffHelpers.ts`.
> - **✅ `f6bce888b3` (`Batch46`, `9` ф., `+952/-213`, `46/46+60/60 ×2`, `10/10 mut`):** в `installationBillingAndOdontogram.ts` и `installationRoute.ts` явно разделены `null` (цена не задана на Дне 1) и `0n` (явно бесплатно); `fetchSurgeryPricelist` / `parseSurgeryPricelistRow` (`surgeryHubApi.ts:177,199`) сохраняют `0 ₽`; цепочка `VisitSurgeryProtocolTab` → `formatInvoiceServices` опускает отсутствующий `priceRub`. **Хвост DDL:** `service_catalog_items.price_kopecks` (`apps/api/src/db/schema/clinical/treatmentPlans/treatmentPlanItemsTable.ts:50-52`) = `bigint NOT NULL DEFAULT 0n` (без отдельного признака `unpriced` на уровне столбца БД).
> - **✅ `700174535f` (`Batch40`, `15` ф., `144/144 ×2`, `10/10 mut`):** честные цены клинических комплексов Дня 1 (`bundlePlanItemsBuilder.ts`, `StudioClinicalBundlesTab.tsx`, `VisitSummarySequentialFlow.tsx`). **Хвост:** `bundleInvoiceExporter.ts:39-44` (`inv-item-${bundle.id}-${item.toothNumber ?? "0"}`, прямой проброс `code804n`/`priceRub`).
> - **✅ `f6add7b72f` (`Batch43`, `20` ф., `96/96 ×2`, `10/10 mut`) — сверка Приказа 804н (`order804n.ts` + `hygieneRegistry.ts` + `surgeryRegistry.ts`):**
>   | Код | Наименование после `Batch43` | Статус в Приказе 804н | Распространение (`apps/` + `packages/`) |
>   |---|---|---|---|
>   | `A22.07.002` | Ультразвуковое удаление наддесневых и поддесневых зубных отложений | Федеральный код (закреплён) | Каноничен для УЗ-скейлинга (`surgeryRegistry` больше не перехватывает) |
>   | `A16.07.020` | Удаление наддесневых и поддесневых зубных отложений (ручной метод) | Федеральный код (закреплён) | `40` ф. |
>   | `A06.07.012` | Радиовизиография (прицельный снимок зуба) | Федеральный код (легитимный RVG) | `15` ф. |
>   | `A16.07.051.001` | Воздушно-абразивная обработка зубов (Air-Flow) | Локальное расширение `.001` (не закреплено федерально) | `20` ф. |
>   | `A16.07.004.002` | Изготовление и фиксация временной провизорной коронки | Локальное расширение `.002` (не закреплено федерально) | `48` ф. |
>   | `A16.07.017` | Оперативные вмешательства хирургического контура (проверять контекст) | Проверить при сверке (`7` ф.) | `7` ф. |
> - **✅ `f74319b59c` (`Batch42`):** `404`-only fallback и строгий `createdCount` в `onboardingStore.ts`.
>
> **Предыдущий срез синхронизации `2026-12-29 22:18Z` (`HEAD = d7f513ded5`):**
> - **✅ `d7f513ded5` (`Batch33`, `21` ф., `+1182/-258`, `101/101 + 33/33 ×2`, `10/10 mut`):** **`ROT-SURG-DAY1-PRICES` осн. часть закрыта** — `POST /api/surgery/protocols` сохраняет протокол с `0` счетов на Дне 1 без прайса, `overridePriceKopecks` вкл. `0n`, `unresolvedServices`, раздельный `_demoCatalogCache`/`_prodCatalogCache`. **Хвосты (`Batch46`):** `surgeryHubApi.ts:183` (теряет явный `0 ₽`), `installationBillingAndOdontogram.ts:114` (`0n` счёт на Дне 1), `VisitSurgeryProtocolTab.tsx:140` (`?? 0`).
> - **🔴 `Batch45` (`7082c489` → `Batch47`):** `GET /api/finance/reconciliation/integrity` (`financialPnl.ts:620-628`) открыт на `analytics.read` + unbounded `SELECT * FROM cash_operations` (`ledgerIntegrityReconciler.ts:199-211`); `ROLE_PERMISSIONS.doctor` (`permissionMatrix.ts:192-212`) выдаёт `finance.write` безусловно (`0` `isSoloDoctor` гардов в `routes/cashbox/`).
> - **✅ `0cb698353b` (`Batch34`, `18` ф., `+796/-1034`, `123/123+117/117 ×2`, `7/7 mut`):** **`ROT-PRICELIST-SSOT-DRIFT` осн. часть закрыта** — `33` API vs `31` Web объединены в **`34` канонические услуги `@dental/shared` SSOT** (`packages/shared/src/pricelist/baselinePricelistCatalog.ts`, `648L`), устранены все дубли ID/кода в `50` канонических пресетах (`presets/index.ts:37,67-68`). **Открытые хвосты `Batch34`:** `order804n.ts:241,313` vs `prostheticsFixedCatalog.ts:39-40` (`.004.002` цирконий vs временная коронка), `hygieneRegistry.ts:20,29` (`A16.07.020` / `A16.07.051.001`), `demoPlanItemsSeeder.ts:145` (`A06.07.012`), `clinicalSoapTemplatesSync.test.ts` (`/Air-Flow.*глицин.*эритритол/i`), `therapyPresets.ts:258-262` (`A16.07.002.005` IV класс vs клиновидный дефект V класс).
> - **✅ `6649db3086` (`Batch30`, `6` ф., `65/65 ×2`, `8/8 mut`):** `useSettingsPricesLogic.ts:426-429,454` (`404`-only fallback, `0` client `31 POST` loop и зелёного тоста на `503`, `0` фейкового `: 30`), `catalogSyncHelper` (`0` `synced-${Math.random()}`). **Хвосты `Batch30`:** `apps/web/src/store/onboardingStore.ts:293-336` (fallback на `503/403/500`, `selectedServiceCodes.length`, `"успешно загружен"`), `useSettingsPricesLogic.ts` (`699L` — кандидат `/decomposer`).
> - **✅ `8c35109495` (`Batch38`):** `FinanceShiftChannelsStrip.tsx:106` (`font-mono` → `font-sans tabular-nums`, снят визуально двойной пробел `"138  платежей"`).
> - **✅ `f954b0633b` (`Batch24`):** синхронизация/проверка `OneC` test sync (`141/141 ×2`, `12/12 mut`).
>
> **Предыдущий срез синхронизации `2026-12-29 20:18Z` (`HEAD = c178900ea1`):**
> - **✅ `d7ee8a825a` (`Batch20`):** `StudioClinicalBundlesTab.tsx` / `bundleRegistry.ts` (`stripBundleTitlePrefix`); хвост: Day-1 цены в `StudioClinicalBundlesTab.tsx:299,324`.
> - **✅ `2ef7c116ca` (`Batch23`, `13` ф., `8/8 mut`):** русские транспортные ошибки `v3F1F2FiscalAndFleetRoutes.ts` (`batch23FiscalRussianErrors6G.test.ts`), org-safe `clinicId` ветки в `useConsumablesBatchWriteoff.ts`, дебренд `safetyEvaluation/` + `PatientEmergencyIntakeCard.tsx`.
> - **✅ `c5c38617d8` (`R4`, `21` ф., `ACCEPT 9.7/10` | `Текст 9.6/10`):** `Billing1CExportModal.tsx`, `FinanceTaxDeductionCard.tsx`, `OneCExportItemsTable.tsx`, `useOneCExportModalState.ts`, `FinanceToolbarMenu.tsx` (миноры: `"138  платежей"`, `Прием→Приём` в 1С).
> - **✅ `9a109cafae` (`Batch22`, `12` ф., `87/87 ×2`, `8/8 mut`):** demo-gate справочных цен в `surgeryCatalogData.ts` (`getAnkylosSurgerySpec`, `getSurgeryImplantSystems`, `calculateSurgeryFinancials` → `0/0n` в проде, `brandName` Класс A сохранён), комментарий `31 canonical service` (`apps/web/src/components/catalog/pricelist/presets/index.ts:75-76`).
> - **🔴 `ROT-SURG-DAY1-PRICES` (P0 финансового леджера!):** `apps/web/src/components/surgery/surgeryHubApi.ts:487-506` + `apps/api/src/routes/surgery/index.ts:182-265` **пишут хардкод-цены в прод `patient_invoices`/`treatment_items`**; `dispatchSurgicalServicesToInvoice` (`billing:add-services-to-invoice`); `SurgeryHubNavigation.tsx:54` / `SurgeryHubFooter.tsx:40,57` (риск `0 ₽` без `null`/`«—»`); `implantCatalogData.ts` (`defaultKitPriceKopecks`); `radiologyPriceFallback.ts` (`?? 2000000`); `QuickCreatePresets.tsx`.
> - **🔴 `ROT-PRICELIST-SSOT-DRIFT`:** `33` API vs `31` Web (`28` общих `PRICE_DIFFS: []`; `5` API-only: `A16.07.091`, `A16.07.001.001`, `A16.07.053` [конфликт `baselinePricelistCatalogSuite.test.ts:39` vs `baseline804nStatutorySuite.test.ts:48-53`], `A16.07.003.001` vs `A16.07.003`, `A06.07.003` vs `A06.07.012`; `3` Web-only incl. `A16.07.008.001`); старое `"30"` в `pricelistSeedAndReprice.ts:27` и `useSettingsPricesLogic.ts:421` (`Batch30` вместе с `catalogSyncHelper.ts:213-230` `503` → `31` POST + `synced-${Math.random()}` + зелёный тост); **скрытые дубли в `CANONICAL_SERVICE_PRESETS`**: `A16.07.006.004` (`orthoProstheticPresets.ts:106-141`: `26 000 ₽` vs `4 500 ₽`!) и `A16.07.051.001` (`hygienePresets.ts:13-44`: `6 500 ₽` vs `3 800 ₽`).
>
> **Предыдущий срез синхронизации `2026-12-29 19:41Z` (`HEAD = da0bf17d77`):**
> - **✅ `cc96b2a667` (`Batch13`):** русские транспортные ошибки `paymentFiscalSagaService.ts` (`paymentFiscalSagaRussianErrors.test.ts`), org-проверенный `clinicId` ветки в `quickWriteoffSurgery` (`writeOffBatchDeduction.ts`, `visitConsumablesRoutes.ts`, `surgeryWriteoffService.ts`).
> - **✅ `ee29313814` (`Batch19`):** demo-gate fallback цен в `generateWarrantyPassportRecord` + строгий `resolveOptionalKopecks` (`implantQuickPresets.ts:714,815,820`), сохранён Класс A `brandName` (`implantCatalogData.ts`), зафиксирован дрейф прайса **`statutoryCatalogs/pricelist.ts = 33` уник. кода vs `sampleData/priceList.ts = 6` уник. кодов / `7` позиций**.
> - **✅ `bcf2b9c2fb` (`Batch14`):** `checkoutFiscalFeedback.css` / `list-redesign.css` / `cards-chips.css` подчищены далее в **`da0bf17d77` (`Batch18`)**; скрыт фейковый `+7800` (`BookingSlotsErrorFallback.tsx`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 53503f2cf8`, Batch 11: `53503f2cf8` + Batch 10):**
> - **✅ `53503f2cf8` (`showKopecks` паритет, прямой `calculatedTotalKopecks`, ДМС, `doctorShiftCore`):**
>   * **`showKopecks` паритет + прямой `calculatedTotalKopecks` без float round-trip:** `Billing1CExportModal.tsx`, `OneCExportHeader.tsx` (`<DenteMoney kopecks={calculatedTotalKopecks} showKopecks />`, подтверждено в `docs/proofs/tour-finance-bot-cbct-r1/summary.json`: `hasSubtitleParity: true`, `854 600,00 ₽`!), `OneCExportItemsTable.tsx`, `useOneCExportModalState.ts`, `RefundSummaryCalculationPanel.tsx`, `RefundModalFooter.tsx`, `DoctorPayoutHistoryList.tsx`, `DoctorShiftDetailSheet.tsx` (`oneCExport.test.tsx`, `RefundServiceModalIntegration.test.ts`, `DoctorPayoutMobileWallet.test.ts`).
>   * **`dmsClaimsRegistryHelpers.ts`:** убран fallback `orgRow?.website` в поле `phone` (`clinicRow?.phone?.trim() || "Не указан"`), добавлен батч-запрос `patients` и `users` через **`inArray(...)`** + `.limit(ids.length)` (без N+1).
>   * **`packages/shared/src/doctor-portal/shiftEngine/doctorShiftCore.ts`:** очищена обработка `0` копеек (`doctorShiftRealityAndPurity.test.tsx`).
> - **🟡 Открытые остатки:** `apps/web/src/components/finance/__tests__/cashierSSOTSuite.test.tsx` (**`14/18`**, `4` устаревших ассерта в HEAD: `#3`, `#11`, `#13`, `#15`), `W18FiscalArmorWorkspace.tsx` (`860L` на диске / `908L` в отчёте — кандидат `/decomposer`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 2da1607bd0`, Batch 10: `49657c08fe` + `55f80a2039` + `743b2c0786` + `b1f49443f6` + `ca40026d48` + `ffc0a91cc7` + `2da1607bd0`):**
> - **✅ `|| "A16.07.001/002" = 0` прод-хитов во всём монорепо** (`49657c08fe` + `743b2c0786` + `ca40026d48`): вычищены `9` фолбэков в `visit`, `partialRefundEngine.ts` (без `[A16.07.002]`) и последние `5` в api/shared (`DMS 400` XML guard `MISSING_DMS_SERVICE_CODE`, снос `CATEGORY_CODE_FALLBACK` и `STATUTORY_CATEGORY_CODES_MAP`).
> - **✅ `55f80a2039` + `ffc0a91cc7`:** `OneCExportItemsTable.tsx` + **6 первичных таблиц** переведены на `showKopecks` (`AcquiringGatewayControlPanel`, `W18FiscalArmorWorkspace`, `InstallmentsScheduleTable`, `CashReceiptA4Document`, `CashReceiptModalFooter`, `DoctorShiftDetailSheet` + `accountingShowKopecks.test.tsx`); `EmkServicesSection.tsx` `.011` (`emkServicesSection.test.tsx`).
> - **✅ `ca40026d48` + `2da1607bd0`:** **`escapeHtml` на весь расчётный листок врача** (`packages/shared/src/finance/payrollModules/doctorNetSalaryBridge.ts` — `renderVisitsSectionHtml`, `renderLabOrdersSectionHtml`, `renderCategoryRowsHtml` и шапка; прежний хвост `renderLabOrdersSectionHtml` закрыт в `2da1607bd0`!), ДМС пол `"М"`/`"Кресло 1"` убраны.
> - **🟡 Открыто:** **`OneCExportHeader.tsx`** (`Итого: 854 600 ₽` vs `OneCExportItemsTable.tsx` `854 600,00 ₽` — `docs/proofs/tour-finance-bot-cbct-r1/summary.json`, отдано `8cce464d`), `RefundSummaryCalculationPanel.tsx:41-61` & `DoctorPayoutHistoryList.tsx:66` (`showKopecks`), `W18FiscalArmorWorkspace.tsx` (`860L` на диске / `908L` в отчёте — кандидат `/decomposer`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 733a39daaf`, Batch 9: `b76ae1869b` + `13b02412ea` + `47187a5c14` + `2005eec6cc` + `84d782d4db` + `7feca7e62d` + `733a39daaf`):**
> - **✅ `Day-1 Cashbox & PricelistStudio r5 ACCEPT 9.7/10 UI, 9.7/10 Copy` (`14790989` / `733a39daaf`):** фикс remount-сброса глобальной кассы (`orchestratorShared.tsx`, `7feca7e62d`), единый моб. CTA и expired offline lease (`84d782d4db`), `pricelistStudio.css:346-349`, `A16.07.049` `несъёмных` (+ live PG18 demo row), `Детский комплекс 4 200 ₽`, `Плательщик: Пациент`, `SlidersHorizontal` + fade (`docs/proofs/day1-ux-wave-r5/`, `0` ошибок!).
> - **✅ `b76ae1869b` + `13b02412ea` (804н SSOT):** выровнены `003`/`031`/`032`/`033`/`082`/`.010-.012`, `order804nCodeValidation.ts`, мост `.005` + guard `.004`, `pricelistScannerRealWorldBenchmark 12/12 ×2 PASS`.
> - **✅ `47187a5c14` + `2005eec6cc` (ЗП `specId = ""` parity):** `payrollCalculationsHandler.ts`, `payrollSettlementHandlers.ts`, `doctorMyEarningsHandler.ts`, `doctorProfitabilityCalculator.ts`, `summaryReceiptEnricher.ts` (снос `A16.07.002.001`). **Открыто:** `M5/M6 SURVIVED` (`doctorServiceCostHelper.ts:146`, `payrollTypesAndQueries.ts:528-547`), `doctorPayrollCalculator.ts:57-62` (локальный `new Date().getFullYear()`), `5` фолбэков `A16.07.002/001` (`billingInvoiceSlice.ts:196`, `VisitBillingModals.tsx:164`, `VisitServiceBillingWidget.tsx:84,145`, `collectWorkflowEstimateItems.ts:20`, `visitCompletionServicesAssembler.ts:41` — в работе `3a078cf3`), `pricelistCatalogPresets.ts:294-295` (`"Имплантат под ключ"`), `baseline804nStatutorySuite.test.ts:52` (`"несъемной"`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `7a1a1fe36b` + `4ee938317f` + `adbc3f6d1a` + `79999bd408`):**
> - **✅ `4ee938317f`:** nullable `finance.fiscal.ofd_provider` (`defaultValue: null`, разворот `ZodNullable` в `<DenteSelect>`).
> - **✅ `7a1a1fe36b` + `79999bd408`:** унифицированы последние `5` `MAX_SAFE_RUB_ABS`; добавлен **`ExecutiveTopDoctorItem.rebookingPercent`** (`executiveDoctorsQuery.ts:475,508`, `payrollTypesAndQueries.ts`).
> - **🟡 `adbc3f6d1a` + `day1-ux-wave-r2`:** **`Cash/Pricelist REJECT 6.5/10`** (в работе `8984e748`; `coldMobilePricelist.foundButton: false`, `04_pricelist_studio_mobile_*` `pCTA: 2`). **Открыто:** `apps/api/src/services/reports/managerReports/financialExecutiveReports.ts:441` (`|| "Врач-стоматолог"`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 8aa72932a5`, Batch 7: `8aa72932a5` + `1551d94293` + `ea7d79606e` + `8ebad7b3fb` + `93532eb647` + Batch 6 + Batch 5):**
> - **✅ `8aa72932a5` (`19` ф., `HEAD`):** **`ofdProvider: null` сквозной** (убран дефолт `platforma_ofd` в `clinicFiscalQueries.ts`, `clinicProfileRoutes.ts`, `FiscalAgentSettings.tsx`, `fiscalApiService.ts`, `useClinicFiscalSettings.ts` + `wave15CoreContractsAndFiscalFixer.test.ts`, `TaxationAndFiscalizationCard.test.tsx`).
> - **✅ `93532eb647` + `ea7d79606e`:** проводка `bonus_transactions.created_by_id` (`11/11` в `cashbox`/`loyalty`/`abonement` + `loyaltyLedgerRoutes.ts`/`loyaltyReferralRoutes.ts`), проверка `referral` пациента до `PUBLIC_ORIGIN`.
> - **✅ `8ebad7b3fb` + `1551d94293`:** экспорт `MAX_SAFE_RUB_ABS = 90_071_992_547_409` (`packages/shared/src/money.ts:193`), унификация `formatRubles`/`MAX_SAFE_RUB_ABS` (`triageCostCalculator.ts`, `cashFlowModalModules/types.ts`, `finance/one-c/types.ts`, `pricingFormatters.ts`, `MobileDocumentItemCard`, `MobileDocumentPreviewSheet`), `treatmentPipelineDecomposition.test.tsx` переведён с `vitest`.
> - **✅ `93477db098` (`a900b4f8`, `vision-scout-money`):** унифицированы `8` денежных форматтеров (`planMessagePresenter.ts`, `MobileDocumentItemCard.tsx`, `MobileDocumentPreviewSheet.tsx`, `finance/one-c/types.ts`, `pricingFormatters.ts`, `analyticsDoctorMetricTypes.ts`, `coordinator/pipeline/types.ts`, `telephonyCallSessionEngine.ts`).
> - **✅ `d4a7a33e43` (`9b61180d`, `ssot-calendar-implants-ws`):** фикс billing race в `apps/cloud-relay/src/routes/geminiLiveProxy.ts` (`sealedVpsRedTeamRegression.test.ts`), `installmentScheduleEngine.ts`, `installmentsEngine.ts`, `treatmentBudgetEngine.ts`, `StudioClinicalBundlesTab.tsx`, `bookingPolicyAndPatientState6G.test.tsx`.
> - **✅ `c1239ce9ec` (`layer0-finance-miniapp`) + `c038bc4abc` (`origin-whitelabel-loyalty`) + `e02ff04109` (`prod-rot-7`):** nullable `default_doctor_commission_percent` + JSONB `null` (`financeCashbox.ts`, `clinicSettingsEngine.ts`, `SettingsRegistryFieldList.tsx`), снят дефолт `30%` в `unitEconomicsMaterializer.ts`, фейк-контакты `refundAndCorrectionEngine.ts`/`useDmsStudioState.ts`, клон округления `PatientShowcaseStudio.tsx`, join `staffName` в `loyaltyLedgerRoutes.ts`/`referralRewardsEngine.ts`.
> - **Открытые хвосты (`2026-12-29`):** `apps/api/src/lib/moneyBigint.ts:143-173` (`serializeBigIntsForFastifyPayload` → `unknown`); `day1-ux-wave-r2` (`docs/proofs/day1-ux-wave-r2/03_cashbox_pc_dark_1440x900.png` = `11 979 B < 20 KB` — переснять + mobile `r2`!).
> - **✅ Batch 5 (`HEAD = c435e18f2a`: `70c94a3690` + `950be1516e` + `c72fde3aa1` + Batch 4):**
> - **✅ `70c94a3690`:** усилен 4-векторный Shift XSS (`doctorShiftStatementHtml.test.ts`, `shiftPrintStatements.test.ts`) и починен `payrollBatchCloseParity.test.ts`.
> - **✅ `950be1516e`:** `cashierFullName` очищен до Layer-0 `""` в `@dental/shared/fiscal` (`fiscalValidation.ts`, `receiptTotalsValidation.ts`, `validation.test.ts`).
> - **✅ `c72fde3aa1`:** честные авторы лояльности (`loyaltyStudioActions.ts`, `useLoyaltyStudioState.ts`, `loyaltyCatalogData.ts`, `loyaltySSOTSuite.test.tsx`).
> - **✅ `Scout-Wave4`:** `apps/web/src/FinanceLedger.tsx:67,69` (`payment.invoiceId`) — типы сошлись (`WEB_TSC_TOTAL_ERRORS = 0`).
> - **Открытые хвосты (`2026-12-29`):** `packages/shared/src/billing/billingTypes.ts:110` (`cashierFullName` `.optional().default("")` vs обязательный `string` в `CashRegisterCheckoutPayload:41`). *(Закрыты в `e02ff04109`/`c038bc4abc`: `unitEconomicsMaterializer`, `refundAndCorrectionEngine`, `useDmsStudioState`, `PatientShowcaseStudio`, `loyaltyLedgerRoutes` `staffName`!)*
> - **✅ `ce76e653cc` (ЗП IDENT / ТК РФ):** в `packages/shared/src/finance/payrollModules/doctorPayrollCalculator.ts:125` и `payrollTypes.ts:103` возвращается `priorDebtCarryOverKop`; в `apps/web/src/tests/doctorPayrollStornoAndRent.test.ts` проверены **оба** честных контракта — штатный `employee` (НДФЛ 13% `32 500` + потолок 20% ТК РФ ст. 137/138 `43 500`, перенос `6 500`, к выплате **`174 000`**) и `self_employed` (`0` НДФЛ, без потолка, к выплате **`200 000`**).
> - **✅ `c0e786028d` + `6eaba5ad9c` (Касса, бренд и Прейскурант mobile):** убрана `"Стоматология ДЕНТЕ Премиум"` в `FinanceModalsHost.tsx:174` и `FinancePatientModalsSubhost.tsx:76` (`resolveClinicDisplayName`), `cashierFullName` без `"Врач-стоматолог / Кассир"`; обновлены `CashRegisterStudioModal.tsx`, `cashRegisterCatalogData.ts`, `CashRegister*`; в `PricelistStudioHeader.tsx:105-116` мобильная кнопка создания услуги оставлена видимой (`max-sm:w-11 max-sm:min-w-[44px] shrink-0`, *требует 4-State проверки `.pricelist-header-actions` на `390×844`!*).
> - **✅ `dd43ede2e8` (Лояльность и депозиты):** переведены на `clinicTimezone` и `money.ts` (`LoyaltyStudioModal.tsx`, `loyaltyStudioActions.ts`, `useLoyaltyStudioState.ts`, `MobilePatientFinanceTab.tsx`, `DepositOperationsHistoryPanel.tsx`, `QuickDepositOperationsPanel.tsx`, `loyaltySSOTSuite.test.tsx`, `patientFinanceDepositCards.test.tsx`). **`[ПРОВЕРЕНО: ЧИСТО]`:** `DentePrintHeader.tsx` и `ru-RU/print.ts:39`.
> - **Открытые хвосты:** `apps/web/src/components/loyalty/loyaltyStudioActions.ts:298` (`staffNameRu: "Администратор / Касса"`); `apps/web/src/components/shift/__tests__/doctorShiftStatementHtml.test.ts:309`; `7730b0c0` проверяет остатки (`"Кассир-администратор"` в `packages/shared/src/fiscal/fiscalValidation/` — `0` хитов в прод-коде, только негатив-тест `validation.test.ts:102`).
>
> **Предыдущий срез (`HEAD = 16f39c65ab`, Batch 3):**
> - **✅ `f52338bb17` (`PkgC`, `27` ф., `+1408/-484`):** убраны фантомные цены/ИНН/бренды, строгий парсинг чеков и CSV, `clinicTimezone` (`usePricelistStudioState`, `PricelistStudioTableView`, `pricelistCatalogTypes`, `CashReceiptPrintModal`, `CashReceiptA4Document`, `useCashReceiptPrintState`, `familyBillingPrint`, `fiscalReceiptGenerator`, `receiptItemMapper`, `ReceiptPrint*`, `CashShiftJournalView`, `CashShiftRevenueAndCashPanel`, `renderDoctorShiftStatementHtml`, `renderEncashmentStatementHtml`, `ShiftZReportPreview`, `doctorPayslip*`, **`ROT-037` в `DentalLabStudioModal` закрыт**, `pkgCPrintsFinancePhantoms6G.test.ts`).
> - **✅ `85b0cb44cd` (`6` ф., `+646/-105`):** лояльность/депозиты переведены на `clinicTimezone` и копейки (`loyaltyCatalogData.ts`, `useDepositOperations.ts`, `familyBalanceAndLoyaltyInquisition.test.ts`, `useDepositOperations.test.ts`).
> - **✅ `28c3d946e3` (`19` ф.):** `sberbankAndScheduleCases.test.ts`, `expenses.test.ts`, `settingsGuards.ts` nil-UUID; **`c239ea05d6`:** сняты `x-organization-id` схемы в `apps/api/src/routes/fiscal/receiptRoutes/index.ts`.
> - **Открытые хвосты:** `apps/web/src/tests/doctorPayrollStornoAndRent.test.ts:287-288` (`priorDebtCarryOverKop: 50000`, `:269` `"043/у-70"`, `:289` `"ООО «Денте»"`, ТК РФ ст. 137/138 + НДФЛ 13% vs `self_employed`); `apps/web/src/components/shift/__tests__/doctorShiftStatementHtml.test.ts:309`.
>
> **Срез синхронизации `2026-12-28` (`55dbf69d` + `2aad203c0d` + `4f7f5393c0` + `347dcf010d`):**
> - **✅ `55dbf69d` (`GET /api/v1/payroll/calculations`):** восстановлены `commissionPercent: number | null` и `commissionRateConfigured: boolean` (`0%` → `0 / true`, не настроено → `null / false`, `0` хардкода `25%/30%`) в single `summary` и `doctorSummaries`; `wave08YPayrollUiAndTz6G 3/3 ×2`, `payrollCalculationsRealDb 5/5`, `M2 KILLED`.
> - **✅ `2aad203c0d` (`4f92ad53`, закрытие хвостов Batch 2):** удалён мёртвый `UPDATE status='expired'` перед `throw 409` в `abonementPurchaseAndRedeemService.ts:183-191` (`updateCalls === 0`, просрочка считается через `isExpiredInClinicTimeZone`), закрыт **pre-write `400/404` poisoning `idempotency_keys`** в `financialArmorRoutes` (4 мут.), `fraudAuditRoutes` и `planPriceFreezeRoutes` (6 точек, 2 POST, replay тем же `Idempotency-Key` проверен `6/6 ×2`, `4/4` мут. `KILLED`, `check-backend-rot = 0 / 3962 ф.`).
> - **✅ `4f7f5393c0` (`TenantMutationRollback Batch 2`, `12` ф., `218/218 PASS`, `5/5 ×2` PG18, `2/2` мут. `KILLED`):** гарантирован rollback и `idempotency_keys = 0` / `onTenantTxCommit = 0` для `POST /api/corporate-contracts` (закрыта сирота договора при `404`), `POST /api/loyalty/abonements/*` (закрыт коммит `status='expired'` до `409`), `family/topup|pay` (убрана утечка `err.message` на `500`), `bankStatements`, `clearing/*`, `acquiring-reconcile`, `certificates/issue`, `price-freeze|discount-mode`, `fraud-audit/scan`, `clinical/implants/installations` (`currencyRoutes.ts = [ПРОВЕРЕНО: ЧИСТО]`). *Найдено:* `concurrencyRaceCondition.test.ts:278` (`23001 RESTRICT FK payment_fiscal_line_allocations`).
> - **`347dcf010d`:** `pricelist.ts` и `web`-пресеты выровнены по официальной номенклатуре `804н` (`zdravmedinform.ru` / `prodoctorov.ru`: **`A16.07.051`** «Профессиональная гигиена полости рта и зубов», **`A22.07.002`** «Ультразвуковое удаление наддесневых и поддесневых зубных отложений», **`A16.07.053`** «Снятие несъемной ортопедической конструкции», **`A16.07.055`** «Синус-лифтинг (костная пластика, остеопластика)», `A16.07.030.003` `2 000 ₽`, `A16.07.006.004` `26 000 ₽`, `A06.07.003`, `api-804n 6/6`, `web-pricelist 20/20`, `copy-slop 0/0`). *Архив находки до фикса:* ранее `apps/api/src/services/clinical/statutoryCatalogs/pricelist.ts` содержал **`33` уникальные услуги**, а `Web` — **`31`**, с инверсией по `A16.07.053`/`055`/`051`. Дальнейший шаг — единый SSOT каталога в `@dental/shared`.
> *Ранее (`HEAD = 6a65d074fb`):*
> - **`65b94f565e` (`ACCEPT 9.6/9.6/9.6`, `warehouse-storno-invoices` R5):** P0-фикс `apps/web/src/lib/query/useInvoicesQuery.ts`, мобильный/ПК блок открытых счетов `PatientOpenInvoicesCard.tsx` (`407L`), human-money форматирование (`formatKopecksHumanRu`) и `1` вычет/единый баланс без дублей.
> - **`8c5bfa2ff7` (`GET /api/invoices`):** `apps/api/src/routes/invoiceRoutes/handlers/listInvoicesHandler.ts:207-247,333-336` отдаёт каноничный `lineItems` (legacy-алиас `items` сохранён для обратной совместимости) и валидирует `item.quantity` через `parseStrictFiniteNumber` (неположительное/повреждённое количество → HTTP `500 DataIntegrityError` вместо тихого `0`).
> - **`thermalReceiptPrinter.ts` (в работе `--only`):** отклоняет `NaN`/отрицательный `totalRub` (чек возврата) и не генерирует фейковые `fiscalSign: "0000000000"` / `fiscalDocNum: "0"` для гарантийного чека `0 ₽`.
> *Ранее `2026-12-27 (Wave 3, HEAD = 00f41f7d16 → a9b0f39be8)`:* **`00f41f7d16`** (`wire-bank-pnl` R2 `ACCEPT 9.7/10`, `BankStatements` CP1251, `PnlExpensesJournal` `formatDateRu` + `44px`, `-7 ZERO_UI`, `multi 230→228`, `DELETE /api/expenses/:id { id }`, `PnlActionFooter` privacy); **`fd0dbf0517`** (`hamiltonAllocator` `Object.hasOwn` guard). **Slot #6:** `quickExpenseAndManagerialPnlInquisition.test.ts #4` (UUID мок под `expenseRecordSchema`) и `waveF1` (`PnlActionFooter` privacy/export) — `PASS ×2`.
> *Ранее (`Wave 2, HEAD = 63b015aa4e`):*
> - **✅ `4a9d971bed` (`24` ф., `+999/-561`):** **`14/14` `mapVatRateTo*` → SSOT**, устранены **`3` RF acquiring `vat12` HTTP 400 бага**, Stripe strict `Amount` (`2 → 0`), **`API_TSC_OK`**. **✅ `3596fc8f44`:** `slashed-zero` фикс баланса.
> - **🔴 Открыто:** `packages/shared/src/finance/hamiltonAllocator.ts:242-244` (`normalizeHamiltonVatRate` возвращает `VAT_RATE_ALIAS_MAP[rate]` без `Object.hasOwn`); противоречие **`web_font_mono_money_slashed_zero=206/95`** (`GEMINI.md` Мандат 10 + `frontendUiInquisition.test.tsx:601` `font-mono` vs `apps/web/src/styles/checkoutStyles/checkoutLayout.css:103-108` `var(--font-sans)`).
> *Ранее (`21:18`, `HEAD = d6b246a825`, `2e066974ac`, `0d03eaa55c`, `c157e7ac1e`, `f697a0f59f`; архив разделов 7–10, 12–16 в [`.agents/_archive/BILLING_AND_FINANCE_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/BILLING_AND_FINANCE_ARCHIVE.md), `708→308L`):*
> - **✅ `draft` исключён из прошлого долга (`2e066974ac`):** `apps/web/src/components/cashbox/studioModules/useCashRegisterStudioState.ts:106` считает прошлым долгом только `issued`/`partially_paid` (исключая черновики `draft`). **✅ `check:doors --strict = 0` (`2e066974ac`):** `AccountingPeriodsModal.tsx` смонтирован в `FinanceToolbarMenu.tsx`.
> - **✅ Отчёт `bd911261` (коммитится L1 `--only`):** `shiftReconciliationHelpers.ts` fallback `noteNumber` → `formatShortEntityCode`. *Хвост:* `buildHttpResponseError` теряет строковый `payload.error` (`INVALID_TAX_PROFILE_WINDOW`, `FiscalTaxProfilesSection.tsx:214` — передано P1-воркеру).
> - **📊 Дайджест `muse-ember` (`CRITIQUE.md` батчи 10–43):** закрыты **`D-19`** (`useDoctorShiftCloseModalLogic.ts:145,159-161` коп.) и **`D-20`** (`chairCostMarginCalculator.ts:333` коп.); частично открыт **`D-11`** (`tbankEacqAdapter.ts:461,575` `?? 0n`); открыт **`D-02`** (двойная цена `numeric`+`bigint`); **`*Rub`-арифметика**: `88 → 70 → 58` хитов / `36` файлов (слепое пятно `float-money-division`) + алиасы `kopecksToRub` (`1070`) / `rubToKopecks` (`280`) vs SSOT `kopecksToRubles`.
> *Ранее (`20:35`):*
> - **✅ Убран фантомный фолбэк `25%` ЗП (`0d03eaa55c`):** `resolveConfiguredDoctorCommissionPercent` восстановлен в `payrollCatalogData.ts` (`0%` сохраняется, не задано → `null`/`0 ₽`); выжжены `25%` / `?? 25` в `canonicalPayrollAdapter.ts:132` (`state: "rate_missing"`, `doctorsWithoutRate: 1`), `doctorPayrollModalUtils.ts:109,182,212` (CSV `"Не задана"` вместо `"null%"`), `PayrollSummaryTable.tsx:97`, `DoctorWalletBalanceHeader.tsx:121` (баннер `role="status"`) и `DoctorPayrollStudioModal.tsx:174` (плюс фикс `specialtyTitleRu: d.name → d.specialty`); `zeroCommissionNoPhantom25.test.ts` **`3/3 ×2 PASS`**.
> - **✅ Честный `paymentAddress` во всех 7 облачных ККТ (`c157e7ac1e`):** `cloudKktFactory.ts` заполняет `paymentAddress` из `organizations.website || clinics.address || organizations.legalAddress || undefined` в 5 недостававших ветках (`komtet_kassa`, `modul_kassa`, `ofd_ru_ferma`, `orange_data`, `evotor_cloud`; `0` фейковых адресов, `cloudKkt1cEdo6G.test.ts 9/9 ×2`).
> - **Пакетная ЗП IDENT (`9bb6dc645a`, `#819`):** `payrollDatasetAssembly.ts` + `payrollDatasetBatchQuery.ts` (вместо N+1; fail-closed `PAYROLL_BATCH_HARD_CAP = 50_000` → `422 PayrollDatasetTooLarge`, `uniqueDoctorIds`, `16/16 ×2` серийно) с сохранением `salaryPriceKop × qty`, 3 моделей скидки, `priorDebtCarryOverKop` и `LEFT JOIN visits`.
> - **Эквайринг KZ (`e8b01b4ab9`, `#789`):** `KaspiPayAdapter` отклоняет не-`KZT` (`400 ACQUIRING_CURRENCY_UNSUPPORTED`) до HTTP-вызова.
> - **Эквайринг `0` `"receipt@clinic.local"` (`83e6f59fe7`):** все 4 адаптера (`alfaBank`, `tbankEacq`, `tochkaBank`, `yookassaV3`) теперь возвращают `400 ACQUIRING_FISCAL_INVARIANT_ERROR` при отсутствии контакта пациента для чека вместо подстановки фейкового ящика.
> - **Нейтральные номера новых договоров (`cab5639927`):** `resolveContractNumberPrefix` / `formatNeutralContractNumber` убрали зашитый `"ДЕНТЕ-"`.
> - **Срез `2026-12-27 (16:20)` (`83dc6e08` W9+W10 + `5a0406dd` W8 + `52039f52` W11):**
> - **P0 ЗП IDENT (`salaryPriceKop × qty`):** в `apps/api/src/routes/payrollModules/payrollLabAllocation.ts:173-187` единичная `salaryPriceKopecks` теперь умножается на `t.quantity` (`multiplyKopecksFractional`) — устранено 4× занижение базы ЗП врача на 4-канальных молярах (`840 ₽ → 3 360 ₽` при `30%`, `doctorPayroll.test.ts 15/15 ×2`!).
> - **Эндодонтическое кодирование (`perCanal` vs `perTooth`, `zdravmedinform.ru`):** база 1 канала = `A16.07.030.001` (мехобработка, `quantity = canalCount`, `3 500 ₽`) + `A16.07.008.002` (обтурация гуттаперчей, `quantity = canalCount`, `4 000 ₽ shared / 3 000 ₽ web`); `A16.07.030.003` = Ca(OH)2, `A16.07.008.003` = закрытие перфорации, `A16.07.091` = снятие временной пломбы, `A16.07.011` = периостотомия (не `.017`!). Микроскоп и коффердам переведены на локальные `CLINIC.MICROSCOPE` и `CLINIC.COFFERDAM`. Несуществующие `.030.004`/`.008.004` вычищены (в т.ч. 2FP `git rm endoFourCanal*BomSeed.ts`).
> - **Политика имени кассира (тег 1021) + `8/8` облачных ККТ fail-closed (`5a0406dd` W9 + `52039f52` W12):** `0` `"Кассир-администратор"` / `"Кассир / Администратор"` / `"Кассир"` в прод-коде `apps/api/src` (проверено по диску; `mcpFiscalHandlers.ts` также очищен — остался лишь комментарий в `resolveCashierFullName.ts` и тестовые фикстуры). **`8/8` облачных ККТ fail-closed** (`0` `usn_income`/`no`/`none`/`clinic.local`/`local.ru`, `paymentAddress` грузится в `cloudKktFactory`, `orthoCourseService.ts:555` → `milestoneTaxation.vatRate`, `sberbankClient.ts` читает `finance.acquiring.fiscalization_owner`). **`DEFAULT_CLINIC_FISCAL_REQUISITES`** (`fiscalReconciliationStatement.ts`) очищен от фантомных ФИО/номеров + добавлен `clinicTimezone`; **`receiptCompiler.ts:40-67`** (тег `1030`) использует UTF-16-safe цикл (`<= 128` units, `0` непарных суррогатов). **Web-эмуляторы ККТ (обновлено `2026-12-27`):** `0` фейковых `9960440302145896` и `"0010670000012345"` в `kktEmulatorService.ts`, `useKktActions.ts` и `hardwareEmulators.ts` (`DEMO-FN-*` / `DEMO-KKT-*` только внутри явного эмулятора; `fnPresent: false, fnFiscalized: false, fnSerial: ""` в `useKktActions.ts`). *Хвост:* `kktModules/{kktReceiptPrinter,kktShiftOperations}.ts` используют `fallbackFn` из `status.fnSerial || process.env.KKT_FN_SERIAL || undefined` (`0` хардкода `9960440302145896` в `apps/api/src` вне тестов).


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
