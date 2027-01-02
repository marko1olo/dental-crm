# 📦 WAREHOUSE_AND_SUPPLY_ARCHIVE.md — 1:1 Архив закрытых отчётов `§25–§27`

> **Дата архивации:** `2026-12-27` (`HEAD = d6b246a825`, `DDL 0359 APPLIED`)
> **Источник:** `.agents/WAREHOUSE_AND_SUPPLY.md` (было `674` строк, перенесены строки `592..674` — закрытые отчёты Red Team волн `§25–§27`).
> **Живой файл:** [`../WAREHOUSE_AND_SUPPLY.md`](file:///C:/Clinic_MVP/dental-crm/.agents/WAREHOUSE_AND_SUPPLY.md).
> **Правило Закона №0:** архив в рутинной работе **НЕ читать** (только дописывать в конец).

---

## 🛡️ 25. Red Team Fixer Surgeon: Ликвидация прокси FEFO/BOM, целочисленные копеечные DTO и отложенное списание визита (Домен L) (Мандаты 8e, 8n, 8v, 8aa, 8bm, 8bf, 8bk)

* **Ликвидация узких прокси-файлов расстрельного списка (`git rm`)**:
  - `apps/api/src/services/inventory/fefo/deductionEngine.ts` удален (`git rm`). Вызовы переведены напрямую на канонический шлюз `fefoModules/index.js` в `fefoStockService.ts` и `fefo/index.ts`.
  - `apps/api/src/services/inventory/defaultBomSeeds.ts` удален (`git rm`). Все потребители (`procedureRuleRoutes.ts`, `applyProcedureConsumablesDeduction.ts`, `statutoryBomResolver.ts`, `inventoryAutoDeduct.test.ts`) переведены на прямой импорт из `./bomSeeds/index.js`.
* **Целочисленные копеечные поля в DTO и защита от float-погрешностей (Мандат 8bm)**:
  - В `packages/shared/src/inventory/consumables.ts` схемы `consumableLinkDetailedSchema`, `linkOptionsTreatmentSchema`, `linkOptionsItemSchema`, `stockDeductionRecordSchema`, `requiredMaterialItemSchema`, `inventoryAlertItemSchema`, `inventoryAlertSummarySchema` дополнены целочисленными полями `unitCostKopecks: z.number().int()`, `totalCostKopecks: z.number().int()`, `priceKopecks: z.number().int().optional()`, `totalValuationKopecks: z.number().int()`.
  - Устаревшие рублевые float-поля помечены `@deprecated`, добавлены типобезопасные конверсионные хелперы `getConsumableUnitCostKopecks`, `getConsumableTotalCostKopecks`, `getConsumablePriceKopecks`, `calculateRecipeEstimatedCostKopecks` без накапливающего деления на 100.
  - В `recipeRowMapper.ts` строки маппинга переведены на копеечные расчеты `rublesToKopecks`.
* **Ликвидация жесткого HTTP 400 при списании расходников приёма (Мандаты 8e, 8v, 8aa)**:
  - В `apps/api/src/routes/visits/visitConsumablesRoutes.ts` перехват ошибки списания в блоке `catch` больше не блокирует завершение приёма пациента и не возвращает HTTP 400. Возвращается статус `200 OK` с полезной нагрузкой `{ success: false, deferred: true, warning: "Списание отложено в бэк-офис", error: "ConsumablesDeductionFailed" }`. Приём у кресла 100% автономен.
  - В `visitConsumablesRoutes.ts` обеспечена строгая передача `unitCostKopecks` в `executeFefoBatchDeduction`.
* **Автоматический клиринг овердрафта склада при приходе накладной**:
  - В `apps/api/src/routes/inventory/supplierInvoices/invoiceStatusAndApproval.ts` подтверждено корректное гашение отрицательного остатка: `deficit = currentStock < 0 ? Math.abs(currentStock) : 0`, автоматическое списание дефицита из принятой партии и инкремент счетчика `overdraftResolvedCount`.
* **Машинные гейты и верификация**:
  - `packages/shared/src/tests/inventoryReorderEngine.test.ts`: 14/14 PASS (Exit Code 0).
  - `packages/shared/src/tests/treatmentConsumables.test.ts`: 12/12 PASS (Exit Code 0).
  - `apps/api/src/tests/routes/visitConsumablesSoftOverdraft.test.ts`: 2/2 PASS (Exit Code 0).
  - `apps/api/src/tests/routes/inventoryAutoDeduct.test.ts`: 3/3 PASS (Exit Code 0).
  - `packages/shared/src/tests/inventoryMaterialsSsot.test.ts`: 7/7 PASS (Exit Code 0).
  - `packages/shared/src/tests/inventoryFifoTracking.test.ts`: 7/7 PASS (Exit Code 0).

---

## 🛡️ 26. Red Team Fixer Surgeon: Сохранение точности дробных доз, суверенитет Soft Negative Stock и Tier 1 BOM SSOT (Мандаты 8v, 8e, 8n, 8bm, 8bf, 8bk, 8bo)

* **Ликвидация усечения дробных доз препаратов при приёмке накладных (Мандат 8bm)**:
  - В `apps/api/src/routes/inventory/supplierInvoices/invoiceStatusAndApproval.ts:216` ликвидировано усечение дробных доз через `Math.round(item.quantity * multiplier)`.
  - Внедрена формула `Number((item.quantity * multiplier).toFixed(3))`, сохраняющая 3 знака после запятой в полном соответствии с физической DDL-колонкой PostgreSQL `numeric(10, 3)`. Дробные дозировки анестетиков (0.355 мл), шовного материала и костных гранул больше не округляются в 0.
* **Суверенитет Soft Negative Stock в каталоге номенклатуры (Мандаты 8v, 8n)**:
  - В `apps/api/src/routes/inventory/itemCatalog/itemCatalogMutations.ts:228-232` (обработчик `handleUpdateInventoryItem`) и строках `328-331` (`handlePatchInventoryItem`) полностью удалено обнуление отрицательного остатка через `Math.max(0, stockQuantity)`.
  - Отрицательный остаток сохраняется честно в виде строки `String(stockQuantity)` без стирания клинического овердрафта при обновлении цен или карточек номенклатуры.
  - В `apps/api/src/routes/inventory/types.ts` схема `inventoryUpdateBodySchema` скорректирована с `.nonnegative()` на `.finite().optional()`, что снимает искусственную блокировку обновления номенклатуры, находящейся в клиническом минусе.
* **Каноническая идемпотентность накладных через таблицу idempotency_keys (Мандат 8bo)**:
  - В `invoiceStatusAndApproval.ts:76-94` устранена хрупкая проверка через полнотекстовый поиск `LIKE %[idempotency:...%` в заметках.
  - Внедрен прямой селективный запрос к канонической таблице `idempotency_keys` по составному ключу `(clinic_id, key)` с возвратом реплей-ответа и записью транзакции в строки `456-467`.
* **Сквозная идемпотентность и fail-safe списания у кресла (Мандаты 8e, 8v, 8bo)**:
  - В `apps/api/src/routes/visits/visitConsumablesRoutes.ts:68-94` реализован парсер и валидатор клиентских заголовков `Idempotency-Key` (RFC 9562 UUIDv7 / UUID).
  - В строках `136-177` запросы повторного списания с идентичным ключом дедуплицируются через таблицу `treatment_consumable_deductions` с возвратом кешированного ответа и флагом `alreadyProcessed: true`.
  - В строках `340-350` обеспечен fail-safe перехват ошибок списания с возвратом `200 OK` и флагом `deferred: true`, гарантирующий бесперебойное завершение приёма врачом.
* **Консолидация каскада BOM строго к Tier 1 Canonical SSOT (Мандат 8bf)**:
  - В `apps/api/src/services/treatmentConsumables/applyProcedureConsumablesDeduction.ts:123-207` ликвидирован 4-уровневый split-brain каскад чтения из устаревших таблиц.
  - Каскад сведен строго к Tier 1 (`procedure_tech_cards` + `procedure_tech_card_items`) с чистым фоллбэком на статутные рецептуры `CANONICAL_PROCEDURE_RECIPES` и `DEFAULT_804N_BOM_SEEDS`. Удалены запросы к устаревшим таблицам `treatment_consumables` и `procedure_material_rules`.
* **Устранение сбоя синтаксиса UUID в резолвере техкарт**:
  - В `apps/api/src/routes/inventory/consumables/techCardNormHandlers.ts:122-135` запрос к `serviceCatalogItems.id` защищен хелпером `isValidUuid(body.catalogItemCode)`, предотвращая фатальный сбой PostgreSQL `invalid input syntax for type uuid` при передаче строковых кодов прейскуранта (например, `A16.07.002.001`).
* **Очистка маршрутов и Zod-дверей (Мандат 8bq)**:
  - В `apps/api/src/routes/inventory/writeOffModules/writeOffBatchDeduction.ts` ликвидированы 12 избыточных псевдонимов маршрутов, оставлены канонические эндпоинты `shift-batch-deduct`, `shift-deduct`, `batch-writeoff`.
  - Во всех входящих схемах `apps/api/src/routes/inventory/types.ts` включен модификатор `.strict()`.
* **Машинные гейты и верификация (Exit Code 0)**:
  - `apps/api/src/tests/routes/inventoryFixerSurgeonWarehouseSuite.test.ts`: 4/4 PASS (100% точность).
  - `apps/api/src/tests/routes/visitConsumablesWriteoffIdempotency.test.ts`: 7/7 PASS.
  - `apps/api/src/tests/routes/treatmentConsumables.test.ts`: 5/5 PASS.
  - `apps/api/src/tests/routes/inventoryBatchWriteoffAndPatch.test.ts`: 7/7 PASS.
  - `apps/api/src/tests/routes/inventoryRedTeamBOMAndInvoices.test.ts`: 3/3 PASS.
  - `apps/api/src/tests/concurrency/inventoryStockDeductionStress.test.ts`: 3/3 PASS (20 параллельных приёмов без дедлоков).
  - `npm run check:doors`: Single-Door Guardian PASS (0 клонов модалок, 100% Zod дверей защищены).
  - `npm run check:diff`: 0 запрещенных костылей (as any, !, float money).
  - `npx tsc -p apps/api/tsconfig.json --noEmit` в доменах склада и списания: 0 ошибок компилятора.

---

## 🛡️ 27. Red Team Fixer-5A: Устранение дедлоков `40P01`, закрытие `permission: "public"`, потоковый экспорт и честные `*Kopecks`-контракты

* **Анти-дедлок блокировок (P1-1.1 / P1-2.3)**:
  - В `unifiedStockDeductionEngine.ts` и `bactericidalShiftAutopilotHandler.ts` перед `.for("update")` добавлен детерминированный `.orderBy(asc(...id))`.
  - В `sterilizationConsumablesDeduction.ts` устранена поштучная блокировка в цикле; внедрена единая отсортированная батч-блокировка `inventoryItems` (`ORDER BY id ASC FOR UPDATE`) и `stockBatches` (`ORDER BY expiration_date ASC, id ASC FOR UPDATE`), удалён мёртвый импорт `db`.
  - В `labOrderBatchPatchHandler.ts` добавлена `.strict()`-валидация схемы, дедупликация и сортировка `orderIds`, пакетная блокировка `ORDER BY id ASC FOR UPDATE`, единый пакетный `UPDATE ... WHERE inArray(...)` и пакетная запись `labOrderEvents`.
- **Миграция `permission: "public"` и `READ ONLY` TX (P1-1.2 / P1-4.2)**:
  - Маршруты `sanpin/sterilizationRoutes.ts`, `lab/ordersCrudRoutes.ts`, `lab/pipelineRoutes.ts`, `imaging/dicomRoutes.ts` и `pricelist/routeHandlers.ts` переведены с `permission: "public"` и сырых `app.post`/`app.delete` на `defineTenantQuery` (`READ ONLY`) и `defineStreamRoute` с явными RBAC-правами (`inventory.*`, `clinical.*`, `workstation.*`, `settings.*`).
  - `pricelistReadQueries.ts` и `pricelistBomQueries.ts` переведены на `withTenantReadCtx(..., externalTx?)`, `procedureApplyDeductionHandler.ts` — на `withTenantWriteCtx`.
  - В `imagingHelpers.ts` удалён захардкоженный UUID-фолбэк для `DENTAL_STATE_PERSISTENCE=off`.
  - В `imagingWorkbenchBundles.ts` и `cbctRoutes.ts` проброшен `tx: TenantDb` без повторного открытия `withTenantCtx` (безопасность при `pg.Pool max: 1`); в `chunkedUploadRoutes.ts` добавлен лимит `MAX_HEIC_DECODE_BYTES = 64 МБ` перед `fs.readFile` и логирование `request.log.warn` во всех `.catch`.
- **Автономия ЗТЛ, часовые пояса, копейки и потоки (P1-2.2 / P2)**:
  - `labOrderInsertDb.ts` детерминированно резолвит активного специалиста клиники при незаданном `doctorId` или дефолтном плейсхолдере `"Врач-ортопед"`, сохраняя `doctor_not_found` для несуществующего явного UUID `doctorId`.
  - `labOrderMarkInstalledHandler.ts` требует клиентский `Idempotency-Key` (400 `IdempotencyKeyRequired` при отсутствии).
  - `bactericidalShiftAutopilotHandler.ts`, `handleUnsealKraftPackage.ts` и `labOrderMarkInstalledDb.ts` переведены с UTC-даты на локальный `clinicTimeZone`.
  - В `stornoBatchRestoration.ts` тип `PreferredBatchAllocation.batchId` исправлен на `string | null` без `as unknown as string`.
  - `serviceCatalogItemSchema`, `pricelistReadQueries.ts`, `pricelistWriteMutations.ts`, `settings/types.ts` и `procedureApplyDeductionHandler.ts` дополнены целочисленными `*Kopecks`-полями; `handleExportPricelist` переведён на потоковую keyset-выборку `getServiceCatalogBatchForOrganization`; `parseOds` ограничен по строкам (`MAX_ODS_ROWS_PER_SHEET = 50_000`) и выбранному листу.

---

## 📦 Архивный блок (Batch 3, `2026-12-29`) — перенос 1:1 из `.agents/WAREHOUSE_AND_SUPPLY.md`

<!-- archived-range: L214-L602 -->
## 🧹 9. Инквизиторская зачистка сирот и канонический SSOT контур (Мандаты 8bd, 8ap, 8x, 8zg)

* **Ликвидация 68 файлов-клонов и сирот (`git rm`)**:
  * Удалены устаревшие дубликаты `consumablesRoutes/` (5 файлов), `inboundModal/` (13 файлов), `inboundWaybill/` (10 файлов), `shiftBatchModules/` (14 файлов), `batchWriteoffTypes.ts` (1 файл), устаревшие UI-компоненты `acceptanceWaybills/` (8 файлов), мертвые сироты старого списания `writeoff/` (15 файлов).
  * Устранены устаревшие шимы с чужими брендами и номерами приказов: `identMaterialWriteoffEngine.ts` и `default804nBomCatalog.ts` переведены на канонические SSOT `clinicalMaterialWriteoffEngine.ts` и `defaultServiceBomCatalog.ts`.
* Сквозная замена потёмкинских симуляторов:
  * В `DirectWarehouseLauncher.tsx` ин-мемори мокап `WarehouseStudioModal` заменен на канонический боевой `InventoryView` с реальным Fastify API и PostgreSQL 18.
* Очистка от дев-жаргона:
  * Устранена утечка «(Мандат 8n)» в пользовательском интерфейсе (`BatchWriteoffShiftStats.tsx`) и аудит-логах транзакций БД (`useConsumablesBatchWriteoff.ts`, `shiftBatchExecution.ts`).

---

## 🚀 10. Тотальная хирургия дубликатов Склада и Расходников (34 файла-клона снесено через `git rm`)

* **Ликвидировано 34 паразитных файла-клона через `git rm` (Мандаты 8bd, 8ap, 8x)**:
  1. Дубликаты студий: `WarehouseHubModal.tsx`, `WarehouseHubStudioModal.tsx`, `WarehouseManagerModal.tsx`.
  2. Дубликаты списаний: `ShiftBatchDeductionModal.tsx`, `ShiftBatchWriteoffModal.tsx`, `WarehouseBatchWriteoffModal.tsx`, `writeoff/ClinicalWriteoffModal.tsx`.
  3. Дубликаты накладных: `AcceptanceWaybillsModal.tsx`, `WarehouseInboundInvoiceModal.tsx`, `InventoryInboundInvoiceModal.tsx`.
  4. Шимы каталога и таблиц: `InventoryStockTable.tsx`, `components/InventoryStockTable.tsx`, `WarehouseItemsTable.ts`, `inventoryCatalogData.ts`.
  5. *Мертвый кластер `warehouseManagerModules/` (9 файлов)*: `WarehouseManagerActPreview.tsx`, `WarehouseManagerFooter.tsx`, `WarehouseManagerHeader.tsx`, `WarehouseManagerTable.tsx`, `WarehouseManagerToolbar.tsx`, `index.ts`, `types.ts`, `useWarehouseManagerLogic.ts`, `warehouseManagerPresets.ts`.
  6. *Мертвый кластер `deductionModalModules/` (9 файлов)*: `DeductionModalContextBar.tsx`, `DeductionModalFooter.tsx`, `DeductionModalHeader.tsx`, `DeductionModalItemRow.tsx`, `deductionCalculationUtils.ts`, `deductionModalTypes.ts`, `standardTherapistKit.ts`, `useConsumablesConfirmation.ts`, `useConsumablesDeductionLogic.ts`.
  7. *Мертвый кластер `acceptanceWaybills/` (5 файлов)*: `acceptanceWaybillsPrintExport.ts`, `useAcceptanceWaybillsApiPoster.ts`, `useAcceptanceWaybillsItemsManager.ts`, `useAcceptanceWaybillsState.ts`, `waybillApiSender.ts`.
* Утвержденные единые канонические SSOT:
  * 🏛️ Складской экран: [`InventoryView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/InventoryView.tsx) и [`WarehouseStockTable.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/WarehouseStockTable.tsx) (калиброванные 7 колонок, FEFO, Soft Overdraft, Apple HIG).
  * ⚡ Списание расходников приёма и смены: [`ConsumablesBatchWriteoffModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/ConsumablesBatchWriteoffModal.tsx) (270 строк, 1 клик по нормам техкарт, автономия врача, 0 блокировок).
  * 📋 Приходные накладные поставщиков: [`InboundWaybillModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/InboundWaybillModal.tsx) (458 строк, партионный учет FEFO, сканер кодов, автоприход).
  * 📊 Таблица складских остатков: [`WarehouseStockTable.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/WarehouseStockTable.tsx) (калиброванные 7 колонок, подсветка сроков).
  * 🖥️ Экран склада: [`InventoryView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/InventoryView.tsx) и лаунчер [`DirectWarehouseLauncher.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/DirectWarehouseLauncher.tsx).
* Искоренение советского канцелярита форм (Мандат 8x):
  * Ликвидированы технические метки «ТОРГ-12», «М-11», «0504230» в кнопках и UI; внедрены живые медицинские термины («Приходная накладная», «Акт списания материалов»).
* **4-State Visual Proof на живом приложении (100% личный осмотр через `read_file`)**:
  * ☀️ PC Light (1440×900, 138 KB): `docs/proofs/warehouse/01_warehouse_stock_table_pc_light.png`
  * 🌙 PC Dark (1440×900, 136 KB): `docs/proofs/warehouse/02_warehouse_stock_table_pc_dark.png`
  * ☀️ Mobile Light (390×844 Apple HIG, 126 KB): `docs/proofs/warehouse/03_warehouse_stock_mobile_light.png`
  * 🌙 Mobile Dark (390×844 Apple HIG, 126 KB): `docs/proofs/warehouse/04_warehouse_stock_mobile_dark.png`

---

## 🛡️ 11. Red Team Хирург-Чинильщик: Зачистка 25 сирот и калибровка каталога (Мандаты 8bd, 8ap, 8x, 8ze)

* **Ликвидация 25 мертвых файлов-сирот через `git rm`**:
  1. `InventoryStockTableRow.tsx`
  2. `InventoryMobileCards.tsx`
  3. `WarehouseStockMobileCards.tsx`
  4. Папка `stockTable/` (6 файлов): `StockTableBody.tsx`, `StockTableHeader.tsx`, `StockTableEmptyState.tsx`, `StockTablePaginationRow.tsx`, `types.ts`, `useInventoryTableState.ts`.
  5. Папка `stockTableRow/` (5 файлов): `StockRowActionsCell.tsx`, `StockRowFefoCell.tsx`, `StockRowNameCell.tsx`, `StockRowStockCell.tsx`, `stockRowViewModel.ts`.
  6. Папка `mobileCards/` (11 файлов): `MobileCardsEmptyState.tsx`, `MobileSheetBarcodeScanner.tsx`, `MobileSheetHeader.tsx`, `MobileSheetStepper.tsx`, `MobileStockActionSheet.tsx`, `MobileStockCard.tsx`, `MobileStockCardHeader.tsx`, `MobileStockCardMenu.tsx`, `MobileStockCardStats.tsx`, `types.ts`, `useMobileCardsState.ts`.
  7. Очищен сиротский экспорт из `apps/web/src/components/inventory/index.ts`.
* Устранение 4 дефектов боевого кода:
  1. `inventoryDeductionRunner.ts:225`: Заменен канцелярит «в карте 043/у» на чистый медицинский русский «в медицинской карте».
  2. `WarehouseCatalogView.tsx:130, 150`: Кнопки «Оприходовать» и «Списать расходники за смену» приведены к Apple HIG высоте `h-11 sm:h-8 min-h-[44px] sm:min-h-[32px]`.
  3. `WarehouseCatalogView.tsx:182`: `truncate leading-tight` заменен на `break-words leading-snug` для предотвращения обрезания длинных наименований препаратов.
  4. `WarehouseStockTable.tsx:219`: Нестандартный `focus:outline-hidden` заменен на канонический `focus:outline-none`.
* Верификация тестов и скриншот-гейт:
  * Все 61 файл тестов склада в `apps/web/src/components/inventory/__tests__/` (240 тестов) пройдены со 100% успехом (Exit Code 0).
  * API-тест демона `apps/api/src/services/daemons/sanpinAndInventory.test.ts` (17 тестов) пройден с Exit Code 0.
  * `npm run check:encoding` чист (22 606 файлов).
  * 4-State Proofs сняты на живом приложении, размер каждого $\ge 125$KB, лично отсмотрены через `read_file`.

---

## 🎖️ 12. Red Team Хирург-Чинильщик: Полная ликвидация DEF-WARE-01..05, форм Госкомстата и комиссий (Мандаты 8bd, 8x, 8zg, 8bi, 8bj, 8e, 8n)

* **Ликвидация мертвого сиротского кластера `WarehouseOverviewTab` (`git rm`)**:
  1. `WarehouseOverviewTab.tsx`
  2. `overviewTab/WarehouseOverviewKpiBar.tsx`
  3. `overviewTab/WarehouseOverviewTable.tsx`
  4. `acceptanceWaybills.css`
  5. Очищен реэкспорт из `apps/web/src/components/inventory/index.ts`.
* Замена советских форм Госкомстата на легкие медицинские бланки клиники (DEF-WARE-01):
  * ИНВ-3 (ОКУД 0317004) -> «Инвентаризационная ведомость остатков материалов».
  * ИНВ-19 (ОКУД 0317019) -> «Сличительная ведомость инвентаризации материалов».
  * ТОРГ-16 (ОКУД 0330216) -> «Акт списания материалов клиники».
  * ТОРГ-12 Госкомстата 1998 г. -> «Приходная накладная материалов клиники».
  * ТОРГ-13 (ОКУД 0330213) -> «Накладная перемещения материалов».
  * ТОРГ-2 -> «Акт расхождения при приемке материалов».
  * М-11 (ОКУД 0315003) -> «Требование на выдачу материалов клиники».
  * ОКУД 0504230 -> «Акт списания материалов клиники».
* Ликвидация комиссий из 4 человек (DEF-WARE-02):
  * В `warehouseCommissionPresets.ts` и `warehouseInventoryPrintForms.ts` устранена советская комиссия из 4 человек со строгим председателем; утверждение проводится единолично материально ответственным лицом (МОЛ).
* Искоренение спек-дампинга «без комиссии из 3 человек» (DEF-WARE-03):
  * Из кнопок, тулбаров, тултипов и тостов (`SeniorNurseDisposalActFooter.tsx`, `SeniorNurseDisposalPassportBar.tsx`, `useSeniorNurseDisposalActLogic.ts`, `packageWriteoffExecution.ts`, `WarehousePackageButtons.tsx`) вычищен дев-жаргон. Лейблы приведены к чистому клиническому языку («Утвердить акт списания», «Единоличное утверждение МОЛ»).
* 4-State Visual Proofs:
  * ☀️ PC Light (1440×900, 138 KB): `docs/proofs/warehouse/01_warehouse_stock_table_pc_light.png`
  * 🌙 PC Dark (1440×900, 137 KB): `docs/proofs/warehouse/02_warehouse_stock_table_pc_dark.png`
  * 📱 Mobile Light (390×844, 203 KB): `docs/proofs/warehouse/03_warehouse_stock_mobile_light.png`
  * 🌙 Mobile Dark (390×844, 201 KB): `docs/proofs/warehouse/04_warehouse_stock_mobile_dark.png`

---

## 🛠️ 13. Red Team Fixer: Ликвидация советского канцелярита, дедупликация shared и токенизация HIG (Мандаты 8bd, 8x, 8am, 8v, 8bi, 8bj)

* **Шаг 1: Дедупликация экспорта `@dental/shared`**:
  * В `packages/shared/src/index.ts` удален паразитный дубликат строки 221 (`export * from "./warehouse/index.js"`).
* **Шаг 2: Ликвидация пустой директории `components/warehouse`**:
  * Тест `warehouseModularFacade.test.ts` перенесен в каноническую директорию `apps/web/src/tests/warehouseModularFacade.test.ts`.
  * Пустая директория `apps/web/src/components/warehouse/` удалена из Git (`git rm`).
* Шаг 3: Искоренение советских форм Госкомстата и кодов ОКПО:
  * В `useWarehouseInventoryState.ts` советские наименования Госкомстата («Печать ИНВ-3», «Печать ИНВ-19», «Печать ТОРГ-16») заменены на чистый медицинский язык: «Ведомость инвентаризации остатков», «Акт сличительной ведомости» и «Акт списания материалов клиники».
  * Устранены советские коды ОКПО и искусственные комиссии из бланков инвентаризации.
  * В `warehouseInventoryPrintForms.ts` и `printMaterialWaybill.ts` заголовки обновлены до чистого клинического языка: «Требование-накладная на выдачу материалов», «Инвентаризационная ведомость остатков», «Акт сличительной ведомости».
* Шаг 4: Замена хардкодных цветов на дизайн-токены HIG:
  * `WarehouseStockTable.tsx`: кнопки и рамки переведены на `var(--danger)` и `var(--danger-soft)`.
  * `InventoryStockAdjustForm.tsx`: дефицит и кнопки списания переведены на `var(--danger)`.
  * `BatchTrackingItemCard.tsx`: бейджи и кнопки списания просрочки переведены на `var(--danger)` и `var(--teal)`.
  * `BatchWriteoffShiftStats.tsx`: хардкодные amber-стили переведены на `var(--warning)` и `var(--warning-soft)`.
  * `ClinicalWriteoffQuickStrip.tsx`: пакет гигиены переведен на `var(--teal)` / `var(--primary)`.
* Шаг 5: Инвариант мягкого овердрафта по Мандату 8v:
  * В `packages/shared/src/inventory/procedureBom/types.ts` рудимент `preventNegativeStock` помечен `@deprecated`, а `softNegativeStockAllowed: true` гарантирован как безусловный дефолт CRM.
* Машинные гейты и 4-State Visual Proofs:
  * `npm run check:encoding`: 0 ошибок (20 970 файлов проверено).
  * `npm run check:buttons` и `npm run check:react-hooks`: 0 нарушений (Exit Code 0).
  * `npm run check:css-tokens`: Exit Code 0.
  * Полный пакет тестов склада (61 файл, 222 теста) в `apps/web/src/components/inventory/__tests__/`: Exit Code 0.
  * 4 скриншота высокого разрешения (Light/Dark x PC/Mobile) лично отсмотрены через `read_file`.

---

## ⚔️ 14. Red Team Fixer: Ликвидация двойного списания, галлюцинаций смены и снос межскладских грузовиков (Мандаты 8bd, 8bi, 8bj, 8e, 8n)

* Ликвидация 200% двойного списания расходников:
  * В `apps/web/src/store/inventoryStore.ts` добавлен параметр `skipNetworkSync?: boolean`.
  * В `apps/web/src/components/inventory/deductionModules/bomDeductionNetworkSync.ts` вызов `deductStock` переведен на локальное оптимистичное обновление (`skipNetworkSync: true`), а единый сетевой вызов идет через `/api/inventory/:orgId/auto-bom-deduct`.
* Искоренение галлюцинаций смены и мутаций БД при чтении:
  * В `apps/api/src/services/treatmentConsumables/shiftBatch/shiftSummaryQueries.ts` удалены вымышленные процедуры и fallback `todaysVisits.length || 8`.
  * Удалена мутация БД (`tx.insert`) из GET-запроса смены. При отсутствии визитов возвращается честный нулевой отчет (`completedVisitsCount: 0`, `breakdown: []`).
  * В `apps/web/src/components/inventory/writeoff/useConsumablesBatchWriteoff.ts` мок с 12 визитами заменен на честный нулевой Empty State.
* **Снос потемкинских грузовиков и сирот (`git rm`)**:
  * Удалена симуляция межскладской логистики: `apps/web/src/components/inventory/transfers/` (33 файла, фальшивые статусы диспетчера и ТОРГ-13).
  * Удален синтетический каталог-симулятор `warehouseCatalogData.ts` (327 строк моков).
  * Удален сервис-дубликат `apps/api/src/services/treatmentConsumableDeductionService.ts` с объединением в канонический `TreatmentConsumablesService`.
* Искоренение микрофизики стекла и советских бланков:
  * В `packages/shared/src/warehouse/autoVisitBomEngine.ts` ликвидирован симулятор веса осколков стекла карпул (`calculateClassBWasteWeightKg`).
  * Печатные формы очищены от бланков Госкомстата (ИНВ-3, ИНВ-19, ТОРГ-12, ТОРГ-16, М-11) и переведены на чистую медицинскую терминологию («Инвентаризационная ведомость остатков материалов», «Сличительная ведомость материалов клиники», «Приходная накладная материалов клиники»).

---

## 🔬 15. Red Team Fixer: Домен №39 «Стерилизация, автоклавы, журналы СанПиН 3.3686-21, азопирамовые пробы и крафт-пакеты» (Мандаты 8bd, 8e, 8n, 8x, 8am, 8bj, 8al)

* **ДЕФЕКТ №1: Идемпотентная привязка крафт-пакетов к медицинской карте (`kraftDiaryLink.ts`)**:
  * Ликвидирована фиктивная заглушка `attachKraftPackageToDiary`, игнорировавшая данные пакета.
  * Реализовано бесшовное связывание реквизитов автоклава, цикла, индикатора и крафт-пакета со структурированным полем `appliedMaterials` (SOAP протокола) и строковыми представлениями дневника приёма.
  * Гарантирована строгая идемпотентность: повторное сканирование одного и того же пакета не дублирует запись стерилизации в медкарте.
* **ДЕФЕКТ №2: Строгая валидация парсера штрихкодов (`kraftBarcodeParser.ts`)**:
  * Устранен ложно-положительный результат `isValid: true` при пустых или пробельных строках.
  * Пустой ввод детерминированно возвращает `isValid: false`, `isExpired: true`, `errorMessage: "Штрихкод крафт-пакета не указан или пуст."`.
* **ДЕФЕКТ №3: Токенизация и ликвидация хардкода `#334155` (Мандат 8am)**:
  * В `SterilizationBatchCycleModal.tsx`, `SanPinSterilizationJournal.tsx`, `CleaningControlTab.tsx` и `sanpin.css` ликвидирован хардкод `dark:border-[#334155]` и `divide-[#334155]`. Все контуры переведены на семантический токен `var(--line)`.
* ДЕФЕКТ №4: Осознанная селекция сирот (Мандат 8bj):
  * Удалены реальные сироты (`SanpinUvAndCleaningRegisterTab.tsx` — 8-строчный дублирующий фасад, заменен прямым реэкспортом `UvAndCleaningTab`, и `SanpinUvAndCleaningSubHeader.tsx` с 0 импортов).
  * Подтверждена неприкосновенность активных модулей печати и журналов (`autoclaveMonthlyJournalPrint.ts`, `AutoclavePrintHelpers.ts`, `bactericidalShiftHelpers.ts`, `generalCleaningPrintHelpers.ts` и др.), используемых боевым интерфейсом.
* Машинные гейты и 4-State Visual Proofs (Мандат 8al):
  * Все тесты СанПиН (14 в `sanpinAutoInventory.test.ts`, 14 в `sanpinInventoryAutopilot.test.ts`, 9 в `sterilization043QuickScannerLink.test.ts`, 30 в `sanpin.test.ts`, 310 в `apps/web/src/components/sanpin/__tests__/`) — 100% GREEN (Exit Code 0).
  * `npm run check:encoding`: 0 ошибок (20 140 файлов проверено).
  * Сняты и лично отсмотрены через `read_file` 4 скриншота высокого разрешения в `docs/proofs/sanpin/`:
    * ☀️ PC Light (1440×900, 127 KB): `01_sanpin_studio_pc_light_1440x900.png`
    * 🌙 PC Dark (1440×900, 162 KB): `02_sanpin_studio_pc_dark_1440x900.png`
    * 📱 Mobile Light (390×844, 166 KB): `03_sanpin_studio_mobile_light_390x844.png`
    * 🌙 Mobile Dark (390×844, 175 KB): `04_sanpin_studio_mobile_dark_390x844.png`

---

## 🔒 16. Red Team Fixer Surgeon: Ликвидация угроз дедлоков PostgreSQL (40P01), транзакционность каталога и копеечный расчет по Мандату 8bm (Мандаты 8e, 8n, 8v, 8bm, 8be)

* ДЕФЕКТ №1: Предотвращение дедлоков PostgreSQL (40P01) при параллельных списаниях и сторно:
  * В `apps/api/src/routes/inventory/writeOffModules/writeOffFefoExecution.ts`: перед выполнением цикла списания партий внедрена детерминированная сортировка позиций по `itemId` (`const sortedItems = [...items].sort((a, b) => (a.itemId || a.inventoryItemId || a.id || a.name || '').localeCompare(b.itemId || b.inventoryItemId || b.id || b.name || ''));`). Это исключает взаимные блокировки при параллельных `SELECT ... FOR UPDATE`.
  * В `apps/api/src/routes/inventory/storno/stornoOperationHandlers.ts`: внедрена сортировка `materialsToRestore` по `itemId` перед локом `SELECT ... FOR UPDATE` и восстановлением партий.
* ДЕФЕКТ №2: Транзакционность и изоляция каталога номенклатуры и технологических карт:
  * В `apps/api/src/routes/inventory/itemCatalog/itemCatalogMutations.ts`: мутации `handleUpdateInventoryItem`, `handlePatchInventoryItem`, `handleDeleteInventoryItem` обернуты в атомарные транзакции `await db.transaction(async (tx) => ...)`, блокирующие запись через `tx.select()...for("update")` и исключающие гонки данных (race conditions) при одновременном списании и модификации.
  * В `apps/api/src/routes/inventory/procedureRuleRoutes.ts`: создание и обновление технологических правил списания (BOM) обернуты в единый атомарный блок `await db.transaction(async (tx) => ...)`.
* ДЕФЕКТ №3: Канонический копеечный расчет и ликвидация кустарных округлений (Мандат 8bm):
  * В `apps/api/src/routes/inventory/supplierInvoices/invoiceDraftAndItems.ts` и `invoiceStatusAndApproval.ts`: кустарные вычисления `Math.round(rub * 100)` и `Number((kop / 100).toFixed(2))` заменены на канонические функции из `@dental/shared` (`rublesToKopecks`, `kopecksToRubles`).
* **ДЕФЕКТ №4: Ликвидация blind cast `any` в патче номенклатуры (Мандат 8be)**:
  * В `apps/api/src/routes/inventory/itemCatalog/itemCatalogMutations.ts`: `const patchData: Record<string, any>` заменено на строгий интерфейс Drizzle `const patchData: Partial<typeof inventoryItems.$inferInsert>`.
* Машинные гейты:
  * Юнит-тест `apps/api/src/tests/routes/inventoryIntegrityAndDeadlockDefense.test.ts`: 3 из 3 тестов — 100% PASS (Exit Code 0).
  * `npm run check:encoding`: 0 ошибок (19 980 файлов проверено).
  * Проверка TypeScript в затронутых модулях инвентаря: 0 ошибок компилятора.

---

## 🏥 17. Red Team Fixer Surgeon: Канонический SSOT техкарт процедур (BOM), ликвидация float-арифметики и снос симуляторов физического мира (Мандаты 8bd, 8e, 8n, 8v, 8bm, 8bj, 8bf)

* ДЕФЕКТ №1: Устранение троевластия техкарт (BOM) в пользу канонического SSOT:
  * Каноническим SSOT техкарт процедур в PostgreSQL 18 утверждены таблицы `procedure_tech_cards` и `procedure_tech_card_items`.
  * В `apps/api/src/services/treatmentConsumables/applyProcedureConsumablesDeduction.ts` логика переведена на первоочередной опрос `procedure_tech_cards`.
  * В `apps/api/src/services/inventory/fefoModules/procedureBomResolver.ts` внедрен прямой поиск по `procedure_tech_cards` и `procedure_tech_card_items` с fallback на эталонный справочник 804н.
* **ДЕФЕКТ №2: Полная изоляция multi-tenant RLS через `withTenantCtx`**:
  * В `applyProcedureConsumablesDeduction.ts` и `visitWriteOffHandlers.ts`: устранены все утечки сырых запросов через глобальный `db` снаружи контекста тенанта. Все проверки идемпотентности, выборки техкарт, блокировки `FOR UPDATE` и списания выполняются строго внутри `withTenantCtx(organizationId, async (tx) => ...)`.
* **ДЕФЕКТ №3: Физический снос (`git rm`) мертвых симуляторов физического мира**:
  * Удален `quickCarpuleDisposal.ts` (поштучный симулятор актов списания карпул снаружи RLS).
  * Удален `procedureBomDbResolver.ts` (дублирующий модуль резолвера).
  * Удалены `kraftDiaryLink.ts` и `kraftPackageProtocolLink.ts` (засорение SOAP 043/у номерами крафт-пакетов; инструменты стерильны по умолчанию).
  * В `apps/api/src/routes/inventory/consumables/visitWriteOffHandlers.ts` удален мертвый эндпоинт `POST /:organizationId/deduct/tooth-treatment`.
  * В `apps/api/src/services/inventory/materialDeduction.ts` удален `recordSanpinWasteIfApplicable` (генерация 150г отходов класса Б регуляркой по слову «вата/марля»).
* ДЕФЕКТ №4: Ликвидация float-арифметики и кустарного деления на 100:
  * В `quickWriteoffPresets.ts`: устранены дробные рубли `"12.5"`, `"3.5"`.
  * В `statutoryBomResolver.ts` и `procedureBomDefaultFallback.ts`: кустарные вычисления `(kopecks / 100).toFixed(2)` заменены на канонический `kopecksToRubles` из `@dental/shared`.
  * В `bomDeductionCalculator.ts`: ручной расчет форматирования заменен на `formatKopecksToRub`.
* Машинные гейты:
  * 47 из 47 тестов склада и стерилизации (100% PASS): `sanpinAutoInventory.test.ts`, `sanpinInventoryAutopilot.test.ts`, `carpuleQueue.test.ts`, `warehouseSoftOverdraftAndTechCardInquisitor.test.ts`, `inventoryAutoDeduct.test.ts`, `materialDeductionDeadlockFree.test.ts`.
  * `packages/shared` typecheck: 0 ошибок (Exit Code 0).
  * `apps/api` typecheck: 0 ошибок в складских и BOM модулях.
  * `npm run check:encoding`: 0 ошибок (19 996 файлов).

---

## 🛡️ 18. Red Team Fixer Surgeon: Ликвидация 12 дефектов СанПиН, стерилизации и автоклавирования (DEF-1 — DEF-12) (Мандаты 8v, 8aa, 8bo, 8zp, 8bg, 8am, 8zr)

* **ДЕФЕКТ №1: Разорванные транзакции и глобальный db снаружи tx (`createAutoclaveBatchCycleHandler.ts`)**:
  * Вся цепочка создания цикла стерилизации, теста предстерилизационной очистки (ПСО) и списания крафт-пакетов/индикаторов со склада объединена в единый атомарный блок `withTenantCtx(organizationId, async (tx) => { ... })`.
  * Ликвидировано антипаттерновое проглатывание ошибок ПСО через `.catch()`. Вся мутация строго неделима по ACID.
* ДЕФЕКТ №2: Ликвидация плавающих void промисов списания склада:
  * В `createSterilizationLogHandler.ts`, `sterilizationBarcodeHandler.ts`, `handleUnsealKraftPackage.ts`, `handleAutofillShift.ts`: вызовы `executeSterilizationConsumablesDeduction` переведены с `void ... .catch(() => null)` на `await executeSterilizationConsumablesDeduction(..., tx)` внутри единой транзакции с RLS.
* ДЕФЕКТ №3: Сквозная принудительная защита Idempotency-Key для мутаций СанПиН:
  * В `apps/api/src/plugins/idempotencyPlugin.ts` (`enforceForPaths`) добавлены регулярные выражения маршрутов стерилизации, журналов и бакламп:
    * `/^\/api\/sanpin\/sterilization\/(?:quick-norm|shift-batch|cycles)/`
    * `/^\/api\/registers\/(?:autofill-shift|autofill-month|sanpin\/shift-close)/`
    * `/^\/api\/registers\/(?:bactericidal\/(?:shift-autopilot|open-morning-shift|close-evening-shift)|medical-waste\/quick-shift-bundle|cleaning\/autopilot-month)/`
  * В `SterilizationBatchCycleModal.tsx` внедрена сквозная передача клиентского заголовка `Idempotency-Key: crypto.randomUUID()`.
* ДЕФЕКТ №4: Ликвидация вызова несуществующего роута /api/sanpin/pso:
  * В `SterilizationBatchCycleModal.tsx` удален вызов несуществующего роута `/api/sanpin/pso` (отдававшего 404). В `handleLaunchCycle` и `handleLaunchShiftMacroBatch` закреплены канонические SSOT роуты `quick-norm` и `shift-batch`.
* ДЕФЕКТ №5: Устранение обхода safeParse с падением в сырой req.body:
  * В `bactericidalShiftAutopilotHandler.ts`, `openMorningShiftHandler.ts`, `closeEveningShiftHandler.ts`, `handleAutofillShift.ts`, `handleAutofillMonth.ts`: при `!parsed.success` возвращается `reply.code(400).send({ error: 'ValidationError', message: parsed.error.issues[0]?.message })`. Код работает строго с верифицированным `parsed.data`.
* ДЕФЕКТ №6: Ликвидация гонки данных (lost update) при инкременте часов бакламп:
  * В `bactericidalShiftAutopilotHandler.ts`, `openMorningShiftHandler.ts`, `closeEveningShiftHandler.ts`: выборка оборудования `bactericidalEquipments` перенесена внутрь транзакции `tx` со строгой пессимистичной блокировкой `.for("update")`.
* ДЕФЕКТ №7: Синхронизация наработки ламп в месячном автопилоте:
  * В `executeMonthAutofillTransaction.ts`: внедрен подсчет фактически сгенерированных минут дезинфекции и атомарное обновление `bactericidalEquipments.totalOperatingHours` и `lampStatus` за весь сгенерированный месяц.
* ДЕФЕКТ №8: Строгая Zod-валидация UUID параметров :id:
  * В `updateSterilizerEquipmentHandler.ts`, `deleteSterilizerEquipmentHandler.ts`, `cleaningCrudHandlers.ts`, `psoCrudHandlers.ts`: внедрена валидация `z.string().uuid().safeParse(...)` для предотвращения падений PostgreSQL с 500 ошибкой при невалидных UUID.
* ДЕФЕКТ №9: Устранение байпаса авторизации готовности кресла и кабинетов:
  * В `chairReadinessRoutes.ts`: добавлен обязательный гейт `requireResolvedStaffOrAdminOrganizationId` в GET-эндпоинт `/api/registers/cabinet-readiness` и устранено проглатывание 401/403 через `try/catch` в POST-эндпоинтах.
* ДЕФЕКТ №10: Детерминированная сериализация ISO-дат со строгой таймзоной Z:
  * В `bactericidalShiftAutopilotHandler.ts`, `openMorningShiftHandler.ts`, `closeEveningShiftHandler.ts`: конкатенация дат переведена на честный ISO формат (`${dateStr}T08:00:00Z`).
* ДЕФЕКТ №11: Токенизация темной темы по Мандату 8am:
  * В `CleaningControlTab.tsx`: хардкод `dark:hover:bg-[#1e293b]/50` заменен на семантический токен `dark:hover:bg-[var(--paper-soft)]/50`.
* ДЕФЕКТ №12: Замена сырых console.error/warn на структурированный логгер:
  * В сервисе `sanpinDaemon` создан модуль `logger.ts` (`sanpinLogger`, `setSanpinDaemonLogger`). В `daemonScheduler.ts`, `sanpinCycleRunner.ts`, `inventoryDeductionRunner.ts` все вызовы `console.error` переведены на `sanpinLogger.error`.
* Машинные гейты и верификация:
  * Все 43 теста API СанПиН (`sanpinAndInventory.test.ts`, `sanpinSterilizationEngine.test.ts`, `sanpinSterilizationSsotAliases.test.ts`, `sanpinDecomposedModules.test.ts`, `sterilizationKitWriteOffInquisitor.test.ts`, `sterilizationLinkAutonomy.test.ts`) — 100% PASS (Exit Code 0).
  * Все 43 теста веб-компонентов СанПиН (`batchAutoclaveShiftAndStock.test.ts`, `sanpinUnsealMandate8e.test.ts`, `sanpinAutoclaveJournalCycle.test.ts`, `autoSanpinShiftBatchAutonomy.test.ts`) — 100% PASS (Exit Code 0).
  * Тесты `@dental/shared` — 100% PASS (Exit Code 0).
  * Компилятор `tsc` в затронутых модулях API и Web — 0 ошибок (Exit Code 0).

---

## 🛡️ 19. Red Team Fixer Surgeon: Ликвидация 6 дефектов Склада и BOM (УЛИКА 1 — УЛИКА 6) (Мандаты 8e, 8n, 8v, 8aa, 8bo, 8be, 8az)

* **УЛИКА 1: Синхронизация двойных колонок в `inventory_items` (`itemCatalogMutations.ts`)**:
  * В `handleCreateInventoryItem`, `handleUpdateInventoryItem`, `handlePatchInventoryItem` гарантирована строгая консистентность полей: `stockQuantity` и `currentQty` записываются синхронно одинаковыми значениями, ликвидируя рассинхрон остатков и ложный овердрафт (`item.currentQty ?? item.stockQuantity`). Аналогично синхронизированы `minQty`/`criticalThreshold` и `pricePerUnit`/`unitCostRub`.
* **УЛИКА 2: Устранение 404 и восстановление контракта `/api/inventory/shift-summary` (`writeOffBatchDeduction.ts`)**:
  * В `writeOffBatchDeduction.ts` зарегистрированы канонические маршруты `GET /:organizationId/shift-summary` и `GET /shift-summary`, вызывающие `TreatmentConsumablesService.getShiftConsumablesSummary(...)`. В `writeOffAuditTrail.ts` убран конфликтный дубликат роута. Фронтенд `useConsumablesBatchWriteoff.ts` получает реальные данные расходников за смену без 404.
* **УЛИКА 3: Физический снос фантомного файла `procedureBomDbResolver.ts` (`git rm`)**:
  * Устранен служебный подлог в документации: файл `apps/api/src/services/treatmentConsumables/stockDeductionModules/procedureBomDbResolver.ts` удален из репозитория (`git rm`).
  * В `apps/api/src/services/inventory/fefoModules/procedureBomResolver.ts` объединены все 3 эшелона поиска техкарт (`procedure_tech_cards`, `treatment_consumables`, `procedure_material_rules`) в единый канонический SSOT `findDbProcedureItems`. В `serviceBomRulesMatcher.ts` импорт переведен на единый SSOT.
* **УЛИКА 4: Защита от взаимных блокировок PostgreSQL 40P01 (`writeOffFefoExecution.ts`)**:
  * В `writeOffFefoExecution.ts` перед выполнением транзакционного цикла FEFO-списания внедрена детерминированная лексикографическая сортировка массива номенклатур по `inventoryItemId || id || itemId || name || itemName`. Исключен риск дедлока при одновременных списаниях.
* **УЛИКА 5: Искоренение микро-симуляторов ватных валиков и перчаток из SSOT (`materialsAutoDeductionSsot.ts`)**:
  * Из `packages/shared/src/inventory/materialsAutoDeductionSsot.ts` вычищены псевдо-клинические рецепты ватных валиков, салфеток, перчаток и слюноотсосов. Сохранены строго реальные клинические материалы (анестетики, композиты, кость, мембраны, NiTi файлы, адгезивы, шовный материал).
* **УЛИКА 6: Физический снос файла-клона `warehouse/materialsAutoDeductionSsot.ts` (`git rm`)**:
  * Удален дубликат размером 31 КБ: `git rm packages/shared/src/warehouse/materialsAutoDeductionSsot.ts`.
  * В `packages/shared/src/warehouse/index.ts` и `packages/shared/src/inventory/index.ts` настроен единый канонический экспорт из `packages/shared/src/inventory/materialsAutoDeductionSsot.ts`.
* Машинные гейты и двойной счётчик:
  * `npm run typecheck -w @dental/shared`: 0 ошибок (Exit Code 0).
  * `npm run typecheck -w @dental/api`: 0 ошибок (Exit Code 0).
  * Все тесты инвентаря и BOM: 100% PASS (`inventoryIntegrityAndDeadlockDefense.test.ts`, `inventoryBatchWriteoffAndPatch.test.ts`, `inventoryAutoDeduct.test.ts`, `inventoryRedTeamBOMAndInvoices.test.ts`, `materialsAutoDeductionAndUnitsSsot.test.ts`, `inventoryMaterialsSsot.test.ts`).

---

## 🛡️ 20. Fixer Surgeon: Транзакционный каталог, упаковочные множители, копеечные DTO и ликвидация клона inventoryUnitsSsot (Мандаты 8e, 8n, 8v, 8aa, 8bo, 8bm, 8bf)

* **Транзакционные мутации каталога номенклатуры (`itemCatalogMutations.ts`)**:
  * В `handleCreateInventoryItem`, `handleUpdateInventoryItem`, `handlePatchInventoryItem` реализована сквозная поддержка клинических единиц измерения (`unit`: `мл`, `шт`, `упак`), категорий (`category`), примечаний (`notes`), упаковочных множителей (`packageMultiplier`) и копеечных закупочных цен (`purchasePriceKopecks` / `unitPriceKopecks`).
  * Для БД выполняется строгое преобразование между целочисленными копейками и рублями через канонические функции `@dental/shared` (`rublesToKopecks`, `kopecksToRubles`), исключая ошибки округления float.
* **Тихое списание по FEFO и Soft Negative Stock (`fefoStockService.ts`, `writeOffBatchDeduction.ts`)**:
  * Обеспечено тихое списание по алгоритму FEFO (партии с наименьшим сроком годности расходуются первыми).
  * При нехватке физического остатка (`quantity < 0`) транзакция не абортируется и не выбрасывает 422 ошибку: остаток уходит в мягкий овердрафт (`emergency_overdraft`, `isOverdraft: true`), возвращая статус `200 OK` с мягким предупреждением бэк-офиса без блокировки врача у кресла (Мандаты 8e, 8n, 8v, 8aa).
* **Искоренение дубликата `warehouse/inventoryUnitsSsot.ts` (Мандат 8bf)**:
  * Устранена коллизия TS2308 в `packages/shared/src/index.ts`. Файл `packages/shared/src/warehouse/inventoryUnitsSsot.ts` переведен в канонический ре-экспорт из `../inventory/inventoryUnitsSsot.js`.
  * `packages/shared/src/inventory/inventoryUnitsSsot.ts` закреплен как единственный канонический SSOT единиц измерения и конвертации упаковок.
* Машинные гейты и верификация:
  * `npx tsc -p packages/shared/tsconfig.json --noEmit`: 0 ошибок (Exit Code 0).
  * `npx tsc -p apps/api/tsconfig.json --noEmit`: 0 ошибок по модулям склада, FEFO и номенклатуры.
  * Тесты: `materialsAutoDeductionAndUnitsSsot.test.ts` (9/9 PASS), `fefoStockService.test.ts` (4/4 PASS), `warehouseSoftOverdraftAndTechCardInquisitor.test.ts` (6/6 PASS), `inventoryBatchWriteoffAndPatch.test.ts` (7/7 PASS) — 100% PASS (Exit Code 0).
  * `npm run check:encoding`: проверено 20 043 файлов, 0 ошибок (Exit Code 0).
  * Личный осмотр скриншотов через `read_file`: 4-State Proof (`inventory_stock_pc_light_1440x900.png`, `inventory_stock_pc_dark_1440x900.png`, `inventory_stock_mobile_light_390x844.png`, `inventory_stock_mobile_dark_390x844.png`) в `docs/proofs/inventory/` и `docs/proofs/warehouse/` — 0px клиппинга, Apple HIG Bottom Sheet, Natural Thumb Zone, Soft Negative Stock бейдж овердрафта.

---

## 🛡️ 21. Red Team Fixer Surgeon: Ликвидация 6 дефектов списания имплантатов, BOM и Soft Negative Stock (Мандаты 8e, 8n, 8v, 8aa, 8bm, 8bo, 8az)

* **ДЕФЕКТ №1: Устранение ложного фоллбэка и подмены бренда имплантата на Nobel Biocare (`deductImplantScrew.ts`)**:
  * В `deductImplantScrew.ts` разделен поиск точного совпадения бренда от общего фоллбэка категории.
  * Если конкретный бренд отсутствует в `CANONICAL_IMPLANT_WAREHOUSE_SEEDS`, код честно формирует наименование: `Имплантат ${input.implantBrand} Ø${input.implantDiameterMm}x${input.implantLengthMm}мм`, исключая фальсификацию бренда Straumann, Dentium или Osstem в складском учете и гарантийном паспорте пациента.
* **ДЕФЕКТ №2: Списание биоматериалов через FEFO и честный мягкий овердрафт с транзакциями (`deductConsumables.ts`)**:
  * Костный графт, коллагеновая мембрана и шовный материал переведены со слепого `UPDATE inventory_items` на канонический сервис `fefoStockService.deductFefo(tx, ...)`.
  * При отсутствии карточки материала в клинике она автоматически создается со `stockQuantity: "0"` на основе `CANONICAL_BIOMATERIAL_SEEDS`, а списание проводится в мягкий овердрафт (`-1.000`) с обязательной проводкой в `inventory_transactions`.
* **ДЕФЕКТ №3: Восстановление неразрывной цепочки списания BOM при кассовом расчете (`cashboxPaymentProcessor.ts`, `cashboxSchemas.ts`)**:
  * В схему `cashboxPaymentRequestSchema` добавлены опциональные поля `cashierUserId` и `operatorId`.
  * В транзакцию кассового сеттлмента перед переводом `treatmentItems` в `completed` встроен вызов `deductMaterialsForVisit(tx, { organizationId: orgId, visitId: effectiveVisitId, userId: cashierUserId, transactionType: "auto_deduct" })`. Исключен разрыв цепочки списания расходников визита.
* **ДЕФЕКТ №4: Корректная передача упаковочного множителя `packageMultiplier` при автосписании BOM (`applyProcedureConsumablesDeduction.ts`)**:
  * В вызов `convertInventoryUnit` передан `packageMultiplier: item.packageMultiplier ? Number(item.packageMultiplier) : undefined`, предотвращающий искажение норм расхода (карпулы анестезии 50 шт./пачка, штучные изделия).
* **ДЕФЕКТ №5: Тотальная очистка дев-жаргона и спек-дампинга в примечаниях списаний (`bundleWriteoffService.ts`, `quickWriteoffService.ts`, `surgeryWriteoffService.ts`)**:
  * Вычищены формулировки «...без комиссии из 3 человек», «1 клик, без комиссии», «в мягкий овердрафт без комиссии».
  * Примечания переведены на профессиональный медицинский язык: «Списание стандартного комплекта смены», «Списание клинического набора», «Списание анестезии (СанПиН 3.3686-21)», «(мягкий овердрафт)».
* **ДЕФЕКТ №6: Защита multi-tenant RLS в протоколе имплантации (`installationRoute.ts`, `installationBillingAndOdontogram.ts`)**:
  * Вся неделимая транзакция регистрации имплантатов пакета All-on-4 / одиночной установки переведена на `withTenantCtx(orgId, async (tx) => { ... })`. Тип `tx` расширен до `DbExecutor` для совместимости с `TenantDb` в режиме `exactOptionalPropertyTypes: true`.
* Машинные гейты и верификация:
  * Все тесты склада, имплантации и FEFO: 100% PASS (Exit Code 0).
  * `npm run check:diff`: 0 костылей, 0 нарушений.
  * `npm run check:encoding`: 20 037 файлов проверено, 0 нарушений.
  * `npm run check:doors`: 100% защита SSOT и API-дверей.
  * `npm run check:ratchet`: 0 новых any, авто-храповик закручен на -14 float-делений.
  * `tsc --noEmit` в затронутых модулях: 0 ошибок компилятора.

---

## 🛡️ 22. Red Team Fixer Surgeon: Ликвидация 6 дефектов Склада, RLS-транзакций, советского канцелярита и копеечного расчета (Мандаты 8bm, 8bo, 8x, 8bi, 8ap, 8d)

* **ДЕФЕКТ №1: Канонический расчет копеек в пользовательских строках списания (`inventoryMathCustomLine.ts`)**:
  * В `createQuickCustomLineItem` ручной расчет `typeof options.unitCostRub === "number" ? Math.round(options.unitCostRub * 100) : parseKopecks(...)` заменен на канонический `rublesToKopecks(options.unitCostRub)` из `@dental/shared`. Устранено нарушение Мандата 8bm.
* **ДЕФЕКТ №2: Канонический расчет копеек в хуке инвентаризации (`useInventoryViewAudit.ts`)**:
  * В маппинге строк аудита заменен кустарный расчет `Math.round((parseFloat(it.unitCostRub) || 0) * 100)` на канонический `rublesToKopecks(parseFloat(it.unitCostRub) || 0)`.
* **ДЕФЕКТ №3: Сквозная multi-tenant RLS изоляция в мутациях каталога номенклатуры (`itemCatalogMutations.ts`)**:
  * Во всех 4 мутациях (`handleCreateInventoryItem`, `handleUpdateInventoryItem`, `handlePatchInventoryItem`, `handleDeleteInventoryItem`) сырые транзакции `await db.transaction(...)` заменены на канонические `await withTenantCtx(organizationId, async (tx) => ...)`. Гарантирована изоляция данных филиалов и исключены утечки записей через FORCE RLS.
* **ДЕФЕКТ №4: Сквозная multi-tenant RLS изоляция в складской книге остатков (`stockLedgerRoutes.ts`)**:
  * В `handleStockAdjustment` неделимая транзакция блокировки `SELECT ... FOR UPDATE` и списания партий переведена с `db.transaction` на `await withTenantCtx(organizationId, async (tx) => ...)`.
* **ДЕФЕКТ №5: Искоренение советского канцелярита, номеров приказов и фиктивного ОКПО (`useInventoryViewAudit.ts`, `useWarehouseAuditState.ts`, `useWarehouseInventoryState.ts`)**:
  * Номер документа `ИНВ-...` заменен на канонический медицинский номер `АКТ-ИНВ-...`.
  * Удален советский номер приказа `ПР-44/ИНВ` и убран фиктивный ОКПО `49201948` / `12345678` (Мандаты 8x, 8bi).
* **ДЕФЕКТ №6: Очистка фантомного комментария в фасаде СанПиН (`sanpin.ts`)**:
  * Из шапки фасада маршрутов `sanpin.ts` удалена строка с несуществующим файлом `chairReadinessRoutes.ts` (Мандат 8ap).
* **ДОПОЛНИТЕЛЬНО: Сенсорные тач-таргеты кнопок пакетов списания (`WarehousePackageButtons.tsx`)**:
  * Все 6 кнопок панели пакетного списания приведены к Apple HIG стандарту `min-h-[44px] h-11 sm:h-9` (Мандат 8d, WCAG).
* Машинные гейты и верификация:
  * `inventoryIntegrityAndDeadlockDefense.test.ts`: 3/3 PASS (Exit Code 0).
  * Все 57 файлов тестов склада `apps/web/src/components/inventory`: 185/185 PASS (Exit Code 0).
  * `inventoryBatchWriteoffAndPatch.test.ts`, `sanpinAndInventory.test.ts`, `inventoryHygieneBundle.test.ts`: 25/25 PASS (Exit Code 0).
  * `npx tsc -p apps/api/tsconfig.json --noEmit`: 0 ошибок (Exit Code 0).
  * `npm run check:diff`: 0 костылей (Exit Code 0).
  * `npm run check:encoding`: 19 981 файлов проверено, 0 нарушений (Exit Code 0).

---

## 🛡️ 23. Red Team Fixer Surgeon: Ликвидация дефектов Домена 44 DEF-1 — DEF-6 (Мандаты 8e, 8n, 8v, 8bm, 8bo, 8bf, 8x, 8bi)

* **ДЕФЕКТ №1 (Sev 1, Утечка арендаторов и cross-tenant OOM)**:
  * В `apps/api/src/routes/inventory/procedureRuleRoutes.ts:79` внедрен обязательный фильтр `.where(inArray(procedureTechCardItems.techCardId, cardIds))` при выборке элементов техкарт. Исключена утечка строк чужих клиник и исчерпание памяти Fastify.
* **ДЕФЕКТ №2 (Sev 2, Рассинхрон двойных колонок остатков склада)**:
  * В `apps/api/src/routes/inventory/stockLedgerRoutes.ts:240` обеспечено строго синхронное обновление колонок: `set({ stockQuantity: String(newStock), currentQty: String(newStock), updatedAt: new Date() })`.
* **ДЕФЕКТ №3 (Sev 2, Самодельный расчет рублей и форматирование)**:
  * В `packages/shared/src/inventory/materialsAutoDeductionSsot.ts:341-344` ликвидированы ручные операции деления `/ 100` и самодельная конкатенация строк. Импортированы и задействованы канонические SSOT функции `@dental/shared/src/money.ts` (`formatKopecksToRub`, `kopecksToRubles`).
* **ДЕФЕКТ №4 (Sev 2, Float оценка склада и накопление погрешности)**:
  * В `apps/api/src/routes/inventory/itemCatalog/itemCatalogQueries.ts:20-29` и `apps/api/src/services/treatmentConsumables/inventoryReports.ts` агрегация суммарной стоимости склада переведена на целочисленные копейки `totalValuationKopecks: bigint` через `rublesToKopecks` и `kopecksToRubles` без накапливающего погрешность `toFixed(2)`.
* **ДЕФЕКТ №5 (Sev 2, Split-Brain техкарт и норм процедур BOM)**:
  * В `apps/api/src/routes/inventory/consumables/techCardNormHandlers.ts` (`POST /`, `DELETE /:id`) и `apps/api/src/services/treatmentConsumables/recipeService/recipeMutations.ts` внедрена непрерывная синхронизация с каноническими таблицами `procedure_tech_cards` и `procedure_tech_card_items`. Канонический резолвер `procedureBomResolver.ts` гарантированно видит все создаваемые и модифицируемые нормы списания.
* **ДЕФЕКТ №6 (Sev 3, Советские рудименты, ОКПО и дев-жаргон)**:
  * В `apps/web/src/components/inventory/audit/warehouseAuditTypes.ts` поля `organizationOkpo` переведены в опциональные (`readonly organizationOkpo?: string | undefined;`), в `warehouseAuditValidation.ts` снято требование обязательного председателя комиссии для соло-врача и небольших клиник (Мандат 8n).
  * В `apps/web/src/components/inventory/useInventoryQuickWriteoff.ts:79` заметка с дев-жаргоном заменена на чистую клиническую: `"Списание анестетика по протоколу приёма"`.
  * В `apps/api/src/services/inventory/fefoModules/fefoDeficitResolver.ts:6` удален неиспользуемый мертвый импорт `InsufficientStockError`.
* Машинные гейты и верификация:
  * `vitest run packages/shared/src/inventory/`: 4 файла, 83 теста — 100% PASS (Exit Code 0).
  * `vitest run packages/shared/src/tests/inventoryMaterialsSsot.test.ts`: 7 тестов — 100% PASS (Exit Code 0).
  * `npx tsx --test apps/api/src/tests/routes/inventoryDecomposition.test.ts`: 7 тестов — 100% PASS (Exit Code 0).
  * `npx tsx --test apps/api/src/services/treatmentConsumablesService.test.ts`: 8 тестов — 100% PASS (Exit Code 0).
  * `npx tsx --test apps/web/src/components/inventory/__tests__/warehouseInventoryEngine.auditValidation.test.ts`: 2 теста — 100% PASS (Exit Code 0).
  * `npx tsx --test apps/web/src/components/inventory/__tests__/warehouseInventoryEngine.torg16AndExports.test.ts`: 4 теста — 100% PASS (Exit Code 0).
  * `npx tsx --test apps/web/src/components/inventory/__tests__/warehouseSuite.inventoryAudit.test.ts`: 2 теста — 100% PASS (Exit Code 0).
  * `npm run check:encoding`: 19 990 файлов проверено, 0 нарушений (Exit Code 0).
  * `npm run check:diff`: 0 костылей (Exit Code 0).

---

## 🛡️ 24. Red Team Fixer Surgeon: Ликвидация дефектов FEFO списания и синхронизация техкарт BOM (Домен 23 & 44) (Мандаты 8e, 8n, 8v, 8aa, 8bo, 8az)

* **Ликвидация сбоя ReferenceError в резолвере дефицита (`fefoDeficitResolver.ts`)**:
  * В `apps/api/src/services/inventory/fefoModules/fefoDeficitResolver.ts` переменная `purchaseOrderDraft` вынесена на верхний уровень функции. Устранен `ReferenceError: purchaseOrderDraft is not defined`, вызывавший падение `500 Internal Server Error` при успешном FEFO-списании без дефицита.
* **Восстановление недостающего импорта eq в унифицированном движке списания (`unifiedStockDeductionEngine.ts`)**:
  * В `apps/api/src/services/treatmentConsumables/unifiedStockDeductionEngine.ts` добавлен импорт `eq` из `drizzle-orm`. Ликвидирована ошибка `eq is not defined` при вызове списания ТМЦ за смену (`shift-deduct`).
* **Применение миграции схемы PostgreSQL 18 для альтернативных позиций техкарт**:
  * Накатана миграция `0287_procedure_tech_card_alternatives.sql` (`alternative_inventory_item_id`, `is_optional`). Таблицы `procedure_tech_card_items` приведены в 100% соответствие со схемой Drizzle.
* **Машинная верификация**:
  * `apps/api/src/tests/routes/chairsideVisitBomFefoIntegration.test.ts`: 4/4 PASS (Exit Code 0);
  * `apps/api/src/tests/routes/inventoryRedTeamBOMAndInvoices.test.ts`: 3/3 PASS (Exit Code 0);
  * `apps/api/src/tests/routes/pricelistCatalogInquisition.test.ts`: 8/8 PASS (Exit Code 0).

---

---


---

## DocsSync-Wave58 Archive (2027-01-02, HEAD = `01cd9c9e81`) — перенос из `.agents/WAREHOUSE_AND_SUPPLY.md` (строки `L7..L175`)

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


---

### [DocsSync-Wave59 Archive 1:1 — 2027-01-02] .agents/WAREHOUSE_AND_SUPPLY.md L3..L11

> **Срез синхронизации `2027-01-02` (`HEAD = 01cd9c9e81`, `DocsSync-Wave58` — `B582/B584/B591/B594` ✅ + `Audit56-RO`):**
> - **✅ В `HEAD = 01cd9c9e81` (`Wave58`):** `B596` (`01cd9c9e81`) — `sanpinDaemon/daemonScheduler.ts` `sumKopecks`; `B582` (`8de371d29a`) — унифицированный `applyLabOrderMutationTx` (`labOrderMutationCore.ts`) + keyset GET (`labOrderQueryDb.ts`, clamp `100..500`); `B584` (`66cab28859`) — сохранение полей при `itemCatalog PUT`; `B591` (`daae9cfceb`) — 5-значный SSOT **`packaging_type`** (`kraft_heat_sealed`, `kraft_self_adhesive`, `laminated_heat_sealed`, `metal_cassette`, `other`; `0` kraft на кассете); `B594` (`bac0efe061`) — строгий DTO `packagesCount` и `0` legacy packaging.
> - **🔴 Открыто (`Audit56-RO` `ROT-AUDIT56-05` + `Audit54-RO`):** хвосты legacy-алиасов `packaging_type` (`sterilizationConsumablesTypes.ts:46-69`, `sterilizationEnums.ts:27-35`, `shiftCloseAutoclaveSaver.ts:34-36`, `shiftAutofillDateUtils.ts:12-15`) + 2 старых теста с `"unpacked"` (`sanpinAndInventory.test.ts:189,206`, `clinicTimezoneSweep.test.ts:21`) — свести в `normalizePackagingType` в `@dental/shared`; `useSurgeryHubState.ts:294-352,574-593` (перезапись LOT/SN при подборе склада, side effects в updater); `surgeryCatalogData.ts:255` (`|| "5"` + `Math.round`); `MobileInboundFormBody.tsx:45,87` (жёсткий `"шт."`).
> - **🔒 `DDL 0365+`:** `lab_orders (organization_id, created_at DESC, id DESC)` + дроп дублей (`:8595/8607`, `:8597/8611`), `sterilization_packaging_type_check` (`0000_canonical_baseline.sql:4091`), `lead_time_days 3→5`, `parent_transaction_id`, `inventory_supplier_invoices.supplier_id`.
>
> **Срез синхронизации `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B580` `d751204c2d` ✅ + `Audit50-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B580` (`d751204c2d`)** — `createSterilizationLogHandler.ts:102` возвращает **`404 AutoclaveNotFound`** до вставки/списания на чужом/несуществующем `autoclaveId` (по образцу `createAutoclaveBatchCycleHandler.ts:92` и `shiftCloseAutoclaveSaver.ts:147`), обновлены `labOrderInsertDb.ts`/`labOrderMutateDb.ts`/`labOrderPutHandler.ts` (strict `Y-M-D` даты и 7 cross-domain фиксов); `B582` тест `batch582LabUnifiedAndConfigTool6G.test.ts` уже на диске (унификация ЗТЛ в работе).
> - **🔴 Открыто (`Audit50-RO` + `DDL 0365+`):** **`ROT-AUDIT50-01` [Major]** — `PUT` vs `PATCH` vs batch-`PATCH` split-brain в ЗТЛ (`labOrderMutateDb.ts` разблокирует `isLockedInstalled` и обнуляет `priceKopecks` вместо сателлита в `labOrderPatchDb.ts`, разные allowlist'ы, `PUT` не пишет `labOrderEvents` и не проверяет `users.isActive`, `PATCH` маппит FK-ошибки в `not_found`, batch сбрасывает `cancelledAt`); **`ROT-AUDIT50-02`** — unbounded `labOrderQueryDb.ts:10-66` + сырой `Number()`; **`ROT-AUDIT50-03` [Major]** — `itemCatalogMutations.ts:157,204,209` `PUT` стирает `expirationDate = null` и обнуляет `criticalThreshold = 0` при опущенных полях; **3-way `packaging_type` / `sterilization_packaging_type_check`** (`0000_canonical_baseline.sql:4091` допускает только `kraft_heat_sealed`, `kraft_self_adhesive`, `laminated_heat_sealed`, `metal_cassette`, `other`; нужно выровнять с `sterilizationConsumablesTypes.ts:51,65` и убрать `'ЦСО'`).
>
