# 08U — Премиальные UI-примитивы (`W83`) и Интерактивная система графиков DENTE Chart System 2.0 (`W84`)

> **Статус:** Канонический дизайн- и инженерный стандарт (`2026-12-23`, **перепроверен `2026-12-31`, `HEAD = 7d9972d529`, `DocsSync-Wave43`**).
> - **Сверка по живому коду `Wave43`:** декомпозиция `DenteRechartsImpl.tsx` **уже выполнена (`38L`)** — в `apps/web/src/components/ui/charts/` вынесены `DenteAreaChartImpl.tsx`, `DenteBarChartImpl.tsx`, `DenteComposedPnlChartImpl.tsx`, `DenteDonutChartImpl.tsx`, `DenteChartCard.tsx`, `DenteLazyRecharts.tsx`, `rechartsShared.tsx` и др.; примитивы **`DenteRingGauge.tsx` (`187L`)** и **`DenteProgressBar.tsx` (`138L`)** также созданы и используются в `analytics/`, `finance/pnl/`, `marketing/`, `radiology/`, `settings/`, `shift/`, `network-hq/`. В **`B429` (`8794e7c7ea`)** сняты `LTV`/`?? 0` в `AnalyticsForecastLtvSubtab.tsx` и добавлено раскрытие `>6` строк в `PnlMobileCards.tsx`. *(Прежний срез `max-md:` `445/2276` от `2026-12-30` в `Wave43` целиком не пересчитывался.)*
> - **Актуализация `2026-12-30` (`max-md:`):** живой скан `apps/web/src` = **`445` ф. / `2 276` хитов** non-test (**`516` ф. / `2 428` хитов** вкл. тесты; динамика: `2026-12-27` `419/2069` → `2026-12-29` Wave 5 `428/2147` → `2026-12-30` `445/2276`).
> - **Актуализация `2026-12-27`:** **`00a6a84584`** (`Guard-Hardener V20`, `--iron-gate 5→8`, вскрыты **`28` коллизий** unlayered `display:* vs hidden` и исторический срез **`max-md:` = `419` файлов / `2069` хитов**; Tailwind v4 `rtl:` требует отдельный `rotate`/`scale`, не `transform: scaleX(-1)`). **`3592eedcd2`**: тема в `7` локалях, `.dente-rtl-mirror-icon`, BiDi `09:00–09:35`. **`00f41f7d16`**: `PnlExpensesJournal` (`44px`, `formatDateRu`) + `BankStatements` (`CP1251`). Slot #6: `ClinicChairShiftBar`/`PerDayHours` переведены с native `type="time"` на 24h `<DenteSelect>`, `ClinicChairQuickCreateBar` без `primary` на тогглах (`flex-wrap gap-2`), `SettingsClinicChairsSection` через `countLabel`.
> **Связанные SSOT:** [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) | [`08_RELEASE_MASTERPLAN_42_WAVES.md`](./08_RELEASE_MASTERPLAN_42_WAVES.md) | [`08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`](./08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md) | [`UI_STANDARDS.md`](../../UI_STANDARDS.md) | [`MOBILE_DESIGN_APPLE_HIG.md`](../../MOBILE_DESIGN_APPLE_HIG.md).

---

## 1. Аудит UI-примитивов `apps/web/src/components/ui/` (где сильные, где слабые)

### 1.1. Сильные эталонные примитивы (беречь, не ломать контракты!)
- `ResponsiveModalSurface.tsx` — портал, focus-trap, Escape-LIFO, swipe-dismiss, 1 `[X]` 44px mobile.
- `DenteButton.tsx` — иерархия Primary/Secondary/Ghost/Destructive, 44px mobile, `aria-busy`, 0 градиентов.
- `DenteDrawer.tsx`, `DenteVirtualList.tsx`, `DenteVirtualTable.tsx`, `DenteMoney.tsx`, `DenteHiddenFileInput.tsx`.

