# 🎯 DOMAIN FIXER BATCH: TREATMENT_PLANS — РАУНД 2 (4 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R2-0119 [P0] (OPEN) — TreatmentPipeline · Ось 3 · Зона: `pipeline-api-500-error`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/api/src/routes/treatmentPlansRoutes.ts`
- **DOM-элемент:** `.pipeline-error-state, [data-testid='pipeline-board']` («Ошибка загрузки воронки: Не удалось загрузить воронку планов лечения»)
- **DOM-замер:** apiErrors: ['500 http://127.0.0.1:5173/api/v1/treatment-plans/pipeline?'], consoleErrors=1 во всех 4 стейтах
- **Проблема (Факт):** Экран воронки планов лечения во всех 4 стейтах не загружается, показывая красную карточку ошибки из-за HTTP 500 на /api/v1/treatment-plans/pipeline.
- **Предложение дизайнера (Как должно быть):** Исправить SQL/RLS обработчик GET /api/v1/treatment-plans/pipeline на бэкенде, чтобы пустая клиника возвращала 200 с пустыми стадиями, а не 500.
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
### VAP-R2-0123 [P3] (OPEN) — TreatmentPipeline · Ось 8 · Зона: `pipeline-settings-arrow-banner`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/TreatmentPipeline.tsx`
- **DOM-элемент:** `.pipeline-clinic-requisites-banner` («Реквизиты клиники не заполнены в профиле организации (Настройки → Клиника)»)
- **DOM-замер:** Визуальный осмотр Desktop/Mobile PNG: символ стрелки '→' в тексте плашки
- **Проблема (Факт):** В предупреждении неиспользуемых реквизитов присутствует текстовая стрелка «Настройки → Клиника».
- **Предложение дизайнера (Как должно быть):** Заменить на «раздел Настройки (профиль клиники)» или кликабельную ссылку без символа стрелки.