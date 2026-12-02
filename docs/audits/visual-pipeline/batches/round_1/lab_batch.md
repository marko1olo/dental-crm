# 🎯 DOMAIN FIXER BATCH: LAB — РАУНД 1 (5 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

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
### VAP-R1-0098 [P3] (OPEN) — LabOrdersPage · Ось 5 · Зона: `lab-empty-state-action-label`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/008_lab_LabOrdersPage_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/lab/ordersView/LabOrdersFilterBar.tsx:107-116`
- **DOM-элемент:** `button[data-testid="lab-orders-new-order-btn"]` («Новый наряд в лабораторию / Заказ в лабораторию»)
- **DOM-замер:** В верхней шапке 'Новый наряд в лабораторию', а в Empty State прямо под ней '+ Заказ в лабораторию'
- **Проблема (Факт):** На десктопе одно и то же действие создания наряда называется по-разному в шапке ('Новый наряд в лабораторию') и в карточке пустого состояния ('+ Заказ в лабораторию').
- **Предложение дизайнера (Как должно быть):** Унифицировать терминологию на обоих триггерах до единого лаконичного '+ Новый наряд'.