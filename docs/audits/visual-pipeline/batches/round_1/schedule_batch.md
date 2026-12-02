# 🎯 DOMAIN FIXER BATCH: SCHEDULE — РАУНД 1 (8 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R1-0023 [P0] (OPEN) — ScheduleView · Ось 1 · Зона: `schedule-route-suspense`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/appLayout/viewRouterModules/AdministrativeViewRouter.tsx:33`
- **DOM-элемент:** `div.boot-screen, #schedule` («Загрузка системы... / Подготовка модулей расписания...»)
- **DOM-замер:** splashScreenDetected=true в 1440x900_light и 390x844_dark; пустой главный холст 'Подготовка модулей расписания...' в 1440x900_dark
- **Проблема (Факт):** При открытии #schedule экран в 3 из 4 стейтов застревает на сплэш-экране 'Загрузка системы...' или на пустом холсте 'Подготовка модулей расписания...' при уже отрендеренном сайдбаре и топбаре.
- **Предложение дизайнера (Как должно быть):** Убрать блокирующий lazyWithRetry/Suspense-водопад на основном роуте расписания (предзагружать критический каркас ScheduleView либо стабилизировать данные без перетриггера Suspense).
### VAP-R1-0029 [P0] (OPEN) — ScheduleView · Ось 4 · Зона: `schedule-hydration-state`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/AppBootState.tsx:121`
- **DOM-элемент:** `main, .boot-screen` («Загрузка системы... / Подготовка модулей расписания...»)
- **DOM-замер:** splashScreenDetected=true в light desktop и dark mobile; пустой экран с loader в dark desktop
- **Проблема (Факт):** Вместо гидратированной сетки расписания или честного Empty State экран при открытии #schedule остаётся на спиннере/заглушке загрузки в 3 из 4 стейтов.
- **Предложение дизайнера (Как должно быть):** Исключить зависание гидратации #schedule при переключении роута и темы: рендерить каркас сетки мгновенно с данными кэша/API без блокировки всего вьюпорта сплэш-экраном.
### VAP-R1-0024 [P1] (OPEN) — ScheduleView · Ось 1 · Зона: `schedule-mobile-top-chrome`
- **Стейт:** `mobile` / `light` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/schedule/mobile/ScheduleMobileMonthNav.tsx:46`
- **DOM-элемент:** `div.schedule-mobile-view-segmented, div[data-testid='schedule-mobile-week-strip']` («Дек 2026 · Лента | Сетка · Пн 30 .. Вс 6»)
- **DOM-замер:** topChromeHeightPx=217px (>110px бюджет): topbar (48px) + пустая полоса + monthNav (54px) + weekStrip (71px)
- **Проблема (Факт):** Суммарная верхняя шапка мобильного расписания занимает 217px (почти вдвое больше лимита 110px), включая лишнюю пустую полосу под header.topbar.
- **Предложение дизайнера (Как должно быть):** Скрыть лишний верхний зазор под header.topbar, сжать month-nav до 44px и перенести календарную ленту недели в прокручиваемый контейнер контента, чтобы фиксированный chrome <=100px.
### VAP-R1-0025 [P1] (OPEN) — ScheduleView · Ось 2 · Зона: `schedule-mobile-segmented`
- **Стейт:** `mobile` / `light` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/schedule/mobile/ScheduleMobileMonthNav.tsx:82-117`
- **DOM-элемент:** `div.schedule-mobile-view-segmented button[role='tab']` («Лента | Сетка»)
- **DOM-замер:** Внутренние кнопки role='tab' наследуют глобальные рамки поверх обводки контейнера p-1 border rounded-xl
- **Проблема (Факт):** Переключатель 'Лента | Сетка' в правом верхнем углу мобильного экрана имеет двойную вложенную обводку вокруг каждой кнопки внутри рамки ванночки, а заголовок 'Дек 2026' зажат между кнопками < и >.
- **Предложение дизайнера (Как должно быть):** Снять глобальную рамку с кнопок внутри .schedule-mobile-view-segmented (border-0 bg-transparent, активный сегмент bg-[var(--paper)] shadow-xs) и увеличить горизонтальный зазор вокруг 'Дек 2026'.
### VAP-R1-0026 [P1] (OPEN) — ScheduleView · Ось 2 · Зона: `schedule-workspace-nesting`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/ScheduleView.tsx:1`
- **DOM-элемент:** `section#workspace-content.workspace.view-schedule`
- **DOM-замер:** styleBloat: NESTED_BORDER_SOUP (nested bordered depth 4 на section#workspace-content и section.work-grid)
- **Проблема (Факт):** DOM-разметка рабочего поля расписания накапливает 4 уровня вложенных рамок (section.workspace -> work-grid -> panel -> card), создавая структурный 'бордер-суп'.
- **Предложение дизайнера (Как должно быть):** Удалить внешнюю декоративную рамку у .schedule-panel / .work-grid, оставив рамку 1px solid var(--line) только у сетки расписания и карточки инспектора.
### VAP-R1-0030 [P1] (OPEN) — ScheduleView · Ось 5 · Зона: `schedule-mobile-controls`
- **Стейт:** `mobile` / `light` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/schedule/mobile/ScheduleMobileMonthNav.tsx:93,108`
- **DOM-элемент:** `button[data-testid='schedule-mobile-view-mode-agenda'], button[data-testid='schedule-mobile-add-btn']` («Лента | Сетка / + Новая запись»)
- **DOM-замер:** min-h-[38px] (<44px на мобайле) на вкладках 'Лента'/'Сетка' и лишняя белая карточка-рамка вокруг '+ Новая запись' внизу
- **Проблема (Факт):** На 390x844 кнопки 'Лента' и 'Сетка' имеют высоту 38px (меньше минимума 44px) с грубой рамкой, а нижняя кнопка '+ Новая запись' обёрнута в дополнительную коробку с рамкой над таббаром.
- **Предложение дизайнера (Как должно быть):** Задать вкладкам 'Лента'/'Сетка' высоту h-11 (44px) без индивидуальных рамок, а панель '+ Новая запись' сделать цельным sticky-футером без двойной рамки над таббаром.
### VAP-R1-0031 [P1] (OPEN) — ScheduleView · Ось 7 · Зона: `schedule-mini-calendar-and-grid-controls`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/schedule/grid/ScheduleChairHeaderTopBar.tsx:96`
- **DOM-элемент:** `.schedule-mini-calendar button, [data-testid='btn-grid-step-15'], [data-testid^='btn-edit-chair-']` («Предыдущий месяц / Сегодня / Следующий месяц / 15м / 30м / 60м / Настройки кресла»)
- **DOM-замер:** 8 undersizedTargets (<28x28px): prev/next month 24x24, Сегодня 61x24, 15м/30м/60м 28x22, btn-edit-chair-* 22x22
- **Проблема (Факт):** В сетке и мини-календаре расписания 8 мелких кнопок меньше десктопного минимума 28x28px: кнопки шага 15м/30м/60м (высота 22px), стрелки месяца (24x24px), 'Сегодня' (высота 24px) и иконки настроек кресел (22x22px).
- **Предложение дизайнера (Как должно быть):** Поднять высоту всех кнопок в ScheduleMiniMonthCalendar (строки 188, 205, 213), ScheduleGridToolbar (строки 83, 95, 107) и ScheduleChairHeaderTopBar (строка 96) минимум до 28x28px (оптимально h-7/h-8 28-32px).
### VAP-R1-0033 [P1] (OPEN) — ScheduleView · Ось 9 · Зона: `schedule-typography`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/schedule/grid/ScheduleChairHeaderTopBar.tsx:44`
- **DOM-элемент:** `.schedule-mini-calendar span, .schedule-inspector-empty span, [data-testid^='chair-title-'] + span` («Пн / Сб / Загрузка дня: / мало / Терапия / Список визитов»)
- **DOM-замер:** 6 доменных элементов с fontSize=10px (<11px), у 'Терапия' lineHeightRatio=1.0 (<1.15) в ScheduleChairHeaderTopBar.tsx:44, ScheduleMiniMonthCalendar.tsx:227,288, ScheduleInspectorEmptyState.tsx:94
- **Проблема (Факт):** В мини-календаре, заголовках кресел и инспекторе расписания массово используется нечитаемый микрошрифт 10px, а у подписи специализации кресла 'Терапия' схлопнут интервал line-height: 1.0.
- **Предложение дизайнера (Как должно быть):** Поднять все подписи в ScheduleMiniMonthCalendar, ScheduleChairHeaderTopBar и ScheduleInspectorEmptyState с text-[10px] минимум до text-xs (12px) с нормальным leading-snug (>=1.25).