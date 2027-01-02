# TOM 08Q — МАСТЕР-ПЛАН ЛИКВИДАЦИИ CSS-ЗООПАРКА (1,260 CSS → ЕДИНАЯ СИСТЕМА UI-ПРИМИТИВОВ `Dente*`) ДЛЯ ВОЛНЫ ГЕЛИЕВ / ГИДРОГЕНОВ

> **Срез `2027-01-02` (`HEAD = 3d9be9f536`, `DocsSync-Wave60` — `B533` `744d09dfa4` ✅, `B614` `3ba091e019` ✅, `B617` `9f8685d622` ✅ + `waveE2_r1 REJECT 7.26`):**
> - **✅ В `HEAD = 3d9be9f536`:** **`B533` (`744d09dfa4`)** — корневой фикс `hardwareStyles/hardwareLightingSuppression.css` & `hardwareShadowSuppression.css` (разделение подавления `box-shadow` от `1px` контуров без `!important`!); **`B614` (`3ba091e019`, `24` ф.)** — однострочные табы `#communications` (`mobileMessengerRoot.css` `<=96-104px`), дедуп CTA `#shift`, мобильный аккордеон `RoleOnboardingPanel`; **`B617` (`9f8685d622`)** — `DenteSegmented.tsx` + neutral `shiftMobileTabRental`.
> - **🔴 Открыто (`CSS @layer` + `waveE2_r1`):** **`mobile-shift.css`** и **`shift-dashboard.css`** — **`0` `@layer`**; `FUNNEL_MODAL_OVERLAY_STYLE` (`B615`); `waveE2_r1` (`REJECT 7.26 | Copy 8.33 | 0/5/11`: `#odontogram` `5` этажей `~310px`, `#photo-protocol` `HEADER_STACK_OVERFLOW 268px`, `#analytics` `4` этажа `~215px` + `font-mono` `0`, `#patient-card` контраст инпутов); `copilotSSOTSuite.test.tsx:101` (`h-1.5` vs `h-1`).
>
> **Срез `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B437` `60bf0c3d8e` ✅ code, `B427` `ef99f17313` ✅ [в части `patients/` `md:44px`] + `Audit13`/`16`/`19`/`20`/`21`/`22`/`23`):**
> - **✅ `60bf0c3d8e` (`B437`, `34` ф., `12/12 mut`, `21/21` `ui-purity regressions=0`):** VU meter в `CopilotVoiceStenographer.tsx:481` переведён на `<DenteButton variant="ghost">` (ожидает `4-State PNG` для `8` UI-файлов); **`ef99f17313` (`B427`):** `8` файлов `patients/` `sm: → md:44px`.
> - **🔴 Открыто из `Audit13/16/19/20/21/22/23`:** `payments.css:65-77` (`42px`/`repeat(5)`), `styles/index.css` unlayered, `max-[769px]:`, `sm:` vs `md:` (`640–767px`), `agendaDayStrip.css` (`118px`), модалки `>88dvh`/`vh`, `DentalLabBleachGrid`, `RetroactiveBatchTable` (кнопка пакетного подтверждения, `B417`), Copilot `<44px` (`Audit19`), `ChairsideHUDCapsule`/`Footer:11` (`Audit13-RO`). `[ПРОВЕРЕНО: ЧИСТО]`: `0` global `pointer:coarse`, `0` `z-[999+]`, `5` `:root[data-theme="..."]` `(0,2,0)`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30`):*
> - **7-токенные status-фолбэки (`B289 a402589d44`, `27` компонентов/страниц, `50` фолбэков):** `var(--(?:warn-border|bad-border|bad-line|bad-soft|rust-soft|warning-soft|danger-soft),)` в `apps/web/src` non-test → **`0/0`**!
> - **Глобальные `styles/` `--danger`/`--warn-line` (`B292 10bb5f43f8` + `B286`):** `apps/web/src/styles/` `var(--(?:warn-line|danger),)` → **`0/0`** (закрыты `migration-autopilot.css`, `onboardingStepDoctor.css`).
> - **Живые CSS-остатки (`2026-12-30`):** `web_4tok_fallbacks` (`var(--(?:warn-line|danger|warning|rust),)` non-test) = **`72f/113h`**; `web_broad_status_fallbacks` = **`26f/33h`**; `web_rgba_30_41_59` = **`5f/5h`** (все `5` в `odontogram/gate0/*`); `01-tokens.css:725` (`:root[data-theme="contrast"]`: `--bad-line: var(--bad-fg)` `#7f1d1d` vs `--bad-bg: #fecaca` на `:723` — сверить с `B301`); `emrDiagnosisAndBlack.css:6-21` (сырые hex `#059669/#dc2626/#0284c7`), `CopilotVoiceStenographer.css`, `copilotStudio.css`, `emrStyles/{emrLayoutAndHeader,emrMobileSheet,emrSomaticNormQuickBar,emrTreatmentProtocol}.css`, `#0f151b` (`14f/25h` в `imaging/`+`radiology/`).
>
> *Предыдущая синхронизация шапки `2026-12-29` (`HEAD = 7cbdac8ec5`):*
> - **Dark Harmony (`b27bdd69a3`):** в `apps/web/src/styles/modules/dark-theme-harmony.css` расширено покрытие **`6×19=114`** селекторов для всех тёмных тем (`dark`/`night`/`oled`/`ocean`/`emerald`/`cyber_xray`).
> - **Контраст и fallback hex (`Batch18` в работе):** `apps/web/src/styles/layers/01-tokens.css:911-945` (`emerald`: `--teal-dark/--teal-2: #10b981` `3.83:1` на `#064e3b`, `--primary: #047857` `2.24:1` на `#022013` / `5.48:1` с `#fff`, в очереди `Batch18` отмечен `3.49:1` — сверить точный селектор); `apps/web/src/styles/checkoutStyles/checkoutFiscalFeedback.css:31` (`var(--surface-alt, #1e293b)`); `apps/web/src/styles/modules/list-redesign.css:233,392` (`var(--surface-alt, #f8fafc)`).
> - **Высота модалок `max-h-[88dvh]`:** закрыты `FamilyWallet`/`Dsd`/`Document` (`927d367dc3`), остаток (`botStudioModal.css:25` `94vh`, `8` `92vh`, `15` `90vh`) добивается в **`Batch14`**.
> - **Печать `InboundWaybillModal`:** переведена на канонический **`DentePrintEngine`** (`a282aa4895`).
> **Предыдущая синхронизация `2026-12-27` (`HEAD = 63b015aa4e`):** актуальные CSS/UI хвосты — `max-[768px]:` trap (`3` прод + `2` теста), `rtl:`-вариант отсутствует (`0` живых остатков → `.dente-rtl-mirror-icon`), противоречие `font-mono` vs `checkoutLayout.css:103-108` (`web_font_mono_money_slashed_zero=206/95`), `topbar.css:110-114` (`<=1480px`), неслойный CSS vs `hidden sm:flex` (прецедент `staffProfile.css:413` очищен в R3 `08522747`); `3596fc8f44` закрыл `tablet768-plans-brandbar` R5 (`ACCEPT 9.6/10`).
> **Статус:** ГОТОВ К ЗАПУСКУ РОЯ (Helium / Hydrogen Execution Blueprint)  
> **Дата среза:** 2026-12-21 | **Автор:** L1 Architecture (Neon High)  
> **Зачем этот том:** По фактическому замеру на диске в `apps/web/src` лежит **1,260 CSS-файлов** (`761` в `components/`, `472` в `styles/`, `21` в `pages/`, `6` в корне/`features`/`i18n`/`pwa`), которые конфликтуют и перебивают **34 уже готовых UI-примитива** в `apps/web/src/components/ui/Dente*.tsx`. Из-за этого на живых PNG (`round_104` / `round_105`) вылезают:
> - «коробочный забор рамок» (`NESTED_BORDER_SOUP`, 4–7 вложенных рамок в `001 ShiftView`, `009 ImagingView`),
> - разнобой высот кнопок (`32px`/`35px`/`48px` вместо строгих `36px` ПК / `44px` Mobile),
> - неслойные `!important` (`4,687` шт. по `check:ui-purity`!) и глобальные `responsive-860.css` (`601L`) / `responsive-560.css` (`504L`) / `contrast-fixes.css` (`578L`), перебивающие Tailwind и токены,
> - 2 конкурирующих Primary CTA (`header.topbar` `+ Запись` 32px vs экранный Hero CTA 36px),
> - 3 верхних полосы на `390x844` (`topChromeHeightPx = 155..275px` вместо `<= 104px`) и коллизии с нижним таб-баром.

---

## 0. ЖЕЛЕЗНЫЕ ПРАВИЛА ДЛЯ КАЖДОГО ГЕЛИЯ / ГИДРОГЕНА (ЧИТАТЬ ДО КОДА)

1. **Единый источник правды (UI Kit SSOT):** `apps/web/src/components/ui/` — **34 базовых примитива** + 8 графиков (`charts/Dente*`) + 6-слойный CSS DAG (`apps/web/src/styles/index.css` → `01-tokens.css` .. `06-print-a4.css`).
2. **Строгий запрет новых `.css`-файлов:** ни один агент этой волны НЕ создаёт новые `.css`-файлы (исключение: удаление/слияние). Цель волны — **снижать** число CSS-файлов и `css_important` (`4,687 → < 1,500` на 1-м проходе, `→ 0` к финалу).
3. **Закон одного хозяина поверхности (Zero Border Soup):**
   - Максимум **2 уровня границ** от рабочей области до элемента управления (`workspace → card → control`).
   - Внутренние секции внутри `DenteCard` разделяются **воздухом (`space-y-4` / `gap-4`) или тонким `1px` `divide-y divide-[var(--line-subtle)]`**, а НЕ вложенной карточкой в карточку!
   - **0px для нулевых KPI и пустых графиков:** если данных за 30 дней нет или задач `0` — секция не рисует пустую рамку с пунктиром `---------` (`return null` или 1 компактная строка без рамки).
4. **Абсолютная иерархия кнопок и хрома (8 осей DENTE):**
   - В глобальном `header.topbar` кнопка `+ Запись` — **НИКОГДА не жирный Primary CTA** поверх экранов со своим Primary CTA! В топбаре — спокойный **Secondary / Soft-Accent** (`h-9`, `36px`, НЕ `32px`!), чтобы на каждом экране (`001`, `002`, `003`, `004`, `006`, `009`) был **строго 1 Primary CTA** (`primaryCtaCount === 1`, `#0d9488`, `text-white`, `h-9` ПК / `min-h-[44px]` моб.).
   - На `<= 768px` (`390x844`): при входе в полноэкранный клинический режим (`004 VisitView` Chairside, `009` Darkroom) **глобальный `header.topbar` физически скрыт (1 строка на шапку + 1 строка на шаги → `topChromeHeightPx <= 104px`)**, а контент всегда имеет `padding-bottom: calc(var(--mobile-bottom-nav-h) + var(--sticky-cta-h) + env(safe-area-inset-bottom) + 16px)` с непрозрачной подложкой под sticky CTA (`overlappingControlsCount === 0`!).
5. **Обязательная приёмка каждой карточки:**
   - Ни одна карточка не закрывается без: `npm run check:buttons` (0), `npm run check:copy-slop` (0), `npm run check:ui-purity -- --ratchet --no-tighten --files <файлы>` (строго снижение `css_important` / `0` нарушений!), `npm run check:dynamic-imports` (0), `tsc -p apps/web/tsconfig.json --noEmit` (**0 ошибок**!), unit/`renderToStaticMarkup` тестов + **4-State PNG (`1440x900` + `390x844` Light/Dark) + слепой `flash`-критик = `PASS`**.

---

## 1. ФАЗА 1 (ФУНДАМЕНТ — СТРОГО 1 СЛОТ ПЕРВЫМ, ПОТОМ ПАРАЛЛЕЛЬНО ФАЗА 2)

### Карточка `Q-01` — Зачистка глобального CSS-фундамента, Топбара, Примитивов и Мобильной оболочки (`Foundation Surgeon`)
- **Цель:** Вырвать 5 глобальных CSS-паразитов, которые ломают ВСЕ 70 экранов сразу, и откалибровать `Dente*` примитивы до стандарта Linear / Apple HIG / Oraxis.
- **Точные файлы (Disjoint):**
  1. `apps/web/src/styles/layers/01-tokens.css` (`1,104L`) — свести токены радиусов (`--radius-sm: 6px`, `--radius-md: 8px`, `--radius-lg: 12px`, `--radius-xl: 16px`), поверхностей (`--canvas`, `--paper`, `--paper-soft`, `--paper-elevated`), тонких границ (`--line`, `--line-subtle`), теней (мягкий 2-слойный shadow без «грязного» drop-shadow) и типографической шкалы (`12/13/14/16/20/24px` — запрет `10px` микрошрифтов на интерактивных кнопках!).
  2. `apps/web/src/styles/modules/components/button-primitives.css` (`659L`) + `apps/web/src/styles/canonicalButtons.css` + `apps/web/src/components/ui/DenteButton.tsx` — ликвидировать двойной слой button CSS (оставить 1 SSOT `@layer components`), гарантировать точные высоты `h-9` (`36px` с `box-sizing: border-box` в Light и Dark!), `h-8` (`32px` compact), `min-h-[44px]` строго внутри `@media (max-width: 768px)` / `html.mobile-touch-shell`.
  3. `apps/web/src/styles/contrast-fixes.css` (`578L`) — провести 2FP-ревизию: перенести живые контрастные токены в `01-tokens.css`, удалить мёртвые `!important`-костыли (цель: сжечь `-200..400` `css_important` за 1 карточку!).
  4. `apps/web/src/styles/modules/responsive-860.css` (`601L`) + `apps/web/src/styles/modules/responsive-560.css` (`504L`) — починить сокрытие глобального `header.topbar` на мобильном Chairside `004 VisitView` (не `.workspace.view-visit > .topbar`, а реальный флаг `hideGlobalTopBar` в `AppShell`/`WorkspaceTopBar` -> `topChromeHeightPx: 155 → <= 98px`!), убрать дубли и конфликты с мобильным таб-баром.
  5. `apps/web/src/workspaceShellModules/WorkspaceTopBar.tsx` + `topBarModules/*` — перевести глобальную кнопку `+ Запись` в топбаре из `Primary` (`h=32`) в чистый **Secondary / Soft-Accent (`h-9`, `36px`)**, чтобы устранить глобальный баг `primaryCtaCount: 2` на всех экранах!
  6. `apps/web/src/components/ui/{DenteCard,DenteStatTile,DenteEmptyState,DenteStatusBanner,DenteSegmented,DenteBadge}.tsx` + `uiPrimitives.css` (`504L`) — довести 6 главных примитивов до единого «дорогого» языка: спокойный `1px` бордер `var(--line)`, правильный внутренний ритм (`p-4` / `p-5`, `gap-3`), вариант `DenteCard variant="flat" | "elevated" | "subtle"` (против `NESTED_BORDER_SOUP`), и `DenteEmptyState` с единой композицией (иконка + 1 строка смысла + 1 целевая кнопка).
- **Критерий приёмки `Q-01`:** `primaryCtaCount === 1` на `001`/`002`/`003`/`004`/`006`, `004` Mobile `topChromeHeightPx <= 104px`, `css_important` снижен минимум на `-300`, `tsc = 0`, `check:buttons = 0`, `check:ui-purity` PASS.

---

## 2. ФАЗА 2 (6 ПАРАЛЛЕЛЬНЫХ DISJOINT-СЛОТОВ ГЕЛИЕВ / ГИДРОГЕНОВ — ПОСЛЕ `Q-01`)

Каждый слот владеет **строго своей папкой** (0 пересечений!), сносит legacy CSS-мусор в своём домене, переводит экран на 34 примитива `Dente*` и закрывает 100% замечаний слепых `flash`-критиков!

### Слот 1 — `Q-02`: `001 ShiftView` (Кокпит смены — полный снос «7 рамок с 0 ₽» по вердикту `round_105`)
- **Зона:** `apps/web/src/ShiftView.tsx`, `apps/web/src/shiftViewModules/**`, `apps/web/src/components/shift/**`, `apps/web/src/styles/doctorShiftRoster.css`.
- **Что перестроить с нуля по First Principles (реальные баги критика `round_105`):**
  1. **Убить дубль 7 рамок с нулями на ПК:** оставить ОДНУ компактную KPI-строку (без рамок внутри рамок!) наверху ИЛИ в правой колонке — убрать 100% дублирование «Пациенты / Оказано услуг / Начислено».
  2. **Снести мёртвую коробку графика `Динамика дохода за 30 дней` при `0 ₽`:** `return null` при отсутствии начислений (`0px` шума, никаких `---------` и `"Обновление..."`).
  3. **Вылечить клиническое противоречие статусов:** если смена закрыта — не показывать одновременно «Сейчас в кресле» + «Подтверждён [Вызвать в кабинет]» на одного пациента; убрать дубль кнопки `[Открыть смену]`.
  4. **Перевернуть Mobile `390x844` правильно:** на первом экране СРАЗУ — Hero-карточка текущего/следующего пациента с **1 Primary CTA** (`Открыть приём` / `Открыть смену`), под ней — лента очереди (Grouped Cards), а финансы/выработка смены — компактной сворачиваемой строкой ниже (не съедать 60% экрана нулями!). Добавить безопасный `pb-[148px]` и непрозрачную подложку — `overlappingControlsCount: 0` с таб-баром «Ещё»!
  5. **Типографика:** форматировать телефон `+7 (916) 442-18-90`, исправить «1 приём» / «Подтверждён», заменить текстовые стрелки `->` на чистый шаговый индикатор `DenteSegmented` / stepper.
- **Приёмка:** `round_106` `001 ShiftView` 4/4 `PASS` от `flash`-критика.

### Слот 2 — `Q-03`: `002 ScheduleView` + `004 VisitView` Mobile Полировка
- **Зона:** `apps/web/src/components/schedule/**`, `apps/web/src/styles/modules/schedule-flow.css` (`518L`), `apps/web/src/components/visit/mobileChairside/**`, `apps/web/src/components/visit/chairsideStyles/**`, `apps/web/src/styles/VisitView.css`, `apps/web/src/components/GlobalToast.tsx`.
- **Задачи (по реальным вердиктам слепых `flash`-критиков `round_105`):**
  1. **`002 ScheduleView` Desktop (`1440x900`):**
     - Поднять ширину 3 кнопок шага сетки `15м / 30м / 60м` (`btn-grid-step-15/30/60`) с `24×28` до **`>= 32×28px`** (`undersizedTargetsCount: 3 → 0`).
     - **Убрать 4-й этаж хрома (~250px до `08:00`):** убрать визуальный дубль чипов `Кабинет 1 (Терапия) / Кабинет 2 (Хирургия)` в отдельной строке прямо над заголовками колонок тех же кресел (фильтры кресел — компактный выпадающий фильтр в основном тулбаре или переключение только при `>= 4` креслах).
     - **Уплотнить сетку часа и включить умный авто-скролл:** снизить высоту часа (`~124px → 76–88px` в `30м`, чтобы на экране сразу помещалось `08:00–16:00` / ~7–8 часов дня, а не треть дня!) + авто-скролл к первой записи смены или текущему времени + кнопка `Сегодня` в спокойном Secondary (не спорит за акцент с `+ Запись`).
     - Выровнять тире в диапазоне времени (`17:00–18:00` среднее тире на мобильной карточке как на десктопе).
  2. **`GlobalToast.tsx` на Mobile `390x844`:** переместить сетевой тост из `top-0` (где он накрывает `header.topbar`, `Уведомления`, `Профиль` и `Лента | Сетка` — `toastCoveringControlsCount: 6`!) в безопасную зону (ниже `top-[52px]` в потоке или над нижним таб-баром с `bottom-[68px]` без перекрытия кнопок!).
  3. **`004 VisitView` Mobile (`390x844`):** разнести `"Голосовая диктовка"` и таб-бар `"Ещё"` (`overlappingControlsCount: 1 → 0`) и добавить непрозрачную подложку `bg-[var(--paper)]/95 border-t border-[var(--line)]` под sticky CTA `Далее: 2. Осмотр`!
  4. Вычистить `schedule-flow.css` (`518L`) и `VisitView.css` — перенести остатки на `DenteButton`/`DenteCard`/`DenteSegmented`, выжечь `!important` и мёртвые селекторы.
- **Приёмка:** `round_106` `002` и `004` 4/4 `PASS` от `flash`-критика.

### Слот 3 — `Q-04`: `003 PatientsView` + `005 TreatmentPipeline` + `006 FinanceView` (Ежедневная триада на `Dente*` примитивах)
- **Зона:** `apps/web/src/PatientsView.tsx`, `apps/web/src/components/patients/**`, `apps/web/src/pages/coordinator/TreatmentPipeline.tsx`, `apps/web/src/styles/modules/treatment-plans.css` (`489L`), `apps/web/src/views/financeView/**`, `apps/web/src/components/finance/**`, `apps/web/src/styles/billing-checkout.css`, `apps/web/src/styles/checkoutStyles/**`, `.agents/skills/visual-audit-pipeline/scripts/capture_full_audit.mjs` (ожидание исчезновения скелетона для `006`).
- **Задачи (по реальным вердиктам слепых `flash`-критиков `round_105`):**
  1. **`003 PatientsView` (Mobile + Desktop):**
     - **P0 Mobile:** разнести скролл-полосу чипов (`flex-1 min-w-0 overflow-x-auto`) и кнопку воронки фильтров (`shrink-0` снаружи!) — убрать наезд на чип «Потерянные» (`overlappingControlsCount: 1 → 0`, `viewportClippedControlsCount: 1 → 0`).
     - **P0 Mobile Empty State:** при `patients.length === 0` скрывать дублирующую верхнюю Primary CTA `mobile-fab-create-patient` (`primaryCtaCount: 2 → 1`).
     - **P1 Mobile поиск:** отдать инпуту поиска всю ширину (`w-full`, убрать обрезку `"Поиск по ФИ"`), а `+ Новый пациент` перенести в Thumb Zone.
     - **P2 Desktop:** убрать Box-in-Box в карточках «Финансы и семейный счёт» и «Сообщение пациенту» (без `(WhatsApp)` в заголовке при табах `WA | TG | MAX`), выровнять «Касса и оплата» справа в шапке карточки, сделать компактную 1-строчную шапку выбранного пациента.
  2. **`006 FinanceView` (Mobile + Desktop):**
     - **P0 Capture Dark:** добавить ожидание готовности `[data-testid="btn-open-cashbox-payment-modal"]` (исчезновения скелетона) для `006` в `capture_full_audit.mjs` и проверить, не вызывает ли смена темы лишний remount.
     - **P0 Mobile `topChromeHeightPx: 116 → <= 104px`:** сжать верхний отступ перед `dente-segmented-bar` и растянуть сегменты `[ Касса | Зарплата | Смены ]` на всю ширину (`grid-cols-3`).
     - **P0 Primary CTA:** зафиксировать единый каноничный Primary CTA **`«Принять оплату»`** (не переименовывать в «Внести аванс» при нулевом остатке!).
     - **P1 Плотность пустых состояний:** схлопнуть 3 одновременных пустых коробки («План лечения 0», «Платежи 0» с дублем «К оплате» и «чеком, кодом вычета», «Каталог услуг пуст»), выровнять 4-й KPI «Вычет», отделить табы от мутаций в «Семейном депозите», оформить «Смена закрыта» как чёткий статус-бейдж.
  3. **`005 TreatmentPipeline`:** перевести таблицы/карточки на `DenteVirtualTable`/`DenteCard`/`DenteMoney`, проверить мобильный Segmented `[ Эконом | ★ Оптимум | Премиум ]` (1 активная карточка на `390x844`), выжечь лишнее в `treatment-plans.css` (`489L`) и `checkoutStyles/*`.
- **Приёмка:** `round_106` `003`, `005`, `006` 4/4 `PASS` от `flash`-критика.

### Слот 4 — `Q-05`: Топ-6 жирных CSS-монолитов студий (`Emergency`, `Pricelist`, `Warranty`, `Insurance`, `Documents`, `Loyalty`)
- **Зона (строго эти 6 папок — 4,587 строк legacy CSS!):**
  - `apps/web/src/components/emergency/EmergencyRescueModal.css` (`856L`) + исправить мелкие тексты `072` из живого ревью (`«Печать акта СМП»`, `«Уведомить родственников»`),
  - `apps/web/src/components/catalog/pricelistStudio.css` (`841L`) + `mappingDiff/priceMappingDiff.css` (`745L`),
  - `apps/web/src/components/warranty/warrantyPassport.css` (`752L`),
  - `apps/web/src/components/insurance/insurance.css` (`714L`),
  - `apps/web/src/components/documents/documentsStudio.css` (`683L`) + `apps/web/src/styles/documentStyles/**`,
  - `apps/web/src/components/loyalty/loyaltyStudio.css` (`562L`).
- **Задачи:**
  1. Перевести модалки/таблицы/кнопки/формы внутри этих 6 студий на `ResponsiveModalSurface`, `DenteButton`, `DenteInput`, `DenteSelect`, `DenteCard`, `DenteBadge`, `DenteEmptyState`.
  2. Срезать объём этих CSS минимум на **50–70%** (выкинуть задублированные стили модалок, кнопок, инпутов, табов и `!important`), обеспечив единую геометрию (`h-14` шапка, `flex-1 min-h-0 overflow-y-auto`, `h-16` футер с `Отмена` слева от `h-9` Primary CTA, `Depth=1`).
- **Приёмка:** `round_106` `072 Emergency`, `010 Documents`, `Pricelist`, `Warranty`, `Insurance`, `Loyalty` — `0` overflow/clip/overlap, `PASS` от `flash`-критика.

### Слот 5 — `Q-06`: Диагностика & Железо (`Settings`, `Hardware`, `Scanner`, `Radiology` CSS-диетa + Финал `009`/`015`/`047`/`049`/`050`/`073` по `round_105`)
- **Зона:**
  - `apps/web/src/components/settings/HardwareSettingsTab.css` (`566L`), `apps/web/src/features/settings-onboarding/**`,
  - `apps/web/src/components/scanner/scannerCockpit.css` (`536L`),
  - `apps/web/src/components/radiology/mobileRadiology.css` (`528L`), `apps/web/src/components/radiology/rvgStyles/**`, `apps/web/src/styles/imagingStyles/**`, `apps/web/src/components/radiology/mpr/**`,
  - `apps/web/src/styles/modules/migration-autopilot.css` (`477L`),
  - `apps/web/src/components/copilot/**`, `apps/web/src/components/prescriptions/**`.
- **Точечный дожим остатков `round_105` (все Desktop уже `PASS`!):**
  1. **`073 КЛКТ Oraxis`:** починить `[CbctWorkerBridge] Worker error encountered` в `1440x900_dark`, разнести плашку `"Дозагрузка 13%"` и метку `A` на `390x844`, исправить `"Отчет А4"` → `"Отчёт А4"`, дождаться `312/312` на всех 4 кадрах (сейчас `390x844_light` уже `600×600×312` PASS!).
  2. **`047 DirectRvgCaptureModal` (Desktop уже 100% `PASS`!):** на Mobile `390x844` ограничить скролл-область зубной формулы строго над `shrink-0` футером (`flex-1 min-h-0 overflow-y-auto`, чтобы `overlappingControlsCount: 15 → 0`!) и убрать двойной пробел `"Зуб  36"`.
  3. **`009 ImagingView` (Desktop уже 100% `PASS`!):** в `capture_full_audit.mjs` ждать исчезновения `"Загружаем раздел..."` на `390x844` и проверить мобильные `Light/Dark` на `PASS`.
  4. **`015 SettingsClinicTab`:** починить mobile deep-link `#settings/clinic` (открывать сразу вкладку «Клиника», а не корневой список разделов «Настройки»), убрать залипание `"Загрузка филиалов..."` на ПК и добавить 1 явный Primary CTA (сохранить / добавить филиал).
  5. **`049 Copilot` (Desktop уже 100% `PASS`!) & `050 Рецепты` (3/4 уже `PASS`!):** в `049` сжать мобильный `topChromeHeightPx` на `3px` (`111px → 108px <= 110px`!) и укоротить мобильный placeholder `"Запрос или голос"`; в `050` на `390x844` убрать полупрозрачность/slide-up обрезку в Dark Mode (ждать `animations: "disabled"` / непрозрачный `bg-[var(--paper)]`!).
  6. Перевести формы настроек/оборудования/сканера на `DenteFormField`/`DenteInput`/`DenteSelect`/`DenteSwitch`/`DenteCard`, срезав `> 50%` ручного CSS и `!important`.
- **Приёмка:** `round_106` `009`, `015`, `047`, `049`, `050`, `073` — 4/4 `PASS` от `flash`-критика.

### Слот 6 — `Q-07`: Авторизация, Онбординг и Системный CSS-Детокс (`authStyles`, `clinicOnboardingStyles`, `onboardingStyles`, `hardwareStyles`)
- **Зона:**
  - `apps/web/src/styles/auth.css` + `apps/web/src/styles/authStyles/**` (`17` файлов),
  - `apps/web/src/styles/clinic-onboarding.css` + `apps/web/src/styles/clinicOnboardingStyles/**` (`10` файлов) + `apps/web/src/styles/onboardingStyles/**` (`24` файла),
  - `apps/web/src/styles/hardwareStyles/**` (`17` файлов),
  - `apps/web/src/styles/dente-operations.css`, `apps/web/src/styles/dente-redesign.css`, `apps/web/src/styles/components.css`, `apps/web/src/styles/chips.css`.
- **Задачи:**
  1. Провести строгий **2FP-аудит мёртвых CSS-файлов** (через `batch_search` по всем `@import` и `import "*.css"` в `apps/web/src`) — физически снести неиспользуемые CSS-трупы и схлопнуть микро-шредер из `10–24` файлов по 20 строк в 1–2 чистых модульных файла в `@layer components`!
  2. Убедиться, что `.low-spec-mode` (4 ГБ ОЗУ / без GPU blur) полностью сохранён и работает через 1 единый `low-spec.css` вместо 17 микро-файлов.
  3. Снести устаревшие конфликтующие классы из `components.css` / `dente-redesign.css` / `chips.css`, которые дублируют `DenteBadge` / `DenteButton` / `DenteCard`.
- **Приёмка:** снижение общего числа CSS-файлов в `apps/web/src` минимум на `-150..300` файлов, `check:dynamic-imports = 0`, `check:css-tokens = 0`, `check:ui-purity` строго вниз, `round_106` Auth/Onboarding/074 Omnibar = `PASS`.

---

## 3. МАШИННЫЙ РЕЙТИНГ И ГЕЙТЫ ПРОГРЕССА (ДО → ЦЕЛЬ ПОСЛЕ ВОЛНЫ `08Q`)

| Метрика | Факт ДО (`2026-12-21`) | Цель ПОСЛЕ `Q-01..Q-07` | Чем проверяется |
|---|---:|---:|---|
| Всего `.css` файлов в `apps/web/src` | `1,260` (`472` в `styles/` + `761` в `components/`) | `<= 650` (минус все мёртвые/микро-шредеры) | `fd -e css apps/web/src` |
| `css_important` (`check:ui-purity`) | `4,687` | `<= 1,500` (Волна 1), `0` (Волна 2) | `npm run check:ui-purity` |
| `primaryCtaCount === 1` на ключевых экранах | Нарушено на `001` (`2` ПК / `0` моб) | `100%` (строго `1` на всех экранах) | `capture_full_audit.mjs` + `flash`-критик |
| `topChromeHeightPx <= 110px` на `390x844` | `004`: `155px`, `049`: `217px` | `<= 104px` на всех мобильных экранах | `dom-xray-probe.mjs` |
| `overlappingControlsCount` / `clippedTextsCount` | `> 0` на `001`/`004`/`047`/`049`/`050` | **`0`** на всех 10 ключевых экранах | `dom-xray-probe.mjs` + `flash`-критик |
| Глобальный `@dental/web` `tsc` | **`0` ошибок** (`@4096MB`) | **`0` ошибок** | `npm run typecheck -w @dental/web` |

---

## 4. ПОРЯДОК ЗАПУСКА ГЕЛИЕВ / ГИДРОГЕНОВ (ИНСТРУКЦИЯ ДЛЯ L1)

1. **Шаг 1 (1 слот — `Q-01`):** запустить 1 самого сильного агента на `Q-01` (Foundation + TopBar + 6 `Dente*` примитивов + `contrast-fixes.css` + `responsive-860/560.css`), принять, прогнать `typecheck` + `check:buttons` + `check:ui-purity`, закоммитить на `main`.
2. **Шаг 2 (6 параллельных слотов — `Q-02..Q-07`):** после коммита `Q-01` запустить все 6 Disjoint-слотов одновременно с огромными 6-блочными ТЗ (обязательный `read_file` этого тома `08Q`, `PROMT_DOLBEZHKI_COMPACT.txt`, `GEMINI.md`, `mobile_hig.md`, `dente-editorial-copy/SKILL.md` и живых PNG своего экрана).
3. **Шаг 3 (Потоковая приёмка `round_106`):** по мере сдачи каждого слота L1 серийно коммитит `--only` на `main`, снимает свежий 4-State PNG (`1440x900` + `390x844` Light/Dark), гоняет свежего `flash`-критика (0 `read_file(*.png)` в L1!) и выкладывает реальные PNG в галерею на личную приёмку пользователя.
4. **Шаг 4 (Затягивание храповика):** после финиша `Q-07` зафиксировать новое снижение `css_important` и `ui-purity-baseline.json` (ТОЛЬКО вниз!), прогнать `check:scripts-budget`, `check:css-tokens`, `check:buttons`, `check:copy-slop`, `typecheck` всех 3 пакетов и пушнуть `main`.
