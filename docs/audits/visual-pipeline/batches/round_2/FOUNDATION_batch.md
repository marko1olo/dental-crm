# 🧱 FOUNDATION FIXER BATCH — РАУНД 2 (15 дефектов)

> Выполняется ПЕРВЫМ, до запуска доменных фиксеров. Все правки общих токенов, `canonicalButtons.css`, общих шапок и инпутов идут здесь.

### VAP-R2-0102 [P1] (OPEN) — ShiftView · Ось 2 · Зона: `mobile-bottom-nav-overlap`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/shift/mobileCockpit/MobileShiftBottomBar.tsx:63`
- **DOM-элемент:** `button[data-testid='btn-mobile-primary-shift-toggle']` («Открыть рабочую смену врача»)
- **DOM-замер:** overlappingControls: first='Открыть рабочую смену врача', second='Ещё', overlapPx='55x10' на 390x844 Light/Dark
- **Проблема (Факт):** На мобильном экране 390x844 нижняя панель навигации перекрывает нижние 10px кнопки «Открыть рабочую смену врача» (пересечение 55x10px с пунктом «Ещё»).
- **Предложение дизайнера (Как должно быть):** Поднять нижнюю панель действий смены (bottom: calc(64px + env(safe-area-inset-bottom) + 8px)) или добавить padding-bottom скроллу, чтобы кнопка не уходила под Tab Bar.
### VAP-R2-0103 [P2] (OPEN) — ShiftView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/001_shift_ShiftView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1: scrollWidth=133 > clientWidth=110 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезается многоточием «Клиника ДЕНТЕ Пр...» при наличии свободного пространства справа в топбаре.
- **Предложение дизайнера (Как должно быть):** Расширить max-w пилюли клиники на мобильном до flex-1 min-w-0 max-w-[240px] за счёт пустого пространства справа в шапке.
### VAP-R2-0108 [P2] (OPEN) — ScheduleView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844 Light/Dark
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Расширить доступную ширину пилюли клиники в мобильной шапке.
### VAP-R2-0112 [P2] (OPEN) — PatientsView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0122 [P2] (OPEN) — TreatmentPipeline · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0127 [P2] (OPEN) — FinanceView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0130 [P2] (OPEN) — InventoryView · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/007_warehouse_InventoryView_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0133 [P2] (OPEN) — LabOrdersPage · Ось 2 · Зона: `mobile-topbar-clinic-name`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/008_lab_LabOrdersPage_390x844_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`
- **DOM-элемент:** `span.truncate.max-w-[110px].sm:max-w-[200px]` («Клиника ДЕНТЕ Премиум»)
- **DOM-замер:** clippedTextsCount=1 на 390x844
- **Проблема (Факт):** В мобильной шапке название клиники обрезано до «Клиника ДЕНТЕ Пр...».
- **Предложение дизайнера (Как должно быть):** Увеличить max-width для названия клиники на мобильном.
### VAP-R2-0105 [P3] (OPEN) — ShiftView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/001_shift_ShiftView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px (<11px)
- **Проблема (Факт):** Строка даты «среда · 2 декабря 2026» в верхнем баре использует микрошрифт 10px ниже минимального порога читаемости 11px.
- **Предложение дизайнера (Как должно быть):** Увеличить размер шрифта p.eyebrow в топбаре до 11px или 12px (text-xs) с line-height >= 1.2.
### VAP-R2-0109 [P3] (OPEN) — ScheduleView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/002_schedule_ScheduleView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в шапке рендерится микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.
### VAP-R2-0113 [P3] (OPEN) — PatientsView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Увеличить кегль даты в шапке до 11–12px.
### VAP-R2-0124 [P3] (OPEN) — TreatmentPipeline · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/005_treatment_plans_TreatmentPipeline_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.
### VAP-R2-0128 [P3] (OPEN) — FinanceView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.
### VAP-R2-0131 [P3] (OPEN) — InventoryView · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/007_warehouse_InventoryView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.
### VAP-R2-0134 [P3] (OPEN) — LabOrdersPage · Ось 9 · Зона: `topbar-eyebrow-date`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/008_lab_LabOrdersPage_1440x900_light.png`
- **Локация в коде:** `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35`
- **DOM-элемент:** `p.eyebrow.truncate.leading-none` («среда · 2 декабря 2026»)
- **DOM-замер:** typographyBloatCount=1: MICRO_FONT fontSize=10px
- **Проблема (Факт):** Дата в топбаре отображается микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Поднять кегль даты в шапке до 11–12px.