### 1.2. Примитивы, которые сейчас слишком простые / требуют прокачки до топ-уровня (`W83`)
| Примитив | Что слабо сейчас | Как довести до премиального уровня (без блоата и 0 `any`) |
|---|---|---|
| **`DenteStatTile.tsx`** | Голая цифра + мелкий бейдж дельты; нет тренда, нет прогресса плана, нет объяснения метрики | Добавить опциональные слоты: `sparklineValues` (встроенный интерактивный `DenteSparkline`), `progressPct` + `progressLabel` (аккуратная полоса выполнения плана/загрузки), `formulaHint` (тултип-объяснение расчёта), `accentTone`, `loading` скелет. Сохранить 100% обратную совместимость! |
| **`DenteRingGauge.tsx`** *(новый примитив)* | Нет лёгкого радиального индикатора для % загрузки кресел, выполнения плана врача, конверсии | Чистый inline SVG (`< 3 КБ`, `useId()`, CSS-токены `var(--primary)`/`var(--chart-*)`, центр `font-mono tabular-nums`, опциональный коридор нормы и анимированный `stroke-dashoffset`, мгновенный в `.low-spec-mode`) |
| **`DenteCard.tsx`** | Простая рамка без чёткой тактильной иерархии для аналитических/клинических секций | Аккуратная поверхность `var(--paper)` + тонкий `header` с `icon`/`actions`/`badge`, subtle elevation при `interactive`, 0 двойных рамок («бордер в бордере») и 0 `#1e293b` |
| **`DenteBadge.tsx`** | Плоские теги без живого статус-индикатора | Поддержка аккуратной `dot` точки статуса (`online`/`warning`/`danger`/`primary`), чёткий контраст >=4.5:1 в Light & Dark |
| **`DenteTooltip.tsx`** | Проверить выход за края экрана, задержку, клавиатурный фокус и `.low-spec-mode` | Мягкая тень `var(--chart-tooltip-shadow)`, защита от клиппинга у края viewport, поддержка `focus-visible` |
| **`DenteEmptyState.tsx`** | Проверить визуальную выразительность и 1 понятное действие | Иллюстрация на CSS-токенах + живой русский по `dente-editorial-copy` + 1 кнопка целевого действия |
| **`DenteProgressBar.tsx`** *(или расширение в `ui/`)* | Разрозненные самодельные `div style={{ width: ... }}` полосы прогресса по экранам | Единый примитив с `targetMarkerPct` (отметка нормы/плана), тонами (`primary`/`positive`/`warning`/`negative`), `tabular-nums` и `aria-valuenow` |

*(Стоп-зона на время текущей волны: `DenteSegmented.tsx` занят параллельным слотом — не конфликтовать с ним!)*

---

## 2. Интерактивная система графиков DENTE Chart System 2.0 (`W84`)

### 2.1. Инженерные и визуальные инварианты
1. **`0 КБ` в cold-start бандле:** `Recharts` остаётся строго за `DenteLazyRecharts.tsx` (`React.lazy`); лёгкие inline SVG-примитивы (`DenteSparkline`, `DenteRingGauge`, `DenteProportionBar`, `DenteHeatmapGrid`, `DenteFunnelChart`) весят единицы КБ и работают за `< 1 мс`.
2. **Декомпозиция монолита `DenteRechartsImpl.tsx` (`1335` строк -> модули `250–450` строк):** разбить на чистые модули (`rechartsMath.ts`, `DenteAreaChartImpl.tsx`, `DenteBarChartImpl.tsx`, `DenteComposedPnlChartImpl.tsx`, `DenteDonutChartImpl.tsx`) с сохранением 100% публичных экспортов из `ui/charts/index.ts` и `DenteLazyRecharts.tsx`!
3. **100% честные деньги и данные (`8bi`, `8bm`):** все суммы строго в `*Kopecks` (`formatKopecksToRub`/`formatAxisKopecks`), 0 фейковых цифр и 0 `284 500 ₽` — при пустых данных показывается честный `DenteEmptyState`.
4. **4 ГБ ОЗУ + `.low-spec-mode`:** на нормальном ПК — плавная анимация (300–450 мс), hover-свечение активной точки/столбца, glass-тултип `backdrop-filter: blur(10px)`; на `.low-spec-mode` и `prefers-reduced-motion` — `isAnimationActive={false}` и плотная поверхность без GPU-blur!
5. **Светлая и Тёмная темы + Мобилка `390x844`:** только семантические токены `--chart-*` и `var(--paper/line/ink)`, 0 `#1e293b` гробов, 0 горизонтального скролла, Touch Scrubber на мобиле (проводишь пальцем по графику → в шапке карточки мгновенно обновляется дата и точная сумма!).

### 2.2. Какие интерактивные фичи обязаны появиться в `DenteChart System 2.0`
1. **`DenteChartCard` 2.0 (обёртка всех графиков):**
   - **Переключатель вида «График | Таблица» (`tableRows` / `showDataViewToggle`):** руководитель или бухгалтер может в 1 клик переключить любой график в компактную табличку точных цифр (и обратно!), не теряя контекст.
   - **Информативная сводка `summaryStats` под/над графиком:** автоматическая (или переданная) строка `Мин · Среднее · Макс · Итого` в `font-mono tabular-nums`, плюс кнопка **сброса фильтра/диапазона** при активном brush-выделении.
   - **Интерактивная легенда с hover-подсветкой серии:** наведение на элемент легенды приглушает остальные серии (`opacity: 0.28`), клик — включает/выключает серию (с сохранением минимум 1 видимой либо честным пустым состоянием).
   - **Опциональный экспорт CSV** (чистый клиентский экспорт отображаемых точек графика с защитой от CSV Formula Injection!).
