# BILLING_AND_FINANCE — 1:1 Lossless Historical Archive

> Перенесено из `.agents/BILLING_AND_FINANCE.md` (правило `>700L -> 1:1 *_ARCHIVE.md`, 2026-12-27). Включает закрытые исторические журналы Red Team (разделы 7–10, 12–16) без потерь.

## 🛡️ 7. Реестр устранённых дефектов кассово-финансового контура (DEF-FIN-01...13)

1. DEF-FIN-01 [ЗАКРЫТО]: Мокап счетов в LocalStorage в обход БД в `InvoicesView.tsx` полностью заменен на реальное взаимодействие с `POST /api/invoices` и `GET /api/invoices`. Создание счета генерирует UUIDv7 в PostgreSQL (`patient_invoices`), исключая ошибку `BillingValidationError: invalid uuid` при последующей оплате.
2. DEF-FIN-02 [ЗАКРЫТО]: В `useInvoicesData.ts` исправлен приоритет разбора ответа сервера (`data.invoices ?? (Array.isArray(data) ? data : data.items ?? [])`), что гарантирует корректную загрузку счетов, а не позиций услуг.
3. DEF-FIN-03 [ЗАКРЫТО]: Полная синхронизация колонок `total_rub` и `total_amount_rub` в `createInvoiceDraftTool.ts` и роутах счетов.
4. DEF-FIN-04 [ЗАКРЫТО]: Раздвоение кассовых смен устранено: паразитная таблица `cash_shifts` удалена из сидеров, все кассовые смены и операции ведутся строго через `cash_box_shifts` и `cash_operations`.
5. DEF-FIN-05 [ЗАКРЫТО]: Вымышленное «Постановление №659» и блокирующий `Decree659Error` полностью удалены. Заменены на пассивные информационные разъяснения по ст. 149 НК РФ (освобождение медицинских услуг от НДС). Тесты-саботажники `decree659*.test.ts` физически удалены через `git rm`.
6. DEF-FIN-06 [ЗАКРЫТО]: Сигнатуры роутов получения счетов `GET /api/invoices` и `GET /api/billing/invoices` взаимно унифицированы (`{ success: true, data, invoices, items }`).
7. DEF-FIN-07 [ЗАКРЫТО]: Канцелярит и сырые регуляторные теги («ФФД 1.2», теги 1214/1054) полностью устранены из пользовательского UI в пользу чистого клинического русского языка.
8. DEF-FIN-08 [ЗАКРЫТО]: Свободный чек (Walk-In payment) и розничная продажа без карты пациента (ст. 1.2 и 4.7 54-ФЗ). В `useCashRegisterStudioState.ts` разрешена продажа физлицам без `patientId` (`isRetailSale: true`), а в `cashboxPaymentProcessor.ts` снята блокировка `400 PatientRequired` — операция фискализируется и связывается с системным розничным покупателем в PostgreSQL 18.
9. DEF-FIN-09 [ЗАКРЫТО]: Восстановление позиций услуг в счетах (`createInvoiceHandler.ts`, `getInvoiceByIdHandler.ts`, `listInvoicesHandler.ts`).
10. DEF-FIN-10 [ЗАКРЫТО]: Ликвидация раскола платежных пайплайнов (Мандат 8bf). Вызовы проведения платежей на фронтенде унифицированы на единый канонический роут `POST /api/cashbox/payments` без костыльных цепочек фолбеков (`recordCrmPayment.ts`, `executeManualCardTerminalConfirm.ts`, `familyCombinedCheckoutApi.ts`). `cashboxPaymentRequestSchema` расширена поддержкой `familyGroupId`, `payerFullName` и раздельных рублей/копеек по тендерам (`cashAmountRub`, `electronicAmountRub`, `depositAmountRub`, `bonusAmountRub`).
11. DEF-FIN-11 [ЗАКРЫТО]: Реляционная таблица `invoice_items` (Мандат 8bf). Устранен антипаттерн парсинга `treatment_items.notes LIKE '%invoiceId%'`. Добавлена физическая таблица `invoice_items` с RLS-изоляцией, внешними ключами и индексами, выполнена DDL-миграция `0244_invoice_items_table.sql`. Создание и чтение счетов в `createInvoiceHandler.ts`, `getInvoiceByIdHandler.ts` и `listInvoicesHandler.ts` переведено на прямую реляционную связь.
12. DEF-FIN-12 [ЗАКРЫТО]: Атомарный комбинированный сплит с семейным кошельком (Мандат 8bf). Исключен сценарий рассинхрона из двух последовательных сетевых запросов (`/api/finance/family/pay` с последующим `/api/billing/payments`). Клиент совершает ровно 1 сетевой вызов с мульти-тендером, сервер атомарно в одной транзакции блокирует строку кошелька `FOR UPDATE`, дебетует баланс, проводит платеж и ставит чек в очередь 54-ФЗ.
13. DEF-FIN-13 [ЗАКРЫТО]: Устранение фиктивных ФД/ФПД и хардкодного ФН (Мандаты 8e, 8n). В `fiscalAccounting.ts` удалена генерация фиктивных номеров ФД и хэш-функции ФПД до реальной печати на ККТ. Удален хардкод ФН `"9960440300123456"`. Подлинные фискальные атрибуты сохраняются только из ответа ККТ/драйвера, а чеки до печати ставятся в `fiscalReceiptQueue` со статусом `pending_print`.
14. Сироты и дубликаты [ЗАКРЫТО]: Физически удалены через `git rm`:
   - 9 файлов мёртвой папки `apps/web/src/components/cashbox/checkout/`
   - 5 фасадов-пустышек (`CashCheckoutStudioModal.tsx`, `CashRegisterCheckoutModal.tsx` и др.)
   - 10 тестов к Постановлению №659 и файл `decree659Audit.ts`
   - Тесты и каталоги бренда StomX
15. 4-State Visual Proof [ЗАКРЫТО]: Сняты реальные скриншоты живого приложения и лично отсмотрены через `read_file`:
   - ☀️ PC Light 1440x900 (`01_cashbox_studio_pc_light_1440x900.png` — 71.6 KB)
   - 🌙 PC Dark 1440x900 (`02_cashbox_studio_pc_dark_1440x900.png` — 70.8 KB)
   - 📱 Mobile Light 390x844 (`03_cashbox_studio_mobile_light_390x844.png` — 117.4 KB)
   - 📱 Mobile Dark 390x844 (`04_cashbox_studio_mobile_dark_390x844.png` — 114.1 KB)
16. DEF-FIN-16 [ЗАКРЫТО] (Red Team Демайнинг и Анти-Any по Мандатам 8be/8bk):
   - В `apps/web/src/components/cashbox/studioModules/useCashRegisterStudioState.ts` устранен скрытый двойной каст `(netErr as unknown as { status: number })` при обработке сбоев сети 502/503/504. Реализован строгий типизированный класс `CashRegisterNetworkError` с безопасным `instanceof` guard.
   - Во всем модуле кассы и фискального стека (`CashRegisterStudioModal.tsx`, `useCashRegisterStudioState.ts`, `studioModules/`, `cashboxPaymentProcessor.ts`, `fiscal/`) гарантировано 0 вхождений `as any`, `as unknown as`, `as never` и non-null assertions `!`.
   - Все финансовые расчеты ведутся строго в целочисленных копейках `amountKopecks` (BIGINT) с защитой от float-ошибок.
   - Внедрен 0px визуальный шум для нормы: пациент-физлицо по умолчанию (без требования ИНН, без 3 гигантских плиток). Вторичный переключатель «Организация / ИП →» аккуратно открывает сегментированный выбор с валидацией 10/12 цифр ИНН только для юрлиц/ИП.
   - Автономия врача (Мандат 8e): скидки до 100% (гарантийная переделка 0 ₽ без фискального чека), 0 заблокированных кнопок на Primary CTA.
   - Сплит-оплата: атомарный мульти-тендер (нал + терминал + СБП QR + семейный депозит/аванс) с авто-расчетом остатка в 1 клик.
   - Машинные гейты (Exit Code 0): `check:encoding`, `check:react-hooks`, `check:buttons`, unit-тесты (11/11 web, 76/76 fiscal, 18/18 api).
