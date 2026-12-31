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


---
## 📦 1:1 Архив из `.agents/BILLING_AND_FINANCE.md` (перенос Wave35 / Batch349 `2026-12-31`, срезы `Wave33..2026-12-27` / `L7..L234`, `228` строк, `0` потерь)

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

