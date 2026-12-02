# 🎯 DOMAIN FIXER BATCH: SHIFT — РАУНД 1 (15 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R1-0001 [P1] (OPEN) — ShiftView · Ось 1 · Зона: `mobile-shift-header`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/shift/mobileCockpit/ShiftMetricsHeader.tsx:30`
- **DOM-элемент:** `header.mobile-shift-topbar` («Смена врача · Закрыта»)
- **DOM-замер:** topChromeHeightPx=123px (>110px мобильный порог): header.topbar (48px) + пустой зазор + header.mobile-shift-topbar (44px)
- **Проблема (Факт):** На 390x844 суммарная высота верхних полос достигает 123px с пустой рамкой между шапкой приложения и подшапкой 'Смена врача'.
- **Предложение дизайнера (Как должно быть):** Убрать дублирующую верхнюю рамку под мобильной шапкой приложения и встроить заголовок 'Смена врача' в компактную скроллируемую шапку <=44px, чтобы фиксированный top-chrome не превышал 100px.
### VAP-R1-0003 [P1] (OPEN) — ShiftView · Ось 2 · Зона: `mobile-shift-channels-grid`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/shift/mobileCockpit/MobileShiftHeroCard.tsx:64-85`
- **DOM-элемент:** `.mobile-shift-channels-grid .mobile-shift-channel-title svg` («Наличные / POS карты / СБП QR / Депозиты»)
- **DOM-замер:** 4 колонки repeat(4, 1fr) при ширине 390px сжимают SVG без shrink-0 внутри flex-контейнера
- **Проблема (Факт):** На мобильных скриншотах иконки слева от подписей 'Наличные', 'POS карты' и 'Депозиты' сплющены до 2px-точек из-за отсутствия shrink-0 и тесной 4-колоночной сетки.
- **Предложение дизайнера (Как должно быть):** Перестроить каналы выручки на мобильном в 2x2 сетку с нормальным воздухом, задать всем иконкам shrink-0 className='w-3.5 h-3.5 shrink-0' и поднять кегль подписи с 10px до 12px.
### VAP-R1-0004 [P1] (OPEN) — ShiftView · Ось 2 · Зона: `mobile-shift-queue-tabs`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/shift/mobileCockpit/MobileShiftQueueSection.tsx:45-59`
- **DOM-элемент:** `[aria-label='Фильтр пациентов смены'] button[role='tab']` («Все (0) | В кресле (0) | Ожидают | Оплата»)
- **DOM-замер:** flex-1 на 4 равных кнопках сжимает ширину 'В кресле (0)' до ~78px и переносит на 3 строки
- **Проблема (Факт):** Сегментированный фильтр 'Пациенты смены' распадается на 4 высокие рамки ~80px высотой, где 'В кресле (0)' перенесено на 3 строки, а слово 'Ожидают' прижато вплотную к боковым границам кнопки.
- **Предложение дизайнера (Как должно быть):** Использовать Apple Segmented Control / горизонтально прокручиваемые чипы с whitespace-nowrap, убрать внутренние толстые бордюры у неактивных сегментов и выровнять высоту всех табов до 44px в 1 строку.
### VAP-R1-0013 [P1] (OPEN) — ShiftView · Ось 5 · Зона: `shift-control-bar`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/shift/controlBarModules/DoctorShiftPrimaryButtons.tsx:34-37`
- **DOM-элемент:** `button[data-testid='shift-toggle-btn']` («Открыть смену»)
- **DOM-замер:** primaryCtaCount=2 (workspacePrimaryCtaCount=2): #topbar-booking-action-btn + shift-toggle-btn
- **Проблема (Факт):** Когда смена закрыта, кнопка 'Открыть смену' красится в сплошной тил --primary, конкурируя с главной кнопкой '+ Запись' в топбаре (primaryCtaCount=2).
- **Предложение дизайнера (Как должно быть):** Унифицировать кнопку смены как Secondary с тиловой иконкой или убрать дублирующий Primary-акцент с '+ Запись', оставив ровно 1 залитую Primary CTA на экране.
### VAP-R1-0018 [P1] (OPEN) — ShiftView · Ось 7 · Зона: `shift-kpi-strip`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/shift/controlBarModules/ShiftKpiMetricStrip.tsx:64-80`
- **DOM-элемент:** `[data-testid='shift-kpi-metric-strip'] button[aria-label='Открыть зарплатную ведомость']` («Открыть зарплатную ведомость»)
- **DOM-замер:** undersizedTargets: width=17, height=32 (expectedMin 28x28)
- **Проблема (Факт):** Кнопка перехода в зарплатную ведомость (шеврон '>') в плашке 'Гонорар врача (30%)' имеет ширину всего 17px — врач в перчатках вынужден целиться в микроскопическую иконку.
- **Предложение дизайнера (Как должно быть):** Сделать кликабельной всю карточку/плашку 'Гонорар врача' или расширить кнопку до минимум 32x32px (min-w-[32px] h-8).
### VAP-R1-0022 [P1] (OPEN) — ShiftView · Ось 9 · Зона: `mobile-shift-channels-typography`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/shiftStyles/shiftRevenueCards.css:79-81`
- **DOM-элемент:** `span.mobile-shift-channel-title` («Наличные / POS карты / СБП QR / Депозиты»)
- **DOM-замер:** typographyBloat: MICRO_FONT, fontSize=10px (<11px), distinctFontSizesCount=9
- **Проблема (Факт):** Заголовки каналов оплаты в мобильной карточке смены набраны микрошрифтом 10px, а всего на экране насчитывается 9 разных размеров шрифта.
- **Предложение дизайнера (Как должно быть):** Поднять шрифт .mobile-shift-channel-title до 12px и привести мобильную карточку к строгим 3 уровням типографики (17px заголовок, 14px данные, 12px мета).
### VAP-R1-0005 [P2] (OPEN) — ShiftView · Ось 2 · Зона: `mobile-shift-hero-card`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/styles/shiftStyles/shiftRevenueCards.css:2-78`
- **DOM-элемент:** `.mobile-shift-hero-card` («Лечащий врач · Выручка за день»)
- **DOM-замер:** 4 уровня вложенных рамок: hero-card -> revenue-block -> channel-item + bottom-bar
- **Проблема (Факт):** На мобильном экране смены нагромождены 4 вложенных контура с разными скруглениями (18px, 14px, 10px), создающие визуальный шум 'матрёшки из рамок'.
- **Предложение дизайнера (Как должно быть):** Убрать внешнюю рамку у .mobile-shift-revenue-block и .mobile-shift-channel-item, разделяя уровни тональными подложками var(--paper-soft) и тонкими разделителями 1px var(--line-subtle).
### VAP-R1-0008 [P2] (OPEN) — ShiftView · Ось 3 · Зона: `mobile-shift-topbar-badges`
- **Стейт:** `mobile` / `light` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/shift/mobileCockpit/ShiftMetricsHeader.tsx:33-46`
- **DOM-элемент:** `.mobile-shift-duration-badge` («Закрыта / Смена закрыта»)
- **DOM-замер:** useMobileShiftCockpit.ts:20 возвращает 'Смена закрыта' при наличии соседней пилюли 'Закрыта'
- **Проблема (Факт):** В мобильной шапке при закрытой смене выводятся два дублирующих бейджа подряд: '● Закрыта' и '🕒 Смена закрыта' с визуально широким пробелом после иконки.
- **Предложение дизайнера (Как должно быть):** Скрывать .mobile-shift-duration-badge когда смена закрыта (показывать таймер 07ч 43м только при открытой смене), оставив один лаконичный бейдж статуса.
### VAP-R1-0009 [P2] (OPEN) — ShiftView · Ось 3 · Зона: `network-console`
- **Стейт:** `desktop` / `light` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/ShiftView.tsx:29`
- **DOM-элемент:** `body`
- **DOM-замер:** consoleErrors: ['Failed to load resource: the server responded with a status of 404 (Not Found)']
- **Проблема (Факт):** При открытии экрана смены в консоли браузера зафиксирована ошибка 404 (Not Found) при загрузке ресурса/эндпоинта.
- **Предложение дизайнера (Как должно быть):** Найти источник 404 при старте ShiftView (недостающий endpoint или иконка) и устранить запрос к несуществующему ресурсу или корректно обработать пустое состояние на бэкенде.
### VAP-R1-0011 [P2] (OPEN) — ShiftView · Ось 4 · Зона: `shift-cash-encashment`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/shift/cashSection/DoctorShiftEncashmentControls.tsx:86`
- **DOM-элемент:** `button[data-testid='btn-execute-encashment']` («Провести инкассацию 0 ₽»)
- **DOM-замер:** При cashRub=0 кнопка показывает 'Провести инкассацию 0 ₽'
- **Проблема (Факт):** При нулевом остатке наличных (0 ₽) отображаются пресеты разменного фонда и кнопка 'Провести инкассацию 0 ₽', предлагающая провести бессмысленную нулевую операцию.
- **Предложение дизайнера (Как должно быть):** Скрывать или сворачивать блок инкассации с кнопкой 'Провести инкассацию 0 ₽', когда cashRub <= 0, оставляя тихую строку 'Наличных к инкассации нет'.
### VAP-R1-0012 [P2] (OPEN) — ShiftView · Ось 4 · Зона: `shift-left-column-actions`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/shift/visitsKpi/DoctorShiftVisitsHeader.tsx:44`
- **DOM-элемент:** `.today-schedule-header, .shift-current-work` («Расписание / В расписание → / Открыть расписание»)
- **DOM-замер:** На одной вертикали левой колонки 3 одинаковые по смыслу кнопки перехода в расписание
- **Проблема (Факт):** В левой колонке при пустой смене подряд стоят три дублирующие кнопки перехода в расписание: 'Расписание', 'В расписание →' и 'Открыть расписание'.
- **Предложение дизайнера (Как должно быть):** Оставить ровно одну кнопку 'Открыть расписание' в шапке сводки приёмов или в пустом состоянии, убрав лишние повторы.
### VAP-R1-0015 [P2] (OPEN) — ShiftView · Ось 5 · Зона: `shift-visits-header`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/shift/visitsKpi/DoctorShiftVisitsHeader.tsx:44`
- **DOM-элемент:** `.today-schedule-header button` («В расписание →»)
- **DOM-замер:** Текстовая стрелка '→' прямо в лейбле кнопки
- **Проблема (Факт):** На кнопке перехода в расписание напечатан текстовый символ '→' ('В расписание →'), что запрещено правилами типографики кнопок DENTE.
- **Предложение дизайнера (Как должно быть):** Убрать символ '→' из текста кнопки 'В расписание →', оставив текст 'В расписание' и векторную иконку Lucide.
### VAP-R1-0019 [P2] (OPEN) — ShiftView · Ось 7 · Зона: `mobile-shift-primary-cta`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/shiftStyles/shiftMobileCockpit.css:61-88`
- **DOM-элемент:** `button[data-testid='btn-mobile-primary-shift-toggle']` («Открыть рабочую смену врача / Закрыть смену и Z-отчёт»)
- **DOM-замер:** rect: y=444, h=52 (расположена в середине экрана, а не в нижней Thumb Zone)
- **Проблема (Факт):** На мобильном экране 390x844 главная транзакционная кнопка открытия/закрытия смены расположена в середине прокрутки (y=444px), а не в нижней зоне большого пальца (Thumb Zone).
- **Предложение дизайнера (Как должно быть):** Закрепить компактную панель с основной кнопкой смены внизу над навигацией (sticky bottom-0 над таббаром) либо переместить быстрые действия в нижний блок с лёгким доступом большим пальцем.
### VAP-R1-0020 [P2] (OPEN) — ShiftView · Ось 8 · Зона: `mobile-shift-cta-label`
- **Стейт:** `mobile` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/components/shift/mobileCockpit/MobileShiftCockpit.tsx:90`
- **DOM-элемент:** `button[data-testid='btn-mobile-primary-shift-toggle']` («Закрыть смену и Z-отчёт»)
- **DOM-замер:** Термин 'Z-отчёт' на главной кнопке мобильной смены
- **Проблема (Факт):** Главная кнопка закрытия смены на мобильном использует фискально-аппаратный жаргон 'Z-отчёт' вместо понятного клинического действия.
- **Предложение дизайнера (Как должно быть):** Заменить подпись на понятную 'Закрыть смену и сверить кассу' (или лаконичное 'Закрыть смену').
### VAP-R1-0010 [P3] (OPEN) — ShiftView · Ось 3 · Зона: `shift-todo-list`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/shift/ShiftTodoListSection.tsx:52`
- **DOM-элемент:** `.shift-todo-priority` («без пометки»)
- **DOM-замер:** Fallback 'без пометки' при отсутствии приоритета в recommendedActionPriorityLabels
- **Проблема (Факт):** В карточке 'Что сделать сейчас' у задачи 'Донастроить режим клиники' отображается оранжевый бейдж с машинной заглушкой 'без пометки'.
- **Предложение дизайнера (Как должно быть):** Заменить фолбэк 'без пометки' на осмысленный клинический уровень (например, 'Настройка') или скрывать бейдж, если приоритет не задан.