# 💰 Billing, 54-FZ Fiscal Cashiering & Integrations Highway

> **Срез синхронизации `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61` — `B616/B618/B624/B625` ✅ + `Audit61-RO` `A61-01/05/08..13/21/23`):**
> - **✅ В `HEAD = ee0f759563` (`Wave61`):** **`B624` (`ee0f759563`)** — `effectiveFrom` в `clinicDomainAdminTools.ts`, `doctorProfitabilityCalculator.ts`, `unitEconomicsMaterializer.ts` и `waveB3FinancialLedgerIntegrity.test.ts` (ст. 137 ТК РФ); **`B618` (`04e5cffd22`)** — 2FP `doctorShiftClose` → `shiftsApi.ts` / `DoctorShiftEarningsCard.tsx` / `doctorShiftPayout.ts`, keyed remount `Invoices` по `patientId`, `system.secrets` RBAC SSOT; **`B616` (`91fa37f16e`)** — `sberPosTypes` `null`, `partialRefundEngine` RU-gate; **`B625` (`be9035d86d`)** — `null selectedTier` + `400` проверки в `portalDocumentsRoutes.ts`.
> - **🚧 В работе (`Audit61-RO`, НЕ `✅ DONE`!):**
>   * **`B631` (ЗП/Payroll):** **`A61-01` [Critical]** AB-BA дедлок `40P01` → единый порядок блокировок `advisory → doctor_payroll_statements → payments` (`payrollSettlementHandlers.ts:201-235` vs `:443-478`, `payrollSettlementDbQueries.ts:694-711`); **`A61-05` [Critical]** фильтр `stmt.period === periodKey` + `Boolean(stmt.paidAt)` (не `statements[0]` / `"paid_rko"` при `paidAt === null`, `payrollCalculationsHandler.ts:346,368-369,593`, `payrollTypesAndQueries.ts:816-834`); **`A61-08`** `periodEndMonth` в `clinicTimezone` (не `.slice(0, 7)`); **`A61-09`** паритет `todaySummaryQuery.ts:227-244` с `doctorMyEarningsHandler.ts` (вычеты ЗТЛ/материалов/возвратов/`identSalaryModel`); **`A61-10` [Critical]** LIFO-замок `409 LaterStatementExists` при переоткрытии старого `applied_partial` месяца (`payrollSettlementDbQueries.ts:750-767`); **`A61-11`** лимит 20% ст. 138 ТК РФ от остатка `(netAfterTaxKop - advancePayoutKop)` (`doctorPayrollCalculator.ts:127-146`); **`A61-12`** единый `executeSingleDoctorSettlementInTx` для AI `accrue_payroll`/`payout_payroll` (`manageStaffAnalyticsTool.ts:619-699`: locks, `bonusesTotalKopecks`, уволенные врачи).
>   * **`B633` (Смена/Выписка):** **`A61-13`** `shiftsApi.ts:42-48` удерживать `Idempotency-Key` до `delivered === true`; **`A61-21`** `DoctorShiftEarningsCard.tsx` fail-closed role / не подменять явный `0` / `t(...)` + `doctorShiftPayout.ts` `percentageOfKopecks` вместо скидочного хелпера; **`A61-23`** `renderDoctorShiftStatementHtml.ts:75,112` i18n/валюта/TZ и `font-sans tabular-nums`.
>   * **Side catch `B624`:** `waveB3BAccountingPeriodsAndLedgerRot015.test.ts:542` `TRUNCATE TABLE cash_operations CASCADE` — риск дедлока в параллельном PG18. *(Примечание T.A.R.S. `B625`: в `role9PortalAndPublicBooking6G.test.ts:738-765` строка `:750` проверяет `create-card-order` со статусом **`200`**, литерала `501` в файле нет.)*
>
> *Предыдущий срез `2027-01-02` (`HEAD = 9f8685d622`, `DocsSync-Wave60` — `B609` `bb54ba5ea4` ✅, `B613` `0cffb694be` ✅, `B617` `9f8685d622` ✅ + T.A.R.S. `toKopecksBigInt`):*
> - **✅ В `HEAD = 9f8685d622` (`Wave60`):** **`Batch609` (`bb54ba5ea4`, `22` ф., Payroll P0)** — закрыты `Audit58-RO` **`F-01`** (advisory locks против двойной выплаты при отсутствии `UNIQUE` в `DDL 0365+`), **`F-03`** (`payroll_clawback_adjustments` race + уникальные ID), **`F-04`** (`effectiveFrom <= toDate` + tie-breaker в `doctor_commissions` и `pricelist_doctor_payrolls`), **`F-12`** (split-month `fromStr → toStr` в `payrollCalculationsHandler`/`payrollSettlementHandlers`), **`F-13`** (Z-отчёт при `reopenSettlementPeriodInDb`), **`F-16`** (уникальный `rkoNumber` при `doctorId: "all"`). **`Batch613` (`0cffb694be`, `11` ф.)** — реальный прейскурант подключён в `QuickCreateInvoiceModal.tsx`/`QuickCreatePresets.tsx`/`InvoicesView.tsx`. **`Batch617` (`9f8685d622`, `34` ф.)** — **`selectedTier: null`** по умолчанию в `TreatmentPlanTab.tsx`/`TreatmentPlanTierSelector.tsx` (без навязывания тарифа `"optimum"`).
> - **🔴 Попутные хвосты `Batch609` & `Audit59/60` (OPEN):**
>   * **`waveB3FinancialLedgerIntegrity.test.ts:1284`** (`netPayoutKopecks` `69600` vs ожидаемые `37000` из-за лимита удержаний по ст. 137 ТК РФ — проверить контракт!) и подвисание завершения `waveB3B`.
>   * **`doctorProfitabilityCalculator.ts:290-315`** и **`unitEconomicsMaterializer.ts:588-610`** не передают `effectiveAsOfDate` в выборку ставок комиссий (будущая ставка может исказить прошлый период).
>   * **`clinicDomainAdminTools.ts:440-482`** при обновлении `commissionPercent` не обновляет `effectiveFrom`.
>   * **`Audit59-RO` T.A.R.S.-опровержение (`A59-19`):** клон **`toKopecksBigInt`** в прод-коде `apps/api/src` **НЕ существует** (`0` прод-хитов; упоминается лишь в комментарии `batch458Audit26MoneyAndCleanup6G.test.ts:8` — уже сведён в `batch458`).
>   * **`Audit60-RO` (`F-06`/`F-08`/`F-15`):** `licensingService.ts` прямой `Number(row.monthlyPriceKopecks)` без safe-integer guard; `controlPlaneRepository.ts` раннее продление затирает оплаченный остаток; `bankInstallmentEngine.ts:86,196,198,310` и `patientFriendlyBilling.ts:410,441,444` (`ru-RU` + `₽` / `"500 000 ₽"`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = 1d7b753c91`, `DocsSync-Wave59` — `B597/B598/B602/B604/B605` ✅ + `Audit58-RO` Payroll `F-01/03/04/12/13/16`):*
> - **✅ В `HEAD = 1d7b753c91` (`Wave59`):** `B602` (`89faf4f07c`) — **`T-Bank REFUNDING → pending`** (закрыт риск двойного возврата!), **`sberWebhook`** (`inArray`, SQL `SUM`, **`insertedNewCounterRow`**, `paymentStateTransition.ts` / `idempotencyHandler.ts`), tenant `circuitKey`/RAM; `B597` (`1c35741d99`) — UI предупреждение **`needsLedgerReconciliation`** в `RefundReceiptVerificationView`/`useRefundServiceModalController`; `B605` (`7b18150e81`) — честный **`QuickCreateInvoiceModal`** (пустая цена, пресеты из каталога, `resetDraft`); `B604` (`59c87213ca`) — `canSpend=false` default (`familyGroupWriteRoutes`), `planApprovedInvoiceService` qty/`on_selection`, `ndflXmlGenerator` TZ; `B598` (`894a6d4116`) — `clawbackPeriodFilter` переведён на `<=` для уволенного врача. *(Примечание T.A.R.S.: отдельного файла `partialRefundEngine` в `apps/api/src` нет — логика возвратов в `refundExecutionEngine.ts`, non-RU хвост проверять там.)*
> - **🔴 Открыто (`Audit58-RO` Payroll `B609`, тест `batch609*` в WT):** **`F-01` [Blocker]** нет `UNIQUE(org, doctor, period)` на `doctor_payroll_statements` (двойная выплата); **`F-03` [Critical]** гонка `payroll_clawback_adjustments` + CHECK `'applied_partial'`; **`F-04` [Major]** `effectiveFrom <= toDate` + tie-breaker в `doctor_commissions` и `UNIQUE` на `pricelist_doctor_payrolls`; **`F-12` [Critical]** split-month **`fromStr` вместо `toStr`** в `payrollCalculationsHandler.ts:181` и `payrollSettlementHandlers.ts:213` (уволенный врач выпадает!); **`F-13` [Major]** `reopenSettlementPeriodInDb:760-797` не обновляет Z-отчёт при закрытой прошлой смене; **`F-16` [Major]** дубль `rkoNumber` при `doctorId: "all"`.
>
> 📦 **Архив 1:1 (`DocsSync-Wave59`, `2027-01-02`):** срезы `Wave58` и `Wave57` (`L3..L14`, `12 L`) перенесены без потерь (`missingNonEmptyLines = 0`) в [`BILLING_AND_FINANCE_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/BILLING_AND_FINANCE_ARCHIVE.md).
> 📦 **Архив 1:1 (`DocsSync-Wave58`, `2027-01-02`):** срезы `Wave56..Wave34` (`L7..L130`, `124 L`) перенесены без потерь в [`BILLING_AND_FINANCE_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/BILLING_AND_FINANCE_ARCHIVE.md) (`missingNonEmptyLines = 0`).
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
