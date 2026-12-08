# 🧩 UI TOOLKIT 2.0 & DESIGN SYSTEM COMPLETION — ЕДИНАЯ БИБЛИЯ ПРИМИТИВОВ, BACKEND-СВЯЗНОСТИ И ТОТАЛЬНОЙ МИГРАЦИИ (`UK-1 → UK-5`)

> **Статус документа:** Мастер-спецификация доработки и полного раскатывания централизованного UI Toolkit (`@/components/ui`) по всей платформе DENTE CRM (поверх волны `F2-B/C`, синхронизировано с `I1 i18n/l10n` и `MA Ambient Audio`).
> **Основание и живой аудит (`07.12.2026`):** прямой AST/JSX скан **3 644** `.tsx` продакшен-файлов `apps/web/src/**` (вне `components/ui/**` и тестов) + прогон `node scripts/check-ui-purity.mjs --ratchet --no-tighten`.
> **Связанные документы SSOT:**
> - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — диспетчер эшелонов и очередь слотов
> - [`FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md) (`F2-B/C`, §2, §8–§9)
> - [`03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md) (`F2-C tail`, `V3-F10`)
> - [`GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md) (`I1–I5`)
> - [`AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md) (`MA-1..3`, `Mic-Lock`)
> - [`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md)

---

## §0. Зачем этот план и почему старой «миграции кнопок и таблиц» недостаточно

Первая волна `F2-B/C` дала мощный фундамент (`components/ui/` вырос с `0` до `26` компонентов + `8` графиков, `raw_table_outside_ui_kit` сбит с `99` до `0`, все 24 zero-tolerance правила `check:ui-purity` доведены до `0`, сырые `<button>` сокращены с `6 227` до `1 062`).
**Однако прямой скан кода вскрыл три системных провала, из-за которых в интерфейсе снова плодятся дубли, битый мобильный UX и `border-soup`:**
1. **Библиотека UI Toolkit покрывает только ~45% реальных UI-потребностей:** в `@/components/ui` физически нет канонических **`DenteCheckbox`**, **`DenteSwitch`**, **`DenteRadioGroup`**, **`DenteTabs`**, **`DenteTooltip`**, **`DenteDropdownMenu`**, **`DenteSlider`**, **`DenteDateInput`**, **`DenteFileDropzone`**, **`DenteFormField`**, **`DenteInlineConfirm`**, **`DenteStatTile`**. В итоге каждый экран (КЛКТ, Портал, Настройки, Документы, Одонтограмма) снова верстает самописные табы, чекбоксы, ползунки, дропдауны и рамки-матрёшки с нуля.
2. **Даже существующие примитивы не защищены храповиком и экспортами:** `CopyableValue`, `DenteContextMenu` и `DenteMaskedInput` забыты в реэкспорте [`apps/web/src/components/ui/index.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/ui/index.ts), а `check:ui-purity` патрулирует только `<button>` и `<table>`, пропуская `1 600+` сырых `<input>`, `<select>`, `<textarea>` и `124` ручных `fixed inset-0` модалок!
3. **Разрыв с Бэкендом и Сквозными Контурами (`API ⇄ Shared ⇄ UI Toolkit`):** [`lifecycleHooks.ts:154-160`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/serverModules/lifecycleHooks.ts#L154-L160) при ошибке валидации Zod отбрасывает `issues` и шлёт общий текст без `fieldErrors`, поэтому `<DenteInput error={...}>` / `<DenteSelect error={...}>` не могут подсветить конкретное битое поле с сервера; `<DenteMoney>` / `<DenteDateInput>` / `<DenteTextarea>` слабо связаны с мультивалютностью `I1`, часовым поясом клиники и шиной `Mic-Lock` диктовки.

---

## §1. Инструментальный срез живой кодовой базы (`07.12.2026`, 3 644 `.tsx` файла)

| Примитив / Контрол | Сейчас в UI Toolkit (`@/components/ui`) | Сырых HTML/ручных аналогов в проде | Приоритет закрытия |
|---|---:|---:|---|
| Таблицы (`<DenteVirtualTable>`) | **`95`** использований | **`0`** (`raw_table_outside_ui_kit = 0`) | ✅ Закрыто (`Sapper-Batch9`) |
| Кнопки (`<DenteButton>`) | **`4 623`** использований | **`1 062`** (`raw_button_outside_ui_kit`) | 🔴 P1 (`F2-C` tail -> `0`) |
| Текстовые поля (`<DenteInput>`) | **`132`** использования | **`730`** сырых `<input>` (text/search/num/tel) | 🔴 P1 (`UK-2..5` -> `0`) |
| Селекты (`<DenteSelect>`) | **`60`** использований | **`287`** сырых `<select>` | 🔴 P1 (`UK-2..5` -> `0`) |
| Многострочный текст + голос (`<DenteTextarea>`) | **`2`** использования | **`198`** сырых `<textarea>` (без голоса!) | 🔴 P1 (`UK-2..5` -> `0`) |
| Чекбоксы и переключатели | **`0`** (примитива нет) | **`265`** `<input type="checkbox">` | 🔴 P1 (`UK-1` создать -> `UK-2..5`) |
| Радио-группы | **`0`** (примитива нет) | **`10`** `<input type="radio">` | 🟡 P2 (`UK-1` -> `UK-2..5`) |
| Даты и время (`clinicTimezone`-safe) | **`0`** (примитива нет) | **`74`** `<input type="date\|datetime-local\|time">` | 🔴 P1 (`UK-1` -> `UK-2..5`) |
| Слайдеры (`W/L`, громкость, зум) | **`0`** (примитива нет) | **`69`** `<input type="range">` (`39` в `radiology`) | 🟡 P2 (`UK-1` -> `UK-4`) |
| Загрузка файлов (`DICOM/Фото/MP3/PDF`) | **`0`** (примитива нет) | **`48`** `<input type="file">` | 🟡 P2 (`UK-1` -> `UK-3..4`) |
| Модалки и шторки (`<ResponsiveModalSurface>`) | **`43`** использования | **`124`** ручных `fixed inset-0` (`22` в `radiology`, `14` в `schedule`, `8` в `visit`) | 🔴 P1 (`UK-1` шторка -> `UK-2..5`) |
| Горизонтальные вкладки (`DenteTabs`) / Дропдауны / Тултипы | `DenteSegmented` + `DentePopover` | Самописные табы/тулбар-меню (клиппинг на 390px и серые Dark табы) | 🔴 P1 (`UK-1` -> `V3-F10`/`UK-2..5`) |
| Пропуски экспорта + inline-стиль + секрет-заголовки | `CopyableValue`, `DenteContextMenu`, `DenteMaskedInput` не в `ui/index.ts` | **`20`** `inline_style_token_bypass`, **`41`** `clinical_admin_secret_leak` | 🔴 P1 (`UK-1` / `UK-2`) |

**Топ-15 доменов по концентрации сырых форм/модалок:**
`documents` (`451`: `textarea 104`, `textInput 163`, `checkbox 86`, `select 30`) | `settings` (`280`: `textInput 145`, `checkbox 58`, `select 46`, `textarea 12`, `range 11`) | `radiology` (`115`: `range 39`, `fixedInset0 22`, `select 18`, `checkbox 18`) | `schedule` (`95`: `select 39`, `textInput 20`, `dateTime 17`, `fixedInset0 14` + `~422` raw `<button>`) | `patients` (`93`) | `visit` (`56`) | `sanpin` (`50`) | `copilot` (`46`) | `lab` (`37`) | `imaging` (`33` + `~146` raw `<button>`) | `portal` (`30`) | `emr` (`29`) | `finance` (`28`) | `egisz` (`27`) | `leads` (`27`).

---

## §2. Целевая архитектура единого UI Toolkit 2.0 (`apps/web/src/components/ui/`)

### 2.1. Железные инварианты каждого примитива
1. **CSS DAG & Adaptive Fidelity:** стили живут исключительно в `uiPrimitives.css` внутри `@layer components` на семантических токенах (`--paper`, `--paper-soft`, `--paper-strong`, `--ink`, `--ink-2`, `--ink-muted`, `--line`, `--primary` `#0d9488`, `--bad-*`, `--ok-*`, `--warn-*`). `.low-spec-mode` отключает тяжёлые тени/блюр и переводит анимации в `0.001ms`. **Запрещены** `#2dd4bf`, `#1e293b`, `bg-white`, `!important`, глобальный `@media (pointer: coarse)`.
2. **Symmetry & Apple HIG:** на ПК (`>= 769px`) — компактная клиническая плотность (`h-9` контролы, `16px` иконки `strokeWidth={1.75}`); на мобильном/планшете (`max-md:` `<= 768px` или `html.mobile-touch-shell`) — минимум `44×44px` hitbox без раздувания Windows-моноблоков `>= 1024px`, `BottomSheetSurface` с drag handle и `modalBackStack` (`Android` Back).
3. **100% `i18n/l10n` (`I1`) и `ClinicTimezone` Ready:** никаких захардкоженных `"₽"`/`"ru-RU"` там, где прокидывается контекст клиники; `<DenteMoney>` дружит с `formatMinorMoney` (`WorldCurrencyCode`), `<DenteDateInput>` форматирует и парсит строго по `clinicTimezone` (ноль `.toISOString().slice(0, 10)` сдвигов суток!).
4. **Сквозной Голос и Audio Ducking (`MA`):** `<DenteInput voiceContext>` и `<DenteTextarea onVoiceInsert>` используют единый визуал микрофона (`useUnifiedDictation`) и при старте диктовки через `ambientAudioDuckingBus.setMicMuteLock` автоматически глушат фоновую музыку на рабочей станции.
5. **Чистые контракты без `any` / `as` (`8be`):** 0 слепых кастов (в т.ч. убрать `as React.ChangeEvent<HTMLTextAreaElement>` в `DenteTextarea.tsx:73`!), обязательное `prop?: T | undefined;` под `exactOptionalPropertyTypes: true`, обязательный `useId()` во всех `<label htmlFor>`, `aria-describedby` и SVG `#id`.

### 2.2. Каталог примитивов `UI Toolkit 2.0` (существующие + недостающие)

| Категория | Экспорт из `@/components/ui` | Ключевой контракт и назначение | Статус |
|---|---|---|---|
| **Базовые действия и навигация** | `DenteButton`, `DenteDropdownMenu`, `DenteTabs`, `DenteSegmented`, `DenteContextMenu`, `DenteBreadcrumbs` *(опц.)* | 1 Primary `#0d9488` на экран; `DenteTabs` (варианты `underline` / `pills` с горизонтальным скроллом на `390px` и контрастными неактивными табами в Dark Mode); `DenteDropdownMenu` через `createPortal` (и авто-`BottomSheet` на `<=768px` для длинных меню) | `DenteButton`/`Segmented`: есть; `ContextMenu`: доэкспортировать; `DenteTabs`, `DenteDropdownMenu`: **создать в `UK-1`** |
| **Ввод и формы (`Zero-Slip`)** | `DenteFormField`, `DenteInput`, `DenteTextarea`, `DenteMaskedInput`, `DenteSelect`, `DenteCheckbox`, `DenteSwitch`, `DenteRadioGroup`, `DenteDateInput`, `DenteSlider`, `DenteFileDropzone` | Единый `DenteFormField` (`label`, `requiredMark`, `hint`, `error` из `extractApiFieldErrors`, `tooltip`); `DenteCheckbox`/`DenteSwitch`/`DenteRadioGroup` с `max-md:min-h-[44px]` тач-зоной; `DenteDateInput` (`date \| time \| datetime-local`, `clinicTimezone`); `DenteSlider` (`min/max/step/unit`, `valueLabel`, keyboard arrows, `44px` thumb на мобайле для КЛКТ `W/L` и звука); `DenteFileDropzone` (расширения, maxSize, drag-drop, авто-очистка `ObjectURL`) | `Input`/`Textarea`/`Select`: есть (`Textarea` поправить `as`); `MaskedInput`: доэкспортировать; **остальные 7: создать в `UK-1`** |
| **Слои, подтверждения и обратная связь** | `ResponsiveModalSurface`, `DenteDrawer`, `DentePopover`, `DenteTooltip`, `DenteInlineConfirm`, `DenteStatusBanner`, `DenteBadge`, `DenteSkeleton`, `DenteEmptyState` | `Max Modal Depth = 1`: для подтверждений удаления/сброса вместо вложенной модалки использовать **`DenteInlineConfirm`** (на месте или поповере!); `DenteTooltip` строго через `createPortal` (не режется `overflow-hidden`!) | `Modal`/`Drawer`/`Popover`/`Banner`/`Badge`/`Skeleton`/`Empty`: есть; **`DenteTooltip`, `DenteInlineConfirm`: создать в `UK-1`** |
| **Поверхности, данные и полиграфия** | `DenteCard`, `DenteStatTile`, `DenteKeyValueRow`, `CopyableValue`, `DenteMoney`, `DenteVirtualTable`, `DenteVirtualList`, `DenteKanbanBoard`, `charts/*` (`Chart System 2.0`) | `DenteStatTile` и `DenteKeyValueRow` убирают `border-in-border` матрёшку и разнобой KPI-плиток (как в Портале/M7/Финансах); `CopyableValue` экспортируется из корня; таблицы/канбан виртуализированы `<=35` DOM-строк; **`charts/*` 2.0**: объёмные градиентные столбцы, коннекторы Waterfall, чистые подписи значений, живые спарклайны | `Card`/`Money`/`VirtualTable`/`VirtualList`/`Kanban`: есть; `CopyableValue`: доэкспортировать; **`charts/*` доработать + `DenteStatTile`, `DenteKeyValueRow` создать в `UK-1`** |

### 2.3. Chart System 2.0 (`apps/web/src/components/ui/charts/`) — Стандарты премиальных графиков

Прямой визуальный аудит живых скриншотов [`01_pnl_waterfall_pc_light_1440x900.png`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/f9b2-charts/01_pnl_waterfall_pc_light_1440x900.png), [`02_pnl_waterfall_pc_dark_1440x900.png`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/f9b2-charts/02_pnl_waterfall_pc_dark_1440x900.png), [`03_pnl_waterfall_mob_light_390x844.png`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/f9b2-charts/03_pnl_waterfall_mob_light_390x844.png) и [`05_doctor_shift_30d_pc_light_1440x900.png`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/f9b2-charts/05_doctor_shift_30d_pc_light_1440x900.png), а также кода [`DenteRechartsImpl.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/ui/charts/DenteRechartsImpl.tsx), [`DenteWaterfallChart.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/ui/charts/DenteWaterfallChart.tsx), [`DenteSparkline.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/ui/charts/DenteSparkline.tsx) и [`chartsTokens.css`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/ui/charts/chartsTokens.css) вскрыл **6 конкретных причин**, по которым текущие столбцы и тренды выглядят сыро («уёбищные столбики»):
1. **Висящие таблетки на нулевой линии (`DenteRechartsImpl.tsx:570`):** у `DenteComposedPnlChartInner` и `DenteWaterfallChart` даже прижатые к оси `y=0` столбцы (`Выручка`, `Вал. пр.`, `EBITDA`, `Прибыль`) рендерятся со скруглением всех 4 углов `[4, 4, 4, 4]`, из-за чего низ столбца «висит» над базовой осью. **Требование:** заземлённые столбцы строго `[6, 6, 0, 0]` (на `0`), перевёрнутые отрицательные `[0, 0, 6, 6]`, и ТОЛЬКО парящие дельты `wfOffsetKopecks > 0` с `[6, 6, 6, 6]`; единая пропорциональная геометрия баров (`barCategoryGap="22%"`, адаптивный `maxBarSize`: `36` desktop / `24` mobile).
2. **Плоские кислотные прямоугольники без глубины (`DenteBarChartInner` / `DenteComposedPnlChartInner` / `chartsTokens.css`):** в Light и особенно Dark Mode (`#2dd4bf`, `#60a5fa`, `#fb7185`) столбики залиты плоской плашкой без вертикального градиента, мягкого верхнего блика (`stroke` 1px по верхнему контуру или subtle `linearGradient` от `0.95` сверху к `0.76` снизу) и аккуратного hover-подсвечивания. **Требование:** вертикальные SVG `<linearGradient>` с `useId()` (Мандат `8ar`), спокойная клиническая палитра без кислотного неона на тёмной теме, мягкий hover-cursor (`var(--paper-soft)` + highlight активного столбца, с мгновенной деградацией на `.low-spec-mode`).
3. **Нечитаемая пустота Waterfall без мостиков и подписей (`DenteWaterfallChart.tsx`):** столбцы расхода/налога плавают в воздухе без соединительных пунктирных линий-мостиков к следующему шагу и без прямых подписей значений (`LabelList`: `34,4К`, `-12,7К`, `15,5К`) — пользователю приходится гадать высоту «на глаз» по редкой сетке `9K / 18K / 27K / 36K`. **Требование:** добавить чистые компактные `LabelList`-значения (без наложения на мобайле), пунктирные step-bridge коннекторы в `WaterfallChart` (SVG overlay / `ReferenceLine` / кастомный shape) и чёткую нулевую базовую линию.
4. **Мёртвый «L-образный провод» в спарклайнах (`05_doctor_shift_30d_pc_light_1440x900.png`):** когда 28–29 дней из 30 равны `0`, [`DenteSparkline.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/ui/charts/DenteSparkline.tsx) рисует ровную черту по дну и вертикальную стенку на последнем пикселе. **Требование:** добавить базовую ось/пунктир минимума, опциональный режим `variant="bars" | "line"` (мини-столбики для редких смен — как в Stripe!), мягкое свечение/точку на активных пиках и аккуратное отображение при `<= 2` ненулевых точках.
5. **Полировка `DenteChartCard`, `DenteFunnelChart` и `DenteHeatmapGrid`:** в `DenteChartCard` (особенно `390x844`) легенда и KPI не должны разваливаться в 2 неровные строки; добавить `targetZone` (мягкая зелёная полоса нормы `ReferenceArea`, например `65–85%` для загрузки кресел вместо одной тонкой пунктирной линии!), аккуратный `border-radius` ячеек и контраст подписей `XAxis` (без тесного `-25deg` хаоса).
6. **Ликвидация самописных баров вне `components/ui/charts/` (`UK-3`):** остаточные самописные inline-прогресс-бары в `components/leads/FunnelWaterfall*.tsx` и смежных отчётах мигрируются на `<DenteFunnelChart>` / `<DenteBarChart>` в волне `UK-3` (полный запрет «самодельных столбиков» мимо Chart System 2.0!).

---

## §3. Оркестрация с Бэкендом и `@dental/shared` (Сквозной Full-Stack Контур)

UI Toolkit не живёт в вакууме от API и Shared-контрактов — в **`UK-1`** синхронно прошиваются 4 сквозных моста:
1. **Единый мост валидации `Fastify Zod 400 → fieldErrors → DenteFormField` (152-ФЗ Safe!):**
   - **Shared (`packages/shared/src/errors/validationIssues.ts`):** тип `ApiFieldIssue { readonly path: string; readonly code: string; readonly message: string; }` и функция `sanitizeZodIssuesToFieldErrors(error: ZodError)` — берёт ТОЛЬКО имя поля (`issue.path.join(".")`), код и безопасное сообщение **без сырого пользовательского ввода (`received`/`input` не логируется и не отдаётся на случай ПДн!)**.
   - **Backend (`apps/api/src/serverModules/lifecycleHooks.ts:154-160`):** в `app.setErrorHandler` при `isZodValidationError(error)` сохраняем прежний верхнеуровневый контракт `{ error: "ValidationError", message: publicValidationErrorMessage, fieldErrors, issues }` — существующие тесты `400 ValidationError` не ломаются, а UI-формы получают точный маппинг ошибок по полям!
   - **Frontend (`apps/web/src/lib/apiResponseHandler.ts`):** `extractApiFieldErrors(payload)` + `applyApiFieldErrors(err, setFieldErrors)` автоматически раскладывают ошибки прямо в `error` проп `<DenteFormField>` / `<DenteInput>` / `<DenteSelect>` / `<DenteDateInput>`.
2. **Связь с `Horizon-I1` (`@dental/shared/intl`):**
   - `<DenteMoney>` опционально принимает `currencyCode?: WorldCurrencyCode` + `locale` (`formatMinorMoney` при не-RUB, без поломки текущей быстрой рублёвой дорожки `formatKopecksRu`).
   - `<DenteMaskedInput>` валидирует телефоны через `normalizeInternationalPhoneToE164` для международных клиник и сохраняет RU-маски `+7 / ИНН / СНИЛС / ОМС` по умолчанию.
3. **Связь с `Horizon-MA` (`Audio Mic-Lock`) & `ETag /api/catalogs/*`:**
   - `<DenteInput>` / `<DenteTextarea>` в клинических экранах при активации диктовки дергают `setMicMuteLock("dictation", true)` (`useUnifiedDictation`), а `<DenteSelect searchable>` поддерживает асинхронные каталоги прейскуранта/врачей на `useClinicQuery`.
4. **Интеграция в `App` / Витрина без «вакуума»:**
   - Все примитивы проверяются через единый unit + React SSR/DOM тест + реальный Playwright X-Ray (`scripts/tests/uiPrimitivesBrowserXray.test.mjs`) с **4-State PNG** в `docs/proofs/uk1-ui-toolkit/`, смонтированными внутри живого стенда `http://127.0.0.1:5173/` (а не мёртвого HTML без контекста темы/слоёв `styles/index.css`).

---

## §4. Расширение машинных AST-замков (`scripts/lib/ui-purity-rules.mjs` & `ui-purity-baseline.json`)

Чтобы сырые контролы НИКОГДА не росли обратно, в `check:ui-purity` добавляются 6 новых миграционных счётчиков-храповиков (`UI_KIT_MIGRATION_RULE_KEYS`) со стартом ровно от текущего фактического замера (`07.12.2026`, `ratchet` валит рост выше потолка, а команды `UK-2..5` монотонно сжигают их к `0`):
- `raw_input_outside_ui_kit` (`730 → 0`)
- `raw_checkbox_radio_outside_ui_kit` (`275 → 0`)
- `raw_select_outside_ui_kit` (`287 → 0`)
- `raw_textarea_outside_ui_kit` (`198 → 0`)
- `raw_slider_date_file_outside_ui_kit` (`191 → 0`)
- `raw_modal_overlay_outside_ui_kit` (`124 → 0`, по `fixed inset-0` вне `ResponsiveModalSurface` / допустимых fullscreen-слоёв типа `AuthArtBackground` / `DoctorPrivacyShield` по явному allowlist или атрибуту `data-fullscreen-backdrop="true"`).
- Существующие потолки продолжают гореть вниз: `raw_button_outside_ui_kit` (`1 062 → 0`), `inline_style_token_bypass` (`20 → 0`), `clinical_admin_secret_leak` (`41 → 0`).

---

## §5. Оркестрация волн (`UK-1 → UK-5`) в 6-слотовом конвейере (`Disjoint File Scopes`)

| Волна | Скоуп файлов (без коллизий с активными пирами!) | Что делает субагент | Критерий приёмки (DoD) |
|---|---|---|---|
| **`UK-1` (`✅ DONE — Horizon-UIKit-UK1-CorePrimitivesAndBackendBridge`, `07.12.2026`: Core Primitives + Chart System 2.0 + Backend Validation Bridge + AST Ratchet)** | `apps/web/src/components/ui/**`, `packages/shared/src/errors/**`, `apps/api/src/serverModules/lifecycleHooks.ts`, `apps/web/src/lib/apiResponseHandler.ts`, `scripts/lib/ui-purity-rules.mjs`, `scripts/check-ui-purity.mjs`, `scripts/config/ui-purity-baseline.json`, `scripts/tests/uiPrimitivesBrowserXray.test.mjs`, `docs/proofs/uk1-ui-toolkit/*.png` | (1) Реэкспорт `CopyableValue`, `DenteContextMenu`, `DenteMaskedInput`, снос `as` каста в `DenteTextarea.tsx`, мультивалютность `DenteMoney` (`WorldCurrencyCode`); (2) Реализация всех 13 недостающих примитивов (`DenteCheckbox`, `DenteSwitch`, `DenteRadioGroup`, `DenteTabs`, `DenteTooltip`, `DenteDropdownMenu`, `DenteSlider`, `DenteDateInput`, `DenteFileDropzone`, `DenteFormField`, `DenteInlineConfirm`, `DenteStatTile`, `DenteKeyValueRow`); (3) **Chart System 2.0 (`ui/charts/**`):** градиентные объёмные бары с правильными радиусами (`[6,6,0,0]`/`[0,0,6,6]` vs `[6,6,6,6]`), `LabelList`, step-bridge коннекторы Waterfall, `ReferenceArea` целевой зоны `Норма 65–85%`, `DenteSparkline` mini-bars & baseline для разреженных дней, гармоничные Dark/Light токены `chartsTokens.css`; (4) Мост `ZodError -> sanitized fieldErrors` (`packages/shared/src/errors/validationIssues.ts` + `lifecycleHooks.ts` + `apiResponseHandler.ts`); (5) 6 новых AST-правил в `check:ui-purity` (`raw_input`: `728`, `raw_checkbox_radio`: `275`, `raw_select`: `287`, `raw_textarea`: `198`, `raw_slider_date_file`: `191`, `raw_modal_overlay`: `121`; `raw_button`: `1062 -> 1058`) + Playwright X-Ray + 8 PNG | ✅ `shared` build/tsc `0`, `api tsc` `0`, `46/46` shared+api PASS, `18/18` web + `4/4` f11c + `8/8` ui-purity PASS, `check:{ui-purity,buttons,css-tokens,ratchet --no-tighten,encoding,dynamic-imports,fetch-response}` PASS, **Double Blind Critic (`7c12a992` + L2 `d0504f47`) = 8/8 PNG ACCEPT** |
| **`UK-2` (`Hot Core & Clinical + Schedule Raw Buttons`)** | `components/{visit,emr,patients,schedule,copilot}/**` *(после сдачи `a98dd0f3` и `541739a0`)* | Перевод `schedule` (`422` `<button>`, `39` `<select>`, `17` `<date>`, `14` `fixed inset-0`), `patients` (`93` форм + `15` `admin_secret`), `visit` (`56`), `emr` (`29`), `copilot` (`46`) на `DenteInput`/`DenteSelect`/`DenteTextarea` (с диктовкой!)/`DenteDateInput`/`DenteCheckbox`/`ResponsiveModalSurface` | Падение `raw_button` `1062 -> <550`, `clinical_admin_secret_leak -> <20`, `raw_select/date/textarea` в этих доменах `= 0`, 4-State PNG `ACCEPT` |
| **`UK-3` (`Settings, Finance, Leads, Lab & SanPin`)** | `components/{settings,finance,leads,lab,sanpin}/**` *(после сдачи `f79b8301`)* | Консолидация всех `settings` (`280`), `finance`, `leads` (вкл. снос самодельных прогресс-баров `FunnelWaterfall*.tsx` на `<DenteFunnelChart>` / `<DenteBarChart>`), `lab`, `sanpin` контролов на `DenteCheckbox`/`DenteSwitch`/`DenteTabs`/`DenteSlider`/`DenteFileDropzone`/`DenteFormField` + снос остатка `inline_style_token_bypass` | 0 сырых `<input>`/`<select>`/`<textarea>`/`checkbox` в этих папках, 0 самодельных столбиков мимо `Chart System 2.0`, 4-State PNG `ACCEPT` |
| **`UK-4` (`Documents, Radiology W/L Sliders, Imaging & Specialty`)** | `components/{documents,radiology,imaging,diagnostics,emergency,anesthesia}/**` *(после сдачи `6c6c085b`)* | Перевод `451` контрола в `documents/`, `39` W/L слайдеров + `22` модалок в `radiology/`, `146` кнопок в `imaging/`, `72` в `diagnostics/`, `38` в `emergency/`, `37` в `anesthesia/` на `DenteSlider`/`DenteTabs`/`DenteDropdownMenu`/`ResponsiveModalSurface` | `raw_button_outside_ui_kit -> 0` в этих доменах, `raw_slider_outside_ui_kit -> 0`, 4-State PNG `ACCEPT` |
| **`UK-5` (`Portal, Long Tail & Zero-Debt Lock`)** | `components/portal/**` *(после `V3-F10C`)* + хвосты `AppBootState.tsx`, `bootErrorBoundary.tsx`, `Omnibar.tsx`, `CommunicationsView.tsx`, `scripts/config/ui-purity-baseline.json` | Дожиг последних сырых элементов во всём `apps/web/src/`, перенос `clinical_admin_secret_leak -> 0`, `inline_style_token_bypass -> 0`, перевод **всех** UI Kit правил в `ui-purity-baseline.json` на жёсткий `0` | **`npm run check:ui-purity` без `--ratchet` = Exit Code `0` (все правила = `0`!)**, `check:ui-xray --all` PASS, `web tsc = 0` |

---

## §6. Чеклист анти-граблей для волны UI Toolkit
1. **НЕ заменять `<input type="hidden">` или специализированный `<canvas>`/`WebGL` на `DenteInput`:** AST-инспектор в `ui-purity-rules.mjs` обязан игнорировать `type="hidden"` и тесты, проверяя только реальные пользовательские контролы.
2. **НЕ ломать `ResponsiveModalSurface` внутри оверлеев фонов:** `AuthArtBackground`, `DoctorPrivacyShield`, полноэкранный DICOM 3D viewer и `GlobalToast` помечаются корректно и не падают ложным срабатыванием `raw_modal_overlay_outside_ui_kit`.
3. **Никакого `1 клик`, `#2dd4bf`, `043/у` или «вакуумных» витрин в самих примитивах:** все встроенные aria-label/placeholder («Очистить поле», «Выберите дату», «Перетащите файл») строго на чистом клиническом русском и с поддержкой проброса `labels` / `i18n`!
4. **Не плодить вторые `Button2` / `SelectV2`:** расширяем и доукомплектовываем ТОЛЬКО `@/components/ui` (`apps/web/src/components/ui/`), а старые дубли внутри доменов (вроде локальных `*Modal.tsx` или `*Tabs.tsx`) сносим через `git rm` по 2FP!
