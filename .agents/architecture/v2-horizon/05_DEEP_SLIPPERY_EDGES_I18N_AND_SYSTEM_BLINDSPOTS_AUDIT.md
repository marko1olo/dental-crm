# 🔬 DENTE CRM — Глубокий Архитектурный Разбор Скользких Мест: Фронт, Бэк, БД и Глобальная Мультиязычность (`34` Слепые Зоны)

> **Актуализация `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61`):** поверх `2026-12-30` закрыты `B623` (`1ee700d507`, E.164 `8..15`, `Intl minorDigits`, `callerLookupService` без `0 ₽`, снята RU-маска `+7 (`) и `B625` (`be9035d86d`, `countryCode` в бронировании); новые слепые зоны `Audit61-RO` (`A61-01..28`) — в [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
>
> **Срез синхронизации `2026-12-30` (`Wave32`, `HEAD = 4b672721c6`):**
> - **✅ `8d73db0ca5` (`B312`) · `eabea4e95e` (`B310+B311`) · `cc482d558c` (`B313`) · `4b672721c6` (`B317`):** точные `BigInt` AI `%`-скидки и `assertNonBannedSecret` (`budget`/`lanMesh`); `.trim()` на возвратах, `money.ts` `RangeError`, dark WCAG `ClinicalTasksTable.css`, ghost `--warning-strong/--rose-* → 0/0`; 4-токенные CSS-фолбэки **`70/107 → 55/68`**, `sanpin` `rgba(51,65,85)` **`8/11 → 6/7`**; `radiology/` `#0f151b|#1e2933|#090d11 → 0/0`.
> - **🟡 Открытые слепые зоны / WT (`не запушено`):** `patientReliability.ts:137-143` (`null/undefined → 0` `settled`); `useDentalLabStudioState.ts:789` (`isOrderOverdue` без `clinicTimezone`); `bookingStreamlined.css:39,53` (raw `rgba(217,119,6,0.3)`/`rgba(185,28,28,0.3)`); `scheduleCatalogData.ts:60,63,65`; `var(--info, #3b82f6)` (`2` ф.: `ChairsideHUDProposals.tsx:192`, `DentalLabOrdersKanbanBoard.tsx:41`); `inventoryTechCardsTable.ts:23` (nullable `organization_id`); `campaignsSchema.ts:83-92` (нет индекса `(status, due_at, organization_id)`); `cashBoxes.branchId` отсутствует в `cashboxShiftModules`; `telegramCareRequestsAndCallbacks.ts:165,205` (`actorUserId: null`); `2` legacy `AUTH_SECRET`; в WT `B318` уже перевёл `yandexCalendar.ts` (`webcal:// 0/0`).
> - **Hard Locks:** `DEFAULT_CLINIC_MODE`, `clinicalWorkloadReportsRoutes`, `senior_admin` invites, `accountant` `/accounting-periods`, **`DDL 0365`**, `DeepSeek 4.1`, `MINE-11`, `backups/`, PAT rotation, `gitleaks MISSING`.
>
> **Срез синхронизации `2026-12-29 19:41Z` (`HEAD = da0bf17d77`):** **`Batch18` (`da0bf17d77`)** выявил `6` расходящихся enum/списков ролей (`staffRoleSchema` `16` vs `16` dup vs `7` legacy vs `12` `GRANULAR_STAFF_ROLES` vs `13` `ALL_TWELVE_ROLES` vs `12` `workspaceShell`; таблица в [`DATABASE.md`](../../DATABASE.md)) + закрыл `10` WCAG AA alpha падений в `6` тёмных темах; **`d48ea49c9b`** **✅ закрыл P0 `152-ФЗ` КЛКТ** (`dicomAnonymizer.ts:127,718`, `CbctHeaderBar.tsx:180,189-214`, `studiesFileStreamHandler.ts:540,590,636`); **`ee29313814`** снизил `"несъемн"` до `129` строк прод-кода (`apps/{api,web}/src` + `packages/shared/src`) и зафиксировал дрейф прайса `33` vs `6/7`; **`e9d660dc35`** ввёл airless HU guard (`confidence: 0.2`) и fail-closed вместо `crypto.randomUUID()` в `remdApiSubmissions`/`useClinicalSemdState`. По-прежнему открыты: **`ROT-DDL-0365`** (`17/338` таблиц без PK → `42P10` `egisz_outbox` + `DENTETB2` restore, ждёт ОК владельца), **`sanpin` `3.37/3.76:1` / `color: var(--primary/--teal-dark)` (`40+/27` ф.) / `27+` `#1e293b` fallback** (`Batch27`). *(Ранее `HEAD = 7cbdac8ec5`.)*
> **Предыдущий срез `2026-12-27 (HEAD = 7357a2bceb)`:** актуализированы статусы закрытых хвостов поверх исходного аудита `2026-12-14`: **`check:i18n = 0/0` по `7` локалям** (`909972f5da`, вкл. `es-ES`), `4` семейства HTTP-клонов сведены в SSOT (`-552L`), `11 ssrfSafe*Fetch -> 1 SSOT` (`306a92a9b3`), `804н` SSOT + `Ferma/OrangeData -249L` + `hash ratchet 2 -> 0` (`866ea8bee8`), `Guard-Hardener V18` (`7357a2bceb`, `205/205`, `7/7` мутантов), `escapeHtml` `renderTypographyAndCss`/`SurgicalDrillProtocolA4Sheet` → `@dental/shared`, `findComponentKnowledge` переведён на предвычисленный индекс (`112.42с → 5.87с`, `19.2×`), `ImplantPassportCard` `copy-slop 0/0`.
> **Дата аудита:** `2026-12-14` (`HEAD = b8efdf752d` + worktree аудит, ветка `main`; первичный срез `2026-12-09`)
> **Метод:** Инструментальный рентген живого кода (`9 983` файлов Web, `3 867` файлов Backend ROT / `1 162` route-файлов, `105` файлов схем БД / `321` табл. Drizzle / `322` табл. PG18) + безжалостный Red-Team аудит («0 косметики, 0 бумажных DONE», точные `[ФАЙЛ:СТРОКА]`).
> **Связанные SSOT-документы:**
> - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)
> - [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md)
> - [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md)
> - [`GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md)

---

## 0. Живой Рентген Слепых Зон (`2026-12-09`, 100% факты с диска)

| Срез живой кодовой базы | Реальное измерение `09.12.2026` | Архитектурный диагноз |
|---|---|---|
| **Хардкод кириллицы на фронте (`apps/web/src` prod)** | **`6 077` из `8 266` файлов (`74%`, `336 907` русских слов)**; `useI18n`/`t()` реально только в **`7` файлах**! | Мультиязычность UI сейчас — это движок + 6 JSON-словарей, но **99.9% экранов всё ещё хардкодно на русском**! |
| **Хардкод кириллицы на бэке (`apps/api/src` prod)** | **`1 973` из `2 554` файлов (`77%`)** возвращают/формируют русские тексты ошибок и статусов напрямую | При выходе в КЗ/ОАЭ/ЕС/США клиент будет получать русские ошибки от API и тосты, пока сервер не перейдёт на `errorCode + params`! |
| **Схемы БД с полями `i18n/locale/currency`** | **`5` из `103`** файлов схем | Справочники (прайс, протоколы, МКБ-10, шаблоны) одноязычны — двуязычная клиника вынуждена клонировать прайс! |
| **`timestamp` в PG18 (`apps/api/src/db/schema`)** | **`746 / 746`** с `withTimezone: true` (`0` без TZ ✅), но **`24` даты лежат как `text()`** | База по `timestamptz` здорова, но 24 текстовые даты (`fiscalReceiptIssuedAt` и др.) — риск поломки сортировки и парсинга форматов. |
| **`BIGINT` режим Drizzle (`apps/api/src/db/schema`)** | **`243` вхождений `mode: "number"`** на `2026-12-14` (было заявлено 228 до роста новых схем `v3F1F2`/`v3b6`/`supplyEdo`/`treatmentPlanItemsTable`) | **Недозакрыто в `W15` (`0341` закрыла `RESTRICT` в 13 файлах, но `mode: "number"` остался!)**: для `UZS`, кумулятивов сети и `bigint` ID нужен полный перевод на `mode: "bigint"`! |
| **`ON DELETE CASCADE` в схемах (`apps/api/src/db/schema`)** | **`237` вхождений `onDelete: "cascade"`** по всей схеме (`bankStatementsTables:3`, `dmsClaimsRegistry:3`, `medlegalL2L3:19`, `medlegalL4L6:8`, `supplyEdo:9`, `v3AestheticOrthoPerio:13`, `treatmentPlans/Items:2` и др.) | `0341` сняла 38 критичных каскадов, но **остальные `237` в `40+` файлах схем** (включая `dmsClaimsRegistry`, `medlegalL2L3`, `bankStatementsTables`, `v3AestheticOrthoPerio`) всё ещё несут риск каскадного удаления при обходе `RESTRICT`! |
| **Общий ПК у кресла (`ChairsideQuickSwitchModal.tsx`)** | **`0` вызовов `queryClient.clear()` / сброса сторов** при смене врача по PIN! | **Утечка между ролями на общем ПК (`H-32`):** после выхода главврача в памяти вкладки остаются кэш P&L/зарплат и открытые черновики чужих пациентов! |
| **Монолиты `> 700` строк (`2026-12-14`)** | **API: `39+` файлов `> 700L`** (топ: `aggregatorSlotCoordinator.ts` `1 347L`, `edoDocumentsAdapter.ts` `1 180L`, `enterpriseData1cExporter.ts` `1 086L`, `acquiringReconcileService.ts` `973L`, `dirtyDataSanitizer.ts` `865L`); **Electron: `11` файлов `> 400L`** (`imagingExchangeProtocols.cjs` `854L`) | `W23-A` (`taxDeductionBatchService`, `commerceMl`) и `W24` (`embeddedServerSupervisor`) убрали старых лидеров, но волны `W50/W51/W18` принесли новые монолиты `> 850–1 347L`! |
| **Очереди и `RouteFactories` (`2026-12-14`)** | **`Stream = 326`** (откат с 295; 4 IO-мутации переведены из `Mut` в `Stream`), `rawHttpRoutes = 3`, **`679` экранных роутов без UI-вызова**, **`3` мёртвые очереди `TaskQueueService`** (`warehouse`, `analytics`, `booking_hub`) | Задачи без воркера (`warehouse_manual_reconciliation`, `recompute_visit_unit_margin`, `booking_hub.push_slot_delta`) зависают в БД навечно; `OpenAPI` в дрейфе (`FAIL`). |

---

## ЧАСТЬ 1. МУЛЬТИЯЗЫЧНОСТЬ, ЛОКАЛИЗАЦИЯ И ГЛОБАЛЬНАЯ ЭКСПАНСИЯ (`12` Скрытых Бомб `I18N-01..12`)

Большинство команд думают, что мультиязычность — это «заменить строки на `t('key')` и подключить Google Translate». В медицинской/стоматологической CRM это **12 глубоких архитектурных ловушек**, каждая из которых способна привести к **врачебной ошибке, штрафу налоговой или краху при выходе в первую зарубежную клинику**:

### `I18N-01` · 4 Независимые Локали в Одной Транзакции (Модель «4-Locale Context»)
- **В чём скользкость:** В реальной клинике в Астане, Дубае, Берлине или Тбилиси в одном приёме одновременно участвуют **четыре разные локали**:
  1. `staff.preferredLocale` — язык интерфейса врача (например, `ru` или `en`);
  2. `patient.preferredLocale` — язык пациента для сметы, ИДС, напоминаний и портала (например, `kk` или `ar`);
  3. `organization.legalLocale` — государственный язык налоговой и регулятора для фискального чека, договора и госотчётов (например, `kk` в КЗ, `de` в ФРГ, `ar`+`en` билингвально в ОАЭ/КСА!);
  4. `clinicalCatalogLocale` — язык медицинской терминологии (МКБ-10, названия процедур).
- **Архитектурное решение:** Жёстко разделить в контексте запроса и UI `uiLocale` (интерфейс сотрудника), `documentLocale` (бланк/коммуникация пациента — уже начали в `patient.preferredLocale`!) и `fiscalLegalLocale` (чек/налоговая). Для ОАЭ/КСА/КЗ поддержать **двуязычные A4-бланки** (`bilingualMode`: две колонки рядом — локальный гос. язык + английский/русский).

### `I18N-02` · Клиническая Бомба Зубных Нотаций (`FDI 11–48` ↔ `Universal 1–32 / A–T` ↔ `Palmer`) в Голосе, ИИ и Печати!
- **В чём смертельная опасность:** В БД мы **ВСЕГДА храним строго канонический FDI (`11–48`, `51–85`)**. В `I1/I2` уже есть визуальная проекция `toothNotationMapper`. **НО!** В [`apps/web/src/services/voice/dentalGrammar/`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/voice/dentalGrammar) и в системных промптах ИИ (`apps/api/src/ai/harness/systemPromptBuilder.ts`) номера зубов парсятся напрямую как FDI!
- **Сценарий катастрофы:** Врач в США/ОАЭ с включённой нотацией **Universal (`1–32`)** диктует: *«Tooth 14 MOD composite»*. В системе Universal зуб `#14` — это **верхний левый первый моляр (`FDI 26`)**. Наивный парсер воспринимает `14` как `FDI 14` (**верхний правый первый премоляр**!) и записывает лечение **НА ПРОТИВОПОЛОЖНУЮ СТОРОНУ ЧЕЛЮСТИ**!
- **Архитектурное решение:**
  1. Передавать `organization.toothNotation` (`"fdi" | "universal" | "palmer"`) в **каждый вход и выход** голосового парсера (`Tier 0`), `AgentHarness` (инструменты ИИ обязаны принимать `notation` и нормализовать к FDI до записи в PG18!), Vision-коллажа и `DentePrintEngine`.
  2. На уровне UI-подтверждения рядом с зубом в не-FDI режиме показывать недвусмысленную метку (напр. `#14 (UL6)`), а в БД всегда писать `tooth_number_fdi` с проверкой `CHECK`.

### `I18N-03` · `74%` Хардкода на Фронте (`6 077` файлов) и `77%` на Бэке (`1 973` файла): Стратегия Без Паралича
- **В чём проблема:** Невозможно «за 1 спринт руками перевести 336 907 русских слов в 8 000 файлах». Попытка сделать это лобовым наскоком парализует разработку на 3 месяца.
- **Архитектурное решение (2-контурная стратегия):**
  1. **Бэкенд — переход на `Structured ApiError` (`code + params`):** все новые и правленые роуты возвращают `{ error: { code: "APPOINTMENT_CONFLICT", params: { time: "14:00" }, message: "Время 14:00 уже занято" } }`. Фронтенд в `readApiErrorMessage` сперва ищет `t('errors.' + code, params)` и только при отсутствии ключа падает на `message`. Так мы постепенно вытесняем 1 973 русскоязычных файла бэкенда без поломки текущих клиентов!
  2. **Фронтенд — Слоистая Экстракция + AST-Храповик:**
     - **Слой 1 (Пациент-фейсинг — 100% i18n в первую очередь):** Портал пациента, онлайн-запись, A4 бланки/сметы/ИДС, уведомления SMS/WhatsApp/Push, Табло холла, Публичная презентация плана (именно их видит иностранный пациент даже в русскоязычной клинике!).
     - **Слой 2 (5 экранов Первого Дня):** Авторизация, TopBar/Sidebar, Расписание, Карта пациента, Визит/Одонтограмма, Касса.
     - **Слой 3 (Остальные 35 студий):** автоматизированный AST-экстрактор (`ts-morph` скрипт выносит строки в неймспейс + LLM переводит на `en/kk/uz/de/ar/es` с глоссарием стомат-терминов + ручной review ключевых терминов) + храповик `check:i18n-hardcoded` на новые файлы!

### `I18N-04` · Локализация Динамических Данных в БД (`Service Catalog`, `Protocols`, `ICD-10`, `Templates`)
- **В чём скользкость:** Кнопки переведены, но клиника в Астане или Дубае открывает прайс — а там 400 услуг только на одном языке. Если пациент просит смету на английском, а бухгалтер — акт на казахском/арабском, клинике приходится вести 3 копии прайса!
- **Архитектурное решение:**
  - Добавить опциональную колонку `i18n_json JSONB` (формат `{ "en": { "title": "...", "description": "..." }, "kk": { ... }, "ar": { ... } }`) в `service_catalog_items`, `clinical_protocol_templates`, `message_templates`, `document_templates`, `treatment_plan_tiers`.
  - Хелпер `resolveLocalizedField(row.title, row.i18nJson, targetLocale, fallbackLocale)` работает за `O(1)` без доп. JOIN.
  - В «Прейскуранте» кнопка **«Перевести прайс на язык X»** — фоновый батч через `ModelManifestV2` с клиническим глоссарием и сохранением в `i18n_json` (один раз перевели за 5 рублей — навсегда кэшировано в PG18!).

### `I18N-05` · 7 Невидимых Ловушек RTL (Арабский / Иврит), Которые Убивают Медицинский UI
1. **Одонтограмма Wheeler 2.5D & КЛКТ/Рентген — ЖЁСТКИЙ `LTR ISLAND` (`dir="ltr"`):** по стандарту FDI/ADA правая сторона пациента (`18..11`, `48..41`) **ВСЕГДА находится СЛЕВА на экране врача**, даже на арабском языке! Зеркалирование зубной формулы при `dir="rtl"` = риск удаления здорового зуба!
2. **BiDi-выворачивание чисел и кодов:** телефоны `+971 50 123 4567`, суммы `-12,500 AED`, формулы `#16 MOD`, МКБ-10 `K02.1`, IBAN, даты `2026-12-09` обязаны оборачиваться в `<bdi dir="ltr">` (`unicode-bidi: isolate`), иначе BiDi-алгоритм браузера вывернет знак минуса и порядок цифр!
3. **Шрифты и Shaping в A4 PDF (`DentePrintEngine`):** системный Arial/Helvetica в headless Chromium без встроенного **`Noto Sans` + `Noto Sans Arabic`** рвёт арабскую вязь на изолированные буквы и рендерит казахские `қ, ң, ғ, ү, ұ, ө, ә` квадратами `□□□`! Обязателен локальный `@font-face` WOFF2 бандл для A4-печати + тест рендера 6 алфавитов.
4. **CSS Logical Properties:** полный запрет `ml-*`/`mr-*`/`pl-*`/`pr-*`/`left-*`/`right-*`/`text-left`/`border-l` в UI Kit → только `ms-*`/`me-*`/`ps-*`/`pe-*`/`start-*`/`end-*`/`text-start`/`border-s` (`check:ui-purity` правило!).
5. **Оси графиков и таймлайны:** ось времени (слева → направо на графиках `DenteRechartsImpl`, прогресс-бары лечения) vs иконки навигации (`ChevronLeft/Right`, `ArrowRight`, `LogOut` — зеркалятся через `rtl:scale-x-[-1]`, а галочка `Check`, `Plus`, `Search`, `Clock` — НЕ зеркалятся!).
6. **Арабские цифры:** клиники в ОАЭ/Египте/КСА используют преимущественно западные арабские цифры `0-9` (Western Arabic), а не `٠١٢٣`, чтобы не ломать номера зубов, КТ и чеки — фиксировать `numberingSystem: "latn"` в `Intl.NumberFormat` явно!
7. **Text Expansion (`+35–45%`):** немецкий, казахский, испанский и французский на `30–45%` длиннее русского/английского («Оплата» → «Zahlung abschließen»). В `check:ui-xray` добавить **Pseudo-Locale Test (`[!! Ôплàтà_ххх !!]`, +40% длины)**, который мгновенно вскроет все кнопки и табы с жёсткой шириной и обрезкой `...`!

### `I18N-06` · Поиск, Сортировка, `pg_trgm`, Диакритика и Легендарная Ловушка Турецкого `İ/ı`
- **В чём скользкость:**
  - `toLowerCase()` без локали на турецком/азербайджанском превращает `İ` в `i\u0307` (ломает поиск и сравнение строк!).
  - В арабском один и тот же пациент может быть записан как `أحمد` / `إحمد` / `احمد` (разные формы `alef`), с `ة` или `ه`, с огласовками (`tashkeel`).
  - В Казахстане/РФ/ОАЭ администратор ищет `"Иванов"` в латинице `"Ivanov"` или `"Қасымов"` без диакритики `"Касымов"`.
- **Архитектурное решение:**
  - Генерируемая/поддерживаемая колонка `patients.search_folded_text` (индекс `GIN pg_trgm`): `NFKD` + снятие диакритики + нормализация арабских `أ/إ/آ→ا, ة→ه, ى→ي` + фонетическая латинизация (`Иванов` → хранит и `иванов`, и `ivanov`!) — даёт мгновенный кросс-скриптовый поиск на любом языке!
  - Сортировка списков через **PG18 `ICU Collation`** (`und-x-icu` / локалезависимая collation), а не `C` или `ru_RU`!

### `I18N-07` · Имена Людей (Конец Хардкоду «Фамилия Имя Отчество»)
- **В чём скользкость:** Во многих местах кода и PDF зашит разбор `fullName.split(" ")` на `[lastName, firstName, middleName]` и обязательное «Отчество». В Германии/США отчества нет, в Испании 2 фамилии (`García López`), в ОАЭ 4-частные имена (`Mohammed bin Rashid Al Maktoum`), в Корее/Китае фамилия первая без пробела.
- **Архитектурное решение:** Каноническая структура `givenName`, `familyName`, `middleName` (optional, скрыто `0px` для стран без отчества по `CountryCompliancePack`), `displayFullName` (форматируется по `organization.nameOrderStyle`: `family_first | given_first`), и `0` парсинга `fullName.split(" ")` для юридических документов!

### `I18N-08` · Валюты, `MinorUnits` (`0 / 2 / 3` знака) и Двухвалютный Стоматологический Туризм
- **В чём скользкость:**
  - В `KWD / BHD / OMR / JOD` (Кувейт, Бахрейн, Оман, Иордания) — **`3` знака после запятой (`1 KWD = 1000 fils`)**; в `JPY / KRW / AMD` — **`0` знаков**. Если UI/API делит `amountKopecks` на `100` (или `formatKopecksToRub` используется напрямую вместо `formatMinorUnits(amount, currencyCode)`), чек в Бахрейне исказится в `10×`!
  - В Турции, ОАЭ, Грузии, Армении, Таиланде (стомат-туризм) смета выставляется пациенту в **`EUR/USD`**, а оплата принимается на кассе в **`TRY/AED/GEL/AMD`** по курсу дня!
- **Архитектурное решение:**
  1. Считать `*_kopecks` семантически как `minor_units` по `CURRENCY_SPECS[org.currency].minorExponent` (`0 | 2 | 3`) и перевести все форматировщики UI/печати на единый `formatMoneyMinorUnits(minorUnits, currencyCode, displayLocale)` (в `RUB` работает идентично `formatKopecksToRub`, `0` регрессий!).
  2. Для стомат-туризма (`I3–I5`): добавить в `payments` опциональные `settlement_currency`, `settlement_minor_units`, `fx_rate_micros BIGINT` (курс фиксируется неизменно на момент платежа, `0` пересчёта задним числом!).

### `I18N-09` · Переход на Летнее Время (`DST`), Начало Недели и Форматы Дат (`MM/DD` vs `DD.MM`)
- **В чём скользкость:**
  - В РФ нет `DST`, а в **ЕС, США, Израиле, Чили** часы переводят дважды в год! Прибавление `+ 86_400_000 мс` к timestamp в ночь перевода часов сдвигает все приёмы следующего дня на 1 час (`09:00 → 10:00` или `08:00`)!
  - В ОАЭ/КСА/Израиле неделя начинается с **Воскресенья** (выходные Пт–Сб или Пт полдня–Вс); в РФ/ЕС — с **Понедельника**.
  - В США `04/05/2026` — это 5 апреля, а не 4 мая!
- **Архитектурное решение:** Все операции «+1 день / +1 неделя / начало рабочего дня» выполнять строго через календарную арифметику в IANA TZ (`Intl.DateTimeFormat` / `Temporal`-style wall-clock helpers, `0` `+ 86400000`!), зашить `weekStartsOn: 0 | 1 | 6` и `weekendDays` в `CountryCompliancePack`, а в UI/печати всегда форматировать даты через `Intl.DateTimeFormat(locale, ...)` (либо с названием месяца `05 мая 2026` / `May 5, 2026` — исключает путаницу `DD/MM` vs `MM/DD` навсегда!).

### `I18N-10` · Множественное Число (`Intl.PluralRules` — 6 Форм Арабского!)
- **В чём скользкость:** По коду разбросаны ручные русские функции `mod10 / mod100` (например, `ThreeTierComparisonPanel.tsx:70`). В английском 2 формы, в русском/украинском 3, в казахском/турецком 1, в **арабском — 6 форм (`zero / one / two / few / many / other`)**!
- **Архитектурное решение:** Единый хелпер `formatPlural(locale, count, forms)` поверх нативного `new Intl.PluralRules(locale)` во всём UI и печати (0 ручных `mod10`).

### `I18N-11` · Многоязычный Голос, `Code-Switching` и Языково-Адаптивный ИИ-Харнесс
- **В чём скользкость:** Врачи в Казахстане, ОАЭ, Грузии, Германии, США постоянно смешивают языки внутри одного предложения (*«У пациента зуб 36, надо поставить zirconia crown и сделать CBCT»*). При жёстком `language: "ru"` STT уродует англоязычные термины, а русский `systemPromptBuilder.ts` заставляет LLM отвечать по-русски клиенту в Берлине!
- **Архитектурное решение:**
  1. `doctor.dictationLanguages: string[]` (primary + secondary, например `["ru", "en"]` или `["kk", "ru"]` или `["ar", "en"]`) передаётся в `Gemini Live / Whisper / SpeechKit` вместе с компактным стоматологическим vocabulary-hint.
  2. `systemPromptBuilder.ts` динамически инжектит директиву языка ответа (`responseLocale = staff.preferredLocale`, `patientOutputLocale = patient.preferredLocale`, `toothNotation = org.toothNotation`) в динамический хвост промпта (НЕ ломая `KV Prefix Byte-Lock`!).

### `I18N-12` · `CountryComplianceAdapter` + Конфликт Законов (`GDPR` vs Мед-Архив) + `Data Residency`
- **В чём скользкость:**
  - В ЕС **GDPR ст. 17** требует удалить ПДн по запросу пациента («право на забвение»), а медицинское право Германии/ЕС требует хранить медкарту **10 лет** (в РФ по `323-ФЗ` — 25 лет)! Наивный `DELETE FROM patients` нарушает медзакон, а отказ в удалении нарушает GDPR!
  - В США **HIPAA** требует аудит каждого **чтения (`SELECT`)** медкарты (Read Audit Log), а не только мутаций!
  - В КСА/ОАЭ **ZATCA Phase 2** требует криптографически подписанный XML UBL 2.1 чек с TLV QR на каждый платёж!
  - ПДн РФ обязаны лежать в РФ (`152-ФЗ`), ЕС — в ЕС (`GDPR`), КСА — в КСА (`PDPL`).
- **Архитектурное решение:**
  1. Вся страновая специфика выносится за строгий интерфейс `CountryComplianceAdapter` (`fiscalDriver`, `taxRules`, `identityFields` [ИНН/ИИН/EmiratesID/SSN], `codingSystem` [804н/CDT/GOZ/CCAM], `erasurePolicy`, `readAuditRequired`).
  2. **GDPR Erasure Protocol:** крипто-шредирование маркетинговых/контактных данных и отзыв согласий на рассылки + перевод медкарты в статус `legal_hold_archived` (невидима в обычном поиске/маркетинге, доступна только по судебному/регуляторному доступу с 2FA и аудит-логом до `legal_retention_until`).
  3. **Geo-Sharded Control Plane (`dente_control_plane`):** маршрутизация каждого тенанта в его региональный Cell (`ru-msk-1`, `kz-ala-1`, `ae-dxb-1`, `eu-fra-1`) с региональным S3 и региональным AI-шлюзом (`0` трансграничного перетока PHI!).

---

## ЧАСТЬ 2. БАЗА ДАННЫХ POSTGRESQL 18 (`8` Скользких Мест `DB-01..08`)

### `DB-01` · `ON DELETE CASCADE` в `14` Финансовых и Клинических Схемах (Угроза `54-ФЗ` и `323-ФЗ`)
- **Живой факт (`09.12`):** `onDelete: "cascade"` стоит в `v3F1F2FiscalAndFleet.ts` (11), `outpatientCore.ts` (4), `egiszSyncSchema.ts` (4), `billingPaymentsAndFiscalSchema.ts` (3), `billingInvoicesSchema.ts` (2), `visitsSchema.ts` (2), `documents.ts` (2), `prescriptionsAndDrugsSchema.ts` (2), `loyaltyBonusesTable.ts` (2), `referralsAndCertificatesTable.ts` (2), `familyGroupsTable.ts` (2), `inventorySupplierInvoicesTable.ts` (1), `patientMedicalData.ts` (1).
- **Риск:** Ошибочный `DELETE` родительской записи (или баг очистки) каскадно стирает пробитые фискальные чеки, подписанные протоколы ЭМК, рецепты или движения лояльности — невосстановимое нарушение `54-ФЗ` (5 лет) и `323-ФЗ` (25 лет).
- **Решение:** Полный аудит всех 38 каскадов в этих 14 файлах: дочерние технические строки черновиков оставить `cascade`, а любые **юридические/фискальные/подписанные клинические таблицы** перевести на **`ON DELETE RESTRICT`** + `archived_at` (soft-archive) + DB-триггер запрета `DELETE` для `status IN ('issued','signed','fiscalized','paid')`.

### `DB-02` · `24` Даты в Колонках `text()` вместо `timestamptz`/`date`
- **Живой факт:** `746/746` `timestamp`-колонок корректно с `withTimezone: true`, но `24` колонки дат (`fiscalReceiptIssuedAt`, др.) хранятся как `text()`.
- **Риск:** Некорректная лексикографическая сортировка при смешении форматов (`09.12.2026` vs `2026-12-09`), сбои диапазонных индексов и баги при переходе в `US`/`EU` локали.
- **Решение:** Запретить новые `*At`/`*Date` типа `text()` в `check:backend-rot`; планово перевести ключевые `text`-даты на `timestamptz` / `date` через безопасный Expand-and-Contract.

### `DB-03` · Смешение `BIGINT mode: "number"` (`228`) и `mode: "bigint"` (`14`)
- **Риск:** В инфляционных валютах (`UZS`, `VND`, `IDR`) или на сводных сетевых отчётах из 100 клиник за 5 лет в `minorUnits` (особенно с `exponent = 3`) `mode: "number"` может упереться в `Number.MAX_SAFE_INTEGER`, а смешение `number` и `bigint` между таблицами порождает скрытые ошибки арифметики и `JSON.stringify`.
- **Решение:** Закрепить чёткое правило: линейные суммы одного визита/счёта (`mode: "number"` с runtime-гардом `Number.isSafeInteger` + `MAX_SAFE_MINOR_UNITS`), а сводные сетевые/франшизные агрегаты (`analytics_daily_facts`, `franchise_royalty_statements`, `clearing`) — строго `bigint` + `safeJson` сериализация в строки.

### `DB-04` · Рост Без Тормозов: 6 Непартиционированных High-Volume Таблиц на `5400 RPM HDD`
- **В чём скользкость:** `audit_events` и `clinical_audit_logs` уже партиционированы (`0314`), но **`sync_change_log`, `communication_outbox`, `ai_usage_ledger`, `system_background_jobs`, `call_ai_analyses`, `outbound_webhook_deliveries`** не имеют автоматического retention/партиционирования. За 3 года работы клиники `sync_change_log` + `outbox` раздуваются до 10–30 ГБ и душат `VACUUM` на 5400 RPM HDD!
- **Решение:** Внедрить `HYB-05` (`DDL 0344`) + единый ночной `TableRetentionSweeper` (под `HddIoSemaphore(1)`): удаление/архивация подтверждённых `sync_change_log` старше `min_active_device_watermark - 30d`, `system_background_jobs` (`completed`) > 30д, `communication_outbox` (`delivered`) > 180д (либо квартальные партиции `DROP TABLE` за `1 мс` без `VACUUM` bloat!).

### `DB-05` · Hot-Row Lock Contention на Счётчиках Документов и Кассовых Ящиках
- **В чём скользкость:** При одновременной работе 5 администраторов и 10 врачей в крупной клинике генерация последовательных номеров договоров/счетов/актов (`MAX(number) + 1` или `UPDATE clinics SET next_invoice_no = next_invoice_no + 1`) и `UPDATE cash_boxes SET balance = ...` создают очередь блокировок на 1 горячей строке и дедлоки `40P01`!
- **Решение:** Для нумерации документов — отдельная таблица `organization_document_sequences` с коротким выделением номера в самом конце транзакции (минимальное время удержания lock); для `cash_boxes` — append-only леджер `cash_operations` (уже в `0309`!) + пересчёт/агрегация без удержания блокировки строки `cash_boxes` на время внешнего сетевого вызова ККТ!

### `DB-06` · Expand-and-Contract DDL для Флота `500+` Клиник (Zero-Downtime & Rollback Safety)
- **В чём скользкость:** Если миграция в `v2.5` делает `ALTER TABLE ... RENAME COLUMN` или `DROP COLUMN`, то: (а) при rolling deploy в Cloud старые инстансы API падают на `500` во время наката миграции; (б) при аварийном откате `.exe` `slot_b → slot_a` (`Zero-Brick`) старый код не сможет работать с новой схемой!
- **Решение:** Железный закон миграций после `PILOT-0`: **только Expand-and-Contract в 2 релиза!** Релиз `N` только *добавляет* колонки/таблицы (`nullable` или с `DEFAULT`, dual-write). Релиз `N+1` (после 100% обновления флота) удаляет старую колонку. Встроить проверку `no_destructive_ddl_without_flag` в `check:migration-drift`!

### `DB-07` · Защита PG18 от `ENOSPC` (Переполнение Диска `C:` на Локальном `.exe`)
- **В чём скользкость:** 500 КЛКТ-томов по `300 МБ` = `150 ГБ`! Как только диск `C:` клиники забивается до `0 байт`, PostgreSQL 18 не может дописать WAL-сегмент, падает в **`PANIC`**, и база клиники встаёт колом посреди рабочего дня!
- **Решение:** Встроенный **`DiskSpaceSentinel`** в `embeddedServerSupervisor.cjs` (проверка `fs.statfs` каждые 5 мин):
  - `< 15 ГБ` свободно → жёлтый баннер владельцу + предложение включить Cold Media Offload в S3 (`HYB-05`);
  - `< 5 ГБ` свободно → автоматическая блокировка тяжёлых DICOM-импортов и фоновых бэкапов с ясным сообщением + кнопка «Очистить локальный кэш уже сохранённых в облаке снимков» — **PG18 WAL и касса продолжают работать безотказно!**

### `DB-08` · Декомпозиция `125` Монолитов Бэкенда (`> 700L`) и `644` Избыточных `defineStreamRoute`
- **Живой факт:** `125` API-файлов превышают 700 строк (`taxDeductionBatchService.ts` `1 814L`, `structured.ts` `1 325L`, `photoBridgeRoutes.ts` `1 304L`, `cloudRelayClient.ts` `1 267L`, `financialArmorService.ts` `1 259L`), а `644` из `1 738` роутов (`37%`) висят на `defineStreamRoute` (уже взял в работу **Неон #4**!).

---

## ЧАСТЬ 3. БЭКЕНД, ОФЛАЙН-СИНХРОНИЗАЦИЯ И ГИБРИД (`7` Скользких Мест `BE-01..07`)

### `BE-01` · Эволюция Схемы Офлайн-Очереди (`IndexedDB Outbox Schema Evolution`)
- **В чём скользкость:** Планшет врача накопил 12 офлайн-мутаций в `dente_clinic_outbox_v1` под версией клиента `v2.4`. Ночью сервер клиники обновился до `v2.5`, где в Zod `.strict()` схеме добавилось обязательное поле или переименовался ключ. Утром планшет выходит в сеть, получает `400 Validation Error` — **12 записей врача навсегда застревают в Outbox или тихо отбрасываются!**
- **Решение:** Каждая запись `Outbox` несёт `payloadSchemaVersion: number` и `clientAppVersion: string`. Серверный `SyncGateway` поддерживает цепочку чистых **Upcasters (`v1 → v2 → v3`)** до Zod-валидации, а при неисправимой ошибке переводит мутацию в видимый врачу **«Карантин синхронизации»** (с кнопкой ручного дозаполнения и сохранения, `0` молчаливых потерь!).

### `BE-02` · Тихий Last-Write-Wins vs Field-Level Merge (`409 Conflict`) в ЭМК и Одонтограмме
- **В чём скользкость:** Врач открыл ЭМК в 10:00, диктует дневник 15 минут. В 10:05 ассистент с планшета отметил 2 зуба в одонтограмме и прикрепил фото, а администратор добавил услугу в план. В 10:15 врач жмёт «Сохранить» — и если `PATCH` перезаписывает весь JSON целиком без `expectedVersion` / полевого мержа, правки ассистента **бесследно исчезают!**
- **Решение:**
  1. Одонтограмма — строго **per-tooth patch** (`{ toothFdi, patch, expectedToothUpdatedAt }`), а не перезапись всего массива из 32 зубов!
  2. Визит и План лечения — `row_version` (`optimistic lock`) + на `409 Conflict` автоматический **3-way merge непересекающихся полей** (если врач правил `diary_text`, а ассистент — `odontogram`, они мёржатся автоматически без беспокойства врача!) и `ConflictResolutionSheet` только при реальном конфликте одного и того же поля!

### `BE-03` · Двухфазный Сборщик Мусора Файлов (`Orphan Media Blob GC`)
- **В чём скользкость:** Загрузка КЛКТ (`400 МБ`) / STL (`50 МБ`) / фото выполняется ДО записи в PG18 (чтобы не держать TX на I/O). Если клиент оборвал соединение или транзакция откатилась — файл остаётся лежать на диске/S3 вечно!
- **Решение:** Все загрузки сначала пишутся со статусом `pending_attachment` (или в префикс `staging/`), при успешном `COMMIT` метаданных помечаются `attached`. Ночной `OrphanMediaGcJob` (под `HddIoSemaphore(1)`) находит файлы старше `24ч` без ссылки в PG18 → переносит в `.trash/` на 7 дней → удаляет, освобождая десятки гигабайт!

### `BE-04` · Потеря Событий WebSocket При Микро-Разрывах Wi-Fi (`Missed Event Catch-Up`)
- **В чём скользкость:** [`apps/api/src/services/websocketBroker.ts:260`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/websocketBroker.ts#L260) использует `PG LISTEN`. Когда у администратора на 8 секунд моргнул Wi-Fi (или переключился роутер), сокет переподключается — но **входящие события за эти 8 секунд (новая онлайн-запись, отмена пациента, смена статуса кресла) безвозвратно потеряны**, пока администратор не нажмёт `F5`!
- **Решение:** Каждое WS-событие получает монотонный `orgEventSeq` (из `sync_change_log.seq_id` или Valkey Stream ID). При `ws.onopen` клиент шлёт `{ type: "resume", lastSeq }` — сервер досылает пропущенные события за окно до 5 минут (или шлёт `{ type: "resync_required" }` для тихой инвалидации React Query кэша). На кластере `> 1` ноды `PG LISTEN` заменяется на `Valkey Streams/PubSub` (`P1`).

### `BE-05` · `Structured API Error Contract` (`1 973` Файлов Бэкенда)
- **Решение:** Единый контракт ответа ошибки Fastify: `{ ok: false, error: { code, params, retryable, recoveryAction, message } }`. Клиент локализует сообщение по `code` и автоматически реагирует на `recoveryAction` (`"reopen_kkt_shift" | "refresh_entity" | "relogin" | "retry_later"`).

### `BE-06` · Шторм Дублей Вебхуков (АТС / Мессенджеры / Банки) и Backpressure
- **В чём скользкость:** Внешние провайдеры (Mango, СБП, ЮKassa, WhatsApp, Telegram) при задержке ответа `> 2с` шлют 5–20 повторных вебхуков подряд.
- **Решение:** Все `defineWebhookRoute` делают только **мгновенный `INSERT ... ON CONFLICT (provider, external_event_id) DO NOTHING` в `webhook_inbox` + `200 OK` за `< 30 мс`**, а тяжёлая обработка (создание лида, зачёт платежа, запуск ИИ) идёт асинхронно из воркера с `SELECT ... FOR UPDATE SKIP LOCKED`!

### `BE-07` · Бесшовная Ротация Секретов Без Выбивания Смены (`Zero-Downtime Key Rotation`)
- **Решение:** Расширить `KeyRing` (`v1:<kid>:...`) с шифрования БД также на `AUTH_TOKEN_SECRET` (приём старого `kid` до истечения активных смен 12ч, выпуск новых токенов на новом `kid`), `VAPID`-ключи и `Ed25519` лицензий — чтобы плановая ротация секретов никогда не выкидывала 20 врачей из приёма в 14:00!

---

## ЧАСТЬ 4. ФРОНТЕНД, БЕЗОПАСНОСТЬ ОБЩЕГО ПК И 12-ЧАСОВАЯ СМЕНА (`7` Скользких Мест `FE-01..07`)

### `FE-01` · КРИТИЧЕСКАЯ УТЕЧКА НА ОБЩЕМ ПК У КРЕСЛА (`ChairsideQuickSwitchModal.tsx`)
- **Живой факт (`09.12`):** В [`apps/web/src/components/auth/ChairsideQuickSwitchModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/auth/ChairsideQuickSwitchModal.tsx) при переключении сотрудника по PIN **НЕ вызываются `queryClient.clear()`, сброс приватных Zustand-сторов и изоляция черновиков**!
- **Сценарий пробоя:** Главврач зашёл на компьютер кабинета, открыл `P&L` / зарплаты всех врачей / телефоны пациентов → переключился по PIN на ассистента → в памяти React Query и Zustand-сторах вкладки всё ещё лежат финансовые данные главврача (и даже активный черновик ЭМК другого врача!).
- **Архитектурное решение (`ChairsideSessionBarrier`):**
  1. При смене `staffUserId` в `ChairsideQuickSwitchModal` (и при `logout`) **атомарно выполнять `resetRoleScopedClientState()`**:
     - `queryClient.removeQueries()` (полная зачистка кэша ответов API предыдущей роли);
     - сброс финансовых/админских/аналитических/DLP Zustand-слайсов;
     - если открыт несохранённый черновик ЭМК врача А — **автоматически сохранить его как `draft` под токеном врача А ДО переключения токена** (или припарковать в IndexedDB под ключом `draft:<orgId>:<staffUserId>:<visitId>`), чтобы врач Б НИКОГДА не подписал чужой черновик своим именем!
     - немедленный редирект с запрещённого для новой роли маршрута (`#analytics`, `#settings/it-admin`) на разрешённый экран (`#schedule`).

### `FE-02` · Расчленение `128`-Свойственного God Context (`AppLogicContext` / `useAppLogic.tsx`)
- **Живой факт:** `apps/web/src/hooks/appLogic/index.ts` возвращает **128 свойств** в единый React Context!
- **Проблема:** Любое изменение одного из 128 полей (выбранного зуба, строки поиска, счётчика уведомлений) вызывает ре-рендер всех подписчиков `useAppLogic()` по всему дереву приложения — на `4 ГБ` Celeron это даёт лаг `150–400 мс` при наборе текста в дневнике!
- **Архитектурное решение:** Поэтапный распил `AppLogicContext` на 5 изолированных доменов (Zustand-сторы с атомарными селекторами `useStore(s => s.field)` + React Query): `useSessionStore`, `useNavigationStore`, `useActivePatientStore`, `useClinicalDraftStore`, `useUiOverlayStore` (с сохранением временного фасада совместимости, пока переезжают потребители).

### `FE-03` · Выносливость `12-Hour Shift Endurance` (Анти-OOM за Полный Рабочий День)
- **В чём скользкость:** В реальной клинике вкладка CRM открыта с `08:00` до `21:00` (`13 часов` без `F5`, `40+` пациентов, `15+` КЛКТ, `200+` фото).
- **Архитектурное решение:**
  1. Жёсткая политика React Query: `gcTime: 10 * 60 * 1000` (10 мин для неактивных экранов), ограничение кэша списков пациентов/снимков.
  2. Автоматический `purgeDicomImageLoader()` + освобождение WebGL2 текстур через `30 сек` после закрытия КЛКТ-студии (и немедленно при смене пациента!).
  3. **Автоматизированный 20-минутный Chromium Soak-Test (`scripts/soak-shift-memory.mjs`):** скрипт 50 раз подряд переключает Расписание → Карта пациента → Одонтограмма → КЛКТ → Касса → Печать и валит CI, если `JSHeapUsedSize` вырос более чем на `+40 МБ` после прогрева!

### `FE-04` · «10-Секундный Администратор» (Keyboard-First Ergonomics)
- **В чём скользкость:** Опытные администраторы переходят с IDENT и привыкли делать запись пациента за 8–10 секунд с клавиатуры (`N` → ФИО → `Tab` → Телефон → `Enter`). Если фокус проваливается, `Esc` закрывает не поповер `DenteSelect`, а всю модалку с несохранённой формой, или хоткеи срабатывают при русской раскладке неправильно (`e.key` вместо `e.code`) — администратор бесится!
- **Решение:**
  1. Все глобальные хоткеи в `HotkeyScopeRegistry` привязать строго к физическому **`e.code`** (независимо от раскладки `RU/EN/AR/KK`!).
  2. Стек слоёв `Esc`: сначала закрывается выпадающее меню / поповер (`DenteSelect`), потом `Omnibar`, и только потом модалка `ModalOrchestrator` (при наличии несохранённого ввода — автосейв черновика!).

### `FE-05` · Честная Матрица Офлайн-Режима (`Offline-First Honesty Matrix`)
- **Решение:** Зафиксировать и покрыть E2E-тестом (`offline_network_cut.spec.ts`) ясный контракт для клиники при обрыве интернета:
  - **100% работает офлайн (в т.ч. в LAN):** расписание дня, открытие карт сегодняшних пациентов, одонтограмма, дневник приёма с автосейвом, составление плана лечения из кэшированного прайса, локальная A4-печать, локальный фотомост по Wi-Fi, локальная ККТ АТОЛ/Штрих-М.
  - **Мягко ставится в Outbox (без красных ошибок и блокировки CTA `8e`):** отправка SMS/WhatsApp/Telegram, выгрузка ЕГИСЗ/МДЛП, облачная синхронизация в HQ.
  - **Честно и спокойно предупреждает:** облачный ИИ-анализ снимка (`«Нет интернета — анализ снимка выполнится, как только появится связь»`), СБП QR онлайн.

### `FE-06` · Холодный Старт и Code-Splitting на `5400 RPM HDD` (`<= 250 КБ gz` Initial)
- **Решение:** Ввести CI-бюджет бандла `scripts/check-bundle-budget.mjs`: initial entry chunk `<= 250 КБ gz` (ни один тяжёлый модуль — `recharts`, `cornerstone/DICOM`, `3D WebGL`, `pdf/print`, `migration wizard`, `ortho/dsd/gnatho`, `it-admin` — не имеет права протекать в initial bundle!).

### `FE-07` · Декомпозиция `52` Фронтенд-Монолитов (`> 700L`)
- Приоритетная пятёрка на распил по `/decomposer`: `DenteRechartsImpl.tsx` (`1 266L`), `c1c4ConfiguratorApi.ts` (`1 068L`), `ambientAudioEngine.ts` (`1 060L`), `OrthodonticsTabsContent.tsx` (`1 057L`), `OfflineSyncGuardModal.tsx` (`943L`).

---

## ЧАСТЬ 5. СВОДНАЯ КАРТА ПРИОРИТЕТОВ ВНЕДРЕНИЯ (`34` Скользких Места)

| Горизонт | Что закрываем в первую очередь | Эффект / Какие катастрофы предотвращает |
|---|---|---|
| **🔴 P0 — До 1-го Живого Пилота (`PILOT-0`)** | **`FE-01`** (`ChairsideQuickSwitchModal` сброс кэша и парковка черновика), **`DB-01`** (аудит `ON DELETE CASCADE` в 14 фин./клин. схемах → `RESTRICT`), **`DB-07`** (`DiskSpaceSentinel` от `ENOSPC` WAL на `.exe`), **`BE-01`** (`Outbox payloadSchemaVersion`), **`FE-06`** (`check-bundle-budget`), **`BE-06`** (idempotent `webhook_inbox`), + закрытые Неонами #1–#4 `MINE-10/11/13/15/18/30/33` | Исключает потерю данных, утечку P&L между ролями на общем ПК, падение PG18 от переполнения диска и застревание Outbox после апдейта `.exe`! |
| **🟠 P1 — До `50` Клиник (РФ, `2027 Q1`)** | **`BE-02`** (per-tooth patch + 3-way merge `409`), **`BE-03`** (`Orphan Media Blob GC`), **`BE-04`** (WS `lastSeq` catch-up), **`DB-04`** (`TableRetentionSweeper` + `0344`), **`DB-05`** (`organization_document_sequences`), **`DB-06`** (Expand-and-Contract DDL gate), **`FE-02`** (распил `AppLogicContext`), **`FE-03`** (`12-Hour Shift` soak-test), **`FE-04`** (`e.code` 10-сек администратор), **`BE-05`** (`Structured ApiError` для новых роутов) | Убирает тормоза на Celeron 4 ГБ за 12-часовую смену, утечки дисков/файлов, потери правок при параллельной работе и сломанные обновления флота. |
| **🔵 P2 — До Выхода в СНГ и Мир (`I3–I5`, `2027 Q2–Q4`)** | **`I18N-01..12` полным пакетом:** **`I18N-02`** (нотации `FDI/Universal/Palmer` в голосе и ИИ!), **`I18N-03`** (Слой 1+2 UI i18n + `Structured ApiError` + Pseudo-Locale `+40%`), **`I18N-04`** (`i18n_json` в прайсе/протоколах + 1-клик перевод), **`I18N-05`** (RTL `LTR Island` + `<bdi>` + `Noto Sans Arabic` PDF), **`I18N-06`** (`search_folded_text` + `ICU Collation`), **`I18N-07`** (структурированные имена без `split(" ")`), **`I18N-08`** (`MinorUnits 0/2/3` + `fx_rate_micros`), **`I18N-09`** (`DST` + `weekStartsOn`), **`I18N-10`** (`Intl.PluralRules`), **`I18N-11`** (`Code-Switching` STT + LLM), **`I18N-12`** (`CountryComplianceAdapter` + GDPR erasure + Geo-Sharded Control Plane) | Делает DENTE CRM по-настоящему **глобальной медицинской платформой** для Казахстана, Узбекистана, ОАЭ, Саудовской Аравии, ЕС и США без костылей `if (country === ...)` и без клинических ошибок нотаций/RTL/валют! |

---

## ЧАСТЬ 6. ВСКРЫТЫЕ БЭКЕНД, ИИ И ИНФРА-СЛЕПЫЕ ЗОНЫ (`BE-08..BE-11` & `INFRA-01..02`, Аудит `2026-12-14`)

### `BE-08` · Мёртвые Очереди `TaskQueueService` (`warehouse`, `analytics`, `booking_hub`) & Преждевременная Дедупликация Дэмонов
- **Живой факт (`[ФАЙЛ:СТРОКА]`):** [`serverModules/index.ts:233-239`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/serverModules/index.ts#L233-L239) поднимает `TaskQueueService.startWorker` только для `["default", "system", "communications", "sync", "revenue_autopilot"]` и `["telephony_stt"]`. Между тем в продакшене ставятся задачи в **необслуживаемые очереди**:
  - `queueName: "warehouse"` / `taskName: "warehouse_manual_reconciliation"` ([`invoiceBalanceReconciler.ts:130-131`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/billingRoutes/invoiceBalanceReconciler.ts#L130-L131)) — **отсутствует даже `registerHandler`** во всей кодовой базе;
  - `queueName: "analytics"` / `taskName: "recompute_visit_unit_margin"` ([`unitEconomicsMaterializer.ts:915`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/supplyEdo/unitEconomicsMaterializer.ts#L915));
  - `queueName: "booking_hub"` / `taskName: "booking_hub.push_slot_delta"` ([`slotLeaseAndBookingService.ts:535`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/bookingHub/slotLeaseAndBookingService.ts#L535)).
- Кроме того, в [`daemonScheduler.ts:462-484`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/daemons/daemonScheduler.ts#L462-L484) карта `lastExecutedDateHourMinute.set(...)` заполняется **до** проверки `semResult.executed`: при занятом `pg.Pool` клиника откладывается (`deferred for org`), но повторного запуска в эту минуту уже не будет никогда.
- **Лечение:** Подключить все очереди в `startWorker` + написать boot-инвариант и перенести `lastExecutedDateHourMinute.set` под `if (semResult.executed)`.

### `BE-09` · Сквозной Обход 152-ФЗ в `apps/api/src/speech/**` + `aiPrivacyFirewall` / `aiQuotaService` Утечки
- **Живой факт:** `speechLive.ts`, `speech.ts`, `geminiLiveStt.ts` и `geminiBidi/bidiConnectionManager.ts` ни разу не вызывают `prepareAiOutboundGuard` или `assertAiPrivacyAllowsOutbound`. В [`aiPrivacyFirewall.ts:212,260`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/privacy/aiPrivacyFirewall.ts#L212) `isRfOrLocalAiTarget("openai", "https://relay.dentecrm.ru/...")` возвращает `true` лишь по хосту релея, а в [`aiPrivacyFirewall.ts:136-144`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/privacy/aiPrivacyFirewall.ts#L136-L144) `clinic.aiPrivacyMode` читается `.limit(1)` без фильтра `scopeType` (риск подхватить override отдельного филиала/сотрудника). В [`aiQuotaService.ts:229-248`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/privacy/aiQuotaService.ts#L229-L248) резервы `__quota_reservation__` могут утекать без вызова `releaseAiQuotaReservation` при обрывах, а сам `prepareAiOutboundGuard` расходует до 3–5 отдельных DB-транзакций перед каждым LLM-вызовом.

### `BE-10` · Физический `DELETE` в `SyncEntityHandlers` & Осиротевший `OfflineMergeReconcilerService` (`H-15`)
- **Живой факт:** [`OfflineMergeReconcilerService`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/sync/offlineMergeReconcilerService.ts#L279) используется только в собственном 6Г-тесте (`0` PG18-реализаций `OfflineReconcilerStorePort`, `0` вызовов в `SyncGatewayService`). Одновременно в живом [`syncEntityHandlers.ts:204-230`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/sync/syncGateway/syncEntityHandlers.ts#L204-L230) `handleDeleteMutation` делает **сырой физический `DELETE`** для `toothStates`, `clinicalTasks` и `treatmentItems` (без проверки `visitId IS NULL` / оплаты, вразрез с `DEF-PLAN-03` `planLedgerSync.ts:325-347`), а `outboxUpcasterRegistry.ts:610-677` покрывает только 6 из 12 `entityKind` синка.

### `BE-11` · Заглушка `offloadResearchTask` (`C4`) & `READ ONLY` / `N+1` Огрехи
- **Живой факт:** [`offloadAndMarginShield.ts:55-108`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/c1c4/offloadAndMarginShield.ts#L55-L108) не делает LLM-вызова (всегда возвращает 12-строчный срез `mode: "offline_extractive_summary"` с `promptTokens: 0`). [`mdlp.ts:627`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/mdlp.ts#L627) регистрирует `POST /api/mdlp/disposal-act` через `defineTenantQuery` (`READ ONLY` TX); [`aestheticOrthoPerioRoutes.ts:386-478`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/aestheticOrthoPerioRoutes.ts#L386-L478) вручную открывает `withTenantReadCtx`/`withTenantWriteCtx` внутри `definePublicRoute`, а [`orthoCockpitAndMonitoringService.ts:277`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/aesthetic/orthoCockpitAndMonitoringService.ts#L277) делает `N+1` запрос по пациентам в цикле.

### `INFRA-01` · Фантомный `apps/control-plane/` & RAM-Only Биллинг в `apps/cloud-relay/`
- **Живой факт:** Директория `apps/control-plane/` из тома `08L` и карточки `H-31` физически не существует. Вместо неё в `apps/cloud-relay/src/controlPlane/controlPlaneSchema.ts` лежит сырой SQL-строковый шаблон (`ON DELETE CASCADE` в `L48,59,70`, без `DEFAULT uuidv7()`), а [`saasBillingService.ts:21,187,417`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/saasBilling/saasBillingService.ts#L21) хранит заказы, партнёров и выплаты **исключительно в памяти** (`BoundedTtlMap` + массив `payouts`), проверяет `process.env.NODE_ENV === "test"`, а [`server.ts:776-781`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/server.ts#L776-L781) ограничивает скорость по `req.socket.remoteAddress` (за Caddy все клиенты делят один лимит `127.0.0.1`!).

### `INFRA-02` · Windows `tar` в `onDeviceStt`, `OpenAPI` Дрейф и `679` Неподключённых Эндпоинтов
- **Живой факт (исторический аудит `2026-12-14`, `modelManager.ts` удалён в `76299c64fd`):** `onDeviceStt/modelManager.ts:473` (удалён 2FP в `76299c64fd`, сохранён [`apps/api/src/speech/onDeviceStt/tarGzExtractor.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/onDeviceStt/tarGzExtractor.ts) + `model-manifest`) ранее вызывал внешний процесс `tar -xzf` вместо потокового pure-Node распаковщика; `npm run openapi:generate -- --check` падает (`EXIT 1`), а `check:route-callers` фиксирует **`679` экранных маршрутов** без UI-потребителей (при `55` уже закрытых записях в `KNOWN_DEAD_ROUTES`). (Четыре 120s IO-роута в `aiModelsSyncRoutes.ts` переведены с `defineTenantMutation` на `defineStreamRoute` и 5 `silent-catch` в `messengerBridgeRoutes`/`rfVpbxRoutes`/`megafon`/`sipuni`/`chatLinks` уже ликвидированы в ходе данного аудита.)
