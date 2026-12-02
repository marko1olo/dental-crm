# 📋 VISUAL AUDIT MASTER DEFECT REGISTRY — РАУНД 1

> **Статус верификации Round 2 (2026-12-02):** `95 / 101` дефектов Round 1 подтверждены исправленными (`FIXED`), `6` открыты повторно (`REOPENED`), в Round 2 + 70-Screen X-Ray зафиксированы актуальные данные в [ROUND_2_REPORT.md](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/ROUND_2_REPORT.md), [ROUND_2_MASTER_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/ROUND_2_MASTER_REGISTRY.md) и [DEFECT_LEDGER.json](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/DEFECT_LEDGER.json).

> **Вердиктов обработано:** 8 | **Активных дефектов:** 101 | **Защищено чистых целей:** 0
> **P0:** 10 | **P1:** 57 | **P2:** 29 | **P3:** 5
> **Слой 1 (FOUNDATION):** 35 | **Слой 2 (DOMAIN_LOCAL):** 66

## Порядок запуска фиксеров (Anti-Destruction Law)
1. **Сначала Foundation Fixer** закрывает все дефекты из `batches/round_1/FOUNDATION_batch.md` (общие токены, кнопки, шапки, инпуты) и коммитит.
2. **Затем Domain Fixers** волнами <= 4 параллельно закрывают доменные батчи, НЕ трогая чужие папки и глобальные CSS-файлы.

## Сводка по осям
- Ось 1: **7**
- Ось 2: **23**
- Ось 3: **9**
- Ось 4: **7**
- Ось 5: **17**
- Ось 6: **2**
- Ось 7: **16**
- Ось 8: **3**
- Ось 9: **17**