2. **`DenteAreaChart` & `DenteComposedPnlChart` 2.0:**
   - **Насыщенный вертикальный градиент + чёткий активный маркер (activeDot с двойным кольцом)** + мягкий вертикальный crosshair-курсор.
   - **Опциональное сравнение с предыдущим периодом (`comparisonSeries` / пунктирная кривая):** в тултипе автоматически показывается **текущее значение, прошлое значение и дельта `+14.2%` / `-5.1%`** с цветом тона (`--chart-positive` / `--chart-negative`).
   - **Интерактивный клик по точке (`onPointClick`)** для drill-down в день/смену/документы!
   - **Референтная линия цели/среднего (`targetValue` / `showAverageLine`)** с аккуратной подписью-пилюлей прямо на оси.
3. **`DenteDonutChart` 2.0 (живая интерактивная диаграмма структуры):**
   - **Hover & Click по секторам (`onSliceClick`, `activeKey`):** активный сектор мягко выдвигается наружу (`outerRadius + 5px`), остальные чуть приглушаются, а **центр кольца мгновенно переключается** на название, точную сумму (`DenteMoney`) и долю `%` наведённого сектора (при уводе мыши возвращается к «Итого»!).
   - **Боковая/нижняя интерактивная легенда-список** с цветным маркером, суммой и долей `%`, синхронизированная с hover по кольцу (наводишь на строку в списке → подсвечивается сектор в кольце и наоборот!).
4. **`DenteBarChart` 2.0:**
   - Интерактивный hover-подсвет активного столбца (остальные мягко приглушаются), клик-drilldown (`onBarClick`), коридор клинической нормы (`targetPreset`: загрузка кресел 65–85% и др.) с понятным бейджем «Ниже нормы / В норме / Перегрузка» прямо в тултипе!
5. **`DenteSparkline` 2.0 (интерактивный мини-график):**
   - Опциональный `interactive?: boolean` (вкл. по умолчанию при передаче `points` с `label` + `value`): наведение мыши или фокус на точку/столбец подсвечивает активную точку, вертикальный волосок-курсор и отдаёт компактную всплывающую подпись (или `onHoverPoint` колбэк для заголовка `DenteStatTile` — как на Apple Stocks / Stripe!).
   - Опциональная `referenceValue` (пунктирная линия нормы/среднего).
6. **`DenteFunnelChart` & `DenteHeatmapGrid` & `DenteWaterfallChart`:**
   - В `DenteFunnelChart` — конверсия шаг-к-шагу (`→ 68%`) и общая конверсия + hover-подсвет потерь («Отвалилось N пациентов на сумму X ₽») + клик-drilldown по этапу!
   - В `DenteHeatmapGrid` — чёткий hover-тултип с точным часом/днём, загрузкой `%` и количеством записей, клавиатурная навигация.

---

## 3. Где в программе врачи и руководитель сразу увидят новые графики (сквозная проводка, 0 вакуума!)
1. **Руководитель — `ExecutiveDashboard.tsx` + `ExecutiveFinancialSummary.tsx` + `ExecutiveAnalyticsChartsSection.tsx`:**
   - Прокачанные `DenteStatTile` со встроенными интерактивными спарклайнами и выполнением плана.
   - `DenteChartCard` с переключением «График | Таблица», сводкой `Мин / Среднее / Макс`, интерактивной легендой.
   - Живой `DenteDonutChart` (структура выручки/оплат по каналам или специализациям с динамическим центром при hover и синхронной легендой!).
2. **Врач — `DoctorShiftEarningsCard.tsx` + `DoctorPayrollReport.tsx` (строго с соблюдением RBAC `8n`!):**
   - Врач видит свою личную динамику выработки за 30 дней с интерактивным спарклайном/областью (hover по дням → дата и сумма) и `DenteRingGauge` выполнения личной загрузки/плана (в `solo_doctor` — полная своя касса/динамика; у наёмного врача — строго личная выработка без чужой кассы и P&L клиники!).
3. **Загрузка кресел и Воронка — `ChairOccupancyReport.tsx` + `CuratorConversionFunnel.tsx` + `FunnelWaterfallSection.tsx`:**
   - Коридор нормы + `DenteRingGauge` средней загрузки + интерактивная воронка с потерями на каждом шаге.

---

## 4. Критерии приёмки `08U`
- `DenteRechartsImpl.tsx` декомпозирован на модули `<= 500` строк при 100% сохранении экспортов (`check:dynamic-imports = 0`, cold-start бандл не вырос!).
- Поведенческие тесты (`uiPrimitivesInquisition.test.tsx`, `denteChartsSystem.test.tsx`, `f9bAnalyticsCharts.test.tsx`, `doctorShiftRoleSeparation.test.tsx` + новые тесты на `DenteRingGauge`, `DenteStatTile` со спарклайном, `DenteDonutChart` hover-центр, `DenteChartCard` График|Таблица + CSV-защита, `DenteSparkline` interactive) — **100% PASS**.
- `tsc = 0`, `quality-ratchet --no-tighten = PASS`, `check:buttons = PASS`, `check:ui-purity = PASS`, `check:copy-slop = 0`, `check:encoding = PASS`.
- Обязательная **4-State PNG приёмка (`1440x900` & `390x844` Light/Dark)** через независимую Визуальную Комиссию L1!