17. DEF-FIN-17 [ЗАКРЫТО] (Red Team Fixer 1 — Касса, 54-ФЗ, Сплит, Семейный баланс):
   - Sev 1: Ликвидированы битые импорты удаленного `paymentModalTypes.js` в `types.ts`, `VisitBillingSummarySection.tsx`, `useVisitSummaryModalState.ts`. `PaymentMethodTab` централизован в `apps/web/src/components/cashbox/cashRegisterSplitsData.ts`.
   - Sev 1: Ликвидирован OOM Full Table Scan в `apps/api/src/services/familyWallet/familyFnsTaxService.ts:98-105` — фильтрация всех платежей организации в Node.js заменена на строгий реляционный SQL-запрос через `inArray(payments.patientId, memberIds)` с защитным условием пустых участников.
   - Sev 2: Снята блокировка Primary CTA (Мандат 8e) в `RefundModalFooter.tsx:40-41` (`!hasSelection` удален из `disabled`, исключены классы `disabled:cursor-not-allowed` и `disabled:opacity-50`, обеспечен мгновенный клик без искусственных барьеров).
   - Sev 2: Устранена утечка ТЗ «ИНН для физических лиц не требуется» и хардкод `#0f172a` в `CashFlowFormInputs.tsx` с заменой на семантический токен `var(--ink)`.
   - Sev 2: Устранены градиенты на кнопках в `OfflineFiscalBatchModal.tsx` с заменой на благородный тиловый токен `bg-[var(--teal,#0d9488)]`.
   - **Снос сирот (`git rm`)**: Физически удалены 8 мертвых файлов (`PaymentFamilyDepositView.tsx`, `DepositTopupModal.tsx`, `depositModal/` 6 файлов).
   - 4-State Visual Proof: Сняты 4 канонических скриншота на живом сервере Vite (81 KB, 78 KB, 125 KB, 124 KB) и лично осмотрены через `read_file` (Zero-Clipping, 1 Primary CTA #0d9488, 0px горизонтального скролла, Apple HIG).
18. DEF-FIN-18 [ЗАКРЫТО] (Red Team Lead Cashbox Fixer — Унификация платежных контуров, DTO счетов, канонические смены и снос призрачных роутов):
   - Ликвидация параллельного платежного контура: Устаревший `POST /api/billing/payments` в `apps/api/src/routes/billingRoutes/handlers/paymentCreateHandler.ts` полностью перенаправлен на канонический транзакционный процессор `processCashboxPayment` (`cashboxPaymentProcessor.ts`), гарантируя единую ACID-транзакцию с `pg_advisory_xact_lock`, очередь фискализации `fiscalReceiptQueue`, сплит-тендеры, депозиты и 100% скидки врача.
   - Синхронизация DTO счетов: `apps/api/src/routes/billingRoutes/handlers/billingInvoicesHandler.ts` переведен на прямой вызов `handleListInvoices`, устраняя рассинхрон DTO и обеспечивая возврат полных позиций услуг и ФИО пациента.
   - Единый источник копеечной арифметики: `packages/shared/src/fiscal/kopecksArithmetic.ts` переведен на прозрачный ре-экспорт из `packages/shared/src/money.ts` (`rublesToKopecks`, `kopecksToRubles`), устраняя дублирование алгоритмов.
   - Канонический эндпоинт кассовой смены: В `apps/web/src/components/shift/cashShiftService.ts` ликвидирован массив перебора fallback-роутов. Закреплен ровно 1 канонический путь: `POST /api/cashbox/shift/open` и `POST /api/cashbox/shift/close`.
   - Снос призрачного роута в ЭМК: В `apps/web/src/components/visit/emkTab/VisitEmkModals.tsx` призрачный вызов несуществующего `/api/billing/fiscalize-receipt` заменен на штатный запуск кассовой студии через `dente:open-cashbox` (`mode: "checkout"`).
   - Машинные гейты и 4-State Visual Proof: `tsc --noEmit` по затронутым модулям — 0 ошибок. Тесты `financialConcurrentPayments.test.ts` (6/6 PASS), `apiContractsAndErrorHardening.test.ts` (37/37 PASS), `cashboxSsotScreens.test.tsx` (11/11 PASS), `fiscal` тесты (76/76 PASS). В `docs/proofs/cashbox/` зафиксированы и лично осмотрены через `read_file` 4 скриншота: `01_cashbox_studio_pc_light_1440x900.png` (77.9 KB), `02_cashbox_studio_pc_dark_1440x900.png` (74.8 KB), `03_cashbox_studio_mobile_light_390x844.png` (123.9 KB), `04_cashbox_studio_mobile_dark_390x844.png` (123.6 KB).

---

## 💼 8. Реестр устранённых дефектов расчета зарплаты и смен врачей (DEF-PAYROLL-01...04)

1. DEF-PAYROLL-01 [ЗАКРЫТО]: Паралич экрана начислений в продакшене устранен. В `useDoctorPayrollTabData.ts` добавлена автоматическая гидратация списка врачей клиники через `GET /api/v1/doctors` при отсутствии входного пропса `doctorsList`. Исключен ложный пустой стейт «Врачи не зарегистрированы».
2. DEF-PAYROLL-02 [ЗАКРЫТО]: Ликвидировано двойное монтирование модалки в `FinancePatientModalsSubhost.tsx` (ранее рендерилась дважды под `s.isTimesheetT13Open` и `isDoctorPayrollOpen`).
3. DEF-PAYROLL-03 [ЗАКРЫТО]: Искоренен советский птичий язык и канцелярит Т-51 / Т-13 в пользовательском UI. Заменены на естественные клинические термины: «Ведомость начисления зарплаты» и «Табель рабочего времени» (Мандат 8x).
4. DEF-PAYROLL-04 [ЗАКРЫТО]: Консолидирован расчет процентов и комиссий вокруг канонического `doctorPayrollEngine.ts` из `@dental/shared`. Устранен тройной раскол логики, обеспечена формула Net Revenue = Услуги - ЗТЛ - Материалы.
5. DEF-PAYROLL-05 [ЗАКРЫТО]: Полная синхронизация расчета зарплат между `payroll.ts`, `doctorPerformancePayrollRoutes.ts` (`financialExecutiveReports.ts`) и `payoutsHandler.ts` (`doctorPayouts/formula.ts`). Расчёт выплат переведён на стандарт PAY-01 (Net Revenue = Выручка - Материалы - ЗТЛ, Начислено = Net Base × Ставка). Устранены `as any` и небезопасные касты `request.query / request.body`, внедрены строгие Zod-схемы `payrollCalculationsQuerySchema` и `reopenSettlementSchema`. Восстановлены и успешно пройдены 21/21 тестов `doctorPayouts.test.ts`. В `staffPayrollExports.ts` введены канонические функции клинических ведомостей `generateStaffPayrollLedgerCsv` и `generateStaffPayrollLedgerHtml`.
6. DEF-PNL-01 [ЗАКРЫТО]: В `kpiPnlMath.ts` (`@dental/shared`) полностью ликвидированы синтетические захардкоженные проценты расходов клиники (ранее 35% материалы, 25% лаборатория, 28% ФОТ). При отсутствии первичных проводок из базы данных возвращается строго 0 копеек и флаги фактического наличия данных (`hasActualMaterialsCost`, `hasActualLabCost`, `hasActualDoctorPayroll`) без галлюцинаций затрат из воздуха. Закреплено юнит-тестом `prevents DEFECT-PNL-SYNTHETIC-COSTS` в `executiveDashboard.test.ts`.
7. 4-State Visual Proof [ЗАКРЫТО]:
   - ☀️ PC Light 1440x900 (`01_doctor_payroll_pc_light_1440x900.png` — 151.1 KB)
   - 🌙 PC Dark 1440x900 (`02_doctor_payroll_pc_dark_1440x900.png` — 187.5 KB)
   - 📱 Mobile Light 390x844 (`03_doctor_payroll_mobile_light_390x844.png` — 148.0 KB)
   - 📱 Mobile Dark 390x844 (`04_doctor_payroll_mobile_dark_390x844.png` — 143.1 KB)
   - Лично осмотрены через `read_file`: Zero-Clipping, 1 Primary CTA #0d9488, Segmented Control, 0px горизонтального скролла.

8. DEF-PAYROLL-FIXER-01...06 [ЗАКРЫТО] (Red Team Fixer Surgeon — Безопасность начислений, ликвидация хардкодов и сдвоенных модалок):
   - DEF-PAYROLL-01 [ЗАКРЫТО] (Утечка зарплат коллег врачу): в `apps/api/src/routes/payroll.ts` внедрен `requirePayoutAccess`. Если у пользователя `payroll.read.own` (роль `doctor`/`assistant`), запрещен просмотр чужих данных и `?doctorId=all` с выдачей 403 `PermissionDenied`. Закрытие и открытие периодов ограничено `payroll.read` (403 для рядовых врачей).
   - DEF-PAYROLL-02 [ЗАКРЫТО] (Рассинхрон прав в отчетах): в `apps/api/src/routes/reports/doctorPerformancePayrollRoutes.ts` роут `/api/reports/doctor-payroll` переведен с `analytics.read` на `requirePayoutAccess`. В `financialExecutiveReports.ts` добавлена поддержка `filterDoctorId`: для врачей с `payroll.read.own` отдаются строго их строки и исключаются данные коллег и ассистентов.
   - **DEF-PAYROLL-03 [ЗАКРЫТО] (Хардкод "doc-volkov" в UI)**: в `GlobalDoctorPayrollModal.tsx` удален позорный хардкод `|| "doc-volkov"`. При отсутствии выбранного врача модалка отображает честный пустой стейт / выбор специалиста (Мандат 8k/8bj).
   - DEF-PAYROLL-04 [ЗАКРЫТО] (Дублирование открытия модалки): из `DirectPayrollLauncher.tsx` удален слушатель `dente:open-doctor-payroll`, исключено параллельное открытие двух окон.
   - DEF-PAYROLL-05 [ЗАКРЫТО] (Копеечные DTO и ликвидация делений на 100 в БД): в `payrollSettlementDbQueries.ts` сырое деление `/ 100` заменено на канонический `kopecksToRubles` из `@dental/shared`. В `payroll.ts` схема `closeSettlementSchema` унифицирована на целочисленные копейки `*Kopecks: z.number().int()`.
   - DEF-PAYROLL-06 [ЗАКРЫТО] (Маскирование ставок комиссии в общем списке): в `GET /api/v1/doctors` процентные ставки (`commissionPercent`, `defaultShiftRateKop`, `minGuaranteeMonthlyKop`) маскируются (0%), если у вызывающего нет прав `payroll.read` (и он не смотрит себя).
   - Тестовое покрытие и 4-State Visual Proofs: 8/8 API тестов в `payrollStudioInquisition.test.ts` (100% green), 74/74 Web payroll vitest (100% green). Сняты 4 скриншота в `docs/proofs/payroll/` (`01_payroll_pc_light.png`, `02_payroll_pc_dark.png`, `03_payroll_mobile_light.png`, `04_payroll_mobile_dark.png`) и лично осмотрены через `read_file` по 8 осям визуальной инспекции.

9. DEF-PAYROLL-07...12 [ЗАКРЫТО] (Doctor Payroll Fixer Surgeon — Устранение 6 дефектов в модуле начисления зарплаты):
   - DEF-PAYROLL-07 [ЗАКРЫТО] (Изоляция арендаторов в GET /api/v1/doctors): устранен тихий fallback `"00000000-0000-0000-0000-000000000001"`. При отсутствии `identity.organizationId` сервер возвращает 401 `AuthRequired` (Мандат 8n).
   - DEF-PAYROLL-08 [ЗАКРЫТО] (Сквозной Idempotency-Key в PostgreSQL): в `POST /api/v1/payroll/close-settlement` внедрена проверка и транзакционное сохранение заголовка `Idempotency-Key` (UUIDv7) в таблице `idempotencyKeys` (ACID-транзакция со списанием РКО). Повторные запросы возвращают сохраненный статус с `idempotency-replayed: true` (Мандат 8bo, 8zp).
   - DEF-PAYROLL-09 [ЗАКРЫТО] (Ликвидация Math.round float во фронтенде): в `GlobalDoctorPayrollModal.tsx` ручные `Math.round(rub * 100)` заменены на канонический `rublesToKopecks` из `@dental/shared/src/money.ts` (Мандат 8bm).
   - DEF-PAYROLL-10 [ЗАКРЫТО] (Прогрессивный расчет НДФЛ в кошельке врача): в `useDoctorWalletLogic.ts` примитивный `Math.round(earnedKop * 0.13)` заменен на канонический `calculateProgressiveNdflTax` из `@dental/shared` со шкалой 13%/15% и округлением до рубля по ст. 224/225 НК РФ.
   - DEF-PAYROLL-11 [ЗАКРЫТО] (Единая формула комиссии врача в API): в `doctorMyEarningsHandler.ts` инлайн-расчет комиссий заменен на `calculateDoctorCommissionKopecks` из `@dental/shared` (Мандат 8bf).
   - DEF-PAYROLL-12 [ЗАКРЫТО] (Снос сироты DirectDoctorWalletLauncher): мертвый неиспользуемый файл `DirectDoctorWalletLauncher.tsx` физически удален через `git rm` (Мандат 8aq, 8bj).
   - Тестовое покрытие: 10/10 тестов в `payrollStudioInquisition.test.ts` (100% green), 7/7 тестов в `doctorPayroll.test.ts` (100% green), 4/4 в `payrollCalculationsRealDb.test.ts`, 11/11 в `doctorPayrollSSOTSuite.test.tsx`. Компиляторы `tsc` API и Web — Exit Code 0.

10. DEF-PAYROLL-13...16 [ЗАКРЫТО] (Red Team Fixer Surgeon Домен N — Сдельная оплата, Net Margin и синхронизация кошелька врача):
   - DEF-PAYROLL-13 [ЗАКРЫТО] (Снос клонов doctorNetSalaryEngine.ts и локального реэкспорта doctorShiftEarnings.ts): физически удалены `packages/shared/src/finance/doctorNetSalaryEngine.ts` и `apps/web/src/components/doctor/doctorShiftEarnings.ts` (`git rm`). В `doctorNetSalaryBridge.ts` вычищены устаревшие методы `calculateDoctorSalary`, `calculateStandardDoctorSalary`, `calculateDoctorNetSalary`, `calculateServicesPayrollBreakdown`, `calculateDiscountSalaryBase`. Импорты всех веб-компонентов переведены на канонический `@dental/shared` (Мандат 8bf, 8bj).
   - DEF-PAYROLL-14 [ЗАКРЫТО] (Искоренение float-деления / 100 в расчете комиссий врача и аренды кресла): в `doctorRentalAndBonusEngine.ts` и `doctorShiftEarnings.ts` ручные деления `/ 100` заменены на канонические функции `percentageOfKopecks` и `calculatePercentDiscountKopecks` из `packages/shared/src/money.ts`. Исключен копеечный дрейф (Мандат 8bm).
   - DEF-PAYROLL-15 [ЗАКРЫТО] (Испарение расходов ЗТЛ при превышении выручки отдельной услуги, DEFECT 2): в `doctorPayrollDbQueries.ts` реализован гарантированный алгоритм дораспределения затрат зуботехнической лаборатории: сначала по свободной марже ортопедических услуг, затем по объёму ортопедических услуг, а при их отсутствии — через балансовую запись периода (`ЗТЛ-БАЛАНС`), гарантируя сохранение всех 1,500,000 коп. расходов ЗТЛ без потерь (тест `doctorPayroll.test.ts:555` 100% PASS).
   - DEF-PAYROLL-16 [ЗАКРЫТО] (Синхронизация построчных и агрегированных начислений в кошельке врача): в `doctorMyEarningsHandler.ts` расчет построчных комиссий услуг и категориальной разбивки приведен в строгое соответствие с `doctorPayrollEngine` (`percentageOfKopecks`, учет `retail_hygiene` и кодов услуг), обеспечивая равенство сумм по строкам и итогового `totalDoctorEarnedKop`.
   - Тестовое покрытие: 8/8 в `doctorPayroll.test.ts`, 12/12 в `doctorPayrollEngine.test.ts`, 6/6 в `doctorNetSalaryEngine.test.ts`, 4/4 в `payrollCalculationsRealDb.test.ts`, 11/11 в `payrollStudioInquisition.test.ts`, 3/3 в `doctorShiftEarnings.test.ts` (100% green). Санитарный храповик `check-staged-safety.mjs` — Exit Code 0.

---

## 🏥 8.1. Реестр устранённых дефектов страховой медицины и ДМС (DEF-DMS-01...06, Red Team Fixer Домен 25)

1. DEF-DMS-01 [ЗАКРЫТО] (Декомпозиция DmsStudioModal.tsx, Мандат 8b):
   - Монолит `DmsStudioModal.tsx` сокращен с 575 до 230 строк (значительно ниже лимита 400 строк).
   - Стейт табов, загрузка гарантийных писем из Fastify API, расчет сплита франшизы и экспорт реестров вынесены в специализированный хук `apps/web/src/components/insurance/studio/useDmsStudioState.ts` (275 строк).
2. DEF-DMS-02 [ЗАКРЫТО] (Ликвидация TS2305 DmsSplitLineResult, Мандат 8be):
   - В `apps/web/src/components/insurance/studio/DmsSplitBillingTab.tsx:4` несуществующий тип `DmsGuaranteeLineSplit` заменен на канонический `DmsSplitLineResult` из `@dental/shared`.
   - В `packages/shared/src/index.ts` добавлен канонический алиас `export type DmsGuaranteeLineSplit = DmsSplitLineResult;`.
3. DEF-DMS-03 [ЗАКРЫТО] (Ликвидация хардкодных цветов Tailwind, Мандаты 8am, 8bh):
   - В `InsuranceContractModal.tsx:187,389,405,432` и `InsuranceGuaranteeLettersList.tsx:37,64` устранены утилиты `bg-emerald-500/15`, `text-emerald-600`, `text-blue-500`, `accent-emerald-600`.
   - Все контролы и индикаторы переведены на семантические CSS-токены DENTE: `var(--teal)`, `var(--teal-surface)`, `var(--muted)`, `var(--line)`.
4. DEF-DMS-04 [ЗАКРЫТО] (Ликвидация non-null assertion '!', Мандат 8be):
   - В `apps/web/src/components/settings/insuranceModules/InsuranceDmsTariffTable.tsx:42` устранен `contracts[0]!`.
   - Внедрен безопасный fallback и защитный guard-clause `if (!selectedContract) return null;`.
5. DEF-DMS-05 [ЗАКРЫТО] (Сквозной ДМС-сплит у кресла и касса, Мандат 8e):
   - В `apps/web/src/components/visit/VisitBillingModals.tsx` добавлен проброс коллбэка `onApplySplitToCashbox` и эвент `dente:dms-split-applied`, мгновенно передающий утвержденный сплит визита в кассовый контур.
6. DEF-DMS-06 [ЗАКРЫТО] (Автозакрытие модалки и изоляция z-index футера, Мандат 8am):
   - В `useDmsStudioState.ts:handleApplySplit` добавлено автоматическое закрытие модалки на `onClose()` при подтверждении сплита.
   - В `apps/web/src/components/insurance/insurance.css` z-index модального бэкдропа установлен в `100050`, а футера модалки — в `100060`. Фоновые тосты (`z-index: 99999`) больше не перекрывают Primary CTA «Утвердить ДМС-сплит».
7. 4-State Visual Proof [ЗАКРЫТО]:
   - ☀️ PC Light 1440x900 (`01_dms_insurance_pc_light_1440x900.png` — 397 KB)
   - 🌙 PC Dark 1440x900 (`02_dms_insurance_pc_dark_1440x900.png` — 478 KB)
   - 📱 Mobile Light 390x844 (`03_dms_insurance_mobile_light_390x844.png` — 165 KB)
   - 📱 Mobile Dark 390x844 (`04_dms_insurance_mobile_dark_390x844.png` — 166 KB)
   - Лично осмотрены через `read_file`: Zero-Clipping, ровно 1 Primary CTA, 0px горизонтального скролла, отсутствие перекрытия кнопки тостами.

8. DEF-DMS-FIXER-01...05 [ЗАКРЫТО] (Red Team Fixer Surgeon — Домен 11: ДМС и Страхование, Мандаты 8bm, 8bo, 8zp):
   - **DEF-DMS-FIXER-01 [ЗАКРЫТО] (Ликвидация Float-Math и ручных `* 100` / `/ 100`, Мандат 8bm)**: В `guaranteeLetterHandlers.ts` (строки 98-100, 174-175, 223, 259, 283-284, 373-377, 416-417, 632-637, 641-643, 691-692, 732), `insuranceAnalyticsHandlers.ts` (строки 288-291, 311-312, 401-407) и `dmsFranchiseEngine.ts` (строки 388, 460, 467, 484, 545-546, 571, 576-583) все кустарные `Math.round(* 100)` и деления `/ 100` заменены на канонические функции `rublesToKopecks` и `kopecksToRubles` из `@dental/shared/src/money.ts`.
   - **DEF-DMS-FIXER-02 [ЗАКРЫТО] (Транзакционная целостность через `await db.transaction`, Мандат 8bo)**: В `claimApprovalHandlers.ts` (роуты `/api/insurance/claims/transition-status` и `/api/insurance/pre-auth/request`), `guaranteeLetterHandlers.ts` (роуты создания, редактирования, отзыва ГП и списания), `policyMutationHandlers.ts` (роуты создания, редактирования, деактивации договоров ДМС и `POST /quick-attach`) все мутации БД обернуты в атомарные `await db.transaction(async (tx) => { ... })` со строгими блокировками `for("update")` и запретом глобального `db` внутри транзакции.
   - DEF-DMS-FIXER-03 [ЗАКРЫТО] (Сквозная идемпотентность списания по ГП, Мандаты 8zp, 8bo): В `guaranteeLetterHandlers.ts` (`POST /api/insurance/guarantee-letters/:letterId/record-usage`) внедрено извлечение `request.headers['idempotency-key']`, `x-idempotency-key` и `clientMutationId`, сверка с таблицей `idempotencyKeys` (с возвратом `idempotency-replayed` для выполненных или 409 Conflict для in_flight) и сохранение результата в единой ACID-транзакции.
   - DEF-DMS-FIXER-04 [ЗАКРЫТО] (Заголовки мутаций договоров ДМС в UI, Мандат 8zp): В `useInsuranceContractsController.ts` в функциях `handleCreateContract`, `handleUpdateContract`, `handleDeleteContract` устаревший `auth.denteClinicalReadHeaders` заменен на канонический `auth.denteClinicalMutationHeaders`, передающий сквозной `Idempotency-Key` на сервер.
   - DEF-DMS-FIXER-05 [ЗАКРЫТО] (Ликвидация сырого console.warn в рантайме ЭМК): В `useVisitBillingDms.ts` вызов `console.warn` заменен на тихий логгер `logger.warn`, а расчет остатков покрытия переведен на `kopecksToRubles`.
   - Тестовое покрытие и компилятор: 21/21 тест `dmsFranchiseEngine.test.ts` PASS, 5/5 тестов `insuranceBody.test.ts` PASS, 5/5 тестов `insuranceGuaranteeLetterSafety.test.ts` PASS, 8/8 тестов `insuranceDmsCoverage.test.ts` PASS, 4/4 тестов `insuranceCashboxSplitAndOverdraft.test.ts` PASS, 8/8 тестов `insuranceRegistry.test.ts` PASS. Exit Code 0 по компиляторам `@dental/api` и `@dental/web` для всех затронутых модулей.

---

## 🎁 8.2. Реестр устранённых дефектов программы лояльности, сертификатов и семейного баланса (DEF-LOYALTY-01...06, Red Team Fixer Домен 27)

1. **DEF-LOYALTY-01 [ЗАКРЫТО] (Физический снос 4 мертвых сирот через `git rm`, Мандаты 8bf, 8aq)**:
   - Физически удалены 4 устаревших псевдо-компонента и хука:
     * `apps/web/src/components/patients/PatientLoyaltyHeader.tsx`
     * `apps/web/src/components/patients/loyalty/LoyaltyTierDropdown.tsx`
     * `apps/web/src/components/patients/loyalty/loyaltyConfig.ts`
     * `apps/web/src/components/patients/loyalty/usePatientLoyalty.ts`
   - Единым и единственным SSOT закреплены `packages/shared/src/finance/loyaltyProgram.ts` и Студия `apps/web/src/components/loyalty/LoyaltyStudioModal.tsx`.
2. DEF-LOYALTY-02 [ЗАКРЫТО] (Синхронизация матрицы грейдов и клинический язык, Мандаты 8ap, 8x):
   - В `loyaltyProgram.ts`, `loyaltyCatalogData.ts` и `loyaltyEngine.test.ts` полностью синхронизирована матрица программы:
     * Silver: 3% кэшбэк, 30% лимит списания;
     * Gold: 5% кэшбэк, 50% лимит списания;
     * Platinum: 10% кэшбэк, 70% лимит списания;
     * Family: 7% кэшбэк, 50% лимит списания.
   - Устранен корпоративный дев-сленг и лозунги: в привилегиях закреплен чистый клинический язык («Приоритетная связь с лечащим врачом»).
3. DEF-LOYALTY-03 [ЗАКРЫТО] (Целочисленные копейки без float drift, Мандат 8bm):
   - Полная ликвидация вычислений с плавающей точкой в балансах, начислениях, списаниях и номиналах сертификатов.
   - В `bonusBalanceService.ts`, `bonusRedemptionService.ts`, `familyWalletTypes.ts`, `familyPriceGuard.ts`, `familySpendAuthorization.ts` все суммы переведены на `*Kopecks` / `*Kop` (целые числа).
4. **DEF-LOYALTY-04 [ЗАКРЫТО] (Ликвидация уязвимости `|| orgId` в сертификатах)**:
   - В `apps/api/src/routes/loyaltyModules/loyaltyCertificateRoutes.ts` устранен опасный fallback `|| orgId` при погашении сертификатов, исключающий утечку и погашение сертификатов чужих организаций и филиалов.
5. DEF-LOYALTY-05 [ЗАКРЫТО] (Идемпотентность транзакций и Zero-Leak честный Empty State, Мандаты 8zp, 8zq, 8k):
   - Все POST-запросы начисления и списания снабжены заголовком `"Idempotency-Key": crypto.randomUUID()`.
   - В `LoyaltyStudioModal.tsx` удален синтетический мок-пациент по умолчанию `pat-demo-01`. При открытии без контекста пациента отображается честный Empty State с выбором пациента.
6. DEF-LOYALTY-06 [ЗАКРЫТО] (Соблюдение Sweet Spot строк, Apple HIG и машинные гейты, Мандаты 8b, 8be, 8am):
   - `LoyaltyStudioModal.tsx` декомпозирован и зафиксирован на 471 строке (норма 380–480 строк).
   - `loyaltyCatalogData.ts` оптимизирован до 332 строк (норма 280–350 строк).
   - `DirectLoyaltyLauncher.tsx` смонтирован в `AppShell.tsx:381`.
   - Дизайн-токены: ровно 1 Primary CTA `bg-[var(--primary)] text-white`, нейтральный Secondary, sentence case без `uppercase`, тач-таргеты >= 44x44px.
   - Тесты: 69/69 web unit tests PASS, 31/31 api tests PASS. В домене 27 — 0 ошибок `tsc --noEmit`.
7. 4-State Visual Proof [ЗАКРЫТО]:
   - ☀️ PC Light 1440x900 (`loyalty_01_pc_light_1440x900.png` — 71.6 KB)
   - 🌙 PC Dark 1440x900 (`loyalty_02_pc_dark_1440x900.png` — 71.1 KB)
   - 📱 Mobile Light 390x844 (`loyalty_03_mobile_light_390x844.png` — 51.1 KB)
   - 📱 Mobile Dark 390x844 (`loyalty_04_mobile_dark_390x844.png` — 51.4 KB)
   - Лично осмотрены через `read_file`: Zero-Clipping, 1 Primary CTA в Noble Teal, 0px горизонтального скролла, нативные Segmented Controls.

---

## 🧾 8.3. Реестр устранённых дефектов кассы, сплит-платежей и чеков 54-ФЗ (DEF-FIN-18 / DEF-CASHBOX-01...06, Red Team Fixer Домен E)

1. DEF-FIN-18 / DEF-CASHBOX-01 [ЗАКРЫТО] (Ликвидация дублирующего фасада, Мандаты 8bf, 8aq):
   - Физически удален дублирующий фасад `apps/web/src/components/cashbox/cashboxCatalogData.ts` через `git rm`.
   - Все импорты перенаправлены на единый канонический SSOT `apps/web/src/components/cashbox/cashRegisterCatalogData.ts`.
   - Очищены ре-экспорты в `apps/web/src/components/cashbox/index.ts` и тестовые импорты в `cashboxSsotScreens.test.tsx`.
2. **DEF-CASHBOX-02 [ЗАКРЫТО] (Нормализация денежных расчётов через `@dental/shared/src/money.ts`, Мандат 8bm)**:
   - Ликвидированы все самодельные функции и кустарные вычисления `* 100` / `/ 100` в UI:
     * `CheckoutSplitPaymentPanel.tsx`: удалена кустарная `rubToKopecks`, подключен канонический `rublesToKopecks` из `@dental/shared`.
     * `CashierPaymentLauncherHosts.tsx`: вычисление `Math.round(debtRub * 100)` заменено на `rublesToKopecks(debtRub)`.
     * `sbpQrEngine.ts`: вычисление `Math.round(sumRub * 100)` заменено на `rublesToKopecks(sumRub)`.
     * `cashRegisterSplitsData.ts`: сырые деления `/ 100` заменены на `kopecksToRubles` и `formatKopecksToRubles` из `@dental/shared`.
     * `cashShiftService.ts`: `Math.round((payload.netRevenueRub || 0) * 100)` заменено на `rublesToKopecks`.
3. **DEF-CASHBOX-03 [ЗАКРЫТО] (Соблюдение контракта `exactOptionalPropertyTypes`, Мандат 8bl)**:
   - В интерфейс `CashRegisterStudioModalProps` в `apps/web/src/components/cashbox/CashRegisterStudioModal.tsx` добавлено поле `readonly orderId?: string | undefined;` в строгом соответствии с `exactOptionalPropertyTypes: true`.
   - Ошибка компилятора `TS2339` в строке 219 полностью устранена, `tsc --noEmit` по фронтенд-пакету чист.
4. DEF-CASHBOX-04 [ЗАКРЫТО] (Дизайн-токены и ликвидация сырого Tailwind, Мандат 8am):
   - Вычищены все прямые утилитарные цвета Tailwind (`text-emerald-600`, `bg-emerald-500/10`, `text-amber-600`, `text-rose-600`, `text-blue-600`) из модулей `studioModules/`:
     * `CashRegisterTapeSection.tsx`: иконка успешной печати переведена на семантический токен `text-[var(--success-ink)]`.
     * `CashRegisterCheckoutSection.tsx`: плашки и статусы переведены на `bg-[var(--success-soft)]`, `text-[var(--success-ink)]`, `text-[var(--warning-ink)]`.
     * `CheckoutDiscountAndPayerControls.tsx`: бейджи скидки оформлены через `text-[var(--success-ink)]`.
     * `CheckoutPaymentMethods.tsx`: кнопки способов оплаты переведены на `text-[var(--success-ink)]`, `text-[var(--warning-ink)]`, `text-[var(--danger-ink)]`.
     * `CheckoutSplitPaymentPanel.tsx`: сплиты и статус сходимости оформлены через семантические токены без неона.
     * `CashRegisterShiftSection.tsx`: статусы смены переведены на токены дизайн-системы.
5. DEF-CASHBOX-05 [ЗАКРЫТО] (Фискальная очередь и DEF-FIN-13 соответствие в тестах):
   - В тесте `apps/api/src/tests/routes/cashboxWalkInRetailPayment.test.ts` устаревшая проверка генерации номера чека до физической печати на ККТ заменена на валидацию постановки в фискальную очередь `fiscalReceiptQueueId` в полном соответствии со стандартом 54-ФЗ.
6. DEF-CASHBOX-06 [ЗАКРЫТО] (4-State Visual Proof и машинные гейты):
   - Пройдены все машинные гейты: `check:encoding` (20 141 файл OK), `check:buttons` (0 violations), `check:css-tokens` (0 violations), `check:react-hooks` (3 031 файл OK), unit-тесты (11/11 web, 27/27 api).
   - 4-State Visual Proof на живом приложении (Fastify 4100 + Vite 5173 + Postgres 5432) сняты и лично осмотрены через `read_file`:
     * ☀️ PC Light 1440x900 (`01_cashbox_pc_light_1440x900.png` — 80.6 KB)
     * 🌙 PC Dark 1440x900 (`02_cashbox_pc_dark_1440x900.png` — 78.4 KB)
     * 📱 Mobile Light 390x844 (`03_cashbox_mobile_light_390x844.png` — 125.0 KB)
     * 📱 Mobile Dark 390x844 (`04_cashbox_mobile_dark_390x844.png` — 124.1 KB)
   - Подтверждено: Zero-Clipping, ровно 1 Primary CTA (`bg-[var(--primary)] text-white`), 0px горизонтального скролла, нативный Apple HIG Bottom Sheet на мобильных с Drag Handle 36x5px.

---

## 🛡️ 10. Red Team Инквизиция и Хирургическое Устранение Дефектов Биллинга и Кассы

В рамках рейда Red Team по домену «Billing, 54-FZ Cash Register & Financial Flows» выполнены следующие бескомпромиссные меры:
1. **[СНОС МЁРТВОЙ ПАПКИ-КЛОНА (Мандат 8bf)]**: Физически удалена через `git rm` мертвая папка `apps/web/src/components/finance/fiscal/engine/` (7 файлов-клонов: `fnsReceiptQrString.ts`, `incomeReturnDraft.ts`, `receptionQuickContact.ts`, `roundToHundreds.ts`, `shiftCloseZReport.ts`, `zReportAndDiscounts.ts`, `zReportReceiptTape.ts`), имевшая 0 импортов в кодовой базе.
2. DEFECT-BILL-01 [ЗАКРЫТО] (Устранение HTTP 400 при списании аванса пациента): В `apps/web/src/components/patients/tabs/finance/useDepositOperations.ts` ликвидирована отправка отрицательного `amountRub: -amount` на `/api/finance/payments`. Списание личного аванса переведено на канонический кассовый эндпоинт возврата `/api/cashbox/refund` с передачей `patientId` и обработкой человеческих ошибок.
3. DEFECT-BILL-02 [ЗАКРЫТО] (Сохранение связи возврата с карточкой пациента): В `apps/api/src/routes/cashbox/cashboxSchemas.ts` в `cashRefundBodySchema` добавлено опциональное поле `patientId: z.string().uuid().optional()`. В `apps/api/src/routes/cashbox/cashboxRefundRoutes.ts` поддержано определение `effectivePatientId` из `req.body.patientId`, благодаря чему возврат из кассы уменьшает баланс конкретного пациента и сохраняет фискальную привязку в `fiscalReceiptQueue` и `payments`.
4. DEFECT-BILL-03 [ЗАКРЫТО] (Искоренение кустарных дублей валюты, Мандат 8bf): В `apps/web/src/components/cashbox/cashRegisterCatalogData.ts` удалены самодельные дубли `formatRubles`, `formatKopecksToRubles`, `rubToKopecks`, заменены на канонические импорты и реэкспорты из `@dental/shared/src/money.ts`.
5. DEFECT-BILL-04 [ЗАКРЫТО] (Розничные чеки 54-ФЗ без медкарты): В `apps/api/src/db/billing/paymentCreationPipeline.ts` снят бюрократический барьер обязательного `patientId` для розничных продаж средств гигиены по ст. 1.2 и 4.7 54-ФЗ. При отсутствии `patientId` система находит или создает системную запись «Розничный покупатель», исключая падение пайплайна с ошибкой.
6. DEFECT-BILL-05 [ЗАКРЫТО] (Декомпозиция монолита cashRegisterSplitsData.ts, Мандат 8b): Монолит объемом 1132 строки декомпозирован на 4 чистых, специализированных модуля:
   - `stageAdvanceCalculator.ts` (130 строк): этапы лечения и расчет предоплат (ФФД 1.2 Теги 1214/1215/1212).
   - `fiscalReceiptPayloadBuilder.ts` (90 строк): генератор фискального чека 54-ФЗ `generateFiscalReceiptPayload` / `generate54FzFiscalPayload`.
   - `fastCheckoutPresetEngine.ts` (250 строк): валидация сплитов, расчет сдачи `calculateCashChangeKop` и пресеты чекаута.
   - `tenderAllocationEngine.ts` (251 строка): распределение остатков по источникам и семейный сплит.
   - Сам `cashRegisterSplitsData.ts` сокращен с 1132 до 376 строк (Sweet Spot Мандата 8b <= 400 строк).
7. 4-State Visual Proofs: Все 4 натурных снимка в `docs/proofs/cashbox/` (01 PC Light 77.1 KB, 02 PC Dark 74.4 KB, 03 Mobile Light 121.1 KB, 04 Mobile Dark 116.9 KB) повторно сняты на живом приложении и лично проверены через `read_file` по 8 осям визуальной инспекции (0px клиппинга, ровно 1 Primary CTA noble teal, нативный Apple HIG Bottom Sheet на смартфонах).
8. 100% Тестовое покрытие: Все целевые тесты кассы и биллинга проходят со 100% успехом: `fastCheckout.test.ts` (15/15 PASS), `financeAuditInquisition.test.ts` (21/21 PASS), `zReportAndWarranty.test.ts` (3/3 PASS), `dualModeZeroMockBatch4.test.ts` (8/8 PASS), `cashboxShiftModules.test.ts` (5/5 PASS), `cashboxWalkInRetailPayment.test.ts` (5/5 PASS), `cashboxDepositPaymentIntegrity.test.ts` (10/10 PASS).
9. **DEFECT-BILL-06 [ЗАКРЫТО] (Ликвидация обхода кассовой смены и `payments` в траншах рассрочки, Мандаты 8bo, 8zp, 8bm)**:
   - В `apps/api/src/routes/cashbox/installmentModules/` (`installmentContractsRoutes.ts`, `installmentTranchePayRoutes.ts`) ликвидирована Ловушка №2: первоначальный взнос при создании договора рассрочки и оплата очередных траншей (`POST /api/installments/tranches/:id/pay`) теперь ОБЯЗАТЕЛЬНО создают проводку в таблице `payments` со статусом `paid`, увеличивают `incomeTotalRub` активной смены `cash_box_shifts` и ставят чек в `fiscalReceiptQueue` (54-ФЗ). (Устаревший монолит `cashInstallmentsRoutes.ts` декомпозирован на модули.)
   - Ликвидирован Float-Drift: все расчеты и DTO траншей переведены на `@dental/shared/src/money.ts` (`rublesToKopecks`, `kopecksToRubles`, `parseKopecks`, `kopecksToNumericString`, `splitKopecks`).
   - Защита от Double-Spend: строгая fail-closed валидация `Idempotency-Key` (RFC 9562 UUIDv7, HTTP 400 `IdempotencyKeyRequired` при отсутствии или невалидном ключе) и дедупликация с возвратом заголовка `idempotency-replayed: true` без двойного списания задолженности и без повторного зачисления выручки в смену.
   - Реализован канонический сервис `PatientBalanceService` (`apps/api/src/routes/cashbox/patientBalanceService.ts`), гарантирующий строгую изоляцию личных авансов пациента (`advanceDepositTaggings`), семейных кошельков (`familyGroups`) и бонусов лояльности.
   - Написан и подтвержден 100% прохождением интеграционный тест `cashboxInstallmentsAndBalanceIntegrity.test.ts`. Все тесты кассы (12/12 PASS), `tsc -p apps/api/tsconfig.json` Exit Code 0.

---


---

## 💎 12. Реестр хирургических исправлений Red Team: Рассрочки, Сертификаты, Реферальная Лояльность и Баланс Семьи (DEF-1...DEF-7)

1. DEF-1 [SEV-1 КРИТИЧЕСКИЙ] (Ликвидация фантомных оплат рассрочки на фронтенде):
   - В `apps/web/src/components/billing/usePatientInstallmentsApi.ts` метод `payTranche` генерирует и передаёт обязательный заголовок `Idempotency-Key` (UUIDv7) и выбрасывает исключение с понятным текстом при `!res.ok`.
   - В `apps/web/src/components/billing/installments/usePatientInstallmentsState.ts` обновление локального стейта, печать квитанции и успешный тост вызываются исключительно после подтверждённого сервером ответа `res.ok === true`.
2. DEF-2 [SEV-1] (Защита от Double-Spend и идемпотентность подарочных сертификатов 54-ФЗ):
   - В `apps/api/src/routes/loyaltyModules/loyaltyCertificateRoutes.ts`, `certificateIssuance.ts` и `certificateRedemption.ts` внедрено извлечение `Idempotency-Key` (RFC 9562 UUIDv7) и проверка существующих платежей по `clientMutationId`.
   - При повторных сетевых вызовах возврат состояния происходит дедуплицированно без двойного списания баланса сертификата и без повторного начисления оплат.
3. DEF-3 [SEV-1] (Ликвидация уязвимости бесконечного начисления бонусов за один чек — Replay Bonus Exploit):
   - В `apps/api/src/routes/loyaltyModules/loyaltyReferralRoutes.ts` (`POST /api/loyalty/referrals/credit`) добавлена проверка дубликата начисления по `relatedPaymentId = paymentId` и `type = "accrual_referral"`.
   - В `apps/api/src/routes/loyaltyModules/bonusBalanceService.ts` метод `executeBonusAccrual` под строгим row lock (`for("update")`) отсекает повторные начисления по одному и тому же платежу с возвратом HTTP 409 Conflict.
4. **DEF-4 [SEV-2] (Ликвидация повторной каскадной транзакции и разрыва RLS в `awardBonusPoints`)**:
   - В `apps/api/src/services/telegram/referralLoyalty/referralRewardsEngine.ts` устранено дублирующее открытие `withTenantCtx` при наличии переданного внешнего дескриптора `tx`. Вся операция выполняется в единой ACID-транзакции.
5. **DEF-5 [SEV-2] (Безопасность Telegram WebApp при наличии `DENTE_TELEGRAM_BOT_TOKEN`)**:
   - В `apps/api/src/routes/telegramBotLoyalty/telegramWebAppSessionHandlers.ts` и `telegramReferralActionHandlers.ts` исправлена логика флага `allowDevBypass`: обход HMAC-подписи запрещен, если задан хотя бы один из токенов (`TELEGRAM_BOT_TOKEN` или `DENTE_TELEGRAM_BOT_TOKEN`).
6. DEF-6 [SEV-2] (Атомарное связывание семейной группы в единой ACID-транзакции):
   - В `apps/api/src/routes/loyaltyModules/loyaltyFamilyRoutes.ts` (`POST /api/loyalty/family/link`) создание группы, привязка главы семьи, привязка родственника и вызов `ensureFamilyMemberSpendAuthorization(tx, ...)` объединены в единый `db.transaction(async (tx) => ...)`.
7. **DEF-7 [SEV-3] (Строгая реляционная привязка баланса семьи вместо эвристики `ilike`)**:
   - В `apps/api/src/routes/family/familyBalanceService.ts` ликвидирован текстовый поиск подстрок `ilike '%семейн%депозит%'`. Выборка пополнений и возвратов переведена на строгий реляционный ключ `payments.documentId = familyGroupId`, а списаний — на `payments.method = "family_wallet"`.
8. Ликвидация мок-заглушек и починка тестов (Saboteur Purge):
   - В `referralRewardsEngine.ts` и `familyAndChurnManager.ts` ликвидированы фиктивные fallback-заглушки («Иван», «Семья Ивановых») в блоках `catch`.
   - Починены тесты `cashInstallmentsPartialPay.test.ts` и `cashboxInstallmentsAndBalanceIntegrity.test.ts` (100% PASS).

---

## 🦷 13. Реестр устранённых дефектов расчета зарплаты, комиссий и чистого дохода врачей (Doctor Commission & Net Revenue, DEF-PAYROLL-01...07)

В рамках рейда Red Team по домену «Зарплаты врачей, сдельная оплата, комиссии и чистый доход (Net Revenue = Выручка минус Материалы BOM минус ЗТЛ)» устранены 7 дефектов:
1. DEF-PAYROLL-01 [SEV-1 КРИТИЧЕСКИЙ] (Specialty ID Mismatch сбрасывал специальности клиники в general_dentist — 25% вместо 30%):
   - В `packages/shared/src/finance/payrollModules/doctorFilterAndResolver.ts` в `resolveDoctorPreset` внедрен словарь канонических алиасов `SPECIALTY_ALIAS_MAP`:
     * `therapy` -> `therapist` (30%, удержание материалов BOM)
     * `orthopedics` -> `orthopedist` (30%, удержание ЗТЛ)
     * `surgery` -> `surgeon_implantologist` (20%)
     * `hygiene` -> `hygienist` (30%)
     * `pediatric` -> `pediatric_dentist` (25%)
     * `solo-doctor` -> `general_dentist` (25%)
     * `solo_rental` -> `solo_practitioner` (100%)
   - Ликвидировано несправедливое занижение ставки терапевтов и ортопедов клиники.
2. DEF-PAYROLL-02 [SEV-1 КРИТИЧЕСКИЙ] (Утечка и «испарение» затрат ЗТЛ — Dental Lab Cost Evaporation):
   - В `apps/api/src/routes/doctorPayrollDbQueries.ts` ликвидирована потеря затрат ЗТЛ: после сопоставления услуг с заказами ЗТЛ нераспределенный остаток `remainingUnallocatedLabKop` гарантированно дораспределяется по услугам ортопедии врача, затем по остальным услугам, либо формирует балансовую строку ЗТЛ периода. 100% затрат ЗТЛ вычитаются из Net Revenue, предотвращая кассовые убытки клиники.
3. DEF-PAYROLL-03 [SEV-2] (Списание материалов BOM искажалось порядком обхода услуг визита):
   - В `apps/api/src/routes/doctorPayrollDbQueries.ts` внедрено детерминированное пропорциональное распределение затрат на материалы визита `matCostByVisit` по выручке услуг визита (по аналогии с кассовым распределением сплитов). Результат стал строго воспроизводимым и независимым от порядка обхода услуг в массиве.
4. DEF-PAYROLL-04 [SEV-1 КРИТИЧЕСКИЙ] (Закрытие расчетного периода markPaid: true НЕ создавало проводку в кассе):
   - В `apps/api/src/routes/payrollSettlementDbQueries.ts` внутри ACID-транзакции закрытия периода при `markPaid: true` и наличии `rkoNumber`:
     * Создается расходная операция в `cash_operations` (`operationType: 'expense'`, `reasonCode: 1` — Зарплата персонала, сумма `payoutKop`, ссылка на `statementId`, `rkoNumber`).
     * Списывается сумма с баланса кассового ящика `cash_boxes.balance_kopecks` и `balance_rub`. Полное соблюдение 54-ФЗ и кассовой дисциплины.
5. DEF-PAYROLL-05 [SEV-2] (Ручные float-деления / 100 и Math.round в финансовом отчете):
   - В `apps/api/src/services/reports/managerReports/financialExecutiveReports.ts` ручные деления `/ 100` и `Math.round` заменены на канонический `kopecksToRubles` из `@dental/shared/src/money.ts`.
6. DEF-PAYROLL-06 & 07 [SEV-2/SEV-3] (Мобильный кошелек врача игнорировал Net Revenue и синтетически угадывал часы):
   - В `apps/web/src/components/finance/doctorPayoutWallet/doctorShiftsComputer.ts`:
     * Вычисление заработка смены переведено на чистую базу Net Revenue (Выручка минус Материалы смены минус ЗТЛ смены).
     * Устранена синтетическая эвристика `vList.length * 1.5`: длительность смены берется из фактического интервала приемов (от 4 до 12 ч.) либо клинического стандарта 6 часов (ст. 350 ТК РФ).
7. Тестовое покрытие и валидация:
   - Интеграционные тесты `apps/api/src/tests/routes/doctorPayroll.test.ts` (7/7 PASS):
     * Проверка нормализации алиасов специальностей (DEF-PAYROLL-01).
     * Проверка детерминированного распределения материалов визита (DEF-PAYROLL-03).
     * Проверка сохранения 100% затрат ЗТЛ без испарения (DEF-PAYROLL-02).
     * Проверка создания расходной операции в кассе и списания баланса кассы по РКО (DEF-PAYROLL-04).
   - Юнит-тесты мобильного кошелька `DoctorPayoutMobileWallet.test.ts` (10/10 PASS).
   - Санитарный храповик `npm run check:ratchet` — Exit Code 0 (0 новых `any`, 0 новых супрессий).

---

## 💎 14. Реестр хирургических исправлений Red Team: Касса, 54-ФЗ, Сплит-оплаты, Фискализация, Депозиты (DEF-1...DEF-7)

В рамках рейда Red Team Fixer Surgeon по Домену 28 устранены 7 дефектов:
1. **DEF-1 [ЗАКРЫТО] (Ликвидация плавающего float / 100 и .toFixed(2) в расчете сдачи кассира, Мандат 8bm)**:
   - В `packages/shared/src/fiscal/fiscalValidation/receiptTotalsValidation.ts` функция `calculateCashChange` переведена на канонические функции целочисленной копеечной арифметики `rublesToKopecks`, `kopecksToRub` и `kopecksToNumericString` из `@dental/shared/src/money.ts`.
2. **DEF-2 [ЗАКРЫТО] (Устранение неточного SQL-деления ::numeric / 100 в incomeTotalRub, Мандат 8bm/8bo)**:
   - В `apps/api/src/routes/cashbox/paymentStages/cashboxLedgerStage.ts` (строки 193, 263) обновление выручки активной смены `incomeTotalRub` переведено на строгую формулу с `ROUND(..., 2)`: `ROUND((ROUND(COALESCE(incomeTotalRub, 0) * 100)::bigint + resolvedKop::bigint)::numeric / 100, 2)`. Исключен дрейф хвоста numeric.
3. **DEF-3 [ЗАКРЫТО] (Синхронизация amountRub и amountKopecks в payments при частичном возврате, Мандат 8bm/8bo)**:
   - В `apps/api/src/routes/fiscal/receiptRoutes/correction/receiptCorrectionSelfCalculation.ts` (`updateRefundedPaymentRecord`) обновляются ОБА поля: `amountRub: kopecksToRub(remainingKop)` и `amountKopecks: BigInt(remainingKop)`. Исключен рассинхрон между копейками и рублями.
4. **DEF-4 [ЗАКРЫТО] (Устранение сырого .toFixed(2) и деления / 100 при возвратах кассы и семейных депозитах, Мандат 8bm)**:
   - В `apps/api/src/routes/cashbox/cashboxRefundRoutes.ts` все вызовы `.toFixed(2)` и деления `/ 100` заменены на `kopecksToNumericString` и `ROUND(..., 2)` в SQL-обновлении `familyGroups.balance`.
5. **DEF-5 [ЗАКРЫТО] (Приведение цветов кассы к дизайн-токенам DENTE, Мандат 8am)**:
   - В `CashboxQuickCard.tsx`, `CashRegisterStudioFooter.tsx`, `CashRegisterCheckoutSection.tsx` и `CheckoutDiscountAndPayerControls.tsx` ликвидирован хардкод `#0d9488` и `var(--teal)` с заменой на канонические семантические токены дизайн-системы `var(--primary)`, `var(--primary-hover)` и `var(--primary-soft)`.
6. **DEF-6 [ЗАКРЫТО] (Сохранение семейного баланса при стандартном открытии кассы, Мандат 8e/8n)**:
   - В `apps/web/src/views/financeView/modalModules/FinanceModalsHost.tsx` в модалку `CashRegisterStudioModal` (состояние `s.isCashboxOpen`) добавлен проброс `patientFamilyBalanceRub={resolvePatientFamilyBalanceRub(docPat)}`. Семейный баланс пациента больше не теряется при переходе в студию кассы.
7. **DEF-7 [ЗАКРЫТО] (Идемпотентный реплей и защита от повторных сетевых вызовов, Мандат 8zp/8bo)**:
   - В `apps/api/src/routes/cashbox/paymentStages/validateAndLockStage.ts` верифицирован и усилен блок идемпотентного реплея: сумма существующего платежа вычисляется с приоритетом точных `amountKopecks`, учитываются все тендерные суффиксы сплита (`:card`, `:cash`, `:deposit`, `:bonus`, `:certificate`, `:dms`), возвращается полный контракт данных (`paymentId`, `amountKopecks`, `amountRub`, `fiscalReceiptNumber`, `clientMutationId`, `isReplay: true`, семейные балансы) с HTTP 200 OK без повторных списаний.
8. **Тестовое покрытие и валидация**:
   - `splitPaymentEngine.test.ts` (17/17 PASS);
   - `money.test.ts` (28/28 PASS);
   - `financialFixerSurgeonVerifications.test.ts` (3/3 PASS, включая атомарный инкремент выручки смены);
   - `cashboxInstallmentsAndBalanceIntegrity.test.ts` (1/1 PASS);
   - `cashboxWalkInRetailPayment.test.ts` (5/5 PASS);
   - `dualModeZeroMockBatch4.test.ts` (8/8 PASS);
   - `pediatricAndFiscalHotkeys.test.ts` (5/5 PASS);
   - `redTeamZeroBloatInquisition.test.ts` (12/12 PASS);
   - `tsc --noEmit` во всех затронутых пакетах — 0 ошибок.

---

## 🏷️ 15. Реестр устранённых дефектов Red Team Домена 23: Прейскурант, Номенклатура 804н, BOM Техкарты и Soft Negative Stock (DEF-23-01...08)

В рамках рейда Red Team Fixer Surgeon по Домену 23 устранены 8 дефектов и выполнена консолидация SSOT:
1. **DEF-23-01 [SEV-1 КРИТИЧЕСКИЙ] (Устранение рассинхрона копеечных колонок цен и себестоимости в БД, Мандаты 8b, 8bm)**:
   - В `apps/api/src/db/pricelistQuery.ts` переписан хелпер `moneyColumns`: поля `priceKopecks` и `basePriceKopecks` гарантированно синхронизируются с рублями (`basePriceRub`) через канонический `BigInt(rublesToKopecks(rub))`.
   - В мутациях `createServiceCatalogItemInDb`, `updateServiceCatalogItemInDb` и `upsertServiceBomInDb` синхронно рассчитываются и сохраняются `materialsCostKopecks = BigInt(rublesToKopecks(materialsCostRub))` и `labCostKopecks = BigInt(rublesToKopecks(labCostRub))`.
   - Исключено превращение цен услуг в «0 ₽» при чтении финансовым движком и расчете чеков.
2. **DEF-23-02 [SEV-1 КРИТИЧЕСКИЙ] (Устранение обхода ACID-транзакций в батч-импортах и сканировании, Мандат 8bo)**:
   - В `apps/api/src/db/pricelistQuery.ts` во все методы мутаций (`selectOwnedRow`, `createServiceCatalogItemInDb`, `updateServiceCatalogItemInDb`, `deactivateServiceCatalogItemInDb`) внедрен параметр `executor?: TenantDb | typeof db`.
   - Создан единый канонический сервис `apps/api/src/routes/pricelist/batchPricelistCommitService.ts`, который выполняет все операции импорта, сканирования и парсинга строго внутри `await withTenantCtx(organizationId, async (tx) => ...)`, передавая транзакционный `tx` в генераторы записей.
3. **DEF-23-03 [SEV-1 КРИТИЧЕСКИЙ] (Предотвращение затирания внутренних артикулов клиники при импорте, Мандат 8x)**:
   - В `batchPricelistCommitService.ts` ликвидировано принудительное форсирование кода `A16.07.002` на все позиции клиники.
   - Внутренний артикул клиники (`rawCode` / `item.code`) сохраняется в `code`, а код номенклатуры 804н сопоставляется независимо в `order804nCode`. Услуги без кода 804н сохраняют свой оригинальный внутренний код клиники.
4. **DEF-23-04 [SEV-1 КРИТИЧЕСКИЙ] (Изоляция Multi-Tenant RLS через withTenantCtx в pricelistQuery.ts)**:
   - Все методы прейскуранта (`getServiceCatalogForOrganization`, `getSingleServiceCatalogItemFromDb`, `createServiceCatalogItemInDb`, `updateServiceCatalogItemInDb`, `deactivateServiceCatalogItemInDb`, `seedBaseline804nServicesInDb`, `batchRepriceServicesInDb`, `getServiceBomFromDb`, `upsertServiceBomInDb`) обернуты в вызов `withTenantCtx(organizationId, async (tx) => ...)`.
   - Гарантирована 100% RLS изоляция данных организаций на уровне PostgreSQL 18.
5. **DEF-23-05 [SEV-2] (Консолидация дублирующего роута экспорта прейскуранта, Мандат 8bf)**:
   - В `apps/api/src/routes/export.ts` дублирующий блок генерации CSV (строки 189-243) удален и перенаправлен напрямую на единый канонический обработчик `handleExportPricelist(request, reply)` из `routes/pricelist/handlersExportAndReprice.js`.
6. **DEF-23-06 [SEV-2] (Ликвидация ручных операций * 100 и Math.round на фронтенде, Мандат 8bm)**:
   - В `apps/web/src/components/catalog/pricelistCatalogData.ts` (строка 66) ручной расчет `Math.round(num * 100)` заменен на канонический `rublesToKopecks(num)`.
   - В `apps/web/src/components/catalog/pricelist/usePricelistStudioState.ts` (строки 302, 369) расчет себестоимости материалов переведен на целочисленную арифметику без плавающих коэффициентов.
7. **DEF-23-07 [SEV-2] (Внедрение заголовка Idempotency-Key в мутации каталога и техкарт BOM, Мандат 8zp)**:
   - В `apps/web/src/components/catalog/pricelist/pricelistCatalogStorage.ts` в методы `syncServiceItemToBackend` и `batchSyncPricelistToBackend` внедрен заголовок `"Idempotency-Key": generateUuidV7()`.
   - В `apps/web/src/components/inventory/bomModules/useMaterialBomsMutations.ts` в мутации `handleSeedDefaults`, `handleSaveRule` и `handleDeleteRule` внедрен заголовок `"Idempotency-Key": generateUuidV7()`.
8. **DEF-23-08 [SEV-3] (Сохранение кода номенклатуры 804н при базовом сидировании)**:
   - В `seedBaseline804nServicesInDb` добавлено явное сохранение `order804nCode: baseline.code`.
9. **Снос дубликатов под `git rm` (Мандат 8bf)**:
   - Физически удалены файлы-клоны импорта `apps/api/src/routes/pricelist/serviceBatchImportCommit.ts`, `apps/api/src/routes/pricelist/serviceScanCommit.ts`, `apps/api/src/routes/pricelist/serviceIngestCommit.ts`.
   - Точка входа `catalogOperations.ts` переведена на единый `batchPricelistCommitService.ts`.
10. **Ликвидация блокировок и починка FEFO-движка**:
    - В `apps/api/src/routes/settings/serviceCatalogRoutes.ts` барьер `requireSettingsMutationAccess` заменен на `requireCatalogMutationAccess` (автономия врача у кресла, Мандат 8e).
    - В `apps/api/src/services/inventory/fefoModules/fefoDeficitResolver.ts` устранена ошибка `ReferenceError: purchaseOrderDraft is not defined`.
    - В `apps/api/src/services/treatmentConsumables/unifiedStockDeductionEngine.ts` добавлен недостающий импорт `eq`.
    - Накатана миграция БД `0287_procedure_tech_card_alternatives.sql`.
11. **Тестовая верификация (Exit Code 0)**:
    - `apps/api/src/tests/routes/pricelistCatalogInquisition.test.ts` (8/8 PASS);
    - `apps/api/src/tests/routes/pricelist.test.ts` (23/23 PASS);
    - `apps/api/src/tests/routes/pricelistBatchImportRoute.test.ts` (4/4 PASS);
    - `apps/api/src/tests/routes/pricelistScanAndImportRoute.test.ts` (5/5 PASS);
    - `apps/api/src/tests/routes/chairsideVisitBomFefoIntegration.test.ts` (4/4 PASS);
    - `apps/api/src/tests/routes/inventoryRedTeamBOMAndInvoices.test.ts` (3/3 PASS);
    - `npm run check:diff` — 0 костылей;
    - `npm run check:encoding` — 19968 файлов UTF-8 без замечаний;
    - `tsc --noEmit` — 0 ошибок типов в бэкенде и фронтенде по Домену 23.

---

## 🏷️ 16. Реестр устранённых дефектов Red Team Домена 21: Программа лояльности, Бонусный счет, Подарочные сертификаты, Реферальная система и Семейный баланс (DEF-21-01...07)

В рамках рейда Red Team Fixer Surgeon по Домену 21 устранены 7 дефектов, физически ликвидирован легаси-дубликат `referrals.ts` и консолидирован канонический SSOT:
1. **DEF-21-01 [SEV-1 КРИТИЧЕСКИЙ] (Устранение уязвимости Double-Spend при списании бонусов семейного счета, Мандаты 8zp, 8bo)**:
   - В `apps/api/src/routes/loyaltyModules/loyaltyFamilyRoutes.ts` (роут `POST /api/loyalty/family/spend`) внедрен обязательный `extractIdempotencyKey` с валидацией UUIDv7/v4.
   - Значение заголовка передается в `executeBonusRedeem` как `clientMutationId: idempotencyKey`. Повторные сетевые клики («двойной тап») возвращают сохраненный результат без повторного списания баллов (заголовок `idempotency-replayed: "true"`).
2. **DEF-21-02 [SEV-1 КРИТИЧЕСКИЙ] (Ликвидация вечного статуса `pending` у рефералов и рассинхрона начислений, Мандаты 8e, 8bo)**:
   - В `apps/api/src/routes/loyaltyModules/loyaltyReferralRoutes.ts` в транзакционном начислении реферального вознаграждения (`POST /api/loyalty/referrals/credit`) добавлено обязательное обновление записи `patientReferrals`: `status = 'rewarded'`, `qualifyingPaymentId = verifiedPayment.id`, `qualifyingAmountRub`, `rewardedAt = new Date()`, `updatedAt = new Date()`.
   - Рефералы гарантированно переходят в статус вознагражденных с привязкой к чеку оплаты в базе данных PostgreSQL 18.
3. **DEF-21-03 [SEV-2] (Физический снос легаси-клона `referrals.ts` через `git rm` и ликвидация float-арифметики, Мандаты 8bf, 8bm)**:
   - Файл-дубликат `apps/api/src/routes/referrals.ts` физически удален через `git rm`.
   - Маршруты `GET /api/referrals/my-code/:patientId`, `POST /api/referrals/attribute`, `POST /api/referrals/reward-first-visit` перенесены в канонический модуль `loyaltyReferralRoutes.ts`.
   - Ликвидированы `.toFixed(2)` и прямой обход транзакционного FIFO-журнала: вознаграждения начисляются через канонический `executeBonusAccrual` в целочисленных копейках с созданием бухгалтерской проводки в `bonus_transactions`.
4. **DEF-21-04 [SEV-2] (Синхронизация баланса касс при продаже сертификатов и семейных возвратах, Мандат 8bm)**:
   - В `apps/api/src/routes/loyaltyModules/certificateIssuance.ts` при продаже подарочного сертификата в кассе атомарно обновляются обе колонки: `balanceRub = kopecksToNumericString(newBalanceKop)` и `balanceKopecks = newBalanceKop`.
   - В `apps/api/src/services/familyWallet/modules/familyRefundOperation.ts` обновляются обе колонки кассы `balanceRub` и `balanceKopecks`, устраняя прогрессирующий рассинхрон копеечных остатков.
5. **DEF-21-05 [SEV-2] (Канонический приоритет `balanceKopecks` над устаревшей строкой `balance` в Family Wallet, Мандат 8bm)**:
   - В `depositAndFamilyStage.ts`, `familyWalletFacade.ts`, `familySpendAuthorization.ts` и `familyRefundOperation.ts` чтение баланса семейной группы переведено на безопасный канонический приоритет `(family.balanceKopecks && Number(family.balanceKopecks) > 0) ? Number(family.balanceKopecks) : (family.balance ? parseKopecks(family.balance) : 0)`.
   - Исключены ошибки чтения нулевого дефолта `balance_kopecks` для старых записей и гарантирована автоматическая синхронизация обеих колонок при любой финансовой мутации.
6. **DEF-21-06 [SEV-3] (Устранение float-арифметики в кроне сгорания бонусов по сроку жизни, Мандат 8bm)**:
   - В `apps/api/src/routes/loyaltyModules/bonusBalanceService.ts` (метод `processExpiredBonusesForAllPatientsBatch`) вычисление сгоревших бонусов переведено с плавающего сложения строк на строгое копеечное суммирование через `sumKopecks` и `parseKopecks`.
7. **DEF-21-07 [SEV-3] (Интеграция инпутов списания бонусов и подарочных сертификатов в UI кассы, Мандаты 8e, 8am, 8al)**:
   - В `apps/web/src/components/cashbox/studioModules/checkout/CheckoutSplitPaymentPanel.tsx` добавлены эргономичные карточки списания подарочного сертификата (с номером и суммой) и списания бонусных баллов (с отображением доступного баланса и кнопкой «Макс»).
   - В `useCashRegisterStudioState.ts` добавлены состояния `splitBonusRub` и `splitCertRub`, сбалансированные в пресетах сплита (50/50, 100% нал/карта/СБП), формирующие корректные тендеры списания в `splitTenders`.
8. **Тестовая верификация и подтверждение чистоты (Exit Code 0)**:
   - `apps/api/src/tests/concurrency/loyaltyAndCertificateAcidStress.test.ts` (4/4 PASS: 10 parallel redemptions double-spend defense, 15 concurrent replay storms);
   - `apps/api/src/tests/routes/loyaltyMarketingInquisitionSuite.test.ts` (7/7 PASS: ACID-сплит, откат при нехватке, BOLA/IDOR защита, списание по доверенности, рефералы в БД, 3D RFM когорты, 2-phase hold/confirm/release);
   - `apps/api/src/tests/loyaltyBonusTtlExpiration.test.ts` (4/4 PASS: JIT TTL сгорание, FIFO очередность списания, защита от отрицательного баланса, фоновый крон);
   - `npm run check:diff` — Exit Code 0 (0 костылей, 0 float money);
   - `tsc --noEmit` — Exit Code 0 по всем затронутым модулям.




---

