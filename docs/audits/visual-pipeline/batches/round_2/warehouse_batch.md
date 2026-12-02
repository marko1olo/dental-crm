# 🎯 DOMAIN FIXER BATCH: WAREHOUSE — РАУНД 2 (1 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R2-0129 [P1] (OPEN) — InventoryView · Ось 2 · Зона: `mobile-inventory-chips-clip`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/007_warehouse_InventoryView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/inventoryStyles/inventoryCategoryChips.css`
- **DOM-элемент:** `button[data-testid='mobile-chip-endo'].mobile-inventory-chip` («Все 0 | Анестезия 0 | Терапия 0 | Эндодонтия 0»)
- **DOM-замер:** viewportClippedControlsCount=1 на 390x844 Light/Dark: mobile-chip-endo rectLeft=390, rectRight=535; плейсхолдер 'Поиск материала или код' упирается в кнопку сканера
- **Проблема (Факт):** На 390x844 чип «Эндодонтия 0» выходит за правую границу экрана (390..535px), а плейсхолдер инпута поиска «Поиск материала или код» обрезается в узком поле.
- **Предложение дизайнера (Как должно быть):** Добавить скролл-контейнер overflow-x-auto с маской правого края для чипов и сократить плейсхолдер на мобильном до «Поиск материала...».