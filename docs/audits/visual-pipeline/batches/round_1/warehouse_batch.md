# 🎯 DOMAIN FIXER BATCH: WAREHOUSE — РАУНД 1 (6 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R1-0083 [P0] (OPEN) — InventoryView · Ось 2 · Зона: `mobile-inventory-bottom-bar-vs-tabbar`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/inventoryStyles/inventoryBottomBar.css:16-27`
- **DOM-элемент:** `.mobile-inventory-bottom-bar, button[data-testid="mobile-btn-waybills"]` («+ Приход / Скан / Смена / Накладные поверх Расписание / Пациенты / Приём / Касса / Ещё»)
- **DOM-замер:** overlappingControlsCount=1 (first='Ещё', second='Накладные', overlapPx='71x43'); z-index: 100001 и селектор body:has(.dente-mobile-tab-bar) не срабатывает на реальный нижний таббар
- **Проблема (Факт):** На мобильном экране 390x844 (light и dark) нижняя панель действий склада (+ Приход, Скан, Смена, Накладные) с z-index: 100001 ложится при bottom: 0px прямо поверх нижней навигации приложения, перекрывая и делая недоступными кнопки 'Расписание', 'Пациенты', 'Приём', 'Касса', 'Ещё'.
- **Предложение дизайнера (Как должно быть):** Убрать хардкодный z-index: 100001 (по шкале z-20..z-200 из F2) и перевести панель действий склада в поток выше таббара (или исправить селектор отступа + встроить основные действия в единую нижнюю строку без наезда на таббар).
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
### VAP-R1-0090 [P2] (OPEN) — InventoryView · Ось 2 · Зона: `mobile-inventory-header-search`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/007_warehouse_InventoryView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/inventory/mobileGroupedListModules/MobileInventoryHeaderBar.tsx:29-79`
- **DOM-элемент:** `input[data-testid="mobile-inventory-search-input"], .mobile-inventory-title-row` («Маркировка / Поз: 0 / Поиск по названию или к»)
- **DOM-замер:** При hideTitleText=true заголовок скрыт, сверху слева висят 2 плашки 'Маркировка' и 'Поз: 0', а placeholder 'Поиск по названию или коду' визуально обрезается на 'Поиск по названию или к'
- **Проблема (Факт):** На 390px при скрытом заголовке в верхней полосе сиротливо висят 2 плашки без названия раздела, а текст подсказки в поле поиска обрывается на полуслове 'или к'.
- **Предложение дизайнера (Как должно быть):** Вернуть компактный заголовок 'Склад' слева от 'Поз: 0' (вместо hideTitleText={true}) и сократить placeholder до 'Поиск материала или кода', чтобы фраза влезала целиком.