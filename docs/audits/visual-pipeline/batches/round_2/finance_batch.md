# 🎯 DOMAIN FIXER BATCH: FINANCE — РАУНД 2 (3 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R2-0125 [P0] (OPEN) — FinanceView · Ось 3 · Зона: `finance-pending-invoices-500`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/api/src/routes/billing/`
- **DOM-элемент:** `#finance` («500 /api/invoices/pending»)
- **DOM-замер:** apiErrors: ['500 http://127.0.0.1:5173/api/invoices/pending'], consoleErrors=1 во всех 4 стейтах
- **Проблема (Факт):** При открытии экрана кассы и финансов бэкенд отвечает HTTP 500 на запрос GET /api/invoices/pending.
- **Предложение дизайнера (Как должно быть):** Устранить падение 500 в маршруте GET /api/invoices/pending (проверить RLS/запрос в PG18 при пустой очереди к оплате).
### VAP-R1-0072 [P1] (REOPENED) — FinanceView · Ось 2 · Зона: `mobile-bottom-nav-vs-ledger-card`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_390x844_light.png`
- **Локация в коде:** `apps/web/src/views/financeView/index.tsx`
- **DOM-элемент:** `.finance-empty-state button, .mobile-bottom-nav` («Открыть прием / Расписание / Пациенты»)
- **DOM-замер:** textCollisionsCount=2 на 390x844 Light/Dark: 'Платежи' пересекается с 'Пациенты' (4x8) и 'Приём' (32x8)
- **Проблема (Факт):** На мобильном экране прокрученная карточка «Платежи» заходит под нижнюю панель навигации Tab Bar (текст виден на границе панели).
- **Предложение дизайнера (Как должно быть):** Добавить достаточный нижний отступ (pb-24) рабочей области кассы и непрозрачный фон нижнему Tab Bar.
### VAP-R2-0126 [P2] (OPEN) — FinanceView · Ось 2 · Зона: `finance-family-deposit-card-actions`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_2/shots/006_finance_FinanceView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/views/financeView/index.tsx`
- **DOM-элемент:** `.family-deposit-card-actions` («Состав семьи | + Пополнить | Оплатить | История | Справки ФНС»)
- **DOM-замер:** Визуальный осмотр Desktop Light/Dark PNG: в карточке 'Семейный депозит' крайняя правая кнопка 'Справки ФНС' упирается в правую границу карточки
- **Проблема (Факт):** В нижней правой карточке «Семейный депозит» ряд из 5 кнопок не помещается в ширину колонки — кнопка «Справки ФНС» прижата к правому краю.
- **Предложение дизайнера (Как должно быть):** Разрешить flex-wrap для кнопок «Семейный депозит» или убрать второстепенные действия в меню, оставив <=3 кнопки в ряд.