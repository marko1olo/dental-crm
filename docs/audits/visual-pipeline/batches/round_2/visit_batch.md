# 🎯 DOMAIN FIXER BATCH: VISIT — РАУНД 2 (5 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R2-0114 [P0] (OPEN) — VisitView · Ось 3 · Зона: `visit-console-keys-and-autosave`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/odontogram/OdontogramQuickBar.tsx:50,64,74,84 + odontogramToolbar.css:45`
- **DOM-элемент:** `#visit` («Encountered two children with the same key / 404 draft/autosave»)
- **DOM-замер:** consoleErrors>=10 ('Encountered two children with the same key') + apiErrors: ['404 /api/visits/:id/draft/autosave']
- **Проблема (Факт):** При рендере VisitView возникает >=10 ошибок React о дублирующихся key в списке элементов и 404 при опросе /api/visits/:id/draft/autosave.
- **Предложение дизайнера (Как должно быть):** Уникализировать React key в рендере зубной формулы/штампов и возвращать 200/null или корректно пропускать draft/autosave до создания черновика визита.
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
### VAP-R2-0117 [P2] (OPEN) — VisitView · Ось 9 · Зона: `odontogram-stamp-confetti-and-microfont`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/odontogram/OdontogramQuickBar.tsx:50,64,74,84 + odontogramToolbar.css:45`
- **DOM-элемент:** `div[data-testid='odontogram-stamp-palette']` («Зд / Кариес / Дефект пломбы / Пломба / Пульпит...»)
- **DOM-замер:** styleBloatCount=5 (RAINBOW_CONFETTI_CARDS: 5 saturated hues) + typographyBloatCount=3 (10px 'Окклюзионная линия', 'Зд', 'среда · 2 декабря 2026')
- **Проблема (Факт):** Палитра штампов содержит 14 разноцветных залитых пилюль (радужное конфетти) с микро-префиксами 10px («Зд», «К», «Пт»).
- **Предложение дизайнера (Как должно быть):** Унифицировать чипы штампов на нейтральную базу var(--paper) + цветную точку 8px слева от названия, подняв префиксы/подписи до >=11–12px.
### VAP-R2-0118 [P3] (OPEN) — VisitView · Ось 8 · Зона: `visit-ui-labels`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/004_visit_VisitView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/odontogram/OdontogramQuickBar.tsx:50,64,74,84 + odontogramToolbar.css:45`
- **DOM-элемент:** `button[data-testid='mobile-chairside-visit-workspace-primary-cta-btn']` («Режим осмотра [Esc] / Далее: 2. Осмотр →»)
- **DOM-замер:** Визуальный осмотр Desktop и Mobile PNG: скобки [Esc] в кнопке на Desktop и символ стрелки → на мобильной кнопке
- **Проблема (Факт):** Кнопка «Режим осмотра [Esc]» содержит технический шорткод [Esc], а мобильная кнопка — текстовую стрелку →.
- **Предложение дизайнера (Как должно быть):** Заменить текст кнопки на «Режим осмотра» (подсказку Esc перенести в title) и убрать текстовую стрелку → на мобильном (использовать иконку ChevronRight).