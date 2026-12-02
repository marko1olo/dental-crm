# 📋 VISUAL AUDIT MASTER DEFECT REGISTRY — РАУНД 2

> **Вердиктов обработано:** 8 | **Активных дефектов:** 39 | **Защищено чистых целей:** 0
> **P0:** 4 | **P1:** 13 | **P2:** 13 | **P3:** 9
> **Слой 1 (FOUNDATION):** 15 | **Слой 2 (DOMAIN_LOCAL):** 24

## Порядок запуска фиксеров (Anti-Destruction Law)
1. **Сначала Foundation Fixer** закрывает все дефекты из `batches/round_2/FOUNDATION_batch.md` (общие токены, кнопки, шапки, инпуты) и коммитит.
2. **Затем Domain Fixers** волнами <= 4 параллельно закрывают доменные батчи, НЕ трогая чужие папки и глобальные CSS-файлы.

## Сводка по осям
- Ось 1: **1**
- Ось 2: **19**
- Ось 3: **4**
- Ось 5: **1**
- Ось 6: **1**
- Ось 7: **3**
- Ось 8: **2**
- Ось 9: **8**

## Детализация всех активных дефектов

### VAP-R1-0041 [P0] (REOPENED) — PatientsView · Ось 3 · Зона: `patient-no-show-api`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/api/src/routes/patients/administrativeRoutes.ts:199-240`
- **DOM-элемент:** `div[data-testid='patient-no-show-risk']` («Дисциплина визитов и статистика неявок»)
- **DOM-замер:** apiErrors: ['500 http://127.0.0.1:5173/api/patients/.../archive-status'], consoleErrors=2
- **Проблема (Факт):** Запрос GET /api/patients/:patientId/archive-status падает с HTTP 500 Internal Server Error при загрузке карточки пациента.
- **Предложение дизайнера (Как должно быть):** Починить SQL/схему в getPatientArchiveReasonsAndBlacklistsFromDb / administrativeRoutes.ts:199-240, чтобы archive-status возвращал 200 без 500 в консоли.
### VAP-R2-0114 [P0] (OPEN) — VisitView · Ось 3 · Зона: `visit-console-keys-and-autosave`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/odontogram/OdontogramQuickBar.tsx:50,64,74,84 + odontogramToolbar.css:45`
- **DOM-элемент:** `#visit` («Encountered two children with the same key / 404 draft/autosave»)
- **DOM-замер:** consoleErrors>=10 ('Encountered two children with the same key') + apiErrors: ['404 /api/visits/:id/draft/autosave']
- **Проблема (Факт):** При рендере VisitView возникает >=10 ошибок React о дублирующихся key в списке элементов и 404 при опросе /api/visits/:id/draft/autosave.
- **Предложение дизайнера (Как должно быть):** Уникализировать React key в рендере зубной формулы/штампов и возвращать 200/null или корректно пропускать draft/autosave до создания черновика визита.
### VAP-R2-0119 [P0] (OPEN) — TreatmentPipeline · Ось 3 · Зона: `pipeline-api-500-error`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/api/src/routes/treatmentPlansRoutes.ts`
- **DOM-элемент:** `.pipeline-error-state, [data-testid='pipeline-board']` («Ошибка загрузки воронки: Не удалось загрузить воронку планов лечения»)
- **DOM-замер:** apiErrors: ['500 http://127.0.0.1:5173/api/v1/treatment-plans/pipeline?'], consoleErrors=1 во всех 4 стейтах
- **Проблема (Факт):** Экран воронки планов лечения во всех 4 стейтах не загружается, показывая красную карточку ошибки из-за HTTP 500 на /api/v1/treatment-plans/pipeline.
- **Предложение дизайнера (Как должно быть):** Исправить SQL/RLS обработчик GET /api/v1/treatment-plans/pipeline на бэкенде, чтобы пустая клиника возвращала 200 с пустыми стадиями, а не 500.
### VAP-R2-0125 [P0] (OPEN) — FinanceView · Ось 3 · Зона: `finance-pending-invoices-500`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/api/src/routes/billing/`
- **DOM-элемент:** `#finance` («500 /api/invoices/pending»)
- **DOM-замер:** apiErrors: ['500 http://127.0.0.1:5173/api/invoices/pending'], consoleErrors=1 во всех 4 стейтах
- **Проблема (Факт):** При открытии экрана кассы и финансов бэкенд отвечает HTTP 500 на запрос GET /api/invoices/pending.
- **Предложение дизайнера (Как должно быть):** Устранить падение 500 в маршруте GET /api/invoices/pending (проверить RLS/запрос в PG18 при пустой очереди к оплате).
### VAP-R1-0025 [P1] (REOPENED) — ScheduleView · Ось 2 · Зона: `schedule-mobile-segmented`
- **Стейт:** `mobile` / `light` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/schedule/mobile/ScheduleMobileMonthNav.tsx:82-117`
- **DOM-элемент:** `div.schedule-mobile-view-segmented button[role='tab']` («Лента | Сетка»)
- **DOM-замер:** Повторный осмотр Mobile PNG R2: толстые контрастные рамки вокруг обеих кнопок вместо единой подложки Segmented Control
- **Проблема (Факт):** На 390x844 Light/Dark переключатель «Лента | Сетка» всё ещё рендерится как две кнопки с тяжёлыми отдельными контурными рамками вместо каноничного Apple Segmented Control.
- **Предложение дизайнера (Как должно быть):** Обернуть сегменты в общую ванночку p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] и выделить активный сегмент мягким фоном bg-[var(--paper)] shadow-xs без внешней обводки кнопок.
### VAP-R1-0035 [P1] (REOPENED) — PatientsView · Ось 1 · Зона: `mobile-patients-header`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/modules/mobile-patients-list.css:86-94`
- **DOM-элемент:** `div.mobile-patients-chips-scroller` («Все 1 · С аллергией · С долгом · Потерянные · Матрица»)
- **DOM-замер:** viewportClippedControlsCount=1 на 390x844 Light/Dark: правый чип с лупой срезается правым краем вьюпорта
- **Проблема (Факт):** На 390x844 последний чип справа в полосе фильтров пациентов физически обрезан правым краем экрана пополам.
- **Предложение дизайнера (Как должно быть):** Добавить overflow-x-auto no-scrollbar с корректным right-padding и fade-градиентом или компактно сгруппировать вторичный поиск в инпут выше без среза чипов.
### VAP-R1-0072 [P1] (REOPENED) — FinanceView · Ось 2 · Зона: `mobile-bottom-nav-vs-ledger-card`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_390x844_light.png`
- **Локация в коде:** `apps/web/src/views/financeView/index.tsx`
- **DOM-элемент:** `.finance-empty-state button, .mobile-bottom-nav` («Открыть прием / Расписание / Пациенты»)
- **DOM-замер:** textCollisionsCount=2 на 390x844 Light/Dark: 'Платежи' пересекается с 'Пациенты' (4x8) и 'Приём' (32x8)
- **Проблема (Факт):** На мобильном экране прокрученная карточка «Платежи» заходит под нижнюю панель навигации Tab Bar (текст виден на границе панели).
- **Предложение дизайнера (Как должно быть):** Добавить достаточный нижний отступ (pb-24) рабочей области кассы и непрозрачный фон нижнему Tab Bar.
### VAP-R2-0102 [P1] (OPEN) — ShiftView · Ось 2 · Зона: `mobile-bottom-nav-overlap`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/shift/mobileCockpit/MobileShiftBottomBar.tsx:63`
- **DOM-элемент:** `button[data-testid='btn-mobile-primary-shift-toggle']` («Открыть рабочую смену врача»)
- **DOM-замер:** overlappingControls: first='Открыть рабочую смену врача', second='Ещё', overlapPx='55x10' на 390x844 Light/Dark
- **Проблема (Факт):** На мобильном экране 390x844 нижняя панель навигации перекрывает нижние 10px кнопки «Открыть рабочую смену врача» (пересечение 55x10px с пунктом «Ещё»).
- **Предложение дизайнера (Как должно быть):** Поднять нижнюю панель действий смены (bottom: calc(64px + env(safe-area-inset-bottom) + 8px)) или добавить padding-bottom скроллу, чтобы кнопка не уходила под Tab Bar.
### VAP-R2-0106 [P1] (OPEN) — ScheduleView · Ось 7 · Зона: `schedule-view-mode-segmented`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/schedule/toolbarModules/ScheduleViewModeSwitch.tsx:45`
- **DOM-элемент:** `button[data-testid='schedule-view-mode-timeline'], button[data-testid='schedule-view-mode-grid'], button[data-testid='schedule-view-mode-chairs']` («Лента | Сетка | Кабинеты»)
- **DOM-замер:** undersizedTargetsCount=3: h=26px (<28px) для кнопок .schedule-view-mode-btn.h-7
- **Проблема (Факт):** Три кнопки переключения режима («Лента», «Сетка», «Кабинеты») в десктопном тулбаре имеют высоту 26px, не дотягивая до стандарта >=28–32px.
- **Предложение дизайнера (Как должно быть):** Заменить h-7 (28px/26px внутри p-1) на h-8 (32px) внутри единого Segmented Bar.
### VAP-R2-0110 [P1] (OPEN) — PatientsView · Ось 2 · Зона: `mobile-patients-dual-stack`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/PatientsView.tsx`
- **DOM-элемент:** `.patients-master-detail-layout` («Назад / Приём / Смирнова Екатерина Васильевна»)
- **DOM-замер:** textCollisionsCount=2 + визуальный осмотр 390x844: список пациентов сверху и открытая карточка с кнопкой 'Назад' снизу на одном экране с разрывом ~180px
- **Проблема (Факт):** На мобильном 390x844 вместо переключения Master -> Detail список пациентов и детальная карточка «<- Назад» отображаются одновременно одна под другой, оставляя большую пустую дыру между ними.
- **Предложение дизайнера (Как должно быть):** На ширине <=768px показывать ЛИБО список пациентов, ЛИБО выбранную карточку пациента (переключаясь по клику и кнопке «Назад»).
### VAP-R2-0111 [P1] (OPEN) — PatientsView · Ось 5 · Зона: `mobile-patients-competing-primary`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/PatientsView.tsx`
- **DOM-элемент:** `.mobile-patients-toolbar, .patient-card-mobile-tabs` («+ Новый пациент / Все 2 / Приём»)
- **DOM-замер:** primaryCtaCount=3 на 390x844 Light/Dark
- **Проблема (Факт):** На мобильном экране сразу 3 элемента залиты ярким --primary («+ Новый пациент», чип «Все 2» и таб «Приём» с двойным кольцом).
- **Предложение дизайнера (Как должно быть):** Перевести активный чип фильтра и активный таб в мягкий тональный стиль (var(--teal-soft) или bg-[var(--paper)] в Segmented), оставив заливку --primary только у «+ Новый пациент».
### VAP-R2-0115 [P1] (OPEN) — VisitView · Ось 7 · Зона: `odontogram-toolbar-height`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/odontogram/OdontogramQuickBar.tsx:50,64,74,84 + odontogramToolbar.css:45`
- **DOM-элемент:** `button.odontogram-toolbar__segment-btn` («Анатомия | 2D | Таблица | Взрослый | Детский | Сменный»)
- **DOM-замер:** undersizedTargetsCount=11: h=25px для .odontogram-toolbar__segment-btn и h=22px для «Коллега: Орлов Алексей Викторович»
- **Проблема (Факт):** Сегментные кнопки переключения режима одонтограммы (25px) и бейдж-кнопка коллеги (22px) ниже минимальной высоты 28–32px.
- **Предложение дизайнера (Как должно быть):** Увеличить высоту кнопок тулбара одонтограммы до 28–32px (h-7/h-8) и плашки коллеги до >=28px.
### VAP-R2-0116 [P1] (OPEN) — VisitView · Ось 2 · Зона: `mobile-visit-header-and-scroll-overlap`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/004_visit_VisitView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/visit/`
- **DOM-элемент:** `.mobile-chairside-header, .mobile-bottom-nav` («Смирнова Екатерина... / +79... / Острая боль от температурных...»)
- **DOM-замер:** clippedTextsCount=2 ('Смирнова Екатерина...', '+79...') + textCollisionsCount=4 ('Острая боль от температурных раздражител' пересекается с Расписание/Пациенты/Приём/Касса на 5x12..52x12px)
- **Проблема (Факт):** На 390x844 в шапке приёма обрезаны имя пациента и телефон «+79...», а текст поля жалоб визуально просвечивает/налезает под фиксированный нижний бар навигации.
- **Предложение дизайнера (Как должно быть):** Вынести строку ФИО и телефона в компактный 2-строчный заголовок без обрезки '+79...' и дать контейнеру контента плотный нижний фон/padding-bottom под sticky CTA и Tab Bar.
### VAP-R2-0120 [P1] (OPEN) — TreatmentPipeline · Ось 2 · Зона: `mobile-stages-segmented-bar`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_390x844_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/pipeline/TreatmentPipelineMobileStages.tsx:22-54`
- **DOM-элемент:** `div[data-testid='pipeline-mobile-stages-bar']` («Смета 0 | Решение 0 | Запись 0 | Пауза 0»)
- **DOM-замер:** viewportClippedControlsCount=1: button[data-testid='pipeline-mobile-stage-in_progress_abandoned'] 'Пауза0' rectLeft=328 rectRight=414 (>390)
- **Проблема (Факт):** На 390x844 четвертая кнопка «Пауза 0» в полосе этапов воронки обрезана правым краем экрана («Пауз...»).
- **Предложение дизайнера (Как должно быть):** Сделать скролл-полосу этапов компактной с right-padding и автоцентрированием активного этапа либо отобразить все 4 таба равномерно (flex-1 min-w-0) без вылета за 390px.
### VAP-R2-0121 [P1] (OPEN) — TreatmentPipeline · Ось 7 · Зона: `pipeline-mobile-search-touch`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_390x844_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/TreatmentPipeline.tsx`
- **DOM-элемент:** `input[placeholder*='Поиск по пациенту']` («Поиск по пациенту, телефону или плану...»)
- **DOM-замер:** undersizedTargetsCount=1 на 390x844: width=320, height=32px (<44x44px)
- **Проблема (Факт):** Поле поиска в мобильной версии воронки имеет высоту 32px вместо требуемых >=44px на мобильных экранах.
- **Предложение дизайнера (Как должно быть):** Установить max-md:min-h-[44px] max-md:h-11 для поискового инпута и выпадающего селекта врачей.
### VAP-R2-0129 [P1] (OPEN) — InventoryView · Ось 2 · Зона: `mobile-inventory-chips-clip`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/007_warehouse_InventoryView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/inventoryStyles/inventoryCategoryChips.css`
- **DOM-элемент:** `button[data-testid='mobile-chip-endo'].mobile-inventory-chip` («Все 0 | Анестезия 0 | Терапия 0 | Эндодонтия 0»)
- **DOM-замер:** viewportClippedControlsCount=1 на 390x844 Light/Dark: mobile-chip-endo rectLeft=390, rectRight=535; плейсхолдер 'Поиск материала или код' упирается в кнопку сканера
- **Проблема (Факт):** На 390x844 чип «Эндодонтия 0» выходит за правую границу экрана (390..535px), а плейсхолдер инпута поиска «Поиск материала или код» обрезается в узком поле.
- **Предложение дизайнера (Как должно быть):** Добавить скролл-контейнер overflow-x-auto с маской правого края для чипов и сократить плейсхолдер на мобильном до «Поиск материала...».
### VAP-R2-0132 [P1] (OPEN) — LabOrdersPage · Ось 2 · Зона: `mobile-lab-chips-clip`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/008_lab_LabOrdersPage_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/lab/mobile/styles/mobileLabSearch.css`
- **DOM-элемент:** `button[data-testid='mobile-lab-filter-chip-ready'].mobile-lab-chip` («Все 0 | В работе 0 | Примерка 0 | В клинике 0»)
- **DOM-замер:** viewportClippedControlsCount=1 на 390x844 Light/Dark: mobile-lab-filter-chip-ready rectLeft=324 rectRight=432 (>390) обрезает слово 'В клин'; плейсхолдер 'Поиск наря...' обрезан
- **Проблема (Факт):** На 390x844 правый чип «В клинике 0» обрезан пополам правым краем экрана («В клин»), а плейсхолдер поиска обрезан до «Поиск наря...».
- **Предложение дизайнера (Как должно быть):** Добавить overflow-x-auto с правильным внутренним отступом справа для .mobile-lab-chips-scroller и сократить плейсхолдер на мобильном до «Поиск...».
### VAP-R1-0026 [P2] (REOPENED) — ScheduleView · Ось 2 · Зона: `schedule-workspace-nesting`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/ScheduleView.tsx:1`
- **DOM-элемент:** `section#workspace-content.workspace.view-schedule`
- **DOM-замер:** styleBloatCount=2: NESTED_BORDER_SOUP (nested bordered depth 4)
- **Проблема (Факт):** В десктопной раскладке расписания сохраняется 4 уровня вложенных рамок с бордюрами (workspace -> page-grid -> inspector/grid -> карточки слотов).
- **Предложение дизайнера (Как должно быть):** Снять лишние внешние рамки у контейнеров-обёрток, оставив границу 1px только у реальных панелей сетки и карточек.
### VAP-R1-0039 [P2] (REOPENED) — PatientsView · Ось 2 · Зона: `patients-workspace-nesting`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/PatientsView.tsx:1`
- **DOM-элемент:** `section#workspace-content.workspace.view-patients, div#patients.patients-panel`
- **DOM-замер:** styleBloatCount=3: NESTED_BORDER_SOUP (nested bordered depth 4)
- **Проблема (Факт):** Карточка финансов/ДМС и «Дисциплина визитов» содержат 4 уровня вложенных рамок, а слово «Дисциплина» в 4-й мини-карточке прилипло вплотную к правой границе.
- **Предложение дизайнера (Как должно быть):** Упростить вложенность рамок до 1–2 уровней (тоновые подложки var(--paper-soft) без двойного бордера) и выровнять сетку 4 KPI-плашек с равным паддингом.
### VAP-R2-0103 [P2] (OPEN) — ShiftView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1: scrollWidth=133 > clientWidth=110 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезается многоточием «Клиника ДЕНТЕ Пр...» при наличии свободного пространства справа в топбаре.
- **Предложение дизайнера (Как должно быть):** Расширить max-w пилюли клиники на мобильном до flex-1 min-w-0 max-w-[240px] за счёт пустого пространства справа в шапке.
### VAP-R2-0104 [P2] (OPEN) — ShiftView · Ось 6 · Зона: `shift-dark-teal-contrast`
- **Стейт:** `all` / `dark` | **Скриншот:** `artifacts/visual-audit/round_2/shots/001_shift_ShiftView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/styles/layers/01-tokens.css`
- **DOM-элемент:** `.mobile-shift-hero-card, .shift-kpi-metric-strip` («Начислено врачу (30%): 0 ₽ / Гонорар врача (30%)»)
- **DOM-замер:** Визуальный осмотр Dark PNG: приглушённый тёмно-изумрудный текст #0d9488 на фоне #111b19 сливается с подложкой
- **Проблема (Факт):** В тёмной теме текст акцентных подписей («Начислено врачу (30%)», «Гонорар врача (30%)», подзаголовок клиники) использует тёмный тил с низким контрастом на тёмно-графитовом фоне.
- **Предложение дизайнера (Как должно быть):** В [data-theme='dark'] перевести текстовые акценты var(--primary-text) на светлый читаемый бирюзовый оттенок (>= 4.5:1 на #111b19), оставив #0d9488 только для заливки Primary кнопок с белым текстом.
### VAP-R2-0107 [P2] (OPEN) — ScheduleView · Ось 2 · Зона: `schedule-inspector-patient-clip`
- **Стейт:** `desktop` / `light` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/schedule/`
- **DOM-элемент:** `.schedule-inspector-appointments` («Смирнова Екатери...»)
- **DOM-замер:** Визуальный осмотр Desktop Light PNG: имя пациента в блоке «Приёмы на дату (1)» обрезано вплотную к бейджу «Подтверждён»
- **Проблема (Факт):** В правой панели «Приёмы на дату (1)» на 1440px имя пациента «Смирнова Екатери...» обрезается многоточием рядом с широким зелёным бейджем.
- **Предложение дизайнера (Как должно быть):** Форматировать ФИО в компактном инспекторе как «Смирнова Е. В.» или вынести статус над/под строкой имени без обрезки.
### VAP-R2-0108 [P2] (OPEN) — ScheduleView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844 Light/Dark
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Расширить доступную ширину пилюли клиники в мобильной шапке.
### VAP-R2-0112 [P2] (OPEN) — PatientsView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0117 [P2] (OPEN) — VisitView · Ось 9 · Зона: `odontogram-stamp-confetti-and-microfont`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/odontogram/OdontogramQuickBar.tsx:50,64,74,84 + odontogramToolbar.css:45`
- **DOM-элемент:** `div[data-testid='odontogram-stamp-palette']` («Зд / Кариес / Дефект пломбы / Пломба / Пульпит...»)
- **DOM-замер:** styleBloatCount=5 (RAINBOW_CONFETTI_CARDS: 5 saturated hues) + typographyBloatCount=3 (10px 'Окклюзионная линия', 'Зд', 'среда · 2 декабря 2026')
- **Проблема (Факт):** Палитра штампов содержит 14 разноцветных залитых пилюль (радужное конфетти) с микро-префиксами 10px («Зд», «К», «Пт»).
- **Предложение дизайнера (Как должно быть):** Унифицировать чипы штампов на нейтральную базу var(--paper) + цветную точку 8px слева от названия, подняв префиксы/подписи до >=11–12px.
### VAP-R2-0122 [P2] (OPEN) — TreatmentPipeline · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0126 [P2] (OPEN) — FinanceView · Ось 2 · Зона: `finance-family-deposit-card-actions`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/views/financeView/index.tsx`
- **DOM-элемент:** `.family-deposit-card-actions` («Состав семьи | + Пополнить | Оплатить | История | Справки ФНС»)
- **DOM-замер:** Визуальный осмотр Desktop Light/Dark PNG: в карточке 'Семейный депозит' крайняя правая кнопка 'Справки ФНС' упирается в правую границу карточки
- **Проблема (Факт):** В нижней правой карточке «Семейный депозит» ряд из 5 кнопок не помещается в ширину колонки — кнопка «Справки ФНС» прижата к правому краю.
- **Предложение дизайнера (Как должно быть):** Разрешить flex-wrap для кнопок «Семейный депозит» или убрать второстепенные действия в меню, оставив <=3 кнопки в ряд.
### VAP-R2-0127 [P2] (OPEN) — FinanceView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0130 [P2] (OPEN) — InventoryView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/007_warehouse_InventoryView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0133 [P2] (OPEN) — LabOrdersPage · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/008_lab_LabOrdersPage_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0105 [P3] (OPEN) — ShiftView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px (<11px)
- **Проблема (Факт):** Строка даты «среда · 2 декабря 2026» в верхнем баре использует микрошрифт 10px ниже минимального порога читаемости 11px.
- **Предложение дизайнера (Как должно быть):** Увеличить размер шрифта p.eyebrow в топбаре до 11px или 12px (text-xs) с line-height >= 1.2.
### VAP-R2-0109 [P3] (OPEN) — ScheduleView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в шапке рендерится микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.
### VAP-R2-0113 [P3] (OPEN) — PatientsView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Увеличить кегль даты в шапке до 11–12px.
### VAP-R2-0118 [P3] (OPEN) — VisitView · Ось 8 · Зона: `visit-ui-labels`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/004_visit_VisitView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/odontogram/OdontogramQuickBar.tsx:50,64,74,84 + odontogramToolbar.css:45`
- **DOM-элемент:** `button[data-testid='mobile-chairside-visit-workspace-primary-cta-btn']` («Режим осмотра [Esc] / Далее: 2. Осмотр →»)
- **DOM-замер:** Визуальный осмотр Desktop и Mobile PNG: скобки [Esc] в кнопке на Desktop и символ стрелки → на мобильной кнопке
- **Проблема (Факт):** Кнопка «Режим осмотра [Esc]» содержит технический шорткод [Esc], а мобильная кнопка — текстовую стрелку →.
- **Предложение дизайнера (Как должно быть):** Заменить текст кнопки на «Режим осмотра» (подсказку Esc перенести в title) и убрать текстовую стрелку → на мобильном (использовать иконку ChevronRight).
### VAP-R2-0123 [P3] (OPEN) — TreatmentPipeline · Ось 8 · Зона: `pipeline-settings-arrow-banner`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/TreatmentPipeline.tsx`
- **DOM-элемент:** `.pipeline-clinic-requisites-banner` («Реквизиты клиники не заполнены в профиле организации (Настройки → Клиника)»)
- **DOM-замер:** Визуальный осмотр Desktop/Mobile PNG: символ стрелки '→' в тексте плашки
- **Проблема (Факт):** В предупреждении неиспользуемых реквизитов присутствует текстовая стрелка «Настройки → Клиника».
- **Предложение дизайнера (Как должно быть):** Заменить на «раздел Настройки (профиль клиники)» или кликабельную ссылку без символа стрелки.
### VAP-R2-0124 [P3] (OPEN) — TreatmentPipeline · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.
### VAP-R2-0128 [P3] (OPEN) — FinanceView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.
### VAP-R2-0131 [P3] (OPEN) — InventoryView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/007_warehouse_InventoryView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.
### VAP-R2-0134 [P3] (OPEN) — LabOrdersPage · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/008_lab_LabOrdersPage_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.