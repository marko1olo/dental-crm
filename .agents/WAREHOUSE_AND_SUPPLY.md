# 📦 Warehouse, Supply Chain & Clinical Consumables Highway

> **Срез синхронизации `2027-01-02` (`HEAD = 01cd9c9e81`, `DocsSync-Wave58` — `B582/B584/B591/B594` ✅ + `Audit56-RO`):**
> - **✅ В `HEAD = 01cd9c9e81` (`Wave58`):** `B596` (`01cd9c9e81`) — `sanpinDaemon/daemonScheduler.ts` `sumKopecks`; `B582` (`8de371d29a`) — унифицированный `applyLabOrderMutationTx` (`labOrderMutationCore.ts`) + keyset GET (`labOrderQueryDb.ts`, clamp `100..500`); `B584` (`66cab28859`) — сохранение полей при `itemCatalog PUT`; `B591` (`daae9cfceb`) — 5-значный SSOT **`packaging_type`** (`kraft_heat_sealed`, `kraft_self_adhesive`, `laminated_heat_sealed`, `metal_cassette`, `other`; `0` kraft на кассете); `B594` (`bac0efe061`) — строгий DTO `packagesCount` и `0` legacy packaging.
> - **🔴 Открыто (`Audit56-RO` `ROT-AUDIT56-05` + `Audit54-RO`):** хвосты legacy-алиасов `packaging_type` (`sterilizationConsumablesTypes.ts:46-69`, `sterilizationEnums.ts:27-35`, `shiftCloseAutoclaveSaver.ts:34-36`, `shiftAutofillDateUtils.ts:12-15`) + 2 старых теста с `"unpacked"` (`sanpinAndInventory.test.ts:189,206`, `clinicTimezoneSweep.test.ts:21`) — свести в `normalizePackagingType` в `@dental/shared`; `useSurgeryHubState.ts:294-352,574-593` (перезапись LOT/SN при подборе склада, side effects в updater); `surgeryCatalogData.ts:255` (`|| "5"` + `Math.round`); `MobileInboundFormBody.tsx:45,87` (жёсткий `"шт."`).
> - **🔒 `DDL 0365+`:** `lab_orders (organization_id, created_at DESC, id DESC)` + дроп дублей (`:8595/8607`, `:8597/8611`), `sterilization_packaging_type_check` (`0000_canonical_baseline.sql:4091`), `lead_time_days 3→5`, `parent_transaction_id`, `inventory_supplier_invoices.supplier_id`.
>
> **Срез синхронизации `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B580` `d751204c2d` ✅ + `Audit50-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B580` (`d751204c2d`)** — `createSterilizationLogHandler.ts:102` возвращает **`404 AutoclaveNotFound`** до вставки/списания на чужом/несуществующем `autoclaveId` (по образцу `createAutoclaveBatchCycleHandler.ts:92` и `shiftCloseAutoclaveSaver.ts:147`), обновлены `labOrderInsertDb.ts`/`labOrderMutateDb.ts`/`labOrderPutHandler.ts` (strict `Y-M-D` даты и 7 cross-domain фиксов); `B582` тест `batch582LabUnifiedAndConfigTool6G.test.ts` уже на диске (унификация ЗТЛ в работе).
> - **🔴 Открыто (`Audit50-RO` + `DDL 0365+`):** **`ROT-AUDIT50-01` [Major]** — `PUT` vs `PATCH` vs batch-`PATCH` split-brain в ЗТЛ (`labOrderMutateDb.ts` разблокирует `isLockedInstalled` и обнуляет `priceKopecks` вместо сателлита в `labOrderPatchDb.ts`, разные allowlist'ы, `PUT` не пишет `labOrderEvents` и не проверяет `users.isActive`, `PATCH` маппит FK-ошибки в `not_found`, batch сбрасывает `cancelledAt`); **`ROT-AUDIT50-02`** — unbounded `labOrderQueryDb.ts:10-66` + сырой `Number()`; **`ROT-AUDIT50-03` [Major]** — `itemCatalogMutations.ts:157,204,209` `PUT` стирает `expirationDate = null` и обнуляет `criticalThreshold = 0` при опущенных полях; **3-way `packaging_type` / `sterilization_packaging_type_check`** (`0000_canonical_baseline.sql:4091` допускает только `kraft_heat_sealed`, `kraft_self_adhesive`, `laminated_heat_sealed`, `metal_cassette`, `other`; нужно выровнять с `sterilizationConsumablesTypes.ts:51,65` и убрать `'ЦСО'`).
>
> 📦 **Архив 1:1 (`DocsSync-Wave58`, `2027-01-02`):** срезы `Wave56..Wave30` (`L7..L175`, `169 L`) перенесены без потерь в [`WAREHOUSE_AND_SUPPLY_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/WAREHOUSE_AND_SUPPLY_ARCHIVE.md) (`missingNonEmptyLines = 0`).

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
