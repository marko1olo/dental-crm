# 🎯 DOMAIN FIXER BATCH: LAB — РАУНД 2 (1 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R2-0132 [P1] (OPEN) — LabOrdersPage · Ось 2 · Зона: `mobile-lab-chips-clip`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/008_lab_LabOrdersPage_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/lab/mobile/styles/mobileLabSearch.css`
- **DOM-элемент:** `button[data-testid='mobile-lab-filter-chip-ready'].mobile-lab-chip` («Все 0 | В работе 0 | Примерка 0 | В клинике 0»)
- **DOM-замер:** viewportClippedControlsCount=1 на 390x844 Light/Dark: mobile-lab-filter-chip-ready rectLeft=324 rectRight=432 (>390) обрезает слово 'В клин'; плейсхолдер 'Поиск наря...' обрезан
- **Проблема (Факт):** На 390x844 правый чип «В клинике 0» обрезан пополам правым краем экрана («В клин»), а плейсхолдер поиска обрезан до «Поиск наря...».
- **Предложение дизайнера (Как должно быть):** Добавить overflow-x-auto с правильным внутренним отступом справа для .mobile-lab-chips-scroller и сократить плейсхолдер на мобильном до «Поиск...».