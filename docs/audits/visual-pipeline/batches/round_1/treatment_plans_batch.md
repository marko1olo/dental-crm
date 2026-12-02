# 🎯 DOMAIN FIXER BATCH: TREATMENT_PLANS — РАУНД 1 (8 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R1-0061 [P0] (OPEN) — TreatmentPipeline · Ось 4 · Зона: `pipeline-board-content`
- **Стейт:** `desktop` / `light` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/TreatmentPipeline.tsx:77-136`
- **DOM-элемент:** `[data-testid="pipeline-global-empty-state"], .pipeline-kpi-summary`
- **DOM-замер:** На 1440x900 light ниже TreatmentPipelineToolbar отрисовывается ~550px пустого фона (state.data не смонтирован), тогда как на 1440x900 dark при тех же данных отображаются KPI-карточки и Empty State
- **Проблема (Факт):** На десктопе в светлой теме воронка планов лечения не отображает ни сводные карточки этапов, ни пустое состояние доски — под панелью поиска остаётся огромная пустая область высотой ~550px.
- **Предложение дизайнера (Как должно быть):** В рамках F1/F5 гарантировать отображение скелетона или мгновенного Empty State при state.isLoading / отсутствии state.data вместо условного рендера {state.data && ...}, скрывающего всю рабочую область.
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
### VAP-R1-0068 [P3] (OPEN) — TreatmentPipeline · Ось 2 · Зона: `mobile-empty-state-bottom`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/005_treatment_plans_TreatmentPipeline_390x844_light.png`
- **Локация в коде:** `apps/web/src/pages/coordinator/pipeline/PipelineBoard.tsx:70`
- **DOM-элемент:** `div[data-testid="pipeline-global-empty-state"]` («Создать первый план лечения»)
- **DOM-замер:** Нижний пунктирный край карточки Empty State уходит под фиксированную нижнюю панель TreatmentPipelineMobileFloatingBar на 390x844
- **Проблема (Факт):** На мобильном экране 390x844 нижняя рамка карточки пустого состояния обрезается фиксированной панелью 'Требуется смета', создавая ощущение незавершённой прокрутки и обрыва контейнера.
- **Предложение дизайнера (Как должно быть):** Увеличить отступ снизу или перекомпоновать карточку Empty State по центру свободного пространства над панелью (либо убрать саму нижнюю дублирующую панель при 0 планов).