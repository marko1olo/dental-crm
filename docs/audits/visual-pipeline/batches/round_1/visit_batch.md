# 🎯 DOMAIN FIXER BATCH: VISIT — РАУНД 1 (1 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R1-0055 [P0] (OPEN) — VisitView · Ось 4 · Зона: `visit-main-workspace`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/004_visit_VisitView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/appLayout/viewRouterModules/ClinicalViewRouter.tsx:109`
- **DOM-элемент:** `#visit, .app-loading-state, .boot-offline-action-button` («DENTE Загрузка клинического приёма...»)
- **DOM-замер:** splashScreenDetected=true на всех 4 стейтах; на 390x844 dark дополнительно отображён fallback 'Сервер отвечает дольше обычного'
- **Проблема (Факт):** При открытии маршрута #visit все 4 состояния (1440x900 light/dark и 390x844 light/dark) застревают на экране загрузки 'Загрузка клинического приёма...' (Suspense/boot fallback), а на 390x844 dark переходят в таймаут сети с кнопкой 'Открыть кэшированные данные'. Рабочий интерфейс VisitView / VisitIntakeCockpit не рендерится.
- **Предложение дизайнера (Как должно быть):** В рамках волны F1 (Data Layer / Instant Hydration) перевести VisitView на мгновенную гидратацию из локального кэша и React Query с неблокирующим skeleton-каркасом ЭМК вместо полноэкранного сплэша; при отсутствии активного визита сразу показывать VisitIntakeCockpit с селектором пациента без ожидания фонового запроса.