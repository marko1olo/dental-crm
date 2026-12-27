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
