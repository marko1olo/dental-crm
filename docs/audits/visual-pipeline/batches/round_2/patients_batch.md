# 🎯 DOMAIN FIXER BATCH: PATIENTS — РАУНД 2 (5 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R1-0041 [P0] (REOPENED) — PatientsView · Ось 3 · Зона: `patient-no-show-api`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/api/src/routes/patients/administrativeRoutes.ts:199-240`
- **DOM-элемент:** `div[data-testid='patient-no-show-risk']` («Дисциплина визитов и статистика неявок»)
- **DOM-замер:** apiErrors: ['500 http://127.0.0.1:5173/api/patients/.../archive-status'], consoleErrors=2
- **Проблема (Факт):** Запрос GET /api/patients/:patientId/archive-status падает с HTTP 500 Internal Server Error при загрузке карточки пациента.
- **Предложение дизайнера (Как должно быть):** Починить SQL/схему в getPatientArchiveReasonsAndBlacklistsFromDb / administrativeRoutes.ts:199-240, чтобы archive-status возвращал 200 без 500 в консоли.
### VAP-R1-0035 [P1] (REOPENED) — PatientsView · Ось 1 · Зона: `mobile-patients-header`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/modules/mobile-patients-list.css:86-94`
- **DOM-элемент:** `div.mobile-patients-chips-scroller` («Все 1 · С аллергией · С долгом · Потерянные · Матрица»)
- **DOM-замер:** viewportClippedControlsCount=1 на 390x844 Light/Dark: правый чип с лупой срезается правым краем вьюпорта
- **Проблема (Факт):** На 390x844 последний чип справа в полосе фильтров пациентов физически обрезан правым краем экрана пополам.
- **Предложение дизайнера (Как должно быть):** Добавить overflow-x-auto no-scrollbar с корректным right-padding и fade-градиентом или компактно сгруппировать вторичный поиск в инпут выше без среза чипов.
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
### VAP-R1-0039 [P2] (REOPENED) — PatientsView · Ось 2 · Зона: `patients-workspace-nesting`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/PatientsView.tsx:1`
- **DOM-элемент:** `section#workspace-content.workspace.view-patients, div#patients.patients-panel`
- **DOM-замер:** styleBloatCount=3: NESTED_BORDER_SOUP (nested bordered depth 4)
- **Проблема (Факт):** Карточка финансов/ДМС и «Дисциплина визитов» содержат 4 уровня вложенных рамок, а слово «Дисциплина» в 4-й мини-карточке прилипло вплотную к правой границе.
- **Предложение дизайнера (Как должно быть):** Упростить вложенность рамок до 1–2 уровней (тоновые подложки var(--paper-soft) без двойного бордера) и выровнять сетку 4 KPI-плашек с равным паддингом.