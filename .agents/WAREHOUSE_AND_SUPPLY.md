# 📦 Warehouse, Supply Chain & Clinical Consumables Highway

> **Срез синхронизации `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B580` `d751204c2d` ✅ + `Audit50-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B580` (`d751204c2d`)** — `createSterilizationLogHandler.ts:102` возвращает **`404 AutoclaveNotFound`** до вставки/списания на чужом/несуществующем `autoclaveId` (по образцу `createAutoclaveBatchCycleHandler.ts:92` и `shiftCloseAutoclaveSaver.ts:147`), обновлены `labOrderInsertDb.ts`/`labOrderMutateDb.ts`/`labOrderPutHandler.ts` (strict `Y-M-D` даты и 7 cross-domain фиксов); `B582` тест `batch582LabUnifiedAndConfigTool6G.test.ts` уже на диске (унификация ЗТЛ в работе).
> - **🔴 Открыто (`Audit50-RO` + `DDL 0365+`):** **`ROT-AUDIT50-01` [Major]** — `PUT` vs `PATCH` vs batch-`PATCH` split-brain в ЗТЛ (`labOrderMutateDb.ts` разблокирует `isLockedInstalled` и обнуляет `priceKopecks` вместо сателлита в `labOrderPatchDb.ts`, разные allowlist'ы, `PUT` не пишет `labOrderEvents` и не проверяет `users.isActive`, `PATCH` маппит FK-ошибки в `not_found`, batch сбрасывает `cancelledAt`); **`ROT-AUDIT50-02`** — unbounded `labOrderQueryDb.ts:10-66` + сырой `Number()`; **`ROT-AUDIT50-03` [Major]** — `itemCatalogMutations.ts:157,204,209` `PUT` стирает `expirationDate = null` и обнуляет `criticalThreshold = 0` при опущенных полях; **3-way `packaging_type` / `sterilization_packaging_type_check`** (`0000_canonical_baseline.sql:4091` допускает только `kraft_heat_sealed`, `kraft_self_adhesive`, `laminated_heat_sealed`, `metal_cassette`, `other`; нужно выровнять с `sterilizationConsumablesTypes.ts:51,65` и убрать `'ЦСО'`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B562` `89d7f07ff5` ✅, `B563` `f85764219c` ✅, `B567` `9810500fea` ✅, `B572` `663ac1bdd8` ✅):*
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B563` (`f85764219c`, `128/128 tests, 14/14 mut`)** — `Audit44` склад/прогноз/сторно/BOM: исключены `proposed` планы, учтены `clinicId`/дробный BOM/`BigInt` totals + UI-баннер `400 NoActiveSupplier`, единый **`DEFAULT_LEAD_TIME_DAYS = 5`** (`min(0)`, bounded lists), удалён фантомный сторно (`404`) и fallback в карантин + replay `409`, `409` идемпотентность накладной и WMA `unitCostKopecks`, сохранён `-5` овердрафт и `null` вес отходов; **`B562` (`89d7f07ff5`, `6/6 PG18, 13/13 mut`)** — автоклав (`pg_advisory_xact_lock`, org-проверка владельца, строгая оценка цикла и нормализованный `bioResult`, `shiftClose expiresAt` и `0`-пакеты) + ЗТЛ (`400/404/409`, `CLINICAL_NOTES_ONLY_ALLOWED_KEYS`, `patient_fault isWarranty=false`, advisory `remakeSeq`, `BigInt` `labOrderId` replay); **`B567` (`9810500fea`)** — задокументирована CHECK-совместимость ключей `kraft_*` (`labOrderAndSterilizationSchemas.ts:15,22,26`); **`B572` (`663ac1bdd8`)** — убрано «ЦСО» в `quickWriteoffService`.
> - **🔴 Открыто (`Wave56` / `B580` / `DDL 0365+`):** `sterilizationConsumablesTypes.ts:51,65` («Крафт-пакеты...»); `B580` (`labOrderMutateDb`, `createSterilizationLogHandler`); `packages/shared/dist` протух (`123` устаревших, вкл. `B563` shared BOM/reorder); **`DDL 0365+` (`6` новых кандидатов):** склад (`4`: `lead_time_days` default `3→5`, `parent_transaction_id`, `appointments.clinic_id`, `inventory_supplier_invoices.supplier_id`), стерилизация/ЗТЛ (`2`: `UNIQUE sterilizer_equipments(org, serial_number)`, `UNIQUE lab_orders(org, order_number)`), плюс CHECK-миграция `kraft_*`.
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B536+540` `18064bed05` ✅, `B545` `9656ce1cf8` ✅, `B528` `1417602878` ✅, `6915bf61ac` guards ✅):*
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B536+540` (`18064bed05`, `23/23 mut`)** — `expirationUnknown` + `resolveUnknownExpirationPlaceholder` across receive/waybill/batches/storno, `createIfMissing`, `StornoExceedsDeducted`, фикс ЗТЛ (без тихого дубля пациента, случайного врача, `patient_fault` цены и `CashShiftRequired main`), лейбл стерильной упаковки; **`B545` (`9656ce1cf8`, `8/8 mut`)** — идемпотентность/лимиты/hygiene/therapy в `visitConsumablesRoutes`; **`B528` (`1417602878`)** — сохранение ручного `allow_soft_negative_stock`; **`6915bf61ac`** — гард `setUTCFullYear`/`+N` сроков годности.
> - **🔒 `DDL 0365+`:** `stock_batches.expiration_date NULLABLE` (полный уход от плейсхолдера).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52`):*
> - **✅ Закрыто в `Wave52` (`d86fd0204f..f59bebb2c6`):** **`B532` (`e946c20853`, `9/9 mut`):** `SupplyEdoDocumentsSection.tsx:65,342` переведён на `DenteHiddenFileInput` (`raw_slider_date_file_outside_ui_kit: 1 → 0`, `type="file"` в `inventory/` = `0`); **`B534` (`384a064e9a`, `13/13 mut`):** убраны «крафт-пакет» и хардкод WhatsApp из `ztl`/`sanpin`.
> - **🔴 Открыто (`Audit38/39-RO`):** **`packages/shared/src/schemas/labOrderAndSterilizationSchemas.ts:14,18`** (метки уже «Стерильная упаковка», но сохраняются **`shelfLifeDays: 50/30/180/30/20`** и `kraft_*` ключи); **`visitConsumablesRoutes.ts:62,156-163,225-285,377-395`** (`Audit39-RO`, **`Batch545`**).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B505`, `B511`, `B513`, `B516`, `B521` ✅ + `Audit37-RO`):*
> - **🔴 Новое `Audit37-RO`:** **`stockLedgerRoutes.ts:107,385`/`batchTrackingRoutes.ts:134`/`stornoBatchRestoration.ts:333`/`invoiceStatusAndApproval.ts:450`** (`+3 года` срок годности), `writeOffFefoExecution.ts:56-74` (авто-создание карточки по опечатке), `stornoOperationHandlers.ts:125-182` (ручное сторно мимо `netDeducted`), `writeOffBatchDeduction.ts:106` (без `.max`), **`labOrderInsertDb.ts:96-114,217-232`** (дубль пациента по ФИО + `.limit(1)` врач), **`labOrderPatchDb.ts:134,382-395`** (`patient_fault` → `0 ₽`), **`labOrderPayDb.ts:105-120`** (без открытой смены), `sanpinCycleRunner.ts:75,88-90,109-111` (`«крафт-пакеты»`, `30/50/20` суток), `ztlLookAheadDaemon.ts:289` (хардкод WhatsApp).
> - **✅ Закрыто в `Wave51`:** **`B511` (`57180ab4a0`):** `VisitWorkOrderService.deductForVisit` обёрнут в `withSavepoint` (`bom_deduct_failed`); **`B513` (`2d65988630`):** сторно сохраняет `quarantine`/`expired`/`recalled` в `clinicTimezone`, 2-step `LIMIT 50` + sorted advisory locks + UUID + `BigInt` pack remainder в накладных, `InventoryItemNotFoundError` `404` в `softOverdraftHandler`; **`B516` (`5cac6b5439`):** убран `ilike .limit(1)` подбор чужой партии в `warrantyPassportHandler`; **`B521` (`0e80277114`):** `D-W3c` ЗАКРЫТ (`rub_inventory = 0/0`, `rub_lab = 0/0`), `labExpressPresetsData` `null` вместо фантомных цен, `LabSettlementActsPanel`, явные `targetRoles` на `sanpin_inventory`; **`B505` (`1358a6c04b`):** BOM savepoint/audit/`FOR UPDATE`/RBAC.
> - **🟡 Остаток:** `pouchCodes` в `apps/web/src` non-test = **`5 ф. / 7 х.`** (помимо `sanpinDefaultCycles.ts`).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `Audit34-RO` + `B499` ✅ + `B511`/`B513` WT):*
> - **✅ Закрыто в `Wave50` (`B499` `a555eac082`):** выровнен автоклав в KB 2.0 на **`134 °C · 5 мин`** (убраны фантомные `12` пакетов).
> - **🟡 `IN PROGRESS (WT)` (`Audit34-RO`):**
>   * **`B511` (`ROT-VISIT-WORK-ORDER-BOM-NO-SAVEPOINT`):** `VisitWorkOrderService.ts:534,633` — единственный путь `deductForVisit(tx)` без `withSavepoint` (битый `batchPriceRub` откатывает закрытие визита).
>   * **`B513` (`ROT-STORNO-RESURRECTS-QUARANTINE-BATCH` [Critical] & `ROT-INVENTORY-WAYBILL-LIMIT-AND-IDEMP`):** `stornoBatchRestoration.ts:199,264` воскрешает `"quarantine"`/`"expired"` партии в `"active"`; `invoiceDraftAndItems.ts:112` (`JOIN ... LIMIT 200` обрезает строки и ломает `totals`); `invoiceStatusAndApproval.ts:74-105,236,286,465-475` (`0` `required_header` в `routes/inventory/`, body `idempotencyKey` без проверки replay, `400` catch); `softOverdraftHandler.ts:32-48` (`"Материал <uuid>"`/`23505`).
>   * **`sanpinDefaultCycles.ts`:** чистка `pouchCodes` в WT.
> - **🔴 `OPEN` (`Audit34-RO`):** `ROT-LAB-PRESET-PRICES-AND-DW3C` — `labExpressPresetsData.ts:14-445` (жёсткие цены РФ), `dentalLabWorkflowExport.ts:202,211,232,255-257,271-272` (`₽`/`(руб)` в HTML A4 + CSV), **`D-W3c` non-test `₽|toLocaleString("ru-RU")`: `inventory=9`, `lab=22`, `settings=13`** (`0` денежных `* 100`!; `MaterialBomsFormSelects.tsx:49`, `bomDeductionValidator.ts:87`, `useMaterialBomsComputations.ts:96`).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B445` `68242e9c26` ✅, `B452` `89e69ff5b0` ✅ + `Audit26-RO`):*
> - **✅ Закрыто в `Wave46`:** **`B445` (`68242e9c26`)** — заблокирована фейк-оплата в `labComments`; **`B452` (`89e69ff5b0`)** — `requireStaffToken: true` на `12` модулях `inventory/`.
> - **🔴 Открыто из `Audit26-RO`:** **`LabExchangeCadRevisionsPanel.tsx:86-93,152-164` + `useLabExchangeApi.ts:351-376`** — накопление multi-MB CAD `ObjectURL` (отзыв только при unmount), нет `AbortSignal` и `mounted`-гарда; `.toFixed(2) ₽` в печатных бланках `printDisposalAct.ts:79,82`, `printMaterialWaybill.ts:70`, `printMaterialWriteoffAct.ts:89,92` (перевести на `formatMinorMoney`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B443` `58209cc9f0` ✅ + `Audit25-RO` `All-on-4` N+1):*
> - **✅ Закрыто в `Wave45` (`B443` `58209cc9f0`, `37` ф., `4/4 mut`, `HEAD`):** выжжены фейковые дефолты `134°C`/`2.15`/`passed`/`АК-01` в СанПиН + PG18 fleet, waybill advisory lock & BigInt НДС, `outerTx` `storno EXISTS`, BOM non-returnable refund + DMS `guaranteeLetterId` fallback, `actionTaskMaterializer` `maxPerDomain` guard. **`DDL 0365+` из `B443`:** `stock_batches.expiration_date NULLABLE`, `lab_orders.treatment_item_id`.
> - **🔴 Новое из `Audit25-RO` (`ROT-IMPLANT-ALLON4-98-SQL`, `→ B454`):** `deductImplantScrew.ts:108` + `fefoDeductionCore.ts:22,70,111` дают `28` SQL из `~94–98` (дубль `FOR UPDATE` на `inventory_items`, `5× clinicTimeZone`, повторный `SELECT stock_batches`) → группировать по `inventoryItemId` и передавать `clinicTz` (цель `<=30–35` SQL суммарно).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7459eb43dd`, `DocsSync-Wave44` — `B417` `ebb07e337f` ✅ + `Audit22` `78.2 KB`):*
> - **✅ Закрыто в `Wave44` (`B417` `ebb07e337f`, `14/14 mut`, запушено в `origin/main`!):** автозаполнение СанПиН переведено на черновики с advisory lock и дедупом (вместо `"passed"`/`134°C`), `Lab FSM expressMode` + UUIDv7 + `-REM-seq`. *(Хвосты `B417` SanPiN/signing → **`B443`**; **новый UX-хвост из сдачи `B417`:** в **`RetroactiveBatchTable`** после перевода автозаполнения месяца на `draft` оператору нужна пакетная кнопка «Подтвердить параметры цикла»!)*
> - **🔴 Открыто из `Audit22` (Склад/BOM, ЗТЛ, СанПиН):**
>   - **Critical:** `useSanPinBatchActions.ts:41-69,122,144-160,171` + `createAutoclaveBatchCycleHandler.ts:116-117` + `shiftCloseAutoclaveSaver.ts:56-62` (живой симулятор `"passed"`/`134°C`/`2.15`/`5`/`kraft_pouch`); `inventorySupplierInvoicesTable.ts:48-55` (нет `UNIQUE(organization_id, invoice_number, supplier_name)` в `DDL 0365+`!) + `invoiceStatusAndApproval.ts:86-98,507-513` (нет advisory lock, рассинхрон НДС).
>   - **Major:** `inventoryConsumptionSql.ts:151` + `procurementForecastService.ts:181,227` + `reorderSuggestionService.ts:126` (`3` остатка); `writeOffSoftOverdraft`/`writeOffFefoExecution`/`stornoBatchRestoration` (`LIKE '%...%' limit(1)`, `"0"`); `4× getDefaultExpirationDate(3)` (`stock_batches.expiration_date` nullable DDL); `labOrderStatusTransitions.ts:10-46` + `labOrderPatchDb.ts:94-137,436` (`"Клиника"`, `-РЕМ` гонка, нет `lab_orders.{clinic_id,treatment_item_id}` в DDL, `labOrderInsertDb.ts:249` `randomUUID()`); `invoiceBalanceReconciler.ts:103-144` (одноразовые расходники возвращаются при 100% возврате, нет частичного BOM-сторно, фикс. ключ); `executeMonthAutofillTransaction.ts:132` (`insertedPsoCount: 0`) + `shiftAutofillSterilAndPsoBatch.ts:17,37` (`"АК-01"`); `SterilizationBatchCycleModal.tsx:96,194-200` (`5` фейк-автоклавов, `psoStatus` мёртв, `localStorage` vs PG18 `SterilizerFleetManager`); `sanpinFixerSurgeon.test.ts:154,178,358,372` (`Melag`/`ЦСО`/`/Idempotency-Key/i`); `DentalLabBleachGrid.tsx` (`sm:`, `#ded9cc`).
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit22`):** Soft Negative Stock, `labOrderInsertDb/MutateDb/PatchDb`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B424` `f459b7e121` ✅, `B429` `8794e7c7ea` ✅ + `B417` ожидает коммита):*
> - **✅ Закрыто в `Wave43`:** `B424` (`9/9 mut`: черновики СанПиН в `executeShiftAutofillTransaction.ts`, `shiftAutofillDefaults.ts`, `useSanpinRegistersLogic.ts`, плюс чистка `branchSwitchIsolation 8/8`); **`B429` (`8794e7c7ea`, `10/10 mut`: мобильные цели `sm: → md:44px` в `lab/` — `LabOrderCard`, `DentalLabKanbanCardMenuItem`, `LabOrderCardActions`, `DentalLab3dMasterGrid`, `DentalLabClassicalGrid`, `DentalLabShadeHeader`, `LabTrackingPipelineStages`)**.
> - **🔴 Открыто:** **`useSanPinBatchActions.ts:30-72`** (хардкод `kraft_pouch`, `134°C`, `2.15`, `5 мин`, `chemicalIndicatorControlPassed: true`); **`sanpinFixerSurgeon.test.ts:358,372`** (`"Melag Vacuklav 23B+"` и `assert.match(..., /Idempotency-Key/i)`).
> - **🟡 В сдаче / ожидает коммита:** **`B417`** (`Audit07`: `executeMonthAutofillTransaction` симулятор, `retroactiveSingleDayBuilder`, `SterilizerFleetManager`, `labOrderStatusTransitions`/`labOrderPatchDb`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B417` ожидает коммита + хвосты):*
> - **🟡 В сдаче / ожидает коммита:** **`B417`** (`Audit07`: `executeMonthAutofillTransaction` симулятор, `retroactiveSingleDayBuilder`, `SterilizerFleetManager`, `labOrderStatusTransitions`/`labOrderPatchDb`).
> - **🔴 Открытые хвосты:** `wave8OfflineAuthLeakDemining.test.ts` (отсутствует `bactericidalShiftActions`); `4` чужих `silent-catch` (`mcpFiscalHandlers.ts:515,632,758`, `modelManifestSyncService.ts:429`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = cb8a86cb03`, `DocsSync-Wave41` / `Batch412` — `B402` ✅ + `Audit07` `READ-ONLY`):*
> - **✅ `5db37cbecb` (`Batch402`, `18` ф., `12/12 mut`, `copy-slop 0/0`):** дефицитный CTA в `ConsumablesBatchWriteoffModal.tsx` подключён к **`#inventory?subTab=supply`**, сняты `animate-bounce` (`0/0`) и `«успешно ...»` (`0/0`) в компонентах. **`cb8a86cb03` (`B401`):** `inventoryCategoryBar.css` AA `7.27:1`.
> - **🟡 (а) В активном фиксе роя `B417` (`Audit07`, `НЕ запушен`):** **ЖИВОЙ СИМУЛЯТОР РЕАЛЬНОСТИ (`8v`/`8aa`)** в `shiftAutofillSterilAndPsoBatch.ts:3-46`, `executeMonthAutofillTransaction.ts:10-44` (автоштамп `"passed"`/`134°C`/`2.15` за месяц без `pg_advisory_xact_lock`/дедупа, `insertedPsoCount: 0`), `executeShiftAutofillTransaction.ts:132-160` (`"АК-01"`/`passedInd=true`), `retroactiveSingleDayBuilder.ts:43-45` (`true` по умолчанию для тестов), `retroactiveSaveAction.ts:44` (пропущенные дни → `isSavedToDb: true`), `SterilizerFleetManager.tsx:118-126` (тихий `catch → []`); **`labOrderStatusTransitions.ts:20-41` + `labOrderPatchDb.ts:124`** (обход 5-шагового FSM `draft → completed`, `overrideActive` не сохраняется/не аудируется, `crypto.randomUUID()`, `limit(1)` блокирует 2-ю переделку + `-РЕМ` без индекса, `dentalLabRescheduleHelper.ts:14-31` теряет ID и открывает `quick_booking`).
> - **🔴 (б) Очередь `P1/P2` (`Audit07`):** **`ROT-SANPIN-AUTOPILOT-SIM`** (остаток `useSanPinBatchActions.ts:40-72,171` `kraft_pouch`/UUID в тосте, `sanpinCatalogData.ts:95-112,127-134,170-209` `createOneClickShiftBatch`/`KRAFT-100X200`/`Math.ceil(count/4)`/OS-TZ); **`ROT-BOM-REFUND-GRANULARITY`** (`invoiceBalanceReconciler.ts:110-146`, `refundExecutionEngine.ts:703-755`, `stornoOperationHandlers.ts:105-165` — нет сторно на частичный возврат `refundedItemIds`, нет фильтра `treatment_item_id`, возврат одноразовых расходников, фиксированный ключ задачи); **`ROT-REORDER-FORECAST-DRIFT`** *(поправка: `reorderSuggestionService` и `procurementForecastService` **уже делят** `inventoryConsumptionSql.ts` с `DEFAULT_LEAD_TIME_DAYS = 5` и вычетом `storno`! Остались `3` расхождения)*: `upcomingBom14d` внутри `minQuantity`, `parseFloat || 1` + смешение окон `30d`/`90d` (`procurementForecastService.ts:171,207,226`), `storno` старых списаний занижает 90д окно (`inventoryConsumptionSql.ts:62-66`) + `Number(resolvedCostKop)` (`reorderSuggestionService.ts:126`); `inventorySupplierInvoicesTable.ts:48-55` + `invoiceStatusAndApproval.ts:86-97` (нет `UNIQUE`/advisory lock на накладных); `DentalLabFinancialGate.tsx:41` (`"50%"`).
> - **🔒 (в) `DDL 0365+`:** `procedure_material_rules.organization_id NOT NULL` + RLS `0349:125-133` + `procedureRuleRoutes.ts:235-248,470-482`; `stock_batches.expiration_date` nullable (снимает фейк **`+3 года`** в 4 роутах!); `lab_orders.treatment_item_id`; `inventory_supplier_invoices` `UNIQUE`. *(Ниже в старых §§1–3 сохранён термин «мягкий овердрафт»; каноничный UI/API текст — **«списание в минус»**.)*
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Audit07`):** Soft Negative Stock; `inventoryConsumptionSql.ts` общая база; `0` прод UI-утечек `043/у|804н|257/у|ФФД 1.2|ПСО|ЦСО|брендов` в `{inventory,documents,lab,consents}`; ZTL гарантия `0 ₽` и `lab_defect`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = d1feb2c019`, `DocsSync-Wave36` / `Batch358` — `B343`, `B354` ✅ поверх `Wave33`):*
> - **✅ `1b33178102` (`B343`, `11` ф., `10/10 mut`, `@dental/shared` rebuilt) · `3a5b14eec0` (`B354`, `11` ф., `9/9 mut`):** `money.ts:375-384` `kopecksToRubles(bigint)` бросает `RangeError` при потере точности (`pricelistBomQueries`/`pricelistApi`: `totalMaterialsCostRub: number | null` при `isSafeExactRub: false`); overflow-safe exact Kopecks DTO в `clinicalBundlesRoutes`.
> - **🟡 Открыто (`Wave36`):** `procedure_material_rules.organization_id` (`apps/api/src/db/schema/inventory/inventoryTechCardsTable.ts:23`) остаётся nullable (без `.notNull()`); `warehouseSuite.componentsRender1:137` (WT `B357`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 54e0e3bfa2`, `DocsSync-Wave33` — `B321` ✅):*
> - **✅ `345615ddab` (`B321`, `7` ф., `12/12 mut`, `@dental/shared` rebuilt):** `ServiceBomEditorSection.tsx` переведён на отображение точных копеек и строгую валидацию количества через `parseStrictFiniteNumber` (поверх `pricelistBomQueries.ts` `B299`); `assertWholeKopecks` в `packages/shared/src/money.ts` бросает `RangeError`.
> - **🟡 Открыто (`Wave33`):** `procedure_material_rules.organization_id` (`apps/api/src/db/schema/inventory/inventoryTechCardsTable.ts:23`) остаётся nullable (без `.notNull()`); `var(--success|--success-soft,)` (`DentalLabOrdersKanbanBoard.tsx:45`, `ViewerCanvasViewport.tsx:135`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 4a9d8c10e8`, `DocsSync-Wave31` — `B297`, `B299`, `B277` ✅):*
> - **✅ `04601ff82b` (`B297`, `13` ф., `12/12 mut`, `6/6 ×2`, `66/66` regress) · `d5bf8b168c` (`B299`, `8` ф., `10/10 mut`, `5/5 ×2`) · `671a3904be` (`B277`, `12` ф., `11/11 mut`):** **`apps/api/src/services/inventory/` (`2→0`: `batchReceiving.ts`, `fefoDeficitResolver.ts`), `routes/inventory/` (`0/0`), `db/` (`0/0`) и `ai/` (`22→0`) `\bNumber\([^;\n]*Kopecks` → `0/0`** через единый SSOT `requireSafeKopecksNumber` (`apps/api/src/core/safeJson.ts:51-57`); `pricelistBomQueries.ts:30-90` отдаёт точные `costKopecks`, `totalMaterialsCostKopecks` и `isSafeExactRub`.
> - **🟡 Открыто (`Wave31`):** `procedure_material_rules.organization_id` (`apps/api/src/db/schema/inventory/inventoryTechCardsTable.ts:23`) остаётся nullable (без `.notNull()`; доля `5/50 NULL` из заметки `B295` по SQL не переснималась).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B267`, `B275` ✅):*
> - **✅ `bf9112e506` (`B267`, `9/9 mut`, `4/4 ×2`) · `5f988ce2e8` (`B275`, `9/9 mut`, `5/5 ×2`):** `procedureRuleRoutes.ts` переведён на `toSafeKopecksNumber`/`requireSafeKopecksNumber`; в `desktopStockBadges.css` снят `--bad-line` (но на `:33` остался пропуск `--warn-line`!).
> - **🟡 Открыто (`Wave28`):** `6` роут-файлов / `16` хитов `Number(*Kopecks)` в `apps/api/src/routes/inventory/` (`techCardNormHandlers.ts:42-49`, `itemCatalogQueries.ts:74`, `stockLedgerRoutes.ts:410,412`, `invoiceDraftAndItems.ts:145,146,157,331`, `invoiceStatusAndApproval.ts:114-116`, `writeOffFefoExecution.ts:67`) + `2` сервиса (`batchReceiving.ts:109`, `fefoDeficitResolver.ts:48`); `desktopStockBadges.css:33` (`var(--warn-line, rgba(245, 158, 11, 0.35))`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B256` ✅):*
> - **✅ `703e02fd68` (`B256`, `8` ф., `10/10 mut KILLED`, `4/4 ×2`, `9/10` regress):** `pricelistBomQueries.ts` переведён на `parseStrictPositiveQuantity` (`0` тихих `|| 1`), чистый `BigInt`-аккумулятор и org-scoped `LEFT JOIN inventory_items` для `procedureMaterialRules`; из `pricelistReadQueries.ts` убраны мёртвые импорты `logger`/`safeLogError`.
> - **🟡 Открыто (`Wave27`):** `procedureRuleRoutes.ts:42-45` (`Number(unitCostKopecks)`, в работе `B267`), `pricelistBomQueries.ts:256` (`r.inventoryItemId || r.materialItemId || serviceId`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 31b650ce08`, `DocsSync-Wave25` — `B248`, `B244` ✅):**
> - **✅ `0066899d97` (`B248`, `6` ф., `7/7 mut KILLED`, `5/5 ×2`, `FORCE RLS`) · `7f1cad8f96` (`B244`, `9/9 mut`, `10/10 mdlp`):** `inventoryQuery.ts`, `pricelistBomQueries.ts`, `pricelistReadQueries.ts` переведены на `toSafeKopecksNumber` (`apps/api/src/db/` `\bNumber\([^)]*Kopecks → 0/0`); в `deadRoutesSyncLanMdlpAndDupFetch6G.test.tsx` секция 3 переписана под живой пакетный `mdlpApiClient.ts` (`MdlpOfflineDrawer` удалён в `36214c67d152`).
> - **🟡 Открыто (`B252` в работе + хвосты `B248`):** `apps/web/src/hooks/useChairsideErgonomics.ts:185` (`POST /api/mdlp/queue/add` → `404`, `B252`); `pricelistBomQueries.ts:134,175,178` (`quantity || 1`, `costRub: 0`), `pricelistReadQueries.ts:12`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 472deaafdb`, `DocsSync-Wave20` — `B186` + `B181` + `B177` + `B175` ✅):*
> - **✅ `472deaafdb` (`Batch186`, `9/9 mut`, `@dental/shared` rebuilt):** `packages/shared/src/warehouse/warehouseAcceptance.ts:178` переведён с `#0d9488` на `#0f766e` (`0` боевых `#0d9488` в `packages/shared/src`).
> - **✅ `734960a86f` (`Batch181`, `16/16 mut`):** сняты легаси header-схемы `organizationid` в `sanpin/shiftAutofillRoutes.ts:47` и `sanpin/sterilizationRoutes.ts:39` (`0` left в `apps/api/src/routes`).
> - **✅ `f58e6f3176` (`Batch177`, `9/9 mut`, `2× PASS`):** удалено `59L` мёртвого печатного кода в `apps/web/src/components/sanpin/SterilizationBatchCycleModal.tsx` (печать вынесена в тулбар `SanPinSterilizationJournal`).
> - **✅ `f8405ae013` (`Batch175`, `9/9 mut`, `5/5 ×2`):** снят мёртвый `classBWasteIdentifiers.ts` из `scripts/config/systemic-hygiene-baseline.json` (`local_date_year_or_parts: 224 → 221`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 413804c5ab` — `B95/81/84/91` + `B72/79/74`):*
> - **✅ `413804c5ab` (`Batch95`, `81` ф., `+1005/-225`, `9/9 mut`):** дедуп `quick-writeoff-package` SSOT (`check:route-callers PASS`), `0` accent fg/тинтов/dark-only CSS в `inventory`, изоляция `orgId`.
> - **✅ `260ad594c4` (`Batch81`, `19` ф., `9/9 mut`) + `e8f1d555e4` (`Batch84`, `5` ф., `9/9 mut`) + `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`):** вычищены `6` строк крафт-пакетов + заголовок предупреждения Rx; `dailyFactsWarehouseService` (PG `42702` `k.resolved_clinic_id`) и `fraudDetectionEngine`; дебренд `clinicalMaterialWriteoffEngine` и `consumableRegistry`.
> - **✅ `d8ff7d2d1b` (`Batch72`, `12` ф., `+342/-51`, `8/8 mut`):** удалён клон `readSterilizerJsonStrict` в пользу `readJsonPayloadStrict` (`sterilizerEquipmentFormApi.ts`), очищены `5` строк крафт-пакетов + `IND-CLASS5-MEDIS` SKU (`InventoryOperationsQuickGroup`, `sanpinCatalogData`, `PrinterSanpinForm`, `ScannerHeader`, `hardwareScannerEngine`), честный VK-бейдж до пробы.
> - **✅ `452f8107d4` (`Batch79`, `12` ф., `8/8 mut`):** `useOrthopedicsChairsideActions` переведён на `quickWriteoffApiClient` (убран `allowOverdraft` из `.strict()` тела), починены `hygiene` `A16.07.051` и `orthopedicsAutonomyWave41`.
> - **✅ `5b984f34a8` (`Batch74`, `38` ф., `8/8 mut`):** атомарная `ё` в `clinicalWriteoffMaterials.ts`, `orthodonticBoms.ts`, `surgicalBoms.ts`.
> - **Открытые хвосты:** дубль-сверка `packages/shared/src/clinical/bundles/surgeryBundles.ts` и twin `orthopedicPresets.ts` (`apps/web/src/components/treatment-plans/bundlesPresets/orthopedicPresets.ts` vs `apps/web/src/components/visit/presets/orthopedicPresets.ts`).
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = 720592d4ef`):**
> - **✅ `720592d4ef` (`Batch70`, `14` ф., `9/9 mut KILLED`, `tsc-shared Exit 0`):** снят мёртвый `inventory:writeoff` (`clinicEventBus.ts`). *Очередь `B79`: подключение **`warehouseBundleType`**.*
> - **✅ `0ae91d9a5e` (`Batch65`, `14` ф., `+943/-488`, `7/7 mut`):** 2FP снос мёртвых **`apps/web/src/components/inventory/styles/warehouseStudio.css` (`324L`)** и **`apps/web/src/components/inventory/warehouse.css` (`6L`)** (`0` ссылок в TSX).
> - **✅ `a10aa29965` (`Batch62`, `12` ф., `+344/-81`, `10/10 mut`):** удалены мёртвые события **`inventory:writeoff-batch`** и **`warehouse:material-deducted`** (`clinicEventBus.ts`, `EndodonticStudioModal.tsx`, `ChairsideEndoQuickBar.tsx`); списание объединено в **`endoMaterialsSync.ts`** (`generateUuidV7()`, пост-серверный `inventory:reload` + RQ invalidation, чистый `reason` без `"Soft Negative Stock"`).
> - **✅ `259ffabdfa` (`Batch54`, `8` ф., `67/67 ×2`, `7/7 mut`):** закрыты последние хвосты `"Soft Overdraft"` в `ChairsideEndoQuickBar.tsx` и `EndodonticStudioModal.tsx`!
> - **✅ `2442fe9bf0` (`Batch52`, `10` ф., `59/59 ×2`, `8/8 mut`):** `POST /api/clinical-bundles/apply` с SQL-матчингом и двойным demo-lock, фикс проверки `hover:bg-[var(--bad-bg)]` в `batch23FiscalBranchBomEmergency6G.test.tsx`.
> - **Открытые хвосты (`2026-12-30`):** **`5` остаточных файлов крафт-пакетов (`Scout b7434746`):** `hardwareScannerEngine:633`, `ScannerHeader:24`, `PrinterSanpinForm:85,89`, `InventoryOperationsQuickGroup:59,94`, `sanpinCatalogData:133`.
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6b78c07c4b`):**
> - **✅ `86cb5ea941` (`Batch44`, `17` ф., `39/39 ×2`, `7/7 mut`) + `6b78c07c4b` (`Batch50`, `25` ф., `62+74+18 ×2`, `8/8 mut`) — терминология `«списание в минус»`:** выжжены `22` пользовательские строки `"мягкий овердрафт"` в `14` файлах `apps/api/src` (+ `2` `passive_bureaucracy`) и `23` строки овердрафт / `"Soft Negative Stock"` / техперерасход в `13` файлах `apps/web/src` / `packages/shared/src` / `apps/api/src` (`fefoDeductionCore`, `fefoDeficitResolver`, `ChairsideBomChips`, `ActMaterialsTableRow`, `ActPrintActionBarButtons`, `seniorNurseTrack`, `diagnosticWarehouseComponents`, `autoVisitBomEngine`, `clinicalMaterialWriteoffEngine`, `consumableAutoDeduction`, `consumableRegistry`, `consumableSoftOverdraft`). **Остатки (на диске):** `EndodonticStudioModal.tsx:572` и `ChairsideEndoQuickBar.tsx:141` (`"(Soft Overdraft сохранён)"`). *(Ниже в исторических разделах §1–§3 описан прежний термин «мягкий овердрафт»; каноничный текст для UI и API — **«списание в минус»**.)*
> - **✅ `f6bce888b3` (`Batch46`):** `parseSurgeryPricelistRow` (`apps/web/src/components/surgery/surgeryHubApi.ts:177`) и `fetchSurgeryPricelist` (`:199`) сохраняют явный `0 ₽` (вместо потери нулевой цены на Дне 1).
> - **✅ `f6add7b72f` (`Batch43`) / `700174535f` (`Batch40`):** `hygieneRegistry.ts` (`A22.07.002` УЗ vs `A16.07.020` ручной метод); `batch23FiscalBranchBomEmergency6G.test.tsx` (в worktree усилена проверка `(?<!hover:)bg-[var(--bad-bg)]` на дефиците `0` остатка).
>
> **Предыдущий срез синхронизации `2026-12-29 20:18Z` (`HEAD = c178900ea1`):**
> - **✅ `d7ee8a825a` (`Batch20`):** `bundleRegistry.ts` + `cbctPresets.ts` (`stripBundleTitlePrefix`), хвост: `Estelite` в `endoClinicalIntegrationBridge.ts:264`.
> - **✅ `2ef7c116ca` (`Batch23`, `13` ф., `8/8 mut`):** `MaterialBomItemRow.tsx` (`3` дубля импортов от `Batch23` сломали Vite `HTTP 500` на `#settings/integrations`) — **починено L1 и вошло в `2ef7c116ca`** (вместе с `MaterialBomServiceCard.tsx` `null-vs-zero` и `useConsumablesBatchWriteoff.ts` org-safe `clinicId`).
> - **✅ `9a109cafae` (`Batch22`):** demo-gate цен в `surgeryCatalogData.ts` (`calculateSurgeryFinancials` → `0/0n` в проде, `brandName` Класс A не тронут, `87/87 ×2`, `8/8 mut`).
> - **🔴 `ROT-SURG-DAY1-PRICES` (хвост каталогов имплантов):** `apps/web/src/components/implants/implantFixtureDrillCatalog.ts` (`_catalogCache` не разделён на demo/prod!) и `apps/web/src/components/implants/implantCatalogData.ts` (`defaultKitPriceKopecks`).
>
> **Предыдущий срез синхронизации `2026-12-29 19:41Z` (`HEAD = da0bf17d77`):**
> - **✅ `cc96b2a667` (`Batch13`):** строгий BOM парсинг + `inputMode="decimal"` (`MaterialBomsQuantityGroup.tsx`, `useMaterialBomsComputations.ts`), org-проверенный `clinicId` ветки в `quickWriteoffSurgery` (`writeOffBatchDeduction.ts`, `visitConsumablesRoutes.ts`, `surgeryWriteoffService.ts`, `visitConsumablesClinicIdStack6G.test.ts`), дебренд `"Альвожил"` (`VisitSurgeryExtractionBar.tsx`).
> - **✅ `e9d660dc35` (`Batch17`):** дебренд `emrSaviorDaemon.ts` (Викрил/Bio-Oss/Bio-Gide/Альвостаз/Filtek → нейтральные материалы) + тест `daemons.test.ts`.
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 2da1607bd0`, Batch 10: `c3782481aa` + `49657c08fe`):**
> - **✅ `c3782481aa` + `49657c08fe`:** `materialsAutoDeductionSsot.ts` (без карпулы на аппликационной анестезии), исправлен `wave134AutoVisitBomEngine.test.ts` BOM ID.
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 733a39daaf`, Batch 9: `2b56e06fab` + `9cc4802f56` + `47187a5c14` + `2005eec6cc` + `Inventory r3 ACCEPT 9.5/9.6`):**
> - **✅ `Inventory r3 ACCEPT 9.5/10 UI, 9.6/10 Copy` (`9bb5b4c8`, `docs/proofs/day1-ux-wave-r3/`):** `22` PNG, `0` non-503 ошибок, `0` xOverflow, `allMd5PairsDistinct: true`.
> - **✅ `47187a5c14`:** `ServiceConsumableNormsDrawer.tsx`, восстановлен живой тест `autoBomAndFefo.mandate8dZeroEmoji.test.ts`.
> - **✅ `2005eec6cc` + `9cc4802f56` + `2b56e06fab`:** удалён мёртвый `bomDeductionTypes.ts`, нейтральный lot placeholder в `InventoryItemFormModal.tsx`, `FefoStatus: "unknown"` в batch tracking/audit (`warehouseBatchUnknownPurity.test.tsx`). **Открыто (`3a078cf3`):** 2FP-снос `autoBomShiftCloseDisposal.test.ts` и сверка `wave134AutoVisitBomEngine.test.ts`.
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `4ee938317f` + `adbc3f6d1a` + `303b7ae31e` + `2f50e5b1b7`):**
> - **✅ `4ee938317f`:** `FefoStatus: "unknown"` для пустого срока годности, чистка `LOT-`/`2028-12-31`.
> - **✅ `adbc3f6d1a` + `303b7ae31e`:** `Inventory 503` + `WaybillsListTable`; убраны фолбэки `ПАРТИЯ-`/`"б/н"`/`CAD/CAM` (`useWarehouseInventoryState`, `labOrderMarkInstalledDb`, `readCertificateRoutes`).
> - **✅ `2f50e5b1b7`:** скрыт ложный чип `Все 0` при `503`, добавлен right-fade в `MobileInventoryCategoryChips`, очищен `useMobileInventoryLogic.ts` от `ПАРТИЯ-`/`2027-12-31`. `day1-ux-wave-r2`: `Inv/Sched REJECT 8.2/10` (исправлено, ждёт пересъёмки `r3`). **В работе:** `40b91796` (`Layer-0 SN-/ПАРТИЯ-/CAD-CAM/804н`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 8aa72932a5`, Batch 7: `8aa72932a5` + `f355d421f0` + `06df09817d` + `93532eb647` + `31704348da` + Batch 6 + Batch 5):**
> - **✅ `8aa72932a5` (`19` ф., `HEAD`):** вычищены фейковые `LOT-/BATCH-/INV-/STORNO-/2028-12-31` (`inventoryQuery.ts`, `batchTrackingRoutes.ts`, `stockLedgerRoutes.ts`, `stornoBatchRestoration.ts`, `batchReceiving.ts`, `batchValidationAndLabeling.ts`, `edoMatcherAndCommitService.ts`, `InboundWaybillModal.tsx` + тесты).
> - **✅ `06df09817d` + `f355d421f0` + `93532eb647` + `31704348da`:** прекращена запись фейковых `LOT-`/`+3y` в nullable колонки (`invoiceStatusAndApproval.ts` + `calendarMonthsAndWaybillFefo6G.test.ts`); удалены фантомы в `clinicDateHelpers.ts`, `WaybillDetailsView.tsx`, `useExpressWaybillState.ts` (+ `warehouseLayer0B3.test.tsx`); паритет `StornoDomainError 409` (`inventoryStornoToolAction.ts`); копирайтинг `useConsumablesBatchWriteoff.ts` (`31704348da`).
> - **✅ `327eea15e6` (`19` ф., `eb154f7f`, `rad-warehouse-layer0-b2`):** вычищены остаточные фантомы склада (`waybillPostingUtils.ts`, `clinicLegalInfo.ts`, `printDisposalAct.ts`, `printMaterialWriteoffAct.ts`, `consumableRegistry.ts`, `purchaseOrderCore.ts`, `clinicalWriteoff.statutoryActs.test.ts`, `warehouseSuite.componentsRender1.test.tsx`, `wave134TreatmentConsumables.test.ts`, `wave121PurchaseOrderEngine.test.ts`; `WaybillsListTable.tsx` отложен до `Inventory`!).
> - **✅ `9849cd8aa8` (`18` ф., `rad-warehouse-layer0`):** убраны фейк-дефолты склада/поставщика и защита от legacy receipt merge (`invoiceDraftAndItems.ts`, `printMaterialWaybill.ts`, `bomStockValidator.ts`, `supplierRatingsEngine.ts`, `purchaseOrderCore.ts`, `inventoryRedTeamBOMAndInvoices.test.ts`, `clinicalWriteoff.statutoryActs.test.ts`, `procedureBomEngine.test.ts`).
> - **✅ `3bdc15c17e` (`layer0-writeoff-dicom`):** org-скоупинг списания расходников смены в `useConsumablesBatchWriteoff.ts` (`consumablesBatchWriteoffDecomposition.test.tsx`).
> - **✅ `cf3e954967` (`org-scope-debrand-tests`):** убрана очередь `org-default` в `bomDeductionNetworkSync.ts` (`warehouseOverdraftAlertAndTransfers.test.ts`), очищены `Metapex` в `emrProtocolCatalogTherapy.ts`.
> - **✅ `bf7890c7f5` (`waybills-billing-relay`):** убраны фантомные склад/получатель в `invoiceDraftAndItems.ts`, `invoiceStatusAndApproval.ts`, `InboundWaybillModal.tsx`, `acceptanceWaybillPrintDocument.ts`, `useExpressWaybillState.ts`, `useWarehouseWaybills.ts`, `waybillPostingUtils.ts`.
> - **Открытые хвосты (`2026-12-29`):** **`stock_batches.expiration_date NOT NULL` DDL-блокер** (`apps/api/src/db/schema/inventory/inventoryTransactionsTable.ts:35` + TZ-aware fallback в `apps/api/src/db/inventoryQuery.ts:639` без DDL); `WaybillsListTable.tsx` (отложенный пир-дифф до `Inventory`); `day1-ux-wave-r2` (`docs/proofs/day1-ux-wave-r2/01_inventory_pc_*` на проверке); **`apps/web/src/components/InventoryView.tsx:97,359,400`** (мёртвый переключатель `isQuickPackagesOpen` — `setIsQuickPackagesOpen` нигде не вызывается в `InventoryToolbarActions.tsx`). *(`StudioClinicalBundlesTab.tsx` починен в `d4a7a33e43`!)*
> - **✅ `20aa93b55f` (`MaterialStack R1+R2`, `40` ф., `ACCEPT 9.5/9.6/9.8`):** `useEffectiveMaterialStack.ts` подключён в `StudioClinicalBundlesTab.tsx`, `ChairsideSurgeryHubModal.tsx`, `VisitSurgery*Bar.tsx`, `ClinicLaunchWizard.tsx`, `ClinicMaterialStackCard.tsx`; `inert` + `aria-hidden` на `#root`, `printButtonCount: 1`, компактный `<DenteSelect>`, `docs/proofs/material-stack-wiring-r2/`.
> - **✅ `c72fde3aa1` + `c435e18f2a`:** эндодонтический протокол `packages/shared/src/emr/emrProtocolDiary.ts` очищен от 8 брендов; 4 замены `"пульпита/периодонтита"` в `packages/shared` (`bundleRegistry`, `therapyPresets`, `emrComplianceValidator`, `treatmentPlanStages`).
> - **✅ `950be1516e` + `a490b18cd2`:** обновлены `acceptanceWaybillSamples.ts`, `useWarehouseAuditState.ts`, `inventoryBatchDeduction.test.ts` (под дебрендированный `boneGraftGbrTechMap.ts`). **`Scout-Wave4`:** в `sterilizationAutoclaveBatchReporting.test.ts` `0` ссылок на `exportForm257ToCsv`; `implantQuickPresets.ts` изолирован за `isDemoShowcaseMode()` (`458e604d0b`).
> - **✅ `ce76e653cc` (ЭДО и автоклавы):** `diadocEdoAdapter.ts` / `sbisEdoAdapter.ts` возвращают безопасные `errorCode` (`DIADOC_PROBE_FAILED` / `SBIS_PROBE_FAILED` или `EdoDocumentError.code`) и логируют `safeLogError(err)`; `autoclaveLogParser.ts:341` → `"Автоклав"`.
> - **✅ `dd43ede2e8` (Склад / сканер / ЭЛН):** вычищены фантомы в `acceptanceWaybillSamples.ts`, `useWarehouseInventoryState.ts`, `useInventoryViewAudit.ts`, `elnXmlGenerator.ts`; в `usbBarcodeScanner.ts:183-206` убран fallback `"CSO-01"` → `""` и пустой хвост `SANPIN-/SAN-` → `null` (*остаётся `cycleNumber: 1`*).
> - **✅ `c0e786028d` (Склад mobile):** правки `InventoryView.tsx` и `InventoryToolbarActions.tsx` (*ждёт 4-State `flash`-критика `#inventory` mobile!*).
> - **Открытые хвосты:** `apps/web/src/components/inventory/InventoryTopToolbar.tsx:19` (проп `isQuickPackagesOpen` не используется внутри тулбара, передаётся/читается в `apps/web/src/components/InventoryView.tsx:97,357,398`); `apps/web/src/components/surgery/surgeryCatalogData.ts:214,216,303` (`"Straumann"`, `"Dentium"`, `"Osstem"`); `apps/web/src/components/visit/surgery/VisitSurgeryPerioBar.tsx:30-31` (`"Prolene 6-0"`, `"Prolene 7-0"`); `apps/web/src/tests/inventoryBatchDeduction.test.ts:41-59` (ждёт старые бренды в `boneGraftGbrTechMap.ts`); `packages/shared/src/emr/emrProtocolDiary.ts:262-265` (остатки брендов эндо).
>
> **Предыдущий срез (`HEAD = 16f39c65ab`, Batch 3, 1:1 архив `§9–§24` → `97.0 → 39.2 KB`):**
> - **✅ `28c3d946e3` (`19` ф., `+252/-40`):** санитизация XML-ошибок ЭДО/УПД (`upd503Parser.pure.ts`, `upd503Xml.pure.ts`, `edoUpdSaxParser.ts`, `edoGatewayRoutes.ts`), `itemCatalogQueries.ts`, тесты `edoDocumentsAdapter6G.test.ts` + `edoUpdSaxParser.test.ts`.
> - **✅ `7ad467bd2f` (`PkgB-Part1`, `14` ф.):** снос `sanpin_kraft` и брендов (`scannerProtocol.ts`, `labelPrinterGenerator.ts`, `hardwareTypes.ts`, `HardwareScannerSection`, `ScannerResultCard`, `helium188HardcodeAndXss.test.ts`, `hardwareBridgeMultiPlatform.test.ts`).
> - **✅ `f52338bb17` (`PkgC`, `27` ф.):** `useWarehouseAuditState.ts` + `DentalLabStudioModal.tsx` (`ROT-037` закрыт).
> - **Открытые хвосты:** `apps/api/src/services/edo/edoModules/diadocEdoAdapter.ts:199` и `sbisEdoAdapter.ts:206` (сырой `err.message` в `errorCode`); `apps/web/src/services/hardware/usbBarcodeScanner.ts:181-208` (`SANPIN-`/`SAN-`, `:205` `"CSO-01"`, `:206` `cycleNumber: 1`).
>
> **Срез синхронизации `2026-12-28` (`HEAD = 8b4e7caf74`):**
> - **`8b4e7caf74` (`53` ф., `7/8` Iron Gate):** удалён клиентский 2FP `patchInventoryItemApi` + `PatchInventoryItemPayload` (бэк `PATCH /api/inventory/items/:itemId` сохранён); в видимом UI/тостах/печати `inventory/` убран жаргон «мягкий овердрафт» / «овердрафт» → **«списание в минус»**; `Поз: {n} → {n} поз.`; денежные ячейки `InboundWaybillItemsTable` и `WarehouseAuditTableRow` → `dente-money font-sans tabular-nums`; V21 бренды в `apps/web/src` снижены `36 → 10`. **Очередь:** `materialBomFallbacks.ts:27-28,55-57` (фантомы `25/5/"150"` vs `orthoBomFiscalTruthRegression.test.ts:226-280`) + проверка ширины бейджа `«Остаток 0 (списание в минус)»` на `390×844`.
> - **`65b94f565e` (`ACCEPT 9.6/9.6/9.6`, `warehouse-storno-invoices` R5):** запушены операции `storno` в `InventoryView`/`InventoryStockAdjustModal`/`useInventoryAdjustOperations` (`inventoryStornoOperations.test.tsx`, `4` PNG `1440×900` + `390×844` Light/Dark).
> - **SSOT прогноза и дозаказа (`3a10787a0b` ✅):** `apps/api/src/services/inventory/inventoryConsumptionSql.ts` подключён в `reorderSuggestionService.ts` и `supplyEdo/procurementForecastService.ts` (SQL `GROUP BY`/`FILTER`, вычет `storno`, единый `DEFAULT_LEAD_TIME_DAYS = 5`, `onOrder`, общий `computeInventoryReorderSuggestion`).
> *Ранее `2026-12-27 (Wave 3, HEAD = 00f41f7d16 → a9b0f39be8)`:* **`fd0dbf0517`** (**`61.55×`** `inventoryDeductionRunner`, снят `Ультракаин Д-С` default); **`00f41f7d16`** (сняты `Osstem` в `v33dContracts.ts` и `quickWriteoffCarpulesApi` из `inventoryApi.ts`). **Slot #6:** `waveF1OutsideZeroUiAndSanpinHygiene.test.ts` очищен от 8 удалённых симуляторов `875a8a1f18` (`PASS ×2`).
> *Ранее (`Wave 2, HEAD = 63b015aa4e`):*
> - **✅ `4a9d971bed`:** выровнены BOM-коды `A16.07.003`/`A16.07.006` (вместе с `14/14` VAT mapper SSOT и `API_TSC_OK`). **✅ `82c103c3a6`:** `escapeHtml` SSOT (`SurgicalDrillProtocolA4Sheet.ts:18`, `renderTypographyAndCss.ts:13`), `findComponentKnowledge` **`19.2×`**.
> *Ранее (`21:18`, `HEAD = d6b246a825`, `2e066974ac`, `d7a5c39509`, `6faa19747d`, `8d37b87cdf`, `83dc6e08` W9; отчёт `bd911261` коммитится L1 `--only`):*
> - **✅ МДЛП заголовок ЦРПТ (`2e066974ac`):** `apps/api/src/services/daemons/mdlpOutboxDaemon.ts:184` переведён с `Bearer` на `Authorization: token`. **✅ Анти-дедлок PG18 `40P01` (`bd911261`):** `MdlpDisposalService.disposeBatch` переведён на батчевую выборку `inArray(sgtin)` + каноническую сортировку + `orderBy(asc(id)).for("update")`; 3 сломанных MDLP-теста починены.
> - **🔴 Открытые хвосты (`2026-12-27`):** (1) `apps/web/src/components/inventory/supplyTab/index.tsx` — отсутствует `formatSupplyLineEstimateRu` (регрессия `merge`, ломает `rot050WarehouseAndGroupAFixes.test.tsx:38,208-209`); (2) `check:route-callers --live` (`CRITIQUE.md` батчи 35–37): `40` сирот, вкл. `treatment-consumables` writeoff (`9`), `itemCatalog` mutations (`8+`), `inventory/batches` `:param` дубли; (3) `procedureBomDefaultFallback.ts:56-57` (`defaultUnitCostRub`); (4) дубль эндпоинта `quick-writeoff-emergency-antishock` (`inventory` vs `treatment-consumables`).
> *Ранее (`20:35`):*
> - **✅ Зачистка потребителей удалённых симуляторов (`d7a5c39509`, `26` ф., `check_missing_imports = 0/0/0/0/0`):** из `bomDeductionCalculator.ts`, `autoBomDeductionEngine.ts`, `commonPpeTechMap.ts`, `allProcedureTechMaps.ts` и `hardwareScannerEngine.ts` удалены мёртвые реэкспорты `classBWaste*`, `CLASS_B_WEIGHT_ESTIMATES`, `sterilizationKraftTechMap` и `sanpinPackageVerifier` — **боевой `@dental/shared` BOM (`executeAutoVisitBomDeduction`, Soft Negative Stock, `8v`) сохранён (`11/11 ×2`)**. Исправлен реальный `.strict()` контракт **`emergencyApi.ts`** (`POST /api/inventory/quick-writeoff-emergency-antishock` принимает строго `{ visitId?, patientName?, doctorName?, notes }` без `scenarioId`/`idempotencyKey` в теле, `13/13 ×2`). *Хвост:* `procedureBomDefaultFallback.ts:56-57` (`defaultUnitCostRub`, у `1e8f1c3b`).
> - **Дедуп и харденинг `SanPiNSterilizationEngine` (`6faa19747d`, `8d37b87cdf`):** `packages/shared/src/sanpin/schemas/sterilizationSchemas.ts` реэкспортирует канонический класс из `implantologyAndPrescriptionSchemas.ts` (`-110L`, `17/17 ×2`); добавлены `RangeError` (`NaN/±Infinity/<0`) и `clinicTimezone` для штрихкодов партии (`25/25 ×2`). В работе у `1cacd669`: `sterilizationAutoclaveBatchReporting.test.ts:7` (`exportForm257ToCsv`).
> - **BOM `per_canal` vs `per_tooth` (`scalingMode` + `unpricedCount` RBAC):** в `planMaterialTypes.ts` + `stageMaterialCalculations.ts` + `endo{Prep,Obturation,Special}Norms.ts` введён `scalingMode?: "per_canal" | "per_tooth" | undefined` — при `quantity = 4` (моляр `16`) анестезия, коффердам, Ni-Ti файлы, дентин-паста и биокерамика удерживаются `1×` (`63/63 ×2`!). Пересобраны `endo*BomSeed.ts`, 2FP-удалены мёртвые `endoFourCanal{Prep,Obturation}BomSeed.ts` (`0` внешних импортов, фейковые `.030.004`/`.008.004`). **`826dbb3d` W10:** смонтирован `TreatmentPlanStageMaterialsAccordion.tsx` в `RoadmapStageCard.tsx` строго под RBAC (`owner|manager|head_doctor|accountant`, `doctor/registrar/curator = 0px` DOM), с честным `unpricedCount` и текстом «Списание в минус разрешено».
> - Локальный клон `function formatDateRu` удалён из `packages/shared/src/warehouse/purchaseOrders/purchaseOrderCore.ts` (переведён на SSOT `packages/shared/src/datetime/index.ts:202`; в `packages/shared/src` остался строго `1` `formatDateRu`).


> 🧭 **Navigation:** [🗺️ Master Documentation Index (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Documentation Knowledge Hub (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
> Canonical Authority: Mandates 8, 8c, 8e, 8n, 8v in [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md) and [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md).  
> Related Documents: [INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) • [BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md) • [TELEPHONY_AND_PORTAL.md](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md) • [CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md) • [DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md) • [API_ROUTES_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/API_ROUTES_DEEP_MAP.md) • [FRONTEND_COMPONENTS_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/FRONTEND_COMPONENTS_DEEP_MAP.md).

---

## 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1: СОЛО-ВРАЧ И НЕБОЛЬШАЯ КЛИНИКА (1–3 КРЕСЛА, МАНДАТЫ 8n, 8v)

> 🎯 ДО БОЛЬШИХ СЕТЕВЫХ КЛИНИК НАМ ЕЩЁ РАСТИ И РАСТИ!
> 
> Наш главный пользователь — соло-врач на аренде кресла (ИП, самозанятый) и небольшая частная клиника на 1–3 установки.
> 1. 90% пользователей частной стоматологии — это ВРАЧ и АДМИНИСТРАТОР (Мандат 8v). Врач лечит пациентов, администратор оформляет визиты и рассчитывает пациентов.
> 2. Принцип бесшумного бэк-офиса (Мандат 8v): Обеспечивающие процессы (учет расходников, стерилизация, отходы, дезинфекция) работают в тихом фоновом режиме. Запрещено навязывать персоналу пошаговые симуляторы, ручной ввод второстепенных параметров или интерактивные барьеры.
> 3. Пакетное списание материалов и отходов: Списание расходных материалов, препаратов и утилизация медотходов производятся автоматически по техкартам оказанных услуг либо пакетным списанием врачом или администратором без бюрократических комиссий.
> 4. Инструменты и кабинет готовы по умолчанию: В дневник приёма инструменты считаются стерильными и готовыми к работе согласно регламентам клиники по умолчанию. Врач не тратит время на рутинное сканирование упаковки.
> 5. Нормативная отчетность — фоновый автопилот: Все регламентные журналы формируются автоматически фоновыми службами для надзорных органов без интерактивной рутины.
> 6. Мягкий овердрафт склада (Zero Dead-Ends): Задержка накладной никогда не блокирует оказание помощи пациенту. Система ведет мягкий учет с отрицательным остатком партии.

---

## 🏗️ 1. Архитектура складского учета DENTE

Складской контур DENTE обеспечивает непрерывный партионный учет медикаментов, анестетиков, пломбировочных материалов, имплантационных систем и стерилизационных расходников в многофилиальной стоматологической клинике.

### 1.1. Структура базы данных (`apps/api/src/db/schema.ts`):
* **Таблица `inventory_items`**:
  * `id` — UUID первичный ключ
  * `organizationId` — Изоляция клиники / филиала
  * `name` — Клиническое наименование (например, «Артикаин 4% с адреналином 1:100 000»)
  * `sku` / `barcode` — Артикул, линейный штрихкод EAN-13 или DataMatrix
  * `category` — Категория (`anesthesia`, `implants`, `composites`, `endodontics`, `orthodontics`, `sterilization`, `disposables`)
  * `stockQuantity` / `currentQty` — Текущий физический остаток в базовых единицах (ампулы, карпулы, граммы, штуки)
  * `unitCostRub` — Себестоимость единицы в рублях/копейках
  * `minThreshold` — Неснижаемый аварийный остаток для автоматического заказа поставщику
* **Таблица `inventory_transactions`**:
  * `id` — UUID записи движения
  * `organizationId` — Изоляция филиала
  * `itemId` / `inventoryItemId` — Ссылка на материал
  * `visitId` — Привязка к приему Карта приёма (при автоматическом списании по техкарте)
  * `quantityChanged` — Дельта изменения (положительная при оприходовании, отрицательная при списании)
  * `transactionType` — Тип операции (`receipt`, `treatment_consumable`, `emergency_overdraft`, `disposal_sanpin`, `cso_sterilization`, `write_off`)
  * `isOverdraft` — Флаг списания при временном отсутствии накладной (мягкий овердрафт)
  * `notes` — Аудит-комментарий с фиксацией СанПиН, ФИО врача/администратора и номера акта

---

## 💉 2. Пакетное списание препаратов и медотходов (СанПиН 3.3686-21, Мандаты 8e, 8v)

> Клинический инвариант (The Hammer Master Prompt Раздел VII п. 4, СанПиН 3.3686-21 п. 3630 & Мандат 8v):  
> В частной стоматологии 90% пользователей — Врач и Администратор. Использованные ампулы, карпулы и одноразовые расходники утилизируются как медицинские отходы. Врач прямо из визита или Администратор на ресепшене списывает препараты пакетным списанием единолично БЕЗ бюрократических комиссий и без прерывания приёма.

### 2.1. Алгоритм списания (`ConsumablesBatchWriteoffModal.tsx`):
1. Врач или Администратор открывает окно списания (`apps/web/src/components/inventory/ConsumablesBatchWriteoffModal.tsx` или через фоновую утилиту `executeSeniorNurseDisposalActInBackground`).
2. Выбирает препарат из клинического справочника:
    Артикаин 4% с адреналином 1:100 000 (1.7 мл)*
    Артикаин 4% с адреналином 1:200 000 (1.7 мл)*
    Мепивакаин 3% без вазоконстриктора (1.7 мл)*
    Септанест 1:100 000 (1.7 мл)*
3. Указывает количество использованных единиц (по умолчанию 1 шт.).
4. Нажимает кнопку «Списать по техкарте (СанПиН)»:
   * Система автоматически формирует номер документа: `АКТ-КП-ГГГГММДД-ХХХ`.
   * Фиксирует класс опасности отходов: Класс Б (эпидемиологически опасные отходы).
   * Отправляет запрос на `POST /api/warehouse/:organizationId/quick-carpule-disposal` (поддерживается `backgroundMode: true` без всплытия лишних модалок).
   * Сохраняет акт утилизации без необходимости созыва комиссий.

### 2.2. Backend маршрут (`apps/api/src/routes/inventory/writeOffModules/writeOffSoftOverdraft.ts`):
* Маршрут: `POST /api/warehouse/:organizationId/quick-carpule-disposal`
* Полезная нагрузка:
  ```typescript
  {
    drugId: "articaine_100k",
    drugName: "Артикаин 4% с адреналином 1:100 000",
    carpulesCount: 2,
    nurseName: "Дежурный администратор / Врач",
    doctorName: "Д-р Волкова Е. С.",
    allowOverdraft: true
  }
  ```
* Ответ: статус `200 OK`, генерация акта `АКТ-КП-...`, отметка `singleSigner: true`, пункт «СанПиН 3.3686-21 п. 3630».

### 2.3. Невидимый бэк-офис обеспечивающих регламентов (Мандат 8v):
1. Фоновая генерация технических бланков:
   * Не требует от персонала пошагового прокликивания циклов;
   * Формируется автоматически в фоновом режиме бэкенда для проверок надзорных органов;
   * Обеспечивает 100% готовность документов без отвлечения от клинической работы.
2. Инструменты и кабинет готовы по умолчанию:
   * Врач у кресла лечит людей;
   * В дневнике приёма готовность инструментального набора гарантирована по умолчанию без рутинных подтверждений.

---

## ⚠️ 3. Мягкий овердрафт склада (Soft Overdraft Policy)

> Абсолютный запрет на саботаж лечения (Мандат 8e):  
> Задержка оприходования накладной бухгалтерией или администратором НЕ ИМЕЕТ ПРАВА блокировать операцию и спасение зуба. Запрещено выдавать ошибку «Недостаточно остатка на складе» и отказывать врачу во внесении препарата или завершении приема.

### 3.1. Принцип работы мягкого овердрафта:
1. Физический материал фактически доставлен поставщиком в клинику и лежит в кабинете у врача.
2. Бухгалтер или старшая медсестра еще не успели нажать кнопку «Провести накладную» в 1С или CRM.
3. При списании материала остаток уходит в минус:
   $$\text{newStock} = \text{currentStock} - \text{quantityDeducted} < 0$$
4. Система НЕ блокирует приём и не выбрасывает HTTP 400/422/500.
5. Бэкенд фиксирует транзакцию в БД:
   * `isOverdraft = true`
   * `transactionType = "emergency_overdraft"`
   * `deficitCount = Math.abs(newStock)`
   * Комментарий: `Списано под операцию, требуется оприходование (мягкий минусовой овердрафт партии: дефицит X ед.)`
6. Возвращается статус **`200 OK`** с мягким предупреждением (`warning`), информирующим складскую службу о необходимости оприходования входящей накладной.
7. При последующем проведении накладной положительный приход автоматически закрывает минусовой овердрафт.

### 3.2. Маршрут списания с овердрафтом:
* `POST /api/warehouse/:organizationId/soft-overdraft-deduct`
* Принимает `{ itemId, quantity, reason, visitId, allowOverdraft: true }`.

---

## 📋 4. Технологические карты (BOM — Bill of Materials)

Автоматическое списание медикаментов и расходных материалов при оказании услуг из Номенклатуры 804н.

### 4.1. Связка «Услуга 804н -> Состав расходников»:
* При завершении приема по протоколу Карта приёма система обращается к техкарте выполненных услуг (`apps/api/src/routes/inventory/consumables/index.ts`):
   А16.07.002 Наложение пломбы*: композит светового отверждения (0.2 г), бондинг (1 капля), травильный гель (0.1 мл), матрица секционная (1 шт.), клин фиксирующий (1 шт.), ватные валики (4 шт.), перчатки смотровые (1 пара).
   А16.07.030 Инструментальная и медикаментозная обработка корневого канала*: файл никель-титановый ротационный (износ 0.25 цикла), раствор гипохлорита натрия 3% (10 мл), раствор ЭДТА 17% (2 мл), эндодонтический шприц (1 шт.), бумажные штифты (3 шт.).
* Списание проводится в фоновом режиме без задержки закрытия приёма.

### 4.2. Скрытие микро-расходников от пациента (The Hammer Master Prompt Раздел VII п. 2):
* Из презентации плана лечения и сметы пациенту автоматически исключаются копеечные технические расходники (валики, слюноотсосы, салфетки, перчатки), чтобы не пугать пациента портянками из десятков микро-позиций. Вся технологическая себестоимость прозрачно заложена в стоимость основной медицинской услуги.

---

## 🔍 5. Маркировка МДЛП и Честный ЗНАК (DataMatrix GS1 2D)

Интеграция с государственной системой мониторинга движения лекарственных препаратов (ФГИС МДЛП) и системой маркировки «Честный ЗНАК».

### 5.1. Структура DataMatrix кода:
* Код маркировки содержит 4 обязательные группы:
  1. `AI 01` — GTIN (14 цифр)
  2. `AI 21` — Серийный номер упаковки (13 символов)
  3. `AI 91` — Идентификатор ключа проверки (4 символа)
  4. `AI 92` — Криптографический код проверки (криптохвост, 44 символа)
* Движок `parseChestnyZnakDataMatrix` (`@dental/shared`) валидирует корректность сканирования 2D-сканером.

### 5.2. Вывод из оборота:
* При списании маркированных лекарственных средств (анестетики, антибиотики) или имплантов код маркировки регистрируется в транзакции списания и передается в кассовый чек 54-ФЗ (Тег 1162 / 1163) либо списывается через регистратор выбытия / API МДЛП (`apps/api/src/routes/mdlp.ts`).

---

## 🔗 6. Карта файлов и компонентов

| Назначение | Файл / Компонент | Маршрут API / Функция |
| :--- | :--- | :--- |
| **Пакетное списание расходников смены и кресла в 1 клик (SSOT)** | [`ConsumablesBatchWriteoffModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/ConsumablesBatchWriteoffModal.tsx) | `POST /api/inventory/:orgId/shift-batch-deduct` (`useConsumablesBatchWriteoff`, Soft Negative Stock) |
| **Списание препаратов и медотходов (Врач / Админ)** | [`ConsumablesBatchWriteoffModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/ConsumablesBatchWriteoffModal.tsx) | `POST /api/warehouse/:orgId/quick-carpule-disposal` (`executeSeniorNurseDisposalActInBackground`, `ClinicalWriteoffQuickStrip`) |
| **Складской API & Овердрафт** | [`writeOffSoftOverdraft.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/inventory/writeOffModules/writeOffSoftOverdraft.ts) | `POST /api/warehouse/:orgId/soft-overdraft-deduct` |
| **Списание по техкартам (BOM)** | [`consumables/index.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/inventory/consumables/index.ts) | `POST /api/treatment-consumables/:visitId/deduct` |
| **Складской каталог и остатки** | [`inventory.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/inventory.ts) | `GET /api/inventory/items` |
| **Журналы СанПиН 257/у и ПСО 366/у в 1 клик** | [`SanpinRegisters.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sanpin/SanpinRegisters.tsx) | `POST /api/registers/autofill-shift`, `POST /api/sterilization/pso/quick-norm` |
| **Интеграция МДЛП Честный Знак** | [`mdlp.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/mdlp.ts) | `parseChestnyZnakDataMatrix()` |

---

## 📱 7. Модульная архитектура стилей склада (`inventoryStyles/`) и Apple HIG (Мандаты 8b, 8e, 8n)

* Декомпозиция монолита (Мандат 8b / 8zi): монолит `mobile-inventory.css` (795 строк) распилен на модули в `apps/web/src/styles/inventoryStyles/` (в здоровом диапазоне 100–250 строк). Исходный файл превращен в чистый шлюз импортов `@import` (15 строк).
* Apple HIG на смартфонах (390×844):
  * Верт. полоса остатка слева (`.mobile-inventory-stock-strip`): зелёный (в наличии), желтый (дефицит), красный (критический), алый (мягкий овердрафт).
  * Тач-таргеты `>= 44×44px` для работы врача в перчатках.
  * Кнопка камеры/сканера DataMatrix прямо в строке поиска (`.mobile-inventory-scanner-btn`).
  * 0px паразитного горизонтального скролла (`overflow-x: clip; max-width: 100vw;`).
  * Плавающая панель действий в Natural Thumb Zone (`.mobile-inventory-bottom-bar`).

---

## 🏛️ 8. Калиброванный каталог 7 колонок и упаковочные множители (Мандаты 8b, 8am, 8ze, 8al)

* **Калиброванные 7 колонок десктопной номенклатуры (SSOT в `WarehouseStockTable.tsx` и `InventoryView.tsx`)**:
  1. Наименование: Клиническое название препарата/материала, поставщик, упаковочный множитель.
  2. Категория: Анестетики, Терапия, Хирургия, Ортопедия, СИЗ и дезинфекция.
  3. Артикул: Код номенклатуры / SKU поставщика.
  4. Остаток: Текущий физический остаток в базовых единицах (при дефиците — янтарный бейдж «овердрафт» без блокировок, Мандат 8e/8n).
  5. Срок годности FEFO: Цветовая дифференциация (просрочено — розовая плашка, <30 дн. — янтарная плашка, норма — нейтральный текст).
  6. Себестоимость: Форматирование в рублях из целочисленных копеек (`amountKopecks`, Мандат 8wy).
  7. Действия: Вторичная кнопка «Списать» (нейтральная рамка `var(--line)`).
* **Упаковочные коэффициенты (`package_multiplier`)**:
  * В `packages/shared/src/inventory/inventoryUnitsSsot.ts` реализована двусторонняя конвертация упаковка $\leftrightarrow$ единицы (`convertInventoryUnit`) для партий анестетиков (пачка = 50 карпул), перчаток (пачка = 100 пар), игл (пачка = 100 шт.), коффердама (пачка = 36 пластин).
* 4-State Visual Proof (Мандат 8al):
  * ☀️ PC Light (1440×900): `docs/proofs/warehouse/warehouse_pc_light_1440x900.png`
  * 🌙 PC Dark (1440×900): `docs/proofs/warehouse/warehouse_pc_dark_1440x900.png`
  * 📱 Mobile Light (390×844): `docs/proofs/warehouse/warehouse_mobile_light_390x844.png`
  * 📱 Mobile Dark (390×844): `docs/proofs/warehouse/warehouse_mobile_dark_390x844.png`

---

> 📦 **Архив 1:1 (Batch 3, 2026-12-29):** закрытые Red Team / Fixer логи `§9–§24` (бывш. `L214–L602`) перенесены без потерь в [`.agents/_archive/WAREHOUSE_AND_SUPPLY_ARCHIVE.md`](./_archive/WAREHOUSE_AND_SUPPLY_ARCHIVE.md). В рутинной работе архив НЕ читать.

> 📦 **Архив 1:1:** закрытые отчёты `§25–§27` (бывш. строки `592..674`) перенесены без потерь в [`.agents/_archive/WAREHOUSE_AND_SUPPLY_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/WAREHOUSE_AND_SUPPLY_ARCHIVE.md).

---

## 28. Стек материалов клиники (`ClinicMaterialStack`) и политика разделения брендов (`Class A vs Class B`, `2026-12-28`)

> **Директива владельца (1:1 вербатим → [`CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md` §1 Вербатим 6](./architecture/v2-horizon/CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md)):** объявить реальную войну захардкоженным брендам (отличая рабочие справочники от мусора) и дать врачу-владельцу опционально указать при старте клиники или в настройках свой рабочий набор материалов (имплантаты, шовники, остеоматериал, мембраны, композиты и т.д.), чтобы он сквозно пробрасывался в планы, прайс, склад и подсказки ИИ.

### 28.1. Reuse-First SSOT (`8bs` — НЕ плодить вторую параллельную таблицу!)
Инвентаризация кода показала, что уровень врача **уже существует** в бою:
- Таблица [`doctor_clinical_style_profiles`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/v2v5ClinicalAiBrain.ts#L39) (`preferredAnesthesiaCode`, `preferredCompositeBrand`, `preferredImplantSystem`, `defaultMaterialsJson`, `stylePromptHint`).
- Сервис [`doctorClinicalStyleService.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/memory/doctorClinicalStyleService.ts) (`formatDoctorStylePromptHint` уже инжектится в ИИ-ассистент!).
- UI-карточка [`DoctorVoiceStyleCard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/settings-onboarding/sections/ai/DoctorVoiceStyleCard.tsx) (3 поля автосейва на `onBlur`: анестезия, композит, система имплантации).
- Потребитель [`threeTierPlanSynthesizer.ts:756-759`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/ai/threeTierPlanSynthesizer.ts#L756) (уже подставляет стиль врача в `"optimum"` тир).
- Хранилище скоуповых JSONB-настроек клиники [`clinic_settings_v2`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/settingsV2.ts#L25) (`scopeType IN ('org', 'branch', 'workstation', 'user')`, `settingKey`, `valueJson`).

**✅ Реализовано MVP (0 DDL, `0fc6568d6c`, `#6 8ef95c6b`, `11/11 ×2`, `4/4 ×2`, `16/16`, `3/3` мут. `KILLED`, `copy-slop 0/0`):**
- Канонический dot-ключ в `SETTINGS_REGISTRY` / `clinic_settings_v2`: **`clinical.materials.clinic_material_stack`** (по требованию `settingsRegistry.test.ts:44`; алиас `CLINIC_MATERIAL_STACK_LEGACY_ALIAS = "clinic_material_stack"`). Файлы: [`clinicMaterialStack.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/settings/clinicMaterialStack.ts), [`clinicMaterialStackService.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/settings/clinicMaterialStackService.ts) (fail-closed `clinics.id + organizationId`, `logger.warn` на битый JSON). Новых роутов нет — переиспользованы `GET /api/settings/v2/resolved` и `PUT /api/settings/v2/batch` (`doctor→403`, `illegalKey→400`).
- [`threeTierPlanSynthesizer.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/ai/threeTierPlanSynthesizer.ts): **`0` `straumann|nobel|emax|e-max|qwen3.6-27b`**, `resolveEffectiveMaterialStack` + `tierPrices` + нейтральные маркеры (`premium >= optimum`), модель из `ModelManifestV2`. [`agentChatRoutes.ts:572-604`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/agent/agentChatRoutes.ts#L572-L604): последовательный `await` в `tx`, подсказка строго в `dynamicContext` (KV-prefix byte-lock цел).
- *В работе:* `Fixer-ClinicMaterialStack-UI-And-Wizard` (`ClinicMaterialStackCard` + пропускаемый шаг `ClinicLaunchWizard` + 4-State PNG). *Открытые мелочи:* `applySettingsBatchUpdate` (`clinicSettingsEngine.ts:369`) без проверки `branch` `scopeId` к `clinics.organizationId` на записи; `threeTierPlanSynthesizer.ts:1049` `preferredCandidate` без `>= optimum`.

**Целевое расширение (0 новых таблиц, 0 DDL!):**
1. Заводим `settingKey: "clinical.materials.clinic_material_stack"` в существующей `clinic_settings_v2` (на уровне `org`, с опциональным переопределением на `branch`).
2. Строгий состав категорий (все поля **опциональны**; День 1 пустой стек = 100% рабочий и нейтральный!):
   - `implants` (тир `economy / optimum / premium` → ссылка на запись SKU-базы Класса A или свой текст);
   - `sutures` (шовный материал и калибры);
   - `boneGraftAndMembrane` (остеозамещающий материал, барьерная мембрана);
   - `compositesAndAdhesives` (композит, адгезив, протравка);
   - `anesthesia` (действующие вещества/формы/карпулы по умолчанию);
   - `ceramicsAndLab` (керамика/циркон/тип фиксации ЗТЛ);
   - `endoMaterials` (ротационные файлы, силер);
   - `hygieneMethod` (метод профгигиены).
3. **Единая иерархия резолва (SSOT):** **`DoctorClinicalStyleProfile` (личный выбор врача) → `ClinicMaterialStack` (филиал → клиника) → нейтральное клиническое наименование (`vendor-neutral clinical generic`)**.
4. **Сквозной проброс (wiring out, 0 хардкода):**
   - `threeTierPlanSynthesizer.ts`: **убрать** захардкоженный regex `:502` `/straumann|nobel|emax|e-max|циркон|микроскоп|премиум/i` (и `:330` `/emax/i`) → использовать `tier_prices` + `ClinicMaterialStack` + стиль врача; заодно убрать фолбэк модели `:831,893` `"qwen/qwen3.6-27b"` в пользу `ModelManifestV2`.
   - `service_catalog_items` / Прейскурант: опциональные подсказки коммерческого названия и привязка `tier_prices` без принудительного переписывания уже созданных услуг клиники.
   - `InboundWaybillModal`, `ImplantPassportCard`, быстрые BOM-пресеты: подставлять выбранные клиникой позиции первыми в списке (а без настроек — нейтральные клинические имена, см. R4 ниже).
   - ИИ `<turn_context>`: компактный блок активного стека клиники/врача, чтобы ассистент предлагал **ровно те** материалы, которыми реально работает эта клиника.
   - **UX (`8e`, 0 бюрократии):** необязательная карточка в Настройках клиники + опциональный пропускаемый шаг в стартовом мастере запуска клиники (`ClinicLaunchWizard`), без блокировок Primary CTA!

### 28.2. Политика разделения брендов (`Class A` vs `Class B`) + закрытие R4 (`localization-and-inv-badge`)
- **Класс A — ЗАКОННЫЕ рабочие справочники и входные парсеры (ОСТАВИТЬ, внести в явный allowlist `Guard-Hardener V25`!):** SKU-базы имплантов/винтов/торков (`implantSafetyEngine.ts`, `implantLibrary.ts`, `implantBrandTypes.ts`, `implantCatalogData.ts`, `implantTorqueSpecs.ts`, `canonicalSurgicalKits.ts`, `implantScrewSeedsKorean.ts`, `deductImplantScrew.ts`), входные классификаторы прайсов/речи/автоклавов (`categoryClassifiers.ts`, `textNormalizers.ts`, `dentalSpeechPhrasesSchemas.ts`, `autoclaveLogParser.ts`), карты миграции (`LEGACY_INVENTORY_NAME_MAP`).
- **Класс B — ЗАПРЕЩЁННЫЕ захардкоженные бренды (`6691186d56 → 069c2e04c5 → 74fd2d705c`, `65/251 → 47/92 → 38/60 → 8/11 → 7/10`, `classAExemptFiles: 127`!):** **`V28 74fd2d705c`** закрыл **12 незакрытых хвостов UI/portal/safety + `domainCatalog.ts:1997`** (МНН-замены с сохранением доз/`includes()`!) и добавил `+11` свойств в `BRAND_CLASS_B_PROP_RE` (`2/2` мут. `KILLED`, `0` новых FP). Оставшиеся **`7` ф. / `10` хитов** — строго в стоп-зонах (`inventory/techMaps/*`, `copilot/*`, `ImplantParametersGrid.tsx`). Хвост: латинский `Septanest` вне `COMMERCIAL_BRAND_CLASS_B_RE`.
- **✅ R4 + WarehousePhantoms R1–R3 + `ccf3dcbec9` + `bomSeeds` / `FEFO` CSV (`fef167b51f` `ACCEPT 9.7/9.8/9.7`, `4988d98db4`, `1e422469ab` `ACCEPT 9.8/9.8/9.7/9.6 | Текст 9.8/10`, `4b37493ec1`, `ccf3dcbec9`, `ac9bfcd3`):** пресеты [`InboundWaybillModal.tsx:133-136`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/InboundWaybillModal.tsx#L133) → **`Анестетик`, `Композит`, `Адгезив`, `NiTi-файлы`**; демо-БД `brandHits: 5 → 0`; **`?? 5/50/100` выжжены**, **`criticalThreshold: null` сквозной** в мапперах/сторе, `invoiceStatusAndApproval.ts:238`, `6` автосоздателях (`ccf3dcbec9` + фикс **`22P02`** в `procedureBomDefaultFallback.ts:80-90`) и **всех `18` `bomSeeds/*.ts` (`103` поля → `null`) + `seedRunner.ts:75-77` (`minQty: "0"`)** (`11/11 ×2`, `M1 KILLED`); CSV-заголовки `acceptanceWaybillCsvExport.ts:24` / `warehouseAuditCsvExport.ts:10` → `Статус_срока_годности` / `Статус срока годности` (`0` утечек `FEFO`, `57/57 ×2`, `M2 KILLED`). *Открытые хвосты:* `bomSeeds/*.ts` `defaultStockQty` (`20..1000`, отдельное решение для Zero-Seed Дня 1), `inventoryItemsTable.ts:41-44` (`.default("0")`), `acceptanceWaybillCsvExport.ts:42` (сырой английский `item.fefoStatus` + `reportsCsvExport.test.ts:390` `fefoStatus: "ok"`), живой сид `NDL-441`.