## Детализация всех активных дефектов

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
### VAP-R1-0036 [P0] (OPEN) — PatientsView · Ось 2 · Зона: `patient-family-wallet-card`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/familyWidget/FamilyWalletSection.tsx:50-53`
- **DOM-элемент:** `button[data-testid='widget-open-family-wallet-btn']` («Управление семейным кошельком»)
- **DOM-замер:** TEXT_ESCAPES_CARD: вылет вправо на 101px за границу div.flex.flex-col.gap-2; TEXT_OVERLAP: пересечение 62x17px с InsurancePolicySection.tsx:80 ('Согласование услуг по гарантийным письмам страховых компаний')
- **Проблема (Факт):** Кнопка 'Управление семейным кошельком' с whitespace-nowrap вылезает на 101px за правую границу карточки 'Семейный счёт' и физически накладывается поверх текста 'Согласование услуг по гарантийным письмам страховых компаний' в соседней колонке.
- **Предложение дизайнера (Как должно быть):** Убрать whitespace-nowrap, добавить w-full max-w-full whitespace-normal text-center (или сократить текст до 'Семейный кошелёк') и выставить overflow-hidden на подкарточке в FamilyWalletSection.tsx.
### VAP-R1-0041 [P0] (OPEN) — PatientsView · Ось 3 · Зона: `patient-no-show-api`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/patients/PatientNoShowRisk.tsx:211-213`
- **DOM-элемент:** `div[data-testid='patient-no-show-risk']` («Дисциплина визитов и статистика неявок»)
- **DOM-замер:** apiErrors: 422 http://127.0.0.1:5173/api/ai/predict-no-show в dark desktop, mobile light и mobile dark; использование denteAdminSecretRequestHeaders()
- **Проблема (Факт):** При открытии карточки пациента виджет шлёт POST /api/ai/predict-no-show с запрещёнными для клинического клиента заголовками denteAdminSecretRequestHeaders() и падает с HTTP 422 в консоли браузера.
- **Предложение дизайнера (Как должно быть):** Перевести запрос статистики посещений на стандартный клинический эндпоинт с denteClinicalReadHeaders() (без 422 при новом пациенте) и убрать утечку denteAdminSecretRequestHeaders() из браузера.
### VAP-R1-0055 [P0] (OPEN) — VisitView · Ось 4 · Зона: `visit-main-workspace`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/appLayout/viewRouterModules/ClinicalViewRouter.tsx:109`
- **DOM-элемент:** `#visit, .app-loading-state, .boot-offline-action-button` («DENTE Загрузка клинического приёма...»)
- **DOM-замер:** splashScreenDetected=true на всех 4 стейтах; на 390x844 dark дополнительно отображён fallback 'Сервер отвечает дольше обычного'
- **Проблема (Факт):** При открытии маршрута #visit все 4 состояния (1440x900 light/dark и 390x844 light/dark) застревают на экране загрузки 'Загрузка клинического приёма...' (Suspense/boot fallback), а на 390x844 dark переходят в таймаут сети с кнопкой 'Открыть кэшированные данные'. Рабочий интерфейс VisitView / VisitIntakeCockpit не рендерится.
- **Предложение дизайнера (Как должно быть):** В рамках волны F1 (Data Layer / Instant Hydration) перевести VisitView на мгновенную гидратацию из локального кэша и React Query с неблокирующим skeleton-каркасом ЭМК вместо полноэкранного сплэша; при отсутствии активного визита сразу показывать VisitIntakeCockpit с селектором пациента без ожидания фонового запроса.
### VAP-R1-0056 [P0] (OPEN) — VisitView · Ось 7 · Зона: `bottom-right-fab-vs-cta`
- **Стейт:** `mobile` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/004_visit_VisitView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/components/copilot/CopilotGlobalHost.tsx:161-175`
- **DOM-элемент:** `button[data-testid="copilot-floating-trigger"], button.boot-offline-action-button` («ИИ Ассистент / Открыть кэшированные данные»)
- **DOM-замер:** fabOverlapsCount=1 (first='Открыть кэшированные данные', second='ИИ Ассистент', overlapPx='11x10')
- **Проблема (Факт):** На мобильном экране 390x844 dark круглый плавающий FAB ИИ-ассистента физически перекрывает правый нижний край основной кнопки 'Открыть кэшированные данные' (пересечение 11x10px), нарушая принцип Zero Floating Blobs.
- **Предложение дизайнера (Как должно быть):** Убрать плавающий FAB .copilot-trigger-btn на узких экранах (<=768px) или интегрировать вызов ИИ-ассистента в верхний AppTopBar/контекстную панель согласно волнам F5/F6, освободив нижнюю треть экрана от наездов.
### VAP-R1-0061 [P0] (OPEN) — TreatmentPipeline · Ось 4 · Зона: `pipeline-board-content`
- **Стейт:** `desktop` / `light` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/TreatmentPipeline.tsx:77-136`
- **DOM-элемент:** `[data-testid="pipeline-global-empty-state"], .pipeline-kpi-summary`
- **DOM-замер:** На 1440x900 light ниже TreatmentPipelineToolbar отрисовывается ~550px пустого фона (state.data не смонтирован), тогда как на 1440x900 dark при тех же данных отображаются KPI-карточки и Empty State
- **Проблема (Факт):** На десктопе в светлой теме воронка планов лечения не отображает ни сводные карточки этапов, ни пустое состояние доски — под панелью поиска остаётся огромная пустая область высотой ~550px.
- **Предложение дизайнера (Как должно быть):** В рамках F1/F5 гарантировать отображение скелетона или мгновенного Empty State при state.isLoading / отсутствии state.data вместо условного рендера {state.data && ...}, скрывающего всю рабочую область.
### VAP-R1-0072 [P0] (OPEN) — FinanceView · Ось 2 · Зона: `mobile-bottom-nav-vs-ledger-card`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_390x844_light.png`
- **Локация в коде:** `apps/web/src/FinanceLedger.tsx:174-184`
- **DOM-элемент:** `.finance-empty-state button, .mobile-bottom-nav` («Открыть прием / Расписание / Пациенты»)
- **DOM-замер:** textCollisionsCount=2 (TEXT_OVERLAP: 'Открыть прием' пересекается с 'Расписание' 13x4 и с 'Пациенты' 52x4)
- **Проблема (Факт):** На 390x844 (light и dark) нижняя карточка 'План лечения' и её кнопка 'Открыть прием' физически перекрываются с текстом нижней панели навигации ('Расписание', 'Пациенты'), создавая коллизию текстовых узлов.
- **Предложение дизайнера (Как должно быть):** Обеспечить непрозрачный z-50 фон у мобильного таббара и корректное обрезание прокручиваемой области контента над ним (через 3-строчный CSS Grid 100dvh из F2/F6, без протекания текста скролл-зоны под таббар).
### VAP-R1-0083 [P0] (OPEN) — InventoryView · Ось 2 · Зона: `mobile-inventory-bottom-bar-vs-tabbar`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/inventoryStyles/inventoryBottomBar.css:16-27`
- **DOM-элемент:** `.mobile-inventory-bottom-bar, button[data-testid="mobile-btn-waybills"]` («+ Приход / Скан / Смена / Накладные поверх Расписание / Пациенты / Приём / Касса / Ещё»)
- **DOM-замер:** overlappingControlsCount=1 (first='Ещё', second='Накладные', overlapPx='71x43'); z-index: 100001 и селектор body:has(.dente-mobile-tab-bar) не срабатывает на реальный нижний таббар
- **Проблема (Факт):** На мобильном экране 390x844 (light и dark) нижняя панель действий склада (+ Приход, Скан, Смена, Накладные) с z-index: 100001 ложится при bottom: 0px прямо поверх нижней навигации приложения, перекрывая и делая недоступными кнопки 'Расписание', 'Пациенты', 'Приём', 'Касса', 'Ещё'.
- **Предложение дизайнера (Как должно быть):** Убрать хардкодный z-index: 100001 (по шкале z-20..z-200 из F2) и перевести панель действий склада в поток выше таббара (или исправить селектор отступа + встроить основные действия в единую нижнюю строку без наезда на таббар).
### VAP-R1-0084 [P0] (OPEN) — InventoryView · Ось 6 · Зона: `teal-token-dark-mode-neon`
- **Стейт:** `mobile` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/styles/modules/dente/tokens.css:117`
- **DOM-элемент:** `button[data-testid="mobile-btn-inbound-batch"], button[data-testid="mobile-chip-all"]` («Приход / Все 0»)
- **DOM-замер:** lowContrastControlsCount=2 (NEON_CYAN_BUTTON: bg=rgb(45,212,191) #2dd4bf, fg=rgb(4,33,28))
- **Проблема (Факт):** В тёмной теме 390x844 кнопка '+ Приход' и активный чип 'Все 0' залиты запрещённым кислотным цианом #2dd4bf с тёмным текстом, так как в CSS-токенах Dark Mode (tokens.css:89 и dente/tokens.css:117) --teal равен #2dd4bf, а классы склада красятся через var(--teal) вместо var(--primary).
- **Предложение дизайнера (Как должно быть):** В рамках F2 Design System 1.0 перевести все заливки Primary-кнопок и активных элементов с var(--teal) на благородный тиловый var(--primary) (#0d9488 / #0f766e) с белым текстом #ffffff, оставив #2dd4bf исключительно как текстовый/иконочный акцент на тёмном фоне.
### VAP-R1-0001 [P1] (OPEN) — ShiftView · Ось 1 · Зона: `mobile-shift-header`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/shift/mobileCockpit/ShiftMetricsHeader.tsx:30`
- **DOM-элемент:** `header.mobile-shift-topbar` («Смена врача · Закрыта»)
- **DOM-замер:** topChromeHeightPx=123px (>110px мобильный порог): header.topbar (48px) + пустой зазор + header.mobile-shift-topbar (44px)
- **Проблема (Факт):** На 390x844 суммарная высота верхних полос достигает 123px с пустой рамкой между шапкой приложения и подшапкой 'Смена врача'.
- **Предложение дизайнера (Как должно быть):** Убрать дублирующую верхнюю рамку под мобильной шапкой приложения и встроить заголовок 'Смена врача' в компактную скроллируемую шапку <=44px, чтобы фиксированный top-chrome не превышал 100px.
### VAP-R1-0002 [P1] (OPEN) — ShiftView · Ось 2 · Зона: `workspace-sidebar-nav`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside.sidebar nav .nav-hint` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** SidebarNavList.tsx:72 truncate обрезает подзаголовки в ширине 240px
- **Проблема (Факт):** В левом сайдбаре шириной 240px подзаголовки пунктов 'Лаборатория' и 'Стерилизация' обрезаны многоточием: 'Наряды ЗТЛ и коро...' и 'Стерилизация и авт...'.
- **Предложение дизайнера (Как должно быть):** Сократить подписи в sidebarHints до лаконичных фраз, помещающихся без ellipsis в 240px: например, 'Наряды и коронки' и 'Журнал стерилизации' (<= 18 символов).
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
### VAP-R1-0017 [P1] (OPEN) — ShiftView · Ось 7 · Зона: `workspace-topbar-telephony`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn > button.inline-flex` («Л1»)
- **DOM-замер:** undersizedTargets: width=47, height=16 (expectedMin 28x28)
- **Проблема (Факт):** Хитбокс кнопки телефонии 'Л1' в топбаре имеет высоту всего 16px (меньше минимального десктопного порога 28x28px).
- **Предложение дизайнера (Как должно быть):** Задать кнопке внутри TelephonyHeaderCapsule min-h-[32px] h-8 w-full для обеспечения кликабельной зоны >=32px по всей капсуле.
### VAP-R1-0018 [P1] (OPEN) — ShiftView · Ось 7 · Зона: `shift-kpi-strip`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/shift/controlBarModules/ShiftKpiMetricStrip.tsx:64-80`
- **DOM-элемент:** `[data-testid='shift-kpi-metric-strip'] button[aria-label='Открыть зарплатную ведомость']` («Открыть зарплатную ведомость»)
- **DOM-замер:** undersizedTargets: width=17, height=32 (expectedMin 28x28)
- **Проблема (Факт):** Кнопка перехода в зарплатную ведомость (шеврон '>') в плашке 'Гонорар врача (30%)' имеет ширину всего 17px — врач в перчатках вынужден целиться в микроскопическую иконку.
- **Предложение дизайнера (Как должно быть):** Сделать кликабельной всю карточку/плашку 'Гонорар врача' или расширить кнопку до минимум 32x32px (min-w-[32px] h-8).
### VAP-R1-0021 [P1] (OPEN) — ShiftView · Ось 9 · Зона: `sidebar-footer-l2-badge`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:80`
- **DOM-элемент:** `span[data-testid='header-l2-offline-buffer-badge']` («L2»)
- **DOM-замер:** typographyBloat: MICRO_FONT, fontSize=9px (<11px)
- **Проблема (Факт):** Бейдж 'L2' в нижней пилюле сайдбара набран нечитаемым микрошрифтом 9px.
- **Предложение дизайнера (Как должно быть):** Убрать технический микро-бейдж 'L2' из видимой пилюли (перенести статус буфера внутрь раскрываемого пульта клиники) или повысить шрифт до >=11px с понятной подписью.
### VAP-R1-0022 [P1] (OPEN) — ShiftView · Ось 9 · Зона: `mobile-shift-channels-typography`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/shiftStyles/shiftRevenueCards.css:79-81`
- **DOM-элемент:** `span.mobile-shift-channel-title` («Наличные / POS карты / СБП QR / Депозиты»)
- **DOM-замер:** typographyBloat: MICRO_FONT, fontSize=10px (<11px), distinctFontSizesCount=9
- **Проблема (Факт):** Заголовки каналов оплаты в мобильной карточке смены набраны микрошрифтом 10px, а всего на экране насчитывается 9 разных размеров шрифта.
- **Предложение дизайнера (Как должно быть):** Поднять шрифт .mobile-shift-channel-title до 12px и привести мобильную карточку к строгим 3 уровням типографики (17px заголовок, 14px данные, 12px мета).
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
### VAP-R1-0027 [P1] (OPEN) — ScheduleView · Ось 2 · Зона: `workspace-sidebar-nav`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside.sidebar nav .nav-hint` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** SidebarNavList.tsx:72 truncate обрезает подписи пунктов сайдбара
- **Проблема (Факт):** В левом сайдбаре подписи 'Наряды ЗТЛ и коро...' и 'Стерилизация и авт...' обрезаются многоточием.
- **Предложение дизайнера (Как должно быть):** Укоротить подписи в sidebarHints до 'Наряды и коронки' и 'Журнал стерилизации', чтобы текст помещался целиком в 240px.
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
### VAP-R1-0032 [P1] (OPEN) — ScheduleView · Ось 7 · Зона: `workspace-topbar-telephony`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn > button.inline-flex` («Л1»)
- **DOM-замер:** undersizedTargets: width=47, height=16 (expectedMin 28x28)
- **Проблема (Факт):** Кнопка телефонии 'Л1' в шапке имеет кликабельную высоту всего 16px.
- **Предложение дизайнера (Как должно быть):** Растянуть <button> на полную высоту капсулы h-8 (32px) в TelephonyHeaderCapsule.tsx.
### VAP-R1-0033 [P1] (OPEN) — ScheduleView · Ось 9 · Зона: `schedule-typography`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/schedule/grid/ScheduleChairHeaderTopBar.tsx:44`
- **DOM-элемент:** `.schedule-mini-calendar span, .schedule-inspector-empty span, [data-testid^='chair-title-'] + span` («Пн / Сб / Загрузка дня: / мало / Терапия / Список визитов»)
- **DOM-замер:** 6 доменных элементов с fontSize=10px (<11px), у 'Терапия' lineHeightRatio=1.0 (<1.15) в ScheduleChairHeaderTopBar.tsx:44, ScheduleMiniMonthCalendar.tsx:227,288, ScheduleInspectorEmptyState.tsx:94
- **Проблема (Факт):** В мини-календаре, заголовках кресел и инспекторе расписания массово используется нечитаемый микрошрифт 10px, а у подписи специализации кресла 'Терапия' схлопнут интервал line-height: 1.0.
- **Предложение дизайнера (Как должно быть):** Поднять все подписи в ScheduleMiniMonthCalendar, ScheduleChairHeaderTopBar и ScheduleInspectorEmptyState с text-[10px] минимум до text-xs (12px) с нормальным leading-snug (>=1.25).
### VAP-R1-0034 [P1] (OPEN) — ScheduleView · Ось 9 · Зона: `sidebar-footer-l2-badge`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:80`
- **DOM-элемент:** `span[data-testid='header-l2-offline-buffer-badge']` («L2»)
- **DOM-замер:** typographyBloat: MICRO_FONT, fontSize=9px (<11px)
- **Проблема (Факт):** Бейдж 'L2' в нижней пилюле сайдбара использует микрошрифт 9px.
- **Предложение дизайнера (Как должно быть):** Удалить микро-бейдж 'L2' из видимой пилюли или увеличить кегль до >=11px с понятным названием.
### VAP-R1-0035 [P1] (OPEN) — PatientsView · Ось 1 · Зона: `mobile-patients-header`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/modules/mobile-patients-list.css:86-94`
- **DOM-элемент:** `div.mobile-patients-chips-scroller` («Все 1 · С аллергией · С долгом · Потерянные · Матрица»)
- **DOM-замер:** topChromeHeightPx=237px (>110px бюджет): header.topbar (48px) + поиск + 2-строчный блок чипов (96px)
- **Проблема (Факт):** На мобильном 390x844 чипы фильтров переносятся на 2 этажа из-за flex-wrap, раздувая верхний закреплённый chrome до 237px (более четверти высоты экрана).
- **Предложение дизайнера (Как должно быть):** Вернуть однострочный горизонтальный скролл чипов (flex-nowrap overflow-x-auto) без переноса на вторую строку и объединить поиск с фильтрами в компактную панель <=100px.
### VAP-R1-0037 [P1] (OPEN) — PatientsView · Ось 2 · Зона: `patient-whatsapp-templates`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/whatsapp/WhatsappTemplatePicker.tsx:31,55`
- **DOM-элемент:** `.whatsapp-template-picker button span.truncate` («Подтвержде...»)
- **DOM-замер:** clippedTexts: 'Подтверждение', scrollWidth=118 > clientWidth=111 внутри span.truncate.whitespace-nowrap
- **Проблема (Факт):** Во второй плитке блока 'Быстрые шаблоны' слово 'Подтверждение' физически обрезается многоточием: 'Подтвержде...'.
- **Предложение дизайнера (Как должно быть):** Перейти на 1-колоночный компактный список шаблонов или увеличить ширину/сократить заголовок до 'Подтвердить визит' без усечения многоточием.
### VAP-R1-0039 [P1] (OPEN) — PatientsView · Ось 2 · Зона: `patients-workspace-nesting`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/PatientsView.tsx:1`
- **DOM-элемент:** `section#workspace-content.workspace.view-patients, div#patients.patients-panel`
- **DOM-замер:** styleBloatCount=3: NESTED_BORDER_SOUP глубиной 5 на section#workspace-content и section.work-grid, глубиной 4 на div#patients.patients-panel
- **Проблема (Факт):** На экране картотеки наслоены 5 уровней вложенных контурных рамок, а в правом нижнем углу поле ввода сообщения обрезано краем вьюпорта и перекрывается кнопкой FAB 'ИИ Ассистент'.
- **Предложение дизайнера (Как должно быть):** Снять лишние декоративные рамки с .patients-panel и .work-grid, оставить единый контур только на самостоятельных карточках и добавить нижний отступ скролла.
### VAP-R1-0040 [P1] (OPEN) — PatientsView · Ось 2 · Зона: `workspace-sidebar-nav`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside.sidebar nav .nav-hint` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** SidebarNavList.tsx:72 truncate обрезает подзаголовки в 240px сайдбаре
- **Проблема (Факт):** В левом сайдбаре подзаголовки 'Наряды ЗТЛ и коро...' и 'Стерилизация и авт...' обрезаются многоточием.
- **Предложение дизайнера (Как должно быть):** Сократить подписи в sidebarHints до 'Наряды и коронки' и 'Журнал стерилизации' без обрезки.
### VAP-R1-0044 [P1] (OPEN) — PatientsView · Ось 4 · Зона: `patient-stats-hydration`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/patients/PatientNoShowRisk.tsx:145-147,237`
- **DOM-элемент:** `[data-testid='patient-no-show-risk']` («Загрузка статистики визитов пациента... / Дисциплина 100%»)
- **DOM-замер:** В 1440x900_light висит 'Загрузка...'; в 1440x900_dark при 0 визитов после 422 выводится 'Дисциплина 100%'
- **Проблема (Факт):** В Light Mode карточки 'Семейный счёт' и 'Дисциплина визитов' застряли на 'Загрузка...', а в Dark Mode при 0 визитов после 422 синтезируется ложно-позитивная цифра 'Дисциплина 100%'.
- **Предложение дизайнера (Как должно быть):** При 0 завершённых/оценённых визитов (consideredAppointments === 0) показывать честный статус 'Новый пациент' / 'Нет истории' вместо выдуманных '100%'.
### VAP-R1-0045 [P1] (OPEN) — PatientsView · Ось 5 · Зона: `patients-toolbar-primary-cta`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/filterToolbar/PatientsToolbarActions.tsx:66-75`
- **DOM-элемент:** `button[data-testid='open-create-patient-modal-btn']` («+ Новый пациент»)
- **DOM-замер:** primaryCtaCount=2 (workspacePrimaryCtaCount=2): #topbar-booking-action-btn + open-create-patient-modal-btn
- **Проблема (Факт):** На одном экране одновременно залиты две главные акцентные кнопки Primary CTA: '+ Запись' в топбаре и '+ Новый пациент' в шапке картотеки (plus тиловый FAB справа внизу).
- **Предложение дизайнера (Как должно быть):** Оставить Primary CTA только на одном главном действии экрана ('+ Новый пациент' в картотеке, при этом сделав '+ Запись' в топбаре Secondary на этом экране, либо наоборот).
### VAP-R1-0048 [P1] (OPEN) — PatientsView · Ось 7 · Зона: `mobile-floating-fabs`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/components/patients/mobile/MobilePatientsGroupedList.tsx:98-107`
- **DOM-элемент:** `button[data-testid='mobile-fab-create-patient'], button[data-testid='copilot-floating-trigger']` («ИИ / + Новый пациент»)
- **DOM-замер:** На 390x844 два фиксированных тиловых FAB стекаются друг над другом в правом нижнем углу
- **Проблема (Факт):** На мобильном экране над нижней навигацией висят сразу два плавающих тиловых пузыря друг над другом (круглый FAB ИИ и овальный '+ Новый пациент'), нарушая запрет на плавающие блобы и создавая дубль ярких акцентов.
- **Предложение дизайнера (Как должно быть):** Скрывать FAB ИИ на мобильных экранах с собственным действием (или перенести ИИ в таб/топбар), а '+ Новый пациент' закрепить как аккуратную нижнюю панель или кнопку в шапке списка.
### VAP-R1-0049 [P1] (OPEN) — PatientsView · Ось 7 · Зона: `patient-header-copy-phone`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/header/PatientTopHeaderIdentity.tsx:78-86`
- **DOM-элемент:** `button[aria-label='Скопировать телефон']` («Скопировать телефон»)
- **DOM-замер:** undersizedTargets: width=20, height=24 (expectedMin 28x28)
- **Проблема (Факт):** Иконочная кнопка копирования номера телефона имеет размер 20x24px — меньше минимального порога кликабельности на ПК 28x28px.
- **Предложение дизайнера (Как должно быть):** Увеличить кнопку копирования телефона минимум до 28x28px (w-7 h-7 p-1.5) или сделать кликабельной всю пилюлю с телефоном.
### VAP-R1-0050 [P1] (OPEN) — PatientsView · Ось 7 · Зона: `workspace-topbar-telephony`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn > button.inline-flex` («Л1»)
- **DOM-замер:** undersizedTargets: width=47, height=16 (expectedMin 28x28)
- **Проблема (Факт):** Хитбокс кнопки телефонии 'Л1' в топбаре имеет высоту 16px (<28px).
- **Предложение дизайнера (Как должно быть):** Задать кнопке внутри TelephonyHeaderCapsule min-h-[32px] h-8.
### VAP-R1-0052 [P1] (OPEN) — PatientsView · Ось 9 · Зона: `patient-whatsapp-confetti`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/whatsapp/WhatsappTemplatePicker.tsx:30-37`
- **DOM-элемент:** `div.grid.grid-cols-1.sm\:grid-cols-2 button svg` («Напоминание / Подтверждение / Профгигиена / Осмотр / Снимок КТ / План лечения / Маршрут»)
- **DOM-замер:** 7 разноцветных иконок (amber-500, emerald-500, cyan-500, purple-500, indigo-500, rose-500) внутри одной карточки быстрых шаблонов
- **Проблема (Факт):** Карточка 'Быстрые шаблоны' пестрит 6 разными яркими цветами иконок подряд (жёлтый, зелёный, голубой, фиолетовый, индиго, розовый), превращая блок сообщений в радужное конфетти.
- **Предложение дизайнера (Как должно быть):** Перекрасить все иконки быстрых шаблонов в спокойный монохромный цвет text-[var(--muted)] / currentColor, сохраняя чистоту рабочей поверхности.
### VAP-R1-0053 [P1] (OPEN) — PatientsView · Ось 9 · Зона: `patients-typography-chaos`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/patients/PatientNoShowRisk.tsx:125,129,139,143`
- **DOM-элемент:** `[data-testid='patient-no-show-risk'] .text-\[10px\], body` («Визитов / Неявок / Отмен / Дисциплина (10px) · 10 font sizes»)
- **DOM-замер:** typographyBloat: FONT_SIZE_CHAOS (distinctFontSizesCount=10 > 9) + text-[10px] в карточке дисциплины визитов
- **Проблема (Факт):** На экране картотеки одновременно 10 разных размеров шрифта (>9 порог хаоса), а подписи метрик в 'Дисциплина визитов' набраны микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Унифицировать размеры шрифта на экране до 4 ступеней (20px/15px/13px/12px) и заменить text-[10px] в PatientNoShowRisk.tsx на text-xs (12px).
### VAP-R1-0054 [P1] (OPEN) — PatientsView · Ось 9 · Зона: `sidebar-footer-l2-badge`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:80`
- **DOM-элемент:** `span[data-testid='header-l2-offline-buffer-badge']` («L2»)
- **DOM-замер:** typographyBloat: MICRO_FONT, fontSize=9px (<11px)
- **Проблема (Факт):** Бейдж 'L2' в нижней пилюле сайдбара использует микрошрифт 9px.
- **Предложение дизайнера (Как должно быть):** Удалить микро-бейдж 'L2' из видимой пилюли или поднять шрифт до >=11px с ясной подписью.
### VAP-R1-0057 [P1] (OPEN) — VisitView · Ось 2 · Зона: `left-sidebar-navigation`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside .sidebar-nav-sublabel` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** Визуальное усечение многоточием '...' в подзаголовках двух пунктов левого сайдбара на 1440x900 light и dark
- **Проблема (Факт):** В развёрнутом левом сайдбаре шириной 240px подписи второго уровня у пунктов 'Лаборатория' ('Наряды ЗТЛ и коро...') и 'Стерилизация' ('Стерилизация и авт...') обрезаются многоточием, нарушая Zero-Clipping.
- **Предложение дизайнера (Как должно быть):** Сократить подзаголовки в sidebarNavigationData.ts:91-92 до лаконичных формулировок, гарантированно помещающихся в 1 строку без усечения (например 'Наряды и коронки' -> 'Наряды ЗТЛ', 'Автоклавы и циклы' вместо 'Стерилизация и автоклавы').
### VAP-R1-0058 [P1] (OPEN) — VisitView · Ось 9 · Зона: `sidebar-footer-clinic-pill`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:79-85`
- **DOM-элемент:** `span[data-testid="header-l2-offline-buffer-badge"]` («L2»)
- **DOM-замер:** typographyBloatCount=1 (reason='MICRO_FONT', text='L2', fontSize=9px, lineHeightRatio=1.25)
- **Проблема (Факт):** В нижней статусной пилюле сайдбара бейдж 'L2' набран микрошрифтом 9px (<11px минимума дизайн-системы), из-за чего он трудно читается и создаёт визуальный шум.
- **Предложение дизайнера (Как должно быть):** Убрать внутренний бейдж с микрошрифтом 9px из компактной пилюли сайдбара (перенести детали кэша в поповер центра управления клиникой с кеглем >=12px) или использовать единую точку-индикатор 6x6px по Закону системной тишины (F2).
### VAP-R1-0062 [P1] (OPEN) — TreatmentPipeline · Ось 5 · Зона: `pipeline-header-cta`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/pipeline/TreatmentPipelineHeader.tsx:67-77`
- **DOM-элемент:** `button[data-testid="pipeline-new-plan-btn"]` («Новый план»)
- **DOM-замер:** primaryCtaCount=2 (workspacePrimaryCtaCount=2: 'Запись' 92x32 в AppTopBar и 'Новый план' 122x32 в шапке воронки; причём DOM-текст склеен в 'Новый планПлан')
- **Проблема (Факт):** На десктопе в видимой области конкурируют две залитые Primary CTA ('+ Запись' в топбаре и '+ Новый план' в шапке воронки), а внутри DOM-текста кнопки '+ Новый план' два span без aria-hidden склеиваются в 'Новый планПлан'.
- **Предложение дизайнера (Как должно быть):** В шапке страницы воронки перевести '+ Новый план' в единый доминирующий акцент экрана (скрывая или приглушая '+ Запись' в топбаре по аналогии со ScheduleView, либо оставляя 1 Primary CTA), а мобильную и десктопную подписи рендерить через медиа-хук без скрытых DOM-дублей текста.
### VAP-R1-0063 [P1] (OPEN) — TreatmentPipeline · Ось 2 · Зона: `mobile-stages-segmented-bar`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_390x844_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/pipeline/TreatmentPipelineMobileStages.tsx:22-54`
- **DOM-элемент:** `div[data-testid="pipeline-mobile-stages-bar"]` («Смета Решение Запись Пауза Готово»)
- **DOM-замер:** 5 равных ячеек grid-cols-5 на ширине 390px: текст 'Решение' упирается вправо почти вплотную к 'Запись' при кегле 10px
- **Проблема (Факт):** На 390px 5-колоночная сетка вкладок ('Смета | Решение | Запись | Пауза | Готово') слишком узкая для 7-буквенных слов: подписи 'Решение' и 'Запись' визуально слипаются, а 10px текст ухудшает читаемость.
- **Предложение дизайнера (Как должно быть):** Заменить жёсткий grid-cols-5 с 10px текстом на горизонтально прокручиваемую полосу чипов/сегментов (flex overflow-x-auto gap-1.5) с кеглем >=12px и padding px-3, чтобы ни одно слово не слипалось и не сжималось.
### VAP-R1-0065 [P1] (OPEN) — TreatmentPipeline · Ось 9 · Зона: `pipeline-kpi-and-mobile-bar`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/pipeline/PipelineKpiSummary.tsx:52`
- **DOM-элемент:** `span.text-[10px].font-mono, div[data-testid="pipeline-mobile-floating-thumb-bar"] span.text-[10px]` («CR 0% / (0 пл.)»)
- **DOM-замер:** typographyBloatCount=2 на 1440x900 dark ('CR 0%' fontSize=10px, 'L2' 9px); typographyBloatCount=1 на 390x844 ('(0 пл.)' fontSize=10px)
- **Проблема (Факт):** Мета-подписи 'CR 0%' в KPI-карточке десктопа (PipelineKpiSummary.tsx:52) и '(0 пл.)' в нижней мобильной панели (TreatmentPipelineMobileFloatingBar.tsx:59) используют микрошрифт 10px (<11px минимума), а 'CR' — нелокализованный англицизм.
- **Предложение дизайнера (Как должно быть):** Поднять кегль счётчиков и конверсии до 12px (text-xs) и заменить 'CR 0%' на понятное 'Конверсия 0%' (или скрывать при 0 планов по закону 0px шума).
### VAP-R1-0069 [P1] (OPEN) — TreatmentPipeline · Ось 7 · Зона: `app-topbar-telephony`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-144`
- **DOM-элемент:** `#topbar-chairside-telephony-btn button.inline-flex.items-center.gap-1.5` («Л1»)
- **DOM-замер:** undersizedTargetsCount=1 (text='Л1', width=47px, height=16px, expectedMin='28x28')
- **Проблема (Факт):** Внутри капсулы телефонии топбара кликабельный button со статусом 'Л1' имеет высоту 16px (меньше минимума 28x28px для ПК), что нарушает Закон Фиттса.
- **Предложение дизайнера (Как должно быть):** Вытянуть кликабельную кнопку внутри TelephonyHeaderCapsule на всю высоту капсулы (h-8 / min-h-[32px]) и заменить крипто-код 'Л1' на понятную подпись 'АТС · Линия 1'.
### VAP-R1-0070 [P1] (OPEN) — TreatmentPipeline · Ось 2 · Зона: `left-sidebar-navigation`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside .sidebar-nav-sublabel` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** Усечение многоточием '...' подзаголовков 'Наряды ЗТЛ и коро...' и 'Стерилизация и авт...' в левом сайдбаре 1440x900
- **Проблема (Факт):** Подписи второго уровня в левом сайдбаре обрезаются многоточием на 1440x900 light и dark.
- **Предложение дизайнера (Как должно быть):** Сократить подписи в sidebarNavigationData.ts:91-92 ('Наряды ЗТЛ', 'Автоклавы и циклы'), чтобы строки помещались полностью без усечения.
### VAP-R1-0071 [P1] (OPEN) — TreatmentPipeline · Ось 9 · Зона: `sidebar-footer-clinic-pill`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:79-85`
- **DOM-элемент:** `span[data-testid="header-l2-offline-buffer-badge"]` («L2»)
- **DOM-замер:** typographyBloatCount: reason='MICRO_FONT', text='L2', fontSize=9px
- **Проблема (Факт):** Бейдж 'L2' в нижней капсуле сайдбара использует микрошрифт 9px и выносит внутренний дев-жаргон в UI.
- **Предложение дизайнера (Как должно быть):** Убрать бейдж 'L2' из компактной капсулы (оставив детали кэша с кеглем >=12px в раскрывающемся меню центра управления).
### VAP-R1-0073 [P1] (OPEN) — FinanceView · Ось 1 · Зона: `finance-mobile-top-chrome`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/views/financeView/index.tsx:25-72`
- **DOM-элемент:** `div.dente-segmented-bar.shrink-0` («Оплаты · Касса · Расход / Касса и платежи | Зарплата врачей | Журнал смен»)
- **DOM-замер:** topChromeHeightPx=209px на 390x844 (>110px бюджет: AppTopBar 48px + панель операций + Segmented Bar 52px до y=209px)
- **Проблема (Факт):** На мобильном экране 390x844 три верхние фиксированные полосы ('Клиника ДЕНТЕ Премиум', 'Оплаты/Касса/Расход' и 'Касса и платежи | Зарплата врачей | Журнал смен') съедают 209px высоты сверху (почти четверть экрана).
- **Предложение дизайнера (Как должно быть):** Схлопнуть заголовок 'Оплаты' и выбор раздела в компактный мобильный Segmented Control в 1 строку (<=96px суммарно с топбаром по F6), убрав второстепенные иконки тулбара в меню 'Ещё'.
### VAP-R1-0074 [P1] (OPEN) — FinanceView · Ось 9 · Зона: `finance-summary-grid-typography`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/modules/responsive-860.css:361-378`
- **DOM-элемент:** `.finance-summary-grid span, .finance-summary-grid p` («План лечения / 0 открытых позиций / 0 платежей / Вычет»)
- **DOM-замер:** typographyBloatCount=4 (MICRO_FONT: 'План лечения' 10px lineHeightRatio=1.1, '0 открытых позиций' 9.5px, '0 платежей' 10px lineHeightRatio=1.1, 'Вычет' 10px lineHeightRatio=1.1)
- **Проблема (Факт):** На мобильном экране в responsive-860.css:361-378 принудительно через !important выставлены микрошрифты 9.5px и 10px со слипшимся интерлиньяжем 1.1 (<1.15) для всех заголовков и подписей в сводных карточках.
- **Предложение дизайнера (Как должно быть):** Удалить сжимающие !important правила из responsive-860.css:346-382; поднять кегль заголовков карточек до 12px (line-height >= 1.3), убрать внешнюю двойную рамку вокруг 2x2 сетки и выровнять отступы по 8px сетке (p-3, gap-2).
### VAP-R1-0075 [P1] (OPEN) — FinanceView · Ось 5 · Зона: `cashbox-quick-card-cta`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/views/financeView/CashboxQuickCard.tsx:48-58`
- **DOM-элемент:** `button[data-testid="btn-open-cashbox-payment-modal"]` («Принять оплату и выбить чек»)
- **DOM-замер:** primaryCtaCount=2 ('Запись' в AppTopBar и 'Принять оплату и выбить чек' 209x32 в CashboxQuickCard; в DOM склеенный текст 'Принять оплатуПринять оплату и выбить чекОплатить и чек')
- **Проблема (Факт):** На десктопе конкурируют две залитые Primary CTA ('+ Запись' и 'Принять оплату и выбить чек'), а внутри кнопки CashboxQuickCard одновременный рендер sr-only и двух responsive-спанов склеивает доступное имя кнопки в тройной повтор.
- **Предложение дизайнера (Как должно быть):** Оставить 'Принять оплату и выбить чек' единственной Primary CTA на экране кассы (приглушив или скрыв '+ Запись' в топбаре по аналогии со ScheduleView), а адаптивный текст рендерить одним условием без дублей в DOM.
### VAP-R1-0080 [P1] (OPEN) — FinanceView · Ось 7 · Зона: `app-topbar-telephony`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-144`
- **DOM-элемент:** `#topbar-chairside-telephony-btn button.inline-flex.items-center.gap-1.5` («Л1»)
- **DOM-замер:** undersizedTargetsCount=1 (text='Л1', width=47px, height=16px, expectedMin='28x28')
- **Проблема (Факт):** Внутренняя кнопка статуса телефонии 'Л1' в AppTopBar имеет высоту 16px (<28px минимума на ПК).
- **Предложение дизайнера (Как должно быть):** Увеличить высоту интерактивной кнопки до 32px (h-8) на всю капсулу и заменить код 'Л1' на 'АТС · Линия 1'.
### VAP-R1-0081 [P1] (OPEN) — FinanceView · Ось 2 · Зона: `left-sidebar-navigation`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside .sidebar-nav-sublabel` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** Усечение многоточием '...' подзаголовков в сайдбаре 1440x900
- **Проблема (Факт):** Подзаголовки 'Наряды ЗТЛ и коро...' и 'Стерилизация и авт...' обрезаются многоточием в левом сайдбаре.
- **Предложение дизайнера (Как должно быть):** Сократить тексты в sidebarNavigationData.ts:91-92, чтобы они помещались полностью без усечения.
### VAP-R1-0082 [P1] (OPEN) — FinanceView · Ось 9 · Зона: `sidebar-footer-clinic-pill`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:79-85`
- **DOM-элемент:** `span[data-testid="header-l2-offline-buffer-badge"]` («L2»)
- **DOM-замер:** typographyBloatCount: reason='MICRO_FONT', text='L2', fontSize=9px
- **Проблема (Факт):** Бейдж 'L2' в футере сайдбара набран микрошрифтом 9px и выносит технический жаргон в UI.
- **Предложение дизайнера (Как должно быть):** Убрать бейдж 'L2' с микрошрифтом 9px из компактной пилюли сайдбара.
### VAP-R1-0085 [P1] (OPEN) — InventoryView · Ось 6 · Зона: `primary-teal-wcag-contrast-light`
- **Стейт:** `all` / `light` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/styles/modules/dente/tokens.css:26`
- **DOM-элемент:** `button[data-testid="tab-inventory-items"], button[data-testid="mobile-btn-inbound-batch"], button[data-testid="mobile-chip-all"]` («Остатки (0) / Приход / Все 0»)
- **DOM-замер:** LOW_WCAG_CONTRAST: rgb(13,148,136) против rgb(255,255,255) даёт contrastRatio=3.74 (<4.5:1 минимума WCAG AA)
- **Проблема (Факт):** В светлой теме базовый цвет --teal/#0d9488 в паре с белым фоном (активный таб 'Остатки (0)') или белым текстом (кнопка 'Приход' и чип 'Все 0') имеет контраст 3.74:1 вместо требуемых >=4.5:1.
- **Предложение дизайнера (Как должно быть):** Скорректировать токен --primary (и цвет текста на белом фоне --primary-ink) до #0f766e (контраст ~5.4:1 к белому) или темнее в tokens.css согласно F2 Design System.
### VAP-R1-0086 [P1] (OPEN) — InventoryView · Ось 7 · Зона: `mobile-category-chips`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/inventoryStyles/inventoryCategoryChips.css:24-30`
- **DOM-элемент:** `.mobile-inventory-chip` («Все 0 / Анестезия 0 / Терапия 0»)
- **DOM-замер:** undersizedTargetsCount=3 (height=36px вместо >=44px на 390x844)
- **Проблема (Факт):** На мобильном экране 390x844 чипы категорий склада имеют высоту 36px вместо минимально допустимых 44x44px по Apple HIG, а активный чип 'Все 0' выглядит как залитая Primary-кнопка.
- **Предложение дизайнера (Как должно быть):** Поднять высоту .mobile-inventory-chip до min-height: 44px; и стилизовать активный чип как мягкий контурный pill (подложка 12% тила + рамка var(--primary)) вместо сплошной заливки Primary CTA.
### VAP-R1-0087 [P1] (OPEN) — InventoryView · Ось 1 · Зона: `inventory-top-chrome`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/InventoryView.tsx:161-218`
- **DOM-элемент:** `div[data-testid="mobile-inventory-category-chips"], .inventory-top-toolbar` («Склад + 5 вкладок / Поиск + 5 кнопок / Категории: 7 чипов»)
- **DOM-замер:** На 390x844 topChromeHeightPx=246px (>110px бюджет); на 1440x900 3-этажная шапка с 5 табами, 6 элементами действий и 7 чипами категорий
- **Проблема (Факт):** Верхняя зона склада перегружена этажами: на десктопе 3 этажа контролов до самой таблицы, а на мобильном 390px шапка с поиском, пилюлями 'Маркировка / Поз: 0' и чипами категорий занимает 246px сверху.
- **Предложение дизайнера (Как должно быть):** На десктопе объединить поиск и выбор категории в компактный селект или выпадающий фильтр рядом с основными действиями (<=2 строки), а на мобильном компактно соединить заголовок, поиск и 1 строку чипов (<=110px суммарно).
### VAP-R1-0088 [P1] (OPEN) — InventoryView · Ось 5 · Зона: `inventory-toolbar-actions`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/inventory/toolbarModules/InventoryToolbarActions.tsx:41-65`
- **DOM-элемент:** `button[data-testid="btn-acceptance-waybills"], input[data-testid="inventory-search-input"]` («+ Оприходовать накладную / Поиск.»)
- **DOM-замер:** primaryCtaCount=2 ('Запись' в AppTopBar и '+ Оприходовать накладную' 221x32); в том же ряду 6 контролов, а инпут поиска сжат до 176px и обрезает текст 'Поиск.'
- **Проблема (Факт):** На десктопе конкурируют 2 Primary CTA ('+ Запись' и '+ Оприходовать накладную'), в ряд свалено 6 кнопок/полей, из-за чего поле поиска сжато до обрезки placeholder 'Поиск.'.
- **Предложение дизайнера (Как должно быть):** Убрать дубль 'Позиция'/'Нормы расхода' в меню 'Операции v' (оставив <=4 элемента в ряду по закону Миллера), расширить поиск до min-w-[240px] и оставить 1 Primary CTA на экране.
### VAP-R1-0089 [P1] (OPEN) — InventoryView · Ось 9 · Зона: `warehouse-stock-table-header-and-kpi`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/inventory/WarehouseStockTable.tsx:386`
- **DOM-элемент:** `table[data-testid="warehouse-stock-table"] thead span.text-[10px]` («(Срок годности • Партия / FEFO)»)
- **DOM-замер:** typographyBloatCount=2 (MICRO_FONT: '(Срок годности • Партия / FEFO)' fontSize=10px < 11px)
- **Проблема (Факт):** Пояснение в шапке таблицы '(Срок годности • Партия / FEFO)' набрано микрошрифтом 10px (<11px), а в 4 KPI-карточках выше при пустом складе горят крупные ярко-зелёные цифры '0 поз.' и '0 (дефицита нет)' вместо тихой нейтральной индикации.
- **Предложение дизайнера (Как должно быть):** Увеличить кегль подзаголовка колонки до 12px или вынести в тултип колонки; для нулевых значений на пустом складе в KPI-карточках использовать спокойный нейтральный текст var(--ink-muted) без зелёной заливки текста (0px шума для штатного состояния).
### VAP-R1-0091 [P1] (OPEN) — InventoryView · Ось 7 · Зона: `app-topbar-telephony`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-144`
- **DOM-элемент:** `#topbar-chairside-telephony-btn button.inline-flex.items-center.gap-1.5` («Л1»)
- **DOM-замер:** undersizedTargetsCount=1 (text='Л1', width=47px, height=16px, expectedMin='28x28')
- **Проблема (Факт):** Кнопка 'Л1' в капсуле телефонии топбара имеет высоту 16px (<28px минимума на ПК).
- **Предложение дизайнера (Как должно быть):** Растянуть кнопку на высоту 32px и переименовать 'Л1' в 'АТС · Линия 1'.
### VAP-R1-0092 [P1] (OPEN) — InventoryView · Ось 2 · Зона: `left-sidebar-navigation`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside .sidebar-nav-sublabel` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** Усечение многоточием '...' подзаголовков в сайдбаре 1440x900
- **Проблема (Факт):** Подписи 'Наряды ЗТЛ и коро...' и 'Стерилизация и авт...' обрезаются многоточием в левом сайдбаре.
- **Предложение дизайнера (Как должно быть):** Сократить подписи в sidebarNavigationData.ts:91-92, чтобы они отображались без многоточия.
### VAP-R1-0093 [P1] (OPEN) — InventoryView · Ось 9 · Зона: `sidebar-footer-clinic-pill`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:79-85`
- **DOM-элемент:** `span[data-testid="header-l2-offline-buffer-badge"]` («L2»)
- **DOM-замер:** typographyBloatCount: reason='MICRO_FONT', text='L2', fontSize=9px
- **Проблема (Факт):** Бейдж 'L2' в футере сайдбара использует микрошрифт 9px и выносит технический жаргон в UI.
- **Предложение дизайнера (Как должно быть):** Убрать бейдж 'L2' с микрошрифтом 9px из компактной пилюли сайдбара.
### VAP-R1-0094 [P1] (OPEN) — LabOrdersPage · Ось 1 · Зона: `mobile-lab-top-chrome`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/008_lab_LabOrdersPage_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/lab/mobile/styles/mobileLabSearch.css:54-63`
- **DOM-элемент:** `header.mobile-lab-top-bar, div.mobile-lab-chips-scroller` («Наряды в лабораторию / Все 0 В работе 0 Примерка 0 В клинике 0 Сдано 0»)
- **DOM-замер:** topChromeHeightPx=291px на 390x844 (>110px бюджет): AppTopBar 48px + mobile-lab-top-bar 48px + search + 2-строчный mobile-lab-chips-scroller высотой 108px
- **Проблема (Факт):** На мобильном экране 390x844 верхняя служебная область лаборатории занимает 291px (>34% высоты экрана), так как .mobile-lab-chips-scroller использует flex-wrap: wrap и разворачивает 5 чипов в 2 этажа высотой 108px.
- **Предложение дизайнера (Как должно быть):** Перевести .mobile-lab-chips-scroller в одну горизонтально прокручиваемую строку (flex-nowrap overflow-x-auto) без переноса, а поиск и заголовок сжать до компактного 1-строчного блока (суммарно <=110px).
### VAP-R1-0095 [P1] (OPEN) — LabOrdersPage · Ось 5 · Зона: `lab-primary-cta-competition`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/008_lab_LabOrdersPage_390x844_dark.png`
- **Локация в коде:** `apps/web/src/components/lab/mobile/styles/mobileLabSearch.css:84-89`
- **DOM-элемент:** `button[data-testid="lab-orders-new-order-btn"], button[data-testid="mobile-lab-filter-chip-all"]` («Новый наряд в лабораторию / Все 0»)
- **DOM-замер:** На 1440x900 primaryCtaCount=2 ('Запись' + 'Новый наряд в лабораторию'); на 390x844 primaryCtaCount=2 (активный чип 'Все 0' с background: var(--primary) конкурирует с '+ Заказ в лабораторию')
- **Проблема (Факт):** На десктопе конкурируют 2 залитые Primary CTA ('+ Запись' в топбаре и '+ Новый наряд в лабораторию'), а на мобильном активный фильтр-чип 'Все 0' покрашен сплошной заливкой var(--primary) как вторая главная кнопка.
- **Предложение дизайнера (Как должно быть):** Стилизовать активный чип .mobile-lab-chip.is-active мягкой тиловой подложкой (12% var(--primary) + рамка var(--primary), цвет текста var(--primary)) вместо сплошной заливки CTA, а на десктопе оставить единственную Primary CTA в фокусе экрана.
### VAP-R1-0099 [P1] (OPEN) — LabOrdersPage · Ось 7 · Зона: `app-topbar-telephony`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/008_lab_LabOrdersPage_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-144`
- **DOM-элемент:** `#topbar-chairside-telephony-btn button.inline-flex.items-center.gap-1.5` («Л1»)
- **DOM-замер:** undersizedTargetsCount=1 (text='Л1', width=47px, height=16px, expectedMin='28x28')
- **Проблема (Факт):** Кнопка статуса телефонии 'Л1' в AppTopBar имеет высоту 16px (<28px минимума на ПК).
- **Предложение дизайнера (Как должно быть):** Увеличить высоту интерактивной кнопки до 32px и заменить код 'Л1' на понятное 'АТС · Линия 1'.
### VAP-R1-0100 [P1] (OPEN) — LabOrdersPage · Ось 2 · Зона: `left-sidebar-navigation`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/008_lab_LabOrdersPage_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:92`
- **DOM-элемент:** `aside .sidebar-nav-sublabel` («Стерилизация и авт...»)
- **DOM-замер:** Визуальное усечение многоточием '...' подзаголовка 'Стерилизация и авт...' в левом сайдбаре 1440x900
- **Проблема (Факт):** Подпись второго уровня у пункта 'Стерилизация' в левом сайдбаре обрезается многоточием ('Стерилизация и авт...').
- **Предложение дизайнера (Как должно быть):** Сократить подзаголовок в sidebarNavigationData.ts:92 до 'Автоклавы и циклы', чтобы текст помещался в сайдбар 240px полностью.
### VAP-R1-0101 [P1] (OPEN) — LabOrdersPage · Ось 9 · Зона: `sidebar-footer-clinic-pill`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/008_lab_LabOrdersPage_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:79-85`
- **DOM-элемент:** `span[data-testid="header-l2-offline-buffer-badge"]` («L2»)
- **DOM-замер:** typographyBloatCount: reason='MICRO_FONT', text='L2', fontSize=9px
- **Проблема (Факт):** Технический бейдж 'L2' в футере сайдбара использует микрошрифт 9px и выносит дев-жаргон в UI.
- **Предложение дизайнера (Как должно быть):** Убрать бейдж 'L2' с микрошрифтом 9px из компактной капсулы сайдбара.
### VAP-R1-0005 [P2] (OPEN) — ShiftView · Ось 2 · Зона: `mobile-shift-hero-card`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/styles/shiftStyles/shiftRevenueCards.css:2-78`
- **DOM-элемент:** `.mobile-shift-hero-card` («Лечащий врач · Выручка за день»)
- **DOM-замер:** 4 уровня вложенных рамок: hero-card -> revenue-block -> channel-item + bottom-bar
- **Проблема (Факт):** На мобильном экране смены нагромождены 4 вложенных контура с разными скруглениями (18px, 14px, 10px), создающие визуальный шум 'матрёшки из рамок'.
- **Предложение дизайнера (Как должно быть):** Убрать внешнюю рамку у .mobile-shift-revenue-block и .mobile-shift-channel-item, разделяя уровни тональными подложками var(--paper-soft) и тонкими разделителями 1px var(--line-subtle).
### VAP-R1-0006 [P2] (OPEN) — ShiftView · Ось 2 · Зона: `floating-copilot-fab`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/copilot/CopilotGlobalHost.tsx:161-175`
- **DOM-элемент:** `button[data-testid='copilot-floating-trigger']` («ИИ Ассистент»)
- **DOM-замер:** Фиксированный FAB в правом нижнем углу перекрывает угол карточки 'Что сделать сейчас'
- **Проблема (Факт):** Плавающий FAB 'ИИ Ассистент' визуально наезжает на правый нижний край карточки 'Что сделать сейчас' рядом с кнопкой 'Открыть настройки' и создаёт дубль кнопки 'Дента' из топбара.
- **Предложение дизайнера (Как должно быть):** Убрать дублирующий фиксированный FAB на рабочих экранах десктопа (ИИ уже вынесен в кнопку 'Дента' в едином топбаре) или добавить нижний safe-padding и перевести триггер в тихую контекстную панель.
### VAP-R1-0007 [P2] (OPEN) — ShiftView · Ось 3 · Зона: `sidebar-and-topbar-telemetry`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:84`
- **DOM-элемент:** `[data-testid='header-l2-offline-buffer-badge'], #topbar-chairside-telephony-btn` («L2 / Л1»)
- **DOM-замер:** Видимые аббревиатуры 'L2' в сайдбаре и 'Л1' в топбаре без пояснения
- **Проблема (Факт):** В футере сайдбара отображается внутренний дев-код 'L2', а в топбаре 'Л1' — непонятные врачу и администратору технические сокращения.
- **Предложение дизайнера (Как должно быть):** Заменить 'L2' на тихий тултип-индикатор синхронизации или понятный текст 'Кэш' (или скрыть в поповер пульта клиники), а 'Л1' в телефонии переименовать в 'Линия 1' или 'АТС'.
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
### VAP-R1-0014 [P2] (OPEN) — ShiftView · Ось 5 · Зона: `workspace-topbar-actions`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn button` («Л1»)
- **DOM-замер:** Внутренняя кнопка без высоты h-8 имеет rect.h=16px рядом с кнопками топбара h=32px
- **Проблема (Факт):** Внутренняя кликабельная кнопка капсулы телефонии 'Л1' имеет высоту 16px вместо 32px, нарушая единую высоту контролов в ряду топбара.
- **Предложение дизайнера (Как должно быть):** Вытянуть <button> внутри TelephonyHeaderCapsule на всю высоту капсулы (h-8 min-h-[32px] px-2.5), убрав лишнюю обёртку div с высотой 32px вокруг 16px кнопки.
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
### VAP-R1-0028 [P2] (OPEN) — ScheduleView · Ось 3 · Зона: `sidebar-and-topbar-telemetry`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:84`
- **DOM-элемент:** `[data-testid='header-l2-offline-buffer-badge'], #topbar-chairside-telephony-btn` («L2 / Л1»)
- **DOM-замер:** Технические метки 'L2' и 'Л1' в общем каркасе
- **Проблема (Факт):** В видимом UI шапки и сайдбара присутствуют технические сокращения 'L2' и 'Л1' без клинического смысла.
- **Предложение дизайнера (Как должно быть):** Скрыть 'L2' внутрь раскрывающегося меню статуса клиники и переименовать 'Л1' в 'Линия 1'.
### VAP-R1-0038 [P2] (OPEN) — PatientsView · Ось 2 · Зона: `patients-filter-toolbar-search`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/filterToolbar/PatientsSearchInput.tsx:18-31`
- **DOM-элемент:** `input.dente-search-input` («ФИО ил»)
- **DOM-замер:** Контейнер header.patients-header (overflow-hidden) сжимает input поиска из-за 9 соседних табов и кнопок
- **Проблема (Факт):** В верхнем тулбаре картотеки поле поиска сжато настолько, что placeholder 'ФИО или телефон...' обрезается посередине слова как 'ФИО ил'.
- **Предложение дизайнера (Как должно быть):** Увеличить минимальную ширину .patients-search-box до 220px и перенести второстепенные фильтры ('Профосмотры', 'Снимки', 'Потерянные') в компактное меню 'Фильтры' или дропдаун.
### VAP-R1-0042 [P2] (OPEN) — PatientsView · Ось 3 · Зона: `patient-card-header-identity`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/header/PatientTopHeaderIdentity.tsx:70,77`
- **DOM-элемент:** `div.patient-top-header` («Карта № 01A23261 • +79267710345»)
- **DOM-замер:** Телефон выведен без маски +79267710345, номер карты — обрезком UUID 01A23261
- **Проблема (Факт):** В шапке карточки пациента телефон показан сырой строкой '+79267710345' (в списке слева — '+7 (926) 771-03-45'), а рядом выведен технический обрубок UUID 'Карта № 01A23261'.
- **Предложение дизайнера (Как должно быть):** Форматировать телефон единой маской +7 (XXX) XXX-XX-XX и заменить UUID-префикс на последовательный человекочитаемый номер карты пациента или скрыть его в метаданные.
### VAP-R1-0043 [P2] (OPEN) — PatientsView · Ось 3 · Зона: `sidebar-and-topbar-telemetry`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:84`
- **DOM-элемент:** `[data-testid='header-l2-offline-buffer-badge'], #topbar-chairside-telephony-btn` («L2 / Л1»)
- **DOM-замер:** Технические метки 'L2' и 'Л1' в общем каркасе
- **Проблема (Факт):** В футере сайдбара и в топбаре отображаются непонятные персоналу коды 'L2' и 'Л1'.
- **Предложение дизайнера (Как должно быть):** Убрать 'L2' в выпадающий пульт клиники и переименовать 'Л1' в 'Линия 1'.
### VAP-R1-0046 [P2] (OPEN) — PatientsView · Ось 5 · Зона: `patient-header-avatar-and-mobile-chips`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/patients/header/PatientTopHeaderIdentity.tsx:34`
- **DOM-элемент:** `div.bg-gradient-to-br, .mobile-patients-chips-scroller svg` («ВА / С аллергией / С долгом / Матрица»)
- **DOM-замер:** Градиент bg-gradient-to-br на аватаре + разноцветные иконки rose-500/amber-500/#2e8b57 на мобильных чипах в MobilePatientsFilterChips.tsx:58,74,96
- **Проблема (Факт):** На аватаре пациента применён запрещённый самодельный градиент bg-gradient-to-br, а в мобильных фильтрах настроен цветовой светофор (красный, янтарный, зелёный, чёрный) на иконках чипов.
- **Предложение дизайнера (Как должно быть):** Заменить градиент аватара на спокойную тональную плашку var(--primary-soft) с цветом текста var(--primary), а иконкам мобильных чипов задать currentColor.
### VAP-R1-0047 [P2] (OPEN) — PatientsView · Ось 5 · Зона: `workspace-topbar-actions`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn > button.inline-flex` («Л1»)
- **DOM-замер:** Высота внутренней кнопки 16px против 32px у соседних кнопок
- **Проблема (Факт):** Кнопка в капсуле телефонии 'Л1' выбивается по высоте (16px) из единого ряда 32px кнопок топбара.
- **Предложение дизайнера (Как должно быть):** Выровнять высоту кнопки внутри TelephonyHeaderCapsule до 32px (h-8).
### VAP-R1-0051 [P2] (OPEN) — PatientsView · Ось 8 · Зона: `mobile-filter-chip-matrix`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/patients/mobile/MobilePatientsFilterChips.tsx:105`
- **DOM-элемент:** `button[data-testid='mobile-chip-matrix']` («Матрица»)
- **DOM-замер:** Непрозрачный ярлык фильтра 'Матрица' вместо клинического названия
- **Проблема (Факт):** Мобильный фильтр называется абстрактно 'Матрица', что непонятно администратору без наведения.
- **Предложение дизайнера (Как должно быть):** Переименовать 'Матрица' в 'Снимки' или 'Поиск снимков' по аналогии с десктопным тулбаром.
### VAP-R1-0059 [P2] (OPEN) — VisitView · Ось 8 · Зона: `sidebar-footer-clinic-pill`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/004_visit_VisitView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:84`
- **DOM-элемент:** `span[data-testid="header-l2-offline-buffer-badge"]` («L2»)
- **DOM-замер:** Видимый текст технического бейджа 'L2' в футере сайдбара
- **Проблема (Факт):** В клиническом UI выведен технический дев-термин 'L2' (обозначение уровня офлайн-буфера), непонятный врачу и администратору клиники.
- **Предложение дизайнера (Как должно быть):** Удалить код 'L2' из видимого интерфейса; статус локального сохранения показывать простым клиническим языком ('Локально: N карт') только внутри раскрытого меню статуса.
### VAP-R1-0060 [P2] (OPEN) — VisitView · Ось 5 · Зона: `app-topbar-actions`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarActions.tsx:140-159`
- **DOM-элемент:** `header.topbar .top-actions, button[data-testid="copilot-floating-trigger"]` («Дента / SOS / ИИ Ассистент»)
- **DOM-замер:** Визуально в AppTopBar рядом стоят бирюзовая иконка 'Дента', красная иконка 'SOS' и дублирующий плавающий FAB 'ИИ Ассистент' в правом нижнем углу
- **Проблема (Факт):** Нарушена визуальная тишина и принцип единства точки входа: в шапке смешаны цветные иконки ('Дента' тиловая, 'SOS' красная) и при этом справа внизу на постоянной основе висит второй триггер того же ассистента ('ИИ Ассистент').
- **Предложение дизайнера (Как должно быть):** Иконкам в нейтральных кнопках топбара задать строгий currentColor, экстренную кнопку SOS перенести в меню профиля/справки (или приглушить до Secondary без красного акцента в покое), а дублирующий плавающий FAB убрать, оставив единую точку входа в ИИ в шапке (волна F5).
### VAP-R1-0064 [P2] (OPEN) — TreatmentPipeline · Ось 5 · Зона: `mobile-stages-segmented-bar`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_390x844_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/pipeline/TreatmentPipelineMobileStages.tsx:41-49`
- **DOM-элемент:** `div[data-testid="pipeline-mobile-stages-bar"] button span` («0 0 0 0 0»)
- **DOM-замер:** 5 разноцветных бейджей-счётчиков (янтарный, голубой, зелёный, красный, зелёный) на одной компактной полоске 390px
- **Проблема (Факт):** На одной компактной полосе вкладок 5 счётчиков с нулями раскрашены в 5 разных ярких цветов ('светофор'), создавая карнавальный шум при пустых этапах.
- **Предложение дизайнера (Как должно быть):** Использовать нейтральные счётчики в тексте вкладки ('Смета · 0' или нейтральный фон var(--paper-soft) с var(--ink-muted)) для спокойных состояний; цветную точку показывать только при ненулевых просрочках.
### VAP-R1-0066 [P2] (OPEN) — TreatmentPipeline · Ось 7 · Зона: `mobile-header-and-thumb-bar`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_390x844_dark.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/pipeline/TreatmentPipelineMobileFloatingBar.tsx:86-96`
- **DOM-элемент:** `button[data-testid="pipeline-new-plan-btn"], div[data-testid="pipeline-mobile-floating-thumb-bar"]` («+ План / Обновить»)
- **DOM-замер:** Primary CTA '+ План' размещена на y=89 (верх экрана), тогда как нижняя Thumb-панель на y~730 занята кнопкой 'Обновить'
- **Проблема (Факт):** Нарушена эргономика Natural Thumb Zone (Apple HIG): главное действие '+ План' убрано в правый верхний угол, в шапке рядом висит немая кнопка щита без подписи (для 0 рисков), а самую ценную нижнюю зону большого пальца занимает второстепенная кнопка 'Обновить'.
- **Предложение дизайнера (Как должно быть):** Перенести Primary CTA '+ Новый план' в нижнюю панель Thumb Zone (вместо кнопки 'Обновить', которую можно оставить компактной иконкой в шапке), а немую иконку щита при 0 рисков скрывать или подписывать в меню.
### VAP-R1-0067 [P2] (OPEN) — TreatmentPipeline · Ось 5 · Зона: `pipeline-header-toolbar`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/pipeline/TreatmentPipelineHeader.tsx:49-120`
- **DOM-элемент:** `button[data-testid="pipeline-dropout-prevention-btn"], button[data-testid="pipeline-refresh-btn"]` («Анти-отвал (14–21д) / Горизонтальный / Колонки / Обновить»)
- **DOM-замер:** Кнопки 'Анти-отвал' и 'Новый план' используют rounded-lg, а соседние контейнер-сегмент и кнопка 'Обновить' — rounded-xl; подзаголовок слева перенесён на 2 строки, создавая вертикальный перекос.
- **Проблема (Факт):** Разнобой скруглений (rounded-lg рядом с rounded-xl) и двухстрочный подзаголовок слева уводят правую группу кнопок с единой базовой линии, увеличивая визуальный шум.
- **Предложение дизайнера (Как должно быть):** Привести все кнопки ряда к единой высоте h-9 (36px) и единому радиусу rounded-lg (F2), а подзаголовок сократить до 1 строки или убрать в тултип.
### VAP-R1-0076 [P2] (OPEN) — FinanceView · Ось 3 · Зона: `finance-tax-deduction-card`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/finance/FinanceTaxDeductionCard.tsx:38-44`
- **DOM-элемент:** `button.finance-tax-cert-btn` («Сформировать справку для ФНС →»)
- **DOM-замер:** Кнопка содержит символ '→', переносится на 2 строки (1440px) / 3 строки (390px) и втиснута в KPI-плитку 'Вычет'
- **Проблема (Факт):** Кнопка 'Сформировать справку для ФНС →' нарушает запрет на символы '→'/'->' в тексте кнопок (Мандат 8am), переносится на 2–3 строки и перегружает 4-ю KPI-карточку, превращая её в контейнер для кнопки вместо метрики.
- **Предложение дизайнера (Как должно быть):** Убрать стрелку '→' и сократить подпись до 'Справка ФНС' в одну строку (или вынести действие в верхний тулбар/меню 'Действия'), чтобы все 4 KPI-карточки имели одинаковую компактную высоту и структуру.
### VAP-R1-0077 [P2] (OPEN) — FinanceView · Ось 9 · Зона: `finance-empty-cards-and-grid`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/styles/modules/plan-scenarios.css:88-102`
- **DOM-элемент:** `.finance-empty-state, .finance-summary-grid` («План лечения / Платежи / Каталог услуг пуст»)
- **DOM-замер:** Внутри карточки раздела лежит вложенная .finance-empty-state с левой 5px полосой border-left: 5px solid var(--teal); ниже карточка 'Каталог услуг пуст' занимает 1/3 ширины с пустотой 700px справа.
- **Проблема (Факт):** Визуальная матрёшка из двойных рамок и толстой 5px левой бирюзовой полосы внутри карточек 'План лечения' и 'Платежи', разорванная сетка ниже с одинокой карточкой 'Каталог услуг пуст' и пустотой справа, а в FinanceLedger.tsx:182 опечатка 'Открыть прием' (без 'ё').
- **Предложение дизайнера (Как должно быть):** Снести вложенную рамку и 5px левую полосу у .finance-empty-state (использовать спокойный Empty State без двойного контура по центру секции), выровнять нижние блоки в сбалансированную 2-колоночную сетку и исправить 'Открыть приём'.
### VAP-R1-0079 [P2] (OPEN) — FinanceView · Ось 5 · Зона: `finance-toolbar-left-status`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/finance/toolbar/FinanceToolbarLeft.tsx:29-52`
- **DOM-элемент:** `button[data-testid="btn-toggle-cash-shift"]` («Касса онлайн»)
- **DOM-замер:** Кнопка статуса '● Касса онлайн' оформлена как массивная капсула в рамке рядом с действиями 'Счета и акты' и '+ Расход'
- **Проблема (Факт):** Системный статус 'Касса онлайн' с красной точкой (при закрытой смене) визуально конкурирует с кнопками действий тулбара и вводит в заблуждение: надпись говорит 'онлайн', а точка рядом красная.
- **Предложение дизайнера (Как должно быть):** Отражать реальное состояние смены честным текстом ('Смена закрыта' / 'Смена открыта') в виде спокойного текстового триггера или компактного бейджа без конкуренции с кнопками действий.
### VAP-R1-0090 [P2] (OPEN) — InventoryView · Ось 2 · Зона: `mobile-inventory-header-search`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/inventory/mobileGroupedListModules/MobileInventoryHeaderBar.tsx:29-79`
- **DOM-элемент:** `input[data-testid="mobile-inventory-search-input"], .mobile-inventory-title-row` («Маркировка / Поз: 0 / Поиск по названию или к»)
- **DOM-замер:** При hideTitleText=true заголовок скрыт, сверху слева висят 2 плашки 'Маркировка' и 'Поз: 0', а placeholder 'Поиск по названию или коду' визуально обрезается на 'Поиск по названию или к'
- **Проблема (Факт):** На 390px при скрытом заголовке в верхней полосе сиротливо висят 2 плашки без названия раздела, а текст подсказки в поле поиска обрывается на полуслове 'или к'.
- **Предложение дизайнера (Как должно быть):** Вернуть компактный заголовок 'Склад' слева от 'Поз: 0' (вместо hideTitleText={true}) и сократить placeholder до 'Поиск материала или кода', чтобы фраза влезала целиком.
### VAP-R1-0096 [P2] (OPEN) — LabOrdersPage · Ось 7 · Зона: `mobile-lab-thumb-bar-position`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/008_lab_LabOrdersPage_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/lab/mobile/styles/mobileLabThumbBar.css:3-19`
- **DOM-элемент:** `.mobile-lab-thumb-bar, button[data-testid="mobile-lab-add-order-btn"]` («Заказ в лабораторию»)
- **DOM-замер:** Кнопка mobile-lab-add-order-btn рендерится на y=496..548, оставляя ~240px пустого фона до нижней панели навигации
- **Проблема (Факт):** Из-за того что .mobile-lab-container не растянут на 100% высоты области просмотра, sticky-панель .mobile-lab-thumb-bar с главной кнопкой '+ Заказ в лабораторию' зависает в середине экрана (y=496px) прямо под карточкой Empty State, оставляя 240px пустоты снизу и нарушая Natural Thumb Zone.
- **Предложение дизайнера (Как должно быть):** Растянуть .mobile-lab-container на flex-1 / min-h-full с flex-col justify-between (или перенести .mobile-lab-thumb-bar к нижней трети над таббаром), чтобы кнопка всегда лежала в зоне большого пальца.
### VAP-R1-0097 [P2] (OPEN) — LabOrdersPage · Ось 9 · Зона: `mobile-lab-chip-count-typography`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/008_lab_LabOrdersPage_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/lab/mobile/styles/mobileLabSearch.css:91-97`
- **DOM-элемент:** `.mobile-lab-chip-count` («0»)
- **DOM-замер:** font-size: 10px (<11px минимума) в .mobile-lab-chip-count на 390x844
- **Проблема (Факт):** Счётчики заказов внутри мобильных чипов статусов заданы микрошрифтом 10px (<11px минимума дизайн-системы).
- **Предложение дизайнера (Как должно быть):** Поднять font-size в .mobile-lab-chip-count до 11–12px (0.75rem) с font-variant-numeric: tabular-nums.
### VAP-R1-0010 [P3] (OPEN) — ShiftView · Ось 3 · Зона: `shift-todo-list`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/shift/ShiftTodoListSection.tsx:52`
- **DOM-элемент:** `.shift-todo-priority` («без пометки»)
- **DOM-замер:** Fallback 'без пометки' при отсутствии приоритета в recommendedActionPriorityLabels
- **Проблема (Факт):** В карточке 'Что сделать сейчас' у задачи 'Донастроить режим клиники' отображается оранжевый бейдж с машинной заглушкой 'без пометки'.
- **Предложение дизайнера (Как должно быть):** Заменить фолбэк 'без пометки' на осмысленный клинический уровень (например, 'Настройка') или скрывать бейдж, если приоритет не задан.
### VAP-R1-0016 [P3] (OPEN) — ShiftView · Ось 5 · Зона: `sidebar-footer-and-topbar-icons`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:56-75`
- **DOM-элемент:** `[data-testid='clinic-control-center-trigger'], .top-actions` («Клиника онлайн / Дента / SOS / Л1»)
- **DOM-замер:** В пилюле сайдбара одновременно зелёная точка, жёлтый/зелёный щит и бирюзовый бейдж; в топбаре бирюзовые, красные и зелёные акценты в соседних кнопках
- **Проблема (Факт):** Цветные иконки в футере сайдбара и в правой группе топбара создают визуальный 'светофор' из жёлтого, зелёного, бирюзового и красного в одной строке.
- **Предложение дизайнера (Как должно быть):** Использовать currentColor для нейтральных иконок кнопок в топбаре и пилюле сайдбара, оставляя цвет только для 6px точки критического статуса.
### VAP-R1-0068 [P3] (OPEN) — TreatmentPipeline · Ось 2 · Зона: `mobile-empty-state-bottom`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_390x844_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/pipeline/PipelineBoard.tsx:70`
- **DOM-элемент:** `div[data-testid="pipeline-global-empty-state"]` («Создать первый план лечения»)
- **DOM-замер:** Нижний пунктирный край карточки Empty State уходит под фиксированную нижнюю панель TreatmentPipelineMobileFloatingBar на 390x844
- **Проблема (Факт):** На мобильном экране 390x844 нижняя рамка карточки пустого состояния обрезается фиксированной панелью 'Требуется смета', создавая ощущение незавершённой прокрутки и обрыва контейнера.
- **Предложение дизайнера (Как должно быть):** Увеличить отступ снизу или перекомпоновать карточку Empty State по центру свободного пространства над панелью (либо убрать саму нижнюю дублирующую панель при 0 планов).
### VAP-R1-0078 [P3] (OPEN) — FinanceView · Ось 4 · Зона: `cashbox-quick-card-zero-state`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/views/financeView/CashboxQuickCard.tsx:25-33`
- **DOM-элемент:** `.payment-quick-card` («Быстрый расчёт пациента 0 ₽»)
- **DOM-замер:** Сумма к оплате '0 ₽' при 0 позиций плана лечения для пациента 'Волков Артём Дмитриевич'
- **Проблема (Факт):** При отсутствии открытых позиций в плане лечения блок 'Быстрый расчёт пациента' всё равно показывает крупный '0 ₽' рядом с кнопкой 'Принять оплату и выбить чек', не поясняя, что возможен приём аванса/депозита.
- **Предложение дизайнера (Как должно быть):** При сумме к оплате 0 ₽ и пустом плане явно подписывать 'Долг 0 ₽ · Можно внести аванс на депозит' и корректировать текст CTA на 'Внести аванс / Пробить чек'.
### VAP-R1-0098 [P3] (OPEN) — LabOrdersPage · Ось 5 · Зона: `lab-empty-state-action-label`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/008_lab_LabOrdersPage_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/lab/ordersView/LabOrdersFilterBar.tsx:107-116`
- **DOM-элемент:** `button[data-testid="lab-orders-new-order-btn"]` («Новый наряд в лабораторию / Заказ в лабораторию»)
- **DOM-замер:** В верхней шапке 'Новый наряд в лабораторию', а в Empty State прямо под ней '+ Заказ в лабораторию'
- **Проблема (Факт):** На десктопе одно и то же действие создания наряда называется по-разному в шапке ('Новый наряд в лабораторию') и в карточке пустого состояния ('+ Заказ в лабораторию').
- **Предложение дизайнера (Как должно быть):** Унифицировать терминологию на обоих триггерах до единого лаконичного '+ Новый наряд'.