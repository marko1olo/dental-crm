# 🎯 DOMAIN FIXER BATCH: SCHEDULE — РАУНД 2 (4 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R1-0025 [P1] (REOPENED) — ScheduleView · Ось 2 · Зона: `schedule-mobile-segmented`
- **Стейт:** `mobile` / `light` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/schedule/mobile/ScheduleMobileMonthNav.tsx:82-117`
- **DOM-элемент:** `div.schedule-mobile-view-segmented button[role='tab']` («Лента | Сетка»)
- **DOM-замер:** Повторный осмотр Mobile PNG R2: толстые контрастные рамки вокруг обеих кнопок вместо единой подложки Segmented Control
- **Проблема (Факт):** На 390x844 Light/Dark переключатель «Лента | Сетка» всё ещё рендерится как две кнопки с тяжёлыми отдельными контурными рамками вместо каноничного Apple Segmented Control.
- **Предложение дизайнера (Как должно быть):** Обернуть сегменты в общую ванночку p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] и выделить активный сегмент мягким фоном bg-[var(--paper)] shadow-xs без внешней обводки кнопок.
### VAP-R2-0106 [P1] (OPEN) — ScheduleView · Ось 7 · Зона: `schedule-view-mode-segmented`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/schedule/toolbarModules/ScheduleViewModeSwitch.tsx:45`
- **DOM-элемент:** `button[data-testid='schedule-view-mode-timeline'], button[data-testid='schedule-view-mode-grid'], button[data-testid='schedule-view-mode-chairs']` («Лента | Сетка | Кабинеты»)
- **DOM-замер:** undersizedTargetsCount=3: h=26px (<28px) для кнопок .schedule-view-mode-btn.h-7
- **Проблема (Факт):** Три кнопки переключения режима («Лента», «Сетка», «Кабинеты») в десктопном тулбаре имеют высоту 26px, не дотягивая до стандарта >=28–32px.
- **Предложение дизайнера (Как должно быть):** Заменить h-7 (28px/26px внутри p-1) на h-8 (32px) внутри единого Segmented Bar.
### VAP-R1-0026 [P2] (REOPENED) — ScheduleView · Ось 2 · Зона: `schedule-workspace-nesting`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/ScheduleView.tsx:1`
- **DOM-элемент:** `section#workspace-content.workspace.view-schedule`
- **DOM-замер:** styleBloatCount=2: NESTED_BORDER_SOUP (nested bordered depth 4)
- **Проблема (Факт):** В десктопной раскладке расписания сохраняется 4 уровня вложенных рамок с бордюрами (workspace -> page-grid -> inspector/grid -> карточки слотов).
- **Предложение дизайнера (Как должно быть):** Снять лишние внешние рамки у контейнеров-обёрток, оставив границу 1px только у реальных панелей сетки и карточек.
### VAP-R2-0107 [P2] (OPEN) — ScheduleView · Ось 2 · Зона: `schedule-inspector-patient-clip`
- **Стейт:** `desktop` / `light` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/schedule/`
- **DOM-элемент:** `.schedule-inspector-appointments` («Смирнова Екатери...»)
- **DOM-замер:** Визуальный осмотр Desktop Light PNG: имя пациента в блоке «Приёмы на дату (1)» обрезано вплотную к бейджу «Подтверждён»
- **Проблема (Факт):** В правой панели «Приёмы на дату (1)» на 1440px имя пациента «Смирнова Екатери...» обрезается многоточием рядом с широким зелёным бейджем.
- **Предложение дизайнера (Как должно быть):** Форматировать ФИО в компактном инспекторе как «Смирнова Е. В.» или вынести статус над/под строкой имени без обрезки.