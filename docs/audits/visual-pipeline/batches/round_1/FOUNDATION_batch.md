# 🧱 FOUNDATION FIXER BATCH — РАУНД 1 (35 дефектов)

> Выполняется ПЕРВЫМ, до запуска доменных фиксеров. Все правки общих токенов, `canonicalButtons.css`, общих шапок и инпутов идут здесь.

### VAP-R1-0056 [P0] (OPEN) — VisitView · Ось 7 · Зона: `bottom-right-fab-vs-cta`
- **Стейт:** `mobile` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/004_visit_VisitView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/components/copilot/CopilotGlobalHost.tsx:161-175`
- **DOM-элемент:** `button[data-testid="copilot-floating-trigger"], button.boot-offline-action-button` («ИИ Ассистент / Открыть кэшированные данные»)
- **DOM-замер:** fabOverlapsCount=1 (first='Открыть кэшированные данные', second='ИИ Ассистент', overlapPx='11x10')
- **Проблема (Факт):** На мобильном экране 390x844 dark круглый плавающий FAB ИИ-ассистента физически перекрывает правый нижний край основной кнопки 'Открыть кэшированные данные' (пересечение 11x10px), нарушая принцип Zero Floating Blobs.
- **Предложение дизайнера (Как должно быть):** Убрать плавающий FAB .copilot-trigger-btn на узких экранах (<=768px) или интегрировать вызов ИИ-ассистента в верхний AppTopBar/контекстную панель согласно волнам F5/F6, освободив нижнюю треть экрана от наездов.
### VAP-R1-0084 [P0] (OPEN) — InventoryView · Ось 6 · Зона: `teal-token-dark-mode-neon`
- **Стейт:** `mobile` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/styles/modules/dente/tokens.css:117`
- **DOM-элемент:** `button[data-testid="mobile-btn-inbound-batch"], button[data-testid="mobile-chip-all"]` («Приход / Все 0»)
- **DOM-замер:** lowContrastControlsCount=2 (NEON_CYAN_BUTTON: bg=rgb(45,212,191) #2dd4bf, fg=rgb(4,33,28))
- **Проблема (Факт):** В тёмной теме 390x844 кнопка '+ Приход' и активный чип 'Все 0' залиты запрещённым кислотным цианом #2dd4bf с тёмным текстом, так как в CSS-токенах Dark Mode (tokens.css:89 и dente/tokens.css:117) --teal равен #2dd4bf, а классы склада красятся через var(--teal) вместо var(--primary).
- **Предложение дизайнера (Как должно быть):** В рамках F2 Design System 1.0 перевести все заливки Primary-кнопок и активных элементов с var(--teal) на благородный тиловый var(--primary) (#0d9488 / #0f766e) с белым текстом #ffffff, оставив #2dd4bf исключительно как текстовый/иконочный акцент на тёмном фоне.
### VAP-R1-0002 [P1] (OPEN) — ShiftView · Ось 2 · Зона: `workspace-sidebar-nav`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside.sidebar nav .nav-hint` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** SidebarNavList.tsx:72 truncate обрезает подзаголовки в ширине 240px
- **Проблема (Факт):** В левом сайдбаре шириной 240px подзаголовки пунктов 'Лаборатория' и 'Стерилизация' обрезаны многоточием: 'Наряды ЗТЛ и коро...' и 'Стерилизация и авт...'.
- **Предложение дизайнера (Как должно быть):** Сократить подписи в sidebarHints до лаконичных фраз, помещающихся без ellipsis в 240px: например, 'Наряды и коронки' и 'Журнал стерилизации' (<= 18 символов).
### VAP-R1-0017 [P1] (OPEN) — ShiftView · Ось 7 · Зона: `workspace-topbar-telephony`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn > button.inline-flex` («Л1»)
- **DOM-замер:** undersizedTargets: width=47, height=16 (expectedMin 28x28)
- **Проблема (Факт):** Хитбокс кнопки телефонии 'Л1' в топбаре имеет высоту всего 16px (меньше минимального десктопного порога 28x28px).
- **Предложение дизайнера (Как должно быть):** Задать кнопке внутри TelephonyHeaderCapsule min-h-[32px] h-8 w-full для обеспечения кликабельной зоны >=32px по всей капсуле.
### VAP-R1-0021 [P1] (OPEN) — ShiftView · Ось 9 · Зона: `sidebar-footer-l2-badge`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:80`
- **DOM-элемент:** `span[data-testid='header-l2-offline-buffer-badge']` («L2»)
- **DOM-замер:** typographyBloat: MICRO_FONT, fontSize=9px (<11px)
- **Проблема (Факт):** Бейдж 'L2' в нижней пилюле сайдбара набран нечитаемым микрошрифтом 9px.
- **Предложение дизайнера (Как должно быть):** Убрать технический микро-бейдж 'L2' из видимой пилюли (перенести статус буфера внутрь раскрываемого пульта клиники) или повысить шрифт до >=11px с понятной подписью.
### VAP-R1-0027 [P1] (OPEN) — ScheduleView · Ось 2 · Зона: `workspace-sidebar-nav`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside.sidebar nav .nav-hint` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** SidebarNavList.tsx:72 truncate обрезает подписи пунктов сайдбара
- **Проблема (Факт):** В левом сайдбаре подписи 'Наряды ЗТЛ и коро...' и 'Стерилизация и авт...' обрезаются многоточием.
- **Предложение дизайнера (Как должно быть):** Укоротить подписи в sidebarHints до 'Наряды и коронки' и 'Журнал стерилизации', чтобы текст помещался целиком в 240px.
### VAP-R1-0032 [P1] (OPEN) — ScheduleView · Ось 7 · Зона: `workspace-topbar-telephony`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn > button.inline-flex` («Л1»)
- **DOM-замер:** undersizedTargets: width=47, height=16 (expectedMin 28x28)
- **Проблема (Факт):** Кнопка телефонии 'Л1' в шапке имеет кликабельную высоту всего 16px.
- **Предложение дизайнера (Как должно быть):** Растянуть <button> на полную высоту капсулы h-8 (32px) в TelephonyHeaderCapsule.tsx.
### VAP-R1-0034 [P1] (OPEN) — ScheduleView · Ось 9 · Зона: `sidebar-footer-l2-badge`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:80`
- **DOM-элемент:** `span[data-testid='header-l2-offline-buffer-badge']` («L2»)
- **DOM-замер:** typographyBloat: MICRO_FONT, fontSize=9px (<11px)
- **Проблема (Факт):** Бейдж 'L2' в нижней пилюле сайдбара использует микрошрифт 9px.
- **Предложение дизайнера (Как должно быть):** Удалить микро-бейдж 'L2' из видимой пилюли или увеличить кегль до >=11px с понятным названием.
### VAP-R1-0040 [P1] (OPEN) — PatientsView · Ось 2 · Зона: `workspace-sidebar-nav`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:91-92`
- **DOM-элемент:** `aside.sidebar nav .nav-hint` («Наряды ЗТЛ и коро... / Стерилизация и авт...»)
- **DOM-замер:** SidebarNavList.tsx:72 truncate обрезает подзаголовки в 240px сайдбаре
- **Проблема (Факт):** В левом сайдбаре подзаголовки 'Наряды ЗТЛ и коро...' и 'Стерилизация и авт...' обрезаются многоточием.
- **Предложение дизайнера (Как должно быть):** Сократить подписи в sidebarHints до 'Наряды и коронки' и 'Журнал стерилизации' без обрезки.
### VAP-R1-0050 [P1] (OPEN) — PatientsView · Ось 7 · Зона: `workspace-topbar-telephony`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn > button.inline-flex` («Л1»)
- **DOM-замер:** undersizedTargets: width=47, height=16 (expectedMin 28x28)
- **Проблема (Факт):** Хитбокс кнопки телефонии 'Л1' в топбаре имеет высоту 16px (<28px).
- **Предложение дизайнера (Как должно быть):** Задать кнопке внутри TelephonyHeaderCapsule min-h-[32px] h-8.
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
### VAP-R1-0014 [P2] (OPEN) — ShiftView · Ось 5 · Зона: `workspace-topbar-actions`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn button` («Л1»)
- **DOM-замер:** Внутренняя кнопка без высоты h-8 имеет rect.h=16px рядом с кнопками топбара h=32px
- **Проблема (Факт):** Внутренняя кликабельная кнопка капсулы телефонии 'Л1' имеет высоту 16px вместо 32px, нарушая единую высоту контролов в ряду топбара.
- **Предложение дизайнера (Как должно быть):** Вытянуть <button> внутри TelephonyHeaderCapsule на всю высоту капсулы (h-8 min-h-[32px] px-2.5), убрав лишнюю обёртку div с высотой 32px вокруг 16px кнопки.
### VAP-R1-0028 [P2] (OPEN) — ScheduleView · Ось 3 · Зона: `sidebar-and-topbar-telemetry`
- **Стейт:** `desktop` / `dark` | **Скриншот:** `artifacts/visual-audit/round_1/shots/002_schedule_ScheduleView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:84`
- **DOM-элемент:** `[data-testid='header-l2-offline-buffer-badge'], #topbar-chairside-telephony-btn` («L2 / Л1»)
- **DOM-замер:** Технические метки 'L2' и 'Л1' в общем каркасе
- **Проблема (Факт):** В видимом UI шапки и сайдбара присутствуют технические сокращения 'L2' и 'Л1' без клинического смысла.
- **Предложение дизайнера (Как должно быть):** Скрыть 'L2' внутрь раскрывающегося меню статуса клиники и переименовать 'Л1' в 'Линия 1'.
### VAP-R1-0043 [P2] (OPEN) — PatientsView · Ось 3 · Зона: `sidebar-and-topbar-telemetry`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:84`
- **DOM-элемент:** `[data-testid='header-l2-offline-buffer-badge'], #topbar-chairside-telephony-btn` («L2 / Л1»)
- **DOM-замер:** Технические метки 'L2' и 'Л1' в общем каркасе
- **Проблема (Факт):** В футере сайдбара и в топбаре отображаются непонятные персоналу коды 'L2' и 'Л1'.
- **Предложение дизайнера (Как должно быть):** Убрать 'L2' в выпадающий пульт клиники и переименовать 'Л1' в 'Линия 1'.
### VAP-R1-0047 [P2] (OPEN) — PatientsView · Ось 5 · Зона: `workspace-topbar-actions`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx:109-115`
- **DOM-элемент:** `#topbar-chairside-telephony-btn > button.inline-flex` («Л1»)
- **DOM-замер:** Высота внутренней кнопки 16px против 32px у соседних кнопок
- **Проблема (Факт):** Кнопка в капсуле телефонии 'Л1' выбивается по высоте (16px) из единого ряда 32px кнопок топбара.
- **Предложение дизайнера (Как должно быть):** Выровнять высоту кнопки внутри TelephonyHeaderCapsule до 32px (h-8).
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
### VAP-R1-0016 [P3] (OPEN) — ShiftView · Ось 5 · Зона: `sidebar-footer-and-topbar-icons`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx:56-75`
- **DOM-элемент:** `[data-testid='clinic-control-center-trigger'], .top-actions` («Клиника онлайн / Дента / SOS / Л1»)
- **DOM-замер:** В пилюле сайдбара одновременно зелёная точка, жёлтый/зелёный щит и бирюзовый бейдж; в топбаре бирюзовые, красные и зелёные акценты в соседних кнопках
- **Проблема (Факт):** Цветные иконки в футере сайдбара и в правой группе топбара создают визуальный 'светофор' из жёлтого, зелёного, бирюзового и красного в одной строке.
- **Предложение дизайнера (Как должно быть):** Использовать currentColor для нейтральных иконок кнопок в топбаре и пилюле сайдбара, оставляя цвет только для 6px точки критического статуса.